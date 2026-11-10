# Phase 2 — progress and working design

Plan (approved by the owner 2026-11-09): https://claude.ai/artifact/MrFP64RBLk1dng8Xembcts
Branch: `phase-2` (nothing merges into `main` without the owner's approval).
Backup of the approved Phase 1: branch `backup/phase1-0.5.0-1f` (= first commit of `main`).
Tags cannot be pushed from the build sandbox (proxy returns 403); backup branches are used instead.
The build sandbox cannot install npm packages (registry unreachable, tested 2026-11-09 twice): every build
and test runs on GitHub Actions; results are read from the job logs (artifacts downloads are blocked too).

## Status by plan step (2026-11-09)

| # | Step | Status |
|---|---|---|
| 1 | Phase 1 pushed unchanged to `main` + backup branch | ✅ |
| 2 | CI: Phase 1 suite, typecheck (official React types), axe | ✅ Phase 1 327 + 16 checks, G-1 paired vs `main` (48 identical), typecheck; axe in the product E2E |
| 3 | Port to Next.js | ✅ Next.js 16.4 (Turbopack) builds on CI; `app/` + `product/` |
| 4 | Database: migrations, RLS, functions, isolation tests | ✅ 111 assertions on PostgreSQL 16 and on the real Supabase stack |
| 5 | Auth + staff MFA UI | ✅ sign-up/confirm/sign-in/out/reset/invite; MFA gate (enrol + challenge); MFA reset route |
| 6 | Subscription gate on real data | ✅ `my_account()` → the 1C Session; gate + read-only + locked tested with the server clock |
| 7 | Admin dashboard on real data | ✅ live store (same `AdminStore` interface), RPCs, invite routes; support/feedback/contact → Phase 10 |
| 8 | Student app: P2-2 + preferences saved | ✅ no sample data; settings saved and restored |
| 9 | 1C notes, local fonts, privacy/terms drafts | ✅ (toast language: see limits) |
| 10 | Netlify deploy + manual test with the owner | ✅ https://masar-bahaa.netlify.app (private), migrations applied (Ireland, eu-west-1), owner bootstrapped + MFA; owner review passed (student screens skipped by the owner) |
| 11 | Report, checklist, handoff | ✅ final; **Phase 2 approved by the owner 2026-11-10**; Q-1 (size) awaiting the owner's choice |

## Layout

- `app/` — Next.js routes only (static check P-14): `layout.tsx`, `page.tsx` (client-only product root),
  `auth/callback/page.tsx` (e-mail links), `api/admin/students`, `api/admin/staff`, `api/admin/staff/[id]/mfa-reset`.
- `product/` — product code: `supabase/` (the only SDK imports; browser client = the only cookie),
  `auth/` (AuthService on Supabase, callback), `admin/` (MFA gate, live store, MFA reset), `student/`
  (product student app, preferences sync, settings, subscription), `server/` (API-route helpers, `server-only`).
- `src/` — Phase 1 components, shared. Product-only differences go through `src/lib/productMode.ts`
  (default false → the preview renders exactly as approved; G-1 identical) and, for the dashboard,
  `src/features/admin/mode.ts` (`live`, `later`, `StaffActions`).
- Text: preview-worded keys are aliased to product wording in `product/textAliases.ts` (`AppProvider aliases`).

## Database (done)

`supabase/migrations/20261109000100_core.sql`, `20261109000200_functions.sql`. Unchanged in this step.
Applied to the real project only by the manual workflow `.github/workflows/db-apply.yml`
(refuses any connection string that is not for `ekoinshudojsqghchgqb`).

- `private.access_state(uid)`: pending | active | read_only (exactly 72 h, D-04c) | locked | suspended | deactivated.
- **Every academic table from Phase 3A uses exactly:**
  `select … using (owner = auth.uid() and private.can_read_content())`,
  `insert/update/delete … (owner = auth.uid() and private.can_write_content())`. No staff policy, ever.
- Staff power = active staff + AAL2 session + permission key (static check P-13 on every `public.admin_*`).
- Owner bootstrap (P2-6), once, in the SQL editor: `select private.bootstrap_owner('<owner e-mail>');`

## Tests on CI

- `phase1` job: Phase 1 suite + G-1 paired against `main` + typecheck with official types.
- `db-local`, `db-supabase`: 111 isolation assertions.
- `product` job: 15 product static checks; `next build`; 16 end-to-end tests against `next start` and a
  local Supabase stack with real e-mail confirmation (Mailpit) and TOTP — see `docs/phase2-report.md`.

## Known facts from CI (2026-11-09)
- Phase 1 suite on GitHub: all pass. One run had a flaky "page.check did not change state" in the 1C auth
  test; the re-run passed with the same code.
- D-27: product first load = 285.8 kB gzip (warning 225, target 250, stop 300): react-dom+Next ≈ 70,
  Supabase SDK + Next ≈ 67, both dictionaries ≈ 58, Next runtime ≈ 47.5, app ≈ 12, CSS ≈ 8 kB.
