import { LinkedFiles } from '../library/parts';
import { CourseReview } from '../review/parts';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, Select, TextArea, TextField } from '../../../src/components/ui';
import { EmptyState, PlannedNotice } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber } from '../../../src/lib/format';
import { PageHeader } from '../../../src/features/app/common';
import { AskBar, courseAsk, firstFile } from '../assistant/AskBar';
import { GuidePanel } from '../assistant/Guide';
import { MindMapPanel } from '../assistant/MindMap';
import { Notebook } from '../notebook/Notebook';
import { UniLinks } from '../notebook/UniLinks';
import { useAssistantVisible } from '../assistant/visibility';
import { RoutedTabs } from '../../../src/features/app/RoutedTabs';
import { appHref } from '../../../src/features/app/nav';
import { COURSE_STATUSES, LIMITS, deleteCourse, deleteSemester, deleteSpecialization, createSpecialization, renameSpecialization, updateCourse, updateSemester,
  type AcademicData, type Course, type CourseStatus, type Semester, type Specialization } from './api';
import { creditTotal, defaultSemesterId, filterCourses, semesterPhase, semesterWeeks, suggestedCurrent, type CourseSort } from './model';
import { AcademicGate, ConfirmDelete, CourseForm, CourseMark, SemesterForm, StatusBadge, formatCredits, formatDay } from './parts';
import { AcademicProvider, useAcademic } from './AcademicProvider';
import { CourseCoverView, CoverDialog } from './Cover';
import { useNow } from '../../../src/lib/useNow';
import { CourseProgressView, formatWall } from '../schedule/parts';
import { LectureList } from '../schedule/LecturesPages';
import { TaskList } from '../planning/TasksPages';
import { ExamList } from '../planning/ExamsPages';
import { CourseGrades } from '../grades/parts';

const P = 'product.student.courses';

function Crumbs({ here }: { here: string }) {
  const { t } = useApp();
  return (
    <nav aria-label={t('student.common.breadcrumb')} className="st-crumbs">
      <a href={appHref('courses')}>{t('student.nav.courses')}</a> <Icon name="chevronNext" size={14} /> <span aria-current="page">{here}</span>
    </nav>
  );
}

// ------------------------------------------------------------------ list

function CourseCard({ c, data, showSemester, now }: { c: Course; data: AcademicData; showSemester: boolean; now: Date }) {
  const { t, fmt } = useApp();
  const sem = data.semesters.find((s) => s.id === c.semesterId);
  return (
    <article className={`ui-card pc-card st-tone--${c.color}`} data-course={c.id}>
      <CourseCoverView c={c} />
      <div className="pc-card__head">
        <CourseMark color={c.color} icon={c.icon} />
        <div className="st-stack" style={{ gap: 'var(--space-1)', minInlineSize: 0 }}>
          <h3 className="pc-card__title"><a href={appHref('courses', c.id)}>{c.name}</a></h3>
          <p className="st-small st-muted">
            {c.code && <><span dir="ltr" className="st-code">{c.code}</span> · </>}
            {t(`${P}.credits`, { n: formatCredits(c.credits, fmt) })}
            {c.section && <> · {t(`${P}.sectionN`, { s: c.section })}</>}
          </p>
        </div>
      </div>
      {c.instructors.length > 0 && <p className="st-small"><Icon name="user" size={14} /> {c.instructors.join(t('student.common.listSep'))}</p>}
      <div className="pc-badges">
        <StatusBadge status={c.status} />
        {c.archivedAt && <Badge tone="neutral">{t(`${P}.archived`)}</Badge>}
        {showSemester && sem && <Badge tone="neutral">{t(`${P}.inSemester`, { name: sem.name })}</Badge>}
      </div>
      {/* Phase 3B-1: the real progress (lectures studied ÷ lectures passed). */}
      <CourseProgressView data={data} courseId={c.id} now={now} compact />
    </article>
  );
}

