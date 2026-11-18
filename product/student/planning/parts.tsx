import { WaitingMark } from '../../offline/OfflineUi';
import { useEffect, useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Checkbox, IconButton, Modal, RadioGroup, Select, TextArea, TextField } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber, localeTag, type FormatOptions } from '../../../src/lib/format';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { formatDay } from '../courses/parts';
import {
  EVENT_KINDS, EXAM_KINDS, LIMITS, PRIORITIES, TASK_STATUSES, createEvent, createExam, createTask, deleteEvent, deleteSeries, deleteTask, saveSeries,
  skipOccurrence, updateEvent, updateExam, updateTask, zoneOf,
  type AcademicData, type CalEvent, type EventKind, type EventTemplate, type Exam, type ExamKind, type Priority, type Series, type Task, type TaskStatus, type TaskTemplate,
} from '../courses/api';
import { CourseDot, formatClock, minutesText, useWeekStart } from '../schedule/parts';
import { wallInstant } from '../schedule/model';
import {
  countdown, datesToSave, draftDue, eventDraftOf, eventKept, eventOccurrences, eventRange, examPhase, isOverdue, noRule, occurrenceDates, ruleDraftOf, ruleOf,
  seriesInput, taskDraftOf, taskKept, taskOccurrences, validateEvent, validateExam, validateRule, validateTask,
  type EventDraft, type ExamDraft, type RuleDraft, type TaskDraft,
} from './model';
import { dayKey, weekdayOfKey } from '../../../src/lib/tz';
import './planning.css';

export const PP = 'product.student.planning';
export const PR = 'product.student.recurrence';
export const PT = 'product.student.tasks';
export const PX = 'product.student.exams';
export const PE = 'product.student.events';

function useV() {
  const { t } = useApp();
  return (k: string | undefined) => (k ? t(`${PP}.v.${k}`) : undefined);
}

// ------------------------------------------------------------------ formatting

/** "Tue 8 Dec" in the student's language, numerals and calendar. */
export function formatShortDay(iso: string, fmt: FormatOptions, zone = fmt.timeZone): string {
  return new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals, fmt.calendar), { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone }).format(new Date(iso));
}

/** Due line of a task: "no date", "Tue 8 Dec (all day)" or "Tue 8 Dec, 8:00 PM". */
export function useDueText() {
  const { t, fmt } = useApp();
  return (x: Pick<Task, 'dueAt' | 'allDay' | 'timeZone'>) => {
    if (!x.dueAt) return t(`${PT}.due.none`);
    if (x.allDay) return t(`${PT}.due.allDay`, { date: formatShortDay(x.dueAt, fmt, x.timeZone) });
    return t(`${PT}.due.at`, { date: formatShortDay(x.dueAt, fmt), time: formatClock(x.dueAt, fmt) });
  };
}

export function PriorityBadge({ p }: { p: Priority }) {
  const { t } = useApp();
  return <Badge tone={p === 'high' ? 'danger' : p === 'medium' ? 'gold' : 'neutral'}>{t(`${PP}.priorityOf`, { p: t(`${PP}.priority.${p}`) })}</Badge>;
}
export function TaskStatusBadge({ s }: { s: TaskStatus }) {
  const { t } = useApp();
  return <Badge tone={s === 'done' ? 'success' : s === 'in_progress' ? 'brand' : 'neutral'}>{t(`${PP}.status.${s}`)}</Badge>;
}

/** "Midterm — Circuits" (or the title the student typed). */
export function useExamName() {
  const { t } = useApp();
  return (x: Exam, data: AcademicData) => {
    const course = data.courses.find((c) => c.id === x.courseId)?.name ?? t('product.student.schedule.unknownCourse');
    return x.title ? t(`${PX}.nameTitled`, { title: x.title, course }) : t(`${PX}.name`, { kind: t(`${PX}.kind.${x.kind}`), course });
  };
}

/** Countdown text (plan §6): "in 2 days and 3 hours", "happening now", "over". */
export function useCountdown() {
  const { t, fmt } = useApp();
  const n = (v: number) => formatNumber(v, fmt);
  return (x: Pick<Exam, 'startsAt' | 'durationMinutes'>, now: Date) => {
    const phase = examPhase(x, now);
    if (phase !== 'upcoming') return t(`${PX}.countdown.${phase}`);
    const c = countdown(x.startsAt, now)!;
    if (c.days > 0) return t(`${PX}.countdown.days`, { d: n(c.days), h: n(c.hours) });
    if (c.hours > 0) return t(`${PX}.countdown.hours`, { h: n(c.hours), m: n(c.minutes) });
    return t(`${PX}.countdown.minutes`, { m: n(Math.max(1, c.minutes)) });
  };
}

