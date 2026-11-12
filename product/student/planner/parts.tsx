import { useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, IconButton, Modal, Select, TextArea, TextField } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { noonOf } from '../../../src/lib/tz';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import {
  GOAL_KINDS, LIMITS, createGoal, createItem, createPlan, updateGoal, updateItem,
  type AcademicData, type Goal, type GoalKind, type PlanItem, type Semester,
} from '../courses/api';
import { useExamName } from '../planning/parts';
import { lectureNumbers } from '../schedule/model';
import { useLectureName } from '../schedule/parts';
import { LinkFields, durationText } from '../focus/parts';
import {
  blankGoal, blankItem, goalDraftOf, goalInputOf, itemDraftOf, itemInputOf, nextPosition, planFor, validateGoal, validateItem, weekDays,
  type Errors, type GoalDraft, type ItemDraft,
} from './model';
import type { Range } from '../focus/model';
import './planner.css';

export const P = 'product.student.planner';

export function usePV() {
  const { t } = useApp();
  return (k: string | undefined) => (k ? t(`${P}.v.${k}`) : undefined);
}

/** Minutes as "1 h 30 min" (the focus section's wording). */
export function useMinutes() {
  const { t, fmt } = useApp();
  return (minutes: number) => durationText(minutes * 60, t, fmt);
}

/** What a plan item is about: its title, else its lecture / task / exam, else its course. */
export function useItemLabel(data: AcademicData) {
  const { t } = useApp();
  const lectureName = useLectureName();
  const examName = useExamName();
  const numbers = lectureNumbers(data.lectures);
  const link = (i: Pick<PlanItem, 'lectureId' | 'taskId' | 'examId'>): string | null => {
    if (i.lectureId) { const l = data.lectures.find((x) => x.id === i.lectureId); return l ? `${t(`${P}.kind.lecture`)}: ${lectureName(l, numbers.get(l.id))}` : null; }
    if (i.taskId) { const x = data.tasks.find((k) => k.id === i.taskId); return x ? `${t(`${P}.kind.task`)}: ${x.title}` : null; }
    if (i.examId) { const x = data.exams.find((k) => k.id === i.examId); return x ? `${t(`${P}.kind.exam`)}: ${examName(x, data)}` : null; }
    return null;
  };
  return {
    link,
    title: (i: PlanItem): string => i.title || link(i) || data.courses.find((c) => c.id === i.courseId)?.name || t(`${P}.item.noLabel`),
  };
}

export function ItemStatusBadge({ i }: { i: Pick<PlanItem, 'status'> }) {
  const { t } = useApp();
  if (i.status === 'done') return <Badge tone="success">{t(`${P}.item.status.done`)}</Badge>;
  if (i.status === 'carried') return <Badge tone="neutral">{t(`${P}.item.status.carried`)}</Badge>;
  return null;
}

// ------------------------------------------------------------------ plan item form

/**
 * Adds an item to a day of the shown week (the week's plan is created with the first item), or
 * edits one. A linked lecture / task / exam brings its course (the database does the same).
 */
