<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/ptsb-lockup-dark.svg">
    <img alt="PoliTost Smartbook" src="docs/logo/ptsb-lockup-light.svg" height="56">
  </picture>
</p>

<p align="center">
  Smartbooks are interactive textbooks in Markdown, with numbered formulas and exercises.<br>
  Write one to the spec, read it with content-core, and pack it into a .ptsb file with ptsb-pack.
</p>

<p align="center">
  <a href="https://github.com/SuperTost100/politost-content/releases/latest"><img alt="content-core release" src="https://img.shields.io/github/v/release/SuperTost100/politost-content?filter=content-core%20v*&display_name=release&label=release&color=0f6e66"></a>
  <a href="https://github.com/SuperTost100/politost-content/tags"><img alt="ptsb-pack tag" src="https://img.shields.io/github/v/tag/SuperTost100/politost-content?filter=ptsb-pack-v*&label=tag&color=0f6e66"></a>
  <a href="https://github.com/SuperTost100/politost-content/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/SuperTost100/politost-content/ci.yml?branch=main&label=checks"></a>
  <a href="#license"><img alt="MIT and AGPL-3.0 licenses" src="https://img.shields.io/badge/license-MIT%20%2B%20AGPL--3.0-0f6e66"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

```bash
ptsb-pack pack examples/moto-rettilineo --out moto-rettilineo.ptsb
ptsb-pack inspect moto-rettilineo.ptsb
```

```text
Creato moto-rettilineo.ptsb
{
  "type": "plain_zip",
  "encrypted": false,
  "access": "public",
  "id": "moto-rettilineo",
  "title": "Moto rettilineo",
  "authors": [
    "Ada Rossi"
  ],
  "version": "1.0.0",
  "specVersion": "1.2",
  "formatVersion": 1,
  "files": [
    "ptsb.json",
    "smartbook.json",
    "chapters/01-velocita.md"
  ]
}
```

## What's here

| Package                                           | What it is                                                                                                              |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [`spec/`](spec)                                   | The content format specification, in Italian like the books. The version is in [`spec/VERSION`](spec/VERSION), now 1.4. |
| [`packages/content-core/`](packages/content-core) | `@politost/content-core`: TypeScript parser, renderer, validators and `.ptsb` reader and writer.                        |
| [`packages/ptsb-pack/`](packages/ptsb-pack)       | `ptsb-pack`: Python CLI that validates a book folder, packs it into a `.ptsb` file, encrypts it and inspects it.        |

The [example book](examples/moto-rettilineo) has one chapter and passes both validators. The [Smartbook reader](https://github.com/SuperTost100/politost-smartbook) and [Pyxis](https://github.com/SuperTost100/politost-pyxis) open `.ptsb` files, and [Smart Builder](https://github.com/SuperTost100/politost-smartbook-builder) writes them.

## Install

content-core is not on npm. Each release has a tarball attached, which you pin by URL:

```bash
npm install https://github.com/SuperTost100/politost-content/releases/download/content-core-v0.7.2/politost-content-core-0.7.2.tgz
```

The package ships TypeScript source, so use it with a bundler or `tsx`. Add `katex@^0.19.0` to your own dependencies and import its stylesheet, or formulas render wrongly. The [package README](packages/content-core/README.md) has the details.

ptsb-pack needs Python 3.11 or newer. Install it from a tag:

```bash
pip install "git+https://github.com/SuperTost100/politost-content.git@ptsb-pack-v1.2.0#subdirectory=packages/ptsb-pack"
```

## Usage

Clone the repository to try both packages on the example book:

```bash
git clone https://github.com/SuperTost100/politost-content.git
cd politost-content
pip install -e packages/ptsb-pack
ptsb-pack validate examples/moto-rettilineo
```

Then pack it as in the example at the top, or with `pack --encrypt` for the PoliTost platform. `pack` checks the book's structure, its images and leftover generator markup, but not its LaTeX, references, boxes or exercises, so run content-core's `validateBundle` on a book before you ship it, or pack it with `packBook`. From TypeScript, `readPtsb` reads the same file and throws when the book is invalid:

```ts
import { readFileSync } from 'node:fs';
import { readPtsb } from '@politost/content-core';

const book = readPtsb(readFileSync('moto-rettilineo.ptsb'));
console.log(book.config.title, book.config.chapters.length, book.warnings);
```

```text
Moto rettilineo 1 []
```

The [usage guide](docs/usage.md) covers encryption and its secret, the warnings to show readers and a longer TypeScript example.

## What a smartbook looks like

A book is a folder with `smartbook.json` (title, chapters, format version) and Markdown chapters in `chapters/`. Exercises (`esercizi.md`), past exam questions (`esami.md`), a Python lab (`ide.json`), graphs (`grafici.json`) and images (`assets/`) are optional.

A chapter is Markdown with a few `:::` blocks. This is the first paragraph of the [example chapter](examples/moto-rettilineo/chapters/01-velocita.md):

```markdown
## p1 | Velocità media

La velocità media è lo spazio percorso diviso il tempo:

:::formula{id="1.1" label="Velocità media"}
$$v = \frac{s}{t}$$
:::

Come nella {{formula:1.1}}, a parità di spazio un tempo più breve dà una velocità più alta.
```

Definitions, theorems, proofs, examples, typical mistakes and remarks are blocks too (`:::theorem{id="1.2" title="di Weierstrass"}` … `:::`), which the reader draws as boxes. The [full spec](spec/content-format.md) covers every block, the validation rules and the `.ptsb` package.

## Development

You need Node.js 22 and Python 3.11 or newer. CI uses Node 22 and Python 3.13. The two packages are tested separately, from the repository root:

```bash
(cd packages/content-core && npm ci && npm test && npm run typecheck)
(cd packages/ptsb-pack && pip install -e . pytest && pytest tests/ -q)
```

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to change the format and how to release.

## Documentation

| Read this                                       | To learn                                                  |
| ----------------------------------------------- | --------------------------------------------------------- |
| [Format specification](spec/content-format.md)  | Every block, the validation rules and the `.ptsb` package |
| [Usage guide](docs/usage.md)                    | Packing, encrypting and reading a book, with real output  |
| [content-core](packages/content-core/README.md) | Exports, the KaTeX version rule and the release notes     |
| [ptsb-pack](packages/ptsb-pack/README.md)       | The CLI commands (in Italian)                             |
| [Contributing](CONTRIBUTING.md)                 | Changing the format, running the tests and releasing      |
| [Maintainer notes](docs/maintainers.md)         | Which apps use each package, and the history of the repo  |

## License

Each part carries its own license. The spec and ptsb-pack are [AGPL-3.0](spec/LICENSE). content-core is [MIT](packages/content-core/LICENSE), so other apps can embed the parser. Books written in the format belong to their authors.
