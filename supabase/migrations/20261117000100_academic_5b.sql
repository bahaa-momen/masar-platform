-- =============================================================================
-- Phase 5B — early warnings and explained suggestions (plan docs/phase5-plan.md §5B; Q-30 … Q-32).
--
-- The warnings themselves are COMPUTED IN THE BROWSER from the student's own records (Q-30 a);
-- only her settings and her answer to each warning are stored:
--   * insight_settings (Q-31 a): one row per student — sensitivity (low / medium / high) and the
--     rules she turned off.
--   * insight_responses (Q-30 a, Q-32 a): her answer to one warning (rule + subject): accepted,
--     edited (accepted after changing the plan), dismissed, or snoozed until a time. `fingerprint`
--     is the evidence the answer was given for — a dismissed warning comes back only when its
--     evidence changed. `added_items` = the plan items an acceptance added, so "undo" removes
--     exactly those and nothing else.
-- Both are the STUDENT'S OWN CONTENT and follow the fixed pattern (P-17): owner +
-- private.can_read_content() / private.can_write_content(), NO staff policy (§34).
-- N-2: production (Phase 4 code) reads this same database — new tables only; the shared row
-- trigger keeps its behaviour for every earlier table.
-- =============================================================================

create table public.insight_settings (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  sensitivity text not null default 'medium' check (sensitivity in ('low','medium','high')),
  disabled    text[] not null default '{}'
                check (disabled <@ array['overdue_tasks','lecture_backlog','exam_unprepared','deadline_cluster','plan_slipping','course_neglected','load_rising']::text[]),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  unique (owner)
);

create table public.insight_responses (
  id            uuid primary key default gen_random_uuid(),
  owner         uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  rule_key      text not null check (rule_key in ('overdue_tasks','lecture_backlog','exam_unprepared','deadline_cluster','plan_slipping','course_neglected','load_rising')),
  -- what the warning is about: a course / exam id, a day, or 'all'
  subject       text not null check (subject ~ '^[0-9a-z:-]{1,64}$'),
  fingerprint   text not null check (char_length(fingerprint) between 1 and 600),
  status        text not null check (status in ('accepted','edited','dismissed','snoozed')),
  snoozed_until timestamptz null,
  added_items   uuid[] not null default '{}' check (cardinality(added_items) <= 60),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (owner, id),
  unique (owner, rule_key, subject),
  constraint responses_snooze check ((status = 'snoozed') = (snoozed_until is not null)),
  constraint responses_items check (status in ('accepted','edited') or cardinality(added_items) = 0)
);

-- The shared academic trigger (3A … 5A), extended with the two new tables. Same behaviour for the earlier tables.
create or replace function private.academic_row() returns trigger
language plpgsql as $$
declare
  v_limit integer;
  v_count integer;
begin
  if tg_op = 'UPDATE' then
    if new.owner is distinct from old.owner or new.id is distinct from old.id or new.created_at is distinct from old.created_at then
      raise exception 'invalid:immutable' using errcode = '22023';
    end if;
  else
    v_limit := case tg_table_name when 'semesters' then 40 when 'courses' then 400 when 'specializations' then 50
                                  when 'timetable_entries' then 300 when 'lectures' then 3000
                                  when 'tasks' then 5000 when 'exams' then 500 when 'calendar_events' then 3000
                                  when 'recurrence_series' then 200
                                  when 'focus_settings' then 1 when 'study_sessions' then 20000 when 'session_pauses' then 100000
                                  when 'semester_goals' then 1000 when 'weekly_plans' then 600 when 'plan_items' then 20000
                                  when 'grading_systems' then 20 when 'course_results' then 400 when 'grade_components' then 8000
                                  when 'gpa_targets' then 41 when 'grade_scenarios' then 400
                                  when 'insight_settings' then 1 when 'insight_responses' then 3000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger insight_settings_row before insert or update on public.insight_settings
  for each row execute function private.academic_row();
create trigger insight_responses_row before insert or update on public.insight_responses
  for each row execute function private.academic_row();

-- A response: the warning it answers never changes (rule, subject); a snooze is in the future and
-- at most 30 days ahead; the added items are plan items OF THE STUDENT.
create or replace function private.response_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.rule_key is distinct from old.rule_key or new.subject is distinct from old.subject) then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  if new.snoozed_until is not null and (new.snoozed_until <= now() or new.snoozed_until > now() + interval '30 days') then
    raise exception 'invalid:snooze' using errcode = '22023';
  end if;
  if cardinality(new.added_items) > 0 and (select count(*) from public.plan_items i where i.owner = new.owner and i.id = any (new.added_items))
       < (select count(distinct x) from unnest(new.added_items) x)
     and (tg_op = 'INSERT' or new.added_items is distinct from old.added_items) then
    raise exception 'invalid:items' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger insight_responses_rules before insert or update on public.insight_responses
  for each row execute function private.response_row();

revoke all on function private.academic_row(), private.response_row() from public, anon, authenticated;

alter table public.insight_settings  enable row level security;
alter table public.insight_responses enable row level security;
revoke all on public.insight_settings, public.insight_responses from anon, authenticated, public;
grant select, delete on public.insight_settings to authenticated;
grant insert (sensitivity, disabled) on public.insight_settings to authenticated;
grant update (sensitivity, disabled) on public.insight_settings to authenticated;
grant select, delete on public.insight_responses to authenticated;
grant insert (rule_key, subject, fingerprint, status, snoozed_until, added_items) on public.insight_responses to authenticated;
grant update (fingerprint, status, snoozed_until, added_items) on public.insight_responses to authenticated;

create policy insight_settings_read on public.insight_settings for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy insight_settings_insert on public.insight_settings for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy insight_settings_update on public.insight_settings for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy insight_settings_delete on public.insight_settings for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy insight_responses_read on public.insight_responses for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy insight_responses_insert on public.insight_responses for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy insight_responses_update on public.insight_responses for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy insight_responses_delete on public.insight_responses for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
