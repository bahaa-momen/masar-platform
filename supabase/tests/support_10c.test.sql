-- =============================================================================
-- Phase 10C — support tickets and feedback (Q-77 a, Q-81 a, Q-82, Q-83 a, Q-84 a). Runs last, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'fay10c@test.local', '{"display_name":"Fay"}', '{}');
insert into tests.ids select 'fay10c', id from auth.users where email = 'fay10c@test.local';

select tests.ok((select count(*) from public.ticket_categories where builtin and active) = 6, 'Q-82: six ready categories');
select tests.ok((select count(*) from public.support_tickets) = 0 and (select count(*) from public.feedback) = 0, '10C N-2: no ticket or feedback invented');
set role anon;
select tests.throws('select * from public.support_tickets', 'permission denied', 'anon 10C: tickets are not readable');
select tests.throws($$select public.support_open(gen_random_uuid(), 'x', 'y')$$, 'permission denied', 'anon 10C: cannot open a ticket');
reset role;

-- ---------------------------------------------------------------- the student opens a ticket
select tests.login('dana');
set role authenticated;
select tests.throws($$select public.support_open(gen_random_uuid(), 'مشكلة', 'نص')$$, 'invalid:category', '10C: an unknown category refused');
select tests.throws(format($q$select public.support_open(%L, 'ab', 'نص')$q$, (select id from public.ticket_categories where position = 2)), 'invalid:subject', '10C: a subject needs 3 letters');
select tests.throws(format($q$select public.support_open(%L, 'مشكلة الرفع', '   ')$q$, (select id from public.ticket_categories where position = 2)), 'invalid:body', '10C: the message is required');
create temp table t10c (k text primary key, v uuid);
grant all on t10c to authenticated;
insert into t10c select 't1', (public.support_open((select id from public.ticket_categories where position = 2), ' لا أستطيع رفع ملف ', 'يظهر خطأ عند الرفع') ->> 'ticket')::uuid;
select tests.ok(tests.count('select * from public.support_tickets') = 1 and (select subject = 'لا أستطيع رفع ملف' and status = 'open' from public.support_tickets), '10C: her ticket, open, subject trimmed');
select tests.ok(tests.count('select * from public.support_messages') = 1, '10C: her first message');
select tests.throws('insert into public.support_tickets (student_id, category_id, subject) select auth.uid(), id, ''xyz'' from public.ticket_categories limit 1', 'permission denied', '10C: no direct writes on tickets');
select tests.throws($$update public.support_messages set internal = true$$, 'permission denied', '10C: no direct writes on messages');
reset role;

-- another student sees nothing of it
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.support_tickets') + tests.count('select * from public.support_messages') = 0, 'isolation 10C: Eli sees none of Dana''s tickets');
select tests.throws(format($q$select public.support_reply(%L, 'x')$q$, (select v from t10c where k = 't1')), 'not_found', 'isolation 10C: nor replies to it');
reset role;

-- Q-77 a: a pending, then a suspended account can still open a ticket
select tests.ok(private.access_state(tests.id('fay10c')) = 'free', '10C: Fay is new (13L: on the free plan)');
select tests.login('fay10c');
set role authenticated;
select tests.ok((public.support_open((select id from public.ticket_categories where position = 1), 'تفعيل الحساب', 'متى يُفعَّل حسابي؟') ->> 'ticket') is not null, 'Q-77 a: a pending account opens a ticket');
reset role;
update public.profiles set status = 'suspended' where id = tests.id('fay10c');
select tests.login('fay10c');
set role authenticated;
select tests.ok((public.support_open((select id from public.ticket_categories where position = 0), 'حسابي موقوف', 'لماذا؟') ->> 'ticket') is not null, 'Q-77 a: a suspended account still opens a ticket');
reset role;
update public.profiles set status = 'active' where id = tests.id('fay10c');

-- staff cannot open tickets as students
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.support_open(%L, 'abc', 'x')$q$, (select id from public.ticket_categories limit 1)), 'forbidden:staff', '10C: staff do not open tickets');
reset role;

-- ---------------------------------------------------------------- staff: read, reply, internal note, assign
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.support_tickets') = 0, '10C: a supervisor without tickets.view sees no ticket');
select tests.throws(format($q$select public.admin_ticket_reply(%L, 'x', false)$q$, (select v from t10c where k = 't1')), 'forbidden', '10C: nor replies');
reset role;
select tests.login('admin');
set role authenticated;
select tests.ok(tests.count('select * from public.support_tickets') = 0, '10C: staff without two-step see nothing');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.support_tickets') = 3, '10C: the admin (tickets.view) sees every ticket');
select public.admin_ticket_reply((select v from t10c where k = 't1'), 'هل الملف أكبر من 50 ميغابايت؟', false);
select public.admin_ticket_reply((select v from t10c where k = 't1'), 'غالبًا مشكلة اتصال', true);
select tests.throws(format($q$select public.admin_ticket_assign(%L, %L)$q$, (select v from t10c where k = 't1'), tests.id('sup')), 'invalid:staffId', '10C: assigning to someone without tickets.reply refused');
select public.admin_ticket_assign((select v from t10c where k = 't1'), tests.id('admin'));
select tests.ok((select status = 'pending' and assigned_to = tests.id('admin') and last_staff_at is not null from public.support_tickets where id = (select v from t10c where k = 't1')), '10C: a public reply → waiting for the student; assigned');
reset role;
select tests.ok((select count(*) from public.audit_log where target_kind = 'ticket' and action in ('ticket.reply','ticket.note','ticket.assign')) = 3, '10C: reply, note and assign each audited once');

