# Phase 3A — semesters and courses (technical notes)

Plan approved by the owner 2026-11-11 with Q-3…Q-6 = (a). Branch `phase-3a` (from `main`), version 0.7.0-3a.
Decision log: `docs/decision-update-2026-11-11-phase3a.md`. Report for the owner: `docs/phase3a-report.md`.

## 1. Texts split by area (Q-1 a, D-27)
- Source of truth unchanged: `src/i18n/{ar,en}.json` (all checks still read them).
- `scripts/i18n-split.mjs` writes `product/i18n/gen/<lang>.<area>.json` for `core`, `student`, `admin`
  (`student.*` + `product.student.*` → student; `admin.*` except `admin.roles` + `product.admin.*` → admin).
  Run by `npm run next:build`; P-18 fails if the committed parts are stale.
- `AppProvider` now takes a `store` (`DictionaryStore`). The preview passes `bundledStore` (`src/i18n/bundled.ts`,
  both full dictionaries, synchronous) → identical rendering (G-1: 48 identical).
- The product passes `productStore` (`product/i18n/store.ts`): Arabic core in the first load; English on demand;
  student/admin parts loaded with their lazy chunk (`ProductApp`: `Promise.all([import(...), ensureArea(...)])`).
  While a part loads, the last complete dictionary keeps serving the screen; a language is shown only when complete.
  A missing key in the product is a `console.error` (so every E2E test that checks the console catches it).
- P-19: product/src client code never imports the full dictionaries or the preview store.
- Result: first load of the landing page **247.4 kB gzip** (was 285.8; target 250, warning 225).

## 2. Database (`supabase/migrations/20261111000100_academic_3a.sql`)
| Table | Key points |
|---|---|
| `specializations` | name 1–80 (trimmed), unique per student (case-insensitive) |
| `semesters` | name unique per student; `starts_on < ends_on`, ≤ 366 days; `is_current` — at most one per student (partial unique index + trigger that clears the previous one in the same statement, Q-3) |
| `courses` | semester (required) and specialization (optional) of the **same owner** via composite FKs `(owner, id)`; code unique per semester (non-empty); credits 0–20 in 0.5 steps; colour/icon/status from fixed lists; instructors 0–5 names ≤ 80 chars, trimmed, no duplicates (trigger, D-21); `archived_at` (Q-4 archive); notes ≤ 5000 |

- RLS = the fixed pattern exactly (owner + `can_read_content` / `can_write_content`), **no staff policy**. Checked by P-17
  (static) and by catalog assertions at runtime.
- Grants: `select, insert, delete` + column-level `update` (id, owner, timestamps are not writable).
- Deleting: a semester with courses → FK `restrict` (error explained in the UI); a specialization → its courses keep
  existing with `specialization_id = null`. A course → deleted (Q-4 a, after an explicit confirmation in the UI).
- Row caps per student (protection against runaway clients): 40 semesters, 400 courses, 50 specializations.
- `owner` references `profiles` `on delete restrict` (D-04/D-08: no cascade can wipe a student).
- Phase 2 test changed (documented): "API roles hold no DELETE" now excludes only these three tables.

## 3. Tests
- `supabase/tests/academic_3a.test.sql`: 65 assertions (isolation by id, forged owner, cross-owner FKs, pending/anon/owner/
  supervisor see nothing, data rules, Q-3, Q-4, limits, read-only/locked, retention, catalog). Total **176** with Phase 2.
- `tests/product/unit-courses.mjs`: 11 unit tests of `product/student/courses/model.ts` (plain Node 22, type stripping).
- `tests/product/e2e-product.mjs`: 3 new end-to-end tests (full student flow incl. validation, archive, delete with tick,
  English on demand, axe on 5 course screens; a second student with the course link; read-only). Total **19**.

## 4. Product code
`product/student/courses/`: `api.ts` (Supabase calls, error mapping), `model.ts` (pure rules), `AcademicProvider.tsx`
(load/reload/act + toasts), `parts.tsx` (forms, delete confirmation, gate), `CoursesPages.tsx` (list, detail, semesters),
`courses.css`. Routes: `#app/courses`, `#app/courses/semesters`, `#app/courses/:id[/:tab]`.
Tabs lectures/tasks/exams → 3B, files → 6, grades → 5 (locked notices). Course progress is not shown as a number (3B).

## 5. Known limits
- Typecheck/build/E2E run only on GitHub (no packages in the build sandbox).
- English users may see Arabic for a moment on first load until the English part arrives.
- axe flags `label-content-name-mismatch` (serious) on the public header logo **in English only** (Phase 1 component,
  frozen by G-1) → Phase 12.
- No pagination: the courses section loads all of a student's rows (bounded by the row caps above).
