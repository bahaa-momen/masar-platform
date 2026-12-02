import type { PostgrestError } from '@supabase/supabase-js';
import type { AiPlanBody, AiPlanItem } from '../weekly/aiPlan';
import { refreshLimits } from '../../pricing/limitsEvent';
import { browserClient } from '../../supabase/client';
import { dropTemp, isTemp, keep, kept, keptFile, newTempId, offlineOn, outbox, queue, reachedServer } from '../../offline/offline';
import { overlayNotes, overlayPages, overlayTasks, type NoteFields, type PageFields, type TaskFields } from '../../offline/rules';
import { getText, postFunction, putObject } from '../../supabase/storage';
import type { PublicItem, PublicSave } from '../../library/shared';
import { addDaysKey } from '../../../src/lib/tz';

/**
 * Phase 3A data access: the student's own semesters, courses and specializations.
 * Every call goes through the browser client with the student's session, so the database
 * (RLS: owner + content gate) decides what is visible and writable — never this file.
 */

export const COURSE_COLORS = ['brand', 'gold', 'success', 'warning', 'danger', 'neutral'] as const;
export const COURSE_ICONS = ['book', 'layers', 'grad', 'flag', 'chart', 'spark', 'star', 'cards', 'map', 'grid'] as const;
/** 13M-2: the ready covers by field (patterns drawn in the course's colour; '' = none). */
export const COURSE_COVERS = ['engineering', 'medicine', 'science', 'math', 'computing', 'business', 'languages', 'law', 'arts', 'education', 'social', 'general'] as const;
export type CourseCover = (typeof COURSE_COVERS)[number] | '';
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
  // Phase 4A (supabase/migrations/20261114000100_academic_4a.sql)
  focusMin: 5, focusMax: 180, shortBreakMax: 60, longBreakMax: 90, longEveryMax: 12, dailyGoalMin: 10, dailyGoalMax: 1440, weeklyGoalMin: 30, weeklyGoalMax: 10080,
  plannedMax: 720, manualMaxMinutes: 720, sessionNote: 2000,
  // Phase 4B (supabase/migrations/20261115000100_academic_4b.sql)
  goalTitle: 200, goalNotes: 1000, goalHoursMax: 2000, goalCountMax: 5000, planNote: 2000, itemTitle: 200, itemMinMinutes: 5, itemMaxMinutes: 720, itemsPerWeek: 200,
  // Phase 5A (supabase/migrations/20261116000100_academic_5a.sql)
  systemName: 80, systems: 20, boundaries: 30, letter: 6, maxPointsMax: 10, priorHoursMax: 400, componentName: 80, componentsPerCourse: 30,
  maxScoreMax: 10000, resultNotes: 1000, scenarioName: 80, scenariosPerSemester: 20,
  // Section L-1 (supabase/migrations/20261118000100_academic_l1.sql)
  link: 500,
} as const;

export interface Semester {
  id: string; name: string; startsOn: string; endsOn: string; isCurrent: boolean; notes: string;
  /** Phase 5A (Q-22 a): the grading system the semester uses; null = the student's default. */
  gradingSystemId?: string | null;
}
export interface Specialization { id: string; name: string }
export interface Course {
  id: string; semesterId: string; specializationId: string | null;
  name: string; code: string; section: string; instructors: string[]; description: string;
  credits: number; color: CourseColor; icon: CourseIcon; status: CourseStatus;
  archivedAt: string | null; notes: string; updatedAt: string;
  /** Section L-2A: how the course is usually taught; its new lectures start with it. */
  delivery?: Delivery;
  /** Section L-2B: the weekly rhythm — lectures a week (null = not set), study and review weekdays (0 Sun … 6 Sat), study time in % of the lecture. */
  weeklyLectures?: number | null; studyWeekday?: number | null; reviewWeekday?: number | null; studyFactor?: number;
  /** Section L-2D (W-6 a): the share of lectures she may miss, in percent (null = no limit). */
  absenceLimit?: number | null;
  /** 13M-2: a ready cover by field ('' = none), or her own picture (an image file of her library; it wins). */
  cover?: CourseCover; coverFileId?: string | null;
}
/** Phase 3B-1: a weekly slot — wall-clock times ('HH:MM') in `timeZone` (D-24). */
export const SLOT_KINDS = ['lecture', 'lab', 'tutorial'] as const;
export const STUDY_STATUSES = ['not_started', 'in_progress', 'done'] as const;
export const ATTENDANCE = ['unrecorded', 'attended', 'late', 'absent', 'excused'] as const;
export const TIME_ZONES = ['Asia/Hebron', 'Asia/Gaza', 'Asia/Amman'] as const;
/** Section L-1: how a weekly slot is held; one lecture can also be 'recorded'. */
export const SLOT_DELIVERIES = ['in_person', 'online', 'blended'] as const;
export const LECTURE_DELIVERIES = ['in_person', 'online', 'blended', 'recorded'] as const;
export type SlotDelivery = (typeof SLOT_DELIVERIES)[number];
export type Delivery = (typeof LECTURE_DELIVERIES)[number];
export type SlotKind = (typeof SLOT_KINDS)[number];
export type StudyStatus = (typeof STUDY_STATUSES)[number];
export type Attendance = (typeof ATTENDANCE)[number];
export type TimeZoneId = (typeof TIME_ZONES)[number];
export const zoneOf = (tz: string): TimeZoneId => ((TIME_ZONES as readonly string[]).includes(tz) ? (tz as TimeZoneId) : 'Asia/Hebron');

export interface TimetableEntry {
  id: string; courseId: string; weekday: number; startTime: string; endTime: string; timeZone: TimeZoneId;
  kind: SlotKind; room: string; section: string; notes: string;
  /** Section L-1: in person / online / blended, and the meeting link ('' = none). */
  delivery: SlotDelivery; meetingUrl: string;
  /** Section L-2D: the building apart from the room; the dates the slot runs (null = the whole semester). */
  building?: string; validFrom?: string | null; validTo?: string | null;
}
export type TimetableInput = Omit<TimetableEntry, 'id'>;

/** Phase 3B-1: one lecture — a real instant (UTC ISO string). */
export interface Lecture {
  id: string; courseId: string; entryId: string | null; source: 'timetable' | 'manual'; number: number | null;
  title: string; topic: string; startsAt: string; durationMinutes: number; room: string;
  studyStatus: StudyStatus; attendance: Attendance; cancelledAt: string | null; rescheduled: boolean; notes: string;
  /** Section L-1: this lecture's own delivery and links (a one-week exception is just these values). */
  delivery: Delivery; meetingUrl: string; recordingUrl: string;
  /** Section L-2A: publish day of a recorded lecture ('YYYY-MM-DD'), when it was watched, when it was last marked studied (set by the database). */
  publishedOn?: string | null; watchedAt?: string | null; studiedAt?: string | null;
  /** Section L-2C: the lecture's step on her review ladder and its next review (null = not started). */
  reviewStep?: number; reviewDue?: string | null;
  /** Section L-2D: the building, and the cancelled lecture a make-up lecture replaces. */
  building?: string; makeupOf?: string | null;
}
export type LectureInput = Pick<Lecture, 'courseId' | 'number' | 'title' | 'topic' | 'startsAt' | 'durationMinutes' | 'room' | 'delivery' | 'meetingUrl' | 'recordingUrl'> & Partial<Pick<Lecture, 'publishedOn' | 'building' | 'makeupOf'>>;
/** Section L-2A: one recorded lecture from the week inbox. */
export interface RecordedLecture { courseId: string; number: number; title: string; recordingUrl: string; publishedOn: string; startsAt: string; durationMinutes: number }
export type NewLecture = Pick<Lecture, 'courseId' | 'entryId' | 'startsAt' | 'durationMinutes' | 'room'> & Partial<Pick<Lecture, 'delivery' | 'meetingUrl' | 'building'>>;
/** Q-7 + L-1: what changes on one upcoming lecture after a slot change (an absent field stays as is). */
export interface LectureShift { id: string; startsAt?: string; durationMinutes?: number; room?: string; delivery?: Delivery; meetingUrl?: string }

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

