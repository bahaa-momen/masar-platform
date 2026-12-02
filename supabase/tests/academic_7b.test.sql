-- =============================================================================
-- Phase 7B — practice questions, quizzes and answers; the widened 5B checks
-- (plan docs/phase7-plan.md §7B, Q-50 … Q-55).
-- Runs right after academic_7a.test.sql in the same database (same tests.* helpers and accounts).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. questions (Q-50)
select tests.login('dana');
set role authenticated;
insert into public.practice_questions (course_id, lecture_id, kind, prompt, options, correct, explanation, topic)
  values (tests.id('dana_course'), tests.id('dana_lec1'), 'mcq', 'Unit of resistance?', array['Volt','Ohm','Ampere'], 1, 'R is measured in ohms', 'Units');
insert into public.practice_questions (course_id, kind, prompt, correct, topic)
  values (tests.id('dana_course'), 'true_false', 'KCL is about currents', 1, 'Kirchhoff');
insert into public.practice_questions (kind, prompt, answer, topic)
  values ('short', 'State Ohm''s law', 'V = I·R', 'Ohm');
select tests.ok(tests.count('select * from public.practice_questions') = 3 and (select bool_and(owner = auth.uid()) from public.practice_questions),
  'Q-50: Dana writes a multiple-choice, a true/false and a short-answer question (owner from the session)');
select tests.throws($$insert into public.practice_questions (kind, prompt, options, correct) values ('mcq', 'q', array['only one'], 0)$$, 'questions_shape', 'mcq: at least two options');
select tests.throws($$insert into public.practice_questions (kind, prompt, options, correct) values ('mcq', 'q', array['a','b','c','d','e','f','g'], 0)$$, 'questions_shape', 'mcq: six options at most');
select tests.throws($$insert into public.practice_questions (kind, prompt, options, correct) values ('mcq', 'q', array['a','b'], 2)$$, 'questions_shape', 'mcq: the right option exists');
select tests.throws($$insert into public.practice_questions (kind, prompt, options, correct) values ('mcq', 'q', array['a','a'], 0)$$, 'check constraint', 'mcq: no two options the same');
select tests.throws($$insert into public.practice_questions (kind, prompt, options, correct) values ('mcq', 'q', array['a',' '], 0)$$, 'check constraint', 'mcq: no empty option');
select tests.throws($$insert into public.practice_questions (kind, prompt, correct) values ('true_false', 'q', 2)$$, 'questions_shape', 'true/false: true or false');
select tests.throws($$insert into public.practice_questions (kind, prompt) values ('short', 'q')$$, 'questions_shape', 'short: a model answer is required');
select tests.throws($$insert into public.practice_questions (kind, prompt, answer) values ('essay', 'q', 'a')$$, 'check constraint', 'three kinds only');
select tests.throws($$insert into public.practice_questions (kind, prompt, answer) values ('short', '  ', 'a')$$, 'check constraint', 'a question is required');
select tests.throws($$update public.practice_questions set topic = repeat('t', 81) where kind = 'short'$$, 'check constraint', 'topic: 80 characters at most');
reset role;
insert into tests.ids select 'q_mcq', id from public.practice_questions where owner = tests.id('dana') and kind = 'mcq';
insert into tests.ids select 'q_tf', id from public.practice_questions where owner = tests.id('dana') and kind = 'true_false';
insert into tests.ids select 'q_short', id from public.practice_questions where owner = tests.id('dana') and kind = 'short';

-- a lecture of another of Dana's courses is refused for a question on dana_course
select tests.login('dana');
set role authenticated;
insert into public.courses (semester_id, name, code) values (tests.id('dana_sem'), 'Practice temp', 'PR700');
insert into public.lectures (course_id, title, starts_at) select id, 'PR lecture', '2026-11-10 10:00+02' from public.courses where code = 'PR700';
reset role;
insert into tests.ids select 'pr_course', id from public.courses where owner = tests.id('dana') and code = 'PR700';
insert into tests.ids select 'pr_lec', id from public.lectures where owner = tests.id('dana') and title = 'PR lecture';
select tests.login('dana');
set role authenticated;
select tests.throws(format($q$update public.practice_questions set lecture_id = %L where id = %L$q$, tests.id('pr_lec'), tests.id('q_mcq')),
  'invalid:question_lecture', 'a question''s lecture is of its course');

