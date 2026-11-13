// Phase 5A — unit tests of the pure grade and GPA rules (product/student/grades/model.ts):
// 4.0, 100-point and custom scales (Phase 0 acceptance: "calculation tests for 4.0, 100 and custom
// systems, every result explains its assumptions"), edge cases (missing weights, weights over 100,
// repeated courses, pass/fail, a final above 100 %).
// Plain Node 22 with type stripping:
//   node tests/product/unit-grades.mjs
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
const m = await import('../../product/student/grades/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split("\n").slice(0,6).join(" | ")}`); } };
const near = (a, b, msg) => assert.ok(a !== null && Math.abs(a - b) < 1e-6, `${msg}: ${a} ≠ ${b}`);

const sys4 = { id: 's4', ...m.templateSystem('points4', 'Four'), isDefault: true };
const sysP = { id: 'sp', ...m.templateSystem('percent', 'Percent') };
// a custom 5-point scale with its own letters and a stricter pass mark
const sys5 = { id: 's5', name: 'Five', kind: 'points', maxPoints: 5, rounding: 'none', retake: null, isDefault: false, priorHours: null, priorValue: null,
  boundaries: [{ letter: 'E', min: 95, points: 5 }, { letter: 'G', min: 85, points: 4 }, { letter: 'S', min: 65, points: 2.5 }, { letter: 'U', min: 0, points: 0 }] };
const comp = (id, courseId, weight, score = null, o = {}) => ({ id, courseId, name: id, weight, maxScore: 100, score, expected: false, isFinal: false, position: 0, ...o });
const course = (id, semesterId, credits = 3, o = {}) => ({ id, semesterId, specializationId: null, name: id, code: '', section: '', instructors: [], description: '', credits, color: 'brand', icon: 'book', status: 'in_progress', archivedAt: null, notes: '', updatedAt: '', ...o });
const result = (courseId, o = {}) => ({ id: `r-${courseId}`, courseId, mode: 'graded', officialPercent: null, officialLetter: null, officialPoints: null, officialPass: null, retakeOf: null, notes: '', ...o });
const sem = (id, startsOn, o = {}) => ({ id, name: id, startsOn, endsOn: startsOn.replace(/-\d\d$/, '-28'), isCurrent: false, notes: '', gradingSystemId: null, ...o });

test('templates: generic 4-point (A 90 … F 0), percent, custom — all valid for the database rules', () => {
  assert.deepEqual(sys4.boundaries.map((b) => b.letter).join(''), 'ABCDF');
  assert.equal(sysP.kind, 'percent'); assert.equal(sysP.boundaries.length, 0);
  const custom = m.templateSystem('custom', 'Mine');
  assert.equal(custom.boundaries[0].min, 0);
  const v = m.validateSystem(m.systemDraftOf(sys4));
  assert.deepEqual(v.errors, {});
  assert.equal(m.validateSystem(m.systemDraftOf(custom)).rows[0], 'letter', 'custom asks for its first letter');
});

test('letters: boundaries inclusive at their minimum; rounding none / round / ceil (Q-26)', () => {
  assert.equal(m.boundaryFor(90, sys4).letter, 'A');
  assert.equal(m.boundaryFor(89.99, sys4).letter, 'B');
  assert.equal(m.boundaryFor(89.5, { ...sys4, rounding: 'round' }).letter, 'A');
  assert.equal(m.boundaryFor(89.49, { ...sys4, rounding: 'round' }).letter, 'B');
  assert.equal(m.boundaryFor(89.01, { ...sys4, rounding: 'ceil' }).letter, 'A');
  assert.equal(m.boundaryFor(0, sys4).letter, 'F');
  assert.equal(m.valueOfPercent(84, sys4), 3);
  assert.equal(m.valueOfPercent(84.6, sysP), 84.6);
  assert.equal(m.valueOfPercent(84.6, { ...sysP, rounding: 'round' }), 85);
  assert.equal(m.valueOfPercent(70, sys5), 2.5);
});

test('course: current mark, weighted total, remaining weight, expected only when complete', () => {
  const cs = [comp('q', 'c', 20, 15, { maxScore: 20 }), comp('mid', 'c', 30, 60), comp('fin', 'c', 50, null, { isFinal: true })];
  const c = m.courseCalc(cs);
  near(c.earnedActual, 15 + 18, 'earned');
  near(c.doneWeight, 50, 'done weight');
  near(c.currentPercent, 66, 'current % of what is done');
  near(c.remainingWeight, 50, 'remaining');
  assert.equal(c.complete, false); assert.equal(c.expectedPercent, null);
  assert.equal(c.missing.map((x) => x.id).join(), 'fin');
  const c2 = m.courseCalc([...cs.slice(0, 2), comp('fin', 'c', 50, 80, { isFinal: true, expected: true })]);
  assert.equal(c2.complete, true); near(c2.expectedPercent, 73, 'expected with the expected final'); assert.equal(c2.usesExpected, true);
  near(c2.currentPercent, 66, 'expected marks are not "current"');
});

test('course: weights below 100 are never completed by assumption', () => {
  const c = m.courseCalc([comp('a', 'c', 40, 90), comp('b', 'c', 40, 80)]);
  assert.equal(c.complete, false); near(c.totalWeight, 80, 'total');
  assert.deepEqual(m.courseOutcome(course('c', 's'), undefined, [comp('a', 'c', 40, 90), comp('b', 'c', 40, 80)], sys4), { kind: 'missing', reason: 'incomplete' });
});

test('outcome: official replaces the estimate (Q-24); pass/fail, excluded and withdrawn do not count', () => {
  const cs = [comp('a', 'c', 100, 95)];
  assert.equal(m.courseOutcome(course('c', 's'), undefined, cs, sys4).kind, 'estimate');
  const off = m.courseOutcome(course('c', 's'), result('c', { officialPercent: 82 }), cs, sys4);
  assert.equal(off.kind, 'official'); assert.equal(off.value, 3); assert.equal(off.letter, 'B');
  assert.equal(m.courseOutcome(course('c', 's'), result('c', { officialPoints: 3.7, officialLetter: 'A-' }), cs, sys4).value, 3.7);
  assert.equal(m.courseOutcome(course('c', 's'), result('c', { officialLetter: 'c' }), cs, sys4).value, 2, 'letter only, case ignored');
  assert.equal(m.courseOutcome(course('c', 's'), result('c', { officialLetter: 'Z' }), cs, sys4).reason, 'unknownLetter');
  assert.equal(m.courseOutcome(course('c', 's'), result('c', { mode: 'pass_fail', officialPass: true }), cs, sys4).reason, 'passFail');
  assert.equal(m.courseOutcome(course('c', 's'), result('c', { mode: 'excluded' }), cs, sys4).reason, 'excluded');
  assert.equal(m.courseOutcome(course('c', 's', 3, { status: 'withdrawn' }), undefined, cs, sys4).reason, 'withdrawn');
  assert.equal(m.courseOutcome(course('c', 's'), undefined, cs, null).reason, 'noSystem');
  assert.equal(m.courseOutcome(course('c', 's'), undefined, [], sys4).reason, 'noComponents');
});

test('semester average on a 4.0 scale: credit-weighted, estimate flagged, missing listed', () => {
  const data = {
    courses: [course('a', 's', 3), course('b', 's', 4), course('c', 's', 2), course('d', 's', 1, { status: 'withdrawn' })],
    results: [result('a', { officialPercent: 91 })],
    components: [comp('b1', 'b', 100, 75), comp('c1', 'c', 50, 90)],
  };
  const avg = m.average(m.semesterLines(data, 's', sys4));
  near(avg.value, (4 * 3 + 2 * 4) / 7, 'GPA');
  assert.equal(avg.credits, 7); assert.equal(avg.estimated, true);
  assert.equal(avg.missing.map((l) => l.course.id).join(), 'c');
  assert.equal(avg.notCounted.map((l) => l.course.id).join(), 'd');
});

test('semester average on a 100-point scale and on a custom 5-point scale', () => {
  const data = { courses: [course('a', 's', 3), course('b', 's', 1)], results: [result('a', { officialPercent: 80 }), result('b', { officialPercent: 60 })], components: [] };
  near(m.average(m.semesterLines(data, 's', sysP)).value, 75, 'percent average');
  near(m.average(m.semesterLines(data, 's', sys5)).value, (2.5 * 3 + 0) / 4, '5-point average');
  assert.equal(m.average(m.semesterLines({ courses: [course('z', 's', 0)], results: [result('z', { officialPercent: 90 })], components: [] }, 's', sys4)).value, null, 'zero credits → no average');
});

test('cumulative: previous record + semesters on the same scale; another scale left out and listed', () => {
  const def = { ...sys4, priorHours: 30, priorValue: 3 };
  const data = {
    systems: [def, sysP],
    semesters: [sem('s1', '2026-02-01'), sem('s2', '2026-09-01'), sem('s3', '2027-02-01', { gradingSystemId: 'sp' })],
    courses: [course('a', 's1', 3), course('b', 's2', 3), course('c', 's3', 3)],
    results: [result('a', { officialPercent: 95 }), result('b', { officialPercent: 75 }), result('c', { officialPercent: 99 })],
    components: [],
  };
  const cu = m.cumulative(data);
  assert.equal(cu.status, 'ok');
  near(cu.value, (30 * 3 + 3 * 4 + 3 * 2) / 36, 'cumulative');
  assert.equal(cu.otherScale.map((s) => s.id).join(), 's3');
  assert.equal(m.cumulative({ ...data, systems: [{ ...sys4, isDefault: false }] }).status, 'noDefault');
});

test('cumulative: a repeated course — asks for the rule, then replace or both (Q-25)', () => {
  const data = (retake) => ({
    systems: [{ ...sys4, retake }],
    semesters: [sem('s1', '2026-02-01'), sem('s2', '2026-09-01')],
    courses: [course('old', 's1', 3), course('new', 's2', 3)],
    results: [result('old', { officialPercent: 50 }), result('new', { officialPercent: 85, retakeOf: 'old' })],
    components: [],
  });
  assert.equal(m.cumulative(data(null)).status, 'needsRetakeRule');
  const rep = m.cumulative(data('replace'));
  near(rep.value, 3, 'replace: only the later attempt'); assert.equal(rep.replaced.map((c) => c.id).join(), 'old');
  near(m.cumulative(data('all')).value, 1.5, 'all: both attempts');
});

test('final: needed percentage, impossible above 100, guaranteed at 0 or less (Q-29)', () => {
  const cs = [comp('q', 'c', 20, 18, { maxScore: 20 }), comp('mid', 'c', 30, 70), comp('fin', 'c', 50, null, { isFinal: true, maxScore: 60 })];
  const need = m.finalNeed(cs, 80, 'none');
  assert.equal(need.status, 'ok'); near(need.needed, (80 - 18 - 21) / 50 * 100, 'needed %'); assert.equal(need.state, 'possible');
  near(need.neededScore, need.needed / 100 * 60, 'needed out of the final max');
  assert.equal(m.finalNeed(cs, 100, 'none').state, 'impossible');
  assert.equal(m.finalNeed(cs, 30, 'none').state, 'guaranteed');
  near(m.finalNeed(cs, 80, 'round').needed, (79.5 - 39) / 50 * 100, 'rounding lowers the threshold');
});

test('final: a missing mark is asked for, never assumed; filled values on request only', () => {
  const cs = [comp('q', 'c', 20, null), comp('mid', 'c', 30, 70), comp('fin', 'c', 50, null, { isFinal: true })];
  const need = m.finalNeed(cs, 80, 'none');
  assert.equal(need.status, 'needOthers'); assert.equal(need.missing.map((c) => c.id).join(), 'q');
  const filled = m.finalNeed(cs, 80, 'none', { q: 70 });
  assert.equal(filled.status, 'ok'); near(filled.needed, (80 - 14 - 21) / 50 * 100, 'with the filled quiz');
  assert.equal(m.finalNeed(cs.slice(1), 80, 'none').status, 'weights', 'weights must add up to 100');
  assert.equal(m.finalNeed(cs.slice(0, 2), 80, 'none').status, 'noFinal');
  assert.equal(m.finalNeed([comp('a', 'c', 50, 80), comp('f', 'c', 50, 90, { isFinal: true })], 80, 'none').status, 'finalDone');
  assert.equal(m.finalNeed([comp('a', 'c', 50, 80), comp('f', 'c', 50, 90, { isFinal: true, expected: true })], 80, 'none').status, 'ok', 'an expected final is still to come');
  assert.equal(m.percentForLetter('b', sys4), 80);
});

test('targets: average needed in the remaining hours; impossible / guaranteed / reached (Q-27)', () => {
  const t = m.targetNeed(3.2, { sum: 3 * 9, credits: 9 }, 6, 4);
  assert.equal(t.status, 'possible'); near(t.needed, (3.2 * 15 - 27) / 6, 'needed');
  assert.equal(m.targetNeed(3.9, { sum: 2 * 30, credits: 30 }, 3, 4).status, 'impossible');
  assert.equal(m.targetNeed(1, { sum: 4 * 30, credits: 30 }, 3, 4).status, 'guaranteed');
  const done = m.targetNeed(3, { sum: 3.2 * 10, credits: 10 }, 0, 4);
  assert.equal(done.status, 'noRemaining'); assert.equal(done.reached, true);
  const lines = m.semesterLines({ courses: [course('a', 's', 3), course('b', 's', 3), course('p', 's', 1)], results: [result('a', { officialPercent: 90 }), result('p', { mode: 'pass_fail' })], components: [comp('b1', 'b', 100, 85)] }, 's', sys4);
  const parts = m.semesterTargetParts(lines);
  assert.deepEqual(parts, { known: { sum: 12, credits: 3 }, remaining: 3 }, 'estimates are remaining, pass/fail is out');
});

test('scenario: typed percentages replace the outcome of those courses only, nothing saved', () => {
  const data = { courses: [course('a', 's', 3), course('b', 's', 3)], results: [result('a', { officialPercent: 70 })], components: [] };
  const avg = m.average(m.semesterLines(data, 's', sys4, { a: 95, b: 85 }));
  near(avg.value, 3.5, 'scenario GPA'); assert.equal(avg.estimated, true);
  assert.equal(m.average(m.semesterLines(data, 's', sys4)).value, 2, 'without the scenario');
});

test('forms: numbers typed with Arabic digits or a comma; database limits mirrored', () => {
  assert.equal(m.parseNum('٣٫٥'), 3.5); assert.equal(m.parseNum('3,25'), 3.25); assert.equal(m.parseNum('abc'), null); assert.equal(m.parseNum('-1'), null);
  const d = m.systemDraftOf(sys4);
  assert.equal(m.validateSystem({ ...d, maxPoints: '11' }).errors.maxPoints, 'maxPoints');
  assert.equal(m.validateSystem({ ...d, boundaries: d.boundaries.filter((b) => b.min !== '0') }).errors.boundaries, 'needZero');
  assert.equal(m.validateSystem({ ...d, boundaries: [...d.boundaries, { letter: 'a', min: '95', points: '4' }] }).rows[5], 'letterTwice');
  assert.equal(m.validateSystem({ ...d, boundaries: d.boundaries.map((b, i) => (i === 0 ? { ...b, points: '5' } : b)) }).rows[0], 'points');
  assert.equal(m.validateSystem({ ...d, priorHours: '30' }).errors.prior, 'priorBoth');
  assert.equal(m.validateSystem({ ...d, priorHours: '30', priorValue: '4.5' }).errors.prior, 'priorValue');
  assert.equal(m.validateComponent({ ...m.blankComponent(), name: 'x', weight: '60' }, 50).weight, 'weightsOver');
  assert.equal(m.validateComponent({ ...m.blankComponent(), name: 'x', weight: '10', score: '120' }, 0).score, 'scoreOver');
  assert.equal(m.validateComponent({ ...m.blankComponent(), name: 'x', weight: '10', expected: true }, 0).score, 'expectedNeedsScore');
  assert.equal(m.validTarget('3.75', 4), 3.75); assert.equal(m.validTarget('5', 4), null); assert.equal(m.validPercent('100.5'), null);
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} grade unit tests passed`);
process.exit(failed ? 1 : 0);