/** Phase 4A: Pomodoro settings and study-hour goals (one row per student; defaults until first saved). */
export interface FocusSettings {
  id: string | null; focusMinutes: number; shortBreakMinutes: number; longBreakMinutes: number; longBreakEvery: number;
  sound: boolean; autoContinue: boolean; keepScreenOn: boolean; dailyGoalMinutes: number | null; weeklyGoalMinutes: number | null;
}
export type FocusSettingsInput = Omit<FocusSettings, 'id'>;
export const DEFAULT_FOCUS: FocusSettings = {
  id: null, focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4,
  sound: true, autoContinue: false, keepScreenOn: true, dailyGoalMinutes: null, weeklyGoalMinutes: null,
};
export const SESSION_STATUSES = ['running', 'paused', 'break', 'finished'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
/**
 * Phase 4A: a study session. Every time of a timer session is the server's (Q-13 a); actual time
 * (`activeSeconds`) is set by the server when it ends. `source` manual = typed by the student (Q-14 a).
 */
export interface StudySession {
  id: string; source: 'timer' | 'manual'; status: SessionStatus;
  courseId: string | null; lectureId: string | null; taskId: string | null; examId: string | null;
  startedAt: string; endedAt: string | null; lastSeenAt: string; segmentStartedAt: string;
  activeSeconds: number; plannedMinutes: number | null; cycles: number; timeZone: TimeZoneId; note: string; updatedAt: string;
  /** Phase 4B: the plan item the session was started from (planned vs actual per item). */
  planItemId: string | null;
}
export interface SessionPause { id: string; kind: 'pause' | 'break' | 'away'; pausedAt: string; resumedAt: string | null }
export interface SessionLinks { courseId: string | null; lectureId: string | null; taskId: string | null; examId: string | null }

/** Phase 4B (Q-16 a): a semester goal — measured from the student's records, or a free goal she marks done. */
export const GOAL_KINDS = ['study_hours', 'lectures_done', 'tasks_done', 'custom'] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
export interface Goal {
  id: string; semesterId: string; courseId: string | null; kind: GoalKind; title: string;
  /** hours (study_hours) or a count (lectures_done / tasks_done); null for a free goal */
  target: number | null; done: boolean; doneAt: string | null; notes: string;
}
export type GoalInput = Pick<Goal, 'semesterId' | 'courseId' | 'kind' | 'title' | 'target' | 'notes'>;
export type GoalPatch = Partial<Pick<Goal, 'courseId' | 'title' | 'target' | 'done' | 'notes'>>;
/** Phase 4B: one week of the plan (its first day), and what is planned on its days. */
export interface WeekPlan { id: string; weekStart: string; note: string; review: string }
export const ITEM_STATUSES = ['planned', 'done', 'carried'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export const ITEM_KINDS = ['general', 'watch', 'study', 'review'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export interface PlanItem {
  id: string; planId: string; day: string; courseId: string | null; lectureId: string | null; taskId: string | null; examId: string | null;
  title: string; plannedMinutes: number; position: number; status: ItemStatus; completedAt: string | null;
  /** Section L-2B: what the item is for, and whether it came from an accepted suggestion. */
  kind?: ItemKind; origin?: 'manual' | 'suggested';
}
export type PlanItemInput = Pick<PlanItem, 'day' | 'courseId' | 'lectureId' | 'taskId' | 'examId' | 'title' | 'plannedMinutes'>;
export type PlanItemPatch = Partial<Pick<PlanItem, 'day' | 'courseId' | 'lectureId' | 'taskId' | 'examId' | 'title' | 'plannedMinutes' | 'position' | 'status'>>;

/** Phase 5A (Q-21 … Q-29): grading systems, course results, grade components, GPA targets, scenarios. */
export const SYSTEM_KINDS = ['points', 'percent'] as const;
export const ROUNDINGS = ['none', 'round', 'ceil'] as const;
export const RETAKES = ['replace', 'all'] as const;
export const RESULT_MODES = ['graded', 'pass_fail', 'excluded'] as const;
export type SystemKind = (typeof SYSTEM_KINDS)[number];
export type Rounding = (typeof ROUNDINGS)[number];
export type Retake = (typeof RETAKES)[number];
export type ResultMode = (typeof RESULT_MODES)[number];
/** A boundary: from `min` % (inclusive) the letter, and its points on a points scale (null on a percent scale). */
export interface Boundary { letter: string; min: number; points: number | null }
export interface GradingSystem {
  id: string; name: string; kind: SystemKind; maxPoints: number | null; boundaries: Boundary[]; rounding: Rounding; retake: Retake | null;
  isDefault: boolean; priorHours: number | null; priorValue: number | null;
}
export type GradingSystemInput = Omit<GradingSystem, 'id'>;
export interface CourseResult {
  id: string; courseId: string; mode: ResultMode; officialPercent: number | null; officialLetter: string | null; officialPoints: number | null;
  officialPass: boolean | null; retakeOf: string | null; notes: string;
}
export type CourseResultInput = Omit<CourseResult, 'id'>;
export interface GradeComponent {
  id: string; courseId: string; name: string; weight: number; maxScore: number; score: number | null; expected: boolean; isFinal: boolean; position: number;
}
export type GradeComponentInput = Omit<GradeComponent, 'id'>;
export interface GpaTarget { id: string; semesterId: string | null; target: number }
export interface GradeScenario { id: string; semesterId: string; name: string; scores: Record<string, number> }

/** Phase 5B (Q-30 … Q-32): the student's warning settings and her answers (the warnings are computed in the browser). */
export const RULE_KEYS = ['overdue_tasks', 'lecture_backlog', 'exam_unprepared', 'deadline_cluster', 'plan_slipping', 'course_neglected', 'load_rising', 'review_weak'] as const;
export type RuleKey = (typeof RULE_KEYS)[number];
/** Phase 7B: 'review_plan' = a review plan accepted from an exam's review page (stored like a warning's answer, never a rule to turn off). */
export const INSIGHT_KEYS = [...RULE_KEYS, 'review_plan'] as const;
export type InsightKey = (typeof INSIGHT_KEYS)[number];
export const SENSITIVITIES = ['low', 'medium', 'high'] as const;
export type Sensitivity = (typeof SENSITIVITIES)[number];
export interface InsightSettings { id: string | null; sensitivity: Sensitivity; disabled: RuleKey[] }
export const DEFAULT_INSIGHT_SETTINGS: InsightSettings = { id: null, sensitivity: 'medium', disabled: [] };
export type ResponseStatus = 'accepted' | 'edited' | 'dismissed' | 'snoozed';
export interface InsightResponse { id: string; ruleKey: InsightKey; subject: string; fingerprint: string; status: ResponseStatus; snoozedUntil: string | null; addedItems: string[] }

// ------------------------------------------------------------------ Phase 7A (supabase/migrations/20261122000100_review_7a.sql)
export const RATINGS = ['again', 'hard', 'easy'] as const;
export type Rating = (typeof RATINGS)[number];
export interface Deck { id: string; name: string; description: string; courseId: string | null; archivedAt: string | null; createdAt: string }
export type DeckInput = Pick<Deck, 'name' | 'description' | 'courseId'>;
export interface Flashcard {
  id: string; deckId: string; lectureId: string | null; front: string; back: string; topic: string;
  /** the schedule (Q-48 a); dueOn null = new */
  reps: number; lapses: number; intervalDays: number; ease: number; dueOn: string | null;
  lastReviewedAt: string | null; lastRating: Rating | null; reviewCount: number; createdAt: string;
  /** Phase 9C (Q-70 a): 'ai' = made by the assistant; its source file (null once deleted) and page. Never changed after saving. */
  origin?: 'manual' | 'ai'; sourceFileId?: string | null; sourcePage?: number | null;
}
export type CardInput = Pick<Flashcard, 'deckId' | 'lectureId' | 'front' | 'back' | 'topic'>;
/** Phase 9C: where a generated item came from (written once, on insert). */
export interface AiSource { origin: 'ai'; sourceFileId: string | null; sourcePage: number | null }
export interface CardReview { id: string; cardId: string; rating: Rating; wasNew: boolean; intervalBefore: number; intervalAfter: number; dueAfter: string; reviewedOn: string; reviewedAt: string }
export interface ReviewSettings { id: string | null; newPerDay: number; /** Section L-2C: her lecture review ladder (days). */ lectureLadder?: number[] }
export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = { id: null, newPerDay: 20, lectureLadder: [1, 3, 7, 14, 30] };
/** The review log read with the data: the last 120 days (stats and "new cards today" need no more). */
export const REVIEW_LOG_DAYS = 120;

// ------------------------------------------------------------------ Phase 7B (supabase/migrations/20261123000100_practice_7b.sql)
export const QUESTION_KINDS = ['mcq', 'true_false', 'short'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
export interface Question {
  id: string; courseId: string | null; lectureId: string | null; kind: QuestionKind; prompt: string;
  /** mcq options; correct = their index (mcq), 1 true / 0 false (true_false), null (short) */
  options: string[]; correct: number | null; answer: string; explanation: string; topic: string; createdAt: string;
  /** Phase 9C (Q-70 a): see Flashcard. */
  origin?: 'manual' | 'ai'; sourceFileId?: string | null; sourcePage?: number | null;
}
export type QuestionInput = Omit<Question, 'id' | 'createdAt' | 'origin' | 'sourceFileId' | 'sourcePage'>;
export const ATTEMPT_SCOPES = ['all', 'course', 'lecture', 'topic', 'mistakes', 'exam'] as const;
export type AttemptScope = (typeof ATTEMPT_SCOPES)[number];
export interface Attempt { id: string; scope: AttemptScope; courseId: string | null; examId: string | null; questionCount: number; startedAt: string; finishedAt: string | null }
export type AnswerResult = 'correct' | 'partial' | 'wrong';
export interface Answer { id: string; attemptId: string; questionId: string; result: AnswerResult; chosen: number | null; response: string; answeredOn: string; answeredAt: string }

export interface AcademicData {
  semesters: Semester[]; courses: Course[]; specializations: Specialization[];
  timetable: TimetableEntry[]; lectures: Lecture[];
  tasks: Task[]; exams: Exam[]; events: CalEvent[]; series: Series[];
  sessions: StudySession[]; focus: FocusSettings;
  goals: Goal[]; plans: WeekPlan[]; items: PlanItem[];
  /** Phase 5A */
  systems: GradingSystem[]; results: CourseResult[]; components: GradeComponent[]; targets: GpaTarget[]; scenarios: GradeScenario[];
  /** Phase 5B */
  insightSettings: InsightSettings; responses: InsightResponse[];
  /** Phase 6A: the library */
  folders: LibFolder[]; files: LibFile[];
  /** Phase 6B: links of files to courses / lectures / tasks / exams; the student's limit in bytes (Q-41) */
  fileLinks: FileLink[]; storageQuota: number;
  /** Phase 6C: the published items of the public library (Q-47 a) and the student's shortcuts (Q-45 a) */
  publicItems: PublicItem[]; publicSaves: PublicSave[];
  /** Phase 7A: decks, cards, the recent review log, the daily limit (Q-53) */
  decks: Deck[]; cards: Flashcard[]; cardReviews: CardReview[]; reviewSettings: ReviewSettings;
  /** Phase 7B: questions, quizzes and the answers of the last 120 days (REVIEW_LOG_DAYS) */
  questions: Question[]; attempts: Attempt[]; answers: Answer[];
}

/** Phase 6B: one file ↔ one course, lecture, task or exam. */
export type LinkKind = 'course' | 'lecture' | 'task' | 'exam';
export interface FileLink { id: string; fileId: string; kind: LinkKind; targetId: string }

/** Phase 6A: a folder of the library (null parent = at the top). */
export interface LibFolder { id: string; parentId: string | null; name: string; createdAt: string; updatedAt: string }
/** Phase 6A: a stored file; its object is at `storagePath` in the private bucket `library`. */
export interface LibFile {
  id: string; folderId: string | null; name: string; mimeType: string; sizeBytes: number; storagePath: string;
  status: 'uploading' | 'ready'; createdAt: string; updatedAt: string;
  /** Phase 6B */
  tags: string[]; isFavorite: boolean;
}

export type SemesterInput = Omit<Semester, 'id'>;
export type CourseInput = Omit<Course, 'id' | 'archivedAt' | 'notes' | 'updatedAt'>;

/** What went wrong, in terms the screens can explain (texts: product.student.courses.errors.*). */
export type AcademicErrorCode =
  | 'readOnly' | 'duplicateCode' | 'duplicateSemester' | 'duplicateSpecialization' | 'semesterHasCourses' | 'duplicateLecture'
  | 'sessionOpen' | 'overlap' | 'weekOverlap' | 'limit' | 'invalid' | 'notFound' | 'network' | 'unknown'
  | 'duplicateSystem' | 'duplicateScenario' | 'oneResult' | 'oneTarget' | 'weights' | 'finalTwice' | 'boundaries' | 'retake' | 'scenarioScores'
  | 'answered'
  | 'duplicateName' | 'alreadyLinked' | 'storageFull' | 'fileTooBig' | 'folderDepth' | 'folderCycle' | 'folderNotEmpty' | 'uploadFailed'
  | 'alreadySaved'
  | 'duplicateDeck' | 'cardLecture' | 'deckLectures' | 'stale'
  | 'questionLecture' | 'attemptClosed' | 'makeup'
  // 13M-1: the free plan's running-course limit, and an archived course (read-only on the free plan)
  | 'courseLimit' | 'courseArchived' | 'featureOff'
  // 13M-2: the picture chosen as a cover is not one of her ready images
  | 'coverInvalid';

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
      if (msg.includes('sessions_one_open')) return new AcademicError('sessionOpen', msg);
      if (msg.includes('systems_name_unique')) return new AcademicError('duplicateSystem', msg);
      if (msg.includes('scenarios_name_unique')) return new AcademicError('duplicateScenario', msg);
      if (msg.includes('course_results_owner_course_id_key')) return new AcademicError('oneResult', msg);
      if (msg.includes('targets_one_')) return new AcademicError('oneTarget', msg);
      if (msg.includes('insight_responses_owner_rule_key_subject_key')) return new AcademicError('answered', msg);
      if (msg.includes('files_name_unique') || msg.includes('folders_name_unique')) return new AcademicError('duplicateName', msg);
      if (msg.includes('file_links_unique')) return new AcademicError('alreadyLinked', msg);
      if (msg.includes('public_library_saves_owner_item_id_key')) return new AcademicError('alreadySaved', msg);
      if (msg.includes('flashcard_decks_name_unique')) return new AcademicError('duplicateDeck', msg);
      if (msg.includes('user_templates_name_unique')) return new AcademicError('duplicateName', msg);
      return new AcademicError('invalid', msg);
    case '23503':
      if (msg.includes('files_folder_fk') && msg.includes('update or delete on table')) return new AcademicError('folderNotEmpty', msg);
      return new AcademicError(msg.includes('courses_semester_fk') && msg.includes('update or delete on table') ? 'semesterHasCourses' : 'invalid', msg);
    case '42501':
      return new AcademicError('readOnly', msg);
    case 'P0002':
      return new AcademicError('notFound', msg);
    case '22023':
      if (msg.includes('limit:storage')) return new AcademicError('storageFull', msg);
      if (msg.includes('limit:file')) return new AcademicError('fileTooBig', msg);
      if (msg.includes('limit:courses')) return new AcademicError('courseLimit', msg);
      if (msg.includes('limit:archived')) return new AcademicError('courseArchived', msg);
      if (msg.includes('limit:feature')) return new AcademicError('featureOff', msg);
      if (msg.includes('invalid:cover')) return new AcademicError('coverInvalid', msg);
      if (msg.includes('invalid:folder_depth')) return new AcademicError('folderDepth', msg);
      if (msg.includes('invalid:folder_cycle')) return new AcademicError('folderCycle', msg);
      if (msg.includes('invalid:card_lecture')) return new AcademicError('cardLecture', msg);
      if (msg.includes('invalid:deck_lectures')) return new AcademicError('deckLectures', msg);
      if (msg.includes('invalid:stale')) return new AcademicError('stale', msg);
      if (msg.includes('invalid:makeup')) return new AcademicError('makeup', msg);
      if (msg.includes('invalid:question_lecture')) return new AcademicError('questionLecture', msg);
      if (msg.includes('invalid:attempt_closed')) return new AcademicError('attemptClosed', msg);
      return new AcademicError(msg.includes('limit:') ? 'limit' : msg.includes('invalid:overlap') ? 'overlap' : msg.includes('invalid:week_overlap') ? 'weekOverlap'
        : msg.includes('invalid:weights') ? 'weights' : msg.includes('invalid:final') ? 'finalTwice' : msg.includes('invalid:boundaries') ? 'boundaries'
        : msg.includes('invalid:retake') ? 'retake' : msg.includes('invalid:scores') ? 'scenarioScores' : 'invalid', msg);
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
  isCurrent: Boolean(r.is_current), notes: String(r.notes ?? ''), gradingSystemId: r.grading_system_id ? String(r.grading_system_id) : null,
});
const toCourse = (r: Row): Course => ({
  id: String(r.id), semesterId: String(r.semester_id), specializationId: r.specialization_id ? String(r.specialization_id) : null,
  name: String(r.name), code: String(r.code ?? ''), section: String(r.section ?? ''),
  instructors: Array.isArray(r.instructors) ? (r.instructors as unknown[]).map(String) : [],
  description: String(r.description ?? ''), credits: Number(r.credits), color: r.color as CourseColor, icon: r.icon as CourseIcon,
  status: r.status as CourseStatus, archivedAt: r.archived_at ? String(r.archived_at) : null, notes: String(r.notes ?? ''),
  updatedAt: String(r.updated_at),
  delivery: ((LECTURE_DELIVERIES as readonly string[]).includes(String(r.delivery)) ? r.delivery : 'in_person') as Delivery,
  weeklyLectures: r.weekly_lectures == null ? null : Number(r.weekly_lectures),
  studyWeekday: r.study_weekday == null ? null : Number(r.study_weekday), reviewWeekday: r.review_weekday == null ? null : Number(r.review_weekday),
  studyFactor: r.study_factor == null ? 150 : Number(r.study_factor),
  absenceLimit: r.absence_limit == null ? null : Number(r.absence_limit),
  cover: ((COURSE_COVERS as readonly string[]).includes(String(r.cover)) ? r.cover : '') as CourseCover,
  coverFileId: r.cover_file_id ? String(r.cover_file_id) : null,
});
const hm = (v: unknown): string => String(v ?? '').slice(0, 5);
const toEntry = (r: Row): TimetableEntry => ({
  id: String(r.id), courseId: String(r.course_id), weekday: Number(r.weekday), startTime: hm(r.start_time), endTime: hm(r.end_time),
  timeZone: zoneOf(String(r.time_zone)), kind: r.kind as SlotKind, room: String(r.room ?? ''), section: String(r.section ?? ''), notes: String(r.notes ?? ''),
  delivery: ((SLOT_DELIVERIES as readonly string[]).includes(String(r.delivery)) ? r.delivery : 'in_person') as SlotDelivery, meetingUrl: String(r.meeting_url ?? ''),
  building: String(r.building ?? ''), validFrom: r.valid_from ? String(r.valid_from).slice(0, 10) : null, validTo: r.valid_to ? String(r.valid_to).slice(0, 10) : null,
});
const toLecture = (r: Row): Lecture => ({
  id: String(r.id), courseId: String(r.course_id), entryId: r.timetable_entry_id ? String(r.timetable_entry_id) : null,
  source: r.source === 'timetable' ? 'timetable' : 'manual', number: r.number === null || r.number === undefined ? null : Number(r.number),
  title: String(r.title ?? ''), topic: String(r.topic ?? ''), startsAt: new Date(String(r.starts_at)).toISOString(), durationMinutes: Number(r.duration_minutes),
  room: String(r.room ?? ''), studyStatus: r.study_status as StudyStatus, attendance: r.attendance as Attendance,
  cancelledAt: r.cancelled_at ? String(r.cancelled_at) : null, rescheduled: Boolean(r.rescheduled), notes: String(r.notes ?? ''),
  delivery: ((LECTURE_DELIVERIES as readonly string[]).includes(String(r.delivery)) ? r.delivery : 'in_person') as Delivery,
  meetingUrl: String(r.meeting_url ?? ''), recordingUrl: String(r.recording_url ?? ''),
  publishedOn: r.published_on ? String(r.published_on).slice(0, 10) : null,
  watchedAt: r.watched_at ? new Date(String(r.watched_at)).toISOString() : null,
  studiedAt: r.studied_at ? new Date(String(r.studied_at)).toISOString() : null,
  reviewStep: r.review_step == null ? 0 : Number(r.review_step), reviewDue: r.review_due ? String(r.review_due).slice(0, 10) : null,
  building: String(r.building ?? ''), makeupOf: r.makeup_of ? String(r.makeup_of) : null,
});
const ENTRY_COLS = 'id,course_id,weekday,start_time,end_time,time_zone,kind,room,section,notes,delivery,meeting_url,building,valid_from,valid_to';
const LECTURE_COLS = 'id,course_id,timetable_entry_id,source,number,title,topic,starts_at,duration_minutes,room,study_status,attendance,cancelled_at,rescheduled,notes,delivery,meeting_url,recording_url,published_on,watched_at,studied_at,review_step,review_due,building,makeup_of';
const SEM_COLS = 'id,name,starts_on,ends_on,is_current,notes,grading_system_id';
const COURSE_COLS = 'id,semester_id,specialization_id,name,code,section,instructors,description,credits,color,icon,status,archived_at,notes,updated_at,delivery,weekly_lectures,study_weekday,review_weekday,study_factor,absence_limit,cover,cover_file_id';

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

/**
 * Phase 11B — everything the student app shows, with the offline rules around the real load:
 *  * the server answered → a copy is left on the device (only if the student turned offline work on there);
 *  * the server cannot be reached → the device copy, when there is one;
 *  * either way, tasks changed with no connection appear as the student left them until they are sent.
 * A device that did not opt in behaves exactly as before.
 */
export async function loadAcademic(): Promise<AcademicData> {
  if (!offlineOn()) return loadAcademicOnline();
  let data: AcademicData;
  try {
    data = await loadAcademicOnline();
    await reachedServer();
    await keep('academic', data);
  } catch (e) {
    if (toAcademicError(e).code !== 'network') throw e;
    const copy = await kept<AcademicData>('academic');
    if (!copy) throw e;
    data = copy.data;
  }
  return { ...data, tasks: overlayTasks(data.tasks, outbox()) };
}

async function loadAcademicOnline(): Promise<AcademicData> {
  const db = browserClient();
  const [semesters, courses, specializations, timetable, lectures, tasks, exams, events, series, sessions, focus, goals, plans, items,
    systems, results, components, targets, scenarios, insightSettings, responses, folders, files, fileLinks, storageQuota,
    publicItems, publicSaves, decks, cards, cardReviews, reviewSettings, questions, attempts, answers] = await Promise.all([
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
    // Phase 4A: bounded by the per-student cap (20000 sessions).
    loadAll('study_sessions', SESSION_COLS, 21000),
    loadFocusSettings(),
    // Phase 4B: bounded by the per-student caps (1000 goals, 600 weeks, 20000 items).
    loadAll('semester_goals', GOAL_COLS, 2000),
    loadAll('weekly_plans', PLAN_COLS, 1000),
    loadAll('plan_items', ITEM_COLS, 21000),
    // Phase 5A: bounded by the per-student caps (20 systems, 400 results, 8000 components, 41 targets, 400 scenarios).
    loadAll('grading_systems', SYSTEM_COLS, 100),
    loadAll('course_results', RESULT_COLS, 1000),
    loadAll('grade_components', COMPONENT_COLS, 9000),
    loadAll('gpa_targets', TARGET_COLS, 100),
    loadAll('grade_scenarios', SCENARIO_COLS, 1000),
    // Phase 5B: one settings row; answers capped at 3000.
    loadAll('insight_settings', INSIGHT_SETTINGS_COLS, 2),
    loadAll('insight_responses', RESPONSE_COLS, 3100),
    // Phase 6A: bounded by the per-student caps (2000 folders, 10000 files).
    loadAll('library_folders', FOLDER_COLS, 2100),
    loadAll('files', FILE_COLS, 10100),
    // Phase 6B
    loadAll('file_links', LINK_COLS, 30100),
    run(browserClient().rpc('my_storage_quota')),
    // Phase 6C: what the database lets this student read (published items; her own shortcuts, at most 5000)
    loadAll('public_library_items', PUBLIC_COLS, 20000),
    loadAll('public_library_saves', SAVE_COLS, 5100),
    // Phase 7A: bounded by the per-student caps (200 decks, 5000 cards); the log of the last 120 days.
    loadAll('flashcard_decks', DECK_COLS, 300),
    loadAll('flashcards', CARD_COLS, 5100),
    loadRecent('card_reviews', CARD_REVIEW_COLS, 'reviewed_on'),
    loadAll('review_settings', REVIEW_SETTINGS_COLS, 2),
    // Phase 7B: bounded by the per-student caps (3000 questions, 5000 quizzes); the answers of the last 120 days.
    loadAll('practice_questions', QUESTION_COLS, 3100),
    loadAll('practice_attempts', ATTEMPT_COLS, 5100),
    loadRecent('attempt_answers', ANSWER_COLS, 'answered_on'),
  ]);
  return {
    semesters: (semesters as Row[]).map(toSemester),
    courses: (courses as Row[]).map(toCourse),
    specializations: (specializations as Row[]).map((r) => ({ id: String(r.id), name: String(r.name) })),
    timetable: (timetable as Row[]).map(toEntry),
    lectures: lectures.map(toLecture),
    tasks: seen(taskVersions, tasks.map(toTask)), exams: exams.map(toExam), events: events.map(toEvent), series: series.map(toSeries),
    sessions: sessions.map(toSession), focus,
    goals: goals.map(toGoal), plans: plans.map(toPlan), items: items.map(toItem),
    systems: systems.map(toSystem), results: results.map(toResult), components: components.map(toComponent),
    targets: targets.map(toTarget), scenarios: scenarios.map(toScenario),
    insightSettings: insightSettings.length ? toInsightSettings(insightSettings[0]) : DEFAULT_INSIGHT_SETTINGS,
    responses: responses.map(toResponse),
    folders: folders.map(toFolder), files: files.map(toFile),
    fileLinks: fileLinks.map(toLink), storageQuota: Number(storageQuota) || 2147483648,
    publicItems: publicItems.map(toPublicItem).filter((i) => i.status === 'published'), publicSaves: publicSaves.map(toSave),
    decks: decks.map(toDeck), cards: cards.map(toCard), cardReviews: cardReviews.map(toCardReview),
    reviewSettings: reviewSettings.length ? { id: String(reviewSettings[0].id), newPerDay: Number(reviewSettings[0].new_per_day),
      lectureLadder: Array.isArray(reviewSettings[0].lecture_ladder) ? (reviewSettings[0].lecture_ladder as unknown[]).map(Number) : [1, 3, 7, 14, 30] } : DEFAULT_REVIEW_SETTINGS,
    questions: questions.map(toQuestion), attempts: attempts.map(toAttempt), answers: answers.map(toAnswer),
  };
}

const semesterRow = (s: Partial<SemesterInput>): Row => {
  const r: Row = {};
  if (s.name !== undefined) r.name = s.name.trim();
  if (s.startsOn !== undefined) r.starts_on = s.startsOn;
  if (s.endsOn !== undefined) r.ends_on = s.endsOn;
  if (s.isCurrent !== undefined) r.is_current = s.isCurrent;
  if (s.notes !== undefined) r.notes = s.notes;
  if (s.gradingSystemId !== undefined) r.grading_system_id = s.gradingSystemId;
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
  if (c.cover !== undefined) r.cover = c.cover;
  if (c.coverFileId !== undefined) r.cover_file_id = c.coverFileId;
  if (c.delivery !== undefined) r.delivery = c.delivery;
  if (c.weeklyLectures !== undefined) r.weekly_lectures = c.weeklyLectures;
  if (c.studyWeekday !== undefined) r.study_weekday = c.studyWeekday;
  if (c.reviewWeekday !== undefined) r.review_weekday = c.reviewWeekday;
  if (c.studyFactor !== undefined) r.study_factor = c.studyFactor;
  if (c.absenceLimit !== undefined) r.absence_limit = c.absenceLimit;
  return r;
};

export async function createSemester(s: SemesterInput): Promise<Semester> {
  return toSemester(await run(browserClient().from('semesters').insert(semesterRow(s)).select(SEM_COLS).single()) as Row);
}
export async function updateSemester(id: string, s: Partial<SemesterInput>): Promise<Semester> {
  return toSemester(one(await run(browserClient().from('semesters').update(semesterRow(s)).eq('id', id).select(SEM_COLS)) as Row[]));
}
export async function deleteSemester(id: string): Promise<void> {
  await toTrash('semesters', [id]);
}

// 13M-1: each of these may move the free plan's running-course count → the counters re-read
export async function createCourse(c: CourseInput): Promise<Course> {
  const r = toCourse(await run(browserClient().from('courses').insert(courseRow(c)).select(COURSE_COLS).single()) as Row);
  refreshLimits();
  return r;
}
export async function updateCourse(id: string, c: Partial<Course>): Promise<Course> {
  const r = toCourse(one(await run(browserClient().from('courses').update(courseRow(c)).eq('id', id).select(COURSE_COLS)) as Row[]));
  if (c.archivedAt !== undefined || c.status !== undefined || c.semesterId !== undefined) refreshLimits();
  return r;
}
export async function deleteCourse(id: string): Promise<void> {
  await toTrash('courses', [id]);
  refreshLimits();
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
  if (e.delivery !== undefined) r.delivery = e.delivery;
  if (e.meetingUrl !== undefined) r.meeting_url = e.meetingUrl.trim();
  if (e.building !== undefined) r.building = e.building.trim();
  if (e.validFrom !== undefined) r.valid_from = e.validFrom;
  if (e.validTo !== undefined) r.valid_to = e.validTo;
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
    ...(l.delivery !== undefined ? { delivery: l.delivery } : {}), ...(l.meetingUrl !== undefined ? { meeting_url: l.meetingUrl.trim() } : {}),
    ...(l.building ? { building: l.building.trim() } : {}),
  }));
  return (await run(browserClient().from('lectures').insert(rows).select('id')) as Row[]).length;
}

/** Q-7 (a): moves upcoming lectures after a slot change — one atomic call (public.lectures_shift). */
export async function shiftLectures(list: LectureShift[]): Promise<number> {
  if (!list.length) return 0;
  const items = list.map((l) => {
    const r: Row = { id: l.id };
    if (l.startsAt !== undefined) r.starts_at = l.startsAt;
    if (l.durationMinutes !== undefined) r.duration_minutes = l.durationMinutes;
    if (l.room !== undefined) r.room = l.room.trim();
    if (l.delivery !== undefined) r.delivery = l.delivery;
    if (l.meetingUrl !== undefined) r.meeting_url = l.meetingUrl.trim();
    return r;
  });
  return Number(await run(browserClient().rpc('lectures_shift', { p_items: items })));
}

/** Deletes the listed lectures (the screens only pass upcoming lectures the student never touched). */
export async function deleteLectures(ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  return (await run(browserClient().from('lectures').delete().in('id', ids).select('id')) as Row[]).length;
}

export async function createLecture(l: LectureInput): Promise<Lecture> {
  const row = { course_id: l.courseId, source: 'manual', number: l.number, title: l.title.trim(), topic: l.topic, starts_at: l.startsAt, duration_minutes: l.durationMinutes, room: l.room.trim(),
    delivery: l.delivery, meeting_url: l.meetingUrl.trim(), recording_url: l.recordingUrl.trim(), ...(l.publishedOn !== undefined ? { published_on: l.publishedOn } : {}),
    ...(l.building !== undefined ? { building: l.building.trim() } : {}), ...(l.makeupOf ? { makeup_of: l.makeupOf } : {}) };
  return toLecture(await run(browserClient().from('lectures').insert(row).select(LECTURE_COLS).single()) as Row);
}

