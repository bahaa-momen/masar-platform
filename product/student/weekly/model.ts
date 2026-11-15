import type { Course, Lecture, Semester } from '../courses/api';
import { addDaysKey, dayKey, daysBetweenKeys, startOfWeekKey } from '../../../src/lib/tz';
import { normalizeLink } from '../schedule/model';

/**
 * Section L-2A pure rules (no React, no network) — unit-tested by tests/product/unit-weekly.mjs.
 *   * the academic week of a lecture (W-5 a): computed from the semester start and the student's
 *     first day of the week, never stored, so changing either setting recomputes everything;
 *   * the week inbox: several recorded lectures pasted at once, numbered after the course's last
 *     lecture, with duplicates (same video, or same course + number) found before anything is saved;
 *   * the stages: "seen" (watched, or attended in person), "studied" — counted apart (W-3 a), over the
 *     lectures that are already available (published / started), cancelled ones left out.
 */

export const INBOX_MAX_LINES = 30;

/** The day a lecture belongs to: its publish day if it has one, else the day it starts (student's zone). */
export const lectureDay = (l: Pick<Lecture, 'startsAt'> & { publishedOn?: string | null }, timeZone: string): string =>
  l.publishedOn || dayKey(new Date(l.startsAt), timeZone);

/**
 * Week number (1-based) of `day` in a semester that starts on `startsOn`, counting whole weeks that
 * begin on `weekStart` (6 Sat, 0 Sun, 1 Mon). The first, partial week is week 1. Before the start: null.
 */
export function weekNumber(day: string, startsOn: string, weekStart: number): number | null {
  if (day < startsOn) return null;
  const first = startOfWeekKey(startsOn, weekStart);
  return Math.floor(daysBetweenKeys(first, startOfWeekKey(day, weekStart)) / 7) + 1;
}

/** The days of academic week `n` (clipped to nothing: just the 7 days from that week's start). */
export function weekRange(n: number, startsOn: string, weekStart: number): { from: string; to: string } {
  const from = addDaysKey(startOfWeekKey(startsOn, weekStart), (n - 1) * 7);
  return { from, to: addDaysKey(from, 6) };
}

/** The academic week of a lecture, through its course's semester (null: unknown course/semester, or before the start). */
export function lectureWeek(l: Lecture, courses: Course[], semesters: Semester[], weekStart: number, timeZone: string): number | null {
  const c = courses.find((k) => k.id === l.courseId);
  const s = c && semesters.find((k) => k.id === c.semesterId);
  return s ? weekNumber(lectureDay(l, timeZone), s.startsOn, weekStart) : null;
}

// ------------------------------------------------------------------ stages

/** Available to watch/attend/study: not cancelled, and its publish day (or start) has come. */
export function isAvailable(l: Lecture, now: Date, timeZone: string): boolean {
  if (l.cancelledAt) return false;
  if (l.publishedOn) return l.publishedOn <= dayKey(now, timeZone);
  return new Date(l.startsAt).getTime() <= now.getTime();
}
/** "Seen": watched (recorded / online) or attended in person (late counts too, L-2D) — the first stage. */
export const isSeen = (l: Pick<Lecture, 'attendance'> & { watchedAt?: string | null }): boolean => Boolean(l.watchedAt) || l.attendance === 'attended' || l.attendance === 'late';

// ------------------------------------------------------------------ L-2D: absences and the limit (W-6 a)

export interface AbsenceSummary { held: number; absent: number; excused: number; ratio: number; limit: number | null; allowed: number | null; remaining: number | null; state: 'ok' | 'near' | 'over' | 'none' }
/**
 * Over the lectures of the course that have taken place (started, not cancelled, not "recorded"):
 * unexcused absences ÷ lectures held. "Excused" absences are shown apart and do not count (⏳ the
 * university's rule may differ). With a limit (percent): how many absences it allows over the lectures
 * held so far, how many are left, and "near" when one more absence would reach it.
 */
