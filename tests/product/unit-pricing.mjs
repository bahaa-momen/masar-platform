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

console.log(`\n${n}/${n} passed`);
