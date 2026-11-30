// Pricing A — unit tests of the plan helpers (product/pricing/api.ts).
//   node tests/product/unit-pricing.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
const p = await import('../../product/pricing/api.ts');
let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`PASS  ${name}`); };

t('a price: whole or two decimals, 0 to 10000, Arabic digits and the Arabic decimal sign accepted', () => {
  assert.equal(p.parsePrice('15'), 15);
  assert.equal(p.parsePrice(' 15.5 '), 15.5);
  assert.equal(p.parsePrice('0'), 0);
  assert.equal(p.parsePrice('١٥'), 15);
  assert.equal(p.parsePrice('١٥٫٥'), 15.5);
  assert.equal(p.parsePrice('15,25'), 15.25);
  for (const bad of ['', '-1', '15.555', '10001', 'abc', '1e3', '15.']) assert.equal(p.parsePrice(bad), null, bad);
});

t('the same limits as the database function', () => {
  const sql = fs.readFileSync('supabase/migrations/20261213000100_pricing_a.sql', 'utf8');
  assert.ok(sql.includes('p_price > 10000') && sql.includes('round(p_price, 2)'));
  assert.equal(p.PRICE_MAX, 10000);
  assert.ok(sql.includes('char_length(v_ar) not between 1 and 60'));
  assert.equal(p.NAME_MAX, 60);
});

t('the plan form: both names, a valid price, an order 0 to 999', () => {
  assert.deepEqual(p.validatePlan({ nameAr: 'Basic-ar', nameEn: 'Basic', price: '15', sort: '0' }), {});
  const e = p.validatePlan({ nameAr: ' ', nameEn: 'x'.repeat(61), price: '-2', sort: '1000' });
  assert.deepEqual(e, { nameAr: 'required', nameEn: 'tooLong', price: 'price', sort: 'sort' });
});

t('the WhatsApp message: the owner\'s opening message, then the plan line', () => {
  assert.equal(p.planMessage('Hello', 'Plan Basic (15)'), 'Hello\nPlan Basic (15)');
  assert.equal(p.planMessage('  ', 'Plan Basic (15)'), 'Plan Basic (15)');
});

t('errors become short codes; no database text reaches the page', () => {
  assert.equal(p.toPricingError({ message: 'forbidden' }), 'forbidden');
  assert.equal(p.toPricingError({ message: 'mfa_required' }), 'forbidden');
  assert.equal(p.toPricingError({ message: 'invalid:price' }), 'invalid');
  assert.equal(p.toPricingError({ message: 'not_found' }), 'notFound');
  assert.equal(p.toPricingError(new Error('fetch failed')), 'network');
});

t('pricing B: coupon codes are cleaned to capitals; the same pattern as the database', () => {
  assert.equal(p.cleanCode('  welcome10 '), 'WELCOME10');
  assert.ok(p.COUPON_RE.test('WELCOME10') && p.COUPON_RE.test('EID-2026') && !p.COUPON_RE.test('AB') && !p.COUPON_RE.test('-ABC') && !p.COUPON_RE.test('A B C'));
  const sql = fs.readFileSync('supabase/migrations/20261214000100_pricing_b.sql', 'utf8');
  assert.ok(sql.includes("'^[A-Z0-9][A-Z0-9-]{2,29}$'"));
});

t('pricing B: the coupon form', () => {
  const now = new Date('2026-11-17T12:00:00');
  assert.deepEqual(p.validateCoupon({ code: 'welcome10', kind: 'percent', value: '10', maxUses: '', expiresAt: '' }, true, now), {});
  assert.deepEqual(p.validateCoupon({ code: 'a', kind: 'percent', value: '120', maxUses: '0', expiresAt: '2026-11-16' }, true, now),
    { code: 'code', value: 'percent', maxUses: 'maxUses', expiresAt: 'past' });
  assert.deepEqual(p.validateCoupon({ code: 'MINUS5', kind: 'amount', value: '0', maxUses: '5', expiresAt: '2026-11-17' }, true, now), { value: 'value' });
  // an old end date is kept when editing (the database decides only for new coupons)
  assert.deepEqual(p.validateCoupon({ code: 'OLD-ONE', kind: 'amount', value: '5', maxUses: '', expiresAt: '2026-01-01' }, false, now), {});
});

