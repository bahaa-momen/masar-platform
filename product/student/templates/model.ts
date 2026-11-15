import type { Course, Exam, PlanItem, Semester, TemplateItem, UserTemplate } from '../courses/api';
import { addDaysKey, dayKey, daysBetweenKeys, weekdayOfKey } from '../../../src/lib/tz';
import { isIsoDate } from '../courses/model';
import { isHm } from '../schedule/model';

/**
 * Phase 8B — templates (§25; Q-62 a). A template only PROPOSES rows (weekly-plan items, tasks or
 * semester goals); the student sees them, edits or leaves out any of them, and nothing is written
 * before she confirms (§14: no irreversible change); "undo" deletes exactly what was added.
 * Six built-in templates, and her own weekly plans saved as templates.
 * Unit-tested by tests/product/unit-capture.mjs. Texts of the proposed titles: product.student.templates.rows.*
 */
export const BUILTIN = ['weekly', 'exam', 'course', 'revision', 'assignment', 'semester'] as const;
export type BuiltinId = (typeof BUILTIN)[number];
/** What each built-in template needs from the student before it can propose anything. */
export const NEEDS: Record<BuiltinId, Array<'week' | 'course' | 'exam' | 'title' | 'dueDate' | 'semester'>> = {
  weekly: ['week'], exam: ['exam'], course: ['course'], revision: ['course'], assignment: ['title', 'dueDate', 'course'], semester: ['semester'],
};

export type RowKind = 'item' | 'task' | 'goal';
/** One proposed row; `titleKey` + `params` give its default title (the page turns it into text). */
export interface Proposal {
  kind: RowKind; titleKey: string; params: Record<string, string>; title?: string;
  /** item: its day; task: its due day ('' = no date) */
  date: string;
  /** task: its due time ('' = all day) */
  time: string;
  /** item: planned minutes */
  minutes: number;
  courseId: string | null; examId: string | null;
}
export interface Params { weekFrom: string; courseId: string; examId: string; title: string; dueDate: string; semesterId: string }
export const EMPTY_PARAMS: Params = { weekFrom: '', courseId: '', examId: '', title: '', dueDate: '', semesterId: '' };

export interface Ctx { courses: Course[]; exams: Exam[]; semesters: Semester[]; today: string; zone: string }
const FRIDAY = 5;
const p = (kind: RowKind, titleKey: string, params: Record<string, string>, o: Partial<Proposal> = {}): Proposal =>
  ({ kind, titleKey, params, date: '', time: '', minutes: 0, courseId: null, examId: null, ...o });
const later = (a: string, b: string) => (a > b ? a : b);

/** The active courses of the semester that contains `day` (or the latest one). */
export function activeCourses(courses: Course[], semesters: Semester[], day: string): Course[] {
  const sem = semesters.find((s) => s.startsOn <= day && day <= s.endsOn) ?? [...semesters].sort((a, b) => b.startsOn.localeCompare(a.startsOn))[0];
  return sem ? courses.filter((c) => c.semesterId === sem.id && !c.archivedAt && c.status === 'in_progress').sort((a, b) => a.name.localeCompare(b.name)) : [];
}

/** What a built-in template proposes, or the missing choice ('course', 'exam', …). */
export function builtinRows(id: BuiltinId, prm: Params, c: Ctx): Proposal[] | { missing: string } {
  for (const need of NEEDS[id]) {
    const v = need === 'week' ? prm.weekFrom : need === 'course' ? prm.courseId : need === 'exam' ? prm.examId : need === 'title' ? prm.title.trim() : need === 'dueDate' ? prm.dueDate : prm.semesterId;
    if (!v || ((need === 'week' || need === 'dueDate') && !isIsoDate(v))) return { missing: need };
  }
  const course = c.courses.find((x) => x.id === prm.courseId);
  if (NEEDS[id].includes('course') && !course) return { missing: 'course' };
  switch (id) {
    case 'weekly': {
      // two study sessions of 60 minutes for every active course, spread over the week's days (not Friday)
      const days = Array.from({ length: 7 }, (_, i) => addDaysKey(prm.weekFrom, i)).filter((d) => weekdayOfKey(d) !== FRIDAY);
      const list = activeCourses(c.courses, c.semesters, prm.weekFrom);
      const out: Proposal[] = [];
      list.forEach((x, i) => {
        for (const k of [0, 1]) out.push(p('item', 'study', { course: x.name }, { date: days[(i + k * Math.ceil(days.length / 2)) % days.length], minutes: 60, courseId: x.id }));
      });
      return out.sort((a, b) => a.date.localeCompare(b.date));
    }
    case 'exam': {
      const x = c.exams.find((e) => e.id === prm.examId);
      if (!x) return { missing: 'exam' };
      const examDay = dayKey(new Date(x.startsAt), c.zone);
      const name = c.courses.find((k) => k.id === x.courseId)?.name ?? '';
      const at = (back: number) => later(c.today, addDaysKey(examDay, -back));
      return [
        p('task', 'examLectures', { course: name }, { date: at(7), time: '20:00', courseId: x.courseId, examId: x.id }),
        p('task', 'examSummary', { course: name }, { date: at(5), time: '20:00', courseId: x.courseId, examId: x.id }),
        p('task', 'examPast', { course: name }, { date: at(3), time: '20:00', courseId: x.courseId, examId: x.id }),
        p('task', 'examFinal', { course: name }, { date: at(1), time: '20:00', courseId: x.courseId, examId: x.id }),
      ];
    }
    case 'course':
      return ['courseTimetable', 'courseGrades', 'courseFiles', 'courseExams'].map((k) => p('task', k, { course: course!.name }, { courseId: course!.id }));
    case 'revision':
      return [1, 3, 5, 7].map((n) => p('item', 'revise', { course: course!.name }, { date: addDaysKey(c.today, n), minutes: 30, courseId: course!.id }));
    case 'assignment': {
      const at = (back: number) => later(c.today, addDaysKey(prm.dueDate, -back));
      const title = prm.title.trim();
      return [
        p('task', 'asRead', { title }, { date: at(5), time: '20:00', courseId: course!.id }),
        p('task', 'asSources', { title }, { date: at(4), time: '20:00', courseId: course!.id }),
        p('task', 'asDraft', { title }, { date: at(2), time: '20:00', courseId: course!.id }),
        p('task', 'asSubmit', { title }, { date: later(c.today, prm.dueDate), time: '20:00', courseId: course!.id }),
      ];
    }
    case 'semester':
      if (!c.semesters.some((s) => s.id === prm.semesterId)) return { missing: 'semester' };
      return ['semGpa', 'semWeekly', 'semMid', 'semFinals'].map((k) => p('goal', k, {}));
    default:
      return [];
  }
}

