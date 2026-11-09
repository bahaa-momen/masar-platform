import content from './content.json';
import { addDaysKey, dayKey, instantFromWall, parseHm, parseKey, weekdayOfKey } from '../../../lib/tz';
import type {
  Course, ExamKind, GradingScheme, LectureStatus, LibraryFile, LibraryFileKind, LibraryLecture, SessionKind,
  StudentDataset, TaskPriority, TaskStatus, Tone,
} from '../types';

/**
 * Deterministic preview dataset (D-19 option B, A-2). Everything is derived from the
 * reference instant and the display time zone, so the same inputs always give the same
 * data. Texts come from content.json in the interface language (no Arabic in TS files).
 * Nothing here is persisted or sent anywhere.
 */
export type { DataVariant } from '../types';
import type { DataVariant } from '../types';
export interface MockInputs { reference: Date; timeZone: string; variant: DataVariant; scheme: GradingScheme; lang: 'ar' | 'en' }

type L10n = { ar: string; en: string };
const C = content as unknown as {
  student: { fullName: L10n; university: L10n; major: L10n; year: number };
  semester: { name: L10n; startsOn: string; endsOn: string };
  motivation: L10n;
  specializations: Array<{ id: string; name: L10n }>;
  courses: Array<{ id: string; code: string; spec: string; credits: number; tone: Tone; progress: number; grade: Record<GradingScheme, number>; name: L10n; instructors: L10n[]; topics: { ar: string[]; en: string[] } }>;
  timetable: Array<{ course: string; weekday: number; start: string; end: string; room: string; kind: SessionKind }>;
  tasks: Array<{ course: string | null; days: number; time: string; priority: TaskPriority; status: TaskStatus; recurring?: string; title: L10n }>;
  exams: Array<{ course: string; days: number; time: string; kind: ExamKind; duration: number; room: string; weight: number; readiness: number; title: L10n }>;
  gradeItems: Array<{ course: string; weight: number; score: number | null; max: number; title: L10n }>;
  gpa: Record<GradingScheme, { semester: number; cumulative: number }>;
  notes: Array<{ course: string; days: number; title: L10n; excerpt: L10n }>;
  notifications: Array<{ kind: 'task' | 'exam' | 'lecture' | 'system'; hours: number; read: boolean; title: L10n }>;
  warnings: Array<{ course: string; title: L10n; evidence: L10n }>;
  fileTemplates: Array<{ suffix: string; kind: LibraryFileKind; ext: string; size: number; tags: string[] }>;
};

/** Library lectures per course and instructor index (16 in total). */
const LIBRARY_PLAN: Record<string, number[]> = { 'c-cs201': [2, 2], 'c-cs221': [3], 'c-ma203': [2, 2], 'c-ma215': [2], 'c-cs250': [2], 'c-ge110': [1] };

/** Weeks of lecture history before the reference week (plan: 3 past weeks + current week). */
const HISTORY_DAYS = 21;

function at(key: string, hm: string, tz: string): Date {
  const { y, m, d } = parseKey(key);
  const { h, m: min } = parseHm(hm);
  return instantFromWall(y, m, d, h, min, tz);
}

