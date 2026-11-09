import { useApp } from '../../../i18n/I18nProvider';
import { Card, Progress, Table } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { useClock } from '../../../lib/clock';
import { addDaysKey, dayKey, startOfWeekKey, noonOf } from '../../../lib/tz';
import { formatDate, formatNumber, formatPercent } from '../../../lib/format';
import { CourseTag, HowComputed, PageHeader, QueryView, SampleBadge } from '../common';
import { useStudentPrefs } from '../state';
import { useStudy, type StudyData } from '../useStudy';
import { gradeText } from '../when';

/** Deterministic per-course derivations from the sample records + reference clock (plan §6.3). */
function courseRows(d: StudyData, now: Date) {
  return d.courses.map((c) => {
    const past = d.lectures.filter((l) => l.courseId === c.id && new Date(l.endsAt) <= now);
    const attended = past.filter((l) => l.status === 'attended').length;
    const due = d.tasks.filter((x) => x.courseId === c.id && new Date(x.dueAt) <= now);
    const done = due.filter((x) => x.status === 'done').length;
    return { c, past: past.length, attended, due: due.length, done, backlog: past.filter((l) => l.status === 'backlog').length };
  });
}

/** D-20: academic indicators only — no points, badges or streaks. Every chart has a table alternative. */
export function ProgressPage() {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const { prefs } = useStudentPrefs();
  const q = useStudy();
  return (
    <div className="st-page" data-page="progress">
      <PageHeader title={t('student.nav.progress')} badge={<SampleBadge />} description={t('student.progress.desc')} />
      <QueryView q={q} label={t('student.nav.progress')} lines={8}>
        {(d) => {
          if (!d.courses.length) return <EmptyState icon="chart" title={t('student.home.noCourses')} />;
          const rows = courseRows(d, now);
          const tz = settings.timeZone;
          const thisWeek = startOfWeekKey(dayKey(now, tz), prefs.weekStart);
          const weeks = [-3, -2, -1, 0].map((w) => {
            const s = addDaysKey(thisWeek, w * 7); const e = addDaysKey(s, 6);
            const ls = d.lectures.filter((l) => { const k = dayKey(new Date(l.startsAt), tz); return k >= s && k <= e && new Date(l.endsAt) <= now; });
            return { s, total: ls.length, attended: ls.filter((l) => l.status === 'attended').length };
          });
          const maxW = Math.max(1, ...weeks.map((w) => w.total));
          return (
            <>
              <section className="st-section" aria-labelledby="pr-courses">
                <h2 id="pr-courses" className="st-section__title">{t('student.progress.byCourse')}</h2>
                <div className="st-grid">
                  {rows.map((r) => (
                    <Card key={r.c.id} title={r.c.name} data-course={r.c.id}>
                      <div className="st-stack">
                        <Progress value={r.c.progressSample * 100} label={t('student.courses.progress')} valueText={formatPercent(r.c.progressSample, fmt)} />
                        <Progress tone="gold" value={r.past ? (r.attended / r.past) * 100 : 0} label={t('student.progress.attendance')} valueText={`${formatNumber(r.attended, fmt)}/${formatNumber(r.past, fmt)}`} />
                        <Progress tone="gold" value={r.due ? (r.done / r.due) * 100 : 0} label={t('student.progress.tasksDone')} valueText={`${formatNumber(r.done, fmt)}/${formatNumber(r.due, fmt)}`} />
                        {r.backlog > 0 && <p className="st-small st-warn-text">{t('student.progress.backlog', { n: formatNumber(r.backlog, fmt) })}</p>}
                      </div>
                    </Card>
                  ))}
                </div>
                <HowComputed text={t('student.how.progressPage')} />
              </section>
              <section className="st-section" aria-labelledby="pr-weeks">
                <h2 id="pr-weeks" className="st-section__title">{t('student.progress.weeks')}</h2>
                <div className="st-bars" aria-hidden="true">
                  {weeks.map((w) => (
                    <div key={w.s} className="st-bars__col">
                      <div className="st-bars__track">
                        <div className="st-bars__total" style={{ blockSize: `${(w.total / maxW) * 100}%` }}>
                          <div className="st-bars__fill" style={{ blockSize: `${w.total ? (w.attended / w.total) * 100 : 0}%` }} />
                        </div>
                      </div>
                      <span className="st-small">{formatDate(noonOf(w.s, tz), fmt, 'short')}</span>
                    </div>
                  ))}
                </div>
                <Table caption={t('student.progress.weeksTable')} rows={weeks} rowKey={(w) => w.s} columns={[
                  { key: 'w', header: t('student.progress.weekOf'), render: (w) => formatDate(noonOf(w.s, tz), fmt, 'short') },
                  { key: 't', header: t('student.progress.held'), numeric: true, render: (w) => formatNumber(w.total, fmt) },
                  { key: 'a', header: t('student.progress.attendedCol'), numeric: true, render: (w) => formatNumber(w.attended, fmt) },
                ]} />
              </section>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

/** Rev. 2 §6.4: one scheme per student, no conversion, no letter grades; items shown as they are. */
export function GradesPage() {
  const { t, fmt } = useApp();
  const q = useStudy();
  return (
    <div className="st-page" data-page="grades">
      <PageHeader title={t('student.nav.grades')} badge={<SampleBadge />} description={t('student.grades.desc')} />
      <QueryView q={q} label={t('student.nav.grades')} lines={8}>
        {(d) => {
          const scheme = d.profile.gradingScheme;
          return (
            <>
              {d.gpa ? (
                <div className="st-grid">
                  <Card title={t('student.home.gpaSemester')}><p className="st-stats__v num" data-testid="gpa-semester">{gradeText(d.gpa.semester, scheme, fmt)}</p></Card>
                  <Card title={t('student.home.gpaCumulative')}><p className="st-stats__v num" data-testid="gpa-cumulative">{gradeText(d.gpa.cumulative, scheme, fmt)}</p></Card>
                  <Card title={t('student.grades.scheme')}><p>{t(`student.scheme.${scheme}`)}</p><p className="st-small st-muted">{t('student.grades.noConversion')}</p></Card>
                </div>
              ) : <EmptyState icon="grad" title={t('student.home.noGpa')} />}
              <HowComputed text={t('student.how.gpa')} />
              {d.courses.map((c) => {
                const items = d.gradeItems.filter((g) => g.courseId === c.id);
                return (
                  <section key={c.id} className="st-section" aria-labelledby={`gr-${c.id}`}>
                    <h2 id={`gr-${c.id}`} className="st-section__title"><CourseTag name={c.name} tone={c.tone} /> <span className="st-small st-muted">· {t('student.grades.current', { v: gradeText(c.gradeSample, scheme, fmt) })}</span></h2>
                    <Table caption={t('student.course.gradesCaption', { name: c.name })} rows={items} rowKey={(g) => g.id}
                      empty={<EmptyState icon="grad" title={t('student.course.noGrades')} />}
                      columns={[
                        { key: 'i', header: t('student.course.item'), render: (g) => g.title },
                        { key: 'w', header: t('student.exams.weight'), numeric: true, render: (g) => formatPercent(g.weightPct / 100, fmt) },
                        { key: 's', header: t('student.course.score'), numeric: true, render: (g) => (g.score === null ? t('student.course.pending') : `${formatNumber(g.score, fmt, g.score % 1 ? 1 : 0)} / ${formatNumber(g.maxScore, fmt)}`) },
                      ]} />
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
