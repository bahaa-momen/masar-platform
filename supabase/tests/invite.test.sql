-- =============================================================================
-- Invite codes (decisions Q-121…Q-125, 2026-11-17 16:53). Runs after pricing_c.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table tiv (k text primary key, u uuid, j jsonb);
grant all on tiv to authenticated, service_role;

select tests.ok((select invite_enabled and invite_reward_days = 7 and invite_discount = 10 and invite_monthly_cap = 2 and invite_paid_needed = 2 from public.platform_settings where id = 1),
  'invite: on; 7 days, 10 %, 2 a month, after 2 paid subscriptions (the owner''s decisions)');

-- the inviter gets her code
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'sama.iv@test.local', '{"display_name":"Sama"}', '{}');
insert into tests.ids select 'samaIV', id from auth.users where email = 'sama.iv@test.local';
select tests.login('samaIV');
set role authenticated;
insert into tiv (k, j) values ('mine', public.my_invite());
select tests.ok((select j ->> 'code' ~ '^[A-Z0-9]{6}$' from tiv where k = 'mine'), 'invite: a 6-character code');
select tests.ok(public.my_invite() ->> 'code' = (select j ->> 'code' from tiv where k = 'mine'), 'invite: the same code every time');
select tests.ok((select count(*) from public.referrals) = 0, 'invite: a student does not read the referrals');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.my_invite()$$, 'forbidden', 'invite: staff have no invite code');
reset role;

-- a friend signs up with the code (lower case, spaces); an unknown code is ignored
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
values (gen_random_uuid(), 'rula.iv@test.local', jsonb_build_object('display_name', 'Rula', 'invite_code', ' ' || lower((select j ->> 'code' from tiv where k = 'mine')) || ' '), '{}');
insert into tests.ids select 'rulaIV', id from auth.users where email = 'rula.iv@test.local';
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'nobody.iv@test.local', '{"display_name":"Nob","invite_code":"ZZZZZZ"}', '{}');
select tests.ok((select inviter_id = tests.id('samaIV') and reward_status = 'pending' from public.referrals where invitee_id = tests.id('rulaIV')), 'invite: the friend is linked to the inviter');
select tests.ok((select count(*) from public.referrals r join public.profiles p on p.id = r.invitee_id where p.email = 'nobody.iv@test.local') = 0
            and (select count(*) from public.profiles where email = 'nobody.iv@test.local') = 1, 'invite: an unknown code is ignored, the sign-up still works');
select tests.ok((select count(*) from public.audit_log where action = 'student.invite_join' and target_id = tests.id('rulaIV')::text) = 1, 'invite: the link is audited');
select tests.login('rulaIV');
set role authenticated;
select tests.ok((public.my_invite() ->> 'invited')::boolean, 'invite: the friend knows she was invited');
reset role;

-- Q-121 a: 10 % off her first paid subscription (Basic is 18 → 16.20)
select tests.login('owner', 'aal2');
set role authenticated;
insert into tiv (k, j) values ('prev', public.admin_price_preview((select id from public.subscriptions where student_id = tests.id('rulaIV')), (select id from public.plans where name_en = 'Basic'), ''));
insert into tiv (k, j) values ('act', public.admin_sub_activate_plan((select id from public.subscriptions where student_id = tests.id('rulaIV')), (select id from public.plans where name_en = 'Basic'), '', ''));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 16.20 and j ->> 'discount' = 'invite' from tiv where k = 'prev'), 'invite: the preview shows the invite discount');
select tests.ok((select (j ->> 'amount')::numeric = 16.20 and j ->> 'discount' = 'invite' from tiv where k = 'act'), 'invite: her first subscription at 10 % off');
select tests.ok((select reward_status = 'pending' from public.referrals where invitee_id = tests.id('rulaIV')), 'invite: one paid subscription is not enough (Q-122)');
-- second paid subscription: full price, and the inviter earns 7 days
select tests.login('owner', 'aal2');
set role authenticated;
insert into tiv (k, j) values ('ren', public.admin_sub_renew_plan((select id from public.subscriptions where student_id = tests.id('rulaIV')), (select id from public.plans where name_en = 'Basic'), '', ''));
reset role;
select tests.ok((select (j ->> 'amount')::numeric = 18 and j ->> 'discount' is null from tiv where k = 'ren'), 'invite: the discount is for the first subscription only');
select tests.ok((select reward_status = 'rewarded' from public.referrals where invitee_id = tests.id('rulaIV')), 'invite: after two paid subscriptions the inviter is rewarded');
select tests.ok((select days = 7 and applied_at is null from public.invite_rewards where invitee_id = tests.id('rulaIV')), 'invite: 7 days kept as a balance (Q-124 b)');
select tests.ok((select count(*) from public.audit_log where action = 'student.invite_reward' and target_id = tests.id('samaIV')::text) = 1, 'invite: the reward is audited');
select tests.login('samaIV');
set role authenticated;
select tests.ok((select (j ->> 'joined')::int = 1 and (j ->> 'rewarded')::int = 1 and (j ->> 'balance_days')::int = 7 from (select public.my_invite() j) x), 'invite: she sees her friend and her balance');
reset role;