function CoursesList({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { today, writeReason } = useAcademic();
  const now = useNow(60000);
  const [semesterId, setSemesterId] = useState<string>(() => defaultSemesterId(data.semesters, today) ?? 'all');
  const [status, setStatus] = useState<CourseStatus | 'all'>('all');
  const [archived, setArchived] = useState(false);
  const [term, setTerm] = useState('');
  const [sort, setSort] = useState<CourseSort>('name');
  const [adding, setAdding] = useState(false);
  const [newSemester, setNewSemester] = useState(false);

  const picked = useRef(false);
  // The default follows the data until the student picks a semester (e.g. right after creating the first
  // one); a semester that no longer exists (deleted on another device) falls back to the default.
  useEffect(() => {
    const missing = semesterId !== 'all' && !data.semesters.some((s) => s.id === semesterId);
    if (missing || (!picked.current && semesterId === 'all' && data.semesters.length)) setSemesterId(defaultSemesterId(data.semesters, today) ?? 'all');
  }, [data.semesters, semesterId, today]);

  const noSemesters = data.semesters.length === 0;
  const addReason = writeReason ?? (noSemesters ? t(`${P}.needSemester`) : undefined);
  const header = (
    <PageHeader title={t('student.nav.courses')} description={t(`${P}.desc`)}
      actions={<div className="pc-actions">
        <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('courses', 'semesters')} data-testid="to-semesters"><Icon name="calendar" size={18} /><span className="ui-btn__label">{t(`${P}.manage`)}</span></a>
        <Button icon="plus" variant="primary" disabledReason={addReason} onClick={() => setAdding(true)} data-testid="add-course">{t(`${P}.add`)}</Button>
      </div>} />
  );

  if (noSemesters) {
    return (
      <>
        {header}
        <EmptyState icon="calendar" title={t(`${P}.noSemesters.title`)} description={t(`${P}.noSemesters.desc`)}
          action={<Button variant="primary" icon="plus" disabledReason={writeReason} onClick={() => setNewSemester(true)} data-testid="first-semester">{t(`${P}.noSemesters.action`)}</Button>} />
        <SemesterForm open={newSemester} onClose={() => setNewSemester(false)} />
      </>
    );
  }

  const inSemester = data.courses.filter((c) => semesterId === 'all' || c.semesterId === semesterId);
  const shown = filterCourses(data.courses, { semesterId, status, archived, term, sort, lang: fmt.lang });
  const groups: Array<{ id: string; name: string; list: Course[] }> = [
    ...[...data.specializations].sort((a, b) => new Intl.Collator(fmt.lang).compare(a.name, b.name))
      .map((s) => ({ id: s.id, name: s.name, list: shown.filter((c) => c.specializationId === s.id) })),
    { id: 'none', name: t(`${P}.noSpecialization`), list: shown.filter((c) => !c.specializationId) },
  ].filter((g) => g.list.length);
  const filtered = Boolean(term.trim()) || status !== 'all';

  return (
    <>
      {header}
      <div className="st-filters">
        <Select name="filter-semester" label={t(`${P}.filters.semester`)} value={semesterId} onChange={(e: ChangeEvent<HTMLSelectElement>) => { picked.current = true; setSemesterId(e.target.value); }}
          options={[...data.semesters.map((s) => ({ value: s.id, label: s.isCurrent ? t(`${P}.filters.currentMark`, { name: s.name }) : s.name })), { value: 'all', label: t(`${P}.filters.all`) }]} />
        <TextField name="filter-term" type="search" label={t(`${P}.filters.search`)} value={term} onChange={(e: ChangeEvent<HTMLInputElement>) => setTerm(e.target.value)} />
        <Select name="filter-status" label={t(`${P}.filters.status`)} value={status} onChange={(e: ChangeEvent<HTMLSelectElement>) => setStatus(e.target.value as CourseStatus | 'all')}
          options={[{ value: 'all', label: t(`${P}.filters.allStatuses`) }, ...COURSE_STATUSES.map((s) => ({ value: s, label: t(`${P}.status.${s}`) }))]} />
        <Select name="filter-sort" label={t(`${P}.filters.sort`)} value={sort} onChange={(e: ChangeEvent<HTMLSelectElement>) => setSort(e.target.value as CourseSort)}
          options={(['name', 'code', 'credits', 'updated'] as CourseSort[]).map((k) => ({ value: k, label: t(`${P}.sort.${k}`) }))} />
        <Checkbox name="filter-archived" label={t(`${P}.filters.archived`)} checked={archived} onChange={(e: ChangeEvent<HTMLInputElement>) => setArchived(e.target.checked)} />
      </div>
      <div className="pc-summary" data-testid="courses-summary">
        <strong>{t(`${P}.summary`, { n: formatNumber(inSemester.filter((c) => !c.archivedAt).length, fmt), credits: formatCredits(creditTotal(inSemester), fmt) })}</strong>
        <span className="st-small st-muted">{t(`${P}.summaryNote`)}</span>
      </div>
      <p className="visually-hidden" role="status">{t(`${P}.count`, { n: formatNumber(shown.length, fmt) })}</p>
      {shown.length === 0 && (
        filtered ? <EmptyState icon="search" title={t(`${P}.noMatch`)} />
          : archived ? <EmptyState icon="archive" title={t(`${P}.noArchived`)} />
            : <EmptyState icon="book" title={t(`${P}.noCourses.title`)} description={t(`${P}.noCourses.desc`)}
              action={<Button variant="primary" icon="plus" disabledReason={writeReason} onClick={() => setAdding(true)}>{t(`${P}.add`)}</Button>} />
      )}
      {groups.map((g) => (
        <section key={g.id} className="st-section" aria-labelledby={`spec-${g.id}`}>
          <h2 id={`spec-${g.id}`} className="st-section__title">{g.name}</h2>
          <div className="st-grid">{g.list.map((c) => <CourseCard key={c.id} c={c} data={data} showSemester={semesterId === 'all'} now={now} />)}</div>
        </section>
      ))}
      <CourseForm open={adding} onClose={() => setAdding(false)} semesterId={semesterId === 'all' ? undefined : semesterId} />
    </>
  );
}

