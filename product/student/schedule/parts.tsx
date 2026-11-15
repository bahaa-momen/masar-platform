import { useEffect, useId, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Checkbox, Modal, Progress, RadioGroup, Select, TextArea, TextField } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber, formatPercent, localeTag, type FormatOptions } from '../../../src/lib/format';
import { appHref } from '../../../src/features/app/nav';
import { usePrefsSync } from '../PrefsSync';
import { useAcademic } from '../courses/AcademicProvider';
import { formatDay } from '../courses/parts';
import {
  ATTENDANCE, LIMITS, SLOT_KINDS, createEntry, createLecture, createLectures, deleteEntry, deleteLectures, shiftLectures, updateEntry, updateLecture, zoneOf,
  type AcademicData, type Attendance, type Course, type Lecture, type SlotDelivery, type SlotKind, type StudyStatus, type TimetableEntry,
} from '../courses/api';
import {
  activeCourse, conflictsWith, courseProgress, deliveryPlan, lectureDraft, lectureNumbers, lecturesFor, linksFor, linkValue, mergeShifts, removableOnDelete, shiftPlan, upcomingOf, usesMeeting, validateEntry, validateLecture, wallInstant,
  type EntryDraft, type Errors, type LectureDraft,
} from './model';
import { DeliveryBadge, DeliveryFields, LectureLinks } from './online';
import { AbsenceView, CourseStages, SeenBadge, WatchSelect, WeekBadge, W } from '../weekly/parts';
import './schedule.css';

export const S = 'product.student.schedule';
export const T = 'product.student.timetable';
export const L = 'product.student.lectures';

/** The student's first day of the week (D-26, saved in the preferences): 6 Sat, 0 Sun, 1 Mon. */
export const useWeekStart = (): number => usePrefsSync().weekStart;

/** A wall-clock 'HH:MM' in the student's language and numerals (no time zone involved). */
export function formatWall(hm: string, fmt: FormatOptions): string {
  const d = new Date(Date.UTC(2000, 0, 1, Number(hm.slice(0, 2)), Number(hm.slice(3, 5))));
  return new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(d);
}
/** Time of an instant in the student's zone. */
export function formatClock(iso: string, fmt: FormatOptions): string {
  return new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals), { hour: 'numeric', minute: '2-digit', timeZone: fmt.timeZone }).format(new Date(iso));
}
/** Day and time of an instant in the student's zone, e.g. "Monday, 2 November 2026, 8:00 AM". */
export function formatWhen(iso: string, fmt: FormatOptions, withYear = true): string {
  return new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals, fmt.calendar), {
    weekday: 'long', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}), hour: 'numeric', minute: '2-digit', timeZone: fmt.timeZone,
  }).format(new Date(iso));
}
export const minutesText = (n: number, fmt: FormatOptions): string =>
  new Intl.NumberFormat(localeTag(fmt.lang, fmt.numerals), { style: 'unit', unit: 'minute', unitDisplay: 'long' }).format(n);

/** "Lecture 3" (product.student.lectures.numberN), plus the title the student typed. */
export function useLectureName() {
  const { t, fmt } = useApp();
  return (l: Lecture, n: number | null | undefined) => {
    const num = n ? t(`${L}.numberN`, { n: formatNumber(n, fmt) }) : t(`${L}.unnumbered`);
    return l.title ? `${num} · ${l.title}` : num;
  };
}

export function StudyBadge({ s }: { s: StudyStatus }) {
  const { t } = useApp();
  return <Badge tone={s === 'done' ? 'success' : s === 'in_progress' ? 'gold' : 'neutral'}>{t(`${S}.study.${s}`)}</Badge>;
}
export function AttendanceBadge({ a }: { a: Attendance }) {
  const { t } = useApp();
  if (a === 'unrecorded') return null;
  return <Badge tone={a === 'attended' || a === 'late' ? 'brand' : a === 'excused' ? 'neutral' : 'warning'}>{t(`${S}.attendance.${a}`)}</Badge>;
}

