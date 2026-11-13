// Phase 5B — unit tests of the early-warning rules (product/student/insights/model.ts):
// each of the seven rules fires on the records that support it and stays silent otherwise,
// sensitivity changes the limits, a turned-off rule is silent, the §17 example plan (lectures over
// the first days, the last two days for revision), and the answer rules (dismissed until the
// evidence changes, later until its time, accepted listed as handled).
//   node tests/product/unit-insights.mjs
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
const m = await import('../../product/student/insights/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

const Z = 'Asia/Hebron';
// "now": Wednesday 2026-11-18 10:00 in Hebron (UTC+2); weeks start on Saturday (6)
const now = new Date('2026-11-18T08:00:00Z');
const c = { now, today: '2026-11-18', zone: Z, weekStart: 6 };
const at = (day, hm = '10:00') => new Date(`${day}T${hm}:00+02:00`).toISOString();
const add = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const sem = { id: 's', name: 'Fall', startsOn: '2026-09-05', endsOn: '2027-01-20', isCurrent: true, notes: '' };
const course = (id, credits = 3, o = {}) => ({ id, semesterId: 's', specializationId: null, name: id, code: '', section: '', instructors: [], description: '', credits, color: 'brand', icon: 'book', status: 'in_progress', archivedAt: null, notes: '', updatedAt: '', ...o });
const lecture = (id, courseId, day, o = {}) => ({ id, courseId, entryId: null, startsAt: at(day), durationMinutes: 60, timeZone: Z, title: '', number: null, topic: '', room: '', studyStatus: 'not_started', attendance: null, notes: '', cancelledAt: null, ...o });
const task = (id, courseId, day, o = {}) => ({ id, courseId, examId: null, title: id, description: '', dueAt: at(day, '23:00'), allDay: false, timeZone: Z, priority: 'medium', status: 'todo', archivedAt: null, ...o });
const exam = (id, courseId, day, o = {}) => ({ id, courseId, kind: 'midterm', title: id, startsAt: at(day), durationMinutes: 90, ...o });
const session = (id, courseId, day, minutes, o = {}) => ({ id, courseId, lectureId: null, taskId: null, examId: null, startedAt: at(day, '12:00'), status: 'finished', activeSeconds: minutes * 60, ...o });
const base = (o = {}) => ({ semesters: [sem], courses: [course('A'), course('B')], lectures: [], tasks: [], exams: [], items: [], sessions: [], ...o });
const S = (sensitivity = 'medium', disabled = []) => ({ sensitivity, disabled });
const keys = (list) => list.map((i) => i.key).join(',');

test('quiet: no warning on an empty or tidy record', () => {
  assert.equal(m.computeInsights(base(), c, S('high')).length, 0);
});

test('§17 example: six unstudied lectures and an exam in five days → lectures over three days, the last two for revision', () => {
  const lectures = Array.from({ length: 6 }, (_, i) => lecture(`l${i}`, 'A', add('2026-11-01', i)));
  const out = m.computeInsights(base({ lectures, exams: [exam('x', 'A', '2026-11-23')] }), c, S());
  assert.equal(keys(out), 'exam_unprepared', 'one warning (the backlog of that course is not warned twice)');
  const w = out[0];
  assert.equal(w.params.days, 5); assert.equal(w.params.lectures, 6);
  assert.deepEqual([...new Set(w.plan.filter((p) => p.lectureId).map((p) => p.day))], ['2026-11-18', '2026-11-19', '2026-11-20'], 'lectures over the first three days');
  assert.deepEqual(w.plan.filter((p) => p.examId).map((p) => p.day), ['2026-11-21', '2026-11-22'], 'revision on the last two days');
  assert.ok(w.evidence.some((e) => e.kind === 'exam' && e.id === 'x') && w.evidence.filter((e) => e.kind === 'lecture').length === 6, 'evidence lists the exam and the lectures');
});

test('exam: enough recent study and no backlog → silent; window and hours follow the sensitivity', () => {
  const data = base({ courses: [course('A')], exams: [exam('x', 'A', '2026-11-22')], sessions: [session('s1', 'A', '2026-11-15', 150)] });
  assert.equal(m.computeInsights(data, c, S('medium')).length, 0, '2.5 h ≥ 2 h');
  assert.equal(keys(m.computeInsights(data, c, S('high'))), 'exam_unprepared', '2.5 h < 3 h on high');
  assert.equal(m.computeInsights(data, c, S('low')).length, 0, 'four days is beyond the 3-day window on low');
  assert.equal(m.computeInsights(data, c, S('high', ['exam_unprepared'])).length, 0, 'a turned-off rule is silent');
});

test('late tasks: the limit follows the sensitivity; plan spread from today', () => {
  const tasks = [task('t1', 'A', '2026-11-10'), task('t2', 'A', '2026-11-12'), task('t3', 'B', '2026-11-16'), task('ok', 'A', '2026-11-20'), task('done', 'A', '2026-11-10', { status: 'done' })];
  const data = base({ tasks });
  assert.equal(m.computeInsights(data, c, S('low')).length, 1);
  assert.equal(m.computeInsights(base({ tasks: tasks.slice(0, 2) }), c, S('low')).length, 0, '2 < 3 on low');
  const w = m.computeInsights(data, c, S())[0];
  assert.equal(w.key, 'overdue_tasks'); assert.equal(w.params.n, 3);
  assert.deepEqual(w.evidence.map((e) => e.id), ['t1', 't2', 't3']);
  assert.deepEqual(w.plan.map((p) => p.day), ['2026-11-18', '2026-11-19', '2026-11-20']);
});

test('lecture backlog per course (no near exam): two a day; a course under the limit is silent', () => {
  const lectures = [...Array.from({ length: 4 }, (_, i) => lecture(`a${i}`, 'A', add('2026-11-02', i))), lecture('b0', 'B', '2026-11-02'),
    lecture('done', 'A', '2026-11-01', { studyStatus: 'done' }), lecture('cancel', 'A', '2026-11-01', { cancelledAt: at('2026-10-30') }), lecture('future', 'A', '2026-11-25')];
  const out = m.computeInsights(base({ lectures }), c, S());
  assert.equal(keys(out), 'lecture_backlog'); assert.equal(out[0].subject, 'A'); assert.equal(out[0].params.n, 4);
  assert.deepEqual(out[0].plan.map((p) => p.day), ['2026-11-18', '2026-11-18', '2026-11-19', '2026-11-19']);
});

test('deadline cluster: three deadlines within three days → start the tasks before the first day', () => {
  const data = base({ tasks: [task('t1', 'A', '2026-11-24'), task('t2', 'B', '2026-11-25')], exams: [exam('x', 'B', '2026-11-26')],
    sessions: [session('s', 'B', '2026-11-15', 200)] });
  const out = m.computeInsights(data, c, S()).filter((i) => i.key === 'deadline_cluster');
  assert.equal(out.length, 1); assert.equal(out[0].subject, '2026-11-24'); assert.equal(out[0].params.n, 3);
  assert.ok(out[0].plan.length === 2 && out[0].plan.every((p) => p.day < '2026-11-24' && p.taskId), 'the tasks are started earlier');
  assert.equal(m.computeInsights(data, c, S('low')).filter((i) => i.key === 'deadline_cluster').length, 0, 'four needed on low');
});

test('uneven study: a course with a big share of the credits and little of the study time', () => {
  const data = base({ courses: [course('A', 3), course('B', 3), course('C', 1)], sessions: [session('s1', 'A', '2026-11-10', 200), session('s2', 'C', '2026-11-12', 40), session('s3', 'B', '2026-11-13', 10)] });
  const out = m.computeInsights(data, c, S());
  assert.equal(keys(out), 'course_neglected'); assert.equal(out[0].subject, 'B');
  assert.equal(out[0].params.share, 43); assert.equal(out[0].params.studyShare, 4);
  assert.equal(m.computeInsights(base({ sessions: [session('s1', 'A', '2026-11-10', 60)] }), c, S()).length, 0, 'under 2 h of study: no shares compared');
});

test('rising load: next week clearly busier than the last weeks', () => {
  const tasks = [task('p1', 'A', '2026-11-03'), task('p2', 'A', '2026-11-10', { status: 'done' }),
    ...['2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25'].map((d, i) => task(`n${i}`, i % 2 ? 'A' : 'B', d))];
  const out = m.computeInsights(base({ tasks }), c, S());
  assert.ok(out.some((i) => i.key === 'load_rising' && i.subject === '2026-11-21'), keys(out));
  const w = out.find((i) => i.key === 'load_rising');
  assert.ok(w.plan.every((p) => p.day <= '2026-11-20' && p.day >= '2026-11-18'), 'planned this week');
});

test('plan not followed two weeks in a row (≥ 3 items, under half done)', () => {
  const item = (id, day, status) => ({ id, planId: 'p', day, courseId: 'A', lectureId: null, taskId: null, examId: null, title: id, plannedMinutes: 60, position: 0, status, completedAt: null });
  const items = [item('a', '2026-11-08', 'done'), item('b', '2026-11-09', 'planned'), item('c', '2026-11-10', 'planned'),
    item('d', '2026-11-01', 'planned'), item('e', '2026-11-02', 'planned'), item('f', '2026-11-03', 'done')];
  const out = m.computeInsights(base({ items }), c, S());
  assert.equal(keys(out), 'plan_slipping'); assert.equal(out[0].plan.length, 0, 'no items forced: a suggestion only');
  assert.equal(m.computeInsights(base({ items: items.slice(0, 3) }), c, S()).length, 0, 'one week only: silent');
});

test('answers: dismissed until the evidence changes; later until its time; accepted stays as handled', () => {
  const w = { key: 'overdue_tasks', subject: 'all', fingerprint: 't1,t2' };
  const r = (o) => [{ id: 'r', ruleKey: 'overdue_tasks', subject: 'all', fingerprint: 't1,t2', status: 'dismissed', snoozedUntil: null, addedItems: [], ...o }];
  assert.equal(m.viewOf(w, [], now).state, 'new');
  assert.equal(m.viewOf(w, r({}), now).state, 'hidden');
  assert.equal(m.viewOf({ ...w, fingerprint: 't1,t2,t3' }, r({}), now).state, 'new', 'new evidence → shown again');
  assert.equal(m.viewOf(w, r({ status: 'snoozed', snoozedUntil: '2026-11-20T00:00:00Z' }), now).state, 'hidden');
  assert.equal(m.viewOf(w, r({ status: 'snoozed', snoozedUntil: '2026-11-17T00:00:00Z' }), now).state, 'new', 'later has passed');
  assert.equal(m.viewOf(w, r({ status: 'accepted', addedItems: ['i'] }), now).state, 'answered');
});

test('plan helpers: only today or later is addable; weeks to create; spread keeps at most 12', () => {
  const p = (day) => ({ day, courseId: 'A', lectureId: null, taskId: null, examId: null, title: '', plannedMinutes: 60 });
  assert.deepEqual(m.addable([p('2026-11-17'), p('2026-11-18'), { ...p('2026-11-19'), plannedMinutes: 0 }], '2026-11-18').map((x) => x.day), ['2026-11-18']);
  assert.deepEqual(m.weeksOf([p('2026-11-18'), p('2026-11-21'), p('2026-11-20')], 6), ['2026-11-14', '2026-11-21']);
  assert.equal(m.spread(['a', 'b', 'c'], Array.from({ length: 20 }, () => p('')), () => null, 0, 10).length, 12);
});

test('progress facts: lecture and task completion, late tasks, study days in a period', () => {
  const data = { courses: [course('A')], lectures: [lecture('l1', 'A', '2026-11-16', { studyStatus: 'done' }), lecture('l2', 'A', '2026-11-17'), lecture('l3', 'A', '2026-11-20')],
    tasks: [task('t1', 'A', '2026-11-16', { status: 'done' }), task('t2', 'A', '2026-11-17'), task('t3', 'A', '2026-11-25')],
    sessions: [session('s1', 'A', '2026-11-15', 30), session('s2', 'A', '2026-11-16', 45), session('s3', 'A', '2026-11-16', 15)] };
  const r = m.rates(data, '2026-11-14', '2026-11-20', c, null);
  assert.deepEqual(r, { lecturesPassed: 2, lecturesDone: 1, tasksDue: 2, tasksDone: 1, overdue: 1, studySeconds: 90 * 60, studyDays: 2, days: 5 });
  assert.deepEqual(m.periodRange('week', c, sem), { from: '2026-11-14', to: '2026-11-20' });
  assert.equal(m.ratio(1, 0), null);
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} insight unit tests passed`);
process.exit(failed ? 1 : 0);
