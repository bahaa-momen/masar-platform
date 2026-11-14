-- =============================================================================
-- Phase 6A — the university library: folders, files, real cloud storage
-- (plan: docs/phase6-plan.md; decisions Q-35 … Q-40, all (a)).
--
--   * library_folders: the student's own folders, nested (at most 8 levels), names unique inside
--     a folder (case-insensitive). Deleting a folder deletes its sub-folders; it is refused while a
--     file is still inside (the app removes the files — storage objects first — then the folders).
--   * files: one row per stored file. The object lives in the PRIVATE bucket `library` at
--     `{owner}/{file id}` (set here, never sent by the app, never changed). A file is created
--     'uploading', the browser then uploads the object, and public.files_finalize() reads the
--     object's real size from storage and marks it 'ready'.
--   * Q-35 (a) = D-06: 2 GB per student (every file counted, uploading ones too) and 50 MB per
--     file — the per-file limit is also set on the bucket itself, so storage refuses bigger objects.
--   * Q-38 (a): only the approved academic types (PDF, images, Office / OpenDocument, text, audio,
--     video); the bucket refuses any other content type too.
--   * Q-39 (a): deleting removes the object for real (no bin yet: D-08, Phase 11).
--
-- Both tables are the STUDENT'S OWN CONTENT and follow exactly the fixed pattern (P-17, catalog
-- test): owner + private.can_read_content() / private.can_write_content(), and NO staff policy,
-- ever (§34). Storage follows the same rule: a student reaches only `{her id}/…`, read while
-- active or read-only (D-04), write only while active; staff have nothing. Downloads and previews
-- use short-lived signed links created under these rules.
--
-- N-2: additive only (two new tables, a bucket, storage policies, new functions; the shared
-- academic trigger gains the two tables, unchanged for the others).
-- =============================================================================

-- ---------------------------------------------------------------- approved types (Q-38 a)

-- The canonical content types the app sends (it maps the file extension to one of these).
create or replace function private.library_mime_ok(p_mime text) returns boolean
language sql immutable set search_path = '' as $$
  select p_mime = any (array[
    'application/pdf',
    'image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif',
    'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.oasis.opendocument.text','application/vnd.oasis.opendocument.presentation',
    'application/vnd.oasis.opendocument.spreadsheet','application/rtf',
    'text/plain','text/markdown','text/csv',
    'audio/mpeg','audio/mp4','audio/wav','audio/ogg','audio/webm','audio/aac',
    'video/mp4','video/webm','video/quicktime'
  ]);
$$;

-- ---------------------------------------------------------------- tables

