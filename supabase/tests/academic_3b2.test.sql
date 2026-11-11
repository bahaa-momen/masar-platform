-- =============================================================================
-- Phase 3B-2 — tasks, exams, personal events, recurrence (plan docs/phase3b-plan.md §5–8, Q-8 a).
-- Runs right after academic_3b1.test.sql in the same database: it reuses the tests.* helpers and
-- the accounts created there (Dana and Eli active, Fay pending, owner, supervisor).
-- Fail-fast like the other files.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. Dana's exam, tasks, event and series
select tests.login('dana');
set role authenticated;
insert into public.exams (course_id, kind, starts_at, duration_minutes, location, topics)
  values (tests.id('dana_course'), 'midterm', '2026-12-10 09:00'::timestamp at time zone 'Asia/Hebron', 90, 'Hall A', 'Ch. 1-4');
insert into public.tasks (course_id, exam_id, title, due_at, priority)
  select course_id, id, 'Solve chapter 1', '2026-12-08 20:00'::timestamp at time zone 'Asia/Hebron', 'high' from public.exams;
insert into public.tasks (title) values ('Buy a calculator');
insert into public.calendar_events (kind, title, starts_at, ends_at, all_day)
  values ('milestone', 'Last day to withdraw', '2026-12-20 00:00'::timestamp at time zone 'Asia/Hebron', '2026-12-21 00:00'::timestamp at time zone 'Asia/Hebron', true);
-- A weekly task on Sundays and Tuesdays, four times (the app sends the occurrences it computed).
select tests.ok(set_config('tests.task_series', public.recurrence_save(
  jsonb_build_object('kind', 'task', 'freq', 'weekly', 'interval_n', 1, 'weekdays', jsonb_build_array(0, 2), 'starts_on', '2026-12-06',
                     'occurrences', 4, 'time_zone', 'Asia/Hebron', 'template', jsonb_build_object('title', 'Lab report', 'time', '18:00')),
  '2026-12-06',
  jsonb_build_array(
    jsonb_build_object('occurrence_on', '2026-12-06', 'title', 'Lab report', 'due_at', '2026-12-06T16:00:00Z', 'course_id', tests.id('dana_course')),
    jsonb_build_object('occurrence_on', '2026-12-08', 'title', 'Lab report', 'due_at', '2026-12-08T16:00:00Z', 'course_id', tests.id('dana_course')),
    jsonb_build_object('occurrence_on', '2026-12-13', 'title', 'Lab report', 'due_at', '2026-12-13T16:00:00Z', 'course_id', tests.id('dana_course')),
    jsonb_build_object('occurrence_on', '2026-12-15', 'title', 'Lab report', 'due_at', '2026-12-15T16:00:00Z', 'course_id', tests.id('dana_course')))
)::text, false) is not null, 'Q-8: recurrence_save returns the new series');
select tests.ok(tests.count('select * from public.exams') = 1 and tests.count('select * from public.tasks') = 6 and tests.count('select * from public.calendar_events') = 1
  and tests.count('select * from public.recurrence_series') = 1, '3B-2: Dana creates and reads her exam, tasks, event and series');
select tests.ok((select bool_and(owner = auth.uid()) from public.tasks) and (select bool_and(owner = auth.uid()) from public.recurrence_series), '3B-2: owner is set from the session');
select tests.ok(tests.count(format($q$select * from public.tasks where series_id = %L and title = 'Lab report' and priority = 'medium' and status = 'todo'$q$, current_setting('tests.task_series'))) = 4,
  'Q-8: recurrence_save creates the series and its occurrences in one call');
