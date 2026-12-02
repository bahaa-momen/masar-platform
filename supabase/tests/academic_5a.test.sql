-- =============================================================================
-- Phase 5A — grading systems, course results, grade components, GPA targets, grade scenarios
-- (plan docs/phase5-plan.md §5A, Q-21 … Q-29).
-- Runs right after academic_4b.test.sql in the same database: it reuses the tests.* helpers and
-- the accounts and rows created there (Dana and Eli active, Fay pending, owner, supervisor;
-- Dana's semester "Fall 2026" 2026-09-01 … 2027-01-20 with course EE201, 3 credits).
-- Fail-fast like the other files.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. grading systems (Q-21, Q-22, Q-26)
select tests.login('dana');
set role authenticated;
insert into public.grading_systems (name, kind, max_points, boundaries, is_default) values
  ('Four points', 'points', 4, '[{"letter":"F","min":0,"points":0},{"letter":"A","min":90,"points":4},{"letter":"B","min":80,"points":3},{"letter":"C","min":70,"points":2},{"letter":"D","min":60,"points":1}]', true);
select tests.ok(tests.count('select * from public.grading_systems') = 1 and (select owner = auth.uid() and is_default and rounding = 'none' and retake is null from public.grading_systems),
  '5A: Dana adds a 4-point system; owner from the session; no rounding and no retake rule by default (Q-25, Q-26)');
select tests.ok((select boundaries -> 0 ->> 'letter' = 'A' and boundaries -> 4 ->> 'letter' = 'F' from public.grading_systems),
  'systems: boundaries are stored from the highest');
insert into public.grading_systems (name, kind, boundaries, is_default) values ('Percent', 'percent', '[]', true);
select tests.ok((select string_agg(name, ',') from public.grading_systems where is_default) = 'Percent', 'systems: a new default un-marks the old one (one default)');
select tests.ok(tests.affected($$update public.grading_systems set is_default = true where name = 'Four points'$$) = 1, 'systems: switching the default back (step)');
select tests.ok((select string_agg(name, ',') from public.grading_systems where is_default) = 'Four points', 'systems: switching the default back');
select tests.throws($$insert into public.grading_systems (name, kind, max_points, boundaries) values ('No zero', 'points', 4, '[{"letter":"A","min":90,"points":4}]')$$,
  'invalid:boundaries', 'systems: a points scale needs a boundary at 0');
select tests.throws($$insert into public.grading_systems (name, kind, max_points, boundaries) values ('Empty', 'points', 4, '[]')$$, 'invalid:boundaries', 'systems: a points scale needs boundaries');
select tests.throws($$insert into public.grading_systems (name, kind, max_points, boundaries) values ('Too high', 'points', 4, '[{"letter":"A","min":0,"points":5}]')$$,
  'invalid:boundaries', 'systems: points above the maximum are refused');
select tests.throws($$insert into public.grading_systems (name, kind, max_points, boundaries) values ('Twice', 'points', 4, '[{"letter":"A","min":0,"points":4},{"letter":"B","min":0,"points":3}]')$$,
  'invalid:boundaries', 'systems: two boundaries with the same minimum are refused');
select tests.throws($$insert into public.grading_systems (name, kind, max_points, boundaries) values ('Same letter', 'points', 4, '[{"letter":"A","min":0,"points":1},{"letter":"a","min":50,"points":3}]')$$,
  'invalid:boundaries', 'systems: the same letter twice is refused');
select tests.throws($$insert into public.grading_systems (name, kind, max_points, boundaries) values ('Bad min', 'points', 4, '[{"letter":"A","min":"x","points":4}]')$$,
  'invalid:boundaries', 'systems: a minimum that is not a number is refused (clear error)');
select tests.throws($$insert into public.grading_systems (name, kind, max_points, boundaries) values ('Extra', 'points', 4, '[{"letter":"A","min":0,"points":4,"x":1}]')$$,
  'invalid:boundaries', 'systems: unknown fields in a boundary are refused');
select tests.throws($$insert into public.grading_systems (name, kind, max_points, boundaries) values ('Over', 'points', 4, '[{"letter":"A","min":101,"points":4},{"letter":"F","min":0,"points":0}]')$$,
  'invalid:boundaries', 'systems: a minimum above 100 is refused');
select tests.throws($$insert into public.grading_systems (name, kind, boundaries) values ('Pts', 'percent', '[{"letter":"A","min":90,"points":4}]')$$,
  'invalid:boundaries', 'systems: a percent scale carries letters only');
select tests.throws($$insert into public.grading_systems (name, kind, boundaries) values ('NoMax', 'points', '[{"letter":"A","min":0,"points":0}]')$$,
  'systems_max', 'systems: a points scale needs its maximum');
select tests.throws($$insert into public.grading_systems (name, kind, max_points, boundaries) values ('MaxPct', 'percent', 4, '[]')$$,
  'systems_max', 'systems: a percent scale has no points maximum');
select tests.throws($$insert into public.grading_systems (name, kind, boundaries) values ('percent', 'percent', '[]')$$,
  'duplicate key', 'systems: names are unique per student (case ignored)');
select tests.throws($$update public.grading_systems set kind = 'percent' where name = 'Four points'$$, 'permission denied', 'systems: the kind never changes');
select tests.throws($$update public.grading_systems set prior_hours = 30 where name = 'Four points'$$, 'systems_prior', 'systems: a previous record needs both hours and average');
select tests.throws($$update public.grading_systems set prior_hours = 30, prior_value = 4.5 where name = 'Four points'$$, 'systems_prior_scale', 'systems: a previous average within the scale');
select tests.ok(tests.affected($$update public.grading_systems set prior_hours = 30, prior_value = 3.2, rounding = 'round', retake = 'replace' where name = 'Four points'$$) = 1,
  'systems: Dana records her previous record (30 h, 3.2), rounding and the retake rule');
reset role;
insert into tests.ids select 'sys4', id from public.grading_systems where owner = tests.id('dana') and name = 'Four points';
insert into tests.ids select 'sysP', id from public.grading_systems where owner = tests.id('dana') and name = 'Percent';

-- the semester's system (Q-22 a)
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.semesters set grading_system_id = %L where id = %L$q$, tests.id('sysP'), tests.id('dana_sem'))) = 1,
  'Q-22: Dana chooses the system of her semester');
