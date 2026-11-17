import { useCallback, useEffect, useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Checkbox, Modal, Select, Table, TextField, useToast } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { formatNumber } from '../../src/lib/format';
import { AdminPage } from '../../src/features/admin/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import { NAME_MAX, loadPlansAdmin, parsePrice, savePlan, toPricingError, validatePlan, type Plan } from '../pricing/api';

/**
 * Pricing A — the owner's plans (pricing.manage: the owner, and whoever she grants it to, Q-116 b).
 * Monthly plans in shekels (the owner's decision); a plan is never deleted, it is hidden (the
 * subscription history points at it). Every change is the audited admin_plan_save.
 */
const T = 'product.pricing.admin';
type Dialog = { kind: 'add' } | { kind: 'edit'; plan: Plan } | null;

export function Pricing() {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const { reset } = useAdmin();
  const toast = useToast();
  const [list, setList] = useState<Plan[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const load = useCallback(async () => {
    try { setList(await loadPlansAdmin(client)); setFailed(false); } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const name = (p: Plan) => (settings.language === 'en' ? p.nameEn : p.nameAr);
  const done = async (msg: string) => { toast.show(msg, 'success'); await load(); reset(); };
  return (
    <AdminPage title={t(`${T}.title`)} description={t(`${T}.desc`)}
      actions={<Button variant="primary" icon="plus" onClick={() => setDialog({ kind: 'add' })} disabledReason={list === null ? t(`${T}.loading`) : undefined} data-testid="plan-add">{t(`${T}.add`)}</Button>}>
      <div className="ad-stack" data-testid="pricing-admin">
        {failed && <p className="ad-callout" role="alert">{t(`${T}.loadError`)}</p>}
        {list && !list.length && <EmptyState icon="ticket" title={t(`${T}.empty`)} description={t(`${T}.emptyDesc`)} />}
        {list && list.length > 0 && (
          <Table caption={t(`${T}.caption`)} rowKey={(p) => p.id} rows={list}
            columns={[
              { key: 'name', header: t(`${T}.name`), render: (p) => <bdi data-plan={p.id}>{name(p)}</bdi> },
              { key: 'price', header: t(`${T}.price`), render: (p) => t('product.pricing.perMonth', { n: formatNumber(p.price, fmt) }) },
              { key: 'ai', header: t(`${T}.ai`), render: (p) => (p.includesAi ? <Badge tone="brand">{t(`${T}.withAi`)}</Badge> : t(`${T}.withoutAi`)) },
              { key: 'shown', header: t(`${T}.shown`), render: (p) => (p.visible ? <Badge tone="success">{t(`${T}.visible`)}</Badge> : <Badge tone="neutral">{t(`${T}.hidden`)}</Badge>) },
              { key: 'sort', header: t(`${T}.sort`), render: (p) => formatNumber(p.sort, fmt) },
              { key: 'edit', header: t(`${T}.actions`), render: (p) => <Button size="sm" icon="edit" onClick={() => setDialog({ kind: 'edit', plan: p })} data-testid="plan-edit">{t(`${T}.edit`)}</Button> },
            ]} />
        )}
        <p className="ad-small ad-muted">{t(`${T}.aiNote`)}</p>
        <p className="ad-small ad-muted">{t(`${T}.snapshotNote`)}</p>
      </div>
      <PlanDialog dialog={dialog} onClose={() => setDialog(null)} onDone={done} />
    </AdminPage>
  );
}

function PlanDialog({ dialog, onClose, onDone }: { dialog: Dialog; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const formId = useId();
  const [v, setV] = useState({ nameAr: '', nameEn: '', price: '', sort: '0' });
  const [includesAi, setIncludesAi] = useState(false);
  const [visible, setVisible] = useState(true);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!dialog) return;
    const p = dialog.kind === 'edit' ? dialog.plan : null;
    setV({ nameAr: p?.nameAr ?? '', nameEn: p?.nameEn ?? '', price: p ? String(p.price) : '', sort: String(p?.sort ?? 0) });
    setIncludesAi(p?.includesAi ?? false); setVisible(p?.visible ?? true); setTried(false);
  }, [dialog]);
  const errs = validatePlan(v);
  const err = (k: keyof typeof errs) => (tried && errs[k] ? t(`${T}.v.${errs[k]}`, { max: NAME_MAX }) : undefined);
  const set = (k: keyof typeof v) => (e: ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!dialog || Object.keys(errs).length || busy) return;
    setBusy(true);
    try {
      await savePlan(client, dialog.kind === 'edit' ? dialog.plan.id : null,
        { nameAr: v.nameAr, nameEn: v.nameEn, price: parsePrice(v.price) ?? 0, includesAi, visible, sort: Number(v.sort) });
      onClose();
      await onDone(t(dialog.kind === 'edit' ? `${T}.saved` : `${T}.added`));
    } catch (x) { toast.show(t(`${T}.errors.${toPricingError(x)}`), 'error'); }
    setBusy(false);
  };
  return (
    <Modal open={Boolean(dialog)} onClose={onClose} title={t(dialog?.kind === 'edit' ? `${T}.editTitle` : `${T}.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${T}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} data-testid="plan-save">{t(`${T}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="ad-stack" data-testid="plan-form">
        <TextField name="plan-name-ar" dir="rtl" lang="ar" label={t(`${T}.nameAr`)} value={v.nameAr} onChange={set('nameAr')} error={err('nameAr')} maxLength={NAME_MAX} required />
        <TextField name="plan-name-en" dir="ltr" lang="en" label={t(`${T}.nameEn`)} value={v.nameEn} onChange={set('nameEn')} error={err('nameEn')} maxLength={NAME_MAX} required />
        <TextField name="plan-price" dir="ltr" inputMode="decimal" label={t(`${T}.priceLabel`)} hint={t(`${T}.priceHint`)} value={v.price} onChange={set('price')} error={err('price')} required />
        <TextField name="plan-sort" dir="ltr" inputMode="numeric" label={t(`${T}.sortLabel`)} hint={t(`${T}.sortHint`)} value={v.sort} onChange={set('sort')} error={err('sort')} />
        <Checkbox label={t(`${T}.aiLabel`)} checked={includesAi} onChange={(e: ChangeEvent<HTMLInputElement>) => setIncludesAi(e.target.checked)} data-testid="plan-ai" />
        <Checkbox label={t(`${T}.visibleLabel`)} checked={visible} onChange={(e: ChangeEvent<HTMLInputElement>) => setVisible(e.target.checked)} data-testid="plan-visible" />
        <p className="ad-small ad-muted">{t(`${T}.monthlyNote`)}</p>
      </form>
    </Modal>
  );
}

/**
 * In the activate / renew dialog: choose a plan (its length is 30 days; the database sets the price
 * and keeps it with the event), or "no plan" for a free length as before (e.g. a gift).
 */
export function PlanPicker({ value, onChange }: { value: string | null; onChange: (plan: { id: string; days: number } | null) => void }) {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const [list, setList] = useState<Plan[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    loadPlansAdmin(client).then((l) => {
      if (!alive) return;
      setList(l);
      // the first shown plan is chosen by default; "no plan" stays one click away
      const first = l.find((p) => p.visible);
      if (first && value === null) onChange({ id: first.id, days: first.durationDays });
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  if (failed) return <p className="ad-callout" role="alert">{t(`${T}.pickerError`)}</p>;
  if (!list) return <p className="ad-small ad-muted" role="status">{t(`${T}.loading`)}</p>;
  if (!list.length) return <p className="ad-small ad-muted" data-testid="plan-none">{t(`${T}.pickerEmpty`)}</p>;
  const name = (p: Plan) => (settings.language === 'en' ? p.nameEn : p.nameAr);
  const chosen = list.find((p) => p.id === value) ?? null;
  return (
    <div className="ad-stack" data-testid="plan-picker">
      <Select label={t(`${T}.picker`)} value={value ?? ''} data-testid="plan-select"
        onChange={(e: ChangeEvent<HTMLSelectElement>) => {
          const p = list.find((x) => x.id === e.target.value);
          onChange(p ? { id: p.id, days: p.durationDays } : null);
        }}
        options={[
          ...list.map((p) => ({ value: p.id, label: `${name(p)} — ${t('product.pricing.perMonth', { n: formatNumber(p.price, fmt) })}${p.visible ? '' : ` (${t(`${T}.hidden`)})`}` })),
          { value: '', label: t(`${T}.noPlan`) },
        ]} />
      <p className="ad-small" data-testid="plan-amount">
        {chosen ? t(`${T}.willRecord`, { n: formatNumber(chosen.price, fmt), days: formatNumber(chosen.durationDays, fmt) }) : t(`${T}.noPlanNote`)}
      </p>
    </div>
  );
}
