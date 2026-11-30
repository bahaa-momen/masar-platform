-- =============================================================================
-- Phase 14C — the study guide («الدليل الدراسي»; plan: phase 14, P-3 a). A guide built by the assistant
-- (Sonnet) from her course's or lecture's files and notes, kept in the course or the lecture, editable,
-- printable. Her OWN CONTENT: the fixed academic pattern (P-17) — read while she may read, write while she
-- may write, staff never (D-05). Generation is the Edge Function's (op 'guide', coins 'summary'); the
-- guide is saved by her browser with her own session, like the 9C summaries.
-- N-2: additive only (one table, its trigger entry: 2000 guides at most).
-- =============================================================================

create table public.study_guides (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  course_id   uuid null,
  lecture_id  uuid null,
  title       text not null check (char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200),
  body        text not null check (char_length(btrim(body)) between 1 and 60000 and char_length(body) <= 60000),
  sources     jsonb not null default '[]'::jsonb check (jsonb_typeof(sources) = 'array' and char_length(sources::text) <= 4000),
  model       text null check (model is null or char_length(model) between 1 and 80),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint guides_course_fk foreign key (owner, course_id) references public.courses (owner, id) on delete set null (course_id),
  constraint guides_lecture_fk foreign key (owner, lecture_id) references public.lectures (owner, id) on delete set null (lecture_id)
);
create index study_guides_owner on public.study_guides (owner, course_id, updated_at desc);

-- The shared academic trigger (as in 13M-1), with the new table and its limit. Same behaviour for the others.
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
                                  when 'study_guides' then 2000 end;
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

create trigger study_guides_row before insert or update on public.study_guides
  for each row execute function private.academic_row();

alter table public.study_guides enable row level security;
revoke all on public.study_guides from anon, authenticated, public;
grant select, delete on public.study_guides to authenticated;
grant insert (course_id, lecture_id, title, body, sources, model) on public.study_guides to authenticated;
grant update (title, body, sources, model) on public.study_guides to authenticated;

create policy study_guides_read on public.study_guides for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy study_guides_insert on public.study_guides for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy study_guides_update on public.study_guides for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy study_guides_delete on public.study_guides for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