// ------------------------------------------------------------------ detail

const TABS = ['overview', 'notes', 'notebook', 'lectures', 'tasks', 'exams', 'files', 'grades', 'review', 'guide'] as const;
// Phase 3B-1: lectures are live; Phase 3B-2: tasks and exams are live; Phase 5A: grades are live.
const PLANNED: Record<string, string> = {};

/** Phase 3B-1: the course's weekly slots and its lectures. */
function LecturesTab({ c, data }: { c: Course; data: AcademicData }) {
  const { t, fmt } = useApp();
  const slots = data.timetable.filter((e) => e.courseId === c.id).sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
  return (
    <div className="st-stack" data-testid="course-lectures">
      <section className="st-stack" aria-labelledby="course-slots">
        <h2 id="course-slots" className="st-section__title">{t(`${P}.lectures.slots`)}</h2>
        {slots.length === 0 ? <p className="st-small st-muted">{t(`${P}.lectures.noSlots`)}</p> : (
          <ul className="st-plain st-small" data-testid="course-slots">
            {slots.map((e) => <li key={e.id}>{t(`student.weekdays.long.${e.weekday}`)} · <bdi>{formatWall(e.startTime, fmt)}</bdi> – <bdi>{formatWall(e.endTime, fmt)}</bdi> · {t(`student.timetable.kind.${e.kind}`)}{e.room && <> · <bdi dir="ltr">{e.room}</bdi></>}</li>)}
          </ul>
        )}
        <div><a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('timetable')}><Icon name="grid" size={16} /><span className="ui-btn__label">{t(`${P}.lectures.toTimetable`)}</span></a></div>
      </section>
      <LectureList data={data} courseId={c.id} />
    </div>
  );
}

function NotesTab({ c }: { c: Course }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const [text, setText] = useState(c.notes);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(c.notes); }, [c.id, c.notes]);
  const dirty = text !== c.notes;
  return (
    <div className="st-stack pc-notes">
      <TextArea name="course-notes" label={t(`${P}.notes.label`)} maxLength={LIMITS.notes} value={text} disabledReason={writeReason}
        hint={writeReason ? undefined : t(`${P}.notes.hint`, { n: formatNumber(text.length, fmt), max: formatNumber(LIMITS.notes, fmt) })}
        onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setText(e.target.value)} />
      <div className="pc-actions">
        <Button variant="primary" icon="check" loading={busy} disabledReason={writeReason} data-testid="save-notes"
          onClick={async () => { if (!dirty) return; setBusy(true); await act(() => updateCourse(c.id, { notes: text }), t(`${P}.toast.notesSaved`)); setBusy(false); }}>
          {t(`${P}.notes.save`)}
        </Button>
        <span className="st-small st-muted" role="status" data-testid="notes-state">{dirty ? t(`${P}.notes.unsaved`) : t(`${P}.notes.saved`)}</span>
      </div>
    </div>
  );
}

