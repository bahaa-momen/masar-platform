import type { Lecture } from '../courses/api';
import { addDaysKey, dayKey } from '../../../src/lib/tz';

/**
 * Section L-2C pure rules — lecture reviews (W-2 a), unit-tested by tests/product/unit-weekly.mjs.
 *   * the ladder: her intervals in days (1, 3, 7, 14, 30 by default; 1–8 steps of 1–365 days);
 *   * a lecture enters the ladder when it is marked studied: its first review is the study day + the
 *     first interval (nothing stored until her first review);
 *   * after a review: "good" → one step up, "hard" → same step, "again" → one step down (never below
 *     the first); the next review = today + the interval of the new step; past the last step the
 *     lecture's reviews are complete.
 */

export const DEFAULT_LADDER = [1, 3, 7, 14, 30];
export const LADDER_MAX_STEPS = 8;
export type ReviewRating = 'again' | 'hard' | 'good';
export const RATINGS: ReviewRating[] = ['again', 'hard', 'good'];

export type ReviewState = { kind: 'notStudied' } | { kind: 'complete' } | { kind: 'scheduled'; step: number; due: string };

export function reviewState(l: Pick<Lecture, 'studyStatus' | 'cancelledAt'> & { studiedAt?: string | null; reviewStep?: number; reviewDue?: string | null }, ladder: number[], timeZone: string): ReviewState {
  if (l.cancelledAt || l.studyStatus !== 'done' || !l.studiedAt) return { kind: 'notStudied' };
  const step = l.reviewStep ?? 0;
  if (step >= ladder.length) return { kind: 'complete' };
  const due = l.reviewDue ?? addDaysKey(dayKey(new Date(l.studiedAt), timeZone), ladder[0] ?? 1);
  return { kind: 'scheduled', step, due };
}

/** Where a rating moves the lecture: its new step and next review (null = complete). */
export function afterReview(step: number, rating: ReviewRating, ladder: number[], today: string): { step: number; due: string | null } {
  const next = rating === 'good' ? step + 1 : rating === 'hard' ? step : Math.max(0, step - 1);
  if (next >= ladder.length) return { step: Math.min(next, LADDER_MAX_STEPS), due: null };
  return { step: next, due: addDaysKey(today, ladder[next] as number) };
}

/** Lectures whose review is due on or before `day` (overdue first, then by date). */
export function dueReviews(lectures: Lecture[], ladder: number[], day: string, timeZone: string): Array<{ lecture: Lecture; due: string; step: number }> {
  const out: Array<{ lecture: Lecture; due: string; step: number }> = [];
  for (const l of lectures) {
    const s = reviewState(l, ladder, timeZone);
    if (s.kind === 'scheduled' && s.due <= day) out.push({ lecture: l, due: s.due, step: s.step });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

/** Review time of one lecture: a quarter of its length, 10–45 minutes, rounded to 5. */
export const reviewMinutes = (durationMinutes: number): number => Math.max(10, Math.min(45, Math.round(durationMinutes / 4 / 5) * 5));

/** "1, 3, 7" with Latin, Arabic comma (U+060C) or spaces, Arabic-Indic or Persian digits too → [1, 3, 7], or an error key. */
export function parseLadder(raw: string): { ladder: number[] } | { error: 'ladder' } {
  const western = raw.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
  const parts = western.split(/[\s,;\u060C\u061B]+/).filter(Boolean);
  if (!parts.length || parts.length > LADDER_MAX_STEPS || parts.some((p) => !/^\d{1,3}$/.test(p))) return { error: 'ladder' };
  const ladder = parts.map(Number);
  if (ladder.some((n) => n < 1 || n > 365)) return { error: 'ladder' };
  return { ladder };
}
