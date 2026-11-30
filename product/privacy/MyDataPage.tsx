import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Card, Modal, TextArea, TextField, useToast } from '../../src/components/ui';
import { AuthShell } from '../../src/features/auth/AuthShell';
import { useAuth } from '../../src/services/auth';
import { formatDate, formatNumber } from '../../src/lib/format';
import { useAccount, useProductAuth } from '../auth/ProductAuth';
import { cancelDeletion, daysLeft, GRACE_DAYS, loadMyRejection, loadMyRequest, requestDeletion, type MyRequest } from './api';
import './privacy.css';

/**
 * Phase 11D — "my data" (#my-data), open in every account state (D-04 b, Q-106 a): what the platform
 * keeps and why, who can see it (the D-05 exception included), where to export, and the request to
 * delete the account (D-08): 14 days to change one's mind, then a staff approval — never automatic.
 */
const P = 'product.myData';

export function MyDataPage() {
  const { t, brandName } = useApp();
  const { session } = useAuth();
  const account = useAccount();
  useEffect(() => { document.title = t(`${P}.pageTitle`, { name: brandName }); }, [t, brandName]);

  if (!session) {
    return (
      <AuthShell title={t(`${P}.title`)} lead={t(`${P}.signedOut`)}>
        <a className="ui-btn ui-btn--primary ui-btn-link" href="#login"><span className="ui-btn__label">{t(`${P}.login`)}</span></a>
      </AuthShell>
    );
  }
  if (account?.staffRole) {
    return (
      <AuthShell title={t(`${P}.title`)} lead={t(`${P}.staffOnly`)}>
        <a className="ui-btn ui-btn--primary ui-btn-link" href="#account"><span className="ui-btn__label">{t(`${P}.toAccount`)}</span></a>
      </AuthShell>
    );
  }
  return (
    <AuthShell title={t(`${P}.title`)} lead={t(`${P}.lead`, { name: brandName })} wide>
      <div className="md-stack" data-testid="my-data">
        <Card title={t(`${P}.kept.title`)} headingLevel={2}>
          <ul className="md-list">
            {(['account', 'content', 'files', 'assistant', 'support', 'usage'] as const).map((k) => <li key={k}>{t(`${P}.kept.${k}`)}</li>)}
          </ul>
          <p className="md-muted">{t(`${P}.kept.not`)}</p>
          {/* 13M-R (owner, 2026-11-30): 12 months without signing in → deleted, after two e-mail warnings */}
          <p data-testid="my-data-retention">{t(`${P}.kept.retention`)}</p>
        </Card>
        <Card title={t(`${P}.who.title`)} headingLevel={2}>
          <ul className="md-list">
            {(['you', 'team', 'owner', 'ai', 'device'] as const).map((k) => <li key={k}>{t(`${P}.who.${k}`)}</li>)}
          </ul>
          <p><a href="#privacy">{t(`${P}.who.policy`)}</a></p>
        </Card>
        <Card title={t(`${P}.export.title`)} headingLevel={2}>
          <p>{t(`${P}.export.desc`)}</p>
          <div><a className="ui-btn ui-btn--secondary ui-btn-link" href="#app/settings/export" data-testid="my-data-export"><span className="ui-btn__label">{t(`${P}.export.open`)}</span></a></div>
        </Card>
        <DeletionCard userId={session.user.id} />
        <div><a className="ui-btn ui-btn--secondary ui-btn-link" href="#account"><span className="ui-btn__label">{t(`${P}.toAccount`)}</span></a></div>
      </div>
    </AuthShell>
  );
}

