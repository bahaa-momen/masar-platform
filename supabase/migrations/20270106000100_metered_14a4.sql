-- =============================================================================
-- Phase 14A-4 (owner 2026-12-01 10:01–10:04: «ابدأ 14A-4»).
--   P-13 (owner, item 12): an operation costs its REAL cost in coins. The owner sets the value of one
--        coin in dollars of our cost (platform_settings.coin_micros: 10 000 µ$ = $0.01). A call reserves
--        up to the operation's ceiling (coin_prices is now the ceiling per operation, editable), and the
--        settlement keeps only the real cost (at least 1 coin) and gives the rest back. A failed call
--        costs nothing (as before). The mock exam and its marking are each charged their own cost (item 10).
--   Item 11: the owner sees per student, per month: coins spent, the real cost in dollars, what was paid
--        (numbers only; no academic content: D-05).
--   P-14 (owner 10:43–10:46): a SMALLER coin with the same margin: 1000 coins = 10₪ (was 100), so one coin
--        is worth $0.0005 of our cost (2000 coins a dollar). Everything in coins ×10: the ceilings, the plans'
--        monthly coins (Plus 1000, Pro 2000), the packs; and every balance students already hold ×10
--        (a grant line "تحويل"), so nobody loses anything. The owner's ceiling field goes to 10 000.
-- N-2: additive (one column), functions replaced in place.
-- =============================================================================

alter table public.platform_settings add column if not exists coin_micros integer not null default 500 check (coin_micros between 100 and 1000000);

-- the ceilings per operation (owner may edit): no single operation takes more than these
update public.platform_settings set coin_micros = 500,
  coin_prices = '{"chat": 300, "generate": 400, "photo": 400, "exam": 1000, "summary": 1000, "small": 50}'::jsonb where id = 1;
alter table public.platform_settings alter column coin_prices set default '{"chat": 300, "generate": 400, "photo": 400, "exam": 1000, "summary": 1000, "small": 50}'::jsonb;