export type LecturePatch = Partial<Pick<Lecture, 'number' | 'title' | 'topic' | 'startsAt' | 'durationMinutes' | 'room' | 'studyStatus' | 'attendance' | 'cancelledAt' | 'rescheduled' | 'notes' | 'delivery' | 'meetingUrl' | 'recordingUrl' | 'publishedOn' | 'watchedAt' | 'building'>>;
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
  if (p.delivery !== undefined) r.delivery = p.delivery;
  if (p.meetingUrl !== undefined) r.meeting_url = p.meetingUrl.trim();
  if (p.recordingUrl !== undefined) r.recording_url = p.recordingUrl.trim();
  if (p.publishedOn !== undefined) r.published_on = p.publishedOn;
  if (p.watchedAt !== undefined) r.watched_at = p.watchedAt;
  if (p.building !== undefined) r.building = p.building.trim();
  return toLecture(one(await run(browserClient().from('lectures').update(r).eq('id', id).select(LECTURE_COLS)) as Row[]));
}
/** Section L-2A: the week inbox — several recorded lectures in one request (all or nothing). */
export async function createRecordedLectures(list: RecordedLecture[]): Promise<number> {
  if (!list.length) return 0;
  const rows = list.map((l) => ({
    course_id: l.courseId, source: 'manual', number: l.number, title: l.title.trim(), starts_at: l.startsAt, duration_minutes: l.durationMinutes,
    delivery: 'recorded', recording_url: l.recordingUrl.trim(), published_on: l.publishedOn,
  }));
  return (await run(browserClient().from('lectures').insert(rows).select('id')) as Row[]).length;
}
export async function deleteLecture(id: string): Promise<void> {
  await toTrash('lectures', [id]);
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
/** Phase 11B: may this failed write wait on the device? Only a connection failure, only where offline work is on. */
const mayWait = (e: unknown): boolean => offlineOn() && toAcademicError(e).code === 'network';
const nowIso = (): string => new Date().toISOString();
/** The version of a task as last loaded (what a later conflict check compares with). */
const taskVersions = new Map<string, string>();
const noteVersions = new Map<string, string>();
const seen = <T extends { id: string; updatedAt: string }>(m: Map<string, string>, rows: T[]): T[] => { for (const r of rows) if (!isTemp(r.id)) m.set(r.id, r.updatedAt); return rows; };

export async function sendTaskCreate(t: TaskFields): Promise<Task> {
  return toTask(await run(browserClient().from('tasks').insert(taskRow(t as TaskInput)).select(TASK_COLS).single()) as Row);
}
export type SendResult<T> = { done: T } | { conflict: T } | { gone: true };
/**
 * Sends a waiting edit ONLY if the record is still the version the student saw (Q-97 a): the update
 * matches on `updated_at`. No match → the record changed elsewhere (conflict, with the server's
 * version) or no longer exists (gone). Nothing is overwritten here.
 */
export async function sendTaskUpdate(id: string, p: TaskFields, base: string | null): Promise<SendResult<Task>> {
  let q = browserClient().from('tasks').update(taskRow(p as TaskPatch)).eq('id', id);
  if (base !== null) q = q.eq('updated_at', base);
  const rows = await run(q.select(TASK_COLS)) as Row[];
  if (rows.length) return { done: toTask(rows[0]) };
  const cur = await run(browserClient().from('tasks').select(TASK_COLS).eq('id', id)) as Row[];
  return cur.length ? { conflict: toTask(cur[0]) } : { gone: true };
}
export async function createTask(t: TaskInput): Promise<Task> {
  try {
    return await sendTaskCreate(t);
  } catch (e) {
    if (!mayWait(e)) throw e;
    const tempId = newTempId();
    await queue({ kind: 'task.create', tempId, input: taskFields(t), at: nowIso() });
    return overlayTasks<Task>([], outbox()).find((x) => x.id === tempId) as Task;
  }
}
export async function updateTask(id: string, p: TaskPatch): Promise<Task> {
  const wait = async (): Promise<Task> => {
    await queue({ kind: 'task.update', id, patch: taskFields(p), base: taskVersions.get(id) ?? '', at: nowIso() });
    const copy = await kept<AcademicData>('academic');
    const shown = overlayTasks<Task>(copy?.data.tasks ?? [], outbox()).find((x) => x.id === id);
    if (!shown) throw new AcademicError('notFound');
    return shown;
  };
  // a task that exists only on this device, or already has a change waiting: the new change joins it
  if (offlineOn() && (isTemp(id) || outbox().some((o) => !o.problem && o.kind === 'task.update' && o.id === id))) return wait();
  try {
    return toTask(one(await run(browserClient().from('tasks').update(taskRow(p)).eq('id', id).select(TASK_COLS)) as Row[]));
  } catch (e) {
    if (!mayWait(e)) throw e;
    return wait();
  }
}
export async function deleteTask(id: string): Promise<void> {
  if (isTemp(id)) { if (!(await dropTemp(id))) throw new AcademicError('notFound'); return; }
  await toTrash('tasks', [id]);
}
/** Only the fields a task write may carry, as plain data for the outbox. */
function taskFields(p: TaskPatch & { status?: TaskStatus }): TaskFields {
  const out: TaskFields = {};
  for (const k of ['courseId', 'examId', 'detached', 'title', 'description', 'dueAt', 'allDay', 'timeZone', 'priority', 'status', 'archivedAt'] as const) {
    if (p[k] !== undefined) (out as Record<string, unknown>)[k] = k === 'title' ? String(p[k]).trim() : p[k];
  }
  return out;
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
  await toTrash('exams', [id]);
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
  await toTrash('calendar_events', [id]);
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

// ------------------------------------------------------------------ Phase 4A: focus timer and study sessions

const SESSION_COLS = 'id,source,status,course_id,lecture_id,task_id,exam_id,started_at,ended_at,last_seen_at,segment_started_at,active_seconds,planned_minutes,cycles,time_zone,note,updated_at,plan_item_id';
const FOCUS_COLS = 'id,focus_minutes,short_break_minutes,long_break_minutes,long_break_every,sound,auto_continue,keep_screen_on,daily_goal_minutes,weekly_goal_minutes';
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export const toSession = (r: Row): StudySession => ({
  id: String(r.id), source: r.source === 'manual' ? 'manual' : 'timer', status: (SESSION_STATUSES as readonly string[]).includes(String(r.status)) ? (r.status as SessionStatus) : 'finished',
  courseId: strOrNull(r.course_id), lectureId: strOrNull(r.lecture_id), taskId: strOrNull(r.task_id), examId: strOrNull(r.exam_id),
  startedAt: iso(r.started_at), endedAt: isoOrNull(r.ended_at), lastSeenAt: iso(r.last_seen_at), segmentStartedAt: iso(r.segment_started_at),
  activeSeconds: Number(r.active_seconds ?? 0), plannedMinutes: numOrNull(r.planned_minutes), cycles: Number(r.cycles ?? 0),
  timeZone: zoneOf(String(r.time_zone)), note: String(r.note ?? ''), updatedAt: iso(r.updated_at), planItemId: strOrNull(r.plan_item_id),
});
const toPause = (r: Row): SessionPause => ({
  id: String(r.id), kind: r.kind === 'break' ? 'break' : r.kind === 'away' ? 'away' : 'pause', pausedAt: iso(r.paused_at), resumedAt: isoOrNull(r.resumed_at),
});
const toFocus = (r: Row): FocusSettings => ({
  id: String(r.id), focusMinutes: Number(r.focus_minutes), shortBreakMinutes: Number(r.short_break_minutes), longBreakMinutes: Number(r.long_break_minutes),
  longBreakEvery: Number(r.long_break_every), sound: Boolean(r.sound), autoContinue: Boolean(r.auto_continue), keepScreenOn: Boolean(r.keep_screen_on),
  dailyGoalMinutes: numOrNull(r.daily_goal_minutes), weeklyGoalMinutes: numOrNull(r.weekly_goal_minutes),
});

export async function loadFocusSettings(): Promise<FocusSettings> {
  const rows = await run(browserClient().from('focus_settings').select(FOCUS_COLS).limit(1)) as unknown as Row[];
  return rows.length ? toFocus(rows[0]) : DEFAULT_FOCUS;
}
/** Saves the settings: the first save creates the student's row, later saves change it. */
export async function saveFocusSettings(id: string | null, v: FocusSettingsInput): Promise<FocusSettings> {
  const row = {
    focus_minutes: v.focusMinutes, short_break_minutes: v.shortBreakMinutes, long_break_minutes: v.longBreakMinutes, long_break_every: v.longBreakEvery,
    sound: v.sound, auto_continue: v.autoContinue, keep_screen_on: v.keepScreenOn, daily_goal_minutes: v.dailyGoalMinutes, weekly_goal_minutes: v.weeklyGoalMinutes,
  };
  if (id) return toFocus(one(await run(browserClient().from('focus_settings').update(row).eq('id', id).select(FOCUS_COLS)) as unknown as Row[]));
  return toFocus(await run(browserClient().from('focus_settings').insert(row).select(FOCUS_COLS).single()) as unknown as Row);
}

/** The session that is not finished yet (at most one, by the database), with its pauses. */
export async function loadOpenSession(): Promise<{ session: StudySession; pauses: SessionPause[] } | null> {
  const rows = await run(browserClient().from('study_sessions').select(SESSION_COLS).neq('status', 'finished').limit(1)) as unknown as Row[];
  if (!rows.length) return null;
  const session = toSession(rows[0]);
  return { session, pauses: await loadPauses(session.id) };
}
export async function loadPauses(sessionId: string): Promise<SessionPause[]> {
  const rows = await run(browserClient().from('session_pauses').select('id,kind,paused_at,resumed_at').eq('session_id', sessionId).order('paused_at').limit(600)) as unknown as Row[];
  return rows.map(toPause);
}

const linkRow = (l: Partial<SessionLinks>): Row => {
  const r: Row = {};
  if (l.courseId !== undefined) r.course_id = l.courseId;
  if (l.lectureId !== undefined) r.lecture_id = l.lectureId;
  if (l.taskId !== undefined) r.task_id = l.taskId;
  if (l.examId !== undefined) r.exam_id = l.examId;
  return r;
};
/** Starts a timer session now (the server sets every time). Phase 4B: optionally from a plan item. */
export async function startSession(links: SessionLinks, plannedMinutes: number | null, timeZone: TimeZoneId, planItemId: string | null = null): Promise<StudySession> {
  const row: Row = { source: 'timer', ...linkRow(links), planned_minutes: plannedMinutes, time_zone: timeZone };
  if (planItemId) row.plan_item_id = planItemId;
  return toSession(await run(browserClient().from('study_sessions').insert(row).select(SESSION_COLS).single()) as unknown as Row);
}
/**
 * One step of a timer session: pause, break, resume ('running'), finish — or a beat (the same
 * status). The server decides what actually happens (Q-13 a) and returns the row as it is now.
 */
export async function stepSession(id: string, status: SessionStatus, cycles?: number): Promise<StudySession> {
  const r: Row = { status };
  if (cycles !== undefined) r.cycles = cycles;
  return toSession(one(await run(browserClient().from('study_sessions').update(r).eq('id', id).select(SESSION_COLS)) as unknown as Row[]));
}
export interface SessionMeta extends Partial<SessionLinks> { note?: string; plannedMinutes?: number | null }
export async function updateSessionMeta(id: string, m: SessionMeta): Promise<StudySession> {
  const r: Row = linkRow(m);
  if (m.note !== undefined) r.note = m.note;
  if (m.plannedMinutes !== undefined) r.planned_minutes = m.plannedMinutes;
  return toSession(one(await run(browserClient().from('study_sessions').update(r).eq('id', id).select(SESSION_COLS)) as unknown as Row[]));
}
/** Q-14 (a): a session typed by the student (in the past, at most 12 hours, over no other session). */
export interface ManualInput extends SessionLinks { startedAt: string; endedAt: string; note: string; timeZone: TimeZoneId }
export async function createManualSession(m: ManualInput): Promise<StudySession> {
  const row = { source: 'manual', ...linkRow(m), started_at: m.startedAt, ended_at: m.endedAt, note: m.note, time_zone: m.timeZone };
  return toSession(await run(browserClient().from('study_sessions').insert(row).select(SESSION_COLS).single()) as unknown as Row);
}
export async function updateManualSession(id: string, m: Omit<ManualInput, 'timeZone'>): Promise<StudySession> {
  const row = { ...linkRow(m), started_at: m.startedAt, ended_at: m.endedAt, note: m.note };
  return toSession(one(await run(browserClient().from('study_sessions').update(row).eq('id', id).select(SESSION_COLS)) as unknown as Row[]));
}
/** Deletes a session (an open one is discarded); its pauses go with it. */
export async function deleteSession(id: string): Promise<void> {
  one(await run(browserClient().from('study_sessions').delete().eq('id', id).select('id')) as Row[]);
}

// ------------------------------------------------------------------ Phase 4B: semester goals, weekly plans, plan items

const GOAL_COLS = 'id,semester_id,course_id,kind,title,target,done,done_at,notes';
const PLAN_COLS = 'id,week_start,note,review';
const ITEM_COLS = 'id,plan_id,day,course_id,lecture_id,task_id,exam_id,title,planned_minutes,position,status,completed_at,kind,origin';

export const toGoal = (r: Row): Goal => ({
  id: String(r.id), semesterId: String(r.semester_id), courseId: strOrNull(r.course_id),
  kind: (GOAL_KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as GoalKind) : 'custom', title: String(r.title ?? ''),
  target: numOrNull(r.target), done: Boolean(r.done), doneAt: isoOrNull(r.done_at), notes: String(r.notes ?? ''),
});
export const toPlan = (r: Row): WeekPlan => ({ id: String(r.id), weekStart: String(r.week_start), note: String(r.note ?? ''), review: String(r.review ?? '') });
export const toItem = (r: Row): PlanItem => ({
  id: String(r.id), planId: String(r.plan_id), day: String(r.day), courseId: strOrNull(r.course_id), lectureId: strOrNull(r.lecture_id),
  taskId: strOrNull(r.task_id), examId: strOrNull(r.exam_id), title: String(r.title ?? ''), plannedMinutes: Number(r.planned_minutes),
  position: Number(r.position ?? 0), status: (ITEM_STATUSES as readonly string[]).includes(String(r.status)) ? (r.status as ItemStatus) : 'planned',
  completedAt: isoOrNull(r.completed_at),
  kind: (ITEM_KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as ItemKind) : 'general', origin: r.origin === 'suggested' ? 'suggested' : 'manual',
});

const goalRow = (g: GoalPatch & Partial<Pick<Goal, 'semesterId' | 'kind'>>): Row => {
  const r: Row = {};
  if (g.semesterId !== undefined) r.semester_id = g.semesterId;
  if (g.kind !== undefined) r.kind = g.kind;
  if (g.courseId !== undefined) r.course_id = g.courseId;
  if (g.title !== undefined) r.title = g.title.trim();
  if (g.target !== undefined) r.target = g.target;
  if (g.done !== undefined) r.done = g.done;
  if (g.notes !== undefined) r.notes = g.notes;
  return r;
};
export async function createGoal(g: GoalInput): Promise<Goal> {
  return toGoal(await run(browserClient().from('semester_goals').insert(goalRow(g)).select(GOAL_COLS).single()) as unknown as Row);
}
/** The kind and the semester of a goal never change. */
export async function updateGoal(id: string, g: GoalPatch): Promise<Goal> {
  return toGoal(one(await run(browserClient().from('semester_goals').update(goalRow(g)).eq('id', id).select(GOAL_COLS)) as unknown as Row[]));
}
export async function deleteGoal(id: string): Promise<void> {
  one(await run(browserClient().from('semester_goals').delete().eq('id', id).select('id')) as Row[]);
}

export async function createPlan(weekStart: string): Promise<WeekPlan> {
  return toPlan(await run(browserClient().from('weekly_plans').insert({ week_start: weekStart }).select(PLAN_COLS).single()) as unknown as Row);
}
export async function updatePlan(id: string, p: Partial<Pick<WeekPlan, 'note' | 'review'>>): Promise<WeekPlan> {
  const r: Row = {};
  if (p.note !== undefined) r.note = p.note;
  if (p.review !== undefined) r.review = p.review;
  return toPlan(one(await run(browserClient().from('weekly_plans').update(r).eq('id', id).select(PLAN_COLS)) as unknown as Row[]));
}
/** Deletes a week plan with all its items (sessions started from them stay, unlinked). */
export async function deletePlan(id: string): Promise<void> {
  one(await run(browserClient().from('weekly_plans').delete().eq('id', id).select('id')) as Row[]);
}

const itemRow = (p: PlanItemPatch): Row => {
  const r: Row = {};
  if (p.day !== undefined) r.day = p.day;
  if (p.courseId !== undefined) r.course_id = p.courseId;
  if (p.lectureId !== undefined) r.lecture_id = p.lectureId;
  if (p.taskId !== undefined) r.task_id = p.taskId;
  if (p.examId !== undefined) r.exam_id = p.examId;
  if (p.title !== undefined) r.title = p.title.trim();
  if (p.plannedMinutes !== undefined) r.planned_minutes = p.plannedMinutes;
  if (p.position !== undefined) r.position = p.position;
  if (p.status !== undefined) r.status = p.status;
  return r;
};
export async function createItem(planId: string, i: PlanItemInput & { position?: number; kind?: ItemKind; origin?: 'manual' | 'suggested' }): Promise<PlanItem> {
  const extra: Row = {};
  if (i.kind && i.kind !== 'general') extra.kind = i.kind;
  if (i.origin === 'suggested') extra.origin = 'suggested';
  return toItem(await run(browserClient().from('plan_items').insert({ plan_id: planId, ...itemRow(i), ...extra }).select(ITEM_COLS).single()) as unknown as Row);
}
export async function updateItem(id: string, p: PlanItemPatch): Promise<PlanItem> {
  return toItem(one(await run(browserClient().from('plan_items').update(itemRow(p)).eq('id', id).select(ITEM_COLS)) as unknown as Row[]));
}
export async function deleteItem(id: string): Promise<void> {
  one(await run(browserClient().from('plan_items').delete().eq('id', id).select('id')) as Row[]);
}
/**
 * Q-17 (a): copies a week's items into the week starting `weekStart` (created if needed), or with
 * `carry` moves on only the unfinished ones (they stay in the source week marked "carried").
 * One atomic call (public.plan_copy). Returns how many items were added.
 */
export async function copyPlan(sourceId: string, weekStart: string, carry: boolean): Promise<number> {
  return Number(await run(browserClient().rpc('plan_copy', { p_source: sourceId, p_week_start: weekStart, p_carry: carry })));
}

// ------------------------------------------------------------------ Phase 5A: grades and GPA

const SYSTEM_COLS = 'id,name,kind,max_points,boundaries,rounding,retake,is_default,prior_hours,prior_value';
const RESULT_COLS = 'id,course_id,mode,official_percent,official_letter,official_points,official_pass,retake_of,notes';
const COMPONENT_COLS = 'id,course_id,name,weight,max_score,score,expected,is_final,position';
const TARGET_COLS = 'id,semester_id,target';
const SCENARIO_COLS = 'id,semester_id,name,scores';

const toBoundary = (b: unknown): Boundary => {
  const o = (b ?? {}) as Record<string, unknown>;
  return { letter: String(o.letter ?? ''), min: Number(o.min ?? 0), points: o.points === null || o.points === undefined ? null : Number(o.points) };
};
export const toSystem = (r: Row): GradingSystem => ({
  id: String(r.id), name: String(r.name), kind: r.kind === 'percent' ? 'percent' : 'points', maxPoints: numOrNull(r.max_points),
  boundaries: Array.isArray(r.boundaries) ? (r.boundaries as unknown[]).map(toBoundary) : [],
  rounding: (ROUNDINGS as readonly string[]).includes(String(r.rounding)) ? (r.rounding as Rounding) : 'none',
  retake: (RETAKES as readonly string[]).includes(String(r.retake)) ? (r.retake as Retake) : null,
  isDefault: Boolean(r.is_default), priorHours: numOrNull(r.prior_hours), priorValue: numOrNull(r.prior_value),
});
export const toResult = (r: Row): CourseResult => ({
  id: String(r.id), courseId: String(r.course_id), mode: (RESULT_MODES as readonly string[]).includes(String(r.mode)) ? (r.mode as ResultMode) : 'graded',
  officialPercent: numOrNull(r.official_percent), officialLetter: strOrNull(r.official_letter), officialPoints: numOrNull(r.official_points),
  officialPass: r.official_pass === null || r.official_pass === undefined ? null : Boolean(r.official_pass), retakeOf: strOrNull(r.retake_of), notes: String(r.notes ?? ''),
});
export const toComponent = (r: Row): GradeComponent => ({
  id: String(r.id), courseId: String(r.course_id), name: String(r.name), weight: Number(r.weight), maxScore: Number(r.max_score),
  score: numOrNull(r.score), expected: Boolean(r.expected), isFinal: Boolean(r.is_final), position: Number(r.position ?? 0),
});
export const toTarget = (r: Row): GpaTarget => ({ id: String(r.id), semesterId: strOrNull(r.semester_id), target: Number(r.target) });
export const toScenario = (r: Row): GradeScenario => {
  const raw = (r.scores && typeof r.scores === 'object' && !Array.isArray(r.scores)) ? r.scores as Record<string, unknown> : {};
  const scores: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && Number.isFinite(v)) scores[k] = v;
  return { id: String(r.id), semesterId: String(r.semester_id), name: String(r.name), scores };
};

const systemRow = (s: Partial<GradingSystemInput>): Row => {
  const r: Row = {};
  if (s.name !== undefined) r.name = s.name.trim();
  if (s.kind !== undefined) r.kind = s.kind;
  if (s.maxPoints !== undefined) r.max_points = s.maxPoints;
  if (s.boundaries !== undefined) r.boundaries = s.boundaries.map((b) => ({ letter: b.letter.trim(), min: b.min, ...(b.points === null ? {} : { points: b.points }) }));
  if (s.rounding !== undefined) r.rounding = s.rounding;
  if (s.retake !== undefined) r.retake = s.retake;
  if (s.isDefault !== undefined) r.is_default = s.isDefault;
  if (s.priorHours !== undefined) r.prior_hours = s.priorHours;
  if (s.priorValue !== undefined) r.prior_value = s.priorValue;
  return r;
};
export async function createSystem(s: GradingSystemInput): Promise<GradingSystem> {
  return toSystem(await run(browserClient().from('grading_systems').insert(systemRow(s)).select(SYSTEM_COLS).single()) as unknown as Row);
}
/** The kind of a system never changes (results and targets were typed in its scale). */
export async function updateSystem(id: string, s: Partial<Omit<GradingSystemInput, 'kind'>>): Promise<GradingSystem> {
  return toSystem(one(await run(browserClient().from('grading_systems').update(systemRow(s)).eq('id', id).select(SYSTEM_COLS)) as unknown as Row[]));
}
/** Semesters that used it go back to the default system. */
export async function deleteSystem(id: string): Promise<void> {
  one(await run(browserClient().from('grading_systems').delete().eq('id', id).select('id')) as Row[]);
}

const resultRow = (c: Partial<CourseResultInput>): Row => {
  const r: Row = {};
  if (c.courseId !== undefined) r.course_id = c.courseId;
  if (c.mode !== undefined) r.mode = c.mode;
  if (c.officialPercent !== undefined) r.official_percent = c.officialPercent;
  if (c.officialLetter !== undefined) r.official_letter = c.officialLetter ? c.officialLetter.trim() : null;
  if (c.officialPoints !== undefined) r.official_points = c.officialPoints;
  if (c.officialPass !== undefined) r.official_pass = c.officialPass;
  if (c.retakeOf !== undefined) r.retake_of = c.retakeOf;
  if (c.notes !== undefined) r.notes = c.notes;
  return r;
};
/** One result row per course: created the first time, then updated. */
export async function saveResult(existingId: string | null, c: CourseResultInput): Promise<CourseResult> {
  if (existingId) {
    const { courseId: _c, ...rest } = c;
    void _c;
    return toResult(one(await run(browserClient().from('course_results').update(resultRow(rest)).eq('id', existingId).select(RESULT_COLS)) as unknown as Row[]));
  }
  return toResult(await run(browserClient().from('course_results').insert(resultRow(c)).select(RESULT_COLS).single()) as unknown as Row);
}

const componentRow = (c: Partial<GradeComponentInput>): Row => {
  const r: Row = {};
  if (c.courseId !== undefined) r.course_id = c.courseId;
  if (c.name !== undefined) r.name = c.name.trim();
  if (c.weight !== undefined) r.weight = c.weight;
  if (c.maxScore !== undefined) r.max_score = c.maxScore;
  if (c.score !== undefined) r.score = c.score;
  if (c.expected !== undefined) r.expected = c.expected;
  if (c.isFinal !== undefined) r.is_final = c.isFinal;
  if (c.position !== undefined) r.position = c.position;
  return r;
};
export async function createComponent(c: GradeComponentInput): Promise<GradeComponent> {
  return toComponent(await run(browserClient().from('grade_components').insert(componentRow(c)).select(COMPONENT_COLS).single()) as unknown as Row);
}
/** The course of a component never changes. */
export async function updateComponent(id: string, c: Partial<Omit<GradeComponentInput, 'courseId'>>): Promise<GradeComponent> {
  return toComponent(one(await run(browserClient().from('grade_components').update(componentRow(c)).eq('id', id).select(COMPONENT_COLS)) as unknown as Row[]));
}
export async function deleteComponent(id: string): Promise<void> {
  one(await run(browserClient().from('grade_components').delete().eq('id', id).select('id')) as Row[]);
}

/** A semester target (semesterId) or the cumulative one (null): created, updated, or removed (target null). */
export async function saveTarget(existingId: string | null, semesterId: string | null, target: number | null): Promise<void> {
  const db = browserClient();
  if (target === null) { if (existingId) one(await run(db.from('gpa_targets').delete().eq('id', existingId).select('id')) as Row[]); return; }
  if (existingId) { one(await run(db.from('gpa_targets').update({ target }).eq('id', existingId).select('id')) as Row[]); return; }
  await run(db.from('gpa_targets').insert({ semester_id: semesterId, target }).select('id').single());
}

export async function createScenario(semesterId: string, name: string, scores: Record<string, number>): Promise<GradeScenario> {
  return toScenario(await run(browserClient().from('grade_scenarios').insert({ semester_id: semesterId, name: name.trim(), scores }).select(SCENARIO_COLS).single()) as unknown as Row);
}
export async function updateScenario(id: string, p: { name?: string; scores?: Record<string, number> }): Promise<GradeScenario> {
  const r: Row = {};
  if (p.name !== undefined) r.name = p.name.trim();
  if (p.scores !== undefined) r.scores = p.scores;
  return toScenario(one(await run(browserClient().from('grade_scenarios').update(r).eq('id', id).select(SCENARIO_COLS)) as unknown as Row[]));
}
export async function deleteScenario(id: string): Promise<void> {
  one(await run(browserClient().from('grade_scenarios').delete().eq('id', id).select('id')) as Row[]);
}

// ------------------------------------------------------------------ Phase 5B: early warnings (answers and settings)

const INSIGHT_SETTINGS_COLS = 'id,sensitivity,disabled';
const RESPONSE_COLS = 'id,rule_key,subject,fingerprint,status,snoozed_until,added_items';

export const toInsightSettings = (r: Row): InsightSettings => ({
  id: String(r.id),
  sensitivity: (SENSITIVITIES as readonly string[]).includes(String(r.sensitivity)) ? (r.sensitivity as Sensitivity) : 'medium',
  disabled: Array.isArray(r.disabled) ? (r.disabled as unknown[]).map(String).filter((k): k is RuleKey => (RULE_KEYS as readonly string[]).includes(k)) : [],
});
export const toResponse = (r: Row): InsightResponse => ({
  id: String(r.id), ruleKey: String(r.rule_key) as InsightKey, subject: String(r.subject), fingerprint: String(r.fingerprint),
  status: (['accepted', 'edited', 'dismissed', 'snoozed'].includes(String(r.status)) ? r.status : 'dismissed') as ResponseStatus,
  snoozedUntil: isoOrNull(r.snoozed_until), addedItems: Array.isArray(r.added_items) ? (r.added_items as unknown[]).map(String) : [],
});

/** Q-31 (a): sensitivity and the rules turned off (the row is created the first time). */
export async function saveInsightSettings(current: InsightSettings, p: Pick<InsightSettings, 'sensitivity' | 'disabled'>): Promise<void> {
  const db = browserClient();
  if (current.id) one(await run(db.from('insight_settings').update({ sensitivity: p.sensitivity, disabled: p.disabled }).eq('id', current.id).select('id')) as Row[]);
  else await run(db.from('insight_settings').insert({ sensitivity: p.sensitivity, disabled: p.disabled }).select('id').single());
}

/** The student's answer to one warning (rule + subject): created or replaced in place. */
export async function saveResponse(existing: InsightResponse | undefined, a: Omit<InsightResponse, 'id'>): Promise<InsightResponse> {
  const row: Row = { fingerprint: a.fingerprint, status: a.status, snoozed_until: a.snoozedUntil, added_items: a.addedItems };
  if (existing) return toResponse(one(await run(browserClient().from('insight_responses').update(row).eq('id', existing.id).select(RESPONSE_COLS)) as unknown as Row[]));
  return toResponse(await run(browserClient().from('insight_responses').insert({ rule_key: a.ruleKey, subject: a.subject, ...row }).select(RESPONSE_COLS).single()) as unknown as Row);
}
export async function deleteResponse(id: string): Promise<void> {
  one(await run(browserClient().from('insight_responses').delete().eq('id', id).select('id')) as Row[]);
}

// ------------------------------------------------------------------ Phase 6A: the library

const FOLDER_COLS = 'id,parent_id,name,created_at,updated_at';
const FILE_COLS = 'id,folder_id,name,mime_type,size_bytes,storage_path,status,created_at,updated_at,tags,is_favorite';
const LINK_COLS = 'id,file_id,course_id,lecture_id,task_id,exam_id';
const BUCKET = 'library';
const toFolder = (r: Row): LibFolder => ({
  id: String(r.id), parentId: r.parent_id ? String(r.parent_id) : null, name: String(r.name), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});
const toFile = (r: Row): LibFile => ({
  id: String(r.id), folderId: r.folder_id ? String(r.folder_id) : null, name: String(r.name), mimeType: String(r.mime_type),
  sizeBytes: Number(r.size_bytes), storagePath: String(r.storage_path), status: r.status === 'ready' ? 'ready' : 'uploading',
  createdAt: String(r.created_at), updatedAt: String(r.updated_at),
  tags: Array.isArray(r.tags) ? (r.tags as unknown[]).map(String) : [], isFavorite: Boolean(r.is_favorite),
});
const toLink = (r: Row): FileLink => {
  const kind: LinkKind = r.course_id ? 'course' : r.lecture_id ? 'lecture' : r.task_id ? 'task' : 'exam';
  return { id: String(r.id), fileId: String(r.file_id), kind, targetId: String(r[`${kind}_id`]) };
};

export async function createFolder(parentId: string | null, name: string): Promise<LibFolder> {
  return toFolder(await run(browserClient().from('library_folders').insert({ parent_id: parentId, name: name.trim() }).select(FOLDER_COLS).single()) as unknown as Row);
}
export async function updateFolder(id: string, p: { name?: string; parentId?: string | null }): Promise<LibFolder> {
  const row: Row = {};
  if (p.name !== undefined) row.name = p.name.trim();
  if (p.parentId !== undefined) row.parent_id = p.parentId;
  return toFolder(one(await run(browserClient().from('library_folders').update(row).eq('id', id).select(FOLDER_COLS)) as unknown as Row[]));
}
/** Phase 13A: the folder, its sub-folders and every file inside go to the bin together (one batch). */
export async function deleteFolder(id: string): Promise<void> {
  await toTrash('library_folders', [id]);
}

/** Step 1 of an upload: the file row, 'uploading'; the database decides where its object goes. */
export async function createFileRow(f: { folderId: string | null; name: string; mimeType: string; sizeBytes: number }): Promise<LibFile> {
  return toFile(await run(browserClient().from('files')
    .insert({ folder_id: f.folderId, name: f.name.trim(), mime_type: f.mimeType, size_bytes: f.sizeBytes }).select(FILE_COLS).single()) as unknown as Row);
}
/**
 * Step 2: the object, straight from the browser to Supabase Storage (not through Netlify), with
 * progress and cancel. Never overwrites (x-upsert: false). Resolves when stored; rejects with
 * 'aborted' when cancelled, or an AcademicError.
 */
export async function uploadObject(f: LibFile, body: Blob, onProgress: (sent: number, total: number) => void, signal: AbortSignal): Promise<void> {
  const { data } = await browserClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new AcademicError('readOnly');
  const res = await putObject(BUCKET, f.storagePath, f.mimeType, body, token, onProgress, signal);
  if (res === 'aborted') throw new Error('aborted');
  if (res === 'network') throw new AcademicError('network');
  if (res.ok) return;
  if (res.status === 413 || /too large|exceeded the maximum/i.test(res.text)) throw new AcademicError('invalid', res.text);
  if (res.status === 401 || res.status === 403 || /row-level security|Unauthorized/i.test(res.text)) throw new AcademicError('readOnly', res.text);
  throw new AcademicError('uploadFailed', `${res.status} ${res.text}`);
}
/** The text of a small text file (preview), through a signed link. */
export async function fileText(f: Pick<LibFile, 'storagePath' | 'name'>, max = 200000): Promise<string> {
  const body = await getText(await signedLink(f, false));
  if (body === null) throw new AcademicError('network');
  return body.length > max ? `${body.slice(0, max)}\n…` : body;
}
/** Step 3: the database reads the stored size and marks the file ready. */
export async function finalizeFile(id: string): Promise<number> {
  return Number(await run(browserClient().rpc('files_finalize', { p_id: id })));
}
export async function updateFile(id: string, p: { name?: string; folderId?: string | null; tags?: string[]; isFavorite?: boolean }): Promise<LibFile> {
  const row: Row = {};
  if (p.tags !== undefined) row.tags = p.tags.map((x) => x.trim());
  if (p.isFavorite !== undefined) row.is_favorite = p.isFavorite;
  if (p.name !== undefined) row.name = p.name.trim();
  if (p.folderId !== undefined) row.folder_id = p.folderId;
  return toFile(one(await run(browserClient().from('files').update(row).eq('id', id).select(FILE_COLS)) as unknown as Row[]));
}
/**
 * Q-39 (a): deletes for real — the objects first (so nothing stays stored unseen), then the rows.
 * Phase 13A: only for uploads that never finished (no object to keep); what the student deletes goes
 * to the bin (trashFiles) and its object is removed when the bin is emptied.
 */
export async function deleteFiles(list: Array<Pick<LibFile, 'id' | 'storagePath'>>): Promise<void> {
  const db = browserClient();
  for (let i = 0; i < list.length; i += 500) {
    const part = list.slice(i, i + 500);
    const { error } = await db.storage.from(BUCKET).remove(part.map((f) => f.storagePath));
    if (error) throw toAcademicError(error);
    await run(db.from('files').delete().in('id', part.map((f) => f.id)).select('id'));
  }
}
/** Phase 13A: the student's own delete — the files go to the bin for 7 days. */
export async function trashFiles(ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += 500) await toTrash('files', ids.slice(i, i + 500));
}

