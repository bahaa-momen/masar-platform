-- =============================================================================
-- Phase 4B — semester goals, weekly plans, plan items, plan_copy, sessions from a plan item
-- (plan docs/phase4-plan.md §4B, Q-16 … Q-18).
-- Runs right after academic_4a.test.sql in the same database: it reuses the tests.* helpers and
-- the accounts and rows created there (Dana and Eli active, Fay pending, owner, supervisor).
-- Fail-fast like the other files.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

insert into tests.ids select 'dana_lec4b', id from public.lectures where owner = tests.id('dana') and course_id = tests.id('dana_course') order by starts_at limit 1;
select tests.login('dana');
set role authenticated;
insert into public.exams (course_id, kind, title, starts_at) values (tests.id('dana_course'), 'midterm', 'Midterm 4B', '2026-12-09 08:00+00');
insert into public.tasks (course_id, title) values (tests.id('dana_course'), 'Homework 4B');
reset role;
insert into tests.ids select 'exam4b', id from public.exams where owner = tests.id('dana') and title = 'Midterm 4B';
insert into tests.ids select 'task4b', id from public.tasks where owner = tests.id('dana') and title = 'Homework 4B';
select tests.ok(tests.id('dana_lec4b') is not null and tests.id('exam4b') is not null and tests.id('task4b') is not null, '4B setup: a lecture, an exam and a task of Dana''s course');

-- ---------------------------------------------------------------- 1. goals (Q-16 a)
select tests.login('dana');
set role authenticated;
insert into public.semester_goals (semester_id, kind, target) values (tests.id('dana_sem'), 'study_hours', 120);
insert into public.semester_goals (semester_id, course_id, kind, target) values (tests.id('dana_sem'), tests.id('dana_course'), 'lectures_done', 20);
insert into public.semester_goals (semester_id, kind, target, title) values (tests.id('dana_sem'), 'tasks_done', 15, 'Finish the homework');
insert into public.semester_goals (semester_id, kind, title) values (tests.id('dana_sem'), 'custom', 'Join a study group');
select tests.ok(tests.count('select * from public.semester_goals') = 4 and (select bool_and(owner = auth.uid()) from public.semester_goals),
  '4B: Dana sets four goals (hours, lectures of a course, tasks, a free goal); owner from the session');
