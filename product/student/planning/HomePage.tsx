import type { ReactNode } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { useAuth } from '../../../src/services/auth';
import { Badge, Card, Progress } from '../../../src/components/ui';
import { EmptyState, PlannedNotice } from '../../../src/components/states';
import { Icon, type IconName } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber, formatPercent } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/useNow';
import { zonedParts } from '../../../src/lib/tz';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { semesterWeeks } from '../courses/model';
import type { AcademicData, Exam, Semester } from '../courses/api';
import { CourseDot, formatClock, useLectureName, useWeekStart } from '../schedule/parts';
import { ItemWatchLink, LectureLinks } from '../schedule/online';
import { activeCourse, courseProgress, lectureNumbers } from '../schedule/model';
import { daysOf, filterExams, homeSemester, homeTasks, isOverdue, todayLectures } from './model';
import { PT, PX, TaskDoneButton, useCountdown, useDueText, useExamName } from './parts';
import { useEventWhen } from './EventPage';
import { useFocus } from '../focus/FocusProvider';
import { GoalLine } from '../focus/FocusPages';
import { sessionsIn, totals, weekRange, activeSeconds } from '../focus/model';
import { F, useDuration } from '../focus/parts';
import { compare, itemsIn, weekOf } from '../planner/model';
import { ItemDoneButton, P as PL, useItemLabel, useMinutes } from '../planner/parts';
import { average, cumulative, defaultSystem, semesterLines, systemFor } from '../grades/model';
import { G, useScaleText } from '../grades/parts';
import { useInsights } from '../insights/InsightsPages';
import { I as IN, useInsightParams } from '../insights/parts';
import { viewOf } from '../insights/model';
import { AnnouncementBanner, HomeNotices } from '../notify/parts';

const H = 'product.student.home';