// ------------------------------------------------------------------ Phase 13A: the bin (Q-134 a)

export type TrashKind = 'semesters' | 'courses' | 'lectures' | 'tasks' | 'exams' | 'calendar_events' | 'quick_notes'
  | 'flashcard_decks' | 'flashcards' | 'practice_questions' | 'files' | 'library_folders';
export interface TrashBatch { id: string; kind: TrashKind; title: string; itemCount: number; rowCount: number; filePaths: string[]; fileBytes: number; deletedAt: string; expiresAt: string }
/** Deletes her rows of one kind; the database keeps a copy for 7 days (with what went along with them). */
async function toTrash(kind: TrashKind, ids: string[]): Promise<string> {
  return String(await run(browserClient().rpc('trash_delete', { p_kind: kind, p_ids: ids })));
}
const toBatch = (r: Row): TrashBatch => ({
  id: String(r.id), kind: String(r.kind) as TrashKind, title: String(r.title ?? ''), itemCount: Number(r.item_count), rowCount: Number(r.row_count),
  filePaths: Array.isArray(r.file_paths) ? (r.file_paths as unknown[]).map(String) : [], fileBytes: Number(r.file_bytes ?? 0),
  deletedAt: String(r.deleted_at), expiresAt: String(r.expires_at),
});
/** Her bin, newest first (expired batches included: the page purges them). */
export async function listTrash(): Promise<TrashBatch[]> {
  const rows = await run(browserClient().from('trash_batches')
    .select('id,kind,title,item_count,row_count,file_paths,file_bytes,deleted_at,expires_at').order('deleted_at', { ascending: false }).limit(500)) as Row[];
  return rows.map(toBatch);
}
/** Puts a batch back; `skipped` = rows that could not return (e.g. a reminder whose time has passed). */
export async function restoreTrash(id: string): Promise<{ restored: number; skipped: number }> {
  const r = await run(browserClient().rpc('trash_restore', { p_batch: id })) as Row;
  return { restored: Number(r?.restored ?? 0), skipped: Number(r?.skipped ?? 0) };
}
/** Deletes a batch for ever: its stored files first (if removing them fails, nothing is purged). */
export async function purgeTrash(b: Pick<TrashBatch, 'id' | 'filePaths'>): Promise<void> {
  const db = browserClient();
  for (let i = 0; i < b.filePaths.length; i += 500) {
    const { error } = await db.storage.from(BUCKET).remove(b.filePaths.slice(i, i + 500));
    if (error) throw toAcademicError(error);
  }
  await run(db.rpc('trash_purge', { p_batch: b.id }));
}

// ------------------------------------------------------------------ 13M-2: her own cover picture

/** A cover picture is made small by the browser first (1200 px wide at most, JPEG) — at most this size. */
export const COVER_MAX_BYTES = 600 * 1024;
/**
 * Her picture becomes a file of her library (so it counts in her storage, and she can see and delete it
 * there), then the course points at it. `name` is the file's name in her library.
 */
export async function uploadCover(courseId: string, blob: Blob, name: string): Promise<Course> {
  if (blob.size > COVER_MAX_BYTES) throw new AcademicError('fileTooBig', 'cover too big');
  const f = await createFileRow({ folderId: null, name, mimeType: 'image/jpeg', sizeBytes: blob.size });
  try {
    await uploadObject(f, blob, () => undefined, new AbortController().signal);
    await finalizeFile(f.id);
  } catch (e) {
    await deleteFiles([f]).catch(() => undefined);
    throw e instanceof AcademicError ? e : toAcademicError(e);
  }
  coverCache.delete(f.id);
  return updateCourse(courseId, { coverFileId: f.id });
}
const coverCache = new Map<string, { url: Promise<string | null>; until: number }>();
/** A link to a cover picture (an hour, kept in memory for 50 minutes); null when it cannot be read. */
export function coverUrl(fileId: string): Promise<string | null> {
  const hit = coverCache.get(fileId);
  if (hit && hit.until > Date.now()) return hit.url;
  const url = (async () => {
    const kept = await keptFile(fileId).catch(() => null);
    if (kept) return URL.createObjectURL(kept);
    const rows = await run(browserClient().from('files').select('storage_path').eq('id', fileId).limit(1)).catch(() => []) as unknown as Row[];
    const path = rows[0]?.storage_path;
    if (!path) return null;
    const { data } = await browserClient().storage.from(BUCKET).createSignedUrl(String(path), 3600);
    return data?.signedUrl ?? null;
  })();
  coverCache.set(fileId, { url, until: Date.now() + 50 * 60 * 1000 });
  return url;
}

/** A short-lived signed link (5 minutes) to view, or to download under the file's own name. */
export async function signedLink(f: Pick<LibFile, 'storagePath' | 'name'> & { id?: string }, download: boolean): Promise<string> {
  // Phase 11B (Q-96 a): a file the student kept on this device opens from the device, with or without a connection.
  if (f.id && !download) {
    const blob = await keptFile(f.id);
    if (blob) return URL.createObjectURL(blob);
  }
  const { data, error } = await browserClient().storage.from(BUCKET).createSignedUrl(f.storagePath, 300, download ? { download: f.name } : undefined);
  if (error || !data?.signedUrl) throw toAcademicError(error ?? new Error('notFound'));
  return data.signedUrl;
}

// ------------------------------------------------------------------ Phase 9A: the text of her files (Q-69 a)

/** What the database keeps about a file's text (the pages themselves are only read by the search). */
export interface FileTextInfo { fileId: string; status: 'ok' | 'empty' | 'failed'; extractor: string; pageCount: number; truncated: boolean; updatedAt: string }
/** One page that matched a content search; `body` is the page text, to show a snippet. */
export interface ContentHit { fileId: string; page: number; body: string; exact: boolean }
const TEXT_COLS = 'file_id,status,extractor,page_count,truncated,updated_at';
const toTextInfo = (r: Row): FileTextInfo => ({
  fileId: String(r.file_id), status: r.status === 'ok' ? 'ok' : r.status === 'empty' ? 'empty' : 'failed', extractor: String(r.extractor),
  pageCount: Number(r.page_count ?? 0), truncated: Boolean(r.truncated), updatedAt: String(r.updated_at),
});

export async function loadFileTexts(): Promise<FileTextInfo[]> {
  return (await loadAll('file_texts', TEXT_COLS, 10100)).map(toTextInfo);
}
/** Stores (or replaces) the text read from a file in the browser. */
export async function saveFileText(fileId: string, r: { status: 'ok' | 'empty' | 'failed'; extractor: string; pages: string[]; pageCount: number; truncated: boolean }): Promise<void> {
  const row = { status: r.status, extractor: r.extractor, pages: r.pages, page_count: r.pageCount, truncated: r.truncated };
  const updated = await run(browserClient().from('file_texts').update(row).eq('file_id', fileId).select('file_id')) as Row[];
  if (updated.length) return;
  await run(browserClient().from('file_texts').insert({ file_id: fileId, ...row }).select('file_id'));
}
/** Pages of her files where every word is found (the database folds Arabic forms the same way). */
export async function searchFileTexts(q: string, limit = 30): Promise<ContentHit[]> {
  const rows = await run(browserClient().rpc('file_text_search', { p_q: q, p_limit: limit })) as unknown as Row[];
  return (rows ?? []).map((r) => ({ fileId: String(r.r_file), page: Number(r.r_page), body: String(r.r_body ?? ''), exact: Boolean(r.r_exact) }));
}
/** The stored file itself (to read its text), with her own session. */
export async function downloadFile(f: Pick<LibFile, 'storagePath'>): Promise<Blob> {
  const { data, error } = await browserClient().storage.from(BUCKET).download(f.storagePath);
  if (error || !data) throw toAcademicError(error ?? new Error('notFound'));
  return data;
}

// ------------------------------------------------------------------ Phase 9B: the AI assistant's foundation (D-07 a, C-7 a)

/** Her assistant state (numbers; the page shows percentages). */
export interface AiStatus {
  enabled: boolean; consented: boolean; canUse: boolean; budgetReached: boolean;
  monthUsed: number; monthCap: number; dayUsed: number; dayCap: number; monthResetsAt: string; dayResetsAt: string;
  /** 13L: on the free plan, a number of uses a month (counted by the database). */
  free?: boolean; freeUsed?: number | null; freeLimit?: number | null;
  /** 14A-2: heavy work allowed (a paid plan with the assistant); small questions of today and their limit. */
  heavy?: boolean; smallUsed?: number; smallLimit?: number;
}
export async function loadAiStatus(): Promise<AiStatus> {
  const r = await run(browserClient().rpc('my_ai_status')) as unknown as Row;
  return {
    enabled: Boolean(r.enabled), consented: Boolean(r.consented), canUse: Boolean(r.can_use), budgetReached: Boolean(r.budget_reached),
    monthUsed: Number(r.month_used_micros ?? 0), monthCap: Number(r.month_cap_micros ?? 0), dayUsed: Number(r.day_used_micros ?? 0), dayCap: Number(r.day_cap_micros ?? 0),
    monthResetsAt: String(r.month_resets_at), dayResetsAt: String(r.day_resets_at),
    free: r.free === true, freeUsed: r.free_used == null ? null : Number(r.free_used), freeLimit: r.free_limit == null ? null : Number(r.free_limit),
    heavy: r.heavy === undefined ? r.free !== true : r.heavy === true, smallUsed: Number(r.small_used ?? 0), smallLimit: Number(r.small_limit ?? 0),
  };
}
export async function setAiConsent(on: boolean): Promise<void> {
  await run(browserClient().rpc('ai_consent_set', { p_on: on }));
}
/** Is the provider key set on the server? (the AI Edge Function answers true / false — never the key). Null = the function could not be reached. */
export async function aiConfigured(): Promise<boolean | null> {
  try {
    const { data, error } = await browserClient().functions.invoke('ai', { body: { op: 'health' } });
    if (error || !data) return null;
    return Boolean((data as { configured?: unknown }).configured);
  } catch { return null; }
}

// ------------------------------------------------------------------ Phase 9C: drafts made by the assistant (Q-70 a, C-7 a)