create table public.library_folders (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  -- null = at the top of the library
  parent_id   uuid null,
  name        text not null check (char_length(name) between 1 and 120 and name = btrim(name) and name !~ '[/\\\x00-\x1f]'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint folders_parent_fk foreign key (owner, parent_id)
    references public.library_folders (owner, id) on delete cascade
);
create unique index folders_name_unique on public.library_folders (owner, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create index folders_owner_parent on public.library_folders (owner, parent_id);

create table public.files (
  id           uuid primary key default gen_random_uuid(),
  owner        uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  -- null = at the top of the library
  folder_id    uuid null,
  name         text not null check (char_length(name) between 1 and 200 and name = btrim(name) and name !~ '[/\\\x00-\x1f]'),
  mime_type    text not null check (private.library_mime_ok(mime_type)),
  -- bytes; 50 MB at most (Q-35 a); finalize replaces the announced size with the stored one
  size_bytes   bigint not null check (size_bytes between 0 and 52428800),
  -- where the object lives in the bucket `library`: '{owner}/{id}' (set by the trigger)
  storage_path text not null,
  status       text not null default 'uploading' check (status in ('uploading','ready')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (owner, id),
  unique (storage_path),
  -- a folder with files cannot be deleted: the app removes the files (and their objects) first
  constraint files_folder_fk foreign key (owner, folder_id)
    references public.library_folders (owner, id) on delete restrict
);
create unique index files_name_unique on public.files (owner, coalesce(folder_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create index files_owner_folder on public.files (owner, folder_id);

-- ---------------------------------------------------------------- triggers

-- The shared academic trigger (3A … 5B), extended with the two new tables. Same behaviour for the earlier tables.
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
                                  when 'library_folders' then 2000 when 'files' then 10000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger library_folders_row before insert or update on public.library_folders
  for each row execute function private.academic_row();
create trigger files_row before insert or update on public.files
  for each row execute function private.academic_row();

-- Folders: at most 8 levels; a folder never moves inside itself or one of its sub-folders.
create or replace function private.folder_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_depth integer := 1;
  v_cur uuid := new.parent_id;
begin
  if new.parent_id is not null and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id) then
    while v_cur is not null loop
      if v_cur = new.id then
        raise exception 'invalid:folder_cycle' using errcode = '22023';
      end if;
      v_depth := v_depth + 1;
      if v_depth > 8 then
        raise exception 'invalid:folder_depth' using errcode = '22023';
      end if;
      select f.parent_id into v_cur from public.library_folders f where f.id = v_cur and f.owner = new.owner;
    end loop;
    -- the moved folder's own sub-tree must still fit in 8 levels
    if tg_op = 'UPDATE' then
      with recursive sub as (
        select f.id, 1 as lvl from public.library_folders f where f.id = new.id
        union all
        select c.id, s.lvl + 1 from public.library_folders c join sub s on c.parent_id = s.id where c.owner = new.owner and s.lvl < 10
      )
      select v_depth - 1 + max(lvl) into v_depth from sub;
      if v_depth > 8 then
        raise exception 'invalid:folder_depth' using errcode = '22023';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger library_folders_rules before insert or update on public.library_folders
  for each row execute function private.folder_row();

-- Files: the place in storage is fixed by the database; the type never changes; the 2 GB per
-- student limit (Q-35 a) counts every file, checked under a per-student lock so that two uploads
-- at the same moment cannot pass it together; 'ready' only through files_finalize (never back) —
-- the student's grants do not include status or size at all.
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
    if v_used + new.size_bytes > 2147483648 then
      raise exception 'limit:storage' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
create trigger files_rules before insert or update on public.files
  for each row execute function private.file_row();

revoke all on function private.academic_row(), private.folder_row(), private.file_row() from public, anon, authenticated;
-- (the type check runs inside the files CHECK constraint, for the student too)
revoke all on function private.library_mime_ok(text) from public, anon;
grant execute on function private.library_mime_ok(text) to authenticated;

-- ---------------------------------------------------------------- RLS (fixed pattern)

alter table public.library_folders enable row level security;
alter table public.files           enable row level security;
revoke all on public.library_folders, public.files from anon, authenticated, public;
grant select, delete on public.library_folders to authenticated;
grant insert (parent_id, name) on public.library_folders to authenticated;
grant update (parent_id, name) on public.library_folders to authenticated;
grant select, delete on public.files to authenticated;
grant insert (folder_id, name, mime_type, size_bytes) on public.files to authenticated;
grant update (folder_id, name) on public.files to authenticated;

create policy library_folders_read on public.library_folders for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy library_folders_insert on public.library_folders for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy library_folders_update on public.library_folders for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy library_folders_delete on public.library_folders for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy files_read on public.files for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy files_insert on public.files for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy files_update on public.files for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy files_delete on public.files for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- ---------------------------------------------------------------- the private bucket

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('library', 'library', false, 52428800, array[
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

-- An object may be uploaded only where a file of the student, still 'uploading', says it goes —
-- and only while she may write (D-04). (SECURITY DEFINER: the storage policy may call it whatever
-- the files policies; it only ever looks at the caller's own row.)
create or replace function private.library_upload_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_write_content() and exists (
    select 1 from public.files f where f.storage_path = p_name and f.owner = auth.uid() and f.status = 'uploading');
$$;
revoke all on function private.library_upload_ok(text) from public, anon;
grant execute on function private.library_upload_ok(text) to authenticated;

-- Read: her own folder only, while active or read-only. Delete: her own folder, while active.
-- No update policy: an object is never overwritten (a new version is a new file).
create policy library_objects_read on storage.objects for select to authenticated
  using (bucket_id = 'library' and (storage.foldername(name))[1] = auth.uid()::text and private.can_read_content());
create policy library_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'library' and (storage.foldername(name))[1] = auth.uid()::text and private.library_upload_ok(name));
create policy library_objects_delete on storage.objects for delete to authenticated
  using (bucket_id = 'library' and (storage.foldername(name))[1] = auth.uid()::text and private.can_write_content());

-- ---------------------------------------------------------------- finishing an upload

-- After the browser uploaded the object: take its real size from storage (the student's word is
-- not enough for the 2 GB limit) and mark the file ready. All or nothing; RLS-equivalent checks
-- (own row, may write) because it runs with the definer's rights to read storage.objects.
create or replace function public.files_finalize(p_id uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_path text;
  v_size bigint;
begin
  if not private.can_write_content() then
    raise exception 'denied:write' using errcode = '42501';
  end if;
  select f.storage_path into v_path from public.files f where f.id = p_id and f.owner = auth.uid() and f.status = 'uploading';
  if v_path is null then
    raise exception 'notFound:files' using errcode = 'P0002';
  end if;
  select coalesce((o.metadata ->> 'size')::bigint, -1) into v_size from storage.objects o where o.bucket_id = 'library' and o.name = v_path;
  if v_size is null then
    raise exception 'notFound:object' using errcode = 'P0002';
  end if;
  if v_size < 0 or v_size > 52428800 then
    raise exception 'invalid:size' using errcode = '22023';
  end if;
  update public.files set status = 'ready', size_bytes = v_size where id = p_id;
  return v_size;
end $$;
revoke all on function public.files_finalize(uuid) from public, anon;
grant execute on function public.files_finalize(uuid) to authenticated;
