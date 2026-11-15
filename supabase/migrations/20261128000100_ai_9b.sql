-- =============================================================================
-- Phase 9B — the secure foundation of the AI assistant (plan docs/phase9-plan.md §9B;
-- D-07 a: Claude API, Haiku 5.5, 0.75 $ a month per student, a day = a fifth, platform budget 30 $;
-- C-7 a: consent before first use; Q-72 a: the owner sees numbers only).
--
--   * platform_settings: ai_enabled (off by default), ai_monthly_cents (75), ai_budget_cents (3000).
--   * ai_cap_overrides: one student's own monthly limit, set by the owner (like storage, Q-41).
--   * ai_consents: the student's consent (C-7), version-numbered; she withdraws it any time.
--   * ai_usage: one row per call to the provider — reserved before the call with an upper estimate,
--     settled after it with the real tokens and cost (micro-dollars). Nobody reads or writes the
--     table directly: the student sees her own totals through my_ai_status(), the owner sees totals
--     and per-student numbers through admin functions. Only the server (the Edge Function, with the
--     service role) can settle a call, so a student cannot lower her own usage.
--   * ai_reserve(kind, micros, model): runs with the CALLER'S session (the Edge Function forwards
--     the student's token). Refuses when the assistant is off, without consent, outside an active
--     subscription (D-04: read-only and locked stop the assistant), over her monthly or daily limit,
--     or over the platform budget. 'test' (the owner's connection test) needs settings.manage + AAL2.
--     Month and day are counted in Asia/Hebron time.
--
-- N-2: additive only (three columns, three tables, functions). No academic content is stored here:
-- prompts and answers are not kept (the conversations of 9D get their own table under P-17).
-- =============================================================================

alter table public.platform_settings
  add column ai_enabled       boolean not null default false,
  add column ai_monthly_cents integer not null default 75   check (ai_monthly_cents between 0 and 10000),
  add column ai_budget_cents  integer not null default 3000 check (ai_budget_cents between 0 and 1000000);

create table public.ai_cap_overrides (
  student_id    uuid primary key references public.profiles (id) on delete cascade,
  monthly_cents integer not null check (monthly_cents between 0 and 10000),
  reason        text not null default '' check (char_length(reason) <= 300),
  set_by        uuid null references auth.users (id) on delete set null,
  set_at        timestamptz not null default now()
);
alter table public.ai_cap_overrides enable row level security;
revoke all on public.ai_cap_overrides from anon, authenticated, public;

create table public.ai_consents (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  version      smallint not null check (version >= 1),
  consented_at timestamptz not null default now()
);
alter table public.ai_consents enable row level security;
revoke all on public.ai_consents from anon, authenticated, public;

create table public.ai_usage (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  kind            text not null check (kind in ('test','generate','summary','chat')),
  model           text not null check (char_length(model) between 1 and 80),
  status          text not null default 'reserved' check (status in ('reserved','done','failed')),
  reserved_micros bigint not null check (reserved_micros between 0 and 100000000),
  input_tokens    integer not null default 0 check (input_tokens >= 0),
  output_tokens   integer not null default 0 check (output_tokens >= 0),
  cost_micros     bigint not null default 0 check (cost_micros between 0 and 100000000),
  created_at      timestamptz not null default now(),
  settled_at      timestamptz null
);
create index ai_usage_user_time on public.ai_usage (user_id, created_at);
create index ai_usage_time on public.ai_usage (created_at);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated, public;

-- The consent text version the product shows (product/student/assistant). Raising it asks again.
create or replace function private.ai_consent_version() returns smallint
language sql immutable set search_path = '' as $$ select 1::smallint $$;

-- What a call counts: settled = its real cost; still reserved = the upper estimate; failed = its cost (0 unless charged).
create or replace function private.ai_counted(u public.ai_usage) returns bigint
language sql immutable set search_path = '' as $$
  select case when u.status = 'reserved' then u.reserved_micros else u.cost_micros end;
$$;

create or replace function private.ai_month_start() returns timestamptz
language sql stable set search_path = '' as $$
  select (date_trunc('month', now() at time zone 'Asia/Hebron')) at time zone 'Asia/Hebron';
$$;
create or replace function private.ai_day_start() returns timestamptz
language sql stable set search_path = '' as $$
  select (date_trunc('day', now() at time zone 'Asia/Hebron')) at time zone 'Asia/Hebron';
$$;

-- A student's monthly limit in micro-dollars: her own if the owner set one, otherwise the general one.
create or replace function private.ai_cap_micros(p_user uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select o.monthly_cents from public.ai_cap_overrides o where o.student_id = p_user),
                  (select s.ai_monthly_cents from public.platform_settings s where s.id = 1), 75)::bigint * 10000;
$$;

create or replace function private.ai_used_micros(p_user uuid, p_from timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(private.ai_counted(u)), 0)::bigint from public.ai_usage u where u.user_id = p_user and u.created_at >= p_from;
$$;

