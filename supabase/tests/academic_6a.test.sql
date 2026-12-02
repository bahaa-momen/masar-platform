-- =============================================================================
-- Phase 6A — the library: folders, files, storage policies (plan docs/phase6-plan.md; Q-35 … Q-40 a).
-- Runs right after academic_l1.test.sql in the same database: it reuses the tests.* helpers and
-- the accounts (Dana and Eli active, Fay pending, the owner and a supervisor).
-- Objects are written into storage.objects directly here (as the storage service does after its
-- own checks); the real upload / signed-link / delete path is exercised end to end in CI (E2E).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. folders
select tests.login('dana');
set role authenticated;
insert into public.library_folders (name) values ('الدوائر الكهربائية');
reset role;
insert into tests.ids select 'f_top', id from public.library_folders where owner = tests.id('dana') and name = 'الدوائر الكهربائية';
select tests.login('dana');
set role authenticated;
insert into public.library_folders (parent_id, name) values (tests.id('f_top'), 'المحاضرات');
reset role;
insert into tests.ids select 'f_sub', id from public.library_folders where owner = tests.id('dana') and name = 'المحاضرات';
select tests.ok((select owner = tests.id('dana') and parent_id = tests.id('f_top') from public.library_folders where id = tests.id('f_sub')), '6A: Dana creates a folder and a sub-folder (owner set by the database)');
select tests.login('dana');
set role authenticated;
select tests.throws($$insert into public.library_folders (name) values ('الدوائر الكهربائيةx'), ('الدوائر الكهربائيةx')$$, 'duplicate key', '6A: two folders with the same name in one place refused');
select tests.throws($$insert into public.library_folders (name) values ('a/b')$$, 'check constraint', '6A: a slash in a folder name refused');
select tests.throws($$insert into public.library_folders (name) values (' x')$$, 'check constraint', '6A: untrimmed name refused');
select tests.throws(format($q$update public.library_folders set parent_id = %L where id = %L$q$, tests.id('f_sub'), tests.id('f_top')), 'invalid:folder_cycle', '6A: a folder cannot move inside its own sub-folder');
select tests.throws(format($q$update public.library_folders set parent_id = %L where id = %L$q$, tests.id('f_top'), tests.id('f_top')), 'invalid:folder_cycle', '6A: nor inside itself');
-- 8 levels at most: f_top (1) > f_sub (2) > 3 … 8 > the 9th is refused
do $$ declare p uuid := tests.id('f_sub'); i int; begin
  for i in 3..8 loop insert into public.library_folders (parent_id, name) values (p, 'L' || i) returning id into p; end loop;
end $$;
select tests.throws($$insert into public.library_folders (parent_id, name) select id, 'L9' from public.library_folders where name = 'L8'$$, 'invalid:folder_depth', '6A: a 9th level is refused');
-- moving a deep branch under another folder may not go past 8 levels either
insert into public.library_folders (name) values ('أخرى');
insert into public.library_folders (parent_id, name) select id, 'أخرى2' from public.library_folders where name = 'أخرى';
insert into public.library_folders (parent_id, name) select id, 'أخرى3' from public.library_folders where name = 'أخرى2';
select tests.throws($$update public.library_folders set parent_id = (select id from public.library_folders where name = 'أخرى3') where name = 'L3'$$, 'invalid:folder_depth', '6A: moving a branch that would go past 8 levels is refused');
-- the same name is fine in another place, and moving to the top works
select tests.ok(tests.affected($$update public.library_folders set parent_id = null where name = 'L8'$$) = 1, '6A: a folder moves to the top');
delete from public.library_folders where name in ('أخرى', 'L8');
select tests.ok(tests.affected(format($q$delete from public.library_folders where id = (select id from public.library_folders where name = 'L3')$q$)) = 1
  and tests.count($$select * from public.library_folders where name in ('L4','L5','L6','L7')$$) = 0, '6A: deleting a folder deletes its sub-folders');
reset role;

-- ---------------------------------------------------------------- 2. files: type, size, place in storage
select tests.login('dana');
set role authenticated;
insert into public.files (folder_id, name, mime_type, size_bytes) values (tests.id('f_sub'), 'المحاضرة 1.pdf', 'application/pdf', 1000);
reset role;
insert into tests.ids select 'file1', id from public.files where owner = tests.id('dana') and name = 'المحاضرة 1.pdf';
select tests.ok((select storage_path = owner::text || '/' || id::text and status = 'uploading' from public.files where id = tests.id('file1')),
  '6A: the place in storage is {owner}/{id}, set by the database; a new file is "uploading"');
