-- =============================================================================
-- Phase 14A — the coins («كوين» / Coins) and the cost card (plan: claude/خطة-المرحلة14.md; P-1, P-2, P-8;
-- 13M-4). The owner's decisions 2026-11-30:
--   * Sonnet 5.5 for explanations, files, exams and guides; Haiku 5.5 for the small things (P-1).
--   * The heavy operations cost coins; a light chat stays under the monthly money limit (P-2 a).
--   * Every plan gives a monthly coin allowance (resets each month in Asia/Hebron time); she can buy
--     coin packs with a receipt, as she pays a plan (13K); the owner can also grant coins by hand.
--   * Earning coins by invitations: after the launch (not here).
--   * The free plan keeps its number of uses (13L) and spends no coins.
-- What is added (N-2: additive only):
--   * plans.ai_coins_month — the monthly allowance of a plan (Pro 120, others 0 until the owner sets them).
--   * platform_settings.coin_prices — coins per operation kind (chat with Sonnet, cards/questions, summary/guide).
--   * coin_packs — packs the owner sells (name, coins, price); students read the enabled ones.
--   * coin_ledger — every coin movement (month spend, extra spend, refund, pack, grant). Nobody reads or
--     writes it directly: functions only. A failed call gives its coins back.
--   * payment_requests: a request is for a plan OR a coin pack (pack_id, coins); approving a pack request
--     adds its coins (the 13K flow, the same receipts and permission).
--   * ai_reserve(kind, micros, model, coin_kind): the 13L checks + the coins of that operation kind at the
--     owner's price (`ai:coins`; null = a light call, no coins); the 3-argument form stays (no coins) for the
--     function already deployed.
--   * my_coins(), admin_coins_settings(), admin_coins_settings_set(), admin_coin_pack_save/delete(),
--     admin_student_coins(), admin_coins_grant(), admin_ai_costs() (the owner's cost card: numbers only).
-- =============================================================================

alter table public.plans add column ai_coins_month integer not null default 0 check (ai_coins_month between 0 and 100000);
update public.plans set ai_coins_month = 120 where includes_ai;

alter table public.platform_settings add column coin_prices jsonb not null
  default '{"chat": 4, "generate": 6, "summary": 8}'::jsonb;
-- Note for the owner (not changed here): with Sonnet one explanation of a 30-page file reserves about 0.2 $
-- before the call, so the old safety limit (1 $ a month, a fifth a day) would refuse it. The coins now set
-- what a student may do; the owner raises the money limit (a safety net) in the admin's AI settings.

create table public.coin_packs (
  id         uuid primary key default gen_random_uuid(),
  name_ar    text not null check (char_length(name_ar) between 1 and 60 and name_ar = btrim(name_ar)),
  name_en    text not null check (char_length(name_en) between 1 and 60 and name_en = btrim(name_en)),
  coins      integer not null check (coins between 1 and 100000),
  price      numeric(8,2) not null check (price >= 0 and price <= 10000),
  currency   text not null default 'ILS',
  enabled    boolean not null default true,
  sort       integer not null default 0 check (sort between 0 and 999),
  created_at timestamptz not null default now()
);
alter table public.coin_packs enable row level security;
revoke all on public.coin_packs from public, anon, authenticated;
grant select on public.coin_packs to authenticated;
create policy coin_packs_read on public.coin_packs for select to authenticated
  using (enabled or private.has_perm('pricing.manage'));

create table public.coin_ledger (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  delta       integer not null check (delta <> 0 and delta between -100000 and 100000),
  pool        text not null check (pool in ('month','extra')),
  reason      text not null check (reason in ('spend','refund','pack','grant')),
  usage_id    bigint null references public.ai_usage (id) on delete set null,
  request_id  uuid null,
  note        text null check (note is null or char_length(note) <= 300),
  actor_id    uuid null references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  check ((reason in ('spend') and delta < 0) or (reason in ('refund','pack','grant') and delta > 0)),
  check (reason <> 'pack' or pool = 'extra'),
  check (reason <> 'grant' or pool = 'extra')
);
create index coin_ledger_user on public.coin_ledger (user_id, created_at desc);
create index coin_ledger_usage on public.coin_ledger (usage_id) where usage_id is not null;
alter table public.coin_ledger enable row level security;
revoke all on public.coin_ledger from public, anon, authenticated;

-- ---------------------------------------------------------------- her coins

-- The allowance of her current plan this month (0 while free, without a plan, or on a plan without the assistant).
create or replace function private.coins_allowance(p_uid uuid) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select case when private.is_free(p_uid) then 0 else coalesce((
    select case when coalesce(p.includes_ai, false) then p.ai_coins_month else 0 end
      from public.subscriptions s left join public.plans p on p.id = s.plan_id
     where s.student_id = p_uid and s.status <> 'deactivated'
     order by s.created_at desc limit 1), 0) end;
$$;

-- What is left this month of the allowance, and the extra coins (packs and grants) she keeps until spent.
create or replace function private.coins_state(p_uid uuid) returns table (allowance integer, month_left integer, extra integer)
language sql stable security definer set search_path = public, pg_temp as $$
  with a as (select private.coins_allowance(p_uid) as v),
       m as (select coalesce(sum(delta), 0)::integer as v from public.coin_ledger
              where user_id = p_uid and pool = 'month' and created_at >= private.ai_month_start()),
       x as (select coalesce(sum(delta), 0)::integer as v from public.coin_ledger where user_id = p_uid and pool = 'extra')
  select a.v, greatest(0, a.v + m.v), greatest(0, x.v) from a, m, x;
$$;
revoke all on function private.coins_allowance(uuid), private.coins_state(uuid) from public, anon;
grant execute on function private.coins_allowance(uuid), private.coins_state(uuid) to authenticated;

-- The coins of one operation kind (0 = no coins: light chat with Haiku, the owner's test).
create or replace function private.coin_price(p_kind text) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(((select coin_prices from public.platform_settings where id = 1) ->> p_kind)::integer, 0);
$$;

create or replace function public.my_coins() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  st record;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into st from private.coins_state(v_uid);
  return jsonb_build_object(
    'free', private.is_free(v_uid),
    'allowance', st.allowance, 'month_left', st.month_left, 'extra', st.extra, 'total', st.month_left + st.extra,
    'resets_at', (private.ai_month_start() at time zone 'Asia/Hebron' + interval '1 month') at time zone 'Asia/Hebron',
    'prices', (select coin_prices from public.platform_settings where id = 1),
    'packs', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name_ar', k.name_ar, 'name_en', k.name_en, 'coins', k.coins, 'price', k.price, 'currency', k.currency) order by k.sort, k.coins)
                         from public.coin_packs k where k.enabled), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- the server: reserve with coins, settle with refund

-- 13L's ai_reserve + p_coin_kind: a heavy operation needs its coins at the owner's price (the month's
-- allowance first, then the extra). The price is read here, never sent by the caller.
create or replace function public.ai_reserve(p_kind text, p_micros bigint, p_model text, p_coin_kind text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_id bigint;
  v_cap bigint;
  v_free boolean := false;
  v_month_from timestamptz := private.ai_month_start();
  st record;
  v_from_month integer;
  p_coins integer;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('test','generate','summary','chat') then raise exception 'invalid:kind' using errcode = '22023'; end if;
  if p_micros is null or p_micros < 0 or p_micros > 5000000 then raise exception 'invalid:estimate' using errcode = '22023'; end if;
  if p_model is null or char_length(p_model) not between 1 and 80 then raise exception 'invalid:model' using errcode = '22023'; end if;
  if p_coin_kind is not null and p_coin_kind not in ('chat','generate','summary') then raise exception 'invalid:coins' using errcode = '22023'; end if;
  p_coins := case when p_coin_kind is null then 0 else private.coin_price(p_coin_kind) end;
  select * into s from public.platform_settings where id = 1;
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
    v_free := private.is_free(v_uid);
    if v_free then
      -- 13L: a free student has a number of uses a month (whatever the plans include); no coins
      if private.ai_uses_month(v_uid) >= s.free_ai_uses then raise exception 'ai:free' using errcode = '22023'; end if;
    elsif not private.plan_allows_ai(v_uid) then
      raise exception 'ai:plan' using errcode = '22023';
    end if;
    v_cap := private.ai_cap_micros(v_uid);
    if private.ai_used_micros(v_uid, v_month_from) + p_micros > v_cap then raise exception 'ai:month' using errcode = '22023'; end if;
    if private.ai_used_micros(v_uid, private.ai_day_start()) + p_micros > v_cap / 5 then raise exception 'ai:day' using errcode = '22023'; end if;
    if not v_free and p_coins > 0 then
      select * into st from private.coins_state(v_uid);
      if st.month_left + st.extra < p_coins then raise exception 'ai:coins' using errcode = '22023'; end if;
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:platform', 0));
  if private.ai_platform_micros(v_month_from) + p_micros > s.ai_budget_cents::bigint * 10000 then raise exception 'ai:budget' using errcode = '22023'; end if;
  insert into public.ai_usage (user_id, kind, model, reserved_micros) values (v_uid, p_kind, p_model, p_micros) returning id into v_id;
  if p_kind <> 'test' and not v_free and p_coins > 0 then
    v_from_month := least(p_coins, st.month_left);
    if v_from_month > 0 then
      insert into public.coin_ledger (user_id, delta, pool, reason, usage_id) values (v_uid, -v_from_month, 'month', 'spend', v_id);
    end if;
    if p_coins - v_from_month > 0 then
      insert into public.coin_ledger (user_id, delta, pool, reason, usage_id) values (v_uid, -(p_coins - v_from_month), 'extra', 'spend', v_id);
    end if;
  end if;
  return v_id;
end $$;

-- The deployed function (13N) still calls the 3-argument form: no coins.
create or replace function public.ai_reserve(p_kind text, p_micros bigint, p_model text) returns bigint
language sql security definer set search_path = public, pg_temp as $$
  select public.ai_reserve(p_kind, p_micros, p_model, null::text);
$$;

-- 9B's settle + a failed call gives its coins back (to the pool they came from).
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
  if not p_ok then
    insert into public.coin_ledger (user_id, delta, pool, reason, usage_id)
    select l.user_id, -l.delta, l.pool, 'refund', l.usage_id from public.coin_ledger l where l.usage_id = p_id and l.reason = 'spend';
  end if;
end $$;

-- ---------------------------------------------------------------- coin packs bought with a receipt (13K)

alter table public.payment_requests alter column plan_id drop not null;
alter table public.payment_requests add column pack_id uuid null references public.coin_packs (id) on delete restrict;
alter table public.payment_requests add column coins integer null check (coins is null or coins between 1 and 100000);
alter table public.payment_requests add constraint payment_requests_plan_or_pack
  check ((plan_id is not null and pack_id is null and coins is null) or (plan_id is null and pack_id is not null and coins is not null));

-- She asks for a pack (a paid plan is not needed to buy coins, but the free plan cannot spend them: the
-- assistant needs a plan with it). The price is the pack's own; the approval adds the coins.
create or replace function public.my_coin_request(p_pack uuid, p_method uuid, p_reference text, p_note text, p_receipt text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  k public.coin_packs;
  m public.payment_methods;
  sb public.subscriptions;
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_path text := nullif(btrim(coalesce(p_receipt, '')), '');
  v_id uuid;
begin
  if v_uid is null or exists (select 1 from public.staff_members where user_id = v_uid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not coalesce((select ai_enabled from public.platform_settings where id = 1), false) then raise exception 'ai:off' using errcode = '22023'; end if;
  select * into k from public.coin_packs where id = p_pack and enabled;
  if not found then raise exception 'invalid:pack' using errcode = '22023'; end if;
  select * into m from public.payment_methods where id = p_method and enabled;
  if not found then raise exception 'invalid:method' using errcode = '22023'; end if;
  if v_path is not null and v_path !~ ('^' || v_uid::text || '/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|pdf)$') then
    raise exception 'invalid:receipt' using errcode = '22023';
  end if;
  if v_path is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'receipts' and o.name = v_path) then
    raise exception 'invalid:receipt' using errcode = '22023';
  end if;
  if v_path is null and v_ref is null then raise exception 'invalid:proof' using errcode = '22023'; end if;
  select * into sb from public.subscriptions where student_id = v_uid and status <> 'deactivated' order by created_at desc limit 1;
  if not found then raise exception 'state' using errcode = '55000'; end if;
  if exists (select 1 from public.payment_requests where student_id = v_uid and status = 'pending') then
    raise exception 'pay:open' using errcode = '55000';
  end if;
  insert into public.payment_requests (student_id, subscription_id, plan_id, pack_id, coins, method_id, method_name, amount, currency, reference, note, receipt_path)
  values (v_uid, sb.id, null, k.id, k.coins, m.id, m.name_ar, k.price, k.currency, v_ref, v_note, v_path)
  returning id into v_id;
  return v_id;
end $$;

-- 13K's approve + a pack request: its coins are added to her extra coins (no subscription change).
create or replace function public.admin_payment_approve(p_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  q public.payment_requests;
  sb public.subscriptions;
  r jsonb;
  v_note text := left(btrim(coalesce(p_note, '')), 400);
begin
  select * into q from public.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if q.status <> 'pending' then raise exception 'state' using errcode = '55000'; end if;
  select * into sb from public.subscriptions where id = q.subscription_id;
  if sb.status = 'deactivated' then raise exception 'state' using errcode = '55000'; end if;
  v_note := btrim('#' || left(q.id::text, 8) || ' ' || q.method_name || coalesce(' · ' || q.reference, '') || case when v_note <> '' then ' · ' || v_note else '' end);
  if q.pack_id is not null then
    insert into public.coin_ledger (user_id, delta, pool, reason, request_id, note, actor_id)
    values (q.student_id, q.coins, 'extra', 'pack', q.id, left(v_note, 300), v_actor);
    r := jsonb_build_object('coins', q.coins, 'amount', q.amount);
  elsif sb.status = 'active' then
    -- the same choice as the group activation: an active subscription is renewed, any other is activated
    perform private.require('subscriptions.renew');
    r := private.sub_with_plan2(v_actor, 'renew', sb.id, q.plan_id, coalesce(q.code, ''), v_note, false);
  else
    r := private.sub_with_plan2(v_actor, 'activate', sb.id, q.plan_id, coalesce(q.code, ''), v_note, false);
  end if;
  update public.payment_requests set status = 'approved', decided_by = v_actor, decided_at = now() where id = p_id;
  perform private.audit(v_actor, 'payment.approve', 'payment', p_id::text, null,
    jsonb_build_object('student_id', q.student_id, 'plan_id', q.plan_id, 'pack_id', q.pack_id, 'coins', q.coins, 'requested', q.amount, 'charged', r -> 'amount', 'method', q.method_name, 'reference', q.reference));
  return r;
end $$;

-- ---------------------------------------------------------------- the owner

create or replace function public.admin_coins_settings() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('pricing.manage');
  return jsonb_build_object(
    'prices', (select coin_prices from public.platform_settings where id = 1),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'includes_ai', p.includes_ai, 'coins', p.ai_coins_month) order by p.price)
                         from public.plans p), '[]'::jsonb),
    'packs', coalesce((select jsonb_agg(to_jsonb(k) order by k.sort, k.coins) from public.coin_packs k), '[]'::jsonb));
end $$;

-- Prices per operation kind (0–1000 each) and each plan's monthly coins (0–100000). Audited.
create or replace function public.admin_coins_settings_set(p_prices jsonb, p_plans jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_before jsonb := public.admin_coins_settings();
  k text;
  e record;
begin
  if p_prices is null or jsonb_typeof(p_prices) <> 'object' then raise exception 'invalid:prices' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_prices) loop
    if k not in ('chat','generate','summary') or jsonb_typeof(p_prices -> k) <> 'number'
       or (p_prices ->> k)::numeric <> floor((p_prices ->> k)::numeric) or (p_prices ->> k)::integer not between 0 and 1000 then
      raise exception 'invalid:prices' using errcode = '22023';
    end if;
  end loop;
  if p_plans is null or jsonb_typeof(p_plans) <> 'object' then raise exception 'invalid:plans' using errcode = '22023'; end if;
  for e in select key, value from jsonb_each(p_plans) loop
    if jsonb_typeof(e.value) <> 'number' or (e.value::text)::numeric <> floor((e.value::text)::numeric) or (e.value::text)::integer not between 0 and 100000
       or not exists (select 1 from public.plans where id::text = e.key) then
      raise exception 'invalid:plans' using errcode = '22023';
    end if;
  end loop;
  update public.platform_settings set coin_prices = '{"chat": 0, "generate": 0, "summary": 0}'::jsonb || p_prices where id = 1;
  update public.plans p set ai_coins_month = (p_plans ->> p.id::text)::integer where p_plans ? p.id::text;
  perform private.audit(v_actor, 'settings.coins', 'settings', 'coins', v_before - 'packs', public.admin_coins_settings() - 'packs');
end $$;

create or replace function public.admin_coin_pack_save(p_id uuid, p_name_ar text, p_name_en text, p_coins integer, p_price numeric, p_enabled boolean, p_sort integer) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_id uuid := p_id;
  v_before jsonb;
begin
  if p_coins is null or p_coins not between 1 and 100000 then raise exception 'invalid:coins' using errcode = '22023'; end if;
  if p_price is null or p_price < 0 or p_price > 10000 then raise exception 'invalid:price' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_name_ar, ''))) not between 1 and 60 or char_length(btrim(coalesce(p_name_en, ''))) not between 1 and 60 then
    raise exception 'invalid:name' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.coin_packs (name_ar, name_en, coins, price, enabled, sort)
    values (btrim(p_name_ar), btrim(p_name_en), p_coins, round(p_price, 2), coalesce(p_enabled, true), coalesce(p_sort, 0)) returning id into v_id;
  else
    select to_jsonb(k) into v_before from public.coin_packs k where id = v_id;
    if v_before is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    update public.coin_packs set name_ar = btrim(p_name_ar), name_en = btrim(p_name_en), coins = p_coins, price = round(p_price, 2),
           enabled = coalesce(p_enabled, true), sort = coalesce(p_sort, 0) where id = v_id;
  end if;
  perform private.audit(v_actor, 'settings.coin_pack', 'settings', v_id::text, v_before, (select to_jsonb(k) from public.coin_packs k where id = v_id));
  return v_id;
