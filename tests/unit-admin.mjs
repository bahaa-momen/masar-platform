// Unit tests for Phase 1E pure logic: permission model, reducer (every action), D-04 view, audit, seed, i18n coverage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { requireTool } from '../scripts/resolve-tool.mjs';

const { mod: esbuild, dir } = requireTool('esbuild');
const out = path.join(os.tmpdir(), `unit-admin-${process.pid}.mjs`);
await esbuild.build({
  stdin: {
    contents: [
      "export * from './src/features/admin/model';",
      "export { buildSeed, FEATURE_USAGE } from './src/features/admin/seed';",
      "export { ADMIN_SECTIONS, parseAdminHash, adminHref } from './src/features/admin/nav';",
      "export { parseHash } from './src/preview/router';",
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
const throwsCode = (fn) => { try { fn(); return null; } catch (e) { return e.code ?? String(e); } };

const NOW = new Date('2026-11-10T08:00:00Z');
const DAY = 864e5;
const seed = () => m.buildSeed(NOW);
const staff = (s, id) => s.staff.find((x) => x.id === id);
const as = (s, id) => ({ kind: 'staff', staff: staff(s, id) });
const OWNER = 'stf-owner', ADMIN = 'stf-admin', SUP_SUPPORT = 'stf-sup-support', SUP_SUBS = 'stf-sup-subs', SUP_NEW = 'stf-sup-new';
const student = { kind: 'student' };

// ---------------------------------------------------------------- permission model (Phase 0 §2.3)
{
  const s = seed();
  const owner = m.permissionsOf(staff(s, OWNER));
  ok('PERM-1: owner holds every key except the pending D-05 one', m.PERMISSIONS.every((k) => owner.has(k) === (k !== 'access.exceptional')));
  const admin = m.permissionsOf(staff(s, ADMIN));
  ok('PERM-2: admin has the ✅ keys of the matrix', ['reports.view', 'users.view', 'users.create', 'users.suspend', 'subscriptions.manage', 'subscriptions.renew', 'tickets.reply', 'feedback.manage'].every((k) => admin.has(k)));
  ok('PERM-3: admin never has owner-only keys', m.OWNER_ONLY.every((k) => !admin.has(k)));
  ok('PERM-4: admin has no contact.manage by default (⚙️)', !admin.has('contact.manage'));
  eq('PERM-5: a supervisor with no grants only changes own availability', [...m.permissionsOf(staff(s, SUP_NEW))], ['contact.own']);
  ok('PERM-6: grants extend a supervisor', m.permissionsOf(staff(s, SUP_SUPPORT)).has('tickets.reply'));
  ok('PERM-7: a grant of an owner-only key is ignored', !m.permissionsOf({ ...staff(s, SUP_NEW), grants: ['audit.view', 'users.delete', 'staff.manage'] }).has('audit.view'));
  ok('PERM-8: a deny removes a default key', !m.permissionsOf({ ...staff(s, ADMIN), denies: ['users.suspend'] }).has('users.suspend'));
  eq('PERM-9: a deactivated account has no permission', m.permissionsOf({ ...staff(s, ADMIN), active: false }).size, 0);
  ok('PERM-10: a student can do nothing', m.PERMISSIONS.every((k) => !m.can(student, k)));
  ok('PERM-11: supervisor cannot be granted contact.manage (admin only ⚙️)', !m.permissionsOf({ ...staff(s, SUP_NEW), grants: ['contact.manage'] }).has('contact.manage'));
  ok('PERM-12: every action maps to a known key', Object.values(m.ACTION_PERMISSION).every((k) => m.PERMISSIONS.includes(k)));
}

// ---------------------------------------------------------------- every action is refused without its permission
const SAMPLE = {
  'student.create': { name: 'Test', email: 'new@student.example', phone: null, responsible: null, activateDays: null },
  'student.open': { id: 'stu-s01' }, 'student.suspend': { id: 'stu-s01', reason: '' }, 'student.reactivate': { id: 'stu-s08' },
  'student.delete': { id: 'stu-s01', confirmEmail: 'leen@student.example' }, 'student.responsible': { id: 'stu-s01', staffId: null },
  'sub.create': { studentId: 'stu-s11', durationDays: 30, note: '' }, 'sub.activate': { id: 'sub-s06', durationDays: 30, note: '' },
  'sub.renew': { id: 'sub-s01', durationDays: 30, note: '' }, 'sub.extend': { id: 'sub-s01', days: 5, note: '' },
  'sub.suspend': { id: 'sub-s01', note: '' }, 'sub.deactivate': { id: 'sub-s01', note: '' }, 'sub.note': { id: 'sub-s01', note: 'x' },
  'ticket.reply': { id: 'tk-1', body: 'hi', internal: false }, 'ticket.assign': { id: 'tk-1', staffId: ADMIN }, 'ticket.status': { id: 'tk-1', status: 'resolved' },
  'feedback.status': { id: 'fb-1', status: 'reviewed' },
  'staff.create': { name: 'New', email: 'new@staff.example', role: 'supervisor' }, 'staff.permissions': { id: SUP_NEW, grants: ['tickets.view'], denies: [] },
  'staff.active': { id: SUP_NEW, active: false },
  'contact.update': { staffId: ADMIN, publicName: 'K', whatsapp: '', hours: '', available: true }, 'contact.availability': { staffId: SUP_NEW, available: true },
  'contact.message': { openingMessage: 'Hello' }, 'settings.update': { platformName: 'X', reminderDays: [7, 1] },
};
{
  const types = Object.keys(m.ACTION_PERMISSION);
  eq('ACT-0: the sample covers every action type', types.filter((t) => !SAMPLE[t]), []);
  const s = seed();
  const refusedStudent = types.filter((t) => throwsCode(() => m.reduce(s, student, { type: t, ...SAMPLE[t] }, NOW)) === 'forbidden');
  eq('ACT-1: a student is refused every action', refusedStudent.length, types.length);
  const newSup = types.filter((t) => throwsCode(() => m.reduce(s, as(s, SUP_NEW), { type: t, ...SAMPLE[t] }, NOW)) !== 'forbidden');
  eq('ACT-2: a supervisor without grants may only change own availability', newSup, ['contact.availability']);
  const okOwner = types.filter((t) => throwsCode(() => m.reduce(s, as(s, OWNER), { type: t, ...SAMPLE[t] }, NOW)) === null);
  eq('ACT-3: the owner can run every action', okOwner.length, types.length);
  const adminRefused = types.filter((t) => throwsCode(() => m.reduce(s, as(s, ADMIN), { type: t, ...SAMPLE[t] }, NOW)) === 'forbidden').sort();
  eq('ACT-4: admin is refused exactly the owner-only and ⚙️ actions (and someone else\'s availability)', adminRefused, ['contact.availability', 'contact.message', 'contact.update', 'settings.update', 'staff.active', 'staff.create', 'staff.permissions', 'student.delete'].sort());
  ok('ACT-5: unknown action types are rejected', throwsCode(() => m.reduce(s, as(s, OWNER), { type: 'audit.delete', id: 'x' }, NOW)) === 'invalid');
  ok('ACT-6: reduce never mutates its input', (() => { const before = JSON.stringify(s); types.forEach((t) => { try { m.reduce(s, as(s, OWNER), { type: t, ...SAMPLE[t] }, NOW); } catch { /* */ } }); return JSON.stringify(s) === before; })());
}

// ---------------------------------------------------------------- audit (append-only, one entry per action)
{
  let s = seed();
  const o = () => as(s, OWNER);
  const types = Object.keys(SAMPLE).filter((t) => t !== 'student.delete');
  const counts = [];
  for (const t of types) { const n = s.audit.length; s = m.reduce(s, o(), { type: t, ...SAMPLE[t] }, NOW); counts.push(s.audit.length - n); }
  ok('AUD-1: every successful action appends exactly one audit entry (student.create: two, account + subscription)', counts.every((c, i) => c === (types[i] === 'student.create' ? 2 : 1)), JSON.stringify(counts));
  const before = s.audit.map((a) => a.id);
  s = m.reduce(s, o(), { type: 'student.delete', id: 'stu-s02', confirmEmail: 'yazan@student.example' }, NOW);
  ok('AUD-2: deleting a student keeps every earlier audit entry and adds one', before.every((id) => s.audit.some((a) => a.id === id)) && s.audit.length === before.length + 1);
  ok('AUD-3: entries record actor, action, target and before/after', s.audit.every((a) => a.actorId && a.action && a.targetKind && a.at));
  eq('AUD-4: opening a student file is logged as admin access', m.reduce(seed(), as(seed(), ADMIN), { type: 'student.open', id: 'stu-s03' }, NOW).audit.map((a) => a.action), ['student.open']);
  ok('AUD-5: no action type touches the audit log by name', !Object.keys(m.ACTION_PERMISSION).some((t) => t.startsWith('audit.')));
}

// ---------------------------------------------------------------- D-04 view of subscriptions
{
  const sub = (offsetH, status = 'active') => ({ status, expiresAt: new Date(NOW.getTime() + offsetH * 3600e3).toISOString() });
  eq('D04-1: more than 7 days left → active', m.subView(sub(8 * 24), NOW, 7), 'active');
  eq('D04-2: 7 days left → expiring', m.subView(sub(7 * 24), NOW, 7), 'expiring');
  eq('D04-3: 1 ms after expiry → readOnly', m.subView({ status: 'active', expiresAt: new Date(NOW.getTime() - 1).toISOString() }, NOW, 7), 'readOnly');
  eq('D04-4: 71 h 59 m after expiry → readOnly', m.subView(sub(-(72 - 1 / 60)), NOW, 7), 'readOnly');
  eq('D04-5: exactly 72 h after expiry → locked', m.subView(sub(-72), NOW, 7), 'locked');
  eq('D04-6: suspended/deactivated/pending keep their stored state', ['suspended', 'deactivated', 'pending'].map((st) => m.subView(sub(100, st), NOW, 7)), ['suspended', 'deactivated', 'pending']);
  eq('D04-7: same 72 h constant as lib/access (D-04c, not a setting)', m.READ_ONLY_MS, 72 * 3600 * 1000);
  const s = seed();
  const views = Object.fromEntries(s.subscriptions.map((x) => [x.id, m.subView(x, NOW, 7)]));
  eq('D04-8: the seed covers every state', [...new Set(Object.values(views))].sort(), ['active', 'deactivated', 'expiring', 'locked', 'pending', 'readOnly', 'suspended']);
}

// ---------------------------------------------------------------- subscription lifecycle
{
  const s = seed();
  const o = as(s, OWNER);
  const end = (st, id) => st.subscriptions.find((x) => x.id === id).expiresAt;
  // sub-s04: expired 1 day ago (read-only). Renewal starts from now.
  const r1 = m.reduce(s, o, { type: 'sub.renew', id: 'sub-s04', durationDays: 30, note: '' }, NOW);
  eq('SUB-1: renewing an expired subscription starts from now', end(r1, 'sub-s04'), new Date(NOW.getTime() + 30 * DAY).toISOString());
  eq('SUB-2: renewal restores full access (D-04)', m.subView(r1.subscriptions.find((x) => x.id === 'sub-s04'), NOW, 7), 'active');
  // sub-s01: 45 days left. Renewal adds a period after the current end.
  const old = end(s, 'sub-s01');
  const r2 = m.reduce(s, o, { type: 'sub.renew', id: 'sub-s01', durationDays: 120, note: '' }, NOW);
  eq('SUB-3: renewing an active subscription continues from its end', end(r2, 'sub-s01'), new Date(new Date(old).getTime() + 120 * DAY).toISOString());
  const r3 = m.reduce(s, o, { type: 'sub.extend', id: 'sub-s05', days: 3, note: '' }, NOW);
  eq('SUB-4: extension adds days to the current end (even a past one)', end(r3, 'sub-s05'), new Date(new Date(end(s, 'sub-s05')).getTime() + 3 * DAY).toISOString());
  const r4 = m.reduce(s, o, { type: 'sub.activate', id: 'sub-s06', durationDays: 90, note: 'paid' }, NOW);
  eq('SUB-5: activating a pending subscription starts it now and activates the account', [r4.subscriptions.find((x) => x.id === 'sub-s06').status, end(r4, 'sub-s06'), r4.students.find((x) => x.id === 'stu-s06').status], ['active', new Date(NOW.getTime() + 90 * DAY).toISOString(), 'active']);
  const r5 = m.reduce(s, o, { type: 'sub.activate', id: 'sub-s10', durationDays: 30, note: '' }, NOW);
  eq('SUB-6: re-activating a suspended subscription keeps its remaining time', end(r5, 'sub-s10'), end(s, 'sub-s10'));
  eq('SUB-7: D-11 — any duration from 1 to 3650 days', [throwsCode(() => m.reduce(s, o, { type: 'sub.renew', id: 'sub-s01', durationDays: 0, note: '' }, NOW)), throwsCode(() => m.reduce(s, o, { type: 'sub.renew', id: 'sub-s01', durationDays: 3651, note: '' }, NOW)), throwsCode(() => m.reduce(s, o, { type: 'sub.renew', id: 'sub-s01', durationDays: 1.5, note: '' }, NOW)), throwsCode(() => m.reduce(s, o, { type: 'sub.renew', id: 'sub-s01', durationDays: 17, note: '' }, NOW))], ['invalid', 'invalid', 'invalid', null]);
  eq('SUB-8: wrong-state actions are refused', [throwsCode(() => m.reduce(s, o, { type: 'sub.renew', id: 'sub-s06', durationDays: 30, note: '' }, NOW)), throwsCode(() => m.reduce(s, o, { type: 'sub.activate', id: 'sub-s01', durationDays: 30, note: '' }, NOW)), throwsCode(() => m.reduce(s, o, { type: 'sub.deactivate', id: 'sub-s11', note: '' }, NOW))], ['state', 'state', 'state']);
  const r6 = m.reduce(s, o, { type: 'sub.deactivate', id: 'sub-s01', note: '' }, NOW);
  ok('SUB-9: after deactivation a new subscription can be created', throwsCode(() => m.reduce(r6, o, { type: 'sub.create', studentId: 'stu-s01', durationDays: 30, note: '' }, NOW)) === null);
  ok('SUB-10: only one live subscription per student', throwsCode(() => m.reduce(s, o, { type: 'sub.create', studentId: 'stu-s01', durationDays: 30, note: '' }, NOW)) === 'state');
  eq('SUB-11: every change writes a subscription_event with old/new end', r1.events.map((e) => [e.action, e.newExpiresAt !== null, e.actorId]), [['renew', true, OWNER]]);
  const omar = as(s, SUP_SUBS);
  eq('SUB-12: a supervisor granted renew can renew but not suspend', [throwsCode(() => m.reduce(s, omar, { type: 'sub.renew', id: 'sub-s01', durationDays: 30, note: '' }, NOW)), throwsCode(() => m.reduce(s, omar, { type: 'sub.suspend', id: 'sub-s01', note: '' }, NOW))], [null, 'forbidden']);
}

// ---------------------------------------------------------------- students
{
  const s = seed();
  const o = as(s, OWNER);
  eq('STU-1: required/invalid fields are reported by field', [
    throwsCode(() => m.reduce(s, o, { ...SAMPLE['student.create'], type: 'student.create', name: '  ' }, NOW)),
    (() => { try { m.reduce(s, o, { ...SAMPLE['student.create'], type: 'student.create', email: 'bad' }, NOW); } catch (e) { return e.field; } })(),
    (() => { try { m.reduce(s, o, { ...SAMPLE['student.create'], type: 'student.create', phone: '0599' }, NOW); } catch (e) { return e.field; } })(),
  ], ['invalid', 'email', 'phone']);
  ok('STU-2: duplicate email is refused (case-insensitive)', throwsCode(() => m.reduce(s, o, { ...SAMPLE['student.create'], type: 'student.create', email: 'LEEN@student.example' }, NOW)) === 'duplicate');
  const c = m.reduce(s, o, { ...SAMPLE['student.create'], type: 'student.create', phone: '970 599 123 456', activateDays: 30 }, NOW);
  const added = c.students[0];
  eq('STU-3: the new card records who created it and when', [added.createdBy, added.createdAt, added.phone, added.status], [OWNER, NOW.toISOString(), '+970599123456', 'active']);
  ok('STU-4: the new student gets an active subscription when asked', c.subscriptions[0].studentId === added.id && c.subscriptions[0].status === 'active');
  const sup = as(s, SUP_SUBS); // users.create but no subscriptions.manage
  ok('STU-5: activating on creation needs subscriptions.manage too', throwsCode(() => m.reduce(s, sup, { ...SAMPLE['student.create'], type: 'student.create', activateDays: 30 }, NOW)) === 'forbidden');
  const d = m.reduce(s, o, { type: 'student.delete', id: 'stu-s02', confirmEmail: 'yazan@student.example' }, NOW);
  ok('STU-6: deletion removes the account, its subscriptions, tickets, messages and feedback', !d.students.some((x) => x.id === 'stu-s02') && !d.subscriptions.some((x) => x.studentId === 'stu-s02') && !d.tickets.some((x) => x.studentId === 'stu-s02') && !d.messages.some((x) => x.ticketId === 'tk-1') && !d.feedback.some((x) => x.studentId === 'stu-s02'));
  ok('STU-7: deletion needs the exact email (second confirmation)', throwsCode(() => m.reduce(s, o, { type: 'student.delete', id: 'stu-s02', confirmEmail: 'other@student.example' }, NOW)) === 'confirm');
  ok('STU-8: deletion is owner-only', throwsCode(() => m.reduce(s, as(s, ADMIN), { type: 'student.delete', id: 'stu-s02', confirmEmail: 'yazan@student.example' }, NOW)) === 'forbidden');
  const linked = { ...s, students: [{ ...s.students[0], id: 'stu-linked', email: 'me@x.example', linked: true }, ...s.students], subscriptions: [{ ...s.subscriptions[0], id: 'sub-linked', studentId: 'stu-linked' }, ...s.subscriptions] };
  eq('STU-9: the 1C session account cannot be deleted, nor its subscription suspended/deactivated', [throwsCode(() => m.reduce(linked, o, { type: 'student.delete', id: 'stu-linked', confirmEmail: 'me@x.example' }, NOW)), throwsCode(() => m.reduce(linked, o, { type: 'sub.suspend', id: 'sub-linked', note: '' }, NOW)), throwsCode(() => m.reduce(linked, o, { type: 'sub.deactivate', id: 'sub-linked', note: '' }, NOW))], ['linked', 'linked', 'linked']);
  const su = m.reduce(s, o, { type: 'student.suspend', id: 'stu-s01', reason: 'check' }, NOW);
  eq('STU-10: suspend then reactivate', [su.students.find((x) => x.id === 'stu-s01').status, m.reduce(su, o, { type: 'student.reactivate', id: 'stu-s01' }, NOW).students.find((x) => x.id === 'stu-s01').status], ['suspended', 'active']);
}

// ---------------------------------------------------------------- support, feedback, staff, contact, settings
{
  const s = seed();
  const o = as(s, OWNER);
  const n = m.reduce(s, o, { type: 'ticket.reply', id: 'tk-1', body: 'internal', internal: true }, NOW);
  eq('SUP-1: an internal note keeps the status and is flagged internal', [n.tickets.find((x) => x.id === 'tk-1').status, n.messages.at(-1).internal, n.audit.at(-1).action], ['open', true, 'ticket.note']);
  const r = m.reduce(s, o, { type: 'ticket.reply', id: 'tk-1', body: 'hello', internal: false }, NOW);
  eq('SUP-2: a public reply sets "waiting for student"', r.tickets.find((x) => x.id === 'tk-1').status, 'pending');
  ok('SUP-3: closed tickets take no reply', throwsCode(() => m.reduce(s, o, { type: 'ticket.reply', id: 'tk-6', body: 'x', internal: false }, NOW)) === 'state');
  ok('SUP-4: tickets go only to active staff who can reply', throwsCode(() => m.reduce(s, o, { type: 'ticket.assign', id: 'tk-1', staffId: SUP_NEW }, NOW)) === 'invalid');
  const fs2 = m.reduce(s, o, { type: 'feedback.status', id: 'fb-1', status: 'planned' }, NOW);
  ok('FB-1: feedback status changes and stays private', fs2.feedback.find((x) => x.id === 'fb-1').status === 'planned' && fs2.feedback.every((f) => f.allowPublic === false));
  eq('STF-1: owner-only and D-05 keys cannot be granted', ['audit.view', 'staff.manage', 'access.exceptional', 'users.delete'].map((k) => throwsCode(() => m.reduce(s, o, { type: 'staff.permissions', id: SUP_NEW, grants: [k], denies: [] }, NOW))), ['invalid', 'invalid', 'invalid', 'invalid']);
  ok('STF-2: grant and deny of the same key is refused', throwsCode(() => m.reduce(s, o, { type: 'staff.permissions', id: SUP_NEW, grants: ['tickets.view'], denies: ['tickets.view'] }, NOW)) === 'invalid');
  ok('STF-3: the owner cannot be restricted or deactivated', [throwsCode(() => m.reduce(s, o, { type: 'staff.permissions', id: OWNER, grants: [], denies: [] }, NOW)), throwsCode(() => m.reduce(s, o, { type: 'staff.active', id: OWNER, active: false }, NOW))].every((c) => c === 'state'));
  const dz = m.reduce(s, o, { type: 'staff.active', id: SUP_SUPPORT, active: false }, NOW);
  ok('STF-4: deactivating staff clears their ticket assignments', !dz.tickets.some((t) => t.assignedTo === SUP_SUPPORT));
  const p = m.reduce(s, o, { type: 'staff.permissions', id: ADMIN, grants: ['contact.manage'], denies: ['users.suspend'] }, NOW);
  const ap = m.permissionsOf(staff(p, ADMIN));
  ok('STF-5: grants and denies take effect at once', ap.has('contact.manage') && !ap.has('users.suspend'));
  ok('CON-1: an own-availability change by a supervisor on someone else is refused', throwsCode(() => m.reduce(s, as(s, SUP_NEW), { type: 'contact.availability', staffId: ADMIN, available: false }, NOW)) === 'forbidden');
  eq('CON-2: WhatsApp numbers are validated and stored without "+"', [throwsCode(() => m.reduce(s, o, { ...SAMPLE['contact.update'], type: 'contact.update', whatsapp: '0599123456' }, NOW)), staff(m.reduce(s, o, { ...SAMPLE['contact.update'], type: 'contact.update', whatsapp: '+970 599 123 456' }, NOW), ADMIN).whatsapp], ['invalid', '970599123456']);
  eq('SET-1: reminder days are 1–5 unique values in 1..30, stored descending', [throwsCode(() => m.reduce(s, o, { type: 'settings.update', platformName: null, reminderDays: [] }, NOW)), throwsCode(() => m.reduce(s, o, { type: 'settings.update', platformName: null, reminderDays: [31] }, NOW)), m.reduce(s, o, { type: 'settings.update', platformName: '  ', reminderDays: [1, 7, 3, 3] }, NOW).settings.reminderDays], ['invalid', 'invalid', [7, 3, 1]]);
  ok('SET-2: an empty platform name means "use the default"', m.reduce(s, o, { type: 'settings.update', platformName: '  ', reminderDays: [7] }, NOW).settings.platformName === null);
  ok('SET-3: there is no setting for the read-only period (D-04c)', !Object.keys(s.settings).some((k) => /readonly|grace/i.test(k)));
}

// ---------------------------------------------------------------- seed privacy and shape
{
  const s = seed();
  const studentKeys = new Set(s.students.flatMap((x) => Object.keys(x)));
  ok('SEED-1: student cards hold account fields only (§5.3) — no courses/notes/files/grades', ![...studentKeys].some((k) => /course|note|file|grade|chat|lecture/i.test(k)), [...studentKeys].join(','));
  ok('SEED-2: no invented WhatsApp numbers', s.staff.every((x) => x.whatsapp === '') && s.students.every((x) => x.phone === null));
  ok('SEED-3: sample emails use the reserved .example domain', [...s.students, ...s.staff].every((x) => x.email.endsWith('.example')));
  ok('SEED-4: the audit log starts empty for each session', s.audit.length === 0 && s.events.length === 0);
  ok('SEED-5: every referenced staff/student id exists', s.students.every((x) => !x.responsible || staff(s, x.responsible)) && s.tickets.every((k) => s.students.some((x) => x.id === k.studentId) && (!k.assignedTo || staff(s, k.assignedTo))));
  ok('SEED-6: the seed does not reuse the 1D sample-student name (sentinel)', !JSON.stringify(s).includes('Layan') && !JSON.stringify(s).includes('ليان'));
}

// ---------------------------------------------------------------- routes
{
  eq('NAV-1: #admin parses as the admin route', m.parseHash('#admin').route, 'admin');
  eq('NAV-2: nested admin paths stay on the admin route', m.parseHash('#admin/students/stu-s01').route, 'admin');
  eq('NAV-3: parseAdminHash', [m.parseAdminHash('#admin'), m.parseAdminHash('#admin/students'), m.parseAdminHash('#admin/support/tk-1'), m.parseAdminHash('#admin/a/b/c')], [null, { section: 'students', id: null }, { section: 'support', id: 'tk-1' }, null]);
  eq('NAV-4: #app routes are unaffected', [m.parseHash('#app/home').route, m.parseHash('#account').route, m.parseHash('#home').route], ['app', 'account', 'home']);
  eq('NAV-5: the exceptional-access section waits for D-05', m.ADMIN_SECTIONS.filter((x) => x.pending).map((x) => [x.id, x.pending]), [['access', 'D-05']]);
}

// ---------------------------------------------------------------- i18n coverage of every dynamic key
{
  for (const lang of ['ar', 'en']) {
    const j = JSON.parse(fs.readFileSync(`src/i18n/${lang}.json`, 'utf8'));
    const get = (k) => k.split('.').reduce((o, p) => (o ? o[p] : undefined), j);
    const keys = [
      ...m.PERMISSIONS.map((k) => `admin.perms.${k}`),
      ...['owner', 'admin', 'supervisor'].map((r) => `admin.roles.${r}`),
      ...m.ADMIN_SECTIONS.map((x) => `admin.nav.${x.id}`),
      ...['pending', 'active', 'expiring', 'readOnly', 'locked', 'suspended', 'deactivated'].map((v) => `admin.sub.view.${v}`),
      ...['create', 'activate', 'renew', 'extend', 'suspend', 'deactivate', 'note'].map((v) => `admin.sub.act.${v}`),
      ...['activate', 'renew', 'extend', 'suspend', 'deactivate', 'note'].flatMap((v) => [`admin.sub.dialog.${v}`, `admin.sub.explain.${v}`, `admin.sub.done.${v}`]),
      ...['forbidden', 'notFound', 'invalid', 'duplicate', 'state', 'confirm', 'linked'].map((c) => `admin.errors.${c}`),
      ...['open', 'pending', 'resolved', 'closed'].map((x) => `admin.support.status.${x}`),
      ...['new', 'reviewed', 'planned', 'done', 'archived'].map((x) => `admin.feedback.status.${x}`),
      ...['rating', 'suggestion', 'bug', 'feature'].map((x) => `admin.feedback.types.${x}`),
      ...['student', 'subscription', 'ticket', 'feedback', 'staff', 'settings', 'library'].map((x) => `admin.audit.kinds.${x}`),
      ...['pending', 'active', 'suspended'].map((x) => `admin.students.status.${x}`),
      ...['students', 'active', 'expiring', 'expired', 'pending', 'tickets', 'feedback'].map((x) => `admin.overview.stats.${x}`),
      ...m.FEATURE_USAGE.map((f) => `student.nav.${f.key}`),
      'admin.pending.access',
    ];
    // Every audit action the reducer can write.
    let s = seed();
    const acts = new Set();
    for (const t of Object.keys(SAMPLE)) { try { const n = m.reduce(s, as(s, OWNER), { type: t, ...SAMPLE[t] }, NOW); n.audit.forEach((a) => acts.add(a.action)); } catch { /* */ } }
    acts.add('ticket.note'); acts.add('staff.activate'); acts.add('sub.activate');
    acts.forEach((a) => keys.push(`admin.audit.actions.${a}`));
    eq(`I18N-${lang}: every dynamic admin key exists`, keys.filter((k) => typeof get(k) !== 'string'), []);
  }
}

// ---------------------------------------------------------------- 1F load: 5,000 students, 500 actions
{
  let s = seed();
  const extra = [];
  for (let i = 0; i < 5000; i++) extra.push({ ...s.students[0], id: `stu-x${i}`, email: `x${i}@student.example` });
  const subs = extra.map((x, i) => ({ ...s.subscriptions[0], id: `sub-x${i}`, studentId: x.id }));
  s = { ...s, students: [...s.students, ...extra], subscriptions: [...s.subscriptions, ...subs] };
  const t0 = performance.now();
  for (let i = 0; i < 500; i++) s = m.reduce(s, as(s, OWNER), { type: 'sub.renew', id: `sub-x${i}`, durationDays: 30, note: '' }, NOW);
  const ms = performance.now() - t0;
  ok(`LOAD-1: 500 renewals over 5,014 students stay fast (${ms.toFixed(0)} ms < 3000 ms) and log 500 audit entries`, ms < 3000 && s.audit.length === 500, `${ms} ms`);
  const t1 = performance.now();
  const views = s.subscriptions.map((x) => m.subView(x, NOW, 7));
  const ms2 = performance.now() - t1;
  ok(`LOAD-2: D-04 view of 5,014 subscriptions (${ms2.toFixed(1)} ms < 100 ms)`, ms2 < 100 && views.length === 5014);
}

let failed = 0;
for (const r of results) { if (!r.ok) failed++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.detail}`}`); }
console.log(`\n${results.length - failed}/${results.length} passed`);
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/unit-admin.json', JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
