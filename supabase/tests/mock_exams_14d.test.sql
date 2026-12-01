-- =============================================================================
-- Phase 14D — the mock exam: her own content (P-17): she saves, sits (answers, marks, score) and deletes
-- her exams; nobody else (another student, staff) sees them; not on somebody else's course; the shapes
-- hold (1–25 questions, difficulty, duration, score ≤ max, finished after started); a deleted course keeps
-- the exam (course unset). Runs after guides_14c.test.sql, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.login('samiCO');
set role authenticated;
insert into public.courses (semester_id, name) select id, 'دوائر 2' from public.semesters where name = 'فصل سامي';
insert into public.mock_exams (course_id, title, difficulty, duration_minutes, questions, sources, model)
  select id, 'تجريبي الدوائر', 'hard', 30, '[{"kind":"mcq","prompt":"ما قانون أوم؟","options":["V=IR","P=VI"],"correct":0,"points":1,"topic":"أوم"}]', '[{"kind":"file","name":"U1.pdf"}]', 'claude-sonnet-5-5'
  from public.courses where name = 'دوائر 2';
select tests.ok(tests.count('select * from public.mock_exams') = 1, '14D: she saves an exam in her course');
select tests.ok(tests.affected($$update public.mock_exams set started_at = now() - interval '20 minutes', answers = '{"0":{"chosen":0}}', finished_at = now(), score = 1, max_score = 1, marks = '{"advice":"ممتاز"}' where title = 'تجريبي الدوائر'$$) = 1, '14D: she sits it (answers, marks, score)');
select tests.throws($$update public.mock_exams set score = 5 where title = 'تجريبي الدوائر'$$, 'mock_exams_score', '14D: the score is never above the maximum');
select tests.throws($$update public.mock_exams set questions = '[]'$$, 'permission denied', '14D: the questions cannot be changed after saving');
select tests.throws($$update public.mock_exams set owner = gen_random_uuid()$$, 'permission denied', '14D: the owner cannot be changed');
select tests.throws($$insert into public.mock_exams (title, questions) values ('x', '[]')$$, 'mock_exams_questions_check', '14D: at least one question');
select tests.throws($$insert into public.mock_exams (title, questions, difficulty) values ('x', '[{}]', 'insane')$$, 'mock_exams_difficulty_check', '14D: a known difficulty');
select tests.throws($$insert into public.mock_exams (title, questions, duration_minutes) values ('x', '[{}]', 500)$$, 'mock_exams_duration_minutes_check', '14D: 5–240 minutes');
select tests.throws($$insert into public.mock_exams (title, questions, finished_at) values ('x', '[{}]', now())$$, 'mock_exams_finished', '14D: finished only after started');
reset role;
insert into tests.ids select 'samiCourse2', id from public.courses where name = 'دوائر 2';

select tests.login('nourFL');
set role authenticated;
select tests.ok(tests.count('select * from public.mock_exams') = 0, '14D: another student sees no exam of hers');
select tests.throws(format('insert into public.mock_exams (course_id, title, questions) values (%L, %L, %L)', tests.id('samiCourse2'), 'x', '[{}]'), 'mock_exams_course_fk', '14D: not on somebody else''s course');
reset role;

select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.mock_exams') = 0, '14D: staff see no exam');
reset role;

delete from public.courses where id = tests.id('samiCourse2');
select tests.ok((select course_id is null from public.mock_exams where title = 'تجريبي الدوائر'), '14D: a deleted course keeps the exam (course unset)');
select tests.login('samiCO');
set role authenticated;
select tests.ok(tests.affected($$delete from public.mock_exams where title = 'تجريبي الدوائر'$$) = 1, '14D: she deletes her exam');
reset role;