export function ItemForm({ open, onClose, data, week, day, item }: { open: boolean; onClose: () => void; data: AcademicData; week: Range; day?: string; item?: PlanItem }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const v = usePV();
  const formId = useId();
  const [draft, setDraft] = useState<ItemDraft>(() => blankItem(day ?? week.from));
  const [errors, setErrors] = useState<Errors<'day' | 'minutes' | 'title' | 'linkId'>>({});
  const [busy, setBusy] = useState(false);
  // before paint: nothing typed right after the form appears is overwritten
  useLayoutEffect(() => {
    if (!open) return;
    setDraft(item ? itemDraftOf(item) : blankItem(day ?? week.from));
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item, day, week.from]);
  const set = <K extends keyof ItemDraft>(k: K, val: ItemDraft[K]) => setDraft((d) => ({ ...d, [k]: val }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs = validateItem(draft, week);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const input = itemInputOf(draft);
    const code = await act(async () => {
      if (item) {
        await updateItem(item.id, { ...input, position: item.day === draft.day ? item.position : nextPosition(data.items, draft.day) });
        return;
      }
      const plan = planFor(data.plans, draft.day) ?? await createPlan(week.from);
      await createItem(plan.id, { ...input, position: nextPosition(data.items, draft.day) });
    }, t(item ? `${P}.toast.itemSaved` : `${P}.toast.itemAdded`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(item ? `${P}.item.editTitle` : `${P}.item.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${P}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="item-submit">{t(item ? `${P}.form.save` : `${P}.item.add`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="item-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${P}.form.fixErrors`)}</p>}
        <div className="pc-row">
          <Select name="item-day" label={t(`${P}.item.day`)} value={draft.day} error={v(errors.day)}
            options={weekDays(week.from).map((k) => ({ value: k, label: formatDate(noonOf(k, fmt.timeZone), fmt) }))}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('day', ev.target.value)} />
          <TextField name="item-minutes" inputMode="numeric" dir="ltr" label={t(`${P}.item.minutes`)} hint={t(`${P}.item.minutesHint`)} required value={draft.minutes} error={v(errors.minutes)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('minutes', ev.target.value)} />
        </div>
        <LinkFields data={data} prefix="item" value={draft} error={v(errors.linkId)} keepId={item?.lectureId ?? item?.taskId ?? item?.examId}
          onChange={(l) => setDraft((d) => ({ ...d, ...l }))} />
        <TextField name="item-title" label={t(`${P}.item.title`)} hint={t(`${P}.item.titleHint`)} maxLength={LIMITS.itemTitle} value={draft.title} error={v(errors.title)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
      </form>
    </Modal>
  );
}

/** Done / not done in one press. */
export function ItemDoneButton({ i, label }: { i: PlanItem; label: string }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const done = i.status === 'done';
  if (i.status === 'carried') return <span className="pl-done-gap" aria-hidden="true" />;
  return (
    <IconButton icon="check" size="sm" variant={done ? 'primary' : 'secondary'} className={`pl-done ${done ? 'is-done' : ''}`} aria-pressed={done} disabledReason={writeReason}
      label={t(done ? `${P}.item.undo` : `${P}.item.markDone`, { title: label })} data-testid="item-done"
      onClick={() => { void act(() => updateItem(i.id, { status: done ? 'planned' : 'done' }), t(done ? `${P}.toast.itemUndone` : `${P}.toast.itemDone`)); }} />
  );
}

/** "Start a focus session" from a plan item (Phase 4A timer; the session remembers the item). */
export function StartFromItem({ i }: { i: PlanItem }) {
  const { t } = useApp();
  return (
    <a className="ui-btn ui-btn--ghost ui-btn--sm ui-btn-link" href={appHref('focus', 'start', 'plan', i.id)} data-testid="item-start">
      <Icon name="play" size={14} /><span className="ui-btn__label">{t(`${P}.item.start`)}</span>
    </a>
  );
}

// ------------------------------------------------------------------ goal form (Q-16 a)

/** Adds a goal to a semester, or edits one (its kind never changes). */
export function GoalForm({ open, onClose, data, semester, goal }: { open: boolean; onClose: () => void; data: AcademicData; semester: Semester; goal?: Goal }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const v = usePV();
  const formId = useId();
  const [draft, setDraft] = useState<GoalDraft>(blankGoal);
  const [errors, setErrors] = useState<Errors<'target' | 'title' | 'notes'>>({});
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    setDraft(goal ? goalDraftOf(goal) : blankGoal());
    setErrors({});
  }, [open, goal]);
  const set = <K extends keyof GoalDraft>(k: K, val: GoalDraft[K]) => setDraft((d) => ({ ...d, [k]: val }));
  const courses = data.courses.filter((c) => c.semesterId === semester.id && (!c.archivedAt || c.id === draft.courseId));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs = validateGoal(draft);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const input = goalInputOf(draft, semester.id);
    const code = await act(async () => {
      if (goal) await updateGoal(goal.id, { courseId: input.courseId, title: input.title, target: input.target, notes: input.notes });
      else await createGoal(input);
    }, t(goal ? `${P}.toast.goalSaved` : `${P}.toast.goalAdded`));
    setBusy(false);
    if (!code) onClose();
  };
  const measured = draft.kind !== 'custom';
  return (
    <Modal open={open} onClose={onClose} title={t(goal ? `${P}.goal.editTitle` : `${P}.goal.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${P}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="goal-submit">{t(goal ? `${P}.form.save` : `${P}.goal.add`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="goal-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${P}.form.fixErrors`)}</p>}
        <p className="st-small st-muted">{t(`${P}.goal.semesterLine`, { name: semester.name })}</p>
        {goal
          ? <p className="st-small"><strong>{t(`${P}.goal.kindLabel`)}:</strong> {t(`${P}.goal.kind.${draft.kind}`)} <span className="st-muted">· {t(`${P}.goal.kindFixed`)}</span></p>
          : <Select name="goal-kind" label={t(`${P}.goal.kindLabel`)} value={draft.kind}
              options={GOAL_KINDS.map((k) => ({ value: k, label: t(`${P}.goal.kind.${k}`) }))}
              onChange={(ev: ChangeEvent<HTMLSelectElement>) => setDraft((d) => ({ ...d, kind: ev.target.value as GoalKind, target: '' }))} />}
        <p className="st-small st-muted" data-testid="goal-kind-hint">{t(`${P}.goal.hint.${draft.kind}`)}</p>
        <div className="pc-row">
          <Select name="goal-course" label={t(`${P}.goal.course`)} value={draft.courseId} placeholder={t(`${P}.goal.allCourses`)}
            options={courses.map((c) => ({ value: c.id, label: c.name }))}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('courseId', ev.target.value)} />
          {measured && (
            <TextField name="goal-target" inputMode="numeric" dir="ltr" required label={t(`${P}.goal.target.${draft.kind}`)} value={draft.target} error={v(errors.target)}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('target', ev.target.value)} />
          )}
        </div>
        <TextField name="goal-title" label={t(measured ? `${P}.goal.titleOptional` : `${P}.goal.title`)} required={!measured} maxLength={LIMITS.goalTitle} value={draft.title} error={v(errors.title)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
        <TextArea name="goal-notes" label={t(`${P}.goal.notes`)} rows={2} maxLength={LIMITS.goalNotes} value={draft.notes} error={v(errors.notes)}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('notes', ev.target.value)} />
      </form>
    </Modal>
  );
}

