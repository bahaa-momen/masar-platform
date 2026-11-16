import { b64url, encrypt, newKeyPair, rawOfJwk, vapidHeader } from './webpush.ts';
import { outcome, words, type Due } from './rules.ts';

/**
 * Phase 11E — one run: take what is due (the database records it as sent first, so nothing goes
 * twice), encrypt it for each device, send it, and report each device's answer. Nothing about the
 * student is kept here; the push service sees only an encrypted message and the device's address.
 */
export interface Deps { env: (k: string) => string | undefined; fetch: typeof fetch }
type Row = Due & { student_id: string; key: string; endpoint: string; p256dh: string; auth: string };
const SUBJECT = 'mailto:noreply@masar-bahaa.netlify.app';

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (req.method !== 'POST') return json(405, { error: 'invalid:method' });
  const url = (deps.env('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const service = deps.env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !service) return json(500, { error: 'server' });
  let token = '';
  try { token = String(((await req.json()) as { token?: unknown }).token ?? ''); } catch { /* empty body */ }
  if (!/^[a-f0-9]{40,80}$/.test(token)) return json(401, { error: 'auth' });

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const r = await deps.fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    if (!r.ok) throw new Error(`${fn}:${r.status}`);
    return r.json();
  };

  // the signing keys: made once, on the first run, and kept in the database's private schema
  let keys = await rpc('svc_push_keys', { p_token: token }).catch(() => undefined);
  if (keys === undefined) return json(401, { error: 'auth' });
  if (!keys) {
    const k = await newKeyPair();
    const jwk = { ...k.privateJwk, key_ops: undefined };
    keys = await rpc('svc_push_keys', { p_token: token, p_public: b64url(k.publicRaw), p_private: jwk });
  }
  const signing = { publicKey: String(keys.public), privateJwk: keys.private as JsonWebKey };
  if (b64url(rawOfJwk(signing.privateJwk)) !== signing.publicKey) return json(500, { error: 'keys' });

  const due = await rpc('svc_push_take', { p_token: token }) as Row[];
  let sent = 0, gone = 0, failed = 0;
  for (const d of due) {
    let result: 'ok' | 'gone' | 'failed' = 'failed';
    try {
      const w = words(d);
      const body = await encrypt(new TextEncoder().encode(JSON.stringify(w)), { p256dh: d.p256dh, auth: d.auth });
      const r = await deps.fetch(d.endpoint, {
        method: 'POST',
        headers: { Authorization: await vapidHeader(d.endpoint, signing, SUBJECT), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '43200', Urgency: d.kind === 'lecture_soon' ? 'high' : 'normal' },
        body: body as BodyInit, // a plain byte array; Deno's types want the ArrayBuffer-backed kind
      });
      result = outcome(r.status);
    } catch { result = 'failed'; }
    if (result === 'ok') sent += 1; else if (result === 'gone') gone += 1; else failed += 1;
    await rpc('svc_push_result', { p_token: token, p_endpoint: d.endpoint, p_ok: result === 'ok', p_gone: result === 'gone' }).catch(() => {});
  }
  return json(200, { due: due.length, sent, gone, failed });
}
