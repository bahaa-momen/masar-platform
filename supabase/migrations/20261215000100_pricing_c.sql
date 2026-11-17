-- =============================================================================
-- Pricing and plans, part C: the launch price and its announcement (Q-115 a, Q-120), the group price
-- (Q-113 a) and the owner's monthly income report. ADDITIVE ONLY (N-2): new columns, one new table,
-- new functions; private.price_for, private.sub_with_plan, private.sub_event_plan,
-- admin_price_preview and my_plans are redefined, unchanged otherwise.
--
--   * Launch price: the owner chooses the plan, the launch price and the number of seats. The first
--     students who are activated or renewed on that plan while seats are left keep the launch price as
--     long as they renew within the grace days after their end (7 by default, Q-115 a); after that it is
--     lost for good. Seats are counted from the database (never a made-up number).
--   * The announcement (Q-120): texts in Arabic and English written by the owner, with {launch_price},
--     {normal_price}, {seats_left}, {seats_total}; a card on the sign-in / sign-up screens and on
--     "My subscription", and a line added to the first WhatsApp message. It disappears by itself when
--     the seats run out or the offer is turned off. launch_offer() is public and returns only the texts
--     and these numbers — no names, no student data.
--   * Group price: staff activate or renew several students together (at least the minimum the owner
--     set) and the group percentage applies.
--   * One discount only: the lowest of coupon, launch and group (Q-112 a).
--   * Income report: the amounts recorded per month (Asia/Hebron), per plan, per discount, coupons used.
-- =============================================================================

alter table public.platform_settings
  add column if not exists launch_enabled    boolean not null default false,
  add column if not exists launch_plan_id    uuid null references public.plans (id) on delete restrict,
  add column if not exists launch_price      numeric(8,2) null check (launch_price is null or (launch_price >= 0 and launch_price <= 10000)),
  add column if not exists launch_seats      integer null check (launch_seats is null or launch_seats between 1 and 100000),
  add column if not exists launch_show_seats boolean not null default true,
  add column if not exists launch_grace_days smallint not null default 7 check (launch_grace_days between 0 and 60),
  add column if not exists launch_text_ar    text not null default 'سعر الانطلاق: {launch_price} ₪ شهريًا بدل {normal_price} ₪ لأول {seats_total} مشترك. بقي {seats_left} مقعدًا.' check (char_length(launch_text_ar) <= 300),
  add column if not exists launch_text_en    text not null default 'Launch price: ₪{launch_price} a month instead of ₪{normal_price} for the first {seats_total} subscribers. {seats_left} seats left.' check (char_length(launch_text_en) <= 300),
  add column if not exists launch_wa_ar      text not null default 'رأيت سعر الانطلاق ({launch_price} ₪).' check (char_length(launch_wa_ar) <= 300),
  add column if not exists launch_wa_en      text not null default 'I saw the launch price (₪{launch_price}).' check (char_length(launch_wa_en) <= 300),
  add column if not exists group_enabled     boolean not null default false,
  add column if not exists group_min         smallint not null default 3 check (group_min between 2 and 50),
  add column if not exists group_percent     numeric(5,2) not null default 10 check (group_percent > 0 and group_percent <= 100);

create table public.launch_holders (
  student_id uuid primary key references public.profiles (id) on delete restrict,
  plan_id    uuid not null references public.plans (id) on delete restrict,
  price      numeric(8,2) not null check (price >= 0),
  since      timestamptz not null default now(),
  lost_at    timestamptz null
);
alter table public.launch_holders enable row level security;
revoke all on public.launch_holders from public, anon, authenticated;
grant select on public.launch_holders to authenticated;
create policy launch_holders_staff_read on public.launch_holders for select to authenticated
  using (private.has_perm('pricing.manage') or private.has_perm('subscriptions.view'));

alter table public.subscription_events add column if not exists discount text null check (discount is null or discount in ('coupon','launch','group'));

-- ---------------------------------------------------------------- the price (one discount, the lowest)

create or replace function private.launch_seats_left(s public.platform_settings) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select case when s.launch_seats is null then 0 else greatest(s.launch_seats - (select count(*)::int from public.launch_holders), 0) end;
$$;

