-- =============================================================================
-- Phase 7A — flashcard decks, flashcards, the review log and review settings
-- (plan docs/phase7-plan.md §7A, Q-48 … Q-54).
-- Runs right after academic_6c.test.sql in the same database (same tests.* helpers and accounts).
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. decks (Q-49)
select tests.login('dana');
set role authenticated;
insert into public.flashcard_decks (name, course_id) values ('Circuits — basics', tests.id('dana_course'));
insert into public.flashcard_decks (name) values ('Free deck');
select tests.ok(tests.count('select * from public.flashcard_decks') = 2 and (select bool_and(owner = auth.uid()) from public.flashcard_decks),
  '7A: Dana creates two decks (one on a course, one free); owner from the session');
select tests.throws($$insert into public.flashcard_decks (name) values ('Free deck')$$, 'flashcard_decks_name_unique', 'decks: one name once');
select tests.throws($$insert into public.flashcard_decks (name) values (' padded ')$$, 'check constraint', 'decks: a trimmed name');
select tests.throws($$insert into public.flashcard_decks (name) values ('')$$, 'check constraint', 'decks: a name is required');
select tests.throws(format($q$insert into public.flashcard_decks (owner, name) values (%L, 'forged')$q$, tests.id('eli')), 'permission denied', 'decks: the owner is never written');
reset role;
insert into tests.ids select 'deck_c', id from public.flashcard_decks where owner = tests.id('dana') and name = 'Circuits — basics';
insert into tests.ids select 'deck_f', id from public.flashcard_decks where owner = tests.id('dana') and name = 'Free deck';

-- a second course and lecture of Dana's, to test the lecture rule and course deletion
select tests.login('dana');
set role authenticated;
insert into public.courses (semester_id, name, code) values (tests.id('dana_sem'), 'Review temp', 'RV700');
insert into public.lectures (course_id, title, starts_at) select id, 'Temp lecture', '2026-11-10 10:00+02' from public.courses where code = 'RV700';
reset role;
insert into tests.ids select 'rv_course', id from public.courses where owner = tests.id('dana') and code = 'RV700';
insert into tests.ids select 'rv_lec', id from public.lectures where owner = tests.id('dana') and title = 'Temp lecture';

-- ---------------------------------------------------------------- 2. cards
select tests.login('dana');
set role authenticated;
insert into public.flashcards (deck_id, lecture_id, front, back, topic)
  values (tests.id('deck_c'), tests.id('dana_lec1'), 'Ohm''s law?', 'V = I·R', 'Ohm');
-- the bulk paste (Q-54): one insert, all or nothing
insert into public.flashcards (deck_id, front, back, topic)
  values (tests.id('deck_c'), 'KCL?', 'Σ currents in = Σ out', 'Kirchhoff'), (tests.id('deck_c'), 'KVL?', 'Σ voltages around a loop = 0', 'Kirchhoff');
select tests.throws(format($q$insert into public.flashcards (deck_id, front, back) values (%L, 'ok', 'ok'), (%L, '   ', 'empty front')$q$, tests.id('deck_c'), tests.id('deck_c')),
  'check constraint', 'Q-54: a bulk paste with one bad line saves nothing');
select tests.ok(tests.count('select * from public.flashcards') = 3, '7A: three cards; the failed paste added none');
select tests.ok((select bool_and(due_on is null and reps = 0 and review_count = 0 and ease = 2.50 and interval_days = 0) from public.flashcards),
  'Q-48: a new card has no schedule yet (new, ease 2.5)');
select tests.throws(format($q$insert into public.flashcards (deck_id, lecture_id, front, back) values (%L, %L, 'q', 'a')$q$, tests.id('deck_c'), tests.id('rv_lec')),
  'invalid:card_lecture', 'Q-49: a card''s lecture is of the deck''s course');
insert into public.flashcards (deck_id, lecture_id, front, back) values (tests.id('deck_f'), tests.id('rv_lec'), 'Free q', 'Free a');
select tests.ok(tests.count('select * from public.flashcards where lecture_id is not null') = 2, 'Q-49: a free deck takes a lecture of any of her courses');
select tests.throws(format($q$update public.flashcard_decks set course_id = %L where id = %L$q$, tests.id('dana_course'), tests.id('deck_f')),
  'invalid:deck_lectures', 'Q-49: a deck''s course cannot change while a card names a lecture of another course');
select tests.throws($$update public.flashcards set front = repeat('x', 2001) where topic = 'Ohm'$$, 'check constraint', 'cards: 2000 characters at most');
select tests.throws($$update public.flashcards set topic = repeat('x', 81) where topic = 'Ohm'$$, 'check constraint', 'cards: a topic of 80 characters at most');
select tests.throws($$update public.flashcards set due_on = current_date where topic = 'Ohm'$$, 'cards_reviewed', 'cards: a schedule only with a review');
select tests.throws($$update public.flashcards set ease = 5 where topic = 'Ohm'$$, 'check constraint', 'cards: ease between 1.3 and 3.0');
reset role;
insert into tests.ids select 'card_ohm', id from public.flashcards where owner = tests.id('dana') and topic = 'Ohm';
insert into tests.ids select 'card_kcl', id from public.flashcards where owner = tests.id('dana') and front = 'KCL?';