select tests.ok((select to_char(due_at at time zone 'Asia/Hebron', 'HH24:MI') from public.tasks where title = 'Solve chapter 1') = '20:00', '3B-2: a due time is a real instant kept in the student''s zone');
reset role;
insert into tests.ids values ('dana_tseries', current_setting('tests.task_series')::uuid);
insert into tests.ids select 'dana_exam', id from public.exams where owner = tests.id('dana');
insert into tests.ids select 'dana_task', id from public.tasks where owner = tests.id('dana') and title = 'Solve chapter 1';
insert into tests.ids select 'dana_event', id from public.calendar_events where owner = tests.id('dana');
insert into tests.ids select 'dana_occ1', id from public.tasks where series_id = tests.id('dana_tseries') and occurrence_on = '2026-12-06';
insert into tests.ids select 'dana_occ2', id from public.tasks where series_id = tests.id('dana_tseries') and occurrence_on = '2026-12-08';
insert into tests.ids select 'dana_occ3', id from public.tasks where series_id = tests.id('dana_tseries') and occurrence_on = '2026-12-13';

-- ---------------------------------------------------------------- 2. Eli cannot reach Dana's rows (§42)
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.tasks') = 0 and tests.count('select * from public.exams') = 0
  and tests.count('select * from public.calendar_events') = 0 and tests.count('select * from public.recurrence_series') = 0, 'isolation 3B-2: Eli sees none of Dana''s tasks, exams, events or series');
select tests.ok(tests.count(format('select * from public.tasks where id = %L', tests.id('dana_task'))) = 0
  and tests.count(format('select * from public.exams where id = %L', tests.id('dana_exam'))) = 0, 'isolation 3B-2: reading Dana''s rows by id returns nothing');
select tests.ok(tests.affected(format($q$update public.tasks set status = 'done' where id = %L$q$, tests.id('dana_task'))) = 0, 'isolation 3B-2: Eli cannot update Dana''s task');
select tests.ok(tests.affected(format($q$update public.exams set readiness = 100 where id = %L$q$, tests.id('dana_exam'))) = 0, 'isolation 3B-2: Eli cannot update Dana''s exam');
select tests.ok(tests.affected(format($q$update public.calendar_events set title = 'X' where id = %L$q$, tests.id('dana_event'))) = 0, 'isolation 3B-2: Eli cannot update Dana''s event');
select tests.ok(tests.affected(format($q$update public.recurrence_series set occurrences = 9 where id = %L$q$, tests.id('dana_tseries'))) = 0, 'isolation 3B-2: Eli cannot update Dana''s series');
select tests.ok(tests.affected(format($q$delete from public.tasks where id = %L$q$, tests.id('dana_task'))) = 0
  and tests.affected(format($q$delete from public.exams where id = %L$q$, tests.id('dana_exam'))) = 0
  and tests.affected(format($q$delete from public.calendar_events where id = %L$q$, tests.id('dana_event'))) = 0
  and tests.affected(format($q$delete from public.recurrence_series where id = %L$q$, tests.id('dana_tseries'))) = 0, 'isolation 3B-2: Eli cannot delete any of Dana''s rows');
select tests.throws(format($q$insert into public.tasks (owner, title) values (%L, 'x')$q$, tests.id('dana')), 'row-level security', 'isolation 3B-2: Eli cannot write a task as Dana');
select tests.throws(format($q$insert into public.calendar_events (owner, title, starts_at, ends_at) values (%L, 'x', now(), now() + interval '1 hour')$q$, tests.id('dana')), 'row-level security', 'isolation 3B-2: Eli cannot write an event as Dana');
select tests.throws(format($q$insert into public.exams (course_id, starts_at) values (%L, now())$q$, tests.id('dana_course')), 'foreign key', 'isolation 3B-2: Eli cannot add an exam to Dana''s course');
select tests.throws(format($q$insert into public.tasks (course_id, title) values (%L, 'x')$q$, tests.id('dana_course')), 'foreign key', 'isolation 3B-2: Eli cannot add a task to Dana''s course');
select tests.throws(format($q$insert into public.tasks (exam_id, title) values (%L, 'x')$q$, tests.id('dana_exam')), 'foreign key', 'isolation 3B-2: Eli cannot attach a task to Dana''s exam');
select tests.throws(format($q$select public.recurrence_save(jsonb_build_object('id', %L::text, 'freq', 'daily', 'starts_on', '2026-12-06', 'occurrences', 2), '2026-12-06', '[]'::jsonb)$q$, tests.id('dana_tseries')),
  'notFound:series', 'isolation 3B-2: Eli cannot change Dana''s series through recurrence_save');
