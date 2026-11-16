import { useState } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Badge, Button, Card, Modal, useToast } from '../../components/ui';
import { AccountStatusBanner, PlannedNotice } from '../../components/states';
import { ButtonLink, navigate } from '../../components/navigation';
import { DisplaySettings } from '../../components/settings/DisplaySettings';
import { accessFor, accountScreenFor, type Access } from '../../lib/access';
import { formatDate, formatDuration, formatNumber, formatTime, type FormatOptions } from '../../lib/format';
import { useNow } from '../../lib/useNow';
import { READ_ONLY_WINDOW_HOURS } from '../../config/subscription';
import { useAuth, type Session } from '../../services/auth';
import { ContactChannels } from '../public/ContactChannels';
import { ActivationSteps } from '../public/sections';
import { AuthShell } from './AuthShell';
import { useProductMode } from '../../lib/productMode';

const when = (d: Date, fmt: FormatOptions) => ({ date: formatDate(d, fmt), clock: formatTime(d, fmt) });

/**
 * P1-14 — account status. The screen is chosen by accountScreenFor() (D-03 account
 * state, then D-04 subscription access) and re-evaluated every 30 s, so the
 * read-only countdown switches to "locked" on its own after exactly 72 hours.
 */
export function AccountPage() {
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
  switch (screen) {
    case 'pending': return <PendingScreen />;
    case 'suspended': return <SuspendedScreen session={session} />;
    case 'readOnly': return <ReadOnlyScreen access={access} />;
    case 'locked': return <LockedScreen access={access} />;
    default: return <AppPlaceholder session={session} access={access} />;
  }
}

function SignOut() {
  const { t } = useApp();
  const { service } = useAuth();
  const toast = useToast();
  const product = useProductMode(); // Phase 11D: "my data" (what is kept, export, the deletion request) in every account state
  return (
    <div className={product ? 'acct-end' : undefined}>{product && <a className="ui-btn ui-btn--secondary ui-btn-link" href="#my-data" data-testid="to-my-data"><span className="ui-btn__label">{t('product.account.myDataOpen')}</span></a>}<Button icon="arrowBack" onClick={async () => { await service.signOut(); toast.show(t('auth.account.signedOut'), 'info'); navigate('login'); }}>{t('auth.account.signOut')}</Button></div>
  );
}

function DisplayCard() {
  const { t } = useApp();
  return (
    <Card title={t('auth.account.displayTitle')} headingLevel={2} className="acct-display">
      <DisplaySettings compact showAccent={false} fields={['lang', 'theme']} namePrefix="acct-" />
    </Card>
  );
}

function ContactCard({ desc }: { desc: string }) {
  const { t } = useApp();
  return (
    <Card title={t('auth.account.contactTitle')} headingLevel={2} className="acct-contact">
      <p className="pub-muted">{desc}</p>
      <ContactChannels />
    </Card>
  );
}

/** Pending activation (D-03): no app access, contact a supervisor. */
function PendingScreen() {
  const { t } = useApp();
  return (
    <AuthShell title={t('auth.account.pending.title')} wide applyToSession>
      <AccountStatusBanner kind="pending" title={t('auth.account.pending.title')} description={<p>{t('auth.account.pending.desc')}</p>} />
      <Card title={t('auth.account.pending.stepsTitle')} headingLevel={2}><ActivationSteps headingLevel={3} /></Card>
      <ContactCard desc={t('auth.account.pending.desc')} />
      <SignOut />
    </AuthShell>
  );
}

/** Admin suspension: reason, contact the supervisor, language and appearance only. */
function SuspendedScreen({ session }: { session: Session }) {
  const { t } = useApp();
  return (
    <AuthShell title={t('auth.account.suspended.title')} wide applyToSession>
      <AccountStatusBanner kind="suspended" title={t('auth.account.suspended.title')} description={<><p>{t('auth.account.suspended.desc')}</p><p>{t('auth.account.kept')}</p></>} />
      <Card title={t('auth.account.suspended.reasonTitle')} headingLevel={2} className="acct-reason">
        <p>{session.suspensionReason ?? t('auth.account.suspended.reasonGeneric')}</p>
      </Card>
      <ContactCard desc={t('auth.account.suspended.contactDesc')} />
      <DisplayCard />
      <SignOut />
    </AuthShell>
  );
}

