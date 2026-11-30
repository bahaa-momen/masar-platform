import { useCallback, useEffect, useId, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, TextArea, TextField, useToast } from '../../src/components/ui';
import { formatDate, formatNumber } from '../../src/lib/format';
import { useAdmin } from '../../src/features/admin/store';
import { useAdminText } from '../../src/features/admin/ui';
import { useProductAuth } from '../auth/ProductAuth';
import './payments.css';
import { formatMoney } from '../pricing/money';
import {
  ACCOUNT_MAX, approvePay, loadPayMethods, loadPayRequestsAdmin, loadPlansAdmin, payErrorOf, receiptUrl, rejectPay, removeOldReceipts, savePayMethod,
  type PayMethod, type PayRequest, type Plan,
} from '../pricing/api';

/**
 * Phase 13K (owner, 2026-11-27) — paying without a chat, the admin side.
 *  • PayMethodsCard (Pricing page, pricing.manage): the ways to pay — the owner types them; nothing is invented.
 *  • PaymentRequests (top of Subscriptions, subscriptions.view): the receipts students sent. Approving
 *    (subscriptions.manage: the owner and the manager) activates or renews through the plan activation.
 *    Receipt pictures older than a year are removed from here (the owner's decision); the rows stay.
 */
const M = 'product.admin.payMethods';
const R = 'product.admin.payRequests';

type MethodForm = { nameAr: string; nameEn: string; account: string; holder: string; noteAr: string; noteEn: string; sort: string; enabled: boolean };
const EMPTY: MethodForm = { nameAr: '', nameEn: '', account: '', holder: '', noteAr: '', noteEn: '', sort: '0', enabled: true };

