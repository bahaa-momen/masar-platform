import type { CalendarId, LanguageId, NumeralSystem } from '../config/locale';

/** Build a BCP-47 tag such as `ar-u-nu-latn-ca-islamic-umalqura`. */
export function localeTag(lang: LanguageId, numerals: NumeralSystem, calendar?: CalendarId): string {
  const base = lang === 'ar' ? 'ar' : 'en';
  return `${base}-u-nu-${numerals}${calendar ? `-ca-${calendar}` : ''}`;
}

export interface FormatOptions {
  lang: LanguageId;
  numerals: NumeralSystem;
  calendar: CalendarId;
  timeZone: string;
}

export function formatDate(d: Date, o: FormatOptions, style: 'long' | 'short' = 'long'): string {
  const opts: Intl.DateTimeFormatOptions =
    style === 'long'
      ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: o.timeZone }
      : { day: 'numeric', month: 'short', timeZone: o.timeZone };
  return new Intl.DateTimeFormat(localeTag(o.lang, o.numerals, o.calendar), opts).format(d);
}

export function formatTime(d: Date, o: FormatOptions): string {
  return new Intl.DateTimeFormat(localeTag(o.lang, o.numerals), { hour: 'numeric', minute: '2-digit', timeZone: o.timeZone }).format(d);
}

export function formatNumber(n: number, o: Pick<FormatOptions, 'lang' | 'numerals'>, digits = 0): string {
  return new Intl.NumberFormat(localeTag(o.lang, o.numerals), { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n);
}

export function formatPercent(fraction: number, o: Pick<FormatOptions, 'lang' | 'numerals'>): string {
  return new Intl.NumberFormat(localeTag(o.lang, o.numerals), { style: 'percent', maximumFractionDigits: 0 }).format(fraction);
}

export const otherCalendar = (c: CalendarId): CalendarId => (c === 'gregory' ? 'islamic-umalqura' : 'gregory');

/** Integer without thousands grouping (years, step numbers). */
export function formatInteger(n: number, o: Pick<FormatOptions, 'lang' | 'numerals'>): string {
  return new Intl.NumberFormat(localeTag(o.lang, o.numerals), { useGrouping: false, maximumFractionDigits: 0 }).format(n);
}

/** Duration as "52 hours and 10 minutes" in the user's language and numerals (minutes rounded down). */
export function formatDuration(ms: number, o: Pick<FormatOptions, 'lang' | 'numerals'>): string {
  // 1C audit note (fixed in Phase 2): the last minute shows "1 minute", never "0 minutes".
  const total = ms > 0 && ms < 60000 ? 1 : Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const tag = localeTag(o.lang, o.numerals);
  const unit = (n: number, u: 'hour' | 'minute') => new Intl.NumberFormat(tag, { style: 'unit', unit: u, unitDisplay: 'long' }).format(n);
  const parts = [h ? unit(h, 'hour') : '', m || !h ? unit(m, 'minute') : ''].filter(Boolean);
  return parts.length > 1 ? new Intl.ListFormat(o.lang, { type: 'conjunction' }).format(parts) : parts[0];
}
