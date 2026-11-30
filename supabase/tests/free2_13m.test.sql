-- =============================================================================
-- Phase 13M-1 — the free plan v2: 14 full days for new sign-ups, at most N running courses on the
-- free plan (the student chooses by archiving; nothing deleted), the owner's switch (3 days' warning)
-- and the per-student setting. Runs after free_13l.test.sql, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t13m (k text primary key, u uuid, j jsonb);
grant all on t13m to authenticated, service_role;

reset role;
select tests.ok((select free_course_limit = 4 and free_enabled and free_off_at is null from public.platform_settings where id = 1), '13M: 4 courses, the free plan on');
update public.platform_settings set trial_enabled = true, trial_days = 14, free_storage_mb = 200, free_file_mb = 10, free_ai_uses = 3 where id = 1;

-- ---------------------------------------------------------------- a new sign-up: 14 full days
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  (gen_random_uuid(), 'reem.fm@test.local', '{"display_name":"Reem"}', '{}'),
  (gen_random_uuid(), 'dana.fm@test.local', '{"display_name":"Dana"}', '{}');
insert into tests.ids select split_part(email, '.', 1) || 'FM', id from auth.users where email in ('reem.fm@test.local', 'dana.fm@test.local');
update auth.users set email_confirmed_at = now() where id in (tests.id('reemFM'), tests.id('danaFM'));
select tests.ok((select trial and status = 'active' and expires_at between now() + interval '13 days 23 hours' and now() + interval '14 days 1 hour'
                   from public.subscriptions where student_id = tests.id('reemFM')), '13M: confirming the e-mail starts 14 full days');
select tests.ok(private.access_state(tests.id('reemFM')) = 'active', '13M: …the paid plan in full');

-- ---------------------------------------------------------------- during the trial: no course limit
select tests.login('reemFM');
set role authenticated;
insert into public.semesters (name, starts_on, ends_on, is_current) values ('فصل ريم', '2026-09-01', '2027-01-15', true);
insert into public.courses (semester_id, name) select id, 'مادة ' || g from public.semesters, generate_series(1, 5) g where name = 'فصل ريم';
select tests.ok(tests.count('select * from public.courses') = 5, '13M: on the paid plan 5 running courses are fine');
insert into t13m (k, j) values ('limPaid', public.my_limits());
reset role;
select tests.ok((select (j ->> 'courses_running')::int = 5 and j -> 'courses_limit' = 'null'::jsonb and j ->> 'tier' = 'paid' from t13m where k = 'limPaid'),
  '13M: her counters: 5 running, no limit on the paid plan');

-- the 14 days end → free, with 5 running (above 4): nothing deleted, all readable
update public.subscriptions set expires_at = now() - interval '1 minute' where student_id = tests.id('reemFM');
select tests.ok(private.access_state(tests.id('reemFM')) = 'free', '13M: after the 14 days she is on the free plan');
select tests.login('reemFM');
set role authenticated;
select tests.ok(tests.count('select * from public.courses') = 5, '13M: her 5 courses are all still there and readable');
insert into t13m (k, j) values ('limFree', public.my_limits());
-- above the limit: nothing new on a running course, a new course refused
select tests.throws($$insert into public.tasks (title, course_id) select 'واجب', id from public.courses where name = 'مادة 1'$$, 'limit:courses', '13M: above 4 running, nothing new on a running course');
select tests.throws($$insert into public.courses (semester_id, name) select id, 'مادة 6' from public.semesters where name = 'فصل ريم'$$, 'limit:courses', '13M: a 5th/6th running course is refused');
-- tasks without a course stay free
insert into public.tasks (title) values ('مهمة عامة');
select tests.ok(tests.count($$select * from public.tasks where title = 'مهمة عامة'$$) = 1, '13M: her general tasks are not limited');
-- she chooses: archive one → 4 running → all works again
select tests.ok(tests.affected($$update public.courses set archived_at = now() where name = 'مادة 5'$$) = 1, '13M: she archives one course herself');
insert into public.tasks (title, course_id) select 'واجب', id from public.courses where name = 'مادة 1';
select tests.ok(tests.count($$select * from public.tasks where title = 'واجب'$$) = 1, '13M: at 4 running she adds to a running course again');
-- the archived course: readable, nothing added or changed
select tests.ok(tests.count($$select * from public.courses where name = 'مادة 5'$$) = 1, '13M: the archived course is still readable');
select tests.throws($$insert into public.tasks (title, course_id) select 'واجب ٢', id from public.courses where name = 'مادة 5'$$, 'limit:archived', '13M: nothing new on an archived course');
select tests.throws($$update public.courses set notes = 'x' where name = 'مادة 5'$$, 'limit:archived', '13M: an archived course is not edited on the free plan');
select tests.throws($$update public.courses set archived_at = null where name = 'مادة 5'$$, 'limit:courses', '13M: unarchiving a 5th is refused');
select tests.throws($$insert into public.courses (semester_id, name) select id, 'مادة 6' from public.semesters where name = 'فصل ريم'$$, 'limit:courses', '13M: at 4, a new running course is refused');
-- swap: archive another, then bring the first back
update public.courses set archived_at = now() where name = 'مادة 4';
select tests.ok(tests.affected($$update public.courses set archived_at = null where name = 'مادة 5'$$) = 1, '13M: she swaps which courses run');
-- a finished course does not count
update public.courses set status = 'completed' where name = 'مادة 3';
insert into public.courses (semester_id, name) select id, 'مادة 6' from public.semesters where name = 'فصل ريم';
select tests.ok(tests.count($$select * from public.courses where name = 'مادة 6'$$) = 1, '13M: a finished course frees a place');
-- a past semester's course does not count (and can be added)
insert into public.semesters (name, starts_on, ends_on) values ('فصل سابق', '2025-09-01', '2026-01-15');
insert into public.courses (semester_id, name, status) select id, 'مادة قديمة', 'completed' from public.semesters where name = 'فصل سابق';
select tests.ok(tests.count($$select * from public.courses where name = 'مادة قديمة'$$) = 1, '13M: past semesters are not limited');
reset role;
select tests.ok((select (j ->> 'courses_running')::int = 5 and (j ->> 'courses_limit')::int = 4 and j ->> 'tier' = 'free' from t13m where k = 'limFree'),
  '13M: her counters: 5 running of 4');