/** First 72 hours after expiry (D-04, D-04a): read, export; no add/edit/delete. */
function ReadOnlyScreen({ access }: { access: Access }) {
  const { t, fmt, settings } = useApp();
  const toast = useToast();
  const product = useProductMode(); // Phase 2: real export is Phase 11; no sample items
  const blocked = t('auth.account.readOnly.writeBlocked');
  return (
    <AuthShell title={t('auth.account.readOnly.title')} wide applyToSession>
      <AccountStatusBanner kind="readonly" title={t('states.readonlyTitle')}
        description={<>
          <p>{t('states.readonlyDesc', { hours: formatNumber(READ_ONLY_WINDOW_HOURS, fmt) })}</p>
          <p className="acct-remaining"><strong>{t('auth.account.readOnly.remaining', { time: formatDuration(access.msLeft ?? 0, fmt) })}</strong></p>
        </>}
        actions={<>
          {!product && <Button size="sm" icon="download" className="acct-export" onClick={() => toast.show(t('auth.account.readOnly.exportSim'), 'info')}>{t('auth.account.readOnly.export')}</Button>}
          <Button size="sm" variant="primary" icon="chat" onClick={() => document.getElementById('acct-contact')?.scrollIntoView({ block: 'start' })}>{t('states.renew')}</Button>
        </>} />
      <Card title={t('auth.account.subscriptionTitle')} headingLevel={2} className="acct-dates">
        {access.expiresAt && <p>{t('auth.account.readOnly.expiredAt', when(access.expiresAt, fmt))}</p>}
        {access.readOnlyEndsAt && <p>{t('auth.account.readOnly.until', when(access.readOnlyEndsAt, fmt))}</p>}
        <p className="pub-muted">{t('auth.account.tz', { tz: settings.timeZone })}</p>
        <p className="pub-muted">{t('auth.account.readOnly.exportNote')}</p>
      </Card>
      {!product && <Card title={t('auth.account.readOnly.demoTitle')} headingLevel={2} className="acct-demo" actions={<Badge tone="gold">{t('auth.account.readOnly.demoBadge')}</Badge>}>
        <div className="acct-demo__bar">
          <Button size="sm" icon="plus" disabledReason={blocked}>{t('auth.account.readOnly.add')}</Button>
        </div>
        <ul className="acct-demo__list">
          {['demoItem1', 'demoItem2'].map((k) => (
            <li key={k}>
              <span>{t(`auth.account.readOnly.${k}`)}</span>
              <span className="acct-demo__actions">
                <Button size="sm" variant="ghost" icon="edit" disabledReason={blocked}>{t('auth.account.readOnly.edit')}</Button>
                <Button size="sm" variant="ghost" icon="trash" disabledReason={blocked}>{t('auth.account.readOnly.remove')}</Button>
              </span>
            </li>
          ))}
        </ul>
        <p className="pub-muted">{t('auth.account.readOnly.appNote')}</p>
      </Card>}
      {product && <div><ButtonLink to="app" variant="primary" icon="grad">{t('product.account.openApp')}</ButtonLink></div>}
      <div id="acct-contact"><ContactCard desc={t('auth.account.readOnly.renewDesc')} /></div>
      <SignOut />
    </AuthShell>
  );
}

