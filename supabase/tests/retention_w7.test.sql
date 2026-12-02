-- =============================================================================
-- W-7 — 12 months without signing in: two notices (60 and 7 days), then a deletion request of kind
-- «inactive» for the OWNER to approve (Q-91: nothing deleted by itself); any use cancels it all; staff and
-- paying students never counted; the owner's switch. Runs after perf_rls.test.sql, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table tw7 (k text primary key, j jsonb);
grant all on tw7 to authenticated, service_role;

reset role;
select tests.ok((select retention_on and retention_months = 12 from public.platform_settings where id = 1), 'W-7: on, 12 months');
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  (gen_random_uuid(), 'old.w7@test.local', '{"display_name":"Old"}', '{}'),
  (gen_random_uuid(), 'paid.w7@test.local', '{"display_name":"Paid"}', '{}');
insert into tests.ids select split_part(email, '.', 1) || 'W7', id from auth.users where email in ('old.w7@test.local', 'paid.w7@test.local');
-- both were last seen 13 months ago; «paid» has paid time running
update public.profiles set created_at = now() - interval '14 months', last_seen_at = now() - interval '13 months' where id in (tests.id('oldW7'), tests.id('paidW7'));
update public.subscriptions set status = 'active', trial = false, starts_at = now() - interval '1 day', expires_at = now() + interval '20 days'
 where student_id = tests.id('paidW7');
select tests.ok(private.last_active(tests.id('oldW7')) between now() - interval '13 months 1 minute' and now() - interval '13 months' + interval '1 minute',
  'W-7: last activity = the last use');

-- day 0: only the 60-day notice, even though the date has passed (the warnings always come first)
insert into tw7 values ('t0', private.retention_tick(now()));
select tests.ok((select (j ->> 'notice60')::int >= 1 and (j ->> 'requests')::int = 0 from tw7 where k = 't0'), 'W-7: a late account gets the 60-day notice first, no request');
select tests.ok(exists (select 1 from public.retention_notices where student_id = tests.id('oldW7') and stage = 60), 'W-7: her 60-day notice is queued');
select tests.ok(not exists (select 1 from public.retention_notices where student_id = tests.id('paidW7')), 'W-7: a student with paid time is never counted');
select tests.ok(not exists (select 1 from public.retention_notices n join public.staff_members s on s.user_id = n.student_id), 'W-7: staff are never counted');
-- day 46: the 7-day notice; day 59: still nothing; day 60: the request
select private.retention_tick(now() + interval '46 days');
select tests.ok(exists (select 1 from public.retention_notices where student_id = tests.id('oldW7') and stage = 7), 'W-7: the 7-day notice');
select private.retention_tick(now() + interval '59 days');
select tests.ok(not exists (select 1 from public.deletion_requests where student_id = tests.id('oldW7')), 'W-7: no request before 60 days after the first notice');
select private.retention_tick(now() + interval '60 days 1 hour');
select tests.ok((select kind = 'inactive' and status = 'pending' and requested_by is null and staff_reason = '' from public.deletion_requests where student_id = tests.id('oldW7')),
  'W-7: then a request of kind «inactive», waiting for the owner (nothing deleted)');
select tests.ok((select deleted_at is null from public.profiles where id = tests.id('oldW7')), 'W-7: the account itself is untouched');
select tests.ok(exists (select 1 from public.audit_log where action = 'student.delete_request_auto' and target_id = tests.id('oldW7')::text), 'W-7: in the audit log');
select private.retention_tick(now() + interval '61 days');
select tests.ok((select count(*) from public.deletion_requests where student_id = tests.id('oldW7')) = 1, 'W-7: one request only');

-- the push function's view (token) and results
select tests.throws($$select public.svc_retention_take('nope')$$, 'forbidden', 'W-7: the notices need the scheduler token');
insert into tw7 values ('take', public.svc_retention_take((select token from private.push_config where id)));
select tests.ok((select jsonb_array_length(j) >= 2 and (j -> 0) ? 'email' and (j -> 0) ? 'devices' from tw7 where k = 'take'), 'W-7: the notices come with her e-mail and devices');

-- she opens the app: notices gone, request cancelled
select tests.login('oldW7');
set role authenticated;
select tests.throws($$select * from public.retention_notices$$, 'permission denied', 'W-7: a student cannot read the notices table');
select public.touch_seen();
reset role;
select tests.ok(not exists (select 1 from public.retention_notices where student_id = tests.id('oldW7')), 'W-7: any use clears her notices');
select tests.ok((select status = 'cancelled' from public.deletion_requests where student_id = tests.id('oldW7') and kind = 'inactive'), 'W-7: …and cancels the request');
select tests.ok(exists (select 1 from public.audit_log where action = 'student.delete_auto_cancel' and target_id = tests.id('oldW7')::text), 'W-7: the cancel is in the audit log');
select tests.ok((select last_seen_at > now() - interval '1 minute' from public.profiles where id = tests.id('oldW7')), 'W-7: the count starts again');
insert into tw7 values ('t1', private.retention_tick(now()));
select tests.ok(not exists (select 1 from public.retention_notices where student_id = tests.id('oldW7')), 'W-7: nothing for her now');

-- the owner's switch (settings.manage, two-step) and the months
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_retention_set(false, 24);
insert into tw7 values ('adm', public.admin_retention());
select tests.throws($$select public.admin_retention_set(true, 6)$$, 'invalid:retention', 'W-7: at least 12 months');
reset role;
select tests.ok((select j ->> 'on' = 'false' and (j ->> 'months')::int = 24 from tw7 where k = 'adm'), 'W-7: the owner switches it and sets the months');
select tests.ok(private.retention_tick(now()) ->> 'on' = 'false', 'W-7: off = the daily run does nothing');
select tests.ok(exists (select 1 from public.audit_log where action = 'settings.retention'), 'W-7: the change is audited');
select tests.login('samiCO');
set role authenticated;
select tests.throws($$select public.admin_retention()$$, 'mfa_required', 'W-7: a student cannot read the settings');
select tests.throws($$select public.admin_retention_set(true, 12)$$, 'mfa_required', 'W-7: …nor change them');
reset role;
update public.platform_settings set retention_on = true, retention_months = 12 where id = 1;
select tests.ok(not has_function_privilege('anon', 'public.touch_seen()', 'execute'), 'W-7: a visitor cannot call touch_seen');