select tests.ok(private.running_courses(tests.id('reemFM')) = 4, '13M: now 4 running');

-- the owner's number
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_free_save(200, 10, 3, 0)$$, 'invalid:courses', '13M: 1–20 courses');
select public.admin_free_save(200, 10, 3, 6);
select tests.ok((public.admin_free_get() ->> 'course_limit')::int = 6 and (public.public_pricing() -> 'free' ->> 'courses')::int = 6, '13M: the owner sets 6; the website shows it');
reset role;
select tests.login('reemFM');
set role authenticated;
insert into public.courses (semester_id, name) select id, 'مادة 7' from public.semesters where name = 'فصل ريم';
select tests.ok(private.running_courses(tests.id('reemFM')) = 5, '13M: with 6 she adds a 5th');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_free_save(200, 10, 3, 4);
reset role;

-- a paid student is never limited
update public.subscriptions set expires_at = now() + interval '10 days' where student_id = tests.id('reemFM');
select tests.login('reemFM');
set role authenticated;
insert into public.tasks (title, course_id) select 'واجب مدفوع', id from public.courses where name = 'مادة 1';
update public.courses set notes = 'ok' where name = 'مادة 4';
select tests.ok(tests.count($$select * from public.tasks where title = 'واجب مدفوع'$$) = 1 and tests.count($$select * from public.courses where notes = 'ok'$$) = 1,
  '13M: paid again — everything open, archived included');
reset role;
update public.subscriptions set expires_at = now() - interval '1 minute' where student_id = tests.id('reemFM');

-- ---------------------------------------------------------------- the switch
select tests.login('reemFM');
set role authenticated;
select tests.throws($$select public.admin_free_switch(false)$$, 'mfa_required', '13M: a student cannot switch the free plan');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_free_switch(false)$$, 'forbidden', '13M: a supervisor cannot switch it');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
insert into t13m (k, j) values ('off', public.admin_free_switch(false));
reset role;
select tests.ok((select (j ->> 'off_at')::timestamptz between now() + interval '71 hours' and now() + interval '73 hours' from t13m where k = 'off'), '13M: switched off, it stops in 3 days');
select tests.ok(private.access_state(tests.id('reemFM')) = 'free', '13M: during the 3 days she is still free');
select tests.login('reemFM');
set role authenticated;
select tests.ok((public.my_limits() ->> 'free_ends_at')::timestamptz = (select (j ->> 'off_at')::timestamptz from t13m where k = 'off'), '13M: her app knows when it stops');
reset role;
-- a second «off» keeps the first date
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok((public.admin_free_switch(false) ->> 'off_at') = (select j ->> 'off_at' from t13m where k = 'off'), '13M: switching off again keeps the date');
reset role;
-- the 3 days pass
update public.platform_settings set free_off_at = now() - interval '1 minute' where id = 1;
select tests.ok(private.access_state(tests.id('reemFM')) = 'read_only' and private.access_state(tests.id('danaFM')) = 'active', '13M: after them, without paid time → read only; a paying student unaffected');
select tests.login('reemFM');
set role authenticated;
select tests.ok(tests.count('select * from public.courses') = 8 and tests.count('select * from public.tasks') >= 3, '13M: read only — all her data is there');
select tests.throws($$insert into public.tasks (title) values ('x')$$, 'row-level security', '13M: read only — she cannot write');
select tests.ok((public.my_limits() ->> 'tier') = 'closed', '13M: her counters say closed');
reset role;
-- one student allowed while it is off
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_free_student(tests.id('reemFM'), true, 'حالة خاصة');
select tests.ok((public.admin_free_student_get(tests.id('reemFM')) ->> 'allowed')::boolean and (public.admin_free_student_get(tests.id('reemFM')) ->> 'state') = 'free', '13M: the owner allows the free plan to one student');
reset role;
select tests.ok(exists (select 1 from public.audit_log where action = 'student.free' and target_id = tests.id('reemFM')::text), '13M: …audited');
select tests.ok(exists (select 1 from public.audit_log where action = 'settings.free_switch'), '13M: the switch is audited');
-- on again → free for all at once
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_free_switch(true);
select public.admin_free_student(tests.id('reemFM'), false, 'سحب');
reset role;
select tests.ok(private.free_on() and private.access_state(tests.id('reemFM')) = 'read_only', '13M: on again; withdrawn from one student — she reads only');
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_free_student(tests.id('reemFM'), null, '');
select tests.throws(format('select public.admin_free_student(%L, true, %L)', tests.id('owner'), 'x'), 'notFound:student', '13M: not for staff');
reset role;
select tests.ok(private.access_state(tests.id('reemFM')) = 'free' and not exists (select 1 from public.free_overrides where student_id = tests.id('reemFM')), '13M: back to the platform setting');
select tests.ok(not has_table_privilege('authenticated', 'public.free_overrides', 'select'), '13M: the per-student table is closed to the app');

select tests.ok((select 1) = 1, '13M: done');
