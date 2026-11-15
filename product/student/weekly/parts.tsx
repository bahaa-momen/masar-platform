import { useId, useMemo, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Select, TextArea, TextField } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/useNow';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { defaultSemesterId } from '../courses/model';
import { formatDay } from '../courses/parts';
import { createRecordedLectures, updateLecture, type AcademicData, type Lecture } from '../courses/api';
import { lectureNumbers, wallInstant } from '../schedule/model';
import { CourseDot, useLectureName, useWeekStart } from '../schedule/parts';
import { INBOX_MAX_LINES, absenceSummary, isAvailable, isSeen, lectureWeek, nextNumber, planInbox, validateInbox, weekNumber, weekSummary, type InboxRow } from './model';
import './weekly.css';

import { W } from './keys';
import { DueReviews } from './reviewParts';
export { W };

/** "Week 3" of a lecture's semester (nothing when unknown). */
export function WeekBadge({ l, data }: { l: Lecture; data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const weekStart = useWeekStart();
  const n = lectureWeek(l, data.courses, data.semesters, weekStart, settings.timeZone);
  if (!n) return null;
  return <span className="ps-delivery" data-testid="week-badge" data-week={n}><Badge tone="neutral">{t(`${W}.weekN`, { n: formatNumber(n, fmt) })}</Badge></span>;
}

/** "Seen" badge: watched, or attended in person. */
export function SeenBadge({ l }: { l: Lecture }) {
  const { t } = useApp();
  if (!l.watchedAt) return null;
  return <span className="ps-delivery" data-testid="watched-badge"><Badge tone="brand">{t(`${W}.watched`)}</Badge></span>;
}

/** Watching as its own stage (W-3 a): never touches the study status. Only for online, blended and recorded lectures. */
export function WatchSelect({ l, compact, label }: { l: Lecture; compact?: boolean; label: string }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  if (l.delivery === 'in_person') return null;
  return (
    <Select name={`watch-${l.id}`} label={label} className={compact ? 'ps-sr-label' : undefined}
      value={l.watchedAt ? 'watched' : 'not_watched'} disabled={Boolean(writeReason)} disabledReason={compact ? undefined : writeReason} data-testid="lecture-watch"
      options={(['not_watched', 'watched'] as const).map((s) => ({ value: s, label: t(`${W}.watch.${s}`) }))}
      onChange={(ev: ChangeEvent<HTMLSelectElement>) => {
        if (writeReason) return;
        const watchedAt = ev.target.value === 'watched' ? new Date().toISOString() : null;
        void act(() => updateLecture(l.id, { watchedAt }), t(`${W}.toast.watchSaved`));
      }} />
  );
}

/** Lecture page facts of L-2A: academic week, publish day, watched on. */
export function LectureWeekFacts({ l, data }: { l: Lecture; data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const weekStart = useWeekStart();
  const n = lectureWeek(l, data.courses, data.semesters, weekStart, settings.timeZone);
  return (
    <>
      <dt>{t(`${W}.week`)}</dt><dd data-testid="lecture-week">{n ? t(`${W}.weekN`, { n: formatNumber(n, fmt) }) : t(`${W}.noWeek`)}</dd>
      {l.publishedOn && <><dt>{t(`${W}.publishedOn`)}</dt><dd data-testid="lecture-published">{formatDay(l.publishedOn, fmt)}</dd></>}
      {l.building && <><dt>{t(`${W}.inperson.building`)}</dt><dd data-testid="lecture-building">{l.building}</dd></>}
      <MakeupFacts l={l} data={data} />
      {l.delivery !== 'in_person' && <><dt>{t(`${W}.watchLabel`)}</dt><dd data-testid="lecture-watched">{l.watchedAt
        ? t(`${W}.watchedOn`, { day: formatDay(l.watchedAt.slice(0, 10), fmt) }) : t(`${W}.watch.not_watched`)}</dd></>}
    </>
  );
}

/** L-2D: "make-up for lecture n" / "made up by lecture n" on the lecture page. */
function MakeupFacts({ l, data }: { l: Lecture; data: AcademicData }) {
  const { t } = useApp();
  const name = useLectureName();
  const numbers = lectureNumbers(data.lectures);
  const of = l.makeupOf ? data.lectures.find((x) => x.id === l.makeupOf) : undefined;
  const by = data.lectures.find((x) => x.makeupOf === l.id);
  return (
    <>
      {of && <><dt>{t(`${W}.inperson.makeupOf`)}</dt><dd data-testid="lecture-makeup-of"><a href={appHref('lectures', of.id)}>{name(of, numbers.get(of.id))}</a></dd></>}
      {by && <><dt>{t(`${W}.inperson.madeUpBy`)}</dt><dd data-testid="lecture-made-up-by"><a href={appHref('lectures', by.id)}>{name(by, numbers.get(by.id))}</a></dd></>}
    </>
  );
}

/** L-2D (W-6 a): absences of a course over the lectures held, and the absence limit when she set one. */
export function AbsenceView({ data, courseId }: { data: AcademicData; courseId: string }) {
  const { t, fmt } = useApp();
  const now = useNow(60000);
  const c = data.courses.find((x) => x.id === courseId);
  if (!c) return null;
  const a = absenceSummary(data.lectures, c, now);
  if (!a.held || (!a.absent && !a.excused && !a.limit)) return null;
  const n = (x: number) => formatNumber(x, fmt);
  const pct = formatNumber(Math.round(a.ratio * 100), fmt);
  return (
    <div className="st-stack" data-testid="absence-summary" data-state={a.state} data-absent={a.absent} data-held={a.held} data-remaining={a.remaining ?? ''}>
      <p className="st-small">
        {t(`${W}.inperson.absences`, { n: n(a.absent), held: n(a.held), pct })}
        {a.excused > 0 && <> · {t(`${W}.inperson.excused`, { n: n(a.excused) })}</>}
        {a.limit !== null && <> · {t(`${W}.inperson.limit`, { pct: n(a.limit) })}</>}
      </p>
      {a.state === 'near' && <p className="pc-banner" role="note" data-testid="absence-near"><Icon name="alert" size={16} /> {t(`${W}.inperson.near`, { remaining: n(Math.max(0, a.remaining ?? 0)) })}</p>}
      {a.state === 'over' && <p className="ps-warn" role="alert" data-testid="absence-over"><Icon name="alert" size={16} /> {t(`${W}.inperson.over`)}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ "my study week" (H)

/** The current academic week: per course, lectures of the week, how many are seen and studied (separate numbers, no blended score). */
export function WeeklySummary({ data }: { data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const weekStart = useWeekStart();
  const now = useNow(60000);
  const semId = defaultSemesterId(data.semesters, today);
  const sem = data.semesters.find((s) => s.id === semId);
  if (!sem) return null;
  const s = weekSummary(data.lectures, data.courses, sem, weekStart, now, settings.timeZone);
  const n = (x: number) => formatNumber(x, fmt);
  return (
    <Card title={s.week ? t(`${W}.summary.title`, { n: n(s.week) }) : t(`${W}.summary.titleNoWeek`)} headingLevel={2} data-testid="weekly-summary" data-week={s.week ?? ''}>
      <p className="st-small st-muted">{t(`${W}.summary.range`, { from: formatDay(s.from, fmt), to: formatDay(s.to, fmt), semester: sem.name })}</p>
      {s.rows.length === 0 ? <p className="st-small" data-testid="weekly-empty">{t(`${W}.summary.empty`)}</p> : (
        <ul className="pw-rows">
          {s.rows.map((r) => (
            <li key={r.courseId} className="pw-row" data-course={r.courseId} data-added={r.added} data-available={r.counts.available} data-seen={r.counts.seen} data-studied={r.counts.studied}>
              <CourseDot c={data.courses.find((c) => c.id === r.courseId)} />
              <span className="st-small">{t(`${W}.summary.added`, { n: n(r.added) })}</span>
              <span className="st-small">{t(`${W}.summary.seen`, { n: n(r.counts.seen), of: n(r.counts.available) })}</span>
              <span className="st-small">{t(`${W}.summary.studied`, { n: n(r.counts.studied), of: n(r.counts.available) })}</span>
            </li>
          ))}
        </ul>
      )}
      <DueReviews data={data} />
      <p className="st-small st-muted">{t(`${W}.summary.how`)}</p>
    </Card>
  );
}

/** Seen / studied of a course's available lectures — shown with the course progress. */
export function CourseStages({ data, courseId }: { data: AcademicData; courseId: string }) {
  const { t, fmt, settings } = useApp();
  const now = useNow(60000);
  const av = data.lectures.filter((l) => l.courseId === courseId && isAvailable(l, now, settings.timeZone));
  if (!av.length) return null;
  const seen = av.filter(isSeen).length;
  return <p className="st-small" data-testid="course-stages" data-seen={seen} data-available={av.length}>{t(`${W}.stages`, { seen: formatNumber(seen, fmt), n: formatNumber(av.length, fmt) })}</p>;
}

// ------------------------------------------------------------------ the week inbox (A)

/** #app/lectures/inbox — paste this week's recorded lectures (one link per line), see what will be added, add them in one step. */
export function WeekInbox({ data }: { data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { act, writeReason, today: todayKey } = useAcademic();
  const weekStart = useWeekStart();
  const formId = useId();
  const courses = data.courses.filter((c) => !c.archivedAt);
  const recorded = courses.filter((c) => c.delivery === 'recorded');
  const [courseId, setCourseId] = useState(recorded.length === 1 ? recorded[0].id : courses.length === 1 ? courses[0].id : '');
  const numbers = useMemo(() => lectureNumbers(data.lectures), [data.lectures]);
  const suggested = courseId ? nextNumber(data.lectures, courseId, numbers) : 1;
  const [start, setStart] = useState('');
  const [publishedOn, setPublishedOn] = useState(todayKey);
  const [duration, setDuration] = useState('');
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<ReturnType<typeof validateInbox> & { lines?: string }>({});
  const [busy, setBusy] = useState(false);
  const startValue = start.trim() || String(suggested);
  const plan = planInbox(text, courseId, data.lectures, numbers, Number(startValue) || suggested);
  const toAdd = plan.rows.filter((r) => r.status === 'new');
  const n = (x: number) => formatNumber(x, fmt);
  const course = courses.find((c) => c.id === courseId);
  const sem = course && data.semesters.find((s) => s.id === course.semesterId);
  const week = sem && /^\d{4}-\d{2}-\d{2}$/.test(publishedOn) ? weekNumber(publishedOn, sem.startsOn, weekStart) : null;
  const v = (k: string | undefined) => (k ? t(`product.student.schedule.v.${k}`) : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs: ReturnType<typeof validateInbox> & { lines?: string } = validateInbox({ courseId, publishedOn, duration, start: startValue });
    if (!toAdd.length) errs.lines = plan.rows.length ? 'nothingNew' : 'required';
    if (plan.tooMany) errs.lines = 'tooMany';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const startsAt = wallInstant(publishedOn, '00:00', settings.timeZone).toISOString();
    const minutes = duration.trim() ? Number(duration) : 60;
    setBusy(true);
    const code = await act(() => createRecordedLectures(toAdd.map((r) => ({ courseId, number: r.number ?? 1, title: r.title, recordingUrl: r.url, publishedOn, startsAt, durationMinutes: minutes }))),
      t(`${W}.inbox.toast`, { n: n(toAdd.length) }));
    setBusy(false);
    if (!code) { setText(''); setStart(''); window.location.hash = appHref('courses', courseId, 'lectures'); }
  };

  if (!courses.length) {
    return (
      <>
        <PageHeader title={t(`${W}.inbox.title`)} />
        <EmptyState icon="layers" title={t('product.student.lectures.needCourse')} />
      </>
    );
  }
  const lineErr = errors.lines ? t(`${W}.inbox.v.${errors.lines}`, { max: n(INBOX_MAX_LINES) }) : undefined;
  return (
    <div data-testid="week-inbox">
      <nav aria-label={t('student.common.breadcrumb')} className="st-crumbs">
        <a href={appHref('lectures')}>{t('student.nav.lectures')}</a> <Icon name="chevronNext" size={14} /> <span aria-current="page">{t(`${W}.inbox.title`)}</span>
      </nav>
      <PageHeader title={t(`${W}.inbox.title`)} description={t(`${W}.inbox.desc`)} />
      <div className="st-grid">
        <Card title={t(`${W}.inbox.formTitle`)} headingLevel={2}>
          <form id={formId} className="st-stack" noValidate onSubmit={submit}>
            {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t('product.student.lectures.form.fixErrors')}</p>}
            <Select name="inbox-course" label={t('product.student.lectures.form.course')} required value={courseId} error={v(errors.courseId)} placeholder={t('product.student.timetable.form.pickCourse')}
              options={courses.map((c) => ({ value: c.id, label: c.name }))} onChange={(ev: ChangeEvent<HTMLSelectElement>) => { setCourseId(ev.target.value); setStart(''); }} />
            <div className="pc-row">
              <TextField name="inbox-published" type="date" dir="ltr" label={t(`${W}.publishedOn`)} required value={publishedOn} error={v(errors.publishedOn)}
                hint={week ? t(`${W}.weekN`, { n: n(week) }) : undefined} onChange={(ev: ChangeEvent<HTMLInputElement>) => setPublishedOn(ev.target.value)} />
              <TextField name="inbox-start" inputMode="numeric" dir="ltr" label={t(`${W}.inbox.start`)} hint={t(`${W}.inbox.startHint`, { n: n(suggested) })}
                value={start} placeholder={String(suggested)} error={v(errors.start)} onChange={(ev: ChangeEvent<HTMLInputElement>) => setStart(ev.target.value)} />
              <TextField name="inbox-duration" inputMode="numeric" dir="ltr" label={t(`${W}.inbox.duration`)} hint={t(`${W}.inbox.durationHint`)}
                value={duration} error={v(errors.duration)} onChange={(ev: ChangeEvent<HTMLInputElement>) => setDuration(ev.target.value)} />
            </div>
            <TextArea name="inbox-lines" dir="auto" label={t(`${W}.inbox.lines`)} hint={t(`${W}.inbox.linesHint`, { max: n(INBOX_MAX_LINES) })} rows={8} required
              value={text} error={lineErr} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setText(ev.target.value)} />
            <div className="pc-actions">
              <Button type="submit" variant="primary" icon="plus" loading={busy} disabledReason={writeReason} data-testid="inbox-submit">
                {t(`${W}.inbox.add`, { n: n(toAdd.length) })}
              </Button>
            </div>
          </form>
        </Card>
        <Card title={t(`${W}.inbox.preview`)} headingLevel={2}>
          {plan.rows.length === 0 ? <p className="st-small st-muted">{t(`${W}.inbox.previewEmpty`)}</p> : (
            <ul className="pw-preview" data-testid="inbox-preview" aria-label={t(`${W}.inbox.preview`)}>
              {plan.rows.map((r) => <PreviewRow key={r.line} r={r} data={data} />)}
            </ul>
          )}
          {plan.tooMany && <p className="ui-field__error" role="alert">{t(`${W}.inbox.v.tooMany`, { max: n(INBOX_MAX_LINES) })}</p>}
        </Card>
      </div>
    </div>
  );
}

function PreviewRow({ r, data }: { r: InboxRow; data: AcademicData }) {
  const { t, fmt } = useApp();
  const dupe = r.duplicateOf ? data.lectures.find((l) => l.id === r.duplicateOf) : undefined;
  const dupeCourse = dupe && data.courses.find((c) => c.id === dupe.courseId);
  return (
    <li className={`pw-prev pw-prev--${r.status}`} data-status={r.status} data-line={r.line}>
      <span className="pw-prev__num">{r.number ? t('product.student.lectures.numberN', { n: formatNumber(r.number, fmt) }) : '—'}</span>
      <span className="pw-prev__main">
        {r.title && <span className="st-small">{r.title}</span>}
        <bdi dir="ltr" className="ps-url st-small">{r.url || r.raw}</bdi>
      </span>
      <Badge tone={r.status === 'new' ? 'success' : r.status === 'duplicate' || r.status === 'repeated' ? 'warning' : 'danger'}>{t(`${W}.inbox.status.${r.status}`)}</Badge>
      {dupe && <a className="st-small" href={appHref('lectures', dupe.id)}>{t(`${W}.inbox.dupeOf`, { course: dupeCourse?.name ?? '' })}</a>}
    </li>
  );
}
