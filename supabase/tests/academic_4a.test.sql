-- =============================================================================
-- Phase 4A — focus settings, study sessions, pauses (plan docs/phase4-plan.md, Q-13 … Q-15).
-- Runs right after academic_3b2.test.sql in the same database: it reuses the tests.* helpers and
-- the accounts created there (Dana and Eli active, Fay pending, owner, supervisor).
-- Time passing is simulated by moving a session's stored times into the past as the database
-- owner (tests.shift; the study-time rules bind the API roles only, and that is tested too);
-- every step a student takes goes through the rules.
-- Fail-fast like the other files.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

-- Moves every stored time of a session (and its pauses) back by p_by. Test helper, database owner only.
create function tests.shift(p_session uuid, p_by interval) returns void language plpgsql as $$
begin
  update public.study_sessions set started_at = started_at - p_by, last_seen_at = last_seen_at - p_by,
         segment_started_at = segment_started_at - p_by where id = p_session;
  update public.session_pauses set paused_at = paused_at - p_by, resumed_at = resumed_at - p_by where session_id = p_session;
end $$;
-- Moves only the last beat of a session to p_at (simulates the page beating until then).
create function tests.beat_at(p_session uuid, p_at timestamptz) returns void language plpgsql as $$
begin
  update public.study_sessions set last_seen_at = p_at where id = p_session;
end $$;
revoke all on function tests.shift(uuid, interval), tests.beat_at(uuid, timestamptz) from public, anon, authenticated;

insert into tests.ids select 'dana_lec', id from public.lectures where owner = tests.id('dana') order by starts_at limit 1;
insert into tests.ids select 'dana_task4', id from public.tasks where owner = tests.id('dana') and course_id is not null order by created_at limit 1;

-- ---------------------------------------------------------------- 1. settings
select tests.login('dana');
set role authenticated;
insert into public.focus_settings (focus_minutes, short_break_minutes, long_break_minutes, long_break_every, daily_goal_minutes)
  values (50, 10, 20, 3, 120);
select tests.ok((select focus_minutes = 50 and sound and not auto_continue and weekly_goal_minutes is null and owner = auth.uid() from public.focus_settings),
  '4A: Dana saves her focus settings (defaults for the rest)');
select tests.throws($$insert into public.focus_settings (focus_minutes) values (25)$$, 'limit:focus_settings', 'settings: one row per student');
select tests.ok(tests.affected($$update public.focus_settings set weekly_goal_minutes = 900, auto_continue = true$$) = 1, 'settings: Dana changes her goals');
select tests.throws($$update public.focus_settings set focus_minutes = 2$$, 'check constraint', 'settings: focus 5–180 minutes');
select tests.throws($$update public.focus_settings set daily_goal_minutes = 5000$$, 'check constraint', 'settings: daily goal at most 24 hours');

-- ---------------------------------------------------------------- 2. a timer session: the server's times only
insert into public.study_sessions (course_id, started_at, ended_at, planned_minutes) values (tests.id('dana_course'), '2020-01-01 10:00+00', '2020-01-01 12:00+00', 50);
select tests.ok((select status = 'running' and source = 'timer' and ended_at is null and now() - started_at < interval '1 minute' and active_seconds = 0 and planned_minutes = 50
                   from public.study_sessions), '4A: a timer session starts now, whatever start or end the request sends');
