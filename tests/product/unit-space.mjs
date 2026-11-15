// Phase 8C — unit tests of «my space» (product/student/space/model.ts): widget order and hiding, the
// menu order inside each group, the occasion and the tip of the day (Q-65 c), and the verses list gate.
//   node tests/product/unit-space.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(spec, ctx, next) {
    if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]sx?$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
      const url = new URL(`${spec}.ts`, ctx.parentURL);
      if (fs.existsSync(fileURLToPath(url))) return next(url.href, ctx);
    }
    return next(spec, ctx);
  },
});
const m = await import('../../product/student/space/model.ts');
const verses = JSON.parse(fs.readFileSync(new URL('../../product/student/space/verses.json', import.meta.url), 'utf8'));

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

test('orderIn: saved order first, unknown and repeated ids dropped, missing ids appended in their default place', () => {
  assert.deepEqual(m.orderIn(['a', 'b', 'c', 'd'], ['c', 'x', 'a', 'c']), ['c', 'a', 'b', 'd']);
  assert.deepEqual(m.orderIn(['a', 'b'], []), ['a', 'b']);
});
test('visibleWidgets: default = all ten in the default order; hidden ones left out; order respected', () => {
  assert.deepEqual(m.visibleWidgets([], []), [...m.HOME_WIDGETS]);
  assert.equal(m.HOME_WIDGETS.length, 10);
  const v = m.visibleWidgets(['courses', 'today'], ['notices', 'grades']);
  assert.equal(v[0], 'courses'); assert.equal(v[1], 'today');
  assert.ok(!v.includes('notices') && !v.includes('grades'));
  assert.equal(v.length, 8);
});
test('move: one place up or down, unchanged at the edges and for an absent id', () => {
  assert.deepEqual(m.move(['a', 'b', 'c'], 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(m.move(['a', 'b', 'c'], 'b', 1), ['a', 'c', 'b']);
  assert.deepEqual(m.move(['a', 'b', 'c'], 'a', -1), ['a', 'b', 'c']);
  assert.deepEqual(m.move(['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
  assert.deepEqual(m.move(['a', 'b'], 'z', 1), ['a', 'b']);
});
test('sortGroup: a group follows the saved menu order; without one it keeps the default order; 18 sections known', () => {
  assert.equal(m.NAV_IDS.length, 18);
  assert.deepEqual(m.sortGroup(['timetable', 'tasks', 'exams', 'planner', 'focus'], []), ['timetable', 'tasks', 'exams', 'planner', 'focus']);
  assert.deepEqual(m.sortGroup(['timetable', 'tasks', 'exams', 'planner', 'focus'], ['focus', 'tasks']), ['focus', 'tasks', 'timetable', 'exams', 'planner']);
});
test('hijriMonth: Umm al-Qura month of a known day (1 Ramadan 1447 = 2026-02-18; 2026-11-15 is not Ramadan)', () => {
  assert.equal(m.hijriMonth('2026-02-18'), 9);
  assert.equal(m.hijriMonth('2026-03-10'), 9);
  assert.notEqual(m.hijriMonth('2026-11-15'), 9);
});
test('occasionOf: Ramadan > exam within 7 days > first 14 days of the semester > general', () => {
  const now = Date.parse('2026-11-15T09:00:00Z');
  const base = { today: '2026-11-15', now, examStarts: [], semesterStart: null };
  assert.equal(m.occasionOf(base), 'general');
  assert.equal(m.occasionOf({ ...base, examStarts: ['2026-11-20T08:00:00Z'] }), 'exams');
  assert.equal(m.occasionOf({ ...base, examStarts: ['2026-11-23T08:00:00Z'] }), 'general');
  assert.equal(m.occasionOf({ ...base, examStarts: ['2026-11-14T08:00:00Z'] }), 'general', 'a past exam does not count');
  assert.equal(m.occasionOf({ ...base, semesterStart: '2026-11-02' }), 'semester_start');
  assert.equal(m.occasionOf({ ...base, semesterStart: '2026-11-01' }), 'general', 'day 15 is no longer the start');
  assert.equal(m.occasionOf({ ...base, semesterStart: '2026-11-20' }), 'general', 'before the semester');
  assert.equal(m.occasionOf({ ...base, today: '2026-02-20', now: Date.parse('2026-02-20T09:00:00Z'), examStarts: ['2026-02-21T08:00:00Z'] }), 'ramadan');
});
test('tipOfDay: same tip all day, another the next day; falls back to general; null with no tips', () => {
  const tips = [{ id: 'a', body: 'A', occasion: 'general' }, { id: 'b', body: 'B', occasion: 'general' }, { id: 'c', body: 'C', occasion: 'general' }, { id: 'r', body: 'R', occasion: 'ramadan' }];
  const d1 = m.tipOfDay(tips, 'general', '2026-11-15');
  assert.equal(m.tipOfDay([...tips].reverse(), 'general', '2026-11-15').id, d1.id, 'stable whatever the order of the list');
  assert.notEqual(m.tipOfDay(tips, 'general', '2026-11-16').id, d1.id);
  assert.equal(m.tipOfDay(tips, 'ramadan', '2026-02-20').id, 'r');
  assert.equal(m.tipOfDay(tips, 'exams', '2026-11-15').occasion, 'general');
  assert.equal(m.tipOfDay([], 'general', '2026-11-15'), null);
});
test('verses list: not shown before the owner approves; every entry has text, a reference and known sections', () => {
  assert.equal(verses.approved, false, 'the owner has not approved the list yet');
  const known = new Set(m.NAV_IDS);
  assert.ok(verses.items.length >= 8);
  for (const v of verses.items) {
    assert.ok(v.text.trim() && v.ref.trim());
    assert.ok(v.sections.length && v.sections.every((s) => known.has(s)), v.ref);
  }
  const all = verses.items.flatMap((v) => v.sections);
  assert.equal(new Set(all).size, all.length, 'one verse per section');
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} space unit tests passed`);
process.exit(failed ? 1 : 0);
