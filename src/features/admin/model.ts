/**
 * Phase 1E — admin dashboard domain model (pure, framework-free).
 *
 * Mirrors the tables planned in the Phase 0 document (§3.2, §3.6, §3.7):
 * students (profiles), subscriptions, subscription_events, support_tickets,
 * support_messages, feedback, staff_members + staff_permissions, audit_logs and
 * platform_settings. In Phase 1 everything lives in memory for one preview
 * session. The same permission keys are what the database will enforce (RLS /
 * server functions) from Phase 2 and Phase 10: this file only decides what the
 * preview shows and refuses; it is not a security boundary.
 */

export type Lang = 'ar' | 'en';
/** Sample text is bilingual; text typed in the preview is a plain string. */
export type Text = string | { ar: string; en: string };
export const txt = (v: Text, lang: Lang): string => (typeof v === 'string' ? v : v[lang]);

export type Role = 'owner' | 'admin' | 'supervisor' | 'student';
export type StaffRole = Exclude<Role, 'student'>;

export const PERMISSIONS = [
  'reports.view',
  'users.view', 'users.create', 'users.suspend', 'users.delete',
  'subscriptions.view', 'subscriptions.manage', 'subscriptions.renew',
  'tickets.view', 'tickets.reply', 'tickets.assign',
  'feedback.view', 'feedback.manage',
  'contact.manage', 'contact.own',
  'staff.manage', 'audit.view', 'settings.manage',
  'library.manage',
  'announcements.manage',
  'pricing.manage',
  'access.exceptional',
] as const;
export type PermKey = typeof PERMISSIONS[number];

/**
 * Owner-only keys: never granted to anyone else (Phase 0 §2.3).
 * Phase 11D (the owner's decision, 2026-11-16): `users.delete` left this list — the owner always holds it and may
 * grant it to an admin or a supervisor, because no account is deleted without an approval from the administration.
 */
export const OWNER_ONLY: PermKey[] = ['staff.manage', 'audit.view', 'settings.manage'];
/** D-05 is pending: nobody, including the owner, gets exceptional content access in Phase 1. */
export const PENDING_DECISION: Partial<Record<PermKey, string>> = { 'access.exceptional': 'D-05' };

/** ✅ in the Phase 0 permission matrix. */
export const ROLE_DEFAULTS: Record<StaffRole, PermKey[]> = {
  owner: PERMISSIONS.filter((k) => !PENDING_DECISION[k]),
  admin: [
    'reports.view', 'users.view', 'users.create', 'users.suspend',
    'subscriptions.view', 'subscriptions.manage', 'subscriptions.renew',
    'tickets.view', 'tickets.reply', 'tickets.assign',
    'feedback.view', 'feedback.manage', 'contact.own',
  ],
  supervisor: ['contact.own'],
};

/** ⚙️ in the matrix: what the owner may grant (or deny) per staff member. */
export const GRANTABLE: Record<StaffRole, PermKey[]> = {
  owner: [],
  admin: [...ROLE_DEFAULTS.admin.filter((k) => k !== 'contact.own'), 'contact.manage', 'library.manage', 'announcements.manage', 'users.delete', 'pricing.manage'],
  supervisor: [
    'reports.view', 'users.view', 'users.create', 'users.suspend',
    'subscriptions.view', 'subscriptions.manage', 'subscriptions.renew',
    'tickets.view', 'tickets.reply', 'tickets.assign',
    'feedback.view', 'feedback.manage',
    'library.manage', 'announcements.manage', 'users.delete', 'pricing.manage',
  ],
};

export type StudentStatus = 'pending' | 'active' | 'suspended';
export type SubStatus = 'pending' | 'active' | 'suspended' | 'deactivated';
/** What the dashboard shows: stored status plus the D-04 time rule. */
export type SubView = 'pending' | 'active' | 'expiring' | 'readOnly' | 'locked' | 'suspended' | 'deactivated';
export type SubAction = 'create' | 'activate' | 'renew' | 'extend' | 'suspend' | 'deactivate' | 'note';
export type TicketStatus = 'open' | 'pending' | 'resolved' | 'closed';
export type FeedbackType = 'rating' | 'suggestion' | 'bug' | 'feature';
export type FeedbackStatus = 'new' | 'reviewed' | 'planned' | 'done' | 'archived';

