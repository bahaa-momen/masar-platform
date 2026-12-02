import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, RadioGroup, Select } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { dayKey, noonOf } from '../../../src/lib/tz';
import { PageHeader } from '../../../src/features/app/common';
import { RoutedTabs } from '../../../src/features/app/RoutedTabs';
import { appHref } from '../../../src/features/app/nav';
import { AcademicProvider, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate, formatCredits } from '../courses/parts';
import { RULE_KEYS, SENSITIVITIES, deleteResponse, saveInsightSettings, type AcademicData, type RuleKey, type Sensitivity } from '../courses/api';
import { homeSemester, examPrep, examPhase } from '../planning/model';
import { useExamName } from '../planning/parts';
import { useNow } from '../../../src/lib/useNow';
import { courseProgress } from '../schedule/model';
import { HowComputed, useWeekStart } from '../schedule/parts';
import { useDuration } from '../focus/parts';
import { useFreeTool } from '../../pricing/FreeLimits';
import { compare, goalProgress, semesterCourseIds, weekOf, workload } from '../planner/model';
import { average, semesterLines, systemFor } from '../grades/model';
import { useScaleText } from '../grades/parts';
import { THRESHOLDS, computeInsights, periodRange, rates, ratio, recentSeconds, viewOf, type Ctx, type Insight, type Period } from './model';
import { I, InsightCard } from './parts';
import { reviewActivity } from '../review/practice';
import { ReportTab } from './ReportTab';

const TABS = ['warnings', 'stats', 'report', 'load', 'settings'] as const;
type Tab = (typeof TABS)[number];

/** The warnings of the moment for this student (used by the progress page and the home widget). */
export function useInsights(data: AcademicData): { ctx: Ctx; list: Insight[] } {
  const { settings } = useApp();
  const { today } = useAcademic();
  const weekStart = useWeekStart();
  const now = useNow(60000);
  const ctx: Ctx = { now, today, zone: settings.timeZone, weekStart };
  return { ctx, list: computeInsights(data, ctx, data.insightSettings) };
}

/**
 * Phase 5B — early warnings and progress (§17, §22, §27): #app/progress (warnings with their
 * evidence and suggested plans), #app/progress/stats (progress facts by period),
 * #app/progress/load (workload indicators), #app/progress/settings (sensitivity, rules on/off).
 */
export function ProductProgress({ rest }: { rest: string[] }) {
  return (
    <AcademicProvider>
      <div className="st-page" data-page="progress" data-testid="product-progress">
        <AcademicGate>{(data) => <ProgressPages rest={rest} data={data} />}</AcademicGate>
      </div>
    </AcademicProvider>
  );
}

function ProgressPages({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t } = useApp();
  const reportOn = useFreeTool('report'); // the owner's «report» tool for the free plan
  const asked: Tab = (TABS as readonly string[]).includes(rest[0] ?? '') ? (rest[0] as Tab) : 'warnings';
  const tab: Tab = asked === 'report' && !reportOn ? 'warnings' : asked;
  return (
    <>
      <PageHeader title={t('student.nav.progress')} description={t(`${I}.desc`)} />
      <RoutedTabs label={t(`${I}.tabs.label`)} selected={tab} hrefFor={(id) => (id === 'warnings' ? appHref('progress') : appHref('progress', id))}
        items={[
          { id: 'warnings', label: t(`${I}.tabs.warnings`), content: <WarningsTab data={data} /> },
          { id: 'stats', label: t(`${I}.tabs.stats`), content: <StatsTab data={data} /> },
          ...(reportOn ? [{ id: 'report' as const, label: t(`${I}.tabs.report`), content: <ReportTab data={data} /> }] : []),
          { id: 'load', label: t(`${I}.tabs.load`), content: <LoadTab data={data} /> },
          { id: 'settings', label: t(`${I}.tabs.settings`), content: <SettingsTab data={data} /> },
        ]} />
    </>
  );
}

