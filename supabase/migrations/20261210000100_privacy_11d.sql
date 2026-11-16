-- =============================================================================
-- Phase 11D — account deletion (D-08, decided 2026-11-16: Q-90 a, Q-91 with the owner's rule,
-- Q-103 a, Q-104 a, Q-106 a). ADDITIVE ONLY (N-2): one table, one column, functions.
--
-- The rule (the owner, 2026-11-16 02:33): no account is ever deleted without the approval of a member
-- of the administration. So:
--   1. the STUDENT asks (in every account state — pending, active, read-only, locked, suspended);
--   2. 14 days pass, in which the student can cancel with one click;
--   3. a staff member holding `users.delete` (the owner always; others only when the owner grants it)
--      APPROVES, with two-step verification — nothing happens by itself, ever;
--   4. the server removes the files, then this file's function removes every row of content and
--      strips the identity from the account card. Subscriptions, their history and the audit log stay,
--      attached to an account that no longer names anyone.
-- Expiry of a subscription never starts any of this (D-04).
-- =============================================================================

-- `users.delete` was owner-only and not grantable (Phase 0 §2.3). The owner's decision of 2026-11-16:
-- the owner always holds it, and may grant it to an admin or a supervisor.
create or replace function private.owner_only() returns text[]
language sql immutable as $$
  select array['staff.manage','audit.view','settings.manage']::text[];
$$;

create or replace function private.role_grantable(p_role text) returns text[]
language sql immutable as $$
  select case p_role
    when 'admin' then array[
      'reports.view','users.view','users.create','users.suspend','users.delete',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage','contact.manage',
      'library.manage','announcements.manage']::text[]
    when 'supervisor' then array[
      'reports.view','users.view','users.create','users.suspend','users.delete',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage',
      'library.manage','announcements.manage']::text[]
    else array[]::text[]
  end;
$$;

-- When the identity was removed from an account card (null = a normal account).
alter table public.profiles add column if not exists deleted_at timestamptz null;

-- ---------------------------------------------------------------- requests
-- Not an academic table: the column is `student_id`, never `owner` (P-17).
create table public.deletion_requests (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null references public.profiles (id) on delete restrict,
  -- pending → cancelled (the student changed their mind)
  -- pending → executing (approved by staff after the 14 days) → done
  status       text not null default 'pending' check (status in ('pending','cancelled','executing','done')),
  -- optional words from the student (why they leave); staff with users.delete read them
  note         text not null default '' check (char_length(note) <= 500),
  requested_at timestamptz not null default now(),
  grace_until  timestamptz not null,
  cancelled_at timestamptz null,
  approved_by  uuid null references auth.users (id) on delete restrict,
  approved_at  timestamptz null,
  done_at      timestamptz null,
  check ((status = 'cancelled') = (cancelled_at is not null)),
  check ((status in ('executing','done')) = (approved_by is not null and approved_at is not null)),
  check ((status = 'done') = (done_at is not null))
);
create unique index deletion_requests_one_open on public.deletion_requests (student_id) where status in ('pending','executing');
create index deletion_requests_status on public.deletion_requests (status, grace_until);

alter table public.deletion_requests enable row level security;
revoke all on public.deletion_requests from anon, authenticated, public;
grant select on public.deletion_requests to authenticated;
-- the student: their own requests; staff: only those who may approve a deletion
create policy deletion_requests_select_own on public.deletion_requests for select to authenticated
  using (student_id = auth.uid());
create policy deletion_requests_select_staff on public.deletion_requests for select to authenticated
  using (private.has_perm('users.delete'));
-- no insert / update / delete policy: every change is one of the functions below

-- ---------------------------------------------------------------- Q-108 a (the owner, 2026-11-16 11:21)
-- The audit log stays append-only for everyone, with ONE narrow exception: when a deletion approved by
-- staff is being finished, the name, e-mail and WhatsApp number of THAT student are replaced by
-- «محذوف» inside the before/after values of the lines about them. Who did what, when, to which id,
-- stays exactly as it was. Deleting or emptying the log stays impossible.
create or replace function private.audit_scrub_guard() returns trigger
language plpgsql as $$
begin
  if current_setting('private.audit_scrub', true) is not null
     and current_setting('private.audit_scrub', true) <> ''
     and (old.target_id = current_setting('private.audit_scrub', true) or old.actor_id::text = current_setting('private.audit_scrub', true))
     and exists (select 1 from public.deletion_requests d where d.student_id::text = current_setting('private.audit_scrub', true) and d.status = 'executing')
     and new.id = old.id and new.at = old.at and new.actor_id is not distinct from old.actor_id and new.action = old.action
     and new.target_kind = old.target_kind and new.target_id = old.target_id then
    return new;
  end if;
  raise exception 'audit_log is append-only' using errcode = '42501';
