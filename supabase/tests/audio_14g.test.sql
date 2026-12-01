-- =============================================================================
-- Phase 14G — lecture recordings: the owner's engines and longest recording (audited, settings.manage);
-- her page reads them; the coin kind «audio» is reserved like the others (paid only); a transcript is her
-- own content (P-17): saved and deleted by her, never seen by another student or by staff.
-- Runs after batch3_14h.test.sql.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.ok((select stt_providers = '{openai,elevenlabs}' and stt_max_minutes = 120 and (coin_prices ->> 'audio')::int = 2500 from public.platform_settings where id = 1), '14G: both engines allowed, 120 minutes, ceiling 2500');

select tests.login('owner', 'aal2');
set role authenticated;
select public.admin_stt_settings_set(array['elevenlabs'], 90);
select tests.ok((select providers = '["elevenlabs"]'::jsonb and max_minutes = 90 from (select (public.admin_stt_settings() ->> 'providers')::jsonb as providers, (public.admin_stt_settings() ->> 'max_minutes')::int as max_minutes) x), '14G: the owner chooses the engines and the longest recording');
select tests.throws($$select public.admin_stt_settings_set(array['whisperx'], 90)$$, 'invalid:providers', '14G: only known engines');
select tests.throws($$select public.admin_stt_settings_set(array['openai','openai'], 90)$$, 'invalid:providers', '14G: no engine twice');
select tests.throws($$select public.admin_stt_settings_set(array['openai'], 500)$$, 'invalid:minutes', '14G: 10–240 minutes');
select public.admin_stt_settings_set(array['openai','elevenlabs'], 120);
reset role;
select tests.ok(exists (select 1 from public.audit_log where action = 'settings.stt'), '14G: the change is in the audit log');

select tests.login('samiCO');
set role authenticated;
select tests.ok((public.my_stt_settings() ->> 'max_minutes')::int = 120 and (public.my_stt_settings() -> 'providers') ? 'elevenlabs', '14G: her page reads the engines and the limit');
select tests.throws($$select public.admin_stt_settings()$$, 'mfa_required', '14G: a student cannot read the admin settings');
insert into public.courses (semester_id, name) select id, 'دوائر 4' from public.semesters where name = 'فصل سامي';
insert into public.lecture_transcripts (course_id, title, body, provider, model, duration_seconds, language)
  select id, 'المحاضرة 1', 'الشحنة الكهربائية هي…', 'elevenlabs', 'scribe_v2', 2100, 'ar' from public.courses where name = 'دوائر 4';
select tests.ok(tests.count('select * from public.lecture_transcripts') = 1, '14G: she saves a transcript');
select tests.throws($$insert into public.lecture_transcripts (title, body, provider, model, duration_seconds) values ('x', 'y', 'deepgram', 'm', 10)$$, 'lecture_transcripts_provider_check', '14G: a known engine');
select tests.throws($$update public.lecture_transcripts set provider = 'openai'$$, 'permission denied', '14G: the engine is not hers to change');
reset role;

select tests.login('nourFL');
set role authenticated;
select tests.ok(tests.count('select * from public.lecture_transcripts') = 0, '14G: another student sees no transcript of hers');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.lecture_transcripts') = 0, '14G: staff see no transcript (D-05)');
reset role;
select tests.login('samiCO');
set role authenticated;
select tests.ok(tests.affected($$delete from public.lecture_transcripts$$) = 1, '14G: she deletes her transcript');
reset role;
