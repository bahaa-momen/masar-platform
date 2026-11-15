import type { Attendance, Course, Delivery, Lecture, LectureShift, NewLecture, Semester, SlotDelivery, SlotKind, StudyStatus, TimetableEntry } from '../courses/api';
import { addDaysKey, dayKey, daysBetweenKeys, instantFromWall, keyOf, parseKey, startOfWeekKey, weekdayOfKey, zonedParts } from '../../../src/lib/tz';
import { findConflicts } from '../../../src/lib/conflicts';
import { isIsoDate } from '../courses/model';

/**
 * Phase 3B-1 pure rules (no React, no network) — unit-tested by tests/product/unit-schedule.mjs.
 * Slots are wall-clock times in a time zone (D-24); lectures are instants. Every day calculation
 * uses calendar keys ('YYYY-MM-DD') so it never depends on the device time zone, and every
 * wall-clock → instant conversion goes through instantFromWall (DST from the browser's zone data).
 */

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isHm = (v: string): boolean => HM.test(v);
export const minutesOf = (hm: string): number => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
export const hmOf = (mins: number): string => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
export const slotMinutes = (e: Pick<TimetableEntry, 'startTime' | 'endTime'>): number => minutesOf(e.endTime) - minutesOf(e.startTime);

/** The instant at which the wall clock of `timeZone` shows `hm` on day `key`. */
export function wallInstant(key: string, hm: string, timeZone: string): Date {
  const { y, m, d } = parseKey(key);
  return instantFromWall(y, m, d, Number(hm.slice(0, 2)), Number(hm.slice(3, 5)), timeZone);
}
/** The local 'HH:MM' of an instant in `timeZone`. */
export function hmIn(iso: string, timeZone: string): string {
  const z = zonedParts(new Date(iso), timeZone);
  return hmOf(z.hour * 60 + z.minute);
}

// ------------------------------------------------------------------ L-1: meeting and recording links

/** Same limit as the database (supabase/migrations/20261118000100_academic_l1.sql). */
export const LINK_MAX = 500;
/**
 * L1-1 (b): any web link the student pastes. Without a scheme ("zoom.us/j/1", "youtu.be/x")
 * https:// is added; http(s) is kept; any other scheme (javascript:, data:, file:, mailto:…) is
 * refused, because a click on it could run code. No spaces, at most 500 characters once complete,
 * and a host with a dot ("localhost" alone is not a lecture link).
 * Returns the link to store ('' when empty) or an error key under product.student.schedule.v.
 */
export function normalizeLink(raw: string | undefined): { url: string } | { error: 'link' | 'linkTooLong' } {
  const v = (raw ?? '').trim();
  if (!v) return { url: '' };
  if (/\s/.test(v)) return { error: 'link' };
  let url: string;
  if (/^https?:\/\//i.test(v)) url = v;
  else if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return { error: 'link' };
  else url = `https://${v.replace(/^\/+/, '')}`;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || !/^[^.]+(\.[^.]+)+$/.test(u.hostname)) return { error: 'link' };
  } catch { return { error: 'link' }; }
  if (url.length > LINK_MAX) return { error: 'linkTooLong' };
  return { url };
}
export const linkError = (raw: string | undefined): string | undefined => { const r = normalizeLink(raw); return 'error' in r ? r.error : undefined; };
export const linkValue = (raw: string | undefined): string => { const r = normalizeLink(raw); return 'url' in r ? r.url : ''; };
/** The link shown for a delivery: online and blended have a meeting link, recorded a recording. */
export const usesMeeting = (d: Delivery | SlotDelivery): boolean => d === 'online' || d === 'blended';
/**
 * L1-3 (a): the join button is always shown; it stands out from 15 minutes before the lecture
 * until it ends (cancelled lectures never stand out).
 */
export const JOIN_EARLY_MINUTES = 15;
export const joinLive = (l: Pick<Lecture, 'startsAt' | 'durationMinutes' | 'cancelledAt'>, now: Date): boolean => {
  if (l.cancelledAt) return false;
  const start = new Date(l.startsAt).getTime();
  return now.getTime() >= start - JOIN_EARLY_MINUTES * 60000 && now.getTime() < start + l.durationMinutes * 60000;
};

