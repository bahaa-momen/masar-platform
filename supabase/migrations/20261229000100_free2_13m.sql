-- =============================================================================
-- Phase 13M-1 — the free plan, version 2 (owner, 2026-11-30 07:15–07:30; plan «اعتمد» 07:30).
--   * A free student keeps at most N running courses in her current semester (default 4; the owner
--     changes N in «الخطط والأسعار»). Running = not archived, «in progress», in the current semester;
--     past semesters and archived courses do not count. She alone chooses which N stay running
--     (by archiving the others). Archived courses stay readable — on the free plan nothing linked to an
--     archived course can be added or changed, and while she is above N nothing linked to a running
--     course either, until she archives down to N. Nothing is deleted. (Enforced in academic_row, the
--     trigger every academic table shares.)
--   * Every new sign-up gets 14 days of the paid plan in full (the 13B trial: on, 14 days), then free.
--   * The owner can switch the free plan off: it stops 3 days after the switch (a warning in the
--     students' app meanwhile); then a student without paid time reads only (M-3) — nothing deleted.
--     Switching it on again is immediate.
--   * Per student: the owner may allow the free plan to one student while it is off, or withdraw it
--     from one student while it is on (free_overrides, audited).
-- N-2: additive (settings columns, one table, functions redefined).
-- =============================================================================

alter table public.platform_settings
  add column if not exists free_course_limit smallint not null default 4 check (free_course_limit between 1 and 20),
  add column if not exists free_enabled boolean not null default true,
  add column if not exists free_off_at timestamptz null;

-- the owner's decision: 14 full days for every new sign-up
update public.platform_settings set trial_enabled = true, trial_days = 14 where id = 1;

create table if not exists public.free_overrides (
  student_id uuid primary key references public.profiles (id) on delete cascade,
  allowed    boolean not null,
  note       text not null default '' check (char_length(note) <= 300),
  set_by     uuid null references public.profiles (id) on delete set null,
  set_at     timestamptz not null default now()
);
alter table public.free_overrides enable row level security;
-- no policies: read and written only through the functions below
revoke all on public.free_overrides from anon, authenticated;

-- ---------------------------------------------------------------- the state

-- Is the free plan open (to everyone) right now?
create or replace function private.free_on() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.free_enabled and (s.free_off_at is null or now() < s.free_off_at) from public.platform_settings s where s.id = 1), true);
$$;
revoke all on function private.free_on() from public, anon;
grant execute on function private.free_on() to authenticated;

-- Is the free plan open to this student (her own setting first)?
create or replace function private.free_for(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select o.allowed from public.free_overrides o where o.student_id = p_uid), private.free_on());
$$;
revoke all on function private.free_for(uuid) from public, anon, authenticated;

-- 13L's state, with 'read_only' for a student without paid time when the free plan is not open to her.
create or replace function private.access_state(p_uid uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  pr public.profiles;
  sb public.subscriptions;
  v_staff boolean;
begin
  select * into pr from public.profiles where id = p_uid;
  if not found then return 'none'; end if;
  if pr.status = 'suspended' then return 'suspended'; end if;
  v_staff := exists (select 1 from public.staff_members m where m.user_id = p_uid);
  select * into sb from public.subscriptions
   where student_id = p_uid and status <> 'deactivated'
   order by created_at desc limit 1;
  if not found then
    if not v_staff then return case when private.free_for(p_uid) then 'free' else 'read_only' end; end if;
    if exists (select 1 from public.subscriptions where student_id = p_uid) then return 'deactivated'; end if;
    return 'pending';
  end if;
  if sb.status = 'suspended' then return 'suspended'; end if;
  if sb.status = 'pending' or sb.expires_at is null then
    if v_staff then return 'pending'; end if;
    return case when private.free_for(p_uid) then 'free' else 'read_only' end;
  end if;
  if now() < sb.expires_at then return 'active'; end if;
  if not v_staff then return case when private.free_for(p_uid) then 'free' else 'read_only' end; end if;
  if now() < sb.expires_at + interval '72 hours' then return 'read_only'; end if;
  return 'locked';
end $$;

-- ---------------------------------------------------------------- the course limit

-- Her running courses in the current semester (archived, finished or past ones do not count).
create or replace function private.running_courses(p_uid uuid) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::int from public.courses c join public.semesters s on s.owner = c.owner and s.id = c.semester_id
   where c.owner = p_uid and c.archived_at is null and c.status = 'in_progress' and s.is_current;
$$;
revoke all on function private.running_courses(uuid) from public, anon;
grant execute on function private.running_courses(uuid) to authenticated;

create or replace function private.free_course_limit() returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.free_course_limit from public.platform_settings s where s.id = 1), 4)::int;
$$;
revoke all on function private.free_course_limit() from public, anon;
grant execute on function private.free_course_limit() to authenticated;

