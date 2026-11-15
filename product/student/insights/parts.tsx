import { useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Modal, Select, TextField } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { addDaysKey, noonOf, startOfWeekKey } from '../../../src/lib/tz';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { createItem, createPlan, deleteItem, deleteResponse, saveResponse, type AcademicData, type InsightResponse, type PlanItem } from '../courses/api';
import { useExamName } from '../planning/parts';
import { useItemLabel } from '../planner/parts';
import { nextPosition, planFor } from '../planner/model';
import { HowComputed, useLectureName, useWeekStart } from '../schedule/parts';
import { lectureNumbers } from '../schedule/model';
import { addable, responseFor, type Evidence, type Insight, type Suggestion } from './model';
import './insights.css';

export const I = 'product.student.insights';

/** The texts' values of a warning: numbers in the student's numerals, days as dates, names by id. */
export function useInsightParams(data: AcademicData) {
  const { fmt } = useApp();
  const examName = useExamName();
  return (i: Insight): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(i.params)) out[k] = typeof v === 'number' ? formatNumber(v, fmt, Number.isInteger(v) ? 0 : 1) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(noonOf(v, fmt.timeZone), fmt, 'short') : v;
    const course = data.courses.find((c) => c.id === i.subject || c.id === i.evidence.find((e) => e.kind === 'course')?.id);
    if (course) out.course = course.name;
    const exam = data.exams.find((x) => x.id === i.subject || x.id === i.evidence.find((e) => e.kind === 'exam')?.id);
    if (exam) out.exam = examName(exam, data);
    return out;
  };
}

function useEvidenceLink(data: AcademicData) {
  const { t, fmt } = useApp();
  const examName = useExamName();
  const lectureName = useLectureName();
  const numbers = lectureNumbers(data.lectures);
  const day = (k: string) => formatDate(noonOf(k, fmt.timeZone), fmt, 'short');
  return (e: Evidence): { href: string; text: string } | null => {
    if (e.kind === 'task') { const x = data.tasks.find((k) => k.id === e.id); return x ? { href: appHref('tasks', x.id), text: `${t(`${I}.ev.task`)}: ${x.title}${e.day ? ` · ${day(e.day)}` : ''}` } : null; }
    if (e.kind === 'exam') { const x = data.exams.find((k) => k.id === e.id); return x ? { href: appHref('exams', x.id), text: `${t(`${I}.ev.exam`)}: ${examName(x, data)}` } : null; }
    if (e.kind === 'lecture') {
      const l = data.lectures.find((k) => k.id === e.id);
      const c = l && data.courses.find((k) => k.id === l.courseId);
      return l ? { href: appHref('lectures', l.id), text: `${t(`${I}.ev.lecture`)}: ${c ? `${c.name} · ` : ''}${lectureName(l, numbers.get(l.id))} · ${formatDate(new Date(l.startsAt), fmt, 'short')}` } : null;
    }
    if (e.kind === 'course') {
      const c = data.courses.find((k) => k.id === e.id);
      return c ? { href: appHref('courses', c.id), text: e.value !== undefined ? t(`${I}.ev.courseHours`, { name: c.name, h: formatNumber(e.value, fmt, 1) }) : `${t(`${I}.ev.course`)}: ${c.name}` } : null;
    }
    return { href: appHref('planner', 'week', e.id), text: t(`${I}.ev.week`, { from: day(e.id), v: formatNumber(e.value ?? 0, fmt) }) };
  };
}

