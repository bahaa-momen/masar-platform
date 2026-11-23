-- =============================================================================
-- Phase 13A — the deleted-items bin (Q-103, Q-134 a): what the student deletes waits 7 days.
--
--   * public.trash_delete(kind, ids): deletes her rows of one kind, but first opens a "batch": every row
--     that goes in that transaction (the item and everything its foreign keys cascade to) is copied into
--     public.trash_rows, and every row a foreign key only detached (ON DELETE SET NULL) keeps the old
--     values of the columns that changed. Nothing is captured outside a batch (plain deletes, the final
--     account deletion of 11D, the purge itself).
--   * public.trash_restore(batch): puts the rows back with the same ids (parents first), then
--     re-attaches the detached rows. A row that can no longer go back (e.g. a reminder whose time has
--     passed, a duplicate name) is skipped and counted. Files come back as they were: their stored
--     objects are only removed when the batch is purged.
--   * public.trash_purge(batch): "delete for ever" — returns the storage paths of the batch's files so
--     the app removes the objects (Storage refuses SQL deletes), after removing them first.
--   * A batch is shown for 7 days. pg_cron (where present) removes expired batches that hold no file;
--     the app purges expired file batches itself (objects first) when the bin is opened.
--   * Not a subscription matter (D-04 unchanged): only her own deletion fills the bin.
--
-- N-2: additive (two tables, functions, one trigger per owner-table, the file rule redefined to let a
-- restored file keep its "ready" state inside a restore only).
-- =============================================================================

create table public.trash_batches (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null references public.profiles (id) on delete cascade,
  kind        text not null check (kind in ('semesters','courses','lectures','tasks','exams','calendar_events','quick_notes',
                                            'flashcard_decks','flashcards','practice_questions','files','library_folders')),
  title       text not null default '' check (char_length(title) <= 300),
  item_count  integer not null default 0,
  row_count   integer not null default 0,
  file_paths  text[] not null default '{}',
  file_bytes  bigint not null default 0,
  deleted_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '7 days'
);
create index trash_batches_owner on public.trash_batches (owner, deleted_at desc);
create index trash_batches_expires on public.trash_batches (expires_at);

create table public.trash_rows (
  id        bigserial primary key,
  batch_id  uuid not null references public.trash_batches (id) on delete cascade,
  owner     uuid not null references public.profiles (id) on delete cascade,
  tbl       text not null,
  op        text not null check (op in ('d','u')),
  row_id    uuid,
  data      jsonb not null
);
create index trash_rows_batch on public.trash_rows (batch_id, id);
create index trash_rows_owner on public.trash_rows (owner);

alter table public.trash_batches enable row level security;
alter table public.trash_rows    enable row level security;
revoke all on public.trash_batches, public.trash_rows from anon, authenticated, public;
revoke all on sequence public.trash_rows_id_seq from anon, authenticated, public;
-- She reads her own batches (the list); the copied rows are only used by the functions below.
grant select on public.trash_batches to authenticated;
-- The fixed academic pattern (P-17). Only SELECT on the batches is granted: every change goes through
-- the functions below; the copied rows are not granted at all (the policies alone open nothing).
create policy trash_batches_read on public.trash_batches for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy trash_batches_insert on public.trash_batches for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy trash_batches_update on public.trash_batches for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy trash_batches_delete on public.trash_batches for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
create policy trash_rows_read on public.trash_rows for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy trash_rows_insert on public.trash_rows for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy trash_rows_update on public.trash_rows for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy trash_rows_delete on public.trash_rows for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- ---------------------------------------------------------------- the capture trigger
create or replace function private.trash_capture() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_batch uuid := nullif(current_setting('madar.trash_batch', true), '')::uuid;
  v_old jsonb;
  v_new jsonb;
  v_diff jsonb;