/** "3 of 20" / "1 h 30 min of 120 h" for a goal's progress. */
export function useGoalValue() {
  const { t, fmt } = useApp();
  const n = (x: number) => formatNumber(x, fmt);
  return (g: Pick<Goal, 'kind' | 'target'>, current: number): string => {
    if (g.kind === 'custom') return '';
    if (g.kind === 'study_hours') return t(`${P}.goal.valueHours`, { done: durationText(current, t, fmt), target: n(g.target ?? 0) });
    return t(`${P}.goal.valueCount`, { done: n(current), target: n(g.target ?? 0) });
  };
}

/** A confirmation for a tool that writes several rows at once (Q-17 a: only when the student asks). */
export function ConfirmAction({ open, onClose, title, description, action, icon, onConfirm }: {
  open: boolean; onClose: () => void; title: string; description: string; action: string; icon: 'layers' | 'arrowNext'; onConfirm: () => Promise<boolean>;
}) {
  const { t } = useApp();
  const { writeReason } = useAcademic();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (busy || writeReason) return;
    setBusy(true);
    const ok = await onConfirm();
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={title}
      footer={<>
        <Button onClick={onClose}>{t(`${P}.form.cancel`)}</Button>
        <Button variant="primary" icon={icon} loading={busy} disabledReason={writeReason} onClick={() => { void go(); }} data-testid="confirm-action">{action}</Button>
      </>}>
      <p data-testid="action-dialog">{description}</p>
    </Modal>
  );
}
