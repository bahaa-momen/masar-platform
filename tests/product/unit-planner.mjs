// Phase 4B — unit tests of the pure semester-planner rules (product/student/planner/model.ts)
// and of the plan items in the unified calendar (product/student/planning/model.ts).
// Plain Node 22 with type stripping:
//   node tests/product/unit-planner.mjs
// Same resolve hook as unit-focus.mjs (extension-less product imports).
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
const m = await import('../../product/student/planner/model.ts');
const cal = await import('../../product/student/planning/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`); } };
const HEB = 'Asia/Hebron';
const SAT = 6;

const sem = { id: 'sem', name: 'Fall', startsOn: '2026-09-01', endsOn: '2027-01-20', isCurrent: true, notes: '' };
const other = { id: 'sem2', name: 'Spring', startsOn: '2027-02-01', endsOn: '2027-06-15', isCurrent: false, notes: '' };
const course = (id, semesterId = 'sem', o = {}) => ({ id, semesterId, specializationId: null, name: id.toUpperCase(), code: '', section: '', instructors: [], description: '', credits: 3, color: 'brand', icon: 'book', status: 'in_progress', archivedAt: null, notes: '', updatedAt: '', ...o });
const courses = [course('a'), course('b'), course('z', 'sem2')];
const lec = (id, courseId, startsAt, o = {}) => ({ id, courseId, entryId: null, source: 'manual', number: null, title: '', topic: '', startsAt, durationMinutes: 60, room: '', studyStatus: 'not_started', attendance: 'unrecorded', cancelledAt: null, rescheduled: false, notes: '', ...o });
const task = (id, o = {}) => ({ id, courseId: 'a', examId: null, seriesId: null, occurrenceOn: null, detached: false, title: id, description: '', dueAt: null, allDay: false, timeZone: HEB, priority: 'medium', status: 'todo', completedAt: null, archivedAt: null, updatedAt: '', ...o });
const exam = (id, courseId, startsAt, kind = 'midterm') => ({ id, courseId, kind, title: '', startsAt, durationMinutes: 90, location: '', topics: '', prepPlan: '', readiness: null, notes: '' });
const ses = (id, startedAt, seconds, o = {}) => ({ id, source: 'timer', status: 'finished', courseId: 'a', lectureId: null, taskId: null, examId: null, startedAt, endedAt: startedAt, lastSeenAt: startedAt, segmentStartedAt: startedAt, activeSeconds: seconds, plannedMinutes: null, cycles: 0, timeZone: HEB, note: '', updatedAt: startedAt, planItemId: null, ...o });
const item = (id, day, minutes, o = {}) => ({ id, planId: 'w1', day, courseId: 'a', lectureId: null, taskId: null, examId: null, title: '', plannedMinutes: minutes, position: 0, status: 'planned', completedAt: null, ...o });
const goal = (o) => ({ id: 'g', semesterId: 'sem', courseId: null, kind: 'study_hours', title: '', target: 10, done: false, doneAt: null, notes: '', ...o });

// Week of Sat 5 Dec 2026 – Fri 11 Dec 2026 (the default first weekday is Saturday, D-26)
const WEEK = { from: '2026-12-05', to: '2026-12-11' };

test('weekOf / weekDays: the week by the student\'s first weekday', () => {
  assert.deepEqual(m.weekOf('2026-12-08', SAT), WEEK);
  assert.deepEqual(m.weekOf('2026-12-05', SAT), WEEK);
  assert.deepEqual(m.weekOf('2026-12-08', 0), { from: '2026-12-06', to: '2026-12-12' }, 'a Sunday-first week');
  assert.deepEqual(m.weekDays('2026-12-05'), ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
});

test('planFor finds the plan covering a day (even one made with another first weekday)', () => {
  const plans = [{ id: 'w1', weekStart: '2026-12-05', note: '', review: '' }, { id: 'w2', weekStart: '2026-12-13', note: '', review: '' }];
  assert.equal(m.planFor(plans, '2026-12-11').id, 'w1');
  assert.equal(m.planFor(plans, '2026-12-13').id, 'w2');
  assert.equal(m.planFor(plans, '2026-12-12'), null, 'a day no plan covers');
});

test('itemsIn sorts by day, then order in the day; nextPosition goes to the end of the day', () => {
  const list = [item('c', '2026-12-06', 30, { position: 1 }), item('a', '2026-12-06', 30, { position: 0 }), item('b', '2026-12-05', 30), item('x', '2026-12-12', 30)];
  assert.deepEqual(m.itemsIn(list, WEEK).map((i) => i.id), ['b', 'a', 'c']);
  assert.equal(m.nextPosition(list, '2026-12-06'), 2);
  assert.equal(m.nextPosition(list, '2026-12-07'), 0);
});

test('planned vs actual per course: planned = items of the week (carried ones too), actual = finished sessions of the week', () => {
  const items = [item('1', '2026-12-05', 60), item('2', '2026-12-06', 30, { status: 'done' }), item('3', '2026-12-07', 45, { courseId: 'b', status: 'carried' }), item('4', '2026-12-12', 99)];
  const sessions = [
    ses('s1', '2026-12-05T08:00:00Z', 3000), // a, 50 min
    ses('s2', '2026-12-09T08:00:00Z', 1200, { courseId: null }), // no course
    ses('s3', '2026-12-12T08:00:00Z', 9999), // next week
    ses('s4', '2026-12-06T08:00:00Z', 600, { status: 'running' }), // open: never counts
  ];
  const r = m.compare(items, sessions, WEEK, HEB);
  assert.deepEqual(r.total, { courseId: null, plannedMinutes: 135, actualSeconds: 4200, itemsTotal: 3, itemsDone: 1 });
  assert.deepEqual(r.rows.map((x) => [x.courseId, x.plannedMinutes, x.actualSeconds, x.itemsDone, x.itemsTotal]),
    [['a', 90, 3000, 1, 2], ['b', 45, 0, 0, 1], [null, 0, 1200, 0, 0]]);
  assert.equal(m.planRatio(90, 3000).toFixed(3), (50 / 90).toFixed(3));
  assert.equal(m.planRatio(0, 3000), null, 'no ratio without a plan');
});

test('a session counts on the local day it started (Hebron), for the week edges', () => {
  // 23:30 UTC on Fri 4 Dec = 01:30 on Sat 5 Dec in Hebron (UTC+2): inside the week
  const r = m.compare([], [ses('s', '2026-12-04T23:30:00Z', 600)], WEEK, HEB);
  assert.equal(r.total.actualSeconds, 600);
});

test('itemActualSeconds: finished sessions started from the item only', () => {
  const sessions = [ses('s1', '2026-12-05T08:00:00Z', 1800, { planItemId: 'i1' }), ses('s2', '2026-12-05T09:00:00Z', 600, { planItemId: 'i1', status: 'running' }), ses('s3', '2026-12-05T10:00:00Z', 900)];
  assert.equal(m.itemActualSeconds(sessions, 'i1'), 1800);
});

test('semesterCalendarWeeks covers the semester with whole weeks', () => {
  const w = m.semesterCalendarWeeks({ startsOn: '2026-09-01', endsOn: '2026-09-30' }, SAT); // Tue 1 Sep
  assert.equal(w[0].from, '2026-08-29', 'the week containing the first day');
  assert.equal(w[w.length - 1].to >= '2026-09-30', true);
  assert.equal(w.length, 5);
});

test('workload per week: lectures (not cancelled), tasks due (not archived), exams, planned, actual; and the busiest week', () => {
  const s = { ...sem, startsOn: '2026-11-28', endsOn: '2026-12-18' };
  const data = {
    courses,
    lectures: [lec('l1', 'a', '2026-12-06T08:00:00Z'), lec('l2', 'a', '2026-12-07T08:00:00Z', { cancelledAt: '2026-12-01T00:00:00Z' }), lec('l3', 'z', '2026-12-06T08:00:00Z')],
    tasks: [task('t1', { dueAt: '2026-12-08T10:00:00Z' }), task('t2', { dueAt: '2026-12-09T10:00:00Z', archivedAt: '2026-12-01T00:00:00Z' }), task('t3', { courseId: null, dueAt: '2026-12-10T10:00:00Z' }), task('t4', { courseId: 'z', dueAt: '2026-12-10T10:00:00Z' })],
    exams: [exam('x1', 'a', '2026-12-09T07:00:00Z'), exam('x2', 'b', '2026-12-15T07:00:00Z')],
    items: [item('i', '2026-12-06', 60)],
    sessions: [ses('s', '2026-12-06T08:00:00Z', 1800)],
  };
  const load = m.workload(data, s, SAT, '2026-12-07', HEB);
  assert.equal(load.length, 3);
  const mid = load[1];
  assert.deepEqual([mid.from, mid.lectures, mid.tasksDue, mid.exams, mid.plannedMinutes, mid.actualSeconds, mid.current], ['2026-12-05', 1, 2, 1, 60, 1800, true]);
  assert.deepEqual([load[2].exams, load[2].current], [1, false]);
  assert.deepEqual(m.busiestWeeks(load), ['2026-12-05']);
  assert.deepEqual(m.busiestWeeks([{ ...mid, tasksDue: 0, exams: 0 }]), [], 'no busiest week without deadlines');
});

test('upcoming deadlines: open tasks and exams of the semester in the next 14 days, soonest first', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  const data = {
    courses,
    tasks: [task('late', { dueAt: '2026-12-04T10:00:00Z' }), task('soon', { dueAt: '2026-12-07T10:00:00Z' }), task('done', { dueAt: '2026-12-07T10:00:00Z', status: 'done' }),
      task('far', { dueAt: '2027-01-10T10:00:00Z' }), task('other', { courseId: 'z', dueAt: '2026-12-08T10:00:00Z' })],
    exams: [exam('x', 'a', '2026-12-06T07:00:00Z'), exam('xz', 'z', '2026-12-06T07:00:00Z')],
  };
  assert.deepEqual(m.upcomingDeadlines(data, sem, now, HEB).map((d) => `${d.kind}:${d.id}`), ['exam:x', 'task:soon']);
});

test('unfinished: overdue tasks, backlog lectures, plan items of past days still planned', () => {
  const now = new Date('2026-12-08T10:00:00Z');
  const data = {
    courses,
    tasks: [task('late', { dueAt: '2026-12-07T10:00:00Z' }), task('lateDone', { dueAt: '2026-12-07T10:00:00Z', status: 'done' }), task('todayAllDay', { dueAt: '2026-12-07T22:00:00Z', allDay: true })],
    lectures: [lec('l1', 'a', '2026-12-07T08:00:00Z'), lec('l2', 'a', '2026-12-07T08:00:00Z', { studyStatus: 'done' }), lec('l3', 'a', '2026-12-09T08:00:00Z')],
    items: [item('i1', '2026-12-06', 30), item('i2', '2026-12-06', 30, { status: 'done' }), item('i3', '2026-12-08', 30), item('i4', '2026-12-06', 30, { status: 'carried' })],
  };
  assert.deepEqual(m.unfinished(data, sem, now, '2026-12-08', HEB), { overdueTasks: 1, backlogLectures: 1, openPastItems: 1 });
});

test('goal progress: study hours in the semester (course or all), lectures studied, tasks done, free goal', () => {
  const data = {
    courses,
    sessions: [ses('s1', '2026-10-01T08:00:00Z', 7200), ses('s2', '2026-10-02T08:00:00Z', 3600, { courseId: 'b' }), ses('s3', '2027-03-01T08:00:00Z', 9000), ses('s4', '2026-10-03T08:00:00Z', 600, { status: 'running' })],
    lectures: [lec('l1', 'a', '2026-10-01T08:00:00Z', { studyStatus: 'done' }), lec('l2', 'b', '2026-10-01T08:00:00Z', { studyStatus: 'done' }), lec('l3', 'a', '2026-10-01T08:00:00Z', { studyStatus: 'done', cancelledAt: '2026-09-30T00:00:00Z' }), lec('l4', 'z', '2027-03-01T08:00:00Z', { studyStatus: 'done' })],
    tasks: [task('t1', { status: 'done' }), task('t2', { status: 'done', courseId: 'z' }), task('t3', { status: 'done', courseId: null, completedAt: '2026-10-05T10:00:00Z' }), task('t4', { status: 'done', courseId: null, completedAt: '2027-03-05T10:00:00Z' }), task('t5')],
  };
  const hrs = m.goalProgress(goal({ target: 2 }), data, sem, HEB);
  assert.deepEqual([hrs.current, hrs.ratio, hrs.done], [10800, 1.5, true], 'all courses: 3 h of 2 h (over 100% kept in the number)');
  assert.equal(m.goalProgress(goal({ target: 4, courseId: 'b' }), data, sem, HEB).ratio, 0.25, 'one course: 1 h of 4 h');
  assert.equal(m.goalProgress(goal({ kind: 'lectures_done', target: 4 }), data, sem, HEB).current, 2, 'lectures of the semester, cancelled left out');
  assert.equal(m.goalProgress(goal({ kind: 'lectures_done', target: 4, courseId: 'a' }), data, sem, HEB).current, 1);
  assert.equal(m.goalProgress(goal({ kind: 'tasks_done', target: 4 }), data, sem, HEB).current, 2, 'tasks of the semester courses + a course-less one done during it');
  assert.deepEqual(m.goalProgress(goal({ kind: 'custom', target: null, title: 'x', done: true }), data, sem, HEB), { current: 1, target: null, ratio: 1, done: true });
  assert.equal(m.goalProgress(goal({ kind: 'custom', target: null, title: 'x' }), data, sem, HEB).done, false);
});

test('goal form: ranges as in the database; a free goal needs a title and has no target', () => {
  assert.deepEqual(m.validateGoal({ kind: 'study_hours', courseId: '', title: '', target: '120', notes: '' }), {});
  assert.deepEqual(m.validateGoal({ kind: 'study_hours', courseId: '', title: '', target: '0', notes: '' }), { target: 'hours' });
  assert.deepEqual(m.validateGoal({ kind: 'study_hours', courseId: '', title: '', target: '2001', notes: '' }), { target: 'hours' });
  assert.deepEqual(m.validateGoal({ kind: 'tasks_done', courseId: '', title: '', target: 'x', notes: '' }), { target: 'count' });
  assert.deepEqual(m.validateGoal({ kind: 'custom', courseId: '', title: '  ', target: '', notes: '' }), { title: 'required' });
  assert.deepEqual(m.goalInputOf({ kind: 'custom', courseId: '', title: ' Join a club ', target: '9', notes: '' }, 'sem'),
    { semesterId: 'sem', kind: 'custom', courseId: null, title: 'Join a club', target: null, notes: '' });
  assert.equal(m.goalInputOf({ kind: 'lectures_done', courseId: 'a', title: '', target: '20', notes: '' }, 'sem').target, 20);
});

test('item form: a day of the week, 5–720 minutes, something to show; links to one item', () => {
  const ok = { day: '2026-12-06', courseId: 'a', linkKind: 'none', linkId: '', title: '', minutes: '60' };
  assert.deepEqual(m.validateItem(ok, WEEK), {});
  assert.deepEqual(m.validateItem({ ...ok, day: '2026-12-12' }, WEEK), { day: 'day' });
  assert.deepEqual(m.validateItem({ ...ok, minutes: '4' }, WEEK), { minutes: 'minutes' });
  assert.deepEqual(m.validateItem({ ...ok, minutes: '721' }, WEEK), { minutes: 'minutes' });
  assert.deepEqual(m.validateItem({ ...ok, courseId: '' }, WEEK), { title: 'what' });
  assert.deepEqual(m.validateItem({ ...ok, linkKind: 'task' }, WEEK), { linkId: 'pickItem' });
  assert.deepEqual(m.itemInputOf({ ...ok, linkKind: 'lecture', linkId: 'l1', title: ' Ch 3 ' }),
    { day: '2026-12-06', courseId: 'a', title: 'Ch 3', plannedMinutes: 60, lectureId: 'l1', taskId: null, examId: null });
  assert.deepEqual(m.itemDraftOf(item('i', '2026-12-06', 45, { examId: 'x' })), { day: '2026-12-06', courseId: 'a', linkKind: 'exam', linkId: 'x', title: '', minutes: '45' });
});

test('a focus session started from an item carries its links, its minutes and the item', () => {
  assert.deepEqual(m.sessionStartOf(item('i', '2026-12-06', 45, { lectureId: 'l1' })),
    { links: { courseId: 'a', lectureId: 'l1', taskId: null, examId: null }, plannedMinutes: 45, planItemId: 'i' });
});

test('Q-18: plan items in the calendar — on their day, can be hidden, carried ones only in the week they went to', () => {
  const data = { courses: [...courses, course('arch', 'sem', { archivedAt: '2026-10-01T00:00:00Z' })], lectures: [], tasks: [], exams: [], events: [], sessions: [],
    items: [item('i1', '2026-12-06', 45, { title: 'Ch 3' }), item('i2', '2026-12-06', 30, { status: 'carried' }), item('i3', '2026-12-07', 20, { status: 'done', courseId: 'b' }), item('i4', '2026-12-07', 20, { courseId: 'arch' })] };
  const hrefs = { lecture: (id) => id, task: (id) => id, exam: (id) => id, event: (id) => id, plan: (day) => `#plan/${day}` };
  const out = cal.calendarItems(data, HEB, () => '', hrefs);
  assert.deepEqual(out.get('2026-12-06').map((x) => [x.kind, x.id, x.title, x.minutes, x.href, x.allDay]), [['plan', 'i1', 'Ch 3', 45, '#plan/2026-12-06', true]]);
  assert.deepEqual(out.get('2026-12-07').map((x) => [x.id, x.title, x.done]), [['i3', 'B', true]], 'no title: the course name; done marked; archived course left out');
  const hidden = cal.calendarItems(data, HEB, () => '', hrefs, new Set(cal.CAL_KINDS.filter((k) => k !== 'plan')));
  assert.equal(hidden.size, 0);
  assert.equal(cal.calendarItems(data, HEB, () => '', { ...hrefs, plan: undefined }).size, 0, 'without a planner link nothing is added (earlier callers unchanged)');
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} planner rule tests passed`);
process.exit(failed ? 1 : 0);
