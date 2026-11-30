import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Card, useToast } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
import type { IconName } from '../../src/components/icons/Icon';
import { AccountStatusBanner } from '../../src/components/states';
import { ButtonLink, navigate } from '../../src/components/navigation';
import { DisplaySettings } from '../../src/components/settings/DisplaySettings';
import { accessFor, accountScreenFor, type Access, type AccountScreen } from '../../src/lib/access';
import { formatDate, formatDuration, formatNumber, formatTime } from '../../src/lib/format';
import { useNow } from '../../src/lib/useNow';
import { READ_ONLY_WINDOW_HOURS, READ_ONLY_WINDOW_MS } from '../../src/config/subscription';
import { useAuth, type Session } from '../../src/services/auth';
import { ContactChannels } from '../../src/features/public/ContactChannels';
import { ActivationSteps } from '../../src/features/public/sections';
import { AuthShell } from '../../src/features/auth/AuthShell';
import { appHref } from '../../src/features/app/nav';
import { cx } from '../../src/lib/cx';
import { daysUntil, firstNameOf, initialsOf, ownAvatarUrl } from './avatar';
import { FreeLimits, useIsClosed, useIsFree, useMyLimits } from '../pricing/FreeLimits';
import './account.css';
import { WhyPaid } from '../pricing/WhyPaid';

/**
 * The owner's redesign brief (2026-11-17) — the student's account page in the product only.
 * The Phase 1 preview keeps its approved page (src/features/auth/AccountPage.tsx, G-1).
 *
 * Same rules as before, nothing new decided here: the screen comes from accountScreenFor() (D-03,
 * then D-04) and is re-read every 30 s; the subscription shows only what the session really holds
 * (its end); the remaining days are counted to that same instant; the bar exists only in the fixed
 * 72-hour read-only window (no start date is known for a subscription, so no "share used" is shown).
 * No plan name is shown: there are no plans yet (pricing section, PR-A). The page titles stay the
 * ones the rest of the product and its tests know.
 */
const A = 'product.account';
/** 13H: below this, the subscription's end shows its hour too. */
const CLOCK_WINDOW_MS = 48 * 60 * 60 * 1000;
type Tone = 'active' | 'expiring' | 'readOnly' | 'locked' | 'none' | 'pending' | 'suspended' | 'free' | 'closed';

export function ProductAccountPage() {
  const { t } = useApp();
  const { session } = useAuth();
  const now = useNow(30000);
  const screen = accountScreenFor(session, now);
  if (!session || screen === 'signedOut') {
    return (
      <AuthShell title={t('auth.account.signedOutTitle')} lead={t('auth.account.signedOutDesc')}>
        <div><ButtonLink to="login" variant="primary" icon="user">{t('auth.account.toLogin')}</ButtonLink></div>
      </AuthShell>
    );
  }
  const access = accessFor(session.subscriptionExpiresAt ? new Date(session.subscriptionExpiresAt) : null, now);
  return <AccountView session={session} screen={screen} access={access} now={now} />;
}

const toneOf = (screen: AccountScreen, access: Access): Tone =>
  screen === 'pending' ? 'pending' : screen === 'suspended' ? 'suspended' : screen === 'readOnly' ? 'readOnly'
    : screen === 'locked' ? (access.expiresAt ? 'locked' : 'none') : access.expiringSoon ? 'expiring' : 'active';

