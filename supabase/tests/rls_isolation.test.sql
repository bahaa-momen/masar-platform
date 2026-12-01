-- =============================================================================
-- Phase 2 — isolation, permission, subscription and audit tests (master prompt §42).
-- Runs as the database owner and switches into the API roles exactly as
-- PostgREST does (SET ROLE + request.jwt.claims). Fail-fast: the first failed
-- assertion aborts with "FAIL: <name>". Every assertion is logged; the summary
-- at the end prints the count.
-- Works on plain PostgreSQL + tests/local/00_supabase_shim.sql, and on the real
-- Supabase stack (supabase start) in CI.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

drop schema if exists tests cascade;
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create table tests.log (n serial primary key, name text not null);
grant insert, select on tests.log to anon, authenticated, service_role;
grant usage on sequence tests.log_n_seq to anon, authenticated, service_role;

create table tests.ids (name text primary key, id uuid not null);
grant select on tests.ids to anon, authenticated, service_role;

create function tests.id(p text) returns uuid language sql stable as $$ select id from tests.ids where name = p $$;

create function tests.ok(cond boolean, name text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', name; end if;
  insert into tests.log (name) values (name);
end $$;

-- Runs q; passes only if it raises an error whose text contains `expect`.
create function tests.throws(q text, expect text, name text) returns void language plpgsql as $$
declare raised boolean := false; msg text;
begin
  begin
    execute q;
  exception when others then
    raised := true; msg := sqlerrm;
  end;
  if not raised then raise exception 'FAIL (no error): %', name; end if;
  if position(expect in msg) = 0 then raise exception 'FAIL: % — expected "%", got "%"', name, expect, msg; end if;
  insert into tests.log (name) values (name);
end $$;

-- Number of rows q returns, as the current role.
create function tests.count(q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  execute format('select count(*) from (%s) x', q) into c;
  return c;
end $$;

-- Rows affected by a write, as the current role (0 when RLS hides the row).
create function tests.affected(q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  execute q; get diagnostics c = row_count; return c;
end $$;

create function tests.login(p_user text, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_user), 'role', 'authenticated', 'aal', p_aal)::text, false);
end $$;

create function tests.logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', false);
end $$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- A stand-in for a Phase 3A academic table, wired with the shared helpers.
create table tests.notes (
  id    bigint generated always as identity primary key,
  owner uuid not null default auth.uid(),
  body  text not null
);
alter table tests.notes enable row level security;
grant select, insert, update, delete on tests.notes to authenticated;
create policy notes_read   on tests.notes for select to authenticated using (owner = auth.uid() and private.can_read_content());
create policy notes_insert on tests.notes for insert to authenticated with check (owner = auth.uid() and private.can_write_content());
create policy notes_update on tests.notes for update to authenticated using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid());
create policy notes_delete on tests.notes for delete to authenticated using (owner = auth.uid() and private.can_write_content());

-- ---------------------------------------------------------------- 1. sign-up (D-03)
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  (gen_random_uuid(), 'owner@test.local',  '{"display_name":"Owner"}', '{}'),
  (gen_random_uuid(), 'alice@test.local',  '{"display_name":"Alice","whatsapp":"+970599000001"}', '{}'),
  (gen_random_uuid(), 'bob@test.local',    '{"display_name":"Bob","whatsapp":"not-a-number","language":"en"}', '{}'),
  (gen_random_uuid(), 'admin@test.local',  '{"display_name":"Admin"}', '{}'),
  (gen_random_uuid(), 'sup@test.local',    '{"display_name":"Sup"}', '{}'),
  (gen_random_uuid(), 'carol@test.local',  '{"display_name":"Carol"}', '{}');
insert into tests.ids select split_part(email, '@', 1), id from auth.users where email like '%@test.local';

select tests.ok((select count(*) from public.profiles where email like '%@test.local') = 6, 'signup: a profile per new user');
select tests.ok((select status from public.profiles where id = tests.id('alice')) = 'pending', 'signup: self-registered account starts pending');
select tests.ok((select created_by is null from public.profiles where id = tests.id('alice')), 'signup: self-registered has no creator');
select tests.ok((select whatsapp from public.profiles where id = tests.id('alice')) = '+970599000001', 'signup: valid WhatsApp kept');
select tests.ok((select whatsapp is null from public.profiles where id = tests.id('bob')), 'signup: invalid WhatsApp dropped, never invented');
select tests.ok((select status from public.subscriptions where student_id = tests.id('alice')) = 'pending', 'signup: pending subscription');
select tests.ok((select language from public.student_preferences where user_id = tests.id('bob')) = 'en', 'signup: preferences row with chosen language');
select tests.ok(private.access_state(tests.id('alice')) = 'free', '13L: a new account is on the free plan before any activation');
select tests.ok((select count(*) from public.audit_log where action = 'account.register') = 6, 'audit: each registration logged');

