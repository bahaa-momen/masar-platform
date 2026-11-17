import { useCallback, useEffect, useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, RadioGroup, Select, Table, TextField, useToast } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { formatDate, formatNumber } from '../../src/lib/format';
import { AdminPage } from '../../src/features/admin/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import {
  NAME_MAX, TRIAL_MAX_DAYS, cleanCode, endOfDay, loadCoupons, loadPlansAdmin, loadTrial, parsePrice, previewPrice, saveCoupon, savePlan, saveTrial,
  toPricingError, validateCoupon, validatePlan, type Coupon, type CouponError, type CouponKind, type Plan,
} from '../pricing/api';
import { formatMoney } from '../pricing/money';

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
              { key: 'price', header: t(`${T}.price`), render: (p) => t('product.pricing.perMonth', { n: formatMoney(p.price, fmt) }) },
              { key: 'ai', header: t(`${T}.ai`), render: (p) => (p.includesAi ? <Badge tone="brand">{t(`${T}.withAi`)}</Badge> : t(`${T}.withoutAi`)) },
              { key: 'shown', header: t(`${T}.shown`), render: (p) => (p.visible ? <Badge tone="success">{t(`${T}.visible`)}</Badge> : <Badge tone="neutral">{t(`${T}.hidden`)}</Badge>) },
              { key: 'sort', header: t(`${T}.sort`), render: (p) => formatNumber(p.sort, fmt) },
              { key: 'edit', header: t(`${T}.actions`), render: (p) => <Button size="sm" icon="edit" onClick={() => setDialog({ kind: 'edit', plan: p })} data-testid="plan-edit">{t(`${T}.edit`)}</Button> },
            ]} />
        )}
        <p className="ad-small ad-muted">{t(`${T}.aiNote`)}</p>
        <p className="ad-small ad-muted">{t(`${T}.snapshotNote`)}</p>
        <TrialCard />
        <CouponsCard />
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
 * In the activate / renew dialog: choose a plan (its length is 30 days) and, if the student sent one, a
 * coupon code. The DATABASE sets the price (admin_price_preview shows it before confirming, the same
 * calculation keeps it with the event). "No plan" keeps the free length as before (e.g. a gift).
 */
