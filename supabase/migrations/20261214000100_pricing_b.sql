-- =============================================================================
-- Pricing and plans, part B: the free trial and the coupons (plan approved 2026-11-16 18:29;
-- Q-109, Q-110 a, Q-112 a). ADDITIVE ONLY (N-2): new columns, two new tables, new functions and
-- triggers; plan_allows_ai and my_plans are redefined with new entries, unchanged otherwise.
--
--   * Free trial (Q-109): starts by itself when a student who signed up herself confirms her e-mail
--     (not an invited student, not staff), once per account, 7 days by default. The owner turns it on
--     or off and sets its length (1 to 30 days) with pricing.manage. It does not include the assistant
--     (Q-110 a). It ends like any subscription: read-only for 72 hours, then locked; nothing deleted.
--   * Coupons: a percentage or an amount, an optional end date, an optional number of uses, on/off;
--     each student uses a coupon once. The student may check a code (a few times an hour) and sees the
--     price after it; staff type the code when activating or renewing with a plan, and the DATABASE
--     computes the price (one discount only, Q-112 a) and keeps it with the event.
-- =============================================================================

alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library','announcement','tip','verse','ticket','feedback','access','plan','coupon'));

-- ---------------------------------------------------------------- the trial

alter table public.platform_settings
  add column if not exists trial_enabled boolean not null default true,
  add column if not exists trial_days    smallint not null default 7 check (trial_days between 1 and 30);
alter table public.subscriptions add column if not exists trial boolean not null default false;
alter table public.profiles add column if not exists trial_at timestamptz null;

