import type { PostgrestError } from '@supabase/supabase-js';
import { browserClient } from '../../supabase/client';

/**
 * Phase 3A data access: the student's own semesters, courses and specializations.
 * Every call goes through the browser client with the student's session, so the database
 * (RLS: owner + content gate) decides what is visible and writable — never this file.
 */

export const COURSE_COLORS = ['brand', 'gold', 'success', 'warning', 'danger', 'neutral'] as const;
export const COURSE_ICONS = ['book', 'layers', 'grad', 'flag', 'chart', 'spark', 'star', 'cards', 'map', 'grid'] as const;
export const COURSE_STATUSES = ['in_progress', 'completed', 'withdrawn'] as const;
export type CourseColor = (typeof COURSE_COLORS)[number];
export type CourseIcon = (typeof COURSE_ICONS)[number];
export type CourseStatus = (typeof COURSE_STATUSES)[number];

/** Same limits as the database (supabase/migrations/20261111000100_academic_3a.sql). */
export const LIMITS = {
  semesterName: 80, semesterNotes: 2000, semesterDays: 366,
  courseName: 120, code: 20, section: 20, instructors: 5, instructorName: 80, description: 2000, notes: 5000,
  creditsMax: 20, specializationName: 80,
} as const;

export interface Semester { id: string; name: string; startsOn: string; endsOn: string; isCurrent: boolean; notes: string }
export interface Specialization { id: string; name: string }
export interface Course {
  id: string; semesterId: string; specializationId: string | null;
  name: string; code: string; section: string; instructors: string[]; description: string;
  credits: number; color: CourseColor; icon: CourseIcon; status: CourseStatus;
  archivedAt: string | null; notes: string; updatedAt: string;
}
export interface AcademicData { semesters: Semester[]; courses: Course[]; specializations: Specialization[] }

export type SemesterInput = Omit<Semester, 'id'>;
export type CourseInput = Omit<Course, 'id' | 'archivedAt' | 'notes' | 'updatedAt'>;

/** What went wrong, in terms the screens can explain (texts: product.student.courses.errors.*). */
export type AcademicErrorCode =
  | 'readOnly' | 'duplicateCode' | 'duplicateSemester' | 'duplicateSpecialization' | 'semesterHasCourses'
  | 'limit' | 'invalid' | 'notFound' | 'network' | 'unknown';

export class AcademicError extends Error {
  constructor(public code: AcademicErrorCode, message?: string) { super(message ?? code); }
}

export function toAcademicError(e: PostgrestError | Error | unknown): AcademicError {
  if (e instanceof AcademicError) return e;
  const err = e as Partial<PostgrestError> & { message?: string; name?: string };
  const msg = `${err.message ?? ''} ${err.details ?? ''}`;
  switch (err.code) {
    case '23505':
      if (msg.includes('courses_code_unique')) return new AcademicError('duplicateCode', msg);
      if (msg.includes('semesters_name_unique')) return new AcademicError('duplicateSemester', msg);
      if (msg.includes('specializations_name_unique')) return new AcademicError('duplicateSpecialization', msg);
      return new AcademicError('invalid', msg);
    case '23503':
      return new AcademicError(msg.includes('courses_semester_fk') && msg.includes('update or delete on table') ? 'semesterHasCourses' : 'invalid', msg);
    case '42501':
      return new AcademicError('readOnly', msg);
    case '22023':
      return new AcademicError(msg.includes('limit:') ? 'limit' : 'invalid', msg);
    case '23514': case '22001': case '22P02': case '22007': case '22008': case '23502':
      return new AcademicError('invalid', msg);
    default:
      if (/fetch|network|Load failed|NetworkError/i.test(msg) || err.name === 'TypeError') return new AcademicError('network', msg);
      return new AcademicError('unknown', msg);
  }
}

type Row = Record<string, unknown>;
const toSemester = (r: Row): Semester => ({
  id: String(r.id), name: String(r.name), startsOn: String(r.starts_on), endsOn: String(r.ends_on),
  isCurrent: Boolean(r.is_current), notes: String(r.notes ?? ''),
});
const toCourse = (r: Row): Course => ({
  id: String(r.id), semesterId: String(r.semester_id), specializationId: r.specialization_id ? String(r.specialization_id) : null,
  name: String(r.name), code: String(r.code ?? ''), section: String(r.section ?? ''),
  instructors: Array.isArray(r.instructors) ? (r.instructors as unknown[]).map(String) : [],
  description: String(r.description ?? ''), credits: Number(r.credits), color: r.color as CourseColor, icon: r.icon as CourseIcon,
  status: r.status as CourseStatus, archivedAt: r.archived_at ? String(r.archived_at) : null, notes: String(r.notes ?? ''),
  updatedAt: String(r.updated_at),
});
const SEM_COLS = 'id,name,starts_on,ends_on,is_current,notes';
const COURSE_COLS = 'id,semester_id,specialization_id,name,code,section,instructors,description,credits,color,icon,status,archived_at,notes,updated_at';

