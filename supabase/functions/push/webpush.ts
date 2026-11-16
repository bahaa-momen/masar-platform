/**
 * Phase 11E — Web Push, with nothing but the WebCrypto API (works the same in Deno and Node):
 *  * the message is encrypted for ONE device (RFC 8291, "aes128gcm" content coding, RFC 8188), so the
 *    push service (Google, Apple, Mozilla…) carries it without being able to read it;
 *  * the request is signed with the platform's own key (VAPID, RFC 8292), so the push service knows
 *    it comes from us.
 * Unit-tested against the example of RFC 8291 (tests/product/unit-push.mjs).
 */
const enc = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64url(text: string): Uint8Array {
  const s = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const buf = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) }, key, length * 8));
}

/** An uncompressed P-256 public key (65 bytes) as a JWK. */
function publicJwk(raw: Uint8Array): JsonWebKey {
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('push:bad_public_key');
  return { kty: 'EC', crv: 'P-256', x: b64url(raw.slice(1, 33)), y: b64url(raw.slice(33, 65)), ext: true };
}
export function rawOfJwk(j: JsonWebKey): Uint8Array {
  return concat(new Uint8Array([4]), unb64url(String(j.x)), unb64url(String(j.y)));
}

export interface SenderKeys { publicRaw: Uint8Array; privateJwk: JsonWebKey }
export async function newKeyPair(): Promise<SenderKeys> {
  const k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', k.privateKey);
  return { publicRaw: rawOfJwk(jwk), privateJwk: jwk };
}

/**
 * The body to POST to the device's push address. `sender` and `salt` are only given by the tests
 * (to reproduce RFC 8291's example); in real use both are new and random for every message.
 */
export async function encrypt(plaintext: Uint8Array, device: { p256dh: string; auth: string }, opts: { sender?: SenderKeys; salt?: Uint8Array; recordSize?: number } = {}): Promise<Uint8Array> {
  const uaPublic = unb64url(device.p256dh);
  const authSecret = unb64url(device.auth);
  const sender = opts.sender ?? await newKeyPair();
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const rs = opts.recordSize ?? 4096;
  if (plaintext.length + 17 > rs - 16) throw new Error('push:too_long');

  const priv = await crypto.subtle.importKey('jwk', { ...sender.privateJwk, key_ops: ['deriveBits'] }, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pub = await crypto.subtle.importKey('jwk', publicJwk(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub } as EcdhKeyDeriveParams, priv, 256));

  // RFC 8291 §3.4: the input keying material mixes the device's auth secret and both public keys
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, sender.publicRaw), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const key = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  const record = concat(plaintext, new Uint8Array([2])); // one record, the last one (delimiter 2)
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, key, buf(record)));

  // RFC 8188 header: salt (16) · record size (4) · key id length (1) · key id = the sender's public key (65)
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, rs);
  header[20] = sender.publicRaw.length;
  return concat(header, sender.publicRaw, sealed);
}

/** The VAPID header (RFC 8292): a short signed token naming the push service's origin and us. */
export async function vapidHeader(endpoint: string, keys: { publicKey: string; privateJwk: JsonWebKey }, subject: string, now = Date.now()): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64url(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', { ...keys.privateJwk, key_ops: ['sign'] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, buf(enc.encode(`${head}.${body}`))));
  return `vapid t=${head}.${body}.${b64url(sig)}, k=${keys.publicKey}`;
}