export function PlanPicker({ subId, value, onChange }: { subId: string; value: string | null; onChange: (plan: { id: string; days: number; coupon?: string } | null) => void }) {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const [list, setList] = useState<Plan[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<{ price: number; amount: number; coupon: boolean } | { error: CouponError } | null>(null);
  useEffect(() => {
    let alive = true;
    loadPlansAdmin(client).then((l) => {
      if (!alive) return;
      setList(l);
      // the first shown plan is chosen by default; "no plan" stays one click away
      const first = l.find((p) => p.visible);
      if (first && value === null) onChange({ id: first.id, days: first.durationDays, coupon: '' });
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  // the price for this student, with the code, as the database will compute it
  useEffect(() => {
    if (!value) { setPreview(null); return; }
    let alive = true;
    const id = window.setTimeout(() => {
      previewPrice(client, subId, value, code).then((r) => { if (alive) setPreview(r); }).catch(() => { if (alive) setPreview({ error: 'network' }); });
    }, 350);
    return () => { alive = false; window.clearTimeout(id); };
  }, [client, subId, value, code]);
  if (failed) return <p className="ad-callout" role="alert">{t(`${T}.pickerError`)}</p>;
  if (!list) return <p className="ad-small ad-muted" role="status">{t(`${T}.loading`)}</p>;
  if (!list.length) return <p className="ad-small ad-muted" data-testid="plan-none">{t(`${T}.pickerEmpty`)}</p>;
  const name = (p: Plan) => (settings.language === 'en' ? p.nameEn : p.nameAr);
  const chosen = list.find((p) => p.id === value) ?? null;
  const pick = (id: string, c: string) => {
    const p = list.find((x) => x.id === id);
    onChange(p ? { id: p.id, days: p.durationDays, coupon: c } : null);
  };
  return (
    <div className="ad-stack" data-testid="plan-picker">
      <Select label={t(`${T}.picker`)} value={value ?? ''} data-testid="plan-select"
        onChange={(e: ChangeEvent<HTMLSelectElement>) => pick(e.target.value, code)}
        options={[
          ...list.map((p) => ({ value: p.id, label: `${name(p)} — ${t('product.pricing.perMonth', { n: formatMoney(p.price, fmt) })}${p.visible ? '' : ` (${t(`${T}.hidden`)})`}` })),
          { value: '', label: t(`${T}.noPlan`) },
        ]} />
      {chosen && (
        <TextField name="coupon-code" dir="ltr" label={t(`${T}.codeLabel`)} hint={t(`${T}.codeHint`)} value={code} autoComplete="off"
          onChange={(e: ChangeEvent<HTMLInputElement>) => { const c = cleanCode(e.target.value); setCode(c); pick(chosen.id, c); }}
          error={preview && 'error' in preview && code ? t(`product.pricing.coupon.errors.${preview.error}`) : undefined} />
      )}
      <p className="ad-small" data-testid="plan-amount" aria-live="polite">
        {!chosen ? t(`${T}.noPlanNote`)
          : preview && !('error' in preview)
            ? (preview.coupon
              ? t(`${T}.willRecordCoupon`, { n: formatMoney(preview.amount, fmt), price: formatMoney(preview.price, fmt), days: formatNumber(chosen.durationDays, fmt) })
              : t(`${T}.willRecord`, { n: formatMoney(preview.amount, fmt), days: formatNumber(chosen.durationDays, fmt) }))
            : t(`${T}.willRecord`, { n: formatMoney(chosen.price, fmt), days: formatNumber(chosen.durationDays, fmt) })}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- Pricing B: the free trial (Q-109)

function TrialCard() {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [enabled, setEnabled] = useState(true);
  const [days, setDays] = useState('7');
  const [loaded, setLoaded] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    loadTrial(client).then((x) => { if (!alive) return; setEnabled(x.enabled); setDays(String(x.days)); setLoaded(true); }).catch(() => { if (alive) setLoaded(false); });
    return () => { alive = false; };
  }, [client]);
  const n = Number(days);
  const bad = !/^\d{1,2}$/.test(days) || n < 1 || n > TRIAL_MAX_DAYS;
  const save = async () => {
    if (bad || busy) return;
    setBusy(true);
    try { await saveTrial(client, { enabled, days: n }); toast.show(t(`${T}.trial.saved`), 'success'); }
    catch (e) { toast.show(t(`${T}.errors.${toPricingError(e)}`), 'error'); }
    setBusy(false);
  };
  return (
    <Card title={t(`${T}.trial.title`)} headingLevel={2} data-testid="trial-card">
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.trial.desc`)}</p>
        {loaded === false && <p className="ad-callout" role="alert">{t(`${T}.loadError`)}</p>}
        {loaded && (
          <>
            <Checkbox label={t(`${T}.trial.enabled`)} checked={enabled} onChange={(e: ChangeEvent<HTMLInputElement>) => setEnabled(e.target.checked)} data-testid="trial-enabled" />
            <TextField name="trial-days" dir="ltr" inputMode="numeric" label={t(`${T}.trial.days`)} value={days}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setDays(e.target.value.replace(/[^\d]/g, ''))} error={bad ? t(`${T}.trial.daysRange`, { max: TRIAL_MAX_DAYS }) : undefined} />
            <div><Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="trial-save">{t(`${T}.save`)}</Button></div>
          </>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Pricing B: coupons

type CouponDialogState = { kind: 'add' } | { kind: 'edit'; coupon: Coupon } | null;

function CouponsCard() {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [list, setList] = useState<Coupon[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<CouponDialogState>(null);
  const load = useCallback(async () => {
    try { setList(await loadCoupons(client)); setFailed(false); } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const valueText = (c: Coupon) => (c.kind === 'percent' ? t(`${T}.coupon.percentOff`, { n: formatMoney(c.value, fmt) }) : t(`${T}.coupon.amountOff`, { n: formatMoney(c.value, fmt) }));
  return (
    <Card title={t(`${T}.coupon.title`)} headingLevel={2} data-testid="coupons-card"
      actions={<Button size="sm" variant="primary" icon="plus" onClick={() => setDialog({ kind: 'add' })} disabledReason={list === null ? t(`${T}.loading`) : undefined} data-testid="coupon-add">{t(`${T}.coupon.add`)}</Button>}>
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.coupon.desc`)}</p>
        {failed && <p className="ad-callout" role="alert">{t(`${T}.loadError`)}</p>}
        {list && !list.length && <EmptyState icon="ticket" title={t(`${T}.coupon.empty`)} />}
        {list && list.length > 0 && (
          <Table caption={t(`${T}.coupon.title`)} rowKey={(c) => c.id} rows={list}
            columns={[
              { key: 'code', header: t(`${T}.coupon.code`), render: (c) => <bdi dir="ltr" data-coupon={c.code}>{c.code}</bdi> },
              { key: 'value', header: t(`${T}.coupon.value`), render: valueText },
              { key: 'ends', header: t(`${T}.coupon.ends`), render: (c) => (c.expiresAt ? formatDate(new Date(c.expiresAt), fmt) : t(`${T}.coupon.noEnd`)) },
              { key: 'uses', header: t(`${T}.coupon.uses`), render: (c) => (c.maxUses == null ? formatNumber(c.uses, fmt) : `${formatNumber(c.uses, fmt)} / ${formatNumber(c.maxUses, fmt)}`) },
              { key: 'on', header: t(`${T}.coupon.state`), render: (c) => (c.active ? <Badge tone="success">{t(`${T}.coupon.on`)}</Badge> : <Badge tone="neutral">{t(`${T}.coupon.off`)}</Badge>) },
              { key: 'edit', header: t(`${T}.actions`), render: (c) => <Button size="sm" icon="edit" onClick={() => setDialog({ kind: 'edit', coupon: c })} data-testid="coupon-edit">{t(`${T}.edit`)}</Button> },
            ]} />
        )}
      </div>
      <CouponDialog dialog={dialog} onClose={() => setDialog(null)} onDone={async (msg) => { toast.show(msg, 'success'); await load(); }} />
    </Card>
  );
}

function CouponDialog({ dialog, onClose, onDone }: { dialog: CouponDialogState; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const formId = useId();
  const [v, setV] = useState({ code: '', value: '', maxUses: '', expiresAt: '', note: '' });
  const [kind, setKind] = useState<CouponKind>('percent');
  const [active, setActive] = useState(true);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!dialog) return;
    const c = dialog.kind === 'edit' ? dialog.coupon : null;
    const ymd = (iso: string | null) => {
      if (!iso) return '';
      const d = new Date(iso);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    setV({ code: c?.code ?? '', value: c ? String(c.value) : '', maxUses: c?.maxUses == null ? '' : String(c.maxUses), expiresAt: ymd(c?.expiresAt ?? null), note: c?.note ?? '' });
    setKind(c?.kind ?? 'percent'); setActive(c?.active ?? true); setTried(false);
  }, [dialog]);
  const errs = validateCoupon({ ...v, kind }, dialog?.kind === 'add');
  const err = (k: keyof typeof errs) => (tried && errs[k] ? t(`${T}.coupon.v.${errs[k]}`) : undefined);
  const set = (k: keyof typeof v) => (e: ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!dialog || Object.keys(errs).length || busy) return;
    setBusy(true);
    try {
      await saveCoupon(client, dialog.kind === 'edit' ? dialog.coupon.id : null, {
        code: v.code, kind, value: parsePrice(v.value) ?? 0, maxUses: v.maxUses.trim() ? Number(v.maxUses) : null,
        expiresAt: endOfDay(v.expiresAt), active, note: v.note,
      });
      onClose();
      await onDone(t(dialog.kind === 'edit' ? `${T}.coupon.saved` : `${T}.coupon.added`));
    } catch (x) {
      const m = x && typeof x === 'object' && 'message' in x ? String((x as { message: unknown }).message) : '';
      toast.show(/duplicate/.test(m) ? t(`${T}.coupon.v.duplicate`) : t(`${T}.errors.${toPricingError(x)}`), 'error');
    }
    setBusy(false);
  };
  return (
    <Modal open={Boolean(dialog)} onClose={onClose} title={t(dialog?.kind === 'edit' ? `${T}.coupon.editTitle` : `${T}.coupon.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${T}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} data-testid="coupon-save">{t(`${T}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="ad-stack" data-testid="coupon-form">
        <TextField name="coupon-code" dir="ltr" autoComplete="off" label={t(`${T}.coupon.code`)} hint={t(`${T}.coupon.codeHint`)} value={v.code} onChange={set('code')} error={err('code')} required />
        <RadioGroup legend={t(`${T}.coupon.kind`)} name="coupon-kind" value={kind} onChange={(x: string) => setKind(x === 'amount' ? 'amount' : 'percent')}
          options={[{ value: 'percent', label: t(`${T}.coupon.percent`) }, { value: 'amount', label: t(`${T}.coupon.amount`) }]} />
        <TextField name="coupon-value" dir="ltr" inputMode="decimal" label={t(kind === 'percent' ? `${T}.coupon.valuePercent` : `${T}.coupon.valueAmount`)} value={v.value} onChange={set('value')} error={err('value')} required />
        <TextField name="coupon-ends" type="date" dir="ltr" label={t(`${T}.coupon.endsLabel`)} hint={t(`${T}.coupon.endsHint`)} value={v.expiresAt} onChange={set('expiresAt')} error={err('expiresAt')} />
        <TextField name="coupon-max" dir="ltr" inputMode="numeric" label={t(`${T}.coupon.maxLabel`)} hint={t(`${T}.coupon.maxHint`)} value={v.maxUses} onChange={set('maxUses')} error={err('maxUses')} />
        <TextField name="coupon-note" label={t(`${T}.coupon.note`)} value={v.note} onChange={set('note')} maxLength={200} />
        <Checkbox label={t(`${T}.coupon.activeLabel`)} checked={active} onChange={(e: ChangeEvent<HTMLInputElement>) => setActive(e.target.checked)} data-testid="coupon-active" />
      </form>
    </Modal>
  );
}