select tests.ok((select not done and done_at is null from public.semester_goals where kind = 'custom'), 'goals: a new free goal is not done');
select tests.ok(tests.affected($$update public.semester_goals set done = true where kind = 'custom'$$) = 1, 'goals: Dana marks her free goal done (step)');
select tests.ok((select done and now() - done_at < interval '1 minute' from public.semester_goals where kind = 'custom'), 'goals: marking done records the time (server)');
select tests.ok(set_config('tests.goal_done_at', (select done_at::text from public.semester_goals where kind = 'custom'), false) is not null, 'goals: setup — the time it was marked');
select tests.ok(tests.affected($$update public.semester_goals set notes = 'weekly', done = true where kind = 'custom'$$) = 1, 'goals: editing a done goal (step)');
select tests.ok((select done_at = current_setting('tests.goal_done_at')::timestamptz from public.semester_goals where kind = 'custom'), 'goals: editing a done goal keeps its time');
select tests.ok(tests.affected($$update public.semester_goals set done = false where kind = 'custom'$$) = 1, 'goals: un-marking (step)');
select tests.ok((select done_at is null from public.semester_goals where kind = 'custom'), 'goals: un-marking clears the time');
select tests.throws(format($q$insert into public.semester_goals (semester_id, kind, target, done) values (%L, 'study_hours', 10, true)$q$, tests.id('dana_sem')), 'goals_done', 'goals: a measured goal cannot be marked done');
select tests.throws(format($q$insert into public.semester_goals (semester_id, kind) values (%L, 'study_hours')$q$, tests.id('dana_sem')), 'goals_target', 'goals: a measured goal needs a target');
select tests.throws(format($q$insert into public.semester_goals (semester_id, kind, target) values (%L, 'study_hours', 5000)$q$, tests.id('dana_sem')), 'goals_target', 'goals: at most 2000 hours');
select tests.throws(format($q$insert into public.semester_goals (semester_id, kind, target) values (%L, 'lectures_done', 0)$q$, tests.id('dana_sem')), 'goals_target', 'goals: a count is at least 1');
select tests.throws(format($q$insert into public.semester_goals (semester_id, kind, title, target) values (%L, 'custom', 'x', 3)$q$, tests.id('dana_sem')), 'goals_target', 'goals: a free goal has no target');
select tests.throws(format($q$insert into public.semester_goals (semester_id, kind) values (%L, 'custom')$q$, tests.id('dana_sem')), 'goals_custom_title', 'goals: a free goal needs a title');
select tests.throws(format($q$insert into public.semester_goals (semester_id, kind, target) values (%L, 'gpa', 3)$q$, tests.id('dana_sem')), 'check constraint', 'Q-16: no GPA goal before Phase 5');
select tests.throws(format($q$insert into public.semester_goals (semester_id, kind, title) values (%L, 'custom', ' padded ')$q$, tests.id('dana_sem')), 'check constraint', 'goals: titles are stored trimmed');
-- a course of another semester cannot carry a Fall goal
insert into public.semesters (name, starts_on, ends_on) values ('Other 4B', '2028-02-01', '2028-06-01');
insert into public.courses (semester_id, name, code) select id, 'Elsewhere', 'OT100' from public.semesters where name = 'Other 4B';
select tests.throws(format($q$insert into public.semester_goals (semester_id, course_id, kind, target) select %L, id, 'study_hours', 5 from public.courses where code = 'OT100'$q$,
  tests.id('dana_sem')), 'invalid:course', 'goals: a course goal names a course of the same semester');
select tests.throws(format($q$update public.semester_goals set course_id = (select id from public.courses where code = 'OT100') where kind = 'study_hours'$q$), 'invalid:course', 'goals: nor can it be moved to one');
delete from public.courses where code = 'OT100';
delete from public.semesters where name = 'Other 4B';
select tests.throws($$update public.semester_goals set kind = 'tasks_done' where kind = 'study_hours'$$, 'permission denied', 'goals: the kind never changes');
select tests.throws(format($q$update public.semester_goals set semester_id = %L$q$, tests.id('dana_sem')), 'permission denied', 'goals: the semester never changes');
select tests.throws($$update public.semester_goals set done_at = now()$$, 'permission denied', 'goals: the done time is never written by the student');
reset role;
insert into tests.ids select 'g_hours', id from public.semester_goals where owner = tests.id('dana') and kind = 'study_hours';

-- ---------------------------------------------------------------- 2. weekly plans and items
select tests.login('dana');
set role authenticated;
insert into public.weekly_plans (week_start, note) values ('2026-12-05', 'Midterm week');
reset role;
insert into tests.ids select 'w1', id from public.weekly_plans where owner = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok((select owner = auth.uid() and note = 'Midterm week' from public.weekly_plans), '4B: Dana creates her week plan (owner from the session)');
select tests.throws($$insert into public.weekly_plans (week_start) values ('2026-12-05')$$, 'invalid:week_overlap', 'plans: one plan per week');
select tests.throws($$insert into public.weekly_plans (week_start) values ('2026-12-06')$$, 'invalid:week_overlap', 'plans: two plans never cover the same day');
select tests.throws(format($q$update public.weekly_plans set week_start = '2026-12-12' where id = %L$q$, tests.id('w1')), 'permission denied', 'plans: a week never moves');
select tests.ok(tests.affected(format($q$update public.weekly_plans set review = 'Went well' where id = %L$q$, tests.id('w1'))) = 1, 'plans: Dana writes her week review');
-- items: a course; a lecture (brings its course); a task; an exam; a title only
insert into public.plan_items (plan_id, day, course_id, planned_minutes, title) values (tests.id('w1'), '2026-12-05', tests.id('dana_course'), 60, 'Chapter 3');
insert into public.plan_items (plan_id, day, lecture_id, planned_minutes) values (tests.id('w1'), '2026-12-06', tests.id('dana_lec4b'), 45);
insert into public.plan_items (plan_id, day, task_id, planned_minutes, position) values (tests.id('w1'), '2026-12-06', tests.id('task4b'), 30, 1);
insert into public.plan_items (plan_id, day, exam_id, planned_minutes) values (tests.id('w1'), '2026-12-08', tests.id('exam4b'), 90);
insert into public.plan_items (plan_id, day, title, planned_minutes) values (tests.id('w1'), '2026-12-11', 'Read ahead', 20);
select tests.ok(tests.count('select * from public.plan_items') = 5 and (select bool_and(owner = auth.uid() and status = 'planned' and completed_at is null) from public.plan_items),
  '4B: Dana plans five items (course, lecture, task, exam, title only)');