-- ---------------------------------------------------------------- 3. reviews (Q-48)
select tests.login('dana');
set role authenticated;
select public.flashcard_review(tests.id('card_ohm'), 0, 'hard', 1, 2.35, current_date + 1, current_date);
select tests.ok((select reps = 1 and interval_days = 1 and ease = 2.35 and due_on = current_date + 1 and review_count = 1 and last_rating = 'hard'
  from public.flashcards where id = tests.id('card_ohm')), 'Q-48: a review saves the new schedule');
select tests.ok((select count(*) = 1 and bool_and(was_new and interval_before = 0 and interval_after = 1 and rating = 'hard' and reviewed_on = current_date)
  from public.card_reviews where card_id = tests.id('card_ohm')), 'log: one line per review, with the interval before and after');
select tests.throws(format($q$select public.flashcard_review(%L, 0, 'easy', 3, 2.6, current_date + 3, current_date)$q$, tests.id('card_ohm')),
  'invalid:stale', 'review: a second answer to the same view is refused (double click / another device)');
select public.flashcard_review(tests.id('card_ohm'), 1, 'easy', 3, 2.45, current_date + 3, current_date);
select public.flashcard_review(tests.id('card_ohm'), 2, 'again', 0, 2.25, current_date, current_date);
select tests.ok((select reps = 0 and lapses = 1 and interval_days = 0 and due_on = current_date and review_count = 3 from public.flashcards where id = tests.id('card_ohm')),
  'Q-48: "again" brings a learned card back today and counts a lapse');
select tests.ok((select count(*) = 3 and count(*) filter (where was_new) = 1 from public.card_reviews where card_id = tests.id('card_ohm')), 'log: complete, only the first review was of a new card');
select tests.throws(format($q$select public.flashcard_review(%L, 0, 'easy', 3, 2.6, current_date + 4, current_date)$q$, tests.id('card_kcl')),
  'invalid:review', 'review: the due day is the day + the interval');
select tests.throws(format($q$select public.flashcard_review(%L, 0, 'again', 2, 2.3, current_date + 2, current_date)$q$, tests.id('card_kcl')),
  'invalid:review', 'review: "again" means today');
select tests.throws(format($q$select public.flashcard_review(%L, 0, 'easy', 3, 2.6, current_date + 13, current_date + 10)$q$, tests.id('card_kcl')),
  'invalid:review', 'review: the day is today (± one day for time zones)');
select tests.throws(format($q$select public.flashcard_review(%L, 0, 'great', 3, 2.6, current_date + 3, current_date)$q$, tests.id('card_kcl')),
  'invalid:review', 'review: three answers only');
select tests.throws(format($q$select public.flashcard_review(%L, 0, 'easy', 400, 2.6, current_date + 400, current_date)$q$, tests.id('card_kcl')),
  'check constraint', 'review: an interval of a year at most');
select tests.throws(format($q$select public.flashcard_review(%L, 0, 'easy', 3, 9, current_date + 3, current_date)$q$, tests.id('card_kcl')),
  'check constraint', 'review: ease stays within its bounds');
select tests.ok(tests.count(format('select * from public.card_reviews where card_id = %L', tests.id('card_kcl'))) = 0, 'review: a refused review writes nothing');
select tests.throws(format($q$update public.card_reviews set rating = 'easy' where card_id = %L$q$, tests.id('card_ohm')), 'permission denied', 'log: append-only (no update)');
select tests.throws(format($q$select public.flashcard_review(%L, 0, 'easy', 3, 2.6, current_date + 3, current_date)$q$, gen_random_uuid()),
  'notFound', 'review: an unknown card');
reset role;

-- ---------------------------------------------------------------- 4. settings (Q-53)
select tests.login('dana');
set role authenticated;
insert into public.review_settings default values;
select tests.ok((select new_per_day = 20 from public.review_settings), 'Q-53: 20 new cards a day by default');
select tests.throws($$insert into public.review_settings (new_per_day) values (5)$$, 'limit:review_settings', 'settings: one row per student');
select tests.ok(tests.affected($$update public.review_settings set new_per_day = 35$$) = 1, 'Q-53: Dana changes it');
select tests.throws($$update public.review_settings set new_per_day = 0$$, 'check constraint', 'settings: 1 to 200');
select tests.throws($$update public.review_settings set new_per_day = 201$$, 'check constraint', 'settings: 1 to 200');
reset role;

-- ---------------------------------------------------------------- 5. isolation, staff, gate (§42)
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.flashcard_decks') + tests.count('select * from public.flashcards')
  + tests.count('select * from public.card_reviews') + tests.count('select * from public.review_settings') = 0, 'isolation 7A: Eli sees none of Dana''s decks, cards, reviews or settings');
