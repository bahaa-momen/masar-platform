// Phase 10C — unit tests of the pure support rules (product/support/api.ts).
//   node tests/product/unit-support.mjs
import assert from 'node:assert/strict';
const a = await import('../../product/support/api.ts');
let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`PASS  ${name}`); };
const DAY = 86400000;
t('Q-81 a: images and PDF up to 5 MB', () => {
  assert.equal(a.fileProblem({ size: 1000, type: 'image/png' }), null);
  assert.equal(a.fileProblem({ size: 5 * 1024 * 1024, type: 'application/pdf' }), null);
  assert.equal(a.fileProblem({ size: 5 * 1024 * 1024 + 1, type: 'application/pdf' }), 'size');
  assert.equal(a.fileProblem({ size: 0, type: 'image/jpeg' }), 'size');
  assert.equal(a.fileProblem({ size: 10, type: 'application/msword' }), 'mime');
  assert.equal(a.MAX_FILES, 3);
});
t('Q-83 a: resolved closes 7 days later', () => {
  const r = '2026-11-01T10:00:00.000Z';
  assert.equal(a.closesOn({ resolvedAt: r }).toISOString(), '2026-11-08T10:00:00.000Z');
  assert.equal(a.closesOn({ resolvedAt: null }), null);
});
t('Q-83 a: a closed ticket can be reopened for 30 days', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  assert.equal(a.canReopen({ status: 'open', closedAt: null }, now), true);
  assert.equal(a.canReopen({ status: 'closed', closedAt: new Date(now.getTime() - 29 * DAY).toISOString() }, now), true);
  assert.equal(a.canReopen({ status: 'closed', closedAt: new Date(now.getTime() - 31 * DAY).toISOString() }, now), false);
});
t('database errors → code and field', () => {
  assert.deepEqual(a.errorOf({ message: 'invalid:subject' }), ['invalid', 'subject']);
  assert.deepEqual(a.errorOf({ message: 'limit:tickets' }), ['limit', 'tickets']);
  assert.deepEqual(a.errorOf(new Error('forbidden')), ['forbidden', '']);
});
t('category name by language', () => {
  const c = { nameAr: 'أخرى', nameEn: 'Other' };
  assert.equal(a.categoryName(c, 'ar'), 'أخرى');
  assert.equal(a.categoryName(c, 'en'), 'Other');
  assert.equal(a.categoryName(undefined, 'ar'), '');
});
console.log(`${n}/${n} support unit tests passed`);
