-- =============================================================================
-- Phase 12B — edge cases of the 2026-11-17 work (pricing, launch price, coupons, group, invite).
-- Runs after public_pricing, before security_12a.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t12b (k text primary key, j jsonb);
grant all on t12b to authenticated, anon, service_role;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
select gen_random_uuid(), x || '.rb@test.local', jsonb_build_object('display_name', x), '{}' from unnest(array['rana','sara','tala','wafa']) x;
insert into tests.ids select split_part(email, '.', 1) || 'RB', id from auth.users where email like '%.rb@test.local';
create temp view rb_sub as select p.email, s.id, s.student_id from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email like '%.rb@test.local' and s.status <> 'deactivated';
grant select on rb_sub to authenticated, anon;

insert into public.plans (name_ar, name_en, price, duration_days, sort) values ('سنوي', 'Yearly12B', 150, 365, 9);
create temp view rb_plan as select (select id from public.plans where name_en = 'Basic') basic, (select id from public.plans where name_en = 'Yearly12B') yearly;
grant select on rb_plan to authenticated;

-- ---------------------------------------------------------------- 1. the launch price stays with the holder and her plan
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_launch_save(true, (select basic from rb_plan), 9, (select count(*)::int + 1 from public.launch_holders), true, 7, 'a', 'b', '', '');
insert into t12b values ('rana', public.admin_sub_activate_plan((select id from rb_sub where email = 'rana.rb@test.local'), (select basic from rb_plan), '', ''));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 9 and j ->> 'discount' = 'launch' from t12b where k = 'rana'), '12B launch: Rana takes the last launch seat on Basic (9)');

select tests.login('owner', 'aal2');
set role authenticated;
-- the owner moves the offer to the yearly plan
select public.admin_launch_save(true, (select yearly from rb_plan), 100, (select count(*)::int + 1 from public.launch_holders), true, 7, 'a', 'b', '', '');
insert into t12b values ('rana_yearly', public.admin_price_preview((select id from rb_sub where email = 'rana.rb@test.local'), (select yearly from rb_plan), ''));
insert into t12b values ('rana_basic', public.admin_price_preview((select id from rb_sub where email = 'rana.rb@test.local'), (select basic from rb_plan), ''));
insert into t12b values ('sara_yearly', public.admin_price_preview((select id from rb_sub where email = 'sara.rb@test.local'), (select yearly from rb_plan), ''));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 150 and j ->> 'discount' is null from t12b where k = 'rana_yearly'),
  '12B launch: her monthly launch price does NOT follow her to the yearly plan (was 9 on a 150 plan)');
select tests.ok((select (j ->> 'amount')::numeric = 9 and j ->> 'discount' = 'launch' from t12b where k = 'rana_basic'),
  '12B launch: she keeps 9 on her own plan after the owner moved the offer (was lost silently)');
select tests.ok((select (j ->> 'amount')::numeric = 100 and j ->> 'discount' = 'launch' from t12b where k = 'sara_yearly'),
  '12B launch: a new student gets the new offer on the yearly plan');

select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_launch_save(false, (select yearly from rb_plan), 100, 5, true, 7, 'a', 'b', '', '');
insert into t12b values ('rana_off', public.admin_sub_renew_plan((select id from rb_sub where email = 'rana.rb@test.local'), (select basic from rb_plan), '', ''));
insert into t12b values ('sara_off', public.admin_price_preview((select id from rb_sub where email = 'sara.rb@test.local'), (select yearly from rb_plan), ''));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 9 from t12b where k = 'rana_off'), '12B launch: the offer turned off — a holder renewing in time still pays her launch price');
select tests.ok((select (j ->> 'amount')::numeric = 150 from t12b where k = 'sara_off'), '12B launch: the offer turned off — nobody new gets it');

