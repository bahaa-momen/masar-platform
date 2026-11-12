-- =============================================================================
-- Phase 4B — semester planner: goals, weekly plans and their items, planned vs actual
-- (plan: docs/phase4-plan.md §4B, Q-16 a, Q-17 a, Q-18 a).
--
-- The three tables are the STUDENT'S OWN CONTENT and follow exactly the fixed pattern (P-17,
-- catalog test): owner + private.can_read_content() / private.can_write_content(), and NO staff
-- policy, ever (§34).
--
--   * semester_goals (Q-16 a): study hours, completed lectures, finished tasks — measured from the
--     student's own records by the app, never typed — and a free goal the student marks done.
--     The GPA goal is Phase 5 (shown locked). A goal belongs to a semester and, optionally, to one
--     of that semester's courses.
--   * weekly_plans: one per week (its first day), with the week's note and review. Two plans of a
--     student never cover the same day.
--   * plan_items: what the student plans to study on a day of that week — a course, optionally a
--     lecture / task / exam of it, and planned minutes; "done" is marked by the student.
--   * Planned vs actual: planned = the items' minutes; actual = finished study sessions (4A), which
--     may now point at the item they were started from (study_sessions.plan_item_id).
--   * Q-17 (a): the plan changes only when the student acts. The only tool that writes several rows
--     at once is public.plan_copy (copy a week, or carry its unfinished items to another week), and
--     it runs only when the student asks for it.
--
-- D-04: nothing here is deleted because a subscription ends; read-only = read, no write.
-- Deleting a semester deletes its goals (a semester can only be deleted once it has no course);
-- deleting a course deletes the goals set for that course. Deleting a course, lecture, task or exam
-- keeps the plan items that pointed at it (the link is cleared) — the week's plan stays readable.
-- =============================================================================

-- ---------------------------------------------------------------- tables

