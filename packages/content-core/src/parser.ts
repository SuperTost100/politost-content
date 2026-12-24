import type { Chapter, Exercise, FormulaRef, Paragraph } from './types/smartbook';

/** id and label, either order. Shared with validateChapter's formulaOpenRe. */
export const CANONICAL_FORMULA_OPEN =
  /^:::formula\{(?:id="[^"]+"\s+label="[^"]+"|label="[^"]+"\s+id="[^"]+")\}/;
/** The opening line of a numbered formula. Anchored at line start, so the scan per line stays on that line. */
const FORMULA_OPEN = /^:::formula\{([^\n}]*)\}\n/gm;
const FENCE_CLOSE_LINE = /^:::$/gm;

/** Lines starting with :::formula{ that are not a canonical opening tag. */
export function countOrphanFormulaLines(raw: string): number {
  let n = 0;
  for (const line of raw.split('\n')) {
    if (line.startsWith(':::formula{') && !CANONICAL_FORMULA_OPEN.test(line)) n++;
  }
  return n;
}
/**
 * Inside `{...}` / JSON, on one line: a `}` inside double quotes stays in the value.
 * Image blocks and markers start a line and stay on it, so a hostile file cannot make every opening scan to the end.
 */
const IMAGE_QUOTED_BRACE_RE = /(?:[^}"\\\n]|\\.|"(?:[^"\\\n]|\\.)*")*/;
export const IMAGE_QUOTED_BRACE = IMAGE_QUOTED_BRACE_RE.source;
/** The closing `:::` is alone on the same line or on the next one, so it cannot be taken from a later block. */
const IMAGE_BLOCK = new RegExp(
  `^:::image\\{(${IMAGE_QUOTED_BRACE})\\}[ \\t]*\\n?:::[ \\t]*$`,
  'gm',
);
/** The `<!--IMAGE:{json}-->` marker the parser puts where an image block was. Use with the `gm` flags. */
export const IMAGE_MARKER_SOURCE = `^<!--IMAGE:(\\{${IMAGE_QUOTED_BRACE}\\})-->`;
const IMAGE_MARKER = new RegExp(IMAGE_MARKER_SOURCE, 'gm');
const EXERCISE_OPEN = /^:::exercise\{([^}\n]+)\}\n/gm;
/** `:::hint`, `:::solution`, `:::exercise`, a box such as `:::proof`, or any `:::name{...}` such as `:::image{...}`. */
const BLOCK_OPEN_LINE =
  /^:::(?:(?:exercise|hint|solution|definition|theorem|proof|example|mistake|remark)(?=[{\s]|$)|[a-z][\w-]*\{)/;
/** `:::image{...} :::` on one line opens and closes itself. */
const SELF_CLOSED_LINE = /\}[ \t]*:::[ \t]*$/;
const PARA_HEADER = /^## (p\d+) \| (.+)$/gm;
/** YAML frontmatter at the top of a chapter or exercise file. Each `---` is alone on its line. */
// [^\S\n] is whitespace on the same line, U+00A0 included, as parseChapterFrontmatter accepts it.
export const FRONTMATTER_BLOCK = /^---[^\S\n]*\n(?:[\s\S]*?\n)??---[^\S\n]*(?:\n+|$)/;
// The same line starts the parser uses: PARA_HEADER's m flag also starts a line after U+2028 and U+2029, while
// ::: blocks are found in lines split at \n.
const CONTENT_LINE = /(?:^|[\n\u2028\u2029])## p\d+ \||(?:^|\n):::/;

/**
 * True when the frontmatter holds a paragraph heading or a ::: block: its closing line was not a bare ---, and a later
 * horizontal rule closed it, so the parser would drop everything before that rule.
 */
export function frontmatterSwallowsContent(raw: string): boolean {
  const block = FRONTMATTER_BLOCK.exec(raw);
  return !!block && CONTENT_LINE.test(block[0]);
}

/** CRLF and lone CR become LF, so files saved on Windows parse like the rest. */
export function normalizeNewlines(raw: string): string {
  return raw.replace(/\r\n?/g, '\n');
}

export interface ImageRef {
  src: string;
  alt: string;
  caption?: string;
}

function parseImageAttrs(attrs: string): ImageRef | null {
  const src = attrs.match(/src="([^"]+)"/)?.[1];
  const alt = attrs.match(/alt="([^"]+)"/)?.[1];
  const caption = attrs.match(/caption="([^"]+)"/)?.[1];
  if (!src || !alt) return null;
  return { src, alt, caption };
}