select tests.login('dana');
set role authenticated;
select tests.throws($$insert into public.files (name, mime_type, size_bytes) values ('x.exe', 'application/x-msdownload', 10)$$, 'check constraint', 'Q-38: a program is refused');
select tests.throws($$insert into public.files (name, mime_type, size_bytes) values ('big.mp4', 'video/mp4', 52428801)$$, 'check constraint', 'Q-35: a file over 50 MB is refused');
select tests.throws(format($q$insert into public.files (folder_id, name, mime_type, size_bytes) values (%L, 'المحاضرة 1.PDF', 'application/pdf', 5)$q$, tests.id('f_sub')), 'duplicate key', '6A: two files with the same name in one folder refused (any letter case)');
select tests.throws($$insert into public.files (name, mime_type, size_bytes, status) values ('r.pdf', 'application/pdf', 5, 'ready')$$, 'permission denied', '6A: a file cannot be created "ready"');
select tests.throws(format($q$update public.files set status = 'ready' where id = %L$q$, tests.id('file1')), 'permission denied', '6A: nor marked ready by the student');
select tests.throws(format($q$update public.files set size_bytes = 1 where id = %L$q$, tests.id('file1')), 'permission denied', '6A: nor its size changed');
select tests.throws(format($q$update public.files set mime_type = 'image/png' where id = %L$q$, tests.id('file1')), 'permission denied', '6A: nor its type');
select tests.ok(tests.affected(format($q$update public.files set name = 'المحاضرة الأولى.pdf', folder_id = %L where id = %L$q$, tests.id('f_top'), tests.id('file1'))) = 1, '6A: rename and move a file');
select tests.throws(format($q$delete from public.library_folders where id = %L$q$, tests.id('f_top')), 'foreign key', '6A: a folder with a file inside cannot be deleted (files go first, with their objects)');
reset role;
select tests.ok((select storage_path from public.files where id = tests.id('file1')) = tests.id('dana')::text || '/' || tests.id('file1')::text, '6A: moving a file does not move its object');

-- ---------------------------------------------------------------- 3. Q-35: 2 GB per student, every file counted
select tests.login('dana');
set role authenticated;
insert into public.files (name, mime_type, size_bytes)
  select 'big' || g || '.mp4', 'video/mp4', 52428800 from generate_series(1, 40) g;   -- 40 × 50 MB = 2000 MB
select tests.throws($$insert into public.files (name, mime_type, size_bytes) values ('one-more.mp4', 'video/mp4', 52428800)$$, 'limit:storage', 'Q-35: past 2 GB a new file is refused');
select tests.ok(tests.affected($$insert into public.files (name, mime_type, size_bytes) values ('fits.mp4', 'video/mp4', 50330648)$$) = 1, 'Q-35: up to exactly 2 GB is accepted');
select tests.throws($$insert into public.files (name, mime_type, size_bytes) values ('tiny.txt', 'text/plain', 2)$$, 'limit:storage', 'Q-35: then even a tiny file is refused');
delete from public.files where name like 'big%.mp4' or name = 'fits.mp4';
reset role;

-- ---------------------------------------------------------------- 4. storage: upload only where a file says, read and delete only her own
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$insert into storage.objects (bucket_id, name, metadata) values ('library', %L, '{"size": 1234}')$q$, tests.id('dana')::text || '/' || tests.id('file1')::text)) = 1,
  '6A storage: Dana uploads the object of her "uploading" file');
select tests.throws(format($q$insert into storage.objects (bucket_id, name, metadata) values ('library', %L, '{"size": 1}')$q$, tests.id('dana')::text || '/' || gen_random_uuid()::text),
  'row-level security', '6A storage: no upload without a file row');
select tests.throws(format($q$insert into storage.objects (bucket_id, name, metadata) values ('library', %L, '{"size": 1}')$q$, tests.id('eli')::text || '/x'),
  'row-level security', '6A storage: no upload into another student''s folder');
select tests.ok(public.files_finalize(tests.id('file1')) = 1234, '6A: finalize takes the real size from storage');
reset role;
select tests.ok((select status = 'ready' and size_bytes = 1234 from public.files where id = tests.id('file1')), '6A: the file is ready with the stored size');
select tests.login('dana');
set role authenticated;
select tests.throws(format('select public.files_finalize(%L)', tests.id('file1')), 'notFound:files', '6A: a ready file is not finalized again');
insert into public.files (name, mime_type, size_bytes) values ('no-object.png', 'image/png', 10);
select tests.throws($$select public.files_finalize((select id from public.files where name = 'no-object.png'))$$, 'notFound:object', '6A: finalize needs the object');
-- an upload once the file is ready is refused (no overwrite)
select tests.throws(format($q$insert into storage.objects (bucket_id, name, metadata) values ('library', %L, '{"size": 9}')$q$, tests.id('dana')::text || '/' || tests.id('file1')::text),
  'row-level security', '6A storage: a ready file''s object cannot be replaced');
