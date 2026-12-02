-- =============================================================================
-- Pricing and plans, part B: the free trial (Q-109, Q-110 a) and the coupons (Q-112 a).
-- Runs after pricing_a.test.sql, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table tpb (k text primary key, u uuid, j jsonb);
grant all on tpb to authenticated, service_role;

-- ---------------------------------------------------------------- the trial
-- 13M-1 (owner, 2026-11-30): every new sign-up gets 14 full days, then the free plan. The trial's rules below are tested with 7 days.
select tests.ok((select not trial_enabled and trial_days = 14 from public.platform_settings where id = 1), 'FU (2026-12-02): the trial is off for new sign-ups (the launch offer replaces it); its length stays 14');
update public.platform_settings set trial_enabled = true, trial_days = 7 where id = 1;

-- a self-registered student: nothing until her e-mail is confirmed
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'tala.pb@test.local', '{"display_name":"Tala"}', '{}');
insert into tests.ids select 'talaPB', id from auth.users where email = 'tala.pb@test.local';
select tests.ok((select status = 'pending' and not trial from public.subscriptions where student_id = tests.id('talaPB')), 'pricing B: no trial before the e-mail is confirmed');
update auth.users set email_confirmed_at = now() where id = tests.id('talaPB');
select tests.ok((select s.status = 'active' and s.trial and s.duration_days = 7
                   and s.expires_at between now() + interval '6 days 23 hours' and now() + interval '7 days 1 minute'
                   from public.subscriptions s where s.student_id = tests.id('talaPB')), 'pricing B: confirming starts a 7-day trial');
select tests.ok((select status = 'active' and trial_at is not null from public.profiles where id = tests.id('talaPB')), 'pricing B: her account is active, the trial is marked as used');
select tests.ok((select count(*) from public.audit_log where action = 'sub.trial' and actor_id is null
                   and target_id = (select id::text from public.subscriptions where student_id = tests.id('talaPB'))) = 1, 'pricing B: the trial is in the audit log');
select tests.ok((select count(*) from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                   where s.student_id = tests.id('talaPB') and e.action = 'activate' and e.actor_id is null and e.note = 'trial' and e.amount is null) = 1,
  'pricing B: the trial event carries no amount');
-- once only
update auth.users set email_confirmed_at = null where id = tests.id('talaPB');
update auth.users set email_confirmed_at = now() where id = tests.id('talaPB');
select tests.ok((select count(*) from public.audit_log where action = 'sub.trial' and target_id = (select id::text from public.subscriptions where student_id = tests.id('talaPB'))) = 1,
  'pricing B: a second confirmation gives no second trial');
-- Q-110 a: not the assistant
select tests.ok(not private.plan_allows_ai(tests.id('talaPB')), 'pricing B: the trial does not include the assistant (Q-110 a)');
select tests.login('talaPB');
set role authenticated;
select tests.ok((select (j ->> 'trial')::boolean and (j ->> 'trial_ends_at') is not null from (select public.my_plans() j) x), 'pricing B: she reads that she is on a trial and when it ends');
reset role;

-- an invited student (created by staff) gets no trial
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'invited.pb@test.local', '{"display_name":"Inv"}', '{}');
insert into tests.ids select 'invPB', id from auth.users where email = 'invited.pb@test.local';
update public.profiles set created_by = tests.id('owner') where id = tests.id('invPB');
update auth.users set email_confirmed_at = now() where id = tests.id('invPB');
select tests.ok((select status = 'pending' and not trial from public.subscriptions where student_id = tests.id('invPB')), 'pricing B: an invited student gets no automatic trial');
-- turned off: no trial
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_trial_save(true, 31)$$, 'invalid:days', 'pricing B: 1 to 30 days');
select public.admin_trial_save(false, 10);
reset role;
select tests.ok((select not trial_enabled and trial_days = 10 from public.platform_settings where id = 1), 'pricing B: the owner turns it off and sets its length');
select tests.ok((select count(*) from public.audit_log where action = 'settings.trial' and (after ->> 'days')::int = 10) = 1, 'pricing B: the change is audited');
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data, email_confirmed_at) values (gen_random_uuid(), 'off.pb@test.local', '{}', '{}', now());
select tests.ok((select s.status = 'pending' from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email = 'off.pb@test.local'), 'pricing B: with the trial off, sign-up stays pending');
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_trial_save(true, 7)$$, 'forbidden', 'pricing B: only pricing.manage changes the trial');
reset role;
update public.platform_settings set trial_enabled = true, trial_days = 7 where id = 1;
-- an activation by staff ends the trial flag
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_sub_renew((select id from public.subscriptions where student_id = tests.id('talaPB')), 30, 'paid');
reset role;
select tests.ok((select not trial from public.subscriptions where student_id = tests.id('talaPB')), 'pricing B: a renewal by staff ends the trial');

