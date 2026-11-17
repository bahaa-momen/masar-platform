-- =============================================================================
-- Invite codes (the owner moved them before the launch, 2026-11-17 16:24; decisions 16:53):
--   Q-121 a: the inviter gets free days (7 by default), the invited student 10 % off her first paid subscription.
--   Q-122:   the inviter's reward is earned once the invited student has paid two subscriptions (two months).
--   Q-123:   at most 2 rewards a month per inviter (the owner can change it, e.g. to 1).
--   Q-124 b: reward days are kept as a balance and added at the inviter's next activation or renewal.
--   Q-125 a: one discount only, the lowest.
-- ADDITIVE ONLY (N-2): new tables and columns, new functions and triggers; price_for2 is redefined with one
-- more candidate, the discount check is wider. Nothing existing is removed. A student cannot invite
-- herself; an unknown code at sign-up is ignored (the sign-up never fails because of it).
-- =============================================================================

alter table public.platform_settings
  add column if not exists invite_enabled     boolean not null default true,
  add column if not exists invite_reward_days smallint not null default 7 check (invite_reward_days between 1 and 60),
  add column if not exists invite_discount    numeric(5,2) not null default 10 check (invite_discount >= 0 and invite_discount <= 100),
  add column if not exists invite_monthly_cap smallint not null default 2 check (invite_monthly_cap between 0 and 50),
  add column if not exists invite_paid_needed smallint not null default 2 check (invite_paid_needed between 1 and 12);

alter table public.subscription_events drop constraint if exists subscription_events_discount_check;
alter table public.subscription_events add constraint subscription_events_discount_check
  check (discount is null or discount in ('coupon','launch','group','invite'));

create table public.invite_codes (
  student_id uuid primary key references public.profiles (id) on delete restrict,
  code       text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  created_at timestamptz not null default now()
);

create table public.referrals (
  invitee_id    uuid primary key references public.profiles (id) on delete restrict,
  inviter_id    uuid not null references public.profiles (id) on delete restrict,
  code          text not null,
  created_at    timestamptz not null default now(),
  reward_status text not null default 'pending' check (reward_status in ('pending','rewarded','capped')),
  rewarded_at   timestamptz null,
  check (invitee_id <> inviter_id)
);
create index referrals_inviter on public.referrals (inviter_id);

create table public.invite_rewards (
  id          bigint generated always as identity primary key,
  inviter_id  uuid not null references public.profiles (id) on delete restrict,
  invitee_id  uuid not null unique references public.profiles (id) on delete restrict,
  days        integer not null check (days between 1 and 60),
  earned_at   timestamptz not null default now(),
  applied_at  timestamptz null,
  applied_sub uuid null references public.subscriptions (id) on delete restrict
);

alter table public.invite_codes enable row level security;
alter table public.referrals enable row level security;
alter table public.invite_rewards enable row level security;
revoke all on public.invite_codes, public.referrals, public.invite_rewards from public, anon, authenticated;
grant select on public.invite_codes, public.referrals, public.invite_rewards to authenticated;
create policy invite_codes_read on public.invite_codes for select to authenticated
  using (student_id = auth.uid() or private.has_perm('pricing.manage'));
create policy referrals_read on public.referrals for select to authenticated
  using (private.has_perm('pricing.manage'));
create policy invite_rewards_read on public.invite_rewards for select to authenticated
  using (private.has_perm('pricing.manage'));

alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library','announcement','tip','verse','ticket','feedback','access','plan','coupon'));

-- ---------------------------------------------------------------- the code

create or replace function private.make_invite_code() returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
begin
  loop
    v_code := '';
    for i in 1..6 loop v_code := v_code || substr(v_abc, 1 + floor(random() * length(v_abc))::int, 1); end loop;
    exit when not exists (select 1 from public.invite_codes where code = v_code);
  end loop;
  return v_code;
end $$;

-- ---------------------------------------------------------------- sign-up with a code

create or replace function private.on_signup_invite() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_code text := upper(btrim(coalesce(new.raw_user_meta_data ->> 'invite_code', '')));
  v_inviter uuid;
