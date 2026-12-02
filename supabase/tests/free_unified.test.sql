-- =============================================================================
-- «المجاني الموحّد» + «عرض الإطلاق»: no trial for new sign-ups; the owner's tools for the free plan (for
-- every free student at once); the free plan's AI with coins (welcome once, bought coins always); hiding
-- the free plan from new sign-ups (their accounts read-only until they pay, again after a paid month,
-- free when it opens again); the launch offer (a plan as a gift between two dates, no welcome coins);
-- the warning when the free plan is closed for everyone. Runs after retention_w7.test.sql.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table tfu (k text primary key, j jsonb);
grant all on tfu to authenticated, service_role;

reset role;
update public.platform_settings set free_enabled = true, free_off_at = null, ai_enabled = true, ai_budget_cents = 100000 where id = 1;
-- this migration switched the trial off (pricing tests switch it on for their own checks, then back)
update public.platform_settings set trial_enabled = false where id = 1;
select tests.ok((select not trial_enabled and free_signup_open and welcome_coins = 300 and not offer_on
                   and free_tools = '{"coins": true, "library": false, "notebook": true, "audio": false, "report": true, "review": true, "cover_upload": true}'::jsonb
                 from public.platform_settings where id = 1), 'FU: no trial; free open to new sign-ups; 300 welcome coins; the default tools');

-- ---------------------------------------------------------------- a new sign-up: free at once, no trial
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'nour.fu@test.local', '{"display_name":"Nour"}', '{}');
insert into tests.ids select 'nourFU', id from auth.users where email = 'nour.fu@test.local';
update auth.users set email_confirmed_at = now() where id = tests.id('nourFU');
select tests.ok((select not trial and status = 'pending' from public.subscriptions where student_id = tests.id('nourFU')), 'FU: no trial for a new sign-up');
select tests.ok(private.access_state(tests.id('nourFU')) = 'free', 'FU: she is on the free plan at once');

-- the welcome coins: once in the life of the account
select tests.login('nourFU');
set role authenticated;
select public.touch_seen();
select public.touch_seen();
select public.ai_consent_set(true);
insert into tfu values ('lim', public.my_limits());
reset role;
select tests.ok((select count(*) = 1 and sum(delta) = 300 from public.coin_ledger where user_id = tests.id('nourFU') and reason = 'grant' and note = 'welcome'),
  'FU: 300 welcome coins, once');
select tests.ok((select j -> 'tools' ->> 'coins' = 'true' and j -> 'tools' ->> 'library' = 'false' and j ->> 'tier' = 'free' from tfu where k = 'lim'), 'FU: her page reads the tools');

-- the AI on the free plan: heavy work with her coins (P-10 changed); the recordings are off by default
select tests.login('nourFU');
set role authenticated;
select tests.ok(public.ai_reserve('generate', 20000, 'claude-sonnet-5-5', 'generate') > 0, 'FU: a free student uses a heavy tool with coins');
select tests.throws($$select public.ai_reserve('generate', 20000, 'gpt-4o-transcribe', 'audio')$$, 'ai:free', 'FU: the recordings tool is off for the free plan');
reset role;
select tests.ok((select (private.coins_state(tests.id('nourFU'))).extra < 300), 'FU: …and her coins went down');
-- the owner switches «coins» off: stopped — unless she bought coins (U-4)
update public.platform_settings set free_tools = free_tools || '{"coins": false}' where id = 1;
select tests.login('nourFU');
set role authenticated;
select tests.throws($$select public.ai_reserve('generate', 20000, 'claude-sonnet-5-5', 'generate')$$, 'ai:free', 'FU: «coins» off = no heavy work on the free plan');
select tests.ok(public.ai_reserve('chat', 1000, 'claude-haiku-5-5') > 0, 'FU: the small questions stay');
reset role;
insert into public.coin_ledger (user_id, delta, pool, reason, note) values (tests.id('nourFU'), 500, 'extra', 'pack', 'test pack');
select tests.login('nourFU');
set role authenticated;
select tests.ok(public.ai_reserve('generate', 20000, 'claude-sonnet-5-5', 'generate') > 0, 'FU: coins she bought always work (U-4)');
reset role;
update public.platform_settings set free_tools = free_tools || '{"coins": true}' where id = 1;

