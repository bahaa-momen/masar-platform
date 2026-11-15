-- =============================================================================
-- Phase 10D — the operations dashboard (Q-85 b) and the owner's exceptional access (D-05).
--
-- D-05 (approved 2026-11-15 19:40, the fixed rule amended by the owner): supervisors and admins never see any
-- academic content; the OWNER ALONE may open a student's academic content, read only, with a written reason,
-- without the student's consent and without a notice to her for each opening; every opening and every read
-- goes to the audit log, which nobody can change or delete (append-only, even for the owner).
--   * No row policy of any academic table changes: the owner reads through owner_student_content(), a
--     function that checks an open access window (one hour, opened with a reason and two-step) and writes
--     the audit line in the same transaction.
--   * "Academic content" = every public table with an `owner` column (the fixed pattern, P-17), so a table
--     added later is covered without a change here.
-- Q-85 b: a daily counter per feature with no name, no id and no content (feature_usage_daily).
--
-- N-2: production (older code) reads and writes this same database — ADDITIVE ONLY.
-- =============================================================================

alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library','announcement','tip','verse','ticket','feedback','access'));

-- ---------------------------------------------------------------- D-05 access windows

create table public.exceptional_access (
  id         uuid primary key default gen_random_uuid(),
  opened_by  uuid not null references public.staff_members (user_id) on delete restrict,
  student_id uuid not null references public.profiles (id) on delete restrict,
  reason     text not null check (char_length(reason) between 10 and 1000),
  opened_at  timestamptz not null default now(),
  expires_at timestamptz not null,
  closed_at  timestamptz null,
  check (expires_at > opened_at and expires_at <= opened_at + interval '1 hour')
);
create index exceptional_access_student on public.exceptional_access (student_id, opened_at desc);

-- A window is never deleted, and only its closing time can be set (once).
create or replace function private.exceptional_access_guard() returns trigger
language plpgsql as $$
begin
  if tg_op <> 'UPDATE' then raise exception 'exceptional_access is append-only' using errcode = '42501'; end if;
  if new.id <> old.id or new.opened_by <> old.opened_by or new.student_id <> old.student_id or new.reason <> old.reason
     or new.opened_at <> old.opened_at or new.expires_at <> old.expires_at or old.closed_at is not null then
    raise exception 'exceptional_access is append-only' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger exceptional_access_guard before update or delete on public.exceptional_access
  for each row execute function private.exceptional_access_guard();
create trigger exceptional_access_no_truncate before truncate on public.exceptional_access
  for each statement execute function private.audit_is_append_only();

alter table public.exceptional_access enable row level security;
revoke all on public.exceptional_access from anon, authenticated, public;
grant select on public.exceptional_access to authenticated;
-- Only the owner (two-step) sees the windows; everyone else sees nothing.
create policy exceptional_access_read on public.exceptional_access for select to authenticated
  using (private.has_perm('audit.view') and exists (select 1 from public.staff_members s where s.user_id = auth.uid() and s.role = 'owner' and s.active));

-- The owner, active, with two-step — nobody else, whatever their permissions (D-05: never granted).
create or replace function private.require_owner() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v uuid := private.require('audit.view');
begin
  if not exists (select 1 from public.staff_members s where s.user_id = v and s.role = 'owner' and s.active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v;
end $$;
revoke all on function private.require_owner() from public, anon;
grant execute on function private.require_owner() to authenticated;

-- The academic tables (the fixed pattern): every public table with an `owner` column.
create or replace function private.academic_tables() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(c.table_name::text order by c.table_name), array[]::text[])
    from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
   where c.table_schema = 'public' and c.column_name = 'owner' and t.table_type = 'BASE TABLE';
$$;

