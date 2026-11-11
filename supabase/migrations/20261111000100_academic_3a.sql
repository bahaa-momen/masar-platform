-- =============================================================================
-- Phase 3A — the first academic tables: specializations, semesters, courses.
--
-- Every table here is the STUDENT'S OWN CONTENT and follows exactly the pattern
-- fixed in Phase 2 (docs/phase2-progress.md, static check P-17, DB catalog test):
--   select                 using (owner = auth.uid() and private.can_read_content())
--   insert / update / delete      (owner = auth.uid() and private.can_write_content())
-- There is NO staff policy, ever: the owner and every supervisor see nothing here (§34).
--
-- Decisions: Q-3 (a) one "current" semester chosen by the student (the app suggests the
-- one containing today); Q-4 (a) archive (reversible) + permanent delete after an explicit
-- confirmation, by the student only. A semester that still has courses cannot be deleted.
-- D-04: nothing here is ever deleted because a subscription ends; read_only = read, no write.
-- D-21: instructors are plain text inside the course (no instructor entity yet).
-- =============================================================================

-- ---------------------------------------------------------------- tables

create table public.specializations (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  name       text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner, id)
);
create unique index specializations_name_unique on public.specializations (owner, lower(name));

create table public.semesters (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  name       text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  starts_on  date not null,
  ends_on    date not null,
  is_current boolean not null default false,
  notes      text not null default '' check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner, id),
  constraint semesters_dates check (ends_on > starts_on and ends_on - starts_on <= 366)
);
create unique index semesters_name_unique on public.semesters (owner, lower(name));
-- Q-3: at most one current semester per student.
create unique index semesters_one_current on public.semesters (owner) where is_current;

create table public.courses (
  id                uuid primary key default gen_random_uuid(),
  owner             uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  semester_id       uuid not null,
  specialization_id uuid null,
  name              text not null check (char_length(name) between 1 and 120 and name = btrim(name)),
  code              text not null default '' check (char_length(code) <= 20 and code = btrim(code)),
  section           text not null default '' check (char_length(section) <= 20 and section = btrim(section)),
  -- D-21: names as typed; 0–5 of them, each 1–80 characters (checked by the trigger below).
  instructors       text[] not null default '{}' check (cardinality(instructors) <= 5),
  description       text not null default '' check (char_length(description) <= 2000),
  credits           numeric(3,1) not null default 3 check (credits >= 0 and credits <= 20 and credits * 2 = floor(credits * 2)),
  color             text not null default 'brand' check (color in ('brand','gold','success','warning','danger','neutral')),
  icon              text not null default 'book' check (icon in ('book','layers','grad','flag','chart','spark','star','cards','map','grid')),
  status            text not null default 'in_progress' check (status in ('in_progress','completed','withdrawn')),
  archived_at       timestamptz null,
  notes             text not null default '' check (char_length(notes) <= 5000),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- The semester and the specialization must belong to the same student as the course.
  constraint courses_semester_fk foreign key (owner, semester_id)
    references public.semesters (owner, id) on delete restrict,
  constraint courses_specialization_fk foreign key (owner, specialization_id)
    references public.specializations (owner, id) on delete set null (specialization_id)
);
-- A course code appears once per semester (the same course may come back in a later semester).
create unique index courses_code_unique on public.courses (owner, semester_id, lower(code)) where code <> '';
create index courses_owner_semester on public.courses (owner, semester_id);
create index courses_specialization on public.courses (owner, specialization_id) where specialization_id is not null;

-- ---------------------------------------------------------------- triggers

-- Keeps updated_at, forbids moving a row to another owner, and caps how many rows one student
-- may create (protection against runaway clients; generous for real use).
create or replace function private.academic_row() returns trigger
language plpgsql as $$
declare
  v_limit integer;
  v_count integer;
begin
  if tg_op = 'UPDATE' then
    if new.owner is distinct from old.owner or new.id is distinct from old.id or new.created_at is distinct from old.created_at then
      raise exception 'invalid:immutable' using errcode = '22023';
    end if;
  else
    v_limit := case tg_table_name when 'semesters' then 40 when 'courses' then 400 when 'specializations' then 50 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger specializations_row before insert or update on public.specializations
  for each row execute function private.academic_row();
create trigger semesters_row before insert or update on public.semesters
  for each row execute function private.academic_row();
create trigger courses_row before insert or update on public.courses
  for each row execute function private.academic_row();

-- D-21: each instructor name is 1–80 characters, trimmed, no duplicates.
create or replace function private.course_instructors() returns trigger
language plpgsql as $$
begin
  new.instructors := coalesce(array(select btrim(x) from unnest(new.instructors) with ordinality u(x, n) where btrim(x) <> '' order by n), '{}');
  if exists (select 1 from unnest(new.instructors) x where char_length(x) > 80) then
    raise exception 'invalid:instructor' using errcode = '22023';
  end if;
  if (select count(distinct lower(x)) from unnest(new.instructors) x) <> cardinality(new.instructors) then
    raise exception 'invalid:instructor_duplicate' using errcode = '22023';
  end if;
  return new;
end $$;

create trigger courses_instructors before insert or update of instructors on public.courses
  for each row execute function private.course_instructors();

-- Q-3: making a semester current clears the previous one in the same statement. Runs as the
-- student (SECURITY INVOKER), so RLS still applies to the rows it touches.
create or replace function private.semester_single_current() returns trigger
language plpgsql as $$
begin
  if new.is_current and (tg_op = 'INSERT' or not old.is_current) then
    update public.semesters set is_current = false
     where owner = new.owner and is_current and id <> new.id;
  end if;
  return new;
end $$;

create trigger semesters_single_current before insert or update of is_current on public.semesters
  for each row execute function private.semester_single_current();

-- Trigger functions run as the caller: the caller needs no EXECUTE right on them, and nobody
-- may call them directly.
revoke all on function private.academic_row(), private.course_instructors(), private.semester_single_current()
  from public, anon, authenticated;

-- ---------------------------------------------------------------- RLS (the fixed pattern)

alter table public.specializations enable row level security;
alter table public.semesters       enable row level security;
alter table public.courses         enable row level security;

revoke all on public.specializations, public.semesters, public.courses from anon, authenticated, public;
grant select, insert, delete on public.specializations, public.semesters, public.courses to authenticated;
-- Only content columns are writable; id, owner and timestamps are not.
grant update (name) on public.specializations to authenticated;
grant update (name, starts_on, ends_on, is_current, notes) on public.semesters to authenticated;
grant update (semester_id, specialization_id, name, code, section, instructors, description, credits,
              color, icon, status, archived_at, notes) on public.courses to authenticated;

create policy specializations_read on public.specializations for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy specializations_insert on public.specializations for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy specializations_update on public.specializations for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy specializations_delete on public.specializations for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy semesters_read on public.semesters for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy semesters_insert on public.semesters for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy semesters_update on public.semesters for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy semesters_delete on public.semesters for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy courses_read on public.courses for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy courses_insert on public.courses for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy courses_update on public.courses for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy courses_delete on public.courses for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
