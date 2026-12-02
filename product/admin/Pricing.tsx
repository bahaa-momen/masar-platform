import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, RadioGroup, Select, Table, TextField, useToast } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { formatDate, formatNumber, formatTime } from '../../src/lib/format';
import { AdminPage, useAdminText } from '../../src/features/admin/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import {
  NAME_MAX, OFFER_VARS, TEXT_MAX, TRIAL_MAX_DAYS, cleanCode, endOfDay, fillOffer, groupActivate, incomeReport, loadCoupons, loadPlansAdmin, loadPricingSettings, loadTrial,
  parsePrice, previewPrice, saveCoupon, saveGroup, saveLaunch, savePlan, saveTrial,
  toPricingError, validateCoupon, validatePlan, loadInviteAdmin, saveInvite, loadFreeSettings, saveFreeSettings, switchFree, parseFree, FREE_LIMITS, type InviteAdmin, type Coupon, type CouponError, type CouponKind, type GroupSettings, type IncomeReport, type LaunchSettings, type Plan,
} from '../pricing/api';
import { formatMoney } from '../pricing/money';
import { PayMethodsCard } from './Payments';
import { AiSpendCard, CoinsAdminCard } from './Coins';
import { FreePlanCard, LaunchOfferCard } from './FreePlan';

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
        <PayMethodsCard />
        <FreeCard />
        <FreePlanCard />
        <LaunchOfferCard plans={list ?? []} />
        <CoinsAdminCard />
        <AiSpendCard />
        {/* the trial is replaced by the launch offer (2026-12-02); TrialCard stays in the code, unused */}
        <CouponsCard />
        <LaunchAndGroup plans={list ?? []} />
        <InviteAdminCard />
        <IncomeCard />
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
  const [preview, setPreview] = useState<{ price: number; amount: number; coupon: boolean; discount: string | null } | { error: CouponError } | null>(null);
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
            ? (preview.discount === 'invite'
              ? t(`${T}.willRecordInvite`, { n: formatMoney(preview.amount, fmt), price: formatMoney(preview.price, fmt), days: formatNumber(chosen.durationDays, fmt) })
              : preview.discount === 'launch'
              ? t(`${T}.willRecordLaunch`, { n: formatMoney(preview.amount, fmt), price: formatMoney(preview.price, fmt), days: formatNumber(chosen.durationDays, fmt) })
              : preview.coupon
              ? t(`${T}.willRecordCoupon`, { n: formatMoney(preview.amount, fmt), price: formatMoney(preview.price, fmt), days: formatNumber(chosen.durationDays, fmt) })
              : t(`${T}.willRecord`, { n: formatMoney(preview.amount, fmt), days: formatNumber(chosen.durationDays, fmt) }))
            : t(`${T}.willRecord`, { n: formatMoney(chosen.price, fmt), days: formatNumber(chosen.durationDays, fmt) })}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- Pricing B: the free trial (Q-109)

// ---------------------------------------------------------------- 13L: the free plan's limits

