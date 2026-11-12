import type {
  AcademicData, CalEvent, Course, EventKind, EventTemplate, Exam, ExamKind, Freq, Lecture, OccurrenceRow, Priority, Semester, Series, SeriesInput,
  Task, TaskStatus, TaskTemplate, TimeZoneId,
} from '../courses/api';
import { addDaysKey, dayKey, daysBetweenKeys, keyOf, parseKey, startOfWeekKey } from '../../../src/lib/tz';
import { isIsoDate } from '../courses/model';
import { endOf, isHm, minutesOf, wallInstant } from '../schedule/model';

/**
 * Phase 3B-2 pure rules (no React, no network) — unit-tested by tests/product/unit-planning.mjs.
 * Recurrence (Q-8 a), tasks, exams, personal events, the unified calendar and the home page.
 * Day arithmetic uses calendar keys ('YYYY-MM-DD'); wall-clock → instant goes through
 * wallInstant (DST from the browser's zone data), so a 10:00 event stays at 10:00 all year.
 */

export type Errors<K extends string> = Partial<Record<K, string>>;
const DAY_MS = 86400000;

// ------------------------------------------------------------------ recurrence (Q-8 a)

export interface Rule { freq: Freq; interval: number; weekdays: number[]; startsOn: string; untilOn: string | null; count: number | null }

const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Every date of a series, in order, from its first day: daily every N days; weekly every N weeks
 * on the chosen weekdays (weeks start on the student's first day, D-26; the first week is the one
 * holding the start date); monthly every N months on the start date's day — in a month without
 * that day (31st, 29–30 February) on the month's last day. Ends on `untilOn` (inclusive) or after
 * `count` dates. At most `max` dates are returned (one more than allowed tells the caller "too many").
 */
export function occurrenceDates(r: Rule, weekStart: number, max = 501): string[] {
  const out: string[] = [];
  const n = Math.max(1, Math.floor(r.interval || 1));
  const done = (k: string) => (r.untilOn !== null && k > r.untilOn) || (r.count !== null && out.length >= r.count) || out.length >= max;
  const hardStop = addDaysKey(r.startsOn, 800);
  if (!isIsoDate(r.startsOn) || (r.untilOn === null && r.count === null)) return out;
  if (r.freq === 'daily') {
    for (let k = r.startsOn; !done(k) && k <= hardStop; k = addDaysKey(k, n)) out.push(k);
  } else if (r.freq === 'weekly') {
    const days = [...new Set(r.weekdays)].filter((d) => d >= 0 && d <= 6).sort((a, b) => ((a - weekStart + 7) % 7) - ((b - weekStart + 7) % 7));
    if (!days.length) return out;
    for (let week = startOfWeekKey(r.startsOn, weekStart); week <= hardStop; week = addDaysKey(week, 7 * n)) {
      for (const d of days) {
        const k = addDaysKey(week, (d - weekStart + 7) % 7);
        if (k < r.startsOn) continue;
        if (done(k)) return out;
        out.push(k);
      }
    }
  } else {
    const { y, m, d } = parseKey(r.startsOn);
    for (let i = 0; ; i += n) {
      const mm = (m - 1 + i) % 12 + 1;
      const yy = y + Math.floor((m - 1 + i) / 12);
      const k = keyOf(yy, mm, Math.min(d, daysInMonth(yy, mm)));
      if (k > hardStop || done(k)) break;
      out.push(k);
    }
  }
  return out;
}

export interface RuleDraft { freq: Freq | 'none'; interval: string; weekdays: number[]; end: 'until' | 'count'; untilOn: string; count: string }
export const noRule = (): RuleDraft => ({ freq: 'none', interval: '1', weekdays: [], end: 'count', untilOn: '', count: '10' });