/** "Repeats weekly: Sunday, Tuesday · 6 times". */
export function useRuleSummary() {
  const { t, fmt } = useApp();
  const weekStart = useWeekStart();
  return (s: Series) => {
    const n = formatNumber(s.interval, fmt);
    const days = [...s.weekdays].sort((a, b) => ((a - weekStart + 7) % 7) - ((b - weekStart + 7) % 7)).map((d) => t(`student.weekdays.long.${d}`)).join(t(`${PR}.daySep`));
    const day = formatNumber(Number(s.startsOn.slice(8, 10)), fmt);
    const head = t(`${PR}.summary.${s.freq}${s.interval === 1 ? '1' : ''}`, { n, days, day });
    const end = s.untilOn ? t(`${PR}.summary.until`, { date: formatDay(s.untilOn, fmt) }) : t(`${PR}.summary.count`, { n: formatNumber(s.count ?? 0, fmt) });
    return `${head} · ${end}`;
  };
}

// ------------------------------------------------------------------ recurrence fields (Q-8 a)

export function RecurrenceFields({ value, onChange, startsOn, errors, kind, editing }: {
  value: RuleDraft; onChange: (r: RuleDraft) => void; startsOn: string; errors: ReturnType<typeof validateRule>; kind: 'task' | 'event'; editing?: boolean;
}) {
  const { t, fmt } = useApp();
  const weekStart = useWeekStart();
  const { today } = useAcademic();
  const v = useV();
  const set = (p: Partial<RuleDraft>) => onChange({ ...value, ...p });
  const valid = value.freq !== 'none' && !Object.keys(validateRule(value, startsOn, weekStart)).length;
  const dates = valid ? occurrenceDates(ruleOf(value, startsOn), weekStart, 500) : [];
  const shown = editing ? dates.filter((k) => k >= today) : dates;
  const n = (x: number) => formatNumber(x, fmt);
  const days = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
  return (
    <fieldset className="pp-rule" data-testid="rule-fields">
      <legend className="ui-field__label">{t(`${PR}.legend`)}</legend>
      <Select name="rule-freq" label={t(`${PR}.legend`)} className="ps-sr-label" value={value.freq}
        options={(['none', 'daily', 'weekly', 'monthly'] as const).map((f) => ({ value: f, label: t(`${PR}.freq.${f}`) }))}
        onChange={(e: ChangeEvent<HTMLSelectElement>) => {
          const freq = e.target.value as RuleDraft['freq'];
          set({ freq, weekdays: freq === 'weekly' && !value.weekdays.length && startsOn ? [weekdayOfKey(startsOn)] : value.weekdays });
        }} />
      {value.freq !== 'none' && (
        <>
          <p className="ui-field__hint">{t(kind === 'task' ? `${PR}.startTask` : `${PR}.startEvent`)}</p>
          {errors.start && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {v(errors.start)}</p>}
          <TextField name="rule-interval" inputMode="numeric" dir="ltr" label={t(`${PR}.interval.${value.freq}`)} value={value.interval} error={v(errors.interval)}
            onChange={(e: ChangeEvent<HTMLInputElement>) => set({ interval: e.target.value })} />
          {value.freq === 'weekly' && (
            <fieldset className="pp-days" aria-describedby={errors.weekdays ? 'rule-days-error' : undefined}>
              <legend className="ui-field__label">{t(`${PR}.weekdays`)}</legend>
              <div className="pp-days__list">
                {days.map((d) => (
                  <Checkbox key={d} name={`rule-day-${d}`} label={t(`student.weekdays.long.${d}`)} checked={value.weekdays.includes(d)}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => set({ weekdays: e.target.checked ? [...value.weekdays, d] : value.weekdays.filter((x) => x !== d) })} />
                ))}
              </div>
              {errors.weekdays && <p id="rule-days-error" className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {v(errors.weekdays)}</p>}
            </fieldset>
          )}
          {value.freq === 'monthly' && startsOn && <p className="ui-field__hint">{t(`${PR}.monthlyHint`, { day: n(Number(startsOn.slice(8, 10))) })}</p>}
          <RadioGroup legend={t(`${PR}.end`)} name="rule-end" value={value.end} onChange={(x) => set({ end: x as RuleDraft['end'] })}
            options={[{ value: 'count', label: t(`${PR}.endCount`) }, { value: 'until', label: t(`${PR}.endUntil`) }]} />
          {value.end === 'count'
            ? <TextField name="rule-count" inputMode="numeric" dir="ltr" label={t(`${PR}.count`)} value={value.count} error={v(errors.count)} onChange={(e: ChangeEvent<HTMLInputElement>) => set({ count: e.target.value })} />
            : <TextField name="rule-until" type="date" dir="ltr" label={t(`${PR}.untilOn`)} value={value.untilOn} error={v(errors.untilOn)} onChange={(e: ChangeEvent<HTMLInputElement>) => set({ untilOn: e.target.value })} />}
          <p className="ui-field__hint" role="status" data-testid="rule-preview" data-count={valid ? shown.length : ''}>
            {!valid ? '' : !shown.length ? t(`${PR}.previewNone`)
              : editing ? t(`${PR}.previewEdit`, { n: n(shown.length) })
                : t(`${PR}.preview`, { n: n(shown.length), from: formatDay(shown[0], fmt), to: formatDay(shown[shown.length - 1], fmt) })}
          </p>
        </>
      )}
    </fieldset>
  );
}