create or replace function private.price_for2(p_student uuid, pl public.plans, p_code text, p_group boolean,
  out amount numeric, out coupon_id uuid, out discount text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
  h public.launch_holders;
  sb public.subscriptions;
  c public.coupons;
  v_code text := private.clean_code(p_code);
  v_problem text;
  v_launch boolean := false;
  v numeric;
begin
  amount := pl.price; coupon_id := null; discount := null;
  select * into s from public.platform_settings where id = 1;
  -- the coupon (an unknown or unusable code stops everything, as before)
  if v_code <> '' then
    select * into c from public.coupons where code = v_code;
    if not found then raise exception 'coupon:unknown' using errcode = '22023'; end if;
    v_problem := private.coupon_problem(c, p_student);
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
    v := private.coupon_price(pl.price, c);
    if v < amount then amount := v; coupon_id := c.id; discount := 'coupon'; end if;
  end if;
  -- the launch price: kept by its holders who renew in time; new holders while seats are left
  if s.launch_plan_id = pl.id and s.launch_price is not null then
    select * into h from public.launch_holders where student_id = p_student;
    if found then
      if h.lost_at is null then
        select * into sb from public.subscriptions where student_id = p_student and status <> 'deactivated' order by created_at desc limit 1;
        v_launch := sb.expires_at is null or sb.expires_at + make_interval(days => s.launch_grace_days) >= now();
      end if;
    else
      v_launch := s.launch_enabled and private.launch_seats_left(s) > 0;
    end if;
    if v_launch and coalesce(h.price, s.launch_price) < amount then
      amount := coalesce(h.price, s.launch_price); coupon_id := null; discount := 'launch';
    end if;
  end if;
  -- the group price
  if p_group and s.group_enabled then
    v := round(pl.price * (100 - s.group_percent) / 100, 2);
    if v < amount then amount := v; coupon_id := null; discount := 'group'; end if;
  end if;
end $$;

-- part B's name, same answer without the group (kept for anything that calls it)
create or replace function private.price_for(p_student uuid, pl public.plans, p_code text, out amount numeric, out coupon_id uuid)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r record;
begin
  select * into r from private.price_for2(p_student, pl, p_code, false);
  amount := r.amount; coupon_id := r.coupon_id;
end $$;

-- the event also keeps which discount was applied
create or replace function private.sub_event_plan() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_plan text := coalesce(current_setting('masar.sub_plan', true), '');
  v_amount text := coalesce(current_setting('masar.sub_amount', true), '');
  v_coupon text := coalesce(current_setting('masar.sub_coupon', true), '');
  v_discount text := coalesce(current_setting('masar.sub_discount', true), '');
begin
  if new.plan_id is null and v_plan <> '' and v_amount <> '' and new.action in ('activate','renew') then
    new.plan_id := v_plan::uuid;
    new.amount := v_amount::numeric;
    new.currency := 'ILS';
    if v_coupon <> '' then new.coupon_id := v_coupon::uuid; end if;
    if v_discount <> '' then new.discount := v_discount; end if;
  end if;
  return new;
end $$;

create or replace function private.sub_with_plan2(p_actor uuid, p_kind text, p_sub uuid, p_plan uuid, p_code text, p_note text, p_group boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  pl public.plans := private.load_plan(p_plan);
  sb public.subscriptions := private.load_sub(p_sub);
  s public.platform_settings;
  pr record;
  r jsonb;
begin
  select * into s from public.platform_settings where id = 1;
  -- Q-115 a: a launch holder who did not renew within the grace days loses the launch price for good
  update public.launch_holders h set lost_at = now()
   where h.student_id = sb.student_id and h.lost_at is null and sb.expires_at is not null
     and sb.expires_at + make_interval(days => s.launch_grace_days) < now();
  select * into pr from private.price_for2(sb.student_id, pl, p_code, p_group);
  perform private.with_price(pl, pr.amount, pr.coupon_id);
  perform set_config('masar.sub_discount', coalesce(pr.discount, ''), true);
  if p_kind = 'activate' then r := private.do_activate(p_actor, p_sub, pl.duration_days, p_note);
  else r := public.admin_sub_renew(p_sub, pl.duration_days, p_note); end if;
  perform private.without_plan();
  perform set_config('masar.sub_coupon', '', true);
  perform set_config('masar.sub_discount', '', true);
  update public.subscriptions set plan_id = pl.id where id = p_sub;
  if pr.coupon_id is not null then
    insert into public.coupon_redemptions (coupon_id, student_id, subscription_id, plan_id, price, amount, actor_id)
    values (pr.coupon_id, sb.student_id, p_sub, pl.id, pl.price, pr.amount, p_actor);
  end if;
  if pr.discount = 'launch' then
    insert into public.launch_holders (student_id, plan_id, price) values (sb.student_id, pl.id, pr.amount)
    on conflict (student_id) do nothing;
  end if;
  perform private.audit(p_actor, 'sub.plan', 'subscription', p_sub::text, null,
    jsonb_build_object('plan_id', pl.id, 'plan', pl.name_ar, 'price', pl.price, 'amount', pr.amount, 'currency', pl.currency, 'via', p_kind,
      'discount', pr.discount, 'coupon', (select code from public.coupons where id = pr.coupon_id)));
  return r || jsonb_build_object('plan_id', pl.id, 'amount', pr.amount, 'coupon_id', pr.coupon_id, 'discount', pr.discount);
end $$;

create or replace function private.sub_with_plan(p_actor uuid, p_kind text, p_sub uuid, p_plan uuid, p_code text, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return private.sub_with_plan2(p_actor, p_kind, p_sub, p_plan, p_code, p_note, false);
end $$;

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
  select * into pr from private.price_for2(sb.student_id, pl, p_code, false);
  return jsonb_build_object('price', pl.price, 'amount', pr.amount, 'coupon_id', pr.coupon_id, 'discount', pr.discount);
end $$;

-- ---------------------------------------------------------------- group activation (Q-113 a)

create or replace function public.admin_group_activate(p_subs uuid[], p_plan uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  s public.platform_settings;
  v_ids uuid[];
  v_id uuid;
  sb public.subscriptions;
  out_rows jsonb := '[]'::jsonb;
  r jsonb;
begin
  select * into s from public.platform_settings where id = 1;
  if not s.group_enabled then raise exception 'group:off' using errcode = '22023'; end if;
  select array_agg(distinct x) into v_ids from unnest(coalesce(p_subs, '{}'::uuid[])) x;
  if coalesce(cardinality(v_ids), 0) < s.group_min then raise exception 'group:min' using errcode = '22023'; end if;
  if cardinality(v_ids) > 50 then raise exception 'group:max' using errcode = '22023'; end if;
  perform private.load_plan(p_plan);
  foreach v_id in array v_ids loop
    select * into sb from public.subscriptions where id = v_id;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
    if sb.status = 'deactivated' then raise exception 'state' using errcode = '55000'; end if;
    if sb.status = 'active' then
      perform private.require('subscriptions.renew');
      r := private.sub_with_plan2(v_actor, 'renew', v_id, p_plan, '', p_note, true);
    else
      r := private.sub_with_plan2(v_actor, 'activate', v_id, p_plan, '', p_note, true);
    end if;
    out_rows := out_rows || jsonb_build_array(r);
  end loop;
  perform private.audit(v_actor, 'sub.group', 'subscription', v_ids[1]::text, null,
    jsonb_build_object('subscriptions', to_jsonb(v_ids), 'count', cardinality(v_ids), 'plan_id', p_plan, 'percent', s.group_percent));
  return jsonb_build_object('count', cardinality(v_ids), 'rows', out_rows);
end $$;

-- ---------------------------------------------------------------- the owner's settings

create or replace function public.admin_pricing_settings() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
begin
  select * into s from public.platform_settings where id = 1;
  return jsonb_build_object(
    'launch', jsonb_build_object('enabled', s.launch_enabled, 'plan_id', s.launch_plan_id, 'price', s.launch_price, 'seats', s.launch_seats,
      'show_seats', s.launch_show_seats, 'grace_days', s.launch_grace_days, 'text_ar', s.launch_text_ar, 'text_en', s.launch_text_en,
      'wa_ar', s.launch_wa_ar, 'wa_en', s.launch_wa_en,
      'holders', (select count(*) from public.launch_holders), 'kept', (select count(*) from public.launch_holders where lost_at is null)),
    'group', jsonb_build_object('enabled', s.group_enabled, 'min', s.group_min, 'percent', s.group_percent));
end $$;

create or replace function public.admin_launch_save(p_enabled boolean, p_plan uuid, p_price numeric, p_seats integer, p_show_seats boolean, p_grace integer,
  p_text_ar text, p_text_en text, p_wa_ar text, p_wa_en text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
begin
  if p_enabled is null or p_show_seats is null then raise exception 'invalid:flags' using errcode = '22023'; end if;
  if p_plan is not null and not exists (select 1 from public.plans where id = p_plan) then raise exception 'invalid:planId' using errcode = '22023'; end if;
  if p_price is not null and (p_price < 0 or p_price > 10000 or p_price <> round(p_price, 2)) then raise exception 'invalid:price' using errcode = '22023'; end if;
  if p_seats is not null and p_seats not between 1 and 100000 then raise exception 'invalid:seats' using errcode = '22023'; end if;
  if p_grace is null or p_grace not between 0 and 60 then raise exception 'invalid:grace' using errcode = '22023'; end if;
  if p_enabled and (p_plan is null or p_price is null or p_seats is null) then raise exception 'invalid:incomplete' using errcode = '22023'; end if;
  if p_enabled and p_price >= (select price from public.plans where id = p_plan) then raise exception 'invalid:notLower' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_text_ar, ''))) > 300 or char_length(btrim(coalesce(p_text_en, ''))) > 300
     or char_length(btrim(coalesce(p_wa_ar, ''))) > 300 or char_length(btrim(coalesce(p_wa_en, ''))) > 300 then
    raise exception 'invalid:text' using errcode = '22023';
  end if;
  if p_enabled and (btrim(coalesce(p_text_ar, '')) = '' or btrim(coalesce(p_text_en, '')) = '') then raise exception 'invalid:text' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1 for update;
  update public.platform_settings set launch_enabled = p_enabled, launch_plan_id = p_plan, launch_price = p_price, launch_seats = p_seats,
         launch_show_seats = p_show_seats, launch_grace_days = p_grace, launch_text_ar = btrim(coalesce(p_text_ar, '')), launch_text_en = btrim(coalesce(p_text_en, '')),
         launch_wa_ar = btrim(coalesce(p_wa_ar, '')), launch_wa_en = btrim(coalesce(p_wa_en, '')) where id = 1;
  perform private.audit(v_actor, 'settings.launch', 'settings', 'launch',
    jsonb_build_object('enabled', s.launch_enabled, 'plan_id', s.launch_plan_id, 'price', s.launch_price, 'seats', s.launch_seats, 'show_seats', s.launch_show_seats,
      'grace_days', s.launch_grace_days, 'text_ar', s.launch_text_ar, 'text_en', s.launch_text_en, 'wa_ar', s.launch_wa_ar, 'wa_en', s.launch_wa_en),
    jsonb_build_object('enabled', p_enabled, 'plan_id', p_plan, 'price', p_price, 'seats', p_seats, 'show_seats', p_show_seats,
      'grace_days', p_grace, 'text_ar', btrim(coalesce(p_text_ar, '')), 'text_en', btrim(coalesce(p_text_en, '')), 'wa_ar', btrim(coalesce(p_wa_ar, '')), 'wa_en', btrim(coalesce(p_wa_en, ''))));
end $$;

create or replace function public.admin_group_save(p_enabled boolean, p_min integer, p_percent numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
begin
  if p_enabled is null then raise exception 'invalid:enabled' using errcode = '22023'; end if;
  if p_min is null or p_min not between 2 and 50 then raise exception 'invalid:min' using errcode = '22023'; end if;
  if p_percent is null or p_percent <= 0 or p_percent > 100 or p_percent <> round(p_percent, 2) then raise exception 'invalid:percent' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1 for update;
  update public.platform_settings set group_enabled = p_enabled, group_min = p_min, group_percent = p_percent where id = 1;
  perform private.audit(v_actor, 'settings.group', 'settings', 'group',
    jsonb_build_object('enabled', s.group_enabled, 'min', s.group_min, 'percent', s.group_percent),
    jsonb_build_object('enabled', p_enabled, 'min', p_min, 'percent', p_percent));
end $$;

-- ---------------------------------------------------------------- the public announcement (Q-120)

-- Public (before signing in): only the owner's texts and these numbers. Nothing about any student.
create or replace function public.launch_offer() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
  pl public.plans;
  v_left integer;
begin
  select * into s from public.platform_settings where id = 1;
  if not found or not s.launch_enabled or s.launch_plan_id is null or s.launch_price is null then return jsonb_build_object('active', false); end if;
  select * into pl from public.plans where id = s.launch_plan_id;
  if not found or not pl.visible then return jsonb_build_object('active', false); end if;
  v_left := private.launch_seats_left(s);
  if v_left <= 0 then return jsonb_build_object('active', false); end if;
  return jsonb_build_object('active', true, 'plan_id', pl.id, 'plan_ar', pl.name_ar, 'plan_en', pl.name_en,
    'launch_price', s.launch_price, 'normal_price', pl.price,
    'seats_left', case when s.launch_show_seats then v_left end, 'seats_total', case when s.launch_show_seats then s.launch_seats end,
    'text_ar', s.launch_text_ar, 'text_en', s.launch_text_en, 'wa_ar', s.launch_wa_ar, 'wa_en', s.launch_wa_en);
end $$;

-- ---------------------------------------------------------------- the student's prices (redefined: her own price per plan)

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
                         'currency', p.currency, 'duration_days', p.duration_days, 'includes_ai', p.includes_ai,
                         'my_price', (private.price_for2(v_uid, p, '', false)).amount,
                         'my_discount', (private.price_for2(v_uid, p, '', false)).discount) order by p.sort, p.price, p.created_at)
                         from public.plans p where p.visible and (v_ai or not p.includes_ai)), '[]'::jsonb),
    'current', cur,
    'trial', coalesce(sb.trial, false),
    'trial_ends_at', case when sb.trial then sb.expires_at end);
