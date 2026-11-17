import { useEffect, useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Card, useToast } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
import { formatNumber } from '../../src/lib/format';
import { useProductAuth } from '../auth/ProductAuth';
import { inviteLink, loadMyInvite, type MyInvite } from '../pricing/api';
import { formatMoney } from '../pricing/money';

/**
 * Invite codes (Q-121…Q-125): her own code, a link that fills it on the sign-up page, sharing on WhatsApp
 * (she chooses the friend; no number is invented), and what it gave her: friends who joined, rewards and
 * her balance of free days (added at her next renewal, Q-124 b).
 */
const T = 'product.pricing.invite';

export function InviteCard() {
  const { t, fmt, brandName } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [data, setData] = useState<MyInvite | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    loadMyInvite(client).then((d) => { if (alive) setData(d); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [client]);
  if (failed) return <Card title={t(`${T}.title`)} headingLevel={2}><p className="st-trial" role="alert">{t(`${T}.loadError`)}</p></Card>;
  if (!data || !data.enabled || !data.code) return null;
  const link = inviteLink(window.location.origin, data.code);
  const message = t(`${T}.shareText`, { name: brandName, code: data.code, link, pct: formatMoney(data.discount, fmt) });
  const copy = async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); toast.show(done, 'success'); }
    catch { toast.show(t(`${T}.copyFailed`), 'error'); }
  };
  return (
    <Card title={t(`${T}.title`)} headingLevel={2} data-testid="invite-card">
      <div className="st-stack">
        <p>{t(`${T}.desc`, { days: formatNumber(data.rewardDays, fmt), pct: formatMoney(data.discount, fmt), n: formatNumber(data.paidNeeded, fmt) })}</p>
        <p className="st-invite__code"><span className="st-small st-muted">{t(`${T}.yourCode`)}</span> <bdi dir="ltr" data-testid="invite-code">{data.code}</bdi></p>
        <div className="ui-row">
          <Button onClick={() => { void copy(data.code ?? '', t(`${T}.copiedCode`)); }} data-testid="invite-copy">{t(`${T}.copyCode`)}</Button>
          <Button onClick={() => { void copy(link, t(`${T}.copiedLink`)); }} data-testid="invite-copy-link">{t(`${T}.copyLink`)}</Button>
          <a className="ui-btn ui-btn--primary ui-btn-link" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" data-testid="invite-whatsapp">
            <Icon name="chat" /> <span className="ui-btn__label">{t(`${T}.share`)}</span>
          </a>
        </div>
        <dl className="st-dl" data-testid="invite-stats">
          <dt>{t(`${T}.joined`)}</dt><dd>{formatNumber(data.joined, fmt)}</dd>
          <dt>{t(`${T}.rewarded`)}</dt><dd>{formatNumber(data.rewarded, fmt)}</dd>
          <dt>{t(`${T}.balance`)}</dt><dd data-testid="invite-balance">{t(`${T}.days`, { n: formatNumber(data.balanceDays, fmt) })}</dd>
          <dt>{t(`${T}.used`)}</dt><dd>{t(`${T}.days`, { n: formatNumber(data.usedDays, fmt) })}</dd>
        </dl>
        <p className="st-small st-muted">{t(`${T}.rules`, { cap: formatNumber(data.monthlyCap, fmt) })}</p>
      </div>
    </Card>
  );
}