function AccountView({ session, screen, access, now }: { session: Session; screen: AccountScreen; access: Access; now: Date }) {
  const { t, settings } = useApp();
  // 13L: the free plan (no end date) has its own card
  const free = useIsFree();
  // 13M-1: the free plan stopped and no paid time — read only with no end date (not 13's 72-hour window)
  const closed = useIsClosed() && screen === 'readOnly';
  const tone: Tone = free && screen === 'app' ? 'free' : closed ? 'closed' : toneOf(screen, access);
  const title = screen === 'pending' ? t('auth.account.pending.title') : screen === 'suspended' ? t('auth.account.suspended.title')
    : closed ? t('product.pricing.free.closedTitle') : screen === 'readOnly' ? t('auth.account.readOnly.title') : screen === 'locked' ? t('auth.account.locked.title')
      : t(`${A}.greeting`, { name: firstNameOf(session.user.fullName) || session.user.fullName });
  const lead = screen === 'app' ? t(`${A}.tagline`) : closed ? t('product.pricing.free.closedDesc') : t(`${A}.lead.${screen}`);
  const canOpen = screen === 'app' || screen === 'readOnly';

  return (
    <div className="pub-page acc" data-testid="product-account" data-screen={screen}>
      <div className="pub-container acc-wrap">
        <header className="acc-hero">
          <Avatar session={session} />
          <div className="acc-hero__text">
            {screen !== 'app' && <p className="acc-hero__eyebrow">{t(`${A}.greeting`, { name: firstNameOf(session.user.fullName) || session.user.fullName })}</p>}
            <h1 id="page-title" tabIndex={-1}>{title}</h1>
            <p className="acc-hero__lead">{lead}</p>
          </div>
          {(screen === 'pending' || screen === 'suspended') && <StatusChip tone={tone} />}
        </header>

        {!closed && <Banner screen={screen} access={access} />}

        <div className="acc-grid">
          <div className="acc-lead">
            {screen !== 'pending' && screen !== 'suspended' && <SubscriptionCard tone={tone} access={access} now={now} />}
            {screen === 'pending' && <Card title={t('auth.account.pending.stepsTitle')} headingLevel={2} className="acc-card"><ActivationSteps headingLevel={3} /></Card>}
            {screen === 'suspended' && (
              <Card title={t('auth.account.suspended.reasonTitle')} headingLevel={2} className="acc-card acct-reason">
                <p>{session.suspensionReason ?? t('auth.account.suspended.reasonGeneric')}</p>
              </Card>
            )}
          </div>
          <aside className="acc-side" aria-label={t(`${A}.sideLabel`)}>
            <ActionsCard screen={screen} canOpen={canOpen} />
          </aside>
          <div className="acc-extra">
            {screen !== 'app' && (
              <div id="acc-contact">
                <Card title={t('auth.account.contactTitle')} headingLevel={2} className="acc-card acct-contact">
                  <p className="pub-muted">{t(`${A}.contact.${screen}`)}</p>
                  <ContactChannels />
                </Card>
              </div>
            )}
            <ProfileCard session={session} editable={screen === 'app'} />
            {(screen === 'suspended' || screen === 'locked') && (
                <Card title={t('auth.account.displayTitle')} headingLevel={2} className="acc-card acct-display">
                  <DisplaySettings compact showAccent={false} fields={['lang', 'theme']} namePrefix="acct-" />
                </Card>
              )}
            {screen === 'locked' && (
                <Card title={t('auth.account.locked.deleteTitle')} headingLevel={2} className="acc-card acct-delete">
                  <p>{t('auth.account.locked.deleteDesc')}</p>
                </Card>
            )}
          </div>
        </div>
        <p className="acc-tz pub-muted">{t('auth.account.tz', { tz: settings.timeZone })}</p>
      </div>
    </div>
  );
}

function Avatar({ session }: { session: Session }) {
  const [url, setUrl] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let live = true;
    setBroken(false);
    void ownAvatarUrl(session.user.id).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [session.user.id]);
  const initials = initialsOf(session.user.fullName);
  return (
    <div className="acc-avatar" aria-hidden="true" data-testid="account-avatar" data-kind={url && !broken ? 'photo' : 'initials'}>
      {url && !broken ? <img src={url} alt="" onError={() => setBroken(true)} /> : <span>{initials || <Icon name="user" size={28} />}</span>}
    </div>
  );
}

const CHIP_ICON: Record<Tone, IconName> = { active: 'check', expiring: 'clock', readOnly: 'eye', locked: 'lock', none: 'lock', pending: 'clock', suspended: 'alert', free: 'check', closed: 'eye' };
function StatusChip({ tone }: { tone: Tone }) {
  const { t } = useApp();
  return <span className={cx('acc-chip', `acc-chip--${tone}`)} data-testid="account-status" data-tone={tone}><Icon name={CHIP_ICON[tone]} size={16} />{t(`${A}.status.${tone}`)}</span>;
}

