-- =============================================================================
-- Phase 14 batch 3 (plan claude/خطة-الدفعة3.md; decisions B3-1 … B3-6, owner 2026-12-01):
--   14H  mind_maps       — a mind map of a lecture or of her files, drawn by the assistant (B3-2 a).
--   B3   notebook_pages  — her notebook: pages of notes per course / lecture, pictures from her own
--                          files (B3-4 a), free for everyone (B3-6 a); the assistant reads a page only
--                          when she presses «use my notes» (B3-3 b, the Edge Function, with her token).
--   14J  uni_links       — her university links (portal, mail, LMS, a teacher's page), general or per course.
--   14K  ai_feedback     — 👍/👎 under an answer with an optional reason (B3-5 a): NO content, only the
--                          feature, the id of what was rated, the vote and the reason. The owner sees
--                          numbers only (admin_ai_feedback, reports.view).
-- All four are HER OWN rows (P-17 pattern): read while she may read, written while she may write, staff
-- never (D-05). N-2: additive only (four tables, their entries in the shared trigger, one function).
-- =============================================================================

create table public.mind_maps (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  course_id   uuid null,
  lecture_id  uuid null,
  title       text not null check (char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200),
  tree        jsonb not null check (jsonb_typeof(tree) = 'object' and char_length(tree::text) <= 20000),
  sources     jsonb not null default '[]'::jsonb check (jsonb_typeof(sources) = 'array' and char_length(sources::text) <= 4000),
  model       text null check (model is null or char_length(model) between 1 and 80),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint mind_maps_course_fk foreign key (owner, course_id) references public.courses (owner, id) on delete set null (course_id),
  constraint mind_maps_lecture_fk foreign key (owner, lecture_id) references public.lectures (owner, id) on delete set null (lecture_id)
);
create index mind_maps_owner on public.mind_maps (owner, lecture_id, updated_at desc);

create table public.notebook_pages (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  course_id   uuid null,
  lecture_id  uuid null,
  title       text not null check (char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200),
  body        text not null default '' check (char_length(body) <= 100000),
  pinned      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint notebook_course_fk foreign key (owner, course_id) references public.courses (owner, id) on delete set null (course_id),
  constraint notebook_lecture_fk foreign key (owner, lecture_id) references public.lectures (owner, id) on delete set null (lecture_id)
);
create index notebook_pages_owner on public.notebook_pages (owner, course_id, updated_at desc);

create table public.uni_links (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  course_id   uuid null,
  title       text not null check (char_length(btrim(title)) between 1 and 80 and char_length(title) <= 80),
  url         text not null check (char_length(url) <= 500 and url ~ '^https?://[^[:space:]<>"]+$'),
  kind        text not null default 'other' check (kind in ('portal','email','lms','drive','meet','teacher','other')),
  position    smallint not null default 0 check (position between 0 and 999),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint uni_links_course_fk foreign key (owner, course_id) references public.courses (owner, id) on delete cascade
);
create index uni_links_owner on public.uni_links (owner, course_id, position);

create table public.ai_feedback (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  feature     text not null check (feature in ('chat','guide','exam','grade','photo','plan','mindmap','summary','cards','questions')),
  -- the id of what was rated (a message, a guide …) — never its content
  target      text not null check (char_length(target) between 1 and 80 and target ~ '^[A-Za-z0-9:_-]+$'),
  rating      smallint not null check (rating in (-1, 1)),
  reason      text null check (reason is null or reason in ('wrong','unclear','long','short','other')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  unique (owner, feature, target),
  constraint ai_feedback_reason check (rating = -1 or reason is null)
);
create index ai_feedback_time on public.ai_feedback (created_at);

-- The shared academic trigger (as in 14D), with the four new tables and their limits. Same behaviour for the others.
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
                                  when 'mock_exams' then 500
                                  when 'mind_maps' then 1000 when 'notebook_pages' then 3000 when 'uni_links' then 200 when 'ai_feedback' then 20000 end;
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

create trigger mind_maps_row before insert or update on public.mind_maps for each row execute function private.academic_row();
create trigger notebook_pages_row before insert or update on public.notebook_pages for each row execute function private.academic_row();
create trigger uni_links_row before insert or update on public.uni_links for each row execute function private.academic_row();
create trigger ai_feedback_row before insert or update on public.ai_feedback for each row execute function private.academic_row();

alter table public.mind_maps enable row level security;
alter table public.notebook_pages enable row level security;
alter table public.uni_links enable row level security;
alter table public.ai_feedback enable row level security;
revoke all on public.mind_maps, public.notebook_pages, public.uni_links, public.ai_feedback from anon, authenticated, public;
grant select, delete on public.mind_maps, public.notebook_pages, public.uni_links, public.ai_feedback to authenticated;
grant insert (course_id, lecture_id, title, tree, sources, model) on public.mind_maps to authenticated;
grant update (title, tree) on public.mind_maps to authenticated;
grant insert (course_id, lecture_id, title, body, pinned) on public.notebook_pages to authenticated;
grant update (course_id, lecture_id, title, body, pinned) on public.notebook_pages to authenticated;
grant insert (course_id, title, url, kind, position) on public.uni_links to authenticated;
grant update (course_id, title, url, kind, position) on public.uni_links to authenticated;
grant insert (feature, target, rating, reason) on public.ai_feedback to authenticated;
grant update (rating, reason) on public.ai_feedback to authenticated;

create policy mind_maps_read on public.mind_maps for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy mind_maps_insert on public.mind_maps for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy mind_maps_update on public.mind_maps for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy mind_maps_delete on public.mind_maps for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
create policy notebook_pages_read on public.notebook_pages for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy notebook_pages_insert on public.notebook_pages for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy notebook_pages_update on public.notebook_pages for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy notebook_pages_delete on public.notebook_pages for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
create policy uni_links_read on public.uni_links for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy uni_links_insert on public.uni_links for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy uni_links_update on public.uni_links for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy uni_links_delete on public.uni_links for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
create policy ai_feedback_read on public.ai_feedback for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy ai_feedback_insert on public.ai_feedback for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy ai_feedback_update on public.ai_feedback for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy ai_feedback_delete on public.ai_feedback for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- 14K: the owner's view of the assistant's quality — numbers only (per feature: 👍, 👎, the reasons), never a row.
create or replace function public.admin_ai_feedback(p_days integer default 30)
returns table (feature text, up integer, down integer, reasons jsonb)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('reports.view');
  if p_days is null or p_days not between 1 and 365 then raise exception 'invalid:days' using errcode = '22023'; end if;
  return query
    select f.feature,
           count(*) filter (where f.rating = 1)::integer,
           count(*) filter (where f.rating = -1)::integer,
           coalesce((select jsonb_object_agg(r.reason, r.n) from (
              select g.reason, count(*)::integer as n from public.ai_feedback g
               where g.feature = f.feature and g.rating = -1 and g.reason is not null and g.updated_at >= now() - make_interval(days => p_days)
               group by g.reason) r), '{}'::jsonb)
      from public.ai_feedback f
     where f.updated_at >= now() - make_interval(days => p_days)
     group by f.feature
     order by count(*) desc;
end $$;
revoke all on function public.admin_ai_feedback(integer) from public, anon;
grant execute on function public.admin_ai_feedback(integer) to authenticated;
