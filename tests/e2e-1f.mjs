// Phase 1F — comprehensive QA across 1A–1E: cross-area journeys, the R-1F-01 fix, performance and memory,
// security (escaping, external links, requests), keyboard access, and a check of every route in both languages.
import { startStudentHarness, assert, enterApp, storageSnapshot } from './student-harness.mjs';

const h = await startStudentHarness();
const go = async (page, hash) => { await page.evaluate((x) => { window.location.hash = x; }, hash); await page.waitForTimeout(120); };
const ROUTES = ['#home', '#subscribe', '#login', '#register', '#forgot-password', '#account', '#privacy', '#terms', '#design-system',
  '#admin/overview', '#admin/students', '#admin/students/stu-s01', '#admin/subscriptions', '#admin/support', '#admin/support/tk-2', '#admin/feedback',
  '#admin/staff', '#admin/staff/stf-admin', '#admin/contact', '#admin/audit', '#admin/settings', '#admin/access', '#admin/zzz', '#nowhere'];

await h.test('QA-01: R-1F-01 — no timetable slot line overflows its box at six widths, in Arabic and English', async () => {
  const bad = [];
  for (const lang of ['ar', 'en']) {
    for (const w of [1920, 1440, 1280, 1100, 1024, 900]) {
      const { page, close } = await h.open('#app', { width: w, height: 900 });
      await enterApp(page, 'active');
      if (lang === 'en') { await go(page, '#admin/overview'); await page.click('.ad-topbar button:has-text("English")'); }
      await go(page, '#app/timetable');
      await page.waitForSelector('[data-testid=tt-grid] .st-tt__slot');
      const r = await page.$$eval('.st-tt__slot', (l) => l.flatMap((b) => {
        const box = b.getBoundingClientRect();
        return [...b.querySelectorAll(':scope > span')].filter((s) => { const q = s.getBoundingClientRect(); return q.height > 0 && (q.top < box.top - 1 || q.bottom > box.bottom + 1 || q.width > box.width + 1); }).map(() => b.dataset.entry);
      }));
      const names = await page.$$eval('.st-tt__slot', (l) => l.every((b) => (b.getAttribute('aria-label') || '').length > 10));
      if (r.length) bad.push(`${lang}/${w}: ${r.join(',')}`);
      if (!names) bad.push(`${lang}/${w}: accessible names missing`);
      await close();
    }
  }
  assert(!bad.length, bad.join(' | '));
  return '12 combinations, 18 slots each';
});

await h.test('QA-02: every route renders in both languages with one h1, the right dir/lang and no console errors', async () => {
  const issues = [];
  for (const lang of ['ar', 'en']) {
    const { page, logs, close } = await h.open('#admin/overview');
    if (lang === 'en') await page.click('.ad-topbar button:has-text("English")');
    for (const r of ROUTES) {
      await go(page, r);
      const s = await page.evaluate(() => ({ h1: document.querySelectorAll('h1').length, dir: document.documentElement.dir, lang: document.documentElement.lang, title: document.title }));
      if (s.h1 !== 1) issues.push(`${lang}${r}: h1=${s.h1}`);
      if (s.dir !== (lang === 'ar' ? 'rtl' : 'ltr') || s.lang !== lang) issues.push(`${lang}${r}: ${s.dir}/${s.lang}`);
      if (!s.title) issues.push(`${lang}${r}: empty title`);
    }
    if (logs.length) issues.push(...logs.map((l) => `${lang}: ${l}`));
    await close();
  }
  assert(!issues.length, issues.slice(0, 6).join(' | '));
  return `${ROUTES.length} routes × 2 languages`;
});

await h.test('QA-03: full journey — public site → sign-in → student app → admin renews → account page; admin data survives leaving #admin', async () => {
  const { page, logs, close } = await h.open('#home');
  await go(page, '#app');
  await enterApp(page, 'locked', 'locked');
  await go(page, '#admin/students/stu-linked');
  await page.waitForSelector('[data-testid=linked-note]');
  await go(page, '#admin/subscriptions');
  await page.click('[data-manage=sub-linked]');
  await page.click('[data-testid=sub-manage] [data-action=renew]');
  await page.click('[data-testid=sub-confirm]');
  await page.keyboard.press('Escape');
  await go(page, '#app/home');
  await page.waitForSelector('[data-testid=student-app]');
  await go(page, '#account');
  await page.waitForTimeout(150);
  await go(page, '#admin/audit');
  const acts = await page.$$eval('[data-audit]', (l) => l.map((x) => x.dataset.audit));
  assert(acts.includes('sub.renew') && acts.includes('student.open'), acts.join());
  assert(!logs.length, logs.join(' | '));
  const st = await storageSnapshot(page);
  assert(Object.values(st).every((v) => v === 0), JSON.stringify(st));
  await close();
});

await h.test('QA-04: escaping — markup typed into names, replies and notes is shown as text, never as HTML', async () => {
  const { page, close } = await h.open('#admin/students');
  const evil = '<img src=x onerror="window.__pwned=1"><b>x</b>';
  await page.click('[data-testid=add-student]');
  await page.fill('.ui-modal input[name=name]', evil);
  await page.fill('.ui-modal input[name=email]', 'evil@student.example');
  await page.click('[data-testid=add-student-submit]');
  await page.waitForTimeout(100);
  await go(page, '#admin/support/tk-1');
  await page.fill('textarea[name=body]', evil);
  await page.click('[data-testid=send-reply]');
  await go(page, '#admin/settings');
  await page.fill('input[name=platformName]', '<i>n</i>');
  await page.click('[data-testid=save-settings]');
  await go(page, '#admin/audit');
  await go(page, '#admin/students');
  const r = await page.evaluate(() => ({ pwned: window.__pwned === 1, imgs: document.querySelectorAll('main img[src="x"], main b, .ad-sidebar i').length, shown: document.body.innerText.includes('<img src=x') }));
  assert(!r.pwned && r.imgs === 0 && r.shown, JSON.stringify(r));
  await close();
});

