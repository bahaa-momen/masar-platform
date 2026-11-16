import type { SupabaseClient } from '@supabase/supabase-js';
import { filePaths, makeZip, splitParts, toCsv, type LibFile, type LibFolder, type Row, type ZipEntry } from './format';

/**
 * Phase 11C — "export my data": reads through three database functions that return the caller's own
 * rows only, and only while the content is readable (D-04 / Q-92 a — checked on the server, not here).
 * The files themselves come from the private `library` bucket through the student's own session.
 */
export const LIBRARY_BUCKET = 'library';
export interface PlanTable { name: string; rows: number }
export interface Plan { allowed: boolean; state: string; tables: PlanTable[]; page: number }
export interface Bundle { exportedAt: string; account: Record<string, unknown>; tables: Record<string, Row[]> }

/** `locked` = the server refused because the content is not readable now. */
export type ExportError = 'locked' | 'forbidden' | 'network';
export class ExportFailure extends Error {
  constructor(public kind: ExportError) { super(kind); }
}
const fail = (message: string | undefined): never => {
  throw new ExportFailure(/state:locked/.test(message ?? '') ? 'locked' : /forbidden/.test(message ?? '') ? 'forbidden' : 'network');
};

export async function loadPlan(sb: SupabaseClient): Promise<Plan> {
  const { data, error } = await sb.rpc('export_plan');
  if (error || !data) fail(error?.message);
  const d = data as { allowed: boolean; state: string; tables: PlanTable[]; page?: number };
  return { allowed: d.allowed === true, state: String(d.state), tables: (d.tables ?? []).map((x) => ({ name: String(x.name), rows: Number(x.rows) })), page: Number(d.page ?? 500) };
}

/** Every row of one table, page by page (the server orders them; a short page is the last one). */
export async function loadTable(sb: SupabaseClient, name: string, page: number): Promise<Row[]> {
  const out: Row[] = [];
  for (let offset = 0; ; offset += page) {
    const { data, error } = await sb.rpc('export_rows', { p_table: name, p_offset: offset });
    if (error || !data) fail(error?.message);
    const rows = ((data as { rows?: Row[] }).rows ?? []);
    out.push(...rows);
    if (rows.length < page) return out;
  }
}

export async function loadAccount(sb: SupabaseClient): Promise<Record<string, unknown>> {
  const { data, error } = await sb.rpc('export_account');
  if (error || !data) fail(error?.message);
  return data as Record<string, unknown>;
}

/** Everything except the files themselves. `onStep(done, total)` after each table. */
export async function loadBundle(sb: SupabaseClient, plan: Plan, onStep: (done: number, total: number) => void, now = new Date()): Promise<Bundle> {
  const tables: Record<string, Row[]> = {};
  const total = plan.tables.length + 1;
  const account = await loadAccount(sb);
  onStep(1, total);
  let done = 1;
  for (const t of plan.tables) {
    tables[t.name] = t.rows > 0 ? await loadTable(sb, t.name, plan.page) : [];
    done += 1;
    onStep(done, total);
  }
  return { exportedAt: now.toISOString(), account, tables };
}

export interface Texts { readme: string; missingTitle: string }

/** The one JSON file: the account part and every table, with what it is and is not. */
export function bundleJson(b: Bundle): string {
  return `${JSON.stringify({
    format: 'student-data-export', version: 1, exported_at: b.exportedAt,
    note: 'The table "files" holds file details (name, size, type, folder) only. The files themselves are downloaded separately.',
    account: b.account, tables: b.tables,
  }, null, 2)}\n`;
}

/** data.json + one CSV per table that has rows + the lists of the account part + a read-me. */
export async function dataZip(b: Bundle, texts: Texts): Promise<Blob> {
  const when = new Date(b.exportedAt);
  const entries: ZipEntry[] = [{ path: 'README.txt', data: `﻿${texts.readme}\r\n`, date: when }, { path: 'data.json', data: bundleJson(b), date: when }];
  for (const [name, rows] of Object.entries(b.tables)) if (rows.length) entries.push({ path: `csv/${name}.csv`, data: toCsv(rows), date: when });
  for (const [name, value] of Object.entries(b.account)) {
    const rows = Array.isArray(value) ? (value as Row[]) : value && typeof value === 'object' ? [value as Row] : [];
    if (rows.length) entries.push({ path: `csv/account_${name}.csv`, data: toCsv(rows), date: when });
  }
  return makeZip(entries, when);
}

// ------------------------------------------------------------------ the files themselves
export interface FilePart { index: number; files: (LibFile & { path: string })[]; bytes: number }

/** The ready library files with their folder paths, in parts of at most 300 MB (Q-93 a). */
export function fileParts(tables: Record<string, Row[]>): FilePart[] {
  const folders: LibFolder[] = (tables.library_folders ?? []).map((r) => ({ id: String(r.id), parentId: r.parent_id == null ? null : String(r.parent_id), name: String(r.name) }));
  const files: LibFile[] = (tables.files ?? []).filter((r) => r.status === 'ready')
    .map((r) => ({ id: String(r.id), folderId: r.folder_id == null ? null : String(r.folder_id), name: String(r.name), size: Number(r.size_bytes), storagePath: String(r.storage_path) }));
  const paths = filePaths(files, folders);
  return splitParts(files.map((f, i) => ({ ...f, path: paths[i] }))).map((p, i) => ({ index: i + 1, files: p, bytes: p.reduce((s, f) => s + f.size, 0) }));
}

/** One part as a ZIP. A file that cannot be fetched is listed in a text file instead of failing the part. */
export async function partZip(sb: SupabaseClient, part: FilePart, texts: Texts, onStep: (done: number, total: number) => void): Promise<{ zip: Blob; missing: string[] }> {
  const entries: ZipEntry[] = [];
  const missing: string[] = [];
  let done = 0;
  for (const f of part.files) {
    const { data, error } = await sb.storage.from(LIBRARY_BUCKET).download(f.storagePath);
    if (error || !data) missing.push(f.path); else entries.push({ path: f.path, data });
    done += 1;
    onStep(done, part.files.length);
  }
  if (missing.length) entries.push({ path: '_missing.txt', data: `﻿${texts.missingTitle}\r\n${missing.join('\r\n')}\r\n` });
  return { zip: await makeZip(entries), missing };
}

/** Hands a prepared file to the browser's own download. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
