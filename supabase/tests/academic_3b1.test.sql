-- =============================================================================
-- Phase 3B-1 — weekly timetable and lectures (plan docs/phase3b-plan.md §1–3, §8–9).
-- Runs right after academic_3a.test.sql in the same database: it reuses the tests.* helpers
-- and the accounts created there (Dana and Eli active, Fay pending, owner, supervisor).
-- Fail-fast like the other files.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. Dana's slots and lectures
select tests.login('dana');
set role authenticated;
insert into public.courses (semester_id, name, code) values (tests.id('dana_sem'), 'Signals', 'EE301');
insert into public.timetable_entries (course_id, weekday, start_time, end_time, time_zone, kind, room)
  values (tests.id('dana_course'), 1, '08:00', '09:30', 'Asia/Hebron', 'lecture', 'B201');
-- Two generated lectures on each side of the October DST change in Hebron (08:00 local both times),
-- and one lecture added by hand.
insert into public.lectures (course_id, timetable_entry_id, source, starts_at, duration_minutes, room)
  select tests.id('dana_course'), e.id, 'timetable', x.at, 90, 'B201'
    from public.timetable_entries e,
         (values ('2026-10-19 08:00'::timestamp at time zone 'Asia/Hebron'), ('2026-11-02 08:00'::timestamp at time zone 'Asia/Hebron')) x(at);
insert into public.lectures (course_id, title, starts_at) values (tests.id('dana_course'), 'Make-up', '2026-11-05 10:00+02');
select tests.ok(tests.count('select * from public.timetable_entries') = 1 and tests.count('select * from public.lectures') = 3, '3B-1: Dana creates and reads her slot and lectures');
select tests.ok((select bool_and(owner = auth.uid()) from public.lectures), '3B-1: owner is set from the session');
select tests.ok((select string_agg(to_char(starts_at at time zone 'Asia/Hebron', 'HH24:MI'), ',' order by starts_at) from public.lectures where source = 'timetable') = '08:00,08:00'
  and (select count(distinct extract(hour from starts_at at time zone 'UTC')) from public.lectures where source = 'timetable') = 2,
  '3B-1: wall-clock 08:00 kept across the DST change (two different UTC hours)');
reset role;
insert into tests.ids select 'dana_entry', id from public.timetable_entries where owner = tests.id('dana');
insert into tests.ids select 'dana_lec1', id from public.lectures where owner = tests.id('dana') and source = 'timetable' order by starts_at limit 1;
insert into tests.ids select 'dana_lec2', id from public.lectures where owner = tests.id('dana') and source = 'timetable' order by starts_at desc limit 1;
insert into tests.ids select 'dana_signals', id from public.courses where owner = tests.id('dana') and code = 'EE301';

-- ---------------------------------------------------------------- 2. Eli cannot reach Dana's rows (§42)
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.timetable_entries') = 0 and tests.count('select * from public.lectures') = 0, 'isolation 3B-1: Eli sees none of Dana''s slots or lectures');
select tests.ok(tests.count(format('select * from public.lectures where id = %L', tests.id('dana_lec1'))) = 0, 'isolation 3B-1: reading Dana''s lecture by its id returns nothing');
select tests.ok(tests.affected(format($q$update public.lectures set study_status = 'done' where id = %L$q$, tests.id('dana_lec1'))) = 0, 'isolation 3B-1: Eli cannot update Dana''s lecture');
select tests.ok(tests.affected(format($q$update public.timetable_entries set room = 'X' where id = %L$q$, tests.id('dana_entry'))) = 0, 'isolation 3B-1: Eli cannot update Dana''s slot');
select tests.ok(tests.affected(format($q$delete from public.lectures where id = %L$q$, tests.id('dana_lec1'))) = 0, 'isolation 3B-1: Eli cannot delete Dana''s lecture');
select tests.ok(tests.affected(format($q$delete from public.timetable_entries where id = %L$q$, tests.id('dana_entry'))) = 0, 'isolation 3B-1: Eli cannot delete Dana''s slot');
select tests.throws(format($q$insert into public.timetable_entries (owner, course_id, weekday, start_time, end_time) values (%L, %L, 1, '10:00', '11:00')$q$, tests.id('dana'), tests.id('dana_course')),
  'row-level security', 'isolation 3B-1: Eli cannot write a slot as Dana');
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time) values (%L, 1, '10:00', '11:00')$q$, tests.id('dana_course')),
  'foreign key', 'isolation 3B-1: Eli cannot add a slot to Dana''s course');
select tests.throws(format($q$insert into public.lectures (course_id, starts_at) values (%L, now())$q$, tests.id('dana_course')),
  'foreign key', 'isolation 3B-1: Eli cannot add a lecture to Dana''s course');