reset role;

-- ---------------------------------------------------------------- 2. components (Q-23 a)
select tests.login('dana');
set role authenticated;
insert into public.grade_components (course_id, name, weight, max_score, score) values (tests.id('dana_course'), 'Quizzes', 20, 20, 17);
insert into public.grade_components (course_id, name, weight, score, expected) values (tests.id('dana_course'), 'Midterm', 30, 72, true);
insert into public.grade_components (course_id, name, weight, is_final) values (tests.id('dana_course'), 'Final', 50, true);
select tests.ok(tests.count('select * from public.grade_components') = 3 and (select sum(weight) from public.grade_components) = 100,
  '5A: Dana adds three components (20 + 30 + 50)');
select tests.throws(format($q$insert into public.grade_components (course_id, name, weight) values (%L, 'Extra', 1)$q$, tests.id('dana_course')), 'invalid:weights',
  'components: the weights of a course never exceed 100');
select tests.throws($$update public.grade_components set weight = 31 where name = 'Midterm'$$, 'invalid:weights', 'components: nor by raising one weight');
select tests.throws($$update public.grade_components set is_final = true where name = 'Quizzes'$$, 'invalid:final', 'components: one final per course');
select tests.throws($$update public.grade_components set score = 25 where name = 'Quizzes'$$, 'components_score', 'components: a score is at most its maximum');
select tests.throws($$update public.grade_components set score = null, expected = true where name = 'Final'$$, 'components_expected', 'components: an expected mark has a score');
select tests.throws($$update public.grade_components set weight = 0 where name = 'Quizzes'$$, 'check constraint', 'components: a weight is above 0');
select tests.throws(format($q$update public.grade_components set course_id = %L where name = 'Quizzes'$q$, tests.id('dana_course')), 'permission denied', 'components: the course never changes');
select tests.ok(tests.affected($$update public.grade_components set score = 18, name = 'Quizzes (4)' where name = 'Quizzes'$$) = 1, 'components: Dana edits a score and a name');
reset role;

