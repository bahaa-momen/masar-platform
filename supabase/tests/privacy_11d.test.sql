-- =============================================================================
-- Phase 11D — account deletion: the student asks, 14 days, a staff approval (users.delete + two-step),
-- then everything of theirs goes and the account card names nobody. Nothing happens by itself.
-- Runs last, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t11d (k text primary key, u uuid, j jsonb, n bigint);
grant all on t11d to authenticated, service_role;

-- a student of our own, with content in several linked tables, a ticket and settings
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'gil11d@test.local', '{"display_name":"Gil"}', '{}');
insert into tests.ids select 'gil11d', id from auth.users where email = 'gil11d@test.local';
update public.profiles set status = 'active', whatsapp = '+970599000111' where id = tests.id('gil11d');
update public.subscriptions set status = 'active', starts_at = now(), expires_at = now() + interval '30 days', admin_notes = 'ملاحظة إدارية 11D' where student_id = tests.id('gil11d');
insert into public.specializations (owner, name) values (tests.id('gil11d'), 'تخصص 11D');
insert into public.library_folders (owner, name) values (tests.id('gil11d'), 'مجلد 11D');
insert into public.quick_notes (owner, body) select tests.id('gil11d'), 'فكرة 11D ' || g from generate_series(1, 5) g;
insert into t11d (k, u) values ('ticket', gen_random_uuid());
insert into public.support_tickets (id, student_id, category_id, subject)
  select (select u from t11d where k = 'ticket'), tests.id('gil11d'), (select id from public.ticket_categories order by position limit 1), 'تذكرة 11D';
insert into public.support_messages (ticket_id, author_kind, author_id, body, internal) values
  ((select u from t11d where k = 'ticket'), 'student', tests.id('gil11d'), 'رسالة 11D', false),
  ((select u from t11d where k = 'ticket'), 'staff', tests.id('admin'), 'ملاحظة داخلية 11D', true);
insert into public.feedback (student_id, type, body) values (tests.id('gil11d'), 'suggestion', 'اقتراح 11D');
insert into public.specializations (owner, name) values (tests.id('eli'), 'تخصص إيلي 11D');
insert into t11d (k, n) values ('eli_rows', (select count(*) from public.specializations where owner = tests.id('eli')));

-- ---------------------------------------------------------------- the permission (owner's decision 2026-11-16)
select tests.ok(not ('users.delete' = any(private.owner_only())) and 'staff.manage' = any(private.owner_only()) and 'audit.view' = any(private.owner_only()),
  '11D: users.delete is no longer owner-only; the other owner-only keys are');
select tests.ok('users.delete' = any(private.role_grantable('admin')) and 'users.delete' = any(private.role_grantable('supervisor')), '11D: the owner may grant users.delete to an admin or a supervisor');
select tests.ok(not ('users.delete' = any(private.role_defaults('admin'))) and not ('users.delete' = any(private.role_defaults('supervisor'))) and 'users.delete' = any(private.role_defaults('owner')),
  '11D: nobody but the owner holds it by default');

-- ---------------------------------------------------------------- the student asks
select tests.login('gil11d');
set role authenticated;
select tests.throws($$select public.deletion_cancel()$$, 'state:none', '11D: nothing to cancel yet');
select tests.throws(format($q$select public.deletion_request(%L)$q$, repeat('x', 501)), 'invalid:note', '11D: the note is at most 500 letters');
insert into t11d (k, j) values ('r1', public.deletion_request('  سأنتقل إلى جامعة أخرى  '));
select tests.ok((select j ->> 'status' = 'pending' and (j ->> 'grace_until')::timestamptz between now() + interval '13 days 23 hours' and now() + interval '14 days 1 minute' from t11d where k = 'r1'),
  'Q-90 a: the request waits 14 days');
select tests.ok(tests.count('select * from public.deletion_requests') = 1 and (select note = 'سأنتقل إلى جامعة أخرى' from public.deletion_requests), '11D: the student sees their own request (note trimmed)');
select tests.throws($$select public.deletion_request('')$$, 'state:open', '11D: one open request at a time');
select tests.throws($$insert into public.deletion_requests (student_id, grace_until) values (auth.uid(), now())$$, 'permission denied', '11D: no direct insert');
select tests.throws($$update public.deletion_requests set grace_until = now()$$, 'permission denied', '11D: the student cannot shorten the wait');
select tests.throws($$delete from public.deletion_requests$$, 'permission denied', '11D: nor delete the request row');
reset role;
select tests.login('gil11d', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_deletion_begin(%L)$q$, (select (j ->> 'id')::uuid from t11d where k = 'r1')), 'forbidden', '11D: a student cannot approve their own deletion');
reset role;
select tests.ok((select count(*) from public.specializations where owner = tests.id('gil11d')) = 1 and (select deleted_at is null and display_name = 'Gil' from public.profiles where id = tests.id('gil11d')),
  '11D: asking deletes nothing');
