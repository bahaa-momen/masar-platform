-- =============================================================================
-- Phase 6B — tags, favourites, file links, and the owner-set storage limit (Q-41).
-- Runs right after academic_6a.test.sql: Dana still has file1 ('المحاضرة الأولى.pdf', ready, 1234
-- bytes) and her folders; Eli is active; the owner and a supervisor are staff.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. tags and favourites
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.files set tags = array['امتحان','ملخص'], is_favorite = true where id = %L$q$, tests.id('file1'))) = 1, '6B: Dana tags a file and marks it favourite');
select tests.throws(format($q$update public.files set tags = array['ملخص','ملخص'] where id = %L$q$, tests.id('file1')), 'check constraint', '6B: the same tag twice refused');
select tests.throws(format($q$update public.files set tags = array['A','a'] where id = %L$q$, tests.id('file1')), 'check constraint', '6B: tags differ only by letter case: refused');
select tests.throws(format($q$update public.files set tags = array[repeat('x', 31)] where id = %L$q$, tests.id('file1')), 'check constraint', '6B: a tag over 30 characters refused');
select tests.throws(format($q$update public.files set tags = array[' x'] where id = %L$q$, tests.id('file1')), 'check constraint', '6B: an untrimmed tag refused');
select tests.throws(format($q$update public.files set tags = array['1','2','3','4','5','6','7','8','9','10','11'] where id = %L$q$, tests.id('file1')), 'check constraint', '6B: more than 10 tags refused');
reset role;
select tests.ok((select tags = array['امتحان','ملخص'] and is_favorite from public.files where id = tests.id('file1')), '6B: tags and favourite stored');

-- ---------------------------------------------------------------- 2. links
select tests.login('dana');
set role authenticated;
insert into public.lectures (course_id, title, starts_at) values (tests.id('dana_course'), '6B lecture', '2030-02-01 10:00+02');
insert into public.tasks (course_id, title) values (tests.id('dana_course'), '6B task');
insert into public.exams (course_id, title, starts_at) values (tests.id('dana_course'), '6B exam', '2030-03-01 10:00+02');
reset role;
insert into tests.ids select 'b_lec', id from public.lectures where owner = tests.id('dana') and title = '6B lecture';
insert into tests.ids select 'b_task', id from public.tasks where owner = tests.id('dana') and title = '6B task';
insert into tests.ids select 'b_exam', id from public.exams where owner = tests.id('dana') and title = '6B exam';
select tests.login('dana');
set role authenticated;
insert into public.file_links (file_id, course_id) values (tests.id('file1'), tests.id('dana_course'));
insert into public.file_links (file_id, lecture_id) values (tests.id('file1'), tests.id('b_lec'));
insert into public.file_links (file_id, task_id) values (tests.id('file1'), tests.id('b_task'));
insert into public.file_links (file_id, exam_id) values (tests.id('file1'), tests.id('b_exam'));
select tests.ok(tests.count(format('select * from public.file_links where file_id = %L', tests.id('file1'))) = 4, '6B: one file linked to a course, a lecture, a task and an exam');
select tests.throws(format($q$insert into public.file_links (file_id, course_id) values (%L, %L)$q$, tests.id('file1'), tests.id('dana_course')), 'duplicate key', '6B: the same link twice refused');
select tests.throws(format($q$insert into public.file_links (file_id) values (%L)$q$, tests.id('file1')), 'check constraint', '6B: a link must point to something');
select tests.throws(format($q$insert into public.file_links (file_id, course_id, task_id) values (%L, %L, %L)$q$, tests.id('file1'), tests.id('dana_course'), tests.id('b_task')),
  'check constraint', '6B: …and to one thing only');
select tests.throws(format($q$update public.file_links set course_id = null where file_id = %L$q$, tests.id('file1')), 'permission denied', '6B: a link is never edited (delete and add)');
reset role;
-- Eli cannot link her file to Dana's course, nor Dana's file to her own course, nor see Dana's links
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.file_links') = 0, 'isolation 6B: Eli sees none of Dana''s links');
insert into public.files (name, mime_type, size_bytes) values ('eli.pdf', 'application/pdf', 5);
select tests.throws(format($q$insert into public.file_links (file_id, course_id) select id, %L from public.files where name = 'eli.pdf'$q$, tests.id('dana_course')), 'foreign key', 'isolation 6B: Eli cannot link to Dana''s course');
select tests.throws(format($q$insert into public.file_links (file_id, course_id) values (%L, gen_random_uuid())$q$, tests.id('file1')), 'foreign key', 'isolation 6B: nor link Dana''s file');
select tests.ok(tests.affected('delete from public.file_links') = 0, 'isolation 6B: nor delete Dana''s links');
delete from public.files where name = 'eli.pdf';
reset role;
-- deleting the task removes only that link; the file stays
select tests.login('dana');
set role authenticated;
delete from public.tasks where id = tests.id('b_task');
select tests.ok(tests.count(format('select * from public.file_links where file_id = %L', tests.id('file1'))) = 3
  and tests.count(format('select * from public.files where id = %L', tests.id('file1'))) = 1, '6B: deleting a task removes its link, not the file');
reset role;