type Scope = 'one' | 'series';
function ScopeChoice({ value, onChange }: { value: Scope; onChange: (s: Scope) => void }) {
  const { t } = useApp();
  return (
    <div className="ps-box" data-testid="edit-scope">
      <RadioGroup legend={t(`${PP}.scope.legend`)} name="edit-scope" value={value} inline={false} onChange={(x) => onChange(x as Scope)}
        options={[{ value: 'one', label: t(`${PP}.scope.one`) }, { value: 'series', label: t(`${PP}.scope.series`) }]} />
      <p className="ui-field__hint">{t(value === 'one' ? `${PP}.scope.oneHint` : `${PP}.scope.seriesHint`)}</p>
    </div>
  );
}

// ------------------------------------------------------------------ task form

/**
 * Adds a task (optionally repeating, Q-8 a) or edits one. For an occurrence of a series the
 * student chooses "this time only" (the task becomes detached) or "the whole series".
 */
export function TaskForm({ open, onClose, data, task, courseId, examId }: {
  open: boolean; onClose: () => void; data: AcademicData; task?: Task; courseId?: string; examId?: string;
}) {
  const { t, settings } = useApp();
  const { act, writeReason, today } = useAcademic();
  const weekStart = useWeekStart();
  const v = useV();
  const formId = useId();
  const tz = settings.timeZone;
  const series = task?.seriesId ? data.series.find((s) => s.id === task.seriesId) : undefined;
  const courses = data.courses.filter((c) => !c.archivedAt || c.id === task?.courseId);
  const blank = (): TaskDraft => {
    const ex = examId ? data.exams.find((x) => x.id === examId) : undefined;
    return { title: '', description: '', courseId: ex?.courseId ?? courseId ?? '', examId: ex?.id ?? '', dueDate: '', dueTime: '', priority: 'medium', status: 'todo' };
  };
  const [draft, setDraft] = useState<TaskDraft>(blank);
  const [rule, setRule] = useState<RuleDraft>(noRule);
  const [scope, setScope] = useState<Scope>('one');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  // layout effect: the form is reset before it is shown, so a quick first click is never undone
  useLayoutEffect(() => {
    if (!open) return;
    setDraft(task ? taskDraftOf(task, tz) : blank());
    setRule(series ? ruleDraftOf(series) : noRule());
    setScope('one'); setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task]);
  const set = <K extends keyof TaskDraft>(k: K, val: TaskDraft[K]) => setDraft((d) => ({ ...d, [k]: val, ...(k === 'courseId' ? { examId: '' } : {}) }));
  const changeScope = (s: Scope) => {
    setScope(s);
    if (s === 'series' && series && task) {
      const tpl = series.template as Partial<TaskTemplate>;
      setDraft((d) => ({ ...d, dueDate: series.startsOn, dueTime: typeof tpl.time === 'string' ? tpl.time : d.dueTime }));
    } else if (task) setDraft(taskDraftOf(task, tz));
  };
  const seriesMode = !task || (series && scope === 'series');
  const recurring = seriesMode && rule.freq !== 'none';
  const exams = data.exams.filter((x) => x.courseId === draft.courseId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs: Record<string, string | undefined> = { ...validateTask(draft), ...(recurring ? validateRule(rule, draft.dueDate, weekStart) : {}) };
    if (recurring && !draft.dueDate) errs.dueDate = 'needDate';
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    const zone = series?.timeZone ?? zoneOf(tz);
    const tpl: TaskTemplate = { title: draft.title.trim(), description: draft.description, priority: draft.priority, courseId: draft.courseId || null, time: draft.dueTime };
    setBusy(true);
    let createdId = '';
    let msg = t(`${PT}.toast.saved`);
    const code = await act(async () => {
      if (recurring) {
        const r = ruleOf(rule, draft.dueDate);
        const from = task && series ? today : draft.dueDate;
        const dates = datesToSave(r, weekStart, from, series?.skipped ?? []);
        msg = t(task ? `${PT}.toast.savedSeries` : `${PT}.toast.createdSeries`);
        await saveSeries(seriesInput('task', r, zone, tpl, series?.id), from, taskOccurrences(tpl, dates, zone));
      } else if (task && series && scope === 'series') {
        // The rule was set to "does not repeat": the series ends; its untouched upcoming repeats go.
        msg = t(`${PT}.toast.savedSeries`);
        await deleteSeries(series.id, today);
      } else {
        const due = draftDue(draft, zoneOf(tz));
        const fields = { title: draft.title.trim(), description: draft.description, courseId: draft.courseId || null, examId: draft.examId || null, dueAt: due.dueAt, allDay: due.allDay, timeZone: zoneOf(tz), priority: draft.priority };
        if (task) await updateTask(task.id, { ...fields, status: draft.status, ...(task.seriesId ? { detached: true } : {}) });
        else { createdId = (await createTask(fields)).id; msg = t(`${PT}.toast.created`); }
      }
    }, msg);
    setBusy(false);
    if (!code) {
      onClose();
      if (createdId && !courseId && !examId) window.location.hash = appHref('tasks', createdId);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t(task ? `${PT}.form.editTitle` : `${PT}.form.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${PT}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="task-submit">{t(task ? `${PT}.form.save` : `${PT}.form.create`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="task-form">
        {Object.values(errors).some(Boolean) && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${PT}.form.fixErrors`)}</p>}
        {task && series && <ScopeChoice value={scope} onChange={changeScope} />}
        <TextField name="task-title" label={t(`${PT}.form.title`)} required maxLength={LIMITS.taskTitle} value={draft.title} error={v(errors.title)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
        <div className="pc-row">
          <Select name="task-course" label={t(`${PT}.form.course`)} value={draft.courseId} placeholder={t(`${PP}.noCourse`)}
            options={courses.map((c) => ({ value: c.id, label: c.name }))} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('courseId', ev.target.value)} />
          <Select name="task-priority" label={t(`${PT}.form.priority`)} value={draft.priority}
            options={PRIORITIES.map((p) => ({ value: p, label: t(`${PP}.priority.${p}`) }))} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('priority', ev.target.value as Priority)} />
        </div>
        {!seriesMode || rule.freq === 'none' ? (
          <Select name="task-exam" label={t(`${PT}.form.exam`)} hint={t(`${PT}.form.examHint`)} value={draft.examId} placeholder={t(`${PT}.form.examNone`)} error={v(errors.examId)}
            options={exams.map((x) => ({ value: x.id, label: `${t(`${PX}.kind.${x.kind}`)}${x.title ? ` · ${x.title}` : ''} · ${formatDay(dayKey(new Date(x.startsAt), tz), { lang: settings.language, numerals: settings.numerals, calendar: settings.calendar, timeZone: tz })}` }))}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('examId', ev.target.value)} />
        ) : null}
        <div className="pc-row">
          <TextField name="task-date" type="date" dir="ltr" label={t(`${PT}.form.dueDate`)} value={draft.dueDate} error={v(errors.dueDate)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('dueDate', ev.target.value)} />
          <TextField name="task-time" type="time" dir="ltr" step={60} label={t(`${PT}.form.dueTime`)} value={draft.dueTime} error={v(errors.dueTime)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('dueTime', ev.target.value)} />
        </div>
        <p className="ui-field__hint">{t(`${PT}.form.dueHint`)}</p>
        {task && !(series && scope === 'series') && (
          <Select name="task-status" label={t(`${PT}.form.status`)} value={draft.status}
            options={TASK_STATUSES.map((s) => ({ value: s, label: t(`${PP}.status.${s}`) }))} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('status', ev.target.value as TaskStatus)} />
        )}
        <TextArea name="task-description" label={t(`${PT}.form.description`)} rows={3} maxLength={LIMITS.taskDescription} value={draft.description} error={v(errors.description)}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('description', ev.target.value)} />
        {seriesMode && <RecurrenceFields value={rule} onChange={setRule} startsOn={draft.dueDate} errors={errors} kind="task" editing={Boolean(task)} />}
      </form>
    </Modal>
  );
}