export function CourseDot({ c }: { c: Course | undefined }) {
  const { t } = useApp();
  if (!c) return <span className="st-muted">{t(`${S}.unknownCourse`)}</span>;
  return <span className={`st-course st-tone--${c.color}`}><span className="st-course__dot" aria-hidden="true" />{c.name}</span>;
}

/** "How is this computed?" — the real rule (P1-16), no sample-data wording. */
export function HowComputed({ text }: { text: string }) {
  const { t } = useApp();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="st-how">
      <button type="button" className="st-how__btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} data-testid="how-computed">
        <Icon name="help" size={14} /> {t('student.how.label')}
      </button>
      {open && <p id={id} className="st-how__text">{text}</p>}
    </div>
  );
}

/** Plan §3: the real course progress (or a clear "nothing passed yet"). */
export function CourseProgressView({ data, courseId, now, compact = false }: { data: AcademicData; courseId: string; now: Date; compact?: boolean }) {
  const { t, fmt } = useApp();
  const p = courseProgress(data.lectures, courseId, now);
  const n = (v: number) => formatNumber(v, fmt);
  if (p.ratio === null) {
    if (compact) return <p className="st-small st-muted" data-testid="card-progress">{t(`${S}.progress.noneShort`)}</p>;
    return (
      <div data-testid="course-progress" data-ratio="">
        <p className="st-small st-muted">{t(data.lectures.some((l) => l.courseId === courseId) ? `${S}.progress.noneYet` : `${S}.progress.noLectures`)}</p>
        <HowComputed text={t(`${S}.progress.how`)} />
      </div>
    );
  }
  const text = t(`${S}.progress.value`, { done: n(p.done), passed: n(p.passed) });
  if (compact) return <div data-testid="card-progress"><Progress value={p.ratio * 100} label={t(`${S}.progress.label`)} valueText={`${formatPercent(p.ratio, fmt)} · ${text}`} /></div>;
  return (
    <div className="st-stack" data-testid="course-progress" data-ratio={p.ratio.toFixed(4)}>
      <Progress value={p.ratio * 100} label={t(`${S}.progress.label`)} valueText={formatPercent(p.ratio, fmt)} />
      <p className="st-small" data-testid="progress-text">{text}</p>
      <CourseStages data={data} courseId={courseId} />
      <AbsenceView data={data} courseId={courseId} />
      {p.ahead > 0 && <p className="st-small st-muted">{t(`${S}.progress.ahead`, { n: n(p.ahead) })}</p>}
      {p.cancelled > 0 && <p className="st-small st-muted">{t(`${S}.progress.cancelled`, { n: n(p.cancelled) })}</p>}
      <HowComputed text={t(`${S}.progress.how`)} />
    </div>
  );
}

function useV(prefix: string) {
  const { t } = useApp();
  return (k: string | undefined) => (k ? t(`${prefix}.${k}`) : undefined);
}

const weekdayOptions = (t: (k: string) => string, weekStart: number) =>
  Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7).map((d) => ({ value: String(d), label: t(`student.weekdays.long.${d}`) }));

// ------------------------------------------------------------------ slot form (Q-7, Q-10)

type GenMode = 'semester' | 'today' | 'none';

/**
 * Adds or edits a weekly slot. New slot: shows how many lectures it would create and asks the
 * student (Q-7 a: from the semester start / from today / none). Edit: offers to move the upcoming
 * lectures (past ones never change). Overlaps warn and need an explicit confirmation (Q-10 a).
 */