-- she lets it lapse beyond the grace days: lost for good, even if the offer comes back on her plan
update public.subscriptions set expires_at = now() - interval '10 days' where id = (select id from rb_sub where email = 'rana.rb@test.local');
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_launch_save(true, (select basic from rb_plan), 9, (select count(*)::int + 5 from public.launch_holders), true, 7, 'a', 'b', '', '');
insert into t12b values ('rana_late', public.admin_sub_renew_plan((select id from rb_sub where email = 'rana.rb@test.local'), (select basic from rb_plan), '', ''));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 18 from t12b where k = 'rana_late') and (select lost_at is not null from public.launch_holders where student_id = tests.id('ranaRB')),
  '12B launch: a holder who renews after the grace days loses it for good (she was already counted as a seat)');

-- ---------------------------------------------------------------- 2. one at a time (the last seat, the last coupon use)
select tests.ok((select pg_get_functiondef('private.sub_with_plan2(uuid, text, uuid, uuid, text, text, boolean)'::regprocedure) ilike '%from public.platform_settings where id = 1 for update%'),
  '12B: activations and renewals with a plan are taken one at a time (settings row lock)');

-- ---------------------------------------------------------------- 3. coupons at their limits
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_launch_save(false, null, null, null, true, 7, '', '', '', '');
select public.admin_coupon_save(null, 'RB-ONE', 'percent', 50, null, 1, true, '');
insert into t12b values ('tala_c', public.admin_sub_activate_plan((select id from rb_sub where email = 'tala.rb@test.local'), (select basic from rb_plan), 'rb-one', ''));
select tests.throws($q$select public.admin_sub_activate_plan((select id from rb_sub where email = 'wafa.rb@test.local'), (select basic from rb_plan), 'RB-ONE', '')$q$, 'coupon:used_up', '12B coupon: a coupon with one use cannot be used a second time');
select public.admin_coupon_save(null, 'RB-FULL', 'percent', 100, null, null, true, '');
select public.admin_coupon_save(null, 'RB-BIG', 'amount', 500, null, null, true, '');
insert into t12b values ('wafa_full', public.admin_price_preview((select id from rb_sub where email = 'wafa.rb@test.local'), (select basic from rb_plan), 'RB-FULL'));
insert into t12b values ('wafa_big', public.admin_price_preview((select id from rb_sub where email = 'wafa.rb@test.local'), (select basic from rb_plan), 'RB-BIG'));
select tests.throws($q$select public.admin_price_preview((select id from rb_sub where email = 'wafa.rb@test.local'), (select basic from rb_plan), 'NOPE-12B')$q$, 'coupon:unknown', '12B coupon: an unknown code stops the activation (staff see why)');
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 9 and j ->> 'discount' = 'coupon' from t12b where k = 'tala_c'), '12B coupon: lower-case code accepted, 50 % of 18 = 9');
select tests.ok((select (j ->> 'amount')::numeric = 0 from t12b where k = 'wafa_full'), '12B coupon: 100 % gives 0, never below');
select tests.ok((select (j ->> 'amount')::numeric = 0 from t12b where k = 'wafa_big'), '12B coupon: an amount larger than the price gives 0, never negative');

-- a student cannot use the coupon tools of staff, nor read coupons
select tests.login('wafaRB');
set role authenticated;
select tests.throws($q$select public.admin_coupon_save(null, 'HACK1', 'percent', 100, null, null, true, '')$q$, 'mfa_required', '12B coupon: a student cannot create a coupon (refused before anything else)');
select tests.throws($q$select public.admin_price_preview((select id from rb_sub where email = 'wafa.rb@test.local'), (select basic from rb_plan), '')$q$, 'mfa_required', '12B coupon: a student cannot ask staff prices');
select tests.ok(tests.count('select 1 from public.coupons') = 0, '12B coupon: a student cannot list the coupons');
reset role;

-- ---------------------------------------------------------------- 4. group activation at its limits
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_group_save(true, 3, 20);
select tests.throws($q$select public.admin_group_activate(array[(select id from rb_sub where email = 'wafa.rb@test.local'), (select id from rb_sub where email = 'wafa.rb@test.local'), (select id from rb_sub where email = 'sara.rb@test.local')], (select basic from rb_plan), '')$q$,
  'group:min', '12B group: the same student twice does not count twice toward the minimum');
select public.admin_group_save(false, 3, 20);
reset role;

select format('PASS: %s assertions', count(*)) as result from tests.log;
