import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, IconButton, Modal, Select, TextField } from '../../../src/components/ui';
import { formatNumber } from '../../../src/lib/format';
import { addDaysKey, startOfWeekKey } from '../../../src/lib/tz';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import {
  TEMPLATE_NAME_MAX, createGoal, createItem, createPlan, createTask, createTemplate, deleteGoal, deleteItem, deletePlan, deleteTask, deleteTemplate,
  loadTemplates, toAcademicError, zoneOf, type AcademicData, type UserTemplate,
} from '../courses/api';
import { defaultSemesterId } from '../courses/model';
import { useWeekStart } from '../schedule/parts';
import { draftDue } from '../planning/model';
import { planFor } from '../planner/model';
import {
  BUILTIN, EMPTY_PARAMS, NEEDS, activeCourses, anyErrors, builtinRows, chosen, draftErrors, draftOf, templateFromWeek, templateNameError, userTemplateRows, weeksOf,
  type BuiltinId, type Draft, type Params,
} from './model';
import './templates.css';

/** Texts: product.student.templates.* */
const TP = 'product.student.templates';
type Source = { kind: 'builtin'; id: BuiltinId } | { kind: 'user'; t: UserTemplate };
interface Created { items: string[]; tasks: string[]; goals: string[]; plans: string[] }
const none = (): Created => ({ items: [], tasks: [], goals: [], plans: [] });

/**
 * Phase 8B — templates (§25; Q-62 a), the planner's "Templates" tab: six built-in templates and her
 * own weekly plans saved as templates. Choose → preview (every row editable, any row left out) →
 * add → "undo" removes exactly what was added. Nothing is written before she confirms (§14).
 */
