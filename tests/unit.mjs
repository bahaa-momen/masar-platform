// Unit tests for pure logic (no browser): routing, WhatsApp links, formatting, validation, D-04 access rule, simulated auth.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { requireTool } from '../scripts/resolve-tool.mjs';

const { mod: esbuild, dir } = requireTool('esbuild');
const out = path.join(os.tmpdir(), `unit-${process.pid}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from './src/lib/whatsapp'; export * from './src/lib/format'; export * from './src/lib/validation'; export { parseHash } from './src/preview/router'; export * from './src/lib/access'; export * from './src/config/subscription'; export { createMockAuth } from './src/services/auth/mockAuth'; export { AuthError } from './src/services/auth/types';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'esm', outfile: out, nodePaths: [dir], logLevel: 'error',
});
const m = await import(pathToFileURL(out).href);
fs.rmSync(out);

const results = [];
const eq = (name, actual, expected) => results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), detail: `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}` });

// Routing
eq('router: empty hash → home', m.parseHash(''), { route: 'home', section: null });
eq('router: #subscribe → page', m.parseHash('#subscribe'), { route: 'subscribe', section: null });
eq('router: #faq → home section', m.parseHash('#faq'), { route: 'home', section: 'faq' });
eq('router: #design-system → gallery', m.parseHash('#design-system'), { route: 'design-system', section: null });
eq('router: unknown → notFound', m.parseHash('#nope'), { route: 'notFound', section: null });
eq('router: skip-link #main → home (not 404)', m.parseHash('#main'), { route: 'home', section: null });

// WhatsApp
eq('whatsapp: valid international number', m.whatsappUrl('+962 7 9123 4567', 'مرحبا'), 'https://wa.me/962791234567?text=%D9%85%D8%B1%D8%AD%D8%A8%D8%A7');
eq('whatsapp: local number with leading 0 rejected', m.whatsappUrl('0599123456', 'x'), null);
eq('whatsapp: empty rejected', m.whatsappUrl('', 'x'), null);
eq('whatsapp: too long rejected', m.whatsappUrl('1234567890123456', 'x'), null);

// Formatting
const ar = { lang: 'ar', numerals: 'latn' }, arab = { lang: 'ar', numerals: 'arab' };
eq('format: year without grouping (latn)', m.formatInteger(2026, ar), '2026');
eq('format: year without grouping (arab)', m.formatInteger(2026, arab), '٢٠٢٦');
eq('format: decimal 2 digits', m.formatNumber(3.456, ar, 2), '3.46');
eq('format: Hijri date has era marker', /هـ/.test(m.formatDate(new Date('2026-11-07T10:00:00Z'), { lang: 'ar', numerals: 'latn', calendar: 'islamic-umalqura', timeZone: 'Asia/Hebron' })), true);

// Validation
const schema = { email: [m.rules.required(), m.rules.email()], pw: [m.rules.minLength(8), m.rules.password()], c: [m.rules.matches('pw')] };
eq('validation: all errors', Object.keys(m.validate(schema, { email: '', pw: 'abc', c: 'x' })), ['email', 'pw', 'c']);
eq('validation: valid input', m.validate(schema, { email: 'a@b.co', pw: 'abcd1234', c: 'abcd1234' }), {});
eq('validation: Arabic letters + digits accepted', m.validate({ pw: [m.rules.password()] }, { pw: 'كلمة1234' }), {});

eq('validation: optional phone empty is fine', m.validate({ p: [m.rules.intlPhone()] }, { p: '' }), {});
eq('validation: international phone with spaces accepted', m.validate({ p: [m.rules.intlPhone()] }, { p: '+970 59 123 4567' }), {});
eq('validation: local phone with leading 0 rejected', Object.keys(m.validate({ p: [m.rules.intlPhone()] }, { p: '0599123456' })), ['p']);
eq('validation: phone with letters rejected', Object.keys(m.validate({ p: [m.rules.intlPhone()] }, { p: '+97059abc' })), ['p']);
eq('validation: phone normalised to +digits', m.normalisePhone(' +970 59-123 4567 '), '+970591234567');

// Routing (1C)
eq('router: #forgot-password → page', m.parseHash('#forgot-password'), { route: 'forgot-password', section: null });
eq('router: #account → page', m.parseHash('#account'), { route: 'account', section: null });

// Duration formatting
eq('duration: 52 h 10 min (en)', m.formatDuration((52 * 60 + 10) * 60000, { lang: 'en', numerals: 'latn' }), '52 hours and 10 minutes');
eq('duration: Arabic-Indic digits', /[٠-٩]/.test(m.formatDuration(5 * 3600000, arab)), true);
eq('duration: under a minute → 1 minute (1C audit note, fixed in Phase 2)', m.formatDuration(30000, { lang: 'en', numerals: 'latn' }), '1 minute');

// D-04 (final): exactly 72 hours of read-only after expiry, then locked
const H = 3600 * 1000, exp = new Date('2026-11-01T10:00:00Z'), at = (ms) => new Date(exp.getTime() + ms);
eq('D-04: window constant is exactly 72 h', [m.READ_ONLY_WINDOW_HOURS, m.READ_ONLY_WINDOW_MS], [72, 72 * H]);
eq('D-04: 1 ms before expiry → full', m.accessFor(exp, at(-1)).state, 'full');
eq('D-04: at the moment of expiry → readOnly', m.accessFor(exp, at(0)).state, 'readOnly');
eq('D-04: readOnly rights (read + export, no write)', (({ canRead, canWrite, canExport }) => ({ canRead, canWrite, canExport }))(m.accessFor(exp, at(H))), { canRead: true, canWrite: false, canExport: true });
eq('D-04: 1 ms before 72 h → still readOnly, 1 ms left', (({ state, msLeft }) => ({ state, msLeft }))(m.accessFor(exp, at(72 * H - 1))), { state: 'readOnly', msLeft: 1 });
eq('D-04: exactly 72 h → locked', m.accessFor(exp, at(72 * H)).state, 'locked');
eq('D-04: locked rights (no read, write or export)', (({ canRead, canWrite, canExport }) => ({ canRead, canWrite, canExport }))(m.accessFor(exp, at(100 * H))), { canRead: false, canWrite: false, canExport: false });
eq('D-04: read-only end = expiry + 72 h', m.accessFor(exp, at(0)).readOnlyEndsAt.toISOString(), '2026-11-04T10:00:00.000Z');
eq('D-04: renewal (new future expiry) restores full access', m.accessFor(new Date(at(200 * H).getTime() + 30 * 24 * H), at(200 * H)).state, 'full');
eq('D-04: ends within 7 days → expiringSoon', [m.accessFor(exp, at(-6 * 24 * H)).expiringSoon, m.accessFor(exp, at(-8 * 24 * H)).expiringSoon], [true, false]);
eq('D-04: no subscription → no academic access', m.accessFor(null, at(0)).state, 'locked');
const sess = (accountStatus, hours) => ({ accountStatus, subscriptionExpiresAt: hours === null ? null : at(hours * H).toISOString() });
eq('screen: signed out / pending / suspended win over subscription', [m.accountScreenFor(null, at(0)), m.accountScreenFor(sess('pending', null), at(0)), m.accountScreenFor(sess('suspended', 0), at(-H))], ['signedOut', 'pending', 'suspended']);
eq('screen: active → app / readOnly / locked by time', [m.accountScreenFor(sess('active', 0), at(-H)), m.accountScreenFor(sess('active', 0), at(H)), m.accountScreenFor(sess('active', 0), at(73 * H))], ['app', 'readOnly', 'locked']);

// Simulated auth (D-17): in memory, no fixed accounts
{
  const now = () => new Date('2026-11-07T10:00:00Z');
  const { service, simulation } = m.createMockAuth({ delayMs: 0, now });
  let err = null;
  simulation.setScenario('invalid');
  try { await service.signIn('a@b.co', 'x'); } catch (e) { err = e.code; }
  eq('mock auth: wrong credentials → generic invalid_credentials, no session', [err, service.getSession()], ['invalid_credentials', null]);
  simulation.setScenario('network'); err = null;
  try { await service.requestPasswordReset('a@b.co'); } catch (e) { err = e.code; }
  eq('mock auth: network scenario rejects with network', err, 'network');
  simulation.setScenario('readOnly');
  const s1 = await service.signIn('Any@Example.com', 'whatever1');
  eq('mock auth: any well-formed login accepted, state from scenario', [s1.user.email, m.accountScreenFor(s1, now())], ['any@example.com', 'readOnly']);
  simulation.setScenario('locked'); simulation.applyToSession();
  eq('mock auth: apply scenario to current session', m.accountScreenFor(service.getSession(), now()), 'locked');
  simulation.setScenario('active');
  const s2 = await service.signUp({ fullName: ' Sara ', email: 's@x.io', password: 'abcd1234', phone: '+970591234567', acceptedTerms: true });
  eq('mock auth: sign-up always ends pending (D-03), keeps optional phone', [s2.accountStatus, s2.subscriptionExpiresAt, s2.user.phone, s2.user.fullName], ['pending', null, '+970591234567', 'Sara']);
  await service.requestPasswordReset('unknown@nowhere.io');
  eq('mock auth: reset request resolves for any email', true, true);
  await service.signOut();
  eq('mock auth: sign-out clears session; every request counted', [service.getSession(), simulation.callCount()], [null, 5]);
}

fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/unit.json', JSON.stringify(results, null, 2));
let failed = 0;
for (const r of results) { if (!r.ok) failed++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.detail}`}`); }
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