-- ---------------------------------------------------------------- 3. course results (Q-22, Q-24, Q-25)
select tests.login('dana');
set role authenticated;
insert into public.semesters (name, starts_on, ends_on) values ('Spring 2026', '2026-02-01', '2026-06-15');
insert into public.courses (semester_id, name, code, credits, status) select id, 'Circuits 1 (first try)', 'EE201', 3, 'completed' from public.semesters where name = 'Spring 2026';
insert into public.courses (semester_id, name, code, credits, status) select id, 'Seminar', 'SEM1', 1, 'completed' from public.semesters where name = 'Spring 2026';
reset role;
insert into tests.ids select 'old_course', id from public.courses where owner = tests.id('dana') and name = 'Circuits 1 (first try)';
insert into tests.ids select 'sem_course', id from public.courses where owner = tests.id('dana') and code = 'SEM1';
select tests.login('dana');
set role authenticated;
insert into public.course_results (course_id, official_percent, official_letter, official_points) values (tests.id('old_course'), 58, 'F', 0);
insert into public.course_results (course_id, mode, official_pass) values (tests.id('sem_course'), 'pass_fail', true);
select tests.ok(tests.count('select * from public.course_results') = 2, '5A: official results typed from the transcript (graded and pass/fail)');
select tests.throws(format($q$insert into public.course_results (course_id, official_percent) values (%L, 70)$q$, tests.id('old_course')), 'duplicate key', 'results: one result per course');
select tests.throws($$update public.course_results set official_percent = 80 where mode = 'pass_fail'$$, 'results_pass_only', 'results: a pass/fail course has no percentage');
select tests.throws($$update public.course_results set official_pass = true where mode = 'graded'$$, 'results_pass_fail', 'results: pass/fail only on a pass/fail course');
select tests.throws(format($q$insert into public.course_results (course_id, retake_of) values (%L, %L)$q$, tests.id('old_course'), tests.id('dana_course')),
  'invalid', 'results: a course repeats an EARLIER course, not a later one');
insert into public.course_results (course_id, retake_of) values (tests.id('dana_course'), tests.id('old_course'));
select tests.ok(tests.count('select * from public.course_results where retake_of is not null') = 1, 'Q-25: Dana marks EE201 (Fall) as a repeat of the Spring attempt');
select tests.throws(format($q$update public.course_results set retake_of = %L where course_id = %L$q$, tests.id('dana_course'), tests.id('dana_course')), 'invalid:retake',
  'results: a course does not repeat itself');
select tests.throws(format($q$update public.course_results set course_id = %L where course_id = %L$q$, tests.id('old_course'), tests.id('dana_course')), 'permission denied',
  'results: the course never changes');
reset role;

-- ---------------------------------------------------------------- 4. targets (Q-27) and scenarios (Q-28)
select tests.login('dana');
set role authenticated;
insert into public.gpa_targets (semester_id, target) values (tests.id('dana_sem'), 85);
insert into public.gpa_targets (target) values (3.4);
select tests.ok(tests.count('select * from public.gpa_targets') = 2, '5A: a semester target and the cumulative one');
select tests.throws(format($q$insert into public.gpa_targets (semester_id, target) values (%L, 80)$q$, tests.id('dana_sem')), 'duplicate key', 'targets: one per semester');
select tests.throws($$insert into public.gpa_targets (target) values (3)$$, 'duplicate key', 'targets: one cumulative target');
select tests.throws($$update public.gpa_targets set target = 0 where semester_id is null$$, 'check constraint', 'targets: above 0');
select tests.throws(format($q$update public.gpa_targets set semester_id = %L where semester_id is null$q$, tests.id('dana_sem')), 'permission denied', 'targets: the semester never changes');
insert into public.grade_scenarios (semester_id, name, scores) values (tests.id('dana_sem'), 'Hopeful', jsonb_build_object(tests.id('dana_course')::text, 88.5));
select tests.ok(tests.count('select * from public.grade_scenarios') = 1, 'Q-28: Dana saves a named scenario');
select tests.throws(format($q$insert into public.grade_scenarios (semester_id, name, scores) values (%L, 'Wrong', jsonb_build_object(%L, 88))$q$, tests.id('dana_sem'), tests.id('old_course')),
  'invalid:scores', 'scenarios: only courses of that semester');