/** `<` and `>` are escaped in the JSON, so an `alt` such as `a }--> b` cannot end the comment early. */
function imageMarker(ref: ImageRef): string {
  return `<!--IMAGE:${JSON.stringify(ref).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')}-->`;
}

export function processImageBlocks(content: string): string {
  return content.replace(IMAGE_BLOCK, (full, attrs: string) => {
    const ref = parseImageAttrs(attrs);
    return ref ? imageMarker(ref) : full;
  });
}

/**
 * Line numbers, from 1, of `:::image{` lines that are not part of a whole image block, so the reader shows them as text:
 * the closing `:::` is missing, or the attributes do not end on the line.
 */
export function brokenImageLines(content: string): number[] {
  const whole = content.replace(IMAGE_BLOCK, (block) => block.replace(/[^\n]/g, ' '));
  return whole.split('\n').flatMap((line, i) => (line.startsWith(':::image{') ? [i + 1] : []));
}

export function extractImageRefs(content: string): ImageRef[] {
  const refs: ImageRef[] = [];
  for (const match of content.matchAll(IMAGE_BLOCK)) {
    const ref = parseImageAttrs(match[1]);
    if (ref) refs.push(ref);
  }
  for (const match of content.matchAll(IMAGE_MARKER)) {
    try {
      const { caption, ...parsed } = JSON.parse(match[1]) as ImageRef;
      if (parsed.src && parsed.alt) refs.push(typeof caption === 'string' ? { ...parsed, caption } : parsed);
    } catch { /* */ }
  }
  return refs;
}

/** True when the text has `![alt](url)`, as `/!\[[^\]]*\]\([^)]*\)/` finds it, in time linear in the text. */
export function hasExternalImageMarkdown(content: string): boolean {
  const lastParen = content.lastIndexOf(')');
  let open = content.indexOf('![');
  while (open !== -1) {
    const close = content.indexOf(']', open + 2);
    if (close === -1) return false;
    if (content[close + 1] === '(' && lastParen > close + 1) return true;
    // Every `![` before `close` ends its alt text at `close` too, so none of them can match.
    open = content.indexOf('![', close + 1);
  }
  return false;
}

function readFormulaAttrs(attrs: string): { id: string; label: string } | null {
  if (!CANONICAL_FORMULA_OPEN.test(`:::formula{${attrs}}`)) return null;
  const id = /\bid="([^"]+)"/.exec(attrs)?.[1];
  const label = /\blabel="([^"]+)"/.exec(attrs)?.[1];
  if (!id || !label) return null;
  return { id, label };
}

/**
 * Each `:::formula{attrs}` line, its LaTeX and the next `:::` line, replaced by `fn`, as
 * `/^:::formula\{([^\n}]*)\}\n([\s\S]*?)^:::$/gm` would, in time linear in the text.
 */
function replaceFormulaBlocks(text: string, fn: (full: string, attrs: string, latex: string) => string): string {
  const open = new RegExp(FORMULA_OPEN.source, 'gm');
  const close = new RegExp(FENCE_CLOSE_LINE.source, 'gm');
  let out = '';
  let pos = 0;
  let m: RegExpExecArray | null;
  while ((m = open.exec(text)) !== null) {
    const bodyStart = m.index + m[0].length;
    close.lastIndex = bodyStart;
    const c = close.exec(text);
    // No closing line after this opening means none after any later opening either.
    if (!c) break;
    const end = c.index + c[0].length;
    out += text.slice(pos, m.index) + fn(text.slice(m.index, end), m[1], text.slice(bodyStart, c.index));
    pos = end;
    open.lastIndex = end;
  }
  return out + text.slice(pos);
}

export function parseChapterMarkdown(raw: string, chapterNumber: number): Chapter {
  const paragraphs: Paragraph[] = [];
  const formulas: FormulaRef[] = [];

  const body = normalizeNewlines(raw).replace(FRONTMATTER_BLOCK, '');

  let formulaContent = replaceFormulaBlocks(body, (full, attrs, latex) => {
    const parsed = readFormulaAttrs(attrs);
    if (!parsed) return full;
    const [ch, num] = parsed.id.split('.').map(Number);
    formulas.push({
      id: parsed.id,
      chapter: ch,
      number: num,
      label: parsed.label,
      latex: latex.trim(),
    });
    return `<!--FORMULA:${parsed.id}-->`;
  });
  formulaContent = processImageBlocks(formulaContent);

  const headers = [...formulaContent.matchAll(PARA_HEADER)];
  // Text before the first header goes into p1, so nothing is dropped.
  const preamble = headers.length ? formulaContent.slice(0, headers[0].index).trim() : '';
  headers.forEach((match, i) => {
    const start = match.index + match[0].length;
    const content = formulaContent.slice(start, headers[i + 1]?.index ?? formulaContent.length).trim();
    paragraphs.push({
      id: match[1],
      title: match[2].trim(),
      content: i === 0 && preamble ? `${preamble}\n\n${content}`.trim() : content,
    });
  });

  const warnings: string[] = [];
  const orphanFormulas = countOrphanFormulaLines(body);
  if (orphanFormulas > 0) {
    warnings.push(
      `${orphanFormulas} riga/e :::formula non canoniche — usa :::formula{id="X.Y" label="…"}\\n$$…$$\\n:::`,
    );
  }
  if (preamble) {
    warnings.push(`Testo prima di ## ${headers[0][1]}: spostalo dentro un paragrafo`);
  }

  return {
    meta: { id: '', number: chapterNumber, title: '', file: '', printable: true },
    paragraphs,
    formulas,
    warnings: warnings.length ? warnings : undefined,
  };
}

