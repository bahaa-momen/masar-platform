import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Pricing A (plan approved 2026-11-16; Q-109…Q-120). Plans are monthly, in shekels. The database
 * computes every price; the browser only shows what it reads and sends the plan's id.
 */
export interface Plan {
  id: string; nameAr: string; nameEn: string; price: number; currency: 'ILS';
  durationDays: number; includesAi: boolean; visible: boolean; sort: number;
  /** Pricing C (my_plans only): her own price now (launch price for a holder or while seats are left) and why. */
  myPrice?: number; myDiscount?: 'launch' | 'coupon' | 'group' | null;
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
    plans: (d.plans ?? []).map((r) => ({ ...toPlan({ ...r, visible: true, sort: 0 }), myPrice: r.my_price == null ? undefined : Number(r.my_price),
      myDiscount: r.my_discount === 'launch' || r.my_discount === 'coupon' || r.my_discount === 'group' ? r.my_discount : null })),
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
export async function previewPrice(sb: SupabaseClient, subId: string, planId: string, code: string): Promise<{ price: number; amount: number; coupon: boolean; discount: string | null } | { error: CouponError }> {
  const { data, error } = await sb.rpc('admin_price_preview', { p_sub: subId, p_plan: planId, p_code: cleanCode(code) });
  if (error) return { error: /^coupon:/.test(error.message) ? couponErrorOf(error.message) : 'network' };
  const d = (data ?? {}) as Row;
  return { price: Number(d.price), amount: Number(d.amount), coupon: d.coupon_id != null, discount: d.discount ? String(d.discount) : null };
}


// ---------------------------------------------------------------- Pricing C: launch price, group price, income report

export interface LaunchSettings {
  enabled: boolean; planId: string | null; price: number | null; seats: number | null; showSeats: boolean; graceDays: number;
  textAr: string; textEn: string; waAr: string; waEn: string; holders: number; kept: number;
}
export interface GroupSettings { enabled: boolean; min: number; percent: number }
export interface LaunchOffer {
  active: boolean; planId?: string; planAr?: string; planEn?: string; launchPrice?: number; normalPrice?: number;
  seatsLeft?: number | null; seatsTotal?: number | null; textAr?: string; textEn?: string; waAr?: string; waEn?: string;
}
export interface IncomeReport {
  total: number; count: number; students: number; trials: number; launchHolders: number;
  plans: Array<{ nameAr: string; nameEn: string; count: number; total: number }>;
  discounts: Record<string, number>;
  coupons: Array<{ code: string; count: number; total: number }>;
}
export const TEXT_MAX = 300;
export const OFFER_VARS = ['launch_price', 'normal_price', 'seats_left', 'seats_total'] as const;

/** The owner's text with {launch_price} {normal_price} {seats_left} {seats_total} filled (a hidden number becomes empty). */
export function fillOffer(text: string, vars: Partial<Record<typeof OFFER_VARS[number], string | null>>): string {
  return text.replace(/\{(launch_price|normal_price|seats_left|seats_total)\}/g, (_m, k: typeof OFFER_VARS[number]) => vars[k] ?? '').replace(/\s{2,}/g, ' ').trim();
}

const num = (v: unknown): number | null => (v == null ? null : Number(v));

export async function loadPricingSettings(sb: SupabaseClient): Promise<{ launch: LaunchSettings; group: GroupSettings }> {
  const { data, error } = await sb.rpc('admin_pricing_settings');
  if (error) throw error;
  const d = (data ?? {}) as { launch?: Row; group?: Row };
  const l = d.launch ?? {}; const g = d.group ?? {};
  return {
    launch: {
      enabled: l.enabled === true, planId: l.plan_id ? String(l.plan_id) : null, price: num(l.price), seats: num(l.seats), showSeats: l.show_seats !== false,
      graceDays: Number(l.grace_days ?? 7), textAr: String(l.text_ar ?? ''), textEn: String(l.text_en ?? ''), waAr: String(l.wa_ar ?? ''), waEn: String(l.wa_en ?? ''),
      holders: Number(l.holders ?? 0), kept: Number(l.kept ?? 0),
    },
    group: { enabled: g.enabled === true, min: Number(g.min ?? 3), percent: Number(g.percent ?? 10) },
  };
}

export async function saveLaunch(sb: SupabaseClient, l: Omit<LaunchSettings, 'holders' | 'kept'>): Promise<void> {
  const { error } = await sb.rpc('admin_launch_save', {
    p_enabled: l.enabled, p_plan: l.planId, p_price: l.price, p_seats: l.seats, p_show_seats: l.showSeats, p_grace: l.graceDays,
    p_text_ar: l.textAr, p_text_en: l.textEn, p_wa_ar: l.waAr, p_wa_en: l.waEn,
  });
  if (error) throw error;
}

export async function saveGroup(sb: SupabaseClient, g: GroupSettings): Promise<void> {
  const { error } = await sb.rpc('admin_group_save', { p_enabled: g.enabled, p_min: g.min, p_percent: g.percent });
  if (error) throw error;
}

export async function groupActivate(sb: SupabaseClient, subIds: string[], planId: string, note: string): Promise<number> {
  const { data, error } = await sb.rpc('admin_group_activate', { p_subs: subIds, p_plan: planId, p_note: note });
  if (error) throw error;
  return Number((data as Row | null)?.count ?? 0);
}

export async function loadOffer(sb: SupabaseClient): Promise<LaunchOffer> {
  const { data, error } = await sb.rpc('launch_offer');
  if (error) throw error;
  const d = (data ?? {}) as Row;
  if (d.active !== true) return { active: false };
  return {
    active: true, planId: String(d.plan_id), planAr: String(d.plan_ar ?? ''), planEn: String(d.plan_en ?? ''),
    launchPrice: Number(d.launch_price), normalPrice: Number(d.normal_price), seatsLeft: num(d.seats_left), seatsTotal: num(d.seats_total),
    textAr: String(d.text_ar ?? ''), textEn: String(d.text_en ?? ''), waAr: String(d.wa_ar ?? ''), waEn: String(d.wa_en ?? ''),
  };
}

export async function incomeReport(sb: SupabaseClient, month: string): Promise<IncomeReport> {
  const { data, error } = await sb.rpc('admin_income_report', { p_month: `${month}-01` });
  if (error) throw error;
  const d = (data ?? {}) as Row;
  return {
    total: Number(d.total ?? 0), count: Number(d.count ?? 0), students: Number(d.students ?? 0), trials: Number(d.trials ?? 0), launchHolders: Number(d.launch_holders ?? 0),
    plans: ((d.plans ?? []) as Row[]).map((x) => ({ nameAr: String(x.name_ar), nameEn: String(x.name_en), count: Number(x.count), total: Number(x.total) })),
    discounts: Object.fromEntries(Object.entries((d.discounts ?? {}) as Record<string, unknown>).map(([k, v]) => [k, Number(v)])),
    coupons: ((d.coupons ?? []) as Row[]).map((x) => ({ code: String(x.code), count: Number(x.count), total: Number(x.total) })),
  };
}

// ---------------------------------------------------------------- Invite codes (Q-121…Q-125)

export interface MyInvite {
  enabled: boolean; code: string | null; rewardDays: number; discount: number; paidNeeded: number; monthlyCap: number;
  joined: number; rewarded: number; balanceDays: number; usedDays: number; invited: boolean;
}
export interface InviteAdmin {
  enabled: boolean; rewardDays: number; discount: number; monthlyCap: number; paidNeeded: number;
  referrals: Array<{ inviter: string; invitee: string; at: string; status: 'pending' | 'rewarded' | 'capped'; paid: number; applied: boolean | null }>;
}

export async function loadMyInvite(sb: SupabaseClient): Promise<MyInvite> {
  const { data, error } = await sb.rpc('my_invite');
  if (error) throw error;
  const d = (data ?? {}) as Row;
  return {
    enabled: d.enabled === true, code: d.code ? String(d.code) : null, rewardDays: Number(d.reward_days ?? 7), discount: Number(d.discount ?? 0),
    paidNeeded: Number(d.paid_needed ?? 2), monthlyCap: Number(d.monthly_cap ?? 2), joined: Number(d.joined ?? 0), rewarded: Number(d.rewarded ?? 0),
    balanceDays: Number(d.balance_days ?? 0), usedDays: Number(d.used_days ?? 0), invited: d.invited === true,
  };
}

/** The link a student shares: the sign-up page with her code filled in. */
export const inviteLink = (origin: string, code: string): string => `${origin.replace(/\/$/, '')}/?invite=${encodeURIComponent(code)}#register`;

export async function loadInviteAdmin(sb: SupabaseClient): Promise<InviteAdmin> {
  const { data, error } = await sb.rpc('admin_invite_get');
  if (error) throw error;
  const d = (data ?? {}) as Row;
  return {
    enabled: d.enabled === true, rewardDays: Number(d.reward_days ?? 7), discount: Number(d.discount ?? 0), monthlyCap: Number(d.monthly_cap ?? 2), paidNeeded: Number(d.paid_needed ?? 2),
    referrals: ((d.referrals ?? []) as Row[]).map((r) => ({
      inviter: String(r.inviter ?? ''), invitee: String(r.invitee ?? ''), at: String(r.at ?? ''),
      status: r.status === 'rewarded' ? 'rewarded' : r.status === 'capped' ? 'capped' : 'pending', paid: Number(r.paid ?? 0), applied: r.applied == null ? null : r.applied === true,
    })),
  };
}

export async function saveInvite(sb: SupabaseClient, v: { enabled: boolean; rewardDays: number; discount: number; monthlyCap: number; paidNeeded: number }): Promise<void> {
  const { error } = await sb.rpc('admin_invite_save', { p_enabled: v.enabled, p_days: v.rewardDays, p_discount: v.discount, p_cap: v.monthlyCap, p_paid: v.paidNeeded });
  if (error) throw error;
}

// ---------------------------------------------------------------- 13L: the free plan

/** The free plan's limits, set by the owner in "Plans and prices" (defaults 200 MB, 10 MB a file, 3 uses). */
export interface FreeSettings { storageMb: number; fileMb: number; aiUses: number; /** 13M-1: running courses in the current semester (default 4). */ courses: number }
export const FREE_LIMITS = { storage: [50, 5120], file: [1, 50], ai: [0, 100], courses: [1, 20] } as const;
const toFree = (r: Row): FreeSettings => ({
  storageMb: Number(r.storage_mb ?? 200), fileMb: Number(r.file_mb ?? 10), aiUses: Number(r.ai_uses ?? 3), courses: Number(r.course_limit ?? r.courses ?? 4),
});

/** Her counters: storage used and allowed, the largest file, and (while free) the assistant uses this month. */
export interface MyLimits {
  /** 13M-1: 'closed' = the owner switched the free plan off and she has no paid time (she reads only). */
  tier: 'free' | 'paid' | 'closed'; storageUsed: number; storageQuota: number; fileMax: number;
  aiEnabled: boolean; aiUsed: number | null; aiLimit: number | null; aiResetsAt: string | null;
  /** 13M-1: her running courses in the current semester, and the free plan's limit (null when paid). */
  coursesRunning: number; coursesLimit: number | null;
  /** 13M-1: the owner switched the free plan off; it stops at this time (null otherwise). */
  freeEndsAt: string | null;
  /** Unified free plan (2026-12-02): the owner's tools for the free plan (null = she pays: everything). */
  tools: Record<string, boolean> | null;
}
export async function loadMyLimits(sb: SupabaseClient): Promise<MyLimits> {
  const { data, error } = await sb.rpc('my_limits');
  if (error) throw error;
  const d = (data ?? {}) as Row;
  return {
    tier: d.tier === 'free' ? 'free' : d.tier === 'closed' ? 'closed' : 'paid', storageUsed: Number(d.storage_used ?? 0), storageQuota: Number(d.storage_quota ?? 0),
    fileMax: Number(d.file_max ?? 52428800), aiEnabled: d.ai_enabled === true,
    aiUsed: d.ai_used == null ? null : Number(d.ai_used), aiLimit: d.ai_limit == null ? null : Number(d.ai_limit),
    aiResetsAt: d.ai_resets_at ? String(d.ai_resets_at) : null,
    coursesRunning: Number(d.courses_running ?? 0), coursesLimit: d.courses_limit == null ? null : Number(d.courses_limit),
    freeEndsAt: d.free_ends_at ? String(d.free_ends_at) : null,
    tools: d.tools && typeof d.tools === 'object' ? Object.fromEntries(Object.entries(d.tools as Row).map(([k, v]) => [k, v === true])) : null,
  };
}

/** 13M-1: the owner's switch. `enabled` false with `offAt` = switched off, it stops at offAt (3 days' warning). */
export interface FreeAdmin extends FreeSettings { students: number; enabled: boolean; offAt: string | null; onNow: boolean }
export async function loadFreeSettings(sb: SupabaseClient): Promise<FreeAdmin> {
  const { data, error } = await sb.rpc('admin_free_get');
  if (error) throw error;
  const d = (data ?? {}) as Row;
  return { ...toFree(d), students: Number(d.students ?? 0), enabled: d.enabled !== false, offAt: d.off_at ? String(d.off_at) : null, onNow: d.on_now !== false };
}
export async function saveFreeSettings(sb: SupabaseClient, f: FreeSettings): Promise<void> {
  const { error } = await sb.rpc('admin_free_save', { p_storage_mb: f.storageMb, p_file_mb: f.fileMb, p_ai_uses: f.aiUses, p_course_limit: f.courses });
  if (error) throw error;
}
/** 13M-1: off → it stops in 3 days (the server's date); on → at once. */
export async function switchFree(sb: SupabaseClient, on: boolean): Promise<string | null> {
  const { data, error } = await sb.rpc('admin_free_switch', { p_on: on });
  if (error) throw error;
  const d = (data ?? {}) as Row;
  return d.off_at ? String(d.off_at) : null;
}
/** 13M-1, one student: true = allowed the free plan, false = withdrawn, null = follows the platform. */
export type FreeOverride = boolean | null;
export async function loadStudentFree(sb: SupabaseClient, student: string): Promise<{ allowed: FreeOverride; state: string; coursesRunning: number }> {
  const { data, error } = await sb.rpc('admin_free_student_get', { p_student: student });
  if (error) throw error;
  const d = (data ?? {}) as Row;
  return { allowed: d.allowed == null ? null : d.allowed === true, state: String(d.state ?? ''), coursesRunning: Number(d.courses_running ?? 0) };
}
export async function saveStudentFree(sb: SupabaseClient, student: string, allowed: FreeOverride, note: string): Promise<void> {
  const { error } = await sb.rpc('admin_free_student', { p_student: student, p_allowed: allowed, p_note: note });
  if (error) throw error;
}
/** The form's numbers (Arabic-Indic digits accepted) → the settings, or which one is wrong. */
export function parseFree(v: { storageMb: string; fileMb: string; aiUses: string; courses: string }): { ok: true; value: FreeSettings } | { ok: false; field: 'storageMb' | 'fileMb' | 'aiUses' | 'courses' } {
  const n = (raw: string): number | null => {
    const s = raw.trim().replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660));
    return /^\d{1,5}$/.test(s) ? Number(s) : null;
  };
  const storageMb = n(v.storageMb); const fileMb = n(v.fileMb); const aiUses = n(v.aiUses); const courses = n(v.courses);
  if (storageMb == null || storageMb < FREE_LIMITS.storage[0] || storageMb > FREE_LIMITS.storage[1]) return { ok: false, field: 'storageMb' };
  if (fileMb == null || fileMb < FREE_LIMITS.file[0] || fileMb > FREE_LIMITS.file[1] || fileMb > storageMb) return { ok: false, field: 'fileMb' };
  if (aiUses == null || aiUses < FREE_LIMITS.ai[0] || aiUses > FREE_LIMITS.ai[1]) return { ok: false, field: 'aiUses' };
  if (courses == null || courses < FREE_LIMITS.courses[0] || courses > FREE_LIMITS.courses[1]) return { ok: false, field: 'courses' };
  return { ok: true, value: { storageMb, fileMb, aiUses, courses } };
}

