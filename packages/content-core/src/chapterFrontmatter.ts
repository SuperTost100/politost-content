import { normalizeNewlines } from './parser';

/**
 * The head up to `title:`, then the first line holding only `---`, as in FRONTMATTER_BLOCK. The title is what lies
 * between them, trimmed in code: one line, which may start on the next line or have blank lines after it. Matching
 * the title with a lazy group between two `\s*` made a long run of spaces take time quadratic in its length.
 */
const HEAD = /^---\s*\nchapter:\s*(\d+)\s*\ntitle:/;
const CLOSE = /\n---[^\S\n]*(?=\n|$)\s*/g;

export function parseChapterFrontmatter(raw: string): {
  chapterNumber: number;
  title: string;
  body: string;
} {
  raw = normalizeNewlines(raw);
  const head = HEAD.exec(raw);
  CLOSE.lastIndex = head ? head[0].length : 0;
  const close = head ? CLOSE.exec(raw) : null;
  const title = head && close ? raw.slice(head[0].length, close.index).trim() : '';
  if (!head || !close || !title || title.includes('\n')) {
    throw new Error('Frontmatter mancante — atteso blocco --- con chapter e title');
  }
  return {
    chapterNumber: Number(head[1]),
    title,
    body: raw.slice(close.index + close[0].length),
  };
}

export function withChapterFrontmatter(
  body: string,
  chapterNumber: number,
  title: string,
): string {
  return `---\nchapter: ${chapterNumber}\ntitle: ${title}\n---\n\n${body.replace(/^\n+/, '')}`;
}
