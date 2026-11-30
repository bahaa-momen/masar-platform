import { WaitingMark } from '../../offline/OfflineUi';
import { LinkedFiles } from '../library/parts';
import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useSpace } from '../space/SpaceProvider';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Select, TextField } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { ItemReminders } from '../notify/parts';
import { Icon } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber, formatTime } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/useNow';
import { PageHeader } from '../../../src/features/app/common';
import { AskBar, taskAsk } from '../assistant/AskBar';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { PRIORITIES, TASK_STATUSES, updateTask, type AcademicData, type Priority, type TaskStatus } from '../courses/api';
import { CourseDot, useWeekStart } from '../schedule/parts';
import { TASK_WHEN, collapseSeries, filterTasks, isOverdue, taskCounts, type TaskWhen } from './model';
import { DeleteItem, PP, PT, PriorityBadge, TaskDoneButton, TaskForm, TaskRow, TaskStatusBadge, useDueText, useExamName, useRuleSummary } from './parts';
import { StartFocusLink } from '../focus/parts';

function Crumbs({ here }: { here: string }) {
  const { t } = useApp();
  return (
    <nav aria-label={t('student.common.breadcrumb')} className="st-crumbs">
      <a href={appHref('tasks')}>{t('student.nav.tasks')}</a> <Icon name="chevronNext" size={14} /> <span aria-current="page">{here}</span>
    </nav>
  );
}

/** The task list with its filters (the tasks page, a course's tasks tab, an exam's preparation). */
export function TaskList({ data, courseId, examId, initialWhen = 'open' }: { data: AcademicData; courseId?: string; examId?: string; initialWhen?: TaskWhen }) {
  const { t, fmt, settings } = useApp();
  const { writeReason, today } = useAcademic();
  const weekStart = useWeekStart();
  const now = useNow(60000);
  const [when, setWhen] = useState<TaskWhen>(initialWhen);
  const [course, setCourse] = useState(courseId ?? '');
  const [priority, setPriority] = useState<Priority | 'all'>('all');
  const [status, setStatus] = useState<TaskStatus | 'all'>('all');
  const [term, setTerm] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const scope = { now, today, weekStart, zone: settings.timeZone };
  const base = data.tasks.filter((x) => (!courseId || x.courseId === courseId) && (!examId || x.examId === examId));
  const list = filterTasks(base, { when, courseId: courseId ? '' : course, priority, status, term }, scope);
  const { shown, hidden } = showAll || when === 'done' || when === 'archived' ? { shown: list, hidden: 0 } : collapseSeries(list, now);
  const counts = taskCounts(base, scope);
  const n = (x: number) => formatNumber(x, fmt);
  const filtered = when !== 'open' || priority !== 'all' || status !== 'all' || Boolean(term.trim()) || (!courseId && Boolean(course));
  const countOf = (w: TaskWhen) => filterTasks(base, { when: w, courseId: courseId ? '' : course, priority: 'all', status: 'all', term: '' }, scope).length;
  return (
    <div className="st-stack" data-testid="task-list">
      <div className="pc-actions">
        <Button icon="plus" variant={courseId || examId ? 'secondary' : 'primary'} disabledReason={writeReason} onClick={() => setAdding(true)} data-testid="add-task">
          {t(examId ? 'product.student.exams.prep.add' : courseId ? `${PT}.courseTab.add` : `${PT}.add`)}
        </Button>
      </div>
      {counts.overdue > 0 && !examId && (
        <div className="pc-banner" data-testid="overdue-banner" data-count={counts.overdue}>
          <span><Icon name="alert" size={16} /> {t(`${PT}.overdueBanner`, { n: n(counts.overdue) })}</span>
          {when !== 'overdue' && <Button size="sm" onClick={() => setWhen('overdue')} data-testid="show-overdue">{t(`${PT}.showOverdue`)}</Button>}
        </div>
      )}
      {!examId && (
        <div className="st-filters">
          <Select name="task-when" label={t(`${PT}.filters.when`)} value={when} onChange={(e: ChangeEvent<HTMLSelectElement>) => setWhen(e.target.value as TaskWhen)}
            options={TASK_WHEN.map((w) => ({ value: w, label: `${t(`${PT}.when.${w}`)} (${n(countOf(w))})` }))} />
          {!courseId && (
            <Select name="task-course-filter" label={t(`${PT}.filters.course`)} value={course} placeholder={t('student.common.allCourses')}
              options={data.courses.map((c) => ({ value: c.id, label: c.name }))} onChange={(e: ChangeEvent<HTMLSelectElement>) => setCourse(e.target.value)} />
          )}
          <Select name="task-priority-filter" label={t(`${PT}.filters.priority`)} value={priority} onChange={(e: ChangeEvent<HTMLSelectElement>) => setPriority(e.target.value as Priority | 'all')}
            options={[{ value: 'all', label: t(`${PT}.filters.all`) }, ...PRIORITIES.map((p) => ({ value: p, label: t(`${PP}.priority.${p}`) }))]} />
          <Select name="task-status-filter" label={t(`${PT}.filters.status`)} value={status} onChange={(e: ChangeEvent<HTMLSelectElement>) => setStatus(e.target.value as TaskStatus | 'all')}
            options={[{ value: 'all', label: t(`${PT}.filters.all`) }, ...TASK_STATUSES.map((s) => ({ value: s, label: t(`${PP}.status.${s}`) }))]} />
          <TextField name="task-search" type="search" label={t(`${PT}.filters.search`)} value={term} onChange={(e: ChangeEvent<HTMLInputElement>) => setTerm(e.target.value)} />
        </div>
      )}
      {!examId && <Checkbox name="task-show-all" label={t(`${PT}.showAll`)} checked={showAll} onChange={(e: ChangeEvent<HTMLInputElement>) => setShowAll(e.target.checked)} />}
      <p className="visually-hidden" role="status">{t(`${PT}.count`, { n: n(shown.length) })}</p>
      {hidden > 0 && <p className="st-small st-muted" data-testid="tasks-hidden" data-count={hidden}>{t(`${PT}.hidden`, { n: n(hidden) })}</p>}
      {shown.length === 0 ? (
        base.length === 0
          ? <EmptyState icon="tasks" title={examId ? t('product.student.exams.prep.none') : t(`${PT}.empty.title`)} description={examId ? undefined : t(`${PT}.empty.desc`)} />
          : <EmptyState icon="search" title={filtered ? t(`${PT}.noMatch`) : t(`${PT}.empty.title`)} />
      ) : (
        <ul className="st-list pp-tasks" aria-label={t(`${PT}.listLabel`, { n: n(shown.length) })}>
          {shown.map((x) => <TaskRow key={x.id} task={x} data={data} now={now} showCourse={!courseId} />)}
        </ul>
      )}
      <TaskForm open={adding} onClose={() => setAdding(false)} data={data} courseId={courseId ?? (course || undefined)} examId={examId} />
    </div>
  );
}

