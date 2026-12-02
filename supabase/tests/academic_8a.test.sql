-- =============================================================================
-- Phase 8A — notification settings, read/hidden markers, reminders, announcements
-- (plan docs/phase8-plan.md §8A, Q-57 … Q-59).
-- Runs right after academic_7b.test.sql in the same database (same tests.* helpers and accounts):
-- Dana and Eli are active students, Fay is pending; the owner, an admin and a supervisor ("sup")
-- are staff (sup holds library.manage from 6C).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- Dana's own items for the reminders
select tests.login('dana');
set role authenticated;
insert into public.tasks (course_id, title, due_at, time_zone) values (tests.id('dana_course'), 'N8 task', now() + interval '1 day', 'Asia/Hebron');
insert into public.exams (course_id, kind, title, starts_at) values (tests.id('dana_course'), 'midterm', 'N8 exam', now() + interval '5 days');
insert into public.lectures (course_id, title, starts_at) values (tests.id('dana_course'), 'N8 lecture', now() + interval '2 hours');
insert into public.calendar_events (kind, title, starts_at, ends_at, time_zone) values ('personal', 'N8 event', now() + interval '3 hours', now() + interval '4 hours', 'Asia/Hebron');
reset role;
insert into tests.ids select 'n8_task', id from public.tasks where owner = tests.id('dana') and title = 'N8 task';
insert into tests.ids select 'n8_exam', id from public.exams where owner = tests.id('dana') and title = 'N8 exam';
insert into tests.ids select 'n8_lec', id from public.lectures where owner = tests.id('dana') and title = 'N8 lecture';
insert into tests.ids select 'n8_event', id from public.calendar_events where owner = tests.id('dana') and title = 'N8 event';

-- ---------------------------------------------------------------- 1. settings
select tests.login('dana');
set role authenticated;
insert into public.notification_settings (disabled, lecture_minutes, task_hours, exam_days, browser) values ('{review}', 30, 12, '{5,2}', true);
select tests.ok((select owner = auth.uid() and lecture_minutes = 30 and exam_days = '{5,2}'::smallint[] and browser from public.notification_settings),
  'settings: Dana saves hers (owner from the session)');
select tests.throws($$insert into public.notification_settings (lecture_minutes) values (10)$$, 'limit:notification_settings', 'settings: one row per student');
select tests.throws($$update public.notification_settings set disabled = '{subscription}'$$, 'check constraint', 'settings: subscription and announcements cannot be turned off');
select tests.throws($$update public.notification_settings set lecture_minutes = 2$$, 'check constraint', 'settings: lecture minutes 5–120');
select tests.throws($$update public.notification_settings set task_hours = 200$$, 'check constraint', 'settings: task hours 1–168');
select tests.throws($$update public.notification_settings set exam_days = '{3,3}'$$, 'check constraint', 'settings: exam days differ');
select tests.throws($$update public.notification_settings set exam_days = '{}'$$, 'check constraint', 'settings: at least one exam day');
select tests.throws($$update public.notification_settings set exam_days = '{1,2,3,4,5,6}'$$, 'check constraint', 'settings: five exam days at most');
select tests.throws($$update public.notification_settings set exam_days = '{31}'$$, 'check constraint', 'settings: an exam day is 1–30');
select tests.throws(format($q$insert into public.notification_settings (owner) values (%L)$q$, tests.id('eli')), 'permission denied', 'settings: the owner is never written');
reset role;

-- ---------------------------------------------------------------- 2. read / hidden markers
select tests.login('dana');
set role authenticated;
select tests.ok(public.notification_mark(array['task:abc:due:2026-11-20T10:00:00.000Z', 'review:2026-11-20'], 'read') = 2, 'markers: two keys marked read in one call');
select tests.ok((select bool_and(read_at is not null and hidden_at is null) from public.notification_states) and tests.count('select * from public.notification_states') = 2,
  'markers: stored as read, not hidden');
