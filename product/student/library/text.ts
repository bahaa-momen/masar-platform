import { fold } from '../../library/shared';

/**
 * Phase 9A — the text of the student's own files, read IN HER BROWSER (Q-69 a): no server and no
 * outside service sees the file. Pure helpers (unit-tested by tests/product/unit-filetext.mjs):
 * which types are read, a small ZIP reader for Word (.docx) and PowerPoint (.pptx), their XML to
 * text, plain text, the limits of the database (supabase/migrations/20261127000100_filetext_9a.sql)
 * and the snippet shown under a search result. The PDF reader (PDF.js) is in extract.ts.
 */

export const TEXT_LIMITS = { pages: 2000, pageChars: 20000, totalChars: 1000000 } as const;

export type Extractor = 'pdf' | 'text' | 'docx' | 'pptx';
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** The reader for a stored content type; null = the text of this kind is not read (images, audio, old Office…). */
export function extractorOf(mime: string): Extractor | null {
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'text/plain' || mime === 'text/markdown' || mime === 'text/csv') return 'text';
  if (mime === DOCX) return 'docx';
  if (mime === PPTX) return 'pptx';
  return null;
}

export interface TextResult { status: 'ok' | 'empty' | 'failed'; extractor: Extractor; pages: string[]; pageCount: number; truncated: boolean }

/** Tidy one page: no control characters, spaces collapsed, at most three blank lines. */
export function tidy(s: string): string {
  return s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
}

/** Applies the database limits to a list of pages (pageCount = pages in the document itself). */
export function bounded(extractor: Extractor, raw: string[], pageCount = raw.length): TextResult {
  const pages: string[] = [];
  let total = 0;
  let truncated = raw.length > TEXT_LIMITS.pages;
  for (const p0 of raw.slice(0, TEXT_LIMITS.pages)) {
    let p = tidy(p0);
    if (p.length > TEXT_LIMITS.pageChars) { p = p.slice(0, TEXT_LIMITS.pageChars); truncated = true; }
    if (total + p.length > TEXT_LIMITS.totalChars) { p = p.slice(0, Math.max(0, TEXT_LIMITS.totalChars - total)); truncated = true; }
    total += p.length;
    pages.push(p);
    if (total >= TEXT_LIMITS.totalChars) { truncated = truncated || pages.length < raw.length; break; }
  }
  const any = pages.some((p) => p.length > 0);
  return { status: any ? 'ok' : 'empty', extractor, pages: any ? pages : [], pageCount: Math.min(100000, Math.max(pageCount, pages.length)), truncated: any && truncated };
}

/** A long text without pages (plain text, Word) cut into parts of at most one page, at line ends where possible. */
export function chunk(text: string, size: number = TEXT_LIMITS.pageChars): string[] {
  const s = tidy(text);
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    let end = Math.min(s.length, i + size);
    if (end < s.length) { const nl = s.lastIndexOf('\n', end); if (nl > i + size / 2) end = nl; }
    out.push(s.slice(i, end));
    i = end;
  }
  return out;
}

/** Plain text, Markdown and CSV: UTF-8 (a byte order mark is dropped; bad bytes become U+FFFD). */
export function plainText(bytes: Uint8Array): TextResult {
  const s = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  const parts = chunk(s);
  return bounded('text', parts, parts.length || 1);
}

// ------------------------------------------------------------------ XML of Word and PowerPoint

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function xmlText(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * The text of one WordprocessingML or DrawingML part: runs of <w:t> / <a:t>, a line per paragraph
 * (<w:p> / <a:p>), tabs and line breaks kept. Everything else (styles, drawings) is ignored.
 */
export function ooxmlText(xml: string, ns: 'w' | 'a'): string {
  const re = new RegExp(`<${ns}:t(?:\\s[^>]*)?>([^<]*)</${ns}:t>|<${ns}:t\\s*/>|</${ns}:p>|<${ns}:(?:tab|br)\\b[^>]*/?>|<${ns}:cr\\b[^>]*/?>`, 'g');
  let out = '';
  for (const m of xml.matchAll(re)) {
    if (m[1] !== undefined) out += xmlText(m[1]);
    else if (m[0].startsWith(`</${ns}:p`)) out += '\n';
    else if (m[0].startsWith(`<${ns}:tab`)) out += '\t';
    else if (!m[0].startsWith(`<${ns}:t`)) out += '\n';
  }
  return out;
}

// ------------------------------------------------------------------ a small ZIP reader

export interface ZipEntry { name: string; method: number; compressed: number; size: number; offset: number }

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** The central directory of a ZIP file (no ZIP64: library files are 50 MB at most). Throws on a damaged file. */
export function zipEntries(b: Uint8Array): ZipEntry[] {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip:eocd');
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const out: ZipEntry[] = [];
  const names = new TextDecoder('utf-8');
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) throw new Error('zip:cd');
    const nameLen = u16(b, p + 28); const extra = u16(b, p + 30); const comment = u16(b, p + 32);
    out.push({ name: names.decode(b.subarray(p + 46, p + 46 + nameLen)), method: u16(b, p + 10), compressed: u32(b, p + 20), size: u32(b, p + 24), offset: u32(b, p + 42) });
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

/** One entry's bytes (stored or deflate), refusing an entry that claims or grows past `max` bytes. */
export async function zipRead(b: Uint8Array, e: ZipEntry, max = 50 * 1024 * 1024): Promise<Uint8Array> {
  if (e.size > max) throw new Error('zip:big');
  const p = e.offset;
  if (p + 30 > b.length || u32(b, p) !== 0x04034b50) throw new Error('zip:local');
  const start = p + 30 + u16(b, p + 26) + u16(b, p + 28);
  const data = b.subarray(start, start + e.compressed);
  if (e.method === 0) return data;
  if (e.method !== 8) throw new Error('zip:method');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel(); throw new Error('zip:big'); }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}