select tests.ok((select course_id = tests.id('dana_course') from public.plan_items where lecture_id is not null), 'items: a linked lecture brings its course');
select tests.ok((select course_id is not distinct from (select course_id from public.exams where id = tests.id('exam4b')) from public.plan_items where exam_id is not null),
  'items: a linked exam brings its course');
select tests.ok((select sum(planned_minutes) from public.plan_items where plan_id = tests.id('w1')) = 245, 'items: planned minutes of the week (60+45+30+90+20)');
select tests.throws(format($q$insert into public.plan_items (plan_id, day, title, planned_minutes) values (%L, '2026-12-12', 'x', 30)$q$, tests.id('w1')), 'invalid:day', 'items: a day after the week is refused');
select tests.throws(format($q$insert into public.plan_items (plan_id, day, title, planned_minutes) values (%L, '2026-12-04', 'x', 30)$q$, tests.id('w1')), 'invalid:day', 'items: a day before the week is refused');
select tests.throws(format($q$update public.plan_items set day = '2026-12-20' where title = 'Read ahead'$q$), 'invalid:day', 'items: an item moves only inside its week');
select tests.ok(tests.affected($$update public.plan_items set day = '2026-12-10' where title = 'Read ahead'$$) = 1, 'items: an item moves to another day of its week');
select tests.throws(format($q$insert into public.plan_items (plan_id, day, planned_minutes) values (%L, '2026-12-05', 30)$q$, tests.id('w1')), 'invalid:item', 'items: an item needs a title, a course or a link');
select tests.throws(format($q$insert into public.plan_items (plan_id, day, title, planned_minutes) values (%L, '2026-12-05', 'x', 3)$q$, tests.id('w1')), 'check constraint', 'items: at least 5 planned minutes');
select tests.throws(format($q$insert into public.plan_items (plan_id, day, title, planned_minutes) values (%L, '2026-12-05', 'x', 800)$q$, tests.id('w1')), 'check constraint', 'items: at most 12 hours');
select tests.throws(format($q$insert into public.plan_items (plan_id, day, lecture_id, task_id, planned_minutes) values (%L, '2026-12-05', %L, %L, 30)$q$, tests.id('w1'), tests.id('dana_lec4b'), tests.id('task4b')), 'items_one_link', 'items: one link at most');
select tests.throws($$update public.plan_items set title = '' where title = 'Read ahead'$$, 'invalid:item', 'items: the only label of an item cannot be emptied');
-- done
select tests.ok(tests.affected($$update public.plan_items set status = 'done' where title = 'Chapter 3'$$) = 1, 'items: Dana marks an item done (step)');
select tests.ok((select now() - completed_at < interval '1 minute' from public.plan_items where title = 'Chapter 3'), 'items: "done" records the time (server)');
select tests.throws($$update public.plan_items set completed_at = now() - interval '9 days'$$, 'permission denied', 'items: the done time is never written by the student');
select tests.throws(format($q$update public.plan_items set plan_id = %L$q$, tests.id('w1')), 'permission denied', 'items: an item never changes week');
select tests.throws($$update public.plan_items set status = 'skipped'$$, 'check constraint', 'items: status from the approved set only');
reset role;
insert into tests.ids select 'i_lec', id from public.plan_items where owner = tests.id('dana') and lecture_id is not null;
insert into tests.ids select 'i_ch3', id from public.plan_items where owner = tests.id('dana') and title = 'Chapter 3';