function FreeCard() {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  type K = 'storageMb' | 'fileMb' | 'aiUses' | 'courses';
  const [v, setV] = useState<Record<K, string>>({ storageMb: '200', fileMb: '10', aiUses: '3', courses: '4' });
  const [students, setStudents] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<K | null>(null);
  // 13M-1: the switch — on, or off with the date it stops (3 days after switching off)
  const [sw, setSw] = useState<{ enabled: boolean; offAt: string | null; onNow: boolean } | null>(null);
  const [askOff, setAskOff] = useState(false);
  const [swBusy, setSwBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    loadFreeSettings(client).then((x) => {
      if (!alive) return;
      setV({ storageMb: String(x.storageMb), fileMb: String(x.fileMb), aiUses: String(x.aiUses), courses: String(x.courses) }); setStudents(x.students);
      setSw({ enabled: x.enabled, offAt: x.offAt, onNow: x.onNow }); setLoaded(true);
    }).catch(() => { if (alive) setLoaded(false); });
    return () => { alive = false; };
  }, [client]);
  const save = async () => {
    if (busy) return;
    const p = parseFree(v);
    if (!p.ok) { setBad(p.field); return; }
    setBad(null); setBusy(true);
    try { await saveFreeSettings(client, p.value); toast.show(t(`${T}.free.saved`), 'success'); }
    catch (e) { toast.show(t(`${T}.errors.${toPricingError(e)}`), 'error'); }
    setBusy(false);
  };
  const doSwitch = async (on: boolean) => {
    if (swBusy) return;
    setSwBusy(true);
    try {
      const offAt = await switchFree(client, on);
      setSw({ enabled: on ? true : (sw?.enabled ?? true), offAt: on ? null : offAt, onNow: on ? true : !!offAt && new Date(offAt).getTime() > Date.now() });
      setAskOff(false);
      toast.show(t(`${T}.free.switched`), 'success');
    } catch (e) { toast.show(t(`${T}.errors.${toPricingError(e)}`), 'error'); }
    setSwBusy(false);
  };
  const rangeKey = (k: K) => (k === 'storageMb' ? 'storage' : k === 'fileMb' ? 'file' : k === 'aiUses' ? 'ai' : 'courses');
  const field = (k: K) => (
    <TextField name={`free-${k}`} dir="ltr" inputMode="numeric" label={t(`${T}.free.${k}`)} value={v[k]} data-testid={`free-${k}`}
      onChange={(e: ChangeEvent<HTMLInputElement>) => { setV({ ...v, [k]: e.target.value.replace(/[^\d\u0660-\u0669]/g, '') }); setBad(null); }}
      error={bad === k ? t(`${T}.free.range.${k}`, { min: formatNumber(FREE_LIMITS[rangeKey(k)][0], fmt), max: formatNumber(FREE_LIMITS[rangeKey(k)][1], fmt) }) : undefined} />
  );
  const offAt = sw?.offAt ? new Date(sw.offAt) : null;
  const swState = !sw ? null : !offAt ? 'on' : sw.onNow ? 'ending' : 'off';
  return (
    <Card title={t(`${T}.free.title`)} headingLevel={2} data-testid="free-card">
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.free.desc`)}</p>
        {loaded === false && <p className="ad-callout" role="alert">{t(`${T}.loadError`)}</p>}
        {loaded && (
          <>
            {students != null && <p className="ad-small" data-testid="free-students">{t(`${T}.free.students`, { n: formatNumber(students, fmt) })}</p>}
            {field('courses')}
            {field('storageMb')}
            {field('fileMb')}
            {field('aiUses')}
            <p className="ad-small ad-muted">{t(`${T}.free.paidNote`)}</p>
            <div><Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="free-save">{t(`${T}.save`)}</Button></div>
            <p className="ad-small"><strong>{t(`${T}.free.switchTitle`)}</strong></p>
            <p className="ad-small" data-testid="free-switch-state" data-state={swState ?? undefined}>
              {swState === 'on' ? t(`${T}.free.switchOn`)
                : swState === 'ending' && offAt ? t(`${T}.free.switchOffAt`, { date: `${formatDate(offAt, fmt)} ${formatTime(offAt, fmt)}` })
                  : t(`${T}.free.switchOff`)}
            </p>
            <div>
              {swState === 'on'
                ? <Button variant="secondary" onClick={() => setAskOff(true)} data-testid="free-turn-off">{t(`${T}.free.turnOff`)}</Button>
                : <Button variant="primary" loading={swBusy} onClick={() => { void doSwitch(true); }} data-testid="free-turn-on">{t(`${T}.free.turnOn`)}</Button>}
            </div>
          </>
        )}
      </div>
      <Modal open={askOff} onClose={() => setAskOff(false)} title={t(`${T}.free.confirmOffTitle`)}
        footer={<><Button variant="secondary" onClick={() => setAskOff(false)}>{t(`${T}.cancel`)}</Button>
          <Button variant="danger" loading={swBusy} onClick={() => { void doSwitch(false); }} data-testid="free-off-confirm">{t(`${T}.free.confirmOffYes`)}</Button></>}>
        <p>{t(`${T}.free.confirmOff`)}</p>
      </Modal>
    </Card>
  );
}

export function TrialCard() {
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

// ---------------------------------------------------------------- Pricing C: launch price, group price

const ymNow = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

function LaunchAndGroup({ plans }: { plans: Plan[] }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const [data, setData] = useState<{ launch: LaunchSettings; group: GroupSettings } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try { setData(await loadPricingSettings(client)); setFailed(false); } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  if (failed) return <p className="ad-callout" role="alert">{t(`${T}.loadError`)}</p>;
  if (!data) return <p className="ad-small ad-muted" role="status">{t(`${T}.loading`)}</p>;
  return (
    <>
      <LaunchCard initial={data.launch} plans={plans} onSaved={load} />
      <GroupCard initial={data.group} plans={plans} onSaved={load} />
    </>
  );
}

function LaunchCard({ initial, plans, onSaved }: { initial: LaunchSettings; plans: Plan[]; onSaved: () => Promise<void> }) {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [planId, setPlanId] = useState(initial.planId ?? plans.find((p) => p.visible)?.id ?? '');
  const [price, setPrice] = useState(initial.price == null ? '' : String(initial.price));
  const [seats, setSeats] = useState(initial.seats == null ? '' : String(initial.seats));
  const [showSeats, setShowSeats] = useState(initial.showSeats);
  const [grace, setGrace] = useState(String(initial.graceDays));
  const [txt, setTxt] = useState({ textAr: initial.textAr, textEn: initial.textEn, waAr: initial.waAr, waEn: initial.waEn });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const plan = plans.find((p) => p.id === planId) ?? null;
  const p = parsePrice(price);
  const nSeats = Number(seats);
  const nGrace = Number(grace);
  const errs: Record<string, string> = {};
  if (enabled && !plan) errs.plan = 'plan';
  if (price.trim() && p === null) errs.price = 'price'; else if (enabled && p === null) errs.price = 'price';
  else if (p !== null && plan && p >= plan.price) errs.price = 'notLower';
  if ((enabled || seats.trim()) && !(/^\d{1,6}$/.test(seats.trim()) && nSeats >= 1 && nSeats <= 100000)) errs.seats = 'seats';
  if (!/^\d{1,2}$/.test(grace.trim()) || nGrace > 60) errs.grace = 'grace';
  for (const k of ['textAr', 'textEn', 'waAr', 'waEn'] as const) if ([...txt[k].trim()].length > TEXT_MAX) errs[k] = 'tooLong';
  if (enabled && !txt.textAr.trim()) errs.textAr = 'required';
  if (enabled && !txt.textEn.trim()) errs.textEn = 'required';
  const err = (k: string) => (tried && errs[k] ? t(`${T}.launch.v.${errs[k]}`, { max: TEXT_MAX }) : undefined);
  const setT = (k: keyof typeof txt) => (e: ChangeEvent<HTMLInputElement>) => setTxt((x) => ({ ...x, [k]: e.target.value }));
  const seatsRemaining = initial.seats == null ? null : Math.max(initial.seats - initial.holders, 0);
  // what the card will say, with the numbers the database will give
  const sample = fillOffer(settings.language === 'en' ? txt.textEn : txt.textAr, {
    launch_price: p === null ? null : formatMoney(p, fmt), normal_price: plan ? formatMoney(plan.price, fmt) : null,
    seats_left: showSeats && seats.trim() ? formatNumber(Math.max(nSeats - initial.holders, 0), fmt) : null, seats_total: showSeats && seats.trim() ? formatNumber(nSeats, fmt) : null,
  });
  const save = async () => {
    setTried(true);
    if (Object.keys(errs).length || busy) return;
    setBusy(true);
    try {
      await saveLaunch(client, { enabled, planId: plan?.id ?? null, price: p, seats: seats.trim() ? nSeats : null, showSeats, graceDays: nGrace, ...txt });
      toast.show(t(`${T}.launch.saved`), 'success');
      await onSaved();
    } catch (e) { toast.show(t(`${T}.errors.${toPricingError(e)}`), 'error'); }
    setBusy(false);
  };
  return (
    <Card title={t(`${T}.launch.title`)} headingLevel={2} data-testid="launch-card">
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.launch.desc`)}</p>
        <p className="ad-small" data-testid="launch-seats">{t(`${T}.launch.used`, { used: formatNumber(initial.holders, fmt), kept: formatNumber(initial.kept, fmt), remaining: seatsRemaining == null ? '—' : formatNumber(seatsRemaining, fmt) })}</p>
        <Checkbox label={t(`${T}.launch.enabled`)} checked={enabled} onChange={(e: ChangeEvent<HTMLInputElement>) => setEnabled(e.target.checked)} data-testid="launch-enabled" />
        <Select label={t(`${T}.launch.plan`)} value={planId} error={err('plan')} data-testid="launch-plan"
          onChange={(e: ChangeEvent<HTMLSelectElement>) => setPlanId(e.target.value)}
          options={[{ value: '', label: t(`${T}.launch.noPlan`) }, ...plans.map((x) => ({ value: x.id, label: `${settings.language === 'en' ? x.nameEn : x.nameAr} — ${t('product.pricing.perMonth', { n: formatMoney(x.price, fmt) })}` }))]} />
        <TextField name="launch-price" dir="ltr" inputMode="decimal" label={t(`${T}.launch.price`)} value={price} onChange={(e: ChangeEvent<HTMLInputElement>) => setPrice(e.target.value)} error={err('price')} />
        <TextField name="launch-seats" dir="ltr" inputMode="numeric" label={t(`${T}.launch.seats`)} value={seats} onChange={(e: ChangeEvent<HTMLInputElement>) => setSeats(e.target.value)} error={err('seats')} />
        <Checkbox label={t(`${T}.launch.showSeats`)} checked={showSeats} onChange={(e: ChangeEvent<HTMLInputElement>) => setShowSeats(e.target.checked)} data-testid="launch-show-seats" />
        <TextField name="launch-grace" dir="ltr" inputMode="numeric" label={t(`${T}.launch.grace`)} hint={t(`${T}.launch.graceHint`)} value={grace} onChange={(e: ChangeEvent<HTMLInputElement>) => setGrace(e.target.value)} error={err('grace')} />
        <p className="ad-small ad-muted">{t(`${T}.launch.vars`, { vars: OFFER_VARS.map((v) => `{${v}}`).join(' ') })}</p>
        <TextField name="launch-text-ar" dir="rtl" lang="ar" label={t(`${T}.launch.textAr`)} value={txt.textAr} onChange={setT('textAr')} error={err('textAr')} maxLength={TEXT_MAX} />
        <TextField name="launch-text-en" dir="ltr" lang="en" label={t(`${T}.launch.textEn`)} value={txt.textEn} onChange={setT('textEn')} error={err('textEn')} maxLength={TEXT_MAX} />
        <TextField name="launch-wa-ar" dir="rtl" lang="ar" label={t(`${T}.launch.waAr`)} hint={t(`${T}.launch.waHint`)} value={txt.waAr} onChange={setT('waAr')} error={err('waAr')} maxLength={TEXT_MAX} />
        <TextField name="launch-wa-en" dir="ltr" lang="en" label={t(`${T}.launch.waEn`)} value={txt.waEn} onChange={setT('waEn')} error={err('waEn')} maxLength={TEXT_MAX} />
        {sample && <div className="ad-stack"><p className="ad-small ad-muted">{t(`${T}.launch.preview`)}</p><p className="ad-callout" data-testid="launch-preview">{sample}</p></div>}
        <div><Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="launch-save">{t(`${T}.save`)}</Button></div>
      </div>
    </Card>
  );
}