-- the student: the reply yes, the internal note never
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.support_messages') = 2, '10C: Dana sees her message and the reply');
select tests.ok(tests.count('select * from public.support_messages where internal') = 0, '10C: the internal note is not readable for her (database, not the screen)');
select tests.ok((select last_staff_at > student_seen_at from public.support_tickets), '10C: "new reply" for her');
select public.support_seen((select v from t10c where k = 't1'));
select tests.ok((select last_staff_at <= student_seen_at from public.support_tickets), '10C: seen');
select public.support_reply((select v from t10c where k = 't1'), 'لا، الملف 2 ميغابايت');
select tests.ok((select status from public.support_tickets) = 'open', '10C: her reply → back to open (waiting for support)');
reset role;

-- ---------------------------------------------------------------- attachments (Q-81 a)
select tests.login('dana');
set role authenticated;
insert into t10c select 'm1', id from public.support_messages where author_kind = 'student' order by created_at desc limit 1;
select tests.throws(format($q$select public.support_attach_begin(%L, 'a.docx', 'application/msword', 100)$q$, (select v from t10c where k = 'm1')), 'invalid:mime', 'Q-81 a: only images or PDF');
select tests.throws(format($q$select public.support_attach_begin(%L, 'a.pdf', 'application/pdf', 5242881)$q$, (select v from t10c where k = 'm1')), 'invalid:size', 'Q-81 a: at most 5 MB');
insert into t10c select 'a1', (public.support_attach_begin((select v from t10c where k = 'm1'), 'لقطة/شاشة.png', 'image/png', 1000) ->> 'id')::uuid;
select tests.ok((select name = 'لقطة_شاشة.png' and storage_path = auth.uid()::text || '/' || ticket_id::text || '/' || id::text from public.ticket_attachments where id = (select v from t10c where k = 'a1')) is null,
  '10C: an attachment still uploading is not listed');
reset role;
select tests.ok((select name = 'لقطة_شاشة.png' and storage_path = tests.id('dana')::text || '/' || ticket_id::text || '/' || id::text from public.ticket_attachments where id = (select v from t10c where k = 'a1')),
  '10C: a slash in the name replaced; the path is her folder / the ticket / the attachment');
select tests.login('dana');
set role authenticated;
select tests.throws(format($q$insert into storage.objects (bucket_id, name, metadata) values ('tickets', %L, '{"size": 900}')$q$, tests.id('dana')::text || '/x/y'), 'row-level security', '10C storage: no upload where no attachment says');
select tests.ok(tests.affected(format($q$insert into storage.objects (bucket_id, name, metadata) values ('tickets', %L, '{"size": 900}')$q$, tests.id('dana')::text || '/' || (select v from t10c where k = 't1')::text || '/' || (select v from t10c where k = 'a1')::text)) = 1,
  '10C storage: the upload where her attachment says');
select tests.ok(public.support_attach_finish((select v from t10c where k = 'a1')) = 900, '10C: finished with the real size from storage');
select public.support_attach_begin((select v from t10c where k = 'm1'), 'b.pdf', 'application/pdf', 10);
select public.support_attach_begin((select v from t10c where k = 'm1'), 'c.jpg', 'image/jpeg', 10);
select tests.throws(format($q$select public.support_attach_begin(%L, 'd.jpg', 'image/jpeg', 10)$q$, (select v from t10c where k = 'm1')), 'limit:attachments', 'Q-81 a: at most 3 per message');
reset role;
select tests.login('eli');
set role authenticated;
select tests.throws(format($q$select public.support_attach_begin(%L, 'e.png', 'image/png', 10)$q$, (select v from t10c where k = 'm1')), 'not_found', 'isolation 10C: Eli cannot attach to Dana''s message');
select tests.ok(tests.count($$select * from storage.objects where bucket_id = 'tickets'$$) = 0, 'isolation 10C: nor read her objects');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.ticket_attachments') = 1 and tests.count($$select * from storage.objects where bucket_id = 'tickets'$$) = 1, '10C: support (tickets.view) sees the ready attachment and its object');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count($$select * from storage.objects where bucket_id = 'tickets'$$) = 0, '10C: a supervisor without tickets.view does not');
reset role;
select tests.ok((select public = false and file_size_limit = 5242880 from storage.buckets where id = 'tickets'), 'Q-81 a: a private bucket of its own, 5 MB per file');

