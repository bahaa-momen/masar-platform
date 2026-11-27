-- =============================================================================
-- Phase 13L — the free plan (owner, 2026-11-27 18:12: «موافق على خطة المجاني»; HANDOFF §0ل).
--
--   * A new access state 'free': every student who has no paid (or trial) time left — a new sign-up,
--     an expired subscription, a deactivated one — may READ AND WRITE all her organisation
--     (courses, timetable, tasks, exams, grades, progress, review, focus, report, offline).
--     'read_only' / 'locked' are no longer reached by students (D-04 replaced by the owner's decision:
--     expiry → back to free, never "read only"). Nothing is deleted in any state (unchanged).
--     Staff accounts keep the old states (a staff account without a subscription stays 'pending').
--   * Free limits (the owner edits them in «الخطط والأسعار»): storage 200 MB, one file at most 10 MB,
--     the assistant 3 uses a month (a COUNT of calls, renewed on the 1st, Asia/Hebron). Paid (or
--     trial) keeps the general limits: storage_quota_mb (now 1 GB), 50 MB a file, ai_monthly_cents.
--     A student's own storage limit set by the owner (storage_quota_overrides) wins in both.
--     Files above the free limit all stay; only new uploads are refused until she renews or frees space.
--   * The 5-day trial is switched OFF (trial_enabled = false). Whoever is in a trial keeps it to its end.
--     The switch stays in the admin, so the owner may turn a trial on again later.
--   * my_limits(): the student's counters (storage used/limit, file limit, assistant used/limit).
--     admin_free_get/save (pricing.manage, audited). public_pricing() gains `free` for the website.
-- N-2: additive (3 columns, functions redefined; push_due redefined only to read 'free' as readable).
-- =============================================================================

-- ---------------------------------------------------------------- settings

alter table public.platform_settings
  add column if not exists free_storage_mb integer  not null default 200 check (free_storage_mb between 50 and 5120),
  add column if not exists free_file_mb    integer  not null default 10  check (free_file_mb between 1 and 50),
  add column if not exists free_ai_uses    smallint not null default 3   check (free_ai_uses between 0 and 100);

-- the owner's decision: no new trials (a running trial ends at its own date)
update public.platform_settings set trial_enabled = false where id = 1;

-- ---------------------------------------------------------------- the access state

