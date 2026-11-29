-- =============================================================================
-- Phase 13L (2) — the official public library is for subscribers only (owner, 2026-11-27 19:11:
-- «المكتبة العامة تكون للمشتركين فقط ونكتبها بمميزات الخطط المدفوعة»).
--   * Published items (rows and files) are read by a student with paid (or trial) time — 'active' —
--     and, as before, by staff with library.manage. A free student reads none.
--   * A shortcut (public_library_saves) is made only while paid. Shortcuts she made stay hers (she
--     may still read and delete them; nothing is deleted when a subscription ends) — they point at
--     items she cannot open until she renews.
-- N-2: additive (one helper; one policy replaced; two functions redefined).
-- =============================================================================

create or replace function private.can_read_public_library() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select private.access_state(auth.uid()) in ('active', 'read_only');
$$;
revoke all on function private.can_read_public_library() from public, anon;
grant execute on function private.can_read_public_library() to authenticated;

drop policy if exists public_library_items_read on public.public_library_items;
create policy public_library_items_read on public.public_library_items for select to authenticated
  using ((status = 'published' and private.can_read_public_library()) or private.has_perm('library.manage'));

create or replace function private.public_library_read_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.public_library_items i
     where i.storage_path = p_name
       and ((i.status = 'published' and private.can_read_public_library()) or private.has_perm('library.manage')));
$$;
revoke all on function private.public_library_read_ok(text) from public, anon;
grant execute on function private.public_library_read_ok(text) to authenticated;

create or replace function private.public_save_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_title text;
begin
  if tg_op = 'INSERT' then
    if not private.can_read_public_library() then
      raise exception 'notFound:public_library_items' using errcode = 'P0002';
    end if;
    select i.title into v_title from public.public_library_items i where i.id = new.item_id and i.status = 'published';
    if v_title is null then
      raise exception 'notFound:public_library_items' using errcode = 'P0002';
    end if;
    new.title := v_title;
  elsif new.item_id is not null and new.item_id is distinct from old.item_id then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.public_save_row() from public, anon, authenticated;
