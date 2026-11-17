import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useApp } from '../../src/i18n/I18nProvider';
import { useToast } from '../../src/components/ui';
import { useNow } from '../../src/lib/useNow';
import { AdminStoreContext, type AdminStore, type DispatchResult } from '../../src/features/admin/store';
import {
  AdminError, can, reduce,
  type Actor, type AdminAction, type AdminErrorCode, type AdminState, type AuditEntry, type PermKey,
  type Staff, type StaffRole, type Student, type SubEvent, type Subscription, type Ticket, type TicketMessage, type Feedback,
} from '../../src/features/admin/model';
import { useAccount, useProductAuth } from '../auth/ProductAuth';
import { adminApi } from './api';

/**
 * Phase 2 live admin store: the same AdminStore interface as the 1E simulation, on real data.
 *
 * - State is loaded from the tables (RLS decides what this staff member may read).
 * - dispatch() first validates with the same pure model (model.reduce) so the page gets the same
 *   immediate answer as in 1E, then calls the database function, which checks the permission and
 *   AAL2 again and writes the audit entry in the same transaction. A server refusal shows an error
 *   toast and the state is reloaded from the database, so the screen never keeps a change the
 *   server did not accept.
 * - Support and feedback are later in Phase 10: those actions are refused here (contact: 10B).
 * - Student deletion waits for D-08: refused.
 */

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));

const EMPTY: AdminState = {
  students: [], subscriptions: [], events: [], tickets: [], messages: [], feedback: [], staff: [], audit: [],
  settings: { platformName: null, reminderDays: [7, 3, 1], storageQuotaMb: null, openingMessage: '' }, seq: 0,
};

