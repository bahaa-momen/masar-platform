-- =============================================================================
-- Public website: the public pricing read (W-1, W-2, W-6). Runs after invite.test.sql.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table tpp (k text primary key, j jsonb);
grant all on tpp to anon, authenticated;

update public.platform_settings set ai_enabled = false, trial_enabled = true, trial_days = 7 where id = 1;
set role anon;
insert into tpp values ('off', public.public_pricing());
reset role;
select tests.ok((select jsonb_array_length(j -> 'plans') = (select count(*) from public.plans where visible) from tpp where k = 'off'), 'public pricing: every shown plan, read by a visitor');
select tests.ok((select not exists (select 1 from jsonb_array_elements(j -> 'plans') p where p ->> 'name_en' = 'Hidden') from tpp where k = 'off'), 'public pricing: a hidden plan never shows');
select tests.ok((select bool_and(((p ->> 'includes_ai')::boolean) = not ((p ->> 'available')::boolean) or not (p ->> 'includes_ai')::boolean)
                   from tpp, jsonb_array_elements(j -> 'plans') p where k = 'off'), 'public pricing: the assistant plan is "coming soon" while the assistant is off (W-2 a)');
select tests.ok((select (j ->> 'trial_enabled')::boolean and (j ->> 'trial_days')::int = 7 from tpp where k = 'off'), 'public pricing: the trial from the real setting (W-6 a)');
select tests.ok((select not (j::text ~* '(email|display_name|student|expires_at|admin_notes)') from tpp where k = 'off'), 'public pricing: no student or account data');
update public.platform_settings set ai_enabled = true where id = 1;
set role anon;
select tests.ok((select bool_and((p ->> 'available')::boolean) from jsonb_array_elements(public.public_pricing() -> 'plans') p), 'public pricing: with the assistant on, every plan is available');
reset role;
update public.platform_settings set ai_enabled = false where id = 1;

select format('PASS: %s assertions', count(*)) as result from tests.log;
