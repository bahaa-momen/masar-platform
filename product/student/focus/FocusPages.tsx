import { useEffect, useLayoutEffect, useState } from 'react';
import { HelpLink } from '../help/HelpPage';
import type { ChangeEvent, CSSProperties, FormEvent, ReactNode } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Progress, Select, Stat, Switch, TextField } from '../../../src/components/ui';
import { EmptyState, Skeleton } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber, formatPercent } from '../../../src/lib/format';
import { noonOf } from '../../../src/lib/tz';
import { PageHeader } from '../../../src/features/app/common';
import { RoutedTabs } from '../../../src/features/app/RoutedTabs';
import { appHref } from '../../../src/features/app/nav';
import { AcademicProvider, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate, ConfirmDelete } from '../courses/parts';
import { deleteSession, loadPauses, saveFocusSettings, type AcademicData, type PlanItem, type SessionPause, type StudySession } from '../courses/api';
import { CourseDot, HowComputed, formatClock, formatWhen, useWeekStart } from '../schedule/parts';
import { useFocus } from './FocusProvider';
import { useItemLabel } from '../planner/parts';
import {
  SESSION_WHEN, activeSeconds, breakMinutes, breakKindAfter, byCourse, clockText, filterSessions, goalRatio, lastDays, linksFromRoute, noLinks, rangeOf,
  secondsByDay, sessionsIn, settingsDraftOf, settingsOf, totals, validPlanned, validateSettings, weekRange,
  type SessionFilter, type SessionWhen, type SettingsDraft,
} from './model';
import { F, LinkFields, ManualBadge, SessionForm, linkDraftOf, useClockDigits, useDuration, useFV, useSessionLabel, useSessionWhen, type LinkDraft } from './parts';

const TABS = ['timer', 'history', 'stats', 'settings'] as const;
type Tab = (typeof TABS)[number];

/** #app/focus[/timer|history|stats|settings] · #app/focus/start/:kind/:id · #app/focus/session/:id */
export function ProductFocus({ rest }: { rest: string[] }) {
  return (
    <AcademicProvider>
      <div className="st-page" data-page="focus" data-testid="product-focus">
        <AcademicGate>{(data) => <FocusPages rest={rest} data={data} />}</AcademicGate>
      </div>
    </AcademicProvider>
  );
}

/** Reloads the student's data after the timer starts, finishes or deletes a session. */
function useReloadOnFocus() {
  const { version } = useFocus();
  const { reload } = useAcademic();
  const [seen, setSeen] = useState(version);
  useEffect(() => {
    if (version !== seen) { setSeen(version); void reload().catch(() => {}); }
  }, [version, seen, reload]);
}

function FocusPages({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t } = useApp();
  useReloadOnFocus();
  if (rest[0] === 'session' && rest[1]) return <SessionDetail id={rest[1]} data={data} />;
  // Phase 4B: #app/focus/start/plan/:id starts from a plan item (its links and planned minutes; the session remembers the item)
  const item = rest[0] === 'start' && rest[1] === 'plan' ? data.items.find((i) => i.id === rest[2]) ?? null : null;
  const start = item ? { courseId: item.courseId, lectureId: item.lectureId, taskId: item.taskId, examId: item.examId } : rest[0] === 'start' ? linksFromRoute(data, rest[1], rest[2]) : null;
  const tab: Tab = (TABS as readonly string[]).includes(rest[0] ?? '') ? (rest[0] as Tab) : 'timer';
  return (
    <>
      <PageHeader title={t('student.nav.focus')} description={<>{t(`${F}.desc`)} <HelpLink topic="focus" /></>} />
      <RoutedTabs label={t(`${F}.tabs.label`)} selected={tab} hrefFor={(id) => (id === 'timer' ? appHref('focus') : appHref('focus', id))}
        items={[
          { id: 'timer', label: t(`${F}.tabs.timer`), content: <TimerTab data={data} start={start} item={item} /> },
          { id: 'history', label: t(`${F}.tabs.history`), content: <HistoryTab data={data} /> },
          { id: 'stats', label: t(`${F}.tabs.stats`), content: <StatsTab data={data} /> },
          { id: 'settings', label: t(`${F}.tabs.settings`), content: <SettingsTab /> },
        ]} />
    </>
  );
}

// ------------------------------------------------------------------ the timer

