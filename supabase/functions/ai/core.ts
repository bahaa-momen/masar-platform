/**
 * Phase 9B — the AI Edge Function's pure rules (plan docs/phase9-plan.md §9B; D-07 a). No Deno and no
 * network here: unit-tested with Node by tests/product/unit-ai.mjs. The handler (handler.ts) does the
 * calls; index.ts only starts the server.
 */

/** D-07 a: Claude Haiku 5.5 for everything. */
export const MODEL = 'claude-haiku-5-5';
/**
 * Price per token in micro-dollars (Haiku 5.5, prompts up to 100 000 tokens: 0.10 $ in / 0.50 $ out
 * per million — secondary sources, 2026-10; check the official page in the owner's account).
 * A request is kept under MAX_INPUT_TOKENS so the 5× long-prompt price never applies.
 */
export const PRICE = { inPerToken: 0.1, outPerToken: 0.5 } as const;
export const MAX_INPUT_TOKENS = 90000;

/** Micro-dollars for a call, rounded up. */
export function costMicros(inputTokens: number, outputTokens: number): number {
  const i = Math.max(0, Math.floor(inputTokens)); const o = Math.max(0, Math.floor(outputTokens));
  return Math.ceil((i * PRICE.inPerToken * 10 + o * PRICE.outPerToken * 10) / 10);
}

/** A cautious token count for a text before the call (Arabic takes more tokens than English): ½ token a character. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 2) + 16;

/** The upper estimate reserved before a call: the whole prompt plus every output token allowed. */
export const reserveMicros = (promptChars: number, maxOutput: number): number => costMicros(Math.ceil(promptChars / 2) + 64, maxOutput);

/** The sites allowed to call the function from a browser. */
export const ORIGINS = ['https://masar-bahaa.netlify.app', 'https://staging--masar-bahaa.netlify.app', 'http://localhost:3000', 'http://127.0.0.1:3000'];
export function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && ORIGINS.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

/** HTTP status for an error code the database or the handler raises. */
export function statusOf(code: string): number {
  if (code === 'auth') return 401;
  if (code === 'ai:month' || code === 'ai:day' || code === 'ai:budget') return 429;
  if (code === 'ai:off' || code === 'ai:consent' || code === 'ai:readonly' || code === 'forbidden' || code === 'mfa_required') return 403;
  if (code === 'not_configured') return 503;
  if (code === 'provider' || code === 'provider_timeout') return 502;
  if (code.startsWith('invalid')) return 400;
  return 500;
}

/** The known error codes only: anything else from the database becomes 'server' (no internal text leaks). */
const KNOWN = /^(ai:(off|consent|readonly|month|day|budget)|forbidden|mfa_required|invalid:[A-Za-z]+|not_found)$/;
export function pgCode(body: unknown): string {
  const m = typeof body === 'object' && body !== null ? String((body as { message?: unknown }).message ?? '') : '';
  return KNOWN.test(m) ? m : 'server';
}

/** The owner's connection test: the smallest real call. */
export function testRequest(): { model: string; max_tokens: number; messages: Array<{ role: 'user'; content: string }> } {
  return { model: MODEL, max_tokens: 16, messages: [{ role: 'user', content: 'Reply with the single word: ok' }] };
}

/** The text and the token counts of a Messages API answer (missing parts read as empty / 0). */
export function readAnswer(body: unknown): { text: string; inputTokens: number; outputTokens: number } {
  const b = (body ?? {}) as { content?: Array<{ type?: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
  const text = (b.content ?? []).filter((c) => c.type === 'text' && typeof c.text === 'string').map((c) => c.text as string).join('');
  return { text, inputTokens: Number(b.usage?.input_tokens ?? 0) || 0, outputTokens: Number(b.usage?.output_tokens ?? 0) || 0 };
}

/** The provider's error type (e.g. authentication_error for a wrong key), never its message. */
export function providerError(body: unknown): string {
  const t = (body as { error?: { type?: unknown } } | null)?.error?.type;
  return typeof t === 'string' && /^[a-z_]{1,40}$/.test(t) ? t : 'unknown';
}

/**
 * The server keys the function can find. Supabase gives SUPABASE_URL, SUPABASE_ANON_KEY and
 * SUPABASE_SERVICE_ROLE_KEY to every function; the newer SUPABASE_PUBLISHABLE_KEYS /
 * SUPABASE_SECRET_KEYS (JSON objects) are read as a fallback. Nothing here is ever sent to a browser.
 */
export function serverKeys(env: (k: string) => string | undefined): { url: string; anon: string; service: string; ai: string } {
  const json = (k: string): string => {
    const v = env(k);
    if (!v) return '';
    try { const o = JSON.parse(v) as Record<string, string>; return String(o.default ?? Object.values(o)[0] ?? ''); } catch { return ''; }
  };
  return {
    url: (env('SUPABASE_URL') ?? '').replace(/\/+$/, ''),
    anon: env('SUPABASE_ANON_KEY') || json('SUPABASE_PUBLISHABLE_KEYS'),
    service: env('SUPABASE_SERVICE_ROLE_KEY') || json('SUPABASE_SECRET_KEYS'),
    ai: (env('ANTHROPIC_API_KEY') ?? '').trim(),
  };
}

/** Headers for a call with a server key: a legacy JWT key also goes in Authorization; a new sb_secret key only as apikey. */
export function serviceHeaders(key: string): Record<string, string> {
  const h: Record<string, string> = { apikey: key, 'content-type': 'application/json' };
  if (key.startsWith('eyJ')) h.Authorization = `Bearer ${key}`;
  return h;
}
