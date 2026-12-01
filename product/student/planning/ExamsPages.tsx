import { LinkedFiles } from '../library/parts';
import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Progress, Select } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { ItemReminders } from '../notify/parts';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber, formatPercent } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/useNow';
import { PageHeader } from '../../../src/features/app/common';
import { AskBar, examAsk } from '../assistant/AskBar';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { ConfirmDelete } from '../courses/parts';
import { deleteExam, type AcademicData, type Exam } from '../courses/api';
import { CourseDot, HowComputed, formatWhen } from '../schedule/parts';
import { examPhase, examPrep, filterExams, type ExamWhen } from './model';
import { ExamForm, PX, ReadinessSelect, examDurationText, useCountdown, useExamName } from './parts';
import { TaskList } from './TasksPages';
import { StartFocusLink } from '../focus/parts';

function Crumbs({ here }: { here: string }) {
  const { t } = useApp();
  return (
    <nav aria-label={t('student.common.breadcrumb')} className="st-crumbs">
      <a href={appHref('exams')}>{t('student.nav.exams')}</a> <Icon name="chevronNext" size={14} /> <span aria-current="page">{here}</span>
    </nav>
  );
}

/** Preparation of an exam: the share of its preparation tasks that are done (or a clear "none"). */
export function PrepProgress({ data, exam }: { data: AcademicData; exam: Exam }) {
  const { t, fmt } = useApp();
  const p = examPrep(data.tasks, exam.id);
  if (p.ratio === null) return <p className="st-small st-muted" data-testid="exam-prep" data-ratio="">{t(`${PX}.prep.none`)}</p>;
  return (
    <div data-testid="exam-prep" data-ratio={p.ratio.toFixed(4)}>
      <Progress value={p.ratio * 100} label={t(`${PX}.prep.label`)} valueText={`${formatPercent(p.ratio, fmt)} · ${t(`${PX}.prep.value`, { done: formatNumber(p.done, fmt), total: formatNumber(p.total, fmt) })}`} />
    </div>
  );
}

/** One exam as a card: course, when, countdown, readiness and preparation. */
export function ExamCard({ x, data, now }: { x: Exam; data: AcademicData; now: Date }) {
  const { t, fmt } = useApp();
  const name = useExamName();
  const cd = useCountdown();
  const c = data.courses.find((k) => k.id === x.courseId);
  const phase = examPhase(x, now);
  const text = cd(x, now);
  return (
    <li className="st-exam pp-exam" data-exam={x.id} data-phase={phase}>
      <div className="st-exam-card__head">
        <a href={appHref('exams', x.id)} className="st-list__title">{name(x, data)}</a>
        <Badge tone={x.kind === 'final' ? 'danger' : x.kind === 'midterm' ? 'gold' : 'neutral'}>{t(`${PX}.kind.${x.kind}`)}</Badge>
      </div>
      <p className="st-small st-muted">{formatWhen(x.startsAt, fmt)} · <CourseDot c={c} />{x.location && <> · <bdi>{x.location}</bdi></>}</p>
      <p className={phase === 'upcoming' ? 'st-countdown num' : 'st-small st-muted'} data-testid="exam-countdown">
        <span aria-hidden="true">{text}</span><span className="visually-hidden">{t(`${PX}.countdown.sr`, { v: text })}</span>
      </p>
      <p className="st-small">{t(`${PX}.readiness.label`)}: {x.readiness === null ? <span className="st-muted">{t(`${PX}.readiness.none`)}</span> : formatPercent(x.readiness / 100, fmt)}</p>
      <PrepProgress data={data} exam={x} />
    </li>
  );
}

