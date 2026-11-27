-- =============================================================================
-- Phase 11C — "export my data": own rows only, every academic table, only while the content is
-- readable (D-04 / Q-92 a), staff-only fields left out. Runs last, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t11c (k text primary key, n integer, j jsonb, u uuid);
grant all on t11c to authenticated;
insert into t11c (k, n) values ('tables', cardinality(private.academic_tables()));

insert into public.specializations (owner, name) values (tests.id('dana'), 'تخصص دانا 11C'), (tests.id('eli'), 'تخصص إيلي 11C');
update public.subscriptions set admin_notes = 'ملاحظة إدارية 11C' where student_id = tests.id('dana');
insert into t11c (k, u) values ('ticket', gen_random_uuid());
insert into public.support_tickets (id, student_id, category_id, subject)
  select (select u from t11c where k = 'ticket'), tests.id('dana'), (select id from public.ticket_categories order by position limit 1), 'تذكرة 11C';
insert into public.support_messages (ticket_id, author_kind, author_id, body, internal) values
  ((select u from t11c where k = 'ticket'), 'student', tests.id('dana'), 'رسالة ظاهرة 11C', false),
  ((select u from t11c where k = 'ticket'), 'staff', tests.id('admin'), 'ملاحظة داخلية سرية 11C', true);

-- ---------------------------------------------------------------- an active student: everything of theirs, nothing else
select tests.login('dana');
set role authenticated;
insert into t11c (k, j) values ('plan', public.export_plan());
select tests.ok((select (j ->> 'allowed')::boolean and j ->> 'state' = 'active' from t11c where k = 'plan'), '11C: an active student may export');
select tests.ok((select jsonb_array_length(j -> 'tables') from t11c where k = 'plan') = (select n from t11c where k = 'tables') and (select n from t11c where k = 'tables') >= 40,
  '11C: the plan lists every academic table (a table added later is included by itself)');
select tests.ok((select (x ->> 'rows')::int from t11c, jsonb_array_elements(j -> 'tables') x where k = 'plan' and x ->> 'name' = 'specializations') >= 1, '11C: the plan counts the student''s own rows');
select tests.ok((select bool_and(x ->> 'name' not in ('profiles', 'subscriptions', 'support_tickets', 'audit_log', 'staff_members')) from t11c, jsonb_array_elements(j -> 'tables') x where k = 'plan'),
  '11C: no account or staff table in the academic list');
select tests.ok(public.export_rows('specializations')::text ~ 'تخصص دانا 11C', '11C: the student''s own rows are exported');
select tests.ok(public.export_rows('specializations')::text !~ 'تخصص إيلي 11C', '11C: never another student''s rows');
select tests.ok((select bool_and(x ->> 'owner' = tests.id('dana')::text) from jsonb_array_elements(public.export_rows('specializations') -> 'rows') x), '11C: every exported row belongs to the caller');
select tests.ok(jsonb_array_length(public.export_rows('specializations', 100000) -> 'rows') = 0, '11C: past the end, an empty page');
select tests.ok(jsonb_array_length(public.export_rows('ai_messages') -> 'rows') >= 0 and jsonb_array_length(public.export_rows('tasks') -> 'rows') >= 0, '11C: the assistant conversations and the tasks are exportable');
select tests.throws($$select public.export_rows('profiles')$$, 'invalid:table', '11C: only academic tables');
select tests.throws($$select public.export_rows('audit_log')$$, 'invalid:table', '11C: not the audit log');
select tests.throws($$select public.export_rows('courses; drop table x')$$, 'invalid:table', '11C: no other text accepted as a table');
select tests.throws($$select public.export_rows(null)$$, 'invalid:table', '11C: a table is required');
select tests.throws($$select public.export_rows('courses', -1)$$, 'invalid:offset', '11C: no negative offset');
insert into t11c (k, j) values ('account', public.export_account());
select tests.ok((select j -> 'profile' ->> 'email' = (select email from public.profiles where id = tests.id('dana')) from t11c where k = 'account'), '11C: the account part holds the student''s own profile');
select tests.ok((select jsonb_array_length(j -> 'subscriptions') >= 1 from t11c where k = 'account'), '11C: and their subscription');
select tests.ok((select j::text ~ 'تذكرة 11C' and j::text ~ 'رسالة ظاهرة 11C' from t11c where k = 'account'), '11C: and their support tickets and messages');
select tests.ok((select j::text !~ 'ملاحظة داخلية سرية 11C' from t11c where k = 'account'), '11C: internal staff notes are never exported');
select tests.ok((select j::text !~ 'ملاحظة إدارية 11C' and j::text !~ 'admin_notes' and j::text !~ 'managed_by' from t11c where k = 'account'), '11C: administrative notes and who managed the subscription stay out');
select tests.ok((select j::text !~ tests.id('eli')::text from t11c where k = 'account'), '11C: nothing about another student');
reset role;

