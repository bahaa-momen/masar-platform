-- =============================================================================
-- Phase 14A-4 — P-13: an operation costs its real cost in coins (coin value set by the owner), held up
-- to a ceiling and settled to the real cost (≥ 1); a failed call is free; the owner's coin value and the
-- per-student spend table (item 11). Runs after student_fix_14a3.test.sql (samiCO: paid plan with the
-- assistant; nourFL: another student; owner).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t14a4 (k text primary key, n bigint);
grant all on t14a4 to authenticated, service_role;

update public.platform_settings set ai_enabled = true, ai_budget_cents = 100000, coin_micros = 10000,
  coin_prices = '{"chat": 30, "generate": 40, "photo": 40, "exam": 100, "summary": 100, "small": 5}'::jsonb where id = 1;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_coins_grant(tests.id('samiCO'), 500, 'تجربة 14A-4');
reset role;
insert into t14a4 values ('before', (select month_left + extra from private.coins_state(tests.id('samiCO'))));

select tests.login('samiCO');
set role authenticated;
-- an exam estimated at 15¢ holds 15 coins
insert into t14a4 values ('r1', public.ai_reserve('generate', 150000, 'claude-sonnet-5-5', 'exam'));
reset role;
insert into t14a4 values ('held', (select month_left + extra from private.coins_state(tests.id('samiCO'))));
select tests.ok((select (select n from t14a4 where k = 'before') - n = 15 from t14a4 where k = 'held'), '14A-4: a call holds its estimate in coins (15¢ = 15 coins)');
set role service_role;
select public.ai_settle((select n from t14a4 where k = 'r1'), true, 40000, 5000, 61000);
reset role;
select tests.ok((select (select n from t14a4 where k = 'before') - (month_left + extra) = 7 from private.coins_state(tests.id('samiCO'))), '14A-4: it keeps only the real cost (6.1¢ → 7 coins) and gives 8 back');

-- a huge estimate is held at the ceiling; a cost above the hold keeps only the hold
select tests.login('samiCO');
set role authenticated;
insert into t14a4 values ('r2', public.ai_reserve('summary', 4000000, 'claude-sonnet-5-5', 'summary'));
reset role;
select tests.ok((select -sum(delta) = 100 from public.coin_ledger where usage_id = (select n from t14a4 where k = 'r2')), '14A-4: never more than the ceiling is held (guide: 100)');
set role service_role;
select public.ai_settle((select n from t14a4 where k = 'r2'), true, 900000, 9000, 2500000);
reset role;
select tests.ok((select -sum(delta) = 100 from public.coin_ledger where usage_id = (select n from t14a4 where k = 'r2')), '14A-4: a cost above the hold keeps the hold, no more');

-- a nearly free call still costs one coin; a failed one costs nothing
select tests.login('samiCO');
set role authenticated;
insert into t14a4 values ('r3', public.ai_reserve('chat', 30000, 'claude-sonnet-5-5', 'chat'));
insert into t14a4 values ('r4', public.ai_reserve('chat', 30000, 'claude-sonnet-5-5', 'photo'));
reset role;
set role service_role;
select public.ai_settle((select n from t14a4 where k = 'r3'), true, 10, 1, 0);
select public.ai_settle((select n from t14a4 where k = 'r4'), false, 0, 0, 0);
reset role;
select tests.ok((select -sum(delta) = 1 from public.coin_ledger where usage_id = (select n from t14a4 where k = 'r3')), '14A-4: at least one coin');
select tests.ok((select coalesce(sum(delta), 0) = 0 from public.coin_ledger where usage_id = (select n from t14a4 where k = 'r4')), '14A-4: a failed call costs nothing');

