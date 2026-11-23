-- =============================================================================
-- Phase 13C — consent to the terms and the privacy policy, recorded at sign-up. Runs before security_12a.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  (gen_random_uuid(), 'yes.tc@test.local', jsonb_build_object('display_name', 'Yes', 'terms_accepted', true, 'terms_version', '2026-11-23'), '{}'),
  (gen_random_uuid(), 'no.tc@test.local', jsonb_build_object('display_name', 'No'), '{}'),
  (gen_random_uuid(), 'bad.tc@test.local', jsonb_build_object('display_name', 'Bad', 'terms_accepted', true, 'terms_version', 'yesterday'), '{}');
insert into tests.ids select split_part(email, '.', 1) || 'TC', id from auth.users where email like '%.tc@test.local';

select tests.ok((select count(*) from public.legal_acceptances a join auth.users u on u.id = a.user_id where u.email = 'yes.tc@test.local' and a.version = '2026-11-23') = 1,
  '13C consent: a sign-up that ticked the box records who, which version and when');
select tests.ok(not exists (select 1 from public.legal_acceptances a join auth.users u on u.id = a.user_id where u.email in ('no.tc@test.local', 'bad.tc@test.local')),
  '13C consent: nothing is recorded without consent or with a malformed version (and the sign-up itself is never blocked)');
select tests.ok((select count(*) from public.profiles where email in ('no.tc@test.local', 'bad.tc@test.local')) = 2, '13C consent: those accounts were still created');

select tests.login('yesTC');
set role authenticated;
select tests.ok((select count(*) from public.legal_acceptances) = 1, '13C consent: she reads her own record');
select tests.throws($$insert into public.legal_acceptances (user_id, version) values (auth.uid(), '2026-01-01')$$, 'permission denied', '13C consent: records cannot be written by hand');
reset role;
select tests.login('noTC');
set role authenticated;
select tests.ok((select count(*) from public.legal_acceptances) = 0, '13C consent: another account reads none of hers');
reset role;
select tests.logout();
