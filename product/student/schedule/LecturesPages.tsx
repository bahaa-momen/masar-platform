import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Select, TextArea } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { ItemReminders } from '../notify/parts';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/useNow';
import { PageHeader } from '../../../src/features/app/common';
import { AskBar, firstFile, lectureAsk } from '../assistant/AskBar';
import { GuidePanel } from '../assistant/Guide';
import { MindMapPanel } from '../assistant/MindMap';
import { Notebook } from '../notebook/Notebook';
import { LectureAudio } from '../assistant/LectureAudio';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { ConfirmDelete } from '../courses/parts';
import { LIMITS, STUDY_STATUSES, ATTENDANCE, deleteLecture, updateLecture, type AcademicData, type Attendance, type Lecture, type StudyStatus } from '../courses/api';
import { filterLectures, isBacklog, lectureNumbers, type LectureWhen } from './model';
import { AttendanceBadge, CourseDot, CourseProgressView, L, LectureForm, LectureRow, LectureStatusControls, S, StudyBadge, formatWhen, minutesText, useLectureName } from './parts';
import { StartFocusLink } from '../focus/parts';
import { DeliveryBadge, LectureDelivery, LectureLinks } from './online';
import { LinkedFiles } from '../library/parts';
import { LectureCards } from '../review/parts';
import { LectureWeekFacts, WeekBadge, WeeklySummary, WeekInbox, W } from '../weekly/parts';
import { LectureReviewCard } from '../weekly/reviewParts';

const WHEN: LectureWhen[] = ['all', 'upcoming', 'past', 'backlog', 'cancelled'];

function Crumbs({ here }: { here: string }) {
  const { t } = useApp();
  return (
    <nav aria-label={t('student.common.breadcrumb')} className="st-crumbs">
      <a href={appHref('lectures')}>{t('student.nav.lectures')}</a> <Icon name="chevronNext" size={14} /> <span aria-current="page">{here}</span>
    </nav>
  );
}

