-- =============================================================================
-- Phase 13M-2 — a course cover (owner, 2026-11-30 07:15; plan «اعتمد» 07:30).
--   * A ready cover by field (12 patterns, drawn in the course's colour — no picture is stored), or none.
--   * Or her own picture: an image file of her library (it counts in her storage like any file; the
--     browser makes it small first). Deleting the file just drops the cover.
-- N-2: additive (two nullable/defaulted columns, one check trigger).
-- =============================================================================

alter table public.courses
  add column if not exists cover text not null default ''
    check (cover in ('', 'engineering', 'medicine', 'science', 'math', 'computing', 'business', 'languages', 'law', 'arts', 'education', 'social', 'general')),
  add column if not exists cover_file_id uuid null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'courses_cover_file_fk') then
    alter table public.courses add constraint courses_cover_file_fk foreign key (owner, cover_file_id)
      references public.files (owner, id) on delete set null (cover_file_id);
  end if;
end $$;
create index if not exists courses_cover_file on public.courses (owner, cover_file_id) where cover_file_id is not null;

-- Her picture must be one of her ready image files; a file that is gone (a course restored from the
-- bin after its picture was deleted) just drops the cover.
create or replace function private.course_cover() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  f public.files;
begin
  if new.cover_file_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.cover_file_id is not distinct from old.cover_file_id then return new; end if;
  select * into f from public.files where owner = new.owner and id = new.cover_file_id;
  if not found then
    new.cover_file_id := null;
    return new;
  end if;
  if f.mime_type not in ('image/jpeg', 'image/png', 'image/webp') or f.status <> 'ready' then
    raise exception 'invalid:cover' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.course_cover() from public, anon, authenticated;

drop trigger if exists courses_cover on public.courses;
create trigger courses_cover before insert or update of cover_file_id on public.courses
  for each row execute function private.course_cover();

-- the student changes her course's cover (column grants, like every editable field)
grant update (cover, cover_file_id) on public.courses to authenticated;
