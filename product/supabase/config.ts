/**
 * Public Supabase settings (safe to ship to the browser by design).
 * The secret key is NEVER read here: it exists only in server code (product/supabase/server.ts)
 * and only in the hosting provider's environment variables.
 */
export const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
export const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';
export const isConfigured = Boolean(supabaseUrl && supabasePublishableKey);
