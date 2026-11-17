import type { Announcement, Lecture, NoticeCategory, NotifySettings, NotifySources, Reminder, ReminderTarget } from '../courses/api';
import { addDaysKey, dayKey, startOfWeekKey } from '../../../src/lib/tz';
import { appHref } from '../../../src/features/app/nav';
import { isIsoDate } from '../courses/model';
import { isOpen, taskDeadline } from '../planning/model';
import { isHm, wallInstant } from '../schedule/model';
import { sessionsIn, weekRange } from '../focus/model';

/**
 * Phase 8A pure rules (no React, no network) — unit-tested by tests/product/unit-notify.mjs.
 * Q-57 (a): every notification is COMPUTED here from the student's own records each time the
 * page looks (every 30 seconds); only "read" / "hidden" is stored, under the notification's key.
 * A key names the thing and the moment it is about (a task and its deadline, an exam and the
 * day threshold…), so a changed deadline or a new threshold is a new, unread notification.
 */

export const CATEGORIES: readonly NoticeCategory[] = ['tasks', 'lectures', 'exams', 'review', 'reminders', 'planning', 'achievements'];
/** Shown always (the student cannot turn them off). */
export const ALWAYS = ['subscription', 'announcements', 'support'] as const;
export type Category = NoticeCategory | (typeof ALWAYS)[number];

export const KINDS = [
  'task_due', 'task_late', 'lecture_soon', 'exam_soon', 'review_due', 'reminder',
  'plan_missing', 'semester_end', 'goal_done', 'study_goal', 'sub_expiring', 'sub_readonly', 'announcement',
  'ticket_reply', // Phase 11E (Q-107 a)
  'deletion_staff', 'deletion_rejected', // Phase 11H (decision D)
] as const;
export type NoticeKind = (typeof KINDS)[number];
export const CATEGORY_OF: Record<NoticeKind, Category> = {
  task_due: 'tasks', task_late: 'tasks', lecture_soon: 'lectures', exam_soon: 'exams', review_due: 'review', reminder: 'reminders',
  plan_missing: 'planning', semester_end: 'planning', goal_done: 'achievements', study_goal: 'achievements',
  sub_expiring: 'subscription', sub_readonly: 'subscription', announcement: 'announcements',
  ticket_reply: 'support', deletion_staff: 'support', deletion_rejected: 'support',
};
export type Tone = 'info' | 'warning' | 'danger' | 'success';

export interface Notice {
  key: string; kind: NoticeKind; category: Category;
  /** when it became relevant (ISO); the list is newest first */
  at: string;
  /** the item's own title (the student's text), or '' */
  title: string;
  courseName: string;
  /** days left / minutes / count, depending on the kind */
  n: number;
  /** the moment the notification is about (deadline, start, expiry), ISO, or '' */
  when: string;
  href: string;
  tone: Tone;
  lecture?: Lecture;
  announcement?: Announcement;
  /** a reminder's own note */
  note?: string;
  read: boolean; hidden: boolean;
}

export interface BuildInput {
  sources: NotifySources; now: Date; zone: string; weekStart: number;
  /** the subscription's end (the session), or null */
  expiresAt: string | null;
}

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** A late task is reminded about for 30 days after its deadline; a passed reminder too. */
export const LATE_DAYS = 30;
/** A goal done (or the week's study goal reached) stays an achievement for 7 days. */
export const ACHIEVEMENT_DAYS = 7;
/** The semester-end notice starts 7 days before its last day. */
export const SEMESTER_END_DAYS = 7;

const enabled = (s: NotifySettings, c: Category): boolean => (ALWAYS as readonly string[]).includes(c) || !s.disabled.includes(c as NoticeCategory);
const daysLeft = (ms: number): number => Math.max(0, Math.ceil(ms / DAY));
/** The smallest threshold (in days) the time left is within, or null. */
export function threshold(msLeft: number, days: number[]): number | null {
  const sorted = [...new Set(days)].filter((d) => d > 0).sort((a, b) => a - b);
  return sorted.find((d) => msLeft <= d * DAY) ?? null;
}

