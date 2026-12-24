import MarkdownIt, { type Token } from 'markdown-it';
import { renderKatexChecked } from './decimalComma';
import { escapeHtml, sanitizeHtml } from './sanitizeHtml';
import { sanitizeAroundMath, trustedMathSlot, type RenderOptions } from './trustedMath';
import {
  IMAGE_MARKER_SOURCE,
  THEOREM_KINDS,
  boxEnd,
  findExampleSolution,
  hasBoxOpening,
  normalizeNewlines,
  scanBoxes,
  type BoxName,
  type BoxSpan,
  type TheoremKind,
} from './parser';

const MATH_SLOT = '';
const REF_SLOT = '';
const MATH_SLOT_RE = new RegExp(`${MATH_SLOT}(\\d+)${MATH_SLOT}`, 'g');
const REF_SPLIT_RE = new RegExp(`(${REF_SLOT}\\d+${REF_SLOT})`);
const REF_ONE_RE = new RegExp(`^${REF_SLOT}(\\d+)${REF_SLOT}$`);

/** `source` is the original text, put back verbatim inside code */
type MathSlot = { tex: string; display: boolean; source: string };
type RefSlot = { source: string } & (
  | { kind: 'hover'; formulaId: string }
  | { kind: 'link'; ref: string; label: string }
);

/** Pull $...$ / $$...$$ / \\(\\) / \\[\\] out before markdown so `_`, `*` and `<` stay LaTeX */
function extractMathSlots(text: string, slots: MathSlot[] = []): { text: string; slots: MathSlot[] } {
  const mark = (source: string, tex: string, display: boolean) => {
    const id = slots.length;
    slots.push({ tex: tex.trim(), display, source: restoreSlotSource(source, slots, []) });
    return `${MATH_SLOT}${id}${MATH_SLOT}`;
  };

  let withSlots = replaceDelimited(text, '\\[', '\\]', (m, tex) => mark(m, tex, true));
  withSlots = replaceDelimited(withSlots, '\\(', '\\)', (m, tex) => mark(m, tex, false));
  withSlots = replaceDelimited(withSlots, '$$', '$$', (m, tex) => mark(m, tex, true));
  withSlots = withSlots.replace(/\$([^$\n]+)\$/g, (m, tex) => mark(m, tex, false));

  return { text: withSlots, slots };
}

/**
 * Each `open…close` span replaced by `fn(span, inner)`, as the lazy regex `open([\s\S]*?)close` with the g flag
 * would, in time linear in the text.
 */
function replaceDelimited(text: string, open: string, close: string, fn: (span: string, inner: string) => string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const start = text.indexOf(open, pos);
    if (start === -1) break;
    const end = text.indexOf(close, start + open.length);
    // No close after this opening means none after any later opening either.
    if (end === -1) break;
    out += text.slice(pos, start) + fn(text.slice(start, end + close.length), text.slice(start + open.length, end));
    pos = end + close.length;
  }
  return out + text.slice(pos);
}

/** The formulas the renderer finds in a text, in the same way: `\[…\]`, `\(…\)`, `$$…$$` and `$…$`. */
export function mathInText(text: string): { tex: string; display: boolean }[] {
  return extractMathSlots(text).slots.map(({ tex, display }) => ({ tex, display }));
}

/**
 * [[hover:1.2]] and [[link:ref|label]] become opaque slots so markdown cannot split them.
 * Math in a label goes into `math`.
 */
function extractRefSlots(text: string, math: MathSlot[], slots: RefSlot[] = []): { text: string; slots: RefSlot[] } {
  let withSlots = '';
  let pos = 0;
  for (const found of findRefs(text)) {
    const source = text.slice(found.index, found.end);
    slots.push(
      found.formulaId !== undefined
        ? { kind: 'hover', formulaId: found.formulaId, source }
        : { kind: 'link', ref: found.ref, label: extractMathOutsideCode(found.label, math), source },
    );
    withSlots += `${text.slice(pos, found.index)}${REF_SLOT}${slots.length - 1}${REF_SLOT}`;
    pos = found.end;
  }
  return { text: withSlots + text.slice(pos), slots };
}

