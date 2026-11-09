import { useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Badge, Button, Card, IconButton, Progress, Switch } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { Icon } from '../../../components/icons/Icon';
import { useQuery } from '../../../services/data/DataGate';
import { useClock } from '../../../lib/clock';
import { addDaysKey, dayKey, daysBetweenKeys, startOfWeekKey, zonedParts } from '../../../lib/tz';
import { formatNumber, formatPercent } from '../../../lib/format';
import type { Course, StudentDataset } from '../../../services/data/types';
import { CourseTag, HowComputed, PageHeader, QueryView, SampleBadge, useWriteReason } from '../common';
import { DEFAULT_LAYOUT, useStudentPrefs, type WidgetId, type WidgetSlot } from '../state';
import { appHref } from '../nav';
import { countdown, dateLine, formatBytes, gradeText, relativeDay, timeOf } from '../when';

type Data = Pick<StudentDataset, 'profile' | 'semester' | 'courses' | 'lectures' | 'tasks' | 'exams' | 'gpa' | 'libraryFiles' | 'warnings' | 'motivation'>;

function useDashboardData() {
  return useQuery<Data>(async (r) => {
    const [profile, semester, courses, lectures, tasks, exams, gpa, libraryFiles, warnings, motivation] = await Promise.all([
      r.profile.get(), r.semesters.current(), r.courses.list(), r.lectures.list(), r.tasks.list(), r.exams.list(), r.grades.gpa(), r.library.files(), r.insights.warnings(), r.insights.motivation(),
    ]);
    return { profile, semester, courses, lectures, tasks, exams, gpa, libraryFiles, warnings, motivation };
  });
}

const courseOf = (courses: Course[], id: string | null) => courses.find((c) => c.id === id);

function Widget({ id, title, sample, children, action }: { id: WidgetId; title: string; sample?: boolean; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className={`st-widget st-widget--${id}`} data-widget={id} title={title} headingLevel={2} actions={<>{sample && <SampleBadge />}{action}</>}>
      {children}
    </Card>
  );
}

function Welcome({ d }: { d: Data }) {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const hour = zonedParts(now, settings.timeZone).hour;
  const greet = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  const date = dateLine(now, fmt, settings.showSecondaryCalendar);
  const { prefs } = useStudentPrefs();
  const first = d.profile.fullName.split(' ')[0];
  const week = d.semester ? Math.floor(daysBetweenKeys(d.semester.startsOn, dayKey(now, settings.timeZone)) / 7) + 1 : null;
  return (
    <Widget id="welcome" title={t(`student.home.greet.${greet}`, { name: first })}>
      <p className="st-welcome__date">{date.primary}{date.secondary && <span className="st-muted"> · {date.secondary}</span>}</p>
      {d.semester && week !== null && <p className="st-muted">{t('student.home.semesterWeek', { sem: d.semester.name, n: formatNumber(week, fmt) })}</p>}
      <p className="st-welcome__quote"><Icon name="spark" size={16} /> {prefs.motivation ?? d.motivation}</p>
    </Widget>
  );
}

function TodayLectures({ d }: { d: Data }) {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const today = dayKey(now, settings.timeZone);
  const list = d.lectures.filter((l) => dayKey(new Date(l.startsAt), settings.timeZone) === today).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const nextId = list.find((l) => new Date(l.startsAt) > now)?.id;
  return (
    <Widget id="today" title={t('student.home.today')} sample action={<a href={appHref('timetable')} className="st-link-sm">{t('student.home.toTimetable')}</a>}>
      {list.length === 0 ? <EmptyState icon="calendar" title={t('student.home.noLectures')} /> : (
        <ol className="st-timeline">
          {list.map((l) => {
            const c = courseOf(d.courses, l.courseId)!;
            const live = new Date(l.startsAt) <= now && now < new Date(l.endsAt);
            const done = new Date(l.endsAt) <= now;
            const state = live ? 'now' : l.id === nextId ? 'next' : done ? 'done' : 'later';
            return (
              <li key={l.id} className={`st-timeline__item is-${state}`}>
                <span className="st-timeline__time num">{timeOf(l.startsAt, fmt)} – {timeOf(l.endsAt, fmt)}</span>
                <a href={appHref('courses', c.id, 'lectures')} className="st-timeline__body">
                  <CourseTag name={c.name} tone={c.tone} />
                  <span className="st-muted st-small">{t('student.home.lectureN', { n: formatNumber(l.number, fmt), title: l.title })}</span>
                </a>
                {state !== 'later' && <Badge tone={state === 'now' ? 'success' : state === 'next' ? 'brand' : 'neutral'}>{t(`student.home.state.${state}`)}</Badge>}
              </li>
            );
          })}
        </ol>
      )}
    </Widget>
  );
}

