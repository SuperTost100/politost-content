/**
 * Refuse SVG assets that could run script or load anything from outside the file. Inside an
 * `<img>` an SVG runs nothing, but a browser that opens it as a document (a direct link, "open
 * image in new tab", a `blob:` URL from buildAssetUrlMap) runs its scripts with the page's origin.
 *
 * The rules match scripts/svg.ts in politost-books: parse the file as XML, accept only SVG
 * elements that draw, references inside the file (`#id`, `url(#id)`) and raster images embedded
 * as data URLs.
 *
 * Parsing needs a DOMParser: native in browsers, `globalThis.window` from jsdom in Node, the same
 * window DOMPurify already needs for rendering. Without one every SVG is refused, so a missing
 * window can never skip the check.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** SVG elements that only draw. Scripts, links, foreignObject and animations are not on it. */
const ALLOWED_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc', 'metadata', 'style',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textPath',
  'clipPath', 'mask', 'pattern', 'marker', 'linearGradient', 'radialGradient', 'stop', 'image', 'filter',
]);
const FILTER_PRIMITIVE = /^fe[A-Z][A-Za-z]*$/;
const RASTER_DATA_URL = /^data:image\/(png|jpeg|webp|gif)[;,]/i;
const CSS_LOAD = /@import|image-set\(/i;
const CSS_URL = /url\(/gi;
/** Enough to fix a file, and few enough that a hostile one can't flood the error list. */
const MAX_ERRORS_PER_FILE = 20;

type DomParserCtor = new () => DOMParser;

function domParser(): DomParserCtor | undefined {
  const g = globalThis as { DOMParser?: DomParserCtor; window?: { DOMParser?: DomParserCtor } };
  return g.DOMParser ?? g.window?.DOMParser;
}

export function isSvgAssetPath(path: string): boolean {
  return path.toLowerCase().endsWith('.svg');
}

/** Why an SVG asset is unsafe, one message each, every one starting with its path. Empty when it is safe. */
export function svgAssetErrors(path: string, data: Uint8Array): string[] {
  return svgReasons(decodeSvg(data)).map((reason) => `${path} ${reason}`);
}

/** UTF-8, or UTF-16 when the file starts with its byte-order mark, as an XML parser reads it. */
function decodeSvg(data: Uint8Array): string {
  const encoding = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding).decode(data);
}

function svgReasons(text: string): string[] {
  // A DOCTYPE can declare entities, which hide text from the checks below.
  if (/<!DOCTYPE/i.test(text)) return ['ha un DOCTYPE: esportalo come SVG semplice, senza'];
  // An <?xml-stylesheet?> loads CSS from anywhere. Only the <?xml ...?> declaration is allowed.
  if (/<\?(?!xml\s)/.test(text)) return ['ha un\'istruzione <?...?> diversa dalla dichiarazione XML'];

  const Parser = domParser();
  if (!Parser) return ['non si può controllare: serve un DOMParser (in Node, imposta globalThis.window con jsdom)'];
  const doc = new Parser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || doc.getElementsByTagName('parsererror').length > 0) return ['non è XML ben formato'];
  if (root.localName !== 'svg' || root.namespaceURI !== SVG_NS) return [`deve cominciare con <svg xmlns="${SVG_NS}">`];

  const errors = new Set<string>();
  for (const el of [root, ...Array.from(root.getElementsByTagName('*'))]) {
    if (errors.size >= MAX_ERRORS_PER_FILE) break;
    const name = el.localName;
    if (el.namespaceURI !== SVG_NS || !(ALLOWED_ELEMENTS.has(name) || FILTER_PRIMITIVE.test(name))) {
      errors.add(`ha un elemento <${el.tagName}>, che un'immagine del libro non può contenere: esportalo come SVG semplice`);
      continue;
    }
    if (name === 'style') checkCss(el.textContent ?? '', '<style>', errors);
    for (const attr of Array.from(el.attributes)) {
      const attrName = attr.localName.toLowerCase();
      const value = attr.value.trim();
      if (attrName.startsWith('on')) {
        errors.add(`ha un gestore di eventi (${attr.name})`);
      } else if (attrName === 'href') {
        // checkCss doesn't run on references, so the backslash rule is applied here too.
        if (value.includes('\\')) errors.add(`ha un escape CSS (\\) in ${attr.name}=`);
        const raster = (name === 'image' || name === 'feImage') && RASTER_DATA_URL.test(value);
        if (!value.startsWith('#') && !raster) errors.add(`punta fuori dal file (${attr.name}="${value.slice(0, 60)}")`);
      } else {
        // Presentation attributes such as fill are CSS too, so they get the same check as style=.
        checkCss(value, `${attr.name}=`, errors);
      }
    }
  }
  return [...errors].slice(0, MAX_ERRORS_PER_FILE);
}

/**
 * Refuse CSS that loads anything: an @import, an image-set(), or a url() that isn't a #reference
 * inside the file. A backslash is refused too, because CSS escapes can spell any of these without
 * the letters the checks look for.
 */
function checkCss(css: string, where: string, errors: Set<string>): void {
  if (css.includes('\\')) errors.add(`ha un escape CSS (\\) in ${where}`);
  if (CSS_LOAD.test(css)) errors.add(`carica un foglio di stile o un'immagine (@import o image-set) in ${where}`);
  // Offsets come from css itself: toLowerCase() can change the length (İ becomes two characters).
  CSS_URL.lastIndex = 0;
  for (let m = CSS_URL.exec(css); m; m = CSS_URL.exec(css)) {
    let j = m.index + 4;
    while (j < css.length && /\s/.test(css[j])) j++;
    if (css[j] === '"' || css[j] === "'") j++;
    if (css[j] !== '#') {
      // The target ends at ), a quote or a space, so the message shows the URL and nothing after it.
      let end = j;
      while (end < css.length && end - j < 60 && !/[\s)'"]/.test(css[end])) end++;
      errors.add(`carica una risorsa esterna da url(${css.slice(j, end)}) in ${where}`);
      return;
    }
  }
}

/** The errors of every SVG among a book's assets. */
export function validateSvgAssets(assets: Record<string, Uint8Array>): string[] {
  return Object.entries(assets)
    .filter(([path]) => isSvgAssetPath(path))
    .flatMap(([path, data]) => svgAssetErrors(path, data));
}