/** Done / not done in one press (the status select is in the task page and form). */
export function TaskDoneButton({ task }: { task: Task }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const done = task.status === 'done';
  return (
    <IconButton icon="check" variant={done ? 'primary' : 'ghost'} aria-pressed={done} disabledReason={writeReason ?? (task.archivedAt ? t(`${PT}.detail.archivedNote`) : undefined)}
      label={t(done ? `${PT}.reopen` : `${PT}.markDone`, { title: task.title })} data-testid="task-done"
      onClick={() => { void act(() => updateTask(task.id, { status: done ? 'todo' : 'done' }), t(done ? `${PT}.toast.reopened` : `${PT}.toast.done`)); }} />
  );
}

/** One task in a list. */
export function TaskRow({ task, data, now, showCourse = true }: { task: Task; data: AcademicData; now: Date; showCourse?: boolean }) {
  const { t } = useApp();
  const due = useDueText();
  const examName = useExamName();
  const late = isOverdue(task, now);
  const c = task.courseId ? data.courses.find((k) => k.id === task.courseId) : undefined;
  const exam = task.examId ? data.exams.find((x) => x.id === task.examId) : undefined;
  return (
    <li className={`st-list__row pp-task ${task.status === 'done' ? 'is-done' : ''}`} data-task={task.id} data-priority={task.priority}>
      <TaskDoneButton task={task} />
      <div className="st-list__main">
        <a href={appHref('tasks', task.id)} className={`st-list__title ${task.status === 'done' ? 'is-done' : ''}`}>{task.title}</a> <WaitingMark id={task.id} />
        <p className="st-small st-muted">
          <span className={late ? 'st-due is-late' : 'st-due'}>{late && <><Icon name="alert" size={14} /> {t(`${PT}.late`)} · </>}{due(task)}</span>
          {showCourse && <> · {c ? <CourseDot c={c} /> : t(`${PP}.noCourse`)}</>}
          {exam && <> · {t(`${PT}.prepFor`, { exam: examName(exam, data) })}</>}
        </p>
      </div>
      <span className="pc-badges">
        {task.status === 'in_progress' && <TaskStatusBadge s={task.status} />}
        <PriorityBadge p={task.priority} />
        {task.seriesId && <Badge tone="neutral"><Icon name="calendar" size={12} /> {t(`${PP}.recurring`)}</Badge>}
        {task.archivedAt && <Badge tone="neutral">{t(`${PT}.archived`)}</Badge>}
      </span>
    </li>
  );
}

