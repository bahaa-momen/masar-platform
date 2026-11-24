import { useApp } from '../../src/i18n/I18nProvider';
import { useAuth } from '../../src/services/auth';
import { Button, Card, Segmented } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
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
            <div><a className="ui-btn ui-btn--secondary ui-btn-link" href="#app/settings/help" data-testid="open-help"><span className="ui-btn__label">{t('product.student.help.open')}</span></a></div>
            <div><a className="ui-btn ui-btn--secondary ui-btn-link" href="#app/settings/trash" data-testid="open-trash"><span className="ui-btn__label">{t('product.student.trash.open')}</span></a></div>
            <div><a className="ui-btn ui-btn--secondary ui-btn-link" href="#app/settings/export" data-testid="open-export"><span className="ui-btn__label">{t('product.export.open')}</span></a></div>
            <div><a className="ui-btn ui-btn--secondary ui-btn-link" href="#my-data" data-testid="open-my-data"><span className="ui-btn__label">{t('product.account.myDataOpen')}</span></a></div>
            <div><a className="ui-btn ui-btn--secondary ui-btn-link" href="#account"><span className="ui-btn__label">{t('student.settings.toAccount')}</span></a></div>
            <div><Button icon="arrowBack" onClick={async () => { await service.signOut(); window.location.hash = '#login'; }}>{t('student.shell.signOut')}</Button></div>
          </div>
        </Card>
        <Card title={t('student.settings.notifTitle')} headingLevel={2}>
          {/* 13I: the notification centre was built in Phase 8A — this card was still the Phase 2 "under construction" note. */}
          <div className="st-stack">
            <p className="st-small st-muted">{t('product.settings.notifDesc')}</p>
            <div><a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('notifications', 'settings')} data-testid="open-notify-settings"><span className="ui-btn__label">{t('product.settings.notifOpen')}</span></a></div>
          </div>
        </Card>
      </div>
    </div>
  );
}