-- (a write and the query that checks it are separate statements: one statement sees one snapshot)
select tests.ok(public.notification_mark(array['review:2026-11-20'], 'hidden') = 1, 'markers: hide (step)');
select tests.ok((select hidden_at is not null and read_at is not null from public.notification_states where key = 'review:2026-11-20'), 'markers: hiding keeps it read');
select tests.ok(public.notification_mark(array['review:2026-11-20'], 'unread') = 1, 'markers: unread (step)');
select tests.ok((select read_at is null and hidden_at is null from public.notification_states where key = 'review:2026-11-20'), 'markers: unread clears both');
select tests.ok(public.notification_mark(array['review:2026-11-20', 'review:2026-11-20'], 'read') = 1, 'markers: the same key twice is written once');
select tests.ok(public.notification_mark('{}', 'read') = 0, 'markers: nothing to mark');
select tests.throws($$select public.notification_mark(array['x:1'], 'gone')$$, 'invalid:state', 'markers: read, unread or hidden only');
select tests.throws($$select public.notification_mark(array['bad key'], 'read')$$, 'check constraint', 'markers: keys have the fixed shape');
select tests.throws($$select public.notification_mark(array(select 'k:' || g from generate_series(1, 501) g), 'read')$$, 'invalid:keys', 'markers: 500 keys per call at most');
select tests.throws($$update public.notification_states set key = 'other:1'$$, 'permission denied', 'markers: a key is never rewritten');
reset role;
-- a marker older than 180 days goes when a new one is written; a recent one stays
-- (triggers off for this one backdating update: the shared trigger would set updated_at to now)
set session_replication_role = replica;
update public.notification_states set updated_at = now() - interval '200 days' where owner = tests.id('dana') and key like 'task:%';
set session_replication_role = origin;
select tests.login('dana');
set role authenticated;
select public.notification_mark(array['plan:2026-11-14'], 'read');
select tests.ok(tests.count($$select * from public.notification_states where key like 'task:%'$$) = 0
  and tests.count($$select * from public.notification_states where key in ('review:2026-11-20', 'plan:2026-11-14')$$) = 2, 'markers: old markers are pruned, recent ones kept');
reset role;

-- ---------------------------------------------------------------- 3. reminders
select tests.login('dana');
set role authenticated;
insert into public.reminders (task_id, remind_at) values (tests.id('n8_task'), now() + interval '12 hours');
insert into public.reminders (exam_id, remind_at, note) values (tests.id('n8_exam'), now() + interval '2 days', 'Bring the calculator');
insert into public.reminders (lecture_id, remind_at) values (tests.id('n8_lec'), now() + interval '1 hour');
insert into public.reminders (event_id, remind_at) values (tests.id('n8_event'), now() + interval '2 hours');
insert into public.reminders (remind_at, note) values (now() + interval '3 days', 'Study chapter 4');
select tests.ok(tests.count('select * from public.reminders') = 5 and (select bool_and(owner = auth.uid()) from public.reminders),
  'reminders: on a task, an exam, a lecture, an event, and a free one');
select tests.throws($$insert into public.reminders (remind_at) values (now() + interval '1 day')$$, 'reminders_note', 'reminders: a free reminder needs its note');
select tests.throws(format($q$insert into public.reminders (task_id, exam_id, remind_at) values (%L, %L, now() + interval '1 day')$q$, tests.id('n8_task'), tests.id('n8_exam')),
  'reminders_one_target', 'reminders: on one item at most');
select tests.throws($$insert into public.reminders (remind_at, note) values (now() - interval '2 days', 'late')$$, 'invalid:remind_at', 'reminders: not in the past');
select tests.throws($$insert into public.reminders (remind_at, note) values (now() + interval '3 years', 'far')$$, 'invalid:remind_at', 'reminders: two years ahead at most');
select tests.throws($$insert into public.reminders (remind_at, note) values (now() + interval '1 day', repeat('n', 501))$$, 'check constraint', 'reminders: note 500 characters at most');
update public.reminders set remind_at = now() + interval '6 hours', note = 'Earlier' where task_id = tests.id('n8_task');
select tests.ok((select note = 'Earlier' from public.reminders where task_id = tests.id('n8_task')), 'reminders: time and note can be changed');
select tests.throws(format($q$update public.reminders set task_id = %L where note = 'Study chapter 4'$q$, tests.id('n8_task')), 'permission denied', 'reminders: the item is never changed afterwards');
reset role;

-- ---------------------------------------------------------------- 4. isolation (§42), staff, anon
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.notification_settings') + tests.count('select * from public.notification_states') + tests.count('select * from public.reminders') = 0,
  'isolation 8A: Eli sees none of Dana''s settings, markers or reminders');
select tests.ok(tests.affected('update public.reminders set note = $$x$$') + tests.affected('delete from public.reminders')
  + tests.affected('update public.notification_settings set browser = false') + tests.affected('delete from public.notification_states') = 0,
  'isolation 8A: Eli cannot change or delete them');
select tests.throws(format($q$insert into public.reminders (task_id, remind_at) values (%L, now() + interval '1 day')$q$, tests.id('n8_task')),
  'foreign key', 'isolation 8A: Eli cannot put a reminder on Dana''s task');
select tests.throws(format($q$insert into public.reminders (lecture_id, remind_at) values (%L, now() + interval '1 day')$q$, tests.id('n8_lec')),
  'foreign key', 'isolation 8A: nor on her lecture');