select tests.throws(format($q$select public.recurrence_delete(%L, '2026-12-01')$q$, tests.id('dana_tseries')), 'notFound:series', 'isolation 3B-2: Eli cannot delete Dana''s series');
select tests.throws(format($q$select public.occurrence_skip('task', %L)$q$, tests.id('dana_occ1')), 'notFound:occurrence', 'isolation 3B-2: Eli cannot delete Dana''s occurrence');
reset role;
select tests.ok((select count(*) from public.tasks where owner = tests.id('dana')) = 6 and (select status from public.tasks where id = tests.id('dana_task')) = 'todo'
  and (select occurrences from public.recurrence_series where id = tests.id('dana_tseries')) = 4, 'isolation 3B-2: Dana''s rows unchanged after Eli''s attempts');

-- ---------------------------------------------------------------- 3. pending, anonymous and staff see nothing (§34)
select tests.login('fay');
set role authenticated;
select tests.ok(tests.count('select * from public.tasks') = 0 and tests.count('select * from public.exams') = 0, 'gate 3B-2: a pending student reads nothing');
select tests.throws($$insert into public.tasks (title) values ('x')$$, 'row-level security', 'gate 3B-2: a pending student cannot add a task');
reset role;
set role anon;
select tests.throws($$select * from public.tasks$$, 'permission denied', 'anon 3B-2: no access to tasks');
select tests.throws($$select * from public.exams$$, 'permission denied', 'anon 3B-2: no access to exams');
select tests.throws($$select * from public.calendar_events$$, 'permission denied', 'anon 3B-2: no access to events');
select tests.throws($$select * from public.recurrence_series$$, 'permission denied', 'anon 3B-2: no access to series');
select tests.throws($$select public.recurrence_save('{}'::jsonb, '2026-12-01', '[]'::jsonb)$$, 'permission denied', 'anon 3B-2: cannot call recurrence_save');
select tests.throws($$select public.occurrence_skip('task', gen_random_uuid())$$, 'permission denied', 'anon 3B-2: cannot call occurrence_skip');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.tasks') + tests.count('select * from public.exams') + tests.count('select * from public.calendar_events') + tests.count('select * from public.recurrence_series') = 0,
  'privacy 3B-2: the owner at AAL2 sees no task, exam, event or series');
select tests.ok(tests.affected(format($q$update public.exams set notes = 'x' where id = %L$q$, tests.id('dana_exam'))) = 0, 'privacy 3B-2: the owner cannot edit a student''s exam');
select tests.throws(format($q$select public.occurrence_skip('task', %L)$q$, tests.id('dana_occ1')), 'notFound:occurrence', 'privacy 3B-2: the owner cannot delete a student''s occurrence');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.tasks') + tests.count('select * from public.calendar_events') = 0, 'privacy 3B-2: a supervisor sees no task and no event');
reset role;

