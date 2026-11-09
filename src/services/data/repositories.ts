import type {
  Course, EarlyWarning, Exam, GpaSample, GradeItem, Lecture, LibraryFile, LibraryLecture, Note,
  NotificationItem, Semester, Specialization, StudentProfile, Task, TimetableEntry,
} from './types';

/**
 * Read-only data contracts for the student app (D-25). Pages depend on these
 * interfaces only — never on the mock implementation — so Phase 2 can supply a
 * Supabase-backed implementation without touching the pages.
 * There are deliberately no write methods in Phase 1D (A-1).
 */
export interface StudentRepositories {
  profile: { get(): Promise<StudentProfile> };
  semesters: { current(): Promise<Semester | null> };
  courses: { list(): Promise<Course[]>; get(id: string): Promise<Course | null> };
  timetable: { list(): Promise<TimetableEntry[]> };
  lectures: { list(): Promise<Lecture[]> };
  tasks: { list(): Promise<Task[]> };
  exams: { list(): Promise<Exam[]> };
  grades: { items(): Promise<GradeItem[]>; gpa(): Promise<GpaSample | null> };
  notes: { list(): Promise<Note[]> };
  library: { specializations(): Promise<Specialization[]>; lectures(): Promise<LibraryLecture[]>; files(): Promise<LibraryFile[]> };
  notifications: { list(): Promise<NotificationItem[]> };
  insights: { warnings(): Promise<EarlyWarning[]>; motivation(): Promise<string> };
}

/** Thrown when a repository is used while D-04 does not allow reading academic content. */
export class AccessDenied extends Error {
  constructor() { super('access_denied'); }
}

export class SimulatedFailure extends Error {
  constructor() { super('simulated_failure'); }
}