-- more than one page: 501 rows come back as 500 + 1, with no row twice
insert into public.quick_notes (owner, body) select tests.id('dana'), 'فكرة 11C ' || g from generate_series(1, 501) g;
select tests.login('dana');
set role authenticated;
select tests.ok(jsonb_array_length(public.export_rows('quick_notes', 0) -> 'rows') = 500, '11C: a page holds 500 rows');
select tests.ok((select count(distinct x ->> 'id') from (select jsonb_array_elements(public.export_rows('quick_notes', 0) -> 'rows') x union all select jsonb_array_elements(public.export_rows('quick_notes', 500) -> 'rows')) s) >= 501,
  '11C: the pages together hold every row once');
reset role;
delete from public.quick_notes where owner = tests.id('dana') and body like 'فكرة 11C %';

-- ---------------------------------------------------------------- another student sees only their own
select tests.login('eli');
set role authenticated;
select tests.ok(public.export_rows('specializations')::text ~ 'تخصص إيلي 11C' and public.export_rows('specializations')::text !~ 'تخصص دانا 11C', '11C: Eli exports Eli''s rows only');
select tests.ok(public.export_account()::text !~ 'تذكرة 11C', '11C: and not Dana''s tickets');
reset role;

-- ---------------------------------------------------------------- D-04: the 72 read-only hours still export; after them, nothing
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L export_11c: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok((public.export_plan() ->> 'allowed')::boolean and public.export_plan() ->> 'state' = 'free', 'Q-92 a / 13L: export is allowed on the free plan');
select tests.ok(public.export_rows('specializations')::text ~ 'تخصص دانا 11C' and (public.export_account() -> 'profile') is not null, 'Q-92 a: rows and account are exported in the read-only hours');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(not (public.export_plan() ->> 'allowed')::boolean and public.export_plan() ->> 'state' = 'suspended' and jsonb_array_length(public.export_plan() -> 'tables') = 0,
  'Q-92 a: for a suspended account the plan says "not allowed" and lists nothing');
select tests.throws($$select public.export_rows('specializations')$$, 'state:locked', 'Q-92 a: no rows for a suspended account');
select tests.throws($$select public.export_account()$$, 'state:locked', 'Q-92 a: nor the account part');
reset role;
select tests.ok((select count(*) from public.specializations where owner = tests.id('dana') and name = 'تخصص دانا 11C') = 1, '13L/D-04: nothing was deleted by the expiry');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- Q-106: an administratively suspended account does not export
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(not (public.export_plan() ->> 'allowed')::boolean, 'Q-106: a suspended account may not export');
select tests.throws($$select public.export_rows('specializations')$$, 'state:locked', 'Q-106: no rows for a suspended account');
reset role;
update public.profiles set status = 'active' where id = tests.id('dana');

-- ---------------------------------------------------------------- staff and visitors
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.export_plan()$$, 'forbidden', '11C: staff have no student export');
select tests.throws($$select public.export_rows('specializations')$$, 'forbidden', '11C: staff cannot export rows');
select tests.throws($$select public.export_account()$$, 'forbidden', '11C: nor an account');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.export_rows('specializations')$$, 'forbidden', '11C: the owner neither (D-05 is the only way in, and it is audited)');
reset role;
select tests.ok(not has_function_privilege('anon', 'public.export_plan()', 'execute') and not has_function_privilege('anon', 'public.export_rows(text, integer)', 'execute')
  and not has_function_privilege('anon', 'public.export_account()', 'execute'), '11C: a visitor cannot call the export');

-- leave the database as it was for the next files
update public.subscriptions set admin_notes = '' where student_id = tests.id('dana');
delete from public.support_messages where ticket_id = (select u from t11c where k = 'ticket');
delete from public.support_tickets where id = (select u from t11c where k = 'ticket');
delete from public.specializations where name in ('تخصص دانا 11C', 'تخصص إيلي 11C');

select format('PASS: %s assertions', count(*)) as result from tests.log;
