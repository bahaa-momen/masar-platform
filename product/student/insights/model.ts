import type { AcademicData, Exam, InsightKey, InsightResponse, InsightSettings, Lecture, PlanItemInput, RuleKey, Semester, Sensitivity, Task } from '../courses/api';
import { addDaysKey, dayKey, daysBetweenKeys, startOfWeekKey } from '../../../src/lib/tz';
import { countsTowardsLoad } from '../courses/model';
import { daysUntil, examPhase, homeSemester, isOpen, isOverdue, taskDay } from '../planning/model';
import { isBacklog } from '../schedule/model';
import { itemsIn, weekOf, workload } from '../planner/model';
import { sessionsIn } from '../focus/model';
import { dueInCourse, reviewPlan, weakTopics, type ReviewData } from '../review/practice';

/**
 * Phase 5B pure rules (no React, no network) — unit-tested by tests/product/unit-insights.mjs.
 * Plan docs/phase5-plan.md §5B (Q-30 … Q-32), master prompt §17 and §22.
 *
 * Every warning is built ONLY from the student's records: what was detected (a fact), the
 * records behind it (evidence), and a suggested plan (an estimate she may accept, edit or dismiss).
 * Nothing here judges her ability; nothing is changed until she accepts a preview.
 * Thresholds depend on the sensitivity she chose (Q-31 a) and are shown in "why".
 */

export const RULES: readonly RuleKey[] = ['exam_unprepared', 'review_weak', 'overdue_tasks', 'lecture_backlog', 'deadline_cluster', 'course_neglected', 'load_rising', 'plan_slipping'];

/** The limits of each rule per sensitivity (shown to the student in "why"). */
export const THRESHOLDS = {
  overdue_tasks: { low: { min: 3 }, medium: { min: 2 }, high: { min: 1 } },
  lecture_backlog: { low: { min: 5 }, medium: { min: 3 }, high: { min: 2 } },
  exam_unprepared: { low: { days: 3, hours: 1 }, medium: { days: 5, hours: 2 }, high: { days: 7, hours: 3 } },
  deadline_cluster: { low: { count: 4, window: 2 }, medium: { count: 3, window: 3 }, high: { count: 3, window: 4 } },
  plan_slipping: { low: { ratio: 0.3 }, medium: { ratio: 0.5 }, high: { ratio: 0.6 } },
  course_neglected: { low: { factor: 0.25 }, medium: { factor: 0.4 }, high: { factor: 0.5 } },
  load_rising: { low: { factor: 2 }, medium: { factor: 1.5 }, high: { factor: 1.3 } },
  // Phase 7B (Q-55 a): an exam within `days` days and weak topics in its course, or at least `due` cards due
  review_weak: { low: { days: 5, due: 30 }, medium: { days: 7, due: 20 }, high: { days: 10, due: 10 } },
} as const;

/** Fixed parts of the rules (not affected by the sensitivity). */
export const FIXED = { lookbackDays: 14, horizonDays: 14, minStudyHoursForShares: 2, minCreditShare: 0.15, minItemsPerWeek: 3, minNextWeekDeadlines: 4, maxPlanItems: 12 } as const;

export type EvidenceKind = 'task' | 'lecture' | 'exam' | 'course' | 'week';
export interface Evidence { kind: EvidenceKind; id: string; day?: string; value?: number }
/** A suggested plan item (Q-32): becomes a 4B plan item only after the student confirms the preview. */
export type Suggestion = PlanItemInput;
export interface Insight {
  key: InsightKey;
  /** what it is about: a course / exam id, a day, or 'all' */
  subject: string;
  severity: 'attention' | 'high';
  /** values for the texts (counts, days, hours, names are looked up by id on the screen) */
  params: Record<string, number | string>;
  evidence: Evidence[];
  plan: Suggestion[];
  /** the evidence the warning stands on; an answer is kept only while it is the same */
  fingerprint: string;
}

export interface Ctx { now: Date; today: string; zone: string; weekStart: number }


const hours = (s: number) => Math.round((s / 3600) * 10) / 10;
const fp = (parts: Array<string | number>) => parts.join(',').slice(0, 600);
const activeCourseIds = (data: Pick<AcademicData, 'courses'>) => new Set(data.courses.filter(countsTowardsLoad).map((c) => c.id));
const lectureMinutes = (l: Lecture) => Math.min(90, Math.max(30, l.durationMinutes || 60));

