-- =============================================================================
-- Phase 11E — notifications from the server: devices, what is due, quiet hours, never twice,
-- only the scheduler's token, nothing for closed content. Runs last, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t11e (k text primary key, u uuid, s text);
grant all on t11e to authenticated, service_role;
insert into t11e (k, s) select 'token', token from private.push_config;
insert into t11e (k, s) values ('ep', 'https://push.example.test/send/' || md5(random()::text) || md5(random()::text));

-- ---------------------------------------------------------------- devices
select tests.login('dana');
set role authenticated;
select tests.ok(public.push_public_key() is null, '11E: no signing key before the push function made one');
select tests.throws($$select public.push_test()$$, 'state:no_device', '11E: a test needs a device');
select tests.throws($$select public.push_subscribe('http://insecure.example/x', repeat('A', 87), repeat('B', 22))$$, 'invalid:endpoint', '11E: https push addresses only');
select tests.throws($$select public.push_subscribe('https://push.example.test/x/abcdefghijk', 'short', repeat('B', 22))$$, 'invalid:keys', '11E: the device keys are checked');
select public.push_subscribe((select s from t11e where k = 'ep'), repeat('A', 87), repeat('B', 22), 'Test browser');
select tests.ok(tests.count('select * from public.push_subscriptions') = 1, '11E: the student sees her own device');
select tests.throws($$insert into public.push_subscriptions (student_id, endpoint, p256dh, auth) values (auth.uid(), 'https://x.test/abcdefghijklmnopqrstuvwxyz', repeat('A', 87), repeat('B', 22))$$, 'permission denied', '11E: no direct writes');
select tests.throws($$select * from public.push_sent$$, 'permission denied', '11E: the sent list is not readable by students');
select tests.throws($$select public.svc_push_take('x')$$, 'permission denied', '11E: the send list is the server''s only');
reset role;
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.push_subscriptions') = 0, '11E: another student sees no device of hers');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.push_subscriptions') = 0, '11E: staff see no devices');
select tests.throws($$select public.push_subscribe('https://push.example.test/x/abcdefghijklmnopqrstuv', repeat('A', 87), repeat('B', 22))$$, 'forbidden', '11E: staff accounts have no student notifications');
reset role;

-- ---------------------------------------------------------------- what is due (noon in Hebron, no quiet hours)
-- 13E: every time is relative to t0 = noon in Hebron, two days from today (the fixtures stay in the future and keep their local hours)
select (date_trunc('day', now() at time zone 'Asia/Hebron') + interval '2 days 12 hours') at time zone 'Asia/Hebron' as t0 \gset
update public.subscriptions set status = 'active', expires_at = (:'t0'::timestamptz + interval '11 days') where student_id = tests.id('dana') and status <> 'deactivated';
insert into public.notification_settings (owner, quiet_on) values (tests.id('dana'), false) on conflict (owner) do update set quiet_on = false, disabled = '{}';
insert into public.tasks (owner, title, due_at) values
  (tests.id('dana'), 'مهمة قريبة 11E', (:'t0'::timestamptz + interval '5 hours')),   -- in 5 h (within 24 h)
  (tests.id('dana'), 'مهمة بعيدة 11E', (:'t0'::timestamptz + interval '5 days 5 hours'));   -- in 5 days
insert into public.reminders (owner, remind_at, note) values (tests.id('dana'), (:'t0'::timestamptz + interval '-5 minutes'), 'راجع الفصل الثالث 11E');
select tests.ok((select count(*) from private.push_due((:'t0'::timestamptz + interval '0 minutes')) d where d.student_id = tests.id('dana') and d.kind = 'task_due' and d.title = 'مهمة قريبة 11E' and d.n = 5) = 1,
  '11E: a task due within her hours is due now, with the hours left');