-- ---------------------------------------------------------------- 4. data rules
select tests.login('dana');
set role authenticated;
select tests.throws($$insert into public.tasks (title) values ('')$$, 'check constraint', 'rules: a task has a title');
select tests.throws($$insert into public.tasks (title) values (' x ')$$, 'check constraint', 'rules: a task title is stored trimmed');
select tests.throws($$insert into public.tasks (title, priority) values ('x', 'urgent')$$, 'check constraint', 'rules: priority from the approved set only');
select tests.throws($$insert into public.tasks (title, status) values ('x', 'blocked')$$, 'check constraint', 'rules: task status from the approved set only');
select tests.throws($$insert into public.tasks (title, all_day) values ('x', true)$$, 'tasks_all_day', 'rules: an all-day task needs a date');
select tests.throws($$insert into public.tasks (title, time_zone) values ('x', 'Europe/Paris')$$, 'check constraint', 'rules: task time zone from the three supported ones (D-24)');
select tests.ok(tests.affected(format($q$update public.tasks set status = 'done' where id = %L$q$, tests.id('dana_task'))) = 1, 'rules: a task can be marked done');
select tests.ok((select completed_at is not null from public.tasks where id = tests.id('dana_task')), 'rules: marking a task done records when');
select tests.ok(tests.affected(format($q$update public.tasks set status = 'todo' where id = %L$q$, tests.id('dana_task'))) = 1, 'rules: a done task can be reopened');
select tests.ok((select completed_at is null from public.tasks where id = tests.id('dana_task')), 'rules: reopening a task clears its completion time');
select tests.throws(format($q$update public.tasks set completed_at = now() where id = %L$q$, tests.id('dana_task')), 'permission denied', 'rules: the completion time is not written directly');
select tests.throws(format($q$update public.tasks set series_id = null where id = %L$q$, tests.id('dana_occ1')), 'permission denied', 'rules: the series of an occurrence is not writable');
select tests.throws(format($q$update public.tasks set owner = %L where id = %L$q$, tests.id('eli'), tests.id('dana_task')), 'permission denied', 'rules: the owner of a task cannot be changed');
insert into public.courses (semester_id, name, code) values (tests.id('dana_sem'), 'Electronics', 'EE210');
select tests.throws(format($q$update public.tasks set course_id = (select id from public.courses where code = 'EE210') where id = %L$q$, tests.id('dana_task')),
  'invalid:exam_course', 'rules: a preparation task stays in its exam''s course');
select tests.ok(tests.affected(format($q$update public.tasks set exam_id = null, course_id = (select id from public.courses where code = 'EE210') where id = %L$q$, tests.id('dana_task'))) = 1
  and tests.affected(format($q$update public.tasks set course_id = %L, exam_id = %L where id = %L$q$, tests.id('dana_course'), tests.id('dana_exam'), tests.id('dana_task'))) = 1,
  'rules: a task can change course, and be linked to an exam of its course');