export function TemplatesTab({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { today, writeReason, act } = useAcademic();
  const weekStart = useWeekStart();
  const [mine, setMine] = useState<UserTemplate[] | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [done, setDone] = useState<{ created: Created; n: number } | null>(null);
  const [deleting, setDeleting] = useState<UserTemplate | null>(null);
  const readMine = useCallback(async () => { try { setMine(await loadTemplates()); } catch { setMine((m) => m ?? []); } }, []);
  useEffect(() => { void readMine(); }, [readMine]);
  const n = (v: number) => formatNumber(v, fmt);

  const undo = async () => {
    if (!done) return;
    const c = done.created;
    const code = await act(async () => {
      for (const id of c.items) await deleteItem(id);
      for (const id of c.tasks) await deleteTask(id);
      for (const id of c.goals) await deleteGoal(id);
      for (const id of c.plans) await deletePlan(id);
    }, t(`${TP}.undone`));
    if (!code) setDone(null);
  };

  return (
    <div className="st-stack" data-testid="templates-tab">
      <p className="st-small st-muted">{t(`${TP}.intro`)}</p>
      {done && (
        <div className="pc-banner tp-done" role="status" data-testid="tpl-done" data-n={done.n}>
          <span>{t(`${TP}.added`, { n: n(done.n) })}</span>
          <span className="tp-done__links">
            {done.created.items.length > 0 && <a className="st-link-sm" href={appHref('planner', 'week')}>{t(`${TP}.toWeek`)}</a>}
            {done.created.tasks.length > 0 && <a className="st-link-sm" href={appHref('tasks')}>{t(`${TP}.toTasks`)}</a>}
            {done.created.goals.length > 0 && <a className="st-link-sm" href={appHref('planner', 'goals')}>{t(`${TP}.toGoals`)}</a>}
          </span>
          <Button size="sm" disabledReason={writeReason} onClick={() => { void undo(); }} data-testid="tpl-undo">{t(`${TP}.undo`)}</Button>
        </div>
      )}
      {source ? (
        <ApplyPanel key={source.kind === 'builtin' ? source.id : source.t.id} data={data} source={source} today={today} weekStart={weekStart}
          onCancel={() => setSource(null)} onDone={(created, count) => { setDone({ created, n: count }); setSource(null); }} />
      ) : (
        <>
          <section aria-labelledby="tpl-builtin" className="st-stack">
            <h2 id="tpl-builtin" className="st-section__title">{t(`${TP}.builtin`)}</h2>
            <div className="tp-grid">
              {BUILTIN.map((id) => (
                <Card key={id} title={t(`${TP}.b.${id}.name`)} headingLevel={3} data-template={id}>
                  <div className="st-stack">
                    <p className="st-small">{t(`${TP}.b.${id}.desc`)}</p>
                    <div><Button size="sm" variant="primary" disabledReason={writeReason} onClick={() => { setDone(null); setSource({ kind: 'builtin', id }); }} data-testid={`tpl-use-${id}`}>{t(`${TP}.use`)}</Button></div>
                  </div>
                </Card>
              ))}
            </div>
          </section>
          <section aria-labelledby="tpl-mine" className="st-stack">
            <h2 id="tpl-mine" className="st-section__title">{t(`${TP}.mine`)}</h2>
            <SaveWeek data={data} mine={mine ?? []} today={today} weekStart={weekStart} onSaved={readMine} />
            {mine && mine.length > 0 ? (
              <ul className="tp-mine" data-testid="tpl-mine">
                {mine.map((m) => (
                  <li key={m.id} data-user-template={m.id}>
                    <span className="tp-mine__name"><bdi>{m.name}</bdi></span>
                    <Badge tone="neutral">{t(`${TP}.items`, { n: n(m.items.length) })}</Badge>
                    <Button size="sm" disabledReason={writeReason} onClick={() => { setDone(null); setSource({ kind: 'user', t: m }); }} data-testid="tpl-use-user">{t(`${TP}.use`)}</Button>
                    <IconButton icon="trash" label={t(`${TP}.delete`)} disabledReason={writeReason} onClick={() => setDeleting(m)} data-testid="tpl-delete" />
                  </li>
                ))}
              </ul>
            ) : <p className="st-small st-muted">{t(`${TP}.mineNone`)}</p>}
          </section>
        </>
      )}
      <Modal open={Boolean(deleting)} onClose={() => setDeleting(null)} title={t(`${TP}.deleteTitle`, { name: deleting?.name ?? '' })}
        footer={<>
          <Button onClick={() => setDeleting(null)}>{t(`${TP}.cancel`)}</Button>
          <Button variant="danger" disabledReason={writeReason} data-testid="tpl-delete-confirm" onClick={async () => {
            if (!deleting) return;
            const code = await act(() => deleteTemplate(deleting.id), t(`${TP}.deleted`));
            if (!code) { setDeleting(null); void readMine(); }
          }}>{t(`${TP}.delete`)}</Button>
        </>}>
        <p>{t(`${TP}.deleteDesc`)}</p>
      </Modal>
    </div>
  );
}

/** Save the items of this week or last week as her own template. */
function SaveWeek({ data, mine, today, weekStart, onSaved }: { data: AcademicData; mine: UserTemplate[]; today: string; weekStart: number; onSaved: () => Promise<void> }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const thisWeek = startOfWeekKey(today, weekStart);
  const [week, setWeek] = useState(thisWeek);
  const [name, setName] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const items = templateFromWeek(data.items, week);
  const err = templateNameError(name, mine) ?? (items.length ? undefined : 'emptyWeek');
  const save = async () => {
    setTried(true);
    if (err || busy || writeReason) return;
    setBusy(true);
    const code = await act(() => createTemplate(name, items), t(`${TP}.saved`, { name: name.trim() }));
    setBusy(false);
    if (!code) { setName(''); setTried(false); await onSaved(); }
  };
  return (
    <Card title={t(`${TP}.saveTitle`)} headingLevel={3} data-testid="tpl-save-week">
      <div className="tp-row">
        <Select name="tpl-save-week" label={t(`${TP}.week`)} value={week} onChange={(ev: ChangeEvent<HTMLSelectElement>) => setWeek(ev.target.value)}
          options={[{ value: thisWeek, label: t(`${TP}.thisWeek`) }, { value: addDaysKey(thisWeek, -7), label: t(`${TP}.lastWeek`) }]} />
        <TextField name="tpl-name" label={t(`${TP}.name`)} maxLength={TEMPLATE_NAME_MAX} value={name} error={tried && err ? t(`${TP}.v.${err}`) : undefined}
          hint={t(`${TP}.weekItems`, { n: formatNumber(items.length, fmt) })} onChange={(ev: ChangeEvent<HTMLInputElement>) => setName(ev.target.value)} />
        <div className="tp-row__end"><Button loading={busy} disabledReason={writeReason} onClick={() => { void save(); }} data-testid="tpl-save">{t(`${TP}.save`)}</Button></div>
      </div>
    </Card>
  );
}

function ApplyPanel({ data, source, today, weekStart, onCancel, onDone }: {
  data: AcademicData; source: Source; today: string; weekStart: number; onCancel: () => void; onDone: (c: Created, n: number) => void;
}) {
  const { t, fmt, settings } = useApp();
  const { act, writeReason } = useAcademic();
  const zone = zoneOf(settings.timeZone);
  const thisWeek = startOfWeekKey(today, weekStart);
  const [prm, setPrm] = useState<Params>(() => ({ ...EMPTY_PARAMS, weekFrom: thisWeek, semesterId: defaultSemesterId(data.semesters, today) ?? '' }));
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const needs = source.kind === 'builtin' ? NEEDS[source.id] : ['week' as const];
  const courses = useMemo(() => activeCourses(data.courses, data.semesters, today), [data.courses, data.semesters, today]);
  const exams = useMemo(() => data.exams.filter((x) => new Date(x.startsAt).getTime() > Date.now()).sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [data.exams]);
  const courseName = (id: string | null) => data.courses.find((c) => c.id === id)?.name ?? '';
  const set = <K extends keyof Params>(k: K, v: Params[K]) => { setPrm((p) => ({ ...p, [k]: v })); setDrafts(null); setMissing(null); };
  const name = source.kind === 'builtin' ? t(`${TP}.b.${source.id}.name`) : source.t.name;

  const preview = () => {
    const ctx = { courses: data.courses, exams: data.exams, semesters: data.semesters, today, zone };
    const rows = source.kind === 'builtin' ? builtinRows(source.id, prm, ctx) : userTemplateRows(source.t, prm.weekFrom, data.courses);
    if (!Array.isArray(rows)) { setMissing(rows.missing); setDrafts(null); return; }
    setMissing(rows.length ? null : 'nothing');
    setTried(false);
    setDrafts(rows.map((r) => draftOf(r, r.title ?? t(`${TP}.rows.${r.titleKey}`, r.params))));
  };
  const setDraft = (i: number, p: Partial<Draft>) => setDrafts((l) => (l ? l.map((d, j) => (j === i ? { ...d, ...p } : d)) : l));

  const apply = async () => {
    setTried(true);
    if (!drafts || busy || writeReason || anyErrors(drafts) || !chosen(drafts).length) return;
    setBusy(true);
    const created = none();
    const list = chosen(drafts);
    const code = await act(async () => {
      try {
        const plans = new Map<string, string>();
        for (const w of weeksOf(list, (d) => startOfWeekKey(d, weekStart))) {
          const p = planFor(data.plans, w);
          if (p) plans.set(w, p.id);
          else { const np = await createPlan(w); created.plans.push(np.id); plans.set(w, np.id); }
        }
        for (const d of list) {
          if (d.kind === 'item') {
            const it = await createItem(plans.get(startOfWeekKey(d.date, weekStart)) as string,
              { day: d.date, courseId: d.courseId, lectureId: null, taskId: null, examId: null, title: d.title.trim(), plannedMinutes: Number(d.minutes) });
            created.items.push(it.id);
          } else if (d.kind === 'task') {
            const x = await createTask({ courseId: d.courseId, examId: d.examId, title: d.title.trim(), description: '', ...draftDue({ dueDate: d.date, dueTime: d.time }, zone), timeZone: zone, priority: 'medium' });
            created.tasks.push(x.id);
          } else {
            const g = await createGoal({ semesterId: prm.semesterId, courseId: null, kind: 'custom', title: d.title.trim(), target: null, notes: '' });
            created.goals.push(g.id);
          }
        }
      } catch (e) {
        // nothing half-done stays: remove what this attempt added, then explain the error
        for (const id of created.items) await deleteItem(id).catch(() => {});
        for (const id of created.tasks) await deleteTask(id).catch(() => {});
        for (const id of created.goals) await deleteGoal(id).catch(() => {});
        for (const id of created.plans) await deletePlan(id).catch(() => {});
        throw toAcademicError(e);
      }
    }, t(`${TP}.added`, { n: formatNumber(list.length, fmt) }));
    setBusy(false);
    if (!code) onDone(created, list.length);
  };

  const v = (k?: string) => (tried && k ? t(`${TP}.v.${k}`) : undefined);
  return (
    <Card title={t(`${TP}.applyTitle`, { name })} headingLevel={2} data-testid="tpl-apply-panel" data-source={source.kind === 'builtin' ? source.id : 'user'}>
      <div className="st-stack">
        {source.kind === 'builtin' && <p className="st-small">{t(`${TP}.b.${source.id}.desc`)}</p>}
        <div className="tp-row">
          {needs.includes('week') && (
            <Select name="tpl-week" label={t(`${TP}.week`)} value={prm.weekFrom} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('weekFrom', ev.target.value)}
              options={[{ value: thisWeek, label: t(`${TP}.thisWeek`) }, { value: addDaysKey(thisWeek, 7), label: t(`${TP}.nextWeek`) }]} />
          )}
          {needs.includes('exam') && (
            <Select name="tpl-exam" label={t(`${TP}.exam`)} value={prm.examId} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('examId', ev.target.value)}
              options={[{ value: '', label: t(`${TP}.chooseExam`) }, ...exams.map((x) => ({ value: x.id, label: `${courseName(x.courseId)} — ${x.title || t(`product.student.exams.kind.${x.kind}`)}` }))]} />
          )}
          {needs.includes('title') && (
            <TextField name="tpl-title" label={t(`${TP}.assignment`)} maxLength={150} value={prm.title} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
          )}
          {needs.includes('dueDate') && (
            <TextField name="tpl-due" type="date" dir="ltr" label={t(`${TP}.dueDate`)} value={prm.dueDate} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('dueDate', ev.target.value)} />
          )}
          {needs.includes('course') && (
            <Select name="tpl-course" label={t(`${TP}.course`)} value={prm.courseId} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('courseId', ev.target.value)}
              options={[{ value: '', label: t(`${TP}.chooseCourse`) }, ...courses.map((c) => ({ value: c.id, label: c.name }))]} />
          )}
          {needs.includes('semester') && (
            <Select name="tpl-semester" label={t(`${TP}.semester`)} value={prm.semesterId} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('semesterId', ev.target.value)}
              options={[{ value: '', label: t(`${TP}.chooseSemester`) }, ...data.semesters.map((s) => ({ value: s.id, label: s.name }))]} />
          )}
        </div>
        {missing && <p className="st-small" role="alert" data-testid="tpl-missing">{t(`${TP}.missing.${missing}`)}</p>}
        <div className="pc-actions">
          <Button variant="primary" onClick={preview} data-testid="tpl-preview">{t(`${TP}.preview`)}</Button>
          <Button variant="ghost" onClick={onCancel} data-testid="tpl-cancel">{t(`${TP}.cancel`)}</Button>
        </div>
        {drafts && drafts.length > 0 && (
          <div className="st-stack" data-testid="tpl-rows" data-count={drafts.length}>
            <p className="st-small st-muted">{t(`${TP}.previewHint`)}</p>
            <ul className="tp-rows">
              {drafts.map((d, i) => {
                const e = draftErrors(d);
                return (
                  <li key={i} className={d.include ? 'tp-r' : 'tp-r is-off'} data-row={i} data-kind={d.kind}>
                    <Checkbox name={`tpl-include-${i}`} label={t(`${TP}.include`)} checked={d.include} onChange={(ev: ChangeEvent<HTMLInputElement>) => setDraft(i, { include: ev.target.checked })} />
                    <Badge tone={d.kind === 'item' ? 'brand' : d.kind === 'task' ? 'gold' : 'neutral'}>{t(`${TP}.kinds.${d.kind}`)}</Badge>
                    <TextField name={`tpl-row-title-${i}`} label={t(`${TP}.rowTitle`)} maxLength={200} value={d.title} error={v(e.title)}
                      onChange={(ev: ChangeEvent<HTMLInputElement>) => setDraft(i, { title: ev.target.value })} />
                    {d.kind !== 'goal' && (
                      <TextField name={`tpl-row-date-${i}`} type="date" dir="ltr" label={t(d.kind === 'item' ? `${TP}.day` : `${TP}.due`)} value={d.date} error={v(e.date)}
                        onChange={(ev: ChangeEvent<HTMLInputElement>) => setDraft(i, { date: ev.target.value })} />
                    )}
                    {d.kind === 'task' && (
                      <TextField name={`tpl-row-time-${i}`} type="time" dir="ltr" step={60} label={t(`${TP}.time`)} value={d.time} error={v(e.time)}
                        onChange={(ev: ChangeEvent<HTMLInputElement>) => setDraft(i, { time: ev.target.value })} />
                    )}
                    {d.kind === 'item' && (
                      <TextField name={`tpl-row-min-${i}`} inputMode="numeric" dir="ltr" label={t(`${TP}.minutes`)} value={d.minutes} error={v(e.minutes)}
                        onChange={(ev: ChangeEvent<HTMLInputElement>) => setDraft(i, { minutes: ev.target.value })} />
                    )}
                    {d.courseId && <span className="st-small st-muted"><bdi>{courseName(d.courseId)}</bdi></span>}
                  </li>
                );
              })}
            </ul>
            {tried && !chosen(drafts).length && <p className="st-small" role="alert">{t(`${TP}.v.noneChosen`)}</p>}
            <div><Button variant="primary" icon="check" loading={busy} disabledReason={writeReason} onClick={() => { void apply(); }} data-testid="tpl-apply">
              {t(`${TP}.apply`, { n: formatNumber(chosen(drafts).length, fmt) })}</Button></div>
          </div>
        )}
      </div>
    </Card>
  );
}
