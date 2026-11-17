-- =============================================================================
-- Pricing and plans, part A (plan approved by the owner 2026-11-16 18:29; Q-109…Q-120; 11H approved
-- 2026-11-17 14:20). ADDITIVE ONLY (N-2): one new table, new columns, new functions; the permission
-- catalog, the grantable lists, the audit kinds, ai_reserve and my_ai_status are redefined with new
-- entries and are unchanged otherwise. Nothing existing is removed.
--
--   * plans: the monthly plans the owner manages (names in Arabic and English, price in shekels,
--     30 days, with or without the assistant, shown or hidden, order). Never deleted (hide instead):
--     the subscription history points at them.
--   * pricing.manage (Q-116 b): the owner holds it; others only when the owner grants it.
--   * admin_sub_activate_plan / admin_sub_renew_plan: the same activation and renewal as before, with
--     the plan chosen. The plan's price at that moment is written into the subscription event
--     (plan_id, amount, currency): a snapshot that never changes when the price changes later.
--     The amount is computed here, never sent by the browser.
--   * my_plans(): what a signed-in person may read: the shown plans (the assistant plan only while the
--     assistant is on, Q-118 a) and her own current plan. No other student's data.
--   * Q-111 a: the assistant only for a plan that includes it (ai_reserve refuses with ai:plan).
--     A subscription without a plan (made before this part) keeps its old behaviour.
-- =============================================================================

-- ---------------------------------------------------------------- the permission (Q-116 b)

create or replace function private.perm_catalog() returns text[]
language sql immutable as $$
  select array[
    'reports.view',
    'users.view','users.create','users.suspend','users.delete',
    'subscriptions.view','subscriptions.manage','subscriptions.renew',
    'tickets.view','tickets.reply','tickets.assign',
    'feedback.view','feedback.manage',
    'contact.manage','contact.own',
    'staff.manage','audit.view','settings.manage',
    'library.manage',
    'announcements.manage',
    'pricing.manage',
    'access.exceptional'
  ]::text[];
$$;

create or replace function private.role_grantable(p_role text) returns text[]
language sql immutable as $$
  select case p_role
    when 'admin' then array[
      'reports.view','users.view','users.create','users.suspend',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage','contact.manage',
      'library.manage','announcements.manage','users.delete','pricing.manage']::text[]
    when 'supervisor' then array[
      'reports.view','users.view','users.create','users.suspend',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage',
      'library.manage','announcements.manage','users.delete','pricing.manage']::text[]
    else array[]::text[]
  end;
$$;

alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library','announcement','tip','verse','ticket','feedback','access','plan'));

-- ---------------------------------------------------------------- plans