async function loadState(sb: SupabaseClient): Promise<AdminState> {
  // Phase 10C (Q-83 a): first close the "resolved" tickets that are due (no server scheduler).
  await sb.rpc('support_sweep');
  const [profiles, staff, perms, subs, events, audit, settings, tickets, messages, feedback] = await Promise.all([
    sb.from('profiles').select('id, display_name, email, whatsapp, status, suspension_reason, created_at, created_by, responsible'),
    sb.from('staff_members').select('user_id, role, active, created_at, public_name, whatsapp, hours, available'),
    sb.from('staff_permissions').select('user_id, perm, kind'),
    sb.from('subscriptions').select('id, student_id, status, starts_at, expires_at, duration_days, managed_by, admin_notes, created_at, plan_id'),
    sb.from('subscription_events').select('id, subscription_id, action, old_expires_at, new_expires_at, actor_id, note, at, amount, plan:plans(name_ar, name_en)').order('at', { ascending: false }).limit(1000),
    sb.from('audit_log').select('id, at, actor_id, action, target_kind, target_id, before, after').order('at', { ascending: false }).limit(1000),
    sb.from('platform_settings').select('platform_name, reminder_days, opening_message').maybeSingle(),
    // Phase 10C: tickets and feedback (rows only for tickets.view / feedback.view; none otherwise)
    sb.from('support_tickets').select('id, student_id, subject, status, assigned_to, created_at, updated_at').order('updated_at', { ascending: false }).limit(1000),
    sb.from('support_messages').select('id, ticket_id, author_kind, author_id, body, internal, created_at').order('created_at').limit(5000),
    sb.from('feedback').select('id, student_id, type, rating, body, status, created_at').order('created_at', { ascending: false }).limit(1000),
  ]);
  const firstError = [profiles, staff, perms, subs, events, audit, settings, tickets, messages, feedback].find((r) => r.error);
  if (firstError?.error) throw firstError.error;

  const profileRows = (profiles.data ?? []) as Row[];
  const byId = new Map(profileRows.map((p) => [str(p.id), p]));
  const staffRows = (staff.data ?? []) as Row[];
  const staffIds = new Set(staffRows.map((s) => str(s.user_id)));
  const permRows = (perms.data ?? []) as Row[];

  const staffList: Staff[] = staffRows.map((s) => {
    const id = str(s.user_id);
    const p = byId.get(id);
    const mine = permRows.filter((r) => str(r.user_id) === id);
    return {
      id, role: str(s.role) as StaffRole, name: str(p?.display_name), email: str(p?.email),
      // Phase 10B: public contact details (set by the owner; empty until then — never invented)
      publicName: str(s.public_name), whatsapp: str(s.whatsapp), hours: str(s.hours), available: s.available === true,
      grants: mine.filter((r) => r.kind === 'grant').map((r) => str(r.perm) as PermKey),
      denies: mine.filter((r) => r.kind === 'deny').map((r) => str(r.perm) as PermKey),
      active: Boolean(s.active), createdAt: str(s.created_at),
    };
  });

  const students: Student[] = profileRows.filter((p) => !staffIds.has(str(p.id))).map((p) => ({
    id: str(p.id), name: str(p.display_name), email: str(p.email), phone: strOrNull(p.whatsapp),
    status: str(p.status) as Student['status'], suspensionReason: strOrNull(p.suspension_reason),
    createdAt: str(p.created_at), createdBy: p.created_by ? str(p.created_by) : 'self', responsible: strOrNull(p.responsible),
    // Storage and activity tracking start with the library (Phase 6) and Phase 10.
    storageMb: 0, lastActiveAt: null,
  }));

  const subscriptions: Subscription[] = ((subs.data ?? []) as Row[])
    .filter((s) => !staffIds.has(str(s.student_id)))
    .map((s) => ({
      id: str(s.id), studentId: str(s.student_id), status: str(s.status) as Subscription['status'],
      startsAt: strOrNull(s.starts_at), expiresAt: strOrNull(s.expires_at), durationDays: Number(s.duration_days) || 30,
      managedBy: strOrNull(s.managed_by), adminNotes: str(s.admin_notes), createdAt: str(s.created_at), planId: strOrNull(s.plan_id),
    }));

  const ev: SubEvent[] = ((events.data ?? []) as Row[]).map((e) => ({
    id: str(e.id), subscriptionId: str(e.subscription_id), action: str(e.action) as SubEvent['action'],
    oldExpiresAt: strOrNull(e.old_expires_at), newExpiresAt: strOrNull(e.new_expires_at),
    actorId: str(e.actor_id), note: str(e.note), at: str(e.at),
    // Pricing A: the plan and the amount agreed at that moment
    amount: e.amount == null ? null : Number(e.amount),
    planName: (() => { const pl = e.plan as Row | null; return pl ? { ar: str(pl.name_ar), en: str(pl.name_en) } : null; })(),
  })).reverse();

  const au: AuditEntry[] = ((audit.data ?? []) as Row[]).map((a) => ({
    id: str(a.id), at: str(a.at), actorId: str(a.actor_id), action: str(a.action),
    targetKind: str(a.target_kind) as AuditEntry['targetKind'], targetId: str(a.target_id),
    before: (a.before ?? null) as AuditEntry['before'], after: (a.after ?? null) as AuditEntry['after'],
  })).reverse();

  const tk: Ticket[] = ((tickets.data ?? []) as Row[]).map((r) => ({
    id: str(r.id), studentId: str(r.student_id), subject: str(r.subject), status: str(r.status) as Ticket['status'],
    assignedTo: strOrNull(r.assigned_to), createdAt: str(r.created_at), updatedAt: str(r.updated_at),
  }));
  const msgs: TicketMessage[] = ((messages.data ?? []) as Row[]).map((r) => ({
    id: str(r.id), ticketId: str(r.ticket_id), authorKind: str(r.author_kind) as TicketMessage['authorKind'], authorId: str(r.author_id),
    body: str(r.body), internal: r.internal === true, at: str(r.created_at),
  }));
  const fb: Feedback[] = ((feedback.data ?? []) as Row[]).map((r) => ({
    id: str(r.id), studentId: str(r.student_id), type: str(r.type) as Feedback['type'], rating: r.rating == null ? null : Number(r.rating),
    body: str(r.body), status: str(r.status) as Feedback['status'], at: str(r.created_at), allowPublic: false,
  }));

  const st = (settings.data ?? null) as Row | null;
  return {
    ...EMPTY,
    students, subscriptions, events: ev, staff: staffList, audit: au, tickets: tk, messages: msgs, feedback: fb,
    settings: {
      platformName: st ? strOrNull(st.platform_name) : null,
      reminderDays: Array.isArray(st?.reminder_days) ? (st?.reminder_days as number[]) : [7, 3, 1],
      storageQuotaMb: null, openingMessage: st ? str(st.opening_message) : '',
    },
  };
}

/** Database error message ("forbidden", "invalid:days", …) → the 1E error codes. */
export function toAdminError(message: string): AdminError {
  const [code, field] = message.split(':');
  const map: Record<string, AdminErrorCode> = {
    forbidden: 'forbidden', mfa_required: 'forbidden', not_found: 'notFound', invalid: 'invalid', duplicate: 'duplicate', state: 'state',
  };
  return new AdminError(map[code] ?? 'state', field);
}

