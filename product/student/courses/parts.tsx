import { useEffect, useId, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactNode } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Checkbox, IconButton, Modal, Select, TextArea, TextField } from '../../../src/components/ui';
import { ErrorState, Skeleton } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { localeTag, formatNumber, type FormatOptions } from '../../../src/lib/format';
import {
  COURSE_COLORS, COURSE_ICONS, COURSE_STATUSES, LECTURE_DELIVERIES, LIMITS, createCourse, createSemester, updateCourse, updateSemester,
  type AcademicData, type Course, type CourseColor, type CourseIcon, type CourseInput, type CourseStatus, type Delivery, type Semester, type SemesterInput,
} from './api';
import { parseCredits, semesterPhase, suggestedCurrent, validateCourse, validateSemester, type CourseDraft, type Errors } from './model';
import { useAcademic } from './AcademicProvider';
import './courses.css';

const P = 'product.student.courses';

/** A calendar day ('YYYY-MM-DD') in the student's language and numerals, with the year. */
export function formatDay(iso: string, fmt: FormatOptions): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals, fmt.calendar), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}
export const formatCredits = (n: number, fmt: FormatOptions): string => formatNumber(n, fmt, Number.isInteger(n) ? 0 : 1);

export function StatusBadge({ status }: { status: CourseStatus }) {
  const { t } = useApp();
  return <Badge tone={status === 'completed' ? 'success' : status === 'withdrawn' ? 'warning' : 'brand'}>{t(`${P}.status.${status}`)}</Badge>;
}

export function CourseMark({ color, icon, size = 20 }: { color: CourseColor; icon: CourseIcon; size?: number }) {
  return <span className={`pc-mark st-tone--${color}`} aria-hidden="true"><Icon name={icon} size={size} /></span>;
}

/** Field error text from a validation key. */
function useV() {
  const { t } = useApp();
  return (k: string | undefined) => (k ? t(`${P}.v.${k}`) : undefined);
}

// ------------------------------------------------------------------ semester form

export function SemesterForm({ open, onClose, semester }: { open: boolean; onClose: () => void; semester?: Semester }) {
  const { t } = useApp();
  const { state, act, today, writeReason } = useAcademic();
  const v = useV();
  const formId = useId();
  const all = state.status === 'ready' ? state.data.semesters : [];
  const blank = (): SemesterInput => ({ name: '', startsOn: '', endsOn: '', isCurrent: !all.some((s) => s.isCurrent), notes: '' });
  const [draft, setDraft] = useState<SemesterInput>(blank);
  const [errors, setErrors] = useState<Errors<'name' | 'startsOn' | 'endsOn' | 'notes'>>({});
  const [busy, setBusy] = useState(false);
  const [touchedCurrent, setTouchedCurrent] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(semester ? { name: semester.name, startsOn: semester.startsOn, endsOn: semester.endsOn, isCurrent: semester.isCurrent, notes: semester.notes } : blank());
    setErrors({});
    setTouchedCurrent(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, semester]);

  // Q-3 (a): for a new semester, suggest "current" when it contains today and none is current yet.
  const containsToday = Boolean(draft.startsOn && draft.endsOn && semesterPhase(draft, today) === 'ongoing');
  const noneCurrent = !all.some((s) => s.isCurrent && s.id !== semester?.id);
  useEffect(() => {
    if (!semester && !touchedCurrent && noneCurrent) setDraft((d) => ({ ...d, isCurrent: containsToday || !all.length }));
  }, [containsToday, noneCurrent, semester, touchedCurrent, all.length]);

  const set = <K extends keyof SemesterInput>(k: K, val: SemesterInput[K]) => setDraft((d) => ({ ...d, [k]: val }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs = validateSemester(draft, all, semester?.id);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const code = await act(() => (semester ? updateSemester(semester.id, draft) : createSemester(draft)), t(semester ? `${P}.toast.semesterSaved` : `${P}.toast.semesterCreated`));
    setBusy(false);
    if (code === 'duplicateSemester') setErrors({ name: 'duplicateSemester' });
    else if (!code) onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title={t(semester ? `${P}.semesters.form.editTitle` : `${P}.semesters.form.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${P}.semesters.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="semester-submit">
          {t(semester ? `${P}.semesters.form.save` : `${P}.semesters.form.create`)}
        </Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="semester-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${P}.form.fixErrors`)}</p>}
        <TextField name="semester-name" label={t(`${P}.semesters.form.name`)} hint={t(`${P}.semesters.form.nameHint`)} required maxLength={LIMITS.semesterName}
          value={draft.name} error={v(errors.name)} onChange={(e: ChangeEvent<HTMLInputElement>) => set('name', e.target.value)} />
        <div className="pc-row">
          <TextField name="semester-start" type="date" dir="ltr" label={t(`${P}.semesters.form.startsOn`)} required value={draft.startsOn} error={v(errors.startsOn)}
            onChange={(e: ChangeEvent<HTMLInputElement>) => set('startsOn', e.target.value)} />
          <TextField name="semester-end" type="date" dir="ltr" label={t(`${P}.semesters.form.endsOn`)} required value={draft.endsOn} error={v(errors.endsOn)} min={draft.startsOn || undefined}
            onChange={(e: ChangeEvent<HTMLInputElement>) => set('endsOn', e.target.value)} />
        </div>
        <div>
          <Checkbox name="semester-current" label={t(`${P}.semesters.form.isCurrent`)} checked={draft.isCurrent}
            onChange={(e: ChangeEvent<HTMLInputElement>) => { setTouchedCurrent(true); set('isCurrent', e.target.checked); }} />
          <p className="ui-field__hint">{!semester && !touchedCurrent && containsToday && noneCurrent && draft.isCurrent ? t(`${P}.semesters.form.suggested`) : t(`${P}.semesters.form.isCurrentHint`)}</p>
        </div>
        <TextArea name="semester-notes" label={t(`${P}.semesters.form.notes`)} rows={3} maxLength={LIMITS.semesterNotes} value={draft.notes} error={v(errors.notes)}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => set('notes', e.target.value)} />
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ course form

