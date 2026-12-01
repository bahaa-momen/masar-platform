import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { useAuth } from '../../src/services/auth';
import { Button, Segmented } from '../../src/components/ui';
import { Icon, type IconName } from '../../src/components/icons/Icon';
import { DisplaySettings } from '../../src/components/settings/DisplaySettings';
import { PageHeader } from '../../src/features/app/common';
import { appHref } from '../../src/features/app/nav';
import { usePrefsSync, type WeekStart } from './PrefsSync';
import { InstallCard } from '../pwa/InstallCard';
import { OfflineCard } from '../offline/OfflineUi';
import { AddressSetting } from './AddressChoice';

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

  // Owner, 2026-11-27: one column of folding sections (icon, title, a line of explanation), the choices
  // laid out side by side, and the save state as a line at the bottom — same controls, same testids.
  return (
    <div className="st-page" data-page="settings">
      <PageHeader title={t('student.nav.settings')} description={t('product.settings.desc')} />
      <div className="sx-list">
        <Section id="look" icon="sun" title={t('product.settings.sx.look')} desc={t('product.settings.sx.lookDesc')}>
          <div className="sx-row"><DisplaySettings namePrefix="prod-" fields={['lang', 'theme', 'accent']} /></div>
          {/* 14A-4 (P-12): how the assistant addresses you */}
          <div className="sx-row"><AddressSetting /></div>
        </Section>
        <Section id="time" icon="calendar" title={t('product.settings.sx.time')} desc={t('product.settings.sx.timeDesc')}>
          <div className="sx-row">
            <DisplaySettings namePrefix="prod-" fields={['numerals', 'calendar']} />
            <Segmented legend={t('student.sim.timeZone')} name="prod-tz" value={settings.timeZone} onChange={(v) => update({ timeZone: v })}
              options={TIME_ZONES.map((z) => ({ value: z, label: t(`student.tz.${z.split('/')[1]}`) }))} />
            <Segmented legend={t('student.sim.weekStart')} name="prod-week" value={String(weekStart)} onChange={(v) => setWeekStart(Number(v) as WeekStart)}
              options={[6, 0, 1].map((d) => ({ value: String(d), label: t(`student.weekdays.long.${d}`) }))} />
          </div>
        </Section>
        <Section id="notify" icon="bell" title={t('student.settings.notifTitle')} desc={t('product.settings.notifDesc')}>
          {/* 13I: the notification centre was built in Phase 8A — its own page holds the detailed choices. */}
          <nav className="st-setlist" aria-label={t('student.settings.notifTitle')}>
            <SetRow href={appHref('notifications', 'settings')} icon="bell" label={t('product.settings.notifOpen')} testId="open-notify-settings" />
          </nav>
        </Section>
        <Section id="device" icon="download" title={t('product.settings.sx.device')} desc={t('product.settings.sx.deviceDesc')}>
          <div className="sx-pair"><InstallCard headingLevel={3} /><OfflineCard headingLevel={3} /></div>
        </Section>
        <Section id="privacy" icon="shield" title={t('product.settings.privacyTitle')} desc={t('product.settings.sx.privacyDesc')}>
          <ul className="st-checks">
            {['p1', 'p2', 'p3'].map((k) => <li key={k}><Icon name="shield" size={16} /> {t(`product.settings.privacy.${k}`)}</li>)}
          </ul>
          <a className="st-link-sm" href="#privacy">{t('student.settings.privacyLink')}</a>
        </Section>
        <Section id="data" icon="user" title={t('student.settings.dataTitle')} desc={t('product.settings.dataDesc')}>
          <div className="st-stack">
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
        </Section>
        <p className="sx-status" role="status" aria-live="polite" data-testid="prefs-status" data-state={status}>
          <span className="sx-status__icon" aria-hidden="true"><Icon name={status === 'error' ? 'alert' : 'check'} size={16} /></span>
          {status === 'error'
            ? <span>{t('product.settings.saveError')} <Button size="sm" variant="ghost" onClick={retry}>{t('product.settings.retry')}</Button></span>
            : <span>{t(`product.settings.status.${status}`)}{status === 'saved' ? ` · ${t('product.settings.sx.auto')}` : ''}</span>}
        </p>
      </div>
    </div>
  );
}

/** Owner, 2026-11-27: a folding settings section — icon square, title and one line (open by default; no browser storage, P-6). */
function Section({ id, icon, title, desc, children }: { id: string; icon: IconName; title: string; desc: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  const toggle = () => setOpen((v) => !v);
  return (
    <section className={`sx-sec${open ? ' is-open' : ''}`} data-testid={`settings-${id}`} aria-labelledby={`${bodyId}-h`}>
      <h2 className="sx-sec__h">
        <button type="button" className="sx-sec__head" id={`${bodyId}-h`} aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
          <span className="sx-sec__icon" aria-hidden="true"><Icon name={icon} size={22} /></span>
          <span className="sx-sec__text">
            <span className="sx-sec__title">{title}</span>
            <span className="sx-sec__desc">{desc}</span>
          </span>
          <Icon name="chevronDown" size={20} className="sx-sec__chev" />
        </button>
      </h2>
      <div className="sx-sec__body" id={bodyId} hidden={!open}>{children}</div>
    </section>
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
