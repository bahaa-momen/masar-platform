import { useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, IconButton, Modal, Select, TextArea, TextField } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber } from '../../../src/lib/format';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { ConfirmDelete } from '../courses/parts';
import {
  LIMITS, RESULT_MODES, ROUNDINGS, createComponent, createSystem, deleteComponent, saveResult, saveTarget, updateComponent, updateSystem,
  type AcademicData, type Course, type CourseResult, type GradeComponent, type GradingSystem, type GradingSystemInput, type ResultMode,
} from '../courses/api';
import { HowComputed } from '../schedule/parts';
import {
  blankComponent, boundaryFor, componentDraftOf, componentInputOf, componentsOf, courseCalc, courseOutcome, cumulativeTargetParts, finalNeed, parseNum, percentForLetter,
  resultOf, scaleMax, semesterLines, semesterTargetParts, sortedBoundaries, systemDraftOf, systemFor, systemInputOf, targetNeed, validTarget, validateComponent, validateSystem, validPercent,
  type ComponentDraft, type Errors, type Outcome, type SystemDraft, type TargetNeed,
} from './model';
import './grades.css';

export const G = 'product.student.grades';

export function useGV() {
  const { t } = useApp();
  return (k: string | undefined) => (k ? t(`${G}.v.${k}`) : undefined);
}

/** A number in the student's numerals with up to `digits` decimals (2 for averages, 2 for percentages). */
export function useNum() {
  const { fmt } = useApp();
  return (v: number, digits = 2) => {
    const r = Math.round(v * 10 ** digits) / 10 ** digits;
    let d = 0;
    while (d < digits && Math.abs(Math.round(r * 10 ** d) - r * 10 ** d) > 1e-9) d++;
    return formatNumber(r, fmt, d);
  };
}

/** "3.42 / 4" or "84.5 %" — a value in the system's scale. */
export function useScaleText() {
  const { t } = useApp();
  const n = useNum();
  return (v: number | null, sys: GradingSystem | null): string => {
    if (v === null || !sys) return '—';
    return sys.kind === 'percent' ? t(`${G}.percentValue`, { v: n(v) }) : t(`${G}.pointsValue`, { v: n(v), max: n(sys.maxPoints ?? 0) });
  };
}

/** The badge saying where a course's number comes from (official / estimate / not counted / missing). */
export function OutcomeBadge({ o }: { o: Outcome }) {
  const { t } = useApp();
  if (o.kind === 'official') return <Badge tone="success">{t(`${G}.kind.official`)}</Badge>;
  if (o.kind === 'estimate') return <Badge tone="gold">{t(`${G}.kind.estimate`)}</Badge>;
  if (o.kind === 'notCounted') return <Badge tone="neutral">{t(`${G}.notCounted.${o.reason}`)}</Badge>;
  if (o.kind === 'missing') return <Badge tone="warning">{t(`${G}.missing.${o.reason}`)}</Badge>;
  return null;
}

// ------------------------------------------------------------------ grading system form (Q-21, Q-22, Q-25, Q-26)