function GroupCard({ initial, plans, onSaved }: { initial: GroupSettings; plans: Plan[]; onSaved: () => Promise<void> }) {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [min, setMin] = useState(String(initial.min));
  const [percent, setPercent] = useState(String(initial.percent));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const nMin = Number(min);
  const pct = parsePrice(percent);
  const errs: Record<string, string> = {};
  if (!/^\d{1,2}$/.test(min.trim()) || nMin < 2 || nMin > 50) errs.min = 'min';
  if (pct === null || pct <= 0 || pct > 100) errs.percent = 'percent';
  const err = (k: string) => (tried && errs[k] ? t(`${T}.group.v.${errs[k]}`) : undefined);
  const save = async () => {
    setTried(true);
    if (Object.keys(errs).length || busy) return;
    setBusy(true);
    try { await saveGroup(client, { enabled, min: nMin, percent: pct ?? 0 }); toast.show(t(`${T}.group.saved`), 'success'); await onSaved(); }
    catch (e) { toast.show(t(`${T}.errors.${toPricingError(e)}`), 'error'); }
    setBusy(false);
  };
  return (
    <Card title={t(`${T}.group.title`)} headingLevel={2} data-testid="group-card"
      actions={<Button size="sm" variant="primary" icon="users" onClick={() => setOpen(true)}
        disabledReason={!initial.enabled ? t(`${T}.group.offReason`) : !plans.length ? t(`${T}.pickerEmpty`) : undefined} data-testid="group-open">{t(`${T}.group.activate`)}</Button>}>
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.group.desc`)}</p>
        <Checkbox label={t(`${T}.group.enabled`)} checked={enabled} onChange={(e: ChangeEvent<HTMLInputElement>) => setEnabled(e.target.checked)} data-testid="group-enabled" />
        <TextField name="group-min" dir="ltr" inputMode="numeric" label={t(`${T}.group.min`)} value={min} onChange={(e: ChangeEvent<HTMLInputElement>) => setMin(e.target.value)} error={err('min')} />
        <TextField name="group-percent" dir="ltr" inputMode="decimal" label={t(`${T}.group.percent`)} value={percent} onChange={(e: ChangeEvent<HTMLInputElement>) => setPercent(e.target.value)} error={err('percent')} />
        <div><Button variant="secondary" loading={busy} onClick={() => { void save(); }} data-testid="group-save">{t(`${T}.save`)}</Button></div>
        <p className="ad-small ad-muted">{t(`${T}.group.current`, { n: formatMoney(initial.percent, fmt), min: formatNumber(initial.min, fmt) })}</p>
      </div>
      {open && <GroupDialog plans={plans} min={initial.min} percent={initial.percent} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function GroupDialog({ plans, min, percent, onClose }: { plans: Plan[]; min: number; percent: number; onClose: () => void }) {
  const { t, fmt, settings } = useApp();
  const { studentName } = useAdminText();
  const { client } = useProductAuth();
  const { state, reset } = useAdmin();
  const toast = useToast();
  const [planId, setPlanId] = useState(plans.find((p) => p.visible)?.id ?? plans[0]?.id ?? '');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const plan = plans.find((p) => p.id === planId) ?? null;
  const subs = state.subscriptions.filter((x) => x.status !== 'deactivated')
    .filter((x) => !q.trim() || studentName(x.studentId).toLowerCase().includes(q.trim().toLowerCase()));
  const groupPrice = plan ? Math.round(plan.price * (100 - percent)) / 100 : null;
  const submit = async () => {
    if (!plan || chosen.size < min || busy) return;
    setBusy(true);
    try {
      const n = await groupActivate(client, [...chosen], plan.id, note);
      toast.show(t(`${T}.group.done`, { n: formatNumber(n, fmt) }), 'success');
      reset();
      onClose();
    } catch (e) {
      const m = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : '';
      toast.show(/group:/.test(m) ? t(`${T}.group.errors.${m.split(':')[1]}`) : t(`${T}.errors.${toPricingError(e)}`), 'error');
    }
    setBusy(false);
  };
  return (
    <Modal open onClose={onClose} title={t(`${T}.group.dialog`)}
      footer={<>
        <Button onClick={onClose}>{t(`${T}.cancel`)}</Button>
        <Button variant="primary" loading={busy} onClick={() => { void submit(); }} data-testid="group-confirm"
          disabledReason={chosen.size < min ? t(`${T}.group.needMin`, { min: formatNumber(min, fmt) }) : undefined}>{t(`${T}.group.confirm`, { n: formatNumber(chosen.size, fmt) })}</Button>
      </>}>
      <div className="ad-stack" data-testid="group-dialog">
        <Select label={t(`${T}.picker`)} value={planId} onChange={(e: ChangeEvent<HTMLSelectElement>) => setPlanId(e.target.value)} data-testid="group-plan"
          options={plans.map((p) => ({ value: p.id, label: `${settings.language === 'en' ? p.nameEn : p.nameAr} — ${t('product.pricing.perMonth', { n: formatMoney(p.price, fmt) })}` }))} />
        {groupPrice != null && <p className="ad-small" data-testid="group-price">{t(`${T}.group.priceNote`, { n: formatMoney(groupPrice, fmt), pct: formatMoney(percent, fmt) })}</p>}
        <TextField name="group-search" label={t(`${T}.group.search`)} value={q} onChange={(e: ChangeEvent<HTMLInputElement>) => setQ(e.target.value)} />
        <ul className="ad-list" data-testid="group-students">
          {subs.map((x) => (
            <li key={x.id}>
              <Checkbox label={`${studentName(x.studentId)}`} checked={chosen.has(x.id)} data-sub={x.id}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setChosen((s0) => { const n = new Set(s0); if (e.target.checked) n.add(x.id); else n.delete(x.id); return n; })} />
            </li>
          ))}
        </ul>
        <TextField name="group-note" label={t('admin.sub.noteOptional')} value={note} onChange={(e: ChangeEvent<HTMLInputElement>) => setNote(e.target.value)} maxLength={1000} />
        <p className="ad-small ad-muted">{t(`${T}.group.lowest`)}</p>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Pricing C: the monthly income report

function IncomeCard() {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const [month, setMonth] = useState(ymNow());
  const [rep, setRep] = useState<IncomeReport | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    let alive = true;
    setRep(null);
    incomeReport(client, month).then((r) => { if (alive) { setRep(r); setFailed(false); } }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [client, month]);
  const kinds = ['none', 'coupon', 'launch', 'group', 'invite'] as const;
  return (
    <Card title={t(`${T}.income.title`)} headingLevel={2} data-testid="income-card">
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.income.desc`)}</p>
        <TextField name="income-month" type="month" dir="ltr" label={t(`${T}.income.month`)} value={month} onChange={(e: ChangeEvent<HTMLInputElement>) => setMonth(e.target.value)} />
        {failed && <p className="ad-callout" role="alert">{t(`${T}.loadError`)}</p>}
        {!rep && !failed && <p className="ad-small ad-muted" role="status">{t(`${T}.loading`)}</p>}
        {rep && (
          <>
            <dl className="ad-dl" data-testid="income-numbers">
              <dt>{t(`${T}.income.total`)}</dt><dd data-testid="income-total">{t('product.pricing.price', { n: formatMoney(rep.total, fmt) })}</dd>
              <dt>{t(`${T}.income.count`)}</dt><dd>{formatNumber(rep.count, fmt)}</dd>
              <dt>{t(`${T}.income.students`)}</dt><dd>{formatNumber(rep.students, fmt)}</dd>
              <dt>{t(`${T}.income.trials`)}</dt><dd>{formatNumber(rep.trials, fmt)}</dd>
              <dt>{t(`${T}.income.holders`)}</dt><dd>{formatNumber(rep.launchHolders, fmt)}</dd>
              {kinds.map((k) => <Fragment key={k}><dt>{t(`${T}.income.kind.${k}`)}</dt><dd>{formatNumber(rep.discounts[k] ?? 0, fmt)}</dd></Fragment>)}
            </dl>
            {rep.plans.length > 0 && (
              <Table caption={t(`${T}.income.byPlan`)} rowKey={(r) => r.nameEn} rows={rep.plans}
                columns={[
                  { key: 'n', header: t(`${T}.name`), render: (r) => (settings.language === 'en' ? r.nameEn : r.nameAr) },
                  { key: 'c', header: t(`${T}.income.count`), render: (r) => formatNumber(r.count, fmt) },
                  { key: 't', header: t(`${T}.income.total`), render: (r) => t('product.pricing.price', { n: formatMoney(r.total, fmt) }) },
                ]} />
            )}
            {rep.coupons.length > 0 && (
              <Table caption={t(`${T}.income.byCoupon`)} rowKey={(r) => r.code} rows={rep.coupons}
                columns={[
                  { key: 'code', header: t(`${T}.coupon.code`), render: (r) => <bdi dir="ltr">{r.code}</bdi> },
                  { key: 'c', header: t(`${T}.income.count`), render: (r) => formatNumber(r.count, fmt) },
                  { key: 't', header: t(`${T}.income.total`), render: (r) => t('product.pricing.price', { n: formatMoney(r.total, fmt) }) },
                ]} />
            )}
            {!rep.count && <EmptyState icon="chart" title={t(`${T}.income.empty`)} />}
          </>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Invite codes (Q-121…Q-125)

function InviteAdminCard() {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [data, setData] = useState<InviteAdmin | null>(null);
  const [failed, setFailed] = useState(false);
  const [v, setV] = useState({ enabled: true, days: '7', discount: '10', cap: '2', paid: '2' });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const d = await loadInviteAdmin(client);
      setData(d); setFailed(false);
      setV({ enabled: d.enabled, days: String(d.rewardDays), discount: String(d.discount), cap: String(d.monthlyCap), paid: String(d.paidNeeded) });
    } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const n = (x: string) => (/^\d{1,3}$/.test(x.trim()) ? Number(x) : NaN);
  const pct = parsePrice(v.discount);
  const errs: Record<string, string> = {};
  if (!(n(v.days) >= 1 && n(v.days) <= 60)) errs.days = 'days';
  if (pct === null || pct > 100) errs.discount = 'discount';
  if (!(n(v.cap) >= 0 && n(v.cap) <= 50)) errs.cap = 'cap';
  if (!(n(v.paid) >= 1 && n(v.paid) <= 12)) errs.paid = 'paid';
  const err = (k: string) => (tried && errs[k] ? t(`${T}.invite.v.${errs[k]}`) : undefined);
  const set = (k: 'days' | 'discount' | 'cap' | 'paid') => (e: ChangeEvent<HTMLInputElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    setTried(true);
    if (Object.keys(errs).length || busy) return;
    setBusy(true);
    try { await saveInvite(client, { enabled: v.enabled, rewardDays: n(v.days), discount: pct ?? 0, monthlyCap: n(v.cap), paidNeeded: n(v.paid) }); toast.show(t(`${T}.invite.saved`), 'success'); await load(); }
    catch (e) { toast.show(t(`${T}.errors.${toPricingError(e)}`), 'error'); }
    setBusy(false);
  };
  return (
    <Card title={t(`${T}.invite.title`)} headingLevel={2} data-testid="invite-admin">
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.invite.desc`)}</p>
        {failed && <p className="ad-callout" role="alert">{t(`${T}.loadError`)}</p>}
        {data && (
          <>
            <Checkbox label={t(`${T}.invite.enabled`)} checked={v.enabled} onChange={(e: ChangeEvent<HTMLInputElement>) => setV((x) => ({ ...x, enabled: e.target.checked }))} data-testid="invite-enabled" />
            <TextField name="invite-days" dir="ltr" inputMode="numeric" label={t(`${T}.invite.days`)} value={v.days} onChange={set('days')} error={err('days')} />
            <TextField name="invite-discount" dir="ltr" inputMode="decimal" label={t(`${T}.invite.discount`)} hint={t(`${T}.invite.discountHint`)} value={v.discount} onChange={set('discount')} error={err('discount')} />
            <TextField name="invite-cap" dir="ltr" inputMode="numeric" label={t(`${T}.invite.cap`)} value={v.cap} onChange={set('cap')} error={err('cap')} />
            <TextField name="invite-paid" dir="ltr" inputMode="numeric" label={t(`${T}.invite.paid`)} value={v.paid} onChange={set('paid')} error={err('paid')} />
            <div><Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="invite-save">{t(`${T}.save`)}</Button></div>
            {!data.referrals.length && <EmptyState icon="users" title={t(`${T}.invite.empty`)} />}
            {data.referrals.length > 0 && (
              <Table caption={t(`${T}.invite.list`)} rowKey={(r) => `${r.invitee}|${r.at}`} rows={data.referrals}
                columns={[
                  { key: 'by', header: t(`${T}.invite.inviter`), render: (r) => <bdi>{r.inviter}</bdi> },
                  { key: 'who', header: t(`${T}.invite.invitee`), render: (r) => <bdi>{r.invitee}</bdi> },
                  { key: 'at', header: t(`${T}.invite.at`), render: (r) => formatDate(new Date(r.at), fmt) },
                  { key: 'paid', header: t(`${T}.invite.paidCol`), render: (r) => formatNumber(r.paid, fmt) },
                  { key: 'st', header: t(`${T}.invite.status`), render: (r) => (
                    <Badge tone={r.status === 'rewarded' ? 'success' : r.status === 'capped' ? 'gold' : 'neutral'}>
                      {t(`${T}.invite.st.${r.status === 'rewarded' && r.applied ? 'applied' : r.status}`)}
                    </Badge>) },
                ]} />
            )}
          </>
        )}
      </div>
    </Card>
  );
}