insert into public.timetable_entries (course_id, weekday, start_time, end_time) select id, 2, '10:00', '11:00' from public.courses where owner = auth.uid();
select tests.throws(format($q$insert into public.lectures (course_id, timetable_entry_id, starts_at) select id, %L, now() from public.courses$q$, tests.id('dana_entry')),
  'invalid:entry_course', 'isolation 3B-1: Eli cannot attach his lecture to Dana''s slot (he cannot even see it)');
select tests.throws(format($q$select public.lectures_shift(jsonb_build_array(jsonb_build_object('id', %L::text, 'starts_at', '2026-11-03T06:00:00Z', 'duration_minutes', 60, 'room', 'X')))$q$, tests.id('dana_lec1')),
  'notFound:lectures', 'isolation 3B-1: Eli cannot move Dana''s lecture through lectures_shift');
reset role;
select tests.ok((select study_status = 'not_started' and room = 'B201' and duration_minutes = 90 from public.lectures where id = tests.id('dana_lec1')), 'isolation 3B-1: Dana''s lecture unchanged after Eli''s attempts');

-- ---------------------------------------------------------------- 3. pending, anonymous and staff see nothing (§34)
select tests.login('fay');
set role authenticated;
select tests.ok(tests.count('select * from public.lectures') = 0, 'gate 3B-1: a pending student reads nothing');
reset role;
set role anon;
select tests.throws($$select * from public.timetable_entries$$, 'permission denied', 'anon 3B-1: no access to the timetable');
select tests.throws($$select * from public.lectures$$, 'permission denied', 'anon 3B-1: no access to lectures');
select tests.throws($$select public.lectures_shift('[]'::jsonb)$$, 'permission denied', 'anon 3B-1: cannot call lectures_shift');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.timetable_entries') = 0 and tests.count('select * from public.lectures') = 0, 'privacy 3B-1: the owner at AAL2 sees no slot and no lecture');
select tests.ok(tests.affected(format($q$update public.lectures set notes = 'x' where id = %L$q$, tests.id('dana_lec1'))) = 0, 'privacy 3B-1: the owner cannot edit a student''s lecture');
select tests.throws(format($q$select public.lectures_shift(jsonb_build_array(jsonb_build_object('id', %L::text, 'starts_at', '2026-11-03T06:00:00Z', 'duration_minutes', 60, 'room', 'X')))$q$, tests.id('dana_lec1')),
  'notFound:lectures', 'privacy 3B-1: the owner cannot move a student''s lecture');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.lectures') = 0, 'privacy 3B-1: a supervisor sees no lectures');
reset role;

-- ---------------------------------------------------------------- 4. data rules
select tests.login('dana');
set role authenticated;
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time) values (%L, 1, '10:00', '09:00')$q$, tests.id('dana_course')), 'timetable_times', 'rules: a slot ends after it starts');
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time) values (%L, 1, '10:00', '10:05')$q$, tests.id('dana_course')), 'timetable_times', 'rules: a slot is at least 10 minutes');
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time) values (%L, 1, '08:00', '15:00')$q$, tests.id('dana_course')), 'timetable_times', 'rules: a slot is at most 6 hours');
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time) values (%L, 7, '08:00', '09:00')$q$, tests.id('dana_course')), 'check constraint', 'rules: weekday 0–6 only');
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time, kind) values (%L, 1, '08:00', '09:00', 'seminar')$q$, tests.id('dana_course')), 'check constraint', 'rules: slot kind from the approved set only');
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time, time_zone) values (%L, 1, '08:00', '09:00', 'Europe/London')$q$, tests.id('dana_course')), 'check constraint', 'rules: time zone from the three supported ones (D-24)');
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time, room) values (%L, 1, '08:00', '09:00', ' B201 ')$q$, tests.id('dana_course')), 'check constraint', 'rules: room stored trimmed');
-- Q-10 (a): an overlapping slot is allowed by the database (the app warns first).
select tests.ok(tests.affected(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time) values (%L, 1, '09:00', '10:00')$q$, tests.id('dana_signals'))) = 1, 'Q-10: an overlapping slot can be saved');
select tests.throws(format($q$insert into public.lectures (course_id, starts_at, duration_minutes) values (%L, now(), 2)$q$, tests.id('dana_course')), 'check constraint', 'rules: a lecture is at least 5 minutes');
select tests.throws(format($q$insert into public.lectures (course_id, starts_at, study_status) values (%L, now(), 'skipped')$q$, tests.id('dana_course')), 'check constraint', 'rules: study status from the approved set only');
select tests.throws(format($q$insert into public.lectures (course_id, starts_at, attendance) values (%L, now(), 'sick')$q$, tests.id('dana_course')), 'check constraint', 'rules: attendance from the approved set only (L-2D added excused / late)');
select tests.throws(format($q$insert into public.lectures (course_id, starts_at, number) values (%L, now(), 0)$q$, tests.id('dana_course')), 'check constraint', 'rules: lecture numbers start at 1');
select tests.throws(format($q$insert into public.lectures (course_id, starts_at) values (%L, '1990-01-01')$q$, tests.id('dana_course')), 'check constraint', 'rules: a lecture date within a sane range');
select tests.throws(format($q$insert into public.lectures (course_id, timetable_entry_id, source, starts_at) values (%L, %L, 'timetable', now())$q$, tests.id('dana_signals'), tests.id('dana_entry')),
  'invalid:entry_course', 'rules: a generated lecture belongs to the course of its slot');