export type DraftWhat = 'cards' | 'questions' | 'summary';
export type DraftSource = { kind: 'file'; id: string; from: number | null; to: number | null } | { kind: 'lecture'; id: string };
export interface DraftCard { front: string; back: string; page: number | null }
export interface DraftQuestion { kind: QuestionKind; prompt: string; options: string[]; correct: number | null; answer: string; explanation: string; page: number | null }
export type Draft =
  | { what: 'cards'; items: DraftCard[]; title: string; from: number | null; to: number | null }
  | { what: 'questions'; items: DraftQuestion[]; title: string; from: number | null; to: number | null }
  | { what: 'summary'; summary: { title: string; body: string }; title: string; from: number | null; to: number | null };
/** The assistant's refusal or failure, as its code ('ai:month', 'invalid:noText', 'provider', 'unreachable'…). */
export class AiError extends Error { constructor(public code: string, public detail: Record<string, unknown> = {}) { super(code); } }

/** A draft from the AI Edge Function. Nothing is saved: she reviews it, then saves what she keeps. */
export async function generateDraft(what: DraftWhat, source: DraftSource, count: number): Promise<Draft> {
  let res: { data: unknown; error: unknown };
  try { res = await browserClient().functions.invoke('ai', { body: { op: 'generate', what, source, count } }); } catch { throw new AiError('unreachable'); }
  if (res.error) {
    const ctx = (res.error as { context?: { json?: () => Promise<unknown> } }).context;
    let b: Record<string, unknown> = {};
    try { b = (await ctx?.json?.()) as Record<string, unknown> ?? {}; } catch { /* not JSON */ }
    throw new AiError(typeof b.error === 'string' ? b.error : 'unreachable', b);
  }
  const d = (res.data ?? {}) as Record<string, unknown>;
  const src = (d.source ?? {}) as Record<string, unknown>;
  const base = { title: String(src.title ?? ''), from: src.from == null ? null : Number(src.from), to: src.to == null ? null : Number(src.to) };
  if (what === 'summary') {
    const s = (d.summary ?? {}) as { title?: unknown; body?: unknown };
    return { what, summary: { title: String(s.title ?? ''), body: String(s.body ?? '') }, ...base };
  }
  const items = Array.isArray(d.items) ? d.items : [];
  return what === 'cards' ? { what, items: items as DraftCard[], ...base } : { what, items: items as DraftQuestion[], ...base };
}

export interface AiSummary { id: string; fileId: string | null; lectureId: string | null; title: string; body: string; fromPage: number | null; toPage: number | null; createdAt: string }
const SUMMARY_COLS = 'id,file_id,lecture_id,title,body,from_page,to_page,created_at';
const toSummary = (r: Row): AiSummary => ({
  id: String(r.id), fileId: strOrNull(r.file_id), lectureId: strOrNull(r.lecture_id), title: String(r.title), body: String(r.body),
  fromPage: r.from_page == null ? null : Number(r.from_page), toPage: r.to_page == null ? null : Number(r.to_page), createdAt: String(r.created_at),
});
export async function loadSummaries(): Promise<AiSummary[]> {
  return ((await run(browserClient().from('ai_summaries').select(SUMMARY_COLS).order('created_at', { ascending: false }).limit(500))) as unknown as Row[]).map(toSummary);
}
export async function saveSummary(s: Omit<AiSummary, 'id' | 'createdAt'>): Promise<void> {
  await run(browserClient().from('ai_summaries').insert({ file_id: s.fileId, lecture_id: s.lectureId, title: s.title.trim(), body: s.body.trim(), from_page: s.fromPage, to_page: s.toPage }).select('id'));
}
export async function deleteSummary(id: string): Promise<void> {
  one(await run(browserClient().from('ai_summaries').delete().eq('id', id).select('id')) as Row[]);
}

// ------------------------------------------------------------------ Phase 9D: the conversation (Q-71 a, C-7 a)

/** What an answer relied on (only her own records or pages of the file she attached). */
export type ChatSource = { kind: 'course' | 'task' | 'exam' | 'lecture'; id: string; label: string } | { kind: 'page'; id: string; label: string; page: number };
/** A task the assistant SUGGESTS; nothing is added until she presses "Add". */
export interface ChatAction { type: 'task'; title: string; due: string | null; courseId: string | null }
export interface ChatMessage { id: string; role: 'user' | 'assistant'; body: string; fileId: string | null; fromPage: number | null; toPage: number | null; sources: ChatSource[]; actions: ChatAction[]; createdAt: string }
export interface Conversation { id: string; title: string; updatedAt: string }
export interface ChatFile { id: string; from: number | null; to: number | null }

const toSources = (v: unknown): ChatSource[] => (Array.isArray(v) ? v : []).flatMap((x): ChatSource[] => {
  const o = (x ?? {}) as Row;
  if (typeof o.id !== 'string') return [];
  if (o.kind === 'page' && Number.isInteger(o.page)) return [{ kind: 'page', id: o.id, label: String(o.label ?? ''), page: Number(o.page) }];
  return o.kind === 'course' || o.kind === 'task' || o.kind === 'exam' || o.kind === 'lecture' ? [{ kind: o.kind, id: o.id, label: String(o.label ?? '') }] : [];
});
const toActions = (v: unknown): ChatAction[] => (Array.isArray(v) ? v : []).flatMap((x): ChatAction[] => {
  const o = (x ?? {}) as Row;
  if (o.type !== 'task' || typeof o.title !== 'string' || !o.title.trim()) return [];
  return [{ type: 'task', title: o.title, due: typeof o.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.due) ? o.due : null, courseId: typeof o.courseId === 'string' ? o.courseId : null }];
});
const MESSAGE_COLS = 'id,role,body,file_id,from_page,to_page,sources,actions,created_at';
export const toChatMessage = (r: Row): ChatMessage => ({
  id: String(r.id ?? ''), role: r.role === 'assistant' ? 'assistant' : 'user', body: String(r.body ?? ''), fileId: strOrNull(r.file_id),
  fromPage: r.from_page == null ? null : Number(r.from_page), toPage: r.to_page == null ? null : Number(r.to_page),
  sources: toSources(r.sources), actions: toActions(r.actions), createdAt: String(r.created_at ?? new Date().toISOString()),
});
export async function loadConversations(): Promise<Conversation[]> {
  const rows = await run(browserClient().from('ai_conversations').select('id,title,updated_at').order('updated_at', { ascending: false }).limit(200)) as unknown as Row[];
  return rows.map((r) => ({ id: String(r.id), title: String(r.title ?? ''), updatedAt: String(r.updated_at) }));
}
export async function loadMessages(conversationId: string): Promise<ChatMessage[]> {
  const rows = await run(browserClient().from('ai_messages').select(MESSAGE_COLS).eq('conversation_id', conversationId).order('created_at', { ascending: true }).limit(1000)) as unknown as Row[];
  return rows.map(toChatMessage);
}
export async function deleteConversation(id: string): Promise<void> {
  one(await run(browserClient().from('ai_conversations').delete().eq('id', id).select('id')) as Row[]);
}
/**
 * One turn: her message (and, only if she chose one, pages of her file; and the warnings she sees now)
 * to the AI Edge Function. The function answers from her own records and saves both messages in her
 * conversation. Errors are AiError codes, as for drafts.
 */
export async function sendChat(p: { conversationId: string | null; message: string; lang: 'ar' | 'en'; file: ChatFile | null; warnings: string[] }): Promise<{ conversationId: string | null; title: string | null; saved: boolean; user: ChatMessage; answer: ChatMessage }> {
  let res: { data: unknown; error: unknown };
  try {
    res = await browserClient().functions.invoke('ai', { body: { op: 'chat', conversation_id: p.conversationId, message: p.message, lang: p.lang, file: p.file, warnings: p.warnings } });
  } catch { throw new AiError('unreachable'); }
  if (res.error) {
    const ctx = (res.error as { context?: { json?: () => Promise<unknown> } }).context;
    let b: Record<string, unknown> = {};
    try { b = (await ctx?.json?.()) as Record<string, unknown> ?? {}; } catch { /* not JSON */ }
    throw new AiError(typeof b.error === 'string' ? b.error : 'unreachable', b);
  }
  const d = (res.data ?? {}) as Row;
  const rows = Array.isArray(d.messages) ? (d.messages as Row[]).map(toChatMessage) : [];
  const now = new Date().toISOString();
  const user = rows.find((m) => m.role === 'user') ?? { id: `local-u-${now}`, role: 'user' as const, body: p.message, fileId: p.file?.id ?? null, fromPage: p.file?.from ?? null, toPage: p.file?.to ?? null, sources: [], actions: [], createdAt: now };
  const answer = rows.find((m) => m.role === 'assistant') ?? { id: `local-a-${now}`, role: 'assistant' as const, body: String(d.answer ?? ''), fileId: null, fromPage: null, toPage: null, sources: toSources(d.sources), actions: toActions(d.actions), createdAt: now };
  return { conversationId: typeof d.conversation_id === 'string' ? d.conversation_id : null, title: typeof d.title === 'string' ? d.title : null, saved: Boolean(d.saved), user, answer };
}

/**
 * 13N-A — one turn, the answer coming AS IT IS WRITTEN (onDelta gets each piece). The function answers
 * NDJSON lines ({t:'delta',x} … {t:'done',…}); a refusal before the call (a limit, consent, her file)
 * still comes as one JSON error with its status, and a plain JSON answer (an older function) is read as
 * sendChat reads it. `signal` stops it (what was written so far stays on her screen, not saved).
 */
export async function streamChat(
  p: { conversationId: string | null; message: string; lang: 'ar' | 'en'; file: ChatFile | null; warnings: string[]; light?: boolean; level?: 'simple' | 'normal' | 'advanced'; bilingual?: boolean; notes?: string[] },
  onDelta: (piece: string) => void, signal?: AbortSignal,
): Promise<{ conversationId: string | null; title: string | null; saved: boolean; truncated: boolean; coins: boolean; user: ChatMessage; answer: ChatMessage }> {
  let token = '';
  try { token = (await browserClient().auth.getSession()).data.session?.access_token ?? ''; } catch { /* unreachable below */ }
  const res = await postFunction('ai', { op: 'chat', stream: true, conversation_id: p.conversationId, message: p.message, lang: p.lang, file: p.file, warnings: p.warnings, light: p.light === true, level: p.level ?? 'normal', bilingual: p.bilingual === true, notes: p.notes?.length ? p.notes : undefined }, token, signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  let d: Row | null = null;
  if (/ndjson/.test(res.headers.get('content-type') ?? '') && res.body) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let rest = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const parts = (rest + dec.decode(value, { stream: true })).split('\n');
        rest = parts.pop() ?? '';
        for (const line of parts) {
          if (!line.trim()) continue;
          let o: Row;
          try { o = JSON.parse(line) as Row; } catch { continue; }
          if (o.t === 'delta' && typeof o.x === 'string') onDelta(o.x);
          else if (o.t === 'done') d = o;
          else if (o.t === 'error') throw new AiError(typeof o.error === 'string' ? o.error : 'provider');
        }
      }
    } catch (e) {
      if (e instanceof AiError) throw e;
      throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
    }
    if (!d) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  } else {
    let b: Row = {};
    try { b = await res.json() as Row; } catch { /* not JSON */ }
    if (!res.ok) throw new AiError(typeof b.error === 'string' ? b.error : 'unreachable', b);
    d = b;
  }
  const rows = Array.isArray(d.messages) ? (d.messages as Row[]).map(toChatMessage) : [];
  const now = new Date().toISOString();
  const user = rows.find((m) => m.role === 'user') ?? { id: `local-u-${now}`, role: 'user' as const, body: p.message, fileId: p.file?.id ?? null, fromPage: p.file?.from ?? null, toPage: p.file?.to ?? null, sources: [], actions: [], createdAt: now };
  const answer = rows.find((m) => m.role === 'assistant') ?? { id: `local-a-${now}`, role: 'assistant' as const, body: String(d.answer ?? ''), fileId: null, fromPage: null, toPage: null, sources: toSources(d.sources), actions: toActions(d.actions), createdAt: now };
  return { conversationId: typeof d.conversation_id === 'string' ? d.conversation_id : null, title: typeof d.title === 'string' ? d.title : null, saved: Boolean(d.saved), truncated: d.truncated === true, coins: d.coins === true, user, answer };
}

// ------------------------------------------------------------------ 14C: the study guide

/** A study guide of hers (P-17: her own content), in a course and/or a lecture. */
export interface StudyGuide { id: string; courseId: string | null; lectureId: string | null; title: string; body: string; sources: Array<{ kind: string; id?: string; name: string; from?: number; to?: number }>; model: string | null; createdAt: string; updatedAt: string }
const GUIDE_COLS = 'id,course_id,lecture_id,title,body,sources,model,created_at,updated_at';
const toGuide = (r: Row): StudyGuide => ({
  id: String(r.id), courseId: strOrNull(r.course_id), lectureId: strOrNull(r.lecture_id), title: String(r.title ?? ''), body: String(r.body ?? ''),
  sources: Array.isArray(r.sources) ? (r.sources as Row[]).map((x) => ({ kind: String(x.kind ?? ''), id: typeof x.id === 'string' ? x.id : undefined, name: String(x.name ?? ''), from: x.from == null ? undefined : Number(x.from), to: x.to == null ? undefined : Number(x.to) })) : [],
  model: strOrNull(r.model), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});
export async function loadGuides(where: { courseId?: string; lectureId?: string }): Promise<StudyGuide[]> {
  let q = browserClient().from('study_guides').select(GUIDE_COLS).order('updated_at', { ascending: false }).limit(200);
  if (where.lectureId) q = q.eq('lecture_id', where.lectureId); else if (where.courseId) q = q.eq('course_id', where.courseId);
  return ((await run(q)) as unknown as Row[]).map(toGuide);
}
export async function saveGuide(g: { courseId: string | null; lectureId: string | null; title: string; body: string; sources: StudyGuide['sources']; model: string | null }): Promise<StudyGuide> {
  return toGuide(await run(browserClient().from('study_guides').insert({ course_id: g.courseId, lecture_id: g.lectureId, title: g.title.trim().slice(0, 200), body: g.body.slice(0, 60000), sources: g.sources, model: g.model }).select(GUIDE_COLS).single()) as unknown as Row);
}
export async function updateGuide(id: string, patch: { title?: string; body?: string; sources?: StudyGuide['sources']; model?: string | null }): Promise<void> {
  one(await run(browserClient().from('study_guides').update({ ...patch, ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, 200) } : {}), ...(patch.body !== undefined ? { body: patch.body.slice(0, 60000) } : {}) }).eq('id', id).select('id')) as Row[]);
}
export async function deleteGuide(id: string): Promise<void> {
  one(await run(browserClient().from('study_guides').delete().eq('id', id).select('id')) as Row[]);
}

/** Reads an NDJSON answer of the AI function: each piece to onDelta; the done line returned; an error line thrown as AiError. */
async function readStream(res: Response, onDelta: (piece: string) => void, signal?: AbortSignal): Promise<Row> {
  if (!/ndjson/.test(res.headers.get('content-type') ?? '') || !res.body) {
    let b: Row = {};
    try { b = await res.json() as Row; } catch { /* not JSON */ }
    if (!res.ok) throw new AiError(typeof b.error === 'string' ? b.error : 'unreachable', b);
    return b;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let rest = '';
  let d: Row | null = null;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const parts = (rest + dec.decode(value, { stream: true })).split('\n');
      rest = parts.pop() ?? '';
      for (const line of parts) {
        if (!line.trim()) continue;
        let o: Row;
        try { o = JSON.parse(line) as Row; } catch { continue; }
        if (o.t === 'delta' && typeof o.x === 'string') onDelta(o.x);
        else if (o.t === 'done') d = o;
        else if (o.t === 'error') throw new AiError(typeof o.error === 'string' ? o.error : 'provider');
      }
    }
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  }
  if (!d) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  return d;
}