/**
 * Spreads work over days: `before` items (lectures, tasks) over the first days, and `revision`
 * items over the last days — e.g. six lectures and an exam in five days: the lectures over the
 * next three days, the last two days kept for revision (§17 example).
 */
export function spread(days: string[], work: Suggestion[], revision: (day: string) => Suggestion | null, revisionDays: number, perDay = 3): Suggestion[] {
  const out: Suggestion[] = [];
  const revDays = revisionDays > 0 ? Math.min(revisionDays, Math.max(0, days.length - (work.length ? 1 : 0))) : 0;
  const workDays = days.slice(0, Math.max(1, days.length - revDays));
  const per = Math.min(perDay, Math.max(1, Math.ceil(work.length / workDays.length)));
  work.forEach((w, i) => { const d = workDays[Math.floor(i / per)]; if (d) out.push({ ...w, day: d }); });
  for (const d of days.slice(days.length - revDays)) { const r = revision(d); if (r) out.push(r); }
  return out.slice(0, FIXED.maxPlanItems);
}

const nextDays = (today: string, n: number) => Array.from({ length: Math.max(0, n) }, (_, i) => addDaysKey(today, i));
const lectureItem = (l: Lecture): Suggestion => ({ day: '', courseId: l.courseId, lectureId: l.id, taskId: null, examId: null, title: '', plannedMinutes: lectureMinutes(l) });
const taskItem = (t: Task, minutes = 60): Suggestion => ({ day: '', courseId: t.courseId, lectureId: null, taskId: t.id, examId: null, title: '', plannedMinutes: minutes });
const examItem = (x: Exam, minutes = 90) => (day: string): Suggestion => ({ day, courseId: x.courseId, lectureId: null, taskId: null, examId: x.id, title: '', plannedMinutes: minutes });

function backlogByCourse(data: Pick<AcademicData, 'lectures' | 'courses'>, now: Date): Map<string, Lecture[]> {
  const active = activeCourseIds(data);
  const m = new Map<string, Lecture[]>();
  for (const l of data.lectures) {
    if (!active.has(l.courseId) || !isBacklog(l, now)) continue;
    m.set(l.courseId, [...(m.get(l.courseId) ?? []), l]);
  }
  for (const list of m.values()) list.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return m;
}

const upcomingExams = (data: Pick<AcademicData, 'exams' | 'courses'>, now: Date) => {
  const active = activeCourseIds(data);
  return data.exams.filter((x) => active.has(x.courseId) && examPhase(x, now) === 'upcoming').sort((a, b) => a.startsAt.localeCompare(b.startsAt));
};

/** Study time (finished sessions) of a course — or linked to an exam — in the last `days` days. */
export function recentSeconds(data: Pick<AcademicData, 'sessions'>, c: Ctx, days: number, courseId: string | null, examId: string | null = null): number {
  return sessionsIn(data.sessions, addDaysKey(c.today, -(days - 1)), c.today, c.zone)
    .filter((s) => (courseId === null && examId === null) || s.courseId === courseId || (examId !== null && s.examId === examId))
    .reduce((sum, s) => sum + s.activeSeconds, 0);
}

// ------------------------------------------------------------------ the seven rules

type Data = Pick<AcademicData, 'semesters' | 'courses' | 'lectures' | 'tasks' | 'exams' | 'items' | 'sessions'> & ReviewData;

function examUnprepared(data: Data, c: Ctx, s: Sensitivity, backlog: Map<string, Lecture[]>): Insight[] {
  const t = THRESHOLDS.exam_unprepared[s];
  const out: Insight[] = [];
  for (const x of upcomingExams(data, c.now)) {
    const d = daysUntil(x.startsAt, c.today, c.zone);
    if (d > t.days) break;
    const studied = recentSeconds(data, c, FIXED.lookbackDays, x.courseId, x.id);
    const lectures = backlog.get(x.courseId) ?? [];
    const prep = data.tasks.filter((k) => k.examId === x.id && isOpen(k));
    if (studied >= t.hours * 3600 && !lectures.length) continue;
    const days = nextDays(c.today, Math.max(1, d));
    const plan = spread(days, [...lectures.slice(0, 8).map(lectureItem), ...prep.slice(0, 4).map((k) => taskItem(k))], examItem(x), Math.min(2, Math.max(0, d - 1)));
    out.push({
      key: 'exam_unprepared', subject: x.id, severity: d <= 3 ? 'high' : 'attention',
      params: { days: d, hours: hours(studied), need: t.hours, lectures: lectures.length, tasks: prep.length, window: t.days, lookback: FIXED.lookbackDays },
      evidence: [{ kind: 'exam', id: x.id, value: d }, ...lectures.map((l) => ({ kind: 'lecture' as const, id: l.id })), ...prep.map((k) => ({ kind: 'task' as const, id: k.id })),
        { kind: 'course', id: x.courseId, value: hours(studied) }],
      plan, fingerprint: fp([x.id, x.startsAt, Math.floor(studied / 1800), ...lectures.map((l) => l.id), ...prep.map((k) => k.id)]),
    });
  }
  return out;
}

