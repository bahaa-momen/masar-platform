import { useEffect, useMemo, useState } from 'react';
import { HelpLink } from '../help/HelpPage';
import type { ChangeEvent, ReactNode } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Select, TextField } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { PageHeader } from '../../../src/features/app/common';
import { RoutedTabs } from '../../../src/features/app/RoutedTabs';
import { appHref } from '../../../src/features/app/nav';
import { AcademicProvider, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate, ConfirmDelete, formatCredits } from '../courses/parts';
import { defaultSemesterId } from '../courses/model';
import {
  createScenario, deleteScenario, deleteSystem, updateScenario, updateSemester, updateSystem,
  type AcademicData, type GradingSystem, type GradingSystemInput, type Semester,
} from '../courses/api';
import { HowComputed } from '../schedule/parts';
import {
  TEMPLATES, average, cumulative, cumulativeTargetParts, defaultSystem, scaleMax, semesterLines, semesterTargetParts, sortedBoundaries,
  systemFor, targetFor, targetNeed, templateSystem, validPercent, type Average, type TemplateId,
} from './model';
import { G, OutcomeBadge, SystemForm, TargetForm, TargetLine, useNum, useScaleText, useSystemLine } from './parts';

const TABS = ['overview', 'systems', 'scenarios'] as const;
type Tab = (typeof TABS)[number];

/**
 * Phase 5A — grades and GPA (§16): #app/grades (semester and cumulative averages, targets, the
 * semester's courses, history), #app/grades/systems (the student's grading systems),
 * #app/grades/scenarios ("what if", saved by name). Every number explains how it was computed;
 * estimates are labelled and never shown as official results.
 */
export function ProductGrades({ rest }: { rest: string[] }) {
  return (
    <AcademicProvider>
      <div className="st-page" data-page="grades" data-testid="product-grades">
        <AcademicGate>{(data) => <GradesPages rest={rest} data={data} />}</AcademicGate>
      </div>
    </AcademicProvider>
  );
}

function GradesPages({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t } = useApp();
  const { today } = useAcademic();
  const tab: Tab = (TABS as readonly string[]).includes(rest[0] ?? '') ? (rest[0] as Tab) : 'overview';
  const [semId, setSemId] = useState<string | null>(() => defaultSemesterId(data.semesters, today));
  const sem = data.semesters.find((s) => s.id === semId) ?? data.semesters.find((s) => s.id === defaultSemesterId(data.semesters, today)) ?? null;
  const semPicker = sem && data.semesters.length > 1 ? (
    <div className="st-filters">
      <Select name="grades-semester" label={t(`${G}.semester`)} value={sem.id} onChange={(e: ChangeEvent<HTMLSelectElement>) => setSemId(e.target.value)}
        options={[...data.semesters].sort((a, b) => b.startsOn.localeCompare(a.startsOn)).map((s) => ({ value: s.id, label: s.name }))} />
    </div>
  ) : null;
  const needSem = (node: ReactNode) => (sem ? <>{semPicker}{node}</> : (
    <EmptyState icon="grad" title={t(`${G}.noSemester.title`)} description={t(`${G}.noSemester.desc`)}
      action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('courses', 'semesters')}><span className="ui-btn__label">{t(`${G}.noSemester.action`)}</span></a>} />
  ));
  const needSystem = (node: ReactNode) => (data.systems.length ? node : (
    <EmptyState icon="chart" title={t(`${G}.noSystem.title`)} description={t(`${G}.noSystem.desc`)}
      action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('grades', 'systems')}><span className="ui-btn__label">{t(`${G}.noSystem.action`)}</span></a>} />
  ));
  return (
    <>
      <PageHeader title={t('student.nav.grades')} description={<>{t(`${G}.desc`)} <HelpLink topic="grades" /></>} />
      <p className="gr-disclaimer" role="note" data-testid="grades-disclaimer"><Icon name="info" size={16} /> {t(`${G}.disclaimer`)}</p>
      <RoutedTabs label={t(`${G}.tabs.label`)} selected={tab} hrefFor={(id) => (id === 'overview' ? appHref('grades') : appHref('grades', id))}
        items={[
          { id: 'overview', label: t(`${G}.tabs.overview`), content: needSystem(needSem(sem && <Overview data={data} sem={sem} />)) },
          { id: 'systems', label: t(`${G}.tabs.systems`), content: <SystemsTab data={data} /> },
          { id: 'scenarios', label: t(`${G}.tabs.scenarios`), content: needSystem(needSem(sem && <ScenariosTab data={data} sem={sem} />)) },
        ]} />
    </>
  );
}

