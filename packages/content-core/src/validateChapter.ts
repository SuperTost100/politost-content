import katex from 'katex';
import { isValidAssetPath, validateAssetSizes } from './assetResolver';
import { validateSvgAssets } from './svgAsset';
import type { Chapter, FormulaRef, IdeSnippet } from './types/smartbook';
import { FRONTMATTER_UNCLOSED, validateExercises } from './validateExercises';
import {
  BOX_OPEN_LIKE,
  CANONICAL_FORMULA_OPEN,
  IMAGE_MARKER_SOURCE,
  IMAGE_QUOTED_BRACE,
  THEOREM_KINDS,
  findExampleSolution,
  readBoxOpening,
  scanBoxes,
  type BoxName,
  type BoxSpan,
  brokenImageLines,
  buildFormulaIndex,
  extractImageRefs,
  processImageBlocks,
  findRefLinks,
  frontmatterSwallowsContent,
  hasExternalImageMarkdown,
  normalizeNewlines,
  parseChapterMarkdown,
  parseExercises,
} from './parser';
import { blankCode, mathInText } from './renderContent';
import { compareSpecVersions, validateBookMeta, type BookMeta } from './bookMeta';

const IMAGE_BLOCK = new RegExp(`^:::image\\{(${IMAGE_QUOTED_BRACE})\\}`, 'gm');
const HOVER_REF = /\{\{formula:([\d.]+)\}\}/g;
const FORMULA_ID = /^(\d+)\.(\d+)$/;
/** A `:::formula{…}` line without `id`. Tested one line at a time. */
const SHORTHAND_FORMULA = /^:::formula\{(?![^}]*\bid=)[^}]+\}\s*$/;
const META_HEADING = /(Riepilogo|Sintesi|Sommario|Riassunto)\s+del\s+lavoro\s+svolto/i;
const META_LINE =
  /(Il testo sorgente è stato|Ho riscritto|Sono stati inseriti \d+ blocchi|NON includere)/i;
/** Tool-call / wrapper tags a generator leaked into the text (e.g. `</markdown>`, `</invoke>`). */
const TOOL_MARKUP = /<\/?(?:markdown|invoke|parameter|function_calls|antml:[\w-]+|tool_use|tool_result)(?=[\s/>])[^<>]*>/i;

export type ValidateProfile = 'ship' | 'dev';

export interface ValidateChapterOptions {
  /** ship = strict gates; dev = same checks as warnings. */
  profile?: ValidateProfile;
  /** Alias for profile === 'ship'. */
  strict?: boolean;
  /** When set, :::image src must exist in this set (assets/… paths). */
  availableAssets?: Set<string>;
  /** Whole-book ids from buildFormulaIndex. A hover or ref:formula/ hit in this map is not missing. */
  bookFormulaIndex?: Map<string, FormulaRef>;
  /** Paragraph ids by chapter number, to check ref:chapter/N#pM links to other chapters. */
  bookParagraphs?: Map<number, Set<string>>;
  /** false skips the KaTeX check of formulas. See BundleValidateOptions.latex. */
  latex?: boolean;
}

export interface BundleValidateOptions {
  profile?: ValidateProfile;
  strict?: boolean;
  /**
   * false skips the KaTeX check of formulas and keeps every other check. Default true.
   * Pass false only for a package whose bytes match a hash published by a pipeline that ran the full validation.
   */
  latex?: boolean;
}

function shipMode(options?: ValidateChapterOptions | BundleValidateOptions): boolean {
  return options?.strict === true || options?.profile === 'ship';
}

/** Bundles default to ship gates (mirror ptsb-pack); override with profile: 'dev'. */
function bundleShipMode(options?: BundleValidateOptions): boolean {
  if (options?.strict !== undefined) return options.strict;
  if (options?.profile !== undefined) return options.profile === 'ship';
  return true;
}

function pushFinding(
  errors: string[],
  warnings: string[],
  message: string,
  strict: boolean,
): void {
  (strict ? errors : warnings).push(message);
}

