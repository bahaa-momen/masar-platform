-- =============================================================================
-- Phase 13E — production hardening.
--
-- 1. The Supabase security advisor: "function search_path mutable" (28 helper functions, none of them
--    SECURITY DEFINER). Each gets a fixed search_path equal to what it resolves today (public), so its
--    behaviour does not change; functions created by extensions are left alone.
-- 2. The client error log (Q-140 a): when the app hits an unexpected error, a short line is kept —
--    where (the page, without ids), what (the message, max 300 characters), the app version, when.
--    No content, no stack with data, nothing typed by the student. Visitors and students may add a
--    line (at most 30 per account per hour, 300 per hour overall); only the owner reads them; lines
--    older than 30 days are removed every day.
-- N-2: additive.
-- =============================================================================

do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.prokind in ('f', 'p')
       and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter function %s set search_path = public, pg_temp', r.sig);
  end loop;
end $$;

create table public.client_errors (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  user_id     uuid,                       -- no foreign key: the line outlives nothing and names no one else
  area        text not null check (area in ('public','student','admin','auth','other')),
  page        text not null default '' check (char_length(page) <= 80 and page ~ '^[a-z0-9/_-]*$'),
  message     text not null check (char_length(message) between 1 and 300),
  app_version text not null default '' check (char_length(app_version) <= 40)
);
create index client_errors_at on public.client_errors (at desc);
alter table public.client_errors enable row level security;
revoke all on public.client_errors from anon, authenticated, public;
revoke all on sequence public.client_errors_id_seq from anon, authenticated, public;

create or replace function public.log_client_error(p_area text, p_page text, p_message text, p_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_page text := left(regexp_replace(lower(coalesce(p_page, '')), '[^a-z0-9/_-]', '', 'g'), 80);
begin
  -- ids never reach the log: any long hexadecimal or numeric part of the page is cut away
  v_page := regexp_replace(v_page, '/[0-9a-f-]{8,}', '/_id', 'g');
  v_page := left(regexp_replace(v_page, '[^a-z0-9/_-]', '', 'g'), 80);
  if (select count(*) from public.client_errors where at > now() - interval '1 hour') >= 300 then return; end if;
  if v_me is not null and (select count(*) from public.client_errors where user_id = v_me and at > now() - interval '1 hour') >= 30 then return; end if;
  insert into public.client_errors (user_id, area, page, message, app_version)
  values (v_me, case when p_area in ('public','student','admin','auth') then p_area else 'other' end, v_page,
          left(coalesce(nullif(btrim(p_message), ''), '?'), 300), left(coalesce(p_version, ''), 40));
end $$;
revoke all on function public.log_client_error(text, text, text, text) from public;
grant execute on function public.log_client_error(text, text, text, text) to anon, authenticated;

-- The owner's view: the latest lines (two-step sign-in), grouped by message for the last 7 days.
create or replace function public.admin_client_errors() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('settings.manage');
  return jsonb_build_object(
    'week', (select count(*) from public.client_errors where at > now() - interval '7 days'),
    'groups', coalesce((select jsonb_agg(g order by g.last desc) from (
        select message, area, count(*) n, count(distinct user_id) users, max(at) last,
               (array_agg(page order by at desc))[1] page, (array_agg(app_version order by at desc))[1] version
          from public.client_errors where at > now() - interval '7 days'
         group by message, area order by max(at) desc limit 50) g), '[]'::jsonb));
end $$;
revoke all on function public.admin_client_errors() from public, anon;
grant execute on function public.admin_client_errors() to authenticated;

create or replace function private.client_errors_expire() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  delete from public.client_errors where at < now() - interval '30 days';
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function private.client_errors_expire() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    if not exists (select 1 from cron.job where jobname = 'client-errors-expire-daily') then
      perform cron.schedule('client-errors-expire-daily', '23 3 * * *', 'select private.client_errors_expire()');
    end if;
  end if;
end $$;