reset role;
insert into tests.ids select 's1', id from public.study_sessions where owner = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.throws($$insert into public.study_sessions (course_id) values (null)$$, 'sessions_one_open', 'timer: one open session at a time');
select tests.throws(format($q$update public.study_sessions set active_seconds = 99999 where id = %L$q$, tests.id('s1')), 'permission denied', 'timer: actual time is never written by the student');
select tests.throws(format($q$update public.study_sessions set last_seen_at = now() + interval '1 day' where id = %L$q$, tests.id('s1')), 'permission denied', 'timer: the last beat is never written by the student');
select tests.throws(format($q$insert into public.session_pauses (owner, session_id, kind, paused_at) values (auth.uid(), %L, 'pause', now())$q$, tests.id('s1')), 'permission denied', 'timer: pauses are never written by the student');
reset role;
-- 20 minutes of study …
select tests.shift(tests.id('s1'), interval '20 minutes');
select tests.beat_at(tests.id('s1'), now());
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'paused' where id = %L$q$, tests.id('s1'))) = 1, '4A: pausing records a pause from now (step)');
select tests.ok((select status from public.study_sessions where id = tests.id('s1')) = 'paused'
  and tests.count(format($q$select * from public.session_pauses where session_id = %L and kind = 'pause' and resumed_at is null$q$, tests.id('s1'))) = 1, '4A: pausing records a pause from now');
select tests.ok(tests.affected(format($q$update public.study_sessions set started_at = now() - interval '5 hours' where id = %L$q$, tests.id('s1'))) = 1, 'timer: a start time sent later is ignored (step)');
select tests.ok((select now() - started_at < interval '21 minutes' from public.study_sessions where id = tests.id('s1')), 'timer: a start time sent later is ignored');
select tests.throws(format($q$update public.session_pauses set resumed_at = paused_at where session_id = %L$q$, tests.id('s1')), 'permission denied', 'timer: a pause cannot be shortened by the student');
reset role;
-- … then 10 minutes paused …
select tests.shift(tests.id('s1'), interval '10 minutes');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'running' where id = %L$q$, tests.id('s1'))) = 1, '4A: resuming closes the pause now (step)');
select tests.ok(tests.count(format($q$select * from public.session_pauses where session_id = %L and resumed_at is not null$q$, tests.id('s1'))) = 1, '4A: resuming closes the pause now');
reset role;
-- … then 5 more minutes of study, then a 5-minute Pomodoro break (cycle 1) …
select tests.shift(tests.id('s1'), interval '5 minutes');
select tests.beat_at(tests.id('s1'), now());
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'break', cycles = 1 where id = %L$q$, tests.id('s1'))) = 1, 'Q-15: a Pomodoro break is a pause of its own kind; the cycle is counted (step)');
select tests.ok((select status = 'break' and cycles = 1 from public.study_sessions where id = tests.id('s1'))
  and tests.count(format($q$select * from public.session_pauses where session_id = %L and kind = 'break' and resumed_at is null$q$, tests.id('s1'))) = 1, 'Q-15: a Pomodoro break is a pause of its own kind; the cycle is counted');
select tests.ok(tests.affected(format($q$update public.study_sessions set cycles = 0 where id = %L$q$, tests.id('s1'))) = 1, 'Q-15: the cycle count never goes back (step)');
select tests.ok((select cycles from public.study_sessions where id = tests.id('s1')) = 1, 'Q-15: the cycle count never goes back');
reset role;
select tests.shift(tests.id('s1'), interval '5 minutes');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'running' where id = %L$q$, tests.id('s1'))) = 1, 'Q-15: after a break a new focus interval starts now (step)');
select tests.ok((select now() - segment_started_at < interval '1 minute' from public.study_sessions where id = tests.id('s1')), 'Q-15: after a break a new focus interval starts now');
reset role;
-- … and 10 more minutes of study, then finish: 20 + 5 + 10 = 35 minutes of 50.
select tests.shift(tests.id('s1'), interval '10 minutes');
select tests.beat_at(tests.id('s1'), now());
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'finished', note = 'Ch. 2' where id = %L$q$, tests.id('s1'))) = 1, '4A: Dana finishes the session');
select tests.ok((select status = 'finished' and active_seconds between 2099 and 2103 and ended_at - started_at between interval '49 minutes 59 seconds' and interval '50 minutes 3 seconds' and note = 'Ch. 2'
                   from public.study_sessions where id = tests.id('s1')), 'Phase 0: actual time = duration minus every pause and break (35 of 50 minutes)');
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'running', ended_at = now(), started_at = now() - interval '9 hours', cycles = 9, note = 'Ch. 2-3' where id = %L$q$, tests.id('s1'))) = 1, 'timer: a finished session keeps its times; only its note and links change (step)');
select tests.ok((select status = 'finished' and active_seconds between 2099 and 2103 and cycles = 1 and note = 'Ch. 2-3' and ended_at - started_at < interval '51 minutes'
         from public.study_sessions where id = tests.id('s1')), 'timer: a finished session keeps its times; only its note and links change');

