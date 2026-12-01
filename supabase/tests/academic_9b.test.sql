-- =============================================================================
-- Phase 9B — the AI foundation: settings, consent, reserve/settle, limits, owner numbers
-- (plan docs/phase9-plan.md §9B; D-07 a, C-7 a, Q-72 a). Runs right after academic_9a.test.sql.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;
create temp table r9b (id bigint) on commit preserve rows;
grant all on r9b to authenticated, service_role;

-- ---------------------------------------------------------------- 1. defaults (D-07 a)
select tests.ok((select not ai_enabled and ai_monthly_cents = 75 and ai_budget_cents = 3000 from public.platform_settings where id = 1),
  'settings 9B: the assistant is off by default; 0.75 $ a month per student; a 30 $ platform budget');

select tests.login('dana');
set role authenticated;
-- 14A-2 (P-9): no per-student dollar limit any more (the caps read 0); the coins and the small-question day limit decide
select tests.ok((select (s->>'enabled')::boolean = false and (s->>'consented')::boolean = false and (s->>'month_cap_micros')::bigint = 0
  and (s->>'day_cap_micros')::bigint = 0 and (s->>'month_used_micros')::bigint = 0 and (s->>'can_use')::boolean from (select public.my_ai_status() s) x),
  'status 9B (14A-2): Dana sees off, no consent, no dollar limit, nothing used');
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'ai:off', 'reserve 9B: refused while the assistant is off');
reset role;

-- ---------------------------------------------------------------- 2. the owner turns it on (AAL2 + settings.manage, audited)
select tests.login('owner');
set role authenticated;
select tests.throws($$select public.admin_ai_settings_set(true, 75, 3000)$$, 'mfa_required', 'owner 9B: settings need two-step verification');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_ai_settings_set(true, 75, 3000)$$, 'forbidden', 'owner 9B: a supervisor without settings.manage cannot change them');
select tests.throws($$select public.admin_ai_settings()$$, 'forbidden', 'owner 9B: nor read the totals');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_ai_settings_set(true, 10001, 3000)$$, 'invalid:aiMonthly', 'owner 9B: the monthly limit is 0 … 100 $');
select tests.throws($$select public.admin_ai_settings_set(true, 75, -1)$$, 'invalid:aiBudget', 'owner 9B: the budget cannot be negative');
select public.admin_ai_settings_set(true, 75, 3000);
select tests.ok((select (public.admin_ai_settings()->>'enabled')::boolean), 'owner 9B: the assistant is on');
reset role;
select tests.ok(exists (select 1 from public.audit_log where action = 'settings.ai' and actor_id = tests.id('owner') and (after->>'enabled')::boolean), 'audit 9B: turning it on is in the audit log');

-- ---------------------------------------------------------------- 3. consent (C-7 a)
select tests.login('dana');
set role authenticated;
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'ai:consent', 'reserve 9B: refused without her consent');
select public.ai_consent_set(true);
select tests.ok((public.my_ai_status()->>'consented')::boolean, 'consent 9B: Dana consents');
select public.ai_consent_set(false);
select tests.ok(not (public.my_ai_status()->>'consented')::boolean, 'consent 9B: and withdraws it');
select public.ai_consent_set(true);
select tests.throws($$select public.ai_consent_set(null)$$, 'invalid:consent', 'consent 9B: yes or no only');
reset role;
select tests.ok((select count(*) from public.ai_consents where user_id = tests.id('dana')) = 1, 'consent 9B: one row');

