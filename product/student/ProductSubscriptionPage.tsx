import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Card } from '../../src/components/ui';
import { useAuth } from '../../src/services/auth';
import { formatDate, formatDuration, formatNumber, formatTime } from '../../src/lib/format';
import { useNow } from '../../src/lib/useNow';
import { PageHeader, useAccess } from '../../src/features/app/common';
import { PlansCard } from './PlansCard';
import { InviteCard } from './InviteCard';
import { ReviewCard } from '../reviews/ReviewCard';
import { LiveContactProvider } from '../LiveContact';
import { FreeLimits, useIsClosed, useIsFree, useMyLimits } from '../pricing/FreeLimits';

/**
 * Same as the approved 1D subscription page (src/features/app/pages/Mine.tsx → SubscriptionPage), copied so the
 * product does not load Mine.tsx (it pulls in the preview's simulation panel and PDF.js).
 */
export function ProductSubscriptionPage() {
  const { t, fmt } = useApp();
  const { session } = useAuth();
  const access = useAccess();
  const now = useNow(30000);
  const exp = access.expiresAt;
  const days = exp ? Math.max(0, Math.ceil((exp.getTime() - now.getTime()) / 864e5)) : null;
  // 13L: on the free plan there is no end date (the session carries a far one): her plan and counters instead
  const free = useIsFree();
  const limits = useMyLimits();
  // 13M-1: the free plan stopped — read only with no end date (no 72-hour countdown, no "ended" date)
  const closed = useIsClosed();
  const tone = free ? 'brand' : access.state === 'readOnly' ? 'warning' : access.expiringSoon ? 'gold' : 'success';
  const stateKey = access.state === 'readOnly' ? 'readOnly' : access.expiringSoon ? 'expiring' : 'active';
  return (
    <div className="st-page" data-page="subscription">
      <PageHeader title={t('student.nav.subscription')} description={t('student.sub.desc')} />
      <div className="st-grid">
        <Card title={t('student.sub.summary')} headingLevel={2} actions={<Badge tone={tone}>{free ? t('product.pricing.free.badge') : t(`student.sub.state.${stateKey}`)}</Badge>}>
          <dl className="st-dl" data-testid="sub-summary" data-free={free ? 'true' : undefined}>
            <dt>{t('student.sub.account')}</dt><dd>{session?.user.fullName}</dd>
            <dt>{t('student.sub.email')}</dt><dd><bdi dir="ltr" className="st-email">{session?.user.email}</bdi></dd>
            {free && <><dt>{t('product.pricing.free.planLabel')}</dt><dd>{t('product.pricing.free.name')}</dd></>}
            {closed && <><dt>{t('product.pricing.free.planLabel')}</dt><dd>{t('product.pricing.free.closedState')}</dd></>}
            {!free && !closed && exp && <><dt>{t('student.sub.expires')}</dt><dd>{formatDate(exp, fmt)} · {formatTime(exp, fmt)}</dd></>}
            {!free && days !== null && access.state === 'full' && <><dt>{t('student.sub.daysLeft')}</dt><dd>{formatNumber(days, fmt)}</dd></>}
            {!closed && access.state === 'readOnly' && access.msLeft !== null && <><dt>{t('student.sub.readLeft')}</dt><dd>{formatDuration(access.msLeft, fmt)}</dd></>}
          </dl>
          {closed && <p className="st-small st-mt" data-testid="closed-note">{t('product.pricing.free.closedDesc')}</p>}
          {free && <p className="st-small st-mt" data-testid="free-note">{t('product.pricing.free.studentNote')}</p>}
          {limits && <div className="st-mt"><FreeLimits limits={limits} upgrade={false} /></div>}
          {!free && !closed && <p className="st-small st-muted st-mt">{t('student.sub.realClock')}</p>}
        </Card>
        {/* Pricing A: the plans, her plan, and subscribing on WhatsApp */}
        {/* the student app is outside the public pages' contact provider: load the owner's numbers here */}
        <LiveContactProvider><PlansCard /></LiveContactProvider>
        {/* Invite codes (Q-121…Q-125) */}
        <InviteCard />
        <ReviewCard />
        <Card title={t('student.sub.actions')} headingLevel={2}>
          <div className="st-stack">
            <p>{t('student.sub.actionsDesc')}</p>
            <div><a className="ui-btn ui-btn--primary ui-btn-link" href="#account" data-testid="to-account"><span className="ui-btn__label">{t('student.sub.toAccount')}</span></a></div>
          </div>
        </Card>
        <Card title={t('student.sub.support')} headingLevel={2}>
          <p>{t('product.student.support.subDesc')}</p>
          {/* Phase 10C: tickets and feedback */}
          <div className="ui-row"><a className="ui-btn ui-btn--secondary ui-btn-link" href="#support" data-testid="to-support"><span className="ui-btn__label">{t('product.student.support.title')}</span></a>
            <a className="ui-btn ui-btn--ghost ui-btn-link" href="#support/feedback"><span className="ui-btn__label">{t('product.student.support.tabs.feedback')}</span></a></div>
        </Card>
      </div>
    </div>
  );
}
