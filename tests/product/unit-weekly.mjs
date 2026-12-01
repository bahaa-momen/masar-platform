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
const pl = await import('../../product/student/weekly/planner.ts');
const rv = await import('../../product/student/weekly/reviews.ts');
const ap = await import('../../product/student/weekly/aiPlan.ts');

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

// ------------------------------------------------------------------ L-2B: the planner
const item = (o) => ({ id: 'i1', day: '2026-11-15', courseId: 'c1', lectureId: null, plannedMinutes: 30, status: 'planned', kind: 'general', origin: 'manual', ...o });
const base = (o) => ({ from: '2026-11-14', to: '2026-11-20', today: '2026-11-15', now: new Date('2026-11-15T08:00:00Z'), timeZone: HEB, semesterId: 's1',
  courses: [course({ id: 'c1', weeklyLectures: null, studyWeekday: 1, reviewWeekday: 4, studyFactor: 150 })], lectures: [], items: [], exams: [], rhythm: { dayMinutes: [180, 180, 180, 180, 180, 180, 180], backlogMinutes: 60 }, ...o });

test('L-2B studyMinutes and dayOfWeek', () => {
  assert.equal(pl.studyMinutes(60, 150), 90);
  assert.equal(pl.studyMinutes(10, 100), 15);
  assert.equal(pl.studyMinutes(50, 125), 65);
  assert.equal(pl.dayOfWeek('2026-11-14', 1), '2026-11-16'); // Monday of the Saturday week
  assert.equal(pl.dayOfWeek('2026-11-14', 6), '2026-11-14');
});
test('L-2B planWeek: this week\'s lectures go on the study day ("watch and study" when not watched), the review on its day; nothing on a past day', () => {
  const lectures = [lec({ id: 'a', publishedOn: '2026-11-14', durationMinutes: 60 }), lec({ id: 'b', publishedOn: '2026-11-14', durationMinutes: 60, watchedAt: '2026-11-14T10:00:00Z' })];
  const d = pl.planWeek(base({ lectures }));
  const by = Object.fromEntries(d.suggestions.map((x) => [x.key, x]));
  assert.deepEqual([by['l:a'].day, by['l:a'].kind, by['l:a'].minutes], ['2026-11-16', 'watch', 150]);
  assert.deepEqual([by['l:b'].day, by['l:b'].kind, by['l:b'].minutes], ['2026-11-17', 'study', 90]); // 150 of Monday's 180 used → the next day
  assert.deepEqual([by['r:c1'].day, by['r:c1'].kind, by['r:c1'].minutes], ['2026-11-19', 'review', 30]);
  assert.ok(d.suggestions.every((x) => x.day >= '2026-11-15'));
  assert.deepEqual(d.unplaced, []);
});
test('L-2B planWeek: a full day moves the item to the next day with room; a lecture published later waits for it; expected lectures reserve time', () => {
  const lectures = [lec({ id: 'a', publishedOn: '2026-11-14', durationMinutes: 60 }), lec({ id: 'late', publishedOn: '2026-11-18', durationMinutes: 60 })];
  const courses = [course({ id: 'c1', weeklyLectures: 3, studyWeekday: 1, reviewWeekday: null })];
  const d = pl.planWeek(base({ lectures, courses, rhythm: { dayMinutes: [180, 100, 180, 180, 180, 180, 180], backlogMinutes: 60 } }));
  const by = Object.fromEntries(d.suggestions.map((x) => [x.key, x]));
  assert.equal(by['l:a'].day, '2026-11-17'); // Monday has 100 < 150 → Tuesday
  assert.equal(by['l:late'].day, '2026-11-18'); // never before it is published
  assert.ok(by['x:c1:0'] && by['x:c1:0'].lectureId === null && by['x:c1:0'].reason === 'expected');
  assert.equal(d.suggestions.filter((x) => x.reason === 'expected').length, 1);
});
test('L-2B planWeek: fixed lectures, exams and planned items take room; what does not fit is listed (never squeezed)', () => {
  const lectures = [lec({ id: 'a', publishedOn: '2026-11-14', durationMinutes: 90 }), lec({ id: 'live', delivery: 'in_person', startsAt: '2026-11-16T06:00:00Z', durationMinutes: 120, attendance: 'unrecorded' })];
  const d = pl.planWeek(base({ lectures, rhythm: { dayMinutes: [0, 150, 0, 0, 0, 0, 0], backlogMinutes: 60 }, courses: [course({ id: 'c1', studyWeekday: 1, reviewWeekday: null })] }));
  const mon = d.days.find((x) => x.day === '2026-11-16');
  assert.equal(mon.fixed, 120);
  assert.deepEqual(d.unplaced.map((u) => [u.key, u.why]).sort(), [['l:a', 'noRoom'], ['l:live', 'noRoom']]);
  assert.deepEqual(d.suggestions, []);
});
test('L-2B planWeek: a lecture already planned (today or later, or done) is not suggested again; undone suggested items on a past day are stale and come back', () => {
  const lectures = [lec({ id: 'a', publishedOn: '2026-11-14' }), lec({ id: 'b', publishedOn: '2026-11-14' })];
  const items = [item({ id: 'p1', lectureId: 'a', day: '2026-11-16' }), item({ id: 'old', lectureId: 'b', day: '2026-11-14', origin: 'suggested' }), item({ id: 'rv', day: '2026-11-19', kind: 'review' })];
  const d = pl.planWeek(base({ lectures, items }));
  assert.deepEqual(d.stale, ['old']);
  assert.deepEqual(d.suggestions.map((x) => x.key).sort(), ['l:b']); // review already there, a already planned
  assert.equal(d.days.find((x) => x.day === '2026-11-16').planned, 30);
});
test('L-2B planWeek: late lectures of earlier weeks fill what is left, a course with a near exam first, within the daily limit; studied or other-semester ones never', () => {
  const courses = [course({ id: 'c1', studyWeekday: null, reviewWeekday: null }), course({ id: 'c2', studyWeekday: null, reviewWeekday: null }), course({ id: 'c9', semesterId: 's2' })];
  const lectures = [
    lec({ id: 'o1', courseId: 'c1', publishedOn: '2026-11-01', durationMinutes: 20, studyStatus: 'not_started', watchedAt: '2026-11-02T00:00:00Z' }),
    lec({ id: 'o2', courseId: 'c2', publishedOn: '2026-11-05', durationMinutes: 20, watchedAt: '2026-11-05T00:00:00Z' }),
    lec({ id: 'o3', courseId: 'c1', publishedOn: '2026-11-03', durationMinutes: 20, studyStatus: 'done' }),
    lec({ id: 'o4', courseId: 'c9', publishedOn: '2026-11-03', durationMinutes: 20 }),
  ];
  const exams = [{ id: 'e', courseId: 'c2', startsAt: '2026-11-25T08:00:00Z', durationMinutes: 60 }];
  const d = pl.planWeek(base({ courses, lectures, exams, rhythm: { dayMinutes: [180, 180, 180, 180, 180, 180, 180], backlogMinutes: 30 } }));
  assert.deepEqual(d.suggestions.map((x) => [x.key, x.day, x.reason]), [['b:o2', '2026-11-15', 'backlog'], ['b:o1', '2026-11-16', 'backlog']]);
});
test('L-2B autoRhythm: two courses a study day in her week order, skipping days off; review three study days later', () => {
  const m2 = pl.autoRhythm(['a', 'b', 'c', 'd', 'e'], [120, 120, 120, 120, 120, 0, 120], 6); // Fri off
  assert.deepEqual([...m2.entries()], [['a', { study: 6, review: 2 }], ['b', { study: 6, review: 2 }], ['c', { study: 0, review: 3 }], ['d', { study: 0, review: 3 }], ['e', { study: 1, review: 4 }]]);
  assert.equal(pl.autoRhythm(['a'], [0, 0, 0, 0, 0, 0, 0], 6).size, 0);
  assert.deepEqual(pl.validateRhythm({ dayMinutes: ['120', '961', 'x', '0', '0', '0', '0'], backlog: '500' }), { day1: 'dayMinutes', day2: 'dayMinutes', backlog: 'backlog' });
});

