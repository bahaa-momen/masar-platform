-- =============================================================================
-- Phase 14A — the coins: a plan's monthly allowance, the price of a heavy operation, the extra coins
-- (packs bought with a receipt, the owner's grants), a failed call gives its coins back, the free plan
-- spends no coins, the owner's settings and cost card. Runs after covers_13m.test.sql, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t14a (k text primary key, u uuid, j jsonb);
grant all on t14a to authenticated, service_role;

reset role;
select tests.ok((select coin_prices = '{"chat": 300, "generate": 400, "photo": 400, "exam": 1000, "summary": 1000, "small": 50, "audio": 2500}'::jsonb and coin_micros = 500 from public.platform_settings where id = 1), '14A-4 (P-14): the ceilings per operation and the coin value ($0.0005) are the defaults (14G adds «audio»)');
-- the mechanics below were written with the 14A fixed prices: a coin worth 100 µ$ makes every test call
-- cost its full ceiling, so they hold unchanged (restored at the end; metering itself: metered_14a4.test.sql)
update public.platform_settings set coin_prices = '{"chat": 4, "generate": 6, "summary": 8}'::jsonb, coin_micros = 100 where id = 1;
select tests.ok(not has_table_privilege('authenticated', 'public.coin_ledger', 'select') and not has_table_privilege('authenticated', 'public.coin_ledger', 'insert'), '14A: the ledger is closed to the app');

-- a student on a paid plan with the assistant and 10 coins a month
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'sami.co@test.local', '{"display_name":"Sami"}', '{}');
insert into tests.ids select 'samiCO', id from auth.users where email = 'sami.co@test.local';
update auth.users set email_confirmed_at = now() where id = tests.id('samiCO');
update public.plans set includes_ai = true, ai_coins_month = 10 where id = (select id from public.plans where visible order by price desc limit 1);
insert into t14a (k, u) select 'plan', id from public.plans where visible order by price desc limit 1;
update public.subscriptions set status = 'active', trial = false, expires_at = now() + interval '30 days', plan_id = (select u from t14a where k = 'plan')
 where student_id = tests.id('samiCO');
update public.platform_settings set ai_enabled = true, ai_monthly_cents = 500, ai_budget_cents = 100000 where id = 1;
select tests.ok(private.access_state(tests.id('samiCO')) = 'active' and private.coins_allowance(tests.id('samiCO')) = 10, '14A: a paid plan with the assistant gives its monthly coins');

select tests.login('samiCO');
set role authenticated;
select public.ai_consent_set(true);
insert into t14a (k, j) values ('c0', public.my_coins());
-- a light chat (Haiku) costs no coins
insert into t14a (k, j) values ('r0', to_jsonb(public.ai_reserve('chat', 1000, 'claude-haiku-5-5', null)));
-- a heavy chat: 4 coins from the month
insert into t14a (k, j) values ('r1', to_jsonb(public.ai_reserve('chat', 1000, 'claude-sonnet-5-5', 'chat')));
insert into t14a (k, j) values ('c1', public.my_coins());
-- cards: 6 → the month is empty (10 − 4 − 6 = 0)
insert into t14a (k, j) values ('r2', to_jsonb(public.ai_reserve('generate', 1000, 'claude-sonnet-5-5', 'generate')));
select tests.throws($$select public.ai_reserve('summary', 1000, 'claude-sonnet-5-5', 'summary')$$, 'ai:coins', '14A: not enough coins = refused before any call');
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-sonnet-5-5', 'free-lunch')$$, 'invalid:coins', '14A: only known coin kinds (the price is the database''s, never the caller''s)');
insert into t14a (k, j) values ('c2', public.my_coins());
reset role;
select tests.ok((select (j ->> 'allowance')::int = 10 and (j ->> 'total')::int = 10 and j -> 'prices' ->> 'chat' = '4' and jsonb_typeof(j -> 'packs') = 'array' from t14a where k = 'c0'), '14A: she reads her allowance, prices and packs');
select tests.ok((select (j ->> 'month_left')::int = 6 from t14a where k = 'c1'), '14A: a heavy chat took 4 of the month');
select tests.ok((select (j ->> 'month_left')::int = 0 and (j ->> 'extra')::int = 0 from t14a where k = 'c2'), '14A: the month is spent');
select tests.ok((select count(*) from public.coin_ledger where user_id = tests.id('samiCO')) = 2, '14A: two spends, none for the light chat');