// ---------------------------------------------------------------- Public website (W-1, W-2, W-6)

export interface PublicPricing {
  aiEnabled: boolean; trialEnabled: boolean; trialDays: number;
  /** 13L: the free plan's limits (the owner's settings) and the paid storage, for the "Free forever" card. 13M-1: `on` = open to new students. */
  free: FreeSettings & { paidStorageMb: number; on: boolean; smallDaily: number; welcomeCoins: number; tools: Record<string, boolean> };
  /** Unified free plan (2026-12-02): the launch offer while it runs (null otherwise). */
  offer: { to: string; days: number; planAr: string; planEn: string; textAr: string; textEn: string } | null;
  /** Phase 13B (Q-143): the plan with the most current paying subscribers (≥ 5, strictly ahead), or null. */
  popularPlanId: string | null;
  plans: Array<{ id: string; nameAr: string; nameEn: string; price: number; durationDays: number; includesAi: boolean; available: boolean }>;
}

/** What a visitor may read: the shown plans (an assistant plan is "coming soon" while it is off) and the trial. */
export async function loadPublicPricing(sb: SupabaseClient): Promise<PublicPricing> {
  const { data, error } = await sb.rpc('public_pricing');
  if (error) throw error;
  const d = (data ?? {}) as Row;
  return {
    aiEnabled: d.ai_enabled === true, trialEnabled: d.trial_enabled === true, trialDays: Number(d.trial_days ?? 7),
    free: { ...toFree((d.free ?? {}) as Row), paidStorageMb: Number(((d.free ?? {}) as Row).paid_storage_mb ?? 1024), on: ((d.free ?? {}) as Row).on !== false,
            smallDaily: Number(((d.free ?? {}) as Row).small_daily ?? 0), welcomeCoins: Number(((d.free ?? {}) as Row).welcome_coins ?? 0),
            tools: Object.fromEntries(Object.entries((((d.free ?? {}) as Row).tools ?? {}) as Row).map(([k, v]) => [k, v === true])) },
    offer: d.offer && typeof d.offer === 'object' ? (() => { const o = d.offer as Row; return { to: String(o.to ?? ''), days: Number(o.days ?? 0), planAr: String(o.plan_ar ?? ''), planEn: String(o.plan_en ?? ''), textAr: String(o.text_ar ?? ''), textEn: String(o.text_en ?? '') }; })() : null,
    popularPlanId: d.popular_plan_id ? String(d.popular_plan_id) : null,
    plans: ((d.plans ?? []) as Row[]).map((x) => ({
      id: String(x.id), nameAr: String(x.name_ar ?? ''), nameEn: String(x.name_en ?? ''), price: Number(x.price ?? 0),
      durationDays: Number(x.duration_days ?? 30), includesAi: x.includes_ai === true, available: x.available !== false,
    })),
  };
}

