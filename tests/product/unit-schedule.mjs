// Phase 3B-1 — unit tests of the pure timetable / lecture / calendar rules
// (product/student/schedule/model.ts). Plain Node 22 with type stripping:
//   node tests/product/unit-schedule.mjs
// The product code imports its modules without file extensions (as the bundler does); the small
// resolve hook below adds ".ts" for relative imports so Node can load the same files unchanged.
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
const m = await import('../../product/student/schedule/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`); } };
const HEB = 'Asia/Hebron';
const course = (o) => ({ id: 'c1', semesterId: 's1', specializationId: null, name: 'Circuits', code: '', section: '', instructors: [], description: '', credits: 3, color: 'brand', icon: 'book', status: 'in_progress', archivedAt: null, notes: '', updatedAt: '', ...o });
const entry = (o) => ({ id: 'e1', courseId: 'c1', weekday: 1, startTime: '08:00', endTime: '09:30', timeZone: HEB, kind: 'lecture', room: 'B201', section: '', notes: '', delivery: 'in_person', meetingUrl: '', ...o });
const lec = (o) => ({ id: 'l1', courseId: 'c1', entryId: 'e1', source: 'timetable', number: null, title: '', topic: '', startsAt: '2026-11-02T06:00:00.000Z', durationMinutes: 90, room: 'B201', studyStatus: 'not_started', attendance: 'unrecorded', cancelledAt: null, rescheduled: false, notes: '', delivery: 'in_person', meetingUrl: '', recordingUrl: '', ...o });
const fall = { startsOn: '2026-10-12', endsOn: '2027-02-05' };
const local = (iso, tz = HEB) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

test('occurrenceDays: every Monday of the semester, ends inclusive', () => {
  const d = m.occurrenceDays(1, { startsOn: '2026-10-12', endsOn: '2026-11-02' });
  assert.deepEqual(d, ['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02']);
  assert.deepEqual(m.occurrenceDays(3, { startsOn: '2026-10-12', endsOn: '2026-10-13' }), []);
});
test('occurrenceDays: "from today" starts at the first matching day on or after today', () => {
  assert.deepEqual(m.occurrenceDays(1, { startsOn: '2026-10-12', endsOn: '2026-11-02' }, '2026-10-20'), ['2026-10-26', '2026-11-02']);
  assert.deepEqual(m.occurrenceDays(1, { startsOn: '2026-10-12', endsOn: '2026-11-02' }, '2026-10-26'), ['2026-10-26', '2026-11-02']);
  assert.deepEqual(m.occurrenceDays(1, { startsOn: '2026-10-12', endsOn: '2026-11-02' }, '2026-12-01'), []);
});
test('lecturesFor (Hebron DST end, Oct 2026): 08:00 local before and after the change — two different UTC hours', () => {
  const list = m.lecturesFor(entry(), { startsOn: '2026-10-19', endsOn: '2026-11-02' }, []);
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((l) => l.startsAt), ['2026-10-19T05:00:00.000Z', '2026-10-26T06:00:00.000Z', '2026-11-02T06:00:00.000Z']);
  assert.ok(list.every((l) => local(l.startsAt).endsWith('08:00') && l.durationMinutes === 90 && l.room === 'B201' && l.entryId === 'e1'));
});
test('lecturesFor (Hebron DST start, Mar 2027) and Amman (no DST): wall time kept', () => {
  const heb = m.lecturesFor(entry({ weekday: 6 }), { startsOn: '2027-03-20', endsOn: '2027-04-03' }, []);
  assert.deepEqual(heb.map((l) => local(l.startsAt)), ['Sat, 20/03/2027, 08:00', 'Sat, 27/03/2027, 08:00', 'Sat, 03/04/2027, 08:00']);
  assert.notEqual(heb[0].startsAt.slice(11, 13), heb[2].startsAt.slice(11, 13));
  const amm = m.lecturesFor(entry({ weekday: 6, timeZone: 'Asia/Amman' }), { startsOn: '2027-03-20', endsOn: '2027-04-03' }, []);
  assert.ok(amm.every((l) => l.startsAt.slice(11, 16) === '05:00'));
});
test('lecturesFor: a whole semester gives one lecture per week; generating again only fills gaps', () => {
  const all = m.lecturesFor(entry(), fall, []);
  assert.equal(all.length, 17);
  const existing = all.slice(0, 10).map((l, i) => lec({ id: `x${i}`, startsAt: l.startsAt }));
  assert.equal(m.lecturesFor(entry(), fall, existing).length, 7);
  assert.equal(m.lecturesFor(entry(), fall, existing.map((l) => ({ ...l, entryId: 'other' }))).length, 17, 'lectures of another slot do not count');
});
test('validateEntry: required fields, end after start, 10 minutes to 6 hours, lengths', () => {
  const ok = { courseId: 'c1', weekday: '1', startTime: '08:00', endTime: '09:30', kind: 'lecture', room: '', section: '', notes: '' };
  assert.deepEqual(m.validateEntry(ok), {});
  assert.deepEqual(m.validateEntry({ ...ok, courseId: '', startTime: '', endTime: '' }), { courseId: 'required', startTime: 'required', endTime: 'required' });
  assert.equal(m.validateEntry({ ...ok, endTime: '07:00' }).endTime, 'endAfterStart');
  assert.equal(m.validateEntry({ ...ok, endTime: '08:05' }).endTime, 'tooShort');
  assert.equal(m.validateEntry({ ...ok, endTime: '14:01' }).endTime, 'tooLong6h');
  assert.equal(m.validateEntry({ ...ok, startTime: '8:00' }).startTime, 'time');
  assert.equal(m.validateEntry({ ...ok, room: 'r'.repeat(41) }).room, 'tooLong');
  assert.equal(m.validateEntry({ ...ok, weekday: '7' }).weekday, 'required');
});
test('Q-10 conflictsWith: same semester and weekday, overlapping times; touching is fine; archived/withdrawn/other semester ignored', () => {
  const courses = [course(), course({ id: 'c2' }), course({ id: 'c3', semesterId: 's2' }), course({ id: 'c4', archivedAt: '2026-01-01' }), course({ id: 'c5', status: 'withdrawn' })];
  const slots = [entry(), entry({ id: 'e2', courseId: 'c3' }), entry({ id: 'e3', courseId: 'c4' }), entry({ id: 'e4', courseId: 'c5' }), entry({ id: 'e5', courseId: 'c2', startTime: '09:30', endTime: '10:30' })];
  assert.deepEqual(m.conflictsWith({ courseId: 'c2', weekday: 1, startTime: '09:00', endTime: '10:00' }, slots, courses).map((e) => e.id), ['e1', 'e5']);
  assert.deepEqual(m.conflictsWith({ courseId: 'c2', weekday: 1, startTime: '09:30', endTime: '09:40' }, slots, courses, 'e5').map((e) => e.id), []);
  assert.deepEqual(m.conflictsWith({ courseId: 'c2', weekday: 2, startTime: '08:00', endTime: '09:00' }, slots, courses), []);
  assert.deepEqual(m.conflictsWith({ courseId: 'c1', weekday: 1, startTime: '08:30', endTime: '09:00' }, slots, courses, 'e1').map((e) => e.id), []);
  assert.equal(m.timetableConflicts(m.semesterSlots(slots, courses, 's1')).length, 0);
  assert.equal(m.timetableConflicts([entry(), entry({ id: 'e9', startTime: '09:00', endTime: '10:00' })]).length, 1);
});
test('Q-7 shiftPlan: upcoming lectures move within their week (first day Saturday); past and individually moved ones stay', () => {
  const now = new Date('2026-10-28T10:00:00Z');
  const lectures = [
    lec({ id: 'past', startsAt: '2026-10-26T06:00:00.000Z' }),
    lec({ id: 'next', startsAt: '2026-11-02T06:00:00.000Z' }),
    lec({ id: 'moved', startsAt: '2026-11-09T07:00:00.000Z', rescheduled: true }),
    lec({ id: 'cancel', startsAt: '2026-11-16T06:00:00.000Z', cancelledAt: '2026-10-01T00:00:00Z' }),
  ];
  // Monday 08:00 → Wednesday 10:00–11:00, room C1; the student's week starts on Saturday (6).
  const plan = m.shiftPlan(entry({ weekday: 3, startTime: '10:00', endTime: '11:00', room: 'C1' }), lectures, now, 6);
  assert.deepEqual(plan.map((p) => p.id), ['next', 'cancel']);
  assert.deepEqual(plan.map((p) => local(p.startsAt)), ['Wed, 04/11/2026, 10:00', 'Wed, 18/11/2026, 10:00']);
  assert.ok(plan.every((p) => p.durationMinutes === 60 && p.room === 'C1'));
});
test('Q-7 shiftPlan: the week start decides the target week (Monday → Saturday)', () => {
  const now = new Date('2026-10-28T10:00:00Z');
  const l = [lec({ id: 'next', startsAt: '2026-11-02T06:00:00.000Z' })]; // Monday 2 Nov
  assert.equal(local(m.shiftPlan(entry({ weekday: 6 }), l, now, 6)[0].startsAt), 'Sat, 31/10/2026, 08:00'); // week Sat 31 Oct – Fri 6 Nov
  assert.equal(local(m.shiftPlan(entry({ weekday: 6 }), l, now, 1)[0].startsAt), 'Sat, 07/11/2026, 08:00'); // week Mon 2 – Sun 8 Nov
  assert.equal(local(m.shiftPlan(entry({ weekday: 6 }), l, now, 0)[0].startsAt), 'Sat, 07/11/2026, 08:00'); // week Sun 1 – Sat 7 Nov
  assert.deepEqual(m.shiftPlan(entry(), l, now, 6), [], 'no change → nothing to send');
});
test('removableOnDelete: only upcoming lectures the student never touched', () => {
  const now = new Date('2026-10-28T10:00:00Z');
  const list = [lec({ id: 'a', startsAt: '2026-10-26T06:00:00.000Z' }), lec({ id: 'b' }), lec({ id: 'c', startsAt: '2026-11-09T06:00:00.000Z', notes: 'x' }),
    lec({ id: 'd', startsAt: '2026-11-16T06:00:00.000Z', studyStatus: 'done' }), lec({ id: 'e', startsAt: '2026-11-23T06:00:00.000Z', entryId: 'e2' })];
  assert.deepEqual(m.removableOnDelete('e1', list, now).map((l) => l.id), ['b']);
});
test('courseProgress: done ÷ passed (cancelled excluded); studied ahead reported apart; null before any lecture passed', () => {
  const now = new Date('2026-11-03T12:00:00Z');
  const list = [
    lec({ id: 'a', startsAt: '2026-10-19T05:00:00.000Z', studyStatus: 'done' }),
    lec({ id: 'b', startsAt: '2026-10-26T06:00:00.000Z' }),
    lec({ id: 'c', startsAt: '2026-11-02T06:00:00.000Z', cancelledAt: '2026-11-01T00:00:00Z' }),
    lec({ id: 'd', startsAt: '2026-11-03T11:00:00.000Z', studyStatus: 'done' }), // still running at 12:00 (90 min)
    lec({ id: 'e', startsAt: '2026-11-09T06:00:00.000Z', studyStatus: 'done' }),
    lec({ id: 'o', courseId: 'c2', startsAt: '2026-10-19T05:00:00.000Z' }),
  ];
  assert.deepEqual(m.courseProgress(list, 'c1', now), { passed: 2, done: 1, ahead: 2, cancelled: 1, ratio: 0.5 });
  assert.equal(m.courseProgress(list, 'c1', new Date('2026-10-01T00:00:00Z')).ratio, null);
  assert.equal(m.courseProgress([], 'c1', now).ratio, null);
});
test('backlog and filters: backlog = passed, not cancelled, not done; upcoming sorted soonest first', () => {
  const now = new Date('2026-11-03T12:00:00Z');
  const list = [lec({ id: 'a', startsAt: '2026-10-19T05:00:00.000Z', studyStatus: 'in_progress' }), lec({ id: 'b', startsAt: '2026-10-26T06:00:00.000Z', studyStatus: 'done' }),
    lec({ id: 'c', startsAt: '2026-10-27T06:00:00.000Z', cancelledAt: 'x' }), lec({ id: 'd', startsAt: '2026-11-16T06:00:00.000Z' }), lec({ id: 'e', startsAt: '2026-11-09T06:00:00.000Z', attendance: 'attended' })];
  const f = (o) => m.filterLectures(list, { courseId: '', when: 'all', study: 'all', attendance: 'all', ...o }, now).map((l) => l.id);
  assert.deepEqual(f({ when: 'backlog' }), ['a']);
  assert.deepEqual(f({ when: 'upcoming' }), ['e', 'd']);
  assert.deepEqual(f({ when: 'past' }), ['b', 'a']);
  assert.deepEqual(f({ when: 'cancelled' }), ['c']);
  assert.deepEqual(f({ attendance: 'attended' }), ['e']);
  assert.deepEqual(f({ study: 'done' }), ['b']);
});
test('lectureNumbers: by date per course, cancelled skipped, a typed number wins', () => {
  const list = [lec({ id: 'a', startsAt: '2026-10-19T05:00:00.000Z' }), lec({ id: 'c', startsAt: '2026-11-02T06:00:00.000Z' }), lec({ id: 'b', startsAt: '2026-10-26T06:00:00.000Z', cancelledAt: 'x' }),
    lec({ id: 'd', startsAt: '2026-11-09T06:00:00.000Z', number: 7 }), lec({ id: 'z', courseId: 'c2', startsAt: '2026-11-09T06:00:00.000Z' })];
  const n = m.lectureNumbers(list);
  assert.deepEqual(['a', 'b', 'c', 'd', 'z'].map((k) => n.get(k)), [1, null, 2, 7, 1]);
});
test('validateLecture: date, time, duration 5–600, optional number ≥ 1', () => {
  const ok = { courseId: 'c1', date: '2026-11-05', time: '10:00', duration: '60', title: '', number: '', topic: '', room: '' };
  assert.deepEqual(m.validateLecture(ok), {});
  assert.equal(m.validateLecture({ ...ok, date: '2026-02-30' }).date, 'date');
  assert.equal(m.validateLecture({ ...ok, duration: '4' }).duration, 'duration');
  assert.equal(m.validateLecture({ ...ok, duration: '601' }).duration, 'duration');
  assert.equal(m.validateLecture({ ...ok, number: '0' }).number, 'number');
  assert.equal(m.validateLecture({ ...ok, time: '25:00' }).time, 'time');
  const d = m.lectureDraft(lec({ startsAt: '2026-10-19T05:00:00.000Z', number: 3 }), HEB);
  assert.deepEqual([d.date, d.time, d.number, d.duration], ['2026-10-19', '08:00', '3', '90']);
});
test('calendarRange: month grid starts on the student\'s first day and covers whole weeks; Feb and December edges', () => {
  const nov = m.calendarRange('month', '2026-11-11', 6);
  assert.equal(nov.days[0], '2026-10-31'); // Saturday before 1 Nov (a Sunday)
  assert.equal(nov.days.length % 7, 0);
  assert.ok(nov.days.includes('2026-11-30') && nov.days.at(-1) >= '2026-11-30');
  assert.deepEqual([nov.prev, nov.next], ['2026-10-01', '2026-12-01']);
  assert.equal(m.calendarRange('month', '2026-11-11', 0).days[0], '2026-11-01');
  assert.equal(m.calendarRange('month', '2026-11-11', 1).days[0], '2026-10-26');
  assert.deepEqual([m.calendarRange('month', '2026-12-05', 6).next, m.calendarRange('month', '2027-01-05', 6).prev], ['2027-01-01', '2026-12-01']);
  assert.ok(m.calendarRange('month', '2027-02-10', 6).days.includes('2027-02-28'));
  const wk = m.calendarRange('week', '2026-11-11', 6);
  assert.deepEqual([wk.days[0], wk.days[6], wk.prev, wk.next], ['2026-11-07', '2026-11-13', '2026-10-31', '2026-11-14']);
  assert.deepEqual(m.calendarRange('day', '2026-12-31', 6), { days: ['2026-12-31'], prev: '2026-12-30', next: '2027-01-01' });
});
test('byLocalDay: a lecture at 23:30 local belongs to that local day, not the UTC day', () => {
  const g = m.byLocalDay([lec({ id: 'late', startsAt: '2026-11-05T21:30:00.000Z' })], HEB); // 23:30 in Hebron (UTC+2)
  assert.deepEqual([...g.keys()], ['2026-11-05']);
  assert.deepEqual([...m.byLocalDay([lec({ id: 'x', startsAt: '2026-11-05T22:30:00.000Z' })], HEB).keys()], ['2026-11-06']);
});
test('gridHours and time helpers', () => {
  assert.deepEqual(m.gridHours([entry({ startTime: '08:30', endTime: '09:15' }), entry({ startTime: '13:00', endTime: '14:40' })]), { from: 480, to: 900 });
  assert.equal(m.hmIn('2026-10-19T05:00:00.000Z', HEB), '08:00');
  assert.equal(m.slotMinutes(entry()), 90);
});

