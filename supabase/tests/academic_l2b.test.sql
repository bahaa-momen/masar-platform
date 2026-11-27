-- =============================================================================
-- Section L-2B — weekly study: the planner (plan docs/l2b-plan.md, W-4 a).
-- Runs after academic_l2a.test.sql in the same database (tests.* helpers, Dana / Eli / the owner).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. defaults (N-2)
select tests.ok((select bool_and(weekly_lectures is null and study_weekday is null and review_weekday is null and study_factor = 150) from public.courses),
  'L-2B N-2: existing courses have no rhythm and the default study time (150%)');
select tests.ok((select bool_and(kind = 'general' and origin = 'manual') from public.plan_items), 'L-2B N-2: existing plan items are general and manual');

-- ---------------------------------------------------------------- 2. Dana: course rhythm, her minutes per day, suggested items
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.courses set weekly_lectures = 2, study_weekday = 6, review_weekday = 2, study_factor = 200 where id = %L$q$, tests.id('dana_course'))) = 1,
  'L-2B: Dana sets her course rhythm (2 a week, study Saturday, review Tuesday, 200%)');
select tests.throws(format($q$update public.courses set study_weekday = 7 where id = %L$q$, tests.id('dana_course')), 'check constraint', 'L-2B: a weekday out of 0–6 refused');
select tests.throws(format($q$update public.courses set study_factor = 20 where id = %L$q$, tests.id('dana_course')), 'check constraint', 'L-2B: a study time under 50% refused');
select tests.throws(format($q$update public.courses set weekly_lectures = 21 where id = %L$q$, tests.id('dana_course')), 'check constraint', 'L-2B: more than 20 lectures a week refused');
insert into public.study_rhythm (day_minutes, backlog_minutes) values (array[60,120,120,120,120,0,180], 45);
select tests.ok(tests.count('select id from public.study_rhythm') = 1, 'L-2B: Dana saves her minutes per day');
select tests.throws($$insert into public.study_rhythm (day_minutes) values (array[60,60,60,60,60,60,60])$$, 'limit:study_rhythm', 'L-2B: one rhythm per student');
select tests.throws($$update public.study_rhythm set day_minutes = array[60,60,60]$$, 'check constraint', 'L-2B: the week has 7 days');
select tests.throws($$update public.study_rhythm set day_minutes = array[]::smallint[]$$, 'check constraint', 'L-2B: an empty week refused');
select tests.throws($$update public.study_rhythm set day_minutes = array[60,60,60,60,60,60,961]$$, 'check constraint', 'L-2B: at most 960 minutes a day');
select tests.throws($$update public.study_rhythm set day_minutes = array[60,60,60,60,60,60,null]::smallint[]$$, 'check constraint', 'L-2B: no empty day');
select tests.throws($$update public.study_rhythm set backlog_minutes = 500$$, 'check constraint', 'L-2B: at most 480 minutes of late lectures a day');
select tests.ok(tests.affected($$update public.study_rhythm set backlog_minutes = 30$$) = 1, 'L-2B: she changes it');
insert into public.weekly_plans (week_start) values ('2030-03-02');
insert into public.plan_items (plan_id, day, course_id, planned_minutes, kind, origin)
  select id, '2030-03-02', tests.id('dana_course'), 90, 'study', 'suggested' from public.weekly_plans where week_start = '2030-03-02';
select tests.ok(tests.count($$select id from public.plan_items where kind = 'study' and origin = 'suggested'$$) = 1, 'W-4: an accepted suggestion is saved as suggested, with its kind');
select tests.throws($$update public.plan_items set origin = 'manual' where kind = 'study'$$, 'permission denied', 'L-2B: where an item came from is not rewritten');
select tests.ok(tests.affected($$update public.plan_items set kind = 'review' where kind = 'study' and origin = 'suggested'$$) = 1, 'L-2B: the kind can be changed');
select tests.throws($$update public.plan_items set kind = 'party' where origin = 'suggested'$$, 'check constraint', 'L-2B: unknown kind refused');
reset role;

-- ---------------------------------------------------------------- 3. isolation, staff, read-only
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select id from public.study_rhythm') = 0, 'isolation L-2B: Eli reads no rhythm of Dana');
select tests.ok(tests.affected('update public.study_rhythm set backlog_minutes = 0') = 0, 'isolation L-2B: Eli changes none');
select tests.ok(tests.affected(format($q$update public.courses set study_weekday = 1 where id = %L$q$, tests.id('dana_course'))) = 0, 'isolation L-2B: Eli cannot change her course rhythm');
insert into public.study_rhythm (day_minutes) values (array[30,30,30,30,30,30,30]);
select tests.ok(tests.count('select id from public.study_rhythm') = 1, 'L-2B: Eli has her own');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select id from public.study_rhythm') = 0, 'privacy L-2B: the owner at AAL2 reads no rhythm');
reset role;
set role anon;
select tests.throws($$select id from public.study_rhythm$$, 'permission denied', 'anon L-2B: no access');
reset role;
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_l2b: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.study_rhythm where backlog_minutes = 30') = 1, 'D-04 L-2B: read-only reads her rhythm');
reset role;
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected('delete from public.study_rhythm') = 1, 'L-2B: she can delete her rhythm (back to the defaults)');
reset role;

-- clean up
delete from public.weekly_plans where owner = tests.id('dana') and week_start = '2030-03-02';
delete from public.study_rhythm;
update public.courses set weekly_lectures = null, study_weekday = null, review_weekday = null, study_factor = 150 where id = tests.id('dana_course');

select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'study_rhythm') = 4, 'catalog L-2B: 4 policies on study_rhythm');
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('plan_items','courses')) = 8, 'catalog L-2B: the plan item and course policies are unchanged');

select format('PASS: %s assertions', count(*)) as result from tests.log;