// ------------------------------------------------------------------ deleting a task or an event (Q-8 a)

/**
 * Deleting an ordinary task / event: one confirmation. Deleting an occurrence of a series: "this
 * time only" (its date is remembered) or "the whole series" (its untouched repeats from today on).
 */
export function DeleteItem({ open, onClose, kind, item, data, onDone, onSoftInstead, softLabel }: {
  open: boolean; onClose: () => void; kind: 'task' | 'event'; item: Task | CalEvent; data: AcademicData; onDone: () => void;
  onSoftInstead?: () => void; softLabel?: string;
}) {
  const { t, fmt } = useApp();
  const { act, writeReason, today } = useAcademic();
  const [scope, setScope] = useState<Scope>('one');
  const [ticked, setTicked] = useState(false);
  const [tickError, setTickError] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setScope('one'); setTicked(false); setTickError(false); } }, [open]);
  const series = item.seriesId ? data.series.find((s) => s.id === item.seriesId) : undefined;
  const P = kind === 'task' ? PT : PE;
  const goes = !series ? 0 : kind === 'task'
    ? data.tasks.filter((x) => x.seriesId === series.id && !taskKept(x, today)).length
    : data.events.filter((x) => x.seriesId === series.id && !eventKept(x, today)).length;
  const go = async () => {
    if (busy || writeReason) return;
    if (!ticked) { setTickError(true); return; }
    setBusy(true);
    const code = await act(async () => {
      if (series && scope === 'series') await deleteSeries(series.id, today);
      else if (series) await skipOccurrence(kind, item.id);
      else if (kind === 'task') await deleteTask(item.id);
      else await deleteEvent(item.id);
    }, t(series && scope === 'series' ? `${P}.toast.seriesDeleted` : `${P}.toast.deleted`));
    setBusy(false);
    if (!code) { onClose(); onDone(); }
  };
  return (
    <Modal open={open} onClose={onClose} title={t(`${P}.delete.title`, { title: item.title })}
      footer={<>
        <Button onClick={onClose}>{t('product.student.courses.delete.cancel')}</Button>
        {onSoftInstead && <Button onClick={() => { onClose(); onSoftInstead(); }} disabledReason={writeReason}>{softLabel}</Button>}
        <Button variant="danger" icon="trash" loading={busy} disabledReason={writeReason} onClick={() => { void go(); }} data-testid="confirm-delete">{t('product.student.courses.delete.action')}</Button>
      </>}>
      <div className="st-stack" data-testid="delete-dialog">
        <p>{t(`${P}.delete.desc`)}</p>
        {series && (
          <RadioGroup legend={t(`${PP}.scope.legend`)} name="delete-scope" value={scope} inline={false} onChange={(x) => setScope(x as Scope)}
            options={[{ value: 'one', label: `${t(`${PP}.scope.one`)} — ${t(`${P}.delete.oneDesc`)}` }, { value: 'series', label: t(`${P}.delete.series`, { n: formatNumber(goes, fmt) }) }]} />
        )}
        <Checkbox name="confirm-permanent" label={t('product.student.courses.delete.confirm')} checked={ticked}
          error={tickError && !ticked ? t('product.student.courses.delete.confirmRequired') : undefined}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setTicked(e.target.checked)} />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ exam form

