-- =============================================================================
-- Phase 12A — cross-cutting security sweep. Runs LAST, after every other test
-- file, so the tables hold rows from dozens of test students and staff.
--   1. Catalog: RLS on every public table; every SECURITY DEFINER function pins
--      its search_path; the visitor (anon) can call only an allowlist.
--   2. Student sweep: every test student, in every table that carries an owner
--      column, sees ZERO rows that belong to someone else.
--   3. Staff sweep: owner, admin and supervisor see ZERO academic rows of any
--      student (only the administrative tables listed below).
--   4. Files: a student cannot see another student's library or ticket files;
--      staff cannot see any student's library files.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- helpers
-- Rows in owner-tables that do NOT belong to p_me, as the current role.
-- -1 = the role has no SELECT on the table at all (functions only).
create or replace function tests.foreign_rows(p_me uuid) returns table(tbl text, n bigint)
language plpgsql as $$
declare r record; c bigint;
begin
  for r in select c.relname, a.attname
             from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
             join pg_attribute a on a.attrelid = c.oid
            where ns.nspname = 'public' and c.relkind = 'r' and not a.attisdropped
              and a.attname in ('owner', 'user_id', 'student_id')
            order by 1 loop
    begin
      execute format('select count(*) from public.%I where %I is distinct from $1', r.relname, r.attname) into c using p_me;
    exception when insufficient_privilege then c := -1;
    end;
    if c > 0 then tbl := r.relname; n := c; return next; end if;
  end loop;
end $$;
grant execute on function tests.foreign_rows(uuid) to authenticated;

-- Administrative tables staff may read by permission (never academic content).
drop table if exists tests.staff_tables;
create table tests.staff_tables (t text primary key);
grant select on tests.staff_tables to authenticated;
insert into tests.staff_tables values
  ('subscriptions'), ('coupon_redemptions'), ('launch_holders'), ('invite_codes'), ('staff_members'),
  ('staff_permissions'), ('deletion_requests'), ('exceptional_access'), ('support_tickets'),
  ('ticket_attachments'), ('feedback'), ('storage_quota_overrides'), ('ai_cap_overrides'),
  ('payment_requests'); -- 13K: payment requests are administrative (a plan, an amount, a receipt), not academic content

-- ---------------------------------------------------------------- 0. seed
-- Earlier files clean up some tables; give one student ("dana") rows in them so the sweep is not empty there.
select tests.login('dana');
insert into public.quick_notes (owner, body) values (tests.id('dana'), 's12a note');
insert into public.personal_space (owner) values (tests.id('dana')) on conflict do nothing;
insert into public.ai_conversations (owner, title) values (tests.id('dana'), 's12a');
insert into public.ai_messages (owner, conversation_id, role, body)
  select tests.id('dana'), id, 'user', 's12a' from public.ai_conversations where title = 's12a' and owner = tests.id('dana');
insert into public.reminders (owner, remind_at, note) values (tests.id('dana'), now() + interval '1 day', 's12a');
insert into public.support_tickets (student_id, category_id, subject)
  select tests.id('dana'), id, 's12a ticket' from public.ticket_categories limit 1;
insert into public.feedback (student_id, type, body) values (tests.id('dana'), 'suggestion', 's12a idea');
select tests.logout();

-- ---------------------------------------------------------------- 1. catalog
select tests.ok(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity), '12A catalog: RLS is on for every public table');

select tests.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')), '12A catalog: every SECURITY DEFINER function pins its search_path');

-- Visitor-callable functions (not trigger functions, not extension functions such as pgcrypto).
select tests.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private')
     and has_function_privilege('anon', p.oid, 'execute')
     and p.prorettype <> 'trigger'::regtype
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
     and p.proname not in ('contact_channels', 'launch_offer', 'public_pricing', 'public_reviews', 'log_client_error', 'local_minute', 'scrub_json', 'verse_sections_ok', 'lib_audit_row')),
  '12A catalog: a visitor can call only the public reads (contact, launch offer, pricing, reviews), the error log and pure helpers');

select tests.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prosecdef
     and has_function_privilege('anon', p.oid, 'execute')
     and p.prorettype <> 'trigger'::regtype
     and p.proname not in ('contact_channels', 'launch_offer', 'public_pricing', 'public_reviews', 'log_client_error')),
  '12A catalog: no other SECURITY DEFINER function is open to visitors');

select tests.ok((select bool_and(not public) from storage.buckets), '12A catalog: every storage bucket is private (signed links only)');

-- The sweep is only meaningful when rows exist: count the owner-tables that hold at least one row
-- (each such row is "someone else's" for every other student in the sweep).
-- (Candidates first, then the count: the planner may otherwise run the count before the schema filter.)
create temp table t12_cand as
  select c.relname, a.attname
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid
   where ns.nspname = 'public' and c.relkind = 'r' and a.attname in ('owner', 'user_id', 'student_id') and not a.attisdropped;
create temp table t12_cover (t text);
do $$
declare r record; c bigint;
begin
  for r in select relname, attname from t12_cand loop
    execute format('select count(%I) from public.%I', r.attname, r.relname) into c;
    if c > 0 then insert into t12_cover values (r.relname); end if;
  end loop;
