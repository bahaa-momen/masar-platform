-- =============================================================================
-- Phase 6C — the official public library (Q-42 … Q-47).
-- Runs right after academic_6b.test.sql: Dana and Eli are active students, Fay is pending; the owner
-- and a supervisor ("sup") are staff. Objects are written into storage.objects directly, as the
-- storage service does after its own policy check (the real service is exercised in CI E2E).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. the permission (Q-43 a)
select tests.ok('library.manage' = any (private.perms_of(tests.id('owner'))), 'Q-43: the owner holds library.manage');
select tests.ok(not ('library.manage' = any (private.perms_of(tests.id('sup')))), 'Q-43: a supervisor does not, until granted');
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_library_create('t', '', '', '', '', '', '{}', '', 'a.pdf', 'application/pdf', 10, true)$$, 'forbidden', 'Q-43: without the permission nothing can be added');
select tests.throws('select public.admin_library_usage()', 'forbidden', 'Q-43: nor the space read');
select tests.ok(tests.count('select id from public.public_library_items') = 0, 'Q-43: nor any item seen');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_staff_permissions(tests.id('sup'), array['library.manage'], '{}');
reset role;
select tests.ok('library.manage' = any (private.perms_of(tests.id('sup'))), 'Q-43: the owner grants it to the supervisor');
select tests.login('sup', 'aal1');
set role authenticated;
select tests.throws($$select public.admin_library_create('t', '', '', '', '', '', '{}', '', 'a.pdf', 'application/pdf', 10, true)$$, 'mfa_required', 'D-09: only with two-step verification');
reset role;

-- ---------------------------------------------------------------- 2. adding an item
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_library_create('ملخص', '', '', '', '', '', '{}', '', 'a.pdf', 'application/pdf', 10, false)$$, 'invalid:rights', 'Q-46: refused without the rights confirmation');
select tests.throws($$select public.admin_library_create('ملخص', '', '', '', '', '', '{}', '', 'a.pdf', 'application/pdf', 10, null)$$, 'invalid:rights', 'Q-46: …null is not a confirmation');
select tests.throws($$select public.admin_library_create('  ', '', '', '', '', '', '{}', '', 'a.pdf', 'application/pdf', 10, true)$$, 'invalid:title', '6C: a title is needed');
select tests.throws($$select public.admin_library_create('t', '', '', '', '', '', '{}', '', 'a.exe', 'application/x-msdownload', 10, true)$$, 'invalid:type', '6C: only the approved types');
select tests.throws($$select public.admin_library_create('t', '', '', '', '', '', '{}', '', 'a.pdf', 'application/pdf', 52428801, true)$$, 'invalid:size', '6C: 50 MB per file');
select tests.throws($$select public.admin_library_create('t', '', '', '', '', '', array['x','X'], '', 'a.pdf', 'application/pdf', 1, true)$$, 'invalid:tags', '6C: tags follow the library rules');
select tests.throws($$select public.admin_library_create('t', '', '', '', '', '', '{}', '', 'a/b.pdf', 'application/pdf', 1, true)$$, 'invalid:fileName', '6C: no slash in a file name');
create temp table lib_new as
  select public.admin_library_create(' ملخص الإحصاء 1 ', 'الفصل الأول كاملًا', 'جامعة بيرزيت', 'علم الحاسوب', 'الإحصاء', 'STAT 101',
    array['ملخص',' نهائي '], 'د. أحمد', 'ملخص.pdf', 'application/pdf', 3000, true) as r;
reset role;
insert into tests.ids select 'pl1', (r ->> 'id')::uuid from lib_new;
select tests.ok((select r ->> 'storage_path' = 'items/' || (r ->> 'id') from lib_new), '6C: the database decides where the object goes');
select tests.ok((select status = 'uploading' and title = 'ملخص الإحصاء 1' and tags = array['ملخص','نهائي'] and rights_confirmed and created_by = tests.id('sup')
  from public.public_library_items where id = tests.id('pl1')), '6C: the item is stored trimmed, uploading, with the confirmation and its uploader');
