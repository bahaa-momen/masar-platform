-- =============================================================================
-- Phase 13E — production hardening: fixed search_path everywhere, the client error log. Runs before security_12a.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. search_path
select tests.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prokind in ('f', 'p')
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')),
  '13E search_path: every function of ours (not only SECURITY DEFINER) pins its search_path');

-- ---------------------------------------------------------------- 2. the visitor writes a line
select tests.logout();
set role anon;
select public.log_client_error('public', '/pricing', 'TypeError: x is undefined', '0.62.0-13e');
select tests.throws($$select count(*) from public.client_errors$$, 'permission denied', '13E log: a visitor cannot read the log');
select tests.throws($$insert into public.client_errors (area, message) values ('public', 'hand')$$, 'permission denied', '13E log: a visitor cannot write a line by hand');
reset role;
select tests.ok((select count(*) from public.client_errors where message = 'TypeError: x is undefined' and user_id is null and area = 'public' and page = '/pricing') = 1,
  '13E log: the visitor''s line is kept without an account');

-- ---------------------------------------------------------------- 3. the student: ids cut, sizes capped, unknown area
select tests.login('dana');
set role authenticated;
select public.log_client_error('student', '/app/courses/3f9a1c2e-1111-2222-3333-444455556666/lectures', 'boom', 'v');
select public.log_client_error('weird', '/APP/Settings?x=<script>', repeat('m', 500), repeat('v', 99));
select tests.throws($$select count(*) from public.client_errors$$, 'permission denied', '13E log: a student cannot read the log (not even her own lines)');
select tests.throws($$select public.admin_client_errors()$$, '', '13E log: a student cannot open the owner''s view');
reset role;
select tests.ok((select page from public.client_errors where message = 'boom') = '/app/courses/_id/lectures', '13E log: ids never reach the page column');
select tests.ok((select user_id from public.client_errors where message = 'boom') = tests.id('dana'), '13E log: the line knows the account (for the per-account limit)');
select tests.ok(exists (select 1 from public.client_errors where area = 'other' and page = '/app/settingsxscript' and char_length(message) = 300 and char_length(app_version) = 40),
  '13E log: unknown area becomes other, the page keeps only safe characters, message and version are capped');

-- ---------------------------------------------------------------- 4. rate limits
set role authenticated;
select public.log_client_error('student', '/app', 'flood', 'v') from generate_series(1, 40);
reset role;
select tests.ok((select count(*) from public.client_errors where user_id = tests.id('dana')) = 30, '13E log: at most 30 lines per account per hour');
select tests.logout();
insert into public.client_errors (area, message) select 'public', 'bulk' from generate_series(1, 300);
set role anon;
select public.log_client_error('public', '/', 'after the cap', '');
reset role;
select tests.ok(not exists (select 1 from public.client_errors where message = 'after the cap'), '13E log: at most 300 lines per hour overall');

-- ---------------------------------------------------------------- 5. the owner's view
select tests.login('owner', 'aal1');
set role authenticated;
select tests.throws($$select public.admin_client_errors()$$, '', '13E log: the owner''s view needs the two-step sign-in');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
create temp table t13e (v jsonb);
insert into t13e select public.admin_client_errors();
reset role;
select tests.ok((select (v->>'week')::int from t13e) = (select count(*) from public.client_errors), '13E log: the owner sees the week''s count');
select tests.ok((select bool_and(g ? 'message' and g ? 'n' and g ? 'users' and not g ? 'user_id') from t13e, jsonb_array_elements(v->'groups') g),
  '13E log: grouped by message, with counts, never an account id');
select tests.ok((select (g->>'n')::int from t13e, jsonb_array_elements(v->'groups') g where g->>'message' = 'flood') = 28,
  '13E log: a repeated error is one group with its count');
select tests.logout();

-- ---------------------------------------------------------------- 6. expiry after 30 days
update public.client_errors set at = now() - interval '31 days' where message = 'bulk';
select tests.ok(private.client_errors_expire() = 300, '13E log: lines older than 30 days are removed');
select tests.ok(not exists (select 1 from public.client_errors where message = 'bulk'), '13E log: and they are gone');
select tests.ok(exists (select 1 from public.client_errors where message = 'boom'), '13E log: newer lines stay');
set role authenticated;
select tests.throws($$select private.client_errors_expire()$$, 'permission denied', '13E log: only the server runs the expiry');
reset role;
delete from public.client_errors;
