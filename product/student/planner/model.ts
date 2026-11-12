import type { AcademicData, Course, Goal, GoalInput, GoalKind, PlanItem, PlanItemInput, Semester, StudySession, Task, WeekPlan } from '../courses/api';
import { addDaysKey, dayKey, startOfWeekKey } from '../../../src/lib/tz';
import { isIsoDate } from '../courses/model';
import { taskDay } from '../planning/model';
import { sessionsIn, type Range } from '../focus/model';
import type { LinkKind } from '../focus/model';

/**
 * Phase 4B pure rules (no React, no network) — unit-tested by tests/product/unit-planner.mjs.
 * Everything here is computed from the student's own records only: nothing is estimated or
 * suggested (Q-17 a: suggestions are Phase 5), and the plan changes only when the student acts.
 *
 * Planned vs actual: "planned" = the minutes of the plan items of a week (every item of that
 * week, also the ones carried on afterwards: they were planned there); "actual" = the finished
 * study sessions of that week (4A), counted on the day they started. The two are kept apart and
 * shown side by side; a session needs no plan item to count as actual time.
 */

export type Errors<K extends string> = Partial<Record<K, string>>;

// ------------------------------------------------------------------ weeks

/** The week (by the student's first weekday, D-26) that contains `day`. */
export const weekOf = (day: string, weekStart: number): Range => {
  const from = startOfWeekKey(day, weekStart);
  return { from, to: addDaysKey(from, 6) };
};
export const weekDays = (from: string): string[] => Array.from({ length: 7 }, (_, i) => addDaysKey(from, i));
export const inRange = (day: string, r: Range): boolean => day >= r.from && day <= r.to;

/** The plan that covers `day` (two plans never share a day — the database refuses it). */
export function planFor(plans: WeekPlan[], day: string): WeekPlan | null {
  return plans.find((p) => day >= p.weekStart && day <= addDaysKey(p.weekStart, 6)) ?? null;
}