/** Exams with their filters (the exams page and a course's exams tab). */
export function ExamList({ data, courseId }: { data: AcademicData; courseId?: string }) {
  const { t, fmt } = useApp();
  const { writeReason } = useAcademic();
  const now = useNow(30000);
  const [when, setWhen] = useState<ExamWhen>('upcoming');
  const [course, setCourse] = useState(courseId ?? '');
  const [adding, setAdding] = useState(false);
  const scopeCourse = courseId ?? course;
  const shown = filterExams(data.exams, when, scopeCourse, now);
  const count = (w: ExamWhen) => filterExams(data.exams, w, scopeCourse, now).length;
  const n = (v: number) => formatNumber(v, fmt);
  const addReason = writeReason ?? (data.courses.some((c) => !c.archivedAt) ? undefined : t(`${PX}.needCourse`));
  const any = data.exams.some((x) => !courseId || x.courseId === courseId);
  return (
    <div className="st-stack" data-testid="exam-list">
      <div className="pc-actions">
        <Button icon="plus" variant={courseId ? 'secondary' : 'primary'} disabledReason={addReason} onClick={() => setAdding(true)} data-testid="add-exam">{t(courseId ? `${PX}.courseTab.add` : `${PX}.add`)}</Button>
      </div>
      <div className="st-filters">
        <Select name="exam-when" label={t(`${PX}.filters.when`)} value={when} onChange={(e: ChangeEvent<HTMLSelectElement>) => setWhen(e.target.value as ExamWhen)}
          options={(['upcoming', 'past', 'all'] as const).map((w) => ({ value: w, label: `${t(`${PX}.when.${w}`)} (${n(count(w))})` }))} />
        {!courseId && (
          <Select name="exam-course-filter" label={t(`${PX}.filters.course`)} value={course} placeholder={t('student.common.allCourses')}
            options={data.courses.map((c) => ({ value: c.id, label: c.name }))} onChange={(e: ChangeEvent<HTMLSelectElement>) => setCourse(e.target.value)} />
        )}
      </div>
      <p className="visually-hidden" role="status">{t(`${PX}.count`, { n: n(shown.length) })}</p>
      {shown.length === 0
        ? (any ? <EmptyState icon="flag" title={t(`${PX}.noMatch`)} /> : <EmptyState icon="flag" title={t(`${PX}.empty.title`)} description={t(`${PX}.empty.desc`)} />)
        : <ul className="st-list pp-exams" aria-label={t(`${PX}.listLabel`, { n: n(shown.length) })}>{shown.map((x) => <ExamCard key={x.id} x={x} data={data} now={now} />)}</ul>}
      <ExamForm open={adding} onClose={() => setAdding(false)} data={data} courseId={courseId ?? (course || undefined)} />
    </div>
  );
}

