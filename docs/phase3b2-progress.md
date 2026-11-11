# Phase 3B-2 — tasks, exams, personal events and milestones, recurrence, real home page (technical notes)

Plan approved by the owner 2026-11-11 (`docs/phase3b-plan.md`, Q-8 a; Q-11 b: second part of 3B). Branch `phase-3b2` (from `main` = 3B-1),
version 0.9.0-3b2. Report for the owner: `docs/phase3b2-report.md`. Decision log: `docs/decision-update-2026-11-11-phase3b2.md`.

## 1. Database (`supabase/migrations/20261113000100_academic_3b2.sql`)
| Table | Key points |
|---|---|
| `recurrence_series` | kind task/event (not updatable); freq daily/weekly/monthly; `interval_n` 1–30; `weekdays` smallint[] (weekly only, 1–7 distinct days 0–6, `private.weekdays_ok`); `starts_on`; ends with `until_on` (≤ start + 730 days) **xor** `occurrences` (1–500) — never open-ended; `time_zone` (D-24); `template` jsonb (≤ 8000 chars) for editing later; `skipped` date[] (dates deleted on their own, ≤ 500) |
| `exams` | course required (composite FK, `on delete cascade`, course not updatable); kind quiz/midterm/final/project/other; optional title ≤ 200; `starts_at`; optional duration 5–600; location ≤ 80; topics ≤ 2000; prep plan ≤ 5000; `readiness` 0–100 or null (the student's own estimate, never computed); notes ≤ 5000 |
| `tasks` | optional course (`on delete set null (course_id)`), optional exam (`on delete set null (exam_id)`), optional series (`on delete set null (series_id)`) — all composite FKs (same owner); `occurrence_on` + `detached`; title 1–200 trimmed; description ≤ 5000; `due_at` (null = no date) + `all_day` + `time_zone`; priority low/medium/high; status todo/in_progress/done; `completed_at` set/cleared by trigger (`tasks_done` check); `archived_at` |
| `calendar_events` | kind personal/milestone; title 1–200; location ≤ 80; notes ≤ 2000; `starts_at` < `ends_at` ≤ 31 days; `all_day` (local midnight → local midnight) + `time_zone`; `cancelled_at`; optional series + `occurrence_on` + `detached` |

- Unique `(owner, series_id, occurrence_on)` (partial) on tasks and events: a series never has two occurrences on one date.
- RLS = the fixed pattern (owner + `can_read_content` / `can_write_content`), no staff policy. **P-17 finds 9 tables.**
- Grants: `select, insert, delete` + column-level `update` (no owner/id/timestamps, no series link of an occurrence, no completion time, no exam course, no series kind).
- `private.academic_row()` re-created with four more caps: 5000 tasks, 500 exams, 3000 events, 200 series. Same behaviour for the earlier tables.
- `private.task_completion()`: `completed_at` follows `status`. `private.task_exam_course()`: a preparation task is in its exam's course (checked when both are set).
- **Functions (SECURITY INVOKER, `search_path = ''`, anon cannot execute):**
  - `public.recurrence_save(p_series jsonb, p_from date, p_items jsonb) → uuid`: creates (no id) or updates a series, deletes its occurrences on/after `p_from` that are not touched (task: `todo`, not archived, not detached; event: not cancelled, not detached), inserts `p_items` (≤ 500, each ≥ `p_from`, distinct dates), skipping kept dates (`on conflict do nothing`) and `skipped` dates. All or nothing (a failing row rolls back the series too — tested).
  - `public.recurrence_delete(p_series uuid, p_from date) → integer`: deletes the untouched occurrences from `p_from`, then the series; touched occurrences stay as ordinary rows (series link set null).
  - `public.occurrence_skip(p_kind text, p_id uuid)`: deletes one occurrence and appends its date to `skipped`.
- Phase 2 test changed (documented): the "no DELETE" catalog check also excludes the four new tables.

## 2. Rules (`product/student/planning/model.ts`, pure, unit-tested)
- **Recurrence (Q-8 a):** `occurrenceDates(rule, weekStart)` — daily every N days; weekly every N weeks on chosen days (weeks start on the student's first day, D-26; the first week is the one containing the start date; days before the start are skipped); monthly every N months on the start day, on the last day of a month without it (31st → 28/29 Feb, 30 Apr). Ends on a date (inclusive) or after a count. More than 500 dates → validation error `tooMany`.
- Occurrence rows (`taskOccurrences`, `eventOccurrences`): the template's wall-clock time on each date in the series zone through `wallInstant` (DST-safe); a task without a time is all-day (local midnight); an event keeps its hours on every date, or the whole local day.
- **Edits:** "this time only" = update the row with `detached = true`. "The whole series" = `recurrence_save` with `p_from = today` and the dates of the new rule from today on, minus `skipped`. "Does not repeat" chosen for a series = `recurrence_delete(today)`. `taskKept` / `eventKept` mirror the database rule (used for the counts shown before deleting).
- **Tasks:** `taskDay` (an all-day task keeps the day of the zone it was saved in), `taskDeadline` (due time, or end of the due day), `isOverdue` (open + deadline passed; done/archived/no date never late). Filters: open, due today, this week (week start D-26), overdue, upcoming, no date, done, archived, all-but-archived + course, priority, status, search (case- and Arabic-form-insensitive: diacritics, hamza forms, taa marbuta, alef maqsura). Sort: deadline, then priority. `collapseSeries`: a repeating task shows its late occurrences and its next one; the later ones are counted ("show every repeat" shows all).
- **Exams:** phase upcoming/ongoing/past (no duration → 60 min for "ongoing" only); countdown in days/hours/minutes; preparation = done ÷ non-archived linked tasks (null without tasks).
- **Events:** validation (end after start, ≤ 31 days, a repeating event fits in one day), `eventRange`, `daysOf` (every local day an event touches).
- **Unified calendar:** `calendarItems` groups lectures, tasks with a date, exams, events and milestones by local day (multi-day events on each day; archived courses and archived tasks left out); all-day first, then by time; kinds can be hidden.
- **Home:** `todayLectures` (done / now / next / later), `homeTasks` (late first, then due in the next 7 days, repeating tasks once), `homeSemester` (marked current, else the one holding today).

## 3. Product code
`product/student/planning/`: `model.ts`, `parts.tsx` (formatting, recurrence fields, edit scope, task/exam/event forms, done button, task row,
delete dialog with "this time only / whole series", readiness), `TasksPages.tsx` (`TaskList` reused in the course tab and the exam page),
`ExamsPages.tsx` (`ExamList` reused in the course tab), `EventPage.tsx`, `HomePage.tsx`, `PlanningPages.tsx`, `planning.css`.
Data access in `product/student/courses/api.ts` (one module; `loadAcademic` also loads tasks, exams, events, series, in pages of 1000).
Routes: `#app/home`, `#app/tasks[/:id]`, `#app/exams[/:id]`, `#app/calendar/event/:id`. `schedule/CalendarPage.tsx` now shows every kind
(with kind toggles and "add event"). Course page: tabs «المهام» and «الامتحانات» are live (files «6», grades «5» stay locked).
Brand links in the student shell now go to the home page. Reminders (8) and attachments/files (6) shown locked in task, exam and event pages (Q-9 a).

## 4. Tests
- `supabase/tests/academic_3b2.test.sql`: 105 assertions (creation, DST storage, isolation by id / forged owner / foreign course / foreign exam / RPCs,
  pending/anon/owner/supervisor, rules, Q-8 one-time vs whole-series vs from-a-date edits, skipped dates, all-or-nothing, series delete, course/exam
  delete effects, caps, D-04, catalog). Total **351**.
- `tests/product/unit-planning.mjs`: 19 unit tests (recurrence incl. week starts Sat/Sun/Mon and month ends, DST start/end in Hebron for tasks and
  events, overdue and all-day, filters, Arabic search, collapse, exams, events, calendar, home).
- `tests/product/e2e-product.mjs`: 3 new end-to-end tests (tasks + recurrence; exams + events + calendar + home + course tabs + English;
  isolation + read-only), axe on the new screens. The Phase 2 student test now expects the real home page (new student: "create a semester")
  instead of the "planned" notice. Total **25**.

## 5. Known limits
- Whole-series edits apply from today: past occurrences and those the student touched (detached, in progress, done, archived, cancelled) keep their
  old title/time; a repeating task cannot be linked to an exam (an ordinary task can).
- A series is saved with the zone it was created in; changing the time-zone setting later does not move existing items.
- No reminders (Phase 8), no attachments (Phase 6), no study hours on the home page (Phase 4), home not customisable (Phase 8).
- No pagination in the lists (bounded by the caps). Typecheck/build/E2E run only on GitHub.