-- Q-124 b: the balance is added at her next activation
select tests.login('owner', 'aal2');
set role authenticated;
insert into tiv (k, j) values ('sama', public.admin_sub_activate_plan((select id from public.subscriptions where student_id = tests.id('samaIV')), (select id from public.plans where name_en = 'Basic'), '', ''));
reset role;
select tests.ok((select expires_at between now() + interval '36 days 23 hours' and now() + interval '37 days 1 minute' from public.subscriptions where student_id = tests.id('samaIV')),
  'invite: activated for 30 days + her 7 reward days');
select tests.ok((select applied_at is not null from public.invite_rewards where invitee_id = tests.id('rulaIV')), 'invite: the balance is used');
select tests.ok((select count(*) from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                  where s.student_id = tests.id('samaIV') and e.action = 'extend' and e.note = 'invite reward' and e.new_expires_at - e.old_expires_at = interval '7 days') = 1, 'invite: the reward is in her history');

-- Q-123: at most 2 a month — a third friend this month is recorded as "capped"
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
select gen_random_uuid(), x || '.iv@test.local', jsonb_build_object('display_name', x, 'invite_code', (select j ->> 'code' from tiv where k = 'mine')), '{}' from unnest(array['f2','f3']) x;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_sub_activate((select s.id from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email = x || '.iv@test.local'), 30, '') from unnest(array['f2','f3']) x;
reset role;
-- two paid plan events each (the plain activation above carries no amount; add two priced renewals)
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_sub_renew_plan((select s.id from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email = 'f2.iv@test.local'), (select id from public.plans where name_en = 'Basic'), '', '');
select public.admin_sub_renew_plan((select s.id from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email = 'f2.iv@test.local'), (select id from public.plans where name_en = 'Basic'), '', '');
select public.admin_sub_renew_plan((select s.id from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email = 'f3.iv@test.local'), (select id from public.plans where name_en = 'Basic'), '', '');
select public.admin_sub_renew_plan((select s.id from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email = 'f3.iv@test.local'), (select id from public.plans where name_en = 'Basic'), '', '');
reset role;
select tests.ok((select count(*) from public.invite_rewards where inviter_id = tests.id('samaIV')) = 2, 'invite: two rewards this month');
select tests.ok((select reward_status from public.referrals r join public.profiles p on p.id = r.invitee_id where p.email = 'f3.iv@test.local') = 'capped', 'invite: the third is capped (Q-123)');

-- the owner's settings
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_invite_save(true, 7, 10, 1, 2)$$, 'forbidden', 'invite: settings need pricing.manage');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_invite_save(true, 0, 10, 1, 2)$$, 'invalid:days', 'invite: 1 to 60 days');
select public.admin_invite_save(true, 7, 10, 1, 2);
insert into tiv (k, j) values ('adm', public.admin_invite_get());
reset role;
select tests.ok((select (j ->> 'monthly_cap')::int = 1 and jsonb_array_length(j -> 'referrals') = 3 from tiv where k = 'adm'), 'invite: the owner reads the settings and who invited whom');
select tests.ok((select count(*) from public.audit_log where action = 'settings.invite') = 1, 'invite: the change is audited');
-- turned off: a new code at sign-up is not linked, and no discount
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_invite_save(false, 7, 10, 2, 2);
reset role;
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
values (gen_random_uuid(), 'off.iv@test.local', jsonb_build_object('display_name', 'Off', 'invite_code', (select j ->> 'code' from tiv where k = 'mine')), '{}');
select tests.ok((select count(*) from public.referrals r join public.profiles p on p.id = r.invitee_id where p.email = 'off.iv@test.local') = 0, 'invite: off → not linked');
update public.platform_settings set invite_enabled = true, invite_monthly_cap = 2 where id = 1;

select format('PASS: %s assertions', count(*)) as result from tests.log;