/** The existing D-03/D-04 explanations, kept (they carry the rules the student must read). */
function Banner({ screen, access }: { screen: AccountScreen; access: Access }) {
  const { t, fmt } = useApp();
  if (screen === 'pending') return <AccountStatusBanner kind="pending" title={t('auth.account.pending.title')} description={<p>{t('auth.account.pending.desc')}</p>} />;
  if (screen === 'suspended') return <AccountStatusBanner kind="suspended" title={t('auth.account.suspended.title')} description={<><p>{t('auth.account.suspended.desc')}</p><p>{t('auth.account.kept')}</p></>} />;
  if (screen === 'readOnly') return <AccountStatusBanner kind="readonly" title={t('states.readonlyTitle')} description={<p>{t('states.readonlyDesc', { hours: formatNumber(READ_ONLY_WINDOW_HOURS, fmt) })}</p>} />;
  if (screen === 'locked') return <AccountStatusBanner kind="locked" title={t('states.lockedTitle')} description={<><p>{t('states.lockedDesc')}</p><p>{t('auth.account.locked.only')}</p></>} />;
  if (access.expiringSoon && access.expiresAt) {
    return <AccountStatusBanner kind="expiring" title={t('states.expiringTitle')}
      description={<p>{t('states.expiringDesc', { date: formatDate(access.expiresAt, fmt), hours: formatNumber(READ_ONLY_WINDOW_HOURS, fmt) })}</p>} />;
  }
  return null;
}

function SubscriptionCard({ tone, access, now }: { tone: Tone; access: Access; now: Date }) {
  const { t, fmt } = useApp();
  const limits = useMyLimits();
  if (tone === 'free') {
    return (
      <section className="acc-sub acc-sub--active" aria-labelledby="acc-sub-title" data-testid="account-subscription" data-free="true">
        <div className="acc-sub__band">
          <h2 id="acc-sub-title" className="acc-sub__title">{t(`${A}.sub.title`)}</h2>
          <span className="acc-sub__state">{t('product.pricing.free.badge')}</span>
        </div>
        <div className="acc-sub__body">
          <p className="acc-sub__figure"><span className="acc-sub__num acc-sub__num--sm" data-testid="account-free">{t('product.pricing.free.name')}</span></p>
          {limits && <FreeLimits limits={limits} compact />}
          <p className="acc-sub__note">{t('product.pricing.free.accountNote')}</p>
        </div>
      </section>
    );
  }
  if (tone === 'closed') {
    return (
      <section className="acc-sub acc-sub--readOnly" aria-labelledby="acc-sub-title" data-testid="account-subscription" data-closed="true">
        <div className="acc-sub__band">
          <h2 id="acc-sub-title" className="acc-sub__title">{t(`${A}.sub.title`)}</h2>
          <span className="acc-sub__state">{t('product.pricing.free.closedState')}</span>
        </div>
        <div className="acc-sub__body">
          <p className="acc-sub__note">{t('product.pricing.free.closedNote')}</p>
          <div><a className="ui-btn ui-btn--primary ui-btn--sm ui-btn-link" href={appHref('subscription')} data-testid="account-subscribe"><span className="ui-btn__label">{t('product.pricing.free.subscribe')}</span></a> <WhyPaid /></div>
        </div>
      </section>
    );
  }
  // 13H (owner): the date is enough; the hour shows only when it matters — the last 48 hours, and the read-only window
  const left = access.expiresAt ? access.expiresAt.getTime() - now.getTime() : null;
  const exact = tone === 'readOnly' || ((tone === 'active' || tone === 'expiring') && left != null && left < CLOCK_WINDOW_MS);
  const at = (d: Date) => (exact ? t(`${A}.sub.at`, { date: formatDate(d, fmt), clock: formatTime(d, fmt) }) : formatDate(d, fmt));
  let figure: ReactNode = null;
  let bar: number | null = null;
  if ((tone === 'active' || tone === 'expiring') && access.expiresAt) {
    const n = daysUntil(access.expiresAt, now);
    figure = <><span className="acc-sub__num" data-testid="account-days">{formatNumber(n, fmt)}</span><span className="acc-sub__unit">{t(`${A}.sub.daysLeft`)}</span></>;
  } else if (tone === 'readOnly' && access.msLeft !== null) {
    figure = <><span className="acc-sub__num acc-sub__num--sm acct-remaining">{formatDuration(access.msLeft, fmt)}</span><span className="acc-sub__unit">{t(`${A}.sub.readOnlyLeft`)}</span></>;
    bar = Math.max(0, Math.min(1, access.msLeft / READ_ONLY_WINDOW_MS));
  }
  return (
    <section className={cx('acc-sub', `acc-sub--${tone}`)} aria-labelledby="acc-sub-title" data-testid="account-subscription">
      <div className="acc-sub__band">
        <h2 id="acc-sub-title" className="acc-sub__title">{t(`${A}.sub.title`)}</h2>
        <span className="acc-sub__state">{t(`${A}.status.${tone}`)}</span>
      </div>
      <div className="acc-sub__body">
        {figure && <p className="acc-sub__figure">{figure}</p>}
        {bar !== null && (
          <div className="acc-sub__bar" role="progressbar" aria-label={t(`${A}.sub.readOnlyLeft`)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(bar * 100)}>
            <span style={{ inlineSize: `${Math.round(bar * 100)}%` }} />
          </div>
        )}
        <dl className="acc-sub__facts">
          {(tone === 'active' || tone === 'expiring') && access.expiresAt && <><dt>{t(`${A}.sub.ends`)}</dt><dd>{at(access.expiresAt)}</dd></>}
          {(tone === 'readOnly' || tone === 'locked') && access.expiresAt && <><dt>{t(`${A}.sub.ended`)}</dt><dd>{at(access.expiresAt)}</dd></>}
          {tone === 'readOnly' && access.readOnlyEndsAt && <><dt>{t(`${A}.sub.readUntil`)}</dt><dd>{at(access.readOnlyEndsAt)}</dd></>}
          {tone === 'locked' && access.readOnlyEndsAt && <><dt>{t(`${A}.sub.closedAt`)}</dt><dd>{at(access.readOnlyEndsAt)}</dd></>}
        </dl>
        {tone === 'none' && <p>{t('auth.account.locked.noSubscription')}</p>}
        <p className="acc-sub__note">{t(`${A}.sub.note.${tone}`)}</p>
      </div>
    </section>
  );
}

