import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseChapterMarkdown,
  parseExercises,
  preprocessContent,
  buildFormulaIndex,
  extractImageRefs,
  hasExternalImageMarkdown,
  countOrphanFormulaLines,
  processImageBlocks,
} from '../src/parser.ts';

const SAMPLE_CHAPTER = `---
chapter: 2
title: Test
---

## p1 | Intro

Text with {{formula:2.1}}.

:::formula{id="2.1" label="Test formula"}
$$x = 1$$
:::

:::image{src="assets/diagram.svg" alt="Diagram" caption="Fig 1"}
:::
`;

describe('parseChapterMarkdown', () => {
  it('parses paragraphs and formulas', () => {
    const ch = parseChapterMarkdown(SAMPLE_CHAPTER, 2);
    assert.equal(ch.paragraphs.length, 1);
    assert.equal(ch.paragraphs[0].id, 'p1');
    assert.equal(ch.formulas.length, 1);
    assert.equal(ch.formulas[0].id, '2.1');
    assert.equal(ch.formulas[0].label, 'Test formula');
  });

  it('rejects external image markdown', () => {
    assert.equal(hasExternalImageMarkdown('![](https://evil.com/x.png)'), true);
    assert.equal(hasExternalImageMarkdown('![](assets/missing.png)'), true);
    assert.equal(hasExternalImageMarkdown(':::image{src="assets/a.svg" alt="x"}'), false);
  });

  it('strips the heading title from paragraph content', () => {
    const ch = parseChapterMarkdown(SAMPLE_CHAPTER, 2);
    assert.equal(ch.paragraphs[0].title, 'Intro');
    assert.match(ch.paragraphs[0].content, /^Text with/);
  });

  it('reads formula id and label in either order and keeps ::: inside latex', () => {
    const reorder = '## p1 | T\n\n:::formula{label="1.1" id="1.1"}\n$$x$$\n:::\n';
    const triple = '## p1 | T\n\n:::formula{id="1.1" label="X"}\n$$a ::: b$$\n:::\n';
    assert.equal(parseChapterMarkdown(reorder, 1).formulas.length, 1);
    const ch = parseChapterMarkdown(triple, 1);
    assert.equal(ch.formulas.length, 1);
    assert.equal(ch.formulas[0].latex, '$$a ::: b$$');
  });

  it('extracts image refs from blocks', () => {
    const refs = extractImageRefs(SAMPLE_CHAPTER);
    assert.equal(refs.length, 1);
    assert.equal(refs[0].src, 'assets/diagram.svg');
  });

  it('keeps } inside a quoted image alt', () => {
    const raw = ':::image{src="assets/fig.png" alt="caption with } brace" caption="ok"}\n:::\n';
    const processed = processImageBlocks(raw);
    assert.match(processed, /<!--IMAGE:/);
    const refs = extractImageRefs(raw);
    assert.equal(refs.length, 1);
    assert.match(refs[0].alt, /\}/);
    assert.match(extractImageRefs(processed)[0].alt, /\}/);
  });

  it('keeps an open interval in a caption out of the link after the image', () => {
    const raw = ':::image{src="assets/a.png" alt="su [0,1[" caption="su ]0,1[ senza massimo"}\n:::\n\nVedi il [capitolo 5](ref:chapter/5#p4).';
    const content = preprocessContent(raw);
    assert.match(content, /Vedi il \[\[link:chapter\/5#p4\|capitolo 5\]\]\.$/);
    assert.deepEqual(extractImageRefs(content), [{ src: 'assets/a.png', alt: 'su [0,1[', caption: 'su ]0,1[ senza massimo' }]);
  });

  it('starts a link label after the last blank line or image, and keeps an interval inside the label', () => {
    const link = (text: string) => preprocessContent(text).replace(/<!--IMAGE:.*-->/, '<image>');
    assert.equal(link('Su ]0,1[ no.\n\nVedi [cap 5](ref:chapter/5#p4).'), 'Su ]0,1[ no.\n\nVedi [[link:chapter/5#p4|cap 5]].');
    const image = ':::image{src="assets/a.png" alt="[grafico]"}\n:::';
    assert.equal(link(`Su ]0,1[ no.\n${image}\nVedi [cap 5](ref:chapter/5#p4).`), 'Su ]0,1[ no.\n<image>\nVedi [[link:chapter/5#p4|cap 5]].');
    assert.equal(link('Su ]0,1[ no.\n\nVedi cap 5](ref:chapter/5#p4).'), 'Su ]0,1[ no.\n\nVedi cap 5](ref:chapter/5#p4).');
    assert.equal(link('Il [caso $[a,b[$\nchiuso](ref:chapter/5#p4).'), 'Il [[link:chapter/5#p4|caso $[a,b[$\nchiuso]].');
    assert.equal(link('La [relazione `a-->b`](ref:chapter/5#p4).'), 'La [[link:chapter/5#p4|relazione `a-->b`]].');
  });

  it('leaves an unclosed image as text and keeps the theorem after it whole', () => {
    const raw = '## p1 | T\n\n:::image{src="assets/a.png" alt="A"}\n\n:::theorem{id="1.1"}\nEnunciato.\n:::\n';
    const content = parseChapterMarkdown(raw, 1).paragraphs[0].content;
    assert.doesNotMatch(content, /<!--IMAGE:/);
    assert.match(content, /^:::theorem\{id="1.1"\}\nEnunciato\.\n:::$/m);
  });

  it('ends the frontmatter at a --- line, not at --- inside a title', () => {
    const raw = '---\nchapter: 1\ntitle: Cinematica---moto\n---\n\n## p1 | Uno\n\nTesto.\n';
    const ch = parseChapterMarkdown(raw, 1);
    assert.equal(ch.paragraphs[0].content, 'Testo.');
    assert.equal(ch.warnings, undefined);
    const ex = parseExercises('---\ntype: esercizi\nnote: a---b\n---\n:::exercise{id="e1"}\nDomanda.\n:::\n');
    assert.equal(ex.length, 1);
    assert.equal(ex[0].question, 'Domanda.');
  });

  it('ends an empty frontmatter at the line right after it, not at a later rule', () => {
    const ch = parseChapterMarkdown('---\n---\n## p1 | Uno\n\nPrima.\n\n---\n\nDopo.\n', 1);
    assert.match(ch.paragraphs[0].content, /^Prima\.\n\n---\n\nDopo\.$/);
    const ex = parseExercises('---\n---\n:::exercise{id="e1"}\nDomanda.\n:::\n\n---\n');
    assert.equal(ex.length, 1);
  });

  it('keeps an image whose alt holds }--> or < whole', () => {
    const raw = '## p1 | T\n\n:::image{src="assets/a.png" alt="freccia }--> a <b> destra"}\n:::\n';
    const content = parseChapterMarkdown(raw, 1).paragraphs[0].content;
    assert.doesNotMatch(content, /[<>].*[<>].*-->/s, 'no raw < or > inside the marker JSON');
    assert.deepEqual(extractImageRefs(content), [{ src: 'assets/a.png', alt: 'freccia }--> a <b> destra' }]);
  });

  it('keeps an image block that has no alt', () => {
    const raw = ':::image{src="assets/x.png"}\n:::\n';
    assert.match(processImageBlocks(raw), /:::image\{src="assets\/x.png"\}/);
  });

  it('counts orphan :::formula lines and surfaces parse warnings', () => {
    const raw = `## p1 | X

:::formula{a = 1}
:::formula{id="1.1" label="Ok"}
$$
x
$$
:::
`;
    assert.equal(countOrphanFormulaLines(raw), 1);
    const ch = parseChapterMarkdown(raw, 1);
    assert.ok(ch.warnings?.some((w) => w.includes('non canoniche')));
  });
  it('reads CRLF files like LF files', () => {
    const lf = '---\nchapter: 1\ntitle: T\n---\n\n## p1 | Uno\n\nA\n\n:::formula{id="1.1" label="L"}\n$$x$$\n:::\n';
    const crlf = parseChapterMarkdown(lf.replace(/\n/g, '\r\n'), 1);
    assert.deepEqual(crlf, parseChapterMarkdown(lf, 1));
    assert.equal(crlf.formulas.length, 1);
  });

  it('keeps text before the first paragraph in p1 and warns', () => {
    const ch = parseChapterMarkdown('Intro.\n\n## p1 | Uno\n\nA\n\n## p2 | Due\n\nB\n', 1);
    assert.deepEqual(
      ch.paragraphs.map((p) => [p.id, p.content]),
      [['p1', 'Intro.\n\nA'], ['p2', 'B']],
    );
    assert.ok(ch.warnings?.some((w) => w.includes('Testo prima di ## p1')));
  });
});

describe('preprocessContent', () => {
  it('converts formula hover and links', () => {
    const out = preprocessContent('See {{formula:1.1}} and [cap](ref:chapter/1#p2).');
    assert.match(out, /\[\[hover:1\.1\]\]/);
    assert.match(out, /\[\[link:chapter\/1#p2\|cap\]\]/);
  });
});

describe('parseExercises', () => {
  it('parses nested hint and solution', () => {
    const raw = `:::exercise{id="E1.1" chapter="1" difficulty="facile"}
## Domanda
Q?

:::hint
H
:::

:::solution
S
:::
:::`;
    const ex = parseExercises(raw);
    assert.equal(ex.length, 1);
    assert.equal(ex[0].hint, 'H');
    assert.equal(ex[0].solution, 'S');
  });

  it('keeps hint and solution after an image block in the question', () => {
    const raw = `:::exercise{id="E1.2" chapter="1"}
## Domanda
Guarda la figura.

:::image{src="assets/a.png" alt="A"}
:::

Quanto vale x?

:::hint
H
:::

:::solution
S
:::
:::

:::exercise{id="E1.3" chapter="1"}
Dopo
:::`;
    const ex = parseExercises(raw);
    assert.deepEqual(ex.map((e) => e.id), ['E1.2', 'E1.3']);
    assert.equal(ex[0].hint, 'H');
    assert.equal(ex[0].solution, 'S');
    assert.match(ex[0].question, /:::image\{src="assets\/a.png" alt="A"\}\n:::\n\nQuanto vale x\?/);
  });

  it('reads an image block written on one line as opening and closing itself', () => {
    const raw = `:::exercise{id="E1.4" chapter="1"}
Figura :
:::image{src="assets/a.png" alt="A"} :::
Domanda
:::solution
S
:::
:::`;
    const ex = parseExercises(raw);
    assert.equal(ex.length, 1);
    assert.equal(ex[0].solution, 'S');
    assert.match(ex[0].question, /Domanda/);
  });

  it('keeps a mid-line ::: inside the hint and still returns an unclosed exercise', () => {
    const hintWithFence = `:::exercise{id="H06-a" chapter="1"}
## Domanda
What is 2+2?

:::hint
Use :::nested fence inside hint
:::

:::solution
4
:::
:::`;
    const unclosed = `:::exercise{id="H06-b" chapter="1"}
## Domanda
Never closed exercise body
`;
    const parsed = parseExercises(hintWithFence);
    assert.equal(parsed[0].hint, 'Use :::nested fence inside hint');
    assert.equal(parsed[0].solution, '4');
    const both = parseExercises(`${hintWithFence}\n${unclosed}`);
    assert.deepEqual(both.map((e) => e.id), ['H06-a', 'H06-b']);
  });
});

describe('parseExercises CRLF', () => {
  it('reads exercise blocks with CRLF line endings', () => {
    const raw = '---\ntype: esercizi\n---\n\n:::exercise{id="E1.1"}\nQ\n:::hint\nH\n:::\n:::solution\nS\n:::\n:::\n';
    const [ex] = parseExercises(raw.replace(/\n/g, '\r\n'));
    assert.deepEqual([ex.id, ex.question, ex.hint, ex.solution], ['E1.1', 'Q', 'H', 'S']);
  });
});

describe('buildFormulaIndex', () => {
  it('indexes formulas by id across chapters', () => {
    const ch = parseChapterMarkdown(SAMPLE_CHAPTER, 2);
    const idx = buildFormulaIndex([ch]);
    assert.equal(idx.get('2.1')?.label, 'Test formula');
  });
});
