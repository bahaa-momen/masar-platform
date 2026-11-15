-- =============================================================================
-- Phase 9D — the assistant's conversations (plan docs/phase9-plan.md §9D; Q-71 a: kept in her
-- account, she deletes them, the last 200 conversations are kept; C-7 a: a file only when she
-- attaches it to a message).
--
--   * ai_conversations: a title (from her first message) — her OWN CONTENT, fixed pattern (P-17).
--   * ai_messages: her messages and the assistant's answers. `sources` = what an answer cites
--     (her own records and file pages), `actions` = what it suggests adding (she adds each one
--     with a button; nothing is added by the assistant). Written by the AI Edge Function WITH HER
--     TOKEN, so the same RLS applies (and read-only / locked write nothing).
--   * Q-71: when a 201st conversation is started, her oldest one (with its messages) is removed.
--
-- N-2: additive only (two tables, one trigger function; the shared academic trigger is redefined
-- with two more entries).
-- =============================================================================

create table public.ai_conversations (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  title       text not null check (char_length(btrim(title)) between 1 and 120 and char_length(title) <= 120),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id)
);
create index ai_conversations_owner on public.ai_conversations (owner, updated_at desc);

create table public.ai_messages (
  id              uuid primary key default gen_random_uuid(),
  owner           uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  conversation_id uuid not null,
  role            text not null check (role in ('user','assistant')),
  body            text not null check (char_length(btrim(body)) between 1 and 12000 and char_length(body) <= 12000),
  file_id         uuid null,
  from_page       integer null check (from_page between 1 and 100000),
  to_page         integer null check (to_page between 1 and 100000),
  sources         jsonb not null default '[]' check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) <= 30 and pg_column_size(sources) <= 20000),
  actions         jsonb not null default '[]' check (jsonb_typeof(actions) = 'array' and jsonb_array_length(actions) <= 12 and pg_column_size(actions) <= 20000),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (owner, id),
  constraint messages_user_short check (role = 'assistant' or char_length(body) <= 2000),
  constraint messages_pages check (from_page is null or to_page is null or from_page <= to_page),
  constraint messages_conversation_fk foreign key (owner, conversation_id) references public.ai_conversations (owner, id) on delete cascade,
  constraint messages_file_fk foreign key (owner, file_id) references public.files (owner, id) on delete set null (file_id)
);
create index ai_messages_conversation on public.ai_messages (conversation_id, created_at);

-- The shared academic trigger (3A … 9C), extended with the new tables. Same behaviour for the others.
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
                                  when 'ai_conversations' then 1000 when 'ai_messages' then 40000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger ai_conversations_row before insert or update on public.ai_conversations
  for each row execute function private.academic_row();
create trigger ai_messages_row before insert or update on public.ai_messages
  for each row execute function private.academic_row();
revoke all on function private.academic_row() from public, anon, authenticated;

-- Q-71 a: the last 200 conversations are kept (the oldest goes, with its messages).
create or replace function private.ai_conversations_keep() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.ai_conversations c
   where c.owner = new.owner and c.id in (
     select x.id from public.ai_conversations x where x.owner = new.owner order by x.updated_at desc, x.created_at desc offset 200);
  return null;
end $$;
revoke all on function private.ai_conversations_keep() from public, anon, authenticated;
create trigger ai_conversations_keep after insert on public.ai_conversations
  for each row execute function private.ai_conversations_keep();

-- A new message moves its conversation to the top.
create or replace function private.ai_messages_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.ai_conversations set updated_at = now() where owner = new.owner and id = new.conversation_id;
  return null;
end $$;
revoke all on function private.ai_messages_touch() from public, anon, authenticated;
create trigger ai_messages_touch after insert on public.ai_messages
  for each row execute function private.ai_messages_touch();

alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
revoke all on public.ai_conversations, public.ai_messages from anon, authenticated, public;
grant select, delete on public.ai_conversations, public.ai_messages to authenticated;
grant insert (title) on public.ai_conversations to authenticated;
grant update (title) on public.ai_conversations to authenticated;
grant insert (conversation_id, role, body, file_id, from_page, to_page, sources, actions) on public.ai_messages to authenticated;

create policy ai_conversations_read on public.ai_conversations for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy ai_conversations_insert on public.ai_conversations for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy ai_conversations_update on public.ai_conversations for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy ai_conversations_delete on public.ai_conversations for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy ai_messages_read on public.ai_messages for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy ai_messages_insert on public.ai_messages for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy ai_messages_update on public.ai_messages for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy ai_messages_delete on public.ai_messages for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
