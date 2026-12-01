-- =============================================================================
-- Phase 14A-3 — the student fixes: how the assistant addresses her/him (P-12), the priced operation
-- recorded with every reservation, and her own coin history (amounts and names only, nobody else's).
-- Runs after coins_fix_14a2.test.sql (samiCO: paid plan with the assistant; lina: another student).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

update public.platform_settings set ai_enabled = true, ai_budget_cents = 100000, small_daily_paid = 30 where id = 1;
select tests.login('samiCO');
set role authenticated;
select tests.ok(public.my_address_as() is null, '14A-3: nobody chose yet (null = masculine)');
select public.set_my_address_as('f');
select tests.ok(public.my_address_as() = 'f', '14A-3: a student sets how the assistant addresses her');
select public.set_my_address_as('m');
select tests.ok(public.my_address_as() = 'm', '14A-3: and changes it');
select tests.throws($$select public.set_my_address_as('x')$$, 'invalid:addressAs', '14A-3: only m / f / null');
select public.ai_consent_set(true);
select public.ai_reserve('generate', 1000, 'claude-sonnet-5-5', 'exam');
select tests.ok((select kind = 'exam' and delta < 0 and reason = 'spend' from public.my_coin_history(5) limit 1), '14A-3: her coin history names the spend');
reset role;
select tests.ok((select coin_kind = 'exam' from public.ai_usage where user_id = tests.id('samiCO') order by id desc limit 1), '14A-3: the reservation records the priced operation');
select tests.login('samiCO');
set role authenticated;
select tests.ok((select count(*) from public.my_coin_history(500)) <= 200, '14A-3: the history is capped');
reset role;
select tests.login('nourFL');
set role authenticated;
select tests.ok(public.my_address_as() is distinct from 'm' and not exists (select 1 from public.my_coin_history(200) h where h.kind = 'exam' and h.at > now() - interval '1 minute'), '14A-3: another student sees only her own (not samiCO''s)');
reset role;
set role anon;
select tests.throws($$select public.my_coin_history(5)$$, 'permission denied', '14A-3: a visitor cannot read any history');
reset role;
update public.platform_settings set ai_enabled = false, ai_budget_cents = 3000 where id = 1;
select tests.ok((select 1) = 1, '14A-3: done');
