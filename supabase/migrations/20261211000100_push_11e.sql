-- =============================================================================
-- Phase 11E — notifications from the server, on the phone and the computer even when the site is
-- closed (Q-57 b, Q-58 b; decisions Q-98 a, Q-100 a, Q-102 a, Q-107 a). ADDITIVE ONLY (N-2).
--
--   * push_subscriptions: the devices where the student turned phone notifications on (the browser's
--     own push address and its two public keys — no content). Not academic: `student_id`, not `owner`.
--   * notification_settings gains the quiet hours (Q-100 a: 23:00–07:00 by default, hers to change).
--   * private.push_due(): what is due NOW for every student with a device — computed in the database
--     from the same records the bell uses: her reminders, tasks due soon, lectures starting soon,
--     exams at her day thresholds, unread support replies (Q-107 a), the subscription's end, and a
--     test she asked for. Her turned-off categories and quiet hours are respected; nothing about a
--     student whose content is closed (D-04) except her subscription and her support tickets.
--   * svc_push_take(): the push function (server only) takes the due list ONCE (each key is recorded
--     in push_sent first, so a notification is never sent twice) with the devices to send it to.
--   * The scheduler (Q-102 a): pg_cron calls the push function every 15 minutes — created STOPPED.
--     It is switched on, with the owner's permission, after the function is deployed.
--   * The keys that sign the notifications (VAPID) are made by the push function on its first run
--     and kept in the private schema; only the public half is readable (push_public_key()).
-- =============================================================================

-- ---------------------------------------------------------------- quiet hours (Q-100 a)
alter table public.notification_settings add column if not exists quiet_on boolean not null default true;
alter table public.notification_settings add column if not exists quiet_from smallint not null default 1380 check (quiet_from between 0 and 1439);
alter table public.notification_settings add column if not exists quiet_to smallint not null default 420 check (quiet_to between 0 and 1439);
grant insert (quiet_on, quiet_from, quiet_to) on public.notification_settings to authenticated;
grant update (quiet_on, quiet_from, quiet_to) on public.notification_settings to authenticated;

