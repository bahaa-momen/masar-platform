-- =============================================================================
-- Phase 5A — grades and GPA: grading systems, grade components, course results, GPA targets,
-- saved scenarios (plan: docs/phase5-plan.md §5A; Q-21 … Q-29).
--
-- The five tables are the STUDENT'S OWN CONTENT and follow exactly the fixed pattern (P-17,
-- catalog test): owner + private.can_read_content() / private.can_write_content(), and NO staff
-- policy, ever (§34).
--
--   * grading_systems (Q-21 a, Q-22 a, Q-25 a, Q-26 a): the student's own scales, started from
--     generic templates in the app (no university names). kind = 'points' (letters with points up
--     to max_points, e.g. 4.0) or 'percent' (the average is a percentage; letters optional).
--     boundaries = [{letter, min, points}] (checked below). rounding of a course percentage before
--     it is compared with the boundaries ('none' by default). retake = how a repeated course counts
--     (null = not chosen yet: the app asks, it never assumes). One default system per student,
--     which also carries the student's "previous record" (hours and average before the platform).
--   * semesters.grading_system_id: the system a semester uses (null = the student's default).
--   * course_results (Q-22, Q-24 a, Q-25): per course — counted ('graded'), pass/fail, or not
--     counted ('excluded'); the official result typed from the transcript (it replaces the
--     estimate); the earlier course this one repeats.
--   * grade_components (Q-23 a): name, weight %, score out of max, actual or expected, final or not.
--     The weights of a course never exceed 100.
--   * gpa_targets (Q-27 a): a semester target, or the cumulative one (semester_id null).
--   * grade_scenarios (Q-28 a): "what if" percentages per course, saved by name (≤ 20 a semester).
--
-- N-2: production (Phase 4 code) reads this same database, so everything here is ADDED — new
-- tables, one new nullable column; the shared row trigger keeps its old behaviour.
-- D-04: nothing here is deleted because a subscription ends; read-only = read, no write.
-- =============================================================================

-- ---------------------------------------------------------------- tables

create table public.grading_systems (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  name        text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  kind        text not null check (kind in ('points','percent')),
  max_points  numeric(4,2) null,
  boundaries  jsonb not null default '[]'::jsonb,
  rounding    text not null default 'none' check (rounding in ('none','round','ceil')),
  retake      text null check (retake in ('replace','all')),
  is_default  boolean not null default false,
  prior_hours numeric(5,1) null check (prior_hours > 0 and prior_hours <= 400 and prior_hours * 2 = floor(prior_hours * 2)),
  prior_value numeric(6,3) null check (prior_value >= 0 and prior_value <= 100),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint systems_max check (coalesce(
    (kind = 'points' and max_points > 0 and max_points <= 10)
    or (kind = 'percent' and max_points is null), false)),
  constraint systems_prior check ((prior_hours is null) = (prior_value is null)),
  constraint systems_prior_scale check (prior_value is null or kind = 'percent' or prior_value <= max_points)
);
create unique index systems_name_unique on public.grading_systems (owner, lower(name));
create unique index systems_one_default on public.grading_systems (owner) where is_default;

alter table public.semesters add column grading_system_id uuid null;
alter table public.semesters add constraint semesters_system_fk foreign key (owner, grading_system_id)
  references public.grading_systems (owner, id) on delete set null (grading_system_id);

create table public.course_results (
  id               uuid primary key default gen_random_uuid(),
  owner            uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  course_id        uuid not null,
  mode             text not null default 'graded' check (mode in ('graded','pass_fail','excluded')),
  official_percent numeric(5,2) null check (official_percent >= 0 and official_percent <= 100),
  official_letter  text null check (char_length(official_letter) between 1 and 6 and official_letter = btrim(official_letter)),
  official_points  numeric(5,3) null check (official_points >= 0 and official_points <= 10),
  official_pass    boolean null,
  retake_of        uuid null,
  notes            text not null default '' check (char_length(notes) <= 1000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (owner, id),
  unique (owner, course_id),
  constraint results_pass_fail check (mode = 'pass_fail' or official_pass is null),
  constraint results_pass_only check (mode <> 'pass_fail' or num_nonnulls(official_percent, official_letter, official_points) = 0),
  constraint results_not_self check (retake_of is null or retake_of <> course_id),
  constraint results_course_fk foreign key (owner, course_id)
    references public.courses (owner, id) on delete cascade,
  constraint results_retake_fk foreign key (owner, retake_of)
    references public.courses (owner, id) on delete set null (retake_of)
);

create table public.grade_components (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  course_id  uuid not null,
  name       text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  weight     numeric(5,2) not null check (weight > 0 and weight <= 100),
  max_score  numeric(7,2) not null default 100 check (max_score > 0 and max_score <= 10000),
  -- null = not out yet
  score      numeric(7,2) null check (score >= 0),
  -- the score is the student's expectation, not a mark she received
  expected   boolean not null default false,
  is_final   boolean not null default false,
  position   smallint not null default 0 check (position between 0 and 99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner, id),
  constraint components_score check (score is null or score <= max_score),
  constraint components_expected check (not expected or score is not null),
  constraint components_course_fk foreign key (owner, course_id)
    references public.courses (owner, id) on delete cascade
);
create index components_owner_course on public.grade_components (owner, course_id);

create table public.gpa_targets (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  -- null = the cumulative target
  semester_id uuid null,
  target      numeric(6,3) not null check (target > 0 and target <= 100),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint targets_semester_fk foreign key (owner, semester_id)
    references public.semesters (owner, id) on delete cascade
);
create unique index targets_one_per_semester on public.gpa_targets (owner, semester_id) where semester_id is not null;
create unique index targets_one_cumulative on public.gpa_targets (owner) where semester_id is null;

create table public.grade_scenarios (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  semester_id uuid not null,
  name        text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  -- {"<course id>": <percentage 0–100>, …}
  scores      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint scenarios_semester_fk foreign key (owner, semester_id)
    references public.semesters (owner, id) on delete cascade
);
create unique index scenarios_name_unique on public.grade_scenarios (owner, semester_id, lower(name));

-- ---------------------------------------------------------------- triggers

-- The shared academic trigger (3A … 4B), extended with the five new tables. Same behaviour for
-- the earlier tables.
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
    v_limit := case tg_table_name when 'semesters' then 40 when 'courses' then 400 when 'specializations' then 50
                                  when 'timetable_entries' then 300 when 'lectures' then 3000
                                  when 'tasks' then 5000 when 'exams' then 500 when 'calendar_events' then 3000
                                  when 'recurrence_series' then 200
                                  when 'focus_settings' then 1 when 'study_sessions' then 20000 when 'session_pauses' then 100000
                                  when 'semester_goals' then 1000 when 'weekly_plans' then 600 when 'plan_items' then 20000
                                  when 'grading_systems' then 20 when 'course_results' then 400 when 'grade_components' then 8000
                                  when 'gpa_targets' then 41 when 'grade_scenarios' then 400 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger grading_systems_row before insert or update on public.grading_systems
  for each row execute function private.academic_row();
create trigger course_results_row before insert or update on public.course_results
  for each row execute function private.academic_row();
create trigger grade_components_row before insert or update on public.grade_components
  for each row execute function private.academic_row();
create trigger gpa_targets_row before insert or update on public.gpa_targets
  for each row execute function private.academic_row();
create trigger grade_scenarios_row before insert or update on public.grade_scenarios
  for each row execute function private.academic_row();

-- Grading systems: the boundaries are a list of 0–30 {letter, min, points}; each min 0–100 and
-- different; letters 1–6 characters and different; points 0–max_points on a points scale (none on
-- a percent scale). A points scale needs a boundary starting at 0 (every percentage then has a
-- letter). Stored sorted from the highest min. The kind never changes once created (results and
-- targets were typed in its scale). Becoming the default un-marks the student's other default.
create or replace function private.grading_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_b      jsonb;
  v_n      integer;
  v_bad    boolean := false;
begin
  if tg_op = 'UPDATE' and new.kind is distinct from old.kind then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  if jsonb_typeof(new.boundaries) <> 'array' then
    raise exception 'invalid:boundaries' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(new.boundaries);
  if v_n > 30 or (new.kind = 'points' and v_n = 0) then
    raise exception 'invalid:boundaries' using errcode = '22023';
  end if;
  for v_b in select * from jsonb_array_elements(new.boundaries) loop
    if jsonb_typeof(v_b) <> 'object' then
      v_bad := true;
    elsif exists (select 1 from jsonb_object_keys(v_b) k where k not in ('letter','min','points')) then
      v_bad := true;
    elsif jsonb_typeof(v_b -> 'letter') is distinct from 'string' or jsonb_typeof(v_b -> 'min') is distinct from 'number' then
      v_bad := true;
    elsif char_length(v_b ->> 'letter') not between 1 and 6 or (v_b ->> 'letter') <> btrim(v_b ->> 'letter')
          or (v_b ->> 'min')::numeric < 0 or (v_b ->> 'min')::numeric > 100 then
      v_bad := true;
    elsif new.kind = 'points' then
      if jsonb_typeof(v_b -> 'points') is distinct from 'number' then
        v_bad := true;
      elsif (v_b ->> 'points')::numeric < 0 or (v_b ->> 'points')::numeric > new.max_points then
        v_bad := true;
      end if;
    elsif v_b ? 'points' and jsonb_typeof(v_b -> 'points') <> 'null' then
      v_bad := true;
    end if;
    if v_bad then
      raise exception 'invalid:boundaries' using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct (e ->> 'min')::numeric) from jsonb_array_elements(new.boundaries) e) <> v_n
     or (select count(distinct lower(e ->> 'letter')) from jsonb_array_elements(new.boundaries) e) <> v_n then
    raise exception 'invalid:boundaries' using errcode = '22023';
  end if;
  if new.kind = 'points' and not exists (select 1 from jsonb_array_elements(new.boundaries) e where (e ->> 'min')::numeric = 0) then
    raise exception 'invalid:boundaries' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(e order by (e ->> 'min')::numeric desc), '[]'::jsonb) into new.boundaries from jsonb_array_elements(new.boundaries) e;
  if new.is_default and (tg_op = 'INSERT' or not old.is_default) then
    update public.grading_systems s set is_default = false where s.owner = new.owner and s.id <> new.id and s.is_default;
  end if;
  return new;