-- ---------------------------------------------------------------- 3. Q-13: the page goes away
insert into public.study_sessions (lecture_id) values (tests.id('dana_lec'));
reset role;
insert into tests.ids select 's2', id from public.study_sessions where owner = tests.id('dana') and status <> 'finished';
select tests.ok((select course_id = (select course_id from public.lectures where id = tests.id('dana_lec')) from public.study_sessions where id = tests.id('s2')),
  '4A: a session linked to a lecture is in the lecture''s course');
-- studied 30 minutes ago … the page beat until 10 minutes ago, then nothing (tab closed)
select tests.shift(tests.id('s2'), interval '30 minutes');
select tests.beat_at(tests.id('s2'), now() - interval '10 minutes');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'running' where id = %L$q$, tests.id('s2'))) = 1, 'Q-13: the next beat after a gap records an away pause and leaves the session paused (step)');
select tests.ok((select status from public.study_sessions where id = tests.id('s2')) = 'paused'
  and tests.count(format($q$select * from public.session_pauses where session_id = %L and kind = 'away' and resumed_at is null$q$, tests.id('s2'))) = 1, 'Q-13: the next beat after a gap records an away pause and leaves the session paused');
select tests.ok((select abs(extract(epoch from p.paused_at - (now() - interval '10 minutes'))) < 5 from public.session_pauses p where p.session_id = tests.id('s2') and p.kind = 'away'),
  'Q-13: the away pause starts at the last beat');
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'finished' where id = %L$q$, tests.id('s2'))) = 1, 'Q-13: finishing counts only up to the last beat (20 of 30 minutes) (step)');
select tests.ok((select active_seconds between 1198 and 1203 and abs(extract(epoch from ended_at - (now() - interval '10 minutes'))) < 5 from public.study_sessions where id = tests.id('s2')), 'Q-13: finishing counts only up to the last beat (20 of 30 minutes)');
select tests.ok(tests.count(format($q$select * from public.session_pauses where session_id = %L$q$, tests.id('s2'))) = 0, 'Q-13: the open away pause is not kept after the end');

-- stale session finished directly (no beat in between)
insert into public.study_sessions (task_id) values (tests.id('dana_task4'));
reset role;
insert into tests.ids select 's3', id from public.study_sessions where owner = tests.id('dana') and status <> 'finished';
select tests.shift(tests.id('s3'), interval '2 hours');
select tests.beat_at(tests.id('s3'), now() - interval '90 minutes');
select tests.login('dana');
set role authenticated;
select tests.ok((select course_id is not distinct from (select course_id from public.tasks where id = tests.id('dana_task4')) from public.study_sessions where id = tests.id('s3')),
  '4A: a session linked to a task is in the task''s course');
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'finished' where id = %L$q$, tests.id('s3'))) = 1, 'Q-13: a stale session finished later ends at its last beat (30 of 120 minutes) (step)');
select tests.ok((select active_seconds between 1798 and 1803 from public.study_sessions where id = tests.id('s3')), 'Q-13: a stale session finished later ends at its last beat (30 of 120 minutes)');