/** Items whose day is in the range, by day, then by their order in the day, then by title. */
export function itemsIn(items: PlanItem[], r: Range): PlanItem[] {
  return items.filter((i) => inRange(i.day, r))
    .sort((a, b) => a.day.localeCompare(b.day) || a.position - b.position || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** The next free position at the end of a day. */
export const nextPosition = (items: PlanItem[], day: string): number =>
  Math.min(999, items.filter((i) => i.day === day).reduce((m, i) => Math.max(m, i.position + 1), 0));

/** Actual seconds of the finished sessions started from one plan item. */
export const itemActualSeconds = (sessions: StudySession[], itemId: string): number =>
  sessions.filter((s) => s.status === 'finished' && s.planItemId === itemId).reduce((sum, s) => sum + s.activeSeconds, 0);

export interface CompareRow { courseId: string | null; plannedMinutes: number; actualSeconds: number; itemsTotal: number; itemsDone: number }
const row = (courseId: string | null): CompareRow => ({ courseId, plannedMinutes: 0, actualSeconds: 0, itemsTotal: 0, itemsDone: 0 });

/**
 * Planned vs actual for a range, per course (null = no course), and the total. A course appears if
 * it has a plan item or a finished session in the range; largest planned first, then actual.
 */
export function compare(items: PlanItem[], sessions: StudySession[], r: Range, zone: string): { rows: CompareRow[]; total: CompareRow } {
  const map = new Map<string | null, CompareRow>();
  const get = (id: string | null) => { if (!map.has(id)) map.set(id, row(id)); return map.get(id) as CompareRow; };
  const total = row(null);
  for (const i of items) {
    if (!inRange(i.day, r)) continue;
    const x = get(i.courseId);
    x.plannedMinutes += i.plannedMinutes; x.itemsTotal += 1; if (i.status === 'done') x.itemsDone += 1;
    total.plannedMinutes += i.plannedMinutes; total.itemsTotal += 1; if (i.status === 'done') total.itemsDone += 1;
  }
  for (const s of sessionsIn(sessions, r.from, r.to, zone)) {
    get(s.courseId).actualSeconds += s.activeSeconds;
    total.actualSeconds += s.activeSeconds;
  }
  const rows = [...map.values()].sort((a, b) => b.plannedMinutes - a.plannedMinutes || b.actualSeconds - a.actualSeconds || String(a.courseId).localeCompare(String(b.courseId)));
  return { rows, total };
}

/** actual ÷ planned (null when nothing was planned: no ratio without a plan). */
export const planRatio = (plannedMinutes: number, actualSeconds: number): number | null => (plannedMinutes > 0 ? actualSeconds / 60 / plannedMinutes : null);

// ------------------------------------------------------------------ the semester

/** Courses of a semester (archived ones included: their recorded work still belongs to it). */
export const semesterCourseIds = (courses: Course[], semesterId: string): Set<string> => new Set(courses.filter((c) => c.semesterId === semesterId).map((c) => c.id));

/** The calendar weeks (by the student's first weekday) that cover the semester, first to last. */
export function semesterCalendarWeeks(sem: Pick<Semester, 'startsOn' | 'endsOn'>, weekStart: number): Range[] {
  const out: Range[] = [];
  for (let from = startOfWeekKey(sem.startsOn, weekStart); from <= sem.endsOn && out.length < 60; from = addDaysKey(from, 7)) out.push({ from, to: addDaysKey(from, 6) });
  return out;
}

/** A task belongs to the semester if its course does, or — without a course — if it is due (or was done) during it. */
export function taskInSemester(t: Task, sem: Pick<Semester, 'id' | 'startsOn' | 'endsOn'>, courseIds: Set<string>, zone: string): boolean {
  if (t.courseId) return courseIds.has(t.courseId);
  const k = taskDay(t, zone) ?? (t.completedAt ? dayKey(new Date(t.completedAt), zone) : null);
  return Boolean(k && k >= sem.startsOn && k <= sem.endsOn);
}

export interface WeekLoad extends Range { lectures: number; tasksDue: number; exams: number; plannedMinutes: number; actualSeconds: number; current: boolean }
/**
 * Q-17 (a): how the semester's load spreads over its weeks — lectures (not cancelled), tasks due
 * (not archived), exams, planned minutes and actual study time. Facts only; no advice.
 */
export function workload(data: Pick<AcademicData, 'courses' | 'lectures' | 'tasks' | 'exams' | 'items' | 'sessions'>, sem: Semester, weekStart: number, today: string, zone: string): WeekLoad[] {
  const ids = semesterCourseIds(data.courses, sem.id);
  return semesterCalendarWeeks(sem, weekStart).map((r) => {
    const lectures = data.lectures.filter((l) => ids.has(l.courseId) && !l.cancelledAt && inRange(dayKey(new Date(l.startsAt), zone), r)).length;
    const tasksDue = data.tasks.filter((t) => !t.archivedAt && taskInSemester(t, sem, ids, zone) && inRange(taskDay(t, zone) ?? '', r)).length;
    const exams = data.exams.filter((x) => ids.has(x.courseId) && inRange(dayKey(new Date(x.startsAt), zone), r)).length;
    const c = compare(data.items, data.sessions, r, zone).total;
    return { ...r, lectures, tasksDue, exams, plannedMinutes: c.plannedMinutes, actualSeconds: c.actualSeconds, current: inRange(today, r) };
  });
}

/** The week(s) with the most deadlines (tasks due + exams), when there are any — a fact to show, not a judgement. */
export function busiestWeeks(load: WeekLoad[]): string[] {
  const max = Math.max(0, ...load.map((w) => w.tasksDue + w.exams));
  return max > 0 ? load.filter((w) => w.tasksDue + w.exams === max).map((w) => w.from) : [];
}

export interface Deadline { kind: 'task' | 'exam'; id: string; at: string; courseId: string | null }
/** Open tasks due and exams from now until `days` days ahead, soonest first. */
export function upcomingDeadlines(data: Pick<AcademicData, 'tasks' | 'exams' | 'courses'>, sem: Semester, now: Date, zone: string, days = 14): Deadline[] {
  const ids = semesterCourseIds(data.courses, sem.id);
  const end = now.getTime() + days * 86400000;
  const out: Deadline[] = [];
  for (const t of data.tasks) {
    if (!t.dueAt || t.status === 'done' || t.archivedAt || !taskInSemester(t, sem, ids, zone)) continue;
    const at = new Date(t.dueAt).getTime();
    if (at >= now.getTime() - (t.allDay ? 86400000 : 0) && at <= end) out.push({ kind: 'task', id: t.id, at: t.dueAt, courseId: t.courseId });
  }
  for (const x of data.exams) {
    const at = new Date(x.startsAt).getTime();
    if (ids.has(x.courseId) && at >= now.getTime() && at <= end) out.push({ kind: 'exam', id: x.id, at: x.startsAt, courseId: x.courseId });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.kind.localeCompare(b.kind));
}

/** Midterms, finals and projects of the semester's courses, by date. */
export const majorExams = (data: Pick<AcademicData, 'exams' | 'courses'>, sem: Semester) => {
  const ids = semesterCourseIds(data.courses, sem.id);
  return data.exams.filter((x) => ids.has(x.courseId) && (x.kind === 'midterm' || x.kind === 'final' || x.kind === 'project')).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
};

/** Milestones (3B-2 events of kind milestone) on a day of the semester. */
export const semesterMilestones = (data: Pick<AcademicData, 'events'>, sem: Semester, zone: string) =>
  data.events.filter((e) => e.kind === 'milestone' && !e.cancelledAt && inRange(dayKey(new Date(e.startsAt), e.allDay ? e.timeZone : zone), { from: sem.startsOn, to: sem.endsOn }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));

export interface Unfinished { overdueTasks: number; backlogLectures: number; openPastItems: number }
/**
 * What is still open in the semester: tasks past their due time and not done, lectures whose time
 * passed and that are not studied (3B-1 "backlog"), and plan items of past days still "planned".
 */
export function unfinished(data: Pick<AcademicData, 'courses' | 'lectures' | 'tasks' | 'items'>, sem: Semester, now: Date, today: string, zone: string): Unfinished {
  const ids = semesterCourseIds(data.courses, sem.id);
  const overdueTasks = data.tasks.filter((t) => t.status !== 'done' && !t.archivedAt && taskInSemester(t, sem, ids, zone) && t.dueAt
    && (t.allDay ? (taskDay(t, zone) ?? '') < today : new Date(t.dueAt).getTime() < now.getTime())).length;
  const backlogLectures = data.lectures.filter((l) => ids.has(l.courseId) && !l.cancelledAt && l.studyStatus !== 'done'
    && new Date(l.startsAt).getTime() + l.durationMinutes * 60000 <= now.getTime()).length;
  const openPastItems = data.items.filter((i) => i.status === 'planned' && i.day < today && i.day >= sem.startsOn && i.day <= sem.endsOn).length;
  return { overdueTasks, backlogLectures, openPastItems };
}

/** Finished study time of the semester (all of it, or one course's). */
export function semesterStudySeconds(sessions: StudySession[], sem: Pick<Semester, 'startsOn' | 'endsOn'>, zone: string, courseId: string | null = null): number {
  return sessionsIn(sessions, sem.startsOn, sem.endsOn, zone).filter((s) => !courseId || s.courseId === courseId).reduce((sum, s) => sum + s.activeSeconds, 0);
}

// ------------------------------------------------------------------ goals (Q-16 a)

export interface GoalProgress { current: number; target: number | null; ratio: number | null; done: boolean }
/**
 * How far a goal is, from the student's records only:
 *   study_hours   — finished study time in the semester's dates (of the course, if any), in seconds; target in hours
 *   lectures_done — lectures (not cancelled) of the semester's courses (or the course) marked "studied"
 *   tasks_done    — tasks of the semester (or the course) marked done
 *   custom        — done or not, as the student marked it
 * `ratio` may pass 1 (the screens cap the bar, not the number).
 */
export function goalProgress(g: Goal, data: Pick<AcademicData, 'courses' | 'lectures' | 'tasks' | 'sessions'>, sem: Semester, zone: string): GoalProgress {
  if (g.kind === 'custom') return { current: g.done ? 1 : 0, target: null, ratio: g.done ? 1 : 0, done: g.done };
  const ids = g.courseId ? new Set([g.courseId]) : semesterCourseIds(data.courses, sem.id);
  let current = 0;
  if (g.kind === 'study_hours') current = semesterStudySeconds(data.sessions, sem, zone, g.courseId);
  else if (g.kind === 'lectures_done') current = data.lectures.filter((l) => ids.has(l.courseId) && !l.cancelledAt && l.studyStatus === 'done').length;
  else current = data.tasks.filter((t) => t.status === 'done' && (g.courseId ? t.courseId === g.courseId : taskInSemester(t, sem, ids, zone))).length;
  const target = g.target ?? 0;
  const ratio = target > 0 ? (g.kind === 'study_hours' ? current / 3600 / target : current / target) : null;
  return { current, target: g.target, ratio, done: ratio !== null && ratio >= 1 };
}

export interface GoalDraft { kind: GoalKind; courseId: string; title: string; target: string; notes: string }
export const blankGoal = (): GoalDraft => ({ kind: 'study_hours', courseId: '', title: '', target: '', notes: '' });
export const goalDraftOf = (g: Goal): GoalDraft => ({ kind: g.kind, courseId: g.courseId ?? '', title: g.title, target: g.target === null ? '' : String(g.target), notes: g.notes });
const intIn = (v: string, lo: number, hi: number): boolean => /^\d{1,5}$/.test(v.trim()) && Number(v) >= lo && Number(v) <= hi;
/** Same ranges as the database. Error values are text keys under product.student.planner.v. */
export function validateGoal(d: GoalDraft): Errors<'target' | 'title' | 'notes'> {
  const e: Errors<'target' | 'title' | 'notes'> = {};
  if (d.kind === 'study_hours' && !intIn(d.target, 1, 2000)) e.target = 'hours';
  if ((d.kind === 'lectures_done' || d.kind === 'tasks_done') && !intIn(d.target, 1, 5000)) e.target = 'count';
  if (d.kind === 'custom' && !d.title.trim()) e.title = 'required';
  if (d.title.trim().length > 200) e.title = 'tooLong';
  if (d.notes.length > 1000) e.notes = 'tooLong';
  return e;
}
export const goalInputOf = (d: GoalDraft, semesterId: string): GoalInput => ({
  semesterId, kind: d.kind, courseId: d.kind === 'custom' && !d.courseId ? null : d.courseId || null, title: d.title.trim(),
  target: d.kind === 'custom' ? null : Number(d.target), notes: d.notes,
});

// ------------------------------------------------------------------ plan items

export interface ItemDraft { day: string; courseId: string; linkKind: LinkKind; linkId: string; title: string; minutes: string }
export const blankItem = (day: string): ItemDraft => ({ day, courseId: '', linkKind: 'none', linkId: '', title: '', minutes: '60' });
export const itemDraftOf = (i: PlanItem): ItemDraft => ({
  day: i.day, courseId: i.courseId ?? '', linkKind: i.lectureId ? 'lecture' : i.taskId ? 'task' : i.examId ? 'exam' : 'none',
  linkId: i.lectureId ?? i.taskId ?? i.examId ?? '', title: i.title, minutes: String(i.plannedMinutes),
});
/** A day of the week, 5–720 planned minutes, and something to show (a title, a course or a link). */
export function validateItem(d: ItemDraft, week: Range): Errors<'day' | 'minutes' | 'title' | 'linkId'> {
  const e: Errors<'day' | 'minutes' | 'title' | 'linkId'> = {};
  if (!isIsoDate(d.day) || !inRange(d.day, week)) e.day = 'day';
  if (!intIn(d.minutes, 5, 720)) e.minutes = 'minutes';
  if (d.title.trim().length > 200) e.title = 'tooLong';
  if (d.linkKind !== 'none' && !d.linkId) e.linkId = 'pickItem';
  if (!e.title && !d.title.trim() && !d.courseId && d.linkKind === 'none') e.title = 'what';
  return e;
}
export const itemInputOf = (d: ItemDraft): PlanItemInput => ({
  day: d.day, courseId: d.courseId || null, title: d.title.trim(), plannedMinutes: Number(d.minutes),
  lectureId: d.linkKind === 'lecture' && d.linkId ? d.linkId : null, taskId: d.linkKind === 'task' && d.linkId ? d.linkId : null,
  examId: d.linkKind === 'exam' && d.linkId ? d.linkId : null,
});

/** What starting a focus session from an item sends: its links and planned minutes (Phase 4A start). */
export const sessionStartOf = (i: PlanItem) => ({
  links: { courseId: i.courseId, lectureId: i.lectureId, taskId: i.taskId, examId: i.examId }, plannedMinutes: i.plannedMinutes, planItemId: i.id,
});
