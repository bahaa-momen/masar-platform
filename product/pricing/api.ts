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