export function absenceSummary(lectures: Lecture[], course: Pick<Course, 'id'> & { absenceLimit?: number | null }, now: Date): AbsenceSummary {
  const held = lectures.filter((l) => l.courseId === course.id && !l.cancelledAt && l.delivery !== 'recorded' && new Date(l.startsAt).getTime() <= now.getTime());
  const absent = held.filter((l) => l.attendance === 'absent').length;
  const excused = held.filter((l) => l.attendance === 'excused').length;
  const ratio = held.length ? absent / held.length : 0;
  const limit = course.absenceLimit ?? null;
  if (!limit || !held.length) return { held: held.length, absent, excused, ratio, limit, allowed: null, remaining: null, state: 'none' };
  const allowed = Math.floor((held.length * limit) / 100);
  const remaining = allowed - absent;
  const state = ratio * 100 >= limit ? 'over' : (absent + 1) * 100 >= limit * held.length ? 'near' : 'ok';
  return { held: held.length, absent, excused, ratio, limit, allowed, remaining, state };
}

export interface StageCounts { available: number; seen: number; studied: number }
export function stageCounts(lectures: Lecture[], now: Date, timeZone: string): StageCounts {
  const av = lectures.filter((l) => isAvailable(l, now, timeZone));
  return { available: av.length, seen: av.filter(isSeen).length, studied: av.filter((l) => l.studyStatus === 'done').length };
}

export interface WeekRow { courseId: string; added: number; counts: StageCounts }
/**
 * "My study week": for each course of the semester, the lectures of the current academic week
 * (by their day) and how many of the available ones are seen and studied. Courses with no lecture
 * this week are left out.
 */
export function weekSummary(lectures: Lecture[], courses: Course[], semester: Pick<Semester, 'id' | 'startsOn'>, weekStart: number, now: Date, timeZone: string):
  { week: number | null; from: string; to: string; rows: WeekRow[] } {
  const today = dayKey(now, timeZone);
  const week = weekNumber(today, semester.startsOn, weekStart);
  const { from, to } = week ? weekRange(week, semester.startsOn, weekStart) : { from: startOfWeekKey(today, weekStart), to: addDaysKey(startOfWeekKey(today, weekStart), 6) };
  const ids = new Set(courses.filter((c) => c.semesterId === semester.id && !c.archivedAt).map((c) => c.id));
  const inWeek = lectures.filter((l) => ids.has(l.courseId) && !l.cancelledAt && lectureDay(l, timeZone) >= from && lectureDay(l, timeZone) <= to);
  const rows: WeekRow[] = [];
  for (const c of courses) {
    if (!ids.has(c.id)) continue;
    const mine = inWeek.filter((l) => l.courseId === c.id);
    if (mine.length) rows.push({ courseId: c.id, added: mine.length, counts: stageCounts(mine, now, timeZone) });
  }
  return { week, from, to, rows };
}

// ------------------------------------------------------------------ the week inbox

/**
 * A key that is the same for two links of the same video: YouTube (watch?v=, youtu.be/, shorts/, live/,
 * embed/) → the video id; Google Drive (file/d/…, open?id=…) → the file id; anything else → host
 * (without www., lower case) + path (without a trailing slash) + query without tracking parameters.
 */
export function videoKey(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return url.trim().toLowerCase(); }
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  const path = u.pathname.replace(/\/+$/, '');
  if (host === 'youtu.be') return `yt:${path.split('/')[1] ?? ''}`;
  if (host.endsWith('youtube.com')) {
    const v = u.searchParams.get('v');
    if (v) return `yt:${v}`;
    const m = path.match(/^\/(?:shorts|live|embed)\/([^/]+)/);
    if (m) return `yt:${m[1]}`;
  }
  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const m = path.match(/\/d\/([^/]+)/);
    if (m) return `gd:${m[1]}`;
    const id = u.searchParams.get('id');
    if (id) return `gd:${id}`;
  }
  const q = [...u.searchParams.entries()].filter(([k]) => !/^(utm_|si$|feature$|fbclid$)/i.test(k)).sort(([a], [b]) => a.localeCompare(b));
  return `${host}${path}${q.length ? `?${q.map(([k, v]) => `${k}=${v}`).join('&')}` : ''}`;
}

