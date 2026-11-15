-- =============================================================================
-- Phase 9A — search inside the content of the student's files (plan docs/phase9-plan.md §9A;
-- Q-60 b, Q-68 a, Q-69 a).
--
--   * file_texts: one row per library file whose text could be read. The text is extracted IN THE
--     STUDENT'S BROWSER (PDF with a text layer, plain text / Markdown / CSV, Word .docx, PowerPoint
--     .pptx) — no server and no outside service reads the file. `pages` holds the text of each page
--     (a slide for .pptx; one page for the other kinds); `folded_all` is written by the database
--     only (the same folding as the in-browser search: diacritics and tatweel out, alef / ta marbuta
--     / alef maqsura forms unified, lower case) and is what the trigram index searches.
--     status: ok (text found), empty (no text layer — a scan, images only), failed (could not be
--     read: damaged, password-protected…). Files of other kinds get no row.
--     The STUDENT'S OWN CONTENT, fixed pattern (P-17): owner + content gate, no staff policy.
--     Deleting the file deletes its text (foreign key, on delete cascade).
--   * file_text_search(q): every word of q (at least one of 3+ letters) must be on the page;
--     returns the matching pages (at most 50) with the page text, exact-phrase pages first.
--     SECURITY INVOKER: the same RLS decides what it can read.
--
-- N-2: additive only (one new table, three new functions, pg_trgm in the extensions schema;
-- the shared academic trigger is redefined with one more entry).
-- =============================================================================

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

-- The search folding (product/library/shared.ts → fold): lower case, NFKD, Arabic diacritics and
-- tatweel removed, آ أ إ → ا, ة → ه, ى → ي.
create or replace function private.fold(p text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select translate(regexp_replace(normalize(lower(coalesce(p, '')), NFKD), '[ً-ٰٟـ]', '', 'g'),
                   U&'\0622\0623\0625\0629\0649', U&'\0627\0627\0627\0647\064A');
$$;
revoke all on function private.fold(text) from public, anon;
grant execute on function private.fold(text) to authenticated;

-- 1 to 2000 pages of at most 20 000 characters, 1 000 000 in all; no null page.
create or replace function private.pages_ok(p text[]) returns boolean
language sql immutable set search_path = '' as $$
  select cardinality(p) <= 2000 and array_position(p, null) is null
     and coalesce((select bool_and(char_length(x) <= 20000) from unnest(p) x), true)
     and coalesce((select sum(char_length(x)) from unnest(p) x), 0) <= 1000000;
$$;
revoke all on function private.pages_ok(text[]) from public, anon;
grant execute on function private.pages_ok(text[]) to authenticated;

create table public.file_texts (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  file_id     uuid not null,
  status      text not null check (status in ('ok','empty','failed')),
  extractor   text not null check (extractor in ('pdf','text','docx','pptx')),
  pages       text[] not null default '{}' check (private.pages_ok(pages)),
  -- pages in the document itself (more than stored when truncated)
  page_count  integer not null default 0 check (page_count between 0 and 100000),
  truncated   boolean not null default false,
  folded_all  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint file_texts_file_unique unique (owner, file_id),
  constraint file_texts_file_fk foreign key (owner, file_id) references public.files (owner, id) on delete cascade,
  constraint file_texts_status_pages check ((status = 'ok') = (cardinality(pages) > 0))
);

-- the search index: written by the database only
create or replace function private.file_texts_fold() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.folded_all := private.fold(array_to_string(new.pages, E'\n'));
  return new;
end $$;
revoke all on function private.file_texts_fold() from public, anon, authenticated;
create trigger file_texts_fold before insert or update on public.file_texts
  for each row execute function private.file_texts_fold();

do $$
declare s text;
begin
  select n.nspname into s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  execute format('create index file_texts_trgm on public.file_texts using gin (folded_all %I.gin_trgm_ops)', s);
end $$;

-- The shared academic trigger (3A … 8C), extended with the new table. Same behaviour for the others.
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
                                  when 'file_texts' then 10000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger file_texts_row before insert or update on public.file_texts
  for each row execute function private.academic_row();
revoke all on function private.academic_row() from public, anon, authenticated;

alter table public.file_texts enable row level security;
revoke all on public.file_texts from anon, authenticated, public;
grant select, delete on public.file_texts to authenticated;
grant insert (file_id, status, extractor, pages, page_count, truncated) on public.file_texts to authenticated;
grant update (status, extractor, pages, page_count, truncated) on public.file_texts to authenticated;

create policy file_texts_read on public.file_texts for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy file_texts_insert on public.file_texts for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy file_texts_update on public.file_texts for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy file_texts_delete on public.file_texts for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- ---------------------------------------------------------------- the search
create or replace function public.file_text_search(p_q text, p_limit integer default 30)
returns table (r_file uuid, r_page integer, r_body text, r_exact boolean)
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_q     text := btrim(regexp_replace(private.fold(left(coalesce(p_q, ''), 200)), '\s+', ' ', 'g'));
  v_words text[];
  v_pats  text[];
  v_main  text;
  v_exact text;
  esc     constant text := '\';
begin
  select array_agg(w order by char_length(w) desc) into v_words
    from (select distinct w from regexp_split_to_table(v_q, ' ') w where w <> '' limit 8) s;
  if v_words is null or char_length(v_words[1]) < 3 then return; end if;
  v_pats  := array(select '%' || replace(replace(replace(w, esc, esc || esc), '%', esc || '%'), '_', esc || '_') || '%' from unnest(v_words) w);
  v_main  := v_pats[1];
  v_exact := '%' || replace(replace(replace(v_q, esc, esc || esc), '%', esc || '%'), '_', esc || '_') || '%';
  return query
    select t.file_id, p.n::integer, p.body, private.fold(p.body) like v_exact
      from public.file_texts t
      cross join lateral unnest(t.pages) with ordinality as p(body, n)
     where t.owner = auth.uid() and t.status = 'ok'
       and t.folded_all like v_main and t.folded_all like all (v_pats)
       and private.fold(p.body) like all (v_pats)
     order by 4 desc, t.updated_at desc, 2
     limit least(greatest(coalesce(p_limit, 30), 1), 50);
end $$;
revoke all on function public.file_text_search(text, integer) from public, anon;
grant execute on function public.file_text_search(text, integer) to authenticated;
