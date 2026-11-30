-- =============================================================================
-- Phase 14C — the study guide: her own content (P-17): she writes, reads, edits and deletes her guides of
-- her course or lecture; nobody else (another student, staff) sees them; not on somebody else's course;
-- a deleted course keeps the guide (course unset). Runs after coins_14a.test.sql, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.login('samiCO');
set role authenticated;
insert into public.semesters (name, starts_on, ends_on, is_current) values ('فصل سامي', '2026-09-01', '2027-01-15', true);
insert into public.courses (semester_id, name) select id, 'دوائر كهربائية' from public.semesters where name = 'فصل سامي';
insert into public.study_guides (course_id, title, body, sources, model)
  select id, 'دليل الدوائر', E'## الشحنة\n- تُقاس بالكولوم', '[{"kind":"file","name":"U1L1.pdf"}]', 'claude-sonnet-5-5' from public.courses where name = 'دوائر كهربائية';
select tests.ok(tests.count('select * from public.study_guides') = 1, '14C: she saves a guide in her course');
select tests.ok(tests.affected($$update public.study_guides set body = E'## الشحنة\n- معدّل' where title = 'دليل الدوائر'$$) = 1, '14C: she edits it');
select tests.throws($$update public.study_guides set owner = gen_random_uuid()$$, 'permission denied', '14C: the owner cannot be changed');
select tests.throws($$insert into public.study_guides (title, body, sources) values ('x', 'y', '{}')$$, 'study_guides_sources_check', '14C: sources is a list');
reset role;
insert into tests.ids select 'samiCourse', id from public.courses where name = 'دوائر كهربائية';

-- another student: nothing to see, and not on Sami's course
select tests.login('nourFL');
set role authenticated;
select tests.ok(tests.count('select * from public.study_guides') = 0, '14C: another student sees no guide of hers');
select tests.throws(format('insert into public.study_guides (course_id, title, body) values (%L, %L, %L)', tests.id('samiCourse'), 'x', 'y'), 'guides_course_fk', '14C: not on somebody else''s course');
reset role;

-- staff never (D-05), even the owner
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.study_guides') = 0, '14C: staff see no guide');
reset role;

-- her course deleted: the guide stays, its course unset
delete from public.courses where id = tests.id('samiCourse');
select tests.ok((select course_id is null from public.study_guides where title = 'دليل الدوائر'), '14C: a deleted course keeps the guide (course unset)');
select tests.login('samiCO');
set role authenticated;
select tests.ok(tests.affected($$delete from public.study_guides where title = 'دليل الدوائر'$$) = 1, '14C: she deletes her guide');
reset role;
select tests.ok((select 1) = 1, '14C: done');
