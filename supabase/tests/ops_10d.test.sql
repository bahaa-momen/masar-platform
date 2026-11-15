-- =============================================================================
-- Phase 10D — D-05 exceptional access (the owner alone, a reason, a one-hour window, every read audited)
-- and the operations dashboard (Q-85 b). Runs last, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t10d (k text primary key, v uuid);
grant all on t10d to authenticated;

-- Dana has some academic content (a course) to read
insert into public.specializations (owner, name) select tests.id('dana'), 'تخصص 10D' where not exists (select 1 from public.specializations where owner = tests.id('dana'));

select tests.ok(cardinality(private.academic_tables()) >= 40 and 'courses' = any(private.academic_tables()) and 'ai_messages' = any(private.academic_tables()),
  'D-05: every academic table (owner column) is covered, the assistant conversations included');
select tests.ok(not ('support_tickets' = any(private.academic_tables())) and not ('profiles' = any(private.academic_tables())), 'D-05: only academic tables');

-- ---------------------------------------------------------------- nobody but the owner
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.owner_access_open(%L, 'اشتباه بمخالفة الشروط')$q$, tests.id('dana')), 'forbidden', 'D-05: an admin cannot open (owner alone)');
select tests.ok(tests.count('select * from public.exceptional_access') = 0, 'D-05: an admin sees no window');
select tests.ok(tests.count('select * from public.specializations') = 0, 'D-05: no academic row policy opened to staff');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.owner_access_open(%L, 'اشتباه بمخالفة الشروط')$q$, tests.id('dana')), 'forbidden', 'D-05: a supervisor cannot open');
reset role;
select tests.login('owner');
set role authenticated;
select tests.throws(format($q$select public.owner_access_open(%L, 'اشتباه بمخالفة الشروط')$q$, tests.id('dana')), 'mfa_required', 'D-05: the owner without two-step cannot open');
reset role;
select tests.login('dana', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.owner_access_open(%L, 'اشتباه بمخالفة الشروط')$q$, tests.id('eli')), 'forbidden', 'D-05: a student cannot open');
reset role;

-- ---------------------------------------------------------------- the owner: reason, window, read, audit
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.owner_access_open(%L, 'قصير')$q$, tests.id('dana')), 'invalid:reason', 'D-05: a written reason is required (10+ letters)');
select tests.throws(format($q$select public.owner_access_open(%L, 'اشتباه بمخالفة الشروط')$q$, tests.id('owner')), 'not_found', 'D-05: staff accounts are not students');
insert into t10d select 'w1', (public.owner_access_open(tests.id('dana'), '  اشتباه بمشاركة الحساب مع آخرين  ') ->> 'id')::uuid;
select tests.ok((select reason = 'اشتباه بمشاركة الحساب مع آخرين' and expires_at <= opened_at + interval '1 hour' and expires_at > now() from public.exceptional_access where id = (select v from t10d where k = 'w1')),
  'D-05: a one-hour window with the reason (trimmed)');
select tests.ok((public.owner_student_content((select v from t10d where k = 'w1'), 'specializations') ->> 'count')::int >= 1, 'D-05: the owner reads Dana''s content through the window');
select tests.ok((public.owner_student_content((select v from t10d where k = 'w1'), 'ai_messages') ->> 'count') is not null, 'D-05: the assistant conversations too (read only)');
select tests.throws(format($q$select public.owner_student_content(%L, 'profiles')$q$, (select v from t10d where k = 'w1')), 'invalid:table', 'D-05: only academic tables');
select tests.throws(format($q$select public.owner_student_content(%L, 'courses; drop table x')$q$, (select v from t10d where k = 'w1')), 'invalid:table', 'D-05: no other text accepted as a table');
select tests.ok(tests.count('select * from public.courses where owner <> auth.uid()') = 0, 'D-05: no academic table opened to the owner directly (only the function)');
reset role;
select tests.ok((select count(*) from public.audit_log where action = 'access.open' and target_id = tests.id('dana')::text and after ->> 'reason' = 'اشتباه بمشاركة الحساب مع آخرين') = 1,
  'D-05: the opening is in the audit log, with the reason');
select tests.ok((select count(*) from public.audit_log where action = 'access.read' and target_id = tests.id('dana')::text) = 2
  and (select bool_and(after ? 'table' and after ? 'rows') from public.audit_log where action = 'access.read'), 'D-05: each read is audited (which table, how many rows)');
