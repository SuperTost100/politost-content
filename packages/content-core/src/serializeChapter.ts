import type { Chapter, FormulaRef } from './types/smartbook';
import { IMAGE_MARKER_SOURCE, type ImageRef } from './parser';

const IMAGE_MARKER = new RegExp(IMAGE_MARKER_SOURCE, 'gm');

function restoreImages(content: string): string {
  return content.replace(IMAGE_MARKER, (marker, json: string) => {
    let ref: ImageRef;
    try {
      ref = JSON.parse(json) as ImageRef;
    } catch {
      // Text that only looks like a marker stays as written.
      return marker;
    }
    const cap = ref.caption ? ` caption="${ref.caption}"` : '';
    return `:::image{src="${ref.src}" alt="${ref.alt}"${cap}}\n:::`;
  });
}

const FORMULA_MARKER_OPEN = '<!--FORMULA:';
const MARKER_CLOSE = '-->';

/**
 * Each `<!--FORMULA:id-->` becomes its block in one pass, so a text with many formulas is not scanned once per formula.
 * Formulas that share an id take their markers in order.
 */
function restoreFormulas(content: string, formulas: FormulaRef[]): string {
  const byId = new Map<string, FormulaRef[]>();
  for (const f of formulas) {
    const list = byId.get(f.id);
    if (list) list.push(f);
    else byId.set(f.id, [f]);
  }
  let out = '';
  let pos = 0;
  let close = -1;
  let open = content.indexOf(FORMULA_MARKER_OPEN);
  while (open !== -1) {
    const idStart = open + FORMULA_MARKER_OPEN.length;
    if (close < idStart) close = content.indexOf(MARKER_CLOSE, idStart);
    if (close === -1) break;
    const f = byId.get(content.slice(idStart, close))?.shift();
    if (f) {
      out += `${content.slice(pos, open)}:::formula{id="${f.id}" label="${f.label}"}\n${f.latex}\n:::`;
      pos = close + MARKER_CLOSE.length;
      open = content.indexOf(FORMULA_MARKER_OPEN, pos);
    } else {
      open = content.indexOf(FORMULA_MARKER_OPEN, open + 1);
    }
  }
  return out + content.slice(pos);
}

/** Deterministic chapter markdown serializer (content-format contract). */
export function serializeChapter(ch: Chapter, title: string, chapterNumber: number): string {
  const lines = [
    '---',
    `chapter: ${chapterNumber}`,
    `title: ${title}`,
    '---',
    '',
  ];
  for (const p of ch.paragraphs) {
    lines.push(`## ${p.id} | ${p.title}`, '');
    const body = restoreFormulas(restoreImages(p.content), ch.formulas);
    lines.push(body.trimEnd(), '');
  }
  return lines.join('\n').trimEnd() + '\n';
}