function DueTasks({ d }: { d: Data }) {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const reason = useWriteReason();
  const open = d.tasks.filter((x) => x.status === 'open').sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const overdue = open.filter((x) => new Date(x.dueAt) < now);
  const shown = [...overdue, ...open.filter((x) => new Date(x.dueAt) >= now).slice(0, Math.max(0, 5 - overdue.length))];
  return (
    <Widget id="tasks" title={t('student.home.tasks')} sample action={<a href={appHref('tasks')} className="st-link-sm">{t('student.home.allTasks')}</a>}>
      {overdue.length > 0 && <p className="st-alert-line"><Icon name="alert" size={16} /> {t('student.home.overdue', { n: formatNumber(overdue.length, fmt) })}</p>}
      {shown.length === 0 ? <EmptyState icon="tasks" title={t('student.home.noTasks')} /> : (
        <ul className="st-list">
          {shown.map((x) => {
            const c = courseOf(d.courses, x.courseId);
            const late = new Date(x.dueAt) < now;
            return (
              <li key={x.id} className="st-list__row">
                <div className="st-list__main">
                  <p className="st-list__title">{x.title}</p>
                  <p className="st-small st-muted">{c ? <CourseTag name={c.name} tone={c.tone} /> : t('student.common.general')}</p>
                </div>
                <span className={late ? 'st-due is-late' : 'st-due'}>{relativeDay(x.dueAt, now, settings.timeZone, t, fmt)} · {timeOf(x.dueAt, fmt)}</span>
                <IconButton icon="check" label={t('student.tasks.markDone', { title: x.title })} disabledReason={reason} />
              </li>
            );
          })}
        </ul>
      )}
    </Widget>
  );
}

function UpcomingExams({ d }: { d: Data }) {
  const { t, fmt } = useApp();
  const { now } = useClock();
  const next = d.exams.filter((x) => new Date(x.startsAt) > now).sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, 2);
  return (
    <Widget id="exams" title={t('student.home.exams')} sample action={<a href={appHref('exams')} className="st-link-sm">{t('student.home.allExams')}</a>}>
      {next.length === 0 ? <EmptyState icon="flag" title={t('student.home.noExams')} /> : (
        <ul className="st-list">
          {next.map((x) => {
            const c = courseOf(d.courses, x.courseId)!;
            return (
              <li key={x.id} className="st-exam">
                <p className="st-list__title">{x.title} — <CourseTag name={c.name} tone={c.tone} /></p>
                <p className="st-countdown num">{countdown(x.startsAt, now, t, fmt)}</p>
                <Progress value={x.readinessSample * 100} label={t('student.exams.readiness')} valueText={formatPercent(x.readinessSample, fmt)} />
              </li>
            );
          })}
        </ul>
      )}
      <HowComputed text={t('student.how.readiness')} />
    </Widget>
  );
}

function WeekSummary({ d }: { d: Data }) {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const { prefs } = useStudentPrefs();
  const tz = settings.timeZone;
  const start = startOfWeekKey(dayKey(now, tz), prefs.weekStart);
  const end = addDaysKey(start, 6);
  const inWeek = (iso: string) => { const k = dayKey(new Date(iso), tz); return k >= start && k <= end; };
  const lectures = d.lectures.filter((l) => inWeek(l.startsAt));
  const hours = lectures.reduce((a, l) => a + (new Date(l.endsAt).getTime() - new Date(l.startsAt).getTime()) / 3600e3, 0);
  const past = lectures.filter((l) => new Date(l.endsAt) <= now);
  const attended = past.filter((l) => l.status === 'attended').length;
  const tasksWeek = d.tasks.filter((x) => inWeek(x.dueAt));
  const done = tasksWeek.filter((x) => x.status === 'done').length;
  return (
    <Widget id="week" title={t('student.home.week')} sample>
      <div className="st-stats">
        <div><span className="st-stats__v num">{formatNumber(hours, fmt, Number.isInteger(hours) ? 0 : 1)}</span><span className="st-stats__l">{t('student.home.weekHours')}</span></div>
        <div><span className="st-stats__v num">{formatNumber(attended, fmt)}/{formatNumber(past.length, fmt)}</span><span className="st-stats__l">{t('student.home.weekAttended')}</span></div>
        <div><span className="st-stats__v num">{formatNumber(done, fmt)}/{formatNumber(tasksWeek.length, fmt)}</span><span className="st-stats__l">{t('student.home.weekTasks')}</span></div>
      </div>
      <p className="st-small st-muted">{t('student.home.weekRange', { from: dateLine(new Date(`${start}T12:00:00Z`), { ...fmt, timeZone: 'UTC' }, false, 'short').primary, to: dateLine(new Date(`${end}T12:00:00Z`), { ...fmt, timeZone: 'UTC' }, false, 'short').primary })}</p>
      <HowComputed text={t('student.how.week')} />
    </Widget>
  );
}

