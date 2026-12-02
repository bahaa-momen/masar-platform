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
  assert.deepEqual(await res.json(), { due: 2, sent: 1, gone: 1, failed: 0, notices: 0, mails: 0 });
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

// ---------------------------------------------------------------- W-7 (the warning e-mails and phone notices)
const mail = await import('../../supabase/functions/push/mail.ts');
const CFG = mail.mailConfig((k) => ({ SMTP_USER: 'madar.app.support1@gmail.com', SMTP_PASS: 'abcd efgh ijkl mnop' })[k]);
await t('W-7 mail: no secrets = no e-mail; the app password loses its spaces; Gmail on 465 by default', async () => {
  assert.equal(mail.mailConfig(() => undefined), null);
  assert.equal(mail.mailConfig((k) => ({ SMTP_USER: 'not an address', SMTP_PASS: 'x' })[k]), null);
  assert.deepEqual(CFG, { host: 'smtp.gmail.com', port: 465, user: 'madar.app.support1@gmail.com', pass: 'abcdefghijklmnop', from: 'madar.app.support1@gmail.com', site: 'https://masar-bahaa.netlify.app' });
});
const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s+/g, '')), (c) => c.charCodeAt(0)));
await t('W-7 mail: the message — Arabic subject as an encoded word, the date, the days left, how to keep and export, the link', async () => {
  const now = new Date('2027-12-01T10:00:00Z');
  const m = mail.message({ id: '11111111-1111-1111-1111-111111111111', stage: 60, due_at: '2028-01-30T10:00:00Z', email: 'sara@example.com', name: 'سارة', language: 'ar' }, CFG, now);
  const [head, body] = m.data.split('\r\n\r\n');
  assert.equal(m.to, 'sara@example.com');
  const subj = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(head)[1];
  assert.equal(unb64(subj), 'مدار: حسابك سيُحذف بعد 60 يومًا إن لم تدخل');
  assert.match(head, /Content-Transfer-Encoding: base64/);
  const text = unb64(body);
  assert.match(text, /مرحبًا سارة،/);
  assert.match(text, /بعد 60 يومًا/);
  assert.match(text, /بياناتي/);
  assert.match(text, /https:\/\/masar-bahaa\.netlify\.app/);
  assert.ok(body.split('\r\n').every((l) => l.length <= 76), 'lines ≤ 76');
  const en = mail.message({ id: 'x', stage: 7, due_at: '2027-12-08T10:00:00Z', email: 'a@b.co', name: '', language: 'en' }, CFG, now);
  assert.equal(unb64(/Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(en.data)[1]), 'MADAR: last notice — your account will be deleted in 7 days');
  assert.equal(mail.message({ id: 'x', stage: 7, due_at: '2027-12-08T10:00:00Z', email: 'bad<at>x', name: '', language: 'en' }, CFG, now), null, 'no bad address');
  assert.equal(mail.message({ id: 'x', stage: 7, due_at: '2027-12-08T10:00:00Z', email: 'a@b.co\r\nBcc: evil@x.com', name: '', language: 'en' }, CFG, now), null, 'no header injection');
});
const fakeConn = (replies) => {
  const enc = new TextEncoder(); const said = []; let queue = [replies.shift()];
  return { said, closed: false,
    async read(p) { const r = queue.shift(); if (r === undefined) return null; const b = enc.encode(r); p.set(b); return b.length; },
    async write(p) { said.push(new TextDecoder().decode(p)); const r = replies.shift(); if (r !== undefined) queue.push(r); return p.length; },
    close() { this.closed = true; } };
};
await t('W-7 mail: the SMTP conversation — EHLO (multi-line), AUTH LOGIN, MAIL, RCPT, DATA, end mark, QUIT', async () => {
  const c = fakeConn(['220 smtp.gmail.com ESMTP\r\n', '250-smtp.gmail.com\r\n250-AUTH LOGIN PLAIN\r\n250 SMTPUTF8\r\n', '334 VXNlcm5hbWU6\r\n', '334 UGFzc3dvcmQ6\r\n', '235 2.7.0 Accepted\r\n', '250 OK\r\n', '250 OK\r\n', '354 Go ahead\r\n', '250 2.0.0 OK queued\r\n']);
  await mail.send(c, CFG, 'sara@example.com', 'Subject: x\r\n\r\nYQ==');
  assert.deepEqual(c.said.map((s) => s.trim().split('\r\n')[0]), ['EHLO gmail.com', 'AUTH LOGIN', btoa('madar.app.support1@gmail.com'), btoa('abcdefghijklmnop'), 'MAIL FROM:<madar.app.support1@gmail.com>', 'RCPT TO:<sara@example.com>', 'DATA', 'Subject: x', 'QUIT']);
  assert.ok(c.said[7].endsWith('\r\n.\r\n'));
  assert.ok(c.closed);
});
await t('W-7 mail: a refused password stops the conversation (no MAIL FROM) and closes', async () => {
  const c = fakeConn(['220 hi\r\n', '250 hi\r\n', '334 x\r\n', '334 y\r\n', '535 5.7.8 Username and Password not accepted\r\n']);
  await assert.rejects(mail.send(c, CFG, 'sara@example.com', 'x'), /smtp:535/);
  assert.ok(!c.said.some((s) => s.startsWith('MAIL')) && c.closed);
});
await t('W-7 mail: daytime in Palestine only (09:00–20:59)', async () => {
  assert.equal(mail.daytime(new Date('2027-01-10T08:00:00Z')), true);   // 10:00 in winter
  assert.equal(mail.daytime(new Date('2027-01-10T19:30:00Z')), false);  // 21:30
  assert.equal(mail.daytime(new Date('2027-01-10T05:00:00Z')), false);  // 07:00
});
await t('W-7 run: a notice goes to her phone (once, with the days left) and by e-mail, and both are reported; at night nothing', async () => {
  const h = await import('../../supabase/functions/push/handler.ts');
  const device = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const dj = await subtle.exportKey('jwk', device.privateKey);
  const p256dh = w.b64url(w.rawOfJwk(dj));
  const auth = w.b64url(crypto.getRandomValues(new Uint8Array(16)));
  const TOKEN = 'c'.repeat(64);
  const k = await w.newKeyPair();
  const keys = { public: w.b64url(k.publicRaw), private: { ...k.privateJwk, key_ops: undefined } };
  const results = []; const pushes = [];
  const now = new Date('2027-12-01T10:00:00Z');
  const fakeFetch = async (url, init) => {
    if (url.includes('/rest/v1/rpc/')) {
      const fn = url.split('/rpc/')[1]; const args = JSON.parse(init.body);
      if (fn === 'svc_push_keys') return Response.json(keys);
      if (fn === 'svc_push_take') return Response.json([]);
      if (fn === 'svc_retention_take') return Response.json([{ id: 'n1', stage: 7, due_at: '2027-12-08T10:00:00Z', email: 'sara@example.com', name: 'Sara', language: 'en', push_done: false, email_done: false, devices: [{ endpoint: 'https://fcm.googleapis.com/fcm/send/d', p256dh, auth }] }]);
      if (fn === 'svc_retention_result') { results.push([args.p_id, args.p_push, args.p_email]); return new Response(null, { status: 204 }); }
      throw new Error(fn);
    }
    pushes.push(new Uint8Array(init.body)); return new Response(null, { status: 201 });
  };
  let opened = 0;
  const connectTls = async () => { opened += 1; return fakeConn(['220 a\r\n', '250 a\r\n', '334 a\r\n', '334 a\r\n', '235 a\r\n', '250 a\r\n', '250 a\r\n', '354 a\r\n', '250 a\r\n']); };
  const env = (x) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', SMTP_USER: 'madar.app.support1@gmail.com', SMTP_PASS: 'p' })[x];
  const run = (at) => h.handle(new Request('https://f/push', { method: 'POST', body: JSON.stringify({ token: TOKEN }) }), { env, fetch: fakeFetch, connectTls, now: () => at });
  const res = await (await run(now)).json();
  assert.deepEqual(res, { due: 0, sent: 0, gone: 0, failed: 0, notices: 1, mails: 1 });
  assert.equal(pushes.length, 1); assert.equal(opened, 1);
  const msg = JSON.parse(await decrypt(pushes[0], p256dh, dj.d, w.unb64url(auth)));
  assert.deepEqual(msg, { title: 'Last notice: your account will be deleted', body: 'In 7 days your account and all its content are deleted. Sign in now to keep it, or export your data from «My data».', link: '/#app/account', tag: 'retention_7' });
  assert.deepEqual(results, [['n1', true, true]]);
  const night = await (await run(new Date('2027-12-01T21:00:00Z'))).json();
  assert.equal(night.notices, 0);
  assert.equal(results.length, 1, 'nothing at night');
});
await t('W-8: the payment decision has its own words (no more «a notice from the platform»)', async () => {
  const a = r.words({ kind: 'pay_approved', title: '', n: 0, link: '#app/subscription', language: 'ar' });
  assert.equal(a.title, 'تم قبول دفعتك ✅');
  const b = r.words({ kind: 'pay_rejected', title: '', n: 0, link: '#app/subscription', language: 'en' });
  assert.equal(b.title, 'We could not accept your receipt');
});

await t('FU: closing the free plan — its own phone words and e-mail (stage 3), not the deletion ones', async () => {
  const wds = r.words({ kind: 'free_closing', title: '', n: 3, link: '#app/subscription', language: 'ar' });
  assert.equal(wds.title, 'الخطة المجانية ستُغلق');
  assert.match(wds.body, /بعد 3 أيام/);
  const m = mail.message({ id: 'z', stage: 3, due_at: '2027-12-04T10:00:00Z', email: 'sara@example.com', name: 'سارة', language: 'ar' }, CFG, new Date('2027-12-01T10:00:00Z'));
  assert.equal(unb64(/Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(m.data)[1]), 'مدار: الخطة المجانية ستُغلق بعد 3 أيام');
  const text = unb64(m.data.split('\r\n\r\n')[1]);
  assert.match(text, /مرحبًا سارة،/);
  assert.match(text, /لا يُحذف أي شيء/);
  assert.ok(!/12 شهرًا/.test(text), 'not the deletion e-mail');
});
console.log(`${n}/${n} push unit tests passed`);