/** Error values are text keys under product.student.recurrence.v. Same rules as the database. */
export function validateRule(d: RuleDraft, startsOn: string, weekStart: number): Errors<'interval' | 'weekdays' | 'untilOn' | 'count' | 'start'> {
  const e: Errors<'interval' | 'weekdays' | 'untilOn' | 'count' | 'start'> = {};
  if (d.freq === 'none') return e;
  if (!isIsoDate(startsOn)) e.start = 'needDate';
  if (!/^\d{1,2}$/.test(d.interval.trim()) || Number(d.interval) < 1 || Number(d.interval) > 30) e.interval = 'interval';
  if (d.freq === 'weekly' && !d.weekdays.length) e.weekdays = 'weekdays';
  if (d.end === 'until') {
    if (!d.untilOn) e.untilOn = 'required';
    else if (!isIsoDate(d.untilOn)) e.untilOn = 'date';
    else if (isIsoDate(startsOn) && d.untilOn < startsOn) e.untilOn = 'untilBeforeStart';
    else if (isIsoDate(startsOn) && daysBetweenKeys(startsOn, d.untilOn) > 730) e.untilOn = 'tooFar';
  } else if (!/^\d{1,3}$/.test(d.count.trim()) || Number(d.count) < 1 || Number(d.count) > 500) e.count = 'count';
  if (!Object.keys(e).length && occurrenceDates(ruleOf(d, startsOn), weekStart).length > 500) e[d.end === 'until' ? 'untilOn' : 'count'] = 'tooMany';
  return e;
}

export const ruleOf = (d: RuleDraft, startsOn: string): Rule => ({
  freq: d.freq === 'none' ? 'daily' : d.freq, interval: Number(d.interval) || 1, weekdays: d.freq === 'weekly' ? [...d.weekdays] : [], startsOn,
  untilOn: d.end === 'until' ? d.untilOn : null, count: d.end === 'count' ? Number(d.count) : null,
});
export const ruleDraftOf = (s: Series): RuleDraft => ({
  freq: s.freq, interval: String(s.interval), weekdays: [...s.weekdays], end: s.untilOn ? 'until' : 'count', untilOn: s.untilOn ?? '', count: s.count === null ? '10' : String(s.count),
});
export const ruleOfSeries = (s: Series): Rule => ({ freq: s.freq, interval: s.interval, weekdays: s.weekdays, startsOn: s.startsOn, untilOn: s.untilOn, count: s.count });

/** The dates a save sends: from `fromKey` on, without the dates deleted on their own. */
export const datesToSave = (r: Rule, weekStart: number, fromKey: string, skipped: string[] = []): string[] =>
  occurrenceDates(r, weekStart, 500).filter((k) => k >= fromKey && !skipped.includes(k));

export function seriesInput(kind: 'task' | 'event', r: Rule, timeZone: TimeZoneId, template: TaskTemplate | EventTemplate, id?: string): SeriesInput {
  return { ...(id ? { id } : {}), kind, freq: r.freq, interval: r.interval, weekdays: r.freq === 'weekly' ? r.weekdays : [], startsOn: r.startsOn, untilOn: r.untilOn, count: r.count, timeZone, template: { ...template } };
}

/** Task rows for recurrence_save: due on each date at the template's time, or all day. */
export function taskOccurrences(tpl: TaskTemplate, dates: string[], timeZone: TimeZoneId): OccurrenceRow[] {
  return dates.map((k) => ({
    occurrence_on: k, title: tpl.title.trim(), description: tpl.description, priority: tpl.priority, course_id: tpl.courseId,
    due_at: wallInstant(k, isHm(tpl.time) ? tpl.time : '00:00', timeZone).toISOString(), all_day: !isHm(tpl.time), time_zone: timeZone,
  }));
}
/** Event rows for recurrence_save: the same wall-clock hours on each date (or the whole day). */
export function eventOccurrences(tpl: EventTemplate, dates: string[], timeZone: TimeZoneId): OccurrenceRow[] {
  return dates.map((k) => {
    const { startsAt, endsAt } = tpl.allDay ? allDayRange(k, k, timeZone) : { startsAt: wallInstant(k, tpl.startTime, timeZone).toISOString(), endsAt: wallInstant(k, tpl.endTime, timeZone).toISOString() };
    return { occurrence_on: k, kind: tpl.kind, title: tpl.title.trim(), location: tpl.location.trim(), notes: tpl.notes, starts_at: startsAt, ends_at: endsAt, all_day: tpl.allDay, time_zone: timeZone };
  });
}