function overdueTasks(data: Data, c: Ctx, s: Sensitivity): Insight[] {
  const late = data.tasks.filter((t) => isOverdue(t, c.now)).sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''));
  if (late.length < THRESHOLDS.overdue_tasks[s].min) return [];
  return [{
    key: 'overdue_tasks', subject: 'all', severity: late.length >= 5 ? 'high' : 'attention',
    params: { n: late.length, min: THRESHOLDS.overdue_tasks[s].min },
    evidence: late.map((t) => ({ kind: 'task', id: t.id, day: taskDay(t, c.zone) ?? undefined })),
    plan: spread(nextDays(c.today, 4), late.slice(0, 6).map((t) => taskItem(t)), () => null, 0, 2),
    fingerprint: fp(late.map((t) => t.id)),
  }];
}

function lectureBacklog(data: Data, c: Ctx, s: Sensitivity, backlog: Map<string, Lecture[]>, covered: Set<string>): Insight[] {
  const min = THRESHOLDS.lecture_backlog[s].min;
  const out: Insight[] = [];
  for (const [courseId, lectures] of backlog) {
    if (lectures.length < min || covered.has(courseId)) continue;
    const exam = upcomingExams(data, c.now).find((x) => x.courseId === courseId && daysUntil(x.startsAt, c.today, c.zone) <= FIXED.horizonDays);
    const d = exam ? Math.max(1, daysUntil(exam.startsAt, c.today, c.zone)) : Math.min(7, Math.ceil(lectures.length / 2));
    const plan = exam
      ? spread(nextDays(c.today, d), lectures.slice(0, 10).map(lectureItem), examItem(exam), Math.min(2, Math.max(0, d - 1)))
      : spread(nextDays(c.today, d), lectures.slice(0, 10).map(lectureItem), () => null, 0, 2);
    out.push({
      key: 'lecture_backlog', subject: courseId, severity: lectures.length >= min * 2 ? 'high' : 'attention',
      params: { n: lectures.length, min, examDays: exam ? d : -1 },
      evidence: [{ kind: 'course', id: courseId }, ...lectures.map((l) => ({ kind: 'lecture' as const, id: l.id })), ...(exam ? [{ kind: 'exam' as const, id: exam.id, value: d }] : [])],
      plan, fingerprint: fp([courseId, ...lectures.map((l) => l.id), exam?.id ?? '']),
    });
  }
  return out;
}

interface Deadline { kind: 'task' | 'exam'; id: string; day: string; courseId: string | null }
function deadlinesAhead(data: Data, c: Ctx): Deadline[] {
  const end = addDaysKey(c.today, FIXED.horizonDays - 1);
  const out: Deadline[] = [];
  for (const t of data.tasks) {
    const day = isOpen(t) ? taskDay(t, c.zone) : null;
    if (day && day >= c.today && day <= end && !isOverdue(t, c.now)) out.push({ kind: 'task', id: t.id, day, courseId: t.courseId });
  }
  for (const x of upcomingExams(data, c.now)) {
    const day = dayKey(new Date(x.startsAt), c.zone);
    if (day <= end) out.push({ kind: 'exam', id: x.id, day, courseId: x.courseId });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.kind.localeCompare(b.kind));
}