-- ---------------------------------------------------------------- 2. a quiz and its answers
insert into public.practice_attempts (scope, course_id, question_count) values ('course', tests.id('dana_course'), 3);
reset role;
insert into tests.ids select 'att1', id from public.practice_attempts where owner = tests.id('dana');
select tests.login('dana');
set role authenticated;
-- the browser claims "correct" for a wrong option: the database decides
insert into public.attempt_answers (attempt_id, question_id, result, chosen, answered_on) values (tests.id('att1'), tests.id('q_mcq'), 'correct', 0, current_date);
select tests.ok((select result = 'wrong' from public.attempt_answers where question_id = tests.id('q_mcq')), 'multiple choice: the database marks a wrong option wrong, whatever the browser says');
insert into public.attempt_answers (attempt_id, question_id, result, chosen, answered_on) values (tests.id('att1'), tests.id('q_tf'), 'wrong', 1, current_date);
select tests.ok((select result = 'correct' from public.attempt_answers where question_id = tests.id('q_tf')), 'true/false: the right choice is correct');
insert into public.attempt_answers (attempt_id, question_id, result, response, answered_on) values (tests.id('att1'), tests.id('q_short'), 'partial', 'V = IR?', current_date);
select tests.ok((select result = 'partial' and response = 'V = IR?' from public.attempt_answers where question_id = tests.id('q_short')), 'short answer: the student grades herself (partial)');
select tests.throws(format($q$insert into public.attempt_answers (attempt_id, question_id, result, chosen, answered_on) values (%L, %L, 'correct', 1, current_date)$q$, tests.id('att1'), tests.id('q_mcq')),
  'answers_once', 'a question is answered once per quiz');
select tests.throws(format($q$update public.attempt_answers set result = 'correct' where question_id = %L$q$, tests.id('q_short')), 'permission denied', 'answers are never edited');
select tests.ok(tests.affected(format($q$update public.practice_attempts set finished_at = now() where id = %L$q$, tests.id('att1'))) = 1, 'the quiz is finished');
select tests.throws(format($q$update public.practice_attempts set finished_at = now() where id = %L$q$, tests.id('att1')), 'invalid:attempt_closed', 'a finished quiz stays finished');
select tests.throws(format($q$update public.practice_attempts set scope = 'all' where id = %L$q$, tests.id('att1')), 'permission denied', 'a quiz''s scope never changes');
-- a second quiz: wrong shapes are refused
insert into public.practice_attempts (scope, question_count) values ('mistakes', 2);
reset role;
insert into tests.ids select 'att2', id from public.practice_attempts where owner = tests.id('dana') and scope = 'mistakes';
select tests.login('dana');
set role authenticated;
select tests.throws(format($q$insert into public.attempt_answers (attempt_id, question_id, result, chosen, answered_on) values (%L, %L, 'correct', 3, current_date)$q$, tests.id('att2'), tests.id('q_mcq')),
  'invalid:answer', 'multiple choice: an option that does not exist');
select tests.throws(format($q$insert into public.attempt_answers (attempt_id, question_id, result, chosen, answered_on) values (%L, %L, 'correct', 1, current_date)$q$, tests.id('att2'), tests.id('q_short')),
  'invalid:answer', 'short answer: no option');
select tests.throws(format($q$insert into public.attempt_answers (attempt_id, question_id, result, answered_on) values (%L, %L, 'correct', current_date)$q$, tests.id('att2'), tests.id('q_tf')),
  'invalid:answer', 'true/false: a choice is required');
select tests.throws(format($q$insert into public.attempt_answers (attempt_id, question_id, result, chosen, answered_on) values (%L, %L, 'correct', 1, current_date + 5)$q$, tests.id('att2'), tests.id('q_mcq')),
  'invalid:answer', 'the day is today (± one day for time zones)');
select tests.throws(format($q$insert into public.attempt_answers (attempt_id, question_id, result, chosen, answered_on) values (%L, %L, 'correct', 1, current_date)$q$, tests.id('att1'), tests.id('q_tf')),
  'invalid:attempt_closed', 'no answer into a finished quiz');
select tests.throws($$insert into public.practice_attempts (scope, question_count) values ('all', 0)$$, 'check constraint', 'a quiz has 1 to 100 questions');
select tests.throws($$insert into public.practice_attempts (scope, question_count) values ('random', 5)$$, 'check constraint', 'known scopes only');
reset role;

-- ---------------------------------------------------------------- 3. the widened 5B checks (Q-55, Q-52)
select tests.login('dana');
set role authenticated;
delete from public.insight_settings;
insert into public.insight_settings (disabled) values ('{review_weak}');
select tests.ok((select disabled = '{review_weak}' from public.insight_settings), 'Q-55: the new rule can be turned off like the others');
select tests.throws($$update public.insight_settings set disabled = '{review_plan}'$$, 'check constraint', 'the exam review plan is not a rule to turn off');
insert into public.insight_responses (rule_key, subject, fingerprint, status) values ('review_weak', tests.id('dana_exam')::text, 'w1', 'dismissed');
insert into public.insight_responses (rule_key, subject, fingerprint, status) values ('review_plan', tests.id('dana_exam')::text, 'p1', 'accepted');
select tests.ok(tests.count($$select * from public.insight_responses where rule_key in ('review_weak','review_plan')$$) = 2, 'Q-52/Q-55: answers to the two new keys are kept');
select tests.ok(tests.affected($$update public.insight_settings set disabled = '{overdue_tasks,load_rising}'$$) = 1, 'the earlier rule keys are still accepted');
delete from public.insight_responses where rule_key in ('review_weak','review_plan');
delete from public.insight_settings;
reset role;

