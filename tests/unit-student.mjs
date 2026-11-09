// Unit tests for Phase 1D pure logic: time zones (TZ-*), Hijri (H-*), app paths, mock data, D-04 data gate.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { requireTool } from '../scripts/resolve-tool.mjs';

const { mod: esbuild, dir } = requireTool('esbuild');
const out = path.join(os.tmpdir(), `unit-student-${process.pid}.mjs`);
await esbuild.build({
  stdin: {
    contents: [
      "export * from './src/lib/tz';",
      "export { parseHash } from './src/preview/router';",
      "export { parseAppHash, appHref, SECTIONS, GROUPS, BOTTOM_BAR } from './src/features/app/nav';",
      "export { buildMockData } from './src/services/data/mock/buildMockData';",
      "export { createMockRepositories } from './src/services/data/mock/mockRepositories';",
      "export { AccessDenied, SimulatedFailure } from './src/services/data/repositories';",
      "export { formatDate, localeTag } from './src/lib/format';",
      "export { accessFor } from './src/lib/access';",
      "export { findConflicts, lanes } from './src/lib/conflicts';",
    ].join('\n'),
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'esm', outfile: out, nodePaths: [dir], logLevel: 'error', loader: { '.json': 'json' },
});
const m = await import(pathToFileURL(out).href);
fs.rmSync(out);

const results = [];
const eq = (name, actual, expected) => results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), detail: `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}` });
const ok = (name, cond, detail = '') => results.push({ name, ok: Boolean(cond), detail });

const REF = new Date('2026-11-10T08:15:00Z');
const pick = (p) => ({ wd: p.weekday, h: p.hour, min: p.minute, d: p.day });

// A-2 reference clock in the three supported zones.
eq('A-2: reference in Hebron = Tuesday 10:15', pick(m.zonedParts(REF, 'Asia/Hebron')), { wd: 2, h: 10, min: 15, d: 10 });
eq('A-2: reference in Gaza = Tuesday 10:15', pick(m.zonedParts(REF, 'Asia/Gaza')), { wd: 2, h: 10, min: 15, d: 10 });
eq('A-2: reference in Amman = Tuesday 11:15', pick(m.zonedParts(REF, 'Asia/Amman')), { wd: 2, h: 11, min: 15, d: 10 });

// TZ-1: DST transitions come from the browser/ICU data, not hard-coded offsets.
eq('TZ-1: Hebron offset before the October change = +180', m.offsetMinutes(new Date('2026-10-23T22:00:00Z'), 'Asia/Hebron'), 180);
eq('TZ-1: Hebron offset after the October change = +120', m.offsetMinutes(new Date('2026-10-24T00:00:00Z'), 'Asia/Hebron'), 120);
eq('TZ-1: Hebron offset before the March change = +120', m.offsetMinutes(new Date('2026-03-27T12:00:00Z'), 'Asia/Hebron'), 120);
eq('TZ-1: Hebron offset after the March change = +180', m.offsetMinutes(new Date('2026-03-29T12:00:00Z'), 'Asia/Hebron'), 180);
eq('TZ-2: wall 08:00 on 2026-11-10 in Hebron = 06:00Z', m.instantFromWall(2026, 11, 10, 8, 0, 'Asia/Hebron').toISOString(), '2026-11-10T06:00:00.000Z');
eq('TZ-2: wall 08:00 on 2026-11-10 in Amman = 05:00Z', m.instantFromWall(2026, 11, 10, 8, 0, 'Asia/Amman').toISOString(), '2026-11-10T05:00:00.000Z');
eq('TZ-3: day key of 22:30Z on 2026-11-09 in Hebron is the next local day', m.dayKey(new Date('2026-11-09T22:30:00Z'), 'Asia/Hebron'), '2026-11-10');

// Week start (Saturday, Sunday, Monday).
eq('week: Saturday start for Tue 2026-11-10', m.startOfWeekKey('2026-11-10', 6), '2026-11-07');
eq('week: Sunday start for Tue 2026-11-10', m.startOfWeekKey('2026-11-10', 0), '2026-11-08');
eq('week: Monday start for Tue 2026-11-10', m.startOfWeekKey('2026-11-10', 1), '2026-11-09');
eq('week: key arithmetic across month end', m.addDaysKey('2026-11-28', 5), '2026-12-03');
eq('week: days between keys', m.daysBetweenKeys('2026-11-10', '2026-12-01'), 21);