export function ExamForm({ open, onClose, data, exam, courseId }: { open: boolean; onClose: () => void; data: AcademicData; exam?: Exam; courseId?: string }) {
  const { t, settings } = useApp();
  const { act, writeReason } = useAcademic();
  const v = useV();
  const formId = useId();
  const tz = settings.timeZone;
  const courses = data.courses.filter((c) => !c.archivedAt);
  const blank = (): ExamDraft => ({ courseId: courseId ?? (courses.length === 1 ? courses[0].id : ''), kind: 'midterm', title: '', date: '', time: '', duration: '', location: '', topics: '', prepPlan: '', readiness: '', notes: '' });
  const [draft, setDraft] = useState<ExamDraft>(blank);
  const [errors, setErrors] = useState<ReturnType<typeof validateExam>>({});
  const [busy, setBusy] = useState(false);
  // layout effect: the form is reset before it is shown, so a quick first click is never undone
  useLayoutEffect(() => {
    if (!open) return;
    setDraft(exam ? {
      courseId: exam.courseId, kind: exam.kind, title: exam.title, date: dayKey(new Date(exam.startsAt), tz), time: formatHm(exam.startsAt, tz),
      duration: exam.durationMinutes === null ? '' : String(exam.durationMinutes), location: exam.location, topics: exam.topics, prepPlan: exam.prepPlan,
      readiness: exam.readiness === null ? '' : String(exam.readiness), notes: exam.notes,
    } : blank());
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, exam]);
  const set = <K extends keyof ExamDraft>(k: K, val: ExamDraft[K]) => setDraft((d) => ({ ...d, [k]: val }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs = validateExam(draft);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const fields = {
      kind: draft.kind, title: draft.title.trim(), startsAt: wallInstant(draft.date, draft.time, tz).toISOString(), durationMinutes: draft.duration.trim() ? Number(draft.duration) : null,
      location: draft.location.trim(), topics: draft.topics, prepPlan: draft.prepPlan, readiness: draft.readiness === '' ? null : Number(draft.readiness), notes: draft.notes,
    };
    setBusy(true);
    let createdId = '';
    const code = await act(async () => {
      if (exam) await updateExam(exam.id, fields);
      else createdId = (await createExam({ ...fields, courseId: draft.courseId })).id;
    }, t(exam ? `${PX}.toast.saved` : `${PX}.toast.created`));
    setBusy(false);
    if (!code) {
      onClose();
      if (createdId) window.location.hash = appHref('exams', createdId);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={t(exam ? `${PX}.form.editTitle` : `${PX}.form.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${PX}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="exam-submit">{t(exam ? `${PX}.form.save` : `${PX}.form.create`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="exam-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${PX}.form.fixErrors`)}</p>}
        {exam ? (
          <p className="st-small"><strong>{t(`${PX}.form.course`)}:</strong> {data.courses.find((c) => c.id === exam.courseId)?.name} <span className="st-muted">· {t(`${PX}.form.courseFixed`)}</span></p>
        ) : (
          <Select name="exam-course" label={t(`${PX}.form.course`)} required value={draft.courseId} error={v(errors.courseId)} placeholder={t(`${PX}.form.pickCourse`)}
            options={courses.map((c) => ({ value: c.id, label: c.name }))} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('courseId', ev.target.value)} />
        )}
        <div className="pc-row">
          <Select name="exam-kind" label={t(`${PX}.form.kind`)} value={draft.kind}
            options={EXAM_KINDS.map((k) => ({ value: k, label: t(`${PX}.kind.${k}`) }))} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('kind', ev.target.value as ExamKind)} />
          <TextField name="exam-title" label={t(`${PX}.form.title`)} hint={t(`${PX}.form.titleHint`)} maxLength={LIMITS.examTitle} value={draft.title} error={v(errors.title)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
        </div>
        <div className="pc-row">
          <TextField name="exam-date" type="date" dir="ltr" label={t(`${PX}.form.date`)} required value={draft.date} error={v(errors.date)} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('date', ev.target.value)} />
          <TextField name="exam-time" type="time" dir="ltr" step={60} label={t(`${PX}.form.time`)} required value={draft.time} error={v(errors.time)} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('time', ev.target.value)} />
          <TextField name="exam-duration" inputMode="numeric" dir="ltr" label={t(`${PX}.form.duration`)} value={draft.duration} error={v(errors.duration)} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('duration', ev.target.value)} />
        </div>
        <div className="pc-row">
          <TextField name="exam-location" label={t(`${PX}.form.location`)} maxLength={LIMITS.examLocation} value={draft.location} error={v(errors.location)} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('location', ev.target.value)} />
          <Select name="exam-readiness" label={t(`${PX}.form.readiness`)} hint={t(`${PX}.readiness.hint`)} value={draft.readiness}
            options={[{ value: '', label: t(`${PX}.form.readinessNone`) }, ...Array.from({ length: 11 }, (_, i) => ({ value: String(i * 10), label: new Intl.NumberFormat(localeTag(settings.language, settings.numerals), { style: 'percent' }).format(i / 10) }))]}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('readiness', ev.target.value)} />
        </div>
        <TextArea name="exam-topics" label={t(`${PX}.form.topics`)} rows={2} maxLength={LIMITS.examTopics} value={draft.topics} error={v(errors.topics)} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('topics', ev.target.value)} />
        <TextArea name="exam-prep" label={t(`${PX}.form.prepPlan`)} rows={3} maxLength={LIMITS.examPrep} value={draft.prepPlan} error={v(errors.prepPlan)} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('prepPlan', ev.target.value)} />
        <TextArea name="exam-notes" label={t(`${PX}.form.notes`)} rows={2} maxLength={LIMITS.examNotes} value={draft.notes} error={v(errors.notes)} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('notes', ev.target.value)} />
      </form>
    </Modal>
  );
}

