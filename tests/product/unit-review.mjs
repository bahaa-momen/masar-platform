// Phase 7A — unit tests of the review rules (product/student/review/model.ts): the simplified
// SM-2 of Q-48 (a) for each answer, its bounds, the preview under the buttons, "why is this card
// due?", today's queue with the daily limit of new cards (Q-53 a), the session order ("again" goes
// to the end), the numbers of a deck, the card form, and the bulk paste (Q-54 a).
//   node tests/product/unit-review.mjs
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
const m = await import('../../product/student/review/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

const today = '2026-11-18';
const card = (id, o = {}) => ({ id, deckId: 'd1', lectureId: null, front: `Q ${id}`, back: `A ${id}`, topic: '', reps: 0, lapses: 0, intervalDays: 0, ease: 2.5,
  dueOn: null, lastReviewedAt: null, lastRating: null, reviewCount: 0, createdAt: `2026-11-01T10:00:0${id.length % 10}Z`, ...o });
const deck = (id, o = {}) => ({ id, name: id, description: '', courseId: null, archivedAt: null, createdAt: '2026-11-01T00:00:00Z', ...o });
const rev = (cardId, day, rating = 'easy', o = {}) => ({ id: `${cardId}-${day}-${rating}`, cardId, rating, wasNew: false, intervalBefore: 0, intervalAfter: 3, dueAfter: day, reviewedOn: day, reviewedAt: `${day}T10:00:00Z`, ...o });

test('Q-48: a new card — again today, hard tomorrow, easy in 3 days', () => {
  const c = card('n');
  assert.deepEqual(m.nextFor(c, 'again'), { interval: 0, ease: 2.3 });
  assert.deepEqual(m.nextFor(c, 'hard'), { interval: 1, ease: 2.35 });
  assert.deepEqual(m.nextFor(c, 'easy'), { interval: 3, ease: 2.6 });
});

test('Q-48: a card in progress — easy multiplies by the ease, hard grows a little (at least +1 day)', () => {
  const c = card('p', { reps: 2, intervalDays: 6, ease: 2.5, dueOn: today, lastReviewedAt: '2026-11-12T10:00:00Z', lastRating: 'easy', reviewCount: 2 });
  assert.deepEqual(m.nextFor(c, 'easy'), { interval: 15, ease: 2.6 });
  assert.deepEqual(m.nextFor(c, 'hard'), { interval: 7, ease: 2.35 });
  assert.equal(m.nextFor({ reps: 1, intervalDays: 1, ease: 2.5 }, 'hard').interval, 2, '1 day × 1.2 rounds to 1, so +1 day');
  assert.equal(m.nextFor(c, 'again').interval, 0);
});

test('Q-48: bounds — ease stays in 1.3…3.0, interval at most 365 days', () => {
  assert.equal(m.nextFor({ reps: 3, intervalDays: 10, ease: 1.3 }, 'again').ease, 1.3);
  assert.equal(m.nextFor({ reps: 3, intervalDays: 10, ease: 1.35 }, 'hard').ease, 1.3);
  assert.equal(m.nextFor({ reps: 3, intervalDays: 10, ease: 3.0 }, 'easy').ease, 3.0);
  assert.equal(m.nextFor({ reps: 9, intervalDays: 300, ease: 2.8 }, 'easy').interval, 365);
  assert.equal(m.nextFor({ reps: 9, intervalDays: 365, ease: 1.3 }, 'hard').interval, 365);
});

test('Q-48: a chain of "easy" answers spaces the reviews out (3, 8, 22, 62 days)', () => {
  let c = card('chain');
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    const s = m.nextFor(c, 'easy');
    seen.push(s.interval);
    c = { ...c, reps: c.reps + 1, intervalDays: s.interval, ease: s.ease };
  }
  assert.deepEqual(seen, [3, 8, 22, 62]);
});

test('preview: each button shows the day the card comes back', () => {
  const p = m.previewAnswers(card('n'), today);
  assert.equal(p.again.due, today);
  assert.equal(p.hard.due, '2026-11-19');
  assert.equal(p.easy.due, '2026-11-21');
  assert.equal(m.previewAnswers(card('x', { reps: 1, intervalDays: 30, ease: 2.5 }), '2026-12-20').easy.due, '2027-03-05', '30 days × 2.5 = 75 days, across the year');
});