// ---------------------------------------------------------------- 13K: paying without a chat

/** A way to pay the owner typed in the admin (PalPay, Jawwal Pay, a bank…). Nothing here is invented. */
export interface PayMethod { id: string; nameAr: string; nameEn: string; account: string; holder: string | null; noteAr: string | null; noteEn: string | null; enabled: boolean; sort: number }
export type PayStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export interface PayRequest {
  id: string; studentId: string; planId: string; packId: string | null; coins: number | null; methodName: string; amount: number; code: string | null; reference: string | null; note: string | null;
  receiptPath: string | null; receiptRemoved: boolean; status: PayStatus; rejectReason: string | null; decidedAt: string | null; createdAt: string;
}
export const RECEIPT_BUCKET = 'receipts';
export const RECEIPT_MAX = 5 * 1024 * 1024;
export const RECEIPT_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const REFERENCE_MAX = 80;
export const ACCOUNT_MAX = 80;
export type PayError = 'open' | 'proof' | 'method' | 'plan' | 'receipt' | 'state' | 'forbidden' | 'network';

const toMethod = (r: Row): PayMethod => ({
  id: String(r.id), nameAr: String(r.name_ar ?? ''), nameEn: String(r.name_en ?? ''), account: String(r.account ?? ''),
  holder: r.holder == null ? null : String(r.holder), noteAr: r.note_ar == null ? null : String(r.note_ar), noteEn: r.note_en == null ? null : String(r.note_en),
  enabled: r.enabled !== false, sort: Number(r.sort ?? 0),
});
const toRequest = (r: Row): PayRequest => ({
  id: String(r.id), studentId: String(r.student_id), planId: r.plan_id == null ? '' : String(r.plan_id), packId: r.pack_id == null ? null : String(r.pack_id), coins: r.coins == null ? null : Number(r.coins), methodName: String(r.method_name ?? ''), amount: Number(r.amount ?? 0),
  code: r.code == null ? null : String(r.code), reference: r.reference == null ? null : String(r.reference), note: r.note == null ? null : String(r.note),
  receiptPath: r.receipt_path == null ? null : String(r.receipt_path), receiptRemoved: r.receipt_removed_at != null,
  status: String(r.status) as PayStatus, rejectReason: r.reject_reason == null ? null : String(r.reject_reason),
  decidedAt: r.decided_at == null ? null : String(r.decided_at), createdAt: String(r.created_at),
});
const REQ_COLS = 'id, student_id, plan_id, pack_id, coins, method_name, amount, code, reference, note, receipt_path, receipt_removed_at, status, reject_reason, decided_at, created_at';

