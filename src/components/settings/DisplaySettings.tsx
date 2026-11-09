import { useApp, type ThemeMode } from '../../i18n/I18nProvider';
import { Segmented, Switch } from '../ui';
import { accents, type AccentId } from '../../config/brand';
import type { CalendarId, LanguageId, NumeralSystem } from '../../config/locale';
import { cx } from '../../lib/cx';

export type DisplayField = 'lang' | 'theme' | 'accent' | 'numerals' | 'calendar';
const ALL: DisplayField[] = ['lang', 'theme', 'accent', 'numerals', 'calendar'];

/**
 * Reusable display preferences (theme, colour, language, numerals, calendar).
 * `fields` limits what is shown; `namePrefix` keeps radio groups unique when
 * the component appears twice on one page.
 */
export function DisplaySettings({ compact = false, showAccent = true, fields = ALL, namePrefix = '' }: { compact?: boolean; showAccent?: boolean; fields?: DisplayField[]; namePrefix?: string }) {
  const { t, settings, update } = useApp();
  const has = (f: DisplayField) => fields.includes(f);
  const n = (name: string) => `${namePrefix}${name}`;
  return (
    <div className={cx('ui-display-settings', compact && 'is-compact')}>
      {has('lang') && <Segmented legend={t('settings.language')} name={n('lang')} value={settings.language} onChange={(v) => update({ language: v as LanguageId })}
        options={[{ value: 'ar', label: t('settings.lang_ar') }, { value: 'en', label: t('settings.lang_en') }]} />}
      {has('theme') && <Segmented legend={t('settings.theme')} name={n('theme')} value={settings.themeMode} onChange={(v) => update({ themeMode: v as ThemeMode })}
        options={[['auto', 'themeAuto'], ['light', 'themeLight'], ['dark', 'themeDark']].map(([v, k]) => ({ value: v, label: t(`settings.${k}`) }))} />}
      {showAccent && has('accent') && (
        <Segmented legend={t('settings.accent')} name={n('accent')} value={settings.accent} onChange={(v) => update({ accent: v as AccentId })}
          options={accents.map((a) => ({ value: a, label: t(`settings.accent_${a}`) }))} />
      )}
      {has('numerals') && <Segmented legend={t('settings.numerals')} name={n('numerals')} value={settings.numerals} onChange={(v) => update({ numerals: v as NumeralSystem })}
        options={[{ value: 'latn', label: t('settings.num_latn') }, { value: 'arab', label: t('settings.num_arab') }]} />}
      {has('calendar') && <div className="ui-display-settings__cal">
        <Segmented legend={t('settings.calendar')} name={n('calendar')} value={settings.calendar} onChange={(v) => update({ calendar: v as CalendarId })}
          options={[{ value: 'gregory', label: t('settings.cal_gregory') }, { value: 'islamic-umalqura', label: t('settings.cal_islamic') }]} />
        <Switch label={t('settings.secondary')} checked={settings.showSecondaryCalendar} onChange={(v) => update({ showSecondaryCalendar: v })} />
      </div>}
    </div>
  );
}
