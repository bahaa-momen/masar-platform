-- =============================================================================
-- Phase 13A — the deleted-items bin. Runs after review_12b, before security_12a.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t13a (k text primary key, v jsonb);
grant all on t13a to authenticated, anon, service_role;

-- What Dana has before (her course "Circuits 1" has lectures, exams, links; tasks and sessions point at it).
create temp view t13a_counts as
  select (select count(*) from public.courses where owner = tests.id('dana')) courses,
         (select count(*) from public.lectures where owner = tests.id('dana')) lectures,
         (select count(*) from public.exams where owner = tests.id('dana')) exams,
         (select count(*) from public.file_links where owner = tests.id('dana')) links,
         (select count(*) from public.tasks where owner = tests.id('dana') and course_id is not null) linked_tasks,
         (select count(*) from public.study_sessions where owner = tests.id('dana') and course_id is not null) linked_sessions;
grant select on t13a_counts to authenticated;
insert into t13a select 'before', to_jsonb(c) from t13a_counts c;
insert into t13a select 'course', to_jsonb(c.id) from public.courses c where c.owner = tests.id('dana') and c.name = 'Circuits 1';
select tests.ok((select (v ->> 'lectures')::int > 0 and (v ->> 'linked_tasks')::int > 0 from t13a where k = 'before'), '13A setup: Dana''s course has lectures and linked tasks');