/** One warning (§17): what was detected, the records behind it, why it may matter, a suggested plan, and the four answers. */
export function InsightCard({ i, data, response, compact = false }: { i: Insight; data: AcademicData; response?: InsightResponse; compact?: boolean }) {
  const { t, fmt } = useApp();
  const { act, writeReason, today } = useAcademic();
  const params = useInsightParams(data)(i);
  const ev = useEvidenceLink(data);
  const label = useItemLabel(data);
  const [preview, setPreview] = useState<'accept' | 'edit' | null>(null);
  const [busy, setBusy] = useState(false);
  const plan = addable(i.plan, today);
  const answer = async (status: 'dismissed' | 'snoozed') => {
    if (busy || writeReason) return;
    setBusy(true);
    await act(() => saveResponse(responseFor(data.responses, i), {
      ruleKey: i.key, subject: i.subject, fingerprint: i.fingerprint, status, addedItems: [],
      snoozedUntil: status === 'snoozed' ? new Date(Date.now() + 3 * 86400000).toISOString() : null,
    }), t(`${I}.toast.${status}`));
    setBusy(false);
  };
  const ack = async () => {
    if (busy || writeReason) return;
    setBusy(true);
    await act(() => saveResponse(responseFor(data.responses, i), { ruleKey: i.key, subject: i.subject, fingerprint: i.fingerprint, status: 'accepted', addedItems: [], snoozedUntil: null }), t(`${I}.toast.noted`));
    setBusy(false);
  };
  const handled = response && (response.status === 'accepted' || response.status === 'edited');
  return (
    <article className={`ui-card in-card in-card--${i.severity}`} data-insight={i.key} data-subject={i.subject} data-state={handled ? 'answered' : 'new'} aria-labelledby={`in-${i.key}-${i.subject}`}>
      <header className="in-card__head">
        <span className={`pr-title-icon ${i.severity === 'high' ? 'pr-title-icon--danger' : 'pr-title-icon--gold'}`}><Icon name="alert" size={18} /></span>
        <h3 id={`in-${i.key}-${i.subject}`} className="in-card__title">{t(`${I}.rules.${i.key}.title`, params)}</h3>
        <Badge tone={i.severity === 'high' ? 'danger' : 'gold'}>{t(`${I}.severity.${i.severity}`)}</Badge>
      </header>
      <p className="in-fact"><Badge tone="neutral">{t(`${I}.fact`)}</Badge> {t(`${I}.rules.${i.key}.detected`, params)}</p>
      {!compact && <>
        <details className="in-evidence">
          <summary>{t(`${I}.evidence`, { n: formatNumber(i.evidence.length, fmt) })}</summary>
          <ul className="st-plain">
            {i.evidence.map((e) => { const l = ev(e); return l ? <li key={`${e.kind}-${e.id}`}><a href={l.href}>{l.text}</a></li> : null; })}
          </ul>
        </details>
        <p className="st-small"><strong>{t(`${I}.why`)}:</strong> {t(`${I}.rules.${i.key}.why`, params)}</p>
        <div className="in-plan">
          <p className="st-small"><Badge tone="gold">{t(`${I}.estimate`)}</Badge> <strong>{t(`${I}.suggested`)}:</strong> {t(`${I}.rules.${i.key}.plan`, params)}</p>
          {plan.length > 0 && !handled && (
            <ul className="st-plain in-plan__list" data-testid="insight-plan">
              {plan.map((p, k) => (
                <li key={k}><span className="num">{formatDate(noonOf(p.day, fmt.timeZone), fmt, 'short')}</span> · {label.link(p) ?? data.courses.find((c) => c.id === p.courseId)?.name ?? ''}{p.title && <> · <bdi>{p.title}</bdi></>} · {t(`${I}.minutes`, { n: formatNumber(p.plannedMinutes, fmt) })}</li>
              ))}
            </ul>
          )}
        </div>
      </>}
      {handled ? (
        <Handled data={data} response={response} />
      ) : (
        <div className="pc-actions" data-testid="insight-actions">
          {plan.length > 0 ? <>
            <Button size="sm" variant="primary" icon="check" disabledReason={writeReason} onClick={() => setPreview('accept')} data-testid="insight-accept">{t(`${I}.accept`)}</Button>
            <Button size="sm" icon="edit" disabledReason={writeReason} onClick={() => setPreview('edit')} data-testid="insight-edit">{t(`${I}.edit`)}</Button>
          </> : <Button size="sm" variant="primary" icon="check" disabledReason={writeReason} onClick={() => { void ack(); }} data-testid="insight-accept">{t(`${I}.acknowledge`)}</Button>}
          <Button size="sm" icon="clock" disabledReason={writeReason} onClick={() => { void answer('snoozed'); }} data-testid="insight-later">{t(`${I}.later`)}</Button>
          <Button size="sm" variant="ghost" icon="x" disabledReason={writeReason} onClick={() => { void answer('dismissed'); }} data-testid="insight-dismiss">{t(`${I}.dismiss`)}</Button>
        </div>
      )}
      {compact ? null : <HowComputed text={t(`${I}.how`)} />}
      <AcceptModal open={preview !== null} editable={preview === 'edit'} onClose={() => setPreview(null)} i={i} data={data} plan={plan} />
    </article>
  );
}

function Handled({ data, response }: { data: AcademicData; response: InsightResponse }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const [busy, setBusy] = useState(false);
  const still = response.addedItems.filter((id) => data.items.some((x) => x.id === id));
  const first = data.items.filter((x) => still.includes(x.id)).sort((a, b) => a.day.localeCompare(b.day))[0];
  const undo = async () => {
    if (busy || writeReason) return;
    setBusy(true);
    await act(async () => {
      for (const id of still) await deleteItem(id);
      await deleteResponse(response.id);
    }, t(`${I}.toast.undone`));
    setBusy(false);
  };
  return (
    <div className="in-handled" data-testid="insight-handled">
      <p className="st-small"><Icon name="check" size={16} /> {response.addedItems.length
        ? t(`${I}.handled.added`, { n: formatNumber(still.length, fmt) }) : t(`${I}.handled.noted`)}
        {first && <> · <a href={appHref('planner', 'week', first.day)}>{t(`${I}.handled.open`)}</a></>}</p>
      <div className="pc-actions">
        <Button size="sm" icon="arrowBack" loading={busy} disabledReason={writeReason} onClick={() => { void undo(); }} data-testid="insight-undo">{t(`${I}.undo`)}</Button>
      </div>
    </div>
  );
}

