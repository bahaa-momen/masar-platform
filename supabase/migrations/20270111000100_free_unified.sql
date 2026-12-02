-- =============================================================================
-- «المجاني الموحّد» + «عرض الإطلاق» (plan claude/خطة-المجاني-الموحد.md; the owner 2026-12-02 15:09–15:39):
--   * no more free TRIAL for new sign-ups (trial_enabled = false; a trial already running ends as before);
--     ONE free plan, for ever, whose tools the owner switches in the admin (free_tools) — for all free
--     students at once, old and new. Switching a tool off never deletes anything: no new writes there.
--   * P-10 changed by the owner: the free plan uses the AI tools with COINS (a one-time welcome of
--     welcome_coins, default 300, given the first time an account is free; or coins she buys). Coins she
--     paid for stay usable even when the owner switches «coins» off (U-4).
--   * «hide the free plan from new sign-ups» (free_signup_open): accounts made while it is closed
--     (profiles.free_blocked) have no free plan — read-only until they pay; after a paid month ends they are
--     read-only again (decision 1 «ب»); when the owner opens it again they are free like everyone.
--     The old switch «close the free plan for everyone» (13M, 3 days) stays; now the free students get a
--     phone notice and an e-mail when it is pulled (free_close_notices, sent by the push function).
--   * the LAUNCH OFFER: between offer_from and offer_to, a new account gets offer_days (30) of a plan
--     (Plus) as a gift (outside income, like the trial it replaces; no welcome coins on top: U-3).
-- N-2: additive (columns, tables, functions replaced in place with the same names and signatures).
-- =============================================================================

alter table public.platform_settings
  add column if not exists free_signup_open boolean not null default true,
  add column if not exists free_tools jsonb not null default
    '{"coins": true, "library": false, "notebook": true, "audio": false, "report": true, "review": true, "cover_upload": true}'::jsonb,
  add column if not exists welcome_coins integer not null default 300 check (welcome_coins between 0 and 5000),
  add column if not exists offer_on boolean not null default false,
  add column if not exists offer_from timestamptz null,
  add column if not exists offer_to timestamptz null,
  add column if not exists offer_days smallint not null default 30 check (offer_days between 1 and 90),
  add column if not exists offer_plan uuid null references public.plans (id) on delete set null,
  add column if not exists offer_text_ar text not null default 'عرض الإطلاق: سجّل قبل {to} واحصل على أول {days} يومًا من «{plan}» هدية.'
    check (char_length(offer_text_ar) <= 300),
  add column if not exists offer_text_en text not null default 'Launch offer: sign up before {to} and get your first {days} days of «{plan}» free.'
    check (char_length(offer_text_en) <= 300);
create index if not exists platform_settings_offer_plan_fkx on public.platform_settings (offer_plan); -- (perf_rls: every foreign key indexed)
update public.platform_settings set trial_enabled = false where id = 1;

alter table public.profiles
  add column if not exists free_blocked boolean not null default false,
  add column if not exists welcome_at timestamptz null;

-- ---------------------------------------------------------------- helpers

create or replace function private.free_tool(p_key text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(((select free_tools from public.platform_settings where id = 1) ->> p_key)::boolean, true);
$$;
create or replace function private.free_signup_open() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select free_signup_open from public.platform_settings where id = 1), true);
$$;
revoke all on function private.free_tool(text), private.free_signup_open() from public, anon;
grant execute on function private.free_tool(text), private.free_signup_open() to authenticated;

-- an account made while the free plan is hidden from new sign-ups is marked (and never by itself unmarked)
create or replace function private.profile_free_blocked() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.free_blocked := not private.free_signup_open();
  return new;
end $$;
revoke all on function private.profile_free_blocked() from public, anon, authenticated;
drop trigger if exists profiles_free_blocked on public.profiles;
create trigger profiles_free_blocked before insert on public.profiles for each row execute function private.profile_free_blocked();

-- the free plan for this student: her own setting first, then the platform switch (13M), and — for an
-- account made while new sign-ups had no free plan — only once the owner opens it again
create or replace function private.free_for(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select o.allowed from public.free_overrides o where o.student_id = p_uid),
                  private.free_on() and (private.free_signup_open()
                    or not coalesce((select p.free_blocked from public.profiles p where p.id = p_uid), false)));
