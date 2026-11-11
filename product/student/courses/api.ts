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
  // Phase 3B-1 (supabase/migrations/20261112000100_academic_3b1.sql)
  room: 40, slotNotes: 500, slotMinMinutes: 10, slotMaxMinutes: 360,
  lectureTitle: 200, lectureTopic: 500, lectureNotes: 5000, lectureMinMinutes: 5, lectureMaxMinutes: 600, lectureNumberMax: 999,
} as const;

export interface Semester { id: string; name: string; startsOn: string; endsOn: string; isCurrent: boolean; notes: string }
export interface Specialization { id: string; name: string }
export interface Course {
  id: string; semesterId: string; specializationId: string | null;
  name: string; code: string; section: string; instructors: string[]; description: string;
  credits: number; color: CourseColor; icon: CourseIcon; status: CourseStatus;
  archivedAt: string | null; notes: string; updatedAt: string;
}
/** Phase 3B-1: a weekly slot — wall-clock times ('HH:MM') in `timeZone` (D-24). */
export const SLOT_KINDS = ['lecture', 'lab', 'tutorial'] as const;
export const STUDY_STATUSES = ['not_started', 'in_progress', 'done'] as const;
export const ATTENDANCE = ['unrecorded', 'attended', 'absent'] as const;
export const TIME_ZONES = ['Asia/Hebron', 'Asia/Gaza', 'Asia/Amman'] as const;
export type SlotKind = (typeof SLOT_KINDS)[number];
export type StudyStatus = (typeof STUDY_STATUSES)[number];
export type Attendance = (typeof ATTENDANCE)[number];
export type TimeZoneId = (typeof TIME_ZONES)[number];
export const zoneOf = (tz: string): TimeZoneId => ((TIME_ZONES as readonly string[]).includes(tz) ? (tz as TimeZoneId) : 'Asia/Hebron');

export interface TimetableEntry {
  id: string; courseId: string; weekday: number; startTime: string; endTime: string; timeZone: TimeZoneId;
  kind: SlotKind; room: string; section: string; notes: string;
}
export type TimetableInput = Omit<TimetableEntry, 'id'>;

/** Phase 3B-1: one lecture — a real instant (UTC ISO string). */
export interface Lecture {
  id: string; courseId: string; entryId: string | null; source: 'timetable' | 'manual'; number: number | null;
  title: string; topic: string; startsAt: string; durationMinutes: number; room: string;
  studyStatus: StudyStatus; attendance: Attendance; cancelledAt: string | null; rescheduled: boolean; notes: string;
}
export type LectureInput = Pick<Lecture, 'courseId' | 'number' | 'title' | 'topic' | 'startsAt' | 'durationMinutes' | 'room'>;
export type NewLecture = Pick<Lecture, 'courseId' | 'entryId' | 'startsAt' | 'durationMinutes' | 'room'>;
export interface LectureShift { id: string; startsAt: string; durationMinutes: number; room: string }

export interface AcademicData {
  semesters: Semester[]; courses: Course[]; specializations: Specialization[];
  timetable: TimetableEntry[]; lectures: Lecture[];
}

export type SemesterInput = Omit<Semester, 'id'>;
export type CourseInput = Omit<Course, 'id' | 'archivedAt' | 'notes' | 'updatedAt'>;

