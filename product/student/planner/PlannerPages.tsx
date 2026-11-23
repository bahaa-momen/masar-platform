import { useLayoutEffect, useState } from 'react';
import { HelpLink } from '../help/HelpPage';
import type { ChangeEvent, FormEvent, ReactNode } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Progress, Select, Stat, TextArea, Table } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber, formatPercent } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/useNow';
import { addDaysKey, noonOf } from '../../../src/lib/tz';
import { PageHeader } from '../../../src/features/app/common';
import { RoutedTabs } from '../../../src/features/app/RoutedTabs';
import { appHref } from '../../../src/features/app/nav';
import { AcademicProvider, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate, ConfirmDelete, formatCredits } from '../courses/parts';
import { creditTotal, defaultSemesterId, isIsoDate, semesterWeeks } from '../courses/model';
import {
  copyPlan, createPlan, deleteGoal, deleteItem, deletePlan, updateGoal, updatePlan,
  type AcademicData, type Goal, type PlanItem, type Semester, type WeekPlan,
} from '../courses/api';
import { activeCourse, courseProgress } from '../schedule/model';
import { CourseDot, HowComputed, useWeekStart } from '../schedule/parts';
import { formatShortDay, useCountdown, useDueText, useExamName } from '../planning/parts';
import { useDuration } from '../focus/parts';
import type { Range } from '../focus/model';
import {
  busiestWeeks, compare, goalProgress, inRange, itemActualSeconds, itemsIn, majorExams, planRatio, semesterCalendarWeeks, semesterMilestones,
  semesterStudySeconds, unfinished, upcomingDeadlines, weekDays, weekOf, workload, type CompareRow, type WeekLoad,
} from './model';
import { GpaGoals } from '../grades/parts';
import { ConfirmAction, GoalForm, ItemDoneButton, ItemForm, ItemStatusBadge, P, StartFromItem, useGoalValue, useItemLabel, useMinutes } from './parts';
import { TemplatesTab } from '../templates/TemplatesTab';
import { ItemKindBadge, RhythmTab, WeekDraftButton } from '../weekly/planParts';

const TABS = ['overview', 'week', 'rhythm', 'goals', 'compare', 'templates'] as const;
type Tab = (typeof TABS)[number];

/**
 * Phase 4B — the semester planner (§14): #app/planner (overview), #app/planner/week[/YYYY-MM-DD],
 * #app/planner/goals, #app/planner/compare. Everything shown is computed from the student's own
 * records; the plan changes only when the student acts (Q-17 a).
 */
export function ProductPlanner({ rest }: { rest: string[] }) {
  return (
    <AcademicProvider>
      <div className="st-page" data-page="planner" data-testid="product-planner">
        <AcademicGate>{(data) => <PlannerPages rest={rest} data={data} />}</AcademicGate>
      </div>
    </AcademicProvider>
  );
}

function PlannerPages({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t } = useApp();
  const { today } = useAcademic();
  const tab: Tab = (TABS as readonly string[]).includes(rest[0] ?? '') ? (rest[0] as Tab) : 'overview';
  const [semId, setSemId] = useState<string | null>(() => defaultSemesterId(data.semesters, today));
  const sem = data.semesters.find((s) => s.id === semId) ?? data.semesters.find((s) => s.id === defaultSemesterId(data.semesters, today)) ?? null;
  const weekAnchor = tab === 'week' && isIsoDate(rest[1] ?? '') ? (rest[1] as string) : today;
  const semPicker = sem && data.semesters.length > 1 ? (
    <div className="st-filters">
      <Select name="planner-semester" label={t(`${P}.semester`)} value={sem.id} onChange={(e: ChangeEvent<HTMLSelectElement>) => setSemId(e.target.value)}
        options={[...data.semesters].sort((a, b) => b.startsOn.localeCompare(a.startsOn)).map((s) => ({ value: s.id, label: s.name }))} />
    </div>
  ) : null;
  const needSem = (node: ReactNode) => (sem ? <>{semPicker}{node}</> : (
    <EmptyState icon="grad" title={t(`${P}.noSemester.title`)} description={t(`${P}.noSemester.desc`)}
      action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('courses', 'semesters')}><span className="ui-btn__label">{t(`${P}.noSemester.action`)}</span></a>} />
  ));
  return (
    <>
      <PageHeader title={t('student.nav.planner')} description={<>{t(`${P}.desc`)} <HelpLink topic="planner" /></>} />
      <RoutedTabs label={t(`${P}.tabs.label`)} selected={tab} hrefFor={(id) => (id === 'overview' ? appHref('planner') : appHref('planner', id))}
        items={[
          { id: 'overview', label: t(`${P}.tabs.overview`), content: needSem(sem && <Overview data={data} sem={sem} />) },
          { id: 'week', label: t(`${P}.tabs.week`), content: <WeekTab data={data} anchor={weekAnchor} /> },
          // Section L-2B: each course's weekly rhythm and her minutes per day
          { id: 'rhythm', label: t('product.student.weekly.plan.tab'), content: <RhythmTab data={data} /> },
          { id: 'goals', label: t(`${P}.tabs.goals`), content: needSem(sem && <GoalsTab data={data} sem={sem} />) },
          { id: 'compare', label: t(`${P}.tabs.compare`), content: needSem(sem && <CompareTab data={data} sem={sem} />) },
          // Phase 8B (Q-62 a): templates
          { id: 'templates', label: t('product.student.templates.tab'), content: <TemplatesTab data={data} /> },
        ]} />
    </>
  );
}