export function SystemForm({ open, onClose, start, system }: { open: boolean; onClose: () => void; start?: GradingSystemInput; system?: GradingSystem }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const v = useGV();
  const formId = useId();
  const [d, setD] = useState<SystemDraft>(() => systemDraftOf(system ?? start ?? { name: '', kind: 'percent', maxPoints: null, boundaries: [], rounding: 'none', retake: null, isDefault: false, priorHours: null, priorValue: null }));
  const [errors, setErrors] = useState<Errors<'name' | 'maxPoints' | 'boundaries' | 'prior'>>({});
  const [rows, setRows] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const base = system ?? start;
    if (base) setD(systemDraftOf(base));
    setErrors({}); setRows({});
  }, [open, system, start]);
  const set = <K extends keyof SystemDraft>(k: K, val: SystemDraft[K]) => setD((x) => ({ ...x, [k]: val }));
  const setRow = (i: number, k: 'letter' | 'min' | 'points', val: string) => setD((x) => ({ ...x, boundaries: x.boundaries.map((b, j) => (j === i ? { ...b, [k]: val } : b)) }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const r = validateSystem(d);
    setErrors(r.errors); setRows(r.rows);
    if (Object.keys(r.errors).length) return;
    setBusy(true);
    const input = systemInputOf(d);
    const code = await act(async () => {
      if (system) { const { kind: _k, ...rest } = input; void _k; await updateSystem(system.id, rest); } else await createSystem(input);
    }, t(system ? `${G}.toast.systemSaved` : `${G}.toast.systemAdded`));
    setBusy(false);
    if (!code) onClose();
  };
  const points = d.kind === 'points';
  return (
    <Modal open={open} onClose={onClose} title={t(system ? `${G}.system.editTitle` : `${G}.system.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${G}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="system-submit">{t(system ? `${G}.form.save` : `${G}.system.add`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="system-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${G}.form.fixErrors`)}</p>}
        <p className="st-small st-muted">{t(`${G}.system.templateNote`)}</p>
        <TextField name="system-name" required label={t(`${G}.system.name`)} maxLength={LIMITS.systemName} value={d.name} error={v(errors.name)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('name', ev.target.value)} />
        <p className="st-small"><strong>{t(`${G}.system.kindLabel`)}:</strong> {t(`${G}.system.kind.${d.kind}`)}{system && <span className="st-muted"> · {t(`${G}.system.kindFixed`)}</span>}</p>
        {points && (
          <TextField name="system-max" inputMode="decimal" dir="ltr" required label={t(`${G}.system.maxPoints`)} value={d.maxPoints} error={v(errors.maxPoints)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('maxPoints', ev.target.value)} />
        )}
        <fieldset className="gr-bounds" data-testid="system-boundaries">
          <legend className="ui-field__label">{t(points ? `${G}.system.boundaries` : `${G}.system.lettersOptional`)}</legend>
          <p className="st-small st-muted">{t(points ? `${G}.system.boundariesHint` : `${G}.system.lettersHint`)}</p>
          {d.boundaries.map((b, i) => (
            <div key={i} className="gr-bound" data-row={i}>
              <TextField name={`b-letter-${i}`} label={t(`${G}.system.letter`)} maxLength={LIMITS.letter} dir="ltr" value={b.letter} error={rows[i] === 'letter' || rows[i] === 'letterTwice' ? v(rows[i]) : undefined}
                onChange={(ev: ChangeEvent<HTMLInputElement>) => setRow(i, 'letter', ev.target.value)} />
              <TextField name={`b-min-${i}`} label={t(`${G}.system.min`)} inputMode="decimal" dir="ltr" value={b.min} error={rows[i] === 'min' || rows[i] === 'minTwice' ? v(rows[i]) : undefined}
                onChange={(ev: ChangeEvent<HTMLInputElement>) => setRow(i, 'min', ev.target.value)} />
              {points && (
                <TextField name={`b-points-${i}`} label={t(`${G}.system.points`)} inputMode="decimal" dir="ltr" value={b.points} error={rows[i] === 'points' ? v('points') : undefined}
                  onChange={(ev: ChangeEvent<HTMLInputElement>) => setRow(i, 'points', ev.target.value)} />
              )}
              <IconButton icon="trash" label={t(`${G}.system.removeRow`, { n: String(i + 1) })} onClick={() => setD((x) => ({ ...x, boundaries: x.boundaries.filter((_, j) => j !== i) }))} />
            </div>
          ))}
          {errors.boundaries && errors.boundaries !== 'rows' && <p className="ui-field__error" role="alert">{v(errors.boundaries)}</p>}
          <div><Button size="sm" icon="plus" disabledReason={d.boundaries.length >= LIMITS.boundaries ? t(`${G}.v.tooMany`) : undefined}
            onClick={() => setD((x) => ({ ...x, boundaries: [...x.boundaries, { letter: '', min: '', points: '' }] }))} data-testid="add-boundary">{t(`${G}.system.addRow`)}</Button></div>
        </fieldset>
        <Select name="system-rounding" label={t(`${G}.system.rounding`)} value={d.rounding} hint={t(`${G}.system.roundingHint`)}
          options={ROUNDINGS.map((r) => ({ value: r, label: t(`${G}.system.round.${r}`) }))}
          onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('rounding', ev.target.value as SystemDraft['rounding'])} />
        <Select name="system-retake" label={t(`${G}.system.retake`)} value={d.retake} placeholder={t(`${G}.system.retakeNone`)} hint={t(`${G}.system.retakeHint`)}
          options={[{ value: 'replace', label: t(`${G}.system.retakeReplace`) }, { value: 'all', label: t(`${G}.system.retakeAll`) }]}
          onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('retake', ev.target.value as SystemDraft['retake'])} />
        <Checkbox name="system-default" label={t(`${G}.system.isDefault`)} checked={d.isDefault} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('isDefault', ev.target.checked)} />
        <fieldset className="st-stack">
          <legend className="ui-field__label">{t(`${G}.system.prior`)}</legend>
          <p className="st-small st-muted">{t(`${G}.system.priorHint`)}</p>
          <div className="pc-row">
            <TextField name="system-prior-hours" inputMode="decimal" dir="ltr" label={t(`${G}.system.priorHours`)} value={d.priorHours} error={errors.prior === 'priorHours' || errors.prior === 'priorBoth' ? v(errors.prior) : undefined}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('priorHours', ev.target.value)} />
            <TextField name="system-prior-value" inputMode="decimal" dir="ltr" label={t(`${G}.system.priorValue`)} value={d.priorValue} error={errors.prior === 'priorValue' ? v(errors.prior) : undefined}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('priorValue', ev.target.value)} />
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

