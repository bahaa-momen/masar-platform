-- =============================================================================
-- Phase 6C — the official public library (Q-42; plan: docs/phase6c-plan.md; Q-43 … Q-47, all (a)).
--
--   * public_library_items: ONE library for the whole platform. Only staff holding the new
--     permission `library.manage` (Q-43 a: the owner holds it, and may grant it to admins and
--     supervisors) add, edit, publish / hide and delete — always at AAL2 and always through the
--     admin_library_* functions below, which write the audit entry in the same transaction.
--     Every subscriber who may read her content (active or read-only, D-04) sees the PUBLISHED
--     items of every university (Q-47 a; the app filters by university). Drafts stay with staff.
--   * The objects live in a second private bucket `public-library` at `items/{item id}`: read by a
--     subscriber only for a published item (through 5-minute signed links), uploaded only where an
--     'uploading' item says, deleted only by staff with the permission.
--   * Q-44 (a): the public library has its own limit (platform_settings.public_library_quota_mb,
--     1 GB by default), set by the owner like the students' limit (settings.manage).
--   * Q-46 (a): an item cannot be created without the uploader confirming the right to publish it;
--     the author / source is optional. (Reports from students wait for Phase 10.)
--   * public_library_saves: «أضف إلى مكتبتي» (Q-45 a) — a shortcut, not a copy: it counts nothing
--     against the student's limit and always shows the current item. It is the STUDENT'S OWN
--     content and follows exactly the fixed academic pattern (P-17): owner + content gate, NO staff
--     policy and no admin function reads it — staff never learn who saved what (§34). If an item is
--     hidden or deleted the shortcut stays, with the title it had, and the app says it is no longer
--     available (nothing of the student's is deleted).
--
-- N-2: additive only (two new tables, a bucket, storage policies, a settings column, new
-- functions; the permission catalog and the shared academic trigger are redefined with one more
-- entry each, unchanged otherwise; the audit target kinds gain 'library').
-- =============================================================================

-- ---------------------------------------------------------------- the permission (Q-43 a)

create or replace function private.perm_catalog() returns text[]
language sql immutable as $$
  select array[
    'reports.view',
    'users.view','users.create','users.suspend','users.delete',
    'subscriptions.view','subscriptions.manage','subscriptions.renew',
    'tickets.view','tickets.reply','tickets.assign',
    'feedback.view','feedback.manage',
    'contact.manage','contact.own',
    'staff.manage','audit.view','settings.manage',
    'library.manage',
    'access.exceptional'
  ]::text[];
$$;

-- The owner holds it by default (role_defaults('owner') is the whole catalog); admins and
-- supervisors only when the owner grants it.
create or replace function private.role_grantable(p_role text) returns text[]
language sql immutable as $$
  select case p_role
    when 'admin' then array[
      'reports.view','users.view','users.create','users.suspend',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage','contact.manage',
      'library.manage']::text[]
    when 'supervisor' then array[
      'reports.view','users.view','users.create','users.suspend',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage',
      'library.manage']::text[]
    else array[]::text[]
  end;
$$;

-- The audit log gains a target kind for the public library.
alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library'));

-- ---------------------------------------------------------------- the limit (Q-44 a)

alter table public.platform_settings
  add column public_library_quota_mb integer not null default 1024 check (public_library_quota_mb between 100 and 51200);

-- ---------------------------------------------------------------- the items

create table public.public_library_items (
  id               uuid primary key default gen_random_uuid(),
  title            text not null check (char_length(title) between 1 and 200 and title = btrim(title) and title !~ '[\x00-\x1f]'),
  description      text not null default '' check (char_length(description) <= 1000),
  -- where it belongs (free text typed by staff; empty = general). The app groups and filters by these.
  university       text not null default '' check (char_length(university) <= 120 and university = btrim(university)),
  specialization   text not null default '' check (char_length(specialization) <= 120 and specialization = btrim(specialization)),
  course_name      text not null default '' check (char_length(course_name) <= 160 and course_name = btrim(course_name)),
  course_code      text not null default '' check (char_length(course_code) <= 40 and course_code = btrim(course_code)),
  tags             text[] not null default '{}' check (cardinality(tags) <= 10 and private.tags_ok(tags)),
  -- Q-46 (a): optional author / source of the summary
  author           text not null default '' check (char_length(author) <= 160 and author = btrim(author)),
  -- the file itself (same approved types and 50 MB as the students' library)
  file_name        text not null check (char_length(file_name) between 1 and 200 and file_name = btrim(file_name) and file_name !~ '[/\\\x00-\x1f]'),
  mime_type        text not null check (private.library_mime_ok(mime_type)),
  size_bytes       bigint not null check (size_bytes between 0 and 52428800),
  storage_path     text not null unique,
  -- uploading → draft (finalize) ↔ published
  status           text not null default 'uploading' check (status in ('uploading','draft','published')),
  -- Q-46 (a): never false
  rights_confirmed boolean not null check (rights_confirmed),
  created_by       uuid null references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_by       uuid null references auth.users (id) on delete set null,
  updated_at       timestamptz not null default now(),
  published_at     timestamptz null
);
create index public_library_items_published on public.public_library_items (university, specialization, course_name) where status = 'published';

alter table public.public_library_items enable row level security;
revoke all on public.public_library_items from anon, authenticated, public;
-- Read only; who uploaded it stays in the audit log, not in what subscribers can read.
grant select (id, title, description, university, specialization, course_name, course_code, tags, author,
              file_name, mime_type, size_bytes, storage_path, status, rights_confirmed, created_at, updated_at, published_at)
  on public.public_library_items to authenticated;

-- A subscriber reads the published items while she may read her content (D-04); staff with the
-- permission (at AAL2) read every item, drafts included. Nobody writes except through the functions.
create policy public_library_items_read on public.public_library_items for select to authenticated
  using ((status = 'published' and private.can_read_content()) or private.has_perm('library.manage'));

-- ---------------------------------------------------------------- the students' shortcuts (Q-45 a)

create table public.public_library_saves (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  -- null once the item was deleted from the public library (the shortcut stays, with its title)
  item_id     uuid null references public.public_library_items (id) on delete set null,
  -- the item's title when it was saved (set by the database)
  title       text not null default '' check (char_length(title) <= 200),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, item_id)
);

-- The shared academic trigger (3A … 6B), extended with the new table. Same behaviour for the others.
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
                                  when 'public_library_saves' then 5000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger public_library_saves_row before insert or update on public.public_library_saves
  for each row execute function private.academic_row();

-- Only a published item can be saved; the title is taken from it. (SECURITY DEFINER: reads only
-- the item's status and title, never another student's row.)
create or replace function private.public_save_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_title text;
begin
  if tg_op = 'INSERT' then
    select i.title into v_title from public.public_library_items i where i.id = new.item_id and i.status = 'published';
    if v_title is null then
      raise exception 'notFound:public_library_items' using errcode = 'P0002';
    end if;
    new.title := v_title;
  elsif new.item_id is not null and new.item_id is distinct from old.item_id then
    -- a shortcut is never pointed at another item (only the database clears it on deletion)
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger public_library_saves_rules before insert or update on public.public_library_saves
  for each row execute function private.public_save_row();
revoke all on function private.public_save_row() from public, anon, authenticated;

alter table public.public_library_saves enable row level security;
revoke all on public.public_library_saves from anon, authenticated, public;
grant select, delete on public.public_library_saves to authenticated;
grant insert (item_id) on public.public_library_saves to authenticated;

create policy public_library_saves_read on public.public_library_saves for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy public_library_saves_insert on public.public_library_saves for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy public_library_saves_update on public.public_library_saves for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy public_library_saves_delete on public.public_library_saves for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- ---------------------------------------------------------------- the private bucket

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('public-library', 'public-library', false, 52428800, array[
    'application/pdf',
    'image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif',
    'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.oasis.opendocument.text','application/vnd.oasis.opendocument.presentation',
    'application/vnd.oasis.opendocument.spreadsheet','application/rtf',
    'text/plain','text/markdown','text/csv',
    'audio/mpeg','audio/mp4','audio/wav','audio/ogg','audio/webm','audio/aac',
    'video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Read an object: a subscriber who may read, for a published item; or staff with the permission.
create or replace function private.public_library_read_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.public_library_items i
     where i.storage_path = p_name
       and ((i.status = 'published' and private.can_read_content()) or private.has_perm('library.manage')));
$$;
-- Upload an object: staff with the permission, only where an 'uploading' item says (never overwrite).
create or replace function private.public_library_upload_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_perm('library.manage') and exists (
    select 1 from public.public_library_items i where i.storage_path = p_name and i.status = 'uploading');
$$;
revoke all on function private.public_library_read_ok(text), private.public_library_upload_ok(text) from public, anon;
grant execute on function private.public_library_read_ok(text), private.public_library_upload_ok(text) to authenticated;

create policy public_library_objects_read on storage.objects for select to authenticated
  using (bucket_id = 'public-library' and private.public_library_read_ok(name));
create policy public_library_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'public-library' and private.public_library_upload_ok(name));
create policy public_library_objects_delete on storage.objects for delete to authenticated
  using (bucket_id = 'public-library' and private.has_perm('library.manage'));

-- ---------------------------------------------------------------- staff functions (library.manage, AAL2, audited)

-- Bytes used by the public library (every item, uploading ones too) and its limit.
create or replace function private.public_library_used() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(i.size_bytes), 0)::bigint from public.public_library_items i;
$$;
create or replace function private.public_library_quota_bytes() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.public_library_quota_mb from public.platform_settings s where s.id = 1), 1024)::bigint * 1048576;
$$;
revoke all on function private.public_library_used(), private.public_library_quota_bytes() from public, anon, authenticated;

