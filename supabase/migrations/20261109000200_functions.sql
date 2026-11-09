-- =============================================================================
-- Phase 2 — account lifecycle and admin operations.
--
-- Every admin operation is ONE function: it checks the caller's permission
-- (private.require: active staff + AAL2 + key), validates, changes the data and
-- appends the audit entry in the same transaction — both happen or neither.
-- Error messages are stable codes the UI maps to i18n keys:
--   forbidden | mfa_required | not_found | invalid:<field> | duplicate:<field> | state
-- Behaviour mirrors the Phase 1E model (src/features/admin/model.ts) and the
-- approved 1E interpretation (2026-11-09):
--   activate a suspended subscription → resumes its remaining time if any, else a new period;
--   renew → from the later of now and the current end;
--   extend → adds days to the current end.
-- =============================================================================

create or replace function private.check_days(p integer, p_field text) returns void
language plpgsql immutable as $$
begin
  if p is null or p < 1 or p > 3650 then raise exception 'invalid:%', p_field using errcode = '22023'; end if;
end $$;

create or replace function private.clean_phone(p text) returns text
language plpgsql immutable as $$
declare v text;
begin
  if p is null then return null; end if;
  v := regexp_replace(p, '[\s-]', '', 'g');
  if v = '' then return null; end if;
  if left(v, 1) <> '+' then v := '+' || v; end if;
  if v !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'invalid:whatsapp' using errcode = '22023'; end if;
  return v;
end $$;

create or replace function private.clean_note(p text) returns text
language sql immutable as $$ select left(coalesce(trim(p), ''), 1000); $$;

-- ---------------------------------------------------------------- sign-up

-- Runs for every new auth user (self sign-up or staff invitation).
-- Self sign-up = pending account + pending subscription (D-03). Nothing else.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name  text := left(nullif(trim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), ''), 120);
  v_phone text;
begin
  begin
    v_phone := private.clean_phone(new.raw_user_meta_data ->> 'whatsapp');
  exception when others then
    v_phone := null;  -- an invalid optional number is dropped, never invented
  end;
  insert into public.profiles (id, display_name, email, whatsapp, status)
  values (new.id, coalesce(v_name, split_part(new.email, '@', 1)), lower(new.email), v_phone, 'pending');
  insert into public.subscriptions (student_id, status) values (new.id, 'pending');
  insert into public.student_preferences (user_id, language)
  values (new.id, case when new.raw_user_meta_data ->> 'language' = 'en' then 'en' else 'ar' end);
  perform private.audit(new.id, 'account.register', 'account', new.id::text, null,
    jsonb_build_object('email', lower(new.email), 'status', 'pending'));
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------- the student's own view

-- The only way a student reads their subscription: state and dates, never admin notes.
create or replace function public.my_account() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  pr public.profiles;
  sb public.subscriptions;
  st public.staff_members;
begin
  if auth.uid() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into pr from public.profiles where id = auth.uid();
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into sb from public.subscriptions where student_id = pr.id and status <> 'deactivated'
   order by created_at desc limit 1;
  select * into st from public.staff_members where user_id = pr.id and active;
  return jsonb_build_object(
    'id', pr.id,
    'display_name', pr.display_name,
    'email', pr.email,
    'whatsapp', pr.whatsapp,
    'account_status', pr.status,
    'access', private.access_state(pr.id),
    'expires_at', sb.expires_at,
    'read_only_until', case when sb.expires_at is not null then sb.expires_at + interval '72 hours' end,
    'staff_role', st.role,
    'aal2', private.is_aal2(),
    'permissions', case when st.user_id is not null then to_jsonb(private.perms_of(pr.id)) else '[]'::jsonb end
  );
end $$;

-- ---------------------------------------------------------------- shared subscription steps

create or replace function private.sub_event(
  p_sub uuid, p_action text, p_old timestamptz, p_new timestamptz, p_actor uuid, p_note text
) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.subscription_events (subscription_id, action, old_expires_at, new_expires_at, actor_id, note)
  values (p_sub, p_action, p_old, p_new, p_actor, private.clean_note(p_note));
$$;