/** A system's scale in a sentence ("Points out of 4, 5 letters" / "Percent out of 100"). */
export function useSystemLine() {
  const { t } = useApp();
  const n = useNum();
  return (s: GradingSystem) => (s.kind === 'percent' ? t(`${G}.system.linePercent`) : t(`${G}.system.linePoints`, { max: n(s.maxPoints ?? 0), n: n(s.boundaries.length, 0) }));
}

// ------------------------------------------------------------------ target form (Q-27 a)

export function TargetLine({ need, sys }: { need: TargetNeed | null; sys: GradingSystem }) {
  const { t } = useApp();
  const scale = useScaleText();
  const n = useNum();
  if (!need) return <p className="st-small st-muted">{t(`${G}.target.needRetake`)}</p>;
  let text: string;
  if (need.status === 'noRemaining') text = t(need.reached ? `${G}.target.reached` : `${G}.target.notReached`, { v: scale(need.current, sys) });
  else if (need.status === 'possible') text = t(`${G}.target.possible`, { v: scale(need.needed, sys), h: n(need.remainingCredits) });
  else text = t(`${G}.target.${need.status}`, { h: n(need.remainingCredits) });
  return <p className="st-small" data-testid="target-need" data-state={need.status === 'noRemaining' ? (need.reached ? 'reached' : 'notReached') : need.status}>{text}</p>;
}


/** Phase 5A (Q-27 a): the GPA targets on the planner's goals tab (replaces the 4B "locked" notice). */
export function GpaGoals({ data, semesterId }: { data: AcademicData; semesterId: string }) {
  const { t } = useApp();
  const scale = useScaleText();
  const sem = data.semesters.find((s) => s.id === semesterId);
  const sys = systemFor(sem, data.systems);
  const def = data.systems.find((s) => s.isDefault) ?? null;
  const semTarget = data.targets.find((x) => x.semesterId === semesterId);
  const cuTarget = data.targets.find((x) => x.semesterId === null);
  const lines = semesterLines(data, semesterId, sys);
  const parts = semesterTargetParts(lines);
  const cuParts = cumulativeTargetParts(data);
  return (
    <Card title={t(`${G}.target.title`)} headingLevel={2} actions={<a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('grades')}><span className="ui-btn__label">{t(`${G}.target.manage`)}</span></a>}>
      <div className="st-stack" data-testid="planner-gpa-goals">
        {!sys ? <p className="st-small">{t(`${G}.course.noSystem`)} <a href={appHref('grades', 'systems')}>{t(`${G}.course.addSystem`)}</a></p> : <>
          <p><strong>{t(`${G}.target.semester`)}:</strong> {semTarget ? scale(semTarget.target, sys) : <span className="st-muted">{t(`${G}.target.none`)}</span>}</p>
          {semTarget && <TargetLine need={targetNeed(semTarget.target, parts.known, parts.remaining, scaleMax(sys))} sys={sys} />}
        </>}
        {def && <>
          <p><strong>{t(`${G}.target.cumulative`)}:</strong> {cuTarget ? scale(cuTarget.target, def) : <span className="st-muted">{t(`${G}.target.none`)}</span>}</p>
          {cuTarget && <TargetLine need={cuParts ? targetNeed(cuTarget.target, cuParts.known, cuParts.remaining, scaleMax(def)) : null} sys={def} />}
        </>}
      </div>
    </Card>
  );
}


