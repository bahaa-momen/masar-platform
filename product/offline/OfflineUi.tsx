import { useEffect, useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Modal, useToast } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
import { formatNumber } from '../../src/lib/format';
import { formatBytes } from '../../src/features/app/when';
import { useAuth } from '../../src/services/auth';
import { dropFile, enableOffline, fileKept, filesUsed, keepFile, mayKeepFile, offlineState, useOffline, wipeOffline } from './offline';
import { downloadFile } from '../student/courses/api';
import { daysLeftOffline, FILES_LIMIT, OFFLINE_DAYS, type StoredOp } from './rules';
import { resolve, syncNow } from './sync';
import './offline.css';

/**
 * Phase 11B — what the student sees of offline work: the status strip with the four states of §30
 * (on the device · waiting to sync · synced · needs a connection), the list of changes that need a
 * decision (Q-97 a), and the settings card where the option is turned on for THIS device (Q-94 a).
 */
const P = 'product.offline';
/** Tells open pages to read again (the same event the quick-add uses). */
const announce = () => window.dispatchEvent(new Event('academic-changed'));

/** Sends what waited whenever a connection is there: at start, when it returns, and every minute. */
export function OfflineRuntime() {
  const { t } = useApp();
  const toast = useToast();
  const { state } = useOffline();
  const waiting = state.outbox.some((o) => !o.problem);
  useEffect(() => {
    if (!state.enabled) return undefined;
    const go = () => {
      void syncNow().then((sent) => {
        if (sent > 0) { toast.show(t(`${P}.toast.synced`, { n: sent }), 'success'); announce(); }
      }).catch(() => {});
    };
    if (waiting) go();
    window.addEventListener('online', go);
    const timer = window.setInterval(() => { if (offlineState().outbox.some((o) => !o.problem)) go(); }, 60000);
    return () => { window.removeEventListener('online', go); window.clearInterval(timer); };
  }, [state.enabled, waiting, t, toast]);
  return null;
}

export function OfflineStrip() {
  const { t, fmt } = useApp();
  const { view, state } = useOffline();
  const [open, setOpen] = useState(false);
  const n = (v: number) => formatNumber(v, fmt);
  if (view.state === 'off' || view.state === 'idle') return null;
  const problems = 'problems' in view ? view.problems : 0;
  return (
    <>
      <div className={`off-strip off-strip--${view.state}`} role="status" data-testid="offline-strip" data-state={view.state}>
        <Icon name={view.state === 'synced' ? 'check' : view.state === 'offline' ? 'alert' : 'clock'} size={16} />
        <span>
          {view.state === 'offline' && <><strong>{t(`${P}.strip.offline`)}</strong> {t(`${P}.strip.offlineDesc`)}{view.waiting > 0 && <> <span data-testid="offline-waiting">{t(`${P}.strip.waiting`, { n: n(view.waiting) })}</span></>}</>}
          {view.state === 'waiting' && <span data-testid="offline-waiting">{state.syncing ? t(`${P}.strip.sending`, { n: n(view.waiting) }) : t(`${P}.strip.waiting`, { n: n(view.waiting) })}</span>}
          {view.state === 'problems' && t(`${P}.strip.problems`, { n: n(view.problems) })}
          {view.state === 'synced' && <span data-testid="offline-synced">{t(`${P}.strip.synced`)}</span>}
        </span>
        {problems > 0 && <Button size="sm" onClick={() => setOpen(true)} data-testid="offline-review">{t(`${P}.strip.review`, { n: n(problems) })}</Button>}
      </div>
      <Problems open={open} onClose={() => setOpen(false)} />
    </>
  );
}

const FIELD: Record<string, string> = { title: 'title', description: 'description', dueAt: 'due', priority: 'priority', status: 'status', body: 'body', courseId: 'course', archivedAt: 'archived', allDay: 'due', timeZone: 'due', examId: 'course', detached: 'title', taskId: 'body', lectureId: 'course', pinned: 'other' };