function TimerTab({ data, start, item }: { data: AcademicData; start: ReturnType<typeof linksFromRoute>; item: PlanItem | null }) {
  const { t } = useApp();
  const focus = useFocus();
  if (focus.loading) return <div aria-busy="true"><Skeleton lines={3} label={t(`${F}.start.loading`)} /></div>;
  return (
    <div className="st-stack" data-testid="focus-timer-tab">
      {focus.loadError && <p className="pc-banner" role="alert">{t(`${F}.start.loadError`)}</p>}
      {focus.open ? <TimerPanel data={data} /> : <>
        {focus.lastFinished && <Recorded s={focus.lastFinished} />}
        <StartForm data={data} start={start} item={item} />
      </>}
      <TodayCard data={data} />
    </div>
  );
}

function Recorded({ s }: { s: StudySession }) {
  const { t } = useApp();
  const dur = useDuration();
  return (
    <div className="pc-banner ff-recorded" role="status" data-testid="focus-recorded" data-seconds={s.activeSeconds}>
      <Icon name="check" size={18} />
      <span><strong>{t(`${F}.recorded.title`)}</strong> — {s.plannedMinutes !== null
        ? t(`${F}.recorded.lineWithPlan`, { actual: dur(s.activeSeconds), planned: dur(s.plannedMinutes * 60) })
        : t(`${F}.recorded.line`, { actual: dur(s.activeSeconds) })}</span>
      <a href={appHref('focus', 'session', s.id)}>{t(`${F}.recorded.open`)}</a>
    </div>
  );
}

function StartForm({ data, start, item }: { data: AcademicData; start: ReturnType<typeof linksFromRoute>; item: PlanItem | null }) {
  const { t, fmt } = useApp();
  const focus = useFocus();
  const v = useFV();
  const itemLabel = useItemLabel(data);
  const [links, setLinks] = useState<LinkDraft>(() => linkDraftOf(start ?? noLinks()));
  const [planned, setPlanned] = useState(() => String(item?.plannedMinutes ?? focus.settings.focusMinutes));
  useLayoutEffect(() => { if (item) setPlanned(String(item.plannedMinutes)); }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [error, setError] = useState<{ planned?: string; linkId?: string }>({});
  // before paint: a choice made right after the form appears is never overwritten
  useLayoutEffect(() => { if (start) setLinks(linkDraftOf(start)); }, [start?.courseId, start?.lectureId, start?.taskId, start?.examId]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = focus.settings;
  const n = (x: number) => formatNumber(x, fmt);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: { planned?: string; linkId?: string } = {};
    if (!validPlanned(planned)) errs.planned = 'planned';
    if (links.linkKind !== 'none' && !links.linkId) errs.linkId = 'pickItem';
    setError(errs);
    if (Object.keys(errs).length) return;
    const ok = await focus.start({
      courseId: links.courseId || null, lectureId: links.linkKind === 'lecture' ? links.linkId : null,
      taskId: links.linkKind === 'task' ? links.linkId : null, examId: links.linkKind === 'exam' ? links.linkId : null,
    }, planned.trim() ? Number(planned) : null, item?.id ?? null);
    if (ok) window.history.replaceState(null, '', appHref('focus'));
  };
  return (
    <Card title={t(`${F}.start.title`)} headingLevel={2}>
      <form className="st-stack" noValidate onSubmit={submit} data-testid="focus-start-form">
        {item && <p className="st-small pc-banner" data-testid="focus-from-item"><Icon name="map" size={16} /> {t('product.student.planner.focusFrom', { title: itemLabel.title(item) })}</p>}
        <LinkFields data={data} prefix="focus" value={links} onChange={setLinks} error={v(error.linkId)} />
        <TextField name="focus-planned" inputMode="numeric" dir="ltr" label={t(`${F}.start.planned`)} hint={t(`${F}.start.plannedHint`)} value={planned} error={v(error.planned)}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setPlanned(e.target.value)} />
        <p className="st-small st-muted" data-testid="focus-settings-line">
          {t(`${F}.start.settingsLine`, { focus: n(f.focusMinutes), short: n(f.shortBreakMinutes), long: n(f.longBreakMinutes), every: n(f.longBreakEvery) })}
          {' · '}<a href={appHref('focus', 'settings')}>{t(`${F}.start.toSettings`)}</a>
        </p>
        <div className="pc-actions">
          <Button type="submit" variant="primary" icon="play" loading={focus.busy} disabledReason={focus.writeReason} data-testid="focus-start">{t(`${F}.start.button`)}</Button>
        </div>
      </form>
    </Card>
  );
}