export function TargetForm({ open, onClose, semesterId, existing, sys, title }: {
  open: boolean; onClose: () => void; semesterId: string | null; existing: { id: string; target: number } | undefined; sys: GradingSystem; title: string;
}) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const n = useNum();
  const formId = useId();
  const [raw, setRaw] = useState('');
  const [err, setErr] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { if (open) { setRaw(existing ? String(existing.target) : ''); setErr(undefined); } }, [open, existing]);
  const max = scaleMax(sys);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const v = validTarget(raw, max);
    if (v === null) { setErr(t(`${G}.v.target`, { max: n(max) })); return; }
    setBusy(true);
    const code = await act(() => saveTarget(existing?.id ?? null, semesterId, v), t(`${G}.toast.targetSaved`));
    setBusy(false);
    if (!code) onClose();
  };
  const remove = async () => {
    if (!existing || busy || writeReason) return;
    setBusy(true);
    const code = await act(() => saveTarget(existing.id, semesterId, null), t(`${G}.toast.targetRemoved`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={title}
      footer={<>
        <Button onClick={onClose}>{t(`${G}.form.cancel`)}</Button>
        {existing && <Button variant="danger" icon="trash" disabledReason={writeReason} onClick={() => { void remove(); }} data-testid="target-remove">{t(`${G}.target.remove`)}</Button>}
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="target-submit">{t(`${G}.form.save`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="target-form">
        <TextField name="target-value" inputMode="decimal" dir="ltr" required label={t(`${G}.target.value`, { max: n(max) })} value={raw} error={err}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => setRaw(ev.target.value)} />
        <p className="st-small st-muted">{t(`${G}.target.hint`)}</p>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ the course tab (Q-23, Q-24, Q-25, Q-29)

function ComponentForm({ open, onClose, course, components, component }: { open: boolean; onClose: () => void; course: Course; components: GradeComponent[]; component?: GradeComponent }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const v = useGV();
  const formId = useId();
  const [d, setD] = useState<ComponentDraft>(blankComponent);
  const [errors, setErrors] = useState<Errors<'name' | 'weight' | 'maxScore' | 'score'>>({});
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { if (open) { setD(component ? componentDraftOf(component) : blankComponent()); setErrors({}); } }, [open, component]);
  const set = <K extends keyof ComponentDraft>(k: K, val: ComponentDraft[K]) => setD((x) => ({ ...x, [k]: val }));
  const others = components.filter((c) => c.id !== component?.id);
  const otherWeights = others.reduce((s, c) => s + c.weight, 0);
  const finalTaken = others.some((c) => c.isFinal);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs = validateComponent(d, otherWeights);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const position = component ? component.position : Math.min(99, components.reduce((m, c) => Math.max(m, c.position + 1), 0));
    const input = componentInputOf({ ...d, isFinal: d.isFinal && !finalTaken }, course.id, position);
    const code = await act(async () => {
      if (component) { const { courseId: _c, ...rest } = input; void _c; await updateComponent(component.id, rest); } else await createComponent(input);
    }, t(component ? `${G}.toast.componentSaved` : `${G}.toast.componentAdded`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(component ? `${G}.component.editTitle` : `${G}.component.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${G}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="component-submit">{t(component ? `${G}.form.save` : `${G}.component.add`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="component-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${G}.form.fixErrors`)}</p>}
        <TextField name="component-name" required label={t(`${G}.component.name`)} maxLength={LIMITS.componentName} value={d.name} error={v(errors.name)} placeholder={t(`${G}.component.namePh`)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('name', ev.target.value)} />
        <div className="pc-row">
          <TextField name="component-weight" required inputMode="decimal" dir="ltr" label={t(`${G}.component.weight`)} value={d.weight} error={v(errors.weight)}
            hint={t(`${G}.component.weightHint`, { free: String(Math.max(0, Math.round((100 - otherWeights) * 100) / 100)) })}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('weight', ev.target.value)} />
          <TextField name="component-max" required inputMode="decimal" dir="ltr" label={t(`${G}.component.maxScore`)} value={d.maxScore} error={v(errors.maxScore)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('maxScore', ev.target.value)} />
        </div>
        <TextField name="component-score" inputMode="decimal" dir="ltr" label={t(`${G}.component.score`)} value={d.score} error={v(errors.score)} hint={t(`${G}.component.scoreHint`)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('score', ev.target.value)} />
        <Checkbox name="component-expected" label={t(`${G}.component.expected`)} checked={d.expected} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('expected', ev.target.checked)} />
        {finalTaken
          ? <p className="st-small st-muted">{t(`${G}.component.finalTaken`)}</p>
          : <Checkbox name="component-final" label={t(`${G}.component.isFinal`)} checked={d.isFinal} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('isFinal', ev.target.checked)} />}
      </form>
    </Modal>
  );
}