export function EntryForm({ open, onClose, data, semesterId, entry, now }: {
  open: boolean; onClose: () => void; data: AcademicData; semesterId: string; entry?: TimetableEntry; now: Date;
}) {
  const { t, fmt, settings } = useApp();
  const { act, writeReason, today } = useAcademic();
  const weekStart = useWeekStart();
  const v = useV(`${S}.v`);
  const formId = useId();
  const courses = data.courses.filter((c) => c.semesterId === semesterId && activeCourse(c));
  const blank = (): EntryDraft => ({ courseId: courses.length === 1 ? courses[0].id : '', weekday: '', startTime: '', endTime: '', kind: 'lecture', room: '', section: '', notes: '', delivery: 'in_person', meetingUrl: '', building: '', validFrom: '', validTo: '' });
  const [draft, setDraft] = useState<EntryDraft>(blank);
  const [errors, setErrors] = useState<ReturnType<typeof validateEntry>>({});
  const [gen, setGen] = useState<GenMode>('semester');
  const [applyUpcoming, setApplyUpcoming] = useState(true);
  const [accept, setAccept] = useState(false);
  const [acceptError, setAcceptError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(entry ? { courseId: entry.courseId, weekday: String(entry.weekday), startTime: entry.startTime, endTime: entry.endTime, kind: entry.kind, room: entry.room, section: entry.section, notes: entry.notes,
      delivery: entry.delivery, meetingUrl: entry.meetingUrl, building: entry.building ?? '', validFrom: entry.validFrom ?? '', validTo: entry.validTo ?? '' } : blank());
    setErrors({}); setGen('semester'); setApplyUpcoming(true); setAccept(false); setAcceptError(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entry]);

  const set = <K extends keyof EntryDraft>(k: K, val: EntryDraft[K]) => { setDraft((d) => ({ ...d, [k]: val })); setAccept(false); };
  const semester = data.semesters.find((s) => s.id === semesterId);
  const zone = entry?.timeZone ?? zoneOf(settings.timeZone);
  const valid = Object.keys(validateEntry(draft)).length === 0;
  const delivery: SlotDelivery = draft.delivery ?? 'in_person';
  const meetingUrl = usesMeeting(delivery) ? linkValue(draft.meetingUrl) : '';
  const probe = { id: entry?.id ?? '__new__', courseId: draft.courseId, weekday: Number(draft.weekday), startTime: draft.startTime, endTime: draft.endTime, timeZone: zone, room: draft.room.trim(), delivery, meetingUrl,
    building: (draft.building ?? '').trim(), validFrom: draft.validFrom || null, validTo: draft.validTo || null };
  const clashes = valid ? conflictsWith(probe, data.timetable, data.courses, entry?.id) : [];
  const courseName = (id: string) => data.courses.find((c) => c.id === id)?.name ?? '';
  const count = (from?: string) => (valid && semester && !entry ? lecturesFor(probe, semester, [], from).length : 0);
  const fromSemester = count();
  const fromToday = count(today);
  const upcoming = entry ? upcomingOf(entry.id, data.lectures, now) : [];
  const willMove = entry && valid ? mergeShifts(shiftPlan(probe, data.lectures, now, weekStart), deliveryPlan(entry, probe, data.lectures, now)) : [];
  const keptMoved = upcoming.filter((l) => l.rescheduled).length;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs = validateEntry(draft);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    if (clashes.length && !accept) { setAcceptError(true); return; }
    const input = { weekday: Number(draft.weekday), startTime: draft.startTime, endTime: draft.endTime, timeZone: zone, kind: draft.kind, room: draft.room.trim(), section: draft.section.trim(), notes: draft.notes, delivery, meetingUrl,
      building: (draft.building ?? '').trim(), validFrom: draft.validFrom || null, validTo: draft.validTo || null };
    setBusy(true);
    const code = await act(async () => {
      if (entry) {
        const saved = await updateEntry(entry.id, input);
        // A fresh "now": a lecture that has just started counts as past and is never moved.
        if (applyUpcoming) {
          const at = new Date();
          await shiftLectures(mergeShifts(shiftPlan(saved, data.lectures, at, weekStart), deliveryPlan(entry, saved, data.lectures, at)));
        }
      } else {
        const saved = await createEntry({ ...input, courseId: draft.courseId });
        if (gen !== 'none' && semester) await createLectures(lecturesFor(saved, semester, [], gen === 'today' ? today : undefined));
      }
    }, entry ? t(`${T}.toast.saved`) : gen === 'none' ? t(`${T}.toast.createdOnly`) : t(`${T}.toast.created`));
    setBusy(false);
    if (!code) onClose();
  };

  const n = (x: number) => formatNumber(x, fmt);
  return (
    <Modal open={open} onClose={onClose} title={t(entry ? `${T}.form.editTitle` : `${T}.form.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${T}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="entry-submit">
          {t(entry ? `${T}.form.save` : `${T}.form.create`)}
        </Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="entry-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${T}.form.fixErrors`)}</p>}
        {entry ? (
          <p className="st-small"><strong>{t(`${T}.form.course`)}:</strong> {courseName(entry.courseId)} <span className="st-muted">· {t(`${T}.form.courseFixed`)}</span></p>
        ) : (
          <Select name="entry-course" label={t(`${T}.form.course`)} required value={draft.courseId} error={v(errors.courseId)} placeholder={t(`${T}.form.pickCourse`)}
            options={courses.map((c) => ({ value: c.id, label: c.code ? `${c.name} (${c.code})` : c.name }))}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('courseId', ev.target.value)} />
        )}
        <div className="pc-row">
          <Select name="entry-weekday" label={t(`${T}.form.weekday`)} required value={draft.weekday} error={v(errors.weekday)} placeholder={t(`${T}.form.pickDay`)}
            options={weekdayOptions(t, weekStart)} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('weekday', ev.target.value)} />
          <Select name="entry-kind" label={t('student.timetable.kindLabel')} value={draft.kind}
            options={SLOT_KINDS.map((k) => ({ value: k, label: t(`student.timetable.kind.${k}`) }))} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('kind', ev.target.value as SlotKind)} />
        </div>
        <div className="pc-row">
          <TextField name="entry-start" type="time" dir="ltr" step={60} label={t(`${T}.form.start`)} required value={draft.startTime} error={v(errors.startTime)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('startTime', ev.target.value)} />
          <TextField name="entry-end" type="time" dir="ltr" step={60} label={t(`${T}.form.end`)} required value={draft.endTime} error={v(errors.endTime)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('endTime', ev.target.value)} />
        </div>
        <p className="ui-field__hint">{t(`${T}.form.zoneHint`, { zone: t(`${S}.zones.${zone}`) })}</p>
        <div className="pc-row">
          <TextField name="entry-room" label={t(`${T}.form.room`)} maxLength={LIMITS.room} value={draft.room} error={v(errors.room)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('room', ev.target.value)} />
          <TextField name="entry-section" label={t(`${T}.form.section`)} maxLength={20} value={draft.section} error={v(errors.section)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('section', ev.target.value)} />
          <TextField name="entry-building" label={t(`${W}.inperson.building`)} maxLength={40} value={draft.building ?? ''} error={v(errors.building)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('building', ev.target.value)} />
        </div>
        <div className="pc-row">
          <TextField name="entry-valid-from" type="date" dir="ltr" label={t(`${W}.inperson.validFrom`)} value={draft.validFrom ?? ''} error={v(errors.validFrom)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('validFrom', ev.target.value)} />
          <TextField name="entry-valid-to" type="date" dir="ltr" label={t(`${W}.inperson.validTo`)} value={draft.validTo ?? ''} error={v(errors.validTo)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('validTo', ev.target.value)} />
        </div>
        <p className="ui-field__hint">{t(`${W}.inperson.validHint`)}</p>
        <DeliveryFields prefix="entry" recorded={false} delivery={delivery} meetingUrl={draft.meetingUrl ?? ''} errors={errors} hint={t(`${S}.online.slotHint`)}
          onChange={(p) => setDraft((d) => ({ ...d, ...(p.delivery ? { delivery: p.delivery as SlotDelivery } : {}), ...(p.meetingUrl !== undefined ? { meetingUrl: p.meetingUrl } : {}) }))} />
        <TextArea name="entry-notes" label={t(`${T}.form.notes`)} rows={2} maxLength={LIMITS.slotNotes} value={draft.notes} error={v(errors.notes)}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('notes', ev.target.value)} />

        {clashes.length > 0 && (
          <div className="ps-warn" role="alert" data-testid="entry-conflict">
            <p><Icon name="alert" size={16} /> <strong>{t(`${T}.form.conflictTitle`, { n: n(clashes.length) })}</strong></p>
            <ul className="st-plain st-small">
              {clashes.map((c) => <li key={c.id}>{t(`${T}.form.conflictLine`, { course: courseName(c.courseId), day: t(`student.weekdays.long.${c.weekday}`), from: formatWall(c.startTime, fmt), to: formatWall(c.endTime, fmt) })}</li>)}
            </ul>
            <Checkbox name="entry-accept-conflict" label={t(`${T}.form.conflictAccept`)} checked={accept}
              error={acceptError && !accept ? t(`${T}.form.conflictRequired`) : undefined}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => { setAccept(ev.target.checked); setAcceptError(false); }} />
          </div>
        )}

        {!entry && semester && (
          <div className="ps-box" data-testid="entry-generate">
            {valid ? (
              <RadioGroup legend={t(`${T}.form.genLegend`)} name="entry-gen" value={gen} inline={false} onChange={(x) => setGen(x as GenMode)}
                options={[
                  { value: 'semester', label: t(`${T}.form.genSemester`, { n: n(fromSemester), from: formatDay(semester.startsOn, fmt), to: formatDay(semester.endsOn, fmt) }) },
                  { value: 'today', label: t(`${T}.form.genToday`, { n: n(fromToday) }) },
                  { value: 'none', label: t(`${T}.form.genNone`) },
                ]} />
            ) : <p className="st-small st-muted">{t(`${T}.form.genAfter`)}</p>}
            <p className="ui-field__hint" data-testid="gen-count" data-semester={fromSemester} data-today={fromToday}>{t(`${T}.form.genHint`)}</p>
          </div>
        )}
        {entry && (
          <div className="ps-box" data-testid="entry-upcoming">
            {upcoming.length > 0 ? (
              <>
                <Checkbox name="entry-apply-upcoming" label={t(`${T}.form.applyUpcoming`, { n: n(willMove.length) })} checked={applyUpcoming}
                  onChange={(ev: ChangeEvent<HTMLInputElement>) => setApplyUpcoming(ev.target.checked)} />
                <p className="ui-field__hint">{t(`${T}.form.applyHint`)}{keptMoved ? ` ${t(`${T}.form.keptMoved`, { n: n(keptMoved) })}` : ''}</p>
              </>
            ) : <p className="st-small st-muted">{t(`${T}.form.noUpcoming`)}</p>}
          </div>
        )}
      </form>
    </Modal>
  );
}

