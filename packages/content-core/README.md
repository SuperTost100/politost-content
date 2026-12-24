# @politost/content-core

Parser, renderer, and validator for [PoliTost Smartbook](https://github.com/SuperTost100/politost-smartbook) markdown.

Spec: [`spec/content-format.md`](../../spec/content-format.md), format version in [`spec/VERSION`](../../spec/VERSION).

## Install

Each release has an npm tarball attached. Pin it by URL:

```bash
npm install https://github.com/SuperTost100/politost-content/releases/download/content-core-v0.8.0/politost-content-core-0.8.0.tgz
```

Or download the `.tgz` and vendor it (`"@politost/content-core": "file:vendor/politost-content-core-0.8.0.tgz"`). Releases up to v0.2.1 had the package at the repository root, so `https://codeload.github.com/SuperTost100/politost-content/tar.gz/refs/tags/v0.2.1` still works for those.

The package ships TypeScript source (`exports` points to `src/index.ts`). Consumers need a bundler or `tsx`.

In Node, `validateBundle`, `packBook`, `readPtsb` and `parsePtsbEntries` need a `DOMParser` to check SVG assets: set `(globalThis as { window?: unknown }).window ??= new JSDOM('').window` before the first call. Browsers have one already. content-core doesn't install `jsdom` for you, so add it to your own dependencies (`npm install jsdom`, plus `@types/jsdom` with TypeScript).

> [!IMPORTANT]
> The HTML from `renderContent` and `formulaRender` needs the KaTeX stylesheet from the same KaTeX version that content-core uses, currently `katex@^0.19.0`. Add that range to the app's own dependencies so npm installs a single copy, and import `katex/dist/katex.min.css` from it. A stylesheet from KaTeX 0.17 or older does not match the class names and breaks formula layout.

## Test

```bash
npm ci && npm test && npm run typecheck
```

## Exports

- `parseChapterMarkdown`, `parseExercises`, `validateChapter`, `validateBundle`
- `renderContent`, `formulaRender`, `assetResolver`
- `.ptsb` plain packages: `packBook`, `ptsbKind`, `safeUnzip`, `readPtsb`, `parsePtsbEntries`, `readPtsbManifest`. Encrypted packages are detected and refused. Decryption stays in the reader, since it needs the PoliTost platform
- SVG assets: `svgAssetErrors`, `validateSvgAssets`
- Types in `types/smartbook.ts`

`readPtsb` and `parsePtsbEntries` return non-fatal validation notices in `bundle.warnings`. Display them to readers, especially when a book declares a newer content-format version. Invalid bundles still throw.

### Validation options

`validateBundle(config, chapterFiles, assets, extras, options)`, `parsePtsbEntries(entries, options)` and `readPtsb(bytes, limits, options)` take the same `BundleValidateOptions`. `validateChapter(raw, number, options)` takes `ValidateChapterOptions`, which has the same `profile`, `strict` and `latex` fields.

| Option    | Default                                                          | Meaning                                                                                                                                                             |
| --------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profile` | `'ship'` for bundles and packages, `'dev'` for `validateChapter` | `'ship'` makes missing assets, broken formula references, unpaired `**`, shorthand formula blocks and leftover generator notes errors. `'dev'` makes them warnings. |
| `strict`  | not set                                                          | `true` is the same as `profile: 'ship'`. On bundles and packages, `false` is the same as `profile: 'dev'`.                                                          |
| `latex`   | `true`                                                           | `false` skips the KaTeX check of formulas and keeps every other check.                                                                                              |

The formula check is most of the cost of validating a book, because it renders every distinct formula with KaTeX: some formulas, such as `\genfrac{(}{!}{}{}{a}{b}`, parse cleanly and fail only while KaTeX builds the output. Pass `latex: false` only when the caller has checked the package bytes against a hash published by a pipeline that ran the full validation, such as a catalog book whose SHA-256 matches the catalog. A book from anywhere else, such as a file the reader opens from disk, needs the full check.

```ts
const book = readPtsb(bytes, undefined, { latex: false }); // only after the hash check
```

### Trusted math

`parseContentBlocks`, `parseInlineSegments`, `renderInlineFragment`, `renderFormulaHtml` and `renderNumberedFormulaHtml` return sanitized HTML and take `RenderOptions` as their last argument. With `{ mathTrusted: true }`, a formula that KaTeX renders without an error goes into the HTML as KaTeX produced it, without DOMPurify. Everything else is sanitized exactly as before: Markdown text, raw HTML written in the content, the text of box titles, link labels and formula labels (a formula inside one is a formula like any other), formula numbers, prose formulas (`\text{…}` alone) and formulas that fail. The default is `false`, and its output is byte for byte the same as 0.7.1. `renderLatexInText`, `renderFormulaLatex` and `renderDisplayTex` still return HTML that is not sanitized, whatever the caller trusts.

DOMPurify spends most of its time on KaTeX's output, which is large: in the reader, skipping it for formulas took the print of the whole of Fisica 1 from 9.5 s to 5.9 s. Pass `mathTrusted: true` only for content whose source the app trusts, under the same rule as `latex: false`: a package whose bytes matched a hash published by a pipeline that ran the full validation, or content the app ships itself. A file opened from disk keeps the default.

Skipping DOMPurify is safe for KaTeX output because of these conditions, and each has a test in `tests/trustedMath.test.ts` that fails if it changes:

- content-core calls KaTeX with `displayMode` and `throwOnError` only. `trust` stays off, so `\href`, `\url`, `\includegraphics`, `\htmlClass`, `\htmlId`, `\htmlStyle` and `\htmlData` render as red text, never as links, images, classes, ids, styles or `data-` attributes. `strict`, `maxSize` and `maxExpand` keep KaTeX's defaults, so a macro that expands without end fails.
- A formula that fails goes through DOMPurify with the text around it. KaTeX's error span carries the source and the error message in a `title`, which DOMPurify removes.
- KaTeX escapes every piece of source it writes back (in the MathML annotation and in text), and its attribute values come from fixed tables or from checked input: `\color` and `\colorbox` accept only color names and hex codes.
- Each trusted formula is put in through a placeholder (U+E002, its index, U+E002) that sits in escaped text, so after DOMPurify the formula goes in where a text node was. If the text itself contains U+E002, the call falls back to the untrusted output.
- The decimal comma rule (`decimalCommas`) applies on both paths.

The same test file renders 48 hostile formulas (`tests/trustedMathAllowlist.ts`: `\href{javascript:…}`, `\unicode`, `\char`, `<script>` in `\text{}`, entity tricks, `\def` and `\newcommand` loops, odd `\color` values, huge `\rule` sizes, `\verb`, and more) and walks the parsed DOM of the trusted output with an allowlist of elements and attributes. 32 of them render without an error and take the trusted path; none produces an element, attribute or URL outside KaTeX's own.

To compare the two paths over real books, run `npm run test:corpus -- <folder>` on a folder with one folder per book, such as `books/` in politost-books. It renders every chapter text, exercise and numbered formula both ways and fails if the DOMs differ in anything but what DOMPurify drops from KaTeX's output, which it lists. On the books in politost-books at 90813a7 (27,868 HTML pieces), DOMPurify drops only MathML that screen readers read and nobody sees: the `linebreak` attribute of `<mspace>` (2 times) and `<mover>` or `<munder>` nested directly in `<mi>` or `<mo>` (15 times, as in `\overset{\mathrm{def}}{=}`). The trusted output keeps them as KaTeX wrote them. The visible formula comes from KaTeX's HTML part, which is identical on both paths.

## Changes in 0.10.0

- **Content format 1.6.** `CONTENT_FORMAT_VERSION` is `1.6`. The `caption` of an `:::image` and the `label` of a `:::formula` can hold formulas in dollars; the rest of them is plain text, as before. `parseContentBlocks` and `parseChapterMarkdown` still return the source, so an app has to render it with `renderTextWithMath`.
- **Publish the reader first.** An older reader shows the dollars, and it can refuse the whole book: it checks a caption with its backslashes doubled, so `$v_\theta$` is an error there and `$v_{\theta}$` is not. An environment such as `matrix` fails there too, so if a book has to open in an older reader, try it in that reader. A book that uses this should not declare `specVersion` 1.6, because a reader hides a catalog book that declares a newer format than its own.
- New: `renderTextWithMath(text, { mathTrusted })` gives safe HTML for such a text, and `textWithMathToPlain(text)` gives its plain text for an accessible name. `renderNumberedFormulaHtml` renders the formulas of the name too.
- `validateChapter` warns about LaTeX that does not render in a caption or in the name of a formula. It isn't an error, because an older book can have dollars there that were never a formula, and `renderTextWithMath` shows them as they are written. Captions used to be checked with their backslashes doubled, so `$x^\alpha$` was an error and `$\nope$` passed.

## Changes in 0.9.1

- **Open intervals before a link:** a `ref:` link's label no longer starts before a blank line or an image. The open bracket of `su ]0,1[` in a caption or an earlier paragraph used to take all the text up to the next link as its label.

## Changes in 0.9.0

- **Content format 1.5.** `CONTENT_FORMAT_VERSION` is `1.5`. An `:::example` can end with a `:::solution` block that holds its worked solution, so the reader can show the statement and fold the solution under it. The rules are in the spec under "Svolgimento degli esempi". A 1.4 book stays valid unchanged.
- **Publish the reader first.** `readPtsb` and `parsePtsbEntries` in 0.8.0 and older refuse a whole `.ptsb` that uses `:::solution`, with `Riga N: :::solution non ammesso dentro :::example`. Chapter text read directly still shows the example whole. So a book that uses the block goes out only after a reader with 0.9.0 is published.
- `parseContentBlocks` puts that block in a new field of the example's `BoxBlock`, and `blocks` then holds only the statement:

  ```ts
  solution?: { blocks: ContentBlock[] }; // example only: the :::solution block that ends it
  ```

  An example without the block parses as before, and so does a `:::solution` that isn't the last thing in the example or has other text on its opening or closing line: it stays text, as in 0.8.0.
- `validateChapter` accepts that block and reports one with attributes or other text on its opening or closing line, one that isn't last, a second one, an empty one, and an example with no statement before it. A `:::solution` in any other box is still an error. `ChapterBox` has `solution: true` on an example with the block, and `validateBundle` refuses such a book when it declares a `specVersion` older than 1.5 or none, in the ship profile (the default for bundles). The dev profile reports it as a warning.
- New type export `BoxSolution`.

## Changes in 0.8.0

- **Content format 1.4.** `CONTENT_FORMAT_VERSION` is `1.4`. There is no new syntax, only stricter validation:
  - an `:::image` block is closed by `:::` on the same line or on the next one;
  - LaTeX between `\(` `\)` and `\[` `\]` is checked like LaTeX between dollars;
  - a frontmatter ends only at a line that holds `---` alone, and a frontmatter that holds a `## pN |` heading or a `:::` block is an error, because its closing line was malformed and a later `---` rule closed it;
  - an `.svg` asset must be a plain drawing, with no script and nothing loaded from outside the file.

  A 1.3 book that the reader showed correctly stays valid, with two exceptions: a frontmatter line that starts with `## pN |` or `:::` has to go, and an `.svg` that the SVG check refuses has to be exported again as a plain SVG, even when no chapter uses it. The five books in politost-books pass unchanged.
- **Hostile text takes linear time.** Before, an opening that never closed (an image block, a link label, a run of backticks and 13 other patterns) made a scan run to the end of the text once per opening, so a 1 KB `.ptsb` could hold the reader for minutes. Parsing, validation, rendering and serialization now take time linear in the size of the text, and `tests/linearTime.test.ts` checks each of the 16 patterns on 1 MB of text.
- **SVG check.** `validateBundle`, `packBook`, `readPtsb` and `parsePtsbEntries` refuse an SVG asset that isn't a plain drawing: one that can run script, loads anything from outside the file, or has elements, `href`s or CSS outside the allowed set. The full rules are in the spec under "Immagini". The new exports `svgAssetErrors(path, bytes)` and `validateSvgAssets(assets)` run the same check. It parses with `DOMParser`, which browsers have. In Node, set a jsdom window before the first call, or every SVG is refused with a message that says why:

  ```ts
  import { JSDOM } from 'jsdom';
  (globalThis as { window?: unknown }).window ??= new JSDOM('').window;
  ```

- **`packBook` packs only what the reader reads:** `smartbook.json`, the chapters it lists, `esercizi.md`, `esami.md`, `ide.json`, `grafici.json` and image assets under `assets/`. Any other file, such as a draft, a `README.md` or a `.DS_Store`, throws `File non previsti nel libro: …` with the paths.
- **`safeUnzip` checks each file's CRC-32** and throws `Archivio ZIP corrotto: <path> non corrisponde al suo checksum` for a damaged archive. fflate 0.8.4 no longer throws there. File names are decoded as UTF-8 when the archive's UTF-8 flag is set, as fflate does.
- **Smaller fixes.** Image markers escape `<` and `>`, so an `alt` text can't end the marker early, and a marker that isn't valid JSON stays text instead of throwing. `validateBundle` reports a chapter file named `toString`, `constructor` or `__proto__` as missing instead of throwing a `TypeError`.
- **Dependencies:** dompurify 3.5.2, fflate 0.8.4, markdown-it 15.1.1.

## Changes in 0.7.2

- New option `mathTrusted` on `parseContentBlocks`, `parseInlineSegments`, `renderInlineFragment` and `renderNumberedFormulaHtml`, and a new function `renderFormulaHtml(latex, options)`, which is `renderFormulaLatex` sanitized. With `{ mathTrusted: true }` KaTeX's output for formulas skips DOMPurify. See [Trusted math](#trusted-math) for when to pass it and why it is safe. Without it the output is unchanged: the 3,596 chapter texts, exercises and numbered formulas of the five books in politost-books give the same bytes as 0.7.1.
- New type export `RenderOptions`.
- New script `npm run test:corpus -- <folder>` compares the trusted and sanitized output over a folder of books.

## Changes in 0.7.1

- The full check is about 20% faster: Fisica 1 takes 460 ms instead of 570 ms, Analisi Matematica 2 455 ms instead of 570 ms (Node 24, median of 5). It still renders every formula with KaTeX, as 0.7.0 did, but each distinct formula once per book, and each chapter is parsed and code-blanked once. Errors and warnings are identical to 0.7.0 on the five books in politost-books and on 90 broken formulas.
- New option `latex: false` skips the formula check, for packages verified against a published hash. `validateBundle` and `validateChapter` take it in their options, and `readPtsb(bytes, limits, options)` and `parsePtsbEntries(entries, options)` now take the bundle options and pass them to `validateBundle`. See [Validation options](#validation-options). It is the only fast path: with it, the two books above validate in 21 ms and 13 ms.

## Changes in 0.7.0

- Content format 1.3: definitions, theorems, proofs, examples, typical mistakes and remarks are blocks (`:::definition`, `:::theorem`, `:::proof`, `:::example`, `:::mistake`, `:::remark`) with optional `id`, `title` and, on a theorem, `kind` (`proposition`, `corollary`, `lemma`). The grammar is in the spec under "Blocchi". `CONTENT_FORMAT_VERSION` is `1.3`, so a 0.6.x reader shows its "newer format" notice for a book that declares `specVersion: "1.3"`, and shows the `:::` lines as text.
- `parseContentBlocks` returns a new `ContentBlock` member for them:

  ```ts
  interface BoxBlock {
    type: 'box';
    box: 'definition' | 'theorem' | 'proof' | 'example' | 'mistake' | 'remark';
    kind?: 'proposition' | 'corollary' | 'lemma'; // theorem only
    id?: string; // never on a proof
    title?: InlineSegment[]; // text with inline math
    blocks: ContentBlock[];
    proof?: { title?: InlineSegment[]; blocks: ContentBlock[] }; // a proof right after a theorem
  }
  ```

  Code that switches over `ContentBlock['type']` needs a `box` case. Text without these blocks parses exactly as in 0.6.0: the 51 chapters of the four published books give the same output.
- A `:::formula` inside a box stays a numbered formula of the chapter, in `Chapter.formulas` and in the formula sheet.
- `validateChapter` checks the boxes (opening lines, attributes, ids repeated within a block name, `kind`, empty bodies, nesting, unclosed blocks with their line) and returns them in `boxes`. `validateBundle` reports an id repeated across chapters and warns when a book with boxes declares a `specVersion` older than 1.3. `validateExercises` reports a box inside an exercise.
- New exports: `BOX_NAMES`, `THEOREM_KINDS` and the types `BoxBlock`, `BoxProof`, `BoxName`, `TheoremKind`.
- `parseExercises` counts a bare `:::proof` (or another box name) as an opening line, so a box inside an exercise no longer ends the exercise early.

## Changes in 0.6.0

- Decimal commas in math render without a space. KaTeX reads `,` as punctuation, so `$54,0\,\mathrm{g}$` used to render as "54, 0 g". `renderContent` and `renderFormulaLatex` now rewrite a comma between two digits as `{,}`, except in lists of three or more (`(3,1,-1)`, `(1,2,\pi)`), pairs and intervals that fill a pair of brackets (`(3,4)`, `[0,1)`, `\lbrack 0,2\pi\lbrack`) and indices (`x_{1,2}`, `a_{-1,2}`, `x^2,5`). `{,}` forces a decimal and a space after the comma forces a list. The full rule is in the spec under "Virgola decimale". If KaTeX rejects the rewritten formula, the original is rendered as written.
- `validateBundle` warns about what made the reader fail: a chapter without an `id` slug, a `function` graph without `functions` and `xDomain`, and a `plotly` graph without `data`. These are warnings, so every book that opened before still opens. Missing `sections` stays a warning. The content format stays 1.2, because no book that was valid before becomes invalid.
- An `:::image` block inside an exercise no longer ends the exercise. `parseExercises` used to drop the hint and solution after it, and `validateExercises` reported "blocchi ::: non bilanciati".

## Changes in 0.5.1

- `renderFormulaLatex` sends formulas like `\text{limitante} = \arg\min_i \frac{n_i}{\nu_i}` to KaTeX. Before, any formula that started with `\text{` and ended with `}` was shown as plain prose with those two braces stripped, so the reader printed raw LaTeX. Prose mode now applies only when the whole formula is a single `\text{...}`.

## Changes in 0.5.0

- New: `packBook(files, { createdAt, producer, limits })` writes a plain `.ptsb` from a book folder's files. It runs the same checks as `readPtsb`, so it throws on any book the reader would refuse, including packages over `PTSB_ZIP_LIMITS`. With the same files and `createdAt` the bytes are identical, in any time zone. The reader's `pack-ptsb.ts` and the books repo both call it.

## Changes in 0.4.0

- Breaking: KaTeX goes from 0.17 to 0.19. From 0.18 on, KaTeX renames some of its classes (`base`, `strut`, `tag`, `accent`, `sizing` and others now start with `katex-`), so apps must update their KaTeX stylesheet together with content-core. See [Install](#install). Most classes keep their names, including `katex`, `katex-display` and atom classes like `mord` and `mrel`.
- This also fixes Dependabot alert 3 (prototype pollution in KaTeX settings, fixed in 0.18.2). content-core never sets `trust`, so it was not exploitable here.
- `sanitizeHtml` keeps the SVG `line` elements of `\cancel`, `\bcancel` and `\xcancel`. Before, the strike-through was removed and only the crossed-out term showed.

## Changes in 0.3.2

- `serializeChapter` keeps `$$` in numbered formulas. 0.3.1 wrote `$$v$$` back as `$v$`.
- Chapters and exercise files saved with Windows line endings (CRLF) parse like the others. Before, their formulas were lost.
- Text before `## p1` stays in p1, with a warning. Before, it shifted every paragraph's text by one and dropped the last.
- `{{formula:X.Y}}` can point to a formula in another chapter, as the reader already allowed. Ship mode used to reject it.
- Fenced code and inline code are skipped by the `**` and LaTeX checks, so `x**2` in a Python block is no longer an error.
- A missing image is reported once instead of three times.
- `esercizi.md` and `esami.md` can put `type:` anywhere in the frontmatter.
- `validateBundle` rejects duplicate chapter numbers or files and non-integer numbers. It warns about missing `sections`, links to paragraphs missing in other chapters, and, in exercises, unknown `chapter`, broken refs and invalid LaTeX.
- `parsePtsbEntries` gives a clear error when `smartbook.json` is not an object.

## Changes in 0.3.1

- Inline code inside a link label (`` [`print()`](ref:chapter/1#p2) ``) no longer breaks the link. 0.3.0 showed the raw `[[link:…]]` text.

## Changes in 0.3.0

- Markdown inside paragraphs goes through markdown-it (CommonMark): numbered and nested lists, `*italic*`, quotes, code and rules now render. Math, `[[hover:…]]` and `[[link:…]]` are protected before parsing.
- Breaking: `ContentBlock` is now `heading | p | math | list | quote | code | hr | formula | image`, and `InlineSegment` is a tree (`strong`, `em`, `anchor` and `link` carry `children`). `splitMarkdownBlocks` is gone; `renderInlineFragment(text)` lost its `bold` flag. New: `segmentsToHtml`.
- `validateChapter` / `validateBundle` reject leaked generator markup (`</markdown>`, `</invoke>`, …) in every profile.
- `sanitizeHtml` keeps all MathML that KaTeX emits (`mtext`, `msubsup`, `mathvariant`, …), so screen readers get the right formula.
- `validateExercises` warns about a missing `:::hint` only in `esercizi.md`. Exams are practised without hints.
- `CONTENT_FORMAT_VERSION` is `1.2`. A 0.2.x reader shows a "newer format" notice for books that declare `specVersion: "1.2"`.

## License

MIT. The reader, ptsb-pack and the content-format spec stay AGPL-3.0. content-core is MIT so that apps under other licenses, such as PoliTost Pyxis, can read smartbooks with the same code the reader uses.