/** "Touched" occurrences are kept by a series edit (same rule as public.recurrence_save). */
export const taskKept = (t: Task, fromKey: string): boolean => !t.occurrenceOn || t.occurrenceOn < fromKey || t.detached || t.status !== 'todo' || Boolean(t.archivedAt);
export const eventKept = (e: CalEvent, fromKey: string): boolean => !e.occurrenceOn || e.occurrenceOn < fromKey || e.detached || Boolean(e.cancelledAt);

// ------------------------------------------------------------------ days and times

/** All-day range: local midnight of the first day to local midnight after the last day. */
export function allDayRange(firstKey: string, lastKey: string, timeZone: string): { startsAt: string; endsAt: string } {
  return { startsAt: wallInstant(firstKey, '00:00', timeZone).toISOString(), endsAt: wallInstant(addDaysKey(lastKey, 1), '00:00', timeZone).toISOString() };
}
/** Every local day an interval touches (end exclusive). */
export function daysOf(startsAt: string, endsAt: string, timeZone: string): string[] {
  const first = dayKey(new Date(startsAt), timeZone);
  const last = dayKey(new Date(Math.max(new Date(startsAt).getTime(), new Date(endsAt).getTime() - 1)), timeZone);
  const out: string[] = [];
  for (let k = first; k <= last && out.length < 40; k = addDaysKey(k, 1)) out.push(k);
  return out;
}

// ------------------------------------------------------------------ tasks

/** The local day of a task's due date (an all-day task keeps the day of the zone it was saved in). */
export function taskDay(t: Pick<Task, 'dueAt' | 'allDay' | 'timeZone'>, displayZone: string): string | null {
  if (!t.dueAt) return null;
  return dayKey(new Date(t.dueAt), t.allDay ? t.timeZone : displayZone);
}
/** The instant after which a task is late: its due time, or the end of its due day when all-day. */
export function taskDeadline(t: Pick<Task, 'dueAt' | 'allDay' | 'timeZone'>): number | null {
  if (!t.dueAt) return null;
  if (!t.allDay) return new Date(t.dueAt).getTime();
  return wallInstant(addDaysKey(dayKey(new Date(t.dueAt), t.timeZone), 1), '00:00', t.timeZone).getTime();
}
export const isOpen = (t: Pick<Task, 'status' | 'archivedAt'>): boolean => t.status !== 'done' && !t.archivedAt;
/** Late: open, and its deadline has passed. */
export const isOverdue = (t: Task, now: Date): boolean => {
  const d = taskDeadline(t);
  return isOpen(t) && d !== null && d <= now.getTime();
};

export type TaskWhen = 'open' | 'today' | 'week' | 'overdue' | 'upcoming' | 'nodate' | 'done' | 'archived' | 'all';
export const TASK_WHEN: TaskWhen[] = ['open', 'today', 'week', 'overdue', 'upcoming', 'nodate', 'done', 'archived', 'all'];
export interface TaskFilter { when: TaskWhen; courseId: string; priority: Priority | 'all'; status: TaskStatus | 'all'; term: string; examId?: string }
export interface TaskScope { now: Date; today: string; weekStart: number; zone: string }

const PRIO: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
const norm = (s: string): string => s.toLocaleLowerCase().replace(/[\u064B-\u0652\u0640\u0670]/g, '').replace(/[\u0623\u0625\u0622]/g, '\u0627').replace(/\u0629/g, '\u0647').replace(/\u0649/g, '\u064A');