function CourseProgress({ d }: { d: Data }) {
  const { t, fmt } = useApp();
  return (
    <Widget id="progress" title={t('student.home.progress')} sample action={<a href={appHref('progress')} className="st-link-sm">{t('student.home.toProgress')}</a>}>
      {d.courses.length === 0 ? <EmptyState icon="chart" title={t('student.home.noCourses')} /> : (
        <div className="st-stack">
          {d.courses.map((c) => <Progress key={c.id} value={c.progressSample * 100} label={c.name} valueText={formatPercent(c.progressSample, fmt)} />)}
        </div>
      )}
      <HowComputed text={t('student.how.progress')} />
    </Widget>
  );
}

function Gpa({ d }: { d: Data }) {
  const { t, fmt } = useApp();
  return (
    <Widget id="gpa" title={t('student.home.gpa')} sample action={<a href={appHref('grades')} className="st-link-sm">{t('student.home.toGrades')}</a>}>
      {!d.gpa ? <EmptyState icon="grad" title={t('student.home.noGpa')} /> : (
        <>
          <div className="st-stats">
            <div><span className="st-stats__v num">{gradeText(d.gpa.semester, d.gpa.scheme, fmt)}</span><span className="st-stats__l">{t('student.home.gpaSemester')}</span></div>
            <div><span className="st-stats__v num">{gradeText(d.gpa.cumulative, d.gpa.scheme, fmt)}</span><span className="st-stats__l">{t('student.home.gpaCumulative')}</span></div>
          </div>
          <p className="st-small st-muted">{t(`student.scheme.${d.gpa.scheme}`)}</p>
        </>
      )}
      <HowComputed text={t('student.how.gpa')} />
    </Widget>
  );
}

