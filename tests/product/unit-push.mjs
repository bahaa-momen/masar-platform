// Phase 11E — unit tests of the push function's pure parts: the encryption (the worked example of
// RFC 8291, Appendix A, reproduced byte for byte, and a round trip decrypted with the device's key),
// the VAPID signature (verified with the public key), the notification words, and the answers of
// push services.
//   node tests/product/unit-push.mjs
import assert from 'node:assert/strict';
const w = await import('../../supabase/functions/push/webpush.ts');
const r = await import('../../supabase/functions/push/rules.ts');
let n = 0;
const t = async (name, fn) => { await fn(); n += 1; console.log(`PASS  ${name}`); };
const subtle = globalThis.crypto.subtle;
const jwkOf = (pubB64, privB64) => { const raw = w.unb64url(pubB64); return { kty: 'EC', crv: 'P-256', x: w.b64url(raw.slice(1, 33)), y: w.b64url(raw.slice(33)), d: privB64, ext: true }; };

// RFC 8291, Appendix A (the body is one continuous base64url text: the 65-byte key does not end on a 3-byte boundary)
const A = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** The device side (what a browser does), written separately from the code under test. */
async function decrypt(body, uaPub, uaPriv, authSecret) {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
  const idlen = body[20];
  const senderPub = body.slice(21, 21 + idlen);
  const sealed = body.slice(21 + idlen);
  assert.ok(sealed.length <= rs, 'one record');
  const priv = await subtle.importKey('jwk', { ...jwkOf(uaPub, uaPriv), key_ops: ['deriveBits'] }, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pub = await subtle.importKey('raw', senderPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256));
  const H = async (salt, ikm, info, len) => new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), len * 8));
  const te = new TextEncoder();
  const uaRaw = w.unb64url(uaPub);
  const ikm = await H(authSecret, ecdh, new Uint8Array([...te.encode('WebPush: info\0'), ...uaRaw, ...senderPub]), 32);
  const cek = await H(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await H(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), sealed));
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end -= 1;
  assert.equal(plain[end], 2, 'the last record ends with the delimiter 2');
  return new TextDecoder().decode(plain.slice(0, end));
}

