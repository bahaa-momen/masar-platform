-- =============================================================================
-- Phase 13C — the terms of use and the privacy policy, accepted at sign-up (Q-139 amended).
--
--   * No separate pages: the two texts open from the sign-up consent box; ticking it is required.
--   * The sign-up sends `terms_accepted` and `terms_version` (the date of the texts) with the account's
--     metadata; this trigger records them: who, which version, when. The record stays as the proof of
--     consent (no content in it); the student reads her own.
--
-- N-2: additive (one table, one trigger function, one trigger on auth.users beside the existing ones).
-- =============================================================================

create table public.legal_acceptances (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  version      text not null check (version ~ '^\d{4}-\d{2}-\d{2}$'),
  accepted_at  timestamptz not null default now(),
  source       text not null default 'signup' check (source in ('signup')),
  unique (user_id, version)
);

alter table public.legal_acceptances enable row level security;
revoke all on public.legal_acceptances from anon, authenticated, public;
grant select on public.legal_acceptances to authenticated;
create policy legal_acceptances_read on public.legal_acceptances for select to authenticated
  using (user_id = auth.uid());

create or replace function private.record_terms() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_ok boolean := coalesce((new.raw_user_meta_data ->> 'terms_accepted')::boolean, false);
  v_version text := new.raw_user_meta_data ->> 'terms_version';
begin
  if v_ok and v_version ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.legal_acceptances (user_id, version) values (new.id, v_version) on conflict do nothing;
  end if;
  return null;
exception when others then
  return null; -- never block a sign-up because of this record
end $$;
revoke all on function private.record_terms() from public, anon, authenticated;

drop trigger if exists on_auth_user_terms on auth.users;
create trigger on_auth_user_terms after insert on auth.users
  for each row execute function private.record_terms();
