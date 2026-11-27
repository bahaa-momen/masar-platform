import { useContext, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, TextField } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { Icon } from '../../src/components/icons/Icon';
import { formatDate } from '../../src/lib/format';
import { whatsappUrl } from '../../src/lib/whatsapp';
import { LiveContactContext } from '../../src/features/public/ContactChannels';
import { useProductAuth } from '../auth/ProductAuth';
import { useAuth } from '../../src/services/auth';
import { formatMoney } from '../pricing/money';
import { LaunchOfferCard } from '../pricing/LaunchOfferCard';
import { checkCoupon, cleanCode, loadMyPlans, planMessage, type CouponCheck, type MyPlans, type Plan } from '../pricing/api';

/**
 * Pricing A — "My subscription": the plans the owner shows (the assistant plan only while the assistant
 * is on, Q-118 a), the student's own plan and what she agreed to, and "Subscribe on WhatsApp" with a
 * ready message naming the plan and its price. The payment stays manual (the owner's decision).
 * The number is the one the owner set in "Contact" (10B), her own supervisor first — never invented.
 */
const T = 'product.pricing.student';

export function PlansCard() {
  const { t, fmt, settings, brandName } = useApp();
  const { client } = useProductAuth();
  const { session } = useAuth();
  const live = useContext(LiveContactContext);
  const [data, setData] = useState<MyPlans | null>(null);
  const [failed, setFailed] = useState(false);
  // Pricing B: a coupon code she checks (the database computes the price after it)
  const [code, setCode] = useState('');
  const [check, setCheck] = useState<CouponCheck | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    let alive = true;
    loadMyPlans(client).then((d) => { if (alive) setData(d); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [client]);

  const en = settings.language === 'en';
  const name = (p: { nameAr: string; nameEn: string }) => (en ? p.nameEn : p.nameAr);
  const channels = live?.channels ?? [];
  const channel = channels.find((c) => c.mine) ?? channels.find((c) => c.available) ?? channels[0] ?? null;
  const opening = live?.message.trim() || t('public.subscribe.waMessage', { name: brandName });
  // her price: a checked code, or her own price from the database (the launch price) — the lower one
  const after = (p: Plan): number | null => {
    const coupon = check?.ok && check.prices[p.id] != null ? check.prices[p.id] : null;
    const mine = p.myPrice != null && p.myPrice < p.price ? p.myPrice : null;
    const best = [coupon, mine].filter((x): x is number => x != null);
    return best.length ? Math.min(...best) : null;
  };
  const usesCode = (p: Plan): boolean => Boolean(check?.ok && check.prices[p.id] != null && check.prices[p.id] === after(p) && !(p.myPrice != null && p.myPrice <= check.prices[p.id]));
  // 13H: a student who already has a plan renews it (not "subscribe"), and the other plans are a switch.
  const kindOf = (p: Plan): 'subscribe' | 'renew' | 'switch' => {
    if (!data?.current || data.trial) return 'subscribe';
    return data.current.id === p.id ? 'renew' : 'switch';
  };
  const LINE = { subscribe: ['waLine', 'waLineCode'], renew: ['waRenew', 'waRenewCode'], switch: ['waSwitch', 'waSwitchCode'] } as const;
  const LABEL = { subscribe: 'subscribe', renew: 'renew', switch: 'switchTo' } as const;
  const linkFor = (p: Plan): string | null => {
    if (!channel) return null;
    const a = after(p);
    const [plain, withCode] = LINE[kindOf(p)];
    const line = a == null
      ? t(`${T}.${plain}`, { plan: name(p), price: formatMoney(p.price, fmt) })
      : usesCode(p) && check?.ok
        ? t(`${T}.${withCode}`, { plan: name(p), price: formatMoney(a, fmt), code: check.code })
        : t(`${T}.${plain}`, { plan: name(p), price: formatMoney(a, fmt) });
    // Phase 13J (owner, 2026-11-27): her name and e-mail ride along, so the account is found at once
    const who = session ? t(`${T}.waWho`, { name: session.user.fullName.trim() || '—', email: session.user.email }) : '';
    return whatsappUrl(channel.whatsapp, planMessage(opening, who ? `${line}\n${who}` : line));
  };
  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!code || checking) return;
    setChecking(true);
    setCheck(await checkCoupon(client, code));
    setChecking(false);
  };

  return (
    <Card title={t(`${T}.title`)} headingLevel={2} data-testid="plans-card">
      {failed && <p className="st-trial" role="alert">{t(`${T}.loadError`)}</p>}
      {!data && !failed && <p className="st-small st-muted" role="status">{t(`${T}.loading`)}</p>}
      {data && (
        <div className="st-stack">
          <LaunchOfferCard compact />
          {data.trial && data.trialEndsAt && (
            <p className="st-trial" data-testid="trial-note">{t(`${T}.trialNote`, { date: formatDate(new Date(data.trialEndsAt), fmt) })}</p>
          )}
          {data.current && (
            <p data-testid="my-plan">
              {t(`${T}.yourPlan`, { plan: name(data.current) })}
              {data.current.amount != null && <> · {t(`${T}.agreed`, { n: formatMoney(data.current.amount, fmt) })}</>}
            </p>
          )}
          {!data.plans.length && <EmptyState icon="ticket" title={t(`${T}.empty`)} description={t(`${T}.emptyDesc`)} />}
          {data.plans.length > 0 && (
            <ul className="st-plans" data-testid="plans-list">
              {data.plans.map((p) => {
                const url = linkFor(p);
                const mine = data.current?.id === p.id;
                const label = t(`${T}.${LABEL[kindOf(p)]}`);
                return (
                  <li key={p.id} className="st-plan" data-plan={p.id} data-mine={mine ? 'true' : undefined}>
                    <div className="st-plan__head">
                      <h3 className="st-plan__name"><bdi>{name(p)}</bdi></h3>
                      {mine && <Badge tone="brand">{t(`${T}.current`)}</Badge>}
                    </div>
                    {after(p) == null
                      ? <p className="st-plan__price">{t('product.pricing.perMonth', { n: formatMoney(p.price, fmt) })}</p>
                      : <p className="st-plan__price" data-testid="plan-after"><s className="st-muted">{t('product.pricing.price', { n: formatMoney(p.price, fmt) })}</s> {t('product.pricing.perMonth', { n: formatMoney(after(p) ?? 0, fmt) })}</p>}
                    {p.myDiscount === 'launch' && <div><Badge tone="gold" data-testid="launch-badge">{t(`${T}.launchBadge`)}</Badge></div>}
                    <p className="st-small st-muted">{t(p.includesAi ? `${T}.withAi` : `${T}.withoutAi`)}</p>
                    {url
                      ? <a className={`ui-btn ${kindOf(p) === 'switch' ? 'ui-btn--secondary' : 'ui-btn--primary'} ui-btn-link`} href={url} target="_blank" rel="noopener noreferrer" data-testid="plan-whatsapp" data-kind={kindOf(p)}><Icon name="chat" /> <span className="ui-btn__label">{label}</span></a>
                      : <div><Button icon="chat" disabledReason={t(`${T}.noChannel`)}>{label}</Button></div>}
                  </li>
                );
              })}
            </ul>
          )}
          {data.plans.length > 0 && (
            <form className="st-coupon" onSubmit={(e: FormEvent) => { void submitCode(e); }} noValidate data-testid="coupon-form">
              <TextField name="coupon" dir="ltr" autoComplete="off" label={t(`${T}.codeLabel`)} value={code}
                onChange={(e: ChangeEvent<HTMLInputElement>) => { setCode(cleanCode(e.target.value)); setCheck(null); }}
                error={check && !check.ok ? t(`product.pricing.coupon.errors.${check.error}`) : undefined} />
              <Button type="submit" loading={checking} disabledReason={!code ? t(`${T}.codeEmpty`) : undefined} data-testid="coupon-check">{t(`${T}.codeCheck`)}</Button>
            </form>
          )}
          {check?.ok && <p className="st-small" role="status" data-testid="coupon-ok">{t(`${T}.codeOk`, { code: check.code })}</p>}
          <p className="st-small st-muted">{t(`${T}.manual`)}</p>
        </div>
      )}
    </Card>
  );
}
