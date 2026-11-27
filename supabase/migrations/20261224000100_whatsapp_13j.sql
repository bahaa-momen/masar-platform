-- =============================================================================
-- Phase 13J — the student's WhatsApp number, kept up to date (owner, 2026-11-27).
--
-- A student asks for a subscription or a renewal on WhatsApp; the owner finds her account by e-mail,
-- but her number was optional at sign-up and could not be added afterwards. The student can now set
-- it herself (the column grant on profiles.whatsapp already exists; the app adds the field), and staff
-- who may create students (users.create) can set or clear it from the student's card: the number is
-- cleaned the same way as at sign-up (+ and 8–15 digits), and every change is in the audit log.
-- N-2: additive (one function).
-- =============================================================================

create or replace function public.admin_student_whatsapp_set(p_student uuid, p_whatsapp text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('users.create');
  v_old text;
  v_new text;
begin
  if exists (select 1 from public.staff_members where user_id = p_student) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select whatsapp into v_old from public.profiles where id = p_student and deleted_at is null for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  v_new := private.clean_phone(p_whatsapp);
  if v_new is not distinct from v_old then return v_new; end if;
  update public.profiles set whatsapp = v_new where id = p_student;
  perform private.audit(v_actor, 'student.whatsapp', 'student', p_student::text,
    jsonb_build_object('whatsapp', v_old), jsonb_build_object('whatsapp', v_new));
  return v_new;
end $$;

revoke all on function public.admin_student_whatsapp_set(uuid, text) from public, anon;
grant execute on function public.admin_student_whatsapp_set(uuid, text) to authenticated;