/**
 * True when a line opens a `:::` block, so the next bare `:::` closes it and not the block around it.
 * Shared with validateExercises.
 */
export function opensFence(line: string): boolean {
  return BLOCK_OPEN_LINE.test(line) && !SELF_CLOSED_LINE.test(line);
}

function atLineStart(raw: string, idx: number): boolean {
  return idx === 0 || raw[idx - 1] === '\n';
}

/** Finds the `:::` that closes the block, counting nested blocks at line start (hint, solution, image). */
function findBlockClose(raw: string, bodyStart: number): number {
  let depth = 1;
  let pos = bodyStart;

  while (pos < raw.length) {
    const idx = raw.indexOf(':::', pos);
    if (idx === -1) return -1;
    if (!atLineStart(raw, idx)) {
      pos = idx + 3;
      continue;
    }

    const lineEnd = raw.indexOf('\n', idx);
    const line = raw.slice(idx, lineEnd === -1 ? raw.length : lineEnd);
    if (opensFence(line)) {
      depth++;
      pos = idx + 3;
      continue;
    }
    if (SELF_CLOSED_LINE.test(line)) {
      pos = idx + 3;
      continue;
    }

    depth--;
    if (depth === 0) return idx;
    pos = idx + 3;
  }

  return -1;
}

function readFence(
  body: string,
  name: 'hint' | 'solution',
): { text: string; start: number; end: number } | null {
  const re = new RegExp(`^:::${name}(?:\\{[^\\n]*\\})?[ \\t]*$`, 'm');
  const match = re.exec(body);
  if (!match) return null;
  let contentStart = match.index + match[0].length;
  if (body[contentStart] === '\n') contentStart += 1;
  const closeIdx = findBlockClose(body, contentStart);
  const end = closeIdx === -1 ? body.length : closeIdx + 3;
  const text = body.slice(contentStart, closeIdx === -1 ? body.length : closeIdx).trim();
  return { text, start: match.index, end };
}

export function parseExercises(raw: string, defaultType: 'esercizio' | 'esame' = 'esercizio'): Exercise[] {
  const body = normalizeNewlines(raw).replace(FRONTMATTER_BLOCK, '');
  const exercises: Exercise[] = [];
  const openRe = new RegExp(EXERCISE_OPEN.source, 'gm');
  let match: RegExpExecArray | null;

  while ((match = openRe.exec(body)) !== null) {
    const attrs = match[1];
    const bodyStart = match.index + match[0].length;
    const closeIdx = findBlockClose(body, bodyStart);
    const exerciseBody = (closeIdx === -1 ? body.slice(bodyStart) : body.slice(bodyStart, closeIdx)).trim();

    const id = attrs.match(/id="([^"]+)"/)?.[1] ?? '';
    const chapter = attrs.match(/chapter="(\d+)"/)?.[1];
    const difficulty = attrs.match(/difficulty="([^"]+)"/)?.[1] as Exercise['difficulty'];
    const type = attrs.match(/type="([^"]+)"/)?.[1] as 'esercizio' | 'esame' | undefined;

    const hint = readFence(exerciseBody, 'hint');
    const solution = readFence(exerciseBody, 'solution');
    let question = exerciseBody;
    for (const span of [hint, solution].filter((s) => s !== null).sort((a, b) => b.start - a.start)) {
      question = question.slice(0, span.start) + question.slice(span.end);
    }
    question = question.replace(/^## Domanda\n/, '').trim();

    exercises.push({
      id,
      chapter: chapter ? Number(chapter) : undefined,
      type: type ?? defaultType,
      question,
      hint: hint?.text,
      solution: solution?.text,
      difficulty,
    });

    openRe.lastIndex = closeIdx === -1 ? body.length : closeIdx + 3;
  }

  return exercises;
}

