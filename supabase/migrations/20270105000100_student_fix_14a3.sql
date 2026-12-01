-- 14A-3 (owner 2026-12-01): the student fixes after his first test of 14A-2.
--  1. P-12 (owner: 6 أ): how the assistant addresses the student — profiles.address_as ('m' | 'f' | null =
--     masculine). The student sets it himself (set_my_address_as); the Edge Function reads it (my_address_as).
--  2. ai_usage.coin_kind: which priced operation a reservation was (chat, generate, photo, exam, summary,
--     small), so the student's coin history names every spend (my_coin_history). ai_reserve is the 14A-2
--     function with only that column added to its insert.
alter table public.profiles add column if not exists address_as text null check (address_as in ('m', 'f'));
alter table public.ai_usage add column if not exists coin_kind text null check (coin_kind is null or coin_kind ~ '^[a-z]{1,20}$');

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

create or replace function public.set_my_address_as(p_as text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'auth'; end if;
  if p_as is not null and p_as not in ('m', 'f') then raise exception 'invalid:addressAs'; end if;
  update public.profiles set address_as = p_as where id = auth.uid();
end $$;
revoke all on function public.set_my_address_as(text) from public, anon;
grant execute on function public.set_my_address_as(text) to authenticated;

create or replace function public.my_address_as() returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'auth'; end if;
  return (select address_as from public.profiles where id = auth.uid());
end $$;
revoke all on function public.my_address_as() from public, anon;
grant execute on function public.my_address_as() to authenticated;

-- Her own coin history: amounts and the operation's name only (no content), newest first.
create or replace function public.my_coin_history(p_limit integer default 50)
returns table (at timestamptz, delta integer, pool text, reason text, kind text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'auth'; end if;
  return query
    select l.created_at, l.delta, l.pool, l.reason, coalesce(u.coin_kind, case when u.kind = 'chat' then 'chat' else u.kind end)
    from public.coin_ledger l left join public.ai_usage u on u.id = l.usage_id
    where l.user_id = auth.uid()
    order by l.created_at desc, l.id desc
    limit greatest(1, least(coalesce(p_limit, 50), 200));
end $$;
revoke all on function public.my_coin_history(integer) from public, anon;
grant execute on function public.my_coin_history(integer) to authenticated;