await t('RFC 8291 Appendix A: the same keys and salt give exactly the same encrypted body', async () => {
  const body = await w.encrypt(new TextEncoder().encode(A.plaintext), { p256dh: A.uaPublic, auth: A.auth },
    { sender: { publicRaw: w.unb64url(A.asPublic), privateJwk: jwkOf(A.asPublic, A.asPrivate) }, salt: w.unb64url(A.salt) });
  assert.equal(w.b64url(body), A.body);
});
await t('RFC 8291 Appendix A: the device decrypts the RFC\'s body to the plaintext', async () => {
  assert.equal(await decrypt(w.unb64url(A.body), A.uaPublic, A.uaPrivate, w.unb64url(A.auth)), A.plaintext);
});
await t('round trip: a fresh message (random keys and salt, Arabic text) is decrypted by the device; two messages never look alike', async () => {
  const device = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const dj = await subtle.exportKey('jwk', device.privateKey);
  const uaPub = w.b64url(w.rawOfJwk(dj));
  const auth = w.b64url(crypto.getRandomValues(new Uint8Array(16)));
  const msg = JSON.stringify({ title: 'تذكير: مراجعة الدوائر الكهربائية', body: 'حان موعد تذكيرك.', link: '/#app/notifications' });
  const a = await w.encrypt(new TextEncoder().encode(msg), { p256dh: uaPub, auth });
  const b = await w.encrypt(new TextEncoder().encode(msg), { p256dh: uaPub, auth });
  assert.equal(await decrypt(a, uaPub, dj.d, w.unb64url(auth)), msg);
  assert.notEqual(w.b64url(a), w.b64url(b));
  assert.ok(!Buffer.from(a).toString('utf8').includes('تذكير'), 'readable text inside the encrypted body');
});
await t('a message too long for one record is refused', async () => {
  await assert.rejects(w.encrypt(new Uint8Array(5000), { p256dh: A.uaPublic, auth: A.auth }), /too_long/);
});
await t('VAPID: the header names the push service, expires within a day, and verifies with our public key', async () => {
  const k = await w.newKeyPair();
  const pub = w.b64url(k.publicRaw);
  const now = Date.UTC(2026, 10, 16, 12);
  const h = await w.vapidHeader('https://fcm.googleapis.com/fcm/send/abc', { publicKey: pub, privateJwk: k.privateJwk }, 'mailto:x@example.com', now);
  const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert.ok(m, h);
  assert.equal(m[4], pub);
  const claims = JSON.parse(Buffer.from(w.unb64url(m[2])).toString());
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.ok(claims.exp > now / 1000 && claims.exp <= now / 1000 + 86400);
  const key = await subtle.importKey('raw', k.publicRaw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, w.unb64url(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`)));
  assert.equal(w.b64url(w.rawOfJwk(k.privateJwk)), pub, 'the stored private key gives back the public key');
});
await t('words: in her language, with her own title and the number; a link only to our own pages', () => {
  const ar = r.words({ kind: 'task_due', title: 'تقرير المختبر', n: 5, link: '#app/tasks/1', language: 'ar' });
  assert.equal(ar.title, 'مهمة قريبة: تقرير المختبر');
  assert.equal(ar.body, 'موعدها بعد 5 ساعة.');
  assert.equal(ar.link, '/#app/tasks/1');
  const en = r.words({ kind: 'lecture_soon', title: 'Circuits', n: 15, link: '#app/lectures/x', language: 'en' });
  assert.deepEqual([en.title, en.body], ['Lecture in 15 minutes', 'Circuits']);
  assert.equal(r.words({ kind: 'reminder', title: 'x', n: 0, link: 'https://evil.example/', language: 'ar' }).link, '/#app/notifications');
  assert.equal(r.words({ kind: 'reminder', title: 'x', n: 0, link: 'javascript:alert(1)', language: 'ar' }).link, '/#app/notifications');
  assert.equal(r.words({ kind: 'unknown_kind', title: '', n: 0, link: '#account', language: 'fr' }).title, 'تنبيه من المنصة');
  assert.ok(r.words({ kind: 'reminder', title: 'ط'.repeat(500), n: 0, link: '#x', language: 'ar' }).title.length < 140);
});
await t('words: every kind the database can send has its words in both languages', async () => {
  const fs = await import('node:fs');
  const texts = JSON.parse(fs.readFileSync('supabase/functions/push/texts.json', 'utf8'));
  const sql = fs.readFileSync('supabase/migrations/20261211000100_push_11e.sql', 'utf8');
  const kinds = [...sql.matchAll(/'(reminder|task_due|lecture_soon|exam_soon|ticket_reply|sub_expiring|test)'(?=,)/g)].map((m) => m[1]);
  assert.ok(kinds.length >= 7);
  for (const k of new Set(kinds)) for (const lang of ['ar', 'en']) assert.ok(texts[lang][`${k}.title`] && texts[lang][`${k}.body`], `${lang} ${k}`);
});
await t('push services: 2xx sent, 404/410 gone (the device is removed), anything else tried again later', () => {
  assert.equal(r.outcome(201), 'ok');
  assert.equal(r.outcome(404), 'gone');
  assert.equal(r.outcome(410), 'gone');
  for (const s of [400, 401, 403, 413, 429, 500, 503]) assert.equal(r.outcome(s), 'failed');
});
await t('the run: wrong token refused; first run makes and stores the keys; each due notification is encrypted for its device, signed, sent once, and the device answer reported', async () => {
  const h = await import('../../supabase/functions/push/handler.ts');
  const device = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const dj = await subtle.exportKey('jwk', device.privateKey);
  const p256dh = w.b64url(w.rawOfJwk(dj));
  const auth = w.b64url(crypto.getRandomValues(new Uint8Array(16)));
  const TOKEN = 'a'.repeat(64);
  let stored = null;
  const calls = [];
  const sent = [];
  const fakeFetch = async (url, init) => {
    calls.push(url);
    if (url.includes('/rest/v1/rpc/')) {
      const fn = url.split('/rpc/')[1];
      const args = JSON.parse(init.body);
      assert.equal(init.headers.Authorization, 'Bearer service-key');
      if (args.p_token !== TOKEN) return new Response('{"message":"forbidden"}', { status: 403 });
      if (fn === 'svc_push_keys') { if (args.p_public) stored = { public: args.p_public, private: args.p_private }; return Response.json(stored); }
      if (fn === 'svc_push_take') return Response.json([
        { student_id: 's', key: 'k1', kind: 'task_due', title: 'تقرير', n: 3, link: '#app/tasks/1', language: 'ar', endpoint: 'https://fcm.googleapis.com/fcm/send/dev1', p256dh, auth },
        { student_id: 's', key: 'k2', kind: 'test', title: '', n: 0, link: '#x', language: 'en', endpoint: 'https://updates.push.services.mozilla.com/gone', p256dh, auth },
      ]);
      if (fn === 'svc_push_result') { sent.push(['result', args.p_endpoint, args.p_ok, args.p_gone]); return new Response(null, { status: 204 }); }
      throw new Error(fn);
    }
    sent.push(['push', url, init.headers, new Uint8Array(init.body)]);
    return new Response(null, { status: url.endsWith('/gone') ? 410 : 201 });
  };
  const deps = { env: (k) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key' })[k], fetch: fakeFetch };
  const call = (body) => h.handle(new Request('https://f/push', { method: 'POST', body: JSON.stringify(body) }), deps);
  assert.equal((await call({ token: 'b'.repeat(64) })).status, 401);
  assert.equal((await call({ token: 'not a token' })).status, 401);
  assert.equal((await h.handle(new Request('https://f/push'), deps)).status, 405);
  const res = await call({ token: TOKEN });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { due: 2, sent: 1, gone: 1, failed: 0 });
  assert.ok(stored && stored.public && stored.private.d && !('key_ops' in stored.private), 'the keys were not stored once');
  const pushes = sent.filter((x) => x[0] === 'push');
  assert.equal(pushes.length, 2);
  const [, , headers, body] = pushes[0];
  assert.equal(headers['Content-Encoding'], 'aes128gcm');
  assert.ok(headers.Authorization.startsWith('vapid t=') && headers.Authorization.endsWith(`k=${stored.public}`));
  const msg = JSON.parse(await decrypt(body, p256dh, dj.d, w.unb64url(auth)));
  assert.deepEqual(msg, { title: 'مهمة قريبة: تقرير', body: 'موعدها بعد 3 ساعة.', link: '/#app/tasks/1', tag: 'task_due' });
  assert.deepEqual(sent.filter((x) => x[0] === 'result').map((x) => x.slice(2)), [[true, false], [false, true]]);
  // a second run uses the stored keys (does not make new ones)
  const before = stored.public;
  await call({ token: TOKEN });
  assert.equal(stored.public, before);
});
console.log(`${n}/${n} push unit tests passed`);
