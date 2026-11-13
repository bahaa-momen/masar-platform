import { useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, IconButton, Modal, Select, TextField } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { localeTag, type FormatOptions } from '../../../src/lib/format';
import { startOfWeekKey } from '../../../src/lib/tz';
import { usePrefsSync } from '../PrefsSync';
import { useAcademic } from '../courses/AcademicProvider';
import { formatDay } from '../courses/parts';
import { isIsoDate } from '../courses/model';
import {
  LECTURE_DELIVERIES, LIMITS, SLOT_DELIVERIES, createItem, createPlan, deleteItem,
  type AcademicData, type Delivery, type Lecture, type PlanItem, type SlotDelivery, type TimetableEntry,
} from '../courses/api';
import { planFor } from '../planner/model';
import { joinLive, usesMeeting } from './model';

/**
 * Section L-1 (plan docs/l1-plan.md): online and recorded lectures — the delivery fields of the
 * slot and lecture forms, the badges, the "Join the lecture" / "Watch the recording" links, and the
 * watch times of a recorded lecture (plan items linked to it, L1-2 a).
 * Texts: product.student.schedule.online.*
 */
const O = 'product.student.schedule.online';
const V = 'product.student.schedule.v';

/** "Online" / "Blended" / "Recorded" (nothing for in person). */
export function DeliveryBadge({ d }: { d: Delivery | SlotDelivery }) {
  const { t } = useApp();
  if (d === 'in_person') return null;
  return <span className="ps-delivery" data-testid="delivery-badge" data-delivery={d}><Badge tone={d === 'recorded' ? 'gold' : 'brand'}>{t(`${O}.badge.${d}`)}</Badge></span>;
}

/** An external link styled as a button; always opens in a new tab, never passes the page on. */
function OutLink({ href, label, icon, strong, testId, live }: { href: string; label: string; icon: 'users' | 'play'; strong: boolean; testId: string; live?: boolean }) {
  const { t } = useApp();
  return (
    <a className={`ui-btn ${strong ? 'ui-btn--primary' : 'ui-btn--secondary'} ui-btn--sm ui-btn-link ps-out`} href={href} target="_blank" rel="noopener noreferrer"
      data-testid={testId} data-live={live === undefined ? undefined : String(live)}>
      <Icon name={icon} size={14} /><span className="ui-btn__label">{label}</span>
      <span className="visually-hidden"> ({t(`${O}.opensNew`)})</span>
    </a>
  );
}

/**
 * The links of one lecture (L1-3 a): "Join the lecture" is always there for an online / blended
 * lecture with a link, and stands out from 15 minutes before until the end; "Watch the recording"
 * for a recorded one. Nothing for an in-person or cancelled lecture.
 */
export function LectureLinks({ l, now }: { l: Lecture; now: Date }) {
  const { t } = useApp();
  if (l.cancelledAt) return null;
  if (usesMeeting(l.delivery) && l.meetingUrl) {
    const live = joinLive(l, now);
    return <OutLink href={l.meetingUrl} label={t(live ? `${O}.joinNow` : `${O}.join`)} icon="users" strong={live} live={live} testId="join-lecture" />;
  }
  if (l.delivery === 'recorded' && l.recordingUrl) return <OutLink href={l.recordingUrl} label={t(`${O}.watch`)} icon="play" strong={false} testId="watch-recording" />;
  return null;
}

/** The slot's own link (timetable). */
export function EntryLink({ e }: { e: TimetableEntry }) {
  const { t } = useApp();
  if (!usesMeeting(e.delivery) || !e.meetingUrl) return null;
  return <OutLink href={e.meetingUrl} label={t(`${O}.join`)} icon="users" strong={false} testId="join-slot" />;
}

