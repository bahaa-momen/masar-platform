-- =============================================================================
-- Phase 6B — the library: tags, favourites, links to courses / lectures / tasks / exams, and the
-- storage limit set by the owner (Q-41). Plan: docs/phase6-plan.md (6B); docs/decision-update-2026-11-14-phase6b.md.
--
--   * files.tags (at most 10, each 1–30 characters, no duplicates) and files.is_favorite.
--   * file_links: one file ↔ one course, lecture, task or exam (exactly one), the student's own on
--     both sides (composite keys), deleted with the file or with the record. Student content: the
--     fixed pattern (owner + content gate, no staff policy).
--   * Q-41: the limit per student is no longer fixed at 2 GB —
--       platform_settings.storage_quota_mb (the owner changes it any time; 2048 = 2 GB by default),
--       storage_quota_overrides (the owner gives one student another limit, with an optional reason;
--       no end date). Both only through owner-only functions, audited (old → new). Lowering a limit
--       never deletes anything: new uploads are refused until the student is under it again.
--     Staff see numbers only (space used, limit) — never file names or contents (§34).
--
-- N-2: additive only (new columns with defaults, a new table for links, a new admin table, new
-- functions; private.file_row / academic_row replaced with the same behaviour plus the above).
-- =============================================================================

-- ---------------------------------------------------------------- tags and favourites

create or replace function private.tags_ok(p_tags text[]) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(bool_and(char_length(t) between 1 and 30 and t = btrim(t) and t !~ '[\x00-\x1f]'), true)
     and count(*) = count(distinct lower(t))
    from unnest(p_tags) t;
$$;
revoke all on function private.tags_ok(text[]) from public, anon;
grant execute on function private.tags_ok(text[]) to authenticated;

alter table public.files
  add column tags        text[]  not null default '{}' check (cardinality(tags) <= 10 and private.tags_ok(tags)),
  add column is_favorite boolean not null default false;
grant update (tags, is_favorite) on public.files to authenticated;
create index files_owner_favorite on public.files (owner) where is_favorite;

-- ---------------------------------------------------------------- links

create table public.file_links (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  file_id     uuid not null,
  course_id   uuid null,
  lecture_id  uuid null,
  task_id     uuid null,
  exam_id     uuid null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  check (num_nonnulls(course_id, lecture_id, task_id, exam_id) = 1),
  constraint file_links_file_fk    foreign key (owner, file_id)    references public.files (owner, id)    on delete cascade,
  constraint file_links_course_fk  foreign key (owner, course_id)  references public.courses (owner, id)  on delete cascade,
  constraint file_links_lecture_fk foreign key (owner, lecture_id) references public.lectures (owner, id) on delete cascade,
  constraint file_links_task_fk    foreign key (owner, task_id)    references public.tasks (owner, id)    on delete cascade,
  constraint file_links_exam_fk    foreign key (owner, exam_id)    references public.exams (owner, id)    on delete cascade
);
-- the same link once
create unique index file_links_unique on public.file_links
  (file_id, coalesce(course_id, lecture_id, task_id, exam_id));
create index file_links_owner on public.file_links (owner);
create index file_links_course on public.file_links (course_id) where course_id is not null;
create index file_links_lecture on public.file_links (lecture_id) where lecture_id is not null;
create index file_links_task on public.file_links (task_id) where task_id is not null;
create index file_links_exam on public.file_links (exam_id) where exam_id is not null;

-- The shared academic trigger (3A … 6A), extended with file_links. Same behaviour for the others.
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
                                  when 'library_folders' then 2000 when 'files' then 10000
                                  when 'file_links' then 30000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function private.academic_row() from public, anon, authenticated;

create trigger file_links_row before insert or update on public.file_links
  for each row execute function private.academic_row();

alter table public.file_links enable row level security;
revoke all on public.file_links from anon, authenticated, public;
grant select, delete on public.file_links to authenticated;
grant insert (file_id, course_id, lecture_id, task_id, exam_id) on public.file_links to authenticated;

create policy file_links_read on public.file_links for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy file_links_insert on public.file_links for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy file_links_update on public.file_links for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy file_links_delete on public.file_links for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- ---------------------------------------------------------------- Q-41: the storage limit

alter table public.platform_settings
  add column storage_quota_mb integer not null default 2048 check (storage_quota_mb between 512 and 51200);

-- One student's own limit, set by the owner (account data, not academic content). No policy: only
-- the functions below read or write it.
create table public.storage_quota_overrides (
  student_id uuid primary key references public.profiles (id) on delete cascade,
  quota_mb   integer not null check (quota_mb between 512 and 51200),
  reason     text not null default '' check (char_length(reason) <= 300),
  set_by     uuid null references auth.users (id) on delete set null,
  set_at     timestamptz not null default now()
);
alter table public.storage_quota_overrides enable row level security;
revoke all on public.storage_quota_overrides from anon, authenticated, public;

-- The limit that applies to a student, in bytes: her own if the owner set one, otherwise the general one.
create or replace function private.storage_quota_bytes(p_student uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select o.quota_mb from public.storage_quota_overrides o where o.student_id = p_student),
                  (select s.storage_quota_mb from public.platform_settings s where s.id = 1),
                  2048)::bigint * 1048576;