/** All notifications, newest first; hidden ones are flagged (the page leaves them out). */
export function buildNotices(i: BuildInput): Notice[] {
  const { sources: s, now, zone } = i;
  const t = now.getTime();
  const today = dayKey(now, zone);
  const set = s.settings;
  const states = new Map(s.states.map((x) => [x.key, x]));
  const courseName = (id: string | null) => (id ? s.courses.find((c) => c.id === id)?.name ?? '' : '');
  const out: Notice[] = [];
  const push = (n: Omit<Notice, 'category' | 'read' | 'hidden'>) => {
    const category = CATEGORY_OF[n.kind];
    if (!enabled(set, category)) return;
    if (new Date(n.at).getTime() > t) return;
    const st = states.get(n.key);
    out.push({ ...n, category, read: Boolean(st?.readAt), hidden: Boolean(st?.hiddenAt) });
  };

  // tasks: due within the chosen hours, then late (for 30 days)
  for (const x of s.tasks) {
    if (!isOpen(x)) continue;
    const d = taskDeadline(x);
    if (d === null) continue;
    const when = new Date(d).toISOString();
    const base = { title: x.title, courseName: courseName(x.courseId), when, href: appHref('tasks', x.id) };
    if (d > t && d - t <= set.taskHours * HOUR) push({ ...base, key: `task:${x.id}:due:${when}`, kind: 'task_due', at: new Date(d - set.taskHours * HOUR).toISOString(), n: Math.ceil((d - t) / HOUR), tone: 'warning' });
    else if (d <= t && t - d <= LATE_DAYS * DAY) push({ ...base, key: `task:${x.id}:late:${when}`, kind: 'task_late', at: when, n: Math.floor((t - d) / DAY), tone: 'danger' });
  }

  // lectures: from the chosen minutes before until they end
  for (const l of s.lectures) {
    if (l.cancelledAt) continue;
    const start = new Date(l.startsAt).getTime();
    const end = start + l.durationMinutes * MIN;
    if (t >= start - set.lectureMinutes * MIN && t < end) {
      push({ key: `lecture:${l.id}:${l.startsAt}`, kind: 'lecture_soon', at: new Date(start - set.lectureMinutes * MIN).toISOString(), title: l.title, courseName: courseName(l.courseId),
        n: Math.max(0, Math.ceil((start - t) / MIN)), when: l.startsAt, href: appHref('lectures', l.id), tone: 'info', lecture: l });
    }
  }

  // exams: one notification per day threshold (e.g. 7, 3, 1 days before), the latest one only
  for (const x of s.exams) {
    const start = new Date(x.startsAt).getTime();
    if (start <= t) continue;
    const d = threshold(start - t, set.examDays);
    if (d === null) continue;
    push({ key: `exam:${x.id}:${d}:${x.startsAt}`, kind: 'exam_soon', at: new Date(start - d * DAY).toISOString(), title: x.title, courseName: courseName(x.courseId),
      n: daysLeft(start - t), when: x.startsAt, href: appHref('exams', x.id), tone: d <= 1 ? 'danger' : 'warning' });
  }

  // cards due: one per day
  if (s.dueCards > 0) {
    push({ key: `review:${today}`, kind: 'review_due', at: wallInstant(today, '00:00', zone).toISOString(), title: '', courseName: '', n: s.dueCards, when: '', href: appHref('review'), tone: 'info' });
  }

  // her reminders, from their time (for 30 days)
  for (const r of s.reminders) {
    const at = new Date(r.remindAt).getTime();
    if (at > t || t - at > LATE_DAYS * DAY) continue;
    const target = reminderItem(r, s.reminderItems);
    push({ key: `reminder:${r.id}:${r.remindAt}`, kind: 'reminder', at: r.remindAt, title: target?.title ?? '', courseName: courseName(target?.courseId ?? null),
      n: 0, when: r.remindAt, href: target?.href ?? appHref('notifications', 'reminders'), tone: 'info', note: r.note });
  }

  // planning: no weekly plan for this week (during a semester); the semester ends within 7 days
  const sem = s.semesters.find((x) => x.startsOn <= today && today <= x.endsOn);
  if (sem) {
    const week = startOfWeekKey(today, i.weekStart);
    if (!s.planWeeks.includes(week)) {
      push({ key: `plan:${week}`, kind: 'plan_missing', at: wallInstant(week, '00:00', zone).toISOString(), title: '', courseName: '', n: 0, when: '', href: appHref('planner', 'week'), tone: 'info' });
    }
    const from = addDaysKey(sem.endsOn, -SEMESTER_END_DAYS);
    if (today >= from) {
      const left = Math.round((wallInstant(sem.endsOn, '00:00', zone).getTime() - wallInstant(today, '00:00', zone).getTime()) / DAY);
      push({ key: `semester:${sem.id}:${sem.endsOn}`, kind: 'semester_end', at: wallInstant(from < sem.startsOn ? sem.startsOn : from, '00:00', zone).toISOString(),
        title: sem.name, courseName: '', n: left, when: sem.endsOn, href: appHref('planner'), tone: 'info' });
    }
  }

  // achievements: a goal done in the last 7 days; this week's study goal reached
  for (const g of s.goals) {
    if (!g.done || !g.doneAt || t - new Date(g.doneAt).getTime() > ACHIEVEMENT_DAYS * DAY) continue;
    push({ key: `goal:${g.id}`, kind: 'goal_done', at: g.doneAt, title: g.title, courseName: courseName(g.courseId), n: 0, when: g.doneAt, href: appHref('planner', 'goals'), tone: 'success' });
  }
  const reached = studyGoalReached(s, today, i.weekStart, zone);
  if (reached) {
    push({ key: `study:${reached.week}`, kind: 'study_goal', at: reached.at, title: '', courseName: '', n: reached.goalMinutes, when: reached.at, href: appHref('focus'), tone: 'success' });
  }

  // the subscription (always on): the owner's reminder days before the end, then read-only
  if (i.expiresAt) {
    const exp = new Date(i.expiresAt).getTime();
    if (t < exp) {
      const d = threshold(exp - t, s.noticeDays);
      if (d !== null) push({ key: `sub:${i.expiresAt}:${d}`, kind: 'sub_expiring', at: new Date(exp - d * DAY).toISOString(), title: '', courseName: '', n: daysLeft(exp - t), when: i.expiresAt, href: appHref('subscription'), tone: d <= 1 ? 'danger' : 'warning' });
    } else {
      push({ key: `sub:ro:${i.expiresAt}`, kind: 'sub_readonly', at: i.expiresAt, title: '', courseName: '', n: 0, when: i.expiresAt, href: appHref('subscription'), tone: 'danger' });
    }
  }

  // Phase 11E (Q-107 a): a reply from the support team the student has not opened yet (always on)
  for (const r of s.ticketReplies ?? []) {
    push({ key: `ticket:${r.id}:reply:${r.at}`, kind: 'ticket_reply', at: r.at, title: r.subject, courseName: '', n: 0, when: r.at, href: `#support/${r.id}`, tone: 'info' });
  }

  // Phase 11H: the administration started a deletion request for her, or rejected hers (always on)
  for (const d of s.deletions ?? []) {
    push({ key: `deletion:${d.id}:${d.kind}`, kind: d.kind === 'staff' ? 'deletion_staff' : 'deletion_rejected', at: d.at, title: d.reason, courseName: '', n: 0, when: d.at, href: '#my-data', tone: d.kind === 'staff' ? 'danger' : 'info' });
  }

  // announcements (always on; the database returns only those running now)
  for (const a of s.announcements) {
    push({ key: `ann:${a.id}`, kind: 'announcement', at: a.startsAt, title: a.title, courseName: '', n: 0, when: a.startsAt, href: appHref('notifications'), tone: 'info', announcement: a });
  }

  return out.sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
}

