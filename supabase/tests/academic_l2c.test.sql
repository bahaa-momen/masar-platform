-- =============================================================================
-- Section L-2C — weekly study: lecture reviews (plan docs/l2c-plan.md, W-2 a).
-- Runs after academic_l2b.test.sql in the same database (tests.* helpers, Dana / Eli / the owner).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. defaults (N-2)
select tests.ok((select bool_and(review_step = 0 and review_due is null) from public.lectures), 'L-2C N-2: existing lectures are on step 0 with no review date');
select tests.ok((select bool_and(lecture_ladder = array[1,3,7,14,30]::smallint[]) from public.review_settings), 'L-2C N-2: existing review settings get the default ladder');

-- ---------------------------------------------------------------- 2. Dana records reviews
select tests.login('dana');
set role authenticated;
insert into public.lectures (course_id, title, starts_at, study_status) values (tests.id('dana_course'), 'L2C studied', '2026-11-10 10:00+02', 'done'), (tests.id('dana_course'), 'L2C open', '2026-11-11 10:00+02', 'not_started');
reset role;
insert into tests.ids select 'l2c_done', id from public.lectures where owner = tests.id('dana') and title = 'L2C studied';
insert into tests.ids select 'l2c_open', id from public.lectures where owner = tests.id('dana') and title = 'L2C open';
select tests.login('dana');
set role authenticated;
select public.lecture_review_record(tests.id('l2c_done'), 'good', 1, (now() at time zone 'UTC')::date + 3);
select tests.ok((select review_step = 1 and review_due = (now() at time zone 'UTC')::date + 3 from public.lectures where id = tests.id('l2c_done')), 'W-2: a review moves the lecture to its new step and date');
select tests.ok(tests.count(format($q$select id from public.lecture_reviews where lecture_id = %L and rating = 'good' and step_before = 0 and step_after = 1$q$, tests.id('l2c_done'))) = 1, 'L-2C: …and the review is in her log');
select public.lecture_review_record(tests.id('l2c_done'), 'again', 0, (now() at time zone 'UTC')::date + 1);
select tests.ok((select review_step = 0 from public.lectures where id = tests.id('l2c_done')) and tests.count(format($q$select id from public.lecture_reviews where lecture_id = %L$q$, tests.id('l2c_done'))) = 2, 'W-2: "again" moves it down, logged');
select tests.throws(format($q$select public.lecture_review_record(%L, 'good', 1, (now() at time zone 'UTC')::date + 3)$q$, tests.id('l2c_open')), 'invalid:not_studied', 'L-2C: no review on a lecture not studied');
select tests.throws(format($q$select public.lecture_review_record(%L, 'meh', 1, null)$q$, tests.id('l2c_done')), 'check constraint', 'L-2C: unknown rating refused');
select tests.throws(format($q$select public.lecture_review_record(%L, 'good', 9, null)$q$, tests.id('l2c_done')), 'check constraint', 'L-2C: a step past 8 refused');
select tests.throws(format($q$select public.lecture_review_record(%L, 'good', 1, (now() at time zone 'UTC')::date + 900)$q$, tests.id('l2c_done')), 'invalid:review_due', 'L-2C: a review date too far away refused');
select tests.throws(format($q$select public.lecture_review_record(%L, 'good', 1, null)$q$, gen_random_uuid()), 'notFound', 'L-2C: an unknown lecture → not found');
select tests.throws($$update public.lecture_reviews set rating = 'good'$$, 'permission denied', 'L-2C: a recorded review is never changed');
-- her ladder
select tests.ok(tests.affected($$update public.review_settings set lecture_ladder = array[2,5,12]$$) <= 1, 'L-2C: she changes her ladder (if she has a settings row)');
insert into public.review_settings (lecture_ladder) select array[2,5,12]::smallint[] where not exists (select 1 from public.review_settings);
select tests.ok(tests.count($$select id from public.review_settings where lecture_ladder = array[2,5,12]::smallint[]$$) = 1, 'L-2C: her ladder is saved');
select tests.throws($$update public.review_settings set lecture_ladder = array[]::smallint[]$$, 'check constraint', 'L-2C: an empty ladder refused');
select tests.throws($$update public.review_settings set lecture_ladder = array[1,2,3,4,5,6,7,8,9]$$, 'check constraint', 'L-2C: at most 8 steps');
select tests.throws($$update public.review_settings set lecture_ladder = array[0,3]$$, 'check constraint', 'L-2C: an interval of 0 days refused');
select tests.throws($$update public.review_settings set lecture_ladder = array[3,400]$$, 'check constraint', 'L-2C: an interval over 365 days refused');
reset role;

-- ---------------------------------------------------------------- 3. isolation, staff, read-only
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select id from public.lecture_reviews') = 0, 'isolation L-2C: Eli reads none of her reviews');
select tests.throws(format($q$select public.lecture_review_record(%L, 'good', 1, null)$q$, tests.id('l2c_done')), 'notFound', 'isolation L-2C: Eli cannot record a review on her lecture');
select tests.throws(format($q$insert into public.lecture_reviews (lecture_id, rating, step_before, step_after) values (%L, 'good', 0, 1)$q$, tests.id('l2c_done')), 'foreign key', 'isolation L-2C: Eli cannot write into her log');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select id from public.lecture_reviews') = 0, 'privacy L-2C: the owner at AAL2 reads no review');
reset role;
set role anon;
select tests.throws($$select id from public.lecture_reviews$$, 'permission denied', 'anon L-2C: no access');
reset role;
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_l2c: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.lecture_reviews') = 2, 'D-04 L-2C: read-only reads her log');
reset role;
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';

-- deleting the lecture deletes its log (cascade)
delete from public.lectures where id in (tests.id('l2c_done'), tests.id('l2c_open'));
select tests.ok((select count(*) from public.lecture_reviews where owner = tests.id('dana')) = 0, 'L-2C: deleting the lecture deletes its reviews');
update public.review_settings set lecture_ladder = array[1,3,7,14,30] where owner = tests.id('dana');

select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'lecture_reviews') = 4, 'catalog L-2C: 4 policies on lecture_reviews');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'UPDATE' and table_name = 'lecture_reviews'), 'catalog L-2C: reviews are never updated');

select format('PASS: %s assertions', count(*)) as result from tests.log;