const formatHm = (iso: string, tz: string): string => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  return `${p.find((x) => x.type === 'hour')?.value ?? '00'}:${p.find((x) => x.type === 'minute')?.value ?? '00'}`;
};

/** Readiness: the student's own estimate, saved as soon as it changes. */
export function ReadinessSelect({ exam }: { exam: Exam }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  return (
    <Select name={`readiness-${exam.id}`} label={t(`${PX}.readiness.label`)} hint={t(`${PX}.readiness.hint`)} value={exam.readiness === null ? '' : String(exam.readiness)}
      disabled={Boolean(writeReason)} disabledReason={writeReason} data-testid="exam-readiness"
      options={[{ value: '', label: t(`${PX}.readiness.none`) }, ...Array.from({ length: 11 }, (_, i) => ({ value: String(i * 10), label: new Intl.NumberFormat(localeTag(fmt.lang, fmt.numerals), { style: 'percent' }).format(i / 10) }))]}
      onChange={(e: ChangeEvent<HTMLSelectElement>) => { if (!writeReason) void act(() => updateExam(exam.id, { readiness: e.target.value === '' ? null : Number(e.target.value) }), t(`${PX}.readiness.saved`)); }} />
  );
}

export const examDurationText = (x: Exam, t: (k: string) => string, fmt: FormatOptions): string =>
  x.durationMinutes === null ? t(`${PX}.detail.durationNone`) : minutesText(x.durationMinutes, fmt);

// ------------------------------------------------------------------ event form