function ActionsCard({ screen, canOpen }: { screen: AccountScreen; canOpen: boolean }) {
  const { t } = useApp();
  const { service } = useAuth();
  const toast = useToast();
  const toContact = () => document.getElementById('acc-contact')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  return (
    <Card title={t(`${A}.actionsTitle`)} headingLevel={2} className="acc-card acc-actions">
      <div className="acc-actions__list">
        {canOpen && <ButtonLink to="app" variant="primary" icon="grad" fullWidth className="acc-actions__main">{t(`${A}.openApp`)}</ButtonLink>}
        <a className="ui-btn ui-btn--secondary ui-btn--full ui-btn-link" href="#my-data" data-testid="to-my-data"><Icon name="shield" size={18} /><span className="ui-btn__label">{t(`${A}.myDataOpen`)}</span></a>
        {canOpen
          ? <a className="ui-btn ui-btn--secondary ui-btn--full ui-btn-link" href={appHref('subscription')} data-testid="to-subscription"><Icon name="card" size={18} /><span className="ui-btn__label">{t(`${A}.manageSub`)}</span></a>
          : screen !== 'suspended' && <Button variant="secondary" icon="chat" fullWidth onClick={toContact} data-testid="to-renew">{t(screen === 'pending' ? `${A}.toContact` : 'states.renew')}</Button>}
      </div>
      <div className="acc-actions__end">
        <Button variant="ghost" icon="arrowBack" onClick={async () => { await service.signOut(); toast.show(t('auth.account.signedOut'), 'info'); navigate('login'); }}>{t('auth.account.signOut')}</Button>
      </div>
    </Card>
  );
}

function ProfileCard({ session, editable }: { session: Session; editable: boolean }) {
  const { t } = useApp();
  return (
    <Card title={t(`${A}.profileTitle`)} headingLevel={2} className="acc-card acc-profile" data-testid="account-profile">
      <dl className="acc-profile__list">
        <div><dt>{t('auth.account.app.name')}</dt><dd>{session.user.fullName}</dd></div>
        <div><dt>{t('auth.account.app.email')}</dt><dd dir="ltr">{session.user.email}</dd></div>
        <div><dt>{t('auth.account.app.phone')}</dt><dd dir="ltr">{session.user.phone ?? <span className="pub-muted" dir="auto">{t('auth.account.app.none')}</span>}</dd></div>
      </dl>
      {editable && <a className="acc-link" href={appHref('space')} data-testid="to-profile"><Icon name="edit" size={16} />{t(`${A}.editProfile`)}</a>}
    </Card>
  );
}
