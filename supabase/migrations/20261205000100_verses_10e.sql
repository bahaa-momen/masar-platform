-- =============================================================================
-- Phase 10E — the verses page for the owner (plan claude/خطة-المرحلة10.md, Q-86 a: the owner pastes the text
-- from quran.com himself; a verse shows only after he approves it).
--
--   * section_verses: platform content (not a student's), one row per verse and the sections it heads.
--     Students read approved, active verses only (and only while they may read content); staff holding
--     announcements.manage read them all. Written only through admin_verse_save (audited).
--   * Seed: the 8 verses approved by the owner on 2026-11-15 (product/student/space/verses.json, Uthmani
--     text exactly as quran.com shows it), inserted as approved — the student sees exactly what she sees today.
--
-- N-2: production (older code) reads verses from its own bundled file, not from this table — ADDITIVE ONLY:
-- one new table, one function, one CHECK widened (audit target 'verse').
-- =============================================================================

alter table public.audit_log drop constraint if exists audit_log_target_kind_check;
alter table public.audit_log add constraint audit_log_target_kind_check
  check (target_kind in ('student','subscription','staff','settings','account','library','announcement','tip','verse'));

create table public.section_verses (
  id          uuid primary key default gen_random_uuid(),
  sections    text[] not null check (cardinality(sections) between 1 and 20 and array_position(sections, null) is null),
  surah       smallint not null check (surah between 1 and 114),
  ayah        text not null check (ayah ~ '^[0-9]{1,3}(-[0-9]{1,3})?$'),
  partial     boolean not null default false,
  body        text not null check (char_length(body) between 1 and 600 and body = btrim(body) and body !~ '[\x00-\x1f]'),
  ref         text not null check (char_length(ref) between 1 and 60 and ref = btrim(ref)),
  approved    boolean not null default false,
  active      boolean not null default true,
  position    smallint not null default 0 check (position between 0 and 999),
  created_by  uuid null references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_by  uuid null references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now()
);
alter table public.section_verses enable row level security;
revoke all on public.section_verses from anon, authenticated, public;
grant select (id, sections, surah, ayah, partial, body, ref, approved, active, position, created_at, updated_at) on public.section_verses to authenticated;
create policy section_verses_read on public.section_verses for select to authenticated
  using ((approved and active and private.can_read_content()) or private.has_perm('announcements.manage'));

-- the section names a verse can head (the student menu ids)
create or replace function private.verse_sections_ok(p text[]) returns boolean
language sql immutable as $$
  select p <@ array['home','courses','lectures','timetable','calendar','tasks','exams','planner','focus','grades','progress','library','review','notifications','space','assistant']::text[];
$$;
alter table public.section_verses add constraint section_verses_sections_known check (private.verse_sections_ok(sections));

insert into public.section_verses (sections, surah, ayah, partial, body, ref, position) values
  (array['home']::text[], 20, '114', true, 'وَقُل رَّبِّ زِدْنِى عِلْمًۭا', 'طه: ١١٤', 0),
  (array['courses','lectures']::text[], 96, '1', false, 'ٱقْرَأْ بِٱسْمِ رَبِّكَ ٱلَّذِى خَلَقَ', 'العلق: ١', 1),
  (array['library']::text[], 58, '11', true, 'يَرْفَعِ ٱللَّهُ ٱلَّذِينَ ءَامَنُوا۟ مِنكُمْ وَٱلَّذِينَ أُوتُوا۟ ٱلْعِلْمَ دَرَجَـٰتٍۢ', 'المجادلة: ١١', 2),
  (array['exams']::text[], 94, '5-6', false, 'فَإِنَّ مَعَ ٱلْعُسْرِ يُسْرًا ۝٥ إِنَّ مَعَ ٱلْعُسْرِ يُسْرًۭا', 'الشرح: ٥–٦', 3),
  (array['tasks','planner']::text[], 53, '39', false, 'وَأَن لَّيْسَ لِلْإِنسَـٰنِ إِلَّا مَا سَعَىٰ', 'النجم: ٣٩', 4),
  (array['grades','progress']::text[], 18, '30', true, 'إِنَّا لَا نُضِيعُ أَجْرَ مَنْ أَحْسَنَ عَمَلًا', 'الكهف: ٣٠', 5),
  (array['review']::text[], 39, '9', true, 'قُلْ هَلْ يَسْتَوِى ٱلَّذِينَ يَعْلَمُونَ وَٱلَّذِينَ لَا يَعْلَمُونَ', 'الزمر: ٩', 6),
  (array['focus']::text[], 29, '69', false, 'وَٱلَّذِينَ جَـٰهَدُوا۟ فِينَا لَنَهْدِيَنَّهُمْ سُبُلَنَا ۚ وَإِنَّ ٱللَّهَ لَمَعَ ٱلْمُحْسِنِينَ', 'العنكبوت: ٦٩', 7);
update public.section_verses set approved = true;

-- Create (p_id null) or edit a verse; approving, hiding and showing are edits too.
create or replace function public.admin_verse_save(p_id uuid, p_sections text[], p_surah integer, p_ayah text, p_partial boolean,
  p_body text, p_ref text, p_approved boolean, p_active boolean) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('announcements.manage');
  v_body text := btrim(coalesce(p_body, ''));
  v_ref text := btrim(coalesce(p_ref, ''));
  o public.section_verses;
  n public.section_verses;
begin
  if p_sections is null or cardinality(p_sections) = 0 or not private.verse_sections_ok(p_sections) then raise exception 'invalid:sections' using errcode = '22023'; end if;
  if p_surah is null or p_surah not between 1 and 114 then raise exception 'invalid:surah' using errcode = '22023'; end if;
  if p_ayah is null or p_ayah !~ '^[0-9]{1,3}(-[0-9]{1,3})?$' then raise exception 'invalid:ayah' using errcode = '22023'; end if;
  if v_body = '' or char_length(v_body) > 600 or v_body ~ '[\x00-\x1f]' then raise exception 'invalid:body' using errcode = '22023'; end if;
  if v_ref = '' or char_length(v_ref) > 60 then raise exception 'invalid:ref' using errcode = '22023'; end if;
  if p_approved is null or p_active is null or p_partial is null then raise exception 'invalid:flags' using errcode = '22023'; end if;
  if p_id is null then
    if (select count(*) from public.section_verses) >= 300 then raise exception 'limit:verses' using errcode = '22023'; end if;
    insert into public.section_verses (sections, surah, ayah, partial, body, ref, approved, active, position, created_by, updated_by)
      values (p_sections, p_surah, p_ayah, p_partial, v_body, v_ref, p_approved, p_active, (select coalesce(max(position) + 1, 0) from public.section_verses) % 1000, v_actor, v_actor)
      returning * into n;
    perform private.audit(v_actor, 'verse.create', 'verse', n.id::text, null,
      jsonb_build_object('sections', n.sections, 'ref', n.ref, 'approved', n.approved, 'active', n.active));
  else
    select * into o from public.section_verses where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
    update public.section_verses set sections = p_sections, surah = p_surah, ayah = p_ayah, partial = p_partial, body = v_body, ref = v_ref,
      approved = p_approved, active = p_active, updated_by = v_actor, updated_at = now() where id = p_id returning * into n;
    perform private.audit(v_actor, 'verse.update', 'verse', n.id::text,
      jsonb_build_object('sections', o.sections, 'body', o.body, 'ref', o.ref, 'approved', o.approved, 'active', o.active),
      jsonb_build_object('sections', n.sections, 'body', n.body, 'ref', n.ref, 'approved', n.approved, 'active', n.active));
  end if;
  return n.id;
end $$;
revoke all on function public.admin_verse_save(uuid, text[], integer, text, boolean, text, text, boolean, boolean) from public, anon;
grant execute on function public.admin_verse_save(uuid, text[], integer, text, boolean, text, text, boolean, boolean) to authenticated;