-- P-14: the plans and the packs in the new, smaller coins
update public.plans set ai_coins_month = least(ai_coins_month * 10, 100000);
update public.coin_packs set coins = least(coins * 10, 100000);
-- P-14: what each student already holds of bought/given coins, ×10 (the month's allowance follows the plan)
insert into public.coin_ledger (user_id, delta, pool, reason, note)
select x.user_id, least(x.v * 9, 100000), 'extra', 'grant', 'تحويل الكوين ×10 (14A-4)'
  from (select user_id, sum(delta)::integer as v from public.coin_ledger where pool = 'extra' group by user_id) x
 where x.v > 0;

-- Coins for a cost in µ$, at most the ceiling, at least 1 (a ceiling of 0 = free).
create or replace function private.coins_for(p_micros bigint, p_cap integer) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select case when coalesce(p_cap, 0) <= 0 then 0
    else least(p_cap, greatest(1, ceil(greatest(p_micros, 0)::numeric / (select coin_micros from public.platform_settings where id = 1))::integer)) end;
$$;
revoke all on function private.coins_for(bigint, integer) from public, anon, authenticated;

create or replace function public.ai_reserve(p_kind text, p_micros bigint, p_model text, p_coin_kind text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_id bigint;
  v_free boolean := false;
  v_small boolean := false;
  v_month_from timestamptz := private.ai_month_start();
  st record;
  v_from_month integer;
  p_coins integer := 0;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('test','generate','summary','chat') then raise exception 'invalid:kind' using errcode = '22023'; end if;
  if p_micros is null or p_micros < 0 or p_micros > 5000000 then raise exception 'invalid:estimate' using errcode = '22023'; end if;
  if p_model is null or char_length(p_model) not between 1 and 80 then raise exception 'invalid:model' using errcode = '22023'; end if;
  if p_coin_kind is not null and p_coin_kind not in ('chat','generate','summary','exam','photo') then raise exception 'invalid:coins' using errcode = '22023'; end if;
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
    v_small := p_kind = 'chat' and p_coin_kind is null;
    if not v_small then
      -- P-10: heavy work is for paid plans with the assistant
      if v_free then raise exception 'ai:free' using errcode = '22023'; end if;
      if not private.plan_allows_ai(v_uid) then raise exception 'ai:plan' using errcode = '22023'; end if;
      p_coins := private.coins_for(p_micros, private.coin_price(p_coin_kind));
    else
      -- P-11: small questions, a number a day; a paid student goes on for a coin each
      if not v_free and not private.plan_allows_ai(v_uid) then raise exception 'ai:plan' using errcode = '22023'; end if;
      if private.small_today(v_uid) >= (case when v_free then s.small_daily_free else s.small_daily_paid end) then
        if v_free then raise exception 'ai:small' using errcode = '22023'; end if;
        p_coins := private.coins_for(p_micros, private.coin_price('small'));
      end if;
    end if;
    if p_coins > 0 then
      select * into st from private.coins_state(v_uid);
      if st.month_left + st.extra < p_coins then raise exception 'ai:coins' using errcode = '22023'; end if;
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:platform', 0));
  if private.ai_platform_micros(v_month_from) + p_micros > s.ai_budget_cents::bigint * 10000 then raise exception 'ai:budget' using errcode = '22023'; end if;
  insert into public.ai_usage (user_id, kind, model, reserved_micros, small, coin_kind) values (v_uid, p_kind, p_model, p_micros, v_small, case when v_small then 'small' else p_coin_kind end) returning id into v_id;
  if p_coins > 0 then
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

-- The settlement: a failed call gives every coin back; a done one keeps the real cost (≥ 1, ≤ reserved)
-- and gives the rest back — the bought pool first (taken last), then the month's.
create or replace function public.ai_settle(p_id bigint, p_ok boolean, p_input integer, p_output integer, p_cost bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_reserved integer;
  v_back integer;
  v_n integer;
  r record;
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
    return;
  end if;
  select coalesce(-sum(delta), 0)::integer into v_reserved from public.coin_ledger where usage_id = p_id and reason = 'spend';
  if v_reserved <= 0 then return; end if;
  v_back := v_reserved - least(v_reserved, greatest(1, ceil(p_cost::numeric / (select coin_micros from public.platform_settings where id = 1))::integer));
  for r in select l.user_id, l.pool, (-sum(l.delta))::integer as n from public.coin_ledger l
            where l.usage_id = p_id and l.reason = 'spend' group by l.user_id, l.pool order by (l.pool = 'extra') desc loop
    exit when v_back <= 0;
    v_n := least(v_back, r.n);
    insert into public.coin_ledger (user_id, delta, pool, reason, usage_id) values (r.user_id, v_n, r.pool, 'refund', p_id);
    v_back := v_back - v_n;
  end loop;
end $$;

-- Her coin history (14A-3's), one line per operation: what it really cost her (spend − refund).
create or replace function public.my_coin_history(p_limit integer default 50)
returns table (at timestamptz, delta integer, pool text, reason text, kind text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'auth'; end if;
  return query
    select x.at, x.delta, x.pool, x.reason, x.kind from (
      select min(l.created_at) as at, sum(l.delta)::integer as delta, (array_agg(l.pool order by l.id))[1] as pool,
             case when sum(l.delta) < 0 then 'spend' else 'refund' end as reason, max(u.coin_kind) as kind, max(l.id) as last_id
        from public.coin_ledger l join public.ai_usage u on u.id = l.usage_id
       where l.user_id = auth.uid() group by l.usage_id
      union all
      select l.created_at, l.delta, l.pool, l.reason, null::text, l.id
        from public.coin_ledger l where l.user_id = auth.uid() and l.usage_id is null
    ) x
    order by x.at desc, x.last_id desc
    limit greatest(1, least(coalesce(p_limit, 50), 200));
end $$;

-- The owner's coin settings (14A-2's) + the value of one coin.
create or replace function public.admin_coins_settings() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('pricing.manage');
  return jsonb_build_object(
    'prices', (select coin_prices from public.platform_settings where id = 1),
    'coin_micros', (select coin_micros from public.platform_settings where id = 1),
    'small_free', (select small_daily_free from public.platform_settings where id = 1),
    'small_paid', (select small_daily_paid from public.platform_settings where id = 1),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'includes_ai', p.includes_ai, 'coins', p.ai_coins_month) order by p.price)
                         from public.plans p), '[]'::jsonb),
    'packs', coalesce((select jsonb_agg(to_jsonb(k) order by k.sort, k.coins) from public.coin_packs k), '[]'::jsonb));
end $$;

