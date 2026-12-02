-- =============================================================================
-- Phase 3A — semesters, courses, specializations (master prompt §8, §14, §42).
-- Runs right after rls_isolation.test.sql in the same database (it reuses the tests.*
-- helpers and the owner/admin/sup accounts created there). Fail-fast like that file.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. two active students, one pending
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  (gen_random_uuid(), 'dana@test.local', '{"display_name":"Dana"}', '{}'),
  (gen_random_uuid(), 'eli@test.local',  '{"display_name":"Eli"}',  '{}'),
  (gen_random_uuid(), 'fay@test.local',  '{"display_name":"Fay"}',  '{}');
insert into tests.ids select split_part(email, '@', 1), id from auth.users where email in ('dana@test.local','eli@test.local','fay@test.local');
update public.subscriptions set status = 'active', starts_at = now(), expires_at = now() + interval '30 days'
 where student_id in (tests.id('dana'), tests.id('eli'));
update public.profiles set status = 'active' where id in (tests.id('dana'), tests.id('eli'));
select tests.ok(private.access_state(tests.id('dana')) = 'active' and private.access_state(tests.id('fay')) = 'free', '3A setup: Dana and Eli active, Fay new (13L: free, not pending)');

-- ---------------------------------------------------------------- 2. Dana builds her semester
select tests.login('dana');
set role authenticated;
insert into public.specializations (name) values ('Electrical Engineering');
insert into public.semesters (name, starts_on, ends_on, is_current) values ('Fall 2026', '2026-09-01', '2027-01-20', true);
insert into public.courses (semester_id, specialization_id, name, code, section, instructors, credits, color, icon)
  select s.id, p.id, 'Circuits 1', 'EE201', '2', array['  Dr. Sami  ', '', 'Eng. Sara'], 3, 'gold', 'layers'
    from public.semesters s, public.specializations p;
select tests.ok(tests.count('select * from public.semesters') = 1 and tests.count('select * from public.courses') = 1, '3A: Dana creates and reads her semester and course');
select tests.ok((select owner from public.courses limit 1) = auth.uid(), '3A: owner is set from the session (not from the client)');
select tests.ok((select instructors from public.courses limit 1) = array['Dr. Sami', 'Eng. Sara'], 'D-21: instructor names trimmed, empty ones dropped');
reset role;
insert into tests.ids select 'dana_sem', id from public.semesters where owner = tests.id('dana');
insert into tests.ids select 'dana_course', id from public.courses where owner = tests.id('dana');
insert into tests.ids select 'dana_spec', id from public.specializations where owner = tests.id('dana');

-- ---------------------------------------------------------------- 3. Eli cannot reach Dana's rows (§42)
select tests.login('eli');
set role authenticated;
insert into public.semesters (name, starts_on, ends_on) values ('Fall 2026', '2026-09-01', '2027-01-20');
select tests.ok(tests.count('select * from public.courses') = 0 and tests.count('select * from public.specializations') = 0, 'isolation 3A: Eli sees none of Dana''s courses or specializations');
select tests.ok(tests.count(format('select * from public.courses where id = %L', tests.id('dana_course'))) = 0, 'isolation 3A: reading Dana''s course by its id returns nothing');
select tests.ok(tests.count(format('select * from public.semesters where id = %L', tests.id('dana_sem'))) = 0, 'isolation 3A: reading Dana''s semester by its id returns nothing');
select tests.ok(tests.affected(format($q$update public.courses set name = 'hacked' where id = %L$q$, tests.id('dana_course'))) = 0, 'isolation 3A: Eli cannot update Dana''s course');
select tests.ok(tests.affected(format($q$update public.semesters set name = 'hacked' where id = %L$q$, tests.id('dana_sem'))) = 0, 'isolation 3A: Eli cannot update Dana''s semester');
select tests.ok(tests.affected(format($q$delete from public.courses where id = %L$q$, tests.id('dana_course'))) = 0, 'isolation 3A: Eli cannot delete Dana''s course');
select tests.ok(tests.affected(format($q$delete from public.semesters where id = %L$q$, tests.id('dana_sem'))) = 0, 'isolation 3A: Eli cannot delete Dana''s semester');
select tests.ok(tests.affected(format($q$delete from public.specializations where id = %L$q$, tests.id('dana_spec'))) = 0, 'isolation 3A: Eli cannot delete Dana''s specialization');
select tests.throws(format($q$insert into public.courses (owner, semester_id, name) values (%L, %L, 'forged')$q$, tests.id('dana'), tests.id('dana_sem')), 'row-level security', 'isolation 3A: Eli cannot write a course as Dana');
select tests.throws(format($q$insert into public.courses (semester_id, name) values (%L, 'mine')$q$, tests.id('dana_sem')), 'foreign key', 'isolation 3A: Eli cannot attach a course to Dana''s semester');
insert into public.courses (semester_id, name) select id, 'Eli course' from public.semesters;
select tests.throws(format($q$update public.courses set semester_id = %L$q$, tests.id('dana_sem')), 'foreign key', 'isolation 3A: Eli cannot move his course into Dana''s semester');
select tests.throws(format($q$update public.courses set specialization_id = %L$q$, tests.id('dana_spec')), 'foreign key', 'isolation 3A: Eli cannot use Dana''s specialization');
reset role;
select tests.ok((select name from public.courses where id = tests.id('dana_course')) = 'Circuits 1', 'isolation 3A: Dana''s course unchanged after Eli''s attempts');

