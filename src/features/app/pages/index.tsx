import type { ReactNode } from 'react';
import type { SectionId } from '../nav';
import { HomePage } from './Home';
import { CoursesRoute } from './Courses';
import { LecturesPage } from './Lectures';
import { TimetablePage } from './Timetable';
import { CalendarPage } from './Calendar';
import { TasksPage } from './Tasks';
import { ExamsPage } from './Exams';
import { LibraryPage } from './Library';
import { GradesPage, ProgressPage } from './Performance';
import { SettingsPage, SpacePage, SubscriptionPage } from './Mine';

/** Built pages of the student app, by section. `rest` = the hash path after the section. */
export const PAGES: Partial<Record<SectionId, (rest: string[]) => ReactNode>> = {
  home: () => <HomePage />,
  courses: (rest) => <CoursesRoute rest={rest} />,
  lectures: () => <LecturesPage />,
  timetable: () => <TimetablePage />,
  calendar: (rest) => <CalendarPage rest={rest} />,
  tasks: (rest) => <TasksPage initial={rest[0]} />,
  exams: () => <ExamsPage />,
  library: (rest) => <LibraryPage rest={rest} />,
  progress: () => <ProgressPage />,
  grades: () => <GradesPage />,
  space: () => <SpacePage />,
  settings: () => <SettingsPage />,
  subscription: () => <SubscriptionPage />,
};