end $$;

-- A pack already asked for is kept (switched off) so its requests keep their pack.
create or replace function public.admin_coin_pack_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_before jsonb;
begin
  select to_jsonb(k) into v_before from public.coin_packs k where id = p_id;
  if v_before is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.payment_requests where pack_id = p_id) then
    update public.coin_packs set enabled = false where id = p_id;
  else
    delete from public.coin_packs where id = p_id;
  end if;
  perform private.audit(v_actor, 'settings.coin_pack_delete', 'settings', p_id::text, v_before, null);
end $$;

-- One student's coins (numbers only) for staff who may see her account.
create or replace function public.admin_student_coins(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  st record;
begin
  perform private.require('users.view');
  select * into st from private.coins_state(p_student);
  return jsonb_build_object('allowance', st.allowance, 'month_left', st.month_left, 'extra', st.extra,
    'month_spent', -(select coalesce(sum(delta), 0) from public.coin_ledger where user_id = p_student and reason in ('spend','refund') and created_at >= private.ai_month_start()),
    'granted', (select coalesce(sum(delta), 0) from public.coin_ledger where user_id = p_student and reason in ('grant','pack')));
end $$;

-- The owner or the manager gives coins by hand (a gift, a correction), with a reason. Audited.
create or replace function public.admin_coins_grant(p_student uuid, p_coins integer, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if p_coins is null or p_coins not between 1 and 100000 then raise exception 'invalid:coins' using errcode = '22023'; end if;
  if char_length(v_reason) not between 1 and 300 then raise exception 'invalid:reason' using errcode = '22023'; end if;
  if not exists (select 1 from public.profiles where id = p_student) or exists (select 1 from public.staff_members where user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  insert into public.coin_ledger (user_id, delta, pool, reason, note, actor_id) values (p_student, p_coins, 'extra', 'grant', v_reason, v_actor);
  perform private.audit(v_actor, 'student.coins', 'student', p_student::text, null, jsonb_build_object('coins', p_coins, 'reason', v_reason));
end $$;

-- The owner's cost card (14A): this month, per tier (free, each plan, the owner's tests), numbers only —
-- students, calls, real cost, cost per student, coins spent; and per model.
create or replace function public.admin_ai_costs() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_from timestamptz := private.ai_month_start();
begin
  perform private.require('settings.manage');
  return jsonb_build_object(
    'since', v_from,
    'tiers', coalesce((
      with u as (
        select a.id, a.user_id, a.status, private.ai_counted(a) as counted, case when a.kind = 'test' then 'test' when private.is_free(a.user_id) then 'free'
                         else coalesce((select p.id::text from public.subscriptions s join public.plans p on p.id = s.plan_id
                                         where s.student_id = a.user_id and s.status <> 'deactivated' order by s.created_at desc limit 1), 'other') end as tier
          from public.ai_usage a where a.created_at >= v_from)
      select jsonb_agg(jsonb_build_object('tier', t.tier,
               'name_ar', (select name_ar from public.plans where id::text = t.tier), 'name_en', (select name_en from public.plans where id::text = t.tier),
               'students', t.students, 'calls', t.calls, 'micros', t.micros,
               'per_student', case when t.students > 0 then t.micros / t.students else 0 end,
               'coins', (select coalesce(-sum(l.delta), 0) from public.coin_ledger l join u on u.id = l.usage_id where u.tier = t.tier and l.reason in ('spend','refund'))) order by t.micros desc)
        from (select tier, count(distinct user_id) as students, count(*) filter (where status = 'done') as calls,
                     coalesce(sum(u.counted), 0)::bigint as micros from u group by tier) t), '[]'::jsonb),
    'models', coalesce((select jsonb_agg(jsonb_build_object('model', model, 'calls', calls, 'micros', micros) order by micros desc)
        from (select model, count(*) filter (where status = 'done') as calls, coalesce(sum(private.ai_counted(a)), 0)::bigint as micros
                from public.ai_usage a where a.created_at >= v_from group by model) m), '[]'::jsonb));
end $$;

revoke all on function private.coin_price(text), public.my_coins(), public.ai_reserve(text, bigint, text, text), public.my_coin_request(uuid, uuid, text, text, text),
  public.admin_coins_settings(), public.admin_coins_settings_set(jsonb, jsonb), public.admin_coin_pack_save(uuid, text, text, integer, numeric, boolean, integer),
  public.admin_coin_pack_delete(uuid), public.admin_student_coins(uuid), public.admin_coins_grant(uuid, integer, text), public.admin_ai_costs() from public, anon;
grant execute on function private.coin_price(text), public.my_coins(), public.ai_reserve(text, bigint, text, text), public.my_coin_request(uuid, uuid, text, text, text),
  public.admin_coins_settings(), public.admin_coins_settings_set(jsonb, jsonb), public.admin_coin_pack_save(uuid, text, text, integer, numeric, boolean, integer),
  public.admin_coin_pack_delete(uuid), public.admin_student_coins(uuid), public.admin_coins_grant(uuid, integer, text), public.admin_ai_costs() to authenticated;
-- the 3-argument reserve and settle keep the grants they had (create or replace keeps them)
