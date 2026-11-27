-- =============================================================================
-- Phase 13K — payment methods, «I paid» requests, approval through the plan activation, receipts.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- the owner adds two ways to pay
select tests.login('owner', 'aal2');
set role authenticated;
select set_config('tests.m1', public.admin_payment_method_save(null, 'بال باي', 'PalPay', '0599000001', 'Bahaa', 'حوّل ثم أرسل الإيصال', null, true, 1)::text, false);
select set_config('tests.m2', public.admin_payment_method_save(null, 'محفظة متوقفة', '', '0599000002', null, null, null, false, 2)::text, false);
select tests.ok((select name_en from public.payment_methods where id = current_setting('tests.m2')::uuid) = 'محفظة متوقفة', '13K: an empty English name takes the Arabic one');
select tests.ok((select count(*) from public.audit_log where action = 'payment.method_add') >= 2, '13K: adding a method is audited');
select set_config('tests.plan', (select id::text from public.plans where visible and not includes_ai order by sort, price limit 1), false);
select set_config('tests.price', (select price::text from public.plans where id = current_setting('tests.plan')::uuid), false);
reset role;

select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws(format('select public.admin_payment_method_save(null, %L, %L, %L, null, null, null, true, 0)', 'x', 'x', '1'), 'forbidden', '13K: a supervisor cannot add a method');
reset role;

-- the student
select tests.login('dana');
set role authenticated;
select tests.ok((select count(*) from public.payment_methods) = 1, '13K: a student reads only the enabled methods');
select tests.throws(format('select public.my_payment_request(%L, %L, null, null, null, null)', current_setting('tests.plan'), current_setting('tests.m1')), 'invalid:proof', '13K: a reference or a receipt is needed');
select tests.throws(format('select public.my_payment_request(%L, %L, null, %L, null, null)', current_setting('tests.plan'), current_setting('tests.m2'), 'T-1'), 'invalid:method', '13K: not with a method that is off');
select tests.throws(format('select public.my_payment_request(%L, %L, null, null, null, %L)', current_setting('tests.plan'), current_setting('tests.m1'), tests.id('eli')::text || '/00000000-0000-0000-0000-000000000000.jpg'), 'invalid:receipt', '13K: not with somebody else''s receipt path');
select tests.throws(format('select public.my_payment_request(%L, %L, null, null, null, %L)', current_setting('tests.plan'), current_setting('tests.m1'), auth.uid()::text || '/00000000-0000-0000-0000-000000000000.jpg'), 'invalid:receipt', '13K: not with a receipt that was never uploaded');
select set_config('tests.q1', public.my_payment_request(current_setting('tests.plan')::uuid, current_setting('tests.m1')::uuid, null, ' TX-778 ', 'دفعت اليوم', null)::text, false);
select tests.ok((select status from public.payment_requests where id = current_setting('tests.q1')::uuid) = 'pending', '13K: her request waits');
select tests.ok((select amount from public.payment_requests where id = current_setting('tests.q1')::uuid) between 0 and current_setting('tests.price')::numeric, '13K: the amount is the plan''s price for her (her discount applied)');
select tests.throws(format('select public.my_payment_request(%L, %L, null, %L, null, null)', current_setting('tests.plan'), current_setting('tests.m1'), 'TX-2'), 'pay:open', '13K: one open request at a time');
select tests.throws($$update public.payment_requests set status = 'approved'$$, 'permission denied', '13K: she cannot approve her own request');
select tests.throws(format('select public.admin_payment_approve(%L, null)', current_setting('tests.q1')), 'mfa_required', '13K: nor through the staff function (refused before anything else)');
reset role;

select tests.login('eli');
set role authenticated;
select tests.ok((select count(*) from public.payment_requests) = 0, '13K: another student sees none of it');
reset role;

-- a supervisor (not granted subscriptions.manage) cannot decide
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws(format('select public.admin_payment_approve(%L, null)', current_setting('tests.q1')), 'forbidden', '13K: a supervisor cannot approve');
reset role;

-- the owner approves: the plan activation runs (event + audit), the request is closed
select tests.login('owner', 'aal2');
set role authenticated;
select set_config('tests.ev0', (select count(*)::text from public.subscription_events e join public.payment_requests q on q.subscription_id = e.subscription_id where q.id = current_setting('tests.q1')::uuid), false);
select public.admin_payment_approve(current_setting('tests.q1')::uuid, 'ok');
select tests.ok((select status from public.payment_requests where id = current_setting('tests.q1')::uuid) = 'approved', '13K: approved');
select tests.ok((select count(*)::text from public.subscription_events e join public.payment_requests q on q.subscription_id = e.subscription_id where q.id = current_setting('tests.q1')::uuid) > current_setting('tests.ev0'), '13K: a subscription event is written');
select tests.ok((select s.plan_id from public.subscriptions s join public.payment_requests q on q.subscription_id = s.id where q.id = current_setting('tests.q1')::uuid) = current_setting('tests.plan')::uuid, '13K: the subscription carries the plan');
select tests.ok((select s.status from public.subscriptions s join public.payment_requests q on q.subscription_id = s.id where q.id = current_setting('tests.q1')::uuid) = 'active', '13K: the subscription is active');
select tests.ok((select count(*) from public.audit_log where action = 'payment.approve' and target_id = current_setting('tests.q1')) = 1, '13K: the approval is audited');
select tests.throws(format('select public.admin_payment_approve(%L, null)', current_setting('tests.q1')), 'state', '13K: not twice');
reset role;

-- a second request, rejected with a reason
select tests.login('dana');
set role authenticated;
select set_config('tests.q2', public.my_payment_request(current_setting('tests.plan')::uuid, current_setting('tests.m1')::uuid, null, 'TX-900', null, null)::text, false);
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format('select public.admin_payment_reject(%L, %L)', current_setting('tests.q2'), '  '), 'invalid:reason', '13K: a rejection needs a reason');
select public.admin_payment_reject(current_setting('tests.q2')::uuid, 'لم يصل المبلغ بعد');
select tests.ok((select status || ':' || reject_reason from public.payment_requests where id = current_setting('tests.q2')::uuid) = 'rejected:لم يصل المبلغ بعد', '13K: rejected with the reason');
reset role;
select tests.ok((select count(*) from private.push_due(now()) d where d.key = 'pay:' || current_setting('tests.q2') || ':rejected') <= 1, '13K: the decision reaches the push list once at most');

-- a third, withdrawn by her
select tests.login('dana');
set role authenticated;
select set_config('tests.q3', public.my_payment_request(current_setting('tests.plan')::uuid, current_setting('tests.m1')::uuid, null, 'TX-901', null, null)::text, false);
select public.my_payment_request_withdraw(current_setting('tests.q3')::uuid);
select tests.ok((select status from public.payment_requests where id = current_setting('tests.q3')::uuid) = 'withdrawn', '13K: she withdraws a waiting request');
select tests.throws(format('select public.my_payment_request_withdraw(%L)', current_setting('tests.q3')), 'not_found', '13K: only one that waits');
reset role;

-- staff accounts cannot send one
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format('select public.my_payment_request(%L, %L, null, %L, null, null)', current_setting('tests.plan'), current_setting('tests.m1'), 'TX'), 'forbidden', '13K: not from a staff account');
select tests.ok((select count(*) from public.admin_receipts_expired()) = 0, '13K: no receipt is a year old');
reset role;
select tests.logout();