function DeletionCard({ userId }: { userId: string }) {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [state, setState] = useState<{ s: 'loading' } | { s: 'error' } | { s: 'ready'; request: MyRequest | null }>({ s: 'loading' });
  const [rejection, setRejection] = useState<MyRequest | null>(null); // 11H
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const word = t(`${P}.delete.word`);

  const load = useCallback(() => {
    loadMyRequest(client, userId).then((request) => setState({ s: 'ready', request }), () => setState({ s: 'error' }));
    loadMyRejection(client, userId).then(setRejection, () => setRejection(null));
  }, [client, userId]);
  useEffect(() => { load(); }, [load]);

  const fail = (e: unknown) => {
    const code = e instanceof Error ? e.message : 'network';
    toast.show(t(code === 'limit:requests' ? `${P}.delete.limit` : code === 'state:open' ? `${P}.delete.already` : `${P}.delete.failed`), 'error');
  };
  const ask = async () => {
    setBusy(true);
    try {
      const request = await requestDeletion(client, note);
      setState({ s: 'ready', request });
      setRejection(null);
      setOpen(false); setNote(''); setTyped('');
      toast.show(t(`${P}.delete.asked`), 'info');
    } catch (e) { fail(e); load(); } finally { setBusy(false); }
  };
  const cancel = async () => {
    setBusy(true);
    try { await cancelDeletion(client); setState({ s: 'ready', request: null }); toast.show(t(`${P}.delete.cancelled`), 'success'); }
    catch (e) { fail(e); load(); } finally { setBusy(false); }
  };

  const request = state.s === 'ready' ? state.request : null;
  const day = (iso: string) => formatDate(new Date(iso), fmt, 'long');
  return (
    <Card title={t(`${P}.delete.title`)} headingLevel={2} className="md-delete">
      <div className="md-stack" data-testid="deletion-card" data-state={state.s === 'ready' ? request?.status ?? 'none' : state.s}>
        <ol className="md-list">
          {(['s1', 's2', 's3'] as const).map((k) => <li key={k}>{t(`${P}.delete.${k}`, { days: formatNumber(GRACE_DAYS, fmt) })}</li>)}
        </ol>
        <p className="md-muted">{t(`${P}.delete.stays`)}</p>
        {state.s === 'loading' && <p className="md-muted" role="status">{t(`${P}.delete.loading`)}</p>}
        {state.s === 'error' && <p role="alert">{t(`${P}.delete.loadError`)} <Button size="sm" onClick={load}>{t('product.pwa.offline.retry')}</Button></p>}
        {state.s === 'ready' && !request && rejection && (
          <div className="md-pending" role="status" data-testid="deletion-rejected">
            <p><strong>{t(`${P}.delete.rejectedTitle`, { date: day(rejection.rejectedAt ?? rejection.requestedAt) })}</strong></p>
            <p><span className="md-muted">{t(`${P}.delete.reasonLabel`)}</span> {rejection.rejectReason}</p>
            <p className="md-muted">{t(`${P}.delete.rejectedAgain`)}</p>
          </div>
        )}
        {state.s === 'ready' && !request && (
          <div><Button variant="danger" icon="trash" onClick={() => setOpen(true)} data-testid="deletion-ask">{t(`${P}.delete.ask`)}</Button></div>
        )}
        {request?.status === 'pending' && (
          <div className="md-pending" role="status" data-testid="deletion-pending">
            <p><strong>{t(request.byStaff ? `${P}.delete.pendingStaffTitle` : `${P}.delete.pendingTitle`)}</strong></p>
            {request.byStaff && <p data-testid="deletion-staff-reason"><span className="md-muted">{t(`${P}.delete.reasonLabel`)}</span> {request.staffReason}</p>}
            <p>{daysLeft(request.graceUntil) > 0
              ? t(`${P}.delete.pendingGrace`, { date: day(request.graceUntil), days: formatNumber(daysLeft(request.graceUntil), fmt) })
              : t(`${P}.delete.pendingApproval`)}</p>
            <div><Button variant="primary" loading={busy} onClick={cancel} data-testid="deletion-cancel">{t(`${P}.delete.cancel`)}</Button></div>
          </div>
        )}
        {request?.status === 'executing' && <p role="status" data-testid="deletion-executing">{t(`${P}.delete.executing`)}</p>}
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title={t(`${P}.delete.modalTitle`)}
        footer={<>
          <Button onClick={() => setOpen(false)}>{t(`${P}.delete.keep`)}</Button>
          <Button variant="danger" loading={busy} disabledReason={typed.trim() !== word ? t(`${P}.delete.typeFirst`, { word }) : undefined} onClick={ask} data-testid="deletion-confirm">{t(`${P}.delete.confirm`)}</Button>
        </>}>
        <div className="md-stack">
          <p>{t(`${P}.delete.modalBody`, { days: formatNumber(GRACE_DAYS, fmt) })}</p>
          <TextArea label={t(`${P}.delete.noteLabel`)} hint={t(`${P}.delete.noteHint`)} name="note" value={note} maxLength={500} rows={3}
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setNote(e.currentTarget.value)} />
          <TextField label={t(`${P}.delete.typeLabel`, { word })} name="confirm-word" value={typed} autoComplete="off"
            onChange={(e: ChangeEvent<HTMLInputElement>) => setTyped(e.currentTarget.value)} data-testid="deletion-word" />
        </div>
      </Modal>
    </Card>
  );
}
