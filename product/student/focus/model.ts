import type { AcademicData, FocusSettings, FocusSettingsInput, SessionLinks, SessionPause, StudySession } from '../courses/api';
import { addDaysKey, dayKey, startOfWeekKey } from '../../../src/lib/tz';
import { isIsoDate } from '../courses/model';
import { isHm, wallInstant } from '../schedule/model';

/**
 * Phase 4A pure rules (no React, no network) — unit-tested by tests/product/unit-focus.mjs.
 * The server is the source of every time of a timer session (Q-13 a); these functions only read
 * those times to show the clock and the statistics. Actual time = duration minus every pause,
 * break and away gap (Q-15 a). The same formula as private.session_flow() in the database.
 */

export type Errors<K extends string> = Partial<Record<K, string>>;
const ms = (iso: string): number => new Date(iso).getTime();
export const DAY_LIMIT_MS = 24 * 3600 * 1000;
/** The page beats every 30 seconds while a session is open (Q-13 a); the server calls it away after 3 minutes. */
export const BEAT_MS = 30000;
export const AWAY_AFTER_MS = 3 * 60 * 1000;

/** Seconds of pause inside [from, to] (open pauses run until `to`). */
function pausedWithin(pauses: SessionPause[], from: number, to: number): number {
  let sum = 0;
  for (const p of pauses) {
    const a = Math.max(from, ms(p.pausedAt));
    const b = Math.min(to, p.resumedAt ? ms(p.resumedAt) : to);
    if (b > a) sum += b - a;
  }
  return sum / 1000;
}

/**
 * Actual study seconds of a session at `now` (server time): the stored value once finished;
 * otherwise from start to now (at most 24 hours) minus every pause, break and gap.
 */
export function activeSeconds(s: StudySession, pauses: SessionPause[], now: number): number {
  if (s.status === 'finished') return s.activeSeconds;
  const start = ms(s.startedAt);
  const end = Math.min(now, start + DAY_LIMIT_MS);
  return Math.max(0, Math.floor((end - start) / 1000 - pausedWithin(pauses, start, end)));
}

/** Seconds studied in the current focus interval (since the last break, or the start). */
export function focusSeconds(s: StudySession, pauses: SessionPause[], now: number): number {
  const from = ms(s.segmentStartedAt);
  const end = Math.min(now, ms(s.startedAt) + DAY_LIMIT_MS);
  return Math.max(0, Math.floor((end - from) / 1000 - pausedWithin(pauses, from, end)));
}

export const openPause = (pauses: SessionPause[]): SessionPause | null => pauses.find((p) => !p.resumedAt) ?? null;

/** Which break comes after the focus interval number `cycle` (1-based): a long one every N intervals. */
export const breakKindAfter = (cycle: number, every: number): 'short' | 'long' => (every > 0 && cycle > 0 && cycle % every === 0 ? 'long' : 'short');
export const breakMinutes = (kind: 'short' | 'long', f: Pick<FocusSettings, 'shortBreakMinutes' | 'longBreakMinutes'>): number =>
  (kind === 'long' ? f.longBreakMinutes : f.shortBreakMinutes);

export type TimerPhase =
  | { phase: 'focus'; elapsed: number; total: number; remaining: number; over: boolean }
  | { phase: 'break'; kind: 'short' | 'long'; elapsed: number; total: number; remaining: number; over: boolean }
  | { phase: 'paused'; since: string }
  | { phase: 'away'; since: string }
  | { phase: 'finished' };

/**
 * Where the Pomodoro is now. A focus interval lasts `focusMinutes` of actual study (pauses do not
 * move it on); a break lasts its minutes of clock time. `over` = the interval's time is up and the
 * student has not moved on yet (the clock keeps the time honestly: focus still counts, a break does not).
 */
export function timerPhase(s: StudySession, pauses: SessionPause[], f: FocusSettings, now: number): TimerPhase {
  if (s.status === 'finished') return { phase: 'finished' };
  const open = openPause(pauses);
  if (s.status === 'paused' || (s.status !== 'running' && s.status !== 'break')) {
    if (open?.kind === 'away') return { phase: 'away', since: open.pausedAt };
    return { phase: 'paused', since: open?.pausedAt ?? s.lastSeenAt };
  }
  if (s.status === 'break') {
    const kind = breakKindAfter(s.cycles, f.longBreakEvery);
    const total = breakMinutes(kind, f) * 60;
    const elapsed = Math.max(0, Math.floor((now - ms(open?.pausedAt ?? s.lastSeenAt)) / 1000));
    return { phase: 'break', kind, elapsed, total, remaining: Math.max(0, total - elapsed), over: elapsed >= total };
  }
  const total = f.focusMinutes * 60;
  const elapsed = focusSeconds(s, pauses, now);
  return { phase: 'focus', elapsed, total, remaining: Math.max(0, total - elapsed), over: elapsed >= total };
}

