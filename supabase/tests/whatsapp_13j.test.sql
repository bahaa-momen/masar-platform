-- =============================================================================
-- Phase 13J — the student's WhatsApp number: she sets it herself; staff with users.create set it from her card.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.login('dana');
set role authenticated;
update public.profiles set whatsapp = '+970599123456' where id = auth.uid();
select tests.ok((select whatsapp from public.profiles where id = auth.uid()) = '+970599123456', '13J: a student sets her own number');
select tests.throws($$update public.profiles set whatsapp = '0599' where id = auth.uid()$$, 'violates check', '13J: a malformed number is refused');
update public.profiles set whatsapp = null where id = auth.uid();
select tests.ok((select whatsapp from public.profiles where id = auth.uid()) is null, '13J: and clears it');
reset role;
select tests.login('dana', 'aal2');
set role authenticated;
select tests.throws(format('select public.admin_student_whatsapp_set(%L, %L)', tests.id('dana'), '+970599000000'), 'forbidden', '13J: a student cannot use the staff function');
reset role;

select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws(format('select public.admin_student_whatsapp_set(%L, %L)', tests.id('dana'), '+970599000000'), 'forbidden', '13J: a supervisor without users.create cannot');
reset role;

select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(public.admin_student_whatsapp_set(tests.id('dana'), ' 970 599-111-222 ') = '+970599111222', '13J: the owner sets it, cleaned like at sign-up');
select tests.ok((select count(*) from public.audit_log where action = 'student.whatsapp' and target_id = tests.id('dana')::text) = 1, '13J: the change is in the audit log');
select tests.ok(public.admin_student_whatsapp_set(tests.id('dana'), '+970599111222') = '+970599111222', '13J: the same number again changes nothing');
select tests.ok((select count(*) from public.audit_log where action = 'student.whatsapp' and target_id = tests.id('dana')::text) = 1, '13J: and writes no second line');
select tests.throws(format('select public.admin_student_whatsapp_set(%L, %L)', tests.id('dana'), '123'), 'invalid:whatsapp', '13J: a malformed number is refused');
select tests.throws(format('select public.admin_student_whatsapp_set(%L, %L)', tests.id('sup'), '+970599000000'), 'not_found', '13J: not on a staff account');
select tests.ok(public.admin_student_whatsapp_set(tests.id('dana'), '') is null, '13J: an empty value clears it');
reset role;
select tests.logout();
