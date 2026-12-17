import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { parseChapterFrontmatter } from '../src/chapterFrontmatter';
import { parseChapterMarkdown } from '../src/parser';
import { serializeChapter } from '../src/serializeChapter';
import { validateChapter } from '../src/validateChapter';

const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/02-nel-libro.md');

test('serializeChapter round-trip passes validateChapter', () => {
  const raw = readFileSync(fixture, 'utf8');
  const { chapterNumber, title } = parseChapterFrontmatter(raw);
  const parsed = parseChapterMarkdown(raw, chapterNumber);
  const roundTripped = serializeChapter(parsed, title, chapterNumber);

  assert.equal(validateChapter(raw, chapterNumber).valid, true);
  assert.equal(validateChapter(roundTripped, chapterNumber).valid, true);
});

test('serializeChapter keeps } inside a quoted image alt', () => {
  const raw = `---
chapter: 1
title: T
---

## p1 | Test

:::image{src="assets/fig.png" alt="caption with } brace" caption="ok"}
:::
`;
  const parsed = parseChapterMarkdown(raw, 1);
  assert.match(parsed.paragraphs[0].content, /\} brace/);
  const out = serializeChapter(parsed, 'T', 1);
  assert.match(out, /alt="caption with \} brace"/);
});

test('serializeChapter keeps $$ in display formulas', () => {
  const raw = '## p1 | Uno\n\nTesto.\n\n:::formula{id="1.1" label="Vel"}\n$$v = \\frac{s}{t}$$\n:::\n';
  const out = serializeChapter(parseChapterMarkdown(raw, 1), 'T', 1);
  assert.ok(out.includes('$$v = \\frac{s}{t}$$'), out);
});

test('serializeChapter leaves a marker that is not JSON as text instead of throwing', () => {
  const raw = '## p1 | Uno\n\n<!--IMAGE:{x}-->\n';
  const out = serializeChapter(parseChapterMarkdown(raw, 1), 'Uno', 1);
  assert.match(out, /<!--IMAGE:\{x\}-->/);
});

test('serializeChapter round-trips an image whose alt holds }-->', () => {
  const raw = '## p1 | Uno\n\n:::image{src="assets/a.png" alt="freccia }--> destra"}\n:::\n';
  const out = serializeChapter(parseChapterMarkdown(raw, 1), 'Uno', 1);
  assert.match(out, /:::image\{src="assets\/a.png" alt="freccia \}--> destra"\}\n:::/);
});

test('parseChapterFrontmatter accepts the title on the next line and blank lines before the closing ---', () => {
  for (const head of ['---\nchapter: 2\ntitle:\n  Due\n---\n', '---\nchapter: 2\ntitle: Due\n\n---\n', '---\nchapter: 2\ntitle: Due  \n---   \n\n']) {
    const { chapterNumber, title, body } = parseChapterFrontmatter(`${head}## p1 | Uno\n`);
    assert.deepEqual({ chapterNumber, title, body }, { chapterNumber: 2, title: 'Due', body: '## p1 | Uno\n' }, head);
  }
  for (const bad of ['---\nchapter: 2\ntitle:\n---\n', '---\nchapter: 2\ntitle: Due\nTre\n---\n', '---\nchapter: 2\ntitle: Due\n---x\n']) {
    assert.throws(() => parseChapterFrontmatter(`${bad}## p1 | Uno\n`), /Frontmatter mancante/, bad);
  }
});