-- 'none' | 'free' | 'active' | 'suspended' (students); staff without a subscription keep
-- 'pending' | 'read_only' | 'locked' | 'deactivated' as before. Nothing is deleted in any state.
create or replace function private.access_state(p_uid uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  pr public.profiles;
  sb public.subscriptions;
  v_staff boolean;
begin
  select * into pr from public.profiles where id = p_uid;
  if not found then return 'none'; end if;
  if pr.status = 'suspended' then return 'suspended'; end if;
  v_staff := exists (select 1 from public.staff_members m where m.user_id = p_uid);
  select * into sb from public.subscriptions
   where student_id = p_uid and status <> 'deactivated'
   order by created_at desc limit 1;
  if not found then
    if not v_staff then return 'free'; end if;
    if exists (select 1 from public.subscriptions where student_id = p_uid) then return 'deactivated'; end if;
    return 'pending';
  end if;
  if sb.status = 'suspended' then return 'suspended'; end if;
  if sb.status = 'pending' or sb.expires_at is null then
    return case when v_staff then 'pending' else 'free' end;
  end if;
  if now() < sb.expires_at then return 'active'; end if;
  if not v_staff then return 'free'; end if;
  if now() < sb.expires_at + interval '72 hours' then return 'read_only'; end if;
  return 'locked';
end $$;

create or replace function private.can_read_content() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select private.access_state(auth.uid()) in ('active', 'free', 'read_only');
$$;
create or replace function private.can_write_content() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select private.access_state(auth.uid()) in ('active', 'free');
$$;

create or replace function private.is_free(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select private.access_state(p_uid) = 'free';
$$;
revoke all on function private.is_free(uuid) from public, anon;
grant execute on function private.is_free(uuid) to authenticated;

-- ---------------------------------------------------------------- storage

-- Her own limit (owner's override) first; otherwise the free limit while free, the general one while paid.
create or replace function private.storage_quota_bytes(p_student uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select o.quota_mb from public.storage_quota_overrides o where o.student_id = p_student),
                  (select case when private.is_free(p_student) then s.free_storage_mb else s.storage_quota_mb end
                     from public.platform_settings s where s.id = 1),
                  2048)::bigint * 1048576;
$$;

-- The largest single file: the free limit while free, 50 MB (the bucket's limit) while paid.
create or replace function private.file_max_bytes(p_student uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select case when private.is_free(p_student)
              then coalesce((select s.free_file_mb from public.platform_settings s where s.id = 1), 10)::bigint * 1048576
              else 52428800::bigint end;
$$;
revoke all on function private.file_max_bytes(uuid) from public, anon;
grant execute on function private.file_max_bytes(uuid) to authenticated;

-- 13A's file rule + the size of one file (not when a file comes back from the bin: it was allowed then).
create or replace function private.file_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_used bigint;
  v_restoring boolean := coalesce(current_setting('madar.trash_restoring', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    new.storage_path := new.owner::text || '/' || new.id::text;
    if new.status <> 'uploading' and not (v_restoring and new.status = 'ready') then
      raise exception 'invalid:status' using errcode = '22023';
    end if;
  else
    if new.storage_path is distinct from old.storage_path or new.mime_type is distinct from old.mime_type then
      raise exception 'invalid:immutable' using errcode = '22023';
    end if;
    if new.status is distinct from old.status and not (old.status = 'uploading' and new.status = 'ready') then
      raise exception 'invalid:status' using errcode = '22023';
    end if;
  end if;
  if not v_restoring and (tg_op = 'INSERT' or new.size_bytes > old.size_bytes)
     and new.size_bytes <= 52428800 and new.size_bytes > private.file_max_bytes(new.owner) then  -- (above 50 MB: the table's own check)
    raise exception 'limit:file' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' or new.size_bytes > old.size_bytes then
    perform pg_advisory_xact_lock(hashtextextended('library:' || new.owner::text, 0));
    select coalesce(sum(f.size_bytes), 0) into v_used from public.files f where f.owner = new.owner and f.id <> new.id;
    if v_used + new.size_bytes > private.storage_quota_bytes(new.owner) then
      raise exception 'limit:storage' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.file_row() from public, anon, authenticated;

-- 6A's finishing step with the real size checked against her file limit (was a fixed 50 MB).
create or replace function public.files_finalize(p_id uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_path text;
  v_size bigint;
begin
  if not private.can_write_content() then
    raise exception 'denied:write' using errcode = '42501';
  end if;
  select f.storage_path into v_path from public.files f where f.id = p_id and f.owner = auth.uid() and f.status = 'uploading';
  if v_path is null then
    raise exception 'notFound:files' using errcode = 'P0002';
  end if;
  select coalesce((o.metadata ->> 'size')::bigint, -1) into v_size from storage.objects o where o.bucket_id = 'library' and o.name = v_path;
  if v_size is null then
    raise exception 'notFound:object' using errcode = 'P0002';
  end if;
  if v_size < 0 or v_size > 52428800 then
    raise exception 'invalid:size' using errcode = '22023';
  end if;
  if v_size > private.file_max_bytes(auth.uid()) then
    raise exception 'limit:file' using errcode = '22023';
  end if;
  update public.files set status = 'ready', size_bytes = v_size where id = p_id;
  return v_size;
end $$;
revoke all on function public.files_finalize(uuid) from public, anon;
grant execute on function public.files_finalize(uuid) to authenticated;

-- ---------------------------------------------------------------- the assistant (a count while free)

-- Calls counted this month: everything she asked except what failed (a failed call gave her nothing).
create or replace function private.ai_uses_month(p_user uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.ai_usage u
   where u.user_id = p_user and u.kind <> 'test' and u.status <> 'failed' and u.created_at >= private.ai_month_start();
$$;
revoke all on function private.ai_uses_month(uuid) from public, anon, authenticated;

create or replace function public.my_ai_status() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_cap bigint;
  v_month bigint;
  v_day bigint;
  v_consent smallint;
  v_free boolean;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.platform_settings where id = 1;
  v_cap := private.ai_cap_micros(v_uid);
  v_month := private.ai_used_micros(v_uid, private.ai_month_start());
  v_day := private.ai_used_micros(v_uid, private.ai_day_start());
  v_free := private.is_free(v_uid);
  select version into v_consent from public.ai_consents where user_id = v_uid;
  return jsonb_build_object(
    'enabled', s.ai_enabled,
    'consent_version', private.ai_consent_version(),
    'consented', v_consent is not null and v_consent >= private.ai_consent_version(),
    'can_use', private.can_write_content(),
    'plan_allows', v_free or private.plan_allows_ai(v_uid),
    'free', v_free,
    'free_used', case when v_free then private.ai_uses_month(v_uid) end,
    'free_limit', case when v_free then s.free_ai_uses end,
    'month_used_micros', v_month,
    'month_cap_micros', v_cap,
    'day_used_micros', v_day,
    'day_cap_micros', v_cap / 5,
    'budget_reached', private.ai_platform_micros(private.ai_month_start()) >= s.ai_budget_cents::bigint * 10000,
    'month_resets_at', (private.ai_month_start() at time zone 'Asia/Hebron' + interval '1 month') at time zone 'Asia/Hebron',
    'day_resets_at', private.ai_day_start() + interval '1 day');
end $$;

-- Pricing A's reservation + the free count (checked before the money limits, which still apply).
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
    if private.is_free(v_uid) then
      -- 13L: a free student has a number of uses a month (whatever the plans include)
      if private.ai_uses_month(v_uid) >= s.free_ai_uses then raise exception 'ai:free' using errcode = '22023'; end if;
    elsif not private.plan_allows_ai(v_uid) then
      raise exception 'ai:plan' using errcode = '22023';
    end if;
    v_cap := private.ai_cap_micros(v_uid);
    if private.ai_used_micros(v_uid, v_month_from) + p_micros > v_cap then raise exception 'ai:month' using errcode = '22023'; end if;
    if private.ai_used_micros(v_uid, private.ai_day_start()) + p_micros > v_cap / 5 then raise exception 'ai:day' using errcode = '22023'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:platform', 0));
  if private.ai_platform_micros(v_month_from) + p_micros > s.ai_budget_cents::bigint * 10000 then raise exception 'ai:budget' using errcode = '22023'; end if;
  insert into public.ai_usage (user_id, kind, model, reserved_micros) values (v_uid, p_kind, p_model, p_micros) returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- her counters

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
    'tier', case when v_free then 'free' else 'paid' end,
    'storage_used', (select coalesce(sum(f.size_bytes), 0)::bigint from public.files f where f.owner = v_uid),
    'storage_quota', private.storage_quota_bytes(v_uid),
    'file_max', private.file_max_bytes(v_uid),
    'ai_enabled', s.ai_enabled,
    'ai_used', case when v_free then private.ai_uses_month(v_uid) end,
    'ai_limit', case when v_free then s.free_ai_uses end,
    'ai_resets_at', (private.ai_month_start() at time zone 'Asia/Hebron' + interval '1 month') at time zone 'Asia/Hebron');
end $$;
revoke all on function public.my_limits() from public, anon;
grant execute on function public.my_limits() to authenticated;

-- ---------------------------------------------------------------- the owner's settings

create or replace function public.admin_free_get() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s public.platform_settings;
begin
  perform private.require('pricing.manage');
  select * into s from public.platform_settings where id = 1;
  return jsonb_build_object('storage_mb', s.free_storage_mb, 'file_mb', s.free_file_mb, 'ai_uses', s.free_ai_uses,
    'students', (select count(*) from public.profiles p where p.deleted_at is null and private.access_state(p.id) = 'free'));
end $$;

create or replace function public.admin_free_save(p_storage_mb integer, p_file_mb integer, p_ai_uses integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  s public.platform_settings;
begin
  if p_storage_mb is null or p_storage_mb not between 50 and 5120 then raise exception 'invalid:storage' using errcode = '22023'; end if;
  if p_file_mb is null or p_file_mb not between 1 and 50 then raise exception 'invalid:file' using errcode = '22023'; end if;
  if p_file_mb > p_storage_mb then raise exception 'invalid:file' using errcode = '22023'; end if;
  if p_ai_uses is null or p_ai_uses not between 0 and 100 then raise exception 'invalid:ai' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1 for update;
  update public.platform_settings set free_storage_mb = p_storage_mb, free_file_mb = p_file_mb, free_ai_uses = p_ai_uses where id = 1;
  perform private.audit(v_actor, 'settings.free', 'settings', 'free',
    jsonb_build_object('storage_mb', s.free_storage_mb, 'file_mb', s.free_file_mb, 'ai_uses', s.free_ai_uses),
    jsonb_build_object('storage_mb', p_storage_mb, 'file_mb', p_file_mb, 'ai_uses', p_ai_uses));
end $$;
revoke all on function public.admin_free_get(), public.admin_free_save(integer, integer, integer) from public, anon;
grant execute on function public.admin_free_get(), public.admin_free_save(integer, integer, integer) to authenticated;

-- ---------------------------------------------------------------- the website: 13B's pricing + `free`

create or replace function public.public_pricing() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'ai_enabled', s.ai_enabled,
    'trial_enabled', s.trial_enabled,
    'trial_days', s.trial_days,
    'free', jsonb_build_object('storage_mb', s.free_storage_mb, 'file_mb', s.free_file_mb, 'ai_uses', s.free_ai_uses,
                               'paid_storage_mb', s.storage_quota_mb),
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

-- ---------------------------------------------------------------- push: a free student keeps her reminders (13K's list, with 'free' readable)

create or replace function private.push_due(p_now timestamptz) returns table (student_id uuid, key text, kind text, title text, n integer, link text)
language sql stable security definer set search_path = public, pg_temp as $$
  with st as (
    select p.id, coalesce(ns.disabled, '{}'::text[]) as disabled,
           coalesce(ns.lecture_minutes, 15) as lecture_minutes, coalesce(ns.task_hours, 24) as task_hours,
           coalesce(ns.exam_days, '{7,3,1}'::smallint[]) as exam_days,
           private.access_state(p.id) in ('active', 'free', 'read_only') as readable
      from public.profiles p
      left join public.notification_settings ns on ns.owner = p.id
     where p.deleted_at is null
       and exists (select 1 from public.push_subscriptions s where s.student_id = p.id)
       and not exists (select 1 from public.staff_members m where m.user_id = p.id)
  )
  -- her own reminders (missed during quiet hours or an outage: still sent for 12 hours)
  select r.owner, 'reminder:' || r.id || ':' || to_char(r.remind_at at time zone 'UTC', 'YYYYMMDDHH24MI'), 'reminder',
         coalesce(nullif(btrim(t.title), ''), nullif(btrim(e.title), ''), nullif(btrim(l.title), ''), nullif(btrim(ev.title), ''), r.note), 0, '#app/notifications'
    from public.reminders r join st on st.id = r.owner and st.readable and not ('reminders' = any(st.disabled))
    left join public.tasks t on t.id = r.task_id
    left join public.exams e on e.id = r.exam_id
    left join public.lectures l on l.id = r.lecture_id
    left join public.calendar_events ev on ev.id = r.event_id
   where r.remind_at <= p_now and r.remind_at > p_now - interval '12 hours'
  union all
  -- tasks due within her chosen hours
  select t.owner, 'task:' || t.id || ':due:' || to_char(t.due_at at time zone 'UTC', 'YYYYMMDDHH24MI'), 'task_due', t.title,
         greatest(1, ceil(extract(epoch from (t.due_at - p_now)) / 3600))::int, '#app/tasks/' || t.id
    from public.tasks t join st on st.id = t.owner and st.readable and not ('tasks' = any(st.disabled))
   where t.status <> 'done' and t.archived_at is null and t.due_at > p_now and t.due_at <= p_now + make_interval(hours => st.task_hours)
  union all
  -- lectures starting within her chosen minutes
  select l.owner, 'lecture:' || l.id || ':' || to_char(l.starts_at at time zone 'UTC', 'YYYYMMDDHH24MI'), 'lecture_soon',
         coalesce(nullif(l.title, ''), c.name), greatest(1, ceil(extract(epoch from (l.starts_at - p_now)) / 60))::int, '#app/lectures/' || l.id
    from public.lectures l join st on st.id = l.owner and st.readable and not ('lectures' = any(st.disabled))
    join public.courses c on c.id = l.course_id
   where l.cancelled_at is null and l.starts_at > p_now and l.starts_at <= p_now + make_interval(mins => st.lecture_minutes)
  union all
  -- exams, once per threshold (the smallest one the time left is within)
  select x.owner, 'exam:' || x.id || ':' || x.d || 'd', 'exam_soon', x.title, x.days_left, '#app/exams/' || x.id
    from (
      select e.owner, e.id, e.title, ceil(extract(epoch from (e.starts_at - p_now)) / 86400)::int as days_left,
             (select min(d) from unnest(st.exam_days) d where e.starts_at - p_now <= make_interval(days => d)) as d
        from public.exams e join st on st.id = e.owner and st.readable and not ('exams' = any(st.disabled))
       where e.starts_at > p_now and e.starts_at <= p_now + interval '31 days'
    ) x
   where x.d is not null
  union all
  -- a support reply she has not opened (Q-107 a; in every account state)
  select k.student_id, 'ticket:' || k.id || ':' || to_char(k.last_staff_at at time zone 'UTC', 'YYYYMMDDHH24MISS'), 'ticket_reply', k.subject, 0, '#support/' || k.id
    from public.support_tickets k join st on st.id = k.student_id
   where k.last_staff_at is not null and k.last_staff_at > k.student_seen_at and k.last_staff_at > p_now - interval '7 days' and k.status <> 'closed'
  union all
  -- the subscription ends soon (the owner's reminder days)
  select s.student_id, 'sub:' || to_char(s.expires_at at time zone 'UTC', 'YYYYMMDDHH24MI') || ':' || y.d || 'd', 'sub_expiring', '',
         ceil(extract(epoch from (s.expires_at - p_now)) / 86400)::int, '#app/subscription'
    from public.subscriptions s join st on st.id = s.student_id
    cross join lateral (select min(d) as d from unnest(coalesce((select ps.reminder_days from public.platform_settings ps where ps.id = 1), array[7,3,1])) d where s.expires_at - p_now <= make_interval(days => d)) y
   where s.status = 'active' and s.expires_at > p_now and y.d is not null
  union all
  -- 13K: the owner decided on her payment receipt (approved or rejected; once, for 7 days, in every state)
  select q.student_id, 'pay:' || q.id || ':' || q.status, 'pay_' || q.status, '', 0, '#app/subscription'
    from public.payment_requests q join st on st.id = q.student_id
   where q.status in ('approved', 'rejected') and q.decided_at > p_now - interval '7 days'
  union all
  -- a test she asked for
  select q.student_id, 'test:' || q.id, 'test', '', 0, '#app/notifications/settings'
    from public.push_tests q join st on st.id = q.student_id
   where q.requested_at > p_now - interval '1 hour';
$$;

revoke all on function private.push_due(timestamptz) from public, anon, authenticated;