-- ---------------------------------------------------------------- coupons: who and validation
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_coupon_save(null, 'WELCOME10', 'percent', 10, null, null, true, '')$$, 'forbidden', 'pricing B: coupons need pricing.manage');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_coupon_save(null, 'a', 'percent', 10, null, null, true, '')$$, 'invalid:code', 'pricing B: a code of 3 to 30 letters and digits');
select tests.throws($$select public.admin_coupon_save(null, 'WELCOME10', 'percent', 101, null, null, true, '')$$, 'invalid:value', 'pricing B: at most 100 %');
select tests.throws($$select public.admin_coupon_save(null, 'WELCOME10', 'gift', 10, null, null, true, '')$$, 'invalid:kind', 'pricing B: a percentage or an amount');
select tests.throws($$select public.admin_coupon_save(null, 'WELCOME10', 'amount', 5, now() - interval '1 day', null, true, '')$$, 'invalid:expiresAt', 'pricing B: a new coupon cannot already be expired');
insert into tpb (k, u) values ('pct', public.admin_coupon_save(null, ' welcome10 ', 'percent', 10, null, 1, true, 'opening'));
insert into tpb (k, u) values ('amt', public.admin_coupon_save(null, 'MINUS5', 'amount', 5, now() + interval '30 days', null, true, ''));
insert into tpb (k, u) values ('off', public.admin_coupon_save(null, 'STOPPED', 'amount', 5, null, null, false, ''));
select tests.throws($$select public.admin_coupon_save(null, 'WELCOME10', 'amount', 5, null, null, true, '')$$, 'duplicate:code', 'pricing B: one coupon per code');
reset role;
select tests.ok((select code = 'WELCOME10' from public.coupons where id = (select u from tpb where k = 'pct')), 'pricing B: the code is kept in capitals, trimmed');
select tests.ok((select count(*) from public.audit_log where action = 'coupon.create' and target_kind = 'coupon') = 3, 'pricing B: every coupon is audited');

-- ---------------------------------------------------------------- the student checks a code
select tests.login('talaPB');
set role authenticated;
select tests.ok(public.coupon_check('NOPE-NOPE') ->> 'error' = 'coupon:unknown', 'pricing B: an unknown code');
select tests.ok(public.coupon_check('STOPPED') ->> 'error' = 'coupon:inactive', 'pricing B: a stopped code');
insert into tpb (k, j) values ('chk', public.coupon_check('welcome10'));
select tests.ok((select count(*) from public.coupons) = 0, 'pricing B: a student does not read the coupons table');
reset role;
-- basic is 18 after part A's price change: 10 % off = 16.20
select tests.ok((select (j -> 'prices' ->> (select id::text from public.plans where name_en = 'Basic'))::numeric = 16.20 from tpb where k = 'chk'),
  'pricing B: the price after the code is computed by the database');
select tests.ok((select count(*) from public.coupon_redemptions) = 0, 'pricing B: checking uses nothing');
-- 20 checks an hour
select tests.login('talaPB');
set role authenticated;
do $$ begin for i in 1..17 loop perform public.coupon_check('NOPE-' || i); end loop; end $$;
select tests.throws($$select public.coupon_check('MINUS5')$$, 'coupon:too_many', 'pricing B: at most 20 checks an hour');
reset role;
delete from private.coupon_checks;

