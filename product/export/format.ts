/**
 * Phase 11C — pure pieces of "export my data" (no browser or network objects beyond Blob and
 * TextEncoder; unit-tested in tests/product/unit-export.mjs):
 *  * CSV that a spreadsheet opens correctly in Arabic (UTF-8 with a byte-order mark, CRLF lines);
 *  * a ZIP writer (stored, no compression — the files are mostly PDFs, images and video, already
 *    compressed) that keeps file Blobs as they are instead of copying them into memory;
 *  * splitting the library files into parts of at most 300 MB (Q-93 a).
 */
export type Row = Record<string, unknown>;

export const PART_LIMIT = 300 * 1024 * 1024; // Q-93 a

// ------------------------------------------------------------------ CSV
/** One cell. Objects and lists become JSON text; a text that a spreadsheet would run as a formula is neutralised. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s: string;
  if (typeof v === 'object') s = JSON.stringify(v);
  else if (typeof v === 'string') s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  else s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Columns in first-seen order across all rows (rows of one table share them; this also covers gaps). */
export function csvColumns(rows: readonly Row[]): string[] {
  const seen = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) seen.add(k);
  return [...seen];
}

export function toCsv(rows: readonly Row[], columns: readonly string[] = csvColumns(rows)): string {
  const lines = [columns.map(csvCell).join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c])).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

// ------------------------------------------------------------------ names inside the archive
/** A safe single path segment: no separators, control characters or trailing dots; never empty. */
export function safeName(name: string, fallback = 'file'): string {
  const s = name.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/^\.+/, '_').replace(/[. ]+$/, '').trim();
  return (s || fallback).slice(0, 150);
}

/** Makes paths unique inside one archive: "a.pdf", "a (2).pdf", … (case-insensitive, like Windows and macOS). */
export function uniquePaths(paths: readonly string[]): string[] {
  const used = new Set<string>();
  return paths.map((p) => {
    let out = p;
    for (let n = 2; used.has(out.toLowerCase()); n += 1) {
      const dot = p.lastIndexOf('.');
      const slash = p.lastIndexOf('/');
      out = dot > slash + 1 ? `${p.slice(0, dot)} (${n})${p.slice(dot)}` : `${p} (${n})`;
    }
    used.add(out.toLowerCase());
    return out;
  });
}

export interface LibFolder { id: string; parentId: string | null; name: string }
export interface LibFile { id: string; folderId: string | null; name: string; size: number; storagePath: string }

/** "Folder/Sub folder/name.pdf" for each file (a broken or looping folder chain ends at the top). */
export function filePaths(files: readonly LibFile[], folders: readonly LibFolder[]): string[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const dirOf = (id: string | null): string[] => {
    const parts: string[] = [];
    const seen = new Set<string>();
    for (let cur = id; cur && byId.has(cur) && !seen.has(cur); cur = byId.get(cur)!.parentId) {
      seen.add(cur);
      parts.unshift(safeName(byId.get(cur)!.name, 'folder'));
    }
    return parts;
  };
  return uniquePaths(files.map((f) => [...dirOf(f.folderId), safeName(f.name)].join('/')));
}

/** Parts of at most `limit` bytes, in order; a file larger than the limit gets a part of its own. */
export function splitParts<T extends { size: number }>(items: readonly T[], limit = PART_LIMIT): T[][] {
  const parts: T[][] = [];
  let cur: T[] = [];
  let sum = 0;
  for (const it of items) {
    if (cur.length && sum + it.size > limit) { parts.push(cur); cur = []; sum = 0; }
    cur.push(it);
    sum += it.size;
  }
  if (cur.length) parts.push(cur);
  return parts;
}

// ------------------------------------------------------------------ ZIP (stored)
let table: Uint32Array | null = null;
function crcTable(): Uint32Array {
  if (table) return table;
  table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}
/** CRC-32 that can be fed in chunks: start with `crc32(bytes)`, continue with `crc32(more, previous)`. */
export function crc32(bytes: Uint8Array, previous = 0): number {
  const t = crcTable();
  let c = (previous ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i += 1) c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function blobCrc(blob: Blob): Promise<number> {
  let crc = 0;
  const STEP = 4 * 1024 * 1024;
  for (let at = 0; at < blob.size; at += STEP) crc = crc32(new Uint8Array(await blob.slice(at, at + STEP).arrayBuffer()), crc);
  return crc;
}

export interface ZipEntry { path: string; data: Blob | string; date?: Date }

const dosTime = (d: Date) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d: Date) => (((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;

/**
 * A ZIP archive of the entries, stored as they are. Names are UTF-8 (flag 11), so Arabic file names
 * survive. Limits of the plain format (no ZIP64): each file and the whole archive under 4 GB and at
 * most 65,535 entries — the caller keeps archives to 300 MB.
 */
export async function makeZip(entries: readonly ZipEntry[], now = new Date()): Promise<Blob> {
  if (entries.length > 65535) throw new Error('zip:too_many');
  const enc = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const blob = typeof e.data === 'string' ? new Blob([enc.encode(e.data)]) : e.data;
    const name = enc.encode(e.path);
    const crc = await blobCrc(blob);
    const d = e.date ?? now;
    if (blob.size > 0xfffffffe || offset > 0xfffffffe) throw new Error('zip:too_big');
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
    local.setUint16(10, dosTime(d), true); local.setUint16(12, dosDate(d), true); local.setUint32(14, crc, true);
    local.setUint32(18, blob.size, true); local.setUint32(22, blob.size, true); local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, blob);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true);
    cen.setUint16(12, dosTime(d), true); cen.setUint16(14, dosDate(d), true); cen.setUint32(16, crc, true);
    cen.setUint32(20, blob.size, true); cen.setUint32(24, blob.size, true); cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + blob.size;
  }
  const centralSize = central.reduce((s, b) => s + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type: 'application/zip' });
}

/** "2026-11-16" in the browser's own time zone, for file names. */
export const dayStamp = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