/** The recording link of a plan item linked to a recorded lecture (home "Today's plan"). */
export function ItemWatchLink({ i, data }: { i: PlanItem; data: AcademicData }) {
  const { t } = useApp();
  const l = i.lectureId ? data.lectures.find((k) => k.id === i.lectureId) : undefined;
  if (!l || l.delivery !== 'recorded' || !l.recordingUrl) return null;
  return <OutLink href={l.recordingUrl} label={t(`${O}.watch`)} icon="play" strong={false} testId="item-watch" />;
}

/** Delivery + the matching link, shared by the slot form and the lecture form. */
export function DeliveryFields({ prefix, recorded, delivery, meetingUrl, recordingUrl, errors, hint, onChange }: {
  prefix: string; recorded: boolean; delivery: Delivery; meetingUrl: string; recordingUrl?: string;
  errors: { meetingUrl?: string; recordingUrl?: string }; hint: string;
  onChange: (p: { delivery?: Delivery; meetingUrl?: string; recordingUrl?: string }) => void;
}) {
  const { t } = useApp();
  const v = (k: string | undefined) => (k ? t(`${V}.${k}`) : undefined);
  const options = (recorded ? LECTURE_DELIVERIES : SLOT_DELIVERIES).map((d) => ({ value: d, label: t(`${O}.delivery.${d}`) }));
  return (
    <div className="ps-box st-stack" data-testid={`${prefix}-delivery-box`}>
      <Select name={`${prefix}-delivery`} label={t(`${O}.label`)} value={delivery} options={options}
        onChange={(ev: ChangeEvent<HTMLSelectElement>) => onChange({ delivery: ev.target.value as Delivery })} />
      {usesMeeting(delivery) && (
        <TextField name={`${prefix}-meeting-url`} type="url" inputMode="url" dir="ltr" autoComplete="off" label={t(`${O}.meetingUrl`)} hint={t(`${O}.meetingHint`)}
          maxLength={LIMITS.link + 8} value={meetingUrl} error={v(errors.meetingUrl)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => onChange({ meetingUrl: ev.target.value })} />
      )}
      {recorded && delivery === 'recorded' && (
        <TextField name={`${prefix}-recording-url`} type="url" inputMode="url" dir="ltr" autoComplete="off" label={t(`${O}.recordingUrl`)} hint={t(`${O}.recordingHint`)}
          maxLength={LIMITS.link + 8} value={recordingUrl ?? ''} error={v(errors.recordingUrl)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => onChange({ recordingUrl: ev.target.value })} />
      )}
      {hint && <p className="ui-field__hint">{hint}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ watch times (L1-2 a)

const minutesLabel = (n: number, fmt: FormatOptions) =>
  new Intl.NumberFormat(localeTag(fmt.lang, fmt.numerals), { style: 'unit', unit: 'minute', unitDisplay: 'long' }).format(n);

/** Adds a plan item linked to the recorded lecture, on the day the student picks. */
function WatchForm({ open, onClose, data, l }: { open: boolean; onClose: () => void; data: AcademicData; l: Lecture }) {
  const { t } = useApp();
  const { act, writeReason, today } = useAcademic();
  const { weekStart } = usePrefsSync();
  const formId = useId();
  const [day, setDay] = useState(today);
  const [minutes, setMinutes] = useState(String(Math.min(l.durationMinutes, LIMITS.itemMaxMinutes)));
  const [errors, setErrors] = useState<{ day?: string; minutes?: string }>({});
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    setDay(today); setMinutes(String(Math.min(l.durationMinutes, LIMITS.itemMaxMinutes))); setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs: { day?: string; minutes?: string } = {};
    if (!day) errs.day = 'required'; else if (!isIsoDate(day) || day < '2000-01-01' || day > '2099-12-31') errs.day = 'date';
    const m = Number(minutes);
    if (!/^\d{1,3}$/.test(minutes.trim()) || m < LIMITS.itemMinMinutes || m > LIMITS.itemMaxMinutes) errs.minutes = 'minutes';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const code = await act(async () => {
      const plan = planFor(data.plans, day) ?? await createPlan(startOfWeekKey(day, weekStart));
      const position = data.items.filter((i) => i.day === day).reduce((p, i) => Math.max(p, i.position + 1), 0);
      await createItem(plan.id, { day, courseId: l.courseId, lectureId: l.id, taskId: null, examId: null, title: '', plannedMinutes: m, position: Math.min(position, 999) });
    }, t(`${O}.watchPlan.toast`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(`${O}.watchPlan.title`)}
      footer={<>
        <Button onClick={onClose}>{t('product.student.lectures.form.cancel')}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="watch-submit">{t(`${O}.watchPlan.save`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="watch-form">
        <div className="pc-row">
          <TextField name="watch-day" type="date" dir="ltr" label={t(`${O}.watchPlan.day`)} required value={day} error={errors.day ? t(`${V}.${errors.day}`) : undefined}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => setDay(ev.target.value)} />
          <TextField name="watch-minutes" inputMode="numeric" dir="ltr" label={t(`${O}.watchPlan.minutes`)} hint={t(`${O}.watchPlan.minutesHint`)} required value={minutes}
            error={errors.minutes ? t(`${O}.watchPlan.minutesHint`) : undefined} onChange={(ev: ChangeEvent<HTMLInputElement>) => setMinutes(ev.target.value)} />
        </div>
        <p className="ui-field__hint">{t(`${O}.watchPlan.hint`)}</p>
      </form>
    </Modal>
  );
}

/** Lecture page: the recording link, the watch times already planned, and "Schedule a watch time". */
export function WatchTimes({ l, data }: { l: Lecture; data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const [open, setOpen] = useState(false);
  const items = data.items.filter((i) => i.lectureId === l.id && i.status !== 'carried').sort((a, b) => a.day.localeCompare(b.day) || a.position - b.position);
  return (
    <div className="st-stack" data-testid="watch-times">
      <h3 className="st-section__title">{t(`${O}.watchPlan.list`)}</h3>
      {items.length === 0 ? <p className="st-small st-muted">{t(`${O}.watchPlan.none`)}</p> : (
        <ul className="st-list">
          {items.map((i) => (
            <li key={i.id} className="st-list__row" data-watch-item={i.id} data-day={i.day}>
              <span className="st-list__main st-small">{t(`${O}.watchPlan.line`, { day: formatDay(i.day, fmt), minutes: minutesLabel(i.plannedMinutes, fmt) })}</span>
              {i.status === 'done' && <Badge tone="success">{t(`${O}.watchPlan.done`)}</Badge>}
              <IconButton icon="trash" size="sm" label={t('product.student.lectures.detail.delete')} disabledReason={writeReason} data-testid="watch-delete"
                onClick={() => { void act(() => deleteItem(i.id), t('product.student.planner.toast.itemDeleted')); }} />
            </li>
          ))}
        </ul>
      )}
      <div><Button size="sm" icon="plus" disabledReason={writeReason} onClick={() => setOpen(true)} data-testid="watch-add">{t(`${O}.watchPlan.add`)}</Button></div>
      <WatchForm open={open} onClose={() => setOpen(false)} data={data} l={l} />
    </div>
  );
}

/** Lecture page, "How it is held" card body. */
export function LectureDelivery({ l, data, now }: { l: Lecture; data: AcademicData; now: Date }) {
  const { t } = useApp();
  const link = usesMeeting(l.delivery) ? l.meetingUrl : l.delivery === 'recorded' ? l.recordingUrl : '';
  return (
    <div className="st-stack" data-testid="lecture-delivery" data-delivery={l.delivery}>
      <p><strong>{t(`${O}.delivery.${l.delivery}`)}</strong></p>
      {l.delivery !== 'in_person' && (link
        ? <div className="pc-actions"><LectureLinks l={l} now={now} /><bdi dir="ltr" className="st-small st-muted ps-url">{link}</bdi></div>
        : <p className="st-small st-muted">{t(`${O}.noLink`)}</p>)}
      {l.delivery === 'recorded' && <WatchTimes l={l} data={data} />}
    </div>
  );
}
