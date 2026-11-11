// Phase 3A — unit tests of the pure course/semester rules (product/student/courses/model.ts).
// Runs with plain Node 22 (type stripping): node tests/product/unit-courses.mjs
import assert from 'node:assert/strict';
const m = await import('../../product/student/courses/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`); } };
const sem = (id, name, startsOn, endsOn, isCurrent = false) => ({ id, name, startsOn, endsOn, isCurrent, notes: '' });
const course = (o) => ({ id: 'c', semesterId: 's1', specializationId: null, name: 'Circuits', code: 'EE201', section: '', instructors: [], description: '', credits: 3, color: 'brand', icon: 'book', status: 'in_progress', archivedAt: null, notes: '', updatedAt: '2026-11-01T00:00:00Z', ...o });

test('todayIn: the local day follows the student time zone (22:30 UTC is already the next day in Hebron)', () => {
  const t = new Date('2026-11-10T22:30:00Z');
  assert.equal(m.todayIn('Asia/Hebron', t), '2026-11-11');
  assert.equal(m.todayIn('UTC', t), '2026-11-10');
});
test('isIsoDate: rejects impossible dates', () => {
  assert.ok(m.isIsoDate('2028-02-29'));
  assert.ok(!m.isIsoDate('2027-02-29'));
  assert.ok(!m.isIsoDate('2026-13-01'));
  assert.ok(!m.isIsoDate('1/9/2026'));
});
test('semesterPhase: upcoming / ongoing (inclusive ends) / ended', () => {
  const s = sem('a', 'A', '2026-09-01', '2027-01-20');
  assert.equal(m.semesterPhase(s, '2026-08-31'), 'upcoming');
  assert.equal(m.semesterPhase(s, '2026-09-01'), 'ongoing');
  assert.equal(m.semesterPhase(s, '2027-01-20'), 'ongoing');
  assert.equal(m.semesterPhase(s, '2027-01-21'), 'ended');
});
test('semesterWeeks: week 1 starts on the first day; total rounds up', () => {
  const s = sem('a', 'A', '2026-09-01', '2026-12-21'); // 112 days = 16 weeks
  assert.deepEqual(m.semesterWeeks(s, '2026-09-01'), { total: 16, current: 1 });
  assert.deepEqual(m.semesterWeeks(s, '2026-09-08'), { total: 16, current: 2 });
  assert.deepEqual(m.semesterWeeks(s, '2026-12-21'), { total: 16, current: 16 });
  assert.deepEqual(m.semesterWeeks(s, '2027-01-01'), { total: 16, current: null });
  assert.equal(m.semesterWeeks(sem('b', 'B', '2026-09-01', '2026-12-22'), '2026-09-01').total, 17);
});
test('Q-3 suggestedCurrent: only when no current semester and exactly one contains today', () => {
  const a = sem('a', 'A', '2026-09-01', '2027-01-20');
  const b = sem('b', 'B', '2027-02-01', '2027-06-15');
  assert.equal(m.suggestedCurrent([a, b], '2026-11-11')?.id, 'a');
  assert.equal(m.suggestedCurrent([a, b], '2027-01-25'), null);
  assert.equal(m.suggestedCurrent([a, { ...b, isCurrent: true }], '2026-11-11'), null);
  assert.equal(m.suggestedCurrent([a, sem('c', 'C', '2026-10-01', '2026-12-01')], '2026-11-11'), null);
});
test('defaultSemesterId: current, else running today, else the latest by start date', () => {
  const a = sem('a', 'A', '2026-09-01', '2027-01-20');
  const b = sem('b', 'B', '2027-02-01', '2027-06-15');
  assert.equal(m.defaultSemesterId([a, { ...b, isCurrent: true }], '2026-11-11'), 'b');
  assert.equal(m.defaultSemesterId([a, b], '2026-11-11'), 'a');
  assert.equal(m.defaultSemesterId([a, b], '2027-01-25'), 'b');
  assert.equal(m.defaultSemesterId([], '2027-01-25'), null);
});
test('creditTotal: withdrawn and archived courses do not count; halves add up', () => {
  const list = [course({ credits: 3 }), course({ credits: 1.5 }), course({ credits: 3, status: 'withdrawn' }), course({ credits: 2, archivedAt: '2026-11-01' }), course({ credits: 3, status: 'completed' })];
  assert.equal(m.creditTotal(list), 7.5);
});
test('validateSemester: required, dates, end after start, at most a year, unique name', () => {
  const ok = { name: 'Fall 2026', startsOn: '2026-09-01', endsOn: '2027-01-20', isCurrent: false, notes: '' };
  assert.deepEqual(m.validateSemester(ok, []), {});
  assert.equal(m.validateSemester({ ...ok, name: '  ' }, []).name, 'required');
  assert.equal(m.validateSemester({ ...ok, endsOn: '2026-09-01' }, []).endsOn, 'endAfterStart');
  assert.equal(m.validateSemester({ ...ok, endsOn: '2027-09-03' }, []).endsOn, 'maxYear');
  assert.equal(m.validateSemester({ ...ok, startsOn: '2026-02-30' }, []).startsOn, 'date');
  assert.equal(m.validateSemester({ ...ok, name: 'FALL 2026 ' }, [sem('x', 'Fall 2026', '2026-09-01', '2027-01-20')]).name, 'duplicateSemester');
  assert.deepEqual(m.validateSemester(ok, [sem('x', 'Fall 2026', '2026-09-01', '2027-01-20')], 'x'), {});
});
test('parseCredits: 0–20 in steps of 0.5, comma accepted', () => {
  assert.equal(m.parseCredits('3'), 3);
  assert.equal(m.parseCredits('1,5'), 1.5);
  assert.equal(m.parseCredits('0'), 0);
  assert.equal(m.parseCredits('2.3'), null);
  assert.equal(m.parseCredits('21'), null);
  assert.equal(m.parseCredits('-1'), null);
  assert.equal(m.parseCredits(''), null);
});
test('validateCourse: same rules as the database (code unique per semester, ≤5 instructors, no duplicates)', () => {
  const d = { name: 'Circuits', code: 'EE201', section: '2', semesterId: 's1', specializationId: '', credits: '3', instructors: ['Dr. A', ''], description: '', status: 'in_progress' };
  assert.deepEqual(m.validateCourse(d, []), {});
  assert.equal(m.validateCourse({ ...d, name: '' }, []).name, 'required');
  assert.equal(m.validateCourse({ ...d, code: 'ee201' }, [course({ id: 'o' })]).code, 'duplicateCode');
  assert.deepEqual(m.validateCourse({ ...d, code: 'ee201' }, [course({ id: 'o', semesterId: 's2' })]), {});
  assert.deepEqual(m.validateCourse(d, [course({ id: 'self' })], 'self'), {});
  assert.equal(m.validateCourse({ ...d, instructors: ['a', 'b', 'c', 'd', 'e', 'f'] }, []).instructors, 'instructorsMax');
  assert.equal(m.validateCourse({ ...d, instructors: ['Dr. A', 'dr. a'] }, []).instructors, 'instructorDuplicate');
  assert.equal(m.validateCourse({ ...d, credits: 'x' }, []).credits, 'credits');
  assert.equal(m.validateCourse({ ...d, semesterId: '' }, []).semesterId, 'required');
});
test('filterCourses: semester, status, archived, search in name/code/instructors, sorts', () => {
  const list = [
    course({ id: '1', name: 'Physics', code: 'PH101', credits: 4, instructors: ['Dr. Noor'] }),
    course({ id: '2', name: 'Circuits', code: 'EE201', credits: 3 }),
    course({ id: '3', name: 'Old', code: 'X1', archivedAt: '2026-10-01' }),
    course({ id: '4', name: 'Calculus', code: 'MA101', semesterId: 's2', status: 'completed' }),
  ];
  const f = { semesterId: 's1', status: 'all', archived: false, term: '', sort: 'name', lang: 'en' };
  assert.deepEqual(m.filterCourses(list, f).map((c) => c.id), ['2', '1']);
  assert.deepEqual(m.filterCourses(list, { ...f, archived: true }).map((c) => c.id), ['3']);
  assert.deepEqual(m.filterCourses(list, { ...f, semesterId: 'all', status: 'completed' }).map((c) => c.id), ['4']);
  assert.deepEqual(m.filterCourses(list, { ...f, term: 'noor' }).map((c) => c.id), ['1']);
  assert.deepEqual(m.filterCourses(list, { ...f, sort: 'credits' }).map((c) => c.id), ['1', '2']);
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} course unit tests passed`);
process.exit(failed ? 1 : 0);
