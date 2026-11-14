import type { CardReview, Deck, Flashcard, Rating } from '../courses/api';
import { addDaysKey, daysBetweenKeys } from '../../../src/lib/tz';
import { fold } from '../../library/shared';

/**
 * Phase 7A — the review rules (plan docs/phase7-plan.md; Q-48 … Q-54, all (a)). No React, no
 * network: unit-tested in tests/product/unit-review.mjs. The database checks the same bounds.
 *
 * Q-48 (a): a simplified SM-2 with the three answers of the brief (§18):
 *   again — the card comes back today; its ease drops by 0.20;
 *   hard — a new card: tomorrow; otherwise the interval grows a little (×1.2, at least +1 day); ease −0.15;
 *   easy — a new card: in 3 days; otherwise the interval × ease (at least +1 day); ease +0.10.
 * Ease stays between 1.3 and 3.0 (starts at 2.5); an interval is at most 365 days. Every step is
 * explainable in one sentence ("why is this card due?").
 */

export const EASE_START = 2.5;
export const EASE_MIN = 1.3;
export const EASE_MAX = 3.0;
export const MAX_INTERVAL = 365;
/** A card whose interval reached this many days is "learned". */
export const MATURE_DAYS = 21;
/** Q-53 (a) */
export const NEW_PER_DAY = 20;
export const NEW_PER_DAY_MAX = 200;
export const CARD_TEXT_MAX = 2000;
export const TOPIC_MAX = 80;
export const DECK_NAME_MAX = 120;
export const DECK_DESC_MAX = 1000;
/** Q-54 (a): lines in one paste. */
export const BULK_MAX = 500;

const round2 = (x: number) => Math.round(x * 100) / 100;
const clampEase = (x: number) => round2(Math.min(EASE_MAX, Math.max(EASE_MIN, x)));

export interface Schedule { interval: number; ease: number }

/** The schedule an answer gives this card (what the database stores). */
export function nextFor(card: Pick<Flashcard, 'reps' | 'intervalDays' | 'ease'>, rating: Rating): Schedule {
  const prev = card.intervalDays;
  const fresh = card.reps === 0;
  if (rating === 'again') return { interval: 0, ease: clampEase(card.ease - 0.2) };
  if (rating === 'hard') {
    return { interval: fresh ? 1 : Math.min(MAX_INTERVAL, Math.max(prev + 1, Math.round(prev * 1.2))), ease: clampEase(card.ease - 0.15) };
  }
  return { interval: fresh ? 3 : Math.min(MAX_INTERVAL, Math.max(prev + 1, Math.round(Math.max(prev, 1) * card.ease))), ease: clampEase(card.ease + 0.1) };
}

/** For each answer: how many days until the card comes back, and the day (shown under the buttons). */
export function previewAnswers(card: Pick<Flashcard, 'reps' | 'intervalDays' | 'ease'>, today: string): Record<Rating, Schedule & { due: string }> {
  const one = (r: Rating) => { const s = nextFor(card, r); return { ...s, due: addDaysKey(today, s.interval) }; };
  return { again: one('again'), hard: one('hard'), easy: one('easy') };
}

export type CardState = 'new' | 'learning' | 'learned';
export function cardState(c: Pick<Flashcard, 'dueOn' | 'intervalDays'>): CardState {
  if (c.dueOn === null) return 'new';
  return c.intervalDays >= MATURE_DAYS ? 'learned' : 'learning';
}

export const isDue = (c: Pick<Flashcard, 'dueOn'>, today: string): boolean => c.dueOn !== null && c.dueOn <= today;

/** "Why is this card due?" — the facts behind its date, for one plain sentence. */
export type Why =
  | { kind: 'new' }
  | { kind: 'again'; last: string }
  | { kind: 'scheduled'; last: string; rating: Rating; interval: number; due: string; late: number };
export function whyDue(c: Flashcard, today: string, lastDay: (iso: string) => string): Why {
  if (c.dueOn === null || !c.lastReviewedAt || !c.lastRating) return { kind: 'new' };
  const last = lastDay(c.lastReviewedAt);
  if (c.lastRating === 'again' || c.intervalDays === 0) return { kind: 'again', last };
  return { kind: 'scheduled', last, rating: c.lastRating, interval: c.intervalDays, due: c.dueOn, late: Math.max(0, daysBetweenKeys(c.dueOn, today)) };
}

// ------------------------------------------------------------------ what to review today

export interface Scope { deckId?: string; courseId?: string }

/** Cards of decks that are not archived, in the scope. */
export function activeCards(decks: Deck[], cards: Flashcard[], scope: Scope = {}): Flashcard[] {
  const ok = new Map(decks.filter((d) => !d.archivedAt && (!scope.courseId || d.courseId === scope.courseId) && (!scope.deckId || d.id === scope.deckId)).map((d) => [d.id, d]));
  return cards.filter((c) => ok.has(c.deckId));
}

/** New cards already started today (all decks: the daily limit is the student's, Q-53). */
export const newStartedOn = (reviews: CardReview[], day: string): number => reviews.filter((r) => r.wasNew && r.reviewedOn === day).length;

export interface Queue { due: Flashcard[]; fresh: Flashcard[]; newLeft: number; newWaiting: number }

/**
 * Today's review: every due card (oldest due first), then new cards up to what is left of the
 * daily limit (in the order they were added). The limit counts only new cards; due cards have no limit.
 */