-- ---------------------------------------------------------------- the tools on her own content
select tests.login('nourFU');
set role authenticated;
insert into public.semesters (name, starts_on, ends_on, is_current) values ('فصل', current_date - 30, current_date + 60, true);
insert into public.courses (semester_id, name) select id, 'رياضيات' from public.semesters limit 1;
insert into public.notebook_pages (title, body) values ('صفحة', 'نص');
reset role;
update public.platform_settings set free_tools = free_tools || '{"notebook": false, "review": false, "library": true}' where id = 1;
select tests.login('nourFU');
set role authenticated;
select tests.throws($$insert into public.notebook_pages (title, body) values ('ثانية', 'نص')$$, 'limit:feature', 'FU: notebook off = no new page');
select tests.throws($$update public.notebook_pages set body = 'تعديل'$$, 'limit:feature', 'FU: …nor an edit');
select tests.ok(tests.count('select * from public.notebook_pages') = 1, 'FU: …but her page stays and she reads it');
select tests.throws($$insert into public.flashcard_decks (name) values ('بطاقات')$$, 'limit:feature', 'FU: review off = no new deck');
select tests.ok(private.can_read_public_library(), 'FU: the public library when the owner opens it to the free plan');
reset role;
update public.platform_settings set free_tools = free_tools || '{"notebook": true, "review": true, "library": false}' where id = 1;
select tests.login('nourFU');
set role authenticated;
select tests.ok(not private.can_read_public_library(), 'FU: …and not when he closes it');
select tests.ok(tests.affected($$update public.notebook_pages set body = 'تعديل'$$) = 1, 'FU: tool on again = she writes again');
reset role;

-- ---------------------------------------------------------------- hiding the free plan from new sign-ups
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_free_plan_set(true, '{"poem": true}'::jsonb, 300)$$, 'invalid:tools', 'FU: only known tools');
select tests.throws($$select public.admin_free_plan_set(true, '{}'::jsonb, 9000)$$, 'invalid:welcome', 'FU: welcome coins 0–5000');
select public.admin_free_plan_set(false, '{}'::jsonb, 300);
reset role;
select tests.ok(exists (select 1 from public.audit_log where action = 'settings.free_plan' and after ->> 'signup_open' = 'false'), 'FU: the change is audited');
select tests.ok((public.public_pricing() -> 'free' ->> 'on')::boolean = false, 'FU: the public site hides the free plan');
select tests.ok(private.access_state(tests.id('nourFU')) = 'free', 'FU: the free students she already is stays free (decision «أ»)');
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'late.fu@test.local', '{"display_name":"Late"}', '{}');
insert into tests.ids select 'lateFU', id from auth.users where email = 'late.fu@test.local';
update auth.users set email_confirmed_at = now() where id = tests.id('lateFU');
select tests.ok((select free_blocked from public.profiles where id = tests.id('lateFU')), 'FU: an account made while it is hidden is marked');
select tests.ok(private.access_state(tests.id('lateFU')) = 'read_only', 'FU: …and is read-only until it pays');
-- she pays a month, it ends: read-only again (decision 1 «ب»)
update public.subscriptions set status = 'active', starts_at = now() - interval '31 days', expires_at = now() - interval '1 day', plan_id = (select id from public.plans order by price limit 1)
 where student_id = tests.id('lateFU');
select tests.ok(private.access_state(tests.id('lateFU')) = 'read_only', 'FU: after her paid month she is read-only again');
-- the owner opens it again: she is free like everyone (and gets her welcome coins once)
update public.platform_settings set free_signup_open = true where id = 1;
select tests.ok(private.access_state(tests.id('lateFU')) = 'free', 'FU: open again = free');
select tests.login('lateFU');
set role authenticated;
select public.touch_seen();
reset role;
select tests.ok((select count(*) = 1 from public.coin_ledger where user_id = tests.id('lateFU') and note = 'welcome'), 'FU: …with her welcome coins, once');