const rangeText = (r: Range, fmt: Parameters<typeof formatDate>[1], tz: string) => `${formatDate(noonOf(r.from, tz), fmt, 'short')} – ${formatDate(noonOf(r.to, tz), fmt, 'short')}`;

// ------------------------------------------------------------------ overview (§14 "semester overview")

function Overview({ data, sem }: { data: AcademicData; sem: Semester }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const weekStart = useWeekStart();
  const now = useNow(60000);
  const dur = useDuration();
  const mins = useMinutes();
  const due = useDueText();
  const examName = useExamName();
  const cd = useCountdown();
  const goalValue = useGoalValue();
  const tz = settings.timeZone;
  const n = (v: number) => formatNumber(v, fmt);
  const weeks = semesterWeeks(sem, today);
  const courses = data.courses.filter((c) => c.semesterId === sem.id && activeCourse(c));
  const course = (id: string | null) => data.courses.find((c) => c.id === id);
  const thisWeek = weekOf(today, weekStart);
  const cw = compare(data.items, data.sessions, thisWeek, tz).total;
  const goals = data.goals.filter((g) => g.semesterId === sem.id);
  const deadlines = upcomingDeadlines(data, sem, now, tz);
  const exams = majorExams(data, sem);
  const open = unfinished(data, sem, now, today, tz);
  const load = workload(data, sem, weekStart, today, tz);
  const busiest = new Set(busiestWeeks(load));
  const milestones = semesterMilestones(data, sem, tz);
  const ratio = planRatio(cw.plannedMinutes, cw.actualSeconds);
  return (
    <div className="st-stack" data-testid="planner-overview" data-semester={sem.id}>
      <div className="st-grid pl-stats" data-testid="planner-facts">
        <Stat label={t(`${P}.overview.week`)} value={weeks.current !== null ? t(`${P}.overview.weekOf`, { n: n(weeks.current), total: n(weeks.total) }) : t(`${P}.overview.phase.${today < sem.startsOn ? 'upcoming' : 'ended'}`)} />
        <Stat label={t(`${P}.overview.dates`)} value={rangeText({ from: sem.startsOn, to: sem.endsOn }, fmt, tz)} />
        <Stat label={t(`${P}.overview.courses`)} value={`${n(courses.length)} · ${t(`${P}.overview.credits`, { n: formatCredits(creditTotal(courses), fmt) })}`} />
        <Stat label={t(`${P}.overview.studied`)} value={dur(semesterStudySeconds(data.sessions, sem, tz))} />
      </div>

      <div className="st-grid">
        <Card title={t(`${P}.overview.thisWeek`)} headingLevel={2} actions={<a className="st-link-sm" href={appHref('planner', 'week')}>{t(`${P}.overview.toWeek`)}</a>}>
          <div className="st-stack" data-testid="overview-week" data-planned={cw.plannedMinutes} data-actual={cw.actualSeconds}>
            {cw.itemsTotal === 0 && cw.actualSeconds === 0
              ? <p className="st-small st-muted">{t(`${P}.overview.noWeekPlan`)}</p>
              : <>
                  <p>{t(`${P}.compare.line`, { planned: mins(cw.plannedMinutes), actual: dur(cw.actualSeconds) })}</p>
                  {ratio !== null && <Progress value={Math.min(1, ratio) * 100} label={t(`${P}.compare.ratioLabel`)} valueText={formatPercent(ratio, fmt)} />}
                  <p className="st-small st-muted">{t(`${P}.week.itemsDone`, { done: n(cw.itemsDone), total: n(cw.itemsTotal) })}</p>
                </>}
          </div>
        </Card>

        <Card title={t(`${P}.overview.goals`)} headingLevel={2} actions={<a className="st-link-sm" href={appHref('planner', 'goals')}>{t(`${P}.overview.toGoals`)}</a>}>
          {goals.length === 0 ? <p className="st-small st-muted">{t(`${P}.goals.empty.desc`)}</p> : (
            <ul className="st-list" data-testid="overview-goals">
              {goals.map((g) => {
                const p = goalProgress(g, data, sem, tz);
                const label = goalTitle(g, t, course(g.courseId)?.name);
                return (
                  <li key={g.id} className="pl-goal" data-goal={g.id} data-ratio={p.ratio === null ? '' : p.ratio.toFixed(4)}>
                    {g.kind === 'custom'
                      ? <p className="st-small">{p.done ? <Icon name="check" size={14} /> : null} {label} {p.done && <Badge tone="success">{t(`${P}.goal.done`)}</Badge>}</p>
                      : <Progress value={Math.min(1, p.ratio ?? 0) * 100} label={label} valueText={`${formatPercent(p.ratio ?? 0, fmt)} · ${goalValue(g, p.current)}`} tone={p.done ? 'gold' : 'brand'} />}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title={t(`${P}.overview.deadlines`)} headingLevel={2}>
          {deadlines.length === 0 ? <p className="st-small st-muted">{t(`${P}.overview.noDeadlines`)}</p> : (
            <ul className="st-list" data-testid="overview-deadlines">
              {deadlines.slice(0, 8).map((d) => {
                const task = d.kind === 'task' ? data.tasks.find((x) => x.id === d.id) : undefined;
                const exam = d.kind === 'exam' ? data.exams.find((x) => x.id === d.id) : undefined;
                return (
                  <li key={`${d.kind}-${d.id}`} className="st-list__row" data-kind={d.kind} data-id={d.id}>
                    <Icon name={d.kind === 'task' ? 'tasks' : 'flag'} size={16} />
                    <div className="st-list__main">
                      <a className="st-list__title" href={appHref(d.kind === 'task' ? 'tasks' : 'exams', d.id)}>{task ? task.title : exam ? examName(exam, data) : d.id}</a>
                      <p className="st-small st-muted">{d.courseId ? <CourseDot c={course(d.courseId)} /> : t('product.student.planning.noCourse')}</p>
                    </div>
                    <span className="st-small st-due">{task ? due(task) : formatShortDay(d.at, fmt)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {deadlines.length > 8 && <p className="st-small st-muted">{t(`${P}.overview.more`, { n: n(deadlines.length - 8) })}</p>}
        </Card>

        <Card title={t(`${P}.overview.exams`)} headingLevel={2}>
          {exams.length === 0 ? <p className="st-small st-muted">{t(`${P}.overview.noExams`)}</p> : (
            <ul className="st-list" data-testid="overview-exams">
              {exams.map((x) => {
                const past = new Date(x.startsAt).getTime() < now.getTime();
                return (
                  <li key={x.id} className={`st-list__row ${past ? 'is-done' : ''}`} data-exam={x.id}>
                    <Icon name="flag" size={16} />
                    <div className="st-list__main">
                      <a className="st-list__title" href={appHref('exams', x.id)}>{examName(x, data)}</a>
                      <p className="st-small st-muted">{formatShortDay(x.startsAt, fmt)}</p>
                    </div>
                    {!past && <span className="st-small num">{cd(x, now)}</span>}
                    {x.readiness !== null && <Badge tone="neutral">{t(`${P}.overview.readiness`, { v: formatPercent(x.readiness / 100, fmt) })}</Badge>}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title={t(`${P}.overview.open`)} headingLevel={2}>
          <ul className="st-list" data-testid="overview-open" data-overdue={open.overdueTasks} data-backlog={open.backlogLectures} data-items={open.openPastItems}>
            <li className="st-list__row"><Icon name="tasks" size={16} /><a className="st-list__main" href={appHref('tasks')}>{t(`${P}.overview.overdue`, { n: n(open.overdueTasks) })}</a></li>
            <li className="st-list__row"><Icon name="layers" size={16} /><a className="st-list__main" href={appHref('lectures')}>{t(`${P}.overview.backlog`, { n: n(open.backlogLectures) })}</a></li>
            <li className="st-list__row"><Icon name="map" size={16} /><span className="st-list__main">{t(`${P}.overview.openItems`, { n: n(open.openPastItems) })}</span></li>
          </ul>
        </Card>

        <Card title={t(`${P}.overview.milestones`)} headingLevel={2}>
          {milestones.length === 0 ? <p className="st-small st-muted">{t(`${P}.overview.noMilestones`)}</p> : (
            <ul className="st-list" data-testid="overview-milestones">
              {milestones.map((e) => (
                <li key={e.id} className="st-list__row" data-event={e.id}>
                  <Icon name="star" size={16} />
                  <a className="st-list__main st-list__title" href={appHref('calendar', 'event', e.id)}>{e.title}</a>
                  <span className="st-small">{formatShortDay(e.startsAt, fmt, e.allDay ? e.timeZone : tz)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="st-small st-muted">{t(`${P}.overview.milestonesHint`)}</p>
        </Card>
      </div>

      <Card title={t(`${P}.overview.byCourse`)} headingLevel={2}>
        {courses.length === 0 ? <p className="st-small st-muted">{t(`${P}.overview.noCourses`)}</p> : (
          <ul className="st-list" data-testid="overview-courses">
            {courses.map((c) => {
              const p = courseProgress(data.lectures, c.id, now);
              const tasks = data.tasks.filter((x) => x.courseId === c.id && !x.archivedAt);
              const done = tasks.filter((x) => x.status === 'done').length;
              return (
                <li key={c.id} className="st-list__row pl-course" data-course={c.id}>
                  <div className="st-list__main">
                    <a href={appHref('courses', c.id)} className="st-list__title"><CourseDot c={c} /></a>
                    {p.ratio === null
                      ? <p className="st-small st-muted">{t('product.student.schedule.progress.noneShort')}</p>
                      : <Progress value={p.ratio * 100} label={t('product.student.schedule.progress.label')} valueText={`${formatPercent(p.ratio, fmt)} · ${t('product.student.schedule.progress.value', { done: n(p.done), passed: n(p.passed) })}`} />}
                  </div>
                  <span className="st-small pl-course__facts">
                    <span>{t(`${P}.overview.tasksDone`, { done: n(done), total: n(tasks.length) })}</span>
                    <span data-testid="course-studied">{t(`${P}.overview.courseStudied`, { v: dur(semesterStudySeconds(data.sessions, sem, tz, c.id)) })}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title={t(`${P}.load.title`)} headingLevel={2}>
        <p className="st-small st-muted">{t(`${P}.load.desc`)}</p>
        <LoadBars load={load} busiest={busiest} />
        <HowComputed text={t(`${P}.how.load`)} />
      </Card>
    </div>
  );
}

const goalTitle = (g: Goal, t: (k: string, v?: Record<string, string>) => string, courseName?: string): string => {
  const base = g.title || t(`${P}.goal.kind.${g.kind}`);
  return courseName ? `${base} — ${courseName}` : base;
};

/** Q-17 (a): the load of each week of the semester, drawn as bars (tasks due + exams), with the numbers in words. */
function LoadBars({ load, busiest }: { load: WeekLoad[]; busiest: Set<string> }) {
  const { t, fmt, settings } = useApp();
  const mins = useMinutes();
  const dur = useDuration();
  const n = (v: number) => formatNumber(v, fmt);
  const max = Math.max(1, ...load.map((w) => w.tasksDue + w.exams));
  return (
    <ol className="pl-load" data-testid="planner-load">
      {load.map((w, i) => (
        <li key={w.from} className={`${w.current ? 'is-current' : ''} ${busiest.has(w.from) ? 'is-busiest' : ''}`} data-week={w.from}
          data-tasks={w.tasksDue} data-exams={w.exams} data-lectures={w.lectures} data-planned={w.plannedMinutes} data-actual={w.actualSeconds}>
          <span className="pl-load__label">
            <a href={appHref('planner', 'week', w.from)}>{t(`${P}.load.week`, { n: n(i + 1) })}</a>
            <span className="st-small st-muted"> {rangeText(w, fmt, settings.timeZone)}</span>
            {w.current && <Badge tone="brand">{t(`${P}.load.current`)}</Badge>}
            {busiest.has(w.from) && <Badge tone="warning">{t(`${P}.load.busiest`)}</Badge>}
          </span>
          <span className="pl-load__track" aria-hidden="true"><span className="pl-load__fill" style={{ inlineSize: `${((w.tasksDue + w.exams) / max) * 100}%` }} /></span>
          <span className="pl-load__value st-small">
            {t(`${P}.load.value`, { tasks: n(w.tasksDue), exams: n(w.exams), lectures: n(w.lectures) })}
            {(w.plannedMinutes > 0 || w.actualSeconds > 0) && <> · {t(`${P}.compare.short`, { planned: mins(w.plannedMinutes), actual: dur(w.actualSeconds) })}</>}
          </span>
        </li>
      ))}
    </ol>
  );
}

// ------------------------------------------------------------------ the weekly plan

function WeekTab({ data, anchor }: { data: AcademicData; anchor: string }) {
  const { t, fmt, settings } = useApp();
  const { today, act, writeReason } = useAcademic();
  const weekStart = useWeekStart();
  const mins = useMinutes();
  const dur = useDuration();
  const label = useItemLabel(data);
  const tz = settings.timeZone;
  const n = (v: number) => formatNumber(v, fmt);
  const week = weekOf(anchor, weekStart);
  const prev = weekOf(addDaysKey(week.from, -7), weekStart);
  const next = weekOf(addDaysKey(week.from, 7), weekStart);
  const overlaps = (p: WeekPlan, r: Range) => p.weekStart <= r.to && addDaysKey(p.weekStart, 6) >= r.from;
  const plan = data.plans.find((p) => p.weekStart === week.from) ?? data.plans.find((p) => overlaps(p, week)) ?? null;
  const prevPlan = data.plans.find((p) => p.weekStart === prev.from) ?? data.plans.find((p) => overlaps(p, prev)) ?? null;
  const items = itemsIn(data.items, week);
  const c = compare(data.items, data.sessions, week, tz);
  const ratio = planRatio(c.total.plannedMinutes, c.total.actualSeconds);
  const course = (id: string | null) => data.courses.find((x) => x.id === id);
  const [adding, setAdding] = useState<string | null>(null);
  const [editing, setEditing] = useState<PlanItem | null>(null);
  const [deleting, setDeleting] = useState<PlanItem | null>(null);
  const [tool, setTool] = useState<'copy' | 'carry' | 'clear' | null>(null);
  const prevCount = prevPlan ? data.items.filter((i) => i.planId === prevPlan.id).length : 0;
  const openCount = plan ? data.items.filter((i) => i.planId === plan.id && i.status === 'planned').length : 0;
  const nextStart = data.plans.find((p) => overlaps(p, next))?.weekStart ?? next.from;
  const isThisWeek = inRange(today, week);

  return (
    <div className="st-stack" data-testid="planner-week" data-week={week.from} data-plan={plan?.id ?? ''}>
      <div className="st-cal-bar">
        <div className="st-cal-nav">
          <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('planner', 'week', prev.from)} aria-label={t(`${P}.week.prev`)} data-testid="week-prev"><Icon name="chevronBack" size={16} /></a>
          <h2 className="st-cal-title" aria-live="polite" data-testid="week-title">{rangeText(week, fmt, tz)}</h2>
          <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('planner', 'week', next.from)} aria-label={t(`${P}.week.next`)} data-testid="week-next"><Icon name="chevronNext" size={16} /></a>
          {!isThisWeek && <a className="ui-btn ui-btn--ghost ui-btn--sm ui-btn-link" href={appHref('planner', 'week')}><span className="ui-btn__label">{t(`${P}.week.thisWeek`)}</span></a>}
        </div>
        <span className="pc-actions">
          <WeekDraftButton data={data} week={week} />
          <Button icon="plus" variant="primary" disabledReason={writeReason} onClick={() => setAdding(inRange(today, week) ? today : week.from)} data-testid="add-item">{t(`${P}.item.add`)}</Button>
        </span>
      </div>

      <Card title={t(`${P}.week.summary`)} headingLevel={2}>
        <div className="st-stack" data-testid="week-summary" data-planned={c.total.plannedMinutes} data-actual={c.total.actualSeconds} data-done={c.total.itemsDone} data-total={c.total.itemsTotal}>
          <p>{t(`${P}.compare.line`, { planned: mins(c.total.plannedMinutes), actual: dur(c.total.actualSeconds) })}</p>
          {ratio !== null && <Progress value={Math.min(1, ratio) * 100} label={t(`${P}.compare.ratioLabel`)} valueText={formatPercent(ratio, fmt)} />}
          <p className="st-small st-muted">{t(`${P}.week.itemsDone`, { done: n(c.total.itemsDone), total: n(c.total.itemsTotal) })}</p>
          <HowComputed text={t(`${P}.how.compare`)} />
        </div>
      </Card>

      <div className="pl-days" data-testid="week-days">
        {weekDays(week.from).map((day) => {
          const list = items.filter((i) => i.day === day);
          const planned = list.reduce((s, i) => s + i.plannedMinutes, 0);
          return (
            <section key={day} className={`pl-day ${day === today ? 'is-today' : ''}`} data-day={day} aria-labelledby={`pl-day-${day}`}>
              <header className="pl-day__head">
                <h3 id={`pl-day-${day}`} className="pl-day__title">{formatDate(noonOf(day, tz), fmt)}{day === today && <> <Badge tone="brand">{t('student.when.today')}</Badge></>}</h3>
                {planned > 0 && <span className="st-small st-muted">{mins(planned)}</span>}
              </header>
              {list.length === 0 ? <p className="st-small st-muted">{t(`${P}.week.emptyDay`)}</p> : (
                <ul className="st-list">
                  {list.map((i) => {
                    const text = label.title(i);
                    const actual = itemActualSeconds(data.sessions, i.id);
                    const link = i.title ? label.link(i) : null;
                    return (
                      <li key={i.id} className={`st-list__row pl-item is-${i.status}`} data-item={i.id} data-status={i.status}>
                        <ItemDoneButton i={i} label={text} />
                        <div className="st-list__main">
                          <p className={`st-list__title ${i.status === 'done' ? 'is-done' : ''}`}>{text}</p>
                          <p className="st-small st-muted">
                            {i.courseId ? <CourseDot c={course(i.courseId)} /> : t(`${P}.item.noCourse`)}
                            {link && <> · {link}</>}
                            {' · '}<span data-testid="item-minutes">{mins(i.plannedMinutes)}</span>
                            {actual > 0 && <> · <span data-testid="item-actual" data-seconds={actual}>{t(`${P}.item.actual`, { v: dur(actual) })}</span></>}
                          </p>
                        </div>
                        <span className="pc-actions pl-item__actions">
                          <ItemStatusBadge i={i} />
                          <ItemKindBadge i={i} />
                          {i.status !== 'carried' && <StartFromItem i={i} />}
                          {i.status !== 'carried' && <Button size="sm" variant="ghost" icon="edit" disabledReason={writeReason} onClick={() => setEditing(i)} data-testid="item-edit">{t(`${P}.item.edit`)}</Button>}
                          <Button size="sm" variant="ghost" icon="trash" disabledReason={writeReason} onClick={() => setDeleting(i)} data-testid="item-delete">{t(`${P}.item.delete`)}</Button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <Button size="sm" variant="ghost" icon="plus" disabledReason={writeReason} onClick={() => setAdding(day)} data-testid="add-item-day">{t(`${P}.week.addHere`)}</Button>
            </section>
          );
        })}
      </div>

      <div className="st-grid">
        <Card title={t(`${P}.compare.byCourse`)} headingLevel={2}>
          <CompareTable rows={c.rows} data={data} caption={t(`${P}.compare.byCourseCaption`, { week: rangeText(week, fmt, tz) })} testId="week-compare" />
        </Card>
        <Card title={t(`${P}.week.tools`)} headingLevel={2}>
          <div className="st-stack" data-testid="week-tools">
            <p className="st-small st-muted">{t(`${P}.week.toolsHint`)}</p>
            <div className="pc-actions">
              <Button icon="layers" disabledReason={writeReason ?? (prevCount === 0 ? t(`${P}.week.noPrev`) : undefined)} onClick={() => setTool('copy')} data-testid="tool-copy">
                {t(`${P}.week.copyPrev`)}
              </Button>
              <Button icon="arrowNext" disabledReason={writeReason ?? (openCount === 0 ? t(`${P}.week.noOpen`) : undefined)} onClick={() => setTool('carry')} data-testid="tool-carry">
                {t(`${P}.week.carry`)}
              </Button>
              {plan && <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setTool('clear')} data-testid="tool-clear">{t(`${P}.week.clear`)}</Button>}
            </div>
          </div>
        </Card>
      </div>

      <WeekNotes plan={plan} week={week} />

      <ItemForm open={adding !== null} onClose={() => setAdding(null)} data={data} week={week} day={adding ?? undefined} />
      <ItemForm open={editing !== null} onClose={() => setEditing(null)} data={data} week={week} item={editing ?? undefined} />
      <ConfirmDelete open={deleting !== null} onClose={() => setDeleting(null)} needsTick={false} title={t(`${P}.item.deleteTitle`)}
        description={deleting ? t(`${P}.item.deleteDesc`, { title: label.title(deleting) }) : ''}
        onConfirm={async () => !(await act(() => deleteItem((deleting as PlanItem).id), t(`${P}.toast.itemDeleted`)))} />
      <ConfirmAction open={tool === 'copy'} onClose={() => setTool(null)} title={t(`${P}.week.copyTitle`)} action={t(`${P}.week.copyAction`)} icon="layers"
        description={t(`${P}.week.copyDesc`, { n: n(prevCount), from: rangeText(prev, fmt, tz) })}
        onConfirm={async () => !(await act(() => copyPlan((prevPlan as WeekPlan).id, plan?.weekStart ?? week.from, false), t(`${P}.toast.copied`)))} />
      <ConfirmAction open={tool === 'carry'} onClose={() => setTool(null)} title={t(`${P}.week.carryTitle`)} action={t(`${P}.week.carryAction`)} icon="arrowNext"
        description={t(`${P}.week.carryDesc`, { n: n(openCount), to: rangeText(next, fmt, tz) })}
        onConfirm={async () => {
          const code = await act(() => copyPlan((plan as WeekPlan).id, nextStart, true), t(`${P}.toast.carried`));
          if (!code) window.location.hash = appHref('planner', 'week', next.from);
          return !code;
        }} />
      <ConfirmDelete open={tool === 'clear'} onClose={() => setTool(null)} title={t(`${P}.week.clearTitle`)} description={t(`${P}.week.clearDesc`)}
        onConfirm={async () => !(await act(() => deletePlan((plan as WeekPlan).id), t(`${P}.toast.cleared`)))} />
    </div>
  );
}

/** The week's note (what it is about) and review (how it went). Saving creates the week's plan if needed. */
function WeekNotes({ plan, week }: { plan: WeekPlan | null; week: Range }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const [note, setNote] = useState(plan?.note ?? '');
  const [review, setReview] = useState(plan?.review ?? '');
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { setNote(plan?.note ?? ''); setReview(plan?.review ?? ''); }, [plan?.id, plan?.note, plan?.review]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    setBusy(true);
    await act(async () => {
      const p = plan ?? await createPlan(week.from);
      await updatePlan(p.id, { note, review });
    }, t(`${P}.toast.notesSaved`));
    setBusy(false);
  };
  return (
    <Card title={t(`${P}.week.notes`)} headingLevel={2}>
      <form className="st-stack" noValidate onSubmit={submit} data-testid="week-notes">
        <div className="pc-row">
          <TextArea name="week-note" label={t(`${P}.week.note`)} hint={t(`${P}.week.noteHint`)} rows={3} maxLength={2000} value={note} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setNote(e.target.value)} />
          <TextArea name="week-review" label={t(`${P}.week.review`)} hint={t(`${P}.week.reviewHint`)} rows={3} maxLength={2000} value={review} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setReview(e.target.value)} />
        </div>
        <div className="pc-actions">
          <Button type="submit" loading={busy} disabledReason={writeReason} data-testid="week-notes-save">{t(`${P}.week.saveNotes`)}</Button>
        </div>
      </form>
    </Card>
  );
}

/** Planned vs actual rows (per course) as a table. */
function CompareTable({ rows, data, caption, testId }: { rows: CompareRow[]; data: AcademicData; caption: string; testId: string }) {
  const { t, fmt } = useApp();
  const mins = useMinutes();
  const dur = useDuration();
  const n = (v: number) => formatNumber(v, fmt);
  const course = (id: string | null) => data.courses.find((x) => x.id === id);
  return (
    <div data-testid={testId}>
      <Table caption={caption} rowKey={(r) => r.courseId ?? 'none'} rows={rows} empty={<span className="st-muted st-small">{t(`${P}.compare.empty`)}</span>}
        columns={[
          { key: 'course', header: t(`${P}.compare.course`), render: (r) => <span data-course={r.courseId ?? 'none'}>{r.courseId ? <CourseDot c={course(r.courseId)} /> : t(`${P}.item.noCourse`)}</span> },
          { key: 'planned', header: t(`${P}.compare.planned`), numeric: true, render: (r) => <span data-minutes={r.plannedMinutes}>{mins(r.plannedMinutes)}</span> },
          { key: 'actual', header: t(`${P}.compare.actual`), numeric: true, render: (r) => <span data-seconds={r.actualSeconds}>{dur(r.actualSeconds)}</span> },
          { key: 'ratio', header: t(`${P}.compare.ratio`), numeric: true, render: (r) => { const x = planRatio(r.plannedMinutes, r.actualSeconds); return x === null ? <span className="st-muted">{t(`${P}.compare.noPlan`)}</span> : formatPercent(x, fmt); } },
          { key: 'items', header: t(`${P}.compare.items`), numeric: true, render: (r) => (r.itemsTotal ? `${n(r.itemsDone)} / ${n(r.itemsTotal)}` : '—') },
        ]} />
    </div>
  );
}

// ------------------------------------------------------------------ goals (Q-16 a)

function GoalsTab({ data, sem }: { data: AcademicData; sem: Semester }) {
  const { t, fmt, settings } = useApp();
  const { act, writeReason } = useAcademic();
  const goalValue = useGoalValue();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Goal | null>(null);
  const [deleting, setDeleting] = useState<Goal | null>(null);
  const goals = data.goals.filter((g) => g.semesterId === sem.id);
  const course = (id: string | null) => data.courses.find((c) => c.id === id);
  return (
    <div className="st-stack" data-testid="planner-goals">
      <div className="pc-actions">
        <Button icon="plus" variant="primary" disabledReason={writeReason} onClick={() => setAdding(true)} data-testid="add-goal">{t(`${P}.goal.add`)}</Button>
      </div>
      {goals.length === 0 ? <EmptyState icon="flag" title={t(`${P}.goals.empty.title`)} description={t(`${P}.goals.empty.desc`)} /> : (
        <ul className="st-list pl-goals" data-testid="goal-list">
          {goals.map((g) => {
            const p = goalProgress(g, data, sem, settings.timeZone);
            const title = goalTitle(g, t, course(g.courseId)?.name);
            return (
              <li key={g.id} className="st-list__row pl-goal" data-goal={g.id} data-kind={g.kind} data-current={p.current} data-ratio={p.ratio === null ? '' : p.ratio.toFixed(4)}>
                <div className="st-list__main st-stack">
                  <p className="st-list__title">{title} {p.done && <Badge tone="success">{t(g.kind === 'custom' ? `${P}.goal.done` : `${P}.goal.reached`)}</Badge>}</p>
                  {g.kind !== 'custom' && <Progress value={Math.min(1, p.ratio ?? 0) * 100} label={title} valueText={`${formatPercent(p.ratio ?? 0, fmt)} · ${goalValue(g, p.current)}`} tone={p.done ? 'gold' : 'brand'} />}
                  <p className="st-small st-muted">{t(`${P}.goal.kind.${g.kind}`)}{g.notes && <> · {g.notes}</>}</p>
                </div>
                <span className="pc-actions">
                  {g.kind === 'custom' && (
                    <Button size="sm" icon="check" variant={g.done ? 'primary' : 'secondary'} aria-pressed={g.done} disabledReason={writeReason} data-testid="goal-toggle"
                      onClick={() => { void act(() => updateGoal(g.id, { done: !g.done }), t(g.done ? `${P}.toast.goalReopened` : `${P}.toast.goalDone`)); }}>
                      {t(g.done ? `${P}.goal.reopen` : `${P}.goal.markDone`)}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" icon="edit" disabledReason={writeReason} onClick={() => setEditing(g)} data-testid="goal-edit">{t(`${P}.goal.edit`)}</Button>
                  <Button size="sm" variant="ghost" icon="trash" disabledReason={writeReason} onClick={() => setDeleting(g)} data-testid="goal-delete">{t(`${P}.goal.delete`)}</Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <GpaGoals data={data} semesterId={sem.id} />
      <HowComputed text={t(`${P}.how.goals`)} />
      <GoalForm open={adding} onClose={() => setAdding(false)} data={data} semester={sem} />
      <GoalForm open={editing !== null} onClose={() => setEditing(null)} data={data} semester={sem} goal={editing ?? undefined} />
      <ConfirmDelete open={deleting !== null} onClose={() => setDeleting(null)} needsTick={false} title={t(`${P}.goal.deleteTitle`)}
        description={deleting ? t(`${P}.goal.deleteDesc`, { title: goalTitle(deleting, t, course(deleting.courseId)?.name) }) : ''}
        onConfirm={async () => !(await act(() => deleteGoal((deleting as Goal).id), t(`${P}.toast.goalDeleted`)))} />
    </div>
  );
}

// ------------------------------------------------------------------ planned vs actual (per week and per course)

function CompareTab({ data, sem }: { data: AcademicData; sem: Semester }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const weekStart = useWeekStart();
  const mins = useMinutes();
  const dur = useDuration();
  const tz = settings.timeZone;
  const n = (v: number) => formatNumber(v, fmt);
  const weeks = semesterCalendarWeeks(sem, weekStart).map((r, i) => ({ ...r, i, ...compare(data.items, data.sessions, r, tz).total }));
  const whole = compare(data.items, data.sessions, { from: sem.startsOn, to: sem.endsOn }, tz);
  return (
    <div className="st-stack" data-testid="planner-compare">
      <Card title={t(`${P}.compare.weeksTitle`)} headingLevel={2}>
        <div data-testid="compare-weeks">
          <Table caption={t(`${P}.compare.weeksCaption`, { name: sem.name })} rowKey={(r) => r.from} rows={weeks}
            columns={[
              { key: 'week', header: t(`${P}.compare.week`), render: (r) => (
                <span data-week={r.from} data-planned={r.plannedMinutes} data-actual={r.actualSeconds}>
                  <a href={appHref('planner', 'week', r.from)}>{t(`${P}.load.week`, { n: n(r.i + 1) })}</a> <span className="st-small st-muted">{rangeText(r, fmt, tz)}</span>
                  {inRange(today, r) && <> <Badge tone="brand">{t(`${P}.load.current`)}</Badge></>}
                </span>) },
              { key: 'planned', header: t(`${P}.compare.planned`), numeric: true, render: (r) => mins(r.plannedMinutes) },
              { key: 'actual', header: t(`${P}.compare.actual`), numeric: true, render: (r) => dur(r.actualSeconds) },
              { key: 'ratio', header: t(`${P}.compare.ratio`), numeric: true, render: (r) => { const x = planRatio(r.plannedMinutes, r.actualSeconds); return x === null ? <span className="st-muted">{t(`${P}.compare.noPlan`)}</span> : formatPercent(x, fmt); } },
              { key: 'items', header: t(`${P}.compare.items`), numeric: true, render: (r) => (r.itemsTotal ? `${n(r.itemsDone)} / ${n(r.itemsTotal)}` : '—') },
            ]} />
        </div>
      </Card>
      <Card title={t(`${P}.compare.semesterTitle`)} headingLevel={2}>
        <p data-testid="compare-semester-total" data-planned={whole.total.plannedMinutes} data-actual={whole.total.actualSeconds}>
          {t(`${P}.compare.line`, { planned: mins(whole.total.plannedMinutes), actual: dur(whole.total.actualSeconds) })}
        </p>
        <CompareTable rows={whole.rows} data={data} caption={t(`${P}.compare.semesterCaption`, { name: sem.name })} testId="compare-courses" />
      </Card>
      <HowComputed text={t(`${P}.how.compare`)} />
    </div>
  );
}