function validateImagesInContent(
  content: string,
  context: string,
  errors: string[],
  warnings: string[],
  strict: boolean,
  availableAssets?: Set<string>,
  blanked = blankCode(content),
): void {
  if (hasExternalImageMarkdown(blanked)) {
    errors.push(`${context}: immagini markdown non consentite — usa un blocco :::image`);
  }
  for (const line of brokenImageLines(blanked)) {
    errors.push(`${context}, riga ${line}: blocco :::image non chiuso — scrivi ::: da solo sulla riga dopo la graffa`);
  }

  // extractImageRefs sees the blocks again, so collect first and report each path once.
  const missing = new Set<string>();
  for (const match of content.matchAll(IMAGE_BLOCK)) {
    const attrs = match[1];
    const src = attrs.match(/src="([^"]+)"/)?.[1];
    const alt = attrs.match(/alt="([^"]+)"/)?.[1];
    if (!src) {
      errors.push(`${context}: blocco :::image senza attributo src`);
      continue;
    }
    if (!alt?.trim()) {
      errors.push(`${context}: blocco :::image senza attributo alt`);
    }
    if (!isValidAssetPath(src)) {
      errors.push(`${context}: percorso immagine non valido "${src}" — usa assets/nome.ext`);
    }
    if (availableAssets && !availableAssets.has(src)) missing.add(src);
  }

  for (const ref of extractImageRefs(content)) {
    if (availableAssets && !availableAssets.has(ref.src)) missing.add(ref.src);
  }
  for (const src of missing) {
    pushFinding(errors, warnings, `${context}: asset mancante "${src}"`, strict);
  }
}

/** Always an error, in every profile: leaked markup means the generator output was not cleaned. */
function validateNoToolMarkup(raw: string, context: string, errors: string[]): void {
  for (const [i, line] of raw.split('\n').entries()) {
    const m = line.match(TOOL_MARKUP);
    if (m) errors.push(`${context}, riga ${i + 1}: markup del generatore non rimosso "${m[0]}"`);
  }
}

function validateContentQuality(
  raw: string,
  errors: string[],
  warnings: string[],
  strict: boolean,
): void {
  for (const [i, line] of raw.split('\n').entries()) {
    if (SHORTHAND_FORMULA.test(line)) {
      pushFinding(errors, warnings, `Formula shorthand non valida: ${line.trim()}`, strict);
    }
    if ((line.match(/\*\*/g) ?? []).length % 2 !== 0) {
      pushFinding(
        errors,
        warnings,
        `Riga ${i + 1}: marcatori ** non accoppiati`,
        strict,
      );
    }
    if (META_HEADING.test(line) || META_LINE.test(line)) {
      pushFinding(
        errors,
        warnings,
        `Riga ${i + 1}: testo meta LLM non consentito`,
        strict,
      );
    }
  }
}

/**
 * KaTeX's error message for each formula already checked, or null when it is valid. Keys start with D for display
 * and I for inline. A book checks many formulas more than once: every numbered formula with its paragraph and
 * on its own, and short ones like `$x$` everywhere.
 */
type LatexCache = Map<string, string | null>;

function texError(tex: string, displayMode: boolean, cache: LatexCache): string | null {
  const key = (displayMode ? 'D' : 'I') + tex;
  let error = cache.get(key);
  if (error === undefined) {
    try {
      katex.renderToString(tex, { displayMode, throwOnError: true });
      error = null;
    } catch (e) {
      error = (e as Error).message;
    }
    cache.set(key, error);
  }
  return error;
}

/**
 * Checks the formulas the renderer finds, so `\(…\)` and `\[…\]` count as much as `$…$` and `$$…$$`.
 * `findings` is the errors list, or the warnings list where invalid LaTeX must not block a book.
 */
function validateLatex(latex: string, context: string, findings: string[], cache: LatexCache): void {
  const formulas = mathInText(latex);
  for (const { tex } of formulas.filter((f) => f.display)) {
    const error = texError(tex, true, cache);
    if (error !== null) findings.push(`${context}: LaTeX display invalido — ${error}`);
  }
  for (const { tex } of formulas.filter((f) => !f.display)) {
    const error = texError(tex, false, cache);
    if (error !== null) findings.push(`${context}: LaTeX inline invalido — ${error}`);
  }
}

const IMAGE_MARKERS = new RegExp(IMAGE_MARKER_SOURCE, 'gm');

/**
 * validateLatex for a text with image markers. A marker is JSON, which doubles the backslashes, so captions are checked as they are shown.
 * A caption only warns, like a formula's name: a book from before format 1.6 can have dollars there that were never a formula, and it has to open still.
 */
function validateContentLatex(content: string, context: string, findings: string[], warnings: string[], cache: LatexCache): void {
  validateLatex(processImageBlocks(content).replace(IMAGE_MARKERS, ''), context, findings, cache);
  for (const { caption } of extractImageRefs(content)) {
    if (caption) validateLatex(caption, `${context}, didascalia`, warnings, cache);
  }
}