create or replace function private.ai_platform_micros(p_from timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(private.ai_counted(u)), 0)::bigint from public.ai_usage u where u.created_at >= p_from;
$$;

revoke all on function private.ai_consent_version(), private.ai_counted(public.ai_usage), private.ai_month_start(), private.ai_day_start(),
  private.ai_cap_micros(uuid), private.ai_used_micros(uuid, timestamptz), private.ai_platform_micros(timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------- the student

-- Her own state, numbers only (the product shows percentages).
create or replace function public.my_ai_status() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_cap bigint;
  v_month bigint;
  v_day bigint;
  v_consent smallint;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.platform_settings where id = 1;
  v_cap := private.ai_cap_micros(v_uid);
  v_month := private.ai_used_micros(v_uid, private.ai_month_start());
  v_day := private.ai_used_micros(v_uid, private.ai_day_start());
  select version into v_consent from public.ai_consents where user_id = v_uid;
  return jsonb_build_object(
    'enabled', s.ai_enabled,
    'consent_version', private.ai_consent_version(),
    'consented', v_consent is not null and v_consent >= private.ai_consent_version(),
    'can_use', private.can_write_content(),
    'month_used_micros', v_month,
    'month_cap_micros', v_cap,
    'day_used_micros', v_day,
    'day_cap_micros', v_cap / 5,
    'budget_reached', private.ai_platform_micros(private.ai_month_start()) >= s.ai_budget_cents::bigint * 10000,
    'month_resets_at', (private.ai_month_start() at time zone 'Asia/Hebron' + interval '1 month') at time zone 'Asia/Hebron',
    'day_resets_at', private.ai_day_start() + interval '1 day');
end $$;

-- C-7 a: she gives (p_on) or withdraws her consent. Staff have nothing to consent to.
create or replace function public.ai_consent_set(p_on boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not private.can_read_content() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_on is null then raise exception 'invalid:consent' using errcode = '22023'; end if;
  if p_on then
    insert into public.ai_consents (user_id, version, consented_at) values (v_uid, private.ai_consent_version(), now())
    on conflict (user_id) do update set version = excluded.version, consented_at = excluded.consented_at;
  else
    delete from public.ai_consents where user_id = v_uid;
  end if;
end $$;

-- ---------------------------------------------------------------- the server (Edge Function)

-- Before a call: checks everything and reserves the upper estimate. Runs as the caller (her token).
create or replace function public.ai_reserve(p_kind text, p_micros bigint, p_model text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_id bigint;
  v_cap bigint;
  v_month_from timestamptz := private.ai_month_start();
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('test','generate','summary','chat') then raise exception 'invalid:kind' using errcode = '22023'; end if;
  if p_micros is null or p_micros < 0 or p_micros > 5000000 then raise exception 'invalid:estimate' using errcode = '22023'; end if;
  if p_model is null or char_length(p_model) not between 1 and 80 then raise exception 'invalid:model' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1;
  -- one call at a time per person is counted (two tabs cannot both pass the same limit)
  perform pg_advisory_xact_lock(hashtextextended('ai:' || v_uid::text, 0));
  if p_kind = 'test' then
    perform private.require('settings.manage');
  else
    if exists (select 1 from public.staff_members where user_id = v_uid) then raise exception 'forbidden' using errcode = '42501'; end if;
    if not s.ai_enabled then raise exception 'ai:off' using errcode = '22023'; end if;
    if not private.can_write_content() then raise exception 'ai:readonly' using errcode = '42501'; end if;
    if not exists (select 1 from public.ai_consents c where c.user_id = v_uid and c.version >= private.ai_consent_version()) then
      raise exception 'ai:consent' using errcode = '22023';
    end if;
    v_cap := private.ai_cap_micros(v_uid);
    if private.ai_used_micros(v_uid, v_month_from) + p_micros > v_cap then raise exception 'ai:month' using errcode = '22023'; end if;
    if private.ai_used_micros(v_uid, private.ai_day_start()) + p_micros > v_cap / 5 then raise exception 'ai:day' using errcode = '22023'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:platform', 0));
  if private.ai_platform_micros(v_month_from) + p_micros > s.ai_budget_cents::bigint * 10000 then raise exception 'ai:budget' using errcode = '22023'; end if;
  insert into public.ai_usage (user_id, kind, model, reserved_micros) values (v_uid, p_kind, p_model, p_micros) returning id into v_id;
  return v_id;
end $$;

-- After a call: the real tokens and cost. The service role only (the Edge Function's server key).
create or replace function public.ai_settle(p_id bigint, p_ok boolean, p_input integer, p_output integer, p_cost bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_ok is null or p_input is null or p_output is null or p_cost is null or p_input < 0 or p_output < 0 or p_cost < 0 or p_cost > 100000000 then
    raise exception 'invalid:settle' using errcode = '22023';
  end if;
  update public.ai_usage set status = case when p_ok then 'done' else 'failed' end,
    input_tokens = p_input, output_tokens = p_output, cost_micros = p_cost, settled_at = now()
   where id = p_id and status = 'reserved';
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $$;

-- ---------------------------------------------------------------- the owner (numbers only, Q-72 a)

create or replace function public.admin_ai_settings() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
  v_from timestamptz := private.ai_month_start();
begin
  perform private.require('settings.manage');
  select * into s from public.platform_settings where id = 1;
  return jsonb_build_object(
    'enabled', s.ai_enabled, 'monthly_cents', s.ai_monthly_cents, 'budget_cents', s.ai_budget_cents,
    'month_micros', private.ai_platform_micros(v_from),
    'month_calls', (select count(*) from public.ai_usage where created_at >= v_from and status = 'done'),
    'month_failed', (select count(*) from public.ai_usage where created_at >= v_from and status = 'failed'),
    'month_students', (select count(distinct u.user_id) from public.ai_usage u where u.created_at >= v_from and u.kind <> 'test'),
    'month_test_micros', (select coalesce(sum(private.ai_counted(u)), 0) from public.ai_usage u where u.created_at >= v_from and u.kind = 'test'));
end $$;

create or replace function public.admin_ai_settings_set(p_enabled boolean, p_monthly_cents integer, p_budget_cents integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('settings.manage');
  s public.platform_settings;
begin
  if p_enabled is null then raise exception 'invalid:enabled' using errcode = '22023'; end if;
  if p_monthly_cents is null or p_monthly_cents < 0 or p_monthly_cents > 10000 then raise exception 'invalid:aiMonthly' using errcode = '22023'; end if;
  if p_budget_cents is null or p_budget_cents < 0 or p_budget_cents > 1000000 then raise exception 'invalid:aiBudget' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1 for update;
  update public.platform_settings set ai_enabled = p_enabled, ai_monthly_cents = p_monthly_cents, ai_budget_cents = p_budget_cents,
    updated_at = now(), updated_by = v_actor where id = 1;
  perform private.audit(v_actor, 'settings.ai', 'settings', 'platform',
    jsonb_build_object('enabled', s.ai_enabled, 'monthly_cents', s.ai_monthly_cents, 'budget_cents', s.ai_budget_cents),
    jsonb_build_object('enabled', p_enabled, 'monthly_cents', p_monthly_cents, 'budget_cents', p_budget_cents));
end $$;

-- Staff with users.view: one student's use this month as numbers (and her own limit if any).
create or replace function public.admin_student_ai(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  o public.ai_cap_overrides;
begin
  perform private.require('users.view');
  if not exists (select 1 from public.profiles where id = p_student)
     or exists (select 1 from public.staff_members where user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into o from public.ai_cap_overrides where student_id = p_student;
  return jsonb_build_object(
    'month_micros', private.ai_used_micros(p_student, private.ai_month_start()),
    'cap_micros', private.ai_cap_micros(p_student),
    'default_cents', (select ai_monthly_cents from public.platform_settings where id = 1),
    'custom_cents', o.monthly_cents,
    'reason', o.reason);
end $$;

-- Owner: one student's own monthly limit (p_cents null = back to the general limit).
create or replace function public.admin_student_ai_cap_set(p_student uuid, p_cents integer, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('settings.manage');
  o public.ai_cap_overrides;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not exists (select 1 from public.profiles where id = p_student)
     or exists (select 1 from public.staff_members where user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_cents is not null and (p_cents < 0 or p_cents > 10000) then raise exception 'invalid:aiMonthly' using errcode = '22023'; end if;
  if char_length(v_reason) > 300 then raise exception 'invalid:reason' using errcode = '22023'; end if;
  select * into o from public.ai_cap_overrides where student_id = p_student for update;
  if p_cents is null then
    delete from public.ai_cap_overrides where student_id = p_student;
  else
    insert into public.ai_cap_overrides (student_id, monthly_cents, reason, set_by, set_at)
    values (p_student, p_cents, v_reason, v_actor, now())
    on conflict (student_id) do update set monthly_cents = excluded.monthly_cents, reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  perform private.audit(v_actor, 'student.ai_cap', 'student', p_student::text,
    jsonb_build_object('monthly_cents', o.monthly_cents, 'reason', o.reason),
    jsonb_build_object('monthly_cents', p_cents, 'reason', case when p_cents is null then null else v_reason end));
end $$;

revoke all on function public.my_ai_status(), public.ai_consent_set(boolean), public.ai_reserve(text, bigint, text),
  public.ai_settle(bigint, boolean, integer, integer, bigint), public.admin_ai_settings(), public.admin_ai_settings_set(boolean, integer, integer),
  public.admin_student_ai(uuid), public.admin_student_ai_cap_set(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.my_ai_status(), public.ai_consent_set(boolean), public.ai_reserve(text, bigint, text),
  public.admin_ai_settings(), public.admin_ai_settings_set(boolean, integer, integer),
  public.admin_student_ai(uuid), public.admin_student_ai_cap_set(uuid, integer, text) to authenticated;
grant execute on function public.ai_settle(bigint, boolean, integer, integer, bigint) to service_role;
