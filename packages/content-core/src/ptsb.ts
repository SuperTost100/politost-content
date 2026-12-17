import { unzipSync, zipSync } from 'fflate';
import type { Zippable } from 'fflate';
import { isValidAssetPath } from './assetResolver';
import { validateBundle, type BundleValidateOptions } from './validateChapter';
import type { GraficoConfig, IdeSnippet, SmartbookConfig } from './types/smartbook';

/** Limits applied before and after unzipping, so a hostile archive cannot exhaust memory. */
export interface ZipLimits {
  maxCompressedBytes: number;
  maxFiles: number;
  maxTotalUncompressed: number;
  maxFileBytes: number;
}

export const PTSB_ZIP_LIMITS: ZipLimits = {
  maxCompressedBytes: 50 * 1024 * 1024,
  maxFiles: 200,
  maxTotalUncompressed: 100 * 1024 * 1024,
  maxFileBytes: 5 * 1024 * 1024,
};

/** `ptsb.json` at the root of every package written by ptsb-pack. */
export interface PtsbManifest {
  formatVersion: number;
  packageType: string;
  encrypted: boolean;
  access: 'public' | 'licensed';
  createdAt: string;
  producer?: string;
}

/** A plain `.ptsb` after parsing and validation. Apps add their own fields, such as an import date. */
export interface PtsbBundle {
  manifest: PtsbManifest | null;
  /** Non-fatal validation notices that callers should display to the reader. */
  warnings: string[];
  config: SmartbookConfig;
  chapterFiles: Record<string, string>;
  eserciziRaw: string;
  esamiRaw: string;
  ide: IdeSnippet[];
  grafici: GraficoConfig[];
  assets: Record<string, Uint8Array>;
}

/** `zip` for a plain package, `encrypted` for the `PTSB` container, which needs the PoliTost platform. */
export type PtsbKind = 'zip' | 'encrypted' | 'unknown';

export function ptsbKind(bytes: Uint8Array): PtsbKind {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip';
  if (new TextDecoder().decode(bytes.slice(0, 4)) === 'PTSB') return 'encrypted';
  return 'unknown';
}

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const ID_RE = /^[a-z0-9-]+$/;

function readU32(data: Uint8Array, offset: number): number {
  return (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0;
}

function readU16(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

/** Scan the ZIP central directory without decompressing, to enforce the limits up front. */
let crcTable: Uint32Array | undefined;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Checks the central directory against the limits and returns each entry's CRC-32, by name. */
function scanZipLimits(data: Uint8Array, limits: ZipLimits): Map<string, number> {
  if (data.length < 22) {
    throw new Error('Archivio ZIP non valido');
  }

  let eocdOffset = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (readU32(data, i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Archivio ZIP non valido: fine directory mancante');
  }

  const totalEntries = readU16(data, eocdOffset + 10);
  // fflate reads the per-disk count and follows ZIP64 locators. Reject layouts
  // this preflight does not scan, so extraction cannot bypass these limits.
  if (
    readU16(data, eocdOffset + 4) !== 0 ||
    readU16(data, eocdOffset + 6) !== 0 ||
    readU16(data, eocdOffset + 8) !== totalEntries ||
    totalEntries === 0xffff ||
    (eocdOffset >= 20 && readU32(data, eocdOffset - 20) === 0x07064b50)
  ) {
    throw new Error('Archivio ZIP non supportato: directory multidisco o ZIP64');
  }
  if (totalEntries > limits.maxFiles) {
    throw new Error(`Troppi file nell'archivio (max ${limits.maxFiles})`);
  }

  let offset = readU32(data, eocdOffset + 16);
  const directoryEnd = offset + readU32(data, eocdOffset + 12);
  if (directoryEnd !== eocdOffset) {
    throw new Error('Archivio ZIP corrotto: dimensione directory centrale non valida');
  }
  let totalUncompressed = 0;
  const crcs = new Map<string, number>();

  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > directoryEnd) {
      throw new Error('Archivio ZIP corrotto');
    }
    if (readU32(data, offset) !== CD_SIG) {
      throw new Error('Archivio ZIP corrotto: directory centrale non valida');
    }

    const compression = readU16(data, offset + 10);
    const crc = readU32(data, offset + 16);
    const compressedSize = readU32(data, offset + 20);
    const uncompressedSize = readU32(data, offset + 24);
    const nameLen = readU16(data, offset + 28);
    const extraLen = readU16(data, offset + 30);
    const commentLen = readU16(data, offset + 32);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLen;

    if (nameEnd + extraLen + commentLen > directoryEnd) {
      throw new Error('Archivio ZIP corrotto');
    }

    // As fflate reads names: UTF-8 when bit 11 of the flags is set, otherwise one byte per character (Latin-1).
    const nameBytes = data.subarray(nameStart, nameEnd);
    const name = readU16(data, offset + 8) & 0x800 ? new TextDecoder().decode(nameBytes) : String.fromCharCode(...nameBytes);
    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) {
      throw new Error(`Percorso non consentito nell'archivio: ${name}`);
    }

    const size = compression === 0 ? compressedSize : uncompressedSize;
    if (size > limits.maxFileBytes) {
      throw new Error(`File troppo grande nell'archivio: ${name}`);
    }

    totalUncompressed += size;
    if (totalUncompressed > limits.maxTotalUncompressed) {
      throw new Error('Archivio troppo grande (limite decompressione superato)');
    }

    crcs.set(name, crc);
    offset = nameEnd + extraLen + commentLen;
  }
  if (offset !== directoryEnd) {
    throw new Error('Archivio ZIP corrotto: numero di file non valido');
  }
  return crcs;
}

