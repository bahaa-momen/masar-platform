-- =============================================================================
-- Phase 14 batch 3 — mind maps, the notebook, university links and the assistant's ratings: her own rows
-- (P-17): she saves, edits and deletes them; another student and staff see none; not on somebody else's
-- course; the shapes hold (a tree is an object, a link is http(s), a rating ±1 with a reason only for 👎,
-- one rating per answer); the owner reads the ratings as numbers only. Runs after metered_14a4.test.sql.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.login('samiCO');
set role authenticated;
insert into public.courses (semester_id, name) select id, 'دوائر 3' from public.semesters where name = 'فصل سامي';
insert into public.mind_maps (course_id, title, tree, sources, model)
  select id, 'خريطة أوم', '{"label":"أوم","children":[{"label":"V=IR","children":[]}]}', '[]', 'claude-sonnet-5-5' from public.courses where name = 'دوائر 3';
select tests.ok(tests.count('select * from public.mind_maps') = 1, 'B3: she saves a mind map');
select tests.ok(tests.affected($$update public.mind_maps set title = 'خريطة قانون أوم' where title = 'خريطة أوم'$$) = 1, 'B3: she renames it');
select tests.throws($$insert into public.mind_maps (title, tree) values ('x', '[]')$$, 'mind_maps_tree_check', 'B3: a tree is an object');
select tests.throws($$update public.mind_maps set model = 'x'$$, 'permission denied', 'B3: the model is not hers to change');

insert into public.notebook_pages (course_id, title, body) select id, 'ملاحظات أوم', E'# أوم\n$V = I·R$\n![لوحة](file:00000000-0000-4000-8000-000000000000)' from public.courses where name = 'دوائر 3';
select tests.ok(tests.count('select * from public.notebook_pages') = 1, 'B3: she writes a notebook page');
select tests.ok(tests.affected($$update public.notebook_pages set pinned = true, body = body || E'\nمهم' where title = 'ملاحظات أوم'$$) = 1, 'B3: she edits and pins it');
select tests.throws($$insert into public.notebook_pages (title) values ('   ')$$, 'notebook_pages_title_check', 'B3: a page has a title');
select tests.throws(format('insert into public.notebook_pages (title, body) values (%L, %L)', 'x', repeat('a', 100001)), 'notebook_pages_body_check', 'B3: a page is at most 100 000 characters');

insert into public.uni_links (title, url, kind) values ('بوابة الجامعة', 'https://portal.example.edu', 'portal');
insert into public.uni_links (course_id, title, url, kind) select id, 'مودل الدوائر', 'https://moodle.example.edu/course/7', 'lms' from public.courses where name = 'دوائر 3';
select tests.ok(tests.count('select * from public.uni_links') = 2, 'B3: she keeps general and course links');
select tests.throws($$insert into public.uni_links (title, url) values ('x', 'javascript:alert(1)')$$, 'uni_links_url_check', 'B3: only http(s) links');
select tests.throws($$insert into public.uni_links (title, url, kind) values ('x', 'https://a.b', 'weird')$$, 'uni_links_kind_check', 'B3: a known kind');

insert into public.ai_feedback (feature, target, rating) values ('chat', 'msg-1', 1);
insert into public.ai_feedback (feature, target, rating, reason) values ('guide', 'guide-1', -1, 'unclear');
select tests.ok(tests.count('select * from public.ai_feedback') = 2, 'B3: she rates answers');
select tests.throws($$insert into public.ai_feedback (feature, target, rating) values ('chat', 'msg-1', -1)$$, 'ai_feedback_owner_feature_target_key', 'B3: one rating per answer (she changes it instead)');
select tests.ok(tests.affected($$update public.ai_feedback set rating = -1, reason = 'wrong' where target = 'msg-1'$$) = 1, 'B3: she changes her vote and adds a reason');
select tests.throws($$update public.ai_feedback set rating = 1 where target = 'guide-1'$$, 'ai_feedback_reason', 'B3: a reason only with 👎');
select tests.throws($$insert into public.ai_feedback (feature, target, rating) values ('chat', 'msg 2; drop', 1)$$, 'ai_feedback_target_check', 'B3: the target is an id, never text');
select tests.throws($$select * from public.admin_ai_feedback(30)$$, 'mfa_required', 'B3: a student cannot read the ratings report');
reset role;
insert into tests.ids select 'samiCourse3', id from public.courses where name = 'دوائر 3';

select tests.login('nourFL');
set role authenticated;
select tests.ok(tests.count('select * from public.mind_maps') + tests.count('select * from public.notebook_pages') + tests.count('select * from public.uni_links') + tests.count('select * from public.ai_feedback') = 0, 'B3: another student sees none of it');
select tests.throws(format('insert into public.notebook_pages (course_id, title) values (%L, %L)', tests.id('samiCourse3'), 'x'), 'notebook_course_fk', 'B3: not on somebody else''s course');
select tests.ok(tests.affected($$delete from public.notebook_pages$$) = 0, 'B3: she cannot delete his pages');
reset role;

select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.mind_maps') + tests.count('select * from public.notebook_pages') + tests.count('select * from public.uni_links') + tests.count('select * from public.ai_feedback') = 0, 'B3: staff see no row (D-05)');
select tests.ok((select up = 0 and down = 1 and reasons = '{"wrong":1}'::jsonb from public.admin_ai_feedback(30) where feature = 'chat'), 'B3: the owner sees numbers only — 👍, 👎 and the reasons per feature');
select tests.ok((select down = 1 and reasons = '{"unclear":1}'::jsonb from public.admin_ai_feedback(30) where feature = 'guide'), 'B3: per feature');
select tests.throws($$select * from public.admin_ai_feedback(0)$$, 'invalid:days', 'B3: 1–365 days');
reset role;

delete from public.courses where id = tests.id('samiCourse3');
select tests.ok((select course_id is null from public.notebook_pages where title = 'ملاحظات أوم'), 'B3: a deleted course keeps the page (course unset)');
select tests.ok(not exists (select 1 from public.uni_links where title = 'مودل الدوائر'), 'B3: a deleted course takes its links');
select tests.login('samiCO');
set role authenticated;
select tests.ok(tests.affected($$delete from public.mind_maps$$) = 1 and tests.affected($$delete from public.notebook_pages$$) = 1
  and tests.affected($$delete from public.uni_links$$) = 1 and tests.affected($$delete from public.ai_feedback$$) = 2, 'B3: she deletes her own rows');
reset role;