// ------------------------------------------------------------------ slots: validation and conflicts (Q-10)

export type Errors<K extends string> = Partial<Record<K, string>>;
export interface EntryDraft { courseId: string; weekday: string; startTime: string; endTime: string; kind: SlotKind; room: string; section: string; notes: string; delivery?: SlotDelivery; meetingUrl?: string; building?: string; validFrom?: string; validTo?: string }

/** Error values are text keys under product.student.timetable.v. Same rules as the database. */
export function validateEntry(d: EntryDraft): Errors<'courseId' | 'weekday' | 'startTime' | 'endTime' | 'room' | 'section' | 'notes' | 'meetingUrl' | 'building' | 'validFrom' | 'validTo'> {
  const e: Errors<'courseId' | 'weekday' | 'startTime' | 'endTime' | 'room' | 'section' | 'notes' | 'meetingUrl' | 'building' | 'validFrom' | 'validTo'> = {};
  if (!d.courseId) e.courseId = 'required';
  if (!/^[0-6]$/.test(d.weekday)) e.weekday = 'required';
  if (!d.startTime) e.startTime = 'required'; else if (!isHm(d.startTime)) e.startTime = 'time';
  if (!d.endTime) e.endTime = 'required'; else if (!isHm(d.endTime)) e.endTime = 'time';
  if (!e.startTime && !e.endTime) {
    const len = minutesOf(d.endTime) - minutesOf(d.startTime);
    if (len <= 0) e.endTime = 'endAfterStart';
    else if (len < 10) e.endTime = 'tooShort';
    else if (len > 360) e.endTime = 'tooLong6h';
  }
  if (d.room.trim().length > 40) e.room = 'tooLong';
  if (d.section.trim().length > 20) e.section = 'tooLong';
  if (d.notes.length > 500) e.notes = 'tooLong';
  // L-1: a link is kept only for online / blended slots (an in-person slot saves none).
  if (d.delivery && usesMeeting(d.delivery)) { const le = linkError(d.meetingUrl); if (le) e.meetingUrl = le; }
  // L-2D: the building, and optional dates of a slot that runs for part of the semester
  if ((d.building ?? '').trim().length > 40) e.building = 'tooLong';
  const okDate = (v: string | undefined) => !v || (isIsoDate(v) && v >= '2000-01-01' && v <= '2099-12-31');
  if (!okDate(d.validFrom)) e.validFrom = 'date';
  if (!okDate(d.validTo)) e.validTo = 'date';
  else if (d.validFrom && d.validTo && okDate(d.validFrom) && d.validTo < d.validFrom) e.validTo = 'dateOrder';
  return e;
}

/** A course shows in the timetable while it is followed: not archived, not withdrawn. */
export const activeCourse = (c: Pick<Course, 'archivedAt' | 'status'>): boolean => !c.archivedAt && c.status !== 'withdrawn';

/** Slots of one semester whose course is active. */
export function semesterSlots(entries: TimetableEntry[], courses: Course[], semesterId: string): TimetableEntry[] {
  const ids = new Set(courses.filter((c) => c.semesterId === semesterId && activeCourse(c)).map((c) => c.id));
  return entries.filter((e) => ids.has(e.courseId));
}

/** Q-10 (a): slots of the same semester that overlap `draft` (touching end = start is not a conflict). */
export function conflictsWith(draft: Pick<TimetableEntry, 'courseId' | 'weekday' | 'startTime' | 'endTime'>, entries: TimetableEntry[], courses: Course[], selfId?: string): TimetableEntry[] {
  const course = courses.find((c) => c.id === draft.courseId);
  if (!course || !isHm(draft.startTime) || !isHm(draft.endTime) || minutesOf(draft.endTime) <= minutesOf(draft.startTime)) return [];
  const probe = { id: '__draft__', weekday: draft.weekday, start: draft.startTime, end: draft.endTime };
  const others = semesterSlots(entries, courses, course.semesterId).filter((e) => e.id !== selfId);
  const pairs = findConflicts([probe, ...others.map((e) => ({ id: e.id, weekday: e.weekday, start: e.startTime, end: e.endTime }))]);
  const hit = new Set(pairs.filter(([a, b]) => a.id === probe.id || b.id === probe.id).map(([a, b]) => (a.id === probe.id ? b.id : a.id)));
  return others.filter((e) => hit.has(e.id));
}

