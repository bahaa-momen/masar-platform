import { MODEL, corsHeaders, costMicros, pgCode, providerError, readAnswer, reserveMicros, serverKeys, serviceHeaders, statusOf, testRequest } from './core.ts';

/**
 * Phase 9B — the AI Edge Function (plan docs/phase9-plan.md §9B). One POST endpoint, `{ op }`:
 *   health — any signed-in user: is the provider key set (true/false — never the key)?
 *   test   — the owner's connection test (settings.manage + AAL2, checked by the database).
 * Every call to the provider: the caller's identity is checked with her own token; the database
 * reserves the upper estimate WITH HER TOKEN (so her limits, consent and subscription apply —
 * ai_reserve); the provider is called with the server's key; the real tokens and cost are settled
 * with the server key (ai_settle is the service role's only). No prompt or answer is stored here.
 * 9C and 9D add their operations to this same path.
 */
export interface Deps { env: (k: string) => string | undefined; fetch: typeof fetch }

const ANTHROPIC = 'https://api.anthropic.com/v1/messages';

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
  let body: { op?: unknown };
  try { body = await req.json() as { op?: unknown }; } catch { return fail('invalid:body'); }
  const op = typeof body?.op === 'string' ? body.op : '';

  // who is calling (her own token, checked by Supabase Auth)
  const who = await deps.fetch(`${k.url}/auth/v1/user`, { headers: { apikey: k.anon, Authorization: auth } }).catch(() => null);
  if (!who || !who.ok) return fail('auth');

  if (op === 'health') return json(200, { configured: k.ai.length > 0 && k.service.length > 0, model: MODEL });
  if (op !== 'test') return fail('invalid:op');
  if (!k.ai || !k.service) return fail('not_configured');

  const request = testRequest();
  const estimate = reserveMicros(JSON.stringify(request.messages).length, request.max_tokens);
  const res = await deps.fetch(`${k.url}/rest/v1/rpc/ai_reserve`, {
    method: 'POST', headers: { apikey: k.anon, Authorization: auth, 'content-type': 'application/json' },
    body: JSON.stringify({ p_kind: 'test', p_micros: estimate, p_model: MODEL }),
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
      body: JSON.stringify(request), signal: AbortSignal.timeout(60000),
    });
  } catch { timedOut = true; }
  if (!answer || !answer.ok) {
    const type = answer ? providerError(await answer.json().catch(() => null)) : 'timeout';
    await settle(false, 0, 0, 0);
    return fail(timedOut ? 'provider_timeout' : 'provider', { provider: type, status: answer?.status ?? 0 });
  }
  const a = readAnswer(await answer.json().catch(() => null));
  const cost = costMicros(a.inputTokens, a.outputTokens);
  const settled = await settle(true, a.inputTokens, a.outputTokens, cost);
  return json(200, { ok: true, model: MODEL, reply: a.text.slice(0, 200), input_tokens: a.inputTokens, output_tokens: a.outputTokens, cost_micros: cost, settled: Boolean(settled?.ok) });
}