// ------------------------------------------------------------------ L-2C: lecture reviews
const L5 = [1, 3, 7, 14, 30];
test('L-2C reviewState: not studied → none; the first review = study day (her zone) + first interval; a saved step/date wins; past the last step → complete; cancelled → none', () => {
  assert.deepEqual(rv.reviewState(lec({}), L5, HEB), { kind: 'notStudied' });
  assert.deepEqual(rv.reviewState(lec({ studyStatus: 'done', studiedAt: '2026-11-14T21:30:00Z' }), L5, HEB), { kind: 'scheduled', step: 0, due: '2026-11-15' });
  assert.deepEqual(rv.reviewState(lec({ studyStatus: 'done', studiedAt: '2026-11-14T21:30:00Z', reviewStep: 2, reviewDue: '2026-11-30' }), L5, HEB), { kind: 'scheduled', step: 2, due: '2026-11-30' });
  assert.deepEqual(rv.reviewState(lec({ studyStatus: 'done', studiedAt: '2026-11-01T10:00:00Z', reviewStep: 5 }), L5, HEB), { kind: 'complete' });
  assert.deepEqual(rv.reviewState(lec({ studyStatus: 'done', studiedAt: '2026-11-01T10:00:00Z', cancelledAt: '2026-11-02T00:00:00Z' }), L5, HEB), { kind: 'notStudied' });
});
test('W-2 afterReview: "good" one step up, "hard" same step, "again" one step down (never below the first); past the end → complete', () => {
  assert.deepEqual(rv.afterReview(0, 'good', L5, '2026-11-15'), { step: 1, due: '2026-11-18' });
  assert.deepEqual(rv.afterReview(2, 'hard', L5, '2026-11-15'), { step: 2, due: '2026-11-22' });
  assert.deepEqual(rv.afterReview(2, 'again', L5, '2026-11-15'), { step: 1, due: '2026-11-18' });
  assert.deepEqual(rv.afterReview(0, 'again', L5, '2026-11-15'), { step: 0, due: '2026-11-16' });
  assert.deepEqual(rv.afterReview(4, 'good', L5, '2026-11-15'), { step: 5, due: null });
  assert.deepEqual(rv.afterReview(0, 'good', [2], '2026-11-15'), { step: 1, due: null });
});
test('L-2C dueReviews: due on or before the day, overdue first; reviewMinutes; parseLadder (Arabic digits, Arabic comma, limits)', () => {
  const list = [lec({ id: 'a', studyStatus: 'done', studiedAt: '2026-11-10T10:00:00Z' }), lec({ id: 'b', studyStatus: 'done', studiedAt: '2026-11-14T10:00:00Z', reviewStep: 1, reviewDue: '2026-11-15' }),
    lec({ id: 'c', studyStatus: 'done', studiedAt: '2026-11-14T10:00:00Z', reviewStep: 1, reviewDue: '2026-11-17' }), lec({ id: 'd' })];
  assert.deepEqual(rv.dueReviews(list, L5, '2026-11-15', HEB).map((x) => [x.lecture.id, x.due]), [['a', '2026-11-11'], ['b', '2026-11-15']]);
  assert.equal(rv.reviewMinutes(60), 15);
  assert.equal(rv.reviewMinutes(20), 10);
  assert.equal(rv.reviewMinutes(300), 45);
  assert.deepEqual(rv.parseLadder('١، ٣، ٧ ، 14,30'), { ladder: [1, 3, 7, 14, 30] });
  assert.deepEqual(rv.parseLadder('2 5'), { ladder: [2, 5] });
  for (const bad of ['', '0, 3', '1,2,3,4,5,6,7,8,9', '1, 400', 'a']) assert.deepEqual(rv.parseLadder(bad), { error: 'ladder' }, bad);
});
test('L-2C planWeek: due lecture reviews of the week come first, on their day (overdue → today); a review already planned is not repeated', () => {
  const lectures = [lec({ id: 'r1', studyStatus: 'done', studiedAt: '2026-11-10T10:00:00Z', durationMinutes: 60 }), lec({ id: 'r2', studyStatus: 'done', studiedAt: '2026-11-14T10:00:00Z', reviewStep: 1, reviewDue: '2026-11-18', durationMinutes: 80 }),
    lec({ id: 'r3', studyStatus: 'done', studiedAt: '2026-11-14T10:00:00Z', reviewStep: 1, reviewDue: '2026-11-25' })];
  const items = [item({ id: 'pv', lectureId: 'r3', kind: 'review', day: '2026-11-16' })];
  const d = pl.planWeek(base({ lectures, items, ladder: L5, courses: [course({ id: 'c1', studyWeekday: null, reviewWeekday: null })] }));
  assert.deepEqual(d.suggestions.map((x) => [x.key, x.day, x.kind, x.minutes, x.reason]), [['v:r1', '2026-11-15', 'review', 15, 'due'], ['v:r2', '2026-11-18', 'review', 20, 'due']]);
  const none = pl.planWeek(base({ lectures, courses: [course({ id: 'c1', studyWeekday: null, reviewWeekday: null })] }));
  assert.equal(none.suggestions.filter((x) => x.reason === 'due').length, 0); // no ladder given → no lecture reviews
});