test('states and due: new / learning / learned (21+ days)', () => {
  assert.equal(m.cardState(card('a')), 'new');
  assert.equal(m.cardState(card('b', { dueOn: today, intervalDays: 5 })), 'learning');
  assert.equal(m.cardState(card('c', { dueOn: today, intervalDays: 21 })), 'learned');
  assert.equal(m.isDue(card('a'), today), false, 'a new card is not "due", it is new');
  assert.equal(m.isDue(card('b', { dueOn: '2026-11-17' }), today), true);
  assert.equal(m.isDue(card('b', { dueOn: '2026-11-19' }), today), false);
});

test('why due: new, again, or the last answer with its interval and how late', () => {
  const day = (iso) => iso.slice(0, 10);
  assert.deepEqual(m.whyDue(card('a'), today, day), { kind: 'new' });
  assert.deepEqual(m.whyDue(card('b', { dueOn: today, lastReviewedAt: '2026-11-18T08:00:00Z', lastRating: 'again', reviewCount: 2 }), today, day), { kind: 'again', last: '2026-11-18' });
  assert.deepEqual(m.whyDue(card('c', { reps: 2, intervalDays: 4, dueOn: '2026-11-14', lastReviewedAt: '2026-11-10T08:00:00Z', lastRating: 'hard', reviewCount: 3 }), today, day),
    { kind: 'scheduled', last: '2026-11-10', rating: 'hard', interval: 4, due: '2026-11-14', late: 4 });
});

test('queue: due cards first (oldest due first), then new cards up to the daily limit', () => {
  const decks = [deck('d1'), deck('d2', { archivedAt: '2026-11-10T00:00:00Z' })];
  const cards = [
    card('due2', { dueOn: '2026-11-17', reviewCount: 1, lastReviewedAt: 'x', lastRating: 'easy' }),
    card('due1', { dueOn: '2026-11-10', reviewCount: 1, lastReviewedAt: 'x', lastRating: 'easy' }),
    card('later', { dueOn: '2026-11-30', reviewCount: 1, lastReviewedAt: 'x', lastRating: 'easy' }),
    card('n1'), card('n22'), card('n333'),
    card('arch', { deckId: 'd2', dueOn: '2026-11-01', reviewCount: 1, lastReviewedAt: 'x', lastRating: 'easy' }),
  ];
  const q = m.todayQueue(decks, cards, [rev('x', today, 'easy', { wasNew: true })], 3, today);
  assert.deepEqual(q.due.map((c) => c.id), ['due1', 'due2'], 'archived decks are left out; not-yet-due cards too');
  assert.deepEqual(q.fresh.map((c) => c.id), ['n1', 'n22'], 'one new card already started today: 2 left of 3');
  assert.equal(q.newWaiting, 3);
  assert.deepEqual(m.sessionOrder(q), ['due1', 'due2', 'n1', 'n22']);
  const none = m.todayQueue(decks, cards, [rev('x', today, 'easy', { wasNew: true }), rev('y', today, 'hard', { wasNew: true }), rev('z', today, 'again', { wasNew: true })], 3, today);
  assert.equal(none.fresh.length, 0, 'the limit reached: no more new cards today');
  assert.equal(m.todayQueue(decks, cards, [rev('x', '2026-11-17', 'easy', { wasNew: true })], 1, today).fresh.length, 1, 'yesterday does not count');
});

test('queue: by deck and by course', () => {
  const decks = [deck('d1', { courseId: 'C' }), deck('d2')];
  const cards = [card('a', { dueOn: today, reviewCount: 1, lastReviewedAt: 'x', lastRating: 'hard' }), card('b', { deckId: 'd2', dueOn: today, reviewCount: 1, lastReviewedAt: 'x', lastRating: 'hard' })];
  assert.deepEqual(m.todayQueue(decks, cards, [], 20, today, { deckId: 'd2' }).due.map((c) => c.id), ['b']);
  assert.deepEqual(m.todayQueue(decks, cards, [], 20, today, { courseId: 'C' }).due.map((c) => c.id), ['a']);
});

