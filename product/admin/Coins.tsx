import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, TextField, useToast } from '../../src/components/ui';
import { formatNumber } from '../../src/lib/format';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import { formatMoney } from '../pricing/money';
import {
  deleteCoinPack, grantCoins, loadAiCosts, loadAiSpend, loadCoinSettings, loadStudentCoins, saveCoinPack, saveCoinSettings, saveCoinValue,
  type AiCosts, type CoinPack, type CoinSettings, type SpendRow, type StudentCoins, COIN_KINDS,
} from '../pricing/api';

/**
 * 14A (plan: phase 14; P-1, P-2, P-8) — the owner's side of the coins:
 *   CoinsAdminCard (Pricing, pricing.manage): the coins of each operation kind, each plan's monthly
 *     coins, and the packs a student can buy with a receipt (add, edit, switch off, delete).
 *   AiCostsCard (Settings, under the assistant, settings.manage): this month per tier (free, each plan,
 *     the owner's tests) and per model — students, calls, real cost, cost per student, coins spent.
 *     Numbers only: no question or answer is ever shown (D-05).
 *   StudentCoinsBox (a student's page, users.view; grant: subscriptions.manage): her coins as numbers,
 *     and «give coins» with a reason (audited).
 * Texts: product.admin.coins.*
 */
const K = 'product.admin.coins';
const KINDS = COIN_KINDS;
const usd = (micros: number) => `$${(micros / 1e6).toFixed(micros < 100000 ? 4 : 2)}`;
const intIn = (v: string, lo: number, hi: number): number | null => (/^\d{1,6}$/.test(v.trim()) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);