-- away, then resumed: the gap is not counted
insert into public.study_sessions (course_id) values (tests.id('dana_course'));
reset role;
insert into tests.ids select 's4', id from public.study_sessions where owner = tests.id('dana') and status <> 'finished';
select tests.shift(tests.id('s4'), interval '40 minutes');
select tests.beat_at(tests.id('s4'), now() - interval '30 minutes');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'running' where id = %L$q$, tests.id('s4'))) = 1, 'Q-13: a beat after a gap does not resume by itself (step)');
select tests.ok((select status from public.study_sessions where id = tests.id('s4')) = 'paused', 'Q-13: a beat after a gap does not resume by itself');
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'running' where id = %L$q$, tests.id('s4'))) = 1, 'Q-13: the student resumes explicitly (step)');
select tests.ok((select status from public.study_sessions where id = tests.id('s4')) = 'running', 'Q-13: the student resumes explicitly');
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'finished' where id = %L$q$, tests.id('s4'))) = 1, 'Q-13: the away gap is never counted (10 of 40 minutes) (step)');
select tests.ok((select active_seconds between 598 and 603 from public.study_sessions where id = tests.id('s4')), 'Q-13: the away gap is never counted (10 of 40 minutes)');

-- a deleted open session = discarded, with its pauses
insert into public.study_sessions (course_id) values (null);
select tests.ok(tests.affected($$update public.study_sessions set status = 'paused' where status = 'running'$$) = 1, 'timer: pause again');
select tests.ok(tests.affected($$delete from public.study_sessions where status = 'paused'$$) = 1, 'Q-13: Dana deletes an open session; its pauses go with it (step)');
select tests.ok(tests.count($$select * from public.session_pauses p where not exists (select 1 from public.study_sessions s where s.id = p.session_id)$$) = 0, 'Q-13: Dana deletes an open session; its pauses go with it');

-- 24 hours at most
insert into public.study_sessions (course_id) values (null);
reset role;
insert into tests.ids select 's5', id from public.study_sessions where owner = tests.id('dana') and status <> 'finished';
select tests.shift(tests.id('s5'), interval '25 hours');
select tests.beat_at(tests.id('s5'), now() - interval '1 minute');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.affected(format($q$update public.study_sessions set status = 'running' where id = %L$q$, tests.id('s5'))) = 1, 'timer: a session is closed at 24 hours (step)');
select tests.ok((select status = 'finished' and ended_at - started_at = interval '24 hours' and active_seconds = 86400 from public.study_sessions where id = tests.id('s5')), 'timer: a session is closed at 24 hours');
delete from public.study_sessions where id = tests.id('s5');

-- ---------------------------------------------------------------- 4. manual sessions (Q-14 a)
insert into public.study_sessions (source, course_id, started_at, ended_at) values ('manual', tests.id('dana_course'), now() - interval '3 days 2 hours', now() - interval '3 days');
select tests.ok((select status = 'finished' and active_seconds = 7200 from public.study_sessions where source = 'manual'), 'Q-14: a manual session counts its typed time and is finished');
select tests.throws($$insert into public.study_sessions (source, started_at, ended_at) values ('manual', now(), now() + interval '1 hour')$$, 'invalid:manual', 'Q-14: never in the future');
select tests.throws($$insert into public.study_sessions (source, started_at, ended_at) values ('manual', now() - interval '13 hours', now() - interval '30 minutes')$$, 'invalid:manual', 'Q-14: at most 12 hours');
select tests.throws($$insert into public.study_sessions (source, started_at) values ('manual', now() - interval '1 hour')$$, 'invalid:manual', 'Q-14: a start and an end are required');
select tests.throws($$insert into public.study_sessions (source, started_at, ended_at) values ('manual', now() - interval '3 days 1 hour', now() - interval '2 days 23 hours')$$, 'invalid:overlap', 'Q-14: never over another session');
select tests.throws(format($q$insert into public.study_sessions (source, started_at, ended_at) values ('manual', (select started_at + interval '1 minute' from public.study_sessions where id = %L), (select started_at + interval '10 minutes' from public.study_sessions where id = %L))$q$,
  tests.id('s1'), tests.id('s1')), 'invalid:overlap', 'Q-14: never over a timer session');