create or replace function public.owner_access_open(p_student uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_owner uuid := private.require_owner();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_id uuid;
  v_exp timestamptz := now() + interval '1 hour';
begin
  if not exists (select 1 from public.profiles p where p.id = p_student) or exists (select 1 from public.staff_members s where s.user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if char_length(v_reason) < 10 then raise exception 'invalid:reason' using errcode = '22023'; end if;
  if char_length(v_reason) > 1000 then raise exception 'invalid:reason' using errcode = '22023'; end if;
  -- one open window per student at a time
  update public.exceptional_access set closed_at = now()
   where student_id = p_student and opened_by = v_owner and closed_at is null and expires_at > now();
  insert into public.exceptional_access (opened_by, student_id, reason, expires_at) values (v_owner, p_student, v_reason, v_exp) returning id into v_id;
  perform private.audit(v_owner, 'access.open', 'access', p_student::text, null,
    jsonb_build_object('window', v_id, 'reason', v_reason, 'expires_at', v_exp));
  return jsonb_build_object('id', v_id, 'expires_at', v_exp, 'tables', to_jsonb(private.academic_tables()));
end $$;

create or replace function public.owner_access_close(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_owner uuid := private.require_owner();
  w public.exceptional_access;
begin
  select * into w from public.exceptional_access where id = p_id and opened_by = v_owner;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if w.closed_at is not null or w.expires_at <= now() then raise exception 'state' using errcode = '22023'; end if;
  update public.exceptional_access set closed_at = now() where id = p_id;
  perform private.audit(v_owner, 'access.close', 'access', w.student_id::text, null, jsonb_build_object('window', p_id));
end $$;

-- Read only: the rows of one academic table of that student, at most 500 (newest first where possible).
create or replace function public.owner_student_content(p_window uuid, p_table text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_owner uuid := private.require_owner();
  w public.exceptional_access;
  v_rows jsonb;
  v_n integer;
  v_order text;
begin
  select * into w from public.exceptional_access where id = p_window and opened_by = v_owner;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if w.closed_at is not null or w.expires_at <= now() then raise exception 'state:expired' using errcode = '22023'; end if;
  if p_table is null or not (p_table = any(private.academic_tables())) then raise exception 'invalid:table' using errcode = '22023'; end if;
  v_order := case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_table and column_name = 'created_at')
                  then 'order by r.created_at desc' else '' end;
  execute format('select coalesce(jsonb_agg(to_jsonb(r)), ''[]''::jsonb), count(*) from (select * from public.%I r where r.owner = $1 %s limit 500) r', p_table, v_order)
    into v_rows, v_n using w.student_id;
  perform private.audit(v_owner, 'access.read', 'access', w.student_id::text, null,
    jsonb_build_object('window', p_window, 'table', p_table, 'rows', v_n));
  return jsonb_build_object('table', p_table, 'rows', v_rows, 'count', v_n);
end $$;

revoke all on function public.owner_access_open(uuid, text), public.owner_access_close(uuid), public.owner_student_content(uuid, text) from public, anon;
grant execute on function public.owner_access_open(uuid, text), public.owner_access_close(uuid), public.owner_student_content(uuid, text) to authenticated;
revoke all on function private.academic_tables() from public, anon, authenticated;

-- ---------------------------------------------------------------- Q-85 b: anonymous daily counter

create table public.feature_usage_daily (
  day     date not null,
  feature text not null check (feature ~ '^[a-z-]{2,30}$'),
  opens   integer not null default 0 check (opens >= 0),
  primary key (day, feature)
);
alter table public.feature_usage_daily enable row level security;
revoke all on public.feature_usage_daily from anon, authenticated, public;
-- No row is readable directly; the totals come from admin_ops_summary() (reports.view).

-- A student opened a section: +1 for that section today (Gaza time). No name, no id, no content.
create or replace function public.usage_ping(p_feature text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or exists (select 1 from public.staff_members where user_id = auth.uid()) then return; end if;
  if coalesce(p_feature, '') not in ('today','home','calendar','notifications','study','courses','lectures','library','review','assistant',
      'planning','timetable','tasks','exams','planner','focus','performance','progress','grades','mine','space','settings','subscription','support') then
    raise exception 'invalid:feature' using errcode = '22023';
  end if;
  insert into public.feature_usage_daily (day, feature, opens) values ((now() at time zone 'Asia/Hebron')::date, p_feature, 1)
  on conflict (day, feature) do update set opens = public.feature_usage_daily.opens + 1;
end $$;
revoke all on function public.usage_ping(text) from public, anon;
grant execute on function public.usage_ping(text) to authenticated;

-- ---------------------------------------------------------------- the operations dashboard (numbers only)

create or replace function public.admin_ops_summary() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('reports.view');
  v_today date := (now() at time zone 'Asia/Hebron')::date;
  r jsonb;
begin
  perform public.support_sweep();
  select jsonb_build_object(
    'students', (select jsonb_build_object(
        'total', count(*),
        'new7', count(*) filter (where p.created_at > now() - interval '7 days'),
        'new30', count(*) filter (where p.created_at > now() - interval '30 days'),
        'states', coalesce((select jsonb_object_agg(st, n) from (
            select private.access_state(p2.id) st, count(*) n from public.profiles p2
             where not exists (select 1 from public.staff_members s where s.user_id = p2.id) group by 1) x), '{}'::jsonb))
      from public.profiles p where not exists (select 1 from public.staff_members s where s.user_id = p.id)),
    'expiring7', (select count(*) from public.subscriptions sb where sb.status = 'active' and sb.expires_at between now() and now() + interval '7 days'
                   and not exists (select 1 from public.staff_members s where s.user_id = sb.student_id)),
    'tickets', (select jsonb_build_object(
        'open', count(*) filter (where t.status = 'open'),
        'pending', count(*) filter (where t.status = 'pending'),
        'resolved', count(*) filter (where t.status = 'resolved'),
        'unassigned', count(*) filter (where t.status in ('open','pending') and t.assigned_to is null),
        'oldestOpenHours', coalesce(floor(extract(epoch from now() - min(t.updated_at) filter (where t.status = 'open')) / 3600), 0),
        'new7', count(*) filter (where t.created_at > now() - interval '7 days'))
      from public.support_tickets t),
    'feedback', (select jsonb_build_object(
        'new', count(*) filter (where f.status = 'new'),
        'avgRating30', round(avg(f.rating) filter (where f.type = 'rating' and f.created_at > now() - interval '30 days'), 1),
        'ratings30', count(*) filter (where f.type = 'rating' and f.created_at > now() - interval '30 days'))
      from public.feedback f),
    'storageBytes', (select coalesce(sum(fl.size_bytes), 0) from public.files fl where fl.status = 'ready'),
    'usage7', coalesce((select jsonb_object_agg(feature, n) from (
        select u.feature, sum(u.opens) n from public.feature_usage_daily u where u.day > v_today - 7 group by 1) x), '{}'::jsonb),
    'usage30', coalesce((select jsonb_object_agg(feature, n) from (
        select u.feature, sum(u.opens) n from public.feature_usage_daily u where u.day > v_today - 30 group by 1) x), '{}'::jsonb),
    'staff', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.user_id, 'role', s.role, 'active', s.active, 'available', s.available,
        'students', (select count(*) from public.profiles p where p.responsible = s.user_id),
        'expiring7', (select count(*) from public.profiles p join public.subscriptions sb on sb.student_id = p.id
                       where p.responsible = s.user_id and sb.status = 'active' and sb.expires_at between now() and now() + interval '7 days'),
        'tickets', (select count(*) from public.support_tickets t where t.assigned_to = s.user_id and t.status in ('open','pending')))
        order by s.role, s.created_at) from public.staff_members s), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke all on function public.admin_ops_summary() from public, anon;
grant execute on function public.admin_ops_summary() to authenticated;

-- ---------------------------------------------------------------- C-7: the assistant consent text now says D-05
-- The consent text (product/student/assistant) mentions the owner's exceptional access in general (D-05), so the
-- version goes up and every student is asked again before her next use. Nothing else changes.
create or replace function private.ai_consent_version() returns smallint
language sql immutable set search_path = '' as $$ select 2::smallint $$;
