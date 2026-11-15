import type { Course, Exam, Lecture, PlanItem } from '../courses/api';
import { addDaysKey, dayKey, weekdayOfKey } from '../../../src/lib/tz';
import { isAvailable, isSeen, lectureDay } from './model';
import { reviewMinutes, reviewState } from './reviews';

/**
 * Section L-2B pure rules — the weekly planner (unit-tested by tests/product/unit-weekly.mjs).
 * It never writes: it returns a DRAFT of plan items (W-4 a) that the student accepts in full, item
 * by item, or after moving an item to another day. The rules, in order:
 *   1. a day's room = the minutes she set for that weekday − what is already fixed on it (lectures she
 *      attends or joins live, exams) − what her plan already holds that day (planned or done);
 *   1b. (L-2C) lecture reviews due this week (on their day; overdue ones from today) — short, and they
 *      matter most, so they come before the new work;
 *   2. this week's lectures of each course go on the course's study day (or the first day after it with
 *      room; never before the lecture is available; never on a day that has passed); a lecture not yet
 *      seen (watched / attended) is "watch and study" (its length + the study time), otherwise "study";
 *   3. lectures the course usually has but that are not entered yet get a reserved block on the study day;
 *   4. one review block per course on its review day, for the lectures of the week;
 *   5. late lectures of earlier weeks fill what is left, oldest first — those of a course with an exam in
 *      the next 14 days before the others — at most `backlogMinutes` a day;
 *   6. what does not fit is listed with its reason, never squeezed in.
 * Nothing already in the plan is suggested again: a lecture with a planned/done item this week (today
 * or later) is skipped, and so are reserved / review blocks the week already has. Undone items that her
 * earlier accepted drafts put on a day that has passed are offered to be marked "carried" (their lectures
 * come back into the draft) — that is "redistribute the rest of the week".
 */

export type SuggestKind = 'watch' | 'study' | 'review';
export type SuggestReason = 'thisWeek' | 'expected' | 'review' | 'backlog' | 'due';
export interface Suggestion { key: string; day: string; courseId: string; lectureId: string | null; kind: SuggestKind; minutes: number; reason: SuggestReason }
export interface Unplaced { key: string; courseId: string; lectureId: string | null; kind: SuggestKind; minutes: number; reason: SuggestReason; why: 'noRoom' | 'weekOver' }
export interface DayRoom { day: string; capacity: number; fixed: number; planned: number; suggested: number }
export interface Rhythm { dayMinutes: number[]; backlogMinutes: number }
export const DEFAULT_RHYTHM: Rhythm = { dayMinutes: [120, 120, 120, 120, 120, 120, 120], backlogMinutes: 60 };

type ItemLike = Pick<PlanItem, 'id' | 'day' | 'courseId' | 'lectureId' | 'plannedMinutes' | 'status'> & { kind?: string; origin?: string };

export interface PlanInput {
  from: string; to: string; today: string; now: Date; timeZone: string;
  courses: Course[]; semesterId: string;
  lectures: Lecture[]; items: ItemLike[]; exams: Pick<Exam, 'id' | 'courseId' | 'startsAt' | 'durationMinutes'>[];
  rhythm: Rhythm;
  /** Section L-2C: her lecture review ladder — due reviews of the week come first (after what is fixed). */
  ladder?: number[];
}
export interface PlanDraft { days: DayRoom[]; suggestions: Suggestion[]; unplaced: Unplaced[]; stale: string[] }

/** Study time of a lecture: its length × the course factor (minutes, rounded to 5, at least 15). */
export const studyMinutes = (durationMinutes: number, factor: number): number => Math.max(15, Math.round((durationMinutes * factor) / 100 / 5) * 5);
const clampItem = (m: number) => Math.max(5, Math.min(720, m));

/** The day of week `from`…`to` that falls on `weekday` (0 Sun … 6 Sat). */
export function dayOfWeek(from: string, weekday: number): string {
  for (let i = 0; i < 7; i++) { const d = addDaysKey(from, i); if (weekdayOfKey(d) === weekday) return d; }
  return from;
}