-- Started once, by the database, when the e-mail of a self-registered student is confirmed.
create or replace function private.start_trial(p_uid uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
  pr public.profiles;
  sb public.subscriptions;
  v_exp timestamptz;
begin
  select * into s from public.platform_settings where id = 1;
  if not found or not s.trial_enabled then return; end if;
  select * into pr from public.profiles where id = p_uid for update;
  if not found or pr.created_by is not null or pr.status <> 'pending' or pr.trial_at is not null then return; end if;
  if exists (select 1 from public.staff_members where user_id = p_uid) then return; end if;
  select * into sb from public.subscriptions where student_id = p_uid and status <> 'deactivated' for update;
  if not found or sb.status <> 'pending' then return; end if;
  if exists (select 1 from public.subscription_events where subscription_id = sb.id and action <> 'create') then return; end if;
  v_exp := now() + make_interval(days => s.trial_days);
  update public.subscriptions set status = 'active', starts_at = now(), expires_at = v_exp, duration_days = s.trial_days,
         trial = true, updated_at = now() where id = sb.id;
  update public.profiles set status = 'active', trial_at = now() where id = p_uid;
  insert into public.subscription_events (subscription_id, action, old_expires_at, new_expires_at, actor_id, note)
  values (sb.id, 'activate', null, v_exp, null, 'trial');
  perform private.audit(null, 'sub.trial', 'subscription', sb.id::text, null,
    jsonb_build_object('status', 'active', 'expires_at', v_exp, 'days', s.trial_days));
end $$;

create or replace function private.on_email_confirmed() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.email_confirmed_at is not null and (tg_op = 'INSERT' or old.email_confirmed_at is null) then
    perform private.start_trial(new.id);
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_trial_insert on auth.users;
create trigger on_auth_user_trial_insert after insert on auth.users
  for each row execute function private.on_email_confirmed();
drop trigger if exists on_auth_user_trial_confirm on auth.users;
create trigger on_auth_user_trial_confirm after update of email_confirmed_at on auth.users
  for each row execute function private.on_email_confirmed();

-- Any activation or renewal by staff ends the trial flag (it is now a paid or granted subscription).
create or replace function private.sub_event_trial_end() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.actor_id is not null and new.action in ('activate','renew') then
    update public.subscriptions set trial = false where id = new.subscription_id and trial;
  end if;
  return new;
end $$;
drop trigger if exists subscription_events_trial_end on public.subscription_events;
create trigger subscription_events_trial_end after insert on public.subscription_events
  for each row execute function private.sub_event_trial_end();

create or replace function public.admin_trial_save(p_enabled boolean, p_days integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
begin
  if p_enabled is null then raise exception 'invalid:enabled' using errcode = '22023'; end if;
  if p_days is null or p_days not between 1 and 30 then raise exception 'invalid:days' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1 for update;
  update public.platform_settings set trial_enabled = p_enabled, trial_days = p_days where id = 1;
  perform private.audit(v_actor, 'settings.trial', 'settings', 'trial',
    jsonb_build_object('enabled', s.trial_enabled, 'days', s.trial_days), jsonb_build_object('enabled', p_enabled, 'days', p_days));
end $$;

create or replace function public.admin_trial_get() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
begin
  select * into s from public.platform_settings where id = 1;
  return jsonb_build_object('enabled', s.trial_enabled, 'days', s.trial_days);
end $$;

-- Q-110 a: the trial does not include the assistant (unless a plan that includes it is chosen later).
create or replace function private.plan_allows_ai(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select coalesce(p.includes_ai, not s.trial)
      from public.subscriptions s left join public.plans p on p.id = s.plan_id
     where s.student_id = p_uid and s.status <> 'deactivated'
     order by s.created_at desc limit 1), true);
$$;

-- ---------------------------------------------------------------- coupons

create table public.coupons (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[A-Z0-9][A-Z0-9-]{2,29}$'),
  kind        text not null check (kind in ('percent','amount')),
  value       numeric(8,2) not null check (value > 0 and (kind <> 'percent' or value <= 100) and value <= 10000),
  expires_at  timestamptz null,
  max_uses    integer null check (max_uses is null or max_uses between 1 and 100000),
  active      boolean not null default true,
  note        text not null default '' check (char_length(note) <= 200),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.coupon_redemptions (
  id          bigint generated always as identity primary key,
  coupon_id   uuid not null references public.coupons (id) on delete restrict,
  student_id  uuid not null references public.profiles (id) on delete restrict,
  subscription_id uuid not null references public.subscriptions (id) on delete restrict,
  plan_id     uuid not null references public.plans (id) on delete restrict,
  price       numeric(8,2) not null check (price >= 0),
  amount      numeric(8,2) not null check (amount >= 0),
  actor_id    uuid not null references auth.users (id) on delete restrict,
  at          timestamptz not null default now(),
  unique (coupon_id, student_id)
);

-- a student's own code checks, to slow down guessing (20 an hour)
create table private.coupon_checks (
  user_id uuid not null,
  at      timestamptz not null default now()
);
create index coupon_checks_user_at on private.coupon_checks (user_id, at);

alter table public.coupons enable row level security;
alter table public.coupon_redemptions enable row level security;
revoke all on public.coupons, public.coupon_redemptions from public, anon, authenticated;
grant select on public.coupons, public.coupon_redemptions to authenticated;
create policy coupons_staff_read on public.coupons for select to authenticated
  using (private.has_perm('pricing.manage') or private.has_perm('subscriptions.view'));
create policy coupon_redemptions_staff_read on public.coupon_redemptions for select to authenticated
  using (private.has_perm('pricing.manage') or private.has_perm('subscriptions.view'));

alter table public.subscription_events add column if not exists coupon_id uuid null references public.coupons (id) on delete restrict;

create or replace function private.clean_code(p text) returns text
language sql immutable as $$ select upper(btrim(coalesce(p, ''))); $$;

-- Why a coupon cannot be used now by this student (null = it can).
create or replace function private.coupon_problem(c public.coupons, p_student uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when not c.active then 'coupon:inactive'
    when c.expires_at is not null and c.expires_at <= now() then 'coupon:expired'
    when exists (select 1 from public.coupon_redemptions r where r.coupon_id = c.id and r.student_id = p_student) then 'coupon:already'
    when c.max_uses is not null and (select count(*) from public.coupon_redemptions r where r.coupon_id = c.id) >= c.max_uses then 'coupon:used_up'
    else null end;
$$;

create or replace function private.coupon_price(p_price numeric, c public.coupons) returns numeric
language sql immutable as $$
  select case when c.kind = 'percent' then round(p_price * (100 - c.value) / 100, 2)
              else greatest(p_price - c.value, 0) end;
$$;

-- The price of a plan for a student (part C adds the launch price and the group price; one discount
-- only, the lowest, Q-112 a). Returns the amount and the coupon applied (null when none).
create or replace function private.price_for(p_student uuid, pl public.plans, p_code text, out amount numeric, out coupon_id uuid)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c public.coupons;
  v_code text := private.clean_code(p_code);
  v_problem text;
begin
  amount := pl.price; coupon_id := null;
  if v_code = '' then return; end if;
  select * into c from public.coupons where code = v_code;
  if not found then raise exception 'coupon:unknown' using errcode = '22023'; end if;
  v_problem := private.coupon_problem(c, p_student);
  if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  if private.coupon_price(pl.price, c) < amount then amount := private.coupon_price(pl.price, c); coupon_id := c.id; end if;
end $$;

create or replace function public.admin_coupon_save(
  p_id uuid, p_code text, p_kind text, p_value numeric, p_expires_at timestamptz, p_max_uses integer, p_active boolean, p_note text
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_code text := private.clean_code(p_code);
  v_note text := btrim(coalesce(p_note, ''));
  old public.coupons;
  v_id uuid;
begin
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{2,29}$' then raise exception 'invalid:code' using errcode = '22023'; end if;
  if p_kind is null or p_kind not in ('percent','amount') then raise exception 'invalid:kind' using errcode = '22023'; end if;
  if p_value is null or p_value <= 0 or p_value <> round(p_value, 2) or p_value > 10000 or (p_kind = 'percent' and p_value > 100) then
    raise exception 'invalid:value' using errcode = '22023';
  end if;
  if p_max_uses is not null and p_max_uses not between 1 and 100000 then raise exception 'invalid:maxUses' using errcode = '22023'; end if;
  if p_active is null then raise exception 'invalid:active' using errcode = '22023'; end if;
  if char_length(v_note) > 200 then raise exception 'invalid:note' using errcode = '22023'; end if;
  if exists (select 1 from public.coupons where code = v_code and id is distinct from p_id) then raise exception 'duplicate:code' using errcode = '23505'; end if;
  if p_id is null then
    if p_expires_at is not null and p_expires_at <= now() then raise exception 'invalid:expiresAt' using errcode = '22023'; end if;
    insert into public.coupons (code, kind, value, expires_at, max_uses, active, note)
    values (v_code, p_kind, p_value, p_expires_at, p_max_uses, p_active, v_note) returning id into v_id;
    perform private.audit(v_actor, 'coupon.create', 'coupon', v_id::text, null,
      jsonb_build_object('code', v_code, 'kind', p_kind, 'value', p_value, 'expires_at', p_expires_at, 'max_uses', p_max_uses, 'active', p_active));
    return v_id;
  end if;
  select * into old from public.coupons where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  update public.coupons set code = v_code, kind = p_kind, value = p_value, expires_at = p_expires_at, max_uses = p_max_uses,
         active = p_active, note = v_note, updated_at = now() where id = p_id;
  perform private.audit(v_actor, 'coupon.update', 'coupon', p_id::text,
    jsonb_build_object('code', old.code, 'kind', old.kind, 'value', old.value, 'expires_at', old.expires_at, 'max_uses', old.max_uses, 'active', old.active),
    jsonb_build_object('code', v_code, 'kind', p_kind, 'value', p_value, 'expires_at', p_expires_at, 'max_uses', p_max_uses, 'active', p_active));
  return p_id;
end $$;

-- The student checks a code: the price of every shown plan after it, or why it cannot be used. Nothing is used up here.
create or replace function public.coupon_check(p_code text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_code text := private.clean_code(p_code);
  v_ai boolean := coalesce((select ai_enabled from public.platform_settings where id = 1), false);
  c public.coupons;
  v_problem text;
begin
  if v_uid is null or exists (select 1 from public.staff_members where user_id = v_uid) then raise exception 'forbidden' using errcode = '42501'; end if;
  if (select count(*) from private.coupon_checks where user_id = v_uid and at > now() - interval '1 hour') >= 20 then
    raise exception 'coupon:too_many' using errcode = '22023';
  end if;
  insert into private.coupon_checks (user_id) values (v_uid);
  delete from private.coupon_checks where at < now() - interval '1 day';
  -- answered, not raised: a raised error would also undo the count of this check
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{2,29}$' then return jsonb_build_object('error', 'coupon:unknown'); end if;
  select * into c from public.coupons where code = v_code;
  if not found then return jsonb_build_object('error', 'coupon:unknown'); end if;
  v_problem := private.coupon_problem(c, v_uid);
  if v_problem is not null then return jsonb_build_object('error', v_problem); end if;
  return jsonb_build_object('error', null, 'code', c.code, 'kind', c.kind, 'value', c.value, 'expires_at', c.expires_at,
    'prices', coalesce((select jsonb_object_agg(p.id::text, private.coupon_price(p.price, c))
                          from public.plans p where p.visible and (v_ai or not p.includes_ai)), '{}'::jsonb));
end $$;

-- ---------------------------------------------------------------- activation and renewal with a plan and a code

create or replace function private.with_price(pl public.plans, p_amount numeric, p_coupon uuid) returns void
language plpgsql set search_path = public, pg_temp as $$
begin
  perform set_config('masar.sub_plan', pl.id::text, true);
  perform set_config('masar.sub_amount', p_amount::text, true);
  perform set_config('masar.sub_coupon', coalesce(p_coupon::text, ''), true);
end $$;

-- the event also keeps the coupon (redefined: unchanged otherwise)
create or replace function private.sub_event_plan() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_plan text := coalesce(current_setting('masar.sub_plan', true), '');
  v_amount text := coalesce(current_setting('masar.sub_amount', true), '');
  v_coupon text := coalesce(current_setting('masar.sub_coupon', true), '');
begin
  if new.plan_id is null and v_plan <> '' and v_amount <> '' and new.action in ('activate','renew') then
    new.plan_id := v_plan::uuid;
    new.amount := v_amount::numeric;
    new.currency := 'ILS';
    if v_coupon <> '' then new.coupon_id := v_coupon::uuid; end if;
  end if;
  return new;
end $$;

create or replace function private.sub_with_plan(p_actor uuid, p_kind text, p_sub uuid, p_plan uuid, p_code text, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  pl public.plans := private.load_plan(p_plan);
  sb public.subscriptions := private.load_sub(p_sub);
  pr record;
  r jsonb;
begin
  select * into pr from private.price_for(sb.student_id, pl, p_code);
  perform private.with_price(pl, pr.amount, pr.coupon_id);
  if p_kind = 'activate' then r := private.do_activate(p_actor, p_sub, pl.duration_days, p_note);
  else r := public.admin_sub_renew(p_sub, pl.duration_days, p_note); end if;
  perform private.without_plan();
  perform set_config('masar.sub_coupon', '', true);
  update public.subscriptions set plan_id = pl.id where id = p_sub;
  if pr.coupon_id is not null then
    insert into public.coupon_redemptions (coupon_id, student_id, subscription_id, plan_id, price, amount, actor_id)
    values (pr.coupon_id, sb.student_id, p_sub, pl.id, pl.price, pr.amount, p_actor);
  end if;
  perform private.audit(p_actor, 'sub.plan', 'subscription', p_sub::text, null,
    jsonb_build_object('plan_id', pl.id, 'plan', pl.name_ar, 'price', pl.price, 'amount', pr.amount, 'currency', pl.currency, 'via', p_kind,
      'coupon', (select code from public.coupons where id = pr.coupon_id)));
  return r || jsonb_build_object('plan_id', pl.id, 'amount', pr.amount, 'coupon_id', pr.coupon_id);
end $$;

create or replace function public.admin_sub_activate_plan(p_sub uuid, p_plan uuid, p_code text, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return private.sub_with_plan(private.require('subscriptions.manage'), 'activate', p_sub, p_plan, p_code, p_note);
end $$;

create or replace function public.admin_sub_renew_plan(p_sub uuid, p_plan uuid, p_code text, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return private.sub_with_plan(private.require('subscriptions.renew'), 'renew', p_sub, p_plan, p_code, p_note);
end $$;

-- What a staff member sees before confirming: the price for this student with this code (nothing used).
create or replace function public.admin_price_preview(p_sub uuid, p_plan uuid, p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.view');
  pl public.plans := private.load_plan(p_plan);
  sb public.subscriptions;
  pr record;
begin
  select * into sb from public.subscriptions where id = p_sub;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into pr from private.price_for(sb.student_id, pl, p_code);
  return jsonb_build_object('price', pl.price, 'amount', pr.amount, 'coupon_id', pr.coupon_id);
end $$;

-- ---------------------------------------------------------------- what the student reads (redefined with the trial)

create or replace function public.my_plans() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_ai boolean := coalesce((select ai_enabled from public.platform_settings where id = 1), false);
  sb public.subscriptions;
  cur jsonb;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into sb from public.subscriptions where student_id = v_uid and status <> 'deactivated' order by created_at desc limit 1;
  if sb.plan_id is not null then
    select jsonb_build_object('id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'includes_ai', p.includes_ai,
             'amount', (select e.amount from public.subscription_events e where e.subscription_id = sb.id and e.plan_id is not null order by e.at desc, e.id desc limit 1),
             'currency', p.currency)
      into cur from public.plans p where p.id = sb.plan_id;
  end if;
  return jsonb_build_object(
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'price', p.price,
                         'currency', p.currency, 'duration_days', p.duration_days, 'includes_ai', p.includes_ai) order by p.sort, p.price, p.created_at)
                         from public.plans p where p.visible and (v_ai or not p.includes_ai)), '[]'::jsonb),
    'current', cur,
    'trial', coalesce(sb.trial, false),
    'trial_ends_at', case when sb.trial then sb.expires_at end);
end $$;

revoke all on function public.admin_trial_save(boolean, integer), public.admin_trial_get(), public.admin_coupon_save(uuid, text, text, numeric, timestamptz, integer, boolean, text),
  public.coupon_check(text), public.admin_sub_activate_plan(uuid, uuid, text, text), public.admin_sub_renew_plan(uuid, uuid, text, text),
  public.admin_price_preview(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_trial_save(boolean, integer), public.admin_trial_get(), public.admin_coupon_save(uuid, text, text, numeric, timestamptz, integer, boolean, text),
  public.coupon_check(text), public.admin_sub_activate_plan(uuid, uuid, text, text), public.admin_sub_renew_plan(uuid, uuid, text, text),
  public.admin_price_preview(uuid, uuid, text) to authenticated;
revoke all on function private.start_trial(uuid), private.on_email_confirmed(), private.sub_event_trial_end(), private.coupon_problem(public.coupons, uuid),
  private.coupon_price(numeric, public.coupons), private.price_for(uuid, public.plans, text), private.with_price(public.plans, numeric, uuid),
  private.sub_with_plan(uuid, text, uuid, uuid, text, text), private.clean_code(text) from public, anon, authenticated;
revoke all on private.coupon_checks from public, anon, authenticated;
