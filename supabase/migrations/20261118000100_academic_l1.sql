-- =============================================================================
-- Section L-1 — online and recorded lectures (plan docs/l1-plan.md; decisions L1-1 … L1-4).
--
--   * timetable_entries: how the slot is held (in person / online / blended) and its meeting link.
--   * lectures: the same for one lecture (a one-week exception is just this lecture's own value),
--     plus 'recorded' and the recording link (YouTube…). The time the student watches a recorded
--     lecture is a plan item linked to it (L1-2 a, table plan_items of 4B) — nothing new here.
--   * Links (L1-1 b): any web link the student pastes; only http(s) is stored (the app adds
--     https:// when the scheme is missing). Anything else (javascript:, data:, file:) is refused,
--     because a click on it could run code. At most 500 characters, no spaces.
--
-- N-2: production (Phase 4 code) reads and writes this same database — ADDITIVE ONLY:
--   * new columns with defaults (rows written by the old code get 'in_person' and no link);
--   * lectures_shift keeps its signature; every key is now optional ("absent = keep as is"), so the
--     old code's calls (id, starts_at, duration_minutes, room) behave exactly as before.
-- No new table: P-17 stays at 22, RLS policies unchanged (owner + content gate, no staff).
-- =============================================================================

alter table public.timetable_entries
  add column delivery    text not null default 'in_person' check (delivery in ('in_person','online','blended')),
  add column meeting_url text not null default ''
    check (meeting_url = '' or (char_length(meeting_url) <= 500 and meeting_url ~* '^https?://[^[:space:]]+$'));

alter table public.lectures
  add column delivery      text not null default 'in_person' check (delivery in ('in_person','online','blended','recorded')),
  add column meeting_url   text not null default ''
    check (meeting_url = '' or (char_length(meeting_url) <= 500 and meeting_url ~* '^https?://[^[:space:]]+$')),
  add column recording_url text not null default ''
    check (recording_url = '' or (char_length(recording_url) <= 500 and recording_url ~* '^https?://[^[:space:]]+$'));

-- The new content columns are writable like the other content columns (id, owner, course and
-- timestamps still are not). INSERT is granted on the whole table since 3B-1.
grant update (delivery, meeting_url) on public.timetable_entries to authenticated;
grant update (delivery, meeting_url, recording_url) on public.lectures to authenticated;

-- ---------------------------------------------------------------- Q-7 + L-1: move / update upcoming lectures in one step

-- Same function as 3B-1 (all or nothing, SECURITY INVOKER so RLS decides), extended:
-- p_items: [{"id": uuid, "starts_at"?: timestamptz, "duration_minutes"?: int, "room"?: text,
--            "delivery"?: text, "meeting_url"?: text}, ...] — an absent (or null) key keeps the
-- lecture's current value. The 3B-1 shape (all four keys) behaves exactly as before.
create or replace function public.lectures_shift(p_items jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_want integer;
  v_done integer;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 400 then
    raise exception 'invalid:items' using errcode = '22023';
  end if;
  select count(distinct x.id) into v_want from jsonb_to_recordset(p_items) as x(id uuid);
  if v_want <> jsonb_array_length(p_items) then
    raise exception 'invalid:items' using errcode = '22023';
  end if;
  update public.lectures l
     set starts_at        = coalesce(x.starts_at, l.starts_at),
         duration_minutes = coalesce(x.duration_minutes, l.duration_minutes),
         room             = coalesce(btrim(x.room), l.room),
         delivery         = coalesce(x.delivery, l.delivery),
         meeting_url      = coalesce(btrim(x.meeting_url), l.meeting_url)
    from jsonb_to_recordset(p_items) as x(id uuid, starts_at timestamptz, duration_minutes smallint, room text, delivery text, meeting_url text)
   where l.id = x.id;
  get diagnostics v_done = row_count;
  if v_done <> v_want then
    raise exception 'notFound:lectures' using errcode = 'P0002';
  end if;
  return v_done;
end $$;

revoke all on function public.lectures_shift(jsonb) from public, anon;
grant execute on function public.lectures_shift(jsonb) to authenticated;