select tests.throws(format($q$insert into public.exams (course_id, starts_at, kind) values (%L, now(), 'oral')$q$, tests.id('dana_course')), 'check constraint', 'rules: exam kind from the approved set only');
select tests.throws(format($q$insert into public.exams (course_id, starts_at, readiness) values (%L, now(), 101)$q$, tests.id('dana_course')), 'check constraint', 'rules: readiness 0–100');
select tests.throws(format($q$insert into public.exams (course_id, starts_at, duration_minutes) values (%L, now(), 2)$q$, tests.id('dana_course')), 'check constraint', 'rules: an exam lasts at least 5 minutes');
select tests.throws(format($q$update public.exams set course_id = (select id from public.courses where code = 'EE210') where id = %L$q$, tests.id('dana_exam')), 'permission denied', 'rules: an exam cannot be moved to another course');
select tests.throws($$insert into public.calendar_events (title, starts_at, ends_at) values ('x', '2026-12-01 10:00+02', '2026-12-01 09:00+02')$$, 'events_times', 'rules: an event ends after it starts');
select tests.throws($$insert into public.calendar_events (title, starts_at, ends_at) values ('x', '2026-12-01 10:00+02', '2027-01-15 09:00+02')$$, 'events_times', 'rules: an event lasts at most 31 days');
select tests.throws($$insert into public.calendar_events (kind, title, starts_at, ends_at) values ('party', 'x', now(), now() + interval '1 hour')$$, 'check constraint', 'rules: event kind from the approved set only');
select tests.throws($$insert into public.recurrence_series (kind, freq, starts_on) values ('task', 'daily', '2026-12-01')$$, 'recurrence_end', 'Q-8: a series always ends (a date or a number of times)');
select tests.throws($$insert into public.recurrence_series (kind, freq, starts_on, until_on, occurrences) values ('task', 'daily', '2026-12-01', '2026-12-10', 3)$$, 'recurrence_end', 'Q-8: … never both');
select tests.throws($$insert into public.recurrence_series (kind, freq, starts_on, occurrences) values ('task', 'weekly', '2026-12-01', 3)$$, 'recurrence_weekdays', 'Q-8: weekly needs at least one day');
select tests.throws($$insert into public.recurrence_series (kind, freq, weekdays, starts_on, occurrences) values ('task', 'weekly', '{1,1}', '2026-12-01', 3)$$, 'recurrence_weekdays', 'Q-8: each weekday at most once');
select tests.throws($$insert into public.recurrence_series (kind, freq, weekdays, starts_on, occurrences) values ('task', 'weekly', '{7}', '2026-12-01', 3)$$, 'recurrence_weekdays', 'Q-8: weekdays 0–6 only');
select tests.throws($$insert into public.recurrence_series (kind, freq, weekdays, starts_on, occurrences) values ('task', 'daily', '{1}', '2026-12-01', 3)$$, 'recurrence_weekdays', 'Q-8: days are for weekly series only');
select tests.throws($$insert into public.recurrence_series (kind, freq, starts_on, until_on) values ('task', 'daily', '2026-12-01', '2029-12-01')$$, 'recurrence_until', 'Q-8: a series spans at most two years');
select tests.throws($$insert into public.recurrence_series (kind, freq, interval_n, starts_on, occurrences) values ('task', 'weekly', 0, '2026-12-01', 3)$$, 'check constraint', 'Q-8: "every N" starts at 1');
select tests.throws($$insert into public.recurrence_series (kind, freq, starts_on, occurrences) values ('lecture', 'daily', '2026-12-01', 3)$$, 'check constraint', 'Q-8: series for tasks and events only');
select tests.throws(format($q$update public.recurrence_series set kind = 'event' where id = %L$q$, tests.id('dana_tseries')), 'permission denied', 'Q-8: the kind of a series cannot change');

-- ---------------------------------------------------------------- 5. Q-8: "this time only" and "the whole series"
-- this time only: one occurrence edited (detached), one completed, one deleted on its own
select tests.ok(tests.affected(format($q$update public.tasks set title = 'Lab report (long)', due_at = '2026-12-09T16:00:00Z', detached = true where id = %L$q$, tests.id('dana_occ2'))) = 1,
  'Q-8: one occurrence edited on its own');
select tests.ok(tests.affected(format($q$update public.tasks set status = 'done' where id = %L$q$, tests.id('dana_occ1'))) = 1, 'Q-8: one occurrence completed');
select tests.ok(public.occurrence_skip('task', tests.id('dana_occ3'))::text = '', 'Q-8: one occurrence deleted on its own');
select tests.ok(tests.count(format('select * from public.tasks where id = %L', tests.id('dana_occ3'))) = 0
  and (select skipped from public.recurrence_series where id = tests.id('dana_tseries')) = '{2026-12-13}'::date[], 'Q-8: deleting one occurrence remembers its date in the series');
-- the whole series: new title and time; every date sent again
select tests.ok(public.recurrence_save(
  jsonb_build_object('id', tests.id('dana_tseries'), 'kind', 'task', 'freq', 'weekly', 'interval_n', 1, 'weekdays', jsonb_build_array(0, 2), 'starts_on', '2026-12-06',
                     'occurrences', 6, 'time_zone', 'Asia/Hebron', 'template', jsonb_build_object('title', 'Lab report v2', 'time', '20:00')),
  '2026-12-06',
  (select jsonb_agg(jsonb_build_object('occurrence_on', d, 'title', 'Lab report v2', 'due_at', (d + time '20:00') at time zone 'Asia/Hebron'))
     from unnest('{2026-12-06,2026-12-08,2026-12-13,2026-12-15,2026-12-20,2026-12-22}'::date[]) d)) = tests.id('dana_tseries'), 'Q-8: the whole series changed in one call');
