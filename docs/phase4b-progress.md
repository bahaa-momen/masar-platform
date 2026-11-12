# Phase 4B — semester planner, goals, weekly plan, planned vs actual (technical notes)

Plan approved by the owner 2026-11-12 (`docs/phase4-plan.md` §4B; Q-12 a: second part of Phase 4; Q-16 a, Q-17 a, Q-18 a, Q-19 a).
The owner approved starting 4B on 2026-11-12, after 4A was approved and merged.
Branch `phase-4b` (from `main` = 4A, `5ec2308`), version 0.11.0-4b. Report for the owner: `docs/phase4b-report.md`.
Decision log: `docs/decision-update-2026-11-12-phase4b.md` (execution notes — no new decision).

## 1. Database (`supabase/migrations/20261115000100_academic_4b.sql`)
| Table | Key points |
|---|---|
| `semester_goals` | Q-16 a. `kind` study_hours / lectures_done / tasks_done / custom (no GPA kind: Phase 5); `semester_id` (composite FK, **cascade**: a semester can only be deleted once empty); optional `course_id` of **the same semester** (trigger, `invalid:course`; composite FK **cascade** with the course); `target` hours 1–2000 / count 1–5000 / null for custom (`goals_target`, null-safe); `title` ≤ 200 (required for custom); `done` only for custom, `done_at` set by the trigger; `notes` ≤ 1000. `kind` and `semester_id` never change. Cap 1000 per student |
| `weekly_plans` | `week_start` (first day, 2000–2100), `note`, `review` ≤ 2000; unique (owner, week_start); **two plans never share a day** (trigger, `invalid:week_overlap` — only possible after a change of the first weekday); `week_start` never changes. Cap 600 |
| `plan_items` | `plan_id` (composite FK, cascade with the plan; never changes), `day` inside the plan's week (trigger, `invalid:day`), optional course + at most one of lecture / task / exam (composite FKs, `on delete set null` per column; a link brings its course), `title` ≤ 200, `planned_minutes` 5–720, `position` 0–999, `status` planned / done / carried, `completed_at` set by the trigger. An item needs a title, a course or a link (`invalid:item`, on insert and when the last label is emptied). ≤ 200 items per week; cap 20 000 per student |
| `study_sessions.plan_item_id` | new nullable column (composite FK → `plan_items`, `on delete set null`); granted for insert and update. 4A rules and grants unchanged |

- RLS = the fixed pattern on the three tables (owner + `can_read_content` / `can_write_content`), no staff policy. **P-17 finds 15 tables.**
- Grants: `done_at`, `completed_at`, `owner`, `id` never writable; `kind`, `semester_id`, `week_start`, `plan_id` not updatable.
- `private.academic_row()` re-created with three more caps; same behaviour for the earlier tables. Triggers `private.goal_row()`, `private.plan_row()`, `private.plan_item_row()` (security invoker, `search_path = ''`, not executable by API roles).
- **`public.plan_copy(p_source uuid, p_week_start date, p_carry boolean)`** (security invoker, authenticated only): copies the items of one of the student's weeks into the week starting `p_week_start` (created if needed), same weekday, same minutes and links, not done — all or nothing. With `p_carry`, only `planned` items are copied and the source ones become `carried`. Errors: `notFound:plan`, `invalid:items` (same week / nulls), `invalid:week_overlap`, `limit:plan_items`. This is the only multi-row writer, and it runs only when the student asks (Q-17 a).
- Phase 2 test changed (documented): the "no DELETE" catalog check also excludes the three new tables.
- New error code in the app: `weekOverlap` (`invalid:week_overlap`).

