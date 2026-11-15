-- =============================================================================
-- Phase 10B — WhatsApp contact (Q-79 a, Q-80 a). Runs last, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.ok((select bool_and(whatsapp = '' and public_name = '' and not available) from public.staff_members), '10B N-2: no staff has contact details until the owner sets them (none invented)');
set role anon;
select tests.ok(jsonb_array_length(public.contact_channels() -> 'channels') = 0, '10B: no number yet → the public site gets no channel');
select tests.throws('select whatsapp from public.staff_members', 'permission denied', 'anon 10B: staff rows are not readable');
select tests.throws($$select public.admin_contact_message('x')$$, 'permission denied', 'anon 10B: cannot write');
reset role;

-- the owner sets the details (audited); validation
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_contact_update(tests.id('sup'), 'المشرف سامي', '+970 59-123 4567', 'الأحد–الخميس 9–5', true);
select tests.ok((select public_name = 'المشرف سامي' and whatsapp = '970591234567' and available from public.staff_members where user_id = tests.id('sup')), '10B: the owner sets a supervisor''s number (spaces, + and - removed)');
select tests.throws(format($q$select public.admin_contact_update(%L, 'x', '0599123456', '', true)$q$, tests.id('sup')), 'invalid:whatsapp', '10B: a local number (leading 0) refused — international only');
select tests.throws(format($q$select public.admin_contact_update(%L, '  ', '970591234567', '', true)$q$, tests.id('sup')), 'invalid:publicName', '10B: a public name is required');
select public.admin_contact_message('مرحبًا، أريد الاشتراك في المنصة');
select public.admin_contact_update(tests.id('owner'), 'بهاء', '970590000001', '', false);
reset role;
select tests.ok((select count(*) from public.audit_log where action in ('contact.update', 'contact.message')) = 3, '10B: the three changes are audited');

-- the public site: only active staff with a number; unavailable still listed (Q-80 a); the message
set role anon;
select tests.ok(jsonb_array_length(public.contact_channels() -> 'channels') = 2, '10B: two channels for the public site');
select tests.ok((public.contact_channels() -> 'message') #>> '{}' = 'مرحبًا، أريد الاشتراك في المنصة', '10B: the opening message');
select tests.ok((select bool_and(not (c ->> 'mine')::boolean) from jsonb_array_elements(public.contact_channels() -> 'channels') c), '10B: nobody is "mine" for a visitor');
select tests.ok((select count(*) from jsonb_array_elements(public.contact_channels() -> 'channels') c where not (c ->> 'available')::boolean) = 1, 'Q-80 a: the unavailable one is still listed (with a note in the app)');
select tests.ok((select bool_and(c ?& array['id','name','whatsapp','hours','available','mine'] and (select count(*) from jsonb_object_keys(c)) = 6) from jsonb_array_elements(public.contact_channels() -> 'channels') c), '10B: nothing else about staff is returned');
reset role;
-- a student whose responsible supervisor is Sami gets him first (Q-79 a)
update public.profiles set responsible = tests.id('sup') where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok((public.contact_channels() -> 'channels' -> 0 ->> 'id')::uuid = tests.id('sup') and (public.contact_channels() -> 'channels' -> 0 ->> 'mine')::boolean, 'Q-79 a: her responsible supervisor comes first, marked');
select tests.throws($$select public.admin_contact_message('x')$$, 'mfa_required', '10B: a student cannot change the message');
reset role;
update public.profiles set responsible = null where id = tests.id('dana');

-- a supervisor toggles his own availability (contact.own) but nobody else's, and cannot change numbers
select tests.login('sup', 'aal2');
set role authenticated;
select public.admin_contact_availability(tests.id('sup'), false);
select tests.throws(format($q$select public.admin_contact_availability(%L, true)$q$, tests.id('owner')), 'forbidden', '10B: a supervisor cannot change someone else''s availability');
select tests.throws(format($q$select public.admin_contact_update(%L, 'x', '970591234567', '', true)$q$, tests.id('sup')), 'forbidden', '10B: a supervisor cannot change numbers (contact.manage)');
reset role;
select tests.ok((select not available from public.staff_members where user_id = tests.id('sup')), '10B: his own availability changed');
-- an inactive staff member disappears from the list
update public.staff_members set active = false where user_id = tests.id('sup');
set role anon;
select tests.ok(jsonb_array_length(public.contact_channels() -> 'channels') = 1, '10B: inactive staff are not listed');
reset role;
update public.staff_members set active = true, whatsapp = '', public_name = '', hours = '', available = false;
update public.platform_settings set opening_message = '' where id = 1;

select format('PASS: %s assertions', count(*)) as result from tests.log;
