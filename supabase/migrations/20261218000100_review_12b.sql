-- =============================================================================
-- Phase 12B — review of the 2026-11-17 work (pricing A+B+C, invite, website). ADDITIVE (N-2): two
-- functions redefined, nothing removed, no data changed.
--   1. The launch price followed the offer instead of the holder: if the owner later moved the offer to
--      another plan, a holder renewing on her plan lost it silently, and a holder renewing on the NEW plan
--      got her old price on it (e.g. a monthly launch price on a yearly plan). Now a holder keeps her price
--      on her own plan only (Q-115 a: as long as she renews within the grace days).
--   2. Two staff members activating at the same moment could give the last launch seat, or the last use of a
--      coupon, twice. Activations and renewals with a plan now take the settings row lock one at a time.
-- =============================================================================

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
  -- the launch price (12B fix): a holder keeps HER price on HER plan as long as she renews in time, whatever
  -- the owner does to the offer later (moves it to another plan, turns it off, changes its price);
  -- it never follows her to another plan. New holders only on the offer's plan, while it is on and seats are left.
  select * into h from public.launch_holders where student_id = p_student;
  if found then
    if h.lost_at is null and h.plan_id = pl.id then
      select * into sb from public.subscriptions where student_id = p_student and status <> 'deactivated' order by created_at desc limit 1;
      v_launch := sb.expires_at is null or sb.expires_at + make_interval(days => s.launch_grace_days) >= now();
    end if;
  elsif s.launch_plan_id = pl.id and s.launch_price is not null then
    v_launch := s.launch_enabled and private.launch_seats_left(s) > 0;
  end if;
  if v_launch and coalesce(h.price, s.launch_price) < amount then
    amount := coalesce(h.price, s.launch_price); coupon_id := null; discount := 'launch';
  end if;
  -- Invite (Q-121 a): the invited student's first paid subscription
  if s.invite_enabled and s.invite_discount > 0
     and exists (select 1 from public.referrals r where r.invitee_id = p_student)
     and not exists (select 1 from public.subscription_events e join public.subscriptions x on x.id = e.subscription_id
                      where x.student_id = p_student and e.amount is not null and e.amount > 0) then
    v := round(pl.price * (100 - s.invite_discount) / 100, 2);
    if v < amount then amount := v; coupon_id := null; discount := 'invite'; end if;
  end if;
  -- the group price
  if p_group and s.group_enabled then
    v := round(pl.price * (100 - s.group_percent) / 100, 2);
    if v < amount then amount := v; coupon_id := null; discount := 'group'; end if;
  end if;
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
  -- 12B fix: one activation/renewal with a plan at a time, so the last launch seat and the last use of a
  -- coupon cannot be given twice by two staff members at the same moment.
  select * into s from public.platform_settings where id = 1 for update;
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

revoke all on function private.price_for2(uuid, public.plans, text, boolean), private.sub_with_plan2(uuid, text, uuid, uuid, text, text, boolean) from public, anon, authenticated;