-- ---------------------------------------------------------------- 4. isolation, staff, gate (§42)
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.practice_questions') + tests.count('select * from public.practice_attempts')
  + tests.count('select * from public.attempt_answers') = 0, 'isolation 7B: Eli sees none of Dana''s questions, quizzes or answers');
select tests.ok(tests.count(format('select * from public.practice_questions where id = %L', tests.id('q_mcq'))) = 0, 'isolation 7B: not even by the question''s id');
select tests.ok(tests.affected(format($q$update public.practice_questions set prompt = 'hacked' where id = %L$q$, tests.id('q_mcq')))
  + tests.affected(format($q$delete from public.practice_questions where id = %L$q$, tests.id('q_mcq')))
  + tests.affected('delete from public.practice_attempts') + tests.affected('delete from public.attempt_answers')
  + tests.affected(format($q$update public.practice_attempts set finished_at = now() where id = %L$q$, tests.id('att2'))) = 0,
  'isolation 7B: Eli cannot change or delete them');
insert into public.practice_attempts (scope, question_count) values ('all', 1);
select tests.throws(format($q$insert into public.attempt_answers (attempt_id, question_id, result, chosen, answered_on) select id, %L, 'correct', 1, current_date from public.practice_attempts$q$, tests.id('q_mcq')),
  'invalid:answer', 'isolation 7B: Eli cannot answer Dana''s question in his quiz');
select tests.throws(format($q$insert into public.attempt_answers (attempt_id, question_id, result, chosen, answered_on) values (%L, %L, 'correct', 1, current_date)$q$, tests.id('att2'), tests.id('q_mcq')),
  'invalid:answer', 'isolation 7B: Eli cannot write into Dana''s quiz');
select tests.throws(format($q$insert into public.practice_questions (course_id, kind, prompt, answer) values (%L, 'short', 'q', 'a')$q$, tests.id('dana_course')),
  'foreign key', 'isolation 7B: Eli cannot put a question on Dana''s course');
delete from public.practice_attempts;
reset role;
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.throws($$insert into public.practice_questions (kind, prompt, answer) values ('short', 'q', 'a')$$, 'row-level security', 'gate 7B: a suspended student cannot write');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select * from public.practice_questions$$, 'permission denied', 'anon 7B: no access');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.practice_questions') + tests.count('select * from public.attempt_answers') = 0, 'privacy 7B: the owner at AAL2 sees nothing');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.practice_questions') + tests.count('select * from public.practice_attempts') = 0, 'privacy 7B: a supervisor sees nothing');
reset role;

-- ---------------------------------------------------------------- 5. read-only and locked (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_7b: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.practice_questions') = 3 and tests.count('select * from public.attempt_answers') = 3, 'D-04 7B: read-only can read questions and answers');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.practice_questions') = 0, '13L/D-04 7B: suspended hides them');
reset role;
select tests.ok((select count(*) from public.practice_questions where owner = tests.id('dana')) = 3, '13L/D-04 7B: suspended deletes nothing');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- ---------------------------------------------------------------- 6. what deletions do
select tests.login('dana');
set role authenticated;
update public.practice_questions set course_id = tests.id('pr_course'), lecture_id = tests.id('pr_lec') where id = tests.id('q_short');
select tests.ok(tests.affected(format('delete from public.courses where id = %L', tests.id('pr_course'))) = 1, 'delete: Dana deletes the course (step)');
select tests.ok((select course_id is null and lecture_id is null from public.practice_questions where id = tests.id('q_short')), 'delete: a deleted course leaves its questions, without course and lecture');
select tests.ok(tests.affected(format('delete from public.practice_questions where id = %L', tests.id('q_mcq'))) = 1, 'delete: Dana deletes a question (step)');
select tests.ok(tests.count(format('select * from public.attempt_answers where question_id = %L', tests.id('q_mcq'))) = 0, 'delete: its answers go with it');
select tests.ok(tests.affected(format('delete from public.practice_attempts where id = %L', tests.id('att1'))) = 1, 'delete: Dana deletes a quiz (step)');
select tests.ok(tests.count('select * from public.attempt_answers') = 0, 'delete: a deleted quiz takes its answers with it');
delete from public.practice_attempts;
delete from public.practice_questions;
reset role;

-- ---------------------------------------------------------------- 7. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('practice_questions','practice_attempts','attempt_answers')) = 12,
  'catalog 7B: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('practice_questions','practice_attempts','attempt_answers')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 7B: every policy is owner + content gate, none mentions staff');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public'
  and table_name in ('practice_questions','practice_attempts','attempt_answers') and grantee = 'anon'), 'catalog 7B: anon holds no rights');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE')
  and table_name in ('practice_questions','practice_attempts','attempt_answers') and column_name in ('owner','id','created_at','updated_at')),
  'catalog 7B: owners, ids and times are never writable');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated'
  and table_name = 'attempt_answers' and privilege_type = 'UPDATE'), 'catalog 7B: answers cannot be edited');

select format('PASS: %s assertions', count(*)) as result from tests.log;
