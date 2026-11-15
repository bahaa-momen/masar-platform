-- =============================================================================
-- Section L-2D — weekly study: in-person lectures and attendance (analysis https://claude.ai/artifact/CDUNuHYM3HRFhj2V2dJ9Yn,
-- W-6 a: "excused" and "late", and an absence limit per course with a warning before it is reached —
-- idea 1 of the owner's list; plan docs/l2d-plan.md).
--
--   * lectures.attendance: two more values, 'excused' and 'late' (the CHECK is WIDENED — every value
--     accepted before is still accepted, no row changes).
--   * courses.absence_limit: the share of lectures she may miss (percent, 1–50; null = no limit).
--   * timetable_entries.building / lectures.building: the building apart from the room.
--   * timetable_entries.valid_from / valid_to: a slot that only runs for part of the semester (the
--     lectures generated from it stay inside those dates).
--   * lectures.makeup_of: a make-up lecture points at the cancelled lecture it replaces.
--
-- N-2: production (older code) reads and writes this same database — ADDITIVE ONLY: new columns with
-- defaults / nulls, one CHECK widened. No new table (P-17 stays at 45).
-- =============================================================================

alter table public.lectures drop constraint lectures_attendance_check;
alter table public.lectures add constraint lectures_attendance_check
  check (attendance in ('unrecorded','attended','absent','excused','late'));

alter table public.courses
  add column absence_limit smallint null check (absence_limit between 1 and 50);
grant update (absence_limit) on public.courses to authenticated;

alter table public.timetable_entries
  add column building   text not null default '' check (char_length(building) <= 40 and building = btrim(building)),
  add column valid_from date null check (valid_from is null or (valid_from >= '2000-01-01' and valid_from < '2100-01-01')),
  add column valid_to   date null check (valid_to is null or (valid_to >= '2000-01-01' and valid_to < '2100-01-01')),
  add constraint timetable_valid_range check (valid_from is null or valid_to is null or valid_to >= valid_from);
grant update (building, valid_from, valid_to) on public.timetable_entries to authenticated;

alter table public.lectures
  add column building  text not null default '' check (char_length(building) <= 40 and building = btrim(building)),
  add column makeup_of uuid null,
  add constraint lectures_makeup_fk foreign key (owner, makeup_of) references public.lectures (owner, id) on delete set null (makeup_of),
  add constraint lectures_makeup_self check (makeup_of is null or makeup_of <> id);
grant update (building, makeup_of) on public.lectures to authenticated;

-- A make-up lecture replaces a cancelled lecture of the same course.
create or replace function private.lecture_makeup() returns trigger
language plpgsql as $$
begin
  if new.makeup_of is not null and (tg_op = 'INSERT' or new.makeup_of is distinct from old.makeup_of) then
    if not exists (select 1 from public.lectures o where o.id = new.makeup_of and o.course_id = new.course_id and o.cancelled_at is not null) then
      raise exception 'invalid:makeup' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.lecture_makeup() from public, anon, authenticated;
create trigger lectures_makeup before insert or update of makeup_of on public.lectures
  for each row execute function private.lecture_makeup();
