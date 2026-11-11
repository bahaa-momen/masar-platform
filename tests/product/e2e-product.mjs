// Phase 2 — end-to-end tests of the REAL product: Next.js (next start) + a local Supabase stack
// (supabase start: Postgres + Auth + Mailpit), as run on GitHub Actions. Nothing is mocked:
// e-mails are read from the local mail catcher, TOTP codes are computed from the enrolment key,
// and the database is checked directly with psql.
//
// Env: BASE_URL (default http://127.0.0.1:3000), DB_URL, MAIL_URL (Mailpit/Inbucket), SUPABASE_URL.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.resolve('node_modules') + '/');
const { chromium } = require('playwright');
const ar = JSON.parse(fs.readFileSync('src/i18n/ar.json', 'utf8'));
const tr = (k) => k.split('.').reduce((o, p) => o?.[p], ar);

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const DB_URL = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const MAIL = (process.env.MAIL_URL || 'http://127.0.0.1:54324').replace(/\/$/, '');
const PASS = 'Test-pass-2026';
const STUDENT = 'student1@example.com';
const OWNER = 'owner@example.com';
const INVITED = 'invited1@example.com';
const SHOTS = 'reports/product/screenshots';
fs.mkdirSync(SHOTS, { recursive: true });

// ------------------------------------------------------------------ helpers
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (q) => execFileSync('psql', [DB_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', q], { encoding: 'utf8' }).trim();

function base32(s) {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) { const v = alpha.indexOf(c); if (v >= 0) bits += v.toString(2).padStart(5, '0'); }
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) — what an authenticator app computes. */
function totp(secret, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = crypto.createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** A code from a fresh 30-second window: a code is accepted once, and not too close to its end. */
let lastWindow = -1;
async function freshTotp(secret) {
  for (;;) {
    const w = Math.floor(Date.now() / 30000);
    const left = 30000 - (Date.now() % 30000);
    if (w !== lastWindow && left >= 8000) { lastWindow = w; return totp(secret); }
    await sleep(left + 300);
  }
}

/** Latest e-mail to `to` (Mailpit API, with an Inbucket fallback). Returns the text body. */
async function lastMail(to, after = 0) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
      if (r.ok) {
        const j = await r.json();
        const m = (j.messages || []).filter((x) => new Date(x.Created).getTime() >= after)[0];
        if (m) { const full = await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json(); return `${full.Text || ''}\n${full.HTML || ''}`; }
      } else {
        const box = to.split('@')[0];
        const list = await (await fetch(`${MAIL}/api/v1/mailbox/${box}`)).json();
        const m = list.filter((x) => new Date(x.date).getTime() >= after).pop();
        if (m) { const full = await (await fetch(`${MAIL}/api/v1/mailbox/${box}/${m.id}`)).json(); return `${full.body.text || ''}\n${full.body.html || ''}`; }
      }
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`no e-mail for ${to}`);
}
const linkIn = (body) => {
  const m = body.replace(/&amp;/g, '&').match(/https?:\/\/[^\s"'<>]*\/auth\/v1\/verify\?[^\s"'<>]+/);
  if (!m) throw new Error('no verify link in e-mail');
  return m[0];
};

const results = [];
const browser = await chromium.launch();
const requests = [];
async function newPage(viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const logs = [];
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') logs.push(`console: ${m.text()}`); });
  page.on('request', (r) => requests.push(r.url()));
  return { ctx, page, logs };
}
async function test(name, fn) {
  const t0 = Date.now();
  try { const detail = await fn(); results.push({ name, ok: true, ms: Date.now() - t0, detail: detail ?? '' }); console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  catch (e) { results.push({ name, ok: false, ms: Date.now() - t0, detail: String(e.message || e).split('\n')[0] }); console.log(`FAIL  ${name}\n      ${String(e.message || e).split('\n')[0]}`); }
}
const title = (page) => page.locator('#page-title').first().innerText();
const assert = (c, msg) => { if (!c) throw new Error(msg); };
async function go(page, hash) {
  await page.goto(`${BASE}/${hash}`);
  await page.waitForSelector('#main, [data-testid=mfa-gate], [data-testid=app-gate]', { timeout: 20000 });
}
async function login(page, email, password = PASS) {
  await go(page, '#login');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', password);
  await page.click('form.auth-form button[type=submit]');
}
async function register(page, name, email) {
  await go(page, '#register');
  await page.fill('input[name=fullName]', name);
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', PASS);
  await page.fill('input[name=confirm]', PASS);
  await page.check('input[name=terms]', { force: true });
  await page.click('form.auth-form button[type=submit]');
  await page.waitForSelector('[data-testid=register-check-email]', { timeout: 15000 });
}
async function confirmFromMail(page, email, after) {
  const link = linkIn(await lastMail(email, after));
  await page.goto(link);
  await page.waitForURL((u) => u.hash.length > 1 && !u.pathname.startsWith('/auth/'), { timeout: 20000 });
  await page.waitForSelector('#page-title', { timeout: 20000 });
}

let ownerSecret = '';
let studentId = '';

// ------------------------------------------------------------------ public site
await test('Public: landing renders with the product banner, no simulation badge, no Google Fonts', async () => {
  const { page, logs, ctx } = await newPage();
  await go(page, '');
  await page.waitForSelector('.pub-banner');
  const banner = await page.locator('.pub-banner').innerText();
  assert(banner.includes(tr('product.banner').slice(0, 20)), `banner: ${banner}`);
  assert(await page.locator('a[href="#design-system"]').count() === 0, 'design-system link present');
  await page.screenshot({ path: `${SHOTS}/01-landing.png`, fullPage: false });
  assert(!requests.some((u) => /fonts\.(googleapis|gstatic)\.com/.test(u)), 'Google Fonts requested');
  const fonts = await page.evaluate(() => document.fonts.check('16px "IBM Plex Sans Arabic"', 'م'));
  assert(fonts, 'IBM Plex Sans Arabic not available (self-hosted font missing)');
  assert(!logs.length, logs.join(' | '));
  await ctx.close();
});

await test('Public: #design-system is not part of the product (not found)', async () => {
  const { page, ctx } = await newPage();
  await go(page, '#design-system');
  const t = await title(page);
  assert(t === tr('public.notFound.title'), `title "${t}"`);
  await ctx.close();
});

await test('Public: privacy and terms show the labelled drafts', async () => {
  const { page, ctx } = await newPage();
  await go(page, '#privacy');
  await page.waitForSelector('[data-testid=legal-privacy]');
  assert((await title(page)) === tr('product.legal.privacy.title'), 'privacy title');
  await go(page, '#terms');
  await page.waitForSelector('[data-testid=legal-terms]');
  await page.screenshot({ path: `${SHOTS}/02-terms.png` });
  await ctx.close();
});

// ------------------------------------------------------------------ student sign-up (D-03, D-18)
await test('Sign-up: "check your e-mail", login refused until confirmed, link confirms, account pending', async () => {
  const { page, ctx, logs } = await newPage();
  const t0 = Date.now() - 2000;
  await register(page, 'Student One', STUDENT);
  await page.screenshot({ path: `${SHOTS}/03-check-email.png` });
  await login(page, STUDENT);
  await page.waitForSelector('.ui-state--error');
  const err = await page.locator('.ui-state--error').first().innerText();
  assert(err.includes(tr('auth.login.unconfirmedTitle')), `login error: ${err}`);
  await confirmFromMail(page, STUDENT, t0);
  assert(page.url().endsWith('/#account'), `landed on ${page.url()}`);
  const t = await title(page);
  assert(t === tr('auth.account.pending.title'), `account title "${t}"`);
  assert(await page.locator('.auth-head .ui-badge').count() === 0, 'simulation badge on a real account page');
  studentId = sql(`select id from public.profiles where email = '${STUDENT}'`);
  assert(/^[0-9a-f-]{36}$/.test(studentId), 'profile row missing');
  assert(sql(`select status from public.profiles where id = '${studentId}'`) === 'pending', 'profile not pending');
  assert(sql(`select count(*) from public.audit_log where action = 'account.register' and target_id = '${studentId}'`) === '1', 'register not audited');
  await page.screenshot({ path: `${SHOTS}/04-pending.png` });
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Student (pending): the app shows the gate, the dashboard says not found', async () => {
  const { page, ctx } = await newPage();
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#app/home');
  await page.waitForSelector('[data-testid=app-gate][data-screen=pending]');
  assert(await page.locator('.st-gate__sim').count() === 0, 'simulation controls on the real gate');
  await go(page, '#admin');
  await page.waitForSelector('[data-testid=mfa-gate]');
  assert((await page.locator('[data-testid=mfa-gate]').innerText()).includes(tr('product.mfa.notStaff')), 'not-staff text');
  await ctx.close();
});

// ------------------------------------------------------------------ owner bootstrap (P2-6) + MFA (D-09)
await test('Owner: sign-up, one-time bootstrap (audited), second bootstrap refused', async () => {
  const { page, ctx } = await newPage();
  const t0 = Date.now() - 2000;
  await register(page, 'Platform Owner', OWNER);
  await confirmFromMail(page, OWNER, t0);
  sql(`select private.bootstrap_owner('${OWNER}')`);
  assert(sql(`select role from public.staff_members s join public.profiles p on p.id = s.user_id where p.email = '${OWNER}'`) === 'owner', 'not owner');
  assert(sql(`select count(*) from public.audit_log where action = 'owner.bootstrap'`) === '1', 'bootstrap not audited');
  let refused = false;
  try { sql(`select private.bootstrap_owner('${STUDENT}')`); } catch { refused = true; }
  assert(refused, 'a second owner was accepted');
  await ctx.close();
});

await test('Owner: dashboard requires two-step verification — enrol with QR/key, wrong code refused, right code opens it', async () => {
  const { page, ctx, logs } = await newPage();
  await login(page, OWNER);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#admin');
  await page.waitForSelector('[data-testid=mfa-secret]', { timeout: 20000 });
  assert(await page.locator('[data-testid=admin-app]').count() === 0, 'dashboard visible before AAL2');
  assert((await page.locator('[data-testid=mfa-qr]').getAttribute('src'))?.startsWith('data:image/svg'), 'no QR image');
  ownerSecret = (await page.locator('[data-testid=mfa-secret]').innerText()).trim();
  await page.screenshot({ path: `${SHOTS}/05-mfa-enrol.png` });
  await page.fill('[data-testid=mfa-code]', '000000');
  await page.click('[data-testid=mfa-submit]');
  await page.waitForSelector('.ui-state--error');
  await page.fill('[data-testid=mfa-code]', await freshTotp(ownerSecret));
  await page.click('[data-testid=mfa-submit]');
  await page.waitForSelector('[data-testid=admin-app]', { timeout: 20000 });
  assert(await page.locator('[data-testid=admin-sim-strip]').count() === 0, 'simulation strip on real data');
  assert(await page.locator('[data-testid=act-as]').count() === 0, 'act-as switcher on real data');
  await page.screenshot({ path: `${SHOTS}/06-admin-overview.png` });
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Owner: a password-only (AAL1) session is refused by the database even for the owner', async () => {
  // Direct API call with an AAL1 token, bypassing the screens (§42).
  const url = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const tok = await (await fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: OWNER, password: PASS }) })).json();
  assert(tok.access_token, 'no token');
  const r = await fetch(`${url}/rest/v1/rpc/admin_sub_activate`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_sub: '00000000-0000-0000-0000-000000000000', p_days: 30, p_note: '' }) });
  const body = await r.text();
  assert(!r.ok && /mfa_required|forbidden/.test(body), `AAL1 call not refused: ${r.status} ${body.slice(0, 120)}`);
  const p = await fetch(`${url}/rest/v1/profiles?select=id,email`, { headers: { apikey: key, Authorization: `Bearer ${tok.access_token}` } });
  const rows = await p.json();
  assert(Array.isArray(rows) && rows.every((x) => x.email === OWNER), `AAL1 owner read other profiles: ${rows.length}`);
  return `HTTP ${r.status}`;
});