export interface Student {
  id: string; name: Text; email: string; phone: string | null;
  status: StudentStatus; suspensionReason: Text | null;
  createdAt: string; createdBy: string; responsible: string | null;
  storageMb: number; lastActiveAt: string | null;
  /** The 1C simulated session account (kept in sync with it, never stored here). */
  linked?: boolean;
}
export interface Subscription {
  id: string; studentId: string; status: SubStatus;
  startsAt: string | null; expiresAt: string | null; durationDays: number;
  managedBy: string | null; adminNotes: Text; createdAt: string;
  /** Pricing A (product only): the plan of the subscription, when one was chosen. */
  planId?: string | null;
}
export interface SubEvent {
  id: string; subscriptionId: string; action: SubAction;
  oldExpiresAt: string | null; newExpiresAt: string | null;
  actorId: string; note: string; at: string;
  /** Pricing A (product only): the plan and the amount agreed at that moment (a snapshot). */
  planName?: Text | null; amount?: number | null;
}
export interface Ticket {
  id: string; studentId: string; subject: Text; status: TicketStatus;
  assignedTo: string | null; createdAt: string; updatedAt: string;
}
export interface TicketMessage {
  id: string; ticketId: string; authorKind: 'student' | 'staff'; authorId: string;
  body: Text; internal: boolean; at: string;
}
export interface Feedback {
  id: string; studentId: string; type: FeedbackType; rating: number | null;
  body: Text; status: FeedbackStatus; at: string;
  /** Always false: nothing is published (Phase 0 §3.6). */
  allowPublic: false;
}
export interface Staff {
  id: string; role: StaffRole; name: Text; email: string;
  publicName: Text; whatsapp: string; hours: Text; available: boolean;
  grants: PermKey[]; denies: PermKey[]; active: boolean; createdAt: string;
}
export type AuditValue = string | number | boolean | null;
export interface AuditEntry {
  id: string; at: string; actorId: string; action: string;
  targetKind: 'student' | 'subscription' | 'ticket' | 'feedback' | 'staff' | 'settings' | 'library';
  targetId: string;
  before: Record<string, AuditValue> | null;
  after: Record<string, AuditValue> | null;
}
export interface PlatformSettings {
  /** null → the name from config/brand.ts. */
  platformName: string | null;
  reminderDays: number[];
  /** D-06 pending: shown, not editable. */
  storageQuotaMb: number | null;
  openingMessage: Text;
}
export interface AdminState {
  students: Student[]; subscriptions: Subscription[]; events: SubEvent[];
  tickets: Ticket[]; messages: TicketMessage[]; feedback: Feedback[];
  staff: Staff[]; audit: AuditEntry[]; settings: PlatformSettings; seq: number;
}

export type Actor = { kind: 'staff'; staff: Staff } | { kind: 'student' };

/** Effective permission: role defaults + grants − denies, limited to what the role may hold. */
export function permissionsOf(s: Staff): Set<PermKey> {
  if (!s.active) return new Set();
  if (s.role === 'owner') return new Set(ROLE_DEFAULTS.owner);
  const allowed = new Set<PermKey>([...ROLE_DEFAULTS[s.role], ...GRANTABLE[s.role]]);
  const out = new Set<PermKey>(ROLE_DEFAULTS[s.role]);
  s.grants.forEach((k) => allowed.has(k) && out.add(k));
  s.denies.forEach((k) => out.delete(k));
  return out;
}
export function can(actor: Actor, key: PermKey): boolean {
  return actor.kind === 'staff' && permissionsOf(actor.staff).has(key);
}

// ---------------------------------------------------------------- D-04 view

const DAY = 864e5;
/** Same 72 h rule as lib/access.ts (D-04, fixed — not a setting, D-04c). */
export const READ_ONLY_MS = 72 * 3600 * 1000;

export function subView(s: Subscription, now: Date, soonDays: number): SubView {
  if (s.status !== 'active') return s.status;
  if (!s.expiresAt) return 'pending';
  const end = new Date(s.expiresAt).getTime();
  const t = now.getTime();
  if (t < end) return end - t <= soonDays * DAY ? 'expiring' : 'active';
  return t < end + READ_ONLY_MS ? 'readOnly' : 'locked';
}

// ---------------------------------------------------------------- actions

