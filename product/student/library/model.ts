import type { LibFile, LibFolder } from '../courses/api';

/**
 * Phase 6A — the library's pure rules (plan docs/phase6-plan.md; Q-35 … Q-40 a). No React, no
 * network: unit-tested in tests/product/unit-library.mjs. The database enforces the same limits.
 */

/** Q-35 (a) = D-06: 50 MB per file, 2 GB per student (same numbers as the migration). */
export const MAX_FILE_BYTES = 52428800;
export const QUOTA_BYTES = 2147483648;
export const MAX_DEPTH = 8;
export const NAME_MAX = { file: 200, folder: 120 } as const;
/** An upload left unfinished (tab closed…) for this long is cleaned up on the next visit. */
export const STALE_UPLOAD_MS = 60 * 60 * 1000;

export type FileKind = 'pdf' | 'image' | 'doc' | 'slides' | 'sheet' | 'text' | 'audio' | 'video';

/**
 * Q-38 (a): the approved academic types, by extension → the content type stored (the browser's own
 * guess is not trusted: it is often empty for .md or .heic). Anything else is refused.
 */
const TYPES: Record<string, { mime: string; kind: FileKind }> = {
  pdf: { mime: 'application/pdf', kind: 'pdf' },
  jpg: { mime: 'image/jpeg', kind: 'image' }, jpeg: { mime: 'image/jpeg', kind: 'image' }, png: { mime: 'image/png', kind: 'image' },
  webp: { mime: 'image/webp', kind: 'image' }, gif: { mime: 'image/gif', kind: 'image' }, heic: { mime: 'image/heic', kind: 'image' }, heif: { mime: 'image/heif', kind: 'image' },
  doc: { mime: 'application/msword', kind: 'doc' }, docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'doc' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', kind: 'doc' }, rtf: { mime: 'application/rtf', kind: 'doc' },
  ppt: { mime: 'application/vnd.ms-powerpoint', kind: 'slides' }, pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'slides' },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', kind: 'slides' },
  xls: { mime: 'application/vnd.ms-excel', kind: 'sheet' }, xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'sheet' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', kind: 'sheet' },
  txt: { mime: 'text/plain', kind: 'text' }, md: { mime: 'text/markdown', kind: 'text' }, csv: { mime: 'text/csv', kind: 'text' },
  mp3: { mime: 'audio/mpeg', kind: 'audio' }, m4a: { mime: 'audio/mp4', kind: 'audio' }, wav: { mime: 'audio/wav', kind: 'audio' },
  ogg: { mime: 'audio/ogg', kind: 'audio' }, oga: { mime: 'audio/ogg', kind: 'audio' }, weba: { mime: 'audio/webm', kind: 'audio' }, aac: { mime: 'audio/aac', kind: 'audio' },
  mp4: { mime: 'video/mp4', kind: 'video' }, m4v: { mime: 'video/mp4', kind: 'video' }, webm: { mime: 'video/webm', kind: 'video' }, mov: { mime: 'video/quicktime', kind: 'video' },
};
/** For the file picker's accept attribute. */
export const ACCEPT = Object.keys(TYPES).map((e) => `.${e}`).join(',');

export const extOf = (name: string): string => { const m = /\.([a-z0-9]{1,8})$/i.exec(name.trim()); return m ? m[1].toLowerCase() : ''; };
export const typeOf = (name: string): { mime: string; kind: FileKind } | null => TYPES[extOf(name)] ?? null;
const KIND_BY_MIME = new Map(Object.values(TYPES).map((v) => [v.mime, v.kind]));
export const kindOf = (mime: string): FileKind => KIND_BY_MIME.get(mime) ?? 'doc';

/**
 * Q-40 (a): what opens inside the site. Office files are downloaded (showing them would mean
 * sending the file to an outside viewer).
 */
export type PreviewKind = 'pdf' | 'image' | 'audio' | 'video' | 'text' | null;
export function previewOf(mime: string): PreviewKind {
  const k = kindOf(mime);
  if (k === 'pdf' || k === 'audio' || k === 'video' || k === 'text') return k;
  // HEIC/HEIF do not display in most browsers
  if (k === 'image') return mime === 'image/heic' || mime === 'image/heif' ? null : 'image';
  return null;
}

// ------------------------------------------------------------------ names

/** Error key under product.student.library.v, or undefined. Same rules as the database. */
export function nameError(name: string, what: 'file' | 'folder'): string | undefined {
  const v = name.trim();
  if (!v) return 'required';
  if (v.length > NAME_MAX[what]) return 'tooLong';
  // eslint-disable-next-line no-control-regex
  if (/[/\\\u0000-\u001f]/.test(v)) return 'chars';
  return undefined;
}
/** A file name keeps its extension when renamed (so its type stays right). */
export function renameKeepingExt(oldName: string, input: string): string {
  const v = input.trim();
  const ext = extOf(oldName);
  if (!ext || extOf(v) === ext) return v;
  return `${v}.${ext}`;
}
/** "x.pdf" → "x (2).pdf" … the first name not taken (case-insensitive), within the length limit. */
export function uniqueName(name: string, taken: Iterable<string>, max: number = NAME_MAX.file): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const full = name.trim();
  const ext = extOf(full);
  const base = (ext ? full.slice(0, -(ext.length + 1)) : full).slice(0, max - (ext ? ext.length + 1 : 0));
  const clean = ext ? `${base}.${ext}` : base;
  if (!used.has(clean.toLowerCase())) return clean;
  for (let i = 2; i < 10000; i += 1) {
    const tail = ` (${i})${ext ? `.${ext}` : ''}`;
    const next = `${base.slice(0, max - tail.length)}${tail}`;
    if (!used.has(next.toLowerCase())) return next;
  }
  return clean;
}

