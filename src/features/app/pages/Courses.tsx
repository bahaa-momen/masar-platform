import { useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Button, Card, Progress, Select, Table, TextField } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { Icon } from '../../../components/icons/Icon';
import { useClock } from '../../../lib/clock';
import { formatDate, formatNumber, formatPercent } from '../../../lib/format';
import type { Course } from '../../../services/data/types';
import { HowComputed, PageHeader, QueryView, SampleBadge, useWriteReason } from '../common';
import { appHref } from '../nav';
import { RoutedTabs } from '../RoutedTabs';
import { useStudy, type StudyData } from '../useStudy';
import { formatBytes, gradeText, timeOf } from '../when';
import { ExamCards, LectureTable, TaskList } from './items';

const TABS = ['overview', 'lectures', 'tasks', 'exams', 'files', 'notes', 'grades'] as const;

function CourseCard({ c, d }: { c: Course; d: StudyData }) {
  const { t, fmt } = useApp();
  const { now } = useClock();
  const next = d.lectures.filter((l) => l.courseId === c.id && new Date(l.startsAt) > now).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const openTasks = d.tasks.filter((x) => x.courseId === c.id && x.status === 'open').length;
  return (
    <article className={`ui-card st-course-card st-tone--${c.tone}`} data-course={c.id}>
      <h3 className="ui-card__title"><a href={appHref('courses', c.id)} className="st-course-card__link">{c.name}</a></h3>
      <p className="st-small st-muted"><span dir="ltr" className="st-code">{c.code}</span> · {t('student.courses.credits', { n: formatNumber(c.credits, fmt) })}</p>
      <p className="st-small">{c.instructors.map((i) => i.displayName).join(t('student.common.listSep'))}</p>
      <Progress value={c.progressSample * 100} label={t('student.courses.progress')} valueText={formatPercent(c.progressSample, fmt)} />
      <p className="st-small st-muted">
        {next ? t('student.courses.next', { when: `${formatDate(new Date(next.startsAt), fmt, 'short')} ${timeOf(next.startsAt, fmt)}` }) : t('student.courses.noNext')}
        {' · '}{t('student.courses.openTasks', { n: formatNumber(openTasks, fmt) })}
      </p>
    </article>
  );
}

type Sort = 'name' | 'code' | 'progress' | 'credits';

export function CoursesPage() {
  const { t, fmt } = useApp();
  const reason = useWriteReason();
  const q = useStudy();
  const [term, setTerm] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  return (
    <div className="st-page" data-page="courses">
      <PageHeader title={t('student.nav.courses')} badge={<SampleBadge />} description={t('student.courses.desc')}
        actions={<Button icon="plus" variant="primary" disabledReason={reason}>{t('student.courses.add')}</Button>} />
      <QueryView q={q} label={t('student.nav.courses')} lines={6}>
        {(d) => {
          if (d.courses.length === 0) return <EmptyState icon="book" title={t('student.home.noCourses')} description={t('student.courses.emptyDesc')} />;
          const needle = term.trim().toLocaleLowerCase();
          const collator = new Intl.Collator(fmt.lang);
          const cmp = (a: Course, b: Course) => (sort === 'code' ? a.code.localeCompare(b.code) : sort === 'progress' ? b.progressSample - a.progressSample : sort === 'credits' ? b.credits - a.credits : collator.compare(a.name, b.name));
          const shown = d.courses.filter((c) => !needle || `${c.name} ${c.code} ${c.instructors.map((i) => i.displayName).join(' ')}`.toLocaleLowerCase().includes(needle)).sort(cmp);
          return (
          <>
            <div className="st-filters">
              <TextField label={t('student.courses.search')} type="search" value={term} onChange={(e: ChangeEvent<HTMLInputElement>) => setTerm(e.target.value)} />
              <Select label={t('student.courses.sort')} value={sort} onChange={(e: ChangeEvent<HTMLSelectElement>) => setSort(e.target.value as Sort)}
                options={(['name', 'code', 'progress', 'credits'] as Sort[]).map((k) => ({ value: k, label: t(`student.courses.sortBy.${k}`) }))} />
            </div>
            <p className="visually-hidden" role="status">{t('student.courses.count', { n: formatNumber(shown.length, fmt) })}</p>
            {shown.length === 0 && <EmptyState icon="search" title={t('student.search.none', { q: term.trim() })} />}
            {d.specializations.map((s) => {
              const list = shown.filter((c) => c.specializationId === s.id);
              if (!list.length) return null;
              return (
                <section key={s.id} className="st-section" aria-labelledby={`spec-${s.id}`}>
                  <h2 id={`spec-${s.id}`} className="st-section__title">{s.name}</h2>
                  <div className="st-grid">{list.map((c) => <CourseCard key={c.id} c={c} d={d} />)}</div>
                </section>
              );
            })}
          </>
          );
        }}
      </QueryView>
    </div>
  );
}

