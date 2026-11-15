// Phase 7B — unit tests of the practice rules (product/student/review/practice.ts) and the new
// warning (product/student/insights/model.ts, Q-55): the question form for each kind (Q-50),
// the result of a choice, "my mistakes", choosing a quiz (scope, weak topics first), the score,
// weak topics from answers and card reviews (Q-51: 40% of the last 10, at least 3), the review
// plan before an exam (Q-52), the revision activity of the progress page, and the review_weak rule.
//   node tests/product/unit-practice.mjs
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
const p = await import('../../product/student/review/practice.ts');
const ins = await import('../../product/student/insights/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

const today = '2026-11-18';
const q = (id, o = {}) => ({ id, courseId: 'C', lectureId: null, kind: 'mcq', prompt: `Q ${id}`, options: ['a', 'b', 'c'], correct: 1, answer: '', explanation: '', topic: '', createdAt: '2026-11-01T00:00:00Z', ...o });
let seq = 0;
const ans = (questionId, result, at = '2026-11-17T10:00:00Z', o = {}) => ({ id: `a${seq++}`, attemptId: 't', questionId, result, chosen: null, response: '', answeredOn: at.slice(0, 10), answeredAt: at, ...o });
const deck = (id, courseId = 'C', o = {}) => ({ id, name: id, description: '', courseId, archivedAt: null, createdAt: '2026-11-01T00:00:00Z', ...o });
const card = (id, deckId, topic, o = {}) => ({ id, deckId, lectureId: null, front: id, back: id, topic, reps: 1, lapses: 0, intervalDays: 1, ease: 2.5, dueOn: '2026-11-30', lastReviewedAt: 'x', lastRating: 'easy', reviewCount: 1, createdAt: '2026-11-01T00:00:00Z', ...o });
const rev = (cardId, rating, at) => ({ id: `r${seq++}`, cardId, rating, wasNew: false, intervalBefore: 1, intervalAfter: 1, dueAfter: at.slice(0, 10), reviewedOn: at.slice(0, 10), reviewedAt: at });
const hour = (n) => new Date(Date.UTC(2026, 10, 17, n)).toISOString();

test('Q-50: the question form — multiple choice needs 2–6 different options and the right one', () => {
  const d = { ...p.EMPTY_QUESTION, prompt: 'What?' };
  assert.deepEqual(p.questionErrors(d), { options: 'options', correct: 'correct' });
  assert.deepEqual(p.questionErrors({ ...d, options: ['x', 'x'], correct: 0 }), { options: 'optionsSame' });
  assert.deepEqual(p.questionErrors({ ...d, options: ['x', 'y'], correct: 1 }), {});
  assert.deepEqual(p.questionErrors({ ...d, options: ['1', '2', '3', '4', '5', '6', '7'], correct: 0 }), { options: 'options' });
  assert.deepEqual(p.questionErrors({ ...d, options: ['x', 'y'], correct: 2 }), { correct: 'correct' });
  assert.deepEqual(p.questionErrors({ ...d, prompt: ' ', options: ['x', 'y'], correct: 0 }), { prompt: 'required' });
});

test('Q-50: true/false needs the right answer; a short answer needs a model answer; only what the kind uses is saved', () => {
  assert.deepEqual(p.questionErrors({ ...p.EMPTY_QUESTION, kind: 'true_false', prompt: 'q' }), { correct: 'correct' });
  assert.deepEqual(p.questionErrors({ ...p.EMPTY_QUESTION, kind: 'true_false', prompt: 'q', correct: 0 }), {});
  assert.deepEqual(p.questionErrors({ ...p.EMPTY_QUESTION, kind: 'short', prompt: 'q' }), { answer: 'required' });
  const i = p.inputOf({ ...p.EMPTY_QUESTION, kind: 'short', prompt: 'q', answer: 'a', options: ['x', 'y'], correct: 1, topic: ' Ohm ', lectureId: 'L' });
  assert.deepEqual([i.options, i.correct, i.answer, i.topic, i.lectureId], [[], null, 'a', 'Ohm', null], 'no lecture without a course');
  assert.deepEqual(p.inputOf({ ...p.EMPTY_QUESTION, kind: 'true_false', prompt: 'q', answer: 'x', correct: 1 }).answer, '');
});

test('result of a choice (as the database decides it)', () => {
  assert.equal(p.gradeChoice(q('1'), 1), 'correct');
  assert.equal(p.gradeChoice(q('1'), 0), 'wrong');
  assert.equal(p.gradeChoice(q('2', { kind: 'true_false', correct: 0 }), 0), 'correct');
});

test('my mistakes: questions whose LAST answer was wrong or partial', () => {
  const qs = [q('a'), q('b'), q('c'), q('d')];
  const as = [ans('a', 'wrong', hour(8)), ans('a', 'correct', hour(9)), ans('b', 'correct', hour(8)), ans('b', 'partial', hour(9)), ans('c', 'wrong', hour(8))];
  assert.deepEqual(p.mistakes(qs, as).map((x) => x.id), ['b', 'c'], 'a was corrected; d was never answered');
});

test('a quiz: scope by course / lecture / topic (Arabic forms), mistakes only, size, weak topics first', () => {
  const qs = [q('1', { topic: 'قانون أوم' }), q('2', { topic: 'كيرشوف' }), q('3', { courseId: 'D' }), q('4', { lectureId: 'L', topic: 'قانون اوم' }), q('5')];
  const order = [0.9, 0.1, 0.5, 0.3, 0.7];
  const r = () => order.shift() ?? 0;
  assert.deepEqual(p.pickQuiz(qs, [], { courseId: 'C', count: 10 }, r).map((x) => x.id), ['2', '5', '4', '1'], 'random order, course C only');
  assert.deepEqual(p.pickQuiz(qs, [], { lectureId: 'L', count: 10 }).map((x) => x.id), ['4']);
  assert.deepEqual(p.pickQuiz(qs, [], { topic: 'قانون اوم', count: 10 }).map((x) => x.id).sort(), ['1', '4'], 'hamza folded');
  assert.equal(p.pickQuiz(qs, [], { count: 2 }).length, 2);
  assert.deepEqual(p.pickQuiz(qs, [ans('3', 'wrong'), ans('5', 'correct')], { mistakesOnly: true, count: 10 }).map((x) => x.id), ['3']);
  const first = new Set([p.topicKey('C', 'كيرشوف')]);
  assert.equal(p.pickQuiz(qs, [], { courseId: 'C', count: 10, firstTopics: first }, () => 0.5)[0].id, '2', 'the weak topic comes first');
});

test('score: a partly right answer counts half', () => {
  assert.deepEqual(p.scoreOf([ans('a', 'correct'), ans('b', 'partial'), ans('c', 'wrong'), ans('d', 'correct')]), { total: 4, correct: 2, partial: 1, wrong: 1, points: 2.5 });
});

test('Q-51: weak topic = 40% errors or more in the last 10 attempts, at least 3; answers and cards together', () => {
  const questions = [q('k1', { topic: 'كيرشوف' }), q('k2', { topic: 'كيرشوف' }), q('o1', { topic: 'Ohm' }), q('n1')];
  const answers = [
    ans('k1', 'wrong', hour(1)), ans('k2', 'partial', hour(2)), // 1.5 errors
    ans('o1', 'wrong', hour(3)), ans('o1', 'correct', hour(4)), ans('o1', 'correct', hour(5)), ans('o1', 'correct', hour(6)), // 1 of 4 = 25%
    ans('n1', 'wrong', hour(7)), ans('n1', 'wrong', hour(8)), ans('n1', 'wrong', hour(9)), // no topic: never a topic
  ];
  const decks = [deck('d1')];
  const cards = [card('c1', 'd1', 'كيرشوف')];
  const cardReviews = [rev('c1', 'easy', hour(10))];
  const stats = p.topicStats({ questions, answers, decks, cards, cardReviews });
  const k = stats.find((s) => s.topic === 'كيرشوف');
  assert.deepEqual([k.n, k.errors, Math.round(k.rate * 100)], [3, 1.5, 50], 'two answers + one card review, 1.5 errors of 3');
  assert.deepEqual(p.weakTopics({ questions, answers, decks, cards, cardReviews }).map((w) => w.topic), ['كيرشوف']);
  assert.equal(p.weakTopics({ questions, answers: answers.slice(0, 2), decks, cards, cardReviews: [] }).length, 0, 'two attempts are not enough');
  assert.equal(p.weakTopics({ questions, answers, decks, cards, cardReviews }, 'D').length, 0, 'by course');
});

test('Q-51: only the last 10 attempts count (an old weakness fades)', () => {
  const questions = [q('x', { topic: 'T' })];
  const old = Array.from({ length: 8 }, (_, i) => ans('x', 'wrong', new Date(Date.UTC(2026, 10, 1, i)).toISOString()));
  const recent = Array.from({ length: 10 }, (_, i) => ans('x', i < 3 ? 'wrong' : 'correct', new Date(Date.UTC(2026, 10, 10, i)).toISOString()));
  assert.equal(p.weakTopics({ questions, answers: [...old, ...recent] }).length, 0, '3 errors in the last 10 = 30%');
  assert.equal(p.weakTopics({ questions, answers: [...old, ...recent.slice(0, 6)] }).length, 1, '3 of the last 10 recent + older wrong ones = 70%');
});

test('Q-52: review plan before an exam — one item per weak topic, from today to the day before; none weak → one review a day (3 at most)', () => {
  const x = { id: 'X', courseId: 'C' };
  const plan = p.reviewPlan([{ topic: 'كيرشوف' }, { topic: 'Ohm' }, { topic: 'Thevenin' }], x, today, '2026-11-20');
  assert.deepEqual(plan.map((i) => `${i.day}:${i.title}`), ['2026-11-18:كيرشوف', '2026-11-19:Ohm', '2026-11-18:Thevenin'], 'two days before the exam, round-robin');
  assert.ok(plan.every((i) => i.courseId === 'C' && i.plannedMinutes === 30 && i.lectureId === null && i.examId === null));
  assert.deepEqual(p.reviewPlan([], x, today, '2026-11-30').map((i) => i.day), ['2026-11-18', '2026-11-19', '2026-11-20']);
  assert.equal(p.reviewPlan([], x, today, today).length, 1, 'an exam today: one item today');
});

test('before an exam: weak topics, due cards (active decks of the course), questions and mistakes of its course', () => {
  const data = {
    questions: [q('a', { topic: 'T' }), q('b', { courseId: 'D' })],
    answers: [ans('a', 'wrong', hour(1)), ans('a', 'wrong', hour(2)), ans('a', 'partial', hour(3))],
    decks: [deck('d1'), deck('d2', 'C', { archivedAt: 'x' }), deck('d3', 'D')],
    cards: [card('c1', 'd1', '', { dueOn: '2026-11-17' }), card('c2', 'd2', '', { dueOn: '2026-11-17' }), card('c3', 'd3', '', { dueOn: '2026-11-17' }), card('c4', 'd1', '', { dueOn: '2026-11-25' })],
    cardReviews: [],
  };
  const r = p.examReview(data, { courseId: 'C' }, today);
  assert.deepEqual([r.weak.length, r.due, r.questions, r.mistakes], [1, 1, 1, 1]);
});

test('progress: revision activity in a period (reviews, answers and their share right, days, quizzes, weak topics — 1.5 errors of 4 is not weak)', () => {
  const data = {
    questions: [q('a', { topic: 'T' })],
    answers: [ans('a', 'wrong', '2026-11-16T10:00:00Z'), ans('a', 'partial', '2026-11-17T10:00:00Z'), ans('a', 'correct', '2026-11-17T11:00:00Z'), ans('a', 'correct', '2026-10-01T10:00:00Z')],
    attempts: [{ id: 't', scope: 'all', courseId: null, examId: null, questionCount: 3, startedAt: '2026-11-17T09:00:00Z', finishedAt: '2026-11-17T11:05:00Z' }],
    decks: [deck('d1')], cards: [card('c1', 'd1', '')], cardReviews: [rev('c1', 'easy', '2026-11-15T08:00:00Z'), rev('c1', 'again', '2026-10-02T08:00:00Z')],
  };
  const a = p.reviewActivity(data, '2026-11-12', today, (iso) => iso.slice(0, 10));
  assert.deepEqual({ ...a, correctShare: Math.round(a.correctShare * 100) }, { reviews: 1, answers: 3, correctShare: 50, days: 3, weak: 0, quizzes: 1 });
  assert.equal(p.reviewActivity({}, '2026-11-12', today, (iso) => iso.slice(0, 10)).correctShare, null, 'no answers: no share (not 0%)');
});

// ------------------------------------------------------------------ the warning (Q-55)
const Z = 'Asia/Hebron';
const now = new Date('2026-11-18T08:00:00Z');
const c = { now, today, zone: Z, weekStart: 6 };
const sem = { id: 's', name: 'Fall', startsOn: '2026-09-05', endsOn: '2027-01-20', isCurrent: true, notes: '' };
const course = { id: 'C', semesterId: 's', specializationId: null, name: 'C', code: '', section: '', instructors: [], description: '', credits: 3, color: 'brand', icon: 'book', status: 'in_progress', archivedAt: null, notes: '', updatedAt: '' };
const exam = (day) => ({ id: 'X', courseId: 'C', kind: 'midterm', title: 'X', startsAt: `${day}T10:00:00+02:00`, durationMinutes: 90 });
const base = (o = {}) => ({ semesters: [sem], courses: [course], lectures: [], tasks: [], exams: [], items: [], sessions: [], ...o });
const weakData = { questions: [q('a', { topic: 'كيرشوف' })], answers: [ans('a', 'wrong', hour(1)), ans('a', 'wrong', hour(2)), ans('a', 'correct', hour(3))] };
const S = (sensitivity = 'medium', disabled = []) => ({ sensitivity, disabled });

test('Q-55: an exam in 7 days with a weak topic in its course → review_weak, with a plan of the weak topic', () => {
  const list = ins.computeInsights(base({ exams: [exam('2026-11-24')], ...weakData }), c, S());
  const i = list.find((x) => x.key === 'review_weak');
  assert.ok(i, `no review_weak in ${list.map((x) => x.key)}`);
  assert.deepEqual([i.subject, i.params.weak, i.params.days, i.params.topics], ['X', 1, 6, 'كيرشوف']);
  assert.deepEqual(i.plan.map((x) => x.title), ['كيرشوف']);
});

test('Q-55: silent beyond the window (by sensitivity), without weak topics or enough due cards, or when turned off', () => {
  assert.ok(!ins.computeInsights(base({ exams: [exam('2026-11-28')], ...weakData }), c, S()).some((x) => x.key === 'review_weak'), '10 days: beyond 7');
  assert.ok(ins.computeInsights(base({ exams: [exam('2026-11-28')], ...weakData }), c, S('high')).some((x) => x.key === 'review_weak'), 'high sensitivity: 10 days');
  assert.ok(!ins.computeInsights(base({ exams: [exam('2026-11-22')] }), c, S()).some((x) => x.key === 'review_weak'), 'nothing weak, no cards');
  assert.ok(!ins.computeInsights(base({ exams: [exam('2026-11-22')], ...weakData }), c, S('medium', ['review_weak'])).some((x) => x.key === 'review_weak'), 'turned off');
  const cards = Array.from({ length: 20 }, (_, i) => card(`c${i}`, 'd1', '', { dueOn: '2026-11-17' }));
  assert.ok(ins.computeInsights(base({ exams: [exam('2026-11-22')], decks: [deck('d1')], cards }), c, S()).some((x) => x.key === 'review_weak'), '20 cards due');
});

test('Q-52: the exam page always offers a review plan (review_plan) while the exam is ahead', () => {
  const i = ins.reviewPlanInsight(base({ ...weakData }), c, exam('2026-12-20'));
  assert.equal(i.key, 'review_plan');
  assert.deepEqual(i.plan.map((x) => x.day), ['2026-11-18']);
  assert.equal(ins.reviewPlanInsight(base(), c, exam('2026-11-10')), null, 'past exam: none');
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} practice rules tests passed`);
process.exit(failed ? 1 : 0);
