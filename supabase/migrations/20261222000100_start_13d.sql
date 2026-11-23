-- =============================================================================
-- Phase 13D (Q-145) — "start here" on the home page can be hidden; the choice follows the student to
-- every device (the app keeps nothing in browser storage, P-6). Additive: one column on personal_space.
-- =============================================================================
alter table public.personal_space add column if not exists start_hidden boolean not null default false;
grant insert (start_hidden), update (start_hidden) on public.personal_space to authenticated;
