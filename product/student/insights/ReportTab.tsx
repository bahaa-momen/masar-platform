import { useEffect, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../../src/i18n/I18nProvider';
import { useAuth } from '../../../src/services/auth';
import { Button, Select } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { noonOf } from '../../../src/lib/tz';
import { useAcademic } from '../courses/AcademicProvider';
import { formatCredits } from '../courses/parts';
import type { AcademicData, Semester } from '../courses/api';
import { homeSemester, examPhase } from '../planning/model';
import { useExamName } from '../planning/parts';
import { courseProgress } from '../schedule/model';
import { sessionsIn } from '../focus/model';
import { useDuration } from '../focus/parts';
import { goalProgress, semesterCourseIds } from '../planner/model';
import { average, courseOutcome, componentsOf, cumulative, defaultSystem, resultOf, semesterLines, systemFor, type Outcome } from '../grades/model';
import { useScaleText } from '../grades/parts';
import { periodRange, rates, ratio } from './model';
import { I } from './parts';
import { useInsights } from './InsightsPages';

const R = `${I}.report`;

/**
 * Phase 13I (owner, 2026-11-26): the semester report — one printable page per semester (grades and the
 * average, lecture progress and absences, study time, tasks, exams, goals), saved as a PDF with the
 * browser's own "Save as PDF". No library: the same report is rendered twice — as a paper-like
 * preview in the tab, and in a print-only copy under <body> that is the only thing a print shows
 * (so the app's bars and menus never reach the PDF). The paper colours are fixed (light) in both
 * themes, from the --rp-* tokens in tokens.css.
 */
export function ReportTab({ data }: { data: AcademicData }) {
  const { t } = useApp();
  const { today } = useAcademic();
  const semesters = [...data.semesters].sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  const [semId, setSemId] = useState<string>(() => homeSemester(data.semesters, today)?.id ?? semesters[0]?.id ?? '');
  const sem = data.semesters.find((s) => s.id === semId) ?? null;
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const el = document.createElement('div');
    el.className = 'rp-print-root';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    setHost(el);
    return () => { el.remove(); };
  }, []);
  if (!sem) return <EmptyState title={t(`${R}.noSemester`)} description={t(`${R}.noSemesterDesc`)} />;
  return (
    <div className="st-stack" data-testid="progress-report">
      <p className="st-small st-muted">{t(`${R}.intro`)}</p>
      <div className="rp-controls">
        <Select name="report-semester" label={t(`${R}.semester`)} value={sem.id}
          options={semesters.map((s) => ({ value: s.id, label: s.name }))}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => setSemId(e.target.value)} />
        <div className="rp-actions"><Button variant="primary" icon="download" onClick={() => window.print()} data-testid="report-print">{t(`${R}.print`)}</Button></div>
      </div>
      <p className="st-small st-muted">{t(`${R}.printHint`)}</p>
      <div className="rp-preview" data-testid="report-preview"><Report data={data} sem={sem} /></div>
      {host && createPortal(<Report data={data} sem={sem} />, host)}
    </div>
  );
}