-- ---------------------------------------------------------------- 2. owner bootstrap (P2-6)
select tests.ok(private.bootstrap_owner('OWNER@test.local') = tests.id('owner'), 'bootstrap: owner created by e-mail');
select tests.throws($$select private.bootstrap_owner('alice@test.local')$$, 'owner already exists', 'bootstrap: a second owner is refused');
select tests.ok((select count(*) from public.audit_log where action = 'owner.bootstrap') = 1, 'bootstrap: logged once');

-- staff accounts are created by the server (service role) on the owner's behalf
set role service_role;
select tests.throws($$select public.svc_register_staff(tests.id('alice'), tests.id('admin'), 'Admin', 'admin')$$, 'forbidden', 'svc: a non-owner cannot create staff');
select public.svc_register_staff(tests.id('owner'), tests.id('admin'), 'Admin', 'admin');
select public.svc_register_staff(tests.id('owner'), tests.id('sup'), 'Sup', 'supervisor');
select tests.throws($$select public.svc_register_staff(tests.id('owner'), tests.id('carol'), 'Carol', 'owner')$$, 'invalid:role', 'svc: owner role cannot be handed out');
reset role;
select tests.ok((select status from public.subscriptions where student_id = tests.id('admin')) = 'deactivated', 'svc: staff pending subscription closed, not deleted');

-- ---------------------------------------------------------------- 3. anonymous
set role anon;
select tests.throws($$select * from public.profiles$$, 'permission denied', 'anon: no table access');
select tests.throws($$select public.my_account()$$, 'permission denied', 'anon: no functions');
reset role;

-- ---------------------------------------------------------------- 4. student A vs student B
select tests.login('alice');
set role authenticated;
select tests.ok(tests.count('select * from public.profiles') = 1, 'isolation: Alice sees only her own profile');
select tests.ok(tests.count(format('select * from public.profiles where id = %L', tests.id('bob'))) = 0, 'isolation: Alice cannot read Bob by id');
select tests.ok(tests.affected(format($q$update public.profiles set display_name = 'x' where id = %L$q$, tests.id('bob'))) = 0, 'isolation: Alice cannot update Bob');
select tests.ok(tests.affected(format($q$update public.profiles set display_name = 'Alice A.' where id = %L$q$, tests.id('alice'))) = 1, 'self: Alice renames herself');
select tests.throws(format($q$update public.profiles set status = 'active' where id = %L$q$, tests.id('alice')), 'permission denied', 'self: Alice cannot activate herself');
select tests.throws(format($q$update public.profiles set created_by = null where id = %L$q$, tests.id('alice')), 'permission denied', 'self: attribution not editable');
select tests.throws(format($q$delete from public.profiles where id = %L$q$, tests.id('bob')), 'permission denied', 'isolation: no deletes at all');
select tests.ok(tests.count('select * from public.subscriptions') = 0, 'self: subscriptions table hidden (admin notes stay internal)');
select tests.throws(format($q$insert into public.subscriptions (student_id, status, expires_at) values (%L, 'active', now() + interval '1 year')$q$, tests.id('alice')), 'permission denied', 'self: cannot write a subscription');
select tests.ok((public.my_account() ->> 'access') = 'free', '13L self: my_account reports free');
select tests.ok((public.my_account() ? 'admin_notes') = false, 'self: my_account has no admin notes');
select tests.ok(tests.count('select * from public.student_preferences') = 1, 'prefs: Alice reads only hers');
select tests.ok(tests.affected(format($q$update public.student_preferences set theme_mode = 'dark' where user_id = %L$q$, tests.id('bob'))) = 0, 'prefs: Alice cannot change Bob''s');
select tests.throws(format($q$insert into public.student_preferences (user_id) values (%L)$q$, tests.id('carol')), 'row-level security', 'prefs: Alice cannot create a row for someone else');
select tests.ok(tests.affected(format($q$update public.student_preferences set theme_mode = 'dark', numerals = 'arab' where user_id = %L$q$, tests.id('alice'))) = 1, 'prefs: Alice updates her own');
select tests.ok(tests.count('select * from public.audit_log') = 0, 'self: audit log hidden from students');
select tests.ok(tests.count('select * from public.staff_members') = 0, 'self: staff list hidden from students');
select tests.throws(format($q$select public.admin_open_student(%L)$q$, tests.id('bob')), 'mfa_required', 'student: admin functions refused (aal1)');
reset role;
select tests.login('alice', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_sub_activate(%L, 3650, '')$q$, (select id from public.subscriptions where student_id = tests.id('alice'))), 'forbidden', 'student: admin functions refused even at aal2');
select tests.throws(format($q$select public.svc_register_student(%L, %L, 'x', null, null, 365)$q$, tests.id('owner'), tests.id('alice')), 'permission denied', 'student: server-only functions refused');
select tests.throws($$select private.bootstrap_owner('alice@test.local')$$, 'permission denied', 'student: bootstrap not callable');
reset role;

