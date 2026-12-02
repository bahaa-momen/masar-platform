-- =============================================================================
-- Phase 13L — the free plan: 'free' state, free limits (storage, one file, assistant uses), no trial,
-- expiry → free (never read-only), the counters, the owner's settings, the website.
-- Runs after payments_13k.test.sql, in the same database.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

create temp table t13l (k text primary key, u uuid, j jsonb);
grant all on t13l to authenticated, service_role;

-- defaults and the owner's setting for the trial (the switch is still in the admin)
select tests.ok((select free_storage_mb = 200 and free_file_mb = 10 and free_ai_uses = 3 from public.platform_settings where id = 1), '13L: free defaults 200 MB, 10 MB a file, 3 assistant uses');
update public.platform_settings set trial_enabled = false, storage_quota_mb = 1024 where id = 1;

-- ---------------------------------------------------------------- a new sign-up is free at once (no trial)
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  (gen_random_uuid(), 'nour.fl@test.local', '{"display_name":"Nour"}', '{}'),
  (gen_random_uuid(), 'hala.fl@test.local', '{"display_name":"Hala"}', '{}');
insert into tests.ids select split_part(email, '.', 1) || 'FL', id from auth.users where email in ('nour.fl@test.local', 'hala.fl@test.local');
update auth.users set email_confirmed_at = now() where id in (tests.id('nourFL'), tests.id('halaFL'));
select tests.ok((select status = 'pending' and not trial from public.subscriptions where student_id = tests.id('nourFL')), '13L: confirming the e-mail starts no trial');
select tests.ok(private.access_state(tests.id('nourFL')) = 'free', '13L: a new student is on the free plan at once');

select tests.login('nourFL');
set role authenticated;
select tests.ok((public.my_account() ->> 'access') = 'free', '13L: my_account says free');
-- all the organisation is hers
insert into public.semesters (name, starts_on, ends_on) values ('فصل نور', '2026-09-01', '2027-01-15');
insert into public.tasks (title) values ('مهمة نور');
insert into public.courses (semester_id, name) select id, 'دوائر' from public.semesters where name = 'فصل نور';
select tests.ok(tests.count('select * from public.semesters') = 1 and tests.count('select * from public.tasks') = 1 and tests.count('select * from public.courses') = 1,
  '13L: a free student writes and reads her semesters, courses and tasks');
select tests.ok(tests.affected($$update public.tasks set status = 'done' where title = 'مهمة نور'$$) = 1, '13L: …and edits them');
-- her counters
insert into t13l (k, j) values ('lim0', public.my_limits());
reset role;
select tests.ok((select j ->> 'tier' = 'free' and (j ->> 'storage_used')::bigint = 0 and (j ->> 'storage_quota')::bigint = 200 * 1048576
                   and (j ->> 'file_max')::bigint = 10 * 1048576 and (j ->> 'ai_used')::int = 0 and (j ->> 'ai_limit')::int = 3
                   and (j ->> 'ai_resets_at') is not null from t13l where k = 'lim0'), '13L: my_limits gives her the free counters');

-- isolation is unchanged: Hala (also free) sees nothing of Nour's
select tests.login('halaFL');
set role authenticated;
select tests.ok(tests.count('select * from public.tasks') = 0 and tests.count('select * from public.semesters') = 0, '13L isolation: another free student reads nothing of hers');
select tests.ok(tests.affected('delete from public.tasks') = 0, '13L isolation: nor deletes it');
reset role;

-- ---------------------------------------------------------------- files: 10 MB a file, 200 MB in all
select tests.login('nourFL');
set role authenticated;
select tests.throws($$insert into public.files (name, mime_type, size_bytes) values ('big.pdf', 'application/pdf', 10485761)$$, 'limit:file', '13L: a free student cannot add a file over 10 MB');
insert into public.files (name, mime_type, size_bytes) values ('ok.pdf', 'application/pdf', 10485760);
select tests.ok(tests.count($$select * from public.files where name = 'ok.pdf'$$) = 1, '13L: a 10 MB file is fine');
reset role;
-- the real size is checked when the upload finishes (the declared size is not enough)
insert into t13l (k, u) select 'ok', id from public.files where name = 'ok.pdf' and owner = tests.id('nourFL');
insert into storage.objects (bucket_id, name, metadata)
  select 'library', f.storage_path, '{"size": 12000000}' from public.files f where f.id = (select u from t13l where k = 'ok');