-- ---------------------------------------------------------------- 4. reserve and settle
select tests.login('dana');
set role authenticated;
select tests.throws($$select public.ai_reserve('poem', 1000, 'claude-haiku-5-5')$$, 'invalid:kind', 'reserve 9B: known kinds only');
select tests.throws($$select public.ai_reserve('chat', -1, 'claude-haiku-5-5')$$, 'invalid:estimate', 'reserve 9B: no negative estimate');
select tests.throws($$select public.ai_reserve('chat', 6000000, 'claude-haiku-5-5')$$, 'invalid:estimate', 'reserve 9B: 5 $ a call at most');
select tests.throws($$select public.ai_reserve('test', 1000, 'claude-haiku-5-5')$$, 'mfa_required', 'reserve 9B: a student cannot run the owner''s connection test');
reset role;
select tests.login('dana');
set role authenticated;
insert into r9b select public.ai_reserve('chat', 100000, 'claude-haiku-5-5');
select tests.ok((public.my_ai_status()->>'month_used_micros')::bigint = 100000, 'reserve 9B: a reserved call counts its estimate at once');
select tests.throws(format('select public.ai_settle(%s, true, 10, 10, 0)', (select id from r9b)), 'permission denied', 'settle 9B: the student cannot settle (she could lower her own use)');
select tests.throws('select id from public.ai_usage', 'permission denied', 'privacy 9B: she reads no usage rows directly');
select tests.throws($$insert into public.ai_usage (user_id, kind, model, reserved_micros) values (auth.uid(), 'chat', 'x', 0)$$, 'permission denied', 'usage 9B: nobody writes usage rows directly');
reset role;
set role service_role;
select public.ai_settle((select id from r9b), true, 2000, 300, 350);
select tests.throws(format('select public.ai_settle(%s, true, 1, 1, 1)', (select id from r9b)), 'not_found', 'settle 9B: a call is settled once');
reset role;
select tests.ok((select status = 'done' and input_tokens = 2000 and output_tokens = 300 and cost_micros = 350 from public.ai_usage where id = (select id from r9b)), 'settle 9B: the real tokens and cost are stored');
select tests.login('dana');
set role authenticated;
select tests.ok((public.my_ai_status()->>'month_used_micros')::bigint = 350, 'settle 9B: her use is now the real cost');
reset role;

-- ---------------------------------------------------------------- 5. the limits: day, month, platform budget
select tests.login('dana');
set role authenticated;
insert into r9b select public.ai_reserve('generate', 149000, 'claude-haiku-5-5');
select tests.ok((select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')) > 0, 'limit 9B (14A-2): no daily dollar limit for a student any more');
reset role;
-- earlier this month (moved to the first minute of the month) still counts for the month
update public.ai_usage set created_at = private.ai_month_start() where user_id = tests.id('dana');
insert into public.ai_usage (user_id, kind, model, status, reserved_micros, cost_micros, created_at)
  values (tests.id('dana'), 'chat', 'claude-haiku-5-5', 'done', 0, 600000, private.ai_month_start());
select tests.login('dana');
set role authenticated;
select tests.ok((select public.ai_reserve('chat', 100000, 'claude-haiku-5-5')) > 0, 'limit 9B (14A-2): no monthly dollar limit for a student any more');
reset role;
-- last month's use does not count
update public.ai_usage set created_at = private.ai_month_start() - interval '1 hour' where user_id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok((public.my_ai_status()->>'month_used_micros')::bigint = 0 and (public.my_ai_status()->>'day_used_micros')::bigint = 0, 'limit 9B: last month''s use is not counted');
reset role;
-- the owner's own limit for her
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_student_ai_cap_set(%L, 20000, '')$q$, tests.id('dana')), 'invalid:aiMonthly', 'override 9B: 100 $ at most');
select tests.throws(format($q$select public.admin_student_ai_cap_set(%L, 10, '')$q$, tests.id('owner')), 'not_found', 'override 9B: not for staff');
select public.admin_student_ai_cap_set(tests.id('dana'), 5, 'trial');
select tests.ok((select (x->>'cap_micros')::bigint = 50000 and (x->>'custom_cents')::int = 5 and x->>'reason' = 'trial' from (select public.admin_student_ai(tests.id('dana')) x) y), 'override 9B: Dana''s own limit 0.05 $');
reset role;
select tests.ok(exists (select 1 from public.audit_log where action = 'student.ai_cap' and target_id = tests.id('dana')::text), 'audit 9B: her own limit is in the audit log');
select tests.login('dana');
set role authenticated;
select tests.ok((public.my_ai_status()->>'month_cap_micros')::bigint = 0, 'override 9B (14A-2): her own dollar limit is kept but no longer shown');
select tests.ok((select public.ai_reserve('chat', 60000, 'claude-haiku-5-5')) > 0, 'override 9B (14A-2): nor applied (the coins decide)');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_student_ai_cap_set(tests.id('dana'), null, null);
select tests.ok((public.admin_student_ai(tests.id('dana'))->>'custom_cents') is null, 'override 9B: back to the general limit');
-- the platform budget stops everyone, the owner's test too
select public.admin_ai_settings_set(true, 75, 0);
reset role;
select tests.login('eli');
set role authenticated;
select public.ai_consent_set(true);
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'ai:budget', 'budget 9B: the platform budget stops every student');
select tests.ok((public.my_ai_status()->>'budget_reached')::boolean, 'budget 9B: the student is told');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.ai_reserve('test', 1000, 'claude-haiku-5-5')$$, 'ai:budget', 'budget 9B: and the owner''s test');
select public.admin_ai_settings_set(true, 75, 3000);
insert into r9b select public.ai_reserve('test', 1000, 'claude-haiku-5-5');
select tests.ok((select (x->>'month_test_micros')::bigint = 1000 from (select public.admin_ai_settings() x) y), 'owner 9B: the connection test counts in the platform total (not a student''s)');
reset role;