select tests.ok(tests.affected($$update public.study_sessions set ended_at = started_at + interval '90 minutes' where source = 'manual'$$) = 1, 'Q-14: a manual session can be corrected (step)');
select tests.ok((select active_seconds = 5400 from public.study_sessions where source = 'manual'), 'Q-14: a manual session can be corrected');
select tests.throws($$update public.study_sessions set source = 'timer' where source = 'manual'$$, 'permission denied', 'Q-14: a manual session stays manual');
insert into public.study_sessions (course_id) values (null);
select tests.throws($$insert into public.study_sessions (source, started_at, ended_at) values ('manual', now() - interval '1 hour', now())$$, 'invalid:overlap', 'Q-14: never over the running session');
delete from public.study_sessions where status <> 'finished';
select tests.throws(format($q$insert into public.study_sessions (lecture_id, task_id) values (%L, %L)$q$, tests.id('dana_lec'), tests.id('dana_task4')), 'sessions_one_link', 'rules: one lecture, task or exam at most');
select tests.throws($$insert into public.study_sessions (source, started_at, ended_at) values ('class', now() - interval '1 hour', now())$$, 'check constraint', 'rules: source from the approved set only');
select tests.throws($$insert into public.study_sessions (planned_minutes) values (0)$$, 'check constraint', 'rules: planned time 1–720 minutes');
select tests.throws($$insert into public.study_sessions (time_zone) values ('Europe/Paris')$$, 'check constraint', 'rules: time zone from the three supported ones (D-24)');
select tests.throws(format($q$update public.study_sessions set owner = %L where id = %L$q$, tests.id('eli'), tests.id('s1')), 'permission denied', 'rules: the owner of a session cannot be changed');
reset role;

-- ---------------------------------------------------------------- 5. Eli cannot reach Dana's rows (§42)
select tests.login('eli');
set role authenticated;
select tests.ok(tests.count('select * from public.study_sessions') = 0 and tests.count('select * from public.session_pauses') = 0 and tests.count('select * from public.focus_settings') = 0,
  'isolation 4A: Eli sees none of Dana''s sessions, pauses or settings');
select tests.ok(tests.count(format('select * from public.study_sessions where id = %L', tests.id('s1'))) = 0, 'isolation 4A: reading Dana''s session by id returns nothing');
select tests.ok(tests.affected(format($q$update public.study_sessions set note = 'x' where id = %L$q$, tests.id('s1'))) = 0
  and tests.affected($$update public.focus_settings set sound = false$$) = 0, 'isolation 4A: Eli cannot update Dana''s session or settings');
select tests.ok(tests.affected(format($q$delete from public.study_sessions where id = %L$q$, tests.id('s1'))) = 0
  and tests.affected($$delete from public.focus_settings$$) = 0, 'isolation 4A: Eli cannot delete Dana''s session or settings');
select tests.throws(format($q$insert into public.study_sessions (lecture_id) values (%L)$q$, tests.id('dana_lec')), 'foreign key', 'isolation 4A: Eli cannot link a session to Dana''s lecture');
select tests.throws(format($q$insert into public.study_sessions (course_id) values (%L)$q$, tests.id('dana_course')), 'foreign key', 'isolation 4A: Eli cannot add a session to Dana''s course');
select tests.throws(format($q$insert into public.study_sessions (owner) values (%L)$q$, tests.id('dana')), 'permission denied', 'isolation 4A: Eli cannot write a session as Dana');
-- Eli's own session cannot borrow Dana's task either
insert into public.study_sessions (course_id) values (null);
select tests.throws(format($q$update public.study_sessions set task_id = %L where status = 'running'$q$, tests.id('dana_task4')), 'foreign key', 'isolation 4A: Eli cannot relink his session to Dana''s task');
delete from public.study_sessions;
reset role;
select tests.ok((select note from public.study_sessions where id = tests.id('s1')) = 'Ch. 2-3' and (select count(*) from public.focus_settings where owner = tests.id('dana')) = 1,
  'isolation 4A: Dana''s rows unchanged after Eli''s attempts');