export function todayQueue(decks: Deck[], cards: Flashcard[], reviews: CardReview[], newPerDay: number, today: string, scope: Scope = {}): Queue {
  const list = activeCards(decks, cards, scope);
  const due = list.filter((c) => isDue(c, today))
    .sort((a, b) => (a.dueOn! < b.dueOn! ? -1 : a.dueOn! > b.dueOn! ? 1 : a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const news = list.filter((c) => c.dueOn === null).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const newLeft = Math.max(0, newPerDay - newStartedOn(reviews, today));
  return { due, fresh: news.slice(0, newLeft), newLeft, newWaiting: news.length };
}

/** The order of one session: ids, due first; an "again" answer puts the card back at the end. */
export function sessionOrder(q: Queue): string[] {
  return [...q.due, ...q.fresh].map((c) => c.id);
}
export function afterAnswer(order: string[], id: string, rating: Rating): string[] {
  const rest = order.filter((x) => x !== id);
  return rating === 'again' ? [...rest, id] : rest;
}

// ------------------------------------------------------------------ numbers (no points, no badges: D-20)

export interface DeckStats { total: number; fresh: number; learning: number; learned: number; due: number; reviews7: number; reviews30: number; days30: number }
export function deckStats(cards: Flashcard[], reviews: CardReview[], today: string): DeckStats {
  const ids = new Set(cards.map((c) => c.id));
  const mine = reviews.filter((r) => ids.has(r.cardId));
  const since7 = addDaysKey(today, -6);
  const since30 = addDaysKey(today, -29);
  const last30 = mine.filter((r) => r.reviewedOn >= since30 && r.reviewedOn <= today);
  return {
    total: cards.length,
    fresh: cards.filter((c) => cardState(c) === 'new').length,
    learning: cards.filter((c) => cardState(c) === 'learning').length,
    learned: cards.filter((c) => cardState(c) === 'learned').length,
    due: cards.filter((c) => isDue(c, today)).length,
    reviews7: mine.filter((r) => r.reviewedOn >= since7 && r.reviewedOn <= today).length,
    reviews30: last30.length,
    days30: new Set(last30.map((r) => r.reviewedOn)).size,
  };
}

/** Answers by kind for a set of reviews: "again" share is the fact the weak-topic rule (7B) reads. */
export function ratingCounts(reviews: CardReview[]): Record<Rating, number> {
  return { again: reviews.filter((r) => r.rating === 'again').length, hard: reviews.filter((r) => r.rating === 'hard').length, easy: reviews.filter((r) => r.rating === 'easy').length };
}

// ------------------------------------------------------------------ forms (same rules as the database)

export interface CardDraft { front: string; back: string; topic: string; lectureId: string | null }
export type CardField = 'front' | 'back' | 'topic';
/** Error keys under product.student.review.v, by field. */
export function cardErrors(d: CardDraft): Partial<Record<CardField, string>> {
  const e: Partial<Record<CardField, string>> = {};
  if (!d.front.trim()) e.front = 'required'; else if (d.front.length > CARD_TEXT_MAX) e.front = 'tooLong';
  if (!d.back.trim()) e.back = 'required'; else if (d.back.length > CARD_TEXT_MAX) e.back = 'tooLong';
  if (d.topic.trim().length > TOPIC_MAX) e.topic = 'tooLong';
  return e;
}
export function deckNameError(name: string, others: Deck[], selfId?: string): string | undefined {
  const v = name.trim();
  if (!v) return 'required';
  if (v.length > DECK_NAME_MAX) return 'tooLong';
  if (others.some((d) => d.id !== selfId && d.name === v)) return 'duplicate';
  return undefined;
}

export interface BulkLine { front: string; back: string; topic: string }
export interface BulkResult { cards: BulkLine[]; errors: Array<{ line: number; reason: 'separator' | 'empty' | 'tooLong' | 'topic' }>; tooMany: boolean }
/**
 * Q-54 (a): one card per line — "question | answer" or "question | answer | topic". The first "|"
 * separates the question; a second one the topic. Empty lines are skipped; a bad line is reported
 * by its number and nothing is saved until every line is right.
 */
export function parseBulk(text: string, defaultTopic = ''): BulkResult {
  const out: BulkResult = { cards: [], errors: [], tooMany: false };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const at = line.indexOf('|');
    if (at < 0) { out.errors.push({ line: i + 1, reason: 'separator' }); return; }
    const front = line.slice(0, at).trim();
    const rest = line.slice(at + 1);
    const at2 = rest.indexOf('|');
    const back = (at2 < 0 ? rest : rest.slice(0, at2)).trim();
    const topic = (at2 < 0 ? defaultTopic : rest.slice(at2 + 1)).trim();
    if (!front || !back) { out.errors.push({ line: i + 1, reason: 'empty' }); return; }
    if (front.length > CARD_TEXT_MAX || back.length > CARD_TEXT_MAX) { out.errors.push({ line: i + 1, reason: 'tooLong' }); return; }
    if (topic.length > TOPIC_MAX) { out.errors.push({ line: i + 1, reason: 'topic' }); return; }
    out.cards.push({ front, back, topic });
  });
  out.tooMany = out.cards.length > BULK_MAX;
  return out;
}

/** Search in the question, the answer and the topic (Arabic letter forms folded). */
export function searchCards(cards: Flashcard[], q: string): Flashcard[] {
  const k = fold(q.trim());
  if (!k) return cards;
  return cards.filter((c) => fold(`${c.front}\n${c.back}\n${c.topic}`).includes(k));
}

/** Topics already used by the student (suggestions in the card form). */
export function topicsOf(cards: Flashcard[]): string[] {
  return [...new Set(cards.map((c) => c.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}
