import data from './seed.json';
import type { AdminState, Feedback, FeedbackStatus, FeedbackType, PermKey, Staff, StaffRole, Student, StudentStatus, SubStatus, Subscription, Text, Ticket, TicketMessage, TicketStatus } from './model';

/** Fictional aggregated usage counts for the overview (labelled sample; no per-student analytics). */
export const FEATURE_USAGE: Array<{ key: string; count: number }> = data.featureUsage;

const DAY = 864e5;
const t = (txt: { ar: string; en: string } | null): Text | null => (txt && (txt.ar || txt.en) ? txt : null);

/**
 * Builds the in-memory dashboard state from seed.json. Dates are offsets from `now`
 * so the D-04 states (expiring, read-only, locked) look the same whenever the preview opens.
 */
export function buildSeed(now: Date): AdminState {
  const at = (days: number | null) => (days === null ? null : new Date(now.getTime() + days * DAY).toISOString());
  const staff: Staff[] = data.staff.map((s) => ({
    id: s.id, role: s.role as StaffRole, name: s.name, email: s.email, publicName: s.name, whatsapp: '',
    hours: t(s.hours) ?? '', available: s.available, grants: s.grants as PermKey[], denies: s.denies as PermKey[], active: true, createdAt: at(s.createdDays)!,
  }));
  const students: Student[] = data.students.map((s) => ({
    id: s.id, name: s.name, email: s.email, phone: s.phone, status: s.status as StudentStatus,
    suspensionReason: s.suspensionReason,
    createdAt: at(s.createdDays)!, createdBy: s.createdBy, responsible: s.responsible, storageMb: s.storageMb, lastActiveAt: at(s.lastActiveDays),
  }));
  const subscriptions: Subscription[] = data.subscriptions.map((s) => {
    const expiresAt = at(s.expiresDays);
    return {
      id: s.id, studentId: s.studentId, status: s.status as SubStatus,
      startsAt: expiresAt ? new Date(new Date(expiresAt).getTime() - s.durationDays * DAY).toISOString() : null,
      expiresAt, durationDays: s.durationDays, managedBy: s.managedBy, adminNotes: t(s.adminNotes) ?? '', createdAt: at(s.createdDays)!,
    };
  });
  const tickets: Ticket[] = [];
  const messages: TicketMessage[] = [];
  data.tickets.forEach((k) => {
    const last = k.msgs[k.msgs.length - 1];
    tickets.push({ id: k.id, studentId: k.studentId, subject: k.subject, status: k.status as TicketStatus, assignedTo: k.assignedTo, createdAt: at(k.createdDays)!, updatedAt: at(last[3] as number)! });
    k.msgs.forEach((m, i) => {
      const [who, body, internal, days] = m as [string, { ar: string; en: string }, boolean, number];
      const staffId = who.startsWith('staff:') ? who.slice(6) : null;
      messages.push({ id: `${k.id}-m${i + 1}`, ticketId: k.id, authorKind: staffId ? 'staff' : 'student', authorId: staffId ?? k.studentId, body, internal, at: at(days)! });
    });
  });
  const feedback: Feedback[] = data.feedback.map((f) => ({
    id: f.id, studentId: f.studentId, type: f.type as FeedbackType, rating: f.rating, body: f.body, status: f.status as FeedbackStatus, at: at(f.days)!, allowPublic: false,
  }));
  return {
    students, subscriptions, events: [], tickets, messages, feedback, staff, audit: [],
    settings: { platformName: null, reminderDays: [...data.settings.reminderDays], storageQuotaMb: null, openingMessage: data.settings.openingMessage },
    seq: 0,
  };
}