async function run<T>(p: PromiseLike<{ data: T | null; error: PostgrestError | null }>): Promise<T> {
  let res: { data: T | null; error: PostgrestError | null };
  try { res = await p; } catch (e) { throw toAcademicError(e); }
  if (res.error) throw toAcademicError(res.error);
  return res.data as T;
}
/** A write that matched no row: hidden by RLS (deleted elsewhere, or access changed). */
function one<T>(rows: T[]): T {
  if (!rows.length) throw new AcademicError('notFound');
  return rows[0];
}

export async function loadAcademic(): Promise<AcademicData> {
  const db = browserClient();
  const [semesters, courses, specializations] = await Promise.all([
    run(db.from('semesters').select(SEM_COLS).order('starts_on', { ascending: false })),
    run(db.from('courses').select(COURSE_COLS).order('name')),
    run(db.from('specializations').select('id,name').order('name')),
  ]);
  return {
    semesters: (semesters as Row[]).map(toSemester),
    courses: (courses as Row[]).map(toCourse),
    specializations: (specializations as Row[]).map((r) => ({ id: String(r.id), name: String(r.name) })),
  };
}

const semesterRow = (s: Partial<SemesterInput>): Row => {
  const r: Row = {};
  if (s.name !== undefined) r.name = s.name.trim();
  if (s.startsOn !== undefined) r.starts_on = s.startsOn;
  if (s.endsOn !== undefined) r.ends_on = s.endsOn;
  if (s.isCurrent !== undefined) r.is_current = s.isCurrent;
  if (s.notes !== undefined) r.notes = s.notes;
  return r;
};
const courseRow = (c: Partial<Course>): Row => {
  const r: Row = {};
  if (c.semesterId !== undefined) r.semester_id = c.semesterId;
  if (c.specializationId !== undefined) r.specialization_id = c.specializationId;
  if (c.name !== undefined) r.name = c.name.trim();
  if (c.code !== undefined) r.code = c.code.trim();
  if (c.section !== undefined) r.section = c.section.trim();
  if (c.instructors !== undefined) r.instructors = c.instructors.map((x) => x.trim()).filter(Boolean);
  if (c.description !== undefined) r.description = c.description;
  if (c.credits !== undefined) r.credits = c.credits;
  if (c.color !== undefined) r.color = c.color;
  if (c.icon !== undefined) r.icon = c.icon;
  if (c.status !== undefined) r.status = c.status;
  if (c.archivedAt !== undefined) r.archived_at = c.archivedAt;
  if (c.notes !== undefined) r.notes = c.notes;
  return r;
};

export async function createSemester(s: SemesterInput): Promise<Semester> {
  return toSemester(await run(browserClient().from('semesters').insert(semesterRow(s)).select(SEM_COLS).single()) as Row);
}
export async function updateSemester(id: string, s: Partial<SemesterInput>): Promise<Semester> {
  return toSemester(one(await run(browserClient().from('semesters').update(semesterRow(s)).eq('id', id).select(SEM_COLS)) as Row[]));
}
export async function deleteSemester(id: string): Promise<void> {
  one(await run(browserClient().from('semesters').delete().eq('id', id).select('id')) as Row[]);
}

export async function createCourse(c: CourseInput): Promise<Course> {
  return toCourse(await run(browserClient().from('courses').insert(courseRow(c)).select(COURSE_COLS).single()) as Row);
}
export async function updateCourse(id: string, c: Partial<Course>): Promise<Course> {
  return toCourse(one(await run(browserClient().from('courses').update(courseRow(c)).eq('id', id).select(COURSE_COLS)) as Row[]));
}
export async function deleteCourse(id: string): Promise<void> {
  one(await run(browserClient().from('courses').delete().eq('id', id).select('id')) as Row[]);
}

export async function createSpecialization(name: string): Promise<Specialization> {
  const r = await run(browserClient().from('specializations').insert({ name: name.trim() }).select('id,name').single()) as Row;
  return { id: String(r.id), name: String(r.name) };
}
export async function renameSpecialization(id: string, name: string): Promise<void> {
  one(await run(browserClient().from('specializations').update({ name: name.trim() }).eq('id', id).select('id')) as Row[]);
}
export async function deleteSpecialization(id: string): Promise<void> {
  one(await run(browserClient().from('specializations').delete().eq('id', id).select('id')) as Row[]);
}
