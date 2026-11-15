-- =============================================================================
-- Phase 8A — notifications, reminders and platform announcements (plan docs/phase8-plan.md §8A;
-- Q-57 … Q-59, all (a)).
--
--   * The notifications themselves are COMPUTED IN THE BROWSER from the student's own data
--     (Q-57 a: tasks, lectures, exams, due cards, her reminders, the weekly plan, goals, the
--     subscription, announcements). Only what cannot be computed is stored:
--   * notification_settings: her choices — categories turned off, how early (lecture minutes,
--     task hours, exam days) and the optional browser alert (Q-58 a). One row, defaults until saved.
--   * notification_states: "read" / "hidden" per notification key. Keys are stable strings made
--     by the browser (e.g. task:<id>:due:<deadline>). Markers older than 180 days are removed when
--     a new one is written (a notification is never shown that long; nothing else is touched).
--   * reminders: her own reminders — on a task, an exam, a lecture or a personal event, or free
--     (a study reminder with its note). Deleting the item deletes its reminders.
--     These three tables are the STUDENT'S OWN CONTENT and follow the fixed pattern (P-17):
--     owner + content gate, NO staff policy (§34).
--   * announcements (Q-59 a): written by the owner or staff holding the new permission
--     `announcements.manage`, ONLY through the audited admin_announcement_* functions (AAL2).
--     Every subscriber who may read her content (active or read-only, D-04) reads the announcements
--     that are running now; staff with the permission read all of them. Who wrote one stays in
--     the audit log, not in what subscribers can read.
--   * my_notice_days(): the subscription reminder days set by the owner (platform_settings), for
--     the student's own expiry notification (no other setting is exposed).
--
-- N-2: additive only (four new tables, new functions; the permission catalog, the grantable
-- lists and the shared academic trigger are redefined with new entries, unchanged otherwise;
-- the audit target kinds gain 'announcement').
-- =============================================================================

-- ---------------------------------------------------------------- the permission (Q-59 a)

create or replace function private.perm_catalog() returns text[]
language sql immutable as $$
  select array[
    'reports.view',
    'users.view','users.create','users.suspend','users.delete',
    'subscriptions.view','subscriptions.manage','subscriptions.renew',
    'tickets.view','tickets.reply','tickets.assign',
    'feedback.view','feedback.manage',
    'contact.manage','contact.own',
    'staff.manage','audit.view','settings.manage',
    'library.manage',
    'announcements.manage',
    'access.exceptional'
  ]::text[];
$$;

-- The owner holds it by default (role_defaults('owner') is the whole catalog); admins and
-- supervisors only when the owner grants it.
create or replace function private.role_grantable(p_role text) returns text[]
language sql immutable as $$
  select case p_role
    when 'admin' then array[
      'reports.view','users.view','users.create','users.suspend',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage','contact.manage',
      'library.manage','announcements.manage']::text[]
    when 'supervisor' then array[
      'reports.view','users.view','users.create','users.suspend',
      'subscriptions.view','subscriptions.manage','subscriptions.renew',
      'tickets.view','tickets.reply','tickets.assign',
      'feedback.view','feedback.manage',
      'library.manage','announcements.manage']::text[]
    else array[]::text[]
  end;
$$;

alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library','announcement'));

-- ---------------------------------------------------------------- the student's settings

-- exam days: 1 to 5 different whole days between 1 and 30
create or replace function private.notice_days_ok(p smallint[]) returns boolean
language sql immutable set search_path = '' as $$
  select cardinality(p) between 1 and 5
     and coalesce(bool_and(d between 1 and 30), false)
     and count(*) = count(distinct d)
    from unnest(p) d;
$$;
revoke all on function private.notice_days_ok(smallint[]) from public, anon;
grant execute on function private.notice_days_ok(smallint[]) to authenticated;

