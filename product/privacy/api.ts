import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Phase 11D — account deletion requests (D-08): the student asks and may cancel; staff holding
 * users.delete see the requests and approve after the 14 days. Every change is a database function
 * (or, for the final step, the server route) — the table itself is read-only to everyone.
 */
export type RequestState = 'pending' | 'cancelled' | 'executing' | 'done' | 'rejected';
/** 11H: `byStaff` = started by the administration (with its written reason); a rejection carries its reason too. */
export interface MyRequest { id: string; status: RequestState; requestedAt: string; graceUntil: string; byStaff: boolean; staffReason: string; rejectReason: string; rejectedAt: string | null }
export interface StaffRequest extends MyRequest { studentId: string; note: string; approvedAt: string | null; doneAt: string | null; /** W-7: 'inactive' = opened by the 12-month rule */ kind: 'student' | 'staff' | 'inactive' }
/** 11H: a rejection stays visible to the student this many days. */
export const REJECTION_DAYS = 30;
export const GRACE_DAYS = 14; // Q-90 a

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null ? '' : String(v));
/** Stable codes from the database: 'state:open', 'limit:requests', 'state:grace', … */
export const errorOf = (message: string | undefined): string => {
  const code = (message ?? '').split(' ')[0];
  return /^(state:(open|none|grace|closed)|limit:requests|invalid:(note|reason)|forbidden(:staff)?|mfa_required|not_found)$/.test(code) ? code : 'network';
};
const MY_COLS = 'id,status,requested_at,grace_until,requested_by,staff_reason,reject_reason,rejected_at';
const mine = (r: Row): MyRequest => ({ id: s(r.id), status: s(r.status) as RequestState, requestedAt: s(r.requested_at), graceUntil: s(r.grace_until),
  byStaff: r.requested_by != null, staffReason: s(r.staff_reason), rejectReason: s(r.reject_reason), rejectedAt: r.rejected_at == null ? null : s(r.rejected_at) });

/** The student's open request, if any (pending or being carried out). */
export async function loadMyRequest(sb: SupabaseClient, userId: string): Promise<MyRequest | null> {
  const { data, error } = await sb.from('deletion_requests').select(MY_COLS)
    .eq('student_id', userId).in('status', ['pending', 'executing']).order('requested_at', { ascending: false }).limit(1);
  if (error) throw new Error(errorOf(error.message));
  return data && data.length ? mine(data[0] as Row) : null;
}

/** 11H: the student's latest rejected request of the last REJECTION_DAYS days, if any. */
export async function loadMyRejection(sb: SupabaseClient, userId: string, now = new Date()): Promise<MyRequest | null> {
  const since = new Date(now.getTime() - REJECTION_DAYS * 86400000).toISOString();
  const { data, error } = await sb.from('deletion_requests').select(MY_COLS)
    .eq('student_id', userId).eq('status', 'rejected').gte('rejected_at', since).order('rejected_at', { ascending: false }).limit(1);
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
  const { data, error } = await sb.from('deletion_requests').select(`${MY_COLS},student_id,note,approved_at,done_at,kind`).order('requested_at', { ascending: false }).limit(200);
  if (error) throw new Error(errorOf(error.message));
  return ((data ?? []) as Row[]).map((r) => ({ ...mine(r), studentId: s(r.student_id), note: s(r.note), approvedAt: r.approved_at == null ? null : s(r.approved_at), doneAt: r.done_at == null ? null : s(r.done_at), kind: r.kind === 'inactive' || r.kind === 'staff' ? r.kind : 'student' }));
}

/** 11H: staff (users.delete + two-step) start the request for a student — the same 14 days, which the student can cancel. */
export async function startDeletionFor(sb: SupabaseClient, studentId: string, reason: string): Promise<MyRequest> {
  const { data, error } = await sb.rpc('admin_deletion_start', { p_student: studentId, p_reason: reason });
  if (error || !data) throw new Error(errorOf(error?.message));
  return mine({ ...(data as Row), requested_by: 'staff', staff_reason: reason.trim() });
}

/** 11H: staff (users.delete + two-step) reject a pending request; nothing is deleted. */
export async function rejectDeletion(sb: SupabaseClient, id: string, reason: string): Promise<void> {
  const { error } = await sb.rpc('admin_deletion_reject', { p_id: id, p_reason: reason });
  if (error) throw new Error(errorOf(error.message));
}

/** 11H: a staff reason must have 10–500 letters (the database checks the same). */
export const reasonOk = (reason: string): boolean => { const n = reason.trim().length; return n >= 10 && n <= 500; };

/** Whole days left before a staff member may approve (0 = may approve now). */
export const daysLeft = (graceUntil: string, now = new Date()): number => Math.max(0, Math.ceil((new Date(graceUntil).getTime() - now.getTime()) / 86400000));