select tests.ok(tests.count(format('select * from public.flashcards where id = %L', tests.id('card_ohm'))) = 0, 'isolation 7A: not even by the card''s id');
select tests.ok(tests.affected(format($q$update public.flashcards set back = 'hacked' where id = %L$q$, tests.id('card_ohm')))
  + tests.affected(format($q$delete from public.flashcards where id = %L$q$, tests.id('card_ohm')))
  + tests.affected(format($q$update public.flashcard_decks set name = 'hacked' where id = %L$q$, tests.id('deck_c')))
  + tests.affected(format($q$delete from public.flashcard_decks where id = %L$q$, tests.id('deck_c')))
  + tests.affected('delete from public.card_reviews') + tests.affected('update public.review_settings set new_per_day = 1') = 0,
  'isolation 7A: Eli cannot change or delete them');
select tests.throws(format($q$select public.flashcard_review(%L, 3, 'easy', 3, 2.6, current_date + 3, current_date)$q$, tests.id('card_ohm')),
  'notFound', 'isolation 7A: Eli cannot review Dana''s card');
select tests.throws(format($q$insert into public.flashcards (deck_id, front, back) values (%L, 'q', 'a')$q$, tests.id('deck_c')), 'foreign key',
  'isolation 7A: Eli cannot add a card to Dana''s deck');
select tests.throws(format($q$insert into public.flashcard_decks (name, course_id) values ('x', %L)$q$, tests.id('dana_course')), 'foreign key',
  'isolation 7A: Eli cannot put a deck on Dana''s course');
select tests.throws(format($q$insert into public.card_reviews (card_id, rating, was_new, interval_before, interval_after, due_after, reviewed_on) values (%L, 'easy', true, 0, 3, current_date, current_date)$q$, tests.id('card_ohm')),
  'foreign key', 'isolation 7A: Eli cannot write into Dana''s log');
insert into public.flashcard_decks (name) values ('Eli deck');
select tests.ok(tests.count('select * from public.flashcard_decks') = 1, 'isolation 7A: Eli has his own deck');
delete from public.flashcard_decks;
reset role;
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.throws($$insert into public.flashcard_decks (name) values ('pending')$$, 'row-level security', 'gate 7A: a suspended student cannot write');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select * from public.flashcards$$, 'permission denied', 'anon 7A: no access');
select tests.throws(format($q$select public.flashcard_review(%L, 3, 'easy', 3, 2.6, current_date + 3, current_date)$q$, tests.id('card_ohm')), 'permission denied', 'anon 7A: cannot review');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.flashcard_decks') + tests.count('select * from public.flashcards') + tests.count('select * from public.card_reviews') = 0,
  'privacy 7A: the owner at AAL2 sees nothing');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.flashcards') + tests.count('select * from public.card_reviews') = 0, 'privacy 7A: a supervisor sees nothing');
reset role;

-- ---------------------------------------------------------------- 6. read-only and locked (D-04)
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_7a: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.flashcards') = 4 and tests.count('select * from public.card_reviews') = 3, 'D-04 7A: read-only can read cards and the log');
select tests.ok(tests.count(format('select * from public.card_reviews where card_id = %L', tests.id('card_kcl'))) = 0, 'D-04 7A: the refused review wrote nothing');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.flashcards') = 0, '13L/D-04 7A: suspended hides them');
reset role;
select tests.ok((select count(*) from public.flashcards where owner = tests.id('dana')) = 4, '13L/D-04 7A: suspended deletes nothing');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');

-- ---------------------------------------------------------------- 7. what deletions do
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format('delete from public.courses where id = %L', tests.id('rv_course'))) = 1, 'delete: Dana deletes the course (step)');
select tests.ok((select lecture_id is null from public.flashcards where front = 'Free q'), 'delete: a deleted lecture leaves its cards, without the lecture');
select tests.ok(tests.affected(format('delete from public.flashcards where id = %L', tests.id('card_ohm'))) = 1
  and tests.count('select * from public.card_reviews') = 0, 'delete: a deleted card takes its log with it');
select tests.ok(tests.affected(format('delete from public.flashcard_decks where id = %L', tests.id('deck_c'))) = 1
  and tests.count('select * from public.flashcards') = 1, 'delete: a deleted deck takes its cards with it');
reset role;

-- ---------------------------------------------------------------- 8. catalog
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('flashcard_decks','flashcards','card_reviews','review_settings')) = 16,
  'catalog 7A: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('flashcard_decks','flashcards','card_reviews','review_settings')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 7A: every policy is owner + content gate, none mentions staff');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public'
  and table_name in ('flashcard_decks','flashcards','card_reviews','review_settings') and grantee = 'anon'), 'catalog 7A: anon holds no rights');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE')
  and table_name in ('flashcard_decks','flashcards','card_reviews','review_settings') and column_name in ('owner','id','created_at','updated_at')),
  'catalog 7A: owners, ids and times are never writable');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated'
  and table_name = 'card_reviews' and privilege_type = 'UPDATE'), 'catalog 7A: the review log cannot be edited');
select tests.ok((select prosecdef = false from pg_proc where proname = 'flashcard_review'), 'catalog 7A: the review function runs as the student (RLS applies)');

select format('PASS: %s assertions', count(*)) as result from tests.log;