export type InboxStatus = 'new' | 'duplicate' | 'repeated' | 'badLink' | 'noLink';
export interface InboxRow { line: number; raw: string; title: string; url: string; number: number | null; status: InboxStatus; duplicateOf?: string }

const LINKISH = /(https?:\/\/\S+|www\.\S+|\b[\w-]+(?:\.[\w-]+)+\/\S*)/i;
/** One pasted line → its link and the text around it (the lecture title). */
export function parseLine(raw: string): { title: string; url: string } | { title: string; error: 'badLink' | 'noLink' } {
  const m = raw.match(LINKISH);
  const title = (m ? raw.replace(m[0], ' ') : raw).replace(/[|–—:-]+\s*$|^\s*[|–—:-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!m) return { title, error: 'noLink' };
  const r = normalizeLink(m[0].replace(/[),.;]+$/, ''));
  return 'url' in r ? { title, url: r.url } : { title, error: 'badLink' };
}

/** The number the next lecture of a course gets: one more than the highest number it already has (by `numbers`). */
export function nextNumber(lectures: Lecture[], courseId: string, numbers: Map<string, number | null>): number {
  let max = 0;
  for (const l of lectures) if (l.courseId === courseId) max = Math.max(max, numbers.get(l.id) ?? l.number ?? 0);
  return Math.min(max + 1, 999);
}

/**
 * The inbox preview: each non-empty line with its link, its number (counting on from `start`, only
 * for lines that will be added) and what will happen to it. A link already saved on a lecture of
 * the student (any course), or a number this course already has, is a duplicate; the same link twice
 * in the paste is "repeated". Only "new" rows are added.
 */
export function planInbox(text: string, courseId: string, lectures: Lecture[], numbers: Map<string, number | null>, start: number): { rows: InboxRow[]; tooMany: boolean } {
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const tooMany = lines.length > INBOX_MAX_LINES;
  const byKey = new Map<string, string>();
  for (const l of lectures) if (l.recordingUrl) byKey.set(videoKey(l.recordingUrl), l.id);
  const usedNumbers = new Map<number, string>();
  for (const l of lectures) if (l.courseId === courseId) { const n = numbers.get(l.id) ?? l.number; if (n) usedNumbers.set(n, l.id); }
  const seen = new Set<string>();
  const rows: InboxRow[] = [];
  let n = start;
  lines.slice(0, INBOX_MAX_LINES).forEach((raw, i) => {
    const p = parseLine(raw);
    if ('error' in p) { rows.push({ line: i + 1, raw, title: p.title, url: '', number: null, status: p.error }); return; }
    const key = videoKey(p.url);
    if (seen.has(key)) { rows.push({ line: i + 1, raw, title: p.title, url: p.url, number: null, status: 'repeated' }); return; }
    seen.add(key);
    const dup = byKey.get(key);
    if (dup) { rows.push({ line: i + 1, raw, title: p.title, url: p.url, number: null, status: 'duplicate', duplicateOf: dup }); return; }
    while (usedNumbers.has(n) && n < 999) n += 1;
    rows.push({ line: i + 1, raw, title: p.title, url: p.url, number: n, status: 'new' });
    n += 1;
  });
  return { rows, tooMany };
}

/** The validation of the inbox form (the lines themselves are checked by planInbox). */
export function validateInbox(d: { courseId: string; publishedOn: string; duration: string; start: string }): Partial<Record<'courseId' | 'publishedOn' | 'duration' | 'start', string>> {
  const e: Partial<Record<'courseId' | 'publishedOn' | 'duration' | 'start', string>> = {};
  if (!d.courseId) e.courseId = 'required';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.publishedOn) || d.publishedOn < '2000-01-01' || d.publishedOn > '2099-12-31') e.publishedOn = 'date';
  if (d.duration.trim() && (!/^\d{1,3}$/.test(d.duration.trim()) || Number(d.duration) < 5 || Number(d.duration) > 600)) e.duration = 'duration';
  if (!/^\d{1,3}$/.test(d.start.trim()) || Number(d.start) < 1) e.start = 'number';
  return e;
}
