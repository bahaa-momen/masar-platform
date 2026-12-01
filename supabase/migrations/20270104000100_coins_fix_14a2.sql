-- =============================================================================
-- Phase 14A-2 — the coins fix (owner, 2026-12-01 05:00–05:25: «ابدأ الاصلاح").
--   P-9  (owner): the COINS are a student's only limit. Coins she bought (or was given) are always
--        usable: the per-student monthly / daily dollar limits no longer stop a student's call. The
--        platform's monthly budget (ai_budget_cents) stays, as the owner's last safety.
--   P-10 (owner): the free plan has NO heavy assistant (explanations, files, drafts, guides, exams,
--        photos): 'ai:free'. It keeps the small questions only (below). The old 13L count of
--        free_ai_uses is no longer used (the column stays).
--   P-11 (owner): small questions (the quick ones answered by the small model, no coins) are limited
--        per day — 5 on the free plan, 30 on a paid plan (both editable in the admin); past the
--        limit a paid student pays the 'small' price (1 coin) per question, a free one is stopped
--        ('ai:small').
--   Prices per operation (owner, 1 coin ≈ 1 cent of our cost; editable): chat 10, generate 10,
--        photo 5, exam 20, summary (guide) 30, small 1. Plans: «مدار بلس» 100 coins with the assistant
--        (P-8 a), «مدار برو» 200 (data, below).
-- N-2: additive (two columns, one flag), functions replaced in place.
-- =============================================================================

alter table public.platform_settings add column small_daily_free smallint not null default 5 check (small_daily_free between 0 and 200);
alter table public.platform_settings add column small_daily_paid smallint not null default 30 check (small_daily_paid between 0 and 1000);
-- a small question (counted per day); set by ai_reserve only
alter table public.ai_usage add column small boolean not null default false;
create index ai_usage_small_day on public.ai_usage (user_id, created_at) where small;

-- the new price list (keys the function knows; a missing key costs 0)
update public.platform_settings set coin_prices = '{"chat": 10, "generate": 10, "photo": 5, "exam": 20, "summary": 30, "small": 1}'::jsonb where id = 1;
alter table public.platform_settings alter column coin_prices set default '{"chat": 10, "generate": 10, "photo": 5, "exam": 20, "summary": 30, "small": 1}'::jsonb;

-- Small questions she asked today (failed ones do not count).
create or replace function private.small_today(p_uid uuid) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::int from public.ai_usage u
   where u.user_id = p_uid and u.small and u.status <> 'failed' and u.created_at >= private.ai_day_start();
$$;
revoke all on function private.small_today(uuid) from public, anon, authenticated;

-- The reservation (replaces 14A's): coins and the small-question day limit; no per-student dollar limit.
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
      p_coins := private.coin_price(p_coin_kind);
    else
      -- P-11: small questions, a number a day; a paid student goes on for a coin each
      if not v_free and not private.plan_allows_ai(v_uid) then raise exception 'ai:plan' using errcode = '22023'; end if;
      if private.small_today(v_uid) >= (case when v_free then s.small_daily_free else s.small_daily_paid end) then
        if v_free then raise exception 'ai:small' using errcode = '22023'; end if;
        p_coins := private.coin_price('small');
      end if;
    end if;
    if p_coins > 0 then
      select * into st from private.coins_state(v_uid);
      if st.month_left + st.extra < p_coins then raise exception 'ai:coins' using errcode = '22023'; end if;
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:platform', 0));
  if private.ai_platform_micros(v_month_from) + p_micros > s.ai_budget_cents::bigint * 10000 then raise exception 'ai:budget' using errcode = '22023'; end if;
  insert into public.ai_usage (user_id, kind, model, reserved_micros, small) values (v_uid, p_kind, p_model, p_micros, v_small) returning id into v_id;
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

-- Her assistant state: + the small questions of today and their limit; the dollar figures stay (0 = no limit) for older pages.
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
    'day_resets_at', private.ai_day_start() + interval '1 day');
end $$;

-- The owner's coin settings: + the small-question limits.
create or replace function public.admin_coins_settings() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('pricing.manage');
  return jsonb_build_object(
    'prices', (select coin_prices from public.platform_settings where id = 1),
    'small_free', (select small_daily_free from public.platform_settings where id = 1),
    'small_paid', (select small_daily_paid from public.platform_settings where id = 1),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'includes_ai', p.includes_ai, 'coins', p.ai_coins_month) order by p.price)
                         from public.plans p), '[]'::jsonb),
    'packs', coalesce((select jsonb_agg(to_jsonb(k) order by k.sort, k.coins) from public.coin_packs k), '[]'::jsonb));
end $$;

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
  if p_small_free is null or p_small_free not between 0 and 200 or p_small_paid is null or p_small_paid not between 0 and 1000 then
    raise exception 'invalid:small' using errcode = '22023';
  end if;
  update public.platform_settings set coin_prices = '{"chat": 0, "generate": 0, "summary": 0, "exam": 0, "photo": 0, "small": 0}'::jsonb || p_prices,
         small_daily_free = p_small_free, small_daily_paid = p_small_paid where id = 1;
  update public.plans p set ai_coins_month = (p_plans ->> p.id::text)::integer where p_plans ? p.id::text;
  perform private.audit(v_actor, 'settings.coins', 'settings', 'coins', v_before - 'packs', public.admin_coins_settings() - 'packs');
end $$;
-- the 14A two-argument form keeps working (the limits unchanged)
create or replace function public.admin_coins_settings_set(p_prices jsonb, p_plans jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
begin
  perform private.require('pricing.manage');
  select * into s from public.platform_settings where id = 1;
  perform public.admin_coins_settings_set(p_prices, p_plans, s.small_daily_free::integer, s.small_daily_paid::integer);
end $$;

revoke all on function public.admin_coins_settings_set(jsonb, jsonb, integer, integer) from public, anon;
grant execute on function public.admin_coins_settings_set(jsonb, jsonb, integer, integer) to authenticated;

-- The plans' monthly coins (owner): «مدار بلس» 100 with the assistant (P-8 a), «مدار برو» 200.
-- (By id where known — the live database; by price elsewhere. Editable in the admin.)
update public.plans set ai_coins_month = 100, includes_ai = true where id = 'ae004b68-e4ef-4f12-94c2-de91a098f373';
update public.plans set ai_coins_month = 200 where id = '6edb0454-2f95-45f9-8516-809a627c7d69';