/** The database's refusal, as one word for the screen. */
export function payErrorOf(e: unknown): PayError {
  const m = String((e as { message?: unknown })?.message ?? e ?? '');
  if (m.includes('pay:open')) return 'open';
  if (m.includes('invalid:proof')) return 'proof';
  if (m.includes('invalid:method')) return 'method';
  if (m.includes('invalid:plan') || m.includes('invalid:pack')) return 'plan';
  if (m.includes('invalid:receipt') || m.includes('mime') || m.includes('size') || m.includes('Payload')) return 'receipt';
  if (m.includes('forbidden') || m.includes('42501')) return 'forbidden';
  if (m === 'state' || m.includes('55000')) return 'state';
  return 'network';
}

/** A receipt the student picked: the right kind and size, or why not. */
export function receiptProblem(f: { type: string; size: number }): 'type' | 'size' | null {
  if (!RECEIPT_TYPES[f.type]) return 'type';
  if (f.size <= 0 || f.size > RECEIPT_MAX) return 'size';
  return null;
}

/** The enabled methods (a student) or all of them (pricing.manage) — row security decides. */
export async function loadPayMethods(sb: SupabaseClient): Promise<PayMethod[]> {
  const { data, error } = await sb.from('payment_methods').select('id, name_ar, name_en, account, holder, note_ar, note_en, enabled, sort, created_at')
    .order('sort').order('created_at');
  if (error) throw error;
  return ((data ?? []) as Row[]).map(toMethod);
}