begin
  if v_code = '' or v_code !~ '^[A-Z0-9]{6}$' then return new; end if;
  if not coalesce((select invite_enabled from public.platform_settings where id = 1), false) then return new; end if;
  select student_id into v_inviter from public.invite_codes where code = v_code;
  if v_inviter is null or v_inviter = new.id or not exists (select 1 from public.profiles where id = new.id) then return new; end if;
  insert into public.referrals (invitee_id, inviter_id, code) values (new.id, v_inviter, v_code) on conflict do nothing;
  perform private.audit(null, 'student.invite_join', 'student', new.id::text, null, jsonb_build_object('inviter', v_inviter, 'code', v_code));
  return new;
end $$;
drop trigger if exists on_auth_user_invite on auth.users;
create trigger on_auth_user_invite after insert on auth.users
  for each row execute function private.on_signup_invite();

-- ---------------------------------------------------------------- rewards (Q-122, Q-123, Q-124 b)

create or replace function private.on_paid_event_invite() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
  v_student uuid;
  v_days integer;
  v_paid integer;
  r public.referrals;
  v_month timestamptz;
  v_exp timestamptz;
  v_new timestamptz;
begin
  if new.actor_id is null or new.action not in ('activate','renew') or new.amount is null or new.amount <= 0 then return new; end if;
  select * into s from public.platform_settings where id = 1;
  select student_id into v_student from public.subscriptions where id = new.subscription_id;
  -- 1) her own balance of reward days is added now (Q-124 b)
  select coalesce(sum(days), 0) into v_days from public.invite_rewards where inviter_id = v_student and applied_at is null;
  if v_days > 0 then
    select expires_at into v_exp from public.subscriptions where id = new.subscription_id for update;
    v_new := coalesce(v_exp, now()) + make_interval(days => v_days);
    update public.subscriptions set expires_at = v_new, updated_at = now() where id = new.subscription_id;
    update public.invite_rewards set applied_at = now(), applied_sub = new.subscription_id where inviter_id = v_student and applied_at is null;
    insert into public.subscription_events (subscription_id, action, old_expires_at, new_expires_at, actor_id, note)
    values (new.subscription_id, 'extend', v_exp, v_new, null, 'invite reward');
    perform private.audit(null, 'sub.invite_reward', 'subscription', new.subscription_id::text,
      jsonb_build_object('expires_at', v_exp), jsonb_build_object('expires_at', v_new, 'days', v_days));
  end if;
  -- 2) she was invited: after enough paid subscriptions her inviter earns the reward (once)
  select * into r from public.referrals where invitee_id = v_student and reward_status = 'pending' for update;
  if found and s.invite_enabled then
    select count(*) into v_paid from public.subscription_events e join public.subscriptions x on x.id = e.subscription_id
     where x.student_id = v_student and e.amount is not null and e.amount > 0 and e.action in ('activate','renew') and e.actor_id is not null;
    if v_paid >= s.invite_paid_needed then
      v_month := (date_trunc('month', now() at time zone 'Asia/Hebron')) at time zone 'Asia/Hebron';
      if (select count(*) from public.invite_rewards where inviter_id = r.inviter_id and earned_at >= v_month) >= s.invite_monthly_cap then
        update public.referrals set reward_status = 'capped', rewarded_at = now() where invitee_id = v_student;
        perform private.audit(null, 'student.invite_capped', 'student', r.inviter_id::text, null, jsonb_build_object('invitee', v_student));
      else
        insert into public.invite_rewards (inviter_id, invitee_id, days) values (r.inviter_id, v_student, s.invite_reward_days);
        update public.referrals set reward_status = 'rewarded', rewarded_at = now() where invitee_id = v_student;
        perform private.audit(null, 'student.invite_reward', 'student', r.inviter_id::text, null,
          jsonb_build_object('invitee', v_student, 'days', s.invite_reward_days));
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists subscription_events_invite on public.subscription_events;
create trigger subscription_events_invite after insert on public.subscription_events
  for each row execute function private.on_paid_event_invite();

-- ---------------------------------------------------------------- the price (redefined: one more candidate)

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

-- ---------------------------------------------------------------- the student