/** All overlapping pairs of a semester's timetable. */
export function timetableConflicts(slots: TimetableEntry[]): Array<[TimetableEntry, TimetableEntry]> {
  const byId = new Map(slots.map((s) => [s.id, s]));
  return findConflicts(slots.map((e) => ({ id: e.id, weekday: e.weekday, start: e.startTime, end: e.endTime })))
    .map(([a, b]) => [byId.get(a.id)!, byId.get(b.id)!]);
}

// ------------------------------------------------------------------ generating lectures from a slot (Q-7 a)

/** Each day of the semester (from `fromKey`, inclusive) that falls on the slot's weekday. */
export function occurrenceDays(weekday: number, semester: Pick<Semester, 'startsOn' | 'endsOn'>, fromKey?: string): string[] {
  const start = fromKey && fromKey > semester.startsOn ? fromKey : semester.startsOn;
  if (start > semester.endsOn) return [];
  const first = addDaysKey(start, (weekday - weekdayOfKey(start) + 7) % 7);
  const out: string[] = [];
  for (let k = first; k <= semester.endsOn; k = addDaysKey(k, 7)) out.push(k);
  return out;
}

/**
 * The lectures a slot would create: one per matching day of the semester, at the slot's wall-clock
 * time in its zone, skipping days where this slot already has a lecture (so generating again only
 * fills the gaps — e.g. after the semester was extended).
 */
export function lecturesFor(entry: Pick<TimetableEntry, 'id' | 'courseId' | 'weekday' | 'startTime' | 'endTime' | 'timeZone' | 'room'> & Partial<Pick<TimetableEntry, 'delivery' | 'meetingUrl' | 'building' | 'validFrom' | 'validTo'>>,
  semester: Pick<Semester, 'startsOn' | 'endsOn'>, existing: Lecture[], fromKey?: string): NewLecture[] {
  const taken = new Set(existing.filter((l) => l.entryId === entry.id).map((l) => dayKey(new Date(l.startsAt), entry.timeZone)));
  const minutes = slotMinutes(entry);
  // L-2D: a slot with its own dates only produces lectures inside them
  const range = { startsOn: entry.validFrom && entry.validFrom > semester.startsOn ? entry.validFrom : semester.startsOn, endsOn: entry.validTo && entry.validTo < semester.endsOn ? entry.validTo : semester.endsOn };
  return occurrenceDays(entry.weekday, range, fromKey).filter((k) => !taken.has(k)).map((k) => ({
    courseId: entry.courseId, entryId: entry.id, startsAt: wallInstant(k, entry.startTime, entry.timeZone).toISOString(), durationMinutes: minutes, room: entry.room,
    // L-1: generated lectures take the slot's delivery and meeting link
    ...(entry.delivery !== undefined ? { delivery: entry.delivery, meetingUrl: entry.meetingUrl ?? '' } : {}),
    ...(entry.building ? { building: entry.building } : {}),
  }));
}

// ------------------------------------------------------------------ changing or deleting a slot (Q-7 a)

/** Upcoming lectures of a slot: not started yet. Past lectures are never touched. */
export const upcomingOf = (entryId: string, lectures: Lecture[], now: Date): Lecture[] =>
  lectures.filter((l) => l.entryId === entryId && new Date(l.startsAt).getTime() > now.getTime());

/**
 * New place of each upcoming lecture after a slot change: the same week (weeks start on the
 * student's first day, D-26), the new weekday and time, the new duration and room. Lectures the
 * student moved on their own (`rescheduled`) stay where they are; a move onto an instant already
 * used by another lecture of the slot is skipped.
 */