end $$;
create trigger grading_systems_rules before insert or update on public.grading_systems
  for each row execute function private.grading_row();

-- Course results: the course never changes; the repeated course is another course of the student
-- in an EARLIER semester, and a course is repeated at most by one later course.
create or replace function private.result_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.course_id is distinct from old.course_id then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  if new.retake_of is not null and (tg_op = 'INSERT' or new.retake_of is distinct from old.retake_of) then
    if not exists (select 1 from public.courses a join public.semesters sa on sa.id = a.semester_id,
                                 public.courses b join public.semesters sb on sb.id = b.semester_id
                    where a.id = new.course_id and b.id = new.retake_of and a.owner = new.owner and b.owner = new.owner
                      and sb.starts_on < sa.starts_on) then
      raise exception 'invalid:retake' using errcode = '22023';
    end if;
    if exists (select 1 from public.course_results r where r.owner = new.owner and r.retake_of = new.retake_of and r.id <> new.id) then
      raise exception 'invalid:retake' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
create trigger course_results_rules before insert or update on public.course_results
  for each row execute function private.result_row();

-- Grade components: the course never changes; at most 30 per course; the weights of a course add
-- up to 100 at most; one final per course.
create or replace function private.component_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_sum numeric;
  v_n   integer;
begin
  if tg_op = 'UPDATE' and new.course_id is distinct from old.course_id then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  select coalesce(sum(c.weight), 0), count(*) into v_sum, v_n from public.grade_components c
   where c.owner = new.owner and c.course_id = new.course_id and c.id <> new.id;
  if tg_op = 'INSERT' and v_n >= 30 then
    raise exception 'limit:grade_components' using errcode = '22023';
  end if;
  if v_sum + new.weight > 100 then
    raise exception 'invalid:weights' using errcode = '22023';
  end if;
  if new.is_final and exists (select 1 from public.grade_components c
       where c.owner = new.owner and c.course_id = new.course_id and c.id <> new.id and c.is_final) then
    raise exception 'invalid:final' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger grade_components_rules before insert or update on public.grade_components
  for each row execute function private.component_row();