/** What went wrong, in terms the screens can explain (texts: product.student.courses.errors.*). */
export type AcademicErrorCode =
  | 'readOnly' | 'duplicateCode' | 'duplicateSemester' | 'duplicateSpecialization' | 'semesterHasCourses' | 'duplicateLecture'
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
      if (msg.includes('lectures_entry_instant')) return new AcademicError('duplicateLecture', msg);
      return new AcademicError('invalid', msg);
    case '23503':
      return new AcademicError(msg.includes('courses_semester_fk') && msg.includes('update or delete on table') ? 'semesterHasCourses' : 'invalid', msg);
    case '42501':
      return new AcademicError('readOnly', msg);
    case 'P0002':
      return new AcademicError('notFound', msg);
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
const hm = (v: unknown): string => String(v ?? '').slice(0, 5);
const toEntry = (r: Row): TimetableEntry => ({
  id: String(r.id), courseId: String(r.course_id), weekday: Number(r.weekday), startTime: hm(r.start_time), endTime: hm(r.end_time),
  timeZone: zoneOf(String(r.time_zone)), kind: r.kind as SlotKind, room: String(r.room ?? ''), section: String(r.section ?? ''), notes: String(r.notes ?? ''),
});
const toLecture = (r: Row): Lecture => ({
  id: String(r.id), courseId: String(r.course_id), entryId: r.timetable_entry_id ? String(r.timetable_entry_id) : null,
  source: r.source === 'timetable' ? 'timetable' : 'manual', number: r.number === null || r.number === undefined ? null : Number(r.number),
  title: String(r.title ?? ''), topic: String(r.topic ?? ''), startsAt: new Date(String(r.starts_at)).toISOString(), durationMinutes: Number(r.duration_minutes),
  room: String(r.room ?? ''), studyStatus: r.study_status as StudyStatus, attendance: r.attendance as Attendance,
  cancelledAt: r.cancelled_at ? String(r.cancelled_at) : null, rescheduled: Boolean(r.rescheduled), notes: String(r.notes ?? ''),
});
const ENTRY_COLS = 'id,course_id,weekday,start_time,end_time,time_zone,kind,room,section,notes';
const LECTURE_COLS = 'id,course_id,timetable_entry_id,source,number,title,topic,starts_at,duration_minutes,room,study_status,attendance,cancelled_at,rescheduled,notes';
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
  const [semesters, courses, specializations, timetable, lectures] = await Promise.all([
    run(db.from('semesters').select(SEM_COLS).order('starts_on', { ascending: false })),
    run(db.from('courses').select(COURSE_COLS).order('name')),
    run(db.from('specializations').select('id,name').order('name')),
    run(db.from('timetable_entries').select(ENTRY_COLS).order('weekday').order('start_time')),
    // Bounded by the per-student cap (3000); PostgREST returns at most its max-rows per call, so
    // the lectures are read in pages of 1000.
    loadAllLectures(),
  ]);
  return {
    semesters: (semesters as Row[]).map(toSemester),
    courses: (courses as Row[]).map(toCourse),
    specializations: (specializations as Row[]).map((r) => ({ id: String(r.id), name: String(r.name) })),
    timetable: (timetable as Row[]).map(toEntry),
    lectures: lectures.map(toLecture),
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

// ------------------------------------------------------------------ Phase 3B-1: timetable and lectures

async function loadAllLectures(): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; from < 4000; from += 1000) {
    const page = await run(browserClient().from('lectures').select(LECTURE_COLS).order('starts_at').order('id').range(from, from + 999)) as Row[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

const entryRow = (e: Partial<TimetableInput>): Row => {
  const r: Row = {};
  if (e.courseId !== undefined) r.course_id = e.courseId;
  if (e.weekday !== undefined) r.weekday = e.weekday;
  if (e.startTime !== undefined) r.start_time = e.startTime;
  if (e.endTime !== undefined) r.end_time = e.endTime;
  if (e.timeZone !== undefined) r.time_zone = e.timeZone;
  if (e.kind !== undefined) r.kind = e.kind;
  if (e.room !== undefined) r.room = e.room.trim();
  if (e.section !== undefined) r.section = e.section.trim();
  if (e.notes !== undefined) r.notes = e.notes;
  return r;
};

export async function createEntry(e: TimetableInput): Promise<TimetableEntry> {
  return toEntry(await run(browserClient().from('timetable_entries').insert(entryRow(e)).select(ENTRY_COLS).single()) as Row);
}
/** The course of a slot never changes (its lectures belong to that course). */
export async function updateEntry(id: string, e: Partial<Omit<TimetableInput, 'courseId'>>): Promise<TimetableEntry> {
  return toEntry(one(await run(browserClient().from('timetable_entries').update(entryRow(e)).eq('id', id).select(ENTRY_COLS)) as Row[]));
}
export async function deleteEntry(id: string): Promise<void> {
  one(await run(browserClient().from('timetable_entries').delete().eq('id', id).select('id')) as Row[]);
}

/** Q-7 (a): the lectures the student agreed to create from a slot, in one request (all or nothing). */
export async function createLectures(list: NewLecture[]): Promise<number> {
  if (!list.length) return 0;
  const rows = list.map((l) => ({
    course_id: l.courseId, timetable_entry_id: l.entryId, source: l.entryId ? 'timetable' : 'manual',
    starts_at: l.startsAt, duration_minutes: l.durationMinutes, room: l.room.trim(),
  }));
  return (await run(browserClient().from('lectures').insert(rows).select('id')) as Row[]).length;
}

/** Q-7 (a): moves upcoming lectures after a slot change — one atomic call (public.lectures_shift). */
export async function shiftLectures(list: LectureShift[]): Promise<number> {
  if (!list.length) return 0;
  const items = list.map((l) => ({ id: l.id, starts_at: l.startsAt, duration_minutes: l.durationMinutes, room: l.room.trim() }));
  return Number(await run(browserClient().rpc('lectures_shift', { p_items: items })));
}

/** Deletes the listed lectures (the screens only pass upcoming lectures the student never touched). */
export async function deleteLectures(ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  return (await run(browserClient().from('lectures').delete().in('id', ids).select('id')) as Row[]).length;
}

export async function createLecture(l: LectureInput): Promise<Lecture> {
  const row = { course_id: l.courseId, source: 'manual', number: l.number, title: l.title.trim(), topic: l.topic, starts_at: l.startsAt, duration_minutes: l.durationMinutes, room: l.room.trim() };
  return toLecture(await run(browserClient().from('lectures').insert(row).select(LECTURE_COLS).single()) as Row);
}

export type LecturePatch = Partial<Pick<Lecture, 'number' | 'title' | 'topic' | 'startsAt' | 'durationMinutes' | 'room' | 'studyStatus' | 'attendance' | 'cancelledAt' | 'rescheduled' | 'notes'>>;
export async function updateLecture(id: string, p: LecturePatch): Promise<Lecture> {
  const r: Row = {};
  if (p.number !== undefined) r.number = p.number;
  if (p.title !== undefined) r.title = p.title.trim();
  if (p.topic !== undefined) r.topic = p.topic;
  if (p.startsAt !== undefined) r.starts_at = p.startsAt;
  if (p.durationMinutes !== undefined) r.duration_minutes = p.durationMinutes;
  if (p.room !== undefined) r.room = p.room.trim();
  if (p.studyStatus !== undefined) r.study_status = p.studyStatus;
  if (p.attendance !== undefined) r.attendance = p.attendance;
  if (p.cancelledAt !== undefined) r.cancelled_at = p.cancelledAt;
  if (p.rescheduled !== undefined) r.rescheduled = p.rescheduled;
  if (p.notes !== undefined) r.notes = p.notes;
  return toLecture(one(await run(browserClient().from('lectures').update(r).eq('id', id).select(LECTURE_COLS)) as Row[]));
}
export async function deleteLecture(id: string): Promise<void> {
  one(await run(browserClient().from('lectures').delete().eq('id', id).select('id')) as Row[]);
}