export function shiftPlan(next: Pick<TimetableEntry, 'id' | 'weekday' | 'startTime' | 'endTime' | 'timeZone' | 'room'>, lectures: Lecture[], now: Date, weekStart: number): LectureShift[] {
  const mine = upcomingOf(next.id, lectures, now).filter((l) => !l.rescheduled);
  const used = new Set(lectures.filter((l) => l.entryId === next.id && !mine.includes(l)).map((l) => new Date(l.startsAt).getTime()));
  const minutes = slotMinutes(next);
  const out: LectureShift[] = [];
  for (const l of [...mine].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const day = dayKey(new Date(l.startsAt), next.timeZone);
    const week = startOfWeekKey(day, weekStart);
    const target = addDaysKey(week, (next.weekday - weekStart + 7) % 7);
    const at = wallInstant(target, next.startTime, next.timeZone);
    if (used.has(at.getTime())) continue;
    used.add(at.getTime());
    if (at.toISOString() === new Date(l.startsAt).toISOString() && l.durationMinutes === minutes && l.room === next.room) continue;
    out.push({ id: l.id, startsAt: at.toISOString(), durationMinutes: minutes, room: next.room });
  }
  return out;
}

/**
 * L-1: after a slot's delivery or link changed, its upcoming lectures that still carry the slot's
 * OLD delivery and link take the new ones. A lecture the student changed on its own (another link,
 * recorded, …) is a one-week exception and stays as it is. Past lectures never change.
 */
export function deliveryPlan(prev: Pick<TimetableEntry, 'id' | 'delivery' | 'meetingUrl'>, next: Pick<TimetableEntry, 'delivery' | 'meetingUrl'>, lectures: Lecture[], now: Date): LectureShift[] {
  if (prev.delivery === next.delivery && prev.meetingUrl === next.meetingUrl) return [];
  return upcomingOf(prev.id, lectures, now)
    .filter((l) => l.delivery === prev.delivery && l.meetingUrl === prev.meetingUrl)
    .map((l) => ({ id: l.id, delivery: next.delivery, meetingUrl: next.meetingUrl }));
}
/** One change per lecture: time / room changes and delivery changes merged by lecture id. */
export function mergeShifts(a: LectureShift[], b: LectureShift[]): LectureShift[] {
  const out = new Map<string, LectureShift>();
  for (const x of [...a, ...b]) out.set(x.id, { ...(out.get(x.id) ?? {}), ...x });
  return [...out.values()];
}

/** A lecture the student never touched: nothing recorded on it. */
export const untouched = (l: Lecture): boolean =>
  l.studyStatus === 'not_started' && l.attendance === 'unrecorded' && !l.notes.trim() && !l.topic.trim() && !l.title.trim() && !l.cancelledAt && !l.rescheduled && l.number === null;

/** Deleting a slot removes only its upcoming, untouched lectures; everything else stays. */
export const removableOnDelete = (entryId: string, lectures: Lecture[], now: Date): Lecture[] => upcomingOf(entryId, lectures, now).filter(untouched);

// ------------------------------------------------------------------ lectures: time, numbering, progress

export const endOf = (l: Pick<Lecture, 'startsAt' | 'durationMinutes'>): number => new Date(l.startsAt).getTime() + l.durationMinutes * 60000;
/** A lecture has "passed" once it has ended. */
export const hasPassed = (l: Pick<Lecture, 'startsAt' | 'durationMinutes'>, now: Date): boolean => endOf(l) <= now.getTime();
export const isUpcoming = (l: Pick<Lecture, 'startsAt'>, now: Date): boolean => new Date(l.startsAt).getTime() > now.getTime();

/** Backlog: passed, not cancelled, and not fully studied (texts: product.student.lectures.when.backlog). */
export const isBacklog = (l: Lecture, now: Date): boolean => !l.cancelledAt && hasPassed(l, now) && l.studyStatus !== 'done';

/**
 * Number shown for each lecture: the one the student typed, else its order by date among the
 * course's lectures that are not cancelled. Cancelled lectures get no automatic number.
 */