/** A list of lectures with the shared filters (the lectures page, and a course's lectures tab). */
export function LectureList({ data, courseId, initialWhen = 'all' }: { data: AcademicData; courseId?: string; initialWhen?: LectureWhen }) {
  const { t, fmt } = useApp();
  const { writeReason } = useAcademic();
  const now = useNow(60000);
  const [course, setCourse] = useState(courseId ?? '');
  const [when, setWhen] = useState<LectureWhen>(initialWhen);
  const [study, setStudy] = useState<StudyStatus | 'all'>('all');
  const [attendance, setAttendance] = useState<Attendance | 'all'>('all');
  const [adding, setAdding] = useState(false);
  const numbers = lectureNumbers(data.lectures);
  const scope = data.lectures.filter((l) => !course || l.courseId === course);
  const backlog = scope.filter((l) => isBacklog(l, now)).length;
  const shown = filterLectures(data.lectures, { courseId: course, when, study, attendance }, now);
  const count = (w: LectureWhen) => filterLectures(data.lectures, { courseId: course, when: w, study: 'all', attendance: 'all' }, now).length;
  const n = (x: number) => formatNumber(x, fmt);
  const addReason = writeReason ?? (data.courses.some((c) => !c.archivedAt) ? undefined : t(`${L}.needCourse`));
  const filtered = when !== 'all' || study !== 'all' || attendance !== 'all';
  return (
    <div className="st-stack" data-testid="lecture-list">
      <div className="pc-actions">
        <Button icon="plus" variant={courseId ? 'secondary' : 'primary'} disabledReason={addReason} onClick={() => setAdding(true)} data-testid="add-lecture">{t(`${L}.add`)}</Button>
        {!courseId && <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('timetable')}><Icon name="grid" size={18} /><span className="ui-btn__label">{t(`${L}.toTimetable`)}</span></a>}
        <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('lectures', 'inbox')} data-testid="open-inbox"><Icon name="upload" size={18} /><span className="ui-btn__label">{t(`${W}.inbox.open`)}</span></a>
      </div>
      {!courseId && <WeeklySummary data={data} />}
      {backlog > 0 && (
        <div className="pc-banner" data-testid="backlog-banner" data-count={backlog}>
          <span><Icon name="alert" size={16} /> {t(`${L}.backlog`, { n: n(backlog) })}</span>
          {when !== 'backlog' && <Button size="sm" onClick={() => setWhen('backlog')} data-testid="show-backlog">{t(`${L}.showBacklog`)}</Button>}
        </div>
      )}
      <div className="st-filters">
        <WhenFilter when={when} setWhen={setWhen} count={count} />
        {!courseId && (
          <Select name="lec-course" label={t(`${L}.filters.course`)} value={course} placeholder={t('student.common.allCourses')}
            options={data.courses.map((c) => ({ value: c.id, label: c.archivedAt ? t(`${L}.filters.archivedCourse`, { name: c.name }) : c.name }))}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => setCourse(e.target.value)} />
        )}
        <Select name="lec-study" label={t(`${L}.study`)} value={study} onChange={(e: ChangeEvent<HTMLSelectElement>) => setStudy(e.target.value as StudyStatus | 'all')}
          options={[{ value: 'all', label: t(`${L}.filters.all`) }, ...STUDY_STATUSES.map((s) => ({ value: s, label: t(`${S}.study.${s}`) }))]} />
        <Select name="lec-attendance" label={t(`${L}.attendance`)} value={attendance} onChange={(e: ChangeEvent<HTMLSelectElement>) => setAttendance(e.target.value as Attendance | 'all')}
          options={[{ value: 'all', label: t(`${L}.filters.all`) }, ...ATTENDANCE.map((s) => ({ value: s, label: t(`${S}.attendance.${s}`) }))]} />
      </div>
      <p className="visually-hidden" role="status">{t(`${L}.count`, { n: n(shown.length) })}</p>
      {shown.length === 0 ? (
        scope.length === 0
          ? <EmptyState icon="layers" title={t(`${L}.empty.title`)} description={t(`${L}.empty.desc`)}
            action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('timetable')}><span className="ui-btn__label">{t(`${L}.toTimetable`)}</span></a>} />
          : <EmptyState icon="search" title={filtered ? t(`${L}.noMatch`) : t(`${L}.empty.title`)} />
      ) : (
        <ul className="ps-lecs" aria-label={t(`${L}.listLabel`, { n: n(shown.length) })}>
          {shown.map((l) => <LectureRow key={l.id} l={l} n={numbers.get(l.id)} data={data} showCourse={!courseId} now={now} />)}
        </ul>
      )}
      <LectureForm open={adding} onClose={() => setAdding(false)} data={data} courseId={courseId ?? (course || undefined)} />
    </div>
  );
}

function WhenFilter({ when, setWhen, count }: { when: LectureWhen; setWhen: (w: LectureWhen) => void; count: (w: LectureWhen) => number }) {
  const { t, fmt } = useApp();
  return (
    <Select name="lec-when" label={t(`${L}.filters.when`)} value={when} onChange={(e: ChangeEvent<HTMLSelectElement>) => setWhen(e.target.value as LectureWhen)}
      options={WHEN.map((w) => ({ value: w, label: `${t(`${L}.when.${w}`)} (${formatNumber(count(w), fmt)})` }))} />
  );
}