/** Owner page with an AAL2 session (challenge with the enrolled factor). */
async function ownerPage() {
  const s = await newPage();
  await login(s.page, OWNER);
  await s.page.waitForFunction(() => location.hash === '#account');
  await go(s.page, '#admin');
  await s.page.waitForSelector('[data-testid=mfa-code]', { timeout: 20000 });
  assert(await s.page.locator('[data-testid=mfa-secret]').count() === 0, 'asked to enrol again');
  await s.page.fill('[data-testid=mfa-code]', await freshTotp(ownerSecret));
  await s.page.click('[data-testid=mfa-submit]');
  await s.page.waitForSelector('[data-testid=admin-app]', { timeout: 20000 });
  return s;
}

// ------------------------------------------------------------------ admin on real data
await test('Owner: activate the student for 30 days from the dashboard → database, events and audit agree', async () => {
  const { page, ctx, logs } = await ownerPage();
  await go(page, `#admin/students/${studentId}`);
  await page.waitForSelector('[data-testid=account-card]');
  await page.waitForTimeout(800);
  assert(sql(`select count(*) from public.audit_log where action = 'student.open' and target_id = '${studentId}'`) >= '1', 'opening the card was not logged');
  await page.click('[data-action=activate]');
  await page.click('[data-testid=sub-confirm]');
  for (let i = 0; i < 20 && sql(`select status from public.subscriptions where student_id = '${studentId}' and status <> 'deactivated'`) !== 'active'; i++) await sleep(300);
  const row = sql(`select status || '|' || round(extract(epoch from (expires_at - now())) / 86400) from public.subscriptions where student_id = '${studentId}' and status <> 'deactivated'`);
  assert(row === 'active|30', `subscription: ${row}`);
  assert(sql(`select status from public.profiles where id = '${studentId}'`) === 'active', 'profile not active');
  assert(sql(`select count(*) from public.audit_log where action = 'sub.activate'`) === '1', 'activation not audited');
  await page.screenshot({ path: `${SHOTS}/07-student-card.png` });
  await go(page, '#admin/audit');
  await page.waitForSelector('[data-audit]');
  const auditText = await page.locator('main').innerText();
  assert(!/admin\.audit\./.test(auditText), 'raw i18n keys in the audit log');
  await page.click('[data-action=sign-out]');
  await page.waitForFunction(() => location.hash === '#login');
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Owner: sections built later are locked (support/feedback/contact → Phase 10), deletion explained (D-08)', async () => {
  const { page, ctx } = await ownerPage();
  await go(page, '#admin/support');
  await page.waitForSelector('[data-testid=later-section]');
  await go(page, `#admin/students/${studentId}`);
  await page.waitForSelector('[data-action=delete]');
  assert(await page.locator('[data-action=delete]').isDisabled() || (await page.locator('[data-action=delete]').getAttribute('aria-disabled')) === 'true', 'delete button is active');
  await ctx.close();
});