-- ---------------------------------------------------------------- 6. who may use it (D-04, staff, pending, anon)
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'forbidden', 'staff 9B: staff do not use the student assistant');
select tests.throws(format($q$select public.admin_student_ai_cap_set(%L, 10, '')$q$, tests.id('dana')), 'forbidden', 'staff 9B: only settings.manage sets a student''s limit');
reset role;
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.throws($$select public.ai_consent_set(true)$$, 'forbidden', 'gate 9B: a suspended student cannot consent');
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'ai:readonly', 'gate 9B: nor use the assistant');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_9b: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok((public.my_ai_status()->>'can_use')::boolean and (public.my_ai_status()->>'free')::boolean, '13L 9B: after expiry she is told the free assistant uses apply');
select public.ai_consent_set(false);
select tests.ok(not (public.my_ai_status()->>'consented')::boolean, 'D-04 9B: she can still withdraw her consent');
reset role;
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
set role anon;
select tests.throws($$select public.my_ai_status()$$, 'permission denied', 'anon 9B: no status');
select tests.throws($$select public.ai_reserve('chat', 1, 'x')$$, 'permission denied', 'anon 9B: no reserve');
reset role;
select tests.login('eli');
set role authenticated;
select tests.throws(format('select public.admin_student_ai(%L)', tests.id('dana')), 'mfa_required', 'isolation 9B: Eli cannot read Dana''s numbers');
reset role;

-- ---------------------------------------------------------------- 7. catalog
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name in ('ai_usage','ai_consents','ai_cap_overrides') and grantee in ('anon','authenticated')),
  'catalog 9B: no direct rights on the AI tables');
select tests.ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.ai_usage'::regclass, 'public.ai_consents'::regclass, 'public.ai_cap_overrides'::regclass)), 'catalog 9B: RLS on (no policy: functions only)');
select tests.ok(not has_function_privilege('authenticated', 'public.ai_settle(bigint, boolean, integer, integer, bigint)', 'execute')
  and has_function_privilege('service_role', 'public.ai_settle(bigint, boolean, integer, integer, bigint)', 'execute'), 'catalog 9B: settle is for the server only');
select tests.ok(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ai_usage' and column_name ~ '(prompt|answer|content|text|body)'), 'catalog 9B: no prompt or answer is kept');

-- clean
delete from public.ai_usage;
delete from public.ai_consents;
update public.platform_settings set ai_enabled = false, ai_monthly_cents = 75, ai_budget_cents = 3000 where id = 1;

select format('PASS: %s assertions', count(*)) as result from tests.log;