select tests.throws($$delete from public.audit_log where action like 'access.%'$$, 'append-only', 'D-05: the audit log cannot be deleted, even by the database owner');
select tests.throws($$update public.audit_log set after = null where action like 'access.%'$$, 'append-only', 'D-05: nor changed');
select tests.throws($$delete from public.exceptional_access$$, 'append-only', 'D-05: a window cannot be deleted');
select tests.throws(format($q$update public.exceptional_access set reason = 'سبب آخر مختلف تمامًا' where id = %L$q$, (select v from t10d where k = 'w1')), 'append-only', 'D-05: nor its reason changed');

-- expiry and closing
select tests.login('owner', 'aal2');
set role authenticated;
select public.owner_access_close((select v from t10d where k = 'w1'));
select tests.throws(format($q$select public.owner_student_content(%L, 'courses')$q$, (select v from t10d where k = 'w1')), 'state:expired', 'D-05: a closed window reads nothing');
select tests.throws(format($q$select public.owner_access_close(%L)$q$, (select v from t10d where k = 'w1')), 'state', 'D-05: closed once only');
insert into t10d select 'w2', (public.owner_access_open(tests.id('dana'), 'متابعة شكوى رسمية من الجامعة') ->> 'id')::uuid;
reset role;
-- an hour later (the window's own times are fixed; move the clock by making a past window as the database owner would see it)
alter table public.exceptional_access disable trigger exceptional_access_guard;
update public.exceptional_access set opened_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' where id = (select v from t10d where k = 'w2');
alter table public.exceptional_access enable trigger exceptional_access_guard;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.owner_student_content(%L, 'courses')$q$, (select v from t10d where k = 'w2')), 'state:expired', 'D-05: after one hour the window reads nothing');
select tests.ok(tests.count('select * from public.exceptional_access') = 2, 'D-05: the owner sees the windows');
reset role;
select tests.ok((select count(*) from public.audit_log where action in ('access.open','access.close')) = 3, 'D-05: open, close, open — all audited');
-- the student is not notified (no notification row, no field she can read)
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.exceptional_access') = 0, 'D-05: the student does not see the windows (no notice, by the owner''s decision)');
reset role;

-- ---------------------------------------------------------------- Q-85 b: the anonymous counter
select tests.login('dana');
set role authenticated;
select public.usage_ping('courses'); select public.usage_ping('courses'); select public.usage_ping('support');
select tests.throws($$select public.usage_ping('x; drop')$$, 'invalid:feature', 'Q-85 b: only known features');
select tests.throws('select * from public.feature_usage_daily', 'permission denied', 'Q-85 b: the counter is not readable by students');
reset role;
select tests.ok((select opens from public.feature_usage_daily where feature = 'courses') = 2, 'Q-85 b: counted per feature per day');
select tests.ok((select array_agg(column_name::text order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'feature_usage_daily') = array['day','feature','opens'],
  'Q-85 b: no name, no id, no content in the counter');
select tests.login('admin', 'aal2');
set role authenticated;
select public.usage_ping('home');
reset role;
select tests.ok((select count(*) from public.feature_usage_daily where feature = 'home') = 0, 'Q-85 b: staff are not counted');

-- ---------------------------------------------------------------- the operations summary (numbers only)
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws('select public.admin_ops_summary()', 'forbidden', '10D: a supervisor without reports.view gets no summary');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.ok((public.admin_ops_summary() -> 'usage7' ->> 'courses')::int = 2, '10D: the summary gives the usage totals');
select tests.ok((public.admin_ops_summary() -> 'students' ->> 'total')::int >= 2 and jsonb_typeof(public.admin_ops_summary() -> 'students' -> 'states') = 'object', '10D: students by access state');
select tests.ok(jsonb_array_length(public.admin_ops_summary() -> 'staff') >= 3 and (public.admin_ops_summary() -> 'staff' -> 0) ? 'students', '10D: per-staff numbers (students, renewals, tickets)');
select tests.ok(public.admin_ops_summary()::text !~ 'تخصص 10D', '10D: no academic content in the summary');
reset role;

-- leave the database as it was for the next files (the audit log stays: append-only)
delete from public.feature_usage_daily;
delete from public.specializations where name = 'تخصص 10D';

select format('PASS: %s assertions', count(*)) as result from tests.log;