export async function savePayMethod(sb: SupabaseClient, id: string | null, m: Omit<PayMethod, 'id'>): Promise<string> {
  const { data, error } = await sb.rpc('admin_payment_method_save', {
    p_id: id, p_name_ar: m.nameAr.trim(), p_name_en: m.nameEn.trim(), p_account: m.account.trim(), p_holder: m.holder?.trim() || null,
    p_note_ar: m.noteAr?.trim() || null, p_note_en: m.noteEn?.trim() || null, p_enabled: m.enabled, p_sort: m.sort,
  });
  if (error) throw error;
  return String(data);
}

/** Her own requests, newest first (row security: only hers). */
export async function loadMyPayRequests(sb: SupabaseClient): Promise<PayRequest[]> {
  const { data, error } = await sb.from('payment_requests').select(REQ_COLS).order('created_at', { ascending: false }).limit(10);
  if (error) throw error;
  return ((data ?? []) as Row[]).map(toRequest);
}

/**
 * «I paid»: the picture goes to her own folder first (`{her id}/{new id}.{ext}`), then the request.
 * A picture whose request failed is removed again, so nothing is left behind.
 */
export async function sendPayRequest(sb: SupabaseClient, v: { planId: string; methodId: string; code: string | null; reference: string; note: string; file: File | null }): Promise<string> {
  let path: string | null = null;
  if (v.file) {
    const { data: s } = await sb.auth.getSession();
    const uid = s.session?.user.id;
    if (!uid) throw new Error('forbidden');
    path = `${uid}/${crypto.randomUUID()}.${RECEIPT_TYPES[v.file.type]}`;
    const up = await sb.storage.from(RECEIPT_BUCKET).upload(path, v.file, { contentType: v.file.type, upsert: false });
    if (up.error) throw up.error;
  }
  const { data, error } = await sb.rpc('my_payment_request', {
    p_plan: v.planId, p_method: v.methodId, p_code: v.code, p_reference: v.reference.trim() || null, p_note: v.note.trim() || null, p_receipt: path,
  });
  if (error) {
    if (path) await sb.storage.from(RECEIPT_BUCKET).remove([path]).catch(() => undefined);
    throw error;
  }
  return String(data);
}

