-- =============================================================================
-- Phase 8C — «my space»: personalisation, the profile picture, the daily tip (plan
-- docs/phase8-plan.md §8C; Q-63 (a, amended), Q-64 (a), Q-65 (c)).
--
--   * personal_space: one row per student — the home page's widgets (order, hidden), the order of
--     the menu's sections, her motivational message, the default view of the tasks list and the
--     calendar, and whether the verses and the daily tip show. The STUDENT'S OWN CONTENT, fixed
--     pattern (P-17): owner + content gate, no staff policy.
--   * avatars (Q-63 a, amended by the owner): a private bucket; the student writes and reads her own
--     picture at `{her id}/avatar`; staff holding users.view (who already see the account card) read
--     it too. 1 MB, JPEG / PNG / WebP (the browser makes it 256 px first). Not counted in the library.
--     ⚠ The owner decided this is not said inside the platform now: it MUST be in the user guide and
--     the privacy policy (Phase 13) before any real student (§43, B-1).
--   * daily_tips (Q-65 c): short study tips, attributed to no one, written by staff holding
--     announcements.manage through the audited admin_tip_save (AAL2); an occasion each (general,
--     Ramadan, start of semester, exam weeks). Subscribers read the active ones (D-04: active or
--     read-only). A first set is inserted here (the owner can edit or turn off any of them).
--   * The Quranic verses (Q-65) are not stored: the reviewed list lives in the code and shows only
--     after the owner approved its text.
--
-- N-2: additive only (two new tables, a bucket and its policies, new functions; the shared academic
-- trigger is redefined with one more entry and the audit target kinds gain 'tip').
-- =============================================================================

-- ---------------------------------------------------------------- personal_space

create or replace function private.ids_ok(p text[], p_allowed text[]) returns boolean
language sql immutable set search_path = '' as $$
  select p <@ p_allowed and cardinality(p) = (select count(distinct x) from unnest(p) x);
$$;
revoke all on function private.ids_ok(text[], text[]) from public, anon;
grant execute on function private.ids_ok(text[], text[]) to authenticated;

create table public.personal_space (
  id            uuid primary key default gen_random_uuid(),
  owner         uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  home_order    text[] not null default '{}' check (private.ids_ok(home_order, array['notices','today','tasks','exams','events','study','plan','grades','insights','courses'])),
  home_hidden   text[] not null default '{}' check (private.ids_ok(home_hidden, array['notices','today','tasks','exams','events','study','plan','grades','insights','courses'])),
  nav_order     text[] not null default '{}' check (private.ids_ok(nav_order, array['home','calendar','notifications','courses','lectures','library','review','assistant',
                                                     'timetable','tasks','exams','planner','focus','progress','grades','space','settings','subscription'])),
  motivation    text not null default '' check (char_length(motivation) <= 200 and motivation !~ '[\x00-\x1f]'),
  tasks_view    text not null default 'open' check (tasks_view in ('open','today','week','all')),
  calendar_view text not null default 'month' check (calendar_view in ('month','week','day')),
  show_verses   boolean not null default true,
  show_tip      boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (owner)
);

-- The shared academic trigger (3A … 8B), extended with the new table. Same behaviour for the others.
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
                                  when 'notification_settings' then 1 when 'notification_states' then 20000 when 'reminders' then 2000
                                  when 'quick_notes' then 2000 when 'user_templates' then 50
                                  when 'personal_space' then 1 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger personal_space_row before insert or update on public.personal_space
  for each row execute function private.academic_row();
revoke all on function private.academic_row() from public, anon, authenticated;

alter table public.personal_space enable row level security;
revoke all on public.personal_space from anon, authenticated, public;
grant select, delete on public.personal_space to authenticated;
grant insert (home_order, home_hidden, nav_order, motivation, tasks_view, calendar_view, show_verses, show_tip) on public.personal_space to authenticated;
grant update (home_order, home_hidden, nav_order, motivation, tasks_view, calendar_view, show_verses, show_tip) on public.personal_space to authenticated;

create policy personal_space_read on public.personal_space for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy personal_space_insert on public.personal_space for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy personal_space_update on public.personal_space for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy personal_space_delete on public.personal_space for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- ---------------------------------------------------------------- the profile picture (Q-63)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- her own picture: exactly `{her id}/avatar`
create or replace function private.avatar_own(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select auth.uid() is not null and p_name = auth.uid()::text || '/avatar';
$$;
revoke all on function private.avatar_own(text) from public, anon;
grant execute on function private.avatar_own(text) to authenticated;

create policy avatar_objects_read on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and ((private.avatar_own(name) and private.can_read_content()) or private.has_perm('users.view')));
create policy avatar_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and private.avatar_own(name) and private.can_write_content());
create policy avatar_objects_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and private.avatar_own(name) and private.can_write_content())
  with check (bucket_id = 'avatars' and private.avatar_own(name) and private.can_write_content());
create policy avatar_objects_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and private.avatar_own(name) and private.can_write_content());

-- ---------------------------------------------------------------- the daily tip (Q-65 c)

alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library','announcement','tip'));

create table public.daily_tips (
  id          uuid primary key default gen_random_uuid(),
  body        text not null check (char_length(body) between 1 and 300 and body = btrim(body) and body !~ '[\x00-\x1f]'),
  occasion    text not null default 'general' check (occasion in ('general','ramadan','semester_start','exams')),
  active      boolean not null default true,
  created_by  uuid null references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_by  uuid null references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now()
);
alter table public.daily_tips enable row level security;
revoke all on public.daily_tips from anon, authenticated, public;
grant select (id, body, occasion, active, created_at, updated_at) on public.daily_tips to authenticated;
create policy daily_tips_read on public.daily_tips for select to authenticated
  using ((active and private.can_read_content()) or private.has_perm('announcements.manage'));

