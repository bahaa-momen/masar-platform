-- =============================================================================
-- Phase 10C — support tickets and feedback (plan claude/خطة-المرحلة10.md).
--   Q-77 a: a student whose account is pending, read-only, locked or suspended can still open a ticket.
--   Q-81 a: attachments are images or PDF, up to 3 per message × 5 MB, in their own private bucket
--           ('tickets'), not counted in the student's storage.
--   Q-82  : six ready categories; the owner renames, hides and adds (settings.manage).
--   Q-83 a: "resolved" closes by itself 7 days later without a reply from the student; a closed ticket
--           can be reopened (by replying) for 30 days after it closed.
--   Q-84 a: feedback is never shown publicly (nothing here can publish it).
--
--   * Internal notes are hidden from the student by the database itself (row policy), not by the screen.
--   * Staff read tickets with tickets.view and feedback with feedback.view (AAL2, like every staff read).
--     Tickets are what the student wrote to support — no academic table is opened to staff (D-05 is 10D).
--   * Every staff change goes through a function: permission + two-step + audit in the same transaction.
--     The student's own writes go through functions too (limits, checks); the student is not audited
--     in audit_log (it is the staff log), the ticket itself is the record.
--   * There is no server scheduler: support_sweep() closes the tickets that are due; the student page and
--     the dashboard call it when they load, and every ticket function calls it first.
--
-- N-2: production (older code) reads and writes this same database — ADDITIVE ONLY: new tables, new
-- functions, and the audit target kinds widened (every old value still allowed).
-- =============================================================================

alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library','announcement','tip','verse','ticket','feedback'));

-- ---------------------------------------------------------------- tables