type FoundRef = { index: number; end: number } & ({ formulaId: string } | { formulaId?: undefined; ref: string; label: string });

const LINK_OPEN = '[[link:';
const LINK_REF_END = /[|\]]/g;

/**
 * `[[hover:1.2]]` and `[[link:ref|label]]`, as
 * `/\[\[hover:([\d.]+)\]\]|\[\[link:([^|\]]+)\|([^\]]+)\]\]/g` finds them, in time linear in the text.
 */
function findRefs(text: string): FoundRef[] {
  const links: FoundRef[] = [];
  const refEnd = new RegExp(LINK_REF_END.source, 'g');
  let open = text.indexOf(LINK_OPEN);
  while (open !== -1) {
    refEnd.lastIndex = open + LINK_OPEN.length;
    const bar = refEnd.exec(text)?.index ?? -1;
    if (bar === -1) break;
    if (text[bar] === '|' && bar > open + LINK_OPEN.length) {
      const close = text.indexOf(']', bar + 1);
      if (close === -1) break;
      if (close > bar + 1 && text[close + 1] === ']') {
        links.push({ index: open, end: close + 2, ref: text.slice(open + LINK_OPEN.length, bar), label: text.slice(bar + 1, close) });
        open = text.indexOf(LINK_OPEN, close + 2);
        continue;
      }
      // Every `[[link:` before `close` ends its label at `close` too, so none of them can match.
      open = text.indexOf(LINK_OPEN, close + 1);
    } else {
      // Every `[[link:` before `bar` ends its ref at `bar` too.
      open = text.indexOf(LINK_OPEN, bar + 1);
    }
  }
  const hovers: FoundRef[] = [...text.matchAll(/\[\[hover:([\d.]+)\]\]/g)].map((m) => ({
    index: m.index,
    end: m.index + m[0].length,
    formulaId: m[1],
  }));
  // Leftmost first, as one regex with both alternatives takes them. A hover and a link never start at the same place.
  const found: FoundRef[] = [];
  let end = 0;
  for (const ref of [...links, ...hovers].sort((a, b) => a.index - b.index)) {
    if (ref.index < end) continue;
    found.push(ref);
    end = ref.end;
  }
  return found;
}

