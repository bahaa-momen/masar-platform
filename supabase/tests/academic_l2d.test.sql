-- =============================================================================
-- Section L-2D — weekly study: in-person lectures and attendance (plan docs/l2d-plan.md, W-6 a).
-- Runs after academic_l2c.test.sql in the same database (tests.* helpers, Dana / Eli / the owner).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. defaults (N-2)
select tests.ok((select bool_and(absence_limit is null) from public.courses) and (select bool_and(building = '' and valid_from is null and valid_to is null) from public.timetable_entries)
  and (select bool_and(building = '' and makeup_of is null) from public.lectures), 'L-2D N-2: existing rows get no limit, no building, no dates, no make-up link');

-- ---------------------------------------------------------------- 2. Dana
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.courses set absence_limit = 15 where id = %L$q$, tests.id('dana_course'))) = 1, 'W-6: Dana sets a 15%% absence limit');
select tests.throws(format($q$update public.courses set absence_limit = 60 where id = %L$q$, tests.id('dana_course')), 'check constraint', 'W-6: a limit over 50%% refused');
insert into public.timetable_entries (course_id, weekday, start_time, end_time, building, room, valid_from, valid_to) values (tests.id('dana_course'), 2, '09:00', '10:00', 'Engineering', 'B12', '2030-02-01', '2030-03-01');
select tests.ok(tests.count($$select id from public.timetable_entries where building = 'Engineering' and valid_to = '2030-03-01'$$) = 1, 'L-2D: a slot with a building and its own dates');
select tests.throws($$insert into public.timetable_entries (course_id, weekday, start_time, end_time, valid_from, valid_to) select course_id, 3, '09:00', '10:00', '2030-03-01', '2030-02-01' from public.timetable_entries where building = 'Engineering'$$,
  'check constraint', 'L-2D: a slot ending before it starts refused');
insert into public.lectures (course_id, title, starts_at, attendance, building) values
  (tests.id('dana_course'), 'L2D one', '2030-02-05 09:00+02', 'excused', 'Engineering'),
  (tests.id('dana_course'), 'L2D two', '2030-02-12 09:00+02', 'late', ''),
  (tests.id('dana_course'), 'L2D cancelled', '2030-02-19 09:00+02', 'unrecorded', '');
select tests.ok(tests.count($$select id from public.lectures where title in ('L2D one', 'L2D two') and attendance in ('excused', 'late')$$) = 2, 'W-6: "excused" and "late" are accepted');
select tests.throws($$update public.lectures set attendance = 'sick' where title = 'L2D one'$$, 'check constraint', 'W-6: an unknown attendance refused');
-- make-up: only for a cancelled lecture of the same course
select tests.throws($$insert into public.lectures (course_id, title, starts_at, makeup_of) select course_id, 'L2D makeup', '2030-02-21 09:00+02', id from public.lectures where title = 'L2D cancelled'$$,
  'invalid:makeup', 'L-2D: a make-up for a lecture that is not cancelled refused');
update public.lectures set cancelled_at = now() where title = 'L2D cancelled';
insert into public.lectures (course_id, title, starts_at, makeup_of) select course_id, 'L2D makeup', '2030-02-21 09:00+02', id from public.lectures where title = 'L2D cancelled';
select tests.ok(tests.count($$select m.id from public.lectures m join public.lectures o on o.id = m.makeup_of where m.title = 'L2D makeup' and o.title = 'L2D cancelled'$$) = 1, 'L-2D: the make-up points at the cancelled lecture');
select tests.throws($$update public.lectures set makeup_of = id where title = 'L2D makeup'$$, 'makeup', 'L-2D: a lecture is not its own make-up');
reset role;
-- deleting the cancelled lecture keeps the make-up (the link is cleared)
delete from public.lectures where title = 'L2D cancelled' and owner = tests.id('dana');
select tests.ok((select makeup_of is null from public.lectures where title = 'L2D makeup' and owner = tests.id('dana')), 'L-2D: deleting the cancelled lecture keeps the make-up and clears the link');

-- ---------------------------------------------------------------- 3. isolation, staff, read-only
select tests.login('eli');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.courses set absence_limit = 5 where id = %L$q$, tests.id('dana_course'))) = 0, 'isolation L-2D: Eli cannot change her absence limit');
select tests.ok(tests.affected($$update public.lectures set attendance = 'excused' where title = 'L2D two'$$) = 0, 'isolation L-2D: Eli cannot change her attendance');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count($$select id from public.lectures where title like 'L2D %'$$) + tests.count($$select id from public.timetable_entries where building <> ''$$) = 0, 'privacy L-2D: the owner reads none of it');
reset role;
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_l2d: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count($$select id from public.lectures where title like 'L2D %'$$) = 3, 'D-04 L-2D: read-only reads them');
reset role;
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';

delete from public.lectures where owner = tests.id('dana') and title like 'L2D %';
delete from public.timetable_entries where owner = tests.id('dana') and building = 'Engineering';
update public.courses set absence_limit = null where id = tests.id('dana_course');
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('lectures','timetable_entries','courses')) = 12, 'catalog L-2D: the policies are unchanged');

select format('PASS: %s assertions', count(*)) as result from tests.log;
