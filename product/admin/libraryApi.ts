import type { SupabaseClient } from '@supabase/supabase-js';
import { getText, putObject } from '../supabase/storage';
import { parseTags, type PublicForm, type PublicItem } from '../library/shared';

/**
 * Phase 6C — the public library from the admin side. Every change is a database function that
 * checks library.manage + AAL2 and writes the audit entry (admin_library_*); the objects go from
 * the browser straight to the private bucket `public-library` (never through Netlify). This file
 * never touches a student's content (P-11): the public library is the platform's own.
 */
export const PUBLIC_BUCKET = 'public-library';
const COLS = 'id,title,description,university,specialization,course_name,course_code,tags,author,file_name,mime_type,size_bytes,storage_path,status,created_at,updated_at,published_at';

export type LibErrorCode = 'forbidden' | 'notFound' | 'rights' | 'storageFull' | 'invalid' | 'state' | 'uploadFailed' | 'network' | 'aborted';
export class LibError extends Error {
  constructor(public code: LibErrorCode, message?: string) { super(message ?? code); }
}
/** Database message ("forbidden", "invalid:rights", "limit:storage", …) → a code the page explains. */
export function toLibError(e: unknown): LibError {
  if (e instanceof LibError) return e;
  const m = (e as { message?: string } | null)?.message ?? String(e);
  if (/forbidden|mfa_required|row-level security|permission denied/i.test(m)) return new LibError('forbidden', m);
  if (/not_found|notFound/.test(m)) return new LibError('notFound', m);
  if (/invalid:rights/.test(m)) return new LibError('rights', m);
  if (/limit:storage/.test(m)) return new LibError('storageFull', m);
  if (/invalid:|check constraint/.test(m)) return new LibError('invalid', m);
  if (/^state|\bstate\b/.test(m)) return new LibError('state', m);
  if (/Failed to fetch|NetworkError|network/i.test(m)) return new LibError('network', m);
  return new LibError('state', m);
}

type Row = Record<string, unknown>;
const toItem = (r: Row): PublicItem => ({
  id: String(r.id), title: String(r.title), description: String(r.description ?? ''),
  university: String(r.university ?? ''), specialization: String(r.specialization ?? ''), courseName: String(r.course_name ?? ''), courseCode: String(r.course_code ?? ''),
  tags: Array.isArray(r.tags) ? (r.tags as unknown[]).map(String) : [], author: String(r.author ?? ''),
  fileName: String(r.file_name), mimeType: String(r.mime_type), sizeBytes: Number(r.size_bytes), storagePath: String(r.storage_path),
  status: r.status === 'published' ? 'published' : r.status === 'draft' ? 'draft' : 'uploading',
  createdAt: String(r.created_at), updatedAt: String(r.updated_at), publishedAt: r.published_at ? String(r.published_at) : null,
});

export async function loadItems(sb: SupabaseClient): Promise<PublicItem[]> {
  const out: PublicItem[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await sb.from('public_library_items').select(COLS).order('created_at', { ascending: false }).order('id').range(from, from + 999);
    if (error) throw toLibError(error);
    out.push(...((data ?? []) as Row[]).map(toItem));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}
export async function loadUsage(sb: SupabaseClient): Promise<{ usedBytes: number; quotaMb: number }> {
  const { data, error } = await sb.rpc('admin_library_usage');
  if (error) throw toLibError(error);
  const d = data as { used_bytes?: number; quota_mb?: number } | null;
  return { usedBytes: Number(d?.used_bytes ?? 0), quotaMb: Number(d?.quota_mb ?? 1024) };
}

const details = (f: PublicForm) => ({
  p_title: f.title.trim(), p_description: f.description.trim(), p_university: f.university.trim(), p_specialization: f.specialization.trim(),
  p_course_name: f.courseName.trim(), p_course_code: f.courseCode.trim(), p_tags: parseTags(f.tagsText), p_author: f.author.trim(),
});

/**
 * Add one file, all or nothing: the item ('uploading'), the object, then finalize (the stored size →
 * a draft), and publish at once if asked. If anything fails or is cancelled, what was created is removed.
 */
export async function addItem(sb: SupabaseClient, form: PublicForm, file: Blob, p: { name: string; mime: string; size: number }, rights: boolean, publish: boolean,
  onProgress: (sent: number) => void, signal: AbortSignal): Promise<string> {
  const { data, error } = await sb.rpc('admin_library_create', { ...details(form), p_file_name: p.name, p_mime: p.mime, p_size: p.size, p_rights: rights });
  if (error) throw toLibError(error);
  const created = data as { id: string; storage_path: string };
  try {
    const { data: s } = await sb.auth.getSession();
    const token = s.session?.access_token;
    if (!token) throw new LibError('forbidden');
    const res = await putObject(PUBLIC_BUCKET, created.storage_path, p.mime, file, token, (sent) => onProgress(sent), signal);
    if (res === 'aborted') throw new LibError('aborted');
    if (res === 'network') throw new LibError('network');
    if (!res.ok) throw new LibError(res.status === 401 || res.status === 403 ? 'forbidden' : res.status === 413 ? 'invalid' : 'uploadFailed', `${res.status} ${res.text}`);
    const fin = await sb.rpc('admin_library_finalize', { p_id: created.id });
    if (fin.error) throw toLibError(fin.error);
  } catch (e) {
    await sb.storage.from(PUBLIC_BUCKET).remove([created.storage_path]).catch(() => {});
    await sb.rpc('admin_library_delete', { p_id: created.id });
    throw e instanceof LibError ? e : toLibError(e);
  }
  if (publish) await setPublished(sb, created.id, true);
  return created.id;
}
export async function updateItem(sb: SupabaseClient, id: string, form: PublicForm): Promise<void> {
  const { error } = await sb.rpc('admin_library_update', { p_id: id, ...details(form) });
  if (error) throw toLibError(error);
}
export async function setPublished(sb: SupabaseClient, id: string, publish: boolean): Promise<void> {
  const { error } = await sb.rpc('admin_library_publish', { p_id: id, p_publish: publish });
  if (error) throw toLibError(error);
}
/** Delete for real: the object first (so nothing stays stored unseen), then the item. */
export async function deleteItem(sb: SupabaseClient, i: Pick<PublicItem, 'id' | 'storagePath'>): Promise<void> {
  const { error } = await sb.storage.from(PUBLIC_BUCKET).remove([i.storagePath]);
  if (error) throw toLibError(error);
  const r = await sb.rpc('admin_library_delete', { p_id: i.id });
  if (r.error) throw toLibError(r.error);
}
/** Owner only (settings.manage): the public library's limit in MB. */
export async function setQuota(sb: SupabaseClient, mb: number): Promise<void> {
  const { error } = await sb.rpc('admin_library_quota_set', { p_mb: mb });
  if (error) throw toLibError(error);
}
/** A 5-minute signed link (view, or download under the file name). */
export async function itemLink(sb: SupabaseClient, i: Pick<PublicItem, 'storagePath' | 'fileName'>, download: boolean): Promise<string> {
  const { data, error } = await sb.storage.from(PUBLIC_BUCKET).createSignedUrl(i.storagePath, 300, download ? { download: i.fileName } : undefined);
  if (error || !data?.signedUrl) throw toLibError(error ?? new Error('not_found'));
  return data.signedUrl;
}
export async function itemText(sb: SupabaseClient, i: Pick<PublicItem, 'storagePath' | 'fileName'>): Promise<string> {
  const body = await getText(await itemLink(sb, i, false));
  if (body === null) throw new LibError('network');
  return body.length > 200000 ? `${body.slice(0, 200000)}\n…` : body;
}