select tests.ok(tests.count(format($q$select * from storage.objects where bucket_id = 'library' and name like %L$q$, tests.id('dana')::text || '/%')) = 1, '6A storage: Dana sees her object');
reset role;

-- ---------------------------------------------------------------- 5. isolation, staff, gate
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.files') + tests.count('select * from public.library_folders') = 0, 'isolation 6A: Eli sees none of Dana''s files or folders');
select tests.ok(tests.count($$select * from storage.objects where bucket_id = 'library'$$) = 0, 'isolation 6A: nor her objects in storage (so no signed link either)');
select tests.ok(tests.affected($$update public.files set name = 'x.pdf'$$) + tests.affected($$delete from public.files$$)
  + tests.affected($$update public.library_folders set name = 'x'$$) + tests.affected($$delete from public.library_folders$$) = 0, 'isolation 6A: Eli cannot change or delete them');
select tests.throws(format($q$insert into public.files (folder_id, name, mime_type, size_bytes) values (%L, 'x.pdf', 'application/pdf', 1)$q$, tests.id('f_sub')),
  'foreign key', 'isolation 6A: Eli cannot put a file in Dana''s folder');
select tests.throws(format('select public.files_finalize(%L)', tests.id('file1')), 'notFound:files', 'isolation 6A: nor finalize Dana''s file');
reset role;
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.throws($$insert into public.library_folders (name) values ('x')$$, 'row-level security', 'gate 6A: a suspended student cannot write');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select * from public.files$$, 'permission denied', 'anon 6A: no access');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.files') + tests.count('select * from public.library_folders') + tests.count($$select * from storage.objects where bucket_id = 'library'$$) = 0,
  'privacy 6A: the owner at AAL2 sees no file, folder or object');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.files') + tests.count($$select * from storage.objects where bucket_id = 'library'$$) = 0, 'privacy 6A: a supervisor sees nothing');
reset role;

-- ---------------------------------------------------------------- 6. read-only and locked (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_6a: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.files') >= 1 and tests.count($$select * from storage.objects where bucket_id = 'library'$$) = 1, 'D-04 6A: read-only can read files and objects (view, download)');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.files') + tests.count($$select * from storage.objects where bucket_id = 'library'$$) = 0, '13L/D-04 6A: suspended hides files and objects');
reset role;
select tests.ok((select count(*) from public.files where owner = tests.id('dana')) >= 1 and (select count(*) from storage.objects where bucket_id = 'library') = 1, '13L/D-04 6A: suspended deletes nothing');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- ---------------------------------------------------------------- 7. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('library_folders','files')) = 8, 'catalog 6A: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('library_folders','files')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 6A: every policy is owner + content gate, none mentions staff');
select tests.ok((select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'library_objects_%') = 3
  and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'library_objects_%'
                    and (roles <> '{authenticated}' or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'auth\.uid\(\)'
                         or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'))
  and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'library_objects_%' and cmd = 'UPDATE'),
  'catalog 6A: storage — read / upload / delete only, each tied to the student''s own folder, no staff, no overwrite');
select tests.ok((select not public and file_size_limit = 52428800 and not ('application/x-msdownload' = any (allowed_mime_types)) and 'application/pdf' = any (allowed_mime_types)
  from storage.buckets where id = 'library'), 'catalog 6A: the bucket is private, 50 MB per file, approved types only');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name in ('library_folders','files') and grantee = 'anon')
  and not has_column_privilege('authenticated', 'public.files', 'status', 'UPDATE') and not has_column_privilege('authenticated', 'public.files', 'storage_path', 'INSERT'),
  'catalog 6A: anon nothing; the student never sets status, size afterwards, or the storage place');
select tests.ok((select prosecdef from pg_proc where oid = 'public.files_finalize(uuid)'::regprocedure)
  and not has_function_privilege('anon', 'public.files_finalize(uuid)', 'execute'), 'catalog 6A: finalize runs as definer (reads storage), anon cannot call it');

select format('PASS: %s assertions', count(*)) as result from tests.log;