/** Word: the body text (word/document.xml), cut into page-sized parts. */
export async function docxText(bytes: Uint8Array): Promise<TextResult> {
  const entries = zipEntries(bytes);
  const doc = entries.find((e) => e.name === 'word/document.xml');
  if (!doc) throw new Error('docx:body');
  const text = ooxmlText(new TextDecoder('utf-8').decode(await zipRead(bytes, doc)), 'w');
  const parts = chunk(text);
  return bounded('docx', parts, parts.length || 1);
}

/** PowerPoint: one page per slide, in slide order (ppt/slides/slideN.xml). */
export async function pptxText(bytes: Uint8Array): Promise<TextResult> {
  const slides = zipEntries(bytes).map((e) => ({ e, n: /^ppt\/slides\/slide(\d+)\.xml$/.exec(e.name) }))
    .filter((x): x is { e: ZipEntry; n: RegExpExecArray } => x.n !== null).sort((a, b) => Number(a.n[1]) - Number(b.n[1]));
  if (!slides.length) throw new Error('pptx:slides');
  const pages: string[] = [];
  for (const s of slides.slice(0, TEXT_LIMITS.pages)) pages.push(ooxmlText(new TextDecoder('utf-8').decode(await zipRead(bytes, s.e)), 'a'));
  return bounded('pptx', pages, slides.length);
}

// ------------------------------------------------------------------ the snippet under a result

/** The folded text and, for each of its characters, where it starts in the original. */
export function foldWithMap(s: string): { folded: string; at: number[] } {
  let folded = '';
  const at: number[] = [];
  let i = 0;
  for (const ch of s) {
    const f = fold(ch);
    for (let k = 0; k < f.length; k++) at.push(i);
    folded += f;
    i += ch.length;
  }
  at.push(s.length);
  return { folded, at };
}

/** Around the first word found (folded search, like the database): text before, the match, text after. */
export function snippet(body: string, q: string, around = 70): { before: string; match: string; after: string } {
  const words = fold(q).split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
  const { folded, at } = foldWithMap(body);
  const whole = fold(q).replace(/\s+/g, ' ').trim();
  let pos = whole ? folded.indexOf(whole) : -1;
  let len = whole.length;
  if (pos < 0) {
    for (const w of words) { const p = folded.indexOf(w); if (p >= 0 && (pos < 0 || p < pos)) { pos = p; len = w.length; } }
  }
  if (pos < 0) return { before: '', match: '', after: body.slice(0, around * 2).replace(/\s+/g, ' ') };
  const a = at[pos]; const b = at[Math.min(at.length - 1, pos + len)];
  const from = Math.max(0, a - around); const to = Math.min(body.length, b + around);
  const clean = (x: string) => x.replace(/\s+/g, ' ');
  return { before: `${from > 0 ? '…' : ''}${clean(body.slice(from, a))}`, match: clean(body.slice(a, b)), after: `${clean(body.slice(b, to))}${to < body.length ? '…' : ''}` };
}

/** At least one word of 3 letters or more (the database's rule): otherwise the content is not searched. */
export const contentQueryOk = (q: string): boolean => fold(q).split(/\s+/).some((w) => w.length >= 3);

// ------------------------------------------------------------------ which files still need reading

export interface IndexState<F> { readable: F[]; ok: F[]; empty: F[]; failed: F[]; pending: F[] }
/** Her ready files whose kind is read, split by what the database already holds for them. */
export function indexState<F extends { id: string; mimeType: string; status: string }>(files: F[], texts: Array<{ fileId: string; status: string }>): IndexState<F> {
  const by = new Map(texts.map((x) => [x.fileId, x.status]));
  const readable = files.filter((f) => f.status === 'ready' && extractorOf(f.mimeType) !== null);
  return {
    readable,
    ok: readable.filter((f) => by.get(f.id) === 'ok'),
    empty: readable.filter((f) => by.get(f.id) === 'empty'),
    failed: readable.filter((f) => by.get(f.id) === 'failed'),
    pending: readable.filter((f) => !by.has(f.id)),
  };
}
