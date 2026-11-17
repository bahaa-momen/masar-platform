// Phase 8A — unit tests of the notification rules (product/student/notify/model.ts): what is shown
// and when (tasks, lectures, exams, due cards, reminders, planning, achievements, subscription,
// announcements — Q-57 a), the stable keys, read / hidden, the categories turned off, the browser
// alert window (Q-58 a), and the settings and reminder forms.
//   node tests/product/unit-notify.mjs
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
const m = await import('../../product/student/notify/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

const ZONE = 'Asia/Hebron';
// Wednesday 18 Nov 2026, 10:00 in Hebron (UTC+2)
const NOW = new Date('2026-11-18T08:00:00Z');
const H = 3600e3;
const D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
const ahead = (ms) => iso(NOW.getTime() + ms);
const settings = (o = {}) => ({ id: null, disabled: [], lectureMinutes: 15, taskHours: 24, examDays: [7, 3, 1], browser: false, quietOn: true, quietFrom: 1380, quietTo: 420, ...o });
const src = (o = {}) => ({
  semesters: [], courses: [{ id: 'C', name: 'Circuits' }], tasks: [], exams: [], lectures: [], dueCards: 0, planWeeks: [], goals: [],
  sessions: [], weeklyGoalMinutes: null, reminders: [], reminderItems: { tasks: [], exams: [], lectures: [], events: [] },
  announcements: [], states: [], settings: settings(), noticeDays: [7, 3, 1], ...o,
});
const build = (o = {}, extra = {}) => m.buildNotices({ sources: src(o), now: NOW, zone: ZONE, weekStart: 6, expiresAt: null, ...extra });
const task = (id, dueMs, o = {}) => ({ id, courseId: 'C', examId: null, seriesId: null, occurrenceOn: null, detached: false, title: `T ${id}`, description: '',
  dueAt: ahead(dueMs), allDay: false, timeZone: ZONE, priority: 'medium', status: 'todo', completedAt: null, archivedAt: null, updatedAt: 'x', ...o });
const lecture = (id, startMs, o = {}) => ({ id, courseId: 'C', entryId: null, source: 'manual', number: 3, title: '', topic: '', startsAt: ahead(startMs), durationMinutes: 90,
  room: '', studyStatus: 'not_started', attendance: 'unrecorded', cancelledAt: null, rescheduled: false, notes: '', delivery: 'online', meetingUrl: 'https://meet.example/x', recordingUrl: '', ...o });
const exam = (id, startMs) => ({ id, courseId: 'C', kind: 'midterm', title: `E ${id}`, startsAt: ahead(startMs), durationMinutes: 60, location: '', topics: '', prepPlan: '', readiness: null, notes: '' });
const kinds = (list) => list.map((n) => n.kind);

test('tasks: due within the chosen hours → "due soon"; later → nothing; past the deadline → late (30 days); done and archived never', () => {
  const list = build({ tasks: [task('a', 5 * H), task('b', 30 * H), task('c', -2 * D), task('d', -40 * D), task('e', 2 * H, { status: 'done' }), task('f', 2 * H, { archivedAt: 'x' })] });
  assert.deepEqual(list.map((n) => `${n.kind}:${n.title}`).sort(), ['task_due:T a', 'task_late:T c']);
  const due = list.find((n) => n.kind === 'task_due');
  assert.equal(due.n, 5); assert.equal(due.courseName, 'Circuits'); assert.equal(due.href, '#app/tasks/a');
  assert.equal(due.at, ahead(5 * H - 24 * H)); assert.equal(due.key, `task:a:due:${ahead(5 * H)}`);
  assert.equal(list.find((n) => n.kind === 'task_late').n, 2);
  assert.equal(build({ tasks: [task('b', 30 * H)], settings: settings({ taskHours: 48 }) })[0].kind, 'task_due', '48 hours ahead counts with 48');
});

test('tasks: an all-day task is late only after the end of its day (in its zone)', () => {
  const t = task('a', 0, { dueAt: '2026-11-17T22:00:00.000Z', allDay: true }); // midnight of 18 Nov in Hebron
  assert.deepEqual(kinds(build({ tasks: [t] })), ['task_due']);
  const late = m.buildNotices({ sources: src({ tasks: [t] }), now: new Date('2026-11-18T22:30:00Z'), zone: ZONE, weekStart: 6, expiresAt: null });
  assert.deepEqual(kinds(late), ['task_late']);
});

test('lectures: from the chosen minutes before until the end; a cancelled one never; the lecture is attached for "join"', () => {
  assert.deepEqual(kinds(build({ lectures: [lecture('l', 10 * 60e3)] })), ['lecture_soon']);
  assert.equal(build({ lectures: [lecture('l', 10 * 60e3)] })[0].n, 10);
  assert.deepEqual(kinds(build({ lectures: [lecture('l', 20 * 60e3)] })), [], '20 minutes ahead is outside 15');
  assert.deepEqual(kinds(build({ lectures: [lecture('l', 20 * 60e3)], settings: settings({ lectureMinutes: 30 }) })), ['lecture_soon']);
  assert.deepEqual(kinds(build({ lectures: [lecture('l', -60 * 60e3)] })), ['lecture_soon'], 'still on during the lecture');
  assert.deepEqual(kinds(build({ lectures: [lecture('l', -100 * 60e3)] })), [], 'over after its 90 minutes');
  assert.deepEqual(kinds(build({ lectures: [lecture('l', 5 * 60e3, { cancelledAt: 'x' })] })), []);
  assert.equal(build({ lectures: [lecture('l', 5 * 60e3)] })[0].lecture.meetingUrl, 'https://meet.example/x');
});

test('exams: one notification per threshold (7, 3, 1 days), the latest only, a new key for each; past exams never', () => {
  const at = (msLeft) => build({ exams: [exam('x', msLeft)] });
  assert.deepEqual(kinds(at(10 * D)), []);
  assert.equal(at(6 * D)[0].key.split(':')[2], '7'); assert.equal(at(6 * D)[0].n, 6); assert.equal(at(6 * D)[0].tone, 'warning');
  assert.equal(at(2 * D)[0].key.split(':')[2], '3');
  assert.equal(at(5 * H)[0].key.split(':')[2], '1'); assert.equal(at(5 * H)[0].tone, 'danger'); assert.equal(at(5 * H)[0].n, 1);
  assert.notEqual(at(6 * D)[0].key, at(2 * D)[0].key);
  assert.deepEqual(kinds(at(-H)), []);
  assert.equal(m.threshold(2 * D, [7, 3, 1]), 3);
  assert.equal(m.threshold(8 * D, [7, 3, 1]), null);
});

test('cards due: one notification a day with the count; none without due cards', () => {
  const [n] = build({ dueCards: 12 });
  assert.equal(n.kind, 'review_due'); assert.equal(n.n, 12); assert.equal(n.key, 'review:2026-11-18'); assert.equal(n.at, '2026-11-17T22:00:00.000Z');
  assert.deepEqual(kinds(build({ dueCards: 0 })), []);
});

test('reminders: from their time (for 30 days) with their item or note; future ones not yet', () => {
  const r = (id, ms, o = {}) => ({ id, taskId: null, examId: null, lectureId: null, eventId: null, remindAt: ahead(ms), note: '', createdAt: 'x', ...o });
  const list = build({
    reminders: [r('r1', -H, { taskId: 'a' }), r('r2', -2 * H, { note: 'Chapter 4' }), r('r3', H, { note: 'later' }), r('r4', -40 * D, { note: 'old' })],
    reminderItems: { tasks: [task('a', 3 * D)], exams: [], lectures: [], events: [] },
  });
  assert.deepEqual(list.map((n) => n.key.split(':')[1]), ['r1', 'r2']);
  assert.equal(list[0].title, 'T a'); assert.equal(list[0].href, '#app/tasks/a'); assert.equal(list[0].courseName, 'Circuits');
  assert.equal(list[1].note, 'Chapter 4'); assert.equal(list[1].href, '#app/notifications/reminders');
});

test('planning: no weekly plan this week during a semester → a notice; with a plan or outside a semester none; the semester end 7 days before', () => {
  const sem = { id: 'S', name: 'Fall', startsOn: '2026-09-01', endsOn: '2027-01-20', isCurrent: true, notes: '' };
  const week = '2026-11-14'; // Saturday start
  assert.deepEqual(kinds(build({ semesters: [sem] })), ['plan_missing']);
  assert.equal(build({ semesters: [sem] })[0].key, `plan:${week}`);
  assert.deepEqual(kinds(build({ semesters: [sem], planWeeks: [week] })), []);
  assert.deepEqual(kinds(build({ semesters: [{ ...sem, startsOn: '2027-02-01', endsOn: '2027-06-01' }] })), []);
  const ending = build({ semesters: [{ ...sem, endsOn: '2026-11-22' }], planWeeks: [week] });
  assert.deepEqual(kinds(ending), ['semester_end']); assert.equal(ending[0].n, 4); assert.equal(ending[0].title, 'Fall');
});

test('achievements: a goal done in the last 7 days; the week\'s study goal reached when the sessions first add up to it', () => {
  const g = (id, doneAt) => ({ id, semesterId: 'S', courseId: null, kind: 'custom', title: `G ${id}`, target: null, done: true, doneAt, notes: '' });
  assert.deepEqual(build({ goals: [g('a', ahead(-2 * D)), g('b', ahead(-9 * D))] }).map((n) => n.title), ['G a']);
  const s = (id, startMs, minutes) => ({ id, status: 'finished', source: 'timer', startedAt: ahead(startMs), endedAt: ahead(startMs + minutes * 60e3), activeSeconds: minutes * 60 });
  const sessions = [s('1', -3 * D, 60), s('2', -2 * D, 60), s('3', -D, 60), s('old', -6 * D, 300)];
  const [n] = build({ sessions, weeklyGoalMinutes: 120 });
  assert.equal(n.kind, 'study_goal'); assert.equal(n.at, ahead(-2 * D + 60 * 60e3)); assert.equal(n.key, 'study:2026-11-14'); assert.equal(n.n, 120);
  assert.deepEqual(kinds(build({ sessions, weeklyGoalMinutes: 500 })), []);
});

test('subscription (always on): the owner\'s days before the end, then read-only; categories turned off do not hide it', () => {
  const all = settings({ disabled: [...m.CATEGORIES] });
  const at = (ms, o = {}) => m.buildNotices({ sources: src({ settings: all, ...o }), now: NOW, zone: ZONE, weekStart: 6, expiresAt: ahead(ms) });
  assert.deepEqual(kinds(at(10 * D)), []);
  assert.equal(at(2 * D)[0].kind, 'sub_expiring'); assert.equal(at(2 * D)[0].key, `sub:${ahead(2 * D)}:3`); assert.equal(at(2 * D)[0].n, 2);
  assert.equal(at(13 * D, { noticeDays: [14] })[0].key.endsWith(':14'), true, 'the owner\'s days are used');
  assert.equal(at(-H)[0].kind, 'sub_readonly'); assert.equal(at(-H)[0].tone, 'danger');
});

test('categories turned off hide their notifications; announcements always show', () => {
  const a = { id: 'A', title: 'Exams week', body: 'x', linkUrl: null, startsAt: ahead(-H), endsAt: null };
  const o = { tasks: [task('a', 5 * H)], dueCards: 3, announcements: [a] };
  assert.deepEqual(kinds(build(o)).sort(), ['announcement', 'review_due', 'task_due']);
  assert.deepEqual(kinds(build({ ...o, settings: settings({ disabled: ['tasks', 'review'] }) })), ['announcement']);
  assert.equal(build({ announcements: [a] })[0].announcement.title, 'Exams week');
  assert.equal(build({ announcements: [{ ...a, startsAt: ahead(H) }] }).length, 0, 'not before it starts');
});

test('read / hidden from the stored markers; unread, shown and the home banner; newest first', () => {
  const a = { id: 'A', title: 'A', body: '', linkUrl: null, startsAt: ahead(-3 * H), endsAt: null };
  const b = { id: 'B', title: 'B', body: '', linkUrl: null, startsAt: ahead(-H), endsAt: null };
  const list = build({ announcements: [a, b], dueCards: 1, states: [{ key: 'ann:A', readAt: 'x', hiddenAt: 'x' }, { key: 'review:2026-11-18', readAt: 'x', hiddenAt: null }] });
  assert.deepEqual(list.map((n) => n.key), ['ann:B', 'ann:A', 'review:2026-11-18']);
  assert.deepEqual(m.shown(list).map((n) => n.key), ['ann:B', 'review:2026-11-18']);
  assert.deepEqual(m.unreadOf(list).map((n) => n.key), ['ann:B']);
  assert.deepEqual(m.homeAnnouncements(list).map((n) => n.key), ['ann:B']);
});

test('every key has the shape the database accepts', () => {
  const sem = { id: 'S', name: 'Fall', startsOn: '2026-09-01', endsOn: '2026-11-22', isCurrent: true, notes: '' };
  const list = m.buildNotices({
    sources: src({ semesters: [sem], tasks: [task('a', 5 * H), task('b', -D)], lectures: [lecture('l', 60e3)], exams: [exam('x', 2 * D)], dueCards: 1,
      reminders: [{ id: 'r', taskId: null, examId: null, lectureId: null, eventId: null, remindAt: ahead(-H), note: 'n', createdAt: 'x' }],
      announcements: [{ id: 'A', title: 'A', body: '', linkUrl: null, startsAt: ahead(-H), endsAt: null }] }),
    now: NOW, zone: ZONE, weekStart: 6, expiresAt: ahead(D) });
  assert.equal(list.length, 10);
  for (const n of list) assert.match(n.key, /^[a-z_]+:[A-Za-z0-9:._+-]+$/, n.key);
  for (const n of list) assert.ok(n.key.length >= 3 && n.key.length <= 200, n.key);
});

test('Q-58: the browser alerts about unread notifications of the last 15 minutes, once per tab', () => {
  const list = build({ lectures: [lecture('l', 10 * 60e3)], tasks: [task('c', -2 * D)] });
  assert.deepEqual(m.popCandidates(list, NOW, new Set()).map((n) => n.kind), ['lecture_soon']);
  assert.deepEqual(m.popCandidates(list, NOW, new Set([list.find((n) => n.kind === 'lecture_soon').key])), []);
  const read = build({ lectures: [lecture('l', 10 * 60e3)], states: [{ key: `lecture:l:${ahead(10 * 60e3)}`, readAt: 'x', hiddenAt: null }] });
  assert.deepEqual(m.popCandidates(read, NOW, new Set()), []);
});

test('the settings form: numbers in range, exam days "7، 3، 1" (Arabic digits and comma), saved in order', () => {
  const d = m.draftOfSettings(settings());
  assert.equal(d.examDays, '7, 3, 1');
  assert.deepEqual(m.settingsErrors(d), {});
  assert.deepEqual(m.parseDays('٧، ٣، ١'), [7, 3, 1]);
  assert.deepEqual(m.parseDays('1 14'), [14, 1]);
  assert.equal(m.parseDays('3, 3'), null); assert.equal(m.parseDays(''), null); assert.equal(m.parseDays('1,2,3,4,5,6'), null); assert.equal(m.parseDays('31'), null); assert.equal(m.parseDays('2.5'), null);
  assert.deepEqual(m.settingsErrors({ ...d, lectureMinutes: '4', taskHours: '169', examDays: 'x' }), { lectureMinutes: 'lectureMinutes', taskHours: 'taskHours', examDays: 'examDays' });
  assert.deepEqual(m.settingsOf({ ...d, lectureMinutes: '٣٠', disabled: ['review', 'tasks'] }), { disabled: ['tasks', 'review'], lectureMinutes: 30, taskHours: 24, examDays: [7, 3, 1], browser: false, quietOn: true, quietFrom: 1380, quietTo: 420 });
  // Phase 11E (Q-100 a): quiet hours 23:00–07:00 by default, as times of day
  assert.deepEqual([d.quietOn, d.quietFrom, d.quietTo], [true, '23:00', '07:00']);
  assert.deepEqual(m.settingsErrors({ ...d, quietFrom: '25:00', quietTo: '7' }), { quietFrom: 'quietTime', quietTo: 'quietTime' });
  assert.deepEqual(m.settingsErrors({ ...d, quietOn: false, quietFrom: 'x' }), {});
  assert.deepEqual([m.minutesOf('00:00'), m.minutesOf('22:30'), m.minutesOf('24:00')], [0, 1350, null]);
  assert.equal(m.settingsOf({ ...d, quietFrom: '22:30', quietTo: '06:15' }).quietFrom, 1350);
});

test('Q-107 a: an unread support reply is in the bell, always on, opening the ticket', () => {
  const list = build({ ticketReplies: [{ id: 'T1', subject: 'لا يظهر الملف', at: ahead(-60e3) }], settings: settings({ disabled: ['tasks', 'lectures', 'exams', 'review', 'reminders', 'planning', 'achievements'] }) });
  const n = list.find((x) => x.kind === 'ticket_reply');
  assert.ok(n, 'no ticket reply');
  assert.equal(n.category, 'support');
  assert.equal(n.href, '#support/T1');
  assert.equal(n.title, 'لا يظهر الملف');
});

test('11H: a deletion started by staff (danger) or a rejection is in the bell, always on, opening my data', () => {
  const list = build({ deletions: [{ id: 'D1', kind: 'staff', reason: 'طلب عبر واتساب', at: ahead(-60e3) }, { id: 'D0', kind: 'rejected', reason: 'اشتراك فعّال', at: ahead(-120e3) }],
    settings: settings({ disabled: ['tasks', 'lectures', 'exams', 'review', 'reminders', 'planning', 'achievements'] }) });
  const s = list.find((x) => x.kind === 'deletion_staff');
  const r = list.find((x) => x.kind === 'deletion_rejected');
  assert.ok(s && r, 'missing deletion notices');
  assert.deepEqual([s.category, s.href, s.tone, s.title], ['support', '#my-data', 'danger', 'طلب عبر واتساب']);
  assert.deepEqual([r.category, r.href, r.tone, r.title], ['support', '#my-data', 'info', 'اشتراك فعّال']);
  assert.notEqual(s.key, r.key);
});

test('the reminder form: a date and time in the future (two years at most), a free reminder needs its note, the student\'s zone', () => {
  const d = m.defaultReminderDraft(NOW, ZONE);
  assert.deepEqual(d, { date: '2026-11-18', time: '11:00', note: '' });
  assert.deepEqual(m.reminderErrors(d, false, NOW, ZONE), {});
  assert.deepEqual(m.reminderErrors(d, true, NOW, ZONE), { note: 'noteRequired' });
  assert.deepEqual(m.reminderErrors({ ...d, time: '09:30' }, false, NOW, ZONE), { time: 'past' });
  assert.deepEqual(m.reminderErrors({ ...d, date: '2029-01-01' }, false, NOW, ZONE), { date: 'far' });
  assert.deepEqual(m.reminderErrors({ ...d, date: '2026-02-30', time: '25:00' }, false, NOW, ZONE), { date: 'date', time: 'time' });
  assert.deepEqual(m.reminderErrors({ ...d, note: 'n'.repeat(501) }, true, NOW, ZONE), { note: 'noteLong' });
  assert.equal(m.reminderInstant(d, ZONE), '2026-11-18T09:00:00.000Z');
  assert.deepEqual(m.draftOfReminder({ remindAt: '2026-11-18T09:00:00.000Z', note: 'x' }, ZONE), { date: '2026-11-18', time: '11:00', note: 'x' });
  const r = (id, ms) => ({ id, remindAt: ahead(ms) });
  const s = m.splitReminders([r('a', H), r('b', -H), r('c', 2 * H), r('d', -2 * H)], NOW);
  assert.deepEqual(s.coming.map((x) => x.id), ['a', 'c']); assert.deepEqual(s.passed.map((x) => x.id), ['b', 'd']);
});

test('the categories are those the database accepts', () => {
  const sql = fs.readFileSync(new URL('../../supabase/migrations/20261124000100_notifications_8a.sql', import.meta.url), 'utf8');
  const list = sql.match(/disabled <@ array\[([^\]]+)\]/)[1].split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.deepEqual([...m.CATEGORIES], list);
  const api = fs.readFileSync(new URL('../../product/student/courses/api.ts', import.meta.url), 'utf8');
  assert.match(api, /NOTICE_CATEGORIES = \['tasks', 'lectures', 'exams', 'review', 'reminders', 'planning', 'achievements'\] as const/);
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} notification rule tests passed`);
process.exit(failed ? 1 : 0);