// ------------------------------------------------------------------ L-2D: in-person lectures and attendance
test('W-6 absenceSummary: unexcused absences over the lectures held (cancelled, recorded and future ones left out); near one before the limit; over at it', () => {
  const now = new Date('2026-11-15T10:00:00Z');
  const held = (i, att) => lec({ id: `h${i}`, delivery: 'in_person', startsAt: `2026-11-${String(i + 1).padStart(2, '0')}T06:00:00Z`, attendance: att });
  const list = [...Array.from({ length: 10 }, (_, i) => held(i, i === 0 ? 'absent' : i === 1 ? 'excused' : i === 2 ? 'late' : 'attended')),
    lec({ id: 'x', delivery: 'in_person', startsAt: '2026-11-12T06:00:00Z', attendance: 'absent', cancelledAt: '2026-11-11T00:00:00Z' }),
    lec({ id: 'r', delivery: 'recorded', startsAt: '2026-11-12T06:00:00Z', attendance: 'absent' }),
    lec({ id: 'f', delivery: 'in_person', startsAt: '2026-11-20T06:00:00Z', attendance: 'absent' })];
  assert.deepEqual(m.absenceSummary(list, { id: 'c1', absenceLimit: null }, now), { held: 10, absent: 1, excused: 1, ratio: 0.1, limit: null, allowed: null, remaining: null, state: 'none' });
  assert.equal(m.absenceSummary(list, { id: 'c1', absenceLimit: 25 }, now).state, 'ok'); // 2 of 10 would still be under 25%
  const near = m.absenceSummary(list, { id: 'c1', absenceLimit: 20 }, now); // 2 of 10 = 20% → one more reaches it
  assert.deepEqual([near.state, near.allowed, near.remaining], ['near', 2, 1]);
  assert.equal(m.absenceSummary(list, { id: 'c1', absenceLimit: 10 }, now).state, 'over');
  assert.equal(m.isSeen({ attendance: 'late' }), true);
  assert.equal(m.isSeen({ attendance: 'excused' }), false);
});
test('L-2D lecturesFor: a slot with its own dates only produces lectures inside them; validateEntry checks the dates and the building', () => {
  const sem = { startsOn: '2026-10-12', endsOn: '2027-02-05' };
  const e = { id: 'e1', courseId: 'c1', weekday: 1, startTime: '08:00', endTime: '09:30', timeZone: HEB, room: 'B1', building: 'Eng', validFrom: '2026-11-01', validTo: '2026-11-30' };
  const out = s.lecturesFor(e, sem, []);
  assert.deepEqual(out.map((x) => x.startsAt.slice(0, 10)), ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
  assert.ok(out.every((x) => x.building === 'Eng'));
  assert.equal(s.lecturesFor({ ...e, validFrom: null, validTo: null }, sem, []).length, 17);
  const d = { courseId: 'c1', weekday: '1', startTime: '08:00', endTime: '09:30', kind: 'lecture', room: '', section: '', notes: '' };
  assert.deepEqual(s.validateEntry({ ...d, validFrom: '2026-12-01', validTo: '2026-11-01', building: 'x'.repeat(41) }), { validTo: 'dateOrder', building: 'tooLong' });
  assert.deepEqual(s.validateEntry({ ...d, validFrom: '2026-13-01' }), { validFrom: 'date' });
  assert.deepEqual(s.validateEntry({ ...d, validFrom: '', validTo: '' }), {});
});

test('14I smart plan: what is sent (open days with free minutes, the draft items with their earliest day, exams of 4 weeks, open tasks soonest first) and each returned item turned back into a plan item', () => {
  const draft = { days: [{ day: '2026-11-30', capacity: 120, fixed: 0, planned: 0, suggested: 0 }, { day: '2026-12-01', capacity: 120, fixed: 30, planned: 20, suggested: 60 }, { day: '2026-12-02', capacity: 60, fixed: 90, planned: 0, suggested: 0 }],
    suggestions: [{ key: 'l:L1', day: '2026-12-01', courseId: 'c1', lectureId: 'L1', kind: 'study', minutes: 60, reason: 'thisWeek' }],
    unplaced: [{ key: 'r:c1', courseId: 'c1', lectureId: null, kind: 'review', minutes: 30, reason: 'review', why: 'noRoom' }], stale: [] };
  const lectures = [{ id: 'L1', courseId: 'c1', startsAt: '2026-12-01T08:00:00Z', publishedOn: null }];
  const exams = [{ id: 'E1', courseId: 'c1', title: '', startsAt: '2026-12-10T08:00:00Z', readiness: 20, topics: 'Ch 1-3' }, { id: 'E2', courseId: 'c1', title: 'Final', startsAt: '2027-02-10T08:00:00Z', readiness: null, topics: '' }];
  const tasks = [
    { id: 'T2', courseId: null, title: 'B', dueAt: null, status: 'todo', archivedAt: null, priority: 'low' },
    { id: 'T1', courseId: 'c1', title: 'A', dueAt: '2026-12-03T10:00:00Z', status: 'in_progress', archivedAt: null, priority: 'high' },
    { id: 'T3', courseId: 'c1', title: 'done', dueAt: null, status: 'done', archivedAt: null, priority: 'low' },
    { id: 'T4', courseId: 'c1', title: 'late', dueAt: '2026-11-20T10:00:00Z', status: 'todo', archivedAt: null, priority: 'low' }];
  const label = (c) => `label ${c.key}`;
  const b = ap.planBody({ draft, today: '2026-12-01', to: '2026-12-06', timeZone: HEB, note: '  hi ', courses: [course({})], lectures, exams, tasks, label });
  assert.deepEqual(b.days, [{ day: '2026-12-01', free: 70 }, { day: '2026-12-02', free: 0 }]);
  assert.deepEqual(b.candidates.map((c) => [c.key, c.earliest, c.course]), [['l:L1', '2026-12-01', 'Circuits'], ['r:c1', null, 'Circuits']]);
  assert.deepEqual(b.exams.map((e) => [e.id, e.date, e.title, e.readiness]), [['E1', '2026-12-10', 'Circuits', 20]]);
  assert.deepEqual(b.tasks.map((x) => x.id), ['T1', 'T2']);
  assert.equal(b.note, 'hi');
  const p = { draft, exams, tasks, label };
  assert.deepEqual(ap.itemOf({ ref: 'l:L1', day: '2026-12-02', minutes: 45, title: 'x', why: '' }, p), { day: '2026-12-02', plannedMinutes: 45, lectureId: 'L1', taskId: null, examId: null, courseId: 'c1', title: '', kind: 'study' });
  assert.equal(ap.itemOf({ ref: 'r:c1', day: '2026-12-02', minutes: 30, title: '', why: '' }, p).title, 'label r:c1');
  assert.deepEqual(ap.itemOf({ ref: 'exam:E1', day: '2026-12-02', minutes: 9999, title: 'حل أسئلة', why: '' }, p), { day: '2026-12-02', plannedMinutes: 720, lectureId: null, taskId: null, examId: 'E1', courseId: 'c1', title: 'حل أسئلة', kind: 'study' });
  assert.equal(ap.itemOf({ ref: 'task:T1', day: '2026-12-02', minutes: 20, title: '', why: '' }, p).taskId, 'T1');
  assert.equal(ap.itemOf({ ref: 'task:gone', day: '2026-12-02', minutes: 20, title: '', why: '' }, p), null);
});

const passed = results.filter(([, ok]) => ok).length;
console.log(`\n${passed}/${results.length} weekly unit tests passed`);
process.exit(passed === results.length ? 0 : 1);
