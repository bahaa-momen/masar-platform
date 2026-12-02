import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Badge, Button, Card, Modal, TextArea, TextField, useToast } from '../../src/components/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useAdminText } from '../../src/features/admin/ui';
import { formatNumber } from '../../src/lib/format';
import { useApp } from '../../src/i18n/I18nProvider';
import { useProductAuth } from '../auth/ProductAuth';
import { adminApi } from './api';
import { RetentionSettings } from './RetentionSettings';
import { daysLeft, loadRequests, reasonOk, rejectDeletion, type StaffRequest } from '../privacy/api';
import '../privacy/privacy.css';

/**
 * Phase 11D — account deletion requests (the Students section). Only staff holding users.delete see
 * anything here (the owner always; others when the owner grants it — the owner's rule of 2026-11-16:
 * no account is deleted without an approval from the administration). The button is the approval:
 * it works only after the student's 14 days, asks for the student's e-mail to be typed, and the
 * server does the rest (files, rows, identity, sign-in) and writes the audit entries.
 */
const D = 'product.admin.deletions';
const TONE = { pending: 'warning', executing: 'brand', done: 'neutral', cancelled: 'neutral', rejected: 'neutral' } as const;

export function DeletionRequests() {
  const { t, tx, when } = useAdminText();
  const { fmt } = useApp();
  const { state, can, reset } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [rows, setRows] = useState<StaffRequest[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<StaffRequest | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState<StaffRequest | null>(null); // 11H
  const [reason, setReason] = useState('');
  const allowed = can('users.delete');

  const load = useCallback(() => {
    if (!allowed) return;
    loadRequests(client).then((r) => { setRows(r); setFailed(false); }, () => setFailed(true));
  }, [client, allowed]);
  useEffect(() => { load(); }, [load]);
  if (!allowed) return null;

  const student = (id: string) => state.students.find((s) => s.id === id);
  const email = target ? student(target.studentId)?.email ?? '' : '';
  const approve = async () => {
    if (!target) return;
    setBusy(true);
    const { data } = await client.auth.getSession();
    const { error } = await adminApi(data.session?.access_token ?? '', `/api/admin/deletions/${encodeURIComponent(target.id)}`, {});
    setBusy(false);
    if (error) {
      const m = error.message;
      toast.show(t(m === 'state:grace' ? `${D}.errGrace` : m === 'mfa_required' ? `${D}.errMfa` : m === 'forbidden' ? `${D}.errForbidden` : m === 'state:closed' ? `${D}.errClosed` : `${D}.errOther`), 'error');
    } else {
      toast.show(t(`${D}.done`), 'success');
      setTarget(null); setTyped('');
      reset(); // live store: reads the students again from the database
    }
    load();
  };

  const reject = async () => {
    if (!rejecting) return;
    setBusy(true);
    try {
      await rejectDeletion(client, rejecting.id, reason);
      toast.show(t(`${D}.rejected`), 'success');
      setRejecting(null); setReason('');
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      toast.show(t(m === 'mfa_required' ? `${D}.errMfa` : m === 'forbidden' ? `${D}.errForbidden` : m === 'state:closed' ? `${D}.errClosed` : m === 'invalid:reason' ? `${D}.reasonShort` : `${D}.errReject`), 'error');
    } finally { setBusy(false); }
    load();
  };

  const open = (rows ?? []).filter((r) => r.status === 'pending' || r.status === 'executing');
  const closed = (rows ?? []).filter((r) => r.status === 'done' || r.status === 'cancelled' || r.status === 'rejected').slice(0, 10);
  return (
    <>
    <RetentionSettings />
    <Card title={t(`${D}.title`)} headingLevel={2} meta={rows ? <Badge tone={open.length ? 'warning' : 'neutral'}>{formatNumber(open.length, fmt)}</Badge> : undefined}>
      <div className="md-stack" data-testid="deletion-requests">
        <p className="ad-small ad-muted">{t(`${D}.desc`)}</p>
        {failed && <p role="alert">{t(`${D}.loadError`)} <Button size="sm" onClick={load}>{t('product.pwa.offline.retry')}</Button></p>}
        {rows && open.length === 0 && <p className="ad-muted" data-testid="deletion-none">{t(`${D}.none`)}</p>}
        {open.length > 0 && (
          <ul className="md-reqs">
            {open.map((r) => {
              const st = student(r.studentId);
              const left = daysLeft(r.graceUntil);
              return (
                <li key={r.id} className="md-req" data-testid="deletion-row" data-student={r.studentId} data-status={r.status}>
                  <div className="md-req__row">
                    <span><strong>{st ? tx(st.name) : t(`${D}.unknown`)}</strong> <span className="ad-small ad-muted">{st?.email}</span></span>
                    <Badge tone={TONE[r.status]}>{t(`${D}.status.${r.status}`)}</Badge>
                  </div>
                  <p className="ad-small">{t(`${D}.asked`, { at: when(r.requestedAt) })} · {left > 0 ? t(`${D}.waits`, { days: formatNumber(left, fmt), at: when(r.graceUntil) }) : t(`${D}.ready`)}</p>
                  {r.kind === 'inactive' && <p className="ad-small" data-testid="deletion-inactive">{t(`${D}.inactive`)}</p>}
                  {r.byStaff && <p className="ad-small" data-testid="deletion-by-staff"><span className="ad-muted">{t(`${D}.byStaff`)}</span> {r.staffReason}</p>}
                  {r.note && <p className="ad-small"><span className="ad-muted">{t(`${D}.note`)}</span> {r.note}</p>}
                  <div className="ad-actions">
                    <Button variant="danger" icon="trash" size="sm" onClick={() => { setTarget(r); setTyped(''); }} data-testid="deletion-approve"
                      disabledReason={left > 0 ? t(`${D}.notYet`, { days: formatNumber(left, fmt) }) : !st ? t(`${D}.unknown`) : undefined}>
                      {t(r.status === 'executing' ? `${D}.resume` : `${D}.approve`)}
                    </Button>
                    {r.status === 'pending' && (
                      <Button size="sm" onClick={() => { setRejecting(r); setReason(''); }} data-testid="deletion-reject">{t(`${D}.reject`)}</Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {closed.length > 0 && (
          <details>
            <summary>{t(`${D}.history`, { n: formatNumber(closed.length, fmt) })}</summary>
            <ul className="md-reqs">
              {closed.map((r) => (
                <li key={r.id} className="md-req" data-testid="deletion-closed" data-status={r.status}>
                  <div className="md-req__row">
                    <span className="ad-small">{t(`${D}.asked`, { at: when(r.requestedAt) })}{r.doneAt ? ` · ${t(`${D}.doneAt`, { at: when(r.doneAt) })}` : ''}{r.status === 'rejected' && r.rejectReason ? ` · ${r.rejectReason}` : ''}</span>
                    <Badge tone={TONE[r.status]}>{t(`${D}.status.${r.status}`)}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <Modal open={target !== null} onClose={() => setTarget(null)} title={t(`${D}.modalTitle`)}
        footer={<>
          <Button onClick={() => setTarget(null)}>{t(`${D}.back`)}</Button>
          <Button variant="danger" loading={busy} onClick={approve} data-testid="deletion-approve-confirm"
            disabledReason={!email || typed.trim().toLowerCase() !== email.toLowerCase() ? t(`${D}.typeFirst`) : undefined}>{t(`${D}.confirm`)}</Button>
        </>}>
        <div className="md-stack">
          <p>{t(`${D}.modalBody`)}</p>
          <ul className="md-list">
            {(['w1', 'w2', 'w3'] as const).map((k) => <li key={k}>{t(`${D}.${k}`)}</li>)}
          </ul>
          <TextField label={t(`${D}.typeLabel`, { email })} name="confirm-email" value={typed} autoComplete="off" dir="ltr"
            onChange={(e: ChangeEvent<HTMLInputElement>) => setTyped(e.currentTarget.value)} data-testid="deletion-email" />
        </div>
      </Modal>
      <Modal open={rejecting !== null} onClose={() => setRejecting(null)} title={t(`${D}.rejectTitle`)}
        footer={<>
          <Button onClick={() => setRejecting(null)}>{t(`${D}.back`)}</Button>
          <Button variant="primary" loading={busy} onClick={reject} data-testid="deletion-reject-confirm"
            disabledReason={!reasonOk(reason) ? t(`${D}.reasonShort`) : undefined}>{t(`${D}.rejectConfirm`)}</Button>
        </>}>
        <div className="md-stack">
          <p>{t(`${D}.rejectBody`)}</p>
          <TextArea label={t(`${D}.reasonLabel`)} hint={t(`${D}.reasonHint`)} name="reject-reason" value={reason} maxLength={500} rows={3}
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setReason(e.currentTarget.value)} data-testid="deletion-reject-reason" />
        </div>
      </Modal>
    </Card>
    </>
  );
}
