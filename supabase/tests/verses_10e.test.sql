-- =============================================================================
-- Phase 10E — the verses page (plan claude/خطة-المرحلة10.md, Q-86 a). Runs last, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.ok((select count(*) = 8 and bool_and(approved and active) from public.section_verses), '10E: the 8 approved verses are seeded, approved and active');
select tests.ok((select count(*) from public.section_verses where 'home' = any(sections)) = 1, '10E: the home verse is there');

-- a student reads approved, active verses only; never who wrote them; writes nothing
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.section_verses') = 8, '10E: a subscriber reads the approved verses');
select tests.throws('select created_by from public.section_verses', 'permission denied', '10E: who wrote one is not readable');
select tests.throws($$select public.admin_verse_save(null, array['tasks'], 2, '286', true, 'x', 'البقرة: ٢٨٦', true, true)$$, 'mfa_required', '10E: a student cannot write one');
select tests.throws($$insert into public.section_verses (sections, surah, ayah, body, ref) values (array['tasks'], 1, '1', 'x', 'y')$$, 'permission denied', '10E: no direct insert');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_verse_save(null, array['tasks'], 2, '286', true, 'x', 'y', true, true)$$, 'forbidden', '10E: an admin without announcements.manage cannot');
reset role;
set role anon;
select tests.throws('select id from public.section_verses', 'permission denied', 'anon 10E: no access');
reset role;

-- the owner adds one (not approved yet), edits it, approves it, hides it — all audited
select tests.login('owner', 'aal2');
set role authenticated;
create temp table v10e (id uuid);
grant all on v10e to authenticated;
insert into v10e select public.admin_verse_save(null, array['tasks','exams'], 2, '286', true, 'لَا يُكَلِّفُ ٱللَّهُ نَفْسًا إِلَّا وُسْعَهَا', 'البقرة: ٢٨٦', false, true);
select tests.ok(tests.count('select id from public.section_verses') = 9, '10E: the owner reads every verse, approved or not');
select tests.throws($$select public.admin_verse_save(null, array['nowhere'], 2, '286', true, 'x', 'y', false, true)$$, 'invalid:sections', '10E: unknown section refused');
select tests.throws($$select public.admin_verse_save(null, array[]::text[], 2, '286', true, 'x', 'y', false, true)$$, 'invalid:sections', '10E: at least one section');
select tests.throws($$select public.admin_verse_save(null, array['tasks'], 115, '1', false, 'x', 'y', false, true)$$, 'invalid:surah', '10E: surah 1–114');
select tests.throws($$select public.admin_verse_save(null, array['tasks'], 2, '28a', false, 'x', 'y', false, true)$$, 'invalid:ayah', '10E: ayah is a number or a range');
select tests.throws($$select public.admin_verse_save(null, array['tasks'], 2, '286', false, '   ', 'y', false, true)$$, 'invalid:body', '10E: the text is not empty');
select tests.throws($$select public.admin_verse_save(null, array['tasks'], 2, '286', false, repeat('ب', 601), 'y', false, true)$$, 'invalid:body', '10E: 600 characters at most');
reset role;
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count($$select id from public.section_verses where 'tasks' = any(sections)$$) = 1, 'Q-86: before approval the new verse does not reach the student (only the seeded tasks verse)');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_verse_save((select id from v10e), array['tasks','exams'], 2, '286', true, 'لَا يُكَلِّفُ ٱللَّهُ نَفْسًا إِلَّا وُسْعَهَا', 'البقرة: ٢٨٦', true, true);
reset role;
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count($$select id from public.section_verses where 'tasks' = any(sections)$$) = 2, 'Q-86: approved → the student reads it');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_verse_save((select id from v10e), array['tasks','exams'], 2, '286', true, 'لَا يُكَلِّفُ ٱللَّهُ نَفْسًا إِلَّا وُسْعَهَا', 'البقرة: ٢٨٦', true, false);
reset role;
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count($$select id from public.section_verses where 'tasks' = any(sections)$$) = 1, '10E: hidden → the student no longer reads it');
reset role;
select tests.ok((select count(*) from public.audit_log where target_kind = 'verse' and target_id = (select id::text from v10e)) = 3
  and exists (select 1 from public.audit_log where action = 'verse.create' and target_id = (select id::text from v10e)), '10E: create + 2 edits audited');
-- read-only (D-04) still reads them; locked reads none
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L verses_10e: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.section_verses') = 8, 'D-04 10E: read-only still reads the verses');
reset role;
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
delete from public.section_verses where id = (select id from v10e);

select format('PASS: %s assertions', count(*)) as result from tests.log;