t('pricing B: the end date is the end of the chosen day; error codes', () => {
  const iso = p.endOfDay('2026-12-31');
  const d = new Date(iso);
  assert.equal(d.getHours(), 23); assert.equal(d.getMinutes(), 59);
  assert.equal(p.endOfDay(''), null);
  assert.equal(p.couponErrorOf('coupon:already'), 'already');
  assert.equal(p.couponErrorOf('coupon:used_up'), 'used_up');
  assert.equal(p.couponErrorOf('something'), 'network');
});

t('pricing C: the owner\'s announcement text — the four numbers filled, a hidden one left empty', () => {
  const txt = 'Launch {launch_price} instead of {normal_price} — {seats_left} of {seats_total} left';
  assert.equal(p.fillOffer(txt, { launch_price: '10', normal_price: '18', seats_left: '3', seats_total: '5' }), 'Launch 10 instead of 18 — 3 of 5 left');
  assert.equal(p.fillOffer('Only {launch_price} {seats_left} now', { launch_price: '10', seats_left: null }), 'Only 10 now');
  assert.equal(p.fillOffer('{unknown} stays', {}), '{unknown} stays');
  assert.deepEqual([...p.OFFER_VARS], ['launch_price', 'normal_price', 'seats_left', 'seats_total']);
  const sql = fs.readFileSync('supabase/migrations/20261215000100_pricing_c.sql', 'utf8');
  for (const v of p.OFFER_VARS) assert.ok(sql.includes(`{${v}}`), v);
});

t('invite: the shared link opens the sign-up page with the code', () => {
  assert.equal(p.inviteLink('https://masar.example/', 'K7Q3MX'), 'https://masar.example/?invite=K7Q3MX#register');
  const sql = fs.readFileSync('supabase/migrations/20261216000100_invite.sql', 'utf8');
  assert.ok(sql.includes("raw_user_meta_data ->> 'invite_code'") && sql.includes("'^[A-Z0-9]{6}$'"));
});

t('13L: the free plan form — the same limits as the database (storage 50–5120, a file 1–50 and not above it, uses 0–100)', () => {
  assert.deepEqual(p.parseFree({ storageMb: '200', fileMb: '10', aiUses: '3', courses: '4' }), { ok: true, value: { storageMb: 200, fileMb: 10, aiUses: 3, courses: 4 } });
  assert.deepEqual(p.parseFree({ storageMb: '٢٠٠', fileMb: '١٠', aiUses: '٠', courses: '٤' }), { ok: true, value: { storageMb: 200, fileMb: 10, aiUses: 0, courses: 4 } });
  assert.deepEqual(p.parseFree({ storageMb: '49', fileMb: '10', aiUses: '3', courses: '4' }), { ok: false, field: 'storageMb' });
  assert.deepEqual(p.parseFree({ storageMb: '200', fileMb: '51', aiUses: '3', courses: '4' }), { ok: false, field: 'fileMb' });
  assert.deepEqual(p.parseFree({ storageMb: '50', fileMb: '0', aiUses: '3', courses: '4' }), { ok: false, field: 'fileMb' });
  assert.deepEqual(p.parseFree({ storageMb: '200', fileMb: '10', aiUses: '101', courses: '4' }), { ok: false, field: 'aiUses' });
  assert.deepEqual(p.parseFree({ storageMb: '2.5', fileMb: '10', aiUses: '3', courses: '4' }), { ok: false, field: 'storageMb' });
  const sql = fs.readFileSync('supabase/migrations/20261226000100_free_13l.sql', 'utf8');
  assert.ok(sql.includes('p_storage_mb not between 50 and 5120') && sql.includes('p_file_mb not between 1 and 50') && sql.includes('p_ai_uses not between 0 and 100'));
  assert.deepEqual(p.FREE_LIMITS, { storage: [50, 5120], file: [1, 50], ai: [0, 100], courses: [1, 20] });
  // 13M-1: the running-course limit, 1–20 (default 4)
  assert.deepEqual(p.parseFree({ storageMb: '200', fileMb: '10', aiUses: '3', courses: '0' }), { ok: false, field: 'courses' });
  assert.deepEqual(p.parseFree({ storageMb: '200', fileMb: '10', aiUses: '3', courses: '21' }), { ok: false, field: 'courses' });
  const sql2 = fs.readFileSync('supabase/migrations/20261229000100_free2_13m.sql', 'utf8');
  assert.ok(sql2.includes('p_course_limit not between 1 and 20') && sql2.includes('free_course_limit smallint not null default 4'));
});

console.log(`\n${n}/${n} passed`);
