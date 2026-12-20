# Pack, encrypt and read a book

This guide checks and packs a book with ptsb-pack, encrypts it for the PoliTost platform and reads it from TypeScript with content-core. Both packages run on your machine with no server and no account. Only decrypting a book needs the platform. Install them first, as the [README](../README.md#install) shows.

## Check and pack a book

From a clone of this repository, with the example book:

```bash
pip install -e packages/ptsb-pack
ptsb-pack validate examples/moto-rettilineo
ptsb-pack pack examples/moto-rettilineo --out moto-rettilineo.ptsb
ptsb-pack inspect moto-rettilineo.ptsb
```

`pack` checks the book's structure, its images and leftover generator markup. It does not check LaTeX, references, boxes or exercises, so a package it writes can still be refused by the reader: run content-core's `validateBundle` on the book before you ship it, or pack it with `packBook`. The [ptsb-pack README](../packages/ptsb-pack/README.md) lists the commands (in Italian).

Without `--access`, the package keeps the `access` that `smartbook.json` declares, or `public` when it declares none.

## Encrypt for the PoliTost platform

Set a secret first, then pack with `--encrypt`:

```bash
export PTSB_MASTER_SECRET="<32 or more random characters>"
ptsb-pack pack examples/moto-rettilineo --out moto-rettilineo-encrypted.ptsb --encrypt
```

| Variable             | Required                   | What it does                                                                                                                                                                             |
| -------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PTSB_MASTER_SECRET` | Only with `pack --encrypt` | Secret that wraps the book key, at least 32 characters. `--master-secret @env:NAME` reads another variable instead, and `pack` stops with an error when that variable is unset or empty. |

An encrypted package has `access` set to `licensed`. content-core detects encrypted packages and refuses to open them, because decrypting needs the platform.

## Read a book from TypeScript

Save this as `read.ts` next to the `.ptsb` file and run it with `npx tsx read.ts`:

```ts
import { readFileSync } from 'node:fs';
import { parseChapterMarkdown, readPtsb } from '@politost/content-core';

const book = readPtsb(readFileSync('moto-rettilineo.ptsb'));
console.log(`${book.config.title}, ${book.config.chapters.length} chapter(s)`);
console.log('warnings:', book.warnings);

const chapter = parseChapterMarkdown(book.chapterFiles['01-velocita.md'], 1);
console.log(chapter.paragraphs.map((p) => p.title));
console.log(chapter.formulas);
```

```text
Moto rettilineo, 1 chapter(s)
warnings: []
[ 'Velocità media', 'Un esempio' ]
[
  {
    id: '1.1',
    chapter: 1,
    number: 1,
    label: 'Velocità media',
    latex: '$$v = \\frac{s}{t}$$'
  }
]
```

A book with `.svg` images needs a `DOMParser`, because content-core checks every SVG before it opens the book. Browsers have one. In Node, install `jsdom` and set its window before the first call, or `readPtsb` and `validateBundle` refuse every SVG:

```ts
import { JSDOM } from 'jsdom';

(globalThis as { window?: unknown }).window ??= new JSDOM('').window;
```

`readPtsb` throws when the book is invalid. Show `book.warnings` to readers, especially when a book declares a newer format version. The other exports (`validateChapter`, `validateBundle`, `renderContent`, `packBook` and more) are listed in the [content-core README](../packages/content-core/README.md#exports).