create table public.ticket_categories (
  id         uuid primary key default gen_random_uuid(),
  name_ar    text not null check (char_length(name_ar) between 1 and 60 and name_ar = btrim(name_ar)),
  name_en    text not null check (char_length(name_en) between 1 and 60 and name_en = btrim(name_en)),
  active     boolean not null default true,
  position   integer not null default 0 check (position between 0 and 999),
  builtin    boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.ticket_categories (name_ar, name_en, position, builtin) values
  ('الحساب وتسجيل الدخول', 'Account and sign-in', 0, true),
  ('الاشتراك والتجديد', 'Subscription and renewal', 1, true),
  ('مشكلة تقنية', 'Technical problem', 2, true),
  ('سؤال عن ميزة', 'Question about a feature', 3, true),
  ('البيانات والملفات', 'Data and files', 4, true),
  ('أخرى', 'Other', 5, true);

create table public.support_tickets (
  id              uuid primary key default gen_random_uuid(),
  student_id      uuid not null references public.profiles (id) on delete restrict,
  category_id     uuid not null references public.ticket_categories (id) on delete restrict,
  subject         text not null check (char_length(subject) between 3 and 120 and subject = btrim(subject)),
  status          text not null default 'open' check (status in ('open','pending','resolved','closed')),
  assigned_to     uuid null references public.staff_members (user_id) on delete restrict,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  resolved_at     timestamptz null,
  closed_at       timestamptz null,
  last_staff_at   timestamptz null,
  student_seen_at timestamptz not null default now(),
  check ((status = 'resolved') = (resolved_at is not null)),
  check ((status = 'closed') = (closed_at is not null))
);
create index support_tickets_student on public.support_tickets (student_id, updated_at desc);
create index support_tickets_status on public.support_tickets (status, updated_at desc);

create table public.support_messages (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.support_tickets (id) on delete restrict,
  author_kind text not null check (author_kind in ('student','staff')),
  author_id   uuid not null references public.profiles (id) on delete restrict,
  body        text not null check (char_length(body) between 1 and 4000),
  internal    boolean not null default false,
  created_at  timestamptz not null default now(),
  check (not internal or author_kind = 'staff')
);
create index support_messages_ticket on public.support_messages (ticket_id, created_at);

-- (No column named `owner`: this is not an academic table — P-17.)
create table public.ticket_attachments (
  id           uuid primary key default gen_random_uuid(),
  ticket_id    uuid not null references public.support_tickets (id) on delete restrict,
  message_id   uuid not null references public.support_messages (id) on delete restrict,
  student_id   uuid not null references public.profiles (id) on delete restrict,
  name         text not null check (char_length(name) between 1 and 200),
  mime         text not null check (mime in ('image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','application/pdf')),
  size_bytes   bigint not null check (size_bytes between 1 and 5242880),
  storage_path text not null unique,
  status       text not null default 'uploading' check (status in ('uploading','ready')),
  created_at   timestamptz not null default now()
);
create index ticket_attachments_message on public.ticket_attachments (message_id);

create table public.feedback (
  id         uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete restrict,
  type       text not null check (type in ('rating','suggestion','bug','feature')),
  rating     smallint null check (rating between 1 and 5),
  body       text not null default '' check (char_length(body) <= 2000),
  status     text not null default 'new' check (status in ('new','reviewed','planned','done','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((type = 'rating') = (rating is not null)),
  check (type = 'rating' or char_length(btrim(body)) >= 3)
);
create index feedback_at on public.feedback (created_at desc);

-- ---------------------------------------------------------------- reading (row policies)

alter table public.ticket_categories enable row level security;
alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
alter table public.ticket_attachments enable row level security;
alter table public.feedback enable row level security;
revoke all on public.ticket_categories, public.support_tickets, public.support_messages, public.ticket_attachments, public.feedback from anon, authenticated, public;
grant select on public.ticket_categories, public.support_tickets, public.support_messages, public.ticket_attachments, public.feedback to authenticated;

create policy ticket_categories_read on public.ticket_categories for select to authenticated using (true);
create policy support_tickets_read on public.support_tickets for select to authenticated
  using (student_id = auth.uid() or private.has_perm('tickets.view'));
-- Internal notes never reach the student: the row itself is not readable for her.
create policy support_messages_read on public.support_messages for select to authenticated
  using (private.has_perm('tickets.view')
      or (not internal and exists (select 1 from public.support_tickets t where t.id = ticket_id and t.student_id = auth.uid())));
create policy ticket_attachments_read on public.ticket_attachments for select to authenticated
  using (status = 'ready' and (student_id = auth.uid() or private.has_perm('tickets.view')));
create policy feedback_read on public.feedback for select to authenticated
  using (student_id = auth.uid() or private.has_perm('feedback.view'));

-- ---------------------------------------------------------------- helpers

-- The caller as a student: signed in, has a profile, is not staff. Any access state (Q-77 a).
create or replace function private.support_student() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from public.staff_members where user_id = auth.uid()) then raise exception 'forbidden:staff' using errcode = '42501'; end if;
  return auth.uid();
end $$;

-- Q-83 a: "resolved" for 7 days without a reply → closed (closed_at = the day it became due).
create or replace function public.support_sweep() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  update public.support_tickets
     set status = 'closed', closed_at = resolved_at + interval '7 days', resolved_at = null, updated_at = resolved_at + interval '7 days'
   where status = 'resolved' and resolved_at <= now() - interval '7 days';
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------- the student's writes

create or replace function public.support_open(p_category uuid, p_subject text, p_body text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := private.support_student();
  v_subject text := btrim(coalesce(p_subject, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_ticket uuid;
  v_msg uuid;
begin
  perform public.support_sweep();
  if not exists (select 1 from public.ticket_categories where id = p_category and active) then raise exception 'invalid:category' using errcode = '22023'; end if;
  if char_length(v_subject) not between 3 and 120 then raise exception 'invalid:subject' using errcode = '22023'; end if;
  if char_length(v_body) not between 1 and 4000 then raise exception 'invalid:body' using errcode = '22023'; end if;
  if (select count(*) from public.support_tickets where student_id = v_uid and status <> 'closed') >= 5 then raise exception 'limit:tickets' using errcode = '22023'; end if;
  if (select count(*) from public.support_tickets where student_id = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'limit:daily' using errcode = '22023'; end if;
  insert into public.support_tickets (student_id, category_id, subject) values (v_uid, p_category, v_subject) returning id into v_ticket;
  insert into public.support_messages (ticket_id, author_kind, author_id, body) values (v_ticket, 'student', v_uid, v_body) returning id into v_msg;
  return jsonb_build_object('ticket', v_ticket, 'message', v_msg);
end $$;

-- A reply from the student: back to "open" (waiting for support). A closed ticket reopens within 30 days.
create or replace function public.support_reply(p_ticket uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := private.support_student();
  v_body text := btrim(coalesce(p_body, ''));
  tk public.support_tickets;
  v_msg uuid;
begin
  perform public.support_sweep();
  select * into tk from public.support_tickets where id = p_ticket and student_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if tk.status = 'closed' and tk.closed_at <= now() - interval '30 days' then raise exception 'state:closed' using errcode = '22023'; end if;
  if char_length(v_body) not between 1 and 4000 then raise exception 'invalid:body' using errcode = '22023'; end if;
  if (select count(*) from public.support_messages where ticket_id = p_ticket and author_kind = 'student' and created_at > now() - interval '1 day') >= 30 then
    raise exception 'limit:daily' using errcode = '22023';
  end if;
  insert into public.support_messages (ticket_id, author_kind, author_id, body) values (p_ticket, 'student', v_uid, v_body) returning id into v_msg;
  update public.support_tickets set status = 'open', resolved_at = null, closed_at = null, updated_at = now(), student_seen_at = now() where id = p_ticket;
  return v_msg;
end $$;

-- "My problem is solved": the student closes her own ticket now.
create or replace function public.support_close(p_ticket uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := private.support_student();
  tk public.support_tickets;
begin
  select * into tk from public.support_tickets where id = p_ticket and student_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if tk.status = 'closed' then raise exception 'state' using errcode = '22023'; end if;
  update public.support_tickets set status = 'closed', resolved_at = null, closed_at = now(), updated_at = now() where id = p_ticket;
end $$;

-- The student opened the ticket: the "new reply" mark goes away.
create or replace function public.support_seen(p_ticket uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := private.support_student();
begin
  update public.support_tickets set student_seen_at = now() where id = p_ticket and student_id = v_uid;
end $$;

-- Q-81 a: an attachment of one of her messages (within an hour of writing it), images or PDF, ≤ 5 MB, ≤ 3.
create or replace function public.support_attach_begin(p_message uuid, p_name text, p_mime text, p_size bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := private.support_student();
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[/\\[:cntrl:]]', '_', 'g'));
  m public.support_messages;
  v_id uuid := gen_random_uuid();
  v_path text;
begin
  select * into m from public.support_messages where id = p_message and author_kind = 'student' and author_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if m.created_at < now() - interval '1 hour' then raise exception 'state:late' using errcode = '22023'; end if;
  if coalesce(p_mime, '') not in ('image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','application/pdf') then raise exception 'invalid:mime' using errcode = '22023'; end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then raise exception 'invalid:size' using errcode = '22023'; end if;
  if char_length(v_name) not between 1 and 200 then raise exception 'invalid:name' using errcode = '22023'; end if;
  if (select count(*) from public.ticket_attachments where message_id = p_message) >= 3 then raise exception 'limit:attachments' using errcode = '22023'; end if;
  v_path := v_uid::text || '/' || m.ticket_id::text || '/' || v_id::text;
  insert into public.ticket_attachments (id, ticket_id, message_id, student_id, name, mime, size_bytes, storage_path)
    values (v_id, m.ticket_id, p_message, v_uid, v_name, p_mime, p_size, v_path);
  return jsonb_build_object('id', v_id, 'path', v_path);
end $$;

-- An object may be uploaded only where one of her attachments, still 'uploading', says it goes.
create or replace function private.ticket_upload_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.ticket_attachments a where a.storage_path = p_name and a.student_id = auth.uid() and a.status = 'uploading');
$$;
revoke all on function private.ticket_upload_ok(text) from public, anon;
grant execute on function private.ticket_upload_ok(text) to authenticated;

-- After the upload: the real size from storage (the browser's word is not enough), then 'ready'.
create or replace function public.support_attach_finish(p_id uuid) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := private.support_student();
  a public.ticket_attachments;
  v_size bigint;
begin
  select * into a from public.ticket_attachments where id = p_id and student_id = v_uid and status = 'uploading' for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  select coalesce((o.metadata ->> 'size')::bigint, -1) into v_size from storage.objects o where o.bucket_id = 'tickets' and o.name = a.storage_path;
  if v_size is null then raise exception 'not_found:object' using errcode = 'P0002'; end if;
  if v_size < 1 or v_size > 5242880 then raise exception 'invalid:size' using errcode = '22023'; end if;
  update public.ticket_attachments set status = 'ready', size_bytes = v_size where id = p_id;
  return v_size;
end $$;

-- Feedback (Q-84 a: private to the team).
create or replace function public.feedback_send(p_type text, p_rating integer, p_body text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := private.support_student();
  v_body text := btrim(coalesce(p_body, ''));
  v_id uuid;
begin
  if coalesce(p_type, '') not in ('rating','suggestion','bug','feature') then raise exception 'invalid:type' using errcode = '22023'; end if;
  if p_type = 'rating' and (p_rating is null or p_rating not between 1 and 5) then raise exception 'invalid:rating' using errcode = '22023'; end if;
  if p_type <> 'rating' and char_length(v_body) < 3 then raise exception 'invalid:body' using errcode = '22023'; end if;
  if char_length(v_body) > 2000 then raise exception 'invalid:body' using errcode = '22023'; end if;
  if (select count(*) from public.feedback where student_id = v_uid and created_at > now() - interval '1 day') >= 5 then raise exception 'limit:daily' using errcode = '22023'; end if;
  insert into public.feedback (student_id, type, rating, body)
    values (v_uid, p_type, case when p_type = 'rating' then p_rating end, v_body) returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- staff (permission + two-step + audit)

create or replace function public.admin_ticket_reply(p_ticket uuid, p_body text, p_internal boolean) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('tickets.reply');
  v_body text := btrim(coalesce(p_body, ''));
  tk public.support_tickets;
  v_status text;
  v_msg uuid;
begin
  perform public.support_sweep();
  select * into tk from public.support_tickets where id = p_ticket for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if tk.status = 'closed' then raise exception 'state' using errcode = '22023'; end if;
  if char_length(v_body) not between 1 and 4000 then raise exception 'invalid:body' using errcode = '22023'; end if;
  if p_internal is null then raise exception 'invalid:internal' using errcode = '22023'; end if;
  insert into public.support_messages (ticket_id, author_kind, author_id, body, internal) values (p_ticket, 'staff', v_actor, v_body, p_internal) returning id into v_msg;
  -- A public reply waits for the student; an internal note leaves the status alone (same as 1E).
  v_status := case when p_internal then tk.status else 'pending' end;
  update public.support_tickets set status = v_status, resolved_at = case when v_status = 'resolved' then resolved_at end,
         updated_at = now(), last_staff_at = case when p_internal then last_staff_at else now() end
   where id = p_ticket;
  perform private.audit(v_actor, case when p_internal then 'ticket.note' else 'ticket.reply' end, 'ticket', p_ticket::text,
    jsonb_build_object('status', tk.status), jsonb_build_object('status', v_status, 'length', char_length(v_body)));
  return v_msg;
end $$;

create or replace function public.admin_ticket_assign(p_ticket uuid, p_staff uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('tickets.assign');
  tk public.support_tickets;
begin
  select * into tk from public.support_tickets where id = p_ticket for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_staff is not null and not exists (select 1 from public.staff_members s where s.user_id = p_staff and s.active and 'tickets.reply' = any(private.perms_of(p_staff))) then
    raise exception 'invalid:staffId' using errcode = '22023';
  end if;
  update public.support_tickets set assigned_to = p_staff, updated_at = now() where id = p_ticket;
  perform private.audit(v_actor, 'ticket.assign', 'ticket', p_ticket::text, jsonb_build_object('assignedTo', tk.assigned_to), jsonb_build_object('assignedTo', p_staff));
end $$;

create or replace function public.admin_ticket_status(p_ticket uuid, p_status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('tickets.reply');
  tk public.support_tickets;
begin
  perform public.support_sweep();
  if coalesce(p_status, '') not in ('open','pending','resolved','closed') then raise exception 'invalid:status' using errcode = '22023'; end if;
  select * into tk from public.support_tickets where id = p_ticket for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if tk.status = p_status then raise exception 'state' using errcode = '22023'; end if;
  update public.support_tickets set status = p_status,
         resolved_at = case when p_status = 'resolved' then now() end,
         closed_at = case when p_status = 'closed' then now() end, updated_at = now()
   where id = p_ticket;
  perform private.audit(v_actor, 'ticket.status', 'ticket', p_ticket::text, jsonb_build_object('status', tk.status), jsonb_build_object('status', p_status));
end $$;

create or replace function public.admin_feedback_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('feedback.manage');
  fb public.feedback;
begin
  if coalesce(p_status, '') not in ('new','reviewed','planned','done','archived') then raise exception 'invalid:status' using errcode = '22023'; end if;
  select * into fb from public.feedback where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if fb.status = p_status then raise exception 'state' using errcode = '22023'; end if;
  update public.feedback set status = p_status, updated_at = now() where id = p_id;
  perform private.audit(v_actor, 'feedback.status', 'feedback', p_id::text, jsonb_build_object('status', fb.status), jsonb_build_object('status', p_status));
end $$;

-- Q-82: the owner renames, hides (never deletes — old tickets keep their category) and adds categories.
create or replace function public.admin_ticket_category_save(p_id uuid, p_name_ar text, p_name_en text, p_active boolean, p_position integer) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('settings.manage');
  v_ar text := btrim(coalesce(p_name_ar, ''));
  v_en text := btrim(coalesce(p_name_en, ''));
  o public.ticket_categories;
  v_id uuid;
begin
  if char_length(v_ar) not between 1 and 60 then raise exception 'invalid:nameAr' using errcode = '22023'; end if;
  if char_length(v_en) not between 1 and 60 then raise exception 'invalid:nameEn' using errcode = '22023'; end if;
  if p_active is null then raise exception 'invalid:active' using errcode = '22023'; end if;
  if p_position is null or p_position not between 0 and 999 then raise exception 'invalid:position' using errcode = '22023'; end if;
  if p_id is null then
    if (select count(*) from public.ticket_categories) >= 30 then raise exception 'limit:categories' using errcode = '22023'; end if;
    insert into public.ticket_categories (name_ar, name_en, active, position) values (v_ar, v_en, p_active, p_position) returning id into v_id;
    perform private.audit(v_actor, 'ticket.category', 'settings', 'ticket_category:' || v_id::text, null,
      jsonb_build_object('name_ar', v_ar, 'name_en', v_en, 'active', p_active, 'position', p_position));
  else
    select * into o from public.ticket_categories where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
    if not p_active and o.active and (select count(*) from public.ticket_categories where active) <= 1 then raise exception 'invalid:lastActive' using errcode = '22023'; end if;
    update public.ticket_categories set name_ar = v_ar, name_en = v_en, active = p_active, position = p_position, updated_at = now() where id = p_id;
    v_id := p_id;
    perform private.audit(v_actor, 'ticket.category', 'settings', 'ticket_category:' || v_id::text,
      jsonb_build_object('name_ar', o.name_ar, 'name_en', o.name_en, 'active', o.active, 'position', o.position),
      jsonb_build_object('name_ar', v_ar, 'name_en', v_en, 'active', p_active, 'position', p_position));
  end if;
  return v_id;
end $$;

revoke all on function public.support_sweep(), public.support_open(uuid, text, text), public.support_reply(uuid, text), public.support_close(uuid),
  public.support_seen(uuid), public.support_attach_begin(uuid, text, text, bigint), public.support_attach_finish(uuid),
  public.feedback_send(text, integer, text), public.admin_ticket_reply(uuid, text, boolean), public.admin_ticket_assign(uuid, uuid),
  public.admin_ticket_status(uuid, text), public.admin_feedback_status(uuid, text),
  public.admin_ticket_category_save(uuid, text, text, boolean, integer) from public, anon;
grant execute on function public.support_sweep(), public.support_open(uuid, text, text), public.support_reply(uuid, text), public.support_close(uuid),
  public.support_seen(uuid), public.support_attach_begin(uuid, text, text, bigint), public.support_attach_finish(uuid),
  public.feedback_send(text, integer, text), public.admin_ticket_reply(uuid, text, boolean), public.admin_ticket_assign(uuid, uuid),
  public.admin_ticket_status(uuid, text), public.admin_feedback_status(uuid, text),
  public.admin_ticket_category_save(uuid, text, text, boolean, integer) to authenticated;
revoke all on function private.support_student() from public, anon;
grant execute on function private.support_student() to authenticated;

-- ---------------------------------------------------------------- the private bucket (Q-81 a)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tickets', 'tickets', false, 5242880, array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Read: her own folder, or staff with tickets.view. Insert: only where her attachment says. No update, no delete.
create policy ticket_objects_read on storage.objects for select to authenticated
  using (bucket_id = 'tickets' and ((storage.foldername(name))[1] = auth.uid()::text or private.has_perm('tickets.view')));
create policy ticket_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'tickets' and (storage.foldername(name))[1] = auth.uid()::text and private.ticket_upload_ok(name));