export function buildFormulaIndex(chapters: Chapter[]): Map<string, FormulaRef> {
  const index = new Map<string, FormulaRef>();
  for (const ch of chapters) {
    for (const f of ch.formulas) {
      index.set(f.id, f);
    }
  }
  return index;
}

/** {{formula:1.2}} → hover tooltip marker */
export function processInlineRefs(content: string): string {
  return content.replace(/\{\{formula:([\d.]+)\}\}/g, '[[hover:$1]]');
}

export interface RefLink {
  index: number;
  end: number;
  label: string;
  /** `formula/1.2` or `chapter/2#p1` */
  ref: string;
  /** Chapter number and paragraph id of a `chapter/` ref. */
  chapter?: string;
  paragraph?: string;
}

const REF_TARGET = /\]\(ref:(formula\/[\d.]+|chapter\/(\d+)#(p\d+))\)/y;

/**
 * Everything up to the last blank line or the end of the last image or formula marker. The text can start
 * inside the JSON of an image marker, so that one is known by its end.
 */
const EARLIER_BLOCKS = /^[\s\S]*(?:\n[^\S\n]*\n|"\}-->|<!--FORMULA:[\d.]+-->)/;

/**
 * Each `[label](ref:…)`, as `/\[([^\]]+)\]\(ref:(formula\/[\d.]+|chapter\/(\d+)#(p\d+))\)/g` finds them,
 * in time linear in the text. A label stays in its own block: an open bracket before a blank line or a
 * marker, such as the last one of `su ]0,1[` in a caption, does not start it. When `text` has its code
 * blanked, pass the original as `source`: a line of code only is not a blank line.
 */
export function findRefLinks(text: string, source = text): RefLink[] {
  const links: RefLink[] = [];
  const target = new RegExp(REF_TARGET.source, 'y');
  let open = text.indexOf('[');
  while (open !== -1) {
    const close = text.indexOf(']', open + 1);
    if (close === -1) break;
    target.lastIndex = close;
    const m = close > open + 1 ? target.exec(text) : null;
    const skipped = m ? EARLIER_BLOCKS.exec(source.slice(open, close))?.[0].length : undefined;
    if (skipped) open = text.indexOf('[', open + skipped);
    if (m && open !== -1 && open + 1 < close) {
      links.push({
        index: open,
        end: target.lastIndex,
        label: text.slice(open + 1, close),
        ref: m[1],
        ...(m[2] !== undefined ? { chapter: m[2], paragraph: m[3] } : {}),
      });
      open = text.indexOf('[', target.lastIndex);
    } else {
      // Every `[` before `close` ends its label at `close` too, so none of them can match.
      open = text.indexOf('[', close + 1);
    }
  }
  return links;
}

/** [text](ref:formula/1.2) or [text](ref:chapter/2#p1) */
export function processLinks(content: string): string {
  let out = '';
  let pos = 0;
  for (const link of findRefLinks(content)) {
    out += `${content.slice(pos, link.index)}[[link:${link.ref}|${link.label}]]`;
    pos = link.end;
  }
  return out + content.slice(pos);
}

export function preprocessContent(content: string): string {
  return processLinks(processInlineRefs(processImageBlocks(content)));
}

/** Box blocks of chapter text (content format 1.3). The reader draws each one as a box. */
export const BOX_NAMES = ['definition', 'theorem', 'proof', 'example', 'mistake', 'remark'] as const;
export type BoxName = (typeof BOX_NAMES)[number];
/** Values of `kind` on a `:::theorem`. Without `kind` it is a plain theorem. */
export const THEOREM_KINDS = ['proposition', 'corollary', 'lemma'] as const;
export type TheoremKind = (typeof THEOREM_KINDS)[number];

const BOX_NAME_GROUP = BOX_NAMES.join('|');
/** `:::name` or `:::name{attrs}`, alone on its line. The attributes run to the last `}`, so a title may hold `}`. */
const BOX_OPEN = new RegExp(`^:::(${BOX_NAME_GROUP})(?:\\{(.*)\\})?[ \\t]*$`);
/** Lines that start like a box opening, valid or not. The validator reports the invalid ones. */
export const BOX_OPEN_LIKE = new RegExp(`^:::(?:${BOX_NAME_GROUP})(?![\\w-])`);
const BOX_CLOSE = /^:::[ \t]*$/;
const BOX_ATTRS = /^(?:[ \t]*[A-Za-z][\w-]*="[^"\n]*")*[ \t]*$/;
const BOX_ATTR = /([A-Za-z][\w-]*)="([^"\n]*)"/g;

export interface BoxOpening {
  name: BoxName;
  /** Each `name="value"` pair. When a name repeats, the first value wins. */
  attrs: Record<string, string>;
  /** False when the text inside `{…}` is not a list of `name="value"` pairs. */
  attrsValid: boolean;
}

export function readBoxOpening(line: string): BoxOpening | null {
  const m = BOX_OPEN.exec(line);
  if (!m) return null;
  const raw = m[2] ?? '';
  const attrs: Record<string, string> = {};
  for (const [, key, value] of raw.matchAll(BOX_ATTR)) {
    if (!(key in attrs)) attrs[key] = value;
  }
  return { name: m[1] as BoxName, attrs, attrsValid: BOX_ATTRS.test(raw) };
}

export interface BoxSpan extends BoxOpening {
  /** Line index of the opening line. */
  open: number;
  /** Line index of the closing `:::`, or -1 when the block is not closed and runs to the last line. */
  close: number;
  /** The `:::proof` attached to a theorem. */
  proof?: BoxSpan;
}

/** Line after the box, or after its attached proof. */
export function boxEnd(span: BoxSpan, lineCount: number): number {
  const last = span.proof ?? span;
  return last.close === -1 ? lineCount : last.close + 1;
}

/** A line that opens a block inside a box: another box, or a fence such as a non-canonical `:::formula{…}`. */
function opensNested(line: string): boolean {
  return BOX_OPEN.test(line) || (opensFence(line) && !BOX_OPEN_LIKE.test(line));
}

function findBoxClose(lines: string[], from: number): number {
  let depth = 1;
  for (let i = from; i < lines.length; i++) {
    if (opensNested(lines[i])) depth++;
    else if (BOX_CLOSE.test(lines[i]) && --depth === 0) return i;
  }
  return -1;
}

/**
 * The top-level boxes in `lines`. `blanked` is the same text with code replaced by spaces
 * (blankCode in renderContent), so a `:::` inside a code block is not read as a fence.
 */
export function scanBoxes(lines: string[], blanked: string[] = lines): BoxSpan[] {
  const spans: BoxSpan[] = [];
  const spanAt = (i: number): BoxSpan | null => {
    const opening = BOX_OPEN.test(blanked[i]) ? readBoxOpening(lines[i]) : null;
    return opening && { ...opening, open: i, close: findBoxClose(blanked, i + 1) };
  };

  let i = 0;
  while (i < lines.length) {
    const span = spanAt(i);
    if (!span) {
      i++;
      continue;
    }
    if (span.name === 'theorem' && span.close !== -1) {
      let j = span.close + 1;
      // Blank in the source: a code block, blanked for fence matching, is not a blank line.
      while (j < lines.length && !lines[j].trim()) j++;
      const proof = j < lines.length ? spanAt(j) : null;
      if (proof?.name === 'proof') span.proof = proof;
    }
    spans.push(span);
    i = boxEnd(span, lines.length);
  }
  return spans;
}

/** The opening of an example's worked solution (content format 1.5): `:::solution` alone on its line. */
export const SOLUTION_OPEN = /^:::solution[ \t]*$/;

/** Lines of an example's `:::solution` block: the opening line and its closing `:::`. */
export interface SolutionSpan {
  open: number;
  close: number;
}

/**
 * The `:::solution` block that ends an example's body, or null. It must be at the top level of the body,
 * closed, with both fences bare in the source, and followed only by blank lines; any other
 * `:::solution` stays where it is, as text.
 * `lines` is the body without the example's own opening and closing lines, `blanked` the same with code
 * blanked.
 */
export function findExampleSolution(lines: string[], blanked: string[] = lines): SolutionSpan | null {
  let found: SolutionSpan | null = null;
  let i = 0;
  while (i < blanked.length) {
    if (opensNested(blanked[i])) {
      const close = findBoxClose(blanked, i + 1);
      if (close === -1) return null;
      // Read in the source too: code after either fence is blanked away, and taking the block would drop it.
      found = SOLUTION_OPEN.test(lines[i]) && BOX_CLOSE.test(lines[close]) ? { open: i, close } : null;
      i = close + 1;
      continue;
    }
    // Blank in the source: a code block, blanked for fence matching, is text after the solution.
    if (lines[i].trim()) found = null;
    i++;
  }
  return found;
}

/** True when the text has a box opening line, ignoring code. Pass text with code blanked. */
export function hasBoxOpening(blankedText: string): boolean {
  return blankedText.split('\n').some((line) => BOX_OPEN.test(line));
}
