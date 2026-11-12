-- =============================================================================
-- Phase 4A — focus timer and study sessions (plan: docs/phase4-plan.md, Q-13 … Q-15, Q-18 a).
--
-- The three tables are the STUDENT'S OWN CONTENT and follow exactly the fixed pattern (P-17,
-- catalog test): owner + private.can_read_content() / private.can_write_content(), and NO staff
-- policy, ever (§34).
--
-- Honest study time (Phase 0 acceptance: "paused time is not counted, closing the tab does not
-- inflate the time"):
--   * Every time of a timer session (start, each pause and resume, the end) is set by the SERVER
--     (now()), never taken from the browser. The student cannot write those columns: whatever a
--     request sends, the trigger private.session_flow() decides them.
--   * Pauses, Pomodoro breaks and away gaps are rows of public.session_pauses, written only by that
--     trigger (students can read them, never write them). Actual time = (end - start) - every pause (Q-15: breaks are not study time).
--   * Q-13 (a): an open page updates its running session every 30 seconds (a "beat"). If the next
--     update comes more than 3 minutes after the last beat (tab closed, network lost, device asleep or screen locked),
--     the time after the last beat is NOT counted: the trigger records an "away" gap from the last beat
--     and leaves the session paused, so the student chooses to resume, finish or delete it. Finishing
--     a stale session ends it at its last beat.
--   * A timer session lasts at most 24 hours; a manual one (Q-14 a) at most 12 hours, ends in the
--     past, and never overlaps another session of the student.
--
-- D-04: nothing here is deleted because a subscription ends; read-only = read, no write.
-- Deleting a course, lecture, task or exam keeps the sessions linked to it (the link is cleared):
-- study history is the student's record.
-- =============================================================================

-- ---------------------------------------------------------------- tables

-- One row per student (created on first save): the Pomodoro settings and the study-hour goals.
create table public.focus_settings (
  id                   uuid primary key default gen_random_uuid(),
  owner                uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  focus_minutes        smallint not null default 25 check (focus_minutes between 5 and 180),
  short_break_minutes  smallint not null default 5 check (short_break_minutes between 1 and 60),
  long_break_minutes   smallint not null default 15 check (long_break_minutes between 1 and 90),
  -- a long break after this many focus intervals
  long_break_every     smallint not null default 4 check (long_break_every between 1 and 12),
  sound                boolean not null default true,
  -- start the next interval (break or focus) without asking
  auto_continue        boolean not null default false,
  -- ask the device to keep the screen on while a session runs (where the browser allows it)
  keep_screen_on       boolean not null default true,
  daily_goal_minutes   smallint null check (daily_goal_minutes between 10 and 1440),
  weekly_goal_minutes  integer null check (weekly_goal_minutes between 30 and 10080),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (owner)
);

create table public.study_sessions (
  id                 uuid primary key default gen_random_uuid(),
  owner              uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  -- timer = measured by the server; manual = typed by the student (Q-14 a), always shown as such
  source             text not null default 'timer' check (source in ('timer','manual')),
  status             text not null default 'running' check (status in ('running','paused','break','finished')),
  course_id          uuid null,
  lecture_id         uuid null,
  task_id            uuid null,
  exam_id            uuid null,
  started_at         timestamptz not null default now() check (started_at >= '2000-01-01' and started_at < '2100-01-01'),
  ended_at           timestamptz null,
  -- the last "beat" of the page that runs the timer (Q-13 a)
  last_seen_at       timestamptz not null default now(),
  -- start of the current focus interval (Pomodoro): after a break, or after a skipped break
  segment_started_at timestamptz not null default now(),
  -- actual study time, set when the session ends: duration minus every pause, break and gap
  active_seconds     integer not null default 0 check (active_seconds between 0 and 86400),
  -- what the student planned for this session (planned vs actual are kept apart, §15)
  planned_minutes    smallint null check (planned_minutes between 1 and 720),
  -- focus intervals completed (Q-15 a)
  cycles             smallint not null default 0 check (cycles between 0 and 200),
  time_zone          text not null default 'Asia/Hebron' check (time_zone in ('Asia/Hebron','Asia/Gaza','Asia/Amman')),
  note               text not null default '' check (char_length(note) <= 2000),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (owner, id),
  constraint sessions_end check ((status = 'finished') = (ended_at is not null) and (ended_at is null or ended_at >= started_at)),
  constraint sessions_length check (ended_at is null or ended_at - started_at <= case when source = 'manual' then interval '12 hours' else interval '24 hours' end),
  constraint sessions_manual check (source = 'timer' or status = 'finished'),
  -- linked to one lecture, task or exam at most (and then to its course)
  constraint sessions_one_link check (num_nonnulls(lecture_id, task_id, exam_id) <= 1),
  constraint sessions_course_fk foreign key (owner, course_id)
    references public.courses (owner, id) on delete set null (course_id),
  constraint sessions_lecture_fk foreign key (owner, lecture_id)
    references public.lectures (owner, id) on delete set null (lecture_id),
  constraint sessions_task_fk foreign key (owner, task_id)
    references public.tasks (owner, id) on delete set null (task_id),
  constraint sessions_exam_fk foreign key (owner, exam_id)
    references public.exams (owner, id) on delete set null (exam_id)
);
-- one timer at a time: at most one session that is not finished
create unique index sessions_one_open on public.study_sessions (owner) where status <> 'finished';
create index sessions_owner_start on public.study_sessions (owner, started_at);

create table public.session_pauses (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null references public.profiles (id) on delete restrict,
  session_id  uuid not null,
  -- pause = the student paused; break = a Pomodoro break; away = no beat from the page (Q-13 a)
  kind        text not null check (kind in ('pause','break','away')),
  paused_at   timestamptz not null,
  resumed_at  timestamptz null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint pauses_times check (resumed_at is null or resumed_at >= paused_at),
  constraint pauses_session_fk foreign key (owner, session_id)
    references public.study_sessions (owner, id) on delete cascade
);
create unique index pauses_one_open on public.session_pauses (session_id) where resumed_at is null;
create index pauses_owner_session on public.session_pauses (owner, session_id);

-- ---------------------------------------------------------------- triggers

-- The shared academic trigger (3A, 3B-1, 3B-2), extended with the three new tables. Same
-- behaviour for the earlier tables.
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
                                  when 'focus_settings' then 1 when 'study_sessions' then 20000 when 'session_pauses' then 100000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger focus_settings_row before insert or update on public.focus_settings
  for each row execute function private.academic_row();
create trigger study_sessions_row before insert or update on public.study_sessions
  for each row execute function private.academic_row();
create trigger session_pauses_row before insert or update on public.session_pauses
  for each row execute function private.academic_row();

-- The study-time rules (see the header). SECURITY DEFINER only because it writes
-- public.session_pauses, which the student can read but never write; it touches nothing but the
-- pauses of the very row being written (same owner, same id). The row itself is still checked by
-- RLS (owner + content gate) and by the column grants of the request.
create or replace function private.session_flow() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_now    timestamptz := now();
  v_status text;
  v_target text;
  v_away   boolean := false;
  v_end    timestamptz;
  v_open   timestamptz;
  v_paused bigint;
  v_n      integer;
begin
  -- Only requests of the API roles are bound by these rules. The database owner (maintenance, the
  -- automated tests that simulate time passing) writes rows as they are. The current role is the
  -- one the request set (PostgREST: authenticated), not this function's owner.
  if coalesce(current_setting('role', true), 'none') not in ('authenticated', 'anon') then
    return new;
  end if;

  -- Links: a lecture, task or exam brings its own course (the composite keys already make sure
  -- each linked row is the student's own).
  if tg_op = 'INSERT' or new.lecture_id is distinct from old.lecture_id or new.task_id is distinct from old.task_id or new.exam_id is distinct from old.exam_id then
    if new.lecture_id is not null then
      select l.course_id into new.course_id from public.lectures l where l.id = new.lecture_id and l.owner = new.owner;
    elsif new.task_id is not null then
      select t.course_id into new.course_id from public.tasks t where t.id = new.task_id and t.owner = new.owner;
    elsif new.exam_id is not null then
      select e.course_id into new.course_id from public.exams e where e.id = new.exam_id and e.owner = new.owner;
    end if;
  end if;

  if tg_op = 'UPDATE' and new.source is distinct from old.source then
    raise exception 'invalid:immutable' using errcode = '22023';
  end if;

  -- ------------------------------------------------ manual sessions (Q-14 a)
  if new.source = 'manual' then
    if new.started_at is null or new.ended_at is null or new.ended_at > v_now
       or new.ended_at - new.started_at < interval '1 minute' or new.ended_at - new.started_at > interval '12 hours' then
      raise exception 'invalid:manual' using errcode = '22023';
    end if;
    if exists (select 1 from public.study_sessions s
                where s.owner = new.owner and s.id <> new.id
                  and tstzrange(s.started_at, coalesce(s.ended_at, v_now)) && tstzrange(new.started_at, new.ended_at)) then
      raise exception 'invalid:overlap' using errcode = '22023';
    end if;
    new.status := 'finished';
    new.active_seconds := extract(epoch from new.ended_at - new.started_at)::integer;
    new.last_seen_at := new.ended_at;
    new.segment_started_at := new.started_at;
    new.cycles := 0;
    return new;
  end if;

  -- ------------------------------------------------ timer sessions: a new one starts now
  if tg_op = 'INSERT' then
    new.status := 'running';
    new.started_at := v_now;
    new.ended_at := null;
    new.last_seen_at := v_now;
    new.segment_started_at := v_now;
    new.active_seconds := 0;
    new.cycles := 0;
    return new;
  end if;

  -- The times are the server's: whatever the request sent is replaced.
  new.started_at := old.started_at;
  new.active_seconds := old.active_seconds;
  new.segment_started_at := old.segment_started_at;
  if old.status = 'finished' then
    -- a finished timer session keeps its times; only its note, links and planned time change
    new.status := 'finished';
    new.ended_at := old.ended_at;
    new.last_seen_at := old.last_seen_at;
    new.cycles := old.cycles;
    return new;
  end if;
  new.ended_at := null;
  new.cycles := greatest(old.cycles, least(coalesce(new.cycles, old.cycles), 200));
  v_status := old.status;
  v_target := coalesce(new.status, old.status);

  -- Q-13 (a): no beat for more than 3 minutes (background tabs beat about once a minute) = the page was away; nothing after the last beat counts.
  if v_status = 'running' and (v_now - old.last_seen_at > interval '3 minutes' or v_now > old.started_at + interval '24 hours') then
    insert into public.session_pauses (owner, session_id, kind, paused_at)
      values (old.owner, old.id, 'away', least(old.last_seen_at, old.started_at + interval '24 hours'));
    v_status := 'paused';
    v_away := true;
  end if;
  -- the 24-hour limit: such a session can only be finished
  if v_now > old.started_at + interval '24 hours' then
    v_target := 'finished';
  end if;

  if v_target = 'finished' then
    if v_status = 'running' then
      v_end := v_now;
    else
      -- paused, on a break or away: it ended when it stopped counting
      delete from public.session_pauses p where p.session_id = old.id and p.owner = old.owner and p.resumed_at is null
        returning p.paused_at into v_open;
      v_end := coalesce(v_open, v_now);
    end if;
    v_end := least(v_end, old.started_at + interval '24 hours');
    select coalesce(sum(extract(epoch from least(p.resumed_at, v_end) - p.paused_at)), 0)::bigint into v_paused
      from public.session_pauses p
     where p.session_id = old.id and p.owner = old.owner and p.resumed_at is not null and p.paused_at < v_end;
    new.status := 'finished';
    new.ended_at := v_end;
    new.last_seen_at := v_end;
    new.active_seconds := greatest(0, least(86400, extract(epoch from v_end - old.started_at)::bigint - v_paused))::integer;
    return new;
  end if;

  if v_target in ('paused', 'break') then
    if v_status = 'running' then
      select count(*) into v_n from public.session_pauses p where p.session_id = old.id and p.owner = old.owner;
      if v_n >= 500 then
        raise exception 'limit:session_pauses' using errcode = '22023';
      end if;
      insert into public.session_pauses (owner, session_id, kind, paused_at) values (old.owner, old.id, case v_target when 'break' then 'break' else 'pause' end, v_now);
      v_status := v_target;
    end if;
    -- already stopped (paused, break or away): it stays as it is
  elsif v_target = 'running' and v_status <> 'running' and not v_away then
    -- resume: the open pause ends now; after a break a new focus interval starts
    update public.session_pauses p set resumed_at = v_now where p.session_id = old.id and p.owner = old.owner and p.resumed_at is null;
    if v_status = 'break' then
      new.segment_started_at := v_now;
    end if;
    v_status := 'running';
  elsif v_status = 'running' and new.cycles > old.cycles then
    -- a focus interval was completed and its break skipped: the next interval starts now
    new.segment_started_at := v_now;
  end if;

  new.status := v_status;
  -- every accepted update from the page is a beat (the away gap above keeps its own time)
  new.last_seen_at := v_now;
  return new;
end $$;

create trigger study_sessions_flow before insert or update on public.study_sessions
  for each row execute function private.session_flow();

revoke all on function private.academic_row(), private.session_flow() from public, anon, authenticated;

-- ---------------------------------------------------------------- RLS (the fixed pattern)

alter table public.focus_settings  enable row level security;
alter table public.study_sessions  enable row level security;
alter table public.session_pauses  enable row level security;

revoke all on public.focus_settings, public.study_sessions, public.session_pauses from anon, authenticated, public;
grant select, insert, delete on public.focus_settings to authenticated;
grant update (focus_minutes, short_break_minutes, long_break_minutes, long_break_every, sound, auto_continue, keep_screen_on, daily_goal_minutes, weekly_goal_minutes)
  on public.focus_settings to authenticated;
-- A session is created with these columns only (a timer session gets the server's times anyway).
grant select, delete on public.study_sessions to authenticated;
grant insert (source, course_id, lecture_id, task_id, exam_id, started_at, ended_at, planned_minutes, time_zone, note) on public.study_sessions to authenticated;
-- status = the requested step (pause, break, resume, finish; the same status = a beat); started_at
-- and ended_at are used for manual sessions only. active_seconds, last_seen_at and
-- segment_started_at are never writable.
grant update (status, course_id, lecture_id, task_id, exam_id, started_at, ended_at, planned_minutes, cycles, note) on public.study_sessions to authenticated;
-- Pauses: read only (written by private.session_flow; deleted with their session).
grant select on public.session_pauses to authenticated;

create policy focus_settings_read on public.focus_settings for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy focus_settings_insert on public.focus_settings for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy focus_settings_update on public.focus_settings for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy focus_settings_delete on public.focus_settings for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy study_sessions_read on public.study_sessions for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy study_sessions_insert on public.study_sessions for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy study_sessions_update on public.study_sessions for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy study_sessions_delete on public.study_sessions for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy session_pauses_read on public.session_pauses for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy session_pauses_insert on public.session_pauses for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy session_pauses_update on public.session_pauses for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy session_pauses_delete on public.session_pauses for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());
