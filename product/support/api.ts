import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Phase 10C — tickets and feedback, shared by the student's support page and the dashboard.
 * Reads go through the row policies (a student: her own; staff: tickets.view / feedback.view; internal
 * notes never reach the student). Every write is a database function (limits, checks, audit for staff).
 */
export const TICKET_BUCKET = 'tickets';
export const MAX_FILE = 5 * 1024 * 1024; // Q-81 a
export const MAX_FILES = 3;
export const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'application/pdf'];
export const FEEDBACK_TYPES = ['rating', 'suggestion', 'bug', 'feature'] as const;
export type FeedbackKind = (typeof FEEDBACK_TYPES)[number];
export type TicketState = 'open' | 'pending' | 'resolved' | 'closed';

export interface Category { id: string; nameAr: string; nameEn: string; active: boolean; position: number; builtin: boolean }
export interface MyTicket {
  id: string; categoryId: string; subject: string; status: TicketState; createdAt: string; updatedAt: string;
  resolvedAt: string | null; closedAt: string | null; unread: boolean;
}
export interface Msg { id: string; authorKind: 'student' | 'staff'; body: string; at: string }
export interface Attachment { id: string; messageId: string; ticketId: string; name: string; mime: string; size: number; path: string }
export interface MyFeedback { id: string; type: FeedbackKind; rating: number | null; body: string; status: string; at: string }

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null ? '' : String(v));
const sn = (v: unknown) => (v == null ? null : String(v));
const DAY = 86400000;

export const categoryName = (c: Pick<Category, 'nameAr' | 'nameEn'> | undefined, lang: string) => (!c ? '' : lang === 'ar' ? c.nameAr : c.nameEn);

/** Q-83 a: a resolved ticket closes 7 days later; a closed one can be reopened for 30 days. */
export const closesOn = (t: Pick<MyTicket, 'resolvedAt'>) => (t.resolvedAt ? new Date(new Date(t.resolvedAt).getTime() + 7 * DAY) : null);
export const canReopen = (t: Pick<MyTicket, 'status' | 'closedAt'>, now = new Date()) =>
  t.status !== 'closed' || (t.closedAt != null && now.getTime() - new Date(t.closedAt).getTime() < 30 * DAY);

/** The browser's check before sending (the database checks the same again). */
export function fileProblem(f: { size: number; type: string }): 'size' | 'mime' | null {
  if (!FILE_TYPES.includes(f.type)) return 'mime';
  if (f.size < 1 || f.size > MAX_FILE) return 'size';
  return null;
}

/** Database error message ("invalid:subject", "limit:daily", …) → [code, field]. */
export function errorOf(e: unknown): [string, string] {
  const m = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  const [code, field = ''] = m.split(':');
  return [code.trim(), field.trim()];
}

export async function loadCategories(sb: SupabaseClient): Promise<Category[]> {
  const { data, error } = await sb.from('ticket_categories').select('id, name_ar, name_en, active, position, builtin').order('position').order('created_at');
  if (error) throw error;
  return ((data ?? []) as Row[]).map((r) => ({ id: s(r.id), nameAr: s(r.name_ar), nameEn: s(r.name_en), active: r.active === true, position: Number(r.position) || 0, builtin: r.builtin === true }));
}

export async function loadMyTickets(sb: SupabaseClient): Promise<MyTicket[]> {
  await sb.rpc('support_sweep');
  const { data, error } = await sb.from('support_tickets')
    .select('id, category_id, subject, status, created_at, updated_at, resolved_at, closed_at, last_staff_at, student_seen_at')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as Row[]).map((r) => ({
    id: s(r.id), categoryId: s(r.category_id), subject: s(r.subject), status: s(r.status) as TicketState,
    createdAt: s(r.created_at), updatedAt: s(r.updated_at), resolvedAt: sn(r.resolved_at), closedAt: sn(r.closed_at),
    unread: r.last_staff_at != null && new Date(s(r.last_staff_at)) > new Date(s(r.student_seen_at)),
  }));
}