select tests.ok((select count(*) from public.audit_log where action = 'student.delete_request' and target_id = tests.id('gil11d')::text) = 1, '11D: the request is in the audit log');

-- another student, staff
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.deletion_requests') = 0, '11D: another student sees no request');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.deletion_requests') = 0, '11D: an admin without users.delete sees no request');
select tests.throws(format($q$select public.admin_deletion_begin(%L)$q$, (select (j ->> 'id')::uuid from t11d where k = 'r1')), 'forbidden', '11D: nor approves one');
select tests.throws($$select public.deletion_request('')$$, 'forbidden', '11D: staff accounts are not deleted this way');
reset role;

-- cancel, ask again
select tests.login('gil11d');
set role authenticated;
select public.deletion_cancel();
select tests.ok((select status = 'cancelled' and cancelled_at is not null from public.deletion_requests), '11D: the student cancels with one call');
insert into t11d (k, j) values ('r2', public.deletion_request(''));
reset role;
select tests.ok((select count(*) from public.audit_log where action = 'student.delete_cancel' and target_id = tests.id('gil11d')::text) = 1, '11D: the cancellation is in the audit log');
insert into t11d (k, u) select 'req', (j ->> 'id')::uuid from t11d where k = 'r2';

-- ---------------------------------------------------------------- nothing before the 14 days; nothing without approval
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.deletion_requests') = 2, '11D: the owner sees the requests');
select tests.throws(format($q$select public.admin_deletion_begin(%L)$q$, (select u from t11d where k = 'req')), 'state:grace', 'Q-90 a: no approval before the 14 days have passed');
select tests.throws(format($q$select public.admin_deletion_begin(%L)$q$, (select (j ->> 'id')::uuid from t11d where k = 'r1')), 'state:closed', '11D: a cancelled request cannot be approved');
select tests.throws($$select public.admin_deletion_begin(gen_random_uuid())$$, 'not_found', '11D: an unknown request');
select tests.throws(format($q$select public.svc_deletion_finish(%L)$q$, (select u from t11d where k = 'req')), 'permission denied', '11D: the final step is the server''s, not even the owner''s session');
reset role;
select tests.login('owner');
set role authenticated;
select tests.throws(format($q$select public.admin_deletion_begin(%L)$q$, (select u from t11d where k = 'req')), 'mfa_required', '11D: approval needs two-step verification');
reset role;
set role service_role;
select tests.throws(format($q$select public.svc_deletion_finish(%L)$q$, (select u from t11d where k = 'req')), 'state:not_approved', 'Q-91: the server cannot delete an account nobody approved');
reset role;

-- the 14 days pass
update public.deletion_requests set grace_until = now() - interval '1 minute' where id = (select u from t11d where k = 'req');
select tests.ok((select count(*) from public.specializations where owner = tests.id('gil11d')) = 1 and (select deleted_at is null from public.profiles where id = tests.id('gil11d')),
  'Q-91: the end of the 14 days deletes nothing by itself');

-- a supervisor the owner granted users.delete to may approve
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_staff_permissions(tests.id('sup'), array['users.delete']::text[], array[]::text[]);
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.deletion_requests') = 2, '11D: a supervisor granted users.delete sees the requests');
insert into t11d (k, j) values ('begin', public.admin_deletion_begin((select u from t11d where k = 'req')));
select tests.ok((select j ->> 'student' = tests.id('gil11d')::text and jsonb_typeof(j -> 'ticket_files') = 'array' from t11d where k = 'begin'), '11D: the approval tells the server whose files to remove');
select tests.ok((select status = 'executing' and approved_by = tests.id('sup') from public.deletion_requests where id = (select u from t11d where k = 'req')), '11D: the request records who approved');
select tests.ok((public.admin_deletion_begin((select u from t11d where k = 'req')) ->> 'student') = tests.id('gil11d')::text, '11D: a stopped run can be resumed (same answer)');
reset role;
select tests.ok((select count(*) from public.audit_log where action = 'student.delete_approve' and actor_id = tests.id('sup') and target_id = tests.id('gil11d')::text) = 1, '11D: one approval in the audit log, with who approved');
select tests.login('gil11d');
set role authenticated;
select tests.throws($$select public.deletion_cancel()$$, 'state:none', '11D: after the approval the student can no longer cancel');
reset role;