end $$;
drop trigger if exists audit_log_no_update on public.audit_log;
create trigger audit_log_no_delete before delete or truncate on public.audit_log
  for each statement execute function private.audit_is_append_only();
create trigger audit_log_scrub_only before update on public.audit_log
  for each row execute function private.audit_scrub_guard();

/** The JSON value with every occurrence of the given texts replaced by «محذوف» (texts of 3+ letters only). */
create or replace function private.scrub_json(p jsonb, p_texts text[]) returns jsonb
language plpgsql immutable as $$
declare v text := p::text; x text; esc text;
begin
  if p is null then return null; end if;
  foreach x in array p_texts loop
    if x is null or char_length(btrim(x)) < 3 then continue; end if;
    esc := substr(to_jsonb(x)::text, 2, char_length(to_jsonb(x)::text) - 2); -- as it is written inside JSON
    v := replace(v, esc, 'محذوف');
  end loop;
  return v::jsonb;
end $$;

-- ---------------------------------------------------------------- the student
-- The caller, who must be a student account (any state) that still names someone.
create or replace function private.require_student() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v uuid := auth.uid();
begin
  if v is null or not exists (select 1 from public.profiles p where p.id = v and p.deleted_at is null)
     or exists (select 1 from public.staff_members s where s.user_id = v) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v;
end $$;
revoke all on function private.require_student() from public, anon;
grant execute on function private.require_student() to authenticated;

