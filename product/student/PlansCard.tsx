import { useContext, useEffect, useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { Icon } from '../../src/components/icons/Icon';
import { formatNumber } from '../../src/lib/format';
import { whatsappUrl } from '../../src/lib/whatsapp';
import { LiveContactContext } from '../../src/features/public/ContactChannels';
import { useProductAuth } from '../auth/ProductAuth';
import { loadMyPlans, planMessage, type MyPlans, type Plan } from '../pricing/api';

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
  const live = useContext(LiveContactContext);
  const [data, setData] = useState<MyPlans | null>(null);
  const [failed, setFailed] = useState(false);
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
  const linkFor = (p: Plan): string | null => (channel
    ? whatsappUrl(channel.whatsapp, planMessage(opening, t(`${T}.waLine`, { plan: name(p), price: formatNumber(p.price, fmt) })))
    : null);

  return (
    <Card title={t(`${T}.title`)} headingLevel={2} data-testid="plans-card">
      {failed && <p className="ad-callout" role="alert">{t(`${T}.loadError`)}</p>}
      {!data && !failed && <p className="st-small st-muted" role="status">{t(`${T}.loading`)}</p>}
      {data && (
        <div className="st-stack">
          {data.current && (
            <p data-testid="my-plan">
              {t(`${T}.yourPlan`, { plan: name(data.current) })}
              {data.current.amount != null && <> · {t(`${T}.agreed`, { n: formatNumber(data.current.amount, fmt) })}</>}
            </p>
          )}
          {!data.plans.length && <EmptyState icon="ticket" title={t(`${T}.empty`)} description={t(`${T}.emptyDesc`)} />}
          {data.plans.length > 0 && (
            <ul className="st-plans" data-testid="plans-list">
              {data.plans.map((p) => {
                const url = linkFor(p);
                const mine = data.current?.id === p.id;
                return (
                  <li key={p.id} className="st-plan" data-plan={p.id} data-mine={mine ? 'true' : undefined}>
                    <div className="st-plan__head">
                      <h3 className="st-plan__name"><bdi>{name(p)}</bdi></h3>
                      {mine && <Badge tone="brand">{t(`${T}.current`)}</Badge>}
                    </div>
                    <p className="st-plan__price">{t('product.pricing.perMonth', { n: formatNumber(p.price, fmt) })}</p>
                    <p className="st-small st-muted">{t(p.includesAi ? `${T}.withAi` : `${T}.withoutAi`)}</p>
                    {url
                      ? <a className="ui-btn ui-btn--primary ui-btn-link" href={url} target="_blank" rel="noopener noreferrer" data-testid="plan-whatsapp"><Icon name="chat" /> <span className="ui-btn__label">{t(`${T}.subscribe`)}</span></a>
                      : <div><Button icon="chat" disabledReason={t(`${T}.noChannel`)}>{t(`${T}.subscribe`)}</Button></div>}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="st-small st-muted">{t(`${T}.manual`)}</p>
        </div>
      )}
    </Card>
  );
}
