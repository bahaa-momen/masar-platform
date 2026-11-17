-- =============================================================================
-- Pricing and plans, part C: the launch price (Q-115 a) and its public announcement (Q-120), the
-- group price (Q-113 a), one discount only (Q-112 a) and the income report. Runs after pricing_b.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table tpc (k text primary key, u uuid, j jsonb);
grant all on tpc to authenticated, anon, service_role;

-- four new students with pending subscriptions (no trial: e-mails not confirmed)
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
select gen_random_uuid(), x || '.pc@test.local', jsonb_build_object('display_name', x), '{}' from unnest(array['lina','maha','nour','huda']) x;
insert into tests.ids select split_part(email, '.', 1) || 'PC', id from auth.users where email like '%.pc@test.local';
create temp view pc_sub as select p.email, s.id, s.student_id from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email like '%.pc@test.local' and s.status <> 'deactivated';
grant select on pc_sub to authenticated, anon;

-- ---------------------------------------------------------------- the offer is off and silent by default
select tests.ok((select not launch_enabled and not group_enabled from public.platform_settings where id = 1), 'pricing C: launch and group are off by default');
set role anon;
select tests.ok((public.launch_offer() ->> 'active')::boolean = false, 'pricing C: nothing announced while the offer is off');
reset role;

-- ---------------------------------------------------------------- the owner's launch settings
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_launch_save(true, null, 10, 2, true, 7, 'a', 'b', '', '')$$, 'forbidden', 'pricing C: launch settings need pricing.manage');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_launch_save(true, null, 10, 2, true, 7, 'a', 'b', '', '')$$, 'invalid:incomplete', 'pricing C: on needs a plan, a price and seats');
select tests.throws(format($q$select public.admin_launch_save(true, %L, 25, 2, true, 7, 'a', 'b', '', '')$q$, (select id from public.plans where name_en = 'Basic')), 'invalid:notLower', 'pricing C: the launch price is below the plan price');
select tests.throws(format($q$select public.admin_launch_save(true, %L, 10, 0, true, 7, 'a', 'b', '', '')$q$, (select id from public.plans where name_en = 'Basic')), 'invalid:seats', 'pricing C: at least one seat');
select tests.throws(format($q$select public.admin_launch_save(true, %L, 10, 2, true, 7, '', 'b', '', '')$q$, (select id from public.plans where name_en = 'Basic')), 'invalid:text', 'pricing C: the texts are required when on');
select public.admin_launch_save(true, (select id from public.plans where name_en = 'Basic'), 10, 2, true, 7,
  'سعر الانطلاق {launch_price} بدل {normal_price} — بقي {seats_left} من {seats_total}', 'Launch {launch_price} instead of {normal_price} — {seats_left} of {seats_total} left',
  'رأيت سعر الانطلاق', 'I saw the launch price');
insert into tpc (k, j) values ('settings', public.admin_pricing_settings());
reset role;
select tests.ok((select (j -> 'launch' ->> 'enabled')::boolean and (j -> 'launch' ->> 'seats')::int = 2 from tpc where k = 'settings'), 'pricing C: the owner reads the settings back');
select tests.ok((select count(*) from public.audit_log where action = 'settings.launch') = 1, 'pricing C: the change is audited');

-- the public announcement: texts and numbers only
set role anon;
insert into tpc (k, j) values ('offer1', public.launch_offer());
reset role;
select tests.ok((select (j ->> 'active')::boolean and (j ->> 'launch_price')::numeric = 10 and (j ->> 'normal_price')::numeric = 18
                   and (j ->> 'seats_left')::int = 2 and (j ->> 'seats_total')::int = 2 from tpc where k = 'offer1'), 'pricing C: the public offer shows the prices and the real seats');
select tests.ok((select not (j ?| array['email','display_name','student_id','students','holders']) from tpc where k = 'offer1'), 'pricing C: no student data in the public offer');

-- ---------------------------------------------------------------- the launch price is applied, kept, and runs out
select tests.login('linaPC');
set role authenticated;
insert into tpc (k, j) values ('lina_plans', public.my_plans());
reset role;
select tests.ok((select (p ->> 'my_price')::numeric = 10 and p ->> 'my_discount' = 'launch'
                   from tpc, jsonb_array_elements(j -> 'plans') p where k = 'lina_plans' and p ->> 'name_en' = 'Basic'), 'pricing C: she sees her own price — the launch price');
select tests.login('owner', 'aal2');
set role authenticated;
insert into tpc (k, j) values ('lina', public.admin_sub_activate_plan((select id from pc_sub where email = 'lina.pc@test.local'), (select id from public.plans where name_en = 'Basic'), '', ''));
insert into tpc (k, j) values ('maha', public.admin_sub_activate_plan((select id from pc_sub where email = 'maha.pc@test.local'), (select id from public.plans where name_en = 'Basic'), '', ''));
-- a coupon is lower than nothing but higher than the launch price: one discount, the lowest (launch)
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 10 and j ->> 'discount' = 'launch' from tpc where k = 'lina'), 'pricing C: activated at the launch price');
select tests.ok((select count(*) from public.launch_holders where student_id in (tests.id('linaPC'), tests.id('mahaPC'))) = 2, 'pricing C: the first two keep it');
select tests.ok((select e.discount = 'launch' and e.amount = 10 from public.subscription_events e join pc_sub s on s.id = e.subscription_id where s.email = 'lina.pc@test.local' and e.plan_id is not null),
  'pricing C: the event says which discount');
