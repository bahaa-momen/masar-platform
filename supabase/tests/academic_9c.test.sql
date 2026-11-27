-- =============================================================================
-- Phase 9C — generated cards / questions (origin + source, label kept for good) and saved summaries
-- (plan docs/phase9-plan.md §9C; Q-70 a). Runs right after academic_9b.test.sql.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.login('dana');
set role authenticated;
insert into public.files (name, mime_type, size_bytes) values ('lecture-9c.pdf', 'application/pdf', 1000);
insert into public.flashcard_decks (name) values ('مجموعة 9C');
reset role;
insert into tests.ids select 'g_file', id from public.files where owner = tests.id('dana') and name = 'lecture-9c.pdf';
insert into tests.ids select 'g_deck', id from public.flashcard_decks where owner = tests.id('dana') and name = 'مجموعة 9C';

-- ---------------------------------------------------------------- 1. cards and questions with their source
select tests.login('dana');
set role authenticated;
insert into public.flashcards (deck_id, front, back, origin, source_file_id, source_page) values (tests.id('g_deck'), 'ما قانون أوم؟', 'V = I × R', 'ai', tests.id('g_file'), 3);
select tests.ok((select origin = 'ai' and source_file_id = tests.id('g_file') and source_page = 3 from public.flashcards where front = 'ما قانون أوم؟'), 'cards 9C: a generated card keeps its origin, file and page');
insert into public.flashcards (deck_id, front, back) values (tests.id('g_deck'), 'manual 9C', 'x');
select tests.ok((select origin = 'manual' from public.flashcards where front = 'manual 9C'), 'cards 9C: a card written by hand is "manual" by default');
select tests.throws(format($q$insert into public.flashcards (deck_id, front, back, source_file_id) values (%L, 'f', 'b', %L)$q$, tests.id('g_deck'), tests.id('g_file')), 'cards_source_ai', 'cards 9C: only a generated card has a source');
select tests.throws(format($q$insert into public.flashcards (deck_id, front, back, origin) values (%L, 'f', 'b', 'robot')$q$, tests.id('g_deck')), 'check constraint', 'cards 9C: manual or ai only');
select tests.throws($$update public.flashcards set origin = 'manual' where front = 'ما قانون أوم؟'$$, 'permission denied', 'Q-70 9C: the "generated" label cannot be removed');
select tests.throws(format($q$update public.flashcards set source_file_id = null where front = %L$q$, 'ما قانون أوم؟'), 'permission denied', 'Q-70 9C: nor its source');
select tests.ok(tests.affected($$update public.flashcards set back = 'V = I·R (edited)' where front = 'ما قانون أوم؟'$$) = 1
  and (select origin = 'ai' from public.flashcards where front = 'ما قانون أوم؟'), 'Q-70 9C: she edits a generated card; it stays generated');
insert into public.practice_questions (kind, prompt, options, correct, origin, source_file_id, source_page) values ('mcq', 'وحدة المقاومة؟', array['أوم','فولت','أمبير'], 0, 'ai', tests.id('g_file'), 2);
select tests.ok((select origin = 'ai' and source_page = 2 from public.practice_questions where prompt = 'وحدة المقاومة؟'), 'questions 9C: a generated question keeps its origin and source');
select tests.throws($$update public.practice_questions set origin = 'manual' where prompt = 'وحدة المقاومة؟'$$, 'permission denied', 'Q-70 9C: a question''s label cannot be removed');
select tests.throws(format($q$insert into public.practice_questions (kind, prompt, correct, source_page) values ('true_false', 'x', 1, 4)$q$), 'questions_source_ai', 'questions 9C: only a generated question has a source page');
reset role;

-- ---------------------------------------------------------------- 2. summaries (P-17)
select tests.login('dana');
set role authenticated;
insert into public.ai_summaries (file_id, title, body, from_page, to_page) values (tests.id('g_file'), 'ملخص المحاضرة 3', 'قانون أوم يربط الجهد بالتيار والمقاومة.', 1, 4);
select tests.ok((select owner = auth.uid() from public.ai_summaries where title = 'ملخص المحاضرة 3'), 'summaries 9C: Dana keeps a summary (owner from the session)');
select tests.throws(format($q$insert into public.ai_summaries (title, body, from_page, to_page) values ('t', 'b', 5, 2)$q$), 'summaries_pages', 'summaries 9C: from ≤ to');
select tests.throws($$insert into public.ai_summaries (title, body) values ('   ', 'b')$$, 'check constraint', 'summaries 9C: a title is needed');
select tests.throws(format($q$insert into public.ai_summaries (title, body) values ('t', %L)$q$, repeat('x', 20001)), 'check constraint', 'summaries 9C: 20 000 characters at most');
select tests.ok(tests.affected($$update public.ai_summaries set title = 'ملخص أوم' where title = 'ملخص المحاضرة 3'$$) = 1, 'summaries 9C: she renames it');
select tests.throws($$update public.ai_summaries set file_id = null$$, 'permission denied', 'summaries 9C: the source is not rewritten');
reset role;

-- ---------------------------------------------------------------- 3. isolation (§42), staff, anon
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select id from public.ai_summaries') = 0, 'isolation 9C: Eli reads none of Dana''s summaries');
select tests.ok(tests.affected('update public.ai_summaries set title = ''x''') + tests.affected('delete from public.ai_summaries') = 0, 'isolation 9C: nor changes or deletes them');
select tests.throws(format($q$insert into public.flashcards (deck_id, front, back, origin, source_file_id) values (%L, 'f', 'b', 'ai', %L)$q$, tests.id('g_deck'), tests.id('g_file')), 'foreign key', 'isolation 9C: Eli cannot point a card at Dana''s deck or file');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select id from public.ai_summaries') = 0, 'privacy 9C: the owner at AAL2 reads no summary');
reset role;
set role anon;
select tests.throws($$select id from public.ai_summaries$$, 'permission denied', 'anon 9C: no access');
reset role;

-- ---------------------------------------------------------------- 4. read-only and locked (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_9c: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.ai_summaries') = 1, 'D-04 9C: read-only still reads her summaries');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.ai_summaries') = 0, '13L/D-04 9C: suspended hides them');
reset role;
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- ---------------------------------------------------------------- 5. the source file deleted: items kept, link cleared, label kept
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format('delete from public.files where id = %L', tests.id('g_file'))) = 1, 'source 9C: Dana deletes the source file (step)');
select tests.ok((select origin = 'ai' and source_file_id is null and source_page = 3 from public.flashcards where front = 'ما قانون أوم؟')
  and (select origin = 'ai' and source_file_id is null from public.practice_questions where prompt = 'وحدة المقاومة؟')
  and (select file_id is null from public.ai_summaries where title = 'ملخص أوم'), 'source 9C: the card, question and summary stay, still generated, without the link');
delete from public.ai_summaries;
delete from public.practice_questions where prompt = 'وحدة المقاومة؟';
delete from public.flashcard_decks where id = tests.id('g_deck');
reset role;

-- ---------------------------------------------------------------- 6. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename = 'ai_summaries') = 4, 'catalog 9C: exactly 4 policies on ai_summaries');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'UPDATE'
  and table_name in ('flashcards','practice_questions') and column_name in ('origin','source_file_id','source_page')), 'catalog 9C: origin and source are never updatable (Q-70)');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name = 'ai_summaries' and grantee = 'anon'), 'catalog 9C: anon holds no rights');

select format('PASS: %s assertions', count(*)) as result from tests.log;