export type AdminAction =
  | { type: 'student.create'; name: string; email: string; phone: string | null; responsible: string | null; activateDays: number | null }
  | { type: 'student.open'; id: string }
  | { type: 'student.suspend'; id: string; reason: string }
  | { type: 'student.reactivate'; id: string }
  | { type: 'student.delete'; id: string; confirmEmail: string }
  | { type: 'student.responsible'; id: string; staffId: string | null }
  | { type: 'sub.create'; studentId: string; durationDays: number; note: string }
  | { type: 'sub.activate'; id: string; durationDays: number; note: string; /** Pricing A/B (product only) */ planId?: string; coupon?: string }
  | { type: 'sub.renew'; id: string; durationDays: number; note: string; /** Pricing A/B (product only) */ planId?: string; coupon?: string }
  | { type: 'sub.extend'; id: string; days: number; note: string }
  | { type: 'sub.suspend'; id: string; note: string }
  | { type: 'sub.deactivate'; id: string; note: string }
  | { type: 'sub.note'; id: string; note: string }
  | { type: 'ticket.reply'; id: string; body: string; internal: boolean }
  | { type: 'ticket.assign'; id: string; staffId: string | null }
  | { type: 'ticket.status'; id: string; status: TicketStatus }
  | { type: 'feedback.status'; id: string; status: FeedbackStatus }
  | { type: 'staff.create'; name: string; email: string; role: 'admin' | 'supervisor' }
  | { type: 'staff.permissions'; id: string; grants: PermKey[]; denies: PermKey[] }
  | { type: 'staff.active'; id: string; active: boolean }
  | { type: 'contact.update'; staffId: string; publicName: string; whatsapp: string; hours: string; available: boolean }
  | { type: 'contact.availability'; staffId: string; available: boolean }
  | { type: 'contact.message'; openingMessage: string }
  | { type: 'settings.update'; platformName: string | null; reminderDays: number[] };

export type AdminErrorCode = 'forbidden' | 'notFound' | 'invalid' | 'duplicate' | 'state' | 'confirm' | 'linked';
export class AdminError extends Error {
  readonly code: AdminErrorCode;
  readonly field?: string;
  constructor(code: AdminErrorCode, field?: string) { super(code); this.code = code; this.field = field; }
}

/** Required permission per action (the store and the UI read the same table). */
export const ACTION_PERMISSION: Record<AdminAction['type'], PermKey> = {
  'student.create': 'users.create', 'student.open': 'users.view', 'student.suspend': 'users.suspend',
  'student.reactivate': 'users.suspend', 'student.delete': 'users.delete', 'student.responsible': 'users.create',
  'sub.create': 'subscriptions.manage', 'sub.activate': 'subscriptions.manage', 'sub.renew': 'subscriptions.renew',
  'sub.extend': 'subscriptions.renew', 'sub.suspend': 'subscriptions.manage', 'sub.deactivate': 'subscriptions.manage',
  'sub.note': 'subscriptions.manage',
  'ticket.reply': 'tickets.reply', 'ticket.assign': 'tickets.assign', 'ticket.status': 'tickets.reply',
  'feedback.status': 'feedback.manage',
  'staff.create': 'staff.manage', 'staff.permissions': 'staff.manage', 'staff.active': 'staff.manage',
  'contact.update': 'contact.manage', 'contact.availability': 'contact.own', 'contact.message': 'contact.manage',
  'settings.update': 'settings.manage',
};

export const MAX_DAYS = 3650;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[1-9]\d{7,14}$/;
const iso = (d: Date) => d.toISOString();
const plus = (d: Date | string, days: number) => new Date(new Date(d).getTime() + days * DAY).toISOString();

function checkDays(n: number, field = 'days'): void {
  if (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) throw new AdminError('invalid', field);
}
function needText(v: string, field: string, max = 2000): string {
  const s = v.trim();
  if (!s || s.length > max) throw new AdminError('invalid', field);
  return s;
}
export function cleanPhone(v: string): string {
  return v.replace(/[\s-]/g, '');
}

/**
 * Applies one action for one actor. Throws AdminError; never mutates `state`.
 * Every successful action except plain reads appends exactly one audit entry;
 * "student.open" appends an "admin access" entry (Phase 0 §5.3).
 * The audit log has no update or delete action at all (append-only).
 */