-- ---------------------------------------------------------------- 6. pending, anonymous and staff see nothing (§34)
-- 13L: a new account is on the free plan now (it reads and writes her own); the gate is tested with a suspended one.
update public.profiles set status = 'suspended' where id = tests.id('fay');
select tests.login('fay');
set role authenticated;
select tests.ok(tests.count('select * from public.study_sessions') = 0, 'gate 4A: a suspended student reads nothing');
select tests.throws($$insert into public.study_sessions (course_id) values (null)$$, 'row-level security', 'gate 4A: a suspended student cannot start a session');
select tests.throws($$insert into public.focus_settings (focus_minutes) values (25)$$, 'row-level security', 'gate 4A: a suspended student cannot save settings');
reset role;
update public.profiles set status = 'pending' where id = tests.id('fay');
set role anon;
select tests.throws($$select * from public.study_sessions$$, 'permission denied', 'anon 4A: no access to sessions');
select tests.throws($$select * from public.session_pauses$$, 'permission denied', 'anon 4A: no access to pauses');
select tests.throws($$select * from public.focus_settings$$, 'permission denied', 'anon 4A: no access to settings');
reset role;
select tests.login('owner', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.study_sessions') + tests.count('select * from public.session_pauses') + tests.count('select * from public.focus_settings') = 0,
  'privacy 4A: the owner at AAL2 sees no session, pause or setting');
select tests.ok(tests.affected(format($q$update public.study_sessions set note = 'x' where id = %L$q$, tests.id('s1'))) = 0, 'privacy 4A: the owner cannot edit a student''s session');
reset role;
select tests.login('sup', 'aal2');
set role authenticated;
select tests.ok(tests.count('select * from public.study_sessions') + tests.count('select * from public.focus_settings') = 0, 'privacy 4A: a supervisor sees no session and no setting');
reset role;

-- ---------------------------------------------------------------- 7. deleting linked rows keeps the sessions
select tests.login('dana');
set role authenticated;
insert into public.semesters (name, starts_on, ends_on) values ('Summer 4A', '2027-06-01', '2027-08-30');
insert into public.courses (semester_id, name, code) values ((select id from public.semesters where name = 'Summer 4A'), 'Optics', 'PH330');
insert into public.lectures (course_id, starts_at) select id, now() - interval '1 day' from public.courses where code = 'PH330';
insert into public.study_sessions (source, lecture_id, started_at, ended_at) select 'manual', id, now() - interval '20 days 1 hour', now() - interval '20 days' from public.lectures
  where course_id = (select id from public.courses where code = 'PH330');
select tests.ok(tests.affected($$delete from public.courses where code = 'PH330'$$) = 1, 'delete: deleting a course (and its lectures) keeps its study sessions, unlinked (step)');
select tests.ok(tests.count($$select * from public.study_sessions where source = 'manual' and active_seconds = 3600 and course_id is null and lecture_id is null$$) = 1, 'delete: deleting a course (and its lectures) keeps its study sessions, unlinked');
delete from public.semesters where name = 'Summer 4A';
select tests.ok(tests.affected(format($q$delete from public.study_sessions where id = %L$q$, tests.id('s3'))) = 1, 'delete: Dana deletes a finished session');
reset role;

-- ---------------------------------------------------------------- 8. limits
select tests.login('dana');
set role authenticated;
insert into public.study_sessions (course_id) values (null);
reset role;
insert into tests.ids select 's6', id from public.study_sessions where owner = tests.id('dana') and status <> 'finished';
insert into public.session_pauses (owner, session_id, kind, paused_at, resumed_at)
  select tests.id('dana'), tests.id('s6'), 'pause', now() - interval '1 hour', now() - interval '1 hour' from generate_series(1, 500);
select tests.login('dana');
set role authenticated;
select tests.throws(format($q$update public.study_sessions set status = 'paused' where id = %L$q$, tests.id('s6')), 'limit:session_pauses', 'limit: at most 500 pauses in a session');
delete from public.study_sessions where id = tests.id('s6');
reset role;