function Overview({ c, d }: { c: Course; d: StudyData }) {
  const { t, fmt } = useApp();
  const { now } = useClock();
  const next = d.lectures.filter((l) => l.courseId === c.id && new Date(l.startsAt) > now).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const exam = d.exams.filter((x) => x.courseId === c.id && new Date(x.startsAt) > now).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const past = d.lectures.filter((l) => l.courseId === c.id && l.status !== 'upcoming');
  const missed = past.filter((l) => l.status === 'missed' || l.status === 'backlog').length;
  return (
    <div className="st-grid">
      <Card title={t('student.course.summary')} actions={<SampleBadge />}>
        <Progress value={c.progressSample * 100} label={t('student.courses.progress')} valueText={formatPercent(c.progressSample, fmt)} />
        <div className="st-stats st-mt">
          <div><span className="st-stats__v num">{gradeText(c.gradeSample, d.profile.gradingScheme, fmt)}</span><span className="st-stats__l">{t('student.course.grade')}</span></div>
          <div><span className="st-stats__v num">{formatNumber(past.length - missed, fmt)}/{formatNumber(past.length, fmt)}</span><span className="st-stats__l">{t('student.course.attended')}</span></div>
        </div>
        <HowComputed text={t('student.how.progress')} />
      </Card>
      <Card title={t('student.course.upcoming')}>
        <p>{next ? t('student.courses.next', { when: `${formatDate(new Date(next.startsAt), fmt)} ${timeOf(next.startsAt, fmt)}` }) : t('student.courses.noNext')}</p>
        <p className="st-mt">{exam ? t('student.course.nextExam', { title: exam.title, when: formatDate(new Date(exam.startsAt), fmt) }) : t('student.exams.none')}</p>
      </Card>
      <Card title={t('student.course.instructors')}>
        <ul className="st-plain">{c.instructors.map((i) => <li key={i.displayName}><Icon name="user" size={16} /> {i.displayName}</li>)}</ul>
        <p className="st-small st-muted st-mt">{t('student.course.instructorNote')}</p>
      </Card>
    </div>
  );
}