export async function withdrawPayRequest(sb: SupabaseClient, id: string): Promise<void> {
  const { error } = await sb.rpc('my_payment_request_withdraw', { p_id: id });
  if (error) throw error;
}

/** Staff: the requests (waiting first), and a short-lived link to a receipt. */
export async function loadPayRequestsAdmin(sb: SupabaseClient): Promise<PayRequest[]> {
  const { data, error } = await sb.from('payment_requests').select(REQ_COLS).order('created_at', { ascending: false }).limit(300);
  if (error) throw error;
  return ((data ?? []) as Row[]).map(toRequest).sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'));
}
export async function receiptUrl(sb: SupabaseClient, path: string): Promise<string> {
  const { data, error } = await sb.storage.from(RECEIPT_BUCKET).createSignedUrl(path, 300);
  if (error || !data) throw error ?? new Error('network');
  return data.signedUrl;
}
export async function approvePay(sb: SupabaseClient, id: string, note: string): Promise<void> {
  const { error } = await sb.rpc('admin_payment_approve', { p_id: id, p_note: note.trim() || null });
  if (error) throw error;
}
export async function rejectPay(sb: SupabaseClient, id: string, reason: string): Promise<void> {
  const { error } = await sb.rpc('admin_payment_reject', { p_id: id, p_reason: reason.trim() });
  if (error) throw error;
}
/** The owner's decision: receipt pictures are kept a year. The app removes the old objects, then marks them. */
export async function removeOldReceipts(sb: SupabaseClient): Promise<number> {
  const { data, error } = await sb.rpc('admin_receipts_expired');
  if (error) throw error;
  const rows = ((data ?? []) as Row[]).map((r) => ({ id: String(r.id), path: String(r.receipt_path) }));
  if (!rows.length) return 0;
  const rm = await sb.storage.from(RECEIPT_BUCKET).remove(rows.map((r) => r.path));
  if (rm.error) throw rm.error;
  const { data: n, error: e2 } = await sb.rpc('admin_receipts_removed', { p_ids: rows.map((r) => r.id) });
  if (e2) throw e2;
  return Number(n ?? 0);
}

// ------------------------------------------------------------------ 14A: coins (Coins), packs and the owner's cost card