-- Create (p_id null) or edit a tip; turning one off is an edit (active = false).
create or replace function public.admin_tip_save(p_id uuid, p_body text, p_occasion text, p_active boolean) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('announcements.manage');
  v_body text := btrim(coalesce(p_body, ''));
  o public.daily_tips;
  n public.daily_tips;
begin
  if v_body = '' or char_length(v_body) > 300 or v_body ~ '[\x00-\x1f]' then raise exception 'invalid:body' using errcode = '22023'; end if;
  if p_occasion is null or p_occasion not in ('general','ramadan','semester_start','exams') then raise exception 'invalid:occasion' using errcode = '22023'; end if;
  if p_active is null then raise exception 'invalid:active' using errcode = '22023'; end if;
  if p_id is null then
    if (select count(*) from public.daily_tips) >= 1000 then raise exception 'limit:tips' using errcode = '22023'; end if;
    insert into public.daily_tips (body, occasion, active, created_by, updated_by) values (v_body, p_occasion, p_active, v_actor, v_actor) returning * into n;
    perform private.audit(v_actor, 'tip.create', 'tip', n.id::text, null, jsonb_build_object('body', n.body, 'occasion', n.occasion, 'active', n.active));
  else
    select * into o from public.daily_tips where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
    update public.daily_tips set body = v_body, occasion = p_occasion, active = p_active, updated_by = v_actor, updated_at = now() where id = p_id returning * into n;
    perform private.audit(v_actor, 'tip.update', 'tip', n.id::text,
      jsonb_build_object('body', o.body, 'occasion', o.occasion, 'active', o.active), jsonb_build_object('body', n.body, 'occasion', n.occasion, 'active', n.active));
  end if;
  return n.id;
end $$;
revoke all on function public.admin_tip_save(uuid, text, text, boolean) from public, anon;
grant execute on function public.admin_tip_save(uuid, text, text, boolean) to authenticated;

-- The first set (Q-65 c): general study advice, attributed to no one. The owner edits or turns off any.
insert into public.daily_tips (body, occasion) values
  ('ابدأ يومك بأهم مهمة قبل أن تنشغل بغيرها.', 'general'),
  ('راجع محاضرة اليوم في يومها، ولو عشر دقائق؛ فالمراجعة القريبة تثبّت أكثر.', 'general'),
  ('قسّم المهمة الكبيرة إلى خطوات صغيرة، وابدأ بأول خطوة الآن.', 'general'),
  ('اترك هاتفك بعيدًا خلال جلسة التركيز.', 'general'),
  ('خذ استراحة قصيرة بعد كل جلسة تركيز، ثم عد.', 'general'),
  ('اكتب أسئلتك عن الدرس، واسألها في المحاضرة القادمة.', 'general'),
  ('اشرح ما تعلّمته بكلماتك لنفسك أو لزميل؛ هكذا تعرف ما فهمته فعلًا.', 'general'),
  ('حدّد مكانًا ثابتًا للمذاكرة، فالعادة تسهّل البدء.', 'general'),
  ('النوم الكافي جزء من المذاكرة، لا وقت ضائع منها.', 'general'),
  ('راجع خطتك الأسبوعية في أول يوم من الأسبوع، وعدّلها في منتصفه.', 'general'),
  ('حلّ أسئلة سابقة؛ فهي تكشف ما تحتاج مراجعته.', 'general'),
  ('قليل دائم خير من كثير منقطع: ساعة كل يوم أنفع من ليلة كاملة قبل الامتحان.', 'general'),
  ('لا تؤجّل المهمة الصعبة؛ ابدأ بها وأنت في أنشط أوقاتك.', 'general'),
  ('رتّب ملفاتك أولًا بأول، فالبحث عنها وقت الامتحان مرهق.', 'general'),
  ('كافئ نفسك بعد إنجاز مهمة، ولو بشيء بسيط.', 'general'),
  ('في رمضان: اختر لمذاكرتك وقتًا تكون فيه أنشط، كبعد السحور أو بعد التراويح.', 'ramadan'),
  ('في رمضان: خفّف خطتك اليومية قليلًا، وحافظ على استمرارها.', 'ramadan'),
  ('في رمضان: نم جيدًا قبل الإفطار إن احتجت؛ فالتركيز يحتاج راحة.', 'ramadan'),
  ('بداية الفصل: أدخل جدولك ومواد الفصل الآن، تجد كل شيء في مكانه لاحقًا.', 'semester_start'),
  ('بداية الفصل: اعرف من الآن مواعيد الامتحانات ومكونات العلامة لكل مادة.', 'semester_start'),
  ('بداية الفصل: ضع لنفسك هدفًا واضحًا لهذا الفصل واكتبه.', 'semester_start'),
  ('أسبوع الامتحانات: راجع الملخصات والأسئلة السابقة أولًا، ثم التفاصيل.', 'exams'),
  ('أسبوع الامتحانات: نم مبكرًا ليلة الامتحان؛ السهر يضعف التركيز.', 'exams'),
  ('أسبوع الامتحانات: جهّز أدواتك ومكان الامتحان قبل اليوم بيوم.', 'exams');
