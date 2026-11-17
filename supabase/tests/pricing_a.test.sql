-- =============================================================================
-- Pricing and plans, part A: the owner's plans (pricing.manage), activation and renewal with a plan
-- (the price at that moment is kept as a snapshot), what a student may read (my_plans), and the
-- assistant only for the plan that includes it (Q-111 a, Q-118 a). Runs last, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table tpa (k text primary key, u uuid, j jsonb);
grant all on tpa to authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'rana.pa@test.local', '{"display_name":"Rana"}', '{}');
insert into tests.ids select 'ranaPA', id from auth.users where email = 'rana.pa@test.local';

-- ---------------------------------------------------------------- the permission
select tests.ok('pricing.manage' = any(private.perm_catalog()), 'pricing A: pricing.manage is a permission');
select tests.ok('pricing.manage' = any(private.role_defaults('owner')), 'pricing A: the owner holds it');
select tests.ok(not ('pricing.manage' = any(private.role_defaults('admin'))) and not ('pricing.manage' = any(private.role_defaults('supervisor'))),
  'pricing A: nobody else holds it by default (Q-116 b)');
select tests.ok('pricing.manage' = any(private.role_grantable('admin')) and 'pricing.manage' = any(private.role_grantable('supervisor')),
  'pricing A: the owner may grant it');

-- ---------------------------------------------------------------- who may change plans
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_plan_save(null, 'أساسي', 'Basic', 15, false, true, 1)$$, 'forbidden', 'pricing A: an admin without pricing.manage cannot add a plan');
select tests.throws($$insert into public.plans (name_ar, name_en, price) values ('خطة', 'Plan', 1)$$, 'permission denied', 'pricing A: nobody writes the table directly');
reset role;
select tests.login('owner');
set role authenticated;
select tests.throws($$select public.admin_plan_save(null, 'أساسي', 'Basic', 15, false, true, 1)$$, 'mfa_required', 'pricing A: two-step is required');
reset role;
select tests.login('ranaPA', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_plan_save(null, 'أساسي', 'Basic', 15, false, true, 1)$$, 'forbidden', 'pricing A: a student cannot add a plan');
reset role;

select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_plan_save(null, '  ', 'Basic', 15, false, true, 1)$$, 'invalid:nameAr', 'pricing A: an Arabic name is required');
select tests.throws($$select public.admin_plan_save(null, 'أساسي', '', 15, false, true, 1)$$, 'invalid:nameEn', 'pricing A: an English name is required');
select tests.throws($$select public.admin_plan_save(null, 'أساسي', 'Basic', -1, false, true, 1)$$, 'invalid:price', 'pricing A: no negative price');
select tests.throws($$select public.admin_plan_save(null, 'أساسي', 'Basic', 15.555, false, true, 1)$$, 'invalid:price', 'pricing A: at most two decimals');
select tests.throws($$select public.admin_plan_save(null, 'أساسي', 'Basic', 15, false, true, 5000)$$, 'invalid:sort', 'pricing A: order between 0 and 999');
select tests.throws(format($q$select public.admin_plan_save(%L, 'أساسي', 'Basic', 15, false, true, 1)$q$, gen_random_uuid()), 'not_found', 'pricing A: editing an unknown plan');
insert into tpa (k, u) values ('basic', public.admin_plan_save(null, ' أساسي ', 'Basic', 15, false, true, 1));
insert into tpa (k, u) values ('ai', public.admin_plan_save(null, 'مع المساعد', 'With the assistant', 20, true, true, 2));
insert into tpa (k, u) values ('hidden', public.admin_plan_save(null, 'مخفية', 'Hidden', 5, false, false, 3));
select tests.ok((select count(*) from public.plans where id in (select u from tpa)) = 3, 'pricing A: the owner reads every plan');
reset role;
select tests.ok((select name_ar = 'أساسي' and price = 15 and duration_days = 30 and currency = 'ILS' from public.plans where id = (select u from tpa where k = 'basic')),
  'pricing A: names trimmed, monthly (30 days), in shekels');
select tests.ok((select count(*) from public.audit_log where action = 'plan.create' and target_kind = 'plan') = 3, 'pricing A: every new plan is in the audit log');

-- ---------------------------------------------------------------- what a student reads
select tests.login('ranaPA');
set role authenticated;
select tests.ok((select count(*) from public.plans) = 0, 'pricing A: a student does not read the table');
insert into tpa (k, j) values ('mine1', public.my_plans());
reset role;
select tests.ok((select jsonb_array_length(j -> 'plans') = 1 and j -> 'plans' -> 0 ->> 'name_ar' = 'أساسي' and (j -> 'current') = 'null'::jsonb from tpa where k = 'mine1'),
  'pricing A: shown plans only; the assistant plan is hidden while the assistant is off (Q-118 a)');
update public.platform_settings set ai_enabled = true where id = 1;
select tests.login('ranaPA');
set role authenticated;
select tests.ok((select jsonb_array_length(public.my_plans() -> 'plans')) = 2, 'pricing A: with the assistant on, its plan shows too');
reset role;
select tests.logout();
set role anon;
select tests.throws($$select public.my_plans()$$, 'permission denied', 'pricing A: not before signing in');
reset role;