export function PayMethodsCard() {
  const { t, settings } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const formId = useId();
  const [list, setList] = useState<PayMethod[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<PayMethod | 'new' | null>(null);
  const [v, setV] = useState<MethodForm>(EMPTY);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setList(await loadPayMethods(client)); setFailed(false); } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const open = (m: PayMethod | 'new') => {
    setEditing(m); setTried(false);
    setV(m === 'new' ? EMPTY : { nameAr: m.nameAr, nameEn: m.nameEn, account: m.account, holder: m.holder ?? '', noteAr: m.noteAr ?? '', noteEn: m.noteEn ?? '', sort: String(m.sort), enabled: m.enabled });
  };
  const errs = {
    nameAr: !v.nameAr.trim() ? t(`${M}.required`) : [...v.nameAr.trim()].length > 60 ? t(`${M}.tooLong`) : undefined,
    account: !v.account.trim() ? t(`${M}.required`) : [...v.account.trim()].length > ACCOUNT_MAX ? t(`${M}.tooLong`) : undefined,
    sort: !/^\d{1,3}$/.test(v.sort.trim()) ? t(`${M}.sortError`) : undefined,
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (errs.nameAr || errs.account || errs.sort || busy || !editing) return;
    setBusy(true);
    try {
      await savePayMethod(client, editing === 'new' ? null : editing.id, {
        nameAr: v.nameAr, nameEn: v.nameEn, account: v.account, holder: v.holder || null, noteAr: v.noteAr || null, noteEn: v.noteEn || null,
        enabled: v.enabled, sort: Number(v.sort),
      });
      toast.show(t(`${M}.saved`), 'success'); setEditing(null); await load();
    } catch { toast.show(t(`${M}.saveError`), 'error'); }
    setBusy(false);
  };
  const set = (k: keyof MethodForm) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Card title={t(`${M}.title`)} headingLevel={2} data-testid="pay-methods-admin">
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${M}.desc`)}</p>
        {failed && <p className="ad-callout" role="alert">{t(`${M}.loadError`)}</p>}
        {list && !list.length && <p className="ad-small" data-testid="pay-methods-empty">{t(`${M}.empty`)}</p>}
        {list && list.length > 0 && (
          <ul className="pay-admin-list">
            {list.map((m) => (
              <li key={m.id} data-method={m.id}>
                <div>
                  <strong>{settings.language === 'en' ? m.nameEn : m.nameAr}</strong>{' '}
                  {m.enabled ? <Badge tone="success">{t(`${M}.on`)}</Badge> : <Badge tone="neutral">{t(`${M}.off`)}</Badge>}
                  <div className="ad-small"><bdi dir="ltr">{m.account}</bdi>{m.holder ? ` · ${m.holder}` : ''}</div>
                </div>
                <Button size="sm" icon="edit" onClick={() => open(m)} data-testid="pay-method-edit">{t(`${M}.edit`)}</Button>
              </li>
            ))}
          </ul>
        )}
        <div><Button icon="plus" onClick={() => open('new')} disabledReason={list === null ? t(`${M}.loading`) : undefined} data-testid="pay-method-add">{t(`${M}.add`)}</Button></div>
      </div>
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={t(editing === 'new' ? `${M}.addTitle` : `${M}.editTitle`)}
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>{t('admin.common.cancel')}</Button>
          <Button variant="primary" type="submit" form={formId} loading={busy} data-testid="pay-method-save">{t(`${M}.save`)}</Button></>}>
        <form id={formId} className="ad-stack" onSubmit={(e: FormEvent) => { void save(e); }} noValidate>
          <TextField name="pm-name-ar" label={t(`${M}.nameAr`)} hint={t(`${M}.nameHint`)} value={v.nameAr} onChange={set('nameAr')} error={tried ? errs.nameAr : undefined} required />
          <TextField name="pm-name-en" dir="ltr" label={t(`${M}.nameEn`)} hint={t(`${M}.nameEnHint`)} value={v.nameEn} onChange={set('nameEn')} />
          <TextField name="pm-account" dir="ltr" label={t(`${M}.account`)} hint={t(`${M}.accountHint`)} value={v.account} onChange={set('account')} error={tried ? errs.account : undefined} required />
          <TextField name="pm-holder" label={t(`${M}.holder`)} value={v.holder} onChange={set('holder')} />
          <TextArea name="pm-note-ar" rows={2} maxLength={500} label={t(`${M}.noteAr`)} value={v.noteAr} onChange={set('noteAr')} />
          <TextArea name="pm-note-en" rows={2} maxLength={500} dir="ltr" label={t(`${M}.noteEn`)} value={v.noteEn} onChange={set('noteEn')} />
          <TextField name="pm-sort" dir="ltr" inputMode="numeric" label={t(`${M}.sort`)} value={v.sort} onChange={set('sort')} error={tried ? errs.sort : undefined} />
          <Checkbox label={t(`${M}.enabled`)} checked={v.enabled} onChange={(e: ChangeEvent<HTMLInputElement>) => { const c = e.target.checked; setV((x) => ({ ...x, enabled: c })); }} data-testid="pay-method-enabled" />
        </form>
      </Modal>
    </Card>
  );
}

export function PaymentRequests() {
  const { t, tx } = useAdminText();
  const { fmt, settings } = useApp();
  const { state, can, reset } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [rows, setRows] = useState<PayRequest[] | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [approving, setApproving] = useState<PayRequest | null>(null);
  const [rejecting, setRejecting] = useState<PayRequest | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const allowed = can('subscriptions.view');
  const decide = can('subscriptions.manage');
  const load = useCallback(async () => {
    if (!allowed) return;
    try {
      const [r, p] = await Promise.all([loadPayRequestsAdmin(client), loadPlansAdmin(client).catch(() => [] as Plan[])]);
      setRows(r); setPlans(p); setFailed(false);
    } catch { setFailed(true); }
  }, [client, allowed]);
  useEffect(() => { void load(); }, [load]);
  // the owner's decision: receipt pictures are kept a year — old ones are removed quietly when she opens this
  useEffect(() => { if (decide) removeOldReceipts(client).catch(() => undefined); }, [client, decide]);
  if (!allowed) return null;

  const student = (id: string) => state.students.find((s) => s.id === id);
  const planName = (id: string) => { const p = plans.find((x) => x.id === id); return p ? (settings.language === 'en' ? p.nameEn : p.nameAr) : '—'; };
  // 14A: a request for a coin pack (no plan): its coins
  const whatOf = (r: PayRequest) => (r.packId ? t('product.pricing.coins.packLine', { n: formatNumber(r.coins ?? 0, fmt) }) : planName(r.planId));
  const pending = (rows ?? []).filter((r) => r.status === 'pending');
  const shown = showAll ? rows ?? [] : pending;
  const view = async (r: PayRequest) => {
    if (!r.receiptPath) return;
    try { window.open(await receiptUrl(client, r.receiptPath), '_blank', 'noopener'); } catch { toast.show(t(`${R}.viewError`), 'error'); }
  };
  const approve = async () => {
    if (!approving) return;
    setBusy(true);
    try { await approvePay(client, approving.id, text); toast.show(t(`${R}.approved`), 'success'); setApproving(null); setText(''); await load(); reset(); }
    catch (x) { toast.show(t(payErrorOf(x) === 'state' ? `${R}.errState` : payErrorOf(x) === 'forbidden' ? `${R}.errForbidden` : `${R}.errOther`), 'error'); }
    setBusy(false);
  };
  const reject = async () => {
    if (!rejecting || !text.trim()) return;
    setBusy(true);
    try { await rejectPay(client, rejecting.id, text); toast.show(t(`${R}.rejected`), 'success'); setRejecting(null); setText(''); await load(); }
    catch (x) { toast.show(t(payErrorOf(x) === 'state' ? `${R}.errState` : `${R}.errOther`), 'error'); }
    setBusy(false);
  };
  const TONE = { pending: 'warning', approved: 'success', rejected: 'danger', withdrawn: 'neutral' } as const;
  return (
    <Card title={t(`${R}.title`, { n: formatNumber(pending.length, fmt) })} headingLevel={2} data-testid="pay-requests-admin">
      <div className="ad-stack">
        {failed && <p className="ad-callout" role="alert">{t(`${R}.loadError`)}</p>}
        {rows && !shown.length && <p className="ad-small ad-muted">{t(showAll ? `${R}.none` : `${R}.noneWaiting`)}</p>}
        {shown.length > 0 && (
          <ul className="pay-admin-list">
            {shown.map((r) => {
              const st = student(r.studentId);
              return (
                <li key={r.id} data-request={r.id} data-state={r.status}>
                  <div className="pay-admin-list__main">
                    <div><strong>{st ? tx(st.name) : '—'}</strong> <span className="ad-small ad-muted"><bdi dir="ltr">{st?.email ?? ''}</bdi></span></div>
                    <div className="ad-small">{whatOf(r)} · <strong>{t('product.pricing.price', { n: formatMoney(r.amount, fmt) })}</strong> · {r.methodName}{r.code ? ` · ${r.code}` : ''}</div>
                    <div className="ad-small ad-muted">
                      {formatDate(new Date(r.createdAt), fmt)}
                      {r.reference && <> · {t(`${R}.ref`)} <bdi dir="ltr">{r.reference}</bdi></>}
                    </div>
                    {r.note && <div className="ad-small">«{r.note}»</div>}
                    {r.status === 'rejected' && r.rejectReason && <div className="ad-small">{t(`${R}.reason`)} {r.rejectReason}</div>}
                  </div>
                  <div className="pay-admin-list__acts">
                    <Badge tone={TONE[r.status]}>{t(`${R}.state.${r.status}`)}</Badge>
                    {r.receiptPath && !r.receiptRemoved && <Button size="sm" icon="eye" onClick={() => { void view(r); }} data-testid="pay-receipt">{t(`${R}.receipt`)}</Button>}
                    {r.receiptRemoved && <span className="ad-small ad-muted">{t(`${R}.receiptRemoved`)}</span>}
                    {r.status === 'pending' && decide && <>
                      <Button size="sm" variant="primary" onClick={() => { setApproving(r); setText(''); }} data-testid="pay-approve">{t(`${R}.approve`)}</Button>
                      <Button size="sm" variant="ghost" onClick={() => { setRejecting(r); setText(''); }} data-testid="pay-reject">{t(`${R}.reject`)}</Button>
                    </>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {rows && rows.length > pending.length && (
          <div><Button size="sm" variant="ghost" onClick={() => setShowAll((x) => !x)} data-testid="pay-show-all">{t(showAll ? `${R}.showWaiting` : `${R}.showAll`)}</Button></div>
        )}
        {!decide && <p className="ad-small ad-muted">{t(`${R}.viewOnly`)}</p>}
      </div>
      <Modal open={approving !== null} onClose={() => setApproving(null)} title={t(`${R}.approveTitle`)}
        footer={<><Button variant="ghost" onClick={() => setApproving(null)}>{t('admin.common.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => { void approve(); }} data-testid="pay-approve-confirm">{t(`${R}.approveConfirm`)}</Button></>}>
        {approving && <p>{t(`${R}.approveBody`, { plan: whatOf(approving), amount: t('product.pricing.price', { n: formatMoney(approving.amount, fmt) }) })}</p>}
        <TextField name="pay-approve-note" label={t(`${R}.note`)} value={text} onChange={(e: ChangeEvent<HTMLInputElement>) => setText(e.target.value)} />
      </Modal>
      <Modal open={rejecting !== null} onClose={() => setRejecting(null)} title={t(`${R}.rejectTitle`)}
        footer={<><Button variant="ghost" onClick={() => setRejecting(null)}>{t('admin.common.cancel')}</Button>
          <Button variant="danger" loading={busy} disabledReason={!text.trim() ? t(`${R}.reasonNeeded`) : undefined} onClick={() => { void reject(); }} data-testid="pay-reject-confirm">{t(`${R}.rejectConfirm`)}</Button></>}>
        <TextArea name="pay-reject-reason" rows={3} maxLength={300} label={t(`${R}.reasonLabel`)} hint={t(`${R}.reasonHint`)} value={text}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setText(e.target.value)} />
      </Modal>
    </Card>
  );
}
