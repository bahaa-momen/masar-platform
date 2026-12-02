-- =============================================================================
-- Phase 9A — file_texts and file_text_search (plan docs/phase9-plan.md §9A, Q-69 a).
-- Runs right after academic_8c.test.sql.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. the folding matches the browser's
select tests.ok(private.fold('المُحاضَرةُ الأولى') = 'المحاضره الاولي', 'fold 9A: diacritics out, ة → ه, أ → ا, ى → ي');
select tests.ok(private.fold('إِنَّ آدمَ ـــ Ohm') = 'ان ادم  ohm', 'fold 9A: إ آ → ا, tatweel out, lower case');
select tests.ok(private.fold('ﻗﺎﻧﻮﻥ') = 'قانون', 'fold 9A: Arabic presentation forms (as PDFs often hold them) become plain letters');

-- ---------------------------------------------------------------- 2. Dana stores the text of her files
select tests.login('dana');
set role authenticated;
insert into public.files (name, mime_type, size_bytes) values ('circuits-9a.pdf', 'application/pdf', 1200);
insert into public.files (name, mime_type, size_bytes) values ('scan-9a.pdf', 'application/pdf', 900);
insert into public.files (name, mime_type, size_bytes) values ('notes-9a.txt', 'text/plain', 300);
reset role;
insert into tests.ids select 'ft_pdf', id from public.files where owner = tests.id('dana') and name = 'circuits-9a.pdf';
insert into tests.ids select 'ft_scan', id from public.files where owner = tests.id('dana') and name = 'scan-9a.pdf';
insert into tests.ids select 'ft_txt', id from public.files where owner = tests.id('dana') and name = 'notes-9a.txt';
select tests.login('dana');
set role authenticated;
insert into public.file_texts (file_id, status, extractor, pages, page_count)
  values (tests.id('ft_pdf'), 'ok', 'pdf', array['Chapter 1: Ohm''s law. V = I × R', 'قانونُ كيرشوف للجهد: مجموع الجهود في المسار المغلق يساوي صفرًا', 'Thevenin equivalent circuit'], 3);
select tests.ok((select owner = auth.uid() and cardinality(pages) = 3 and folded_all like '%قانون كيرشوف%' from public.file_texts where file_id = tests.id('ft_pdf')),
  'texts 9A: Dana stores the pages of her PDF; the database folds them (owner from the session)');
insert into public.file_texts (file_id, status, extractor, page_count) values (tests.id('ft_scan'), 'empty', 'pdf', 4);
select tests.ok((select status = 'empty' and pages = '{}' and folded_all = '' from public.file_texts where file_id = tests.id('ft_scan')), 'texts 9A: a scan without a text layer is recorded as empty');
select tests.throws(format($q$insert into public.file_texts (file_id, status, extractor) values (%L, 'ok', 'text')$q$, tests.id('ft_txt')), 'file_texts_status_pages', 'texts 9A: "ok" needs at least one page');
select tests.throws(format($q$insert into public.file_texts (file_id, status, extractor, pages) values (%L, 'empty', 'text', '{x}')$q$, tests.id('ft_txt')), 'file_texts_status_pages', 'texts 9A: "empty" has no pages');
select tests.throws(format($q$insert into public.file_texts (file_id, status, extractor, pages) values (%L, 'ok', 'text', array[repeat('x', 20001)])$q$, tests.id('ft_txt')), 'check constraint', 'texts 9A: a page holds 20 000 characters at most');
select tests.throws(format($q$insert into public.file_texts (file_id, status, extractor, pages) values (%L, 'ok', 'text', array_fill('x'::text, array[2001]))$q$, tests.id('ft_txt')), 'check constraint', 'texts 9A: 2000 pages at most');
select tests.throws(format($q$insert into public.file_texts (file_id, status, extractor, pages) values (%L, 'ok', 'text', array_fill(repeat('x', 20000), array[51]))$q$, tests.id('ft_txt')), 'check constraint', 'texts 9A: 1 000 000 characters at most');
select tests.throws(format($q$insert into public.file_texts (file_id, status, extractor, pages) values (%L, 'ok', 'odt', '{x}')$q$, tests.id('ft_txt')), 'check constraint', 'texts 9A: known extractors only');
select tests.throws(format($q$insert into public.file_texts (file_id, status, extractor, pages) values (%L, 'ok', 'text', '{again}')$q$, tests.id('ft_pdf')), 'file_texts_file_unique', 'texts 9A: one row per file');
select tests.throws(format($q$insert into public.file_texts (file_id, status, extractor, pages, folded_all) values (%L, 'ok', 'text', '{x}', 'forged')$q$, tests.id('ft_txt')), 'permission denied', 'texts 9A: the search column is never written by the student');
select tests.throws(format($q$insert into public.file_texts (owner, file_id, status, extractor, pages) values (%L, %L, 'ok', 'text', '{x}')$q$, tests.id('eli'), tests.id('ft_txt')), 'permission denied', 'texts 9A: the owner is never written');
insert into public.file_texts (file_id, status, extractor, pages, page_count) values (tests.id('ft_txt'), 'ok', 'text', array['Lab report: measure the resistance first'], 1);
-- re-indexing rewrites the row and its search column
update public.file_texts set pages = array['Lab report: measure the CURRENT first'] where file_id = tests.id('ft_txt');
select tests.ok((select folded_all = 'lab report: measure the current first' from public.file_texts where file_id = tests.id('ft_txt')), 'texts 9A: an update re-folds the search column');
reset role;

