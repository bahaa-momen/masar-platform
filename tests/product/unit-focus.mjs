// Phase 4A — unit tests of the pure focus-timer and study-statistics rules
// (product/student/focus/model.ts). Plain Node 22 with type stripping:
//   node tests/product/unit-focus.mjs
// Same resolve hook as unit-planning.mjs (extension-less product imports).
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
const m = await import('../../product/student/focus/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`); } };
const HEB = 'Asia/Hebron';
const T0 = Date.parse('2026-12-01T08:00:00Z'); // 10:00 in Hebron
const at = (min) => new Date(T0 + min * 60000).toISOString();
const F = { id: null, focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4, sound: true, autoContinue: false, keepScreenOn: true, dailyGoalMinutes: 120, weeklyGoalMinutes: 600 };
const ses = (o) => ({ id: 's', source: 'timer', status: 'running', courseId: null, lectureId: null, taskId: null, examId: null, startedAt: at(0), endedAt: null, lastSeenAt: at(0),
  segmentStartedAt: at(0), activeSeconds: 0, plannedMinutes: null, cycles: 0, timeZone: HEB, note: '', updatedAt: at(0), ...o });
const pause = (kind, from, to) => ({ id: `${kind}${from}`, kind, pausedAt: at(from), resumedAt: to === null ? null : at(to) });
const done = (o) => ses({ status: 'finished', endedAt: at(60), ...o });

test('actual time = elapsed minus every pause, break and away gap (closed and open)', () => {
  const p = [pause('pause', 10, 20), pause('break', 30, 35), pause('away', 50, null)];
  assert.equal(m.activeSeconds(ses({}), p, T0 + 60 * 60000), (60 - 10 - 5 - 10) * 60);
  assert.equal(m.activeSeconds(ses({}), [], T0 + 90 * 1000), 90);
  assert.equal(m.activeSeconds(ses({ status: 'finished', activeSeconds: 1234 }), p, T0 + 999999999), 1234, 'a finished session shows the server value');
});
test('actual time never passes 24 hours and never goes negative', () => {
  assert.equal(m.activeSeconds(ses({}), [], T0 + 30 * 3600 * 1000), 86400);
  assert.equal(m.activeSeconds(ses({}), [pause('pause', -10, null)], T0 + 60000), 0);
});
test('focus interval: counted from the last break, pauses inside it do not move it on', () => {
  const s = ses({ segmentStartedAt: at(30), cycles: 1 });
  const p = [pause('break', 25, 30), pause('pause', 40, 45)];
  assert.equal(m.focusSeconds(s, p, T0 + 50 * 60000), 15 * 60);
  const ph = m.timerPhase(s, p, F, T0 + 50 * 60000);
  assert.equal(ph.phase, 'focus'); assert.equal(ph.remaining, 10 * 60); assert.equal(ph.over, false);
  const late = m.timerPhase(s, p, F, T0 + 70 * 60000);
  assert.equal(late.over, true); assert.equal(late.remaining, 0);
});
test('breaks: short, and long after every N focus intervals (Q-15)', () => {
  assert.equal(m.breakKindAfter(1, 4), 'short'); assert.equal(m.breakKindAfter(4, 4), 'long'); assert.equal(m.breakKindAfter(8, 4), 'long'); assert.equal(m.breakKindAfter(3, 1), 'long');
  const b = m.timerPhase(ses({ status: 'break', cycles: 4 }), [pause('break', 100, null)], F, T0 + 110 * 60000);
  assert.equal(b.phase, 'break'); assert.equal(b.kind, 'long'); assert.equal(b.total, 15 * 60); assert.equal(b.remaining, 5 * 60);
  const s = m.timerPhase(ses({ status: 'break', cycles: 1 }), [pause('break', 25, null)], F, T0 + 31 * 60000);
  assert.equal(s.kind, 'short'); assert.equal(s.over, true);
});
test('paused vs away (Q-13): an open away gap is shown as such, with its start', () => {
  assert.deepEqual(m.timerPhase(ses({ status: 'paused' }), [pause('pause', 5, null)], F, T0), { phase: 'paused', since: at(5) });
  assert.deepEqual(m.timerPhase(ses({ status: 'paused' }), [pause('away', 7, null)], F, T0), { phase: 'away', since: at(7) });
  assert.deepEqual(m.timerPhase(done({}), [], F, T0), { phase: 'finished' });
});
test('clock text and whole minutes (never rounded up)', () => {
  assert.equal(m.clockText(0), '0:00'); assert.equal(m.clockText(65), '1:05'); assert.equal(m.clockText(3725), '1:02:05');
  assert.equal(m.minutesOf(119), 1); assert.equal(m.minutesOf(-5), 0);
});
test('a session belongs to the local day it started (Hebron midnight, not UTC)', () => {
  // 23:30 UTC on 2026-12-01 = 01:30 on 2026-12-02 in Hebron (UTC+2 in winter)
  assert.equal(m.sessionDay({ startedAt: '2026-12-01T23:30:00Z' }, HEB), '2026-12-02');
  assert.equal(m.sessionDay({ startedAt: '2026-12-01T21:59:00Z' }, HEB), '2026-12-01');
});
test('totals: only finished sessions; manual vs timer apart; planned compared with the same sessions only', () => {
  const list = [done({ activeSeconds: 1800, plannedMinutes: 50 }), done({ activeSeconds: 600, source: 'manual' }), ses({ activeSeconds: 0 })];
  const t = m.totals(list);
  assert.deepEqual(t, { seconds: 2400, plannedMinutes: 50, count: 2, manualSeconds: 600, timerSeconds: 1800, withPlanSeconds: 1800 });
});
test('week range follows the first day of the week (D-26); last 7 days end today', () => {
  // 2026-12-02 is a Wednesday
  assert.deepEqual(m.weekRange('2026-12-02', 6), { from: '2026-11-28', to: '2026-12-04' });
  assert.deepEqual(m.weekRange('2026-12-02', 1), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepEqual(m.lastDays('2026-12-02', 3), ['2026-11-30', '2026-12-01', '2026-12-02']);
});
test('seconds per day and share per course (largest first, "no course" kept)', () => {
  const list = [done({ startedAt: '2026-12-01T08:00:00Z', activeSeconds: 600, courseId: 'a' }), done({ startedAt: '2026-12-02T08:00:00Z', activeSeconds: 1800, courseId: 'b' }),
    done({ startedAt: '2026-12-02T10:00:00Z', activeSeconds: 600, courseId: null }), ses({ startedAt: '2026-12-02T11:00:00Z' })];
  assert.deepEqual(m.secondsByDay(list, ['2026-12-01', '2026-12-02', '2026-12-03'], HEB).map((x) => x.seconds), [600, 2400, 0]);
  const c = m.byCourse(list);
  assert.deepEqual(c.map((x) => x.courseId), ['b', 'a', null]);
  assert.equal(c[0].share, 0.6);
});
test('goal progress: none without a goal; can pass 100%', () => {
  assert.equal(m.goalRatio(3600, null), null); assert.equal(m.goalRatio(3600, 120), 0.5); assert.equal(m.goalRatio(7200 * 2, 120), 2);
});
test('history filter: period, course (incl. "none"), source; newest first; open sessions never listed', () => {
  const sc = { today: '2026-12-02', weekStart: 6, zone: HEB };
  const list = [done({ id: 'a', startedAt: '2026-12-02T08:00:00Z', courseId: 'c1' }), done({ id: 'b', startedAt: '2026-11-20T08:00:00Z', source: 'manual' }),
    done({ id: 'c', startedAt: '2026-11-29T08:00:00Z' }), ses({ id: 'open', startedAt: '2026-12-02T09:00:00Z' })];
  const ids = (f) => m.filterSessions(list, { when: 'all', courseId: '', source: 'all', ...f }, sc).map((x) => x.id);
  assert.deepEqual(ids({}), ['a', 'c', 'b']);
  assert.deepEqual(ids({ when: 'today' }), ['a']);
  assert.deepEqual(ids({ when: 'week' }), ['a', 'c']);
  assert.deepEqual(ids({ when: 'month' }), ['a']);
  assert.deepEqual(ids({ courseId: 'none' }), ['c', 'b']);
  assert.deepEqual(ids({ source: 'manual' }), ['b']);
});
test('links: choices inside the course; a start route brings the item and its course', () => {
  const data = {
    lectures: [{ id: 'l1', courseId: 'c1', startsAt: at(0), cancelledAt: null }, { id: 'l2', courseId: 'c1', startsAt: at(5), cancelledAt: at(1) }, { id: 'l3', courseId: 'c2', startsAt: at(0), cancelledAt: null }],
    tasks: [{ id: 't1', courseId: 'c1', dueAt: null, status: 'todo', archivedAt: null }, { id: 't2', courseId: 'c1', dueAt: null, status: 'done', archivedAt: null }, { id: 't3', courseId: null, dueAt: null, status: 'todo', archivedAt: null }],
    exams: [{ id: 'x1', courseId: 'c2', startsAt: at(0) }],
  };
  assert.deepEqual(m.linkChoices(data, 'lecture', 'c1').map((x) => x.id), ['l1'], 'cancelled lectures left out');
  assert.deepEqual(m.linkChoices(data, 'lecture', 'c1', 'l2').map((x) => x.id), ['l1', 'l2'], '… unless already linked');
  assert.deepEqual(m.linkChoices(data, 'task', 'c1').map((x) => x.id), ['t1'], 'open tasks only');
  assert.deepEqual(m.linkChoices(data, 'task', null).map((x) => x.id), ['t3'], 'tasks without a course');
  assert.deepEqual(m.linksFromRoute(data, 'exam', 'x1'), { courseId: 'c2', lectureId: null, taskId: null, examId: 'x1' });
  assert.deepEqual(m.linksFromRoute(data, 'task', 't3'), { courseId: null, lectureId: null, taskId: 't3', examId: null });
  assert.equal(m.linksFromRoute(data, 'lecture', 'missing'), null);
  assert.deepEqual(m.linksOf('c1', 'lecture', 'l1'), { courseId: 'c1', lectureId: 'l1', taskId: null, examId: null });
  assert.equal(m.linkKindOf({ lectureId: null, taskId: 't', examId: null }), 'task');
});
test('settings: same ranges as the database; empty goals = no goal', () => {
  const ok = m.settingsDraftOf(F);
  assert.deepEqual(m.validateSettings(ok), {});
  assert.deepEqual(Object.keys(m.validateSettings({ ...ok, focus: '4', shortBreak: '61', longBreak: '0', every: '13', dailyGoal: '5', weeklyGoal: '20000' })).sort(),
    ['dailyGoal', 'every', 'focus', 'longBreak', 'shortBreak', 'weeklyGoal']);
  assert.deepEqual(m.settingsOf({ ...ok, dailyGoal: '', weeklyGoal: ' ' }).dailyGoalMinutes, null);
  assert.equal(m.validPlanned(''), true); assert.equal(m.validPlanned('721'), false); assert.equal(m.validPlanned('50'), true);
});
test('manual session (Q-14): required fields, 1–720 minutes, never ending after now; wall time in the zone across DST', () => {
  const d = { date: '2026-12-01', time: '09:00', minutes: '90', courseId: '', linkKind: 'none', linkId: '', note: '' };
  const now = new Date('2026-12-01T12:00:00Z');
  assert.deepEqual(m.validateManual(d, now, HEB), {});
  assert.equal(m.validateManual({ ...d, minutes: '721' }, now, HEB).minutes, 'minutes');
  assert.equal(m.validateManual({ ...d, time: '13:31' }, now, HEB).minutes, 'future', '13:31 + 90 min ends after 14:00 local');
  assert.equal(m.validateManual({ ...d, date: '' }, now, HEB).date, 'required');
  assert.equal(m.validateManual({ ...d, linkKind: 'task' }, now, HEB).linkId, 'pickItem');
  assert.deepEqual(m.manualRange(d, HEB), { startedAt: '2026-12-01T07:00:00.000Z', endedAt: '2026-12-01T08:30:00.000Z' });
  // summer time (UTC+3) in Hebron
  assert.equal(m.manualRange({ ...d, date: '2026-07-01' }, HEB).startedAt, '2026-07-01T06:00:00.000Z');
});
test('server clock offset from a write', () => {
  assert.equal(m.clockOffset('2026-12-01T08:00:10.000Z', T0, T0 + 1000), 9500);
});

const failed = results.filter((r) => !r[1]).length;
console.log(`\n${results.length - failed}/${results.length} focus rule tests passed`);
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/unit-focus.json', JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