select tests.throws(format($q$insert into public.grade_scenarios (semester_id, name, scores) values (%L, 'High', jsonb_build_object(%L, 120))$q$, tests.id('dana_sem'), tests.id('dana_course')),
  'invalid:scores', 'scenarios: percentages 0–100');
select tests.throws(format($q$insert into public.grade_scenarios (semester_id, name, scores) values (%L, 'Text', '{"x": 1}')$q$, tests.id('dana_sem')),
  'invalid:scores', 'scenarios: keys are course ids');
select tests.throws(format($q$insert into public.grade_scenarios (semester_id, name, scores) values (%L, 'hopeful', '{}')$q$, tests.id('dana_sem')),
  'duplicate key', 'scenarios: names unique in a semester');
insert into public.grade_scenarios (semester_id, name) select tests.id('dana_sem'), 'S' || g from generate_series(1, 19) g;
select tests.throws(format($q$insert into public.grade_scenarios (semester_id, name) values (%L, 'S20')$q$, tests.id('dana_sem')),
  'limit:grade_scenarios', 'limit: at most 20 scenarios in a semester');
delete from public.grade_scenarios where name like 'S%';
reset role;

-- ---------------------------------------------------------------- 5. isolation (§42)
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.grading_systems') + tests.count('select * from public.course_results') + tests.count('select * from public.grade_components')
  + tests.count('select * from public.gpa_targets') + tests.count('select * from public.grade_scenarios') = 0, 'isolation 5A: Eli sees none of Dana''s grades');
select tests.ok(tests.affected($$update public.grade_components set score = 0$$) + tests.affected($$update public.grading_systems set name = 'x'$$)
  + tests.affected($$update public.course_results set notes = 'x'$$) + tests.affected($$update public.gpa_targets set target = 1$$) = 0,
  'isolation 5A: Eli cannot change Dana''s grades');
select tests.ok(tests.affected($$delete from public.grade_components$$) + tests.affected($$delete from public.grading_systems$$) + tests.affected($$delete from public.course_results$$)
  + tests.affected($$delete from public.gpa_targets$$) + tests.affected($$delete from public.grade_scenarios$$) = 0, 'isolation 5A: Eli cannot delete Dana''s grades');
select tests.throws(format($q$insert into public.grade_components (course_id, name, weight) values (%L, 'x', 10)$q$, tests.id('dana_course')), 'foreign key',
  'isolation 5A: Eli cannot add a component to Dana''s course');
select tests.throws(format($q$insert into public.course_results (course_id) values (%L)$q$, tests.id('dana_course')), 'foreign key', 'isolation 5A: Eli cannot add a result to Dana''s course');
select tests.throws(format($q$insert into public.gpa_targets (semester_id, target) values (%L, 3)$q$, tests.id('dana_sem')), 'foreign key', 'isolation 5A: Eli cannot set a target on Dana''s semester');
select tests.throws(format($q$insert into public.grade_scenarios (semester_id, name) values (%L, 'x')$q$, tests.id('dana_sem')), 'foreign key', 'isolation 5A: Eli cannot save a scenario on Dana''s semester');
select tests.throws(format($q$insert into public.grading_systems (owner, name, kind, boundaries) values (%L, 'x', 'percent', '[]')$q$, tests.id('dana')), 'permission denied',
  'isolation 5A: Eli cannot write a system as Dana');
insert into public.semesters (name, starts_on, ends_on) values ('Eli 5A', '2026-09-01', '2027-01-20');
select tests.throws(format($q$update public.semesters set grading_system_id = %L where name = 'Eli 5A'$q$, tests.id('sys4')), 'foreign key', 'isolation 5A: Eli cannot use Dana''s system');
insert into public.grading_systems (name, kind, boundaries, is_default) values ('Eli', 'percent', '[]', true);
delete from public.grading_systems;
delete from public.semesters where name = 'Eli 5A';
reset role;
select tests.ok((select count(*) from public.grade_components where owner = tests.id('dana')) = 3 and (select is_default from public.grading_systems where id = tests.id('sys4')),
  'isolation 5A: Dana''s rows unchanged; Eli''s default did not touch Dana''s');