/** Which call a dispatched action becomes. null = not available in Phase 2. */
type Call = (sb: SupabaseClient, token: string) => Promise<{ error: { message: string } | null }>;
function callFor(a: AdminAction): Call | null {
  const rpc = (fn: string, args: Record<string, unknown>): Call => async (sb) => {
    const { error } = await sb.rpc(fn, args);
    return { error: error ? { message: error.message } : null };
  };
  switch (a.type) {
    case 'student.open': return rpc('admin_open_student', { p_student: a.id });
    case 'student.suspend': return rpc('admin_suspend_student', { p_student: a.id, p_reason: a.reason });
    case 'student.reactivate': return rpc('admin_reactivate_student', { p_student: a.id });
    case 'student.responsible': return rpc('admin_set_responsible', { p_student: a.id, p_staff: a.staffId });
    case 'student.create': return (_sb, token) => adminApi(token, '/api/admin/students', {
      name: a.name, email: a.email, phone: a.phone, responsible: a.responsible, activateDays: a.activateDays,
    });
    case 'sub.create': return rpc('admin_sub_create', { p_student: a.studentId, p_days: a.durationDays, p_note: a.note });
    case 'sub.activate': return a.planId ? rpc('admin_sub_activate_plan', { p_sub: a.id, p_plan: a.planId, p_code: a.coupon ?? '', p_note: a.note }) : rpc('admin_sub_activate', { p_sub: a.id, p_days: a.durationDays, p_note: a.note });
    case 'sub.renew': return a.planId ? rpc('admin_sub_renew_plan', { p_sub: a.id, p_plan: a.planId, p_code: a.coupon ?? '', p_note: a.note }) : rpc('admin_sub_renew', { p_sub: a.id, p_days: a.durationDays, p_note: a.note });
    case 'sub.extend': return rpc('admin_sub_extend', { p_sub: a.id, p_days: a.days, p_note: a.note });
    case 'sub.suspend': return rpc('admin_sub_suspend', { p_sub: a.id, p_note: a.note });
    case 'sub.deactivate': return rpc('admin_sub_deactivate', { p_sub: a.id, p_note: a.note });
    case 'sub.note': return rpc('admin_sub_note', { p_sub: a.id, p_note: a.note });
    case 'staff.create': return (_sb, token) => adminApi(token, '/api/admin/staff', { name: a.name, email: a.email, role: a.role });
    case 'staff.permissions': return rpc('admin_staff_permissions', { p_staff: a.id, p_grants: a.grants, p_denies: a.denies });
    case 'staff.active': return rpc('admin_staff_active', { p_staff: a.id, p_active: a.active });
    case 'settings.update': return rpc('admin_settings_update', { p_platform_name: a.platformName, p_reminder_days: a.reminderDays });
    // Phase 10B: WhatsApp contact
    case 'contact.update': return rpc('admin_contact_update', { p_staff: a.staffId, p_public_name: a.publicName, p_whatsapp: a.whatsapp, p_hours: a.hours, p_available: a.available });
    case 'contact.availability': return rpc('admin_contact_availability', { p_staff: a.staffId, p_available: a.available });
    case 'contact.message': return rpc('admin_contact_message', { p_message: a.openingMessage });
    // Phase 10C: tickets and feedback
    case 'ticket.reply': return rpc('admin_ticket_reply', { p_ticket: a.id, p_body: a.body, p_internal: a.internal });
    case 'ticket.assign': return rpc('admin_ticket_assign', { p_ticket: a.id, p_staff: a.staffId });
    case 'ticket.status': return rpc('admin_ticket_status', { p_ticket: a.id, p_status: a.status });
    case 'feedback.status': return rpc('admin_feedback_status', { p_id: a.id, p_status: a.status });
    default: return null; // student.delete (D-08)
  }
}

export function LiveAdminStoreProvider({ children }: { children: ReactNode }) {
  const { client } = useProductAuth();
  const account = useAccount();
  const { t } = useApp();
  const toast = useToast();
  const now = useNow(30000);
  const [state, setState] = useState<AdminState>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  const reload = useCallback(async () => {
    try {
      const next = await loadState(client);
      setState(next);
    } catch {
      toast.show(t('product.admin.loadError'), 'error');
    } finally {
      setLoaded(true);
    }
  }, [client, t, toast]);

  useEffect(() => { void reload(); }, [reload]);

  const myId = account?.userId ?? '';
  const me = state.staff.find((s) => s.id === myId) ?? null;
  const actor: Actor = me ? { kind: 'staff', staff: me } : { kind: 'student' };

  const dispatch = useCallback((a: AdminAction): DispatchResult => {
    const call = callFor(a);
    if (!call) return { ok: false, error: new AdminError(a.type === 'student.delete' ? 'state' : 'forbidden') };
    let next: AdminState;
    try {
      next = reduce(stateRef.current, actor, a, new Date());
    } catch (e) {
      if (e instanceof AdminError) return { ok: false, error: e };
      throw e;
    }
    // Immediate result on screen (same as 1E); the database result follows.
    if (a.type !== 'student.open') setState(next);
    void (async () => {
      const { data } = await client.auth.getSession();
      const token = data.session?.access_token ?? '';
      const { error } = await call(client, token);
      if (error) toast.show(t(`admin.errors.${toAdminError(error.message).code}`), 'error');
      if (a.type !== 'student.open' || error) await reload();
    })();
    return { ok: true };
  }, [actor, client, reload, t, toast]);

  const value = useMemo<AdminStore>(() => ({
    state, now, actorId: myId, actor, me,
    setActor: () => undefined, // no "act as" on real data
    can: (k: PermKey) => can(actor, k),
    dispatch,
    reset: () => { void reload(); },
    hasLinked: false,
  }), [state, now, myId, actor, me, dispatch, reload]);

  if (!loaded) return null;
  return <AdminStoreContext.Provider value={value}>{children}</AdminStoreContext.Provider>;
}
