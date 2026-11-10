import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { callerClient, serviceClient } from '../supabase/server';

/**
 * Shared steps of the admin API routes:
 * 1. read the caller's access token (Authorization: Bearer …);
 * 2. check the permission WITH THE CALLER'S OWN SESSION (admin_assert: active staff + AAL2 + key);
 * 3. only then hand out the service client (secret key) for the auth-admin step.
 * Errors are the same stable codes as the database functions.
 */
export type Guarded = { ok: true; actorId: string; caller: SupabaseClient; service: SupabaseClient } | { ok: false; status: number; error: string };

export async function guard(req: Request, perm: string): Promise<Guarded> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return { ok: false, status: 401, error: 'forbidden' };
  const caller = callerClient(token);
  const { data: user, error: userError } = await caller.auth.getUser(token);
  if (userError || !user.user) return { ok: false, status: 401, error: 'forbidden' };
  const { error } = await caller.rpc('admin_assert', { p_perm: perm });
  if (error) return { ok: false, status: 403, error: error.message.split(':')[0] === 'mfa_required' ? 'mfa_required' : 'forbidden' };
  const service = serviceClient();
  if (!service) return { ok: false, status: 503, error: 'not_configured' };
  return { ok: true, actorId: user.user.id, caller, service };
}

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function body(req: Request): Promise<Record<string, unknown>> {
  try { return (await req.json()) as Record<string, unknown>; } catch { return {}; }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const cleanEmail = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return EMAIL_RE.test(s) && s.length <= 254 ? s : null;
};

/** Where invitation links land (the site's own callback page). */
export function inviteRedirect(req: Request): string {
  const site = process.env.URL || process.env.SITE_URL || new URL(req.url).origin; // URL = Netlify's main site address
  return `${site.replace(/\/$/, '')}/auth/callback?next=reset-password`;
}

/** Invites by e-mail (creates the auth user; the database trigger creates the pending profile). */
export async function invite(service: SupabaseClient, req: Request, email: string, name: string, phone: string | null): Promise<{ userId: string } | { error: string }> {
  const { data, error } = await service.auth.admin.inviteUserByEmail(email, {
    data: { display_name: name, whatsapp: phone, language: 'ar' },
    redirectTo: inviteRedirect(req),
  });
  if (error || !data.user) {
    const msg = (error?.message ?? '').toLowerCase();
    return { error: msg.includes('already') || (error as { code?: string } | null)?.code === 'email_exists' ? 'duplicate:email' : 'state' };
  }
  return { userId: data.user.id };
}