select tests.throws(format($q$insert into public.lectures (course_id, timetable_entry_id, source, starts_at) select course_id, id, 'timetable', '2026-10-19 08:00'::timestamp at time zone 'Asia/Hebron' from public.timetable_entries where id = %L$q$, tests.id('dana_entry')),
  'lectures_entry_instant', 'rules: a slot never produces two lectures at the same instant');
select tests.throws(format($q$update public.lectures set course_id = %L where id = %L$q$, tests.id('dana_signals'), tests.id('dana_lec1')), 'permission denied', 'rules: a lecture cannot be moved to another course');
select tests.throws(format($q$update public.timetable_entries set course_id = %L where id = %L$q$, tests.id('dana_signals'), tests.id('dana_entry')), 'permission denied', 'rules: a slot cannot be moved to another course');
select tests.throws(format($q$update public.lectures set owner = %L where id = %L$q$, tests.id('eli'), tests.id('dana_lec1')), 'permission denied', 'rules: the owner of a lecture cannot be changed');
select tests.throws(format($q$update public.lectures set created_at = now() where id = %L$q$, tests.id('dana_lec1')), 'permission denied', 'rules: lecture timestamps are not writable');
-- Q-7 (a): one lecture on its own: status, attendance, cancel and un-cancel, reschedule.
select tests.ok(tests.affected(format($q$update public.lectures set study_status = 'done', attendance = 'attended', notes = 'Ohm' where id = %L$q$, tests.id('dana_lec1'))) = 1, 'Q-7: study status, attendance and notes of one lecture');
select tests.ok(tests.affected(format($q$update public.lectures set cancelled_at = now() where id = %L$q$, tests.id('dana_lec2'))) = 1
  and tests.affected(format($q$update public.lectures set cancelled_at = null where id = %L$q$, tests.id('dana_lec2'))) = 1, 'Q-7: cancelling one lecture is reversible');
select tests.ok(tests.count(format($q$select * from public.lectures where id = %L and study_status = 'not_started'$q$, tests.id('dana_lec2'))) = 1, 'Q-7: changing one lecture leaves the others as they were');

-- ---------------------------------------------------------------- 5. lectures_shift: all or nothing (Q-7 a)
select tests.ok(public.lectures_shift(jsonb_build_array(
    jsonb_build_object('id', tests.id('dana_lec1'), 'starts_at', '2026-10-19T05:30:00Z', 'duration_minutes', 60, 'room', ' C1 '),
    jsonb_build_object('id', tests.id('dana_lec2'), 'starts_at', '2026-11-02T06:30:00Z', 'duration_minutes', 60, 'room', 'C1'))) = 2,
  'Q-7: lectures_shift moves several lectures at once');
-- (a separate statement: an uncorrelated sub-select would be evaluated before the call)
select tests.ok((select string_agg(room || '/' || duration_minutes, ',') from public.lectures where id in (tests.id('dana_lec1'), tests.id('dana_lec2'))) = 'C1/60,C1/60',
  'Q-7: … with the new duration and the room trimmed');
select tests.throws(format($q$select public.lectures_shift(jsonb_build_array(
    jsonb_build_object('id', %L::text, 'starts_at', '2026-10-19T07:00:00Z', 'duration_minutes', 45, 'room', 'D'),
    jsonb_build_object('id', gen_random_uuid(), 'starts_at', '2026-10-19T07:00:00Z', 'duration_minutes', 45, 'room', 'D')))$q$, tests.id('dana_lec1')),
  'notFound:lectures', 'Q-7: lectures_shift with an unknown lecture fails as a whole');
select tests.ok((select duration_minutes = 60 and room = 'C1' from public.lectures where id = tests.id('dana_lec1')), 'Q-7: … and nothing was changed');
select tests.throws(format($q$select public.lectures_shift(jsonb_build_array(jsonb_build_object('id', %1$L::text, 'starts_at', '2026-10-19T07:00:00Z', 'duration_minutes', 45, 'room', 'D'), jsonb_build_object('id', %1$L::text, 'starts_at', '2026-10-19T08:00:00Z', 'duration_minutes', 45, 'room', 'D')))$q$, tests.id('dana_lec1')),
  'invalid:items', 'Q-7: lectures_shift refuses the same lecture twice');