-- ---------------------------------------------------------------- 5. staff need AAL2 (D-09)
select tests.login('owner', 'aal1');
set role authenticated;
select tests.ok(tests.count('select * from public.profiles') = 1, 'mfa: owner at aal1 sees only own profile');
select tests.throws(format($q$select public.admin_open_student(%L)$q$, tests.id('alice')), 'mfa_required', 'mfa: owner at aal1 cannot open a card');
select tests.ok(tests.count('select * from public.audit_log') = 0, 'mfa: owner at aal1 cannot read audit');
reset role;

-- ---------------------------------------------------------------- 6. owner at AAL2: card only, never content
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.profiles') = 6, 'owner: sees every account card');
select tests.ok((public.admin_open_student(tests.id('alice')) ->> 'email') = 'alice@test.local', 'owner: opens Alice''s card');
select tests.ok(tests.count('select * from public.student_preferences where user_id <> auth.uid()') = 0, 'privacy: even the owner cannot read student preferences');
select tests.ok(tests.count('select * from tests.notes') = 0, 'privacy: owner sees no student content');
select tests.ok(tests.count($$select * from public.audit_log where action = 'student.open'$$) = 1, 'privacy: opening a card is logged as admin access');
select tests.throws(format($q$select public.admin_open_student(%L)$q$, tests.id('admin')), 'not_found', 'owner: staff are not student cards');
select tests.throws($$select public.admin_staff_permissions(tests.id('sup'), array['staff.manage'], '{}')$$, 'invalid:staff.manage', 'owner: owner-only keys cannot be granted');
select tests.throws($$select public.admin_staff_permissions(tests.id('sup'), array['access.exceptional'], '{}')$$, 'invalid:access.exceptional', 'D-05: exceptional access cannot be granted');
select tests.throws($$select public.admin_staff_permissions(tests.id('owner'), '{}', '{}')$$, 'state', 'owner: owner permissions are fixed');
reset role;

-- ---------------------------------------------------------------- 7. supervisor without grants
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.profiles') = 1, 'supervisor: no users.view → only own profile');
select tests.ok(tests.count('select * from public.subscriptions') = 0, 'supervisor: no subscriptions.view → nothing');
select tests.throws(format($q$select public.admin_sub_activate(%L, 30, '')$q$, (select id from public.subscriptions where student_id = tests.id('alice'))), 'forbidden', 'supervisor: cannot activate without the key');
select tests.throws($$select public.admin_staff_permissions(tests.id('sup'), array['subscriptions.renew'], '{}')$$, 'forbidden', 'supervisor: cannot grant itself');
reset role;