// ------------------------------------------------------------------ overview

function useAverageNote() {
  const { t } = useApp();
  return (a: Average) => (a.value === null ? t(`${G}.avg.none`) : a.estimated ? t(`${G}.avg.estimated`) : t(`${G}.avg.official`));
}

function Overview({ data, sem }: { data: AcademicData; sem: Semester }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const scale = useScaleText();
  const n = useNum();
  const note = useAverageNote();
  const [targetOpen, setTargetOpen] = useState<'semester' | 'cumulative' | null>(null);
  const sys = systemFor(sem, data.systems);
  const def = defaultSystem(data.systems);
  const lines = semesterLines(data, sem.id, sys);
  const avg = average(lines);
  const cu = cumulative(data);
  const semTarget = targetFor(data.targets, sem.id);
  const cuTarget = targetFor(data.targets, null);
  const semParts = semesterTargetParts(lines);
  const cuParts = cumulativeTargetParts(data);
  const history = [...data.semesters].sort((a, b) => a.startsOn.localeCompare(b.startsOn))
    .map((s) => { const sy = systemFor(s, data.systems); return { s, sy, a: average(semesterLines(data, s.id, sy)) }; })
    .filter((h) => h.a.counted.length || h.a.missing.length);
  const missingText = (avg.missing.length ? t(`${G}.avg.missingList`, { names: avg.missing.map((l) => l.course.name).join(t('student.common.listSep')) }) : '');
  return (
    <div className="st-stack" data-testid="grades-overview">
      <div className="st-grid">
        <Card title={t(`${G}.avg.semesterTitle`, { name: sem.name })} headingLevel={2}>
          <div className="st-stack" data-testid="grades-semester" data-value={avg.value ?? ''} data-estimated={String(avg.estimated)}>
            <p className="gr-big num">{scale(avg.value, sys)}</p>
            <p className="st-small">{note(avg)}{avg.value !== null && <> · {t(`${G}.avg.credits`, { h: formatCredits(avg.credits, fmt) })}</>}</p>
            {missingText && <p className="st-small st-muted" data-testid="grades-missing">{missingText}</p>}
            {sys && (
              <Select name="semester-system" label={t(`${G}.avg.system`)} value={sem.gradingSystemId ?? ''} disabledReason={writeReason}
                placeholder={def ? t(`${G}.avg.useDefault`, { name: def.name }) : t(`${G}.avg.noDefault`)}
                options={data.systems.map((s) => ({ value: s.id, label: s.name }))}
                onChange={(e: ChangeEvent<HTMLSelectElement>) => { void act(() => updateSemester(sem.id, { gradingSystemId: e.target.value || null }), t(`${G}.toast.semesterSystem`)); }} />
            )}
            <HowComputed text={t(`${G}.avg.howSemester`)} />
          </div>
        </Card>
        <Card title={t(`${G}.avg.cumulativeTitle`)} headingLevel={2}>
          <div className="st-stack" data-testid="grades-cumulative" data-status={cu.status} data-value={cu.value ?? ''}>
            {cu.status === 'noDefault' && <p className="st-small">{t(`${G}.avg.cuNoDefault`)} <a href={appHref('grades', 'systems')}>{t(`${G}.avg.toSystems`)}</a></p>}
            {cu.status === 'needsRetakeRule' && <p className="st-small gr-warn">{t(`${G}.avg.cuRetake`)} <a href={appHref('grades', 'systems')}>{t(`${G}.avg.toSystems`)}</a></p>}
            {cu.status === 'ok' && def && <>
              <p className="gr-big num">{scale(cu.value, def)}</p>
              <p className="st-small">{cu.value === null ? t(`${G}.avg.none`) : cu.estimated ? t(`${G}.avg.estimated`) : t(`${G}.avg.official`)}
                {cu.value !== null && <> · {t(`${G}.avg.credits`, { h: formatCredits(cu.credits, fmt) })}</>}</p>
              {cu.prior && <p className="st-small st-muted">{t(`${G}.avg.prior`, { h: n(cu.prior.hours), v: scale(cu.prior.value, def) })}</p>}
              {cu.replaced.length > 0 && <p className="st-small st-muted">{t(`${G}.avg.replaced`, { names: cu.replaced.map((c) => c.name).join(t('student.common.listSep')) })}</p>}
              {cu.otherScale.length > 0 && <p className="st-small st-muted" data-testid="grades-other-scale">{t(`${G}.avg.otherScale`, { names: cu.otherScale.map((s) => s.name).join(t('student.common.listSep')) })}</p>}
            </>}
            <HowComputed text={t(`${G}.avg.howCumulative`)} />
          </div>
        </Card>
        <Card title={t(`${G}.target.title`)} headingLevel={2}>
          <div className="st-stack" data-testid="grades-targets">
            {sys && (
              <div className="st-stack" data-target="semester">
                <p><strong>{t(`${G}.target.semester`)}:</strong> {semTarget ? scale(semTarget.target, sys) : <span className="st-muted">{t(`${G}.target.none`)}</span>}</p>
                {semTarget && <TargetLine need={targetNeed(semTarget.target, semParts.known, semParts.remaining, scaleMax(sys))} sys={sys} />}
                <div><Button size="sm" icon={semTarget ? 'edit' : 'plus'} disabledReason={writeReason} onClick={() => setTargetOpen('semester')} data-testid="set-semester-target">
                  {t(semTarget ? `${G}.target.edit` : `${G}.target.set`)}</Button></div>
              </div>
            )}
            {def && (
              <div className="st-stack" data-target="cumulative">
                <p><strong>{t(`${G}.target.cumulative`)}:</strong> {cuTarget ? scale(cuTarget.target, def) : <span className="st-muted">{t(`${G}.target.none`)}</span>}</p>
                {cuTarget && <TargetLine need={cuParts ? targetNeed(cuTarget.target, cuParts.known, cuParts.remaining, scaleMax(def)) : null} sys={def} />}
                <div><Button size="sm" icon={cuTarget ? 'edit' : 'plus'} disabledReason={writeReason} onClick={() => setTargetOpen('cumulative')} data-testid="set-cumulative-target">
                  {t(cuTarget ? `${G}.target.edit` : `${G}.target.set`)}</Button></div>
              </div>
            )}
            <HowComputed text={t(`${G}.target.how`)} />
          </div>
        </Card>
      </div>
      <section className="st-stack" aria-labelledby="gr-courses">
        <h2 id="gr-courses" className="st-section__title">{t(`${G}.courses.title`, { name: sem.name })}</h2>
        {lines.length === 0 ? <p className="st-small st-muted">{t(`${G}.courses.none`)}</p> : (
          <div className="ui-table-wrap" role="region" aria-labelledby="gr-courses" tabIndex={0}>
            <table className="ui-table" data-testid="grades-courses">
              <thead><tr>
                <th scope="col">{t(`${G}.courses.course`)}</th><th scope="col" className="is-end">{t(`${G}.courses.credits`)}</th>
                <th scope="col" className="is-end">{t(`${G}.courses.percent`)}</th><th scope="col">{t(`${G}.courses.letter`)}</th>
                <th scope="col" className="is-end">{t(`${G}.courses.value`)}</th><th scope="col">{t(`${G}.courses.source`)}</th>
              </tr></thead>
              <tbody>
                {lines.map((l) => {
                  const o = l.outcome;
                  const has = o.kind === 'official' || o.kind === 'estimate';
                  return (
                    <tr key={l.course.id} data-course={l.course.id} data-kind={o.kind}>
                      <td><a href={appHref('courses', l.course.id, 'grades')}>{l.course.name}</a></td>
                      <td className="is-end num">{formatCredits(l.credits, fmt)}</td>
                      <td className="is-end num">{has && o.percent !== null ? n(o.percent) : '—'}</td>
                      <td>{has && o.letter ? <bdi dir="ltr">{o.letter}</bdi> : '—'}</td>
                      <td className="is-end num" data-testid="course-value">{has ? n(o.value) : '—'}</td>
                      <td><OutcomeBadge o={o} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {history.length > 0 && (
        <Card title={t(`${G}.history.title`)} headingLevel={2}>
          <ul className="st-plain st-stack" data-testid="grades-history">
            {history.map(({ s, sy, a }) => (
              <li key={s.id} className="gr-history" data-semester={s.id}>
                <span>{s.name}</span>
                <span className="num"><strong>{scale(a.value, sy)}</strong> {a.estimated && <Badge tone="gold">{t(`${G}.kind.estimate`)}</Badge>}</span>
                <span className="st-small st-muted">{sy ? sy.name : t(`${G}.history.noSystem`)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {sys && <TargetForm open={targetOpen === 'semester'} onClose={() => setTargetOpen(null)} semesterId={sem.id} existing={semTarget} sys={sys} title={t(`${G}.target.semesterTitle`, { name: sem.name })} />}
      {def && <TargetForm open={targetOpen === 'cumulative'} onClose={() => setTargetOpen(null)} semesterId={null} existing={cuTarget} sys={def} title={t(`${G}.target.cumulativeTitle`)} />}
    </div>
  );
}

// ------------------------------------------------------------------ systems

function SystemsTab({ data }: { data: AcademicData }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const line = useSystemLine();
  const n = useNum();
  const [form, setForm] = useState<{ start?: GradingSystemInput; system?: GradingSystem } | null>(null);
  const [deleting, setDeleting] = useState<GradingSystem | null>(null);
  const full = data.systems.length >= 20;
  const startFrom = (id: TemplateId) => {
    const s = templateSystem(id, t(`${G}.templates.${id}.name`));
    setForm({ start: { ...s, isDefault: data.systems.length === 0 } });
  };
  return (
    <div className="st-stack" data-testid="grades-systems">
      <Card title={t(`${G}.templates.title`)} headingLevel={2}>
        <p className="st-small">{t(`${G}.templates.note`)}</p>
        <div className="gr-templates">
          {TEMPLATES.map((id) => (
            <Button key={id} icon="plus" disabledReason={writeReason ?? (full ? t(`${G}.v.tooManySystems`) : undefined)} onClick={() => startFrom(id)} data-testid={`template-${id}`}>
              {t(`${G}.templates.${id}.label`)}
            </Button>
          ))}
        </div>
      </Card>
      {data.systems.length === 0 ? (
        <EmptyState icon="chart" title={t(`${G}.noSystem.title`)} description={t(`${G}.noSystem.descSystems`)} />
      ) : data.systems.map((s) => (
        <section key={s.id} className="ui-card st-stack" data-system={s.id} aria-labelledby={`sys-${s.id}`}>
          <div className="gr-head">
            <h2 id={`sys-${s.id}`} className="pc-card__title">{s.name}</h2>
            <span className="pc-badges">{s.isDefault && <Badge tone="gold">{t(`${G}.system.default`)}</Badge>}<Badge tone="neutral">{line(s)}</Badge></span>
          </div>
          {s.boundaries.length > 0 ? (
            <div className="ui-table-wrap" role="region" aria-label={t(`${G}.system.boundariesOf`, { name: s.name })} tabIndex={0}>
              <table className="ui-table gr-btable">
                <thead><tr><th scope="col">{t(`${G}.system.letter`)}</th><th scope="col" className="is-end">{t(`${G}.system.from`)}</th>
                  {s.kind === 'points' && <th scope="col" className="is-end">{t(`${G}.system.points`)}</th>}</tr></thead>
                <tbody>{sortedBoundaries(s).map((b) => (
                  <tr key={b.letter}><td><bdi dir="ltr">{b.letter}</bdi></td><td className="is-end num">{t(`${G}.percentValue`, { v: n(b.min) })}</td>
                    {s.kind === 'points' && <td className="is-end num">{b.points === null ? '—' : n(b.points, 3)}</td>}</tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="st-small st-muted">{t(`${G}.system.noLetters`)}</p>}
          <dl className="st-dl st-small">
            <dt>{t(`${G}.system.rounding`)}</dt><dd>{t(`${G}.system.round.${s.rounding}`)}</dd>
            <dt>{t(`${G}.system.retake`)}</dt><dd>{s.retake ? t(s.retake === 'replace' ? `${G}.system.retakeReplace` : `${G}.system.retakeAll`) : t(`${G}.system.retakeNone`)}</dd>
            <dt>{t(`${G}.system.prior`)}</dt><dd>{s.priorHours !== null && s.priorValue !== null ? t(`${G}.system.priorLine`, { h: n(s.priorHours, 1), v: n(s.priorValue, 3) }) : t(`${G}.system.priorNone`)}</dd>
            <dt>{t(`${G}.system.usedBy`)}</dt><dd>{(() => {
              const used = data.semesters.filter((x) => systemFor(x, data.systems)?.id === s.id);
              return used.length ? used.map((x) => x.name).join(t('student.common.listSep')) : t(`${G}.system.unused`);
            })()}</dd>
          </dl>
          <div className="pc-actions">
            <Button size="sm" icon="edit" disabledReason={writeReason} onClick={() => setForm({ system: s })} data-testid="edit-system">{t(`${G}.system.edit`)}</Button>
            {!s.isDefault && <Button size="sm" icon="star" disabledReason={writeReason} onClick={() => { void act(() => updateSystem(s.id, { isDefault: true }), t(`${G}.toast.defaultSet`)); }} data-testid="default-system">
              {t(`${G}.system.makeDefault`)}</Button>}
            <Button size="sm" icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDeleting(s)} data-testid="delete-system">{t(`${G}.system.delete`)}</Button>
          </div>
        </section>
      ))}
      <SystemForm open={form !== null} onClose={() => setForm(null)} start={form?.start} system={form?.system} />
      <ConfirmDelete open={deleting !== null} onClose={() => setDeleting(null)} needsTick={false}
        title={t(`${G}.system.deleteTitle`, { name: deleting?.name ?? '' })} description={t(`${G}.system.deleteDesc`)}
        onConfirm={async () => !(deleting && await act(() => deleteSystem(deleting.id), t(`${G}.toast.systemDeleted`)))} />
    </div>
  );
}

// ------------------------------------------------------------------ scenarios (Q-28 a)

function ScenariosTab({ data, sem }: { data: AcademicData; sem: Semester }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const scale = useScaleText();
  const n = useNum();
  const sys = systemFor(sem, data.systems);
  const def = defaultSystem(data.systems);
  const base = useMemo(() => semesterLines(data, sem.id, sys), [data, sem.id, sys]);
  const counted = base.filter((l) => l.outcome.kind !== 'notCounted');
  const saved = data.scenarios.filter((s) => s.semesterId === sem.id).sort((a, b) => a.name.localeCompare(b.name));
  const [values, setValues] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState<string>('');
  const [name, setName] = useState('');
  const [nameErr, setNameErr] = useState<string | undefined>();
  const [deleting, setDeleting] = useState(false);
  const fromCurrent = () => Object.fromEntries(counted.map((l) => [l.course.id,
    (l.outcome.kind === 'official' || l.outcome.kind === 'estimate') && l.outcome.percent !== null ? String(l.outcome.percent) : '']));
  useEffect(() => { setValues(fromCurrent()); setLoaded(''); setName(''); }, [sem.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const scores: Record<string, number> = {};
  const bad: string[] = [];
  for (const [k, v] of Object.entries(values)) { if (!v.trim()) continue; const p = validPercent(v); if (p === null) bad.push(k); else scores[k] = p; }
  const avg = average(semesterLines(data, sem.id, sys, scores));
  const cu = cumulative(data, { semesterId: sem.id, scores });
  const load = (id: string) => {
    setLoaded(id);
    const s = saved.find((x) => x.id === id);
    if (!s) { setValues(fromCurrent()); setName(''); return; }
    setValues(Object.fromEntries(counted.map((l) => [l.course.id, s.scores[l.course.id] !== undefined ? String(s.scores[l.course.id]) : ''])));
    setName(s.name);
  };
  const save = async (asNew: boolean) => {
    if (writeReason) return;
    const nm = name.trim();
    if (!nm || nm.length > 80) { setNameErr(t(`${G}.v.${nm ? 'tooLong' : 'required'}`)); return; }
    if (bad.length) return;
    setNameErr(undefined);
    await act(async () => {
      if (!asNew && loaded) await updateScenario(loaded, { name: nm, scores });
      else { const s = await createScenario(sem.id, nm, scores); setLoaded(s.id); }
    }, t(`${G}.toast.scenarioSaved`));
  };
  if (!sys) return <p className="st-small">{t(`${G}.course.noSystem`)} <a href={appHref('grades', 'systems')}>{t(`${G}.course.addSystem`)}</a></p>;
  return (
    <div className="st-stack" data-testid="grades-scenarios">
      <p className="gr-disclaimer" role="note"><Icon name="info" size={16} /> {t(`${G}.scenario.note`)}</p>
      <div className="pc-row">
        <Select name="scenario-load" label={t(`${G}.scenario.saved`)} value={loaded} placeholder={t(`${G}.scenario.fromCurrent`)}
          options={saved.map((s) => ({ value: s.id, label: s.name }))} onChange={(e: ChangeEvent<HTMLSelectElement>) => load(e.target.value)} />
      </div>
      {counted.length === 0 ? <p className="st-small st-muted">{t(`${G}.courses.none`)}</p> : (
        <ul className="st-plain gr-list" data-testid="scenario-courses">
          {counted.map((l) => {
            const p = scores[l.course.id];
            const o = semesterLines(data, sem.id, sys, p === undefined ? {} : { [l.course.id]: p }).find((x) => x.course.id === l.course.id)?.outcome;
            return (
              <li key={l.course.id} className="gr-row" data-course={l.course.id}>
                <div className="gr-row__main"><strong>{l.course.name}</strong> <span className="st-small st-muted">· {t(`${G}.avg.credits`, { h: formatCredits(l.credits, fmt) })}</span></div>
                <TextField name={`sc-${l.course.id}`} inputMode="decimal" dir="ltr" label={t(`${G}.scenario.percent`, { name: l.course.name })} value={values[l.course.id] ?? ''}
                  error={bad.includes(l.course.id) ? t(`${G}.v.percent`) : undefined}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [l.course.id]: e.target.value }))} />
                <span className="num" data-testid="scenario-value">{o && (o.kind === 'official' || o.kind === 'estimate') ? <>{o.letter ? <bdi dir="ltr">{o.letter}</bdi> : null} · {n(o.value)}</> : '—'}</span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="st-grid">
        <Card title={t(`${G}.scenario.semesterResult`)} headingLevel={2}>
          <p className="gr-big num" data-testid="scenario-semester" data-value={avg.value ?? ''}>{scale(avg.value, sys)}</p>
          {avg.missing.length > 0 && <p className="st-small st-muted">{t(`${G}.avg.missingList`, { names: avg.missing.map((l) => l.course.name).join(t('student.common.listSep')) })}</p>}
        </Card>
        <Card title={t(`${G}.scenario.cumulativeResult`)} headingLevel={2}>
          <p className="gr-big num" data-testid="scenario-cumulative" data-value={cu.value ?? ''}>{cu.status === 'ok' && def ? scale(cu.value, def) : '—'}</p>
          {cu.status !== 'ok' && <p className="st-small st-muted">{t(cu.status === 'noDefault' ? `${G}.avg.cuNoDefault` : `${G}.avg.cuRetake`)}</p>}
        </Card>
      </div>
      <div className="pc-row gr-save">
        <TextField name="scenario-name" label={t(`${G}.scenario.name`)} maxLength={80} value={name} error={nameErr} onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value)} />
        <div className="pc-actions">
          {loaded && <Button icon="check" disabledReason={writeReason} onClick={() => { void save(false); }} data-testid="scenario-update">{t(`${G}.scenario.update`)}</Button>}
          <Button icon="plus" variant="primary" disabledReason={writeReason ?? (saved.length >= 20 ? t(`${G}.v.tooManyScenarios`) : undefined)} onClick={() => { void save(true); }} data-testid="scenario-save">{t(`${G}.scenario.saveNew`)}</Button>
          {loaded && <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDeleting(true)} data-testid="scenario-delete">{t(`${G}.scenario.delete`)}</Button>}
        </div>
      </div>
      <ConfirmDelete open={deleting} onClose={() => setDeleting(false)} needsTick={false}
        title={t(`${G}.scenario.deleteTitle`, { name })} description={t(`${G}.scenario.deleteDesc`)}
        onConfirm={async () => { const code = await act(() => deleteScenario(loaded), t(`${G}.toast.scenarioDeleted`)); if (!code) { setLoaded(''); setValues(fromCurrent()); setName(''); } return !code; }} />
    </div>
  );
}