-- ---------------------------------------------------------------- devices
create table public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.profiles (id) on delete restrict,
  endpoint    text not null unique check (char_length(endpoint) between 20 and 1000 and endpoint ~ '^https://[^\s/]+/'),
  p256dh      text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth        text not null check (auth ~ '^[A-Za-z0-9_-]{16,32}$'),
  user_agent  text not null default '' check (char_length(user_agent) <= 300),
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz null,
  failures    smallint not null default 0
);
create index push_subscriptions_student on public.push_subscriptions (student_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated, public;
grant select on public.push_subscriptions to authenticated;
create policy push_subscriptions_own on public.push_subscriptions for select to authenticated using (student_id = auth.uid());

-- what was sent (never twice), and the tests a student asked for
create table public.push_sent (
  student_id uuid not null references public.profiles (id) on delete restrict,
  key        text not null check (char_length(key) <= 200),
  sent_at    timestamptz not null default now(),
  primary key (student_id, key)
);
alter table public.push_sent enable row level security;
revoke all on public.push_sent from anon, authenticated, public;

create table public.push_tests (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null references public.profiles (id) on delete restrict,
  requested_at timestamptz not null default now()
);
create index push_tests_student on public.push_tests (student_id, requested_at desc);
alter table public.push_tests enable row level security;
revoke all on public.push_tests from anon, authenticated, public;

-- the signing keys (made by the push function) and the scheduler's settings — private schema only
create table private.push_keys (
  id         boolean primary key default true check (id),
  public_key text not null,
  private_jwk jsonb not null,
  created_at timestamptz not null default now()
);
create table private.push_config (
  id           boolean primary key default true check (id),
  function_url text not null,
  token        text not null
);
insert into private.push_config (function_url, token)
  values ('https://ekoinshudojsqghchgqb.supabase.co/functions/v1/push', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (id) do nothing;
revoke all on private.push_keys, private.push_config from public, anon, authenticated;

-- ---------------------------------------------------------------- the student's own calls
create or replace function public.push_public_key() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select public_key from private.push_keys where id;
$$;

create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default '') returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := private.require_student();
begin
  if p_endpoint is null or p_endpoint !~ '^https://[^\s/]+/' or char_length(p_endpoint) > 1000 then raise exception 'invalid:endpoint' using errcode = '22023'; end if;
  if p_p256dh !~ '^[A-Za-z0-9_-]{80,100}$' or p_auth !~ '^[A-Za-z0-9_-]{16,32}$' then raise exception 'invalid:keys' using errcode = '22023'; end if;
  insert into public.push_subscriptions (student_id, endpoint, p256dh, auth, user_agent)
    values (v_me, p_endpoint, p_p256dh, p_auth, left(coalesce(p_user_agent, ''), 300))
    on conflict (endpoint) do update set student_id = excluded.student_id, p256dh = excluded.p256dh, auth = excluded.auth,
      user_agent = excluded.user_agent, failures = 0, created_at = now();
  -- at most 5 devices: the oldest goes
  delete from public.push_subscriptions where id in (
    select id from public.push_subscriptions where student_id = v_me order by created_at desc offset 5);
end $$;

create or replace function public.push_unsubscribe(p_endpoint text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := private.require_student();
begin
  delete from public.push_subscriptions where student_id = v_me and endpoint = p_endpoint;
end $$;

-- "send me a test": picked up by the next run (at most 3 an hour)
create or replace function public.push_test() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := private.require_student();
begin
  if not exists (select 1 from public.push_subscriptions where student_id = v_me) then raise exception 'state:no_device' using errcode = '22023'; end if;
  if (select count(*) from public.push_tests where student_id = v_me and requested_at > now() - interval '1 hour') >= 3 then
    raise exception 'limit:tests' using errcode = '22023';
  end if;
  insert into public.push_tests (student_id) values (v_me);
end $$;

-- ---------------------------------------------------------------- what is due now
-- One row per notification that should reach a phone now. `kind` and `args` are turned into words
-- by the push function in the student's language. Quiet hours are applied by svc_push_take.
create or replace function private.push_due(p_now timestamptz) returns table (student_id uuid, key text, kind text, title text, n integer, link text)
language sql stable security definer set search_path = public, pg_temp as $$
  with st as (
    select p.id, coalesce(ns.disabled, '{}'::text[]) as disabled,
           coalesce(ns.lecture_minutes, 15) as lecture_minutes, coalesce(ns.task_hours, 24) as task_hours,
           coalesce(ns.exam_days, '{7,3,1}'::smallint[]) as exam_days,
           private.access_state(p.id) in ('active', 'read_only') as readable
      from public.profiles p
      left join public.notification_settings ns on ns.owner = p.id
     where p.deleted_at is null
       and exists (select 1 from public.push_subscriptions s where s.student_id = p.id)
       and not exists (select 1 from public.staff_members m where m.user_id = p.id)
  )
  -- her own reminders (missed during quiet hours or an outage: still sent for 12 hours)
  select r.owner, 'reminder:' || r.id || ':' || to_char(r.remind_at at time zone 'UTC', 'YYYYMMDDHH24MI'), 'reminder',
         coalesce(nullif(btrim(t.title), ''), nullif(btrim(e.title), ''), nullif(btrim(l.title), ''), nullif(btrim(ev.title), ''), r.note), 0, '#app/notifications'
    from public.reminders r join st on st.id = r.owner and st.readable and not ('reminders' = any(st.disabled))
    left join public.tasks t on t.id = r.task_id
    left join public.exams e on e.id = r.exam_id
    left join public.lectures l on l.id = r.lecture_id
    left join public.calendar_events ev on ev.id = r.event_id
   where r.remind_at <= p_now and r.remind_at > p_now - interval '12 hours'
  union all
  -- tasks due within her chosen hours
  select t.owner, 'task:' || t.id || ':due:' || to_char(t.due_at at time zone 'UTC', 'YYYYMMDDHH24MI'), 'task_due', t.title,
         greatest(1, ceil(extract(epoch from (t.due_at - p_now)) / 3600))::int, '#app/tasks/' || t.id
    from public.tasks t join st on st.id = t.owner and st.readable and not ('tasks' = any(st.disabled))
   where t.status <> 'done' and t.archived_at is null and t.due_at > p_now and t.due_at <= p_now + make_interval(hours => st.task_hours)
  union all
  -- lectures starting within her chosen minutes
  select l.owner, 'lecture:' || l.id || ':' || to_char(l.starts_at at time zone 'UTC', 'YYYYMMDDHH24MI'), 'lecture_soon',
         coalesce(nullif(l.title, ''), c.name), greatest(1, ceil(extract(epoch from (l.starts_at - p_now)) / 60))::int, '#app/lectures/' || l.id
    from public.lectures l join st on st.id = l.owner and st.readable and not ('lectures' = any(st.disabled))
    join public.courses c on c.id = l.course_id
   where l.cancelled_at is null and l.starts_at > p_now and l.starts_at <= p_now + make_interval(mins => st.lecture_minutes)
  union all
  -- exams, once per threshold (the smallest one the time left is within)
  select x.owner, 'exam:' || x.id || ':' || x.d || 'd', 'exam_soon', x.title, x.days_left, '#app/exams/' || x.id
    from (
      select e.owner, e.id, e.title, ceil(extract(epoch from (e.starts_at - p_now)) / 86400)::int as days_left,
             (select min(d) from unnest(st.exam_days) d where e.starts_at - p_now <= make_interval(days => d)) as d
        from public.exams e join st on st.id = e.owner and st.readable and not ('exams' = any(st.disabled))
       where e.starts_at > p_now and e.starts_at <= p_now + interval '31 days'
    ) x
   where x.d is not null
  union all
  -- a support reply she has not opened (Q-107 a; in every account state)
  select k.student_id, 'ticket:' || k.id || ':' || to_char(k.last_staff_at at time zone 'UTC', 'YYYYMMDDHH24MISS'), 'ticket_reply', k.subject, 0, '#support/' || k.id
    from public.support_tickets k join st on st.id = k.student_id
   where k.last_staff_at is not null and k.last_staff_at > k.student_seen_at and k.last_staff_at > p_now - interval '7 days' and k.status <> 'closed'
  union all
  -- the subscription ends soon (the owner's reminder days)
  select s.student_id, 'sub:' || to_char(s.expires_at at time zone 'UTC', 'YYYYMMDDHH24MI') || ':' || y.d || 'd', 'sub_expiring', '',
         ceil(extract(epoch from (s.expires_at - p_now)) / 86400)::int, '#account'
    from public.subscriptions s join st on st.id = s.student_id
    cross join lateral (select min(d) as d from unnest(coalesce((select ps.reminder_days from public.platform_settings ps where ps.id = 1), array[7,3,1])) d where s.expires_at - p_now <= make_interval(days => d)) y
   where s.status = 'active' and s.expires_at > p_now and y.d is not null
  union all
  -- a test she asked for
  select q.student_id, 'test:' || q.id, 'test', '', 0, '#app/notifications/settings'
    from public.push_tests q join st on st.id = q.student_id
   where q.requested_at > p_now - interval '1 hour';
$$;
revoke all on function private.push_due(timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------- the push function's calls (server only)
-- The due list, ONCE: each key is recorded in push_sent before it is returned (so a failed or
-- repeated run never sends it twice), quiet hours are applied in the student's own time zone
-- (a notification held back is sent after them if it is still due), and the devices come with it.
-- `p_token` must be the scheduler's token: the function refuses to work for anyone else.
create or replace function public.svc_push_take(p_token text, p_now timestamptz default now())
returns table (student_id uuid, key text, kind text, title text, n integer, link text, language text, endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_token is null or p_token <> (select c.token from private.push_config c where c.id) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.push_sent where sent_at < p_now - interval '60 days';
  delete from public.push_tests where requested_at < p_now - interval '1 day';
  return query
  with due as (
    select d.*, coalesce(sp.time_zone, 'Asia/Hebron') as tz, coalesce(sp.language, 'ar') as lang,
           coalesce(ns.quiet_on, true) as quiet_on, coalesce(ns.quiet_from, 1380) as qf, coalesce(ns.quiet_to, 420) as qt
      from private.push_due(p_now) d
      left join public.student_preferences sp on sp.user_id = d.student_id
      left join public.notification_settings ns on ns.owner = d.student_id
  ), awake as (
    select due.* from due
     where not due.quiet_on or due.kind = 'test' or not (
       case when due.qf = due.qt then false
            when due.qf < due.qt then private.local_minute(p_now, due.tz) >= due.qf and private.local_minute(p_now, due.tz) < due.qt
            else private.local_minute(p_now, due.tz) >= due.qf or private.local_minute(p_now, due.tz) < due.qt end)
  ), fresh as (
    insert into public.push_sent (student_id, key) select a.student_id, a.key from awake a
      on conflict do nothing returning push_sent.student_id, push_sent.key
  )
  select a.student_id, a.key, a.kind, a.title, a.n, a.link, a.lang, s.endpoint, s.p256dh, s.auth
    from awake a join fresh f on f.student_id = a.student_id and f.key = a.key
    join public.push_subscriptions s on s.student_id = a.student_id
   order by a.student_id, a.key;
end $$;

create or replace function private.local_minute(p_at timestamptz, p_tz text) returns integer
language sql stable as $$
  select (extract(hour from (p_at at time zone p_tz)) * 60 + extract(minute from (p_at at time zone p_tz)))::int;
$$;

-- What happened to one send: gone (404/410 from the push service) → the device is removed;
-- other failures are counted and a device failing 10 times in a row is removed.
create or replace function public.svc_push_result(p_token text, p_endpoint text, p_ok boolean, p_gone boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_token is null or p_token <> (select c.token from private.push_config c where c.id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_gone then delete from public.push_subscriptions where endpoint = p_endpoint; return; end if;
  if p_ok then update public.push_subscriptions set last_ok_at = now(), failures = 0 where endpoint = p_endpoint; return; end if;
  update public.push_subscriptions set failures = failures + 1 where endpoint = p_endpoint;
  delete from public.push_subscriptions where endpoint = p_endpoint and failures >= 10;
end $$;

-- The signing keys: read them, or store them once (the first run makes them).
create or replace function public.svc_push_keys(p_token text, p_public text default null, p_private jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare k private.push_keys;
begin
  if p_token is null or p_token <> (select c.token from private.push_config c where c.id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_public is not null and p_private is not null then
    insert into private.push_keys (public_key, private_jwk) values (p_public, p_private) on conflict (id) do nothing;
  end if;
  select * into k from private.push_keys where id;
  if not found then return null; end if;
  return jsonb_build_object('public', k.public_key, 'private', k.private_jwk);
end $$;

-- The scheduler's job: one call to the push function, with the token. Does nothing without pg_net.
create or replace function private.push_tick() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c private.push_config;
begin
  select * into c from private.push_config where id;
  if not found or not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 30000)'
    using c.function_url, jsonb_build_object('token', c.token), jsonb_build_object('Content-Type', 'application/json');
end $$;

revoke all on function public.push_public_key(), public.push_subscribe(text, text, text, text), public.push_unsubscribe(text), public.push_test(),
  public.svc_push_take(text, timestamptz), public.svc_push_result(text, text, boolean, boolean), public.svc_push_keys(text, text, jsonb), private.push_tick() from public, anon, authenticated;
grant execute on function public.push_public_key(), public.push_subscribe(text, text, text, text), public.push_unsubscribe(text), public.push_test() to authenticated;
grant execute on function public.svc_push_take(text, timestamptz), public.svc_push_result(text, text, boolean, boolean), public.svc_push_keys(text, text, jsonb) to service_role;

-- ---------------------------------------------------------------- the scheduler (Q-102 a): created STOPPED
-- Where pg_cron and pg_net exist (Supabase), the job is created and switched off at once. It is switched
-- on, with the owner's permission, after the push function is deployed:
--     select cron.alter_job((select jobid from cron.job where jobname = 'push-every-15-min'), active := true);
-- Anything here failing must not stop the migration (the rest works without it).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
    create extension if not exists pg_cron;
    if not exists (select 1 from cron.job where jobname = 'push-every-15-min') then
      perform cron.schedule('push-every-15-min', '*/15 * * * *', 'select private.push_tick()');
    end if;
    perform cron.alter_job((select jobid from cron.job where jobname = 'push-every-15-min'), active := false);
  end if;
exception when others then
  raise notice 'push scheduler not created (%), the rest of 11E works without it', sqlerrm;
end $$;

-- A deleted account (11D) keeps no device and no push history.
create or replace function private.push_forget_deleted() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from public.push_subscriptions where student_id = new.id;
    delete from public.push_sent where student_id = new.id;
    delete from public.push_tests where student_id = new.id;
  end if;
  return new;
end $$;
create trigger profiles_push_forget after update of deleted_at on public.profiles
  for each row execute function private.push_forget_deleted();