-- ---------------------------------------------------------------- 6. pending, anonymous and staff see nothing (§34)
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.ok(tests.count('select * from public.grading_systems') = 0, 'gate 5A: a suspended student reads nothing');
select tests.throws($$insert into public.grading_systems (name, kind, boundaries) values ('x', 'percent', '[]')$$, 'row-level security', 'gate 5A: a suspended student cannot add a system');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select * from public.grade_components$$, 'permission denied', 'anon 5A: no access to components');
select tests.throws($$select * from public.grading_systems$$, 'permission denied', 'anon 5A: no access to systems');
select tests.throws($$select * from public.course_results$$, 'permission denied', 'anon 5A: no access to results');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.grading_systems') + tests.count('select * from public.course_results') + tests.count('select * from public.grade_components')
  + tests.count('select * from public.gpa_targets') + tests.count('select * from public.grade_scenarios') = 0, 'privacy 5A: the owner at AAL2 sees no grade');
select tests.ok(tests.affected($$update public.grade_components set score = 0$$) = 0, 'privacy 5A: the owner cannot edit a student''s grades');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.grade_components') + tests.count('select * from public.course_results') = 0, 'privacy 5A: a supervisor sees no grade');
reset role;

-- ---------------------------------------------------------------- 7. deleting linked rows
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected($$delete from public.grading_systems where name = 'Percent'$$) = 1, 'delete: removing a system (step)');
select tests.ok((select grading_system_id is null from public.semesters where name = 'Fall 2026'), 'delete: removing a semester''s system sets it back to the default (null)');
select tests.ok(tests.affected(format($q$delete from public.courses where id = %L$q$, tests.id('old_course'))) = 1, 'delete: deleting a course (step)');
select tests.ok((select retake_of is null from public.course_results where course_id = tests.id('dana_course'))
  and tests.count(format('select * from public.course_results where course_id = %L', tests.id('old_course'))) = 0,
  'delete: deleting a course deletes its result and clears the repeat link');
reset role;

-- ---------------------------------------------------------------- 8. subscription states (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_5a: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.grade_components') = 3 and tests.count('select * from public.grading_systems') = 1, 'D-04 5A: read-only can still read grades');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.grade_components') + tests.count('select * from public.grading_systems') + tests.count('select * from public.course_results') = 0,
  '13L/D-04 5A: suspended hides grades');
reset role;
select tests.ok((select count(*) from public.grade_components where owner = tests.id('dana')) = 3, '13L/D-04 5A: suspended keeps every component (nothing deleted)');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- ---------------------------------------------------------------- 9. catalog: the fixed pattern, no staff policy
select tests.ok((select count(*) from pg_policies where schemaname = 'public'
   and tablename in ('grading_systems','course_results','grade_components','gpa_targets','grade_scenarios')) = 20, 'catalog 5A: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('grading_systems','course_results','grade_components','gpa_targets','grade_scenarios')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 5A: every policy is owner + content gate, none mentions staff');
select tests.ok(not exists (
  select 1 from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('grading_systems','course_results','grade_components','gpa_targets','grade_scenarios') and grantee = 'anon'),
  'catalog 5A: anon holds no rights');
select tests.ok(not exists (select 1 from information_schema.column_privileges
   where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE')
     and table_name in ('grading_systems','course_results','grade_components','gpa_targets','grade_scenarios') and column_name in ('owner','id','created_at','updated_at')),
  'catalog 5A: owners, ids and times are never writable');
select tests.ok(not has_function_privilege('authenticated', 'private.grading_row()', 'execute') and not has_function_privilege('authenticated', 'private.component_row()', 'execute')
  and not has_function_privilege('authenticated', 'private.scenario_row()', 'execute'), 'catalog 5A: the grade triggers cannot be called by the API roles');

-- ---------------------------------------------------------------- summary
select format('PASS: %s assertions', count(*)) as result from tests.log;