-- ---------------------------------------------------------------- 3. a session started from a plan item (planned vs actual per item)
select tests.login('dana');
set role authenticated;
insert into public.study_sessions (source, plan_item_id, lecture_id, started_at, ended_at)
  values ('manual', tests.id('i_lec'), tests.id('dana_lec4b'), now() - interval '9 days 2 hours', now() - interval '9 days 1 hour 20 minutes');
select tests.ok((select active_seconds = 2400 and plan_item_id = tests.id('i_lec') and course_id = tests.id('dana_course') from public.study_sessions where plan_item_id is not null),
  '4B: a session records the plan item it came from (40 of 45 planned minutes)');
insert into public.study_sessions (plan_item_id, course_id) values (tests.id('i_ch3'), tests.id('dana_course'));
select tests.ok((select plan_item_id = tests.id('i_ch3') and status = 'running' from public.study_sessions where status <> 'finished'), '4B: a timer session can start from a plan item');
delete from public.study_sessions where status <> 'finished';
select tests.ok((select status from public.plan_items where id = tests.id('i_lec')) = 'planned', 'Q-17: a session never marks the item done by itself');
reset role;

-- ---------------------------------------------------------------- 4. plan_copy: copy a week, carry the unfinished items (Q-17 a)
select tests.login('dana');
set role authenticated;
select tests.ok(public.plan_copy(tests.id('w1'), '2026-12-12', false) = 5, 'Q-17: copying a week copies every item into the next week (new plan)');
select tests.ok((select count(*) from public.plan_items i join public.weekly_plans p on p.id = i.plan_id where p.week_start = '2026-12-12' and i.status = 'planned' and i.day between '2026-12-12' and '2026-12-18') = 5,
  'copy: the copies are on the same weekdays, not done');
select tests.ok((select string_agg(to_char(i.day, 'MM-DD'), ',' order by i.day, i.position) from public.plan_items i join public.weekly_plans p on p.id = i.plan_id where p.week_start = '2026-12-12') = '12-12,12-13,12-13,12-15,12-17',
  'copy: each day moves by one week');
select tests.ok((select count(*) from public.plan_items where plan_id = tests.id('w1') and status = 'planned') = 4, 'copy: the source week is not changed');
select tests.ok(public.plan_copy(tests.id('w1'), '2026-12-19', true) = 4, 'Q-17: carrying copies only the items still planned');
select tests.ok((select count(*) from public.plan_items where plan_id = tests.id('w1') and status = 'carried') = 4
  and (select count(*) from public.plan_items where plan_id = tests.id('w1') and status = 'done') = 1, 'carry: the source items are marked carried (history kept), the done one stays done');
select tests.ok(public.plan_copy(tests.id('w1'), '2026-12-19', true) = 0, 'carry: nothing left to carry the second time');
select tests.throws(format($q$select public.plan_copy(%L, '2026-12-05', false)$q$, tests.id('w1')), 'invalid:items', 'copy: not onto the same week');
select tests.throws(format($q$select public.plan_copy(%L, '2026-12-08', false)$q$, tests.id('w1')), 'invalid:week_overlap', 'copy: not onto a week that overlaps another plan');
select tests.throws($$select public.plan_copy(gen_random_uuid(), '2027-01-02', false)$$, 'notFound:plan', 'copy: an unknown week is not found');
reset role;
select tests.ok((select count(*) from public.weekly_plans where owner = tests.id('dana')) = 3, 'copy: the two target weeks were created, no other');