-- her history: one line per operation with what it really cost
select tests.login('samiCO');
set role authenticated;
select tests.ok(exists (select 1 from public.my_coin_history(50) h where h.kind = 'exam' and h.delta = -7 and h.reason = 'spend'), '14A-4: her history shows the exam at its real cost (−7)');
select tests.ok(exists (select 1 from public.my_coin_history(50) h where h.kind = 'photo' and h.delta = 0 and h.reason = 'refund'), '14A-4: the failed photo shows as given back');
select tests.ok((public.my_ai_status() ->> 'coin_micros')::int = 10000 and (public.my_ai_status() -> 'ceilings' ->> 'exam')::int = 100, '14A-4: she reads the coin value and the ceilings (for the estimate)');
select tests.throws($$select public.admin_coin_value_set(20000)$$, 'mfa_required', '14A-4: a student cannot set the coin value');
select tests.throws($$select * from public.admin_ai_spend(0)$$, 'mfa_required', '14A-4: nor read the spend table');
reset role;

-- the owner: the coin value (audited) and the spend table (numbers only)
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_coin_value_set(5)$$, 'invalid:coinValue', '14A-4: the coin value has bounds');
select public.admin_coin_value_set(20000);
select tests.ok((public.admin_coins_settings() ->> 'coin_micros')::int = 20000, '14A-4: the owner sets the value of a coin');
select tests.ok((select s.coins >= 108 and s.cost_micros >= 2561000 and s.calls >= 4 and s.email is not null from public.admin_ai_spend(0) s where s.student_id = tests.id('samiCO')), '14A-4: the owner sees per student the coins, the real cost and the calls');
select tests.ok(not exists (select 1 from public.admin_ai_spend(0) s where s.student_id = tests.id('nourFL') and s.coins > 0), '14A-4: a student without spends has no coins in the table');
select tests.throws($$select * from public.admin_ai_spend(99)$$, 'invalid:month', '14A-4: months 0–24 only');
reset role;
select tests.ok(exists (select 1 from public.audit_log where action = 'settings.coin_value'), '14A-4: the coin value change is audited');
set role anon;
select tests.throws($$select * from public.admin_ai_spend(0)$$, 'permission denied', '14A-4: a visitor reads nothing');
reset role;
update public.platform_settings set ai_enabled = false, ai_budget_cents = 3000, coin_micros = 500,
  coin_prices = '{"chat": 300, "generate": 400, "photo": 400, "exam": 1000, "summary": 1000, "small": 50, "audio": 2500}'::jsonb where id = 1;

-- P-12 at registration: the choice lands on the profile; anything else is ignored
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'hala.14a4@test.local', '{"display_name":"Hala","address_as":"f"}', '{}');
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'odd.14a4@test.local', '{"display_name":"Odd","address_as":"x"}', '{}');
select tests.ok((select address_as = 'f' from public.profiles where email = 'hala.14a4@test.local'), '14A-4: the choice made at registration is kept');
select tests.ok((select address_as is null from public.profiles where email = 'odd.14a4@test.local'), '14A-4: an unknown value is ignored (masculine by default)');

-- P-14: with the default smaller coin ($0.0005), the same exam cost (6.1¢) is 122 coins; the ceiling may be 10 000
update public.platform_settings set ai_enabled = true, ai_budget_cents = 100000 where id = 1;
select tests.ok(private.coins_for(61000, 1000) = 122 and private.coins_for(900, 50) = 2 and private.coins_for(9000000, 1000) = 1000, '14A-4 (P-14): 2000 coins a dollar, held up to the ceiling');
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_coins_settings_set('{"exam": 10000}'::jsonb, '{}'::jsonb, 5, 30);
select tests.throws($$select public.admin_coins_settings_set('{"exam": 10001}'::jsonb, '{}'::jsonb, 5, 30)$$, 'invalid:prices', '14A-4 (P-14): a ceiling up to 10 000');
reset role;
update public.platform_settings set ai_enabled = false, ai_budget_cents = 3000,
  coin_prices = '{"chat": 300, "generate": 400, "photo": 400, "exam": 1000, "summary": 1000, "small": 50, "audio": 2500}'::jsonb where id = 1;