/** What a line must start with for FENCE_RE to match there. */
const FENCE_START = /^[ \t]*(?:(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*(?:`{3}|~{3})/;
/**
 * A fenced code block (also inside quotes and list items) from its opening line to its closing fence, or to the end
 * of the text. Tried at the start of each line.
 */
const FENCE_RE =
  /^[ \t]*(?:(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*(`{3,}(?=[^`\n]*\n)|~{3,}(?!~))[^\n]*\n[\s\S]*?(?:^[ \t>]*\1[`~]*[ \t]*$|(?![\s\S]))/my;

/**
 * Fenced code blocks and inline code spans, which keep `$`, `\\(` and `[[…]]` as written, as [start, end) pairs.
 * An inline span opens at a backtick run, or at its last backticks, and closes at the next run of the same length on
 * the same line, as `/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/` finds it. Runs in time linear in the text.
 * shortcut: a fence is only tried after a `\n`, not after U+2028, U+2029 or a lone CR; normalize the text if that matters.
 */
function codeSpans(text: string): [number, number][] {
  const spans: [number, number][] = [];
  const fence = new RegExp(FENCE_RE.source, 'my');
  // One split instead of an indexOf per line: under Node 22 the optimized per-line indexOf grew with the whole text.
  const lines = text.split('\n');
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE_START.test(lines[i])) {
      fence.lastIndex = offset;
      const block = fence.exec(text);
      if (block) {
        const end = offset + block[0].length;
        spans.push([offset, end]);
        // Skip to the line the fence ends on.
        while (offset + lines[i].length < end) offset += lines[i++].length + 1;
        offset += lines[i].length + 1;
        continue;
      }
    }
    if (lines[i].includes('`')) inlineCodeSpans(lines[i], offset, spans);
    offset += lines[i].length + 1;
  }
  return spans;
}

/** Inline code spans of one line; `offset` is where the line starts in the text. */
function inlineCodeSpans(line: string, offset: number, spans: [number, number][]): void {
  const runs: { start: number; len: number }[] = [];
  for (let i = line.indexOf('`'); i !== -1; i = line.indexOf('`', i)) {
    const start = i;
    while (line[i] === '`') i++;
    runs.push({ start: offset + start, len: i - start });
  }
  if (runs.length < 2) return;
  // Run indexes by length, each with a cursor that only moves forward.
  const byLen = new Map<number, { at: number[]; next: number }>();
  runs.forEach((run, i) => {
    const entry = byLen.get(run.len) ?? { at: [], next: 0 };
    entry.at.push(i);
    byLen.set(run.len, entry);
  });
  const nextRunOfLen = (len: number, after: number): number => {
    const entry = byLen.get(len);
    if (!entry) return -1;
    while (entry.next < entry.at.length && entry.at[entry.next] <= after) entry.next++;
    return entry.next < entry.at.length ? entry.at[entry.next] : -1;
  };
  let i = 0;
  while (i < runs.length) {
    const { start, len } = runs[i];
    let closed = false;
    for (let k = len; k >= 1; k--) {
      const j = nextRunOfLen(k, i);
      if (j === -1) continue;
      spans.push([start + len - k, runs[j].start + k]);
      i = j + 1;
      closed = true;
      break;
    }
    if (!closed) i++;
  }
}

/** Code replaced by spaces, line breaks kept, so validators skip what the renderer shows verbatim. */
export function blankCode(text: string): string {
  let out = '';
  let pos = 0;
  for (const [start, end] of codeSpans(text)) {
    out += text.slice(pos, start) + text.slice(start, end).replace(/[^\n]/g, ' ');
    pos = end;
  }
  return out + text.slice(pos);
}

/**
 * Ref slots first, so code inside a link label cannot split the link; then math, leaving code untouched.
 * A ref inside code is put back by restoreSlotSource.
 */
function extractSlots(text: string, trusted: boolean): { text: string; ctx: SlotContext } {
  const ctx: SlotContext = { math: [], refs: [], trusted };
  const withRefs = extractRefSlots(text, ctx.math, ctx.refs).text;
  return { text: extractMathOutsideCode(withRefs, ctx.math), ctx };
}

function extractMathOutsideCode(text: string, math: MathSlot[]): string {
  let out = '';
  let last = 0;
  for (const [start, end] of codeSpans(text)) {
    out += extractMathSlots(text.slice(last, start), math).text + text.slice(start, end);
    last = end;
  }
  return out + extractMathSlots(text.slice(last), math).text;
}

/** Put the original text back for any slot markdown-it still placed inside code */
function restoreSlotSource(text: string, math: MathSlot[], refs: RefSlot[]): string {
  return text
    .replace(MATH_SLOT_RE, (_, i) => math[Number(i)]?.source ?? '')
    .replace(new RegExp(`${REF_SLOT}(\\d+)${REF_SLOT}`, 'g'), (_, i) => refs[Number(i)]?.source ?? '');
}

function renderMathSlot(slot: MathSlot): string {
  return renderMathSlotChecked(slot).html;
}

/** `error` is true when KaTeX failed, so the HTML holds the source or KaTeX's error message. */
function renderMathSlotChecked(slot: MathSlot | undefined): { html: string; error: boolean } {
  // A text that already holds the slot character can name a slot that does not exist.
  if (!slot) return { html: '', error: true };
  const { tex, display } = slot;
  try {
    const { html, error } = renderKatexChecked(tex, display);
    return { html: display ? `<span class="katex-block">${html}</span>` : html, error };
  } catch {
    return { html: display ? `<span class="katex-error">${escapeHtml(tex)}</span>` : escapeHtml(tex), error: true };
  }
}

/**
 * `html` (escaped text, `<code>` and `<br>` with math slots in it) with the formulas rendered,
 * sanitized. Trusted: formulas that rendered cleanly go in after DOMPurify, and a formula that
 * failed is sanitized with the text around it.
 */
function safeHtml(html: string, math: MathSlot[], trusted: boolean): string {
  if (!trusted) return sanitizeHtml(html.replace(MATH_SLOT_RE, (_, idx) => renderMathSlot(math[Number(idx)])));
  const katex: string[] = [];
  const slotted = html.replace(MATH_SLOT_RE, (_, idx) => {
    const { html: out, error } = renderMathSlotChecked(math[Number(idx)]);
    if (error) return out;
    katex.push(out);
    return trustedMathSlot(katex.length - 1);
  });
  return sanitizeAroundMath(slotted, katex) ?? safeHtml(html, math, false);
}

/** Render LaTeX inline ($...$) and block ($$...$$) inside a plain-text segment */
export function renderLatexInText(text: string): string {
  const { text: slotted, slots } = extractMathSlots(text);
  return escapeHtml(slotted).replace(MATH_SLOT_RE, (_, idx) => renderMathSlot(slots[Number(idx)]));
}

export type InlineSegment =
  | { type: 'text'; html: string }
  | { type: 'strong' | 'em'; children: InlineSegment[] }
  | { type: 'anchor'; href: string; children: InlineSegment[] }
  | { type: 'hover'; formulaId: string }
  | { type: 'link'; ref: string; children: InlineSegment[] };

export type ContentBlock =
  | { type: 'heading'; level: 3 | 4; segments: InlineSegment[] }
  /** `tight`: paragraph inside a tight list item, rendered without a <p> wrapper */
  | { type: 'p'; segments: InlineSegment[]; tight?: boolean }
  | { type: 'math'; html: string }
  | { type: 'list'; ordered: boolean; start: number; items: ContentBlock[][] }
  | { type: 'quote'; blocks: ContentBlock[] }
  | { type: 'code'; text: string }
  | { type: 'hr' }
  | { type: 'formula'; formulaId: string }
  | { type: 'image'; src: string; alt: string; caption?: string }
  | BoxBlock;

/** A definition, theorem, proof, example, typical mistake or remark, drawn as a box. */
export interface BoxBlock {
  type: 'box';
  box: BoxName;
  /** Only on a theorem. Absent means a plain theorem. */
  kind?: TheoremKind;
  /** The number shown, such as "1.2". Never set on a proof. */
  id?: string;
  /** The name, such as "di Weierstrass": text with inline math only. */
  title?: InlineSegment[];
  blocks: ContentBlock[];
  /** The `:::proof` that follows a theorem with only blank lines between. */
  proof?: BoxProof;
  /** Only on an example: the `:::solution` block that ends it, its worked solution. `blocks` is then the statement. */
  solution?: BoxSolution;
}

export interface BoxProof {
  title?: InlineSegment[];
  blocks: ContentBlock[];
}

export interface BoxSolution {
  blocks: ContentBlock[];
}

const md = new MarkdownIt('commonmark', { html: false, linkify: false, typographer: false });
// Indented code and setext headings misfire on generated prose; fenced code and `---` rules stay.
md.disable(['code', 'lheading']);

const SAFE_HREF_RE = /^(https?:|mailto:)/i;

interface SlotContext {
  math: MathSlot[];
  refs: RefSlot[];
  /** RenderOptions.mathTrusted */
  trusted: boolean;
}

/** Trusted text keeps its math slots until sanitizeSegments, which renders them around DOMPurify. */
function textToHtml(text: string, ctx: SlotContext): string {
  const escaped = escapeHtml(text);
  return ctx.trusted ? escaped : escaped.replace(MATH_SLOT_RE, (_, idx) => renderMathSlot(ctx.math[Number(idx)]));
}

function inlineFromTokens(children: Token[], ctx: SlotContext, finalize = true): InlineSegment[] {
  const root: InlineSegment[] = [];
  const stack: InlineSegment[][] = [root];
  const current = () => stack[stack.length - 1];

  const pushHtml = (html: string) => {
    const list = current();
    const last = list[list.length - 1];
    if (last?.type === 'text') last.html += html;
    else list.push({ type: 'text', html });
  };

  const pushText = (text: string) => {
    for (const part of text.split(REF_SPLIT_RE)) {
      if (!part) continue;
      const ref = part.match(REF_ONE_RE);
      if (!ref) {
        pushHtml(textToHtml(part, ctx));
        continue;
      }
      const slot = ctx.refs[Number(ref[1])];
      if (slot.kind === 'hover') {
        current().push({ type: 'hover', formulaId: slot.formulaId });
      } else {
        current().push({ type: 'link', ref: slot.ref, children: parseInlineSlotted(slot.label, ctx, false) });
      }
    }
  };

  const open = (node: Extract<InlineSegment, { children: InlineSegment[] }>) => {
    current().push(node);
    stack.push(node.children);
  };
  const close = () => {
    if (stack.length > 1) stack.pop();
  };

  for (const token of children) {
    switch (token.type) {
      case 'text':
        pushText(token.content);
        break;
      case 'code_inline':
        pushHtml(`<code>${escapeHtml(restoreSlotSource(token.content, ctx.math, ctx.refs))}</code>`);
        break;
      case 'softbreak':
        pushHtml('\n');
        break;
      case 'hardbreak':
        pushHtml('<br>');
        break;
      case 'strong_open':
        open({ type: 'strong', children: [] });
        break;
      case 'em_open':
        open({ type: 'em', children: [] });
        break;
      case 'link_open': {
        const href = String(token.attrGet('href') ?? '');
        open({ type: 'anchor', href: SAFE_HREF_RE.test(href) ? href : '', children: [] });
        break;
      }
      case 'strong_close':
      case 'em_close':
      case 'link_close':
        close();
        break;
      case 'image':
        pushText(token.content);
        break;
      default:
        if (token.content) pushText(token.content);
    }
  }

  // A link label is part of the tree around it, which sanitizes every segment once.
  return finalize ? sanitizeSegments(root, ctx) : root;
}

function sanitizeSegments(segments: InlineSegment[], ctx: SlotContext): InlineSegment[] {
  for (const seg of segments) {
    if (seg.type === 'text') seg.html = ctx.trusted ? safeHtml(seg.html, ctx.math, true) : sanitizeHtml(seg.html);
    else if ('children' in seg) sanitizeSegments(seg.children, ctx);
  }
  return segments;
}

function parseInlineSlotted(text: string, ctx: SlotContext, finalize = true): InlineSegment[] {
  const tokens = md.parseInline(text, {});
  return inlineFromTokens(tokens[0]?.children ?? [], ctx, finalize);
}

/** Inline markdown (bold, italic, code, math, hovers, links) as a segment tree */
export function parseInlineSegments(text: string, options: RenderOptions = {}): InlineSegment[] {
  const { text: slotted, ctx } = extractSlots(text, options.mathTrusted === true);
  return parseInlineSlotted(slotted, ctx);
}

/** Serialize segments to static HTML (hovers become "(1.2)", links keep their label) */
export function segmentsToHtml(segments: InlineSegment[]): string {
  return segments
    .map((seg) => {
      switch (seg.type) {
        case 'text':
          return seg.html;
        case 'strong':
        case 'em':
          return `<${seg.type}>${segmentsToHtml(seg.children)}</${seg.type}>`;
        case 'anchor':
        case 'link':
          return segmentsToHtml(seg.children);
        case 'hover':
          return `(${escapeHtml(seg.formulaId)})`;
      }
    })
    .join('');
}

/** Inline-only HTML string, no block wrappers */
export function renderInlineFragment(text: string, options: RenderOptions = {}): string {
  return segmentsToHtml(parseInlineSegments(text, options));
}

/** Paragraph made of a single display-math slot → standalone math block */
function displayMathOnly(inline: Token | undefined, ctx: SlotContext): string | null {
  const only = inline?.children?.length === 1 ? inline.children[0] : null;
  const m = only?.type === 'text' ? only.content.trim().match(new RegExp(`^${MATH_SLOT}(\\d+)${MATH_SLOT}$`)) : null;
  const slot = m ? ctx.math[Number(m[1])] : null;
  if (!slot?.display) return null;
  if (!ctx.trusted) return sanitizeHtml(renderMathSlot(slot));
  const { html, error } = renderMathSlotChecked(slot);
  return error ? sanitizeHtml(html) : html;
}

function blocksFromMarkdown(text: string, trusted: boolean): ContentBlock[] {
  const { text: slotted, ctx } = extractSlots(text, trusted);
  const tokens = md.parse(slotted, {});

  const root: ContentBlock[] = [];
  const containers: ContentBlock[][] = [root];
  const lists: Extract<ContentBlock, { type: 'list' }>[] = [];
  const current = () => containers[containers.length - 1];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    switch (token.type) {
      case 'heading_open': {
        const inline = tokens[i + 1];
        const level = Number(token.tag.slice(1)) >= 4 ? 4 : 3;
        current().push({ type: 'heading', level, segments: inlineFromTokens(inline.children ?? [], ctx) });
        i += 2;
        break;
      }
      case 'paragraph_open': {
        const inline = tokens[i + 1];
        const mathHtml = displayMathOnly(inline, ctx);
        if (mathHtml) {
          current().push({ type: 'math', html: mathHtml });
        } else {
          const block: ContentBlock = { type: 'p', segments: inlineFromTokens(inline.children ?? [], ctx) };
          if (token.hidden) block.tight = true;
          current().push(block);
        }
        i += 2;
        break;
      }
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const list: Extract<ContentBlock, { type: 'list' }> = {
          type: 'list',
          ordered: token.type === 'ordered_list_open',
          start: Number(token.attrGet('start') ?? 1),
          items: [],
        };
        current().push(list);
        lists.push(list);
        break;
      }
      case 'bullet_list_close':
      case 'ordered_list_close':
        lists.pop();
        break;
      case 'list_item_open': {
        const item: ContentBlock[] = [];
        lists[lists.length - 1].items.push(item);
        containers.push(item);
        break;
      }
      case 'blockquote_open': {
        const quote: Extract<ContentBlock, { type: 'quote' }> = { type: 'quote', blocks: [] };
        current().push(quote);
        containers.push(quote.blocks);
        break;
      }
      case 'list_item_close':
      case 'blockquote_close':
        containers.pop();
        break;
      case 'fence':
        current().push({ type: 'code', text: restoreSlotSource(token.content.replace(/\n$/, ''), ctx.math, ctx.refs) });
        break;
      case 'hr':
        current().push({ type: 'hr' });
        break;
    }
  }

  return root;
}