-- ---------------------------------------------------------------- 5. isolation (§42)
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.semester_goals') + tests.count('select * from public.weekly_plans') + tests.count('select * from public.plan_items') = 0,
  'isolation 4B: Eli sees none of Dana''s goals, plans or items');
select tests.ok(tests.affected(format($q$update public.weekly_plans set note = 'x' where id = %L$q$, tests.id('w1'))) = 0
  and tests.affected($$update public.semester_goals set notes = 'x'$$) = 0 and tests.affected($$update public.plan_items set status = 'done'$$) = 0,
  'isolation 4B: Eli cannot update Dana''s plan, goals or items');
select tests.ok(tests.affected($$delete from public.weekly_plans$$) + tests.affected($$delete from public.semester_goals$$) + tests.affected($$delete from public.plan_items$$) = 0,
  'isolation 4B: Eli cannot delete Dana''s plan, goals or items');
select tests.throws(format($q$insert into public.plan_items (plan_id, day, title, planned_minutes) values (%L, '2026-12-05', 'x', 30)$q$, tests.id('w1')), 'foreign key', 'isolation 4B: Eli cannot add an item to Dana''s week');
select tests.throws(format($q$insert into public.semester_goals (semester_id, kind, target) values (%L, 'study_hours', 1)$q$, tests.id('dana_sem')), 'foreign key', 'isolation 4B: Eli cannot set a goal on Dana''s semester');
select tests.throws(format($q$insert into public.semester_goals (owner, semester_id, kind, target) values (%L, %L, 'study_hours', 1)$q$, tests.id('dana'), tests.id('dana_sem')), 'permission denied', 'isolation 4B: Eli cannot write a goal as Dana');
select tests.throws(format($q$select public.plan_copy(%L, '2027-03-06', false)$q$, tests.id('w1')), 'notFound:plan', 'isolation 4B: Eli cannot copy Dana''s week');
insert into public.weekly_plans (week_start) values ('2026-12-05');
select tests.throws(format($q$insert into public.plan_items (plan_id, day, lecture_id, planned_minutes) select id, '2026-12-05', %L, 30 from public.weekly_plans$q$, tests.id('dana_lec4b')), 'foreign key', 'isolation 4B: Eli cannot link his item to Dana''s lecture');
select tests.throws(format($q$insert into public.study_sessions (plan_item_id) values (%L)$q$, tests.id('i_ch3')), 'foreign key', 'isolation 4B: Eli cannot start a session from Dana''s item');
delete from public.weekly_plans;
reset role;
select tests.ok((select count(*) from public.plan_items where owner = tests.id('dana')) = 14 and (select note from public.weekly_plans where id = tests.id('w1')) = 'Midterm week',
  'isolation 4B: Dana''s rows unchanged after Eli''s attempts');

-- ---------------------------------------------------------------- 6. pending, anonymous and staff see nothing (§34)
select tests.login('fay');
set role authenticated;
select tests.ok(tests.count('select * from public.weekly_plans') = 0, 'gate 4B: a pending student reads nothing');
select tests.throws($$insert into public.weekly_plans (week_start) values ('2026-12-05')$$, 'row-level security', 'gate 4B: a pending student cannot plan a week');
reset role;
set role anon;
select tests.throws($$select * from public.semester_goals$$, 'permission denied', 'anon 4B: no access to goals');
select tests.throws($$select * from public.weekly_plans$$, 'permission denied', 'anon 4B: no access to plans');
select tests.throws($$select * from public.plan_items$$, 'permission denied', 'anon 4B: no access to items');
select tests.throws($$select public.plan_copy(gen_random_uuid(), '2027-01-02', false)$$, 'permission denied', 'anon 4B: cannot run plan_copy');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.semester_goals') + tests.count('select * from public.weekly_plans') + tests.count('select * from public.plan_items') = 0,
  'privacy 4B: the owner at AAL2 sees no goal, plan or item');
