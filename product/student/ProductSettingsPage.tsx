import { useApp } from '../../src/i18n/I18nProvider';
import { useAuth } from '../../src/services/auth';
import { Button, Card, Segmented } from '../../src/components/ui';
import { Icon, type IconName } from '../../src/components/icons/Icon';
import { DisplaySettings } from '../../src/components/settings/DisplaySettings';
import { PageHeader } from '../../src/features/app/common';
import { appHref } from '../../src/features/app/nav';
import { usePrefsSync, type WeekStart } from './PrefsSync';
import { InstallCard } from '../pwa/InstallCard';
import { OfflineCard } from '../offline/OfflineUi';

/** Same list as the database check on student_preferences.time_zone. */
const TIME_ZONES = ['Asia/Hebron', 'Asia/Gaza', 'Asia/Amman'] as const;

/**
 * Phase 2 settings (P2-2): every control here is real and saved to the student's own
 * preferences row. Data deletion waits for D-08, so it is described, not offered.
 */
export function ProductSettingsPage() {
  const { t, settings, update } = useApp();
  const { service } = useAuth();
  const { loaded, saveState, weekStart, setWeekStart, retry } = usePrefsSync();
  const status = !loaded ? 'loading' : saveState;

  return (
    <div className="st-page" data-page="settings">
      <PageHeader title={t('student.nav.settings')} description={t('product.settings.desc')} />
      <p className="st-small st-muted" role="status" aria-live="polite" data-testid="prefs-status" data-state={status}>
        {status === 'error'
          ? <>{t('product.settings.saveError')} <Button size="sm" variant="ghost" onClick={retry}>{t('product.settings.retry')}</Button></>
          : t(`product.settings.status.${status}`)}
      </p>
      <div className="st-grid">
        <Card title={t('product.settings.displayTitle')} headingLevel={2}>
          <DisplaySettings namePrefix="prod-" />
        </Card>
        <Card title={t('product.settings.timeTitle')} headingLevel={2}>
          <div className="st-stack">
            <Segmented legend={t('student.sim.timeZone')} name="prod-tz" value={settings.timeZone} onChange={(v) => update({ timeZone: v })}
              options={TIME_ZONES.map((z) => ({ value: z, label: t(`student.tz.${z.split('/')[1]}`) }))} />
            <Segmented legend={t('student.sim.weekStart')} name="prod-week" value={String(weekStart)} onChange={(v) => setWeekStart(Number(v) as WeekStart)}
              options={[6, 0, 1].map((d) => ({ value: String(d), label: t(`student.weekdays.long.${d}`) }))} />
          </div>
        </Card>
        <InstallCard />
        <OfflineCard />
        <Card title={t('product.settings.privacyTitle')} headingLevel={2}>
          <ul className="st-checks">
            {['p1', 'p2', 'p3'].map((k) => <li key={k}><Icon name="shield" size={16} /> {t(`product.settings.privacy.${k}`)}</li>)}
          </ul>
          <a className="st-link-sm" href="#privacy">{t('student.settings.privacyLink')}</a>
        </Card>
        <Card title={t('student.settings.dataTitle')} headingLevel={2}>
          <div className="st-stack">
            <p className="st-small st-muted">{t('product.settings.dataDesc')}</p>
            {/* 13I (owner): one tidy list of equal rows instead of buttons of five widths */}
            <nav className="st-setlist" aria-label={t('student.settings.dataTitle')}>
              <SetRow href="#app/settings/help" icon="help" label={t('product.student.help.open')} testId="open-help" />
              <SetRow href="#app/settings/trash" icon="trash" label={t('product.student.trash.open')} testId="open-trash" />
              <SetRow href="#app/settings/export" icon="download" label={t('product.export.open')} testId="open-export" />
              <SetRow href="#my-data" icon="shield" label={t('product.account.myDataOpen')} testId="open-my-data" />
              <SetRow href="#account" icon="user" label={t('student.settings.toAccount')} testId="open-account" />
            </nav>
            <button type="button" className="st-setlist__out" onClick={async () => { await service.signOut(); window.location.hash = '#login'; }}>
              <Icon name="arrowBack" size={20} /><span>{t('student.shell.signOut')}</span>
            </button>
          </div>
        </Card>
        <Card title={t('student.settings.notifTitle')} headingLevel={2}>
          {/* 13I: the notification centre was built in Phase 8A — this card was still the Phase 2 "under construction" note. */}
          <div className="st-stack">
            <p className="st-small st-muted">{t('product.settings.notifDesc')}</p>
            <nav className="st-setlist" aria-label={t('student.settings.notifTitle')}>
              <SetRow href={appHref('notifications', 'settings')} icon="bell" label={t('product.settings.notifOpen')} testId="open-notify-settings" />
            </nav>
          </div>
        </Card>
      </div>
    </div>
  );
}

/** 13I: one row of the settings list — icon, label, and a chevron that points "forward" in either language. */
function SetRow({ href, icon, label, testId }: { href: string; icon: IconName; label: string; testId: string }) {
  return (
    <a className="st-setlist__row" href={href} data-testid={testId}>
      <span className="st-setlist__icon" aria-hidden="true"><Icon name={icon} size={20} /></span>
      <span className="st-setlist__label">{label}</span>
      <Icon name="chevronNext" size={18} className="st-setlist__chev" />
    </a>
  );
}