select tests.ok(public.notification_mark(array['review:2026-11-20'], 'read') = 1, 'isolation 8A: Eli marks the same key (step)');
select tests.ok(tests.count('select * from public.notification_states') = 1, 'isolation 8A: the same key for Eli is his own marker');
delete from public.notification_states;
reset role;
select tests.ok((select read_at is not null from public.notification_states where owner = tests.id('dana') and key = 'review:2026-11-20'), 'isolation 8A: Dana''s marker is untouched');
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.throws($$insert into public.reminders (remind_at, note) values (now() + interval '1 day', 'x')$$, 'row-level security', 'gate 8A: a suspended student cannot write');
select tests.throws($$select public.notification_mark(array['review:1'], 'read')$$, 'row-level security', 'gate 8A: nor mark');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select * from public.reminders$$, 'permission denied', 'anon 8A: no access to reminders');
select tests.throws($$select * from public.announcements$$, 'permission denied', 'anon 8A: nor to announcements');
select tests.throws($$select public.my_notice_days()$$, 'permission denied', 'anon 8A: nor to the reminder days');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.reminders') + tests.count('select * from public.notification_states') + tests.count('select * from public.notification_settings') = 0,
  'privacy 8A: the owner at AAL2 sees nothing');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.reminders') + tests.count('select * from public.notification_settings') = 0, 'privacy 8A: a supervisor sees nothing');
reset role;

-- ---------------------------------------------------------------- 5. the reminder days
select tests.login('dana');
set role authenticated;
select tests.ok(public.my_notice_days() = array[7,3,1], 'my_notice_days: the student reads the owner''s reminder days');
select tests.ok(tests.count('select * from public.platform_settings') = 0, 'my_notice_days: and no other setting');
reset role;

-- ---------------------------------------------------------------- 6. announcements (Q-59 a)
select tests.ok('announcements.manage' = any (private.perms_of(tests.id('owner'))), 'Q-59: the owner holds announcements.manage');
select tests.ok(not ('announcements.manage' = any (private.perms_of(tests.id('sup')))) and not ('announcements.manage' = any (private.perms_of(tests.id('admin')))),
  'Q-59: admins and supervisors do not, until granted');
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_announcement_save(null, 't', '', null, null, null)$$, 'forbidden', 'Q-59: without the permission nothing can be published');
reset role;
select tests.login('dana');
set role authenticated;
select tests.throws($$select public.admin_announcement_save(null, 't', '', null, null, null)$$, 'mfa_required', 'Q-59: a student cannot publish');
select tests.throws($$insert into public.announcements (title) values ('forged')$$, 'permission denied', 'Q-59: nobody writes the table directly');
reset role;
select tests.login('owner', 'aal1');
set role authenticated;
select tests.throws($$select public.admin_announcement_save(null, 't', '', null, null, null)$$, 'mfa_required', 'D-09: only with two-step verification');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_announcement_save(null, 'Exams week', 'The library opens late this week.', 'https://example.org/info', null, now() + interval '7 days');
select public.admin_announcement_save(null, 'Later', 'Starts tomorrow', null, now() + interval '1 day', null);
select tests.throws($$select public.admin_announcement_save(null, '  ', '', null, null, null)$$, 'invalid:title', 'announcement: a title is required');
select tests.throws($$select public.admin_announcement_save(null, 't', '', 'javascript:alert(1)', null, null)$$, 'invalid:link', 'announcement: https links only');
select tests.throws($$select public.admin_announcement_save(null, 't', '', 'http://example.org', null, null)$$, 'invalid:link', 'announcement: not http');
select tests.throws($$select public.admin_announcement_save(null, 't', '', null, null, now() - interval '1 hour')$$, 'invalid:ends', 'announcement: the end is in the future');
select tests.throws($$select public.admin_announcement_save(null, 't', '', null, now() + interval '2 days', now() + interval '1 day')$$, 'invalid:ends', 'announcement: the end is after the start');
select tests.throws($$select public.admin_announcement_save(null, 't', repeat('b', 2001), null, null, null)$$, 'invalid:body', 'announcement: body 2000 characters at most');
select tests.ok(tests.count('select id from public.announcements') = 2, 'announcement: staff with the permission see all of them, the later one too');
reset role;
insert into tests.ids select 'ann_now', id from public.announcements where title = 'Exams week';
insert into tests.ids select 'ann_later', id from public.announcements where title = 'Later';
select tests.ok((select count(*) from public.audit_log where action = 'announcement.create' and target_kind = 'announcement' and actor_id = tests.id('owner')) = 2,
  'audit: both announcements logged with the owner as actor');

select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.announcements') = 1 and (select title = 'Exams week' from public.announcements where id is not null),
  'students: Dana reads the running one, not the later one');