select tests.ok((select count(*) from private.push_due((:'t0'::timestamptz + interval '0 minutes')) d where d.title = 'مهمة بعيدة 11E') = 0, '11E: a task due later is not');
select tests.ok((select count(*) from private.push_due((:'t0'::timestamptz + interval '0 minutes')) d where d.kind = 'reminder' and d.title = 'راجع الفصل الثالث 11E') = 1, '11E: her reminder that came is due');
select tests.ok((select count(*) from private.push_due((:'t0'::timestamptz + interval '0 minutes')) d where d.kind = 'sub_expiring' and d.student_id = tests.id('dana')) = 0, '11E: the subscription is not near its end yet');
select tests.ok((select count(*) from private.push_due((:'t0'::timestamptz + interval '8 days')) d where d.kind = 'sub_expiring' and d.student_id = tests.id('dana') and d.n = 3) = 1, '11E: three days before the end');
select tests.ok((select count(*) from private.push_due((:'t0'::timestamptz + interval '0 minutes')) d where d.student_id = tests.id('eli')) = 0, '11E: nothing for a student without a device');
-- her choices: a category turned off
update public.notification_settings set disabled = '{tasks}' where owner = tests.id('dana');
select tests.ok((select count(*) from private.push_due((:'t0'::timestamptz + interval '0 minutes')) d where d.kind = 'task_due' and d.student_id = tests.id('dana')) = 0, '11E: a category she turned off is not sent');
update public.notification_settings set disabled = '{}' where owner = tests.id('dana');

-- the server takes the list once
set role service_role;
select tests.throws($$select * from public.svc_push_take('wrong-token', '2026-11-20 10:00+00')$$, 'forbidden', '11E: only with the scheduler''s token');
select tests.ok((select count(*) from public.svc_push_take((select s from t11e where k = 'token'), (:'t0'::timestamptz + interval '0 minutes')) x where x.student_id = tests.id('dana') and x.endpoint = (select s from t11e where k = 'ep')) >= 2,
  '11E: the due notifications come with her device');
select tests.ok((select count(*) from public.svc_push_take((select s from t11e where k = 'token'), (:'t0'::timestamptz + interval '5 minutes')) x where x.student_id = tests.id('dana') and x.kind in ('task_due', 'reminder')) = 0,
  '11E: never twice');
reset role;

-- quiet hours (Q-100 a): 23:00–07:00 in her time zone; held back, sent afterwards while still due
update public.notification_settings set quiet_on = true, quiet_from = 1380, quiet_to = 420 where owner = tests.id('dana');
insert into public.reminders (owner, remind_at, note) values (tests.id('dana'), (:'t0'::timestamptz + interval '12 hours'), 'تذكير ليلي 11E'); -- 00:00 in Hebron
set role service_role;
select tests.ok((select count(*) from public.svc_push_take((select s from t11e where k = 'token'), (:'t0'::timestamptz + interval '12 hours 5 minutes')) x where x.title = 'تذكير ليلي 11E') = 0, 'Q-100 a: nothing during quiet hours');
select tests.ok((select count(*) from public.svc_push_take((select s from t11e where k = 'token'), (:'t0'::timestamptz + interval '19 hours 5 minutes')) x where x.title = 'تذكير ليلي 11E') = 1, 'Q-100 a: sent once they end (07:05 in Hebron)');
reset role;
update public.notification_settings set quiet_from = 600, quiet_to = 600 where owner = tests.id('dana');
select tests.ok(private.local_minute('2026-11-20 22:05+00', 'Asia/Hebron') = 5 and private.local_minute('2026-07-01 12:00+00', 'Asia/Hebron') = 15 * 60, '11E: local time in her zone, summer and winter');

-- a support reply (Q-107 a), in every account state
insert into t11e (k, u) values ('ticket', gen_random_uuid());
insert into public.support_tickets (id, student_id, category_id, subject, last_staff_at, student_seen_at)
  values ((select u from t11e where k = 'ticket'), tests.id('dana'), (select id from public.ticket_categories order by position limit 1), 'تذكرة 11E', now(), now() - interval '1 hour');
select tests.ok((select count(*) from private.push_due(now()) d where d.kind = 'ticket_reply' and d.title = 'تذكرة 11E' and d.link = '#support/' || (select u from t11e where k = 'ticket')) = 1, 'Q-107 a: an unread support reply is due');
update public.support_tickets set student_seen_at = now() + interval '1 second' where id = (select u from t11e where k = 'ticket');
select tests.ok((select count(*) from private.push_due(now()) d where d.kind = 'ticket_reply') = 0, 'Q-107 a: not once she opened it');

