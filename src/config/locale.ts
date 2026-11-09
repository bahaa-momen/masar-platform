/**
 * Locale configuration (decision D-10, approved):
 * target markets Palestine and Jordan; numerals switchable in settings;
 * Gregorian and Hijri calendars both supported.
 */
export type LanguageId = 'ar' | 'en';
export type NumeralSystem = 'latn' | 'arab';
export type CalendarId = 'gregory' | 'islamic-umalqura';

export interface LocaleSettings {
  language: LanguageId;
  numerals: NumeralSystem;
  /** Primary calendar used for dates. */
  calendar: CalendarId;
  /** Also show the other calendar next to dates (e.g. Hijri under Gregorian). */
  showSecondaryCalendar: boolean;
  timeZone: string;
  /** 6 = Saturday (common in PS/JO), 0 = Sunday. */
  weekStartsOn: 0 | 6;
}

export const markets = [
  { id: 'PS', timeZone: 'Asia/Hebron' },
  { id: 'JO', timeZone: 'Asia/Amman' },
] as const;

export const defaultLocale: LocaleSettings = {
  language: 'ar',
  numerals: 'latn',
  calendar: 'gregory',
  showSecondaryCalendar: true,
  timeZone: 'Asia/Hebron',
  weekStartsOn: 6,
};

/** Text direction is derived from the language, never hardcoded in components. */
export const directionOf = (lang: LanguageId): 'rtl' | 'ltr' => (lang === 'ar' ? 'rtl' : 'ltr');
