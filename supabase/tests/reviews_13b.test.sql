-- =============================================================================
-- Phase 13B — students' public reviews. Runs after trash_13a, before security_12a.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t13b (k text primary key, v jsonb);
grant all on t13b to authenticated, anon, service_role;

-- ---------------------------------------------------------------- 1. who may write (Q-135 a)
select tests.login('carol');
set role authenticated;
insert into t13b values ('early', public.my_review());
select tests.throws($$select public.review_save(5, 'منصة ممتازة لتنظيم دراستي', true, '')$$, 'review:too_early',
  '13B eligibility: a subscriber activated less than 7 days ago cannot write yet');
reset role;
select tests.ok((select v #>> '{eligibility,status}' = 'too_early' and (v #>> '{eligibility,from}') is not null from t13b where k = 'early'),
  '13B eligibility: she is told from which day she may write');

-- (the history is append-only; the test steps around that rule for this one change only)
alter table public.subscription_events disable trigger subscription_events_no_update;
update public.subscription_events e set at = now() - interval '10 days'
  from public.subscriptions s where s.id = e.subscription_id and s.student_id = tests.id('carol');
alter table public.subscription_events enable trigger subscription_events_no_update;

select tests.login('bob');
set role authenticated;
select tests.throws($$select public.review_save(5, 'منصة ممتازة لتنظيم دراستي', true, '')$$, 'review:not_active',
  '13B eligibility: a student who is not active cannot write');
reset role;

-- ---------------------------------------------------------------- 2. she writes, edits; the website shows it
select tests.login('carol');
set role authenticated;
select tests.throws($$select public.review_save(5, 'قصير', true, '')$$, 'reviews_body_check', '13B rules: a text shorter than 10 letters is refused');
select tests.throws($$select public.review_save(6, 'منصة ممتازة لتنظيم دراستي', true, '')$$, 'reviews_rating_check', '13B rules: stars are 1 to 5');
select public.review_save(4, 'منصة ممتازة لتنظيم دراستي', true, 'جامعة النجاح');
select public.review_save(5, 'منصة ممتازة لتنظيم دراستي كلها', true, 'جامعة النجاح');
insert into t13b values ('mine', public.my_review());
reset role;
select tests.ok((select count(*) from public.reviews where owner = tests.id('carol')) = 1, '13B rules: one review per student (a second save edits it)');
select tests.ok((select v #>> '{review,rating}' = '5' and v #>> '{eligibility,status}' = 'ok' from t13b where k = 'mine'), '13B student: she reads her own review back');

set role anon;
insert into t13b values ('public', public.public_reviews());
reset role;
select tests.ok((select (v ->> 'count')::int = 1 and v #>> '{items,0,name}' = (select split_part(display_name, ' ', 1) from public.profiles where id = tests.id('carol'))
                   and v #>> '{items,0,university}' = 'جامعة النجاح' from t13b where k = 'public'),
  '13B website: visitors see it at once, with her first name and university');
select tests.ok((select position('@' in v::text) = 0 and position(tests.id('carol')::text in v::text) = 0 from t13b where k = 'public'),
  '13B website: no e-mail and no account id reach visitors');

select tests.login('carol');
set role authenticated;
select public.review_save(5, 'منصة ممتازة لتنظيم دراستي كلها', false, '');
reset role;
set role anon;
select tests.ok((public.public_reviews() #>> '{items,0,name}') is null, '13B website: "without a name" shows no name at all (Q-136 b)');
reset role;

-- ---------------------------------------------------------------- 3. the owner hides and shows it
select tests.login('carol');
set role authenticated;
select tests.throws($$select public.admin_reviews()$$, '', '13B moderation: a student cannot list the reviews as staff');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
insert into t13b values ('admin', public.admin_reviews());
select public.admin_review_hide((select (v #>> '{0,id}')::uuid from t13b where k = 'admin'), true);
reset role;
set role anon;
select tests.ok((public.public_reviews() ->> 'count')::int = 0, '13B moderation: a hidden review leaves the website');
reset role;
select tests.ok(exists (select 1 from public.audit_log where action = 'feedback.review_hide' and target_kind = 'feedback'), '13B moderation: hiding is in the audit log');
select tests.login('carol');
set role authenticated;
select tests.ok((public.my_review() #>> '{review,hidden}') = 'true', '13B moderation: she sees that it is hidden');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_review_hide((select (v #>> '{0,id}')::uuid from t13b where k = 'admin'), false);
reset role;
set role anon;
select tests.ok((public.public_reviews() ->> 'count')::int = 1, '13B moderation: shown again');
reset role;
select tests.login('owner', 'aal1');
set role authenticated;
select tests.throws($$select public.admin_review_hide((select (v #>> '{0,id}')::uuid from t13b where k = 'admin'), true)$$, '', '13B moderation: not without the two-step sign-in');
reset role;

-- ---------------------------------------------------------------- 4. the table itself
select tests.login('dana');
set role authenticated;
select tests.ok((select count(*) from public.reviews) = 0, '13B isolation: another student reads no review row');
select tests.throws($$insert into public.reviews (owner, rating, body) values (auth.uid(), 5, 'أكتب مباشرة في الجدول')$$, 'permission denied',
  '13B isolation: no direct writes (the eligibility cannot be skipped)');
reset role;
select tests.ok(not has_function_privilege('anon', 'public.review_save(integer, text, boolean, text)', 'execute'), '13B visitors: cannot write a review');

-- "most requested" is measured from current paying subscribers (at least 5, strictly ahead of any other plan)
create temp table t13b_pop as
  select sub.plan_id, count(*) n from public.subscriptions sub join public.plans pl on pl.id = sub.plan_id and pl.visible
   where sub.status = 'active' and not sub.trial and sub.expires_at > now() group by sub.plan_id;
grant select on t13b_pop to anon;
set role anon;
select tests.ok((public.public_pricing() ->> 'popular_plan_id') is not distinct from
                (select plan_id::text from t13b_pop where n >= 5 and n > coalesce((select max(n) from t13b_pop p2 where p2.plan_id <> t13b_pop.plan_id), 0)),
  '13B pricing: the "most requested" plan is the measured one (or none), never a claim');
reset role;

-- she deletes it
select tests.login('carol');
set role authenticated;
select public.review_delete();
reset role;
select tests.ok(not exists (select 1 from public.reviews where owner = tests.id('carol')), '13B student: she can delete her review');
select tests.logout();