/** Q-32 (a): the preview — nothing is added before the student confirms; "edit" lets her change days, minutes, or drop rows. */
function AcceptModal({ open, editable, onClose, i, data, plan }: { open: boolean; editable: boolean; onClose: () => void; i: Insight; data: AcademicData; plan: Suggestion[] }) {
  const { t, fmt } = useApp();
  const { act, writeReason, today } = useAcademic();
  const weekStart = useWeekStart();
  const label = useItemLabel(data);
  const formId = useId();
  const [rows, setRows] = useState<Array<Suggestion & { keep: boolean; minutesRaw: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | undefined>(undefined);
  // filled once each time the preview opens (the plan is recomputed on every render, so it is not a dependency)
  const planKey = `${i.fingerprint}|${plan.map((p) => `${p.day}:${p.plannedMinutes}`).join(',')}`;
  useLayoutEffect(() => { if (open) { setRows(plan.map((p) => ({ ...p, keep: true, minutesRaw: String(p.plannedMinutes) }))); setErr(undefined); } }, [open, planKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const days = Array.from({ length: 21 }, (_, k) => addDaysKey(today, k));
  const confirm = async () => {
    if (busy || writeReason) return;
    const chosen = rows.filter((r) => r.keep);
    if (!chosen.length) { setErr(t(`${I}.preview.none`)); return; }
    if (chosen.some((r) => !/^\d{1,3}$/.test(r.minutesRaw.trim()) || Number(r.minutesRaw) < 5 || Number(r.minutesRaw) > 720)) { setErr(t(`${I}.preview.minutes`)); return; }
    const changed = chosen.length !== plan.length || chosen.some((r, k) => r.day !== plan[k]?.day || Number(r.minutesRaw) !== plan[k]?.plannedMinutes);
    setBusy(true);
    const created: PlanItem[] = [];
    const code = await act(async () => {
      try {
        const plans = [...data.plans];
        const added: PlanItem[] = [];
        for (const r of chosen) {
          let p = planFor(plans, r.day);
          if (!p) { p = await createPlan(startOfWeekKey(r.day, weekStart)); plans.push(p); }
          const { keep: _k, minutesRaw, ...input } = r;
          void _k;
          const item = await createItem(p.id, { ...input, plannedMinutes: Number(minutesRaw), position: nextPosition([...data.items, ...added], r.day) });
          created.push(item); added.push(item);
        }
        await saveResponse(responseFor(data.responses, i), {
          ruleKey: i.key, subject: i.subject, fingerprint: i.fingerprint, status: changed ? 'edited' : 'accepted', snoozedUntil: null, addedItems: created.map((x) => x.id),
        });
      } catch (e) {
        // all or nothing: what this acceptance added is removed again
        for (const x of created) await deleteItem(x.id).catch(() => undefined);
        throw e;
      }
    }, t(`${I}.toast.accepted`, { n: formatNumber(chosen.length, fmt) }));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(editable ? `${I}.preview.editTitle` : `${I}.preview.title`)}
      footer={<>
        <Button onClick={onClose}>{t(`${I}.preview.cancel`)}</Button>
        <Button variant="primary" loading={busy} disabledReason={writeReason} onClick={() => { void confirm(); }} data-testid="preview-confirm">{t(`${I}.preview.confirm`)}</Button>
      </>}>
      <div className="st-stack" id={formId} data-testid="insight-preview">
        <p className="st-small">{t(`${I}.preview.note`)}</p>
        {err && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {err}</p>}
        <ul className="st-plain in-preview">
          {rows.map((r, k) => (
            <li key={k} className={`in-preview__row ${r.keep ? '' : 'is-off'}`} data-row={k}>
              <span className="in-preview__label">{label.link(r) ?? data.courses.find((c) => c.id === r.courseId)?.name ?? ''}{r.title && <> · <bdi>{r.title}</bdi></>}</span>
              {editable ? <>
                <Select name={`pv-day-${k}`} label={t(`${I}.preview.day`)} value={r.day}
                  options={days.map((d) => ({ value: d, label: formatDate(noonOf(d, fmt.timeZone), fmt, 'short') }))}
                  onChange={(e: ChangeEvent<HTMLSelectElement>) => setRows((x) => x.map((y, j) => (j === k ? { ...y, day: e.target.value } : y)))} />
                <TextField name={`pv-min-${k}`} inputMode="numeric" dir="ltr" label={t(`${I}.preview.minutesLabel`)} value={r.minutesRaw}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setRows((x) => x.map((y, j) => (j === k ? { ...y, minutesRaw: e.target.value } : y)))} />
                <Button size="sm" variant="ghost" icon={r.keep ? 'trash' : 'plus'} onClick={() => setRows((x) => x.map((y, j) => (j === k ? { ...y, keep: !y.keep } : y)))} data-testid="preview-toggle">
                  {t(r.keep ? `${I}.preview.drop` : `${I}.preview.keep`)}</Button>
              </> : <span className="st-small num">{formatDate(noonOf(r.day, fmt.timeZone), fmt, 'short')} · {t(`${I}.minutes`, { n: formatNumber(r.plannedMinutes, fmt) })}</span>}
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