function Problems({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useApp();
  const toast = useToast();
  const { state } = useOffline();
  const [busy, setBusy] = useState<number | null>(null);
  const list = state.outbox.filter((o) => o.problem);
  useEffect(() => { if (open && list.length === 0) onClose(); }, [open, list.length, onClose]);

  const decide = async (op: StoredOp, choice: 'mine' | 'theirs') => {
    setBusy(op.seq);
    try {
      await resolve(op.seq, choice);
      toast.show(t(choice === 'mine' ? `${P}.problems.appliedMine` : `${P}.problems.keptTheirs`), 'success');
      announce();
    } catch (e) {
      const code = (e as { code?: string }).code;
      toast.show(t(code === 'stale' ? `${P}.problems.changedAgain` : code === 'notFound' ? `${P}.problems.goneNow` : `${P}.problems.failed`), 'error');
    } finally { setBusy(null); }
  };
  const show = (v: unknown) => (v === null || v === undefined || v === '' ? t(`${P}.problems.empty`) : String(v));
  return (
    <Modal open={open} onClose={onClose} title={t(`${P}.problems.title`)} footer={<Button onClick={onClose}>{t(`${P}.problems.close`)}</Button>}>
      <div className="off-stack" data-testid="offline-problems">
        <p className="off-muted">{t(`${P}.problems.desc`)}</p>
        {list.map((op) => {
          const mine = ('patch' in op ? op.patch : op.input) as Record<string, unknown>;
          const server = (op.server ?? {}) as Record<string, unknown>;
          const what = op.kind.startsWith('task') ? 'task' : op.kind.startsWith('page') ? 'page' : 'note';
          return (
            <section key={op.seq} className="off-problem" data-testid="offline-problem" data-problem={op.problem}>
              <h3 className="off-problem__title">{t(`${P}.problems.kind.${what}`)} <Badge tone={op.problem === 'conflict' ? 'warning' : 'neutral'}>{t(`${P}.problems.reason.${op.problem}`)}</Badge></h3>
              <p className="off-muted">{t(`${P}.problems.explain.${op.problem}`)}</p>
              <table className="off-table">
                <thead><tr><th scope="col">{t(`${P}.problems.field`)}</th><th scope="col">{t(`${P}.problems.mine`)}</th>{op.problem === 'conflict' && <th scope="col">{t(`${P}.problems.theirs`)}</th>}</tr></thead>
                <tbody>
                  {Object.keys(mine).map((k) => (
                    <tr key={k}><th scope="row">{t(`${P}.problems.fields.${FIELD[k] ?? 'other'}`)}</th><td data-testid="offline-mine">{show(mine[k])}</td>{op.problem === 'conflict' && <td data-testid="offline-theirs">{show(server[k])}</td>}</tr>
                  ))}
                </tbody>
              </table>
              <div className="off-row">
                {op.problem === 'conflict' && <Button variant="primary" size="sm" loading={busy === op.seq} onClick={() => decide(op, 'mine')} data-testid="offline-use-mine">{t(`${P}.problems.useMine`)}</Button>}
                <Button size="sm" disabled={busy === op.seq} onClick={() => decide(op, 'theirs')} data-testid="offline-use-theirs">{t(op.problem === 'conflict' ? `${P}.problems.useTheirs` : `${P}.problems.dismiss`)}</Button>
              </div>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}

/** Settings: turn offline work on or off for THIS device, with what that means said plainly. */
export function OfflineCard({ headingLevel = 2 }: { headingLevel?: 2 | 3 } = {}) {
  const { t, fmt } = useApp();
  const { session } = useAuth();
  const toast = useToast();
  const { state } = useOffline();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const n = (v: number) => formatNumber(v, fmt);
  const waiting = state.outbox.length;
  const supported = typeof indexedDB !== 'undefined';

  const turnOn = async () => {
    if (!session) return;
    setBusy(true);
    const ok = await enableOffline(session.user.id);
    setBusy(false);
    if (ok) { toast.show(t(`${P}.card.turnedOn`), 'success'); announce(); } else toast.show(t(`${P}.card.failed`), 'error');
  };
  const turnOff = async () => {
    setBusy(true);
    await wipeOffline();
    setBusy(false); setConfirm(false);
    toast.show(t(`${P}.card.turnedOff`), 'success');
  };
  return (
    <Card title={t(`${P}.card.title`)} headingLevel={headingLevel}>
      <div className="st-stack" data-testid="offline-card" data-enabled={state.enabled ? 'yes' : 'no'}>
        <p className="st-small st-muted">{t(`${P}.card.desc`)}</p>
        <ul className="off-list st-small">
          {(['read', 'write', 'needs', 'device'] as const).map((k) => <li key={k}>{t(`${P}.card.${k}`, { days: n(OFFLINE_DAYS) })}</li>)}
        </ul>
        {state.wipedForAge && !state.enabled && <p className="st-small" role="status">{t(`${P}.card.wipedForAge`, { days: n(OFFLINE_DAYS) })}</p>}
        {!supported && <p className="st-small" role="status">{t(`${P}.card.unsupported`)}</p>}
        {supported && !state.enabled && <div><Button variant="primary" loading={busy} onClick={turnOn} data-testid="offline-on">{t(`${P}.card.on`)}</Button></div>}
        {state.enabled && (
          <>
            <p className="off-ok" role="status"><Icon name="check" size={16} /> <span>{t(`${P}.card.isOn`)}</span></p>
            <p className="st-small st-muted" data-testid="offline-facts">
              {state.savedAt ? t(`${P}.card.savedAt`, { days: n(daysLeftOffline(state.savedAt, Date.now())) }) : t(`${P}.card.notYet`)}
              {' · '}{t(`${P}.card.files`, { used: formatBytes(filesUsed(), fmt, t), max: formatBytes(FILES_LIMIT, fmt, t), n: n(state.files.length) })}
              {waiting > 0 && <>{' · '}{t(`${P}.card.waiting`, { n: n(waiting) })}</>}
            </p>
            <div><Button variant="danger" onClick={() => setConfirm(true)} data-testid="offline-off">{t(`${P}.card.off`)}</Button></div>
          </>
        )}
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title={t(`${P}.card.offTitle`)}
        footer={<><Button onClick={() => setConfirm(false)}>{t(`${P}.card.keep`)}</Button><Button variant="danger" loading={busy} onClick={turnOff} data-testid="offline-off-confirm">{t(`${P}.card.offConfirm`)}</Button></>}>
        <p>{t(`${P}.card.offBody`)}</p>
        {waiting > 0 && <p role="alert"><strong>{t(`${P}.card.offWaiting`, { n: n(waiting) })}</strong></p>}
      </Modal>
    </Card>
  );
}

/** A small mark beside a record whose change has not been sent yet. */
export function WaitingMark({ id }: { id: string }) {
  const { t } = useApp();
  const { waiting } = useOffline();
  if (!waiting.has(id)) return null;
  // Badge does not pass attributes through, so the test hook sits on a wrapper
  return <span data-testid="waiting-mark"><Badge tone="warning">{t(`${P}.mark`)}</Badge></span>;
}

/**
 * Q-96 a — "keep for use offline" on a PDF or an image (the preview dialog). Shown only where offline
 * work is on. Other kinds and anything past 200 MB are refused with the reason.
 */
export function KeepFileButton({ file }: { file: { id: string; name: string; mime: string; size: number; storagePath: string } }) {
  const { t } = useApp();
  const toast = useToast();
  const { state } = useOffline();
  const [busy, setBusy] = useState(false);
  if (!state.enabled) return null;
  const isKept = fileKept(file.id);
  const refusal = isKept ? null : mayKeepFile(file);
  const toggle = async () => {
    setBusy(true);
    try {
      if (isKept) { await dropFile(file.id); toast.show(t(`${P}.file.removed`), 'success'); }
      else { await keepFile({ id: file.id, name: file.name, mime: file.mime, size: file.size }, await downloadFile(file)); toast.show(t(`${P}.file.kept`), 'success'); }
    } catch { toast.show(t(`${P}.file.failed`), 'error'); } finally { setBusy(false); }
  };
  return (
    <Button loading={busy} onClick={toggle} data-testid="keep-file" data-kept={isKept ? 'yes' : 'no'}
      disabledReason={refusal === 'kind' ? t(`${P}.file.kind`) : refusal === 'limit' ? t(`${P}.file.limit`) : undefined}>
      {t(isKept ? `${P}.file.remove` : `${P}.file.keep`)}
    </Button>
  );
}