-- ---------------------------------------------------------------- resolved → closed after 7 days, reopen for 30 (Q-83 a)
select tests.login('admin', 'aal2');
set role authenticated;
select public.admin_ticket_status((select v from t10c where k = 't1'), 'resolved');
select tests.throws(format($q$select public.admin_ticket_status(%L, 'resolved')$q$, (select v from t10c where k = 't1')), 'state', '10C: the same status twice refused');
reset role;
update public.support_tickets set resolved_at = now() - interval '6 days' where id = (select v from t10c where k = 't1');
select tests.ok(public.support_sweep() = 0, 'Q-83 a: 6 days after "resolved" it stays open to reply');
update public.support_tickets set resolved_at = now() - interval '8 days' where id = (select v from t10c where k = 't1');
select tests.ok(public.support_sweep() = 1, 'Q-83 a: the sweep closes one ticket');
select tests.ok((select status = 'closed' and closed_at::date = (now() - interval '1 day')::date from public.support_tickets where id = (select v from t10c where k = 't1')), 'Q-83 a: after 7 days without a reply it closes (on the day it was due)');
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws(format($q$select public.admin_ticket_reply(%L, 'x', false)$q$, (select v from t10c where k = 't1')), 'state', '10C: no reply on a closed ticket');
reset role;
select tests.login('dana');
set role authenticated;
select public.support_reply((select v from t10c where k = 't1'), 'المشكلة عادت');
select tests.ok((select status = 'open' and closed_at is null from public.support_tickets where id = (select v from t10c where k = 't1')), 'Q-83 a: her reply within 30 days reopens it');
select public.support_close((select v from t10c where k = 't1'));
reset role;
update public.support_tickets set closed_at = now() - interval '31 days' where id = (select v from t10c where k = 't1');
select tests.login('dana');
set role authenticated;
select tests.throws(format($q$select public.support_reply(%L, 'مرة أخرى')$q$, (select v from t10c where k = 't1')), 'state:closed', 'Q-83 a: after 30 days she opens a new ticket instead');
reset role;
update public.support_tickets set closed_at = now() where id = (select v from t10c where k = 't1');

-- ---------------------------------------------------------------- categories (Q-82): the owner only, never deleted
select tests.login('admin', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_ticket_category_save(null, 'جديدة', 'New', true, 9)$$, 'forbidden', 'Q-82: an admin cannot change categories (owner)');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_ticket_category_save(null, 'اقتراح', 'Suggestion', true, 6);
select public.admin_ticket_category_save((select id from public.ticket_categories where position = 4), 'الملفات', 'Files', false, 4);
select tests.throws($$select public.admin_ticket_category_save(null, '  ', 'x', true, 1)$$, 'invalid:nameAr', 'Q-82: a name is required');
reset role;
select tests.ok((select count(*) from public.ticket_categories) = 7 and (select count(*) from public.ticket_categories where active) = 6, 'Q-82: one added, one hidden (not deleted)');
select tests.ok((select count(*) from public.audit_log where action = 'ticket.category') = 2, 'Q-82: both changes audited');
select tests.login('dana');
set role authenticated;
select tests.throws(format($q$select public.support_open(%L, 'ملف مفقود', 'x')$q$, (select id from public.ticket_categories where position = 4)), 'invalid:category', 'Q-82: a hidden category cannot be chosen for a new ticket');
reset role;

-- ---------------------------------------------------------------- feedback (Q-84 a)
select tests.login('dana');
set role authenticated;
select tests.throws($$select public.feedback_send('rating', 6, '')$$, 'invalid:rating', '10C: a rating is 1–5');
select tests.throws($$select public.feedback_send('suggestion', null, 'ab')$$, 'invalid:body', '10C: a suggestion needs a text');
select public.feedback_send('rating', 5, 'ممتازة');
select public.feedback_send('suggestion', 3, 'وضع ليلي أغمق');
select tests.ok((select count(*) from public.feedback) = 2 and (select rating is null from public.feedback where type = 'suggestion'), '10C: her feedback (a rating only on a rating)');
reset role;
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.feedback') = 0, 'isolation 10C: Eli does not see Dana''s feedback');
reset role;
select tests.login('admin', 'aal2');
set role authenticated;
select public.admin_feedback_status((select id from public.feedback where type = 'suggestion'), 'planned');
reset role;
select tests.ok((select status from public.feedback where type = 'suggestion') = 'planned' and (select count(*) from public.audit_log where action = 'feedback.status') = 1, '10C: the admin organises feedback (audited)');
select tests.ok(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'feedback' and column_name in ('public','allow_public','published')), 'Q-84 a: nothing in the table can publish feedback');
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.feedback') = 0, '10C: a supervisor without feedback.view sees none');
reset role;

-- leave the database as it was for the next files
delete from public.ticket_attachments; delete from storage.objects where bucket_id = 'tickets';
delete from public.support_messages; delete from public.support_tickets; delete from public.feedback;
delete from public.ticket_categories where not builtin; update public.ticket_categories set active = true, name_ar = 'البيانات والملفات', name_en = 'Data and files' where position = 4;

select format('PASS: %s assertions', count(*)) as result from tests.log;
