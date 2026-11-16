-- =============================================================================
-- Phase 11C — "export my data" (master prompt §43 and §45; decisions Q-92 a, Q-93 a).
-- ADDITIVE ONLY (N-2): three read-only functions, no table, no policy change.
--
-- The student exports their OWN data, and only while their content is readable (D-04: active, or the
-- 72 read-only hours after expiry — the same gate as every academic table). The functions list the
-- academic tables themselves (every table with an `owner` column), so a table added by a later phase
-- is in the export without touching this file.
-- =============================================================================

-- The caller, who must be a student whose content is readable now.
create or replace function private.require_exporter() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v uuid := auth.uid();
begin
  if v is null or not exists (select 1 from public.profiles p where p.id = v)
     or exists (select 1 from public.staff_members s where s.user_id = v) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.can_read_content() then raise exception 'state:locked' using errcode = '22023'; end if;
  return v;
end $$;
revoke all on function private.require_exporter() from public, anon;
grant execute on function private.require_exporter() to authenticated;

-- What can be exported now: each academic table and how many of the caller's rows it holds.
-- When the content is not readable it says so (allowed = false) instead of failing, so the page can explain.
create or replace function public.export_plan() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := auth.uid();
  v_t text;
  v_n bigint;
  v_tables jsonb := '[]'::jsonb;
begin
  if v_me is null or not exists (select 1 from public.profiles p where p.id = v_me)
     or exists (select 1 from public.staff_members s where s.user_id = v_me) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.can_read_content() then
    return jsonb_build_object('allowed', false, 'state', private.access_state(v_me), 'tables', '[]'::jsonb);
  end if;
  foreach v_t in array private.academic_tables() loop
    execute format('select count(*) from public.%I where owner = $1', v_t) into v_n using v_me;
    v_tables := v_tables || jsonb_build_object('name', v_t, 'rows', v_n);
  end loop;
  return jsonb_build_object('allowed', true, 'state', private.access_state(v_me), 'tables', v_tables, 'page', 500);
end $$;

-- One page (500 rows) of the caller's rows in one academic table, in a stable order.
-- Search-index columns are left out (they are derived from the text, not the student's data).
create or replace function public.export_rows(p_table text, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := private.require_exporter();
  v_cols text;
  v_order text;
  v_rows jsonb;
begin
  if p_table is null or not (p_table = any(private.academic_tables())) then raise exception 'invalid:table' using errcode = '22023'; end if;
  if p_offset is null or p_offset < 0 or p_offset > 5000000 then raise exception 'invalid:offset' using errcode = '22023'; end if;
  select string_agg(format('r.%I', c.column_name), ', ' order by c.ordinal_position),
         concat_ws(', ',
           max(case when c.column_name = 'created_at' then 'r.created_at' end),
           max(case when c.column_name = 'id' then 'r.id' end))
    into v_cols, v_order
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = p_table and c.udt_name not in ('tsvector', 'vector');
  if coalesce(v_order, '') = '' then v_order := 'r::text'; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (select %s from public.%I r where r.owner = $1 order by %s limit 500 offset $2) x',
                 v_cols, p_table, v_order)
    into v_rows using v_me, p_offset;
  return jsonb_build_object('table', p_table, 'offset', p_offset, 'rows', v_rows);
end $$;

-- The account side of the export: what the platform holds about the student outside the academic
-- tables. Staff-only fields stay out (administrative notes, internal ticket notes, who managed what).
create or replace function public.export_account() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_me uuid := private.require_exporter();
begin
  return jsonb_build_object(
    'profile', (select jsonb_build_object('display_name', p.display_name, 'email', p.email, 'whatsapp', p.whatsapp, 'status', p.status, 'created_at', p.created_at)
                  from public.profiles p where p.id = v_me),
    'subscriptions', coalesce((select jsonb_agg(jsonb_build_object('status', s.status, 'starts_at', s.starts_at, 'expires_at', s.expires_at,
                                  'duration_days', s.duration_days, 'created_at', s.created_at) order by s.created_at)
                                 from public.subscriptions s where s.student_id = v_me), '[]'::jsonb),
    'subscription_events', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'old_expires_at', e.old_expires_at, 'new_expires_at', e.new_expires_at, 'at', e.at) order by e.at, e.id)
                                 from public.subscription_events e join public.subscriptions s on s.id = e.subscription_id
                                where s.student_id = v_me and e.action <> 'note'), '[]'::jsonb),
    'support_tickets', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'category', c.name_ar, 'subject', t.subject, 'status', t.status,
                                  'created_at', t.created_at, 'resolved_at', t.resolved_at, 'closed_at', t.closed_at) order by t.created_at)
                                 from public.support_tickets t join public.ticket_categories c on c.id = t.category_id where t.student_id = v_me), '[]'::jsonb),
    'support_messages', coalesce((select jsonb_agg(jsonb_build_object('ticket_id', m.ticket_id, 'from', m.author_kind, 'body', m.body, 'created_at', m.created_at) order by m.created_at)
                                 from public.support_messages m join public.support_tickets t on t.id = m.ticket_id
                                where t.student_id = v_me and not m.internal), '[]'::jsonb),
    'support_attachments', coalesce((select jsonb_agg(jsonb_build_object('ticket_id', a.ticket_id, 'name', a.name, 'type', a.mime, 'size_bytes', a.size_bytes, 'created_at', a.created_at) order by a.created_at)
                                 from public.ticket_attachments a where a.student_id = v_me and a.status = 'ready'), '[]'::jsonb),
    'feedback', coalesce((select jsonb_agg(jsonb_build_object('type', f.type, 'rating', f.rating, 'body', f.body, 'status', f.status, 'created_at', f.created_at) order by f.created_at)
                                 from public.feedback f where f.student_id = v_me), '[]'::jsonb));
end $$;

revoke all on function public.export_plan(), public.export_rows(text, integer), public.export_account() from public, anon;
grant execute on function public.export_plan(), public.export_rows(text, integer), public.export_account() to authenticated;
