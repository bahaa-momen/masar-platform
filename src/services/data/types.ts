/**
 * Lightweight student-data types for Phase 1D (D-25). Field names mirror the Phase 0
 * schema (camelCase for snake_case). Text fields are plain strings, as a student would
 * type them; the preview mock fills them in the interface language.
 */
export type GradingScheme = 'gpa4' | 'pct100';
export type Tone = 'brand' | 'gold' | 'success' | 'warning' | 'danger' | 'neutral';

export interface StudentProfile {
  id: string;
  fullName: string;
  university: string;
  major: string;
  year: number;
  gradingScheme: GradingScheme;
  /** IANA time zone; the preview uses the display time zone setting. */
  timeZone: string;
}

export interface Semester { id: string; name: string; startsOn: string; endsOn: string; current: boolean }

/** D-21: instructor is text inside the course; `instructorId` is reserved for a future entity (always null in 1D). */
export interface InstructorRef { displayName: string; instructorId: string | null }

export interface Course {
  id: string;
  code: string;
  name: string;
  credits: number;
  tone: Tone;
  specializationId: string;
  instructors: InstructorRef[];
  /** Sample analytic value (fixed in mock data, no formula) — 0..1. */
  progressSample: number;
  /** Sample course grade in the student's scheme. */
  gradeSample: number;
}

export type SessionKind = 'lecture' | 'lab' | 'tutorial';
/** Weekly timetable slot in local wall time of the student's time zone. */
export interface TimetableEntry { id: string; courseId: string; weekday: number; start: string; end: string; room: string; kind: SessionKind }

export type LectureStatus = 'attended' | 'missed' | 'backlog' | 'upcoming';
export interface Lecture { id: string; courseId: string; entryId: string; number: number; title: string; startsAt: string; endsAt: string; status: LectureStatus }

export type TaskPriority = 'high' | 'medium' | 'low';
export type TaskStatus = 'open' | 'done';
export interface Task { id: string; courseId: string | null; title: string; dueAt: string; priority: TaskPriority; status: TaskStatus; recurring: string | null; completedAt: string | null }

export type ExamKind = 'midterm' | 'quiz' | 'final' | 'project';
export interface Exam { id: string; courseId: string; title: string; kind: ExamKind; startsAt: string; durationMin: number; room: string; weightPct: number; readinessSample: number }

export interface GradeItem { id: string; courseId: string; title: string; weightPct: number; score: number | null; maxScore: number }
export interface GpaSample { semester: number; cumulative: number; scheme: GradingScheme }

export interface Note { id: string; courseId: string; title: string; updatedAt: string; excerpt: string }

export interface Specialization { id: string; name: string }
export type LibraryFileKind = 'pdf' | 'video' | 'image' | 'doc' | 'slides';
/** Library entries in 1D are metadata only — there is no file content behind them. */
export interface LibraryFile { id: string; lectureId: string; courseId: string; instructorKey: string; name: string; kind: LibraryFileKind; sizeBytes: number; tags: string[]; favorite: boolean; addedAt: string }
export interface LibraryLecture { id: string; courseId: string; instructorKey: string; number: number; title: string }

export interface NotificationItem { id: string; kind: 'task' | 'exam' | 'lecture' | 'system'; title: string; at: string; read: boolean }
export interface EarlyWarning { id: string; courseId: string; title: string; evidence: string }

export interface StudentDataset {
  profile: StudentProfile;
  semester: Semester | null;
  specializations: Specialization[];
  courses: Course[];
  timetable: TimetableEntry[];
  lectures: Lecture[];
  tasks: Task[];
  exams: Exam[];
  gradeItems: GradeItem[];
  gpa: GpaSample | null;
  notes: Note[];
  libraryLectures: LibraryLecture[];
  libraryFiles: LibraryFile[];
  notifications: NotificationItem[];
  warnings: EarlyWarning[];
  motivation: string;
}

/** Preview dataset variant: a full semester, or a brand-new student with no records. */
export type DataVariant = 'full' | 'empty';