create or replace function public.my_invite() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_code text;
begin
  if v_uid is null or exists (select 1 from public.staff_members where user_id = v_uid)
     or not exists (select 1 from public.profiles where id = v_uid) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.platform_settings where id = 1;
  select code into v_code from public.invite_codes where student_id = v_uid;
  if v_code is null and s.invite_enabled then
    insert into public.invite_codes (student_id, code) values (v_uid, private.make_invite_code()) returning code into v_code;
  end if;
  return jsonb_build_object(
    'enabled', s.invite_enabled, 'code', v_code, 'reward_days', s.invite_reward_days, 'discount', s.invite_discount,
    'paid_needed', s.invite_paid_needed, 'monthly_cap', s.invite_monthly_cap,
    'joined', (select count(*) from public.referrals where inviter_id = v_uid),
    'rewarded', (select count(*) from public.referrals where inviter_id = v_uid and reward_status = 'rewarded'),
    'balance_days', coalesce((select sum(days) from public.invite_rewards where inviter_id = v_uid and applied_at is null), 0),
    'used_days', coalesce((select sum(days) from public.invite_rewards where inviter_id = v_uid and applied_at is not null), 0),
    'invited', exists (select 1 from public.referrals where invitee_id = v_uid));
end $$;

-- ---------------------------------------------------------------- the owner (pricing.manage)

create or replace function public.admin_invite_get() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
begin
  select * into s from public.platform_settings where id = 1;
  return jsonb_build_object(
    'enabled', s.invite_enabled, 'reward_days', s.invite_reward_days, 'discount', s.invite_discount,
    'monthly_cap', s.invite_monthly_cap, 'paid_needed', s.invite_paid_needed,
    'referrals', coalesce((select jsonb_agg(jsonb_build_object(
        'inviter', pi.display_name, 'invitee', pe.display_name, 'at', r.created_at, 'status', r.reward_status,
        'paid', (select count(*) from public.subscription_events e join public.subscriptions x on x.id = e.subscription_id
                  where x.student_id = r.invitee_id and e.amount is not null and e.amount > 0 and e.action in ('activate','renew') and e.actor_id is not null),
        'applied', (select w.applied_at is not null from public.invite_rewards w where w.invitee_id = r.invitee_id)) order by r.created_at desc)
      from public.referrals r join public.profiles pi on pi.id = r.inviter_id join public.profiles pe on pe.id = r.invitee_id), '[]'::jsonb));
end $$;

create or replace function public.admin_invite_save(p_enabled boolean, p_days integer, p_discount numeric, p_cap integer, p_paid integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
begin
  if p_enabled is null then raise exception 'invalid:enabled' using errcode = '22023'; end if;
  if p_days is null or p_days not between 1 and 60 then raise exception 'invalid:days' using errcode = '22023'; end if;
  if p_discount is null or p_discount < 0 or p_discount > 100 or p_discount <> round(p_discount, 2) then raise exception 'invalid:discount' using errcode = '22023'; end if;
  if p_cap is null or p_cap not between 0 and 50 then raise exception 'invalid:cap' using errcode = '22023'; end if;
  if p_paid is null or p_paid not between 1 and 12 then raise exception 'invalid:paid' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1 for update;
  update public.platform_settings set invite_enabled = p_enabled, invite_reward_days = p_days, invite_discount = p_discount,
         invite_monthly_cap = p_cap, invite_paid_needed = p_paid where id = 1;
  perform private.audit(v_actor, 'settings.invite', 'settings', 'invite',
    jsonb_build_object('enabled', s.invite_enabled, 'days', s.invite_reward_days, 'discount', s.invite_discount, 'cap', s.invite_monthly_cap, 'paid', s.invite_paid_needed),
    jsonb_build_object('enabled', p_enabled, 'days', p_days, 'discount', p_discount, 'cap', p_cap, 'paid', p_paid));
end $$;

revoke all on function public.my_invite(), public.admin_invite_get(), public.admin_invite_save(boolean, integer, numeric, integer, integer) from public, anon, authenticated;
grant execute on function public.my_invite(), public.admin_invite_get(), public.admin_invite_save(boolean, integer, numeric, integer, integer) to authenticated;
revoke all on function private.make_invite_code(), private.on_signup_invite(), private.on_paid_event_invite() from public, anon, authenticated;