-- D-04 / 13L: closed content sends nothing about it (a suspended account; an expired one is free and keeps her reminders)
update public.subscriptions set expires_at = (:'t0'::timestamptz + interval '-19 days') where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.ok((select count(*) from private.push_due((:'t0'::timestamptz + interval '0 minutes')) d where d.student_id = tests.id('dana') and d.kind in ('task_due', 'reminder', 'lecture_soon', 'exam_soon')) = 0,
  'D-04: nothing about her content once it is closed');
update public.profiles set status = 'active' where id = tests.id('dana');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';

-- a test she asks for
select tests.login('dana');
set role authenticated;
select public.push_test();
select public.push_test();
select public.push_test();
select tests.throws($$select public.push_test()$$, 'limit:tests', '11E: at most 3 tests an hour');
reset role;
select tests.ok((select count(*) from private.push_due(now()) d where d.kind = 'test' and d.student_id = tests.id('dana')) = 3, '11E: her tests are due');

-- the results of a send
set role service_role;
select public.svc_push_result((select s from t11e where k = 'token'), (select s from t11e where k = 'ep'), true, false);
reset role;
select tests.ok((select last_ok_at is not null and failures = 0 from public.push_subscriptions where endpoint = (select s from t11e where k = 'ep')), '11E: a delivered send is recorded');
set role service_role;
select public.svc_push_result((select s from t11e where k = 'token'), (select s from t11e where k = 'ep'), false, true);
reset role;
select tests.ok((select count(*) from public.push_subscriptions where endpoint = (select s from t11e where k = 'ep')) = 0, '11E: a device the push service says is gone is removed');

-- the signing keys: stored once, public half readable
set role service_role;
select tests.ok(public.svc_push_keys((select s from t11e where k = 'token')) is null, '11E: no keys yet');
select tests.ok((public.svc_push_keys((select s from t11e where k = 'token'), 'BPUBLICKEY11E', '{"kty":"EC","d":"x"}') ->> 'public') = 'BPUBLICKEY11E', '11E: the first run stores the keys');
select tests.ok((public.svc_push_keys((select s from t11e where k = 'token'), 'BOTHER', '{"kty":"EC","d":"y"}') ->> 'public') = 'BPUBLICKEY11E', '11E: they are never replaced');
reset role;
select tests.login('eli');
set role authenticated;
select tests.ok(public.push_public_key() = 'BPUBLICKEY11E', '11E: students read the public half');
select tests.throws($$select * from private.push_keys$$, 'permission denied', '11E: never the private half');
select tests.throws($$select * from private.push_config$$, 'permission denied', '11E: nor the scheduler''s token');
reset role;
select tests.ok(not has_function_privilege('anon', 'public.push_public_key()', 'execute') and not has_function_privilege('authenticated', 'private.push_tick()', 'execute'), '11E: visitors and students cannot call the scheduler');

-- a deleted account keeps no device
select tests.login('dana');
set role authenticated;
select public.push_subscribe((select s from t11e where k = 'ep') || 'b', repeat('A', 87), repeat('B', 22));
reset role;
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'hal11e@test.local', '{"display_name":"Hal"}', '{}');
insert into tests.ids select 'hal11e', id from auth.users where email = 'hal11e@test.local';
select tests.login('hal11e');
set role authenticated;
select public.push_subscribe('https://push.example.test/hal/abcdefghijklmnopqrstuvwxyz', repeat('A', 87), repeat('B', 22));
reset role;
update public.profiles set deleted_at = now() where id = tests.id('hal11e');
select tests.ok((select count(*) from public.push_subscriptions where student_id = tests.id('hal11e')) = 0, '11E: a deleted account''s devices go with it');

-- leave the database as it was
delete from public.push_subscriptions where student_id = tests.id('dana');
delete from public.push_tests where student_id = tests.id('dana');
delete from public.support_tickets where id = (select u from t11e where k = 'ticket');
delete from public.reminders where note like '%11E';
delete from public.tasks where title like '%11E';
delete from private.push_keys;

select format('PASS: %s assertions', count(*)) as result from tests.log;