// ------------------------------------------------------------------ Section L-1: online and recorded lectures
test('L1-1 normalizeLink: any web link (https:// added when missing); other schemes, spaces, no host and over 500 refused', () => {
  assert.deepEqual(m.normalizeLink(''), { url: '' });
  assert.deepEqual(m.normalizeLink('  '), { url: '' });
  assert.deepEqual(m.normalizeLink(' https://zoom.us/j/1?pwd=x '), { url: 'https://zoom.us/j/1?pwd=x' });
  assert.deepEqual(m.normalizeLink('zoom.us/j/123'), { url: 'https://zoom.us/j/123' });
  assert.deepEqual(m.normalizeLink('youtu.be/abc'), { url: 'https://youtu.be/abc' });
  assert.deepEqual(m.normalizeLink('www.youtube.com/watch?v=1&t=2'), { url: 'https://www.youtube.com/watch?v=1&t=2' });
  assert.deepEqual(m.normalizeLink('http://meet.google.com/a-b'), { url: 'http://meet.google.com/a-b' });
  assert.deepEqual(m.normalizeLink('HTTPS://Teams.Microsoft.com/l/x'), { url: 'HTTPS://Teams.Microsoft.com/l/x' });
  for (const bad of ['javascript:alert(1)', 'JavaScript:x', 'data:text/html,x', 'file:///etc/passwd', 'mailto:a@b.co', 'https://a b', 'localhost', 'https://x', 'zoom']) {
    assert.deepEqual(m.normalizeLink(bad), { error: 'link' }, bad);
  }
  assert.deepEqual(m.normalizeLink(`https://a.co/${'x'.repeat(490)}`), { error: 'linkTooLong' });
  assert.deepEqual(m.normalizeLink(`a.co/${'x'.repeat(487)}`), { url: `https://a.co/${'x'.repeat(487)}` }, '500 characters once https:// is added');
});
test('L-1 validateEntry / validateLecture: the link that goes with the delivery is checked', () => {
  const ok = { courseId: 'c1', weekday: '1', startTime: '08:00', endTime: '09:30', kind: 'lecture', room: '', section: '', notes: '' };
  assert.deepEqual(m.validateEntry({ ...ok, delivery: 'online', meetingUrl: '' }), {}, 'a link is optional');
  assert.equal(m.validateEntry({ ...ok, delivery: 'online', meetingUrl: 'javascript:x' }).meetingUrl, 'link');
  assert.equal(m.validateEntry({ ...ok, delivery: 'blended', meetingUrl: 'bad link' }).meetingUrl, 'link');
  assert.deepEqual(m.validateEntry({ ...ok, delivery: 'in_person', meetingUrl: 'javascript:x' }), {}, 'in person: the hidden link is ignored (and not saved)');
  const lok = { courseId: 'c1', date: '2026-11-02', time: '08:00', duration: '60', title: '', number: '', topic: '', room: '' };
  assert.deepEqual(m.validateLecture(lok), {});
  assert.equal(m.validateLecture({ ...lok, delivery: 'recorded', recordingUrl: 'data:x' }).recordingUrl, 'link');
  assert.deepEqual(m.validateLecture({ ...lok, delivery: 'recorded', recordingUrl: 'youtu.be/x', meetingUrl: 'bad' }), {});
  assert.equal(m.validateLecture({ ...lok, delivery: 'online', meetingUrl: 'bad' }).meetingUrl, 'link');
});
test('L-1 linksFor: only the link of the chosen delivery is saved, the other is cleared', () => {
  assert.deepEqual(m.linksFor('online', ' zoom.us/j/1 ', 'youtu.be/x'), { meetingUrl: 'https://zoom.us/j/1', recordingUrl: '' });
  assert.deepEqual(m.linksFor('recorded', 'zoom.us/j/1', 'youtu.be/x'), { meetingUrl: '', recordingUrl: 'https://youtu.be/x' });
  assert.deepEqual(m.linksFor('in_person', 'zoom.us/j/1', 'youtu.be/x'), { meetingUrl: '', recordingUrl: '' });
});
test('L-1 lecturesFor: generated lectures take the slot delivery and link', () => {
  const list = m.lecturesFor(entry({ delivery: 'online', meetingUrl: 'https://zoom.us/j/1' }), { startsOn: '2026-10-19', endsOn: '2026-11-02' }, []);
  assert.equal(list.length, 3);
  assert.ok(list.every((l) => l.delivery === 'online' && l.meetingUrl === 'https://zoom.us/j/1'));
  const old = m.lecturesFor({ id: 'e1', courseId: 'c1', weekday: 1, startTime: '08:00', endTime: '09:30', timeZone: HEB, room: '' }, { startsOn: '2026-10-19', endsOn: '2026-10-19' }, []);
  assert.equal('delivery' in old[0], false, 'without a delivery nothing is sent (database default)');
});
test('L-1 deliveryPlan: upcoming lectures still on the old delivery/link follow; exceptions and past ones stay', () => {
  const now = new Date('2026-11-01T00:00:00Z');
  const prev = entry({ delivery: 'online', meetingUrl: 'https://zoom.us/j/1' });
  const lectures = [
    lec({ id: 'past', startsAt: '2026-10-26T06:00:00.000Z', delivery: 'online', meetingUrl: 'https://zoom.us/j/1' }),
    lec({ id: 'a', startsAt: '2026-11-02T06:00:00.000Z', delivery: 'online', meetingUrl: 'https://zoom.us/j/1' }),
    lec({ id: 'b', startsAt: '2026-11-09T06:00:00.000Z', delivery: 'online', meetingUrl: 'https://zoom.us/j/1', rescheduled: true }),
    lec({ id: 'rec', startsAt: '2026-11-16T06:00:00.000Z', delivery: 'recorded', recordingUrl: 'https://youtu.be/x' }),
    lec({ id: 'other', startsAt: '2026-11-23T06:00:00.000Z', delivery: 'online', meetingUrl: 'https://zoom.us/j/OTHER' }),
    lec({ id: 'slot2', entryId: 'e2', startsAt: '2026-11-03T06:00:00.000Z', delivery: 'online', meetingUrl: 'https://zoom.us/j/1' }),
  ];
  assert.deepEqual(m.deliveryPlan(prev, { delivery: 'online', meetingUrl: 'https://zoom.us/j/2' }, lectures, now),
    [{ id: 'a', delivery: 'online', meetingUrl: 'https://zoom.us/j/2' }, { id: 'b', delivery: 'online', meetingUrl: 'https://zoom.us/j/2' }]);
  assert.deepEqual(m.deliveryPlan(prev, { delivery: 'online', meetingUrl: 'https://zoom.us/j/1' }, lectures, now), [], 'nothing changed');
  assert.deepEqual(m.deliveryPlan(prev, { delivery: 'in_person', meetingUrl: '' }, lectures, now).map((x) => x.id), ['a', 'b']);
});
test('L-1 mergeShifts: one change per lecture', () => {
  assert.deepEqual(m.mergeShifts([{ id: 'a', startsAt: 's', durationMinutes: 60, room: 'r' }], [{ id: 'a', delivery: 'online', meetingUrl: 'u' }, { id: 'b', delivery: 'online', meetingUrl: 'u' }]),
    [{ id: 'a', startsAt: 's', durationMinutes: 60, room: 'r', delivery: 'online', meetingUrl: 'u' }, { id: 'b', delivery: 'online', meetingUrl: 'u' }]);
});
test('L1-3 joinLive: stands out from 15 minutes before until the end; never for a cancelled lecture', () => {
  const l = lec({ startsAt: '2026-11-02T06:00:00.000Z', durationMinutes: 90 });
  assert.equal(m.joinLive(l, new Date('2026-11-02T05:44:59Z')), false);
  assert.equal(m.joinLive(l, new Date('2026-11-02T05:45:00Z')), true);
  assert.equal(m.joinLive(l, new Date('2026-11-02T07:29:59Z')), true);
  assert.equal(m.joinLive(l, new Date('2026-11-02T07:30:00Z')), false);
  assert.equal(m.joinLive({ ...l, cancelledAt: '2026-11-01T00:00:00Z' }, new Date('2026-11-02T06:10:00Z')), false);
});

const passed = results.filter(([, ok]) => ok).length;
console.log(`\n${passed}/${results.length} schedule unit tests passed`);
process.exit(passed === results.length ? 0 : 1);