function Overview({ c, data }: { c: Course; data: AcademicData }) {
  const { t, fmt } = useApp();
  const now = useNow(60000);
  const sem = data.semesters.find((s) => s.id === c.semesterId);
  const spec = data.specializations.find((s) => s.id === c.specializationId);
  const none = t(`${P}.detail.none`);
  return (
    <div className="st-grid">
      <Card title={t(`${P}.detail.info`)} headingLevel={2}>
        <dl className="st-dl" data-testid="course-info">
          <dt>{t(`${P}.detail.semester`)}</dt><dd>{sem ? <a href={appHref('courses', 'semesters')}>{sem.name}</a> : none}</dd>
          <dt>{t(`${P}.detail.specialization`)}</dt><dd>{spec?.name ?? t(`${P}.noSpecialization`)}</dd>
          <dt>{t(`${P}.detail.code`)}</dt><dd>{c.code ? <span dir="ltr" className="st-code">{c.code}</span> : none}</dd>
          <dt>{t(`${P}.detail.credits`)}</dt><dd className="num">{formatCredits(c.credits, fmt)}</dd>
          <dt>{t(`${P}.detail.section`)}</dt><dd>{c.section || none}</dd>
          <dt>{t(`${P}.detail.status`)}</dt><dd><StatusBadge status={c.status} /></dd>
          <dt>{t(`${P}.detail.instructors`)}</dt><dd>{c.instructors.length ? c.instructors.join(t('student.common.listSep')) : t(`${P}.detail.noInstructors`)}</dd>
        </dl>
      </Card>
      <Card title={t(`${P}.detail.description`)} headingLevel={2}>
        <p className="pc-pre">{c.description || <span className="st-muted">{t(`${P}.detail.noDescription`)}</span>}</p>
      </Card>
      <Card title={t(`${P}.detail.progress`)} headingLevel={2}>
        <CourseProgressView data={data} courseId={c.id} now={now} />
      </Card>
    </div>
  );
}

