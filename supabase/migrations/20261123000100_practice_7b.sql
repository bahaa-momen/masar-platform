-- =============================================================================
-- Phase 7B — practice questions and self-assessment (plan docs/phase7-plan.md §7B; Q-50, Q-51,
-- Q-52, Q-55, all (a)).
--
--   * practice_questions (Q-50 a): the student's questions — multiple choice (2–6 options, one
--     right), true/false, or a short answer she grades herself against her model answer; a
--     course, a lecture (of that course) and a topic are optional; an optional explanation.
--   * practice_attempts: one quiz (its scope: all, a course, a lecture, a topic, her mistakes,
--     or the questions of an exam's course), started and finished.
--   * attempt_answers: one answer of a quiz. For multiple choice and true/false the RESULT IS
--     DECIDED BY THE DATABASE from the chosen option (whatever the browser says); a short answer
--     is graded by the student (correct / partial / wrong).
-- The weak topics (Q-51 a) and the plan suggestions (Q-52 a, Q-55 a) are computed in the browser
-- from these answers and the 7A review log; nothing else is stored for them (the plan items and
-- their "undo" use the existing plan_items and insight_responses).
-- All three tables are the STUDENT'S OWN CONTENT and follow the fixed pattern (P-17).
--
-- N-2: production (Phase 4 code) reads this same database. New tables, and two CHECK constraints
-- of the 5B tables WIDENED (two new warning keys accepted: review_weak — the Q-55 rule — and
-- review_plan — a review plan accepted from an exam's review page). Every value accepted before
-- is still accepted; no row changes; the Phase 4 code does not use these tables.
-- =============================================================================

-- ---------------------------------------------------------------- 5B checks widened (Q-55, Q-52)
alter table public.insight_settings drop constraint insight_settings_disabled_check;
alter table public.insight_settings add constraint insight_settings_disabled_check
  check (disabled <@ array['overdue_tasks','lecture_backlog','exam_unprepared','deadline_cluster','plan_slipping','course_neglected','load_rising','review_weak']::text[]);
alter table public.insight_responses drop constraint insight_responses_rule_key_check;
alter table public.insight_responses add constraint insight_responses_rule_key_check
  check (rule_key in ('overdue_tasks','lecture_backlog','exam_unprepared','deadline_cluster','plan_slipping','course_neglected','load_rising','review_weak','review_plan'));

-- ---------------------------------------------------------------- questions

-- multiple-choice options: 2 to 6, each 1–300 characters, trimmed, no two the same
create or replace function private.options_ok(p_options text[]) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(bool_and(char_length(o) between 1 and 300 and o = btrim(o)), true)
     and count(*) = count(distinct o)
    from unnest(p_options) o;
$$;
revoke all on function private.options_ok(text[]) from public, anon;
grant execute on function private.options_ok(text[]) to authenticated;

create table public.practice_questions (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  course_id   uuid null,
  lecture_id  uuid null,
  kind        text not null check (kind in ('mcq','true_false','short')),
  prompt      text not null check (char_length(btrim(prompt)) between 1 and 2000 and char_length(prompt) <= 2000),
  options     text[] not null default '{}' check (private.options_ok(options)),
  -- mcq: the index of the right option; true_false: 1 = true, 0 = false; short: null
  correct     smallint null,
  -- short: the model answer (required); the other kinds: empty
  answer      text not null default '' check (char_length(answer) <= 2000),
  explanation text not null default '' check (char_length(explanation) <= 2000),
  topic       text not null default '' check (char_length(topic) <= 80 and topic = btrim(topic)),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint questions_shape check (case kind
    when 'mcq' then cardinality(options) between 2 and 6 and correct is not null and correct between 0 and cardinality(options) - 1 and answer = ''
    when 'true_false' then cardinality(options) = 0 and correct in (0, 1) and answer = ''
    else cardinality(options) = 0 and correct is null and char_length(btrim(answer)) between 1 and 2000 end),
  constraint questions_course_fk foreign key (owner, course_id)
    references public.courses (owner, id) on delete set null (course_id),
  constraint questions_lecture_fk foreign key (owner, lecture_id)
    references public.lectures (owner, id) on delete set null (lecture_id)
);
create index questions_owner on public.practice_questions (owner);
create index questions_course on public.practice_questions (owner, course_id) where course_id is not null;
create index questions_lecture on public.practice_questions (owner, lecture_id) where lecture_id is not null;

create table public.practice_attempts (
  id             uuid primary key default gen_random_uuid(),
  owner          uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  scope          text not null check (scope in ('all','course','lecture','topic','mistakes','exam')),
  course_id      uuid null,
  exam_id        uuid null,
  question_count smallint not null check (question_count between 1 and 100),
  started_at     timestamptz not null default now(),
  finished_at    timestamptz null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (owner, id),
  constraint attempts_finished check (finished_at is null or finished_at >= started_at),
  constraint attempts_course_fk foreign key (owner, course_id)
    references public.courses (owner, id) on delete set null (course_id),
  constraint attempts_exam_fk foreign key (owner, exam_id)
    references public.exams (owner, id) on delete set null (exam_id)
);
create index attempts_owner on public.practice_attempts (owner, started_at desc);

create table public.attempt_answers (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  attempt_id  uuid not null,
  question_id uuid not null,
  result      text not null check (result in ('correct','partial','wrong')),
  -- the option chosen (mcq: its index; true_false: 1/0); null for a short answer
  chosen      smallint null,
  -- what she typed (short answer)
  response    text not null default '' check (char_length(response) <= 2000),
  -- her own day (time zone), like the review log
  answered_on date not null,
  answered_at timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint answers_once unique (attempt_id, question_id),
  constraint answers_attempt_fk foreign key (owner, attempt_id)
    references public.practice_attempts (owner, id) on delete cascade,
  constraint answers_question_fk foreign key (owner, question_id)
    references public.practice_questions (owner, id) on delete cascade
);
create index answers_owner_at on public.attempt_answers (owner, answered_at desc);
create index answers_question on public.attempt_answers (question_id, answered_at desc);

-- The shared academic trigger (3A … 7A), extended with the three new tables. Same behaviour for the others.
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
                                  when 'practice_questions' then 3000 when 'practice_attempts' then 5000 when 'attempt_answers' then 100000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger practice_questions_row before insert or update on public.practice_questions
  for each row execute function private.academic_row();
create trigger practice_attempts_row before insert or update on public.practice_attempts
  for each row execute function private.academic_row();
create trigger attempt_answers_row before insert or update on public.attempt_answers
  for each row execute function private.academic_row();

-- A question's lecture belongs to its course (when it has one).
create or replace function private.question_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.lecture_id is not null and new.course_id is not null
     and (tg_op = 'INSERT' or new.lecture_id is distinct from old.lecture_id or new.course_id is distinct from old.course_id)
     and not exists (select 1 from public.lectures l where l.id = new.lecture_id and l.owner = new.owner and l.course_id = new.course_id) then
    raise exception 'invalid:question_lecture' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger practice_questions_rules before insert or update on public.practice_questions
  for each row execute function private.question_row();

-- An answer: to an attempt still open, of her question, once; for multiple choice and
-- true/false the database decides the result from the chosen option.
create or replace function private.answer_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  q public.practice_questions;
  v_done timestamptz;
begin
  select * into q from public.practice_questions x where x.id = new.question_id and x.owner = new.owner;
  if not found then
    raise exception 'invalid:answer' using errcode = '22023';
  end if;
  select a.finished_at into v_done from public.practice_attempts a where a.id = new.attempt_id and a.owner = new.owner;
  if v_done is not null then
    raise exception 'invalid:attempt_closed' using errcode = '22023';
  end if;
  if abs(new.answered_on - (now() at time zone 'UTC')::date) > 1 then
    raise exception 'invalid:answer' using errcode = '22023';
  end if;
  if q.kind = 'short' then
    if new.chosen is not null then
      raise exception 'invalid:answer' using errcode = '22023';
    end if;
  else
    if new.chosen is null or new.response <> '' or (q.kind = 'true_false' and new.chosen not in (0, 1))
       or (q.kind = 'mcq' and (new.chosen < 0 or new.chosen >= cardinality(q.options))) then
      raise exception 'invalid:answer' using errcode = '22023';
    end if;
    new.result := case when new.chosen = q.correct then 'correct' else 'wrong' end;
  end if;
  return new;
end $$;
create trigger attempt_answers_rules before insert on public.attempt_answers
  for each row execute function private.answer_row();

-- An attempt: its scope never changes, it is finished once.
create or replace function private.attempt_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.finished_at is not null then
    raise exception 'invalid:attempt_closed' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger practice_attempts_rules before update on public.practice_attempts
  for each row execute function private.attempt_row();

revoke all on function private.academic_row(), private.question_row(), private.answer_row(), private.attempt_row() from public, anon, authenticated;

alter table public.practice_questions enable row level security;
alter table public.practice_attempts  enable row level security;
alter table public.attempt_answers    enable row level security;
revoke all on public.practice_questions, public.practice_attempts, public.attempt_answers from anon, authenticated, public;

grant select, delete on public.practice_questions to authenticated;
grant insert (course_id, lecture_id, kind, prompt, options, correct, answer, explanation, topic) on public.practice_questions to authenticated;
grant update (course_id, lecture_id, kind, prompt, options, correct, answer, explanation, topic) on public.practice_questions to authenticated;
grant select, delete on public.practice_attempts to authenticated;
grant insert (scope, course_id, exam_id, question_count) on public.practice_attempts to authenticated;
-- only the end of a quiz can be written afterwards
grant update (finished_at) on public.practice_attempts to authenticated;
-- answers are never edited
grant select, delete on public.attempt_answers to authenticated;
grant insert (attempt_id, question_id, result, chosen, response, answered_on) on public.attempt_answers to authenticated;

create policy practice_questions_read on public.practice_questions for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy practice_questions_insert on public.practice_questions for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy practice_questions_update on public.practice_questions for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy practice_questions_delete on public.practice_questions for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy practice_attempts_read on public.practice_attempts for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy practice_attempts_insert on public.practice_attempts for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy practice_attempts_update on public.practice_attempts for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy practice_attempts_delete on public.practice_attempts for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy attempt_answers_read on public.attempt_answers for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy attempt_answers_insert on public.attempt_answers for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy attempt_answers_update on public.attempt_answers for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy attempt_answers_delete on public.attempt_answers for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