create table public.semester_goals (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  semester_id uuid not null,
  -- null = the whole semester
  course_id   uuid null,
  kind        text not null check (kind in ('study_hours','lectures_done','tasks_done','custom')),
  title       text not null default '' check (char_length(title) <= 200 and title = btrim(title)),
  -- hours for study_hours, a count for lectures_done / tasks_done, none for a free goal
  target      integer null,
  -- a free goal is marked done by the student; the others are measured, never marked
  done        boolean not null default false,
  done_at     timestamptz null,
  notes       text not null default '' check (char_length(notes) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint goals_target check (coalesce(
    (kind = 'custom' and target is null)
    or (kind = 'study_hours' and target between 1 and 2000)
    or (kind in ('lectures_done','tasks_done') and target between 1 and 5000), false)),
  constraint goals_custom_title check (kind <> 'custom' or char_length(title) >= 1),
  constraint goals_done check ((kind = 'custom' or not done) and (done = (done_at is not null))),
  constraint goals_semester_fk foreign key (owner, semester_id)
    references public.semesters (owner, id) on delete cascade,
  constraint goals_course_fk foreign key (owner, course_id)
    references public.courses (owner, id) on delete cascade
);
create index goals_owner_semester on public.semester_goals (owner, semester_id);
create index goals_course on public.semester_goals (owner, course_id) where course_id is not null;

create table public.weekly_plans (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  -- the first day of the week (D-26: the student's own first weekday when it was created)
  week_start  date not null check (week_start >= '2000-01-01' and week_start < '2100-01-01'),
  -- what the week is about, and how it went (both optional)
  note        text not null default '' check (char_length(note) <= 2000),
  review      text not null default '' check (char_length(review) <= 2000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  unique (owner, week_start)
);

create table public.plan_items (
  id              uuid primary key default gen_random_uuid(),
  owner           uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  plan_id         uuid not null,
  -- a day of the plan's week
  day             date not null,
  course_id       uuid null,
  lecture_id      uuid null,
  task_id         uuid null,
  exam_id         uuid null,
  title           text not null default '' check (char_length(title) <= 200 and title = btrim(title)),
  planned_minutes smallint not null check (planned_minutes between 5 and 720),
  -- order inside the day
  position        smallint not null default 0 check (position between 0 and 999),
  -- planned = still to do; done = the student marked it; carried = moved on to another week by
  -- the student (kept here as history: it was planned and not done)
  status          text not null default 'planned' check (status in ('planned','done','carried')),
  completed_at    timestamptz null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (owner, id),
  constraint items_done check ((status = 'done') = (completed_at is not null)),
  constraint items_one_link check (num_nonnulls(lecture_id, task_id, exam_id) <= 1),
  constraint items_plan_fk foreign key (owner, plan_id)
    references public.weekly_plans (owner, id) on delete cascade,
  constraint items_course_fk foreign key (owner, course_id)
    references public.courses (owner, id) on delete set null (course_id),
  constraint items_lecture_fk foreign key (owner, lecture_id)
    references public.lectures (owner, id) on delete set null (lecture_id),
  constraint items_task_fk foreign key (owner, task_id)
    references public.tasks (owner, id) on delete set null (task_id),
  constraint items_exam_fk foreign key (owner, exam_id)
    references public.exams (owner, id) on delete set null (exam_id)
);
create index items_owner_plan on public.plan_items (owner, plan_id);
create index items_owner_day on public.plan_items (owner, day);

-- A study session (4A) may say which plan item it was started from: planned vs actual per item.
alter table public.study_sessions add column plan_item_id uuid null;
alter table public.study_sessions add constraint sessions_plan_item_fk foreign key (owner, plan_item_id)
  references public.plan_items (owner, id) on delete set null (plan_item_id);
create index sessions_plan_item on public.study_sessions (owner, plan_item_id) where plan_item_id is not null;

-- ---------------------------------------------------------------- triggers

-- The shared academic trigger (3A … 4A), extended with the three new tables. Same behaviour for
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
                                  when 'semester_goals' then 1000 when 'weekly_plans' then 600 when 'plan_items' then 20000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger semester_goals_row before insert or update on public.semester_goals
  for each row execute function private.academic_row();
create trigger weekly_plans_row before insert or update on public.weekly_plans
  for each row execute function private.academic_row();
create trigger plan_items_row before insert or update on public.plan_items
  for each row execute function private.academic_row();

-- Goals: a course goal names a course of the same semester; the kind and the semester never
-- change; "done" carries its time (set here, never sent by the app).
create or replace function private.goal_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.kind is distinct from old.kind or new.semester_id is distinct from old.semester_id) then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  if new.course_id is not null and (tg_op = 'INSERT' or new.course_id is distinct from old.course_id)
     and not exists (select 1 from public.courses c where c.id = new.course_id and c.owner = new.owner and c.semester_id = new.semester_id) then
    raise exception 'invalid:course' using errcode = '22023';
  end if;
  if new.done then
    new.done_at := case when tg_op = 'UPDATE' and old.done then old.done_at else now() end;
  else
    new.done_at := null;
  end if;
  return new;
end $$;
create trigger semester_goals_rules before insert or update on public.semester_goals
  for each row execute function private.goal_row();

-- Weekly plans: the week never moves, and two plans never cover the same day (possible only if
-- the student changed her first weekday between two plans).
create or replace function private.plan_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.week_start is distinct from old.week_start then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' and exists (select 1 from public.weekly_plans p
       where p.owner = new.owner and p.id <> new.id and abs(p.week_start - new.week_start) < 7) then
    raise exception 'invalid:week_overlap' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger weekly_plans_rules before insert or update on public.weekly_plans
  for each row execute function private.plan_row();

-- Plan items: a day of the plan's week; a linked lecture / task / exam brings its course (as for
-- study sessions); something to show (a title, a course or a link); at most 200 items in a week;
-- "done" carries its time.
create or replace function private.plan_item_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_start date;
  v_n     integer;
