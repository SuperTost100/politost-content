import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let core: typeof import('../src/index.ts');
before(async () => {
  (globalThis as { window?: unknown }).window = new JSDOM('').window;
  core = await import('../src/index.ts');
});

const chapter = (label: string, caption: string) =>
  `---\nchapter: 1\ntitle: Uno\n---\n\n## p1 | Primo\n\nTesto.\n\n:::image{src="assets/a.svg" alt="Una retta" caption="${caption}"}\n:::\n\n:::formula{id="1.1" label="${label}"}\n$$x$$\n:::\n`;

describe('formulas in captions and formula names', () => {
  it('renders $…$ and escapes the rest', () => {
    for (const options of [undefined, { mathTrusted: true }]) {
      const html = core.renderTextWithMath('Limite per $x \\to 0$ di <b>a</b> & **b**', options);
      assert.match(html, /class="katex"/);
      assert.ok(html.includes('di &lt;b&gt;a&lt;/b&gt; &amp; **b**'), html);
    }
    assert.equal(core.renderTextWithMath('Velocità media'), 'Velocità media');
  });

  it('renders the name of a printed formula', () => {
    const formula = { id: '1.1', chapter: 1, number: 1, label: 'Relazione tra $K_p$ e $K_c$', latex: '$$x$$' };
    for (const options of [undefined, { mathTrusted: true }]) {
      const header = core.renderNumberedFormulaHtml(formula, 'print', options).split('formula-body')[0];
      assert.equal(header.split('class="katex"').length - 1, 2);
      assert.ok(!header.includes('$'));
    }
  });

  it('gives the plain text for an accessible name', () => {
    assert.equal(core.textWithMathToPlain('Relazione tra $K_p$ e $K_c$'), 'Relazione tra Kp e Kc');
    assert.equal(core.textWithMathToPlain('Se $a<b$ & "c"'), 'Se a<b & "c"');
    assert.equal(core.textWithMathToPlain('Velocità media'), 'Velocità media');
    assert.equal(core.textWithMathToPlain('Rotto $\\nope$'), 'Rotto \\nope');
  });

  it('keeps the formulas of a caption in the block the reader gets', () => {
    const parsed = core.parseChapterMarkdown(chapter('Nome', 'Fig. 1.1 — Al tendere di $\\bar{x}$ a $x_0$'), 1);
    const image = core.parseContentBlocks(parsed.paragraphs[0].content).find((b) => b.type === 'image');
    assert.equal(image?.type === 'image' && image.caption, 'Fig. 1.1 — Al tendere di $\\bar{x}$ a $x_0$');
  });

  it('reports LaTeX that does not render, in a name and in a caption', () => {
    const errors = (label: string, caption: string) => core.validateChapter(chapter(label, caption), 1).errors.filter((e) => e.includes('LaTeX'));
    assert.deepEqual(errors('Rotore in $\\mathbb R^3$', 'Fig. 1.1 — $\\bar{x}$ e $x^\\alpha$'), []);
    assert.equal(errors('Nome $\\nope$', 'Fig. 1.1 — testo').length, 1);
    assert.equal(errors('Nome', 'Fig. 1.1 — $\\nope$').length, 1);
  });
});