-- ---------------------------------------------------------------- the launch offer
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_launch_offer_set(true, now(), now() - interval '1 day', 30, null, 'x', 'x')$$, 'invalid:offer', 'FU: the offer needs dates in order and a plan');
select public.admin_launch_offer_set(true, now() - interval '1 hour', now() + interval '30 days', 30, (select id from public.plans order by price limit 1), 'عرض {days}', 'Offer {days}');
insert into tfu values ('off', public.admin_launch_offer());
reset role;
select tests.ok((select (j ->> 'running')::boolean from tfu where k = 'off'), 'FU: the offer is running');
select tests.ok((public.public_pricing() -> 'offer' ->> 'days')::int = 30, 'FU: the public site shows it');
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'early.fu@test.local', '{"display_name":"Early"}', '{}');
insert into tests.ids select 'earlyFU', id from auth.users where email = 'early.fu@test.local';
update auth.users set email_confirmed_at = now() where id = tests.id('earlyFU');
select tests.ok((select status = 'active' and plan_id = (select id from public.plans order by price limit 1)
                   and expires_at between now() + interval '29 days 23 hours' and now() + interval '30 days 1 hour'
                 from public.subscriptions where student_id = tests.id('earlyFU')), 'FU: a sign-up during the offer gets 30 days of the plan');
select tests.ok(exists (select 1 from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                         where s.student_id = tests.id('earlyFU') and e.note = 'launch_offer'), 'FU: recorded as the launch offer');
select tests.ok(private.coins_allowance(tests.id('earlyFU')) = (select case when includes_ai then ai_coins_month else 0 end from public.plans order by price limit 1), 'FU: with the plan''s monthly coins');
select tests.login('earlyFU');
set role authenticated;
select public.touch_seen();
reset role;
select tests.ok(not exists (select 1 from public.coin_ledger where user_id = tests.id('earlyFU') and note = 'welcome'), 'FU: no welcome coins on top (U-3)');
update public.platform_settings set offer_from = now() - interval '40 days', offer_to = now() - interval '1 day' where id = 1;
select tests.ok(public.public_pricing() -> 'offer' = 'null'::jsonb, 'FU: after its end date the offer disappears');
update public.platform_settings set offer_on = false where id = 1;

-- ---------------------------------------------------------------- closing the free plan for everyone: the warning
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_free_switch(false);
reset role;
select tests.ok(exists (select 1 from public.free_close_notices where student_id = tests.id('nourFU')), 'FU: closing the free plan warns every free student');
insert into tfu values ('take', public.svc_retention_take((select token from private.push_config where id)));
select tests.ok((select exists (select 1 from jsonb_array_elements(j) x where (x ->> 'stage')::int = 3) from tfu where k = 'take'), 'FU: the push function gets it (stage 3)');
select public.svc_retention_result((select token from private.push_config where id), (select id from public.free_close_notices where student_id = tests.id('nourFU')), true, null);
select tests.ok((select push_at is not null from public.free_close_notices where student_id = tests.id('nourFU')), 'FU: …and reports it sent');
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_free_switch(true);
reset role;
select tests.ok(not exists (select 1 from public.free_close_notices), 'FU: opening it again withdraws the warnings');

-- ---------------------------------------------------------------- doors
select tests.login('nourFU', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_free_plan()$$, 'forbidden', 'FU: a student cannot read the free-plan settings');
select tests.throws($$select public.admin_launch_offer_set(false, null, null, 30, null, 'x', 'x')$$, 'forbidden', 'FU: …nor set the offer');
select tests.throws($$select * from public.free_close_notices$$, 'permission denied', 'FU: the warnings table is closed');
reset role;
update public.platform_settings set ai_enabled = false, ai_budget_cents = 3000 where id = 1;