function Report({ data, sem }: { data: AcademicData; sem: Semester }) {
  const { t, fmt, settings } = useApp();
  const { session } = useAuth();
  const { ctx } = useInsights(data);
  const dur = useDuration();
  const scale = useScaleText();
  const examName = useExamName();
  const zone = settings.timeZone;
  const sys = systemFor(sem, data.systems);
  const ids = semesterCourseIds(data.courses, sem.id);
  const range = periodRange('semester', ctx, sem);
  const f = rates(data, range.from, range.to, ctx, ids);
  const avg = average(semesterLines(data, sem.id, sys));
  const def = defaultSystem(data.systems);
  const cum = cumulative(data);
  const sessions = sessionsIn(data.sessions, range.from, range.to, zone);
  const courses = data.courses.filter((c) => c.semesterId === sem.id).sort((a, b) => a.name.localeCompare(b.name));
  const exams = data.exams.filter((x) => ids.has(x.courseId)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const goals = data.goals.filter((g) => g.semesterId === sem.id);
  const pct = (a: number, b: number) => { const x = ratio(a, b); return x === null ? '—' : `${formatNumber(Math.round(x * 100), fmt)}${t(`${I}.pct`)}`; };
  const day = (key: string) => formatDate(noonOf(key, zone), fmt, 'short');
  const name = (session?.user.fullName ?? '').trim();
  const resultText = (o: Outcome): string => {
    if (o.kind === 'official' || o.kind === 'estimate') {
      const value = scale(o.value, sys);
      return o.letter ? `${o.letter} · ${value}` : value;
    }
    if (o.kind === 'notCounted') return t(`product.student.grades.notCounted.${o.reason}`);
    if (o.kind === 'missing') return t(`product.student.grades.missing.${o.reason}`);
    return '—';
  };
  return (
    <article className="rp-paper" dir={settings.language === 'ar' ? 'rtl' : 'ltr'} lang={settings.language}>
      <header className="rp-head">
        <img className="rp-logo" src="/icons/mark-96.png?v=3" alt="" width={44} height={44} />
        <div className="rp-head__text">
          <p className="rp-brand">{t(`${R}.brand`)}</p>
          <h1 className="rp-title">{t(`${R}.title`, { semester: sem.name })}</h1>
          <p className="rp-sub">{name ? `${name} · ` : ''}{day(sem.startsOn)} – {day(sem.endsOn)}</p>
        </div>
        <p className="rp-date">{t(`${R}.generated`, { date: formatDate(ctx.now, fmt, 'long') })}</p>
      </header>

      <section className="rp-tiles" aria-label={t(`${R}.summary`)}>
        <Tile label={t(`${R}.avg`)} value={scale(avg.value, sys)} note={avg.value === null ? t(`${R}.avgNone`) : avg.estimated ? t(`${R}.estimated`) : t(`${R}.credits`, { n: formatCredits(avg.credits, fmt) })} />
        <Tile label={t(`${R}.cumulative`)} value={cum.status === 'ok' ? scale(cum.value, def) : '—'} note={cum.status === 'ok' && cum.value !== null ? t(`${R}.credits`, { n: formatCredits(cum.credits, fmt) }) : t(`${R}.cumNone`)} />
        <Tile label={t(`${I}.stats.lectures`)} value={pct(f.lecturesDone, f.lecturesPassed)} note={t(`${I}.stats.ofN`, { a: formatNumber(f.lecturesDone, fmt), b: formatNumber(f.lecturesPassed, fmt) })} />
        <Tile label={t(`${I}.stats.tasks`)} value={pct(f.tasksDone, f.tasksDue)} note={t(`${I}.stats.ofN`, { a: formatNumber(f.tasksDone, fmt), b: formatNumber(f.tasksDue, fmt) })} />
        <Tile label={t(`${I}.stats.study`)} value={dur(f.studySeconds)} note={t(`${I}.stats.days`, { a: formatNumber(f.studyDays, fmt), b: formatNumber(f.days, fmt) })} />
      </section>

      <Block title={t(`${R}.coursesTitle`)}>
        {courses.length === 0 ? <p className="rp-muted">{t(`${R}.noCourses`)}</p> : (
          <div className="rp-tablewrap"><table className="rp-table">
            <thead><tr>
              <th scope="col">{t(`${I}.stats.course`)}</th>
              <th scope="col" className="is-end">{t(`${R}.colCredits`)}</th>
              <th scope="col">{t(`${R}.colResult`)}</th>
              <th scope="col" className="is-end">{t(`${R}.colLectures`)}</th>
              <th scope="col" className="is-end">{t(`${R}.colAbsent`)}</th>
              <th scope="col" className="is-end">{t(`${R}.colStudy`)}</th>
            </tr></thead>
            <tbody>{courses.map((c) => {
              const o = courseOutcome(c, resultOf(data.results, c.id), componentsOf(data.components, c.id), sys);
              const p = courseProgress(data.lectures, c.id, ctx.now);
              const absent = data.lectures.filter((l) => l.courseId === c.id && !l.cancelledAt && l.attendance === 'absent').length;
              const studied = sessions.filter((s) => s.courseId === c.id).reduce((sum, s) => sum + s.activeSeconds, 0);
              return (
                <tr key={c.id}>
                  <td>{c.name}{c.code ? <span className="rp-muted"> · {c.code}</span> : null}</td>
                  <td className="is-end num">{formatCredits(c.credits, fmt)}</td>
                  <td>{resultText(o)}{o.kind === 'estimate' ? <span className="rp-muted"> ({t('product.student.grades.kind.estimate')})</span> : null}</td>
                  <td className="is-end num">{t(`${I}.stats.ofN`, { a: formatNumber(p.done, fmt), b: formatNumber(p.passed, fmt) })}</td>
                  <td className="is-end num">{formatNumber(absent, fmt)}</td>
                  <td className="is-end num">{dur(studied)}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Block>

      <div className="rp-cols">
        <Block title={t(`${R}.examsTitle`)}>
          {exams.length === 0 ? <p className="rp-muted">{t(`${R}.noExams`)}</p> : (
            <ul className="rp-list">{exams.map((x) => (
              <li key={x.id}><span>{examName(x, data)}</span><span className="rp-muted num">{formatDate(new Date(x.startsAt), fmt, 'short')} · {t(`${R}.phase.${examPhase(x, ctx.now) === 'upcoming' ? 'upcoming' : 'past'}`)}</span></li>
            ))}</ul>
          )}
        </Block>
        <Block title={t(`${R}.goalsTitle`)}>
          {goals.length === 0 ? <p className="rp-muted">{t(`${R}.noGoals`)}</p> : (
            <ul className="rp-list">{goals.map((g) => {
              const gp = goalProgress(g, data, sem, zone);
              return <li key={g.id}><span>{g.title || t(`product.student.planner.goal.kind.${g.kind}`)}</span><span className="rp-muted num">{gp.ratio === null ? (gp.done ? t(`${I}.stats.goalDone`) : '—') : `${formatNumber(Math.min(100, Math.round(gp.ratio * 100)), fmt)}${t(`${I}.pct`)}`}</span></li>;
            })}</ul>
          )}
        </Block>
      </div>

      <footer className="rp-foot">
        <p>{t(`${R}.footNote`)}</p>
        <p>{t(`${R}.footBrand`)}</p>
      </footer>
    </article>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="rp-tile"><p className="rp-tile__label">{label}</p><p className="rp-tile__value num">{value}</p><p className="rp-tile__note">{note}</p></div>;
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return <section className="rp-block"><h2 className="rp-block__title">{title}</h2>{children}</section>;
}
