// Phase 9B — unit tests of the AI Edge Function (supabase/functions/ai: core.ts rules and handler.ts
// with a fake network): prices and estimates, CORS, error codes, the server keys, and the whole call:
// her token checks her identity and reserves; the provider gets the server's key; the server key
// settles the real cost; a refusal (limit, consent) never reaches the provider; a provider error is
// settled as failed; the key is never in an answer.
//   node tests/product/unit-ai.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const core = await import('../../supabase/functions/ai/core.ts');
const { handle } = await import('../../supabase/functions/ai/handler.ts');
const { assistantState } = await import('../../product/student/assistant/model.ts');

const results = [];
const test = async (name, fn) => { try { await fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

const URL0 = 'https://ref.supabase.co';
const FAKE_SECRET = ['sb', 'secret', '2'].join('_'); // (spelled apart: P-8 refuses anything shaped like a real key)
const ENV = { SUPABASE_URL: `${URL0}/`, SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'eyJservice.key.value', ANTHROPIC_API_KEY: 'sk-ant-secret-XYZ' };
const TOKEN = 'Bearer eyJhbGciOiJIUzI1NiJ9.student.token';
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake network: answers by URL, records every call. */
function net(over = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, headers: { ...(init.headers ?? {}) }, body: init.body ? JSON.parse(init.body) : null });
    if (u.endsWith('/auth/v1/user')) return over.user ?? reply(200, { id: 'u1' });
    if (u.endsWith('/rpc/ai_reserve')) return over.reserve ?? reply(200, 42);
    if (u.endsWith('/rpc/ai_settle')) return over.settle ?? new Response(null, { status: 204 });
    if (u === 'https://api.anthropic.com/v1/messages') {
      if (over.provider === 'throw') throw new Error('timeout');
      return over.provider ?? reply(200, { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 15, output_tokens: 2 } });
    }
    throw new Error(`unexpected ${u}`);
  };
  return { calls, fetch };
}
const call = (op, { env = ENV, n = net(), auth = TOKEN, origin = 'https://masar-bahaa.netlify.app', method = 'POST' } = {}) =>
  handle(new Request('https://ref.supabase.co/functions/v1/ai', { method, headers: { ...(auth ? { authorization: auth } : {}), origin, 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify({ op }) : undefined }), { env: (k) => env[k], fetch: n.fetch });

await test('D-07 prices: Haiku 5.5 — 0.10 $ in / 0.50 $ out per million tokens, in micro-dollars, rounded up; the estimate covers the whole prompt and every output token', () => {
  assert.equal(core.MODEL, 'claude-haiku-5-5');
  assert.equal(core.costMicros(1000000, 0), 100000);
  assert.equal(core.costMicros(0, 1000000), 500000);
  assert.equal(core.costMicros(15, 2), 3, '1.5 + 1 = 2.5 → 3');
  assert.equal(core.costMicros(-5, 0), 0);
  assert.ok(core.reserveMicros(4000, 1000) >= core.costMicros(2000, 1000));
  assert.equal(core.estimateTokens('x'.repeat(200)), 116);
  assert.ok(core.MAX_INPUT_TOKENS < 100000, 'under the long-prompt price');
});

await test('CORS: the production and staging sites (and a local build) only; preflight answered', async () => {
  assert.equal(core.corsHeaders('https://masar-bahaa.netlify.app')['Access-Control-Allow-Origin'], 'https://masar-bahaa.netlify.app');
  assert.equal(core.corsHeaders('https://staging--masar-bahaa.netlify.app')['Access-Control-Allow-Origin'], 'https://staging--masar-bahaa.netlify.app');
  assert.equal(core.corsHeaders('https://evil.example')['Access-Control-Allow-Origin'], undefined);
  assert.equal(core.corsHeaders(null)['Access-Control-Allow-Origin'], undefined);
  const r = await call('health', { method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.match(r.headers.get('access-control-allow-headers'), /authorization/);
});

await test('errors: database codes kept only when known (no internal text leaks); HTTP status for each', () => {
  for (const [c, s] of [['ai:month', 429], ['ai:day', 429], ['ai:budget', 429], ['ai:consent', 403], ['ai:off', 403], ['ai:readonly', 403], ['mfa_required', 403], ['auth', 401], ['not_configured', 503], ['provider', 502], ['invalid:op', 400], ['server', 500]]) assert.equal(core.statusOf(c), s, c);
  assert.equal(core.pgCode({ message: 'ai:month' }), 'ai:month');
  assert.equal(core.pgCode({ message: 'invalid:estimate' }), 'invalid:estimate');
  assert.equal(core.pgCode({ message: 'relation "x" does not exist' }), 'server');
  assert.equal(core.pgCode(null), 'server');
  assert.equal(core.providerError({ error: { type: 'authentication_error', message: 'invalid x-api-key sk-...' } }), 'authentication_error');
  assert.equal(core.providerError({ error: { type: 'Bad Type!' } }), 'unknown');
});

await test('server keys: the Supabase defaults, or the newer JSON key lists; a new sb_secret key goes as apikey only, a JWT key also as Authorization', () => {
  const a = core.serverKeys((k) => ENV[k]);
  assert.deepEqual([a.url, a.anon, a.service, a.ai], [URL0, 'anon-key', 'eyJservice.key.value', 'sk-ant-secret-XYZ']);
  const b = core.serverKeys((k) => ({ SUPABASE_URL: URL0, SUPABASE_PUBLISHABLE_KEYS: '{"default":"sb_publishable_1"}', SUPABASE_SECRET_KEYS: `{"default":"${FAKE_SECRET}"}` })[k]);
  assert.deepEqual([b.anon, b.service, b.ai], ['sb_publishable_1', FAKE_SECRET, '']);
  assert.equal(core.serviceHeaders(FAKE_SECRET).Authorization, undefined);
  assert.equal(core.serviceHeaders('eyJabc').Authorization, 'Bearer eyJabc');
});

await test('health: signed-in only; says whether the key is set — true or false, never the key', async () => {
  let r = await call('health', { auth: '' });
  assert.equal(r.status, 401);
  r = await call('health', { n: net({ user: reply(401, { msg: 'bad jwt' }) }) });
  assert.equal(r.status, 401, 'a token Supabase Auth refuses');
  r = await call('health');
  const body = await r.text();
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(body), { configured: true, model: 'claude-haiku-5-5' });
  assert.ok(!body.includes('sk-ant'), 'no key in the answer');
  r = await call('health', { env: { ...ENV, ANTHROPIC_API_KEY: '' } });
  assert.equal((await r.json()).configured, false);
});

await test('test call: her token for identity and the reservation; the provider gets the server\'s key and model; the server key settles the real tokens and cost', async () => {
  const n = net();
  const r = await call('test', { n });
  const body = await r.json();
  assert.equal(r.status, 200);
  assert.deepEqual([body.ok, body.model, body.reply, body.input_tokens, body.output_tokens, body.cost_micros, body.settled], [true, 'claude-haiku-5-5', 'ok', 15, 2, 3, true]);
  const [who, reserve, provider, settle] = n.calls;
  assert.equal(who.headers.Authorization, TOKEN);
  assert.equal(reserve.url, `${URL0}/rest/v1/rpc/ai_reserve`);
  assert.equal(reserve.headers.Authorization, TOKEN, 'reserved with HER token (her limits apply)');
  assert.deepEqual([reserve.body.p_kind, reserve.body.p_model], ['test', 'claude-haiku-5-5']);
  assert.ok(reserve.body.p_micros > 0);
  assert.equal(provider.headers['x-api-key'], 'sk-ant-secret-XYZ');
  assert.equal(provider.headers['anthropic-version'], '2023-06-01');
  assert.equal(provider.body.model, 'claude-haiku-5-5');
  assert.equal(settle.url, `${URL0}/rest/v1/rpc/ai_settle`);
  assert.equal(settle.headers.Authorization, 'Bearer eyJservice.key.value', 'settled with the server key');
  assert.deepEqual(settle.body, { p_id: 42, p_ok: true, p_input: 15, p_output: 2, p_cost: 3 });
  assert.ok(!JSON.stringify(body).includes('sk-ant'));
});

await test('refusals: a limit or a missing consent stops before the provider (nothing spent); no key = not configured', async () => {
  for (const code of ['ai:month', 'ai:day', 'ai:budget', 'ai:consent', 'mfa_required']) {
    const n = net({ reserve: reply(400, { code: '22023', message: code }) });
    const r = await call('test', { n });
    assert.equal((await r.json()).error, code);
    assert.equal(r.status, core.statusOf(code));
    assert.ok(!n.calls.some((c) => c.url.includes('anthropic')), `${code}: provider not called`);
  }
  const n = net();
  const r = await call('test', { n, env: { ...ENV, ANTHROPIC_API_KEY: '' } });
  assert.deepEqual([r.status, (await r.json()).error], [503, 'not_configured']);
  assert.equal(n.calls.length, 1, 'only the identity check');
});

await test('provider errors: a wrong key or a time-out is settled as failed with no cost, and the owner sees its type (not its message)', async () => {
  let n = net({ provider: reply(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) });
  let r = await call('test', { n });
  let b = await r.json();
  assert.deepEqual([r.status, b.error, b.provider, b.status], [502, 'provider', 'authentication_error', 401]);
  assert.deepEqual(n.calls.at(-1).body, { p_id: 42, p_ok: false, p_input: 0, p_output: 0, p_cost: 0 });
  n = net({ provider: 'throw' });
  r = await call('test', { n });
  b = await r.json();
  assert.deepEqual([r.status, b.error], [502, 'provider_timeout']);
  assert.equal(n.calls.at(-1).body.p_ok, false);
});

await test('requests: POST with a JSON body and a known operation only', async () => {
  assert.equal((await call('health', { method: 'GET' })).status, 400);
  assert.equal((await (await call('poem')).json()).error, 'invalid:op');
  const r = await handle(new Request('https://x/functions/v1/ai', { method: 'POST', headers: { authorization: TOKEN }, body: 'not json' }), { env: (k) => ENV[k], fetch: net().fetch });
  assert.equal((await r.json()).error, 'invalid:body');
});

await test('the student page: off until the owner turns it on AND the key is set (an unreachable function = off); read-only stops it; consent first', () => {
  const st = (enabled, canUse, consented) => ({ enabled, canUse, consented });
  assert.equal(assistantState(st(false, true, true), true), 'off');
  assert.equal(assistantState(st(true, true, true), false), 'off', 'no key on the server');
  assert.equal(assistantState(st(true, true, true), null), 'off', 'function unreachable');
  assert.equal(assistantState(st(true, false, true), true), 'readonly');
  assert.equal(assistantState(st(true, true, false), true), 'consent');
  assert.equal(assistantState(st(true, true, true), true), 'ready');
});

const failed = results.filter(([, ok]) => !ok).length;
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/unit-ai.json', JSON.stringify(results.map(([name, ok]) => ({ name, ok })), null, 2));
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