## 2. Rules (`product/student/planner/model.ts`, pure, unit-tested)
- Weeks: `weekOf` (D-26 first weekday), `weekDays`, `planFor` (plan covering a day), `itemsIn` (day → position → title), `nextPosition`.
- Planned vs actual: `compare(items, sessions, range, zone)` per course + total. Planned = minutes of every item of the range (carried ones too: they were planned there); actual = finished sessions **started** in the range (4A rule), whether started from an item or not; `planRatio` = actual ÷ planned, null without a plan. `itemActualSeconds` = finished sessions with that `plan_item_id`.
- Semester: `semesterCalendarWeeks` (calendar weeks by the first weekday covering the semester), `taskInSemester` (course of the semester, or no course and due/done in its dates), `workload` (per week: lectures not cancelled, tasks due not archived, exams, planned, actual, current), `busiestWeeks` (most tasks + exams; facts, no advice), `upcomingDeadlines` (14 days), `majorExams` (midterm/final/project), `semesterMilestones` (3B-2 milestone events), `unfinished` (overdue tasks, backlog lectures, past items still planned), `semesterStudySeconds`.
- Goals: `goalProgress` (hours = finished sessions in the semester's dates, of the course or all; lectures = not cancelled and "done"; tasks = done tasks of the semester; custom = marked). Ratio may pass 1.
- Forms: `validateGoal` / `goalInputOf`, `validateItem` / `itemInputOf` / `itemDraftOf`, `sessionStartOf`.
- Calendar (`planning/model.ts`): new kind `plan` (Q-18 a) — items on their day (carried ones only in the week they went to), title from the screen's label function, planned minutes; added only when a planner link is given (earlier callers unchanged).

## 3. Product code
- `product/student/planner/PlannerPages.tsx`: `#app/planner` (overview), `#app/planner/week[/YYYY-MM-DD]`, `#app/planner/goals`, `#app/planner/compare` (routed tabs; semester picker kept between tabs).
  - Overview: week n of N, dates, courses and credits, semester study time, this week planned vs actual, goals, coming deadlines (14 days), major exams with countdown and readiness, unfinished commitments, milestones, progress by course (3B-1 progress, tasks done, study time), workload bars per week (busiest week marked), "how is it computed".
  - Week: previous / next / this week, summary, 7 day columns with items (done toggle, start a session, edit, delete; carried items read-only), add per day, per-course comparison table, tools (copy last week, carry unfinished to next week, delete the week's plan — with confirmations), week note and review.
  - Goals: list with progress, free goal done toggle, add / edit / delete, GPA goal shown locked (Phase 5).
  - Compare: a table per week of the semester and per course for the whole semester.
- `product/student/planner/parts.tsx`: `ItemForm` (the week's plan is created with its first item), `GoalForm`, `ItemDoneButton`, `StartFromItem`, `ConfirmAction`, labels; `planner.css`.
- Elsewhere: `planner` live in the navigation (`PRODUCT_LIVE`); data loaded with `loadAcademic` (`goals`, `plans`, `items`); calendar kind `plan` with its toggle; home widget "Today's plan"; `#app/focus/start/plan/:id` starts a session from an item (its links and minutes; `plan_item_id` stored) — `FocusProvider.start` takes an optional item id.

## 4. Tests
- `supabase/tests/academic_4b.test.sql`: **105** assertions (goals rules and done time, course of the same semester, immutables, plans one per week / no overlap, items day inside the week, link brings the course, label required, done time, session from an item, `plan_copy` copy / carry / errors / overlap / limit all-or-nothing, isolation, pending / anon / owner / supervisor, deletes (course, plan, semester, item, goal), D-04, catalog). Total **553**.
- `tests/product/unit-planner.mjs`: 15 unit tests.
- `tests/product/e2e-product.mjs`: 2 new end-to-end tests (full planner flow: goals measured against the database, free goal, items with links, done, session from an item ≈ 20 min, week summary = database, notes, calendar kind and toggle, home widget, carry, copy, edit, delete, clear with tick, compare and overview = database, English, axe) and (isolation + read-only). Total **29**.

## 5. Known limits
- A week plan follows the first weekday set when it was created; after changing the first weekday, a week that would overlap an older plan cannot get a new plan (clear message; the older week stays usable).
- Planned minutes of carried items count in the week they were planned **and** in the week they went to (each week shows its own plan).
- A session counts on the day it started (4A); a session started from an item counts in the week it started, even if the item is on another day.
- Copying a week keeps the links (a copied lecture item still points at last week's lecture; the student can edit it).
- No suggestions, early warnings or automatic redistribution (Phase 5); no reminders for plan items (Phase 8); no templates (Phase 8).
- Goals of a semester are measured only from the records (no manual "progress" for measured goals).
