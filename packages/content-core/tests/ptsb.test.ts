import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { packBook, ptsbKind, readPtsb, readPtsbManifest, safeUnzip, PTSB_ZIP_LIMITS } from '../src/ptsb.ts';

const CONFIG = {
  id: 'demo-book',
  title: 'Demo',
  subject: 'Fisica',
  sections: Object.fromEntries(
    ['smartbook', 'formulario', 'esercizi', 'esami', 'ide', 'grafici', 'risposte'].map((key) => [
      key,
      { enabled: true, label: key },
    ]),
  ),
  chapters: [{ id: 'uno', number: 1, title: 'Uno', file: '01-uno.md', printable: true }],
};

const MANIFEST = {
  formatVersion: 1,
  packageType: 'smartbook',
  encrypted: false,
  access: 'public',
  createdAt: '2026-09-29T00:00:00Z',
  producer: 'test',
};

function pack(files: Record<string, string | Uint8Array>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [name, value] of Object.entries(files)) {
    entries[name] = typeof value === 'string' ? strToU8(value) : value;
  }
  return zipSync(entries);
}

const VALID_FILES = {
  'ptsb.json': JSON.stringify(MANIFEST),
  'smartbook.json': JSON.stringify(CONFIG),
  'chapters/01-uno.md': '## p1 | Primo\n\nTesto con $a$.\n',
};

describe('ptsbKind', () => {
  it('tells plain, encrypted and unknown files apart', () => {
    assert.equal(ptsbKind(pack(VALID_FILES)), 'zip');
    assert.equal(ptsbKind(strToU8('PTSB{"id":"x"}')), 'encrypted');
    assert.equal(ptsbKind(strToU8('hello')), 'unknown');
  });
});

describe('readPtsb', () => {
  it('reads a valid plain package', () => {
    const bundle = readPtsb(pack(VALID_FILES));
    assert.equal(bundle.config.id, 'demo-book');
    assert.equal(bundle.config.access, 'public');
    assert.equal(bundle.manifest?.formatVersion, 1);
    assert.ok(bundle.chapterFiles['01-uno.md'].includes('Primo'));
    assert.deepEqual(bundle.ide, []);
    assert.deepEqual(bundle.warnings, []);
  });

  it('opens a future-format book and returns its compatibility warning', () => {
    const files = {
      ...VALID_FILES,
      'smartbook.json': JSON.stringify({ ...CONFIG, specVersion: '2.0' }),
    };
    const bundle = readPtsb(pack(files));
    assert.equal(bundle.config.id, CONFIG.id);
    assert.ok(bundle.warnings.some((warning) => warning.includes('formato 2.0')));
  });

  it('refuses encrypted packages', () => {
    assert.throws(() => readPtsb(strToU8('PTSB{"id":"x"}')), /piattaforma/);
  });

  it('rejects a package without smartbook.json', () => {
    assert.throws(() => readPtsb(pack({ 'ptsb.json': JSON.stringify(MANIFEST) })), /smartbook.json mancante/);
  });

  it('reports validator errors', () => {
    const files = { ...VALID_FILES, 'chapters/01-uno.md': 'nessun paragrafo' };
    assert.throws(() => readPtsb(pack(files)), /paragrafo/);
  });

  it('with latex: false, opens a book with a bad formula and still rejects a broken one', () => {
    const badFormula = pack({ ...VALID_FILES, 'chapters/01-uno.md': '## p1 | Primo\n\nTesto con $\\foo$.\n' });
    assert.throws(() => readPtsb(badFormula), /LaTeX inline invalido/);
    assert.equal(readPtsb(badFormula, undefined, { latex: false }).config.id, 'demo-book');

    const broken = pack({ ...VALID_FILES, 'chapters/01-uno.md': 'nessun paragrafo' });
    assert.throws(() => readPtsb(broken, undefined, { latex: false }), /paragrafo/);
  });
});

describe('readPtsb config shape', () => {
  it('rejects a smartbook.json that is not an object', () => {
    const bytes = zipSync({ 'smartbook.json': strToU8('null') });
    assert.throws(() => readPtsb(bytes), /atteso un oggetto JSON/);
  });
});

