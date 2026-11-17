import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Pricing A (plan approved 2026-11-16; Q-109…Q-120). Plans are monthly, in shekels. The database
 * computes every price; the browser only shows what it reads and sends the plan's id.
 */
export interface Plan {
  id: string; nameAr: string; nameEn: string; price: number; currency: 'ILS';
  durationDays: number; includesAi: boolean; visible: boolean; sort: number;
}
export interface MyPlans {
  plans: Plan[];
  current: { id: string; nameAr: string; nameEn: string; includesAi: boolean; amount: number | null } | null;
  /** Pricing B (Q-109): on the free trial, and when it ends. */
  trial: boolean; trialEndsAt: string | null;
}
export interface PlanInput { nameAr: string; nameEn: string; price: number; includesAi: boolean; visible: boolean; sort: number }

type Row = Record<string, unknown>;
const toPlan = (r: Row): Plan => ({
  id: String(r.id), nameAr: String(r.name_ar ?? ''), nameEn: String(r.name_en ?? ''), price: Number(r.price ?? 0), currency: 'ILS',
  durationDays: Number(r.duration_days ?? 30), includesAi: r.includes_ai === true, visible: r.visible !== false, sort: Number(r.sort ?? 0),
});

export const PRICE_MAX = 10000;
export const NAME_MAX = 60;

/** A price typed by a person: digits with at most two decimals (Arabic-Indic digits accepted). */
export function parsePrice(raw: string): number | null {
  const s = raw.trim().replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[\u066B,]/g, '.');
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= PRICE_MAX ? n : null;
}

export function validatePlan(v: { nameAr: string; nameEn: string; price: string; sort: string }): Partial<Record<'nameAr' | 'nameEn' | 'price' | 'sort', 'required' | 'tooLong' | 'price' | 'sort'>> {
  const e: Partial<Record<'nameAr' | 'nameEn' | 'price' | 'sort', 'required' | 'tooLong' | 'price' | 'sort'>> = {};
  for (const k of ['nameAr', 'nameEn'] as const) {
    const s = v[k].trim();
    if (!s) e[k] = 'required'; else if ([...s].length > NAME_MAX) e[k] = 'tooLong';
  }
  if (parsePrice(v.price) === null) e.price = 'price';
  const n = Number(v.sort);
  if (!/^\d{1,3}$/.test(v.sort.trim()) || n > 999) e.sort = 'sort';
  return e;
}

export async function loadPlansAdmin(sb: SupabaseClient): Promise<Plan[]> {
  const { data, error } = await sb.from('plans').select('id, name_ar, name_en, price, currency, duration_days, includes_ai, visible, sort, created_at')
    .order('sort').order('price').order('created_at');
  if (error) throw error;
  return ((data ?? []) as Row[]).map(toPlan);
}

export async function savePlan(sb: SupabaseClient, id: string | null, p: PlanInput): Promise<string> {
  const { data, error } = await sb.rpc('admin_plan_save', {
    p_id: id, p_name_ar: p.nameAr.trim(), p_name_en: p.nameEn.trim(), p_price: p.price, p_includes_ai: p.includesAi, p_visible: p.visible, p_sort: p.sort,
  });
  if (error) throw error;
  return String(data);
}

export async function loadMyPlans(sb: SupabaseClient): Promise<MyPlans> {
  const { data, error } = await sb.rpc('my_plans');
  if (error) throw error;
  const d = (data ?? {}) as { plans?: Row[]; current?: Row | null };
  const c = d.current;
  return {
    plans: (d.plans ?? []).map((r) => toPlan({ ...r, visible: true, sort: 0 })),
    current: c ? { id: String(c.id), nameAr: String(c.name_ar ?? ''), nameEn: String(c.name_en ?? ''), includesAi: c.includes_ai === true, amount: c.amount == null ? null : Number(c.amount) } : null,
    trial: (d as { trial?: unknown }).trial === true,
    trialEndsAt: (d as { trial_ends_at?: unknown }).trial_ends_at ? String((d as { trial_ends_at?: unknown }).trial_ends_at) : null,
  };
}

/** The WhatsApp message for a plan: the owner's opening message (10B), then the plan and its price. */
export function planMessage(opening: string, planLine: string): string {
  const head = opening.trim();
  return head ? `${head}\n${planLine}` : planLine;
}

/** "forbidden" / "invalid:price" … → a short code for the page's text. */
export function toPricingError(e: unknown): 'forbidden' | 'invalid' | 'notFound' | 'network' {
  const m = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : '';
  if (/forbidden|mfa_required/.test(m)) return 'forbidden';
  if (/^invalid/.test(m)) return 'invalid';
  if (/not_found/.test(m)) return 'notFound';
  return 'network';
}

// ---------------------------------------------------------------- Pricing B: the trial and the coupons

export const TRIAL_MAX_DAYS = 30;
export interface TrialSettings { enabled: boolean; days: number }
export type CouponKind = 'percent' | 'amount';
export interface Coupon {
  id: string; code: string; kind: CouponKind; value: number; expiresAt: string | null;
  maxUses: number | null; active: boolean; note: string; uses: number;
}
export interface CouponInput { code: string; kind: CouponKind; value: number; expiresAt: string | null; maxUses: number | null; active: boolean; note: string }
/** What checking a code gives: the price of each shown plan after it, or why it cannot be used. */
export type CouponCheck = { ok: true; code: string; prices: Record<string, number> } | { ok: false; error: CouponError };
export type CouponError = 'unknown' | 'inactive' | 'expired' | 'used_up' | 'already' | 'too_many' | 'network';