end $$;
select tests.ok((select count(*) from t12_cover) >= 45, format('12A sweep coverage: %s owner-tables hold rows', (select count(*) from t12_cover)));

-- ---------------------------------------------------------------- 2. student sweep
create temp table t12_students as
  select u.id, u.email from auth.users u
   where u.email like '%@test.local'
     and not exists (select 1 from public.staff_members s where s.user_id = u.id);
grant select on t12_students to authenticated;
create temp table t12_leaks (who text, tbl text, n bigint);
grant insert, select on t12_leaks to authenticated;

do $$
declare s record;
begin
  for s in select id, email from t12_students order by email loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', s.id, 'role', 'authenticated', 'aal', 'aal1')::text, false);
    set local role authenticated;
    insert into t12_leaks select s.email, f.tbl, f.n from tests.foreign_rows(s.id) f;
    reset role;
  end loop;
end $$;
select tests.logout();
select tests.ok((select count(*) from t12_students) >= 20, format('12A student sweep: %s test students checked', (select count(*) from t12_students)));
select tests.ok(not exists (select 1 from t12_leaks),
  '12A student sweep: no student sees a single row of another person, in any table — ' ||
  coalesce((select string_agg(distinct who || ':' || tbl, ', ') from t12_leaks), 'none'));

-- ---------------------------------------------------------------- 3. staff sweep
truncate t12_leaks;
do $$
declare s record;
begin
  for s in select m.user_id as id, u.email from public.staff_members m join auth.users u on u.id = m.user_id where m.active loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', s.id, 'role', 'authenticated', 'aal', 'aal2')::text, false);
    set local role authenticated;
    insert into t12_leaks select s.email, f.tbl, f.n from tests.foreign_rows(s.id) f
      where f.tbl not in (select t from tests.staff_tables);
    reset role;
  end loop;
end $$;
select tests.logout();
select tests.ok((select count(*) from public.staff_members where active) >= 3, '12A staff sweep: owner, admin and supervisor checked (strong sign-in)');
select tests.ok(not exists (select 1 from t12_leaks),
  '12A staff sweep: the team sees no academic content of any student — ' ||
  coalesce((select string_agg(distinct who || ':' || tbl, ', ') from t12_leaks), 'none'));

-- ---------------------------------------------------------------- 4. files
insert into storage.objects (bucket_id, name) values
  ('library', tests.id('alice')::text || '/s12a-alice.pdf'),
  ('library', tests.id('dana')::text   || '/s12a-dana.pdf'),
  ('tickets', tests.id('alice')::text || '/s12a-ticket.png'),
  ('avatars', tests.id('alice')::text || '.webp');

select tests.login('dana');
set role authenticated;
select tests.ok(tests.count($q$select 1 from storage.objects where bucket_id = 'library' and name like '$q$ || tests.id('alice')::text || $q$/%'$q$) = 0, '12A files: a student cannot see another student''s library file');
select tests.ok(tests.count($q$select 1 from storage.objects where bucket_id = 'tickets' and name not like '$q$ || tests.id('dana')::text || $q$/%'$q$) = 0, '12A files: a student cannot see another student''s ticket attachment');
select tests.ok(tests.count($q$select 1 from storage.objects where bucket_id = 'avatars' and name like '$q$ || tests.id('alice')::text || $q$%'$q$) = 0, '12A files: a student cannot see another student''s photo');
select tests.ok(tests.affected($q$update storage.objects set name = name || 'x' where bucket_id = 'library' and name like '$q$ || tests.id('alice')::text || $q$/%'$q$) = 0, '12A files: a student cannot rename another student''s file');
select tests.ok(tests.affected($q$delete from storage.objects where bucket_id = 'library' and name like '$q$ || tests.id('alice')::text || $q$/%'$q$) = 0, '12A files: a student cannot delete another student''s file');
select tests.throws($q$insert into storage.objects (bucket_id, name) values ('library', '$q$ || tests.id('alice')::text || $q$/planted.pdf')$q$, 'row-level security', '12A files: a student cannot upload into another student''s folder');
select tests.ok(tests.count($q$select 1 from storage.objects where bucket_id = 'library' and name like '$q$ || tests.id('dana')::text || $q$/%'$q$) >= 1, '12A files: the student still sees her own file');
reset role;

select tests.login('admin', 'aal2');
set role authenticated;
select tests.ok(tests.count($q$select 1 from storage.objects where bucket_id = 'library'$q$) = 0, '12A files: the team cannot see any student''s library file');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count($q$select 1 from storage.objects where bucket_id = 'library'$q$) = 0, '12A files: the owner cannot see any student''s library file either');
reset role;
select tests.logout();

-- A visitor: no rows (real Supabase grants SELECT and RLS hides everything) or no access at all (plain PostgreSQL).
create function tests.visitor_files() returns bigint language plpgsql as $$
declare c bigint;
begin
  begin select count(*) into c from storage.objects;
  exception when insufficient_privilege then c := 0;
  end;
  return c;
end $$;
grant execute on function tests.visitor_files() to anon;
set role anon;
select tests.ok(tests.visitor_files() = 0, '12A files: a visitor sees no file at all');
reset role;

delete from storage.objects where name like '%s12a-%' or name = tests.id('alice')::text || '.webp';

select format('PASS: %s assertions', count(*)) as result from tests.log;