export function planWeek(p: PlanInput): PlanDraft {
  const days: string[] = Array.from({ length: 7 }, (_, i) => addDaysKey(p.from, i));
  const open = days.filter((d) => d >= p.today);
  const courses = p.courses.filter((c) => c.semesterId === p.semesterId && !c.archivedAt && c.status !== 'withdrawn');
  const courseIds = new Set(courses.map((c) => c.id));
  const inWeek = (d: string) => d >= p.from && d <= p.to;

  // items of this week that still count (planned on today or later, or done); stale = suggested, undone, on a past day
  const weekItems = p.items.filter((i) => inWeek(i.day) && i.status !== 'carried');
  const stale = weekItems.filter((i) => i.status === 'planned' && i.day < p.today && i.origin === 'suggested').map((i) => i.id);
  const live = weekItems.filter((i) => i.status === 'done' || i.day >= p.today);
  const plannedLectures = new Set(live.filter((i) => i.lectureId && i.kind !== 'review').map((i) => i.lectureId as string));
  const plannedReviews = new Set(live.filter((i) => i.lectureId && i.kind === 'review').map((i) => i.lectureId as string));

  // 1. room per day
  const room = new Map<string, DayRoom>();
  for (const d of days) {
    const capacity = p.rhythm.dayMinutes[weekdayOfKey(d)] ?? 0;
    const fixed = p.lectures.filter((l) => !l.cancelledAt && l.delivery !== 'recorded' && courseIds.has(l.courseId) && dayKey(new Date(l.startsAt), p.timeZone) === d)
      .reduce((s, l) => s + l.durationMinutes, 0)
      + p.exams.filter((e) => dayKey(new Date(e.startsAt), p.timeZone) === d).reduce((s, e) => s + (e.durationMinutes ?? 120), 0);
    const planned = live.filter((i) => i.day === d).reduce((s, i) => s + i.plannedMinutes, 0);
    room.set(d, { day: d, capacity, fixed, planned, suggested: 0 });
  }
  const free = (d: string) => { const r = room.get(d) as DayRoom; return r.capacity - r.fixed - r.planned - r.suggested; };
  const backlogUsed = new Map<string, number>();

  const suggestions: Suggestion[] = [];
  const unplaced: Unplaced[] = [];
  /** Puts an item on `want` or the first later open day with room, then the open days before it (never before `earliest`). */
  const place = (s: Omit<Suggestion, 'day'>, want: string, earliest: string, backlog = false) => {
    const start = want < p.today ? p.today : want;
    const order = [...open.filter((d) => d >= start), ...open.filter((d) => d < start)].filter((d) => d >= earliest);
    if (!order.length) { unplaced.push({ ...s, why: 'weekOver' }); return; }
    for (const d of order) {
      if (free(d) < s.minutes) continue;
      if (backlog && (backlogUsed.get(d) ?? 0) + s.minutes > p.rhythm.backlogMinutes) continue;
      (room.get(d) as DayRoom).suggested += s.minutes;
      if (backlog) backlogUsed.set(d, (backlogUsed.get(d) ?? 0) + s.minutes);
      suggestions.push({ ...s, day: d });
      return;
    }
    unplaced.push({ ...s, why: 'noRoom' });
  };

  const need = (l: Lecture, c: Course) => {
    const watch = !isSeen(l) && l.delivery !== 'in_person';
    return { kind: (watch ? 'watch' : 'study') as SuggestKind, minutes: clampItem((watch ? l.durationMinutes : 0) + studyMinutes(l.durationMinutes, c.studyFactor ?? 150)) };
  };

  // L-2C: lecture reviews due this week (overdue ones today), before the new work
  if (p.ladder?.length) {
    const due: Array<{ l: Lecture; due: string }> = [];
    for (const l of p.lectures) {
      if (!courseIds.has(l.courseId) || plannedReviews.has(l.id)) continue;
      const st = reviewState(l, p.ladder, p.timeZone);
      if (st.kind === 'scheduled' && st.due <= p.to) due.push({ l, due: st.due });
    }
    for (const { l, due: d } of due.sort((a, b) => a.due.localeCompare(b.due))) {
      place({ key: `v:${l.id}`, courseId: l.courseId, lectureId: l.id, kind: 'review', minutes: reviewMinutes(l.durationMinutes), reason: 'due' }, d, p.from);
    }
  }

  // 2–4. this week, per course
  for (const c of courses) {
    const studyDay = c.studyWeekday == null ? null : dayOfWeek(p.from, c.studyWeekday);
    const mine = p.lectures.filter((l) => l.courseId === c.id && !l.cancelledAt && inWeek(lectureDay(l, p.timeZone)));
    for (const l of mine.sort((a, b) => lectureDay(a, p.timeZone).localeCompare(lectureDay(b, p.timeZone)))) {
      if (l.studyStatus === 'done' || plannedLectures.has(l.id)) continue;
      const avail = l.publishedOn || dayKey(new Date(l.startsAt), p.timeZone);
      const want = studyDay && studyDay >= avail ? studyDay : avail;
      place({ key: `l:${l.id}`, courseId: c.id, lectureId: l.id, ...need(l, c), reason: 'thisWeek' }, want, avail);
    }
    const expected = Math.max(0, (c.weeklyLectures ?? 0) - mine.length);
    const reserved = live.filter((i) => i.courseId === c.id && !i.lectureId && i.kind === 'study').length;
    const typical = mine[0]?.durationMinutes ?? 60;
    for (let k = reserved; k < expected; k++) {
      place({ key: `x:${c.id}:${k}`, courseId: c.id, lectureId: null, kind: 'study', minutes: clampItem(typical + studyMinutes(typical, c.studyFactor ?? 150)), reason: 'expected' }, studyDay ?? p.today, p.from);
    }
    const total = mine.length + expected;
    if (c.reviewWeekday != null && total > 0 && !live.some((i) => i.courseId === c.id && !i.lectureId && i.kind === 'review')) {
      place({ key: `r:${c.id}`, courseId: c.id, lectureId: null, kind: 'review', minutes: Math.max(20, Math.min(90, 15 * total)), reason: 'review' }, dayOfWeek(p.from, c.reviewWeekday), p.from);
    }
  }

  // 5. late lectures of earlier weeks
  const soon = new Set(p.exams.filter((e) => { const d = dayKey(new Date(e.startsAt), p.timeZone); return d >= p.today && d <= addDaysKey(p.today, 14); }).map((e) => e.courseId));
  const late = p.lectures.filter((l) => courseIds.has(l.courseId) && l.studyStatus !== 'done' && !plannedLectures.has(l.id)
    && lectureDay(l, p.timeZone) < p.from && isAvailable(l, p.now, p.timeZone))
    .sort((a, b) => Number(soon.has(b.courseId)) - Number(soon.has(a.courseId)) || lectureDay(a, p.timeZone).localeCompare(lectureDay(b, p.timeZone)));
  for (const l of late) {
    const c = courses.find((k) => k.id === l.courseId) as Course;
    place({ key: `b:${l.id}`, courseId: c.id, lectureId: l.id, ...need(l, c), reason: 'backlog' }, p.today, p.from, true);
  }

  return { days: days.map((d) => room.get(d) as DayRoom), suggestions, unplaced, stale };
}

/**
 * "Spread them for me": two courses a study day on the days she studies (minutes > 0), in the order
 * of her week, and each course's review three study days later. Returns weekday numbers.
 */
export function autoRhythm(courseIds: string[], dayMinutes: number[], weekStart: number): Map<string, { study: number; review: number }> {
  const order = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7).filter((d) => (dayMinutes[d] ?? 0) > 0);
  const out = new Map<string, { study: number; review: number }>();
  if (!order.length) return out;
  const shift = Math.min(3, Math.max(1, order.length - 1));
  courseIds.forEach((id, i) => {
    const s = Math.floor(i / 2) % order.length;
    out.set(id, { study: order[s], review: order[(s + shift) % order.length] });
  });
  return out;
}

export function validateRhythm(d: { dayMinutes: string[]; backlog: string }): Partial<Record<string, string>> {
  const e: Partial<Record<string, string>> = {};
  d.dayMinutes.forEach((v, i) => { if (!/^\d{1,3}$/.test(v.trim()) || Number(v) > 960) e[`day${i}`] = 'dayMinutes'; });
  if (!/^\d{1,3}$/.test(d.backlog.trim()) || Number(d.backlog) > 480) e.backlog = 'backlog';
  return e;
}