function NotesCard({ l }: { l: Lecture }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const [text, setText] = useState(l.notes);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(l.notes); }, [l.id, l.notes]);
  const dirty = text !== l.notes;
  return (
    <Card title={t(`${L}.detail.notes`)} headingLevel={2}>
      <div className="st-stack">
        <TextArea name="lecture-notes" label={t(`${L}.detail.notesLabel`)} maxLength={LIMITS.lectureNotes} value={text} disabledReason={writeReason} rows={6}
          hint={writeReason ? undefined : t('product.student.courses.notes.hint', { n: formatNumber(text.length, fmt), max: formatNumber(LIMITS.lectureNotes, fmt) })}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setText(e.target.value)} />
        <div className="pc-actions">
          <Button variant="primary" icon="check" loading={busy} disabledReason={writeReason} data-testid="save-lecture-notes"
            onClick={async () => { if (!dirty) return; setBusy(true); await act(() => updateLecture(l.id, { notes: text }), t(`${L}.toast.notesSaved`)); setBusy(false); }}>
            {t('product.student.courses.notes.save')}
          </Button>
          <span className="st-small st-muted" role="status" data-testid="lecture-notes-state">{dirty ? t('product.student.courses.notes.unsaved') : t('product.student.courses.notes.saved')}</span>
        </div>
      </div>
    </Card>
  );
}