export function reduce(state: AdminState, actor: Actor, action: AdminAction, now: Date): AdminState {
  const perm = ACTION_PERMISSION[action.type];
  if (!perm) throw new AdminError('invalid');
  if (!can(actor, perm)) throw new AdminError('forbidden');
  const me = actor.kind === 'staff' ? actor.staff : null;
  if (!me) throw new AdminError('forbidden');

  let seq = state.seq;
  const id = (p: string) => `${p}-${++seq}`;
  const at = iso(now);
  const s: AdminState = { ...state };
  const audit = (targetKind: AuditEntry['targetKind'], targetId: string, act: string, before: AuditEntry['before'], after: AuditEntry['after']) => {
    s.audit = [...s.audit, { id: id('aud'), at, actorId: me.id, action: act, targetKind, targetId, before, after }];
  };
  const student = (sid: string) => {
    const x = s.students.find((v) => v.id === sid);
    if (!x) throw new AdminError('notFound');
    return x;
  };
  const sub = (sid: string) => {
    const x = s.subscriptions.find((v) => v.id === sid);
    if (!x) throw new AdminError('notFound');
    return x;
  };
  const putStudent = (x: Student) => { s.students = s.students.map((v) => (v.id === x.id ? x : v)); };
  const putSub = (x: Subscription) => { s.subscriptions = s.subscriptions.map((v) => (v.id === x.id ? x : v)); };
  const event = (x: Subscription, act: SubAction, oldE: string | null, newE: string | null, note: string) => {
    s.events = [...s.events, { id: id('evt'), subscriptionId: x.id, action: act, oldExpiresAt: oldE, newExpiresAt: newE, actorId: me.id, note, at }];
  };
  const staffById = (sid: string) => {
    const x = s.staff.find((v) => v.id === sid);
    if (!x) throw new AdminError('notFound');
    return x;
  };

  switch (action.type) {
    case 'student.create': {
      const name = needText(action.name, 'name', 120);
      const email = action.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email)) throw new AdminError('invalid', 'email');
      if (s.students.some((v) => v.email === email)) throw new AdminError('duplicate', 'email');
      const phone = action.phone ? cleanPhone(action.phone) : null;
      if (phone && !PHONE_RE.test(phone)) throw new AdminError('invalid', 'phone');
      if (action.responsible) staffById(action.responsible);
      if (action.activateDays !== null) {
        checkDays(action.activateDays, 'activateDays');
        if (!can(actor, 'subscriptions.manage')) throw new AdminError('forbidden');
      }
      const st: Student = { id: id('stu'), name, email, phone: phone ? (phone.startsWith('+') ? phone : `+${phone}`) : null, status: action.activateDays ? 'active' : 'pending', suspensionReason: null, createdAt: at, createdBy: me.id, responsible: action.responsible, storageMb: 0, lastActiveAt: null };
      s.students = [st, ...s.students];
      audit('student', st.id, 'student.create', null, { name, email, status: st.status });
      const active = action.activateDays !== null;
      const sb: Subscription = { id: id('sub'), studentId: st.id, status: active ? 'active' : 'pending', startsAt: active ? at : null, expiresAt: active ? plus(now, action.activateDays!) : null, durationDays: action.activateDays ?? 30, managedBy: me.id, adminNotes: '', createdAt: at };
      s.subscriptions = [sb, ...s.subscriptions];
      event(sb, 'create', null, null, '');
      if (active) event(sb, 'activate', null, sb.expiresAt, '');
      audit('subscription', sb.id, active ? 'sub.activate' : 'sub.create', null, { status: sb.status, expiresAt: sb.expiresAt, durationDays: sb.durationDays });
      break;
    }
    case 'student.open': {
      const st = student(action.id);
      audit('student', st.id, 'student.open', null, null);
      break;
    }
    case 'student.suspend': {
      const st = student(action.id);
      if (st.status === 'suspended') throw new AdminError('state');
      const reason = action.reason.trim().slice(0, 300);
      putStudent({ ...st, status: 'suspended', suspensionReason: reason || null });
      audit('student', st.id, 'student.suspend', { status: st.status }, { status: 'suspended', reason: reason || null });
      break;
    }
    case 'student.reactivate': {
      const st = student(action.id);
      if (st.status === 'active') throw new AdminError('state');
      putStudent({ ...st, status: 'active', suspensionReason: null });
      audit('student', st.id, 'student.reactivate', { status: st.status }, { status: 'active' });
      break;
    }
    case 'student.delete': {
      const st = student(action.id);
      if (st.linked) throw new AdminError('linked');
      if (action.confirmEmail.trim().toLowerCase() !== st.email) throw new AdminError('confirm', 'confirmEmail');
      const subIds = new Set(s.subscriptions.filter((v) => v.studentId === st.id).map((v) => v.id));
      const ticketIds = new Set(s.tickets.filter((v) => v.studentId === st.id).map((v) => v.id));
      s.students = s.students.filter((v) => v.id !== st.id);
      s.subscriptions = s.subscriptions.filter((v) => !subIds.has(v.id));
      s.events = s.events.filter((v) => !subIds.has(v.subscriptionId));
      s.tickets = s.tickets.filter((v) => !ticketIds.has(v.id));
      s.messages = s.messages.filter((v) => !ticketIds.has(v.ticketId));
      s.feedback = s.feedback.filter((v) => v.studentId !== st.id);
      // The audit log keeps the record of the deletion (and earlier entries) — append-only.
      audit('student', st.id, 'student.delete', { email: st.email, status: st.status }, null);
      break;
    }
    case 'student.responsible': {
      const st = student(action.id);
      if (action.staffId) staffById(action.staffId);
      putStudent({ ...st, responsible: action.staffId });
      audit('student', st.id, 'student.responsible', { responsible: st.responsible }, { responsible: action.staffId });
      break;
    }
    case 'sub.create': {
      const st = student(action.studentId);
      checkDays(action.durationDays, 'durationDays');
      if (s.subscriptions.some((v) => v.studentId === st.id && v.status !== 'deactivated')) throw new AdminError('state');
      const sb: Subscription = { id: id('sub'), studentId: st.id, status: 'pending', startsAt: null, expiresAt: null, durationDays: action.durationDays, managedBy: me.id, adminNotes: action.note.trim(), createdAt: at };
      s.subscriptions = [sb, ...s.subscriptions];
      event(sb, 'create', null, null, action.note.trim());
      audit('subscription', sb.id, 'sub.create', null, { status: 'pending', durationDays: sb.durationDays });
      break;
    }
    case 'sub.activate': {
      const sb = sub(action.id);
      checkDays(action.durationDays, 'durationDays');
      if (sb.status !== 'pending' && sb.status !== 'suspended') throw new AdminError('state');
      // A suspended subscription resumes with its remaining time if it has any; otherwise it starts a new period.
      const resume = sb.status === 'suspended' && sb.expiresAt && new Date(sb.expiresAt) > now;
      const expiresAt = resume ? sb.expiresAt : plus(now, action.durationDays);
      const next: Subscription = { ...sb, status: 'active', startsAt: resume ? sb.startsAt : at, expiresAt, durationDays: resume ? sb.durationDays : action.durationDays, managedBy: me.id };
      putSub(next);
      event(next, 'activate', sb.expiresAt, expiresAt, action.note.trim());
      audit('subscription', sb.id, 'sub.activate', { status: sb.status, expiresAt: sb.expiresAt }, { status: 'active', expiresAt });
      const st = student(sb.studentId);
      if (st.status === 'pending') putStudent({ ...st, status: 'active' });
      break;
    }
    case 'sub.renew': {
      const sb = sub(action.id);
      checkDays(action.durationDays, 'durationDays');
      if (sb.status !== 'active') throw new AdminError('state');
      // A new period starts from the later of now and the current end; renewal restores full access (D-04).
      const base = sb.expiresAt && new Date(sb.expiresAt) > now ? sb.expiresAt : at;
      const expiresAt = plus(base, action.durationDays);
      const next: Subscription = { ...sb, startsAt: base, expiresAt, durationDays: action.durationDays, managedBy: me.id };
      putSub(next);
      event(next, 'renew', sb.expiresAt, expiresAt, action.note.trim());
      audit('subscription', sb.id, 'sub.renew', { expiresAt: sb.expiresAt }, { expiresAt, durationDays: action.durationDays });
      break;
    }
    case 'sub.extend': {
      const sb = sub(action.id);
      checkDays(action.days, 'days');
      if (sb.status !== 'active' || !sb.expiresAt) throw new AdminError('state');
      // Extension adds days to the current end date (even if it has passed).
      const expiresAt = plus(sb.expiresAt, action.days);
      putSub({ ...sb, expiresAt, managedBy: me.id });
      event(sb, 'extend', sb.expiresAt, expiresAt, action.note.trim());
      audit('subscription', sb.id, 'sub.extend', { expiresAt: sb.expiresAt }, { expiresAt, days: action.days });
      break;
    }
    case 'sub.suspend': {
      const sb = sub(action.id);
      if (sb.status !== 'active' && sb.status !== 'pending') throw new AdminError('state');
      const st = student(sb.studentId);
      if (st.linked) throw new AdminError('linked');
      putSub({ ...sb, status: 'suspended', managedBy: me.id });
      event(sb, 'suspend', sb.expiresAt, sb.expiresAt, action.note.trim());
      audit('subscription', sb.id, 'sub.suspend', { status: sb.status }, { status: 'suspended' });
      break;
    }
    case 'sub.deactivate': {
      const sb = sub(action.id);
      if (sb.status === 'deactivated') throw new AdminError('state');
      const st = student(sb.studentId);
      if (st.linked) throw new AdminError('linked');
      putSub({ ...sb, status: 'deactivated', managedBy: me.id });
      event(sb, 'deactivate', sb.expiresAt, sb.expiresAt, action.note.trim());
      audit('subscription', sb.id, 'sub.deactivate', { status: sb.status }, { status: 'deactivated' });
      break;
    }
    case 'sub.note': {
      const sb = sub(action.id);
      const note = action.note.trim().slice(0, 1000);
      putSub({ ...sb, adminNotes: note });
      event(sb, 'note', sb.expiresAt, sb.expiresAt, note);
      audit('subscription', sb.id, 'sub.note', { adminNotes: txt(sb.adminNotes, 'en') || null }, { adminNotes: note || null });
      break;
    }
    case 'ticket.reply': {
      const tk = s.tickets.find((v) => v.id === action.id);
      if (!tk) throw new AdminError('notFound');
      if (tk.status === 'closed') throw new AdminError('state');
      const body = needText(action.body, 'body', 4000);
      s.messages = [...s.messages, { id: id('msg'), ticketId: tk.id, authorKind: 'staff', authorId: me.id, body, internal: action.internal, at }];
      // A public reply waits for the student; an internal note leaves the status alone.
      const status: TicketStatus = action.internal ? tk.status : 'pending';
      s.tickets = s.tickets.map((v) => (v.id === tk.id ? { ...v, status, updatedAt: at } : v));
      audit('ticket', tk.id, action.internal ? 'ticket.note' : 'ticket.reply', { status: tk.status }, { status, length: body.length });
      break;
    }
    case 'ticket.assign': {
      const tk = s.tickets.find((v) => v.id === action.id);
      if (!tk) throw new AdminError('notFound');
      if (action.staffId) {
        const target = staffById(action.staffId);
        if (!target.active || !permissionsOf(target).has('tickets.reply')) throw new AdminError('invalid', 'staffId');
      }
      s.tickets = s.tickets.map((v) => (v.id === tk.id ? { ...v, assignedTo: action.staffId, updatedAt: at } : v));
      audit('ticket', tk.id, 'ticket.assign', { assignedTo: tk.assignedTo }, { assignedTo: action.staffId });
      break;
    }
    case 'ticket.status': {
      const tk = s.tickets.find((v) => v.id === action.id);
      if (!tk) throw new AdminError('notFound');
      if (tk.status === action.status) throw new AdminError('state');
      s.tickets = s.tickets.map((v) => (v.id === tk.id ? { ...v, status: action.status, updatedAt: at } : v));
      audit('ticket', tk.id, 'ticket.status', { status: tk.status }, { status: action.status });
      break;
    }
    case 'feedback.status': {
      const fb = s.feedback.find((v) => v.id === action.id);
      if (!fb) throw new AdminError('notFound');
      if (fb.status === action.status) throw new AdminError('state');
      s.feedback = s.feedback.map((v) => (v.id === fb.id ? { ...v, status: action.status } : v));
      audit('feedback', fb.id, 'feedback.status', { status: fb.status }, { status: action.status });
      break;
    }
    case 'staff.create': {
      const name = needText(action.name, 'name', 120);
      const email = action.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email)) throw new AdminError('invalid', 'email');
      if (s.staff.some((v) => v.email === email)) throw new AdminError('duplicate', 'email');
      if (action.role !== 'admin' && action.role !== 'supervisor') throw new AdminError('invalid', 'role');
      const st: Staff = { id: id('stf'), role: action.role, name, email, publicName: name, whatsapp: '', hours: '', available: false, grants: [], denies: [], active: true, createdAt: at };
      s.staff = [...s.staff, st];
      audit('staff', st.id, 'staff.create', null, { name, email, role: st.role });
      break;
    }
    case 'staff.permissions': {
      const st = staffById(action.id);
      if (st.role === 'owner') throw new AdminError('state');
      const allowed = new Set([...ROLE_DEFAULTS[st.role], ...GRANTABLE[st.role]]);
      const bad = [...action.grants, ...action.denies].find((k) => !allowed.has(k) || OWNER_ONLY.includes(k) || PENDING_DECISION[k]);
      if (bad) throw new AdminError('invalid', bad);
      if (action.grants.some((k) => action.denies.includes(k))) throw new AdminError('invalid', 'conflict');
      const grants = [...new Set(action.grants)].filter((k) => !ROLE_DEFAULTS[st.role].includes(k)).sort();
      const denies = [...new Set(action.denies)].filter((k) => ROLE_DEFAULTS[st.role].includes(k)).sort();
      s.staff = s.staff.map((v) => (v.id === st.id ? { ...v, grants, denies } : v));
      audit('staff', st.id, 'staff.permissions', { grants: st.grants.join(','), denies: st.denies.join(',') }, { grants: grants.join(','), denies: denies.join(',') });
      break;
    }
    case 'staff.active': {
      const st = staffById(action.id);
      if (st.role === 'owner' || st.id === me.id) throw new AdminError('state');
      if (st.active === action.active) throw new AdminError('state');
      s.staff = s.staff.map((v) => (v.id === st.id ? { ...v, active: action.active, available: action.active ? v.available : false } : v));
      if (!action.active) s.tickets = s.tickets.map((v) => (v.assignedTo === st.id ? { ...v, assignedTo: null } : v));
      audit('staff', st.id, action.active ? 'staff.activate' : 'staff.deactivate', { active: st.active }, { active: action.active });
      break;
    }
    case 'contact.update': {
      const st = staffById(action.staffId);
      const publicName = needText(action.publicName, 'publicName', 80);
      const wa = cleanPhone(action.whatsapp).replace(/^\+/, '');
      if (wa && !PHONE_RE.test(wa)) throw new AdminError('invalid', 'whatsapp');
      const hours = action.hours.trim().slice(0, 120);
      s.staff = s.staff.map((v) => (v.id === st.id ? { ...v, publicName, whatsapp: wa, hours, available: action.available } : v));
      audit('staff', st.id, 'contact.update', { whatsapp: st.whatsapp || null, available: st.available }, { whatsapp: wa || null, available: action.available });
      break;
    }
    case 'contact.availability': {
      const st = staffById(action.staffId);
      if (st.id !== me.id && !can(actor, 'contact.manage')) throw new AdminError('forbidden');
      s.staff = s.staff.map((v) => (v.id === st.id ? { ...v, available: action.available } : v));
      audit('staff', st.id, 'contact.availability', { available: st.available }, { available: action.available });
      break;
    }
    case 'settings.update': {
      const name = action.platformName?.trim() || null;
      if (name && name.length > 60) throw new AdminError('invalid', 'platformName');
      const days = [...new Set(action.reminderDays)].sort((a, b) => b - a);
      if (!days.length || days.length > 5 || days.some((d) => !Number.isInteger(d) || d < 1 || d > 30)) throw new AdminError('invalid', 'reminderDays');
      const before = s.settings;
      s.settings = { ...before, platformName: name, reminderDays: days };
      audit('settings', 'platform', 'settings.update', { platformName: before.platformName, reminderDays: before.reminderDays.join(',') }, { platformName: name, reminderDays: days.join(',') });
      break;
    }
    case 'contact.message': {
      const openingMessage = action.openingMessage.trim();
      if (!openingMessage || openingMessage.length > 500) throw new AdminError('invalid', 'openingMessage');
      s.settings = { ...s.settings, openingMessage };
      audit('settings', 'contact', 'contact.message', { length: txt(state.settings.openingMessage, 'en').length }, { length: openingMessage.length });
      break;
    }
    default:
      throw new AdminError('invalid');
  }
  s.seq = seq;
  return s;
}
