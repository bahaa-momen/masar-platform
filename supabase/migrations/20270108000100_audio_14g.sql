-- =============================================================================
-- Phase 14G (plan claude/خطة-14G.md, approved 2026-12-01 18:14; P-5 a, G-1…G-6): a lecture recording → text
-- → organised notes. The speech-to-text is another company's (Anthropic's models do not hear audio):
-- OpenAI (gpt-4o-transcribe) and/or ElevenLabs (Scribe), the owner chooses in the admin which may be used
-- (both now, to compare on a real lecture — the 4A test — then one). Paid plans only (G-4; P-10), coins at
-- the real cost (P-13) with their own ceiling «audio». N-2: additive only.
--   * platform_settings.stt_providers (which may be used; the first is the default; OpenAI only at first —
--     the owner's ElevenLabs key is postponed (2026-12-02), he adds it from the admin later), stt_max_minutes (G-2:
--     ≤ 120 by default, the owner may lower or raise it, 10–240).
--   * coin kind «audio» (ceiling 2500) in ai_reserve and admin_coins_settings_set (copies of 14A-4's with
--     only that word added).
--   * lecture_transcripts: the text of a recording, HER OWN content (P-17): staff never see it.
--   * my_stt_settings() for her page; admin_stt_settings / admin_stt_settings_set (settings.manage, audited).
-- =============================================================================

alter table public.platform_settings
  add column if not exists stt_providers text[] not null default '{openai}'
    check (cardinality(stt_providers) between 1 and 2 and stt_providers <@ array['openai','elevenlabs']::text[]),
  add column if not exists stt_max_minutes smallint not null default 120 check (stt_max_minutes between 10 and 240);
update public.platform_settings set coin_prices = coin_prices || '{"audio": 2500}'::jsonb where id = 1 and not (coin_prices ? 'audio');
alter table public.platform_settings alter column coin_prices set default '{"chat": 300, "generate": 400, "photo": 400, "exam": 1000, "summary": 1000, "small": 50, "audio": 2500}'::jsonb;

create table public.lecture_transcripts (
  id               uuid primary key default gen_random_uuid(),
  owner            uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  course_id        uuid null,
  lecture_id       uuid null,
  file_id          uuid null,
  title            text not null check (char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200),
  body             text not null check (char_length(btrim(body)) between 1 and 400000 and char_length(body) <= 400000),
  provider         text not null check (provider in ('openai','elevenlabs')),
  model            text not null check (char_length(model) between 1 and 80),
  duration_seconds integer not null check (duration_seconds between 1 and 21600),
  language         text null check (language is null or language ~ '^[a-z]{2,3}$'),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (owner, id),
  constraint transcripts_course_fk foreign key (owner, course_id) references public.courses (owner, id) on delete set null (course_id),
  constraint transcripts_lecture_fk foreign key (owner, lecture_id) references public.lectures (owner, id) on delete set null (lecture_id),
  constraint transcripts_file_fk foreign key (owner, file_id) references public.files (owner, id) on delete set null (file_id)
);
create index lecture_transcripts_owner on public.lecture_transcripts (owner, lecture_id, created_at desc);

-- The shared academic trigger (as in batch 3), with the new table and its limit. Same behaviour for the others.
create or replace function private.academic_row() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_limit integer;
  v_count integer;
  v_course uuid;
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
                                  when 'personal_space' then 1
                                  when 'file_texts' then 10000
                                  when 'ai_summaries' then 2000
                                  when 'ai_conversations' then 1000 when 'ai_messages' then 40000
                                  when 'study_rhythm' then 1 when 'lecture_reviews' then 30000
                                  when 'study_guides' then 2000
                                  when 'mock_exams' then 500
                                  when 'mind_maps' then 1000 when 'notebook_pages' then 3000 when 'uni_links' then 200 when 'ai_feedback' then 20000
                                  when 'lecture_transcripts' then 2000 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  -- 13M-1: the free plan's course limit (the owner's number; nothing is ever deleted)
  if private.is_free(new.owner) then
    if tg_table_name = 'courses' then
      if new.archived_at is null and new.status = 'in_progress'
         and exists (select 1 from public.semesters s where s.owner = new.owner and s.id = new.semester_id and s.is_current)
         and (tg_op = 'INSERT' or not private.course_running(old.id))
         and private.running_courses(new.owner) >= private.free_course_limit() then
        raise exception 'limit:courses' using errcode = '22023';
      end if;
      if tg_op = 'UPDATE' and old.archived_at is not null and new.archived_at is not null then
        raise exception 'limit:archived' using errcode = '22023';
      end if;
    elsif tg_table_name <> 'semesters' then
      v_course := nullif(to_jsonb(new) ->> 'course_id', '')::uuid;
      if v_course is not null then
        if exists (select 1 from public.courses c where c.id = v_course and c.archived_at is not null) then
          raise exception 'limit:archived' using errcode = '22023';
        end if;
        if private.running_courses(new.owner) > private.free_course_limit() and private.course_running(v_course) then
          raise exception 'limit:courses' using errcode = '22023';
        end if;
      end if;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function private.academic_row() from public, anon, authenticated;