/** The item a reminder is on (with its title, course and page), or null for a free reminder / a deleted item. */
export function reminderItem(r: Reminder, items: NotifySources['reminderItems']): { title: string; courseId: string | null; href: string; when: string | null } | null {
  if (r.taskId) { const x = items.tasks.find((v) => v.id === r.taskId); return x ? { title: x.title, courseId: x.courseId, href: appHref('tasks', x.id), when: x.dueAt } : null; }
  if (r.examId) { const x = items.exams.find((v) => v.id === r.examId); return x ? { title: x.title, courseId: x.courseId, href: appHref('exams', x.id), when: x.startsAt } : null; }
  if (r.lectureId) { const x = items.lectures.find((v) => v.id === r.lectureId); return x ? { title: x.title, courseId: x.courseId, href: appHref('lectures', x.id), when: x.startsAt } : null; }
  if (r.eventId) { const x = items.events.find((v) => v.id === r.eventId); return x ? { title: x.title, courseId: null, href: appHref('calendar', 'event', x.id), when: x.startsAt } : null; }
  return null;
}
export const targetOf = (r: Reminder): ReminderTarget =>
  r.taskId ? { kind: 'task', id: r.taskId } : r.examId ? { kind: 'exam', id: r.examId } : r.lectureId ? { kind: 'lecture', id: r.lectureId } : r.eventId ? { kind: 'event', id: r.eventId } : null;
