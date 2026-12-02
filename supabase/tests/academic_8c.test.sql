-- =============================================================================
-- Phase 8C — personal_space, the avatars bucket, daily_tips (plan docs/phase8-plan.md §8C,
-- Q-63, Q-65). Runs right after academic_8b.test.sql. Objects are written into storage.objects
-- directly, as the storage service does after its policy check (the real service: CI E2E).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. personal_space
select tests.login('dana');
set role authenticated;
insert into public.personal_space (home_order, home_hidden, nav_order, motivation, tasks_view, calendar_view, show_verses, show_tip)
  values ('{tasks,today,exams}', '{grades}', '{courses,home}', 'Keep going', 'today', 'week', false, true);
select tests.ok((select owner = auth.uid() and tasks_view = 'today' and calendar_view = 'week' and not show_verses from public.personal_space), 'space: Dana saves hers (owner from the session)');
select tests.throws($$insert into public.personal_space (motivation) values ('x')$$, 'limit:personal_space', 'space: one row per student');
select tests.throws($$update public.personal_space set home_order = '{tasks,tasks}'$$, 'check constraint', 'space: no widget twice');
select tests.throws($$update public.personal_space set home_hidden = '{unknown}'$$, 'check constraint', 'space: known widgets only');
select tests.throws($$update public.personal_space set nav_order = '{admin}'$$, 'check constraint', 'space: known sections only');
select tests.throws($$update public.personal_space set motivation = repeat('m', 201)$$, 'check constraint', 'space: message 200 characters at most');
select tests.throws($$update public.personal_space set tasks_view = 'done'$$, 'check constraint', 'space: tasks view from the list');
select tests.throws($$update public.personal_space set calendar_view = 'year'$$, 'check constraint', 'space: calendar view from the list');
select tests.throws(format($q$insert into public.personal_space (owner) values (%L)$q$, tests.id('eli')), 'permission denied', 'space: the owner is never written');
reset role;

-- ---------------------------------------------------------------- 2. the profile picture (Q-63)
select tests.login('dana');
set role authenticated;
insert into storage.objects (bucket_id, name, owner) values ('avatars', tests.id('dana')::text || '/avatar', tests.id('dana'));
select tests.ok(tests.count($$select * from storage.objects where bucket_id = 'avatars'$$) = 1, 'avatar: Dana stores and reads her own picture');
select tests.throws(format($q$insert into storage.objects (bucket_id, name) values ('avatars', %L)$q$, tests.id('dana')::text || '/other.png'), 'row-level security', 'avatar: only at {her id}/avatar');
select tests.throws(format($q$insert into storage.objects (bucket_id, name) values ('avatars', %L)$q$, tests.id('eli')::text || '/avatar'), 'row-level security', 'avatar: not in another student''s place');
reset role;
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count($$select * from storage.objects where bucket_id = 'avatars'$$) = 0, 'isolation 8C: Eli cannot read Dana''s picture');
-- the hosted storage blocks plain SQL deletes unless this is set (the Storage API sets it); the policies still decide
set storage.allow_delete_query = 'true';
select tests.ok(tests.affected($$delete from storage.objects where bucket_id = 'avatars'$$) = 0, 'isolation 8C: nor delete it');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count($$select * from storage.objects where bucket_id = 'avatars'$$) = 1, 'Q-63: staff with users.view (the owner) see the picture');
select tests.ok(tests.count('select * from public.personal_space') = 0, 'privacy 8C: but not her space settings');
select tests.throws(format($q$insert into storage.objects (bucket_id, name) values ('avatars', %L)$q$, tests.id('dana')::text || '/avatar'), 'row-level security', 'Q-63: staff cannot write a student''s picture');
reset role;
select tests.login('owner', 'aal1');
set role authenticated;
select tests.ok(tests.count($$select * from storage.objects where bucket_id = 'avatars'$$) = 0, 'D-09: without two-step verification staff see no picture');
reset role;
set role anon;
select tests.throws($$select * from public.personal_space$$, 'permission denied', 'anon 8C: no access');
reset role;
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.throws($$insert into public.personal_space (motivation) values ('x')$$, 'row-level security', 'gate 8C: a suspended student cannot write');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');

-- ---------------------------------------------------------------- 3. daily tips (Q-65 c)
select tests.ok((select count(*) from public.daily_tips) = 24 and (select count(distinct occasion) from public.daily_tips) = 4, 'tips: the first set of 24 tips, four occasions');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.daily_tips') = 24, 'tips: a subscriber reads the active tips');
select tests.throws('select created_by from public.daily_tips', 'permission denied', 'tips: who wrote one is not readable');
select tests.throws($$select public.admin_tip_save(null, 'x', 'general', true)$$, 'mfa_required', 'tips: a student cannot write one');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_tip_save(null, 'x', 'general', true)$$, 'forbidden', 'tips: an admin without announcements.manage cannot');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_tip_save(null, 'A new tip', 'exams', true);
select tests.throws($$select public.admin_tip_save(null, '  ', 'general', true)$$, 'invalid:body', 'tips: not empty');
select tests.throws($$select public.admin_tip_save(null, repeat('t', 301), 'general', true)$$, 'invalid:body', 'tips: 300 characters at most');
select tests.throws($$select public.admin_tip_save(null, 'x', 'summer', true)$$, 'invalid:occasion', 'tips: an occasion from the list');
reset role;
insert into tests.ids select 'tip_new', id from public.daily_tips where body = 'A new tip';
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_tip_save(tests.id('tip_new'), 'A new tip, edited', 'exams', false);
select tests.ok(tests.count('select id from public.daily_tips') = 25, 'tips: staff with the permission read the inactive ones too');
reset role;
select tests.ok((select count(*) from public.audit_log where target_kind = 'tip' and target_id = tests.id('tip_new')::text and action in ('tip.create','tip.update')) = 2, 'audit: create and edit of a tip are logged');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.daily_tips') = 24, 'tips: a turned-off tip is not read by students');
reset role;

-- ---------------------------------------------------------------- 4. read-only and locked (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_8c: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.personal_space') = 1 and tests.count($$select * from storage.objects where bucket_id = 'avatars'$$) = 1
  and tests.count('select id from public.daily_tips') = 24, 'D-04 8C: read-only reads her space, her picture and the tips');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.personal_space') + tests.count('select id from public.daily_tips') = 0, '13L/D-04 8C: suspended hides them');
reset role;
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
delete from public.personal_space;
delete from storage.objects where bucket_id = 'avatars';
reset role;
select tests.ok((select count(*) from storage.objects where bucket_id = 'avatars') = 0, 'avatar: Dana deletes her picture');

-- ---------------------------------------------------------------- 5. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'personal_space') = 4, 'catalog 8C: exactly 4 policies on personal_space');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename = 'personal_space'
     and ((coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)')), 'catalog 8C: owner + content gate, none mentions staff');
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'daily_tips') = 1, 'catalog 8C: tips have one read policy, no write policy');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name in ('personal_space','daily_tips') and grantee = 'anon'), 'catalog 8C: anon holds no rights');
select tests.ok((select not public and file_size_limit = 1048576 from storage.buckets where id = 'avatars'), 'catalog 8C: the avatars bucket is private, 1 MB');

select format('PASS: %s assertions', count(*)) as result from tests.log;