export function lectureNumbers(lectures: Lecture[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const byCourse = new Map<string, Lecture[]>();
  for (const l of lectures) byCourse.set(l.courseId, [...(byCourse.get(l.courseId) ?? []), l]);
  for (const list of byCourse.values()) {
    let n = 0;
    for (const l of [...list].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id))) {
      if (l.cancelledAt) { out.set(l.id, l.number); continue; }
      n += 1;
      out.set(l.id, l.number ?? n);
    }
  }
  return out;
}

export interface CourseProgress { passed: number; done: number; ahead: number; cancelled: number; ratio: number | null }
/**
 * Plan §3: lectures fully studied ÷ lectures whose time has passed (cancelled ones excluded).
 * Lectures studied ahead of time are reported apart (`ahead`), so the ratio never exceeds 100%.
 * `ratio` is null while no lecture has passed: no number that is not based on the student's data.
 */
export function courseProgress(lectures: Lecture[], courseId: string, now: Date): CourseProgress {
  const mine = lectures.filter((l) => l.courseId === courseId);
  const live = mine.filter((l) => !l.cancelledAt);
  const passed = live.filter((l) => hasPassed(l, now));
  const done = passed.filter((l) => l.studyStatus === 'done').length;
  const ahead = live.filter((l) => !hasPassed(l, now) && l.studyStatus === 'done').length;
  return { passed: passed.length, done, ahead, cancelled: mine.length - live.length, ratio: passed.length ? done / passed.length : null };
}

// ------------------------------------------------------------------ lecture list filters

export type LectureWhen = 'all' | 'upcoming' | 'past' | 'backlog' | 'cancelled';
export interface LectureFilter { courseId: string; when: LectureWhen; study: StudyStatus | 'all'; attendance: Attendance | 'all' }

export function filterLectures(lectures: Lecture[], f: LectureFilter, now: Date): Lecture[] {
  const list = lectures.filter((l) => (!f.courseId || l.courseId === f.courseId)
    && (f.study === 'all' || l.studyStatus === f.study)
    && (f.attendance === 'all' || l.attendance === f.attendance)
    && (f.when === 'all' ? true
      : f.when === 'cancelled' ? Boolean(l.cancelledAt)
        : f.when === 'upcoming' ? !l.cancelledAt && isUpcoming(l, now)
          : f.when === 'past' ? !l.cancelledAt && !isUpcoming(l, now)
            : isBacklog(l, now)));
  // Upcoming: soonest first. Everything else: most recent first.
  return list.sort((a, b) => (f.when === 'upcoming' ? a.startsAt.localeCompare(b.startsAt) : b.startsAt.localeCompare(a.startsAt)));
}

export interface LectureDraft { courseId: string; date: string; time: string; duration: string; title: string; number: string; topic: string; room: string; delivery?: Delivery; meetingUrl?: string; recordingUrl?: string; building?: string; makeupOf?: string }
export function validateLecture(d: LectureDraft): Errors<'courseId' | 'date' | 'time' | 'duration' | 'title' | 'number' | 'topic' | 'room' | 'meetingUrl' | 'recordingUrl' | 'building'> {
  const e: Errors<'courseId' | 'date' | 'time' | 'duration' | 'title' | 'number' | 'topic' | 'room' | 'meetingUrl' | 'recordingUrl' | 'building'> = {};
  if (!d.courseId) e.courseId = 'required';
  if (!d.date) e.date = 'required';
  else if (!isIsoDate(d.date) || d.date < '2000-01-01' || d.date > '2099-12-31') e.date = 'date';
  if (!d.time) e.time = 'required'; else if (!isHm(d.time)) e.time = 'time';
  const n = Number(d.duration);
  if (!/^\d{1,3}$/.test(d.duration.trim()) || n < 5 || n > 600) e.duration = 'duration';
  if (d.title.trim().length > 200) e.title = 'tooLong';
  if (d.number.trim() && (!/^\d{1,3}$/.test(d.number.trim()) || Number(d.number) < 1)) e.number = 'number';
  if (d.topic.length > 500) e.topic = 'tooLong';
  if (d.room.trim().length > 40) e.room = 'tooLong';
  if ((d.building ?? '').trim().length > 40) e.building = 'tooLong';
  // L-1: only the link that goes with the delivery is checked (and saved)
  if (d.delivery && usesMeeting(d.delivery)) { const le = linkError(d.meetingUrl); if (le) e.meetingUrl = le; }
  if (d.delivery === 'recorded') { const le = linkError(d.recordingUrl); if (le) e.recordingUrl = le; }
  return e;
}
/** L-1: the links saved for a delivery — the other link is cleared, so nothing hidden stays behind. */
export function linksFor(delivery: Delivery, meetingUrl: string | undefined, recordingUrl: string | undefined): { meetingUrl: string; recordingUrl: string } {
  return { meetingUrl: usesMeeting(delivery) ? linkValue(meetingUrl) : '', recordingUrl: delivery === 'recorded' ? linkValue(recordingUrl) : '' };
}