export function taskMatches(t: Task, f: TaskFilter, s: TaskScope): boolean {
  const day = taskDay(t, s.zone);
  const weekFrom = startOfWeekKey(s.today, s.weekStart);
  const weekTo = addDaysKey(weekFrom, 6);
  const when = f.when === 'archived' ? Boolean(t.archivedAt)
    : f.when === 'all' ? !t.archivedAt
      : t.archivedAt ? false
        : f.when === 'done' ? t.status === 'done'
          : !isOpen(t) ? false
            : f.when === 'open' ? true
              : f.when === 'overdue' ? isOverdue(t, s.now)
                : f.when === 'today' ? day === s.today
                  : f.when === 'week' ? day !== null && day >= weekFrom && day <= weekTo
                    : f.when === 'upcoming' ? day !== null && !isOverdue(t, s.now)
                      : day === null;
  if (!when) return false;
  if (f.courseId && t.courseId !== f.courseId) return false;
  if (f.examId && t.examId !== f.examId) return false;
  if (f.priority !== 'all' && t.priority !== f.priority) return false;
  if (f.status !== 'all' && t.status !== f.status) return false;
  const term = norm(f.term.trim());
  if (term && !norm(`${t.title} ${t.description}`).includes(term)) return false;
  return true;
}

/** Open tasks: soonest deadline first (no date last), then priority. Done: latest completed first. */
export function sortTasks(list: Task[], when: TaskWhen): Task[] {
  const deadline = (t: Task) => taskDeadline(t) ?? Number.MAX_SAFE_INTEGER;
  return [...list].sort((a, b) => (when === 'done' || when === 'archived'
    ? (b.completedAt ?? b.archivedAt ?? '').localeCompare(a.completedAt ?? a.archivedAt ?? '')
    : deadline(a) - deadline(b) || PRIO[a.priority] - PRIO[b.priority] || a.title.localeCompare(b.title)));
}

export function filterTasks(tasks: Task[], f: TaskFilter, s: TaskScope): Task[] {
  return sortTasks(tasks.filter((t) => taskMatches(t, f, s)), f.when);
}

/**
 * A recurring task shows once in the lists: its late occurrences and its next one; the later ones
 * are counted (the calendar shows them all). Ordinary tasks are untouched. Order is kept.
 */
export function collapseSeries(sorted: Task[], now: Date): { shown: Task[]; hidden: number } {
  const seen = new Set<string>();
  let hidden = 0;
  const shown = sorted.filter((t) => {
    if (!t.seriesId || !isOpen(t) || isOverdue(t, now)) return true;
    if (seen.has(t.seriesId)) { hidden++; return false; }
    seen.add(t.seriesId);
    return true;
  });
  return { shown, hidden };
}

export interface TaskDraft { title: string; description: string; courseId: string; examId: string; dueDate: string; dueTime: string; priority: Priority; status: TaskStatus }
export function validateTask(d: TaskDraft): Errors<'title' | 'description' | 'dueDate' | 'dueTime' | 'examId'> {
  const e: Errors<'title' | 'description' | 'dueDate' | 'dueTime' | 'examId'> = {};
  if (!d.title.trim()) e.title = 'required'; else if (d.title.trim().length > 200) e.title = 'tooLong';
  if (d.description.length > 5000) e.description = 'tooLong';
  if (d.dueDate && (!isIsoDate(d.dueDate) || d.dueDate < '2000-01-01' || d.dueDate > '2099-12-31')) e.dueDate = 'date';
  if (d.dueTime && !isHm(d.dueTime)) e.dueTime = 'time';
  if (d.dueTime && !d.dueDate) e.dueDate = 'dateForTime';
  if (d.examId && !d.courseId) e.examId = 'examNeedsCourse';
  return e;
}
/** Due instant of a draft: date + time in the zone, or local midnight + all-day; none without a date. */
export function draftDue(d: Pick<TaskDraft, 'dueDate' | 'dueTime'>, timeZone: string): { dueAt: string | null; allDay: boolean } {
  if (!d.dueDate) return { dueAt: null, allDay: false };
  return { dueAt: wallInstant(d.dueDate, d.dueTime || '00:00', timeZone).toISOString(), allDay: !d.dueTime };
}
export function taskDraftOf(t: Task, displayZone: string): TaskDraft {
  const zone = t.allDay ? t.timeZone : displayZone;
  return {
    title: t.title, description: t.description, courseId: t.courseId ?? '', examId: t.examId ?? '', priority: t.priority, status: t.status,
    dueDate: t.dueAt ? dayKey(new Date(t.dueAt), zone) : '', dueTime: t.dueAt && !t.allDay ? hmOfInstant(t.dueAt, zone) : '',
  };
}
function hmOfInstant(iso: string, zone: string): string {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  return `${p.find((x) => x.type === 'hour')?.value ?? '00'}:${p.find((x) => x.type === 'minute')?.value ?? '00'}`;
}
export { hmOfInstant };