function CourseDetail({ id, tab, data }: { id: string; tab?: string; data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [covering, setCovering] = useState(false);
  const aiOn = useAssistantVisible() === true; // 14C: the guide tab only while the assistant is on (11H)
  const c = data.courses.find((k) => k.id === id);
  if (!c) {
    return (
      <>
        <Crumbs here={t(`${P}.detail.notFound`)} />
        <PageHeader title={t(`${P}.detail.notFound`)} />
        <EmptyState icon="book" title={t(`${P}.detail.notFoundDesc`)} action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('courses')}><span className="ui-btn__label">{t(`${P}.detail.back`)}</span></a>} />
      </>
    );
  }
  const archive = (on: boolean) => act(() => updateCourse(c.id, { archivedAt: on ? new Date().toISOString() : null }), t(on ? `${P}.toast.archived` : `${P}.toast.unarchived`));
  const content: Record<(typeof TABS)[number], ReactNode> = {
    overview: <><AskBar items={courseAsk(t, c.name, appHref('courses', c.id, 'guide'), firstFile(data.files, data.fileLinks, 'course', c.id), c.id)} /><Overview c={c} data={data} />
      <div className="st-mt"><UniLinks courses={data.courses} courseId={c.id} title={t('product.student.links.courseTitle')} /></div></>,
    notes: <NotesTab c={c} />,
    // batch 3: the course's notebook pages
    notebook: <Notebook data={data} courseId={c.id} />,
    lectures: <LecturesTab c={c} data={data} />,
    tasks: <div data-testid="course-tasks"><TaskList data={data} courseId={c.id} /></div>,
    exams: <div data-testid="course-exams"><ExamList data={data} courseId={c.id} /></div>,
    files: <LinkedFiles data={data} kind="course" targetId={c.id} />, grades: <CourseGrades c={c} data={data} />,
    review: <CourseReview courseId={c.id} data={data} />,
    // 14C: the course's study guide (the assistant builds it from the course's files)
    guide: <div className="st-stack"><GuidePanel data={data} courseId={c.id} /><MindMapPanel data={data} courseId={c.id} /></div>,
  };
  for (const k of Object.keys(PLANNED) as Array<keyof typeof content>) {
    content[k] = <PlannedNotice title={t(`${P}.detail.plannedTitle`, { n: PLANNED[k] })} description={t(`${P}.detail.planned.${k}`)} />;
  }
  return (
    <div data-course={c.id}>
      <Crumbs here={c.name} />
      <CourseCoverView c={c} size="hero" />
      <PageHeader title={c.name}
        badge={<span className="pc-badges"><StatusBadge status={c.status} />{c.archivedAt && <Badge tone="neutral">{t(`${P}.archived`)}</Badge>}</span>}
        description={<>{c.code && <><span dir="ltr" className="st-code">{c.code}</span> · </>}{t(`${P}.credits`, { n: formatCredits(c.credits, fmt) })}{c.instructors.length > 0 && <> · {c.instructors.join(t('student.common.listSep'))}</>}</>}
        actions={<div className="pc-actions">
          <Button icon="edit" disabledReason={writeReason} onClick={() => setEditing(true)} data-testid="edit-course">{t(`${P}.detail.edit`)}</Button>
          <Button icon="layers" disabledReason={writeReason} onClick={() => setCovering(true)} data-testid="course-cover-open">{t(`${P}.cover.open`)}</Button>
          <Button icon="archive" disabledReason={writeReason} onClick={() => { void archive(!c.archivedAt); }} data-testid="archive-course">
            {t(c.archivedAt ? `${P}.detail.unarchive` : `${P}.detail.archive`)}
          </Button>
          <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDeleting(true)} data-testid="delete-course">{t(`${P}.detail.delete`)}</Button>
        </div>} />
      {c.archivedAt && <p className="pc-banner" role="note">{t(`${P}.detail.archivedNote`)}</p>}
      <RoutedTabs label={t(`${P}.detail.tabs`)} selected={TABS.includes(tab as (typeof TABS)[number]) ? (tab as string) : 'overview'}
        hrefFor={(k) => (k === 'overview' ? appHref('courses', c.id) : appHref('courses', c.id, k))}
        items={TABS.filter((k) => k !== 'guide' || aiOn).map((k) => ({ id: k, label: t(`${P}.detail.tab.${k}`), content: content[k] }))} />
      <CourseForm open={editing} onClose={() => setEditing(false)} course={c} />
      <CoverDialog open={covering} onClose={() => setCovering(false)} c={c} />
      <ConfirmDelete open={deleting} onClose={() => setDeleting(false)} title={t(`${P}.delete.courseTitle`, { name: c.name })} description={t(`${P}.delete.courseDesc`)}
        onArchive={c.archivedAt ? undefined : () => { void archive(true); }}
        onConfirm={async () => {
          const code = await act(() => deleteCourse(c.id), t(`${P}.toast.deleted`));
          if (!code) window.location.hash = appHref('courses');
          return !code;
        }} />
    </div>
  );
}

// ------------------------------------------------------------------ semesters & specializations

