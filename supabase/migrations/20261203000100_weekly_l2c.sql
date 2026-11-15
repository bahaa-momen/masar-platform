-- =============================================================================
-- Section L-2C — weekly study: lecture reviews (analysis https://claude.ai/artifact/CDUNuHYM3HRFhj2V2dJ9Yn,
-- W-2 a: a ladder of intervals she can change — 1, 3, 7, 14, 30 days by default — and her rating after
-- each review moves her one step up, keeps the step, or one step down; plan docs/l2c-plan.md).
--
--   * lectures.review_step / review_due: where the lecture stands on her ladder and when its next review
--     is (null = not started: the first one is the study day + the first interval, computed in the app).
--   * review_settings.lecture_ladder: her ladder (1–8 intervals, 1–365 days each).
--   * lecture_reviews (the fixed pattern P-17): one row per review she records — never changed afterwards.
--   * lecture_review_record(): records one review and moves the lecture in one step (SECURITY INVOKER: RLS
--     decides, so she can only record on her own lecture while she may write).
--
-- N-2: production (older code) reads and writes this same database — ADDITIVE ONLY: new columns with
-- defaults / nulls, one new table, one new function.
-- =============================================================================

alter table public.lectures
  add column review_step smallint not null default 0 check (review_step between 0 and 8),
  add column review_due  date null check (review_due is null or (review_due >= '2000-01-01' and review_due < '2100-01-01'));
grant update (review_step, review_due) on public.lectures to authenticated;

alter table public.review_settings
  add column lecture_ladder smallint[] not null default array[1,3,7,14,30]::smallint[]
    check (cardinality(lecture_ladder) between 1 and 8 and array_position(lecture_ladder, null) is null
           and 1 <= all(lecture_ladder) and 365 >= all(lecture_ladder));
grant insert (lecture_ladder) on public.review_settings to authenticated;
grant update (lecture_ladder) on public.review_settings to authenticated;

create table public.lecture_reviews (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  lecture_id  uuid not null,
  rating      text not null check (rating in ('again','hard','good')),
  step_before smallint not null check (step_before between 0 and 8),
  step_after  smallint not null check (step_after between 0 and 8),
  due_after   date null,
  reviewed_at timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint lecture_reviews_lecture_fk foreign key (owner, lecture_id) references public.lectures (owner, id) on delete cascade
);
create index lecture_reviews_owner_lecture on public.lecture_reviews (owner, lecture_id, reviewed_at desc);

-- The shared academic trigger (3A … L-2B), extended with the new table. Same behaviour for the others.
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
                                  when 'study_rhythm' then 1 when 'lecture_reviews' then 30000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger lecture_reviews_row before insert or update on public.lecture_reviews
  for each row execute function private.academic_row();
revoke all on function private.academic_row() from public, anon, authenticated;

alter table public.lecture_reviews enable row level security;
revoke all on public.lecture_reviews from anon, authenticated, public;
grant select, delete on public.lecture_reviews to authenticated;
grant insert (lecture_id, rating, step_before, step_after, due_after) on public.lecture_reviews to authenticated;

create policy lecture_reviews_read on public.lecture_reviews for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy lecture_reviews_insert on public.lecture_reviews for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy lecture_reviews_update on public.lecture_reviews for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy lecture_reviews_delete on public.lecture_reviews for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- One review, all or nothing: the log row and the lecture's new place on the ladder. The app computes
-- the new step and date from her ladder; the database checks the ranges and that the lecture is hers
-- (RLS) and studied.
create or replace function public.lecture_review_record(p_lecture uuid, p_rating text, p_step_after integer, p_due date)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_step smallint;
  v_status text;
begin
  select review_step, study_status into v_step, v_status from public.lectures where id = p_lecture for update;
  if not found then raise exception 'notFound:lectures' using errcode = 'P0002'; end if;
  if v_status <> 'done' then raise exception 'invalid:not_studied' using errcode = '22023'; end if;
  if p_due is not null and (p_due < (now() at time zone 'UTC')::date - 2 or p_due > (now() at time zone 'UTC')::date + 400) then
    raise exception 'invalid:review_due' using errcode = '22023';
  end if;
  insert into public.lecture_reviews (lecture_id, rating, step_before, step_after, due_after) values (p_lecture, p_rating, v_step, p_step_after, p_due);
  update public.lectures set review_step = p_step_after, review_due = p_due where id = p_lecture;
end $$;
revoke all on function public.lecture_review_record(uuid, text, integer, date) from public, anon;
grant execute on function public.lecture_review_record(uuid, text, integer, date) to authenticated;