/** Deleting a slot: its upcoming untouched lectures can go with it; everything else stays. */
export function DeleteEntry({ open, onClose, data, entry, now, onDone }: { open: boolean; onClose: () => void; data: AcademicData; entry: TimetableEntry | null; now: Date; onDone: () => void }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const [withLectures, setWithLectures] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setWithLectures(true); }, [open]);
  if (!entry) return null;
  const removable = removableOnDelete(entry.id, data.lectures, now);
  const all = data.lectures.filter((l) => l.entryId === entry.id).length;
  const go = async () => {
    if (busy || writeReason) return;
    setBusy(true);
    const code = await act(async () => {
      if (withLectures) await deleteLectures(removable.map((l) => l.id));
      await deleteEntry(entry.id);
    }, t(`${T}.toast.deleted`));
    setBusy(false);
    if (!code) { onClose(); onDone(); }
  };
  return (
    <Modal open={open} onClose={onClose} title={t(`${T}.delete.title`)}
      footer={<>
        <Button onClick={onClose}>{t(`${T}.form.cancel`)}</Button>
        <Button variant="danger" icon="trash" loading={busy} disabledReason={writeReason} onClick={() => { void go(); }} data-testid="confirm-delete-entry">{t(`${T}.delete.action`)}</Button>
      </>}>
      <div className="st-stack" data-testid="delete-entry-dialog">
        <p>{t(`${T}.delete.desc`, { course: data.courses.find((c) => c.id === entry.courseId)?.name ?? '', day: t(`student.weekdays.long.${entry.weekday}`), from: formatWall(entry.startTime, fmt) })}</p>
        {removable.length > 0 && (
          <Checkbox name="delete-entry-lectures" label={t(`${T}.delete.withLectures`, { n: formatNumber(removable.length, fmt) })} checked={withLectures}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => setWithLectures(ev.target.checked)} />
        )}
        <p className="st-small st-muted">{t(`${T}.delete.keep`, { n: formatNumber(all - (withLectures ? removable.length : 0), fmt) })}</p>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ lecture form