-- ---------------------------------------------------------------- 3. the search
select tests.login('dana');
set role authenticated;
select tests.ok((select count(*) = 1 and bool_and(r_file = tests.id('ft_pdf') and r_page = 2) from public.file_text_search('كيرشوف')), 'search 9A: a word inside page 2 of her PDF');
select tests.ok((select count(*) = 1 and bool_and(r_page = 2) from public.file_text_search('قانون كيرشوف')), 'search 9A: every word must be on the page');
select tests.ok((select count(*) from public.file_text_search('كيرشوف Ohm')) = 0, 'search 9A: words on different pages do not match one page');
select tests.ok((select count(*) = 1 from public.file_text_search('المسار المغلق يساوي صفرا')), 'search 9A: diacritics and letter forms folded in the query and the text (صفرًا = صفرا)');
select tests.ok((select count(*) = 1 and bool_and(r_file = tests.id('ft_txt')) from public.file_text_search('CURRENT')), 'search 9A: letter case ignored');
select tests.ok((select count(*) = 0 from public.file_text_search('resistance')), 'search 9A: the replaced text is no longer found');
select tests.ok((select count(*) = 0 from public.file_text_search('V')) and (select count(*) = 0 from public.file_text_search('  ')), 'search 9A: nothing for an empty query or one without a 3-letter word');
select tests.ok((select count(*) = 0 from public.file_text_search('100%_')), 'search 9A: % and _ are plain characters, not wildcards');
select tests.ok((select string_agg(r_page::text, ',' order by r_exact desc, r_page) from public.file_text_search('circuit')) = '3', 'search 9A: the page text comes back to show a snippet');
select tests.ok((select bool_and(r_body like 'Thevenin%') from public.file_text_search('Thevenin equivalent')), 'search 9A: the page text is returned unfolded');
reset role;

-- ---------------------------------------------------------------- 4. isolation (§42), staff, anon
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select id from public.file_texts') = 0 and (select count(*) from public.file_text_search('كيرشوف')) = 0, 'isolation 9A: Eli reads none of Dana''s texts, and his search finds none');
select tests.ok(tests.affected('update public.file_texts set truncated = true') + tests.affected('delete from public.file_texts') = 0, 'isolation 9A: Eli cannot change or delete them');
select tests.throws(format($q$insert into public.file_texts (file_id, status, extractor, pages) values (%L, 'ok', 'text', '{x}')$q$, tests.id('ft_scan')), 'foreign key', 'isolation 9A: Eli cannot attach a text to Dana''s file');
reset role;
select tests.login('fay');
set role authenticated;
select tests.ok((select count(*) from public.file_text_search('كيرشوف')) = 0, 'gate 9A: a pending student finds nothing');
reset role;
set role anon;
select tests.throws($$select id from public.file_texts$$, 'permission denied', 'anon 9A: no access to the table');
select tests.throws($$select * from public.file_text_search('كيرشوف')$$, 'permission denied', 'anon 9A: no search');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select id from public.file_texts') = 0 and (select count(*) from public.file_text_search('كيرشوف')) = 0, 'privacy 9A: the owner at AAL2 reads no file text');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select id from public.file_texts') = 0, 'privacy 9A: a supervisor reads no file text');
reset role;

-- ---------------------------------------------------------------- 5. read-only and locked (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_9a: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok((select count(*) from public.file_text_search('كيرشوف')) = 1, 'D-04 9A: read-only still searches');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.file_texts') = 0 and (select count(*) from public.file_text_search('كيرشوف')) = 0, '13L/D-04 9A: suspended hides them');
reset role;
select tests.ok((select count(*) from public.file_texts where owner = tests.id('dana')) = 3, '13L/D-04 9A: suspended deletes nothing');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- ---------------------------------------------------------------- 6. deleting the file deletes its text
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format('delete from public.files where id = %L', tests.id('ft_pdf'))) = 1, 'texts 9A: Dana deletes the file (step)');
select tests.ok(tests.count('select id from public.file_texts') = 2 and (select count(*) from public.file_text_search('كيرشوف')) = 0, 'texts 9A: its text went with it');
select tests.ok(tests.affected(format('delete from public.file_texts where file_id = %L', tests.id('ft_txt'))) = 1, 'texts 9A: she can delete a text alone (re-index)');
delete from public.files where id in (tests.id('ft_scan'), tests.id('ft_txt'));
reset role;
select tests.ok((select count(*) from public.file_texts where owner = tests.id('dana')) = 0, 'texts 9A: clean');

-- ---------------------------------------------------------------- 7. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'file_texts') = 4, 'catalog 9A: exactly 4 policies on file_texts');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename = 'file_texts'
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd <> 'SELECT' and (coalesce(qual, '') || coalesce(with_check, '')) !~ 'can_write_content'))), 'catalog 9A: owner + content gate, none mentions staff');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name = 'file_texts' and grantee = 'anon'), 'catalog 9A: anon holds no rights');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE')
  and table_name = 'file_texts' and column_name in ('owner','id','folded_all','created_at','updated_at')), 'catalog 9A: owner, id, search column and times are never writable');
select tests.ok((select not p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'file_text_search'), 'catalog 9A: the search runs with the caller''s rights (RLS applies)');
select tests.ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'file_texts' and indexdef ~ 'gin_trgm_ops'), 'catalog 9A: the trigram index exists');

select format('PASS: %s assertions', count(*)) as result from tests.log;