/**
 * Each `:::formula{…}…$$` on one line, as `/:::formula\{[^}\n]+\}[^\n]*\$\$/g` finds them, in time linear in the text.
 */
function oneLineFormulas(raw: string): string[] {
  const OPEN = ':::formula{';
  const found: string[] = [];
  for (const line of raw.split('\n')) {
    const lastMath = line.lastIndexOf('$$');
    let open = line.indexOf(OPEN);
    while (open !== -1) {
      const brace = line.indexOf('}', open + OPEN.length);
      if (brace === -1) break;
      if (brace > open + OPEN.length && lastMath > brace) {
        found.push(line.slice(open, lastMath + 2));
        open = line.indexOf(OPEN, lastMath + 2);
      } else {
        // Every opening before `brace` ends its attributes at `brace` too.
        open = line.indexOf(OPEN, brace + 1);
      }
    }
  }
  return found;
}

const PARA_LINE = /^## p\d+ \| .+$/;
const BOX_ID = /^\d+(?:\.\d+)*$/;
const BOX_ATTR_NAMES = new Set(['id', 'title', 'kind']);
/** A bold label the conversion should have moved into the attributes. */
const LEFTOVER_LABEL =
  /^\*\*(?:Definizione|Teorema|Dimostrazione|Esempio|Errore tipico|Osservazione|Proposizione|Corollario|Lemma)\b/;