-- ---------------------------------------------------------------- 4. pending, anonymous and staff see nothing (§34)
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.ok(tests.count('select * from public.semesters') = 0, 'gate 3A: a suspended student reads nothing');
select tests.throws($$insert into public.semesters (name, starts_on, ends_on) values ('x', '2026-09-01', '2027-01-01')$$, 'row-level security', 'gate 3A: a suspended student cannot write');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select * from public.courses$$, 'permission denied', 'anon 3A: no access to courses');
select tests.throws($$select * from public.semesters$$, 'permission denied', 'anon 3A: no access to semesters');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.courses') = 0 and tests.count('select * from public.semesters') = 0
  and tests.count('select * from public.specializations') = 0, 'privacy 3A: the owner at AAL2 sees no semester, course or specialization');
select tests.ok(tests.affected(format($q$update public.courses set notes = 'x' where id = %L$q$, tests.id('dana_course'))) = 0, 'privacy 3A: the owner cannot edit a student''s course');
select tests.ok(tests.affected(format($q$delete from public.courses where id = %L$q$, tests.id('dana_course'))) = 0, 'privacy 3A: the owner cannot delete a student''s course');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.courses') = 0, 'privacy 3A: a supervisor sees no courses');
reset role;

-- ---------------------------------------------------------------- 5. data rules
select tests.login('dana');
set role authenticated;
select tests.throws($$insert into public.semesters (name, starts_on, ends_on) values ('Bad', '2027-02-01', '2027-01-01')$$, 'semesters_dates', 'rules: a semester ends after it starts');
select tests.throws($$insert into public.semesters (name, starts_on, ends_on) values ('Long', '2026-01-01', '2027-06-01')$$, 'semesters_dates', 'rules: a semester is at most a year');
select tests.throws($$insert into public.semesters (name, starts_on, ends_on) values ('fall 2026', '2026-09-01', '2027-01-20')$$, 'semesters_name_unique', 'rules: semester names are unique per student (case-insensitive)');
select tests.throws($$insert into public.semesters (name, starts_on, ends_on) values (' Spaces ', '2026-09-01', '2027-01-20')$$, 'check constraint', 'rules: names are stored trimmed');
select tests.throws(format($q$insert into public.courses (semester_id, name, code) values (%L, 'Copy', 'ee201')$q$, tests.id('dana_sem')), 'courses_code_unique', 'rules: a course code appears once per semester');
insert into public.semesters (name, starts_on, ends_on) values ('Spring 2027', '2027-02-01', '2027-06-15');
insert into public.courses (semester_id, name, code, credits) select id, 'Circuits 1 (retake)', 'EE201', 2.5 from public.semesters where name = 'Spring 2027';
select tests.ok(tests.count($$select * from public.courses where code = 'EE201'$$) = 2, 'rules: the same code is allowed in another semester; half credits allowed');
select tests.throws(format($q$insert into public.courses (semester_id, name, credits) values (%L, 'x', 2.3)$q$, tests.id('dana_sem')), 'check constraint', 'rules: credits in steps of 0.5');
select tests.throws(format($q$insert into public.courses (semester_id, name, credits) values (%L, 'x', 25)$q$, tests.id('dana_sem')), 'check constraint', 'rules: credits at most 20');
select tests.throws(format($q$insert into public.courses (semester_id, name, color) values (%L, 'x', 'pink')$q$, tests.id('dana_sem')), 'check constraint', 'rules: colour from the approved set only');
select tests.throws(format($q$insert into public.courses (semester_id, name, status) values (%L, 'x', 'failed')$q$, tests.id('dana_sem')), 'check constraint', 'rules: status from the approved set only');
select tests.throws(format($q$insert into public.courses (semester_id, name, instructors) values (%L, 'x', array['a','b','c','d','e','f'])$q$, tests.id('dana_sem')), 'check constraint', 'rules: at most 5 instructors');
select tests.throws(format($q$insert into public.courses (semester_id, name, instructors) values (%L, 'x', array[repeat('n', 81)])$q$, tests.id('dana_sem')), 'invalid:instructor', 'rules: an instructor name is at most 80 characters');
select tests.throws(format($q$insert into public.courses (semester_id, name, instructors) values (%L, 'x', array['Dr. A', 'dr. a'])$q$, tests.id('dana_sem')), 'invalid:instructor_duplicate', 'rules: no duplicate instructors');
select tests.throws(format($q$update public.courses set owner = %L where id = %L$q$, tests.id('eli'), tests.id('dana_course')), 'permission denied', 'rules: the owner of a row cannot be changed');
select tests.throws(format($q$update public.courses set created_at = now() - interval '1 year' where id = %L$q$, tests.id('dana_course')), 'permission denied', 'rules: timestamps are not writable');
select tests.ok(tests.affected(format($q$update public.courses set archived_at = now() where id = %L$q$, tests.id('dana_course'))) = 1, 'Q-4: archive a course');
select tests.ok(tests.affected(format($q$update public.courses set archived_at = null where id = %L$q$, tests.id('dana_course'))) = 1, 'Q-4: archiving is reversible');

