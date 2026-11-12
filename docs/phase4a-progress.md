# Phase 4A — focus timer and study sessions (technical notes)

Plan approved by the owner 2026-11-12 (`docs/phase4-plan.md`; Q-12 a: first part of Phase 4; Q-13 … Q-15, Q-18 a, Q-19 a).
Branch `phase-4a` (from `main` = 3B-2), version 0.10.0-4a. Report for the owner: `docs/phase4a-report.md`.
Decision log: `docs/decision-update-2026-11-12-phase4.md` (plan) and `docs/decision-update-2026-11-12-phase4a.md` (execution notes).

## 1. Database (`supabase/migrations/20261114000100_academic_4a.sql`)
| Table | Key points |
|---|---|
| `focus_settings` | one row per student (`unique (owner)`, cap 1): focus 5–180, short break 1–60, long break 1–90, long break every 1–12, `sound`, `auto_continue`, `keep_screen_on`, daily goal 10–1440 or null, weekly goal 30–10080 or null. Defaults (25/5/15/4) until the first save |
| `study_sessions` | `source` timer/manual (not updatable); `status` running/paused/break/finished; optional course/lecture/task/exam (composite FKs, `on delete set null` per column — history is kept); at most one of lecture/task/exam (`sessions_one_link`); `started_at`, `ended_at` (finished ⇔ ended), `last_seen_at` (last beat), `segment_started_at` (current focus interval), `active_seconds` 0–86400, `planned_minutes` 1–720 or null, `cycles` 0–200, `time_zone` (D-24), `note` ≤ 2000. Timer ≤ 24 h, manual ≤ 12 h. **One open session per student** (`sessions_one_open`, partial unique) |
| `session_pauses` | kind pause/break/away, `paused_at`, `resumed_at` (≥ paused); one open pause per session; `on delete cascade` with its session; ≤ 500 per session; cap 100 000 per student |

- RLS = the fixed pattern on all three (owner + `can_read_content` / `can_write_content`), no staff policy. **P-17 finds 12 tables.**
- Grants: `focus_settings` select/insert/delete + update of the setting columns. `study_sessions` select/delete + **column-level** insert
  (source, links, started_at, ended_at, planned, time zone, note) and update (status, links, started_at, ended_at, planned, cycles, note).
  `active_seconds`, `last_seen_at`, `segment_started_at`, `owner`, `id` are never writable. `session_pauses`: **select only**.
- `private.academic_row()` re-created with three more caps (1 setting row, 20 000 sessions, 100 000 pauses). Same behaviour for the earlier tables.
- **`private.session_flow()`** (BEFORE INSERT/UPDATE on `study_sessions`, SECURITY DEFINER only to write `session_pauses`, `search_path = ''`,
  not executable by API roles). Applies to the API roles only (`current_setting('role')` ∈ authenticated/anon); the database owner writes rows as
  they are (maintenance, tests that simulate time).
  - Links: a lecture / task / exam sets the session's course (same owner).
  - Manual (Q-14 a): start and end required, end ≤ now, 1 min – 12 h, no overlap with any other session of the student (open ones until now) →
    `invalid:manual` / `invalid:overlap`; status finished; `active_seconds` = length.
  - Timer insert: every time = `now()`, status running, 0 seconds, 0 cycles, whatever the request sent.
  - Timer update: start/actual/segment always kept; a finished session keeps its times (note, links, planned only).
    **Q-13 a:** if running and the last beat is more than 3 minutes old (or past 24 h): an `away` pause from the last beat; status paused; the
    request does not resume it. Steps: `paused`/`break` → a pause of that kind from now; `running` from paused/break → close the open pause now
    (after a break: new focus interval); `running` while running with more cycles → new interval (break skipped); same status = a beat;
    `finished` → end now (running) or at the open pause's start (paused/break/away, that pause is dropped), at most start + 24 h;
    `active_seconds` = (end − start) − closed pauses. Every accepted update refreshes `last_seen_at`.
- Phase 2 test changed (documented): the "no DELETE" catalog check also excludes `focus_settings` and `study_sessions`.