export interface TaskCounts { open: number; overdue: number; today: number; done: number }
export function taskCounts(tasks: Task[], s: TaskScope): TaskCounts {
  const live = tasks.filter((t) => !t.archivedAt);
  return {
    open: live.filter(isOpen).length, overdue: live.filter((t) => isOverdue(t, s.now)).length,
    today: live.filter((t) => isOpen(t) && taskDay(t, s.zone) === s.today).length, done: live.filter((t) => t.status === 'done').length,
  };
}

// ------------------------------------------------------------------ exams

export type ExamPhase = 'upcoming' | 'ongoing' | 'past';
/** Without a duration an exam counts as over one hour after it starts (for "ongoing" only). */
export const examEnd = (x: Pick<Exam, 'startsAt' | 'durationMinutes'>): number => new Date(x.startsAt).getTime() + (x.durationMinutes ?? 60) * 60000;
export function examPhase(x: Pick<Exam, 'startsAt' | 'durationMinutes'>, now: Date): ExamPhase {
  const t = now.getTime();
  if (t < new Date(x.startsAt).getTime()) return 'upcoming';
  return t < examEnd(x) ? 'ongoing' : 'past';
}
/** Countdown to the start: whole days, hours and minutes left (null once it has started). */
export function countdown(startsAt: string, now: Date): { days: number; hours: number; minutes: number; totalMs: number } | null {
  const ms = new Date(startsAt).getTime() - now.getTime();
  if (ms <= 0) return null;
  const mins = Math.floor(ms / 60000);
  return { days: Math.floor(mins / 1440), hours: Math.floor((mins % 1440) / 60), minutes: mins % 60, totalMs: ms };
}
/** Calendar days from today to the exam day (0 = today), in the student's zone. */
export const daysUntil = (startsAt: string, today: string, zone: string): number => daysBetweenKeys(today, dayKey(new Date(startsAt), zone));

/** Preparation tasks of an exam (not archived): how many, how many done. */
export function examPrep(tasks: Task[], examId: string): { total: number; done: number; ratio: number | null } {
  const mine = tasks.filter((t) => t.examId === examId && !t.archivedAt);
  const done = mine.filter((t) => t.status === 'done').length;
  return { total: mine.length, done, ratio: mine.length ? done / mine.length : null };
}

export type ExamWhen = 'upcoming' | 'past' | 'all';
export function filterExams(exams: Exam[], when: ExamWhen, courseId: string, now: Date): Exam[] {
  const list = exams.filter((x) => (!courseId || x.courseId === courseId) && (when === 'all' || (when === 'past' ? examPhase(x, now) === 'past' : examPhase(x, now) !== 'past')));
  return list.sort((a, b) => (when === 'past' ? b.startsAt.localeCompare(a.startsAt) : a.startsAt.localeCompare(b.startsAt)));
}

