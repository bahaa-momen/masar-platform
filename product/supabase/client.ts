import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabasePublishableKey, supabaseUrl } from './config';

/**
 * The single browser client. This is the ONLY file allowed to create a session
 * cookie (static check P-4): @supabase/ssr keeps the session in a first-party cookie
 * instead of localStorage, so nothing else in the app stores data in the browser.
 */
let client: SupabaseClient | null = null;
// Phase 12C (Q-127 a): while the owner views a student's pages, every page gets a READ-ONLY client that serves
// only the rows of her access window (product/viewas/readonlyClient.ts). Cleared when the view ends.
let override: SupabaseClient | null = null;
export function setClientOverride(c: SupabaseClient | null): void { override = c; }

export function browserClient(): SupabaseClient {
  if (override) return override;
  if (!client) {
    client = createBrowserClient(supabaseUrl, supabasePublishableKey, {
      cookieOptions: { sameSite: 'lax', secure: typeof location !== 'undefined' && location.protocol === 'https:', path: '/' },
    });
  }
  return client;
}