-- the server settles: a failed call gives its 6 coins back
set role service_role;
select public.ai_settle((select (j #>> '{}')::bigint from t14a where k = 'r2'), false, 0, 0, 0);
select public.ai_settle((select (j #>> '{}')::bigint from t14a where k = 'r1'), true, 9000, 2000, 38000);
reset role;
select tests.ok((select month_left from private.coins_state(tests.id('samiCO'))) = 6, '14A: the failed call gave its 6 coins back; the done one kept its 4');

-- the owner grants 20 extra coins (with a reason, audited); then spends go month first, then extra
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format('select public.admin_coins_grant(%L, 20, %L)', tests.id('samiCO'), ''), 'invalid:reason', '14A: a grant needs a reason');
select public.admin_coins_grant(tests.id('samiCO'), 20, 'هدية تجربة');
reset role;
select tests.ok((select (extra, month_left) = (20, 6) from private.coins_state(tests.id('samiCO'))), '14A: 20 extra coins kept apart from the month');
select tests.ok(exists (select 1 from public.audit_log where action = 'student.coins' and target_id = tests.id('samiCO')::text), '14A: the grant is audited');
select tests.login('samiCO');
set role authenticated;
select public.ai_reserve('summary', 1000, 'claude-sonnet-5-5', 'summary');
reset role;
select tests.ok((select (extra, month_left) = (18, 0) from private.coins_state(tests.id('samiCO'))), '14A: 8 = the 6 left of the month + 2 of the extra');

-- a coin pack bought with a receipt (13K flow): approve → extra coins; no subscription change
select tests.login('owner', 'aal2');
set role authenticated;
insert into t14a (k, u) values ('pack', public.admin_coin_pack_save(null, 'حزمة 50', 'Pack 50', 50, 5, true, 1));
select tests.throws(format('select public.admin_coin_pack_save(null, %L, %L, 0, 5, true, 1)', 'x', 'x'), 'invalid:coins', '14A: a pack has at least one coin');
insert into t14a (k, u) values ('method', public.admin_payment_method_save(null, 'محفظة الكوين', '', '0599000000', null, null, null, true, 1));
reset role;
insert into t14a (k, j) select 'subBefore', to_jsonb(s) from public.subscriptions s where student_id = tests.id('samiCO');
select tests.login('samiCO');
set role authenticated;
select tests.throws(format('select public.my_coin_request(%L, %L, null, null, null)', (select u from t14a where k = 'pack'), (select u from t14a where k = 'method')), 'invalid:proof', '14A: a pack needs a receipt or a reference');
insert into t14a (k, u) values ('req', public.my_coin_request((select u from t14a where k = 'pack'), (select u from t14a where k = 'method'), 'TX-77', null, null));
reset role;
select tests.ok((select plan_id is null and coins = 50 and amount = 5 and status = 'pending' from public.payment_requests where id = (select u from t14a where k = 'req')), '14A: the request carries the pack, its coins and price');
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_payment_approve((select u from t14a where k = 'req'), '');
reset role;
select tests.ok((select extra from private.coins_state(tests.id('samiCO'))) = 68, '14A: approved → 50 extra coins');
select tests.ok((select to_jsonb(s) from public.subscriptions s where student_id = tests.id('samiCO')) = (select j from t14a where k = 'subBefore'), '14A: a pack does not touch the subscription');
select tests.ok(exists (select 1 from public.audit_log where action = 'payment.approve' and after ->> 'coins' = '50'), '14A: the approval is audited with its coins');
select tests.throws($$insert into public.payment_requests (student_id, subscription_id, plan_id, pack_id, coins, method_name, amount, reference) values (gen_random_uuid(), gen_random_uuid(), null, null, null, 'x', 1, 'r')$$, 'payment_requests_plan_or_pack', '14A: a request is for a plan or a pack');

-- the free plan spends no coins (its number of uses, 13L)
update public.subscriptions set expires_at = now() - interval '1 minute' where student_id = tests.id('samiCO');
select tests.ok(private.access_state(tests.id('samiCO')) in ('free','read_only') and private.coins_allowance(tests.id('samiCO')) = 0, '14A: no allowance when the plan ended');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('samiCO');

-- the owner's settings: prices and each plan's coins; validation; audited
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_coins_settings_set('{"chat": -1}'::jsonb, '{}'::jsonb)$$, 'invalid:prices', '14A: a price is 0–1000');
select tests.throws($$select public.admin_coins_settings_set('{"poem": 3}'::jsonb, '{}'::jsonb)$$, 'invalid:prices', '14A: only known kinds');
select tests.throws(format('select public.admin_coins_settings_set(%L::jsonb, %L::jsonb)', '{"chat": 5}', json_build_object(gen_random_uuid()::text, 5)), 'invalid:plans', '14A: only existing plans');
select public.admin_coins_settings_set('{"chat": 5, "generate": 7, "summary": 9}'::jsonb, jsonb_build_object((select u from t14a where k = 'plan')::text, 200));
insert into t14a (k, j) values ('costs', public.admin_ai_costs());
insert into t14a (k, j) values ('stu', public.admin_student_coins(tests.id('samiCO')));
reset role;
select tests.ok((select coin_prices = '{"chat": 5, "generate": 7, "summary": 9, "exam": 0, "photo": 0, "small": 0, "audio": 0}'::jsonb from public.platform_settings where id = 1)
  and (select ai_coins_month from public.plans where id = (select u from t14a where k = 'plan')) = 200, '14A: the owner sets prices and a plan''s coins');
select tests.ok(exists (select 1 from public.audit_log where action = 'settings.coins'), '14A: the settings change is audited');
select tests.ok((select jsonb_typeof(j -> 'tiers') = 'array' and jsonb_array_length(j -> 'models') >= 1 and (j -> 'tiers' -> 0 ->> 'micros') is not null from t14a where k = 'costs'), '14A: the cost card: tiers and models, numbers only');
select tests.ok((select (j ->> 'extra')::int = 68 and (j ->> 'granted')::int = 70 from t14a where k = 'stu'), '14A: the owner sees one student''s coins as numbers');

-- a student cannot use the owner's functions (even with a second factor); anon nothing
select tests.login('samiCO', 'aal2');
set role authenticated;
select tests.throws(format('select public.admin_coins_grant(%L, 100, %L)', tests.id('samiCO'), 'me'), 'forbidden', '14A: a student cannot grant herself coins');
select tests.throws($$select public.admin_ai_costs()$$, 'forbidden', '14A: nor read the cost card');
reset role;
select tests.ok(not has_function_privilege('anon', 'public.my_coins()', 'execute') and not has_function_privilege('anon', 'public.ai_reserve(text, bigint, text, text)', 'execute'), '14A: anon runs nothing');

-- the old 3-argument reserve (the deployed function) still works, without coins
select tests.login('samiCO');
set role authenticated;
select tests.ok(public.ai_reserve('chat', 1000, 'claude-haiku-5-5') > 0, '14A: the 3-argument reserve still works');
reset role;
update public.platform_settings set ai_enabled = false, ai_monthly_cents = 100, ai_budget_cents = 3000, coin_prices = '{"chat": 300, "generate": 400, "photo": 400, "exam": 1000, "summary": 1000, "small": 50, "audio": 2500}'::jsonb, coin_micros = 500 where id = 1;
select tests.ok((select 1) = 1, '14A: done');
