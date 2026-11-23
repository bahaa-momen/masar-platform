-- =============================================================================
-- Phase 13B — students' public reviews (Q-84 amended, Q-135 a, Q-136 b).
--
--   * One review per student: stars (1–5) and a short text; she can edit or delete it.
--   * Who may write (Q-135 a): an active, paying subscriber (not on the free trial) whose first
--     activation is at least 7 days old.
--   * How she appears (Q-136 b): she chooses "with my name" (first name only) or "without a name";
--     the university is optional, written by her.
--   * Shown on the public website at once (Q-84 amended); the owner (feedback.manage, two-step) can hide
--     or show any review, audited. A hidden review is not shown, and she sees that it is hidden.
--   * The table has an `owner` column: the academic pattern (P-17), the account deletion (11D) takes it
--     with the rest, and the staff never read the table — they use the functions below.
--
-- N-2: additive (one table, functions; the audit log gains two actions on the existing kind 'feedback').
-- =============================================================================

create table public.reviews (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  rating      integer not null check (rating between 1 and 5),
  body        text not null check (char_length(btrim(body)) between 10 and 500),
  show_name   boolean not null default true,
  university  text not null default '' check (char_length(university) <= 80 and university !~ '[\x00-\x1f]'),
  hidden_at   timestamptz,   -- who hid it is in the audit log only (the student's export never names staff)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner)
);
create index reviews_public on public.reviews (created_at desc) where hidden_at is null;

alter table public.reviews enable row level security;
revoke all on public.reviews from anon, authenticated, public;
-- She reads her own; every change goes through the functions (the eligibility is checked there).
grant select on public.reviews to authenticated;
create policy reviews_read on public.reviews for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy reviews_insert on public.reviews for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy reviews_update on public.reviews for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy reviews_delete on public.reviews for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- ---------------------------------------------------------------- who may write (Q-135 a)
-- 'ok' | 'not_active' | 'trial' | 'too_early' (with the day she may write)
create or replace function private.review_eligibility(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_first timestamptz;
begin
  if private.access_state(p_student) <> 'active' then return jsonb_build_object('status', 'not_active'); end if;
  if not exists (select 1 from public.subscriptions s where s.student_id = p_student and not s.trial
                  and s.status not in ('pending','deactivated')) then
    return jsonb_build_object('status', 'trial');
  end if;
  select min(e.at) into v_first from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
   where s.student_id = p_student and not s.trial and e.action = 'activate';
  if v_first is null or v_first > now() - interval '7 days' then
    return jsonb_build_object('status', 'too_early', 'from', coalesce(v_first, now()) + interval '7 days');
  end if;
  return jsonb_build_object('status', 'ok');
end $$;
revoke all on function private.review_eligibility(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- the student
create or replace function public.my_review() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  r public.reviews;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select * into r from public.reviews where owner = v_me;
  return jsonb_build_object(
    'eligibility', private.review_eligibility(v_me),
    'first_name', (select split_part(btrim(p.display_name), ' ', 1) from public.profiles p where p.id = v_me),
    'review', case when r.id is null then null else jsonb_build_object('rating', r.rating, 'body', r.body, 'show_name', r.show_name,
      'university', r.university, 'hidden', r.hidden_at is not null, 'updated_at', r.updated_at) end);
end $$;
revoke all on function public.my_review() from public, anon;
grant execute on function public.my_review() to authenticated;

create or replace function public.review_save(p_rating integer, p_body text, p_show_name boolean, p_university text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_ok jsonb;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  v_ok := private.review_eligibility(v_me);
  if v_ok ->> 'status' <> 'ok' then raise exception 'review:%', v_ok ->> 'status' using errcode = '22023'; end if;
  insert into public.reviews (owner, rating, body, show_name, university)
  values (v_me, p_rating, btrim(p_body), coalesce(p_show_name, true), btrim(coalesce(p_university, '')))
  on conflict (owner) do update set rating = excluded.rating, body = excluded.body, show_name = excluded.show_name,
    university = excluded.university, updated_at = now();
end $$;
revoke all on function public.review_save(integer, text, boolean, text) from public, anon;
grant execute on function public.review_save(integer, text, boolean, text) to authenticated;

create or replace function public.review_delete() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  delete from public.reviews where owner = auth.uid();
end $$;
revoke all on function public.review_delete() from public, anon;
grant execute on function public.review_delete() to authenticated;

-- ---------------------------------------------------------------- the website (visitors)
-- The visible reviews only, newest first: first name (or none), university, stars, text, date.
create or replace function public.public_reviews() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'count', (select count(*) from public.reviews where hidden_at is null),
    'average', (select round(avg(rating)::numeric, 1) from public.reviews where hidden_at is null),
    'items', coalesce((select jsonb_agg(x order by x.at desc) from (
        select case when r.show_name then nullif(split_part(btrim(p.display_name), ' ', 1), '') end as name,
               nullif(r.university, '') as university, r.rating, r.body, r.created_at as at
          from public.reviews r join public.profiles p on p.id = r.owner
         where r.hidden_at is null
         order by r.created_at desc limit 12) x), '[]'::jsonb));
$$;
revoke all on function public.public_reviews() from public;
grant execute on function public.public_reviews() to anon, authenticated;

-- ---------------------------------------------------------------- the owner (moderation)
create or replace function public.admin_reviews() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('feedback.view');
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'student', r.owner, 'name', p.display_name, 'show_name', r.show_name,
      'university', r.university, 'rating', r.rating, 'body', r.body, 'hidden', r.hidden_at is not null, 'at', r.created_at, 'updated_at', r.updated_at)
      order by r.created_at desc) from public.reviews r join public.profiles p on p.id = r.owner), '[]'::jsonb);