-- Is this course one of her running ones?
create or replace function private.course_running(p_course uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.courses c join public.semesters s on s.owner = c.owner and s.id = c.semester_id
                  where c.id = p_course and c.archived_at is null and c.status = 'in_progress' and s.is_current);
$$;
revoke all on function private.course_running(uuid) from public, anon;
grant execute on function private.course_running(uuid) to authenticated;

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
                                  when 'study_rhythm' then 1 when 'lecture_reviews' then 30000 end;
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

-- ---------------------------------------------------------------- her counters (13L + courses + the switch)

create or replace function public.my_limits() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_free boolean;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.platform_settings where id = 1;
  v_free := private.is_free(v_uid);
  return jsonb_build_object(
    'tier', case when v_free then 'free' when private.access_state(v_uid) = 'read_only' then 'closed' else 'paid' end,
    'storage_used', (select coalesce(sum(f.size_bytes), 0)::bigint from public.files f where f.owner = v_uid),
    'storage_quota', private.storage_quota_bytes(v_uid),
    'file_max', private.file_max_bytes(v_uid),
    'ai_enabled', s.ai_enabled,
    'ai_used', case when v_free then private.ai_uses_month(v_uid) end,
    'ai_limit', case when v_free then s.free_ai_uses end,
    'ai_resets_at', (private.ai_month_start() at time zone 'Asia/Hebron' + interval '1 month') at time zone 'Asia/Hebron',
    'courses_running', private.running_courses(v_uid),
    'courses_limit', case when v_free then s.free_course_limit end,
    -- the free plan stops at this time (the owner switched it off; a warning meanwhile)
    'free_ends_at', case when v_free and s.free_off_at is not null and not exists (select 1 from public.free_overrides o where o.student_id = v_uid and o.allowed) then s.free_off_at end);
end $$;
revoke all on function public.my_limits() from public, anon;
grant execute on function public.my_limits() to authenticated;

-- ---------------------------------------------------------------- the owner's settings

create or replace function public.admin_free_get() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
begin
  perform private.require('pricing.manage');
  select * into s from public.platform_settings where id = 1;
  return jsonb_build_object('storage_mb', s.free_storage_mb, 'file_mb', s.free_file_mb, 'ai_uses', s.free_ai_uses,
    'course_limit', s.free_course_limit, 'enabled', s.free_enabled, 'off_at', s.free_off_at, 'on_now', private.free_on(),
    'students', (select count(*) from public.profiles p where p.deleted_at is null and private.access_state(p.id) = 'free'));
end $$;

