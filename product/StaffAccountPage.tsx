import { useApp } from '../src/i18n/I18nProvider';
import { useAuth } from '../src/services/auth';
import { Button, Card } from '../src/components/ui';
import { AuthShell } from '../src/features/auth/AuthShell';
import { DisplaySettings } from '../src/components/settings/DisplaySettings';
import type { StaffRole } from './auth/supabaseAuth';

/** Account page for staff accounts: they have no student subscription; their place is the dashboard. */
export function StaffAccountPage({ role }: { role: StaffRole }) {
  const { t } = useApp();
  const { service, session } = useAuth();
  return (
    <AuthShell title={t('product.staffAccount.title')} lead={t('product.staffAccount.lead', { role: t(`admin.roles.${role}`) })} wide>
      <Card title={session?.user.fullName ?? ''} headingLevel={2}>
        <p dir="ltr" className="pub-muted">{session?.user.email}</p>
        <p>{t('product.staffAccount.mfa')}</p>
        <div><a className="ui-btn ui-btn--primary ui-btn-link" href="#admin" data-testid="to-admin"><span className="ui-btn__label">{t('product.staffAccount.open')}</span></a></div>
      </Card>
      <Card title={t('auth.account.displayTitle')} headingLevel={2}>
        <DisplaySettings compact showAccent={false} fields={['lang', 'theme']} namePrefix="staff-" />
      </Card>
      <div><Button icon="arrowBack" onClick={async () => { await service.signOut(); window.location.hash = '#login'; }}>{t('auth.account.signOut')}</Button></div>
    </AuthShell>
  );
}