export const remindersOn = (list: Reminder[], target: NonNullable<ReminderTarget>): Reminder[] =>
  list.filter((r) => { const x = targetOf(r); return x?.kind === target.kind && x.id === target.id; }).sort((a, b) => a.remindAt.localeCompare(b.remindAt));

/** When this week's study sessions (finished) first add up to the weekly goal, or null. */
export function studyGoalReached(s: Pick<NotifySources, 'sessions' | 'weeklyGoalMinutes'>, today: string, weekStart: number, zone: string): { week: string; at: string; goalMinutes: number } | null {
  if (!s.weeklyGoalMinutes) return null;
  const range = weekRange(today, weekStart);
  const list = sessionsIn(s.sessions, range.from, range.to, zone).filter((x) => x.endedAt).sort((a, b) => String(a.endedAt).localeCompare(String(b.endedAt)));
  let sum = 0;
  for (const x of list) {
    sum += x.activeSeconds;
    if (sum >= s.weeklyGoalMinutes * 60) return { week: range.from, at: new Date(String(x.endedAt)).toISOString(), goalMinutes: s.weeklyGoalMinutes };
  }
  return null;
}

export const shown = (list: Notice[]): Notice[] => list.filter((n) => !n.hidden);
export const unreadOf = (list: Notice[]): Notice[] => list.filter((n) => !n.hidden && !n.read);
/** Announcements for the home banner: running and not hidden. */
export const homeAnnouncements = (list: Notice[]): Notice[] => list.filter((n) => n.kind === 'announcement' && !n.hidden);

/** Q-58 (a): what the browser may alert about now — unread, new in the last 15 minutes, not alerted yet in this tab. */
export const POP_WINDOW_MIN = 15;
export function popCandidates(list: Notice[], now: Date, seen: ReadonlySet<string>): Notice[] {
  const t = now.getTime();
  return list.filter((n) => !n.read && !n.hidden && !seen.has(n.key) && t - new Date(n.at).getTime() <= POP_WINDOW_MIN * MIN);
}

// ------------------------------------------------------------------ the settings form

