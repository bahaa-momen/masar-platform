-- =============================================================================
-- Phase 11H (decision «د»): staff holding users.delete may START a deletion request for a student
-- (same 14 days in which the student can cancel, same approval afterwards) and REJECT a pending one.
-- Nothing is deleted by either. Runs after privacy_11d, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t11h (k text primary key, u uuid, j jsonb);
grant all on t11h to authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'hana11h@test.local', '{"display_name":"Hana"}', '{}');
insert into tests.ids select 'hana11h', id from auth.users where email = 'hana11h@test.local';
update public.profiles set status = 'active' where id = tests.id('hana11h');
insert into public.specializations (owner, name) values (tests.id('hana11h'), 'تخصص 11H');

-- ---------------------------------------------------------------- who may start
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_deletion_start(%L, %L)$q$, tests.id('hana11h'), 'طلبت الحذف عبر واتساب'), 'forbidden', '11H: staff without users.delete cannot start a deletion');
reset role;
select tests.login('owner');
set role authenticated;
select tests.throws(format($q$select public.admin_deletion_start(%L, %L)$q$, tests.id('hana11h'), 'طلبت الحذف عبر واتساب'), 'mfa_required', '11H: two-step is required');
reset role;
select tests.login('hana11h', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_deletion_start(%L, %L)$q$, tests.id('hana11h'), 'طلبت الحذف عبر واتساب'), 'forbidden', '11H: a student cannot use the staff function');
reset role;

-- ---------------------------------------------------------------- the owner starts it
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_deletion_start(%L, %L)$q$, tests.id('hana11h'), 'قصير'), 'invalid:reason', '11H: a written reason of at least 10 letters');
select tests.throws(format($q$select public.admin_deletion_start(%L, %L)$q$, tests.id('admin'), 'حساب موظف لا يحذف هكذا'), 'forbidden:staff', '11H: never a staff account');
select tests.throws(format($q$select public.admin_deletion_start(%L, %L)$q$, gen_random_uuid(), 'حساب غير موجود أصلًا'), 'not_found', '11H: an unknown account');
insert into t11h (k, j) values ('r1', public.admin_deletion_start(tests.id('hana11h'), '  طلبت الحذف عبر واتساب  '));
select tests.ok((select j ->> 'status' = 'pending' and (j ->> 'grace_until')::timestamptz between now() + interval '13 days 23 hours' and now() + interval '14 days 1 minute' from t11h where k = 'r1'),
  '11H: started by staff, it waits the same 14 days');
select tests.throws(format($q$select public.admin_deletion_start(%L, %L)$q$, tests.id('hana11h'), 'مرة ثانية لنفس الطالبة'), 'state:open', '11H: one open request at a time');
select tests.throws(format($q$select public.admin_deletion_begin(%L)$q$, (select (j ->> 'id')::uuid from t11h where k = 'r1')), 'state:grace', '11H: and cannot be approved before the 14 days');
reset role;
select tests.ok((select requested_by = tests.id('owner') and staff_reason = 'طلبت الحذف عبر واتساب' from public.deletion_requests where id = (select (j ->> 'id')::uuid from t11h where k = 'r1')),
  '11H: who started it and why are kept (trimmed)');
select tests.ok((select count(*) from public.audit_log where action = 'student.delete_request_staff' and target_id = tests.id('hana11h')::text and after ->> 'reason' = 'طلبت الحذف عبر واتساب') = 1,
  '11H: the start is in the audit log with its reason');
select tests.ok((select count(*) from public.specializations where owner = tests.id('hana11h')) = 1, '11H: starting deletes nothing');

-- the student sees it, with the reason, and can cancel it
select tests.login('hana11h');
set role authenticated;
select tests.ok((select requested_by is not null and staff_reason = 'طلبت الحذف عبر واتساب' from public.deletion_requests where status = 'pending'), '11H: the student sees the staff request and its reason');
select public.deletion_cancel();
select tests.ok((select status = 'cancelled' from public.deletion_requests where id = (select (j ->> 'id')::uuid from t11h where k = 'r1')), '11H: the student can cancel a request started by staff');
insert into t11h (k, j) values ('r2', public.deletion_request('أريد الحذف'));
reset role;

