import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Phase 11D — account deletion requests (D-08): the student asks and may cancel; staff holding
 * users.delete see the requests and approve after the 14 days. Every change is a database function
 * (or, for the final step, the server route) — the table itself is read-only to everyone.
 */
export type RequestState = 'pending' | 'cancelled' | 'executing' | 'done';
export interface MyRequest { id: string; status: RequestState; requestedAt: string; graceUntil: string }
export interface StaffRequest extends MyRequest { studentId: string; note: string; approvedAt: string | null; doneAt: string | null }
export const GRACE_DAYS = 14; // Q-90 a

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null ? '' : String(v));
/** Stable codes from the database: 'state:open', 'limit:requests', 'state:grace', … */
export const errorOf = (message: string | undefined): string => {
  const code = (message ?? '').split(' ')[0];
  return /^(state:(open|none|grace|closed)|limit:requests|invalid:note|forbidden|mfa_required|not_found)$/.test(code) ? code : 'network';
};
const mine = (r: Row): MyRequest => ({ id: s(r.id), status: s(r.status) as RequestState, requestedAt: s(r.requested_at), graceUntil: s(r.grace_until) });

/** The student's open request, if any (pending or being carried out). */
export async function loadMyRequest(sb: SupabaseClient, userId: string): Promise<MyRequest | null> {
  const { data, error } = await sb.from('deletion_requests').select('id,status,requested_at,grace_until')
    .eq('student_id', userId).in('status', ['pending', 'executing']).order('requested_at', { ascending: false }).limit(1);
  if (error) throw new Error(errorOf(error.message));
  return data && data.length ? mine(data[0] as Row) : null;
}

export async function requestDeletion(sb: SupabaseClient, note: string): Promise<MyRequest> {
  const { data, error } = await sb.rpc('deletion_request', { p_note: note });
  if (error || !data) throw new Error(errorOf(error?.message));
  return mine(data as Row);
}

export async function cancelDeletion(sb: SupabaseClient): Promise<void> {
  const { error } = await sb.rpc('deletion_cancel');
  if (error) throw new Error(errorOf(error.message));
}

/** Staff (users.delete): every request, newest first. */
export async function loadRequests(sb: SupabaseClient): Promise<StaffRequest[]> {
  const { data, error } = await sb.from('deletion_requests').select('id,student_id,status,note,requested_at,grace_until,approved_at,done_at').order('requested_at', { ascending: false }).limit(200);
  if (error) throw new Error(errorOf(error.message));
  return ((data ?? []) as Row[]).map((r) => ({ ...mine(r), studentId: s(r.student_id), note: s(r.note), approvedAt: r.approved_at == null ? null : s(r.approved_at), doneAt: r.done_at == null ? null : s(r.done_at) }));
}

/** Whole days left before a staff member may approve (0 = may approve now). */
export const daysLeft = (graceUntil: string, now = new Date()): number => Math.max(0, Math.ceil((new Date(graceUntil).getTime() - now.getTime()) / 86400000));
