// Phase 3B-2 — unit tests of the pure recurrence / task / exam / event / calendar / home rules
// (product/student/planning/model.ts). Plain Node 22 with type stripping:
//   node tests/product/unit-planning.mjs
// Same resolve hook as unit-schedule.mjs (extension-less product imports).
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
const m = await import('../../product/student/planning/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`); } };
const HEB = 'Asia/Hebron';
const local = (iso, tz = HEB) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
const rule = (o) => ({ freq: 'daily', interval: 1, weekdays: [], startsOn: '2026-12-01', untilOn: null, count: 5, ...o });
const task = (o) => ({ id: 't1', courseId: null, examId: null, seriesId: null, occurrenceOn: null, detached: false, title: 'Homework', description: '', dueAt: null, allDay: false, timeZone: HEB, priority: 'medium', status: 'todo', completedAt: null, archivedAt: null, updatedAt: '', ...o });
const scope = (nowIso, today, weekStart = 6) => ({ now: new Date(nowIso), today, weekStart, zone: HEB });
const all = { when: 'all', courseId: '', priority: 'all', status: 'all', term: '' };

// ---------------------------------------------------------------- recurrence (Q-8 a)
test('daily: every day / every 3 days, ends after a count or on a date (inclusive)', () => {
  assert.deepEqual(m.occurrenceDates(rule({}), 6), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  assert.deepEqual(m.occurrenceDates(rule({ interval: 3, count: null, untilOn: '2026-12-10' }), 6), ['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10']);
  assert.deepEqual(m.occurrenceDates(rule({ count: null, untilOn: null }), 6), [], 'never open-ended');
});
test('weekly on chosen days: the first week is the one with the start date; days before the start are skipped', () => {
  // 2026-12-01 is a Tuesday. Sunday and Tuesday, 4 times.
  assert.deepEqual(m.occurrenceDates(rule({ freq: 'weekly', weekdays: [2, 0], count: 4 }), 6), ['2026-12-01', '2026-12-06', '2026-12-08', '2026-12-13']);
  // Monday only, from a Tuesday start: the first Monday is the next week's
  assert.deepEqual(m.occurrenceDates(rule({ freq: 'weekly', weekdays: [1], count: 2 }), 6), ['2026-12-07', '2026-12-14']);
});
test('every N weeks depends on where the week starts (Sat / Sun / Mon, D-26)', () => {
  // start Sunday 2026-12-06, every 2 weeks on Sunday and Saturday
  const r = rule({ freq: 'weekly', interval: 2, weekdays: [0, 6], startsOn: '2026-12-06', count: 4 });
  // week starts Saturday: weeks of Sat 12-05, Sat 12-19 → Sun 12-06, Fri? no: Sat 12-19, Sun 12-20, Sat 01-02
  assert.deepEqual(m.occurrenceDates(r, 6), ['2026-12-06', '2026-12-19', '2026-12-20', '2027-01-02']);
  // week starts Sunday: weeks of Sun 12-06, Sun 12-20 → 12-06, 12-12, 12-20, 12-26
  assert.deepEqual(m.occurrenceDates(r, 0), ['2026-12-06', '2026-12-12', '2026-12-20', '2026-12-26']);
  // week starts Monday: weeks of Mon 11-30, Mon 12-14 → 12-05 skipped (before start), 12-06, 12-19, 12-20, 01-02
  assert.deepEqual(m.occurrenceDates(r, 1), ['2026-12-06', '2026-12-19', '2026-12-20', '2027-01-02']);
});
test('monthly on the date: the 31st falls on each month\'s last day (Feb 28, Feb 29 in a leap year)', () => {
  assert.deepEqual(m.occurrenceDates(rule({ freq: 'monthly', startsOn: '2027-01-31', count: 4 }), 6), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.deepEqual(m.occurrenceDates(rule({ freq: 'monthly', startsOn: '2027-11-30', count: 4 }), 6), ['2027-11-30', '2027-12-30', '2028-01-30', '2028-02-29']);
  assert.deepEqual(m.occurrenceDates(rule({ freq: 'monthly', interval: 5, startsOn: '2026-10-15', count: 3 }), 6), ['2026-10-15', '2027-03-15', '2027-08-15']);
});
test('validateRule: interval, weekdays, end date before start / beyond two years, count 1–500, too many dates', () => {
  const d = (o) => ({ ...m.noRule(), freq: 'daily', ...o });
  assert.deepEqual(m.validateRule(m.noRule(), '', 6), {}, '"does not repeat" needs nothing');
  assert.equal(m.validateRule(d({ interval: '0' }), '2026-12-01', 6).interval, 'interval');
  assert.equal(m.validateRule(d({ freq: 'weekly', weekdays: [] }), '2026-12-01', 6).weekdays, 'weekdays');
  assert.equal(m.validateRule(d({ end: 'until', untilOn: '2026-11-30' }), '2026-12-01', 6).untilOn, 'untilBeforeStart');
  assert.equal(m.validateRule(d({ end: 'until', untilOn: '2029-01-01' }), '2026-12-01', 6).untilOn, 'tooFar');
  assert.equal(m.validateRule(d({ count: '501' }), '2026-12-01', 6).count, 'count');
  assert.equal(m.validateRule(d({ end: 'until', untilOn: '2028-11-01' }), '2026-12-01', 6).untilOn, 'tooMany', 'daily for ~2 years is more than 500');
  assert.equal(m.validateRule(d({}), '', 6).start, 'needDate');
  assert.deepEqual(m.validateRule(d({ freq: 'weekly', weekdays: [1, 3], end: 'until', untilOn: '2027-02-05' }), '2026-12-01', 6), {});
});
test('task occurrences keep the wall-clock time across the Hebron DST start (Mar 2027); no time = all day', () => {
  const dates = m.occurrenceDates(rule({ freq: 'weekly', weekdays: [6], startsOn: '2027-03-20', count: 3 }), 6);
  const rows = m.taskOccurrences({ title: ' Lab ', description: '', priority: 'high', courseId: 'c1', time: '18:00' }, dates, HEB);
  assert.deepEqual(rows.map((r) => local(r.due_at)), ['Sat, 20/03/2027, 18:00', 'Sat, 27/03/2027, 18:00', 'Sat, 03/04/2027, 18:00']);
  assert.notEqual(rows[0].due_at.slice(11, 13), rows[2].due_at.slice(11, 13));
  assert.ok(rows.every((r) => r.title === 'Lab' && r.priority === 'high' && r.course_id === 'c1' && r.all_day === false && r.time_zone === HEB));
  const allDay = m.taskOccurrences({ title: 'Read', description: '', priority: 'low', courseId: null, time: '' }, ['2026-10-24'], HEB);
  assert.equal(allDay[0].all_day, true);
  assert.equal(local(allDay[0].due_at), 'Sat, 24/10/2026, 00:00');
});
test('event occurrences: same hours every day across the Hebron DST end (Oct 2026); all-day = local midnight to midnight', () => {
  const rows = m.eventOccurrences({ title: 'Gym', kind: 'personal', location: '', notes: '', allDay: false, startTime: '10:00', endTime: '11:30' }, ['2026-10-23', '2026-10-24'], HEB);
  assert.deepEqual(rows.map((r) => `${local(r.starts_at)}–${local(r.ends_at).slice(-5)}`), ['Fri, 23/10/2026, 10:00–11:30', 'Sat, 24/10/2026, 10:00–11:30']);
  assert.deepEqual(rows.map((r) => r.starts_at), ['2026-10-23T07:00:00.000Z', '2026-10-24T08:00:00.000Z']);
  const day = m.eventOccurrences({ title: 'Holiday', kind: 'milestone', location: '', notes: '', allDay: true, startTime: '', endTime: '' }, ['2026-10-24'], HEB)[0];
  assert.equal(new Date(day.ends_at) - new Date(day.starts_at), 25 * 3600e3, 'the DST day lasts 25 hours');
});
test('datesToSave: from the change date on, without the dates deleted on their own; taskKept / eventKept mirror the database', () => {
  const r = rule({ count: 6 });
  assert.deepEqual(m.datesToSave(r, 6, '2026-12-03', ['2026-12-04']), ['2026-12-03', '2026-12-05', '2026-12-06']);
  assert.equal(m.taskKept(task({ occurrenceOn: '2026-12-05' }), '2026-12-03'), false);
  assert.equal(m.taskKept(task({ occurrenceOn: '2026-12-01' }), '2026-12-03'), true, 'before the change date');
  assert.equal(m.taskKept(task({ occurrenceOn: '2026-12-05', status: 'in_progress' }), '2026-12-03'), true);
  assert.equal(m.taskKept(task({ occurrenceOn: '2026-12-05', detached: true }), '2026-12-03'), true);
  assert.equal(m.eventKept({ occurrenceOn: '2026-12-05', detached: false, cancelledAt: '2026-12-01T00:00:00Z' }, '2026-12-03'), true);
});

// ---------------------------------------------------------------- tasks
test('overdue: a timed task after its time; an all-day task only after its day ends (local midnight)', () => {
  const timed = task({ dueAt: '2026-12-08T18:00:00.000Z' });
  assert.equal(m.isOverdue(timed, new Date('2026-12-08T17:59:00Z')), false);
  assert.equal(m.isOverdue(timed, new Date('2026-12-08T18:00:00Z')), true);
  const allDay = task({ dueAt: '2026-12-07T22:00:00.000Z', allDay: true }); // 2026-12-08 00:00 Hebron (+02)
  assert.equal(m.taskDay(allDay, 'Asia/Amman'), '2026-12-08', 'all-day keeps the day of its own zone');
  assert.equal(m.isOverdue(allDay, new Date('2026-12-08T21:59:00Z')), false, 'still the 8th in Hebron');
  assert.equal(m.isOverdue(allDay, new Date('2026-12-08T22:00:00Z')), true);
  assert.equal(m.isOverdue({ ...timed, status: 'done' }, new Date('2027-01-01')), false, 'done is never late');
  assert.equal(m.isOverdue({ ...timed, archivedAt: '2026-12-01T00:00:00Z' }, new Date('2027-01-01')), false, 'archived is never late');
  assert.equal(m.isOverdue(task({}), new Date('2027-01-01')), false, 'no date, never late');
});
test('task filters: today / this week (week start from settings) / overdue / upcoming / no date / done / archived; course, priority, status, search', () => {
  const s = scope('2026-12-09T08:00:00Z', '2026-12-09', 6); // Wednesday; week Sat 12-05 … Fri 12-11
  const list = [
    task({ id: 'late', dueAt: '2026-12-08T10:00:00.000Z', priority: 'high' }),
    task({ id: 'today', dueAt: '2026-12-09T15:00:00.000Z', courseId: 'c1', title: 'Report on circuits' }),
    task({ id: 'fri', dueAt: '2026-12-11T15:00:00.000Z', priority: 'low' }),
    task({ id: 'next', dueAt: '2026-12-13T15:00:00.000Z', status: 'in_progress' }),
    task({ id: 'none' }),
    task({ id: 'done', dueAt: '2026-12-01T15:00:00.000Z', status: 'done', completedAt: '2026-12-01T16:00:00Z' }),
    task({ id: 'arch', archivedAt: '2026-12-02T00:00:00Z' }),
  ];
  const ids = (f) => m.filterTasks(list, { ...all, ...f }, s).map((t) => t.id);
  assert.deepEqual(ids({ when: 'open' }), ['late', 'today', 'fri', 'next', 'none']);
  assert.deepEqual(ids({ when: 'today' }), ['today']);
  assert.deepEqual(ids({ when: 'week' }), ['late', 'today', 'fri']);
  assert.deepEqual(ids({ when: 'overdue' }), ['late']);
  assert.deepEqual(ids({ when: 'upcoming' }), ['today', 'fri', 'next']);
  assert.deepEqual(ids({ when: 'nodate' }), ['none']);
  assert.deepEqual(ids({ when: 'done' }), ['done']);
  assert.deepEqual(ids({ when: 'archived' }), ['arch']);
  assert.deepEqual(ids({ when: 'all' }), ['done', 'late', 'today', 'fri', 'next', 'none']);
  assert.deepEqual(ids({ when: 'open', courseId: 'c1' }), ['today']);
  assert.deepEqual(ids({ when: 'open', priority: 'high' }), ['late']);
  assert.deepEqual(ids({ when: 'open', status: 'in_progress' }), ['next']);
  assert.deepEqual(ids({ when: 'all', term: 'CIRCUIT' }), ['today']);
  assert.deepEqual(m.filterTasks(list, { ...all, when: 'week' }, { ...s, weekStart: 1 }).map((t) => t.id), ['late', 'today', 'fri', 'next'], 'week Mon 12-07 … Sun 12-13');
});
test('Arabic search ignores diacritics and hamza / taa marbuta forms', () => {
  const s = scope('2026-12-09T08:00:00Z', '2026-12-09');
  const list = [task({ id: 'a', title: 'مراجعة أسئلة' })];
  assert.equal(m.filterTasks(list, { ...all, term: 'اسئله' }, s).length, 1);
  assert.equal(m.filterTasks(list, { ...all, term: 'مُراجعة' }, s).length, 1);
});
test('collapseSeries: one upcoming occurrence per series (late ones all shown), others counted', () => {
  const now = new Date('2026-12-09T08:00:00Z');
  const sorted = m.sortTasks([
    task({ id: 'a1', seriesId: 'S', dueAt: '2026-12-08T10:00:00.000Z' }),
    task({ id: 'a2', seriesId: 'S', dueAt: '2026-12-10T10:00:00.000Z' }),
    task({ id: 'a3', seriesId: 'S', dueAt: '2026-12-12T10:00:00.000Z' }),
    task({ id: 'b', dueAt: '2026-12-11T10:00:00.000Z' }),
  ], 'open');
  const r = m.collapseSeries(sorted, now);
  assert.deepEqual(r.shown.map((t) => t.id), ['a1', 'a2', 'b']);
  assert.equal(r.hidden, 1);
});
test('validateTask + draftDue: time needs a date; exam needs a course; date only = all day at local midnight', () => {
  const d = { title: 'x', description: '', courseId: '', examId: '', dueDate: '', dueTime: '', priority: 'medium', status: 'todo' };
  assert.equal(m.validateTask({ ...d, title: '  ' }).title, 'required');
  assert.equal(m.validateTask({ ...d, dueTime: '10:00' }).dueDate, 'dateForTime');
  assert.equal(m.validateTask({ ...d, dueDate: '2026-02-30' }).dueDate, 'date');
  assert.equal(m.validateTask({ ...d, examId: 'x1' }).examId, 'examNeedsCourse');
  assert.deepEqual(m.draftDue({ dueDate: '', dueTime: '' }, HEB), { dueAt: null, allDay: false });
  assert.deepEqual(m.draftDue({ dueDate: '2026-12-08', dueTime: '' }, HEB), { dueAt: '2026-12-07T22:00:00.000Z', allDay: true });
  assert.deepEqual(m.draftDue({ dueDate: '2026-12-08', dueTime: '20:30' }, 'Asia/Amman'), { dueAt: '2026-12-08T17:30:00.000Z', allDay: false });
  const back = m.taskDraftOf(task({ dueAt: '2026-12-08T17:30:00.000Z' }), 'Asia/Amman');
  assert.equal(`${back.dueDate} ${back.dueTime}`, '2026-12-08 20:30');
});

// ---------------------------------------------------------------- exams
test('exams: countdown, phase (upcoming / ongoing / past), days until in the local zone, preparation ratio', () => {
  const x = { startsAt: '2026-12-10T07:00:00.000Z', durationMinutes: 90 };
  assert.deepEqual(m.countdown(x.startsAt, new Date('2026-12-08T05:30:00Z')), { days: 2, hours: 1, minutes: 30, totalMs: (2 * 1440 + 90) * 60000 });
  assert.equal(m.countdown(x.startsAt, new Date('2026-12-10T07:00:00Z')), null);
  assert.equal(m.examPhase(x, new Date('2026-12-10T06:59:00Z')), 'upcoming');
  assert.equal(m.examPhase(x, new Date('2026-12-10T08:00:00Z')), 'ongoing');
  assert.equal(m.examPhase(x, new Date('2026-12-10T08:30:00Z')), 'past');
  assert.equal(m.daysUntil('2026-12-09T22:30:00.000Z', '2026-12-09', HEB), 1, '00:30 on the 10th in Hebron');
  const tasks = [task({ id: '1', examId: 'e' }), task({ id: '2', examId: 'e', status: 'done', completedAt: 'x' }), task({ id: '3', examId: 'e', archivedAt: 'x' }), task({ id: '4' })];
  assert.deepEqual(m.examPrep(tasks, 'e'), { total: 2, done: 1, ratio: 0.5 });
  assert.equal(m.examPrep(tasks, 'none').ratio, null, 'no number without preparation tasks');
});
test('validateExam: course, date, time required; duration optional 5–600', () => {
  const d = { courseId: 'c', kind: 'midterm', title: '', date: '2026-12-10', time: '09:00', duration: '', location: '', topics: '', prepPlan: '', readiness: '', notes: '' };
  assert.deepEqual(m.validateExam(d), {});
  assert.equal(m.validateExam({ ...d, courseId: '' }).courseId, 'required');
  assert.equal(m.validateExam({ ...d, duration: '3' }).duration, 'duration');
  assert.equal(m.validateExam({ ...d, time: '' }).time, 'required');
});

// ---------------------------------------------------------------- events
test('validateEvent: end after start, at most 31 days, a recurring event fits in one day', () => {
  const d = { kind: 'personal', title: 'Dentist', location: '', notes: '', allDay: false, startDate: '2026-12-10', startTime: '10:00', endDate: '', endTime: '11:00' };
  assert.deepEqual(m.validateEvent(d, false), {});
  assert.equal(m.validateEvent({ ...d, endTime: '09:00' }, false).endTime, 'endAfterStart');
  assert.deepEqual(m.validateEvent({ ...d, endDate: '2026-12-11', endTime: '09:00' }, false), {}, 'overnight is fine');
  assert.equal(m.validateEvent({ ...d, endDate: '2027-01-20' }, false).endDate, 'tooLong31');
  assert.equal(m.validateEvent({ ...d, endDate: '2026-12-11', endTime: '09:00' }, true).endTime, 'endAfterStart', 'recurring: end date ignored');
  assert.deepEqual(m.validateEvent({ ...d, allDay: true, startTime: '', endTime: '', endDate: '2026-12-12' }, false), {});
  assert.equal(m.validateEvent({ ...d, title: '' }, false).title, 'required');
});
test('eventRange / eventDraftOf round trip; an all-day event over 3 days shows on 3 days', () => {
  const d = { kind: 'milestone', title: 'Exams week', location: '', notes: '', allDay: true, startDate: '2027-01-10', startTime: '', endDate: '2027-01-12', endTime: '' };
  const r = m.eventRange(d, HEB);
  assert.deepEqual(m.daysOf(r.startsAt, r.endsAt, HEB), ['2027-01-10', '2027-01-11', '2027-01-12']);
  const back = m.eventDraftOf({ id: 'v', seriesId: null, occurrenceOn: null, detached: false, cancelledAt: null, timeZone: HEB, ...d, ...r }, 'Asia/Amman');
  assert.equal(`${back.startDate}/${back.endDate}`, '2027-01-10/2027-01-12');
  const timed = m.eventRange({ ...d, allDay: false, startTime: '22:00', endDate: '2027-01-11', endTime: '01:00' }, HEB);
  assert.deepEqual(m.daysOf(timed.startsAt, timed.endsAt, HEB), ['2027-01-10', '2027-01-11']);
  assert.deepEqual(m.daysOf('2027-01-10T08:00:00.000Z', '2027-01-10T22:00:00.000Z', HEB), ['2027-01-10'], 'ends exactly at midnight: one day');
});

// ---------------------------------------------------------------- calendar and home
test('calendarItems: lectures, tasks with a date, exams, events and milestones by local day; archived course / task left out', () => {
  const data = {
    courses: [{ id: 'c1', name: 'Circuits', archivedAt: null }, { id: 'c2', name: 'Old', archivedAt: '2026-01-01' }],
    lectures: [{ id: 'l1', courseId: 'c1', startsAt: '2026-12-09T22:30:00.000Z', durationMinutes: 60, cancelledAt: null, studyStatus: 'done' }, { id: 'l2', courseId: 'c2', startsAt: '2026-12-09T08:00:00.000Z', durationMinutes: 60, cancelledAt: null, studyStatus: 'not_started' }],
    tasks: [task({ id: 't1', dueAt: '2026-12-09T22:00:00.000Z', allDay: true }), task({ id: 't2' }), task({ id: 't3', dueAt: '2026-12-10T10:00:00.000Z', archivedAt: 'x' })],
    exams: [{ id: 'x1', courseId: 'c1', title: 'Midterm', startsAt: '2026-12-10T07:00:00.000Z', durationMinutes: 90 }],
    events: [{ id: 'v1', kind: 'milestone', title: 'Withdraw', startsAt: '2026-12-09T22:00:00.000Z', endsAt: '2026-12-11T22:00:00.000Z', allDay: true, timeZone: HEB, cancelledAt: null }],
  };
  const href = { lecture: (id) => `L/${id}`, task: (id) => `T/${id}`, exam: (id) => `X/${id}`, event: (id) => `E/${id}` };
  const map = m.calendarItems(data, HEB, () => 'Lecture 1', href);
  assert.deepEqual(map.get('2026-12-10').map((i) => `${i.kind}:${i.id}`), ['task:t1', 'milestone:v1', 'lecture:l1', 'exam:x1'], 'all-day first, then by time; 22:30Z = 00:30 local');
  assert.deepEqual(map.get('2026-12-11').map((i) => i.id), ['v1']);
  assert.equal(map.get('2026-12-09'), undefined, 'the archived course\'s lecture is left out');
  assert.equal(map.get('2026-12-10')[2].title, 'Circuits · Lecture 1');
  const onlyExams = m.calendarItems(data, HEB, () => '', href, new Set(['exam']));
  assert.deepEqual([...onlyExams.keys()], ['2026-12-10']);
});
test('home: today\'s lectures marked done / now / next / later; tasks late first then the next 7 days; current semester', () => {
  const L = (id, start, o = {}) => ({ id, courseId: 'c1', startsAt: start, durationMinutes: 60, cancelledAt: null, ...o });
  const lectures = [L('a', '2026-12-09T06:00:00.000Z'), L('b', '2026-12-09T08:30:00.000Z'), L('c', '2026-12-09T10:00:00.000Z'), L('d', '2026-12-09T12:00:00.000Z'), L('y', '2026-12-08T10:00:00.000Z')];
  const st = m.todayLectures(lectures, [{ id: 'c1', archivedAt: null }], '2026-12-09', HEB, new Date('2026-12-09T09:00:00Z'));
  assert.deepEqual(st.map((x) => `${x.l.id}:${x.state}`), ['a:done', 'b:now', 'c:next', 'd:later']);
  const s = scope('2026-12-09T08:00:00Z', '2026-12-09');
  const tasks = [task({ id: 'far', dueAt: '2026-12-30T10:00:00.000Z' }), task({ id: 'soon', dueAt: '2026-12-12T10:00:00.000Z' }), task({ id: 'late', dueAt: '2026-12-01T10:00:00.000Z' }), task({ id: 'nodate' })];
  const h = m.homeTasks(tasks, s);
  assert.deepEqual(h.list.map((t) => t.id), ['late', 'soon']);
  assert.equal(h.overdue, 1);
  const sems = [{ id: 's1', startsOn: '2026-09-01', endsOn: '2027-01-30', isCurrent: false }, { id: 's2', startsOn: '2027-02-01', endsOn: '2027-06-30', isCurrent: false }];
  assert.equal(m.homeSemester(sems, '2026-12-09').id, 's1');
  assert.equal(m.homeSemester([{ ...sems[1], isCurrent: true }, sems[0]], '2026-12-09').id, 's2', 'the one the student marked current wins');
  assert.equal(m.homeSemester(sems, '2026-08-01'), null);
});

const ok = results.filter(([, p]) => p).length;
console.log(`\n${ok}/${results.length} planning unit tests passed`);
process.exit(ok === results.length ? 0 : 1);