-- GPA targets and scenarios: the semester never changes. Scenarios: an object of the student's
-- courses OF THAT SEMESTER → a percentage 0–100; at most 20 per semester.
create or replace function private.target_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.semester_id is distinct from old.semester_id then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger gpa_targets_rules before insert or update on public.gpa_targets
  for each row execute function private.target_row();

create or replace function private.scenario_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_k text;
  v_v jsonb;
begin
  if tg_op = 'UPDATE' and new.semester_id is distinct from old.semester_id then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  if jsonb_typeof(new.scores) <> 'object' or (select count(*) from jsonb_object_keys(new.scores)) > 60 then
    raise exception 'invalid:scores' using errcode = '22023';
  end if;
  for v_k, v_v in select * from jsonb_each(new.scores) loop
    if v_k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_v) <> 'number' or v_v::text::numeric < 0 or v_v::text::numeric > 100
       or not exists (select 1 from public.courses c where c.id = v_k::uuid and c.owner = new.owner and c.semester_id = new.semester_id) then
      raise exception 'invalid:scores' using errcode = '22023';
    end if;
  end loop;
  if tg_op = 'INSERT' and (select count(*) from public.grade_scenarios s where s.owner = new.owner and s.semester_id = new.semester_id) >= 20 then
    raise exception 'limit:grade_scenarios' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger grade_scenarios_rules before insert or update on public.grade_scenarios
  for each row execute function private.scenario_row();

