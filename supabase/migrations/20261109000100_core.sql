-- =============================================================================
-- Phase 2 — core schema: accounts, staff, permissions, subscriptions, audit.
--
-- Security model (Phase 0 §4.3, D-09, §5.3):
--   * Every table has RLS on and is closed by default; access only through the
--     policies below or through SECURITY DEFINER functions that check the
--     caller's permission themselves and write the audit entry in the same
--     transaction.
--   * No policy lets staff read a student's private tables (preferences now,
--     academic tables from Phase 3A). Staff see the account card only.
--   * Staff power requires an AAL2 session (password + TOTP), D-09.
--   * Nothing is deleted because a subscription ends (D-04). Accounts reference
--     auth.users with ON DELETE RESTRICT so no cascade can wipe a student.
--   * audit_log is append-only for everyone, including the owner.
-- =============================================================================

create extension if not exists pgcrypto;

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------- permissions

-- Permission keys: same list as src/features/admin/model.ts (Phase 1E).
create or replace function private.perm_catalog() returns text[]
language sql immutable as $$
  select array[
    'reports.view',
    'users.view','users.create','users.suspend','users.delete',
    'subscriptions.view','subscriptions.manage','subscriptions.renew',
    'tickets.view','tickets.reply','tickets.assign',
    'feedback.view','feedback.manage',
    'contact.manage','contact.own',
    'staff.manage','audit.view','settings.manage',
    'access.exceptional'
  ]::text[];
$$;

-- Owner-only keys: never grantable to anyone else (Phase 0 §2.3).
create or replace function private.owner_only() returns text[]
language sql immutable as $$
  select array['users.delete','staff.manage','audit.view','settings.manage']::text[];
$$;

-- D-05 is pending: nobody, including the owner, holds exceptional access.
create or replace function private.pending_perms() returns text[]
language sql immutable as $$ select array['access.exceptional']::text[]; $$;