select tests.ok((select string_agg(occurrence_on || ':' || title || ':' || status, ',' order by occurrence_on) from public.tasks where series_id = tests.id('dana_tseries'))
  = '2026-12-06:Lab report:done,2026-12-08:Lab report (long):todo,2026-12-15:Lab report v2:todo,2026-12-20:Lab report v2:todo,2026-12-22:Lab report v2:todo',
  'Q-8: a series edit replaces the untouched occurrences, keeps the completed and detached ones, and never brings a deleted date back');
select tests.ok((select occurrences = 6 and template ->> 'title' = 'Lab report v2' from public.recurrence_series where id = tests.id('dana_tseries'))
  and (select to_char(due_at at time zone 'Asia/Hebron', 'HH24:MI') from public.tasks where series_id = tests.id('dana_tseries') and occurrence_on = '2026-12-15') = '20:00',
  'Q-8: … with the new rule, template and time');
-- from a later date: earlier untouched occurrences stay as they are
select tests.ok(public.recurrence_save(
  jsonb_build_object('id', tests.id('dana_tseries'), 'kind', 'task', 'freq', 'weekly', 'interval_n', 1, 'weekdays', jsonb_build_array(0, 2), 'starts_on', '2026-12-06',
                     'occurrences', 6, 'time_zone', 'Asia/Hebron', 'template', jsonb_build_object('title', 'Lab report v3')),
  '2026-12-20',
  jsonb_build_array(jsonb_build_object('occurrence_on', '2026-12-20', 'title', 'Lab report v3'), jsonb_build_object('occurrence_on', '2026-12-22', 'title', 'Lab report v3'))) = tests.id('dana_tseries'),
  'Q-8: a series changed from a later date');
select tests.ok((select string_agg(title, ',' order by occurrence_on) from public.tasks where series_id = tests.id('dana_tseries') and occurrence_on >= '2026-12-15')
  = 'Lab report v2,Lab report v3,Lab report v3', 'Q-8: a series edit from a date leaves the earlier occurrences alone');
select tests.throws(format($q$select public.recurrence_save(jsonb_build_object('id', %L::text, 'freq', 'daily', 'starts_on', '2026-12-06', 'occurrences', 2), '2026-12-10',
  jsonb_build_array(jsonb_build_object('occurrence_on', '2026-12-09', 'title', 'x')))$q$, tests.id('dana_tseries')), 'invalid:items', 'Q-8: no occurrence before the date of the change');
select tests.throws(format($q$select public.recurrence_save(jsonb_build_object('id', %L::text, 'freq', 'daily', 'starts_on', '2026-12-06', 'occurrences', 2), '2026-12-10',
  jsonb_build_array(jsonb_build_object('occurrence_on', '2026-12-11', 'title', 'x'), jsonb_build_object('occurrence_on', '2026-12-11', 'title', 'x')))$q$, tests.id('dana_tseries')), 'invalid:items', 'Q-8: each date at most once');
select tests.throws($$select public.recurrence_save(jsonb_build_object('id', gen_random_uuid(), 'freq', 'daily', 'starts_on', '2026-12-06', 'occurrences', 2), '2026-12-10', '[]'::jsonb)$$, 'notFound:series', 'Q-8: an unknown series');
select tests.throws($$select public.recurrence_save(jsonb_build_object('kind', 'task', 'freq', 'daily', 'starts_on', '2026-12-06', 'occurrences', 2), '2026-12-06',
  jsonb_build_array(jsonb_build_object('occurrence_on', '2026-12-06', 'title', '')))$$, 'check constraint', 'Q-8: occurrences keep the table rules (and nothing is half-saved)');
