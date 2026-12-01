import type { Course, Exam, ItemKind, Lecture, PlanItemInput, Task } from '../courses/api';
import { addDaysKey, dayKey } from '../../../src/lib/tz';
import type { PlanDraft, Suggestion, Unplaced } from './planner';

/**
 * 14I (B3-1 a) pure rules — the smart weekly plan. The rule-based draft (planner.ts) finds what is to do
 * and how much room each day has from HER minutes per day; the assistant then arranges it, adds exam
 * preparation and her open tasks, and says why. These helpers build what is sent (only her own records,
 * as short lines) and turn each item the assistant returns back into a plan item. Nothing is written
 * here: she accepts the items she wants (P-6 a). Unit-tested by tests/product/unit-weekly.mjs.
 */
export interface AiPlanItem { ref: string; day: string; minutes: number; title: string; why: string }
export interface AiPlanBody {
  today: string; note: string;
  days: Array<{ day: string; free: number }>;
  candidates: Array<{ key: string; course: string; label: string; minutes: number; kind: 'watch' | 'study' | 'review'; why: string; earliest: string | null }>;
  exams: Array<{ id: string; course: string; title: string; date: string; readiness: number | null; topics: string }>;
  tasks: Array<{ id: string; course: string; title: string; due: string | null; priority: string }>;
}
type Cand = Suggestion | Unplaced;

/** What is sent: the open days with their free minutes, the draft's items (placed or not), the exams of the next 4 weeks, her open tasks (soonest first). */
export function planBody(p: {
  draft: PlanDraft; today: string; to: string; timeZone: string; note: string;
  courses: Course[]; lectures: Lecture[]; exams: Exam[]; tasks: Task[];
  label: (c: Cand) => string;
}): AiPlanBody {
  const cname = (id: string | null) => (id ? p.courses.find((c) => c.id === id)?.name ?? '' : '');
  const days = p.draft.days.filter((d) => d.day >= p.today).map((d) => ({ day: d.day, free: Math.max(0, d.capacity - d.fixed - d.planned) }));
  const earliest = (c: Cand): string | null => {
    if (!c.lectureId || c.reason !== 'thisWeek') return null;
    const l = p.lectures.find((x) => x.id === c.lectureId);
    return l ? (l.publishedOn || dayKey(new Date(l.startsAt), p.timeZone)) : null;
  };
  const candidates = [...p.draft.suggestions, ...p.draft.unplaced].slice(0, 60).map((c) => ({
    key: c.key, course: cname(c.courseId), label: p.label(c).slice(0, 200), minutes: c.minutes, kind: c.kind, why: c.reason, earliest: earliest(c),
  }));
  const until = addDaysKey(p.today, 28);
  const exams = p.exams.map((e) => ({ e, date: dayKey(new Date(e.startsAt), p.timeZone) }))
    .filter(({ date }) => date > p.today && date <= until).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 20)
    .map(({ e, date }) => ({ id: e.id, course: cname(e.courseId), title: e.title || cname(e.courseId), date, readiness: e.readiness, topics: e.topics.slice(0, 600) }));
  const due = (t: Task) => (t.dueAt ? dayKey(new Date(t.dueAt), p.timeZone) : null);
  const tasks = p.tasks.filter((t) => t.status !== 'done' && !t.archivedAt && (due(t) ?? '9999') >= p.today)
    .sort((a, b) => (due(a) ?? '9999').localeCompare(due(b) ?? '9999')).slice(0, 40)
    .map((t) => ({ id: t.id, course: cname(t.courseId), title: t.title.slice(0, 200), due: due(t), priority: t.priority }));
  return { today: p.today, note: p.note.trim().slice(0, 500), days, candidates, exams, tasks };
}

/** One item of the assistant's plan as a plan item (its link and kind), or null when it no longer matches her records. */
export function itemOf(a: AiPlanItem, p: { draft: PlanDraft; exams: Exam[]; tasks: Task[]; label: (c: Cand) => string }): (PlanItemInput & { kind: ItemKind }) | null {
  const base = { day: a.day, plannedMinutes: Math.max(5, Math.min(720, Math.round(a.minutes))), lectureId: null, taskId: null, examId: null };
  if (a.ref.startsWith('task:')) {
    const t = p.tasks.find((x) => `task:${x.id}` === a.ref);
    return t ? { ...base, courseId: t.courseId, taskId: t.id, title: t.title.slice(0, 200), kind: 'general' } : null;
  }
  if (a.ref.startsWith('exam:')) {
    const e = p.exams.find((x) => `exam:${x.id}` === a.ref);
    return e ? { ...base, courseId: e.courseId, examId: e.id, title: (a.title || e.title).slice(0, 200), kind: 'study' } : null;
  }
  const c = [...p.draft.suggestions, ...p.draft.unplaced].find((x) => x.key === a.ref);
  if (!c) return null;
  return { ...base, courseId: c.courseId, lectureId: c.lectureId, title: c.lectureId ? '' : p.label(c).slice(0, 200), kind: c.kind };
}