begin
  if tg_op = 'UPDATE' and new.plan_id is distinct from old.plan_id then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' or new.lecture_id is distinct from old.lecture_id or new.task_id is distinct from old.task_id or new.exam_id is distinct from old.exam_id then
    if new.lecture_id is not null then
      select l.course_id into new.course_id from public.lectures l where l.id = new.lecture_id and l.owner = new.owner;
    elsif new.task_id is not null then
      select t.course_id into new.course_id from public.tasks t where t.id = new.task_id and t.owner = new.owner;
    elsif new.exam_id is not null then
      select e.course_id into new.course_id from public.exams e where e.id = new.exam_id and e.owner = new.owner;
    end if;
  end if;
  if tg_op = 'INSERT' or new.day is distinct from old.day then
    select p.week_start into v_start from public.weekly_plans p where p.id = new.plan_id and p.owner = new.owner;
    -- (a week that is not the student's own is refused by the foreign key)
    if v_start is not null and (new.day < v_start or new.day > v_start + 6) then
      raise exception 'invalid:day' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' then
    if new.title = '' and new.course_id is null and num_nonnulls(new.lecture_id, new.task_id, new.exam_id) = 0 then
      raise exception 'invalid:item' using errcode = '22023';
    end if;
    select count(*) into v_n from public.plan_items i where i.plan_id = new.plan_id and i.owner = new.owner;
    if v_n >= 200 then
      raise exception 'limit:plan_items' using errcode = '22023';
    end if;
  elsif new.title = '' and old.title <> '' and new.course_id is null and num_nonnulls(new.lecture_id, new.task_id, new.exam_id) = 0 then
    raise exception 'invalid:item' using errcode = '22023';
  end if;
  if new.status = 'done' then
    new.completed_at := case when tg_op = 'UPDATE' and old.status = 'done' then old.completed_at else now() end;
  else
    new.completed_at := null;
  end if;
  return new;
end $$;
create trigger plan_items_rules before insert or update on public.plan_items
  for each row execute function private.plan_item_row();

revoke all on function private.academic_row(), private.goal_row(), private.plan_row(), private.plan_item_row() from public, anon, authenticated;

-- ---------------------------------------------------------------- RLS (the fixed pattern)

alter table public.semester_goals enable row level security;
alter table public.weekly_plans   enable row level security;
alter table public.plan_items     enable row level security;

revoke all on public.semester_goals, public.weekly_plans, public.plan_items from anon, authenticated, public;
grant select, delete on public.semester_goals to authenticated;
grant insert (semester_id, course_id, kind, title, target, done, notes) on public.semester_goals to authenticated;
grant update (course_id, title, target, done, notes) on public.semester_goals to authenticated;
grant select, delete on public.weekly_plans to authenticated;
grant insert (week_start, note, review) on public.weekly_plans to authenticated;
grant update (note, review) on public.weekly_plans to authenticated;
grant select, delete on public.plan_items to authenticated;
grant insert (plan_id, day, course_id, lecture_id, task_id, exam_id, title, planned_minutes, position, status) on public.plan_items to authenticated;
grant update (day, course_id, lecture_id, task_id, exam_id, title, planned_minutes, position, status) on public.plan_items to authenticated;
-- the session a student starts from a plan item (4A grants stay as they were)
grant insert (plan_item_id), update (plan_item_id) on public.study_sessions to authenticated;

create policy semester_goals_read on public.semester_goals for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy semester_goals_insert on public.semester_goals for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy semester_goals_update on public.semester_goals for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy semester_goals_delete on public.semester_goals for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy weekly_plans_read on public.weekly_plans for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy weekly_plans_insert on public.weekly_plans for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy weekly_plans_update on public.weekly_plans for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy weekly_plans_delete on public.weekly_plans for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy plan_items_read on public.plan_items for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy plan_items_insert on public.plan_items for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy plan_items_update on public.plan_items for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy plan_items_delete on public.plan_items for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- ---------------------------------------------------------------- Q-17 (a): the student's week tools

-- Copies the items of one of the student's weeks into another week (same weekday, same minutes and
-- links, not done), creating that week's plan if needed — all or nothing. With p_carry, only the
-- items still planned are copied, and they are marked "carried" in the source week (history kept).
-- SECURITY INVOKER: it runs as the student, so RLS decides what exists and whether writing is
-- allowed; the row triggers above check every item. Returns how many items were added.
create or replace function public.plan_copy(p_source uuid, p_week_start date, p_carry boolean) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_src    date;
  v_target uuid;
  v_n      integer;
begin
  if p_week_start is null or p_carry is null then
    raise exception 'invalid:items' using errcode = '22023';
  end if;
  select p.week_start into v_src from public.weekly_plans p where p.id = p_source;
  if v_src is null then
    raise exception 'notFound:plan' using errcode = 'P0002';
  end if;
  if p_week_start = v_src then
    raise exception 'invalid:items' using errcode = '22023';
  end if;
  select p.id into v_target from public.weekly_plans p where p.week_start = p_week_start;
  if v_target is null then
    insert into public.weekly_plans (week_start) values (p_week_start) returning id into v_target;
  end if;
  insert into public.plan_items (plan_id, day, course_id, lecture_id, task_id, exam_id, title, planned_minutes, position)
    select v_target, i.day + (p_week_start - v_src), i.course_id, i.lecture_id, i.task_id, i.exam_id, i.title, i.planned_minutes, i.position
      from public.plan_items i
     where i.plan_id = p_source and (not p_carry or i.status = 'planned')
       and (i.title <> '' or i.course_id is not null or num_nonnulls(i.lecture_id, i.task_id, i.exam_id) > 0)
     order by i.day, i.position, i.created_at;
  get diagnostics v_n = row_count;
  if p_carry then
    update public.plan_items i set status = 'carried' where i.plan_id = p_source and i.status = 'planned';
  end if;
  return v_n;
end $$;

revoke all on function public.plan_copy(uuid, date, boolean) from public, anon;
grant execute on function public.plan_copy(uuid, date, boolean) to authenticated;
