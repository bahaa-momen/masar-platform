import type { AcademicData, FileLink, LibFile, LibFolder, LinkKind } from '../courses/api';

/**
 * Phase 6A — the library's pure rules (plan docs/phase6-plan.md; Q-35 … Q-40 a). No React, no
 * network: unit-tested in tests/product/unit-library.mjs. The database enforces the same limits.
 */

/** Q-35 (a) = D-06: 50 MB per file; 2 GB per student by default — since 6B (Q-41) the owner sets the limit (data.storageQuota). */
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
export function planUploads(picked: Array<{ name: string; size: number }>, existingNames: string[], used: number, quota: number = QUOTA_BYTES): UploadCheck[] {
  const taken = [...existingNames];
  let room = quota - used;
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

// ------------------------------------------------------------------ Phase 6B: tags, search, links

export const TAG_MAX = 30;
export const TAGS_PER_FILE = 10;
/** Suggested tags (§20: Exam, Assignment, Revision, Summary) — keys under product.student.library.tagSuggest. */
export const TAG_SUGGESTIONS = ['exam', 'assignment', 'revision', 'summary'] as const;

/** Error key under product.student.library.v for a new tag, or undefined. Same rules as the database. */
export function tagError(tag: string, existing: string[]): string | undefined {
  const v = tag.trim();
  if (!v) return 'required';
  if (v.length > TAG_MAX) return 'tagLong';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(v)) return 'chars';
  if (existing.some((x) => x.toLowerCase() === v.toLowerCase())) return 'tagTwice';
  if (existing.length >= TAGS_PER_FILE) return 'tagMany';
  return undefined;
}
/** Every tag the student uses, most used first. */
export function allTags(files: LibFile[]): string[] {
  const n = new Map<string, number>();
  for (const f of files) for (const t of f.tags) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ar')).map(([t]) => t);
}

/** Which course a link belongs to (direct, or through its lecture, task or exam). */
export function courseOfLink(l: FileLink, data: Pick<AcademicData, 'lectures' | 'tasks' | 'exams'>): string | null {
  if (l.kind === 'course') return l.targetId;
  if (l.kind === 'lecture') return data.lectures.find((x) => x.id === l.targetId)?.courseId ?? null;
  if (l.kind === 'task') return data.tasks.find((x) => x.id === l.targetId)?.courseId ?? null;
  return data.exams.find((x) => x.id === l.targetId)?.courseId ?? null;
}
export const linksOf = (links: FileLink[], fileId: string): FileLink[] => links.filter((l) => l.fileId === fileId);
/** Files linked to one record. */
export function filesLinkedTo(data: Pick<AcademicData, 'files' | 'fileLinks'>, kind: LinkKind, targetId: string): Array<{ file: LibFile; link: FileLink }> {
  const byId = new Map(data.files.map((f) => [f.id, f]));
  return data.fileLinks.filter((l) => l.kind === kind && l.targetId === targetId)
    .map((link) => ({ file: byId.get(link.fileId), link })).filter((x): x is { file: LibFile; link: FileLink } => !!x.file && x.file.status === 'ready')
    .sort((a, b) => a.file.name.localeCompare(b.file.name, 'ar'));
}

export type SortKey = 'new' | 'old' | 'name' | 'size';
export interface FileQuery { text: string; kind: FileKind | ''; tag: string; favorites: boolean; sort: SortKey }
export const EMPTY_QUERY: FileQuery = { text: '', kind: '', tag: '', favorites: false, sort: 'new' };
export const queryActive = (q: FileQuery): boolean => !!(q.text.trim() || q.kind || q.tag || q.favorites);

/** Lower-case, Arabic letter forms unified (alef forms, teh marbuta, alef maksura), diacritics removed — so a search finds what the student meant. */
export function fold(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u0622\u0623\u0625]/g, '\u0627').replace(/\u0629/g, '\u0647').replace(/\u0649/g, '\u064A');
}

/**
 * §20 (6–9): search by file name, tag, the linked course (name, code), its instructors and its
 * specialization, and the linked lecture / task / exam title; filter by type, tag, favourites;
 * sort by date, name or size. Unfinished uploads never show here.
 */