/** Clock text for a number of seconds: m:ss under an hour, h:mm:ss above. */
export function clockText(seconds: number): string {
  const v = Math.max(0, Math.floor(seconds));
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  const sec = v % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`;
}

/** Whole minutes of a number of seconds (rounded down: never more than what was studied). */
export const minutesOf = (seconds: number): number => Math.floor(Math.max(0, seconds) / 60);

// ------------------------------------------------------------------ statistics

/** A session belongs to the local day it started on (in the student's display zone). */
export const sessionDay = (s: Pick<StudySession, 'startedAt'>, zone: string): string => dayKey(new Date(s.startedAt), zone);

export interface Totals { seconds: number; plannedMinutes: number; count: number; manualSeconds: number; timerSeconds: number; withPlanSeconds: number }
const zero = (): Totals => ({ seconds: 0, plannedMinutes: 0, count: 0, manualSeconds: 0, timerSeconds: 0, withPlanSeconds: 0 });

/** Finished sessions whose day is within [from, to] (inclusive keys). Open sessions never count. */
export function sessionsIn(sessions: StudySession[], from: string, to: string, zone: string): StudySession[] {
  return sessions.filter((s) => s.status === 'finished' && sessionDay(s, zone) >= from && sessionDay(s, zone) <= to);
}

/**
 * Totals of finished sessions. Planned time is summed only over sessions that had a plan, and the
 * actual time of those same sessions is given beside it, so planned and actual compare like for like.
 */
export function totals(list: StudySession[]): Totals {
  const t = zero();
  for (const s of list) {
    if (s.status !== 'finished') continue;
    t.seconds += s.activeSeconds;
    t.count += 1;
    if (s.source === 'manual') t.manualSeconds += s.activeSeconds; else t.timerSeconds += s.activeSeconds;
    if (s.plannedMinutes !== null) { t.plannedMinutes += s.plannedMinutes; t.withPlanSeconds += s.activeSeconds; }
  }
  return t;
}

export interface Range { from: string; to: string }
export const weekRange = (today: string, weekStart: number): Range => {
  const from = startOfWeekKey(today, weekStart);
  return { from, to: addDaysKey(from, 6) };
};
export const lastDays = (today: string, n: number): string[] => Array.from({ length: n }, (_, i) => addDaysKey(today, i - n + 1));

/** Seconds per local day for the given days (finished sessions only). */
export function secondsByDay(sessions: StudySession[], days: string[], zone: string): Array<{ day: string; seconds: number }> {
  const map = new Map(days.map((d) => [d, 0]));
  for (const s of sessions) {
    if (s.status !== 'finished') continue;
    const k = sessionDay(s, zone);
    if (map.has(k)) map.set(k, (map.get(k) as number) + s.activeSeconds);
  }
  return days.map((day) => ({ day, seconds: map.get(day) ?? 0 }));
}

/** How the time splits across courses (null = no course), largest first, with each share of the total. */
export function byCourse(list: StudySession[]): Array<{ courseId: string | null; seconds: number; share: number }> {
  const map = new Map<string | null, number>();
  let total = 0;
  for (const s of list) {
    if (s.status !== 'finished' || s.activeSeconds <= 0) continue;
    map.set(s.courseId, (map.get(s.courseId) ?? 0) + s.activeSeconds);
    total += s.activeSeconds;
  }
  return [...map.entries()].map(([courseId, seconds]) => ({ courseId, seconds, share: total ? seconds / total : 0 }))
    .sort((a, b) => b.seconds - a.seconds || String(a.courseId).localeCompare(String(b.courseId)));
}

/** Progress towards a goal in minutes (null = no goal). Can pass 1: the screens cap the bar, not the number. */
export const goalRatio = (seconds: number, goalMinutes: number | null): number | null => (goalMinutes ? seconds / 60 / goalMinutes : null);

export type SessionWhen = 'today' | 'week' | 'month' | 'all';
export const SESSION_WHEN: SessionWhen[] = ['today', 'week', 'month', 'all'];
export interface SessionFilter { when: SessionWhen; courseId: string; source: 'all' | 'timer' | 'manual' }
export interface Scope { today: string; weekStart: number; zone: string }

export function rangeOf(when: SessionWhen, s: Scope): Range | null {
  if (when === 'today') return { from: s.today, to: s.today };
  if (when === 'week') return weekRange(s.today, s.weekStart);
  if (when === 'month') return { from: `${s.today.slice(0, 7)}-01`, to: `${s.today.slice(0, 7)}-31` };
  return null;
}

/** The history: finished sessions matching the filter, newest first. courseId 'none' = sessions without a course. */
export function filterSessions(sessions: StudySession[], f: SessionFilter, s: Scope): StudySession[] {
  const r = rangeOf(f.when, s);
  return sessions.filter((x) => x.status === 'finished'
    && (!r || (sessionDay(x, s.zone) >= r.from && sessionDay(x, s.zone) <= r.to))
    && (!f.courseId || (f.courseId === 'none' ? x.courseId === null : x.courseId === f.courseId))
    && (f.source === 'all' || x.source === f.source))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

// ------------------------------------------------------------------ links

export type LinkKind = 'none' | 'lecture' | 'task' | 'exam';
export const LINK_KINDS: LinkKind[] = ['none', 'lecture', 'task', 'exam'];
export const linkKindOf = (l: Pick<SessionLinks, 'lectureId' | 'taskId' | 'examId'>): LinkKind => (l.lectureId ? 'lecture' : l.taskId ? 'task' : l.examId ? 'exam' : 'none');

/** What a session can be linked to inside a course (or, for tasks, without a course). */
export function linkChoices(data: Pick<AcademicData, 'lectures' | 'tasks' | 'exams'>, kind: LinkKind, courseId: string | null, keepId?: string | null): Array<{ id: string; at: string | null }> {
  if (kind === 'lecture') {
    return data.lectures.filter((l) => l.courseId === courseId && (!l.cancelledAt || l.id === keepId))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((l) => ({ id: l.id, at: l.startsAt }));
  }
  if (kind === 'task') {
    return data.tasks.filter((t) => t.courseId === courseId && ((t.status !== 'done' && !t.archivedAt) || t.id === keepId))
      .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9')).map((t) => ({ id: t.id, at: t.dueAt }));
  }
  if (kind === 'exam') {
    return data.exams.filter((x) => x.courseId === courseId).sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((x) => ({ id: x.id, at: x.startsAt }));
  }
  return [];
}

/** Links from a start route (#app/focus/start/:kind/:id): the item brings its course. */
export function linksFromRoute(data: Pick<AcademicData, 'lectures' | 'tasks' | 'exams'>, kind: string | undefined, id: string | undefined): SessionLinks | null {
  if (!id) return null;
  if (kind === 'lecture') { const l = data.lectures.find((x) => x.id === id); return l ? { courseId: l.courseId, lectureId: l.id, taskId: null, examId: null } : null; }
  if (kind === 'task') { const t = data.tasks.find((x) => x.id === id); return t ? { courseId: t.courseId, lectureId: null, taskId: t.id, examId: null } : null; }
  if (kind === 'exam') { const e = data.exams.find((x) => x.id === id); return e ? { courseId: e.courseId, lectureId: null, taskId: null, examId: e.id } : null; }
  if (kind === 'course') return { courseId: id, lectureId: null, taskId: null, examId: null };
  return null;
}

export const noLinks = (): SessionLinks => ({ courseId: null, lectureId: null, taskId: null, examId: null });
/** Links for a kind + item id; the item's course wins (the database does the same). */
export function linksOf(courseId: string, kind: LinkKind, itemId: string): SessionLinks {
  return { courseId: courseId || null, lectureId: kind === 'lecture' && itemId ? itemId : null, taskId: kind === 'task' && itemId ? itemId : null, examId: kind === 'exam' && itemId ? itemId : null };
}

// ------------------------------------------------------------------ forms

const intIn = (v: string, lo: number, hi: number): boolean => /^\d{1,5}$/.test(v.trim()) && Number(v) >= lo && Number(v) <= hi;

export interface SettingsDraft { focus: string; shortBreak: string; longBreak: string; every: string; sound: boolean; autoContinue: boolean; keepScreenOn: boolean; dailyGoal: string; weeklyGoal: string }
export const settingsDraftOf = (f: FocusSettings): SettingsDraft => ({
  focus: String(f.focusMinutes), shortBreak: String(f.shortBreakMinutes), longBreak: String(f.longBreakMinutes), every: String(f.longBreakEvery),
  sound: f.sound, autoContinue: f.autoContinue, keepScreenOn: f.keepScreenOn,
  dailyGoal: f.dailyGoalMinutes === null ? '' : String(f.dailyGoalMinutes), weeklyGoal: f.weeklyGoalMinutes === null ? '' : String(f.weeklyGoalMinutes),
});
/** Error values are text keys under product.student.focus.v. Same ranges as the database. */
export function validateSettings(d: SettingsDraft): Errors<'focus' | 'shortBreak' | 'longBreak' | 'every' | 'dailyGoal' | 'weeklyGoal'> {
  const e: Errors<'focus' | 'shortBreak' | 'longBreak' | 'every' | 'dailyGoal' | 'weeklyGoal'> = {};
  if (!intIn(d.focus, 5, 180)) e.focus = 'focus';
  if (!intIn(d.shortBreak, 1, 60)) e.shortBreak = 'shortBreak';
  if (!intIn(d.longBreak, 1, 90)) e.longBreak = 'longBreak';
  if (!intIn(d.every, 1, 12)) e.every = 'every';
  if (d.dailyGoal.trim() && !intIn(d.dailyGoal, 10, 1440)) e.dailyGoal = 'dailyGoal';
  if (d.weeklyGoal.trim() && !intIn(d.weeklyGoal, 30, 10080)) e.weeklyGoal = 'weeklyGoal';
  return e;
}
export const settingsOf = (d: SettingsDraft): FocusSettingsInput => ({
  focusMinutes: Number(d.focus), shortBreakMinutes: Number(d.shortBreak), longBreakMinutes: Number(d.longBreak), longBreakEvery: Number(d.every),
  sound: d.sound, autoContinue: d.autoContinue, keepScreenOn: d.keepScreenOn,
  dailyGoalMinutes: d.dailyGoal.trim() ? Number(d.dailyGoal) : null, weeklyGoalMinutes: d.weeklyGoal.trim() ? Number(d.weeklyGoal) : null,
});

/** Planned minutes typed when starting (empty = no plan). */
export const validPlanned = (v: string): boolean => !v.trim() || intIn(v, 1, 720);

export interface ManualDraft { date: string; time: string; minutes: string; courseId: string; linkKind: LinkKind; linkId: string; note: string }
/**
 * Q-14 (a): a manual session — a start (date + time in the student's zone) and a length of
 * 1–720 minutes, ending no later than now. Overlaps with other sessions are refused by the database.
 */
export function validateManual(d: ManualDraft, now: Date, zone: string): Errors<'date' | 'time' | 'minutes' | 'note' | 'linkId'> {
  const e: Errors<'date' | 'time' | 'minutes' | 'note' | 'linkId'> = {};
  if (!d.date) e.date = 'required'; else if (!isIsoDate(d.date)) e.date = 'date';
  if (!d.time) e.time = 'required'; else if (!isHm(d.time)) e.time = 'time';
  if (!intIn(d.minutes, 1, 720)) e.minutes = 'minutes';
  if (d.note.length > 2000) e.note = 'tooLong';
  if (d.linkKind !== 'none' && !d.linkId) e.linkId = 'pickItem';
  if (!e.date && !e.time && !e.minutes) {
    const end = wallInstant(d.date, d.time, zone).getTime() + Number(d.minutes) * 60000;
    if (end > now.getTime()) e.minutes = 'future';
  }
  return e;
}
export function manualRange(d: Pick<ManualDraft, 'date' | 'time' | 'minutes'>, zone: string): { startedAt: string; endedAt: string } {
  const start = wallInstant(d.date, d.time, zone);
  return { startedAt: start.toISOString(), endedAt: new Date(start.getTime() + Number(d.minutes) * 60000).toISOString() };
}

/** Server clock: the offset of the server's "now" against the browser's, from a write's updated_at. */
export const clockOffset = (serverIso: string, sentAt: number, receivedAt: number): number => ms(serverIso) - (sentAt + receivedAt) / 2;