-- Normalised text input ('' when null); refuses what the table would refuse with a clear code.
create or replace function private.lib_text(p text, p_max integer, p_field text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v text := btrim(coalesce(p, ''));
begin
  if char_length(v) > p_max or v ~ '[\x00-\x08\x0b-\x1f]' then
    raise exception 'invalid:%', p_field using errcode = '22023';
  end if;
  return v;
end $$;
create or replace function private.lib_tags(p text[]) returns text[]
language plpgsql immutable set search_path = '' as $$
declare
  v text[] := array(select btrim(t) from unnest(coalesce(p, '{}')) t where btrim(t) <> '');
begin
  if cardinality(v) > 10 or not private.tags_ok(v) then
    raise exception 'invalid:tags' using errcode = '22023';
  end if;
  return v;
end $$;
revoke all on function private.lib_text(text, integer, text), private.lib_tags(text[]) from public, anon;

-- The item's details as stored in the audit log (what changed, never the file's content).
create or replace function private.lib_audit_row(i public.public_library_items) returns jsonb
language sql immutable as $$
  select jsonb_build_object('title', i.title, 'university', i.university, 'specialization', i.specialization,
    'course_name', i.course_name, 'course_code', i.course_code, 'tags', to_jsonb(i.tags), 'author', i.author,
    'description', i.description, 'file_name', i.file_name, 'size_bytes', i.size_bytes, 'status', i.status);