select tests.login('nourFL');
set role authenticated;
select tests.throws(format('select public.files_finalize(%L)', (select u from t13l where k = 'ok')), 'limit:file', '13L: finishing refuses a real size over her file limit');
reset role;
update storage.objects set metadata = '{"size": 5000000}' where name = (select storage_path from public.files where id = (select u from t13l where k = 'ok'));
select tests.login('nourFL');
set role authenticated;
select tests.ok(public.files_finalize((select u from t13l where k = 'ok')) = 5000000, '13L: a real size within the limit finishes');
reset role;
-- fill 195 MB (as the storage service would), then the total limit applies
insert into public.files (owner, name, mime_type, size_bytes, status)
  select tests.id('nourFL'), 'old' || g || '.pdf', 'application/pdf', 9 * 1048576, 'uploading' from generate_series(1, 21) g;
select tests.login('nourFL');
set role authenticated;
select tests.throws($$insert into public.files (name, mime_type, size_bytes) values ('one-more.pdf', 'application/pdf', 9437184)$$, 'limit:storage', '13L: over 200 MB in all is refused');
insert into t13l (k, j) values ('lim1', public.my_limits());
reset role;
select tests.ok((select (j ->> 'storage_used')::bigint > 190 * 1048576 from t13l where k = 'lim1'), '13L: her counter shows what she uses');

-- ---------------------------------------------------------------- the assistant: 3 uses a month while free
update public.platform_settings set ai_enabled = true where id = 1;
-- the plans may not include the assistant: a free student still has her uses
update public.plans set includes_ai = false where visible;
select tests.login('nourFL');
set role authenticated;
select public.ai_consent_set(true);
-- 14A-2 (P-10, P-11; owner 2026-12-01): the free plan keeps only small questions, a number a day (small_daily_free);
-- heavy work (summary, generate, a coin-priced chat) is refused. Replaces the 13L count of 3 uses a month.
select tests.ok((public.my_ai_status() ->> 'free')::boolean and (public.my_ai_status() ->> 'small_limit')::int = 5 and (public.my_ai_status() ->> 'heavy')::boolean and not (public.my_ai_status() ->> 'audio')::boolean,
  'FU (2026-12-02): my_ai_status shows the small questions of the day; heavy work with coins (the owner''s «coins» tool), no recordings');
select tests.throws($$select public.ai_reserve('summary', 1000, 'claude-haiku-5-5')$$, 'ai:free', '14A-2: a free student has no heavy work (summary)');
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-sonnet-5-5', 'chat')$$, 'ai:coins', 'FU (2026-12-02, P-10 changed): a coin-priced explanation needs coins (she has none here)');
insert into t13l (k, j) values ('ai1', to_jsonb(public.ai_reserve('chat', 1000, 'claude-haiku-5-5')));
insert into t13l (k, j) values ('ai2', to_jsonb(public.ai_reserve('chat', 1000, 'claude-haiku-5-5')));
reset role;
-- a call that failed does not count
update public.ai_usage set status = 'failed' where id = (select (j #>> '{}')::bigint from t13l where k = 'ai2');
update public.platform_settings set small_daily_free = 3 where id = 1;
select tests.login('nourFL');
set role authenticated;
insert into t13l (k, j) values ('ai3', to_jsonb(public.ai_reserve('chat', 1000, 'claude-haiku-5-5')));
insert into t13l (k, j) values ('ai4', to_jsonb(public.ai_reserve('chat', 1000, 'claude-haiku-5-5')));
select tests.ok((public.my_ai_status() ->> 'small_used')::int = 3, '14A-2: three small questions today (the failed one not)');
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'ai:small', '14A-2: past the day''s limit a free student is stopped');
reset role;
-- yesterday's questions do not count
update public.ai_usage set created_at = private.ai_day_start() - interval '1 hour' where user_id = tests.id('nourFL');
select tests.login('nourFL');
set role authenticated;
select tests.ok((public.my_ai_status() ->> 'small_used')::int = 0, '14A-2: the small questions renew every day');
reset role;
-- the owner sets 0: no assistant at all on the free plan
update public.platform_settings set small_daily_free = 0 where id = 1;
select tests.login('nourFL');
set role authenticated;
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'ai:small', '14A-2: with 0 the free plan has no assistant');
reset role;
update public.platform_settings set small_daily_free = 5 where id = 1;
update public.platform_settings set free_ai_uses = 3, ai_enabled = false where id = 1;
select tests.login('nourFL');
set role authenticated;
select tests.throws($$select public.ai_reserve('chat', 1000, 'claude-haiku-5-5')$$, 'ai:off', '13L: while the assistant is off nobody uses it');
reset role;

-- ---------------------------------------------------------------- paid → the paid limits; expiry → free, nothing deleted
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_sub_activate((select id from public.subscriptions where student_id = tests.id('nourFL') and status = 'pending'), 30, 'paid');
reset role;
select tests.ok(private.access_state(tests.id('nourFL')) = 'active', '13L: activated → active (paid)');
select tests.login('nourFL');
set role authenticated;
select tests.ok((public.my_limits() ->> 'tier') = 'paid' and (public.my_limits() ->> 'storage_quota')::bigint = 1024 * 1048576
                and (public.my_limits() ->> 'file_max')::bigint = 52428800 and (public.my_limits() ->> 'ai_limit') is null, '13L: paid → 1 GB, 50 MB a file, no use count');