await test('Owner: invite a student by e-mail (server route + secret key) → pending account created by the owner', async () => {
  const { page, ctx } = await ownerPage();
  const t0 = Date.now() - 2000;
  await go(page, '#admin/students');
  await page.click('[data-testid=add-student]');
  await page.fill('input[name=name]', 'Invited Student');
  await page.fill('input[name=email]', INVITED);
  await page.click('[data-testid=add-student-submit]');
  const mail = await lastMail(INVITED, t0);
  assert(/verify\?/.test(mail), 'no invitation link');
  for (let i = 0; i < 20 && sql(`select count(*) from public.profiles where email = '${INVITED}'`) === '0'; i++) await sleep(300);
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  assert(sql(`select created_by from public.profiles where email = '${INVITED}'`) === owner, 'created_by is not the owner');
  assert(sql(`select count(*) from public.audit_log where action = 'student.create'`) === '1', 'creation not audited');
  // The invited student chooses a password from the link.
  const p2 = await newPage();
  await p2.page.goto(linkIn(mail));
  await p2.page.waitForFunction(() => location.hash === '#reset-password', null, { timeout: 20000 });
  await p2.page.fill('input[name=password]', `${PASS}x`);
  await p2.page.fill('input[name=confirm]', `${PASS}x`);
  await p2.page.click('form.auth-form button[type=submit]');
  await p2.page.waitForSelector('[data-testid=reset-done]');
  await p2.ctx.close();
  await ctx.close();
});

// ------------------------------------------------------------------ student on real data (P2-2)
await test('Student (active): real structure, no sample data; settings saved to the database and restored', async () => {
  const { page, ctx, logs } = await newPage();
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#app/home');
  await page.waitForSelector('[data-testid=student-app][data-mode=product]');
  await page.waitForSelector('[data-testid=product-planned]');
  assert(await page.locator('[data-testid=sample-strip]').count() === 0, 'sample-data strip present');
  await page.screenshot({ path: `${SHOTS}/08-student-home.png` });
  await go(page, '#app/settings');
  await page.waitForSelector('[data-testid=prefs-status][data-state=idle]', { timeout: 15000 });
  await page.locator('input[name=prod-lang][value=en]').check({ force: true });
  await page.locator('input[name=prod-week][value="1"]').check({ force: true });
  await page.waitForSelector('[data-testid=prefs-status][data-state=saved]', { timeout: 15000 });
  const row = sql(`select language || '|' || week_starts_on from public.student_preferences where user_id = '${studentId}'`);
  assert(row === 'en|1', `stored: ${row}`);
  await page.reload();
  await page.waitForSelector('[data-testid=prefs-status]', { timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
  await page.locator('input[name=prod-lang][value=ar]').check({ force: true });
  await page.waitForSelector('[data-testid=prefs-status][data-state=saved]', { timeout: 15000 });
  await page.screenshot({ path: `${SHOTS}/09-student-settings.png` });
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

// ------------------------------------------------------------------ Phase 3A: semesters and courses
const isoIn = (days) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 864e5));
const enDict = JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8'));
const trEn = (k) => k.split('.').reduce((o, p) => o?.[p], enDict);
const C = 'product.student.courses';
let courseA = '';
async function axeScan(page, label, found) {
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const r = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })).violations
    .map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes[0]?.target?.join(' ') })));
  r.forEach((v) => found.push({ screen: label, ...v }));
}
const waitClosed = (page, testid) => page.waitForSelector(`[data-testid=${testid}]`, { state: 'detached', timeout: 15000 });
const disabled = async (page, sel) => (await page.locator(sel).first().getAttribute('aria-disabled')) === 'true';

