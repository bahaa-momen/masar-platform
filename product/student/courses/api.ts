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
  // Phase 3B-2 (supabase/migrations/20261113000100_academic_3b2.sql)
  taskTitle: 200, taskDescription: 5000, examTitle: 200, examLocation: 80, examTopics: 2000, examPrep: 5000, examNotes: 5000,
  eventTitle: 200, eventLocation: 80, eventNotes: 2000, eventMaxDays: 31,
  seriesMaxOccurrences: 500, seriesMaxDays: 730, seriesMaxInterval: 30,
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

/** Phase 3B-2: tasks, exams, personal events and milestones, recurrence series (Q-8 a). */
export const PRIORITIES = ['high', 'medium', 'low'] as const;
export const TASK_STATUSES = ['todo', 'in_progress', 'done'] as const;
export const EXAM_KINDS = ['quiz', 'midterm', 'final', 'project', 'other'] as const;
export const EVENT_KINDS = ['personal', 'milestone'] as const;
export const FREQS = ['daily', 'weekly', 'monthly'] as const;
export type Priority = (typeof PRIORITIES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type ExamKind = (typeof EXAM_KINDS)[number];
export type EventKind = (typeof EVENT_KINDS)[number];
export type Freq = (typeof FREQS)[number];

export interface Task {
  id: string; courseId: string | null; examId: string | null; seriesId: string | null; occurrenceOn: string | null; detached: boolean;
  title: string; description: string; dueAt: string | null; allDay: boolean; timeZone: TimeZoneId;
  priority: Priority; status: TaskStatus; completedAt: string | null; archivedAt: string | null; updatedAt: string;
}
export type TaskInput = Pick<Task, 'courseId' | 'examId' | 'title' | 'description' | 'dueAt' | 'allDay' | 'timeZone' | 'priority'> & { status?: TaskStatus };
export type TaskPatch = Partial<Pick<Task, 'courseId' | 'examId' | 'detached' | 'title' | 'description' | 'dueAt' | 'allDay' | 'timeZone' | 'priority' | 'status' | 'archivedAt'>>;

export interface Exam {
  id: string; courseId: string; kind: ExamKind; title: string; startsAt: string; durationMinutes: number | null; location: string;
  topics: string; prepPlan: string; readiness: number | null; notes: string;
}
export type ExamInput = Omit<Exam, 'id'>;

export interface CalEvent {
  id: string; seriesId: string | null; occurrenceOn: string | null; detached: boolean; kind: EventKind; title: string; location: string; notes: string;
  startsAt: string; endsAt: string; allDay: boolean; timeZone: TimeZoneId; cancelledAt: string | null;
}
export type EventInput = Pick<CalEvent, 'kind' | 'title' | 'location' | 'notes' | 'startsAt' | 'endsAt' | 'allDay' | 'timeZone'>;
export type EventPatch = Partial<Pick<CalEvent, 'detached' | 'kind' | 'title' | 'location' | 'notes' | 'startsAt' | 'endsAt' | 'allDay' | 'timeZone' | 'cancelledAt'>>;

/** What every occurrence of a series gets (stored with the series, for editing it later). */
export interface TaskTemplate { title: string; description: string; priority: Priority; courseId: string | null; time: string }
export interface EventTemplate { title: string; kind: EventKind; location: string; notes: string; allDay: boolean; startTime: string; endTime: string }
export interface Series {
  id: string; kind: 'task' | 'event'; freq: Freq; interval: number; weekdays: number[]; startsOn: string; untilOn: string | null; count: number | null;
  timeZone: TimeZoneId; template: Record<string, unknown>; skipped: string[];
}
export type SeriesInput = Omit<Series, 'id' | 'skipped'> & { id?: string };
/** One occurrence as sent to recurrence_save: a task or event row (content columns) + its date. */
export type OccurrenceRow = Record<string, unknown> & { occurrence_on: string };

export interface AcademicData {
  semesters: Semester[]; courses: Course[]; specializations: Specialization[];
  timetable: TimetableEntry[]; lectures: Lecture[];
  tasks: Task[]; exams: Exam[]; events: CalEvent[]; series: Series[];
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
      if (msg.includes('tasks_series_day') || msg.includes('events_series_day')) return new AcademicError('invalid', msg);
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
  const [semesters, courses, specializations, timetable, lectures, tasks, exams, events, series] = await Promise.all([
    run(db.from('semesters').select(SEM_COLS).order('starts_on', { ascending: false })),
    run(db.from('courses').select(COURSE_COLS).order('name')),
    run(db.from('specializations').select('id,name').order('name')),
    run(db.from('timetable_entries').select(ENTRY_COLS).order('weekday').order('start_time')),
    // Bounded by the per-student cap (3000); PostgREST returns at most its max-rows per call, so
    // the lectures are read in pages of 1000.
    loadAllLectures(),
    // Phase 3B-2: bounded by the per-student caps (5000 tasks, 500 exams, 3000 events, 200 series).
    loadAll('tasks', TASK_COLS, 6000),
    loadAll('exams', EXAM_COLS, 1000),
    loadAll('calendar_events', EVENT_COLS, 4000),
    loadAll('recurrence_series', SERIES_COLS, 1000),
  ]);
  return {
    semesters: (semesters as Row[]).map(toSemester),
    courses: (courses as Row[]).map(toCourse),
    specializations: (specializations as Row[]).map((r) => ({ id: String(r.id), name: String(r.name) })),
    timetable: (timetable as Row[]).map(toEntry),
    lectures: lectures.map(toLecture),
    tasks: tasks.map(toTask), exams: exams.map(toExam), events: events.map(toEvent), series: series.map(toSeries),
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

// ------------------------------------------------------------------ Phase 3B-2: tasks, exams, events, recurrence

const TASK_COLS = 'id,course_id,exam_id,series_id,occurrence_on,detached,title,description,due_at,all_day,time_zone,priority,status,completed_at,archived_at,updated_at';
const EXAM_COLS = 'id,course_id,kind,title,starts_at,duration_minutes,location,topics,prep_plan,readiness,notes';
const EVENT_COLS = 'id,series_id,occurrence_on,detached,kind,title,location,notes,starts_at,ends_at,all_day,time_zone,cancelled_at';
const SERIES_COLS = 'id,kind,freq,interval_n,weekdays,starts_on,until_on,occurrences,time_zone,template,skipped';
const iso = (v: unknown): string => new Date(String(v)).toISOString();
const isoOrNull = (v: unknown): string | null => (v ? iso(v) : null);
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const toTask = (r: Row): Task => ({
  id: String(r.id), courseId: strOrNull(r.course_id), examId: strOrNull(r.exam_id), seriesId: strOrNull(r.series_id), occurrenceOn: strOrNull(r.occurrence_on),
  detached: Boolean(r.detached), title: String(r.title ?? ''), description: String(r.description ?? ''), dueAt: isoOrNull(r.due_at), allDay: Boolean(r.all_day),
  timeZone: zoneOf(String(r.time_zone)), priority: r.priority as Priority, status: r.status as TaskStatus, completedAt: isoOrNull(r.completed_at),
  archivedAt: isoOrNull(r.archived_at), updatedAt: String(r.updated_at ?? ''),
});
const toExam = (r: Row): Exam => ({
  id: String(r.id), courseId: String(r.course_id), kind: r.kind as ExamKind, title: String(r.title ?? ''), startsAt: iso(r.starts_at),
  durationMinutes: r.duration_minutes === null || r.duration_minutes === undefined ? null : Number(r.duration_minutes), location: String(r.location ?? ''),
  topics: String(r.topics ?? ''), prepPlan: String(r.prep_plan ?? ''), readiness: r.readiness === null || r.readiness === undefined ? null : Number(r.readiness), notes: String(r.notes ?? ''),
});
const toEvent = (r: Row): CalEvent => ({
  id: String(r.id), seriesId: strOrNull(r.series_id), occurrenceOn: strOrNull(r.occurrence_on), detached: Boolean(r.detached), kind: r.kind === 'milestone' ? 'milestone' : 'personal',
  title: String(r.title ?? ''), location: String(r.location ?? ''), notes: String(r.notes ?? ''), startsAt: iso(r.starts_at), endsAt: iso(r.ends_at),
  allDay: Boolean(r.all_day), timeZone: zoneOf(String(r.time_zone)), cancelledAt: isoOrNull(r.cancelled_at),
});
const toSeries = (r: Row): Series => ({
  id: String(r.id), kind: r.kind === 'event' ? 'event' : 'task', freq: r.freq as Freq, interval: Number(r.interval_n ?? 1),
  weekdays: Array.isArray(r.weekdays) ? (r.weekdays as unknown[]).map(Number) : [], startsOn: String(r.starts_on), untilOn: strOrNull(r.until_on),
  count: r.occurrences === null || r.occurrences === undefined ? null : Number(r.occurrences), timeZone: zoneOf(String(r.time_zone)),
  template: r.template && typeof r.template === 'object' ? (r.template as Record<string, unknown>) : {}, skipped: Array.isArray(r.skipped) ? (r.skipped as unknown[]).map(String) : [],
});

async function loadAll(table: string, cols: string, max: number): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; from < max; from += 1000) {
    const page = await run(browserClient().from(table).select(cols).order('id').range(from, from + 999)) as unknown as Row[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

const taskRow = (p: TaskPatch & { status?: TaskStatus }): Row => {
  const r: Row = {};
  if (p.courseId !== undefined) r.course_id = p.courseId;
  if (p.examId !== undefined) r.exam_id = p.examId;
  if (p.detached !== undefined) r.detached = p.detached;
  if (p.title !== undefined) r.title = p.title.trim();
  if (p.description !== undefined) r.description = p.description;
  if (p.dueAt !== undefined) r.due_at = p.dueAt;
  if (p.allDay !== undefined) r.all_day = p.allDay;
  if (p.timeZone !== undefined) r.time_zone = p.timeZone;
  if (p.priority !== undefined) r.priority = p.priority;
  if (p.status !== undefined) r.status = p.status;
  if (p.archivedAt !== undefined) r.archived_at = p.archivedAt;
  return r;
};
export async function createTask(t: TaskInput): Promise<Task> {
  return toTask(await run(browserClient().from('tasks').insert(taskRow(t)).select(TASK_COLS).single()) as Row);
}
export async function updateTask(id: string, p: TaskPatch): Promise<Task> {
  return toTask(one(await run(browserClient().from('tasks').update(taskRow(p)).eq('id', id).select(TASK_COLS)) as Row[]));
}
export async function deleteTask(id: string): Promise<void> {
  one(await run(browserClient().from('tasks').delete().eq('id', id).select('id')) as Row[]);
}

const examRow = (e: Partial<ExamInput>): Row => {
  const r: Row = {};
  if (e.courseId !== undefined) r.course_id = e.courseId;
  if (e.kind !== undefined) r.kind = e.kind;
  if (e.title !== undefined) r.title = e.title.trim();
  if (e.startsAt !== undefined) r.starts_at = e.startsAt;
  if (e.durationMinutes !== undefined) r.duration_minutes = e.durationMinutes;
  if (e.location !== undefined) r.location = e.location.trim();
  if (e.topics !== undefined) r.topics = e.topics;
  if (e.prepPlan !== undefined) r.prep_plan = e.prepPlan;
  if (e.readiness !== undefined) r.readiness = e.readiness;
  if (e.notes !== undefined) r.notes = e.notes;
  return r;
};
export async function createExam(e: ExamInput): Promise<Exam> {
  return toExam(await run(browserClient().from('exams').insert(examRow(e)).select(EXAM_COLS).single()) as Row);
}
/** The course of an exam never changes (its preparation tasks belong to that course). */
export async function updateExam(id: string, e: Partial<Omit<ExamInput, 'courseId'>>): Promise<Exam> {
  return toExam(one(await run(browserClient().from('exams').update(examRow(e)).eq('id', id).select(EXAM_COLS)) as Row[]));
}
export async function deleteExam(id: string): Promise<void> {
  one(await run(browserClient().from('exams').delete().eq('id', id).select('id')) as Row[]);
}

const eventRow = (e: EventPatch): Row => {
  const r: Row = {};
  if (e.detached !== undefined) r.detached = e.detached;
  if (e.kind !== undefined) r.kind = e.kind;
  if (e.title !== undefined) r.title = e.title.trim();
  if (e.location !== undefined) r.location = e.location.trim();
  if (e.notes !== undefined) r.notes = e.notes;
  if (e.startsAt !== undefined) r.starts_at = e.startsAt;
  if (e.endsAt !== undefined) r.ends_at = e.endsAt;
  if (e.allDay !== undefined) r.all_day = e.allDay;
  if (e.timeZone !== undefined) r.time_zone = e.timeZone;
  if (e.cancelledAt !== undefined) r.cancelled_at = e.cancelledAt;
  return r;
};
export async function createEvent(e: EventInput): Promise<CalEvent> {
  return toEvent(await run(browserClient().from('calendar_events').insert(eventRow(e)).select(EVENT_COLS).single()) as Row);
}
export async function updateEvent(id: string, e: EventPatch): Promise<CalEvent> {
  return toEvent(one(await run(browserClient().from('calendar_events').update(eventRow(e)).eq('id', id).select(EVENT_COLS)) as Row[]));
}
export async function deleteEvent(id: string): Promise<void> {
  one(await run(browserClient().from('calendar_events').delete().eq('id', id).select('id')) as Row[]);
}

/**
 * Q-8 (a): creates a series (no id) or changes the whole series, and replaces its untouched
 * occurrences from `fromKey` on with `items` — one atomic call (public.recurrence_save).
 */
export async function saveSeries(s: SeriesInput, fromKey: string, items: OccurrenceRow[]): Promise<string> {
  const series = {
    ...(s.id ? { id: s.id } : {}), kind: s.kind, freq: s.freq, interval_n: s.interval, weekdays: s.freq === 'weekly' ? [...s.weekdays].sort() : [],
    starts_on: s.startsOn, until_on: s.untilOn, occurrences: s.count, time_zone: s.timeZone, template: s.template,
  };
  return String(await run(browserClient().rpc('recurrence_save', { p_series: series, p_from: fromKey, p_items: items })));
}
/** Deletes a series: its untouched occurrences from `fromKey` on go with it, the rest stays (public.recurrence_delete). */
export async function deleteSeries(id: string, fromKey: string): Promise<number> {
  return Number(await run(browserClient().rpc('recurrence_delete', { p_series: id, p_from: fromKey })));
}
/** Deletes one occurrence on its own; its date is remembered so series edits never bring it back. */
export async function skipOccurrence(kind: 'task' | 'event', id: string): Promise<void> {
  await run(browserClient().rpc('occurrence_skip', { p_kind: kind, p_id: id }));
}