/** A pack of coins the owner sells (bought with a receipt, like a plan). */
export interface CoinPack { id: string; nameAr: string; nameEn: string; coins: number; price: number; currency: string; enabled: boolean; sort: number }
/** Her coins: the plan's monthly allowance (what is left of it) and the extra coins she keeps until spent. */
/** 14A-2: the price keys (owner's list). */
export const COIN_KINDS = ['chat', 'generate', 'photo', 'exam', 'summary', 'small'] as const;
export type CoinKind = (typeof COIN_KINDS)[number];
const pricesOf = (p: Row): Record<CoinKind, number> => Object.fromEntries(COIN_KINDS.map((k) => [k, Number(p[k] ?? 0)])) as Record<CoinKind, number>;
export interface MyCoins { free: boolean; allowance: number; monthLeft: number; extra: number; total: number; resetsAt: string; prices: Record<CoinKind, number>; packs: CoinPack[] }
const toPack = (r: Row): CoinPack => ({
  id: String(r.id), nameAr: String(r.name_ar ?? ''), nameEn: String(r.name_en ?? ''), coins: Number(r.coins ?? 0), price: Number(r.price ?? 0),
  currency: String(r.currency ?? 'ILS'), enabled: r.enabled !== false, sort: Number(r.sort ?? 0),
});
export function parseCoins(r: Row): MyCoins {
  const p = (r.prices ?? {}) as Row;
  return {
    free: r.free === true, allowance: Number(r.allowance ?? 0), monthLeft: Number(r.month_left ?? 0), extra: Number(r.extra ?? 0), total: Number(r.total ?? 0),
    resetsAt: String(r.resets_at ?? ''), prices: pricesOf(p),
    packs: (Array.isArray(r.packs) ? r.packs as Row[] : []).map(toPack),
  };
}
export async function loadMyCoins(sb: SupabaseClient): Promise<MyCoins | null> {
  const { data, error } = await sb.rpc('my_coins');
  if (error) return null; // before coins_14a on the database: no coins shown
  return parseCoins((data ?? {}) as Row);
}

/** «Buy coins»: the same receipt path as a plan (13K), for a pack. */
export async function sendCoinRequest(sb: SupabaseClient, v: { packId: string; methodId: string; reference: string; note: string; file: File | null }): Promise<string> {
  let path: string | null = null;
  if (v.file) {
    const { data: s } = await sb.auth.getSession();
    const uid = s.session?.user.id;
    if (!uid) throw new Error('forbidden');
    path = `${uid}/${crypto.randomUUID()}.${RECEIPT_TYPES[v.file.type]}`;
    const up = await sb.storage.from(RECEIPT_BUCKET).upload(path, v.file, { contentType: v.file.type, upsert: false });
    if (up.error) throw up.error;
  }
  const { data, error } = await sb.rpc('my_coin_request', { p_pack: v.packId, p_method: v.methodId, p_reference: v.reference.trim() || null, p_note: v.note.trim() || null, p_receipt: path });
  if (error) {
    if (path) await sb.storage.from(RECEIPT_BUCKET).remove([path]).catch(() => undefined);
    throw error;
  }
  return String(data);
}

