-- =============================================================================
-- Phase 13M-2 — a course cover: a ready pattern by field, or one of her own image files (counted in
-- her storage). Runs after free2_13m.test.sql, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

reset role;
update public.subscriptions set expires_at = now() + interval '10 days' where student_id = tests.id('danaFM');
select tests.login('danaFM');
set role authenticated;
insert into public.semesters (name, starts_on, ends_on, is_current) values ('فصل دانة', '2026-09-01', '2027-01-15', true);
insert into public.courses (semester_id, name, cover) select id, 'دوائر', 'engineering' from public.semesters where name = 'فصل دانة';
select tests.ok((select cover = 'engineering' and cover_file_id is null from public.courses where name = 'دوائر'), '13M-2: a ready cover by field');
select tests.throws($$update public.courses set cover = 'space' where name = 'دوائر'$$, 'check constraint', '13M-2: only the 12 known covers');
-- her own picture
insert into public.files (name, mime_type, size_bytes) values ('غلاف.jpg', 'image/jpeg', 90000), ('ملف.pdf', 'application/pdf', 1000), ('صورة2.png', 'image/png', 1000);
reset role;
insert into tests.ids select 'cov_' || split_part(name, '.', 2), id from public.files where owner = tests.id('danaFM') and name in ('غلاف.jpg', 'ملف.pdf');
update public.files set status = 'ready' where id in (tests.id('cov_jpg'), tests.id('cov_pdf'));
select tests.login('danaFM');
set role authenticated;
select tests.throws(format('update public.courses set cover_file_id = %L where name = %L', tests.id('cov_pdf'), 'دوائر'), 'invalid:cover', '13M-2: a PDF is not a cover');
select tests.throws(format('update public.courses set cover_file_id = (select id from public.files where name = %L) where name = %L', 'صورة2.png', 'دوائر'), 'invalid:cover', '13M-2: an upload not finished is not a cover');
select tests.ok(tests.affected(format('update public.courses set cover_file_id = %L where name = %L', tests.id('cov_jpg'), 'دوائر')) = 1, '13M-2: her own picture');
select tests.ok((public.my_limits() ->> 'storage_used')::bigint >= 90000, '13M-2: the picture counts in her storage');
reset role;
-- another student's picture: refused by the foreign key (same owner)
select tests.login('reemFM');
set role authenticated;
select tests.affected(format('update public.courses set cover_file_id = %L where name = %L', tests.id('cov_jpg'), 'مادة 1'));
reset role;
select tests.ok((select cover_file_id is null from public.courses where owner = tests.id('reemFM') and name = 'مادة 1'), '13M-2: never another student''s picture (dropped)');
-- the picture is deleted → the course keeps no broken cover
delete from public.files where id = tests.id('cov_jpg');
select tests.ok((select cover_file_id is null and cover = 'engineering' from public.courses where owner = tests.id('danaFM') and name = 'دوائر'), '13M-2: deleting the picture drops it (the pattern stays)');