function TaskDetail({ id, data }: { id: string; data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const now = useNow(60000);
  const due = useDueText();
  const examName = useExamName();
  const summary = useRuleSummary();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const x = data.tasks.find((k) => k.id === id);
  if (!x) {
    return (
      <>
        <Crumbs here={t(`${PT}.detail.notFound`)} />
        <PageHeader title={t(`${PT}.detail.notFound`)} />
        <EmptyState icon="tasks" title={t(`${PT}.detail.notFoundDesc`)}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('tasks')}><span className="ui-btn__label">{t(`${PT}.detail.back`)}</span></a>} />
      </>
    );
  }
  const c = x.courseId ? data.courses.find((k) => k.id === x.courseId) : undefined;
  const exam = x.examId ? data.exams.find((k) => k.id === x.examId) : undefined;
  const series = x.seriesId ? data.series.find((s) => s.id === x.seriesId) : undefined;
  const late = isOverdue(x, now);
  const archive = (on: boolean) => act(() => updateTask(x.id, { archivedAt: on ? new Date().toISOString() : null }), t(on ? `${PT}.toast.archived` : `${PT}.toast.unarchived`));
  const none = t(`${PT}.detail.none`);
  return (
    <div data-task-page={x.id}>
      <Crumbs here={x.title} />
      <PageHeader title={x.title}
        badge={<span className="pc-badges"><TaskStatusBadge s={x.status} /><WaitingMark id={x.id} />{late && <Badge tone="danger">{t(`${PT}.late`)}</Badge>}{x.archivedAt && <Badge tone="neutral">{t(`${PT}.archived`)}</Badge>}</span>}
        description={<>{due(x)}{c && <> · <CourseDot c={c} /></>}</>}
        actions={<div className="pc-actions">
          <TaskDoneButton task={x} />
          {!x.archivedAt && x.status !== 'done' && <StartFocusLink kind="task" id={x.id} />}
          <Button icon="edit" disabledReason={writeReason} onClick={() => setEditing(true)} data-testid="edit-task">{t(`${PT}.detail.edit`)}</Button>
          <Button icon="archive" disabledReason={writeReason} onClick={() => { void archive(!x.archivedAt); }} data-testid="archive-task">{t(x.archivedAt ? `${PT}.detail.unarchive` : `${PT}.detail.archive`)}</Button>
          <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDeleting(true)} data-testid="delete-task">{t(`${PT}.detail.delete`)}</Button>
        </div>} />
      {x.archivedAt && <p className="pc-banner" role="note">{t(`${PT}.detail.archivedNote`)}</p>}
      {!x.archivedAt && x.status !== 'done' && <AskBar items={taskAsk(t, x.title, due(x))} />}
      <div className="st-grid">
        <Card title={t(`${PT}.detail.info`)} headingLevel={2}>
          <dl className="st-dl" data-testid="task-info">
            <dt>{t(`${PT}.detail.status`)}</dt>
            <dd>
              <Select name={`task-status-${x.id}`} label={t(`${PT}.statusOf`, { title: x.title })} className="ps-sr-label" value={x.status} disabled={Boolean(writeReason)} data-testid="task-status"
                options={TASK_STATUSES.map((s) => ({ value: s, label: t(`${PP}.status.${s}`) }))}
                onChange={(e: ChangeEvent<HTMLSelectElement>) => { if (!writeReason) void act(() => updateTask(x.id, { status: e.target.value as TaskStatus }), t(`${PT}.toast.statusSaved`)); }} />
            </dd>
            <dt>{t(`${PT}.detail.due`)}</dt><dd data-testid="task-due">{due(x)}</dd>
            <dt>{t(`${PT}.detail.priority`)}</dt><dd><PriorityBadge p={x.priority} /></dd>
            <dt>{t(`${PT}.detail.course`)}</dt><dd>{c ? <a href={appHref('courses', c.id, 'tasks')}>{c.name}</a> : t(`${PP}.noCourse`)}</dd>
            <dt>{t(`${PT}.detail.exam`)}</dt><dd>{exam ? <a href={appHref('exams', exam.id)}>{examName(exam, data)}</a> : none}</dd>
            {x.completedAt && <><dt>{t(`${PT}.detail.completed`)}</dt><dd>{formatDate(new Date(x.completedAt), fmt)} {formatTime(new Date(x.completedAt), fmt)}</dd></>}
            {series && <><dt>{t(`${PT}.detail.series`)}</dt><dd data-testid="task-series">{summary(series)}{x.detached && <p className="st-small st-muted">{t(`${PT}.detail.detachedNote`)}</p>}</dd></>}
          </dl>
        </Card>
        <Card title={t(`${PT}.detail.description`)} headingLevel={2}>
          <p className="pc-pre">{x.description || <span className="st-muted">{t(`${PT}.detail.noDescription`)}</span>}</p>
        </Card>
        <Card title={t('product.student.library.attach.title')} headingLevel={2}>
          <LinkedFiles data={data} kind="task" targetId={x.id} />
        </Card>
        {/* Phase 8A: the task's reminders (replaces the 3B "later" notice) */}
        <ItemReminders target={{ kind: 'task', id: x.id }} />
      </div>
      <TaskForm open={editing} onClose={() => setEditing(false)} data={data} task={x} />
      <DeleteItem open={deleting} onClose={() => setDeleting(false)} kind="task" item={x} data={data} onDone={() => { window.location.hash = appHref('tasks'); }}
        onSoftInstead={x.archivedAt ? undefined : () => { void archive(true); }} softLabel={t(`${PT}.delete.archiveInstead`)} />
    </div>
  );
}

/** #app/tasks · #app/tasks/:id */
export function TasksPages({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t } = useApp();
  const { space } = useSpace();
  if (rest[0]) return <TaskDetail id={rest[0]} data={data} />;
  return (
    <>
      <PageHeader title={t('student.nav.tasks')} description={t(`${PT}.desc`)} />
      <TaskList key={space.tasksView} data={data} initialWhen={space.tasksView} />
    </>
  );
}

