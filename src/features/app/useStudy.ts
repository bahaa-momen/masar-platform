import { useQuery } from '../../services/data/DataGate';
import type { StudentDataset } from '../../services/data/types';

export type StudyData = Omit<StudentDataset, 'notifications' | 'motivation' | 'warnings'>;

/** Loads the read-only academic data a study/planning page needs, in one go. */
export function useStudy() {
  return useQuery<StudyData>(async (r) => {
    const [profile, semester, specializations, courses, timetable, lectures, tasks, exams, gradeItems, gpa, notes, libraryLectures, libraryFiles] = await Promise.all([
      r.profile.get(), r.semesters.current(), r.library.specializations(), r.courses.list(), r.timetable.list(), r.lectures.list(), r.tasks.list(),
      r.exams.list(), r.grades.items(), r.grades.gpa(), r.notes.list(), r.library.lectures(), r.library.files(),
    ]);
    return { profile, semester, specializations, courses, timetable, lectures, tasks, exams, gradeItems, gpa, notes, libraryLectures, libraryFiles };
  });
}