/** After 72 hours (D-04b): status, renew, language/appearance, deletion request. No content, no export. */
function LockedScreen({ access }: { access: Access }) {
  const { t, fmt, settings } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [requested, setRequested] = useState(false);
  const product = useProductMode(); // Phase 2: deletion waits for D-08 — no simulated request
  return (
    <AuthShell title={t('auth.account.locked.title')} wide applyToSession>
      <AccountStatusBanner kind="locked" title={t('states.lockedTitle')} description={<><p>{t('states.lockedDesc')}</p><p>{t('auth.account.locked.only')}</p></>} />
      <Card title={t('auth.account.subscriptionTitle')} headingLevel={2} className="acct-dates">
        {access.expiresAt ? <p>{t('auth.account.locked.expiredAt', when(access.expiresAt, fmt))}</p> : <p>{t('auth.account.locked.noSubscription')}</p>}
        {access.readOnlyEndsAt && <p>{t('auth.account.locked.endedAt', when(access.readOnlyEndsAt, fmt))}</p>}
        <p className="pub-muted">{t('auth.account.tz', { tz: settings.timeZone })}</p>
        <p>{t('auth.account.kept')}</p>
        <p className="acct-noexport">{t('auth.account.locked.noExport')}</p>
      </Card>
      <ContactCard desc={t('auth.account.locked.renewDesc')} />
      <DisplayCard />
      <Card title={t('auth.account.locked.deleteTitle')} headingLevel={2} className="acct-delete">
        <p>{t('auth.account.locked.deleteDesc')}</p>
        {product ? <div><a className="ui-btn ui-btn--secondary ui-btn-link" href="#my-data"><span className="ui-btn__label">{t('product.account.myDataOpen')}</span></a></div> : <>
          {requested && <p className="acct-delete__done" role="status">{t('auth.account.locked.deleteRequested')}</p>}
          <div><Button variant="danger" icon="trash" onClick={() => setOpen(true)}>{t('auth.account.locked.deleteBtn')}</Button></div>
        </>}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={t('auth.account.locked.deleteModalTitle')}
        footer={<>
          <Button onClick={() => setOpen(false)}>{t('auth.account.locked.cancel')}</Button>
          <Button variant="danger" onClick={() => { setOpen(false); setRequested(true); toast.show(t('auth.account.locked.deleteRequested'), 'info'); }}>{t('auth.account.locked.deleteConfirm')}</Button>
        </>}>
        <p>{t('auth.account.locked.deleteModalBody')}</p>
      </Modal>
      <SignOut />
    </AuthShell>
  );
}

/** Active account: temporary page until the student app shell (1D). */
function AppPlaceholder({ session, access }: { session: Session; access: Access }) {
  const { t, fmt } = useApp();
  const product = useProductMode();
  return (
    <AuthShell title={t('auth.account.app.title')} lead={t('auth.account.app.desc')} wide applyToSession>
      {access.expiringSoon && access.expiresAt && (
        <AccountStatusBanner kind="expiring" title={t('states.expiringTitle')}
          description={<p>{t('states.expiringDesc', { date: formatDate(access.expiresAt, fmt), hours: formatNumber(READ_ONLY_WINDOW_HOURS, fmt) })}</p>} />
      )}
      <Card headingLevel={2} title={t('auth.account.subscriptionTitle')} className="acct-dates">
        <dl className="acct-dl">
          <dt>{t('auth.account.app.name')}</dt><dd>{session.user.fullName}</dd>
          <dt>{t('auth.account.app.email')}</dt><dd dir="ltr">{session.user.email}</dd>
          <dt>{t('auth.account.app.phone')}</dt><dd dir="ltr">{session.user.phone ?? t('auth.account.app.none')}</dd>
        </dl>
        {access.expiresAt && <p>{t('auth.account.app.expires', { date: formatDate(access.expiresAt, fmt) })}</p>}
      </Card>
      {product
        ? <div><ButtonLink to="app" variant="primary" icon="grad">{t('product.account.openApp')}</ButtonLink></div>
        : <PlannedNotice title={t('auth.account.app.plannedTitle')} description={t('auth.account.app.plannedDesc')} />}
      <SignOut />
    </AuthShell>
  );
}
