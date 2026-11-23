import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Phase 13B — students' public reviews (Q-84 amended, Q-135 a, Q-136 b). The database decides who may
 * write (an active paying subscriber, 7 days after her first activation) and what visitors see.
 */
type Row = Record<string, unknown>;

export type Eligibility = { status: 'ok' } | { status: 'not_active' } | { status: 'trial' } | { status: 'too_early'; from: string };
export interface MyReview {
  eligibility: Eligibility;
  firstName: string;
  review: { rating: number; body: string; showName: boolean; university: string; hidden: boolean } | null;
}
export interface PublicReview { name: string | null; university: string | null; rating: number; body: string; at: string }
export interface PublicReviews { count: number; average: number | null; items: PublicReview[] }
export interface AdminReview { id: string; student: string; name: string; showName: boolean; university: string; rating: number; body: string; hidden: boolean; at: string }

export class ReviewError extends Error {
  constructor(public code: 'too_early' | 'trial' | 'not_active' | 'invalid' | 'network' | 'forbidden') { super(code); }
}
const toError = (e: { code?: string; message?: string } | null | undefined): ReviewError => {
  const m = `${e?.message ?? ''}`;
  if (m.includes('review:too_early')) return new ReviewError('too_early');
  if (m.includes('review:trial')) return new ReviewError('trial');
  if (m.includes('review:not_active')) return new ReviewError('not_active');
  if (e?.code === '23514' || e?.code === '22001') return new ReviewError('invalid');
  if (e?.code === '42501' || /forbidden|mfa_required/.test(m)) return new ReviewError('forbidden');
  return new ReviewError('network');
};
async function rpc(sb: SupabaseClient, fn: string, args?: Row): Promise<unknown> {
  let res;
  try { res = await sb.rpc(fn, args); } catch { throw new ReviewError('network'); }
  if (res.error) throw toError(res.error);
  return res.data;
}

export async function loadMyReview(sb: SupabaseClient): Promise<MyReview> {
  const d = (await rpc(sb, 'my_review') ?? {}) as Row;
  const e = (d.eligibility ?? {}) as Row;
  const r = d.review as Row | null;
  return {
    eligibility: e.status === 'too_early' ? { status: 'too_early', from: String(e.from) } : { status: (['ok', 'trial', 'not_active'].includes(String(e.status)) ? e.status : 'not_active') as 'ok' },
    firstName: String(d.first_name ?? ''),
    review: r ? { rating: Number(r.rating), body: String(r.body ?? ''), showName: r.show_name !== false, university: String(r.university ?? ''), hidden: r.hidden === true } : null,
  };
}
export async function saveReview(sb: SupabaseClient, r: { rating: number; body: string; showName: boolean; university: string }): Promise<void> {
  await rpc(sb, 'review_save', { p_rating: r.rating, p_body: r.body, p_show_name: r.showName, p_university: r.university });
}
export async function deleteReview(sb: SupabaseClient): Promise<void> { await rpc(sb, 'review_delete'); }

export async function loadPublicReviews(sb: SupabaseClient): Promise<PublicReviews> {
  const d = (await rpc(sb, 'public_reviews') ?? {}) as Row;
  return {
    count: Number(d.count ?? 0), average: d.average == null ? null : Number(d.average),
    items: ((d.items ?? []) as Row[]).map((x) => ({
      name: x.name ? String(x.name) : null, university: x.university ? String(x.university) : null,
      rating: Number(x.rating), body: String(x.body ?? ''), at: String(x.at),
    })),
  };
}

export async function loadAdminReviews(sb: SupabaseClient): Promise<AdminReview[]> {
  return ((await rpc(sb, 'admin_reviews') ?? []) as Row[]).map((x) => ({
    id: String(x.id), student: String(x.student), name: String(x.name ?? ''), showName: x.show_name !== false, university: String(x.university ?? ''),
    rating: Number(x.rating), body: String(x.body ?? ''), hidden: x.hidden === true, at: String(x.at),
  }));
}
export async function setReviewHidden(sb: SupabaseClient, id: string, hidden: boolean): Promise<void> {
  await rpc(sb, 'admin_review_hide', { p_id: id, p_hidden: hidden });
}

/** The stars as text for screen readers and the visible row (★ filled, ☆ empty). */
export const starsText = (n: number): string => '★'.repeat(Math.max(0, Math.min(5, n))) + '☆'.repeat(5 - Math.max(0, Math.min(5, n)));
