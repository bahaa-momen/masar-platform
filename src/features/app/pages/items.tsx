import { useApp } from '../../../i18n/I18nProvider';
import { Badge, IconButton, Progress, Table } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { Icon } from '../../../components/icons/Icon';
import { useClock } from '../../../lib/clock';
import { formatDate, formatNumber, formatPercent } from '../../../lib/format';
import type { Course, Exam, Lecture, LectureStatus, Task } from '../../../services/data/types';
import { CourseTag, HowComputed, useWriteReason } from '../common';
import { appHref } from '../nav';
import { countdown, relativeDay, timeOf } from '../when';

export const STATUS_TONE: Record<LectureStatus, 'success' | 'danger' | 'warning' | 'neutral'> = { attended: 'success', missed: 'danger', backlog: 'warning', upcoming: 'neutral' };
export const PRIORITY_TONE = { high: 'danger', medium: 'warning', low: 'neutral' } as const;

export function TaskList({ tasks, courses, showCourse = true }: { tasks: Task[]; courses: Course[]; showCourse?: boolean }) {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const reason = useWriteReason();
  if (!tasks.length) return <EmptyState icon="tasks" title={t('student.tasks.none')} />;
  return (
    <ul className="st-list" data-testid="task-list">
      {tasks.map((x) => {
        const c = courses.find((k) => k.id === x.courseId);
        const late = x.status === 'open' && new Date(x.dueAt) < now;
        return (
          <li key={x.id} className="st-list__row" data-task={x.id} data-status={late ? 'overdue' : x.status}>
            <div className="st-list__main">
              <p className={x.status === 'done' ? 'st-list__title is-done' : 'st-list__title'}>{x.title}</p>
              <p className="st-small st-muted st-meta">
                {showCourse && (c ? <CourseTag name={c.name} tone={c.tone} /> : <span>{t('student.common.general')}</span>)}
                <Badge tone={PRIORITY_TONE[x.priority]}>{t(`student.tasks.priority.${x.priority}`)}</Badge>
                {x.recurring && <Badge tone="brand">{t('student.tasks.recurring')}</Badge>}
                {x.status === 'done' && <Badge tone="success">{t('student.tasks.done')}</Badge>}
              </p>
            </div>
            <span className={late ? 'st-due is-late' : 'st-due'}>
              {late && <span className="visually-hidden">{t('student.tasks.overdueSr')} </span>}
              {relativeDay(x.dueAt, now, settings.timeZone, t, fmt)} · {timeOf(x.dueAt, fmt)}
            </span>
            {x.status === 'open' && <IconButton icon="check" label={t('student.tasks.markDone', { title: x.title })} disabledReason={reason} />}
            <IconButton icon="edit" label={t('student.tasks.edit', { title: x.title })} disabledReason={reason} />
          </li>
        );
      })}
    </ul>
  );
}

export function LectureTable({ lectures, courses, caption, showCourse = true }: { lectures: Lecture[]; courses: Course[]; caption: string; showCourse?: boolean }) {
  const { t, fmt } = useApp();
  const reason = useWriteReason();
  const cols = [
    { key: 'n', header: t('student.lectures.number'), numeric: true, render: (l: Lecture) => formatNumber(l.number, fmt) },
    ...(showCourse ? [{ key: 'c', header: t('student.form.course'), render: (l: Lecture) => { const c = courses.find((k) => k.id === l.courseId)!; return <a href={appHref('courses', c.id, 'lectures')}><CourseTag name={c.name} tone={c.tone} /></a>; } }] : []),
    { key: 'title', header: t('student.lectures.topic'), render: (l: Lecture) => l.title },
    { key: 'when', header: t('student.lectures.when'), render: (l: Lecture) => `${formatDate(new Date(l.startsAt), fmt, 'short')} · ${timeOf(l.startsAt, fmt)}` },
    { key: 's', header: t('student.lectures.status'), render: (l: Lecture) => <Badge tone={STATUS_TONE[l.status]}>{t(`student.lectures.st.${l.status}`)}</Badge> },
    { key: 'a', header: t('student.lectures.actions'), render: (l: Lecture) => (l.status === 'upcoming' ? null : <IconButton icon="check" label={t('student.lectures.mark', { n: formatNumber(l.number, fmt) })} disabledReason={reason} />) },
  ];
  return <Table caption={caption} columns={cols} rows={lectures} rowKey={(l) => l.id} empty={<EmptyState icon="layers" title={t('student.lectures.none')} />} />;
}

export function ExamCards({ exams, courses }: { exams: Exam[]; courses: Course[] }) {
  const { t, fmt } = useApp();
  const { now } = useClock();
  if (!exams.length) return <EmptyState icon="flag" title={t('student.exams.none')} />;
  return (
    <div className="st-grid">
      {exams.map((x) => {
        const c = courses.find((k) => k.id === x.courseId)!;
        const spec = c.specializationId;
        return (
          <article key={x.id} className="ui-card st-exam-card" data-exam={x.id}>
            <header className="st-exam-card__head">
              <h3 className="ui-card__title">{x.title}</h3>
              <Badge tone={x.kind === 'quiz' ? 'brand' : x.kind === 'project' ? 'gold' : 'warning'}>{t(`student.exams.kind.${x.kind}`)}</Badge>
            </header>
            <p><CourseTag name={c.name} tone={c.tone} /></p>
            <p className="st-countdown num" aria-label={t('student.exams.countdownSr', { v: countdown(x.startsAt, now, t, fmt) })}>{countdown(x.startsAt, now, t, fmt)}</p>
            <dl className="st-dl">
              <dt>{t('student.exams.date')}</dt><dd>{formatDate(new Date(x.startsAt), fmt)} · {timeOf(x.startsAt, fmt)}</dd>
              <dt>{t('student.exams.room')}</dt><dd dir="ltr" className="st-ltr-cell">{x.room}</dd>
              <dt>{t('student.exams.duration')}</dt><dd>{t('student.exams.minutes', { n: formatNumber(x.durationMin, fmt) })}</dd>
              <dt>{t('student.exams.weight')}</dt><dd>{formatPercent(x.weightPct / 100, fmt)}</dd>
            </dl>
            <Progress value={x.readinessSample * 100} label={t('student.exams.readiness')} valueText={formatPercent(x.readinessSample, fmt)} />
            <a href={appHref('library', spec, c.id)} className="st-link-sm"><Icon name="folder" size={14} /> {t('student.exams.files')}</a>
            <HowComputed text={t('student.how.readiness')} />
          </article>
        );
      })}
    </div>
  );
}
