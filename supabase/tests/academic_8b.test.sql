-- =============================================================================
-- Phase 8B — the ideas box (quick_notes) and the student's own templates (user_templates)
-- (plan docs/phase8-plan.md §8B, Q-61, Q-62). Runs right after academic_8a.test.sql.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. the ideas box (Q-61 a)
select tests.login('dana');
set role authenticated;
insert into public.quick_notes (body) values ('Ask about the lab report format');
insert into public.quick_notes (body) values ('Idea: group study on Thursday');
select tests.ok(tests.count('select * from public.quick_notes') = 2 and (select bool_and(owner = auth.uid() and task_id is null) from public.quick_notes),
  'ideas: Dana writes two (owner from the session)');
select tests.throws($$insert into public.quick_notes (body) values ('   ')$$, 'check constraint', 'ideas: not empty');
select tests.throws($$insert into public.quick_notes (body) values (repeat('x', 2001))$$, 'check constraint', 'ideas: 2000 characters at most');
select tests.throws(format($q$insert into public.quick_notes (owner, body) values (%L, 'forged')$q$, tests.id('eli')), 'permission denied', 'ideas: the owner is never written');
-- turned into a task: the task is linked; deleting the task keeps the idea
insert into public.tasks (title, time_zone) values ('Ask about the lab report format', 'Asia/Hebron');
reset role;
insert into tests.ids select 'n8b_task', id from public.tasks where owner = tests.id('dana') and title = 'Ask about the lab report format';
insert into tests.ids select 'idea1', id from public.quick_notes where owner = tests.id('dana') and body like 'Ask about%';
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format('update public.quick_notes set task_id = %L where id = %L', tests.id('n8b_task'), tests.id('idea1'))) = 1, 'ideas: turned into a task (linked)');
select tests.ok(tests.affected(format('delete from public.tasks where id = %L', tests.id('n8b_task'))) = 1, 'ideas: the task is deleted (step)');
select tests.ok((select task_id is null from public.quick_notes where id = tests.id('idea1')), 'ideas: deleting the task keeps the idea, without the link');
reset role;

-- ---------------------------------------------------------------- 2. her own templates (Q-62 a)
select tests.login('dana');
set role authenticated;
insert into public.user_templates (name, items) values ('My week', format('[{"day":0,"title":"Circuits revision","minutes":60,"course":"%s"},{"day":3,"title":"Lab prep","minutes":45,"course":null},{"day":5,"title":"Read ahead","minutes":30}]', tests.id('dana_course'))::jsonb);
select tests.ok((select owner = auth.uid() and kind = 'week' and jsonb_array_length(items) = 3 from public.user_templates), 'templates: Dana saves her week as a template');
select tests.throws($$insert into public.user_templates (name, items) values ('My week', '[{"day":1,"title":"x","minutes":30}]')$$, 'user_templates_name_unique', 'templates: names differ');
select tests.throws($$insert into public.user_templates (name, items) values ('Empty', '[]')$$, 'check constraint', 'templates: at least one item');
select tests.throws($$insert into public.user_templates (name, items) values ('Bad day', '[{"day":7,"title":"x","minutes":30}]')$$, 'check constraint', 'templates: a day of the week is 0–6');
select tests.throws($$insert into public.user_templates (name, items) values ('Bad minutes', '[{"day":1,"title":"x","minutes":3}]')$$, 'check constraint', 'templates: minutes 5–720');
select tests.throws($$insert into public.user_templates (name, items) values ('No title', '[{"day":1,"title":" ","minutes":30}]')$$, 'check constraint', 'templates: every item has a title');
select tests.throws($$insert into public.user_templates (name, items) values ('Bad course', '[{"day":1,"title":"x","minutes":30,"course":"nope"}]')$$, 'check constraint', 'templates: a course is an id or null');
select tests.throws($$insert into public.user_templates (name, kind, items) values ('Other', 'month', '[{"day":1,"title":"x","minutes":30}]')$$, 'check constraint', 'templates: weekly plans only');
select tests.throws($$update public.user_templates set kind = 'week'$$, 'permission denied', 'templates: the kind is never rewritten');
update public.user_templates set name = 'My usual week';
select tests.ok((select name = 'My usual week' from public.user_templates), 'templates: renamed');
reset role;

-- ---------------------------------------------------------------- 3. isolation (§42), staff, anon
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.quick_notes') + tests.count('select * from public.user_templates') = 0, 'isolation 8B: Eli sees none of Dana''s ideas or templates');
select tests.ok(tests.affected('update public.quick_notes set body = $$x$$') + tests.affected('delete from public.quick_notes')
  + tests.affected('update public.user_templates set name = $$x$$') + tests.affected('delete from public.user_templates') = 0, 'isolation 8B: Eli cannot change or delete them');
insert into public.tasks (title, time_zone) values ('Eli task', 'Asia/Hebron');
select tests.throws(format($q$insert into public.quick_notes (body, task_id) values ('x', %L)$q$, tests.id('dana_task')), 'foreign key', 'isolation 8B: Eli cannot link his idea to Dana''s task');
delete from public.tasks where title = 'Eli task';
reset role;
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.throws($$insert into public.quick_notes (body) values ('x')$$, 'row-level security', 'gate 8B: a suspended student cannot write');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select * from public.quick_notes$$, 'permission denied', 'anon 8B: no access');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.quick_notes') + tests.count('select * from public.user_templates') = 0, 'privacy 8B: the owner at AAL2 sees nothing');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.quick_notes') + tests.count('select * from public.user_templates') = 0, 'privacy 8B: a supervisor sees nothing');
reset role;

-- ---------------------------------------------------------------- 4. read-only and locked (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_8b: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.quick_notes') = 2 and tests.count('select * from public.user_templates') = 1, 'D-04 8B: read-only reads them');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.quick_notes') = 0, '13L/D-04 8B: suspended hides them');
reset role;
select tests.ok((select count(*) from public.quick_notes where owner = tests.id('dana')) = 2, '13L/D-04 8B: suspended deletes nothing');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
delete from public.quick_notes;
delete from public.user_templates;
reset role;

-- ---------------------------------------------------------------- 5. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('quick_notes','user_templates')) = 8, 'catalog 8B: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('quick_notes','user_templates')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 8B: every policy is owner + content gate, none mentions staff');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public'
  and table_name in ('quick_notes','user_templates') and grantee = 'anon'), 'catalog 8B: anon holds no rights');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE')
  and table_name in ('quick_notes','user_templates') and column_name in ('owner','id','created_at','updated_at')), 'catalog 8B: owners, ids and times are never writable');

select format('PASS: %s assertions', count(*)) as result from tests.log;
