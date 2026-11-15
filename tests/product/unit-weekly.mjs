// Section L-2A — unit tests of the pure weekly-study rules (product/student/weekly/model.ts).
//   node tests/product/unit-weekly.mjs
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
const m = await import('../../product/student/weekly/model.ts');
const s = await import('../../product/student/schedule/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`); } };
const HEB = 'Asia/Hebron';
const course = (o) => ({ id: 'c1', semesterId: 's1', specializationId: null, name: 'Circuits', code: '', section: '', instructors: [], description: '', credits: 3, color: 'brand', icon: 'book', status: 'in_progress', archivedAt: null, notes: '', updatedAt: '', delivery: 'recorded', ...o });
const lec = (o) => ({ id: 'l1', courseId: 'c1', entryId: null, source: 'manual', number: null, title: '', topic: '', startsAt: '2026-11-02T06:00:00.000Z', durationMinutes: 60, room: '', studyStatus: 'not_started', attendance: 'unrecorded', cancelledAt: null, rescheduled: false, notes: '', delivery: 'recorded', meetingUrl: '', recordingUrl: '', publishedOn: null, watchedAt: null, studiedAt: null, ...o });
const sem = { id: 's1', name: 'Fall', startsOn: '2026-10-13', endsOn: '2027-02-05', isCurrent: true, notes: '' }; // a Tuesday

test('W-5 weekNumber: the partial first week is week 1 (Saturday weeks); the next Saturday starts week 2; before the start → null', () => {
  assert.equal(m.weekNumber('2026-10-13', sem.startsOn, 6), 1);
  assert.equal(m.weekNumber('2026-10-16', sem.startsOn, 6), 1); // Friday
  assert.equal(m.weekNumber('2026-10-17', sem.startsOn, 6), 2); // Saturday
  assert.equal(m.weekNumber('2026-11-14', sem.startsOn, 6), 6);
  assert.equal(m.weekNumber('2026-10-12', sem.startsOn, 6), null);
});
test('W-5 weekNumber: changing the first day of the week recomputes (Sunday / Monday weeks)', () => {
  assert.equal(m.weekNumber('2026-10-17', sem.startsOn, 0), 1); // Sunday weeks: 11–17 Oct is week 1
  assert.equal(m.weekNumber('2026-10-18', sem.startsOn, 0), 2);
  assert.equal(m.weekNumber('2026-10-19', sem.startsOn, 1), 2);
  assert.deepEqual(m.weekRange(2, sem.startsOn, 6), { from: '2026-10-17', to: '2026-10-23' });
});
test('lectureDay / lectureWeek: the publish day wins over the start; local day in the student zone; unknown course → null', () => {
  assert.equal(m.lectureDay(lec({ startsAt: '2026-11-13T22:30:00.000Z' }), HEB), '2026-11-14'); // 00:30 Hebron
  assert.equal(m.lectureDay(lec({ publishedOn: '2026-11-20' }), HEB), '2026-11-20');
  assert.equal(m.lectureWeek(lec({ publishedOn: '2026-11-14' }), [course()], [sem], 6, HEB), 6);
  assert.equal(m.lectureWeek(lec({ courseId: 'zz' }), [course()], [sem], 6, HEB), null);
});
test('W-3 stages: seen = watched or attended; studied counted apart; only available lectures (published / started), no cancelled', () => {
  const now = new Date('2026-11-15T10:00:00Z');
  const list = [
    lec({ id: 'a', publishedOn: '2026-11-14', watchedAt: '2026-11-14T10:00:00Z' }),
    lec({ id: 'b', publishedOn: '2026-11-14', studyStatus: 'done' }), // studied without watching (allowed)
    lec({ id: 'c', publishedOn: '2026-11-20' }), // not published yet
    lec({ id: 'd', delivery: 'in_person', startsAt: '2026-11-10T06:00:00Z', attendance: 'attended' }),
    lec({ id: 'e', publishedOn: '2026-11-14', cancelledAt: '2026-11-14T00:00:00Z', watchedAt: '2026-11-14T10:00:00Z' }),
    lec({ id: 'f', delivery: 'in_person', startsAt: '2026-11-16T06:00:00Z' }), // in the future
  ];
  assert.deepEqual(m.stageCounts(list, now, HEB), { available: 3, seen: 2, studied: 1 });
  assert.equal(m.isAvailable(lec({ publishedOn: '2026-11-15' }), now, HEB), true);
});
test('weekSummary: current week rows per course of the semester, archived / other-semester courses and cancelled lectures left out', () => {
  const now = new Date('2026-11-15T10:00:00Z'); // Sunday → week 6 (14–20 Nov)
  const courses = [course({ id: 'c1' }), course({ id: 'c2', name: 'Signals' }), course({ id: 'c3', archivedAt: '2026-11-01T00:00:00Z' }), course({ id: 'c4', semesterId: 's2' })];
  const list = [
    lec({ id: 'a', courseId: 'c1', publishedOn: '2026-11-14', watchedAt: '2026-11-14T10:00:00Z' }),
    lec({ id: 'b', courseId: 'c1', publishedOn: '2026-11-15' }),
    lec({ id: 'c', courseId: 'c1', publishedOn: '2026-11-07' }), // last week
    lec({ id: 'd', courseId: 'c3', publishedOn: '2026-11-14' }),
    lec({ id: 'e', courseId: 'c4', publishedOn: '2026-11-14' }),
    lec({ id: 'f', courseId: 'c2', publishedOn: '2026-11-18', cancelledAt: '2026-11-15T00:00:00Z' }),
  ];
  const r = m.weekSummary(list, courses, sem, 6, now, HEB);
  assert.equal(r.week, 6);
  assert.deepEqual([r.from, r.to], ['2026-11-14', '2026-11-20']);
  assert.deepEqual(r.rows, [{ courseId: 'c1', added: 2, counts: { available: 2, seen: 1, studied: 0 } }]);
});
test('videoKey: one key for the many forms of the same YouTube / Drive video; tracking parameters ignored', () => {
  const k = m.videoKey('https://youtu.be/abcDEF123?si=xyz');
  assert.equal(k, 'yt:abcDEF123');
  for (const u of ['https://www.youtube.com/watch?v=abcDEF123&t=40', 'https://m.youtube.com/watch?v=abcDEF123', 'https://youtube.com/live/abcDEF123', 'https://www.youtube.com/shorts/abcDEF123']) assert.equal(m.videoKey(u), k, u);
  assert.equal(m.videoKey('https://drive.google.com/file/d/1AbC/view?usp=sharing'), 'gd:1AbC');
  assert.equal(m.videoKey('https://drive.google.com/open?id=1AbC'), 'gd:1AbC');
  assert.equal(m.videoKey('https://Example.com/v/1/?utm_source=x&b=2&a=1'), 'example.com/v/1?a=1&b=2');
});
test('parseLine: the link anywhere on the line (https:// added), the rest is the title; no link / not a web link', () => {
  assert.deepEqual(m.parseLine('المحاضرة الخامسة - youtu.be/abc'), { title: 'المحاضرة الخامسة', url: 'https://youtu.be/abc' });
  assert.deepEqual(m.parseLine('https://youtu.be/abc  تكملة الفصل'), { title: 'تكملة الفصل', url: 'https://youtu.be/abc' });
  assert.deepEqual(m.parseLine('www.youtube.com/watch?v=z1).'), { title: '', url: 'https://www.youtube.com/watch?v=z1' });
  assert.equal(m.parseLine('just a title').error, 'noLink');
  assert.equal(m.parseLine('javascript:alert(1)').error, 'noLink');
});
test('planInbox: numbers continue after the course\'s last lecture and skip used numbers; duplicates (any course) and repeats are not added', () => {
  const existing = [lec({ id: 'x1', number: 3, recordingUrl: 'https://youtu.be/old' }), lec({ id: 'x2', number: 5 }), lec({ id: 'y1', courseId: 'c2', number: 9, recordingUrl: 'https://youtu.be/other' })];
  const numbers = s.lectureNumbers(existing);
  assert.equal(m.nextNumber(existing, 'c1', numbers), 6);
  const text = ['youtu.be/new1', '', 'https://www.youtube.com/watch?v=old', 'youtu.be/new1', 'title only', 'youtube.com/watch?v=other', 'youtu.be/new2'].join('\n');
  const { rows, tooMany } = m.planInbox(text, 'c1', existing, numbers, 4);
  assert.equal(tooMany, false);
  assert.deepEqual(rows.map((r) => [r.status, r.number]), [['new', 4], ['duplicate', null], ['repeated', null], ['noLink', null], ['duplicate', null], ['new', 6]]);
  assert.equal(rows[1].duplicateOf, 'x1');
  assert.equal(rows[4].duplicateOf, 'y1');
});
test('planInbox: more than 30 lines is flagged and only the first 30 are planned; validateInbox', () => {
  const text = Array.from({ length: 31 }, (_, i) => `youtu.be/v${i}`).join('\n');
  const r = m.planInbox(text, 'c1', [], new Map(), 1);
  assert.equal(r.tooMany, true);
  assert.equal(r.rows.length, 30);
  assert.deepEqual(m.validateInbox({ courseId: '', publishedOn: '2026-13-01x', duration: '3', start: '0' }), { courseId: 'required', publishedOn: 'date', duration: 'duration', start: 'number' });
  assert.deepEqual(m.validateInbox({ courseId: 'c1', publishedOn: '2026-11-14', duration: '', start: '6' }), {});
});
test('lectureDraft: a recorded lecture is edited on its publish day', () => {
  const d = s.lectureDraft(lec({ startsAt: '2026-11-13T22:00:00.000Z', publishedOn: '2026-11-20' }), HEB);
  assert.equal(d.date, '2026-11-20');
  assert.equal(s.lectureDraft(lec({ delivery: 'online', startsAt: '2026-11-13T06:00:00.000Z', publishedOn: '2026-11-20' }), HEB).date, '2026-11-13');
});

const passed = results.filter(([, ok]) => ok).length;
console.log(`\n${passed}/${results.length} weekly unit tests passed`);
process.exit(passed === results.length ? 0 : 1);
