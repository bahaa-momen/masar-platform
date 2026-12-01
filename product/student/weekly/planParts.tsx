import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, Select, TextField } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/useNow';
import { noonOf, startOfWeekKey } from '../../../src/lib/tz';
import { useAcademic } from '../courses/AcademicProvider';
import { defaultSemesterId } from '../courses/model';
import {
  AiError, aiPlan, createItem, createPlan, loadRhythm, saveLectureLadder, saveRhythm, updateCourse, updateItem,
  type AcademicData, type Course, type PlanItem, type StudyRhythm, type WeekPlan,
} from '../courses/api';
import { lectureNumbers } from '../schedule/model';
import { CourseDot, useLectureName, useWeekStart } from '../schedule/parts';
import { nextPosition, planFor } from '../planner/model';
import type { Range } from '../focus/model';
import { autoRhythm, planWeek, validateRhythm, type Suggestion } from './planner';
import { W } from './keys';
import { ladderOf } from './reviewParts';
import { parseLadder } from './reviews';
import { itemOf, planBody, type AiPlanItem } from './aiPlan';
import { useAssistantVisible } from '../assistant/visibility';
import { chatError } from '../assistant/model';
import { Rate } from '../assistant/Rate';

const FACTORS = [100, 125, 150, 200, 250, 300];

/** Her rhythm from the database (defaults until she saves one); reloads after a save. */
function useRhythm(): { rhythm: StudyRhythm | null; failed: boolean; reload: () => void } {
  const [rhythm, setRhythm] = useState<StudyRhythm | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    loadRhythm().then((r) => { if (alive) { setRhythm(r); setFailed(false); } }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [tick]);
  return { rhythm, failed, reload: () => setTick((x) => x + 1) };
}


// ------------------------------------------------------------------ the rhythm tab: courses + minutes per day

interface RowDraft { weekly: string; study: string; review: string; factor: string }