function deadlineCluster(data: Data, c: Ctx, s: Sensitivity): Insight[] {
  const t = THRESHOLDS.deadline_cluster[s];
  const list = deadlinesAhead(data, c);
  for (let i = 0; i < list.length; i++) {
    const from = list[i].day;
    const to = addDaysKey(from, t.window - 1);
    const inWin = list.filter((d) => d.day >= from && d.day <= to);
    if (inWin.length < t.count) continue;
    const before = Math.max(1, daysBetweenKeys(c.today, from));
    const tasks = inWin.filter((d) => d.kind === 'task').map((d) => data.tasks.find((k) => k.id === d.id)).filter((k): k is Task => Boolean(k));
    return [{
      key: 'deadline_cluster', subject: from, severity: daysBetweenKeys(c.today, from) <= 2 ? 'high' : 'attention',
      params: { n: inWin.length, window: t.window, count: t.count, from, to, before: daysBetweenKeys(c.today, from) },
      evidence: inWin.map((d) => ({ kind: d.kind, id: d.id, day: d.day })),
      plan: spread(nextDays(c.today, before), tasks.slice(0, 6).map((k) => taskItem(k)), () => null, 0, 2),
      fingerprint: fp([from, ...inWin.map((d) => d.id)]),
    }];
  }
  return [];
}

function courseNeglected(data: Data, c: Ctx, s: Sensitivity): Insight[] {
  const sem = homeSemester(data.semesters, c.today);
  if (!sem) return [];
  const courses = data.courses.filter((k) => k.semesterId === sem.id && countsTowardsLoad(k) && k.credits > 0);
  const credits = courses.reduce((sum, k) => sum + k.credits, 0);
  const total = recentSeconds(data, c, FIXED.lookbackDays, null);
  if (courses.length < 2 || credits <= 0 || total < FIXED.minStudyHoursForShares * 3600) return [];
  const factor = THRESHOLDS.course_neglected[s].factor;
  return courses.map((k) => {
    const share = k.credits / credits;
    const studied = recentSeconds(data, c, FIXED.lookbackDays, k.id);
    return { k, share, studied, studyShare: studied / total };
  }).filter((r) => r.share >= FIXED.minCreditShare && r.studyShare < r.share * factor)
    .sort((a, b) => a.studyShare / a.share - b.studyShare / b.share).slice(0, 2)
    .map((r) => ({
      key: 'course_neglected' as const, subject: r.k.id, severity: 'attention' as const,
      params: { share: Math.round(r.share * 100), studyShare: Math.round(r.studyShare * 100), hours: hours(r.studied), total: hours(total), factor, lookback: FIXED.lookbackDays },
      evidence: [{ kind: 'course' as const, id: r.k.id, value: hours(r.studied) }],
      plan: [1, 3].map((n) => ({ day: addDaysKey(c.today, n), courseId: r.k.id, lectureId: null, taskId: null, examId: null, title: '', plannedMinutes: 60 })),
      fingerprint: fp([r.k.id, Math.round(r.share * 100), Math.round(r.studyShare * 20)]),
    }));
}

function loadRising(data: Data, c: Ctx, s: Sensitivity): Insight[] {
  const sem = homeSemester(data.semesters, c.today);
  if (!sem) return [];
  const weeks = workload(data, sem, c.weekStart, c.today, c.zone);
  const i = weeks.findIndex((w) => w.current);
  if (i < 2 || i + 1 >= weeks.length) return [];
  const score = (w: (typeof weeks)[number]) => w.tasksDue + w.exams * 2;
  const past = weeks.slice(Math.max(0, i - 4), i);
  const avg = past.reduce((sum, w) => sum + score(w), 0) / past.length;
  const next = weeks[i + 1];
  const factor = THRESHOLDS.load_rising[s].factor;
  if (score(next) < FIXED.minNextWeekDeadlines || score(next) < avg * factor) return [];
  const tasks = data.tasks.filter((t) => isOpen(t) && (taskDay(t, c.zone) ?? '') >= next.from && (taskDay(t, c.zone) ?? '') <= next.to)
    .sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''));
  const left = Math.max(1, daysBetweenKeys(c.today, weeks[i].to) + 1);
  return [{
    key: 'load_rising', subject: next.from, severity: 'attention',
    params: { next: score(next), avg: Math.round(avg * 10) / 10, factor, weeks: past.length, tasks: next.tasksDue, exams: next.exams },
    evidence: [...past.map((w) => ({ kind: 'week' as const, id: w.from, value: score(w) })), { kind: 'week', id: next.from, value: score(next) },
      ...tasks.map((t) => ({ kind: 'task' as const, id: t.id }))],
    plan: spread(nextDays(c.today, left), tasks.slice(0, 4).map((t) => taskItem(t)), () => null, 0, 1),
    fingerprint: fp([next.from, score(next), Math.round(avg * 10)]),
  }];
}

