// Phase 14D / 14E / 14F — unit tests of the mock exam's rules (marking, score, topics, time, mistakes to the
// question bank) and of the timetable / syllabus previews (course matching, already there, overlaps).
//   node tests/product/unit-exam.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const m = await import('../../product/student/assistant/examModel.ts');
const im = await import('../../product/student/assistant/importModel.ts');
const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 20).join(' | ')}`); } };

const Q = [
  { kind: 'mcq', prompt: 'a', options: ['x', 'y', 'z'], correct: 1, answer: '', explanation: '', topic: 'Ohm', points: 1, page: null },
  { kind: 'true_false', prompt: 'b', options: [], correct: 0, answer: '', explanation: '', topic: 'Ohm', points: 1, page: null },
  { kind: 'problem', prompt: 'c', options: [], correct: null, answer: 'I = 2 A', explanation: '', topic: 'KVL', points: 4, page: 3 },
  { kind: 'essay', prompt: 'd', options: [], correct: null, answer: '- p', explanation: '', topic: '', points: 5, page: null },
];

test('14D marking: choice and true/false by the rule; written answers wait for the assistant; unanswered = wrong', () => {
  assert.deepEqual(m.markObjective(Q[0], { chosen: 1, response: '' }), { score: 1, verdict: 'correct', feedback: '' });
  assert.equal(m.markObjective(Q[1], { chosen: 1, response: '' }).verdict, 'wrong');
  assert.equal(m.markObjective(Q[1], undefined).verdict, 'wrong');
  assert.equal(m.markObjective(Q[2], { chosen: null, response: 'x' }), null);
  const marks = m.allMarks(Q, { 0: { chosen: 1, response: '' }, 1: { chosen: 0, response: '' } }, { 2: { score: 2.5, verdict: 'partial', feedback: 'f' } });
  assert.deepEqual(Object.keys(marks), ['0', '1', '2']);
  assert.deepEqual(m.examScore(Q, marks), { score: 4.5, max: 11 });
});

test('14D report: results by topic (weakest first), strong ≥ 75 %, weak < 50 %; the objective results sent with the written answers', () => {
  const marks = { 0: { score: 1, verdict: 'correct' }, 1: { score: 1, verdict: 'correct' }, 2: { score: 1, verdict: 'partial' }, 3: { score: 5, verdict: 'correct' } };
  const r = m.byTopic(Q, marks);
  assert.deepEqual(r.map((x) => [x.topic, x.got, x.max]), [['KVL', 1, 4], ['Ohm', 2, 2], ['', 5, 5]]);
  assert.deepEqual(m.weaknesses(r).map((x) => x.topic), ['KVL']);
  assert.deepEqual(m.strengths(r).map((x) => x.topic), ['Ohm'], 'a question without a topic is neither');
  assert.deepEqual(m.objectiveTopics(Q, { 0: { verdict: 'correct' }, 1: { verdict: 'wrong' } }), [{ topic: 'Ohm', right: 1, total: 2 }]);
});

test('14D time: seconds left of a timed exam (never below 0), none without a limit; the clock reads m:ss', () => {
  const start = '2026-12-01T10:00:00Z';
  assert.equal(m.secondsLeft(start, 30, Date.parse('2026-12-01T10:10:00Z')), 1200);
  assert.equal(m.secondsLeft(start, 30, Date.parse('2026-12-01T11:00:00Z')), 0);
  assert.equal(m.secondsLeft(start, null, Date.now()), null);
  assert.equal(m.secondsLeft(null, 30, Date.now()), null);
  assert.equal(m.clock(65), '1:05');
});

test('14D mistakes to the question bank (7B shapes): choice and true/false as they are, the written kinds as "short" with the model answer; correct ones left out', () => {
  const out = m.mistakesToBank(Q, { 0: { verdict: 'correct' }, 1: { verdict: 'wrong' }, 2: { verdict: 'partial' } }, 'c1');
  assert.deepEqual(out.map((q) => [q.kind, q.prompt, q.correct, q.answer, q.courseId]), [['true_false', 'b', 0, '', 'c1'], ['short', 'c', null, 'I = 2 A', 'c1']]);
});

const C = [{ id: 'c1', name: 'دوائر كهربائية', code: 'EE 201', archivedAt: null }, { id: 'c2', name: 'Calculus II', code: '', archivedAt: null }, { id: 'c3', name: 'Old', code: 'X1', archivedAt: '2026-01-01' }];
test('14E timetable: her course matched by code, else by name (spelling-tolerant: hamza, ta marbuta, case, spaces); archived courses never; otherwise a new course', () => {
  assert.equal(im.matchCourse({ course: 'anything', code: 'ee201' }, C), 'c1');
  assert.equal(im.matchCourse({ course: 'دوائر  كهربائيه', code: '' }, C), 'c1');
  assert.equal(im.matchCourse({ course: 'calculus ii', code: '' }, C), 'c2');
  assert.equal(im.matchCourse({ course: 'Old', code: 'X1' }, C), null);
  const rows = im.planTimetable([
    { course: 'Calculus II', code: '', weekday: 1, start: '08:00', end: '09:30', room: '', instructor: '', kind: 'lecture' },
    { course: 'Physics', code: '', weekday: 2, start: '10:00', end: '11:00', room: '', instructor: 'Dr. A', kind: 'lab' },
    { course: 'Physics', code: '', weekday: 3, start: '10:00', end: '11:00', room: '', instructor: '', kind: 'lecture' },
  ], C, [{ courseId: 'c2', weekday: 1, startTime: '08:00:00', endTime: '09:30:00' }, { courseId: 'c1', weekday: 2, startTime: '10:30', endTime: '12:00' }]);
  assert.deepEqual(rows.map((r) => [r.courseId, r.exists, r.clash]), [['c2', true, false], [null, false, true], [null, false, false]]);
  assert.deepEqual(im.newCourses(rows), [{ name: 'Physics', code: '', instructor: 'Dr. A' }], 'one new course per name');
});

test('14F syllabus: exam kinds mapped to hers; the grading parts must add up to 100 (± 0.5); a final part recognised in either language', () => {
  assert.equal(im.examKindOf('practical'), 'other');
  assert.equal(im.examKindOf('final'), 'final');
  assert.ok(im.weightsOk([{ weight: 30 }, { weight: 20 }, { weight: 50 }]));
  assert.ok(!im.weightsOk([{ weight: 30 }, { weight: 20 }]));
  assert.ok(im.isFinalPart('Final exam') && im.isFinalPart('الامتحان النهائي') && !im.isFinalPart('Midterm'));
});

const failed = results.filter(([, ok]) => !ok).length;
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/unit-exam.json', JSON.stringify(results.map(([name, ok]) => ({ name, ok })), null, 2));
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
