import { useCallback, useEffect, useRef, useState } from 'react';
import { AddressCard } from '../AddressChoice';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button, Card, Progress, useToast } from '../../../src/components/ui';
import { ErrorState, Skeleton } from '../../../src/components/states';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { aiConfigured, loadAiStatus, setAiConsent, type AiStatus } from '../courses/api';
import { assistantState, type AssistantState } from './model';
import { GenerateCard, type GenPreset } from './Generate';
import { ChatCard, type AskIn } from './Chat';
import './assistant.css';
import { WhyPaid } from '../../pricing/WhyPaid';
import { CoinsCard, useMyCoins } from './Coins';
import { ExamCard } from './MockExam';
import { CameraCard } from './Camera';
import type { PhotoMode } from '../courses/api';

/**
 * Phase 9B (plan docs/phase9-plan.md §9B; D-07 a, C-7 a) — the assistant page. It never pretends:
 *   off       — the owner has not turned it on, or the provider key is not set on the server
 *               (the Edge Function answers true / false, never the key): what works without AI.
 *   consent   — C-7 a: what is sent, to whom, and when; nothing is sent before "I agree".
 *   readonly  — D-04: the assistant stops outside an active subscription.
 *   ready     — her use this month and today (percentages), the reset dates, withdrawing consent;
 *               drafts (9C, Generate.tsx) and the conversation (9D, Chat.tsx). Before consent, the
 *               features are only listed.
 * Texts: product.student.assistant.*
 */
const AS = 'product.student.assistant';
const TABS = ['chat', 'make', 'exam', 'camera'] as const;
type Tab = (typeof TABS)[number];
const CAM_MODES: PhotoMode[] = ['question', 'board', 'timetable', 'syllabus'];

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; st: AiStatus; configured: boolean | null };

