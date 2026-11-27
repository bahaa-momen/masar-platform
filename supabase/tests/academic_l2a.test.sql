-- =============================================================================
-- Section L-2A — weekly study: intake and stages (plan docs/l2a-plan.md, W-1 … W-7 a).
-- Runs after academic_9d.test.sql in the same database: reuses the tests.* helpers, the accounts
-- (Dana and Eli active, the owner) and Dana's course.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. defaults (N-2)
select tests.ok((select bool_and(delivery = 'in_person') from public.courses), 'L-2A N-2: existing courses default to in person');
select tests.ok((select bool_and(published_on is null and watched_at is null) from public.lectures), 'L-2A N-2: existing lectures have no publish date and are not watched');
select tests.ok((select bool_and((study_status = 'done') = (studied_at is not null)) from public.lectures), 'L-2A: existing lectures marked done got a study date, the others none');

-- ---------------------------------------------------------------- 2. Dana: course delivery, recorded lectures, stages
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.courses set delivery = 'recorded' where id = %L$q$, tests.id('dana_course'))) = 1, 'L-2A: Dana sets her course as recorded');
select tests.throws(format($q$update public.courses set delivery = 'tv' where id = %L$q$, tests.id('dana_course')), 'check constraint', 'L-2A: unknown course delivery refused');
-- the week inbox inserts several recorded lectures at once (written the way the app does)
insert into public.lectures (course_id, source, number, title, starts_at, delivery, recording_url, published_on) values
  (tests.id('dana_course'), 'manual', 1, '', '2026-11-14 00:00+02', 'recorded', 'https://youtu.be/w1', '2026-11-14'),
  (tests.id('dana_course'), 'manual', 2, '', '2026-11-14 00:00+02', 'recorded', 'https://youtu.be/w2', '2026-11-14');
reset role;
insert into tests.ids select 'l2a_w1', id from public.lectures where owner = tests.id('dana') and recording_url = 'https://youtu.be/w1';
insert into tests.ids select 'l2a_w2', id from public.lectures where owner = tests.id('dana') and recording_url = 'https://youtu.be/w2';
select tests.ok((select count(*) = 2 and bool_and(published_on = '2026-11-14' and watched_at is null and studied_at is null and study_status = 'not_started')
  from public.lectures where id in (tests.id('l2a_w1'), tests.id('l2a_w2'))), 'L-2A: two recorded lectures with their publish date, not watched, not studied');

select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.lectures set watched_at = now() where id = %L$q$, tests.id('l2a_w1'))) = 1, 'L-2A: Dana marks a lecture watched');
reset role;
select tests.ok((select watched_at is not null and study_status = 'not_started' and studied_at is null from public.lectures where id = tests.id('l2a_w1')),
  'W-3: watching changes nothing in the study status');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.lectures set study_status = 'done' where id = %L$q$, tests.id('l2a_w2'))) = 1, 'W-3: Dana marks an unwatched lecture studied (allowed)');
reset role;
select tests.ok((select study_status = 'done' and studied_at is not null and watched_at is null from public.lectures where id = tests.id('l2a_w2')),
  'L-2A: studied_at set by the database; still not watched');
create temp table l2a_before as select studied_at from public.lectures where id = tests.id('l2a_w2');
grant select on l2a_before to authenticated;
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.lectures set notes = 'x' where id = %L$q$, tests.id('l2a_w2'))) = 1, 'L-2A: another change on the studied lecture');
select tests.ok((select l.studied_at = b.studied_at from public.lectures l, l2a_before b where l.id = tests.id('l2a_w2')), 'L-2A: …keeps the study date');
select tests.throws(format($q$update public.lectures set studied_at = '2020-01-01' where id = %L$q$, tests.id('l2a_w2')), 'permission denied', 'L-2A: the study date is not writable');
select tests.throws(format($q$update public.lectures set published_on = '1990-01-01' where id = %L$q$, tests.id('l2a_w1')), 'check constraint', 'L-2A: a publish date before 2000 refused');
select tests.ok(tests.affected(format($q$update public.lectures set study_status = 'in_progress' where id = %L$q$, tests.id('l2a_w2'))) = 1, 'L-2A: back to in progress');
reset role;
select tests.ok((select studied_at is null from public.lectures where id = tests.id('l2a_w2')), 'L-2A: leaving "done" clears the study date');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.lectures set watched_at = null, published_on = null where id = %L$q$, tests.id('l2a_w1'))) = 1, 'L-2A: watched and publish date can be cleared');
insert into public.lectures (course_id, title, starts_at, study_status) values (tests.id('dana_course'), 'L2A done at once', '2026-11-10 10:00+02', 'done');
select tests.ok((select studied_at is not null from public.lectures where title = 'L2A done at once'), 'L-2A: a lecture added as done gets its study date');
reset role;

-- ---------------------------------------------------------------- 3. isolation, staff, read-only
select tests.login('eli');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.lectures set watched_at = now() where id = %L$q$, tests.id('l2a_w2'))) = 0, 'isolation L-2A: Eli cannot mark her lecture watched');
select tests.ok(tests.affected(format($q$update public.courses set delivery = 'online' where id = %L$q$, tests.id('dana_course'))) = 0, 'isolation L-2A: Eli cannot change her course delivery');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count($$select id from public.lectures where watched_at is not null or published_on is not null$$) = 0, 'privacy L-2A: the owner reads none of her lectures');
reset role;
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_l2a: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count(format($q$select id from public.lectures where id = %L and study_status = 'in_progress'$q$, tests.id('l2a_w2'))) = 1, 'D-04 L-2A: read-only still reads her lectures');
reset role;
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';

-- clean up what this file added (later files expect the earlier state)
delete from public.lectures where id in (tests.id('l2a_w1'), tests.id('l2a_w2')) or title = 'L2A done at once';
update public.courses set delivery = 'in_person' where id = tests.id('dana_course');

select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated'
  and privilege_type = 'UPDATE' and table_name = 'lectures' and column_name = 'studied_at'), 'catalog L-2A: studied_at is never granted');
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'lectures') = 4, 'catalog L-2A: the lecture policies are unchanged (4)');

select format('PASS: %s assertions', count(*)) as result from tests.log;
