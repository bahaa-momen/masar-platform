/**
 * Phase 6C — the library rules shared by the student app and the admin public library: the
 * approved types (Q-38 a), what previews inside the site (Q-40 a), Arabic-aware search folding,
 * byte formatting, tag rules, and the public library's pure model (Q-42 … Q-47). No React, no
 * network: unit-tested in tests/product/unit-library.mjs. The database enforces the same limits.
 * (Moved here from product/student/library/model.ts, which re-exports it unchanged.)
 */

export const MAX_FILE_BYTES = 52428800;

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

/** Lower-case, Arabic letter forms unified (alef forms, teh marbuta, alef maksura), diacritics removed — so a search finds what the student meant. */
export function fold(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u0622\u0623\u0625]/g, '\u0627').replace(/\u0629/g, '\u0647').replace(/\u0649/g, '\u064A');
}

/** Bytes as "820 KB", "12.5 MB", "1.2 GB" in the student's numerals. */
export function formatBytes(n: number, locale: string): string {
  const unit = n >= 1024 ** 3 ? 'gigabyte' : n >= 1024 ** 2 ? 'megabyte' : n >= 1024 ? 'kilobyte' : 'byte';
  const v = unit === 'gigabyte' ? n / 1024 ** 3 : unit === 'megabyte' ? n / 1024 ** 2 : unit === 'kilobyte' ? n / 1024 : n;
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: v < 10 && unit !== 'byte' ? 1 : 0 }).format(v);
}

// ------------------------------------------------------------------ tags

export const TAG_MAX = 30;
export const TAGS_PER_FILE = 10;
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

// ------------------------------------------------------------------ Phase 6C: the public library

/** An item of the official public library (a subscriber sees published ones only: the database decides). */
export interface PublicItem {
  id: string; title: string; description: string;
  university: string; specialization: string; courseName: string; courseCode: string;
  tags: string[]; author: string;
  fileName: string; mimeType: string; sizeBytes: number; storagePath: string;
  status: 'uploading' | 'draft' | 'published';
  createdAt: string; updatedAt: string; publishedAt: string | null;
}
/** A student's shortcut (Q-45 a). itemId null = deleted from the public library; title = when saved. */
export interface PublicSave { id: string; itemId: string | null; title: string; createdAt: string }

/** Same limits as the database (supabase/migrations/20261121000100_public_library_6c.sql). */
export const PUBLIC_LIMITS = { title: 200, description: 1000, university: 120, specialization: 120, courseName: 160, courseCode: 40, author: 160 } as const;
export type PublicField = keyof typeof PUBLIC_LIMITS;

export interface PublicForm {
  title: string; description: string; university: string; specialization: string; courseName: string; courseCode: string;
  tagsText: string; author: string;
}
export const EMPTY_PUBLIC_FORM: PublicForm = { title: '', description: '', university: '', specialization: '', courseName: '', courseCode: '', tagsText: '', author: '' };
export const formOf = (i: PublicItem): PublicForm => ({
  title: i.title, description: i.description, university: i.university, specialization: i.specialization,
  courseName: i.courseName, courseCode: i.courseCode, tagsText: i.tags.join(', '), author: i.author,
});

/** "a, b" or with the Arabic comma → ['a', 'b', 'c'] (comma or Arabic comma; empty pieces dropped). */
export const parseTags = (text: string): string[] => text.split(/[,\u060C]/).map((x) => x.trim()).filter(Boolean);

/**
 * Error keys (under product.admin.library.v) for each field, empty when the form is fine. The
 * rights confirmation (Q-46 a) is required when adding.
 */
