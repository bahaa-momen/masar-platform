import { formatDate, formatNumber, formatTime, localeTag, otherCalendar, type FormatOptions } from '../../lib/format';
import { dayKey, daysBetweenKeys } from '../../lib/tz';

type T = (key: string, vars?: Record<string, string | number>) => string;

/** Primary-calendar date, plus the other calendar when the setting asks for it. */
export function dateLine(d: Date, fmt: FormatOptions, secondary: boolean, style: 'long' | 'short' = 'long'): { primary: string; secondary: string | null } {
  return { primary: formatDate(d, fmt, style), secondary: secondary ? formatDate(d, { ...fmt, calendar: otherCalendar(fmt.calendar) }, style) : null };
}

export const timeOf = (iso: string, fmt: FormatOptions) => formatTime(new Date(iso), fmt);

/** "Today", "Tomorrow", "in 3 days", "2 days ago" — by calendar day in the display time zone, with correct plurals (Intl). */
export function relativeDay(iso: string, now: Date, tz: string, t: T, fmt: FormatOptions): string {
  const n = daysBetweenKeys(dayKey(now, tz), dayKey(new Date(iso), tz));
  if (n === 0) return t('student.when.today');
  return new Intl.RelativeTimeFormat(localeTag(fmt.lang, fmt.numerals), { numeric: 'auto' }).format(n, 'day');
}

/** Countdown to an instant, e.g. "1 day and 23 hours" / "2 hours and 10 minutes" (Intl units and lists). */
export function countdown(iso: string, now: Date, t: T, fmt: FormatOptions): string {
  const ms = new Date(iso).getTime() - now.getTime();
  if (ms <= 0) return t('student.when.started');
  const mins = Math.floor(ms / 60000);
  const d = Math.floor(mins / 1440); const h = Math.floor((mins % 1440) / 60); const m = mins % 60;
  const tag = localeTag(fmt.lang, fmt.numerals);
  const unit = (n: number, u: 'day' | 'hour' | 'minute') => new Intl.NumberFormat(tag, { style: 'unit', unit: u, unitDisplay: 'long' }).format(n);
  const parts = d > 0 ? [unit(d, 'day'), h ? unit(h, 'hour') : ''] : [h ? unit(h, 'hour') : '', unit(m, 'minute')];
  const list = parts.filter(Boolean);
  return list.length > 1 ? new Intl.ListFormat(fmt.lang, { type: 'conjunction' }).format(list) : list[0];
}

export function formatBytes(n: number, fmt: FormatOptions, t: T): string {
  if (n >= 1e9) return t('student.units.gb', { n: formatNumber(n / 1e9, fmt, 1) });
  if (n >= 1e6) return t('student.units.mb', { n: formatNumber(n / 1e6, fmt, 1) });
  return t('student.units.kb', { n: formatNumber(Math.max(1, Math.round(n / 1e3)), fmt) });
}

/** Grade in the student's scheme (rev. 2 §6.4): "3.42 / 4.00" or "84.5 / 100"; no conversion, no letters. */
export function gradeText(v: number, scheme: 'gpa4' | 'pct100', fmt: FormatOptions): string {
  return scheme === 'gpa4' ? `${formatNumber(v, fmt, 2)} / ${formatNumber(4, fmt, 2)}` : `${formatNumber(v, fmt, 1)} / ${formatNumber(100, fmt)}`;
}