select tests.throws('select created_by from public.announcements', 'permission denied', 'students: who wrote it is not readable');
select tests.throws('update public.announcements set title = $$x$$', 'permission denied', 'students: cannot change an announcement');
reset role;
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select id from public.announcements') = 1, 'students: every subscriber reads it');
reset role;
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.ok(tests.count('select id from public.announcements') = 0, 'gate 8A: a suspended student reads none');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');

-- edit and stop; the owner grants the permission to the supervisor
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_announcement_save(tests.id('ann_now'), 'Exams week (updated)', 'The library opens late.', null, null, now() + interval '5 days');
select public.admin_staff_permissions(tests.id('sup'), array['library.manage', 'announcements.manage'], '{}');
reset role;
select tests.ok((select before ->> 'title' = 'Exams week' and after ->> 'title' = 'Exams week (updated)' and after ->> 'link_url' is null
  from public.audit_log where action = 'announcement.update' and target_id = tests.id('ann_now')::text), 'audit: the edit keeps the values before and after');
select tests.ok('announcements.manage' = any (private.perms_of(tests.id('sup'))), 'Q-59: the owner grants it to the supervisor');
select tests.login('sup', 'aal2');
set role authenticated;
select public.admin_announcement_stop(tests.id('ann_now'));
select tests.throws(format('select public.admin_announcement_stop(%L)', tests.id('ann_now')), 'state', 'announcement: stopped once');
select tests.throws(format($q$select public.admin_announcement_save(%L, 'again', '', null, null, null)$q$, tests.id('ann_now')), 'state', 'announcement: a stopped one cannot run again');
select tests.throws(format($q$select public.admin_announcement_save(%L, 'x', '', null, null, null)$q$, gen_random_uuid()), 'not_found', 'announcement: unknown id');
reset role;
select tests.ok((select count(*) from public.audit_log where action = 'announcement.stop' and actor_id = tests.id('sup')) = 1, 'audit: the stop names the supervisor');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.announcements') = 0, 'students: a stopped announcement is no longer read');
reset role;

-- ---------------------------------------------------------------- 7. read-only and locked (D-04)
update public.announcements set starts_at = now() - interval '1 hour' where id = tests.id('ann_later');
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_8a: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.reminders') = 5 and tests.count('select * from public.notification_settings') = 1
  and tests.count('select id from public.announcements') = 1, 'D-04 8A: read-only reads reminders, settings and announcements');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.reminders') + tests.count('select id from public.announcements') = 0, '13L/D-04 8A: suspended hides them');
reset role;
select tests.ok((select count(*) from public.reminders where owner = tests.id('dana')) = 5, '13L/D-04 8A: suspended deletes nothing');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- ---------------------------------------------------------------- 8. what deletions do
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format('delete from public.tasks where id = %L', tests.id('n8_task'))) = 1, 'delete: Dana deletes the task (step)');
select tests.ok(tests.count('select * from public.reminders where task_id is not null') = 0 and tests.count('select * from public.reminders') = 4,
  'delete: a deleted task takes its reminder with it, the others stay');
delete from public.reminders;
delete from public.notification_states;
delete from public.notification_settings;
delete from public.exams where id = tests.id('n8_exam');
delete from public.lectures where id = tests.id('n8_lec');
delete from public.calendar_events where id = tests.id('n8_event');
reset role;

-- ---------------------------------------------------------------- 9. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('notification_settings','notification_states','reminders')) = 12,
  'catalog 8A: exactly 4 policies per student table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('notification_settings','notification_states','reminders')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 8A: every student policy is owner + content gate, none mentions staff');
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'announcements') = 1
  and (select cmd = 'SELECT' from pg_policies where schemaname = 'public' and tablename = 'announcements'), 'catalog 8A: announcements have one read policy, no write policy');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public'
  and table_name in ('notification_settings','notification_states','reminders','announcements') and grantee = 'anon'), 'catalog 8A: anon holds no rights');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE')
  and table_name in ('notification_settings','notification_states','reminders') and column_name in ('owner','id','created_at','updated_at')),
  'catalog 8A: owners, ids and times are never writable');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee = 'authenticated'
  and table_name = 'announcements' and privilege_type <> 'SELECT')
  and not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated'
  and table_name = 'announcements' and privilege_type <> 'SELECT'), 'catalog 8A: announcements are read-only for the API');
select tests.ok(not ('announcements.manage' = any (private.owner_only())) and 'announcements.manage' = any (private.role_grantable('admin'))
  and 'announcements.manage' = any (private.role_grantable('supervisor')) and not ('announcements.manage' = any (private.role_defaults('admin'))),
  'catalog 8A: announcements.manage is the owner''s by default and grantable to admins and supervisors');
select tests.ok((select prosecdef = false from pg_proc where proname = 'notification_mark'), 'catalog 8A: marking runs as the student (RLS applies)');

select format('PASS: %s assertions', count(*)) as result from tests.log;