function Swatches<T extends string>({ legend, name, value, options, onChange, render }: {
  legend: string; name: string; value: T; options: readonly T[]; onChange: (v: T) => void; render: (v: T) => { label: string; node: ReactNode };
}) {
  const base = useId();
  return (
    <fieldset className="pc-swatches">
      <legend className="ui-field__label">{legend}</legend>
      <div className="pc-swatches__items">
        {options.map((o) => {
          const r = render(o);
          return (
            <span key={o} className="pc-swatch">
              <input id={`${base}-${o}`} type="radio" name={name} value={o} checked={value === o} onChange={() => onChange(o)} className="pc-swatch__input" />
              <label htmlFor={`${base}-${o}`} className="pc-swatch__label" title={r.label}>{r.node}<span className="visually-hidden">{r.label}</span></label>
            </span>
          );
        })}
      </div>
    </fieldset>
  );
}

export function CourseForm({ open, onClose, course, semesterId }: { open: boolean; onClose: () => void; course?: Course; semesterId?: string }) {
  const { t } = useApp();
  const { state, act, writeReason, today } = useAcademic();
  const v = useV();
  const formId = useId();
  const data = state.status === 'ready' ? state.data : { semesters: [], courses: [], specializations: [] };
  const fallbackSemester = semesterId ?? data.semesters.find((s) => s.isCurrent)?.id ?? suggestedCurrent(data.semesters, today)?.id ?? data.semesters[0]?.id ?? '';
  const blank = (): CourseDraft & { color: CourseColor; icon: CourseIcon; delivery: Delivery; absence: string } => ({
    name: '', code: '', section: '', semesterId: fallbackSemester, specializationId: '', credits: '3', instructors: [''], description: '', status: 'in_progress', color: 'brand', icon: 'book',
    delivery: 'in_person', absence: '',
  });
  const [draft, setDraft] = useState(blank);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(course ? {
      name: course.name, code: course.code, section: course.section, semesterId: course.semesterId, specializationId: course.specializationId ?? '',
      credits: String(course.credits), instructors: course.instructors.length ? [...course.instructors] : [''], description: course.description,
      status: course.status, color: course.color, icon: course.icon, delivery: course.delivery ?? 'in_person', absence: course.absenceLimit == null ? '' : String(course.absenceLimit),
    } : blank());
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, course]);

  const set = <K extends keyof typeof draft>(k: K, val: (typeof draft)[K]) => setDraft((d) => ({ ...d, [k]: val }));
  const setInstructor = (i: number, val: string) => setDraft((d) => ({ ...d, instructors: d.instructors.map((x, j) => (j === i ? val : x)) }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs: Partial<Record<string, string>> = validateCourse(draft, data.courses, course?.id);
    // L-2D (W-6 a): the absence limit, in percent (empty = none)
    if (draft.absence.trim() && (!/^\d{1,2}$/.test(draft.absence.trim()) || Number(draft.absence) < 1 || Number(draft.absence) > 50)) errs.absence = 'absence';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const input: CourseInput = {
      semesterId: draft.semesterId, specializationId: draft.specializationId || null, name: draft.name.trim(), code: draft.code.trim(), section: draft.section.trim(),
      instructors: draft.instructors.map((x) => x.trim()).filter(Boolean), description: draft.description, credits: parseCredits(draft.credits) ?? 0,
      color: draft.color, icon: draft.icon, status: draft.status, delivery: draft.delivery,
      absenceLimit: draft.absence.trim() ? Number(draft.absence) : null,
    };
    setBusy(true);
    let createdId = '';
    const code = await act(async () => {
      if (course) await updateCourse(course.id, input);
      else createdId = (await createCourse(input)).id;
    }, t(course ? `${P}.toast.saved` : `${P}.toast.created`));
    setBusy(false);
    if (code === 'duplicateCode') setErrors({ code: 'duplicateCode' });
    else if (!code) {
      onClose();
      if (createdId) window.location.hash = `#app/courses/${createdId}`;
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t(course ? `${P}.form.editTitle` : `${P}.form.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${P}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="course-submit">
          {t(course ? `${P}.form.save` : `${P}.form.create`)}
        </Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="course-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${P}.form.fixErrors`)}</p>}
        <TextField name="course-name" label={t(`${P}.form.name`)} required maxLength={LIMITS.courseName} value={draft.name} error={v(errors.name)}
          onChange={(e: ChangeEvent<HTMLInputElement>) => set('name', e.target.value)} />
        <div className="pc-row">
          <TextField name="course-code" dir="ltr" label={t(`${P}.form.code`)} hint={t(`${P}.form.codeHint`)} maxLength={LIMITS.code} value={draft.code} error={v(errors.code)}
            onChange={(e: ChangeEvent<HTMLInputElement>) => set('code', e.target.value)} />
          <TextField name="course-credits" inputMode="decimal" dir="ltr" label={t(`${P}.form.credits`)} hint={t(`${P}.form.creditsHint`)} required value={draft.credits} error={v(errors.credits)}
            onChange={(e: ChangeEvent<HTMLInputElement>) => set('credits', e.target.value)} />
        </div>
        <div className="pc-row">
          <Select name="course-semester" label={t(`${P}.form.semester`)} required value={draft.semesterId} error={v(errors.semesterId)}
            options={data.semesters.map((s) => ({ value: s.id, label: s.isCurrent ? t(`${P}.filters.currentMark`, { name: s.name }) : s.name }))}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => set('semesterId', e.target.value)} />
          <TextField name="course-section" label={t(`${P}.form.section`)} maxLength={LIMITS.section} value={draft.section} error={v(errors.section)}
            onChange={(e: ChangeEvent<HTMLInputElement>) => set('section', e.target.value)} />
        </div>
        <Select name="course-specialization" label={t(`${P}.form.specialization`)} hint={t(`${P}.form.specializationHint`)} value={draft.specializationId}
          options={[{ value: '', label: t(`${P}.form.specializationNone`) }, ...data.specializations.map((s) => ({ value: s.id, label: s.name }))]}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => set('specializationId', e.target.value)} />
        <fieldset className="pc-fieldset">
          <legend className="ui-field__label">{t(`${P}.form.instructors`)}</legend>
          {draft.instructors.map((x, i) => (
            <div key={i} className="pc-inline">
              <TextField name={`course-instructor-${i}`} label={t(`${P}.form.instructorN`, { n: i + 1 })} maxLength={LIMITS.instructorName} value={x}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setInstructor(i, e.target.value)} />
              {draft.instructors.length > 1 && (
                <IconButton icon="x" label={t(`${P}.form.removeInstructor`, { n: i + 1 })}
                  onClick={() => setDraft((d) => ({ ...d, instructors: d.instructors.filter((_, j) => j !== i) }))} />
              )}
            </div>
          ))}
          {errors.instructors && <p className="ui-field__error"><Icon name="alert" size={15} /> {v(errors.instructors)}</p>}
          <p className="ui-field__hint">{t(`${P}.form.instructorsHint`)}</p>
          {draft.instructors.length < LIMITS.instructors && (
            <div><Button size="sm" icon="plus" onClick={() => setDraft((d) => ({ ...d, instructors: [...d.instructors, ''] }))}>{t(`${P}.form.addInstructor`)}</Button></div>
          )}
        </fieldset>
        <Select name="course-status" label={t(`${P}.form.status`)} value={draft.status}
          options={COURSE_STATUSES.map((s) => ({ value: s, label: t(`${P}.status.${s}`) }))}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => set('status', e.target.value as CourseStatus)} />
        <Select name="course-delivery" label={t('product.student.weekly.course.delivery')} hint={t('product.student.weekly.course.deliveryHint')} value={draft.delivery}
          options={LECTURE_DELIVERIES.map((d) => ({ value: d, label: t(`product.student.schedule.online.delivery.${d}`) }))}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => set('delivery', e.target.value as Delivery)} />
        <TextField name="course-absence" inputMode="numeric" dir="ltr" label={t('product.student.weekly.inperson.absenceLimit')} hint={t('product.student.weekly.inperson.absenceHint')}
          value={draft.absence} error={errors.absence ? t('product.student.weekly.inperson.v.absence') : undefined} onChange={(e: ChangeEvent<HTMLInputElement>) => set('absence', e.target.value)} />
        <Swatches legend={t(`${P}.form.color`)} name="course-color" value={draft.color} options={COURSE_COLORS} onChange={(c) => set('color', c)}
          render={(c) => ({ label: t(`${P}.colors.${c}`), node: <span className={`pc-dot st-tone--${c}`} aria-hidden="true" /> })} />
        <Swatches legend={t(`${P}.form.icon`)} name="course-icon" value={draft.icon} options={COURSE_ICONS} onChange={(c) => set('icon', c)}
          render={(c) => ({ label: t(`${P}.icons.${c}`), node: <Icon name={c} size={20} /> })} />
        <TextArea name="course-description" label={t(`${P}.form.description`)} rows={3} maxLength={LIMITS.description} value={draft.description} error={v(errors.description)}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => set('description', e.target.value)} />
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ confirmations