-- storage: upload only where an uploading item says, by staff with the permission
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.public_library_items') = 0, '6C: a student never sees an item being uploaded');
select tests.throws(format($q$insert into storage.objects (bucket_id, name, metadata) values ('public-library', %L, '{"size": 3000}')$q$, 'items/' || tests.id('pl1')::text),
  'row-level security', '6C storage: a student cannot upload into the public library');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws(format($q$insert into storage.objects (bucket_id, name, metadata) values ('public-library', %L, '{"size": 1}')$q$, 'items/' || gen_random_uuid()::text),
  'row-level security', '6C storage: no upload without an item');
select tests.ok(tests.affected(format($q$insert into storage.objects (bucket_id, name, metadata) values ('public-library', %L, '{"size": 2900}')$q$, 'items/' || tests.id('pl1')::text)) = 1,
  '6C storage: the supervisor uploads the object');
select tests.ok(public.admin_library_finalize(tests.id('pl1')) = 2900, '6C: finalize takes the real size from storage');
select tests.throws(format('select public.admin_library_finalize(%L)', tests.id('pl1')), 'not_found', '6C: …only once');
select tests.throws(format($q$insert into storage.objects (bucket_id, name, metadata) values ('public-library', %L, '{"size": 9}')$q$, 'items/' || tests.id('pl1')::text),
  'row-level security', '6C storage: a finished item''s object is never replaced');
select tests.ok((select status = 'draft' and size_bytes = 2900 from public.public_library_items where id = tests.id('pl1')), '6C: the item is a draft');
reset role;

-- ---------------------------------------------------------------- 3. drafts stay with staff; publishing
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.public_library_items') = 0, '6C: a draft is not seen by students');
select tests.ok(tests.count($$select * from storage.objects where bucket_id = 'public-library'$$) = 0, '6C storage: …nor its object (no signed link)');
select tests.throws(format($q$insert into public.public_library_saves (item_id) values (%L)$q$, tests.id('pl1')), 'notFound:public_library_items', '6C: a draft cannot be saved');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select public.admin_library_publish(tests.id('pl1'), true);
select tests.throws(format('select public.admin_library_publish(%L, true)', tests.id('pl1')), 'state', '6C: publishing twice is refused');
reset role;
select tests.ok((select status = 'published' and published_at is not null from public.public_library_items where id = tests.id('pl1')), '6C: published');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.public_library_items') = 1, 'Q-47: Dana sees the published item');
select tests.ok(tests.count($$select * from storage.objects where bucket_id = 'public-library'$$) = 1, '6C storage: …and may read its object (signed link)');
select tests.throws('select created_by from public.public_library_items', 'permission denied', '6C: who uploaded it is not shown to students');
select tests.throws($$update public.public_library_items set title = 'x'$$, 'permission denied', '6C: …no write right at all');
select tests.throws($$delete from public.public_library_items$$, 'permission denied', '6C: …nor delete');
-- (the storage service refuses direct SQL deletes on the real stack; the delete policy's test is has_perm, checked here, and the real delete runs in CI E2E)
select tests.ok(not private.has_perm('library.manage'), '6C storage: nor delete its object (the delete policy needs library.manage)');
select tests.throws(format('select public.admin_library_publish(%L, false)', tests.id('pl1')), 'mfa_required', '6C: nor hide it');
reset role;
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select id from public.public_library_items') = 1, 'Q-47: every subscriber sees it (Eli too)');
reset role;
-- 13L (owner, 19:11): the public library is for subscribers only — a free account (never subscribed) sees nothing
select tests.login('fay');
set role authenticated;
select tests.ok((public.my_account() ->> 'access') = 'free' and tests.count('select id from public.public_library_items') = 0, '13L 6C: a free account sees no public item');
select tests.throws(format('insert into public.public_library_saves (item_id) values (%L)', tests.id('pl1')), 'notFound:public_library_items', '13L 6C: …and cannot save one');
reset role;
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.ok(tests.count('select id from public.public_library_items') = 0, 'D-04 6C: a suspended account sees nothing');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select id from public.public_library_items$$, 'permission denied', 'anon 6C: no access');
reset role;