select tests.ok(tests.count('select * from public.recurrence_series') = 1, 'Q-8: … the series of the failed call was not kept either');
-- an event series: daily, three times, 10:00–11:00 Hebron
select tests.ok(set_config('tests.event_series', public.recurrence_save(
  jsonb_build_object('kind', 'event', 'freq', 'daily', 'starts_on', '2026-10-22', 'occurrences', 3, 'time_zone', 'Asia/Hebron', 'template', jsonb_build_object('title', 'Gym')),
  '2026-10-22',
  (select jsonb_agg(jsonb_build_object('occurrence_on', d, 'title', 'Gym', 'starts_at', (d + time '10:00') at time zone 'Asia/Hebron', 'ends_at', (d + time '11:00') at time zone 'Asia/Hebron'))
     from unnest('{2026-10-22,2026-10-23,2026-10-24}'::date[]) d))::text, false) is not null, 'Q-8: an event series is created');
select tests.ok((select string_agg(to_char(starts_at at time zone 'Asia/Hebron', 'HH24:MI'), ',' order by starts_at) from public.calendar_events where series_id = current_setting('tests.event_series')::uuid) = '10:00,10:00,10:00'
  and (select count(distinct extract(hour from starts_at at time zone 'UTC')) from public.calendar_events where series_id = current_setting('tests.event_series')::uuid) = 2,
  'Q-8: an event series keeps 10:00 across the DST change (two different UTC hours)');
select tests.ok(tests.affected(format($q$update public.calendar_events set cancelled_at = now() where series_id = %L and occurrence_on = '2026-10-23'$q$, current_setting('tests.event_series'))) = 1,
  'Q-8: one event occurrence cancelled on its own');
-- deleting the whole series: the untouched occurrences go, the cancelled one stays as an ordinary event
select tests.ok(public.recurrence_delete(current_setting('tests.event_series')::uuid, '2026-10-22') = 2, 'Q-8: deleting a series deletes its untouched occurrences');
select tests.ok(tests.count($$select * from public.calendar_events where title = 'Gym' and series_id is null and cancelled_at is not null$$) = 1
  and tests.count('select * from public.recurrence_series') = 1, 'Q-8: … the touched occurrence stays, unlinked, and the series is gone');
reset role;

-- ---------------------------------------------------------------- 6. deleting a course
select tests.login('dana');
set role authenticated;
insert into public.exams (course_id, starts_at) select id, now() + interval '3 days' from public.courses where code = 'EE210';
insert into public.tasks (course_id, exam_id, title) select course_id, id, 'Prep EE210' from public.exams where course_id = (select id from public.courses where code = 'EE210');
select tests.ok(tests.affected($$delete from public.courses where code = 'EE210'$$) = 1
  and tests.count($$select * from public.exams$$) = 1
  and tests.count($$select * from public.tasks where title = 'Prep EE210' and course_id is null and exam_id is null$$) = 1,
  'delete: deleting a course deletes its exams; its tasks stay, without a course or exam');
select tests.ok(tests.affected($$delete from public.tasks where title = 'Prep EE210'$$) = 1, 'delete: Dana deletes a task');
select tests.ok(tests.affected(format($q$delete from public.exams where id = %L$q$, tests.id('dana_exam'))) = 1, 'delete: Dana deletes an exam');
select tests.ok((select exam_id is null and course_id is not null from public.tasks where id = tests.id('dana_task')), 'delete: deleting an exam keeps its preparation tasks, unlinked');

-- ---------------------------------------------------------------- 7. limits
do $$ begin for i in 1..500 loop insert into public.exams (course_id, starts_at) values ((select id from public.courses limit 1), now()); end loop; end $$;
select tests.throws(format($q$insert into public.exams (course_id, starts_at) values (%L, now())$q$, tests.id('dana_course')), 'limit:exams', 'limit: the 501st exam is refused with a clear reason');
delete from public.exams;
do $$ begin for i in 1..199 loop insert into public.recurrence_series (kind, freq, starts_on, occurrences) values ('event', 'daily', '2026-12-01', 1); end loop; end $$;
select tests.throws($$insert into public.recurrence_series (kind, freq, starts_on, occurrences) values ('event', 'daily', '2026-12-01', 1)$$, 'limit:recurrence_series', 'limit: the 201st series is refused');
delete from public.recurrence_series where kind = 'event';
select tests.throws($$select public.recurrence_save(jsonb_build_object('kind', 'event', 'freq', 'daily', 'starts_on', '2026-12-01', 'occurrences', 1), '2026-12-01',
  (select jsonb_agg(jsonb_build_object('occurrence_on', '2026-12-01'::date + i, 'title', 'x')) from generate_series(0, 500) i))$$, 'invalid:items', 'limit: at most 500 occurrences per call');