/** Draft values of an existing lecture, in `timeZone`. */
export function lectureDraft(l: Lecture, timeZone: string): LectureDraft {
  return {
    courseId: l.courseId, date: (l.delivery === 'recorded' && l.publishedOn) || dayKey(new Date(l.startsAt), timeZone), time: hmIn(l.startsAt, timeZone), duration: String(l.durationMinutes),
    title: l.title, number: l.number === null ? '' : String(l.number), topic: l.topic, room: l.room,
    delivery: l.delivery, meetingUrl: l.meetingUrl, recordingUrl: l.recordingUrl, building: l.building ?? '', makeupOf: l.makeupOf ?? '',
  };
}

// ------------------------------------------------------------------ calendar grid

export type CalView = 'month' | 'week' | 'day';
/** Days shown by a calendar view around `anchor`, and the anchors of the previous/next page. */
export function calendarRange(view: CalView, anchor: string, weekStart: number): { days: string[]; prev: string; next: string } {
  if (view === 'day') return { days: [anchor], prev: addDaysKey(anchor, -1), next: addDaysKey(anchor, 1) };
  if (view === 'week') {
    const s = startOfWeekKey(anchor, weekStart);
    return { days: Array.from({ length: 7 }, (_, i) => addDaysKey(s, i)), prev: addDaysKey(s, -7), next: addDaysKey(s, 7) };
  }
  const { y, m } = parseKey(anchor);
  const first = keyOf(y, m, 1);
  const last = keyOf(y, m, new Date(Date.UTC(y, m, 0)).getUTCDate());
  const s = startOfWeekKey(first, weekStart);
  const count = Math.ceil((daysBetweenKeys(s, last) + 1) / 7) * 7;
  return {
    days: Array.from({ length: count }, (_, i) => addDaysKey(s, i)),
    prev: m === 1 ? keyOf(y - 1, 12, 1) : keyOf(y, m - 1, 1),
    next: m === 12 ? keyOf(y + 1, 1, 1) : keyOf(y, m + 1, 1),
  };
}

/** Lectures grouped by their local day in `timeZone`. */
export function byLocalDay(lectures: Lecture[], timeZone: string): Map<string, Lecture[]> {
  const out = new Map<string, Lecture[]>();
  for (const l of [...lectures].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const k = dayKey(new Date(l.startsAt), timeZone);
    out.set(k, [...(out.get(k) ?? []), l]);
  }
  return out;
}

/** Hours shown by the weekly grid: from the earliest start to the latest end, whole hours. */
export function gridHours(slots: Array<Pick<TimetableEntry, 'startTime' | 'endTime'>>): { from: number; to: number } {
  if (!slots.length) return { from: 8 * 60, to: 16 * 60 };
  const from = Math.floor(Math.min(...slots.map((s) => minutesOf(s.startTime))) / 60) * 60;
  const to = Math.ceil(Math.max(...slots.map((s) => minutesOf(s.endTime))) / 60) * 60;
  return { from, to: Math.max(to, from + 60) };
}

