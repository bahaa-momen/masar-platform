-- =============================================================================
-- Phase 14A-2 — the coins fix: coins she has are always usable (no per-student dollar limit; the
-- platform budget stays); small questions a number a day (paid: then 1 coin each; free: stopped);
-- the free plan has no heavy work; the owner sets the two day limits (validated, audited).
-- Runs after mock_exams_14d.test.sql, in the same database (samiCO: paid plan with the assistant).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

update public.platform_settings set ai_enabled = true, ai_monthly_cents = 1, ai_budget_cents = 100000, small_daily_paid = 2, coin_micros = 10000 where id = 1; -- (14A-4: the $0.01 coin these checks were written with)
delete from public.ai_usage where user_id = tests.id('samiCO');
select tests.login('samiCO');
set role authenticated;
select public.ai_consent_set(true);
-- a tiny dollar limit (1 cent) no longer stops her: coins decide
select tests.ok((select public.ai_reserve('generate', 900000, 'claude-sonnet-5-5', 'generate')) > 0, '14A-2: a call far above her old dollar limit goes through (she has coins)');
-- two small questions free, the third costs the "small" price
select public.ai_reserve('chat', 1000, 'claude-haiku-5-5');
select public.ai_reserve('chat', 1000, 'claude-haiku-5-5');
create temp table t14a2 as select (private.coins_state(auth.uid())).* ;
select public.ai_reserve('chat', 1000, 'claude-haiku-5-5');
select tests.ok((select (s.month_left + s.extra) = (t.month_left + t.extra) - 1 from private.coins_state(auth.uid()) s, t14a2 t), '14A-2: past the day''s small questions a paid student pays 1 coin each');
select tests.ok((public.my_ai_status() ->> 'small_used')::int = 3 and (public.my_ai_status() ->> 'small_limit')::int = 2 and (public.my_ai_status() ->> 'heavy')::boolean, '14A-2: her status: small questions used / limit, heavy work allowed');
reset role;
-- the platform budget still stops everyone
update public.platform_settings set ai_budget_cents = 0 where id = 1;
select tests.login('samiCO');
set role authenticated;
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'ai:budget', '14A-2: the platform budget stays the last safety');
reset role;
update public.platform_settings set ai_budget_cents = 100000 where id = 1;

-- the owner sets the day limits (validated, audited); students cannot
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_coins_settings_set('{}'::jsonb, '{}'::jsonb, -1, 30)$$, 'invalid:small', '14A-2: the free limit is 0–200');
select tests.throws($$select public.admin_coins_settings_set('{}'::jsonb, '{}'::jsonb, 5, 5000)$$, 'invalid:small', '14A-2: the paid limit is 0–1000');
select public.admin_coins_settings_set('{"chat": 10, "generate": 10, "photo": 5, "exam": 20, "summary": 30, "small": 1}'::jsonb, '{}'::jsonb, 7, 40);
select tests.ok((select (x ->> 'small_free')::int = 7 and (x ->> 'small_paid')::int = 40 and x -> 'prices' ->> 'exam' = '20' from (select public.admin_coins_settings() x) y), '14A-2: the owner reads and sets the day limits and the new prices');
reset role;
select tests.ok(exists (select 1 from public.audit_log where action = 'settings.coins' and after ->> 'small_free' = '7'), '14A-2: the change is audited');
select tests.login('samiCO', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_coins_settings_set('{}'::jsonb, '{}'::jsonb, 100, 100)$$, 'forbidden', '14A-2: a student cannot change the limits');
select tests.throws($$select public.ai_reserve('generate', 1000, 'claude-sonnet-5-5', 'poem')$$, 'invalid:coins', '14A-2: only known prices');
reset role;
update public.platform_settings set ai_enabled = false, ai_monthly_cents = 100, ai_budget_cents = 3000, small_daily_free = 5, small_daily_paid = 30, coin_micros = 500 where id = 1;
select tests.ok((select 1) = 1, '14A-2: done');