function CourseDetail({ id, tab }: { id: string; tab?: string }) {
  const { t, fmt } = useApp();
  const reason = useWriteReason();
  const q = useStudy();
  return (
    <QueryView q={q} label={t('student.nav.courses')} lines={6}>
      {(d) => {
        const c = d.courses.find((k) => k.id === id);
        if (!c) {
          return (
            <div className="st-page" data-page="courses">
              <PageHeader title={t('student.course.notFound')} />
              <EmptyState icon="book" title={t('student.course.notFoundDesc')} action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('courses')}><span className="ui-btn__label">{t('student.course.back')}</span></a>} />
            </div>
          );
        }
        const lectures = d.lectures.filter((l) => l.courseId === c.id).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
        const tasks = d.tasks.filter((x) => x.courseId === c.id).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
        const exams = d.exams.filter((x) => x.courseId === c.id);
        const files = d.libraryFiles.filter((f) => f.courseId === c.id);
        const notes = d.notes.filter((n) => n.courseId === c.id);
        const grades = d.gradeItems.filter((g) => g.courseId === c.id);
        const content: Record<(typeof TABS)[number], ReactNode> = {
          overview: <Overview c={c} d={d} />,
          lectures: <LectureTable lectures={lectures} courses={d.courses} caption={t('student.course.lecturesCaption', { name: c.name })} showCourse={false} />,
          tasks: <TaskList tasks={tasks} courses={d.courses} showCourse={false} />,
          exams: <ExamCards exams={exams} courses={d.courses} />,
          files: files.length === 0 ? <EmptyState icon="folder" title={t('student.home.noFiles')} /> : (
            <>
              <ul className="st-list">{files.map((f) => (
                <li key={f.id} className="st-list__row"><Icon name="folder" size={18} /><span className="st-list__main st-filename" dir="ltr">{f.name}</span><span className="st-small st-muted">{formatBytes(f.sizeBytes, fmt, t)}</span></li>
              ))}</ul>
              <p className="st-small st-muted">{t('student.home.filesNote')}</p>
              <a className="st-link-sm" href={appHref('library', c.specializationId, c.id)}>{t('student.course.openLibrary')}</a>
            </>
          ),
          notes: (
            <div className="st-stack">
              <div><Button icon="plus" disabledReason={reason}>{t('student.quick.note')}</Button></div>
              {notes.length === 0 ? <EmptyState icon="edit" title={t('student.course.noNotes')} /> : notes.map((n) => (
                <Card key={n.id} title={n.title} meta={formatDate(new Date(n.updatedAt), fmt)}><p>{n.excerpt}</p></Card>
              ))}
            </div>
          ),
          grades: (
            <div className="st-stack">
              <Table caption={t('student.course.gradesCaption', { name: c.name })} rows={grades} rowKey={(g) => g.id}
                empty={<EmptyState icon="grad" title={t('student.course.noGrades')} />}
                columns={[
                  { key: 'i', header: t('student.course.item'), render: (g) => g.title },
                  { key: 'w', header: t('student.exams.weight'), numeric: true, render: (g) => formatPercent(g.weightPct / 100, fmt) },
                  { key: 's', header: t('student.course.score'), numeric: true, render: (g) => (g.score === null ? t('student.course.pending') : `${formatNumber(g.score, fmt, 1)} / ${formatNumber(g.maxScore, fmt)}`) },
                ]} />
              <p className="st-small st-muted">{t('student.grades.itemsAsIs')}</p>
            </div>
          ),
        };
        return (
          <div className="st-page" data-page="courses" data-course={c.id}>
            <nav aria-label={t('student.common.breadcrumb')} className="st-crumbs"><a href={appHref('courses')}>{t('student.nav.courses')}</a> <Icon name="chevronNext" size={14} /> <span aria-current="page">{c.name}</span></nav>
            <PageHeader title={c.name} badge={<SampleBadge />}
              description={<><span dir="ltr" className="st-code">{c.code}</span> · {t('student.courses.credits', { n: formatNumber(c.credits, fmt) })} · {c.instructors.map((i) => i.displayName).join(t('student.common.listSep'))}</>}
              actions={<Button icon="edit" disabledReason={reason}>{t('student.course.edit')}</Button>} />
            <RoutedTabs label={t('student.course.tabs')} selected={TABS.includes(tab as (typeof TABS)[number]) ? (tab as string) : 'overview'}
              hrefFor={(k) => (k === 'overview' ? appHref('courses', c.id) : appHref('courses', c.id, k))}
              items={TABS.map((k) => ({ id: k, label: t(`student.course.tab.${k}`), content: content[k] }))} />
          </div>
        );
      }}
    </QueryView>
  );
}

export function CoursesRoute({ rest }: { rest: string[] }) {
  return rest[0] ? <CourseDetail id={rest[0]} tab={rest[1]} /> : <CoursesPage />;
}

