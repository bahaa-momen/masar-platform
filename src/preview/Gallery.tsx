import type { ChangeEvent, MouseEvent } from 'react';
import { useApp, type ThemeMode } from '../i18n/I18nProvider';
import { Logo } from '../components/brand/Logo';
import { ButtonLink } from '../components/navigation';
import { Badge, Segmented, Switch, TextField } from '../components/ui';
import { SimulatedNotice } from '../components/states';
import { accents, type AccentId } from '../config/brand';
import type { CalendarId, LanguageId, NumeralSystem } from '../config/locale';
import {
  AboutSection, ButtonsSection, DatesSection, DisplaySection, FormsSection, IconsSection, IdentitySection,
  InputsSection, LayoutSection, NavigationSection, OverlaysSection, StatesSection, TypographySection,
} from './Sections';

const SECTIONS = ['identity', 'typography', 'layout', 'icons', 'buttons', 'inputs', 'display', 'navigation', 'overlays', 'states', 'forms', 'dates', 'about'];

function SettingsPanel() {
  const { t, settings, update } = useApp();
  return (
    <section className="pv-settings" aria-labelledby="pv-settings-h">
      <h2 id="pv-settings-h" className="pv-settings__title">{t('settings.title')}</h2>
      <div className="pv-settings__grid">
        <Segmented legend={t('settings.theme')} name="theme" value={settings.themeMode} onChange={(v) => update({ themeMode: v as ThemeMode })}
          options={[['auto', 'themeAuto'], ['light', 'themeLight'], ['dark', 'themeDark']].map(([v, k]) => ({ value: v, label: t(`settings.${k}`) }))} />
        <Segmented legend={t('settings.accent')} name="accent" value={settings.accent} onChange={(v) => update({ accent: v as AccentId })}
          options={accents.map((a) => ({ value: a, label: t(`settings.accent_${a}`) }))} />
        <Segmented legend={t('settings.language')} name="lang" value={settings.language} onChange={(v) => update({ language: v as LanguageId })}
          options={[{ value: 'ar', label: t('settings.lang_ar') }, { value: 'en', label: t('settings.lang_en') }]} />
        <Segmented legend={t('settings.numerals')} name="numerals" value={settings.numerals} onChange={(v) => update({ numerals: v as NumeralSystem })}
          options={[{ value: 'latn', label: t('settings.num_latn') }, { value: 'arab', label: t('settings.num_arab') }]} />
        <div className="pv-stack">
          <Segmented legend={t('settings.calendar')} name="calendar" value={settings.calendar} onChange={(v) => update({ calendar: v as CalendarId })}
            options={[{ value: 'gregory', label: t('settings.cal_gregory') }, { value: 'islamic-umalqura', label: t('settings.cal_islamic') }]} />
          <Switch label={t('settings.secondary')} checked={settings.showSecondaryCalendar} onChange={(v) => update({ showSecondaryCalendar: v })} />
        </div>
        <TextField label={t('settings.brandName')} hint={t('settings.brandHint')} name="brand-name" value={settings.brandNameOverride ?? ''}
          onChange={(e: ChangeEvent<HTMLInputElement>) => update({ brandNameOverride: e.target.value })} />
      </div>
    </section>
  );
}

export function Gallery() {
  const { t } = useApp();
  return (
    <>
      <a className="skip-link" href="#main" onClick={(e: MouseEvent<HTMLAnchorElement>) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('app.skip')}</a>
      <header className="pv-top">
        <div className="pv-top__inner">
          <Logo size={40} />
          <ButtonLink to="home" size="sm" icon="arrowBack">{t('public.nav.home')}</ButtonLink>
          <div className="pv-top__badges">
            <Badge tone="gold">{t('app.previewBadge')}</Badge>
            <Badge tone="warning">{t('app.provisional')}</Badge>
          </div>
        </div>
      </header>
      <div className="pv-layout">
        <nav className="pv-toc" aria-label={t('app.onThisPage')}>
          <p className="pv-toc__title">{t('app.onThisPage')}</p>
          {/* In-page links scroll without changing the URL hash, which the preview router uses for pages. */}
          <ul>{SECTIONS.map((s) => <li key={s}><a href={`#${s}`} onClick={(e: MouseEvent<HTMLAnchorElement>) => { e.preventDefault(); document.getElementById(s)?.scrollIntoView(); document.getElementById(`${s}-h`)?.focus({ preventScroll: true }); }}>{t(`nav.${s}`)}</a></li>)}</ul>
        </nav>
        <main id="main" className="pv-main" tabIndex={-1}>
          <div className="pv-intro">
            <h1>{t('app.galleryTitle')}</h1>
            <SimulatedNotice title={t('app.previewBadge')} description={t('app.previewNotice')} />
          </div>
          <SettingsPanel />
          <IdentitySection />
          <TypographySection />
          <LayoutSection />
          <IconsSection />
          <ButtonsSection />
          <InputsSection />
          <DisplaySection />
          <NavigationSection />
          <OverlaysSection />
          <StatesSection />
          <FormsSection />
          <DatesSection />
          <AboutSection />
        </main>
      </div>
    </>
  );
}