/** #app/planner/rhythm — each course's weekly rhythm (lectures a week, study day, review day, study time) and her minutes per day. */
export function RhythmTab({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason, today } = useAcademic();
  const weekStart = useWeekStart();
  const { rhythm, failed, reload } = useRhythm();
  const semId = defaultSemesterId(data.semesters, today);
  const courses = data.courses.filter((c) => c.semesterId === semId && !c.archivedAt && c.status !== 'withdrawn');
  const order = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
  const [days, setDays] = useState<string[] | null>(null);
  const [backlog, setBacklog] = useState('');
  const [rows, setRows] = useState<Record<string, RowDraft>>({});
  const currentLadder = ladderOf(data);
  const [ladderText, setLadderText] = useState(currentLadder.join(', '));
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const rowOf = (c: Course): RowDraft => ({ weekly: c.weeklyLectures == null ? '' : String(c.weeklyLectures), study: c.studyWeekday == null ? '' : String(c.studyWeekday),
    review: c.reviewWeekday == null ? '' : String(c.reviewWeekday), factor: String(c.studyFactor ?? 150) });
  useEffect(() => {
    if (!rhythm) return;
    setDays(rhythm.dayMinutes.map(String));
    setBacklog(String(rhythm.backlogMinutes));
    setRows(Object.fromEntries(courses.map((c) => [c.id, rowOf(c)])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rhythm, data.courses]);
  if (failed) return <p className="ui-field__error" role="alert">{t(`${W}.plan.loadFailed`)}</p>;
  if (!rhythm || !days) return <p className="st-small st-muted">{t(`${W}.plan.loading`)}</p>;
  const setRow = (id: string, k: keyof RowDraft, v: string) => setRows((r) => ({ ...r, [id]: { ...(r[id] as RowDraft), [k]: v } }));
  const dayOptions = [{ value: '', label: t(`${W}.plan.noDay`) }, ...order.map((d) => ({ value: String(d), label: t(`student.weekdays.long.${d}`) }))];

  const spread = () => {
    const mins = days.map((v) => Number(v) || 0);
    const auto = autoRhythm(courses.map((c) => c.id), mins, weekStart);
    setRows((r) => Object.fromEntries(courses.map((c) => {
      const a = auto.get(c.id);
      return [c.id, { ...(r[c.id] as RowDraft), study: a ? String(a.study) : '', review: a ? String(a.review) : '' }];
    })));
  };
  const save = async () => {
    if (busy || writeReason) return;
    const errs = validateRhythm({ dayMinutes: days, backlog });
    for (const c of courses) { const w = rows[c.id]?.weekly.trim() ?? ''; if (w && (!/^\d{1,2}$/.test(w) || Number(w) > 20)) errs[`weekly-${c.id}`] = 'weekly'; }
    const lad = parseLadder(ladderText);
    if ('error' in lad) errs.ladder = 'ladder';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    await act(async () => {
      await saveRhythm(rhythm.id, { dayMinutes: days.map((v) => Number(v)), backlogMinutes: Number(backlog) });
      const lad = parseLadder(ladderText);
      if ('ladder' in lad && lad.ladder.join(',') !== currentLadder.join(',')) await saveLectureLadder(data.reviewSettings, lad.ladder);
      for (const c of courses) {
        const r = rows[c.id] as RowDraft;
        const next = { weeklyLectures: r.weekly.trim() ? Number(r.weekly) : null, studyWeekday: r.study ? Number(r.study) : null, reviewWeekday: r.review ? Number(r.review) : null, studyFactor: Number(r.factor) };
        if (next.weeklyLectures !== (c.weeklyLectures ?? null) || next.studyWeekday !== (c.studyWeekday ?? null) || next.reviewWeekday !== (c.reviewWeekday ?? null) || next.studyFactor !== (c.studyFactor ?? 150)) {
          await updateCourse(c.id, next);
        }
      }
    }, t(`${W}.plan.saved`));
    setBusy(false);
    reload();
  };
  const v = (k: string | undefined) => (k ? t(`${W}.plan.v.${k}`) : undefined);

  return (
    <div className="st-stack" data-testid="rhythm-tab">
      <p className="st-small st-muted">{t(`${W}.plan.rhythmDesc`)}</p>
      <Card title={t(`${W}.plan.daysTitle`)} headingLevel={2}>
        <div className="pw-days" data-testid="rhythm-days">
          {order.map((d) => (
            <TextField key={d} name={`rhythm-day-${d}`} inputMode="numeric" dir="ltr" label={t(`student.weekdays.long.${d}`)} value={days[d]} error={v(errors[`day${d}`])}
              disabledReason={writeReason} onChange={(e: ChangeEvent<HTMLInputElement>) => { const next = [...days]; next[d] = e.target.value; setDays(next); }} />
          ))}
        </div>
        <TextField name="rhythm-backlog" inputMode="numeric" dir="ltr" label={t(`${W}.plan.backlog`)} hint={t(`${W}.plan.backlogHint`)} value={backlog} error={v(errors.backlog)}
          disabledReason={writeReason} onChange={(e: ChangeEvent<HTMLInputElement>) => setBacklog(e.target.value)} />
      </Card>
      <Card title={t(`${W}.review.ladderTitle`)} headingLevel={2}>
        <TextField name="rhythm-ladder" dir="ltr" label={t(`${W}.review.ladder`)} hint={t(`${W}.review.ladderHint`)} value={ladderText} error={v(errors.ladder)}
          disabledReason={writeReason} onChange={(e: ChangeEvent<HTMLInputElement>) => setLadderText(e.target.value)} />
      </Card>
      <Card title={t(`${W}.plan.coursesTitle`)} headingLevel={2}>
        {courses.length === 0 ? <p className="st-small st-muted">{t(`${W}.plan.noCourses`)}</p> : (
          <ul className="pw-rows" data-testid="rhythm-courses">
            {courses.map((c) => {
              const r = rows[c.id] ?? rowOf(c);
              return (
                <li key={c.id} className="pw-rhythm" data-course={c.id}>
                  <CourseDot c={c} />
                  <div className="pw-rhythm__fields">
                    <TextField name={`rhythm-weekly-${c.id}`} inputMode="numeric" dir="ltr" label={t(`${W}.plan.weekly`)} value={r.weekly} error={v(errors[`weekly-${c.id}`])}
                      disabledReason={writeReason} onChange={(e: ChangeEvent<HTMLInputElement>) => setRow(c.id, 'weekly', e.target.value)} />
                    <Select name={`rhythm-study-${c.id}`} label={t(`${W}.plan.studyDay`)} value={r.study} options={dayOptions} disabledReason={writeReason}
                      onChange={(e: ChangeEvent<HTMLSelectElement>) => setRow(c.id, 'study', e.target.value)} />
                    <Select name={`rhythm-review-${c.id}`} label={t(`${W}.plan.reviewDay`)} value={r.review} options={dayOptions} disabledReason={writeReason}
                      onChange={(e: ChangeEvent<HTMLSelectElement>) => setRow(c.id, 'review', e.target.value)} />
                    <Select name={`rhythm-factor-${c.id}`} label={t(`${W}.plan.factor`)} value={r.factor} disabledReason={writeReason}
                      options={FACTORS.map((f) => ({ value: String(f), label: t(`${W}.plan.factorN`, { n: formatNumber(f, fmt) }) }))}
                      onChange={(e: ChangeEvent<HTMLSelectElement>) => setRow(c.id, 'factor', e.target.value)} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="pc-actions">
          <Button icon="spark" disabledReason={writeReason ?? (courses.length ? undefined : t(`${W}.plan.noCourses`))} onClick={spread} data-testid="rhythm-spread">{t(`${W}.plan.spread`)}</Button>
          <Button variant="primary" icon="check" loading={busy} disabledReason={writeReason} onClick={() => { void save(); }} data-testid="rhythm-save">{t(`${W}.plan.save`)}</Button>
        </div>
        <p className="st-small st-muted">{t(`${W}.plan.spreadHint`)}</p>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ the week draft (W-4 a)

/** "Suggest my week": a draft of plan items she accepts in full or item by item (and may move to another day). */
export function WeekDraftButton({ data, week }: { data: AcademicData; week: Range }) {
  const { t } = useApp();
  const { writeReason, today } = useAcademic();
  const [open, setOpen] = useState(false);
  const over = week.to < today;
  return (
    <>
      <Button icon="spark" disabledReason={writeReason ?? (over ? t(`${W}.plan.weekOver`) : undefined)} onClick={() => setOpen(true)} data-testid="week-suggest">{t(`${W}.plan.suggest`)}</Button>
      {open && <WeekDraft data={data} week={week} onClose={() => setOpen(false)} />}
    </>
  );
}

function WeekDraft({ data, week, onClose }: { data: AcademicData; week: Range; onClose: () => void }) {
  const { t, fmt, settings } = useApp();
  const { act, writeReason, today } = useAcademic();
  const weekStart = useWeekStart();
  const now = useNow(60000);
  const lectureName = useLectureName();
  const numbers = useMemo(() => lectureNumbers(data.lectures), [data.lectures]);
  const { rhythm, failed } = useRhythm();
  const semId = defaultSemesterId(data.semesters, today);
  const draft = useMemo(() => (rhythm && semId ? planWeek({
    from: week.from, to: week.to, today, now, timeZone: settings.timeZone, courses: data.courses, semesterId: semId,
    lectures: data.lectures, items: data.items, exams: data.exams, rhythm, ladder: ladderOf(data),
  }) : null), [rhythm, semId, week.from, week.to, today, now, settings.timeZone, data]);
  const [picked, setPicked] = useState<Record<string, { on: boolean; day: string }>>({});
  const [busy, setBusy] = useState(false);
  // 14I: the assistant's arrangement of the week (null = the rule-based draft)
  const aiOn = useAssistantVisible() === true;
  const [ai, setAi] = useState<{ items: AiPlanItem[]; advice: string; id: string } | null>(null);
  const [aiNote, setAiNote] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState<string | null>(null);
  const stopper = useRef<AbortController | null>(null);
  useEffect(() => {
    if (draft && !ai) setPicked(Object.fromEntries(draft.suggestions.map((s) => [s.key, { on: true, day: s.day }])));
  }, [draft, ai]);
  const course = (id: string) => data.courses.find((c) => c.id === id);
  const name = (s: Pick<Suggestion, 'lectureId' | 'courseId' | 'kind' | 'reason'>) => {
    const l = s.lectureId ? data.lectures.find((x) => x.id === s.lectureId) : undefined;
    const c = course(s.courseId)?.name ?? '';
    if (l) return t(`${W}.plan.kind.${s.kind}`, { what: `${c} · ${lectureName(l, numbers.get(l.id))}` });
    return t(s.reason === 'review' ? `${W}.plan.reviewTitle` : `${W}.plan.expectedTitle`, { course: c });
  };
  const openDays = draft ? draft.days.filter((d) => d.day >= today).map((d) => d.day) : [];
  const chosen = draft && !ai ? draft.suggestions.filter((s) => picked[s.key]?.on) : [];
  const aiKey = (i: number) => `ai:${i}`;
  const aiChosen = ai ? ai.items.map((a, i) => ({ a, i })).filter(({ i }) => picked[aiKey(i)]?.on) : [];
  const count = ai ? aiChosen.length : chosen.length;
  const aiName = (a: AiPlanItem): string => {
    if (a.ref.startsWith('task:') || a.ref.startsWith('exam:')) {
      const c = a.ref.startsWith('exam:') ? course(data.exams.find((e) => `exam:${e.id}` === a.ref)?.courseId ?? '')?.name : course(data.tasks.find((x) => `task:${x.id}` === a.ref)?.courseId ?? '')?.name;
      return c ? `${c} · ${a.title}` : a.title;
    }
    const c = draft ? [...draft.suggestions, ...draft.unplaced].find((x) => x.key === a.ref) : undefined;
    return c ? name(c) : a.title;
  };
  const arrange = async () => {
    if (!draft || aiBusy) return;
    setAiBusy(true); setAiErr(null);
    const ctrl = new AbortController(); stopper.current = ctrl;
    try {
      const body = planBody({ draft, today, to: week.to, timeZone: settings.timeZone, note: aiNote, courses: data.courses, lectures: data.lectures, exams: data.exams, tasks: data.tasks, label: name });
      const r = await aiPlan({ ...body, lang: settings.language === 'en' ? 'en' : 'ar' }, ctrl.signal);
      setAi({ ...r, id: `plan-${Date.now().toString(36)}` });
      setPicked(Object.fromEntries(r.items.map((a, i) => [aiKey(i), { on: true, day: a.day }])));
    } catch (e) { setAiErr(e instanceof AiError ? e.code : 'failed'); } finally { setAiBusy(false); stopper.current = null; }
  };

  const accept = async () => {
    if (!draft || busy || writeReason) return;
    setBusy(true);
    const code = await act(async () => {
      for (const id of draft.stale) await updateItem(id, { status: 'carried' });
      const plans: WeekPlan[] = [...data.plans];
      const added: PlanItem[] = [];
      for (const s of chosen) {
        const day = picked[s.key]?.day ?? s.day;
        let p = planFor(plans, day);
        if (!p) { p = await createPlan(startOfWeekKey(day, weekStart)); plans.push(p); }
        const title = s.lectureId ? '' : name(s).slice(0, 200);
        added.push(await createItem(p.id, {
          day, courseId: s.courseId, lectureId: s.lectureId, taskId: null, examId: null, title, plannedMinutes: s.minutes,
          position: nextPosition([...data.items, ...added], day), kind: s.kind, origin: 'suggested',
        }));
      }
      for (const { a, i } of aiChosen) {
        const it = itemOf({ ...a, day: picked[aiKey(i)]?.day ?? a.day }, { draft, exams: data.exams, tasks: data.tasks, label: name });
        if (!it) continue;
        let p = planFor(plans, it.day);
        if (!p) { p = await createPlan(startOfWeekKey(it.day, weekStart)); plans.push(p); }
        added.push(await createItem(p.id, { ...it, position: nextPosition([...data.items, ...added], it.day), origin: 'suggested' }));
      }
    }, t(`${W}.plan.added`, { n: formatNumber(count, fmt) }));
    setBusy(false);
    if (!code) onClose();
  };

  return (
    <Modal open onClose={onClose} title={t(`${W}.plan.draftTitle`)}
      footer={<>
        <Button onClick={onClose}>{t('product.student.lectures.form.cancel')}</Button>
        <Button variant="primary" icon="check" loading={busy} disabledReason={writeReason ?? (aiBusy ? t(`${W}.ai.busy`) : draft && (count || draft.stale.length) ? undefined : t(`${W}.plan.nothing`))}
          onClick={() => { void accept(); }} data-testid="draft-accept">{t(`${W}.plan.accept`, { n: formatNumber(count, fmt) })}</Button>
      </>}>
      <div className="st-stack" data-testid="week-draft">
        {failed && <p className="ui-field__error" role="alert">{t(`${W}.plan.loadFailed`)}</p>}
        {!draft && !failed && <p className="st-small st-muted">{t(`${W}.plan.loading`)}</p>}
        {draft && (
          <>
            <p className="st-small st-muted">{t(`${W}.plan.draftDesc`)}</p>
            {draft.stale.length > 0 && <p className="pc-banner" role="note" data-testid="draft-stale" data-n={draft.stale.length}><Icon name="arrowNext" size={16} /> {t(`${W}.plan.stale`, { n: formatNumber(draft.stale.length, fmt) })}</p>}
            {aiOn && (
              <div className="pw-ai" data-testid="ai-plan" data-state={ai ? 'done' : aiBusy ? 'busy' : 'idle'}>
                <p className="pw-ai__title"><span aria-hidden="true">✨</span> {t(`${W}.ai.title`)}</p>
                <p className="st-small st-muted">{t(`${W}.ai.desc`)}</p>
                <TextField name="ai-plan-note" label={t(`${W}.ai.note`)} hint={t(`${W}.ai.noteHint`)} value={aiNote} maxLength={500}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setAiNote(e.target.value)} data-testid="ai-plan-note" />
                <div className="pc-actions">
                  {aiBusy ? <Button onClick={() => stopper.current?.abort()} data-testid="ai-plan-stop">{t(`${W}.ai.stop`)}</Button>
                    : <Button variant={ai ? 'secondary' : 'primary'} icon="spark" disabledReason={writeReason} onClick={() => { void arrange(); }} data-testid="ai-plan-go">{t(ai ? `${W}.ai.again` : `${W}.ai.go`)}</Button>}
                  {ai && !aiBusy && <Button variant="ghost" onClick={() => setAi(null)} data-testid="ai-plan-back">{t(`${W}.ai.back`)}</Button>}
                </div>
                {aiBusy && <p className="st-small" role="status">{t(`${W}.ai.busy`)}</p>}
                <p className="st-small st-muted">{t(`${W}.ai.cost`)}</p>
                {aiErr && <p className="ui-field__error" role="alert" data-testid="ai-plan-error" data-code={aiErr}>{aiErr === 'failed' ? t(`${W}.ai.failed`) : aiErr === 'provider_format' ? t(`${W}.ai.format`) : t(`product.student.assistant.chat.errors.${chatError(aiErr)}`)}</p>}
                {ai?.advice && <p className="pw-ai__advice" data-testid="ai-plan-advice">{ai.advice}</p>}
                {ai && <Rate feature="plan" target={ai.id} />}
              </div>
            )}
            {ai ? (
              <ul className="pw-preview" data-testid="ai-plan-list">
                {ai.items.map((a, i) => {
                  const pk = picked[aiKey(i)] ?? { on: true, day: a.day };
                  return (
                    <li key={aiKey(i)} className="pw-prev pw-prev--ai" data-ref={a.ref} data-day={pk.day} data-minutes={a.minutes}>
                      <Checkbox name={`ai-on-${i}`} label={aiName(a)} checked={pk.on}
                        onChange={(e: ChangeEvent<HTMLInputElement>) => setPicked((x) => ({ ...x, [aiKey(i)]: { ...pk, on: e.target.checked } }))} />
                      <span className="st-small">{t(`${W}.plan.minutes`, { n: formatNumber(a.minutes, fmt) })}</span>
                      <Badge tone={a.ref.startsWith('exam:') ? 'warning' : a.ref.startsWith('task:') ? 'gold' : 'brand'}>{t(`${W}.ai.kind.${a.ref.startsWith('exam:') ? 'exam' : a.ref.startsWith('task:') ? 'task' : 'study'}`)}</Badge>
                      <Select name={`ai-day-${i}`} label={t(`${W}.plan.day`)} className="ps-sr-label" value={pk.day}
                        options={openDays.map((d) => ({ value: d, label: formatDate(noonOf(d, settings.timeZone), fmt, 'short') }))}
                        onChange={(e: ChangeEvent<HTMLSelectElement>) => setPicked((x) => ({ ...x, [aiKey(i)]: { ...pk, day: e.target.value } }))} />
                      {a.why && <span className="pw-prev__why st-small st-muted">{a.why}</span>}
                    </li>
                  );
                })}
              </ul>
            ) : draft.suggestions.length === 0 ? <p className="st-small" data-testid="draft-empty">{t(`${W}.plan.empty`)}</p> : (
              <ul className="pw-preview" data-testid="draft-list">
                {draft.suggestions.map((s) => {
                  const pk = picked[s.key] ?? { on: true, day: s.day };
                  return (
                    <li key={s.key} className="pw-prev" data-key={s.key} data-kind={s.kind} data-reason={s.reason} data-day={pk.day} data-minutes={s.minutes} data-lecture={s.lectureId ?? ''}>
                      <Checkbox name={`draft-on-${s.key}`} label={name(s)} checked={pk.on}
                        onChange={(e: ChangeEvent<HTMLInputElement>) => setPicked((x) => ({ ...x, [s.key]: { ...pk, on: e.target.checked } }))} />
                      <span className="st-small">{t(`${W}.plan.minutes`, { n: formatNumber(s.minutes, fmt) })}</span>
                      <Badge tone={s.reason === 'backlog' ? 'warning' : s.reason === 'review' ? 'gold' : 'brand'}>{t(`${W}.plan.reason.${s.reason}`)}</Badge>
                      <Select name={`draft-day-${s.key}`} label={t(`${W}.plan.day`)} className="ps-sr-label" value={pk.day}
                        options={openDays.map((d) => ({ value: d, label: formatDate(noonOf(d, settings.timeZone), fmt, 'short') }))}
                        onChange={(e: ChangeEvent<HTMLSelectElement>) => setPicked((x) => ({ ...x, [s.key]: { ...pk, day: e.target.value } }))} />
                    </li>
                  );
                })}
              </ul>
            )}
            {!ai && draft.unplaced.length > 0 && (
              <div className="ps-warn" data-testid="draft-unplaced" data-n={draft.unplaced.length}>
                <strong>{t(`${W}.plan.unplacedTitle`)}</strong>
                <ul className="st-list">
                  {draft.unplaced.map((u) => <li key={u.key} className="st-small" data-key={u.key} data-why={u.why}>{name(u)} — {t(`${W}.plan.minutes`, { n: formatNumber(u.minutes, fmt) })} · {t(`${W}.plan.why.${u.why}`)}</li>)}
                </ul>
              </div>
            )}
            <ul className="pw-rows" data-testid="draft-days" aria-label={t(`${W}.plan.daysRoom`)}>
              {draft.days.filter((d) => d.day >= today).map((d) => (
                <li key={d.day} className="pw-row st-small" data-day={d.day} data-capacity={d.capacity} data-left={d.capacity - d.fixed - d.planned - d.suggested}>
                  <span>{formatDate(noonOf(d.day, settings.timeZone), fmt, 'short')}</span>
                  <span>{t(`${W}.plan.room`, { cap: formatNumber(d.capacity, fmt), fixed: formatNumber(d.fixed, fmt), planned: formatNumber(d.planned + d.suggested, fmt) })}</span>
                </li>
              ))}
            </ul>
            <p className="st-small st-muted">{t(`${W}.plan.how`)}</p>
          </>
        )}
      </div>
    </Modal>
  );
}

/** "Suggested" / "watch" / "study" / "review" next to an item that came from a draft. */
export function ItemKindBadge({ i }: { i: Pick<PlanItem, 'kind' | 'origin'> }) {
  const { t } = useApp();
  if (!i.kind || i.kind === 'general') return null;
  return <span className="ps-delivery" data-testid="item-kind" data-kind={i.kind}><Badge tone="neutral">{t(`${W}.plan.itemKind.${i.kind}`)}</Badge></span>;
}