-- ---------------------------------------------------------------- the server finishes
set role service_role;
insert into t11d (k, j) values ('done', public.svc_deletion_finish((select u from t11d where k = 'req')));
reset role;
select tests.ok((select (j ->> 'rows')::int >= 7 from t11d where k = 'done'), '11D: the content rows were removed (and counted)');
select tests.ok((select coalesce(sum(n), 0) from (select (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I where owner = %L', tb, tests.id('gil11d')), false, true, '')))[1]::text::bigint as n
                   from unnest(private.academic_tables()) tb) s) = 0, 'Q-90 a: no row is left in any academic table');
select tests.ok((select count(*) from public.support_tickets where student_id = tests.id('gil11d')) = 0 and (select count(*) from public.support_messages where ticket_id = (select u from t11d where k = 'ticket')) = 0
  and (select count(*) from public.feedback where student_id = tests.id('gil11d')) = 0 and (select count(*) from public.student_preferences where user_id = tests.id('gil11d')) = 0,
  'Q-90 a: tickets, their messages (internal notes too), feedback and settings are gone');
select tests.ok((select display_name = 'حساب محذوف' and email = 'deleted-' || id::text || '@deleted.invalid' and whatsapp is null and deleted_at is not null and status = 'suspended'
                   from public.profiles where id = tests.id('gil11d')), 'Q-90 a: the account card names nobody');
select tests.ok((select count(*) from public.subscriptions where student_id = tests.id('gil11d')) = 1 and (select admin_notes = '' from public.subscriptions where student_id = tests.id('gil11d')),
  'Q-90 a: the subscription record stays, without the administrative notes');
select tests.ok((select count(*) from public.audit_log where target_id = tests.id('gil11d')::text and action like 'student.delete_%') = 5
  and (select count(*) from public.audit_log where action = 'student.delete_done' and actor_id = tests.id('sup')) = 1, 'Q-90 a: the audit log stays, with the whole story of the deletion');
select tests.ok((select status = 'done' and done_at is not null and note = '' from public.deletion_requests where id = (select u from t11d where k = 'req')), '11D: the request is closed and its note cleared');
select tests.ok((select count(*) from public.audit_log where (target_id = tests.id('gil11d')::text or actor_id = tests.id('gil11d'))
                   and (coalesce(before::text, '') || coalesce(after::text, '')) ~ 'gil11d@test\.local|\+970599000111') = 0,
  'Q-108 a: the audit lines about the student no longer hold their e-mail or WhatsApp number');
select tests.ok((select count(*) from public.audit_log where target_id = tests.id('gil11d')::text and action = 'student.delete_request' and actor_id = tests.id('gil11d')) = 2,
  'Q-108 a: who did what, and when, is kept');
select tests.ok((select (after ->> 'audit_lines_scrubbed')::int >= 1 from public.audit_log where action = 'student.delete_done' and target_id = tests.id('gil11d')::text), 'Q-108 a: the scrub is counted in the audit log');
select tests.throws($$update public.audit_log set after = '{}'::jsonb where target_id = (select tests.id('eli')::text)$$, 'append-only', 'Q-108 a: outside a deletion the log still cannot be changed');
select tests.throws(format($q$select set_config('private.audit_scrub', %L, false); update public.audit_log set after = '{}'::jsonb where target_id = %L$q$, tests.id('gil11d')::text, tests.id('gil11d')::text), 'append-only', 'Q-108 a: the flag alone does not open the log (the deletion must be in progress)');
select set_config('private.audit_scrub', '', false);
select tests.throws($$delete from public.audit_log where id = (select max(id) from public.audit_log)$$, 'append-only', 'Q-108 a: lines can still never be deleted');
select tests.ok((select count(*) from public.specializations where owner = tests.id('eli')) = (select n from t11d where k = 'eli_rows'), '11D: no other student lost a row');
select tests.ok(private.access_state(tests.id('gil11d')) = 'suspended', '11D: a deleted account has no access');
set role service_role;
select tests.throws(format($q$select public.svc_deletion_finish(%L)$q$, (select u from t11d where k = 'req')), 'state:not_approved', '11D: finishing twice does nothing');
reset role;
select tests.login('gil11d');
set role authenticated;
select tests.throws($$select public.deletion_request('')$$, 'forbidden', '11D: a deleted account cannot ask again');
reset role;

-- D-04: expiry never starts a deletion
select tests.ok((select count(*) from public.deletion_requests where student_id = tests.id('dana')) = 0, 'D-04: no request exists for a student who never asked');

-- leave the database as it was for the next files (requests and audit entries stay: history)
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_staff_permissions(tests.id('sup'), array[]::text[], array[]::text[]);
reset role;
delete from public.specializations where name = 'تخصص إيلي 11D';

select format('PASS: %s assertions', count(*)) as result from tests.log;