function LectureDetail({ id, data }: { id: string; data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const now = useNow(60000);
  const name = useLectureName();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const l = data.lectures.find((k) => k.id === id);
  if (!l) {
    return (
      <>
        <Crumbs here={t(`${L}.detail.notFound`)} />
        <PageHeader title={t(`${L}.detail.notFound`)} />
        <EmptyState icon="layers" title={t(`${L}.detail.notFoundDesc`)}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('lectures')}><span className="ui-btn__label">{t(`${L}.detail.back`)}</span></a>} />
      </>
    );
  }
  const n = lectureNumbers(data.lectures).get(l.id);
  const c = data.courses.find((k) => k.id === l.courseId);
  const entry = l.entryId ? data.timetable.find((e) => e.id === l.entryId) : undefined;
  const title = name(l, n);
  return (
    <div data-lecture-page={l.id}>
      <Crumbs here={title} />
      <PageHeader title={title}
        badge={<span className="pc-badges">{l.cancelledAt ? <Badge tone="danger">{t(`${L}.cancelled`)}</Badge> : <StudyBadge s={l.studyStatus} />}<AttendanceBadge a={l.attendance} /><DeliveryBadge d={l.delivery} /><WeekBadge l={l} data={data} /></span>}
        description={<>{formatWhen(l.startsAt, fmt)} · <CourseDot c={c} /></>}
        actions={<div className="pc-actions">
          <LectureLinks l={l} now={now} />
          <StartFocusLink kind="lecture" id={l.id} />
          <Button icon="edit" disabledReason={writeReason} onClick={() => setEditing(true)} data-testid="edit-lecture">{t(`${L}.detail.edit`)}</Button>
          <Button icon={l.cancelledAt ? 'play' : 'x'} disabledReason={writeReason} data-testid="cancel-lecture"
            onClick={() => { void act(() => updateLecture(l.id, { cancelledAt: l.cancelledAt ? null : new Date().toISOString() }), t(l.cancelledAt ? `${L}.toast.restored` : `${L}.toast.cancelled`)); }}>
            {t(l.cancelledAt ? `${L}.detail.restore` : `${L}.detail.cancel`)}
          </Button>
          <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDeleting(true)} data-testid="delete-lecture">{t(`${L}.detail.delete`)}</Button>
        </div>} />
      {l.cancelledAt && <p className="pc-banner" role="note">{t(`${L}.detail.cancelledNote`)}</p>}
      <AskBar items={lectureAsk(t, l, title, firstFile(data.files, data.fileLinks, 'lecture', l.id))} />
      <div className="st-grid">
        <Card title={t(`${L}.detail.info`)} headingLevel={2}>
          <dl className="st-dl" data-testid="lecture-info">
            <dt>{t(`${L}.detail.course`)}</dt><dd>{c ? <a href={appHref('courses', c.id, 'lectures')}>{c.name}</a> : t(`${S}.unknownCourse`)}</dd>
            <dt>{t(`${L}.detail.when`)}</dt><dd>{formatWhen(l.startsAt, fmt)}</dd>
            <dt>{t(`${L}.detail.duration`)}</dt><dd>{minutesText(l.durationMinutes, fmt)}</dd>
            <LectureWeekFacts l={l} data={data} />
            <dt>{t(`${L}.form.room`)}</dt><dd>{l.room ? <bdi dir="ltr">{l.room}</bdi> : t('product.student.courses.detail.none')}</dd>
            <dt>{t(`${L}.detail.source`)}</dt><dd data-testid="lecture-source">{l.source === 'manual' ? t(`${L}.detail.sourceManual`) : entry
              ? t(`${L}.detail.sourceSlot`, { day: t(`student.weekdays.long.${entry.weekday}`) }) : t(`${L}.detail.sourceSlotGone`)}</dd>
            {l.rescheduled && <><dt>{t(`${L}.rescheduled`)}</dt><dd>{t(`${L}.detail.rescheduledNote`)}</dd></>}
            <dt>{t(`${L}.form.topic`)}</dt><dd className="pc-pre">{l.topic || <span className="st-muted">{t(`${L}.detail.noTopic`)}</span>}</dd>
          </dl>
        </Card>
        <Card title={t('product.student.library.attach.title')} headingLevel={2}>
          <LinkedFiles data={data} kind="lecture" targetId={l.id} />
        </Card>
        <Card title={t('product.student.review.lecture.title')} headingLevel={2}>
          <LectureCards lectureId={l.id} data={data} />
        </Card>
        {/* Section L-2C: the lecture's own reviews (W-2 a) */}
        <Card title={t(`${W}.review.title`)} headingLevel={2}>
          <LectureReviewCard l={l} data={data} />
        </Card>
        <Card title={t('product.student.schedule.online.label')} headingLevel={2}>
          <LectureDelivery l={l} data={data} now={now} />
        </Card>
        <Card title={t(`${L}.detail.status`)} headingLevel={2}>
          <div className="st-stack" data-testid="lecture-status">
            {l.cancelledAt ? <p className="st-small st-muted">{t(`${L}.detail.cancelledStatus`)}</p> : <LectureStatusControls l={l} n={n} />}
            {c && <CourseProgressView data={data} courseId={c.id} now={now} />}
          </div>
        </Card>
        <NotesCard l={l} />
        {/* Phase 8A: the lecture's reminders (replaces the Q-9 locked notice) */}
        <ItemReminders target={{ kind: 'lecture', id: l.id }} />
      </div>
      {/* 14C: the lecture's study guide (organised notes) */}
      {c && <div className="gd-wrap"><GuidePanel data={data} courseId={c.id} lectureId={l.id} /></div>}
      {/* Batch 3: the lecture's notebook pages and its mind map */}
      {c && <div className="gd-wrap"><Notebook data={data} courseId={c.id} lectureId={l.id} /></div>}
      {c && <div className="gd-wrap"><MindMapPanel data={data} courseId={c.id} lectureId={l.id} /></div>}
      {c && <div className="gd-wrap"><LectureAudio data={data} courseId={c.id} lectureId={l.id} /></div>}
      <LectureForm open={editing} onClose={() => setEditing(false)} data={data} lecture={l} />
      <ConfirmDelete open={deleting} onClose={() => setDeleting(false)} title={t(`${L}.delete.title`, { name: title })} description={t(`${L}.delete.desc`)}
        onArchive={l.cancelledAt ? undefined : () => { void act(() => updateLecture(l.id, { cancelledAt: new Date().toISOString() }), t(`${L}.toast.cancelled`)); }}
        archiveLabel={t(`${L}.delete.cancelInstead`)}
        onConfirm={async () => {
          const code = await act(() => deleteLecture(l.id), t(`${L}.toast.deleted`));
          if (!code) window.location.hash = appHref('lectures');
          return !code;
        }} />
    </div>
  );
}

/** #app/lectures · #app/lectures/:id */
export function LecturesPages({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t } = useApp();
  if (rest[0] === 'inbox') return <WeekInbox data={data} />;
  if (rest[0]) return <LectureDetail id={rest[0]} data={data} />;
  return (
    <>
      <PageHeader title={t('student.nav.lectures')} description={t(`${L}.desc`)} />
      <LectureList data={data} />
    </>
  );
}
