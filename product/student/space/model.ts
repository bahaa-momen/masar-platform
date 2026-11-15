/**
 * Phase 8C — pure rules of «my space» (unit-tested in tests/product/unit-space.mjs):
 * the home page's widgets (order, hidden), the menu's order inside each group, and the daily tip.
 * No network, no React.
 */

export const HOME_WIDGETS = ['notices', 'today', 'tasks', 'exams', 'events', 'study', 'plan', 'grades', 'insights', 'courses'] as const;
export type HomeWidget = (typeof HOME_WIDGETS)[number];

export const NAV_IDS = ['home', 'calendar', 'notifications', 'courses', 'lectures', 'library', 'review', 'assistant',
  'timetable', 'tasks', 'exams', 'planner', 'focus', 'progress', 'grades', 'space', 'settings', 'subscription'] as const;

export const TASK_VIEWS = ['open', 'today', 'week', 'all'] as const;
export type TaskView = (typeof TASK_VIEWS)[number];
export const CAL_VIEWS = ['month', 'week', 'day'] as const;
export type CalendarView = (typeof CAL_VIEWS)[number];
export const MOTIVATION_MAX = 200;

/**
 * Ids in the saved order first (unknown and repeated ids dropped), then every id the saved order
 * misses, in its default place. So a widget added in a later version still shows.
 */
export function orderIn<T extends string>(defaults: readonly T[], saved: readonly string[]): T[] {
  const known = new Set<string>(defaults);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const id of saved) if (known.has(id) && !seen.has(id)) { seen.add(id); out.push(id as T); }
  for (const id of defaults) if (!seen.has(id)) out.push(id);
  return out;
}

/** The widgets the home page shows, in order. */
export function visibleWidgets(order: readonly string[], hidden: readonly string[]): HomeWidget[] {
  const off = new Set(hidden);
  return orderIn(HOME_WIDGETS, order).filter((w) => !off.has(w));
}

/** Moves one id one place up (-1) or down (+1); unchanged at the edges or when absent. */
export function move<T>(list: readonly T[], id: T, by: -1 | 1): T[] {
  const i = list.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Sorts the sections of one menu group by the saved menu order (groups themselves never move). */
export function sortGroup<T extends string>(group: readonly T[], navOrder: readonly string[]): T[] {
  const all = orderIn(NAV_IDS, navOrder);
  const pos = (id: string) => { const p = all.indexOf(id as (typeof NAV_IDS)[number]); return p < 0 ? 999 : p; };
  return [...group].sort((a, b) => pos(a) - pos(b));
}

// ------------------------------------------------------------------ the daily tip (Q-65 c)

export type TipOccasion = 'general' | 'ramadan' | 'semester_start' | 'exams';
export interface TipLike { id: string; body: string; occasion: TipOccasion }

/** The Islamic (Umm al-Qura) month of a day key YYYY-MM-DD, 1..12; null when the runtime lacks it. */
export function hijriMonth(day: string): number | null {
  try {
    const d = new Date(`${day}T12:00:00Z`);
    const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { month: 'numeric', timeZone: 'UTC' }).formatToParts(d);
    const m = Number(parts.find((p) => p.type === 'month')?.value);
    return Number.isInteger(m) && m >= 1 && m <= 12 ? m : null;
  } catch { return null; }
}

const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400000);

/**
 * Which occasion applies today, first match wins: Ramadan (Hijri month 9), an exam within the
 * next 7 days, the first 14 days of the current semester, otherwise general.
 */
export function occasionOf(ctx: { today: string; now: number; examStarts: readonly string[]; semesterStart: string | null }): TipOccasion {
  if (hijriMonth(ctx.today) === 9) return 'ramadan';
  const week = ctx.now + 7 * 86400000;
  if (ctx.examStarts.some((s) => { const t = Date.parse(s); return t >= ctx.now && t <= week; })) return 'exams';
  if (ctx.semesterStart) {
    const d = dayNumber(ctx.today) - dayNumber(ctx.semesterStart);
    if (d >= 0 && d < 14) return 'semester_start';
  }
  return 'general';
}

/**
 * The tip of the day: of the tips of today's occasion (general ones when it has none), the one at
 * a stable place for the day — the same all day, a different one the next day.
 */
export function tipOfDay<T extends TipLike>(tips: readonly T[], occasion: TipOccasion, today: string): T | null {
  const byId = (a: T, b: T) => a.id.localeCompare(b.id);
  let pool = tips.filter((x) => x.occasion === occasion).sort(byId);
  if (!pool.length) pool = tips.filter((x) => x.occasion === 'general').sort(byId);
  if (!pool.length) return null;
  const n = dayNumber(today);
  return pool[((n % pool.length) + pool.length) % pool.length];
}