/**
 * Adds a lecture by hand (a make-up lecture) or edits one lecture on its own (Q-7 a). Moving a
 * generated lecture marks it as rescheduled, so later slot changes leave it where it is.
 */
export function LectureForm({ open, onClose, data, lecture, courseId }: { open: boolean; onClose: () => void; data: AcademicData; lecture?: Lecture; courseId?: string }) {
  const { t, fmt, settings } = useApp();
  const { act, writeReason, today } = useAcademic();
  const v = useV(`${S}.v`);
  const formId = useId();
  const tz = settings.timeZone;
  const courses = data.courses.filter((c) => (lecture ? c.id === lecture.courseId : !c.archivedAt));
  const blank = (): LectureDraft => {
    const cid = courseId ?? (courses.length === 1 ? courses[0].id : '');
    // L-2A: a new lecture starts with how its course is usually taught
    return { courseId: cid, date: today, time: cid && courses.find((c) => c.id === cid)?.delivery === 'recorded' ? '00:00' : '', duration: '60', title: '', number: '', topic: '', room: '',
      delivery: courses.find((c) => c.id === cid)?.delivery ?? 'in_person', meetingUrl: '', recordingUrl: '', building: '', makeupOf: '' };
  };
  const [draft, setDraft] = useState<LectureDraft>(blank);
  const [errors, setErrors] = useState<ReturnType<typeof validateLecture>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setDraft(lecture ? lectureDraft(lecture, tz) : blank());
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lecture]);
  const set = <K extends keyof LectureDraft>(k: K, val: LectureDraft[K]) => setDraft((d) => ({ ...d, [k]: val }));
  const lectureName = useLectureName();
  const numbers = lectureNumbers(data.lectures);
  const cancelledOf = (cid: string) => data.lectures.filter((x) => x.courseId === cid && x.cancelledAt && !data.lectures.some((m) => m.makeupOf === x.id));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs: Errors<string> = validateLecture(draft);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const startsAt = wallInstant(draft.date, draft.time, tz).toISOString();
    const delivery = draft.delivery ?? 'in_person';
    const base = { number: draft.number.trim() ? Number(draft.number) : null, title: draft.title.trim(), topic: draft.topic, startsAt, durationMinutes: Number(draft.duration), room: draft.room.trim(),
      delivery, ...linksFor(delivery, draft.meetingUrl, draft.recordingUrl),
      // L-2A: a recorded lecture's day is its publish day (its academic week follows it)
      publishedOn: delivery === 'recorded' ? draft.date : null,
      // L-2D: building; a new lecture can replace a cancelled one (make-up)
      building: (draft.building ?? '').trim() };
    setBusy(true);
    let createdId = '';
    const code = await act(async () => {
      if (lecture) {
        const moved = new Date(startsAt).getTime() !== new Date(lecture.startsAt).getTime();
        await updateLecture(lecture.id, { ...base, ...(moved && lecture.entryId ? { rescheduled: true } : {}) });
      } else createdId = (await createLecture({ ...base, courseId: draft.courseId, makeupOf: draft.makeupOf || null })).id;
    }, t(lecture ? `${L}.toast.saved` : `${L}.toast.created`));
    setBusy(false);
    if (code === 'duplicateLecture') setErrors({ time: 'duplicateLecture' });
    else if (!code) {
      onClose();
      if (createdId) window.location.hash = appHref('lectures', createdId);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t(lecture ? `${L}.form.editTitle` : `${L}.form.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${L}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="lecture-submit">{t(lecture ? `${L}.form.save` : `${L}.form.create`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="lecture-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${L}.form.fixErrors`)}</p>}
        {lecture ? (
          <p className="st-small"><strong>{t(`${L}.form.course`)}:</strong> {data.courses.find((c) => c.id === lecture.courseId)?.name}</p>
        ) : (
          <Select name="lecture-course" label={t(`${L}.form.course`)} required value={draft.courseId} error={v(errors.courseId)} placeholder={t(`${T}.form.pickCourse`)}
            options={courses.map((c) => ({ value: c.id, label: c.name }))}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => { const id = ev.target.value; setDraft((d) => ({ ...d, courseId: id, delivery: courses.find((c) => c.id === id)?.delivery ?? d.delivery })); }} />
        )}
        <div className="pc-row">
          <TextField name="lecture-date" type="date" dir="ltr" label={t(draft.delivery === 'recorded' ? `${W}.publishedOn` : `${L}.form.date`)} required value={draft.date} error={v(errors.date)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('date', ev.target.value)} />
          <TextField name="lecture-time" type="time" dir="ltr" step={60} label={t(`${L}.form.time`)} required value={draft.time} error={v(errors.time)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('time', ev.target.value)} />
          <TextField name="lecture-duration" inputMode="numeric" dir="ltr" label={t(`${L}.form.duration`)} hint={t(`${L}.form.durationHint`)} required value={draft.duration} error={v(errors.duration)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('duration', ev.target.value)} />
        </div>
        {lecture?.entryId && <p className="ui-field__hint">{t(`${L}.form.movedHint`)}</p>}
        <div className="pc-row">
          <TextField name="lecture-number" inputMode="numeric" dir="ltr" label={t(`${L}.form.number`)} hint={t(`${L}.form.numberHint`)} value={draft.number} error={v(errors.number)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('number', ev.target.value)} />
          <TextField name="lecture-room" label={t(`${L}.form.room`)} maxLength={LIMITS.room} value={draft.room} error={v(errors.room)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('room', ev.target.value)} />
          <TextField name="lecture-building" label={t(`${W}.inperson.building`)} maxLength={40} value={draft.building ?? ''} error={v(errors.building)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('building', ev.target.value)} />
        </div>
        {!lecture && cancelledOf(draft.courseId).length > 0 && (
          <Select name="lecture-makeup" label={t(`${W}.inperson.makeupOf`)} hint={t(`${W}.inperson.makeupHint`)} value={draft.makeupOf ?? ''}
            options={[{ value: '', label: t(`${W}.inperson.notMakeup`) }, ...cancelledOf(draft.courseId).map((x) => ({ value: x.id, label: `${lectureName(x, numbers.get(x.id))} · ${formatWhen(x.startsAt, fmt)}` }))]}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('makeupOf', ev.target.value)} />
        )}
        <TextField name="lecture-title" label={t(`${L}.form.title`)} hint={t(`${L}.form.titleHint`)} maxLength={LIMITS.lectureTitle} value={draft.title} error={v(errors.title)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
        <TextArea name="lecture-topic" label={t(`${L}.form.topic`)} rows={2} maxLength={LIMITS.lectureTopic} value={draft.topic} error={v(errors.topic)}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('topic', ev.target.value)} />
        <DeliveryFields prefix="lecture" recorded delivery={draft.delivery ?? 'in_person'} meetingUrl={draft.meetingUrl ?? ''} recordingUrl={draft.recordingUrl ?? ''} errors={errors}
          hint={lecture?.entryId ? t(`${S}.online.lectureHint`) : ''} onChange={(p) => setDraft((d) => ({ ...d, ...p }))} />
        <p className="ui-field__hint">{t(`${T}.form.zoneHint`, { zone: t(`${S}.zones.${zoneOf(tz)}`) })}</p>
      </form>
    </Modal>
  );
}

