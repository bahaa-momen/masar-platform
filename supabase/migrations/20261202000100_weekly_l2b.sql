-- =============================================================================
-- Section L-2B — weekly study: the planner (analysis https://claude.ai/artifact/CDUNuHYM3HRFhj2V2dJ9Yn,
-- W-4 a: every distribution is a draft the student accepts; plan docs/l2b-plan.md).
--
--   * courses: the course's weekly rhythm, set once — how many lectures it usually has a week, the
--     day they are studied and the day they are reviewed (the owner's clarification of the goal), and
--     how long studying takes compared with the lecture (a percentage: 150 = one hour of lecture,
--     one and a half hours of study).
--   * study_rhythm (one row per student, the fixed pattern P-17): how many minutes she can study on
--     each day of the week, and at most how much of that goes to late lectures a day.
--   * plan_items.kind / origin: what an item is for (watch / study / review / general) and whether it
--     came from a suggestion she accepted — so a new draft never suggests the same thing twice.
--
-- N-2: production (older code) reads and writes this same database — ADDITIVE ONLY: new columns with
-- defaults / nulls (items written by the older code are 'general' / 'manual'), one new table.
-- =============================================================================

alter table public.courses
  add column weekly_lectures smallint null check (weekly_lectures between 0 and 20),
  add column study_weekday   smallint null check (study_weekday between 0 and 6),
  add column review_weekday  smallint null check (review_weekday between 0 and 6),
  add column study_factor    smallint not null default 150 check (study_factor between 50 and 400);
grant update (weekly_lectures, study_weekday, review_weekday, study_factor) on public.courses to authenticated;

alter table public.plan_items
  add column kind   text not null default 'general' check (kind in ('general','watch','study','review')),
  add column origin text not null default 'manual' check (origin in ('manual','suggested'));
grant insert (kind, origin) on public.plan_items to authenticated;
grant update (kind) on public.plan_items to authenticated;

create table public.study_rhythm (
  id                 uuid primary key default gen_random_uuid(),
  owner              uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  -- minutes she can study on each weekday, index 0 = Sunday … 6 = Saturday (0 = a day off)
  day_minutes        smallint[] not null default array[120,120,120,120,120,120,120]::smallint[]
    check (array_length(day_minutes, 1) = 7 and array_position(day_minutes, null) is null and 0 <= all(day_minutes) and 960 >= all(day_minutes)),
  -- at most this much of a day goes to late lectures (so the plan never "explodes")
  backlog_minutes    smallint not null default 60 check (backlog_minutes between 0 and 480),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (owner),
  unique (owner, id)
);

-- The shared academic trigger (3A … 9D), extended with the new table. Same behaviour for the others.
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
                                  when 'insight_settings' then 1 when 'insight_responses' then 3000
                                  when 'library_folders' then 2000 when 'files' then 10000 when 'file_links' then 30000
                                  when 'public_library_saves' then 5000
                                  when 'flashcard_decks' then 200 when 'flashcards' then 5000 when 'card_reviews' then 200000
                                  when 'review_settings' then 1
                                  when 'practice_questions' then 3000 when 'practice_attempts' then 5000 when 'attempt_answers' then 100000
                                  when 'notification_settings' then 1 when 'notification_states' then 20000 when 'reminders' then 2000
                                  when 'quick_notes' then 2000 when 'user_templates' then 50
                                  when 'personal_space' then 1
                                  when 'file_texts' then 10000
                                  when 'ai_summaries' then 2000
                                  when 'ai_conversations' then 1000 when 'ai_messages' then 40000
                                  when 'study_rhythm' then 1 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger study_rhythm_row before insert or update on public.study_rhythm
  for each row execute function private.academic_row();
revoke all on function private.academic_row() from public, anon, authenticated;

alter table public.study_rhythm enable row level security;
revoke all on public.study_rhythm from anon, authenticated, public;
grant select, insert, delete on public.study_rhythm to authenticated;
grant update (day_minutes, backlog_minutes) on public.study_rhythm to authenticated;

create policy study_rhythm_read on public.study_rhythm for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy study_rhythm_insert on public.study_rhythm for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy study_rhythm_update on public.study_rhythm for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy study_rhythm_delete on public.study_rhythm for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
