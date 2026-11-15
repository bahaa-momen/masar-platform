-- =============================================================================
-- Phase 9C — cards, practice questions and summaries made by the AI from a file or a lecture
-- (plan docs/phase9-plan.md §9C; Q-70 a: a draft the student reviews; the "generated" label and the
-- source stay for good, even after an edit; C-7 a: a file is sent only when she picks it).
--
--   * flashcards / practice_questions: origin ('manual' | 'ai'), source_file_id, source_page — written
--     once when the item is saved (INSERT grant only, no UPDATE grant: the label cannot be removed).
--     Deleting the source file keeps the item and clears the link.
--   * ai_summaries: the summaries she chose to keep — her OWN CONTENT, fixed pattern (P-17).
--   The drafts themselves are never stored: they live in her browser until she saves or leaves.
--
-- N-2: additive only (six columns with their checks and keys, one table; the shared academic trigger
-- is redefined with one more entry).
-- =============================================================================

alter table public.flashcards
  add column origin         text not null default 'manual' check (origin in ('manual','ai')),
  add column source_file_id uuid null,
  add column source_page    integer null check (source_page between 1 and 100000),
  add constraint cards_source_fk foreign key (owner, source_file_id) references public.files (owner, id) on delete set null (source_file_id),
  add constraint cards_source_ai check (origin = 'ai' or (source_file_id is null and source_page is null));
grant insert (origin, source_file_id, source_page) on public.flashcards to authenticated;

alter table public.practice_questions
  add column origin         text not null default 'manual' check (origin in ('manual','ai')),
  add column source_file_id uuid null,
  add column source_page    integer null check (source_page between 1 and 100000),
  add constraint questions_source_fk foreign key (owner, source_file_id) references public.files (owner, id) on delete set null (source_file_id),
  add constraint questions_source_ai check (origin = 'ai' or (source_file_id is null and source_page is null));
grant insert (origin, source_file_id, source_page) on public.practice_questions to authenticated;

create table public.ai_summaries (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  file_id     uuid null,
  lecture_id  uuid null,
  title       text not null check (char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200),
  body        text not null check (char_length(btrim(body)) between 1 and 20000 and char_length(body) <= 20000),
  from_page   integer null check (from_page between 1 and 100000),
  to_page     integer null check (to_page between 1 and 100000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint summaries_pages check (from_page is null or to_page is null or from_page <= to_page),
  constraint summaries_file_fk foreign key (owner, file_id) references public.files (owner, id) on delete set null (file_id),
  constraint summaries_lecture_fk foreign key (owner, lecture_id) references public.lectures (owner, id) on delete set null (lecture_id)
);
create index ai_summaries_owner on public.ai_summaries (owner, created_at desc);

-- The shared academic trigger (3A … 9A), extended with the new table. Same behaviour for the others.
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
                                  when 'ai_summaries' then 2000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger ai_summaries_row before insert or update on public.ai_summaries
  for each row execute function private.academic_row();
revoke all on function private.academic_row() from public, anon, authenticated;

alter table public.ai_summaries enable row level security;
revoke all on public.ai_summaries from anon, authenticated, public;
grant select, delete on public.ai_summaries to authenticated;
grant insert (file_id, lecture_id, title, body, from_page, to_page) on public.ai_summaries to authenticated;
grant update (title, body) on public.ai_summaries to authenticated;

create policy ai_summaries_read on public.ai_summaries for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy ai_summaries_insert on public.ai_summaries for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy ai_summaries_update on public.ai_summaries for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy ai_summaries_delete on public.ai_summaries for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