## 2. Rules (`product/student/focus/model.ts`, pure, unit-tested)
- `activeSeconds` / `focusSeconds` (same formula as the database, open pauses running until now, 24 h cap), `timerPhase` (focus / break short-long /
  paused / away / finished, with remaining and `over`), `breakKindAfter` (long every N intervals), `clockText`, `minutesOf` (rounded down).
- Statistics: a session counts on the local day it **started**; finished sessions only; `totals` (manual vs timer apart; planned compared with the
  actual time of the **same** sessions only), `weekRange` (D-26), `lastDays`, `secondsByDay`, `byCourse` (share), `goalRatio`, `filterSessions`
  (today/week/month/all, course incl. "none", source).
- Links: `linkChoices` (non-cancelled lectures, open tasks, exams of the course), `linksFromRoute` (#app/focus/start/:kind/:id), `linksOf`.
- Forms: `validateSettings`, `validPlanned`, `validateManual` (+ `manualRange`, wall time in the student's zone), `clockOffset`.

## 3. Product code
- `product/student/focus/FocusProvider.tsx`: the one open session for the **whole student app** (mounted above the pages in
  `ProductStudentApp`), so the timer keeps counting between pages. Beats every 30 s while running or on a break, and at once when the page becomes
  visible; first beat right after loading (measures the server-clock offset and detects an away gap). Clock from the server's times + offset.
  End of an interval: generated chime (Web Audio, no file; only after a click), visual alert, and — if `auto_continue` — the next step.
  Screen Wake Lock while running when `keep_screen_on` and the browser supports it. Nothing in browser storage.
- `product/student/focus/FocusPages.tsx`: `#app/focus` with routed tabs timer / history / stats / settings, `#app/focus/start/:kind/:id`,
  `#app/focus/session/:id`; `GoalLine`; `FocusIndicator` (top bar, every page).
- `product/student/focus/parts.tsx`: durations, link fields, `SessionForm` (manual add/edit; timer: links, planned, note only), `StartFocusLink`.
- Elsewhere: home study-hours widget (replaces the locked notice), calendar kind `study` (Q-18 a, finished sessions, toggle), "Start a focus
  session" on lecture, task (open) and exam pages, `focus` live in the navigation, data loaded with `loadAcademic` (sessions in pages of 1000).

## 4. Tests
- `supabase/tests/academic_4a.test.sql`: **97** assertions (server times whatever the request sends, pause/break/resume/finish arithmetic,
  cycles, focus interval, Q-13 away gap on a beat / on finishing / resumed, discard, 24 h, manual rules and overlaps, links and course,
  isolation, pending/anon/owner/supervisor, linked-row deletes keep sessions, pause cap, D-04, catalog incl. non-writable columns).
  Total **448**.
- `tests/product/unit-focus.mjs`: 16 unit tests.
- `tests/product/e2e-product.mjs`: 2 new end-to-end tests (full timer flow with time moved in the database: 35 of 60 minutes counted — pause 10, break 5, away 10 left out; manual
  session and overlap; history, stats, settings, home, calendar, start from a lecture, discard, English, axe) and (isolation + read-only).
  The 3B-2 home test now expects "grades" (not "study hours") among the locked widgets, and toggles calendar kinds through their labels.
  Test stack: higher sign-in / verification / refresh rate limits in `patch-supabase-config.mjs` (the suite signs in > 30 times in 5 min);
  `login()` waits until React owns the form, and logs why a sign-in stalls. Total **27**.
- Fixed while testing: the manual-session and settings forms reset in `useLayoutEffect` (a reset after paint could wipe what was typed
  at once); history filters are named `history-*` (they clashed with the form's `session-*` fields).

## 5. Known limits
- A locked phone screen or a closed tab stops the beats: after 3 minutes the time stops at the last beat (Q-13 a). Wake Lock helps only where
  supported and only while the page is visible. A manual session can add study done away from the timer.
- An interval that is over keeps counting focus time until the student moves on (the page is open), unless "move on by itself" is on.
- The chime plays only if a click happened in this page (browser rule); in a background tab timers may fire late (the counted time is not affected).
- A session counts on the day it started (no split across midnight).
- No system notifications (Phase 8), no offline timer (Phase 11). Writes made with the server's secret key bypass the study-time rules (trusted).