function SemesterCard({ s, data, onEdit, onDelete }: { s: Semester; data: AcademicData; onEdit: () => void; onDelete: () => void }) {
  const { t, fmt } = useApp();
  const { act, today, writeReason } = useAcademic();
  const phase = semesterPhase(s, today);
  const weeks = semesterWeeks(s, today);
  const courses = data.courses.filter((c) => c.semesterId === s.id);
  return (
    <section className="ui-card st-stack" data-semester={s.id} aria-labelledby={`sem-${s.id}`}>
      <div className="pc-card__head" style={{ justifyContent: 'space-between' }}>
        <h2 id={`sem-${s.id}`} className="pc-card__title">{s.name}</h2>
        <span className="pc-badges">
          {s.isCurrent && <Badge tone="gold">{t(`${P}.semesters.current`)}</Badge>}
          <Badge tone={phase === 'ongoing' ? 'success' : 'neutral'}>{t(`${P}.semesters.phase.${phase}`)}</Badge>
        </span>
      </div>
      <p className="st-small">{t(`${P}.semesters.dates`, { from: formatDay(s.startsOn, fmt), to: formatDay(s.endsOn, fmt) })}</p>
      <p className="st-small st-muted">
        {weeks.current !== null ? t(`${P}.semesters.week`, { n: formatNumber(weeks.current, fmt), total: formatNumber(weeks.total, fmt) }) : t(`${P}.semesters.weeks`, { total: formatNumber(weeks.total, fmt) })}
      </p>
      <p className="st-small" data-testid="semester-load">{t(`${P}.semesters.courses`, { n: formatNumber(courses.filter((c) => !c.archivedAt).length, fmt), credits: formatCredits(creditTotal(courses), fmt) })}</p>
      {s.notes && <p className="st-small pc-pre">{s.notes}</p>}
      <div className="pc-actions">
        <Button size="sm" icon="edit" disabledReason={writeReason} onClick={onEdit}>{t(`${P}.semesters.edit`)}</Button>
        <Button size="sm" icon="star" disabledReason={writeReason} data-testid="toggle-current"
          onClick={() => { void act(() => updateSemester(s.id, { isCurrent: !s.isCurrent }), s.isCurrent ? t(`${P}.toast.currentUnset`) : t(`${P}.toast.currentSet`, { name: s.name })); }}>
          {t(s.isCurrent ? `${P}.semesters.unsetCurrent` : `${P}.semesters.makeCurrent`)}
        </Button>
        <Button size="sm" icon="trash" variant="danger" disabledReason={writeReason ?? (courses.length ? t(`${P}.semesters.deleteHasCourses`) : undefined)} onClick={onDelete} data-testid="delete-semester">
          {t(`${P}.semesters.delete`)}
        </Button>
      </div>
    </section>
  );
}

