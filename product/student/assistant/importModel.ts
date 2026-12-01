import type { Course, ExamKind, ReadSession, ReadSyllabus, TimetableEntry } from '../courses/api';

/**
 * 14E / 14F — what a photographed timetable or a syllabus would add, as a preview (pure; unit-tested by
 * tests/product/unit-exam.mjs). Nothing is added until she ticks and approves (P-6 a).
 */

const norm = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[\u0623\u0625\u0622]/g, '\u0627').replace(/\u0629/g, '\u0647').replace(/\u0649/g, '\u064A').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Her course this session belongs to: the same code, else the same name (spelling-tolerant); null = a new course. */
export function matchCourse(s: Pick<ReadSession, 'course' | 'code'>, courses: Pick<Course, 'id' | 'name' | 'code' | 'archivedAt'>[]): string | null {
  const live = courses.filter((c) => !c.archivedAt);
  const code = norm(s.code).replace(/\s/g, '');
  if (code) { const byCode = live.find((c) => norm(c.code).replace(/\s/g, '') === code); if (byCode) return byCode.id; }
  const name = norm(s.course);
  return live.find((c) => norm(c.name) === name)?.id ?? null;
}

export interface SessionRow extends ReadSession { key: string; courseId: string | null; clash: boolean; exists: boolean }
/** The sessions read, each with her course (or none), whether it is already in her timetable (same course, day and start), and whether it overlaps another of hers. */
export function planTimetable(entries: ReadSession[], courses: Pick<Course, 'id' | 'name' | 'code' | 'archivedAt'>[], timetable: Pick<TimetableEntry, 'courseId' | 'weekday' | 'startTime' | 'endTime'>[]): SessionRow[] {
  return entries.map((e, i) => {
    const courseId = matchCourse(e, courses);
    const exists = courseId !== null && timetable.some((x) => x.courseId === courseId && x.weekday === e.weekday && x.startTime.slice(0, 5) === e.start);
    const clash = !exists && timetable.some((x) => x.weekday === e.weekday && x.startTime.slice(0, 5) < e.end && e.start < x.endTime.slice(0, 5));
    return { ...e, key: String(i), courseId, exists, clash };
  });
}
/** The new courses the approved sessions need (one per distinct name). */
export function newCourses(rows: SessionRow[]): Array<{ name: string; code: string; instructor: string }> {
  const seen = new Map<string, { name: string; code: string; instructor: string }>();
  for (const r of rows) if (!r.courseId && !seen.has(norm(r.course))) seen.set(norm(r.course), { name: r.course, code: r.code, instructor: r.instructor });
  return [...seen.values()];
}
export const courseKey = (name: string): string => norm(name);

/** 14F: a syllabus exam kind → hers (practical → other; project stays hers to choose). */
export const examKindOf = (k: ReadSyllabus['exams'][number]['kind']): ExamKind => (k === 'quiz' || k === 'midterm' || k === 'final' ? k : 'other');

/** 14F: the grading parts' weights add up to 100 (± 0.5)? (her grade calculator needs it to be exact). */
export const weightsOk = (parts: Array<{ weight: number }>): boolean => Math.abs(parts.reduce((s, p) => s + p.weight, 0) - 100) <= 0.5;

/** 14F: a grading part that is the final exam (English "final" or the Arabic word for final). */
export const isFinalPart = (name: string): boolean => /final|\u0646\u0647\u0627\u0626\u064A/i.test(name);
