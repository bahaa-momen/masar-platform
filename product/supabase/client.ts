import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabasePublishableKey, supabaseUrl } from './config';

/**
 * The single browser client. This is the ONLY file allowed to create a session
 * cookie (static check P-4): @supabase/ssr keeps the session in a first-party cookie
 * instead of localStorage, so nothing else in the app stores data in the browser.
 */
let client: SupabaseClient | null = null;

export function browserClient(): SupabaseClient {
  if (!client) {
    client = createBrowserClient(supabaseUrl, supabasePublishableKey, {
      cookieOptions: { sameSite: 'lax', secure: typeof location !== 'undefined' && location.protocol === 'https:', path: '/' },
    });
  }
  return client;
}