export function CoinsAdminCard() {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const { reset } = useAdmin();
  const toast = useToast();
  const en = settings.language === 'en';
  const [s, setS] = useState<CoinSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [plans, setPlans] = useState<Record<string, string>>({});
  const [small, setSmall] = useState<{ free: string; paid: string }>({ free: '', paid: '' });
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string | null; nameAr: string; nameEn: string; coins: string; price: string; enabled: boolean; sort: string } | null>(null);
  const read = useCallback(async () => {
    try {
      const x = await loadCoinSettings(client);
      setS(x); setFailed(false);
      setPrices(Object.fromEntries(KINDS.map((k) => [k, String(x.prices[k])])));
      setPlans(Object.fromEntries(x.plans.map((p) => [p.id, String(p.coins)])));
      setSmall({ free: String(x.smallFree), paid: String(x.smallPaid) });
      setValue(String(x.coinMicros / 1e6));
    } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void read(); }, [read]);
  const save = async () => {
    const pr: Record<string, number> = {};
    for (const k of KINDS) { const v = intIn(prices[k] ?? '', 0, 10000); if (v === null) { setBad(`price-${k}`); return; } pr[k] = v; }
    const pl: Record<string, number> = {};
    for (const p of s?.plans ?? []) { const v = intIn(plans[p.id] ?? '', 0, 100000); if (v === null) { setBad(`plan-${p.id}`); return; } pl[p.id] = v; }
    const sf = intIn(small.free, 0, 200); if (sf === null) { setBad('small-free'); return; }
    const sp = intIn(small.paid, 0, 1000); if (sp === null) { setBad('small-paid'); return; }
    const dollars = Number(value.trim().replace(',', '.'));
    const micros = Math.round(dollars * 1e6);
    if (!Number.isFinite(dollars) || micros < 100 || micros > 1000000) { setBad('coin-value'); return; }
    setBad(null); setBusy(true);
    try {
      await saveCoinSettings(client, pr as CoinSettings['prices'], pl, { free: sf, paid: sp });
      if (s && micros !== s.coinMicros) await saveCoinValue(client, micros);
      toast.show(t(`${K}.saved`), 'success'); await read(); reset();
    } catch { toast.show(t(`${K}.failed`), 'error'); }
    setBusy(false);
  };
  const savePack = async () => {
    if (!edit) return;
    const coins = intIn(edit.coins, 1, 100000); const price = Number(edit.price.trim().replace(',', '.')); const sort = intIn(edit.sort || '0', 0, 999);
    if (!edit.nameAr.trim()) { setBad('pack-name'); return; }
    if (coins === null) { setBad('pack-coins'); return; }
    if (!Number.isFinite(price) || price < 0 || price > 10000) { setBad('pack-price'); return; }
    setBad(null); setBusy(true);
    try {
      await saveCoinPack(client, edit.id, { nameAr: edit.nameAr, nameEn: edit.nameEn, coins, price, enabled: edit.enabled, sort: sort ?? 0 });
      toast.show(t(`${K}.packSaved`), 'success'); setEdit(null); await read(); reset();
    } catch { toast.show(t(`${K}.failed`), 'error'); }
    setBusy(false);
  };
  const removePack = async (k: CoinPack) => {
    try { await deleteCoinPack(client, k.id); toast.show(t(`${K}.packDeleted`), 'success'); await read(); reset(); } catch { toast.show(t(`${K}.failed`), 'error'); }
  };
  return (
    <Card title={t(`${K}.title`)} headingLevel={2} data-testid="coins-admin">
      {failed ? <p className="ad-small ad-muted" role="alert">{t(`${K}.loadError`)}</p> : !s ? <p className="ad-small ad-muted">{t(`${K}.loading`)}</p> : (
        <div className="ad-stack">
          <p className="ad-small">{t(`${K}.desc`)}</p>
          {/* 14A-4 (P-13): what one coin is worth in dollars of our cost; every operation costs its real cost */}
          <h3 className="ad-ai-subtitle">{t(`${K}.valueTitle`)}</h3>
          <div className="ad-coins-grid">
            <TextField name="coin-value" inputMode="decimal" dir="ltr" label={t(`${K}.value`)} value={value} error={bad === 'coin-value' ? t(`${K}.valueRange`) : undefined}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setValue(e.currentTarget.value)} data-testid="coins-value" />
          </div>
          <p className="ad-small ad-muted">{t(`${K}.valueNote`, { n: formatNumber(Math.round(1 / Math.max(Number(value.replace(',', '.')) || 0.01, 0.0001)), fmt) })}</p>
          <h3 className="ad-ai-subtitle">{t(`${K}.pricesTitle`)}</h3>
          <div className="ad-coins-grid">
            {KINDS.map((k) => (
              <TextField key={k} name={`coin-price-${k}`} inputMode="numeric" dir="ltr" label={t(`${K}.kind.${k}`)} value={prices[k] ?? ''} error={bad === `price-${k}` ? t(`${K}.range`, { lo: 0, hi: 10000 }) : undefined}
                onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setPrices((x) => ({ ...x, [k]: v })); }} />
            ))}
          </div>
          <p className="ad-small ad-muted">{t(`${K}.lightNote`)}</p>
          {/* 14A-2 (P-11): small questions a day — free / paid; past the limit a paid student pays the "small" price */}
          <h3 className="ad-ai-subtitle">{t(`${K}.smallTitle`)}</h3>
          <div className="ad-coins-grid">
            <TextField name="coin-small-free" inputMode="numeric" dir="ltr" label={t(`${K}.smallFree`)} value={small.free} error={bad === 'small-free' ? t(`${K}.range`, { lo: 0, hi: 200 }) : undefined}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setSmall((x) => ({ ...x, free: v })); }} data-testid="coins-small-free" />
            <TextField name="coin-small-paid" inputMode="numeric" dir="ltr" label={t(`${K}.smallPaid`)} value={small.paid} error={bad === 'small-paid' ? t(`${K}.range`, { lo: 0, hi: 1000 }) : undefined}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setSmall((x) => ({ ...x, paid: v })); }} data-testid="coins-small-paid" />
          </div>
          <p className="ad-small ad-muted">{t(`${K}.smallNote`)}</p>
          <h3 className="ad-ai-subtitle">{t(`${K}.plansTitle`)}</h3>
          <div className="ad-coins-grid">
            {s.plans.map((p) => (
              <TextField key={p.id} name={`coin-plan-${p.id}`} inputMode="numeric" dir="ltr" label={`${en ? p.nameEn : p.nameAr}${p.includesAi ? '' : ` (${t(`${K}.noAi`)})`}`}
                value={plans[p.id] ?? ''} error={bad === `plan-${p.id}` ? t(`${K}.range`, { lo: 0, hi: 100000 }) : undefined}
                onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setPlans((x) => ({ ...x, [p.id]: v })); }} />
            ))}
          </div>
          <p className="ad-small ad-muted">{t(`${K}.plansNote`)}</p>
          <div className="ad-actions"><Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="coins-save">{t(`${K}.save`)}</Button></div>
          <h3 className="ad-ai-subtitle">{t(`${K}.packsTitle`)}</h3>
          {s.packs.length === 0 ? <p className="ad-small ad-muted">{t(`${K}.noPacks`)}</p> : (
            <ul className="ad-coins-packs">
              {s.packs.map((k) => (
                <li key={k.id} data-pack={k.id}>
                  <span><bdi>{en ? k.nameEn : k.nameAr}</bdi> · {t(`${K}.packCoins`, { n: formatNumber(k.coins, fmt) })} · <strong>{t('product.pricing.price', { n: formatMoney(k.price, fmt) })}</strong> {!k.enabled && <Badge tone="neutral">{t(`${K}.off`)}</Badge>}</span>
                  <span className="ad-actions">
                    <Button size="sm" onClick={() => setEdit({ id: k.id, nameAr: k.nameAr, nameEn: k.nameEn, coins: String(k.coins), price: String(k.price), enabled: k.enabled, sort: String(k.sort) })}>{t(`${K}.edit`)}</Button>
                    <Button size="sm" variant="ghost" onClick={() => { void removePack(k); }}>{t(`${K}.delete`)}</Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="ad-actions"><Button icon="plus" onClick={() => setEdit({ id: null, nameAr: '', nameEn: '', coins: '50', price: '5', enabled: true, sort: '0' })} data-testid="coins-pack-add">{t(`${K}.addPack`)}</Button></div>
        </div>
      )}
      <Modal open={Boolean(edit)} onClose={() => setEdit(null)} title={t(edit?.id ? `${K}.editPack` : `${K}.addPack`)}
        footer={<><Button onClick={() => setEdit(null)}>{t(`${K}.cancel`)}</Button><Button variant="primary" loading={busy} onClick={() => { void savePack(); }} data-testid="coins-pack-save">{t(`${K}.save`)}</Button></>}>
        {edit && <div className="ad-stack">
          <TextField name="pack-name-ar" label={t(`${K}.nameAr`)} maxLength={60} value={edit.nameAr} error={bad === 'pack-name' ? t(`${K}.required`) : undefined} onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setEdit((x) => x && { ...x, nameAr: v }); }} />
          <TextField name="pack-name-en" dir="ltr" label={t(`${K}.nameEn`)} maxLength={60} value={edit.nameEn} onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setEdit((x) => x && { ...x, nameEn: v }); }} />
          <TextField name="pack-coins" inputMode="numeric" dir="ltr" label={t(`${K}.coins`)} value={edit.coins} error={bad === 'pack-coins' ? t(`${K}.range`, { lo: 1, hi: 100000 }) : undefined} onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setEdit((x) => x && { ...x, coins: v }); }} />
          <TextField name="pack-price" inputMode="decimal" dir="ltr" label={t(`${K}.price`)} value={edit.price} error={bad === 'pack-price' ? t(`${K}.range`, { lo: 0, hi: 10000 }) : undefined} onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setEdit((x) => x && { ...x, price: v }); }} />
          <Checkbox name="pack-enabled" label={t(`${K}.enabled`)} checked={edit.enabled} onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.checked; setEdit((x) => x && { ...x, enabled: v }); }} />
        </div>}
      </Modal>
    </Card>
  );
}

