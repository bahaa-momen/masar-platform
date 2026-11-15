-- =============================================================================
-- Phase 8B — quick capture, the ideas box, templates (plan docs/phase8-plan.md §8B; Q-60 … Q-62, all (a)).
--
--   * The global search (Q-60 a) runs in the browser over what the student already reads; it needs
--     nothing new in the database.
--   * quick_notes (Q-61 a): the "ideas box" — a short note or idea written in a second; it can be
--     turned into a task later (task_id: the task made from it; deleting the task keeps the note).
--   * user_templates (Q-62 a): the student's own templates — for now a weekly plan saved as a
--     template (its items by day of the week, title, minutes, course). Built-in templates live
--     in the code; applying any template writes ordinary rows (tasks, plan items, goals) after a
--     preview and the student's confirmation, with "undo".
--   Both tables are the STUDENT'S OWN CONTENT and follow the fixed pattern (P-17): owner +
--   content gate, NO staff policy (§34).
--
-- N-2: additive only (two new tables; the shared academic trigger is redefined with two more
-- entries, unchanged otherwise).
-- =============================================================================

create table public.quick_notes (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  body        text not null check (char_length(btrim(body)) between 1 and 2000 and char_length(body) <= 2000 and body !~ '[\x00-\x08\x0b-\x1f]'),
  task_id     uuid null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint quick_notes_task_fk foreign key (owner, task_id) references public.tasks (owner, id) on delete set null (task_id)
);
create index quick_notes_owner on public.quick_notes (owner, created_at desc);

-- a template's items: 1 to 200, each {"day": 0–6 (from the week start), "title": 1–200, "minutes": 5–720, "course": uuid or null}
create or replace function private.template_items_ok(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) between 1 and 200
     and coalesce((select bool_and(
           jsonb_typeof(e) = 'object'
           and (e ->> 'day') ~ '^[0-6]$'
           and char_length(btrim(coalesce(e ->> 'title', ''))) between 1 and 200
           and (e ->> 'minutes') ~ '^[0-9]{1,3}$' and (e ->> 'minutes')::int between 5 and 720
           and (e -> 'course' is null or jsonb_typeof(e -> 'course') = 'null'
                or (e ->> 'course') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
         from jsonb_array_elements(p) e), false);
$$;
revoke all on function private.template_items_ok(jsonb) from public, anon;
grant execute on function private.template_items_ok(jsonb) to authenticated;

create table public.user_templates (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  name        text not null check (char_length(name) between 1 and 80 and name = btrim(name) and name !~ '[\x00-\x1f]'),
  kind        text not null default 'week' check (kind in ('week')),
  items       jsonb not null check (private.template_items_ok(items)),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint user_templates_name_unique unique (owner, name)
);

-- The shared academic trigger (3A … 8A), extended with the two new tables. Same behaviour for the others.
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
                                  when 'quick_notes' then 2000 when 'user_templates' then 50 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger quick_notes_row before insert or update on public.quick_notes
  for each row execute function private.academic_row();
create trigger user_templates_row before insert or update on public.user_templates
  for each row execute function private.academic_row();
revoke all on function private.academic_row() from public, anon, authenticated;

alter table public.quick_notes    enable row level security;
alter table public.user_templates enable row level security;
revoke all on public.quick_notes, public.user_templates from anon, authenticated, public;

grant select, delete on public.quick_notes to authenticated;
grant insert (body, task_id) on public.quick_notes to authenticated;
grant update (body, task_id) on public.quick_notes to authenticated;
grant select, delete on public.user_templates to authenticated;
grant insert (name, kind, items) on public.user_templates to authenticated;
grant update (name, items) on public.user_templates to authenticated;

create policy quick_notes_read on public.quick_notes for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy quick_notes_insert on public.quick_notes for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy quick_notes_update on public.quick_notes for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy quick_notes_delete on public.quick_notes for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy user_templates_read on public.user_templates for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy user_templates_insert on public.user_templates for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy user_templates_update on public.user_templates for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy user_templates_delete on public.user_templates for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
