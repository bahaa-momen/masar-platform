import type { ReactNode } from 'react';
import { AcademicProvider } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import type { AcademicData } from '../courses/api';
import { TasksPages } from './TasksPages';
import { ExamsPages } from './ExamsPages';
import { HomePage } from './HomePage';

/**
 * Phase 3B-2 sections. Each loads the student's academic data (now with tasks, exams, events and
 * recurrence series) through the same provider as the other sections, so every screen shows what
 * the database holds and reloads after each change.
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

/** #app/home */
export const ProductHome = () => <Section id="home">{(data) => <HomePage data={data} />}</Section>;
/** #app/tasks · #app/tasks/:id */
export const ProductTasks = ({ rest }: { rest: string[] }) => <Section id="tasks">{(data) => <TasksPages rest={rest} data={data} />}</Section>;
/** #app/exams · #app/exams/:id */
export const ProductExams = ({ rest }: { rest: string[] }) => <Section id="exams">{(data) => <ExamsPages rest={rest} data={data} />}</Section>;