export interface ExamDraft { courseId: string; kind: ExamKind; title: string; date: string; time: string; duration: string; location: string; topics: string; prepPlan: string; readiness: string; notes: string }
export function validateExam(d: ExamDraft): Errors<'courseId' | 'title' | 'date' | 'time' | 'duration' | 'location' | 'topics' | 'prepPlan' | 'notes'> {
  const e: Errors<'courseId' | 'title' | 'date' | 'time' | 'duration' | 'location' | 'topics' | 'prepPlan' | 'notes'> = {};
  if (!d.courseId) e.courseId = 'required';
  if (d.title.trim().length > 200) e.title = 'tooLong';
  if (!d.date) e.date = 'required'; else if (!isIsoDate(d.date) || d.date < '2000-01-01' || d.date > '2099-12-31') e.date = 'date';
  if (!d.time) e.time = 'required'; else if (!isHm(d.time)) e.time = 'time';
  if (d.duration.trim() && (!/^\d{1,3}$/.test(d.duration.trim()) || Number(d.duration) < 5 || Number(d.duration) > 600)) e.duration = 'duration';
  if (d.location.trim().length > 80) e.location = 'tooLong';
  if (d.topics.length > 2000) e.topics = 'tooLong';
  if (d.prepPlan.length > 5000) e.prepPlan = 'tooLong';
  if (d.notes.length > 5000) e.notes = 'tooLong';
  return e;
}

// ------------------------------------------------------------------ personal events and milestones

export interface EventDraft { kind: EventKind; title: string; location: string; notes: string; allDay: boolean; startDate: string; startTime: string; endDate: string; endTime: string }
/** Error values are text keys under product.student.events.v. A recurring event fits in one day. */
export function validateEvent(d: EventDraft, recurring: boolean): Errors<'title' | 'location' | 'notes' | 'startDate' | 'startTime' | 'endDate' | 'endTime'> {
  const e: Errors<'title' | 'location' | 'notes' | 'startDate' | 'startTime' | 'endDate' | 'endTime'> = {};
  if (!d.title.trim()) e.title = 'required'; else if (d.title.trim().length > 200) e.title = 'tooLong';
  if (d.location.trim().length > 80) e.location = 'tooLong';
  if (d.notes.length > 2000) e.notes = 'tooLong';
  if (!d.startDate) e.startDate = 'required'; else if (!isIsoDate(d.startDate) || d.startDate < '2000-01-01' || d.startDate > '2099-12-31') e.startDate = 'date';
  const endDate = recurring ? d.startDate : d.endDate || d.startDate;
  if (!recurring && d.endDate && !isIsoDate(d.endDate)) e.endDate = 'date';
  if (!d.allDay) {
    if (!d.startTime) e.startTime = 'required'; else if (!isHm(d.startTime)) e.startTime = 'time';
    if (!d.endTime) e.endTime = 'required'; else if (!isHm(d.endTime)) e.endTime = 'time';
  }
  if (!e.startDate && !e.endDate && !e.startTime && !e.endTime && isIsoDate(endDate)) {
    if (endDate < d.startDate) e.endDate = 'endAfterStart';
    else if (daysBetweenKeys(d.startDate, endDate) > 30) e.endDate = 'tooLong31';
    else if (!d.allDay && endDate === d.startDate && minutesOf(d.endTime) <= minutesOf(d.startTime)) e.endTime = 'endAfterStart';
  }
  return e;
}
export function eventRange(d: EventDraft, timeZone: string): { startsAt: string; endsAt: string } {
  const endDate = d.endDate || d.startDate;
  if (d.allDay) return allDayRange(d.startDate, endDate, timeZone);
  return { startsAt: wallInstant(d.startDate, d.startTime, timeZone).toISOString(), endsAt: wallInstant(endDate, d.endTime, timeZone).toISOString() };
}
export function eventDraftOf(x: CalEvent, displayZone: string): EventDraft {
  const zone = x.allDay ? x.timeZone : displayZone;
  const last = new Date(new Date(x.endsAt).getTime() - (x.allDay ? 1 : 0)).toISOString();
  return {
    kind: x.kind, title: x.title, location: x.location, notes: x.notes, allDay: x.allDay,
    startDate: dayKey(new Date(x.startsAt), zone), startTime: x.allDay ? '' : hmOfInstant(x.startsAt, zone),
    endDate: dayKey(new Date(last), zone), endTime: x.allDay ? '' : hmOfInstant(x.endsAt, zone),
  };
}