create table public.notification_settings (
  id              uuid primary key default gen_random_uuid(),
  owner           uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  -- categories she turned off (subscription and announcements cannot be turned off)
  disabled        text[] not null default '{}'
                  check (disabled <@ array['tasks','lectures','exams','review','reminders','planning','achievements']::text[]),
  lecture_minutes smallint not null default 15 check (lecture_minutes between 5 and 120),
  task_hours      smallint not null default 24 check (task_hours between 1 and 168),
  exam_days       smallint[] not null default '{7,3,1}' check (private.notice_days_ok(exam_days)),
  -- Q-58 (a): an alert of the browser, only while the site is open in a tab
  browser         boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (owner)
);

-- ---------------------------------------------------------------- read / hidden markers

create table public.notification_states (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  key         text not null check (char_length(key) between 3 and 200 and key ~ '^[a-z_]+:[A-Za-z0-9:._+-]+$'),
  read_at     timestamptz null,
  hidden_at   timestamptz null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, key)
);
create index notification_states_owner_at on public.notification_states (owner, updated_at desc);

-- ---------------------------------------------------------------- reminders

create table public.reminders (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  task_id     uuid null,
  exam_id     uuid null,
  lecture_id  uuid null,
  event_id    uuid null,
  remind_at   timestamptz not null,
  note        text not null default '' check (char_length(note) <= 500 and note !~ '[\x00-\x08\x0b-\x1f]'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  -- on one item at most; a free reminder (a study reminder) needs its note
  constraint reminders_one_target check (num_nonnulls(task_id, exam_id, lecture_id, event_id) <= 1),
  constraint reminders_note check (num_nonnulls(task_id, exam_id, lecture_id, event_id) >= 1 or char_length(btrim(note)) between 1 and 500),
  constraint reminders_task_fk foreign key (owner, task_id) references public.tasks (owner, id) on delete cascade,
  constraint reminders_exam_fk foreign key (owner, exam_id) references public.exams (owner, id) on delete cascade,
  constraint reminders_lecture_fk foreign key (owner, lecture_id) references public.lectures (owner, id) on delete cascade,
  constraint reminders_event_fk foreign key (owner, event_id) references public.calendar_events (owner, id) on delete cascade
);
create index reminders_owner_at on public.reminders (owner, remind_at);
create index reminders_task on public.reminders (owner, task_id) where task_id is not null;
create index reminders_exam on public.reminders (owner, exam_id) where exam_id is not null;
create index reminders_lecture on public.reminders (owner, lecture_id) where lecture_id is not null;
create index reminders_event on public.reminders (owner, event_id) where event_id is not null;

-- The shared academic trigger (3A … 7B), extended with the three new tables. Same behaviour for the others.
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
                                  when 'gpa_targets' then 41 when 'grade_scenarios' then 400
                                  when 'insight_settings' then 1 when 'insight_responses' then 3000
                                  when 'library_folders' then 2000 when 'files' then 10000 when 'file_links' then 30000
                                  when 'public_library_saves' then 5000
                                  when 'flashcard_decks' then 200 when 'flashcards' then 5000 when 'card_reviews' then 200000
                                  when 'review_settings' then 1
                                  when 'practice_questions' then 3000 when 'practice_attempts' then 5000 when 'attempt_answers' then 100000
                                  when 'notification_settings' then 1 when 'notification_states' then 20000 when 'reminders' then 2000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Markers older than 180 days go when a new one is written (runs before the count above:
-- trigger names fire in alphabetical order, "…_prune" before "…_row").
create or replace function private.notification_prune() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from public.notification_states s where s.owner = new.owner and s.updated_at < now() - interval '180 days';
  return new;
end $$;

-- A reminder's time: from a day ago (saving a just-passed one) to two years ahead.
create or replace function private.reminder_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (tg_op = 'INSERT' or new.remind_at is distinct from old.remind_at)
     and (new.remind_at < now() - interval '1 day' or new.remind_at > now() + interval '2 years') then
    raise exception 'invalid:remind_at' using errcode = '22023';
  end if;
  return new;
end $$;

create trigger notification_settings_row before insert or update on public.notification_settings
  for each row execute function private.academic_row();
create trigger notification_states_prune before insert on public.notification_states
  for each row execute function private.notification_prune();
create trigger notification_states_row before insert or update on public.notification_states
  for each row execute function private.academic_row();
create trigger reminders_row before insert or update on public.reminders
  for each row execute function private.academic_row();
create trigger reminders_rules before insert or update on public.reminders
  for each row execute function private.reminder_row();
revoke all on function private.academic_row(), private.notification_prune(), private.reminder_row() from public, anon, authenticated;

alter table public.notification_settings enable row level security;
alter table public.notification_states   enable row level security;
alter table public.reminders             enable row level security;
revoke all on public.notification_settings, public.notification_states, public.reminders from anon, authenticated, public;

grant select, delete on public.notification_settings to authenticated;
grant insert (disabled, lecture_minutes, task_hours, exam_days, browser) on public.notification_settings to authenticated;
grant update (disabled, lecture_minutes, task_hours, exam_days, browser) on public.notification_settings to authenticated;
grant select, delete on public.notification_states to authenticated;
grant insert (key, read_at, hidden_at) on public.notification_states to authenticated;
grant update (read_at, hidden_at) on public.notification_states to authenticated;
grant select, delete on public.reminders to authenticated;
grant insert (task_id, exam_id, lecture_id, event_id, remind_at, note) on public.reminders to authenticated;
grant update (remind_at, note) on public.reminders to authenticated;

create policy notification_settings_read on public.notification_settings for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy notification_settings_insert on public.notification_settings for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy notification_settings_update on public.notification_settings for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy notification_settings_delete on public.notification_settings for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy notification_states_read on public.notification_states for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy notification_states_insert on public.notification_states for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy notification_states_update on public.notification_states for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy notification_states_delete on public.notification_states for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy reminders_read on public.reminders for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy reminders_insert on public.reminders for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy reminders_update on public.reminders for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy reminders_delete on public.reminders for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- Mark notifications read / unread / hidden in one call. Runs AS THE STUDENT (security invoker):
-- the policies above decide, exactly as for a direct write. Returns how many keys were written.
create or replace function public.notification_mark(p_keys text[], p_state text) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v integer;
begin
  if p_state is null or p_state not in ('read','unread','hidden') then
    raise exception 'invalid:state' using errcode = '22023';
  end if;
  if p_keys is null or cardinality(p_keys) = 0 then return 0; end if;
  if cardinality(p_keys) > 500 then raise exception 'invalid:keys' using errcode = '22023'; end if;
  insert into public.notification_states as s (key, read_at, hidden_at)
  select distinct k, case when p_state = 'unread' then null else now() end, case when p_state = 'hidden' then now() end
    from unnest(p_keys) k
  on conflict (owner, key) do update
    set read_at = case when p_state = 'unread' then null else coalesce(s.read_at, now()) end,
        hidden_at = case when p_state = 'hidden' then coalesce(s.hidden_at, now()) when p_state = 'unread' then null else s.hidden_at end;
  get diagnostics v = row_count;
  return v;
end $$;
revoke all on function public.notification_mark(text[], text) from public, anon;
grant execute on function public.notification_mark(text[], text) to authenticated;

-- ---------------------------------------------------------------- the subscription reminder days

create or replace function public.my_notice_days() returns integer[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.reminder_days from public.platform_settings s where s.id = 1), array[7,3,1])
   where auth.uid() is not null;
