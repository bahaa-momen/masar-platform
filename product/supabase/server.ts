import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabasePublishableKey, supabaseUrl } from './config';

/**
 * Server-only clients for the API routes (app/api/**). Never imported by browser code:
 * the `server-only` import makes the build fail if a client component pulls this file in.
 */
const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } } as const;

/** Acts as the caller: their own access token, so RLS, AAL2 and permission checks apply to them. */
export function callerClient(accessToken: string): SupabaseClient {
  return createClient(supabaseUrl, supabasePublishableKey, {
    ...noSession,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/** Uses the secret key (Netlify environment variable). Only for auth-admin steps and svc_* functions. */
export function serviceClient(): SupabaseClient | null {
  const key = process.env.SUPABASE_SECRET_KEY ?? '';
  if (!supabaseUrl || !key) return null;
  return createClient(supabaseUrl, key, noSession);
}
