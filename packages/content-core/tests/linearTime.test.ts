import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

// A book file is untrusted input: an opening that never closes must not make each opening scan to the end
// of the text, which made a 1 KB package hold the reader for minutes.
before(() => {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
  (globalThis as { window: unknown }).window = dom.window;
});

const SIZE = 1024 * 1024;
const BUDGET_MS = 1000;

function repeat(unit: string): string {
  return unit.repeat(Math.ceil(SIZE / unit.length));
}

function growingBacktickRuns(): string {
  let text = '';
  for (let n = 1; text.length < SIZE; n++) text += `${'`'.repeat(n)}a`;
  return text;
}

const PATTERNS: [string, string][] = [
  ['an image block that never closes, one per line', repeat(':::image{\n')],
  ['image openings on one line', repeat(':::image{ ')],
  ['an image marker that never closes', repeat('<!--IMAGE:{"a ')],
  ['formula openings on separate lines', repeat(':::formula{}\n')],
  ['formula openings on one line', repeat(':::formula{ ')],
  ['exercise openings', repeat(':::exercise{\n')],
  ['a ref link label that never closes', repeat('a [ ')],
  ['a markdown image that never closes', repeat('![ ')],
  ['display math that never closes', repeat('a \\[ ')],
  ['inline math that never closes', repeat('a \\( ')],
  ['a [[link: that never closes', repeat('[[link:a ')],
  ['a [[link: label that never closes', repeat('[[link:a|b ')],
  ['generator markup that never closes', repeat('<invoke ')],
  ['one long backtick run', repeat('`')],
  ['backtick runs of growing length', growingBacktickRuns()],
  ['one long tilde run', repeat('~')],
];

function timed(fn: () => unknown): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

// A step over the budget passes only if it is provably linear: on a quarter of the text it must take more
// than an eighth of the time (linear gives about a quarter, quadratic a sixteenth). Slow CI runners hit the
// budget on linear steps whose cost is markdown-it's own, so the absolute limit alone fails at random.
const QUARTER_RATIO_LIMIT = 8;

type Mods = typeof import('../src/parser.ts') &
  typeof import('../src/renderContent.ts') &
  typeof import('../src/validateChapter.ts') &
  typeof import('../src/serializeChapter.ts');

function steps(text: string, mods: Mods): [string, () => unknown][] {
  const {
    parseChapterMarkdown,
    parseExercises,
    preprocessContent,
    parseContentBlocks,
    validateChapter,
    validateBundle,
    serializeChapter,
  } = mods;
  const chapter = `## p1 | T\n\n${text}`;
  const exercises = `---\ntype: esercizi\n---\n:::exercise{id="e1"}\n${text}\n:::\n`;
  return [
    ['parseChapterMarkdown', () => parseChapterMarkdown(chapter, 1)],
    ['parseExercises', () => parseExercises(exercises)],
    ['validateChapter', () => validateChapter(chapter, 1, { profile: 'ship' })],
    [
      'validateBundle with exercises',
      () =>
        validateBundle(
          { id: 'x', chapters: [{ id: 'c', number: 1, file: 'c.md' }] },
          { 'c.md': '## p1 | T\n\nx\n' },
          {},
          { eserciziRaw: exercises },
        ),
    ],
    ['parseContentBlocks', () => parseContentBlocks(preprocessContent(text))],
    ['serializeChapter', () => serializeChapter(parseChapterMarkdown(chapter, 1), 'T', 1)],
  ];
}

describe('hostile text takes time linear in its size', () => {
  for (const [name, text] of PATTERNS) {
    it(`${name}: 1 MB parses, validates and renders in under ${BUDGET_MS} ms each, or provably linearly`, async () => {
      const mods = {
        ...(await import('../src/parser.ts')),
        ...(await import('../src/renderContent.ts')),
        ...(await import('../src/validateChapter.ts')),
        ...(await import('../src/serializeChapter.ts')),
      };
      const quarter = steps(text.slice(0, Math.floor(text.length / 4)), mods);
      steps(text, mods).forEach(([step, fn], i) => {
        const ms = timed(fn);
        if (ms < BUDGET_MS) return;
        const quarterMs = timed(quarter[i][1]);
        assert.ok(
          ms < quarterMs * QUARTER_RATIO_LIMIT,
          `${step} took ${ms.toFixed(0)} ms, and ${quarterMs.toFixed(0)} ms on a quarter of the text`,
        );
      });
    });
  }

  it(`a chapter title padded with 1 MB of spaces: parseChapterFrontmatter in under ${BUDGET_MS} ms`, async () => {
    const { parseChapterFrontmatter } = await import('../src/chapterFrontmatter.ts');
    const raw = `---\nchapter: 1\ntitle: a${' '.repeat(SIZE)}b\n`;
    const ms = timed(() => assert.throws(() => parseChapterFrontmatter(raw)));
    assert.ok(ms < BUDGET_MS, `parseChapterFrontmatter took ${ms.toFixed(0)} ms`);
  });
});