await h.test('QA-05: external links open in a new tab with rel=noopener; no request leaves the preview except the font stylesheet', async () => {
  const { page, requests, close } = await h.open('#admin/contact');
  const card = '[data-testid="contact-stf-admin"]';
  await page.fill(`${card} input[name=whatsapp]`, '+970599123456');
  await page.click(`${card} [data-testid=save-contact]`);
  const bad = [];
  for (const r of ['#home', '#subscribe', '#admin/contact', '#app']) {
    await go(page, r);
    const l = await page.$$eval('a[href^="http"]', (as) => as.filter((a) => a.target === '_blank' && !/noopener/.test(a.rel)).map((a) => a.href));
    bad.push(...l);
  }
  assert(!bad.length, bad.join());
  const foreign = requests.filter((r) => !r.url.startsWith(h.base) && !/fonts\.(googleapis|gstatic)\.com/.test(r.url));
  assert(!foreign.length, foreign.map((r) => r.url).join());
  await close();
});

await h.test('QA-06: performance — every admin and student section renders within 300 ms of navigation', async () => {
  const { page, close } = await h.open('#app');
  await enterApp(page, 'active');
  const slow = [];
  const times = [];
  for (const r of [...ROUTES.filter((x) => x.startsWith('#admin')), '#app/home', '#app/courses', '#app/calendar', '#app/timetable', '#app/tasks', '#app/exams', '#app/library', '#app/progress', '#app/grades', '#app/space', '#app/settings', '#app/subscription']) {
    const ms = await page.evaluate(async (hash) => {
      const t0 = performance.now();
      window.location.hash = hash;
      await new Promise((res) => { const tick = () => (document.querySelector('#page-title') ? requestAnimationFrame(() => res()) : requestAnimationFrame(tick)); requestAnimationFrame(tick); });
      return performance.now() - t0;
    }, r);
    await page.waitForTimeout(60);
    times.push(ms);
    if (ms > 300) slow.push(`${r}: ${ms.toFixed(0)} ms`);
  }
  assert(!slow.length, slow.join(', '));
  times.sort((a, b) => a - b);
  return `median ${times[Math.floor(times.length / 2)].toFixed(0)} ms, max ${times.at(-1).toFixed(0)} ms over ${times.length} routes`;
});

await h.test('QA-07: memory — cycling through every section five times does not keep growing the JS heap', async () => {
  const { page, context, close } = await h.open('#app');
  await enterApp(page, 'active');
  const cdp = await context.newCDPSession(page);
  const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Runtime.getHeapUsage')).usedSize; };
  const cycle = async () => { for (const r of [...ROUTES.filter((x) => x.startsWith('#admin')), '#app/home', '#app/calendar', '#app/timetable', '#app/library']) await go(page, r); };
  await cycle();
  const a = await heap();
  for (let i = 0; i < 4; i++) await cycle();
  const b = await heap();
  const growMb = (b - a) / 1e6;
  assert(growMb < 8, `heap grew ${growMb.toFixed(1)} MB`);
  return `heap ${(a / 1e6).toFixed(1)} → ${(b / 1e6).toFixed(1)} MB after 4 more cycles`;
});

await h.test('QA-08: keyboard — the admin dashboard is usable without a mouse (skip link, act-as, navigation, dialogs)', async () => {
  const { page, close } = await h.open('#admin/overview');
  await page.keyboard.press('Tab');
  assert(await page.evaluate(() => document.activeElement?.classList.contains('skip-link')), 'skip link first');
  await page.keyboard.press('Enter');
  assert(await page.evaluate(() => document.activeElement?.id === 'main'), 'skip link moves focus to main');
  await page.focus('[data-testid=act-as] select');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(80);
  assert(await page.inputValue('[data-testid=act-as] select') !== 'stf-owner', 'act-as changes with the keyboard');
  await page.selectOption('[data-testid=act-as] select', 'stf-owner');
  await page.focus('.ad-sidebar a[data-section=students]');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(120);
  assert(page.url().endsWith('#admin/students'), page.url());
  const outline = await page.evaluate(() => { const a = document.querySelector('.ad-sidebar a[data-section=support]'); a.focus(); const s = getComputedStyle(a); return s.outlineStyle !== 'none' || s.boxShadow !== 'none'; });
  assert(outline, 'visible focus on sidebar links');
  await page.focus('[data-testid=add-student]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.ui-modal');
  for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
  assert(await page.evaluate(() => Boolean(document.activeElement?.closest('.ui-modal'))), 'focus stays inside the dialog');
  await close();
});

await h.test('QA-09: the 1C account states still gate the student app after admin actions (D-04 regression)', async () => {
  for (const [scenario, expect] of [['readOnly', 'app'], ['locked', 'locked'], ['suspended', 'suspended'], ['pending', 'pending']]) {
    const { page, close } = await h.open('#app');
    await enterApp(page, scenario, expect);
    await go(page, '#admin/overview');
    await go(page, '#app/home');
    if (expect === 'app') await page.waitForSelector('[data-testid=student-app]');
    else await page.waitForSelector(`[data-testid=app-gate][data-screen=${expect}]`);
    await close();
  }
  return 'readOnly, locked, suspended, pending';
});

const failed = await h.finish('reports/e2e-1f.json');
process.exit(failed ? 1 : 0);