const WIDGET_ICON: Record<string, IconName> = { today: 'calendar', tasks: 'tasks', exams: 'flag', events: 'star', study: 'clock', plan: 'map', courses: 'book', grades: 'grad', insights: 'alert' };
function Widget({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  const icon = WIDGET_ICON[id];
  const head = icon ? <><span className={`pr-title-icon ${id === 'exams' || id === 'insights' ? 'pr-title-icon--gold' : ''}`}><Icon name={icon} size={18} /></span>{title}</> : title;
  return <Card className={`st-widget st-widget--${id}`} data-widget={id} title={head} headingLevel={2} actions={action}>{children}</Card>;
}
const More = ({ href, label }: { href: string; label: string }) => <a href={href} className="st-link-sm">{label}</a>;

/**
 * The real home page (plan §7): today's lectures and events, tasks due soon and late ones, the
 * coming exams and the current courses — all from the student's own data. Widgets of later phases
 * are shown locked with their phase (customising 8C; Phase 8A made the notifications real: the
 * running announcements on top and the latest unread notifications next to the locked widget). Phase 4A adds the
 * real study-hours widget (finished sessions of today and this week against the student's goals).
 */
export function HomePage({ data }: { data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { session } = useAuth();
  const { today } = useAcademic();
  const weekStart = useWeekStart();
  const now = useNow(30000);
  const tz = settings.timeZone;
  const lectureName = useLectureName();
  const due = useDueText();
  const examName = useExamName();
  const cd = useCountdown();
  const eventWhen = useEventWhen();
  const n = (v: number) => formatNumber(v, fmt);
  const hour = zonedParts(now, tz).hour;
  const greet = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  const first = (session?.user.fullName ?? '').trim().split(/\s+/)[0] ?? '';
  const sem = homeSemester(data.semesters, today);
  const weeks = sem ? semesterWeeks(sem, today) : null;
  const week = weeks ? weeks.current : null;
  const numbers = lectureNumbers(data.lectures);
  const lectures = todayLectures(data.lectures, data.courses, today, tz, now);
  const events = data.events.filter((e) => daysOf(e.startsAt, e.endsAt, e.allDay ? e.timeZone : tz).includes(today)).sort((a, b) => Number(!a.allDay) - Number(!b.allDay) || a.startsAt.localeCompare(b.startsAt));
  const tasks = homeTasks(data.tasks, { now, today, weekStart, zone: tz });
  const exams = filterExams(data.exams, 'upcoming', '', now).filter((x) => !data.courses.find((c) => c.id === x.courseId)?.archivedAt).slice(0, 3);
  const courses = sem ? data.courses.filter((c) => c.semesterId === sem.id && activeCourse(c)) : [];
  const course = (id: string | null) => data.courses.find((c) => c.id === id);

  if (!data.semesters.length) {
    return (
      <>
        <PageHeader title={first ? t(`student.home.greet.${greet}`, { name: first }) : t('student.nav.home')} description={t(`${H}.desc`)} />
        <AnnouncementBanner />
        <EmptyState icon="grad" title={t(`${H}.start.title`)} description={t(`${H}.start.desc`)}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('courses', 'semesters')} data-testid="home-start"><span className="ui-btn__label">{t(`${H}.start.action`)}</span></a>} />
        <LockedWidgets />
      </>
    );
  }
  return (
    <>
      <PageHeader title={first ? t(`student.home.greet.${greet}`, { name: first }) : t('student.nav.home')}
        badge={sem && weeks && weeks.current !== null ? <span className="pr-week-chip" data-testid="home-week-chip" data-week={weeks.current} data-total={weeks.total}>{t(`${H}.weekChip`, { n: n(weeks.current), total: n(weeks.total) })}</span> : undefined}
        description={<>{formatDate(now, fmt)}{sem && week !== null && <> · {t('student.home.semesterWeek', { sem: sem.name, n: n(week) })}</>}</>} />
      <AnnouncementBanner />
      <HomeStats data={data} lectures={lectures.filter((x) => !x.l.cancelledAt).length} overdue={tasks.overdue} exam={exams[0]} />
      <nav className="pc-actions pp-quick" aria-label={t(`${H}.quickLabel`)}>
        <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('tasks')}><Icon name="tasks" size={16} /><span className="ui-btn__label">{t('student.nav.tasks')}</span></a>
        <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('exams')}><Icon name="flag" size={16} /><span className="ui-btn__label">{t('student.nav.exams')}</span></a>
        <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('calendar')}><Icon name="calendar" size={16} /><span className="ui-btn__label">{t('student.nav.calendar')}</span></a>
      </nav>
      <div className="st-dashboard" data-testid="home-dashboard">
        <div className="st-dashboard__cell">
          <Widget id="today" title={t('student.home.today')} action={<More href={appHref('timetable')} label={t('student.home.toTimetable')} />}>
            {lectures.length === 0 ? <EmptyState icon="calendar" title={t('student.home.noLectures')} /> : (
              <ol className="st-timeline" data-testid="home-lectures">
                {lectures.map(({ l, state }) => (
                  <li key={l.id} className={`st-timeline__item is-${state} ${l.cancelledAt ? 'is-cancelled' : ''}`} data-lecture={l.id} data-state={state}>
                    <span className="st-timeline__time num">{formatClock(l.startsAt, fmt)}</span>
                    <a href={appHref('lectures', l.id)} className="st-timeline__body">
                      <CourseDot c={course(l.courseId)} />
                      <span className="st-muted st-small">{lectureName(l, numbers.get(l.id))}</span>
                    </a>
                    {l.cancelledAt ? <Badge tone="danger">{t('product.student.lectures.cancelled')}</Badge>
                      : state !== 'later' && <Badge tone={state === 'now' ? 'success' : state === 'next' ? 'brand' : 'neutral'}>{t(`student.home.state.${state}`)}</Badge>}
                    <LectureLinks l={l} now={now} />
                  </li>
                ))}
              </ol>
            )}
          </Widget>
        </div>
        <div className="st-dashboard__cell">
          <Widget id="tasks" title={t('student.home.tasks')} action={<More href={appHref('tasks')} label={t('student.home.allTasks')} />}>
            {tasks.overdue > 0 && <p className="st-alert-line" data-testid="home-overdue" data-count={tasks.overdue}><Icon name="alert" size={16} /> {t('student.home.overdue', { n: n(tasks.overdue) })}</p>}
            {tasks.list.length === 0 ? <EmptyState icon="tasks" title={t('student.home.noTasks')} /> : (
              <ul className="st-list" data-testid="home-tasks">
                {tasks.list.map((x) => (
                  <li key={x.id} className="st-list__row" data-task={x.id}>
                    <TaskDoneButton task={x} />
                    <div className="st-list__main">
                      <a href={appHref('tasks', x.id)} className="st-list__title">{x.title}</a>
                      <p className="st-small st-muted">{x.courseId ? <CourseDot c={course(x.courseId)} /> : t('product.student.planning.noCourse')}</p>
                    </div>
                    <span className={isOverdue(x, now) ? 'st-due is-late' : 'st-due'}>{due(x)}</span>
                  </li>
                ))}
              </ul>
            )}
            {tasks.more > 0 && <p className="st-small st-muted">{t(`${H}.more`, { n: n(tasks.more) })}</p>}
          </Widget>
        </div>
        <div className="st-dashboard__cell">
          <Widget id="exams" title={t('student.home.exams')} action={<More href={appHref('exams')} label={t('student.home.allExams')} />}>
            {exams.length === 0 ? <EmptyState icon="flag" title={t('student.home.noExams')} /> : (
              <ul className="st-list" data-testid="home-exams">
                {exams.map((x) => {
                  const text = cd(x, now);
                  return (
                    <li key={x.id} className="st-exam" data-exam={x.id}>
                      <a href={appHref('exams', x.id)} className="st-list__title">{examName(x, data)}</a>
                      <p className="st-countdown num"><span aria-hidden="true">{text}</span><span className="visually-hidden">{t(`${PX}.countdown.sr`, { v: text })}</span></p>
                      {x.readiness !== null && <Progress value={x.readiness} label={t(`${PX}.readiness.label`)} valueText={formatPercent(x.readiness / 100, fmt)} />}
                    </li>
                  );
                })}
              </ul>
            )}
          </Widget>
        </div>
        <div className="st-dashboard__cell">
          <Widget id="events" title={t(`${H}.events`)} action={<More href={appHref('calendar', 'day', today)} label={t(`${H}.toCalendar`)} />}>
            {events.length === 0 ? <EmptyState icon="calendar" title={t(`${H}.noEvents`)} /> : (
              <ul className="st-list" data-testid="home-events">
                {events.map((e) => (
                  <li key={e.id} className="st-list__row" data-event={e.id}>
                    <Icon name={e.kind === 'milestone' ? 'star' : 'calendar'} size={16} />
                    <div className="st-list__main">
                      <a href={appHref('calendar', 'event', e.id)} className={`st-list__title ${e.cancelledAt ? 'is-done' : ''}`}>{e.title}</a>
                      <p className="st-small st-muted">{eventWhen(e)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Widget>
        </div>
        <div className="st-dashboard__cell">
          <StudyWidget data={data} />
        </div>
        <div className="st-dashboard__cell">
          <PlanWidget data={data} />
        </div>
        <div className="st-dashboard__cell">
          <GradesWidget data={data} sem={sem ?? null} />
        </div>
        <div className="st-dashboard__cell">
          <InsightsWidget data={data} />
        </div>
        <div className="st-dashboard__cell">
          <Widget id="courses" title={t(`${H}.courses`)} action={<More href={appHref('courses')} label={t(`${H}.toCourses`)} />}>
            {!sem ? <EmptyState icon="book" title={t(`${H}.noSemester`)} /> : courses.length === 0 ? <EmptyState icon="book" title={t(`${H}.noCourses`)} /> : (
              <ul className="st-list" data-testid="home-courses">
                {courses.map((c) => {
                  const p = courseProgress(data.lectures, c.id, now);
                  const open = data.tasks.filter((x) => x.courseId === c.id && x.status !== 'done' && !x.archivedAt).length;
                  return (
                    <li key={c.id} className="st-list__row" data-course={c.id}>
                      <div className="st-list__main">
                        <a href={appHref('courses', c.id)} className="st-list__title"><CourseDot c={c} /></a>
                        {p.ratio === null
                          ? <p className="st-small st-muted">{t('product.student.schedule.progress.noneShort')}</p>
                          : <Progress value={p.ratio * 100} label={t('product.student.schedule.progress.label')} valueText={`${formatPercent(p.ratio, fmt)} · ${t('product.student.schedule.progress.value', { done: n(p.done), passed: n(p.passed) })}`} />}
                      </div>
                      {open > 0 && <a href={appHref('courses', c.id, 'tasks')} className="st-small"><Badge tone="neutral">{`${n(open)} · ${t(`${PT}.when.open`)}`}</Badge></a>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Widget>
        </div>
      </div>
      <LockedWidgets />
    </>
  );
}

/**
 * Design phase: the four numbers under the green header (today's lectures, late tasks, the next
 * exam, this week's study time). Each one is a link to its section; all come from the same data
 * and rules as the widgets below (no new calculation).
 */
function HomeStats({ data, lectures, overdue, exam }: { data: AcademicData; lectures: number; overdue: number; exam: Exam | undefined }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const focus = useFocus();
  const weekStart = useWeekStart();
  const dur = useDuration();
  const examName = useExamName();
  const cd = useCountdown();
  const now = useNow(30000);
  const n = (v: number) => formatNumber(v, fmt);
  const wk = weekRange(today, weekStart);
  const studied = totals(sessionsIn(data.sessions, wk.from, wk.to, settings.timeZone)).seconds;
  const goal = focus.settings.weeklyGoalMinutes ?? 0;
  const S = `${H}.stats`;
  const items: Array<{ id: string; icon: IconName; tone?: 'gold' | 'danger'; on?: boolean; href: string; label: string; value: string; sub?: string; raw: number | string }> = [
    { id: 'lectures', icon: 'grad', href: appHref('timetable'), label: t(`${S}.lectures`), value: n(lectures), raw: lectures },
    { id: 'overdue', icon: 'alert', tone: 'danger', on: overdue > 0, href: appHref('tasks'), label: t(`${S}.overdue`), value: n(overdue), raw: overdue },
    exam
      ? { id: 'exam', icon: 'flag', tone: 'gold', href: appHref('exams', exam.id), label: t(`${S}.exam`), value: cd(exam, now), sub: examName(exam, data), raw: exam.id }
      : { id: 'exam', icon: 'flag', tone: 'gold', href: appHref('exams'), label: t(`${S}.exam`), value: '—', sub: t(`${S}.noExam`), raw: '' },
    { id: 'study', icon: 'clock', href: appHref('focus'), label: t(`${S}.study`), value: dur(studied), sub: goal > 0 ? t(`${S}.goal`, { v: dur(goal * 60) }) : undefined, raw: studied },
  ];
  return (
    <ul className="pr-stats" aria-label={t(`${S}.label`)} data-testid="home-stats">
      {items.map((x) => (
        <li key={x.id}>
          <a href={x.href} className={`pr-stat ${x.tone ? `pr-stat--${x.tone}` : ''} ${x.on ? 'is-on' : ''}`} data-testid={`home-stat-${x.id}`} data-value={x.raw}>
            <span className="pr-stat__icon"><Icon name={x.icon} size={20} /></span>
            <span className="pr-stat__text">
              <span className="pr-stat__label">{x.label}</span>
              <span className="pr-stat__value num">{x.value}</span>
              {x.sub && <span className="pr-stat__sub">{x.sub}</span>}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Phase 4A: study hours of today and this week (finished sessions), and the running session if any. */
function StudyWidget({ data }: { data: AcademicData }) {
  const { t, settings } = useApp();
  const { today } = useAcademic();
  const focus = useFocus();
  const weekStart = useWeekStart();
  const dur = useDuration();
  const tz = settings.timeZone;
  const wk = weekRange(today, weekStart);
  const open = focus.open;
  return (
    <Widget id="study" title={t(`${F}.home.title`)} action={<More href={appHref('focus')} label={t(`${F}.home.open`)} />}>
      <div className="st-stack" data-testid="home-study">
        {open && (
          <p className="st-small" data-testid="home-study-running">
            <Icon name="clock" size={16} /> <a href={appHref('focus')}>{t(`${F}.home.running`, { v: dur(activeSeconds(open.session, open.pauses, focus.now)) })}</a>
          </p>
        )}
        <GoalLine id="home-day" label={t(`${F}.today.today`)} seconds={totals(sessionsIn(data.sessions, today, today, tz)).seconds} goal={focus.settings.dailyGoalMinutes} />
        <GoalLine id="home-week" label={t(`${F}.today.week`)} seconds={totals(sessionsIn(data.sessions, wk.from, wk.to, tz)).seconds} goal={focus.settings.weeklyGoalMinutes} />
        {!open && <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('focus')} data-testid="home-study-start"><Icon name="play" size={16} /><span className="ui-btn__label">{t(`${F}.home.start`)}</span></a>}
      </div>
    </Widget>
  );
}

/** Phase 4B: today's plan items (mark them done here) and the week's planned vs actual time. */
function PlanWidget({ data }: { data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const weekStart = useWeekStart();
  const dur = useDuration();
  const mins = useMinutes();
  const label = useItemLabel(data);
  const week = weekOf(today, weekStart);
  const list = itemsIn(data.items, { from: today, to: today }).filter((i) => i.status !== 'carried');
  const c = compare(data.items, data.sessions, week, settings.timeZone).total;
  const n = (v: number) => formatNumber(v, fmt);
  return (
    <Widget id="plan" title={t(`${PL}.home.title`)} action={<More href={appHref('planner', 'week')} label={t(`${PL}.home.open`)} />}>
      <div className="st-stack" data-testid="home-plan" data-planned={c.plannedMinutes} data-actual={c.actualSeconds}>
        {list.length === 0 ? <p className="st-small st-muted">{t(`${PL}.home.empty`)}</p> : (
          <ul className="st-list pl-home-items" data-testid="home-plan-items">
            {list.map((i) => (
              <li key={i.id} className="st-list__row" data-item={i.id} data-status={i.status}>
                <ItemDoneButton i={i} label={label.title(i)} />
                <div className="st-list__main">
                  <p className={`st-list__title ${i.status === 'done' ? 'is-done' : ''}`}>{label.title(i)}</p>
                  <p className="st-small st-muted">{mins(i.plannedMinutes)}</p>
                </div>
                <ItemWatchLink i={i} data={data} />
              </li>
            ))}
          </ul>
        )}
        {c.itemsTotal > 0 && <p className="st-small" data-testid="home-plan-week">{t(`${PL}.home.week`, { done: n(c.itemsDone), total: n(c.itemsTotal), planned: mins(c.plannedMinutes), actual: dur(c.actualSeconds) })}</p>}
      </div>
    </Widget>
  );
}

/** Phase 5A: the semester and cumulative averages (estimates labelled), from the grades rules. */
function GradesWidget({ data, sem }: { data: AcademicData; sem: Semester | null }) {
  const { t } = useApp();
  const scale = useScaleText();
  const sys = sem ? systemFor(sem, data.systems) : null;
  const avg = sem && sys ? average(semesterLines(data, sem.id, sys)) : null;
  const cu = cumulative(data);
  const def = defaultSystem(data.systems);
  return (
    <Widget id="grades" title={t(`${H}.grades.title`)} action={<More href={appHref('grades')} label={t(`${H}.grades.more`)} />}>
      {!data.systems.length ? <EmptyState icon="chart" title={t(`${H}.grades.noSystem`)} /> : (
        <dl className="st-dl" data-testid="home-grades" data-value={avg?.value ?? ''}>
          <dt>{sem ? t(`${H}.grades.semester`, { name: sem.name }) : t(`${H}.grades.semesterNone`)}</dt>
          <dd className="num">{scale(avg?.value ?? null, sys)} {avg?.estimated && <Badge tone="gold">{t(`${G}.kind.estimate`)}</Badge>}</dd>
          <dt>{t(`${H}.grades.cumulative`)}</dt>
          <dd className="num">{cu.status === 'ok' ? scale(cu.value, def) : '—'} {cu.status === 'ok' && cu.estimated && <Badge tone="gold">{t(`${G}.kind.estimate`)}</Badge>}</dd>
        </dl>
      )}
    </Widget>
  );
}

/** Phase 5B: the first three new warnings (titles only); the details and answers are on #app/progress. */
function InsightsWidget({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { ctx, list } = useInsights(data);
  const params = useInsightParams(data);
  const fresh = list.filter((i) => viewOf(i, data.responses, ctx.now).state === 'new');
  return (
    <Widget id="insights" title={t(`${H}.insights.title`)} action={<More href={appHref('progress')} label={t(`${H}.insights.more`)} />}>
      {fresh.length === 0 ? <EmptyState icon="check" title={t(`${H}.insights.none`)} /> : (
        <>
          <ul className="st-list" data-testid="home-insights" data-value={fresh.length}>
            {fresh.slice(0, 3).map((i) => (
              <li key={`${i.key}-${i.subject}`} data-insight={i.key}>
                <a href={appHref('progress')}>{t(`${IN}.rules.${i.key}.title`, params(i))}</a>
                {i.severity === 'high' && <> <Badge tone="danger">{t(`${IN}.severity.high`)}</Badge></>}
              </li>
            ))}
          </ul>
          {fresh.length > 3 && <p className="st-small st-muted">{t(`${H}.insights.moreN`, { n: formatNumber(fresh.length - 3, fmt) })}</p>}
        </>
      )}
    </Widget>
  );
}

function LockedWidgets() {
  const { t } = useApp();
  return (
    <>
      {/* Phase 8A: the latest unread notifications */}
      <div className="pp-section"><HomeNotices /></div>
      <section className="st-stack pp-section" aria-labelledby="home-locked" data-testid="home-locked">
        <h2 id="home-locked" className="st-section__title">{t(`${H}.locked.title`)}</h2>
        <div className="st-grid">
          <PlannedNotice title={t('product.student.courses.detail.plannedTitle', { n: '8' })} description={t(`${H}.locked.customize`)} />
        </div>
      </section>
    </>
  );
}
