-- =============================================================================
-- Phase 14D — the advanced mock exam («امتحان تجريبي»; plan: phase 14, P-4 a). An exam written by the
-- assistant (Sonnet) from several of her files and lectures, at a difficulty she picks, with mcq,
-- true/false, short, essay and calculation questions, a time limit she may set, her answers, the marks
-- (written answers marked by the assistant as an ESTIMATE) and the report. Her OWN CONTENT: the fixed
-- academic pattern (P-17) — read while she may read, write while she may write, staff never (D-05).
-- Generation and marking are the Edge Function's (ops 'exam' and 'grade'); the exam is saved by her
-- browser with her own session. Mistakes she chooses to keep go to the question bank (7B), so the weak
-- topics and the review plan see them.
-- N-2: additive only (one table, its trigger entry: 500 exams at most).
-- =============================================================================

create table public.mock_exams (
  id               uuid primary key default gen_random_uuid(),
  owner            uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  course_id        uuid null,
  title            text not null check (char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200),
  difficulty       text not null default 'medium' check (difficulty in ('easy','medium','hard')),
  duration_minutes smallint null check (duration_minutes is null or duration_minutes between 5 and 240),
  questions        jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 25 and char_length(questions::text) <= 200000),
  answers          jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and char_length(answers::text) <= 200000),
  marks            jsonb not null default '{}'::jsonb check (jsonb_typeof(marks) = 'object' and char_length(marks::text) <= 60000),
  sources          jsonb not null default '[]'::jsonb check (jsonb_typeof(sources) = 'array' and char_length(sources::text) <= 4000),
  score            numeric(6,2) null check (score is null or score >= 0),
  max_score        numeric(6,2) null check (max_score is null or max_score > 0),
  model            text null check (model is null or char_length(model) between 1 and 80),
  started_at       timestamptz null,
  finished_at      timestamptz null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (owner, id),
  constraint mock_exams_score check (score is null or (max_score is not null and score <= max_score)),
  constraint mock_exams_finished check (finished_at is null or started_at is not null and finished_at >= started_at),
  constraint mock_exams_course_fk foreign key (owner, course_id) references public.courses (owner, id) on delete set null (course_id)
);
create index mock_exams_owner on public.mock_exams (owner, created_at desc);

-- The shared academic trigger (as in 14C), with the new table and its limit. Same behaviour for the others.
create or replace function private.academic_row() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_limit integer;
  v_count integer;
  v_course uuid;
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
                                  when 'study_rhythm' then 1 when 'lecture_reviews' then 30000
                                  when 'study_guides' then 2000
                                  when 'mock_exams' then 500 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  -- 13M-1: the free plan's course limit (the owner's number; nothing is ever deleted)
  if private.is_free(new.owner) then
    if tg_table_name = 'courses' then
      if new.archived_at is null and new.status = 'in_progress'
         and exists (select 1 from public.semesters s where s.owner = new.owner and s.id = new.semester_id and s.is_current)
         and (tg_op = 'INSERT' or not private.course_running(old.id))
         and private.running_courses(new.owner) >= private.free_course_limit() then
        raise exception 'limit:courses' using errcode = '22023';
      end if;
      if tg_op = 'UPDATE' and old.archived_at is not null and new.archived_at is not null then
        raise exception 'limit:archived' using errcode = '22023';
      end if;
    elsif tg_table_name <> 'semesters' then
      v_course := nullif(to_jsonb(new) ->> 'course_id', '')::uuid;
      if v_course is not null then
        if exists (select 1 from public.courses c where c.id = v_course and c.archived_at is not null) then
          raise exception 'limit:archived' using errcode = '22023';
        end if;
        if private.running_courses(new.owner) > private.free_course_limit() and private.course_running(v_course) then
          raise exception 'limit:courses' using errcode = '22023';
        end if;
      end if;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function private.academic_row() from public, anon, authenticated;

create trigger mock_exams_row before insert or update on public.mock_exams
  for each row execute function private.academic_row();

alter table public.mock_exams enable row level security;
revoke all on public.mock_exams from anon, authenticated, public;
grant select, delete on public.mock_exams to authenticated;
grant insert (course_id, title, difficulty, duration_minutes, questions, answers, marks, sources, score, max_score, model, started_at, finished_at) on public.mock_exams to authenticated;
grant update (title, duration_minutes, answers, marks, score, max_score, started_at, finished_at) on public.mock_exams to authenticated;

create policy mock_exams_read on public.mock_exams for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy mock_exams_insert on public.mock_exams for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy mock_exams_update on public.mock_exams for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy mock_exams_delete on public.mock_exams for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