end $$;

-- ---------------------------------------------------------------- the income report (pricing.manage)

create or replace function public.admin_income_report(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_from timestamptz;
  v_to timestamptz;
begin
  if p_month is null then raise exception 'invalid:month' using errcode = '22023'; end if;
  v_from := (date_trunc('month', p_month)::timestamp) at time zone 'Asia/Hebron';
  v_to := ((date_trunc('month', p_month) + interval '1 month')::timestamp) at time zone 'Asia/Hebron';
  return jsonb_build_object(
    'from', v_from, 'to', v_to,
    'total', coalesce((select sum(amount) from public.subscription_events where amount is not null and at >= v_from and at < v_to), 0),
    'count', (select count(*) from public.subscription_events where amount is not null and at >= v_from and at < v_to),
    'students', (select count(distinct s.student_id) from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                  where e.amount is not null and e.at >= v_from and e.at < v_to),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('name_ar', p.name_ar, 'name_en', p.name_en, 'count', x.n, 'total', x.t) order by x.t desc)
                       from (select plan_id, count(*) n, sum(amount) t from public.subscription_events
                              where amount is not null and at >= v_from and at < v_to group by plan_id) x
                       join public.plans p on p.id = x.plan_id), '[]'::jsonb),
    'discounts', coalesce((select jsonb_object_agg(coalesce(discount, 'none'), n)
                           from (select discount, count(*) n from public.subscription_events
                                  where amount is not null and at >= v_from and at < v_to group by discount) d), '{}'::jsonb),
    'coupons', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'count', x.n, 'total', x.t) order by x.n desc)
                         from (select coupon_id, count(*) n, sum(amount) t from public.coupon_redemptions where at >= v_from and at < v_to group by coupon_id) x
                         join public.coupons c on c.id = x.coupon_id), '[]'::jsonb),
    'trials', (select count(*) from public.profiles where trial_at >= v_from and trial_at < v_to),
    'launch_holders', (select count(*) from public.launch_holders where lost_at is null));
end $$;

revoke all on function public.admin_group_activate(uuid[], uuid, text), public.admin_pricing_settings(),
  public.admin_launch_save(boolean, uuid, numeric, integer, boolean, integer, text, text, text, text), public.admin_group_save(boolean, integer, numeric),
  public.launch_offer(), public.admin_income_report(date), public.admin_price_preview(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_group_activate(uuid[], uuid, text), public.admin_pricing_settings(),
  public.admin_launch_save(boolean, uuid, numeric, integer, boolean, integer, text, text, text, text), public.admin_group_save(boolean, integer, numeric),
  public.admin_income_report(date), public.admin_price_preview(uuid, uuid, text) to authenticated;
grant execute on function public.launch_offer() to anon, authenticated;
revoke all on function private.launch_seats_left(public.platform_settings), private.price_for2(uuid, public.plans, text, boolean),
  private.sub_with_plan2(uuid, text, uuid, uuid, text, text, boolean) from public, anon, authenticated;