export function publicFormErrors(f: PublicForm, adding: boolean, rights: boolean): Partial<Record<PublicField | 'tags' | 'rights', string>> {
  const out: Partial<Record<PublicField | 'tags' | 'rights', string>> = {};
  for (const k of Object.keys(PUBLIC_LIMITS) as PublicField[]) {
    const v = f[k].trim();
    // eslint-disable-next-line no-control-regex
    if (v.length > PUBLIC_LIMITS[k]) out[k] = 'tooLong'; else if (k !== 'description' && /[\u0000-\u001f]/.test(v)) out[k] = 'chars';
  }
  if (!f.title.trim()) out.title = 'required';
  const tags = parseTags(f.tagsText);
  const seen: string[] = [];
  for (const tg of tags) { const e = tagError(tg, seen); if (e) { out.tags = e; break; } seen.push(tg); }
  if (adding && !rights) out.rights = 'rights';
  return out;
}

export type PublicSort = 'new' | 'title' | 'size';
export interface PublicQuery { text: string; university: string; specialization: string; course: string; kind: FileKind | ''; sort: PublicSort }
export const EMPTY_PUBLIC_QUERY: PublicQuery = { text: '', university: '', specialization: '', course: '', kind: '', sort: 'new' };
/** The course label used for grouping and filtering: "name (code)", or the code alone. */
export const courseLabel = (i: Pick<PublicItem, 'courseName' | 'courseCode'>): string =>
  i.courseName && i.courseCode ? `${i.courseName} (${i.courseCode})` : i.courseName || i.courseCode;

/**
 * Search the public library (title, description, university, specialization, course name and
 * code, tags, author, file name — Arabic letter forms unified) and filter by university →
 * specialization → course and by type (Q-47 a: every university is shown; the filter narrows).
 */
export function searchPublic(items: PublicItem[], q: PublicQuery): PublicItem[] {
  const words = fold(q.text).split(/\s+/).filter(Boolean);
  const out = items.filter((i) => {
    if (q.university && i.university !== q.university) return false;
    if (q.specialization && i.specialization !== q.specialization) return false;
    if (q.course && courseLabel(i) !== q.course) return false;
    if (q.kind && kindOf(i.mimeType) !== q.kind) return false;
    if (!words.length) return true;
    const hay = fold([i.title, i.description, i.university, i.specialization, i.courseName, i.courseCode, ...i.tags, i.author, i.fileName].join(' \u0001 '));
    return words.every((w) => hay.includes(w));
  });
  const by: Record<PublicSort, (a: PublicItem, b: PublicItem) => number> = {
    new: (a, b) => (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt),
    title: (a, b) => a.title.localeCompare(b.title, 'ar'),
    size: (a, b) => b.sizeBytes - a.sizeBytes,
  };
  return out.sort(by[q.sort]);
}

/** The choices of each browse level, given what is chosen above it ('' = not set: shown as "general"). */
export function publicFacets(items: PublicItem[], q: Pick<PublicQuery, 'university' | 'specialization'>): { universities: string[]; specializations: string[]; courses: string[] } {
  const uniq = (list: string[]) => [...new Set(list)].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'ar')));
  const inUni = q.university ? items.filter((i) => i.university === q.university) : items;
  const inSpec = q.specialization ? inUni.filter((i) => i.specialization === q.specialization) : inUni;
  return { universities: uniq(items.map((i) => i.university)), specializations: uniq(inUni.map((i) => i.specialization)), courses: uniq(inSpec.map(courseLabel)) };
}

/** A student's shortcuts with their current item (null = hidden or deleted: shown as unavailable). Newest first. */
export function savedItems(saves: PublicSave[], items: PublicItem[]): Array<{ save: PublicSave; item: PublicItem | null }> {
  const byId = new Map(items.filter((i) => i.status === 'published').map((i) => [i.id, i]));
  return [...saves].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((save) => ({ save, item: save.itemId ? byId.get(save.itemId) ?? null : null }));
}
/** Saved items matching a search (Q-45 a: they show in the student's library search too). */
export function searchSaved(saves: PublicSave[], items: PublicItem[], text: string): PublicItem[] {
  if (!fold(text).trim()) return [];
  const mine = new Set(saves.map((s) => s.itemId).filter(Boolean));
  return searchPublic(items.filter((i) => mine.has(i.id) && i.status === 'published'), { ...EMPTY_PUBLIC_QUERY, text });
}