-- ---------------------------------------------------------------- 8. admin activates Alice (audit in the same transaction)
select tests.login('admin', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.subscriptions') >= 2, 'admin: subscriptions.view by default');
select public.admin_sub_activate((select id from public.subscriptions where student_id = tests.id('alice') and status = 'pending'), 30, 'paid via WhatsApp');
select tests.throws(format($q$select public.admin_sub_activate(%L, 0, '')$q$, (select id from public.subscriptions where student_id = tests.id('bob'))), 'invalid:durationDays', 'validation: 0 days refused');
select tests.throws(format($q$select public.admin_sub_activate(%L, 3651, '')$q$, (select id from public.subscriptions where student_id = tests.id('bob'))), 'invalid:durationDays', 'validation: more than 3650 days refused');
select tests.throws($$select public.admin_settings_update('X', array[7])$$, 'forbidden', 'admin: settings are owner-only');
select tests.ok(tests.count('select * from public.audit_log') = 0, 'admin: audit log is owner-only');
reset role;
select tests.ok(private.access_state(tests.id('alice')) = 'active', 'D-04: active after activation');
select tests.ok((select status from public.profiles where id = tests.id('alice')) = 'active', 'activation: account becomes active');
select tests.ok((select count(*) from public.audit_log where action = 'sub.activate' and actor_id = tests.id('admin')) = 1, 'audit: activation logged with the admin as actor');
select tests.ok((select count(*) from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                  where s.student_id = tests.id('alice') and e.action = 'activate' and e.note = 'paid via WhatsApp') = 1, 'history: activation event recorded');

-- ---------------------------------------------------------------- 9. content gate (Phase 3A helpers)
select tests.login('alice');
set role authenticated;
insert into tests.notes (body) values ('Alice note 1');
select tests.ok(tests.count('select * from tests.notes') = 1, 'gate: active student writes and reads her content');
reset role;
-- 13L: Bob was never activated: he is on the free plan and writes his own content — and only his own
select tests.login('bob');
set role authenticated;
insert into tests.notes (body) values ('Bob note');
select tests.ok(tests.count('select * from tests.notes') = 1 and tests.count($$select * from tests.notes where body = 'Bob note'$$) = 1, '13L gate: a free student writes and reads his own content');
select tests.ok(tests.count($$select * from tests.notes where body = 'Alice note 1'$$) = 0, 'isolation: Bob cannot read Alice''s note');
select tests.throws(format($q$insert into tests.notes (owner, body) values (%L, 'forged')$q$, tests.id('alice')), 'row-level security', 'isolation: Bob cannot write as Alice');
select tests.ok(tests.affected($$delete from tests.notes where body = 'Alice note 1'$$) = 0, 'isolation: Bob cannot delete Alice''s note');
reset role;
-- the gate itself: an account the owner suspends reads and writes nothing
update public.profiles set status = 'suspended' where id = tests.id('bob');
select tests.login('bob');
set role authenticated;
select tests.throws($$insert into tests.notes (body) values ('Bob 2')$$, 'row-level security', 'gate: a suspended student cannot write');
select tests.ok(tests.count('select * from tests.notes') = 0, 'gate: a suspended student reads nothing');
reset role;
update public.profiles set status = 'pending' where id = tests.id('bob');

-- time travel (13L, owner's decision 2026-11-27): expiry → back to the free plan, never "read only", never closed
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('alice') and status = 'active';
select tests.ok(private.access_state(tests.id('alice')) = 'free', '13L: free right after expiry');
select tests.login('alice');
set role authenticated;
select tests.ok(tests.count('select * from tests.notes') = 1, '13L: after expiry she still reads');
insert into tests.notes (body) values ('late');
select tests.ok(tests.affected($$update tests.notes set body = 'late 2' where body = 'late'$$) = 1, '13L: after expiry she still writes and edits');
select tests.ok(tests.affected($$delete from tests.notes where body = 'late 2'$$) = 1, '13L: …and deletes her own');
select tests.ok(tests.affected($$update public.student_preferences set language = 'en'$$) = 1, 'D-04: language/theme still changeable');
select tests.ok((public.my_account() ->> 'access') = 'free', '13L self: my_account reports free');
reset role;
update public.subscriptions set expires_at = now() - interval '72 hours 1 minute' where student_id = tests.id('alice') and status = 'active';
select tests.ok(private.access_state(tests.id('alice')) = 'free', '13L: still free after 72 hours (no locking)');
update public.subscriptions set expires_at = now() - interval '400 days' where student_id = tests.id('alice') and status = 'active';
select tests.ok(private.access_state(tests.id('alice')) = 'free', '13L: still free a year later');
select tests.login('alice');
set role authenticated;
select tests.ok(tests.count('select * from tests.notes') = 1, '13L: a year later her content is all there');
reset role;
select tests.ok((select count(*) from tests.notes where owner = tests.id('alice')) = 1, 'D-04: content is kept, never deleted');

-- renewal of an expired subscription starts now and restores everything
select tests.login('admin', 'aal2');
set role authenticated;
select public.admin_sub_renew((select id from public.subscriptions where student_id = tests.id('alice') and status = 'active'), 30, '');
reset role;
select tests.ok(private.access_state(tests.id('alice')) = 'active', 'D-04: renewal restores full access immediately');
select tests.ok((select expires_at between now() + interval '29 days 23 hours' and now() + interval '30 days 1 hour'
                   from public.subscriptions where student_id = tests.id('alice') and status = 'active'), '1E: renewal after expiry counts from now');

-- ---------------------------------------------------------------- 10. 1E interpretation while active
create temp table t_e as select expires_at from public.subscriptions where student_id = tests.id('alice') and status = 'active';
grant select on t_e to authenticated;
select tests.login('admin', 'aal2');
set role authenticated;
select public.admin_sub_renew((select id from public.subscriptions where student_id = tests.id('alice') and status = 'active'), 30, '');
reset role;
select tests.ok((select s.expires_at = t.expires_at + interval '30 days' from public.subscriptions s, t_e t
                  where s.student_id = tests.id('alice') and s.status = 'active'), '1E: renewal while active adds to the current end');
update t_e set expires_at = (select expires_at from public.subscriptions where student_id = tests.id('alice') and status = 'active');
select tests.login('admin', 'aal2');
set role authenticated;
select public.admin_sub_extend((select id from public.subscriptions where student_id = tests.id('alice') and status = 'active'), 5, '');
select public.admin_sub_suspend((select id from public.subscriptions where student_id = tests.id('alice') and status = 'active'), 'check');
reset role;
select tests.ok((select s.expires_at = t.expires_at + interval '5 days' from public.subscriptions s, t_e t
                  where s.student_id = tests.id('alice') and s.status = 'suspended'), '1E: extension adds days to the end');
select tests.ok(private.access_state(tests.id('alice')) = 'suspended', 'suspension: access suspended');
update t_e set expires_at = (select expires_at from public.subscriptions where student_id = tests.id('alice') and status = 'suspended');
select tests.login('admin', 'aal2');
set role authenticated;
select public.admin_sub_activate((select id from public.subscriptions where student_id = tests.id('alice') and status = 'suspended'), 7, '');
reset role;
select tests.ok((select s.expires_at = t.expires_at from public.subscriptions s, t_e t
                  where s.student_id = tests.id('alice') and s.status = 'active'), '1E: activating a suspended subscription resumes its remaining time');

-- ---------------------------------------------------------------- 11. owner grants a supervisor exactly two keys
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_staff_permissions(tests.id('sup'), array['subscriptions.view','subscriptions.renew'], '{}');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.subscriptions') >= 2, 'grant: supervisor now sees subscriptions');
select public.admin_sub_extend((select id from public.subscriptions where student_id = tests.id('alice') and status = 'active'), 1, '');
select tests.throws(format($q$select public.admin_sub_suspend(%L, '')$q$, (select id from public.subscriptions where student_id = tests.id('alice') and status = 'active')), 'forbidden', 'grant: renew does not imply suspend');
select tests.ok(tests.count('select * from public.profiles') = 1, 'grant: subscriptions.view does not reveal account cards');
reset role;
select tests.ok((select count(*) from public.audit_log where action = 'sub.extend' and actor_id = tests.id('sup')) = 1, 'audit: names the supervisor who extended');

-- deny a default key of the admin, then deactivate the admin entirely
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_staff_permissions(tests.id('admin'), '{}', array['subscriptions.renew']);
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_sub_renew(%L, 30, '')$q$, (select id from public.subscriptions where student_id = tests.id('alice') and status = 'active')), 'forbidden', 'deny: a denied default key is refused');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_staff_active(tests.id('admin'), false);
select tests.throws($$select public.admin_staff_active(tests.id('owner'), false)$$, 'state', 'staff: the owner cannot be deactivated');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.profiles') = 1, 'deactivated staff: loses all access at once');
select tests.throws(format($q$select public.admin_open_student(%L)$q$, tests.id('alice')), 'forbidden', 'deactivated staff: functions refused');
reset role;