/** 14C: a guide built by the assistant (Sonnet, coins of a summary), as it is written. Nothing is saved until saveGuide. */
export async function streamGuide(p: { title: string; lang: 'ar' | 'en'; outLang?: 'ar' | 'en' | 'same'; note?: string; lectureId: string | null; files: Array<{ id: string; from: number | null; to: number | null }> },
  onDelta: (piece: string) => void, signal?: AbortSignal): Promise<{ title: string; body: string; sources: StudyGuide['sources']; truncated: boolean; model: string | null }> {
  let token = '';
  try { token = (await browserClient().auth.getSession()).data.session?.access_token ?? ''; } catch { /* unreachable below */ }
  const res = await postFunction('ai', { op: 'guide', title: p.title, lang: p.lang, out_lang: p.outLang, note: p.note?.trim() || undefined, lecture_id: p.lectureId, files: p.files }, token, signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  const d = await readStream(res, onDelta, signal);
  return { title: String(d.title ?? p.title), body: String(d.body ?? ''), sources: toGuide({ sources: d.sources } as Row).sources, truncated: d.truncated === true, model: d.model == null ? null : String(d.model) };
}

// ------------------------------------------------------------------ 14D: the mock exam

export type ExamQKind = 'mcq' | 'true_false' | 'short' | 'essay' | 'problem';
export type Difficulty = 'easy' | 'medium' | 'hard';
export interface ExamQ { kind: ExamQKind; prompt: string; options: string[]; correct: number | null; answer: string; explanation: string; topic: string; points: number; page: number | null }
/** Her answer to one question: the option (mcq/true_false) or what she wrote. */
export interface ExamAnswer { chosen: number | null; response: string }
/** A written answer's mark (P-4 a: an estimate by the assistant) or her own for an objective one. */
export interface ExamMark { score: number; verdict: 'correct' | 'partial' | 'wrong'; feedback: string }
export interface MockExam {
  id: string; courseId: string | null; title: string; difficulty: Difficulty; durationMinutes: number | null; questions: ExamQ[];
  answers: Record<string, ExamAnswer>; marks: { items?: Record<string, ExamMark>; advice?: string }; sources: StudyGuide['sources'];
  score: number | null; maxScore: number | null; model: string | null; startedAt: string | null; finishedAt: string | null; createdAt: string;
}
const MOCK_COLS = 'id,course_id,title,difficulty,duration_minutes,questions,answers,marks,sources,score,max_score,model,started_at,finished_at,created_at';
const KINDS: ExamQKind[] = ['mcq', 'true_false', 'short', 'essay', 'problem'];
export const toExamQ = (r: Row): ExamQ => ({
  kind: KINDS.includes(r.kind as ExamQKind) ? r.kind as ExamQKind : 'short', prompt: String(r.prompt ?? ''), options: Array.isArray(r.options) ? (r.options as unknown[]).map(String) : [],
  correct: r.correct == null ? null : Number(r.correct), answer: String(r.answer ?? ''), explanation: String(r.explanation ?? ''), topic: String(r.topic ?? ''),
  points: Number.isFinite(Number(r.points)) && Number(r.points) > 0 ? Number(r.points) : 1, page: r.page == null ? null : Number(r.page),
});
const toMockExam = (r: Row): MockExam => ({
  id: String(r.id), courseId: strOrNull(r.course_id), title: String(r.title ?? ''), difficulty: r.difficulty === 'easy' || r.difficulty === 'hard' ? r.difficulty : 'medium',
  durationMinutes: r.duration_minutes == null ? null : Number(r.duration_minutes), questions: Array.isArray(r.questions) ? (r.questions as Row[]).map(toExamQ) : [],
  answers: (r.answers && typeof r.answers === 'object' ? r.answers : {}) as MockExam['answers'], marks: (r.marks && typeof r.marks === 'object' ? r.marks : {}) as MockExam['marks'],
  sources: toGuide({ sources: r.sources } as Row).sources, score: r.score == null ? null : Number(r.score), maxScore: r.max_score == null ? null : Number(r.max_score),
  model: strOrNull(r.model), startedAt: strOrNull(r.started_at), finishedAt: strOrNull(r.finished_at), createdAt: String(r.created_at),
});
export async function loadMockExams(courseId?: string): Promise<MockExam[]> {
  let q = browserClient().from('mock_exams').select(MOCK_COLS).order('created_at', { ascending: false }).limit(100);
  if (courseId) q = q.eq('course_id', courseId);
  return ((await run(q)) as unknown as Row[]).map(toMockExam);
}
export async function saveMockExam(e: { courseId: string | null; title: string; difficulty: Difficulty; durationMinutes: number | null; questions: ExamQ[]; sources: StudyGuide['sources']; model: string | null }): Promise<MockExam> {
  return toMockExam(await run(browserClient().from('mock_exams').insert({ course_id: e.courseId, title: e.title.trim().slice(0, 200), difficulty: e.difficulty, duration_minutes: e.durationMinutes, questions: e.questions, sources: e.sources, model: e.model }).select(MOCK_COLS).single()) as unknown as Row);
}
export async function updateMockExam(id: string, p: { answers?: MockExam['answers']; marks?: MockExam['marks']; score?: number | null; maxScore?: number | null; startedAt?: string | null; finishedAt?: string | null }): Promise<void> {
  const patch: Row = {};
  if (p.answers !== undefined) patch.answers = p.answers;
  if (p.marks !== undefined) patch.marks = p.marks;
  if (p.score !== undefined) patch.score = p.score;
  if (p.maxScore !== undefined) patch.max_score = p.maxScore;
  if (p.startedAt !== undefined) patch.started_at = p.startedAt;
  if (p.finishedAt !== undefined) patch.finished_at = p.finishedAt;
  one(await run(browserClient().from('mock_exams').update(patch).eq('id', id).select('id')) as Row[]);
}
export async function deleteMockExam(id: string): Promise<void> {
  one(await run(browserClient().from('mock_exams').delete().eq('id', id).select('id')) as Row[]);
}
const aiToken = async (): Promise<string> => { try { return (await browserClient().auth.getSession()).data.session?.access_token ?? ''; } catch { return ''; } };
/** 14D: an exam written by the assistant (Sonnet, coins of cards/questions); onCount gets the number of questions written so far. Nothing saved until saveMockExam. */
export async function streamExam(p: { title: string; lang: 'ar' | 'en'; outLang?: 'ar' | 'en' | 'same'; note?: string; difficulty: Difficulty; count: number; kinds: ExamQKind[]; lectureIds: string[]; files: Array<{ id: string; from: number | null; to: number | null }> },
  onCount: (n: number) => void, signal?: AbortSignal): Promise<{ questions: ExamQ[]; sources: StudyGuide['sources']; truncated: boolean; model: string | null }> {
  const res = await postFunction('ai', { op: 'exam', title: p.title, lang: p.lang, out_lang: p.outLang, note: p.note?.trim() || undefined, difficulty: p.difficulty, count: p.count, kinds: p.kinds, lecture_ids: p.lectureIds, files: p.files }, await aiToken(), signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  let written = '';
  const d = await readStream(res, (x) => { written += x; onCount((written.match(/"prompt"\s*:/g) ?? []).length); }, signal);
  const questions = Array.isArray(d.questions) ? (d.questions as Row[]).map(toExamQ) : [];
  if (!questions.length) throw new AiError('provider_format');
  return { questions, sources: toGuide({ sources: d.sources } as Row).sources, truncated: d.truncated === true, model: d.model == null ? null : String(d.model) };
}
/** 14D (P-4 a): her written answers marked by the assistant (an estimate) + advice. */
export async function gradeAnswers(p: { lang: 'ar' | 'en'; items: Array<{ kind: 'short' | 'essay' | 'problem'; prompt: string; answer: string; points: number; response: string }>; topics: Array<{ topic: string; right: number; total: number }> }, signal?: AbortSignal):
  Promise<{ marks: Array<{ n: number } & ExamMark>; advice: string }> {
  const res = await postFunction('ai', { op: 'grade', lang: p.lang, items: p.items, topics: p.topics }, await aiToken(), signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  let b: Row = {};
  try { b = await res.json() as Row; } catch { /* not JSON */ }
  if (!res.ok) throw new AiError(typeof b.error === 'string' ? b.error : 'unreachable', b);
  const marks = Array.isArray(b.marks) ? (b.marks as Row[]).map((m) => ({ n: Number(m.n), score: Number(m.score), verdict: (m.verdict === 'correct' || m.verdict === 'partial' ? m.verdict : 'wrong') as ExamMark['verdict'], feedback: String(m.feedback ?? '') })) : [];
  return { marks, advice: String(b.advice ?? '') };
}

// ------------------------------------------------------------------ 14E / 14F: from the camera, the syllabus

export type PhotoMode = 'question' | 'board' | 'timetable' | 'syllabus';
export type PhotoSource = { image: { type: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string } } | { file: { id: string; from: number | null; to: number | null } };
export interface ReadSession { course: string; code: string; weekday: number; start: string; end: string; room: string; instructor: string; kind: 'lecture' | 'lab' | 'tutorial' }
export interface ReadSyllabus {
  course: { name: string; code: string; instructor: string; credits: number | null };
  grading: Array<{ name: string; weight: number }>;
  exams: Array<{ title: string; kind: 'quiz' | 'midterm' | 'final' | 'practical' | 'other'; date: string | null; time: string | null; weight: number | null }>;
  deadlines: Array<{ title: string; due: string | null; weight: number | null }>;
  topics: string[]; unclear: string;
}
/** 14E: a question explained step by step, or a board turned into notes — written as it comes (Sonnet, coins of a chat). */
export async function streamPhoto(p: { mode: 'question' | 'board'; lang: 'ar' | 'en'; note: string } & PhotoSource, onDelta: (piece: string) => void, signal?: AbortSignal): Promise<{ body: string; truncated: boolean }> {
  const res = await postFunction('ai', { op: 'photo', ...p }, await aiToken(), signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  const d = await readStream(res, onDelta, signal);
  return { body: String(d.body ?? ''), truncated: d.truncated === true };
}
/** 14E / 14F: a timetable or a syllabus read into a preview (nothing added: she approves each item, P-6 a). */
export async function readPhoto(p: { mode: 'timetable'; lang: 'ar' | 'en'; note: string } & PhotoSource, signal?: AbortSignal): Promise<{ entries: ReadSession[]; unclear: string }>;
export async function readPhoto(p: { mode: 'syllabus'; lang: 'ar' | 'en'; note: string } & PhotoSource, signal?: AbortSignal): Promise<ReadSyllabus>;
export async function readPhoto(p: { mode: 'timetable' | 'syllabus'; lang: 'ar' | 'en'; note: string } & PhotoSource, signal?: AbortSignal): Promise<{ entries: ReadSession[]; unclear: string } | ReadSyllabus> {
  const res = await postFunction('ai', { op: 'photo', ...p }, await aiToken(), signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  let b: Row = {};
  try { b = await res.json() as Row; } catch { /* not JSON */ }
  if (!res.ok) throw new AiError(typeof b.error === 'string' ? b.error : 'unreachable', b);
  if (p.mode === 'timetable') return { entries: Array.isArray(b.entries) ? b.entries as ReadSession[] : [], unclear: String(b.unclear ?? '') };
  return b.syllabus as ReadSyllabus;
}

// ------------------------------------------------------------------ 14I: the smart weekly plan

/** 14I: her week arranged by the assistant (Sonnet, coins of a generate) — a preview; she accepts each item (P-6 a). */
export async function aiPlan(p: AiPlanBody & { lang: 'ar' | 'en' }, signal?: AbortSignal): Promise<{ items: AiPlanItem[]; advice: string }> {
  const res = await postFunction('ai', { op: 'plan', ...p }, await aiToken(), signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  let b: Row = {};
  try { b = await res.json() as Row; } catch { /* not JSON */ }
  if (!res.ok) throw new AiError(typeof b.error === 'string' ? b.error : 'unreachable', b);
  const items = Array.isArray(b.items) ? (b.items as Row[]).map((r) => ({ ref: String(r.ref), day: String(r.day), minutes: Number(r.minutes), title: String(r.title ?? ''), why: String(r.why ?? '') })) : [];
  return { items, advice: String(b.advice ?? '') };
}

// ------------------------------------------------------------------ Batch 3: mind maps, the notebook, my links, ratings (migration batch3_14h)

/** 14H: a mind map of hers (P-17). tree: a label and its branches (≤ 3 levels below the root). */
export interface MindNode { label: string; children: MindNode[] }
export interface MindMap { id: string; courseId: string | null; lectureId: string | null; title: string; tree: MindNode; sources: StudyGuide['sources']; model: string | null; createdAt: string; updatedAt: string }
const MAP_COLS = 'id,course_id,lecture_id,title,tree,sources,model,created_at,updated_at';
const toNode = (v: unknown, depth = 0): MindNode => {
  const o = (v ?? {}) as Row;
  return { label: String(o.label ?? '').slice(0, 80), children: depth >= 3 || !Array.isArray(o.children) ? [] : (o.children as unknown[]).slice(0, 12).map((c) => toNode(c, depth + 1)) };
};
const toMap = (r: Row): MindMap => ({
  id: String(r.id), courseId: strOrNull(r.course_id), lectureId: strOrNull(r.lecture_id), title: String(r.title ?? ''), tree: toNode(r.tree),
  sources: toGuide({ sources: r.sources } as Row).sources, model: strOrNull(r.model), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});
export async function loadMindMaps(where: { courseId?: string; lectureId?: string }): Promise<MindMap[]> {
  let q = browserClient().from('mind_maps').select(MAP_COLS).order('updated_at', { ascending: false }).limit(200);
  if (where.lectureId) q = q.eq('lecture_id', where.lectureId); else if (where.courseId) q = q.eq('course_id', where.courseId);
  return ((await run(q)) as unknown as Row[]).map(toMap);
}
export async function saveMindMap(m: { courseId: string | null; lectureId: string | null; title: string; tree: MindNode; sources: StudyGuide['sources']; model: string | null }): Promise<MindMap> {
  return toMap(await run(browserClient().from('mind_maps').insert({ course_id: m.courseId, lecture_id: m.lectureId, title: m.title.trim().slice(0, 200), tree: m.tree, sources: m.sources, model: m.model }).select(MAP_COLS).single()) as unknown as Row);
}
export async function updateMindMap(id: string, patch: { title?: string; tree?: MindNode }): Promise<void> {
  one(await run(browserClient().from('mind_maps').update({ ...patch, ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, 200) } : {}) }).eq('id', id).select('id')) as Row[]);
}
export async function deleteMindMap(id: string): Promise<void> {
  one(await run(browserClient().from('mind_maps').delete().eq('id', id).select('id')) as Row[]);
}
/** 14H: a mind map drawn by the assistant (Sonnet, coins of a generate) from a lecture's notes and/or up to 3 files. Nothing saved until saveMindMap. */
export async function makeMindMap(p: { title: string; lang: 'ar' | 'en'; outLang?: 'ar' | 'en' | 'same'; note?: string; lectureId: string | null; files: Array<{ id: string; from: number | null; to: number | null }> }, signal?: AbortSignal): Promise<{ tree: MindNode; sources: StudyGuide['sources']; model: string | null }> {
  const res = await postFunction('ai', { op: 'mindmap', title: p.title, lang: p.lang, out_lang: p.outLang, note: p.note?.trim() || undefined, lecture_id: p.lectureId, files: p.files }, await aiToken(), signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  let b: Row = {};
  try { b = await res.json() as Row; } catch { /* not JSON */ }
  if (!res.ok) throw new AiError(typeof b.error === 'string' ? b.error : 'unreachable', b);
  return { tree: toNode(b.tree), sources: toGuide({ sources: b.sources } as Row).sources, model: b.model == null ? null : String(b.model) };
}

/** Batch 3 (B3-4 a, B3-6 a): a page of her notebook; pictures are her own files, written in the body as ![name](file:<id>). */
export interface NotebookPage { id: string; courseId: string | null; lectureId: string | null; title: string; body: string; pinned: boolean; createdAt: string; updatedAt: string }
export const PAGE_BODY_MAX = 100000;
const PAGE_COLS = 'id,course_id,lecture_id,title,body,pinned,created_at,updated_at';
const toPage = (r: Row): NotebookPage => ({ id: String(r.id), courseId: strOrNull(r.course_id), lectureId: strOrNull(r.lecture_id), title: String(r.title ?? ''), body: String(r.body ?? ''), pinned: r.pinned === true, createdAt: String(r.created_at), updatedAt: String(r.updated_at) });
/** Her notebook; with the offline mode on, the last copy is kept on the device and read when there is no connection; pages written offline wait in the outbox. */
const pageVersions = new Map<string, string>();
export async function loadNotebook(): Promise<{ pages: NotebookPage[]; offline: boolean }> {
  const online = async () => seen(pageVersions, (await loadAll('notebook_pages', PAGE_COLS, 3100)).map(toPage));
  if (!offlineOn()) return { pages: await online(), offline: false };
  try {
    const pages = await online();
    await reachedServer();
    await keep('notebook', pages);
    return { pages: overlayPages(pages, outbox()), offline: false };
  } catch (e) {
    if (toAcademicError(e).code !== 'network') throw e;
    const copy = await kept<NotebookPage[]>('notebook');
    if (!copy) throw e;
    return { pages: overlayPages(copy.data, outbox()), offline: true };
  }
}
const pageRow = (p: PageFields): Row => {
  const r: Row = {};
  if (p.courseId !== undefined) r.course_id = p.courseId;
  if (p.lectureId !== undefined) r.lecture_id = p.lectureId;
  if (p.title !== undefined) r.title = p.title.trim().slice(0, 200);
  if (p.body !== undefined) r.body = p.body.slice(0, PAGE_BODY_MAX);
  if (p.pinned !== undefined) r.pinned = p.pinned;
  return r;
};
export async function sendPageCreate(p: PageFields): Promise<NotebookPage> {
  return toPage(await run(browserClient().from('notebook_pages').insert(pageRow(p)).select(PAGE_COLS).single()) as unknown as Row);
}
/** Like sendNoteUpdate: only over the version the student saw (Q-97 a). */
export async function sendPageUpdate(id: string, p: PageFields, base: string | null): Promise<SendResult<NotebookPage>> {
  let q = browserClient().from('notebook_pages').update(pageRow(p)).eq('id', id);
  if (base !== null) q = q.eq('updated_at', base);
  const rows = await run(q.select(PAGE_COLS)) as unknown as Row[];
  if (rows.length) return { done: toPage(rows[0]) };
  const cur = await run(browserClient().from('notebook_pages').select(PAGE_COLS).eq('id', id)) as unknown as Row[];
  return cur.length ? { conflict: toPage(cur[0]) } : { gone: true };
}
export async function createPage(p: { courseId: string | null; lectureId: string | null; title: string; body?: string }): Promise<NotebookPage> {
  const input: PageFields = { courseId: p.courseId, lectureId: p.lectureId, title: p.title.trim().slice(0, 200), body: (p.body ?? '').slice(0, PAGE_BODY_MAX) };
  try {
    const made = await sendPageCreate(input);
    pageVersions.set(made.id, made.updatedAt);
    return made;
  } catch (e) {
    if (!mayWait(e)) throw e;
    const tempId = newTempId();
    const at = nowIso();
    await queue({ kind: 'page.create', tempId, input, at });
    return { id: tempId, courseId: p.courseId, lectureId: p.lectureId, title: input.title ?? '', body: input.body ?? '', pinned: false, createdAt: at, updatedAt: at };
  }
}
export async function updatePage(id: string, patch: Partial<Pick<NotebookPage, 'courseId' | 'lectureId' | 'title' | 'body' | 'pinned'>>): Promise<void> {
  const p: PageFields = { ...patch };
  const wait = () => queue({ kind: 'page.update', id, patch: p, base: pageVersions.get(id) ?? '', at: nowIso() });
  if (offlineOn() && (isTemp(id) || outbox().some((o) => !o.problem && o.kind === 'page.update' && o.id === id))) return wait();
  try {
    const r = await sendPageUpdate(id, p, null);
    if ('done' in r) pageVersions.set(id, r.done.updatedAt); else throw new AcademicError('notFound');
  } catch (e) {
    if (!mayWait(e)) throw e;
    await wait();
  }
}
export async function deletePage(id: string): Promise<void> {
  if (isTemp(id)) { if (!(await dropTemp(id))) throw new AcademicError('notFound'); return; }
  one(await run(browserClient().from('notebook_pages').delete().eq('id', id).select('id')) as Row[]);
}

/** 14J: her university links (general when courseId is null). */
export const LINK_KINDS = ['portal', 'email', 'lms', 'drive', 'meet', 'teacher', 'other'] as const;
export type UniLinkKind = (typeof LINK_KINDS)[number];
export interface UniLink { id: string; courseId: string | null; title: string; url: string; kind: UniLinkKind; position: number }
const ULINK_COLS = 'id,course_id,title,url,kind,position';
const toULink = (r: Row): UniLink => ({ id: String(r.id), courseId: strOrNull(r.course_id), title: String(r.title ?? ''), url: String(r.url ?? ''), kind: (LINK_KINDS as readonly string[]).includes(String(r.kind)) ? r.kind as UniLinkKind : 'other', position: Number(r.position ?? 0) });
export async function loadUniLinks(): Promise<UniLink[]> {
  return (await loadAll('uni_links', ULINK_COLS, 250)).map(toULink).sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
}
export async function saveUniLink(id: string | null, l: Omit<UniLink, 'id'>): Promise<UniLink> {
  const row = { course_id: l.courseId, title: l.title.trim().slice(0, 80), url: l.url.trim(), kind: l.kind, position: Math.max(0, Math.min(999, Math.round(l.position))) };
  if (id) return toULink(one(await run(browserClient().from('uni_links').update(row).eq('id', id).select(ULINK_COLS)) as Row[]));
  return toULink(await run(browserClient().from('uni_links').insert(row).select(ULINK_COLS).single()) as unknown as Row);
}
export async function deleteUniLink(id: string): Promise<void> {
  one(await run(browserClient().from('uni_links').delete().eq('id', id).select('id')) as Row[]);
}

/** 14K: her 👍/👎 on an answer (only the feature, the id of what she rated, the vote and an optional reason — never the content). */
export type AiFeature = 'chat' | 'guide' | 'exam' | 'grade' | 'photo' | 'plan' | 'mindmap' | 'summary' | 'cards' | 'questions';
export type AiReason = 'wrong' | 'unclear' | 'long' | 'short' | 'other';
export interface AiRating { rating: 1 | -1; reason: AiReason | null }
export async function loadRatings(feature: AiFeature, targets: string[]): Promise<Map<string, AiRating>> {
  const ids = targets.filter((x) => /^[A-Za-z0-9:_-]{1,80}$/.test(x)).slice(0, 200);
  if (!ids.length) return new Map();
  const rows = await run(browserClient().from('ai_feedback').select('target,rating,reason').eq('feature', feature).in('target', ids)) as unknown as Row[];
  return new Map(rows.map((r) => [String(r.target), { rating: Number(r.rating) === 1 ? 1 : -1, reason: (r.reason as AiReason | null) ?? null }]));
}
export async function rateAi(feature: AiFeature, target: string, r: AiRating): Promise<void> {
  const reason = r.rating === -1 ? r.reason : null;
  // a second vote on the same answer changes the first (one rating per answer); the target and feature never change
  let ins: { error: PostgrestError | null };
  try { ins = await browserClient().from('ai_feedback').insert({ feature, target, rating: r.rating, reason }).select('target'); } catch (e) { throw toAcademicError(e); }
  if (!ins.error) return;
  if (ins.error.code !== '23505') throw toAcademicError(ins.error);
  one(await run(browserClient().from('ai_feedback').update({ rating: r.rating, reason }).eq('feature', feature).eq('target', target).select('target')) as Row[]);
}

// ------------------------------------------------------------------ 14G: a lecture recording → text → notes

export type SttProvider = 'openai' | 'elevenlabs';
/** The same safe prices as the Edge Function (supabase/functions/ai/core.ts STT), µ$ per minute — for the estimate shown before. */
export const STT_MICROS_PER_MINUTE: Record<SttProvider, number> = { openai: 6000, elevenlabs: 6667 };
export interface SttSettings { providers: SttProvider[]; maxMinutes: number; ceiling: number; coinMicros: number }
export async function loadSttSettings(): Promise<SttSettings> {
  const r = await run(browserClient().rpc('my_stt_settings')) as unknown as Row | null;
  const providers = Array.isArray(r?.providers) ? (r?.providers as string[]).filter((x): x is SttProvider => x === 'openai' || x === 'elevenlabs') : [];
  return { providers: providers.length ? providers : ['elevenlabs'], maxMinutes: Number(r?.max_minutes ?? 120), ceiling: Number(r?.ceiling ?? 2500), coinMicros: Number(r?.coin_micros ?? 500) };
}
/** Her own transcript of a recording (P-17). */
export interface Transcript { id: string; courseId: string | null; lectureId: string | null; fileId: string | null; title: string; body: string; provider: SttProvider; model: string; seconds: number; language: string | null; createdAt: string }
const TR_COLS = 'id,course_id,lecture_id,file_id,title,body,provider,model,duration_seconds,language,created_at';
const toTranscript = (r: Row): Transcript => ({
  id: String(r.id), courseId: strOrNull(r.course_id), lectureId: strOrNull(r.lecture_id), fileId: strOrNull(r.file_id), title: String(r.title ?? ''), body: String(r.body ?? ''),
  provider: r.provider === 'openai' ? 'openai' : 'elevenlabs', model: String(r.model ?? ''), seconds: Number(r.duration_seconds ?? 0), language: strOrNull(r.language), createdAt: String(r.created_at ?? ''),
});
export async function loadTranscripts(lectureId: string): Promise<Transcript[]> {
  return ((await run(browserClient().from('lecture_transcripts').select(TR_COLS).eq('lecture_id', lectureId).order('created_at', { ascending: false }).limit(50))) as unknown as Row[]).map(toTranscript);
}
export async function deleteTranscript(id: string): Promise<void> {
  one(await run(browserClient().from('lecture_transcripts').delete().eq('id', id).select('id')) as Row[]);
}
/** 14G: one recording to text (the owner's engine; coins of «audio» at the real minutes). The text is saved in her account by the server. */
export async function transcribeFile(p: { fileId: string; lectureId: string | null; title: string; seconds: number; provider: SttProvider | null }, signal?: AbortSignal): Promise<{ transcript: Transcript | null; text: string; provider: SttProvider; seconds: number }> {
  const res = await postFunction('ai', { op: 'transcribe', file_id: p.fileId, lecture_id: p.lectureId, title: p.title, seconds: Math.max(1, Math.round(p.seconds)), provider: p.provider ?? undefined }, await aiToken(), signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  let b: Row = {};
  try { b = await res.json() as Row; } catch { /* not JSON */ }
  if (!res.ok) throw new AiError(typeof b.error === 'string' ? b.error : 'unreachable', b);
  const tr = b.transcript ? toTranscript(b.transcript as Row) : null;
  return { transcript: tr, text: tr?.body ?? String(b.text ?? ''), provider: b.provider === 'openai' ? 'openai' : 'elevenlabs', seconds: Number(b.seconds ?? p.seconds) };
}
/** 14G: the transcript turned into organised notes, written as it comes (Sonnet, coins of a summary). */
export async function streamAudioNotes(p: { transcriptId: string; title: string; lang: 'ar' | 'en'; outLang?: 'ar' | 'en' | 'same'; note?: string }, onDelta: (piece: string) => void, signal?: AbortSignal): Promise<{ body: string; truncated: boolean }> {
  const res = await postFunction('ai', { op: 'audio_notes', transcript_id: p.transcriptId, title: p.title, lang: p.lang, out_lang: p.outLang, note: p.note?.trim() || undefined }, await aiToken(), signal);
  if (!res) throw new AiError(signal?.aborted ? 'stopped' : 'unreachable');
  const d = await readStream(res, onDelta, signal);
  return { body: String(d.body ?? ''), truncated: d.truncated === true };
}

// ------------------------------------------------------------------ Phase 6C: the public library

const PUBLIC_COLS = 'id,title,description,university,specialization,course_name,course_code,tags,author,file_name,mime_type,size_bytes,storage_path,status,created_at,updated_at,published_at';
const SAVE_COLS = 'id,item_id,title,created_at';
const PUBLIC_BUCKET = 'public-library';
export const toPublicItem = (r: Row): PublicItem => ({
  id: String(r.id), title: String(r.title), description: String(r.description ?? ''),
  university: String(r.university ?? ''), specialization: String(r.specialization ?? ''), courseName: String(r.course_name ?? ''), courseCode: String(r.course_code ?? ''),
  tags: Array.isArray(r.tags) ? (r.tags as unknown[]).map(String) : [], author: String(r.author ?? ''),
  fileName: String(r.file_name), mimeType: String(r.mime_type), sizeBytes: Number(r.size_bytes), storagePath: String(r.storage_path),
  status: r.status === 'published' ? 'published' : r.status === 'draft' ? 'draft' : 'uploading',
  createdAt: String(r.created_at), updatedAt: String(r.updated_at), publishedAt: r.published_at ? String(r.published_at) : null,
});
const toSave = (r: Row): PublicSave => ({ id: String(r.id), itemId: r.item_id ? String(r.item_id) : null, title: String(r.title ?? ''), createdAt: String(r.created_at) });

/** Q-45 (a): "Add to my library" — a shortcut (the database checks the item is published). */
export async function savePublic(itemId: string): Promise<void> {
  await run(browserClient().from('public_library_saves').insert({ item_id: itemId }).select('id'));
}
export async function unsavePublic(saveId: string): Promise<void> {
  one(await run(browserClient().from('public_library_saves').delete().eq('id', saveId).select('id')) as Row[]);
}
/** A 5-minute signed link to a published item (view, or download under its file name). */
export async function publicLink(i: Pick<PublicItem, 'storagePath' | 'fileName'>, download: boolean): Promise<string> {
  const { data, error } = await browserClient().storage.from(PUBLIC_BUCKET).createSignedUrl(i.storagePath, 300, download ? { download: i.fileName } : undefined);
  if (error || !data?.signedUrl) throw toAcademicError(error ?? new Error('notFound'));
  return data.signedUrl;
}
export async function publicText(i: Pick<PublicItem, 'storagePath' | 'fileName'>, max = 200000): Promise<string> {
  const body = await getText(await publicLink(i, false));
  if (body === null) throw new AcademicError('network');
  return body.length > max ? `${body.slice(0, max)}\n…` : body;
}

/** Phase 6B: link a file to a course, lecture, task or exam (the student's own, checked by the database). */
export async function addFileLink(fileId: string, kind: LinkKind, targetId: string): Promise<void> {
  await run(browserClient().from('file_links').insert({ file_id: fileId, [`${kind}_id`]: targetId }).select('id'));
}
export async function removeFileLink(id: string): Promise<void> {
  one(await run(browserClient().from('file_links').delete().eq('id', id).select('id')) as Row[]);
}

// ------------------------------------------------------------------ Phase 7A: flashcards and spaced repetition

const DECK_COLS = 'id,name,description,course_id,archived_at,created_at';
const CARD_COLS = 'id,deck_id,lecture_id,front,back,topic,reps,lapses,interval_days,ease,due_on,last_reviewed_at,last_rating,review_count,created_at,origin,source_file_id,source_page';
const CARD_REVIEW_COLS = 'id,card_id,rating,was_new,interval_before,interval_after,due_after,reviewed_on,reviewed_at';
const REVIEW_SETTINGS_COLS = 'id,new_per_day,lecture_ladder';
const toDeck = (r: Row): Deck => ({
  id: String(r.id), name: String(r.name), description: String(r.description ?? ''), courseId: strOrNull(r.course_id),
  archivedAt: strOrNull(r.archived_at), createdAt: String(r.created_at),
});
const toRating = (v: unknown): Rating => (v === 'again' || v === 'hard' ? v : 'easy');
const toCard = (r: Row): Flashcard => ({
  id: String(r.id), deckId: String(r.deck_id), lectureId: strOrNull(r.lecture_id), front: String(r.front), back: String(r.back), topic: String(r.topic ?? ''),
  reps: Number(r.reps), lapses: Number(r.lapses), intervalDays: Number(r.interval_days), ease: Number(r.ease), dueOn: strOrNull(r.due_on),
  lastReviewedAt: strOrNull(r.last_reviewed_at), lastRating: r.last_rating ? toRating(r.last_rating) : null, reviewCount: Number(r.review_count),
  createdAt: String(r.created_at), ...toSource(r),
});
const toCardReview = (r: Row): CardReview => ({
  id: String(r.id), cardId: String(r.card_id), rating: toRating(r.rating), wasNew: Boolean(r.was_new),
  intervalBefore: Number(r.interval_before), intervalAfter: Number(r.interval_after), dueAfter: String(r.due_after),
  reviewedOn: String(r.reviewed_on), reviewedAt: String(r.reviewed_at),
});
/** A log table's rows of the last REVIEW_LOG_DAYS days (7A reviews, 7B answers). */
async function loadRecent(table: string, cols: string, dayCol: string): Promise<Row[]> {
  const since = new Date(Date.now() - REVIEW_LOG_DAYS * 864e5).toISOString().slice(0, 10);
  const out: Row[] = [];
  for (let from = 0; from < 60000; from += 1000) {
    const page = await run(browserClient().from(table).select(cols).gte(dayCol, since).order('id').range(from, from + 999)) as unknown as Row[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

const deckRow = (d: Partial<DeckInput> & { archivedAt?: string | null }): Row => {
  const r: Row = {};
  if (d.name !== undefined) r.name = d.name.trim();
  if (d.description !== undefined) r.description = d.description;
  if (d.courseId !== undefined) r.course_id = d.courseId;
  if (d.archivedAt !== undefined) r.archived_at = d.archivedAt;
  return r;
};
export async function createDeck(d: DeckInput): Promise<Deck> {
  return toDeck(await run(browserClient().from('flashcard_decks').insert(deckRow(d)).select(DECK_COLS).single()) as unknown as Row);
}
export async function updateDeck(id: string, d: Partial<DeckInput> & { archivedAt?: string | null }): Promise<void> {
  one(await run(browserClient().from('flashcard_decks').update(deckRow(d)).eq('id', id).select('id')) as Row[]);
}
/** Deletes the deck with its cards and their review log (the database cascades). */
export async function deleteDeck(id: string): Promise<void> {
  await toTrash('flashcard_decks', [id]);
}

const cardRow = (c: Partial<CardInput>): Row => {
  const r: Row = {};
  if (c.deckId !== undefined) r.deck_id = c.deckId;
  if (c.lectureId !== undefined) r.lecture_id = c.lectureId;
  if (c.front !== undefined) r.front = c.front;
  if (c.back !== undefined) r.back = c.back;
  if (c.topic !== undefined) r.topic = c.topic.trim();
  return r;
};
/** One or many cards in one insert: all saved, or none (Q-54 a). Phase 9C: with their source when generated. */
export async function createCards(list: Array<CardInput & Partial<AiSource>>): Promise<number> {
  if (!list.length) return 0;
  const rows = await run(browserClient().from('flashcards').insert(list.map((c) => ({ ...cardRow(c), ...sourceRow(c) }))).select('id')) as Row[];
  return rows.length;
}
export async function updateCard(id: string, c: Partial<CardInput>): Promise<void> {
  one(await run(browserClient().from('flashcards').update(cardRow(c)).eq('id', id).select('id')) as Row[]);
}
export async function deleteCards(ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += 500) await toTrash('flashcards', ids.slice(i, i + 500));
}
/**
 * One answer: the card's new schedule and one log line, together (public.flashcard_review).
 * `seen` = the card's review count when it was shown — a second click is refused ('stale').
 */
export async function reviewCard(card: Pick<Flashcard, 'id' | 'reviewCount'>, rating: Rating, next: { interval: number; ease: number; due: string }, day: string): Promise<void> {
  await run(browserClient().rpc('flashcard_review', {
    p_card: card.id, p_seen: card.reviewCount, p_rating: rating, p_interval: next.interval, p_ease: next.ease, p_due: next.due, p_day: day,
  }));
}
export async function saveReviewSettings(current: ReviewSettings, newPerDay: number): Promise<void> {
  const db = browserClient();
  if (current.id) one(await run(db.from('review_settings').update({ new_per_day: newPerDay }).eq('id', current.id).select('id')) as Row[]);
  else await run(db.from('review_settings').insert({ new_per_day: newPerDay }).select('id').single());
}

// ------------------------------------------------------------------ Phase 7B: practice questions and quizzes

const QUESTION_COLS = 'id,course_id,lecture_id,kind,prompt,options,correct,answer,explanation,topic,created_at,origin,source_file_id,source_page';
/** Phase 9C: origin and source of a card or question (columns added by 20261129000100_generate_9c.sql). */
function toSource(r: Row): Pick<Flashcard, 'origin' | 'sourceFileId' | 'sourcePage'> {
  return { origin: r.origin === 'ai' ? 'ai' : 'manual', sourceFileId: strOrNull(r.source_file_id), sourcePage: r.source_page == null ? null : Number(r.source_page) };
}
const sourceRow = (c: Partial<AiSource>): Row => (c.origin === 'ai' ? { origin: 'ai', source_file_id: c.sourceFileId ?? null, source_page: c.sourcePage ?? null } : {});
const ATTEMPT_COLS = 'id,scope,course_id,exam_id,question_count,started_at,finished_at';
const ANSWER_COLS = 'id,attempt_id,question_id,result,chosen,response,answered_on,answered_at';
const toQuestion = (r: Row): Question => ({
  id: String(r.id), courseId: strOrNull(r.course_id), lectureId: strOrNull(r.lecture_id),
  kind: (QUESTION_KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as QuestionKind) : 'short',
  prompt: String(r.prompt), options: Array.isArray(r.options) ? (r.options as unknown[]).map(String) : [],
  correct: r.correct === null || r.correct === undefined ? null : Number(r.correct), answer: String(r.answer ?? ''),
  explanation: String(r.explanation ?? ''), topic: String(r.topic ?? ''), createdAt: String(r.created_at), ...toSource(r),
});
const toAttempt = (r: Row): Attempt => ({
  id: String(r.id), scope: (ATTEMPT_SCOPES as readonly string[]).includes(String(r.scope)) ? (r.scope as AttemptScope) : 'all',
  courseId: strOrNull(r.course_id), examId: strOrNull(r.exam_id), questionCount: Number(r.question_count),
  startedAt: String(r.started_at), finishedAt: strOrNull(r.finished_at),
});
const toAnswer = (r: Row): Answer => ({
  id: String(r.id), attemptId: String(r.attempt_id), questionId: String(r.question_id),
  result: r.result === 'correct' || r.result === 'partial' ? r.result : 'wrong',
  chosen: r.chosen === null || r.chosen === undefined ? null : Number(r.chosen), response: String(r.response ?? ''),
  answeredOn: String(r.answered_on), answeredAt: String(r.answered_at),
});
const questionRow = (q: Partial<QuestionInput>): Row => {
  const r: Row = {};
  if (q.courseId !== undefined) r.course_id = q.courseId;
  if (q.lectureId !== undefined) r.lecture_id = q.lectureId;
  if (q.kind !== undefined) r.kind = q.kind;
  if (q.prompt !== undefined) r.prompt = q.prompt;
  if (q.options !== undefined) r.options = q.options.map((o) => o.trim());
  if (q.correct !== undefined) r.correct = q.correct;
  if (q.answer !== undefined) r.answer = q.answer;
  if (q.explanation !== undefined) r.explanation = q.explanation;
  if (q.topic !== undefined) r.topic = q.topic.trim();
  return r;
};
export async function createQuestion(q: QuestionInput): Promise<Question> {
  return toQuestion(await run(browserClient().from('practice_questions').insert(questionRow(q)).select(QUESTION_COLS).single()) as unknown as Row);
}
/** Phase 9C: many generated questions in one insert (all saved, or none), with their source. */
export async function createQuestions(list: Array<QuestionInput & Partial<AiSource>>): Promise<number> {
  if (!list.length) return 0;
  const rows = await run(browserClient().from('practice_questions').insert(list.map((q) => ({ ...questionRow(q), ...sourceRow(q) }))).select('id')) as Row[];
  return rows.length;
}
export async function updateQuestion(id: string, q: Partial<QuestionInput>): Promise<void> {
  one(await run(browserClient().from('practice_questions').update(questionRow(q)).eq('id', id).select('id')) as Row[]);
}
/** Deletes the question with its answers (the database cascades). */
export async function deleteQuestion(id: string): Promise<void> {
  await toTrash('practice_questions', [id]);
}
export async function startAttempt(a: Pick<Attempt, 'scope' | 'courseId' | 'examId' | 'questionCount'>): Promise<Attempt> {
  return toAttempt(await run(browserClient().from('practice_attempts')
    .insert({ scope: a.scope, course_id: a.courseId, exam_id: a.examId, question_count: a.questionCount }).select(ATTEMPT_COLS).single()) as unknown as Row);
}
/** One answer; for multiple choice and true/false the database decides the result (returned). */
export async function answerQuestion(attemptId: string, questionId: string, a: { chosen: number | null; response: string; result: AnswerResult }, day: string): Promise<Answer> {
  return toAnswer(await run(browserClient().from('attempt_answers')
    .insert({ attempt_id: attemptId, question_id: questionId, chosen: a.chosen, response: a.response, result: a.result, answered_on: day }).select(ANSWER_COLS).single()) as unknown as Row);
}
export async function finishAttempt(id: string): Promise<void> {
  one(await run(browserClient().from('practice_attempts').update({ finished_at: new Date().toISOString() }).eq('id', id).select('id')) as Row[]);
}

// ------------------------------------------------------------------ Phase 8A (supabase/migrations/20261124000100_notifications_8a.sql)
/** Categories the student can turn off; the subscription and announcements are always shown. */
export const NOTICE_CATEGORIES = ['tasks', 'lectures', 'exams', 'review', 'reminders', 'planning', 'achievements'] as const;
export type NoticeCategory = (typeof NOTICE_CATEGORIES)[number];
export interface NotifySettings {
  id: string | null; disabled: NoticeCategory[]; lectureMinutes: number; taskHours: number; examDays: number[];
  /** Q-58 (a): an alert of the browser, only while the site is open in a tab */
  browser: boolean;
  /** Phase 11E (Q-100 a): no phone notifications between these minutes of the day (her time zone) */
  quietOn: boolean; quietFrom: number; quietTo: number;
}
export const DEFAULT_NOTIFY_SETTINGS: NotifySettings = { id: null, disabled: [], lectureMinutes: 15, taskHours: 24, examDays: [7, 3, 1], browser: false, quietOn: true, quietFrom: 1380, quietTo: 420 };
export type NotifySettingsInput = Omit<NotifySettings, 'id'>;
export interface NoticeState { key: string; readAt: string | null; hiddenAt: string | null }
export type NoticeMark = 'read' | 'unread' | 'hidden';
/** A reminder on one item (task / exam / lecture / personal event) or free (a study reminder with its note). */
export interface Reminder { id: string; taskId: string | null; examId: string | null; lectureId: string | null; eventId: string | null; remindAt: string; note: string; createdAt: string }
export type ReminderTarget = { kind: 'task' | 'exam' | 'lecture' | 'event'; id: string } | null;
export interface Announcement { id: string; title: string; body: string; linkUrl: string | null; startsAt: string; endsAt: string | null }

/** What the notification centre reads (Q-57 a: the notifications are computed from these in the browser). */
export interface NotifySources {
  semesters: Semester[]; courses: Course[];
  /** open tasks due from 31 days ago to 8 days ahead */
  tasks: Task[];
  /** exams from a day ago to 31 days ahead */
  exams: Exam[];
  /** lectures from a day ago to two days ahead */
  lectures: Lecture[];
  /** cards due today or earlier, in decks that are not archived */
  dueCards: number;
  /** week starts of the student's weekly plans of this and last week */
  planWeeks: string[];
  /** goals done in the last 8 days */
  goals: Goal[];
  /** sessions of the last 8 days (finished), and the weekly study goal */
  sessions: StudySession[]; weeklyGoalMinutes: number | null;
  reminders: Reminder[];
  /** titles of the items her reminders are on */
  reminderItems: { tasks: Task[]; exams: Exam[]; lectures: Lecture[]; events: CalEvent[] };
  announcements: Announcement[];
  states: NoticeState[];
  settings: NotifySettings;
  /** the owner's subscription reminder days (platform_settings.reminder_days) */
  noticeDays: number[];
  /** Phase 11E (Q-107 a): her tickets with a team reply she has not opened yet */
  ticketReplies?: { id: string; subject: string; at: string }[];
  /** Phase 11H: a pending deletion request started by the administration, or a recent rejection (30 days) */
  deletions?: { id: string; kind: 'staff' | 'rejected'; reason: string; at: string }[];
}

const NOTIFY_SETTINGS_COLS = 'id,disabled,lecture_minutes,task_hours,exam_days,browser,quiet_on,quiet_from,quiet_to';
const STATE_COLS = 'key,read_at,hidden_at';
const REMINDER_COLS = 'id,task_id,exam_id,lecture_id,event_id,remind_at,note,created_at';
const ANNOUNCEMENT_COLS = 'id,title,body,link_url,starts_at,ends_at';

const toNotifySettings = (r: Row): NotifySettings => ({
  id: String(r.id),
  disabled: (Array.isArray(r.disabled) ? (r.disabled as unknown[]).map(String) : []).filter((c): c is NoticeCategory => (NOTICE_CATEGORIES as readonly string[]).includes(c)),
  lectureMinutes: Number(r.lecture_minutes ?? 15), taskHours: Number(r.task_hours ?? 24),
  examDays: Array.isArray(r.exam_days) ? (r.exam_days as unknown[]).map(Number) : [7, 3, 1], browser: Boolean(r.browser),
  quietOn: r.quiet_on === undefined || r.quiet_on === null ? true : Boolean(r.quiet_on),
  quietFrom: Number(r.quiet_from ?? 1380), quietTo: Number(r.quiet_to ?? 420),
});
const toState = (r: Row): NoticeState => ({ key: String(r.key), readAt: isoOrNull(r.read_at), hiddenAt: isoOrNull(r.hidden_at) });
export const toReminder = (r: Row): Reminder => ({
  id: String(r.id), taskId: strOrNull(r.task_id), examId: strOrNull(r.exam_id), lectureId: strOrNull(r.lecture_id), eventId: strOrNull(r.event_id),
  remindAt: new Date(String(r.remind_at)).toISOString(), note: String(r.note ?? ''), createdAt: String(r.created_at),
});
export const toAnnouncement = (r: Row): Announcement => ({
  id: String(r.id), title: String(r.title), body: String(r.body ?? ''), linkUrl: r.link_url ? String(r.link_url) : null,
  startsAt: new Date(String(r.starts_at)).toISOString(), endsAt: r.ends_at ? new Date(String(r.ends_at)).toISOString() : null,
});

/** Rows of `table` whose id is in `ids` (in pieces, so the address stays short). */
async function byIds(table: string, cols: string, ids: string[]): Promise<Row[]> {
  const out: Row[] = [];
  const list = [...new Set(ids)];
  for (let i = 0; i < list.length; i += 150) {
    out.push(...(await run(browserClient().from(table).select(cols).in('id', list.slice(i, i + 150))) as unknown as Row[]));
  }
  return out;
}

/** Everything the notification centre needs, read with the student's own session (RLS decides). */
export async function loadNotifySources(today: string): Promise<NotifySources> {
  const db = browserClient();
  const now = Date.now();
  const at = (ms: number) => new Date(ms).toISOString();
  const day = 864e5;
  const [semesters, courses, tasks, exams, lectures, dueRows, decks, plans, goals, sessions, focus, reminders, announcements, states, settings, noticeDays] = await Promise.all([
    run(db.from('semesters').select(SEM_COLS).order('starts_on', { ascending: false })),
    loadAll('courses', COURSE_COLS, 1000),
    run(db.from('tasks').select(TASK_COLS).neq('status', 'done').is('archived_at', null).not('due_at', 'is', null)
      .gte('due_at', at(now - 31 * day)).lte('due_at', at(now + 8 * day)).order('due_at').limit(2000)),
    run(db.from('exams').select(EXAM_COLS).gte('starts_at', at(now - day)).lte('starts_at', at(now + 31 * day)).order('starts_at').limit(500)),
    run(db.from('lectures').select(LECTURE_COLS).is('cancelled_at', null).gte('starts_at', at(now - day)).lte('starts_at', at(now + 2 * day)).order('starts_at').limit(500)),
    run(db.from('flashcards').select('id,deck_id').lte('due_on', today).limit(5100)),
    run(db.from('flashcard_decks').select('id,archived_at').limit(300)),
    run(db.from('weekly_plans').select('week_start').gte('week_start', addDaysKey(today, -13)).limit(10)),
    run(db.from('semester_goals').select(GOAL_COLS).eq('done', true).gte('done_at', at(now - 8 * day)).limit(200)),
    run(db.from('study_sessions').select(SESSION_COLS).eq('status', 'finished').gte('started_at', at(now - 8 * day)).limit(2000)),
    loadFocusSettings(),
    loadAll('reminders', REMINDER_COLS, 2100),
    run(db.from('announcements').select(ANNOUNCEMENT_COLS).order('starts_at', { ascending: false }).limit(50)),
    loadStates(),
    run(db.from('notification_settings').select(NOTIFY_SETTINGS_COLS).limit(1)),
    run(db.rpc('my_notice_days')),
  ]);
  // Phase 11E: support replies (a separate read: a failure here never empties the rest of the bell)
  const tickets = await run(db.from('support_tickets').select('id,subject,last_staff_at,student_seen_at').not('last_staff_at', 'is', null)
    .neq('status', 'closed').order('last_staff_at', { ascending: false }).limit(50)).catch(() => []) as Row[];
  // Phase 11H: deletion requests started by staff (pending) or rejected in the last 30 days (a separate read too)
  const deletions = await run(db.from('deletion_requests').select('id,status,requested_by,staff_reason,requested_at,reject_reason,rejected_at')
    .or(`and(status.eq.pending,requested_by.not.is.null),and(status.eq.rejected,rejected_at.gte."${at(now - 30 * day)}")`).limit(5)).catch(() => []) as Row[];
  const archived = new Set((decks as Row[]).filter((d) => d.archived_at).map((d) => String(d.id)));
  const rem = (reminders as Row[]).map(toReminder);
  const [rTasks, rExams, rLectures, rEvents] = await Promise.all([
    byIds('tasks', TASK_COLS, rem.flatMap((r) => (r.taskId ? [r.taskId] : []))),
    byIds('exams', EXAM_COLS, rem.flatMap((r) => (r.examId ? [r.examId] : []))),
    byIds('lectures', LECTURE_COLS, rem.flatMap((r) => (r.lectureId ? [r.lectureId] : []))),
    byIds('calendar_events', EVENT_COLS, rem.flatMap((r) => (r.eventId ? [r.eventId] : []))),
  ]);
  const days = Array.isArray(noticeDays) ? (noticeDays as unknown[]).map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
  return {
    semesters: (semesters as Row[]).map(toSemester), courses: courses.map(toCourse),
    tasks: (tasks as Row[]).map(toTask), exams: (exams as Row[]).map(toExam), lectures: (lectures as Row[]).map(toLecture),
    dueCards: (dueRows as Row[]).filter((c) => !archived.has(String(c.deck_id))).length,
    planWeeks: (plans as Row[]).map((p) => String(p.week_start)),
    goals: (goals as Row[]).map(toGoal), sessions: (sessions as Row[]).map(toSession), weeklyGoalMinutes: focus.weeklyGoalMinutes,
    reminders: rem,
    reminderItems: { tasks: rTasks.map(toTask), exams: rExams.map(toExam), lectures: rLectures.map(toLecture), events: rEvents.map(toEvent) },
    announcements: (announcements as Row[]).map(toAnnouncement),
    states: states.map(toState),
    settings: (settings as Row[]).length ? toNotifySettings((settings as Row[])[0]) : DEFAULT_NOTIFY_SETTINGS,
    noticeDays: days.length ? days : [7, 3, 1],
    ticketReplies: tickets.filter((r) => String(r.last_staff_at) > String(r.student_seen_at))
      .map((r) => ({ id: String(r.id), subject: String(r.subject ?? ''), at: new Date(String(r.last_staff_at)).toISOString() })),
    deletions: deletions.map((r) => r.status === 'rejected'
      ? { id: String(r.id), kind: 'rejected' as const, reason: String(r.reject_reason ?? ''), at: new Date(String(r.rejected_at)).toISOString() }
      : { id: String(r.id), kind: 'staff' as const, reason: String(r.staff_reason ?? ''), at: new Date(String(r.requested_at)).toISOString() }),
  };
}

async function loadStates(): Promise<Row[]> {
  const since = new Date(Date.now() - 180 * 864e5).toISOString();
  const out: Row[] = [];
  for (let from = 0; from < 21000; from += 1000) {
    const page = await run(browserClient().from('notification_states').select(`id,${STATE_COLS}`).gte('updated_at', since).order('id').range(from, from + 999)) as unknown as Row[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

export async function saveNotifySettings(current: NotifySettings, v: NotifySettingsInput): Promise<void> {
  const row: Row = { disabled: v.disabled, lecture_minutes: v.lectureMinutes, task_hours: v.taskHours, exam_days: v.examDays, browser: v.browser,
    quiet_on: v.quietOn, quiet_from: v.quietFrom, quiet_to: v.quietTo };
  if (current.id) one(await run(browserClient().from('notification_settings').update(row).eq('id', current.id).select('id')) as Row[]);
  else await run(browserClient().from('notification_settings').insert(row).select('id'));
}
/** Read / unread / hidden for many notifications in one call (runs as the student). */
export async function markNotices(keys: string[], state: NoticeMark): Promise<void> {
  for (let i = 0; i < keys.length; i += 500) await run(browserClient().rpc('notification_mark', { p_keys: keys.slice(i, i + 500), p_state: state }));
}
export async function createReminder(target: ReminderTarget, remindAt: string, note: string): Promise<Reminder> {
  const row: Row = { remind_at: remindAt, note: note.trim() };
  if (target) row[`${target.kind}_id`] = target.id;
  return toReminder(await run(browserClient().from('reminders').insert(row).select(REMINDER_COLS).single()) as unknown as Row);
}
export async function updateReminder(id: string, remindAt: string, note: string): Promise<void> {
  one(await run(browserClient().from('reminders').update({ remind_at: remindAt, note: note.trim() }).eq('id', id).select('id')) as Row[]);
}
export async function deleteReminder(id: string): Promise<void> {
  one(await run(browserClient().from('reminders').delete().eq('id', id).select('id')) as Row[]);
}

// ------------------------------------------------------------------ Phase 8B (supabase/migrations/20261125000100_capture_8b.sql)
/** The ideas box (Q-61 a): a note written in a second; taskId = the task made from it. */
export interface QuickNote { id: string; body: string; taskId: string | null; createdAt: string; updatedAt: string }
export const NOTE_BODY_MAX = 2000;
/** A weekly plan saved as a template (Q-62 a): items by day of the week (0 = the week's first day). */
export interface TemplateItem { day: number; title: string; minutes: number; course: string | null }
export interface UserTemplate { id: string; name: string; kind: 'week'; items: TemplateItem[]; createdAt: string }
export const TEMPLATE_NAME_MAX = 80;

const NOTE_COLS = 'id,body,task_id,created_at,updated_at';
const TEMPLATE_COLS = 'id,name,kind,items,created_at';
const toNote = (r: Row): QuickNote => ({ id: String(r.id), body: String(r.body ?? ''), taskId: strOrNull(r.task_id), createdAt: String(r.created_at), updatedAt: String(r.updated_at) });
const toTemplateItem = (v: unknown): TemplateItem | null => {
  const o = (v ?? {}) as Record<string, unknown>;
  const day = Number(o.day); const minutes = Number(o.minutes);
  if (!Number.isInteger(day) || day < 0 || day > 6 || !Number.isFinite(minutes)) return null;
  return { day, title: String(o.title ?? ''), minutes, course: o.course ? String(o.course) : null };
};
const toTemplate = (r: Row): UserTemplate => ({
  id: String(r.id), name: String(r.name), kind: 'week', createdAt: String(r.created_at),
  items: (Array.isArray(r.items) ? (r.items as unknown[]) : []).map(toTemplateItem).filter((x): x is TemplateItem => x !== null),
});

/** Phase 11B: the quick notes with the same offline rules as loadAcademic (copy, device copy, waiting changes). */
export async function loadQuickNotes(): Promise<QuickNote[]> {
  const online = async () => seen(noteVersions, (await loadAll('quick_notes', NOTE_COLS, 2100)).map(toNote)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (!offlineOn()) return online();
  let notes: QuickNote[];
  try {
    notes = await online();
    await reachedServer();
    await keep('notes', notes);
  } catch (e) {
    if (toAcademicError(e).code !== 'network') throw e;
    const copy = await kept<QuickNote[]>('notes');
    if (!copy) throw e;
    notes = copy.data;
  }
  return overlayNotes(notes, outbox());
}
const noteRow = (p: NoteFields): Row => {
  const r: Row = {};
  if (p.body !== undefined) r.body = p.body.trim();
  if (p.taskId !== undefined) r.task_id = p.taskId;
  return r;
};
export async function sendNoteCreate(p: NoteFields): Promise<QuickNote> {
  return toNote(await run(browserClient().from('quick_notes').insert(noteRow(p)).select(NOTE_COLS).single()) as unknown as Row);
}
/** Like sendTaskUpdate: only over the version the student saw (Q-97 a). */
export async function sendNoteUpdate(id: string, p: NoteFields, base: string | null): Promise<SendResult<QuickNote>> {
  let q = browserClient().from('quick_notes').update(noteRow(p)).eq('id', id);
  if (base !== null) q = q.eq('updated_at', base);
  const rows = await run(q.select(NOTE_COLS)) as unknown as Row[];
  if (rows.length) return { done: toNote(rows[0]) };
  const cur = await run(browserClient().from('quick_notes').select(NOTE_COLS).eq('id', id)) as unknown as Row[];
  return cur.length ? { conflict: toNote(cur[0]) } : { gone: true };
}
export async function createQuickNote(body: string): Promise<QuickNote> {
  try {
    return await sendNoteCreate({ body });
  } catch (e) {
    if (!mayWait(e)) throw e;
    const tempId = newTempId();
    const at = nowIso();
    await queue({ kind: 'note.create', tempId, input: { body: body.trim() }, at });
    return { id: tempId, body: body.trim(), taskId: null, createdAt: at, updatedAt: at };
  }
}
export async function updateQuickNote(id: string, p: { body?: string; taskId?: string | null }): Promise<void> {
  const patch: NoteFields = {};
  if (p.body !== undefined) patch.body = p.body.trim();
  if (p.taskId !== undefined) patch.taskId = p.taskId;
  const wait = () => queue({ kind: 'note.update', id, patch, base: noteVersions.get(id) ?? '', at: nowIso() });
  if (offlineOn() && (isTemp(id) || outbox().some((o) => !o.problem && o.kind === 'note.update' && o.id === id))) return wait();
  try {
    one(await run(browserClient().from('quick_notes').update(noteRow(patch)).eq('id', id).select('id')) as Row[]);
  } catch (e) {
    if (!mayWait(e)) throw e;
    await wait();
  }
}
export async function deleteQuickNote(id: string): Promise<void> {
  if (isTemp(id)) { if (!(await dropTemp(id))) throw new AcademicError('notFound'); return; }
  await toTrash('quick_notes', [id]);
}
export async function loadTemplates(): Promise<UserTemplate[]> {
  return (await loadAll('user_templates', TEMPLATE_COLS, 100)).map(toTemplate).sort((a, b) => a.name.localeCompare(b.name));
}
export async function createTemplate(name: string, items: TemplateItem[]): Promise<UserTemplate> {
  return toTemplate(await run(browserClient().from('user_templates').insert({ name: name.trim(), kind: 'week', items }).select(TEMPLATE_COLS).single()) as unknown as Row);
}
export async function deleteTemplate(id: string): Promise<void> {
  one(await run(browserClient().from('user_templates').delete().eq('id', id).select('id')) as Row[]);
}

// ------------------------------------------------------------------ Phase 8C (supabase/migrations/20261126000100_space_8c.sql)
/** «My space» (one row per student; none yet = the defaults). Ids are checked by the database. */
export interface PersonalSpace {
  id: string | null;
  homeOrder: string[]; homeHidden: string[]; navOrder: string[];
  motivation: string; tasksView: 'open' | 'today' | 'week' | 'all'; calendarView: 'month' | 'week' | 'day';
  showVerses: boolean; showTip: boolean;
  /** Phase 13D: she hid «start here» on the home page */
  startHidden: boolean;
}
export type PersonalSpaceInput = Omit<PersonalSpace, 'id'>;
export const DEFAULT_SPACE: PersonalSpace = {
  id: null, homeOrder: [], homeHidden: [], navOrder: [], motivation: '', tasksView: 'open', calendarView: 'month', showVerses: true, showTip: true, startHidden: false,
};
export interface DailyTip { id: string; body: string; occasion: 'general' | 'ramadan' | 'semester_start' | 'exams' }
export const DISPLAY_NAME_MAX = 120;
export const AVATAR_MAX_BYTES = 1048576;

const SPACE_COLS = 'id,home_order,home_hidden,nav_order,motivation,tasks_view,calendar_view,show_verses,show_tip,start_hidden';
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const toSpace = (r: Row): PersonalSpace => ({
  id: String(r.id), homeOrder: strs(r.home_order), homeHidden: strs(r.home_hidden), navOrder: strs(r.nav_order),
  motivation: String(r.motivation ?? ''),
  tasksView: (['open', 'today', 'week', 'all'].includes(String(r.tasks_view)) ? r.tasks_view : 'open') as PersonalSpace['tasksView'],
  calendarView: (['month', 'week', 'day'].includes(String(r.calendar_view)) ? r.calendar_view : 'month') as PersonalSpace['calendarView'],
  showVerses: r.show_verses !== false, showTip: r.show_tip !== false, startHidden: r.start_hidden === true,
});
const spaceRow = (v: PersonalSpaceInput): Row => ({
  home_order: v.homeOrder, home_hidden: v.homeHidden, nav_order: v.navOrder, motivation: v.motivation.trim(),
  tasks_view: v.tasksView, calendar_view: v.calendarView, show_verses: v.showVerses, show_tip: v.showTip, start_hidden: v.startHidden === true,
});

export async function loadSpace(): Promise<PersonalSpace> {
  const rows = await loadAll('personal_space', SPACE_COLS, 1);
  return rows[0] ? toSpace(rows[0]) : DEFAULT_SPACE;
}
/** Creates her row the first time, then updates it. */
export async function saveSpace(current: PersonalSpace, v: PersonalSpaceInput): Promise<PersonalSpace> {
  if (current.id === null) {
    return toSpace(await run(browserClient().from('personal_space').insert(spaceRow(v)).select(SPACE_COLS).single()) as unknown as Row);
  }
  return toSpace(one(await run(browserClient().from('personal_space').update(spaceRow(v)).eq('id', current.id).select(SPACE_COLS)) as Row[]));
}

/** The active tips (the database shows a student only the active ones, and none without access). */
export async function loadTips(): Promise<DailyTip[]> {
  const rows = await loadAll('daily_tips', 'id,body,occasion,active', 1000);
  return rows.filter((r) => r.active !== false).map((r) => ({ id: String(r.id), body: String(r.body), occasion: String(r.occasion) as DailyTip['occasion'] }));
}

/** Her name on the account card (the column a student may change, D-03). */
export async function updateDisplayName(name: string): Promise<void> {
  const { data } = await browserClient().auth.getSession();
  const uid = data.session?.user.id;
  if (!uid) throw new AcademicError('unknown', 'no session');
  one(await run(browserClient().from('profiles').update({ display_name: name.trim() }).eq('id', uid).select('id')) as Row[]);
}

/**
 * Phase 13J: her WhatsApp number on the account card (a column she may change, like her name) — so the
 * owner finds her account when she asks for a subscription or a renewal. null clears it.
 */
export async function updateWhatsapp(phone: string | null): Promise<void> {
  const { data } = await browserClient().auth.getSession();
  const uid = data.session?.user.id;
  if (!uid) throw new AcademicError('unknown', 'no session');
  one(await run(browserClient().from('profiles').update({ whatsapp: phone }).eq('id', uid).select('id')) as Row[]);
}

const avatarPath = async (): Promise<string> => {
  const { data } = await browserClient().auth.getSession();
  const uid = data.session?.user.id;
  if (!uid) throw new AcademicError('unknown', 'no session');
  return `${uid}/avatar`;
};
/** A short-lived link to her picture, or null when she has none. */
export async function avatarUrl(): Promise<string | null> {
  const path = await avatarPath();
  const { data, error } = await browserClient().storage.from('avatars').createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
/** Uploads (or replaces) her picture; `blob` is already the 256 px image the browser made. */
export async function uploadAvatar(blob: Blob): Promise<void> {
  if (blob.size > AVATAR_MAX_BYTES) throw new AcademicError('invalid', 'avatar too big');
  const path = await avatarPath();
  const { error } = await browserClient().storage.from('avatars').upload(path, blob, { upsert: true, contentType: blob.type || 'image/jpeg', cacheControl: '60' });
  if (error) throw new AcademicError(/row-level|security|403|unauthor/i.test(error.message) ? 'readOnly' : 'uploadFailed', error.message);
}
export async function removeAvatar(): Promise<void> {
  const path = await avatarPath();
  const { error } = await browserClient().storage.from('avatars').remove([path]);
  if (error) throw new AcademicError('unknown', error.message);
}

// ------------------------------------------------------------------ Section L-2B: the weekly rhythm (minutes per weekday)

export interface StudyRhythm { id: string | null; dayMinutes: number[]; backlogMinutes: number }
const RHYTHM_COLS = 'id,day_minutes,backlog_minutes';
const toRhythm = (r: Row): StudyRhythm => ({
  id: String(r.id), dayMinutes: Array.isArray(r.day_minutes) ? (r.day_minutes as unknown[]).map(Number) : [120, 120, 120, 120, 120, 120, 120],
  backlogMinutes: Number(r.backlog_minutes ?? 60),
});
/** Her rhythm, or the defaults (not saved yet: id null). */
export async function loadRhythm(): Promise<StudyRhythm> {
  const rows = await run(browserClient().from('study_rhythm').select(RHYTHM_COLS).limit(1)) as unknown as Row[];
  return rows[0] ? toRhythm(rows[0]) : { id: null, dayMinutes: [120, 120, 120, 120, 120, 120, 120], backlogMinutes: 60 };
}
export async function saveRhythm(id: string | null, r: Pick<StudyRhythm, 'dayMinutes' | 'backlogMinutes'>): Promise<StudyRhythm> {
  const row = { day_minutes: r.dayMinutes, backlog_minutes: r.backlogMinutes };
  if (id) return toRhythm(one(await run(browserClient().from('study_rhythm').update(row).eq('id', id).select(RHYTHM_COLS)) as unknown as Row[]));
  return toRhythm(await run(browserClient().from('study_rhythm').insert(row).select(RHYTHM_COLS).single()) as unknown as Row);
}

// ------------------------------------------------------------------ Section L-2C: lecture reviews (W-2 a)

export interface LectureReview { id: string; lectureId: string; rating: 'again' | 'hard' | 'good'; stepBefore: number; stepAfter: number; dueAfter: string | null; reviewedAt: string }
const LECTURE_REVIEW_COLS = 'id,lecture_id,rating,step_before,step_after,due_after,reviewed_at';
const toLectureReview = (r: Row): LectureReview => ({
  id: String(r.id), lectureId: String(r.lecture_id), rating: (['again', 'hard', 'good'].includes(String(r.rating)) ? r.rating : 'hard') as LectureReview['rating'],
  stepBefore: Number(r.step_before), stepAfter: Number(r.step_after), dueAfter: r.due_after ? String(r.due_after).slice(0, 10) : null, reviewedAt: new Date(String(r.reviewed_at)).toISOString(),
});
/** The reviews she recorded on one lecture, newest first. */
export async function loadLectureReviews(lectureId: string): Promise<LectureReview[]> {
  return (await run(browserClient().from('lecture_reviews').select(LECTURE_REVIEW_COLS).eq('lecture_id', lectureId).order('reviewed_at', { ascending: false }).limit(100)) as unknown as Row[]).map(toLectureReview);
}
/** One review: the log row and the lecture's new step / date, in one call (public.lecture_review_record). */
export async function recordLectureReview(lectureId: string, rating: LectureReview['rating'], stepAfter: number, due: string | null): Promise<void> {
  await run(browserClient().rpc('lecture_review_record', { p_lecture: lectureId, p_rating: rating, p_step_after: stepAfter, p_due: due }));
}
/** Her lecture review ladder (saved in her review settings row, created when missing). */
export async function saveLectureLadder(current: ReviewSettings, ladder: number[]): Promise<void> {
  const db = browserClient();
  if (current.id) one(await run(db.from('review_settings').update({ lecture_ladder: ladder }).eq('id', current.id).select('id')) as Row[]);
  else await run(db.from('review_settings').insert({ lecture_ladder: ladder }).select('id').single());
}

// ------------------------------------------------------------------ Phase 10E: the verses (managed by the owner)

/** One verse at the top of sections (Uthmani text exactly as the owner pasted it from quran.com). */
export interface SectionVerse { id: string; sections: string[]; body: string; ref: string }
/** The approved, active verses (RLS: approved and active only, while she may read content). */
export async function loadVerses(): Promise<SectionVerse[]> {
  const rows = await run(browserClient().from('section_verses').select('id,sections,body,ref,position').order('position').limit(300)) as unknown as Row[];
  return rows.map((r) => ({ id: String(r.id), sections: Array.isArray(r.sections) ? (r.sections as unknown[]).map(String) : [], body: String(r.body), ref: String(r.ref) }));
}