describe('safeUnzip', () => {
  it('rejects mismatched entry counts before extracting unchecked paths', () => {
    const bytes = pack({ '../evil.md': 'x' });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint16(bytes.length - 22 + 10, 0, true);
    assert.throws(() => safeUnzip(bytes, { ...PTSB_ZIP_LIMITS, maxFiles: 0 }), /multidisco/);
  });

  it('rejects a ZIP64 locator instead of following an unchecked directory', () => {
    const bytes = pack({ 'x.md': 'x' });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint32(bytes.length - 22 - 20, 0x07064b50, true);
    assert.throws(() => safeUnzip(bytes), /ZIP64/);
  });

  it('rejects central-directory entries omitted from both counts', () => {
    const bytes = pack({ 'safe.md': 'x', '../evil.md': 'x' });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint16(bytes.length - 22 + 8, 1, true);
    view.setUint16(bytes.length - 22 + 10, 1, true);
    assert.throws(() => safeUnzip(bytes), /numero di file/);
  });

  it('rejects an entry whose bytes do not match its checksum', () => {
    // Incompressible bytes, so the entry is a stored DEFLATE block longer than the 50 bytes the directory declares.
    let seed = 1;
    const data = Uint8Array.from({ length: 100 }, () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24);
    const bytes = zipSync({ 'assets/a.png': [data, { level: 6 }] });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint32(22, 50, true);
    for (let i = bytes.length - 22; i >= 0; i--) {
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 50, true);
    }
    assert.throws(() => safeUnzip(bytes), /corrott/);
    assert.deepEqual(Object.keys(safeUnzip(zipSync({ 'assets/a.png': [data, { level: 6 }] }))), ['assets/a.png']);
  });

  it('matches checksums to names stored with or without the UTF-8 flag', () => {
    const flagged = zipSync({ 'chapters/café.md': strToU8('x') });
    assert.deepEqual(Object.keys(safeUnzip(flagged)), ['chapters/café.md']);
    // Without bit 11 the name bytes are Latin-1, as fflate reads them.
    const plain = flagged.slice();
    const view = new DataView(plain.buffer);
    for (let i = 0; i + 4 <= plain.length; i++) {
      const sig = view.getUint32(i, true);
      if (sig === 0x04034b50) view.setUint16(i + 6, view.getUint16(i + 6, true) & ~0x800, true);
      if (sig === 0x02014b50) view.setUint16(i + 8, view.getUint16(i + 8, true) & ~0x800, true);
    }
    assert.deepEqual(Object.keys(safeUnzip(plain)), ['chapters/cafÃ©.md']);
  });

  it('rejects path traversal', () => {
    assert.throws(() => safeUnzip(pack({ '../evil.md': 'x' })), /Percorso non consentito/);
  });

  it('applies custom limits', () => {
    const limits = { ...PTSB_ZIP_LIMITS, maxFileBytes: 10 };
    assert.throws(() => safeUnzip(pack({ 'a.txt': 'more than ten bytes' }), limits), /troppo grande/);
  });

  it('rejects too many entries', () => {
    const limits = { ...PTSB_ZIP_LIMITS, maxFiles: 1 };
    assert.throws(() => safeUnzip(pack({ 'a.txt': 'a', 'b.txt': 'b' }), limits), /Troppi file/);
  });
});

describe('readPtsbManifest', () => {
  it('returns the manifest, or null for non-zip input', () => {
    assert.equal(readPtsbManifest(pack(VALID_FILES))?.producer, 'test');
    assert.equal(readPtsbManifest(strToU8('PTSB')), null);
  });
});

describe('packBook', () => {
  const files = (extra: Record<string, string> = {}) =>
    Object.fromEntries(
      Object.entries({ ...VALID_FILES, ...extra }).map(([name, value]) => [name, strToU8(value)]),
    );

  it('writes a package that readPtsb opens, with a fresh manifest', () => {
    const { bytes, bundle } = packBook(files(), { createdAt: '2026-10-01T00:00:00Z', producer: 'books' });
    const read = readPtsb(bytes);
    assert.equal(read.config.id, 'demo-book');
    assert.deepEqual(read.manifest, bundle.manifest);
    assert.equal(read.manifest?.producer, 'books');
    assert.equal(read.manifest?.encrypted, false);
  });

  it('gives identical bytes for the same files and createdAt, whatever the key order', () => {
    const a = packBook(files(), { createdAt: '2026-10-01T00:00:00Z' }).bytes;
    const reversed = Object.fromEntries(Object.entries(files()).reverse());
    const b = packBook(reversed, { createdAt: '2026-10-01T00:00:00Z' }).bytes;
    assert.deepEqual(a, b);
  });

  it('refuses a book the reader would refuse', () => {
    assert.throws(() => packBook(files({ 'smartbook.json': '{"id":"Bad Id"}' })), /ID smartbook non valido/);
  });

  it('refuses files the reader does not read, so notes in a book folder are not published', () => {
    for (const path of ['notes/private-draft.txt', '.DS_Store', 'assets/notes.txt', 'chapters/02-bozza.md', 'README.md']) {
      assert.throws(() => packBook(files({ [path]: 'x' })), new RegExp(`File non previsti nel libro: ${path.replace('.', '\\.')}`), path);
    }
  });

  it('packs every file the reader reads', () => {
    const extra = {
      'esercizi.md': '---\ntype: esercizi\n---\n',
      'esami.md': '---\ntype: esami\n---\n',
      'ide.json': '[]',
      'grafici.json': '[]',
      'assets/fig.png': 'png',
    };
    const entries = safeUnzip(packBook(files(extra)).bytes, PTSB_ZIP_LIMITS);
    assert.deepEqual(Object.keys(entries).sort(), ['assets/fig.png', 'chapters/01-uno.md', 'esami.md', 'esercizi.md', 'grafici.json', 'ide.json', 'ptsb.json', 'smartbook.json']);
  });

  it('refuses a package over the limits', () => {
    const limits = { ...PTSB_ZIP_LIMITS, maxFiles: 2 };
    assert.throws(() => packBook(files(), { limits }), /Troppi file/);
  });
});