function Specializations({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<Specialization | null>(null);
  const [newName, setNewName] = useState('');
  const [renameError, setRenameError] = useState<string | undefined>();
  const [removing, setRemoving] = useState<Specialization | null>(null);
  const check = (v: string, selfId?: string): string | undefined => {
    const n = v.trim();
    if (!n) return t(`${P}.v.required`);
    if (n.length > LIMITS.specializationName) return t(`${P}.v.tooLong`);
    if (data.specializations.some((s) => s.id !== selfId && s.name.toLocaleLowerCase() === n.toLocaleLowerCase())) return t(`${P}.v.duplicateSpecialization`);
    return undefined;
  };
  return (
    <Card title={t(`${P}.specs.title`)} headingLevel={2} data-testid="specializations">
      <div className="st-stack">
        <p className="st-small st-muted">{t(`${P}.specs.desc`)}</p>
        {data.specializations.length === 0 ? <p className="st-small">{t(`${P}.specs.empty`)}</p> : (
          <ul className="pc-list">
            {data.specializations.map((s) => (
              <li key={s.id} className="pc-list__row" data-spec={s.id}>
                <span>{s.name} <span className="st-small st-muted">· {t(`${P}.specs.courses`, { n: formatNumber(data.courses.filter((c) => c.specializationId === s.id).length, fmt) })}</span></span>
                <span className="pc-actions">
                  <Button size="sm" icon="edit" disabledReason={writeReason} onClick={() => { setRenaming(s); setNewName(s.name); setRenameError(undefined); }}>{t(`${P}.specs.rename`)}</Button>
                  <Button size="sm" icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setRemoving(s)}>{t(`${P}.specs.delete`)}</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <form className="pc-add" noValidate onSubmit={async (e) => {
          e.preventDefault();
          if (busy || writeReason) return;
          const err = check(name);
          setError(err);
          if (err) return;
          setBusy(true);
          const code = await act(() => createSpecialization(name), t(`${P}.toast.specCreated`));
          setBusy(false);
          if (code === 'duplicateSpecialization') setError(t(`${P}.v.duplicateSpecialization`));
          else if (!code) setName('');
        }}>
          <TextField name="spec-name" label={t(`${P}.specs.name`)} maxLength={LIMITS.specializationName} value={name} error={error} disabledReason={writeReason}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value)} />
          <Button type="submit" icon="plus" loading={busy} disabledReason={writeReason} data-testid="add-spec">{t(`${P}.specs.add`)}</Button>
        </form>
      </div>
      <Modal open={Boolean(renaming)} onClose={() => setRenaming(null)} title={t(`${P}.specs.renameTitle`)}
        footer={<>
          <Button onClick={() => setRenaming(null)}>{t(`${P}.specs.cancel`)}</Button>
          <Button variant="primary" disabledReason={writeReason} onClick={async () => {
            if (!renaming) return;
            const err = check(newName, renaming.id);
            setRenameError(err);
            if (err) return;
            const code = await act(() => renameSpecialization(renaming.id, newName), t(`${P}.toast.specSaved`));
            if (!code) setRenaming(null);
            else if (code === 'duplicateSpecialization') setRenameError(t(`${P}.v.duplicateSpecialization`));
          }}>{t(`${P}.specs.save`)}</Button>
        </>}>
        <TextField name="spec-rename" label={t(`${P}.specs.newName`)} maxLength={LIMITS.specializationName} value={newName} error={renameError}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setNewName(e.target.value)} />
      </Modal>
      <ConfirmDelete open={Boolean(removing)} onClose={() => setRemoving(null)} needsTick={false} actionLabel={t(`${P}.delete.specAction`)}
        title={t(`${P}.delete.specTitle`, { name: removing?.name ?? '' })}
        description={t(`${P}.delete.specDesc`, { n: formatNumber(data.courses.filter((c) => c.specializationId === removing?.id).length, fmt) })}
        onConfirm={async () => !(removing && await act(() => deleteSpecialization(removing.id), t(`${P}.toast.specDeleted`)))} />
    </Card>
  );
}

function SemestersPage({ data }: { data: AcademicData }) {
  const { t } = useApp();
  const { act, today, writeReason } = useAcademic();
  const [form, setForm] = useState<{ open: boolean; semester?: Semester }>({ open: false });
  const [removing, setRemoving] = useState<Semester | null>(null);
  const suggestion = suggestedCurrent(data.semesters, today);
  const sorted = [...data.semesters].sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  return (
    <>
      <Crumbs here={t(`${P}.semesters.title`)} />
      <PageHeader title={t(`${P}.semesters.title`)} description={t(`${P}.semesters.desc`)}
        actions={<Button icon="plus" variant="primary" disabledReason={writeReason} onClick={() => setForm({ open: true })} data-testid="add-semester">{t(`${P}.semesters.add`)}</Button>} />
      {suggestion && (
        <div className="pc-banner" data-testid="current-suggestion">
          <span>{t(`${P}.semesters.suggest`, { name: suggestion.name })}</span>
          <Button size="sm" variant="primary" disabledReason={writeReason}
            onClick={() => { void act(() => updateSemester(suggestion.id, { isCurrent: true }), t(`${P}.toast.currentSet`, { name: suggestion.name })); }}>
            {t(`${P}.semesters.suggestAction`)}
          </Button>
        </div>
      )}
      {!suggestion && data.semesters.length > 0 && !data.semesters.some((s) => s.isCurrent) && <p className="st-small st-muted">{t(`${P}.semesters.noCurrent`)}</p>}
      {sorted.length === 0
        ? <EmptyState icon="calendar" title={t(`${P}.semesters.emptyTitle`)} description={t(`${P}.semesters.emptyDesc`)} />
        : <div className="st-grid">{sorted.map((s) => <SemesterCard key={s.id} s={s} data={data} onEdit={() => setForm({ open: true, semester: s })} onDelete={() => setRemoving(s)} />)}</div>}
      <Specializations data={data} />
      <SemesterForm open={form.open} semester={form.semester} onClose={() => setForm({ open: false })} />
      <ConfirmDelete open={Boolean(removing)} onClose={() => setRemoving(null)} title={t(`${P}.delete.semesterTitle`, { name: removing?.name ?? '' })}
        description={t(`${P}.delete.semesterDesc`)}
        onConfirm={async () => !(removing && await act(() => deleteSemester(removing.id), t(`${P}.toast.semesterDeleted`)))} />
    </>
  );
}

// ------------------------------------------------------------------ route

/** #app/courses · #app/courses/semesters · #app/courses/:id[/:tab] */
export function ProductCourses({ rest }: { rest: string[] }) {
  return (
    <AcademicProvider>
      <div className="st-page" data-page="courses" data-testid="product-courses">
        <AcademicGate>
          {(data) => (rest[0] === 'semesters' ? <SemestersPage data={data} />
            : rest[0] ? <CourseDetail id={rest[0]} tab={rest[1]} data={data} />
              : <CoursesList data={data} />)}
        </AcademicGate>
      </div>
    </AcademicProvider>
  );
}
