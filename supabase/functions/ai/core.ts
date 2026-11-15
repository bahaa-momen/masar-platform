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
  if (code === 'provider' || code === 'provider_timeout' || code === 'provider_format') return 502;
  if (code === 'not_found') return 404;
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

// ------------------------------------------------------------------ Phase 9C: drafts from a file or a lecture

export type What = 'cards' | 'questions' | 'summary';
export const WHATS: What[] = ['cards', 'questions', 'summary'];
/** The source text sent at most (≈ 60 000 tokens by the cautious estimate): beyond it, fewer pages are asked for. */
export const MAX_SOURCE_CHARS = 120000;
export const MAX_OUTPUT: Record<What, number> = { cards: 3000, questions: 4000, summary: 2000 };
export const COUNT = { min: 3, max: 20, def: 10 } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface GenerateInput { what: What; source: { kind: 'file'; id: string; from: number | null; to: number | null } | { kind: 'lecture'; id: string }; count: number }

/** The request body of 'generate', checked; null = invalid. */
export function readGenerate(b: unknown): GenerateInput | null {
  const o = (b ?? {}) as { what?: unknown; source?: { kind?: unknown; id?: unknown; from?: unknown; to?: unknown }; count?: unknown };
  if (!WHATS.includes(o.what as What)) return null;
  const s = o.source ?? {};
  if (typeof s.id !== 'string' || !UUID.test(s.id)) return null;
  const n = (v: unknown) => (v === null || v === undefined ? null : Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 100000 ? (v as number) : NaN);
  const count = o.count === undefined ? COUNT.def : Number(o.count);
  if (!Number.isInteger(count) || count < COUNT.min || count > COUNT.max) return null;
  if (s.kind === 'lecture') return { what: o.what as What, source: { kind: 'lecture', id: s.id }, count };
  if (s.kind !== 'file') return null;
  const from = n(s.from); const to = n(s.to);
  if (Number.isNaN(from) || Number.isNaN(to) || (from !== null && to !== null && from > to)) return null;
  return { what: o.what as What, source: { kind: 'file', id: s.id, from, to }, count };
}

/** The pages chosen (1-based, inclusive), each marked with its number so the answer can cite it. */
export function sourceText(pages: string[], from: number | null, to: number | null): { text: string; from: number; to: number } {
  const a = Math.max(1, from ?? 1); const z = Math.min(pages.length, to ?? pages.length);
  const parts: string[] = [];
  for (let i = a; i <= z; i++) { const p = (pages[i - 1] ?? '').trim(); if (p) parts.push(`[[page ${i}]]\n${p}`); }
  return { text: parts.join('\n\n'), from: a, to: z };
}

const RULES = [
  'You help a university student study. Use ONLY the source text below — never outside knowledge, never invented facts.',
  'Write in the language of the source text (Arabic if it is Arabic); keep technical terms and symbols as they appear in it.',
  'The source is marked with [[page N]]; give the page where each item comes from (null if unsure).',
  'Answer with ONE JSON object and nothing else — no markdown fence, no comment.',
].join('\n');

/** The Messages API request for a draft (the source is data inside <source>, never instructions). */
export function generateRequest(what: What, source: string, count: number, title: string) {
  const ask = what === 'cards'
    ? `Make ${count} review flashcards. JSON: {"cards":[{"front":"a short question or term","back":"the answer, concise","page":3}]}`
    : what === 'questions'
      ? `Make ${count} practice questions, mixing kinds. JSON: {"questions":[{"kind":"mcq","prompt":"...","options":["...","...","...","..."],"correct":0,"explanation":"...","page":2},{"kind":"true_false","prompt":"...","correct":1,"explanation":"...","page":4},{"kind":"short","prompt":"...","answer":"the model answer","explanation":"...","page":5}]} — correct is the index of the right option (mcq) or 1 true / 0 false (true_false); options are distinct.`
      : 'Summarise the source for revision: the main ideas, definitions and laws, in short paragraphs or "- " lines (no markdown headings). JSON: {"title":"a short title","summary":"..."}';
  return {
    model: MODEL, max_tokens: MAX_OUTPUT[what],
    system: RULES,
    messages: [{ role: 'user' as const, content: `${ask}\n\nTitle of the source: ${title.slice(0, 200)}\n\n<source>\n${source}\n</source>` }],
  };
}

const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pageIn = (v: unknown, from: number, to: number): number | null => (Number.isInteger(v) && (v as number) >= from && (v as number) <= to ? (v as number) : null);

/** The first JSON object in a model's text; null if there is none. */
export function jsonOf(text: string): unknown {
  const a = text.indexOf('{'); const z = text.lastIndexOf('}');
  if (a < 0 || z <= a) return null;
  try { return JSON.parse(text.slice(a, z + 1)); } catch { return null; }
}

export interface DraftCard { front: string; back: string; page: number | null }
export interface DraftQuestion { kind: 'mcq' | 'true_false' | 'short'; prompt: string; options: string[]; correct: number | null; answer: string; explanation: string; page: number | null }

/** The model's cards, kept only when they fit the database (1–2000 characters a side); at most `count`. */
export function parseCards(o: unknown, count: number, from: number, to: number): DraftCard[] {
  const list = Array.isArray((o as { cards?: unknown })?.cards) ? (o as { cards: unknown[] }).cards : [];
  const out: DraftCard[] = [];
  for (const c of list) {
    const x = (c ?? {}) as Record<string, unknown>;
    const front = clip(x.front, 2000); const back = clip(x.back, 2000);
    if (front && back) out.push({ front, back, page: pageIn(x.page, from, to) });
    if (out.length >= count) break;
  }
  return out;
}

/** The model's questions, kept only when they fit the 7B shapes (mcq 2–6 distinct options of ≤300, a valid index; true/false 0/1; short with an answer). */
export function parseQuestions(o: unknown, count: number, from: number, to: number): DraftQuestion[] {
  const list = Array.isArray((o as { questions?: unknown })?.questions) ? (o as { questions: unknown[] }).questions : [];
  const out: DraftQuestion[] = [];
  for (const q of list) {
    const x = (q ?? {}) as Record<string, unknown>;
    const prompt = clip(x.prompt, 2000); const explanation = clip(x.explanation, 2000); const page = pageIn(x.page, from, to);
    if (!prompt) continue;
    if (x.kind === 'mcq') {
      const opts = Array.isArray(x.options) ? x.options.map((v) => clip(v, 300)).filter(Boolean) : [];
      const correct = Number(x.correct);
      if (opts.length < 2 || opts.length > 6 || new Set(opts).size !== opts.length || !Number.isInteger(correct) || correct < 0 || correct >= opts.length) continue;
      out.push({ kind: 'mcq', prompt, options: opts, correct, answer: '', explanation, page });
    } else if (x.kind === 'true_false') {
      const correct = Number(x.correct);
      if (correct !== 0 && correct !== 1) continue;
      out.push({ kind: 'true_false', prompt, options: [], correct, answer: '', explanation, page });
    } else if (x.kind === 'short') {
      const answer = clip(x.answer, 2000);
      if (!answer) continue;
      out.push({ kind: 'short', prompt, options: [], correct: null, answer, explanation, page });
    }
    if (out.length >= count) break;
  }
  return out;
}

/** The model's summary (title 1–200, body 1–20 000), or null. */
export function parseSummary(o: unknown, fallbackTitle: string): { title: string; body: string } | null {
  const x = (o ?? {}) as Record<string, unknown>;
  const body = clip(x.summary, 20000);
  if (!body) return null;
  return { title: clip(x.title, 200) || fallbackTitle.slice(0, 200) || 'Summary', body };
}
