import type { Course, CourseStatus, Semester, SemesterInput } from './api';

/**
 * Phase 3A pure rules (no React, no network) — unit-tested by tests/product/unit-courses.mjs.
 * Dates of a semester are calendar days ('YYYY-MM-DD') with no time zone; "today" is the
 * student's local day in their chosen time zone (D-24).
 */

const DAY = 86400000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const toUtc = (d: string): number => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));

export function isIsoDate(d: string): boolean {
  if (!ISO.test(d)) return false;
  const t = new Date(toUtc(d));
  return t.toISOString().slice(0, 10) === d;
}

/** The student's calendar day in `timeZone`, as 'YYYY-MM-DD'. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (k: string) => parts.find((p) => p.type === k)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Whole days from a to b (b − a). */
export const daysBetween = (a: string, b: string): number => Math.round((toUtc(b) - toUtc(a)) / DAY);

export type SemesterPhase = 'upcoming' | 'ongoing' | 'ended';
export function semesterPhase(s: Pick<Semester, 'startsOn' | 'endsOn'>, today: string): SemesterPhase {
  if (today < s.startsOn) return 'upcoming';
  if (today > s.endsOn) return 'ended';
  return 'ongoing';
}

/** Week 1 starts on the first day of the semester. `current` only while it is running. */
export function semesterWeeks(s: Pick<Semester, 'startsOn' | 'endsOn'>, today: string): { total: number; current: number | null } {
  const total = Math.ceil((daysBetween(s.startsOn, s.endsOn) + 1) / 7);
  const current = semesterPhase(s, today) === 'ongoing' ? Math.floor(daysBetween(s.startsOn, today) / 7) + 1 : null;
  return { total, current };
}

/** Q-3 (a): suggest the semester containing today, only when the student has no current one. */
export function suggestedCurrent(semesters: Semester[], today: string): Semester | null {
  if (semesters.some((s) => s.isCurrent)) return null;
  const running = semesters.filter((s) => semesterPhase(s, today) === 'ongoing');
  return running.length === 1 ? running[0] : null;
}

/** Semester shown first on the courses page: current, else running today, else the latest. */
export function defaultSemesterId(semesters: Semester[], today: string): string | null {
  const cur = semesters.find((s) => s.isCurrent) ?? semesters.find((s) => semesterPhase(s, today) === 'ongoing');
  if (cur) return cur.id;
  return [...semesters].sort((a, b) => b.startsOn.localeCompare(a.startsOn))[0]?.id ?? null;
}

/** Courses that count towards a semester's load: not archived, not withdrawn. */
export const countsTowardsLoad = (c: Pick<Course, 'archivedAt' | 'status'>): boolean => !c.archivedAt && c.status !== 'withdrawn';
export function creditTotal(courses: Array<Pick<Course, 'archivedAt' | 'status' | 'credits'>>): number {
  return courses.filter(countsTowardsLoad).reduce((s, c) => s + c.credits, 0);
}

// ------------------------------------------------------------------ validation
// Error values are text keys under product.student.courses.v (the screens translate them).

export type Errors<K extends string> = Partial<Record<K, string>>;

export function validateSemester(s: SemesterInput, others: Semester[], selfId?: string): Errors<'name' | 'startsOn' | 'endsOn' | 'notes'> {
  const e: Errors<'name' | 'startsOn' | 'endsOn' | 'notes'> = {};
  const name = s.name.trim();
  if (!name) e.name = 'required';
  else if (name.length > 80) e.name = 'tooLong';
  else if (others.some((o) => o.id !== selfId && o.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) e.name = 'duplicateSemester';
  if (!s.startsOn) e.startsOn = 'required';
  else if (!isIsoDate(s.startsOn)) e.startsOn = 'date';
  if (!s.endsOn) e.endsOn = 'required';
  else if (!isIsoDate(s.endsOn)) e.endsOn = 'date';
  if (!e.startsOn && !e.endsOn) {
    const d = daysBetween(s.startsOn, s.endsOn);
    if (d <= 0) e.endsOn = 'endAfterStart';
    else if (d > 366) e.endsOn = 'maxYear';
  }
  if (s.notes.length > 2000) e.notes = 'tooLong';
  return e;
}

export interface CourseDraft {
  name: string; code: string; section: string; semesterId: string; specializationId: string;
  credits: string; instructors: string[]; description: string; status: CourseStatus;
}

export function parseCredits(v: string): number | null {
  const t = v.trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d)?$/.test(t)) return null;
  const n = Number(t);
  return n * 2 === Math.floor(n * 2) && n <= 20 ? n : null;
}

export function validateCourse(c: CourseDraft, siblings: Course[], selfId?: string): Errors<'name' | 'code' | 'section' | 'semesterId' | 'credits' | 'instructors' | 'description'> {
  const e: Errors<'name' | 'code' | 'section' | 'semesterId' | 'credits' | 'instructors' | 'description'> = {};
  const name = c.name.trim();
  if (!name) e.name = 'required';
  else if (name.length > 120) e.name = 'tooLong';
  const code = c.code.trim();
  if (code.length > 20) e.code = 'tooLong';
  else if (code && siblings.some((o) => o.id !== selfId && o.semesterId === c.semesterId && o.code.toLocaleLowerCase() === code.toLocaleLowerCase())) e.code = 'duplicateCode';
  if (c.section.trim().length > 20) e.section = 'tooLong';
  if (!c.semesterId) e.semesterId = 'required';
  if (parseCredits(c.credits) === null) e.credits = 'credits';
  const names = c.instructors.map((x) => x.trim()).filter(Boolean);
  if (names.length > 5) e.instructors = 'instructorsMax';
  else if (names.some((x) => x.length > 80)) e.instructors = 'tooLong';
  else if (new Set(names.map((x) => x.toLocaleLowerCase())).size !== names.length) e.instructors = 'instructorDuplicate';
  if (c.description.length > 2000) e.description = 'tooLong';
  return e;
}

// ------------------------------------------------------------------ list

export type CourseSort = 'name' | 'code' | 'credits' | 'updated';
export interface CourseFilter { semesterId: string | 'all'; status: CourseStatus | 'all'; archived: boolean; term: string; sort: CourseSort; lang: string }

export function filterCourses(courses: Course[], f: CourseFilter): Course[] {
  const needle = f.term.trim().toLocaleLowerCase();
  const collator = new Intl.Collator(f.lang);
  return courses
    .filter((c) => (f.semesterId === 'all' || c.semesterId === f.semesterId)
      && (f.status === 'all' || c.status === f.status)
      && (f.archived ? Boolean(c.archivedAt) : !c.archivedAt)
      && (!needle || `${c.name} ${c.code} ${c.section} ${c.instructors.join(' ')}`.toLocaleLowerCase().includes(needle)))
    .sort((a, b) => (f.sort === 'code' ? collator.compare(a.code, b.code) || collator.compare(a.name, b.name)
      : f.sort === 'credits' ? b.credits - a.credits || collator.compare(a.name, b.name)
        : f.sort === 'updated' ? b.updatedAt.localeCompare(a.updatedAt)
          : collator.compare(a.name, b.name)));
}