/** Study status and attendance of one lecture, saved as soon as they change. */
export function LectureStatusControls({ l, n, compact = false }: { l: Lecture; n: number | null | undefined; compact?: boolean }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const label = n ? t(`${L}.numberN`, { n: formatNumber(n, fmt) }) : t(`${L}.unnumbered`);
  const save = (patch: { studyStatus?: StudyStatus; attendance?: Attendance }) => {
    if (writeReason) return;
    void act(() => updateLecture(l.id, patch), t(`${L}.toast.statusSaved`));
  };
  return (
    <div className={compact ? 'ps-status ps-status--compact' : 'ps-status'}>
      <Select name={`study-${l.id}`} label={compact ? t(`${L}.studyOf`, { n: label }) : t(`${L}.study`)} className={compact ? 'ps-sr-label' : undefined}
        value={l.studyStatus} disabled={Boolean(writeReason)} disabledReason={compact ? undefined : writeReason} data-testid="lecture-study"
        options={(['not_started', 'in_progress', 'done'] as const).map((s) => ({ value: s, label: t(`${S}.study.${s}`) }))}
        onChange={(ev: ChangeEvent<HTMLSelectElement>) => save({ studyStatus: ev.target.value as StudyStatus })} />
      <Select name={`attendance-${l.id}`} label={compact ? t(`${L}.attendanceOf`, { n: label }) : t(`${L}.attendance`)} className={compact ? 'ps-sr-label' : undefined}
        value={l.attendance} disabled={Boolean(writeReason)} disabledReason={compact ? undefined : writeReason} data-testid="lecture-attendance"
        options={ATTENDANCE.map((s) => ({ value: s, label: t(`${S}.attendance.${s}`) }))}
        onChange={(ev: ChangeEvent<HTMLSelectElement>) => save({ attendance: ev.target.value as Attendance })} />
      <WatchSelect l={l} compact={compact} label={compact ? t(`${W}.watchOf`, { n: label }) : t(`${W}.watchLabel`)} />
    </div>
  );
}