create trigger lecture_transcripts_row before insert or update on public.lecture_transcripts for each row execute function private.academic_row();
alter table public.lecture_transcripts enable row level security;
revoke all on public.lecture_transcripts from anon, authenticated, public;
grant select, delete on public.lecture_transcripts to authenticated;
grant insert (course_id, lecture_id, file_id, title, body, provider, model, duration_seconds, language) on public.lecture_transcripts to authenticated;
grant update (title, body) on public.lecture_transcripts to authenticated;
create policy lecture_transcripts_read on public.lecture_transcripts for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy lecture_transcripts_insert on public.lecture_transcripts for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy lecture_transcripts_update on public.lecture_transcripts for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy lecture_transcripts_delete on public.lecture_transcripts for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- 14A-4's reserve with the coin kind «audio» added (nothing else changed)
create or replace function public.ai_reserve(p_kind text, p_micros bigint, p_model text, p_coin_kind text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  s public.platform_settings;
  v_id bigint;
  v_free boolean := false;
  v_small boolean := false;
  v_month_from timestamptz := private.ai_month_start();
  st record;
  v_from_month integer;
  p_coins integer := 0;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('test','generate','summary','chat') then raise exception 'invalid:kind' using errcode = '22023'; end if;
  if p_micros is null or p_micros < 0 or p_micros > 5000000 then raise exception 'invalid:estimate' using errcode = '22023'; end if;
  if p_model is null or char_length(p_model) not between 1 and 80 then raise exception 'invalid:model' using errcode = '22023'; end if;
  if p_coin_kind is not null and p_coin_kind not in ('chat','generate','summary','exam','photo','audio') then raise exception 'invalid:coins' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id = 1;
  perform pg_advisory_xact_lock(hashtextextended('ai:' || v_uid::text, 0));
  if p_kind = 'test' then
    perform private.require('settings.manage');
  else
    if exists (select 1 from public.staff_members where user_id = v_uid) then raise exception 'forbidden' using errcode = '42501'; end if;
    if not s.ai_enabled then raise exception 'ai:off' using errcode = '22023'; end if;
    if not private.can_write_content() then raise exception 'ai:readonly' using errcode = '42501'; end if;
    if not exists (select 1 from public.ai_consents c where c.user_id = v_uid and c.version >= private.ai_consent_version()) then
      raise exception 'ai:consent' using errcode = '22023';
    end if;
    v_free := private.is_free(v_uid);
    v_small := p_kind = 'chat' and p_coin_kind is null;
    if not v_small then
      -- P-10: heavy work is for paid plans with the assistant
      if v_free then raise exception 'ai:free' using errcode = '22023'; end if;
      if not private.plan_allows_ai(v_uid) then raise exception 'ai:plan' using errcode = '22023'; end if;
      p_coins := private.coins_for(p_micros, private.coin_price(p_coin_kind));
    else
      -- P-11: small questions, a number a day; a paid student goes on for a coin each
      if not v_free and not private.plan_allows_ai(v_uid) then raise exception 'ai:plan' using errcode = '22023'; end if;
      if private.small_today(v_uid) >= (case when v_free then s.small_daily_free else s.small_daily_paid end) then
        if v_free then raise exception 'ai:small' using errcode = '22023'; end if;
        p_coins := private.coins_for(p_micros, private.coin_price('small'));
      end if;
    end if;
    if p_coins > 0 then
      select * into st from private.coins_state(v_uid);
      if st.month_left + st.extra < p_coins then raise exception 'ai:coins' using errcode = '22023'; end if;
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:platform', 0));
  if private.ai_platform_micros(v_month_from) + p_micros > s.ai_budget_cents::bigint * 10000 then raise exception 'ai:budget' using errcode = '22023'; end if;
  insert into public.ai_usage (user_id, kind, model, reserved_micros, small, coin_kind) values (v_uid, p_kind, p_model, p_micros, v_small, case when v_small then 'small' else p_coin_kind end) returning id into v_id;
  if p_coins > 0 then
    v_from_month := least(p_coins, st.month_left);
    if v_from_month > 0 then
      insert into public.coin_ledger (user_id, delta, pool, reason, usage_id) values (v_uid, -v_from_month, 'month', 'spend', v_id);
    end if;
    if p_coins - v_from_month > 0 then
      insert into public.coin_ledger (user_id, delta, pool, reason, usage_id) values (v_uid, -(p_coins - v_from_month), 'extra', 'spend', v_id);
    end if;
  end if;
  return v_id;
end $$;

-- 14A-4's settings save with «audio» allowed (nothing else changed)
create or replace function public.admin_coins_settings_set(p_prices jsonb, p_plans jsonb, p_small_free integer, p_small_paid integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('pricing.manage');
  v_before jsonb := public.admin_coins_settings();
  k text;
  e record;
begin
  if p_prices is null or jsonb_typeof(p_prices) <> 'object' then raise exception 'invalid:prices' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_prices) loop
    if k not in ('chat','generate','summary','exam','photo','small','audio') or jsonb_typeof(p_prices -> k) <> 'number'
       or (p_prices ->> k)::numeric <> floor((p_prices ->> k)::numeric) or (p_prices ->> k)::integer not between 0 and 10000 then
      raise exception 'invalid:prices' using errcode = '22023';
    end if;
  end loop;
  if p_plans is null or jsonb_typeof(p_plans) <> 'object' then raise exception 'invalid:plans' using errcode = '22023'; end if;
  for e in select key, value from jsonb_each(p_plans) loop
    if jsonb_typeof(e.value) <> 'number' or (e.value::text)::numeric <> floor((e.value::text)::numeric) or (e.value::text)::integer not between 0 and 100000
       or not exists (select 1 from public.plans where id::text = e.key) then
      raise exception 'invalid:plans' using errcode = '22023';
    end if;
  end loop;
  if p_small_free is null or p_small_free not between 0 and 200 or p_small_paid is null or p_small_paid not between 0 and 1000 then
    raise exception 'invalid:small' using errcode = '22023';
  end if;
  update public.platform_settings set coin_prices = '{"chat": 0, "generate": 0, "summary": 0, "exam": 0, "photo": 0, "small": 0, "audio": 0}'::jsonb || p_prices,
         small_daily_free = p_small_free, small_daily_paid = p_small_paid where id = 1;
  update public.plans p set ai_coins_month = (p_plans ->> p.id::text)::integer where p_plans ? p.id::text;
  perform private.audit(v_actor, 'settings.coins', 'settings', 'coins', v_before - 'packs', public.admin_coins_settings() - 'packs');
end $$;

-- Her page: which engines she may use, the longest recording, and the ceiling of an «audio» operation.
create or replace function public.my_stt_settings() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('providers', to_jsonb(s.stt_providers), 'max_minutes', s.stt_max_minutes,
                            'ceiling', coalesce((s.coin_prices ->> 'audio')::integer, 0), 'coin_micros', s.coin_micros)
    from public.platform_settings s where s.id = 1 and auth.uid() is not null;
$$;
revoke all on function public.my_stt_settings() from public, anon;
grant execute on function public.my_stt_settings() to authenticated;

create or replace function public.admin_stt_settings() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require('settings.manage');
  return (select jsonb_build_object('providers', to_jsonb(stt_providers), 'max_minutes', stt_max_minutes) from public.platform_settings where id = 1);
end $$;
create or replace function public.admin_stt_settings_set(p_providers text[], p_max_minutes integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('settings.manage');
  v_before jsonb := public.admin_stt_settings();
begin
  if p_providers is null or cardinality(p_providers) not between 1 and 2 or not (p_providers <@ array['openai','elevenlabs']::text[])
     or cardinality(p_providers) <> (select count(distinct x) from unnest(p_providers) x) then
    raise exception 'invalid:providers' using errcode = '22023';
  end if;
  if p_max_minutes is null or p_max_minutes not between 10 and 240 then raise exception 'invalid:minutes' using errcode = '22023'; end if;
  update public.platform_settings set stt_providers = p_providers, stt_max_minutes = p_max_minutes where id = 1;
  perform private.audit(v_actor, 'settings.stt', 'settings', 'stt', v_before, public.admin_stt_settings());
end $$;
revoke all on function public.admin_stt_settings(), public.admin_stt_settings_set(text[], integer) from public, anon;
grant execute on function public.admin_stt_settings(), public.admin_stt_settings_set(text[], integer) to authenticated;
