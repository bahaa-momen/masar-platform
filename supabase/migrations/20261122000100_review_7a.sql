-- =============================================================================
-- Phase 7A — flashcards and spaced repetition (plan docs/phase7-plan.md §7A; Q-48 … Q-54, all (a)).
--
--   * flashcard_decks: the student's decks; a deck may name one of her courses (Q-49 a).
--   * flashcards: question / answer / topic, optionally one lecture (of the deck's course when the
--     deck has one), and the card's schedule (Q-48 a: simplified SM-2 with three answers —
--     again / hard / easy). The schedule is computed in the browser by tested pure rules
--     (product/student/review/model.ts) and saved together with the review by
--     public.flashcard_review(), in one transaction.
--   * card_reviews: the full review log (the Phase 0 acceptance criterion "السجل كامل"): when, which
--     answer, the interval before and after, and whether the card was new.
--   * review_settings (Q-53 a): one row per student — new cards per day (1–200, default 20).
-- All four are the STUDENT'S OWN CONTENT and follow the fixed pattern (P-17): owner +
-- private.can_read_content() / private.can_write_content(), NO staff policy (§34).
-- N-2: production (Phase 4 code) reads this same database — new tables only; the shared row
-- trigger keeps its behaviour for every earlier table.
-- =============================================================================

create table public.flashcard_decks (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  name        text not null check (char_length(name) between 1 and 120 and name = btrim(name)),
  description text not null default '' check (char_length(description) <= 1000),
  course_id   uuid null,
  archived_at timestamptz null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  constraint flashcard_decks_name_unique unique (owner, name),
  constraint decks_course_fk foreign key (owner, course_id)
    references public.courses (owner, id) on delete set null (course_id)
);
create index decks_course on public.flashcard_decks (owner, course_id) where course_id is not null;

create table public.flashcards (
  id               uuid primary key default gen_random_uuid(),
  owner            uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  deck_id          uuid not null,
  lecture_id       uuid null,
  front            text not null check (char_length(btrim(front)) between 1 and 2000 and char_length(front) <= 2000),
  back             text not null check (char_length(btrim(back)) between 1 and 2000 and char_length(back) <= 2000),
  topic            text not null default '' check (char_length(topic) <= 80 and topic = btrim(topic)),
  -- the schedule (Q-48 a). due_on null = a new card, never reviewed.
  reps             smallint not null default 0 check (reps between 0 and 10000),
  lapses           smallint not null default 0 check (lapses between 0 and 10000),
  interval_days    smallint not null default 0 check (interval_days between 0 and 365),
  ease             numeric(3,2) not null default 2.50 check (ease between 1.30 and 3.00),
  due_on           date null,
  last_reviewed_at timestamptz null,
  last_rating      text null check (last_rating in ('again','hard','easy')),
  review_count     integer not null default 0 check (review_count between 0 and 1000000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (owner, id),
  constraint cards_reviewed check ((review_count = 0) = (last_reviewed_at is null) and (last_reviewed_at is null) = (last_rating is null)
                                   and (last_reviewed_at is null) = (due_on is null)),
  constraint cards_deck_fk foreign key (owner, deck_id)
    references public.flashcard_decks (owner, id) on delete cascade,
  constraint cards_lecture_fk foreign key (owner, lecture_id)
    references public.lectures (owner, id) on delete set null (lecture_id)
);
create index cards_owner_due on public.flashcards (owner, due_on);
create index cards_deck on public.flashcards (deck_id);
create index cards_lecture on public.flashcards (owner, lecture_id) where lecture_id is not null;

create table public.card_reviews (
  id              uuid primary key default gen_random_uuid(),
  owner           uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  card_id         uuid not null,
  rating          text not null check (rating in ('again','hard','easy')),
  was_new         boolean not null,
  interval_before smallint not null check (interval_before between 0 and 365),
  interval_after  smallint not null check (interval_after between 0 and 365),
  due_after       date not null,
  -- the student's own day (her time zone) the review counts for: "new cards today", days studied
  reviewed_on     date not null,
  reviewed_at     timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (owner, id),
  constraint reviews_card_fk foreign key (owner, card_id)
    references public.flashcards (owner, id) on delete cascade
);
create index reviews_owner_at on public.card_reviews (owner, reviewed_at desc);
create index reviews_card on public.card_reviews (card_id, reviewed_at desc);

create table public.review_settings (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  new_per_day smallint not null default 20 check (new_per_day between 1 and 200),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner, id),
  unique (owner)
);

-- The shared academic trigger (3A … 6C), extended with the four new tables. Same behaviour for the others.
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
                                  when 'review_settings' then 1 end;
    execute format('select count(*) from public.%I where owner = $1', tg_table_name) into v_count using new.owner;
    if v_count >= v_limit then
      raise exception 'limit:%', tg_table_name using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger flashcard_decks_row before insert or update on public.flashcard_decks
  for each row execute function private.academic_row();
create trigger flashcards_row before insert or update on public.flashcards
  for each row execute function private.academic_row();
create trigger card_reviews_row before insert or update on public.card_reviews
  for each row execute function private.academic_row();
create trigger review_settings_row before insert or update on public.review_settings
  for each row execute function private.academic_row();

-- A deck's course can change only when none of its cards names a lecture of another course.
create or replace function private.deck_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.course_id is not null and new.course_id is distinct from old.course_id
     and exists (select 1 from public.flashcards f join public.lectures l on l.id = f.lecture_id
                  where f.deck_id = new.id and l.course_id <> new.course_id) then
    raise exception 'invalid:deck_lectures' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger flashcard_decks_rules before update on public.flashcard_decks
  for each row execute function private.deck_row();