function ExamDetail({ id, data }: { id: string; data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const now = useNow(30000);
  const name = useExamName();
  const cd = useCountdown();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const x = data.exams.find((k) => k.id === id);
  if (!x) {
    return (
      <>
        <Crumbs here={t(`${PX}.detail.notFound`)} />
        <PageHeader title={t(`${PX}.detail.notFound`)} />
        <EmptyState icon="flag" title={t(`${PX}.detail.notFoundDesc`)}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('exams')}><span className="ui-btn__label">{t(`${PX}.detail.back`)}</span></a>} />
      </>
    );
  }
  const c = data.courses.find((k) => k.id === x.courseId);
  const title = name(x, data);
  const phase = examPhase(x, now);
  const none = t(`${PX}.detail.none`);
  const text = cd(x, now);
  return (
    <div data-exam-page={x.id}>
      <Crumbs here={title} />
      <PageHeader title={title} badge={<Badge tone={x.kind === 'final' ? 'danger' : x.kind === 'midterm' ? 'gold' : 'neutral'}>{t(`${PX}.kind.${x.kind}`)}</Badge>}
        description={<>{formatWhen(x.startsAt, fmt)} · <CourseDot c={c} /></>}
        actions={<div className="pc-actions">
          <StartFocusLink kind="exam" id={x.id} />
          <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('review', 'exam', x.id)} data-testid="exam-review-link"><span className="ui-btn__label">{t('product.student.review.quiz.exam.open')}</span></a>
          <Button icon="edit" disabledReason={writeReason} onClick={() => setEditing(true)} data-testid="edit-exam">{t(`${PX}.detail.edit`)}</Button>
          <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDeleting(true)} data-testid="delete-exam">{t(`${PX}.detail.delete`)}</Button>
        </div>} />
      {phase === 'upcoming' && <AskBar items={examAsk(t, title, c?.name ?? '', formatWhen(x.startsAt, fmt), x.courseId)} />}
      <p className={phase === 'upcoming' ? 'st-countdown num' : 'pc-banner'} data-testid="exam-countdown" data-phase={phase}>
        <span aria-hidden="true">{text}</span><span className="visually-hidden">{t(`${PX}.countdown.sr`, { v: text })}</span>
      </p>
      <div className="st-grid">
        <Card title={t(`${PX}.detail.info`)} headingLevel={2}>
          <dl className="st-dl" data-testid="exam-info">
            <dt>{t(`${PX}.detail.course`)}</dt><dd>{c ? <a href={appHref('courses', c.id, 'exams')}>{c.name}</a> : none}</dd>
            <dt>{t(`${PX}.detail.when`)}</dt><dd>{formatWhen(x.startsAt, fmt)}</dd>
            <dt>{t(`${PX}.detail.duration`)}</dt><dd>{examDurationText(x, t, fmt)}</dd>
            <dt>{t(`${PX}.detail.location`)}</dt><dd>{x.location ? <bdi>{x.location}</bdi> : none}</dd>
            <dt>{t(`${PX}.detail.topics`)}</dt><dd className="pc-pre">{x.topics || <span className="st-muted">{t(`${PX}.detail.noTopics`)}</span>}</dd>
          </dl>
        </Card>
        <Card title={t(`${PX}.prep.title`)} headingLevel={2}>
          <div className="st-stack">
            <ReadinessSelect exam={x} />
            <PrepProgress data={data} exam={x} />
            <HowComputed text={t(`${PX}.prep.how`)} />
            <h3 className="st-section__title">{t(`${PX}.detail.prepPlan`)}</h3>
            <p className="pc-pre">{x.prepPlan || <span className="st-muted">{t(`${PX}.detail.noPlan`)}</span>}</p>
          </div>
        </Card>
        <Card title={t(`${PX}.detail.notes`)} headingLevel={2}>
          <p className="pc-pre">{x.notes || <span className="st-muted">{t(`${PX}.detail.noNotes`)}</span>}</p>
        </Card>
        <Card title={t('product.student.library.attach.title')} headingLevel={2}>
          <LinkedFiles data={data} kind="exam" targetId={x.id} />
        </Card>
        {/* Phase 8A: the exam's reminders (replaces the 3B "later" notice) */}
        <ItemReminders target={{ kind: 'exam', id: x.id }} />
      </div>
      <section className="st-stack pp-section" aria-labelledby="exam-prep-tasks" data-testid="exam-prep-tasks">
        <h2 id="exam-prep-tasks" className="st-section__title">{t(`${PX}.prep.title`)}</h2>
        <TaskList data={data} examId={x.id} initialWhen="all" />
      </section>
      <ExamForm open={editing} onClose={() => setEditing(false)} data={data} exam={x} />
      <ConfirmDelete open={deleting} onClose={() => setDeleting(false)} title={t(`${PX}.delete.title`, { name: title })} description={t(`${PX}.delete.desc`)}
        onConfirm={async () => {
          const code = await act(() => deleteExam(x.id), t(`${PX}.toast.deleted`));
          if (!code) window.location.hash = appHref('exams');
          return !code;
        }} />
    </div>
  );
}

/** #app/exams · #app/exams/:id */
export function ExamsPages({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t } = useApp();
  if (rest[0]) return <ExamDetail id={rest[0]} data={data} />;
  return (
    <>
      <PageHeader title={t('student.nav.exams')} description={t(`${PX}.desc`)} />
      <ExamList data={data} />
    </>
  );
}
