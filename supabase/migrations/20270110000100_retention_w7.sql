-- =============================================================================
-- W-7 (13M-R, the owner 2026-11-30; built 2026-12-02 «أبدأ فيه الان»): the 12 months in the terms (s11p):
-- «If you do not sign in for 12 months in a row, the account and all its content are deleted. We e-mail
-- you 60 days and again 7 days before, with how to export your data, and any sign-in before then cancels
-- the deletion and starts the count again. An ended subscription alone never deletes anything.»
-- Q-91 / D-08 (fixed): no account is deleted without a person approving. So the server does everything up
-- to the decision and the OWNER approves, with the same button and the same deletion as today:
--   * activity = the last sign-in (auth) or the last use of the app (profiles.last_seen_at, written once an
--     hour at most by touch_seen()) — a student who stays signed in on her phone is active;
--   * private.retention_tick() (daily): for a student with no paid time and no open deletion request,
--     due = last activity + 12 months; a 60-day and a 7-day notice are queued (e-mail + phone, sent by the
--     push function); when due AND both notices are old enough (60 / 7 days, even if queued late), a
--     deletion request of kind «inactive» opens, ready for approval (no 14 more days: the warnings were the
--     grace). Staff accounts, deleted cards and anyone paying are never counted.
--   * any use of the account (touch_seen) clears her notices and cancels an «inactive» request at once.
--   * the owner may switch it off and change the months (12–36) in the admin; audited.
-- N-2: additive only.
-- =============================================================================

alter table public.profiles add column if not exists last_seen_at timestamptz null;

alter table public.platform_settings
  add column if not exists retention_on boolean not null default true,
  add column if not exists retention_months smallint not null default 12 check (retention_months between 12 and 36);

-- who started a request: the student, the staff (11H) or the inactivity rule (W-7)
alter table public.deletion_requests
  add column if not exists kind text not null default 'student' check (kind in ('student','staff','inactive'));
update public.deletion_requests set kind = 'staff' where requested_by is not null and kind = 'student';

-- the notices (server only: no policy, no grant)
create table public.retention_notices (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.profiles (id) on delete restrict,
  stage       smallint not null check (stage in (60, 7)),
  due_at      timestamptz not null,
  created_at  timestamptz not null default now(),
  push_at     timestamptz null,
  email_at    timestamptz null,
  email_tries smallint not null default 0,
  unique (student_id, stage)
);
alter table public.retention_notices enable row level security;
revoke all on public.retention_notices from anon, authenticated, public;

-- the last activity of a student (sign-in or use), never earlier than the account itself
create or replace function private.last_active(p_uid uuid) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(p.created_at, p.last_seen_at, (to_jsonb(u) ->> 'last_sign_in_at')::timestamptz)
    from public.profiles p left join auth.users u on u.id = p.id where p.id = p_uid;
$$;

-- students the rule may count: not staff, card not deleted, no paid time running (an open deletion request
-- is checked in the daily run itself, so her notices stay while the owner decides)
create or replace function private.retention_counts(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles p where p.id = p_uid and p.deleted_at is null)
     and not exists (select 1 from public.staff_members s where s.user_id = p_uid)
     and not exists (select 1 from public.subscriptions s where s.student_id = p_uid and s.status = 'active'
                       and not s.trial and s.expires_at > now());
$$;

-- her use of the app: once an hour at most; clears the notices and cancels an «inactive» request
create or replace function public.touch_seen() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.profiles set last_seen_at = now()
   where id = v_uid and (last_seen_at is null or last_seen_at < now() - interval '1 hour');
  if not found then return; end if;
  delete from public.retention_notices where student_id = v_uid;
  update public.deletion_requests set status = 'cancelled', cancelled_at = now()
   where student_id = v_uid and kind = 'inactive' and status = 'pending';
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform private.audit(v_uid, 'student.delete_auto_cancel', 'student', v_uid::text, null, jsonb_build_object('reason', 'signed_in'));
  end if;
end $$;
revoke all on function public.touch_seen() from public, anon;
grant execute on function public.touch_seen() to authenticated;