/** One lecture in a list. */
export function LectureRow({ l, n, data, showCourse = true, now }: { l: Lecture; n: number | null | undefined; data: AcademicData; showCourse?: boolean; now?: Date }) {
  const { t, fmt } = useApp();
  const name = useLectureName();
  const c = data.courses.find((k) => k.id === l.courseId);
  return (
    <li className={`ps-lec ${l.cancelledAt ? 'is-cancelled' : ''}`} data-lecture={l.id}>
      <div className="ps-lec__main">
        <a href={appHref('lectures', l.id)} className="ps-lec__title">{name(l, n)}</a>
        <p className="st-small st-muted">
          <span>{formatWhen(l.startsAt, fmt)}</span>
          {showCourse && <> · <CourseDot c={c} /></>}
          {l.room && <> · <bdi dir="ltr">{l.room}</bdi></>}
        </p>
        <span className="pc-badges">
          {l.cancelledAt ? <Badge tone="danger">{t(`${L}.cancelled`)}</Badge> : <StudyBadge s={l.studyStatus} />}
          <AttendanceBadge a={l.attendance} />
          {l.source === 'manual' && <Badge tone="neutral">{t(`${L}.manual`)}</Badge>}
          {l.rescheduled && <Badge tone="neutral">{t(`${L}.rescheduled`)}</Badge>}
          <DeliveryBadge d={l.delivery} />
          <WeekBadge l={l} data={data} />
          <SeenBadge l={l} />
        </span>
        {now && <span className="ps-lec__links"><LectureLinks l={l} now={now} /></span>}
      </div>
      {!l.cancelledAt && <LectureStatusControls l={l} n={n} compact />}
    </li>
  );
}