create or replace function private.load_sub(p_id uuid) returns public.subscriptions
language plpgsql security definer set search_path = public, pg_temp as $$
declare sb public.subscriptions;
begin
  select * into sb from public.subscriptions where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  return sb;
end $$;

-- Activation logic shared by the RPC and staff-created accounts.
create or replace function private.do_activate(p_actor uuid, p_sub uuid, p_days integer, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  sb public.subscriptions := private.load_sub(p_sub);
  v_resume boolean;
  v_exp timestamptz;
begin
  perform private.check_days(p_days, 'durationDays');
  if sb.status not in ('pending','suspended') then raise exception 'state' using errcode = '55000'; end if;
  v_resume := sb.status = 'suspended' and sb.expires_at is not null and sb.expires_at > now();
  v_exp := case when v_resume then sb.expires_at else now() + make_interval(days => p_days) end;
  update public.subscriptions
     set status = 'active',
         starts_at = case when v_resume then starts_at else now() end,
         expires_at = v_exp,
         duration_days = case when v_resume then duration_days else p_days end,
         managed_by = p_actor, updated_at = now()
   where id = sb.id;
  update public.profiles set status = 'active' where id = sb.student_id and status = 'pending';
  perform private.sub_event(sb.id, 'activate', sb.expires_at, v_exp, p_actor, p_note);
  perform private.audit(p_actor, 'sub.activate', 'subscription', sb.id::text,
    jsonb_build_object('status', sb.status, 'expires_at', sb.expires_at),
    jsonb_build_object('status', 'active', 'expires_at', v_exp));
  return jsonb_build_object('id', sb.id, 'status', 'active', 'expires_at', v_exp);
end $$;

-- ---------------------------------------------------------------- admin: accounts

-- Opening a student card is logged as "admin access" (Phase 0 §5.3). Card only.
create or replace function public.admin_open_student(p_student uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('users.view');
  pr public.profiles;
  v_sub jsonb;
begin
  select * into pr from public.profiles where id = p_student;
  if not found or exists (select 1 from public.staff_members where user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if private.has_perm('subscriptions.view') then
    select to_jsonb(s) - 'admin_notes' || jsonb_build_object('admin_notes', s.admin_notes)
      into v_sub
      from public.subscriptions s where s.student_id = pr.id and s.status <> 'deactivated'
      order by created_at desc limit 1;
  end if;
  perform private.audit(v_actor, 'student.open', 'student', pr.id::text, null, null);
  return jsonb_build_object(
    'id', pr.id, 'display_name', pr.display_name, 'email', pr.email, 'whatsapp', pr.whatsapp,
    'status', pr.status, 'suspension_reason', pr.suspension_reason,
    'created_at', pr.created_at, 'created_by', pr.created_by, 'responsible', pr.responsible,
    'access', private.access_state(pr.id),
    'subscription', v_sub);
end $$;

create or replace function public.admin_suspend_student(p_student uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('users.suspend');
  pr public.profiles;
  v_reason text := nullif(left(trim(coalesce(p_reason, '')), 300), '');
begin
  select * into pr from public.profiles where id = p_student for update;
  if not found or exists (select 1 from public.staff_members where user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if pr.status = 'suspended' then raise exception 'state' using errcode = '55000'; end if;
  update public.profiles set status = 'suspended', suspension_reason = v_reason where id = pr.id;
  perform private.audit(v_actor, 'student.suspend', 'student', pr.id::text,
    jsonb_build_object('status', pr.status), jsonb_build_object('status', 'suspended', 'reason', v_reason));
end $$;

create or replace function public.admin_reactivate_student(p_student uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('users.suspend');
  pr public.profiles;
begin
  select * into pr from public.profiles where id = p_student for update;
  if not found or exists (select 1 from public.staff_members where user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if pr.status = 'active' then raise exception 'state' using errcode = '55000'; end if;
  update public.profiles set status = 'active', suspension_reason = null where id = pr.id;
  perform private.audit(v_actor, 'student.reactivate', 'student', pr.id::text,
    jsonb_build_object('status', pr.status), jsonb_build_object('status', 'active'));
end $$;

create or replace function public.admin_set_responsible(p_student uuid, p_staff uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('users.create');
  pr public.profiles;
begin
  select * into pr from public.profiles where id = p_student for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_staff is not null and not exists (select 1 from public.staff_members where user_id = p_staff and active) then
    raise exception 'invalid:staffId' using errcode = '22023';
  end if;
  update public.profiles set responsible = p_staff where id = pr.id;
  perform private.audit(v_actor, 'student.responsible', 'student', pr.id::text,
    jsonb_build_object('responsible', pr.responsible), jsonb_build_object('responsible', p_staff));
end $$;

-- ---------------------------------------------------------------- admin: subscriptions

create or replace function public.admin_sub_create(p_student uuid, p_days integer, p_note text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  v_id uuid;
begin
  perform private.check_days(p_days, 'durationDays');
  if not exists (select 1 from public.profiles where id = p_student) then raise exception 'not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.subscriptions where student_id = p_student and status <> 'deactivated') then
    raise exception 'state' using errcode = '55000';
  end if;
  insert into public.subscriptions (student_id, status, duration_days, managed_by, admin_notes)
  values (p_student, 'pending', p_days, v_actor, private.clean_note(p_note)) returning id into v_id;
  perform private.sub_event(v_id, 'create', null, null, v_actor, p_note);
  perform private.audit(v_actor, 'sub.create', 'subscription', v_id::text, null,
    jsonb_build_object('status', 'pending', 'duration_days', p_days));
  return v_id;
end $$;

create or replace function public.admin_sub_activate(p_sub uuid, p_days integer, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return private.do_activate(private.require('subscriptions.manage'), p_sub, p_days, p_note);
end $$;

create or replace function public.admin_sub_renew(p_sub uuid, p_days integer, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.renew');
  sb public.subscriptions := private.load_sub(p_sub);
  v_base timestamptz;
  v_exp timestamptz;
begin
  perform private.check_days(p_days, 'durationDays');
  if sb.status <> 'active' then raise exception 'state' using errcode = '55000'; end if;
  -- From the later of now and the current end; renewal restores full access immediately (D-04).
  v_base := greatest(now(), coalesce(sb.expires_at, now()));
  v_exp := v_base + make_interval(days => p_days);
  update public.subscriptions set starts_at = v_base, expires_at = v_exp, duration_days = p_days,
         managed_by = v_actor, updated_at = now() where id = sb.id;
  perform private.sub_event(sb.id, 'renew', sb.expires_at, v_exp, v_actor, p_note);
  perform private.audit(v_actor, 'sub.renew', 'subscription', sb.id::text,
    jsonb_build_object('expires_at', sb.expires_at), jsonb_build_object('expires_at', v_exp, 'duration_days', p_days));
  return jsonb_build_object('id', sb.id, 'expires_at', v_exp);
end $$;

create or replace function public.admin_sub_extend(p_sub uuid, p_days integer, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.renew');
  sb public.subscriptions := private.load_sub(p_sub);
  v_exp timestamptz;
begin
  perform private.check_days(p_days, 'days');
  if sb.status <> 'active' or sb.expires_at is null then raise exception 'state' using errcode = '55000'; end if;
  v_exp := sb.expires_at + make_interval(days => p_days);
  update public.subscriptions set expires_at = v_exp, managed_by = v_actor, updated_at = now() where id = sb.id;
  perform private.sub_event(sb.id, 'extend', sb.expires_at, v_exp, v_actor, p_note);
  perform private.audit(v_actor, 'sub.extend', 'subscription', sb.id::text,
    jsonb_build_object('expires_at', sb.expires_at), jsonb_build_object('expires_at', v_exp, 'days', p_days));
  return jsonb_build_object('id', sb.id, 'expires_at', v_exp);
end $$;

create or replace function public.admin_sub_suspend(p_sub uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  sb public.subscriptions := private.load_sub(p_sub);
begin
  if sb.status not in ('active','pending') then raise exception 'state' using errcode = '55000'; end if;
  update public.subscriptions set status = 'suspended', managed_by = v_actor, updated_at = now() where id = sb.id;
  perform private.sub_event(sb.id, 'suspend', sb.expires_at, sb.expires_at, v_actor, p_note);
  perform private.audit(v_actor, 'sub.suspend', 'subscription', sb.id::text,
    jsonb_build_object('status', sb.status), jsonb_build_object('status', 'suspended'));
end $$;

create or replace function public.admin_sub_deactivate(p_sub uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  sb public.subscriptions := private.load_sub(p_sub);
begin
  if sb.status = 'deactivated' then raise exception 'state' using errcode = '55000'; end if;
  update public.subscriptions set status = 'deactivated', managed_by = v_actor, updated_at = now() where id = sb.id;
  perform private.sub_event(sb.id, 'deactivate', sb.expires_at, sb.expires_at, v_actor, p_note);
  perform private.audit(v_actor, 'sub.deactivate', 'subscription', sb.id::text,
    jsonb_build_object('status', sb.status), jsonb_build_object('status', 'deactivated'));
end $$;

create or replace function public.admin_sub_note(p_sub uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  sb public.subscriptions := private.load_sub(p_sub);
  v_note text := private.clean_note(p_note);
begin
  update public.subscriptions set admin_notes = v_note, updated_at = now() where id = sb.id;
  perform private.sub_event(sb.id, 'note', sb.expires_at, sb.expires_at, v_actor, v_note);
  perform private.audit(v_actor, 'sub.note', 'subscription', sb.id::text,
    jsonb_build_object('admin_notes', nullif(sb.admin_notes, '')), jsonb_build_object('admin_notes', nullif(v_note, '')));
end $$;

-- ---------------------------------------------------------------- admin: staff (owner only)

create or replace function public.admin_staff_permissions(p_staff uuid, p_grants text[], p_denies text[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('staff.manage');
  st public.staff_members;
  v_allowed text[];
  v_bad text;
  v_old_g text; v_old_d text;
  v_g text[]; v_d text[];
begin
  select * into st from public.staff_members where user_id = p_staff for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if st.role = 'owner' then raise exception 'state' using errcode = '55000'; end if;
  v_allowed := private.role_defaults(st.role) || private.role_grantable(st.role);
  select k into v_bad from unnest(coalesce(p_grants, '{}') || coalesce(p_denies, '{}')) k
   where k <> all(v_allowed) or k = any(private.owner_only()) or k = any(private.pending_perms()) limit 1;
  if v_bad is not null then raise exception 'invalid:%', v_bad using errcode = '22023'; end if;
  if exists (select 1 from unnest(coalesce(p_grants, '{}')) g where g = any(coalesce(p_denies, '{}'))) then
    raise exception 'invalid:conflict' using errcode = '22023';
  end if;
  -- Store only meaningful rows: grants beyond the defaults, denies of defaults.
  v_g := array(select distinct g from unnest(coalesce(p_grants, '{}')) g where g <> all(private.role_defaults(st.role)) order by 1);
  v_d := array(select distinct d from unnest(coalesce(p_denies, '{}')) d where d = any(private.role_defaults(st.role)) order by 1);
  select string_agg(perm, ',' order by perm) filter (where kind = 'grant'),
         string_agg(perm, ',' order by perm) filter (where kind = 'deny')
    into v_old_g, v_old_d from public.staff_permissions where user_id = st.user_id;
  delete from public.staff_permissions where user_id = st.user_id;
  insert into public.staff_permissions (user_id, perm, kind)
    select st.user_id, g, 'grant' from unnest(v_g) g
    union all select st.user_id, d, 'deny' from unnest(v_d) d;
  perform private.audit(v_actor, 'staff.permissions', 'staff', st.user_id::text,
    jsonb_build_object('grants', v_old_g, 'denies', v_old_d),
    jsonb_build_object('grants', array_to_string(v_g, ','), 'denies', array_to_string(v_d, ',')));
end $$;

create or replace function public.admin_staff_active(p_staff uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('staff.manage');
  st public.staff_members;
begin
  select * into st from public.staff_members where user_id = p_staff for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if st.role = 'owner' or st.user_id = v_actor or st.active = p_active then raise exception 'state' using errcode = '55000'; end if;
  update public.staff_members set active = p_active where user_id = st.user_id;
  perform private.audit(v_actor, case when p_active then 'staff.activate' else 'staff.deactivate' end, 'staff',
    st.user_id::text, jsonb_build_object('active', st.active), jsonb_build_object('active', p_active));
end $$;

create or replace function public.admin_settings_update(p_platform_name text, p_reminder_days integer[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('settings.manage');
  old public.platform_settings;
  v_name text := nullif(trim(coalesce(p_platform_name, '')), '');
  v_days integer[];
begin
  if v_name is not null and char_length(v_name) > 60 then raise exception 'invalid:platformName' using errcode = '22023'; end if;
  v_days := array(select distinct d from unnest(coalesce(p_reminder_days, '{}')) d order by d desc);
  if cardinality(v_days) = 0 or cardinality(v_days) > 5
     or exists (select 1 from unnest(v_days) d where d is null or d < 1 or d > 30) then
    raise exception 'invalid:reminderDays' using errcode = '22023';
  end if;
  select * into old from public.platform_settings where id = 1 for update;
  update public.platform_settings set platform_name = v_name, reminder_days = v_days,
         updated_at = now(), updated_by = v_actor where id = 1;
  perform private.audit(v_actor, 'settings.update', 'settings', 'platform',
    jsonb_build_object('platform_name', old.platform_name, 'reminder_days', array_to_string(old.reminder_days, ',')),
    jsonb_build_object('platform_name', v_name, 'reminder_days', array_to_string(v_days, ',')));
end $$;

-- Lets the server check a permission (with the caller's own session) before it
-- uses the service key for an auth-admin step (invitations, MFA reset).
create or replace function public.admin_assert(p_perm text) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require(p_perm);
end $$;

-- ---------------------------------------------------------------- server-only (service_role)

-- Called by the server after it invited a student by e-mail (D-03 attribution, §32).
create or replace function public.svc_register_student(
  p_actor uuid, p_user uuid, p_name text, p_whatsapp text, p_responsible uuid, p_activate_days integer
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_perms text[] := private.perms_of(p_actor);
  v_name text := left(nullif(trim(coalesce(p_name, '')), ''), 120);
  v_phone text := private.clean_phone(p_whatsapp);
  pr public.profiles;
  v_sub uuid;
begin
  if not ('users.create' = any(v_perms)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_activate_days is not null and not ('subscriptions.manage' = any(v_perms)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_name is null then raise exception 'invalid:name' using errcode = '22023'; end if;
  select * into pr from public.profiles where id = p_user for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if pr.created_by is not null then raise exception 'state' using errcode = '55000'; end if;
  if p_responsible is not null and not exists (select 1 from public.staff_members where user_id = p_responsible and active) then
    raise exception 'invalid:responsible' using errcode = '22023';
  end if;
  update public.profiles set display_name = v_name, whatsapp = v_phone, created_by = p_actor,
         responsible = p_responsible where id = pr.id;
  perform private.audit(p_actor, 'student.create', 'student', pr.id::text, null,
    jsonb_build_object('name', v_name, 'email', pr.email, 'status', 'pending'));
  select id into v_sub from public.subscriptions where student_id = pr.id and status <> 'deactivated';
  update public.subscriptions set managed_by = p_actor where id = v_sub;
  perform private.sub_event(v_sub, 'create', null, null, p_actor, '');
  if p_activate_days is not null then
    perform private.do_activate(p_actor, v_sub, p_activate_days, '');
  end if;
  return jsonb_build_object('id', pr.id, 'subscription_id', v_sub);
end $$;

-- Called by the server after it invited a staff member (owner only).
create or replace function public.svc_register_staff(p_actor uuid, p_user uuid, p_name text, p_role text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name text := left(nullif(trim(coalesce(p_name, '')), ''), 120);
  pr public.profiles;
begin
  if not ('staff.manage' = any(private.perms_of(p_actor))) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_role not in ('admin','supervisor') then raise exception 'invalid:role' using errcode = '22023'; end if;
  if v_name is null then raise exception 'invalid:name' using errcode = '22023'; end if;
  select * into pr from public.profiles where id = p_user for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.staff_members where user_id = p_user) then raise exception 'duplicate:email' using errcode = '23505'; end if;
  update public.profiles set display_name = v_name, created_by = p_actor, status = 'active' where id = pr.id;
  insert into public.staff_members (user_id, role, created_by) values (pr.id, p_role, p_actor);
  -- A staff account is not a student: its empty pending subscription is closed, not deleted.
  update public.subscriptions set status = 'deactivated', admin_notes = 'staff account', updated_at = now()
   where student_id = pr.id and status = 'pending';
  perform private.audit(p_actor, 'staff.create', 'staff', pr.id::text, null,
    jsonb_build_object('name', v_name, 'email', pr.email, 'role', p_role));
end $$;

-- Records an auth-admin step the server performed with the service key.
create or replace function public.svc_audit(p_actor uuid, p_action text, p_kind text, p_target text, p_after jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_action not in ('staff.mfa_reset','student.invite_resent') then raise exception 'invalid:action' using errcode = '22023'; end if;
  perform private.audit(p_actor, p_action, p_kind, p_target, null, p_after);
end $$;

-- ---------------------------------------------------------------- owner bootstrap (P2-6)

-- Run ONCE from the SQL editor after the owner signed up normally:
--   select private.bootstrap_owner('owner@example.com');
-- Refuses if an owner already exists. Not callable through the API.
create or replace function private.bootstrap_owner(p_email text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare pr public.profiles;
begin
  if exists (select 1 from public.staff_members where role = 'owner') then
    raise exception 'owner already exists' using errcode = '55000';
  end if;
  select * into pr from public.profiles where lower(email) = lower(trim(p_email));
  if not found then raise exception 'no account with this e-mail: sign up first' using errcode = 'P0002'; end if;
  update public.profiles set status = 'active' where id = pr.id;
  insert into public.staff_members (user_id, role) values (pr.id, 'owner');
  update public.subscriptions set status = 'deactivated', admin_notes = 'staff account', updated_at = now()
   where student_id = pr.id and status = 'pending';
  perform private.audit(pr.id, 'owner.bootstrap', 'staff', pr.id::text, null,
    jsonb_build_object('email', pr.email, 'role', 'owner'));
  return pr.id;
end $$;

-- ---------------------------------------------------------------- function privileges

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.can_read_content(), private.can_write_content(), private.has_perm(text),
  private.is_staff_session(), private.is_aal2() to authenticated;

revoke all on function
  public.my_account(),
  public.admin_open_student(uuid), public.admin_suspend_student(uuid, text), public.admin_reactivate_student(uuid),
  public.admin_set_responsible(uuid, uuid),
  public.admin_sub_create(uuid, integer, text), public.admin_sub_activate(uuid, integer, text),
  public.admin_sub_renew(uuid, integer, text), public.admin_sub_extend(uuid, integer, text),
  public.admin_sub_suspend(uuid, text), public.admin_sub_deactivate(uuid, text), public.admin_sub_note(uuid, text),
  public.admin_staff_permissions(uuid, text[], text[]), public.admin_staff_active(uuid, boolean),
  public.admin_settings_update(text, integer[]), public.admin_assert(text),
  public.svc_register_student(uuid, uuid, text, text, uuid, integer), public.svc_register_staff(uuid, uuid, text, text),
  public.svc_audit(uuid, text, text, text, jsonb)
from public, anon;

grant execute on function
  public.my_account(),
  public.admin_open_student(uuid), public.admin_suspend_student(uuid, text), public.admin_reactivate_student(uuid),
  public.admin_set_responsible(uuid, uuid),
  public.admin_sub_create(uuid, integer, text), public.admin_sub_activate(uuid, integer, text),
  public.admin_sub_renew(uuid, integer, text), public.admin_sub_extend(uuid, integer, text),
  public.admin_sub_suspend(uuid, text), public.admin_sub_deactivate(uuid, text), public.admin_sub_note(uuid, text),
  public.admin_staff_permissions(uuid, text[], text[]), public.admin_staff_active(uuid, boolean),
  public.admin_settings_update(text, integer[]), public.admin_assert(text)
to authenticated;

revoke execute on function
  public.svc_register_student(uuid, uuid, text, text, uuid, integer), public.svc_register_staff(uuid, uuid, text, text),
  public.svc_audit(uuid, text, text, text, jsonb)
from authenticated;
grant execute on function
  public.svc_register_student(uuid, uuid, text, text, uuid, integer), public.svc_register_staff(uuid, uuid, text, text),
  public.svc_audit(uuid, text, text, text, jsonb)
to service_role;
