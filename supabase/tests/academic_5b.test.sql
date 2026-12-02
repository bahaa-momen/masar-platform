-- =============================================================================
-- Phase 5B — insight settings and insight responses (plan docs/phase5-plan.md §5B, Q-30 … Q-32).
-- Runs right after academic_5a.test.sql in the same database (same tests.* helpers and accounts).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. settings (Q-31)
select tests.login('dana');
set role authenticated;
insert into public.insight_settings default values;
select tests.ok((select sensitivity = 'medium' and disabled = '{}' and owner = auth.uid() from public.insight_settings), '5B: settings default to medium sensitivity, every rule on');
select tests.throws($$insert into public.insight_settings (sensitivity) values ('high')$$, 'limit:insight_settings', 'settings: one row per student');
select tests.ok(tests.affected($$update public.insight_settings set sensitivity = 'low', disabled = '{plan_slipping,load_rising}'$$) = 1, 'Q-31: Dana lowers the sensitivity and turns two rules off');
select tests.throws($$update public.insight_settings set disabled = '{nope}'$$, 'check constraint', 'settings: only known rules can be turned off');
select tests.throws($$update public.insight_settings set sensitivity = 'max'$$, 'check constraint', 'settings: three sensitivity levels');
reset role;

-- ---------------------------------------------------------------- 2. responses (Q-30, Q-32)
select tests.login('dana');
set role authenticated;
insert into public.weekly_plans (week_start) values ('2026-11-14');
insert into public.plan_items (plan_id, day, course_id, title, planned_minutes)
  select id, '2026-11-15', tests.id('dana_course'), 'From a suggestion', 60 from public.weekly_plans where week_start = '2026-11-14';
reset role;
insert into tests.ids select 'sugg_item', id from public.plan_items where owner = tests.id('dana') and title = 'From a suggestion';
select tests.login('dana');
set role authenticated;
insert into public.insight_responses (rule_key, subject, fingerprint, status, added_items)
  values ('lecture_backlog', tests.id('dana_course')::text, 'l1,l2,l3', 'accepted', array[tests.id('sugg_item')]);
select tests.ok(tests.count('select * from public.insight_responses') = 1, 'Q-32: an accepted suggestion keeps the plan items it added');
insert into public.insight_responses (rule_key, subject, fingerprint, status) values ('overdue_tasks', 'all', 't1,t2', 'dismissed');
select tests.throws($$insert into public.insight_responses (rule_key, subject, fingerprint, status) values ('overdue_tasks', 'all', 't9', 'dismissed')$$, 'duplicate key',
  'responses: one answer per warning (rule + subject)');
select tests.ok(tests.affected($$update public.insight_responses set fingerprint = 't1,t2,t3', status = 'snoozed', snoozed_until = now() + interval '3 days' where rule_key = 'overdue_tasks'$$) = 1,
  'Q-30: the answer is updated in place (later = snoozed 3 days)');
select tests.throws($$update public.insight_responses set snoozed_until = now() + interval '40 days' where rule_key = 'overdue_tasks'$$, 'invalid:snooze', 'responses: a snooze is at most 30 days');
select tests.throws($$update public.insight_responses set snoozed_until = now() - interval '1 hour' where rule_key = 'overdue_tasks'$$, 'invalid:snooze', 'responses: a snooze is in the future');
select tests.throws($$update public.insight_responses set status = 'dismissed' where rule_key = 'overdue_tasks'$$, 'responses_snooze', 'responses: snoozed ⇔ a snooze time');
select tests.throws($$insert into public.insight_responses (rule_key, subject, fingerprint, status) values ('nope', 'all', 'x', 'dismissed')$$, 'check constraint', 'responses: only known rules');
select tests.throws($$insert into public.insight_responses (rule_key, subject, fingerprint, status) values ('load_rising', 'ALL; drop', 'x', 'dismissed')$$, 'check constraint', 'responses: a plain subject');
select tests.throws($$insert into public.insight_responses (rule_key, subject, fingerprint, status, added_items) values ('load_rising', 'all', 'x', 'dismissed', array[tests.id('sugg_item')])$$,
  'responses_items', 'responses: only an acceptance adds items');
select tests.throws($$insert into public.insight_responses (rule_key, subject, fingerprint, status, added_items) values ('load_rising', 'all', 'x', 'accepted', array[gen_random_uuid()])$$,
  'invalid:items', 'responses: added items are the student''s plan items');
select tests.throws($$update public.insight_responses set subject = 'x' where rule_key = 'overdue_tasks'$$, 'permission denied', 'responses: the warning never changes');
reset role;

-- ---------------------------------------------------------------- 3. isolation, staff, gate
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.insight_settings') + tests.count('select * from public.insight_responses') = 0, 'isolation 5B: Eli sees none of Dana''s answers');
select tests.ok(tests.affected($$update public.insight_responses set fingerprint = 'x'$$) + tests.affected($$delete from public.insight_responses$$)
  + tests.affected($$update public.insight_settings set sensitivity = 'high'$$) = 0, 'isolation 5B: Eli cannot change or delete them');
select tests.throws(format($q$insert into public.insight_responses (rule_key, subject, fingerprint, status, added_items) values ('load_rising', 'all', 'x', 'accepted', array[%L::uuid])$q$, tests.id('sugg_item')),
  'invalid:items', 'isolation 5B: Eli cannot point at Dana''s plan item');
insert into public.insight_settings (sensitivity) values ('high');
delete from public.insight_settings;
reset role;
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.throws($$insert into public.insight_settings default values$$, 'row-level security', 'gate 5B: a suspended student cannot write');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select * from public.insight_responses$$, 'permission denied', 'anon 5B: no access');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.insight_settings') + tests.count('select * from public.insight_responses') = 0, 'privacy 5B: the owner at AAL2 sees nothing');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.insight_responses') = 0, 'privacy 5B: a supervisor sees nothing');
reset role;

-- ---------------------------------------------------------------- 4. read-only and locked (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_5b: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.insight_responses') = 2, 'D-04 5B: read-only can read the answers');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.insight_responses') = 0, '13L/D-04 5B: suspended hides them');
reset role;
select tests.ok((select count(*) from public.insight_responses where owner = tests.id('dana')) = 2, '13L/D-04 5B: suspended deletes nothing');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- undo: Dana removes the items an acceptance added, then the answer
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format('delete from public.plan_items where id = %L', tests.id('sugg_item'))) = 1, 'Q-32: undo removes the added item');
select tests.ok(tests.affected($$delete from public.insight_responses where rule_key = 'lecture_backlog'$$) = 1, 'Q-32: and then the answer');
reset role;

-- ---------------------------------------------------------------- 5. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('insight_settings','insight_responses')) = 8, 'catalog 5B: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('insight_settings','insight_responses')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 5B: every policy is owner + content gate, none mentions staff');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name in ('insight_settings','insight_responses') and grantee = 'anon'),
  'catalog 5B: anon holds no rights');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE')
  and table_name in ('insight_settings','insight_responses') and column_name in ('owner','id','created_at','updated_at')), 'catalog 5B: owners, ids and times are never writable');

select format('PASS: %s assertions', count(*)) as result from tests.log;