-- ---------------------------------------------------------------- 4. «أضف إلى مكتبتي» (Q-45 a)
select tests.login('dana');
set role authenticated;
insert into public.public_library_saves (item_id) values (tests.id('pl1'));
select tests.ok((select title = 'ملخص الإحصاء 1' from public.public_library_saves), 'Q-45: Dana saves it; the title is kept with the shortcut');
select tests.throws(format($q$insert into public.public_library_saves (item_id) values (%L)$q$, tests.id('pl1')), 'duplicate key', 'Q-45: saved once');
select tests.ok(public.my_storage_quota() > 0 and (select coalesce(sum(size_bytes), 0) from public.files where name = 'ملخص.pdf') = 0, 'Q-45: a shortcut is not a copy (no file, no space used)');
select tests.throws($$update public.public_library_saves set title = 'x'$$, 'permission denied', 'Q-45: a shortcut is never edited');
reset role;
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.public_library_saves') = 0, 'isolation 6C: Eli sees none of Dana''s saves');
select tests.ok(tests.affected('delete from public.public_library_saves') = 0, 'isolation 6C: nor deletes them');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.public_library_saves') = 0, 'privacy 6C: the owner sees nobody''s saves');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.public_library_saves') = 0, 'privacy 6C: nor staff managing the library');
reset role;

-- ---------------------------------------------------------------- 5. editing, hiding (saves stay)
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_library_update(%L, '', '', '', '', '', '', '{}', '')$q$, tests.id('pl1')), 'invalid:title', '6C: an edit keeps a title');
select public.admin_library_update(tests.id('pl1'), 'ملخص الإحصاء (محدّث)', '', 'جامعة بيرزيت', 'علم الحاسوب', 'الإحصاء', 'STAT 101', array['ملخص'], '');
select public.admin_library_publish(tests.id('pl1'), false);
reset role;
select tests.ok((select title = 'ملخص الإحصاء (محدّث)' and author = '' and status = 'draft' from public.public_library_items where id = tests.id('pl1')), '6C: edited, then hidden');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.public_library_saves') = 1 and tests.count('select id from public.public_library_items') = 0,
  '6C: hidden — Dana''s shortcut stays, the item is not reachable');
select tests.ok(tests.affected('delete from public.public_library_saves') = 1, 'Q-45: she can remove her shortcut');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select public.admin_library_publish(tests.id('pl1'), true);
reset role;
select tests.login('dana');
set role authenticated;
insert into public.public_library_saves (item_id) values (tests.id('pl1'));
reset role;

-- ---------------------------------------------------------------- 6. read-only and locked (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_6c: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.public_library_items') = 0
  and tests.count($$select * from storage.objects where bucket_id = 'public-library'$$) = 0, '13L 6C: after expiry (free) the public library is closed — subscribers only');
select tests.ok(tests.count('select * from public.public_library_saves') = 1, '13L 6C: …her shortcut is kept (nothing deleted), and opens again when she renews');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.public_library_items') + tests.count('select * from public.public_library_saves')
  + tests.count($$select * from storage.objects where bucket_id = 'public-library'$$) = 0, '13L/D-04 6C: suspended sees nothing');
reset role;
select tests.ok((select count(*) from public.public_library_saves where owner = tests.id('dana')) = 1, '13L/D-04 6C: suspended deletes nothing');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- ---------------------------------------------------------------- 7. the limit (Q-44 a)
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok((select (u ->> 'used_bytes')::bigint = 2900 and (u ->> 'quota_mb')::int = 1024 from (select public.admin_library_usage() u) x), 'Q-44: 1 GB by default, the used space counted');
select tests.throws('select public.admin_library_quota_set(2048)', 'forbidden', 'Q-44: only the owner changes the limit');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws('select public.admin_library_quota_set(50)', 'invalid:libraryQuota', 'Q-44: under 100 MB refused');
select public.admin_library_quota_set(100);
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
create temp table lib_many as
  select public.admin_library_create('ملف ' || g, '', '', '', '', '', '{}', '', 'f' || g || '.mp4', 'video/mp4', 50000000, true) as r from generate_series(1, 2) g;
