-- =============================================================================
-- Section L-1 — online and recorded lectures (plan docs/l1-plan.md; L1-1 … L1-4).
-- Runs right after academic_5b.test.sql in the same database: it reuses the tests.* helpers,
-- the accounts (Dana and Eli active) and Dana's 3B-1 slot and lectures.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. defaults: rows written the old way (N-2)
select tests.ok((select bool_and(delivery = 'in_person' and meeting_url = '') from public.timetable_entries)
  and (select bool_and(delivery = 'in_person' and meeting_url = '' and recording_url = '') from public.lectures),
  'L-1 N-2: existing slots and lectures default to in person, no link');

-- ---------------------------------------------------------------- 2. Dana sets a slot and lectures online
-- (Dana's 3B-1 slot was deleted by the 3B-1 tests: a new one, written the old way.)
select tests.login('dana');
set role authenticated;
insert into public.timetable_entries (course_id, weekday, start_time, end_time) values (tests.id('dana_course'), 3, '12:00', '13:00');
insert into public.lectures (course_id, title, starts_at, duration_minutes, room) values
  (tests.id('dana_course'), 'L1 first', '2030-01-02 12:00+02', 90, 'B201'), (tests.id('dana_course'), 'L1 second', '2030-01-09 12:00+02', 90, 'B201');
reset role;
insert into tests.ids select 'l1_entry', id from public.timetable_entries where owner = tests.id('dana') and weekday = 3 and start_time = '12:00';
insert into tests.ids select 'l1_lec1', id from public.lectures where owner = tests.id('dana') and title = 'L1 first';
insert into tests.ids select 'l1_lec2', id from public.lectures where owner = tests.id('dana') and title = 'L1 second';
select tests.ok((select delivery = 'in_person' and meeting_url = '' from public.timetable_entries where id = tests.id('l1_entry')), 'L-1 N-2: a slot inserted without the new columns is in person');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.timetable_entries set delivery = 'online', meeting_url = 'https://zoom.us/j/123?pwd=a' where id = %L$q$, tests.id('l1_entry'))) = 1,
  'L-1: Dana makes her slot online with a meeting link');
select tests.ok(tests.affected(format($q$update public.lectures set delivery = 'recorded', recording_url = 'https://youtu.be/abc' where id = %L$q$, tests.id('l1_lec2'))) = 1,
  'L-1: Dana marks one lecture as recorded with its link (a one-week exception)');
select tests.ok(tests.affected(format($q$update public.lectures set meeting_url = 'HTTP://meet.google.com/x-y-z' where id = %L$q$, tests.id('l1_lec1'))) = 1,
  'L1-1: http links are accepted too, in any letter case');
insert into public.lectures (course_id, title, starts_at, delivery, meeting_url) values (tests.id('dana_course'), 'Online make-up', '2026-11-06 10:00+02', 'online', 'https://teams.microsoft.com/l/x');
select tests.ok(tests.count($$select * from public.lectures where title = 'Online make-up' and delivery = 'online'$$) = 1, 'L-1: a lecture can be created online with its link');

-- links that are not web links, or too long, or with spaces, are refused (L1-1 b)
select tests.throws(format($q$update public.lectures set meeting_url = 'javascript:alert(1)' where id = %L$q$, tests.id('l1_lec1')), 'check constraint', 'L1-1: javascript: link refused');
select tests.throws(format($q$update public.lectures set recording_url = 'data:text/html,x' where id = %L$q$, tests.id('l1_lec1')), 'check constraint', 'L1-1: data: link refused');
select tests.throws(format($q$update public.timetable_entries set meeting_url = 'zoom.us/j/1' where id = %L$q$, tests.id('l1_entry')), 'check constraint', 'L1-1: a link without scheme is refused by the database (the app adds https://)');
select tests.throws(format($q$update public.lectures set meeting_url = 'https://a b' where id = %L$q$, tests.id('l1_lec1')), 'check constraint', 'L1-1: a link with a space is refused');
select tests.throws(format($q$update public.lectures set meeting_url = 'https://x.y/' || repeat('a', 500) where id = %L$q$, tests.id('l1_lec1')), 'check constraint', 'L1-1: a link over 500 characters is refused');
select tests.throws(format($q$update public.lectures set delivery = 'tv' where id = %L$q$, tests.id('l1_lec1')), 'check constraint', 'L-1: unknown lecture delivery refused');
select tests.throws(format($q$update public.timetable_entries set delivery = 'recorded' where id = %L$q$, tests.id('l1_entry')), 'check constraint', 'L-1: a weekly slot cannot be "recorded" (only one lecture can)');
reset role;

-- ---------------------------------------------------------------- 3. lectures_shift: old shape unchanged, new keys optional
create temp table l1_before as select starts_at, duration_minutes, room from public.lectures where id = tests.id('l1_lec1');
grant select on l1_before to authenticated;
select tests.login('dana');
set role authenticated;
select tests.ok(public.lectures_shift(jsonb_build_array(jsonb_build_object('id', tests.id('l1_lec1')::text, 'delivery', 'online', 'meeting_url', ' https://zoom.us/j/9 '))) = 1,
  'L-1: lectures_shift with only delivery and link');