export function ProductAssistant({ rest = [] }: { rest?: string[] }) {
  const { t } = useApp();
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  // 13N-C: two tabs — the conversation (first) and "cards, questions and summaries"; each moves to the other
  // 14D / 14E: the mock exam (#app/assistant/exam[/course/<id>]) and the camera (#app/assistant/camera[/<mode>])
  const [tab, setTab] = useState<Tab>(rest[0] === 'make' || rest[0] === 'exam' || rest[0] === 'camera' ? rest[0] : 'chat');
  const examOf = (r: string[]) => (r[0] === 'exam' && r[1] === 'course' && r[2] ? r[2] : null);
  const camOf = (r: string[]) => (r[0] === 'camera' && (CAM_MODES as string[]).includes(r[1] ?? '') ? r[1] as PhotoMode : null);
  const [examCourse, setExamCourse] = useState<string | null>(() => examOf(rest));
  const [camMode, setCamMode] = useState<PhotoMode | null>(() => camOf(rest));
  // a link to another part of the assistant while it is open (the page is not opened again): follow it
  const restKey = rest.join('/');
  const firstKey = useRef(restKey);
  useEffect(() => {
    if (restKey === firstKey.current) return;
    firstKey.current = restKey;
    if (rest[0] === 'exam' || rest[0] === 'camera' || rest[0] === 'make') setTab(rest[0]);
    if (rest[0] === 'exam') setExamCourse(examOf(rest));
    if (rest[0] === 'camera') setCamMode(camOf(rest));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restKey]);
  // 14B: a question or a draft asked from another page (#app/assistant/ask/<file|->/<light>/<text…>,
  // #app/assistant/make/<cards|questions>/<file|lecture>/<id>); the address is cleaned so a reload sends nothing again
  const [preset, setPreset] = useState<GenPreset | null>(() => (rest[0] === 'make' && (rest[1] === 'cards' || rest[1] === 'questions') && (rest[2] === 'file' || rest[2] === 'lecture') && rest[3]
    ? { key: Date.now(), what: rest[1], kind: rest[2], fileId: rest[3], from: null, to: null } : null));
  const [ask, setAsk] = useState<AskIn | null>(() => (rest[0] === 'ask' && rest[1]
    ? { key: Date.now(), fileId: rest[1] === '-' ? null : rest[1], light: rest[2] === '1', text: rest.length > 3 ? rest.slice(3).join('/') : '' } : null));
  useEffect(() => {
    if (rest[0] === 'ask' || rest[0] === 'make' || rest[0] === 'exam' || rest[0] === 'camera') { try { history.replaceState(null, '', '#app/assistant'); } catch { /* the address stays */ } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const read = useCallback(async () => {
    setLoad({ status: 'loading' });
    try {
      const st = await loadAiStatus();
      const configured = st.enabled ? await aiConfigured() : false;
      setLoad({ status: 'ready', st, configured });
    } catch { setLoad({ status: 'error' }); }
  }, []);
  useEffect(() => { void read(); }, [read]);
  /** After a generation: her use again (quietly — the page stays as it is). */
  const { coins, reload: reloadCoins } = useMyCoins();
  const refresh = useCallback(async () => {
    reloadCoins();
    try { const st = await loadAiStatus(); setLoad((l) => (l.status === 'ready' ? { ...l, st } : l)); } catch { /* the next visit reads it */ }
  }, [reloadCoins]);
  const consent = async (on: boolean) => {
    setBusy(true);
    try {
      await setAiConsent(on);
      toast.show(t(on ? `${AS}.consent.given` : `${AS}.consent.withdrawn`), 'success');
      await read();
    } catch { toast.show(t(`${AS}.consent.failed`), 'error'); } finally { setBusy(false); }
  };
  const state: AssistantState | 'loading' | 'error' = load.status === 'ready' ? assistantState(load.st, load.configured) : load.status;
  return (
    <div className="st-page" data-page="assistant" data-testid="product-assistant" data-state={state}>
      <PageHeader title={t('student.nav.assistant')} description={t(`${AS}.desc`)} />
      {load.status === 'loading' && <Skeleton lines={4} label={t(`${AS}.loading`)} />}
      {load.status === 'error' && <ErrorState title={t(`${AS}.loadErrorTitle`)} description={t(`${AS}.loadError`)} action={<Button onClick={() => { void read(); }}>{t(`${AS}.retry`)}</Button>} />}
      {load.status === 'ready' && <>
        {state === 'off' && (
          <Card title={t(`${AS}.off.title`)} headingLevel={2} data-testid="ai-off">
            <p>{t(load.configured === null && load.st.enabled ? `${AS}.off.unreachable` : `${AS}.off.desc`)}</p>
          </Card>
        )}
        {state === 'readonly' && (
          <Card title={t(`${AS}.readonly.title`)} headingLevel={2} data-testid="ai-readonly">
            <p>{t(`${AS}.readonly.desc`)}</p>
            {load.st.consented && <div className="as-actions"><Button size="sm" loading={busy} onClick={() => { void consent(false); }} data-testid="ai-withdraw">{t(`${AS}.consent.withdraw`)}</Button></div>}
          </Card>
        )}
        {state === 'consent' && (
          <Card title={t(`${AS}.consent.title`)} headingLevel={2} data-testid="ai-consent">
            <p>{t(`${AS}.consent.intro`)}</p>
            <ul className="as-list">
              {(['records', 'files', 'device', 'provider', 'stored', 'staff', 'limits'] as const).map((k) => <li key={k}>{t(`${AS}.consent.points.${k}`)}</li>)}
            </ul>
            <p className="st-small st-muted">{t(`${AS}.consent.change`)}</p>
            <div className="as-actions"><Button variant="primary" loading={busy} onClick={() => { void consent(true); }} data-testid="ai-agree">{t(`${AS}.consent.agree`)}</Button></div>
          </Card>
        )}
        {state === 'ready' && <>
          <div className="as-tabs" role="tablist" aria-label={t(`${AS}.tabs.label`)}>
            {TABS.map((k) => (
              <button key={k} type="button" role="tab" id={`as-tab-${k}`} aria-selected={tab === k} aria-controls={`as-panel-${k}`} className="as-tab" data-testid={`as-tab-${k}`} onClick={() => setTab(k)}>
                {t(`${AS}.tabs.${k}`)}
              </button>
            ))}
          </div>
          <div role="tabpanel" id="as-panel-chat" aria-labelledby="as-tab-chat" hidden={tab !== 'chat'}>
            <ChatCard onUsed={() => { void refresh(); }} ask={ask} coinPrice={coins && !coins.free ? coins.prices.chat : null} smallOnly={load.st.free === true} onMake={(m) => { setPreset({ key: Date.now(), what: m.what, kind: 'file', fileId: m.fileId, from: m.from, to: m.to }); setTab('make'); }} />
          </div>
          <div role="tabpanel" id="as-panel-make" aria-labelledby="as-tab-make" hidden={tab !== 'make'}>
            {load.st.free === true ? <Locked what="make" /> : <GenerateCard onUsed={() => { void refresh(); }} preset={preset} onAsk={(text) => { setAsk({ key: Date.now(), text }); setTab('chat'); }} />}
          </div>
          <div role="tabpanel" id="as-panel-exam" aria-labelledby="as-tab-exam" hidden={tab !== 'exam'}>
            {tab === 'exam' && load.st.free === true && <Locked what="exam" />}
            {tab === 'exam' && load.st.free !== true && <ExamCard key={examCourse ?? '-'} onUsed={() => { void refresh(); }} courseId={examCourse} gradePrice={coins && !coins.free ? coins.prices.chat : null} />}
          </div>
          <div role="tabpanel" id="as-panel-camera" aria-labelledby="as-tab-camera" hidden={tab !== 'camera'}>
            {tab === 'camera' && load.st.free === true && <Locked what="camera" />}
            {tab === 'camera' && load.st.free !== true && <CameraCard key={camMode ?? '-'} onUsed={() => { void refresh(); }} mode={camMode} />}
          </div>
          <CoinsCard coins={coins} onChanged={reloadCoins} />
          <AddressCard />
          <Usage st={load.st} busy={busy} onWithdraw={() => { void consent(false); }} />
        </>}
        {state === 'consent' && (
          <Card title={t(`${AS}.features.title`)} headingLevel={2} data-testid="ai-features">
            <ul className="as-features">
              {(['cards', 'questions', 'summary', 'chat'] as const).map((k) => <li key={k} data-feature={k}><span>{t(`${AS}.features.${k}`)}</span></li>)}
            </ul>
          </Card>
        )}
        <Card title={t(`${AS}.now.title`)} headingLevel={2} data-testid="ai-now">
          <p className="st-small">{t(`${AS}.now.desc`)}</p>
          <ul className="as-list">
            <li><a href={appHref('library')}>{t(`${AS}.now.search`)}</a></li>
            <li><a href={appHref('progress')}>{t(`${AS}.now.warnings`)}</a></li>
            <li><a href={appHref('review')}>{t(`${AS}.now.review`)}</a></li>
          </ul>
        </Card>
      </>}
    </div>
  );
}

/** 14A-2 (P-11): the small questions of today (the coins card shows the rest); the platform budget's stop. */
function Usage({ st, busy, onWithdraw }: { st: AiStatus; busy: boolean; onWithdraw: () => void }) {
  const { t, fmt } = useApp();
  const used = st.smallUsed ?? 0; const limit = st.smallLimit ?? 0;
  const share = limit > 0 ? Math.min(1, used / limit) : 1;
  return (
    <Card title={t(`${AS}.usage.title`)} headingLevel={2} data-testid="ai-usage" data-small={used} data-limit={limit} data-stop={st.budgetReached ? 'budget' : ''}>
      <Progress value={share * 100} label={t(`${AS}.usage.small`)} valueText={t(`${AS}.usage.smallOf`, { used: formatNumber(used, fmt), total: formatNumber(limit, fmt) })} tone={share >= 0.8 ? 'gold' : 'brand'} />
      <p className="st-small st-muted">{t(st.free ? `${AS}.usage.smallFree` : `${AS}.usage.smallPaid`)}</p>
      {st.free && <p data-testid="ai-free-uses"><a href="#app/subscription">{t('product.pricing.free.upgrade')}</a> · <WhyPaid /></p>}
      {st.budgetReached && <p className="as-stop" role="status" data-testid="ai-stop">{t(`${AS}.usage.stop.budget`, { date: formatDate(new Date(st.monthResetsAt), fmt, 'long') })}</p>}
      <div className="as-actions"><Button size="sm" loading={busy} onClick={onWithdraw} data-testid="ai-withdraw">{t(`${AS}.consent.withdraw`)}</Button></div>
    </Card>
  );
}

/** 14A-2 (P-10): heavy work on the free plan — what it is, and the way to a plan that has it. */
function Locked({ what }: { what: 'make' | 'exam' | 'camera' }) {
  const { t } = useApp();
  return (
    <Card title={t(`${AS}.locked.title`)} headingLevel={2} data-testid="ai-locked" data-what={what}>
      <p>{t(`${AS}.locked.${what}`)}</p>
      <p className="st-small st-muted">{t(`${AS}.locked.note`)}</p>
      <div className="as-actions"><a className="ui-btn ui-btn--primary" href="#app/subscription" data-testid="ai-locked-upgrade">{t('product.pricing.free.upgrade')}</a> <WhyPaid /></div>
    </Card>
  );
}
