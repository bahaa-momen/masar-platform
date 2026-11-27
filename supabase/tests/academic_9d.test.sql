-- =============================================================================
-- Phase 9D — conversations and messages (plan docs/phase9-plan.md §9D; Q-71 a). Runs after academic_9c.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.login('dana');
set role authenticated;
insert into public.ai_conversations (title) values ('رتّب يومي');
reset role;
insert into tests.ids select 'conv1', id from public.ai_conversations where owner = tests.id('dana') and title = 'رتّب يومي';

-- ---------------------------------------------------------------- 1. messages
select tests.login('dana');
set role authenticated;
insert into public.ai_messages (conversation_id, role, body) values (tests.id('conv1'), 'user', 'ماذا أذاكر اليوم؟');
insert into public.ai_messages (conversation_id, role, body, sources, actions) values (tests.id('conv1'), 'assistant', 'ابدأ بمراجعة محاضرة أوم.',
  '[{"kind":"lecture","id":"x","label":"المحاضرة 3"}]', '[{"type":"task","title":"راجع قانون أوم","due":"2026-11-16"}]');
select tests.ok((select count(*) = 2 and bool_and(owner = auth.uid()) from public.ai_messages where conversation_id = tests.id('conv1')), 'messages 9D: her question and the answer, hers');
select tests.ok((select jsonb_array_length(sources) = 1 and actions->0->>'type' = 'task' from public.ai_messages where role = 'assistant'), 'messages 9D: an answer keeps its sources and suggested actions');
select tests.throws(format($q$insert into public.ai_messages (conversation_id, role, body) values (%L, 'user', %L)$q$, tests.id('conv1'), repeat('x', 2001)), 'messages_user_short', 'messages 9D: her message is 2000 characters at most');
select tests.throws(format($q$insert into public.ai_messages (conversation_id, role, body) values (%L, 'system', 'x')$q$, tests.id('conv1')), 'check constraint', 'messages 9D: user or assistant only');
select tests.throws(format($q$insert into public.ai_messages (conversation_id, role, body, sources) values (%L, 'assistant', 'x', '{"a":1}')$q$, tests.id('conv1')), 'check constraint', 'messages 9D: sources are a list');
select tests.throws($$update public.ai_messages set body = 'changed'$$, 'permission denied', 'messages 9D: a message is never rewritten');
select tests.ok(tests.affected(format($q$update public.ai_conversations set title = 'يومي' where id = %L$q$, tests.id('conv1'))) = 1, 'conversations 9D: she renames one');
reset role;

-- ---------------------------------------------------------------- 2. Q-71: the last 200
select tests.login('dana');
set role authenticated;
insert into public.ai_conversations (title) select 'c' || g from generate_series(1, 200) g;
select tests.ok(tests.count('select id from public.ai_conversations') = 200, 'Q-71 9D: 200 conversations kept');
select tests.ok(tests.count(format('select id from public.ai_conversations where id = %L', tests.id('conv1'))) = 0
  and tests.count(format('select id from public.ai_messages where conversation_id = %L', tests.id('conv1'))) = 0, 'Q-71 9D: the oldest went, with its messages');
reset role;

-- ---------------------------------------------------------------- 3. isolation, staff, anon, D-04
insert into tests.ids select 'conv_any', id from public.ai_conversations where owner = tests.id('dana') limit 1;
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select id from public.ai_conversations') + tests.count('select id from public.ai_messages') = 0, 'isolation 9D: Eli reads none of Dana''s conversations');
select tests.ok(tests.affected('delete from public.ai_conversations') = 0, 'isolation 9D: nor deletes them');
select tests.throws(format($q$insert into public.ai_messages (conversation_id, role, body) values (%L, 'user', 'x')$q$, tests.id('conv_any')), 'foreign key', 'isolation 9D: Eli cannot write into her conversation');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select id from public.ai_conversations') + tests.count('select id from public.ai_messages') = 0, 'privacy 9D: the owner at AAL2 reads no conversation');
reset role;
set role anon;
select tests.throws($$select id from public.ai_messages$$, 'permission denied', 'anon 9D: no access');
reset role;
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_9d: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select id from public.ai_conversations') = 200, 'D-04 9D: read-only reads her conversations');
reset role;
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected('delete from public.ai_conversations') = 200, 'conversations 9D: she deletes them all');
reset role;

select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('ai_conversations','ai_messages')) = 8, 'catalog 9D: 4 policies on each table');
select tests.ok(not exists (select 1 from information_schema.column_privileges where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'UPDATE' and table_name = 'ai_messages'), 'catalog 9D: messages are never updated');

select format('PASS: %s assertions', count(*)) as result from tests.log;