function ResultForm({ open, onClose, course, result, sys, data }: { open: boolean; onClose: () => void; course: Course; result: CourseResult | undefined; sys: GradingSystem | null; data: AcademicData }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const v = useGV();
  const formId = useId();
  const [mode, setMode] = useState<ResultMode>('graded');
  const [pct, setPct] = useState('');
  const [letter, setLetter] = useState('');
  const [pts, setPts] = useState('');
  const [pass, setPass] = useState('');
  const [retake, setRetake] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Errors<'pct' | 'letter' | 'pts'>>({});
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    setMode(result?.mode ?? 'graded'); setPct(result?.officialPercent === null || !result ? '' : String(result.officialPercent));
    setLetter(result?.officialLetter ?? ''); setPts(result?.officialPoints === null || !result ? '' : String(result.officialPoints));
    setPass(result?.officialPass === null || !result ? '' : result.officialPass ? 'pass' : 'fail'); setRetake(result?.retakeOf ?? ''); setNotes(result?.notes ?? '');
    setErrors({});
  }, [open, result]);
  const sem = data.semesters.find((s) => s.id === course.semesterId);
  const earlier = data.courses.filter((c) => c.id !== course.id && sem && data.semesters.find((s) => s.id === c.semesterId && s.startsOn < sem.startsOn))
    .filter((c) => c.id === result?.retakeOf || !data.results.some((r) => r.retakeOf === c.id));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs: Errors<'pct' | 'letter' | 'pts'> = {};
    const p = pct.trim() ? validPercent(pct) : null;
    if (mode === 'graded' && pct.trim() && p === null) errs.pct = 'percent';
    if (mode === 'graded' && letter.trim().length > 6) errs.letter = 'letter';
    const q = pts.trim() ? parseNum(pts) : null;
    if (mode === 'graded' && pts.trim() && (q === null || q > (sys?.kind === 'points' ? sys.maxPoints ?? 10 : 10))) errs.pts = 'points';
    if (mode === 'graded' && letter.trim() && !pct.trim() && !pts.trim() && sys && sys.kind === 'points' && percentForLetter(letter, sys) === null) errs.letter = 'letterUnknown';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const graded = mode === 'graded';
    const code = await act(() => saveResult(result?.id ?? null, {
      courseId: course.id, mode, officialPercent: graded ? p : null, officialLetter: graded && letter.trim() ? letter.trim() : null,
      officialPoints: graded ? q : null, officialPass: mode === 'pass_fail' && pass ? pass === 'pass' : null, retakeOf: retake || null, notes,
    }), t(`${G}.toast.resultSaved`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(`${G}.result.title`)}
      footer={<>
        <Button onClick={onClose}>{t(`${G}.form.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="result-submit">{t(`${G}.form.save`)}</Button>
      </>}>
      <form id={formId} className="st-stack" noValidate onSubmit={submit} data-testid="result-form">
        {Object.keys(errors).length > 0 && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {t(`${G}.form.fixErrors`)}</p>}
        <Select name="result-mode" label={t(`${G}.result.mode`)} value={mode} options={RESULT_MODES.map((m) => ({ value: m, label: t(`${G}.result.modes.${m}`) }))}
          onChange={(ev: ChangeEvent<HTMLSelectElement>) => setMode(ev.target.value as ResultMode)} />
        {mode === 'graded' && <>
          <p className="st-small st-muted">{t(`${G}.result.officialHint`)}</p>
          <div className="pc-row">
            <TextField name="result-percent" inputMode="decimal" dir="ltr" label={t(`${G}.result.percent`)} value={pct} error={v(errors.pct)}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => setPct(ev.target.value)} />
            <TextField name="result-letter" dir="ltr" maxLength={LIMITS.letter} label={t(`${G}.result.letter`)} value={letter} error={v(errors.letter)}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => setLetter(ev.target.value)} />
            {sys?.kind === 'points' && (
              <TextField name="result-points" inputMode="decimal" dir="ltr" label={t(`${G}.result.points`)} value={pts} error={v(errors.pts)}
                onChange={(ev: ChangeEvent<HTMLInputElement>) => setPts(ev.target.value)} />
            )}
          </div>
        </>}
        {mode === 'pass_fail' && (
          <Select name="result-pass" label={t(`${G}.result.pass`)} value={pass} placeholder={t(`${G}.result.passUnknown`)}
            options={[{ value: 'pass', label: t(`${G}.result.passed`) }, { value: 'fail', label: t(`${G}.result.failed`) }]}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => setPass(ev.target.value)} />
        )}
        <Select name="result-retake" label={t(`${G}.result.retake`)} value={retake} placeholder={t(`${G}.result.retakeNone`)} hint={t(`${G}.result.retakeHint`)}
          options={earlier.map((c) => ({ value: c.id, label: `${c.name} · ${data.semesters.find((s) => s.id === c.semesterId)?.name ?? ''}` }))}
          onChange={(ev: ChangeEvent<HTMLSelectElement>) => setRetake(ev.target.value)} />
        <TextArea name="result-notes" label={t(`${G}.result.notes`)} rows={2} maxLength={LIMITS.resultNotes} value={notes} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setNotes(ev.target.value)} />
      </form>
    </Modal>
  );
}

/** Phase 5A: the "Grades" tab of a course (#app/courses/:id/grades). */
export function CourseGrades({ c, data }: { c: Course; data: AcademicData }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const n = useNum();
  const scale = useScaleText();
  const [editing, setEditing] = useState<GradeComponent | 'new' | null>(null);
  const [deleting, setDeleting] = useState<GradeComponent | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const sem = data.semesters.find((s) => s.id === c.semesterId);
  const sys = systemFor(sem, data.systems);
  const comps = componentsOf(data.components, c.id);
  const result = resultOf(data.results, c.id);
  const calc = courseCalc(comps);
  const outcome = courseOutcome(c, result, comps, sys);
  const retakeOf = result?.retakeOf ? data.courses.find((k) => k.id === result.retakeOf) : undefined;
  const repeatedBy = data.results.find((r) => r.retakeOf === c.id);
  const weightOk = Math.abs(calc.totalWeight - 100) < 1e-6;
  return (
    <div className="st-stack" data-testid="course-grades">
      <p className="st-small" data-testid="course-grades-system">
        {sys ? <>{t(`${G}.course.system`, { name: sys.name })} · <a href={appHref('grades', 'systems')}>{t(`${G}.course.systemLink`)}</a></>
          : <>{t(`${G}.course.noSystem`)} <a href={appHref('grades', 'systems')}>{t(`${G}.course.addSystem`)}</a></>}
      </p>
      <div className="st-grid">
        <Card title={t(`${G}.course.resultTitle`)} headingLevel={2}
          actions={<Button size="sm" icon="edit" disabledReason={writeReason} onClick={() => setResultOpen(true)} data-testid="edit-result">{t(`${G}.course.editResult`)}</Button>}>
          <div className="st-stack" data-testid="course-outcome" data-kind={outcome.kind} data-value={outcome.kind === 'official' || outcome.kind === 'estimate' ? outcome.value : ''}>
            <p className="gr-big num">{outcome.kind === 'official' || outcome.kind === 'estimate' ? scale(outcome.value, sys) : '—'}</p>
            <p className="pc-badges"><OutcomeBadge o={outcome} />
              {(outcome.kind === 'official' || outcome.kind === 'estimate') && outcome.letter && <Badge tone="brand">{outcome.letter}</Badge>}
              {(outcome.kind === 'official' || outcome.kind === 'estimate') && outcome.percent !== null && <Badge tone="neutral">{t(`${G}.percentValue`, { v: n(outcome.percent) })}</Badge>}
            </p>
            {outcome.kind === 'estimate' && <p className="st-small st-muted">{t(outcome.usesExpected ? `${G}.course.estimateExpected` : `${G}.course.estimateNote`)}</p>}
            {outcome.kind === 'notCounted' && outcome.reason === 'passFail' && <p className="st-small">{t(`${G}.course.pass.${outcome.pass === null ? 'unknown' : outcome.pass ? 'pass' : 'fail'}`)}</p>}
            {retakeOf && <p className="st-small">{t(`${G}.course.retakeOf`, { name: retakeOf.name })}</p>}
            {repeatedBy && <p className="st-small">{t(`${G}.course.repeatedBy`, { name: data.courses.find((k) => k.id === repeatedBy.courseId)?.name ?? '' })}</p>}
          </div>
        </Card>
        <Card title={t(`${G}.course.nowTitle`)} headingLevel={2}>
          <dl className="st-dl" data-testid="course-calc">
            <dt>{t(`${G}.course.current`)}</dt><dd className="num" data-testid="calc-current" data-value={calc.currentPercent ?? ''}>{calc.currentPercent === null ? t(`${G}.course.noMarks`) : t(`${G}.percentValue`, { v: n(calc.currentPercent) })}</dd>
            <dt>{t(`${G}.course.earned`)}</dt><dd className="num" data-testid="calc-earned" data-value={calc.earnedActual}>{t(`${G}.course.ofHundred`, { v: n(calc.earnedActual) })}</dd>
            <dt>{t(`${G}.course.remaining`)}</dt><dd className="num" data-testid="calc-remaining" data-value={calc.remainingWeight}>{t(`${G}.percentValue`, { v: n(calc.remainingWeight) })}</dd>
            <dt>{t(`${G}.course.expected`)}</dt><dd data-testid="calc-expected" data-value={calc.expectedPercent ?? ''}>{calc.expectedPercent !== null
              ? <>{t(`${G}.percentValue`, { v: n(calc.expectedPercent) })}{sys && <> · {boundaryFor(calc.expectedPercent, sys)?.letter ?? '—'}</>}</>
              : <span className="st-muted">{t(weightOk ? `${G}.course.expectedMissing` : `${G}.course.expectedWeights`, { n: n(calc.missing.length, 0), w: n(calc.totalWeight) })}</span>}</dd>
          </dl>
          <HowComputed text={t(`${G}.course.how`)} />
        </Card>
      </div>
      <section className="st-stack" aria-labelledby="gr-components">
        <div className="gr-head">
          <h2 id="gr-components" className="st-section__title">{t(`${G}.component.listTitle`)}</h2>
          <Button size="sm" icon="plus" variant="primary" disabledReason={writeReason ?? (comps.length >= LIMITS.componentsPerCourse ? t(`${G}.v.tooManyComponents`) : undefined)}
            onClick={() => setEditing('new')} data-testid="add-component">{t(`${G}.component.add`)}</Button>
        </div>
        <p className={`st-small ${weightOk ? 'st-muted' : 'gr-warn'}`} data-testid="weights-total" data-total={calc.totalWeight}>
          {t(weightOk ? `${G}.component.totalOk` : `${G}.component.totalShort`, { w: n(calc.totalWeight) })}
        </p>
        {comps.length === 0 ? (
          <EmptyState icon="chart" title={t(`${G}.component.emptyTitle`)} description={t(`${G}.component.emptyDesc`)} />
        ) : (
          <ul className="st-plain gr-list" data-testid="components">
            {comps.map((k) => (
              <li key={k.id} className="gr-row" data-component={k.id}>
                <div className="gr-row__main">
                  <strong>{k.name}</strong>
                  <span className="st-small st-muted"> · {t(`${G}.component.weightLine`, { w: n(k.weight) })}</span>
                  {k.isFinal && <Badge tone="gold">{t(`${G}.component.final`)}</Badge>}
                </div>
                <span className="num" data-testid="component-score">
                  {k.score === null ? <span className="st-muted">{t(`${G}.component.notOut`)}</span> : t(`${G}.component.scoreLine`, { s: n(k.score), m: n(k.maxScore) })}
                  {k.expected && <> <Badge tone="neutral">{t(`${G}.component.expectedBadge`)}</Badge></>}
                </span>
                <span className="gr-row__actions">
                  <IconButton icon="edit" label={t(`${G}.component.edit`, { name: k.name })} disabledReason={writeReason} onClick={() => setEditing(k)} />
                  <IconButton icon="trash" label={t(`${G}.component.delete`, { name: k.name })} disabledReason={writeReason} onClick={() => setDeleting(k)} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <FinalCalculator comps={comps} sys={sys} current={calc.currentPercent} />
      <ComponentForm open={editing !== null} onClose={() => setEditing(null)} course={c} components={comps} component={editing && editing !== 'new' ? editing : undefined} />
      <ResultForm open={resultOpen} onClose={() => setResultOpen(false)} course={c} result={result} sys={sys} data={data} />
      <ConfirmDelete open={deleting !== null} onClose={() => setDeleting(null)} needsTick={false}
        title={t(`${G}.component.deleteTitle`, { name: deleting?.name ?? '' })} description={t(`${G}.component.deleteDesc`)}
        onConfirm={async () => !(deleting && await act(() => deleteComponent(deleting.id), t(`${G}.toast.componentDeleted`)))} />
    </div>
  );
}

/** Q-29 (a): what the final needs for a target — asks for missing marks, fills them only on request. */
function FinalCalculator({ comps, sys, current }: { comps: GradeComponent[]; sys: GradingSystem | null; current: number | null }) {
  const { t } = useApp();
  const n = useNum();
  const [by, setBy] = useState<'percent' | 'letter'>('percent');
  const [raw, setRaw] = useState('');
  const [fills, setFills] = useState<Record<string, string>>({});
  const letters = sys ? sortedBoundaries(sys).filter((b) => b.letter) : [];
  const target = by === 'letter' ? (sys ? percentForLetter(raw, sys) : null) : validPercent(raw);
  const filled: Record<string, number> = {};
  for (const [k, val] of Object.entries(fills)) { const p = validPercent(val); if (p !== null) filled[k] = p; }
  const need = target !== null ? finalNeed(comps, target, sys?.rounding ?? 'none', filled) : null;
  const missing = comps.filter((c) => !c.isFinal && c.score === null);
  return (
    <Card title={t(`${G}.final.title`)} headingLevel={2}>
      <div className="st-stack" data-testid="final-calc">
        <div className="pc-row">
          <Select name="final-by" label={t(`${G}.final.by`)} value={by}
            options={[{ value: 'percent', label: t(`${G}.final.byPercent`) }, ...(letters.length ? [{ value: 'letter', label: t(`${G}.final.byLetter`) }] : [])]}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => { setBy(ev.target.value as 'percent' | 'letter'); setRaw(''); }} />
          {by === 'percent'
            ? <TextField name="final-target" inputMode="decimal" dir="ltr" label={t(`${G}.final.targetPercent`)} value={raw} onChange={(ev: ChangeEvent<HTMLInputElement>) => setRaw(ev.target.value)} />
            : <Select name="final-letter" label={t(`${G}.final.targetLetter`)} value={raw} placeholder={t(`${G}.final.pickLetter`)}
                options={letters.map((b) => ({ value: b.letter, label: t(`${G}.final.letterOption`, { l: b.letter, min: n(b.min) }) }))}
                onChange={(ev: ChangeEvent<HTMLSelectElement>) => setRaw(ev.target.value)} />}
        </div>
        {missing.length > 0 && (
          <fieldset className="st-stack">
            <legend className="ui-field__label">{t(`${G}.final.othersTitle`)}</legend>
            <p className="st-small st-muted">{t(`${G}.final.othersHint`)}</p>
            <div className="pc-row">
              {missing.map((c) => (
                <TextField key={c.id} name={`fill-${c.id}`} inputMode="decimal" dir="ltr" label={t(`${G}.final.fillLabel`, { name: c.name })} value={fills[c.id] ?? ''}
                  onChange={(ev: ChangeEvent<HTMLInputElement>) => setFills((f) => ({ ...f, [c.id]: ev.target.value }))} />
              ))}
            </div>
            {current !== null && <div><Button size="sm" onClick={() => setFills(Object.fromEntries(missing.map((c) => [c.id, String(Math.round(current * 100) / 100)])))} data-testid="fill-current">
              {t(`${G}.final.fillCurrent`, { v: n(current) })}</Button></div>}
          </fieldset>
        )}
        <p role="status" className="gr-answer" data-testid="final-answer" data-state={need ? (need.status === 'ok' ? need.state : need.status) : 'none'} data-needed={need && need.status === 'ok' ? need.needed : ''}>
          {!need ? t(`${G}.final.enterTarget`)
            : need.status === 'ok'
              ? need.state === 'possible' ? t(`${G}.final.possible`, { p: n(need.needed), s: n(need.neededScore), m: n(need.final.maxScore) })
                : t(`${G}.final.${need.state}`, { p: n(need.needed) })
              : need.status === 'needOthers' ? t(`${G}.final.needOthers`, { names: need.missing.map((c) => c.name).join(t('student.common.listSep')) })
                : t(`${G}.final.${need.status}`)}
        </p>
        <HowComputed text={t(`${G}.final.how`, { rounding: t(`${G}.system.round.${sys?.rounding ?? 'none'}`) })} />
      </div>
    </Card>
  );
}