// ------------------------------------------------------------------ the unified calendar

export type CalKind = 'lecture' | 'task' | 'exam' | 'event' | 'milestone' | 'study' | 'plan';
export interface CalItem {
  kind: CalKind; id: string; title: string; startsAt: string; allDay: boolean; courseId: string | null;
  cancelled: boolean; done: boolean; href: string; sort: number;
  /** Phase 4A: actual study seconds of a study session. */
  seconds?: number;
  /** Phase 4B: planned minutes of a plan item. */
  minutes?: number;
}
export const CAL_KINDS: CalKind[] = ['lecture', 'task', 'exam', 'event', 'milestone', 'study', 'plan'];

/**
 * Everything of the student, grouped by local day (plan §4): lectures, tasks with a due date,
 * exams, personal events and milestones (an event spanning several days shows on each). Courses
 * that are archived are left out, as in 3B-1; archived tasks are left out. Phase 4A (Q-18 a): finished
 * study sessions, on the day they started (their course name as title; the page adds the time).
 */
export function calendarItems(data: Pick<AcademicData, 'courses' | 'lectures' | 'tasks' | 'exams' | 'events'> & Partial<Pick<AcademicData, 'sessions' | 'items'>>, zone: string, lectureName: (l: Lecture) => string,
  hrefs: { lecture: (id: string) => string; task: (id: string) => string; exam: (id: string) => string; event: (id: string) => string; study?: (id: string) => string; plan?: (day: string) => string },
  kinds: Set<CalKind> = new Set(CAL_KINDS), planTitle?: (i: NonNullable<AcademicData['items']>[number]) => string): Map<string, CalItem[]> {
  const archived = new Set(data.courses.filter((c) => c.archivedAt).map((c) => c.id));
  const name = (id: string | null) => data.courses.find((c) => c.id === id)?.name ?? '';
  const out = new Map<string, CalItem[]>();
  const add = (k: string, it: CalItem) => out.set(k, [...(out.get(k) ?? []), it]);
  if (kinds.has('lecture')) {
    for (const l of data.lectures) {
      if (archived.has(l.courseId)) continue;
      add(dayKey(new Date(l.startsAt), zone), { kind: 'lecture', id: l.id, title: `${name(l.courseId)} · ${lectureName(l)}`, startsAt: l.startsAt, allDay: false, courseId: l.courseId, cancelled: Boolean(l.cancelledAt), done: l.studyStatus === 'done', href: hrefs.lecture(l.id), sort: new Date(l.startsAt).getTime() });
    }
  }
  if (kinds.has('task')) {
    for (const t of data.tasks) {
      const k = taskDay(t, zone);
      if (!k || t.archivedAt || (t.courseId && archived.has(t.courseId))) continue;
      add(k, { kind: 'task', id: t.id, title: t.title, startsAt: t.dueAt as string, allDay: t.allDay, courseId: t.courseId, cancelled: false, done: t.status === 'done', href: hrefs.task(t.id), sort: t.allDay ? 0 : new Date(t.dueAt as string).getTime() });
    }
  }
  if (kinds.has('exam')) {
    for (const x of data.exams) {
      if (archived.has(x.courseId)) continue;
      add(dayKey(new Date(x.startsAt), zone), { kind: 'exam', id: x.id, title: x.title ? `${name(x.courseId)} · ${x.title}` : name(x.courseId), startsAt: x.startsAt, allDay: false, courseId: x.courseId, cancelled: false, done: false, href: hrefs.exam(x.id), sort: new Date(x.startsAt).getTime() });
    }
  }
  for (const ev of data.events) {
    const kind: CalKind = ev.kind === 'milestone' ? 'milestone' : 'event';
    if (!kinds.has(kind)) continue;
    for (const k of daysOf(ev.startsAt, ev.endsAt, ev.allDay ? ev.timeZone : zone)) {
      add(k, { kind, id: ev.id, title: ev.title, startsAt: ev.startsAt, allDay: ev.allDay, courseId: null, cancelled: Boolean(ev.cancelledAt), done: false, href: hrefs.event(ev.id), sort: ev.allDay ? 0 : new Date(ev.startsAt).getTime() });
    }
  }
  if (kinds.has('study') && hrefs.study) {
    for (const s of data.sessions ?? []) {
      if (s.status !== 'finished') continue;
      add(dayKey(new Date(s.startedAt), zone), { kind: 'study', id: s.id, title: name(s.courseId), startsAt: s.startedAt, allDay: false, courseId: s.courseId, cancelled: false, done: false, href: hrefs.study(s.id), sort: new Date(s.startedAt).getTime(), seconds: s.activeSeconds });
    }
  }
  // Phase 4B (Q-18 a): plan items on their day (the ones carried on to another week show there, not here).
  if (kinds.has('plan') && hrefs.plan) {
    for (const i of data.items ?? []) {
      if (i.status === 'carried' || (i.courseId && archived.has(i.courseId))) continue;
      add(i.day, { kind: 'plan', id: i.id, title: planTitle ? planTitle(i) : i.title || name(i.courseId), startsAt: `${i.day}T00:00:00.000Z`, allDay: true, courseId: i.courseId, cancelled: false,
        done: i.status === 'done', href: hrefs.plan(i.day), sort: i.position, minutes: i.plannedMinutes });
    }
  }
  for (const [k, list] of out) out.set(k, list.sort((a, b) => Number(!a.allDay) - Number(!b.allDay) || a.sort - b.sort || a.title.localeCompare(b.title)));
  return out;
}

