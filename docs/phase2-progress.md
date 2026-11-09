# Phase 2 — progress and working design

Plan (approved by the owner 2026-11-09): https://claude.ai/artifact/MrFP64RBLk1dng8Xembcts
Branch: `phase-2` (nothing merges into `main` without the owner's approval).
Backup of the approved Phase 1: branch `backup/phase1-0.5.0-1f` (= first commit of `main`).
Tags cannot be pushed from the build sandbox (proxy returns 403); backup branches are used instead.

## Status by plan step

| # | Step | Status |
|---|---|---|
| 1 | Phase 1 pushed unchanged to `main` + backup branch | ✅ done |
| 2 | CI: Phase 1 suite, typecheck (official React types), axe | ✅ CI live; typecheck fixed (2 type errors + CSS module declaration); G-1 paired against `main`; **axe not added yet** |
| 3 | Port to Next.js | ⏳ not started — design below |
| 4 | Database: migrations, RLS, functions, isolation tests | ✅ done — 111 assertions pass on PostgreSQL 16 and on the real Supabase stack in CI |
| 5 | Auth (sign-up, confirm, sign-in/out, reset) + staff MFA UI | ⏳ not started — design below |
| 6 | Subscription gate screens on real data | ⏳ (DB side done: `private.access_state`, `public.my_account()`) |
| 7 | Admin dashboard on real data (4 sections) | ⏳ (all DB functions done) |
| 8 | Student app: P2-2 + preferences saved | ⏳ (table + RLS done) |
| 9 | 1C notes, local fonts, privacy/terms drafts | ⏳ |
| 10 | Netlify deploy + manual test with the owner | ⏳ |
| 11 | Report, checklist, handoff | ⏳ |

## Database (done)

`supabase/migrations/20261109000100_core.sql`, `20261109000200_functions.sql`.

- Tables: `profiles`, `staff_members`, `staff_permissions`, `subscriptions`, `subscription_events` (append-only),
  `audit_log` (append-only, trigger blocks UPDATE/DELETE/TRUNCATE for everyone), `student_preferences`, `platform_settings`.
- Accounts reference `auth.users` with `ON DELETE RESTRICT`: no cascade can delete a student (D-04, D-08 pending).
- `private.access_state(uid)`: pending | active | read_only (exactly 72 h, D-04c) | locked | suspended | deactivated.
- **Every academic table from Phase 3A uses exactly:**
  `select … using (owner = auth.uid() and private.can_read_content())`,
  `insert/update/delete … (owner = auth.uid() and private.can_write_content())`. No staff policy, ever.
- Staff power = active staff + AAL2 session (`auth.jwt()->>'aal' = 'aal2'`, D-09) + permission key
  (same keys, defaults and grantable sets as `src/features/admin/model.ts`).
- Admin RPCs (`public.admin_*`) check permission and write `audit_log` in the same transaction.
- Server-only RPCs (`public.svc_*`, `service_role` only) record staff-created students/staff after the
  server invites them by e-mail.
- Owner bootstrap (P2-6), run once in the SQL editor after the owner signs up normally:
  `select private.bootstrap_owner('<owner e-mail>');`
- Preferences are account settings, not academic content: D-04 keeps language/theme on the locked screen,
  so they stay writable in every state (the plan said "write gated by subscription"; this follows D-04 instead).
- Tests: `npm run test:db` (local PostgreSQL 16 via `supabase/tests/local/00_supabase_shim.sql`);
  CI also runs them on `supabase start`. Mutation check done: weakening a policy or the AAL2 check fails the suite.

## Working design for the remaining steps

**Next.js (D-01, D-14).** Root-level `app/` (App Router) next to the unchanged `src/`.
- `app/layout.tsx`: `<html lang="ar" dir="rtl">`, imports the global CSS files now imported by `src/preview/main.tsx`,
  fonts from `@fontsource/ibm-plex-sans-arabic` and `@fontsource/readex-pro` (self-hosted, P2-5; no Google Fonts).
- `app/page.tsx` → client `ProductApp` (= `PreviewApp` without the design-system gallery and without simulation),
  hash routes kept so 1A–1F behave exactly as approved; `StudentApp` and `AdminApp` loaded with `next/dynamic`
  (code split per area).
- The esbuild preview build and all Phase 1 tests stay as they are (they test the preview).

**Auth (D-03, D-18).** `src/services/auth/supabaseAuth.ts` implements the existing `AuthService` contract
(pages unchanged). Session = `rpc('my_account')` mapped to `Session`
(`access` pending→pending, suspended→suspended, else active; `subscriptionExpiresAt` = `expires_at`, null when deactivated → locked).
`@supabase/ssr` `createBrowserClient` (cookie session, no localStorage). Sign-up metadata: `display_name`, `whatsapp`, `language`.
New: reset-password page (sets the new password after the e-mail link). Contract change needed: `signUp` may end
with "check your e-mail" (no session until confirmed).

**Staff MFA (D-09, P2-7).** `MfaGate` around the admin dashboard: not staff → not found; AAL1 with no factor →
enrol (QR + code); AAL1 with factor → challenge; AAL2 → dashboard. Owner can reset a supervisor's factor through
`app/api/admin/staff/[id]/mfa-reset` (service key, then `svc_audit`).

**Admin on real data.** `src/features/admin/liveStore.tsx` exposes the same `AdminStore` interface: state loaded
from the tables (mapped to `AdminState`), `dispatch` validates synchronously with `model.reduce` (same rules) for the
immediate UI result, then calls the RPC; any server refusal shows the error toast and reloads. Act-as switcher hidden.
Sections not in Phase 2 (support, feedback, contact/WhatsApp, operations) show "Phase 10". Student deletion stays
unavailable (D-08 pending). Student/staff creation → `app/api/admin/students` / `app/api/admin/staff`
(caller checked with `rpc('admin_assert')` on their own session, then `auth.admin.inviteUserByEmail` with the
secret key, then `svc_register_*`). Note: until custom SMTP (P2-3), invitations reach only project team addresses.

**Student app (P2-2).** Product mode: every section except settings/subscription shows `PlannedSection`
("built in phase X"), no demo data. Settings changes are saved to `student_preferences`.

**Secrets.** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (public);
`SUPABASE_SECRET_KEY` only in Netlify environment variables (owner pastes it), never in the repo.
A static check will fail the build if a secret-looking key appears under `src/` or `app/`.

## Known facts from CI (2026-11-09)
- Phase 1 suite on GitHub: 326/327 pass; the one failure was G-1 against the stored 2026-11-07 baseline
  (time-relative account screens, documented in 1D). CI now runs G-1 paired against `main`.
- Typecheck with official types found 10 errors: 8 missing CSS module declarations, 2 small type errors (fixed).
