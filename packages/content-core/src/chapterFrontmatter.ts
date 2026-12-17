import { normalizeNewlines } from './parser';

/**
 * The closing `---` is alone on its line, as in FRONTMATTER_BLOCK. The title is the rest of its line, trimmed in code:
 * a lazy title followed by `\s*` made a long run of spaces take time quadratic in its length.
 */
const FRONTMATTER = /^---\s*\nchapter:\s*(\d+)\s*\ntitle:(.*)\n---(?=[ \t]*(?:\n|$))\s*\n?/;

export function parseChapterFrontmatter(raw: string): {
  chapterNumber: number;
  title: string;
  body: string;
} {
  raw = normalizeNewlines(raw);
  const m = raw.match(FRONTMATTER);
  if (!m || !m[2].trim()) {
    throw new Error('Frontmatter mancante — atteso blocco --- con chapter e title');
  }
  return {
    chapterNumber: Number(m[1]),
    title: m[2].trim(),
    body: raw.slice(m[0].length),
  };
}

export function withChapterFrontmatter(
  body: string,
  chapterNumber: number,
  title: string,
): string {
  return `---\nchapter: ${chapterNumber}\ntitle: ${title}\n---\n\n${body.replace(/^\n+/, '')}`;
}