create or replace function private.role_defaults(p_role text) returns text[]
language sql immutable as $$
  select case p_role
    when 'owner' then array(select k from unnest(private.perm_catalog()) k where k <> all(private.pending_perms()))
    when 'admin' then array[
      'reports.view','users.view','users.create','users.suspend',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage','contact.own']::text[]
    when 'supervisor' then array['contact.own']::text[]
    else array[]::text[]
  end;
$$;

-- What the owner may grant (on top of the defaults) per role.
create or replace function private.role_grantable(p_role text) returns text[]
language sql immutable as $$
  select case p_role
    when 'admin' then array[
      'reports.view','users.view','users.create','users.suspend',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage','contact.manage']::text[]
    when 'supervisor' then array[
      'reports.view','users.view','users.create','users.suspend',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage']::text[]
    else array[]::text[]
  end;
$$;

-- ---------------------------------------------------------------- tables

create table public.profiles (
  id                uuid primary key references auth.users (id) on delete restrict,
  display_name      text not null check (char_length(display_name) between 1 and 120),
  email             text not null,
  whatsapp          text null check (whatsapp is null or whatsapp ~ '^\+[1-9][0-9]{7,14}$'),
  status            text not null default 'pending' check (status in ('pending','active','suspended')),
  suspension_reason text null check (suspension_reason is null or char_length(suspension_reason) <= 300),
  created_at        timestamptz not null default now(),
  -- NULL = self-registered (D-03); otherwise the staff member who created it (§32).
  created_by        uuid null references auth.users (id) on delete restrict,
  responsible       uuid null references auth.users (id) on delete restrict
);
create unique index profiles_email_key on public.profiles (lower(email));

create table public.staff_members (
  user_id    uuid primary key references public.profiles (id) on delete restrict,
  role       text not null check (role in ('owner','admin','supervisor')),
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid null references auth.users (id) on delete restrict
);
-- Exactly one owner at most.
create unique index staff_single_owner on public.staff_members ((true)) where role = 'owner';

create table public.staff_permissions (
  user_id uuid not null references public.staff_members (user_id) on delete restrict,
  perm    text not null,
  kind    text not null check (kind in ('grant','deny')),
  primary key (user_id, perm)
);

create table public.subscriptions (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null references public.profiles (id) on delete restrict,
  status        text not null default 'pending' check (status in ('pending','active','suspended','deactivated')),
  starts_at     timestamptz null,
  expires_at    timestamptz null,
  duration_days integer not null default 30 check (duration_days between 1 and 3650),
  managed_by    uuid null references auth.users (id) on delete restrict,
  admin_notes   text not null default '' check (char_length(admin_notes) <= 1000),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (status <> 'active' or expires_at is not null)
);
-- One live subscription per student; deactivated ones stay as history.
create unique index subscriptions_one_live on public.subscriptions (student_id) where status <> 'deactivated';

create table public.subscription_events (
  id              bigint generated always as identity primary key,
  subscription_id uuid not null references public.subscriptions (id) on delete restrict,
  action          text not null check (action in ('create','activate','renew','extend','suspend','deactivate','note')),
  old_expires_at  timestamptz null,
  new_expires_at  timestamptz null,
  actor_id        uuid null references auth.users (id) on delete restrict,
  note            text not null default '' check (char_length(note) <= 1000),
  at              timestamptz not null default now()
);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_id    uuid null,
  action      text not null,
  target_kind text not null check (target_kind in ('student','subscription','staff','settings','account')),
  target_id   text not null,
  before      jsonb null,
  after       jsonb null
);
create index audit_log_at on public.audit_log (at desc);

-- Account preferences (§7, D-10). Not academic content: D-04 keeps language and
-- theme available on the locked "account status" screen, so writing them is
-- allowed in every subscription state. Staff never read them.
create table public.student_preferences (
  user_id                 uuid primary key references public.profiles (id) on delete restrict,
  language                text not null default 'ar' check (language in ('ar','en')),
  numerals                text not null default 'latn' check (numerals in ('latn','arab')),
  calendar                text not null default 'gregory' check (calendar in ('gregory','islamic-umalqura')),
  show_secondary_calendar boolean not null default true,
  time_zone               text not null default 'Asia/Hebron' check (time_zone in ('Asia/Hebron','Asia/Gaza','Asia/Amman')),
  week_starts_on          smallint not null default 6 check (week_starts_on in (0,1,6)),
  theme_mode              text not null default 'auto' check (theme_mode in ('auto','light','dark')),
  accent                  text not null default 'emerald' check (accent in ('emerald','sapphire','plum','sand')),
  updated_at              timestamptz not null default now()
);

create table public.platform_settings (
  id            smallint primary key default 1 check (id = 1),
  -- NULL = the provisional name from src/config/brand.ts.
  platform_name text null check (platform_name is null or char_length(platform_name) between 1 and 60),
  reminder_days integer[] not null default array[7,3,1],
  updated_at    timestamptz not null default now(),
  updated_by    uuid null references auth.users (id) on delete restrict
);
insert into public.platform_settings (id) values (1);

-- ---------------------------------------------------------------- audit: append-only

create or replace function private.audit_is_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_log is append-only' using errcode = '42501';
end $$;

create trigger audit_log_no_update before update or delete or truncate on public.audit_log
  for each statement execute function private.audit_is_append_only();

create trigger subscription_events_no_update before update or delete or truncate on public.subscription_events
  for each statement execute function private.audit_is_append_only();

create or replace function private.audit(
  p_actor uuid, p_action text, p_kind text, p_target text, p_before jsonb, p_after jsonb
) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.audit_log (actor_id, action, target_kind, target_id, before, after)
  values (p_actor, p_action, p_kind, p_target, p_before, p_after);
$$;

-- ---------------------------------------------------------------- identity helpers

create or replace function private.is_aal2() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

-- Effective permissions of a user: role defaults + grants − denies, limited to
-- what the role may hold; empty for non-staff and inactive staff.
create or replace function private.perms_of(p_uid uuid) returns text[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select case
      when not s.active then array[]::text[]
      when s.role = 'owner' then private.role_defaults('owner')
      else array(
        select k from (
          select unnest(private.role_defaults(s.role)) as k
          union
          select p.perm from public.staff_permissions p
           where p.user_id = s.user_id and p.kind = 'grant'
             and p.perm = any(private.role_grantable(s.role))
             and p.perm <> all(private.owner_only())
             and p.perm <> all(private.pending_perms())
        ) x
        where k not in (select d.perm from public.staff_permissions d where d.user_id = s.user_id and d.kind = 'deny')
        order by k)
    end
    from public.staff_members s where s.user_id = p_uid), array[]::text[]);
$$;

-- The caller holds `p` right now: active staff, AAL2 session, permission held.
create or replace function private.has_perm(p text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and private.is_aal2() and p = any(private.perms_of(auth.uid()));
$$;

create or replace function private.is_staff_session() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and private.is_aal2()
     and exists (select 1 from public.staff_members s where s.user_id = auth.uid() and s.active);
$$;

-- Raises unless the caller holds `p`; returns the caller id.
create or replace function private.require(p text) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not private.is_aal2() then raise exception 'mfa_required' using errcode = '42501'; end if;
  if not (p = any(private.perms_of(auth.uid()))) then raise exception 'forbidden' using errcode = '42501'; end if;
  return auth.uid();
end $$;

-- ---------------------------------------------------------------- D-04 access state

-- 'none' | 'pending' | 'active' | 'read_only' | 'locked' | 'suspended' | 'deactivated'.
-- read_only = exactly 72 hours after expiry (fixed, D-04c). Nothing is deleted in any state.
create or replace function private.access_state(p_uid uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  pr public.profiles;
  sb public.subscriptions;
begin
  select * into pr from public.profiles where id = p_uid;
  if not found then return 'none'; end if;
  if pr.status = 'suspended' then return 'suspended'; end if;
  select * into sb from public.subscriptions
   where student_id = p_uid and status <> 'deactivated'
   order by created_at desc limit 1;
  if not found then
    if exists (select 1 from public.subscriptions where student_id = p_uid) then return 'deactivated'; end if;
    return 'pending';
  end if;
  if sb.status = 'pending' or sb.expires_at is null then return 'pending'; end if;
  if sb.status = 'suspended' then return 'suspended'; end if;
  if now() < sb.expires_at then return 'active'; end if;
  if now() < sb.expires_at + interval '72 hours' then return 'read_only'; end if;
  return 'locked';
end $$;

-- Every student-owned academic table (Phase 3A onwards) uses exactly these two:
--   select  ... using (owner = auth.uid() and private.can_read_content())
--   insert/update/delete ... (owner = auth.uid() and private.can_write_content())
create or replace function private.can_read_content() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select private.access_state(auth.uid()) in ('active','read_only');
$$;
create or replace function private.can_write_content() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select private.access_state(auth.uid()) = 'active';
$$;

grant usage on schema private to authenticated, service_role;
grant execute on function private.can_read_content(), private.can_write_content(), private.has_perm(text),
  private.is_staff_session(), private.is_aal2() to authenticated;

-- ---------------------------------------------------------------- RLS

alter table public.profiles            enable row level security;
alter table public.staff_members       enable row level security;
alter table public.staff_permissions   enable row level security;
alter table public.subscriptions       enable row level security;
alter table public.subscription_events enable row level security;
alter table public.audit_log           enable row level security;
alter table public.student_preferences enable row level security;
alter table public.platform_settings   enable row level security;

-- Start from nothing: Supabase grants broad table rights to anon/authenticated by default.
revoke all on public.profiles, public.staff_members, public.staff_permissions, public.subscriptions,
  public.subscription_events, public.audit_log, public.student_preferences, public.platform_settings
  from anon, authenticated, public;

grant select on public.profiles, public.staff_members, public.staff_permissions, public.subscriptions,
  public.subscription_events, public.audit_log, public.student_preferences, public.platform_settings
  to authenticated;
-- A student may change only these two columns of their own profile.
grant update (display_name, whatsapp) on public.profiles to authenticated;
grant insert, update on public.student_preferences to authenticated;

-- profiles: yourself, or staff holding users.view (account card only — no academic data lives here).
create policy profiles_self_read on public.profiles for select to authenticated
  using (id = auth.uid() or private.has_perm('users.view'));
create policy profiles_self_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy staff_read on public.staff_members for select to authenticated
  using (user_id = auth.uid() or private.has_perm('staff.manage') or private.has_perm('users.view'));

create policy staff_perms_read on public.staff_permissions for select to authenticated
  using (user_id = auth.uid() or private.has_perm('staff.manage'));

-- Students read their own state through public.my_account() (admin notes stay internal).
create policy subscriptions_staff_read on public.subscriptions for select to authenticated
  using (private.has_perm('subscriptions.view'));

create policy sub_events_staff_read on public.subscription_events for select to authenticated
  using (private.has_perm('subscriptions.view'));

create policy audit_owner_read on public.audit_log for select to authenticated
  using (private.has_perm('audit.view'));

-- Preferences: the student alone. No staff policy exists, on purpose.
create policy prefs_own_read on public.student_preferences for select to authenticated
  using (user_id = auth.uid());
create policy prefs_own_insert on public.student_preferences for insert to authenticated
  with check (user_id = auth.uid());
create policy prefs_own_update on public.student_preferences for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy settings_staff_read on public.platform_settings for select to authenticated
  using (private.is_staff_session());