/** Unzip with size, count and path checks. The sizes in the directory are checked again after extraction. */
export function safeUnzip(data: Uint8Array, limits: ZipLimits = PTSB_ZIP_LIMITS): Record<string, Uint8Array> {
  if (data.length > limits.maxCompressedBytes) {
    throw new Error(`File troppo grande (max ${limits.maxCompressedBytes / (1024 * 1024)} MB)`);
  }

  const crcs = scanZipLimits(data, limits);

  const entries = unzipSync(data) as Record<string, Uint8Array>;

  let total = 0;
  for (const [path, content] of Object.entries(entries)) {
    if (content.length > limits.maxFileBytes) {
      throw new Error(`File troppo grande dopo estrazione: ${path}`);
    }
    total += content.length;
    // fflate does not check CRCs, so a truncated or damaged entry would otherwise come back as valid bytes.
    if (crcs.get(path) !== crc32(content)) {
      throw new Error(`Archivio ZIP corrotto: ${path} non corrisponde al suo checksum`);
    }
  }
  if (total > limits.maxTotalUncompressed) {
    throw new Error('Archivio troppo grande (limite decompressione superato)');
  }

  return entries;
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function parseJson<T>(bytes: Uint8Array, name: string): T {
  try {
    return JSON.parse(decodeText(bytes)) as T;
  } catch (e) {
    throw new Error(`${name}: JSON non valido — ${(e as Error).message}`, { cause: e });
  }
}

/**
 * Parse and validate the entries of a plain package: the unzipped `.ptsb`, or the decrypted
 * payload of an encrypted one. Throws with the validator's error list when the bundle is invalid.
 * `options` goes to validateBundle: `{ latex: false }` skips the formula check, as described there.
 */
export function parsePtsbEntries(entries: Record<string, Uint8Array>, options?: BundleValidateOptions): PtsbBundle {
  if (!entries['smartbook.json']) {
    throw new Error('smartbook.json mancante nel pacchetto');
  }
  const config = parseJson<SmartbookConfig>(entries['smartbook.json'], 'smartbook.json');
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('smartbook.json: atteso un oggetto JSON');
  }
  if (typeof config.id !== 'string' || !ID_RE.test(config.id)) {
    throw new Error(`ID smartbook non valido: ${config.id}`);
  }

  const chapterFiles: Record<string, string> = {};
  const assets: Record<string, Uint8Array> = {};
  for (const [path, data] of Object.entries(entries)) {
    if (path.startsWith('chapters/') && path.endsWith('.md')) {
      chapterFiles[path.slice('chapters/'.length)] = decodeText(data);
    } else if (path.startsWith('assets/') && !path.endsWith('/') && isValidAssetPath(path)) {
      assets[path] = data;
    }
  }

  const text = (name: string) => (entries[name] ? decodeText(entries[name]) : '');
  const eserciziRaw = text('esercizi.md');
  const esamiRaw = text('esami.md');
  const ideRaw = text('ide.json');
  const graficiRaw = text('grafici.json');

  const validation = validateBundle(config, chapterFiles, assets, { eserciziRaw, esamiRaw, ideRaw, graficiRaw }, options);
  if (!validation.valid) {
    throw new Error(validation.errors.join('\n'));
  }

  return {
    manifest: entries['ptsb.json'] ? parseJson<PtsbManifest>(entries['ptsb.json'], 'ptsb.json') : null,
    warnings: validation.warnings,
    config: { ...config, access: config.access ?? 'public' },
    chapterFiles,
    eserciziRaw,
    esamiRaw,
    ide: ideRaw ? (JSON.parse(ideRaw) as IdeSnippet[]) : [],
    grafici: graficiRaw ? (JSON.parse(graficiRaw) as GraficoConfig[]) : [],
    assets,
  };
}

