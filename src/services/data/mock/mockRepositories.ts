import type { StudentDataset } from '../types';
import { AccessDenied, SimulatedFailure, type StudentRepositories } from '../repositories';

export interface MockRepoOptions {
  data: () => StudentDataset;
  /** Re-checked on every call: D-04 can change while the app is open. */
  canRead: () => boolean;
  delayMs: () => number;
  fail: () => boolean;
}

declare global {
  // Test-only instrumentation (counts repository calls; active only when the test sets __ACADEMIC_TEST__).
  var __ACADEMIC_TEST__: boolean | undefined;
  var __studentDataCalls: number | undefined;
}

/** In-memory read-only repositories over the preview dataset. No network, no storage. */
export function createMockRepositories(o: MockRepoOptions): StudentRepositories {
  function q<T>(pick: (d: StudentDataset) => T): () => Promise<T> {
    return async () => {
      if (globalThis.__ACADEMIC_TEST__) globalThis.__studentDataCalls = (globalThis.__studentDataCalls ?? 0) + 1;
      if (!o.canRead()) throw new AccessDenied();
      const ms = o.delayMs();
      if (ms > 0) await new Promise((r) => setTimeout(r, ms));
      if (!o.canRead()) throw new AccessDenied();
      if (o.fail()) throw new SimulatedFailure();
      return pick(o.data());
    };
  }
  return {
    profile: { get: q((d) => d.profile) },
    semesters: { current: q((d) => d.semester) },
    courses: {
      list: q((d) => d.courses),
      get: (id: string) => q((d) => d.courses.find((c) => c.id === id) ?? null)(),
    },
    timetable: { list: q((d) => d.timetable) },
    lectures: { list: q((d) => d.lectures) },
    tasks: { list: q((d) => d.tasks) },
    exams: { list: q((d) => d.exams) },
    grades: { items: q((d) => d.gradeItems), gpa: q((d) => d.gpa) },
    notes: { list: q((d) => d.notes) },
    library: { specializations: q((d) => d.specializations), lectures: q((d) => d.libraryLectures), files: q((d) => d.libraryFiles) },
    notifications: { list: q((d) => d.notifications) },
    insights: { warnings: q((d) => d.warnings), motivation: q((d) => d.motivation) },
  };
}