/** A numbered formula marker, or an image marker at the start of a line. */
const BLOCK_MARKER_RE = new RegExp(`<!--FORMULA:[\\d.]+-->|${IMAGE_MARKER_SOURCE}`, 'gm');
const IMAGE_MARKER_PREFIX = '<!--IMAGE:';

function parseImageMarker(marker: string): ContentBlock | null {
  if (!marker.startsWith(IMAGE_MARKER_PREFIX)) return null;
  try {
    const parsed = JSON.parse(marker.slice(IMAGE_MARKER_PREFIX.length, -'-->'.length)) as {
      src?: string;
      alt?: string;
      caption?: unknown;
    };
    if (!parsed.src || !parsed.alt) return null;
    return { type: 'image', src: parsed.src, alt: parsed.alt, caption: typeof parsed.caption === 'string' ? parsed.caption : undefined };
  } catch {
    return null;
  }
}

/**
 * Parse smartbook body into blocks; numbered formulas and images split the markdown flow,
 * and box blocks (`:::theorem` and the others) hold their own blocks.
 */
export function parseContentBlocks(content: string, options: RenderOptions = {}): ContentBlock[] {
  if (!content) return [];
  const trusted = options.mathTrusted === true;
  const text = normalizeNewlines(content);
  const blanked = blankCode(text);
  // Text without boxes takes the same path as before boxes existed.
  if (!hasBoxOpening(blanked)) return parseFlowBlocks(content, trusted);

  const lines = text.split('\n');
  const blankedLines = blanked.split('\n');
  const slice = (from: number, to: number) => lines.slice(from, to).join('\n');
  const blocks: ContentBlock[] = [];
  let cursor = 0;
  for (const span of scanBoxes(lines, blankedLines)) {
    blocks.push(...parseFlowBlocks(slice(cursor, span.open), trusted));
    const kind = span.attrs.kind;
    const { title, blocks: inner, solution } = boxContent(span, lines, blankedLines, trusted);
    blocks.push({
      type: 'box',
      box: span.name,
      ...(span.name === 'theorem' && isTheoremKind(kind) ? { kind } : {}),
      ...(span.name !== 'proof' && span.attrs.id ? { id: span.attrs.id } : {}),
      ...(title ? { title } : {}),
      blocks: inner,
      ...(span.proof ? { proof: boxContent(span.proof, lines, blankedLines, trusted) } : {}),
      ...(solution ? { solution } : {}),
    });
    cursor = boxEnd(span, lines.length);
  }
  blocks.push(...parseFlowBlocks(slice(cursor, lines.length), trusted));
  return blocks;
}