export interface CoinSettings { prices: Record<CoinKind, number>; coinMicros: number; smallFree: number; smallPaid: number; plans: Array<{ id: string; nameAr: string; nameEn: string; includesAi: boolean; coins: number }>; packs: CoinPack[] }
export async function loadCoinSettings(sb: SupabaseClient): Promise<CoinSettings> {
  const { data, error } = await sb.rpc('admin_coins_settings');
  if (error) throw error;
  const r = (data ?? {}) as Row; const p = (r.prices ?? {}) as Row;
  return {
    prices: pricesOf(p), coinMicros: Number(r.coin_micros ?? 10000), smallFree: Number(r.small_free ?? 5), smallPaid: Number(r.small_paid ?? 30),
    plans: (Array.isArray(r.plans) ? r.plans as Row[] : []).map((x) => ({ id: String(x.id), nameAr: String(x.name_ar ?? ''), nameEn: String(x.name_en ?? ''), includesAi: x.includes_ai === true, coins: Number(x.coins ?? 0) })),
    packs: (Array.isArray(r.packs) ? r.packs as Row[] : []).map(toPack),
  };
}
export async function saveCoinSettings(sb: SupabaseClient, prices: CoinSettings['prices'], plans: Record<string, number>, small: { free: number; paid: number }): Promise<void> {
  const { error } = await sb.rpc('admin_coins_settings_set', { p_prices: prices, p_plans: plans, p_small_free: small.free, p_small_paid: small.paid });
  if (error) throw error;
}
export async function saveCoinPack(sb: SupabaseClient, id: string | null, k: Omit<CoinPack, 'id' | 'currency'>): Promise<string> {
  const { data, error } = await sb.rpc('admin_coin_pack_save', { p_id: id, p_name_ar: k.nameAr.trim(), p_name_en: k.nameEn.trim() || k.nameAr.trim(), p_coins: k.coins, p_price: k.price, p_enabled: k.enabled, p_sort: k.sort });
  if (error) throw error;
  return String(data);
}
export async function deleteCoinPack(sb: SupabaseClient, id: string): Promise<void> {
  const { error } = await sb.rpc('admin_coin_pack_delete', { p_id: id });
  if (error) throw error;
}
export interface StudentCoins { allowance: number; monthLeft: number; extra: number; monthSpent: number; granted: number }
export async function loadStudentCoins(sb: SupabaseClient, studentId: string): Promise<StudentCoins | null> {
  const { data, error } = await sb.rpc('admin_student_coins', { p_student: studentId });
  if (error) return null;
  const r = (data ?? {}) as Row;
  return { allowance: Number(r.allowance ?? 0), monthLeft: Number(r.month_left ?? 0), extra: Number(r.extra ?? 0), monthSpent: Number(r.month_spent ?? 0), granted: Number(r.granted ?? 0) };
}
export async function grantCoins(sb: SupabaseClient, studentId: string, coins: number, reason: string): Promise<void> {
  const { error } = await sb.rpc('admin_coins_grant', { p_student: studentId, p_coins: coins, p_reason: reason.trim() });
  if (error) throw error;
}
export interface CostRow { tier: string; nameAr: string | null; nameEn: string | null; students: number; calls: number; micros: number; perStudent: number; coins: number }
export interface AiCosts { since: string; tiers: CostRow[]; models: Array<{ model: string; calls: number; micros: number }> }
export async function loadAiCosts(sb: SupabaseClient): Promise<AiCosts> {
  const { data, error } = await sb.rpc('admin_ai_costs');
  if (error) throw error;
  const r = (data ?? {}) as Row;
  return {
    since: String(r.since ?? ''),
    tiers: (Array.isArray(r.tiers) ? r.tiers as Row[] : []).map((x) => ({ tier: String(x.tier), nameAr: x.name_ar == null ? null : String(x.name_ar), nameEn: x.name_en == null ? null : String(x.name_en),
      students: Number(x.students ?? 0), calls: Number(x.calls ?? 0), micros: Number(x.micros ?? 0), perStudent: Number(x.per_student ?? 0), coins: Number(x.coins ?? 0) })),
    models: (Array.isArray(r.models) ? r.models as Row[] : []).map((x) => ({ model: String(x.model), calls: Number(x.calls ?? 0), micros: Number(x.micros ?? 0) })),
  };
}

/** 14A-3: her own coin history (amounts and the operation's name only), newest first. */
export interface CoinMove { at: string; delta: number; pool: 'month' | 'extra' | string; reason: 'spend' | 'refund' | 'pack' | 'grant' | string; kind: string | null }
export async function loadMyCoinHistory(sb: SupabaseClient, limit = 20): Promise<CoinMove[]> {
  const { data, error } = await sb.rpc('my_coin_history', { p_limit: limit });
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ at: String(r.at), delta: Number(r.delta), pool: String(r.pool), reason: String(r.reason), kind: r.kind == null ? null : String(r.kind) }));
}

/** 14A-3 (P-12): how the assistant addresses her/him: 'm', 'f' or null (not chosen = masculine). */
export type AddressAs = 'm' | 'f' | null;
export async function loadAddressAs(sb: SupabaseClient): Promise<AddressAs> {
  const { data, error } = await sb.rpc('my_address_as');
  if (error) throw error;
  return data === 'f' ? 'f' : data === 'm' ? 'm' : null;
}
export async function saveAddressAs(sb: SupabaseClient, v: AddressAs): Promise<void> {
  const { error } = await sb.rpc('set_my_address_as', { p_as: v });
  if (error) throw error;
}

/** 14A-4 (P-13): the value of one coin in µ$ of our cost (owner; audited). */
export async function saveCoinValue(sb: SupabaseClient, micros: number): Promise<void> {
  const { error } = await sb.rpc('admin_coin_value_set', { p_micros: micros });
  if (error) throw error;
}

/** 14A-4 (item 11): per student, for a month (0 = this one): coins, real cost, calls, paid. Numbers only. */
export interface SpendRow { studentId: string; name: string; email: string; coins: number; costMicros: number; calls: number; paid: number; currency: string }
export async function loadAiSpend(sb: SupabaseClient, month = 0): Promise<SpendRow[]> {
  const { data, error } = await sb.rpc('admin_ai_spend', { p_month: month });
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ studentId: String(r.student_id), name: String(r.name ?? ''), email: String(r.email ?? ''), coins: Number(r.coins ?? 0),
    costMicros: Number(r.cost_micros ?? 0), calls: Number(r.calls ?? 0), paid: Number(r.paid ?? 0), currency: String(r.currency ?? 'ILS') }));
}