// ------------------------------------------------------------------ warnings (Q-30, Q-32)

function WarningsTab({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const { ctx, list } = useInsights(data);
  const views = list.map((i) => ({ i, v: viewOf(i, data.responses, ctx.now) }));
  const fresh = views.filter((x) => x.v.state === 'new');
  const handled = views.filter((x) => x.v.state === 'answered');
  const hidden = views.filter((x) => x.v.state === 'hidden');
  return (
    <div className="st-stack" data-testid="insights-list">
      <p className="in-note" role="note"><Icon name="info" size={16} /> {t(`${I}.note`)}</p>
      {data.insightSettings.disabled.length > 0 && (
        <p className="st-small st-muted">{t(`${I}.someOff`, { n: formatNumber(data.insightSettings.disabled.length, fmt) })} <a href={appHref('progress', 'settings')}>{t(`${I}.tabs.settings`)}</a></p>
      )}
      {fresh.length === 0 && (
        <EmptyState icon="check" title={t(`${I}.emptyTitle`)} description={t(`${I}.emptyDesc`, { level: t(`${I}.levels.${data.insightSettings.sensitivity}`) })} />
      )}
      {fresh.map(({ i }) => <InsightCard key={`${i.key}-${i.subject}`} i={i} data={data} />)}
      {handled.length > 0 && (
        <section className="st-stack" aria-labelledby="in-handled">
          <h2 id="in-handled" className="st-section__title">{t(`${I}.handledTitle`)}</h2>
          {handled.map(({ i, v }) => <InsightCard key={`${i.key}-${i.subject}`} i={i} data={data} response={v.state === 'answered' ? v.response : undefined} compact />)}
        </section>
      )}
      {hidden.length > 0 && (
        <details className="in-evidence" data-testid="insights-hidden">
          <summary>{t(`${I}.hiddenTitle`, { n: formatNumber(hidden.length, fmt) })}</summary>
          <ul className="st-plain st-stack">
            {hidden.map(({ i, v }) => (
              <li key={`${i.key}-${i.subject}`} className="in-row" data-insight={i.key} data-subject={i.subject}>
                <span className="in-row__main">{t(`${I}.rules.${i.key}.short`)}
                  {v.state === 'hidden' && v.response.status === 'snoozed' && v.response.snoozedUntil && <span className="st-small st-muted"> · {t(`${I}.until`, { d: formatDate(new Date(v.response.snoozedUntil), fmt, 'short') })}</span>}
                </span>
                <Button size="sm" disabledReason={writeReason} onClick={() => { if (v.state === 'hidden') void act(() => deleteResponse(v.response.id), t(`${I}.toast.shown`)); }} data-testid="insight-show">{t(`${I}.showAgain`)}</Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ progress facts (§27)

function Metric({ id, label, value, sub, raw }: { id: string; label: string; value: string; sub?: string; raw: number }) {
  return (
    <li className="pr-stat" data-testid={`metric-${id}`} data-value={raw}>
      <span className="pr-stat__text">
        <span className="pr-stat__label">{label}</span>
        <span className="pr-stat__value num">{value}</span>
        {sub && <span className="pr-stat__sub">{sub}</span>}
      </span>
    </li>
  );
}

function StatsTab({ data }: { data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const { ctx } = useInsights(data);
  const dur = useDuration();
  const scale = useScaleText();
  const examName = useExamName();
  const [period, setPeriod] = useState<Period>('week');
  const sem = homeSemester(data.semesters, today);
  const ids = sem ? semesterCourseIds(data.courses, sem.id) : null;
  const r = periodRange(period, ctx, sem);
  const f = rates(data, r.from, r.to, ctx, period === 'semester' ? ids : null);
  const pct = (a: number, b: number) => { const x = ratio(a, b); return x === null ? '—' : `${formatNumber(Math.round(x * 100), fmt)}${t(`${I}.pct`)}`; };
  const cmp = compare(data.items, data.sessions, r, settings.timeZone).total;
  const courses = sem ? data.courses.filter((c) => c.semesterId === sem.id && !c.archivedAt && c.status !== 'withdrawn') : [];
  const exams = data.exams.filter((x) => examPhase(x, ctx.now) === 'upcoming' && (!ids || ids.has(x.courseId))).sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, 6);
  const goals = sem ? data.goals.filter((g) => g.semesterId === sem.id) : [];
  const history = [...data.semesters].sort((a, b) => a.startsOn.localeCompare(b.startsOn))
    .map((s) => { const sy = systemFor(s, data.systems); return { s, sy, a: average(semesterLines(data, s.id, sy)) }; }).filter((h) => h.a.value !== null);
  const range = `${formatDate(noonOf(r.from, settings.timeZone), fmt, 'short')} – ${formatDate(noonOf(r.to, settings.timeZone), fmt, 'short')}`;
  return (
    <div className="st-stack" data-testid="progress-stats">
      <div className="st-filters">
        <Select name="progress-period" label={t(`${I}.stats.period`)} value={period} options={(['week', 'month', 'semester'] as Period[]).filter((p) => p !== 'semester' || sem).map((p) => ({ value: p, label: t(`${I}.stats.periods.${p}`) }))}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => setPeriod(e.target.value as Period)} />
        <p className="st-small st-muted">{range}</p>
      </div>
      <ul className="pr-stats" data-testid="progress-metrics">
        <Metric id="lectures" raw={f.lecturesDone} label={t(`${I}.stats.lectures`)} value={pct(f.lecturesDone, f.lecturesPassed)} sub={t(`${I}.stats.ofN`, { a: formatNumber(f.lecturesDone, fmt), b: formatNumber(f.lecturesPassed, fmt) })} />
        <Metric id="tasks" raw={f.tasksDone} label={t(`${I}.stats.tasks`)} value={pct(f.tasksDone, f.tasksDue)} sub={t(`${I}.stats.ofN`, { a: formatNumber(f.tasksDone, fmt), b: formatNumber(f.tasksDue, fmt) })} />
        <Metric id="overdue" raw={f.overdue} label={t(`${I}.stats.overdue`)} value={formatNumber(f.overdue, fmt)} sub={t(`${I}.stats.now`)} />
        <Metric id="study" raw={f.studySeconds} label={t(`${I}.stats.study`)} value={dur(f.studySeconds)} sub={t(`${I}.stats.days`, { a: formatNumber(f.studyDays, fmt), b: formatNumber(f.days, fmt) })} />
      </ul>
      {f.lecturesPassed + f.tasksDue + f.studySeconds === 0 && <p className="st-small st-muted">{t(`${I}.stats.noData`)}</p>}
      <div className="st-grid">
        <Card title={t(`${I}.stats.plannedTitle`)} headingLevel={2}>
          <dl className="st-dl" data-testid="progress-planned">
            <dt>{t(`${I}.stats.planned`)}</dt><dd className="num">{dur(cmp.plannedMinutes * 60)}</dd>
            <dt>{t(`${I}.stats.actual`)}</dt><dd className="num">{dur(cmp.actualSeconds)}</dd>
            <dt>{t(`${I}.stats.itemsDone`)}</dt><dd className="num">{t(`${I}.stats.ofN`, { a: formatNumber(cmp.itemsDone, fmt), b: formatNumber(cmp.itemsTotal, fmt) })}</dd>
          </dl>
          {cmp.itemsTotal === 0 && <p className="st-small st-muted">{t(`${I}.stats.noPlan`)}</p>}
        </Card>
        <Card title={t(`${I}.stats.examsTitle`)} headingLevel={2}>
          {exams.length === 0 ? <p className="st-small st-muted">{t(`${I}.stats.noExams`)}</p> : (
            <ul className="st-plain st-stack" data-testid="progress-exams">
              {exams.map((x) => {
                const p = examPrep(data.tasks, x.id);
                const h = recentSeconds(data, ctx, 14, x.courseId, x.id);
                return <li key={x.id}><a href={appHref('exams', x.id)}>{examName(x, data)}</a> <span className="st-small st-muted">· {p.total ? t(`${I}.stats.prep`, { a: formatNumber(p.done, fmt), b: formatNumber(p.total, fmt) }) : t(`${I}.stats.noPrep`)} · {t(`${I}.stats.recent`, { v: dur(h) })}</span></li>;
              })}
            </ul>
          )}
        </Card>
      </div>
      {courses.length > 0 && (
        <section className="st-stack" aria-labelledby="pg-courses">
          <h2 id="pg-courses" className="st-section__title">{t(`${I}.stats.coursesTitle`)}</h2>
          <div className="ui-table-wrap" role="region" aria-labelledby="pg-courses" tabIndex={0}>
            <table className="ui-table" data-testid="progress-courses">
              <thead><tr><th scope="col">{t(`${I}.stats.course`)}</th><th scope="col" className="is-end">{t(`${I}.stats.lectureRate`)}</th>
                <th scope="col" className="is-end">{t(`${I}.stats.backlog`)}</th><th scope="col" className="is-end">{t(`${I}.stats.recentStudy`)}</th></tr></thead>
              <tbody>{courses.map((c) => {
                const p = courseProgress(data.lectures, c.id, ctx.now);
                return (
                  <tr key={c.id} data-course={c.id}>
                    <td><a href={appHref('courses', c.id)}>{c.name}</a></td>
                    <td className="is-end num">{p.ratio === null ? '—' : `${formatNumber(Math.round(p.ratio * 100), fmt)}${t(`${I}.pct`)}`}</td>
                    <td className="is-end num">{formatNumber(p.passed - p.done, fmt)}</td>
                    <td className="is-end num">{dur(recentSeconds(data, ctx, 14, c.id))}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </section>
      )}
      <div className="st-grid">
        {sem && (
          <Card title={t(`${I}.stats.goalsTitle`)} headingLevel={2}>
            {goals.length === 0 ? <p className="st-small st-muted">{t(`${I}.stats.noGoals`)} <a href={appHref('planner', 'goals')}>{t(`${I}.stats.toGoals`)}</a></p> : (
              <ul className="st-plain st-stack" data-testid="progress-goals">
                {goals.map((g) => { const gp = goalProgress(g, data, sem, settings.timeZone); return <li key={g.id}>{g.title || t(`product.student.planner.goal.kind.${g.kind}`)} · <span className="num">{gp.ratio === null ? (gp.done ? t(`${I}.stats.goalDone`) : '—') : `${formatNumber(Math.min(100, Math.round(gp.ratio * 100)), fmt)}${t(`${I}.pct`)}`}</span></li>; })}
              </ul>
            )}
          </Card>
        )}
        <Card title={t(`${I}.stats.gradesTitle`)} headingLevel={2}>
          {history.length === 0 ? <p className="st-small st-muted">{t(`${I}.stats.noGrades`)} <a href={appHref('grades')}>{t(`${I}.stats.toGrades`)}</a></p> : (
            <ul className="st-plain st-stack" data-testid="progress-grades">
              {history.map(({ s, sy, a }) => <li key={s.id}>{s.name} · <strong className="num">{scale(a.value, sy)}</strong> {a.estimated && <Badge tone="gold">{t('product.student.grades.kind.estimate')}</Badge>}</li>)}
            </ul>
          )}
        </Card>
        <Card title={t(`${I}.stats.revisionTitle`)} headingLevel={2}>
          <RevisionActivity data={data} from={r.from} to={r.to} ids={period === 'semester' ? ids : null} />
        </Card>
      </div>
      <HowComputed text={t(`${I}.stats.how`)} />
    </div>
  );
}

/** Phase 7B (§27: revision activity): card reviews and quiz answers in the period, from the student's log only. */
function RevisionActivity({ data, from, to, ids }: { data: AcademicData; from: string; to: string; ids: Set<string> | null }) {
  const { t, fmt, settings } = useApp();
  const a = reviewActivity(data, from, to, (iso) => dayKey(new Date(iso), settings.timeZone), ids);
  const n = (v: number) => formatNumber(v, fmt);
  if (!a.reviews && !a.answers && !a.quizzes) {
    return <p className="st-small st-muted" data-testid="progress-revision" data-reviews={0}>{t(`${I}.stats.revisionNone`)} <a href={appHref('review')}>{t(`${I}.stats.toReview`)}</a></p>;
  }
  return (
    <div className="st-stack">
      <dl className="st-dl" data-testid="progress-revision" data-reviews={a.reviews} data-answers={a.answers}>
        <dt>{t(`${I}.stats.cardReviews`)}</dt><dd className="num">{n(a.reviews)}</dd>
        <dt>{t(`${I}.stats.quizAnswers`)}</dt><dd className="num">{n(a.answers)}{a.correctShare !== null && <> · {t(`${I}.stats.rightShare`, { v: `${n(Math.round(a.correctShare * 100))}${t(`${I}.pct`)}` })}</>}</dd>
        <dt>{t(`${I}.stats.quizzes`)}</dt><dd className="num">{n(a.quizzes)}</dd>
        <dt>{t(`${I}.stats.revisionDays`)}</dt><dd className="num">{n(a.days)}</dd>
        <dt>{t(`${I}.stats.weakNow`)}</dt><dd className="num">{a.weak > 0 ? <a href={appHref('review', 'weak')}>{n(a.weak)}</a> : n(0)}</dd>
      </dl>
      <p className="st-small st-muted">{t(`${I}.stats.revisionHow`)}</p>
    </div>
  );
}

// ------------------------------------------------------------------ workload indicators

function LoadTab({ data }: { data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const { ctx } = useInsights(data);
  const dur = useDuration();
  const weekStart = useWeekStart();
  const sem = homeSemester(data.semesters, today);
  if (!sem) return <EmptyState icon="grad" title={t(`${I}.load.noSemester`)} />;
  const weeks = workload(data, sem, weekStart, today, settings.timeZone);
  const cur = Math.max(0, weeks.findIndex((w) => w.current));
  const shown = weeks.slice(cur, cur + 6);
  const max = Math.max(1, ...shown.map((w) => w.tasksDue + w.exams * 2 + w.lectures * 0.25));
  const courses = data.courses.filter((c) => c.semesterId === sem.id && !c.archivedAt && c.status !== 'withdrawn' && c.credits > 0);
  const credits = courses.reduce((s, c) => s + c.credits, 0);
  const total = recentSeconds(data, ctx, 14, null);
  return (
    <div className="st-stack" data-testid="progress-load">
      <Card title={t(`${I}.load.weeksTitle`)} headingLevel={2}>
        <ul className="st-plain in-weeks" data-testid="load-weeks">
          {shown.map((w) => {
            const score = w.tasksDue + w.exams * 2 + w.lectures * 0.25;
            return (
              <li key={w.from} className={w.current ? 'is-current' : ''} data-week={w.from} data-deadlines={w.tasksDue + w.exams}>
                <span className="in-weeks__label">{formatDate(noonOf(w.from, settings.timeZone), fmt, 'short')}{w.current && <> <Badge tone="brand">{t(`${I}.load.thisWeek`)}</Badge></>}</span>
                <span className="in-weeks__bar" aria-hidden="true"><span style={{ inlineSize: `${Math.round((score / max) * 100)}%` }} /></span>
                <span className="st-small">{t(`${I}.load.weekLine`, { l: formatNumber(w.lectures, fmt), t: formatNumber(w.tasksDue, fmt), x: formatNumber(w.exams, fmt) })}</span>
              </li>
            );
          })}
        </ul>
        <HowComputed text={t(`${I}.load.howWeeks`)} />
      </Card>
      <Card title={t(`${I}.load.sharesTitle`)} headingLevel={2}>
        {total < 3600 || credits <= 0 ? <p className="st-small st-muted">{t(`${I}.load.sharesNone`)}</p> : (
          <div className="ui-table-wrap" role="region" aria-label={t(`${I}.load.sharesTitle`)} tabIndex={0}>
            <table className="ui-table" data-testid="load-shares">
              <thead><tr><th scope="col">{t(`${I}.stats.course`)}</th><th scope="col" className="is-end">{t(`${I}.load.credits`)}</th>
                <th scope="col" className="is-end">{t(`${I}.load.creditShare`)}</th><th scope="col" className="is-end">{t(`${I}.load.studyShare`)}</th></tr></thead>
              <tbody>{courses.map((c) => {
                const s = recentSeconds(data, ctx, 14, c.id);
                return <tr key={c.id} data-course={c.id}><td>{c.name}</td><td className="is-end num">{formatCredits(c.credits, fmt)}</td>
                  <td className="is-end num">{formatNumber(Math.round((c.credits / credits) * 100), fmt)}{t(`${I}.pct`)}</td>
                  <td className="is-end num">{formatNumber(Math.round((s / total) * 100), fmt)}{t(`${I}.pct`)} <span className="st-small st-muted">({dur(s)})</span></td></tr>;
              })}</tbody>
            </table>
          </div>
        )}
        <HowComputed text={t(`${I}.load.howShares`)} />
      </Card>
      <p className="st-small st-muted">{t(`${I}.load.week`, { from: formatDate(noonOf(weekOf(today, weekStart).from, settings.timeZone), fmt, 'short') })}</p>
    </div>
  );
}

// ------------------------------------------------------------------ settings (Q-31)

function SettingsTab({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const cur = data.insightSettings;
  const [sens, setSens] = useState<Sensitivity>(cur.sensitivity);
  const [off, setOff] = useState<RuleKey[]>(cur.disabled);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy || writeReason) return;
    setBusy(true);
    await act(() => saveInsightSettings(cur, { sensitivity: sens, disabled: off }), t(`${I}.toast.settings`));
    setBusy(false);
  };
  const th = (k: RuleKey) => {
    const v = THRESHOLDS[k][sens] as Record<string, number>;
    return t(`${I}.rules.${k}.limit`, Object.fromEntries(Object.entries(v).map(([a, b]) => [a, formatNumber(a === 'ratio' ? Math.round(b * 100) : a === 'factor' && k === 'course_neglected' ? Math.round(b * 100) : b, fmt, Number.isInteger(b) || a === 'ratio' || k === 'course_neglected' ? 0 : 1)])));
  };
  return (
    <div className="st-stack" data-testid="insights-settings">
      <Card title={t(`${I}.settings.title`)} headingLevel={2}>
        <div className="st-stack">
          <RadioGroup name="insight-sensitivity" legend={t(`${I}.settings.sensitivity`)} value={sens} onChange={(v: string) => setSens(v as Sensitivity)}
            options={SENSITIVITIES.map((s) => ({ value: s, label: t(`${I}.levels.${s}`) }))} />
          <p className="st-small st-muted" data-testid="sensitivity-hint">{t(`${I}.settings.levelHint.${sens}`)}</p>
          <fieldset className="st-stack">
            <legend className="ui-field__label">{t(`${I}.settings.rules`)}</legend>
            {RULE_KEYS.map((k) => (
              <div key={k} data-rule={k}>
                <Checkbox name={`rule-${k}`} label={t(`${I}.rules.${k}.short`)} checked={!off.includes(k)}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setOff((x) => (e.target.checked ? x.filter((y) => y !== k) : [...x, k]))} />
                <p className="st-small st-muted in-limit">{th(k)}</p>
              </div>
            ))}
          </fieldset>
          <div><Button variant="primary" loading={busy} disabledReason={writeReason} onClick={() => { void save(); }} data-testid="insights-settings-save">{t(`${I}.settings.save`)}</Button></div>
        </div>
      </Card>
    </div>
  );
}
