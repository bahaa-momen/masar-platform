// Phase 11D — unit tests of the deletion-request helpers (product/privacy/api.ts).
//   node tests/product/unit-privacy.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
const p = await import('../../product/privacy/api.ts');
let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`PASS  ${name}`); };
const now = new Date('2026-11-16T10:00:00Z');
const at = (ms) => new Date(now.getTime() + ms).toISOString();
const DAY = 86400000;

t('the wait is 14 days (Q-90 a), in the page and in the database function', () => {
  assert.equal(p.GRACE_DAYS, 14);
  const sql = fs.readFileSync('supabase/migrations/20261210000100_privacy_11d.sql', 'utf8');
  assert.ok(sql.includes("now() + interval '14 days'"));
});
t('days left: whole days, rounded up; zero once the wait is over', () => {
  assert.equal(p.daysLeft(at(14 * DAY), now), 14);
  assert.equal(p.daysLeft(at(13 * DAY + 1000), now), 14);
  assert.equal(p.daysLeft(at(DAY), now), 1);
  assert.equal(p.daysLeft(at(60000), now), 1);
  assert.equal(p.daysLeft(at(0), now), 0);
  assert.equal(p.daysLeft(at(-5 * DAY), now), 0);
});
t('database codes are kept; anything else is a connection problem (never shown raw)', () => {
  for (const c of ['state:open', 'state:none', 'state:grace', 'state:closed', 'limit:requests', 'invalid:note', 'invalid:reason', 'forbidden', 'forbidden:staff', 'mfa_required', 'not_found']) assert.equal(p.errorOf(c), c);
  assert.equal(p.errorOf('state:grace (some detail)'), 'state:grace');
  assert.equal(p.errorOf('duplicate key value violates unique constraint "x"'), 'network');
  assert.equal(p.errorOf(undefined), 'network');
});
t('the final deletion is reachable only through the approved route, which checks users.delete first', () => {
  const route = fs.readFileSync('app/api/admin/deletions/[id]/route.ts', 'utf8');
  assert.ok(route.indexOf("guard(req, 'users.delete')") > 0 && route.indexOf("guard(req, 'users.delete')") < route.indexOf('admin_deletion_begin'));
  assert.ok(route.indexOf('admin_deletion_begin') < route.indexOf('.remove(') && route.indexOf('.remove(') < route.indexOf('svc_deletion_finish') && route.indexOf('svc_deletion_finish') < route.indexOf('updateUserById'));
  const sql = fs.readFileSync('supabase/migrations/20261210000100_privacy_11d.sql', 'utf8');
  assert.ok(/grant execute on function public\.svc_deletion_finish\(uuid\) to service_role;/.test(sql));
  assert.ok(!/cron|schedule/i.test(sql.replace(/--.*$/gm, '')), 'nothing may run a deletion on a schedule (Q-91)');
});
t('texts: both languages have the same keys for "my data" and the deletion requests', () => {
  const flat = (o, pre = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${pre}${k}.`) : [`${pre}${k}`]));
  const ar = JSON.parse(fs.readFileSync('src/i18n/ar.json', 'utf8')).product;
  const en = JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8')).product;
  assert.deepEqual(flat(ar.myData), flat(en.myData));
  assert.deepEqual(flat(ar.admin.deletions), flat(en.admin.deletions));
});
t('11H: a staff reason has 10 to 500 letters (trimmed), like the database', () => {
  assert.equal(p.reasonOk('  قصير  '), false);
  assert.equal(p.reasonOk('طلب عبر واتساب'), true);
  assert.equal(p.reasonOk('x'.repeat(500)), true);
  assert.equal(p.reasonOk('x'.repeat(501)), false);
  const sql = fs.readFileSync('supabase/migrations/20261212000100_deletion_admin_11h.sql', 'utf8');
  assert.ok(sql.includes('char_length(v_reason) < 10 or char_length(v_reason) > 500'));
  assert.equal(p.REJECTION_DAYS, 30);
});
const v = await import('../../product/student/assistant/visible.ts');
t('11H: the assistant is hidden unless it is known to be on', () => {
  assert.equal(v.sectionShown('home', false), true);
  assert.equal(v.sectionShown('assistant', null), false);
  assert.equal(v.sectionShown('assistant', false), false);
  assert.equal(v.sectionShown('assistant', true), true);
});
console.log(`${n}/${n} privacy unit tests passed`);