function planSlipping(data: Data, c: Ctx, s: Sensitivity): Insight[] {
  const ratio = THRESHOLDS.plan_slipping[s].ratio;
  const cur = weekOf(c.today, c.weekStart);
  const weeks = [1, 2].map((n) => weekOf(addDaysKey(cur.from, -7 * n), c.weekStart));
  const rows = weeks.map((w) => {
    const items = itemsIn(data.items, w);
    const done = items.filter((x) => x.status === 'done').length;
    return { w, total: items.length, done, r: items.length ? done / items.length : 1 };
  });
  if (!rows.every((r) => r.total >= FIXED.minItemsPerWeek && r.r < ratio)) return [];
  return [{
    key: 'plan_slipping', subject: cur.from, severity: 'attention',
    params: { a: Math.round(rows[1].r * 100), b: Math.round(rows[0].r * 100), ratio: Math.round(ratio * 100), min: FIXED.minItemsPerWeek },
    evidence: rows.slice().reverse().map((r) => ({ kind: 'week' as const, id: r.w.from, value: Math.round(r.r * 100) })),
    plan: [], fingerprint: fp(rows.map((r) => `${r.w.from}:${r.done}/${r.total}`)),
  }];
}

// ------------------------------------------------------------------ Phase 7B: review before an exam (Q-55 a, Q-52 a)

function reviewInsight(key: 'review_weak' | 'review_plan', c: Ctx, x: Exam, d: number, weak: ReturnType<typeof weakTopics>, due: number, window: number, minDue: number): Insight {
  const examDay = dayKey(new Date(x.startsAt), c.zone);
  return {
    key, subject: x.id, severity: key === 'review_weak' && d <= 3 ? 'high' : 'attention',
    params: { days: d, weak: weak.length, due, window, minDue, topics: weak.slice(0, 4).map((w) => w.topic).join(' · ') },
    evidence: [{ kind: 'exam', id: x.id, value: d }, { kind: 'course', id: x.courseId }],
    plan: reviewPlan(weak, x, c.today, examDay),
    fingerprint: fp([x.id, x.startsAt, ...weak.map((w) => `${w.key}:${Math.round(w.rate * 10)}`), Math.floor(due / 5)]),
  };
}

/** Q-55 (a): an exam soon, with weak topics in its course or many cards due. */
function reviewWeak(data: Data, c: Ctx, s: Sensitivity): Insight[] {
  const t = THRESHOLDS.review_weak[s];
  const out: Insight[] = [];
  for (const x of upcomingExams(data, c.now)) {
    const d = daysUntil(x.startsAt, c.today, c.zone);
    if (d > t.days) break;
    const weak = weakTopics(data, x.courseId);
    const due = dueInCourse(data.decks ?? [], data.cards ?? [], x.courseId, c.today);
    if (!weak.length && due < t.due) continue;
    out.push(reviewInsight('review_weak', c, x, d, weak, due, t.days, t.due));
  }
  return out;
}

/** Q-52 (a): the review plan offered on an exam's review page, whatever the rules say (null once the exam is past). */
export function reviewPlanInsight(data: Data, c: Ctx, x: Exam): Insight | null {
  if (examPhase(x, c.now) !== 'upcoming') return null;
  const d = daysUntil(x.startsAt, c.today, c.zone);
  return reviewInsight('review_plan', c, x, d, weakTopics(data, x.courseId), dueInCourse(data.decks ?? [], data.cards ?? [], x.courseId, c.today), 0, 0);
}

/** Every warning that applies now, most urgent first (the student's turned-off rules left out). */
export function computeInsights(data: Data, c: Ctx, settings: Pick<InsightSettings, 'sensitivity' | 'disabled'>): Insight[] {
  const s = settings.sensitivity;
  const on = (k: RuleKey) => !settings.disabled.includes(k);
  const backlog = backlogByCourse(data, c.now);
  const exams = on('exam_unprepared') ? examUnprepared(data, c, s, backlog) : [];
  // a course whose exam already has a warning is not warned twice for its lectures (not repetitive)
  const covered = new Set(exams.map((i) => data.exams.find((x) => x.id === i.subject)?.courseId ?? ''));
  const all = [
    ...exams,
    ...(on('review_weak') ? reviewWeak(data, c, s) : []),
    ...(on('overdue_tasks') ? overdueTasks(data, c, s) : []),
    ...(on('lecture_backlog') ? lectureBacklog(data, c, s, backlog, covered) : []),
    ...(on('deadline_cluster') ? deadlineCluster(data, c, s) : []),
    ...(on('course_neglected') ? courseNeglected(data, c, s) : []),
    ...(on('load_rising') ? loadRising(data, c, s) : []),
    ...(on('plan_slipping') ? planSlipping(data, c, s) : []),
  ];
  return all.sort((a, b) => (a.severity === b.severity ? RULES.indexOf(a.key as RuleKey) - RULES.indexOf(b.key as RuleKey) : a.severity === 'high' ? -1 : 1));
}