begin
  if v_batch is null then return null; end if;
  v_old := to_jsonb(old);
  if tg_op = 'DELETE' then
    insert into public.trash_rows (batch_id, owner, tbl, op, row_id, data)
    values (v_batch, (v_old->>'owner')::uuid, tg_table_name, 'd', nullif(v_old->>'id', '')::uuid, v_old);
  else
    v_new := to_jsonb(new);
    select coalesce(jsonb_object_agg(k, v_old->k), '{}'::jsonb) into v_diff
      from jsonb_object_keys(v_old) k
     where k not in ('updated_at') and (v_old->k) is distinct from (v_new->k);
    if v_diff <> '{}'::jsonb then
      insert into public.trash_rows (batch_id, owner, tbl, op, row_id, data)
      values (v_batch, (v_old->>'owner')::uuid, tg_table_name, 'u', nullif(v_old->>'id', '')::uuid, v_diff);
    end if;
  end if;
  return null;
end $$;
revoke all on function private.trash_capture() from public, anon, authenticated;

-- One trigger on every public table that has an "owner" column (the student's content), except the bin.
do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            join pg_attribute a on a.attrelid = c.oid and a.attname = 'owner' and not a.attisdropped
           where n.nspname = 'public' and c.relkind = 'r' and c.relname not like 'trash\_%' loop
    execute format('create trigger zz_trash_capture after delete or update on public.%I for each row execute function private.trash_capture()', r.relname);
  end loop;
end $$;

-- ---------------------------------------------------------------- the file rule, restore-aware
-- Same as 6B; inside trash_restore only (madar.trash_restoring = 'on'), a file row may come back
-- with its own state ("ready") and size — its object was never removed.
create or replace function private.file_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_used bigint;
  v_restoring boolean := coalesce(current_setting('madar.trash_restoring', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    new.storage_path := new.owner::text || '/' || new.id::text;
    if new.status <> 'uploading' and not (v_restoring and new.status = 'ready') then
      raise exception 'invalid:status' using errcode = '22023';
    end if;
  else
    if new.storage_path is distinct from old.storage_path or new.mime_type is distinct from old.mime_type then
      raise exception 'invalid:immutable' using errcode = '22023';
    end if;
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

-- ---------------------------------------------------------------- delete into the bin
create or replace function public.trash_delete(p_kind text, p_ids uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_batch uuid := gen_random_uuid();
  v_n integer;
  v_title text;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not private.can_write_content() then raise exception 'readOnly' using errcode = '42501'; end if;
  if p_kind not in ('semesters','courses','lectures','tasks','exams','calendar_events','quick_notes',
                    'flashcard_decks','flashcards','practice_questions','files','library_folders') then
    raise exception 'invalid:kind' using errcode = '22023';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 500 then
    raise exception 'invalid:ids' using errcode = '22023';
  end if;
  insert into public.trash_batches (id, owner, kind) values (v_batch, v_me, p_kind);
  perform set_config('madar.trash_batch', v_batch::text, true);
  -- a folder goes with its sub-folders and every file inside them (one batch, restored together)
  if p_kind = 'library_folders' then
    with recursive t(id) as (
      select f.id from public.library_folders f where f.owner = v_me and f.id = any(p_ids)
      union all
      select f.id from public.library_folders f join t on f.parent_id = t.id where f.owner = v_me)
    delete from public.files where owner = v_me and folder_id in (select id from t);
  end if;
  execute format('delete from public.%I where owner = $1 and id = any($2)', p_kind) using v_me, p_ids;
  get diagnostics v_n = row_count;
  perform set_config('madar.trash_batch', '', true);
  if v_n = 0 then raise exception 'not_found' using errcode = 'P0002'; end if;
  select coalesce(nullif(data->>'title', ''), nullif(data->>'name', ''), nullif(data->>'front', ''),
                  nullif(data->>'prompt', ''), nullif(data->>'body', ''), '')
    into v_title from public.trash_rows where batch_id = v_batch and tbl = p_kind and op = 'd' order by id limit 1;
  update public.trash_batches b set
    title = left(coalesce(v_title, ''), 300),
    item_count = v_n,
    row_count = (select count(*) from public.trash_rows r where r.batch_id = v_batch),
    file_paths = coalesce((select array_agg(r.data->>'storage_path' order by r.id) from public.trash_rows r
                            where r.batch_id = v_batch and r.tbl = 'files' and r.op = 'd' and r.data->>'storage_path' is not null), '{}'),
    file_bytes = coalesce((select sum((r.data->>'size_bytes')::bigint) from public.trash_rows r
                            where r.batch_id = v_batch and r.tbl = 'files' and r.op = 'd'), 0)
   where b.id = v_batch;
  return v_batch;
end $$;
revoke all on function public.trash_delete(text, uuid[]) from public, anon;
grant execute on function public.trash_delete(text, uuid[]) to authenticated;

-- ---------------------------------------------------------------- restore
create or replace function public.trash_restore(p_batch uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  b public.trash_batches;
  r record;
  v_cols text;
  v_ok integer := 0;
  v_skip integer := 0;
  v_main integer := 0;
  v_pending bigint[];
  v_pass integer;
  v_progress integer;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not private.can_write_content() then raise exception 'readOnly' using errcode = '42501'; end if;
  select * into b from public.trash_batches where id = p_batch and owner = v_me for update;
  if not found or b.expires_at <= now() then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform set_config('madar.trash_restoring', 'on', true);
  -- 1. the deleted rows. A child can only come back after its parent: rows refused by a foreign key
  --    are tried again on the next pass; any other refusal skips the row.
  select coalesce(array_agg(id order by id), '{}') into v_pending from public.trash_rows where batch_id = p_batch and op = 'd';
  for v_pass in 1..30 loop
    v_progress := 0;
    for r in select * from public.trash_rows where id = any(v_pending) order by id loop
      select string_agg(quote_ident(a.attname), ',' order by a.attnum) into v_cols
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = r.tbl and a.attnum > 0 and not a.attisdropped
         and a.attgenerated = '' and r.data ? a.attname;
      begin
        execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
                       r.tbl, v_cols, v_cols, r.tbl) using r.data;
        v_pending := array_remove(v_pending, r.id);
        v_progress := v_progress + 1;
        v_ok := v_ok + 1;
        if r.tbl = b.kind then v_main := v_main + 1; end if;
      exception
        when foreign_key_violation then null;
        when others then
          v_pending := array_remove(v_pending, r.id);
          v_skip := v_skip + 1;
      end;
    end loop;
    exit when v_progress = 0 or cardinality(v_pending) = 0;
  end loop;
  v_skip := v_skip + cardinality(v_pending);
  -- 2. the rows a foreign key detached: their old links come back (if the row still exists)
  for r in select * from public.trash_rows where batch_id = p_batch and op = 'u' and row_id is not null order by id loop
    select string_agg(quote_ident(k), ',') into v_cols from jsonb_object_keys(r.data) k;
    begin
      execute format('update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $1)) where t.id = $2 and t.owner = $3',
                     r.tbl, v_cols, v_cols, r.tbl) using r.data, r.row_id, v_me;
    exception when others then
      v_skip := v_skip + 1;
    end;
  end loop;
  perform set_config('madar.trash_restoring', '', true);
  delete from public.trash_batches where id = p_batch;
  return jsonb_build_object('restored', v_main, 'rows', v_ok, 'skipped', v_skip);
end $$;
revoke all on function public.trash_restore(uuid) from public, anon;
grant execute on function public.trash_restore(uuid) to authenticated;

-- ---------------------------------------------------------------- delete for ever
-- The app removes the returned objects first (when there are any), then calls this.
create or replace function public.trash_purge(p_batch uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_n integer;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  delete from public.trash_batches where id = p_batch and owner = v_me;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.trash_purge(uuid) from public, anon;
grant execute on function public.trash_purge(uuid) to authenticated;

-- The server's daily clean-up: expired batches that hold no file (file batches wait for the app,
-- which removes their objects first).
create or replace function private.trash_expire() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  delete from public.trash_batches where expires_at <= now() and cardinality(file_paths) = 0;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function private.trash_expire() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    if not exists (select 1 from cron.job where jobname = 'trash-expire-daily') then
      perform cron.schedule('trash-expire-daily', '17 3 * * *', 'select private.trash_expire()');
    end if;
  end if;
end $$;