function RecentFiles({ d }: { d: Data }) {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const files = d.libraryFiles.filter((f) => new Date(f.addedAt) <= now).sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 5);
  return (
    <Widget id="files" title={t('student.home.files')} sample action={<a href={appHref('library')} className="st-link-sm">{t('student.home.toLibrary')}</a>}>
      {files.length === 0 ? <EmptyState icon="folder" title={t('student.home.noFiles')} /> : (
        <ul className="st-list">
          {files.map((f) => {
            const c = courseOf(d.courses, f.courseId)!;
            return (
              <li key={f.id} className="st-list__row">
                <Icon name="folder" size={18} />
                <div className="st-list__main">
                  <p className="st-list__title st-filename" dir="ltr">{f.name}</p>
                  <p className="st-small st-muted"><CourseTag name={c.name} tone={c.tone} /> · {formatBytes(f.sizeBytes, fmt, t)} · {relativeDay(f.addedAt, now, settings.timeZone, t, fmt)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="st-small st-muted">{t('student.home.filesNote')}</p>
    </Widget>
  );
}

function Warnings({ d }: { d: Data }) {
  const { t } = useApp();
  return (
    <Widget id="warnings" title={t('student.home.warnings')} sample>
      {d.warnings.length === 0 ? <EmptyState icon="shield" title={t('student.home.noWarnings')} /> : (
        <ul className="st-list">
          {d.warnings.map((w) => {
            const c = courseOf(d.courses, w.courseId)!;
            return (
              <li key={w.id} className="st-warning">
                <p className="st-list__title"><Icon name="alert" size={16} /> {w.title}</p>
                <p className="st-small">{w.evidence}</p>
                <a href={appHref('courses', c.id)} className="st-link-sm">{t('student.home.openCourse', { name: c.name })}</a>
              </li>
            );
          })}
        </ul>
      )}
      <HowComputed text={t('student.how.warnings')} />
    </Widget>
  );
}

const RENDER: Record<WidgetId, (d: Data) => ReactNode> = {
  welcome: (d) => <Welcome d={d} />, today: (d) => <TodayLectures d={d} />, tasks: (d) => <DueTasks d={d} />, exams: (d) => <UpcomingExams d={d} />,
  week: (d) => <WeekSummary d={d} />, progress: (d) => <CourseProgress d={d} />, gpa: (d) => <Gpa d={d} />, files: (d) => <RecentFiles d={d} />, warnings: (d) => <Warnings d={d} />,
};

/** D-23 customisation (session only): show/hide and reorder widgets. Reused by "My space". */
export function DashboardCustomizer() {
  const { t } = useApp();
  const { prefs, setPrefs } = useStudentPrefs();
  const { fmt } = useApp();
  const layout = prefs.layout;
  const [said, setSaid] = useState('');
  const move = (i: number, dir: -1 | 1) => {
    const next = [...layout];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setPrefs({ layout: next });
    setSaid(t('student.custom.moved', { name: t(`student.widgets.${next[j].id}`), n: formatNumber(j + 1, fmt), total: formatNumber(next.length, fmt) }));
  };
  const toggle = (id: WidgetId, v: boolean) => {
    setPrefs({ layout: layout.map((s) => (s.id === id ? { ...s, visible: v } : s)) });
    setSaid(t(v ? 'student.custom.shown' : 'student.custom.hidden', { name: t(`student.widgets.${id}`) }));
  };
  return (
    <div className="st-custom" data-testid="dashboard-customizer">
      <p className="st-small st-muted">{t('student.custom.note')}</p>
      <ol className="st-custom__list">
        {layout.map((s: WidgetSlot, i) => (
          <li key={s.id} className="st-custom__row" data-slot={s.id}>
            <Switch label={t(`student.widgets.${s.id}`)} checked={s.visible} onChange={(v) => toggle(s.id, v)} />
            <span className="st-custom__moves">
              <IconButton icon="chevronDown" className="st-rot-180" label={t('student.custom.up', { name: t(`student.widgets.${s.id}`) })}
                disabledReason={i === 0 ? t('student.custom.first') : undefined} onClick={() => move(i, -1)} />
              <IconButton icon="chevronDown" label={t('student.custom.down', { name: t(`student.widgets.${s.id}`) })}
                disabledReason={i === layout.length - 1 ? t('student.custom.last') : undefined} onClick={() => move(i, 1)} />
            </span>
          </li>
        ))}
      </ol>
      <Button size="sm" variant="ghost" onClick={() => { setPrefs({ layout: DEFAULT_LAYOUT }); setSaid(t('student.custom.wasReset')); }}>{t('student.custom.reset')}</Button>
      <p className="visually-hidden" aria-live="polite" data-testid="custom-live">{said}</p>
    </div>
  );
}

export function HomePage() {
  const { t } = useApp();
  const { prefs } = useStudentPrefs();
  const [customizing, setCustomizing] = useState(false);
  const q = useDashboardData();
  const visible = prefs.layout.filter((s) => s.visible);
  return (
    <div className="st-page" data-page="home">
      <PageHeader title={t('student.nav.home')} description={t('student.home.desc')}
        actions={<Button icon="settings" aria-expanded={customizing} onClick={() => setCustomizing((c) => !c)}>{t('student.custom.button')}</Button>} />
      {customizing && <Card title={t('student.custom.title')} headingLevel={2}><DashboardCustomizer /></Card>}
      <QueryView q={q} label={t('student.nav.home')} lines={6}>
        {(d) => (
          <>
            {d.courses.length === 0 && (
              <EmptyState icon="book" title={t('student.home.newTitle')} description={t('student.home.newDesc')} />
            )}
            {visible.length === 0
              ? <EmptyState icon="grid" title={t('student.custom.allHidden')} />
              : <div className="st-dashboard">{visible.map((s) => <div key={s.id} className={`st-dashboard__cell st-dashboard__cell--${s.id}`}>{RENDER[s.id](d)}</div>)}</div>}
          </>
        )}
      </QueryView>
    </div>
  );
}
