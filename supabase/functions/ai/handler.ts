import {
  MAX_SOURCE_CHARS, MODEL, corsHeaders, costMicros, generateRequest, jsonOf, parseCards, parseQuestions, parseSummary, pgCode, providerError,
  readAnswer, readGenerate, reserveMicros, serverKeys, serviceHeaders, sourceText, statusOf, testRequest,
} from './core.ts';

/**
 * Phase 9B/9C — the AI Edge Function (plan docs/phase9-plan.md). One POST endpoint, `{ op }`:
 *   health   — any signed-in user: is the provider key set (true/false — never the key)?
 *   test     — the owner's connection test (settings.manage + AAL2, checked by the database).
 *   generate — 9C: a DRAFT of cards, practice questions or a summary from ONE of her files (the pages
 *              she chose; C-7 a: only the file she picked) or one of her lectures (its notes). Her
 *              source is read WITH HER TOKEN (RLS: only her own, only while she may read). Nothing
 *              is stored here: the draft goes back to her browser; she reviews it and saves (Q-70 a).
 * Every call to the provider: her identity is checked with her own token; the database reserves the
 * upper estimate WITH HER TOKEN (her limits, consent and subscription apply — ai_reserve); the
 * provider is called with the server's key; the real tokens and cost are settled with the server key
 * (ai_settle is the service role's only). No prompt or answer is stored.
 */
export interface Deps { env: (k: string) => string | undefined; fetch: typeof fetch }

