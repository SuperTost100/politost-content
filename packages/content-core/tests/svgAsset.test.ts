import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { svgAssetErrors, validateBundle } from '../src/index';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
const bytes = (text: string) => new TextEncoder().encode(text);
const errorsFor = (svg: string) => svgAssetErrors('assets/a.svg', bytes(svg));

describe('svgAssetErrors', () => {
  let dom: JSDOM;
  before(() => {
    dom = new JSDOM('');
    (globalThis as { window?: unknown }).window = dom.window;
  });
  after(() => {
    delete (globalThis as { window?: unknown }).window;
    dom.window.close();
  });

  it('accepts a drawing with gradients, filters, references and an embedded raster image', () => {
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg ${NS} ${XLINK} viewBox="0 0 10 10">
  <title>Grafico</title>
  <style><![CDATA[ .a { fill: url(#g); } ]]></style>
  <defs>
    <linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient>
    <filter id="f"><feGaussianBlur stdDeviation="1"/><feImage href="#p"/></filter>
    <path id="p" d="M0 0L10 10"/>
  </defs>
  <use xlink:href="#p" style="stroke: url( '#g' )" filter="url(#f)"/>
  <image href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/>
  <text x="1" y="1">a &lt; b<tspan>!</tspan></text>
</svg>`;
    assert.deepEqual(errorsFor(svg), []);
  });

  const refused: [string, string, RegExp][] = [
    ['a script', `<svg ${NS}><script>alert(1)</script></svg>`, /<script>/],
    ['an event handler', `<svg ${NS} onload="alert(1)"/>`, /onload/],
    ['an event handler in upper case', `<svg ${NS}><rect ONCLICK="x()"/></svg>`, /ONCLICK/],
    ['foreignObject', `<svg ${NS}><foreignObject><div xmlns="http://www.w3.org/1999/xhtml"/></foreignObject></svg>`, /foreignObject/],
    ['a link', `<svg ${NS}><a href="https://example.com"><rect/></a></svg>`, /<a>/],
    ['an animation', `<svg ${NS}><set attributeName="fill" to="red"/></svg>`, /<set>/],
    ['an external use', `<svg ${NS} ${XLINK}><use xlink:href="https://example.com/x.svg#p"/></svg>`, /fuori dal file/],
    ['an SVG data URL in image', `<svg ${NS}><image href="data:image/svg+xml;base64,PHN2Zy8+"/></svg>`, /fuori dal file/],
    ['a raster data URL outside image', `<svg ${NS}><use href="data:image/png;base64,AA=="/></svg>`, /fuori dal file/],
    ['an external url() in an attribute', `<svg ${NS}><rect fill="url(https://example.com/p.svg#g)"/></svg>`, /carica/],
    ['an external url() in a stylesheet', `<svg ${NS}><style>rect { fill: URL( "//example.com/g" ) }</style></svg>`, /carica/],
    ['@import', `<svg ${NS}><style>@import "https://example.com/a.css";</style></svg>`, /@import/],
    ['image-set()', `<svg ${NS}><rect style="fill: image-set('x.png' 1x)"/></svg>`, /@import|image-set/],
    ['a CSS escape in a stylesheet', `<svg ${NS}><style>rect { fill: \\75 rl(x) }</style></svg>`, /escape/],
    ['a CSS escape in a presentation attribute', `<svg ${NS}><rect fill="\\75 rl(https://example.com/g)"/></svg>`, /escape/],
    ['a DOCTYPE', `<!DOCTYPE svg [<!ENTITY e "x">]><svg ${NS}/>`, /DOCTYPE/],
    ['an xml-stylesheet instruction', `<?xml-stylesheet href="https://example.com/a.css"?><svg ${NS}/>`, /<\?/],
    ['malformed XML', `<svg ${NS}><rect></svg>`, /ben formato/],
    ['a root that is not svg', `<html xmlns="http://www.w3.org/1999/xhtml"/>`, /<svg/],
    ['svg outside the SVG namespace', `<svg/>`, /<svg/],
  ];
  for (const [name, svg, pattern] of refused) {
    it(`refuses ${name}`, () => {
      const errors = errorsFor(svg);
      assert.ok(errors.length > 0, `expected an error for ${name}`);
      assert.match(errors.join('\n'), pattern);
      for (const error of errors) assert.ok(error.startsWith('assets/a.svg '), error);
    });
  }

  it('makes validateBundle refuse the asset even when no chapter uses it', () => {
    const result = validateBundle(
      { id: 'libro', chapters: [{ number: 1, file: '01.md' }] },
      { '01.md': '## p1 | Uno\n\nTesto.\n' },
      { 'assets/evil.svg': bytes(`<svg ${NS} onload="alert(document.domain)"><script>x</script></svg>`) },
    );
    assert.ok(result.errors.some((e) => e.startsWith('assets/evil.svg ')), result.errors.join('\n'));
  });

  it('runs in linear time on a long run of url( openings', () => {
    const style = 'url('.repeat(500_000);
    const start = performance.now();
    errorsFor(`<svg ${NS}><rect style="${style}"/></svg>`);
    assert.ok(performance.now() - start < 2000);
  });
});

describe('svgAssetErrors without a DOMParser', () => {
  it('refuses the file instead of skipping the check', () => {
    assert.equal((globalThis as { window?: unknown }).window, undefined);
    const errors = errorsFor(`<svg ${NS}/>`);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /DOMParser/);
  });
});