export const COUPON_RE = /^[A-Z0-9][A-Z0-9-]{2,29}$/;
export const cleanCode = (raw: string): string => raw.trim().toUpperCase();

export function couponErrorOf(code: unknown): CouponError {
  const m = String(code ?? '').replace(/^coupon:/, '');
  return (['unknown', 'inactive', 'expired', 'used_up', 'already', 'too_many'] as const).find((x) => x === m) ?? 'network';
}

export function validateCoupon(v: { code: string; kind: CouponKind; value: string; maxUses: string; expiresAt: string }, isNew: boolean, now = new Date()):
  Partial<Record<'code' | 'value' | 'maxUses' | 'expiresAt', 'code' | 'value' | 'percent' | 'maxUses' | 'past'>> {
  const e: Partial<Record<'code' | 'value' | 'maxUses' | 'expiresAt', 'code' | 'value' | 'percent' | 'maxUses' | 'past'>> = {};
  if (!COUPON_RE.test(cleanCode(v.code))) e.code = 'code';
  const n = parsePrice(v.value);
  if (n === null || n <= 0) e.value = 'value'; else if (v.kind === 'percent' && n > 100) e.value = 'percent';
  if (v.maxUses.trim() && !(/^\d{1,6}$/.test(v.maxUses.trim()) && Number(v.maxUses) >= 1 && Number(v.maxUses) <= 100000)) e.maxUses = 'maxUses';
  if (isNew && v.expiresAt && new Date(`${v.expiresAt}T23:59:59`).getTime() <= now.getTime()) e.expiresAt = 'past';
  return e;
}

/** The end of the chosen day (local time), as the database expects; empty = no end. */
export const endOfDay = (ymd: string): string | null => (ymd ? new Date(`${ymd}T23:59:59`).toISOString() : null);

export async function loadTrial(sb: SupabaseClient): Promise<TrialSettings> {
  const { data, error } = await sb.rpc('admin_trial_get');
  if (error) throw error;
  const d = (data ?? {}) as Row;
  return { enabled: d.enabled === true, days: Number(d.days ?? 7) };
}

export async function saveTrial(sb: SupabaseClient, t: TrialSettings): Promise<void> {
  const { error } = await sb.rpc('admin_trial_save', { p_enabled: t.enabled, p_days: t.days });
  if (error) throw error;
}

export async function loadCoupons(sb: SupabaseClient): Promise<Coupon[]> {
  const [c, r] = await Promise.all([
    sb.from('coupons').select('id, code, kind, value, expires_at, max_uses, active, note, created_at').order('created_at', { ascending: false }),
    sb.from('coupon_redemptions').select('coupon_id'),
  ]);
  if (c.error) throw c.error;
  if (r.error) throw r.error;
  const uses = new Map<string, number>();
  for (const x of (r.data ?? []) as Row[]) uses.set(String(x.coupon_id), (uses.get(String(x.coupon_id)) ?? 0) + 1);
  return ((c.data ?? []) as Row[]).map((x) => ({
    id: String(x.id), code: String(x.code), kind: x.kind === 'amount' ? 'amount' : 'percent', value: Number(x.value),
    expiresAt: x.expires_at ? String(x.expires_at) : null, maxUses: x.max_uses == null ? null : Number(x.max_uses),
    active: x.active === true, note: String(x.note ?? ''), uses: uses.get(String(x.id)) ?? 0,
  }));
}

export async function saveCoupon(sb: SupabaseClient, id: string | null, c: CouponInput): Promise<string> {
  const { data, error } = await sb.rpc('admin_coupon_save', {
    p_id: id, p_code: cleanCode(c.code), p_kind: c.kind, p_value: c.value, p_expires_at: c.expiresAt, p_max_uses: c.maxUses, p_active: c.active, p_note: c.note,
  });
  if (error) throw error;
  return String(data);
}

export async function checkCoupon(sb: SupabaseClient, code: string): Promise<CouponCheck> {
  const { data, error } = await sb.rpc('coupon_check', { p_code: cleanCode(code) });
  if (error) return { ok: false, error: /too_many/.test(error.message) ? 'too_many' : 'network' };
  const d = (data ?? {}) as Row;
  if (d.error) return { ok: false, error: couponErrorOf(d.error) };
  const prices: Record<string, number> = {};
  for (const [k, v] of Object.entries((d.prices ?? {}) as Record<string, unknown>)) prices[k] = Number(v);
  return { ok: true, code: String(d.code ?? cleanCode(code)), prices };
}

/** Staff, before confirming: this student's price for the plan with the code (nothing is used). */
export async function previewPrice(sb: SupabaseClient, subId: string, planId: string, code: string): Promise<{ price: number; amount: number; coupon: boolean } | { error: CouponError }> {
  const { data, error } = await sb.rpc('admin_price_preview', { p_sub: subId, p_plan: planId, p_code: cleanCode(code) });
  if (error) return { error: /^coupon:/.test(error.message) ? couponErrorOf(error.message) : 'network' };
  const d = (data ?? {}) as Row;
  return { price: Number(d.price), amount: Number(d.amount), coupon: d.coupon_id != null };
}