-- ---------------------------------------------------------------- reject
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_deletion_reject(%L, %L)$q$, (select (j ->> 'id')::uuid from t11h where k = 'r2'), 'لا يملك المشرف الصلاحية'), 'forbidden', '11H: rejecting needs users.delete');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_deletion_reject(%L, %L)$q$, (select (j ->> 'id')::uuid from t11h where k = 'r2'), 'قصير'), 'invalid:reason', '11H: a rejection has a written reason');
select public.admin_deletion_reject((select (j ->> 'id')::uuid from t11h where k = 'r2'), 'لديك اشتراك فعّال وطلب دعم مفتوح، راسلنا أولًا');
select tests.throws(format($q$select public.admin_deletion_reject(%L, %L)$q$, (select (j ->> 'id')::uuid from t11h where k = 'r2'), 'رفض مرة ثانية للطلب'), 'state:closed', '11H: only a pending request can be rejected');
select tests.throws(format($q$select public.admin_deletion_begin(%L)$q$, (select (j ->> 'id')::uuid from t11h where k = 'r2')), 'state:closed', '11H: a rejected request can never be approved');
reset role;
select tests.ok((select status = 'rejected' and rejected_by = tests.id('owner') and rejected_at is not null and reject_reason like 'لديك اشتراك%' from public.deletion_requests where id = (select (j ->> 'id')::uuid from t11h where k = 'r2')),
  '11H: the request is rejected, by whom and why');
select tests.ok((select count(*) from public.audit_log where action = 'student.delete_reject' and target_id = tests.id('hana11h')::text) = 1, '11H: the rejection is in the audit log');
select tests.ok((select count(*) from public.specializations where owner = tests.id('hana11h')) = 1 and (select deleted_at is null from public.profiles where id = tests.id('hana11h')),
  '11H: rejecting deletes nothing');

select tests.login('hana11h');
set role authenticated;
select tests.ok((select reject_reason like 'لديك اشتراك%' from public.deletion_requests where status = 'rejected'), '11H: the student sees the rejection reason');
insert into t11h (k, j) values ('r3', public.deletion_request(''));
select tests.ok((select j ->> 'status' = 'pending' from t11h where k = 'r3'), '11H: after a rejection the student may ask again');
select tests.throws($$update public.deletion_requests set status = 'pending', rejected_by = null, rejected_at = null where status = 'rejected'$$, 'permission denied', '11H: the student cannot undo a rejection');
select public.deletion_cancel();
reset role;

-- the constraints themselves
select tests.throws(format($q$insert into public.deletion_requests (student_id, grace_until, status) values (%L, now(), 'rejected')$q$, tests.id('hana11h')), 'deletion_requests_rejected_check', '11H: rejected always names who and when');
select tests.throws(format($q$insert into public.deletion_requests (student_id, grace_until, requested_by) values (%L, now(), %L)$q$, tests.id('hana11h'), tests.id('owner')), 'deletion_requests_started_check', '11H: a staff start always has a reason');

-- when a deletion is carried out the staff's words go too
insert into t11h (k, u) values ('done', gen_random_uuid());
insert into public.deletion_requests (id, student_id, grace_until, requested_by, staff_reason, status, approved_by, approved_at)
  values ((select u from t11h where k = 'done'), tests.id('hana11h'), now(), tests.id('owner'), 'سبب فيه اسم هناء', 'executing', tests.id('owner'), now());
update public.deletion_requests set status = 'done', done_at = now() where id = (select u from t11h where k = 'done');
select tests.ok((select staff_reason = '' from public.deletion_requests where id = (select u from t11h where k = 'done')), '11H: a finished deletion keeps no staff words');
delete from public.deletion_requests where id = (select u from t11h where k = 'done');