select tests.throws($$select public.lectures_shift('{"id": 1}'::jsonb)$$, 'invalid:items', 'Q-7: lectures_shift takes a list only');
select tests.throws(format($q$select public.lectures_shift(jsonb_build_array(jsonb_build_object('id', %L::text, 'starts_at', '2026-10-19T07:00:00Z', 'duration_minutes', 1, 'room', 'D')))$q$, tests.id('dana_lec1')),
  'check constraint', 'Q-7: lectures_shift keeps the table rules');

-- ---------------------------------------------------------------- 6. deleting
select tests.ok(tests.affected(format($q$delete from public.timetable_entries where id = %L$q$, tests.id('dana_entry'))) = 1, 'delete: Dana deletes her slot');
select tests.ok(tests.count(format($q$select * from public.lectures where id in (%L, %L) and timetable_entry_id is null and source = 'timetable'$q$, tests.id('dana_lec1'), tests.id('dana_lec2'))) = 2,
  'delete: the lectures of a deleted slot stay (unlinked), with their status');
select tests.ok(tests.affected(format($q$delete from public.lectures where id = %L$q$, tests.id('dana_lec2'))) = 1, 'delete: Dana deletes one lecture');
insert into public.lectures (course_id, starts_at) values (tests.id('dana_signals'), now());
select tests.ok(tests.affected(format($q$delete from public.courses where id = %L$q$, tests.id('dana_signals'))) = 1
  and tests.count(format($q$select * from public.lectures where course_id = %L$q$, tests.id('dana_signals'))) = 0
  and tests.count(format($q$select * from public.timetable_entries where course_id = %L$q$, tests.id('dana_signals'))) = 0,
  'delete: deleting a course (Q-4, after confirmation) deletes its slots and lectures');

-- ---------------------------------------------------------------- 7. limits
do $$ begin for i in 1..300 loop insert into public.timetable_entries (course_id, weekday, start_time, end_time) values ((select id from public.courses limit 1), i % 7, '07:00', '08:00'); end loop; end $$;
select tests.ok(tests.count('select * from public.timetable_entries') = 300, 'limit: 300 slots stored');
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time) values (%L, 1, '07:00', '08:00')$q$, tests.id('dana_course')), 'limit:timetable_entries', 'limit: the 301st slot is refused with a clear reason');
delete from public.timetable_entries;
reset role;

-- ---------------------------------------------------------------- 8. subscription states (D-04)
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.lectures') = 2, 'D-04 3B-1: read-only can still read lectures');
select tests.ok(tests.affected($$update public.lectures set study_status = 'done'$$) = 0, 'D-04 3B-1: read-only cannot change a lecture');
select tests.throws(format($q$insert into public.lectures (course_id, starts_at) values (%L, now())$q$, tests.id('dana_course')), 'row-level security', 'D-04 3B-1: read-only cannot add a lecture');
select tests.throws(format($q$insert into public.timetable_entries (course_id, weekday, start_time, end_time) values (%L, 1, '08:00', '09:00')$q$, tests.id('dana_course')), 'row-level security', 'D-04 3B-1: read-only cannot add a slot');
select tests.throws(format($q$select public.lectures_shift(jsonb_build_array(jsonb_build_object('id', %L::text, 'starts_at', '2026-10-19T07:00:00Z', 'duration_minutes', 45, 'room', 'D')))$q$, tests.id('dana_lec1')),
  'notFound:lectures', 'D-04 3B-1: read-only cannot move lectures');
select tests.ok(tests.affected($$delete from public.lectures$$) = 0, 'D-04 3B-1: read-only cannot delete');
reset role;
update public.subscriptions set expires_at = now() - interval '73 hours' where student_id = tests.id('dana') and status = 'active';
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.lectures') = 0, 'D-04 3B-1: locked hides the lectures');
reset role;
select tests.ok((select count(*) from public.lectures where owner = tests.id('dana')) = 2, 'D-04 3B-1: locked keeps every lecture (nothing deleted)');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';

-- ---------------------------------------------------------------- 9. catalog: the fixed pattern, no staff policy
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('timetable_entries','lectures')) = 8,
  'catalog 3B-1: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('timetable_entries','lectures')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = auth\.uid\(\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 3B-1: every policy is owner + content gate, none mentions staff');
select tests.ok(not exists (
  select 1 from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('timetable_entries','lectures') and grantee = 'anon'), 'catalog 3B-1: anon holds no rights');
select tests.ok((select not prosecdef from pg_proc where oid = 'public.lectures_shift(jsonb)'::regprocedure)
  and not has_function_privilege('anon', 'public.lectures_shift(jsonb)', 'execute'), 'catalog 3B-1: lectures_shift runs as the caller (RLS applies), anon cannot call it');

-- ---------------------------------------------------------------- summary
select format('PASS: %s assertions', count(*)) as result from tests.log;