-- ---------------------------------------------------------------- staff use a code when renewing
select tests.login('owner', 'aal2');
set role authenticated;
insert into tpb (k, j) values ('prev', public.admin_price_preview((select id from public.subscriptions where student_id = tests.id('talaPB')), (select id from public.plans where name_en = 'Basic'), 'welcome10'));
select tests.throws(format($q$select public.admin_sub_renew_plan(%L, %L, 'NOPE-NOPE', '')$q$, (select id from public.subscriptions where student_id = tests.id('talaPB')), (select id from public.plans where name_en = 'Basic')),
  'coupon:unknown', 'pricing B: an unknown code stops the renewal');
insert into tpb (k, j) values ('ren', public.admin_sub_renew_plan((select id from public.subscriptions where student_id = tests.id('talaPB')), (select id from public.plans where name_en = 'Basic'), 'Welcome10', 'paid'));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 16.20 from tpb where k = 'prev'), 'pricing B: the preview shows the price with the code');
select tests.ok((select (j ->> 'amount')::numeric = 16.20 and (j ->> 'coupon_id')::uuid = (select u from tpb where k = 'pct') from tpb where k = 'ren'), 'pricing B: renewed at the coupon price');
select tests.ok((select e.amount = 16.20 and e.coupon_id = (select u from tpb where k = 'pct') from public.subscription_events e
                   join public.subscriptions s on s.id = e.subscription_id where s.student_id = tests.id('talaPB') and e.plan_id is not null), 'pricing B: the event keeps the amount and the coupon');
select tests.ok((select count(*) from public.coupon_redemptions where student_id = tests.id('talaPB') and price = 18 and amount = 16.20) = 1, 'pricing B: the use is recorded');
select tests.ok((select count(*) from public.audit_log where action = 'sub.plan' and after ->> 'coupon' = 'WELCOME10' and (after ->> 'amount')::numeric = 16.20) = 1, 'pricing B: and audited with the code');
-- once per student, and the uses limit (WELCOME10 allows 1)
select tests.login('talaPB');
set role authenticated;
select tests.ok(public.coupon_check('WELCOME10') ->> 'error' = 'coupon:already', 'pricing B: a student uses a coupon once');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_sub_renew_plan(%L, %L, 'WELCOME10', '')$q$, (select id from public.subscriptions where student_id = tests.id('alice')), (select id from public.plans where name_en = 'Basic')),
  'coupon:used_up', 'pricing B: the number of uses is respected');
-- an amount coupon never goes below zero; the lowest price wins (one discount only)
insert into tpb (k, j) values ('big', public.admin_price_preview((select id from public.subscriptions where student_id = tests.id('alice')), (select id from public.plans where name_en = 'Basic'), 'MINUS5'));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 13 from tpb where k = 'big'), 'pricing B: 18 - 5 = 13');
select tests.ok(private.coupon_price(3, (select c from public.coupons c where code = 'MINUS5')) = 0, 'pricing B: an amount coupon never makes a negative price');
-- an expired coupon
update public.coupons set expires_at = now() - interval '1 minute' where code = 'MINUS5';
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_price_preview(%L, %L, 'MINUS5')$q$, (select id from public.subscriptions where student_id = tests.id('alice')), (select id from public.plans where name_en = 'Basic')),
  'coupon:expired', 'pricing B: an expired coupon');
reset role;
-- nobody writes the tables directly
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$insert into public.coupon_redemptions (coupon_id, student_id, subscription_id, plan_id, price, amount, actor_id) select id, id, id, id, 1, 1, id from public.coupons limit 1$$,
  'permission denied', 'pricing B: no direct writes');
reset role;

-- 13L: back to the owner's setting
update public.platform_settings set trial_enabled = false where id = 1;

select format('PASS: %s assertions', count(*)) as result from tests.log;