insert into public.files (name, mime_type, size_bytes) values ('lecture.mp4', 'video/mp4', 40 * 1048576);
select tests.ok(tests.count($$select * from public.files where name = 'lecture.mp4'$$) = 1, '13L: paid → a 40 MB file is fine');
reset role;
update public.files set status = 'ready' where owner = tests.id('nourFL');
insert into t13l (k, j) select 'n_files', to_jsonb(count(*)) from public.files where owner = tests.id('nourFL');
-- it expires: back to free, with more than 200 MB stored
update public.subscriptions set expires_at = now() - interval '5 days' where student_id = tests.id('nourFL') and status = 'active';
select tests.ok(private.access_state(tests.id('nourFL')) = 'free', '13L: after expiry she is back on the free plan (not read-only)');
select tests.ok((select count(*) from public.files where owner = tests.id('nourFL')) = (select (j #>> '{}')::bigint from t13l where k = 'n_files'), '13L: every file is kept, even above the free limit');
select tests.login('nourFL');
set role authenticated;
select tests.ok(tests.count('select * from public.files') = (select (j #>> '{}')::bigint from t13l where k = 'n_files'), '13L: …and she reads them all');
select tests.throws($$insert into public.files (name, mime_type, size_bytes) values ('tiny.pdf', 'application/pdf', 1000)$$, 'limit:storage', '13L: above the free limit, no new upload until she renews or frees space');
insert into public.tasks (title) values ('بعد الانتهاء');
select tests.ok(tests.count($$select * from public.tasks where title = 'بعد الانتهاء'$$) = 1, '13L: after expiry she keeps organising (writes)');
select tests.ok(tests.affected($$delete from public.files where name = 'lecture.mp4'$$) = 1, '13L: she can free space by deleting');
reset role;

-- ---------------------------------------------------------------- a trial already running keeps going
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'rama.fl@test.local', '{"display_name":"Rama"}', '{}');
insert into tests.ids select 'ramaFL', id from auth.users where email = 'rama.fl@test.local';
update public.platform_settings set trial_enabled = true where id = 1;
update auth.users set email_confirmed_at = now() where id = tests.id('ramaFL');
update public.platform_settings set trial_enabled = false where id = 1;
select tests.ok(private.access_state(tests.id('ramaFL')) = 'active' and (select trial from public.subscriptions where student_id = tests.id('ramaFL') and status = 'active'),
  '13L: a student already in a trial keeps it after it is switched off');
update public.subscriptions set expires_at = now() - interval '1 minute' where student_id = tests.id('ramaFL') and status = 'active';
select tests.ok(private.access_state(tests.id('ramaFL')) = 'free', '13L: when her trial ends she is free');

-- ---------------------------------------------------------------- suspension still closes everything; staff keep their states
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_suspend_student(tests.id('halaFL'), 'مراجعة');
reset role;
select tests.ok(private.access_state(tests.id('halaFL')) = 'suspended', '13L: a suspended free student is suspended');
select tests.login('halaFL');
set role authenticated;
select tests.throws($$insert into public.tasks (title) values ('x')$$, 'row-level security', '13L: a suspended student cannot write');
reset role;
select tests.ok(private.access_state(tests.id('sup')) not in ('free', 'active'), '13L: a staff account without a subscription is not on the free plan');

-- ---------------------------------------------------------------- the owner's settings
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok((public.admin_free_get() ->> 'storage_mb')::int = 200 and (public.admin_free_get() ->> 'students')::int >= 1, '13L: the owner reads the free settings and how many are free');
select tests.throws($$select public.admin_free_save(10, 5, 3)$$, 'invalid:storage', '13L: 50 MB at least');
select tests.throws($$select public.admin_free_save(200, 60, 3)$$, 'invalid:file', '13L: a file 50 MB at most');
select tests.throws($$select public.admin_free_save(200, 10, -1)$$, 'invalid:ai', '13L: uses 0–100');
select public.admin_free_save(300, 20, 5);
select tests.ok((select free_storage_mb = 300 and free_file_mb = 20 and free_ai_uses = 5 from public.platform_settings where id = 1), '13L: the owner changes the free limits');
select tests.ok((select count(*) from public.audit_log where action = 'settings.free') = 1, '13L: the change is audited');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.throws($$select public.admin_free_save(200, 10, 3)$$, 'forbidden', '13L: a supervisor cannot change them');
reset role;
select tests.login('nourFL');
set role authenticated;
select tests.throws($$select public.admin_free_get()$$, 'mfa_required', '13L: a student cannot read them through the admin');
reset role;

-- ---------------------------------------------------------------- the website
set role anon;
select tests.ok((select (j -> 'free' ->> 'storage_mb')::int = 300 and (j -> 'free' ->> 'ai_uses')::int = 5 and (j -> 'free' ->> 'paid_storage_mb')::int = 1024
                   from (select public.public_pricing() j) x), '13L: the website reads the free plan''s limits');
select tests.throws($$select public.my_limits()$$, 'permission denied', '13L: visitors have no counters');
reset role;
update public.platform_settings set free_storage_mb = 200, free_file_mb = 10, free_ai_uses = 3 where id = 1;

-- ---------------------------------------------------------------- push: a free student keeps her reminders
insert into public.push_subscriptions (student_id, endpoint, p256dh, auth) values (tests.id('nourFL'), 'https://push.test/nour-abcdefghijklmnopqrstuvwxyz', repeat('A', 87), repeat('B', 22));
insert into public.tasks (owner, title, due_at) values (tests.id('nourFL'), 'تسليم قريب', now() + interval '2 hours');
select tests.ok((select count(*) from private.push_due(now()) d where d.student_id = tests.id('nourFL') and d.kind = 'task_due' and d.title = 'تسليم قريب') = 1,
  '13L: a free student still gets her task reminders');

-- ---------------------------------------------------------------- «خصم أيام» (admin_sub_reduce)
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (gen_random_uuid(), 'sama.fl@test.local', '{"display_name":"Sama"}', '{}');
insert into tests.ids select 'samaFL', id from auth.users where email = 'sama.fl@test.local';
update auth.users set email_confirmed_at = now() where id = tests.id('samaFL');
select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_sub_activate((select id from public.subscriptions where student_id = tests.id('samaFL') and status = 'pending'), 30, 'paid');
insert into t13l (k, u) select 'samaSub', id from public.subscriptions where student_id = tests.id('samaFL') and status = 'active';
insert into t13l (k, j) select 'samaEnd', to_jsonb(expires_at) from public.subscriptions where id = (select u from t13l where k = 'samaSub');
select tests.throws(format('select public.admin_sub_reduce(%L, 5, %L)', (select u from t13l where k = 'samaSub'), ' '), 'invalid:note', '13L reduce: a reason is required');
select tests.throws(format('select public.admin_sub_reduce(%L, 0, %L)', (select u from t13l where k = 'samaSub'), 'خطأ تمديد'), 'invalid:days', '13L reduce: at least one day');
select public.admin_sub_reduce((select u from t13l where k = 'samaSub'), 10, 'تمديد بالخطأ');
reset role;
select tests.ok((select expires_at from public.subscriptions where id = (select u from t13l where k = 'samaSub'))
                 = (select (j #>> '{}')::timestamptz from t13l where k = 'samaEnd') - interval '10 days', '13L reduce: 10 days off the end date');
select tests.ok(private.access_state(tests.id('samaFL')) = 'active', '13L reduce: still active with days left');
select tests.ok((select count(*) from public.subscription_events where subscription_id = (select u from t13l where k = 'samaSub') and action = 'reduce' and note = 'تمديد بالخطأ') = 1,
  '13L reduce: written in her history with the reason');
select tests.ok((select count(*) from public.audit_log where action = 'sub.reduce' and target_id = (select u from t13l where k = 'samaSub')::text) = 1, '13L reduce: audited');
-- a supervisor without subscriptions.manage, and the student herself, cannot
select tests.login('samaFL');
set role authenticated;
select tests.throws(format('select public.admin_sub_reduce(%L, 1, %L)', (select u from t13l where k = 'samaSub'), 'xxx'), 'mfa_required', '13L reduce: a student cannot');
reset role;
-- more days than are left: it ends now → free, nothing deleted
insert into public.tasks (owner, title) values (tests.id('samaFL'), 'مهمة سما');
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok((public.admin_sub_reduce((select u from t13l where k = 'samaSub'), 400, 'إنهاء تصحيح') ->> 'ended')::boolean, '13L reduce: more than what is left ends it now');
select tests.throws(format('select public.admin_sub_reduce(%L, 1, %L)', (select u from t13l where k = 'samaSub'), 'مرة ثانية'), 'state', '13L reduce: an ended subscription cannot be reduced');
reset role;
select tests.ok(private.access_state(tests.id('samaFL')) = 'free', '13L reduce: …and she is back on the free plan');
select tests.ok((select count(*) from public.tasks where owner = tests.id('samaFL')) = 1, '13L reduce: nothing of hers is deleted');
select tests.ok((select count(*) from public.subscription_events where subscription_id = (select u from t13l where k = 'samaSub') and action in ('activate','renew')) = 1,
  '13L reduce: no new payment row (outside the income)');

select tests.logout();
select format('PASS: %s assertions', count(*)) as result from tests.log;