$$;
revoke all on function private.free_for(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- sign-up: the launch offer (the trial machinery)

create or replace function private.start_trial(p_uid uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
  pr public.profiles;
  sb public.subscriptions;
  v_exp timestamptz;
  v_offer boolean;
  v_days integer;
begin
  select * into s from public.platform_settings where id = 1;
  if not found then return; end if;
  v_offer := s.offer_on and s.offer_plan is not null and s.offer_from is not null and s.offer_to is not null
             and now() >= s.offer_from and now() < s.offer_to
             and exists (select 1 from public.plans p where p.id = s.offer_plan);
  if not v_offer and not s.trial_enabled then return; end if;
  select * into pr from public.profiles where id = p_uid for update;
  if not found or pr.created_by is not null or pr.status <> 'pending' or pr.trial_at is not null then return; end if;
  if exists (select 1 from public.staff_members where user_id = p_uid) then return; end if;
  select * into sb from public.subscriptions where student_id = p_uid and status <> 'deactivated' for update;
  if not found or sb.status <> 'pending' then return; end if;
  if exists (select 1 from public.subscription_events where subscription_id = sb.id and action <> 'create') then return; end if;
  v_days := case when v_offer then s.offer_days else s.trial_days end;
  v_exp := now() + make_interval(days => v_days);
  update public.subscriptions set status = 'active', starts_at = now(), expires_at = v_exp, duration_days = v_days,
         trial = true, plan_id = case when v_offer then s.offer_plan else plan_id end, updated_at = now() where id = sb.id;
  -- the offer replaces the welcome coins (U-3)
  update public.profiles set status = 'active', trial_at = now(), welcome_at = case when v_offer then now() else welcome_at end where id = p_uid;
  insert into public.subscription_events (subscription_id, action, old_expires_at, new_expires_at, actor_id, note)
  values (sb.id, 'activate', null, v_exp, null, case when v_offer then 'launch_offer' else 'trial' end);
  perform private.audit(null, case when v_offer then 'sub.launch_offer' else 'sub.trial' end, 'subscription', sb.id::text, null,
    jsonb_build_object('status', 'active', 'expires_at', v_exp, 'days', v_days, 'plan', case when v_offer then s.offer_plan end));
end $$;
revoke all on function private.start_trial(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- her use of the app (W-7) + the welcome coins

create or replace function public.touch_seen() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
  v_coins integer;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  -- the welcome coins: once in the life of the account, the first time it is on the free plan
  select welcome_coins into v_coins from public.platform_settings where id = 1;
  if v_coins > 0 and private.is_free(v_uid) and not exists (select 1 from public.staff_members m where m.user_id = v_uid) then
    update public.profiles set welcome_at = now() where id = v_uid and welcome_at is null;
    if found then
      insert into public.coin_ledger (user_id, delta, pool, reason, note) values (v_uid, v_coins, 'extra', 'grant', 'welcome');
    end if;
  end if;
  update public.profiles set last_seen_at = now()
   where id = v_uid and (last_seen_at is null or last_seen_at < now() - interval '1 hour');
  if not found then return; end if;
  delete from public.retention_notices where student_id = v_uid;
  update public.deletion_requests set status = 'cancelled', cancelled_at = now()
   where student_id = v_uid and kind = 'inactive' and status = 'pending';
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform private.audit(v_uid, 'student.delete_auto_cancel', 'student', v_uid::text, null, jsonb_build_object('reason', 'signed_in'));
  end if;
end $$;
revoke all on function public.touch_seen() from public, anon;
grant execute on function public.touch_seen() to authenticated;

-- ---------------------------------------------------------------- the AI on the free plan (P-10 changed)

-- coins she paid for (a pack) — always usable (U-4)
create or replace function private.bought_coins(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.coin_ledger l where l.user_id = p_uid and l.reason = 'pack');
$$;
revoke all on function private.bought_coins(uuid) from public, anon, authenticated;

-- 14G's reserve; only the free branch changed: heavy work with coins when the owner allows it (or she bought coins)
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
  if p_coin_kind is not null and p_coin_kind not in ('chat','generate','summary','exam','photo','audio') then raise exception 'invalid:coins' using errcode = '22023'; end if;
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
      if v_free then
        -- the owner's tools for the free plan; coins she bought always work (not the recordings when «audio» is off)
        if p_coin_kind is null then raise exception 'ai:free' using errcode = '22023'; end if;
        if p_coin_kind = 'audio' and not private.free_tool('audio') then raise exception 'ai:free' using errcode = '22023'; end if;
        if not private.free_tool('coins') and not private.bought_coins(v_uid) then raise exception 'ai:free' using errcode = '22023'; end if;
      elsif not private.plan_allows_ai(v_uid) then
        raise exception 'ai:plan' using errcode = '22023';
      end if;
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

-- her assistant status: heavy work on the free plan follows the owner's «coins» tool (or coins she bought);
-- «audio» = the recordings tool (14G). Only these two lines changed from 14A-4.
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
    'heavy', case when v_free then private.free_tool('coins') or private.bought_coins(v_uid) else private.plan_allows_ai(v_uid) end,
    'audio', case when v_free then private.free_tool('audio') else private.plan_allows_ai(v_uid) end,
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

-- ---------------------------------------------------------------- the public library for the free plan (a tool)

create or replace function private.can_read_public_library() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case private.access_state(auth.uid())
           when 'active' then true when 'read_only' then true
           when 'free' then private.free_tool('library') else false end;
$$;
revoke all on function private.can_read_public_library() from public, anon;
grant execute on function private.can_read_public_library() to authenticated;

-- ---------------------------------------------------------------- the free tools on her own content (shared trigger)

create or replace function private.academic_row() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_limit integer;
  v_count integer;
  v_course uuid;
begin
  if tg_op = 'UPDATE' then
    if new.owner is distinct from old.owner or new.id is distinct from old.id or new.created_at is distinct from old.created_at then
      raise exception 'invalid:immutable' using errcode = '22023';
    end if;
  else
    v_limit := case tg_table_name when 'semesters' then 40 when 'courses' then 400 when 'specializations' then 50
                                  when 'timetable_entries' then 300 when 'lectures' then 3000
                                  when 'tasks' then 5000 when 'exams' then 500 when 'calendar_events' then 3000
                                  when 'recurrence_series' then 200
                                  when 'focus_settings' then 1 when 'study_sessions' then 20000 when 'session_pauses' then 100000
                                  when 'semester_goals' then 1000 when 'weekly_plans' then 600 when 'plan_items' then 20000
                                  when 'grading_systems' then 20 when 'course_results' then 400 when 'grade_components' then 8000
                                  when 'gpa_targets' then 41 when 'grade_scenarios' then 400
                                  when 'insight_settings' then 1 when 'insight_responses' then 3000
                                  when 'library_folders' then 2000 when 'files' then 10000 when 'file_links' then 30000
                                  when 'public_library_saves' then 5000
                                  when 'flashcard_decks' then 200 when 'flashcards' then 5000 when 'card_reviews' then 200000
                                  when 'review_settings' then 1
                                  when 'practice_questions' then 3000 when 'practice_attempts' then 5000 when 'attempt_answers' then 100000
                                  when 'notification_settings' then 1 when 'notification_states' then 20000 when 'reminders' then 2000
                                  when 'quick_notes' then 2000 when 'user_templates' then 50
                                  when 'personal_space' then 1
                                  when 'file_texts' then 10000
                                  when 'ai_summaries' then 2000
                                  when 'ai_conversations' then 1000 when 'ai_messages' then 40000
                                  when 'study_rhythm' then 1 when 'lecture_reviews' then 30000
                                  when 'study_guides' then 2000
                                  when 'mock_exams' then 500
                                  when 'mind_maps' then 1000 when 'notebook_pages' then 3000 when 'uni_links' then 200 when 'ai_feedback' then 20000
                                  when 'lecture_transcripts' then 2000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  if private.is_free(new.owner) then
    -- the owner's tools for the free plan: no new writes in a tool that is off (what she has stays)
    -- (fields read through jsonb: the trigger serves tables without these columns)
    if (tg_table_name = 'notebook_pages' and not private.free_tool('notebook'))
       or (tg_op = 'INSERT' and tg_table_name in ('flashcard_decks','flashcards','practice_questions') and not private.free_tool('review')) then
      raise exception 'limit:feature' using errcode = '22023';
    end if;
    if tg_table_name = 'courses' and to_jsonb(new) ->> 'cover_file_id' is not null
       and (tg_op = 'INSERT' or (to_jsonb(new) ->> 'cover_file_id') is distinct from (to_jsonb(old) ->> 'cover_file_id'))
       and not private.free_tool('cover_upload') then
      raise exception 'limit:feature' using errcode = '22023';
    end if;
    -- 13M-1: the free plan's course limit (the owner's number; nothing is ever deleted)
    if tg_table_name = 'courses' then
      if new.archived_at is null and new.status = 'in_progress'
         and exists (select 1 from public.semesters s where s.owner = new.owner and s.id = new.semester_id and s.is_current)
         and (tg_op = 'INSERT' or not private.course_running(old.id))
         and private.running_courses(new.owner) >= private.free_course_limit() then
        raise exception 'limit:courses' using errcode = '22023';
      end if;
      if tg_op = 'UPDATE' and old.archived_at is not null and new.archived_at is not null then
        raise exception 'limit:archived' using errcode = '22023';
      end if;
    elsif tg_table_name <> 'semesters' then
      v_course := nullif(to_jsonb(new) ->> 'course_id', '')::uuid;
      if v_course is not null then
        if exists (select 1 from public.courses c where c.id = v_course and c.archived_at is not null) then
          raise exception 'limit:archived' using errcode = '22023';
        end if;
        if private.running_courses(new.owner) > private.free_course_limit() and private.course_running(v_course) then
          raise exception 'limit:courses' using errcode = '22023';
        end if;
      end if;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function private.academic_row() from public, anon, authenticated;

-- ---------------------------------------------------------------- what her pages and the public site read

create or replace function public.my_limits() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_free boolean;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.platform_settings where id = 1;
  v_free := private.is_free(v_uid);
  return jsonb_build_object(
    'tier', case when v_free then 'free' when private.access_state(v_uid) = 'read_only' then 'closed' else 'paid' end,
    'storage_used', (select coalesce(sum(f.size_bytes), 0)::bigint from public.files f where f.owner = v_uid),
    'storage_quota', private.storage_quota_bytes(v_uid),
    'file_max', private.file_max_bytes(v_uid),
    'ai_enabled', s.ai_enabled,
    'ai_used', case when v_free then private.ai_uses_month(v_uid) end,
    'ai_limit', case when v_free then s.free_ai_uses end,
    'ai_resets_at', (private.ai_month_start() at time zone 'Asia/Hebron' + interval '1 month') at time zone 'Asia/Hebron',
    'courses_running', private.running_courses(v_uid),
    'courses_limit', case when v_free then s.free_course_limit end,
    'free_ends_at', case when v_free and s.free_off_at is not null and not exists (select 1 from public.free_overrides o where o.student_id = v_uid and o.allowed) then s.free_off_at end,
    -- the owner's tools for the free plan (null = everything, she pays); bought coins always work
    'tools', case when v_free then s.free_tools || jsonb_build_object('coins', private.free_tool('coins') or private.bought_coins(v_uid)) end);
end $$;
revoke all on function public.my_limits() from public, anon;
grant execute on function public.my_limits() to authenticated;

-- the launch offer as the public site and the sign-up page show it (only while it runs)
create or replace function private.offer_public() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when s.offer_on and s.offer_plan is not null and s.offer_from is not null and s.offer_to is not null
                   and now() >= s.offer_from and now() < s.offer_to
              then jsonb_build_object('to', s.offer_to, 'days', s.offer_days, 'plan_ar', p.name_ar, 'plan_en', p.name_en,
                                      'text_ar', s.offer_text_ar, 'text_en', s.offer_text_en) end
    from public.platform_settings s left join public.plans p on p.id = s.offer_plan where s.id = 1;
$$;
revoke all on function private.offer_public() from public, anon, authenticated; -- read through public_pricing (definer)

create or replace function public.public_pricing() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'ai_enabled', s.ai_enabled,
    'trial_enabled', s.trial_enabled,
    'trial_days', s.trial_days,
    'free', jsonb_build_object('storage_mb', s.free_storage_mb, 'file_mb', s.free_file_mb, 'ai_uses', s.free_ai_uses,
                               'paid_storage_mb', s.storage_quota_mb,
                               'courses', s.free_course_limit, 'on', private.free_on() and s.free_signup_open,
                               'tools', s.free_tools, 'welcome_coins', s.welcome_coins, 'small_daily', s.small_daily_free),
    'offer', private.offer_public(),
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

-- ---------------------------------------------------------------- the owner's page «الحسابات المجانية»

create or replace function public.admin_free_plan() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.platform_settings;
begin
  perform private.require('pricing.manage');
  select * into s from public.platform_settings where id = 1;
  return jsonb_build_object('signup_open', s.free_signup_open, 'tools', s.free_tools, 'welcome_coins', s.welcome_coins,
    'blocked', (select count(*) from public.profiles p where p.deleted_at is null and p.free_blocked
                  and not exists (select 1 from public.staff_members m where m.user_id = p.id)));
end $$;
create or replace function public.admin_free_plan_set(p_signup_open boolean, p_tools jsonb, p_welcome integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_before jsonb := public.admin_free_plan() - 'blocked';
  k text;
begin
  if p_signup_open is null then raise exception 'invalid:on' using errcode = '22023'; end if;
  if p_welcome is null or p_welcome not between 0 and 5000 then raise exception 'invalid:welcome' using errcode = '22023'; end if;
  if p_tools is null or jsonb_typeof(p_tools) <> 'object' then raise exception 'invalid:tools' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_tools) loop
    if k not in ('coins','library','notebook','audio','report','review','cover_upload') or jsonb_typeof(p_tools -> k) <> 'boolean' then
      raise exception 'invalid:tools' using errcode = '22023';
    end if;
  end loop;
  update public.platform_settings set free_signup_open = p_signup_open, free_tools = free_tools || p_tools, welcome_coins = p_welcome where id = 1;
  perform private.audit(v_actor, 'settings.free_plan', 'settings', 'free_plan', v_before, public.admin_free_plan() - 'blocked');
end $$;
revoke all on function public.admin_free_plan(), public.admin_free_plan_set(boolean, jsonb, integer) from public, anon;
grant execute on function public.admin_free_plan(), public.admin_free_plan_set(boolean, jsonb, integer) to authenticated;

create or replace function public.admin_launch_offer() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.platform_settings;
begin
  perform private.require('pricing.manage');
  select * into s from public.platform_settings where id = 1;
  return jsonb_build_object('on', s.offer_on, 'from', s.offer_from, 'to', s.offer_to, 'days', s.offer_days, 'plan', s.offer_plan,
    'text_ar', s.offer_text_ar, 'text_en', s.offer_text_en, 'running', private.offer_public() is not null,
    'joined', (select count(*) from public.subscription_events e where e.note = 'launch_offer'));
end $$;
create or replace function public.admin_launch_offer_set(p_on boolean, p_from timestamptz, p_to timestamptz, p_days integer, p_plan uuid,
                                                         p_text_ar text, p_text_en text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_before jsonb := public.admin_launch_offer() - 'running' - 'joined';
begin
  if p_on is null or p_days is null or p_days not between 1 and 90 then raise exception 'invalid:offer' using errcode = '22023'; end if;
  if p_on and (p_from is null or p_to is null or p_to <= p_from or p_plan is null
               or not exists (select 1 from public.plans p where p.id = p_plan)) then
    raise exception 'invalid:offer' using errcode = '22023';
  end if;
  if p_text_ar is null or p_text_en is null or char_length(btrim(p_text_ar)) not between 1 and 300 or char_length(btrim(p_text_en)) not between 1 and 300 then
    raise exception 'invalid:text' using errcode = '22023';
  end if;
  update public.platform_settings set offer_on = p_on, offer_from = p_from, offer_to = p_to, offer_days = p_days, offer_plan = p_plan,
         offer_text_ar = btrim(p_text_ar), offer_text_en = btrim(p_text_en) where id = 1;
  perform private.audit(v_actor, 'settings.launch_offer', 'settings', 'launch_offer', v_before, public.admin_launch_offer() - 'running' - 'joined');
end $$;
revoke all on function public.admin_launch_offer(), public.admin_launch_offer_set(boolean, timestamptz, timestamptz, integer, uuid, text, text) from public, anon;
grant execute on function public.admin_launch_offer(), public.admin_launch_offer_set(boolean, timestamptz, timestamptz, integer, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------- closing the free plan for everyone: the warning

create table public.free_close_notices (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null unique references public.profiles (id) on delete restrict,
  due_at      timestamptz not null,
  created_at  timestamptz not null default now(),
  push_at     timestamptz null,
  email_at    timestamptz null,
  email_tries smallint not null default 0
);
alter table public.free_close_notices enable row level security;
revoke all on public.free_close_notices from anon, authenticated, public;

-- 13M's switch, unchanged, plus: every free student is warned (phone + e-mail) when it is pulled; turning it
-- back on withdraws the warnings not sent yet
create or replace function public.admin_free_switch(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
  v_off timestamptz;
begin
  if p_on is null then raise exception 'invalid:on' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1 for update;
  if p_on then
    update public.platform_settings set free_enabled = true, free_off_at = null where id = 1;
    delete from public.free_close_notices;
  else
    v_off := coalesce(s.free_off_at, now() + interval '3 days');
    update public.platform_settings set free_off_at = v_off where id = 1;
    insert into public.free_close_notices (student_id, due_at)
    select p.id, v_off from public.profiles p
     where p.deleted_at is null and private.access_state(p.id) = 'free'
       and not exists (select 1 from public.free_overrides o where o.student_id = p.id and o.allowed)
    on conflict (student_id) do nothing;
  end if;
  perform private.audit(v_actor, 'settings.free_switch', 'settings', 'free',
    jsonb_build_object('enabled', s.free_enabled, 'off_at', s.free_off_at),
    jsonb_build_object('enabled', true, 'off_at', case when p_on then null else v_off end));
  return jsonb_build_object('on', p_on, 'off_at', case when p_on then null else v_off end);
end $$;
revoke all on function public.admin_free_switch(boolean) from public, anon;
grant execute on function public.admin_free_switch(boolean) to authenticated;

-- the push function's queue: W-7's notices (stage 60 / 7) and these (stage 3), with her e-mail and devices
create or replace function public.svc_retention_take(p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_token is null or p_token <> (select c.token from private.push_config c where c.id) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.id, 'stage', n.stage, 'due_at', n.due_at, 'email', p.email, 'name', p.display_name,
      'language', coalesce(sp.language, 'ar'), 'push_done', n.push_at is not null, 'email_done', n.email_at is not null,
      'devices', coalesce((select jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
                             from public.push_subscriptions d where d.student_id = n.student_id), '[]'::jsonb)))
      from (select id, student_id, stage::int as stage, due_at, created_at, push_at, email_at, email_tries from public.retention_notices
            union all
            select id, student_id, 3, due_at, created_at, push_at, email_at, email_tries from public.free_close_notices
             where due_at > now()) n
      join public.profiles p on p.id = n.student_id
      left join public.student_preferences sp on sp.user_id = n.student_id
     where (n.push_at is null or (n.email_at is null and n.email_tries < 5))
       and n.created_at > now() - interval '30 days'), '[]'::jsonb);
end $$;
create or replace function public.svc_retention_result(p_token text, p_id uuid, p_push boolean, p_email boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_token is null or p_token <> (select c.token from private.push_config c where c.id) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.retention_notices
     set push_at = case when p_push then coalesce(push_at, now()) else push_at end,
         email_at = case when p_email is true then coalesce(email_at, now()) else email_at end,
         email_tries = case when p_email is false then email_tries + 1 else email_tries end
   where id = p_id;
  update public.free_close_notices
     set push_at = case when p_push then coalesce(push_at, now()) else push_at end,
         email_at = case when p_email is true then coalesce(email_at, now()) else email_at end,
         email_tries = case when p_email is false then email_tries + 1 else email_tries end
   where id = p_id;
end $$;
revoke all on function public.svc_retention_take(text), public.svc_retention_result(text, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.svc_retention_take(text), public.svc_retention_result(text, uuid, boolean, boolean) to service_role;