-- A card's lecture belongs to the deck's course (when the deck has one).
create or replace function private.card_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_course uuid;
begin
  if new.lecture_id is not null and (tg_op = 'INSERT' or new.lecture_id is distinct from old.lecture_id or new.deck_id is distinct from old.deck_id) then
    select d.course_id into v_course from public.flashcard_decks d where d.id = new.deck_id and d.owner = new.owner;
    if v_course is not null and not exists (select 1 from public.lectures l where l.id = new.lecture_id and l.owner = new.owner and l.course_id = v_course) then
      raise exception 'invalid:card_lecture' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
create trigger flashcards_rules before insert or update on public.flashcards
  for each row execute function private.card_row();

revoke all on function private.academic_row(), private.deck_row(), private.card_row() from public, anon, authenticated;

alter table public.flashcard_decks enable row level security;
alter table public.flashcards      enable row level security;
alter table public.card_reviews    enable row level security;
alter table public.review_settings enable row level security;
revoke all on public.flashcard_decks, public.flashcards, public.card_reviews, public.review_settings from anon, authenticated, public;

grant select, delete on public.flashcard_decks to authenticated;
grant insert (name, description, course_id, archived_at) on public.flashcard_decks to authenticated;
grant update (name, description, course_id, archived_at) on public.flashcard_decks to authenticated;
grant select, delete on public.flashcards to authenticated;
grant insert (deck_id, lecture_id, front, back, topic) on public.flashcards to authenticated;
-- the schedule columns are written only through public.flashcard_review (security invoker, so
-- they must be updatable by the student — every value is checked by the table constraints)
grant update (deck_id, lecture_id, front, back, topic,
              reps, lapses, interval_days, ease, due_on, last_reviewed_at, last_rating, review_count) on public.flashcards to authenticated;
-- the log is append-only for the student: no update
grant select, delete on public.card_reviews to authenticated;
grant insert (card_id, rating, was_new, interval_before, interval_after, due_after, reviewed_on) on public.card_reviews to authenticated;
grant select, delete on public.review_settings to authenticated;
grant insert (new_per_day) on public.review_settings to authenticated;
grant update (new_per_day) on public.review_settings to authenticated;

create policy flashcard_decks_read on public.flashcard_decks for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy flashcard_decks_insert on public.flashcard_decks for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy flashcard_decks_update on public.flashcard_decks for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy flashcard_decks_delete on public.flashcard_decks for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy flashcards_read on public.flashcards for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy flashcards_insert on public.flashcards for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy flashcards_update on public.flashcards for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy flashcards_delete on public.flashcards for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy card_reviews_read on public.card_reviews for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy card_reviews_insert on public.card_reviews for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy card_reviews_update on public.card_reviews for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy card_reviews_delete on public.card_reviews for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

create policy review_settings_read on public.review_settings for select to authenticated
  using (owner = auth.uid() and private.can_read_content());
create policy review_settings_insert on public.review_settings for insert to authenticated
  with check (owner = auth.uid() and private.can_write_content());
create policy review_settings_update on public.review_settings for update to authenticated
  using (owner = auth.uid() and private.can_write_content()) with check (owner = auth.uid() and private.can_write_content());
create policy review_settings_delete on public.review_settings for delete to authenticated
  using (owner = auth.uid() and private.can_write_content());

-- One review = the card's new schedule + one log line, together or not at all.
-- p_seen = the card's review_count the browser computed from (a second click, or the same card
-- answered on another device meanwhile, is refused: 'invalid:stale'). p_day = the student's day.
-- Security invoker: RLS decides (read-only → nothing updated → 42501; another student's card → not found).
create or replace function public.flashcard_review(p_card uuid, p_seen integer, p_rating text, p_interval integer, p_ease numeric,
                                                   p_due date, p_day date) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v public.flashcards;
  v_lapse boolean;
begin
  if p_card is null or p_seen is null or p_rating is null or p_interval is null or p_ease is null or p_due is null or p_day is null
     or p_rating not in ('again','hard','easy') then
    raise exception 'invalid:review' using errcode = '22023';
  end if;
  -- the student's day is today somewhere (time zones), the due day is that day + the interval
  if abs(p_day - (now() at time zone 'UTC')::date) > 1 or p_due <> p_day + p_interval
     or (p_rating = 'again') <> (p_interval = 0) then
    raise exception 'invalid:review' using errcode = '22023';
  end if;
  select * into v from public.flashcards f where f.id = p_card;
  if not found then
    raise exception 'notFound:card' using errcode = 'P0002';
  end if;
  if v.review_count <> p_seen then
    raise exception 'invalid:stale' using errcode = '22023';
  end if;
  v_lapse := p_rating = 'again' and v.reps > 0;
  -- the count in the condition makes two answers to the same view of the card impossible
  update public.flashcards f
     set reps = case when p_rating = 'again' then 0 else least(f.reps + 1, 10000) end,
         lapses = case when v_lapse then least(f.lapses + 1, 10000) else f.lapses end,
         interval_days = p_interval, ease = p_ease, due_on = p_due,
         last_reviewed_at = now(), last_rating = p_rating, review_count = f.review_count + 1
   where f.id = p_card and f.review_count = p_seen;
  if not found then
    if exists (select 1 from public.flashcards f where f.id = p_card and f.review_count <> p_seen) then
      raise exception 'invalid:stale' using errcode = '22023';
    end if;
    raise exception 'readOnly' using errcode = '42501';
  end if;
  insert into public.card_reviews (card_id, rating, was_new, interval_before, interval_after, due_after, reviewed_on)
    values (p_card, p_rating, v.review_count = 0, v.interval_days, p_interval, p_due, p_day);
end $$;

revoke all on function public.flashcard_review(uuid, integer, text, integer, numeric, date, date) from public, anon;
grant execute on function public.flashcard_review(uuid, integer, text, integer, numeric, date, date) to authenticated;