-- Ask for the account to be deleted. Nothing is deleted now: the request waits 14 days and then
-- for a staff approval. At most 3 requests in 24 hours (asking and cancelling in a loop).
create or replace function public.deletion_request(p_note text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := private.require_student();
  v_note text := btrim(coalesce(p_note, ''));
  r public.deletion_requests;
begin
  if char_length(v_note) > 500 then raise exception 'invalid:note' using errcode = '22023'; end if;
  if exists (select 1 from public.deletion_requests d where d.student_id = v_me and d.status in ('pending','executing')) then
    raise exception 'state:open' using errcode = '22023';
  end if;
  if (select count(*) from public.deletion_requests d where d.student_id = v_me and d.requested_at > now() - interval '24 hours') >= 3 then
    raise exception 'limit:requests' using errcode = '22023';
  end if;
  insert into public.deletion_requests (student_id, note, grace_until)
    values (v_me, v_note, now() + interval '14 days') returning * into r;
  perform private.audit(v_me, 'student.delete_request', 'student', v_me::text, null, jsonb_build_object('request', r.id, 'grace_until', r.grace_until));
  return jsonb_build_object('id', r.id, 'status', r.status, 'requested_at', r.requested_at, 'grace_until', r.grace_until);
end $$;

-- Change of mind: allowed until a staff member has approved (also after the 14 days).
create or replace function public.deletion_cancel() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := private.require_student();
  v_id uuid;
begin
  update public.deletion_requests set status = 'cancelled', cancelled_at = now()
   where student_id = v_me and status = 'pending' returning id into v_id;
  if v_id is null then raise exception 'state:none' using errcode = '22023'; end if;
  perform private.audit(v_me, 'student.delete_cancel', 'student', v_me::text, null, jsonb_build_object('request', v_id));
end $$;

-- ---------------------------------------------------------------- the staff approval
-- Step 1 (the approving staff member's own session: users.delete + two-step). Refused before the
-- 14 days have passed. Marks the request "executing" and tells the server which files to remove.
-- Calling it again on an "executing" request returns the same answer, so a stopped run can resume.
create or replace function public.admin_deletion_begin(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('users.delete');
  r public.deletion_requests;
begin
  select * into r from public.deletion_requests where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.status not in ('pending','executing') then raise exception 'state:closed' using errcode = '22023'; end if;
  if r.status = 'pending' then
    if r.grace_until > now() then raise exception 'state:grace' using errcode = '22023'; end if;
    update public.deletion_requests set status = 'executing', approved_by = v_actor, approved_at = now() where id = p_id;
    perform private.audit(v_actor, 'student.delete_approve', 'student', r.student_id::text, null, jsonb_build_object('request', p_id, 'requested_at', r.requested_at));
  end if;
  return jsonb_build_object('request', p_id, 'student', r.student_id,
    'ticket_files', coalesce((select jsonb_agg(a.storage_path) from public.ticket_attachments a where a.student_id = r.student_id), '[]'::jsonb));
end $$;

-- Step 2 (the server only, after it removed the files): every row of content goes, the account card
-- loses its identity, the request is closed. Subscriptions (without the administrative notes), their
-- history, the D-05 windows and the audit log stay.
create or replace function public.svc_deletion_finish(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.deletion_requests;
  v_t text;
  v_n bigint;
  v_rows bigint := 0;
  v_left integer;
  v_pass integer;
  v_texts text[];
  v_scrubbed bigint := 0;
begin
  select * into r from public.deletion_requests where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.status <> 'executing' then raise exception 'state:not_approved' using errcode = '22023'; end if;
  if exists (select 1 from public.staff_members s where s.user_id = r.student_id) then raise exception 'forbidden:staff' using errcode = '42501'; end if;

  -- the academic content: every table with an `owner` column; a table whose rows are still referenced
  -- by another table is tried again on the next pass
  for v_pass in 1..12 loop
    v_left := 0;
    foreach v_t in array private.academic_tables() loop
      begin
        execute format('delete from public.%I where owner = $1', v_t) using r.student_id;
        get diagnostics v_n = row_count;
        v_rows := v_rows + v_n;
      exception when foreign_key_violation then
        v_left := v_left + 1;
      end;
    end loop;
    exit when v_left = 0;
  end loop;
  if v_left > 0 then raise exception 'state:rows_left' using errcode = '22023'; end if;

  -- support, feedback and the per-student settings
  delete from public.ticket_attachments where student_id = r.student_id;
  delete from public.support_messages m using public.support_tickets t where m.ticket_id = t.id and t.student_id = r.student_id;
  delete from public.support_tickets where student_id = r.student_id;
  delete from public.feedback where student_id = r.student_id;
  delete from public.student_preferences where user_id = r.student_id;
  delete from public.storage_quota_overrides where student_id = r.student_id;
  delete from public.ai_cap_overrides where student_id = r.student_id;
  delete from public.ai_consents where user_id = r.student_id;
  delete from public.ai_usage where user_id = r.student_id;

  -- what stays is no longer about a named person (Q-108 a: the audit lines about the student too)
  select array[p.display_name, p.email, p.whatsapp] || coalesce((select array_agg(u.email) from auth.users u where u.id = r.student_id), array[]::text[])
    into v_texts from public.profiles p where p.id = r.student_id;
  perform set_config('private.audit_scrub', r.student_id::text, true);
  update public.audit_log set before = private.scrub_json(before, v_texts), after = private.scrub_json(after, v_texts)
   where (target_id = r.student_id::text or actor_id = r.student_id)
     and (before is not null or after is not null);
  get diagnostics v_scrubbed = row_count;
  perform set_config('private.audit_scrub', '', true);
  update public.subscriptions set admin_notes = '' where student_id = r.student_id;
  update public.profiles
     set display_name = 'حساب محذوف', email = 'deleted-' || id::text || '@deleted.invalid', whatsapp = null,
         status = 'suspended', suspension_reason = 'deleted', responsible = null, deleted_at = now()
   where id = r.student_id;
  update public.deletion_requests set status = 'done', done_at = now(), note = '' where id = p_id;
  perform private.audit(r.approved_by, 'student.delete_done', 'student', r.student_id::text, null, jsonb_build_object('request', p_id, 'rows', v_rows, 'audit_lines_scrubbed', v_scrubbed));
  return jsonb_build_object('student', r.student_id, 'rows', v_rows, 'email', 'deleted-' || r.student_id::text || '@deleted.invalid');
end $$;

revoke all on function public.deletion_request(text), public.deletion_cancel(), public.admin_deletion_begin(uuid), public.svc_deletion_finish(uuid) from public, anon, authenticated;
grant execute on function public.deletion_request(text), public.deletion_cancel(), public.admin_deletion_begin(uuid) to authenticated;
grant execute on function public.svc_deletion_finish(uuid) to service_role;

-- A deleted account can do nothing: it counts as suspended (status above), and it cannot ask again.