const ANTHROPIC = 'https://api.anthropic.com/v1/messages';
type Req = { model: string; max_tokens: number; system?: string; messages: Array<{ role: 'user'; content: string }> };

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const cors = corsHeaders(req.headers.get('origin'));
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });
  const fail = (code: string, extra: Record<string, unknown> = {}) => json(statusOf(code), { error: code, ...extra });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return fail('invalid:method');

  const k = serverKeys(deps.env);
  if (!k.url || !k.anon) return fail('server');
  const auth = req.headers.get('authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9._-]{20,}$/.test(auth)) return fail('auth');
  let body: Record<string, unknown>;
  try { body = await req.json() as Record<string, unknown>; } catch { return fail('invalid:body'); }
  const op = typeof body?.op === 'string' ? body.op : '';

  // who is calling (her own token, checked by Supabase Auth)
  const who = await deps.fetch(`${k.url}/auth/v1/user`, { headers: { apikey: k.anon, Authorization: auth } }).catch(() => null);
  if (!who || !who.ok) return fail('auth');
  const asHer = { apikey: k.anon, Authorization: auth };

  if (op === 'health') return json(200, { configured: k.ai.length > 0 && k.service.length > 0, model: MODEL });
  if (op !== 'test' && op !== 'generate') return fail('invalid:op');
  if (!k.ai || !k.service) return fail('not_configured');

  /** Reserve (her token) → provider (server key) → settle (server key). Returns the answer's text, or an error Response. */
  async function callAi(kind: 'test' | 'generate' | 'summary', request: Req): Promise<{ text: string; inputTokens: number; outputTokens: number; cost: number } | Response> {
    const estimate = reserveMicros((request.system ?? '').length + JSON.stringify(request.messages).length, request.max_tokens);
    const res = await deps.fetch(`${k.url}/rest/v1/rpc/ai_reserve`, {
      method: 'POST', headers: { ...asHer, 'content-type': 'application/json' },
      body: JSON.stringify({ p_kind: kind, p_micros: estimate, p_model: MODEL }),
    }).catch(() => null);
    if (!res) return fail('server');
    if (!res.ok) return fail(pgCode(await res.json().catch(() => null)));
    const id = Number(await res.json());
    const settle = (ok: boolean, input: number, output: number, cost: number) => deps.fetch(`${k.url}/rest/v1/rpc/ai_settle`, {
      method: 'POST', headers: serviceHeaders(k.service),
      body: JSON.stringify({ p_id: id, p_ok: ok, p_input: input, p_output: output, p_cost: cost }),
    }).catch(() => null);
    let answer: Response | null = null;
    let timedOut = false;
    try {
      answer = await deps.fetch(ANTHROPIC, {
        method: 'POST',
        headers: { 'x-api-key': k.ai, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(request), signal: AbortSignal.timeout(120000),
      });
    } catch { timedOut = true; }
    if (!answer || !answer.ok) {
      const type = answer ? providerError(await answer.json().catch(() => null)) : 'timeout';
      await settle(false, 0, 0, 0);
      return fail(timedOut ? 'provider_timeout' : 'provider', { provider: type, status: answer?.status ?? 0 });
    }
    const a = readAnswer(await answer.json().catch(() => null));
    const cost = costMicros(a.inputTokens, a.outputTokens);
    await settle(true, a.inputTokens, a.outputTokens, cost);
    return { text: a.text, inputTokens: a.inputTokens, outputTokens: a.outputTokens, cost };
  }

  if (op === 'test') {
    const r = await callAi('test', testRequest());
    if (r instanceof Response) return r;
    return json(200, { ok: true, model: MODEL, reply: r.text.slice(0, 200), input_tokens: r.inputTokens, output_tokens: r.outputTokens, cost_micros: r.cost, settled: true });
  }

  // ---------------------------------------------------------------- generate (9C)
  const g = readGenerate(body);
  if (!g) return fail('invalid:request');
  const get = async (path: string): Promise<Record<string, unknown>[] | null> => {
    const r = await deps.fetch(`${k.url}/rest/v1/${path}`, { headers: asHer }).catch(() => null);
    if (!r || !r.ok) return null;
    const rows = await r.json().catch(() => null);
    return Array.isArray(rows) ? rows as Record<string, unknown>[] : null;
  };
  let title = '';
  let text = '';
  let range = { from: 1, to: 1 };
  if (g.source.kind === 'file') {
    const [t, f] = await Promise.all([
      get(`file_texts?select=pages,status&file_id=eq.${g.source.id}`),
      get(`files?select=name&id=eq.${g.source.id}`),
    ]);
    if (!t || !f) return fail('server');
    if (!f.length) return fail('not_found');
    const row = t[0];
    if (!row || row.status !== 'ok' || !Array.isArray(row.pages)) return fail('invalid:noText');
    const s = sourceText(row.pages as string[], g.source.from, g.source.to);
    title = String(f[0].name ?? ''); text = s.text; range = { from: s.from, to: s.to };
  } else {
    const l = await get(`lectures?select=title,notes&id=eq.${g.source.id}`);
    if (!l) return fail('server');
    if (!l.length) return fail('not_found');
    title = String(l[0].title ?? ''); text = String(l[0].notes ?? '').trim();
  }
  if (!text.trim()) return fail('invalid:noText');
  if (text.length > MAX_SOURCE_CHARS) return fail('invalid:tooLong', { max_chars: MAX_SOURCE_CHARS, chars: text.length });

  const r = await callAi(g.what === 'summary' ? 'summary' : 'generate', generateRequest(g.what, text, g.count, title));
  if (r instanceof Response) return r;
  const o = jsonOf(r.text);
  const lecture = g.source.kind === 'lecture';
  const from = lecture ? 0 : range.from; const to = lecture ? 0 : range.to;
  const base = { what: g.what, source: { ...g.source, title, ...(lecture ? {} : range) }, cost_micros: r.cost, model: MODEL };
  if (g.what === 'cards') {
    const items = parseCards(o, g.count, from, to);
    return items.length ? json(200, { ...base, items }) : fail('provider_format');
  }
  if (g.what === 'questions') {
    const items = parseQuestions(o, g.count, from, to);
    return items.length ? json(200, { ...base, items }) : fail('provider_format');
  }
  const s = parseSummary(o, title);
  return s ? json(200, { ...base, summary: s }) : fail('provider_format');
}