const isTheoremKind = (value: string | undefined): value is TheoremKind =>
  (THEOREM_KINDS as readonly (string | undefined)[]).includes(value);

/**
 * Title and body of a box. An unclosed box takes every line to the end of `lines`. An example that ends
 * with a `:::solution` block has its statement in `blocks` and the solution apart.
 */
function boxContent(
  span: BoxSpan,
  lines: string[],
  blanked: string[],
  trusted: boolean,
): BoxProof & { solution?: BoxSolution } {
  const end = span.close === -1 ? lines.length : span.close;
  const bodyLines = lines.slice(span.open + 1, end);
  const parse = (from: number, to: number) =>
    parseContentBlocks(bodyLines.slice(from, to).join('\n'), { mathTrusted: trusted });
  const solution = span.name === 'example' ? findExampleSolution(bodyLines, blanked.slice(span.open + 1, end)) : null;
  const title = span.attrs.title?.trim();
  return {
    ...(title ? { title: [{ type: 'text' as const, html: renderTextWithMath(title, { mathTrusted: trusted }) }] } : {}),
    blocks: parse(0, solution ? solution.open : bodyLines.length),
    ...(solution ? { solution: { blocks: parse(solution.open + 1, solution.close) } } : {}),
  };
}

/** Without the invisible character that marks a formula's place, so a text cannot name the place of a formula in it. */
const withoutSlotMark = (text: string) => text.replaceAll(MATH_SLOT, '');