$$;
revoke all on function private.storage_quota_bytes(uuid) from public, anon;
-- (the files trigger runs as the student; the private schema is not exposed by the API)
grant execute on function private.storage_quota_bytes(uuid) to authenticated;

-- 6A's file rule with the limit read from the settings (was a fixed 2 GB). Same checks otherwise.
create or replace function private.file_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_used bigint;
begin
  if tg_op = 'INSERT' then
    new.storage_path := new.owner::text || '/' || new.id::text;
    if new.status <> 'uploading' then
      raise exception 'invalid:status' using errcode = '22023';
    end if;
  else
    if new.storage_path is distinct from old.storage_path or new.mime_type is distinct from old.mime_type then
      raise exception 'invalid:immutable' using errcode = '22023';
    end if;
    -- (status and size are not in the student's UPDATE grant: only files_finalize changes them)
    if new.status is distinct from old.status and not (old.status = 'uploading' and new.status = 'ready') then
      raise exception 'invalid:status' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' or new.size_bytes > old.size_bytes then
    perform pg_advisory_xact_lock(hashtextextended('library:' || new.owner::text, 0));
    select coalesce(sum(f.size_bytes), 0) into v_used from public.files f where f.owner = new.owner and f.id <> new.id;
    if v_used + new.size_bytes > private.storage_quota_bytes(new.owner) then
      raise exception 'limit:storage' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.file_row() from public, anon, authenticated;

-- The student's own limit (for her space bar).
create or replace function public.my_storage_quota() returns bigint
language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then null else private.storage_quota_bytes(auth.uid()) end;
$$;
revoke all on function public.my_storage_quota() from public, anon;
grant execute on function public.my_storage_quota() to authenticated;

-- Owner: the general limit.
create or replace function public.admin_storage_settings() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('settings.manage');
  return jsonb_build_object('storage_quota_mb', (select storage_quota_mb from public.platform_settings where id = 1));
end $$;

create or replace function public.admin_storage_default_set(p_mb integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('settings.manage');
  v_old integer;
begin
  if p_mb is null or p_mb < 512 or p_mb > 51200 then raise exception 'invalid:storageQuota' using errcode = '22023'; end if;
  select storage_quota_mb into v_old from public.platform_settings where id = 1 for update;
  update public.platform_settings set storage_quota_mb = p_mb, updated_at = now(), updated_by = v_actor where id = 1;
  perform private.audit(v_actor, 'settings.storage_quota', 'settings', 'platform',
    jsonb_build_object('storage_quota_mb', v_old), jsonb_build_object('storage_quota_mb', p_mb));
end $$;

-- Staff with users.view: one student's space as numbers only (used, limit, her own limit if any).
create or replace function public.admin_student_storage(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  o public.storage_quota_overrides;
begin
  perform private.require('users.view');
  if not exists (select 1 from public.profiles where id = p_student)
     or exists (select 1 from public.staff_members where user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into o from public.storage_quota_overrides where student_id = p_student;
  return jsonb_build_object(
    'used_bytes', (select coalesce(sum(size_bytes), 0) from public.files where owner = p_student),
    'quota_bytes', private.storage_quota_bytes(p_student),
    'default_mb', (select storage_quota_mb from public.platform_settings where id = 1),
    'custom_mb', o.quota_mb,
    'reason', o.reason);
end $$;

-- Owner: one student's own limit (p_mb null = back to the general limit).
create or replace function public.admin_student_quota_set(p_student uuid, p_mb integer, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('settings.manage');
  o public.storage_quota_overrides;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not exists (select 1 from public.profiles where id = p_student)
     or exists (select 1 from public.staff_members where user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_mb is not null and (p_mb < 512 or p_mb > 51200) then raise exception 'invalid:storageQuota' using errcode = '22023'; end if;
  if char_length(v_reason) > 300 then raise exception 'invalid:reason' using errcode = '22023'; end if;
  select * into o from public.storage_quota_overrides where student_id = p_student for update;
  if p_mb is null then
    delete from public.storage_quota_overrides where student_id = p_student;
  else
    insert into public.storage_quota_overrides (student_id, quota_mb, reason, set_by, set_at)
    values (p_student, p_mb, v_reason, v_actor, now())
    on conflict (student_id) do update set quota_mb = excluded.quota_mb, reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  perform private.audit(v_actor, 'student.storage_quota', 'student', p_student::text,
    jsonb_build_object('quota_mb', o.quota_mb, 'reason', o.reason),
    jsonb_build_object('quota_mb', p_mb, 'reason', case when p_mb is null then null else v_reason end));
end $$;

revoke all on function public.admin_storage_settings(), public.admin_storage_default_set(integer),
  public.admin_student_storage(uuid), public.admin_student_quota_set(uuid, integer, text) from public, anon;
grant execute on function public.admin_storage_settings(), public.admin_storage_default_set(integer),
  public.admin_student_storage(uuid), public.admin_student_quota_set(uuid, integer, text) to authenticated;