/** Read a plain `.ptsb`. Encrypted packages throw: opening them needs the PoliTost platform. `options` as in parsePtsbEntries. */
export function readPtsb(
  bytes: Uint8Array,
  limits: ZipLimits = PTSB_ZIP_LIMITS,
  options?: BundleValidateOptions,
): PtsbBundle {
  const kind = ptsbKind(bytes);
  if (kind === 'encrypted') {
    throw new Error('Libro protetto: richiede la piattaforma PoliTost.');
  }
  if (kind === 'unknown') {
    throw new Error('Formato file non riconosciuto. Usa un file .ptsb valido.');
  }
  return parsePtsbEntries(safeUnzip(bytes, limits), options);
}

/** `ptsb.json` of a plain package, or null when it is missing, unreadable or over the limits. */
export function readPtsbManifest(bytes: Uint8Array, limits: ZipLimits = PTSB_ZIP_LIMITS): PtsbManifest | null {
  try {
    if (ptsbKind(bytes) !== 'zip') return null;
    const entries = safeUnzip(bytes, limits);
    return entries['ptsb.json'] ? parseJson<PtsbManifest>(entries['ptsb.json'], 'ptsb.json') : null;
  } catch {
    return null;
  }
}

export interface PackBookOptions {
  /** `createdAt` in `ptsb.json`. Pass a fixed value, such as the last commit date, for byte-identical packages. */
  createdAt?: string;
  /** `producer` in `ptsb.json`. */
  producer?: string;
  limits?: ZipLimits;
}

export interface PackedBook {
  bytes: Uint8Array;
  /** The packed book as the reader will parse it, including its validation warnings. */
  bundle: PtsbBundle;
}

/** The files of a book besides smartbook.json, its chapters and its assets, as parsePtsbEntries reads them. */
const OPTIONAL_BOOK_FILES = new Set(['esercizi.md', 'esami.md', 'ide.json', 'grafici.json']);

/**
 * Paths in `files` that the reader never reads, such as notes or editor files left in a book folder.
 * `ptsb.json` is allowed because packBook replaces it.
 */
function unreadPaths(files: Record<string, Uint8Array>, config: SmartbookConfig): string[] {
  const chapters = new Set(config.chapters.map((ch) => `chapters/${ch.file}`));
  return Object.keys(files)
    .filter(
      (path) =>
        path !== 'smartbook.json' &&
        path !== 'ptsb.json' &&
        !OPTIONAL_BOOK_FILES.has(path) &&
        !chapters.has(path) &&
        !isValidAssetPath(path),
    )
    .sort();
}

// ZIP stores local time, and fflate reads it with local getters. A date built from local
// components therefore gives the same bytes in every time zone.
const ZIP_MTIME = new Date(1980, 0, 1, 0, 0, 0);

/**
 * Pack a book folder into a plain `.ptsb`. `files` maps paths relative to the book folder
 * (`smartbook.json`, `chapters/01-x.md`, `assets/fig.png`) to their bytes. A `ptsb.json` in
 * `files` is replaced. Throws when the reader would refuse the result (invalid bundle, or a
 * package over `limits`) and when `files` holds a path the reader never reads, so notes left in a
 * book folder are not published. With the same files and `createdAt`, the bytes are identical.
 */
export function packBook(files: Record<string, Uint8Array>, options: PackBookOptions = {}): PackedBook {
  const limits = options.limits ?? PTSB_ZIP_LIMITS;
  const bundle = parsePtsbEntries(files);
  const unread = unreadPaths(files, bundle.config);
  if (unread.length) {
    throw new Error(`File non previsti nel libro: ${unread.join(', ')}. Il pacchetto contiene solo i file che il lettore legge.`);
  }
  const manifest: PtsbManifest = {
    formatVersion: 1,
    packageType: 'smartbook',
    encrypted: false,
    access: bundle.config.access ?? 'public',
    createdAt: options.createdAt ?? new Date().toISOString(),
    producer: options.producer ?? '@politost/content-core',
  };

  const entries: Zippable = {
    'ptsb.json': [new TextEncoder().encode(JSON.stringify(manifest, null, 2)), { mtime: ZIP_MTIME }],
  };
  for (const path of Object.keys(files).sort()) {
    if (path === 'ptsb.json') continue;
    entries[path] = [files[path], { mtime: ZIP_MTIME }];
  }

  const bytes = zipSync(entries);
  safeUnzip(bytes, limits);
  return { bytes, bundle: { ...bundle, manifest } };
}