function TimerPanel({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const focus = useFocus();
  const dur = useDuration();
  const digits = useClockDigits();
  const label = useSessionLabel(data);
  const [discarding, setDiscarding] = useState(false);
  const open = focus.open!;
  const s = open.session;
  const ph = focus.phase!;
  const actual = activeSeconds(s, open.pauses, focus.now);
  const since = Math.max(0, Math.floor((focus.now - new Date(s.startedAt).getTime()) / 1000));
  const link = label.link(s);
  const c = label.course(s);
  const nextBreak = breakKindAfter(s.cycles + 1, focus.settings.longBreakEvery);
  const nextBreakText = dur(breakMinutes(nextBreak, focus.settings) * 60);
  const off = focus.writeReason;

  let heading: string;
  let clock = '';
  let ratio: number | null = null;
  if (ph.phase === 'focus') {
    heading = ph.over ? t(`${F}.timer.focusOver`, { n: formatNumber(s.cycles + 1, fmt) }) : t(`${F}.timer.focus`, { n: formatNumber(s.cycles + 1, fmt) });
    clock = ph.over ? `+${clockText(ph.elapsed - ph.total)}` : clockText(ph.remaining);
    ratio = Math.min(1, ph.elapsed / ph.total);
  } else if (ph.phase === 'break') {
    heading = ph.over ? t(`${F}.timer.breakOver`) : t(`${F}.timer.break.${ph.kind}`);
    clock = ph.over ? `+${clockText(ph.elapsed - ph.total)}` : clockText(ph.remaining);
    ratio = Math.min(1, ph.elapsed / ph.total);
  } else if (ph.phase === 'paused') {
    heading = t(`${F}.timer.paused`, { time: formatClock(ph.since, fmt) });
  } else {
    heading = t(`${F}.timer.away.title`);
  }

  return (
    <Card title={t(`${F}.timer.title`)} headingLevel={2} className={`ff-timer is-${ph.phase}`} data-testid="focus-timer" data-phase={ph.phase} data-session={s.id}>
      <div className="st-stack">
        <p className="st-small">
          {c ? <CourseDot c={c} /> : <span className="st-muted">{t(`${F}.start.noCourse`)}</span>}
          {link && <> · <span>{link}</span></>}
        </p>
        {focus.alert && (
          <div className="pc-banner ff-alert" role="alert" data-testid="focus-alert" data-alert={focus.alert}>
            <Icon name="bell" size={18} /> <span>{t(`${F}.timer.alert.${focus.alert}`)}</span>
            <Button size="sm" variant="ghost" onClick={focus.dismissAlert}>{t(`${F}.timer.alert.dismiss`)}</Button>
          </div>
        )}
        <h3 className="ff-phase" data-testid="focus-phase">{heading}</h3>
        {ph.phase === 'away' && (
          <p className="pc-banner" role="alert" data-testid="focus-away">{t(`${F}.timer.away.desc`, { time: formatClock(ph.since, fmt) })}</p>
        )}
        {clock && (
          <div className={`pr-ring ${ph.phase === 'break' ? 'pr-ring--gold' : ''}`} style={{ '--p': ratio ?? 0 } as CSSProperties}>
            <div className="pr-ring__inner">
              <p className="ff-clock num" data-testid="focus-clock">
                <span aria-hidden="true">{digits(clock)}</span>
                <span className="visually-hidden">{t(`${F}.timer.clockSr`, { v: digits(clock) })}</span>
              </p>
            </div>
          </div>
        )}
        {ratio !== null && <Progress value={ratio * 100} label={heading} tone={ph.phase === 'break' ? 'gold' : 'brand'} />}
        <dl className="st-dl ff-facts" data-testid="focus-facts">
          <dt>{t(`${F}.timer.actual`)}</dt><dd data-testid="focus-actual" data-seconds={actual}>{dur(actual)}</dd>
          <dt>{t(`${F}.timer.sinceStart`)}</dt><dd>{dur(since)}</dd>
          <dt>{t(`${F}.timer.cycles`)}</dt><dd data-testid="focus-cycles">{formatNumber(s.cycles, fmt)}</dd>
          {s.plannedMinutes !== null && <><dt>{t(`${F}.timer.planned`)}</dt><dd>{dur(s.plannedMinutes * 60)}</dd></>}
        </dl>
        <div className="pc-actions" data-testid="focus-controls">
          {ph.phase === 'focus' && !ph.over && <Button icon="pause" loading={focus.busy} disabledReason={off} onClick={() => { void focus.pause(); }} data-testid="focus-pause">{t(`${F}.timer.pause`)}</Button>}
          {ph.phase === 'focus' && ph.over && <>
            <Button variant="primary" icon="clock" loading={focus.busy} disabledReason={off} onClick={() => { void focus.startBreak(); }} data-testid="focus-break">{t(`${F}.timer.startBreak`, { m: nextBreakText })}</Button>
            <Button icon="play" disabledReason={off} onClick={() => { void focus.skipBreak(); }} data-testid="focus-skip">{t(`${F}.timer.skipBreak`)}</Button>
            <Button icon="pause" disabledReason={off} onClick={() => { void focus.pause(); }} data-testid="focus-pause">{t(`${F}.timer.pause`)}</Button>
          </>}
          {ph.phase === 'break' && <Button variant={ph.over ? 'primary' : 'secondary'} icon="play" loading={focus.busy} disabledReason={off} onClick={() => { void focus.resume(); }} data-testid="focus-endbreak">{t(`${F}.timer.endBreak`)}</Button>}
          {(ph.phase === 'paused' || ph.phase === 'away') && <Button variant="primary" icon="play" loading={focus.busy} disabledReason={off} onClick={() => { void focus.resume(); }} data-testid="focus-resume">{t(`${F}.timer.resume`)}</Button>}
          <Button icon="check" variant={ph.phase === 'away' ? 'secondary' : 'secondary'} disabledReason={off} onClick={() => { void focus.finish(); }} data-testid="focus-finish">{t(`${F}.timer.finish`)}</Button>
          <Button icon="trash" variant="danger" disabledReason={off} onClick={() => setDiscarding(true)} data-testid="focus-discard">{t(`${F}.timer.discard`)}</Button>
        </div>
        <p className="st-small st-muted" data-testid="focus-keepopen">{t(`${F}.timer.keepOpen`)}</p>
      </div>
      <ConfirmDelete open={discarding} onClose={() => setDiscarding(false)} needsTick={false} title={t(`${F}.timer.discardTitle`)} description={t(`${F}.timer.discardDesc`)}
        onConfirm={async () => focus.discard()} />
    </Card>
  );
}

/** Today and this week against the goals (finished sessions only). */
function TodayCard({ data }: { data: AcademicData }) {
  const { t, settings } = useApp();
  const { today } = useAcademic();
  const focus = useFocus();
  const weekStart = useWeekStart();
  const tz = settings.timeZone;
  const wk = weekRange(today, weekStart);
  const day = totals(sessionsIn(data.sessions, today, today, tz)).seconds;
  const week = totals(sessionsIn(data.sessions, wk.from, wk.to, tz)).seconds;
  return (
    <Card title={t(`${F}.today.title`)} headingLevel={2}>
      <div className="st-stack" data-testid="focus-today">
        <GoalLine id="day" label={t(`${F}.today.today`)} seconds={day} goal={focus.settings.dailyGoalMinutes} />
        <GoalLine id="week" label={t(`${F}.today.week`)} seconds={week} goal={focus.settings.weeklyGoalMinutes} />
      </div>
    </Card>
  );
}

export function GoalLine({ id, label, seconds, goal }: { id: string; label: string; seconds: number; goal: number | null }) {
  const { t, fmt } = useApp();
  const dur = useDuration();
  const r = goalRatio(seconds, goal);
  return (
    <div className="ff-goal" data-testid={`goal-${id}`} data-seconds={seconds}>
      <p className="ff-goal__head"><strong>{label}</strong> <span className="num">{dur(seconds)}</span></p>
      {r === null
        ? <p className="st-small st-muted">{t(`${F}.today.noGoal`)}</p>
        : <Progress value={Math.min(1, r) * 100} label={`${label} — ${t(`${F}.today.goalOf`)}`}
            valueText={`${formatPercent(r, fmt)} · ${t(`${F}.today.goal`, { done: dur(seconds), goal: dur((goal ?? 0) * 60) })}`} />}
    </div>
  );
}

// ------------------------------------------------------------------ history

function HistoryTab({ data }: { data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { today, writeReason } = useAcademic();
  const weekStart = useWeekStart();
  const dur = useDuration();
  const when = useSessionWhen();
  const label = useSessionLabel(data);
  const [f, setF] = useState<SessionFilter>({ when: 'week', courseId: '', source: 'all' });
  const [adding, setAdding] = useState(false);
  const scope = { today, weekStart, zone: settings.timeZone };
  const shown = filterSessions(data.sessions, f, scope);
  const n = (x: number) => formatNumber(x, fmt);
  const any = data.sessions.some((s) => s.status === 'finished');
  return (
    <div className="st-stack" data-testid="focus-history">
      <div className="pc-actions">
        <Button icon="plus" disabledReason={writeReason} onClick={() => setAdding(true)} data-testid="add-manual">{t(`${F}.history.add`)}</Button>
      </div>
      <div className="st-filters">
        <Select name="history-when" label={t(`${F}.history.when`)} value={f.when} onChange={(e: ChangeEvent<HTMLSelectElement>) => setF({ ...f, when: e.target.value as SessionWhen })}
          options={SESSION_WHEN.map((w) => ({ value: w, label: t(`${F}.history.whenOpt.${w}`) }))} />
        <Select name="history-course" label={t(`${F}.history.course`)} value={f.courseId} placeholder={t(`${F}.history.allCourses`)} onChange={(e: ChangeEvent<HTMLSelectElement>) => setF({ ...f, courseId: e.target.value })}
          options={[{ value: 'none', label: t(`${F}.history.noCourse`) }, ...data.courses.map((c) => ({ value: c.id, label: c.name }))]} />
        <Select name="history-source" label={t(`${F}.history.source`)} value={f.source} onChange={(e: ChangeEvent<HTMLSelectElement>) => setF({ ...f, source: e.target.value as SessionFilter['source'] })}
          options={(['all', 'timer', 'manual'] as const).map((x) => ({ value: x, label: t(`${F}.history.sourceOpt.${x}`) }))} />
      </div>
      <p className="st-small" role="status" data-testid="history-total">{t(`${F}.history.count`, { n: n(shown.length) })} · {t(`${F}.history.total`, { v: dur(totals(shown).seconds) })}</p>
      {shown.length === 0
        ? (any ? <EmptyState icon="clock" title={t(`${F}.history.noMatch`)} /> : <EmptyState icon="clock" title={t(`${F}.history.empty.title`)} description={t(`${F}.history.empty.desc`)} />)
        : (
          <ul className="st-list" aria-label={t(`${F}.history.listLabel`, { n: n(shown.length) })} data-testid="session-list">
            {shown.map((s) => {
              const link = label.link(s);
              return (
                <li key={s.id} className="st-list__row" data-session={s.id} data-source={s.source}>
                  <Icon name="clock" size={16} />
                  <div className="st-list__main">
                    <a href={appHref('focus', 'session', s.id)} className="st-list__title">{when(s)}</a>
                    <p className="st-small st-muted">{s.courseId ? <CourseDot c={label.course(s)} /> : t(`${F}.start.noCourse`)}{link && <> · {link}</>}</p>
                  </div>
                  <span className="st-small num" data-testid="session-actual">{dur(s.activeSeconds)}{s.plannedMinutes !== null && <span className="st-muted"> / {dur(s.plannedMinutes * 60)}</span>}</span>
                  <ManualBadge s={s} />
                </li>
              );
            })}
          </ul>
        )}
      <SessionForm open={adding} onClose={() => setAdding(false)} data={data} />
    </div>
  );
}

// ------------------------------------------------------------------ statistics

type StatRange = 'week' | 'month' | 'all';
function StatsTab({ data }: { data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const focus = useFocus();
  const weekStart = useWeekStart();
  const dur = useDuration();
  const [range, setRange] = useState<StatRange>('week');
  const tz = settings.timeZone;
  const r = rangeOf(range, { today, weekStart, zone: tz });
  const list = r ? sessionsIn(data.sessions, r.from, r.to, tz) : data.sessions.filter((s) => s.status === 'finished');
  const tot = totals(list);
  const days = secondsByDay(data.sessions, lastDays(today, 7), tz);
  const maxDay = Math.max(1, ...days.map((d) => d.seconds));
  const courses = byCourse(list);
  const wk = weekRange(today, weekStart);
  const n = (x: number) => formatNumber(x, fmt);
  const course = (id: string | null) => data.courses.find((c) => c.id === id);
  return (
    <div className="st-stack" data-testid="focus-stats">
      <div className="st-filters">
        <Select name="stats-range" label={t(`${F}.stats.range`)} value={range} onChange={(e: ChangeEvent<HTMLSelectElement>) => setRange(e.target.value as StatRange)}
          options={(['week', 'month', 'all'] as const).map((x) => ({ value: x, label: t(`${F}.stats.rangeOpt.${x}`) }))} />
      </div>
      <div className="st-grid ff-stats" data-testid="stats-totals" data-seconds={tot.seconds} data-count={tot.count}>
        <Stat label={t(`${F}.stats.total`)} value={dur(tot.seconds)} />
        <Stat label={t(`${F}.stats.sessions`)} value={n(tot.count)} />
        <Stat label={t(`${F}.stats.avg`)} value={tot.count ? dur(tot.seconds / tot.count) : t(`${F}.detail.none`)} />
        <Stat label={t(`${F}.stats.manualPart`)} value={dur(tot.manualSeconds)} />
      </div>
      <Card title={t(`${F}.stats.plannedVsActual`)} headingLevel={2}>
        <p data-testid="stats-pva">{tot.plannedMinutes
          ? t(`${F}.stats.pva`, { n: n(list.filter((s) => s.plannedMinutes !== null).length), planned: dur(tot.plannedMinutes * 60), actual: dur(tot.withPlanSeconds) })
          : t(`${F}.stats.pvaNone`)}</p>
      </Card>
      <div className="st-grid">
        <Card title={t(`${F}.stats.last7`)} headingLevel={2}>
          <ul className="ff-bars" data-testid="stats-days">
            {days.map((d) => (
              <li key={d.day} className={d.day === today ? 'is-today' : ''} data-day={d.day} data-seconds={d.seconds}>
                <span className="ff-bars__label">{formatDate(noonOf(d.day, tz), fmt, 'short')}</span>
                <span className="ff-bars__track" aria-hidden="true"><span className="ff-bars__fill" style={{ inlineSize: `${(d.seconds / maxDay) * 100}%` }} /></span>
                <span className="ff-bars__value num">{dur(d.seconds)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={t(`${F}.stats.byCourse`)} headingLevel={2}>
          {courses.length === 0 ? <p className="st-muted st-small">{t(`${F}.stats.noData`)}</p> : (
            <ul className="ff-bars" data-testid="stats-courses">
              {courses.map((c) => (
                <li key={c.courseId ?? 'none'} data-course={c.courseId ?? 'none'} data-seconds={c.seconds}>
                  <span className="ff-bars__label">{c.courseId ? <CourseDot c={course(c.courseId)} /> : t(`${F}.start.noCourse`)}</span>
                  <span className={`ff-bars__track st-tone--${course(c.courseId)?.color ?? 'neutral'}`} aria-hidden="true"><span className="ff-bars__fill" style={{ inlineSize: `${c.share * 100}%` }} /></span>
                  <span className="ff-bars__value num">{dur(c.seconds)} · {formatPercent(c.share, fmt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t(`${F}.stats.goals`)} headingLevel={2}>
          <div className="st-stack">
            <GoalLine id="stats-day" label={t(`${F}.today.today`)} seconds={totals(sessionsIn(data.sessions, today, today, tz)).seconds} goal={focus.settings.dailyGoalMinutes} />
            <GoalLine id="stats-week" label={t(`${F}.today.week`)} seconds={totals(sessionsIn(data.sessions, wk.from, wk.to, tz)).seconds} goal={focus.settings.weeklyGoalMinutes} />
          </div>
        </Card>
      </div>
      <HowComputed text={t(`${F}.how.actual`)} />
    </div>
  );
}

// ------------------------------------------------------------------ settings

function SettingsTab() {
  const { t } = useApp();
  const focus = useFocus();
  const { act, writeReason } = useAcademic();
  const v = useFV();
  const [d, setD] = useState<SettingsDraft>(() => settingsDraftOf(focus.settings));
  const [errors, setErrors] = useState<ReturnType<typeof validateSettings>>({});
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { setD(settingsDraftOf(focus.settings)); }, [focus.settings]);
  const set = <K extends keyof SettingsDraft>(k: K, val: SettingsDraft[K]) => setD((x) => ({ ...x, [k]: val }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs = validateSettings(d);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    await act(async () => { focus.setSettings(await saveFocusSettings(focus.settings.id, settingsOf(d))); }, t(`${F}.settings.saved`));
    setBusy(false);
  };
  const num = (k: 'focus' | 'shortBreak' | 'longBreak' | 'every' | 'dailyGoal' | 'weeklyGoal', hint?: string): ReactNode => (
    <TextField name={`focus-${k}`} inputMode="numeric" dir="ltr" label={t(`${F}.settings.${k}`)} hint={hint} value={d[k]} error={v(errors[k])}
      onChange={(e: ChangeEvent<HTMLInputElement>) => set(k, e.target.value)} />
  );
  return (
    <Card title={t(`${F}.settings.title`)} headingLevel={2}>
      <form className="st-stack" noValidate onSubmit={submit} data-testid="focus-settings-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${F}.settings.fixErrors`)}</p>}
        {!focus.settings.id && <p className="st-small st-muted" data-testid="focus-defaults">{t(`${F}.settings.defaults`)}</p>}
        <div className="pc-row">{num('focus')}{num('shortBreak')}{num('longBreak')}{num('every')}</div>
        <div className="pc-row">{num('dailyGoal', t(`${F}.settings.goalHint`))}{num('weeklyGoal', t(`${F}.settings.goalHint`))}</div>
        <div className="st-stack ff-switches">
          <Switch label={t(`${F}.settings.sound`)} checked={d.sound} onChange={(x) => set('sound', x)} />
          <Switch label={t(`${F}.settings.autoContinue`)} checked={d.autoContinue} onChange={(x) => set('autoContinue', x)} />
          <Switch label={t(`${F}.settings.keepScreenOn`)} checked={d.keepScreenOn} onChange={(x) => set('keepScreenOn', x)} />
        </div>
        {focus.open && <p className="st-small st-muted">{t(`${F}.settings.liveNote`)}</p>}
        <div className="pc-actions">
          <Button type="submit" variant="primary" loading={busy} disabledReason={writeReason} data-testid="focus-settings-save">{t(`${F}.settings.save`)}</Button>
        </div>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ one session

function SessionDetail({ id, data }: { id: string; data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const dur = useDuration();
  const label = useSessionLabel(data);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pauses, setPauses] = useState<SessionPause[] | null>(null);
  const s = data.sessions.find((x) => x.id === id);
  useEffect(() => {
    if (!s || s.source !== 'timer') return;
    let live = true;
    loadPauses(s.id).then((p) => { if (live) setPauses(p); }).catch(() => { if (live) setPauses(null); });
    return () => { live = false; };
  }, [s?.id, s?.source, s?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const crumbs = (here: string) => (
    <nav aria-label={t('student.common.breadcrumb')} className="st-crumbs">
      <a href={appHref('focus', 'history')}>{t('student.nav.focus')}</a> <Icon name="chevronNext" size={14} /> <span aria-current="page">{here}</span>
    </nav>
  );
  if (!s) {
    return (
      <>
        {crumbs(t(`${F}.detail.notFound`))}
        <PageHeader title={t(`${F}.detail.notFound`)} />
        <EmptyState icon="clock" title={t(`${F}.detail.notFoundDesc`)}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('focus', 'history')}><span className="ui-btn__label">{t(`${F}.detail.back`)}</span></a>} />
      </>
    );
  }
  const title = formatWhen(s.startedAt, fmt);
  const none = t(`${F}.detail.none`);
  const link = label.link(s);
  const closed = (pauses ?? []).filter((p) => p.resumedAt);
  const pausedSec = closed.reduce((sum, p) => sum + (new Date(p.resumedAt as string).getTime() - new Date(p.pausedAt).getTime()) / 1000, 0);
  const awaySec = closed.filter((p) => p.kind === 'away').reduce((sum, p) => sum + (new Date(p.resumedAt as string).getTime() - new Date(p.pausedAt).getTime()) / 1000, 0);
  if (s.status !== 'finished') {
    return (
      <>
        {crumbs(title)}
        <PageHeader title={title} />
        <p className="pc-banner" data-testid="session-open">{t(`${F}.detail.openSession`)} <a href={appHref('focus')}>{t(`${F}.detail.toTimer`)}</a></p>
      </>
    );
  }
  return (
    <div data-session-page={s.id}>
      {crumbs(title)}
      <PageHeader title={title} badge={<ManualBadge s={s} />}
        description={<>{dur(s.activeSeconds)}{s.courseId && <> · <CourseDot c={label.course(s)} /></>}</>}
        actions={<div className="pc-actions">
          <Button icon="edit" disabledReason={writeReason} onClick={() => setEditing(true)} data-testid="edit-session">{t(`${F}.detail.edit`)}</Button>
          <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDeleting(true)} data-testid="delete-session">{t(`${F}.detail.delete`)}</Button>
        </div>} />
      <div className="st-grid">
        <Card title={t(`${F}.detail.info`)} headingLevel={2}>
          <dl className="st-dl" data-testid="session-info">
            <dt>{t(`${F}.detail.source`)}</dt><dd>{s.source === 'manual' ? t(`${F}.manual`) : t(`${F}.detail.timer`)}</dd>
            <dt>{t(`${F}.detail.start`)}</dt><dd>{formatWhen(s.startedAt, fmt)}</dd>
            <dt>{t(`${F}.detail.end`)}</dt><dd>{s.endedAt ? formatWhen(s.endedAt, fmt) : none}</dd>
            <dt>{t(`${F}.detail.actual`)}</dt><dd data-testid="session-actual-detail" data-seconds={s.activeSeconds}>{dur(s.activeSeconds)}</dd>
            <dt>{t(`${F}.detail.planned`)}</dt><dd>{s.plannedMinutes === null ? <span className="st-muted">{t(`${F}.detail.noPlan`)}</span> : dur(s.plannedMinutes * 60)}</dd>
            {s.source === 'timer' && <>
              <dt>{t(`${F}.detail.cycles`)}</dt><dd>{formatNumber(s.cycles, fmt)}</dd>
              <dt>{t(`${F}.detail.pauses`)}</dt><dd data-testid="session-pauses">{pauses === null ? none : t(`${F}.detail.pausesValue`, { n: formatNumber(closed.length, fmt), v: dur(pausedSec) })}
                {awaySec > 0 && <span className="st-small st-muted"> · {t(`${F}.detail.awayNote`, { v: dur(awaySec) })}</span>}</dd>
            </>}
            <dt>{t(`${F}.detail.course`)}</dt><dd>{s.courseId ? <CourseDot c={label.course(s)} /> : none}</dd>
            <dt>{t(`${F}.detail.link`)}</dt><dd>{link ?? none}</dd>
          </dl>
          <HowComputed text={t(`${F}.how.actual`)} />
        </Card>
        <Card title={t(`${F}.detail.note`)} headingLevel={2}>
          <p className="pc-pre" data-testid="session-note">{s.note || <span className="st-muted">{t(`${F}.detail.noNote`)}</span>}</p>
        </Card>
      </div>
      <SessionForm open={editing} onClose={() => setEditing(false)} data={data} session={s} />
      <ConfirmDelete open={deleting} onClose={() => setDeleting(false)} needsTick={false} title={t(`${F}.detail.deleteTitle`)} description={t(`${F}.detail.deleteDesc`)}
        onConfirm={async () => {
          const code = await act(() => deleteSession(s.id), t(`${F}.toast.deleted`));
          if (!code) window.location.hash = appHref('focus', 'history');
          return !code;
        }} />
    </div>
  );
}

/** A small "session running" link for the top bar of the student app (any page). */
export function FocusIndicator() {
  const { t } = useApp();
  const focus = useFocus();
  const digits = useClockDigits();
  if (!focus.open || !focus.phase) return null;
  const ph = focus.phase;
  const text = ph.phase === 'focus' || ph.phase === 'break' ? (ph.over ? `+${clockText(ph.elapsed - ph.total)}` : clockText(ph.remaining)) : '';
  return (
    <a href={appHref('focus')} className={`ff-indicator is-${ph.phase}`} data-testid="focus-indicator" data-phase={ph.phase}
      aria-label={text ? t(`${F}.timer.indicator`, { v: digits(text) }) : t(`${F}.timer.indicatorPaused`)}>
      <Icon name={ph.phase === 'focus' ? 'clock' : 'pause'} size={16} />
      {text && <span className="num" aria-hidden="true">{digits(text)}</span>}
      {!text && <Badge tone="warning">{t(`${F}.timer.indicatorPaused`)}</Badge>}
    </a>
  );
}