-- ---------------------------------------------------------------- activation with a plan: the price is a snapshot
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_sub_activate_plan(%L, %L, '')$q$, (select id from public.subscriptions where student_id = tests.id('ranaPA')), (select u from tpa where k = 'basic')),
  'forbidden', 'pricing A: activation still needs subscriptions.manage');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_sub_activate_plan(%L, %L, '')$q$, (select id from public.subscriptions where student_id = tests.id('ranaPA')), gen_random_uuid()),
  'invalid:planId', 'pricing A: an unknown plan');
insert into tpa (k, j) values ('act', public.admin_sub_activate_plan((select id from public.subscriptions where student_id = tests.id('ranaPA')), (select u from tpa where k = 'basic'), 'دفعت عبر واتساب'));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 15 and j ->> 'status' = 'active' from tpa where k = 'act'), 'pricing A: activated with the plan price');
select tests.ok((select s.plan_id = (select u from tpa where k = 'basic') and s.status = 'active' and s.duration_days = 30
                   from public.subscriptions s where s.student_id = tests.id('ranaPA')), 'pricing A: the subscription knows its plan; 30 days');
select tests.ok((select e.amount = 15 and e.currency = 'ILS' and e.plan_id = (select u from tpa where k = 'basic')
                   from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                  where s.student_id = tests.id('ranaPA') and e.action = 'activate'), 'pricing A: the event keeps the plan and the amount');
select tests.ok((select count(*) from public.audit_log where action = 'sub.plan' and after ->> 'via' = 'activate' and (after ->> 'amount')::numeric = 15) = 1,
  'pricing A: the plan and amount are in the audit log');
select tests.ok((select count(*) from public.subscription_events where plan_id is null and amount is not null) = 0
            and (select count(*) from public.subscription_events where action not in ('activate','renew') and plan_id is not null) = 0,
  'pricing A: only activations and renewals carry a plan');

-- the owner raises the price: what Rana agreed to does not change
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_plan_save((select u from tpa where k = 'basic'), 'أساسي', 'Basic', 18, false, true, 1);
reset role;
select tests.ok((select count(*) from public.audit_log where action = 'plan.update' and (before ->> 'price')::numeric = 15 and (after ->> 'price')::numeric = 18) = 1,
  'pricing A: a price change is in the audit log (before and after)');
select tests.ok((select e.amount = 15 from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                  where s.student_id = tests.id('ranaPA') and e.action = 'activate'), 'pricing A: the snapshot does not follow the new price');
select tests.login('ranaPA');
set role authenticated;
insert into tpa (k, j) values ('mine2', public.my_plans());
reset role;
select tests.ok((select j -> 'current' ->> 'name_ar' = 'أساسي' and (j -> 'current' ->> 'amount')::numeric = 15 from tpa where k = 'mine2'),
  'pricing A: she reads her own plan and what she agreed to');

-- ---------------------------------------------------------------- the assistant only with its plan (Q-111 a)
select tests.login('ranaPA');
set role authenticated;
select public.ai_consent_set(true);
select tests.ok((public.my_ai_status() ->> 'plan_allows')::boolean = false, 'pricing A: her status says the plan does not include the assistant');
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'ai:plan', 'pricing A: the assistant is refused on the basic plan');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
insert into tpa (k, j) values ('ren', public.admin_sub_renew_plan((select id from public.subscriptions where student_id = tests.id('ranaPA')), (select u from tpa where k = 'ai'), ''));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 20 from tpa where k = 'ren'), 'pricing A: renewed with the assistant plan');
select tests.ok((select e.amount = 20 from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                  where s.student_id = tests.id('ranaPA') and e.action = 'renew'), 'pricing A: the renewal keeps its own amount');
select tests.login('ranaPA');
set role authenticated;
select tests.ok((public.my_ai_status() ->> 'plan_allows')::boolean, 'pricing A: now her plan includes the assistant');
insert into tpa (k, u) select 'resv', null where public.ai_reserve('chat', 1000, 'claude-haiku-5-5') is not null;
select tests.ok((select count(*) from tpa where k = 'resv') = 1, 'pricing A: and the assistant works');
reset role;
-- a subscription made before plans keeps its old behaviour
select tests.ok(private.plan_allows_ai(tests.id('alice')), 'pricing A: a subscription without a plan is unchanged');

-- ---------------------------------------------------------------- the old functions still work, without a plan
select tests.ok((select count(*) from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                  where s.student_id = tests.id('alice') and e.action = 'activate' and e.plan_id is null and e.amount is null) >= 1,
  'pricing A: activations made without a plan carry no amount');

-- clean up for any later file
delete from public.ai_usage where user_id = tests.id('ranaPA');
update public.platform_settings set ai_enabled = false where id = 1;

select format('PASS: %s assertions', count(*)) as result from tests.log;