// ------------------------------------------------------------------ the student's answers (Q-30 a)

export type View = { state: 'new' } | { state: 'answered'; response: InsightResponse } | { state: 'hidden'; response: InsightResponse };
export const responseFor = (responses: InsightResponse[], i: Pick<Insight, 'key' | 'subject'>) => responses.find((r) => r.ruleKey === i.key && r.subject === i.subject);

/**
 * A warning is shown again only when its evidence changed (a dismissal is for THAT evidence), or
 * when a "later" has passed. An accepted one stays listed as handled, with its undo.
 */
export function viewOf(i: Insight, responses: InsightResponse[], now: Date): View {
  const r = responseFor(responses, i);
  if (!r || r.fingerprint !== i.fingerprint) return { state: 'new' };
  if (r.status === 'snoozed') return r.snoozedUntil && new Date(r.snoozedUntil).getTime() > now.getTime() ? { state: 'hidden', response: r } : { state: 'new' };
  if (r.status === 'dismissed') return { state: 'hidden', response: r };
  return { state: 'answered', response: r };
}

/** Suggested items whose day is still today or later, with a valid length (what can be added). */
export const addable = (plan: Suggestion[], today: string): Suggestion[] => plan.filter((p) => p.day >= today && p.plannedMinutes >= 5 && p.plannedMinutes <= 720);

/** The weeks (their first day) the plan items fall in — a plan is created for any that has none. */
export const weeksOf = (plan: Suggestion[], weekStart: number): string[] => [...new Set(plan.map((p) => startOfWeekKey(p.day, weekStart)))].sort();

// ------------------------------------------------------------------ progress page (§27)

export interface Rates { lecturesPassed: number; lecturesDone: number; tasksDue: number; tasksDone: number; overdue: number; studySeconds: number; studyDays: number; days: number }

/** Facts for a period: lectures whose time passed / studied, tasks due / done, late tasks now, study time, days with study. */
export function rates(data: Pick<AcademicData, 'lectures' | 'tasks' | 'sessions' | 'courses'>, from: string, to: string, c: Ctx, semesterCourseIds: Set<string> | null): Rates {
  const inCourse = (id: string | null) => !semesterCourseIds || (id !== null && semesterCourseIds.has(id));
  const lectures = data.lectures.filter((l) => inCourse(l.courseId) && !l.cancelledAt && new Date(l.startsAt).getTime() + l.durationMinutes * 60000 <= c.now.getTime())
    .filter((l) => { const d = dayKey(new Date(l.startsAt), c.zone); return d >= from && d <= to; });
  const tasks = data.tasks.filter((t) => !t.archivedAt && inCourse(t.courseId)).filter((t) => { const d = taskDay(t, c.zone); return d !== null && d >= from && d <= to && d <= c.today; });
  const sessions = sessionsIn(data.sessions, from, to, c.zone).filter((x) => !semesterCourseIds || inCourse(x.courseId) || x.courseId === null);
  const days = new Set(sessions.map((x) => dayKey(new Date(x.startedAt), c.zone)));
  return {
    lecturesPassed: lectures.length, lecturesDone: lectures.filter((l) => l.studyStatus === 'done').length,
    tasksDue: tasks.length, tasksDone: tasks.filter((t) => t.status === 'done').length,
    overdue: data.tasks.filter((t) => inCourse(t.courseId) && isOverdue(t, c.now)).length,
    studySeconds: sessions.reduce((sum, x) => sum + x.activeSeconds, 0), studyDays: days.size, days: daysBetweenKeys(from, to < c.today ? to : c.today) + 1,
  };
}

export type Period = 'week' | 'month' | 'semester';
export function periodRange(p: Period, c: Ctx, sem: Pick<Semester, 'startsOn' | 'endsOn'> | null): { from: string; to: string } {
  if (p === 'week') return weekOf(c.today, c.weekStart);
  if (p === 'month' || !sem) return { from: addDaysKey(c.today, -29), to: c.today };
  return { from: sem.startsOn, to: sem.endsOn < c.today ? sem.endsOn : c.today };
}

export const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);