test('session: an "again" answer puts the card back at the end; other answers remove it', () => {
  assert.deepEqual(m.afterAnswer(['a', 'b', 'c'], 'a', 'again'), ['b', 'c', 'a']);
  assert.deepEqual(m.afterAnswer(['a', 'b', 'c'], 'a', 'hard'), ['b', 'c']);
  assert.deepEqual(m.afterAnswer(['a'], 'a', 'easy'), []);
});

test('deck numbers: states, due, reviews in 7 and 30 days, days studied', () => {
  const cards = [card('a'), card('b', { dueOn: '2026-11-17', intervalDays: 3 }), card('c', { dueOn: '2026-12-30', intervalDays: 40 })];
  const reviews = [rev('b', today), rev('b', '2026-11-12'), rev('c', '2026-11-12'), rev('c', '2026-10-25'), rev('other', today)];
  assert.deepEqual(m.deckStats(cards, reviews, today), { total: 3, fresh: 1, learning: 1, learned: 1, due: 1, reviews7: 3, reviews30: 4, days30: 3 });
  assert.deepEqual(m.ratingCounts(reviews), { again: 0, hard: 0, easy: 5 });
});

test('card form: question and answer required, 2000 characters, topic 80', () => {
  assert.deepEqual(m.cardErrors({ front: ' ', back: 'x', topic: '', lectureId: null }), { front: 'required' });
  assert.deepEqual(m.cardErrors({ front: 'x'.repeat(2001), back: '', topic: 't'.repeat(81), lectureId: null }), { front: 'tooLong', back: 'required', topic: 'tooLong' });
  assert.deepEqual(m.cardErrors({ front: 'q', back: 'a', topic: 'Ohm', lectureId: null }), {});
  assert.equal(m.deckNameError(' ', []), 'required');
  assert.equal(m.deckNameError('A', [deck('x', { name: 'A' })]), 'duplicate');
  assert.equal(m.deckNameError('A', [deck('x', { name: 'A' })], 'x'), undefined, 'renaming to its own name');
});

test('Q-54: bulk paste — "question | answer [| topic]", bad lines reported by number', () => {
  const r = m.parseBulk('ما قانون أوم؟ | الجهد = التيار × المقاومة\n\nKCL? | Σ in = Σ out | Kirchhoff\nno separator\n | answer only\nq|a|', 'Basics');
  assert.deepEqual(r.cards, [
    { front: 'ما قانون أوم؟', back: 'الجهد = التيار × المقاومة', topic: 'Basics' },
    { front: 'KCL?', back: 'Σ in = Σ out', topic: 'Kirchhoff' },
    { front: 'q', back: 'a', topic: '' },
  ]);
  assert.deepEqual(r.errors, [{ line: 4, reason: 'separator' }, { line: 5, reason: 'empty' }]);
  assert.equal(r.tooMany, false);
  assert.equal(m.parseBulk(Array.from({ length: 501 }, (_, i) => `q${i}|a`).join('\n')).tooMany, true, '500 lines at most');
  assert.deepEqual(m.parseBulk(`q|${'x'.repeat(2001)}`).errors, [{ line: 1, reason: 'tooLong' }]);
  assert.deepEqual(m.parseBulk(`q|a|${'t'.repeat(81)}`).errors, [{ line: 1, reason: 'topic' }]);
  assert.deepEqual(m.parseBulk('a | b | c | d').cards, [{ front: 'a', back: 'b', topic: 'c | d' }], 'only the first two "|" separate');
});

test('search: question, answer and topic, Arabic letter forms folded', () => {
  const cards = [card('a', { front: 'ما هو قانون أوم؟', topic: 'الدوائر' }), card('b', { back: 'Thevenin equivalent' }), card('c', { topic: 'Ohm' })];
  assert.deepEqual(m.searchCards(cards, 'اوم').map((c) => c.id), ['a']);
  assert.deepEqual(m.searchCards(cards, 'thevenin').map((c) => c.id), ['b']);
  assert.deepEqual(m.searchCards(cards, 'OHM').map((c) => c.id), ['c']);
  assert.equal(m.searchCards(cards, '  ').length, 3);
  assert.deepEqual(m.topicsOf(cards), ['Ohm', 'الدوائر']);
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} review rules tests passed`);
process.exit(failed ? 1 : 0);