$$;
revoke all on function public.my_notice_days() from public, anon;
grant execute on function public.my_notice_days() to authenticated;

-- ---------------------------------------------------------------- announcements (Q-59 a)

create table public.announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 120 and title = btrim(title) and title !~ '[\x00-\x1f]'),
  body        text not null default '' check (char_length(body) <= 2000 and body !~ '[\x00-\x08\x0b-\x1f]'),
  -- an optional link, https only
  link_url    text null check (link_url is null or (char_length(link_url) <= 500 and link_url ~ '^https://[^\s<>"''\\]+$')),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz null,
  stopped_at  timestamptz null,
  created_by  uuid null references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_by  uuid null references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  constraint announcements_period check (ends_at is null or ends_at > starts_at)
);
create index announcements_running on public.announcements (starts_at) where stopped_at is null;

alter table public.announcements enable row level security;
revoke all on public.announcements from anon, authenticated, public;
grant select (id, title, body, link_url, starts_at, ends_at, stopped_at, created_at, updated_at) on public.announcements to authenticated;

-- A subscriber reads what is running now while she may read her content (D-04); staff with the
-- permission (at AAL2) read every announcement. Nobody writes except through the functions.
create policy announcements_read on public.announcements for select to authenticated
  using ((stopped_at is null and starts_at <= now() and (ends_at is null or ends_at > now()) and private.can_read_content())
         or private.has_perm('announcements.manage'));

