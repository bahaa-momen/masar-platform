-- =============================================================================
-- Phase 10B — WhatsApp contact (plan claude/خطة-المرحلة10.md; Q-79 a: a logged-in student's own responsible
-- supervisor first when available, else every available one; Q-80 a: outside working hours / not available
-- the number still shows, with a note).
--
--   * staff_members: the public name, WhatsApp number (international, digits only, set by the owner — never
--     invented), working hours (free text) and "available now" of each staff member.
--   * platform_settings.opening_message: the first line WhatsApp opens with ('' = the default text).
--   * contact_channels(): what the public site and the account screens show — only staff who are active and
--     have a number; for a signed-in student it marks her responsible supervisor (Q-79 a). Callable by anyone
--     (the public site), it returns nothing else about staff.
--   * admin_contact_update / admin_contact_availability / admin_contact_message: the only writers (permission
--     + two-step + audit in the same transaction, like every admin change).
--
-- N-2: production (older code) reads and writes this same database — ADDITIVE ONLY: new columns with defaults.
-- =============================================================================

alter table public.staff_members
  add column public_name text not null default '' check (char_length(public_name) <= 80 and public_name = btrim(public_name)),
  add column whatsapp    text not null default '' check (whatsapp = '' or whatsapp ~ '^[1-9][0-9]{7,14}$'),
  add column hours       text not null default '' check (char_length(hours) <= 120 and hours = btrim(hours)),
  add column available   boolean not null default false;

alter table public.platform_settings
  add column opening_message text not null default '' check (char_length(opening_message) <= 500);

create or replace function public.contact_channels() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'message', coalesce((select opening_message from public.platform_settings where id = 1), ''),
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.user_id, 'name', case when s.public_name <> '' then s.public_name else p.display_name end,
        'whatsapp', s.whatsapp, 'hours', s.hours, 'available', s.available,
        'mine', coalesce(s.user_id = (select responsible from public.profiles where id = auth.uid()), false))
        order by (s.user_id = (select responsible from public.profiles where id = auth.uid())) desc nulls last, s.available desc, s.created_at)
      from public.staff_members s join public.profiles p on p.id = s.user_id
      where s.active and s.whatsapp <> ''), '[]'::jsonb));
$$;
revoke all on function public.contact_channels() from public;
grant execute on function public.contact_channels() to anon, authenticated;

create or replace function public.admin_contact_update(p_staff uuid, p_public_name text, p_whatsapp text, p_hours text, p_available boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('contact.manage');
  v_wa text := regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g');
  o public.staff_members;
begin
  select * into o from public.staff_members where user_id = p_staff for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if char_length(btrim(coalesce(p_public_name, ''))) not between 1 and 80 then raise exception 'invalid:publicName' using errcode = '22023'; end if;
  if v_wa <> '' and v_wa !~ '^[1-9][0-9]{7,14}$' then raise exception 'invalid:whatsapp' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_hours, ''))) > 120 then raise exception 'invalid:hours' using errcode = '22023'; end if;
  if p_available is null then raise exception 'invalid:available' using errcode = '22023'; end if;
  update public.staff_members set public_name = btrim(p_public_name), whatsapp = v_wa, hours = btrim(coalesce(p_hours, '')), available = p_available
   where user_id = p_staff;
  perform private.audit(v_actor, 'contact.update', 'staff', p_staff::text,
    jsonb_build_object('public_name', o.public_name, 'whatsapp', nullif(o.whatsapp, ''), 'hours', o.hours, 'available', o.available),
    jsonb_build_object('public_name', btrim(p_public_name), 'whatsapp', nullif(v_wa, ''), 'hours', btrim(coalesce(p_hours, '')), 'available', p_available));
end $$;

-- Her/his own "available now" (contact.own), or anyone's with contact.manage.
create or replace function public.admin_contact_availability(p_staff uuid, p_available boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid;
  o public.staff_members;
begin
  if p_staff = auth.uid() then v_actor := private.require('contact.own'); else v_actor := private.require('contact.manage'); end if;
  if p_available is null then raise exception 'invalid:available' using errcode = '22023'; end if;
  select * into o from public.staff_members where user_id = p_staff for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  update public.staff_members set available = p_available where user_id = p_staff;
  perform private.audit(v_actor, 'contact.availability', 'staff', p_staff::text, jsonb_build_object('available', o.available), jsonb_build_object('available', p_available));
end $$;

create or replace function public.admin_contact_message(p_message text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('contact.manage');
  v_old text;
begin
  if char_length(btrim(coalesce(p_message, ''))) > 500 then raise exception 'invalid:openingMessage' using errcode = '22023'; end if;
  select opening_message into v_old from public.platform_settings where id = 1 for update;
  update public.platform_settings set opening_message = btrim(coalesce(p_message, '')), updated_at = now(), updated_by = v_actor where id = 1;
  perform private.audit(v_actor, 'contact.message', 'settings', 'platform', jsonb_build_object('opening_message', v_old), jsonb_build_object('opening_message', btrim(coalesce(p_message, ''))));
end $$;

revoke all on function public.admin_contact_update(uuid, text, text, text, boolean), public.admin_contact_availability(uuid, boolean), public.admin_contact_message(text) from public, anon;
grant execute on function public.admin_contact_update(uuid, text, text, text, boolean), public.admin_contact_availability(uuid, boolean), public.admin_contact_message(text) to authenticated;