set role anon;
select tests.ok((public.launch_offer() ->> 'active')::boolean = false, 'pricing C: no seats left → the announcement disappears by itself');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
insert into tpc (k, j) values ('nour_prev', public.admin_price_preview((select id from pc_sub where email = 'nour.pc@test.local'), (select id from public.plans where name_en = 'Basic'), ''));
-- the owner lowers the launch price later: holders keep what they got
select public.admin_launch_save(true, (select id from public.plans where name_en = 'Basic'), 8, 2, true, 7, 'a {launch_price}', 'b {launch_price}', '', '');
insert into tpc (k, j) values ('lina_ren', public.admin_sub_renew_plan((select id from pc_sub where email = 'lina.pc@test.local'), (select id from public.plans where name_en = 'Basic'), '', ''));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 18 and j ->> 'discount' is null from tpc where k = 'nour_prev'), 'pricing C: the third student pays the normal price');
select tests.ok((select (j ->> 'amount')::numeric = 10 from tpc where k = 'lina_ren'), 'pricing C: a holder who renews in time keeps her launch price');
-- Q-115 a: more than 7 days after her end → lost for good
update public.subscriptions set expires_at = now() - interval '8 days' where id = (select id from pc_sub where email = 'maha.pc@test.local');
select tests.login('owner', 'aal2');
set role authenticated;
insert into tpc (k, j) values ('maha_ren', public.admin_sub_renew_plan((select id from pc_sub where email = 'maha.pc@test.local'), (select id from public.plans where name_en = 'Basic'), '', ''));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 18 from tpc where k = 'maha_ren'), 'pricing C: renewed after the grace days → the normal price');
select tests.ok((select lost_at is not null from public.launch_holders where student_id = tests.id('mahaPC')), 'pricing C: and the launch price is lost for good');

-- ---------------------------------------------------------------- the group price (Q-113 a)
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_group_activate(array[%L, %L, %L]::uuid[], %L, '')$q$,
  (select id from pc_sub where email = 'nour.pc@test.local'), (select id from pc_sub where email = 'huda.pc@test.local'), (select id from pc_sub where email = 'lina.pc@test.local'),
  (select id from public.plans where name_en = 'Basic')), 'group:off', 'pricing C: the group price is off until the owner turns it on');
select tests.throws($$select public.admin_group_save(true, 1, 10)$$, 'invalid:min', 'pricing C: a group is at least 2');
select public.admin_group_save(true, 3, 15);
select tests.throws(format($q$select public.admin_group_activate(array[%L, %L]::uuid[], %L, '')$q$,
  (select id from pc_sub where email = 'nour.pc@test.local'), (select id from pc_sub where email = 'huda.pc@test.local'), (select id from public.plans where name_en = 'Basic')),
  'group:min', 'pricing C: fewer than the minimum is refused');
insert into tpc (k, j) values ('grp', public.admin_group_activate(array[
  (select id from pc_sub where email = 'nour.pc@test.local'), (select id from pc_sub where email = 'huda.pc@test.local'), (select id from pc_sub where email = 'lina.pc@test.local')],
  (select id from public.plans where name_en = 'Basic'), 'جامعة واحدة'));
reset role;
-- 18 - 15 % = 15.30; Lina keeps 10 (her launch price is lower: one discount, the lowest)
select tests.ok((select (j ->> 'count')::int = 3 from tpc where k = 'grp'), 'pricing C: three activated together');
select tests.ok((select e.amount = 15.30 and e.discount = 'group' and e.action = 'activate' from public.subscription_events e join pc_sub s on s.id = e.subscription_id
                  where s.email = 'nour.pc@test.local' and e.plan_id is not null), 'pricing C: a pending one is activated at the group price');
select tests.ok((select e.amount = 10 and e.discount = 'launch' from public.subscription_events e join pc_sub s on s.id = e.subscription_id
                  where s.email = 'lina.pc@test.local' and e.plan_id is not null order by e.id desc limit 1), 'pricing C: the lowest wins — Lina keeps her launch price');
select tests.ok((select count(*) from public.audit_log where action = 'sub.group' and (after ->> 'count')::int = 3) = 1, 'pricing C: the group is audited');
select tests.ok((select count(*) from public.audit_log where action = 'settings.group') = 1, 'pricing C: the group setting is audited');

-- ---------------------------------------------------------------- the income report
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_income_report(current_date)$$, 'forbidden', 'pricing C: the report needs pricing.manage');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
insert into tpc (k, j) values ('rep', public.admin_income_report((now() at time zone 'Asia/Hebron')::date));
reset role;
select tests.ok((select (j ->> 'total')::numeric = (select sum(amount) from public.subscription_events where amount is not null
                   and at >= date_trunc('month', now() at time zone 'Asia/Hebron') at time zone 'Asia/Hebron') from tpc where k = 'rep'), 'pricing C: the total is the sum of the recorded amounts this month');
select tests.ok((select (j -> 'discounts' ->> 'group')::int = 2 and (j -> 'discounts' ->> 'launch')::int >= 3 from tpc where k = 'rep'), 'pricing C: counted per discount');
select tests.ok((select jsonb_array_length(j -> 'plans') >= 1 and jsonb_array_length(j -> 'coupons') >= 1 from tpc where k = 'rep'), 'pricing C: per plan and per coupon');
select tests.ok((select (j ->> 'students')::int >= 4 from tpc where k = 'rep'), 'pricing C: how many students paid');

-- clean up for any later file
update public.platform_settings set launch_enabled = false, group_enabled = false where id = 1;

select format('PASS: %s assertions', count(*)) as result from tests.log;