/** Her own template, proposed for the week that starts on `weekFrom`. */
export function userTemplateRows(t: UserTemplate, weekFrom: string, courses: Course[]): Proposal[] {
  return t.items.map((x) => p('item', '', {}, {
    title: x.title, date: addDaysKey(weekFrom, x.day), minutes: x.minutes, courseId: x.course && courses.some((c) => c.id === x.course) ? x.course : null,
  })).sort((a, b) => a.date.localeCompare(b.date));
}

/** The items of one week, as a template (by day of the week). */
export function templateFromWeek(items: PlanItem[], weekFrom: string): TemplateItem[] {
  const to = addDaysKey(weekFrom, 6);
  return items.filter((i) => i.day >= weekFrom && i.day <= to)
    .sort((a, b) => a.day.localeCompare(b.day) || a.position - b.position)
    .map((i) => ({ day: daysBetweenKeys(weekFrom, i.day), title: i.title.trim() || '—', minutes: Math.min(720, Math.max(5, i.plannedMinutes)), course: i.courseId }));
}

// ------------------------------------------------------------------ the preview the student edits

export type Errors<K extends string> = Partial<Record<K, string>>;
export interface Draft { include: boolean; kind: RowKind; title: string; date: string; time: string; minutes: string; courseId: string | null; examId: string | null }
export const draftOf = (r: Proposal, title: string): Draft => ({ include: true, kind: r.kind, title, date: r.date, time: r.time, minutes: r.minutes ? String(r.minutes) : '', courseId: r.courseId, examId: r.examId });
export function draftErrors(d: Draft): Errors<'title' | 'date' | 'time' | 'minutes'> {
  const e: Errors<'title' | 'date' | 'time' | 'minutes'> = {};
  if (!d.include) return e;
  if (!d.title.trim()) e.title = 'title'; else if (d.title.trim().length > 200) e.title = 'titleLong';
  if (d.kind === 'item' && !isIsoDate(d.date)) e.date = 'date';
  if (d.kind === 'task' && d.date && !isIsoDate(d.date)) e.date = 'date';
  if (d.kind === 'task' && d.time && !isHm(d.time)) e.time = 'time';
  if (d.kind === 'task' && d.time && !d.date) e.date = 'date';
  if (d.kind === 'item' && (!/^\d{1,3}$/.test(d.minutes.trim()) || Number(d.minutes) < 5 || Number(d.minutes) > 720)) e.minutes = 'minutes';
  return e;
}
export const anyErrors = (list: Draft[]): boolean => list.some((d) => Object.keys(draftErrors(d)).length > 0);
export const chosen = (list: Draft[]): Draft[] => list.filter((d) => d.include);

/** Weeks (their first day) the chosen plan items fall in. */
export const weeksOf = (list: Draft[], weekStartOf: (day: string) => string): string[] =>
  [...new Set(chosen(list).filter((d) => d.kind === 'item').map((d) => weekStartOf(d.date)))].sort();

/** A template name: 1–80 characters, not one she already has. */
export function templateNameError(name: string, existing: UserTemplate[]): string | undefined {
  const n = name.trim();
  if (!n) return 'name';
  if (n.length > 80) return 'nameLong';
  if (existing.some((t) => t.name.trim() === n)) return 'nameTaken';
  return undefined;
}

// ------------------------------------------------------------------ the ideas box (Q-61 a)

/** A task made from an idea: its first line is the title (200 characters at most); the whole idea is the description unless it is just that title. */
export function taskFromNote(body: string): { title: string; description: string } {
  const text = body.trim();
  const first = text.split('\n')[0].trim();
  const title = first.length > 200 ? `${first.slice(0, 199).trimEnd()}…` : first;
  return { title, description: text === title ? '' : text };
}
