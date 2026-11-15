-- =============================================================================
-- Section L-2A — weekly study: intake and stages (analysis https://claude.ai/artifact/CDUNuHYM3HRFhj2V2dJ9Yn,
-- decisions W-1 … W-7 all (a), plan docs/l2a-plan.md).
--
--   * courses.delivery: how the course is usually taught (in person / online / blended / recorded).
--     New lectures of the course start with it; nothing existing changes.
--   * lectures.published_on: the day a recorded lecture was published (its academic week follows it;
--     the week number itself is computed in the app from the semester start and the week start — W-5 a).
--   * lectures.watched_at: watching is its own stage, independent of studying (W-3 a: "studied" does not
--     require "watched", and watching never changes the study status).
--   * lectures.studied_at: when the study status last became "done" — kept by the database (not writable),
--     the starting point of the lecture's reviews in L-2C.
--
-- N-2: production (older code) reads and writes this same database — ADDITIVE ONLY: new columns with
-- defaults / nulls, no policy change, no new table (P-17 stays at 43).
-- =============================================================================

alter table public.courses
  add column delivery text not null default 'in_person' check (delivery in ('in_person','online','blended','recorded'));

alter table public.lectures
  add column published_on date null check (published_on is null or (published_on >= '2000-01-01' and published_on < '2100-01-01')),
  add column watched_at   timestamptz null check (watched_at is null or (watched_at >= '2000-01-01' and watched_at < '2100-01-01')),
  add column studied_at   timestamptz null;

-- Content columns are writable like the others; studied_at is kept by the trigger below only.
grant update (delivery) on public.courses to authenticated;
grant update (published_on, watched_at) on public.lectures to authenticated;

-- Lectures already marked done get a starting point for their reviews: their last change. Done
-- before the trigger exists, and with the row triggers off so updated_at stays as it was.
alter table public.lectures disable trigger user;
update public.lectures set studied_at = updated_at where study_status = 'done';
alter table public.lectures enable trigger user;

-- studied_at follows study_status: set when it becomes 'done', cleared when it leaves 'done'.
create or replace function private.lecture_studied_at() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.studied_at := case when new.study_status = 'done' then now() else null end;
  elsif new.study_status is distinct from old.study_status then
    new.studied_at := case when new.study_status = 'done' then now() else null end;
  else
    new.studied_at := old.studied_at;
  end if;
  return new;
end $$;
revoke all on function private.lecture_studied_at() from public, anon, authenticated;

create trigger lectures_studied_at before insert or update on public.lectures
  for each row execute function private.lecture_studied_at();