/** Q-4 (a): permanent deletion needs an explicit tick; archiving is offered as the gentler option. */
export function ConfirmDelete({ open, onClose, title, description, onConfirm, onArchive, needsTick = true, actionLabel, archiveLabel }: {
  open: boolean; onClose: () => void; title: string; description: string; onConfirm: () => Promise<boolean>;
  onArchive?: () => void; needsTick?: boolean; actionLabel?: string; archiveLabel?: string;
}) {
  const { t } = useApp();
  const { writeReason } = useAcademic();
  const [ticked, setTicked] = useState(false);
  const [tickError, setTickError] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setTicked(false); setTickError(false); } }, [open]);
  const go = async () => {
    if (busy || writeReason) return;
    if (needsTick && !ticked) { setTickError(true); return; }
    setBusy(true);
    const ok = await onConfirm();
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={title}
      footer={<>
        <Button onClick={onClose}>{t(`${P}.delete.cancel`)}</Button>
        {onArchive && <Button icon="archive" onClick={() => { onClose(); onArchive(); }} disabledReason={writeReason}>{archiveLabel ?? t(`${P}.delete.archiveInstead`)}</Button>}
        <Button variant="danger" icon="trash" loading={busy} disabledReason={writeReason} onClick={() => { void go(); }} data-testid="confirm-delete">
          {actionLabel ?? t(`${P}.delete.action`)}
        </Button>
      </>}>
      <div className="st-stack" data-testid="delete-dialog">
        <p>{description}</p>
        {needsTick && (
          <Checkbox name="confirm-permanent" label={t(`${P}.delete.confirm`)} checked={ticked}
            error={tickError && !ticked ? t(`${P}.delete.confirmRequired`) : undefined}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setTicked(e.target.checked)} />
        )}
      </div>
    </Modal>
  );
}

/** Error / loading wrapper for the courses section. */
export function AcademicGate({ children }: { children: (data: AcademicData) => ReactNode }) {
  const { t } = useApp();
  const { state, reload } = useAcademic();
  const [retrying, setRetrying] = useState(false);
  if (state.status === 'loading') return <div aria-busy="true" data-testid="courses-loading"><Skeleton lines={5} label={t(`${P}.load.loading`)} /></div>;
  if (state.status === 'error') {
    return (
      <div data-testid="courses-load-error">
        <ErrorState title={t(`${P}.load.title`)} description={t(`${P}.load.desc`)}
          action={<Button size="sm" loading={retrying} onClick={async () => { setRetrying(true); await reload().catch(() => {}); setRetrying(false); }}>{t(`${P}.load.retry`)}</Button>} />
      </div>
    );
  }
  return <>{children(state.data)}</>;
}