create or replace function private.ann_audit_row(a public.announcements) returns jsonb
language sql immutable as $$
  select jsonb_build_object('title', a.title, 'body', a.body, 'link_url', a.link_url,
    'starts_at', a.starts_at, 'ends_at', a.ends_at, 'stopped_at', a.stopped_at);
$$;
revoke all on function private.ann_audit_row(public.announcements) from public, anon, authenticated;

-- Create (p_id null) or edit an announcement that was not stopped. Returns its id.
create or replace function public.admin_announcement_save(
  p_id uuid, p_title text, p_body text, p_link text, p_starts timestamptz, p_ends timestamptz
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('announcements.manage');
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_starts timestamptz := coalesce(p_starts, now());
  o public.announcements;
  n public.announcements;
begin
  if v_title = '' or char_length(v_title) > 120 or v_title ~ '[\x00-\x1f]' then raise exception 'invalid:title' using errcode = '22023'; end if;
  if char_length(v_body) > 2000 or v_body ~ '[\x00-\x08\x0b-\x1f]' then raise exception 'invalid:body' using errcode = '22023'; end if;
  if v_link is not null and (char_length(v_link) > 500 or v_link !~ '^https://[^\s<>"''\\]+$') then raise exception 'invalid:link' using errcode = '22023'; end if;
  if p_ends is not null and (p_ends <= v_starts or p_ends <= now()) then raise exception 'invalid:ends' using errcode = '22023'; end if;
  if v_starts > now() + interval '1 year' then raise exception 'invalid:starts' using errcode = '22023'; end if;
  if p_id is null then
    if (select count(*) from public.announcements) >= 1000 then raise exception 'limit:announcements' using errcode = '22023'; end if;
    insert into public.announcements (title, body, link_url, starts_at, ends_at, created_by, updated_by)
    values (v_title, v_body, v_link, v_starts, p_ends, v_actor, v_actor) returning * into n;
    perform private.audit(v_actor, 'announcement.create', 'announcement', n.id::text, null, private.ann_audit_row(n));
  else
    select * into o from public.announcements where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
    if o.stopped_at is not null then raise exception 'state' using errcode = '22023'; end if;
    update public.announcements set title = v_title, body = v_body, link_url = v_link, starts_at = v_starts, ends_at = p_ends,
      updated_by = v_actor, updated_at = now()
     where id = p_id returning * into n;
    perform private.audit(v_actor, 'announcement.update', 'announcement', n.id::text, private.ann_audit_row(o), private.ann_audit_row(n));
  end if;
  return n.id;
end $$;

-- Stop an announcement now (it stays in the list and in the audit log; it cannot run again).
create or replace function public.admin_announcement_stop(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('announcements.manage');
  o public.announcements;
  n public.announcements;
begin
  select * into o from public.announcements where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if o.stopped_at is not null then raise exception 'state' using errcode = '22023'; end if;
  update public.announcements set stopped_at = now(), updated_by = v_actor, updated_at = now() where id = p_id returning * into n;
  perform private.audit(v_actor, 'announcement.stop', 'announcement', p_id::text, private.ann_audit_row(o), private.ann_audit_row(n));
end $$;

revoke all on function public.admin_announcement_save(uuid, text, text, text, timestamptz, timestamptz), public.admin_announcement_stop(uuid) from public, anon;
grant execute on function public.admin_announcement_save(uuid, text, text, text, timestamptz, timestamptz), public.admin_announcement_stop(uuid) to authenticated;