select tests.ok(tests.affected(format($q$update public.weekly_plans set note = 'x' where id = %L$q$, tests.id('w1'))) = 0, 'privacy 4B: the owner cannot edit a student''s plan');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.semester_goals') + tests.count('select * from public.plan_items') = 0, 'privacy 4B: a supervisor sees no goal and no item');
reset role;

-- ---------------------------------------------------------------- 7. deleting linked rows
select tests.login('dana');
set role authenticated;
insert into public.semesters (name, starts_on, ends_on) values ('Summer 4B', '2027-06-01', '2027-08-30');
insert into public.courses (semester_id, name, code) select id, 'Waves', 'PH340' from public.semesters where name = 'Summer 4B';
insert into public.lectures (course_id, starts_at) select id, now() - interval '1 day' from public.courses where code = 'PH340';
insert into public.semester_goals (semester_id, course_id, kind, target) select semester_id, id, 'study_hours', 10 from public.courses where code = 'PH340';
insert into public.semester_goals (semester_id, kind, title) select id, 'custom', 'Summer goal' from public.semesters where name = 'Summer 4B';
insert into public.weekly_plans (week_start) values ('2027-06-05');
insert into public.plan_items (plan_id, day, lecture_id, planned_minutes) select (select id from public.weekly_plans where week_start = '2027-06-05'), '2027-06-06', id, 30
  from public.lectures where course_id = (select id from public.courses where code = 'PH340');
insert into public.study_sessions (source, plan_item_id, started_at, ended_at)
  select 'manual', id, now() - interval '30 days 1 hour', now() - interval '30 days' from public.plan_items where day = '2027-06-06';
select tests.ok(tests.affected($$delete from public.courses where code = 'PH340'$$) = 1, 'delete: Dana deletes a course (step)');
select tests.ok(tests.count($$select * from public.plan_items where day = '2027-06-06' and course_id is null and lecture_id is null$$) = 1,
  'delete: deleting a course keeps its plan items, unlinked');
select tests.ok(tests.count($$select * from public.semester_goals where kind = 'study_hours' and target = 10$$) = 0, 'delete: deleting a course deletes the goals set for it');
select tests.ok(tests.affected($$delete from public.weekly_plans where week_start = '2027-06-05'$$) = 1, 'delete: Dana deletes a week plan (step)');
select tests.ok(tests.count($$select * from public.plan_items where day = '2027-06-06'$$) = 0
  and tests.count($$select * from public.study_sessions where active_seconds = 3600 and plan_item_id is null and started_at < now() - interval '29 days'$$) = 1,
  'delete: a week plan goes with its items; sessions started from them stay (unlinked)');
select tests.ok(tests.affected($$delete from public.semesters where name = 'Summer 4B'$$) = 1, 'delete: Dana deletes an empty semester (step)');
select tests.ok(tests.count($$select * from public.semester_goals where title = 'Summer goal'$$) = 0, 'delete: deleting an empty semester deletes its goals');
select tests.ok(tests.affected(format($q$delete from public.plan_items where id = %L$q$, tests.id('i_ch3'))) = 1, 'delete: Dana deletes one item');
select tests.ok(tests.affected(format($q$delete from public.semester_goals where id = %L$q$, tests.id('g_hours'))) = 1, 'delete: Dana deletes a goal');
reset role;

-- ---------------------------------------------------------------- 8. limits
select tests.login('dana');
set role authenticated;
insert into public.weekly_plans (week_start) values ('2027-02-06');
insert into public.plan_items (plan_id, day, title, planned_minutes)
  select (select id from public.weekly_plans where week_start = '2027-02-06'), '2027-02-06', 'Item ' || g, 10 from generate_series(1, 200) g;
select tests.throws($$insert into public.plan_items (plan_id, day, title, planned_minutes) select id, '2027-02-07', 'One more', 10 from public.weekly_plans where week_start = '2027-02-06'$$,
  'limit:plan_items', 'limit: at most 200 items in a week');