export function AiCostsCard() {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const [c, setC] = useState<AiCosts | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { loadAiCosts(client).then(setC).catch(() => setFailed(true)); }, [client]);
  const en = settings.language === 'en';
  const tierName = (r: AiCosts['tiers'][number]) => (r.tier === 'free' || r.tier === 'test' || r.tier === 'other' ? t(`${K}.tier.${r.tier}`) : (en ? r.nameEn : r.nameAr) ?? r.tier);
  return (
    <Card title={t(`${K}.costTitle`)} headingLevel={2} data-testid="ai-costs">
      {failed ? <p className="ad-small ad-muted" role="alert">{t(`${K}.loadError`)}</p> : !c ? <p className="ad-small ad-muted">{t(`${K}.loading`)}</p> : (
        <div className="ad-stack">
          <p className="ad-small">{t(`${K}.costDesc`)}</p>
          {c.tiers.length === 0 ? <p className="ad-small ad-muted">{t(`${K}.costNone`)}</p> : (
            <div className="ad-table-wrap"><table className="ad-cost-table">
              <thead><tr><th>{t(`${K}.col.tier`)}</th><th>{t(`${K}.col.students`)}</th><th>{t(`${K}.col.calls`)}</th><th>{t(`${K}.col.cost`)}</th><th>{t(`${K}.col.perStudent`)}</th><th>{t(`${K}.col.coins`)}</th></tr></thead>
              <tbody>{c.tiers.map((r) => (
                <tr key={r.tier} data-tier={r.tier}><td>{tierName(r)}</td><td>{formatNumber(r.students, fmt)}</td><td>{formatNumber(r.calls, fmt)}</td><td dir="ltr">{usd(r.micros)}</td><td dir="ltr">{usd(r.perStudent)}</td><td>{formatNumber(r.coins, fmt)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
          {c.models.length > 0 && <p className="ad-small ad-muted" dir="auto">{c.models.map((m) => `${m.model}: ${formatNumber(m.calls, fmt)} · ${usd(m.micros)}`).join(' — ')}</p>}
          <p className="ad-small ad-muted">{t(`${K}.costNote`)}</p>
        </div>
      )}
    </Card>
  );
}

export function StudentCoinsBox({ studentId }: { studentId: string }) {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const { can, reset } = useAdmin();
  const toast = useToast();
  const [c, setC] = useState<StudentCoins | null>(null);
  const [open, setOpen] = useState(false);
  const [coins, setCoins] = useState('20');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const read = useCallback(() => { void loadStudentCoins(client, studentId).then(setC); }, [client, studentId]);
  useEffect(() => { read(); }, [read]);
  if (!c) return null;
  const n = (v: number) => formatNumber(v, fmt);
  const give = async () => {
    const v = intIn(coins, 1, 100000);
    if (v === null) { setBad('coins'); return; }
    if (!reason.trim()) { setBad('reason'); return; }
    setBad(null); setBusy(true);
    try { await grantCoins(client, studentId, v, reason); toast.show(t(`${K}.granted`), 'success'); setOpen(false); setReason(''); read(); reset(); }
    catch { toast.show(t(`${K}.failed`), 'error'); }
    setBusy(false);
  };
  return (
    <div className="ad-stack" data-testid="student-coins">
      <p className="ad-small">{t(`${K}.student`, { month: n(c.monthLeft), allowance: n(c.allowance), extra: n(c.extra), spent: n(c.monthSpent) })}</p>
      {can('subscriptions.manage') && <div className="ad-actions"><Button size="sm" onClick={() => setOpen(true)} data-testid="coins-grant">{t(`${K}.grant`)}</Button></div>}
      <Modal open={open} onClose={() => setOpen(false)} title={t(`${K}.grant`)}
        footer={<><Button onClick={() => setOpen(false)}>{t(`${K}.cancel`)}</Button><Button variant="primary" loading={busy} onClick={() => { void give(); }} data-testid="coins-grant-save">{t(`${K}.grant`)}</Button></>}>
        <div className="ad-stack">
          <TextField name="grant-coins" inputMode="numeric" dir="ltr" label={t(`${K}.coins`)} value={coins} error={bad === 'coins' ? t(`${K}.range`, { lo: 1, hi: 100000 }) : undefined} onChange={(e: ChangeEvent<HTMLInputElement>) => setCoins(e.currentTarget.value)} />
          <TextField name="grant-reason" label={t(`${K}.reason`)} maxLength={300} value={reason} error={bad === 'reason' ? t(`${K}.required`) : undefined} onChange={(e: ChangeEvent<HTMLInputElement>) => setReason(e.currentTarget.value)} />
        </div>
      </Modal>
    </div>
  );
}

/** 14A-4 (item 11): per student, this month or an earlier one: coins, real cost, paid — numbers only (D-05). */
export function AiSpendCard() {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const [month, setMonth] = useState(0);
  const [rows, setRows] = useState<SpendRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setRows(null); setFailed(false);
    loadAiSpend(client, month).then((r) => { if (live) setRows(r); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, month]);
  const total = (rows ?? []).reduce((a, r) => ({ coins: a.coins + r.coins, cost: a.cost + r.costMicros }), { coins: 0, cost: 0 });
  return (
    <Card title={t(`${K}.spendTitle`)} headingLevel={2} data-testid="ai-spend">
      <div className="ad-stack">
        <p className="ad-small">{t(`${K}.spendDesc`)}</p>
        <div className="ad-actions" role="group" aria-label={t(`${K}.spendTitle`)}>
          {[0, 1, 2].map((m) => (
            <Button key={m} size="sm" variant={m === month ? 'primary' : 'ghost'} aria-pressed={m === month} onClick={() => setMonth(m)} data-testid={`ai-spend-month-${m}`}>{t(`${K}.spendMonth.${m}`)}</Button>
          ))}
        </div>
        {failed ? <p className="ad-small ad-muted" role="alert">{t(`${K}.loadError`)}</p> : !rows ? <p className="ad-small ad-muted">{t(`${K}.loading`)}</p>
          : !rows.length ? <p className="ad-small ad-muted">{t(`${K}.spendNone`)}</p> : (
            <>
              <p className="ad-small" data-testid="ai-spend-total">{t(`${K}.spendTotal`, { n: formatNumber(rows.length, fmt), coins: formatNumber(total.coins, fmt) })} <bdi dir="ltr">{usd(total.cost)}</bdi></p>
              <div className="ad-table-wrap"><table className="ad-cost-table">
                <thead><tr><th>{t(`${K}.spendCol.student`)}</th><th>{t(`${K}.spendCol.calls`)}</th><th>{t(`${K}.spendCol.coins`)}</th><th>{t(`${K}.spendCol.cost`)}</th><th>{t(`${K}.spendCol.paid`)}</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={r.studentId} data-student={r.studentId} data-testid="ai-spend-row">
                    <td><bdi>{r.name}</bdi><br /><span className="ad-small ad-muted" dir="ltr">{r.email}</span></td>
                    <td>{formatNumber(r.calls, fmt)}</td>
                    <td>{formatNumber(r.coins, fmt)}</td>
                    <td dir="ltr">{usd(r.costMicros)}</td>
                    <td>{r.paid > 0 ? t('product.pricing.price', { n: formatMoney(r.paid, fmt) }) : '—'}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </>
          )}
        <p className="ad-small ad-muted">{t(`${K}.spendNote`)}</p>
      </div>
    </Card>
  );
}