/** Stable pseudo-random choice from a string (no Math.random: same data every run). */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function buildMockData({ reference, timeZone: tz, variant, scheme, lang }: MockInputs): StudentDataset {
  const L = (v: L10n) => v[lang];
  const today = dayKey(reference, tz);
  const profile = { id: 'demo-student', fullName: L(C.student.fullName), university: L(C.student.university), major: L(C.student.major), year: C.student.year, gradingScheme: scheme, timeZone: tz };
  const empty: StudentDataset = {
    profile, semester: null, specializations: [], courses: [], timetable: [], lectures: [], tasks: [], exams: [], gradeItems: [], gpa: null,
    notes: [], libraryLectures: [], libraryFiles: [], notifications: [], warnings: [], motivation: L(C.motivation),
  };
  if (variant === 'empty') return empty;

  const courses: Course[] = C.courses.map((c) => ({
    id: c.id, code: c.code, name: L(c.name), credits: c.credits, tone: c.tone, specializationId: c.spec,
    instructors: c.instructors.map((i) => ({ displayName: L(i), instructorId: null })),
    progressSample: c.progress, gradeSample: c.grade[scheme],
  }));
  const timetable = C.timetable.map((e, i) => ({ id: `tt-${i + 1}`, courseId: e.course, weekday: e.weekday, start: e.start, end: e.end, room: e.room, kind: e.kind }));

  // Lecture records: every timetable slot from HISTORY_DAYS before today to 6 days after.
  const counters = new Map<string, number>();
  const lectures: StudentDataset['lectures'] = [];
  for (let off = -HISTORY_DAYS; off <= 6; off++) {
    const key = addDaysKey(today, off);
    const wd = weekdayOfKey(key);
    for (const e of timetable.filter((x) => x.weekday === wd).sort((a, b) => a.start.localeCompare(b.start))) {
      const n = (counters.get(e.courseId) ?? 0) + 1;
      counters.set(e.courseId, n);
      const startsAt = at(key, e.start, tz);
      const endsAt = at(key, e.end, tz);
      const src = C.courses.find((c) => c.id === e.courseId)!;
      const topics = src.topics[lang];
      let status: LectureStatus = 'upcoming';
      if (endsAt.getTime() <= reference.getTime()) {
        const r = hash(`${e.id}-${key}`) % 10;
        // CS250 is the "falling behind" course of the early-warning sample.
        status = e.courseId === 'c-cs250' ? (r < 4 ? 'missed' : r < 6 ? 'backlog' : 'attended') : (r === 0 ? 'missed' : r === 1 ? 'backlog' : 'attended');
      }
      lectures.push({ id: `lec-${e.id}-${key}`, courseId: e.courseId, entryId: e.id, number: n, title: topics[(n - 1) % topics.length], startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), status });
    }
  }

  const tasks = C.tasks.map((x, i) => {
    const due = at(addDaysKey(today, x.days), x.time, tz);
    return {
      id: `task-${i + 1}`, courseId: x.course, title: L(x.title), dueAt: due.toISOString(), priority: x.priority, status: x.status,
      recurring: x.recurring ?? null, completedAt: x.status === 'done' ? new Date(due.getTime() - 864e5).toISOString() : null,
    };
  });
  const exams = C.exams.map((x, i) => ({
    id: `exam-${i + 1}`, courseId: x.course, title: L(x.title), kind: x.kind, startsAt: at(addDaysKey(today, x.days), x.time, tz).toISOString(),
    durationMin: x.duration, room: x.room, weightPct: x.weight, readinessSample: x.readiness,
  }));
  const gradeItems = C.gradeItems.map((g, i) => ({ id: `gi-${i + 1}`, courseId: g.course, title: L(g.title), weightPct: g.weight, score: g.score, maxScore: g.max }));
  const notes = C.notes.map((n, i) => ({ id: `note-${i + 1}`, courseId: n.course, title: L(n.title), excerpt: L(n.excerpt), updatedAt: at(addDaysKey(today, n.days), '19:00', tz).toISOString() }));
  const notifications = C.notifications.map((n, i) => ({ id: `ntf-${i + 1}`, kind: n.kind, title: L(n.title), read: n.read, at: new Date(reference.getTime() + n.hours * 3600e3).toISOString() }));
  const warnings = C.warnings.map((w, i) => ({ id: `warn-${i + 1}`, courseId: w.course, title: L(w.title), evidence: L(w.evidence) }));

  // Library: metadata only (D-28: the student's own files are opened locally, never listed here).
  const libraryLectures: LibraryLecture[] = [];
  const libraryFiles: LibraryFile[] = [];
  for (const c of C.courses) {
    (LIBRARY_PLAN[c.id] ?? []).forEach((count, inst) => {
      for (let k = 1; k <= count; k++) {
        const number = inst * count + k;
        const id = `ll-${c.id}-${inst}-${k}`;
        libraryLectures.push({ id, courseId: c.id, instructorKey: `i${inst}`, number, title: c.topics[lang][(number - 1) % c.topics[lang].length] });
        const templates = C.fileTemplates.filter((_, ti) => ti < 2 || (number + inst) % 2 === 1);
        templates.forEach((tpl, ti) => {
          const fid = `${id}-${tpl.suffix}`;
          const nn = String(number).padStart(2, '0');
          libraryFiles.push({
            id: fid, lectureId: id, courseId: c.id, instructorKey: `i${inst}`, name: `${c.code}_L${nn}_${tpl.suffix}.${tpl.ext}`, kind: tpl.kind,
            sizeBytes: tpl.size + (hash(fid) % 400) * 1000, tags: tpl.tags, favorite: hash(fid) % 7 === 0,
            addedAt: at(addDaysKey(today, -HISTORY_DAYS + number * 3 + ti), '14:00', tz).toISOString(),
          });
        });
      }
    });
  }

  return {
    profile,
    semester: { id: 'sem-1', name: L(C.semester.name), startsOn: C.semester.startsOn, endsOn: C.semester.endsOn, current: true },
    specializations: C.specializations.map((s) => ({ id: s.id, name: L(s.name) })),
    courses, timetable, lectures, tasks, exams, gradeItems,
    gpa: { ...C.gpa[scheme], scheme },
    notes, libraryLectures, libraryFiles, notifications, warnings, motivation: L(C.motivation),
  };
}
