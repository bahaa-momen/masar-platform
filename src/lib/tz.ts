/**
 * Time-zone helpers built on Intl only (no libraries). Day arithmetic uses
 * calendar keys ("YYYY-MM-DD") so it never depends on the device time zone.
 * DST rules come from the browser's time-zone data (plan rev 2 §8.2).
 */
export interface ZonedParts { year: number; month: number; day: number; hour: number; minute: number; weekday: number }

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const cache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = cache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short',
    });
    cache.set(timeZone, f);
  }
  return f;
}

export function zonedParts(d: Date, timeZone: string): ZonedParts {
  const p: Record<string, string> = {};
  for (const part of partsFormatter(timeZone).formatToParts(d)) p[part.type] = part.value;
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour % 24, minute: +p.minute, weekday: WEEKDAYS[p.weekday] ?? 0 };
}

/** Minutes east of UTC for `timeZone` at instant `d`. */
export function offsetMinutes(d: Date, timeZone: string): number {
  const z = zonedParts(d, timeZone);
  const asUtc = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute);
  return Math.round((asUtc - Math.floor(d.getTime() / 60000) * 60000) / 60000);
}

/** The instant at which the wall clock in `timeZone` shows the given local date and time. */
export function instantFromWall(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const off1 = offsetMinutes(new Date(guess), timeZone);
  let t = guess - off1 * 60000;
  const off2 = offsetMinutes(new Date(t), timeZone);
  if (off2 !== off1) t = guess - off2 * 60000;
  return new Date(t);
}

const pad = (n: number) => String(n).padStart(2, '0');
export const keyOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Local calendar day of `d` in `timeZone` as "YYYY-MM-DD". */
export function dayKey(d: Date, timeZone: string): string {
  const z = zonedParts(d, timeZone);
  return keyOf(z.year, z.month, z.day);
}

export function parseKey(key: string): { y: number; m: number; d: number } {
  const [y, m, d] = key.split('-').map(Number);
  return { y, m, d };
}

export function addDaysKey(key: string, n: number): string {
  const { y, m, d } = parseKey(key);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return keyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOfKey(key: string): number {
  const { y, m, d } = parseKey(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function daysBetweenKeys(a: string, b: string): number {
  const pa = parseKey(a); const pb = parseKey(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 864e5);
}

/** First day of the week containing `key`, for a week that starts on `weekStart` (6 Sat, 0 Sun, 1 Mon). */
export function startOfWeekKey(key: string, weekStart: number): string {
  const diff = (weekdayOfKey(key) - weekStart + 7) % 7;
  return addDaysKey(key, -diff);
}

/** A Date at local midday of a key — safe to pass to Intl date formatters with the same time zone. */
export function noonOf(key: string, timeZone: string): Date {
  const { y, m, d } = parseKey(key);
  return instantFromWall(y, m, d, 12, 0, timeZone);
}

export function parseHm(hm: string): { h: number; m: number } {
  const [h, m] = hm.split(':').map(Number);
  return { h, m };
}

/** Whether the browser really formats with the Umm al-Qura Hijri calendar (plan rev 2 §8.3). */
export function hijriSupported(): boolean {
  try {
    return new Intl.DateTimeFormat('en-u-ca-islamic-umalqura').resolvedOptions().calendar === 'islamic-umalqura';
  } catch {
    return false;
  }
}