-- ---------------------------------------------------------------- 9. subscription states (D-04)
select tests.login('dana');
set role authenticated;
insert into public.study_sessions (course_id) values (null);
reset role;
-- 13L (owner's decision 2026-11-27): no read-only after expiry; she is back on the free plan and keeps
-- reading and writing (the write rules are the paid ones; the free limits are tested in free_13l).
update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = tests.id('dana') and status = 'active';
select tests.ok(private.access_state(tests.id('dana')) = 'free', '13L academic_4a: after expiry dana is on the free plan');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.study_sessions') > 0 and tests.count('select * from public.focus_settings') = 1, 'D-04 4A: read-only can still read sessions and settings');
reset role;
-- 13L: 'locked' no longer exists for students; an account the owner suspends is what reads nothing now.
update public.profiles set status = 'suspended' where id = tests.id('dana');
select tests.login('dana');
set role authenticated;
select tests.ok(tests.count('select * from public.study_sessions') = 0 and tests.count('select * from public.session_pauses') = 0, '13L/D-04 4A: suspended hides sessions and pauses');
reset role;
select tests.ok((select count(*) from public.study_sessions where owner = tests.id('dana')) = 6, '13L/D-04 4A: suspended keeps every session (nothing deleted)');
update public.subscriptions set expires_at = now() + interval '30 days' where student_id = tests.id('dana') and status = 'active';
update public.profiles set status = 'active' where id = tests.id('dana');
delete from public.study_sessions where owner = tests.id('dana') and status <> 'finished';

-- ---------------------------------------------------------------- 10. catalog: the fixed pattern, no staff policy
select tests.ok((select count(*) from pg_policies where schemaname = 'public' and tablename in ('focus_settings','study_sessions','session_pauses')) = 12,
  'catalog 4A: exactly 4 policies per table');
select tests.ok(not exists (
  select 1 from pg_policies where schemaname = 'public' and tablename in ('focus_settings','study_sessions','session_pauses')
     and (roles <> '{authenticated}'
          or (coalesce(qual, '') || coalesce(with_check, '')) ~ '(has_perm|is_staff|staff_members|perms_of)'
          or (coalesce(qual, '') || coalesce(with_check, '')) !~ 'owner = \( SELECT auth\.uid\(\) AS uid\)'
          or (cmd = 'SELECT' and qual !~ 'can_read_content')
          or (cmd = 'INSERT' and with_check !~ 'can_write_content')
          or (cmd = 'UPDATE' and (qual !~ 'can_write_content' or with_check !~ 'can_write_content'))
          or (cmd = 'DELETE' and qual !~ 'can_write_content'))), 'catalog 4A: every policy is owner + content gate, none mentions staff');
select tests.ok(not exists (
  select 1 from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('focus_settings','study_sessions','session_pauses') and grantee = 'anon'), 'catalog 4A: anon holds no rights');
select tests.ok(not exists (
  select 1 from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'session_pauses' and grantee = 'authenticated' and privilege_type <> 'SELECT')
  and not exists (select 1 from information_schema.column_privileges
   where table_schema = 'public' and table_name = 'study_sessions' and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE')
     and column_name in ('active_seconds','last_seen_at','segment_started_at','owner','id')),
  'catalog 4A: pauses are read-only for students; actual time, beats and focus intervals are never writable');
select tests.ok(not exists (select 1 from pg_roles where rolname in ('authenticated', 'anon') and (rolsuper or rolbypassrls)),
  'catalog 4A: the API roles are bound by RLS and by the study-time rules (neither superuser nor RLS-exempt)');
select tests.ok(not has_function_privilege('authenticated', 'private.session_flow()', 'execute') and not has_function_privilege('anon', 'private.session_flow()', 'execute'),
  'catalog 4A: the study-time trigger cannot be called by the API roles');

-- ---------------------------------------------------------------- summary
select format('PASS: %s assertions', count(*)) as result from tests.log;