-- ---------------------------------------------------------------- 1. delete a course into the bin
select tests.login('dana');
set role authenticated;
insert into t13a values ('batch', to_jsonb(public.trash_delete('courses', array[(select (v #>> '{}')::uuid from t13a where k = 'course')])));
insert into t13a select 'list', to_jsonb(b) from public.trash_batches b where b.id = (select (v #>> '{}')::uuid from t13a where k = 'batch');
insert into t13a select 'after_del', to_jsonb(c) from t13a_counts c;
reset role;
select tests.ok((select v ->> 'kind' = 'courses' and v ->> 'title' = 'Circuits 1' and (v ->> 'item_count')::int = 1 from t13a where k = 'list'),
  '13A delete: the course is in her bin with its name');
select tests.ok((select (v ->> 'expires_at')::timestamptz between now() + interval '6 days 23 hours' and now() + interval '7 days 1 minute' from t13a where k = 'list'),
  '13A delete: it is kept 7 days');
select tests.ok((select (a.v ->> 'courses')::int = (b.v ->> 'courses')::int - 1 and (a.v ->> 'lectures')::int < (b.v ->> 'lectures')::int and (a.v ->> 'linked_tasks')::int = 0
                   from t13a a, (select v from t13a where k = 'before') b where a.k = 'after_del'),
  '13A delete: the course and its lectures are gone from her pages; her tasks lost the link (as before)');

-- ---------------------------------------------------------------- 2. nobody else sees or restores it
select tests.login('eli');
set role authenticated;
select tests.ok((select count(*) from public.trash_batches) = 0, '13A isolation: another student sees no batch of hers');
select tests.throws($$select count(*) from public.trash_rows$$, 'permission denied', '13A isolation: the copied rows are not readable at all');
select tests.throws($$select public.trash_restore((select (v #>> '{}')::uuid from t13a where k = 'batch'))$$, 'not_found', '13A isolation: another student cannot restore her batch');
reset role;
select tests.login('eli');
set role authenticated;
insert into t13a values ('bob_purge', to_jsonb(public.trash_purge((select (v #>> '{}')::uuid from t13a where k = 'batch'))));
reset role;
select tests.ok((select (v #>> '{}')::int = 0 from t13a where k = 'bob_purge') and exists (select 1 from public.trash_batches where id = (select (v #>> '{}')::uuid from t13a where k = 'batch')),
  '13A isolation: another student''s "delete for ever" removes nothing of hers');

select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok((select count(*) from public.trash_batches) = 0, '13A D-05: the owner (staff) does not read a student''s bin');
reset role;

-- ---------------------------------------------------------------- 3. restore
select tests.login('dana');
set role authenticated;
insert into t13a values ('restore', public.trash_restore((select (v #>> '{}')::uuid from t13a where k = 'batch')));
insert into t13a select 'after_res', to_jsonb(c) from t13a_counts c;
reset role;
select tests.ok((select v = (select v from t13a where k = 'before') from t13a where k = 'after_res'),
  '13A restore: the course, its lectures, exams and links are back, and the tasks and sessions point at it again');
select tests.ok((select (v ->> 'restored')::int = 1 and (v ->> 'skipped')::int = 0 from t13a where k = 'restore'), '13A restore: nothing was skipped');
select tests.ok(exists (select 1 from public.courses where id = (select (v #>> '{}')::uuid from t13a where k = 'course')), '13A restore: same id as before');
select tests.ok(not exists (select 1 from public.trash_batches where id = (select (v #>> '{}')::uuid from t13a where k = 'batch')), '13A restore: the batch left the bin');

-- ---------------------------------------------------------------- 4. a file keeps its state; delete for ever
insert into t13a select 'file', jsonb_build_object('id', f.id, 'path', f.storage_path, 'size', f.size_bytes)
  from public.files f where f.owner = tests.id('dana') and f.status = 'ready' limit 1;
select tests.login('dana');
set role authenticated;
insert into t13a values ('fbatch', to_jsonb(public.trash_delete('files', array[(select (v ->> 'id')::uuid from t13a where k = 'file')])));
insert into t13a select 'flist', to_jsonb(b) from public.trash_batches b where b.id = (select (v #>> '{}')::uuid from t13a where k = 'fbatch');
reset role;
select tests.ok((select (v -> 'file_paths') ->> 0 = (select v ->> 'path' from t13a where k = 'file') and (v ->> 'file_bytes')::bigint = (select (v ->> 'size')::bigint from t13a where k = 'file')
                   from t13a where k = 'flist'), '13A files: the batch knows the stored object and its size (removed only when purged)');
select tests.login('dana');
set role authenticated;
select public.trash_restore((select (v #>> '{}')::uuid from t13a where k = 'fbatch'));
reset role;
select tests.ok((select status = 'ready' from public.files where id = (select (v ->> 'id')::uuid from t13a where k = 'file')), '13A files: a restored file is "ready" again (no new upload)');
select tests.throws($$insert into public.files (id, owner, name, mime_type, size_bytes, status) values (gen_random_uuid(), tests.id('dana'), 'x.pdf', 'application/pdf', 1, 'ready')$$, 'invalid:status',
  '13A files: outside a restore a file still cannot be created "ready"');

insert into public.quick_notes (owner, body) values (tests.id('dana'), 's13a note');
select tests.login('dana');
set role authenticated;
insert into t13a values ('qbatch', to_jsonb(public.trash_delete('quick_notes', (select array_agg(id) from public.quick_notes where owner = tests.id('dana')))));
insert into t13a values ('qpurge', to_jsonb(public.trash_purge((select (v #>> '{}')::uuid from t13a where k = 'qbatch'))));
reset role;
select tests.ok((select (v #>> '{}')::int = 1 from t13a where k = 'qpurge') and not exists (select 1 from public.trash_rows where batch_id = (select (v #>> '{}')::uuid from t13a where k = 'qbatch')),
  '13A purge: "delete for ever" removes the batch and every copied row');

-- a folder takes its sub-folders and the files inside them, in one batch, and comes back whole
insert into public.library_folders (id, owner, name) values ('13a00000-0000-4000-8000-000000000001', tests.id('dana'), 't13a top');
insert into public.library_folders (id, owner, name, parent_id) values ('13a00000-0000-4000-8000-000000000002', tests.id('dana'), 't13a sub', '13a00000-0000-4000-8000-000000000001');
insert into public.files (id, owner, folder_id, name, mime_type, size_bytes) values ('13a00000-0000-4000-8000-000000000003', tests.id('dana'), '13a00000-0000-4000-8000-000000000002', 't13a.pdf', 'application/pdf', 5);
select tests.login('dana');
set role authenticated;
insert into t13a values ('dbatch', to_jsonb(public.trash_delete('library_folders', array['13a00000-0000-4000-8000-000000000001'::uuid])));
reset role;
select tests.ok(not exists (select 1 from public.files where id = '13a00000-0000-4000-8000-000000000003') and not exists (select 1 from public.library_folders where name like 't13a %')
                and (select cardinality(file_paths) = 1 and item_count = 1 from public.trash_batches where id = (select (v #>> '{}')::uuid from t13a where k = 'dbatch')),
  '13A folders: the folder, its sub-folder and the file inside go together (one batch, its file listed)');
select tests.login('dana');
set role authenticated;
select public.trash_restore((select (v #>> '{}')::uuid from t13a where k = 'dbatch'));
reset role;
select tests.ok((select count(*) from public.library_folders where name like 't13a %') = 2 and exists (select 1 from public.files where id = '13a00000-0000-4000-8000-000000000003' and folder_id = '13a00000-0000-4000-8000-000000000002'),
  '13A folders: restored whole, the file back in its sub-folder');

-- ---------------------------------------------------------------- 5. limits
select tests.login('dana');
set role authenticated;
select tests.throws($$select public.trash_delete('profiles', array[auth.uid()])$$, 'invalid:kind', '13A limits: only the listed kinds can be sent to the bin');
select tests.throws($$select public.trash_delete('tasks', array[gen_random_uuid()])$$, 'not_found', '13A limits: an unknown id is refused (nothing to delete)');
reset role;
-- a plain delete (not through the bin) leaves nothing behind
select tests.login('dana');
set role authenticated;
delete from public.reminders where owner = auth.uid();
reset role;
select tests.ok(not exists (select 1 from public.trash_rows where tbl = 'reminders'), '13A capture: a delete outside the bin is not copied');
-- expired batches: not restorable; the daily clean-up removes those without files
select tests.login('dana');
set role authenticated;
insert into t13a values ('tbatch', to_jsonb(public.trash_delete('tasks', array[(select id from public.tasks where owner = auth.uid() limit 1)])));
reset role;
update public.trash_batches set expires_at = now() - interval '1 minute' where id = (select (v #>> '{}')::uuid from t13a where k = 'tbatch');
select tests.login('dana');
set role authenticated;
select tests.throws($$select public.trash_restore((select (v #>> '{}')::uuid from t13a where k = 'tbatch'))$$, 'not_found', '13A expiry: after 7 days a batch cannot be restored');
reset role;
select private.trash_expire();
select tests.ok(not exists (select 1 from public.trash_batches where id = (select (v #>> '{}')::uuid from t13a where k = 'tbatch')), '13A expiry: the daily clean-up removes it');
-- without write access: no deleting, no restoring (13L: a new account is free and may write; a suspended one may not)
update public.profiles set status = 'suspended' where id = tests.id('bob');
select tests.login('bob');
set role authenticated;
select tests.throws($$select public.trash_delete('tasks', array[gen_random_uuid()])$$, 'readOnly', '13A read-only: a student without write access (here: suspended) cannot use the bin');
reset role;
update public.profiles set status = 'pending' where id = tests.id('bob');
select tests.ok(not has_function_privilege('anon', 'public.trash_delete(text, uuid[])', 'execute') and not has_function_privilege('anon', 'public.trash_restore(uuid)', 'execute'),
  '13A visitors: the bin functions are closed to visitors');
select tests.logout();
