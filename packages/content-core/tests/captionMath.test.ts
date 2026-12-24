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
    assert.equal(core.textWithMathToPlain('$\\frac12$, $\\frac{a+b}{2}$, $\\sqrt{4}$, $\\sqrt[3]{x}$'), '1/2, (a+b)/2, √4, x^(1/3)');
    assert.equal(core.textWithMathToPlain('Norma in $\\mathbb R^3$ e $x_1^2$, $e^{-kt}$'), 'Norma in R^3 e x1^2, e^(−kt)');
    assert.equal(core.textWithMathToPlain('$\\sqrt[1+2]{x}$, ${\\frac23}^2$, ${\\frac23}_1^2$, $(a+b)^2$, $\\sin^2 x$, ${ab}^2$, $10^2$'), 'x^(1/(1+2)), (2/3)^2, (2/3)1^2, (a+b)^2, sin^2x, (ab)^2, 10^2');
  });

  it('keeps every part of a formula in the plain text', () => {
    for (const [tex, text] of [
      ['v_{\\max}^2', 'vmax^2'],
      ['\\frac{1}{2}mv_{\\max}^{2}', '1/2mvmax^2'],
      ['\\frac{\\sin}{\\cos}', '(sin)/(cos)'],
      ['\\frac{\\sin x}{\\cos x}', '(sinx)/(cosx)'],
      ['\\mathrm{SO}_4^{2-}', 'SO4^(2−)'],
      ['\\mathrm{Na}^+', 'Na^+'],
      ['\\mathrm{cm}^2', 'cm^2'],
      ['{2\\mathrm{cm}}^2', '(2cm)^2'],
      ['{dx}^2', '(dx)^2'],
      ['{\\Delta x}^2', '(Δx)^2'],
      ["f'(x)", 'f′(x)'],
      ["f''(x)", 'f′′(x)'],
      ['\\binom{n}{k}', '(n k)'],
      ['{\\frac{a}{b}}\'', '(a/b)′'],
      ['\\genfrac{(}{)}{2pt}{}{a}{b}', '(a/b)'],
      ['10^{-3}', '10^(−3)'],
    ]) {
      assert.equal(core.textWithMathToPlain(`$${tex}$`), text, tex);
    }
  });

  it('survives the character that marks a formula inside the library', () => {
    assert.equal(core.renderTextWithMath('$x$ \uE0000\uE000').split('class="katex"').length - 1, 1);
    assert.equal(core.textWithMathToPlain('$x$ \uE0000\uE000, \uE0009\uE000'), 'x 0, 9');
    assert.equal(core.renderTextWithMath('a\uE0009\uE000b'), 'a9b');
  });

  it('validates a chapter whose image marker has a caption that is not text', () => {
    const marker = '<!--IMAGE:{"src":"assets/a.svg","alt":"A","caption":5}-->';
    const raw = `---\nchapter: 1\ntitle: Uno\n---\n\n## p1 | Primo\n\nTesto.\n\n${marker}\n`;
    assert.deepEqual(core.extractImageRefs(marker), [{ src: 'assets/a.svg', alt: 'A' }]);
    assert.doesNotThrow(() => core.validateChapter(raw, 1));
  });

  it('reports the broken caption of an exercise once', () => {
    const eserciziRaw = '---\ntype: esercizi\n---\n\n:::exercise{id="e1" chapter="1"}\nTesto.\n\n:::image{src="assets/a.svg" alt="A" caption="$\\nope$"}\n:::\n\nAltro.\n:::\n';
    const config = { id: 'demo-book', title: 'Demo', subject: 'Fisica', chapters: [{ id: 'uno', file: 'a.md', number: 1 }] };
    const { warnings } = core.validateBundle(config, { 'a.md': '## p1 | Uno\n\nTesto.\n' }, {}, { eserciziRaw });
    assert.equal(warnings.filter((w) => w.includes('LaTeX')).length, 1);
  });

  it('keeps the formulas of a caption in the block the reader gets', () => {
    const parsed = core.parseChapterMarkdown(chapter('Nome', 'Fig. 1.1 — Al tendere di $\\bar{x}$ a $x_0$'), 1);
    const image = core.parseContentBlocks(parsed.paragraphs[0].content).find((b) => b.type === 'image');
    assert.equal(image?.type === 'image' && image.caption, 'Fig. 1.1 — Al tendere di $\\bar{x}$ a $x_0$');
  });

  it('warns about LaTeX that does not render, in a name and in a caption, and keeps the book valid', () => {
    const warnings = (label: string, caption: string) => core.validateChapter(chapter(label, caption), 1).warnings.filter((w) => w.includes('LaTeX'));
    const errors = (label: string, caption: string) => core.validateChapter(chapter(label, caption), 1).errors.filter((e) => e.includes('LaTeX'));
    assert.deepEqual(errors('Rotore in $\\mathbb R^3$', 'Fig. 1.1 — $\\bar{x}$ e $x^\\alpha$'), []);
    assert.deepEqual(errors('Nome $\\nope$', 'Fig. 1.1 — testo'), []);
    assert.equal(warnings('Nome $\\nope$', 'Fig. 1.1 — testo').length, 1);
    assert.deepEqual(errors('Nome', 'Fig. 1.1 — $\\nope$'), []);
    assert.equal(warnings('Nome', 'Fig. 1.1 — $\\nope$').length, 1);
  });
});