-- ---------------------------------------------------------------- 12. account suspension
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_suspend_student(tests.id('alice'), 'review');
reset role;
select tests.ok(private.access_state(tests.id('alice')) = 'suspended', 'suspension: suspended account has no content access');
select tests.ok((select count(*) from tests.notes where owner = tests.id('alice')) = 1, 'suspension: nothing deleted');
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_reactivate_student(tests.id('alice'));
reset role;
select tests.ok(private.access_state(tests.id('alice')) = 'active', 'suspension: reactivation restores access');

-- ---------------------------------------------------------------- 13. server-created student (D-03 attribution)
set role service_role;
select tests.throws(format($q$select public.svc_register_student(%L, %L, 'Carol', null, null, null)$q$, tests.id('sup'), tests.id('carol')), 'forbidden', 'svc: supervisor without users.create cannot add students');
select public.svc_register_student(tests.id('owner'), tests.id('carol'), 'Carol C.', '970 599-000002', tests.id('sup'), 14);
select tests.throws(format($q$select public.svc_register_student(%L, %L, 'Carol', null, null, null)$q$, tests.id('owner'), tests.id('carol')), 'state', 'svc: attribution cannot be overwritten');
reset role;
select tests.ok((select created_by from public.profiles where id = tests.id('carol')) = tests.id('owner'), 'attribution: creator recorded');
select tests.ok((select whatsapp from public.profiles where id = tests.id('carol')) = '+970599000002', 'attribution: phone normalised');
select tests.ok(private.access_state(tests.id('carol')) = 'active', 'attribution: activated on creation');

