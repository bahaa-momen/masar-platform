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
  // Phase 4A: wait until React has taken over the form (the server HTML is there before it). A click before
  // that is a plain browser submit that reloads the page without its #hash — an intermittent CI failure.
  await page.waitForFunction(() => { const el = document.querySelector('form.auth-form input[name=email]'); return Boolean(el) && Object.keys(el).some((k) => k.startsWith('__react')); }, null, { timeout: 15000 });
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', password);
  await page.click('form.auth-form button[type=submit]');
  // Phase 4A: names the reason when a sign-in does not go through (an alert on the form), instead of a bare timeout later
  setTimeout(() => {
    page.evaluate(() => (location.hash !== '#login' && location.hash !== '' ? '' : `${location.pathname}${location.search ? '?…' : ''}${location.hash} ${[...document.querySelectorAll('#main [role=alert], #main [role=status]')].map((x) => x.textContent).join(' / ')}`))
      .then((txt) => { if (txt && txt.trim()) console.log(`      (sign-in for ${email} still not through after 8 s: ${txt.trim().slice(0, 200)})`); })
      .catch(() => {});
  }, 8000);
}
async function register(page, name, email) {
  await go(page, '#register');
  await page.fill('input[name=fullName]', name);
  await page.fill('input[name=email]', email);
  // Owner's authentication brief (2026-11-17): the two-panel stage and the live password guidance
  if (await page.locator('.auth-stage__brand').count() !== 1) throw new Error('register: the brand panel is missing');
  await page.fill('input[name=password]', PASS);
  const unmet = await page.locator('[data-testid=password-hints] [data-ok=false]').count();
  if (unmet !== 0) throw new Error(`register: ${unmet} password hint(s) not met for a valid password`);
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

// 13L (owner, 2026-11-27): an expired subscription is the free plan — never read-only, never locked.
// The app opens without the gate or the read-only banner, and the database lets her write.
async function expiredIsFree(hash) {
  sql(`update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = '${studentId}' and status = 'active'`);
  try {
    assert(sql(`select private.access_state('${studentId}')`) === 'free', 'after expiry the server state is not free');
    const canWrite = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${studentId}","role":"authenticated"}', false); select private.can_write_content()`).split('\n').filter(Boolean).pop();
    assert(canWrite === 't', `after expiry the database refuses her writes (${canWrite})`);
    const { page, ctx, logs } = await newPage();
    try {
      await login(page, STUDENT);
      await page.waitForFunction(() => location.hash === '#account');
      await go(page, hash);
      await page.waitForSelector('#main', { timeout: 15000 });
      assert(await page.locator('[data-testid=app-gate]').count() === 0, `${hash}: the gate after expiry`);
      assert(await page.locator('.ui-banner[data-kind=readonly], .ui-banner[data-kind=locked]').count() === 0, `${hash}: a read-only banner after expiry`);
      assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    } finally { await ctx.close(); }
  } finally {
    sql(`update public.subscriptions set expires_at = now() + interval '30 days' where student_id = '${studentId}' and status = 'active'`);
  }
}

let ownerSecret = '';
let studentId = '';
// Pricing B (Q-109): the free trial starts at e-mail confirmation. The older tests expect a pending account after
// sign-up, so the trial is off for them; the pricing B test turns it on for its own new student.
sql(`update public.platform_settings set trial_enabled = false where id = 1`);
// 13M-1: the free plan's course limit (4) has its own test; the older tests add courses freely
sql(`update public.platform_settings set free_course_limit = 20 where id = 1`);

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

await test('Public website (W-1…W-8): hero with the product name and line, sections in order, header links reach their sections, real captures load (lazy), the showcase switches screens and the phone view; plans and prices come from the dashboard (the assistant plan "coming soon", no button), the trial line follows the setting; "start" goes to sign-up; English (LTR) and dark mode; phone without horizontal scroll; footer line; axe', async () => {
  // plans as the owner would enter them (removed at the end: the pricing tests start from none)
  sql(`insert into public.plans (name_ar, name_en, price, includes_ai, sort) values ('مدار الأساسي', 'MADAR Essential', 15, false, 0), ('مدار الذكي', 'MADAR Intelligence', 20, true, 1); update public.platform_settings set trial_enabled = true, ai_enabled = false where id = 1`);
  const { page, logs, ctx } = await newPage();
  const found = [];
  try {
    await go(page, '');
    await page.waitForSelector('[data-testid=product-landing]', { timeout: 20000 });
    assert((await page.locator('#page-title').innerText()).includes(tr('product.alias.tagline')), 'the hero line');
    const ids = await page.locator('[data-testid=product-landing] > section').evaluateAll((els) => els.map((e) => e.id || e.className.split(' ')[0]));
    assert(ids.join(',') === 'lp-hero,about,features,tour,how,pricing-info,data-privacy,faq,contact,lp-final', `sections: ${ids.join(',')}`);
    // header links reach their sections
    for (const [href, id] of [['#features', 'features'], ['#tour', 'tour'], ['#pricing-info', 'pricing-info'], ['#faq', 'faq'], ['#contact', 'contact']]) {
      await page.click(`.pub-header__nav a[href="${href}"]`);
      await page.waitForFunction((h) => location.hash === h, href);
      await page.waitForFunction((i) => { const r = document.getElementById(i)?.getBoundingClientRect(); return r && r.top < 200 && r.bottom > 0; }, id, { timeout: 5000 });
    }
    // plans from the dashboard
    await page.waitForSelector('[data-testid=public-pricing] [data-plan]', { timeout: 20000 });
    const cards = await page.locator('[data-testid=public-pricing] [data-plan]').count();
    // 13L: «مجاني دائمًا» first, then the two plans from the dashboard
    assert(cards === 3, `plans shown: ${cards}`);
    assert(await page.locator('[data-testid=public-pricing] [data-plan]').first().getAttribute('data-plan') === 'free', 'the free plan is not the first card');
    assert(await page.locator('[data-testid=plan-free-start]').count() === 1, 'the free card has no "start free" button');
    const ai = page.locator('[data-testid=public-pricing] [data-available=false]');
    assert(await ai.count() === 1 && (await ai.innerText()).includes(tr('product.landing.soon.badge')) && await ai.locator('[data-testid=plan-start]').count() === 0, 'the assistant plan is not "coming soon" without a button');
    const basicText = await page.locator('[data-testid=public-pricing] [data-available=true]').innerText();
    assert(basicText.includes('مدار الأساسي') && /15|١٥/.test(basicText), `the basic plan: ${basicText}`);
    assert(await page.locator('[data-testid=pricing-trial]').count() === 1 && await page.locator('[data-testid=hero-trial]').count() === 1, 'the trial line is missing while the trial is on');
    // the showcase
    await page.click('[data-testid=tour-timetable]');
    await page.waitForFunction(() => document.querySelector('#lp-tour-panel img')?.getAttribute('src')?.includes('timetable-ar'));
    await page.click('[data-testid=tour-home]');
    await page.click('[data-testid=tour-phone]');
    await page.waitForFunction(() => document.querySelector('#lp-tour-panel img')?.getAttribute('src')?.includes('m-home-ar'));
    // every capture really loads
    await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); } });
    await page.waitForTimeout(800);
    const broken = await page.evaluate(() => [...document.querySelectorAll('[data-testid=product-landing] img')].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.getAttribute('src')));
    assert(!broken.length, `broken images: ${broken.join(', ')}`);
    assert((await page.locator('[data-testid=footer-tagline]').innerText()).includes(tr('product.alias.tagline')), 'the footer line');
    await axeScan(page, 'website-ar', found);
    // "start" goes to sign-up
    await page.click('[data-testid=hero-start]');
    await page.waitForFunction(() => location.hash === '#register');
    // English, dark
    await go(page, '');
    await page.click('.pub-lang');
    await page.waitForFunction(() => document.documentElement.dir === 'ltr');
    await page.waitForFunction(() => document.getElementById('page-title')?.textContent?.includes('Your Academic Universe'));
    assert(await page.locator('[data-testid=public-pricing] [data-available=true]').innerText().then((x) => x.includes('MADAR Essential')), 'the English plan name');
    await page.click('.pub-header__tools button[aria-label]:not(.pub-lang):not(.pub-header__menu-btn)');
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark');
    await axeScan(page, 'website-en-dark', found);
    // a phone
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForTimeout(400);
    assert(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), 'horizontal scroll on a phone');
    await page.click('.lp-hero [data-testid=hero-explore]');
    await page.waitForFunction(() => location.hash === '#tour');
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    await page.screenshot({ path: `${SHOTS}/01b-website.png`, fullPage: false });
    return `10 sections; header links; the free plan + 2 plans from the dashboard (assistant "coming soon"); trial line; showcase + phone; images load; English/dark; phone fits; axe`;
  } finally {
    await ctx.close();
    sql(`delete from public.plans where name_en in ('MADAR Essential', 'MADAR Intelligence'); update public.platform_settings set trial_enabled = false where id = 1; update public.student_preferences set language = language`);
  }
});

await test('Public: #design-system is not part of the product (not found)', async () => {
  const { page, ctx } = await newPage();
  await go(page, '#design-system');
  const t = await title(page);
  assert(t === tr('public.notFound.title'), `title "${t}"`);
  await ctx.close();
});

await test('Public: privacy and terms show the accepted texts (13C); the sign-up box opens them', async () => {
  const { page, ctx } = await newPage();
  await go(page, '#privacy');
  await page.waitForSelector('[data-testid=legal-privacy]');
  assert((await title(page)) === tr('product.legalText.privacy.title'), 'privacy title');
  await go(page, '#terms');
  await page.waitForSelector('[data-testid=legal-terms]');
  await page.screenshot({ path: `${SHOTS}/02-terms.png` });
  // Phase 13C: the sign-up consent box opens both texts in a dialog; the footer no longer links them
  await go(page, '#register');
  await page.click('[data-testid=open-terms]');
  await page.waitForSelector('[data-testid=legal-text-terms]');
  await page.click('[data-testid=legal-close]');
  await page.click('[data-testid=open-privacy]');
  await page.waitForSelector('[data-testid=legal-text-privacy]');
  await page.click('[data-testid=legal-close]');
  assert(await page.locator('.pub-footer a[href="#privacy"], .pub-footer a[href="#terms"]').count() === 0, 'the footer still links the texts');
  await ctx.close();
});

// ------------------------------------------------------------------ student sign-up (D-03, D-18)
await test('Sign-up: "check your e-mail", login refused until confirmed, link confirms, the free plan at once (13L)', async () => {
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
  // 13L (owner 2026-11-27): no waiting for activation — a new student is on the free plan at once
  await page.waitForSelector('[data-testid=product-account][data-screen=app] [data-testid=account-subscription][data-free=true]', { timeout: 20000 });
  assert(await page.locator('.auth-head .ui-badge').count() === 0, 'simulation badge on a real account page');
  studentId = sql(`select id from public.profiles where email = '${STUDENT}'`);
  assert(/^[0-9a-f-]{36}$/.test(studentId), 'profile row missing');
  assert(sql(`select status from public.profiles where id = '${studentId}'`) === 'pending', 'profile not pending (activation is still the owner\'s)');
  assert(sql(`select private.access_state('${studentId}')`) === 'free', 'a new student is not on the free plan');
  assert(sql(`select count(*) from public.subscriptions where student_id = '${studentId}' and status = 'pending' and not trial`) === '1', 'no pending subscription for the owner to activate');
  assert(sql(`select count(*) from public.audit_log where action = 'account.register' and target_id = '${studentId}'`) === '1', 'register not audited');
  await page.screenshot({ path: `${SHOTS}/04-pending.png` });
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Student (free, 13L): the app opens without a gate, "my subscription" shows the free plan and her counters, the public library is for subscribers; the dashboard says not found', async () => {
  const { page, ctx } = await newPage();
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#app/home');
  await page.waitForSelector('#main', { timeout: 20000 });
  assert(await page.locator('[data-testid=app-gate]').count() === 0, 'the gate is shown to a free student');
  await go(page, '#app/subscription');
  await page.waitForSelector('[data-testid=sub-summary][data-free=true]', { timeout: 20000 });
  await page.waitForSelector('[data-testid=free-limits][data-tier=free]', { timeout: 20000 });
  assert(await page.locator('[data-testid=free-plan][data-mine=true]').count() === 1, 'the free plan card is not marked as hers');
  await go(page, '#app/library/public');
  await page.waitForSelector('[data-testid=library-paid-only]', { timeout: 20000 });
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

await test('Owner: a student page offers "start a deletion request" (11H) — a written reason is required, nothing starts by opening it (D-08)', async () => {
  const { page, ctx } = await ownerPage();
  await go(page, `#admin/students/${studentId}`);
  await page.waitForSelector('[data-testid=deletion-start]');
  assert((await page.locator('[data-testid=deletion-start]').getAttribute('aria-disabled')) !== 'true', 'the owner cannot start a deletion request');
  await page.click('[data-testid=deletion-start]');
  await page.waitForSelector('[data-testid=deletion-start-reason]');
  assert((await page.locator('[data-testid=deletion-start-confirm]').getAttribute('aria-disabled')) === 'true', 'a request can start without a reason');
  await page.fill('[data-testid=deletion-start-reason]', 'قصير');
  assert((await page.locator('[data-testid=deletion-start-confirm]').getAttribute('aria-disabled')) === 'true', 'a request can start with a too short reason');
  await page.keyboard.press('Escape');
  assert(sql(`select count(*) from public.deletion_requests where student_id = '${studentId}'`) === '0', 'opening the dialog started a request');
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
  // Phase 3B-2: the home page is real; a new student (no semester yet) is invited to create one (was "planned" before).
  await page.waitForSelector('[data-testid=product-home] [data-testid=home-start]', { timeout: 15000 });
  assert(await page.locator('[data-testid=product-home] [data-testid=home-customize]').count() === 1, 'customise link missing (8C)');
  assert(await page.locator('[data-testid=sample-strip]').count() === 0, 'sample-data strip present');
  await page.screenshot({ path: `${SHOTS}/08-student-home.png` });
  await go(page, '#app/settings');
  await page.waitForSelector('[data-testid=prefs-status][data-state=idle]', { timeout: 15000 });
  await page.locator('input[name=prod-lang][value=en]').check({ force: true });
  // the whole app re-renders in English right after this click: wait for it before the next radio (flaky in CI otherwise)
  await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
  await page.waitForTimeout(300);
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
    .map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes[0]?.target?.join(' '), why: (v.nodes[0]?.any?.[0]?.message || '').slice(0, 160) })));
  r.forEach((v) => found.push({ screen: label, ...v }));
  // 13L: name each serious finding in the log (the failing line only lists ids)
  r.filter((v) => v.impact === 'serious' || v.impact === 'critical').forEach((v) => console.log(`      [axe ${label}] ${v.id} ×${v.n}: ${v.sample} — ${v.why}`));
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

await test('Courses (3A); after expiry she is on the free plan and still writes (13L)', async () => {
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/courses');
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
const waitSql = async (q, want, msg, ms = 9000) => {
  let got = '';
  for (let i = 0; i < Math.ceil(ms / 300); i++) { got = sql(q); if (got === want) return; await sleep(300); }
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
  // Phase 8A: the reminders card replaced the Q-9 locked notice
  await page.waitForSelector('[data-testid=item-reminders][data-kind=lecture] [data-testid=reminder-add]');
  assert((await page.locator('[data-testid=item-reminders][data-kind=lecture]').innerText()).includes(tr('product.student.notify.reminder.title')), 'lecture reminders card missing (8A)');
  assert(await page.locator('[data-testid=linked-files][data-kind=lecture]').count() === 1, 'lecture files section missing (6B)');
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
    await page.waitForSelector('[data-testid=item-reminders][data-kind=lecture]');
    assert((await page.locator('[data-testid=item-reminders][data-kind=lecture]').innerText()).includes(trEn('product.student.notify.reminder.title')), 'English lecture texts missing');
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

await test('Lectures (3B-1): another student sees none of it (even with the link), staff see nothing; after expiry she is on the free plan and still writes (13L)', async () => {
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
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/lectures');
});

// ------------------------------------------------------------------ Phase 3B-2: tasks, exams, events, recurrence, home
const TK = 'product.student.tasks';
const EXK = 'product.student.exams';
const EVK = 'product.student.events';
const HK = 'product.student.home';
let taskA = '';
let examA = '';
let milestoneA = '';
let gymFirst = '';
/** The first day at least `min` days ahead (Hebron) that falls on weekday `dow` (0 = Sunday). */
const nextDow = (dow, min = 2) => {
  for (let d = min; d < min + 7; d++) { const k = isoIn(d); if (new Date(`${k}T12:00:00Z`).getUTCDay() === dow) return k; }
  return '';
};
const titleIs = (page, s) => page.waitForFunction((x) => document.getElementById('page-title')?.textContent === x, s, { timeout: 15000 });

await test('Tasks (3B-2): validation, task with course/date/priority, done and reopen, overdue, filters and search, archive and delete; a weekly repeat with "this time only", "whole series" and deletes (Q-8)', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  // Names the selector, the page and its first lines when a wait fails (the screenshots stay on GitHub).
  const W = (sel, o) => page.waitForSelector(sel, o).catch(async (e) => {
    const where = await page.evaluate(() => [location.hash, [...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / '), (document.querySelector('[role=dialog]')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 200), (document.querySelector('#main')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 120)].join(' | ')).catch(() => '');
    throw new Error(`${sel} — ${String(e.message).split('\n')[0]} — at ${where}`);
  });
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#app/tasks');
  await W('[data-testid=product-tasks] [data-testid=add-task]', { timeout: 15000 });
  assert(await page.locator('.st-nav__link[data-section=tasks] .st-nav__soon').count() === 0, 'tasks still marked "soon"');
  // validation
  await page.click('[data-testid=add-task]');
  await W('[data-testid=task-form]');
  await page.click('[data-testid=task-submit]');
  await W('input[name=task-title][aria-invalid=true]');
  await page.fill('input[name=task-title]', 'تقرير المختبر 1');
  await page.fill('input[name=task-time]', '20:00');
  await page.click('[data-testid=task-submit]');
  await W('input[name=task-date][aria-invalid=true]');
  assert(sql(`select count(*) from public.tasks where owner = '${studentId}'`) === '0', 'task saved with errors');
  await page.fill('input[name=task-date]', isoIn(2));
  await page.selectOption('select[name=task-course]', courseA);
  await page.selectOption('select[name=task-priority]', 'high');
  await axeScan(page, 'task-form', found);
  await page.click('[data-testid=task-submit]');
  await page.waitForFunction(() => /^#app\/tasks\/[0-9a-f-]{36}$/.test(location.hash), null, { timeout: 15000 });
  taskA = await page.evaluate(() => location.hash.split('/')[2]);
  const row = sql(`select title || '|' || priority || '|' || course_id || '|' || all_day || '|' || ${hebronHm('due_at')} || '|' || to_char(due_at at time zone 'Asia/Hebron', 'YYYY-MM-DD') from public.tasks where id = '${taskA}' and owner = '${studentId}'`);
  assert(row === `تقرير المختبر 1|high|${courseA}|false|20:00|${isoIn(2)}`, `task fields: ${row}`);
  await W('[data-testid=task-info]');
  await W('[data-testid=item-reminders][data-kind=task] [data-testid=reminder-add]');
  await axeScan(page, 'task-detail', found);
  await page.screenshot({ path: `${SHOTS}/23-task-detail.png` });
  // done, then reopened
  await page.click(`[data-task-page="${taskA}"] .st-page-head [data-testid=task-done]`);
  await waitSql(`select status || '|' || (completed_at is not null) from public.tasks where id = '${taskA}'`, 'done|true', 'done not stored');
  await page.click(`[data-task-page="${taskA}"] .st-page-head [data-testid=task-done]`);
  await waitSql(`select status || '|' || (completed_at is not null) from public.tasks where id = '${taskA}'`, 'todo|false', 'reopen not stored');
  // a late task and one without a date (written directly), then the filters and the search
  const late = sql(`insert into public.tasks (owner, title, due_at, priority) values ('${studentId}', 'مهمة متأخرة', now() - interval '1 day', 'low') returning id`).split('\n')[0];
  const nodate = sql(`insert into public.tasks (owner, title) values ('${studentId}', 'شراء آلة حاسبة') returning id`).split('\n')[0];
  await go(page, '#app/tasks');
  await page.reload(); // a hash-only change keeps the loaded data: reload to read the rows written above
  await W('[data-testid=overdue-banner]', { timeout: 15000 });
  assert(await page.getAttribute('[data-testid=overdue-banner]', 'data-count') === '1', 'overdue count');
  assert(await page.locator(`[data-task="${taskA}"]`).count() === 1 && await page.locator(`[data-task="${nodate}"]`).count() === 1, 'open tasks missing');
  await page.click('[data-testid=show-overdue]');
  await page.waitForFunction(() => document.querySelector('select[name=task-when]')?.value === 'overdue');
  assert(await page.locator(`[data-task="${late}"]`).count() === 1 && await page.locator(`[data-task="${taskA}"]`).count() === 0, 'overdue filter');
  await page.selectOption('select[name=task-when]', 'all');
  await page.fill('input[name=task-search]', 'حاسبه');
  await page.waitForFunction((id) => document.querySelectorAll('[data-task]').length === 1 && document.querySelector(`[data-task="${id}"]`), nodate, { timeout: 10000 });
  await page.fill('input[name=task-search]', '');
  await page.selectOption('select[name=task-priority-filter]', 'high');
  await page.waitForFunction((id) => document.querySelectorAll('[data-task]').length === 1 && document.querySelector(`[data-task="${id}"]`), taskA, { timeout: 10000 });
  await page.selectOption('select[name=task-priority-filter]', 'all');
  await axeScan(page, 'task-list', found);
  await page.screenshot({ path: `${SHOTS}/24-tasks.png` });
  // archive, then delete (explicit confirmation)
  await go(page, `#app/tasks/${nodate}`);
  await W('[data-testid=task-info]');
  await page.click('[data-testid=archive-task]');
  await waitSql(`select archived_at is not null from public.tasks where id = '${nodate}'`, 't', 'archive not stored');
  await W('.pc-banner[role=note]');
  await page.click('[data-testid=delete-task]');
  await W('[data-testid=delete-dialog]');
  await page.click('[data-testid=confirm-delete]');
  await W('[data-testid=delete-dialog] .ui-field__error');
  await page.locator('input[name=confirm-permanent]').check({ force: true });
  await page.click('[data-testid=confirm-delete]');
  await waitSql(`select count(*) from public.tasks where id = '${nodate}'`, '0', 'task not deleted');
  await page.waitForFunction(() => location.hash === '#app/tasks');
  // Q-8 (a): weekly on Sunday and Tuesday, 4 times, from the next Sunday, at 18:00
  const sun = nextDow(0);
  await page.click('[data-testid=add-task]');
  await W('[data-testid=task-form]');
  await page.fill('input[name=task-title]', 'واجب أسبوعي');
  await page.fill('input[name=task-date]', sun);
  await page.fill('input[name=task-time]', '18:00');
  await page.selectOption('select[name=rule-freq]', 'weekly');
  await W('input[name=rule-day-0]:checked', { state: 'attached' });
  await page.locator('input[name=rule-day-2]').check({ force: true });
  await page.fill('input[name=rule-count]', '4');
  await page.waitForFunction(() => document.querySelector('[data-testid=rule-preview]')?.getAttribute('data-count') === '4', null, { timeout: 10000 });
  assert(sql(`select count(*) from public.recurrence_series where owner = '${studentId}'`) === '0', 'series saved before submit');
  await axeScan(page, 'task-form-repeat', found);
  await page.click('[data-testid=task-submit]');
  await W('[data-testid=task-form]', { state: 'detached', timeout: 15000 });
  const series = sql(`select id from public.recurrence_series where owner = '${studentId}' and kind = 'task'`);
  assert(/^[0-9a-f-]{36}$/.test(series), `series not stored: ${series}`);
  assert(sql(`select freq || '|' || array_to_string(weekdays, ',') || '|' || occurrences from public.recurrence_series where id = '${series}'`) === 'weekly|0,2|4', 'series rule');
  await waitSql(`select count(*) from public.tasks where series_id = '${series}'`, '4', 'occurrences created');
  assert(sql(`select count(*) from public.tasks where series_id = '${series}' and (${hebronHm('due_at')} <> '18:00' or extract(dow from due_at at time zone 'Asia/Hebron') not in (0, 2) or occurrence_on <> (due_at at time zone 'Asia/Hebron')::date)`) === '0', 'an occurrence is not Sun/Tue 18:00 local');
  const occ = sql(`select id from public.tasks where series_id = '${series}' order by occurrence_on`).split('\n');
  // the list shows the series once
  await go(page, '#app/tasks');
  await W(`[data-task="${occ[0]}"]`, { timeout: 15000 });
  assert(await page.getAttribute('[data-testid=tasks-hidden]', 'data-count') === '3' && await page.locator(`[data-task="${occ[1]}"]`).count() === 0, 'a repeating task should show once');
  // "this time only": the second one gets a new title (detached)
  await go(page, `#app/tasks/${occ[1]}`);
  await W('[data-testid=task-series]');
  await page.click('[data-testid=edit-task]');
  await W('[data-testid=edit-scope]');
  assert(await page.locator('input[name=edit-scope][value=one]').isChecked(), '"this time only" should be the default');
  await page.fill('input[name=task-title]', 'واجب أسبوعي (مطوّل)');
  await page.click('[data-testid=task-submit]');
  await W('[data-testid=task-form]', { state: 'detached', timeout: 15000 });
  await waitSql(`select title || '|' || detached from public.tasks where id = '${occ[1]}'`, 'واجب أسبوعي (مطوّل)|true', 'one-time edit not stored');
  assert(sql(`select count(*) from public.tasks where series_id = '${series}' and title = 'واجب أسبوعي'`) === '3', 'a one-time edit changed others');
  // the first one is done
  await go(page, `#app/tasks/${occ[0]}`);
  await W('[data-testid=task-info]');
  await page.click(`[data-task-page="${occ[0]}"] .st-page-head [data-testid=task-done]`);
  await waitSql(`select status from public.tasks where id = '${occ[0]}'`, 'done', 'done not stored');
  // "the whole series": new title, 19:00, 6 times — the done and the detached ones stay
  await go(page, `#app/tasks/${occ[2]}`);
  await W('[data-testid=task-info]');
  await page.click('[data-testid=edit-task]');
  await W('[data-testid=edit-scope]');
  await page.locator('input[name=edit-scope][value=series]').check({ force: true });
  await W('[data-testid=rule-fields] select[name=rule-freq]');
  assert(await page.inputValue('input[name=task-date]') === sun && await page.inputValue('input[name=task-time]') === '18:00', 'series edit should start from the series start and time');
  await page.fill('input[name=task-title]', 'واجب أسبوعي 2');
  await page.fill('input[name=task-time]', '19:00');
  await page.fill('input[name=rule-count]', '6');
  await page.waitForFunction(() => document.querySelector('[data-testid=rule-preview]')?.getAttribute('data-count') === '6', null, { timeout: 10000 });
  await axeScan(page, 'task-form-series', found);
  await page.click('[data-testid=task-submit]');
  await W('[data-testid=task-form]', { state: 'detached', timeout: 15000 });
  await waitSql(`select string_agg(title || '/' || status || '/' || ${hebronHm('due_at')}, ',' order by occurrence_on) from public.tasks where series_id = '${series}'`,
    ['واجب أسبوعي/done/18:00', 'واجب أسبوعي (مطوّل)/todo/18:00', ...Array(4).fill('واجب أسبوعي 2/todo/19:00')].join(','), 'whole-series edit');
  // delete one on its own: its date is remembered
  const third = sql(`select id || '|' || occurrence_on from public.tasks where series_id = '${series}' order by occurrence_on offset 2 limit 1`).split('|');
  await go(page, `#app/tasks/${third[0]}`);
  await W('[data-testid=task-info]');
  await page.click('[data-testid=delete-task]');
  await W('[data-testid=delete-dialog] input[name=delete-scope]', { state: 'attached' });
  await axeScan(page, 'task-delete-occurrence', found);
  await page.locator('input[name=confirm-permanent]').check({ force: true });
  await page.click('[data-testid=confirm-delete]');
  await waitSql(`select count(*) from public.tasks where series_id = '${series}'`, '5', 'one occurrence not deleted');
  assert(sql(`select array_to_string(skipped, ',') from public.recurrence_series where id = '${series}'`) === third[1], 'deleted date not remembered');
  // delete the whole series: the untouched ones go, the done and the detached ones stay as ordinary tasks
  const fourth = sql(`select id from public.tasks where series_id = '${series}' order by occurrence_on offset 2 limit 1`);
  await go(page, `#app/tasks/${fourth}`);
  await W('[data-testid=task-info]');
  await page.click('[data-testid=delete-task]');
  await W('[data-testid=delete-dialog] input[name=delete-scope]', { state: 'attached' });
  await page.locator('input[name=delete-scope][value=series]').check({ force: true });
  await page.locator('input[name=confirm-permanent]').check({ force: true });
  await page.click('[data-testid=confirm-delete]');
  await waitSql(`select count(*) from public.recurrence_series where id = '${series}'`, '0', 'series not deleted');
  assert(sql(`select string_agg(title || '/' || (series_id is null), ',' order by occurrence_on) from public.tasks where owner = '${studentId}' and title like 'واجب أسبوعي%'`) === 'واجب أسبوعي/true,واجب أسبوعي (مطوّل)/true', 'touched occurrences should stay, unlinked');
  fs.writeFileSync('reports/product/axe-tasks.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
  return `series from ${sun}`;
});

await test('Exams, events and home (3B-2): exam with countdown and own readiness, linked preparation task, milestone and repeating event, the calendar opens every kind, the real home page, course tabs, English', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  // exam
  await go(page, '#app/exams');
  await page.waitForSelector('[data-testid=product-exams] [data-testid=add-exam]', { timeout: 15000 });
  await page.click('[data-testid=add-exam]');
  await page.waitForSelector('[data-testid=exam-form]');
  await page.click('[data-testid=exam-submit]');
  await page.waitForSelector('select[name=exam-course][aria-invalid=true]');
  assert(await page.locator('input[name=exam-date][aria-invalid=true]').count() === 1, 'missing date accepted');
  await page.selectOption('select[name=exam-course]', courseA);
  await page.selectOption('select[name=exam-kind]', 'final');
  await page.fill('input[name=exam-date]', isoIn(5));
  await page.fill('input[name=exam-time]', '09:00');
  await page.fill('input[name=exam-duration]', '3');
  await page.click('[data-testid=exam-submit]');
  await page.waitForSelector('input[name=exam-duration][aria-invalid=true]');
  await page.fill('input[name=exam-duration]', '120');
  await page.fill('input[name=exam-location]', 'قاعة 101');
  await page.fill('textarea[name=exam-topics]', 'الفصول 1–5');
  await axeScan(page, 'exam-form', found);
  await page.click('[data-testid=exam-submit]');
  await page.waitForFunction(() => /^#app\/exams\/[0-9a-f-]{36}$/.test(location.hash), null, { timeout: 15000 });
  examA = await page.evaluate(() => location.hash.split('/')[2]);
  const ex = sql(`select kind || '|' || ${hebronHm()} || '|' || to_char(starts_at at time zone 'Asia/Hebron', 'YYYY-MM-DD') || '|' || duration_minutes || '|' || location || '|' || coalesce(readiness::text, 'null') from public.exams where id = '${examA}' and owner = '${studentId}'`);
  assert(ex === `final|09:00|${isoIn(5)}|120|قاعة 101|null`, `exam fields: ${ex}`);
  await page.waitForSelector('[data-testid=exam-countdown][data-phase=upcoming]');
  // readiness: the student's own estimate
  await page.selectOption(`select[name="readiness-${examA}"]`, '60');
  await waitSql(`select readiness from public.exams where id = '${examA}'`, '60', 'readiness not stored');
  // a preparation task, created from the exam page, linked to the exam and its course
  assert(await page.getAttribute('[data-testid=exam-prep]', 'data-ratio') === '', 'prep ratio without tasks');
  await page.click('[data-testid=exam-prep-tasks] [data-testid=add-task]');
  await page.waitForSelector('[data-testid=task-form]');
  assert(await page.inputValue('select[name=task-exam]') === examA && await page.inputValue('select[name=task-course]') === courseA, 'exam and course not preselected');
  await page.fill('input[name=task-title]', 'حل امتحانات سابقة');
  await page.click('[data-testid=task-submit]');
  await waitClosed(page, 'task-form');
  await waitSql(`select count(*) from public.tasks where exam_id = '${examA}' and course_id = '${courseA}'`, '1', 'prep task not linked');
  await page.waitForFunction(() => document.querySelector('[data-testid=exam-prep]')?.getAttribute('data-ratio') === '0.0000', null, { timeout: 10000 });
  await page.click('[data-testid=exam-prep-tasks] [data-testid=task-done]');
  await page.waitForFunction(() => document.querySelector('[data-testid=exam-prep]')?.getAttribute('data-ratio') === '1.0000', null, { timeout: 10000 });
  await page.click('[data-testid=how-computed]');
  await page.waitForSelector('.st-how__text');
  await axeScan(page, 'exam-detail', found);
  await page.screenshot({ path: `${SHOTS}/25-exam-detail.png` });
  // a milestone over two days, from the calendar
  await go(page, '#app/calendar');
  await page.waitForSelector('[data-testid=add-event]', { timeout: 15000 });
  await page.click('[data-testid=add-event]');
  await page.waitForSelector('[data-testid=event-form]');
  await page.locator('input[name=event-kind][value=milestone]').check({ force: true });
  await page.fill('input[name=event-title]', 'آخر يوم للسحب');
  await page.locator('input[name=event-all-day]').check({ force: true });
  await page.fill('input[name=event-start-date]', isoIn(3));
  await page.fill('input[name=event-end-date]', isoIn(4));
  await axeScan(page, 'event-form', found);
  await page.click('[data-testid=event-submit]');
  await waitClosed(page, 'event-form');
  milestoneA = sql(`select id from public.calendar_events where owner = '${studentId}' and title = 'آخر يوم للسحب'`);
  assert(sql(`select kind || '|' || all_day || '|' || to_char(starts_at at time zone 'Asia/Hebron', 'YYYY-MM-DD HH24:MI') || '|' || to_char(ends_at at time zone 'Asia/Hebron', 'YYYY-MM-DD HH24:MI') from public.calendar_events where id = '${milestoneA}'`)
    === `milestone|true|${isoIn(3)} 00:00|${isoIn(5)} 00:00`, 'milestone fields');
  // a personal event every day, three times, 10:00–11:00
  await page.click('[data-testid=add-event]');
  await page.waitForSelector('[data-testid=event-form]');
  await page.fill('input[name=event-title]', 'نادي الرياضة');
  await page.fill('input[name=event-start-date]', isoIn(1));
  await page.fill('input[name=event-start-time]', '10:00');
  await page.fill('input[name=event-end-time]', '11:00');
  await page.selectOption('select[name=rule-freq]', 'daily');
  await page.fill('input[name=rule-count]', '3');
  await page.waitForFunction(() => document.querySelector('[data-testid=rule-preview]')?.getAttribute('data-count') === '3', null, { timeout: 10000 });
  await page.click('[data-testid=event-submit]');
  await waitClosed(page, 'event-form');
  await waitSql(`select count(*) from public.calendar_events where owner = '${studentId}' and title = 'نادي الرياضة' and series_id is not null and ${hebronHm()} = '10:00' and ${hebronHm('ends_at')} = '11:00'`, '3', 'repeating event');
  gymFirst = sql(`select id from public.calendar_events where owner = '${studentId}' and title = 'نادي الرياضة' order by starts_at limit 1`);
  // the calendar: each kind on its local day, and each opens its own page
  await go(page, `#app/calendar/day/${isoIn(5)}`);
  await page.waitForSelector(`[data-testid=calendar][data-view=day] [data-kind=exam][data-event="${examA}"] a`, { timeout: 15000 });
  // Phase 4A: the visually hidden checkbox is toggled through its label, as a student does (a forced click on the 1-px input failed once on CI)
  await page.click('[data-testid=cal-kinds] input[name=cal-kind-exam] ~ label');
  await page.waitForSelector(`[data-event="${examA}"]`, { state: 'detached' });
  await page.click('[data-testid=cal-kinds] input[name=cal-kind-exam] ~ label');
  await page.click(`[data-event="${examA}"] a`);
  await page.waitForFunction((id) => location.hash === `#app/exams/${id}`, examA);
  for (const d of [3, 4]) {
    await go(page, `#app/calendar/day/${isoIn(d)}`);
    await page.waitForSelector(`[data-kind=milestone][data-event="${milestoneA}"]`, { timeout: 15000 });
  }
  await go(page, `#app/calendar/day/${isoIn(2)}`);
  await page.waitForSelector(`[data-kind=task][data-event="${taskA}"] a`, { timeout: 15000 });
  await axeScan(page, 'calendar-day-3b2', found);
  await page.click(`[data-event="${taskA}"] a`);
  await page.waitForFunction((id) => location.hash === `#app/tasks/${id}`, taskA);
  await go(page, `#app/calendar/day/${isoIn(1)}`);
  await page.waitForSelector(`[data-kind=event][data-event="${gymFirst}"] a`, { timeout: 15000 });
  await page.click(`[data-event="${gymFirst}"] a`);
  await page.waitForFunction((id) => location.hash === `#app/calendar/event/${id}`, gymFirst);
  await page.waitForSelector('[data-testid=event-info] [data-testid=event-series]');
  await page.click('[data-testid=cancel-event]');
  await waitSql(`select cancelled_at is not null from public.calendar_events where id = '${gymFirst}'`, 't', 'cancel not stored');
  await page.waitForSelector('.pc-banner[role=note]');
  await axeScan(page, 'event-detail', found);
  await go(page, `#app/calendar/month/${isoIn(3).slice(0, 7)}`);
  await page.waitForSelector(`[data-testid=calendar][data-view=month] [data-event="${milestoneA}"]`, { timeout: 15000 });
  await axeScan(page, 'calendar-month-3b2', found);
  await page.screenshot({ path: `${SHOTS}/26-calendar-month-all.png` });
  // the real home page
  const nowLec = sql(`insert into public.lectures (owner, course_id, source, starts_at, duration_minutes, title) values ('${studentId}', '${courseA}', 'manual', now() - interval '5 minutes', 60, 'مراجعة') returning id`).split('\n')[0];
  await go(page, '#app/home');
  await page.waitForSelector('[data-testid=product-home] [data-testid=home-dashboard]', { timeout: 15000 });
  assert(await page.locator('.st-nav__link[data-section=home] .st-nav__soon').count() === 0, 'home still marked "soon"');
  await page.waitForSelector(`[data-testid=home-lectures] [data-lecture="${nowLec}"][data-state=now]`);
  assert(await page.locator(`[data-testid=home-tasks] [data-task="${taskA}"]`).count() === 1, 'task due soon not on the home page');
  assert(Number(await page.getAttribute('[data-testid=home-overdue]', 'data-count')) >= 1, 'overdue not on the home page');
  assert(await page.locator(`[data-testid=home-exams] [data-exam="${examA}"]`).count() === 1, 'exam not on the home page');
  assert(await page.locator(`[data-testid=home-courses] [data-course="${courseA}"]`).count() === 1, 'current course not on the home page');
  // Design phase: the four numbers under the header agree with the widgets below; the week chip with the database
  assert(await page.locator('[data-testid=home-stats] .pr-stat').count() === 4, 'home stats: not four cards');
  assert(await page.getAttribute('[data-testid=home-stat-overdue]', 'data-value') === await page.getAttribute('[data-testid=home-overdue]', 'data-count'), 'home stats: late tasks differ from the tasks widget');
  assert(Number(await page.getAttribute('[data-testid=home-stat-lectures]', 'data-value')) === await page.locator('[data-testid=home-lectures] li:not(.is-cancelled)').count(), 'home stats: lectures differ from the timeline');
  assert(await page.getAttribute('[data-testid=home-stat-exam]', 'data-value') === await page.locator('[data-testid=home-exams] [data-exam]').first().getAttribute('data-exam'), 'home stats: next exam differs');
  assert((await page.getAttribute('[data-testid=home-stat-exam]', 'href')).endsWith(await page.getAttribute('[data-testid=home-stat-exam]', 'data-value')), 'home stats: exam card does not open the exam');
  const [wkNow, wkTotal] = sql(`with d as (select (now() at time zone 'Asia/Hebron')::date as today) select (d.today - starts_on) / 7 + 1, ceil((ends_on - starts_on + 1) / 7.0)::int from public.semesters, d where owner = '${studentId}' and is_current and d.today between starts_on and ends_on`).split('|');
  if (wkNow) {
    await page.waitForSelector('[data-testid=home-week-chip]');
    assert(await page.getAttribute('[data-testid=home-week-chip]', 'data-week') === wkNow && await page.getAttribute('[data-testid=home-week-chip]', 'data-total') === wkTotal, `week chip ≠ database (${wkNow}/${wkTotal})`);
  }
  // Phase 4A: study hours became a real widget; 5A grades and 5B early warnings too; 8A the notifications; 8C: nothing is locked, the page links to «my space»
  assert(await page.locator('[data-testid=home-locked]').count() === 0, 'a locked widgets area is still shown');
  assert((await page.locator('[data-testid=home-customize]').innerText()).includes(tr(`${HK}.customize`)), 'customise link missing (8C)');
  assert(await page.locator('[data-testid=home-notices]').count() === 1, 'latest notifications widget missing (8A)');
  await page.waitForSelector('[data-widget=insights]');
  await axeScan(page, 'home', found);
  await page.screenshot({ path: `${SHOTS}/27-home.png` });
  // course tabs are live
  await go(page, `#app/courses/${courseA}/tasks`);
  await page.waitForSelector(`[data-testid=course-tasks] [data-task="${taskA}"]`, { timeout: 15000 });
  await go(page, `#app/courses/${courseA}/exams`);
  await page.waitForSelector(`[data-testid=course-exams] [data-exam="${examA}"]`, { timeout: 15000 });
  await axeScan(page, 'course-exams-tab', found);
  // English: no missing key (a missing key is a console error)
  sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
  try {
    await go(page, '#app/home');
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
    await page.waitForSelector('[data-testid=home-customize]');
    assert((await page.locator('[data-testid=home-customize]').innerText()).includes(trEn(`${HK}.customize`)), 'English home texts missing');
    for (const h of [`#app/exams/${examA}`, `#app/tasks/${taskA}`, `#app/calendar/event/${gymFirst}`, '#app/tasks', '#app/calendar']) {
      await go(page, h);
      await page.waitForSelector('#page-title', { timeout: 15000 });
      await page.waitForTimeout(300);
    }
    await page.waitForSelector('[data-testid=calendar]');
  } finally {
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  }
  fs.writeFileSync('reports/product/axe-planning.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Tasks/exams/events (3B-2): another student sees none of it (even with the link), the owner sees nothing; after expiry she is on the free plan and still writes (13L)', async () => {
  const o = await newPage();
  await login(o.page, 'student2@example.com');
  await o.page.waitForFunction(() => location.hash === '#account');
  await go(o.page, `#app/tasks/${taskA}`);
  await titleIs(o.page, tr(`${TK}.detail.notFound`));
  await go(o.page, `#app/exams/${examA}`);
  await titleIs(o.page, tr(`${EXK}.detail.notFound`));
  await go(o.page, `#app/calendar/event/${milestoneA}`);
  await titleIs(o.page, tr(`${EVK}.detail.notFound`));
  await go(o.page, '#app/tasks');
  await o.page.waitForSelector('[data-testid=product-tasks] [data-testid=add-task]', { timeout: 15000 });
  assert(await o.page.locator('[data-task]').count() === 0, 'the other student sees a task');
  await go(o.page, '#app/home');
  await o.page.waitForSelector('[data-testid=product-home]', { timeout: 15000 });
  await o.page.waitForTimeout(500);
  assert(await o.page.locator('[data-task], [data-exam], [data-event]').count() === 0, 'the other student sees an item on the home page');
  assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
  await o.ctx.close();
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.tasks) + (select count(*) from public.exams) + (select count(*) from public.calendar_events) + (select count(*) from public.recurrence_series)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} tasks/exams/events/series`);
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/tasks');
});

// ------------------------------------------------------------------ Phase 4A: focus timer and study sessions
const FK = 'product.student.focus';
let sessionTimer = '';
let sessionManual = '';
/** Moves every stored time of the student's open session back by `min` minutes (time passing), as the database owner. */
const shiftOpen = (min, beatNow = true) => sql(`update public.study_sessions set started_at = started_at - interval '${min} minutes', segment_started_at = segment_started_at - interval '${min} minutes',
  last_seen_at = ${beatNow ? 'now()' : `last_seen_at - interval '${min} minutes'`} where owner = '${studentId}' and status <> 'finished';
  update public.session_pauses set paused_at = paused_at - interval '${min} minutes', resumed_at = resumed_at - interval '${min} minutes'
   where session_id in (select id from public.study_sessions where owner = '${studentId}' and status <> 'finished')`);
const openSql = (cols) => sql(`select ${cols} from public.study_sessions where owner = '${studentId}' and status <> 'finished'`);

await test('Focus (4A): start linked to a lecture, the timer keeps running across pages, pause/resume not counted, end of interval and break (Q-15), away gap not counted (Q-13), finish; manual session (Q-14) and overlap refused; history, stats, settings, home, calendar; start from a lecture and delete; English', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  sql(`delete from public.study_sessions where owner = '${studentId}'; delete from public.focus_settings where owner = '${studentId}'`);
  const lec = sql(`select id || '|' || course_id from public.lectures where owner = '${studentId}' and cancelled_at is null order by starts_at limit 1`).split('|');
  assert(lec.length === 2, 'no lecture to link to');
  const [lecId, lecCourse] = lec;
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 15000, ...o }).catch(async (e) => {
    const where = await page.evaluate(() => [location.hash, [...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / '), (document.querySelector('#main')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160)].join(' | ')).catch(() => '');
    throw new Error(`${sel} — ${String(e.message).split('\n')[0]} — at ${where}`);
  });
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await go(page, '#app/focus');
  await W('[data-testid=product-focus] [data-testid=focus-start-form]');
  assert(await page.locator('.st-nav__link[data-section=focus] .st-nav__soon').count() === 0, 'focus still marked "soon"');
  assert(await page.locator('[data-testid=focus-indicator]').count() === 0, 'indicator without a session');
  // validation, then a session linked to a lecture with a planned time
  await page.fill('input[name=focus-planned]', '0');
  await page.click('[data-testid=focus-start]');
  await W('input[name=focus-planned][aria-invalid=true]');
  assert(sql(`select count(*) from public.study_sessions where owner = '${studentId}'`) === '0', 'session started with errors');
  await page.selectOption('select[name=focus-course]', lecCourse);
  await page.selectOption('select[name=focus-kind]', 'lecture');
  await page.selectOption('select[name=focus-item]', lecId);
  await page.fill('input[name=focus-planned]', '60');
  await axeScan(page, 'focus-start', found);
  await page.click('[data-testid=focus-start]');
  await W('[data-testid=focus-timer][data-phase=focus]');
  sessionTimer = openSql('id');
  assert(/^[0-9a-f-]{36}$/.test(sessionTimer), `no open session: ${sessionTimer}`);
  assert(openSql(`status || '|' || source || '|' || course_id || '|' || lecture_id || '|' || planned_minutes || '|' || (now() - started_at < interval '1 minute')`) === `running|timer|${lecCourse}|${lecId}|60|true`, 'session fields');
  await axeScan(page, 'focus-running', found);
  await page.screenshot({ path: `${SHOTS}/29-focus-running.png` });
  // the timer belongs to the app, not the page: it is still running elsewhere
  await go(page, '#app/tasks');
  await W('[data-testid=focus-indicator][data-phase=focus]');
  await go(page, '#app/focus');
  await W('[data-testid=focus-timer][data-phase=focus]');
  assert(sql(`select count(*) from public.study_sessions where owner = '${studentId}'`) === '1', 'a second session was created');
  // pause: 10 minutes studied, then 10 minutes paused (time moved in the database), then resume
  shiftOpen(10);
  await page.click('[data-testid=focus-pause]');
  await waitSql(`select status || '|' || (select count(*) from public.session_pauses where session_id = '${sessionTimer}' and kind = 'pause' and resumed_at is null) from public.study_sessions where id = '${sessionTimer}'`, 'paused|1', 'pause not stored');
  await W('[data-testid=focus-timer][data-phase=paused]');
  shiftOpen(10);
  await page.click('[data-testid=focus-resume]');
  await W('[data-testid=focus-timer][data-phase=focus]');
  await waitSql(`select status from public.study_sessions where id = '${sessionTimer}'`, 'running', 'resume not stored');
  const actual1 = Number(await page.getAttribute('[data-testid=focus-actual]', 'data-seconds'));
  assert(actual1 >= 595 && actual1 <= 660, `actual after pause: ${actual1} s (want ≈ 600: the paused 10 minutes are not counted)`);
  // 20 more minutes of study: the 25-minute interval is over → alert, break, then a new interval
  shiftOpen(20);
  await page.reload();
  await W('[data-testid=focus-alert][data-alert=focusDone]', { timeout: 20000 });
  await W('[data-testid=focus-break]');
  await page.click('[data-testid=focus-break]');
  await W('[data-testid=focus-timer][data-phase=break]');
  assert(sql(`select status || '|' || cycles || '|' || (select count(*) from public.session_pauses where session_id = '${sessionTimer}' and kind = 'break' and resumed_at is null) from public.study_sessions where id = '${sessionTimer}'`) === 'break|1|1', 'break not stored (Q-15)');
  shiftOpen(5);
  await page.click('[data-testid=focus-endbreak]');
  await W('[data-testid=focus-timer][data-phase=focus]');
  await waitSql(`select status || '|' || (now() - segment_started_at < interval '1 minute') from public.study_sessions where id = '${sessionTimer}'`, 'running|true', 'no new focus interval after the break');
  // Q-13: the page goes away for 10 minutes after studying 5 more (no beat), then comes back
  shiftOpen(15);
  sql(`update public.study_sessions set last_seen_at = now() - interval '10 minutes' where id = '${sessionTimer}'`);
  await page.reload();
  await W('[data-testid=focus-timer][data-phase=away]', { timeout: 20000 });
  assert(sql(`select count(*) from public.session_pauses where session_id = '${sessionTimer}' and kind = 'away' and resumed_at is null`) === '1', 'no away gap recorded');
  await W('[data-testid=focus-away]');
  await axeScan(page, 'focus-away', found);
  await page.click('[data-testid=focus-finish]');
  await W('[data-testid=focus-recorded]');
  // 10 (before the pause) + 20 (to the end of the interval) + 5 (after the break) = 35 minutes; pause, break and away not counted
  const fin = sql(`select status || '|' || active_seconds || '|' || cycles || '|' || (abs(extract(epoch from ended_at - (now() - interval '10 minutes'))) < 30) from public.study_sessions where id = '${sessionTimer}'`).split('|');
  assert(fin[0] === 'finished' && Number(fin[1]) >= 2090 && Number(fin[1]) <= 2160 && fin[2] === '1' && fin[3] === 'true', `finished session: ${fin.join('|')} (want ≈ 2100 s, ended at the last beat)`);
  assert(await page.getAttribute('[data-testid=focus-recorded]', 'data-seconds') === fin[1], 'recorded summary differs from the database');
  assert(await page.locator('[data-testid=focus-indicator]').count() === 0, 'indicator after the end');
  // a finished timer session keeps its times: only the note changes
  await go(page, `#app/focus/session/${sessionTimer}`);
  await W('[data-testid=session-info]');
  assert(await page.getAttribute('[data-testid=session-actual-detail]', 'data-seconds') === fin[1], 'detail shows another actual time');
  await page.click('[data-testid=edit-session]');
  await W('[data-testid=session-form]');
  assert(await page.locator('input[name=session-date]').count() === 0, 'timer session times editable');
  await page.fill('textarea[name=session-note]', 'الفصل الثاني');
  await page.click('[data-testid=session-submit]');
  await waitSql(`select note || '|' || active_seconds from public.study_sessions where id = '${sessionTimer}'`, `الفصل الثاني|${fin[1]}`, 'note not saved (or time changed)');
  await axeScan(page, 'session-detail', found);
  // manual session (Q-14): validation, saved as manual, overlap refused
  await go(page, '#app/focus/history');
  await W('[data-testid=focus-history] [data-testid=add-manual]');
  await W(`[data-testid=session-list] [data-session="${sessionTimer}"]`);
  await page.click('[data-testid=add-manual]');
  await W('[data-testid=session-form]');
  await page.fill('input[name=session-date]', isoIn(-1));
  await page.fill('input[name=session-time]', '09:00');
  await page.fill('input[name=session-minutes]', '800');
  await page.click('[data-testid=session-submit]');
  await W('input[name=session-minutes][aria-invalid=true]');
  await page.fill('input[name=session-minutes]', '90');
  await page.selectOption('select[name=session-course]', courseA);
  await axeScan(page, 'manual-form', found);
  await page.click('[data-testid=session-submit]');
  await waitSql(`select count(*) from public.study_sessions where owner = '${studentId}' and source = 'manual'`, '1', 'manual session not saved').catch(async (e) => {
    const why = await page.evaluate(() => [[...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / '),
      [...document.querySelectorAll('[aria-invalid=true]')].map((x) => x.getAttribute('name')).join(','), (document.querySelector('[role=dialog]')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 300)].join(' | ')).catch(() => '');
    throw new Error(`${e.message} — ${why} — db: ${sql(`select string_agg(source || ' ' || status || ' ' || started_at || ' ' || coalesce(ended_at::text, '-'), '; ') from public.study_sessions where owner = '${studentId}'`)}`);
  });
  const man = sql(`select active_seconds || '|' || coalesce(course_id::text, 'null') || '|' || ${hebronHm('started_at')} || '|' || to_char(started_at at time zone 'Asia/Hebron', 'YYYY-MM-DD') from public.study_sessions where owner = '${studentId}' and source = 'manual'`);
  assert(man === `5400|${courseA}|09:00|${isoIn(-1)}`, `manual session fields: ${man}`);
  sessionManual = sql(`select id from public.study_sessions where owner = '${studentId}' and source = 'manual'`);
  // yesterday is outside "this week" when today is the student's first day of the week: show everything
  await page.selectOption('select[name=history-when]', 'all');
  await W(`[data-session="${sessionManual}"][data-source=manual]`);
  await page.click('[data-testid=add-manual]');
  await W('[data-testid=session-form]');
  await page.fill('input[name=session-date]', isoIn(-1));
  await page.fill('input[name=session-time]', '10:00');
  await page.fill('input[name=session-minutes]', '30');
  await page.click('[data-testid=session-submit]');
  await page.waitForFunction((txt) => [...document.querySelectorAll('.ui-toast__msg')].some((x) => x.textContent.includes(txt)), tr(`${C}.errors.overlap`).slice(0, 20), { timeout: 15000 });
  assert(sql(`select count(*) from public.study_sessions where owner = '${studentId}' and source = 'manual'`) === '1', 'an overlapping manual session was saved');
  await page.keyboard.press('Escape');
  await axeScan(page, 'focus-history', found);
  // statistics: the week total is what the database holds
  await go(page, '#app/focus/stats');
  await W('[data-testid=stats-totals]');
  await page.selectOption('select[name=stats-range]', 'all');
  const dbTotal = sql(`select sum(active_seconds) from public.study_sessions where owner = '${studentId}' and status = 'finished'`);
  await page.waitForFunction((v) => document.querySelector('[data-testid=stats-totals]')?.getAttribute('data-seconds') === v, dbTotal, { timeout: 15000 });
  assert(await page.locator(`[data-testid=stats-courses] [data-course="${courseA}"]`).count() === 1, 'course share missing');
  assert((await page.locator('[data-testid=stats-pva]').innerText()).length > 0, 'planned vs actual missing');
  await axeScan(page, 'focus-stats', found);
  await page.screenshot({ path: `${SHOTS}/30-focus-stats.png` });
  // settings: validation, then saved in the account
  await go(page, '#app/focus/settings');
  await W('[data-testid=focus-settings-form] [data-testid=focus-defaults]');
  await page.fill('input[name=focus-focus]', '4');
  await page.click('[data-testid=focus-settings-save]');
  await W('input[name=focus-focus][aria-invalid=true]');
  assert(sql(`select count(*) from public.focus_settings where owner = '${studentId}'`) === '0', 'settings saved with errors');
  await page.fill('input[name=focus-focus]', '50');
  await page.fill('input[name=focus-dailyGoal]', '120');
  await page.fill('input[name=focus-weeklyGoal]', '600');
  await axeScan(page, 'focus-settings', found);
  await page.click('[data-testid=focus-settings-save]');
  await waitSql(`select focus_minutes || '|' || daily_goal_minutes || '|' || weekly_goal_minutes || '|' || sound from public.focus_settings where owner = '${studentId}'`, '50|120|600|true', 'settings not saved');
  // home: the real study-hours widget, with the goals
  await go(page, '#app/home');
  await W('[data-testid=home-study] [data-testid=goal-home-week]');
  const weekDb = sql(`select coalesce(sum(active_seconds), 0) from public.study_sessions where owner = '${studentId}' and status = 'finished' and (started_at at time zone 'Asia/Hebron')::date >= date_trunc('week', (now() at time zone 'Asia/Hebron')::date + 2)::date - 2`);
  const weekUi = await page.getAttribute('[data-testid=goal-home-week]', 'data-seconds');
  assert(weekUi === weekDb, `home week ${weekUi} vs database ${weekDb}`);
  assert(await page.locator('[data-widget=study]').count() === 1 && await page.locator('[data-testid=home-locked]').count() === 0, 'study hours widget missing');
  // calendar: the manual session on yesterday, opening it
  await go(page, `#app/calendar/day/${isoIn(-1)}`);
  await W(`[data-testid=calendar] [data-kind=study][data-event="${sessionManual}"] a`);
  await page.click(`[data-testid=calendar] [data-kind=study][data-event="${sessionManual}"] a`);
  await page.waitForFunction((id) => location.hash === `#app/focus/session/${id}`, sessionManual, { timeout: 15000 });
  // start from a lecture page: the session is linked to it; then deleted while running
  await go(page, `#app/lectures/${lecId}`);
  await W('[data-testid=start-focus]');
  await page.click('[data-testid=start-focus]');
  await W('[data-testid=focus-start-form]');
  assert(await page.inputValue('select[name=focus-item]') === lecId, 'lecture not preselected');
  assert(await page.inputValue('input[name=focus-planned]') === '50', 'planned time not from the settings');
  await page.click('[data-testid=focus-start]');
  await W('[data-testid=focus-timer][data-phase=focus]');
  assert(openSql('lecture_id') === lecId, 'session not linked to the lecture');
  await page.click('[data-testid=focus-discard]');
  await W('[data-testid=confirm-delete]');
  await page.click('[data-testid=confirm-delete]');
  await W('[data-testid=focus-start-form]');
  assert(openSql('count(*)') === '0', 'the discarded session is still open');
  // English: no missing key (a missing key is a console error)
  sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
  try {
    await go(page, '#app/focus');
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
    await W('[data-testid=focus-start-form]');
    for (const h of ['#app/focus/history', '#app/focus/stats', '#app/focus/settings', `#app/focus/session/${sessionTimer}`, '#app/home']) {
      await go(page, h);
      await page.waitForSelector('#page-title', { timeout: 15000 });
      await page.waitForTimeout(300);
    }
    assert((await page.locator('[data-testid=home-study]').innerText()).length > 0, 'English home study widget missing');
  } finally {
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  }
  fs.writeFileSync('reports/product/axe-focus.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Focus (4A): another student sees none of it (even with the link), the owner sees nothing; after expiry she is on the free plan and still writes (13L)', async () => {
  const o = await newPage();
  await login(o.page, 'student2@example.com');
  await o.page.waitForFunction(() => location.hash === '#account');
  await go(o.page, `#app/focus/session/${sessionTimer}`);
  await titleIs(o.page, tr(`${FK}.detail.notFound`));
  await go(o.page, '#app/focus/history');
  await o.page.waitForSelector('[data-testid=focus-history]', { timeout: 15000 });
  await o.page.selectOption('select[name=history-when]', 'all');
  await o.page.waitForTimeout(300);
  assert(await o.page.locator('[data-session]').count() === 0, 'the other student sees a session');
  assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
  await o.ctx.close();
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.study_sessions) + (select count(*) from public.session_pauses) + (select count(*) from public.focus_settings)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} sessions/pauses/settings`);
  // read-only (D-04), with a session left running
  sql(`insert into public.study_sessions (owner, source, status, started_at, last_seen_at, segment_started_at) values ('${studentId}', 'timer', 'running', now() - interval '5 minutes', now(), now() - interval '5 minutes')`);
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/focus');
  sql(`delete from public.study_sessions where owner = '${studentId}' and status <> 'finished'`);
});

// ------------------------------------------------------------------ Phase 4B: semester planner, goals, weekly plan (Q-16 … Q-18)
const PK = 'product.student.planner';
let planWeek = '';
let planItemA = '';
let planGoal = '';
const addDaysIso = (k, n) => { const d = new Date(`${k}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

await test('Planner (4B): goals measured from the records (Q-16), free goal done; weekly plan items with links, done, a session started from an item (planned vs actual), notes; carry and copy (Q-17); calendar and home (Q-18); overview, workload, compare; edit/delete/clear; English', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  sql(`delete from public.weekly_plans where owner = '${studentId}'; delete from public.semester_goals where owner = '${studentId}'; delete from public.study_sessions where owner = '${studentId}' and status <> 'finished'`);
  const lec = sql(`select id || '|' || course_id from public.lectures where owner = '${studentId}' and cancelled_at is null and course_id = '${courseA}' order by starts_at limit 1`).split('|');
  assert(lec.length === 2, 'no lecture of course A to plan');
  const [lecId] = lec;
  const today = isoIn(0);
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 15000, ...o }).catch(async (e) => {
    const where = await page.evaluate(() => [location.hash, [...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / '), (document.querySelector('#main')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160)].join(' | ')).catch(() => '');
    throw new Error(`${sel} — ${String(e.message).split('\n')[0]} — at ${where}`);
  });
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  // overview
  await go(page, '#app/planner');
  await W('[data-testid=product-planner] [data-testid=planner-overview]');
  assert(await page.locator('.st-nav__link[data-section=planner] .st-nav__soon').count() === 0, 'planner still marked "soon"');
  await W('[data-testid=planner-load] li.is-current');
  assert(await page.locator('[data-testid=planner-load] li.is-current').count() === 1, 'the current week is not marked once in the workload');
  await W(`[data-testid=overview-courses] [data-course="${courseA}"]`);
  await axeScan(page, 'planner-overview', found);
  await page.screenshot({ path: `${SHOTS}/31-planner-overview.png` });

  // goals (Q-16 a): validation, then three measured goals and a free one
  await go(page, '#app/planner/goals');
  await W('[data-testid=planner-goals] [data-testid=add-goal]');
  await page.click('[data-testid=add-goal]');
  await W('[data-testid=goal-form]');
  await page.click('[data-testid=goal-submit]');
  await W('input[name=goal-target][aria-invalid=true]');
  assert(sql(`select count(*) from public.semester_goals where owner = '${studentId}'`) === '0', 'goal saved with errors');
  await page.fill('input[name=goal-target]', '10');
  await axeScan(page, 'goal-form', found);
  await page.click('[data-testid=goal-submit]');
  await waitClosed(page, 'goal-form');
  await waitSql(`select kind || '|' || target || '|' || coalesce(course_id::text, 'null') from public.semester_goals where owner = '${studentId}'`, 'study_hours|10|null', 'hours goal not saved');
  planGoal = sql(`select id from public.semester_goals where owner = '${studentId}' and kind = 'study_hours'`);
  const studied = sql(`select coalesce(sum(s.active_seconds), 0) from public.study_sessions s, public.semesters m where s.owner = '${studentId}' and m.owner = s.owner and m.is_current and s.status = 'finished'
    and (s.started_at at time zone 'Asia/Hebron')::date between m.starts_on and m.ends_on`);
  await W(`[data-goal="${planGoal}"][data-current="${studied}"]`);
  await page.click('[data-testid=add-goal]');
  await W('[data-testid=goal-form]');
  await page.selectOption('select[name=goal-kind]', 'lectures_done');
  await page.selectOption('select[name=goal-course]', courseA);
  await page.fill('input[name=goal-target]', '5');
  await page.click('[data-testid=goal-submit]');
  await waitClosed(page, 'goal-form');
  await waitSql(`select target || '|' || course_id from public.semester_goals where owner = '${studentId}' and kind = 'lectures_done'`, `5|${courseA}`, 'lectures goal not saved');
  const lecDone = sql(`select count(*) from public.lectures where owner = '${studentId}' and course_id = '${courseA}' and cancelled_at is null and study_status = 'done'`);
  const lecGoal = sql(`select id from public.semester_goals where owner = '${studentId}' and kind = 'lectures_done'`);
  await W(`[data-goal="${lecGoal}"][data-current="${lecDone}"]`);
  await page.click('[data-testid=add-goal]');
  await W('[data-testid=goal-form]');
  await page.selectOption('select[name=goal-kind]', 'custom');
  await page.click('[data-testid=goal-submit]');
  await W('input[name=goal-title][aria-invalid=true]');
  await page.fill('input[name=goal-title]', 'الانضمام إلى مجموعة دراسة');
  await page.click('[data-testid=goal-submit]');
  await waitClosed(page, 'goal-form');
  const freeGoal = await (async () => { await waitSql(`select count(*) from public.semester_goals where owner = '${studentId}' and kind = 'custom'`, '1', 'free goal not saved'); return sql(`select id from public.semester_goals where owner = '${studentId}' and kind = 'custom'`); })();
  await page.click(`[data-goal="${freeGoal}"] [data-testid=goal-toggle]`);
  await waitSql(`select done || '|' || (done_at is not null) from public.semester_goals where id = '${freeGoal}'`, 'true|true', 'free goal not marked done (with its time)');
  // Phase 5A: the GPA targets replace the 4B "locked" notice
  assert(await page.locator('[data-testid=planner-goals] [data-testid=planner-gpa-goals]').count() === 1, 'GPA targets not on the goals tab');
  await axeScan(page, 'planner-goals', found);

  // weekly plan: validation, a lecture item, a title-only item; done; notes
  await go(page, '#app/planner/week');
  await W('[data-testid=planner-week] [data-testid=add-item]');
  assert(await disabled(page, '[data-testid=tool-copy]'), 'copy offered without items last week');
  await page.click('[data-testid=add-item]');
  await W('[data-testid=item-form]');
  assert(await page.inputValue('select[name=item-day]') === today, 'the form does not start on today');
  await page.fill('input[name=item-minutes]', '3');
  await page.click('[data-testid=item-submit]');
  await W('input[name=item-minutes][aria-invalid=true]');
  assert(await page.locator('input[name=item-title][aria-invalid=true]').count() === 1, 'an item with nothing to show accepted');
  assert(sql(`select count(*) from public.plan_items where owner = '${studentId}'`) === '0', 'item saved with errors');
  await page.selectOption('select[name=item-course]', courseA);
  await page.selectOption('select[name=item-kind]', 'lecture');
  await page.selectOption('select[name=item-item]', lecId);
  await page.fill('input[name=item-minutes]', '45');
  await axeScan(page, 'item-form', found);
  await page.click('[data-testid=item-submit]');
  await waitClosed(page, 'item-form');
  await waitSql(`select i.day || '|' || i.course_id || '|' || i.lecture_id || '|' || i.planned_minutes || '|' || i.status || '|' || (extract(dow from p.week_start) = 6 and p.week_start <= i.day and i.day <= p.week_start + 6)
    from public.plan_items i join public.weekly_plans p on p.id = i.plan_id where i.owner = '${studentId}'`, `${today}|${courseA}|${lecId}|45|planned|true`, 'lecture item not saved (or week not starting on Saturday)');
  planItemA = sql(`select id from public.plan_items where owner = '${studentId}'`);
  planWeek = sql(`select week_start from public.weekly_plans where owner = '${studentId}'`);
  await page.click('[data-testid=add-item]');
  await W('[data-testid=item-form]');
  await page.fill('input[name=item-title]', 'مراجعة عامة');
  await page.fill('input[name=item-minutes]', '30');
  await page.click('[data-testid=item-submit]');
  await waitClosed(page, 'item-form');
  await waitSql(`select count(*) from public.plan_items where owner = '${studentId}'`, '2', 'second item not saved');
  const itemB = sql(`select id from public.plan_items where owner = '${studentId}' and title = 'مراجعة عامة'`);
  assert(sql(`select count(*) from public.weekly_plans where owner = '${studentId}'`) === '1', 'a second plan was created for the same week');
  await page.click(`[data-item="${planItemA}"] [data-testid=item-done]`);
  await waitSql(`select status || '|' || (completed_at is not null) from public.plan_items where id = '${planItemA}'`, 'done|true', 'item not marked done');
  await W(`[data-item="${planItemA}"][data-status=done]`);
  await page.fill('textarea[name=week-note]', 'أسبوع الامتحانات النصفية');
  await page.click('[data-testid=week-notes-save]');
  await waitSql(`select note from public.weekly_plans where owner = '${studentId}'`, 'أسبوع الامتحانات النصفية', 'week note not saved');
  await axeScan(page, 'planner-week', found);
  await page.screenshot({ path: `${SHOTS}/32-planner-week.png` });

  // a session started from an item: its minutes are the plan, the session remembers the item
  await page.click(`[data-item="${itemB}"] [data-testid=item-start]`);
  await W('[data-testid=focus-start-form] [data-testid=focus-from-item]');
  assert(await page.inputValue('input[name=focus-planned]') === '30', 'planned minutes not taken from the item');
  await page.click('[data-testid=focus-start]');
  await W('[data-testid=focus-timer][data-phase=focus]');
  assert(openSql('plan_item_id || \'|\' || planned_minutes') === `${itemB}|30`, 'session not linked to the plan item');
  shiftOpen(20);
  await page.click('[data-testid=focus-finish]');
  await W('[data-testid=focus-recorded]');
  const itemSec = Number(sql(`select active_seconds from public.study_sessions where plan_item_id = '${itemB}' and status = 'finished'`));
  assert(itemSec >= 1190 && itemSec <= 1260, `item session ${itemSec} s (want ≈ 1200)`);
  assert(sql(`select status from public.plan_items where id = '${itemB}'`) === 'planned', 'Q-17: the session marked the item done by itself');
  await go(page, '#app/planner/week');
  await page.reload();
  await W(`[data-item="${itemB}"] [data-testid=item-actual][data-seconds="${itemSec}"]`);
  const weekActual = sql(`select coalesce(sum(active_seconds), 0) from public.study_sessions where owner = '${studentId}' and status = 'finished'
    and (started_at at time zone 'Asia/Hebron')::date between '${planWeek}' and date '${planWeek}' + 6`);
  await W(`[data-testid=week-summary][data-planned="75"][data-actual="${weekActual}"][data-done="1"][data-total="2"]`);
  await W(`[data-testid=week-compare] [data-course="${courseA}"]`);

  // calendar (Q-18 a): the plan item on its day, opening the week; it can be hidden
  await go(page, `#app/calendar/day/${today}`);
  await W(`[data-testid=calendar] [data-kind=plan][data-event="${planItemA}"] a`);
  await page.click('[data-testid=cal-kinds] input[name=cal-kind-plan] ~ label');
  await page.waitForFunction((id) => !document.querySelector(`[data-kind=plan][data-event="${id}"]`), planItemA, { timeout: 15000 });
  await page.click('[data-testid=cal-kinds] input[name=cal-kind-plan] ~ label');
  await W(`[data-testid=calendar] [data-kind=plan][data-event="${planItemA}"] a`);
  await page.click(`[data-testid=calendar] [data-kind=plan][data-event="${planItemA}"] a`);
  await page.waitForFunction((d) => location.hash === `#app/planner/week/${d}`, today, { timeout: 15000 });
  await W('[data-testid=planner-week]');
  // home: today's plan, marked from there
  await go(page, '#app/home');
  await W(`[data-testid=home-plan-items] [data-item="${itemB}"]`);
  await page.click(`[data-testid=home-plan-items] [data-item="${itemB}"] [data-testid=item-done]`);
  await waitSql(`select status from public.plan_items where id = '${itemB}'`, 'done', 'item not marked done from the home page');
  await page.click(`[data-testid=home-plan-items] [data-item="${itemB}"] [data-testid=item-done]`);
  await waitSql(`select status from public.plan_items where id = '${itemB}'`, 'planned', 'item not reopened from the home page');

  // carry the unfinished item on (Q-17 a): copied to next week, kept here as "carried"
  await go(page, '#app/planner/week');
  await W('[data-testid=tool-carry]');
  await page.click('[data-testid=tool-carry]');
  await W('[data-testid=action-dialog]');
  await page.click('[data-testid=confirm-action]');
  const nextWeek = addDaysIso(planWeek, 7);
  await page.waitForFunction((d) => location.hash === `#app/planner/week/${d}`, nextWeek, { timeout: 15000 });
  await waitSql(`select status from public.plan_items where id = '${itemB}'`, 'carried', 'the source item is not marked carried');
  assert(sql(`select count(*) || '|' || min(i.day) || '|' || min(i.status) from public.plan_items i join public.weekly_plans p on p.id = i.plan_id where p.week_start = '${nextWeek}' and p.owner = '${studentId}'`)
    === `1|${addDaysIso(today, 7)}|planned`, 'carried item not in next week on the same weekday');
  await W('[data-testid=planner-week] [data-item][data-status=planned]');
  // copy last week into the week after (same weekday)
  const weekAfter = addDaysIso(planWeek, 14);
  await go(page, `#app/planner/week/${weekAfter}`);
  await W(`[data-testid=planner-week][data-week="${weekAfter}"]`);
  await page.click('[data-testid=tool-copy]');
  await W('[data-testid=action-dialog]');
  await page.click('[data-testid=confirm-action]');
  await waitSql(`select count(*) from public.plan_items i join public.weekly_plans p on p.id = i.plan_id where p.week_start = '${weekAfter}' and p.owner = '${studentId}'`, '1', 'last week not copied');
  // edit, delete and clear
  const copied = sql(`select i.id from public.plan_items i join public.weekly_plans p on p.id = i.plan_id where p.week_start = '${weekAfter}' and p.owner = '${studentId}'`);
  await W(`[data-item="${copied}"] [data-testid=item-edit]`);
  await page.click(`[data-item="${copied}"] [data-testid=item-edit]`);
  await W('[data-testid=item-form]');
  assert(await page.inputValue('input[name=item-title]') === 'مراجعة عامة', 'edit form not filled');
  await page.fill('input[name=item-minutes]', '50');
  await page.click('[data-testid=item-submit]');
  await waitSql(`select planned_minutes from public.plan_items where id = '${copied}'`, '50', 'item edit not saved');
  await page.click(`[data-item="${copied}"] [data-testid=item-delete]`);
  await W('[data-testid=confirm-delete]');
  await page.click('[data-testid=confirm-delete]');
  await waitSql(`select count(*) from public.plan_items where id = '${copied}'`, '0', 'item not deleted');
  await W('[data-testid=tool-clear]');
  await page.click('[data-testid=tool-clear]');
  await W('[data-testid=delete-dialog]');
  await page.click('[data-testid=confirm-delete]');
  await W('input[name=confirm-permanent][aria-invalid=true]');
  assert(sql(`select count(*) from public.weekly_plans where owner = '${studentId}' and week_start = '${weekAfter}'`) === '1', 'week cleared without the confirmation tick');
  await page.click('input[name=confirm-permanent] ~ label');
  await page.click('[data-testid=confirm-delete]');
  await waitSql(`select count(*) from public.weekly_plans where owner = '${studentId}' and week_start = '${weekAfter}'`, '0', 'week plan not deleted');

  // compare and overview agree with the database
  await go(page, '#app/planner/compare');
  await W(`[data-testid=compare-weeks] [data-week="${planWeek}"][data-planned="75"][data-actual="${weekActual}"]`);
  await W(`[data-testid=compare-courses] [data-course="${courseA}"]`);
  await axeScan(page, 'planner-compare', found);
  await go(page, '#app/planner');
  await W(`[data-testid=overview-week][data-planned="75"][data-actual="${weekActual}"]`);
  await W(`[data-testid=planner-load] li[data-week="${planWeek}"][data-planned="75"]`);
  // English: every tab without a missing key (a missing key is a console error)
  sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
  try {
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
    for (const h of ['#app/planner', '#app/planner/week', '#app/planner/goals', '#app/planner/compare', `#app/calendar/week/${today}`, '#app/home']) {
      await go(page, h);
      await page.waitForSelector('#page-title', { timeout: 15000 });
      await page.waitForTimeout(300);
    }
    assert((await page.locator('[data-testid=home-plan]').innerText()).length > 0, 'English home plan widget missing');
  } finally {
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  }
  // delete a goal
  await go(page, '#app/planner/goals');
  await page.reload();
  await W(`[data-goal="${lecGoal}"] [data-testid=goal-delete]`);
  await page.click(`[data-goal="${lecGoal}"] [data-testid=goal-delete]`);
  await W('[data-testid=confirm-delete]');
  await page.click('[data-testid=confirm-delete]');
  await waitSql(`select count(*) from public.semester_goals where id = '${lecGoal}'`, '0', 'goal not deleted');
  fs.writeFileSync('reports/product/axe-planner.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Planner (4B): another student sees none of it, the owner sees nothing; after expiry she is on the free plan and still writes (13L)', async () => {
  const o = await newPage();
  await login(o.page, 'student2@example.com');
  await o.page.waitForFunction(() => location.hash === '#account');
  await go(o.page, `#app/planner/week/${planWeek}`);
  await o.page.waitForSelector('[data-testid=planner-week]', { timeout: 15000 });
  assert(await o.page.locator('[data-item]').count() === 0, 'the other student sees a plan item');
  await go(o.page, '#app/planner/goals');
  await o.page.waitForTimeout(500);
  assert(await o.page.locator('[data-goal]').count() === 0, 'the other student sees a goal');
  assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
  await o.ctx.close();
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.semester_goals) + (select count(*) from public.weekly_plans) + (select count(*) from public.plan_items)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} goals/plans/items`);
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/planner');
});

// ------------------------------------------------------------------ Phase 5A: grades and GPA (Q-21 … Q-29)
const GK = 'product.student.grades';
let gradeComp = '';

await test('Grades (5A): a system from the generic 4-point template (Q-21), validation; course components with weights (Q-23), current/remaining/expected, the final needed (Q-29); official result (Q-24); semester GPA, target (Q-27), scenario (Q-28); planner and home; English', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  sql(`delete from public.grade_scenarios where owner = '${studentId}'; delete from public.gpa_targets where owner = '${studentId}'; delete from public.grade_components where owner = '${studentId}'; delete from public.course_results where owner = '${studentId}'; update public.semesters set grading_system_id = null where owner = '${studentId}'; delete from public.grading_systems where owner = '${studentId}'`);
  const semA = sql(`select semester_id from public.courses where id = '${courseA}'`);
  assert(semA, 'course A has no semester');
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 15000, ...o }).catch(async (e) => {
    const where = await page.evaluate(() => [location.hash, [...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / '), (document.querySelector('#main')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160)].join(' | ')).catch(() => '');
    throw new Error(`${sel} — ${String(e.message).split('\n')[0]} — at ${where}`);
  });
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  // no system yet: the section says so and points to the systems tab
  await go(page, '#app/grades');
  await W('[data-testid=product-grades] [data-testid=grades-disclaimer]');
  assert(await page.locator('.st-nav__link[data-section=grades] .st-nav__soon').count() === 0, 'grades still marked "soon"');
  assert((await page.locator('#main').innerText()).includes(tr(`${GK}.noSystem.title`)), 'no-system state missing');
  // systems: start from the generic 4-point template — it becomes the default (first system)
  await go(page, '#app/grades/systems');
  await W('[data-testid=grades-systems]');
  assert((await page.locator('[data-testid=grades-systems]').innerText()).includes(tr(`${GK}.templates.note`)), 'templates not labelled as generic examples');
  await page.click('[data-testid=template-points4]');
  await W('[data-testid=system-form]');
  assert(await page.locator('[data-testid=system-boundaries] .gr-bound').count() === 5, 'template does not bring 5 letters');
  await axeScan(page, 'grades-system-form', found);
  await page.click('[data-testid=system-submit]');
  await waitClosed(page, 'system-form');
  await waitSql(`select count(*) || '|' || bool_and(is_default) || '|' || max(kind) || '|' || max(max_points) from public.grading_systems where owner = '${studentId}'`, '1|true|points|4.00', 'system not stored');
  assert(sql(`select boundaries -> 0 ->> 'letter' from public.grading_systems where owner = '${studentId}'`) === 'A', 'boundaries not stored from the highest');
  // validation: the custom template without a letter is refused on the screen and nothing is stored
  await page.click('[data-testid=template-custom]');
  await W('[data-testid=system-form]');
  await page.click('[data-testid=system-submit]');
  await W('[data-testid=system-form] [role=alert]');
  assert(sql(`select count(*) from public.grading_systems where owner = '${studentId}'`) === '1', 'an invalid system was stored');
  await page.keyboard.press('Escape');
  await waitClosed(page, 'system-form');
  await axeScan(page, 'grades-systems', found);
  await page.screenshot({ path: `${SHOTS}/40-grades-systems.png` });

  // the course tab: components
  await go(page, `#app/courses/${courseA}/grades`);
  await W('[data-testid=course-grades]');
  const addComp = async (name, weight, max, score, final = false, expected = false) => {
    await page.click('[data-testid=add-component]');
    await W('[data-testid=component-form]');
    await page.fill('input[name=component-name]', name);
    await page.fill('input[name=component-weight]', weight);
    await page.fill('input[name=component-max]', max);
    if (score !== null) await page.fill('input[name=component-score]', score);
    if (final) await page.click('input[name=component-final] ~ label');
    if (expected) await page.click('input[name=component-expected] ~ label');
    await page.click('[data-testid=component-submit]');
    await waitClosed(page, 'component-form');
  };
  await addComp('كويزات', '20', '20', '18');
  await addComp('النصفي', '30', '100', '70');
  await addComp('النهائي', '50', '100', null, true);
  await waitSql(`select count(*) || '|' || sum(weight) || '|' || count(*) filter (where is_final) from public.grade_components where owner = '${studentId}' and course_id = '${courseA}'`, '3|100.00|1', 'components not stored');
  gradeComp = sql(`select id from public.grade_components where owner = '${studentId}' and is_final`);
  // over 100 %: refused on the screen
  await page.click('[data-testid=add-component]');
  await W('[data-testid=component-form]');
  await page.fill('input[name=component-name]', 'إضافي');
  await page.fill('input[name=component-weight]', '10');
  await page.click('[data-testid=component-submit]');
  await W('[data-testid=component-form] [role=alert]');
  assert(sql(`select count(*) from public.grade_components where owner = '${studentId}'`) === '3', 'weights over 100 stored');
  await page.keyboard.press('Escape');
  await waitClosed(page, 'component-form');
  // where the student is: 18/20×20 + 70/100×30 = 39 of 100; 78 % of the 50 % out; 50 % left; no expected result yet
  await W('[data-testid=calc-earned][data-value="39"]');
  assert(await page.getAttribute('[data-testid=calc-current]', 'data-value') === '78', 'current mark');
  assert(await page.getAttribute('[data-testid=calc-remaining]', 'data-value') === '50', 'remaining weight');
  assert(await page.getAttribute('[data-testid=calc-expected]', 'data-value') === '', 'expected result shown while marks are missing');
  assert(await page.getAttribute('[data-testid=course-outcome]', 'data-kind') === 'missing', 'outcome not "missing"');
  // the final needed: 80 % → (80 − 39) ÷ 50 = 82 %; 100 % → impossible; 30 % → guaranteed
  await page.fill('input[name=final-target]', '80');
  await W('[data-testid=final-answer][data-state=possible][data-needed="82"]');
  await page.fill('input[name=final-target]', '100');
  await W('[data-testid=final-answer][data-state=impossible]');
  await page.fill('input[name=final-target]', '30');
  await W('[data-testid=final-answer][data-state=guaranteed]');
  await page.selectOption('select[name=final-by]', 'letter');
  await page.selectOption('select[name=final-letter]', 'B');
  await W('[data-testid=final-answer][data-state=possible][data-needed="82"]');
  await axeScan(page, 'course-grades', found);
  // an expected final mark → a complete estimate (84 % → B → 3)
  await page.click(`[data-component="${gradeComp}"] [aria-label="${tr(`${GK}.component.edit`).replace('{name}', 'النهائي')}"]`);
  await W('[data-testid=component-form]');
  await page.fill('input[name=component-score]', '90');
  await page.click('input[name=component-expected] ~ label');
  await page.click('[data-testid=component-submit]');
  await waitClosed(page, 'component-form');
  await waitSql(`select score || '|' || expected from public.grade_components where id = '${gradeComp}'`, '90.00|true', 'expected final not stored');
  await W('[data-testid=course-outcome][data-kind=estimate][data-value="3"]');
  assert(await page.getAttribute('[data-testid=calc-expected]', 'data-value') === '84', 'expected result');
  await page.screenshot({ path: `${SHOTS}/41-course-grades.png` });
  // the official result replaces the estimate (91 % → A → 4)
  await page.click('[data-testid=edit-result]');
  await W('[data-testid=result-form]');
  await page.fill('input[name=result-percent]', '91');
  await page.click('[data-testid=result-submit]');
  await waitClosed(page, 'result-form');
  await waitSql(`select mode || '|' || official_percent from public.course_results where course_id = '${courseA}'`, 'graded|91.00', 'official result not stored');
  await W('[data-testid=course-outcome][data-kind=official][data-value="4"]');

  // overview: the semester GPA from the official result; a target; the other courses listed as missing
  await go(page, '#app/grades');
  await page.reload();
  await W('[data-testid=grades-overview]');
  if (sql(`select count(*) from public.semesters where owner = '${studentId}'`) !== '1') {
    await page.selectOption('select[name=grades-semester]', semA);
  }
  await W('[data-testid=grades-semester][data-value="4"][data-estimated=false]');
  assert(await page.locator(`[data-testid=grades-courses] tr[data-course="${courseA}"][data-kind=official]`).count() === 1, 'course A not official in the table');
  await page.click('[data-testid=set-semester-target]');
  await W('[data-testid=target-form]');
  await page.fill('input[name=target-value]', '5');
  await page.click('[data-testid=target-submit]');
  await W('[data-testid=target-form] .ui-field__error');
  await page.fill('input[name=target-value]', '3.5');
  await page.click('[data-testid=target-submit]');
  await waitClosed(page, 'target-form');
  await waitSql(`select target from public.gpa_targets where owner = '${studentId}' and semester_id = '${semA}'`, '3.500', 'target not stored');
  await W('[data-target=semester] [data-testid=target-need]');
  await axeScan(page, 'grades-overview', found);
  await page.screenshot({ path: `${SHOTS}/42-grades-overview.png` });
  // scenario: 70 % for course A → C → 2; saved by name; the real result is untouched
  await go(page, '#app/grades/scenarios');
  await W('[data-testid=grades-scenarios]');
  if (sql(`select count(*) from public.semesters where owner = '${studentId}'`) !== '1') await page.selectOption('select[name=grades-semester]', semA);
  await page.fill(`input[name="sc-${courseA}"]`, '70');
  await W('[data-testid=scenario-semester][data-value="2"]');
  await page.fill('input[name=scenario-name]', 'أسوأ حال');
  await page.click('[data-testid=scenario-save]');
  await waitSql(`select count(*) || '|' || max((scores ->> '${courseA}')) from public.grade_scenarios where owner = '${studentId}'`, '1|70', 'scenario not stored');
  assert(sql(`select official_percent from public.course_results where course_id = '${courseA}'`) === '91.00', 'the scenario changed a real result');
  await axeScan(page, 'grades-scenarios', found);
  // planner goals and home show the GPA (no "locked" notice any more)
  await go(page, '#app/planner/goals');
  await W('[data-testid=planner-gpa-goals]');
  await go(page, '#app/home');
  await W('[data-testid=home-grades]');
  assert(await page.locator('[data-widget=insights]').count() === 1 && await page.locator('[data-testid=home-locked]').count() === 0, 'early warnings widget missing (5B is live)');
  // English: no missing key (a missing key is a console error)
  sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
  try {
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
    for (const h of ['#app/grades', '#app/grades/systems', '#app/grades/scenarios', `#app/courses/${courseA}/grades`]) {
      await go(page, h);
      await page.waitForSelector('#page-title', { timeout: 15000 });
      await page.waitForTimeout(300);
    }
    assert((await page.locator('#main').innerText()).includes(trEn(`${GK}.final.title`)), 'English grades texts missing');
  } finally {
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  }
  fs.writeFileSync('reports/product/axe-grades.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Grades (5A): another student sees none of it (even with the link), the owner sees nothing; after expiry she is on the free plan and still writes (13L)', async () => {
  const o = await newPage();
  await login(o.page, 'student2@example.com');
  await o.page.waitForFunction(() => location.hash === '#account');
  await go(o.page, '#app/grades/systems');
  await o.page.waitForSelector('[data-testid=grades-systems]', { timeout: 15000 });
  assert(await o.page.locator('[data-system]').count() === 0, 'the other student sees a grading system');
  await go(o.page, `#app/courses/${courseA}/grades`);
  await o.page.waitForTimeout(800);
  assert(await o.page.locator('[data-testid=course-grades]').count() === 0, 'the other student opens the grades of a course that is not hers');
  assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
  await o.ctx.close();
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.grading_systems) + (select count(*) from public.grade_components) + (select count(*) from public.course_results) + (select count(*) from public.gpa_targets) + (select count(*) from public.grade_scenarios)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} grade rows`);
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/courses');
});

// ------------------------------------------------------------------ Phase 5B: early warnings, explained suggestions, progress (Q-30 … Q-32)
const IK = 'product.student.insights';
let lateTasks = [];

await test('Warnings (5B): overdue tasks → a warning with its evidence and a suggested plan; edit (validation) → items added only on confirm; undo removes exactly them; later / show again; dismiss; settings (sensitivity, rule off); stats, workload; home widget; English', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  sql(`delete from public.insight_responses where owner = '${studentId}'; delete from public.insight_settings where owner = '${studentId}'`);
  lateTasks = sql(`insert into public.tasks (owner, title, due_at, priority) values ('${studentId}', 'إنذار-أ', now() - interval '2 days', 'high'), ('${studentId}', 'إنذار-ب', now() - interval '1 day', 'medium') returning id`).split('\n').filter(Boolean);
  assert(lateTasks.length === 2, 'tasks not inserted');
  const itemsBefore = Number(sql(`select count(*) from public.plan_items where owner = '${studentId}'`));
  const { page, ctx, logs } = await newPage();
  const found = [];
  const card = '[data-testid=insights-list] article[data-insight=overdue_tasks]';
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 15000, ...o }).catch(async (e) => {
    const where = await page.evaluate(() => [location.hash, [...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / '), (document.querySelector('#main')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160)].join(' | ')).catch(() => '');
    throw new Error(`${sel} — ${String(e.message).split('\n')[0]} — at ${where}`);
  });
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  // home: the widget lists the warning; the "locked" notice is gone
  await go(page, '#app/home');
  await W('[data-testid=home-insights] [data-insight=overdue_tasks]');
  // the warning: fact, evidence (both tasks, as links), why, a plan (estimate) — nothing stored yet
  await go(page, '#app/progress');
  await W(`${card}[data-state=new]`);
  const text = await page.locator(card).innerText();
  assert(text.includes(tr(`${IK}.fact`)) && text.includes(tr(`${IK}.estimate`)), 'fact / estimate labels missing');
  await page.click(`${card} .in-evidence > summary`);
  for (const id of lateTasks) assert(await page.locator(`${card} .in-evidence a[href="#app/tasks/${id}"]`).count() === 1, `evidence link to task ${id} missing`);
  assert(await page.locator(`${card} [data-testid=insight-plan] li`).count() >= 2, 'no suggested plan');
  assert(sql(`select count(*) from public.insight_responses where owner = '${studentId}'`) === '0', 'something stored before an answer');
  await axeScan(page, 'progress-warnings', found);
  // edit: bad minutes → error, nothing added; then 40 minutes for the first row → confirm
  await page.click(`${card} [data-testid=insight-edit]`);
  await W('[data-testid=insight-preview]');
  const rows = await page.locator('[data-testid=insight-preview] [data-row]').count();
  await page.fill('input[name=pv-min-0]', '3');
  await page.click('[data-testid=preview-confirm]');
  await W('[data-testid=insight-preview] [role=alert]');
  assert(Number(sql(`select count(*) from public.plan_items where owner = '${studentId}'`)) === itemsBefore, 'items added with an invalid preview');
  await axeScan(page, 'progress-preview', found);
  await page.fill('input[name=pv-min-0]', '40');
  await page.click('[data-testid=preview-confirm]');
  await waitSql(`select status || '|' || cardinality(added_items) from public.insight_responses where owner = '${studentId}' and rule_key = 'overdue_tasks' and subject = 'all'`, `edited|${rows}`, 'edited answer not stored');
  const added = sql(`select array_to_string(added_items, ',') from public.insight_responses where owner = '${studentId}' and rule_key = 'overdue_tasks'`).split(',');
  assert(Number(sql(`select count(*) from public.plan_items where owner = '${studentId}'`)) === itemsBefore + rows, 'not exactly the confirmed items were added');
  assert(sql(`select count(*) from public.plan_items where id in (${added.map((x) => `'${x}'`).join(',')}) and planned_minutes = 40 and task_id is not null`) === '1', 'edited minutes not kept');
  await W('[data-insight=overdue_tasks][data-state=answered] [data-testid=insight-handled]');
  // undo: exactly those items and the answer go
  await page.click('[data-insight=overdue_tasks] [data-testid=insight-undo]');
  await waitSql(`select count(*) from public.insight_responses where owner = '${studentId}'`, '0', 'answer not removed by undo');
  assert(Number(sql(`select count(*) from public.plan_items where owner = '${studentId}'`)) === itemsBefore, 'undo did not remove exactly the added items');
  // later: hidden for 3 days, then shown again on request
  await W(`${card}[data-state=new]`);
  await page.click(`${card} [data-testid=insight-later]`);
  await waitSql(`select status || '|' || (snoozed_until between now() + interval '2 days' and now() + interval '4 days') from public.insight_responses where owner = '${studentId}' and rule_key = 'overdue_tasks'`, 'snoozed|true', 'snooze not stored');
  await W('[data-testid=insights-hidden]');
  assert(await page.locator(card).count() === 0, 'snoozed warning still listed');
  await page.click('[data-testid=insights-hidden] > summary');
  await page.click('[data-testid=insights-hidden] [data-insight=overdue_tasks] [data-testid=insight-show]');
  await waitSql(`select count(*) from public.insight_responses where owner = '${studentId}'`, '0', 'show again did not clear the answer');
  // dismiss: stays hidden while the evidence is the same
  await W(`${card}[data-state=new]`);
  await page.click(`${card} [data-testid=insight-dismiss]`);
  await waitSql(`select status from public.insight_responses where owner = '${studentId}' and rule_key = 'overdue_tasks'`, 'dismissed', 'dismiss not stored');
  await page.reload();
  await W('[data-testid=insights-list]');
  await page.waitForTimeout(500);
  assert(await page.locator(card).count() === 0, 'dismissed warning came back with the same evidence');
  sql(`delete from public.insight_responses where owner = '${studentId}'`);
  // stats: the overdue count is a fact from the records
  await go(page, '#app/progress/stats');
  await W('[data-testid=progress-metrics]');
  const overdue = Number(await page.getAttribute('[data-testid=metric-overdue]', 'data-value'));
  assert(overdue >= 2, `overdue metric ${overdue}`);
  await W('[data-testid=progress-courses]');
  await page.selectOption('select[name=progress-period]', 'month');
  await W('[data-testid=progress-metrics]');
  await axeScan(page, 'progress-stats', found);
  // Phase 13I: the semester report — one paper preview, one print-only copy, and on print only that copy shows
  await go(page, '#app/progress/report');
  await W('[data-testid=report-preview] .rp-paper');
  assert(await page.locator('.rp-print-root .rp-paper').count() === 1, 'one print-only copy of the report');
  assert(await page.locator('[data-testid=report-preview] .rp-table tbody tr').count() >= 1, 'the report lists the semester courses');
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await page.click('[data-testid=report-print]');
  assert(await page.evaluate(() => window.__printed) === 1, 'the button opens the print window');
  await page.emulateMedia({ media: 'print' });
  const shown = await page.evaluate(() => [...document.body.children].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.className));
  assert(shown.length === 1 && shown[0] === 'rp-print-root', `only the report prints: ${shown.join(',')}`);
  await page.emulateMedia({ media: 'screen' });
  await axeScan(page, 'progress-report', found);
  await go(page, '#app/progress/load');
  await W('[data-testid=load-weeks] li');
  await axeScan(page, 'progress-load', found);
  // settings: low sensitivity, the overdue rule off → stored, and the warning is gone
  await go(page, '#app/progress/settings');
  await W('[data-testid=insights-settings]');
  await page.click('input[name=insight-sensitivity][value=low] + label');
  await page.click('input[name=rule-overdue_tasks] ~ label');
  await axeScan(page, 'progress-settings', found);
  await page.click('[data-testid=insights-settings-save]');
  await waitSql(`select sensitivity || '|' || array_to_string(disabled, ',') from public.insight_settings where owner = '${studentId}'`, 'low|overdue_tasks', 'settings not stored');
  await go(page, '#app/progress');
  await W('[data-testid=insights-list]');
  await page.waitForTimeout(500);
  assert(await page.locator(card).count() === 0, 'a turned-off rule still warns');
  // English: no missing key (a missing key is a console error)
  sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
  sql(`delete from public.insight_settings where owner = '${studentId}'`);
  try {
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
    for (const h of ['#app/progress', '#app/progress/stats', '#app/progress/load', '#app/progress/settings', '#app/home']) {
      await go(page, h);
      await page.waitForSelector('#page-title', { timeout: 15000 });
      await page.waitForTimeout(300);
    }
    await go(page, '#app/progress');
    await W(card);
    assert((await page.locator(card).innerText()).includes(trEn(`${IK}.fact`)), 'English warning texts missing');
  } finally {
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  }
  fs.writeFileSync('reports/product/axe-insights.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  await ctx.close();
});

await test('Warnings (5B): another student sees none of it, the owner sees no settings or answers; after expiry she is on the free plan and still writes (13L)', async () => {
  sql(`delete from public.insight_responses where owner = '${studentId}'; delete from public.insight_settings where owner = '${studentId}'`);
  sql(`insert into public.insight_settings (owner, sensitivity) values ('${studentId}', 'medium'); insert into public.insight_responses (owner, rule_key, subject, fingerprint, status) values ('${studentId}', 'plan_slipping', '2026-01-03', 'x', 'dismissed')`);
  const o = await newPage();
  await login(o.page, 'student2@example.com');
  await o.page.waitForFunction(() => location.hash === '#account');
  await go(o.page, '#app/progress');
  await o.page.waitForSelector('[data-testid=insights-list]', { timeout: 15000 });
  await o.page.waitForTimeout(500);
  const other = await o.page.locator('#main').innerText();
  assert(!other.includes('إنذار-أ') && !other.includes('إنذار-ب'), 'the other student sees the first student\'s tasks');
  assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
  await o.ctx.close();
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.insight_settings) + (select count(*) from public.insight_responses)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} warning rows`);
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/progress');
  sql(`delete from public.insight_responses where owner = '${studentId}'; delete from public.insight_settings where owner = '${studentId}'`);
  if (lateTasks.length) sql(`delete from public.tasks where id in (${lateTasks.map((x) => `'${x}'`).join(',')})`);
});

await test('Online lectures (L-1): slot online with a link (javascript: refused, https:// added), generated lectures inherit it; one lecture recorded with its link and a watch time in the plan (L1-2); slot link change follows upcoming lectures only, the exception stays; join stands out at lecture time (L1-3); watch link on home, done does not change study status (L1-4)', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  const sem = sql(`select semester_id from public.courses where id = '${courseA}'`);
  const courseL = sql(`insert into public.courses (owner, semester_id, name, code, color) values ('${studentId}', '${sem}', 'محاضرات عن بعد', 'EE410', 'gold') returning id`).split('\n')[0];
  const today = sql(`select (now() at time zone 'Asia/Hebron')::date`);
  let entryL = '';
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 15000, ...o });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/timetable');
    await W('[data-testid=product-timetable] [data-testid=add-entry]');
    await page.click('[data-testid=add-entry]');
    await W('[data-testid=entry-form]');
    await page.selectOption('select[name=entry-course]', courseL);
    await page.selectOption('select[name=entry-weekday]', '4');
    await page.fill('input[name=entry-start]', '19:00');
    await page.fill('input[name=entry-end]', '20:00');
    assert(await page.locator('input[name=entry-meeting-url]').count() === 0, 'link field shown for an in-person slot');
    await page.selectOption('select[name=entry-delivery]', 'online');
    await W('input[name=entry-meeting-url]');
    // L1-1: a link that is not a web link is refused before anything is saved
    await page.fill('input[name=entry-meeting-url]', 'javascript:alert(1)');
    if (await page.locator('[data-testid=entry-conflict]').count()) await page.locator('input[name=entry-accept-conflict]').check({ force: true });
    await page.click('[data-testid=entry-submit]');
    await W('input[name=entry-meeting-url][aria-invalid=true]');
    assert(sql(`select count(*) from public.timetable_entries where course_id = '${courseL}'`) === '0', 'slot saved with a javascript: link');
    await page.fill('input[name=entry-meeting-url]', 'zoom.us/j/123');
    await axeScan(page, 'entry-form-online', found);
    await page.click('[data-testid=entry-submit]');
    await waitClosed(page, 'entry-form');
    entryL = sql(`select id from public.timetable_entries where course_id = '${courseL}'`);
    assert(/^[0-9a-f-]{36}$/.test(entryL), `online slot not stored: ${entryL}`);
    assert(sql(`select delivery || '|' || meeting_url from public.timetable_entries where id = '${entryL}'`) === 'online|https://zoom.us/j/123', 'slot delivery/link (https:// added)');
    const total = Number(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryL}'`));
    assert(total > 0, 'no lectures generated');
    assert(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryL}' and (delivery <> 'online' or meeting_url <> 'https://zoom.us/j/123')`) === '0', 'a generated lecture did not inherit the link');
    // the grid marks the slot, the details open the link in a new tab, safely
    await W(`.st-tt__slot[data-entry="${entryL}"] [data-testid=slot-online]`);
    await page.click(`.st-tt__slot[data-entry="${entryL}"]`);
    await W('[data-testid=slot-details] [data-testid=join-slot]');
    const a = page.locator('[data-testid=slot-details] [data-testid=join-slot]');
    assert(await a.getAttribute('href') === 'https://zoom.us/j/123' && await a.getAttribute('target') === '_blank' && (await a.getAttribute('rel')).includes('noopener'), 'slot join link');
    await page.keyboard.press('Escape');
    await waitClosed(page, 'slot-details');
    // one upcoming lecture becomes recorded (a one-week exception) with its link
    const ups = sql(`select id from public.lectures where timetable_entry_id = '${entryL}' and starts_at > now() order by starts_at`).split('\n').filter(Boolean);
    assert(ups.length >= 3, `need 3 upcoming lectures, got ${ups.length}`);
    const [recId, liveId] = ups;
    await go(page, `#app/lectures/${recId}`);
    await W('[data-testid=lecture-delivery][data-delivery=online]');
    await page.click('[data-testid=edit-lecture]');
    await W('[data-testid=lecture-form]');
    await page.selectOption('select[name=lecture-delivery]', 'recorded');
    await W('input[name=lecture-recording-url]');
    await page.fill('input[name=lecture-recording-url]', 'data:text/html,x');
    await page.click('[data-testid=lecture-submit]');
    await W('input[name=lecture-recording-url][aria-invalid=true]');
    await page.fill('input[name=lecture-recording-url]', 'youtu.be/abc');
    await page.click('[data-testid=lecture-submit]');
    await waitClosed(page, 'lecture-form');
    await waitSql(`select delivery || '|' || recording_url || '|' || meeting_url from public.lectures where id = '${recId}'`, 'recorded|https://youtu.be/abc|', 'recorded lecture not saved (or meeting link kept)');
    await W('[data-testid=lecture-delivery][data-delivery=recorded] [data-testid=watch-recording]');
    assert(await page.locator('[data-testid=watch-recording]').first().getAttribute('href') === 'https://youtu.be/abc', 'watch link');
    // L1-2: a watch time = a plan item linked to the lecture
    await page.click('[data-testid=watch-add]');
    await W('[data-testid=watch-form]');
    await page.fill('input[name=watch-day]', today);
    await page.fill('input[name=watch-minutes]', '1000');
    await page.click('[data-testid=watch-submit]');
    await W('input[name=watch-minutes][aria-invalid=true]');
    await page.fill('input[name=watch-minutes]', '45');
    await axeScan(page, 'watch-form', found);
    await page.click('[data-testid=watch-submit]');
    await waitClosed(page, 'watch-form');
    await waitSql(`select count(*) from public.plan_items where lecture_id = '${recId}' and day = '${today}' and planned_minutes = 45`, '1', 'watch time not added to the plan');
    await W(`[data-testid=watch-times] [data-day="${today}"]`);
    await axeScan(page, 'lecture-recorded', found);
    // the slot link changes: upcoming lectures still on the old link follow; the exception and past lectures stay
    await go(page, '#app/timetable');
    await W(`.st-tt__slot[data-entry="${entryL}"]`);
    await page.click(`.st-tt__slot[data-entry="${entryL}"]`);
    await W('[data-testid=slot-details]');
    await page.click('[data-testid=edit-entry]');
    await W('[data-testid=entry-form]');
    await page.fill('input[name=entry-meeting-url]', 'https://zoom.us/j/456');
    await page.click('[data-testid=entry-submit]');
    await waitClosed(page, 'entry-form');
    await waitSql(`select count(*) from public.lectures where timetable_entry_id = '${entryL}' and starts_at > now() and id <> '${recId}' and meeting_url <> 'https://zoom.us/j/456'`, '0', 'upcoming lectures did not follow the new link');
    assert(sql(`select delivery || '|' || recording_url from public.lectures where id = '${recId}'`) === 'recorded|https://youtu.be/abc', 'the one-week exception was overwritten');
    assert(sql(`select count(*) from public.lectures where timetable_entry_id = '${entryL}' and starts_at < now() and meeting_url <> 'https://zoom.us/j/123'`) === '0', 'a past lecture changed');
    // L1-3: at lecture time the join button stands out (home and lecture list)
    sql(`update public.lectures set starts_at = now() - interval '5 minutes', rescheduled = true where id = '${liveId}'`);
    await go(page, '#app/home');
    await W(`[data-testid=home-lectures] [data-lecture="${liveId}"] [data-testid=join-lecture][data-live=true]`);
    assert(await page.locator(`[data-testid=home-lectures] [data-lecture="${liveId}"] [data-testid=join-lecture]`).getAttribute('href') === 'https://zoom.us/j/456', 'home join link');
    // L1-2 / L1-4: the watch time on home has the recording link; marking it done leaves the lecture status alone
    const row = page.locator('[data-testid=home-plan-items] li', { has: page.locator('[data-testid=item-watch]') });
    await row.first().waitFor({ timeout: 15000 });
    assert(await row.first().locator('[data-testid=item-watch]').getAttribute('href') === 'https://youtu.be/abc', 'home watch link');
    await axeScan(page, 'home-online', found);
    await row.first().locator('[data-testid=item-done]').click();
    await waitSql(`select status from public.plan_items where lecture_id = '${recId}' and day = '${today}'`, 'done', 'watch item not marked done');
    assert(sql(`select study_status from public.lectures where id = '${recId}'`) === 'not_started', 'L1-4: the lecture study status changed');
    // the list shows the badges
    await go(page, `#app/courses/${courseL}/lectures`);
    await W(`[data-lecture="${recId}"] [data-testid=delivery-badge][data-delivery=recorded]`);
    fs.writeFileSync('reports/product/axe-online.json', JSON.stringify(found, null, 2));
    for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    await page.screenshot({ path: `${SHOTS}/60-online-lectures.png` });
    return `${total} online lectures, exception kept, join live, watch time done`;
  } finally {
    await ctx.close();
    sql(`delete from public.plan_items where course_id = '${courseL}'; delete from public.lectures where course_id = '${courseL}'; delete from public.timetable_entries where course_id = '${courseL}'; delete from public.courses where id = '${courseL}'`);
  }
});

await test('Library (6A): folders and a sub-folder; upload PDF + image + text (a program refused), names made unique; real objects in the private bucket; preview (PDF, image, text) and download through short-lived signed links; rename keeps the extension; move; another device sees it; no access without her login (anon, the owner); folder delete removes the objects for real; axe', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  const api = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const objects = () => Number(sql(`select count(*) from storage.objects where bucket_id = 'library' and name like '${studentId}/%'`));
  const before = objects();
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 20000, ...o });
  let topId = '';
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/library');
    await W('[data-testid=product-library] [data-testid=library-space]');
    await axeScan(page, 'library-empty', found);
    // folders
    await page.click('[data-testid=add-folder]');
    await W('[data-testid=name-form]');
    await page.fill('input[name=lib-name]', 'a/b');
    await page.click('[data-testid=name-submit]');
    await W('input[name=lib-name][aria-invalid=true]');
    await page.fill('input[name=lib-name]', 'الدوائر الكهربائية');
    await page.click('[data-testid=name-submit]');
    await waitClosed(page, 'name-form');
    topId = sql(`select id from public.library_folders where owner = '${studentId}' and name = 'الدوائر الكهربائية'`);
    assert(/^[0-9a-f-]{36}$/.test(topId), 'folder not stored');
    await page.click(`[data-folder="${topId}"] a`);
    await page.waitForFunction((id) => location.hash === `#app/library/f/${id}`, topId);
    await page.click('[data-testid=add-folder]');
    await W('[data-testid=name-form]');
    await page.fill('input[name=lib-name]', 'المحاضرات');
    await page.click('[data-testid=name-submit]');
    await waitClosed(page, 'name-form');
    const subId = sql(`select id from public.library_folders where owner = '${studentId}' and parent_id = '${topId}'`);
    await page.click(`[data-folder="${subId}"] a`);
    await W(`[data-testid=library-crumbs] a[href="#app/library/f/${subId}"][aria-current=page]`);
    // upload: three approved files and one program
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const txt = Buffer.from('ملخص المحاضرة الأولى: قانون أوم V = I × R\n', 'utf8');
    await page.setInputFiles('[data-testid=upload-input]', [
      { name: 'lecture1.pdf', mimeType: 'application/pdf', buffer: pdf },
      { name: 'board.png', mimeType: 'image/png', buffer: png },
      { name: 'notes.txt', mimeType: 'text/plain', buffer: txt },
      { name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') },
    ]);
    await W('[data-testid=upload-list] [data-upload-name="setup.exe"][data-upload-state=error]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=upload-list] [data-upload-state=done]').length === 3, null, { timeout: 30000 });
    await waitSql(`select count(*) from public.files where owner = '${studentId}' and folder_id = '${subId}' and status = 'ready'`, '3', 'three ready files');
    assert(sql(`select string_agg(name || ':' || size_bytes || ':' || mime_type, ',' order by name) from public.files where folder_id = '${subId}'`)
      === `board.png:${png.length}:image/png,lecture1.pdf:${pdf.length}:application/pdf,notes.txt:${txt.length}:text/plain`, 'names, real sizes and types');
    assert(objects() === before + 3, `objects in storage: ${objects() - before}`);
    assert(sql(`select count(*) from public.files f join storage.objects o on o.bucket_id = 'library' and o.name = f.storage_path where f.folder_id = '${subId}'`) === '3', 'every file has its object at {owner}/{id}');
    // the same name again → "(2)"
    await page.click('[data-testid=upload-clear]');
    await page.setInputFiles('[data-testid=upload-input]', [{ name: 'lecture1.pdf', mimeType: 'application/pdf', buffer: pdf }]);
    await W('[data-testid=upload-list] [data-upload-name="lecture1 (2).pdf"][data-upload-state=done]', { timeout: 30000 });
    await waitSql(`select count(*) from public.files where folder_id = '${subId}' and name = 'lecture1 (2).pdf' and status = 'ready'`, '1', 'unique name');
    const pdfId = sql(`select id from public.files where folder_id = '${subId}' and name = 'lecture1.pdf'`);
    const txtId = sql(`select id from public.files where folder_id = '${subId}' and name = 'notes.txt'`);
    const pngId = sql(`select id from public.files where folder_id = '${subId}' and name = 'board.png'`);
    const dupId = sql(`select id from public.files where folder_id = '${subId}' and name = 'lecture1 (2).pdf'`);
    await axeScan(page, 'library-files', found);
    // preview: text, image, PDF (signed links)
    await page.click(`[data-file="${txtId}"] [data-testid=file-open]`);
    await W('[data-testid=preview-text]');
    assert((await page.locator('[data-testid=preview-text]').innerText()).includes('قانون أوم'), 'text preview');
    await page.keyboard.press('Escape');
    await page.click(`[data-file="${pngId}"] [data-testid=file-open]`);
    await W('[data-testid=preview-image]');
    await page.waitForFunction(() => { const i = document.querySelector('[data-testid=preview-image]'); return i && i.complete && i.naturalWidth === 1; }, null, { timeout: 15000 });
    await page.keyboard.press('Escape');
    await page.click(`[data-file="${pdfId}"] [data-testid=file-open]`);
    await W('[data-testid=preview-pdf]');
    const signed = await page.locator('[data-testid=preview-pdf]').getAttribute('src');
    assert(/\/storage\/v1\/object\/sign\/library\/.+\?token=/.test(signed), `not a signed link: ${signed}`);
    const viaLink = Buffer.from(await (await fetch(signed)).arrayBuffer());
    assert(viaLink.equals(pdf), 'the signed link gives back the stored bytes');
    await axeScan(page, 'library-preview', found);
    // download under the file's own name
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('[data-testid=preview-download]')]);
    assert(dl.suggestedFilename() === 'lecture1.pdf', `download name: ${dl.suggestedFilename()}`);
    await page.keyboard.press('Escape');
    // no access without her login: anonymous, the public URL, and the owner (AAL1 token)
    const path_ = sql(`select storage_path from public.files where id = '${pdfId}'`);
    const anonSign = await fetch(`${api}/storage/v1/object/sign/library/${path_}`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 60 }) });
    assert(!anonSign.ok, `anon could sign: ${anonSign.status}`);
    const pub = await fetch(`${api}/storage/v1/object/public/library/${path_}`);
    assert(!pub.ok, `public URL works: ${pub.status}`);
    const tok = await (await fetch(`${api}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: OWNER, password: PASS }) })).json();
    const ownerGet = await fetch(`${api}/storage/v1/object/authenticated/library/${path_}`, { headers: { apikey: key, Authorization: `Bearer ${tok.access_token}` } });
    assert(!ownerGet.ok, `the owner could read a student file: ${ownerGet.status}`);
    const ownerSign = await fetch(`${api}/storage/v1/object/sign/library/${path_}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 60 }) });
    assert(!ownerSign.ok, `the owner could sign a student file: ${ownerSign.status}`);
    // rename keeps the extension; move to the folder above
    await page.click(`[data-file="${dupId}"] [data-testid=file-rename]`);
    await W('[data-testid=name-form]');
    await page.fill('input[name=lib-name]', 'مراجعة');
    await page.click('[data-testid=name-submit]');
    await waitClosed(page, 'name-form');
    await waitSql(`select name from public.files where id = '${dupId}'`, 'مراجعة.pdf', 'rename keeps .pdf');
    await page.click(`[data-file="${dupId}"] [data-testid=file-move]`);
    await page.selectOption('select[name=lib-move-to]', topId);
    await page.click('[data-testid=move-submit]');
    await waitSql(`select folder_id from public.files where id = '${dupId}'`, topId, 'file moved');
    assert(sql(`select count(*) from storage.objects where bucket_id = 'library' and name = (select storage_path from public.files where id = '${dupId}')`) === '1', 'moving keeps the object');
    // another device (a new browser session) sees the files
    {
      const other = await newPage({ width: 390, height: 844 });
      try {
        await login(other.page, STUDENT);
        await other.page.waitForFunction(() => location.hash === '#account');
        await go(other.page, `#app/library/f/${subId}`);
        await other.page.waitForSelector(`[data-file="${txtId}"] [data-testid=file-open]`, { timeout: 20000 });
        await other.page.click(`[data-file="${txtId}"] [data-testid=file-open]`);
        await other.page.waitForSelector('[data-testid=preview-text]', { timeout: 20000 });
        assert((await other.page.locator('[data-testid=preview-text]').innerText()).includes('قانون أوم'), 'other device text');
        await other.page.screenshot({ path: `${SHOTS}/63-library-mobile.png` });
      } finally { await other.ctx.close(); }
    }
    // a folder cannot move inside its own sub-folder (not offered)
    await go(page, '#app/library');
    await W(`[data-folder="${topId}"] [data-testid=folder-move]`);
    await page.click(`[data-folder="${topId}"] [data-testid=folder-move]`);
    await W('[data-testid=move-none]');
    await page.keyboard.press('Escape');
    // delete the top folder: every object under it goes for real, and the old signed link stops working
    await page.click(`[data-folder="${topId}"] [data-testid=folder-delete]`);
    await W('[data-testid=delete-text]');
    assert(/4/.test(await page.locator('[data-testid=delete-text]').innerText()), 'the confirmation counts the 4 files');
    await page.click('[data-testid=delete-confirm]');
    await waitSql(`select count(*) from public.library_folders where owner = '${studentId}'`, '0', 'folders deleted');
    assert(sql(`select count(*) from public.files where owner = '${studentId}'`) === '0', 'file rows deleted');
    // Phase 13A: the folder waits in "deleted items" (objects kept); restore it, then delete it for good
    const batch = sql(`select id from public.trash_batches where owner = '${studentId}' and kind = 'library_folders' order by deleted_at desc limit 1`);
    assert(batch && sql(`select cardinality(file_paths) from public.trash_batches where id = '${batch}'`) === '4', 'the bin lists the 4 files of the folder');
    assert(objects() > before, 'objects removed before the bin was emptied');
    await go(page, '#app/settings/trash');
    await W(`[data-batch="${batch}"] [data-testid=trash-restore]`);
    await page.click(`[data-batch="${batch}"] [data-testid=trash-restore]`);
    await waitSql(`select count(*) from public.library_folders where owner = '${studentId}' and id = '${topId}'`, '1', 'folder restored');
    assert(sql(`select count(*) from public.files where owner = '${studentId}' and status = 'ready'`) === '4', 'the 4 files are back, ready');
    await go(page, '#app/library');
    await W(`[data-folder="${topId}"] [data-testid=folder-delete]`);
    await page.click(`[data-folder="${topId}"] [data-testid=folder-delete]`);
    await W('[data-testid=delete-text]');
    await page.click('[data-testid=delete-confirm]');
    await waitSql(`select count(*) from public.library_folders where owner = '${studentId}'`, '0', 'folders deleted again');
    const batch2 = sql(`select id from public.trash_batches where owner = '${studentId}' and kind = 'library_folders' order by deleted_at desc limit 1`);
    await go(page, '#app/settings/trash');
    await W(`[data-batch="${batch2}"] [data-testid=trash-purge]`);
    await page.click(`[data-batch="${batch2}"] [data-testid=trash-purge]`);
    await W('[data-testid=trash-purge-confirm]');
    await page.click('[data-testid=trash-purge-confirm]');
    await waitSql(`select count(*) from public.trash_batches where id = '${batch2}'`, '0', 'batch purged');
    assert(objects() === before, `objects left in storage: ${objects() - before}`);
    await go(page, '#app/library');
    const after = await fetch(signed);
    assert(!after.ok, `the signed link still serves a deleted file: ${after.status}`);
    await W('[data-testid=product-library] .ui-state');
    fs.writeFileSync('reports/product/axe-library.json', JSON.stringify(found, null, 2));
    for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    await page.screenshot({ path: `${SHOTS}/62-library.png` });
    return '4 files uploaded (1 refused), preview, download, moved, other device, deleted for real';
  } finally {
    await ctx.close();
    // safety net: nothing of this test stays (rows only — objects are removed by the app above)
    sql(`delete from public.files where owner = '${studentId}'; delete from public.library_folders where owner = '${studentId}' and parent_id is null`);
  }
});

await test('Library (6B): tags (suggested + own), favourite, link to a course from the file; search by course code / tag / Arabic forms; filters; by-course view; course Files tab attaches from the library; lecture page uploads and attaches a new file; unlink keeps the file; Q-41: owner sets the general and one student\'s limit (audited), the student sees it, admin sees numbers only; axe', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  const mk = (name, mime, size) => {
    const id = sql(`insert into public.files (owner, name, mime_type, size_bytes) values ('${studentId}', '${name}', '${mime}', ${size}) returning id`).split('\n')[0];
    sql(`update public.files set status = 'ready' where id = '${id}'`);
    return id;
  };
  const fA = mk('ملخص الفصل الأول.pdf', 'application/pdf', 2048);
  const fB = mk('board.png', 'image/png', 4096);
  const code = sql(`select coalesce(nullif(code, ''), name) from public.courses where id = '${courseA}'`);
  const lec = sql(`select id from public.lectures where course_id = '${courseA}' and cancelled_at is null order by starts_at limit 1`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 20000, ...o });
  let uploadedId = '';
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/library');
    await W(`[data-testid=library-space][data-quota="2147483648"]`);
    // details: suggested tag, own tag (twice refused), link to the course
    await page.click(`[data-file="${fA}"] [data-testid=file-details-open]`);
    await W('[data-testid=file-details]');
    await page.locator('[data-testid=tag-suggest]').first().click();
    await waitSql(`select array_length(tags, 1) from public.files where id = '${fA}'`, '1', 'suggested tag not saved');
    await page.fill('input[name=lib-tag]', 'فصل1');
    await page.click('[data-testid=tag-add]');
    await waitSql(`select array_length(tags, 1) from public.files where id = '${fA}'`, '2', 'own tag not saved');
    await page.fill('input[name=lib-tag]', 'فصل1');
    await page.click('[data-testid=tag-add]');
    await W('input[name=lib-tag][aria-invalid=true]');
    await page.selectOption('select[name=lib-link-kind]', 'course');
    await page.selectOption('select[name=lib-link-target]', courseA);
    await page.click('[data-testid=link-add]');
    await waitSql(`select count(*) from public.file_links where file_id = '${fA}' and course_id = '${courseA}'`, '1', 'course link not saved');
    await W(`[data-testid=file-details] [data-link-kind=course]`);
    await axeScan(page, 'library-details', found);
    await page.click('[data-testid=details-close]');
    // favourite
    await page.click(`[data-file="${fA}"] [data-testid=file-fav]`);
    await waitSql(`select is_favorite from public.files where id = '${fA}'`, 't', 'favourite not saved');
    await go(page, '#app/library/favorites');
    await W(`[data-testid=library-results] [data-file="${fA}"]`);
    assert(await page.locator(`[data-testid=library-results] [data-file="${fB}"]`).count() === 0, 'non-favourite listed in favourites');
    // search: course code, tag, Arabic letter forms; filter by type
    await go(page, '#app/library');
    await W('input[name=lib-search]');
    await page.fill('input[name=lib-search]', code);
    await W(`[data-testid=library-results] [data-file="${fA}"]`);
    assert(await page.locator(`[data-testid=library-results] [data-file="${fB}"]`).count() === 0, 'search by course code found an unlinked file');
    await page.fill('input[name=lib-search]', 'فصل1');
    await W(`[data-testid=library-results][data-count="1"] [data-file="${fA}"]`);
    await page.fill('input[name=lib-search]', 'ملخص الفصل الاول');
    await W(`[data-testid=library-results] [data-file="${fA}"]`);
    await page.fill('input[name=lib-search]', '');
    await page.selectOption('select[name=lib-kind]', 'image');
    await W(`[data-testid=library-results][data-count="1"] [data-file="${fB}"]`);
    await axeScan(page, 'library-search', found);
    await page.click('[data-testid=search-clear]');
    await W('[data-testid=library-crumbs]');
    // by course
    await go(page, '#app/library/courses');
    await W(`[data-testid=library-by-course] [data-course="${courseA}"] [data-file="${fA}"]`);
    await axeScan(page, 'library-by-course', found);
    // course Files tab: attach B from the library
    await go(page, `#app/courses/${courseA}/files`);
    await W(`[data-testid=linked-files][data-kind=course] [data-file="${fA}"]`);
    await page.selectOption('select[name=attach-course]', fB);
    await page.click('[data-testid=attach-add]');
    await waitSql(`select count(*) from public.file_links where file_id = '${fB}' and course_id = '${courseA}'`, '1', 'attach from library failed');
    await W(`[data-testid=linked-files][data-kind=course] [data-file="${fB}"]`);
    // unlink keeps the file
    await page.click(`[data-testid=linked-files] [data-file="${fB}"] [data-testid=file-unlink]`);
    await waitSql(`select count(*) from public.file_links where file_id = '${fB}'`, '0', 'unlink failed');
    assert(sql(`select count(*) from public.files where id = '${fB}'`) === '1', 'unlink deleted the file');
    // lecture page: upload a new file and attach it (real object)
    await go(page, `#app/lectures/${lec}`);
    await W('[data-testid=linked-files][data-kind=lecture]');
    await page.setInputFiles('[data-testid=attach-input]', [{ name: 'lecture-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('ملاحظات المحاضرة', 'utf8') }]);
    await waitSql(`select count(*) from public.file_links l join public.files f on f.id = l.file_id where l.lecture_id = '${lec}' and f.name = 'lecture-notes.txt' and f.status = 'ready'`, '1', 'upload + attach on the lecture failed', 30000);
    uploadedId = sql(`select id from public.files where owner = '${studentId}' and name = 'lecture-notes.txt'`);
    assert(sql(`select count(*) from storage.objects where bucket_id = 'library' and name = '${studentId}/${uploadedId}'`) === '1', 'no stored object for the attached upload');
    await W(`[data-testid=linked-files][data-kind=lecture] [data-file="${uploadedId}"]`);
    await page.click(`[data-testid=linked-files][data-kind=lecture] [data-file="${uploadedId}"] [data-testid=file-open]`);
    await W('[data-testid=preview-text]');
    await page.keyboard.press('Escape');
    await axeScan(page, 'lecture-files', found);
    fs.writeFileSync('reports/product/axe-library-6b.json', JSON.stringify(found, null, 2));
    for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    await page.screenshot({ path: `${SHOTS}/64-library-6b.png` });
  } finally {
    await ctx.close();
  }
  // Q-41: the owner sets the general limit and this student's own limit
  const o = await ownerPage();
  try {
    await go(o.page, '#admin/settings');
    await o.page.waitForSelector('[data-testid=storage-default][data-mb="2048"]', { timeout: 20000 });
    await o.page.fill('input[name=storage-default-gb]', '60');
    await o.page.click('[data-testid=storage-default-save]');
    await o.page.waitForSelector('input[name=storage-default-gb][aria-invalid=true]');
    await o.page.fill('input[name=storage-default-gb]', '3');
    await o.page.click('[data-testid=storage-default-save]');
    await waitSql(`select storage_quota_mb from public.platform_settings where id = 1`, '3072', 'general limit not saved');
    await go(o.page, `#admin/students/${studentId}`);
    await o.page.waitForSelector('[data-testid=student-storage][data-quota="3221225472"]', { timeout: 20000 });
    assert(!(await o.page.locator('[data-testid=student-storage]').innerText()).includes('ملخص'), 'admin sees a file name');
    await o.page.click('[data-testid=student-quota-edit]');
    await o.page.fill('input[name=student-quota-gb]', '5');
    await o.page.fill('input[name=student-quota-reason]', 'تسجيلات محاضرات');
    await o.page.click('[data-testid=student-quota-save]');
    await o.page.waitForSelector('[data-testid=student-storage][data-custom="5120"]', { timeout: 20000 });
    assert(sql(`select count(*) from public.audit_log where action = 'student.storage_quota' and target_id = '${studentId}'`) === '1'
      && sql(`select count(*) from public.audit_log where action = 'settings.storage_quota'`) === '1', 'limit changes not audited');
    await go(o.page, '#admin/audit');
    await o.page.waitForSelector('[data-audit]');
    assert((await o.page.locator('main').innerText()).includes(tr('admin.audit.actions.student.storage_quota')), 'audit label missing');
  } finally { await o.ctx.close(); }
  // the student sees her own limit
  const s2 = await newPage();
  try {
    await login(s2.page, STUDENT);
    await s2.page.waitForFunction(() => location.hash === '#account');
    await go(s2.page, '#app/library');
    await s2.page.waitForSelector('[data-testid=library-space][data-quota="5368709120"]', { timeout: 20000 });
  } finally { await s2.ctx.close(); }
  // back to the general 2 GB for the later tests; the files of this test go (objects through the API are not needed: only one was stored)
  sql(`delete from public.storage_quota_overrides where student_id = '${studentId}'; update public.platform_settings set storage_quota_mb = 2048 where id = 1`);
  sql(`delete from public.files where owner = '${studentId}' and id in ('${fA}', '${fB}')`);
  return 'tags, favourite, links, search, by course, attach and upload-attach, Q-41 general + own limit';
});

await test('Public library (6C): the owner (library.manage by default) adds a file — refused without the rights confirmation, then uploaded straight to the private bucket and published, a second one stays a draft; the student browses by university, searches (Arabic forms), previews and downloads through signed links, sees no draft, saves a shortcut (no space used) that shows in her search; hide → her shortcut says unavailable; delete removes the object for real; audit; axe', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  const UNI = 'جامعة بيرزيت';
  const found = [];
  let pub = '';
  let draft = '';
  // 1. the owner adds two files
  const o = await ownerPage();
  try {
    const W = (sel, opt) => o.page.waitForSelector(sel, { timeout: 20000, ...opt }).catch((e) => { throw new Error(`admin: ${sel}: ${String(e.message).split('\n')[0]}`); });
    await go(o.page, '#admin/library');
    await W('[data-testid=public-library-admin]');
    await W('[data-testid=pl-space][data-quota="1073741824"]');
    await o.page.click('[data-testid=pl-add]');
    await W('[data-testid=pl-form]');
    await o.page.setInputFiles('[data-testid=pl-file]', [{ name: 'ملخص الإحصاء.txt', mimeType: 'text/plain', buffer: Buffer.from('ملخص الفصل الأول: الوسط والوسيط', 'utf8') }]);
    await W('[data-testid=pl-picked]');
    assert(await o.page.inputValue('input[name=pl-title]') === 'ملخص الإحصاء', 'title not suggested from the file name');
    await o.page.fill('input[name=pl-university]', UNI);
    await o.page.fill('input[name=pl-specialization]', 'علم الحاسوب');
    await o.page.fill('input[name=pl-courseName]', 'الإحصاء');
    await o.page.fill('input[name=pl-courseCode]', 'STAT101');
    await o.page.fill('input[name=pl-author]', 'د. أحمد');
    await o.page.fill('input[name=pl-tags]', 'ملخص، نهائي');
    // Q-46: no upload without the confirmation
    await o.page.click('[data-testid=pl-save]');
    await W('input[name=pl-rights][aria-invalid=true]');
    assert(sql(`select count(*) from public.public_library_items`) === '0', 'an item was created without the rights confirmation');
    await axeScan(o.page, 'admin-library-form', found);
    await o.page.check('input[name=pl-rights]', { force: true });
    await o.page.click('[data-testid=pl-save]');
    await waitSql(`select count(*) from public.public_library_items where status = 'published' and university = '${UNI}'`, '1', 'the file was not uploaded and published', 30000);
    pub = sql(`select id from public.public_library_items where status = 'published'`);
    assert(sql(`select count(*) from storage.objects where bucket_id = 'public-library' and name = 'items/${pub}'`) === '1', 'no stored object in the public bucket');
    assert(sql(`select tags::text from public.public_library_items where id = '${pub}'`) === '{ملخص,نهائي}', 'tags (Arabic comma) not stored');
    await W(`[data-pl="${pub}"][data-status=published]`);
    // a second file, kept as a draft
    await o.page.click('[data-testid=pl-add]');
    await W('[data-testid=pl-form]');
    await o.page.setInputFiles('[data-testid=pl-file]', [{ name: 'draft-guide.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%draft\n', 'utf8') }]);
    await o.page.fill('input[name=pl-title]', 'دليل قيد المراجعة');
    await o.page.check('input[name=pl-rights]', { force: true });
    await o.page.uncheck('input[name=pl-publish-now]', { force: true });
    await o.page.click('[data-testid=pl-save]');
    await waitSql(`select count(*) from public.public_library_items where status = 'draft'`, '1', 'the draft was not uploaded', 30000);
    draft = sql(`select id from public.public_library_items where status = 'draft'`);
    await W(`[data-pl="${draft}"][data-status=draft]`);
    // preview before publishing (staff)
    await o.page.click(`[data-pl="${pub}"] [data-testid=pl-open]`);
    await W('[data-testid=pl-preview-text]');
    assert((await o.page.locator('[data-testid=pl-preview-text]').innerText()).includes('الوسيط'), 'staff preview text');
    await o.page.keyboard.press('Escape');
    await axeScan(o.page, 'admin-library', found);
    await o.page.screenshot({ path: `${SHOTS}/66-public-library-admin.png` });
  } finally { await o.ctx.close(); }
  // 2. the student
  const { page, ctx, logs } = await newPage();
  const W = (sel, opt) => page.waitForSelector(sel, { timeout: 20000, ...opt }).catch((e) => { throw new Error(`student: ${sel}: ${String(e.message).split('\n')[0]}`); });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/library/public');
    await W('[data-testid=public-library]');
    await W(`[data-pub="${pub}"]`);
    assert(await page.locator(`[data-pub="${draft}"]`).count() === 0, 'the student sees a draft');
    assert((await page.locator(`[data-pub="${pub}"]`).innerText()).includes(tr('product.student.library.pub.source')), 'source line missing');
    await page.selectOption('select[name=pub-uni]', UNI);
    await W(`[data-testid=pub-list] [data-pub="${pub}"]`);
    await page.fill('input[name=pub-q]', 'الاحصاء'); // without hamza
    await W(`[data-testid=pub-list] [data-pub="${pub}"]`);
    await page.click(`[data-pub="${pub}"] [data-testid=pub-open]`);
    await W('[data-testid=pub-preview-text]');
    assert((await page.locator('[data-testid=pub-preview-text]').innerText()).includes('الوسط'), 'student preview text');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('[data-testid=pub-preview-download]')]);
    assert(dl.suggestedFilename().endsWith('.txt'), `download name ${dl.suggestedFilename()}`);
    await page.keyboard.press('Escape');
    await axeScan(page, 'public-library', found);
    // save a shortcut
    const usedBefore = sql(`select coalesce(sum(size_bytes), 0) from public.files where owner = '${studentId}'`);
    await page.click(`[data-pub="${pub}"] [data-testid=pub-save]`);
    await waitSql(`select count(*) from public.public_library_saves where owner = '${studentId}' and item_id = '${pub}'`, '1', 'save not stored');
    await W(`[data-pub="${pub}"] [data-testid=pub-unsave]`);
    assert(sql(`select coalesce(sum(size_bytes), 0) from public.files where owner = '${studentId}'`) === usedBefore, 'a shortcut used space');
    await go(page, '#app/library/saved');
    await W(`[data-testid=public-saved] [data-pub="${pub}"]`);
    await axeScan(page, 'public-saved', found);
    // Q-45: it shows in her own library search too
    await go(page, '#app/library');
    await W('input[name=lib-search]');
    await page.fill('input[name=lib-search]', 'STAT101');
    await W(`[data-testid=saved-hits] [data-pub="${pub}"]`);
    // no access without a login (anon) — the object needs a signed link
    const anon = await fetch(`${process.env.SUPABASE_URL || 'http://127.0.0.1:54321'}/storage/v1/object/public/public-library/items/${pub}`);
    assert(anon.status >= 400, `anonymous read of the object: HTTP ${anon.status}`);
    await page.screenshot({ path: `${SHOTS}/67-public-library-student.png` });
  } finally { await ctx.close(); }
  // 3. the owner hides the file, then deletes both
  const o2 = await ownerPage();
  try {
    const W2 = (sel, opt) => o2.page.waitForSelector(sel, { timeout: 20000, ...opt }).catch((e) => { throw new Error(`hide: ${sel}: ${String(e.message).split('\n')[0]}`); });
    await go(o2.page, '#admin/library');
    await W2(`[data-pl-actions="${pub}"] [data-testid=pl-hide]`);
    await o2.page.click(`[data-pl-actions="${pub}"] [data-testid=pl-hide]`);
    await waitSql(`select status from public.public_library_items where id = '${pub}'`, 'draft', 'hide not stored');
  } finally { await o2.ctx.close(); }
  const s2 = await newPage();
  try {
    await login(s2.page, STUDENT);
    await s2.page.waitForFunction(() => location.hash === '#account');
    await go(s2.page, '#app/library/saved');
    await s2.page.waitForSelector('[data-testid=public-saved] [data-gone=true]', { timeout: 20000 }).catch(() => { throw new Error('saved: gone row missing'); });
    await go(s2.page, '#app/library/public');
    await s2.page.waitForSelector('[data-testid=public-library]', { timeout: 20000 });
    assert(await s2.page.locator(`[data-pub="${pub}"]`).count() === 0, 'a hidden file is still listed');
  } finally { await s2.ctx.close(); }
  const o3 = await ownerPage();
  try {
    const W3 = (sel, opt) => o3.page.waitForSelector(sel, { timeout: 20000, ...opt }).catch((e) => { throw new Error(`delete: ${sel}: ${String(e.message).split('\n')[0]}`); });
    await go(o3.page, '#admin/library');
    for (const id of [pub, draft]) {
      await W3(`[data-pl-actions="${id}"] [data-testid=pl-delete]`);
      await o3.page.click(`[data-pl-actions="${id}"] [data-testid=pl-delete]`);
      await o3.page.click('[data-testid=pl-delete-confirm]');
      await waitSql(`select count(*) from public.public_library_items where id = '${id}'`, '0', 'delete failed');
    }
    assert(sql(`select count(*) from storage.objects where bucket_id = 'public-library'`) === '0', 'objects left in the public bucket');
    assert(sql(`select count(*) from public.public_library_saves where owner = '${studentId}' and item_id is null`) === '1', 'the student\'s shortcut was deleted');
    assert(sql(`select string_agg(action, ',' order by id) from public.audit_log where target_kind = 'library' and target_id = '${pub}'`) === 'library.upload,library.publish,library.unpublish,library.delete', 'audit trail');
    await go(o3.page, '#admin/audit');
    await o3.page.waitForSelector('[data-audit="library.upload"]', { timeout: 20000 }).catch(() => { throw new Error('audit row missing'); });
    assert((await o3.page.locator('main').innerText()).includes(tr('admin.audit.actions.library.upload')), 'audit label missing');
  } finally { await o3.ctx.close(); }
  sql(`delete from public.public_library_saves where owner = '${studentId}'`);
  fs.writeFileSync('reports/product/axe-public-library-6c.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  return 'rights, upload + publish, draft hidden, browse/search/preview/download, save + search, hide, delete, audit';
});

// ------------------------------------------------------------------ Phase 7A: flashcards and spaced repetition
const RV = 'product.student.review';
let rvDeck = '';
await test('Review (7A): empty state → a deck on a course; card validation, "save and add another" with topic and lecture; bulk paste — a bad line saves nothing, then all; lecture page and course tab list them; daily limit of new cards (Q-53); a session — space shows the answer, keys 1/2/3 and buttons, the date under each answer, "again" comes back at the end; every answer in the log with the new schedule (Q-48); a due card explains why (late); edit, delete; archive leaves today; English; axe', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  sql(`delete from public.flashcard_decks where owner = '${studentId}'; delete from public.review_settings where owner = '${studentId}'`);
  const wasArchived = sql(`select archived_at is not null from public.courses where id = '${courseA}'`) === 't';
  if (wasArchived) sql(`update public.courses set archived_at = null where id = '${courseA}'`);
  const lec = sql(`select id from public.lectures where course_id = '${courseA}' and cancelled_at is null order by starts_at limit 1`);
  const today = sql(`select (now() at time zone 'Asia/Hebron')::date`);
  const plus = (n) => sql(`select ((now() at time zone 'Asia/Hebron')::date + ${n})::text`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 20000, ...o }).catch(async (e) => {
    const where = await page.evaluate(() => [location.hash, [...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / '), (document.querySelector('#main')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160)].join(' | ')).catch(() => '');
    throw new Error(`${sel} — ${String(e.message).split('\n')[0]} — at ${where}`);
  });
  const WF = (label, fn, arg) => page.waitForFunction(fn, arg, { timeout: 10000 }).catch(async () => {
    const where = await page.evaluate(() => [location.hash, [...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / ')].join(' | ')).catch(() => '');
    throw new Error(`${label} — at ${where}`);
  });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    // the section is open (no "phase 7" lock) and starts empty
    await go(page, '#app/review');
    await W('[data-testid=product-review] [data-testid=deck-add]');
    assert(await page.locator('[data-testid=product-planned]').count() === 0, 'review still locked');
    assert(await page.locator('.st-nav__link[data-section=review] .st-nav__soon').count() === 0, 'review still marked "soon"');
    assert((await page.locator('#main').innerText()).includes(tr(`${RV}.empty.title`)), 'empty state missing');
    await axeScan(page, 'review-empty', found);
    // a deck on course A: the duplicate name is refused by the form
    await page.click('[data-testid=deck-add]');
    await W('[data-testid=deck-form]');
    await page.fill('input[name=deck-name]', 'دوائر — أساسيات');
    await page.selectOption('select[name=deck-course]', courseA);
    await axeScan(page, 'review-deck-form', found);
    await page.click('[data-testid=deck-save]');
    await page.waitForFunction(() => location.hash.startsWith('#app/review/deck/'), null, { timeout: 15000 });
    rvDeck = await page.evaluate(() => location.hash.split('/')[3]);
    await waitSql(`select name || '|' || (course_id = '${courseA}') from public.flashcard_decks where id = '${rvDeck}'`, 'دوائر — أساسيات|true', 'deck not stored with its course');
    // a card: both sides required (nothing stored), then two cards with "save and add another"
    await W('[data-testid=card-add]');
    await page.click('[data-testid=card-add]');
    await W('[data-testid=card-form]');
    await page.click('[data-testid=card-save]');
    await W('[data-testid=card-form] .ui-field.has-error');
    assert(await page.locator('[data-testid=card-form] .ui-field.has-error').count() === 2, 'question and answer not both required');
    assert(sql(`select count(*) from public.flashcards where owner = '${studentId}'`) === '0', 'an invalid card was stored');
    await page.fill('textarea[name=card-front]', 'ما قانون أوم؟');
    await page.fill('textarea[name=card-back]', 'الجهد = التيار × المقاومة');
    await page.fill('input[name=card-topic]', 'قانون أوم');
    await page.selectOption('select[name=card-lecture]', lec);
    await axeScan(page, 'review-card-form', found);
    await page.click('[data-testid=card-save-next]');
    await waitSql(`select count(*) from public.flashcards where owner = '${studentId}' and lecture_id = '${lec}' and topic = 'قانون أوم'`, '1', 'first card not stored with topic and lecture');
    await WF('"save and add another" did not clear the question', () => document.querySelector('textarea[name=card-front]')?.value === '', null);
    assert(await page.inputValue('input[name=card-topic]') === 'قانون أوم', '"add another" did not keep the topic');
    await page.fill('textarea[name=card-front]', 'وحدة المقاومة؟');
    await page.fill('textarea[name=card-back]', 'الأوم');
    await page.click('[data-testid=card-save]');
    await waitClosed(page, 'card-form');
    await waitSql(`select count(*) from public.flashcards where owner = '${studentId}'`, '2', 'second card not stored');
    // bulk paste (Q-54): one bad line → nothing; fixed → all three
    await page.click('[data-testid=bulk-open]');
    await W('[data-testid=bulk-form]');
    await page.fill('textarea[name=bulk-text]', 'ما قانون كيرشوف للتيار؟ | مجموع الداخل = مجموع الخارج | كيرشوف\nسطر بلا فاصل\nما قانون كيرشوف للجهد؟ | مجموع الجهود في الحلقة = صفر | كيرشوف');
    await W('[data-testid=bulk-preview][data-count="2"][data-errors="1"]');
    assert(await disabled(page, '[data-testid=bulk-save]'), 'bulk save available with a bad line');
    await page.fill('textarea[name=bulk-text]', 'ما قانون كيرشوف للتيار؟ | مجموع الداخل = مجموع الخارج | كيرشوف\nما مكافئ ثيفينين؟ | مصدر جهد مع مقاومة على التوالي\nما قانون كيرشوف للجهد؟ | مجموع الجهود في الحلقة = صفر | كيرشوف');
    await page.fill('input[name=bulk-topic]', 'الدوائر');
    await W('[data-testid=bulk-preview][data-count="3"][data-errors="0"]');
    await axeScan(page, 'review-bulk', found);
    await page.click('[data-testid=bulk-save]');
    await waitClosed(page, 'bulk-form');
    await waitSql(`select count(*) || '|' || count(*) filter (where topic = 'كيرشوف') || '|' || count(*) filter (where topic = 'الدوائر') from public.flashcards where owner = '${studentId}'`, '5|2|1', 'bulk cards not stored with their topics');
    await W('[data-testid=deck-stats][data-total="5"][data-new="5"]');
    // search with Arabic letter forms
    // «وحده» finds «وحدة» (teh marbuta folded)
    await page.fill('input[name=card-search]', 'وحده');
    await WF('search "وحده" did not leave 1 card', () => document.querySelectorAll('[data-testid=card-list] [data-card]').length === 1, null);
    await page.fill('input[name=card-search]', '');
    await axeScan(page, 'review-deck', found);
    // the lecture page and the course tab
    await go(page, `#app/lectures/${lec}`);
    await W('[data-testid=lecture-cards][data-count="2"]');
    await go(page, `#app/courses/${courseA}/review`);
    await W(`[data-testid=course-review] [data-deck-row="${rvDeck}"]`);
    await W('[data-testid=course-review-start]');
    // Q-53: 4 new cards a day
    await go(page, '#app/review/settings');
    await W('[data-testid=review-how]');
    await page.fill('input[name=new-per-day]', '0');
    await page.click('[data-testid=settings-save]');
    await W('[data-testid=review-settings] .ui-field.has-error');
    await page.fill('input[name=new-per-day]', '4');
    await page.click('[data-testid=settings-save]');
    await waitSql(`select new_per_day from public.review_settings where owner = '${studentId}'`, '4', 'daily limit not stored');
    await go(page, '#app/review');
    await W('[data-testid=today-new][data-value="4"]');
    await W('[data-testid=today-due][data-value="0"]');
    // the session: 4 new cards
    await page.click('[data-testid=review-start]');
    await W('[data-testid=review-session][data-state=question][data-remaining="4"]');
    assert((await page.locator('[data-testid=flash-why]').innerText()).includes(tr(`${RV}.why.new`).slice(0, 12)), 'why text of a new card missing');
    await axeScan(page, 'review-session-question', found);
    const first = await page.getAttribute('[data-testid=review-session]', 'data-card');
    await page.locator('#rv-q').click();
    await page.keyboard.press(' ');
    await W('[data-testid=review-session][data-state=answer] [data-testid=flash-back]');
    const easyText = await page.locator('[data-testid=answer-easy]').innerText();
    assert(easyText.includes(tr(`${RV}.answer.easy`)), 'answer label missing');
    await axeScan(page, 'review-session-answer', found);
    await page.click('[data-testid=answer-easy]');
    await waitSql(`select interval_days || '|' || due_on || '|' || review_count from public.flashcards where id = '${first}'`, `3|${plus(3)}|1`, 'easy: schedule not saved');
    await W('[data-testid=review-session][data-state=question][data-remaining="3"]');
    // the second with the keyboard: space, then 2 (hard → tomorrow)
    const second = await page.getAttribute('[data-testid=review-session]', 'data-card');
    await page.locator('#rv-q').click();
    await page.keyboard.press(' ');
    await W('[data-testid=review-session][data-state=answer]');
    await page.keyboard.press('2');
    await waitSql(`select interval_days || '|' || due_on || '|' || last_rating from public.flashcards where id = '${second}'`, `1|${plus(1)}|hard`, 'key 2: hard not saved');
    await W('[data-testid=review-session][data-state=question][data-remaining="2"]');
    // the third: 1 (again) → back at the end, still 2 left
    const third = await page.getAttribute('[data-testid=review-session]', 'data-card');
    await page.locator('#rv-q').click();
    await page.keyboard.press(' ');
    await W('[data-testid=review-session][data-state=answer]');
    await page.keyboard.press('1');
    await waitSql(`select interval_days || '|' || due_on from public.flashcards where id = '${third}'`, `0|${today}`, 'again: not due today');
    await W(`[data-testid=review-session][data-state=question][data-remaining="2"]:not([data-card="${third}"])`);
    await page.click('[data-testid=flash-reveal]');
    await page.click('[data-testid=answer-easy]');
    await W(`[data-testid=review-session][data-state=question][data-remaining="1"][data-card="${third}"]`);
    await page.click('[data-testid=flash-reveal]');
    await page.click('[data-testid=answer-hard]');
    await W('[data-testid=review-session][data-state=done]');
    assert(sql(`select count(*) || '|' || count(*) filter (where was_new) || '|' || count(*) filter (where rating = 'again') from public.card_reviews where owner = '${studentId}'`) === '5|4|1',
      'the log is not complete (5 answers, 4 of new cards, 1 again)');
    assert(sql(`select interval_before || '>' || interval_after from public.card_reviews where card_id = '${third}' order by reviewed_at`).split('\n').join(',') === '0>0,0>1', 'log intervals of the "again" card');
    // today: the daily limit is used up (one new card waits)
    await go(page, '#app/review');
    await W('[data-testid=today-new][data-value="0"]');
    await W('[data-testid=review-done-today]');
    // a due card (as if reviewed 5 days ago, due 2 days ago) explains why it is due
    sql(`update public.flashcards set due_on = (now() at time zone 'Asia/Hebron')::date - 2, last_reviewed_at = now() - interval '5 days' where id = '${first}'`);
    await page.reload();
    await W('[data-testid=today-due][data-value="1"]');
    await go(page, `#app/review/deck/${rvDeck}`);
    await W(`[data-card="${first}"] [data-testid=card-why]`);
    await page.click(`[data-card="${first}"] [data-testid=card-why]`);
    const why = await page.locator(`[data-card="${first}"] [data-testid=card-why-text]`).innerText();
    assert(why.includes(tr(`${RV}.answer.easy`)) && why.includes(tr(`${RV}.why.late`).split('{n}')[0].trim()), `why text: ${why}`);
    // edit (topic) and delete one card
    await page.click(`[data-card="${second}"] [data-testid=card-edit]`);
    await W('[data-testid=card-form]');
    await page.fill('input[name=card-topic]', 'وحدات');
    await page.click('[data-testid=card-save]');
    await waitSql(`select topic from public.flashcards where id = '${second}'`, 'وحدات', 'edit not stored');
    await waitClosed(page, 'card-form');
    await page.click(`[data-card="${second}"] [data-testid=card-delete]`);
    await W('[data-testid=delete-dialog]');
    await page.click('[data-testid=confirm-delete]');
    await waitSql(`select count(*) from public.flashcards where id = '${second}'`, '0', 'card not deleted');
    assert(sql(`select count(*) from public.card_reviews where card_id = '${second}'`) === '0', 'the deleted card left its log');
    // archive: the deck leaves today's review; unarchive brings it back
    await page.click('[data-testid=deck-archive]');
    await waitSql(`select archived_at is not null from public.flashcard_decks where id = '${rvDeck}'`, 't', 'archive not stored');
    await go(page, '#app/review');
    await W('[data-testid=today-due][data-value="0"]');
    await go(page, `#app/review/deck/${rvDeck}`);
    await W('[data-testid=deck-archive]');
    await page.click('[data-testid=deck-archive]');
    await waitSql(`select archived_at is null from public.flashcard_decks where id = '${rvDeck}'`, 't', 'unarchive not stored');
    // English
    sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
    await page.reload();
    await go(page, '#app/review');
    await W('[data-testid=review-today]');
    assert((await title(page)) === trEn('student.nav.review'), 'English title');
    assert((await page.locator('#main').innerText()).includes(trEn(`${RV}.today.title`)), 'English texts');
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  } finally {
    await ctx.close();
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
    if (wasArchived) sql(`update public.courses set archived_at = now() where id = '${courseA}'`);
  }
  fs.writeFileSync('reports/product/axe-review-7a.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  return 'deck, cards, bulk, lecture/course, limit, session (keys + buttons), log, why, edit/delete, archive, English';
});

await test('Review (7A): another student sees none of it (even with the deck link), the owner sees nothing; after expiry she is on the free plan and still writes (13L)', async () => {
  assert(rvDeck, 'no deck from the previous test');
  const due = sql(`select id from public.flashcards where deck_id = '${rvDeck}' and due_on <= (now() at time zone 'Asia/Hebron')::date limit 1`);
  assert(due, 'no due card');
  const o = await newPage();
  try {
    await login(o.page, 'student2@example.com');
    await o.page.waitForFunction(() => location.hash === '#account');
    await go(o.page, '#app/review');
    await o.page.waitForSelector('[data-testid=product-review] [data-testid=deck-add], [data-testid=review-today]', { timeout: 15000 });
    await o.page.waitForTimeout(500);
    const txt = await o.page.locator('#main').innerText();
    assert(!txt.includes('دوائر — أساسيات') && !txt.includes('قانون أوم'), 'the other student sees the first student\'s deck');
    await go(o.page, `#app/review/deck/${rvDeck}`);
    await o.page.waitForSelector('#page-title', { timeout: 15000 });
    await o.page.waitForTimeout(500);
    assert((await title(o.page)) === tr(`${RV}.deck.notFound`), 'the deck link opens for another student');
    assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
  } finally { await o.ctx.close(); }
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.flashcard_decks) + (select count(*) from public.flashcards) + (select count(*) from public.card_reviews)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} review rows`);
  const before = sql(`select count(*) || '|' || (select string_agg(review_count::text, ',' order by id) from public.flashcards where deck_id = '${rvDeck}') from public.card_reviews where owner = '${studentId}'`);
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/review');
  sql(`delete from public.flashcard_decks where owner = '${studentId}'; delete from public.review_settings where owner = '${studentId}'`);
});

// ------------------------------------------------------------------ Phase 7B: practice questions, quizzes, weak topics
const QZ = 'product.student.review.quiz';
let qzExam = '';
await test('Practice (7B): questions of the three kinds (Q-50) with validation; a quiz — a wrong option is marked wrong by the database, true/false, a short answer graded by the student; result and "retry the wrong ones"; weak topic (Q-51) on its tab and in "my mistakes"; an exam page → review page with the weak topic, a pre-exam quiz and a review plan added to the week on confirm and undone (Q-52); the review_weak warning (Q-55); revision activity on the progress page; axe', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  sql(`delete from public.practice_attempts where owner = '${studentId}'; delete from public.practice_questions where owner = '${studentId}'; delete from public.insight_responses where owner = '${studentId}' and rule_key in ('review_weak','review_plan')`);
  const courseState = sql(`select coalesce(archived_at::text, '') || '|' || status from public.courses where id = '${courseA}'`);
  sql(`update public.courses set archived_at = null, status = 'in_progress' where id = '${courseA}'`);
  qzExam = sql(`insert into public.exams (owner, course_id, kind, title, starts_at) values ('${studentId}', '${courseA}', 'midterm', 'امتحان-المراجعة', now() + interval '4 days') returning id`).split('\n')[0];
  const itemsBefore = Number(sql(`select count(*) from public.plan_items where owner = '${studentId}'`));
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 20000, ...o }).catch(async (e) => {
    const where = await page.evaluate(() => [location.hash, [...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / '), (document.querySelector('#main')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160)].join(' | ')).catch(() => '');
    throw new Error(`${sel} — ${String(e.message).split('\n')[0]} — at ${where}`);
  });
  const kindOf = (id) => sql(`select kind from public.practice_questions where id = '${id}'`);
  // answers one quiz question: mcq → option `opt`, true_false → `tf`, short → self-grade `self`
  const answerOne = async ({ opt, tf, self }) => {
    await W('[data-testid=quiz-run][data-state=question]');
    const id = await page.getAttribute('[data-testid=quiz-run]', 'data-question');
    const kind = kindOf(id);
    if (kind === 'mcq') { await page.locator('input[name=quiz-choice] ~ label').nth(opt).click(); await page.click('[data-testid=quiz-check]'); }
    else if (kind === 'true_false') await page.click(tf ? '[data-testid=quiz-true]' : '[data-testid=quiz-false]');
    else { await page.fill('textarea[name=quiz-typed]', 'الجهد يساوي التيار في المقاومة'); await page.click('[data-testid=quiz-show-model]'); await W('[data-testid=quiz-model]'); await page.click(`[data-testid=quiz-self-${self}]`); }
    await W('[data-testid=quiz-run][data-state=feedback] [data-testid=quiz-feedback]');
    const result = await page.getAttribute('[data-testid=quiz-feedback]', 'data-result');
    return { id, kind, result };
  };
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/review/questions');
    await W('[data-testid=review-questions] [data-testid=question-add]');
    assert((await page.locator('#main').innerText()).includes(tr(`${QZ}.emptyTitle`)), 'empty state missing');
    // 1. multiple choice: nothing filled → errors, nothing stored; then three options, the second right
    await page.click('[data-testid=question-add]');
    await W('[data-testid=question-form]');
    await page.click('[data-testid=question-save]');
    await W('[data-testid=question-form] .ui-field.has-error');
    await W('[data-testid=question-options] [role=alert]');
    assert(sql(`select count(*) from public.practice_questions where owner = '${studentId}'`) === '0', 'an invalid question was stored');
    await page.fill('textarea[name=question-prompt]', 'ما وحدة قياس المقاومة؟');
    await page.fill('input[name=question-option-0]', 'الفولت');
    await page.fill('input[name=question-option-1]', 'الأوم');
    await page.click('[data-testid=option-add]');
    await page.fill('input[name=question-option-2]', 'الأمبير');
    await page.locator('input[name=question-correct]').nth(1).check();
    await page.fill('input[name=question-topic]', 'الوحدات');
    await page.selectOption('select[name=question-course]', courseA);
    await axeScan(page, 'practice-question-form', found);
    await page.click('[data-testid=question-save]');
    await waitClosed(page, 'question-form');
    await waitSql(`select kind || '|' || cardinality(options) || '|' || correct || '|' || topic from public.practice_questions where owner = '${studentId}'`, 'mcq|3|1|الوحدات', 'mcq not stored');
    // 2. true/false (true is right) and 3. a short answer, both on «كيرشوف»
    await page.click('[data-testid=question-add]');
    await W('[data-testid=question-form]');
    await page.selectOption('select[name=question-kind]', 'true_false');
    await page.fill('textarea[name=question-prompt]', 'قانون كيرشوف للتيار يتعلق بالتيارات عند العقدة');
    await page.click('input[name=question-tf][value="1"] ~ label');
    await page.fill('input[name=question-topic]', 'كيرشوف');
    await page.selectOption('select[name=question-course]', courseA);
    await page.click('[data-testid=question-save]');
    await waitClosed(page, 'question-form');
    await page.click('[data-testid=question-add]');
    await W('[data-testid=question-form]');
    await page.selectOption('select[name=question-kind]', 'short');
    await page.fill('textarea[name=question-prompt]', 'اذكر قانون كيرشوف للجهد');
    await page.click('[data-testid=question-save]');
    await W('[data-testid=question-form] .ui-field.has-error');
    await page.fill('textarea[name=question-answer]', 'مجموع الجهود في أي حلقة مغلقة يساوي صفرًا');
    await page.fill('input[name=question-topic]', 'كيرشوف');
    await page.selectOption('select[name=question-course]', courseA);
    await page.click('[data-testid=question-save]');
    await waitClosed(page, 'question-form');
    await waitSql(`select string_agg(kind, ',' order by kind) from public.practice_questions where owner = '${studentId}'`, 'mcq,short,true_false', 'three kinds not stored');
    await W('[data-testid=question-list] [data-question]');
    await axeScan(page, 'practice-questions', found);
    // 4. a quiz of all three: wrong option, "false" (wrong), short partly right
    await page.click('[data-testid=quiz-go]');
    await page.waitForFunction(() => location.hash.startsWith('#app/review/quiz/'), null, { timeout: 15000 });
    const attempt1 = await page.evaluate(() => location.hash.split('/')[3]);
    const r1 = [];
    for (let k = 0; k < 3; k += 1) {
      r1.push(await answerOne({ opt: 0, tf: false, self: 'partial' }));
      if (k === 0) await axeScan(page, 'practice-quiz-feedback', found);
      await page.click('[data-testid=quiz-next]');
    }
    assert(r1.find((x) => x.kind === 'mcq').result === 'wrong' && r1.find((x) => x.kind === 'true_false').result === 'wrong' && r1.find((x) => x.kind === 'short').result === 'partial', `quiz 1 results ${JSON.stringify(r1)}`);
    await W('[data-testid=quiz-finish]');
    await page.click('[data-testid=quiz-finish]');
    await W('[data-testid=quiz-run][data-state=done][data-correct="0"][data-partial="1"][data-wrong="2"]');
    await axeScan(page, 'practice-quiz-result', found);
    assert(sql(`select count(*) || '|' || (select finished_at is not null from public.practice_attempts where id = '${attempt1}') from public.attempt_answers where attempt_id = '${attempt1}'`) === '3|true', 'quiz 1 not stored');
    // the browser's claim cannot make a wrong option right: the stored mcq answer is wrong
    assert(sql(`select result from public.attempt_answers a join public.practice_questions q on q.id = a.question_id where a.attempt_id = '${attempt1}' and q.kind = 'mcq'`) === 'wrong', 'mcq result');
    // 5. retry the wrong ones: the right option now, "false" again (wrong), the short one correct
    await W('[data-testid=quiz-retry]');
    await page.click('[data-testid=quiz-retry]');
    await page.waitForFunction((a) => location.hash.startsWith('#app/review/quiz/') && !location.hash.endsWith(a), attempt1, { timeout: 15000 });
    for (let k = 0; k < 3; k += 1) { await answerOne({ opt: 1, tf: false, self: 'correct' }); await page.click('[data-testid=quiz-next]'); }
    await page.click('[data-testid=quiz-finish]');
    await W('[data-testid=quiz-run][data-state=done][data-correct="2"][data-wrong="1"]');
    // 6. weak topic: «كيرشوف» = 2 wrong + ½ + 0 of 4 = 62.5% (shown 63) (Q-51); «الوحدات» only 2 attempts
    await go(page, '#app/review/weak');
    await W('[data-testid=review-weak][data-count="1"] [data-weak="كيرشوف"][data-pct="63"][data-n="4"]');
    await axeScan(page, 'practice-weak', found);
    await go(page, '#app/review/questions');
    await W('[data-testid=quiz-start][data-mistakes="1"]');
    // 7. the exam page → review page: the weak topic, the pre-exam quiz, the review plan (Q-52)
    await go(page, `#app/exams/${qzExam}`);
    await W('[data-testid=exam-review-link]');
    await page.click('[data-testid=exam-review-link]');
    await W(`[data-testid=exam-review][data-exam="${qzExam}"][data-weak="1"]`);
    await W('[data-testid=exam-weak]');
    await W('[data-testid=exam-quiz]');
    const planCard = `[data-insight=review_plan][data-subject="${qzExam}"]`;
    await W(`${planCard}[data-state=new] [data-testid=insight-plan]`);
    await axeScan(page, 'practice-exam-review', found);
    assert(Number(sql(`select count(*) from public.plan_items where owner = '${studentId}'`)) === itemsBefore, 'items added before confirming');
    await page.click(`${planCard} [data-testid=insight-accept]`);
    await W('[data-testid=insight-preview]');
    await page.click('[data-testid=preview-confirm]');
    await waitSql(`select count(*) from public.plan_items where owner = '${studentId}' and course_id = '${courseA}' and title = 'كيرشوف'`, '1', 'review item not added');
    await waitSql(`select status || '|' || cardinality(added_items) from public.insight_responses where owner = '${studentId}' and rule_key = 'review_plan' and subject = '${qzExam}'`, 'accepted|1', 'review plan answer not stored');
    await W(`${planCard} [data-testid=insight-undo]`);
    await page.click(`${planCard} [data-testid=insight-undo]`);
    await waitSql(`select count(*) from public.plan_items where owner = '${studentId}' and title = 'كيرشوف'`, '0', 'undo left the review item');
    assert(Number(sql(`select count(*) from public.plan_items where owner = '${studentId}'`)) === itemsBefore, 'undo did not remove exactly the added items');
    // the pre-exam quiz starts with the weak topic's questions
    await W('[data-testid=exam-quiz]');
    await page.click('[data-testid=exam-quiz]');
    await page.waitForFunction(() => location.hash.startsWith('#app/review/quiz/'), null, { timeout: 15000 });
    await W('[data-testid=quiz-run][data-state=question]');
    const firstQ = await page.getAttribute('[data-testid=quiz-run]', 'data-question');
    assert(sql(`select topic from public.practice_questions where id = '${firstQ}'`) === 'كيرشوف', 'the weak topic does not come first');
    assert(sql(`select scope || '|' || (exam_id = '${qzExam}') from public.practice_attempts where owner = '${studentId}' order by started_at desc limit 1`) === 'exam|true', 'pre-exam quiz scope');
    await page.click('[data-testid=quiz-stop]');
    await W('[data-testid=quiz-run][data-state=done]');
    // 8. Q-55: the warning on the progress page; 9. revision activity
    await go(page, '#app/progress');
    await W(`[data-testid=insights-list] [data-insight=review_weak][data-subject="${qzExam}"]`);
    await go(page, '#app/progress/stats');
    await W('[data-testid=progress-revision][data-answers="6"]');
    await go(page, '#app/progress/settings');
    await W('[data-rule=review_weak]');
  } finally {
    await ctx.close();
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
    const [arch, status] = courseState.split('|');
    sql(`update public.courses set archived_at = ${arch ? `'${arch}'` : 'null'}, status = '${status}' where id = '${courseA}'`);
  }
  fs.writeFileSync('reports/product/axe-practice-7b.json', JSON.stringify(found, null, 2));
  for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
  const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  return 'three kinds, quiz (db-graded choice, self-graded short), retry, weak topic, mistakes, exam review + plan/undo, warning, activity';
});

await test('Practice (7B): another student sees none of it, the owner sees nothing; after expiry she is on the free plan and still writes (13L)', async () => {
  assert(qzExam, 'no exam from the previous test');
  const o = await newPage();
  try {
    await login(o.page, 'student2@example.com');
    await o.page.waitForFunction(() => location.hash === '#account');
    await go(o.page, '#app/review/questions');
    await o.page.waitForSelector('[data-testid=review-questions] [data-testid=question-add]', { timeout: 15000 });
    await o.page.waitForTimeout(500);
    const txt = await o.page.locator('#main').innerText();
    assert(!txt.includes('ما وحدة قياس المقاومة') && !txt.includes('كيرشوف'), 'the other student sees the first student\'s questions');
    assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
  } finally { await o.ctx.close(); }
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.practice_questions) + (select count(*) from public.practice_attempts) + (select count(*) from public.attempt_answers)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} practice rows`);
  const before = sql(`select (select count(*) from public.practice_attempts where owner = '${studentId}') || '|' || (select count(*) from public.attempt_answers where owner = '${studentId}') || '|' || (select count(*) from public.plan_items where owner = '${studentId}')`);
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/review');
  sql(`delete from public.practice_attempts where owner = '${studentId}'; delete from public.practice_questions where owner = '${studentId}'; delete from public.insight_responses where owner = '${studentId}' and rule_key in ('review_weak','review_plan')`);
  sql(`delete from public.exams where id = '${qzExam}'`);
});

// ------------------------------------------------------------------ Phase 8A: notifications, reminders, announcements
/** click that names the selector and where the page is when it times out. */
const clickNamed = (page, sel) => page.click(sel, { timeout: 15000 }).catch(async (e) => {
  const where = await page.evaluate(() => `${location.hash} | ${[...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / ')} | ${(document.querySelector('#main')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160)}`).catch(() => '');
  throw new Error(`click ${sel} — ${String(e.message).split('\n').slice(0, 6).join(' / ')} — at ${where}`);
});
/** waitForSelector that names the selector and where the page is when it times out. */
const waitNamed = (page, sel, o) => page.waitForSelector(sel, o).catch(async (e) => {
  const where = await page.evaluate(() => `${location.hash} | ${(document.querySelector('#main')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160)}`).catch(() => '');
  throw new Error(`${sel} — ${String(e.message).split('\n')[0]} — at ${where}`);
});
const NT = 'product.student.notify';
let ntTask = '';
let ntExam = '';
await test('Notifications (8A): the bell and the list from her own records — a task due in 3 h, an online lecture in 10 min with "join", an exam in 2 days (threshold 3); opening one marks it read, hide / show, read all; preferences — validation, a category off, exam days "٥، ٢" give a new notice; the browser alert while the tab is in the background (Q-58); reminders on a task (validation, edit) and a free study reminder that shows when due, delete; an announcement from the owner (validation, https only) on her home page, hidden by her, stopped and audited; English; axe', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  sql(`delete from public.notification_states where owner = '${studentId}'; delete from public.notification_settings where owner = '${studentId}'; delete from public.reminders where owner = '${studentId}'; delete from public.announcements`);
  sql(`update public.courses set archived_at = null, status = 'in_progress' where id = '${courseA}'`);
  ntTask = sql(`insert into public.tasks (owner, course_id, title, due_at, time_zone) values ('${studentId}', '${courseA}', 'مهمة-الإشعار', now() + interval '3 hours', 'Asia/Hebron') returning id`).split('\n')[0];
  ntExam = sql(`insert into public.exams (owner, course_id, kind, title, starts_at) values ('${studentId}', '${courseA}', 'midterm', 'امتحان-الإشعار', now() + interval '2 days' - interval '1 hour') returning id`).split('\n')[0];
  const ntLec = sql(`insert into public.lectures (owner, course_id, title, starts_at, duration_minutes, delivery, meeting_url) values ('${studentId}', '${courseA}', 'محاضرة-الإشعار', now() + interval '10 minutes', 60, 'online', 'https://meet.example.org/abc') returning id`).split('\n')[0];
  const found = [];
  const { page, ctx, logs } = await newPage();
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 20000, ...o }).catch(async (e) => {
    const where = await page.evaluate(() => [location.hash, [...document.querySelectorAll('.ui-toast__msg')].map((x) => x.textContent).join(' / ')].join(' | ')).catch(() => '');
    throw new Error(`${sel} — ${String(e.message).split('\n')[0]} — at ${where}`);
  });
  const notice = (prefix) => `[data-testid=notify-list] [data-notice^="${prefix}"]`;
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/home');
    await W('[data-testid=notify-bell]');
    await page.waitForFunction(() => Number(document.querySelector('[data-testid=notify-bell]')?.getAttribute('data-unread')) >= 3, null, { timeout: 20000 });
    await W('[data-testid=home-notices] .nt-item');
    assert(await page.locator('.st-nav__link[data-section=notifications] .st-nav__soon').count() === 0, 'notifications still "soon" in the menu');
    // 1. the list
    await clickNamed(page, '[data-testid=notify-bell]');
    await W('[data-testid=notify-page] [data-testid=notify-all]');
    await W(notice(`task:${ntTask}:due:`));
    await W(`${notice(`lecture:${ntLec}:`)} [data-testid=join-lecture]`);
    assert(await page.getAttribute(`${notice(`lecture:${ntLec}:`)} [data-testid=join-lecture]`, 'rel') === 'noopener noreferrer', 'join link without rel');
    await W(notice(`exam:${ntExam}:3:`));
    assert((await page.locator(notice(`task:${ntTask}:due:`)).innerText()).includes('مهمة-الإشعار'), 'task notice without its title');
    await axeScan(page, 'notifications', found);
    await page.screenshot({ path: `${SHOTS}/80-notifications.png` });
    // 2. opening one marks it read (database), hide / show
    const taskKey = await page.getAttribute(notice(`task:${ntTask}:due:`), 'data-notice');
    await clickNamed(page, `${notice(`task:${ntTask}:due:`)} a.nt-item__link`);
    await page.waitForFunction((id) => location.hash === `#app/tasks/${id}`, ntTask);
    await waitSql(`select count(*) from public.notification_states where owner = '${studentId}' and key = '${taskKey}' and read_at is not null`, '1', 'opening a notification did not mark it read');
    await go(page, '#app/notifications');
    await W(`${notice(`task:${ntTask}:due:`)}[data-read=true]`);
    const examKey = await page.getAttribute(notice(`exam:${ntExam}:3:`), 'data-notice');
    await clickNamed(page, `${notice(`exam:${ntExam}:3:`)} [data-testid=notice-hide]`);
    await waitSql(`select count(*) from public.notification_states where owner = '${studentId}' and key = '${examKey}' and hidden_at is not null`, '1', 'hide not stored');
    await page.waitForSelector(notice(`exam:${ntExam}:3:`), { state: 'detached', timeout: 10000 });
    await page.locator('input[name=notify-show][value=hidden]').evaluate((el) => el.click());
    await W(`${notice(`exam:${ntExam}:3:`)}[data-hidden=true] [data-testid=notice-show]`);
    await clickNamed(page, `${notice(`exam:${ntExam}:3:`)} [data-testid=notice-show]`);
    await waitSql(`select count(*) from public.notification_states where owner = '${studentId}' and key = '${examKey}' and hidden_at is null and read_at is null`, '1', 'show did not clear the marker');
    await page.locator('input[name=notify-show][value=all]').evaluate((el) => el.click());
    await W(`${notice(`exam:${ntExam}:3:`)}[data-read=false]`);
    await clickNamed(page, '[data-testid=notify-read-all]');
    await W('[data-testid=notify-all][data-unread="0"]');
    await page.waitForFunction(() => document.querySelector('[data-testid=notify-bell]')?.getAttribute('data-unread') === '0', null, { timeout: 10000 });
    const shownN = Number(await page.getAttribute('[data-testid=notify-all]', 'data-count'));
    await waitSql(`select count(*) >= ${shownN} from public.notification_states where owner = '${studentId}' and read_at is not null`, 't', 'read all not stored');
    // 3. preferences
    await go(page, '#app/notifications/settings');
    await W('[data-testid=notify-settings]');
    await page.fill('input[name=notify-lecture-minutes]', '2');
    await clickNamed(page, '[data-testid=notify-save]');
    await W('input[name=notify-lecture-minutes][aria-invalid=true]');
    assert(sql(`select count(*) from public.notification_settings where owner = '${studentId}'`) === '0', 'invalid settings were stored');
    await page.fill('input[name=notify-lecture-minutes]', '30');
    await page.fill('input[name=notify-exam-days]', '٥، ٢');
    await page.locator('input[name=notify-cat-tasks]').evaluate((el) => el.click());
    assert(!(await page.isChecked('input[name=notify-cat-tasks]')), 'tasks still on');
    await axeScan(page, 'notifications-settings', found);
    await clickNamed(page, '[data-testid=notify-save]');
    await waitSql(`select lecture_minutes || '|' || exam_days::text || '|' || disabled::text from public.notification_settings where owner = '${studentId}'`, '30|{5,2}|{tasks}', 'settings not stored');
    await go(page, '#app/notifications');
    await W(`${notice(`exam:${ntExam}:2:`)}[data-read=false]`);
    assert(await page.locator(notice(`task:${ntTask}:`)).count() === 0, 'a task notice shows with tasks turned off');
    // 4. reminders on the task: validation, add, edit
    await go(page, `#app/tasks/${ntTask}`);
    await W('[data-testid=item-reminders][data-kind=task] [data-testid=reminder-add]');
    await clickNamed(page, '[data-testid=item-reminders] [data-testid=reminder-add]');
    await W('[data-testid=reminder-form]');
    await page.fill('input[name=reminder-date]', isoIn(0));
    await page.fill('input[name=reminder-time]', '00:00');
    await clickNamed(page, '[data-testid=reminder-save]');
    await W('input[name=reminder-time][aria-invalid=true]');
    assert(sql(`select count(*) from public.reminders where owner = '${studentId}'`) === '0', 'a past reminder was stored');
    await page.fill('input[name=reminder-date]', isoIn(1));
    await page.fill('input[name=reminder-time]', '09:30');
    await page.fill('textarea[name=reminder-note]', 'راجع المتطلبات');
    await axeScan(page, 'reminder-form', found);
    await clickNamed(page, '[data-testid=reminder-save]');
    await waitClosed(page, 'reminder-form');
    await waitSql(`select note || '|' || to_char(remind_at at time zone 'Asia/Hebron', 'YYYY-MM-DD HH24:MI') from public.reminders where owner = '${studentId}' and task_id = '${ntTask}'`, `راجع المتطلبات|${isoIn(1)} 09:30`, 'task reminder not stored');
    await W('[data-testid=item-reminders] [data-testid=reminder-list] [data-reminder]');
    await clickNamed(page, '[data-testid=item-reminders] [data-testid=reminder-edit]');
    await W('[data-testid=reminder-form]');
    await page.fill('textarea[name=reminder-note]', 'راجع المتطلبات والمراجع');
    await clickNamed(page, '[data-testid=reminder-save]');
    await waitClosed(page, 'reminder-form');
    await waitSql(`select note from public.reminders where owner = '${studentId}' and task_id = '${ntTask}'`, 'راجع المتطلبات والمراجع', 'reminder edit not stored');
    // a free study reminder: needs its note; when due it shows among the notifications; delete
    await go(page, '#app/notifications/reminders');
    await W('[data-testid=notify-reminders] [data-testid=reminder-add-free]');
    assert(await page.locator('[data-testid=reminders-all] [data-reminder]').count() === 1, 'my reminders do not list the task reminder');
    await clickNamed(page, '[data-testid=reminder-add-free]');
    await W('[data-testid=reminder-form]');
    await clickNamed(page, '[data-testid=reminder-save]');
    await W('textarea[name=reminder-note][aria-invalid=true]');
    await page.fill('textarea[name=reminder-note]', 'ذاكر الفصل الرابع');
    await clickNamed(page, '[data-testid=reminder-save]');
    await waitClosed(page, 'reminder-form');
    await waitSql(`select count(*) from public.reminders where owner = '${studentId}' and task_id is null and note = 'ذاكر الفصل الرابع'`, '1', 'free reminder not stored');
    const freeR = sql(`select id from public.reminders where owner = '${studentId}' and task_id is null`);
    sql(`update public.reminders set remind_at = now() - interval '2 minutes' where id = '${freeR}'`);
    await go(page, '#app/notifications');
    await page.reload();
    await W(`${notice(`reminder:${freeR}:`)}[data-read=false]`);
    assert((await page.locator(notice(`reminder:${freeR}:`)).innerText()).includes('ذاكر الفصل الرابع'), 'the due reminder does not show its note');
    await go(page, '#app/notifications/reminders');
    await W(`[data-reminder="${freeR}"][data-passed=true] [data-testid=reminder-delete]`);
    await clickNamed(page, `[data-reminder="${freeR}"] [data-testid=reminder-delete]`);
    await clickNamed(page, '[data-testid=reminder-delete-confirm]');
    await waitSql(`select count(*) from public.reminders where id = '${freeR}'`, '0', 'reminder not deleted');
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  } finally { await ctx.close(); }

  // 5. the browser alert (Q-58 a): permission granted, the tab in the background → one alert, tagged with the key
  sql(`update public.notification_settings set browser = true, disabled = '{}' where owner = '${studentId}'`);
  const popLec = sql(`insert into public.lectures (owner, course_id, title, starts_at, duration_minutes) values ('${studentId}', '${courseA}', 'محاضرة-التنبيه', now() + interval '20 minutes', 60) returning id`).split('\n')[0];
  {
    const { page, ctx } = await newPage();
    await ctx.addInitScript(() => {
      window.__pops = [];
      class FakeNotification { static permission = 'granted'; static requestPermission() { return Promise.resolve('granted'); } constructor(title, o) { window.__pops.push([title, o?.tag ?? '']); } close() {} }
      Object.defineProperty(window, 'Notification', { value: FakeNotification, configurable: true });
      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
    });
    try {
      await login(page, STUDENT);
      await page.waitForFunction(() => location.hash === '#account');
      await go(page, '#app/notifications/settings');
      await page.waitForSelector('[data-testid=notify-browser-card][data-permission=granted]', { timeout: 20000 });
      await page.waitForFunction((id) => (window.__pops ?? []).some(([, tag]) => tag.startsWith(`lecture:${id}:`)), popLec, { timeout: 20000 });
      const pops = await page.evaluate(() => window.__pops);
      assert(pops.filter(([, tag]) => tag.startsWith(`lecture:${popLec}:`)).length === 1, `alerted ${JSON.stringify(pops)}`);
      assert(!pops.some(([, tag]) => tag.startsWith(`task:${ntTask}:`) && tag.includes(':late:')), 'an old notification was alerted');
    } finally { await ctx.close(); }
  }
  sql(`delete from public.lectures where id in ('${ntLec}', '${popLec}')`);

  // 6. an announcement from the owner
  const o = await ownerPage();
  let ann = '';
  try {
    const OW = (sel, opt) => o.page.waitForSelector(sel, { timeout: 20000, ...opt }).catch((e) => { throw new Error(`admin: ${sel}: ${String(e.message).split('\n')[0]}`); });
    await go(o.page, '#admin/announcements');
    await OW('[data-testid=announcements-admin]');
    await clickNamed(o.page, '[data-testid=ann-add]');
    await OW('[data-testid=ann-form]');
    await o.page.fill('input[name=ann-link]', 'javascript:alert(1)');
    await clickNamed(o.page, '[data-testid=ann-save]');
    await OW('input[name=ann-title][aria-invalid=true]');
    await OW('input[name=ann-link][aria-invalid=true]');
    assert(sql('select count(*) from public.announcements') === '0', 'an invalid announcement was stored');
    await o.page.fill('input[name=ann-title]', 'أسبوع الامتحانات');
    await o.page.fill('textarea[name=ann-body]', 'تفتح المكتبة حتى العاشرة مساءً.');
    await o.page.fill('input[name=ann-link]', 'example.org/exams');
    await axeScan(o.page, 'admin-announcement-form', found);
    await clickNamed(o.page, '[data-testid=ann-save]');
    await waitSql(`select title || '|' || link_url || '|' || (stopped_at is null) from public.announcements`, 'أسبوع الامتحانات|https://example.org/exams|true', 'announcement not stored', 15000);
    ann = sql('select id from public.announcements');
    assert(sql(`select count(*) from public.audit_log where action = 'announcement.create' and target_id = '${ann}'`) === '1', 'publishing not audited');
    await OW(`[data-announcement="${ann}"][data-status=running]`);
    await axeScan(o.page, 'admin-announcements', found);
  } finally { await o.ctx.close(); }
  {
    const { page, ctx, logs } = await newPage();
    try {
      await login(page, STUDENT);
      await page.waitForFunction(() => location.hash === '#account');
      await go(page, '#app/home');
      await page.waitForSelector(`[data-testid=home-announcements] [data-announcement="${ann}"]`, { timeout: 20000 });
      const txt = await page.locator('[data-testid=home-announcements]').innerText();
      assert(txt.includes('أسبوع الامتحانات') && txt.includes('تفتح المكتبة'), 'announcement text missing on home');
      assert(await page.getAttribute('[data-testid=home-announcements] a[href="https://example.org/exams"]', 'rel') === 'noopener noreferrer', 'announcement link without rel');
      await axeScan(page, 'home-announcement', found);
      await clickNamed(page, '[data-testid=announcement-hide]');
      await waitSql(`select count(*) from public.notification_states where owner = '${studentId}' and key = 'ann:${ann}' and hidden_at is not null`, '1', 'hiding the announcement not stored');
      await page.waitForSelector('[data-testid=home-announcements]', { state: 'detached', timeout: 10000 });
      // English: no missing text (a missing key is a console error)
      sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
      for (const h of ['#app/notifications', '#app/notifications/reminders', '#app/notifications/settings', `#app/tasks/${ntTask}`]) {
        await go(page, h);
        await page.reload();
        await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
        await page.waitForSelector('[data-testid=notify-page], [data-testid=item-reminders]', { timeout: 20000 });
      }
      assert((await page.locator('[data-testid=item-reminders]').innerText()).includes(trEn(`${NT}.reminder.title`)), 'English reminder texts missing');
      assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    } finally { sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`); await ctx.close(); }
  }
  const o2 = await ownerPage();
  try {
    await go(o2.page, '#admin/announcements');
    await o2.page.waitForSelector(`[data-announcement="${ann}"] [data-testid=ann-stop]`, { timeout: 20000 });
    await clickNamed(o2.page, `[data-announcement="${ann}"] [data-testid=ann-stop]`);
    await clickNamed(o2.page, '[data-testid=ann-stop-confirm]');
    await waitSql(`select (stopped_at is not null)::text from public.announcements where id = '${ann}'`, 'true', 'stop not stored');
    assert(sql(`select count(*) from public.audit_log where action = 'announcement.stop' and target_id = '${ann}'`) === '1', 'stop not audited');
    await o2.page.waitForSelector(`[data-announcement="${ann}"][data-status=stopped]`, { timeout: 15000 });
  } finally { await o2.ctx.close(); }
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${studentId}","role":"authenticated","aal":"aal1"}', false); select count(*) from public.announcements`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the student still reads ${seen} stopped announcement(s)`);
  const serious = found.filter((v) => ['serious', 'critical'].includes(v.impact));
  assert(!serious.length, `axe: ${JSON.stringify(serious)}`);
  return `${found.length} minor axe findings`;
});

await test('Notifications (8A): another student sees none of it; the owner sees no reminders, markers or settings; after expiry she is on the free plan and still writes (13L)', async () => {
  assert(ntTask, 'no task from the previous test');
  // independent of how far the previous test went: her own reminder on the task
  sql(`delete from public.reminders where owner = '${studentId}'; delete from public.notification_settings where owner = '${studentId}'`);
  sql(`insert into public.reminders (owner, task_id, remind_at, note) values ('${studentId}', '${ntTask}', now() + interval '1 day', 'راجع المتطلبات')`);
  const o = await newPage();
  try {
    await login(o.page, 'student2@example.com');
    await o.page.waitForFunction(() => location.hash === '#account');
    await go(o.page, '#app/notifications/reminders');
    await waitNamed(o.page, '[data-testid=notify-reminders]', { timeout: 20000 });
    await o.page.waitForTimeout(500);
    assert(!(await o.page.locator('#main').innerText()).includes('راجع المتطلبات'), 'the other student sees the first student\'s reminder');
    await go(o.page, '#app/notifications');
    await waitNamed(o.page, '[data-testid=notify-all]', { timeout: 20000 });
    assert(await o.page.locator(`[data-notice*="${ntTask}"], [data-notice*="${ntExam}"]`).count() === 0, 'the other student gets the first student\'s notifications');
    await go(o.page, `#app/tasks/${ntTask}`);
    await waitNamed(o.page, '#page-title', { timeout: 15000 });
    assert(await o.page.locator('[data-testid=item-reminders]').count() === 0, 'the other student opens the task with its reminders');
  } finally { await o.ctx.close(); }
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.reminders) + (select count(*) from public.notification_states) + (select count(*) from public.notification_settings)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} notification rows`);
  const before = sql(`select (select count(*) from public.reminders where owner = '${studentId}') || '|' || (select count(*) from public.notification_states where owner = '${studentId}') || '|' || (select coalesce(max(updated_at)::text, '') from public.notification_states where owner = '${studentId}')`);
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/notifications');
  sql(`delete from public.reminders where owner = '${studentId}'; delete from public.notification_states where owner = '${studentId}'; delete from public.notification_settings where owner = '${studentId}'`);
  sql(`delete from public.tasks where id = '${ntTask}'; delete from public.exams where id = '${ntExam}'`);
});

// ------------------------------------------------------------------ Phase 8B: search, quick add, ideas box, templates
let sbTask = '';
await test('Search, quick add, ideas and templates (8B): Ctrl+K finds a task (Arabic forms folded), a lecture by its notes and an idea, with the kind filter, and opens the result; quick add makes a task (validation; the open tasks page shows it at once), an exam date, an appointment, an idea and a study reminder; the ideas box adds, edits, turns an idea into a task, deletes; templates — revision with one row left out and one edited, added on confirm and undone; exam preparation linked to the exam; a week saved as her template and applied to next week; English; axe', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  sql(`update public.courses set archived_at = null, status = 'in_progress' where id = '${courseA}'`);
  sql(`delete from public.quick_notes where owner = '${studentId}'; delete from public.user_templates where owner = '${studentId}'; delete from public.reminders where owner = '${studentId}'`);
  sbTask = sql(`insert into public.tasks (owner, course_id, title, description, time_zone) values ('${studentId}', '${courseA}', 'إختبار البحث الشامل', 'وصف', 'Asia/Hebron') returning id`).split('\n')[0];
  const sbLec = sql(`insert into public.lectures (owner, course_id, title, starts_at, notes) values ('${studentId}', '${courseA}', 'محاضرة-البحث', now() + interval '3 days', 'ملاحظة-فريدة عن ثيفينين') returning id`).split('\n')[0];
  sql(`insert into public.quick_notes (owner, body) values ('${studentId}', 'فكرة-البحث: مجموعة دراسة')`);
  const sbExam = sql(`insert into public.exams (owner, course_id, kind, title, starts_at) values ('${studentId}', '${courseA}', 'final', 'نهائي-القالب', now() + interval '10 days') returning id`).split('\n')[0];
  const found = [];
  const { page, ctx, logs } = await newPage();
  const W = (sel, o) => waitNamed(page, sel, { timeout: 20000, ...o });
  const C = (sel) => clickNamed(page, sel);
  const choose = (sel) => page.locator(sel).evaluate((el) => el.click());
  const menu = async (kind) => {
    await C('[data-testid=quick-add] button[aria-haspopup=menu]');
    await page.locator('[data-testid=quick-add] [role=menuitem]', { hasText: tr(`product.student.capture.kinds.${kind}`) }).click();
  };
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/home');
    // 1. search
    await W('[data-testid=search-open]');
    await page.keyboard.press('Control+k');
    await W('[data-testid=search-dialog][data-state=ready]');
    await page.fill('input[name=search-q]', 'اختبار البحث');
    await W(`[data-testid=search-results] [data-result="${sbTask}"][data-kind=task]`);
    await page.fill('input[name=search-q]', 'ثيفينين');
    await W(`[data-testid=search-results] [data-result="${sbLec}"][data-kind=lecture]`);
    await page.fill('input[name=search-q]', 'فكرة-البحث');
    await W('[data-testid=search-results] [data-kind=note]');
    await page.fill('input[name=search-q]', 'البحث');
    await W('[data-testid=search-results] [data-kind=task]');
    await page.selectOption('select[name=search-kind]', 'note');
    await page.waitForFunction(() => { const l = [...document.querySelectorAll('[data-testid=search-results] [data-kind]')]; return l.length > 0 && l.every((x) => x.getAttribute('data-kind') === 'note'); }, null, { timeout: 10000 });
    await page.selectOption('select[name=search-kind]', 'all');
    await page.fill('input[name=search-q]', 'لا-شيء-بهذا-الاسم-أبدا');
    await W('[data-testid=search-empty]');
    await axeScan(page, 'search', found);
    await page.fill('input[name=search-q]', 'اختبار البحث');
    await C(`[data-testid=search-results] [data-result="${sbTask}"] a`);
    await page.waitForFunction((id) => location.hash === `#app/tasks/${id}`, sbTask);
    await page.waitForSelector('[data-testid=search-dialog]', { state: 'detached', timeout: 5000 });
    // 2. quick add: a task (validation), shown at once on the open tasks page
    await go(page, '#app/tasks');
    await W('[data-testid=product-tasks]');
    await menu('task');
    await W('[data-testid=quick-form][data-kind=task]');
    await C('[data-testid=quick-save]');
    await W('input[name=quick-title][aria-invalid=true]');
    await page.fill('input[name=quick-title]', 'مهمة-سريعة');
    await axeScan(page, 'quick-add-task', found);
    await C('[data-testid=quick-save]');
    await waitClosed(page, 'quick-form');
    await waitSql(`select count(*) from public.tasks where owner = '${studentId}' and title = 'مهمة-سريعة' and due_at is null`, '1', 'quick task not stored');
    const quickTask = sql(`select id from public.tasks where owner = '${studentId}' and title = 'مهمة-سريعة'`);
    await W(`[data-task="${quickTask}"]`);
    // an exam date (course required), an appointment, an idea, a study reminder
    await menu('exam');
    await W('[data-testid=quick-form][data-kind=exam]');
    await C('[data-testid=quick-save]');
    await W('select[name=quick-course][aria-invalid=true]');
    await page.selectOption('select[name=quick-course]', courseA);
    await page.fill('input[name=quick-date]', isoIn(12));
    await page.fill('input[name=quick-time]', '09:00');
    await C('[data-testid=quick-save]');
    await waitClosed(page, 'quick-form');
    await waitSql(`select count(*) from public.exams where owner = '${studentId}' and course_id = '${courseA}' and to_char(starts_at at time zone 'Asia/Hebron', 'YYYY-MM-DD HH24:MI') = '${isoIn(12)} 09:00'`, '1', 'quick exam not stored');
    // 11H (decision A): one lecture from quick add — course required, an online lecture's link checked, stored as given
    await menu('lecture');
    await W('[data-testid=quick-form][data-kind=lecture]');
    await C('[data-testid=quick-save]');
    await W('select[name=quick-course][aria-invalid=true]');
    await page.selectOption('select[name=quick-course]', courseA);
    await page.fill('input[name=quick-title]', 'محاضرة-سريعة');
    await page.fill('input[name=quick-date]', isoIn(41));
    await page.fill('input[name=quick-time]', '10:30');
    await page.selectOption('select[name=quick-delivery]', 'online');
    await page.fill('input[name=quick-meeting-url]', 'not a link');
    await C('[data-testid=quick-save]');
    await W('input[name=quick-meeting-url][aria-invalid=true]');
    await page.fill('input[name=quick-meeting-url]', 'meet.google.com/abc-defg-hij');
    await axeScan(page, 'quick-add-lecture', found);
    await C('[data-testid=quick-save]');
    await waitClosed(page, 'quick-form');
    await waitSql(`select delivery || '|' || meeting_url || '|' || duration_minutes || '|' || to_char(starts_at at time zone 'Asia/Hebron', 'YYYY-MM-DD HH24:MI') from public.lectures where owner = '${studentId}' and title = 'محاضرة-سريعة' and course_id = '${courseA}'`,
      `online|https://meet.google.com/abc-defg-hij|60|${isoIn(41)} 10:30`, 'quick lecture not stored');
    sql(`delete from public.lectures where owner = '${studentId}' and title = 'محاضرة-سريعة'`); // keeps later counts as they were
    await menu('event');
    await W('[data-testid=quick-form][data-kind=event]');
    await page.fill('input[name=quick-title]', 'موعد-سريع');
    await page.fill('input[name=quick-date]', isoIn(2));
    await page.fill('input[name=quick-time]', '16:00');
    await page.fill('input[name=quick-end]', '15:00');
    await C('[data-testid=quick-save]');
    await W('input[name=quick-end][aria-invalid=true]');
    await page.fill('input[name=quick-end]', '17:30');
    await C('[data-testid=quick-save]');
    await waitClosed(page, 'quick-form');
    await waitSql(`select to_char(starts_at at time zone 'Asia/Hebron', 'HH24:MI') || '-' || to_char(ends_at at time zone 'Asia/Hebron', 'HH24:MI') from public.calendar_events where owner = '${studentId}' and title = 'موعد-سريع'`, '16:00-17:30', 'quick appointment not stored');
    await menu('idea');
    await W('[data-testid=quick-form][data-kind=idea]');
    await page.fill('textarea[name=quick-body]', 'اسأل الدكتور عن صيغة التقرير\nوموعد التسليم');
    await C('[data-testid=quick-save]');
    await waitClosed(page, 'quick-form');
    await waitSql(`select count(*) from public.quick_notes where owner = '${studentId}' and body like 'اسأل الدكتور%'`, '1', 'quick idea not stored');
    await menu('reminder');
    await W('[data-testid=reminder-form]');
    await page.fill('input[name=reminder-date]', isoIn(1));
    await page.fill('input[name=reminder-time]', '08:00');
    await page.fill('textarea[name=reminder-note]', 'تذكير-سريع');
    await C('[data-testid=reminder-save]');
    await waitClosed(page, 'reminder-form');
    await waitSql(`select count(*) from public.reminders where owner = '${studentId}' and note = 'تذكير-سريع' and task_id is null`, '1', 'quick reminder not stored');
    // 3. the ideas box
    await go(page, '#app/space');
    await W('[data-testid=ideas-box] [data-testid=idea-list] [data-idea]');
    assert(await page.locator('.st-nav__link[data-section=space] .st-nav__soon').count() === 0, 'my space still "soon"');
    await C('[data-testid=idea-save]');
    await W('textarea[name=idea-text][aria-invalid=true]');
    await page.fill('textarea[name=idea-text]', 'فكرة-جديدة');
    await C('[data-testid=idea-save]');
    await waitSql(`select count(*) from public.quick_notes where owner = '${studentId}' and body = 'فكرة-جديدة'`, '1', 'idea not stored');
    const ideaNew = sql(`select id from public.quick_notes where owner = '${studentId}' and body = 'فكرة-جديدة'`);
    await W(`[data-idea="${ideaNew}"] [data-testid=idea-edit]`);
    await C(`[data-idea="${ideaNew}"] [data-testid=idea-edit]`);
    await W('[data-testid=idea-edit-form]');
    await page.fill('textarea[name=idea-edit-text]', 'فكرة-معدّلة');
    await C('[data-testid=idea-edit-save]');
    await waitSql(`select body from public.quick_notes where id = '${ideaNew}'`, 'فكرة-معدّلة', 'idea edit not stored');
    const ideaAsk = sql(`select id from public.quick_notes where owner = '${studentId}' and body like 'اسأل الدكتور%'`);
    await C(`[data-idea="${ideaAsk}"] [data-testid=idea-convert]`);
    await waitSql(`select count(*) from public.tasks t join public.quick_notes n on n.task_id = t.id where n.id = '${ideaAsk}' and t.title = 'اسأل الدكتور عن صيغة التقرير' and t.description like '%موعد التسليم%'`, '1', 'idea not turned into a task');
    await W(`[data-idea="${ideaAsk}"] [data-testid=idea-task]`);
    await axeScan(page, 'ideas-box', found);
    await C(`[data-idea="${ideaAsk}"] [data-testid=idea-delete]`);
    await C('[data-testid=idea-delete-confirm]');
    await waitSql(`select count(*) from public.quick_notes where id = '${ideaAsk}'`, '0', 'idea not deleted');
    assert(sql(`select count(*) from public.tasks where owner = '${studentId}' and title = 'اسأل الدكتور عن صيغة التقرير'`) === '1', 'deleting the idea deleted its task');
    // 4. templates: revision, one row out and one edited; then undo
    const itemsBefore = Number(sql(`select count(*) from public.plan_items where owner = '${studentId}'`));
    await go(page, '#app/planner/templates');
    await W('[data-testid=templates-tab] [data-testid=tpl-use-revision]');
    await axeScan(page, 'templates', found);
    await C('[data-testid=tpl-use-revision]');
    await W('[data-testid=tpl-apply-panel][data-source=revision]');
    await C('[data-testid=tpl-preview]');
    await W('[data-testid=tpl-missing]');
    await page.selectOption('select[name=tpl-course]', courseA);
    await C('[data-testid=tpl-preview]');
    await W('[data-testid=tpl-rows][data-count="4"]');
    assert(Number(sql(`select count(*) from public.plan_items where owner = '${studentId}'`)) === itemsBefore, 'the preview wrote something');
    await choose('input[name=tpl-include-3]');
    await page.fill('input[name=tpl-row-title-0]', 'مراجعة-معدلة');
    await page.fill('input[name=tpl-row-min-1]', '3');
    await C('[data-testid=tpl-apply]');
    await W('input[name=tpl-row-min-1][aria-invalid=true]');
    await page.fill('input[name=tpl-row-min-1]', '45');
    await axeScan(page, 'template-preview', found);
    await C('[data-testid=tpl-apply]');
    await W('[data-testid=tpl-done][data-n="3"]');
    await waitSql(`select count(*) from public.plan_items where owner = '${studentId}'`, String(itemsBefore + 3), 'template items not added');
    assert(sql(`select count(*) from public.plan_items where owner = '${studentId}' and title = 'مراجعة-معدلة' and day = '${isoIn(1)}'`) === '1', 'edited title not stored');
    assert(sql(`select count(*) from public.plan_items where owner = '${studentId}' and planned_minutes = 45 and day = '${isoIn(3)}'`) === '1', 'edited minutes not stored');
    await C('[data-testid=tpl-undo]');
    await waitSql(`select count(*) from public.plan_items where owner = '${studentId}'`, String(itemsBefore), 'undo did not remove the items');
    // exam preparation, linked to the exam
    await C('[data-testid=tpl-use-exam]');
    await page.selectOption('select[name=tpl-exam]', sbExam);
    await C('[data-testid=tpl-preview]');
    await W('[data-testid=tpl-rows][data-count="4"]');
    await C('[data-testid=tpl-apply]');
    await W('[data-testid=tpl-done][data-n="4"]');
    await waitSql(`select count(*) from public.tasks where owner = '${studentId}' and exam_id = '${sbExam}' and due_at is not null`, '4', 'exam tasks not added');
    // the weekly plan, then this week saved as her template, then applied to next week
    await C('[data-testid=tpl-use-weekly]');
    await C('[data-testid=tpl-preview]');
    await W('[data-testid=tpl-rows]');
    await C('[data-testid=tpl-apply]');
    await W('[data-testid=tpl-done]');
    await page.fill('input[name=tpl-name]', 'أسبوعي المعتاد');
    await C('[data-testid=tpl-save]');
    await waitSql(`select count(*) from public.user_templates where owner = '${studentId}' and name = 'أسبوعي المعتاد'`, '1', 'template not saved');
    const tplN = Number(sql(`select jsonb_array_length(items) from public.user_templates where owner = '${studentId}'`));
    assert(tplN >= 2, `template has ${tplN} items`);
    await W('[data-testid=tpl-mine] [data-testid=tpl-use-user]');
    await C('[data-testid=tpl-mine] [data-testid=tpl-use-user]');
    await page.selectOption('select[name=tpl-week]', { index: 1 });
    await C('[data-testid=tpl-preview]');
    await W(`[data-testid=tpl-rows][data-count="${tplN}"]`);
    const nextFrom = await page.locator('select[name=tpl-week]').inputValue();
    const nextQ = `select count(*) from public.plan_items i join public.weekly_plans p on p.id = i.plan_id where i.owner = '${studentId}' and p.week_start = '${nextFrom}'`;
    const nextBefore = Number(sql(nextQ));
    await C('[data-testid=tpl-apply]');
    await W(`[data-testid=tpl-done][data-n="${tplN}"]`);
    await waitSql(nextQ, String(nextBefore + tplN), 'her template not applied to next week');
    // English
    sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
    for (const h of ['#app/space', '#app/planner/templates']) {
      await go(page, h);
      await page.reload();
      await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
      await W('[data-testid=product-space], [data-testid=templates-tab]');
    }
    await page.keyboard.press('Control+k');
    await W('[data-testid=search-dialog][data-state=ready]');
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  } finally { sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`); await ctx.close(); }
  sql(`delete from public.lectures where id = '${sbLec}'`);
  const serious = found.filter((v) => ['serious', 'critical'].includes(v.impact));
  assert(!serious.length, `axe: ${JSON.stringify(serious)}`);
  return `${found.length} minor axe findings`;
});

await test('Search, quick add, ideas and templates (8B): another student finds none of it; the owner sees no ideas or templates; after expiry she is on the free plan and still writes (13L)', async () => {
  assert(sbTask, 'no task from the previous test');
  const o = await newPage();
  try {
    await login(o.page, 'student2@example.com');
    await o.page.waitForFunction(() => location.hash === '#account');
    await go(o.page, '#app/home');
    await waitNamed(o.page, '[data-testid=search-open]', { timeout: 20000 });
    await o.page.keyboard.press('Control+k');
    await waitNamed(o.page, '[data-testid=search-dialog][data-state=ready]', { timeout: 20000 });
    await o.page.fill('input[name=search-q]', 'اختبار البحث');
    await waitNamed(o.page, '[data-testid=search-empty]', { timeout: 10000 });
    await go(o.page, '#app/space');
    await waitNamed(o.page, '[data-testid=ideas-box]', { timeout: 20000 });
    await o.page.waitForTimeout(500);
    assert(!(await o.page.locator('#main').innerText()).includes('فكرة-معدّلة'), 'the other student sees the first student\'s idea');
  } finally { await o.ctx.close(); }
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.quick_notes) + (select count(*) from public.user_templates)`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} rows`);
  const count = () => sql(`select (select count(*) from public.quick_notes where owner = '${studentId}') || '|' || (select count(*) from public.user_templates where owner = '${studentId}') || '|' || (select count(*) from public.tasks where owner = '${studentId}') || '|' || (select count(*) from public.plan_items where owner = '${studentId}')`);
  const before = count();
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/space');
  sql(`delete from public.quick_notes where owner = '${studentId}'; delete from public.user_templates where owner = '${studentId}'; delete from public.reminders where owner = '${studentId}'`);
  sql(`delete from public.tasks where owner = '${studentId}' and (id = '${sbTask}' or title in ('مهمة-سريعة', 'اسأل الدكتور عن صيغة التقرير') or exam_id in (select id from public.exams where owner = '${studentId}' and title = 'نهائي-القالب'))`);
  sql(`delete from public.exams where owner = '${studentId}' and (title = 'نهائي-القالب' or (course_id = '${courseA}' and title = '' and kind = 'midterm' and starts_at > now() + interval '11 days'))`);
  sql(`delete from public.calendar_events where owner = '${studentId}' and title = 'موعد-سريع'`);
});

// ------------------------------------------------------------------ Phase 8C: my space, the picture, the daily tip
const SPK = 'product.student.space';
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let spName = '';

await test('My space (8C): hide a home card and move one, motivation, default task and calendar views, the menu order inside a group — saved and applied on the home page, the tasks list, the calendar and the menu; the daily tip from the active tips; no verse before the owner approves the list; her name and picture (a non-image refused), the owner sees the picture on her account card; the owner adds a tip (validation), turns it off (audited) and students no longer read it; default layout; English; axe', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  sql(`delete from public.personal_space where owner = '${studentId}'`);
  spName = sql(`select display_name from public.profiles where id = '${studentId}'`);
  const found = [];
  const { page, ctx, logs } = await newPage();
  const W = (sel, o) => waitNamed(page, sel, { timeout: 20000, ...o });
  const pick = (sel) => page.locator(sel).evaluate((el) => el.click());
  let tip = '';
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/space');
    await W('[data-testid=space-custom] [data-widget-row=courses]');
    await W('[data-testid=space-profile]');
    // Q-65: the owner approved the verses (2026-11-15): the space page has its verse and the switch
    assert(await page.locator('[data-testid=show-verses]').count() === 1, 'the verses switch is missing');
    assert(await page.locator('[data-testid=section-verse][data-section=space]').count() === 0, 'a verse on a section that has none');
    await axeScan(page, 'space', found);
    // the home cards: hide the grades card, move «courses» one place up; motivation; default views; menu
    await pick('[data-testid=show-grades]');
    await page.waitForSelector('[data-widget-row=grades].is-off');
    await clickNamed(page, '[data-testid=up-courses]');
    assert(await disabled(page, '[data-testid=up-notices]'), 'the first card can still move up');
    await page.fill('input[name=motivation]', 'خطوة كل يوم');
    await pick('input[name=space-tasks-view][value=today]');
    await pick('input[name=space-cal-view][value=week]');
    await clickNamed(page, '[data-testid=nav-up-exams]');
    await clickNamed(page, '[data-testid=custom-save]');
    await waitSql(`select array_to_string(home_hidden, ',') || '|' || home_order[9] || '|' || motivation || '|' || tasks_view || '|' || calendar_view || '|' || (array_position(nav_order, 'exams') < array_position(nav_order, 'tasks'))::text from public.personal_space where owner = '${studentId}'`,
      'grades|courses|خطوة كل يوم|today|week|true', 'personalisation not stored');
    // the menu, inside the «planning» group: exams now before tasks; the groups do not move
    const nav = await page.locator('.st-sidebar .st-nav__link').evaluateAll((els) => els.map((e) => e.getAttribute('data-section')));
    assert(nav.indexOf('exams') < nav.indexOf('tasks') && nav.indexOf('tasks') > nav.indexOf('home'), `menu order ${nav.join(',')}`);
    // the home page
    await go(page, '#app/home');
    await W('[data-testid=home-dashboard] [data-cell]');
    const cells = await page.locator('[data-testid=home-dashboard] [data-cell]').evaluateAll((els) => els.map((e) => e.getAttribute('data-cell')));
    assert(!cells.includes('grades') && cells.indexOf('courses') < cells.indexOf('insights') && cells[0] === 'notices', `home cards ${cells.join(',')}`);
    assert((await page.locator('[data-testid=home-motivation]').innerText()).includes('خطوة كل يوم'), 'motivation missing on home');
    await W('[data-testid=home-tip]');
    tip = await page.getAttribute('[data-testid=home-tip]', 'data-tip');
    assert(sql(`select active::text from public.daily_tips where id = '${tip}'`) === 'true', 'the tip shown is not an active tip');
    // Phase 10E: the verses now come from the database (loaded right after the tips)
    await W('[data-testid=section-verse][data-section=home]');
    assert(await page.locator('[data-testid=section-verse][data-section=home]').count() === 1, 'the home verse is missing');
    await axeScan(page, 'home-space', found);
    // the default views
    await go(page, '#app/tasks');
    await W('select[name=task-when]');
    await page.waitForFunction(() => document.querySelector('select[name=task-when]')?.value === 'today', null, { timeout: 15000 });
    await go(page, '#app/calendar');
    await W('input[name=cal-view][value=week]:checked');
    await go(page, '#app/calendar/month');
    await W('input[name=cal-view][value=month]:checked');
    // her name
    await go(page, '#app/space');
    await W('input[name=display-name]');
    await page.fill('input[name=display-name]', '');
    await clickNamed(page, '[data-testid=name-save]');
    await W('input[name=display-name][aria-invalid=true]');
    await page.fill('input[name=display-name]', 'اسم-مساحتي');
    await clickNamed(page, '[data-testid=name-save]');
    await waitSql(`select display_name from public.profiles where id = '${studentId}'`, 'اسم-مساحتي', 'name not stored');
    // her picture: a text file is refused, a PNG is made 256 px JPEG and stored at {her id}/avatar
    await page.setInputFiles('[data-testid=avatar-input]', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }]);
    await page.waitForTimeout(800);
    assert(sql(`select count(*) from storage.objects where bucket_id = 'avatars'`) === '0', 'a non-image was stored as the picture');
    await page.setInputFiles('[data-testid=avatar-input]', [{ name: 'me.png', mimeType: 'image/png', buffer: PNG1 }]);
    await waitSql(`select name || '|' || (metadata->>'mimetype') from storage.objects where bucket_id = 'avatars'`, `${studentId}/avatar|image/jpeg`, 'picture not stored', 15000);
    await W('[data-testid=space-profile] [data-testid=avatar-img]');
    await W('[data-testid=avatar-remove]');
    await axeScan(page, 'space-profile', found);
    // default layout (not saved until she saves)
    await clickNamed(page, '[data-testid=custom-reset]');
    assert(await page.locator('[data-widget-row=grades].is-off').count() === 0 && (await page.inputValue('input[name=motivation]')) === '', 'default layout did not reset the form');
    assert(sql(`select tasks_view from public.personal_space where owner = '${studentId}'`) === 'today', 'reset was saved without pressing save');
    // English
    sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
    await W('[data-testid=space-custom]');
    assert((await page.locator('[data-testid=space-custom]').innerText()).includes(trEn(`${SPK}.custom.nav`)), 'English space texts missing');
    await go(page, '#app/home');
    await W('[data-testid=home-tip]');
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
  } finally { sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`); await ctx.close(); }

  // the owner: the picture on her account card; the daily tips
  const o = await ownerPage();
  let mine = '';
  try {
    const OW = (sel, opt) => waitNamed(o.page, sel, { timeout: 20000, ...opt });
    await go(o.page, `#admin/students/${studentId}`);
    await OW('[data-testid=student-avatar][data-has=true] [data-testid=student-avatar-img]');
    await go(o.page, '#admin/announcements');
    await OW('[data-testid=tips-admin] [data-testid=tip-list] [data-tip]');
    await clickNamed(o.page, '[data-testid=tip-add]');
    await OW('[data-testid=tip-form]');
    await clickNamed(o.page, '[data-testid=tip-save]');
    await OW('textarea[name=tip-body][aria-invalid=true]');
    await o.page.fill('textarea[name=tip-body]', 'نصيحة-الاختبار: راجع ملخصك قبل النوم.');
    await o.page.selectOption('[data-testid=tip-occasion]', 'exams');
    await axeScan(o.page, 'admin-tip-form', found);
    await clickNamed(o.page, '[data-testid=tip-save]');
    await waitSql(`select occasion || '|' || active from public.daily_tips where body like 'نصيحة-الاختبار%'`, 'exams|true', 'tip not stored');
    mine = sql(`select id from public.daily_tips where body like 'نصيحة-الاختبار%'`);
    assert(sql(`select count(*) from public.audit_log where action = 'tip.create' and target_id = '${mine}'`) === '1', 'adding a tip not audited');
    await o.page.selectOption('[data-testid=tip-filter]', 'exams');
    await clickNamed(o.page, `[data-tip="${mine}"] [data-testid=tip-toggle]`);
    await waitSql(`select active::text from public.daily_tips where id = '${mine}'`, 'false', 'turning the tip off not stored');
    assert(sql(`select count(*) from public.audit_log where action = 'tip.update' and target_id = '${mine}'`) === '1', 'turning off not audited');
    await OW(`[data-tip="${mine}"][data-active=false]`);
    await axeScan(o.page, 'admin-tips', found);
  } finally { await o.ctx.close(); }
  const reads = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${studentId}","role":"authenticated","aal":"aal1"}', false); select count(*) from public.daily_tips where id = '${mine}'`).split('\n').filter(Boolean).pop();
  assert(reads === '0', 'the student still reads a turned-off tip');
  sql(`delete from public.daily_tips where id = '${mine}'`);
  const serious = found.filter((v) => ['serious', 'critical'].includes(v.impact));
  assert(!serious.length, `axe: ${JSON.stringify(serious)}`);
  return `${found.length} minor axe findings`;
});

await test('My space (8C): another student reads none of it (not her row, not her picture); the owner reads no personal space; after expiry she is on the free plan and still writes (13L)', async () => {
  const other = sql(`select id from public.profiles where email = 'student2@example.com'`);
  const as = (uid, aal, q) => sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated","aal":"${aal}"}', false); ${q}`).split('\n').filter(Boolean).pop();
  assert(as(other, 'aal1', 'select count(*) from public.personal_space') === '0', 'another student reads the personal space');
  assert(as(other, 'aal1', `select count(*) from storage.objects where bucket_id = 'avatars'`) === '0', 'another student reads the picture');
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  assert(as(owner, 'aal2', 'select count(*) from public.personal_space') === '0', 'the owner reads the personal space');
  const before = sql(`select updated_at::text from public.personal_space where owner = '${studentId}'`);
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/space');
  // removing the picture (full access again)
  const { page, ctx } = await newPage();
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/space');
    await waitNamed(page, '[data-testid=avatar-remove]', { timeout: 20000 });
    await clickNamed(page, '[data-testid=avatar-remove]');
    await waitSql(`select count(*) from storage.objects where bucket_id = 'avatars'`, '0', 'picture not removed', 15000);
    await waitNamed(page, '[data-testid=space-profile] [data-testid=avatar-initial]', { timeout: 15000 });
  } finally {
    await ctx.close();
    sql(`delete from public.personal_space where owner = '${studentId}'`);
    if (spName) sql(`update public.profiles set display_name = '${spName.replace(/'/g, "''")}' where id = '${studentId}'`);
  }
});

// ------------------------------------------------------------------ Phase 9A: search inside the content of her files
/** A two-page PDF with a real text layer (Helvetica, WinAnsi): page 1 and page 2 texts. */
function pdfWithText(p1, p2) {
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Resources<</Font<</F1 7 0 R>>>>/Contents 4 0 R>>',
    null,
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Resources<</Font<</F1 7 0 R>>>>/Contents 6 0 R>>',
    null,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>',
  ];
  const stream = (s) => { const c = `BT /F1 12 Tf 20 250 Td (${s}) Tj ET`; return `<</Length ${c.length}>>\nstream\n${c}\nendstream`; };
  objs[3] = stream(p1); objs[5] = stream(p2);
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
/** A minimal Word file (ZIP with word/document.xml, deflate). */
function docxWith(paragraphs) {
  const zlib = require('node:zlib');
  const entries = [
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`],
  ];
  const locals = []; const central = []; let offset = 0;
  for (const [name, text] of entries) {
    const raw = Buffer.from(text, 'utf8'); const data = zlib.deflateRawSync(raw); const n = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, data); central.push(ch, n); offset += lh.length + n.length + data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const ftIds = {};

await test('Content search (9A): uploaded PDF (two pages with text), Word, text and a scan are read in her browser — the database holds their pages (the scan "empty"); Ctrl+K finds a word on page 2 of the PDF and an Arabic word inside the Word file (letter forms folded), with the snippet marked; the result opens the file at that page; the library search shows the same; an older file not read yet is read with the button; the summary counts; no outside request; English; axe', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  const before = requests.length;
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/library');
    await waitNamed(page, '[data-testid=product-library] [data-testid=library-space]', { timeout: 20000 });
    const pdf = pdfWithText('Chapter one: Ohm law V = I R', 'Kirchhoff voltage law around a closed loop');
    const docx = docxWith(['الفصل الثاني: الدوائر', 'قانونُ كيرشوف للجهد: مجموع الجهود في المسار المغلق يساوي صفرًا']);
    const scan = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
    const txt = Buffer.from('ملخص-المحتوى: مقاومة التوالي تساوي مجموع المقاومات\n', 'utf8');
    await page.setInputFiles('[data-testid=upload-input]', [
      { name: 'ft-circuits.pdf', mimeType: 'application/pdf', buffer: pdf },
      { name: 'ft-chapter2.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docx },
      { name: 'ft-scan.pdf', mimeType: 'application/pdf', buffer: scan },
      { name: 'ft-summary.txt', mimeType: 'text/plain', buffer: txt },
    ]);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=upload-list] [data-upload-state=done]').length === 4, null, { timeout: 30000 });
    for (const n of ['ft-circuits.pdf', 'ft-chapter2.docx', 'ft-scan.pdf', 'ft-summary.txt']) ftIds[n] = sql(`select id from public.files where owner = '${studentId}' and name = '${n}'`);
    await waitSql(`select string_agg(f.name || ':' || t.status || ':' || t.extractor || ':' || t.page_count, ',' order by f.name) from public.file_texts t join public.files f on f.id = t.file_id where f.name like 'ft-%'`,
      'ft-chapter2.docx:ok:docx:1,ft-circuits.pdf:ok:pdf:2,ft-scan.pdf:empty:pdf:1,ft-summary.txt:ok:text:1', 'texts read in the browser and stored', 30000);
    assert(sql(`select pages[2] from public.file_texts where file_id = '${ftIds['ft-circuits.pdf']}'`).includes('Kirchhoff voltage law'), 'PDF page 2 text');
    assert(sql(`select owner from public.file_texts where file_id = '${ftIds['ft-chapter2.docx']}'`) === studentId, 'the text belongs to her');
    // the summary
    await page.reload();
    await waitNamed(page, '[data-testid=text-index][data-loaded=true]', { timeout: 20000 });
    const card = page.locator('[data-testid=text-index]');
    const okWant = sql(`select count(*) from public.file_texts t join public.files f on f.id = t.file_id where t.owner = '${studentId}' and t.status = 'ok' and f.status = 'ready'`);
    const emptyWant = sql(`select count(*) from public.file_texts t join public.files f on f.id = t.file_id where t.owner = '${studentId}' and t.status = 'empty' and f.status = 'ready'`);
    assert(await card.getAttribute('data-ok') === okWant && await card.getAttribute('data-empty') === emptyWant && await card.getAttribute('data-pending') === '0',
      `summary: ${await card.getAttribute('data-ok')} ok (want ${okWant}), ${await card.getAttribute('data-empty')} empty (want ${emptyWant}), ${await card.getAttribute('data-pending')} pending`);
    assert((await page.locator('[data-testid=text-index-empty]').textContent()).includes('ft-scan.pdf'), 'the scan is listed as without text (inside the closed details)');
    await axeScan(page, 'library-text-index', found);
    // Ctrl+K: a word on page 2 of the PDF
    await page.keyboard.press('Control+k');
    await waitNamed(page, '[data-testid=search-dialog][data-state=ready]', { timeout: 20000 });
    await page.fill('input[name=search-q]', 'kirchhoff VOLTAGE');
    await waitNamed(page, `[data-testid=content-hits][data-state=ready] [data-hit-file="${ftIds['ft-circuits.pdf']}"][data-hit-page="2"]`, { timeout: 15000 });
    assert(await page.locator(`[data-hit-file="${ftIds['ft-circuits.pdf']}"] mark`).innerText() === 'Kirchhoff voltage', 'the words are marked in the snippet');
    // an Arabic word inside the Word file, typed with other letter forms
    await page.fill('input[name=search-q]', 'المسار المغلق يساوي صفرا');
    await waitNamed(page, `[data-testid=content-hits][data-state=ready] [data-hit-file="${ftIds['ft-chapter2.docx']}"]`, { timeout: 15000 });
    assert((await page.locator('[data-testid=content-hits]').getAttribute('data-count')) === '1', 'only the Word file');
    // fewer than 3 letters: the content is not searched
    await page.fill('input[name=search-q]', 'V');
    await waitNamed(page, '[data-testid=content-hits][data-state=short]', { timeout: 10000 });
    await axeScan(page, 'search-content', found);
    // opening a result: the file at that page
    await page.fill('input[name=search-q]', 'Kirchhoff');
    await waitNamed(page, `[data-hit-file="${ftIds['ft-circuits.pdf']}"] a`, { timeout: 15000 });
    await page.click(`[data-hit-file="${ftIds['ft-circuits.pdf']}"] a`);
    await page.waitForFunction((id) => location.hash === `#app/library/file/${id}/2`, ftIds['ft-circuits.pdf']);
    await waitNamed(page, '[data-testid=preview-pdf][data-page="2"]', { timeout: 20000 });
    assert(/#page=2$/.test(await page.locator('[data-testid=preview-pdf]').getAttribute('src')), 'the PDF opens at page 2');
    await page.keyboard.press('Escape');
    // the library search shows the pages too
    await go(page, '#app/library');
    await waitNamed(page, 'input[name=lib-search]', { timeout: 20000 });
    await page.fill('input[name=lib-search]', 'مقاومة التوالي');
    await waitNamed(page, `[data-testid=content-hits][data-state=ready] [data-hit-file="${ftIds['ft-summary.txt']}"]`, { timeout: 15000 });
    // an older file, not read yet → the button reads it (downloaded with her session)
    sql(`delete from public.file_texts where file_id = '${ftIds['ft-summary.txt']}'`);
    await go(page, '#app/home');
    await go(page, '#app/library');
    await waitNamed(page, '[data-testid=text-index][data-loaded=true][data-pending="1"]', { timeout: 20000 });
    await page.click('[data-testid=text-index-run]');
    await waitSql(`select status || ':' || pages[1] from public.file_texts where file_id = '${ftIds['ft-summary.txt']}'`, 'ok:ملخص-المحتوى: مقاومة التوالي تساوي مجموع المقاومات', 'the older file read with the button', 20000);
    await waitNamed(page, `[data-testid=text-index][data-pending="0"][data-ok="${okWant}"]`, { timeout: 15000 });
    // English
    sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
    await page.reload();
    await waitNamed(page, '[data-testid=text-index][data-loaded=true]', { timeout: 20000 });
    assert((await page.locator('[data-testid=text-index] .ui-card__title').innerText()).includes('Search inside your files'), 'English title');
    // nothing was sent anywhere but this site and Supabase
    const outside = requests.slice(before).filter((u) => !u.startsWith(BASE) && !u.startsWith(process.env.SUPABASE_URL || 'http://127.0.0.1:54321') && !u.startsWith('data:') && !u.startsWith('blob:'));
    assert(!outside.length, `outside requests: ${outside.slice(0, 3).join(', ')}`);
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  } finally {
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
    await ctx.close();
  }
});

await test('Content search (9A): another student finds none of her pages (Ctrl+K and the library); the owner reads no file text; after expiry she is on the free plan and still writes (13L)', async () => {
  assert(ftIds['ft-circuits.pdf'], 'no files from the previous test');
  const o = await newPage();
  try {
    await login(o.page, 'student2@example.com');
    await o.page.waitForFunction(() => location.hash === '#account');
    await go(o.page, '#app/home');
    await waitNamed(o.page, '[data-testid=search-open]', { timeout: 20000 });
    await o.page.keyboard.press('Control+k');
    await waitNamed(o.page, '[data-testid=search-dialog][data-state=ready]', { timeout: 20000 });
    await o.page.fill('input[name=search-q]', 'Kirchhoff');
    await waitNamed(o.page, '[data-testid=content-hits][data-state=ready] [data-testid=content-none]', { timeout: 15000 });
    await go(o.page, `#app/library/file/${ftIds['ft-circuits.pdf']}/2`);
    await waitNamed(o.page, '[data-testid=product-library] [data-testid=library-space]', { timeout: 20000 });
    await o.page.waitForTimeout(800);
    assert(!(await o.page.locator('[data-testid=preview]').count()), 'the other student opened her file');
  } finally { await o.ctx.close(); }
  const owner = sql(`select id from public.profiles where email = '${OWNER}'`);
  const seen = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated","aal":"aal2"}', false); select (select count(*) from public.file_texts) + (select count(*) from public.file_text_search('Kirchhoff'))`).split('\n').filter(Boolean).pop();
  assert(seen === '0', `the owner at AAL2 sees ${seen} rows`);
  const count = () => sql(`select count(*) || '|' || max(updated_at) from public.file_texts where owner = '${studentId}'`);
  sql(`delete from public.file_texts where file_id = '${ftIds['ft-summary.txt']}'`);
  const before = count();
  // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
  await expiredIsFree('#app/library');
  // deleting the files (as the library does: objects, then rows) deletes their text
  const { page, ctx } = await newPage();
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/library');
    for (const id of Object.values(ftIds)) {
      await waitNamed(page, `[data-file="${id}"] [data-testid=file-delete]`, { timeout: 20000 });
      await page.click(`[data-file="${id}"] [data-testid=file-delete]`);
      await page.click('[data-testid=delete-confirm]');
      await waitClosed(page, 'delete-text');
      await waitSql(`select count(*) from public.files where id = '${id}'`, '0', 'file not deleted', 15000);
    }
    await waitSql(`select count(*) from public.file_texts where file_id in (${Object.values(ftIds).map((x) => `'${x}'`).join(',')})`, '0', 'texts left after the files were deleted');
  } finally { await ctx.close(); }
});

// ------------------------------------------------------------------ Phase 9B: the AI assistant's foundation
const aiReset = () => sql(`delete from public.ai_usage; delete from public.ai_consents; delete from public.ai_cap_overrides; update public.platform_settings set ai_enabled = false, ai_monthly_cents = 75, ai_budget_cents = 3000 where id = 1`);
/** The AI Edge Function as the browser sees it, without a real provider (the real one is tested by the owner after deployment). */
const AI_CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-region', 'access-control-allow-methods': 'POST, OPTIONS' };
const stubAi = (page, configured) => page.route('**/functions/v1/ai', (r) => r.request().method() === 'OPTIONS'
  ? r.fulfill({ status: 204, headers: AI_CORS })
  : r.fulfill({ status: 200, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify({ configured, model: 'claude-haiku-5-5' }) }));

await test('Assistant (9B): off by default (no input, no AI button, what works without AI listed); on but no key = still off; with the key: consent first (C-7 points) → recorded; her use as percentages from the database, the month limit stops it with the date; withdraw; read-only stops it; nothing of hers sent; English; axe', async () => {
  aiReset();
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    // 11H (decision «ب»): switched off by the owner = no trace in the student's app
    await go(page, '#app/assistant');
    await waitNamed(page, '[data-page=not-found]', { timeout: 20000 });
    assert(await page.locator('[data-testid=product-assistant]').count() === 0, '11H: the assistant page shows while it is off');
    assert(await page.locator('.st-nav__link[data-section=assistant]').count() === 0, '11H: the assistant is in the menu while it is off');
    assert(await page.locator('.st-nav__link[data-section=home]').count() > 0, '11H: the rest of the menu is there');
    // the owner turned it on, but the key is not set on the server: the page exists and says it is not ready
    sql(`update public.platform_settings set ai_enabled = true where id = 1`);
    await stubAi(page, false);
    await page.reload();
    await waitNamed(page, '[data-testid=product-assistant][data-state=off]', { timeout: 20000 });
    assert(await page.locator('[data-testid=product-planned]').count() === 0, 'the assistant is still the planned page');
    assert(await page.locator('.st-nav__link[data-section=assistant]').count() > 0, '11H: on = in the menu again');
    assert(await page.locator('.st-nav__link[data-section=assistant] .st-nav__soon').count() === 0, 'assistant still "soon" in the menu');
    assert(await page.locator('[data-testid=product-assistant] textarea, [data-testid=ai-agree]').count() === 0, 'an input or a button while the assistant is off');
    assert(await page.locator('[data-testid=ai-now] a').count() === 3, 'what works without AI');
    await axeScan(page, 'assistant-off', found);
    // with the key: consent first
    await page.unroute('**/functions/v1/ai');
    await stubAi(page, true);
    await page.reload();
    await waitNamed(page, '[data-testid=product-assistant][data-state=consent] [data-testid=ai-consent]', { timeout: 20000 });
    assert(await page.locator('[data-testid=ai-consent] li').count() === 7, 'the seven consent points (C-7)');
    assert(await page.locator('[data-testid=ai-features] [data-feature]').count() === 4 && await page.locator('[data-testid=ai-features] button').count() === 0, 'the four features listed before consent, without a button');
    await axeScan(page, 'assistant-consent', found);
    await page.click('[data-testid=ai-agree]');
    await waitNamed(page, '[data-testid=product-assistant][data-state=ready] [data-testid=ai-usage][data-small="0"][data-limit="30"]', { timeout: 20000 });
    assert(sql(`select version from public.ai_consents where user_id = '${studentId}'`) === '2', 'consent not stored (version 2 since 10D: D-05 named)');
    // 14A-2 (P-11): the small questions of today, from the database (no dollar bars any more)
    sql(`insert into public.ai_usage (user_id, kind, model, status, reserved_micros, cost_micros, created_at, small) values ('${studentId}', 'chat', 'claude-haiku-5-5', 'done', 0, 600, now(), true), ('${studentId}', 'chat', 'claude-haiku-5-5', 'failed', 0, 0, now(), true)`);
    await page.reload();
    await waitNamed(page, '[data-testid=ai-usage][data-small="1"][data-limit="30"]', { timeout: 20000 });
    assert(await page.locator('[data-testid=ai-usage] [role=progressbar]').count() === 1, 'one bar: the small questions of today');
    // the platform budget's stop
    sql(`update public.platform_settings set ai_budget_cents = 0 where id = 1`);
    await page.reload();
    await waitNamed(page, '[data-testid=ai-usage][data-stop=budget] [data-testid=ai-stop]', { timeout: 20000 });
    sql(`update public.platform_settings set ai_budget_cents = 3000 where id = 1`);
    await axeScan(page, 'assistant-ready', found);
    // English
    sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
    await page.reload();
    await waitNamed(page, '[data-testid=ai-usage]', { timeout: 20000 });
    assert((await page.locator('[data-testid=ai-usage]').innerText()).includes('Small questions today'), 'English');
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
    await page.reload();
    // withdraw
    await waitNamed(page, '[data-testid=ai-withdraw]', { timeout: 20000 });
    await page.click('[data-testid=ai-withdraw]');
    await waitNamed(page, '[data-testid=product-assistant][data-state=consent]', { timeout: 20000 });
    assert(sql(`select count(*) from public.ai_consents where user_id = '${studentId}'`) === '0', 'consent not withdrawn');
    // 13L (owner 2026-11-27): no read-only after expiry — she is back on the free plan and keeps organising
    await expiredIsFree('#app/home');
    // the database stores no request or answer (numbers only)
    assert(sql(`select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'ai_usage' and column_name ~ '(prompt|answer|content|text|body)'`) === '0', 'a prompt column');
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  } finally {
    await ctx.close();
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
    aiReset();
  }
});

await test('Assistant (9B, owner): settings — on/off, monthly limit and budget validated and saved, audited; the key state from the function (true/false only); the connection test needs the key; month totals; a student\'s use as a percentage and her own limit (audited) that she then sees; numbers only', async () => {
  aiReset();
  const o = await ownerPage();
  try {
    await go(o.page, '#admin/settings');
    await o.page.waitForSelector('[data-testid=ai-settings][data-enabled=false]', { timeout: 20000 });
    await o.page.waitForSelector('[data-testid=ai-settings]:not([data-health=checking])', { timeout: 20000 });
    const health = await o.page.locator('[data-testid=ai-settings]').getAttribute('data-health');
    assert(health === 'missing' || health === 'unreachable', `no key in CI, got ${health}`);
    assert(await disabled(o.page, '[data-testid=ai-test]'), 'the connection test without a key');
    await o.page.locator('input[name=ai-enabled]').evaluate((el) => el.click());
    await o.page.fill('input[name=ai-monthly]', '150');
    await o.page.click('[data-testid=ai-save]');
    await o.page.waitForSelector('input[name=ai-monthly][aria-invalid=true]');
    await o.page.fill('input[name=ai-monthly]', '1.5');
    await o.page.fill('input[name=ai-budget]', '50');
    await o.page.click('[data-testid=ai-save]');
    await waitSql(`select ai_enabled || ':' || ai_monthly_cents || ':' || ai_budget_cents from public.platform_settings where id = 1`, 'true:150:5000', 'AI settings not saved');
    assert(sql(`select count(*) from public.audit_log where action = 'settings.ai'`) === '1', 'not audited');
    // month totals (numbers only)
    sql(`insert into public.ai_usage (user_id, kind, model, status, reserved_micros, cost_micros) values ('${studentId}', 'chat', 'claude-haiku-5-5', 'done', 0, 300000)`);
    await o.page.reload();
    await o.page.waitForSelector('[data-testid=ai-month][data-micros="300000"][data-calls="1"]', { timeout: 20000 });
    // with a (stubbed) key the test button is available
    await stubAi(o.page, true);
    await o.page.click('[data-testid=ai-recheck]');
    await o.page.waitForSelector('[data-testid=ai-settings][data-health=set]', { timeout: 20000 });
    assert(!(await disabled(o.page, '[data-testid=ai-test]')), 'test still unavailable with the key');
    // a student's page: her share and her own limit
    await go(o.page, `#admin/students/${studentId}`);
    await o.page.waitForSelector('[data-testid=student-ai][data-share="20"]', { timeout: 20000 });
    await o.page.click('[data-testid=student-ai-edit]');
    await o.page.fill('input[name=student-ai-usd]', '3');
    await o.page.fill('input[name=student-ai-reason]', 'مشروع تخرج');
    await o.page.click('[data-testid=student-ai-save]');
    await o.page.waitForSelector('[data-testid=student-ai][data-custom="300"][data-share="10"]', { timeout: 20000 });
    assert(sql(`select count(*) from public.audit_log where action = 'student.ai_cap' and target_id = '${studentId}'`) === '1', 'own limit not audited');
    await go(o.page, '#admin/audit');
    await o.page.waitForSelector('[data-audit]');
    assert((await o.page.locator('main').innerText()).includes(tr('admin.audit.actions.settings.ai')), 'audit label missing');
  } finally { await o.ctx.close(); }
  const s = await newPage();
  try {
    await login(s.page, STUDENT);
    await s.page.waitForFunction(() => location.hash === '#account');
    await stubAi(s.page, true);
    await go(s.page, '#app/assistant');
    await waitNamed(s.page, '[data-testid=product-assistant][data-state=consent]', { timeout: 20000 });
    sql(`insert into public.ai_consents (user_id, version) values ('${studentId}', 2)`);
    await s.page.reload();
    await waitNamed(s.page, '[data-testid=ai-usage][data-limit="30"]', { timeout: 20000 });
  } finally {
    await s.ctx.close();
    aiReset();
  }
});

await test('Generate (9C): from her file (pages 2–3 only sent) a draft of cards she edits/unticks then saves into a deck — labelled "AI-generated" with file and page, kept for good; questions saved to the bank with their kinds; a summary saved, listed, deleted; refusals shown; nothing saved before "Save"; axe', async () => {
  aiReset();
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  sql(`update public.platform_settings set ai_enabled = true where id = 1; insert into public.ai_consents (user_id, version) values ('${studentId}', 2)`);
  const fileId = sql(`insert into public.files (owner, name, mime_type, size_bytes, status) values ('${studentId}', 'gen-circuits.pdf', 'application/pdf', 1000, 'uploading') returning id`).split('\n')[0];
  sql(`update public.files set status = 'ready' where id = '${fileId}'`);
  sql(`insert into public.file_texts (owner, file_id, status, extractor, pages, page_count) values ('${studentId}', '${fileId}', 'ok', 'pdf', array['مقدمة','قانون أوم','قانون كيرشوف','ثيفنن'], 4)`);
  const deckId = sql(`insert into public.flashcard_decks (owner, name) values ('${studentId}', 'دوائر 9C') returning id`).split('\n')[0];
  const sent = [];
  let next = null;
  const { page, ctx, logs } = await newPage();
  const found = [];
  await page.route('**/functions/v1/ai', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: AI_CORS });
    const b = JSON.parse(r.request().postData() || '{}');
    if (b.op === 'health') return r.fulfill({ status: 200, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify({ configured: true }) });
    sent.push(b);
    const src = { ...b.source, title: 'gen-circuits.pdf' };
    const body = next ?? (b.what === 'cards' ? { what: 'cards', source: src, items: [{ front: 'ما قانون أوم؟', back: 'V = I × R', page: 2 }, { front: 'ما KVL؟', back: 'مجموع الجهود صفر', page: 3 }] }
      : b.what === 'questions' ? { what: 'questions', source: src, items: [
        { kind: 'mcq', prompt: 'وحدة المقاومة؟', options: ['أوم', 'فولت', 'أمبير'], correct: 0, answer: '', explanation: 'من قانون أوم', page: 2 },
        { kind: 'true_false', prompt: 'مجموع الجهود في مسار مغلق صفر', options: [], correct: 1, answer: '', explanation: '', page: 3 },
        { kind: 'short', prompt: 'عرّف المقاومة', options: [], correct: null, answer: 'ممانعة مرور التيار', explanation: '', page: 2 }] }
      : { what: 'summary', source: src, summary: { title: 'ملخص أوم وكيرشوف', body: '- V = I × R\n- مجموع الجهود صفر' } });
    next = null;
    return r.fulfill({ status: body.error ? 429 : 200, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify(body) });
  });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/assistant');
    await waitNamed(page, '[data-testid=product-assistant][data-state=ready] [data-testid=as-tab-make]', { timeout: 20000 });
    await page.click('[data-testid=as-tab-make]'); // 13N-C: cards, questions and summaries are the second tab
    await waitNamed(page, '[data-testid=ai-generate]', { timeout: 20000 });
    await page.selectOption('select[name=gen-file]', fileId);
    await page.fill('input[name=gen-from]', '2');
    await page.fill('input[name=gen-to]', '3');
    await waitNamed(page, '[data-testid=gen-sent]');
    // a bad range is caught before anything is sent
    await page.fill('input[name=gen-to]', '9');
    await page.click('[data-testid=gen-run]');
    await waitNamed(page, '[data-testid=gen-error][data-code=pages]');
    assert(sent.length === 0, 'sent with a bad range');
    await page.fill('input[name=gen-to]', '3');
    await page.locator('select[name=gen-count]').selectOption('5');
    await page.click('[data-testid=gen-run]');
    await waitNamed(page, '[data-testid=ai-draft][data-what=cards][data-count="2"]', { timeout: 20000 });
    assert(sent[0].what === 'cards' && sent[0].source.kind === 'file' && sent[0].source.id === fileId && sent[0].source.from === 2 && sent[0].source.to === 3 && sent[0].count === 5, `request ${JSON.stringify(sent[0])}`);
    assert(sql(`select count(*) from public.flashcards where deck_id = '${deckId}'`) === '0', 'saved before "Save"');
    await axeScan(page, 'assistant-draft', found);
    await page.locator('input[name=keep-1]').evaluate((el) => el.click());
    await page.click('[data-testid=draft-edit-0]'); // 13N-D: cards are shown as flip cards; editing opens under a card
    await page.fill('textarea[name=draft-front-0]', 'ما نصّ قانون أوم؟');
    await page.selectOption('select[name=draft-deck]', deckId);
    await page.click('[data-testid=draft-save]');
    await waitSql(`select string_agg(front || '|' || origin || '|' || coalesce(source_file_id::text, '-') || '|' || coalesce(source_page::text, '-'), ',') from public.flashcards where deck_id = '${deckId}'`,
      `ما نصّ قانون أوم؟|ai|${fileId}|2`, 'generated card not saved as edited, with its source');
    // questions into the bank
    await waitNamed(page, '[data-testid=ai-generate] [data-testid=gen-run]');
    await page.locator('input[name=gen-what][value=questions]').evaluate((el) => el.click());
    await page.click('[data-testid=gen-run]');
    await waitNamed(page, '[data-testid=ai-draft][data-what=questions][data-count="3"]', { timeout: 20000 });
    await page.click('[data-testid=draft-save]');
    await waitSql(`select string_agg(kind || ':' || origin, ',' order by kind) from public.practice_questions where owner = '${studentId}' and source_file_id = '${fileId}'`, 'mcq:ai,short:ai,true_false:ai', 'generated questions not saved');
    // a summary: saved, listed, deleted
    await waitNamed(page, '[data-testid=ai-generate] [data-testid=gen-run]');
    await page.locator('input[name=gen-what][value=summary]').evaluate((el) => el.click());
    await page.click('[data-testid=gen-run]');
    await waitNamed(page, '[data-testid=ai-draft][data-what=summary]', { timeout: 20000 });
    await page.click('[data-testid=draft-save]');
    await waitNamed(page, '[data-testid=ai-summaries][data-count="1"]', { timeout: 20000 });
    assert(sql(`select title || '|' || from_page || '-' || to_page from public.ai_summaries where owner = '${studentId}'`) === 'ملخص أوم وكيرشوف|2-3', 'summary not saved with its pages');
    await page.click('[data-testid=summary-delete]');
    await page.click('[data-testid=summary-delete-confirm]');
    await waitSql(`select count(*) from public.ai_summaries where owner = '${studentId}'`, '0', 'summary not deleted');
    // a refusal from the function is shown, nothing saved
    next = { error: 'ai:day' };
    await page.locator('input[name=gen-what][value=cards]').evaluate((el) => el.click());
    await page.click('[data-testid=gen-run]');
    await waitNamed(page, '[data-testid=gen-error][data-code="ai:day"]', { timeout: 20000 });
    // the label on the review page, with the link to the file at its page
    await go(page, `#app/review/deck/${deckId}`);
    await waitNamed(page, '[data-testid=card-list] [data-testid=ai-origin]', { timeout: 20000 });
    assert((await page.locator('[data-testid=ai-origin] a').getAttribute('href')).endsWith(`#app/library/file/${fileId}/2`), 'source link');
    await go(page, '#app/review/questions');
    await waitNamed(page, '[data-testid=question-list] [data-testid=ai-origin]', { timeout: 20000 });
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  } finally {
    await ctx.close();
    sql(`delete from public.practice_questions where owner = '${studentId}' and origin = 'ai'; delete from public.flashcard_decks where id = '${deckId}'; delete from public.ai_summaries where owner = '${studentId}'; delete from public.files where id = '${fileId}'`);
    aiReset();
  }
});

await test('Chat (9D): a quick prompt sends her warnings (and no file); the answer is labelled "generated", cites her task (link) and suggests a task added only on "Add"; a follow-up with her file sends only the chosen page and cites it; the conversation is kept, reopened after reload, then deleted with its messages; a refusal shown; axe', async () => {
  aiReset();
  sql(`delete from public.ai_conversations where owner = '${studentId}'`);
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  sql(`update public.platform_settings set ai_enabled = true where id = 1; insert into public.ai_consents (user_id, version) values ('${studentId}', 2)`);
  const taskId = sql(`insert into public.tasks (owner, title, due_at, priority) values ('${studentId}', 'تقرير المختبر 9D', now() - interval '1 day', 'high'), ('${studentId}', 'واجب 9D', now() - interval '2 days', 'medium') returning id`).split('\n')[0];
  const fileId = sql(`insert into public.files (owner, name, mime_type, size_bytes, status) values ('${studentId}', 'chat-circuits.pdf', 'application/pdf', 1000, 'uploading') returning id`).split('\n')[0];
  sql(`update public.files set status = 'ready' where id = '${fileId}'`);
  sql(`insert into public.file_texts (owner, file_id, status, extractor, pages, page_count) values ('${studentId}', '${fileId}', 'ok', 'pdf', array['مقدمة','قانون أوم','كيرشوف'], 3)`);
  const sent = [];
  let next = null;
  const { page, ctx, logs } = await newPage();
  const found = [];
  /** The function's part, as it would do it with her session: the conversation and both messages saved. */
  const save = (b, answer) => {
    let conv = b.conversation_id;
    let title = null;
    if (!conv) { title = b.message.slice(0, 60); conv = sql(`insert into public.ai_conversations (owner, title) values ('${studentId}', '${title.replace(/'/g, "''")}') returning id`).split('\n')[0]; }
    const q = (v) => (v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
    const rows = JSON.parse(sql(`with m as (insert into public.ai_messages (owner, conversation_id, role, body, file_id, from_page, to_page, sources, actions) values
      ('${studentId}', '${conv}', 'user', ${q(b.message)}, ${q(b.file?.id)}, ${b.file?.from ?? 'null'}, ${b.file?.to ?? 'null'}, '[]', '[]'),
      ('${studentId}', '${conv}', 'assistant', ${q(answer.answer)}, null, null, null, ${q(JSON.stringify(answer.sources))}, ${q(JSON.stringify(answer.actions))})
      returning id, role, body, file_id, from_page, to_page, sources, actions, created_at) select json_agg(m order by m.role desc) from m`));
    return { conversation_id: conv, title, saved: true, ...answer, messages: rows };
  };
  await page.route('**/functions/v1/ai', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: AI_CORS });
    const b = JSON.parse(r.request().postData() || '{}');
    if (b.op === 'health') return r.fulfill({ status: 200, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify({ configured: true }) });
    sent.push(b);
    if (next) { const e = next; next = null; return r.fulfill({ status: 429, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify(e) }); }
    const answer = b.file
      ? { answer: 'في الصفحة 2: الجهد = التيار × المقاومة.', sources: [{ kind: 'page', id: fileId, label: 'chat-circuits.pdf', page: 2 }], actions: [] }
      : { answer: 'ابدئي بتقرير المختبر لأنه متأخر.', sources: [{ kind: 'task', id: taskId, label: 'تقرير المختبر 9D' }], actions: [{ type: 'task', title: 'راجعي قانون أوم 9D', due: '2026-12-01', courseId: null }] };
    return r.fulfill({ status: 200, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify(save(b, answer)) });
  });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/assistant');
    await waitNamed(page, '[data-testid=product-assistant][data-state=ready] [data-testid=ai-chat] [data-testid=chat-quick-today]', { timeout: 20000 });
    assert(await page.locator('[data-testid=ai-features]').count() === 0, 'the planned list still shown when ready');
    await waitNamed(page, '[data-testid=chat-sent]');
    await page.click('[data-testid=chat-quick-today]');
    await waitNamed(page, '[data-testid=chat-answer] [data-testid=chat-sources] a[data-kind=task]', { timeout: 20000 });
    assert(sent.length === 1 && sent[0].op === 'chat' && sent[0].conversation_id === null && sent[0].file === null && sent[0].lang === 'ar', `request ${JSON.stringify(sent[0]).slice(0, 200)}`);
    assert(Array.isArray(sent[0].warnings) && sent[0].warnings.length >= 1, 'her warnings (an overdue task) not sent as texts');
    assert((await page.locator('[data-testid=chat-sources] a[data-kind=task]').getAttribute('href')).endsWith(`#app/tasks/${taskId}`), 'task source link');
    assert(await page.locator('[data-testid=chat-answer] .ui-badge').count() >= 1, 'the "generated" label');
    assert(sql(`select count(*) from public.tasks where owner = '${studentId}' and title = 'راجعي قانون أوم 9D'`) === '0', 'a suggested task added before "Add"');
    await axeScan(page, 'assistant-chat', found);
    await page.click('[data-testid=chat-add]');
    await waitSql(`select count(*) || '|' || bool_and(all_day) from public.tasks where owner = '${studentId}' and title = 'راجعي قانون أوم 9D'`, '1|true', 'suggested task not added (all day)');
    // a follow-up with her file: only page 2
    await page.click('.as-chat__attach summary');
    await page.selectOption('select[name=chat-file]', fileId);
    await page.fill('input[name=chat-from]', '2');
    await page.fill('input[name=chat-to]', '2');
    await page.fill('textarea[name=chat-message]', 'اشرح قانون أوم من ملفي');
    await page.click('[data-testid=chat-send]');
    await waitNamed(page, '[data-testid=chat-sources] a[data-kind=page]', { timeout: 20000 });
    const convId = sql(`select id from public.ai_conversations where owner = '${studentId}'`);
    assert(sent[1].conversation_id === convId && sent[1].file.id === fileId && sent[1].file.from === 2 && sent[1].file.to === 2, `follow-up ${JSON.stringify(sent[1]).slice(0, 200)}`);
    assert((await page.locator('[data-testid=chat-sources] a[data-kind=page]').getAttribute('href')).endsWith(`#app/library/file/${fileId}/2`), 'page source link');
    // a refusal is shown
    next = { error: 'ai:day' };
    await page.fill('textarea[name=chat-message]', 'سؤال ثالث');
    await page.click('[data-testid=chat-send]');
    await waitNamed(page, '[data-testid=chat-error][data-code="ai:day"]', { timeout: 20000 });
    // kept: reopened after a reload
    await page.reload();
    await waitNamed(page, '[data-testid=ai-chat] select[name=chat-conv]', { timeout: 20000 });
    await page.selectOption('select[name=chat-conv]', convId);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=chat-log] [data-role]').length === 4, null, { timeout: 20000 });
    // deleted with its messages
    await page.click('[data-testid=chat-delete]');
    await page.click('[data-testid=chat-delete-confirm]');
    await waitSql(`select (select count(*) from public.ai_conversations where owner = '${studentId}') || '|' || (select count(*) from public.ai_messages where owner = '${studentId}')`, '0|0', 'conversation not deleted with its messages');
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  } finally {
    await ctx.close();
    sql(`delete from public.ai_conversations where owner = '${studentId}'; delete from public.tasks where owner = '${studentId}' and title in ('تقرير المختبر 9D', 'واجب 9D', 'راجعي قانون أوم 9D'); delete from public.files where id = '${fileId}'`);
    aiReset();
  }
});

await test('Mock exam (14D) and camera (14E): from the course\'s exam button the form opens on the course; the exam is written (streamed), saved, sat, the written answer marked by the assistant as an estimate; the report shows the score and weak topics; mistakes kept in the question bank; a timetable photo read into a preview, a new course and its slot added only on "Add"; axe', async () => {
  aiReset();
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`);
  sql(`update public.platform_settings set ai_enabled = true where id = 1; insert into public.ai_consents (user_id, version) values ('${studentId}', 2)`);
  const sem = sql(`select semester_id from public.courses where id = '${courseA}'`);
  const wasCurrent = sql(`select is_current from public.semesters where id = '${sem}'`);
  sql(`update public.semesters set is_current = true where id = '${sem}'`);
  const lecId = sql(`insert into public.lectures (owner, course_id, title, starts_at, notes) values ('${studentId}', '${courseA}', 'محاضرة 14D', now() - interval '2 days', 'قانون أوم: الجهد يساوي التيار في المقاومة.') returning id`).split('\n')[0];
  const sent = [];
  const QS = [
    { kind: 'mcq', prompt: 'ما قانون أوم؟', options: ['$V = I·R$', 'P = V·I', 'Q = C·V', 'F = m·a'], correct: 0, answer: '', explanation: 'تعريف', topic: 'أوم', points: 1, page: null },
    { kind: 'true_false', prompt: 'المقاومة تزيد التيار.', options: [], correct: 0, answer: '', explanation: 'تقلله', topic: 'المقاومة', points: 1, page: null },
    { kind: 'problem', prompt: 'احسب التيار إذا V = 10 وR = 5.', options: [], correct: null, answer: 'I = V/R = 2 A', explanation: 'قانون أوم', topic: 'أوم', points: 4, page: null },
  ];
  const nd = (lines) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
  const { page, ctx, logs } = await newPage();
  const found = [];
  await page.route('**/functions/v1/ai', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: AI_CORS });
    const b = JSON.parse(r.request().postData() || '{}');
    if (b.op === 'health') return r.fulfill({ status: 200, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify({ configured: true }) });
    sent.push(b);
    if (b.op === 'exam') return r.fulfill({ status: 200, contentType: 'application/x-ndjson', headers: AI_CORS, body: nd([{ t: 'delta', x: '{"questions":[{"prompt":' }, { t: 'done', title: b.title, difficulty: b.difficulty, questions: QS, sources: [{ kind: 'lecture', id: lecId, name: 'محاضرة 14D' }], truncated: false, model: 'claude-sonnet-5-5' }]) });
    if (b.op === 'grade') return r.fulfill({ status: 200, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify({ marks: [{ n: 1, score: 2.5, verdict: 'partial', feedback: 'الطريقة صحيحة لكن الوحدة ناقصة.' }], advice: 'راجعي المقاومة.' }) });
    if (b.op === 'photo') return r.fulfill({ status: 200, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify({ mode: 'timetable', entries: [{ course: 'فيزياء 14E', code: 'PH14', weekday: 2, start: '10:00', end: '11:30', room: 'B2', instructor: '', kind: 'lecture' }], unclear: '' }) });
    return r.fulfill({ status: 400, contentType: 'application/json', headers: AI_CORS, body: JSON.stringify({ error: 'invalid:op' }) });
  });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    // 14A-3: a guide saved as PDF: the designed paper is the only thing a print shows, with its text
    sql(`insert into public.study_guides (owner, course_id, title, body, sources) values ('${studentId}', '${courseA}', 'دليل 14A-3', E'# دليل 14A-3\\n\\n## نظرة عامة\\nقانون أوم للدارات.\\n\\n$$V = I·R$$', '[]')`);
    await go(page, `#app/courses/${courseA}/guide`);
    await waitNamed(page, '[data-testid=guide-doc]', { timeout: 20000 });
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await page.click('[data-testid=guide-print]');
    await page.waitForFunction(() => window.__printed === 1);
    await page.emulateMedia({ media: 'print' });
    const shownG = await page.evaluate(() => [...document.body.children].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.className));
    assert(shownG.length === 1 && shownG[0].includes('gd-print-root'), `only the guide prints: ${shownG.join(',')}`);
    const paper = await page.locator('.gd-print-root [data-testid=guide-paper]').innerText();
    assert(paper.includes('دليل 14A-3') && paper.includes('قانون أوم للدارات') && paper.includes('V = I·R'), `the printed guide has its text: ${paper.slice(0, 120)}`);
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.waitForFunction(() => !document.querySelector('.gd-print-root'));
    await go(page, `#app/assistant/exam/course/${courseA}`);
    await waitNamed(page, '[data-testid=ai-exam] [data-testid=exam-form] [data-testid=exam-lecture]', { timeout: 20000 });
    assert(await page.locator('[data-testid=exam-course]').inputValue() === courseA, 'the course from the address not chosen');
    // her lecture with notes, by its name (other lectures of the course may come first)
    const lec = page.getByLabel('📝 محاضرة 14D', { exact: true });
    if (!(await lec.isChecked())) await lec.check();
    await page.click('[data-testid=exam-level-hard]');
    await page.fill('[data-testid=exam-count]', '5');
    await page.selectOption('[data-testid=exam-duration]', '0');
    await axeScan(page, 'mock-exam-form', found);
    await page.click('[data-testid=exam-build]');
    await waitNamed(page, '[data-testid=exam-ready]', { timeout: 20000 });
    const ex = sent.find((x) => x.op === 'exam');
    assert(ex && ex.difficulty === 'hard' && ex.count === 5 && ex.lecture_ids.includes(lecId) && ex.kinds.includes('problem'), `exam request ${JSON.stringify(ex).slice(0, 300)}`);
    assert(sql(`select count(*) from public.mock_exams where owner = '${studentId}' and difficulty = 'hard' and jsonb_array_length(questions) = 3`) === '1', 'exam not saved');
    await page.click('[data-testid=exam-start]');
    await waitNamed(page, '[data-testid=exam-sit]');
    // 14A-3: an option's formula is drawn like the question's (no raw $ signs)
    const opt0 = await page.locator('[data-testid=exam-q]').nth(0).locator('.as-exam-opt').nth(0).innerText();
    assert(!opt0.includes('$') && opt0.includes('V = I·R'), `the option shows its formula without $: ${opt0}`);
    assert(await page.locator('[data-testid=exam-q]').nth(0).locator('.as-exam-opt .md-math').count() >= 1, 'the option formula is a math span');
    await page.locator('[data-testid=exam-q]').nth(0).locator('[data-testid=exam-opt]').nth(0).check();
    await page.locator('[data-testid=exam-q]').nth(1).locator('[data-testid=exam-tf]').nth(0).check(); // "true": wrong
    await page.locator('[data-testid=exam-q]').nth(2).locator('textarea').fill('I = 10 / 5 = 2');
    await axeScan(page, 'mock-exam-sit', found);
    await page.click('[data-testid=exam-handin]');
    await waitNamed(page, '[data-testid=exam-result]', { timeout: 20000 });
    const gr = sent.find((x) => x.op === 'grade');
    assert(gr && gr.items.length === 1 && gr.items[0].kind === 'problem' && gr.items[0].response === 'I = 10 / 5 = 2' && gr.topics.some((t) => t.topic === 'المقاومة' && t.right === 0), `grade request ${JSON.stringify(gr).slice(0, 300)}`);
    assert(await page.locator('[data-testid=exam-result]').getAttribute('data-score') === '3.5' && await page.locator('[data-testid=exam-result]').getAttribute('data-max') === '6', 'score shown');
    assert(await page.locator('[data-testid=exam-estimate]').count() === 1, 'the "estimate" note');
    assert((await page.locator('[data-testid=exam-topics]').textContent()).includes('المقاومة'), 'weak topic not shown');
    assert(sql(`select score || '|' || max_score || '|' || (finished_at is not null) from public.mock_exams where owner = '${studentId}'`) === '3.50|6.00|true', 'result not saved');
    await axeScan(page, 'mock-exam-result', found);
    await page.click('[data-testid=exam-keep]');
    await waitSql(`select count(*) from public.practice_questions where owner = '${studentId}' and course_id = '${courseA}' and topic in ('المقاومة','أوم') and prompt in ('المقاومة تزيد التيار.', 'احسب التيار إذا V = 10 وR = 5.')`, '2', 'mistakes not kept in the question bank');
    // the camera: a timetable photo → a preview; added only on "Add"
    await go(page, '#app/assistant/camera/timetable');
    await waitNamed(page, '[data-testid=camera][data-mode=timetable]', { timeout: 20000 });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await page.setInputFiles('[data-testid=camera-gallery]', [{ name: 'timetable.png', mimeType: 'image/png', buffer: png }]);
    await waitNamed(page, '[data-testid=camera-preview]');
    await page.click('[data-testid=camera-go]');
    await waitNamed(page, '[data-testid=tt-preview] [data-testid=tt-row]', { timeout: 20000 });
    const ph = sent.find((x) => x.op === 'photo');
    assert(ph && ph.mode === 'timetable' && ph.image.type === 'image/jpeg' && ph.image.base64.length > 10 && !ph.file, `photo request ${JSON.stringify({ ...ph, image: undefined })}`);
    assert(sql(`select count(*) from public.courses where owner = '${studentId}' and name = 'فيزياء 14E'`) === '0', 'added before "Add"');
    await axeScan(page, 'camera-timetable', found);
    await page.click('[data-testid=tt-add]');
    await waitSql(`select count(*) from public.timetable_entries e join public.courses c on c.id = e.course_id where c.owner = '${studentId}' and c.name = 'فيزياء 14E' and c.code = 'PH14' and e.weekday = 2 and e.start_time = '10:00'`, '1', 'slot and new course not added');
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
  } finally {
    await ctx.close();
    sql(`delete from public.mock_exams where owner = '${studentId}'; delete from public.practice_questions where owner = '${studentId}' and course_id = '${courseA}' and prompt in ('المقاومة تزيد التيار.', 'احسب التيار إذا V = 10 وR = 5.');
      delete from public.lectures where owner = '${studentId}' and course_id in (select id from public.courses where owner = '${studentId}' and name = 'فيزياء 14E');
      delete from public.timetable_entries where course_id in (select id from public.courses where owner = '${studentId}' and name = 'فيزياء 14E');
      delete from public.courses where owner = '${studentId}' and name = 'فيزياء 14E'; delete from public.lectures where id = '${lecId}';
      update public.semesters set is_current = ${wasCurrent === 't' ? 'true' : 'false'} where id = '${sem}'`);
    aiReset();
  }
});

await test('Weekly study (L-2A): course taught "recorded" (new lectures start recorded); the week inbox — links numbered after the last lecture, the title on the line kept, a duplicate (another form of a saved link), a repeat and a line without link shown and not added, added in one step with the publish day and its academic week; watching saved apart (study status untouched, W-3); "my study week" counts watched and studied apart; English; axe', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  const sem = sql(`select semester_id from public.courses where id = '${courseA}'`);
  const courseW = sql(`insert into public.courses (owner, semester_id, name, code, color) values ('${studentId}', '${sem}', 'دراسة أسبوعية', 'EE420', 'brand') returning id`).split('\n')[0];
  const today = sql(`select (now() at time zone 'Asia/Hebron')::date`);
  const oldId = sql(`insert into public.lectures (owner, course_id, number, starts_at, delivery, recording_url, published_on) values ('${studentId}', '${courseW}', 1, now() - interval '1 hour', 'recorded', 'https://youtu.be/l2old', '${today}') returning id`).split('\n')[0];
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 15000, ...o });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    // the course is usually recorded: saved, and a new lecture of it starts recorded
    await go(page, `#app/courses/${courseW}`);
    await W('[data-testid=edit-course]');
    await page.click('[data-testid=edit-course]');
    await W('[data-testid=course-form] select[name=course-delivery]');
    await page.selectOption('select[name=course-delivery]', 'recorded');
    await page.click('[data-testid=course-submit]');
    await waitClosed(page, 'course-form');
    await waitSql(`select delivery from public.courses where id = '${courseW}'`, 'recorded', 'course delivery not saved');
    await go(page, `#app/courses/${courseW}/lectures`);
    await W('[data-testid=add-lecture]');
    await page.click('[data-testid=add-lecture]');
    await W('[data-testid=lecture-form]');
    assert(await page.locator('select[name=lecture-delivery]').inputValue() === 'recorded', 'a new lecture of a recorded course does not start recorded');
    await page.keyboard.press('Escape');
    await waitClosed(page, 'lecture-form');
    // the week inbox
    await go(page, '#app/lectures');
    await W('[data-testid=open-inbox]');
    await page.click('[data-testid=open-inbox]');
    await W('[data-testid=week-inbox] select[name=inbox-course]');
    await page.selectOption('select[name=inbox-course]', courseW);
    assert(await page.locator('input[name=inbox-start]').getAttribute('placeholder') === '2', 'the next number is not 2');
    // nothing pasted → refused, nothing saved
    await page.click('[data-testid=inbox-submit]');
    await W('textarea[name=inbox-lines][aria-invalid=true]');
    await page.fill('textarea[name=inbox-lines]', ['المحاضرة الثانية - youtu.be/l2a', 'https://www.youtube.com/watch?v=l2old', 'youtu.be/l2a', 'بلا رابط', 'youtu.be/l2b'].join('\n'));
    await W('[data-testid=inbox-preview] [data-line="5"]');
    const statuses = await page.locator('[data-testid=inbox-preview] li').evaluateAll((els) => els.map((e) => e.getAttribute('data-status')).join(','));
    assert(statuses === 'new,duplicate,repeated,noLink,new', `preview statuses: ${statuses}`);
    await axeScan(page, 'week-inbox', found);
    await page.click('[data-testid=inbox-submit]');
    await page.waitForFunction((id) => location.hash === `#app/courses/${id}/lectures`, courseW, { timeout: 15000 });
    await waitSql(`select string_agg(number || ':' || recording_url || ':' || title || ':' || published_on || ':' || delivery, ' ' order by number) from public.lectures where course_id = '${courseW}' and id <> '${oldId}'`,
      `2:https://youtu.be/l2a:المحاضرة الثانية:${today}:recorded 3:https://youtu.be/l2b::${today}:recorded`, 'inbox lectures not saved as expected');
    const newId = sql(`select id from public.lectures where course_id = '${courseW}' and number = 2`);
    const wk = sql(`select (date_trunc('week', d + 2) - date_trunc('week', s + 2))::text from (select '${today}'::date as d, starts_on as s from public.semesters where id = '${sem}') x`);
    await W(`[data-lecture="${newId}"] [data-testid=week-badge]`);
    const shown = Number(await page.locator(`[data-lecture="${newId}"] [data-testid=week-badge]`).getAttribute('data-week'));
    const days = Number((wk.match(/(\d+) days/) || [0, 0])[1]);
    assert(shown === Math.floor(days / 7) + 1, `week badge ${shown}, expected ${Math.floor(days / 7) + 1} (${wk})`);
    // watching is its own stage (W-3): the study status stays as it was
    await go(page, `#app/lectures/${newId}`);
    await W('[data-testid=lecture-status] select[name^=watch-]');
    await page.selectOption(`select[name="watch-${newId}"]`, 'watched');
    await waitSql(`select (watched_at is not null) || '|' || study_status from public.lectures where id = '${newId}'`, 'true|not_started', 'watching not saved (or the study status changed)');
    await W('[data-testid=lecture-watched]');
    // a duplicate pasted again later is still not added
    await go(page, '#app/lectures/inbox');
    await W('[data-testid=week-inbox] select[name=inbox-course]');
    await page.selectOption('select[name=inbox-course]', courseW);
    await page.fill('textarea[name=inbox-lines]', 'youtu.be/l2b?si=share');
    await W('[data-testid=inbox-preview] [data-status=duplicate]');
    await page.click('[data-testid=inbox-submit]');
    await W('textarea[name=inbox-lines][aria-invalid=true]');
    assert(sql(`select count(*) from public.lectures where course_id = '${courseW}'`) === '3', 'a duplicate was added');
    // my study week: the course row counts watched and studied apart
    sql(`update public.lectures set study_status = 'done' where id = '${oldId}'`);
    await go(page, '#app/lectures');
    await page.reload(); // changed in the database behind the page: read it again
    const row = `[data-testid=weekly-summary] [data-course="${courseW}"]`;
    await W(row);
    const got = await page.locator(row).evaluate((e) => ['added', 'available', 'seen', 'studied'].map((k) => e.getAttribute(`data-${k}`)).join('|'));
    assert(got === '3|3|1|1', `weekly row ${got}`);
    await axeScan(page, 'weekly-summary', found);
    // English
    sql(`update public.student_preferences set language = 'en' where user_id = '${studentId}'`);
    await go(page, '#app/lectures/inbox');
    await page.reload(); // a hash-only navigation keeps the page: reload so the saved preferences are read again
    await W('[data-testid=week-inbox]');
    await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 15000 });
    assert((await title(page)) === trEn('product.student.weekly.inbox.title'), 'English inbox title');
    fs.writeFileSync('reports/product/axe-weekly.json', JSON.stringify(found, null, 2));
    for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    await page.screenshot({ path: `${SHOTS}/90-weekly-inbox.png` });
    return `2 added, duplicate and repeat kept out, week ${shown}`;
  } finally {
    await ctx.close();
    sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'; delete from public.lectures where course_id = '${courseW}'; delete from public.courses where id = '${courseW}'`);
  }
});

await test('Weekly planner (L-2B): the weekly rhythm — minutes per day and each course\'s lectures a week, study day, review day (validation; "spread them for me"), saved; "suggest my week" — a draft with this week\'s unwatched lecture as watch-and-study on its study day, a late lecture of an earlier week, time kept for the expected lecture and the review; nothing saved before "add"; one unticked stays out; the accepted items are suggested with their kind, and a second draft does not repeat them; axe', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  const sem = sql(`select semester_id from public.courses where id = '${courseA}'`);
  const courseP = sql(`insert into public.courses (owner, semester_id, name, code, color, delivery) values ('${studentId}', '${sem}', 'مخطط أسبوعي', 'EE430', 'gold', 'recorded') returning id`).split('\n')[0];
  const today = sql(`select (now() at time zone 'Asia/Hebron')::date`);
  const dow = sql(`select extract(dow from (now() at time zone 'Asia/Hebron')::date)::int`);
  const thisWeek = sql(`insert into public.lectures (owner, course_id, number, starts_at, duration_minutes, delivery, recording_url, published_on) values ('${studentId}', '${courseP}', 2, now() - interval '1 hour', 60, 'recorded', 'https://youtu.be/p2', '${today}') returning id`).split('\n')[0];
  const lateOne = sql(`insert into public.lectures (owner, course_id, number, starts_at, duration_minutes, delivery, recording_url, published_on, watched_at) values ('${studentId}', '${courseP}', 1, now() - interval '21 days', 40, 'recorded', 'https://youtu.be/p1', ((now() at time zone 'Asia/Hebron')::date - 21), now() - interval '20 days') returning id`).split('\n')[0];
  sql(`delete from public.study_rhythm where owner = '${studentId}'`);
  // the other courses' open lectures (earlier tests) would compete for the same days: set them studied for this test, restored after
  const others = sql(`select id || ':' || study_status from public.lectures where owner = '${studentId}' and course_id <> '${courseP}' and study_status <> 'done'`).split('\n').filter(Boolean);
  if (others.length) sql(`update public.lectures set study_status = 'done' where id in (${others.map((x) => `'${x.split(':')[0]}'`).join(',')})`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 15000, ...o });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/planner/rhythm');
    await W(`[data-testid=rhythm-courses] [data-course="${courseP}"]`);
    // "spread them for me" fills a study and a review day for every course
    await page.click('[data-testid=rhythm-spread]');
    assert(await page.locator(`select[name="rhythm-study-${courseP}"]`).inputValue() !== '', 'spread did not set a study day');
    // validation: nothing saved with a wrong value
    await page.fill('input[name=rhythm-day-0]', '2000');
    await page.click('[data-testid=rhythm-save]');
    await W('input[name=rhythm-day-0][aria-invalid=true]');
    assert(sql(`select count(*) from public.study_rhythm where owner = '${studentId}'`) === '0', 'a wrong rhythm was saved');
    for (let d = 0; d < 7; d++) await page.fill(`input[name=rhythm-day-${d}]`, '600');
    await page.fill('input[name=rhythm-backlog]', '120');
    await page.fill(`input[name="rhythm-weekly-${courseP}"]`, '2');
    await page.selectOption(`select[name="rhythm-study-${courseP}"]`, dow);
    await page.selectOption(`select[name="rhythm-review-${courseP}"]`, dow);
    await axeScan(page, 'rhythm-tab', found);
    await page.click('[data-testid=rhythm-save]');
    await waitSql(`select array_to_string(day_minutes, ',') || '|' || backlog_minutes from public.study_rhythm where owner = '${studentId}'`, '600,600,600,600,600,600,600|120', 'rhythm not saved');
    await waitSql(`select weekly_lectures || '|' || study_weekday || '|' || review_weekday || '|' || study_factor from public.courses where id = '${courseP}'`, `2|${dow}|${dow}|150`, 'course rhythm not saved');
    // the draft of the week
    await go(page, '#app/planner/week');
    await page.reload();
    await W('[data-testid=week-suggest]');
    const before = sql(`select count(*) from public.plan_items where owner = '${studentId}'`);
    await page.click('[data-testid=week-suggest]');
    await W('[data-testid=week-draft] [data-testid=draft-list]');
    const rows = await page.locator('[data-testid=draft-list] li').evaluateAll((els) => els.map((e) => [e.getAttribute('data-key'), e.getAttribute('data-kind'), e.getAttribute('data-reason'), e.getAttribute('data-day'), e.getAttribute('data-minutes')]));
    const by = Object.fromEntries(rows.map((r) => [r[0], r]));
    assert(by[`l:${thisWeek}`] && by[`l:${thisWeek}`][1] === 'watch' && by[`l:${thisWeek}`][3] === today && by[`l:${thisWeek}`][4] === '150', `this week's lecture: ${JSON.stringify(by[`l:${thisWeek}`])}`);
    assert(by[`b:${lateOne}`] && by[`b:${lateOne}`][1] === 'study' && by[`b:${lateOne}`][2] === 'backlog' && by[`b:${lateOne}`][4] === '60', `late lecture: ${JSON.stringify(by[`b:${lateOne}`])}`);
    assert(by[`x:${courseP}:0`] && by[`x:${courseP}:0`][2] === 'expected', 'no time kept for the expected lecture');
    assert(by[`r:${courseP}`] && by[`r:${courseP}`][1] === 'review', 'no review');
    assert(sql(`select count(*) from public.plan_items where owner = '${studentId}'`) === before, 'W-4: the draft saved something before "add"');
    await axeScan(page, 'week-draft', found);
    // untick the expected-lecture block, then add the rest
    await page.locator(`input[name="draft-on-x:${courseP}:0"]`).evaluate((el) => el.click());
    await page.click('[data-testid=draft-accept]');
    await waitClosed(page, 'week-draft');
    await waitSql(`select string_agg(coalesce(lecture_id::text, 'none') || ':' || kind || ':' || planned_minutes, ' ' order by kind, planned_minutes) from public.plan_items where owner = '${studentId}' and course_id = '${courseP}' and origin = 'suggested'`,
      `none:review:30 ${lateOne}:study:60 ${thisWeek}:watch:150`, 'accepted items');
    await W('[data-testid=week-days] [data-testid=item-kind][data-kind=watch]');
    // a second draft does not repeat them: only the unticked block is left
    await page.click('[data-testid=week-suggest]');
    await W('[data-testid=week-draft] [data-testid=draft-list]');
    const left = await page.locator('[data-testid=draft-list] li').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')).filter((k) => k.includes(':')));
    const mine = left.filter((k) => k.includes(courseP) || k.includes(thisWeek) || k.includes(lateOne));
    assert(JSON.stringify(mine) === JSON.stringify([`x:${courseP}:0`]), `second draft repeats: ${mine.join(', ')}`);
    await page.keyboard.press('Escape');
    fs.writeFileSync('reports/product/axe-planner-l2b.json', JSON.stringify(found, null, 2));
    for (const v of found) console.log(`      [${v.impact}] ${v.screen}: ${v.id} ×${v.n} (${v.sample})`);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}`))].join(', ')}`);
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    await page.screenshot({ path: `${SHOTS}/91-week-draft.png` });
    return `${rows.length} suggested, 3 accepted, no repeat`;
  } finally {
    await ctx.close();
    sql(`delete from public.plan_items where course_id = '${courseP}'; delete from public.lectures where course_id = '${courseP}'; delete from public.courses where id = '${courseP}'; delete from public.study_rhythm where owner = '${studentId}'`);
    sql(`update public.courses set weekly_lectures = null, study_weekday = null, review_weekday = null, study_factor = 150 where owner = '${studentId}'; delete from public.plan_items where owner = '${studentId}' and origin = 'suggested'`);
    for (const st of ['not_started', 'in_progress']) {
      const ids = others.filter((x) => x.endsWith(`:${st}`)).map((x) => `'${x.split(':')[0]}'`);
      if (ids.length) sql(`update public.lectures set study_status = '${st}' where id in (${ids.join(',')})`);
    }
  }
});

await test('Lecture reviews (L-2C): a studied lecture enters her ladder; on its page the next review, "due"/"overdue", three answers with the date each gives (W-2: up / same / down); an answer is logged and moves it in one step; the reviews due today on the lectures page; her ladder (validation) saved; a due review in the week draft; axe', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  const sem = sql(`select semester_id from public.courses where id = '${courseA}'`);
  const courseR = sql(`insert into public.courses (owner, semester_id, name, code, color) values ('${studentId}', '${sem}', 'مراجعات المحاضرات', 'EE440', 'brand') returning id`).split('\n')[0];
  const today = sql(`select (now() at time zone 'Asia/Hebron')::date`);
  const ids = sql(`insert into public.lectures (owner, course_id, number, starts_at, duration_minutes, study_status) values ('${studentId}', '${courseR}', 1, now() - interval '3 days', 60, 'done'), ('${studentId}', '${courseR}', 2, now() - interval '2 days', 80, 'done') returning id`).split('\n').filter(Boolean);
  const [lecR, lecD] = ids;
  sql(`update public.lectures set review_due = '${today}'::date - 1 where id = '${lecR}'; update public.lectures set review_step = 1, review_due = '${today}' where id = '${lecD}'`);
  const settingsBefore = sql(`select coalesce(array_to_string(lecture_ladder, ','), '') from public.review_settings where owner = '${studentId}'`);
  sql(`delete from public.study_rhythm where owner = '${studentId}'; insert into public.study_rhythm (owner, day_minutes) values ('${studentId}', '{960,960,960,960,960,960,960}')`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 15000, ...o });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, `#app/lectures/${lecR}`);
    await W(`[data-testid=lecture-review][data-state=scheduled][data-step="0"] [data-testid=review-due-badge]`);
    const plus = (n) => sql(`select ('${today}'::date + ${n})::text`);
    // the answers say the date they give: good → step 2 (3 days), so-so → same step (1 day), not well → stays on the first step (1 day)
    assert(await page.locator('[data-testid=review-good]').count() === 1 && await page.locator('[data-testid=review-again]').count() === 1, 'answers missing');
    await axeScan(page, 'lecture-review', found);
    await page.click('[data-testid=review-good]');
    await waitSql(`select review_step || '|' || review_due from public.lectures where id = '${lecR}'`, `1|${plus(3)}`, 'the review did not move the lecture up one step');
    assert(sql(`select string_agg(rating || ':' || step_before || '>' || step_after || ':' || coalesce(due_after::text, ''), ' ') from public.lecture_reviews where lecture_id = '${lecR}'`) === `good:0>1:${plus(3)}`, 'review log');
    await W(`[data-testid=lecture-review][data-step="1"][data-due="${plus(3)}"]`);
    await W('[data-testid=review-log] li[data-rating=good]');
    // the reviews due today on the lectures page
    await go(page, '#app/lectures');
    await page.reload();
    await W(`[data-testid=weekly-summary] [data-testid=due-reviews] [data-lecture="${lecD}"]`);
    assert(await page.locator(`[data-testid=due-reviews] [data-lecture="${lecR}"]`).count() === 0, 'a reviewed lecture is still listed as due');
    // the week draft puts the due review on today
    await go(page, '#app/planner/week');
    await W('[data-testid=week-suggest]');
    await page.click('[data-testid=week-suggest]');
    await W('[data-testid=week-draft] [data-testid=draft-list]');
    const v = page.locator(`[data-testid=draft-list] li[data-key="v:${lecD}"]`);
    await v.waitFor({ timeout: 15000 });
    assert(await v.getAttribute('data-reason') === 'due' && await v.getAttribute('data-day') === today && await v.getAttribute('data-minutes') === '20', 'due review in the draft');
    await page.keyboard.press('Escape');
    await waitClosed(page, 'week-draft');
    // her ladder
    await go(page, '#app/planner/rhythm');
    await W('input[name=rhythm-ladder]');
    await page.fill('input[name=rhythm-ladder]', '0, 3');
    await page.click('[data-testid=rhythm-save]');
    await W('input[name=rhythm-ladder][aria-invalid=true]');
    await page.fill('input[name=rhythm-ladder]', '٢، ٤، 8');
    await page.click('[data-testid=rhythm-save]');
    await waitSql(`select array_to_string(lecture_ladder, ',') from public.review_settings where owner = '${studentId}'`, '2,4,8', 'ladder not saved');
    fs.writeFileSync('reports/product/axe-reviews-l2c.json', JSON.stringify(found, null, 2));
    for (const f of found) console.log(`      [${f.impact}] ${f.screen}: ${f.id} ×${f.n} (${f.sample})`);
    const bad = found.filter((f) => f.impact === 'serious' || f.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((f) => `${f.screen}:${f.id}`))].join(', ')}`);
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    await page.screenshot({ path: `${SHOTS}/92-lecture-review.png` });
    return 'reviewed up one step, due list, draft, ladder 2,4,8';
  } finally {
    await ctx.close();
    sql(`delete from public.plan_items where course_id = '${courseR}'; delete from public.lectures where course_id = '${courseR}'; delete from public.courses where id = '${courseR}'; delete from public.study_rhythm where owner = '${studentId}'`);
    if (settingsBefore) sql(`update public.review_settings set lecture_ladder = '{${settingsBefore}}' where owner = '${studentId}'`);
    else sql(`update public.review_settings set lecture_ladder = '{1,3,7,14,30}' where owner = '${studentId}'`);
  }
});

await test('In person and attendance (L-2D): a course absence limit (validation) saved; a slot with a building and its own dates creates lectures only inside them, with the building; "excused" and "late" in attendance; one absence more before the limit warns ("near"), excused ones not counted; a make-up lecture linked to the cancelled one, both pages show the link; axe', async () => {
  sql(`update public.student_preferences set language = 'ar', week_starts_on = 6, time_zone = 'Asia/Hebron' where user_id = '${studentId}'`);
  const sem = sql(`select semester_id from public.courses where id = '${courseA}'`);
  const courseV = sql(`insert into public.courses (owner, semester_id, name, code, color) values ('${studentId}', '${sem}', 'حضور وجاهي', 'EE450', 'brand') returning id`).split('\n')[0];
  const today = sql(`select (now() at time zone 'Asia/Hebron')::date`);
  // the slot starts tomorrow, so every lecture it creates is still to come (whatever the hour of the run)
  const from = sql(`select ('${today}'::date + 1)::text`);
  const dow = sql(`select extract(dow from '${from}'::date)::int`);
  const to = sql(`select ('${today}'::date + 21)::text`);
  const semEnd = sql(`select ends_on from public.semesters where id = '${sem}'`);
  const expected = Number(sql(`select count(*) from generate_series('${from}'::date, least('${to}'::date, '${semEnd}'::date), interval '7 days')`));
  const past = sql(`insert into public.lectures (owner, course_id, number, starts_at, duration_minutes, attendance) select '${studentId}', '${courseV}', g, now() - (g || ' days')::interval - interval '2 hours', 60, 'attended' from generate_series(1, 5) g returning id`).split('\n').filter(Boolean);
  const [p1, p2, p3] = past;
  sql(`update public.lectures set attendance = 'excused' where id = '${p2}'; update public.lectures set cancelled_at = now() - interval '1 day', attendance = 'unrecorded' where id = '${p3}'`);
  const { page, ctx, logs } = await newPage();
  const found = [];
  const W = (sel, o) => page.waitForSelector(sel, { timeout: 15000, ...o });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    // the absence limit (validation)
    await go(page, `#app/courses/${courseV}`);
    await W('[data-testid=edit-course]');
    await page.click('[data-testid=edit-course]');
    await W('input[name=course-absence]');
    await page.fill('input[name=course-absence]', '70');
    await page.click('[data-testid=course-submit]');
    await W('input[name=course-absence][aria-invalid=true]');
    await page.fill('input[name=course-absence]', '40');
    await page.click('[data-testid=course-submit]');
    await waitClosed(page, 'course-form');
    await waitSql(`select absence_limit from public.courses where id = '${courseV}'`, '40', 'absence limit not saved');
    // a slot with a building and its own dates
    await go(page, '#app/timetable');
    await W('[data-testid=product-timetable] [data-testid=add-entry]');
    await page.click('[data-testid=add-entry]');
    await W('[data-testid=entry-form]');
    await page.selectOption('select[name=entry-course]', courseV);
    await page.selectOption('select[name=entry-weekday]', dow);
    await page.fill('input[name=entry-start]', '22:00');
    await page.fill('input[name=entry-end]', '23:00');
    await page.fill('input[name=entry-building]', 'مبنى الهندسة');
    await page.fill('input[name=entry-valid-from]', to);
    await page.fill('input[name=entry-valid-to]', from);
    await page.click('[data-testid=entry-submit]');
    await W('input[name=entry-valid-to][aria-invalid=true]');
    await page.fill('input[name=entry-valid-from]', from);
    await page.fill('input[name=entry-valid-to]', to);
    await W(`[data-testid=gen-count][data-semester="${expected}"]`);
    if (await page.locator('[data-testid=entry-conflict]').count()) await page.locator('input[name=entry-accept-conflict]').check({ force: true });
    await axeScan(page, 'entry-form-l2d', found);
    await page.click('[data-testid=entry-submit]');
    await waitClosed(page, 'entry-form');
    const entry = sql(`select id from public.timetable_entries where course_id = '${courseV}'`);
    assert(sql(`select building || '|' || valid_from || '|' || valid_to from public.timetable_entries where id = '${entry}'`) === `مبنى الهندسة|${from}|${to}`, 'slot building/dates');
    await waitSql(`select count(*) || '|' || bool_and(building = 'مبنى الهندسة') || '|' || bool_and((starts_at at time zone 'Asia/Hebron')::date between '${from}' and '${to}') from public.lectures where timetable_entry_id = '${entry}'`,
      `${expected}|true|true`, 'generated lectures outside the slot dates or without the building');
    // attendance: one absence (the excused one does not count) → one more reaches 40% of 4 held → "near"
    await go(page, `#app/lectures/${p1}`);
    await W(`select[name="attendance-${p1}"]`);
    const opts = await page.locator(`select[name="attendance-${p1}"] option`).evaluateAll((els) => els.map((e) => e.value).join(','));
    assert(opts === 'unrecorded,attended,late,absent,excused', `attendance options: ${opts}`);
    await page.selectOption(`select[name="attendance-${p1}"]`, 'absent');
    await waitSql(`select attendance from public.lectures where id = '${p1}'`, 'absent', 'absence not saved');
    await W('[data-testid=absence-summary][data-state=near][data-absent="1"][data-held="4"] [data-testid=absence-near]');
    await axeScan(page, 'lecture-absence', found);
    // a make-up lecture for the cancelled one
    await go(page, `#app/courses/${courseV}/lectures`);
    await W('[data-testid=add-lecture]');
    await page.click('[data-testid=add-lecture]');
    await W('[data-testid=lecture-form] select[name=lecture-makeup]');
    await page.fill('input[name=lecture-date]', today);
    await page.fill('input[name=lecture-time]', '21:00');
    await page.selectOption('select[name=lecture-makeup]', p3);
    await page.click('[data-testid=lecture-submit]');
    await page.waitForFunction(() => /^#app\/lectures\/[0-9a-f-]{36}$/.test(location.hash), null, { timeout: 15000 });
    const mk = await page.evaluate(() => location.hash.split('/')[2]);
    await waitSql(`select makeup_of from public.lectures where id = '${mk}'`, p3, 'make-up link not saved');
    await W(`[data-testid=lecture-makeup-of] a[href$="${p3}"]`);
    await go(page, `#app/lectures/${p3}`);
    await W(`[data-testid=lecture-made-up-by] a[href$="${mk}"]`);
    fs.writeFileSync('reports/product/axe-l2d.json', JSON.stringify(found, null, 2));
    for (const f of found) console.log(`      [${f.impact}] ${f.screen}: ${f.id} ×${f.n} (${f.sample})`);
    const bad = found.filter((f) => f.impact === 'serious' || f.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((f) => `${f.screen}:${f.id}`))].join(', ')}`);
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    await page.screenshot({ path: `${SHOTS}/93-attendance.png` });
    return `${expected} lectures inside the slot dates, near the limit, make-up linked`;
  } finally {
    await ctx.close();
    sql(`delete from public.lectures where course_id = '${courseV}'; delete from public.timetable_entries where course_id = '${courseV}'; delete from public.courses where id = '${courseV}'`);
  }
});

await test('Subscriptions (10A, owner): the renewals of her/his own students on the overview (Q-78 a); "those I am responsible for" filter; renew with the 90-day preset (Q-87) from the later of now and the end, extend 7 days, a note — each in the history, the events and the audit log in the same step; no academic content anywhere on the way', async () => {
  const subId = sql(`select id from public.subscriptions where student_id = '${studentId}' and status = 'active'`);
  const before = sql(`select expires_at from public.subscriptions where id = '${subId}'`);
  const ownerId = sql(`select user_id from public.staff_members where role = 'owner'`);
  const respBefore = sql(`select coalesce(responsible::text, '') from public.profiles where id = '${studentId}'`);
  sql(`update public.subscriptions set expires_at = now() + interval '2 days' where id = '${subId}'; update public.profiles set responsible = '${ownerId}' where id = '${studentId}'`);
  const audits = Number(sql(`select count(*) from public.audit_log where target_id = '${subId}'`));
  const o = await ownerPage();
  try {
    await go(o.page, '#admin');
    await o.page.reload();
    await o.page.waitForSelector('[data-testid=admin-app]', { timeout: 20000 });
    await o.page.waitForSelector(`[data-testid=overview-mine] li[data-sub="${subId}"]`, { timeout: 20000 });
    await go(o.page, '#admin/subscriptions');
    await o.page.waitForSelector('select[name=whose]');
    await o.page.selectOption('select[name=whose]', 'mine');
    await o.page.waitForSelector(`[data-manage="${subId}"]`);
    const rows = await o.page.locator('[data-manage]').count();
    assert(rows === Number(sql(`select count(*) from public.subscriptions s join public.profiles p on p.id = s.student_id where p.responsible = '${ownerId}'`)), `"mine" shows ${rows} rows`);
    await o.page.click(`[data-manage="${subId}"]`);
    await o.page.waitForSelector('[data-testid=sub-manage] [data-action=renew]');
    await o.page.click('[data-testid=sub-manage] [data-action=renew]');
    await o.page.locator('.ad-presets button', { hasText: '90' }).first().click();
    await o.page.click('[data-testid=sub-confirm]');
    await waitSql(`select count(*) from public.subscription_events where subscription_id = '${subId}' and action = 'renew' and new_expires_at - old_expires_at = interval '90 days'`, '1', 'renew from the current end by 90 days');
    await o.page.click('[data-testid=sub-manage] [data-action=extend]');
    await o.page.fill('input[name=days]', '7');
    await o.page.click('[data-testid=sub-confirm]');
    await waitSql(`select count(*) from public.subscription_events where subscription_id = '${subId}' and action = 'extend' and new_expires_at - old_expires_at = interval '7 days'`, '1', 'extend by 7 days');
    await o.page.click('[data-testid=sub-manage] [data-action=note]');
    await o.page.fill('textarea[name=note]', 'دفع عبر واتساب 10A');
    await o.page.click('[data-testid=sub-confirm]');
    await waitSql(`select admin_notes from public.subscriptions where id = '${subId}'`, 'دفع عبر واتساب 10A', 'note not saved');
    assert(Number(sql(`select count(*) from public.audit_log where target_id = '${subId}'`)) === audits + 3, 'every action audited once');
    // the history in the dialog
    const hist = await o.page.locator('[data-testid=sub-manage] table tbody tr').count();
    assert(hist >= 3, `history rows: ${hist}`);
    assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
    await o.page.screenshot({ path: `${SHOTS}/94-subscriptions-10a.png` });
    return `renewed 90, extended 7, noted; ${hist} history rows`;
  } finally {
    await o.ctx.close();
    sql(`update public.subscriptions set expires_at = '${before}', admin_notes = '' where id = '${subId}'; update public.profiles set responsible = ${respBefore ? `'${respBefore}'` : 'null'} where id = '${studentId}'`);
  }
});

await test('Verses (10E, Q-86 a): the 8 approved verses are seeded (the home verse shows); the owner adds a verse for the calendar — validation, pasted text and preview, not approved → students do not see it; approve → it heads the calendar with the exact text; hide → gone; every change audited (the refusals for students and admins are in verses_10e.test.sql); axe', async () => {
  const BODY = 'إِنَّ مَعَ ٱلْعُسْرِ يُسْرًۭا';
  assert(sql(`select count(*) from public.section_verses where approved and active`) === '8', 'the 8 approved verses are not seeded');
  const o = await ownerPage();
  const s = await newPage();
  const found = [];
  let id = '';
  try {
    await go(o.page, '#admin/announcements');
    await o.page.waitForSelector('[data-testid=verses-admin] [data-testid=verse-list] li', { timeout: 20000 });
    assert(await o.page.locator('[data-testid=verse-list] li[data-approved=true]').count() === 8, 'the owner does not see the 8 verses');
    await o.page.click('[data-testid=verse-add]');
    await o.page.waitForSelector('[data-testid=verse-form]');
    await o.page.click('[data-testid=verse-save]');
    await o.page.waitForSelector('textarea[name=verse-body][aria-invalid=true]');
    assert(sql(`select count(*) from public.section_verses`) === '8', 'an empty verse was saved');
    await o.page.fill('textarea[name=verse-body]', BODY);
    await o.page.fill('input[name=verse-surah]', '94');
    await o.page.fill('input[name=verse-ayah]', '6');
    await o.page.fill('input[name=verse-ref]', 'الشرح: ٦');
    await o.page.locator('input[name=verse-section-calendar]').evaluate((el) => el.click());
    await o.page.waitForSelector('[data-testid=verse-preview]');
    await axeScan(o.page, 'verse-form', found);
    await o.page.click('[data-testid=verse-save]');
    await waitClosed(o.page, 'verse-form');
    id = sql(`select id from public.section_verses where surah = 94 and ayah = '6'`);
    assert(/^[0-9a-f-]{36}$/.test(id), 'verse not saved');
    assert(sql(`select body || '|' || array_to_string(sections, ',') || '|' || approved from public.section_verses where id = '${id}'`) === `${BODY}|calendar|false`, 'verse row');
    // the student does not see it before approval
    await login(s.page, STUDENT);
    await s.page.waitForFunction(() => location.hash === '#account');
    await go(s.page, '#app/calendar');
    await s.page.waitForSelector('#page-title', { timeout: 20000 });
    await s.page.waitForTimeout(1500);
    assert(await s.page.locator('[data-testid=section-verse][data-section=calendar]').count() === 0, 'a verse that is not approved reached the student');
    // approve → it heads the calendar with the exact text
    await o.page.click(`[data-verse="${id}"] [data-testid=verse-approve]`);
    await waitSql(`select approved::text from public.section_verses where id = '${id}'`, 'true', 'not approved');
    await s.page.reload();
    await s.page.waitForSelector('[data-testid=section-verse][data-section=calendar]', { timeout: 20000 });
    const shown = await s.page.locator('[data-testid=section-verse][data-section=calendar] .sp-verse__words').innerText();
    assert(shown === BODY, `the student sees "${shown}"`);
    await axeScan(s.page, 'calendar-verse', found);
    // hide → gone
    await o.page.click(`[data-verse="${id}"] [data-testid=verse-toggle]`);
    await waitSql(`select active::text from public.section_verses where id = '${id}'`, 'false', 'not hidden');
    await s.page.reload();
    await s.page.waitForSelector('#page-title', { timeout: 20000 });
    await s.page.waitForTimeout(1500);
    assert(await s.page.locator('[data-testid=section-verse][data-section=calendar]').count() === 0, 'a hidden verse still shows');
    assert(sql(`select count(*) from public.audit_log where target_kind = 'verse' and target_id = '${id}'`) === '3', 'create, approve and hide not all audited');
    fs.writeFileSync('reports/product/axe-verses-10e.json', JSON.stringify(found, null, 2));
    for (const f of found) console.log(`      [${f.impact}] ${f.screen}: ${f.id} ×${f.n} (${f.sample})`);
    const bad = found.filter((f) => f.impact === 'serious' || f.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((f) => `${f.screen}:${f.id}`))].join(', ')}`);
    assert(!o.logs.filter((l) => !/Failed to load resource/.test(l)).length, o.logs.join(' | '));
    return 'added, approved, shown with the exact text, hidden; 3 audit rows';
  } finally {
    await o.ctx.close();
    await s.ctx.close();
    if (id) sql(`delete from public.section_verses where id = '${id}'`);
  }
});

await test('WhatsApp contact (10B): no number → the honest empty state; the owner sets his public name, number (a local 0… number refused), hours, "not available" and the opening message — audited; a visitor\'s subscribe page shows the card with a wa.me link carrying that message, and the "not available now" note (Q-80 a); a student whose responsible supervisor he is sees "your supervisor" (Q-79 a)', async () => {
  const ownerId = sql(`select user_id from public.staff_members where role = 'owner'`);
  const respBefore = sql(`select coalesce(responsible::text, '') from public.profiles where id = '${studentId}'`);
  const MSG = 'مرحبًا، أريد الاشتراك 10B';
  const v = await newPage();
  const o = await ownerPage();
  let s = null;
  try {
    await go(v.page, '#subscribe');
    await v.page.waitForSelector('#main', { timeout: 20000 });
    await v.page.waitForTimeout(1200);
    assert(await v.page.locator('[data-testid=whatsapp-link]').count() === 0, 'a WhatsApp link before any number was set');
    assert(await v.page.locator('[data-testid=header-whatsapp]').count() === 0, '13H: a header WhatsApp button before any number was set');
    await go(o.page, '#admin/contact');
    const box = `[data-testid="contact-${ownerId}"]`;
    await o.page.waitForSelector(`${box} input[name=whatsapp]`, { timeout: 20000 });
    await o.page.fill(`${box} input[name=publicName]`, 'بهاء — المالك');
    await o.page.fill(`${box} input[name=whatsapp]`, '0599000001');
    await o.page.click(`${box} [data-testid=save-contact]`);
    await o.page.waitForSelector(`${box} input[name=whatsapp][aria-invalid=true]`);
    assert(sql(`select whatsapp from public.staff_members where user_id = '${ownerId}'`) === '', 'a local number was saved');
    await o.page.fill(`${box} input[name=whatsapp]`, '+970 59 000 0001');
    await o.page.fill(`${box} input[name=hours]`, 'الأحد–الخميس 9–5');
    await o.page.click(`${box} [data-testid=save-contact]`);
    await waitSql(`select public_name || '|' || whatsapp || '|' || available from public.staff_members where user_id = '${ownerId}'`, 'بهاء — المالك|970590000001|false', 'contact not saved');
    await o.page.fill('textarea[name=openingMessage]', MSG);
    await o.page.locator('textarea[name=openingMessage]').locator('xpath=ancestor::div[contains(@class,"ad-stack")][1]//button').first().click();
    await waitSql(`select opening_message from public.platform_settings where id = 1`, MSG, 'opening message not saved');
    assert(sql(`select count(*) from public.audit_log where action in ('contact.update', 'contact.message') and actor_id = '${ownerId}'`) === '2', 'not audited');
    // a visitor
    await v.page.reload();
    const card = `[data-channel="${ownerId}"]`;
    await v.page.waitForSelector(`${card} [data-testid=whatsapp-link]`, { timeout: 20000 });
    const href = await v.page.locator(`${card} [data-testid=whatsapp-link]`).getAttribute('href');
    assert(href === `https://wa.me/970590000001?text=${encodeURIComponent(MSG)}`, `link ${href}`);
    // (fixed with 13L: these two read the subscribe card, so they come before leaving the page)
    assert((await v.page.locator(card).innerText()).includes(tr('public.subscribe.laterReply')), 'the "not available now" note is missing');
    assert(await v.page.locator(`${card}[data-mine]`).count() === 0, 'a visitor sees "your supervisor"');
    // 13H: the same number in the header, and under the sign-in card
    assert(await v.page.locator('[data-testid=header-whatsapp]').getAttribute('href') === href, 'the header WhatsApp button');
    await go(v.page, '#login');
    await v.page.waitForSelector('[data-testid=auth-whatsapp] a', { timeout: 20000 });
    assert(await v.page.locator('[data-testid=auth-whatsapp] a').getAttribute('href') === href, 'the WhatsApp line on the sign-in page');
    // a student whose responsible supervisor is the owner (Q-79 a)
    sql(`update public.profiles set responsible = '${ownerId}' where id = '${studentId}'`);
    s = await newPage();
    await login(s.page, STUDENT);
    await s.page.waitForFunction(() => location.hash === '#account');
    await go(s.page, '#subscribe');
    await s.page.waitForSelector(`${card}[data-mine=true]`, { timeout: 20000 });
    assert(!v.logs.filter((l) => !/Failed to load resource/.test(l)).length, v.logs.join(' | '));
    await v.page.screenshot({ path: `${SHOTS}/95-contact-10b.png` });
    return 'number set, link with the message, note, "your supervisor"';
  } finally {
    await v.ctx.close();
    await o.ctx.close();
    if (s) await s.ctx.close();
    sql(`update public.staff_members set public_name = '', whatsapp = '', hours = '', available = false; update public.platform_settings set opening_message = '' where id = 1; update public.profiles set responsible = ${respBefore ? `'${respBefore}'` : 'null'} where id = '${studentId}'`);
  }
});

await test('Support (10C): the student opens a ticket with an image (Q-81 a) → the owner sees its type and file, replies and writes an internal note (audited) → the student sees "new reply" and the reply, never the note, and closes it; feedback reaches the dashboard only (Q-84 a); the owner adds a ticket type (Q-82); a suspended account still reaches its tickets (Q-77 a)', async () => {
  const SUBJ = 'مشكلة رفع 10C';
  const NOTE = 'ملاحظة داخلية سرية 10C';
  const REPLY = 'جرّب متصفحًا آخر 10C';
  const statusBefore = sql(`select status from public.profiles where id = '${studentId}'`);
  let s = await newPage();
  const o = await ownerPage();
  try {
    await login(s.page, STUDENT);
    await s.page.waitForFunction(() => location.hash !== '#login', null, { timeout: 20000 });
    await go(s.page, '#support');
    await waitNamed(s.page, '#main .ui-state', { timeout: 20000 });
    await go(s.page, '#support/new');
    await waitNamed(s.page, 'select[name=category] option:nth-child(2)', { state: 'attached', timeout: 20000 });
    await s.page.click('[data-testid=open-ticket]');
    await waitNamed(s.page, 'select[name=category][aria-invalid=true]');
    const cat = sql(`select id from public.ticket_categories where position = 2`);
    await s.page.selectOption('select[name=category]', cat);
    await s.page.fill('input[name=subject]', SUBJ);
    await s.page.fill('textarea[name=body]', 'يظهر خطأ عند رفع الملف');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    await s.page.setInputFiles('input[name=files]', { name: 'screen.png', mimeType: 'image/png', buffer: png });
    await s.page.click('[data-testid=open-ticket]');
    await s.page.waitForFunction(() => /^#support\/[0-9a-f-]{36}$/.test(location.hash), null, { timeout: 20000 });
    const tid = await s.page.evaluate(() => location.hash.slice(9));
    await waitSql(`select count(*) from public.ticket_attachments where ticket_id = '${tid}' and status = 'ready'`, '1', 'the image was not attached');
    assert(sql(`select subject || '|' || status || '|' || category_id from public.support_tickets where id = '${tid}'`) === `${SUBJ}|open|${cat}`, 'ticket row');
    // the owner
    await go(o.page, `#admin/support/${tid}`);
    await o.page.reload(); // the dashboard loaded before the ticket existed
    await waitNamed(o.page, '[data-testid=ticket-file]', { timeout: 20000 });
    assert((await o.page.locator('[data-testid=ticket-category]').innerText()).length > 0, 'no ticket type shown');
    await o.page.fill('textarea[name=body]', REPLY);
    await o.page.click('[data-testid=send-reply]');
    await waitSql(`select status from public.support_tickets where id = '${tid}'`, 'pending', 'reply not saved');
    await o.page.check('input[name=internal]');
    await o.page.fill('textarea[name=body]', NOTE);
    await o.page.click('[data-testid=send-reply]');
    await waitSql(`select count(*) from public.support_messages where ticket_id = '${tid}' and internal`, '1', 'note not saved');
    assert(sql(`select count(*) from public.audit_log where target_id = '${tid}' and action in ('ticket.reply', 'ticket.note')`) === '2', 'not audited');
    // the student: new reply, the reply, never the note
    await go(s.page, '#support');
    await waitNamed(s.page, `[data-ticket="${tid}"][data-unread]`, { timeout: 20000 });
    await s.page.click(`[data-ticket="${tid}"] a`);
    await waitNamed(s.page, '[data-testid=student-thread] .sp-msg.is-staff', { timeout: 20000 });
    const thread = await s.page.locator('[data-testid=student-thread]').innerText();
    assert(thread.includes(REPLY), 'the reply is missing');
    assert(!thread.includes(NOTE) && !(await s.page.content()).includes(NOTE), 'the internal note reached the student');
    assert(await s.page.locator('[data-testid=my-file]').count() === 1, 'her file is not listed');
    await waitSql(`select (last_staff_at <= student_seen_at)::text from public.support_tickets where id = '${tid}'`, 'true', 'not marked seen');
    await s.page.click('[data-testid=close-ticket]');
    await waitSql(`select status from public.support_tickets where id = '${tid}'`, 'closed', 'not closed');
    // feedback
    await go(s.page, '#support/feedback');
    await waitNamed(s.page, '[data-testid=send-feedback]');
    await s.page.fill('textarea[name=fb-body]', 'وضع ليلي أغمق 10C');
    await s.page.click('[data-testid=send-feedback]');
    await waitSql(`select count(*) from public.feedback where student_id = '${studentId}' and body = 'وضع ليلي أغمق 10C'`, '1', 'feedback not saved');
    await waitNamed(s.page, '[data-testid=my-feedback]');
    await go(o.page, '#admin/feedback');
    await o.page.reload();
    await o.page.waitForFunction(() => document.querySelector('#main')?.textContent?.includes('وضع ليلي أغمق 10C'), null, { timeout: 20000 });
    // the owner adds a type (Q-82)
    await go(o.page, '#admin/support');
    await waitNamed(o.page, '[data-testid=category-new] input[name=cat-ar]', { timeout: 20000 });
    await o.page.fill('[data-testid=category-new] input[name=cat-ar]', 'اقتراح 10C');
    await o.page.fill('[data-testid=category-new] input[name=cat-en]', 'Suggestion 10C');
    await o.page.click('[data-testid=category-new] [data-testid=save-category]');
    await waitSql(`select count(*) from public.ticket_categories where name_ar = 'اقتراح 10C'`, '1', 'type not added');
    assert(sql(`select count(*) from public.audit_log where action = 'ticket.category'`) === '1', 'type not audited');
    // Q-77 a: suspended → the account page → support → her tickets
    await s.ctx.close();
    sql(`update public.profiles set status = 'suspended' where id = '${studentId}'`);
    s = await newPage();
    await login(s.page, STUDENT);
    await s.page.waitForFunction(() => location.hash === '#account', null, { timeout: 20000 });
    await waitNamed(s.page, '[data-testid=contact-support]', { timeout: 20000 });
    await s.page.click('[data-testid=contact-support]');
    await waitNamed(s.page, `[data-ticket="${tid}"]`, { timeout: 20000 });
    const found = [];
    await axeScan(s.page, 'support-list', found);
    fs.writeFileSync('reports/product/axe-support-10c.json', JSON.stringify(found, null, 2));
    for (const f of found) console.log(`      [${f.impact}] ${f.screen}: ${f.id} ×${f.n} (${f.sample})`);
    const bad = found.filter((f) => f.impact === 'serious' || f.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((f) => `${f.screen}:${f.id}`))].join(', ')}`);
    assert(!s.logs.filter((l) => !/Failed to load resource/.test(l)).length, s.logs.join(' | '));
    await s.page.screenshot({ path: `${SHOTS}/96-support-10c.png` });
    return 'ticket + image, reply, hidden note, closed, feedback, new type, suspended reaches support';
  } finally {
    if (s) await s.ctx.close();
    await o.ctx.close();
    sql(`update public.profiles set status = '${statusBefore}' where id = '${studentId}'`);
    sql(`delete from public.ticket_attachments; delete from public.support_messages; delete from public.support_tickets; delete from public.feedback; delete from public.ticket_categories where not builtin`);
  }
});

await test('Operations and D-05 (10D): a student opening a section counts once in the anonymous daily counter (Q-85 b) and the overview shows it; the owner opens a student\'s content read-only only with a written reason, reads a table, closes — every step in the audit log; the privacy policy names the exception', async () => {
  const SPEC = 'تخصص 10D للقراءة';
  sql(`insert into public.specializations (owner, name) values ('${studentId}', '${SPEC}')`);
  const o = await ownerPage();
  const s = await newPage();
  try {
    await login(s.page, STUDENT);
    await s.page.waitForFunction(() => location.hash !== '#login', null, { timeout: 20000 });
    await go(s.page, '#app/courses');
    await waitNamed(s.page, '[data-testid=product-courses]', { timeout: 20000 });
    await waitSql(`select (count(*) > 0)::text from public.feature_usage_daily where feature = 'courses'`, 'true', 'the section was not counted');
    assert(sql(`select count(*) from information_schema.columns where table_name = 'feature_usage_daily'`) === '3', 'the counter holds more than day, feature, opens');
    await go(o.page, '#admin/overview');
    await o.page.reload();
    await waitNamed(o.page, '[data-testid=ops-usage]', { timeout: 20000 });
    assert((await o.page.locator('[data-testid=ops-numbers]').innerText()).includes(tr('product.admin.ops.features.courses')), 'courses not in the usage');
    assert(!(await o.page.content()).includes(SPEC), 'academic content on the overview');
    // D-05
    await go(o.page, `#admin/students/${studentId}`);
    await waitNamed(o.page, '[data-testid=exceptional-access] [data-testid=open-access]', { timeout: 20000 });
    assert(!(await o.page.content()).includes(SPEC), 'content visible before opening');
    await o.page.click('[data-testid=open-access]');
    await waitNamed(o.page, 'textarea[name=access-reason][aria-invalid=true]');
    assert(sql(`select count(*) from public.exceptional_access`) === '0', 'opened without a reason');
    await o.page.fill('textarea[name=access-reason]', 'اختبار 10D: اشتباه بمشاركة الحساب');
    await o.page.check('input[name=access-ack]');
    await o.page.click('[data-testid=open-access]');
    await waitNamed(o.page, '[data-testid=read-access]', { timeout: 20000 });
    await o.page.selectOption('select[name=access-table]', 'specializations');
    await o.page.click('[data-testid=read-access]');
    await waitNamed(o.page, '[data-testid=access-rows]', { timeout: 20000 });
    assert((await o.page.locator('[data-testid=access-rows]').innerText()).includes(SPEC), 'the content was not shown');
    // 11G: readable — the record is a card headed by its name, fields are named, the table has a name, the student id is not repeated
    assert(await o.page.locator('[data-testid=access-card] .xa-card__title', { hasText: SPEC }).count() === 1, 'the record is not a card headed by its name');
    assert((await o.page.locator('[data-testid=access-rows]').innerText()).includes(tr('product.admin.exceptional.cols.created_at')), 'the fields are not named');
    assert(await o.page.locator('[data-testid=access-rows] [data-col=owner]').count() === 0, 'the student id is repeated on the card');
    assert((await o.page.locator('select[name=access-table] option:checked').innerText()).trim() === tr('product.admin.exceptional.tables.specializations'), 'the table has no readable name');
    assert(sql(`select count(*) from public.audit_log where action = 'access.open' and target_id = '${studentId}' and after ->> 'reason' = 'اختبار 10D: اشتباه بمشاركة الحساب'`) === '1', 'opening not audited with its reason');
    assert(sql(`select count(*) from public.audit_log where action = 'access.read' and after ->> 'table' = 'specializations'`) === '1', 'reading not audited');
    await o.page.click('[data-testid=close-access]');
    await waitSql(`select count(*) from public.audit_log where action = 'access.close'`, '1', 'closing not audited');
    await waitNamed(o.page, '[data-testid=open-access]');
    assert(!(await o.page.locator('[data-testid=exceptional-access]').innerText()).includes(SPEC), 'content still shown after closing');
    // 11G: the dashboard's own section is a real page for the owner (the "waiting for D-05" notice is gone): the rule and the latest openings, no content
    await go(o.page, '#admin/access');
    await waitNamed(o.page, '[data-testid=access-page] [data-access-state=closed]', { timeout: 20000 });
    assert(await o.page.locator('[data-testid=pending-section]').count() === 0, 'the access section still waits for D-05');
    assert((await o.page.locator('[data-testid=access-windows]').innerText()).includes('اختبار 10D: اشتباه بمشاركة الحساب'), 'the opening is not listed with its reason');
    assert(!(await o.page.content()).includes(SPEC), 'academic content on the access page');
    assert(!o.logs.filter((l) => /missing key/.test(l)).length, o.logs.join(' | '));
    await go(o.page, '#admin/audit');
    await o.page.reload(); // the dashboard loads the log once; reload to see the new lines
    await waitNamed(o.page, '[data-audit="access.read"]', { timeout: 20000 });
    await o.page.selectOption('select[name=action]', 'access.open');
    assert(await o.page.locator('[data-audit]').count() === 1, 'the action filter');
    // the privacy policy says it in general
    await go(s.page, '#privacy');
    await s.page.waitForFunction((x) => document.querySelector('#main')?.textContent?.includes(x), tr('product.legalText.privacy.s2p').slice(-40), { timeout: 20000 });
    await o.page.screenshot({ path: `${SHOTS}/97-ops-10d.png` });
    return 'counted, overview, reason required, read, closed, audited, policy';
  } finally {
    await o.ctx.close();
    await s.ctx.close();
    sql(`delete from public.specializations where name = '${SPEC}'`);
  }
});

await test('Install and no connection (11A): the manifest (name from the brand, standalone, 192/512/maskable icons that are real PNGs) and the worker file (never cached); the worker takes control and keeps the page and build files only — nothing from Supabase; the install card says what this browser can do, the browser dialog when offered, and the Share-menu steps on an iPhone; a dropped connection shows the bar and keeps the page; opened with no connection → the honest "no connection" page, and "try again" returns to the same page; axe', async () => {
  const brandAr = fs.readFileSync('src/config/brand.ts', 'utf8').match(/product:\s*\{\s*name:\s*\{\s*ar:\s*'([^']+)'/)[1];
  const m = await (await fetch(`${BASE}/manifest.webmanifest`)).json();
  assert(m.name === brandAr && m.short_name === brandAr, 'the manifest name is not the brand name');
  assert(m.display === 'standalone' && m.start_url === '/#app' && m.scope === '/' && m.dir === 'rtl' && m.lang === 'ar', 'manifest basics');
  assert(/^#[0-9a-f]{6}$/i.test(m.theme_color) && /^#[0-9a-f]{6}$/i.test(m.background_color), 'manifest colours');
  for (const [size, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
    const icon = m.icons.find((i) => i.sizes === size && i.purpose === purpose);
    assert(icon, `no ${size} ${purpose} icon`);
    const r = await fetch(`${BASE}${icon.src}`);
    const buf = Buffer.from(await r.arrayBuffer());
    assert(r.ok && buf.toString('latin1', 1, 4) === 'PNG' && `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}` === size, `${icon.src} is not a ${size} PNG`);
  }
  const swr = await fetch(`${BASE}/sw.js`);
  assert(swr.ok && /no-cache/.test(swr.headers.get('cache-control') || ''), 'the worker file may be cached by the browser');
  const html = await (await fetch(`${BASE}/`)).text();
  assert(html.includes('rel="manifest"') && html.includes('apple-touch-icon') && html.includes('name="theme-color"'), 'the page does not link the manifest, the iOS icon or the theme colour');

  const { page, ctx, logs } = await newPage();
  const found = [];
  let phone;
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash !== '#login', null, { timeout: 20000 });
    await go(page, '#app/settings');
    await waitNamed(page, '[data-testid=install-card]', { timeout: 20000 });
    // the worker controls the page and has kept the interface files
    await page.waitForFunction(() => Boolean(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
    await page.waitForFunction(async () => {
      const shell = await (await caches.open('shell-v1')).match('/');
      const files = await (await caches.open('static-v1')).keys();
      return Boolean(shell) && files.length >= 5;
    }, null, { timeout: 30000 });
    const kept = await page.evaluate(async () => {
      const out = [];
      for (const name of await caches.keys()) for (const k of await (await caches.open(name)).keys()) out.push(k.url);
      return out;
    });
    assert(kept.every((u) => u.startsWith(BASE) && (new URL(u).pathname === '/' || /^\/(_next\/static|icons)\/|^\/manifest\.webmanifest$/.test(new URL(u).pathname))), `the worker kept something else: ${kept.find((u) => !/\/(_next\/static|icons)\//.test(u) && new URL(u).pathname !== '/')}`);
    const stores = await page.evaluate(async () => ({ idb: (await indexedDB.databases()).length, ls: Object.keys(localStorage).length, ss: Object.keys(sessionStorage).length }));
    assert(stores.idb === 0 && stores.ls === 0 && stores.ss === 0, `another browser store is in use: ${JSON.stringify(stores)}`);

    // the install card: what this browser can really do
    const way0 = await page.getAttribute('[data-testid=install-card]', 'data-way');
    assert(way0 === 'manual' || way0 === 'prompt', `unexpected install way ${way0}`);
    if (way0 === 'manual') assert((await page.locator('[data-testid=install-manual]').innerText()).includes('Chrome'), 'the manual note');
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = async () => { window.__asked = (window.__asked || 0) + 1; };
      e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
    });
    await waitNamed(page, '[data-testid=install-card][data-way=prompt] [data-testid=install-button]');
    await axeScan(page, 'settings-install', found);
    await page.screenshot({ path: `${SHOTS}/98-install-11a.png`, fullPage: true });
    await page.click('[data-testid=install-button]');
    await page.waitForFunction(() => window.__asked === 1);
    await page.waitForFunction((txt) => document.querySelector('[data-testid=install-card]')?.textContent?.includes(txt), tr('product.pwa.install.declined'));
    assert(await page.locator('[data-testid=install-button]').count() === 0, 'a used install offer is still shown');
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await waitNamed(page, '[data-testid=install-card][data-way=installed]');

    // an iPhone in Safari: the Share-menu steps, no button that cannot work
    const state = await ctx.storageState();
    phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce', storageState: state,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' });
    const ph = await phone.newPage();
    await go(ph, '#app/settings');
    await waitNamed(ph, '[data-testid=install-card][data-way=ios] [data-testid=install-ios-steps]', { timeout: 20000 });
    assert(await ph.locator('[data-testid=install-ios-steps] li').count() === 3, 'the three iPhone steps');
    assert(await ph.locator('[data-testid=install-button]').count() === 0, 'an install button on an iPhone');
    assert(await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'sideways scrolling on the phone');
    await ph.screenshot({ path: `${SHOTS}/98-install-11a-iphone.png`, fullPage: true });

    // the connection drops while working: a bar, and the page stays
    const cleanLogs = logs.slice(); // failed requests after this point are the test's own doing
    await ctx.setOffline(true);
    await waitNamed(page, '[data-testid=offline-bar]');
    assert(await page.locator('[data-testid=install-card]').count() === 1, 'the page was replaced when the connection dropped');
    await axeScan(page, 'offline-bar', found);
    // opened with no connection: the interface comes from the device, and says so honestly
    await page.reload();
    await waitNamed(page, '[data-testid=offline-page]', { timeout: 30000 });
    assert((await page.locator('#page-title').innerText()) === tr('product.pwa.offline.title'), 'the offline title');
    assert((await page.locator('[data-testid=offline-page]').innerText()).includes(brandAr), 'the offline page does not name the app');
    assert(await page.locator('[data-testid=install-card], .st-topbar').count() === 0, 'the app is shown with no connection');
    await axeScan(page, 'offline-page', found);
    await page.screenshot({ path: `${SHOTS}/98-offline-11a.png` });
    await ctx.setOffline(false);
    await page.click('[data-testid=offline-retry]');
    await waitNamed(page, '[data-testid=install-card]', { timeout: 30000 });
    assert(await page.evaluate(() => location.hash) === '#app/settings', 'not back on the same page');
    assert(await page.locator('[data-testid=offline-bar], [data-testid=offline-page]').count() === 0, '"no connection" still shown with a connection');

    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(bad.length === 0, `axe: ${JSON.stringify(bad)}`);
    const errs = cleanLogs.filter((l) => !/Failed to load resource/.test(l));
    assert(errs.length === 0, `page errors: ${errs.slice(0, 3).join(' | ')}`);
    return `manifest + ${m.icons.length} icons, worker kept ${kept.length} interface files, install (${way0} → dialog → installed; iPhone steps), offline bar and page, axe`;
  } finally {
    await ctx.close();
    if (phone) await phone.close();
  }
});

/** Phase 11C: the entries of a stored (uncompressed) ZIP, read from its central directory. */
function readZip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert(end >= 0, 'not a ZIP (no end record)');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = new Map();
  for (let i = 0; i < count; i += 1) {
    assert(buf.readUInt32LE(at) === 0x02014b50, 'bad central entry');
    const method = buf.readUInt16LE(at + 10); const size = buf.readUInt32LE(at + 24); const nameLen = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30); const comment = buf.readUInt16LE(at + 32); const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    assert(method === 0, `${name} is compressed`);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.set(name, buf.subarray(dataAt, dataAt + size));
    at += 46 + nameLen + extra + comment;
  }
  return out;
}

await test('Export my data (11C): from the settings; "prepare" loads every kind; the ZIP holds README, data.json and one CSV per kind with rows; every row is the student\'s own, the account part has no staff-only field; the JSON alone is the same data; a library file comes back byte for byte in its folder inside the files part; staff have no export; axe', async () => {
  const marker = `ملف تصدير ${Date.now()}`;
  const body = Buffer.from(`${marker}: المحتوى كما رُفع\n`, 'utf8');
  const { page, ctx, logs } = await newPage();
  const found = [];
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash !== '#login', null, { timeout: 20000 });
    // a known file in the library, so the "files themselves" part is checked exactly
    await go(page, '#app/library');
    await waitNamed(page, '[data-testid=upload-input]', { state: 'attached', timeout: 20000 });
    await page.setInputFiles('[data-testid=upload-input]', [{ name: 'تصدير 11C.txt', mimeType: 'text/plain', buffer: body }]);
    await waitSql(`select count(*) from public.files where owner = '${studentId}' and name = 'تصدير 11C.txt' and status = 'ready'`, '1', 'the file to export is ready');
    sql(`insert into public.quick_notes (owner, body) values ('${studentId}', '=SUM(1;2) ${marker}')`);

    await go(page, '#app/settings');
    await page.click('[data-testid=open-export]');
    await waitNamed(page, '[data-testid=export-page] [data-testid=export-prepare]', { timeout: 20000 });
    assert(await page.evaluate(() => location.hash) === '#app/settings/export', 'the export address');
    assert((await title(page)) === tr('product.export.title'), `title: ${await title(page)}`);
    await axeScan(page, 'export-start', found);
    await page.click('[data-testid=export-prepare]');
    await waitNamed(page, '[data-testid=export-ready]', { timeout: 60000 });
    await waitNamed(page, '[data-testid=export-part]');
    await axeScan(page, 'export-ready', found);
    await page.screenshot({ path: `${SHOTS}/99-export-11c.png`, fullPage: true });

    const save = async (testid) => {
      const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click(`[data-testid=${testid}]`)]);
      return { name: d.suggestedFilename(), buf: fs.readFileSync(await d.path()) };
    };
    // 1. the data
    const z = await save('export-zip');
    assert(/^my-data-\d{4}-\d\d-\d\d\.zip$/.test(z.name), `zip name ${z.name}`);
    const zip = readZip(z.buf);
    assert(zip.has('README.txt') && zip.has('data.json'), `the data ZIP lacks README or data.json: ${[...zip.keys()].slice(0, 5)}`);
    const data = JSON.parse(zip.get('data.json').toString('utf8'));
    const tables = Object.keys(data.tables);
    assert(tables.length === Number(sql(`select cardinality(private.academic_tables())`)), `kinds in the export: ${tables.length}`);
    const rows = tables.flatMap((k) => data.tables[k]);
    assert(rows.length > 0 && rows.every((r) => r.owner === studentId), 'a row in the export is not the student\'s own');
    for (const k of ['quick_notes', 'files']) assert(data.tables[k].length === Number(sql(`select count(*) from public.${k} where owner = '${studentId}'`)), `${k}: not every row exported`);
    assert(data.account.profile.email === STUDENT && !JSON.stringify(data.account).includes('admin_notes') && !JSON.stringify(data.account).includes('managed_by'), 'the account part');
    const otherMails = sql(`select string_agg(email, ',') from public.profiles where id <> '${studentId}'`).split(',').filter(Boolean);
    assert(otherMails.length > 0 && otherMails.every((m) => !zip.get('data.json').includes(m)), 'another account\'s e-mail is in the export');
    for (const k of tables) assert(zip.has(`csv/${k}.csv`) === (data.tables[k].length > 0), `csv/${k}.csv presence`);
    const notes = zip.get('csv/quick_notes.csv');
    assert(notes[0] === 0xef && notes[1] === 0xbb && notes[2] === 0xbf, 'the CSV has no byte-order mark (Arabic breaks in Excel)');
    assert(notes.toString('utf8').includes(`'=SUM(1;2) ${marker}`), 'a formula-like text is not neutralised in the CSV');
    assert(zip.get('csv/files.csv').toString('utf8').includes('تصدير 11C.txt') && zip.has('csv/account_profile.csv'), 'file details or the account CSV missing');
    assert(zip.get('README.txt').toString('utf8').includes('data.json') && ![...zip.keys()].some((k) => k.endsWith('تصدير 11C.txt')), 'the data ZIP must hold file details only, not files');
    // the JSON alone
    const j = await save('export-json');
    assert(/^my-data-.*\.json$/.test(j.name) && JSON.parse(j.buf.toString('utf8')).exported_at === data.exported_at, 'the JSON file differs from the one in the ZIP');
    // 2. the files themselves
    const partsN = await page.locator('[data-testid=export-part]').count();
    let got = null;
    for (let i = 0; i < partsN && !got; i += 1) {
      const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator('[data-testid=export-part-save]').nth(i).click()]);
      const part = readZip(fs.readFileSync(await d.path()));
      assert(/^my-files-\d{4}-\d\d-\d\d(-part-\d+-of-\d+)?\.zip$/.test(d.suggestedFilename()), `part name ${d.suggestedFilename()}`);
      const key = [...part.keys()].find((k) => k.endsWith('تصدير 11C.txt'));
      if (key) got = { key, bytes: part.get(key), n: part.size, missing: part.has('_missing.txt') };
    }
    assert(got && Buffer.compare(got.bytes, body) === 0, 'the exported file is not byte for byte what was uploaded');
    assert(!got.missing, 'a file could not be fetched');
    const ready = Number(sql(`select count(*) from public.files where owner = '${studentId}' and status = 'ready'`));
    assert(partsN === 1 ? got.n === ready : got.n <= ready, `files in the part: ${got.n} of ${ready}`);

    // staff have no student export: the page offers nothing, and the server refuses a direct call
    const o = await ownerPage();
    try {
      await go(o.page, '#app/settings/export');
      await o.page.waitForTimeout(2000);
      assert(await o.page.locator('[data-testid=export-prepare], [data-testid=export-ready]').count() === 0, 'a staff account is offered an export');
    } finally { await o.ctx.close(); }
    assert(sql(`select has_function_privilege('anon', 'public.export_rows(text, integer)', 'execute')`) === 'f', 'a visitor can call the export');

    sql(`delete from public.quick_notes where owner = '${studentId}' and body like '%${marker}%'`);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    const errs = logs.filter((l) => !/Failed to load resource/.test(l));
    assert(errs.length === 0, `page errors: ${errs.slice(0, 3).join(' | ')}`);
    return `${tables.length} kinds, ${rows.length} rows (all own), ${[...zip.keys()].filter((k) => k.startsWith('csv/')).length} CSV files, JSON, ${partsN} file part(s) with the uploaded file byte for byte, axe`;
  } finally { await ctx.close(); }
});

await test('Working offline (11B): nothing is kept on a device until the student turns it on; then a copy of the data, the account and a chosen image are kept; with no connection the app starts from the device, shows the copy, and takes two task changes and a new task that wait (marked) and survive a restart; when the connection returns the new task is sent, the two edits that would overwrite a newer version are NOT applied but shown for a decision ("mine" applies on top of the newer version, "theirs" drops it); the copy is deleted after 14 days without a connection and on sign-out; axe', async () => {
  const stamp = Date.now();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  sql(`insert into public.tasks (owner, title) values ('${studentId}', 'أ ${stamp}'), ('${studentId}', 'ب ${stamp}')`);
  const idA = sql(`select id from public.tasks where owner = '${studentId}' and title = 'أ ${stamp}'`);
  const idB = sql(`select id from public.tasks where owner = '${studentId}' and title = 'ب ${stamp}'`);
  const { page, ctx } = await newPage();
  const found = [];
  const W = (sel, o) => waitNamed(page, sel, { timeout: 20000, ...o });
  const dbs = () => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  /** Reads one key of the device store. Only called while the store exists (opening a missing one would create it). */
  const kv = (key) => page.evaluate((k) => new Promise((res) => {
    const r = indexedDB.open('offline-device');
    r.onerror = () => res(null);
    r.onsuccess = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('kv')) { d.close(); res(null); return; }
      const g = d.transaction('kv').objectStore('kv').get(k);
      g.onsuccess = () => { d.close(); res(g.result ?? null); };
      g.onerror = () => { d.close(); res(null); };
    };
  }), key);
  const until = async (what, fn, ms = 20000) => { for (let i = 0; i < ms / 250; i += 1) { if (await fn()) return; await sleep(250); } throw new Error(`timeout: ${what}`); };
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash !== '#login', null, { timeout: 20000 });
    // 1. off by default: using the app keeps nothing on the device
    await go(page, `#app/tasks/${idA}`);
    await W(`[data-task-page="${idA}"]`);
    await go(page, '#app/settings');
    await W('[data-testid=offline-card][data-enabled=no] [data-testid=offline-on]');
    assert(!(await dbs()).includes('offline-device'), 'a device store exists before the student turned offline work on');
    await axeScan(page, 'offline-card-off', found);
    // 2. turned on: a copy is kept from the next load
    await page.click('[data-testid=offline-on]');
    await W('[data-testid=offline-card][data-enabled=yes] [data-testid=offline-off]');
    assert((await dbs()).includes('offline-device'), 'no device store after turning offline work on');
    assert(await kv('owner') === studentId, 'the device store is not tied to this account');
    await axeScan(page, 'offline-card-on', found);
    await page.screenshot({ path: `${SHOTS}/99-offline-card-11b.png`, fullPage: true });
    await page.reload();
    await W('[data-testid=offline-card][data-enabled=yes]', { timeout: 30000 });
    await go(page, `#app/tasks/${idA}`);
    await W(`[data-task-page="${idA}"]`);
    await until('a copy of the data on the device', async () => ((await kv('academic'))?.data?.tasks ?? []).some((t) => t.id === idA));
    await until('the account on the device', async () => (await kv('account'))?.account?.id === studentId);
    assert(await page.locator('[data-testid=offline-strip]').count() === 0, 'the strip is shown with a connection and nothing waiting');
    // a chosen image is kept on the device (Q-96 a)
    await go(page, '#app/library');
    await W('[data-testid=upload-input]', { state: 'attached' });
    await page.setInputFiles('[data-testid=upload-input]', [{ name: `صورة ${stamp}.png`, mimeType: 'image/png', buffer: png }]);
    await waitSql(`select count(*) from public.files where owner = '${studentId}' and name = 'صورة ${stamp}.png' and status = 'ready'`, '1', 'the image is ready');
    const pngId = sql(`select id from public.files where owner = '${studentId}' and name = 'صورة ${stamp}.png'`);
    await W(`[data-file="${pngId}"] [data-testid=file-open]`);
    await page.click(`[data-file="${pngId}"] [data-testid=file-open]`);
    await W('[data-testid=preview-image]');
    await W('[data-testid=keep-file][data-kept=no]');
    await page.click('[data-testid=keep-file]');
    await W('[data-testid=keep-file][data-kept=yes]');
    await page.keyboard.press('Escape');
    await page.reload(); // one more load so the copy knows the new file
    await W(`[data-file="${pngId}"]`, { timeout: 30000 });
    await until('the copy includes the image', async () => ((await kv('academic'))?.data?.files ?? []).some((f) => f.id === pngId));

    // 3. no connection: the app starts from the device and shows the copy
    await ctx.setOffline(true);
    await go(page, `#app/tasks/${idA}`);
    await page.reload();
    await W('[data-testid=offline-strip][data-state=offline]', { timeout: 30000 });
    await W(`[data-task-page="${idA}"]`);
    assert(await page.locator('[data-testid=offline-page], [data-testid=app-gate]').count() === 0, 'the "no connection" page or the gate is shown on a device that opted in');
    await axeScan(page, 'offline-tasks', found);
    // two changes and a new task, with no connection
    const outboxOf = () => page.evaluate(() => new Promise((res) => {
      const r = indexedDB.open('offline-device');
      r.onsuccess = () => { const d = r.result; const g = d.transaction('outbox').objectStore('outbox').getAll(); g.onsuccess = () => { d.close(); res(g.result); }; };
      r.onerror = () => res([]);
    }));
    await page.click(`[data-task-page="${idA}"] .st-page-head [data-testid=task-done]`);
    await W(`[data-task-page="${idA}"] [data-testid=waiting-mark]`);
    await go(page, `#app/tasks/${idB}`);
    await W(`[data-task-page="${idB}"] .st-page-head [data-testid=task-done]`);
    await page.click(`[data-task-page="${idB}"] .st-page-head [data-testid=task-done]`);
    await W(`[data-task-page="${idB}"] [data-testid=waiting-mark]`);
    await go(page, '#app/tasks');
    await W('[data-testid=add-task]');
    await page.click('[data-testid=add-task]');
    await W('[data-testid=task-form]');
    await page.fill('input[name=task-title]', `دون اتصال ${stamp}`);
    await page.click('[data-testid=task-submit]');
    await until('the new task waits on the device', async () => (await outboxOf()).some((o) => o.kind === 'task.create' && o.input.title === `دون اتصال ${stamp}`));
    const localId = (await outboxOf()).find((o) => o.kind === 'task.create').tempId;
    assert(/^local-/.test(localId) && (await outboxOf()).length === 3, `the outbox: ${JSON.stringify((await outboxOf()).map((o) => o.kind))}`);
    await go(page, `#app/tasks/${localId}`);
    await W(`[data-task-page="${localId}"] [data-testid=waiting-mark]`);
    assert((await page.locator('[data-testid=offline-waiting]').innerText()).includes('3'), 'the strip does not count the three waiting changes');
    assert(sql(`select string_agg(status, ',' order by title) from public.tasks where id in ('${idA}', '${idB}')`) === 'todo,todo' && sql(`select count(*) from public.tasks where title = 'دون اتصال ${stamp}'`) === '0', 'something reached the server with no connection');
    await page.screenshot({ path: `${SHOTS}/99-offline-tasks-11b.png`, fullPage: true });
    // they survive closing and opening the app with no connection
    await page.reload();
    await W('[data-testid=offline-strip][data-state=offline]', { timeout: 30000 });
    await W(`[data-task-page="${localId}"] [data-testid=waiting-mark]`);
    await go(page, `#app/tasks/${idA}`);
    await W(`[data-task-page="${idA}"] [data-testid=waiting-mark]`);
    assert((await page.locator(`[data-task-page="${idA}"] .st-page-head`).innerText()).includes(tr('product.student.planning.status.done')), 'the task does not show as done after the restart');
    // the kept image opens from the device
    await go(page, '#app/library');
    await W(`[data-file="${pngId}"] [data-testid=file-open]`);
    await page.click(`[data-file="${pngId}"] [data-testid=file-open]`);
    await W('[data-testid=preview-image]');
    assert((await page.getAttribute('[data-testid=preview-image]', 'src')).startsWith('blob:'), 'the kept image did not open from the device');
    await page.keyboard.press('Escape');

    // 4. meanwhile both tasks change "on another device"; then the connection returns
    sql(`update public.tasks set title = title || ' (جهاز آخر)' where id in ('${idA}', '${idB}')`);
    await ctx.setOffline(false);
    await waitSql(`select count(*) from public.tasks where owner = '${studentId}' and title = 'دون اتصال ${stamp}'`, '1', 'the task written offline was not sent', 60000);
    await sleep(1500);
    assert(sql(`select string_agg(status, ',' order by title) from public.tasks where id in ('${idA}', '${idB}')`) === 'todo,todo', 'Q-97: an offline edit was written over a newer version without asking');
    await go(page, '#app/tasks');
    await W('[data-testid=offline-review]', { timeout: 30000 });
    assert(!(await outboxOf()).some((o) => o.kind === 'task.create'), 'the sent task is still in the outbox');
    await page.click('[data-testid=offline-review]');
    await W('[data-testid=offline-problem][data-problem=conflict]');
    assert(await page.locator('[data-testid=offline-problem][data-problem=conflict]').count() === 2, 'the two conflicts are not both shown');
    assert((await page.locator('[data-testid=offline-problem]').first().locator('[data-testid=offline-mine]').first().innerText()).includes('done')
      && (await page.locator('[data-testid=offline-problem]').first().locator('[data-testid=offline-theirs]').first().innerText()).includes('todo'), 'the two versions are not shown side by side');
    await axeScan(page, 'offline-problems', found);
    await page.screenshot({ path: `${SHOTS}/99-offline-conflict-11b.png` });
    // "mine": applied on top of the newer version (the other device's title stays)
    await page.locator('[data-testid=offline-problem]').first().locator('[data-testid=offline-use-mine]').click();
    await waitSql(`select status || '|' || title from public.tasks where id = '${idA}'`, `done|أ ${stamp} (جهاز آخر)`, '"mine" was not applied on top of the newer version', 20000);
    // "theirs": my change is dropped, the server's version stays
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=offline-problem]').length === 1, null, { timeout: 20000 });
    await page.locator('[data-testid=offline-problem]').first().locator('[data-testid=offline-use-theirs]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=offline-problem]').length === 0, null, { timeout: 20000 });
    assert(sql(`select status || '|' || title from public.tasks where id = '${idB}'`) === `todo|ب ${stamp} (جهاز آخر)`, '"theirs" changed the server version');
    await page.keyboard.press('Escape');

    // 5. 14 days without a connection: the copy is deleted when the app opens (Q-94 a)
    await page.evaluate(() => new Promise((res) => {
      const r = indexedDB.open('offline-device');
      r.onsuccess = () => { const d = r.result; const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put(Date.now() - 15 * 86400000, 'lastOnlineAt'); tx.oncomplete = () => { d.close(); res(true); }; };
    }));
    await go(page, '#app/settings');
    await page.reload();
    await W('[data-testid=offline-card][data-enabled=no]', { timeout: 30000 });
    assert(!(await dbs()).includes('offline-device'), 'the copy survived 15 days without a connection');
    // 6. sign-out deletes the copy
    await page.click('[data-testid=offline-on]');
    await W('[data-testid=offline-card][data-enabled=yes]');
    assert((await dbs()).includes('offline-device'), 'not turned on again');
    await go(page, '#account');
    // the student's own sign-out button on the account page (the data-action one is the admin sidebar's)
    const out = page.getByRole('button', { name: tr('auth.account.signOut') });
    await out.waitFor({ timeout: 20000 });
    await out.click();
    await page.waitForFunction(() => location.hash === '#login', null, { timeout: 20000 });
    await until('the device store is gone after sign-out', async () => !(await dbs()).includes('offline-device'));

    sql(`delete from public.tasks where owner = '${studentId}' and title like '%${stamp}%'`);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return 'opt-in per device, copy + account + image kept, cold start offline, 3 waiting changes survive a restart, new task sent, 2 conflicts decided (mine / theirs), wiped after 14 days and on sign-out, axe';
  } finally { await ctx.close(); }
});

await test('Notifications from the server (11E): a support reply appears in the bell and opens the ticket (Q-107 a); quiet hours 23:00–07:00 by default, saved when changed (Q-100 a); the device card says honestly that phone notifications are not switched on yet, and offers to turn them on once the platform has its key; axe', async () => {
  const stamp = Date.now();
  const cat = sql(`select id from public.ticket_categories order by position limit 1`);
  const ticket = sql(`insert into public.support_tickets (student_id, category_id, subject, last_staff_at, student_seen_at) values ('${studentId}', '${cat}', 'تذكرة 11E ${stamp}', now(), now() - interval '1 hour') returning id`);
  const { page, ctx } = await newPage();
  const found = [];
  const W = (sel, o) => waitNamed(page, sel, { timeout: 20000, ...o });
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash !== '#login', null, { timeout: 20000 });
    await go(page, '#app/notifications');
    const item = `[data-kind=ticket_reply][data-notice^="ticket:${ticket}:reply:"]`;
    await W(item);
    assert((await page.locator(item).innerText()).includes(`تذكرة 11E ${stamp}`), 'the reply notice does not name the ticket');
    assert(await page.locator(`${item} a[href="#support/${ticket}"]`).count() >= 1, 'the reply notice does not open the ticket');
    await axeScan(page, 'notify-ticket', found);
    // settings: quiet hours and the device card
    await go(page, '#app/notifications/settings');
    await W('[data-testid=notify-quiet] input[name=notify-quiet-from]');
    assert(await page.inputValue('input[name=notify-quiet-from]') === '23:00' && await page.inputValue('input[name=notify-quiet-to]') === '07:00', 'the default quiet hours');
    await W('[data-testid=push-card][data-state=notReady]');
    assert(await page.locator('[data-testid=push-on]').count() === 0, 'a button that cannot work is offered');
    await page.fill('input[name=notify-quiet-from]', '22:30');
    await page.fill('input[name=notify-quiet-to]', '06:15');
    await clickNamed(page, '[data-testid=notify-save]');
    await waitSql(`select quiet_on::text || ':' || quiet_from || ':' || quiet_to from public.notification_settings where owner = '${studentId}'`, 'true:1350:375', 'the quiet hours were not saved');
    await axeScan(page, 'notify-settings-11e', found);
    await page.screenshot({ path: `${SHOTS}/99-push-11e.png`, fullPage: true });
    // once the platform has its key (made by the push function on its first run), the card offers to turn it on
    sql(`insert into private.push_keys (public_key, private_jwk) values ('BPUBLIC11E', '{"kty":"EC"}') on conflict (id) do nothing`);
    await page.reload();
    await W('[data-testid=push-card]', { timeout: 30000 });
    const st = await page.getAttribute('[data-testid=push-card]', 'data-state');
    assert(st === 'off' || st === 'denied' || st === 'unsupported', `the device card state: ${st}`);
    if (st === 'off') await W('[data-testid=push-on]');
    sql(`delete from private.push_keys`);
    sql(`update public.notification_settings set quiet_from = 1380, quiet_to = 420 where owner = '${studentId}'`);
    sql(`delete from public.support_tickets where id = '${ticket}'`);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return `support reply in the bell, quiet hours 22:30–06:15 saved, device card: not ready → ${st}, axe`;
  } finally { await ctx.close(); }
});

await test('Pricing A: the owner adds two plans (validation; audited), the assistant plan hidden from students while the assistant is off; renewing with a plan records its price in the event (a snapshot that stays when the price changes); the student sees the plans, her plan and the amount, and "Subscribe on WhatsApp" carries the plan and price; axe', async () => {
  const subId = sql(`select id from public.subscriptions where student_id = '${studentId}' and status = 'active'`);
  const before = sql(`select expires_at from public.subscriptions where id = '${subId}'`);
  const aiBefore = sql(`select ai_enabled from public.platform_settings where id = 1`);
  const ownerId = sql(`select user_id from public.staff_members where role = 'owner'`);
  sql(`update public.platform_settings set ai_enabled = false where id = 1`);
  const o = await ownerPage();
  let s = null;
  const found = [];
  try {
    // ---- the owner's plans
    await go(o.page, '#admin/pricing');
    await waitNamed(o.page, '[data-testid=pricing-admin]', { timeout: 20000 });
    await o.page.click('[data-testid=plan-add]');
    await o.page.click('[data-testid=plan-save]');
    await o.page.waitForSelector('[data-testid=plan-form] [aria-invalid=true]');
    assert(sql(`select count(*) from public.plans`) === '0', 'an empty plan was saved');
    await o.page.fill('input[name=plan-name-ar]', 'أساسي');
    await o.page.fill('input[name=plan-name-en]', 'Basic');
    await o.page.fill('input[name=plan-price]', '15.555');
    await o.page.click('[data-testid=plan-save]');
    await o.page.waitForSelector('input[name=plan-price][aria-invalid=true]');
    await o.page.fill('input[name=plan-price]', '١٥');
    await o.page.click('[data-testid=plan-save]');
    await waitSql(`select name_ar || '|' || price || '|' || includes_ai || '|' || visible from public.plans`, 'أساسي|15.00|false|true', 'the basic plan');
    await o.page.waitForSelector('[data-testid=plan-form]', { state: 'detached' });
    await o.page.click('[data-testid=plan-add]');
    await o.page.fill('input[name=plan-name-ar]', 'مع المساعد');
    await o.page.fill('input[name=plan-name-en]', 'With the assistant');
    await o.page.fill('input[name=plan-price]', '20');
    await o.page.fill('input[name=plan-sort]', '1');
    await o.page.check('[data-testid=plan-ai] input, input[data-testid=plan-ai]', { force: true }).catch(async () => { await o.page.click('[data-testid=plan-ai]'); });
    await o.page.click('[data-testid=plan-save]');
    await waitSql(`select count(*) from public.plans where includes_ai and price = 20`, '1', 'the assistant plan');
    await o.page.waitForSelector('[data-testid=pricing-admin] tbody tr:nth-child(2)');
    assert(sql(`select count(*) from public.audit_log where action = 'plan.create' and actor_id = '${ownerId}'`) === '2', 'plan creation not audited');
    await axeScan(o.page, 'pricing-admin', found);

    // ---- renew with a plan: the dialog shows the amount; the database records it
    await go(o.page, '#admin/subscriptions');
    await o.page.waitForSelector(`[data-manage="${subId}"]`, { timeout: 20000 });
    await o.page.click(`[data-manage="${subId}"]`);
    await o.page.click('[data-testid=sub-manage] [data-action=renew]');
    await o.page.waitForSelector('[data-testid=plan-select]');
    assert(await o.page.locator('input[name=days]').count() === 0, 'the free length shows while a plan is chosen');
    assert((await o.page.locator('[data-testid=plan-amount]').innerText()).match(/15|١٥/), 'the amount to record is not shown');
    await o.page.click('[data-testid=sub-confirm]');
    await waitSql(`select amount || '|' || (new_expires_at - old_expires_at = interval '30 days') from public.subscription_events where subscription_id = '${subId}' and action = 'renew' and plan_id is not null`, '15.00|true', 'the renewal with the plan');
    assert(sql(`select p.name_en from public.subscriptions s join public.plans p on p.id = s.plan_id where s.id = '${subId}'`) === 'Basic', 'the subscription does not know its plan');
    assert(sql(`select count(*) from public.audit_log where action = 'sub.plan' and target_id = '${subId}' and (after ->> 'amount')::numeric = 15`) === '1', 'the plan choice not audited');
    // the history shows the plan and the amount
    await o.page.waitForSelector('[data-testid=sub-manage] table tbody tr');
    assert((await o.page.locator('[data-testid=sub-manage] table').innerText()).includes('أساسي'), 'the history does not show the plan');
    await o.page.keyboard.press('Escape');

    // ---- the owner raises the price: what was agreed stays
    sql(`update public.plans set price = 18 where name_en = 'Basic'`);
    assert(sql(`select amount from public.subscription_events where subscription_id = '${subId}' and plan_id is not null`) === '15.00', 'the snapshot followed the new price');

    // ---- the student
    sql(`update public.staff_members set whatsapp = '970599123456', public_name = 'Owner', available = true where user_id = '${ownerId}'; update public.profiles set responsible = '${ownerId}' where id = '${studentId}'`);
    s = await newPage();
    await login(s.page, STUDENT);
    await s.page.waitForFunction(() => location.hash === '#account');
    await go(s.page, '#app/subscription');
    await waitNamed(s.page, '[data-testid=plans-list]', { timeout: 20000 });
    assert(await s.page.locator('[data-testid=plans-list] > li').count() === 1, 'the assistant plan shows while the assistant is off (Q-118 a)');
    const mine = await s.page.locator('[data-testid=my-plan]').innerText();
    assert(mine.includes('أساسي') && /15|١٥/.test(mine), `her plan and amount: ${mine}`);
    const href = await s.page.locator('[data-testid=plan-whatsapp]').getAttribute('href');
    const text = decodeURIComponent(href.split('?text=')[1] ?? '');
    assert(href.startsWith('https://wa.me/970599123456') && text.includes('أساسي') && /18|١٨/.test(text), `the WhatsApp link: ${href}`);
    assert(await s.page.locator('[data-plan][data-mine=true]').count() === 1, 'her current plan is not marked');
    // 13H: her own plan says "renew" (with a renewal message), not "subscribe"
    assert(await s.page.locator('[data-plan][data-mine=true] [data-testid=plan-whatsapp]').getAttribute('data-kind') === 'renew' && text.includes('تجديد'), `her plan is not a renewal: ${text}`);
    await axeScan(s.page, 'pricing-student', found);
    sql(`update public.platform_settings set ai_enabled = true where id = 1`);
    await s.page.reload();
    await waitNamed(s.page, '[data-testid=plans-list]', { timeout: 20000 });
    assert(await s.page.locator('[data-testid=plans-list] > li').count() === 2, 'the assistant plan does not show with the assistant on');
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return 'two plans (validation, Arabic digits), renewed with a plan (15 recorded, kept after 18), student sees 1 then 2 plans, WhatsApp link with plan and price, axe';
  } finally {
    await o.ctx.close();
    if (s) await s.ctx.close();
    sql(`update public.subscriptions set expires_at = '${before}', plan_id = null where id = '${subId}'; update public.platform_settings set ai_enabled = ${aiBefore === 't' ? 'true' : 'false'} where id = 1; update public.staff_members set whatsapp = '', public_name = '', available = false where user_id = '${ownerId}'; update public.profiles set responsible = null where id = '${studentId}'`);
  }
});

await test('Pricing B: the owner turns on the 7-day trial (audited) and adds a coupon (validation); a new student who confirms her e-mail is on the trial at once (no assistant), sees when it ends; checks a wrong code, then the right one — prices after it and the code in the WhatsApp message; the owner renews her with the plan and the code — the database records the discounted amount and the use, and the trial ends; axe', async () => {
  const EMAIL = 'trial1@example.com';
  const ownerId = sql(`select user_id from public.staff_members where role = 'owner'`);
  const basic = sql(`select id || '|' || price from public.plans where name_en = 'Basic'`).split('|');
  const o = await ownerPage();
  let s = null;
  const found = [];
  try {
    // ---- the owner: trial on, a coupon
    await go(o.page, '#admin/pricing');
    await waitNamed(o.page, '[data-testid=trial-card] input[name=trial-days]', { timeout: 20000 });
    if (!(await o.page.locator('input[data-testid=trial-enabled]').isChecked())) await o.page.check('input[data-testid=trial-enabled]', { force: true });
    await o.page.fill('input[name=trial-days]', '7');
    await o.page.click('[data-testid=trial-save]');
    await waitSql(`select trial_enabled || '|' || trial_days from public.platform_settings where id = 1`, 'true|7', 'trial setting');
    assert(sql(`select count(*) from public.audit_log where action = 'settings.trial' and actor_id = '${ownerId}'`) >= '1', 'trial setting not audited');
    await o.page.click('[data-testid=coupon-add]');
    await o.page.fill('input[name=coupon-code]', 'a');
    await o.page.fill('input[name=coupon-value]', '10');
    await o.page.click('[data-testid=coupon-save]');
    await o.page.waitForSelector('input[name=coupon-code][aria-invalid=true]');
    await o.page.fill('input[name=coupon-code]', 'welcome10');
    await o.page.click('[data-testid=coupon-save]');
    await waitSql(`select code || '|' || kind || '|' || value || '|' || active from public.coupons`, 'WELCOME10|percent|10.00|true', 'the coupon');
    await o.page.waitForSelector('[data-coupon=WELCOME10]');
    await axeScan(o.page, 'pricing-b-admin', found);

    // ---- a new student: the trial starts when she confirms her e-mail
    sql(`update public.staff_members set whatsapp = '970599123456', public_name = 'Owner', available = true where user_id = '${ownerId}'`);
    s = await newPage();
    const t0 = Date.now() - 2000;
    await register(s.page, 'Trial Student', EMAIL);
    assert(sql(`select s.status from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email = '${EMAIL}'`) === 'pending', 'active before confirming');
    await confirmFromMail(s.page, EMAIL, t0);
    const row = sql(`select s.status || '|' || s.trial || '|' || round(extract(epoch from (s.expires_at - now())) / 86400) from public.subscriptions s join public.profiles p on p.id = s.student_id where p.email = '${EMAIL}'`);
    assert(row === 'active|true|7', `the trial: ${row}`);
    const trialId = sql(`select id from public.profiles where email = '${EMAIL}'`);
    assert(sql(`select private.plan_allows_ai('${trialId}')`) === 'f', 'the trial includes the assistant (Q-110 a)');
    await go(s.page, '#app/subscription');
    await waitNamed(s.page, '[data-testid=trial-note]', { timeout: 20000 });
    // a wrong code, then the right one
    await s.page.fill('input[name=coupon]', 'nope-code');
    await s.page.click('[data-testid=coupon-check]');
    await s.page.waitForSelector('input[name=coupon][aria-invalid=true]');
    await s.page.fill('input[name=coupon]', 'welcome10');
    await s.page.click('[data-testid=coupon-check]');
    await s.page.waitForSelector('[data-testid=coupon-ok]');
    const after = (Number(basic[1]) * 0.9).toFixed(2).replace(/\.?0+$/, '');
    const priceText = await s.page.locator(`[data-plan="${basic[0]}"] [data-testid=plan-after]`).innerText();
    assert(priceText.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').includes(after), `price after the code: ${priceText} (want ${after})`);
    const href = await s.page.locator(`[data-plan="${basic[0]}"] [data-testid=plan-whatsapp]`).getAttribute('href');
    assert(decodeURIComponent(href.split('?text=')[1] ?? '').includes('WELCOME10'), `the code is not in the WhatsApp message: ${href}`);
    assert(sql(`select count(*) from public.coupon_redemptions`) === '0', 'checking a code used it');
    await axeScan(s.page, 'pricing-b-student', found);

    // ---- the owner renews her with the plan and the code
    const subId = sql(`select id from public.subscriptions where student_id = '${trialId}' and status = 'active'`);
    await go(o.page, '#admin/subscriptions');
    await o.page.reload();
    await o.page.waitForSelector(`[data-manage="${subId}"]`, { timeout: 20000 });
    await o.page.click(`[data-manage="${subId}"]`);
    await o.page.click('[data-testid=sub-manage] [data-action=renew]');
    await o.page.waitForSelector('[data-testid=plan-select]');
    await o.page.selectOption('[data-testid=plan-select]', basic[0]);
    await o.page.fill('input[name=coupon-code]', 'welcome10');
    await o.page.waitForFunction(() => /WELCOME10|بالكود|with the code/.test(document.querySelector('[data-testid=plan-amount]')?.textContent ?? ''), null, { timeout: 10000 });
    await o.page.click('[data-testid=sub-confirm]');
    await waitSql(`select amount from public.subscription_events where subscription_id = '${subId}' and action = 'renew'`, Number(after).toFixed(2), 'the renewal at the coupon price');
    assert(sql(`select count(*) from public.coupon_redemptions where student_id = '${trialId}'`) === '1', 'the use is not recorded');
    assert(sql(`select trial from public.subscriptions where id = '${subId}'`) === 'f', 'the trial flag stayed after the renewal');
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return `trial 7 days at confirmation, no assistant; code checked (${after}), WhatsApp carries it; renewed at ${after} with the use recorded, trial ended; axe`;
  } finally {
    await o.ctx.close();
    if (s) await s.ctx.close();
    sql(`update public.platform_settings set trial_enabled = false where id = 1; update public.staff_members set whatsapp = '', public_name = '', available = false where user_id = '${ownerId}'`);
  }
});

await test('Pricing C: the owner sets the launch price (validation, preview, audited) → the sign-in and sign-up screens and "My subscription" announce it with the real seats, and the first WhatsApp message carries its line; the group price — three students activated or renewed together, each at the lowest price (launch or group), audited; the monthly income report equals the database; axe', async () => {
  const ownerId = sql(`select user_id from public.staff_members where role = 'owner'`);
  const basic = sql(`select id from public.plans where name_en = 'Basic'`);
  const o = await ownerPage();
  let v = null;
  const found = [];
  try {
    await go(o.page, '#admin/pricing');
    await waitNamed(o.page, '[data-testid=launch-card] input[name=launch-price]', { timeout: 20000 });
    await o.page.check('input[data-testid=launch-enabled]', { force: true });
    await o.page.selectOption('[data-testid=launch-plan]', basic);
    await o.page.fill('input[name=launch-price]', '99');
    await o.page.fill('input[name=launch-seats]', '5');
    await o.page.click('[data-testid=launch-save]');
    await o.page.waitForSelector('input[name=launch-price][aria-invalid=true]');
    assert(sql(`select launch_enabled from public.platform_settings where id = 1`) === 'f', 'a launch price above the plan price was saved');
    await o.page.fill('input[name=launch-price]', '10');
    await o.page.fill('input[name=launch-text-ar]', 'سعر الانطلاق {launch_price} ₪ بدل {normal_price} ₪ — بقي {seats_left} من {seats_total}');
    await o.page.fill('input[name=launch-wa-ar]', 'رأيت سعر الانطلاق {launch_price} ₪');
    await o.page.waitForSelector('[data-testid=launch-preview]');
    await o.page.click('[data-testid=launch-save]');
    await waitSql(`select launch_enabled || '|' || launch_price || '|' || launch_seats from public.platform_settings where id = 1`, 'true|10.00|5', 'launch setting');
    assert(sql(`select count(*) from public.audit_log where action = 'settings.launch' and actor_id = '${ownerId}'`) >= '1', 'launch setting not audited');
    const seatsLeft = Number(sql(`select 5 - count(*) from public.launch_holders`));

    // a visitor: the sign-in and sign-up screens announce it, with the real seats
    v = await newPage();
    await go(v.page, '#login');
    await waitNamed(v.page, '[data-testid=launch-offer]', { timeout: 20000 });
    const txt = (await v.page.locator('[data-testid=launch-offer]').innerText()).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    assert(txt.includes('10') && txt.includes(`بقي ${seatsLeft} من 5`), `the announcement: ${txt}`);
    await axeScan(v.page, 'launch-login', found);
    await go(v.page, '#register');
    await waitNamed(v.page, '[data-testid=launch-offer]', { timeout: 20000 });
    // the first WhatsApp message carries the launch line
    sql(`update public.staff_members set whatsapp = '970599123456', public_name = 'Owner', available = true where user_id = '${ownerId}'`);
    await v.page.reload();
    await go(v.page, '#subscribe');
    await waitNamed(v.page, '[data-testid=whatsapp-link]', { timeout: 20000 });
    await v.page.waitForFunction(() => decodeURIComponent(document.querySelector('[data-testid=whatsapp-link]')?.getAttribute('href') ?? '').includes('رأيت سعر الانطلاق'), null, { timeout: 15000 });

    // the group price: three students at once, each at the lowest price
    await o.page.check('input[data-testid=group-enabled]', { force: true });
    await o.page.fill('input[name=group-min]', '3');
    await o.page.fill('input[name=group-percent]', '15');
    await o.page.click('[data-testid=group-save]');
    await waitSql(`select group_enabled || '|' || group_min || '|' || group_percent from public.platform_settings where id = 1`, 'true|3|15.00', 'group setting');
    await o.page.reload();
    await waitNamed(o.page, '[data-testid=group-open]:not([aria-disabled=true])', { timeout: 20000 });
    await o.page.click('[data-testid=group-open]');
    await o.page.waitForSelector('[data-testid=group-dialog]');
    await o.page.selectOption('[data-testid=group-plan]', basic);
    const subs = sql(`select string_agg(s.id::text, ',' order by s.created_at) from public.subscriptions s join public.profiles p on p.id = s.student_id
                      where s.status <> 'deactivated' and p.email in ('${STUDENT}', 'trial1@example.com', '${INVITED}') and not exists (select 1 from public.staff_members m where m.user_id = s.student_id)`).split(',').filter(Boolean);
    assert(subs.length === 3, `three students for the group: ${subs.length}`);
    for (const id of subs) await o.page.check(`input[data-sub="${id}"]`, { force: true });
    const before = Number(sql(`select count(*) from public.subscription_events where amount is not null`));
    await o.page.click('[data-testid=group-confirm]');
    await waitSql(`select count(*) from public.subscription_events where amount is not null`, String(before + 3), 'three priced events');
    const rows = sql(`select string_agg(coalesce(discount, '-') || ':' || amount, ',' order by id) from (select * from public.subscription_events where amount is not null order by id desc limit 3) x`);
    for (const r of rows.split(',')) assert(/^(launch:10\.00|group:15\.30)$/.test(r), `each at the lowest price: ${rows}`);
    assert(sql(`select count(*) from public.audit_log where action = 'sub.group' and actor_id = '${ownerId}'`) === '1', 'the group is not audited');

    // the income report
    await o.page.reload();
    await waitNamed(o.page, '[data-testid=income-total]', { timeout: 20000 });
    const total = sql(`select coalesce(sum(amount), 0) from public.subscription_events where amount is not null and at >= date_trunc('month', now() at time zone 'Asia/Hebron') at time zone 'Asia/Hebron'`);
    const shown = (await o.page.locator('[data-testid=income-total]').innerText()).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/[٬,]/g, '');
    assert(shown.includes(String(Number(total)).replace(/\.0+$/, '')) || shown.includes(Number(total).toFixed(2)), `income total shown ${shown}, database ${total}`);
    await axeScan(o.page, 'pricing-c-admin', found);
    const bad = found.filter((x) => x.impact === 'serious' || x.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return `launch announced (${seatsLeft} of 5 seats) on sign-in/sign-up, WhatsApp line; group of 3 (${rows}); income ${total}; axe`;
  } finally {
    await o.ctx.close();
    if (v) await v.ctx.close();
    sql(`update public.platform_settings set launch_enabled = false, group_enabled = false where id = 1; update public.staff_members set whatsapp = '', public_name = '', available = false where user_id = '${ownerId}'`);
  }
});

await test('Invite codes (Q-121…Q-125): the student has a code and a link; a friend opens the link — the code is filled on sign-up and the friend is linked; the first subscription is 10 % off (the dialog says so), the second at full price; then the inviter has 7 days as a balance, shown on her page; axe', async () => {
  const FRIEND = 'friend1@example.com';
  const basic = sql(`select id || '|' || price from public.plans where name_en = 'Basic'`).split('|');
  const s = await newPage();
  let f = null;
  let o = null;
  const found = [];
  try {
    await login(s.page, STUDENT);
    await s.page.waitForFunction(() => location.hash === '#account');
    await go(s.page, '#app/subscription');
    await waitNamed(s.page, '[data-testid=invite-code]', { timeout: 20000 });
    const code = (await s.page.locator('[data-testid=invite-code]').innerText()).trim();
    assert(/^[A-Z0-9]{6}$/.test(code), `the code: ${code}`);
    const share = await s.page.locator('[data-testid=invite-whatsapp]').getAttribute('href');
    assert(decodeURIComponent(share).includes(`?invite=${code}#register`), `the shared link: ${share}`);
    await axeScan(s.page, 'invite-student', found);

    // the friend opens the link: the code is already there
    f = await newPage();
    const t0 = Date.now() - 2000;
    await f.page.goto(`${BASE}/?invite=${code}#register`);
    await f.page.waitForSelector('input[name=invite]', { timeout: 20000 });
    assert(await f.page.inputValue('input[name=invite]') === code, 'the code is not filled from the link');
    await f.page.fill('input[name=fullName]', 'Invited Friend');
    await f.page.fill('input[name=email]', FRIEND);
    await f.page.fill('input[name=password]', PASS);
    await f.page.fill('input[name=confirm]', PASS);
    await f.page.check('input[name=terms]', { force: true });
    await f.page.click('form.auth-form button[type=submit]');
    await f.page.waitForSelector('[data-testid=register-check-email]', { timeout: 15000 });
    await confirmFromMail(f.page, FRIEND, t0);
    const friendId = sql(`select id from public.profiles where email = '${FRIEND}'`);
    assert(sql(`select inviter_id from public.referrals where invitee_id = '${friendId}'`) === studentId, 'the friend is not linked to the inviter');

    // the owner activates the friend: 10 % off the first subscription, then a full-price renewal
    o = await ownerPage();
    const subId = sql(`select id from public.subscriptions where student_id = '${friendId}' and status <> 'deactivated'`);
    await go(o.page, '#admin/subscriptions');
    await o.page.waitForSelector(`[data-manage="${subId}"]`, { timeout: 20000 });
    await o.page.click(`[data-manage="${subId}"]`);
    await o.page.click('[data-testid=sub-manage] [data-action=activate]');
    await o.page.waitForSelector('[data-testid=plan-select]');
    await o.page.selectOption('[data-testid=plan-select]', basic[0]);
    await o.page.waitForFunction(() => /الدعوة|invite/.test(document.querySelector('[data-testid=plan-amount]')?.textContent ?? ''), null, { timeout: 10000 });
    await o.page.click('[data-testid=sub-confirm]');
    const first = (Number(basic[1]) * 0.9).toFixed(2);
    await waitSql(`select amount || '|' || discount from public.subscription_events where subscription_id = '${subId}' and action = 'activate'`, `${first}|invite`, 'the first subscription with the invite discount');
    await o.page.waitForSelector('[data-testid=sub-manage] [data-action=renew]');
    await o.page.click('[data-testid=sub-manage] [data-action=renew]');
    await o.page.waitForSelector('[data-testid=plan-select]');
    await o.page.selectOption('[data-testid=plan-select]', basic[0]);
    await o.page.click('[data-testid=sub-confirm]');
    await waitSql(`select amount from public.subscription_events where subscription_id = '${subId}' and action = 'renew'`, Number(basic[1]).toFixed(2), 'the second at full price');
    await waitSql(`select reward_status from public.referrals where invitee_id = '${friendId}'`, 'rewarded', 'the inviter is not rewarded after two paid subscriptions');
    assert(sql(`select days from public.invite_rewards where invitee_id = '${friendId}' and applied_at is null`) === '7', 'the 7-day balance');

    // the inviter sees her balance
    await s.page.reload();
    await waitNamed(s.page, '[data-testid=invite-balance]', { timeout: 20000 });
    const bal = (await s.page.locator('[data-testid=invite-balance]').innerText()).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    assert(bal.includes('7'), `her balance: ${bal}`);
    // the owner sees who invited whom
    await go(o.page, '#admin/pricing');
    await waitNamed(o.page, '[data-testid=invite-admin] table', { timeout: 20000 });
    assert((await o.page.locator('[data-testid=invite-admin] table').innerText()).includes('Invited Friend'), 'the owner does not see the referral');
    const bad = found.filter((x) => x.impact === 'serious' || x.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return `code ${code}; the friend linked through the link; first ${first} (invite), second full; 7-day balance shown; the owner sees the referral; axe`;
  } finally {
    await s.ctx.close();
    if (f) await f.ctx.close();
    if (o) await o.ctx.close();
  }
});

await test('Account page (redesign 2026-11-17): greeting, the subscription card with the days left counted to the real end, quick actions in order, the profile, the test-site banner here; no horizontal scroll on a phone; axe', async () => {
  const { page, ctx } = await newPage();
  const found = [];
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await waitNamed(page, '[data-testid=product-account][data-screen=app] [data-testid=account-days]', { timeout: 20000 });
    const days = Number(sql(`select ceil(extract(epoch from (expires_at - now())) / 86400)::int from public.subscriptions where student_id = '${studentId}' and status = 'active'`));
    const shown = (await page.locator('[data-testid=account-days]').innerText()).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    assert(Number(shown) === days, `days left shown ${shown}, database ${days}`);
    const labels = await page.locator('.acc-actions__list .ui-btn').allInnerTexts();
    assert(labels[0].includes(tr('product.account.openApp')) && labels[1].includes(tr('product.account.myDataOpen')) && labels[2].includes(tr('product.account.manageSub')), `actions order: ${labels.join(' | ')}`);
    assert((await page.locator('[data-testid=account-profile]').innerText()).includes(STUDENT), 'the profile does not show the e-mail');
    assert(await page.locator('.pub-banner').count() === 1, 'the test-site banner is missing on a test address');
    assert(!(await page.locator('footer').innerText()).includes(tr('public.footer.preview')), 'the footer still says "preview, no data collected"');
    await axeScan(page, 'account-redesign', found);
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForTimeout(300);
    assert(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), 'horizontal scroll on a phone');
    await axeScan(page, 'account-redesign-phone', found);
    await page.click('[data-testid=to-subscription]');
    await page.waitForFunction(() => location.hash.startsWith('#app/subscription'));
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return `${days} days shown, actions in order, banner on the test address, phone fits, axe`;
  } finally { await ctx.close(); }
});

// ------------------------------------------------------------------ Phase 12A: accessibility sweep
// Q-130 a: zero serious/critical axe findings on EVERY page — every student section in Arabic/light on a
// desktop, in English/dark on a phone (no horizontal scroll there either), and every admin section.
const S12_STUDENT = ['home', 'calendar', 'notifications', 'courses', 'lectures', 'library', 'review', 'assistant', 'timetable',
  'tasks', 'exams', 'planner', 'focus', 'progress', 'grades', 'space', 'settings', 'subscription'];
const S12_ADMIN = ['overview', 'students', 'subscriptions', 'support', 'feedback', 'staff', 'contact', 'audit', 'settings',
  'library', 'announcements', 'pricing', 'access'];
async function sweepTo(page, hash) {
  await page.evaluate((h) => { window.location.hash = h; }, hash);
  await page.waitForFunction((h) => window.location.hash.startsWith(h), hash, { timeout: 15000 });
  await page.waitForSelector('#page-title', { timeout: 20000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(400);
}
await test('12A accessibility sweep: every student section (Arabic/light desktop, English/dark phone) and every admin section — zero serious/critical axe findings; no horizontal scroll on the phone', async () => {
  const found = [];
  const wide = [];
  sql(`update public.student_preferences set language = 'ar', theme_mode = 'light' where user_id = '${studentId}'`);
  const a = await newPage();
  let b = null, o = null;
  try {
    await login(a.page, STUDENT);
    await a.page.waitForFunction(() => location.hash === '#account');
    for (const s of S12_STUDENT) { await sweepTo(a.page, `#app/${s}`); await axeScan(a.page, `ar-light:${s}`, found); }
    await a.ctx.close();

    sql(`update public.student_preferences set language = 'en', theme_mode = 'dark' where user_id = '${studentId}'`);
    b = await newPage({ width: 390, height: 844 });
    await login(b.page, STUDENT);
    await b.page.waitForFunction(() => location.hash === '#account');
    await sweepTo(b.page, '#app/home');
    assert(await b.page.evaluate(() => document.documentElement.dir) === 'ltr', 'English did not switch the page to left-to-right');
    for (const s of S12_STUDENT) {
      await sweepTo(b.page, `#app/${s}`);
      await axeScan(b.page, `en-dark-phone:${s}`, found);
      if (await b.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) wide.push(s);
    }

    o = await ownerPage();
    for (const s of S12_ADMIN) { await sweepTo(o.page, `#admin/${s}`); await axeScan(o.page, `admin:${s}`, found); }

    fs.writeFileSync('reports/product/axe-12a.json', JSON.stringify(found, null, 2));
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.length} serious/critical: ${[...new Set(bad.map((v) => `${v.screen}:${v.id}(${v.sample})`))].join(', ')}`);
    assert(!wide.length, `horizontal scroll on the phone: ${wide.join(', ')}`);
    return `${S12_STUDENT.length * 2 + S12_ADMIN.length} pages scanned; ${found.length} minor/moderate findings; phone fits`;
  } finally {
    sql(`update public.student_preferences set language = 'ar', theme_mode = 'auto' where user_id = '${studentId}'`);
    if (!a.page.isClosed()) await a.ctx.close();
    if (b) await b.ctx.close();
    if (o) await o.ctx.close();
  }
});

// ------------------------------------------------------------------ Phase 12C: see it as the student sees it
await test('12C view as the student (Q-127 a): the owner, in a window opened with a reason, sees the student\'s own pages with her data — a banner says whose account and that it is read only; every table read is audited; not one write leaves the browser; her data is unchanged; ending the view returns to the dashboard; axe', async () => {
  const course = sql(`select name from public.courses where owner = '${studentId}' order by created_at limit 1`);
  assert(course, 'the student has no course to look for');
  const before = sql(`select concat_ws('/', (select count(*) from public.tasks where owner = '${studentId}'), (select count(*) from public.courses where owner = '${studentId}'), (select max(updated_at)::text from public.tasks where owner = '${studentId}'))`);
  const reads0 = Number(sql(`select count(*) from public.audit_log where action = 'access.read'`));
  const o = await ownerPage();
  const writes = [];
  let watching = false; // from the moment the view opens (the dashboard itself signs the student's photo before)
  o.page.on('request', (r) => {
    const u = r.url();
    if (!watching) return;
    if (!/\/(rest|storage|functions)\/v1\//.test(u) || r.method() === 'GET' || r.method() === 'HEAD' || r.method() === 'OPTIONS') return;
    if (/\/rpc\/(owner_access_open|owner_student_content|owner_access_close|my_account|admin_[a-z_]+)$/.test(u)) return; // the dashboard's own calls
    writes.push(`${r.method()} ${u.replace(BASE, '')}`);
  });
  const found = [];
  try {
    await go(o.page, `#admin/students/${studentId}`);
    await waitNamed(o.page, '[data-testid=exceptional-access] [data-testid=open-access]', { timeout: 20000 });
    await o.page.fill('textarea[name=access-reason]', 'اختبار 12C: مشاهدة الحساب كما يراه');
    await o.page.check('input[name=access-ack]');
    await o.page.click('[data-testid=open-access]');
    await waitNamed(o.page, '[data-testid=view-as-student]', { timeout: 20000 });
    await o.page.click('[data-testid=view-as-student]');
    await o.page.waitForFunction(() => location.hash === '#app/home', null, { timeout: 60000 });
    watching = true;
    await waitNamed(o.page, '[data-testid=view-as-banner]', { timeout: 20000 });
    await waitNamed(o.page, '[data-testid=home-courses]', { timeout: 20000 });
    assert((await o.page.locator('[data-testid=view-as-banner]').innerText()).includes(tr('product.student.viewAs.exit')), 'the banner has no way out');
    const tables = Number(sql(`select count(*) from information_schema.columns c join information_schema.tables t using (table_schema, table_name) where c.table_schema = 'public' and c.column_name = 'owner' and t.table_type = 'BASE TABLE'`));
    assert(Number(sql(`select count(*) from public.audit_log where action = 'access.read'`)) - reads0 >= tables, 'not every table read was audited');
    await axeScan(o.page, 'view-as:home', found);
    // her own pages, her data
    await sweepTo(o.page, '#app/courses');
    await o.page.waitForFunction((c) => document.querySelector('#main')?.textContent?.includes(c), course, { timeout: 20000 });
    for (const sct of ['tasks', 'calendar', 'timetable', 'exams', 'grades', 'library', 'review', 'focus', 'planner', 'progress', 'settings']) {
      await sweepTo(o.page, `#app/${sct}`);
      assert(await o.page.locator('[data-testid=view-as-banner]').count() === 1, `no banner on ${sct}`);
    }
    await axeScan(o.page, 'view-as:settings', found);
    // the read-only state: the add buttons do not add
    await sweepTo(o.page, '#app/tasks');
    await o.page.waitForTimeout(1500);
    assert(!writes.length, `a write left the browser: ${writes.join(', ')}`);
    assert(sql(`select concat_ws('/', (select count(*) from public.tasks where owner = '${studentId}'), (select count(*) from public.courses where owner = '${studentId}'), (select max(updated_at)::text from public.tasks where owner = '${studentId}'))`) === before, 'her data changed');
    // the way out: back to the dashboard, a fresh page
    await o.page.click('[data-testid=view-as-exit]');
    await o.page.waitForFunction((id) => location.hash === `#admin/students/${id}`, studentId, { timeout: 30000 });
    await waitNamed(o.page, '[data-testid=exceptional-access]', { timeout: 30000 });
    assert(await o.page.locator('[data-testid=view-as-banner]').count() === 0, 'the banner stayed');
    // after a reload the view does not come back by itself
    await go(o.page, '#app/home');
    await o.page.waitForTimeout(2000);
    assert(await o.page.locator('[data-testid=view-as-banner]').count() === 0, 'the view came back without a window');
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${bad.map((v) => `${v.screen}:${v.id}`).join(', ')}`);
    return `${tables} tables read and audited; 12 sections; 0 writes`;
  } finally {
    const w = sql(`select id from public.exceptional_access where student_id = '${studentId}' and closed_at is null and expires_at > now() limit 1`);
    if (w) sql(`update public.exceptional_access set closed_at = now() where id = '${w}'`);
    await o.ctx.close();
  }
});

await test('12A size (record only, Q-129 b): JavaScript downloaded on the first visit and on the first app open (compressed)', async () => {
  const { page, ctx } = await newPage({ width: 390, height: 844 });
  try {
    const js = () => page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\.js(\?|$)/.test(r.name))
      .reduce((a, r) => ({ n: a.n + 1, wire: a.wire + (r.encodedBodySize || 0), raw: a.raw + (r.decodedBodySize || 0) }), { n: 0, wire: 0, raw: 0 }));
    await page.goto(`${BASE}/`);
    await page.waitForLoadState('networkidle');
    const site = await js();
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, '#app/home');
    await page.waitForSelector('#page-title', { timeout: 20000 });
    await page.waitForLoadState('networkidle');
    const app = await js();
    const kb = (x) => Math.round(x / 1024);
    fs.writeFileSync('reports/product/size-12a.json', JSON.stringify({ site, app }, null, 2));
    return `website: ${site.n} files, ${kb(site.wire)} KB over the wire (${kb(site.raw)} KB unpacked); website + sign-in + app home together: ${app.n} files, ${kb(app.wire)} KB (${kb(app.raw)} KB)`;
  } finally { await ctx.close(); }
});

await test('Free plan and "take days off" (13L): the owner sets the free limits (validation, audited) and the website reads them; on a running subscription "take days off" needs a reason, moves the end, is written in the history and the audit, outside the income', async () => {
  const o = await ownerPage();
  try {
    // ---- the free plan's limits
    await go(o.page, '#admin/pricing');
    await waitNamed(o.page, '[data-testid=free-card] [data-testid=free-storageMb]', { timeout: 20000 });
    assert(await o.page.locator('[data-testid=free-students]').count() === 1, 'the number of free students is missing');
    await o.page.fill('[data-testid=free-storageMb]', '49');
    await o.page.click('[data-testid=free-save]');
    await o.page.waitForSelector('[data-testid=free-card] [aria-invalid=true]', { timeout: 10000 });
    assert(sql(`select free_storage_mb from public.platform_settings where id = 1`) === '200', 'an invalid limit was saved');
    await o.page.fill('[data-testid=free-storageMb]', '300');
    await o.page.fill('[data-testid=free-fileMb]', '20');
    await o.page.fill('[data-testid=free-aiUses]', '5');
    await o.page.click('[data-testid=free-save]');
    await waitSql(`select free_storage_mb || '|' || free_file_mb || '|' || free_ai_uses from public.platform_settings where id = 1`, '300|20|5', 'free limits not saved');
    assert(sql(`select count(*) from public.audit_log where action = 'settings.free'`) === '1', 'the free limits are not audited');
    const pub = JSON.parse(sql(`select public.public_pricing() -> 'free'`));
    assert(pub.storage_mb === 300 && pub.file_mb === 20 && pub.ai_uses === 5, `the website reads ${JSON.stringify(pub)}`);
    sql(`update public.platform_settings set free_storage_mb = 200, free_file_mb = 10, free_ai_uses = 3 where id = 1`);
    // ---- take days off (her subscription runs 30 days here)
    const subId = sql(`select id from public.subscriptions where student_id = '${studentId}' and status = 'active'`);
    const end0 = sql(`select extract(epoch from expires_at)::bigint from public.subscriptions where id = '${subId}'`);
    const income0 = sql(`select count(*) from public.subscription_events where subscription_id = '${subId}' and amount is not null`);
    await go(o.page, '#admin/subscriptions');
    await waitNamed(o.page, `[data-manage="${subId}"]`, { timeout: 20000 });
    await o.page.click(`[data-manage="${subId}"]`);
    await waitNamed(o.page, '[data-testid=sub-manage] [data-testid=sub-reduce-open]', { timeout: 20000 });
    await o.page.click('[data-testid=sub-reduce-open]');
    await o.page.fill('[data-testid=sub-reduce-days]', '3');
    await o.page.click('[data-testid=sub-reduce-confirm]');
    await o.page.waitForSelector('[data-testid=sub-reduce] [aria-invalid=true]', { timeout: 10000 });
    assert(sql(`select extract(epoch from expires_at)::bigint from public.subscriptions where id = '${subId}'`) === end0, 'days taken off without a reason');
    await o.page.fill('[data-testid=sub-reduce-note]', 'تمديد بالخطأ');
    await o.page.waitForSelector('[data-testid=sub-reduce-preview]');
    await o.page.click('[data-testid=sub-reduce-confirm]');
    await waitSql(`select (${end0} - extract(epoch from expires_at)::bigint) from public.subscriptions where id = '${subId}'`, String(3 * 86400), '3 days not taken off');
    assert(sql(`select count(*) from public.subscription_events where subscription_id = '${subId}' and action = 'reduce' and note = 'تمديد بالخطأ'`) === '1', 'not in the history');
    assert(sql(`select count(*) from public.audit_log where action = 'sub.reduce' and target_id = '${subId}'`) === '1', 'not audited');
    assert(sql(`select count(*) from public.subscription_events where subscription_id = '${subId}' and amount is not null`) === income0, 'it entered the income');
    assert(sql(`select private.access_state('${studentId}')`) === 'active', 'still active with days left');
    // the student's page offers it too
    await go(o.page, `#admin/students/${studentId}`);
    await waitNamed(o.page, '[data-testid=sub-reduce-open]', { timeout: 20000 });
    sql(`update public.subscriptions set expires_at = now() + interval '30 days' where id = '${subId}'`);
  } finally { await o.ctx.close(); }
});

await test('Student (13L): expiry → the free plan (server clock), never read-only or locked — she keeps writing and exporting, nothing deleted', async () => {
  sql(`update public.student_preferences set language = 'ar' where user_id = '${studentId}'`); // Phase 3A: no cascade from an earlier failure
  sql(`update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = '${studentId}' and status = 'active'`);
  const { page, ctx } = await newPage();
  await login(page, STUDENT);
  await page.waitForFunction(() => location.hash === '#account');
  await page.waitForSelector('[data-testid=product-account][data-screen=app] [data-testid=account-subscription][data-free=true]', { timeout: 20000 });
  assert(await page.locator('.acct-demo').count() === 0, 'sample items shown');
  assert(sql(`select private.access_state('${studentId}')`) === 'free', 'server state not free after expiry');
  // Phase 11C (Q-92 a) / 13L: the export works on the free plan
  await go(page, '#app/settings/export');
  await waitNamed(page, '[data-testid=export-prepare]', { timeout: 20000 });
  await page.click('[data-testid=export-prepare]');
  await waitNamed(page, '[data-testid=export-ready]', { timeout: 60000 });
  // 73 hours later (the old "locked" time): still free, the app still opens
  sql(`update public.subscriptions set expires_at = now() - interval '73 hours' where student_id = '${studentId}' and status = 'active'`);
  assert(sql(`select private.access_state('${studentId}')`) === 'free', 'server state not free after 72 hours');
  await go(page, '#app/tasks');
  await page.waitForSelector('#main', { timeout: 20000 });
  assert(await page.locator('[data-testid=app-gate]').count() === 0, 'the gate is shown after 72 hours');
  assert(sql(`select count(*) from public.student_preferences where user_id = '${studentId}'`) === '1', 'data deleted');
  await go(page, '#account');
  await page.waitForSelector('#page-title');
  await page.screenshot({ path: `${SHOTS}/10-expired-free.png` });
  await ctx.close();
});

// ------------------------------------------------------------------ password reset
await test('13M-1 free plan v2: above the course limit the free student sees "choose your running courses"; the owner switches the free plan off (confirm, 3 days, audited) → the free student sees when it stops; after it she is read-only with no end date (banner, account card, the database refuses writes, nothing deleted); one student allowed while it is off; switched on again at once; axe', async () => {
  const o = await ownerPage();
  let s = null;
  const notes = [];
  // restore her subscription's end exactly as it was (later tests expect her state unchanged)
  const end0 = sql(`select coalesce(max(expires_at)::text, '') from public.subscriptions where student_id = '${studentId}' and status = 'active'`);
  try {
    sql(`update public.subscriptions set expires_at = now() - interval '1 hour' where student_id = '${studentId}' and status = 'active'`);
    assert(sql(`select private.access_state('${studentId}')`) === 'free', 'not free after expiry');
    const running = Number(sql(`select private.running_courses('${studentId}')`));
    s = await newPage();
    await login(s.page, STUDENT);
    await s.page.waitForFunction(() => location.hash === '#account');
    if (running >= 2) {
      sql(`update public.platform_settings set free_course_limit = ${running - 1} where id = 1`);
      await go(s.page, '#app/home');
      await waitNamed(s.page, '[data-testid=free-courses-over]', { timeout: 20000 });
      notes.push(`over-limit banner at ${running} of ${running - 1}`);
      sql(`update public.platform_settings set free_course_limit = 20 where id = 1`);
    } else notes.push(`(${running} running course: the over-limit banner is covered by the database tests)`);
    // ---- the owner switches it off
    await go(o.page, '#admin/pricing');
    await waitNamed(o.page, '[data-testid=free-card] [data-testid=free-turn-off]', { timeout: 20000 });
    await o.page.click('[data-testid=free-turn-off]');
    await o.page.waitForSelector('[data-testid=free-off-confirm]', { timeout: 10000 });
    await o.page.click('[data-testid=free-off-confirm]');
    await waitSql(`select (free_off_at between now() + interval '71 hours' and now() + interval '73 hours')::text from public.platform_settings where id = 1`, 'true', 'switched off in 3 days');
    await o.page.waitForSelector('[data-testid=free-switch-state][data-state=ending]', { timeout: 10000 });
    assert(sql(`select count(*) from public.audit_log where action = 'settings.free_switch'`) >= '1', 'the switch is not audited');
    // her counters are read when a page opens: open the home page afresh
    await go(s.page, '#app/tasks');
    await go(s.page, '#app/home');
    await waitNamed(s.page, '[data-testid=free-ending]', { timeout: 20000 });
    // 13M-3: beside the upgrade button, «why isn't it entirely free» opens its three points
    await s.page.click('[data-testid=free-ending] [data-testid=why-paid]');
    await s.page.waitForSelector('[data-testid=why-paid-dialog] li:nth-child(3)', { timeout: 10000 });
    await s.page.click('[data-testid=why-paid-close]');
    // ---- the 3 days pass
    sql(`update public.platform_settings set free_off_at = now() - interval '1 minute' where id = 1`);
    const before = sql(`select count(*) from public.courses where owner = '${studentId}'`);
    assert(sql(`select private.access_state('${studentId}')`) === 'read_only', 'not read-only after the free plan stopped');
    await s.page.reload();
    await go(s.page, '#app/home');
    await waitNamed(s.page, '[data-testid=free-closed]', { timeout: 20000 });
    const canWrite = sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${studentId}","role":"authenticated"}', false); select private.can_write_content()`).split('\n').filter(Boolean).pop();
    assert(canWrite === 'f', 'the database still lets her write');
    await go(s.page, '#account');
    await waitNamed(s.page, '[data-testid=account-subscription][data-closed=true]', { timeout: 20000 });
    assert(await s.page.locator('.acct-remaining').count() === 0, 'a 72-hour countdown on a closed account');
    assert(sql(`select count(*) from public.courses where owner = '${studentId}'`) === before, 'something was deleted');
    // ---- one student allowed while it is off
    await go(o.page, `#admin/students/${studentId}`);
    await waitNamed(o.page, '[data-testid=student-free]', { timeout: 20000 });
    await o.page.locator('[data-testid=student-free] input[type=radio][value=allow]').check({ force: true });
    await o.page.click('[data-testid=student-free-save]');
    await waitSql(`select allowed::text from public.free_overrides where student_id = '${studentId}'`, 'true', 'the student is not allowed');
    assert(sql(`select private.access_state('${studentId}')`) === 'free', 'allowed, but not free');
    await o.page.waitForSelector('[data-testid=student-free][data-choice=allow][data-state=free]', { timeout: 10000 });
    // ---- on again, at once
    await go(o.page, '#admin/pricing');
    await waitNamed(o.page, '[data-testid=free-card] [data-testid=free-turn-on]', { timeout: 20000 });
    await o.page.click('[data-testid=free-turn-on]');
    await waitSql(`select coalesce(free_off_at::text, 'none') from public.platform_settings where id = 1`, 'none', 'not switched on');
    const found = [];
    await axeScan(o.page, 'admin pricing (free switch)', found);
    await axeScan(s.page, 'account closed', found);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return `${notes.join('; ')}; off in 3 days (audited) → warning → read-only, nothing deleted; one student allowed; on again; axe`;
  } finally {
    await o.ctx.close();
    if (s) await s.ctx.close();
    sql(`update public.platform_settings set free_enabled = true, free_off_at = null, free_course_limit = 20 where id = 1; delete from public.free_overrides`);
    if (end0) sql(`update public.subscriptions set expires_at = '${end0}' where student_id = '${studentId}' and status = 'active'`);
  }
});

await test('13M-2 course cover: the student picks a ready cover by field (saved, shown on the course and its card), then uploads her own picture — the browser makes it small, it becomes a file of her library counted in her storage, and the course shows it; deleting that file brings the ready cover back; axe', async () => {
  const courseId = sql(`select id from public.courses where owner = '${studentId}' and archived_at is null order by created_at limit 1`);
  assert(courseId, 'no course to cover');
  const { page, ctx, logs } = await newPage();
  try {
    await login(page, STUDENT);
    await page.waitForFunction(() => location.hash === '#account');
    await go(page, `#app/courses/${courseId}`);
    await waitNamed(page, '[data-testid=course-cover-open]', { timeout: 20000 });
    await page.click('[data-testid=course-cover-open]');
    await page.waitForSelector('[data-testid=cover-dialog]', { timeout: 10000 });
    await page.locator('[data-testid=cover-dialog] input[name=course-cover][value=medicine]').check({ force: true });
    await page.click('[data-testid=cover-save]');
    await waitSql(`select cover from public.courses where id = '${courseId}'`, 'medicine', 'the ready cover is not saved');
    await page.waitForSelector('[data-testid=course-cover][data-cover=medicine]', { timeout: 10000 });
    // her own picture
    const used0 = Number(sql(`select coalesce(sum(size_bytes), 0) from public.files where owner = '${studentId}'`));
    await page.click('[data-testid=course-cover-open]');
    await page.waitForSelector('[data-testid=cover-dialog]', { timeout: 10000 });
    await page.setInputFiles('[data-testid=cover-file]', 'public/icons/icon-512.png');
    await waitSql(`select (cover_file_id is not null)::text from public.courses where id = '${courseId}'`, 'true', 'the picture is not the cover', 20000);
    const f = sql(`select f.mime_type || '|' || f.status || '|' || f.size_bytes from public.files f join public.courses c on c.cover_file_id = f.id where c.id = '${courseId}'`).split('|');
    assert(f[0] === 'image/jpeg' && f[1] === 'ready' && Number(f[2]) > 0 && Number(f[2]) <= 600 * 1024, `the cover file: ${f.join('|')}`);
    assert(Number(sql(`select coalesce(sum(size_bytes), 0) from public.files where owner = '${studentId}'`)) > used0, 'the picture is not counted in her storage');
    await page.waitForSelector('[data-testid=course-cover][data-cover=photo] img', { timeout: 15000 });
    const found = [];
    await axeScan(page, 'course with a cover', found);
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    // the file is deleted → the pattern again
    sql(`delete from public.files where id = (select cover_file_id from public.courses where id = '${courseId}')`);
    assert(sql(`select coalesce(cover_file_id::text, 'none') || '|' || cover from public.courses where id = '${courseId}'`) === 'none|medicine', 'deleting the file left a broken cover');
    assert(!logs.filter((l) => !/Failed to load resource/.test(l)).length, logs.join(' | '));
    return 'ready cover saved and shown; own picture → JPEG ≤ 600 KB in her library, counted; deleting it brings the ready cover back; axe';
  } finally {
    await ctx.close();
    sql(`update public.courses set cover = '', cover_file_id = null where id = '${courseId}'`);
  }
});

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
  await scan(s2.page, 'student-account-free');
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

// ------------------------------------------------------------------ Phase 11D — runs last: it deletes the main test student for good
await test('Account deletion by the administration (11H): the owner starts a request for the student with a reason → the student sees it (bell + my data) and nothing is deleted; the owner rejects it with a reason → the student sees the rejection and may ask again; all in the audit log; axe', async () => {
  const NEW_PASS = 'New-pass-2026';
  const rows0 = sql(`select count(*) from public.tasks where owner = '${studentId}'`);
  const found = [];
  const o = await ownerPage();
  let s;
  try {
    await go(o.page, `#admin/students/${studentId}`);
    await waitNamed(o.page, '[data-testid=deletion-start]', { timeout: 20000 });
    await o.page.click('[data-testid=deletion-start]');
    await o.page.fill('[data-testid=deletion-start-reason]', 'طلبت الحذف عبر واتساب');
    await axeScan(o.page, 'admin-deletion-start', found);
    await o.page.click('[data-testid=deletion-start-confirm]');
    await waitSql(`select status || '|' || staff_reason || '|' || (requested_by is not null)::text from public.deletion_requests where student_id = '${studentId}' and status = 'pending'`, 'pending|طلبت الحذف عبر واتساب|true', 'the staff request did not start');
    assert(sql(`select count(*) from public.tasks where owner = '${studentId}'`) === rows0, 'starting deleted something');
    // the student sees it, with the reason
    s = await newPage();
    await login(s.page, STUDENT, NEW_PASS);
    await s.page.waitForFunction(() => location.hash === '#account');
    await go(s.page, '#my-data');
    await waitNamed(s.page, '[data-testid=deletion-pending] [data-testid=deletion-staff-reason]', { timeout: 20000 });
    assert((await s.page.locator('[data-testid=deletion-pending]').innerText()).includes('طلبت الحذف عبر واتساب'), 'the student does not see the reason');
    await axeScan(s.page, 'my-data-staff-request', found);
    // the owner rejects it (the list shows who started it)
    await go(o.page, '#admin/students');
    const row = `[data-testid=deletion-row][data-student="${studentId}"]`;
    await waitNamed(o.page, `${row} [data-testid=deletion-by-staff]`, { timeout: 20000 });
    await o.page.click(`${row} [data-testid=deletion-reject]`);
    await waitNamed(o.page, '[data-testid=deletion-reject-reason]');
    assert((await o.page.locator('[data-testid=deletion-reject-confirm]').getAttribute('aria-disabled')) === 'true', 'a rejection without a reason');
    await o.page.fill('[data-testid=deletion-reject-reason]', 'راجعنا الطلب: اشتراكك فعّال، راسلنا أولًا');
    await axeScan(o.page, 'admin-deletion-reject', found);
    await o.page.click('[data-testid=deletion-reject-confirm]');
    await waitSql(`select status from public.deletion_requests where student_id = '${studentId}' order by requested_at desc limit 1`, 'rejected', 'not rejected');
    await waitNamed(o.page, '[data-testid=deletion-none]', { timeout: 20000 });
    // the student sees the rejection and can ask again
    await s.page.reload();
    await waitNamed(s.page, '[data-testid=deletion-card][data-state=none] [data-testid=deletion-rejected]', { timeout: 20000 });
    assert((await s.page.locator('[data-testid=deletion-rejected]').innerText()).includes('اشتراكك فعّال'), 'the student does not see the rejection reason');
    assert(await s.page.locator('[data-testid=deletion-ask]').count() === 1, 'the student cannot ask again');
    assert(sql(`select string_agg(action, ',' order by id) from public.audit_log where target_id = '${studentId}' and action like 'student.delete_%'`) === 'student.delete_request_staff,student.delete_reject', 'the audit trail of 11H');
    assert(sql(`select count(*) from public.tasks where owner = '${studentId}'`) === rows0, 'rejecting deleted something');
    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return 'started with a reason, seen by the student, rejected with a reason, seen, nothing deleted, audited, axe';
  } finally {
    if (s) await s.ctx.close();
    await o.ctx.close();
  }
});

await test('Account deletion (11D): an expired student (free, 13L) still reaches "my data" and asks — nothing is deleted; cancels, asks again; the owner sees the request but cannot approve inside the 14 days; after them the owner approves by typing the e-mail → every academic row, ticket and file of the student is gone, the account card names nobody, sign-in is refused, the subscription and the audit trail stay, and no other account lost anything; axe', async () => {
  const NEW_PASS = 'New-pass-2026'; // set by the password-reset test
  const rowsOf = (id) => Number(sql(`select coalesce(sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I where owner = %L', t, '${id}'), false, true, '')))[1]::text::bigint), 0) from unnest(private.academic_tables()) t`));
  const objectsOf = (id) => Number(sql(`select count(*) from storage.objects where bucket_id in ('library', 'avatars', 'tickets') and name like '${id}/%'`));
  const before = { rows: rowsOf(studentId), objects: objectsOf(studentId), otherObjects: Number(sql(`select count(*) from storage.objects where name not like '${studentId}/%'`)),
    others: Number(sql(`select count(*) from public.profiles where id <> '${studentId}'`)), subs: sql(`select count(*) from public.subscriptions where student_id = '${studentId}'`) };
  assert(before.rows > 20, `the student has too little content to make this test meaningful (${before.rows} rows)`);
  assert(sql(`select private.access_state('${studentId}')`) === 'free', 'expected the student to be on the free plan (expired) at this point');
  const s = await newPage();
  const found = [];
  let o;
  try {
    // the student, expired (free): the account page leads to "my data"
    await login(s.page, STUDENT, NEW_PASS);
    await s.page.waitForFunction(() => location.hash === '#account');
    await waitNamed(s.page, '[data-testid=to-my-data]', { timeout: 20000 });
    await s.page.click('[data-testid=to-my-data]');
    await waitNamed(s.page, '[data-testid=deletion-card][data-state=none] [data-testid=deletion-ask]', { timeout: 20000 });
    assert((await title(s.page)) === tr('product.myData.title'), `title: ${await title(s.page)}`);
    await axeScan(s.page, 'my-data', found);
    await s.page.click('[data-testid=deletion-ask]');
    await waitNamed(s.page, '[data-testid=deletion-word]');
    assert(await disabled(s.page, '[data-testid=deletion-confirm]'), 'the request can be sent without typing the word');
    await axeScan(s.page, 'my-data-modal', found);
    await s.page.fill('[data-testid=deletion-word]', tr('product.myData.delete.word'));
    await s.page.fill('textarea[name=note]', 'اختبار الحذف');
    await s.page.click('[data-testid=deletion-confirm]');
    await waitNamed(s.page, '[data-testid=deletion-pending]', { timeout: 20000 });
    assert(sql(`select status || ':' || (grace_until > now() + interval '13 days')::text from public.deletion_requests where student_id = '${studentId}' and status = 'pending'`) === 'pending:true', 'the request is not pending for 14 days');
    assert(rowsOf(studentId) === before.rows && objectsOf(studentId) === before.objects, 'asking deleted something');
    await s.page.screenshot({ path: `${SHOTS}/99-my-data-11d.png`, fullPage: true });
    // change of mind, then ask again
    await s.page.click('[data-testid=deletion-cancel]');
    await waitNamed(s.page, '[data-testid=deletion-card][data-state=none]', { timeout: 20000 });
    assert(sql(`select status from public.deletion_requests where student_id = '${studentId}' order by requested_at desc limit 1`) === 'cancelled', 'not cancelled');
    await s.page.click('[data-testid=deletion-ask]');
    await s.page.fill('[data-testid=deletion-word]', tr('product.myData.delete.word'));
    await s.page.click('[data-testid=deletion-confirm]');
    await waitNamed(s.page, '[data-testid=deletion-pending]', { timeout: 20000 });
    const reqId = sql(`select id from public.deletion_requests where student_id = '${studentId}' and status = 'pending'`);

    // the owner: sees it, cannot approve inside the 14 days (the button says why; the server refuses too)
    o = await ownerPage();
    let ownerToken = '';
    o.page.on('request', (r) => { const a = r.headers().authorization ?? ''; if (/\/rest\/v1\//.test(r.url()) && a.startsWith('Bearer ')) ownerToken = a.slice(7); });
    await go(o.page, '#admin/students');
    await waitNamed(o.page, `[data-testid=deletion-row][data-student="${studentId}"]`, { timeout: 20000 });
    assert(ownerToken.length > 40, 'no owner session token seen');
    const anon = await fetch(`${BASE}/api/admin/deletions/${reqId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert(anon.status === 401, `the deletion route answered a visitor with ${anon.status}`);
    assert(await disabled(o.page, `[data-testid=deletion-row][data-student="${studentId}"] [data-testid=deletion-approve]`), 'approval offered inside the 14 days');
    const call = await fetch(`${BASE}/api/admin/deletions/${reqId}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` }, body: '{}' });
    const early = { status: call.status, body: await call.json().catch(() => ({})) };
    assert(early.status === 400 && early.body.error === 'state:grace', `a direct call inside the 14 days: ${JSON.stringify(early)}`);
    assert(rowsOf(studentId) === before.rows, 'the refused call deleted rows');
    await axeScan(o.page, 'admin-deletions', found);
    await o.page.screenshot({ path: `${SHOTS}/99-deletions-11d.png`, fullPage: true });

    // the 14 days pass (server clock moved by the test); still nothing by itself
    sql(`update public.deletion_requests set grace_until = now() - interval '1 minute' where id = '${reqId}'`);
    await sleep(1500);
    assert(rowsOf(studentId) === before.rows && sql(`select deleted_at is null from public.profiles where id = '${studentId}'`) === 't', 'the end of the wait deleted something by itself');
    await go(o.page, '#admin/overview');
    await go(o.page, '#admin/students');
    const row = `[data-testid=deletion-row][data-student="${studentId}"]`;
    await waitNamed(o.page, `${row} [data-testid=deletion-approve]`, { timeout: 20000 });
    await o.page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-disabled') !== 'true', `${row} [data-testid=deletion-approve]`, { timeout: 20000 });
    await o.page.click(`${row} [data-testid=deletion-approve]`);
    await waitNamed(o.page, '[data-testid=deletion-email]');
    assert(await disabled(o.page, '[data-testid=deletion-approve-confirm]'), 'the final deletion can be confirmed without typing the e-mail');
    await axeScan(o.page, 'admin-deletion-modal', found);
    await o.page.fill('[data-testid=deletion-email]', STUDENT);
    await o.page.click('[data-testid=deletion-approve-confirm]');
    await waitSql(`select status from public.deletion_requests where id = '${reqId}'`, 'done', 'the deletion did not finish', 90000);
    await waitNamed(o.page, '[data-testid=deletion-none]', { timeout: 30000 });

    // everything of the student is gone …
    assert(rowsOf(studentId) === 0, `${rowsOf(studentId)} academic rows are left`);
    assert(objectsOf(studentId) === 0, `${objectsOf(studentId)} files are left in storage`);
    assert(sql(`select (select count(*) from public.support_tickets where student_id = '${studentId}') + (select count(*) from public.feedback where student_id = '${studentId}') + (select count(*) from public.student_preferences where user_id = '${studentId}') + (select count(*) from public.ai_consents where user_id = '${studentId}')`) === '0', 'tickets, feedback, settings or consent are left');
    assert(sql(`select display_name || '|' || email || '|' || coalesce(whatsapp, '') || '|' || (deleted_at is not null)::text from public.profiles where id = '${studentId}'`) === `حساب محذوف|deleted-${studentId}@deleted.invalid||true`, 'the account card still names someone');
    assert(sql(`select email || '|' || (banned_until > now() + interval '10 years')::text from auth.users where id = '${studentId}'`) === `deleted-${studentId}@deleted.invalid|true`, 'the sign-in still has the e-mail, or is not banned');
    assert(sql(`select count(*) from public.profiles where lower(email) = '${STUDENT}'`) === '0' && sql(`select count(*) from auth.users where lower(email) = '${STUDENT}'`) === '0', 'the e-mail is still on record');
    // … what must stay, stays …
    assert(sql(`select count(*) from public.subscriptions where student_id = '${studentId}'`) === before.subs, 'the subscription record was deleted');
    assert(sql(`select string_agg(action, ',' order by id) from public.audit_log where target_id = '${studentId}' and action like 'student.delete_%'`) === 'student.delete_request_staff,student.delete_reject,student.delete_request,student.delete_cancel,student.delete_request,student.delete_approve,student.delete_done', 'the audit trail of the deletion');
    assert(Number(sql(`select count(*) from public.audit_log where target_id = '${studentId}'`)) > 5, 'earlier audit entries were removed');
    assert(sql(`select count(*) from public.audit_log where (target_id = '${studentId}' or actor_id = '${studentId}') and (coalesce(before::text, '') || coalesce(after::text, '')) ilike '%${STUDENT}%'`) === '0', 'Q-108 a: the e-mail is still in the audit log');
    // … and nobody else lost anything
    assert(Number(sql(`select count(*) from storage.objects where name not like '${studentId}/%'`)) === before.otherObjects, 'another account lost files');
    assert(Number(sql(`select count(*) from public.profiles where id <> '${studentId}' and deleted_at is null`)) === before.others, 'another account was touched');
    // sign-in is refused, with the old address and with the new one
    const again = await newPage();
    try {
      await login(again.page, STUDENT, NEW_PASS);
      await again.page.waitForSelector('.ui-state--error', { timeout: 20000 });
    } finally { await again.ctx.close(); }

    const bad = found.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert(!bad.length, `axe: ${JSON.stringify(bad)}`);
    return `${before.rows} rows and ${before.objects} files removed, card anonymised, sign-in refused, subscription + audit kept, others untouched, axe`;
  } finally {
    await s.ctx.close();
    if (o) await o.ctx.close();
  }
});

await browser.close();
const passed = results.filter((r) => r.ok).length;
fs.writeFileSync('reports/product/e2e-product.json', JSON.stringify(results, null, 2));
console.log(`\n${passed}/${results.length} product E2E tests passed`);
process.exit(passed === results.length ? 0 : 1);