-- the daily run; returns what it did (for the tests and the owner)
create or replace function private.retention_tick(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
  r record;
  v_due timestamptz;
  n60 public.retention_notices;
  n7 public.retention_notices;
  v_q60 integer := 0;
  v_q7 integer := 0;
  v_req integer := 0;
  v_req_id uuid;
begin
  select * into s from public.platform_settings where id = 1;
  if not s.retention_on then return jsonb_build_object('on', false); end if;
  -- notices of someone who came back or is no longer counted are dropped
  delete from public.retention_notices n
   where not private.retention_counts(n.student_id)
      or private.last_active(n.student_id) + make_interval(months => s.retention_months) > n.due_at + interval '1 minute';
  for r in
    select p.id from public.profiles p
     where p.deleted_at is null
       and private.last_active(p.id) + make_interval(months => s.retention_months) - interval '60 days' <= p_now
  loop
    continue when not private.retention_counts(r.id)
      or exists (select 1 from public.deletion_requests d where d.student_id = r.id and d.status in ('pending','executing'));
    v_due := private.last_active(r.id) + make_interval(months => s.retention_months);
    select * into n60 from public.retention_notices where student_id = r.id and stage = 60;
    if not found then
      insert into public.retention_notices (student_id, stage, due_at, created_at) values (r.id, 60, v_due, p_now) returning * into n60;
      v_q60 := v_q60 + 1;
    end if;
    select * into n7 from public.retention_notices where student_id = r.id and stage = 7;
    if not found and p_now >= greatest(v_due, n60.created_at + interval '53 days') - interval '7 days' then
      insert into public.retention_notices (student_id, stage, due_at, created_at) values (r.id, 7, v_due, p_now) returning * into n7;
      v_q7 := v_q7 + 1;
    end if;
    -- the request: never before the date, nor before 60 days after the first notice and 7 after the second
    if n7.id is not null and p_now >= greatest(v_due, n60.created_at + interval '60 days', n7.created_at + interval '7 days') then
      insert into public.deletion_requests (student_id, grace_until, kind) values (r.id, p_now, 'inactive') returning id into v_req_id;
      perform private.audit(null, 'student.delete_request_auto', 'student', r.id::text, null,
        jsonb_build_object('request', v_req_id, 'last_active', private.last_active(r.id), 'months', s.retention_months));
      v_req := v_req + 1;
    end if;
  end loop;
  return jsonb_build_object('on', true, 'notice60', v_q60, 'notice7', v_q7, 'requests', v_req);
end $$;
revoke all on function private.last_active(uuid), private.retention_counts(uuid), private.retention_tick(timestamptz) from public, anon, authenticated;

-- the push function takes the notices not sent yet (with the devices and her e-mail), then reports
create or replace function public.svc_retention_take(p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_token is null or p_token <> (select c.token from private.push_config c where c.id) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.id, 'stage', n.stage, 'due_at', n.due_at, 'email', p.email, 'name', p.display_name,
      'language', coalesce(sp.language, 'ar'), 'push_done', n.push_at is not null, 'email_done', n.email_at is not null,
      'devices', coalesce((select jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
                             from public.push_subscriptions d where d.student_id = n.student_id), '[]'::jsonb)))
      from public.retention_notices n
      join public.profiles p on p.id = n.student_id
      left join public.student_preferences sp on sp.user_id = n.student_id
     where (n.push_at is null or (n.email_at is null and n.email_tries < 5))
       and n.created_at > now() - interval '30 days'), '[]'::jsonb);
end $$;
create or replace function public.svc_retention_result(p_token text, p_id uuid, p_push boolean, p_email boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_token is null or p_token <> (select c.token from private.push_config c where c.id) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.retention_notices
     set push_at = case when p_push then coalesce(push_at, now()) else push_at end,
         email_at = case when p_email is true then coalesce(email_at, now()) else email_at end,
         email_tries = case when p_email is false then email_tries + 1 else email_tries end
   where id = p_id;
end $$;
revoke all on function public.svc_retention_take(text), public.svc_retention_result(text, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.svc_retention_take(text), public.svc_retention_result(text, uuid, boolean, boolean) to service_role;

-- the owner's switch and months (settings.manage, audited), and what is coming (numbers only)
create or replace function public.admin_retention() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.platform_settings;
begin
  perform private.require('settings.manage');
  select * into s from public.platform_settings where id = 1;
  return jsonb_build_object('on', s.retention_on, 'months', s.retention_months,
    'notices', (select count(*) from public.retention_notices),
    'emails_failed', (select count(*) from public.retention_notices where email_at is null and email_tries >= 5),
    'waiting', (select count(*) from public.deletion_requests where kind = 'inactive' and status = 'pending'));
end $$;
create or replace function public.admin_retention_set(p_on boolean, p_months integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('settings.manage');
  v_before jsonb := public.admin_retention();
begin
  if p_on is null or p_months is null or p_months not between 12 and 36 then raise exception 'invalid:retention' using errcode = '22023'; end if;
  update public.platform_settings set retention_on = p_on, retention_months = p_months where id = 1;
  perform private.audit(v_actor, 'settings.retention', 'settings', 'retention',
    jsonb_build_object('on', v_before -> 'on', 'months', v_before -> 'months'), jsonb_build_object('on', p_on, 'months', p_months));
end $$;
revoke all on function public.admin_retention(), public.admin_retention_set(boolean, integer) from public, anon;
grant execute on function public.admin_retention(), public.admin_retention_set(boolean, integer) to authenticated;

-- the daily job (pg_cron where it exists; never stops the migration)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if not exists (select 1 from cron.job where jobname = 'retention-daily') then
      perform cron.schedule('retention-daily', '41 3 * * *', 'select private.retention_tick()');
    end if;
  end if;
exception when others then
  raise notice 'retention_w7: scheduler not created (%)', sqlerrm;
end $$;