export type Errors<K extends string> = Partial<Record<K, string>>;
export interface SettingsDraft { disabled: NoticeCategory[]; lectureMinutes: string; taskHours: string; examDays: string; browser: boolean; quietOn: boolean; quietFrom: string; quietTo: string }
export const draftOfSettings = (s: NotifySettings): SettingsDraft => ({
  disabled: [...s.disabled], lectureMinutes: String(s.lectureMinutes), taskHours: String(s.taskHours), examDays: [...s.examDays].sort((a, b) => b - a).join(', '), browser: s.browser,
  quietOn: s.quietOn, quietFrom: hmOf(s.quietFrom), quietTo: hmOf(s.quietTo),
});
/** Phase 11E: minutes of the day ↔ "HH:MM" (the time inputs). */
export const hmOf = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const minutesOf = (hm: string): number | null => (/^([01]\d|2[0-3]):[0-5]\d$/.test(hm) ? Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)) : null);
/** Western digits for Arabic-Indic (U+0660…) and Persian (U+06F0…) ones. */
export const westernDigits = (v: string): string => v.replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
const wholeIn = (v: string, lo: number, hi: number): number | null => {
  const s = westernDigits(v).trim();
  if (!/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n >= lo && n <= hi ? n : null;
};
/** "7, 3, 1" (also with the Arabic comma or spaces) → [7, 3, 1] (1–5 different days, each 1–30), or null. */
export function parseDays(v: string): number[] | null {
  const parts = westernDigits(v).split(/[\s,;\u060c\u061b]+/).filter(Boolean);
  if (!parts.length || parts.length > 5) return null;
  const out: number[] = [];
  for (const p of parts) {
    const n = wholeIn(p, 1, 30);
    if (n === null || out.includes(n)) return null;
    out.push(n);
  }
  return out.sort((a, b) => b - a);
}
export function settingsErrors(d: SettingsDraft): Errors<'lectureMinutes' | 'taskHours' | 'examDays' | 'quietFrom' | 'quietTo'> {
  const e: Errors<'lectureMinutes' | 'taskHours' | 'examDays' | 'quietFrom' | 'quietTo'> = {};
  if (d.quietOn && minutesOf(d.quietFrom) === null) e.quietFrom = 'quietTime';
  if (d.quietOn && minutesOf(d.quietTo) === null) e.quietTo = 'quietTime';
  if (wholeIn(d.lectureMinutes, 5, 120) === null) e.lectureMinutes = 'lectureMinutes';
  if (wholeIn(d.taskHours, 1, 168) === null) e.taskHours = 'taskHours';
  if (!parseDays(d.examDays)) e.examDays = 'examDays';
  return e;
}
export const settingsOf = (d: SettingsDraft): Omit<NotifySettings, 'id'> => ({
  disabled: CATEGORIES.filter((c) => d.disabled.includes(c)), lectureMinutes: wholeIn(d.lectureMinutes, 5, 120) ?? 15,
  taskHours: wholeIn(d.taskHours, 1, 168) ?? 24, examDays: parseDays(d.examDays) ?? [7, 3, 1], browser: d.browser,
  quietOn: d.quietOn, quietFrom: minutesOf(d.quietFrom) ?? 1380, quietTo: minutesOf(d.quietTo) ?? 420,
});

// ------------------------------------------------------------------ the reminder form

export const NOTE_MAX = 500;
/** A reminder can be set up to two years ahead (the database's limit). */
export const REMIND_MAX_DAYS = 730;
export interface ReminderDraft { date: string; time: string; note: string }
/** The default: in one hour, on the next quarter hour, in the student's zone. */
export function defaultReminderDraft(now: Date, zone: string): ReminderDraft {
  const t = new Date(Math.ceil((now.getTime() + HOUR) / (15 * MIN)) * 15 * MIN);
  const day = dayKey(t, zone);
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t);
  const hh = p.find((x) => x.type === 'hour')?.value ?? '09';
  const mm = p.find((x) => x.type === 'minute')?.value ?? '00';
  return { date: day, time: `${hh}:${mm}`, note: '' };
}
export function reminderErrors(d: ReminderDraft, free: boolean, now: Date, zone: string): Errors<'date' | 'time' | 'note'> {
  const e: Errors<'date' | 'time' | 'note'> = {};
  if (!isIsoDate(d.date)) e.date = 'date';
  if (!isHm(d.time)) e.time = 'time';
  if (d.note.length > NOTE_MAX) e.note = 'noteLong';
  else if (free && !d.note.trim()) e.note = 'noteRequired';
  if (!e.date && !e.time) {
    const at = wallInstant(d.date, d.time, zone).getTime();
    if (at <= now.getTime()) e.time = 'past';
    else if (at > now.getTime() + REMIND_MAX_DAYS * DAY) e.date = 'far';
  }
  return e;
}
export const reminderInstant = (d: ReminderDraft, zone: string): string => wallInstant(d.date, d.time, zone).toISOString();
export function draftOfReminder(r: Reminder, zone: string): ReminderDraft {
  const at = new Date(r.remindAt);
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  return { date: dayKey(at, zone), time: `${p.find((x) => x.type === 'hour')?.value ?? '00'}:${p.find((x) => x.type === 'minute')?.value ?? '00'}`, note: r.note };
}

/** Her reminders split into the coming and the passed ones (the coming first by time, the passed newest first). */
export function splitReminders(list: Reminder[], now: Date): { coming: Reminder[]; passed: Reminder[] } {
  const t = now.getTime();
  return {
    coming: list.filter((r) => new Date(r.remindAt).getTime() > t).sort((a, b) => a.remindAt.localeCompare(b.remindAt)),
    passed: list.filter((r) => new Date(r.remindAt).getTime() <= t).sort((a, b) => b.remindAt.localeCompare(a.remindAt)),
  };
}