export function searchFiles(data: Pick<AcademicData, 'files' | 'fileLinks' | 'courses' | 'lectures' | 'tasks' | 'exams' | 'specializations'>, q: FileQuery): LibFile[] {
  const words = fold(q.text).split(/\s+/).filter(Boolean);
  const courses = new Map(data.courses.map((c) => [c.id, c]));
  const specs = new Map(data.specializations.map((x) => [x.id, x.name]));
  const titleOf = (l: FileLink): string => (l.kind === 'lecture' ? data.lectures.find((x) => x.id === l.targetId)?.title
    : l.kind === 'task' ? data.tasks.find((x) => x.id === l.targetId)?.title
      : l.kind === 'exam' ? data.exams.find((x) => x.id === l.targetId)?.title : '') ?? '';
  const out = data.files.filter((f) => {
    if (f.status !== 'ready') return false;
    if (q.kind && kindOf(f.mimeType) !== q.kind) return false;
    if (q.tag && !f.tags.some((t) => t.toLowerCase() === q.tag.toLowerCase())) return false;
    if (q.favorites && !f.isFavorite) return false;
    if (!words.length) return true;
    const parts = [f.name, ...f.tags];
    for (const l of linksOf(data.fileLinks, f.id)) {
      parts.push(titleOf(l));
      const c = courses.get(courseOfLink(l, data) ?? '');
      if (c) parts.push(c.name, c.code, ...c.instructors, c.specializationId ? specs.get(c.specializationId) ?? '' : '');
    }
    const hay = fold(parts.join(' \u0001 '));
    return words.every((w) => hay.includes(w));
  });
  const by: Record<SortKey, (a: LibFile, b: LibFile) => number> = {
    new: (a, b) => b.createdAt.localeCompare(a.createdAt),
    old: (a, b) => a.createdAt.localeCompare(b.createdAt),
    name: (a, b) => a.name.localeCompare(b.name, 'ar'),
    size: (a, b) => b.sizeBytes - a.sizeBytes,
  };
  return out.sort(by[q.sort]);
}

export interface CourseGroup {
  courseId: string; files: LibFile[];
  lectures: Array<{ lectureId: string; files: LibFile[] }>;
  others: LibFile[]; // through a task or an exam of the course
}
export interface SpecGroup { specializationId: string | null; courses: CourseGroup[] }
/**
 * Q-37 (a): the automatic view "specialization → course (its instructors) → lecture → files",
 * built from the links only. A file linked twice in one course shows once at each place.
 */
export function byCourse(data: Pick<AcademicData, 'files' | 'fileLinks' | 'courses' | 'lectures' | 'tasks' | 'exams'>): SpecGroup[] {
  const ready = new Map(data.files.filter((f) => f.status === 'ready').map((f) => [f.id, f]));
  const groups = new Map<string, CourseGroup>();
  const get = (cid: string) => { let g = groups.get(cid); if (!g) { g = { courseId: cid, files: [], lectures: [], others: [] }; groups.set(cid, g); } return g; };
  const add = (list: LibFile[], f: LibFile) => { if (!list.includes(f)) list.push(f); };
  for (const l of data.fileLinks) {
    const f = ready.get(l.fileId);
    const cid = courseOfLink(l, data);
    if (!f || !cid || !data.courses.some((c) => c.id === cid)) continue;
    const g = get(cid);
    if (l.kind === 'course') add(g.files, f);
    else if (l.kind === 'lecture') {
      let lg = g.lectures.find((x) => x.lectureId === l.targetId);
      if (!lg) { lg = { lectureId: l.targetId, files: [] }; g.lectures.push(lg); }
      add(lg.files, f);
    } else add(g.others, f);
  }
  const startOf = (id: string) => data.lectures.find((x) => x.id === id)?.startsAt ?? '';
  const specs = new Map<string | null, SpecGroup>();
  for (const c of [...data.courses].sort((a, b) => a.name.localeCompare(b.name, 'ar'))) {
    const g = groups.get(c.id);
    if (!g) continue;
    g.lectures.sort((a, b) => startOf(a.lectureId).localeCompare(startOf(b.lectureId)));
    const sid = c.specializationId;
    let sg = specs.get(sid);
    if (!sg) { sg = { specializationId: sid, courses: [] }; specs.set(sid, sg); }
    sg.courses.push(g);
  }
  return [...specs.values()].sort((a, b) => (a.specializationId === null ? 1 : 0) - (b.specializationId === null ? 1 : 0));
}
/** Ready files with no link at all (for "not linked yet"). */
export const unlinkedFiles = (data: Pick<AcademicData, 'files' | 'fileLinks'>): LibFile[] =>
  data.files.filter((f) => f.status === 'ready' && !data.fileLinks.some((l) => l.fileId === f.id));
