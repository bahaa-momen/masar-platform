import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Modal, useToast } from '../../../src/components/ui';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { useProductAuth } from '../../auth/ProductAuth';
import { formatMoney } from '../../pricing/money';
import { loadAddressAs, loadMyCoinHistory, loadMyCoins, loadMyPayRequests, loadPayMethods, saveAddressAs, type AddressAs, type CoinMove, type CoinPack, type MyCoins, type PayMethod, type PayRequest } from '../../pricing/api';
import { PayDialog, PayStatus } from '../PayParts';

/**
 * 14A (plan claude, phase 14; P-2) — her coins on the assistant page: what is left of the plan's
 * monthly coins, the extra coins she bought or was given, when the month starts again, what each heavy
 * operation costs, and «buy coins» (a pack, paid with a receipt as a plan is — 13K). Light questions
 * (Haiku) cost no coins. On the free plan the coins are not used (13L: a number of uses). Texts:
 * product.pricing.coins.*
 */
const K = 'product.pricing.coins';

export function useMyCoins(): { coins: MyCoins | null; reload: () => void } {
  const { client } = useProductAuth();
  const [coins, setCoins] = useState<MyCoins | null>(null);
  const reload = useCallback(() => { void loadMyCoins(client).then(setCoins).catch(() => setCoins(null)); }, [client]);
  useEffect(() => { reload(); }, [reload]);
  return { coins, reload };
}

export function CoinsCard({ coins, onChanged }: { coins: MyCoins | null; onChanged: () => void }) {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const [open, setOpen] = useState(false);
  const [methods, setMethods] = useState<PayMethod[]>([]);
  const [pack, setPack] = useState<CoinPack | null>(null);
  const [req, setReq] = useState<PayRequest | null>(null);
  const n = (v: number) => formatNumber(v, fmt);
  const readReq = useCallback(() => { void loadMyPayRequests(client).then((l) => setReq(l.find((r) => r.packId) ?? null)).catch(() => setReq(null)); }, [client]);
  useEffect(() => { readReq(); }, [readReq]);
  if (!coins || coins.free) return null;
  const en = settings.language === 'en';
  const buy = async () => {
    setOpen(true);
    try { setMethods(await loadPayMethods(client)); } catch { setMethods([]); }
  };
  return (
    <Card title={t(`${K}.title`)} headingLevel={2} data-testid="ai-coins" data-total={coins.total}>
      <div className="as-coins">
        <p className="as-coins__total"><span className="as-coins__num" data-testid="coins-total">{n(coins.total)}</span> {t(`${K}.unit`)}</p>
        <p className="st-small st-muted">{t(`${K}.split`, { month: n(coins.monthLeft), allowance: n(coins.allowance), extra: n(coins.extra) })}
          {coins.resetsAt && ` · ${t(`${K}.resets`, { date: formatDate(new Date(coins.resetsAt), fmt) })}`}</p>
        <ul className="as-coins__prices" aria-label={t(`${K}.pricesLabel`)}>
          {(['chat', 'generate', 'photo', 'exam', 'summary'] as const).map((k) => <li key={k}>{t(`${K}.price.${k}`, { n: n(coins.prices[k]) })}</li>)}
          <li>{t(`${K}.price.light`)}</li>
        </ul>
        <CoinHistory total={coins.total} />
        <PayStatus req={req} onChanged={() => { readReq(); onChanged(); }} />
        {coins.packs.length > 0 && <div className="as-actions"><Button variant="primary" onClick={() => { void buy(); }} data-testid="coins-buy">{t(`${K}.buy`)}</Button></div>}
      </div>
      <Modal open={open && !pack} onClose={() => setOpen(false)} title={t(`${K}.packsTitle`)}>
        <ul className="as-packs">
          {coins.packs.map((k) => (
            <li key={k.id}>
              <button type="button" className="as-pack" onClick={() => setPack(k)} data-testid="coins-pack" data-pack={k.id}>
                <span className="as-pack__name"><bdi>{en ? k.nameEn : k.nameAr}</bdi></span>
                <Badge tone="gold">{t(`${K}.packLine`, { n: n(k.coins) })}</Badge>
                <strong>{t('product.pricing.price', { n: formatMoney(k.price, fmt) })}</strong>
              </button>
            </li>
          ))}
        </ul>
        {!methods.length && <p className="st-small st-muted">{t(`${K}.noMethods`)}</p>}
      </Modal>
      {pack && <PayDialog plan={null} pack={pack} amount={pack.price} code={null} methods={methods} open={Boolean(pack)}
        onClose={() => { setPack(null); setOpen(false); }} onSent={() => { setPack(null); setOpen(false); readReq(); onChanged(); }} />}
    </Card>
  );
}

/** 14A-3: every coin move with its operation's name (opened on demand; read again when the total changes). */
function CoinHistory({ total }: { total: number }) {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<CoinMove[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void loadMyCoinHistory(client, 30).then((r) => { if (live) setRows(r); }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [open, client, total]);
  const label = (m: CoinMove) => m.reason === 'spend'
    ? t(`${K}.op.${m.kind && ['chat', 'generate', 'photo', 'exam', 'summary', 'small'].includes(m.kind) ? m.kind : 'other'}`)
    : t(`${K}.reason.${['refund', 'pack', 'grant'].includes(m.reason) ? m.reason : 'grant'}`);
  return (
    <details className="as-coins__history" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} data-testid="coins-history">
      <summary>{t(`${K}.historyTitle`)}</summary>
      {rows === null ? <p className="st-small st-muted">{t(`${K}.historyLoading`)}</p>
        : !rows.length ? <p className="st-small st-muted">{t(`${K}.historyEmpty`)}</p>
        : (
          <ul className="as-coins__moves">
            {rows.map((m, i) => (
              <li key={i} data-testid="coins-move" data-kind={m.kind ?? ''} data-reason={m.reason}>
                <span>{label(m)}</span>
                <span className="st-small st-muted">{formatDate(new Date(m.at), fmt, 'short')} · {t(`${K}.pool.${m.pool === 'extra' ? 'extra' : 'month'}`)}</span>
                <strong dir="ltr" className={m.delta < 0 ? 'as-coins__out' : 'as-coins__in'}>{m.delta > 0 ? '+' : ''}{formatNumber(m.delta, fmt)}</strong>
              </li>
            ))}
          </ul>
        )}
    </details>
  );
}

/** 14A-3 (P-12): the student chooses how the assistant addresses them (male / female; none = masculine). */
export function AddressCard() {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [v, setV] = useState<AddressAs | undefined>(undefined);
  useEffect(() => { void loadAddressAs(client).then(setV).catch(() => setV(null)); }, [client]);
  const A = 'product.student.assistant.address';
  const choose = async (x: 'm' | 'f') => {
    const was = v ?? null;
    setV(x);
    try { await saveAddressAs(client, x); toast.show(t(`${A}.saved`), 'success'); } catch { setV(was); toast.show(t(`${A}.failed`), 'error'); }
  };
  return (
    <Card title={t(`${A}.title`)} headingLevel={2} data-testid="ai-address" data-as={v ?? ''}>
      <div className="as-chips" role="radiogroup" aria-label={t(`${A}.title`)}>
        {(['m', 'f'] as const).map((x) => (
          <button key={x} type="button" role="radio" aria-checked={v === x} className="as-chip" data-on={v === x} disabled={v === undefined} onClick={() => { void choose(x); }} data-testid={`ai-address-${x}`}>{t(`${A}.${x}`)}</button>
        ))}
      </div>
      <p className="st-small st-muted">{t(`${A}.hint`)}</p>
    </Card>
  );
}