-- ---------------------------------------------------------------- 3. Q-41: the limit set by the owner
-- the general limit (owner only)
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws('select public.admin_storage_default_set(1024)', 'forbidden', 'Q-41: a supervisor cannot change the general limit');
select tests.throws(format('select public.admin_student_quota_set(%L, 5000, %L)', tests.id('dana'), 'x'), 'forbidden', 'Q-41: nor a student''s own limit');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok((public.admin_student_storage(tests.id('dana')) ->> 'used_bytes')::bigint >= 1234, 'Q-41: staff with users.view see the space used as a number only');
select tests.throws('select public.admin_storage_default_set(100)', 'invalid:storageQuota', 'Q-41: under 0.5 GB refused');
select tests.throws('select public.admin_storage_default_set(60000)', 'invalid:storageQuota', 'Q-41: over 50 GB refused');
select public.admin_storage_default_set(1024);
select tests.ok((public.admin_storage_settings() ->> 'storage_quota_mb')::int = 1024, 'Q-41: the owner sets the general limit to 1 GB');
reset role;
select tests.login('dana');
set role authenticated;
select tests.ok(public.my_storage_quota() = 1073741824, 'Q-41: Dana''s limit is now 1 GB');
insert into public.files (name, mime_type, size_bytes) select 'q' || g || '.mp4', 'video/mp4', 52428800 from generate_series(1, 20) g;  -- 1000 MB
select tests.throws($$insert into public.files (name, mime_type, size_bytes) values ('over.mp4', 'video/mp4', 52428800)$$, 'limit:storage', 'Q-41: past the new general limit an upload is refused');
reset role;
-- her own limit
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_student_quota_set(tests.id('dana'), 3072, 'تسجيلات محاضرات');
select tests.ok((select (s ->> 'quota_bytes')::bigint = 3221225472 and (s ->> 'custom_mb')::int = 3072 and s ->> 'reason' = 'تسجيلات محاضرات' and (s ->> 'default_mb')::int = 1024
  from (select public.admin_student_storage(tests.id('dana')) s) x), 'Q-41: the owner gives Dana her own 3 GB limit, with a reason');
reset role;
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected($$insert into public.files (name, mime_type, size_bytes) values ('over.mp4', 'video/mp4', 52428800)$$) = 1, 'Q-41: …so the upload now fits');
reset role;
select tests.login('eli');
set role authenticated;
select tests.ok(public.my_storage_quota() = 1073741824, 'Q-41: Eli keeps the general limit');
reset role;
-- lowering under what she uses deletes nothing, only refuses new uploads
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_student_quota_set(tests.id('dana'), 512, '');
reset role;
select tests.ok((select count(*) from public.files where owner = tests.id('dana') and name like 'q%.mp4') = 20, 'Q-41: lowering the limit deletes nothing');
select tests.login('dana');
set role authenticated;
select tests.throws($$insert into public.files (name, mime_type, size_bytes) values ('tiny.txt', 'text/plain', 1)$$, 'limit:storage', 'Q-41: …but refuses new uploads until she is under it');
select tests.ok(tests.affected(format($q$update public.files set name = 'renamed.pdf' where id = %L$q$, tests.id('file1'))) = 1, 'Q-41: renaming still works over the limit');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_student_quota_set(tests.id('dana'), null, null);
select tests.ok((public.admin_student_storage(tests.id('dana')) ->> 'custom_mb') is null, 'Q-41: back to the general limit');
select tests.throws(format('select public.admin_student_quota_set(%L, 2048, null)', tests.id('sup')), 'not_found', 'Q-41: not for a staff account');
select public.admin_storage_default_set(2048);
reset role;
select tests.ok((select count(*) from public.audit_log where action = 'student.storage_quota' and target_id = tests.id('dana')::text) = 3
  and (select count(*) from public.audit_log where action = 'settings.storage_quota') = 2, 'Q-41: every change is in the audit log (old → new)');
select tests.ok((select before ->> 'quota_mb' = '3072' and after ->> 'quota_mb' = '512' from public.audit_log where action = 'student.storage_quota' and target_id = tests.id('dana')::text order by at, id offset 1 limit 1),
  'Q-41: the audit shows the old and the new limit');
select tests.login('dana');
set role authenticated;
select tests.throws('select * from public.storage_quota_overrides', 'permission denied', 'Q-41: a student cannot read the limits table');
select tests.throws(format('select public.admin_student_storage(%L)', tests.id('dana')), 'mfa_required', 'Q-41: nor the admin view');
delete from public.files where name like 'q%.mp4' or name = 'over.mp4';
reset role;
update public.files set name = 'المحاضرة الأولى.pdf' where id = tests.id('file1');

-- ---------------------------------------------------------------- 4. privacy and catalog
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.file_links') = 0, 'privacy 6B: the owner sees no link');
reset role;
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'file_links') = 4
  and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'file_links'
                    and ((coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)' or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members)')),
  'catalog 6B: file_links has the 4 fixed policies, none for staff');
select tests.ok(not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'storage_quota_overrides')
  and not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name = 'storage_quota_overrides' and grantee in ('anon','authenticated')),
  'catalog 6B: the limits table is reached only through the owner functions');
select tests.ok(has_column_privilege('authenticated', 'public.files', 'tags', 'UPDATE') and has_column_privilege('authenticated', 'public.files', 'is_favorite', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.files', 'size_bytes', 'UPDATE'), 'catalog 6B: tags and favourite are the student''s; size still is not');

select format('PASS: %s assertions', count(*)) as result from tests.log;