end $$;
revoke all on function public.admin_reviews() from public, anon;
grant execute on function public.admin_reviews() to authenticated;

create or replace function public.admin_review_hide(p_id uuid, p_hidden boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('feedback.manage');
  r public.reviews;
begin
  select * into r from public.reviews where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  update public.reviews set hidden_at = case when p_hidden then now() else null end where id = p_id;
  perform private.audit(v_actor, case when p_hidden then 'feedback.review_hide' else 'feedback.review_show' end, 'feedback', p_id::text,
    jsonb_build_object('hidden', r.hidden_at is not null), jsonb_build_object('hidden', p_hidden));
end $$;
revoke all on function public.admin_review_hide(uuid, boolean) from public, anon;
grant execute on function public.admin_review_hide(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------- "most requested" (Q-143): measured, never claimed
-- The public pricing (W-1 a) gains `popular_plan_id`: the visible plan with the most current paying
-- subscribers, only when it has at least 5 and strictly more than any other plan; otherwise null and the
-- website shows no badge. Same function as before otherwise.
create or replace function public.public_pricing() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'ai_enabled', s.ai_enabled,
    'trial_enabled', s.trial_enabled,
    'trial_days', s.trial_days,
    'plans', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'price', p.price, 'currency', p.currency,
        'duration_days', p.duration_days, 'includes_ai', p.includes_ai,
        'available', (s.ai_enabled or not p.includes_ai)) order by p.sort, p.price, p.created_at)
      from public.plans p where p.visible), '[]'::jsonb),
    'popular_plan_id', (
      select c.plan_id from (
        select sub.plan_id, count(*) n, rank() over (order by count(*) desc) rk
          from public.subscriptions sub join public.plans pl on pl.id = sub.plan_id and pl.visible
         where sub.status = 'active' and not sub.trial and sub.expires_at > now()
         group by sub.plan_id) c
       where c.rk = 1 and c.n >= 5
         and (select count(*) from (select sub2.plan_id from public.subscriptions sub2 join public.plans pl2 on pl2.id = sub2.plan_id and pl2.visible
                                     where sub2.status = 'active' and not sub2.trial and sub2.expires_at > now()
                                     group by sub2.plan_id having count(*) = c.n) t) = 1))
  from public.platform_settings s where s.id = 1;
$$;
revoke all on function public.public_pricing() from public;
grant execute on function public.public_pricing() to anon, authenticated;