-- ---------------------------------------------------------------- 14. audit log is append-only, for everyone
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.audit_log') > 10, 'audit: owner reads the log');
select tests.throws($$update public.audit_log set action = 'x'$$, 'permission denied', 'audit: owner cannot edit');
select tests.throws($$delete from public.audit_log$$, 'permission denied', 'audit: owner cannot delete');
reset role;
select tests.throws($$update public.audit_log set action = 'x'$$, 'append-only', 'audit: even the database owner cannot edit');
select tests.throws($$delete from public.audit_log$$, 'append-only', 'audit: even the database owner cannot delete');
select tests.throws($$delete from public.subscription_events$$, 'append-only', 'history: subscription events cannot be deleted');
select tests.throws(format($q$delete from auth.users where id = %L$q$, tests.id('bob')), 'foreign key', 'retention: an account with data cannot be deleted by cascade');

-- ---------------------------------------------------------------- 15. catalog checks
select tests.ok(not exists (
  select 1 from pg_tables where schemaname = 'public' and not rowsecurity), 'catalog: RLS on for every public table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename = 'student_preferences'
     and (coalesce(qual, '') || coalesce(with_check, '')) like '%has_perm%'), 'catalog: no staff policy on student preferences');
-- Phase 3A (Q-4 a): a student may delete her OWN academic rows (policy owner + write, tested in
-- academic_3a.test.sql; Phase 3B-1 adds the timetable and the lectures, academic_3b1.test.sql; Phase 3B-2
-- adds tasks, exams, personal events and recurrence series, academic_3b2.test.sql; Phase 4A adds focus settings and
-- study sessions, academic_4a.test.sql — their pauses are deleted only with their session; Phase 4B adds semester goals,
-- weekly plans and plan items, academic_4b.test.sql; Phase 5A adds grading systems, course results, grade
-- components, GPA targets and grade scenarios, academic_5a.test.sql).
-- Every other table stays without DELETE, and TRUNCATE is never granted.
select tests.ok(not exists (
  select 1 from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon','authenticated')
     and (privilege_type = 'TRUNCATE'
          or (privilege_type = 'DELETE' and table_name not in ('specializations','semesters','courses','timetable_entries','lectures',
                                                                     'tasks','exams','calendar_events','recurrence_series',
                                                                     'focus_settings','study_sessions',
                                                                     'semester_goals','weekly_plans','plan_items',
                                                                     'grading_systems','course_results','grade_components','gpa_targets','grade_scenarios',
                                                                     'insight_settings','insight_responses',
                                                                     'library_folders','files','file_links','public_library_saves',
                                                                     'flashcard_decks','flashcards','card_reviews','review_settings',
                                                                     'practice_questions','practice_attempts','attempt_answers',
                                                                     'notification_settings','notification_states','reminders',
                                                                     'quick_notes','user_templates','personal_space','file_texts','ai_summaries','ai_conversations','ai_messages','study_rhythm','lecture_reviews','study_guides','mock_exams','mind_maps','notebook_pages','uni_links','ai_feedback','lecture_transcripts')))), 'catalog: API roles hold no DELETE/TRUNCATE (except own academic rows)');
select tests.ok(not exists (
  select 1 from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'anon'), 'catalog: anon holds no table rights');

-- ---------------------------------------------------------------- summary
select format('PASS: %s assertions', count(*)) as result from tests.log;
