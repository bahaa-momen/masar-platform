import { useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Modal, Select, TextArea, TextField } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber, localeTag, type FormatOptions } from '../../../src/lib/format';
import { dayKey } from '../../../src/lib/tz';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import {
  LIMITS, createManualSession, updateManualSession, updateSessionMeta, zoneOf,
  type AcademicData, type SessionLinks, type StudySession,
} from '../courses/api';
import { formatShortDay, useExamName } from '../planning/parts';
import { lectureNumbers } from '../schedule/model';
import { formatClock, useLectureName } from '../schedule/parts';
import {
  LINK_KINDS, linkChoices, linkKindOf, linksOf, manualRange, validPlanned, validateManual,
  type Errors, type LinkKind, type ManualDraft,
} from './model';
import './focus.css';

export const F = 'product.student.focus';

export function useFV() {
  const { t } = useApp();
  return (k: string | undefined) => (k ? t(`${F}.v.${k}`) : undefined);
}

/** "1 h 35 min" / "35 min" / "0 min" for a number of seconds (whole minutes, rounded down). */
export function durationText(seconds: number, t: (k: string, v?: Record<string, string>) => string, fmt: FormatOptions): string {
  const total = Math.floor(Math.max(0, seconds) / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const n = (v: number) => formatNumber(v, fmt);
  if (h && m) return t(`${F}.dur.hm`, { h: n(h), m: n(m) });
  if (h) return t(`${F}.dur.h`, { h: n(h) });
  return t(`${F}.dur.m`, { m: n(m) });
}
export function useDuration() {
  const { t, fmt } = useApp();
  return (seconds: number) => durationText(seconds, t, fmt);
}
/** The live clock digits in the student's numerals. */
export function useClockDigits() {
  const { fmt } = useApp();
  return (text: string) => (fmt.numerals === 'arab' ? text.replace(/\d/g, (d) => new Intl.NumberFormat(localeTag('ar', 'arab')).format(Number(d))) : text);
}

/** What a session is about: its course, and the lecture / task / exam it is linked to. */
export function useSessionLabel(data: AcademicData) {
  const { t } = useApp();
  const lectureName = useLectureName();
  const examName = useExamName();
  const numbers = lectureNumbers(data.lectures);
  return {
    course: (s: Pick<SessionLinks, 'courseId'>) => data.courses.find((c) => c.id === s.courseId),
    link: (s: Pick<SessionLinks, 'lectureId' | 'taskId' | 'examId'>): string | null => {
      if (s.lectureId) { const l = data.lectures.find((x) => x.id === s.lectureId); return l ? `${t(`${F}.start.kind.lecture`)}: ${lectureName(l, numbers.get(l.id))}` : null; }
      if (s.taskId) { const x = data.tasks.find((k) => k.id === s.taskId); return x ? `${t(`${F}.start.kind.task`)}: ${x.title}` : null; }
      if (s.examId) { const x = data.exams.find((k) => k.id === s.examId); return x ? `${t(`${F}.start.kind.exam`)}: ${examName(x, data)}` : null; }
      return null;
    },
  };
}

export function ManualBadge({ s }: { s: Pick<StudySession, 'source'> }) {
  const { t } = useApp();
  return s.source === 'manual' ? <Badge tone="gold">{t(`${F}.manual`)}</Badge> : null;
}

// ------------------------------------------------------------------ course + link fields

export interface LinkDraft { courseId: string; linkKind: LinkKind; linkId: string }
export const linkDraftOf = (l: SessionLinks): LinkDraft => ({
  courseId: l.courseId ?? '', linkKind: linkKindOf(l), linkId: l.lectureId ?? l.taskId ?? l.examId ?? '',
});

export function LinkFields({ data, value, onChange, error, prefix, keepId }: {
  data: AcademicData; value: LinkDraft; onChange: (v: LinkDraft) => void; error?: string; prefix: string; keepId?: string | null;
}) {
  const { t, fmt } = useApp();
  const lectureName = useLectureName();
  const examName = useExamName();
  const numbers = lectureNumbers(data.lectures);
  const courses = data.courses.filter((c) => !c.archivedAt || c.id === value.courseId);
  const kinds = LINK_KINDS.filter((k) => value.courseId || k === 'none' || k === 'task');
  const choices = linkChoices(data, value.linkKind, value.courseId || null, keepId);
  const label = (id: string, at: string | null): string => {
    const when = at ? ` · ${formatShortDay(at, fmt)}` : '';
    if (value.linkKind === 'lecture') { const l = data.lectures.find((x) => x.id === id); return l ? `${lectureName(l, numbers.get(l.id))}${when}` : id; }
    if (value.linkKind === 'task') return `${data.tasks.find((x) => x.id === id)?.title ?? id}${when}`;
    const x = data.exams.find((k) => k.id === id);
    return x ? `${examName(x, data)}${when}` : id;
  };
  return (
    <div className="pc-row">
      <Select name={`${prefix}-course`} label={t(`${F}.start.course`)} value={value.courseId} placeholder={t(`${F}.start.noCourse`)}
        options={courses.map((c) => ({ value: c.id, label: c.name }))}
        onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange({ courseId: e.target.value, linkKind: 'none', linkId: '' })} />
      <Select name={`${prefix}-kind`} label={t(`${F}.start.linkKind`)} value={value.linkKind}
        options={kinds.map((k) => ({ value: k, label: t(`${F}.start.kind.${k}`) }))}
        onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange({ ...value, linkKind: e.target.value as LinkKind, linkId: '' })} />
      {value.linkKind !== 'none' && (choices.length === 0
        ? <p className="st-small st-muted ff-noitems" data-testid={`${prefix}-noitems`}>{t(`${F}.start.noItems`)}</p>
        : <Select name={`${prefix}-item`} label={t(`${F}.start.item`)} value={value.linkId} placeholder={t(`${F}.start.pickItem`)} error={error}
            options={choices.map((c) => ({ value: c.id, label: label(c.id, c.at) }))}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange({ ...value, linkId: e.target.value })} />)}
    </div>
  );
}

