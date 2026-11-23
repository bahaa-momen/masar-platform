// Phase 13E — unit tests of the client error log (product/errors.ts): the area and page come from the
// hash route with ids cut; the message loses emails, links, ids and long numbers; noise is ignored; each
// message is sent once, at most 10 per page load; the version matches package.json.
//   node tests/product/unit-errors.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { areaOf, pageOf, scrubMessage, ignorable, makeReporter, APP_VERSION } = await import('../../product/errors.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push(true); console.log(`PASS  ${name}`); } catch (e) { results.push(false); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

test('13E area: student / admin / sign-in / website', () => {
  assert.equal(areaOf('#app/courses'), 'student');
  assert.equal(areaOf('#support/new'), 'student');
  assert.equal(areaOf('#admin/students'), 'admin');
  assert.equal(areaOf('#account'), 'auth');
  assert.equal(areaOf('#reset-password'), 'auth');
  assert.equal(areaOf(''), 'public');
  assert.equal(areaOf('#pricing'), 'public');
});
test('13E page: no query, ids and numbers cut, safe characters, 80 at most', () => {
  assert.equal(pageOf('#app/courses/3f9a1c2e-1111-2222-3333-444455556666/lectures?tab=x'), '/app/courses/_id/lectures');
  assert.equal(pageOf('#app/tasks/12345'), '/app/tasks/_n');
  assert.equal(pageOf('#App/Settings<x>'), '/app/settingsx');
  assert.equal(pageOf(''), '/');
  assert.ok(pageOf('#' + 'a/'.repeat(100)).length <= 80);
});
test('13E message: emails, links, ids and long numbers never leave the browser', () => {
  const m = scrubMessage('TypeError', 'cannot read sara@uni.edu at https://x.y/z?q=1 id 3f9a1c2e-1111-2222-3333-444455556666 phone 0599123456');
  assert.equal(m, 'TypeError: cannot read <email> at <link> id <id> phone <n>');
  assert.equal(scrubMessage('Error', 'plain'), 'plain');
  assert.equal(scrubMessage(undefined, ''), '?');
  assert.equal(scrubMessage('E', 'x'.repeat(900)).length, 300);
});
test('13E noise: extensions, other sites, ResizeObserver, network drops are ignored', () => {
  assert.ok(ignorable('Script error.'));
  assert.ok(ignorable('ResizeObserver loop completed with undelivered notifications.'));
  assert.ok(ignorable('Failed to fetch'));
  assert.ok(ignorable('boom', 'chrome-extension://abc/x.js'));
  assert.ok(ignorable('boom', 'https://ads.example/x.js', 'https://madar.app'));
  assert.ok(!ignorable('boom', 'https://madar.app/_next/x.js', 'https://madar.app'));
  assert.ok(!ignorable('boom'));
});
test('13E reporter: each message once, at most 10 per page load, the send never throws out', () => {
  const sent = [];
  const r = makeReporter((l) => sent.push(l));
  assert.equal(r('#app', 'TypeError', 'a'), true);
  assert.equal(r('#app', 'TypeError', 'a'), false);
  for (let i = 0; i < 20; i++) r('#admin', 'Error', `m${String.fromCharCode(97 + i)}`);
  assert.equal(sent.length, 10);
  assert.deepEqual(sent[0], { p_area: 'student', p_page: '/app', p_message: 'TypeError: a', p_version: APP_VERSION });
  const bad = makeReporter(() => { throw new Error('offline'); });
  assert.equal(bad('#app', 'Error', 'x'), true);
});
test('13E version: the logged version is the package version', () => {
  assert.equal(APP_VERSION, JSON.parse(fs.readFileSync('package.json', 'utf8')).version);
});

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} unit tests passed`);
process.exit(ok === results.length ? 0 : 1);