create table public.plans (
  id            uuid primary key default gen_random_uuid(),
  name_ar       text not null check (char_length(name_ar) between 1 and 60),
  name_en       text not null check (char_length(name_en) between 1 and 60),
  price         numeric(8,2) not null check (price >= 0 and price <= 10000),
  currency      text not null default 'ILS' check (currency in ('ILS')),
  duration_days integer not null default 30 check (duration_days between 1 and 3650),
  includes_ai   boolean not null default false,
  visible       boolean not null default true,
  sort          integer not null default 0 check (sort between 0 and 999),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.plans enable row level security;
revoke all on public.plans from public, anon, authenticated;
grant select on public.plans to authenticated;
-- staff who handle subscriptions or prices read every plan; students read through my_plans()
create policy plans_staff_read on public.plans for select to authenticated
  using (private.has_perm('subscriptions.view') or private.has_perm('pricing.manage'));

alter table public.subscriptions add column if not exists plan_id uuid null references public.plans (id) on delete restrict;
alter table public.subscription_events
  add column if not exists plan_id  uuid null references public.plans (id) on delete restrict,
  add column if not exists amount   numeric(8,2) null check (amount is null or amount >= 0),
  add column if not exists currency text null check (currency is null or currency in ('ILS')),
  add constraint subscription_events_plan_snapshot_check check ((plan_id is null) = (amount is null) and (amount is null) = (currency is null));

-- The plan and its price are written into the event by the plan functions below (a snapshot).
-- They pass them through two settings that live only inside that one transaction.
create or replace function private.sub_event_plan() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_plan text := coalesce(current_setting('masar.sub_plan', true), '');
  v_amount text := coalesce(current_setting('masar.sub_amount', true), '');
begin
  if new.plan_id is null and v_plan <> '' and v_amount <> '' and new.action in ('activate','renew') then
    new.plan_id := v_plan::uuid;
    new.amount := v_amount::numeric;
    new.currency := 'ILS';
  end if;
  return new;
end $$;
drop trigger if exists subscription_events_plan on public.subscription_events;
create trigger subscription_events_plan before insert on public.subscription_events
  for each row execute function private.sub_event_plan();

-- ---------------------------------------------------------------- the owner's plans (pricing.manage)

create or replace function public.admin_plan_save(
  p_id uuid, p_name_ar text, p_name_en text, p_price numeric, p_includes_ai boolean, p_visible boolean, p_sort integer
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_ar text := btrim(coalesce(p_name_ar, ''));
  v_en text := btrim(coalesce(p_name_en, ''));
  old public.plans;
  v_id uuid;
begin
  if char_length(v_ar) not between 1 and 60 then raise exception 'invalid:nameAr' using errcode = '22023'; end if;
  if char_length(v_en) not between 1 and 60 then raise exception 'invalid:nameEn' using errcode = '22023'; end if;
  if p_price is null or p_price < 0 or p_price > 10000 or p_price <> round(p_price, 2) then raise exception 'invalid:price' using errcode = '22023'; end if;
  if p_includes_ai is null or p_visible is null then raise exception 'invalid:flags' using errcode = '22023'; end if;
  if p_sort is null or p_sort not between 0 and 999 then raise exception 'invalid:sort' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.plans (name_ar, name_en, price, includes_ai, visible, sort)
    values (v_ar, v_en, p_price, p_includes_ai, p_visible, p_sort) returning id into v_id;
    perform private.audit(v_actor, 'plan.create', 'plan', v_id::text, null,
      jsonb_build_object('name_ar', v_ar, 'name_en', v_en, 'price', p_price, 'includes_ai', p_includes_ai, 'visible', p_visible, 'sort', p_sort));
    return v_id;
  end if;
  select * into old from public.plans where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  update public.plans set name_ar = v_ar, name_en = v_en, price = p_price, includes_ai = p_includes_ai,
         visible = p_visible, sort = p_sort, updated_at = now() where id = p_id;
  perform private.audit(v_actor, 'plan.update', 'plan', p_id::text,
    jsonb_build_object('name_ar', old.name_ar, 'name_en', old.name_en, 'price', old.price, 'includes_ai', old.includes_ai, 'visible', old.visible, 'sort', old.sort),
    jsonb_build_object('name_ar', v_ar, 'name_en', v_en, 'price', p_price, 'includes_ai', p_includes_ai, 'visible', p_visible, 'sort', p_sort));
  return p_id;
end $$;

-- ---------------------------------------------------------------- activation and renewal with a plan

create or replace function private.load_plan(p_plan uuid) returns public.plans
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare pl public.plans;
begin
  select * into pl from public.plans where id = p_plan;
  if not found then raise exception 'invalid:planId' using errcode = '22023'; end if;
  return pl;
end $$;

create or replace function private.with_plan(pl public.plans) returns void
language plpgsql set search_path = public, pg_temp as $$
begin
  perform set_config('masar.sub_plan', pl.id::text, true);
  perform set_config('masar.sub_amount', pl.price::text, true);
end $$;

create or replace function private.without_plan() returns void
language plpgsql set search_path = public, pg_temp as $$
begin
  perform set_config('masar.sub_plan', '', true);
  perform set_config('masar.sub_amount', '', true);
end $$;

create or replace function public.admin_sub_activate_plan(p_sub uuid, p_plan uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  pl public.plans := private.load_plan(p_plan);
  r jsonb;
begin
  perform private.with_plan(pl);
  r := private.do_activate(v_actor, p_sub, pl.duration_days, p_note);
  perform private.without_plan();
  update public.subscriptions set plan_id = pl.id where id = p_sub;
  perform private.audit(v_actor, 'sub.plan', 'subscription', p_sub::text, null,
    jsonb_build_object('plan_id', pl.id, 'plan', pl.name_ar, 'amount', pl.price, 'currency', pl.currency, 'via', 'activate'));
  return r || jsonb_build_object('plan_id', pl.id, 'amount', pl.price);
end $$;

create or replace function public.admin_sub_renew_plan(p_sub uuid, p_plan uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.renew');
  pl public.plans := private.load_plan(p_plan);
  r jsonb;
begin
  perform private.with_plan(pl);
  r := public.admin_sub_renew(p_sub, pl.duration_days, p_note);
  perform private.without_plan();
  update public.subscriptions set plan_id = pl.id where id = p_sub;
  perform private.audit(v_actor, 'sub.plan', 'subscription', p_sub::text, null,
    jsonb_build_object('plan_id', pl.id, 'plan', pl.name_ar, 'amount', pl.price, 'currency', pl.currency, 'via', 'renew'));
  return r || jsonb_build_object('plan_id', pl.id, 'amount', pl.price);
end $$;

-- ---------------------------------------------------------------- the assistant and the plan (Q-111 a, Q-118 a)

-- The current subscription's plan decides; a subscription without a plan (made before this part) keeps
-- the old behaviour. Staff never use the assistant as students (ai_reserve refuses them earlier).
create or replace function private.plan_allows_ai(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select coalesce(p.includes_ai, true)
      from public.subscriptions s left join public.plans p on p.id = s.plan_id
     where s.student_id = p_uid and s.status <> 'deactivated'
     order by s.created_at desc limit 1), true);
$$;

-- What a signed-in person may read: the shown plans and her own current plan (and what she paid for it).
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
    'current', cur);
end $$;

-- ---------------------------------------------------------------- the assistant: redefined with the plan check (unchanged otherwise)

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
    'plan_allows', private.plan_allows_ai(v_uid),
    'month_used_micros', v_month,
    'month_cap_micros', v_cap,
    'day_used_micros', v_day,
    'day_cap_micros', v_cap / 5,
    'budget_reached', private.ai_platform_micros(private.ai_month_start()) >= s.ai_budget_cents::bigint * 10000,
    'month_resets_at', (private.ai_month_start() at time zone 'Asia/Hebron' + interval '1 month') at time zone 'Asia/Hebron',
    'day_resets_at', private.ai_day_start() + interval '1 day');
end $$;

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
    -- Pricing A (Q-111 a): the assistant belongs to the plan that includes it
    if not private.plan_allows_ai(v_uid) then raise exception 'ai:plan' using errcode = '22023'; end if;
    v_cap := private.ai_cap_micros(v_uid);
    if private.ai_used_micros(v_uid, v_month_from) + p_micros > v_cap then raise exception 'ai:month' using errcode = '22023'; end if;
    if private.ai_used_micros(v_uid, private.ai_day_start()) + p_micros > v_cap / 5 then raise exception 'ai:day' using errcode = '22023'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:platform', 0));
  if private.ai_platform_micros(v_month_from) + p_micros > s.ai_budget_cents::bigint * 10000 then raise exception 'ai:budget' using errcode = '22023'; end if;
  insert into public.ai_usage (user_id, kind, model, reserved_micros) values (v_uid, p_kind, p_model, p_micros) returning id into v_id;
  return v_id;
end $$;

revoke all on function public.admin_plan_save(uuid, text, text, numeric, boolean, boolean, integer), public.admin_sub_activate_plan(uuid, uuid, text),
  public.admin_sub_renew_plan(uuid, uuid, text), public.my_plans() from public, anon, authenticated;
grant execute on function public.admin_plan_save(uuid, text, text, numeric, boolean, boolean, integer), public.admin_sub_activate_plan(uuid, uuid, text),
  public.admin_sub_renew_plan(uuid, uuid, text), public.my_plans() to authenticated;
revoke all on function private.plan_allows_ai(uuid), private.load_plan(uuid), private.with_plan(public.plans), private.without_plan(),
  private.sub_event_plan() from public, anon, authenticated;