create or replace function public.admin_coin_value_set(p_micros integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_before integer := (select coin_micros from public.platform_settings where id = 1);
begin
  if p_micros is null or p_micros not between 100 and 1000000 then raise exception 'invalid:coinValue' using errcode = '22023'; end if;
  update public.platform_settings set coin_micros = p_micros where id = 1;
  perform private.audit(v_actor, 'settings.coin_value', 'settings', 'coins', jsonb_build_object('coin_micros', v_before), jsonb_build_object('coin_micros', p_micros));
end $$;
revoke all on function public.admin_coin_value_set(integer) from public, anon;
grant execute on function public.admin_coin_value_set(integer) to authenticated;

-- Item 11: per student, for one month (0 = this month, 1 = last …): coins spent, real cost (µ$), paid.
create or replace function public.admin_ai_spend(p_month integer default 0)
returns table (student_id uuid, name text, email text, coins integer, cost_micros bigint, calls integer, paid numeric, currency text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_from timestamptz;
  v_to timestamptz;
begin
  perform private.require('pricing.manage');
  if p_month is null or p_month not between 0 and 24 then raise exception 'invalid:month' using errcode = '22023'; end if;
  v_from := ((date_trunc('month', now() at time zone 'Asia/Hebron') - make_interval(months => p_month)) at time zone 'Asia/Hebron');
  v_to := ((date_trunc('month', now() at time zone 'Asia/Hebron') - make_interval(months => p_month - 1)) at time zone 'Asia/Hebron');
  return query
    with u as (
      select a.user_id, coalesce(sum(a.cost_micros), 0)::bigint as cost, count(*)::integer as n
        from public.ai_usage a where a.created_at >= v_from and a.created_at < v_to and a.kind <> 'test' group by a.user_id),
    c as (
      select l.user_id, (-coalesce(sum(l.delta), 0))::integer as spent
        from public.coin_ledger l where l.reason in ('spend','refund') and l.created_at >= v_from and l.created_at < v_to group by l.user_id),
    pr as (
      select q.student_id as user_id, sum(q.amount) as amount, min(q.currency) as cur
        from public.payment_requests q where q.status = 'approved' and q.decided_at >= v_from and q.decided_at < v_to group by q.student_id)
    select p.id, p.display_name, p.email, coalesce(c.spent, 0), coalesce(u.cost, 0), coalesce(u.n, 0), coalesce(pr.amount, 0), coalesce(pr.cur, 'ILS')
      from public.profiles p
      left join u on u.user_id = p.id left join c on c.user_id = p.id left join pr on pr.user_id = p.id
     where u.user_id is not null or c.user_id is not null or pr.user_id is not null
     order by coalesce(u.cost, 0) desc, p.display_name
     limit 1000;
end $$;
revoke all on function public.admin_ai_spend(integer) from public, anon;
grant execute on function public.admin_ai_spend(integer) to authenticated;

-- Her assistant state (14A-2's) + the value of a coin and the ceilings, for the estimate before a call.
create or replace function public.my_ai_status() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_consent smallint;
  v_free boolean;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.platform_settings where id = 1;
  v_free := private.is_free(v_uid);
  select version into v_consent from public.ai_consents where user_id = v_uid;
  return jsonb_build_object(
    'enabled', s.ai_enabled,
    'consent_version', private.ai_consent_version(),
    'consented', v_consent is not null and v_consent >= private.ai_consent_version(),
    'can_use', private.can_write_content(),
    'plan_allows', v_free or private.plan_allows_ai(v_uid),
    'free', v_free,
    'heavy', not v_free and private.plan_allows_ai(v_uid),
    'small_used', private.small_today(v_uid),
    'small_limit', case when v_free then s.small_daily_free else s.small_daily_paid end,
    'month_used_micros', private.ai_used_micros(v_uid, private.ai_month_start()),
    'month_cap_micros', 0,
    'day_used_micros', private.ai_used_micros(v_uid, private.ai_day_start()),
    'day_cap_micros', 0,
    'budget_reached', private.ai_platform_micros(private.ai_month_start()) >= s.ai_budget_cents::bigint * 10000,
    'month_resets_at', (private.ai_month_start() at time zone 'Asia/Hebron' + interval '1 month') at time zone 'Asia/Hebron',
    'day_resets_at', private.ai_day_start() + interval '1 day',
    'coin_micros', s.coin_micros,
    'ceilings', s.coin_prices);
end $$;

-- 14A-4 (P-12, item 7): the male/female choice made at registration (optional) lands on the profile.
-- Runs after on_auth_user_created (trigger names run in order), which creates the profile.
create or replace function private.address_from_signup() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.raw_user_meta_data ->> 'address_as' in ('m', 'f') then
    update public.profiles set address_as = new.raw_user_meta_data ->> 'address_as' where id = new.id;
  end if;
  return new;
end $$;
revoke all on function private.address_from_signup() from public, anon, authenticated;
drop trigger if exists on_auth_user_zz_address on auth.users;
create trigger on_auth_user_zz_address after insert on auth.users for each row execute function private.address_from_signup();


-- P-14: a ceiling may be up to 10 000 coins (14A-2's function, that bound only).
create or replace function public.admin_coins_settings_set(p_prices jsonb, p_plans jsonb, p_small_free integer, p_small_paid integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_before jsonb := public.admin_coins_settings();
  k text;
  e record;
begin
  if p_prices is null or jsonb_typeof(p_prices) <> 'object' then raise exception 'invalid:prices' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_prices) loop
    if k not in ('chat','generate','summary','exam','photo','small') or jsonb_typeof(p_prices -> k) <> 'number'
       or (p_prices ->> k)::numeric <> floor((p_prices ->> k)::numeric) or (p_prices ->> k)::integer not between 0 and 10000 then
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
  if p_small_free is null or p_small_free not between 0 and 200 or p_small_paid is null or p_small_paid not between 0 and 1000 then
    raise exception 'invalid:small' using errcode = '22023';
  end if;
  update public.platform_settings set coin_prices = '{"chat": 0, "generate": 0, "summary": 0, "exam": 0, "photo": 0, "small": 0}'::jsonb || p_prices,
         small_daily_free = p_small_free, small_daily_paid = p_small_paid where id = 1;
  update public.plans p set ai_coins_month = (p_plans ->> p.id::text)::integer where p_plans ? p.id::text;
  perform private.audit(v_actor, 'settings.coins', 'settings', 'coins', v_before - 'packs', public.admin_coins_settings() - 'packs');
end $$;
