import type { ReactNode } from 'react';
import { AcademicProvider } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import type { AcademicData } from '../courses/api';
import { TimetablePage } from './TimetablePage';
import { LecturesPages } from './LecturesPages';
import { CalendarPage } from './CalendarPage';

/**
 * Phase 3B-1 sections. Each loads the student's academic data (semesters, courses, timetable,
 * lectures) through the same provider as the courses section, so every screen shows what the
 * database holds and reloads after each change.
 */
function Section({ id, children }: { id: string; children: (data: AcademicData) => ReactNode }) {
  return (
    <AcademicProvider>
      <div className="st-page" data-page={id} data-testid={`product-${id}`}>
        <AcademicGate>{children}</AcademicGate>
      </div>
    </AcademicProvider>
  );
}

/** #app/timetable */
export const ProductTimetable = () => <Section id="timetable">{(data) => <TimetablePage data={data} />}</Section>;
/** #app/lectures · #app/lectures/:id */
export const ProductLectures = ({ rest }: { rest: string[] }) => <Section id="lectures">{(data) => <LecturesPages rest={rest} data={data} />}</Section>;
/** #app/calendar[/month|week|day[/date]] */
export const ProductCalendar = ({ rest }: { rest: string[] }) => <Section id="calendar">{(data) => <CalendarPage rest={rest} data={data} />}</Section>;