const EXERCISE_FENCE = /^:::(exercise|hint|solution)(?=[{\s]|$)/;
/** First content-format version with box blocks. */
const BOX_SPEC_VERSION = '1.3';
/** First content-format version with an example's `:::solution` block. */
const SOLUTION_SPEC_VERSION = '1.5';

export interface ChapterBox {
  name: BoxName;
  /** Set when the id is valid. A proof never has one. */
  id?: string;
  /** Line of the opening `:::name`, counted from the top of the file. */
  line: number;
  /** An example that ends with its `:::solution` block (content format 1.5). */
  solution?: true;
}

/**
 * Box blocks (`:::theorem` and the others) of a chapter, one paragraph at a time, as the parser reads them.
 * Line numbers count from the top of the file, frontmatter included. Returns every box found, attached proofs included.
 */
function validateBoxes(raw: string, blankedRaw: string, errors: string[], warnings: string[]): ChapterBox[] {
  const lines = raw.split('\n');
  const blanked = blankedRaw.split('\n');
  const found: ChapterBox[] = [];
  const seen = new Map<string, number>();

  for (const [i, line] of blanked.entries()) {
    if (BOX_OPEN_LIKE.test(line) && !readBoxOpening(line)) {
      errors.push(`Riga ${i + 1}: apertura "${line.trim().slice(0, 60)}" non valida: scrivi :::nome o :::nome{…} da solo sulla riga`);
    }
  }

  const check = (span: BoxSpan, offset: number, sectionEnd: number) => {
    const at = `Riga ${offset + span.open + 1}: :::${span.name}`;
    if (!span.attrsValid) errors.push(`${at}: attributi non validi, scrivi nome="valore" separati da spazi`);
    for (const key of Object.keys(span.attrs)) {
      if (!BOX_ATTR_NAMES.has(key)) warnings.push(`${at}: attributo ${key} sconosciuto, ignorato`);
    }
    const kind = span.attrs.kind;
    if (kind !== undefined && span.name !== 'theorem') {
      errors.push(`${at}: kind vale solo su :::theorem`);
    } else if (kind !== undefined && !(THEOREM_KINDS as readonly string[]).includes(kind)) {
      errors.push(`${at}: kind="${kind}" non valido, atteso proposition, corollary o lemma`);
    }

    const id = span.attrs.id;
    const line = offset + span.open + 1;
    if (id !== undefined && span.name === 'proof') {
      warnings.push(`${at}: una dimostrazione non ha numero, id ignorato`);
    } else if (id !== undefined && !BOX_ID.test(id)) {
      errors.push(`${at}: id="${id}" non valido, atteso un numero come 1.2`);
    } else if (id !== undefined) {
      const key = `${span.name} ${id}`;
      const first = seen.get(key);
      if (first !== undefined) errors.push(`${at}: id ${id} già usato alla riga ${first} da un altro :::${span.name}`);
      else seen.set(key, line);
    }
    const validId = id !== undefined && span.name !== 'proof' && BOX_ID.test(id);
    found.push({ name: span.name, ...(validId ? { id } : {}), line });

    const from = offset + span.open + 1;
    const to = span.close === -1 ? sectionEnd : offset + span.close;
    if (span.close === -1) {
      errors.push(`${at} non chiuso: manca la riga ::: prima del paragrafo successivo`);
    }
    const body = blanked.slice(from, to);
    const first = body.find((line) => line.trim());
    // A body of code only is blank once blanked, so emptiness is read from the source lines.
    if (!lines.slice(from, to).some((line) => line.trim())) errors.push(`${at}: corpo vuoto`);
    else if (first !== undefined && LEFTOVER_LABEL.test(first.trim())) {
      warnings.push(`${at}: il corpo comincia con l'etichetta in grassetto, ma numero e nome vanno negli attributi`);
    }
    for (const nested of scanBoxes(lines.slice(from, to), body)) {
      errors.push(`Riga ${from + nested.open + 1}: :::${nested.name} dentro :::${span.name}, i blocchi non si annidano`);
    }
    const solution = span.name === 'example' ? findExampleSolution(lines.slice(from, to), body) : null;
    if (solution) {
      found[found.length - 1].solution = true;
      if (!lines.slice(from, from + solution.open).some((line) => line.trim())) errors.push(`${at}: enunciato vuoto prima di :::solution`);
      if (!lines.slice(from + solution.open + 1, from + solution.close).some((line) => line.trim())) {
        errors.push(`Riga ${from + solution.open + 1}: :::solution: corpo vuoto`);
      }
    }
    for (const [i, line] of body.entries()) {
      if (i === solution?.open) continue;
      const fence = EXERCISE_FENCE.exec(line);
      if (fence?.[1] === 'solution' && span.name === 'example') {
        errors.push(`Riga ${from + i + 1}: :::solution va da solo sulla riga, una sola volta e in fondo all'esempio`);
      } else if (fence) {
        errors.push(`Riga ${from + i + 1}: :::${fence[1]} non ammesso dentro :::${span.name}`);
      }
    }
  };

  // Paragraph headers end every box, as in parseChapterMarkdown.
  const starts = [0, ...lines.flatMap((line, i) => (PARA_LINE.test(line) ? [i + 1] : []))];
  for (const [k, start] of starts.entries()) {
    const end = k + 1 < starts.length ? starts[k + 1] - 1 : lines.length;
    for (const span of scanBoxes(lines.slice(start, end), blanked.slice(start, end))) {
      check(span, start, end);
      if (span.proof) check(span.proof, start, end);
    }
  }
  return found;
}

export interface ChapterValidationResult {
  valid: boolean;
  chapterNumber: number;
  paragraphCount: number;
  formulaCount: number;
  errors: string[];
  warnings: string[];
  paragraphs: { id: string; title: string }[];
  formulas: { id: string; label: string }[];
  /** Box blocks, for checks across chapters. */
  boxes: ChapterBox[];
}

export function validateChapter(
  raw: string,
  chapterNumber: number,
  options?: ValidateChapterOptions,
): ChapterValidationResult {
  return checkChapter(raw, chapterNumber, options, new Map());
}

function checkChapter(
  raw: string,
  chapterNumber: number,
  options: ValidateChapterOptions | undefined,
  latexCache: LatexCache,
  /** parseChapterMarkdown of the same text and number, when the caller has it already. */
  parsed = parseChapterMarkdown(raw, chapterNumber),
): ChapterValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const strict = shipMode(options);
  const availableAssets = options?.availableAssets;
  const latex = options?.latex !== false;
  raw = normalizeNewlines(raw);
  if (frontmatterSwallowsContent(raw)) errors.push(FRONTMATTER_UNCLOSED);

  if (parsed.warnings?.length) warnings.push(...parsed.warnings);

  if (parsed.paragraphs.length === 0) {
    errors.push('Nessun paragrafo trovato — formato richiesto: ## pN | titolo');
  }

  const blankedRaw = blankCode(raw);
  const blankedContent = parsed.paragraphs.map((p) => blankCode(p.content));
  const paraIds = new Set<string>();
  for (const [i, p] of parsed.paragraphs.entries()) {
    if (paraIds.has(p.id)) {
      errors.push(`ID paragrafo duplicato: ${p.id}`);
    }
    paraIds.add(p.id);
    if (!/^p\d+$/.test(p.id)) {
      errors.push(`ID paragrafo non valido: ${p.id}`);
    }
    if (latex) validateContentLatex(blankedContent[i], `Paragrafo ${p.id}`, errors, warnings, latexCache);
  }

  validateImagesInContent(raw, 'Capitolo', errors, warnings, strict, availableAssets, blankedRaw);
  validateContentQuality(blankedRaw, errors, warnings, strict);
  validateNoToolMarkup(raw, 'Capitolo', errors);
  const boxes = validateBoxes(raw, blankedRaw, errors, warnings);

  const formulaOpenRe = new RegExp(CANONICAL_FORMULA_OPEN.source, 'gm');
  const openCount = [...raw.matchAll(formulaOpenRe)].length;
  if (openCount > parsed.formulas.length) {
    errors.push(
      `Trovati ${openCount} apertura/e :::formula ma solo ${parsed.formulas.length} blocchi validi — ` +
        'ogni formula richiede righe separate: :::formula{id="X.Y" label="..."}\\n$$...$$\\n:::',
    );
  }
  for (const found of oneLineFormulas(raw)) {
    errors.push(
      `Blocco formula malformato (tutto su una riga): ${found.slice(0, 80)}… — ` +
        'usa :::formula su una riga, $$...$$ sulle righe successive, ::: di chiusura',
    );
  }

  const formulaIds = new Set<string>();
  for (const f of parsed.formulas) {
    if (formulaIds.has(f.id)) {
      errors.push(`ID formula duplicato: ${f.id}`);
    }
    formulaIds.add(f.id);

    const m = FORMULA_ID.exec(f.id);
    if (!m) {
      errors.push(`ID formula malformato: ${f.id}`);
      continue;
    }
    const ch = Number(m[1]);
    if (ch !== chapterNumber) {
      errors.push(`Formula ${f.id} appartiene al capitolo ${ch}, atteso ${chapterNumber}`);
    }
    if (latex) {
      validateLatex(f.latex, `Formula ${f.id}`, errors, latexCache);
      // A warning: a book from before format 1.6 can have dollars in a name that were never a formula, and it has to open still.
      validateLatex(f.label, `Nome della formula ${f.id}`, warnings, latexCache);
    }
  }

  const knownFormula = (id: string) => formulaIds.has(id) || options?.bookFormulaIndex?.has(id) === true;
  for (const [i, p] of parsed.paragraphs.entries()) {
    const content = blankedContent[i];
    for (const m of content.matchAll(HOVER_REF)) {
      const id = m[1];
      if (!knownFormula(id)) {
        pushFinding(
          errors,
          warnings,
          `Paragrafo ${p.id}: riferimento hover {{formula:${id}}} non trovato`,
          strict,
        );
      }
    }
    for (const link of findRefLinks(content, p.content)) {
      const ref = link.ref;
      if (ref.startsWith('formula/')) {
        const id = ref.replace('formula/', '');
        if (!knownFormula(id)) {
          pushFinding(
            errors,
            warnings,
            `Paragrafo ${p.id}: link ref:${ref} — formula assente nel capitolo`,
            strict,
          );
        }
      } else if (ref.startsWith('chapter/')) {
        const chNum = Number(link.chapter);
        const paraId = link.paragraph!;
        const target = chNum === chapterNumber ? paraIds : options?.bookParagraphs?.get(chNum);
        if ((chNum === chapterNumber || options?.bookParagraphs) && !target?.has(paraId)) {
          warnings.push(`Paragrafo ${p.id}: link ref:${ref} — paragrafo ${paraId} assente`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    chapterNumber,
    paragraphCount: parsed.paragraphs.length,
    formulaCount: parsed.formulas.length,
    errors,
    warnings,
    paragraphs: parsed.paragraphs.map((p) => ({ id: p.id, title: p.title })),
    formulas: parsed.formulas.map((f) => ({ id: f.id, label: f.label })),
    boxes,
  };
}

const ID_RE = /^[a-z0-9-]+$/;
const SECTION_KEYS = ['smartbook', 'formulario', 'esercizi', 'esami', 'ide', 'grafici', 'risposte'];

type BundleChapter = { id?: unknown; file: string; number: number };

/**
 * Broken chapter entries are errors. Missing sections are warnings: Pyxis and others open books without them.
 * A missing chapter id is a warning too, because books without one open today; the reader then links to `/capitolo/undefined`.
 */
function validateConfigShape(
  config: { sections?: unknown },
  chapters: BundleChapter[],
  errors: string[],
  warnings: string[],
): void {
  const seen: Record<'id' | 'number' | 'file', Set<unknown>> = { id: new Set(), number: new Set(), file: new Set() };
  for (const [i, ch] of chapters.entries()) {
    if (!ch || typeof ch !== 'object') {
      errors.push(`smartbook.json: chapters[${i}] non è un oggetto`);
      continue;
    }
    if (typeof ch.id !== 'string' || !ID_RE.test(ch.id)) {
      warnings.push(
        `smartbook.json: chapters[${i}].id deve essere uno slug non vuoto (a-z, 0-9, -), trovato ${JSON.stringify(ch.id) ?? 'nessun id'}`,
      );
    }
    if (typeof ch.file !== 'string' || !ch.file) {
      errors.push(`smartbook.json: chapters[${i}] senza file`);
    }
    if (!Number.isInteger(ch.number) || ch.number < 1) {
      errors.push(`smartbook.json: chapters[${i}].number deve essere un intero positivo, trovato ${JSON.stringify(ch.number)}`);
    }
    for (const key of ['id', 'number', 'file'] as const) {
      if (ch[key] === undefined) continue;
      if (seen[key].has(ch[key])) errors.push(`smartbook.json: ${key} ripetuto in chapters: ${String(ch[key])}`);
      seen[key].add(ch[key]);
    }
  }

  const sections = config.sections;
  const missing = SECTION_KEYS.filter((key) => {
    const entry = sections && typeof sections === 'object' ? (sections as Record<string, unknown>)[key] : undefined;
    const e = entry as { enabled?: unknown; label?: unknown } | undefined;
    return !e || typeof e.enabled !== 'boolean' || typeof e.label !== 'string';
  });
  if (missing.length) {
    warnings.push(`smartbook.json: sections senza { enabled, label } per ${missing.join(', ')}`);
  }
}

/** Refs, chapter numbers and, when given a `latexCache`, LaTeX in esercizi.md / esami.md. Warnings only, so existing books still open. */
function validateExerciseRefs(
  raw: string,
  name: string,
  bookParagraphs: Map<number, Set<string>>,
  bookFormulaIndex: Map<string, FormulaRef>,
  warnings: string[],
  latexCache: LatexCache | null,
): void {
  for (const ex of parseExercises(raw)) {
    const context = `${name}: ${ex.id || 'exercise'}`;
    if (ex.chapter !== undefined && !bookParagraphs.has(ex.chapter)) {
      warnings.push(`${context}: chapter="${ex.chapter}" non è un capitolo del libro`);
    }
    const source = [ex.question, ex.hint ?? '', ex.solution ?? ''].join('\n\n');
    const text = blankCode(source);
    for (const m of text.matchAll(HOVER_REF)) {
      if (!bookFormulaIndex.has(m[1])) warnings.push(`${context}: riferimento hover {{formula:${m[1]}}} non trovato`);
    }
    for (const link of findRefLinks(text, source)) {
      const found = link.chapter === undefined
        ? bookFormulaIndex.has(link.ref.replace('formula/', ''))
        : bookParagraphs.get(Number(link.chapter))?.has(link.paragraph!) === true;
      if (!found) warnings.push(`${context}: link ref:${link.ref} senza destinazione`);
    }
    if (latexCache) validateContentLatex(text, context, warnings, warnings, latexCache);
  }
}

/** Own keys only, so a file named `toString` or `__proto__` is missing, not a function from Object. */
function chapterText(chapterFiles: Record<string, string>, file: unknown): string | undefined {
  if (typeof file !== 'string' || !Object.hasOwn(chapterFiles, file)) return undefined;
  const raw = chapterFiles[file];
  return typeof raw === 'string' ? raw : undefined;
}

export interface BundleValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateBundle(
  config: { id: string; chapters: BundleChapter[]; sections?: unknown } & BookMeta,
  chapterFiles: Record<string, string>,
  assets: Record<string, Uint8Array> = {},
  extras: {
    eserciziRaw?: string;
    esamiRaw?: string;
    ideRaw?: string;
    graficiRaw?: string;
  } = {},
  options?: BundleValidateOptions,
): BundleValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const strict = bundleShipMode(options);
  const latex = options?.latex !== false;
  const latexCache: LatexCache = new Map();
  const availableAssets = new Set(Object.keys(assets));

  const sizeErrors = validateAssetSizes(assets);
  errors.push(...sizeErrors);
  // Parsing is the costly part, so a book already over the size limits is not parsed.
  if (!sizeErrors.length) errors.push(...validateSvgAssets(assets));

  if (!ID_RE.test(config.id)) {
    errors.push(`id smartbook non valido: ${config.id}`);
  }

  const chapters = Array.isArray(config.chapters) ? config.chapters : [];
  if (!chapters.length) {
    errors.push('Nessun capitolo in smartbook.json');
  }
  validateConfigShape(config, chapters, errors, warnings);

  const meta = validateBookMeta(config);
  errors.push(...meta.errors);
  warnings.push(...meta.warnings);

  const parsedByChapter = new Map<BundleChapter, Chapter>();
  for (const ch of chapters) {
    const raw = ch && typeof ch === 'object' ? chapterText(chapterFiles, ch.file) : undefined;
    if (raw !== undefined) parsedByChapter.set(ch, parseChapterMarkdown(raw, ch.number));
  }
  const parsedChapters = [...parsedByChapter.values()];
  const bookFormulaIndex = buildFormulaIndex(parsedChapters);
  const bookParagraphs = new Map(parsedChapters.map((c) => [c.meta.number, new Set(c.paragraphs.map((p) => p.id))]));

  // Box ids are unique per block name in the whole book: Teorema 1.2 and Definizione 1.2 can both exist.
  const boxFiles = new Map<string, string>();
  let usesBoxes = false;
  let usesSolutions = false;
  for (const ch of chapters) {
    if (!ch || typeof ch !== 'object') continue;
    const raw = chapterText(chapterFiles, ch.file);
    if (raw === undefined) {
      errors.push(`File capitolo mancante: ${ch.file}`);
      continue;
    }
    const result = checkChapter(raw, ch.number, {
      profile: strict ? 'ship' : 'dev',
      availableAssets,
      bookFormulaIndex,
      bookParagraphs,
      latex,
    }, latexCache, parsedByChapter.get(ch));
    errors.push(...result.errors.map((e) => `${ch.file}: ${e}`));
    warnings.push(...result.warnings.map((w) => `${ch.file}: ${w}`));
    if (result.boxes.length) usesBoxes = true;
    if (result.boxes.some((box) => box.solution)) usesSolutions = true;
    for (const box of result.boxes) {
      if (box.id === undefined) continue;
      const key = `${box.name} ${box.id}`;
      const other = boxFiles.get(key);
      if (other === undefined) boxFiles.set(key, ch.file);
      else if (other !== ch.file) {
        errors.push(`${ch.file}: Riga ${box.line}: :::${box.name} id ${box.id} già usato in ${other}`);
      }
    }
  }
  const spec = typeof config.specVersion === 'string' ? config.specVersion : '1.0';
  if (usesSolutions && /^\d+\.\d+$/.test(spec) && compareSpecVersions(spec, SOLUTION_SPEC_VERSION) < 0) {
    // An error when shipping: a reader older than 1.5 lists the book by its specVersion and then refuses the package.
    pushFinding(
      errors,
      warnings,
      `smartbook.json: i capitoli usano :::solution negli esempi, che chiede specVersion "${SOLUTION_SPEC_VERSION}" o successiva`,
      strict,
    );
  } else if (usesBoxes && /^\d+\.\d+$/.test(spec) && compareSpecVersions(spec, BOX_SPEC_VERSION) < 0) {
    warnings.push(
      `smartbook.json: i capitoli usano blocchi come :::theorem, che chiedono specVersion "${BOX_SPEC_VERSION}" o successiva`,
    );
  }

  // Chapters are normalized in validateChapter; the line-based checks need the same for these.
  const eserciziRaw = extras.eserciziRaw && normalizeNewlines(extras.eserciziRaw);
  const esamiRaw = extras.esamiRaw && normalizeNewlines(extras.esamiRaw);
  if (eserciziRaw) {
    validateImagesInContent(eserciziRaw, 'esercizi.md', errors, warnings, strict, availableAssets);
    validateNoToolMarkup(eserciziRaw, 'esercizi.md', errors);
    const ex = validateExercises(eserciziRaw, 'esercizi');
    errors.push(...ex.errors.map((e) => `esercizi.md: ${e}`));
    warnings.push(...ex.warnings.map((w) => `esercizi.md: ${w}`));
    validateExerciseRefs(eserciziRaw, 'esercizi.md', bookParagraphs, bookFormulaIndex, warnings, latex ? latexCache : null);
  }
  if (esamiRaw) {
    validateImagesInContent(esamiRaw, 'esami.md', errors, warnings, strict, availableAssets);
    validateNoToolMarkup(esamiRaw, 'esami.md', errors);
    const ex = validateExercises(esamiRaw, 'esami');
    errors.push(...ex.errors.map((e) => `esami.md: ${e}`));
    warnings.push(...ex.warnings.map((w) => `esami.md: ${w}`));
    validateExerciseRefs(esamiRaw, 'esami.md', bookParagraphs, bookFormulaIndex, warnings, latex ? latexCache : null);
  }
  if (extras.graficiRaw) validateGraficiRaw(extras.graficiRaw, errors, warnings);
  if (extras.ideRaw) validateIdeRaw(extras.ideRaw, errors);

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * A bad JSON shape or type is an error. A graph whose config the reader cannot draw is a warning,
 * so one broken graph does not stop the whole book from opening.
 */
function validateGraficiRaw(raw: string, errors: string[], warnings: string[]): void {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    errors.push(`grafici.json: JSON non valido — ${(e as Error).message}`);
    return;
  }
  if (!Array.isArray(data)) {
    errors.push('grafici.json: atteso un array');
    return;
  }
  for (const [i, item] of data.entries()) {
    const type = item && typeof item === 'object' ? (item as { type?: unknown }).type : undefined;
    if (type !== 'function' && type !== 'plotly') {
      errors.push(`grafici.json[${i}]: type "${String(type)}" non valido — atteso function o plotly`);
      continue;
    }
    const config = (item as { config?: unknown }).config;
    if (!isPlainObject(config)) {
      warnings.push(`grafici.json[${i}]: config mancante o non è un oggetto`);
      continue;
    }
    const problem = type === 'function' ? functionGraphProblem(config) : plotlyGraphProblem(config);
    if (problem) warnings.push(`grafici.json[${i}]: ${problem}`);
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** Two finite numbers, lower first, as the reader passes them to Plotly's axis range. */
const isRange = (v: unknown): boolean =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) && v[0] < v[1];

/** The fields GraficiView reads for a `function` graph. */
function functionGraphProblem(config: Record<string, unknown>): string | null {
  const fns = config.functions;
  if (!Array.isArray(fns) || fns.length === 0) return 'config.functions deve essere una lista non vuota di { fn, label }';
  for (const [j, f] of fns.entries()) {
    if (!isPlainObject(f) || typeof f.fn !== 'string' || !f.fn.trim()) return `config.functions[${j}].fn deve essere un'espressione non vuota`;
    if (f.label !== undefined && typeof f.label !== 'string') return `config.functions[${j}].label deve essere una stringa`;
  }
  if (!isRange(config.xDomain)) return 'config.xDomain deve essere [min, max] con due numeri, min minore di max';
  if (config.yDomain !== undefined && !isRange(config.yDomain)) return 'config.yDomain deve essere [min, max] con due numeri, min minore di max';
  for (const key of ['xLabel', 'yLabel']) {
    if (config[key] !== undefined && typeof config[key] !== 'string') return `config.${key} deve essere una stringa`;
  }
  return null;
}

/** The reader draws nothing without at least one trace, and expects `layout` to be an object when present. */
function plotlyGraphProblem(config: Record<string, unknown>): string | null {
  const data = config.data;
  if (!Array.isArray(data) || data.length === 0 || !data.every(isPlainObject)) {
    return 'config.data deve essere una lista non vuota di tracce Plotly';
  }
  if (config.layout !== undefined && config.layout !== null && !isPlainObject(config.layout)) {
    return 'config.layout deve essere un oggetto';
  }
  return null;
}

function validateIdeRaw(raw: string, errors: string[]): void {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    errors.push(`ide.json: JSON non valido — ${(e as Error).message}`);
    return;
  }
  if (!Array.isArray(data)) {
    errors.push('ide.json: atteso un array');
    return;
  }
  for (const [i, item] of data.entries()) {
    const snippet = item as Partial<IdeSnippet> | null;
    if (
      !snippet ||
      typeof snippet !== 'object' ||
      typeof snippet.id !== 'string' ||
      typeof snippet.title !== 'string' ||
      typeof snippet.language !== 'string' ||
      typeof snippet.code !== 'string'
    ) {
      errors.push(`ide.json[${i}]: snippet non conforme a IdeSnippet`);
    }
  }
}