-- ---------------------------------------------------------------- 6. one current semester (Q-3 a)
update public.semesters set is_current = true where name = 'Spring 2027';
select tests.ok(tests.count('select * from public.semesters where is_current') = 1
  and (select name from public.semesters where is_current) = 'Spring 2027', 'Q-3: choosing a new current semester clears the previous one');
insert into public.semesters (name, starts_on, ends_on, is_current) values ('Summer 2027', '2027-06-20', '2027-08-20', true);
select tests.ok((select name from public.semesters where is_current) = 'Summer 2027', 'Q-3: a new semester created as current takes over');
update public.semesters set is_current = false where name = 'Summer 2027';
select tests.ok(tests.count('select * from public.semesters where is_current') = 0, 'Q-3: having no current semester is allowed');
reset role;
select tests.ok((select count(*) from public.semesters where owner = tests.id('eli') and is_current) = 0
  and (select count(*) from public.semesters where owner = tests.id('eli')) = 1, 'Q-3: Dana''s choice never touches Eli''s semesters');

-- ---------------------------------------------------------------- 7. deleting (Q-4 a)
select tests.login('dana');
set role authenticated;
select tests.throws(format($q$delete from public.semesters where id = %L$q$, tests.id('dana_sem')), 'foreign key', 'Q-4: a semester that still has courses cannot be deleted');
select tests.ok(tests.affected($$delete from public.specializations$$) = 1, 'Q-4: a specialization can be deleted');
select tests.ok((select specialization_id is null from public.courses where id = tests.id('dana_course')), 'Q-4: its courses stay, without a specialization');
select tests.ok(tests.affected($$delete from public.courses where name = 'Circuits 1 (retake)'$$) = 1, 'Q-4: Dana deletes her own course');
select tests.ok(tests.affected($$delete from public.semesters where name = 'Spring 2027'$$) = 1, 'Q-4: an empty semester can be deleted');

-- ---------------------------------------------------------------- 8. limits (protection against runaway clients)
do $$ begin for i in 1..37 loop insert into public.semesters (name, starts_on, ends_on) values ('S' || i, '2020-01-01', '2020-06-01'); end loop; end $$;
select tests.ok(tests.count('select * from public.semesters') = 39, 'limit: 39 semesters stored');
insert into public.semesters (name, starts_on, ends_on) values ('S40', '2020-01-01', '2020-06-01');
select tests.throws($$insert into public.semesters (name, starts_on, ends_on) values ('S41', '2020-01-01', '2020-06-01')$$, 'limit:semesters', 'limit: the 41st semester is refused with a clear reason');
delete from public.semesters where name ~ '^S[0-9]+$';
reset role;

-- ---------------------------------------------------------------- 9. subscription states (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_3a: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.courses') = 1 and tests.count('select * from public.semesters') = 2, 'D-04 3A: read-only can still read courses and semesters');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.courses') = 0, '13L/D-04 3A: suspended hides the courses');
reset role;
select tests.ok((select count(*) from public.courses where owner = tests.id('dana')) = 1
  and (select count(*) from public.semesters where owner = tests.id('dana')) = 2, '13L/D-04 3A: suspended keeps every course and semester (nothing deleted)');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');
select tests.throws(format($q$delete from auth.users where id = %L$q$, tests.id('dana')), 'foreign key', 'retention 3A: an account with courses cannot be deleted by cascade');

-- ---------------------------------------------------------------- 10. catalog: the fixed pattern, no staff policy
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('specializations','semesters','courses')) = 12,
  'catalog 3A: exactly 4 policies (read/insert/update/delete) per academic table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('specializations','semesters','courses')
     and (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'), 'catalog 3A: no staff policy on any academic table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('specializations','semesters','courses')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 3A: every policy is owner + content gate');
select tests.ok(not exists (
  select 1 from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('specializations','semesters','courses') and grantee = 'anon'), 'catalog 3A: anon holds no rights on academic tables');

-- ---------------------------------------------------------------- summary
select format('PASS: %s assertions', count(*)) as result from tests.log;
