# Phase 3B-1 — weekly timetable, lectures, unified calendar, course progress (technical notes)

Plan approved by the owner 2026-11-11 (`docs/phase3b-plan.md`, Q-7…Q-11). Branch `phase-3b1` (from `main`), version 0.8.0-3b1.
Report for the owner: `docs/phase3b1-report.md`. Decision log: `docs/decision-update-2026-11-11-phase3b1.md`.

## 1. Database (`supabase/migrations/20261112000100_academic_3b1.sql`)
| Table | Key points |
|---|---|
| `timetable_entries` | course (same owner, composite FK, `on delete cascade`); weekday 0–6; `start_time`/`end_time` wall-clock (`time(0)`), 10 min – 6 h, whole minutes; `time_zone` ∈ Hebron/Gaza/Amman (D-24); kind lecture/lab/tutorial; room ≤ 40, section ≤ 20 (trimmed); notes ≤ 500 |
| `lectures` | course (composite FK, cascade); `timetable_entry_id` (composite FK, `on delete set null (timetable_entry_id)`); `source` timetable/manual; optional `number` 1–999; title ≤ 200, topic ≤ 500, notes ≤ 5000; `starts_at` timestamptz (2000–2100); duration 5–600 min; `study_status` not_started/in_progress/done; `attendance` unrecorded/attended/absent; `cancelled_at`; `rescheduled` |

- `courses` gets `unique (owner, id)` so the new tables can reference it with composite keys.
- RLS = the fixed pattern (owner + `can_read_content` / `can_write_content`), no staff policy. P-17 now finds 5 tables.
- Grants: `select, insert, delete` + column-level `update` (course of a slot/lecture is not writable).
- `private.academic_row()` (3A trigger) re-created with two more caps: 300 slots, 3000 lectures per student. Same behaviour for 3A tables.
- `private.lecture_entry_course()`: a lecture's slot must be of the same course (runs as the caller, so it also hides other students' slots).
- Unique `(owner, timetable_entry_id, starts_at)`: a slot never creates two lectures at the same instant (double submit).
- `public.lectures_shift(jsonb)` — SECURITY INVOKER, `search_path = ''`: moves several lectures (start, duration, room) in one
  statement; fails as a whole if any id is unknown/hidden/not writable (`notFound:lectures`, P0002) or repeated. anon cannot execute.
- Phase 2 test changed (documented): the "no DELETE" catalog check now also excludes `timetable_entries` and `lectures`.

## 2. Rules (`product/student/schedule/model.ts`, pure, unit-tested)
- Generation (Q-7 a): one lecture per matching weekday from the semester start (or from today) to its end, at the slot's wall-clock
  time through `instantFromWall` (DST from the browser's zone data). Days that already have a lecture of the slot are skipped.
- Slot edit: upcoming (`starts_at > now`) lectures of the slot that the student did not move by hand move **within their week**
  (week start from the preferences, D-26) to the new weekday/time/duration/room — one `lectures_shift` call. Past lectures never change.
- Slot delete: optionally deletes its upcoming lectures with nothing recorded (status, attendance, notes, topic, title, number,
  cancel, move); every other lecture stays, unlinked.
- Conflicts (Q-10 a): same semester, same weekday, overlapping times; archived/withdrawn courses ignored; touching is fine.
  The form requires an explicit tick; the database accepts the overlap.
- Progress (plan §3): done ∩ passed ÷ passed, cancelled excluded; "passed" = ended (`starts_at + duration ≤ now`); lectures studied
  ahead are reported separately; no ratio while nothing has passed.
- Backlog: passed, not cancelled, not done. Numbering: typed number, else order by date among the course's non-cancelled lectures.
- Calendar: month grid in whole weeks from the student's first weekday; lectures grouped by their local day.

## 3. Product code
`product/student/schedule/`: `model.ts`, `parts.tsx` (formatting, slot form, delete dialog, lecture form, status controls, progress),
`TimetablePage.tsx`, `LecturesPages.tsx` (list + detail; `LectureList` is reused in the course's lectures tab), `CalendarPage.tsx`,
`SchedulePages.tsx` (routes with `AcademicProvider` + `AcademicGate`), `schedule.css`.
Data access in `product/student/courses/api.ts` (one module for the academic data; `loadAcademic` now also loads slots and lectures,
lectures in pages of 1000). Routes: `#app/timetable`, `#app/lectures[/:id]`, `#app/calendar[/month/YYYY-MM|/week/D|/day/D]`.
Course page: progress card and card bar are real; tab «المحاضرات» is live; tasks/exams stay locked («3B»), files «6», grades «5».
Q-9 (a): reminders (8) and attachments (6) shown locked in the lecture page.

## 4. Tests
- `supabase/tests/academic_3b1.test.sql`: 70 assertions (DST storage, isolation by id / forged owner / foreign course / foreign slot /
  RPC, pending/anon/owner/supervisor, rules, Q-7, Q-10, `lectures_shift` all-or-nothing, delete + cascade, cap, D-04, catalog). Total **246**.
- `tests/product/unit-schedule.mjs`: 17 unit tests (Hebron DST end Oct 2026 and start Mar 2027, Amman, week starts Sat/Sun/Mon,
  month edges, local-day grouping). Uses a resolve hook so Node loads the extension-less product imports.
- `tests/product/e2e-product.mjs`: 3 new end-to-end tests (timetable; lectures + progress + calendar + English; isolation + read-only),
  axe on 9 new screens. Total **22**. The 3A assertion on the "progress computed in 3B" note now checks the real "no ratio" state.

## 5. Known limits
- Slot times are interpreted in the zone saved with the slot; changing the time-zone setting later does not move existing slots or lectures.
- Changing a semester's dates does not add or remove lectures by itself; «إنشاء المحاضرات الناقصة» fills the gaps.
- Creating a slot and its lectures are two requests: if the second fails, the slot stays and the lectures can be created from its details.
- No pagination in the lists (bounded by the caps). Typecheck/build/E2E run only on GitHub.