await test('Courses (3A): first semester (suggested as current), course create/validate/edit/notes/archive/delete, all in the database', async () => {
  // Independent of the previous test: start in Arabic whatever it left behind.
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#app/courses');
  await page.waitForSelector('[data-testid=product-courses]');
  await page.waitForSelector('[data-testid=first-semester]', { timeout: 15000 });
  assert(await disabled(page, '[data-testid=add-course]'), 'add course should wait for a semester');
  assert(await page.locator('.st-nav__link[data-section=courses] .st-nav__soon').count() === 0, 'courses still marked "soon" in the menu');
  await page.screenshot({ path: `${SHOTS}/11-courses-empty.png` });
  // semester: validation, then a valid one containing today → suggested as current (Q-3 a)
  await page.click('[data-testid=first-semester]');
  await page.waitForSelector('[data-testid=semester-form]');
  await page.click('[data-testid=semester-submit]');
  await page.waitForSelector('input[name=semester-name][aria-invalid=true]');
  await page.fill('input[name=semester-name]', 'الفصل الأول 2026/2027');
  await page.fill('input[name=semester-start]', isoIn(3));
  await page.fill('input[name=semester-end]', isoIn(-3));
  await page.click('[data-testid=semester-submit]');
  await page.waitForSelector('input[name=semester-end][aria-invalid=true]');
  await page.fill('input[name=semester-start]', isoIn(-30));
  await page.fill('input[name=semester-end]', isoIn(90));
  assert(await page.locator('input[name=semester-current]').isChecked(), 'semester containing today not suggested as current');
  await axeScan(page, 'semester-form', found);
  await page.click('[data-testid=semester-submit]');
  await waitClosed(page, 'semester-form');
  await page.waitForSelector('[data-testid=courses-summary]');
  assert(sql(`select count(*) || '|' || bool_and(is_current) from public.semesters where owner = '${studentId}'`) === '1|true', 'semester not stored as current');
  // course: client validation, then create
  await page.click('[data-testid=add-course]');
  await page.waitForSelector('[data-testid=course-form]');
  await page.fill('input[name=course-credits]', '2.3');
  await page.click('[data-testid=course-submit]');
  await page.waitForSelector('input[name=course-name][aria-invalid=true]');
  assert(await page.locator('input[name=course-credits][aria-invalid=true]').count() === 1, 'invalid credits accepted');
  await page.fill('input[name=course-name]', 'دوائر كهربائية 1');
  await page.fill('input[name=course-code]', 'EE201');
  await page.fill('input[name=course-credits]', '3');
  await page.fill('input[name=course-instructor-0]', 'د. حازم');
  await page.locator('input[name=course-color][value=gold]').check({ force: true });
  await page.locator('input[name=course-icon][value=layers]').check({ force: true });
  await axeScan(page, 'course-form', found);
  await page.click('[data-testid=course-submit]');
  await page.waitForFunction(() => /^#app\/courses\/[0-9a-f-]{36}$/.test(location.hash), null, { timeout: 15000 });
  courseA = await page.evaluate(() => location.hash.split('/')[2]);
  await page.waitForFunction((n) => document.getElementById('page-title')?.textContent === n, 'دوائر كهربائية 1');
  const rowA = sql(`select code || '|' || credits || '|' || color || '|' || icon || '|' || array_to_string(instructors, ',') || '|' || status from public.courses where id = '${courseA}' and owner = '${studentId}'`);
  assert(rowA === 'EE201|3.0|gold|layers|د. حازم|in_progress', `stored: ${rowA}`);
  // Phase 3B-1: progress is real now; a course without lectures shows no number (changed from the 3A "computed in 3B" note).
  assert(await page.locator('[data-testid=course-progress][data-ratio=""]').count() === 1, 'a course without lectures must not show a progress number');
  await axeScan(page, 'course-detail', found);
  await page.screenshot({ path: `${SHOTS}/12-course-detail.png` });
  // a second course; same code in the same semester is refused before sending
  await go(page, '#app/courses');
  await page.waitForSelector('[data-testid=courses-summary]');
  await page.click('[data-testid=add-course]');
  await page.waitForSelector('[data-testid=course-form]');
  await page.fill('input[name=course-name]', 'فيزياء عامة');
  await page.fill('input[name=course-code]', 'ee201');
  await page.fill('input[name=course-credits]', '1.5');
  await page.click('[data-testid=course-submit]');
  await page.waitForSelector('input[name=course-code][aria-invalid=true]');
  await page.fill('input[name=course-code]', 'PHY101');
  await page.click('[data-testid=course-submit]');
  await page.waitForFunction(() => /^#app\/courses\/[0-9a-f-]{36}$/.test(location.hash), null, { timeout: 15000 });
  const courseB = await page.evaluate(() => location.hash.split('/')[2]);
  await go(page, '#app/courses');
  await page.waitForSelector('[data-testid=courses-summary]');
  const summary = await page.locator('[data-testid=courses-summary]').innerText();
  assert(summary.includes('4.5') && summary.includes('2'), `summary: ${summary}`);
  assert(await page.locator('[data-course]').count() === 2, 'two course cards expected');
  await axeScan(page, 'courses-list', found);
  await page.screenshot({ path: `${SHOTS}/13-courses-list.png` });
  // edit + notes
  await go(page, `#app/courses/${courseA}`);
  await page.waitForSelector('[data-testid=edit-course]');
  await page.click('[data-testid=edit-course]');
  await page.waitForSelector('[data-testid=course-form]');
  await page.fill('input[name=course-section]', '2');
  await page.selectOption('select[name=course-status]', 'completed');
  await page.click('[data-testid=course-submit]');
  await waitClosed(page, 'course-form');
  for (let i = 0; i < 20 && sql(`select section || '|' || status from public.courses where id = '${courseA}'`) !== '2|completed'; i++) await sleep(300);
  assert(sql(`select section || '|' || status from public.courses where id = '${courseA}'`) === '2|completed', 'edit not stored');
  await page.click('[data-tab=notes]');
  await page.fill('textarea[name=course-notes]', 'مراجعة قانون أوم قبل الاختبار.');
  await page.click('[data-testid=save-notes]');
  await page.waitForFunction((s) => document.querySelector('[data-testid=notes-state]')?.textContent === s, tr(`${C}.notes.saved`), { timeout: 15000 });
  assert(sql(`select notes from public.courses where id = '${courseA}'`) === 'مراجعة قانون أوم قبل الاختبار.', 'notes not stored');
  // archive (reversible) — hidden from the list, shown under "archived only"
  await page.click('[data-testid=archive-course]');
  for (let i = 0; i < 20 && sql(`select archived_at is not null from public.courses where id = '${courseA}'`) !== 't'; i++) await sleep(300);
  assert(sql(`select archived_at is not null from public.courses where id = '${courseA}'`) === 't', 'archive not stored');
  await go(page, '#app/courses');
  await page.waitForSelector('[data-testid=courses-summary]');
  assert(await page.locator(`[data-course="${courseA}"]`).count() === 0, 'archived course still listed');
  await page.locator('input[name=filter-archived]').check({ force: true });
  await page.waitForSelector(`[data-course="${courseA}"]`);
  // delete needs the explicit tick (Q-4 a)
  await go(page, `#app/courses/${courseB}`);
  await page.waitForSelector('[data-testid=delete-course]');
  await page.click('[data-testid=delete-course]');
  await page.waitForSelector('[data-testid=delete-dialog]');
  await page.click('[data-testid=confirm-delete]');
  await page.waitForSelector('[data-testid=delete-dialog] .ui-field__error');
  assert(sql(`select count(*) from public.courses where id = '${courseB}'`) === '1', 'deleted without the confirmation tick');
  await page.locator('input[name=confirm-permanent]').check({ force: true });
  await page.click('[data-testid=confirm-delete]');
  await page.waitForFunction(() => location.hash === '#app/courses', null, { timeout: 15000 });
  assert(sql(`select count(*) from public.courses where id = '${courseB}'`) === '0', 'course not deleted');
  // semesters page: a semester with courses cannot be deleted; a specialization can be added
  await go(page, '#app/courses/semesters');
  await page.waitForSelector('[data-testid=delete-semester]');
  assert(await disabled(page, '[data-testid=delete-semester]'), 'semester with a course is deletable');
  await page.fill('input[name=spec-name]', 'هندسة كهربائية');
  await page.click('[data-testid=add-spec]');
  for (let i = 0; i < 20 && sql(`select count(*) from public.specializations where owner = '${studentId}'`) !== '1'; i++) await sleep(300);
  assert(sql(`select name from public.specializations where owner = '${studentId}'`) === 'هندسة كهربائية', 'specialization not stored');
  await axeScan(page, 'semesters', found);
  await page.screenshot({ path: `${SHOTS}/14-semesters.png` });
  // English: the student texts load on demand, with no missing key (missing keys are console errors)
  sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
  await go(page, `#app/courses/${courseA}`);
  await page.reload(); // a hash-only navigation keeps the page: reload so the saved preferences are read again
  try {
    await page.waitForFunction((s) => document.getElementById('page-title')?.textContent === s, 'دوائر كهربائية 1');
    await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
    assert((await page.locator('[data-tab=overview]').innerText()) === trEn(`${C}.detail.tab.overview`), 'English tab label missing');
  } finally {
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  }
  fs.writeFileSync('reports/product/axe-courses.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
  return `axe: ${found.length} minor/moderate findings`;
});

await test('Courses (3A): another student sees none of it, even with the course link; staff see nothing (database)', async () => {
  const OTHER = 'student2@example.com';
  const reg = await newPage();
  const t0 = Date.now() - 2000;
  await register(reg.page, 'طالب ثانٍ', OTHER);
  await confirmFromMail(reg.page, OTHER, t0);
  await reg.ctx.close();
  const { page, ctx, logs } = await newPage();
  const other = sql(`select id from public.profiles where email = '${OTHER}'`);
  sql(`update public.subscriptions set status = 'active', starts_at = now(), expires_at = now() + interval '30 days' where student_id = '${other}' and status <> 'deactivated'`);
  sql(`update public.profiles set status = 'active' where id = '${other}'`);
  await login(page, OTHER);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, `#app/courses/${courseA}`);
  await page.waitForSelector('[data-testid=product-courses]');
  await page.waitForFunction((s) => document.getElementById('page-title')?.textContent === s, tr(`${C}.detail.notFound`), { timeout: 15000 });
  await go(page, '#app/courses');
  await page.waitForSelector('[data-testid=first-semester]', { timeout: 15000 });
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  // The owner's own API session at AAL2 (as PostgREST runs it): the last line is the count.
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select count(*) from public.courses`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} courses`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Courses (3A): read-only (D-04) keeps courses visible, every change unavailable and refused by the database', async () => {
  sql(`update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = '${studentId}' and status = 'active'`);
  const { page, ctx, logs } = await newPage();
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#app/courses');
  await page.waitForSelector('[data-testid=courses-summary]', { timeout: 15000 });
  assert(await disabled(page, '[data-testid=add-course]'), 'add course available in read-only');
  await go(page, `#app/courses/${courseA}`);
  await page.waitForSelector('[data-testid=edit-course]');
  for (const id of ['edit-course', 'archive-course', 'delete-course']) assert(await disabled(page, `[data-testid=${id}]`), `${id} available in read-only`);
  await page.screenshot({ path: `${SHOTS}/15-course-read-only.png` });
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
  sql(`update public.subscriptions set expires_at = now() + interval '30 days' where student_id = '${studentId}' and status = 'active'`);
});

// ------------------------------------------------------------------ Phase 3B-1: timetable, lectures, calendar, progress
const TT = 'product.student.timetable';
const LE = 'product.student.lectures';
let courseC = '';
let entryA = '';
let lecUp = '';
const hebronHm = (col = 'starts_at') => `to_char(${col} at time zone 'Asia/Hebron', 'HH24:MI')`;
/** Days from `from` to `to` (inclusive, 'YYYY-MM-DD') that fall on weekday `wd` (0 = Sunday). */
const countWeekdays = (from, to, wd) => {
  let n = 0;
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() === wd) n++;
  return n;
};
const waitSql = async (q, want, msg) => {
  let got = '';
  for (let i = 0; i < 30; i++) { got = sql(q); if (got === want) return; await sleep(300); }
  throw new Error(`${msg}: got ${got}, want ${want}`);
};

await test('Timetable (3B-1): slot validation, lectures created after consent with the local time kept (DST), conflict warning (Q-10), edit moves only upcoming lectures (Q-7), delete', async () => {
  // Independent start: Arabic, week starting on Saturday, Hebron time; the 3A course followed again; a second course.
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  sql(`update public.courses set archived_at = null, status = 'in_progress' where id = '${courseA}'`);
  const sem = sql(`select semester_id from public.courses where id = '${courseA}'`);
  courseC = sql(`insert into public.courses (owner, semester_id, name, code, color) values ('${studentId}', '${sem}', 'إشارات وأنظمة', 'EE301', 'success') returning id`).split('\n')[0];
  const [semStart, semEnd] = sql(`select starts_on || '|' || ends_on from public.semesters where id = '${sem}'`).split('|');
  const expected = countWeekdays(semStart, semEnd, 1);
  const { page, ctx, logs } = await newPage();
  const found = [];
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#app/timetable');
  await page.waitForSelector('[data-testid=product-timetable] [data-testid=add-entry]', { timeout: 15000 });
  assert(await page.locator('.st-nav__link[data-section=timetable] .st-nav__soon').count() === 0, 'timetable still marked "soon"');
  await page.screenshot({ path: `${SHOTS}/16-timetable-empty.png` });
  // validation
  await page.click('[data-testid=add-entry]');
  await page.waitForSelector('[data-testid=entry-form]');
  await page.click('[data-testid=entry-submit]');
  await page.waitForSelector('select[name=entry-course][aria-invalid=true]');
  assert(await page.locator('select[name=entry-weekday][aria-invalid=true]').count() === 1, 'missing day accepted');
  await page.selectOption('select[name=entry-course]', courseA);
  await page.selectOption('select[name=entry-weekday]', '1');
  await page.fill('input[name=entry-start]', '09:30');
  await page.fill('input[name=entry-end]', '08:00');
  await page.click('[data-testid=entry-submit]');
  await page.waitForSelector('input[name=entry-end][aria-invalid=true]');
  await page.fill('input[name=entry-start]', '08:00');
  await page.fill('input[name=entry-end]', '09:30');
  await page.fill('input[name=entry-room]', 'B201');
  // Q-7 (a): the number of lectures is shown before anything is created
  await page.waitForFunction((n) => document.querySelector('[data-testid=gen-count]')?.getAttribute('data-semester') === String(n), expected, { timeout: 10000 });
  assert(await page.locator('input[name=entry-gen][value=semester]').isChecked(), 'default choice should be "from the semester start"');
  assert(sql(`select count(*) from public.timetable_entries where owner = '${studentId}'`) === '0', 'slot saved before submit');
  await axeScan(page, 'entry-form', found);
  await page.click('[data-testid=entry-submit]');
  await waitClosed(page, 'entry-form');
  entryA = sql(`select id from public.timetable_entries where owner = '${studentId}' and course_id = '${courseA}'`);
  assert(/^[0-9a-f-]{36}$/.test(entryA), `slot not stored: ${entryA}`);
  await waitSql(`select count(*) from public.lectures where timetable_entry_id = '${entryA}'`, String(expected), 'lectures created');
  assert(sql(`select time_zone || '|' || weekday || '|' || start_time || '|' || end_time || '|' || room from public.timetable_entries where id = '${entryA}'`) === 'Asia/Hebron|1|08:00:00|09:30:00|B201', 'slot fields');
  // Every lecture is at 08:00 Hebron time, whatever the UTC offset of its date (checked by PostgreSQL's own zone data).
  assert(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryA}' and (${hebronHm()} <> '08:00' or extract(dow from starts_at at time zone 'Asia/Hebron') <> 1 or duration_minutes <> 90 or room <> 'B201')`) === '0', 'a lecture is not on Monday 08:00 local / 90 min / B201');
  const utcHours = sql(`select string_agg(distinct to_char(starts_at at time zone 'UTC', 'HH24:MI'), ',') from public.lectures where timetable_entry_id = '${entryA}'`);
  await page.waitForSelector(`.st-tt__slot[data-entry="${entryA}"]`);
  await axeScan(page, 'timetable-grid', found);
  await page.screenshot({ path: `${SHOTS}/17-timetable-grid.png` });
  // Q-10 (a): an overlapping slot warns and needs an explicit confirmation; "no lectures" is respected
  await page.click('[data-testid=add-entry]');
  await page.waitForSelector('[data-testid=entry-form]');
  await page.selectOption('select[name=entry-course]', courseC);
  await page.selectOption('select[name=entry-weekday]', '1');
  await page.fill('input[name=entry-start]', '09:00');
  await page.fill('input[name=entry-end]', '10:00');
  await page.waitForSelector('[data-testid=entry-conflict]');
  await page.locator('input[name=entry-gen][value=none]').check({ force: true });
  await page.click('[data-testid=entry-submit]');
  await page.waitForSelector('[data-testid=entry-conflict] .ui-field__error');
  assert(sql(`select count(*) from public.timetable_entries where owner = '${studentId}'`) === '1', 'overlap saved without the confirmation');
  await axeScan(page, 'entry-conflict', found);
  await page.locator('input[name=entry-accept-conflict]').check({ force: true });
  await page.click('[data-testid=entry-submit]');
  await waitClosed(page, 'entry-form');
  const entryC = sql(`select id from public.timetable_entries where owner = '${studentId}' and course_id = '${courseC}'`);
  assert(/^[0-9a-f-]{36}$/.test(entryC), 'overlapping slot not stored after confirmation');
  assert(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryC}'`) === '0', '"no lectures" created lectures');
  await page.waitForSelector('[data-testid=tt-conflicts]');
  await page.screenshot({ path: `${SHOTS}/18-timetable-conflict.png` });
  // Q-7 (a): editing the slot moves the upcoming lectures only; past lectures keep 08:00
  const pastBefore = Number(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryA}' and starts_at < now()`));
  await page.click(`.st-tt__slot[data-entry="${entryA}"]`);
  await page.waitForSelector('[data-testid=slot-details]');
  await page.click('[data-testid=edit-entry]');
  await page.waitForSelector('[data-testid=entry-form]');
  assert(await page.locator('input[name=entry-apply-upcoming]').isChecked(), 'moving upcoming lectures should be the default');
  await page.fill('input[name=entry-start]', '10:00');
  await page.fill('input[name=entry-end]', '11:00');
  await page.click('[data-testid=entry-submit]');
  await waitClosed(page, 'entry-form');
  await waitSql(`select count(*) from public.lectures where timetable_entry_id = '${entryA}' and starts_at > now() and ${hebronHm()} <> '10:00'`, '0', 'upcoming lectures not moved to 10:00');
  assert(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryA}' and starts_at < now() and ${hebronHm()} = '08:00'`) === String(pastBefore), 'a past lecture was changed');
  assert(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryA}'`) === String(expected), 'lecture count changed by the edit');
  assert(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryA}' and starts_at > now() and duration_minutes <> 60`) === '0', 'duration not updated to 60 minutes');
  await page.waitForSelector('[data-testid=tt-conflicts]', { state: 'detached', timeout: 10000 });
  // day view
  await page.locator('input[name=tt-view][value=day]').check({ force: true });
  await page.waitForSelector('[data-testid=tt-day]');
  // delete the second slot
  await page.locator('input[name=tt-view][value=grid]').check({ force: true });
  await page.click(`.st-tt__slot[data-entry="${entryC}"]`);
  await page.waitForSelector('[data-testid=slot-details]');
  await page.click('[data-testid=delete-entry]');
  await page.waitForSelector('[data-testid=delete-entry-dialog]');
  await page.click('[data-testid=confirm-delete-entry]');
  await waitSql(`select count(*) from public.timetable_entries where id = '${entryC}'`, '0', 'slot not deleted');
  fs.writeFileSync('reports/product/axe-timetable.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
  return `${expected} lectures, UTC start times ${utcHours} (08:00 Hebron), past kept: ${pastBefore}`;
});

await test('Lectures (3B-1): backlog, status and attendance, one-lecture edit/cancel (Q-7), make-up lecture, reminders/attachments locked (Q-9), real progress, calendar opens the lecture', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  const passedQ = `from public.lectures where course_id = '${courseA}' and cancelled_at is null and starts_at + make_interval(mins => duration_minutes) <= now()`;
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#app/lectures');
  await page.waitForSelector('[data-testid=product-lectures] [data-testid=lecture-list]', { timeout: 15000 });
  const backlog = Number(sql(`select count(*) ${passedQ} and study_status <> 'done'`));
  assert(backlog > 0, 'test needs past lectures (the semester started 30 days ago)');
  assert(await page.getAttribute('[data-testid=backlog-banner]', 'data-count') === String(backlog), 'backlog count differs from the database');
  // mark the oldest lecture as studied, from the list
  const oldest = sql(`select id from public.lectures where course_id = '${courseA}' order by starts_at limit 1`);
  await page.selectOption(`select[name="study-${oldest}"]`, 'done');
  await waitSql(`select study_status from public.lectures where id = '${oldest}'`, 'done', 'study status not stored');
  await page.waitForFunction((n) => document.querySelector('[data-testid=backlog-banner]')?.getAttribute('data-count') === String(n), backlog - 1, { timeout: 10000 });
  await page.click('[data-testid=show-backlog]');
  await page.waitForFunction(() => document.querySelector('select[name=lec-when]')?.value === 'backlog');
  assert(await page.locator(`[data-lecture="${oldest}"]`).count() === 0, 'a studied lecture is still in the backlog');
  await axeScan(page, 'lectures-list', found);
  await page.screenshot({ path: `${SHOTS}/19-lectures.png` });
  // real course progress: 1 studied ÷ lectures passed
  await go(page, `#app/courses/${courseA}`);
  await page.waitForSelector('[data-testid=course-progress]');
  const passed = Number(sql(`select count(*) ${passedQ}`));
  assert(await page.getAttribute('[data-testid=course-progress]', 'data-ratio') === (1 / passed).toFixed(4), `progress ratio, expected 1/${passed}`);
  await page.click('[data-testid=how-computed]');
  await page.waitForSelector('.st-how__text');
  await page.click('[data-tab=lectures]');
  await page.waitForSelector('[data-testid=course-lectures] [data-testid=course-slots]');
  await axeScan(page, 'course-lectures-tab', found);
  // one lecture on its own
  lecUp = sql(`select id from public.lectures where course_id = '${courseA}' and starts_at > now() + interval '1 day' order by starts_at limit 1`);
  const lecDay = sql(`select to_char(starts_at at time zone 'Asia/Hebron', 'YYYY-MM-DD') from public.lectures where id = '${lecUp}'`);
  await go(page, `#app/lectures/${lecUp}`);
  await page.waitForSelector('[data-testid=lecture-info]');
  const locked = await page.locator('[data-testid=lecture-locked]').innerText();
  assert(locked.includes(tr(`${LE}.detail.reminders`)) && locked.includes(tr(`${LE}.detail.attachments`)), 'reminders/attachments not shown as locked (Q-9)');
  await page.selectOption(`[data-testid=lecture-status] select[name="attendance-${lecUp}"]`, 'attended');
  await waitSql(`select attendance from public.lectures where id = '${lecUp}'`, 'attended', 'attendance not stored');
  await page.fill('textarea[name=lecture-notes]', 'مراجعة قانون كيرشوف.');
  await page.click('[data-testid=save-lecture-notes]');
  await waitSql(`select notes from public.lectures where id = '${lecUp}'`, 'مراجعة قانون كيرشوف.', 'lecture notes not stored');
  await page.click('[data-testid=edit-lecture]');
  await page.waitForSelector('[data-testid=lecture-form]');
  await page.fill('input[name=lecture-title]', 'قانون أوم');
  await page.fill('input[name=lecture-time]', '12:00');
  await page.click('[data-testid=lecture-submit]');
  await waitClosed(page, 'lecture-form');
  await waitSql(`select title || '|' || rescheduled || '|' || ${hebronHm()} from public.lectures where id = '${lecUp}'`, 'قانون أوم|true|12:00', 'lecture edit not stored');
  assert(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryA}' and id <> '${lecUp}' and starts_at > now() and ${hebronHm()} <> '10:00'`) === '0', 'editing one lecture changed others');
  await page.click('[data-testid=cancel-lecture]');
  await waitSql(`select cancelled_at is not null from public.lectures where id = '${lecUp}'`, 't', 'cancel not stored');
  await page.waitForSelector('.pc-banner[role=note]');
  await axeScan(page, 'lecture-detail', found);
  await page.screenshot({ path: `${SHOTS}/20-lecture-detail.png` });
  await page.click('[data-testid=cancel-lecture]');
  await waitSql(`select cancelled_at is null from public.lectures where id = '${lecUp}'`, 't', 'restore not stored');
  // a make-up lecture added by hand
  await go(page, '#app/lectures');
  await page.waitForSelector('[data-testid=add-lecture]');
  await page.click('[data-testid=add-lecture]');
  await page.waitForSelector('[data-testid=lecture-form]');
  await page.selectOption('select[name=lecture-course]', courseA);
  await page.fill('input[name=lecture-date]', isoIn(2));
  await page.fill('input[name=lecture-time]', '14:00');
  await page.fill('input[name=lecture-duration]', '3');
  await page.click('[data-testid=lecture-submit]');
  await page.waitForSelector('input[name=lecture-duration][aria-invalid=true]');
  await page.fill('input[name=lecture-duration]', '50');
  await page.fill('input[name=lecture-title]', 'محاضرة تعويضية');
  await axeScan(page, 'lecture-form', found);
  await page.click('[data-testid=lecture-submit]');
  await page.waitForFunction(() => /^#app\/lectures\/[0-9a-f-]{36}$/.test(location.hash), null, { timeout: 15000 });
  const makeup = await page.evaluate(() => location.hash.split('/')[2]);
  assert(sql(`select source || '|' || duration_minutes || '|' || ${hebronHm()} || '|' || (timetable_entry_id is null) from public.lectures where id = '${makeup}' and owner = '${studentId}'`) === 'manual|50|14:00|true', 'make-up lecture fields');
  // the calendar shows the lecture on its local day and opens it
  await go(page, `#app/calendar/week/${lecDay}`);
  await page.waitForSelector(`[data-testid=calendar][data-view=week] [data-day="${lecDay}"] [data-event="${lecUp}"] a`, { timeout: 15000 });
  await axeScan(page, 'calendar-week', found);
  await page.click(`[data-event="${lecUp}"] a`);
  await page.waitForFunction((id) => location.hash === `#app/lectures/${id}`, lecUp);
  await go(page, '#app/calendar');
  await page.waitForSelector('[data-testid=calendar][data-view=month]');
  assert(await page.locator('[data-testid=calendar] [data-event]').count() > 0, 'month view shows no lecture');
  await axeScan(page, 'calendar-month', found);
  await page.screenshot({ path: `${SHOTS}/21-calendar-month.png` });
  // English: no missing key (a missing key is a console error)
  sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
  try {
    await go(page, `#app/lectures/${lecUp}`);
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
    await page.waitForSelector('[data-testid=lecture-info]');
    assert((await page.locator('[data-testid=lecture-locked]').innerText()).includes(trEn(`${LE}.detail.reminders`)), 'English lecture texts missing');
    await go(page, '#app/timetable');
    await page.waitForSelector(`.st-tt__slot[data-entry="${entryA}"]`);
  } finally {
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  }
  fs.writeFileSync('reports/product/axe-lectures.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
  return `backlog ${backlog}, progress 1/${passed}`;
});

await test('Lectures (3B-1): another student sees none of it (even with the link), staff see nothing; read-only keeps everything visible and every change unavailable', async () => {
  const OTHER = 'student2@example.com';
  const o = await newPage();
  await login(o.page, OTHER);
  await o.page.waitForFunction(() => location.hash === '#account');
  await go(o.page, `#app/lectures/${lecUp}`);
  await o.page.waitForFunction((s) => document.getElementById('page-title')?.textContent === s, tr(`${LE}.detail.notFound`), { timeout: 15000 });
  await go(o.page, '#app/timetable');
  await o.page.waitForSelector('[data-testid=product-timetable] [data-testid=add-entry]', { timeout: 15000 });
  assert(await o.page.locator('[data-entry]').count() === 0, 'the other student sees a slot');
  await go(o.page, '#app/calendar');
  await o.page.waitForSelector('[data-testid=calendar]');
  assert(await o.page.locator('[data-event]').count() === 0, 'the other student sees a lecture in the calendar');
  assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
  await o.ctx.close();
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.lectures) + (select count(*) from public.timetable_entries)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} lectures/slots`);
  // read-only (D-04)
  sql(`update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = '${studentId}' and status = 'active'`);
  try {
    const { page, ctx, logs } = await newPage();
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, `#app/lectures/${lecUp}`);
    await page.waitForSelector('[data-testid=lecture-info]', { timeout: 15000 });
    for (const id of ['edit-lecture', 'cancel-lecture', 'delete-lecture', 'save-lecture-notes']) assert(await disabled(page, `[data-testid=${id}]`), `${id} available in read-only`);
    assert(await page.locator(`select[name="study-${lecUp}"][disabled]`).count() === 1, 'study status changeable in read-only');
    await go(page, '#app/timetable');
    await page.waitForSelector(`.st-tt__slot[data-entry="${entryA}"]`, { timeout: 15000 });
    assert(await disabled(page, '[data-testid=add-entry]'), 'add slot available in read-only');
    await page.click(`.st-tt__slot[data-entry="${entryA}"]`);
    await page.waitForSelector('[data-testid=slot-details]');
    assert(await disabled(page, '[data-testid=edit-entry]') && await disabled(page, '[data-testid=delete-entry]'), 'slot changes available in read-only');
    await page.screenshot({ path: `${SHOTS}/22-timetable-read-only.png` });
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    await ctx.close();
  } finally {
    sql(`update public.subscriptions set expires_at = now() + interval '30 days' where student_id = '${studentId}' and status = 'active'`);
  }
});

