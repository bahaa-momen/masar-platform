import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Button, Segmented, Select, TextField } from '../../../components/ui';
import { SimulatedNotice } from '../../../components/states';
import { useClock } from '../../../lib/clock';
import { dayKey } from '../../../lib/tz';
import { formatNumber } from '../../../lib/format';
import type { Task } from '../../../services/data/types';
import { PageHeader, QueryView, SampleBadge, useWriteReason } from '../common';
import { useStudy } from '../useStudy';
import { TaskList } from './items';

type Filter = 'open' | 'overdue' | 'today' | 'upcoming' | 'done' | 'all';
const FILTERS: Filter[] = ['open', 'overdue', 'today', 'upcoming', 'done', 'all'];

export function TasksPage({ initial }: { initial?: string }) {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const reason = useWriteReason();
  const q = useStudy();
  const [filter, setFilter] = useState<Filter>(FILTERS.includes(initial as Filter) ? (initial as Filter) : 'open');
  const [course, setCourse] = useState('');
  const [term, setTerm] = useState('');
  const today = dayKey(now, settings.timeZone);
  const match = (x: Task, f: Filter) => {
    const due = new Date(x.dueAt);
    switch (f) {
      case 'open': return x.status === 'open';
      case 'overdue': return x.status === 'open' && due < now;
      case 'today': return x.status === 'open' && dayKey(due, settings.timeZone) === today;
      case 'upcoming': return x.status === 'open' && due >= now;
      case 'done': return x.status === 'done';
      default: return true;
    }
  };
  return (
    <div className="st-page" data-page="tasks">
      <PageHeader title={t('student.nav.tasks')} badge={<SampleBadge />} description={t('student.tasks.desc')}
        actions={<Button variant="primary" icon="plus" disabledReason={reason}>{t('student.quick.task')}</Button>} />
      <SimulatedNotice title={t('student.tasks.simTitle')} description={reason} />
      <QueryView q={q} label={t('student.nav.tasks')} lines={8}>
        {(d) => {
          const needle = term.trim().toLocaleLowerCase();
          const base = d.tasks.filter((x) => (!course || (course === 'general' ? x.courseId === null : x.courseId === course)) && (!needle || x.title.toLocaleLowerCase().includes(needle)));
          const rows = base.filter((x) => match(x, filter)).sort((a, b) => (filter === 'done' ? b.dueAt.localeCompare(a.dueAt) : a.dueAt.localeCompare(b.dueAt)));
          return (
            <>
              <div className="st-filters">
                <Segmented legend={t('student.tasks.filter')} name="task-filter" value={filter} onChange={(v) => setFilter(v as Filter)}
                  options={FILTERS.map((f) => ({ value: f, label: `${t(`student.tasks.f.${f}`)} (${formatNumber(base.filter((x) => match(x, f)).length, fmt)})` }))} />
                <TextField label={t('student.tasks.search')} type="search" value={term} onChange={(e: ChangeEvent<HTMLInputElement>) => setTerm(e.target.value)} />
                <Select label={t('student.form.course')} value={course} onChange={(e: ChangeEvent<HTMLSelectElement>) => setCourse(e.target.value)} placeholder={t('student.common.allCourses')}
                  options={[...d.courses.map((c) => ({ value: c.id, label: c.name })), { value: 'general', label: t('student.common.general') }]} />
              </div>
              <p className="visually-hidden" role="status">{t('student.tasks.count', { n: formatNumber(rows.length, fmt) })}</p>
              <TaskList tasks={rows} courses={d.courses} />
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