// ------------------------------------------------------------------ add a manual session / edit a session

const hmIn = (iso: string, tz: string): string => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  return `${p.find((x) => x.type === 'hour')?.value ?? '00'}:${p.find((x) => x.type === 'minute')?.value ?? '00'}`;
};

/**
 * Q-14 (a): a manual session (new, or an existing one corrected), or the note, links and planned
 * time of a timer session (its times are the server's and never change).
 */
export function SessionForm({ open, onClose, data, session }: { open: boolean; onClose: () => void; data: AcademicData; session?: StudySession }) {
  const { t, settings } = useApp();
  const { act, writeReason, today } = useAcademic();
  const v = useFV();
  const formId = useId();
  const tz = settings.timeZone;
  const manual = !session || session.source === 'manual';
  const blank = (): ManualDraft & { planned: string } => ({ date: today, time: '', minutes: '', courseId: '', linkKind: 'none', linkId: '', note: '', planned: '' });
  const [draft, setDraft] = useState(blank);
  const [errors, setErrors] = useState<Errors<'date' | 'time' | 'minutes' | 'note' | 'linkId' | 'planned'>>({});
  const [busy, setBusy] = useState(false);
  // Reset before the browser paints the opened form, so nothing typed right away is overwritten.
  useLayoutEffect(() => {
    if (!open) return;
    if (session) {
      const l = linkDraftOf(session);
      setDraft({
        date: dayKey(new Date(session.startedAt), tz), time: hmIn(session.startedAt, tz),
        minutes: session.endedAt ? String(Math.round((new Date(session.endedAt).getTime() - new Date(session.startedAt).getTime()) / 60000)) : '',
        ...l, note: session.note, planned: session.plannedMinutes === null ? '' : String(session.plannedMinutes),
      });
    } else setDraft(blank());
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session]);
  const set = <K extends keyof typeof draft>(k: K, val: (typeof draft)[K]) => setDraft((d) => ({ ...d, [k]: val }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs: Errors<'date' | 'time' | 'minutes' | 'note' | 'linkId' | 'planned'> = manual
      ? validateManual(draft, new Date(), tz)
      : { ...(draft.note.length > LIMITS.sessionNote ? { note: 'tooLong' } : {}), ...(draft.linkKind !== 'none' && !draft.linkId ? { linkId: 'pickItem' } : {}) };
    if (!manual && !validPlanned(draft.planned)) errs.planned = 'planned';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const links = linksOf(draft.courseId, draft.linkKind, draft.linkId);
    setBusy(true);
    const code = await act(async () => {
      if (!session) await createManualSession({ ...links, ...manualRange(draft, tz), note: draft.note, timeZone: zoneOf(tz) });
      else if (manual) await updateManualSession(session.id, { ...links, ...manualRange(draft, tz), note: draft.note });
      else await updateSessionMeta(session.id, { ...links, note: draft.note, plannedMinutes: draft.planned.trim() ? Number(draft.planned) : null });
    }, t(session ? `${F}.toast.saved` : `${F}.toast.created`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(session ? `${F}.form.editTitle` : `${F}.form.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${F}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="session-submit">{t(session ? `${F}.form.save` : `${F}.form.create`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="session-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${F}.settings.fixErrors`)}</p>}
        <p className="st-small st-muted">{t(manual ? `${F}.form.manualHint` : `${F}.form.timerFixed`)}</p>
        {manual && (
          <div className="pc-row">
            <TextField name="session-date" type="date" dir="ltr" label={t(`${F}.form.date`)} required value={draft.date} error={v(errors.date)} max={today}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('date', ev.target.value)} />
            <TextField name="session-time" type="time" dir="ltr" step={60} label={t(`${F}.form.time`)} required value={draft.time} error={v(errors.time)}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('time', ev.target.value)} />
            <TextField name="session-minutes" inputMode="numeric" dir="ltr" label={t(`${F}.form.minutes`)} required value={draft.minutes} error={v(errors.minutes)}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('minutes', ev.target.value)} />
          </div>
        )}
        <LinkFields data={data} prefix="session" value={draft} error={v(errors.linkId)} keepId={session?.lectureId ?? session?.taskId ?? session?.examId}
          onChange={(l) => setDraft((d) => ({ ...d, ...l }))} />
        {!manual && (
          <TextField name="session-planned" inputMode="numeric" dir="ltr" label={t(`${F}.start.planned`)} hint={t(`${F}.start.plannedHint`)} value={draft.planned} error={v(errors.planned)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('planned', ev.target.value)} />
        )}
        <TextArea name="session-note" label={t(`${F}.form.note`)} rows={3} maxLength={LIMITS.sessionNote} value={draft.note} error={v(errors.note)}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('note', ev.target.value)} />
      </form>
    </Modal>
  );
}

/** "Tue 8 Dec, 9:00 AM" for a session start. */
export function useSessionWhen() {
  const { fmt } = useApp();
  return (s: Pick<StudySession, 'startedAt'>) => `${formatShortDay(s.startedAt, fmt)} · ${formatClock(s.startedAt, fmt)}`;
}

/** "Start a focus session" from a lecture, task or exam page (the session is linked to it). */
export function StartFocusLink({ kind, id }: { kind: 'lecture' | 'task' | 'exam'; id: string }) {
  const { t } = useApp();
  return (
    <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('focus', 'start', kind, id)} data-testid="start-focus">
      <Icon name="clock" size={16} /><span className="ui-btn__label">{t(`${F}.startHere`)}</span>
    </a>
  );
}