select tests.throws($$select public.admin_library_create('أكثر', '', '', '', '', '', '{}', '', 'over.mp4', 'video/mp4', 5000000, true)$$, 'limit:storage', 'Q-44: past the limit an upload is refused');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_library_quota_set(1024);
reset role;
select tests.ok((select count(*) from public.audit_log where action = 'settings.library_quota') = 2, 'Q-44: every change of the limit is audited');

-- ---------------------------------------------------------------- 8. deleting (the object first, then the item)
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(private.has_perm('library.manage'), '6C storage: staff with the permission pass the delete policy (the real delete: CI E2E)');
select public.admin_library_delete(tests.id('pl1'));
select public.admin_library_delete((r ->> 'id')::uuid) from lib_many;
select tests.ok(tests.count('select id from public.public_library_items') = 0, '6C: the items are deleted for real');
reset role;
select tests.ok((select item_id is null and title = 'ملخص الإحصاء (محدّث)' from public.public_library_saves where owner = tests.id('dana')), '6C: Dana''s shortcut stays, marked unavailable');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected('delete from public.public_library_saves where item_id is null') = 1, '6C: …and she can remove it');
reset role;

-- ---------------------------------------------------------------- 9. audit
select tests.ok((select array_agg(action order by id) from public.audit_log where target_kind = 'library' and target_id = tests.id('pl1')::text)
  = array['library.upload','library.publish','library.update','library.unpublish','library.publish','library.delete'],
  '6C: upload, publish, edit, hide, publish and delete are all in the audit log');
select tests.ok((select actor_id = tests.id('sup') and before ->> 'title' = 'ملخص الإحصاء 1' and after ->> 'title' = 'ملخص الإحصاء (محدّث)' and before ->> 'author' = 'د. أحمد'
  from public.audit_log where action = 'library.update'), '6C: the audit shows who and what changed');
select tests.ok(not exists (select 1 from public.audit_log where target_kind = 'library' and target_id in (select r ->> 'id' from lib_many)),
  '6C: an upload that never finished leaves no audit line');
select tests.throws($$delete from public.audit_log where target_kind = 'library'$$, 'append-only', '6C: the audit stays append-only');

-- ---------------------------------------------------------------- 10. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'public_library_saves') = 4
  and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'public_library_saves'
                    and ((coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)' or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)')),
  'catalog 6C: the saves have the 4 fixed policies, none for staff');
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'public_library_items') = 1
  and (select cmd from pg_policies where schemaname = 'public' and tablename = 'public_library_items') = 'SELECT'
  and not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name = 'public_library_items'
                    and grantee in ('anon','authenticated') and privilege_type <> 'SELECT'),
  'catalog 6C: items are read-only to the API; every change goes through the audited functions');
select tests.ok((select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'public_library_objects_%') = 3
  and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'public_library_objects_%' and cmd = 'UPDATE'),
  'catalog 6C: storage — read / upload / delete, no overwrite');
select tests.ok((select not public and file_size_limit = 52428800 and 'application/pdf' = any (allowed_mime_types) and not ('application/x-msdownload' = any (allowed_mime_types))
  from storage.buckets where id = 'public-library'), 'catalog 6C: the bucket is private, 50 MB per file, approved types only');
select tests.ok(not ('library.manage' = any (private.owner_only())) and 'library.manage' = any (private.role_grantable('admin'))
  and 'library.manage' = any (private.role_grantable('supervisor')) and not ('library.manage' = any (private.role_defaults('admin'))),
  'catalog 6C: library.manage is the owner''s by default and grantable to admins and supervisors');

select format('PASS: %s assertions', count(*)) as result from tests.log;