-- 13L's save + the course limit (the old 3-argument form stays for the old screen).
create or replace function public.admin_free_save(p_storage_mb integer, p_file_mb integer, p_ai_uses integer, p_course_limit integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
begin
  if p_storage_mb is null or p_storage_mb not between 50 and 5120 then raise exception 'invalid:storage' using errcode = '22023'; end if;
  if p_file_mb is null or p_file_mb not between 1 and 50 then raise exception 'invalid:file' using errcode = '22023'; end if;
  if p_file_mb > p_storage_mb then raise exception 'invalid:file' using errcode = '22023'; end if;
  if p_ai_uses is null or p_ai_uses not between 0 and 100 then raise exception 'invalid:ai' using errcode = '22023'; end if;
  if p_course_limit is null or p_course_limit not between 1 and 20 then raise exception 'invalid:courses' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1 for update;
  update public.platform_settings set free_storage_mb = p_storage_mb, free_file_mb = p_file_mb, free_ai_uses = p_ai_uses,
         free_course_limit = p_course_limit where id = 1;
  perform private.audit(v_actor, 'settings.free', 'settings', 'free',
    jsonb_build_object('storage_mb', s.free_storage_mb, 'file_mb', s.free_file_mb, 'ai_uses', s.free_ai_uses, 'course_limit', s.free_course_limit),
    jsonb_build_object('storage_mb', p_storage_mb, 'file_mb', p_file_mb, 'ai_uses', p_ai_uses, 'course_limit', p_course_limit));
end $$;
revoke all on function public.admin_free_save(integer, integer, integer, integer) from public, anon;
grant execute on function public.admin_free_save(integer, integer, integer, integer) to authenticated;

-- Switch the free plan off (it stops in 3 days) or on (at once). Only the owner's pricing permission.
create or replace function public.admin_free_switch(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
  v_off timestamptz;
begin
  if p_on is null then raise exception 'invalid:on' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1 for update;
  if p_on then
    update public.platform_settings set free_enabled = true, free_off_at = null where id = 1;
  else
    v_off := coalesce(s.free_off_at, now() + interval '3 days');
    update public.platform_settings set free_off_at = v_off where id = 1;
  end if;
  perform private.audit(v_actor, 'settings.free_switch', 'settings', 'free',
    jsonb_build_object('enabled', s.free_enabled, 'off_at', s.free_off_at),
    jsonb_build_object('enabled', true, 'off_at', case when p_on then null else v_off end));
  return jsonb_build_object('on', p_on, 'off_at', case when p_on then null else v_off end);
end $$;
revoke all on function public.admin_free_switch(boolean) from public, anon;
grant execute on function public.admin_free_switch(boolean) to authenticated;

-- One student: allow the free plan (true), withdraw it (false), or follow the platform (null).
create or replace function public.admin_free_student(p_student uuid, p_allowed boolean, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  v_old boolean;
begin
  if not exists (select 1 from public.profiles p where p.id = p_student and p.deleted_at is null)
     or exists (select 1 from public.staff_members m where m.user_id = p_student) then
    raise exception 'notFound:student' using errcode = 'P0002';
  end if;
  select allowed into v_old from public.free_overrides where student_id = p_student;
  if p_allowed is null then
    delete from public.free_overrides where student_id = p_student;
  else
    insert into public.free_overrides (student_id, allowed, note, set_by) values (p_student, p_allowed, left(btrim(coalesce(p_note, '')), 300), v_actor)
      on conflict (student_id) do update set allowed = excluded.allowed, note = excluded.note, set_by = excluded.set_by, set_at = now();
  end if;
  perform private.audit(v_actor, 'student.free', 'student', p_student::text,
    jsonb_build_object('allowed', v_old), jsonb_build_object('allowed', p_allowed, 'note', p_note));
end $$;
revoke all on function public.admin_free_student(uuid, boolean, text) from public, anon;
grant execute on function public.admin_free_student(uuid, boolean, text) to authenticated;

create or replace function public.admin_free_student_get(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('subscriptions.manage');
  return jsonb_build_object('allowed', (select o.allowed from public.free_overrides o where o.student_id = p_student),
    'state', private.access_state(p_student), 'courses_running', private.running_courses(p_student));
end $$;
revoke all on function public.admin_free_student_get(uuid) from public, anon;
grant execute on function public.admin_free_student_get(uuid) to authenticated;

-- ---------------------------------------------------------------- the website: the course limit + whether the free plan is open

create or replace function public.public_pricing() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'ai_enabled', s.ai_enabled,
    'trial_enabled', s.trial_enabled,
    'trial_days', s.trial_days,
    'free', jsonb_build_object('storage_mb', s.free_storage_mb, 'file_mb', s.free_file_mb, 'ai_uses', s.free_ai_uses,
                               'paid_storage_mb', s.storage_quota_mb,
                               'courses', s.free_course_limit, 'on', private.free_on()),
    'plans', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'price', p.price, 'currency', p.currency,
        'duration_days', p.duration_days, 'includes_ai', p.includes_ai,
        'available', (s.ai_enabled or not p.includes_ai)) order by p.sort, p.price, p.created_at)
      from public.plans p where p.visible), '[]'::jsonb),
    'popular_plan_id', (
      select c.plan_id from (
        select sub.plan_id, count(*) n, rank() over (order by count(*) desc) rk
          from public.subscriptions sub join public.plans pl on pl.id = sub.plan_id and pl.visible
         where sub.status = 'active' and not sub.trial and sub.expires_at > now()
         group by sub.plan_id) c
       where c.rk = 1 and c.n >= 5
         and (select count(*) from (select sub2.plan_id from public.subscriptions sub2 join public.plans pl2 on pl2.id = sub2.plan_id and pl2.visible
                                     where sub2.status = 'active' and not sub2.trial and sub2.expires_at > now()
                                     group by sub2.plan_id having count(*) = c.n) t) = 1))
  from public.platform_settings s where s.id = 1;
$$;
revoke all on function public.public_pricing() from public;
grant execute on function public.public_pricing() to anon, authenticated;