select tests.ok((select l.delivery = 'online' and l.meeting_url = 'https://zoom.us/j/9' and l.room = b.room and l.duration_minutes = b.duration_minutes and l.starts_at = b.starts_at
    from public.lectures l, l1_before b where l.id = tests.id('l1_lec1')),
  'L-1: …changes them (trimmed) and keeps time, duration and room');
select tests.ok(public.lectures_shift(jsonb_build_array(jsonb_build_object('id', tests.id('l1_lec1')::text, 'starts_at', '2026-10-19T05:00:00Z', 'duration_minutes', 80, 'room', 'C1'))) = 1,
  'N-2: the 3B-1 call shape still works');
select tests.ok((select delivery = 'online' and meeting_url = 'https://zoom.us/j/9' and room = 'C1' and duration_minutes = 80 from public.lectures where id = tests.id('l1_lec1')),
  'N-2: …and leaves delivery and link as they were');
select tests.ok(public.lectures_shift(jsonb_build_array(jsonb_build_object('id', tests.id('l1_lec1')::text, 'delivery', 'in_person', 'meeting_url', ''))) = 1, 'L-1: lectures_shift back to in person');
select tests.ok((select delivery = 'in_person' and meeting_url = '' from public.lectures where id = tests.id('l1_lec1')), 'L-1: …clears the link');
select tests.throws(format($q$select public.lectures_shift(jsonb_build_array(jsonb_build_object('id', %L::text, 'meeting_url', 'javascript:x')))$q$, tests.id('l1_lec1')),
  'check constraint', 'L1-1: lectures_shift keeps the link rule');
reset role;

-- ---------------------------------------------------------------- 4. isolation: Eli cannot touch Dana's links
select tests.login('eli');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.lectures set recording_url = 'https://evil.example' where id = %L$q$, tests.id('l1_lec2'))) = 0
  and tests.affected(format($q$update public.timetable_entries set meeting_url = 'https://evil.example' where id = %L$q$, tests.id('l1_entry'))) = 0,
  'isolation L-1: Eli cannot change Dana''s links');
select tests.throws(format($q$select public.lectures_shift(jsonb_build_array(jsonb_build_object('id', %L::text, 'meeting_url', 'https://evil.example')))$q$, tests.id('l1_lec2')),
  'notFound:lectures', 'isolation L-1: nor through lectures_shift');
reset role;
select tests.ok((select recording_url = 'https://youtu.be/abc' from public.lectures where id = tests.id('l1_lec2'))
  and (select meeting_url = 'https://zoom.us/j/123?pwd=a' from public.timetable_entries where id = tests.id('l1_entry')), 'isolation L-1: Dana''s links unchanged');

-- ---------------------------------------------------------------- 5. the watch time of a recorded lecture = a plan item (L1-2 a)
select tests.login('dana');
set role authenticated;
insert into public.weekly_plans (week_start) values ('2030-01-05') on conflict do nothing;
insert into public.plan_items (plan_id, day, course_id, lecture_id, planned_minutes)
  select p.id, '2030-01-06', tests.id('dana_course'), tests.id('l1_lec2'), 90 from public.weekly_plans p where p.week_start = '2030-01-05';
select tests.ok(tests.count(format('select * from public.plan_items where lecture_id = %L and day = %L', tests.id('l1_lec2'), '2030-01-06')) = 1,
  'L1-2: a watch time is a plan item linked to the recorded lecture');
-- L1-4 a: marking it done does not touch the lecture's study status
update public.plan_items set status = 'done' where lecture_id = tests.id('l1_lec2') and day = '2030-01-06';
select tests.ok((select study_status from public.lectures where id = tests.id('l1_lec2')) = 'not_started', 'L1-4: the lecture study status is unchanged');
delete from public.plan_items where lecture_id = tests.id('l1_lec2') and day = '2030-01-06';
reset role;

-- ---------------------------------------------------------------- 6. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('timetable_entries','lectures')) = 8, 'catalog L-1: policies of both tables unchanged (4 each)');
select tests.ok(has_column_privilege('authenticated', 'public.lectures', 'recording_url', 'UPDATE')
  and has_column_privilege('authenticated', 'public.timetable_entries', 'meeting_url', 'UPDATE')
  and not has_column_privilege('anon', 'public.lectures', 'recording_url', 'SELECT'), 'catalog L-1: links writable by the student only, anon has nothing');
select tests.ok((select not prosecdef from pg_proc where oid = 'public.lectures_shift(jsonb)'::regprocedure)
  and not has_function_privilege('anon', 'public.lectures_shift(jsonb)', 'execute'), 'catalog L-1: lectures_shift still runs as the caller, anon cannot call it');

select format('PASS: %s assertions', count(*)) as result from tests.log;