export function EventForm({ open, onClose, data, event, initialDate }: { open: boolean; onClose: () => void; data: AcademicData; event?: CalEvent; initialDate?: string }) {
  const { t, settings } = useApp();
  const { act, writeReason, today } = useAcademic();
  const weekStart = useWeekStart();
  const v = useV();
  const formId = useId();
  const tz = settings.timeZone;
  const series = event?.seriesId ? data.series.find((s) => s.id === event.seriesId) : undefined;
  const blank = (): EventDraft => ({ kind: 'personal', title: '', location: '', notes: '', allDay: false, startDate: initialDate ?? today, startTime: '', endDate: '', endTime: '' });
  const [draft, setDraft] = useState<EventDraft>(blank);
  const [rule, setRule] = useState<RuleDraft>(noRule);
  const [scope, setScope] = useState<Scope>('one');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  // layout effect: the form is reset before it is shown, so a quick first click is never undone
  useLayoutEffect(() => {
    if (!open) return;
    setDraft(event ? eventDraftOf(event, tz) : blank());
    setRule(series ? ruleDraftOf(series) : noRule());
    setScope('one'); setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, event]);
  const set = <K extends keyof EventDraft>(k: K, val: EventDraft[K]) => setDraft((d) => ({ ...d, [k]: val }));
  const changeScope = (s: Scope) => {
    setScope(s);
    if (s === 'series' && series && event) {
      const tpl = series.template as Partial<EventTemplate>;
      setDraft((d) => ({ ...d, startDate: series.startsOn, endDate: '', startTime: typeof tpl.startTime === 'string' ? tpl.startTime : d.startTime, endTime: typeof tpl.endTime === 'string' ? tpl.endTime : d.endTime }));
    } else if (event) setDraft(eventDraftOf(event, tz));
  };
  const seriesMode = !event || (series && scope === 'series');
  const recurring = Boolean(seriesMode && rule.freq !== 'none');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs: Record<string, string | undefined> = { ...validateEvent(draft, recurring), ...(recurring ? validateRule(rule, draft.startDate, weekStart) : {}) };
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    const zone = series?.timeZone ?? zoneOf(tz);
    const tpl: EventTemplate = { title: draft.title.trim(), kind: draft.kind, location: draft.location.trim(), notes: draft.notes, allDay: draft.allDay, startTime: draft.startTime, endTime: draft.endTime };
    setBusy(true);
    let msg = t(`${PE}.toast.saved`);
    const code = await act(async () => {
      if (recurring) {
        const r = ruleOf(rule, draft.startDate);
        const from = event && series ? today : draft.startDate;
        msg = t(event ? `${PE}.toast.savedSeries` : `${PE}.toast.createdSeries`);
        await saveSeries(seriesInput('event', r, zone, tpl, series?.id), from, eventOccurrences(tpl, datesToSave(r, weekStart, from, series?.skipped ?? []), zone));
      } else if (event && series && scope === 'series') {
        msg = t(`${PE}.toast.savedSeries`);
        await deleteSeries(series.id, today);
      } else {
        const range = eventRange(draft, zoneOf(tz));
        const fields = { kind: draft.kind, title: draft.title.trim(), location: draft.location.trim(), notes: draft.notes, allDay: draft.allDay, timeZone: zoneOf(tz), ...range };
        if (event) await updateEvent(event.id, { ...fields, ...(event.seriesId ? { detached: true } : {}) });
        else { await createEvent(fields); msg = t(`${PE}.toast.created`); }
      }
    }, msg);
    setBusy(false);
    if (!code) onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title={t(event ? `${PE}.form.editTitle` : `${PE}.form.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${PE}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="event-submit">{t(event ? `${PE}.form.save` : `${PE}.form.create`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="event-form">
        {Object.values(errors).some(Boolean) && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${PE}.form.fixErrors`)}</p>}
        {event && series && <ScopeChoice value={scope} onChange={changeScope} />}
        <RadioGroup legend={t(`${PE}.form.kind`)} name="event-kind" value={draft.kind} onChange={(x) => set('kind', x as EventKind)}
          options={EVENT_KINDS.map((k) => ({ value: k, label: t(`${PE}.kind.${k}`) }))} />
        {draft.kind === 'milestone' && <p className="ui-field__hint">{t(`${PE}.form.milestoneHint`)}</p>}
        <TextField name="event-title" label={t(`${PE}.form.title`)} required maxLength={LIMITS.eventTitle} value={draft.title} error={v(errors.title)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
        <Checkbox name="event-all-day" label={t(`${PE}.form.allDay`)} checked={draft.allDay} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('allDay', ev.target.checked)} />
        <div className="pc-row">
          <TextField name="event-start-date" type="date" dir="ltr" label={t(`${PE}.form.startDate`)} required value={draft.startDate} error={v(errors.startDate)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('startDate', ev.target.value)} />
          {!draft.allDay && <TextField name="event-start-time" type="time" dir="ltr" step={60} label={t(`${PE}.form.startTime`)} required value={draft.startTime} error={v(errors.startTime)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('startTime', ev.target.value)} />}
        </div>
        <div className="pc-row">
          {!recurring && <TextField name="event-end-date" type="date" dir="ltr" label={t(`${PE}.form.endDate`)} hint={t(`${PE}.form.endDateHint`)} value={draft.endDate} error={v(errors.endDate)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('endDate', ev.target.value)} />}
          {!draft.allDay && <TextField name="event-end-time" type="time" dir="ltr" step={60} label={t(`${PE}.form.endTime`)} required value={draft.endTime} error={v(errors.endTime)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('endTime', ev.target.value)} />}
        </div>
        <TextField name="event-location" label={t(`${PE}.form.location`)} maxLength={LIMITS.eventLocation} value={draft.location} error={v(errors.location)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('location', ev.target.value)} />
        <TextArea name="event-notes" label={t(`${PE}.form.notes`)} rows={2} maxLength={LIMITS.eventNotes} value={draft.notes} error={v(errors.notes)}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('notes', ev.target.value)} />
        {seriesMode && <RecurrenceFields value={rule} onChange={setRule} startsOn={draft.startDate} errors={errors} kind="event" editing={Boolean(event)} />}
      </form>
    </Modal>
  );
}