// H-1..H-3: Hijri (Umm al-Qura) via Intl only.
const hijri = (d) => {
  const f = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Asia/Hebron' });
  const p = Object.fromEntries(f.formatToParts(d).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return `${parseInt(p.day, 10)}/${parseInt(p.month, 10)}/${parseInt(p.year, 10)}`;
};
eq('H-1: 2026-11-10 = 30 Jumada I 1448', hijri(REF), '30/5/1448');
eq('H-2: 2026-11-25 = 15 Jumada II 1448', hijri(new Date('2026-11-25T08:15:00Z')), '15/6/1448');
ok('H-3: Hijri support is detected from resolvedOptions().calendar', m.hijriSupported() === true);

// App paths (D-29a) — old routes unchanged.
eq('router: #app → app', m.parseHash('#app'), { route: 'app', section: null });
eq('router: #app/courses/c-cs201 → app', m.parseHash('#app/courses/c-cs201'), { route: 'app', section: null });
eq('router: #application stays not-found', m.parseHash('#application'), { route: 'notFound', section: null });
eq('app path: #app → null (redirect to home)', m.parseAppHash('#app'), null);
eq('app path: nested', m.parseAppHash('#app/courses/c-cs201/lectures'), { section: 'courses', rest: ['c-cs201', 'lectures'] });
eq('app path: encoded segment', m.appHref('library', 'sp-cs', 'c-cs201'), '#app/library/sp-cs/c-cs201');
eq('sitemap: 5 groups, 18 sections, 5 planned', [m.GROUPS.length, m.SECTIONS.length, m.SECTIONS.filter((s) => s.kind === 'planned').length], [5, 18, 5]);
eq('bottom bar: home, timetable, add, tasks, more', m.BOTTOM_BAR, ['home', 'timetable', 'add', 'tasks', 'more']);

// Mock data (deterministic, derived from reference + zone).
const base = { reference: REF, timeZone: 'Asia/Hebron', variant: 'full', scheme: 'gpa4', lang: 'ar' };
const d1 = m.buildMockData(base);
eq('mock: deterministic for the same inputs', JSON.stringify(m.buildMockData(base)) === JSON.stringify(d1), true);
eq('mock: counts (courses, timetable, tasks, exams, library lectures)', [d1.courses.length, d1.timetable.length, d1.tasks.length, d1.exams.length, d1.libraryLectures.length], [6, 18, 25, 6, 16]);
ok('mock: about 40 library files, metadata only', d1.libraryFiles.length >= 35 && d1.libraryFiles.length <= 45 && d1.libraryFiles.every((f) => /^DEMO-[A-Z]+\d+_L\d\d_\w+\.\w+$/.test(f.name)), `${d1.libraryFiles.length}`);
ok('mock: at least 4 overdue open tasks', d1.tasks.filter((x) => x.status === 'open' && new Date(x.dueAt) < REF).length >= 4);
eq('mock: 2 recurring tasks', d1.tasks.filter((x) => x.recurring).length, 2);
ok('mock: every exam is 2..20 days ahead', d1.exams.every((x) => { const days = (new Date(x.startsAt) - REF) / 864e5; return days > 1 && days < 21; }));
ok('mock: past lectures have a past status; future ones are upcoming', d1.lectures.every((l) => (new Date(l.endsAt) <= REF ? l.status !== 'upcoming' : l.status === 'upcoming')));
ok('mock: lecture history covers 3 weeks before the reference', d1.lectures.some((l) => (REF - new Date(l.startsAt)) / 864e5 > 20));
eq('mock: course codes use the DEMO- sentinel', d1.courses.every((c) => c.code.startsWith('DEMO-')), true);
eq('mock: instructors are text with a null id (D-21)', d1.courses.flatMap((c) => c.instructors).every((i) => typeof i.displayName === 'string' && i.instructorId === null), true);
const amman = m.buildMockData({ ...base, timeZone: 'Asia/Amman' });
const firstOn = (d, tz) => d.lectures.find((l) => m.dayKey(new Date(l.startsAt), tz) === '2026-11-10');
eq('mock: same wall time in another zone moves the instant (Amman, UTC+3, 1 h earlier than Hebron in November)', (new Date(firstOn(d1, 'Asia/Hebron').startsAt) - new Date(firstOn(amman, 'Asia/Amman').startsAt)) / 60000, 60);
eq('mock: before 23 Oct both zones are UTC+3, so the same wall time is the same instant', (new Date(d1.lectures[0].startsAt) - new Date(amman.lectures[0].startsAt)) / 60000, 0);
eq('mock: percentage scheme switches GPA sample', m.buildMockData({ ...base, scheme: 'pct100' }).gpa, { semester: 84.5, cumulative: 82.9, scheme: 'pct100' });
const en = m.buildMockData({ ...base, lang: 'en' });
ok('mock: English texts contain no Arabic letters', !/[؀-ۿ]/.test(JSON.stringify(en)));
const empty = m.buildMockData({ ...base, variant: 'empty' });
eq('mock: empty variant has profile but no academic records', [empty.courses.length, empty.tasks.length, empty.libraryFiles.length, empty.semester], [0, 0, 0, null]);


// Timetable conflicts (1D-4).
const conf = m.findConflicts(d1.timetable).map(([a, b]) => [a.courseId, b.courseId, a.weekday]);
eq('conflicts: exactly the intended MA203/CS250 Tuesday overlap', conf, [['c-ma203', 'c-cs250', 2]]);
eq('conflicts: touching slots (end = start) do not conflict', m.findConflicts([{ id: 'a', weekday: 1, start: '08:00', end: '09:00' }, { id: 'b', weekday: 1, start: '09:00', end: '10:00' }]).length, 0);
eq('conflicts: same time on different days do not conflict', m.findConflicts([{ id: 'a', weekday: 1, start: '08:00', end: '09:00' }, { id: 'b', weekday: 2, start: '08:00', end: '09:00' }]).length, 0);
const ln = m.lanes([{ id: 'a', weekday: 2, start: '10:00', end: '11:30' }, { id: 'b', weekday: 2, start: '11:00', end: '12:30' }, { id: 'c', weekday: 2, start: '13:00', end: '14:00' }]);
eq('lanes: overlapping slots side by side, a lone slot full width', [ln.get('a'), ln.get('b'), ln.get('c')], [{ lane: 0, of: 2 }, { lane: 1, of: 2 }, { lane: 0, of: 1 }]);

// Repositories honour D-04 on every call.
globalThis.__ACADEMIC_TEST__ = true;
globalThis.__studentDataCalls = 0;
let allow = true; let fail = false;
const repos = m.createMockRepositories({ data: () => d1, canRead: () => allow, delayMs: () => 0, fail: () => fail });
eq('repos: list courses while allowed', (await repos.courses.list()).length, 6);
allow = false;
let denied = false;
try { await repos.tasks.list(); } catch (e) { denied = e instanceof m.AccessDenied; }
eq('repos: AccessDenied once reading is no longer allowed', denied, true);
allow = true; fail = true;
let failed = false;
try { await repos.exams.list(); } catch (e) { failed = e instanceof m.SimulatedFailure; }
eq('repos: simulated failure', failed, true);
eq('repos: test counter counts every call', globalThis.__studentDataCalls, 3);
eq('repos: no write methods on any repository', Object.values(repos).flatMap((r) => Object.keys(r)).filter((k) => /^(create|update|delete|remove|save|add|set)/.test(k)), []);

// D-04 unchanged: exactly 72 h of read-only.
const exp = new Date('2026-11-01T00:00:00Z');
eq('D-04: 71:59 after expiry = readOnly', m.accessFor(exp, new Date(exp.getTime() + (72 * 60 - 1) * 60000)).state, 'readOnly');
eq('D-04: 72:00 after expiry = locked', m.accessFor(exp, new Date(exp.getTime() + 72 * 3600e3)).state, 'locked');

fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/unit-student.json', JSON.stringify(results, null, 2));
let bad = 0;
for (const r of results) { if (!r.ok) bad++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.detail}`}`); }
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