await test('Student: expiry → read-only for 72 h, then locked (server clock), nothing deleted', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`); // Phase 3A: no cascade from an earlier failure
  sql(`update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = '${studentId}' and status = 'active'`);
  const { page, ctx } = await newPage();
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await page.waitForSelector('#page-title');
  assert((await title(page)) === tr('auth.account.readOnly.title'), `title: ${await title(page)}`);
  assert(await page.locator('.acct-demo').count() === 0, 'sample items shown');
  assert(sql(`select private.access_state('${studentId}')`) === 'read_only', 'server state not read_only');
  sql(`update public.subscriptions set expires_at = now() - interval '73 hours' where student_id = '${studentId}' and status = 'active'`);
  await page.reload();
  await page.waitForSelector('#page-title');
  assert((await title(page)) === tr('auth.account.locked.title'), `title: ${await title(page)}`);
  assert(sql(`select private.access_state('${studentId}')`) === 'locked', 'server state not locked');
  assert(sql(`select count(*) from public.student_preferences where user_id = '${studentId}'`) === '1', 'data deleted');
  await page.screenshot({ path: `${SHOTS}/10-locked.png` });
  await ctx.close();
});

// ------------------------------------------------------------------ password reset
await test('Password reset: neutral answer, e-mail link, new password works, old one does not', async () => {
  const { page, ctx } = await newPage();
  const t0 = Date.now() - 2000;
  await go(page, '#forgot-password');
  await page.fill('input[name=email]', STUDENT);
  await page.click('form.auth-form button[type=submit]');
  await page.waitForSelector('.ui-state--success');
  await page.goto(linkIn(await lastMail(STUDENT, t0)));
  await page.waitForFunction(() => location.hash === '#reset-password', null, { timeout: 20000 });
  await page.fill('input[name=password]', 'New-pass-2026');
  await page.fill('input[name=confirm]', 'New-pass-2026');
  await page.click('form.auth-form button[type=submit]');
  await page.waitForSelector('[data-testid=reset-done]');
  await ctx.close();
  const b = await newPage();
  await login(b.page, STUDENT, PASS);
  await b.page.waitForSelector('.ui-state--error');
  await login(b.page, STUDENT, 'New-pass-2026');
  await b.page.waitForFunction(() => location.hash === '#account');
  await b.ctx.close();
});


// ------------------------------------------------------------------ accessibility (axe-core, WCAG 2.1 A/AA)
await test('Accessibility (axe): no serious or critical violations on the main product screens', async () => {
  const axePath = require.resolve('axe-core/axe.min.js');
  const screens = [['', 'landing'], ['#login', 'login'], ['#register', 'register'], ['#privacy', 'privacy']];
  const found = [];
  const { page, ctx } = await newPage();
  const scan = async (pg, label) => {
    await pg.addScriptTag({ path: axePath });
    const r = await pg.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })).violations
      .map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes[0]?.target?.join(' ') })));
    r.forEach((v) => found.push({ screen: label, ...v }));
  };
  for (const [hash, label] of screens) { await go(page, hash); await page.waitForTimeout(400); await scan(page, label); }
  await login(page, OWNER);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#admin');
  await page.waitForSelector('[data-testid=mfa-code]', { timeout: 20000 });
  await scan(page, 'mfa-challenge');
  await page.fill('[data-testid=mfa-code]', await freshTotp(ownerSecret));
  await page.click('[data-testid=mfa-submit]');
  await page.waitForSelector('[data-testid=admin-app]', { timeout: 20000 });
  await scan(page, 'admin-overview');
  await go(page, '#admin/students');
  await page.waitForTimeout(600);
  await scan(page, 'admin-students');
  await ctx.close();
  const s2 = await newPage();
  await login(s2.page, STUDENT, 'New-pass-2026');
  await s2.page.waitForFunction(() => location.hash === '#account');
  await s2.page.waitForSelector('#page-title');
  await scan(s2.page, 'student-account-locked');
  await s2.ctx.close();
  fs.writeFileSync('reports/product/axe.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `${bad.length} serious/critical: ${[...new Set(bad.map((v) => v.id))].join(', ')}`);
  return `${found.length} minor/moderate findings listed`;
});

// ------------------------------------------------------------------ size (D-27)
await test('D-27: first load of the home page (JS+CSS, gzip) within the limits', async () => {
  const zlib = await import('node:zlib');
  const { page, ctx } = await newPage();
  const bodies = [];
  page.on('response', async (r) => {
    const u = r.url();
    if (u.startsWith(BASE) && /\.(js|css)(\?|$)/.test(u)) {
      try {
        const b = await r.body();
        const txt = b.toString('utf8');
        const tags = [['supabase', /GoTrueClient|PostgrestClient|RealtimeClient/], ['react-dom', /react-dom|__reactFiber|scheduler/], ['next', /__NEXT_|next-router|nextjs/], ['i18n', /"overview":/], ['app', /pub-banner|auth-form/], ['css', /^[@.:]/]]
          .filter(([, re]) => re.test(txt)).map(([n]) => n).join('+');
        bodies.push([u, b.length, zlib.gzipSync(b).length, tags]);
      } catch { /* ignore */ }
    }
  });
  await go(page, '');
  await page.waitForTimeout(1500);
  const gz = bodies.reduce((s, b) => s + b[2], 0) / 1024;
  fs.writeFileSync('reports/product/d27.json', JSON.stringify({ totalGzipKb: Number(gz.toFixed(1)), files: bodies }, null, 2));
  for (const [u, raw, z, tags] of [...bodies].sort((a, b) => b[2] - a[2]).slice(0, 12)) console.log(`      ${(z / 1024).toFixed(1).padStart(6)} kB gz  ${(raw / 1024).toFixed(1).padStart(7)} kB  ${u.replace(BASE, '')}  [${tags}]`);
  await ctx.close();
  assert(gz <= 300, `${gz.toFixed(1)} kB > 300 kB stop limit`);
  return `${gz.toFixed(1)} kB gzip${gz > 250 ? ' (above the 250 kB target)' : gz > 225 ? ' (above the 225 kB warning)' : ''}`;
});

await browser.close();
const passed = results.filter((r) => r.ok).length;
fs.writeFileSync('reports/product/e2e-product.json', JSON.stringify(results, null, 2));
console.log(`\n${passed}/${results.length} product E2E tests passed`);
process.exit(passed === results.length ? 0 : 1);