reset role;

-- ---------------------------------------------------------------- 8. subscription states (D-04)
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.tasks') > 0 and tests.count('select * from public.recurrence_series') = 1, 'D-04 3B-2: read-only can still read tasks and series');
select tests.ok(tests.affected($$update public.tasks set status = 'done'$$) = 0 and tests.affected($$update public.calendar_events set title = 'x'$$) = 0, 'D-04 3B-2: read-only cannot change a task or event');
select tests.throws($$insert into public.tasks (title) values ('x')$$, 'row-level security', 'D-04 3B-2: read-only cannot add a task');
select tests.throws(format($q$insert into public.exams (course_id, starts_at) values (%L, now())$q$, tests.id('dana_course')), 'row-level security', 'D-04 3B-2: read-only cannot add an exam');
select tests.throws($$select public.recurrence_save(jsonb_build_object('kind', 'task', 'freq', 'daily', 'starts_on', '2026-12-06', 'occurrences', 1), '2026-12-06', '[]'::jsonb)$$, 'row-level security', 'D-04 3B-2: read-only cannot create a series');
select tests.throws(format($q$select public.recurrence_save(jsonb_build_object('id', %L::text, 'freq', 'daily', 'starts_on', '2026-12-06', 'occurrences', 1), '2026-12-06', '[]'::jsonb)$q$, tests.id('dana_tseries')),
  'notFound:series', 'D-04 3B-2: read-only cannot change a series');
select tests.throws(format($q$select public.occurrence_skip('task', %L)$q$, tests.id('dana_occ1')), 'notFound:occurrence', 'D-04 3B-2: read-only cannot delete an occurrence');
select tests.ok(tests.affected($$delete from public.tasks$$) = 0 and tests.affected($$delete from public.calendar_events$$) = 0, 'D-04 3B-2: read-only cannot delete');
reset role;
update public.subscriptions set expires_at = now() - interval '73 hours' where student_id = tests.id('dana') and status = 'active';
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.tasks') = 0 and tests.count('select * from public.calendar_events') = 0, 'D-04 3B-2: locked hides tasks and events');
reset role;
select tests.ok((select count(*) from public.tasks where owner = tests.id('dana')) = 7 and (select count(*) from public.calendar_events where owner = tests.id('dana')) = 2,
  'D-04 3B-2: locked keeps every task and event (nothing deleted)');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';

-- ---------------------------------------------------------------- 9. catalog: the fixed pattern, no staff policy
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('tasks','exams','calendar_events','recurrence_series')) = 16,
  'catalog 3B-2: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('tasks','exams','calendar_events','recurrence_series')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = auth\.uid\(\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 3B-2: every policy is owner + content gate, none mentions staff');
select tests.ok(not exists (
  select 1 from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('tasks','exams','calendar_events','recurrence_series') and grantee = 'anon'), 'catalog 3B-2: anon holds no rights');
select tests.ok(not exists (
  select 1 from pg_proc where oid in ('public.recurrence_save(jsonb,date,jsonb)'::regprocedure, 'public.recurrence_delete(uuid,date)'::regprocedure, 'public.occurrence_skip(text,uuid)'::regprocedure)
     and (prosecdef or has_function_privilege('anon', oid, 'execute'))), 'catalog 3B-2: the series functions run as the caller (RLS applies), anon cannot call them');

-- ---------------------------------------------------------------- summary
select format('PASS: %s assertions', count(*)) as result from tests.log;