/**
 * A text that holds formulas and no other markup, as safe HTML: a figure caption, the name of a numbered formula, the title of
 * a box.
 */
export function renderTextWithMath(text: string, options: RenderOptions = {}): string {
  const { text: slotted, slots } = extractMathSlots(withoutSlotMark(text));
  return slots.length ? safeHtml(escapeHtml(slotted), slots, options.mathTrusted === true) : escapeHtml(slotted);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" };

/** The two or three parts of these elements do not read in a row: 1/2 would read as "12". */
const MATHML_PARTS: Record<string, (parts: string[]) => string> = {
  mfrac: ([a, b]) => `${group(a)}/${group(b)}`,
  msqrt: (parts) => `√${group(parts.join(''))}`,
  mroot: ([a, n]) => `${group(a)}^(1/${group(n)})`,
  mbinom: ([a, b]) => `${a} ${b}`,
  msup: ([a, n]) => (/^′+$/.test(n) ? `${base(a)}${n}` : `${base(a)}^${group(n)}`),
  msubsup: ([a, i, n]) => `${base(a)}${i}^${group(n)}`,
};
const group = (text = '') => ([...text.replaceAll('\u2061', '')].length > 1 ? `(${text})` : text);
/** What a power applies to: a letter, a number, a function name, a unit or an ion needs no brackets. mathmlText ends the last three with U+2061. */
const base = (text = '') => (/^(?:\p{L}\p{M}*|\p{N}+|\p{L}+\u2061(?:\p{L}+\u2061|\p{N})*)$/u.test(text) ? text : group(text));

/** The text of KaTeX's MathML, which is well formed. */
function mathmlText(mathml: string): string {
  // KaTeX writes "max" and its mark U+2061 as two elements, which would count as two parts, and "cm" as two upright letters without a mark.
  const marked = mathml
    .replaceAll('</mi><mo>\u2061</mo>', '\u2061</mi>')
    .replace(/<mi mathvariant="normal">(\p{L})<\/mi>/gu, '<mi>$1\u2061</mi>');
  const open: { name: string; parts: string[] }[] = [{ name: '', parts: [] }];
  for (const [token, slash, tag] of marked.matchAll(/<(\/?)([a-z]+)[^>]*>|[^<]+/g)) {
    if (tag === undefined) open.at(-1)!.parts.push(token);
    else if (!slash) {
      // A binomial coefficient is a fraction without its line.
      if (!token.endsWith('/>')) open.push({ name: token.includes(' linethickness="0px"') ? 'mbinom' : tag, parts: [] });
    } else {
      const { name, parts } = open.pop()!;
      open.at(-1)!.parts.push(MATHML_PARTS[name]?.(parts) ?? parts.join(''));
    }
  }
  return open[0].parts.join('');
}

/** The same text without markup, for an accessible name: "$K_c$" gives "Kc". A formula with an error gives its source. */
export function textWithMathToPlain(text: string): string {
  const { text: slotted, slots } = extractMathSlots(withoutSlotMark(text));
  return slotted.replace(MATH_SLOT_RE, (_, idx) => {
    const { html, error } = renderMathSlotChecked(slots[Number(idx)]);
    const math = error ? undefined : /<semantics>([\s\S]*)<annotation/.exec(html)?.[1];
    if (math === undefined) return slots[Number(idx)]?.tex ?? '';
    return mathmlText(math)
      .replace(/&(amp|lt|gt|quot|#x27);/g, (_e, name: string) => ENTITIES[name])
      .replace(/[\u2061-\u2064]/g, '');
  });
}

function parseFlowBlocks(content: string, trusted: boolean): ContentBlock[] {
  if (!content) return [];

  const blocks: ContentBlock[] = [];
  const re = new RegExp(BLOCK_MARKER_RE.source, 'gm');
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const appendMarkdown = (text: string) => {
    if (text.trim()) blocks.push(...blocksFromMarkdown(text, trusted));
  };

  while ((match = re.exec(content)) !== null) {
    appendMarkdown(content.slice(lastIndex, match.index));

    const marker = match[0];
    const formula = marker.match(/<!--FORMULA:([\d.]+)-->/);
    if (formula) {
      blocks.push({ type: 'formula', formulaId: formula[1] });
    } else {
      const image = parseImageMarker(marker);
      if (image) blocks.push(image);
    }

    lastIndex = re.lastIndex;
  }

  appendMarkdown(content.slice(lastIndex));
  return blocks;
}