$$;

-- Step 1 of an upload: the item ('uploading'), with the rights confirmation (Q-46 a) and the limit
-- (Q-44 a) checked under a lock. Returns the id and where the object goes.
create or replace function public.admin_library_create(
  p_title text, p_description text, p_university text, p_specialization text, p_course_name text, p_course_code text,
  p_tags text[], p_author text, p_file_name text, p_mime text, p_size bigint, p_rights boolean
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('library.manage');
  v_id uuid := gen_random_uuid();
  v_title text := private.lib_text(p_title, 200, 'title');
  v_name text := private.lib_text(p_file_name, 200, 'fileName');
begin
  if p_rights is not true then raise exception 'invalid:rights' using errcode = '22023'; end if;
  if v_title = '' then raise exception 'invalid:title' using errcode = '22023'; end if;
  if v_name = '' or v_name ~ '[/\\]' then raise exception 'invalid:fileName' using errcode = '22023'; end if;
  if p_mime is null or not private.library_mime_ok(p_mime) then raise exception 'invalid:type' using errcode = '22023'; end if;
  if p_size is null or p_size < 0 or p_size > 52428800 then raise exception 'invalid:size' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('public-library', 0));
  if private.public_library_used() + p_size > private.public_library_quota_bytes() then
    raise exception 'limit:storage' using errcode = '22023';
  end if;
  insert into public.public_library_items (id, title, description, university, specialization, course_name, course_code,
    tags, author, file_name, mime_type, size_bytes, storage_path, status, rights_confirmed, created_by, updated_by)
  values (v_id, v_title, private.lib_text(p_description, 1000, 'description'), private.lib_text(p_university, 120, 'university'),
    private.lib_text(p_specialization, 120, 'specialization'), private.lib_text(p_course_name, 160, 'courseName'),
    private.lib_text(p_course_code, 40, 'courseCode'), private.lib_tags(p_tags), private.lib_text(p_author, 160, 'author'),
    v_name, p_mime, p_size, 'items/' || v_id::text, 'uploading', true, v_actor, v_actor);
  return jsonb_build_object('id', v_id, 'storage_path', 'items/' || v_id::text);
end $$;

-- Step 3: after the object was uploaded, its real size from storage; the item becomes a draft.
create or replace function public.admin_library_finalize(p_id uuid) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('library.manage');
  i public.public_library_items;
  v_size bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('public-library', 0));
  select * into i from public.public_library_items where id = p_id and status = 'uploading' for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  select coalesce((o.metadata ->> 'size')::bigint, -1) into v_size from storage.objects o where o.bucket_id = 'public-library' and o.name = i.storage_path;
  if v_size is null then raise exception 'not_found:object' using errcode = 'P0002'; end if;
  if v_size < 0 or v_size > 52428800 then raise exception 'invalid:size' using errcode = '22023'; end if;
  if private.public_library_used() - i.size_bytes + v_size > private.public_library_quota_bytes() then
    raise exception 'limit:storage' using errcode = '22023';
  end if;
  update public.public_library_items set status = 'draft', size_bytes = v_size, updated_at = now(), updated_by = v_actor
   where id = p_id returning * into i;
  perform private.audit(v_actor, 'library.upload', 'library', p_id::text, null, private.lib_audit_row(i));
  return v_size;
