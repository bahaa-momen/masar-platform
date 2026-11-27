-- =============================================================================
-- Phase 13K — paying without a chat (owner, 2026-11-27: «موافق على خطة مرحلة 1»).
--
--   * payment_methods: the ways to pay that the OWNER types in the admin (PalPay, Jawwal Pay, later a
--     bank) — name, account or wallet number, holder, a short note; on/off. Nothing invented in code.
--     Students read the enabled ones; pricing.manage edits them (audited).
--   * payment_requests: «I paid» — the student picks a plan and a method, gives the transfer's
--     reference (optional) and a picture of the receipt; she sees its state. One open request at a time.
--     She may withdraw it while it waits. Staff with subscriptions.view read them; subscriptions.manage
--     (the owner and the manager — owner's decision) approve, which activates or renews through the
--     SAME path as the admin's plan activation (private.sub_with_plan2: price, coupon, launch, audit),
--     or reject with a reason.
--   * receipts bucket (private, 5 MB, images or PDF): `{student}/{request}.{ext}`; she writes and reads
--     her own; staff with subscriptions.view read all. Owner's decision: a receipt PICTURE is kept a
--     year — the app removes old pictures (the database cannot delete storage objects), and the request
--     row stays for good.
--   * push: «your payment was approved / needs another look» (once, within 7 days); the expiry reminder
--     now opens the subscription page, where she pays.
-- N-2: additive (2 tables, 1 bucket, functions; push_due redefined with one more branch).
-- =============================================================================

alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library','announcement','tip','verse','ticket','feedback','access','plan','coupon','payment'));

-- ---------------------------------------------------------------- the ways to pay

create table public.payment_methods (
  id          uuid primary key default gen_random_uuid(),
  name_ar     text not null check (char_length(name_ar) between 1 and 60 and name_ar = btrim(name_ar)),
  name_en     text not null check (char_length(name_en) between 1 and 60 and name_en = btrim(name_en)),
  account     text not null check (char_length(account) between 1 and 80 and account = btrim(account) and account !~ '[\x00-\x1f]'),
  holder      text null check (holder is null or (char_length(holder) between 1 and 120 and holder = btrim(holder))),
  note_ar     text null check (note_ar is null or char_length(note_ar) between 1 and 500),
  note_en     text null check (note_en is null or char_length(note_en) between 1 and 500),
  enabled     boolean not null default true,
  sort        integer not null default 0 check (sort between 0 and 999),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.payment_methods enable row level security;
revoke all on public.payment_methods from public, anon, authenticated;
grant select on public.payment_methods to authenticated;
create policy payment_methods_read on public.payment_methods for select to authenticated
  using (enabled or private.has_perm('pricing.manage'));

-- Create (p_id null) or edit a method; turning it off is an edit (p_enabled false). Audited.
create or replace function public.admin_payment_method_save(p_id uuid, p_name_ar text, p_name_en text, p_account text,
  p_holder text, p_note_ar text, p_note_en text, p_enabled boolean, p_sort integer) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  o public.payment_methods;
  n public.payment_methods;
  v_id uuid;
begin
  if p_id is null then
    insert into public.payment_methods (name_ar, name_en, account, holder, note_ar, note_en, enabled, sort)
    values (btrim(coalesce(p_name_ar, '')), btrim(coalesce(nullif(btrim(p_name_en), ''), p_name_ar, '')), btrim(coalesce(p_account, '')),
            nullif(btrim(coalesce(p_holder, '')), ''), nullif(btrim(coalesce(p_note_ar, '')), ''), nullif(btrim(coalesce(p_note_en, '')), ''),
            coalesce(p_enabled, true), coalesce(p_sort, 0))
    returning * into n;
  else
    select * into o from public.payment_methods where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
    update public.payment_methods set name_ar = btrim(coalesce(p_name_ar, '')), name_en = btrim(coalesce(nullif(btrim(p_name_en), ''), p_name_ar, '')),
           account = btrim(coalesce(p_account, '')), holder = nullif(btrim(coalesce(p_holder, '')), ''),
           note_ar = nullif(btrim(coalesce(p_note_ar, '')), ''), note_en = nullif(btrim(coalesce(p_note_en, '')), ''),
           enabled = coalesce(p_enabled, true), sort = coalesce(p_sort, 0), updated_at = now()
     where id = p_id returning * into n;
  end if;
  perform private.audit(v_actor, case when p_id is null then 'payment.method_add' else 'payment.method_edit' end, 'payment', n.id::text,
    case when o.id is null then null else to_jsonb(o) - 'created_at' - 'updated_at' end, to_jsonb(n) - 'created_at' - 'updated_at');
  return n.id;
end $$;

-- ---------------------------------------------------------------- «I paid»

create table public.payment_requests (
  id                uuid primary key default gen_random_uuid(),
  student_id        uuid not null references public.profiles (id) on delete restrict,
  subscription_id   uuid not null references public.subscriptions (id) on delete restrict,
  plan_id           uuid not null references public.plans (id) on delete restrict,
  method_id         uuid null references public.payment_methods (id) on delete set null,
  method_name       text not null check (char_length(method_name) between 1 and 60),
  amount            numeric(8,2) not null check (amount >= 0),
  currency          text not null default 'ILS',
  code              text null check (code is null or char_length(code) between 1 and 40),
  reference         text null check (reference is null or (char_length(reference) between 1 and 80 and reference !~ '[\x00-\x1f]')),
  note              text null check (note is null or char_length(note) between 1 and 500),
  receipt_path      text null check (receipt_path is null or char_length(receipt_path) <= 200),
  receipt_removed_at timestamptz null,
  status            text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  reject_reason     text null check (reject_reason is null or char_length(reject_reason) between 1 and 300),
  decided_by        uuid null references auth.users (id) on delete set null,
  decided_at        timestamptz null,
  created_at        timestamptz not null default now(),
  check (receipt_path is not null or reference is not null),
  check ((status = 'rejected') = (reject_reason is not null))
);
create unique index payment_requests_one_open on public.payment_requests (student_id) where status = 'pending';
create index payment_requests_status on public.payment_requests (status, created_at desc);
alter table public.payment_requests enable row level security;
revoke all on public.payment_requests from public, anon, authenticated;
grant select on public.payment_requests to authenticated;
create policy payment_requests_read on public.payment_requests for select to authenticated
  using (student_id = auth.uid() or private.has_perm('subscriptions.view'));

-- She sends it (any account state: a student whose time ran out must be able to pay). The amount is
-- what the plan costs her now (her code, her launch price) — the approval computes it again.
create or replace function public.my_payment_request(p_plan uuid, p_method uuid, p_code text, p_reference text,
  p_note text, p_receipt text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  pl public.plans;
  m public.payment_methods;
  sb public.subscriptions;
  pr record;
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_code text := nullif(private.clean_code(coalesce(p_code, '')), '');
  v_path text := nullif(btrim(coalesce(p_receipt, '')), '');
  v_id uuid;
begin
  if v_uid is null or exists (select 1 from public.staff_members where user_id = v_uid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into pl from public.plans where id = p_plan and visible;
  if not found then raise exception 'invalid:plan' using errcode = '22023'; end if;
  if pl.includes_ai and not coalesce((select ai_enabled from public.platform_settings where id = 1), false) then
    raise exception 'invalid:plan' using errcode = '22023';
  end if;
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
  select * into pr from private.price_for2(v_uid, pl, coalesce(v_code, ''), false);
  insert into public.payment_requests (student_id, subscription_id, plan_id, method_id, method_name, amount, currency, code, reference, note, receipt_path)
  values (v_uid, sb.id, pl.id, m.id, m.name_ar, pr.amount, pl.currency, v_code, v_ref, v_note, v_path)
  returning id into v_id;
  return v_id;
end $$;

-- She withdraws a request that still waits.
create or replace function public.my_payment_request_withdraw(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.payment_requests set status = 'withdrawn', decided_at = now()
   where id = p_id and student_id = auth.uid() and status = 'pending';
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $$;

-- Approve: the same activation or renewal as the admin's plan activation (price, coupon, launch seat,
-- audit, subscription events). Only the owner and the manager (subscriptions.manage).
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
  -- the same choice as the group activation: an active subscription is renewed, any other is activated
  if sb.status = 'active' then
    perform private.require('subscriptions.renew');
    r := private.sub_with_plan2(v_actor, 'renew', sb.id, q.plan_id, coalesce(q.code, ''), v_note, false);
  else
    r := private.sub_with_plan2(v_actor, 'activate', sb.id, q.plan_id, coalesce(q.code, ''), v_note, false);
  end if;
  update public.payment_requests set status = 'approved', decided_by = v_actor, decided_at = now() where id = p_id;
  perform private.audit(v_actor, 'payment.approve', 'payment', p_id::text, null,
    jsonb_build_object('student_id', q.student_id, 'plan_id', q.plan_id, 'requested', q.amount, 'charged', r -> 'amount', 'method', q.method_name, 'reference', q.reference));
  return r;
end $$;

create or replace function public.admin_payment_reject(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  v_reason text := btrim(coalesce(p_reason, ''));
  q public.payment_requests;
begin
  if char_length(v_reason) not between 1 and 300 then raise exception 'invalid:reason' using errcode = '22023'; end if;
  select * into q from public.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if q.status <> 'pending' then raise exception 'state' using errcode = '55000'; end if;
  update public.payment_requests set status = 'rejected', reject_reason = v_reason, decided_by = v_actor, decided_at = now() where id = p_id;
  perform private.audit(v_actor, 'payment.reject', 'payment', p_id::text, null,
    jsonb_build_object('student_id', q.student_id, 'reason', v_reason));
end $$;

-- The receipt pictures older than a year (owner's decision): the app removes the objects, then marks them.
create or replace function public.admin_receipts_expired() returns table (id uuid, receipt_path text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('subscriptions.manage');
  return query select q.id, q.receipt_path from public.payment_requests q
    where q.receipt_path is not null and q.receipt_removed_at is null and q.status <> 'pending' and q.created_at < now() - interval '365 days'
    order by q.created_at limit 200;
end $$;

create or replace function public.admin_receipts_removed(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  v_n integer;
begin
  update public.payment_requests set receipt_removed_at = now()
   where id = any(coalesce(p_ids, '{}'::uuid[])) and receipt_removed_at is null and receipt_path is not null
     and status <> 'pending' and created_at < now() - interval '365 days';
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform private.audit(v_actor, 'payment.receipts_removed', 'payment', 'receipts', null, jsonb_build_object('count', v_n));
  end if;
  return v_n;
end $$;

revoke all on function public.admin_payment_method_save(uuid, text, text, text, text, text, text, boolean, integer),
  public.my_payment_request(uuid, uuid, text, text, text, text), public.my_payment_request_withdraw(uuid),
  public.admin_payment_approve(uuid, text), public.admin_payment_reject(uuid, text),
  public.admin_receipts_expired(), public.admin_receipts_removed(uuid[]) from public, anon;
grant execute on function public.admin_payment_method_save(uuid, text, text, text, text, text, text, boolean, integer),
  public.my_payment_request(uuid, uuid, text, text, text, text), public.my_payment_request_withdraw(uuid),
  public.admin_payment_approve(uuid, text), public.admin_payment_reject(uuid, text),
  public.admin_receipts_expired(), public.admin_receipts_removed(uuid[]) to authenticated;

-- ---------------------------------------------------------------- the receipt pictures

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- her own receipt: `{her id}/{uuid}.{ext}`
create or replace function private.receipt_own(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select auth.uid() is not null and p_name ~ ('^' || auth.uid()::text || '/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|pdf)$');
$$;
revoke all on function private.receipt_own(text) from public, anon;
grant execute on function private.receipt_own(text) to authenticated;

create policy receipt_objects_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (private.receipt_own(name) or private.has_perm('subscriptions.view')));
create policy receipt_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and private.receipt_own(name));
-- removing: her own picture of a request she never sent, or (owner/manager) a picture older than a year
create policy receipt_objects_delete on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (
    (private.receipt_own(name) and not exists (select 1 from public.payment_requests q where q.receipt_path = name))
    or (private.has_perm('subscriptions.manage') and exists (select 1 from public.payment_requests q
          where q.receipt_path = name and q.status <> 'pending' and q.created_at < now() - interval '365 days'))));

-- ---------------------------------------------------------------- push: the decision on her payment

create or replace function private.push_due(p_now timestamptz) returns table (student_id uuid, key text, kind text, title text, n integer, link text)
language sql stable security definer set search_path = public, pg_temp as $$
  with st as (
    select p.id, coalesce(ns.disabled, '{}'::text[]) as disabled,
           coalesce(ns.lecture_minutes, 15) as lecture_minutes, coalesce(ns.task_hours, 24) as task_hours,
           coalesce(ns.exam_days, '{7,3,1}'::smallint[]) as exam_days,
           private.access_state(p.id) in ('active', 'read_only') as readable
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