// ------------------------------------------------------------------ home (plan §7)

export type LectureState = 'done' | 'now' | 'next' | 'later';
/** Today's lectures in order, each marked as over / happening now / the next one / later. */
export function todayLectures(lectures: Lecture[], courses: Course[], today: string, zone: string, now: Date): Array<{ l: Lecture; state: LectureState }> {
  const archived = new Set(courses.filter((c) => c.archivedAt).map((c) => c.id));
  const list = lectures.filter((l) => !archived.has(l.courseId) && dayKey(new Date(l.startsAt), zone) === today).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  let nextGiven = false;
  return list.map((l) => {
    const t = now.getTime();
    if (l.cancelledAt) return { l, state: endOf(l) <= t ? 'done' : 'later' };
    if (endOf(l) <= t) return { l, state: 'done' };
    if (new Date(l.startsAt).getTime() <= t) return { l, state: 'now' };
    if (!nextGiven) { nextGiven = true; return { l, state: 'next' }; }
    return { l, state: 'later' };
  });
}

/** Home "tasks": late ones first, then those due in the next 7 days (recurring tasks once). */
export function homeTasks(tasks: Task[], s: TaskScope, limit = 6): { list: Task[]; overdue: number; more: number } {
  const horizon = addDaysKey(s.today, 7);
  const open = sortTasks(tasks.filter((t) => isOpen(t) && (isOverdue(t, s.now) || ((taskDay(t, s.zone) ?? '9999') <= horizon))), 'open');
  const { shown } = collapseSeries(open, s.now);
  return { list: shown.slice(0, limit), overdue: open.filter((t) => isOverdue(t, s.now)).length, more: Math.max(0, shown.length - limit) };
}

/** The semester the home page is about: the one marked current, else the one holding today. */
export function homeSemester(semesters: Semester[], today: string): Semester | null {
  return semesters.find((s) => s.isCurrent) ?? semesters.find((s) => s.startsOn <= today && today <= s.endsOn) ?? null;
}

export const DAY = DAY_MS;