export async function loadThread(sb: SupabaseClient, ticketId: string): Promise<{ messages: Msg[]; files: Attachment[] }> {
  const [m, a] = await Promise.all([
    sb.from('support_messages').select('id, author_kind, body, created_at').eq('ticket_id', ticketId).order('created_at'),
    loadAttachments(sb, ticketId),
  ]);
  if (m.error) throw m.error;
  return {
    messages: ((m.data ?? []) as Row[]).map((r) => ({ id: s(r.id), authorKind: s(r.author_kind) as Msg['authorKind'], body: s(r.body), at: s(r.created_at) })),
    files: a,
  };
}

export async function loadAttachments(sb: SupabaseClient, ticketId: string): Promise<Attachment[]> {
  const { data, error } = await sb.from('ticket_attachments').select('id, message_id, ticket_id, name, mime, size_bytes, storage_path').eq('ticket_id', ticketId).order('created_at');
  if (error) throw error;
  return ((data ?? []) as Row[]).map((r) => ({
    id: s(r.id), messageId: s(r.message_id), ticketId: s(r.ticket_id), name: s(r.name), mime: s(r.mime), size: Number(r.size_bytes) || 0, path: s(r.storage_path),
  }));
}

/** A short-lived link (5 minutes), never stored. */
export async function attachmentUrl(sb: SupabaseClient, a: Attachment): Promise<string> {
  const { data, error } = await sb.storage.from(TICKET_BUCKET).createSignedUrl(a.path, 300, { download: a.name });
  if (error || !data?.signedUrl) throw error ?? new Error('not_found');
  return data.signedUrl;
}

async function rpc<T>(sb: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

/** Up to 3 files on one of her messages: the row first, then the upload, then the real size. */
export async function attachFiles(sb: SupabaseClient, messageId: string, files: File[]): Promise<number> {
  let failed = 0;
  for (const f of files.slice(0, MAX_FILES)) {
    try {
      const b = await rpc<{ id: string; path: string }>(sb, 'support_attach_begin', { p_message: messageId, p_name: f.name, p_mime: f.type, p_size: f.size });
      const { error } = await sb.storage.from(TICKET_BUCKET).upload(b.path, f, { contentType: f.type, upsert: false });
      if (error) throw error;
      await rpc(sb, 'support_attach_finish', { p_id: b.id });
    } catch {
      failed += 1;
    }
  }
  return failed;
}

export const openTicket = (sb: SupabaseClient, category: string, subject: string, body: string) =>
  rpc<{ ticket: string; message: string }>(sb, 'support_open', { p_category: category, p_subject: subject, p_body: body });
export const replyTicket = (sb: SupabaseClient, ticket: string, body: string) => rpc<string>(sb, 'support_reply', { p_ticket: ticket, p_body: body });
export const closeTicket = (sb: SupabaseClient, ticket: string) => rpc<null>(sb, 'support_close', { p_ticket: ticket });
export const seenTicket = (sb: SupabaseClient, ticket: string) => rpc<null>(sb, 'support_seen', { p_ticket: ticket });

export async function loadMyFeedback(sb: SupabaseClient): Promise<MyFeedback[]> {
  const { data, error } = await sb.from('feedback').select('id, type, rating, body, status, created_at').order('created_at', { ascending: false }).limit(50);
  if (error) throw error;
  return ((data ?? []) as Row[]).map((r) => ({
    id: s(r.id), type: s(r.type) as FeedbackKind, rating: r.rating == null ? null : Number(r.rating), body: s(r.body), status: s(r.status), at: s(r.created_at),
  }));
}
export const sendFeedback = (sb: SupabaseClient, type: FeedbackKind, rating: number | null, body: string) =>
  rpc<string>(sb, 'feedback_send', { p_type: type, p_rating: type === 'rating' ? rating : null, p_body: body });

export const saveCategory = (sb: SupabaseClient, c: { id: string | null; nameAr: string; nameEn: string; active: boolean; position: number }) =>
  rpc<string>(sb, 'admin_ticket_category_save', { p_id: c.id, p_name_ar: c.nameAr, p_name_en: c.nameEn, p_active: c.active, p_position: c.position });
