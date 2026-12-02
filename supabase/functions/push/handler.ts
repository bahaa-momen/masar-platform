import { b64url, encrypt, newKeyPair, rawOfJwk, vapidHeader } from './webpush.ts';
import { outcome, words, type Due } from './rules.ts';
import { daytime, mailConfig, message, send, type Conn, type Notice } from './mail.ts';

/**
 * Phase 11E — one run: take what is due (the database records it as sent first, so nothing goes
 * twice), encrypt it for each device, send it, and report each device's answer. Nothing about the
 * student is kept here; the push service sees only an encrypted message and the device's address.
 */
export interface Deps {
  env: (k: string) => string | undefined;
  fetch: typeof fetch;
  /** W-7: an SMTP connection with TLS (Deno.connectTls in the Edge Runtime); absent = no e-mail. */
  connectTls?: (o: { hostname: string; port: number }) => Promise<Conn>;
  now?: () => Date;
}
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
  // W-7: the 60- and 7-day notices before an inactive account is deleted — a phone notice and an e-mail,
  // in the daytime only; each is reported back once done (the e-mail is tried up to 5 times).
  const now = deps.now ? deps.now() : new Date();
  let notices = 0, mails = 0;
  if (daytime(now)) {
    const list = await rpc('svc_retention_take', { p_token: token }).catch(() => []) as (Notice & { push_done: boolean; email_done: boolean; devices: { endpoint: string; p256dh: string; auth: string }[] })[];
    const cfg = mailConfig(deps.env);
    for (const n of Array.isArray(list) ? list : []) {
      notices += 1;
      let pushOk: boolean = n.push_done || !n.devices.length;
      if (!pushOk) {
        const days = Math.max(1, Math.ceil((Date.parse(n.due_at) - now.getTime()) / 864e5));
        const w = words({ kind: n.stage === 3 ? 'free_closing' : n.stage === 7 ? 'retention_7' : 'retention_60', title: '', n: days, link: n.stage === 3 ? '#app/subscription' : '#app/account', language: n.language });
        for (const d of n.devices) {
          try {
            const body = await encrypt(new TextEncoder().encode(JSON.stringify(w)), { p256dh: d.p256dh, auth: d.auth });
            const r = await deps.fetch(d.endpoint, { method: 'POST', headers: { Authorization: await vapidHeader(d.endpoint, signing, SUBJECT), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' }, body: body as BodyInit });
            if (outcome(r.status) === 'ok') pushOk = true;
          } catch { /* the next run tries again */ }
        }
      }
      let mailOk: boolean | null = null;
      if (!n.email_done && cfg && deps.connectTls) {
        const m = message(n, cfg, now);
        if (m) {
          try { await send(await deps.connectTls({ hostname: cfg.host, port: cfg.port }), cfg, m.to, m.data); mailOk = true; mails += 1; } catch { mailOk = false; }
        }
      }
      await rpc('svc_retention_result', { p_token: token, p_id: n.id, p_push: pushOk, p_email: mailOk }).catch(() => {});
    }
  }
  return json(200, { due: due.length, sent, gone, failed, notices, mails });
}