end $$;

-- Edit the details (not the file: a new version is a new item).
create or replace function public.admin_library_update(
  p_id uuid, p_title text, p_description text, p_university text, p_specialization text, p_course_name text,
  p_course_code text, p_tags text[], p_author text
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('library.manage');
  o public.public_library_items;
  n public.public_library_items;
  v_title text := private.lib_text(p_title, 200, 'title');
begin
  if v_title = '' then raise exception 'invalid:title' using errcode = '22023'; end if;
  select * into o from public.public_library_items where id = p_id and status <> 'uploading' for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  update public.public_library_items set title = v_title, description = private.lib_text(p_description, 1000, 'description'),
    university = private.lib_text(p_university, 120, 'university'), specialization = private.lib_text(p_specialization, 120, 'specialization'),
    course_name = private.lib_text(p_course_name, 160, 'courseName'), course_code = private.lib_text(p_course_code, 40, 'courseCode'),
    tags = private.lib_tags(p_tags), author = private.lib_text(p_author, 160, 'author'), updated_at = now(), updated_by = v_actor
   where id = p_id returning * into n;
  perform private.audit(v_actor, 'library.update', 'library', p_id::text, private.lib_audit_row(o), private.lib_audit_row(n));
end $$;

-- Publish (all subscribers see it) or hide (back to a draft; saved shortcuts show it as unavailable).
create or replace function public.admin_library_publish(p_id uuid, p_publish boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('library.manage');
  o public.public_library_items;
begin
  if p_publish is null then raise exception 'invalid:publish' using errcode = '22023'; end if;
  select * into o from public.public_library_items where id = p_id and status <> 'uploading' for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if (o.status = 'published') = p_publish then raise exception 'state' using errcode = '22023'; end if;
  update public.public_library_items
     set status = case when p_publish then 'published' else 'draft' end,
         published_at = case when p_publish then now() else published_at end,
         updated_at = now(), updated_by = v_actor
   where id = p_id;
  perform private.audit(v_actor, case when p_publish then 'library.publish' else 'library.unpublish' end, 'library', p_id::text,
    jsonb_build_object('title', o.title, 'status', o.status),
    jsonb_build_object('title', o.title, 'status', case when p_publish then 'published' else 'draft' end));
end $$;

-- Delete for real (the app removes the object first, then calls this). Saved shortcuts stay, unavailable.
create or replace function public.admin_library_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('library.manage');
  o public.public_library_items;
begin
  select * into o from public.public_library_items where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  delete from public.public_library_items where id = p_id;
  -- an upload that never finished is not worth an audit line
  if o.status <> 'uploading' then
    perform private.audit(v_actor, 'library.delete', 'library', p_id::text, private.lib_audit_row(o), null);
  end if;
end $$;

-- The space bar of the admin section.
create or replace function public.admin_library_usage() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('library.manage');
  return jsonb_build_object('used_bytes', private.public_library_used(),
    'quota_mb', (select public_library_quota_mb from public.platform_settings where id = 1));
end $$;

-- Owner: the public library's limit (Q-44 a). Lowering it under what is used deletes nothing.
create or replace function public.admin_library_quota_set(p_mb integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('settings.manage');
  v_old integer;
begin
  if p_mb is null or p_mb < 100 or p_mb > 51200 then raise exception 'invalid:libraryQuota' using errcode = '22023'; end if;
  select public_library_quota_mb into v_old from public.platform_settings where id = 1 for update;
  update public.platform_settings set public_library_quota_mb = p_mb, updated_at = now(), updated_by = v_actor where id = 1;
  perform private.audit(v_actor, 'settings.library_quota', 'settings', 'platform',
    jsonb_build_object('public_library_quota_mb', v_old), jsonb_build_object('public_library_quota_mb', p_mb));
end $$;

revoke all on function
  public.admin_library_create(text, text, text, text, text, text, text[], text, text, text, bigint, boolean),
  public.admin_library_finalize(uuid),
  public.admin_library_update(uuid, text, text, text, text, text, text, text[], text),
  public.admin_library_publish(uuid, boolean),
  public.admin_library_delete(uuid),
  public.admin_library_usage(),
  public.admin_library_quota_set(integer)
  from public, anon;
grant execute on function
  public.admin_library_create(text, text, text, text, text, text, text[], text, text, text, bigint, boolean),
  public.admin_library_finalize(uuid),
  public.admin_library_update(uuid, text, text, text, text, text, text, text[], text),
  public.admin_library_publish(uuid, boolean),
  public.admin_library_delete(uuid),
  public.admin_library_usage(),
  public.admin_library_quota_set(integer)
  to authenticated;