revoke all on function private.academic_row(), private.grading_row(), private.result_row(),
  private.component_row(), private.target_row(), private.scenario_row() from public, anon, authenticated;

-- ---------------------------------------------------------------- RLS (the fixed pattern)

alter table public.grading_systems  enable row level security;
alter table public.course_results   enable row level security;
alter table public.grade_components enable row level security;
alter table public.gpa_targets      enable row level security;
alter table public.grade_scenarios  enable row level security;

revoke all on public.grading_systems, public.course_results, public.grade_components, public.gpa_targets, public.grade_scenarios
  from anon, authenticated, public;
grant select, delete on public.grading_systems to authenticated;
grant insert (name, kind, max_points, boundaries, rounding, retake, is_default, prior_hours, prior_value) on public.grading_systems to authenticated;
grant update (name, max_points, boundaries, rounding, retake, is_default, prior_hours, prior_value) on public.grading_systems to authenticated;
grant select, delete on public.course_results to authenticated;
grant insert (course_id, mode, official_percent, official_letter, official_points, official_pass, retake_of, notes) on public.course_results to authenticated;
grant update (mode, official_percent, official_letter, official_points, official_pass, retake_of, notes) on public.course_results to authenticated;
grant select, delete on public.grade_components to authenticated;
grant insert (course_id, name, weight, max_score, score, expected, is_final, position) on public.grade_components to authenticated;
grant update (name, weight, max_score, score, expected, is_final, position) on public.grade_components to authenticated;
grant select, delete on public.gpa_targets to authenticated;
grant insert (semester_id, target) on public.gpa_targets to authenticated;
grant update (target) on public.gpa_targets to authenticated;
grant select, delete on public.grade_scenarios to authenticated;
grant insert (semester_id, name, scores) on public.grade_scenarios to authenticated;
grant update (name, scores) on public.grade_scenarios to authenticated;
-- the system a semester uses (3A grants on semesters stay as they were)
grant update (grading_system_id) on public.semesters to authenticated;

create policy grading_systems_read on public.grading_systems for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy grading_systems_insert on public.grading_systems for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy grading_systems_update on public.grading_systems for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy grading_systems_delete on public.grading_systems for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy course_results_read on public.course_results for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy course_results_insert on public.course_results for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy course_results_update on public.course_results for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy course_results_delete on public.course_results for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy grade_components_read on public.grade_components for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy grade_components_insert on public.grade_components for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy grade_components_update on public.grade_components for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy grade_components_delete on public.grade_components for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy gpa_targets_read on public.gpa_targets for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy gpa_targets_insert on public.gpa_targets for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy gpa_targets_update on public.gpa_targets for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy gpa_targets_delete on public.gpa_targets for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy grade_scenarios_read on public.grade_scenarios for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy grade_scenarios_insert on public.grade_scenarios for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy grade_scenarios_update on public.grade_scenarios for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy grade_scenarios_delete on public.grade_scenarios for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