// ------------------------------------------------------------------ folders as a tree

export const childFolders = (folders: LibFolder[], parentId: string | null): LibFolder[] =>
  folders.filter((f) => f.parentId === parentId).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
export const filesIn = (files: LibFile[], folderId: string | null): LibFile[] =>
  files.filter((f) => f.folderId === folderId).sort((a, b) => a.name.localeCompare(b.name, 'ar'));

/** The folder and its parents, from the top down (for the breadcrumb). Stops on a loop or a gap. */
export function pathOf(folders: LibFolder[], id: string | null): LibFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out: LibFolder[] = [];
  let cur = id ? byId.get(id) : undefined;
  while (cur && out.length <= MAX_DEPTH + 2 && !out.includes(cur)) { out.unshift(cur); cur = cur.parentId ? byId.get(cur.parentId) : undefined; }
  return out;
}
/** The folder's own id and all its sub-folders' ids. */
export function subtreeOf(folders: LibFolder[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}
/** Levels below and including the folder (1 for a folder with no sub-folders). */
export function heightOf(folders: LibFolder[], id: string): number {
  const kids = folders.filter((f) => f.parentId === id);
  return 1 + kids.reduce((m, k) => Math.max(m, heightOf(folders, k.id)), 0);
}
export const depthOf = (folders: LibFolder[], id: string | null): number => pathOf(folders, id).length;

/** Every file under a folder (sub-folders included). */
export function filesUnder(files: LibFile[], folders: LibFolder[], id: string): LibFile[] {
  const ids = subtreeOf(folders, id);
  return files.filter((f) => f.folderId !== null && ids.has(f.folderId));
}

/** Can a new folder be made inside `parentId`? (8 levels at most) */
export const canAddFolder = (folders: LibFolder[], parentId: string | null): boolean => depthOf(folders, parentId) + 1 <= MAX_DEPTH;

/** Where a folder may move: not inside itself or its sub-folders, not past 8 levels, not where it is. */
export function moveTargets(folders: LibFolder[], id: string): Array<string | null> {
  const self = folders.find((f) => f.id === id);
  if (!self) return [];
  const inside = subtreeOf(folders, id);
  const h = heightOf(folders, id);
  const out: Array<string | null> = [];
  if (self.parentId !== null) out.push(null);
  for (const f of folders) {
    if (inside.has(f.id) || f.id === self.parentId) continue;
    if (depthOf(folders, f.id) + h <= MAX_DEPTH) out.push(f.id);
  }
  return out;
}

/** Folders listed as an indented tree (for the "move to" choice). */
export function treeOrder(folders: LibFolder[]): Array<{ folder: LibFolder; level: number }> {
  const out: Array<{ folder: LibFolder; level: number }> = [];
  const walk = (parent: string | null, level: number) => {
    for (const f of childFolders(folders, parent)) { out.push({ folder: f, level }); if (level < MAX_DEPTH) walk(f.id, level + 1); }
  };
  walk(null, 1);
  return out;
}

// ------------------------------------------------------------------ space and uploads

export const usedBytes = (files: LibFile[]): number => files.reduce((s, f) => s + f.sizeBytes, 0);

export type UploadCheck = { name: string; mime: string; size: number } | { error: 'type' | 'size' | 'quota' | 'empty' };
/**
 * Q-35 / Q-38: what can be uploaded into a folder before anything is sent — the type, 50 MB per
 * file, the 2 GB left (counting the files picked before it in the same batch), and the name made
 * unique in that folder.
 */
export function planUploads(picked: Array<{ name: string; size: number }>, existingNames: string[], used: number): UploadCheck[] {
  const taken = [...existingNames];
  let room = QUOTA_BYTES - used;
  return picked.map((p) => {
    const t = typeOf(p.name);
    if (!t) return { error: 'type' as const };
    if (p.size > MAX_FILE_BYTES) return { error: 'size' as const };
    if (p.size > room) return { error: 'quota' as const };
    const name = uniqueName(p.name.replace(/[/\\\u0000-\u001f]/g, '_'), taken);
    if (!name) return { error: 'empty' as const };
    taken.push(name);
    room -= p.size;
    return { name, mime: t.mime, size: p.size };
  });
}

/** Uploads left unfinished long ago (to clean up: the object, if any, then the row). */
export const staleUploads = (files: LibFile[], now: Date): LibFile[] =>
  files.filter((f) => f.status === 'uploading' && now.getTime() - new Date(f.createdAt).getTime() > STALE_UPLOAD_MS);

/** Bytes as "820 KB", "12.5 MB", "1.2 GB" in the student's numerals. */
export function formatBytes(n: number, locale: string): string {
  const unit = n >= 1024 ** 3 ? 'gigabyte' : n >= 1024 ** 2 ? 'megabyte' : n >= 1024 ? 'kilobyte' : 'byte';
  const v = unit === 'gigabyte' ? n / 1024 ** 3 : unit === 'megabyte' ? n / 1024 ** 2 : unit === 'kilobyte' ? n / 1024 : n;
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: v < 10 && unit !== 'byte' ? 1 : 0 }).format(v);
}
