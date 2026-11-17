-- Phase 11H (decision «د», the owner 2026-11-17 10:28): two staff actions on account deletion, for
-- staff holding users.delete (two-step, recorded in the audit log). ADDITIVE ONLY (N-2): new columns,
-- a wider status check, two functions and a trigger. Nothing existing is removed.
--
--   * admin_deletion_start(student, reason): the administration starts the request for the student
--     (e.g. the student asked on WhatsApp). Exactly the same path as the student's own request:
--     14 days in which the STUDENT can cancel it, then an approval. Nothing is deleted now, and never
--     automatically (D-08, Q-91). The student sees who-side started it and the written reason.
--   * admin_deletion_reject(request, reason): closes a pending request without deleting anything.
--     The student sees the reason and may ask again later.

alter table public.deletion_requests
  add column if not exists requested_by  uuid null references auth.users (id) on delete restrict,
  add column if not exists staff_reason  text not null default '' check (char_length(staff_reason) <= 500),
  add column if not exists rejected_by   uuid null references auth.users (id) on delete restrict,
  add column if not exists rejected_at   timestamptz null,
  add column if not exists reject_reason text not null default '' check (char_length(reject_reason) <= 500);

-- the status may now also be 'rejected' (wider, so every existing row stays valid)
alter table public.deletion_requests drop constraint if exists deletion_requests_status_check;
alter table public.deletion_requests add constraint deletion_requests_status_check
  check (status in ('pending','cancelled','executing','done','rejected'));
alter table public.deletion_requests add constraint deletion_requests_rejected_check
  check ((status = 'rejected') = (rejected_by is not null and rejected_at is not null));
alter table public.deletion_requests add constraint deletion_requests_started_check
  check ((requested_by is null) = (staff_reason = '') or status = 'done');

-- When a deletion is carried out, the staff's words go too (they may name the student).
create or replace function private.deletion_clear_reasons() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status = 'done' then new.staff_reason := ''; new.reject_reason := ''; end if;
  return new;
end $$;
drop trigger if exists deletion_requests_clear_reasons on public.deletion_requests;
create trigger deletion_requests_clear_reasons before update on public.deletion_requests
  for each row execute function private.deletion_clear_reasons();

-- Start the request for a student (users.delete + two-step). Same 14 days, same approval afterwards.
create or replace function public.admin_deletion_start(p_student uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('users.delete');
  v_reason text := btrim(coalesce(p_reason, ''));
  r public.deletion_requests;
begin
  if char_length(v_reason) < 10 or char_length(v_reason) > 500 then raise exception 'invalid:reason' using errcode = '22023'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_student and p.deleted_at is null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.staff_members s where s.user_id = p_student) then raise exception 'forbidden:staff' using errcode = '42501'; end if;
  if exists (select 1 from public.deletion_requests d where d.student_id = p_student and d.status in ('pending','executing')) then
    raise exception 'state:open' using errcode = '22023';
  end if;
  insert into public.deletion_requests (student_id, grace_until, requested_by, staff_reason)
    values (p_student, now() + interval '14 days', v_actor, v_reason) returning * into r;
  perform private.audit(v_actor, 'student.delete_request_staff', 'student', p_student::text, null,
    jsonb_build_object('request', r.id, 'grace_until', r.grace_until, 'reason', v_reason));
  return jsonb_build_object('id', r.id, 'status', r.status, 'requested_at', r.requested_at, 'grace_until', r.grace_until);
end $$;

-- Reject a pending request (users.delete + two-step). Nothing is deleted; the student sees the reason.
create or replace function public.admin_deletion_reject(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('users.delete');
  v_reason text := btrim(coalesce(p_reason, ''));
  r public.deletion_requests;
begin
  if char_length(v_reason) < 10 or char_length(v_reason) > 500 then raise exception 'invalid:reason' using errcode = '22023'; end if;
  select * into r from public.deletion_requests where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then raise exception 'state:closed' using errcode = '22023'; end if;
  update public.deletion_requests set status = 'rejected', rejected_by = v_actor, rejected_at = now(), reject_reason = v_reason where id = p_id;
  perform private.audit(v_actor, 'student.delete_reject', 'student', r.student_id::text, null,
    jsonb_build_object('request', p_id, 'reason', v_reason));
end $$;

revoke all on function public.admin_deletion_start(uuid, text), public.admin_deletion_reject(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_deletion_start(uuid, text), public.admin_deletion_reject(uuid, text) to authenticated;