select tests.ok(public.plan_copy((select id from public.weekly_plans where week_start = '2027-02-06'), '2027-02-13', false) = 200, 'limit: a full week can be copied into an empty one');
select tests.throws($$select public.plan_copy((select id from public.weekly_plans where week_start = '2027-02-06'), '2027-02-13', false)$$, 'limit:plan_items',
  'limit: a copy past the limit is refused');
select tests.ok(tests.count($$select * from public.plan_items i join public.weekly_plans p on p.id = i.plan_id where p.week_start = '2027-02-13'$$) = 200,
  'limit: a refused copy adds nothing (all or nothing)');
delete from public.weekly_plans where week_start = '2027-02-13';
delete from public.weekly_plans where week_start = '2027-02-06';
reset role;

-- ---------------------------------------------------------------- 9. subscription states (D-04)
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.weekly_plans') = 3 and tests.count('select * from public.semester_goals') > 0, 'D-04 4B: read-only can still read plans and goals');
select tests.ok(tests.affected($$update public.plan_items set status = 'done'$$) = 0 and tests.affected($$update public.weekly_plans set note = 'x'$$) = 0
  and tests.affected($$update public.semester_goals set notes = 'x'$$) = 0, 'D-04 4B: read-only cannot change a plan, an item or a goal');
select tests.throws($$insert into public.weekly_plans (week_start) values ('2027-04-03')$$, 'row-level security', 'D-04 4B: read-only cannot add a week');
select tests.throws(format($q$select public.plan_copy(%L, '2027-04-03', false)$q$, tests.id('w1')), 'row-level security', 'D-04 4B: read-only cannot copy a week');
select tests.ok(tests.affected($$delete from public.plan_items$$) + tests.affected($$delete from public.semester_goals$$) = 0, 'D-04 4B: read-only cannot delete');
reset role;
update public.subscriptions set expires_at = now() - interval '73 hours' where student_id = tests.id('dana') and status = 'active';
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.weekly_plans') + tests.count('select * from public.plan_items') + tests.count('select * from public.semester_goals') = 0, 'D-04 4B: locked hides plans, items and goals');
reset role;
select tests.ok((select count(*) from public.plan_items where owner = tests.id('dana')) = 13, 'D-04 4B: locked keeps every item (nothing deleted)');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';

-- ---------------------------------------------------------------- 10. catalog: the fixed pattern, no staff policy
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('semester_goals','weekly_plans','plan_items')) = 12,
  'catalog 4B: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('semester_goals','weekly_plans','plan_items')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = auth\.uid\(\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 4B: every policy is owner + content gate, none mentions staff');
select tests.ok(not exists (
  select 1 from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('semester_goals','weekly_plans','plan_items') and grantee = 'anon'), 'catalog 4B: anon holds no rights');
select tests.ok(not exists (select 1 from information_schema.column_privileges
   where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE')
     and ((table_name = 'semester_goals' and column_name in ('done_at','owner','id'))
       or (table_name = 'plan_items' and column_name in ('completed_at','owner','id'))
       or (table_name = 'weekly_plans' and column_name in ('owner','id'))
       or (table_name = 'study_sessions' and column_name in ('active_seconds','last_seen_at','segment_started_at','owner','id')))),
  'catalog 4B: done times, owners and ids are never writable; 4A time columns still are not');
select tests.ok(not has_function_privilege('anon', 'public.plan_copy(uuid, date, boolean)', 'execute')
  and (select not prosecdef from pg_proc where proname = 'plan_copy' and pronamespace = 'public'::regnamespace),
  'catalog 4B: plan_copy runs as the student (security invoker), not for anon');
select tests.ok(not has_function_privilege('authenticated', 'private.plan_item_row()', 'execute') and not has_function_privilege('authenticated', 'private.goal_row()', 'execute'),
  'catalog 4B: the plan triggers cannot be called by the API roles');

-- ---------------------------------------------------------------- summary
select format('PASS: %s assertions', count(*)) as result from tests.log;
