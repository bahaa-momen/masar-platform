// Phase 1D-5 browser tests: library (A-5), progress, grades, and local files (D-28):
// AT-F01…AT-F15, OF-1…OF-4, P-1…P-7. Fixtures: tests/fixtures/1d (sentinel SENTINEL-1D-7f3a9c).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startStudentHarness, assert, enterApp, storageSnapshot } from './student-harness.mjs';

const FX = path.resolve('tests/fixtures/1d');
const SENT = 'SENTINEL-1D-7f3a9c';
const H = await startStudentHarness();
const { open, test, shots, base } = H;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st1d-'));
const LECTURE = '#app/library/sp-cs/c-cs201/i0/ll-c-cs201-0-1';
const go = async (page, hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(150); };
const live = (page) => page.evaluate(() => globalThis.__blobLive ?? 0);
// Non-ASCII paths are passed as in-memory payloads: Playwright's path hand-off does not fire "change" for them here.
const pick = async (page, ...files) => page.setInputFiles('[data-testid=local-input]', files.map((f) => {
  const p = path.isAbsolute(f) ? f : path.join(FX, f);
  return /^[\x20-\x7e]+$/.test(path.basename(p)) ? p : { name: path.basename(p), mimeType: 'image/png', buffer: fs.readFileSync(p) };
}));
const viewer = async (page) => page.waitForSelector('[data-testid=local-viewer]');
const closeViewer = async (page) => { await page.keyboard.press('Escape'); await page.waitForSelector('[data-testid=local-viewer]', { state: 'detached' }); };
const pdfReady = (page, pages, at = null) => page.waitForSelector(`[data-testid=local-pdf][data-pages="${pages}"]${at ? `[data-page="${at}"]` : ''}[data-busy=false]`, { timeout: 15000 });
async function library(viewport) {
  const s = await open('#app', viewport);
  await enterApp(s.page, 'active');
  await go(s.page, LECTURE);
  await s.page.waitForSelector('[data-testid=local-opener]');
  return s;
}
/** P-2/P-3: every request is a same-origin GET without a body, and carries no file data. */
function auditRequests(requests, names = []) {
  const bad = [];
  for (const r of requests) {
    const fonts = /fonts\.(googleapis|gstatic)\.com/.test(r.url);
    if (!fonts && !r.url.startsWith(base)) bad.push(`other origin: ${r.url}`);
    if (r.method !== 'GET') bad.push(`${r.method} ${r.url}`);
    if (r.body) bad.push(`body on ${r.url}`);
    if (!fonts && r.url.startsWith(base)) { const p = new URL(r.url).pathname; if (p !== '/' && !p.startsWith('/assets/')) bad.push(`path ${p}`); }
    const blob = `${r.url} ${JSON.stringify(r.headers ?? {})} ${r.body ?? ''}`;
    for (const needle of [SENT, 'blob:', ...names]) if (blob.includes(needle)) bad.push(`leak "${needle}" in ${r.url}`);
  }
  return bad;
}

// ---------------- 1D-5a: library, progress, grades ----------------
await test('Library (A-5): root → spec → course → instructor → lecture by URL; disclosure buttons with aria-expanded; aria-current; breadcrumb', async () => {
  const { page, logs, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/library');
  await page.waitForSelector('[data-page=library][data-level=root]');
  assert(await page.locator('.st-libnav [role=tree], .st-libnav [role=treeitem]').count() === 0, 'ARIA tree used');
  const spec = page.locator('.st-libnav .st-disc__btn').first();
  assert(await spec.getAttribute('aria-expanded') === 'false', 'spec not collapsed');
  await spec.click();
  assert(await spec.getAttribute('aria-expanded') === 'true', 'spec not expanded');
  const panel = await spec.getAttribute('aria-controls');
  assert(await page.locator(`#${panel}`).isVisible(), 'controlled list hidden');
  for (const [hash, level] of [['#app/library/sp-cs', 'spec'], ['#app/library/sp-cs/c-cs201', 'course'], ['#app/library/sp-cs/c-cs201/i1', 'instructor'], [LECTURE, 'lecture']]) {
    await go(page, hash);
    await page.waitForSelector(`[data-page=library][data-level=${level}]`);
    assert(await page.locator('.st-libnav [aria-current=page]').count() === 1, `${level}: aria-current`);
    assert(await page.evaluate(() => document.activeElement?.id) === 'page-title', `${level}: focus`);
  }
  assert(await page.locator('.st-crumbs li').count() === 5, 'breadcrumb depth');
  assert(await page.locator('.st-lib__content tbody tr').count() === 3, 'files of lecture 1');
  await go(page, '#app/library/sp-cs/c-ma203');
  await page.waitForSelector('[data-level=notFound]');
  assert(!logs.length, logs.join(' | '));
  await close();
});

await test('Library keyboard: Tab reaches the disclosure button, Enter toggles it (no arrow keys needed)', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/library');
  await page.waitForSelector('[data-level=root]');
  const btn = page.locator('.st-libnav .st-disc__list--root > li > .st-disc__row > .st-disc__btn').nth(1);
  await btn.focus();
  await page.keyboard.press('Enter');
  assert(await btn.getAttribute('aria-expanded') === 'true', 'Enter did not expand');
  await page.keyboard.press('Space');
  assert(await btn.getAttribute('aria-expanded') === 'false', 'Space did not collapse');
  await close();
});

await test('Library search, tags and favourites filter the sample entries; details show metadata only (AT-F12)', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/library');
  await page.fill('main input[type=search]', 'recording');
  const n = await page.locator('.st-lib__content tbody tr').count();
  assert(n > 0 && n < 41, `search rows ${n}`);
  await page.fill('main input[type=search]', '');
  await page.click('.st-lib-tools button:has-text("ملخص")');
  const tags = await page.$$eval('.st-lib__content tbody tr', (rows) => rows.every((r) => r.textContent.includes('ملخص')));
  assert(tags, 'tag filter');
  await page.click('.st-lib-tools button:has-text("كل الوسوم")');
  await page.locator('.st-lib-tools [role=switch]').click();
  const favs = await page.locator('.st-lib__content tbody tr').count();
  assert(favs > 0 && await page.locator('.st-lib__content tbody .st-fav').count() === favs, 'favourites');
  await page.locator('.st-lib__content tbody button:has-text("التفاصيل")').first().click();
  const info = page.locator('[data-testid=sample-file-info]');
  await info.waitFor();
  assert(await page.locator('[role=dialog] img, [role=dialog] video, [role=dialog] canvas, [role=dialog] iframe').count() === 0, 'fake preview');
  assert((await info.innerText()).includes('بيانات وصفية فقط'), 'metadata note');
  await close();
});

await test('Progress (D-20): academic indicators only, decorative chart has a table alternative; Grades (§6.4): "3.42 / 4.00", no letter grades, switch to "84.5 / 100"', async () => {
  const { page, logs, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/progress');
  await page.waitForSelector('[data-page=progress] .st-bars');
  assert(await page.locator('.st-bars').getAttribute('aria-hidden') === 'true', 'chart not hidden from AT');
  assert(await page.locator('[data-page=progress] table').count() === 1, 'no table alternative');
  const text = await page.locator('main').evaluate((m) => { const c = m.cloneNode(true); c.querySelectorAll('.st-page-head__desc').forEach((e) => e.remove()); return c.innerText; });
  assert(!/نقاط|شارة إنجاز|سلسلة/.test(text), 'gamification words');
  await go(page, '#app/grades');
  await page.waitForSelector('[data-testid=gpa-semester]');
  assert((await page.getByTestId('gpa-semester').innerText()).replace(/\s/g, '') === '3.42/4.00', 'gpa4 format');
  assert(!/\b(A\+?|B\+?|C\+?|D\+?|F)\b/.test(await page.locator('main').innerText()), 'letter grades shown');
  await page.click('[data-testid=sample-strip] button');
  await page.check('input[name=sim-scheme][value=pct100]', { force: true });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('[data-testid=gpa-semester]')?.textContent?.replace(/\s/g, '') === '84.5/100');
  assert(!logs.length, logs.join(' | '));
  await close();
});

// ---------------- 1D-5b: local files ----------------
await test('No PDF.js request before the first PDF is chosen (images and video open without it)', async () => {
  const { page, requests, close } = await library();
  await pick(page, 'pic.png'); await viewer(page); await closeViewer(page);
  await pick(page, 'clip.mp4'); await viewer(page); await closeViewer(page);
  assert(!requests.some((r) => r.url.includes('/assets/pdfjs/')), 'pdfjs requested early');
  await pick(page, 'doc3.pdf'); await pdfReady(page, 3);
  assert(requests.some((r) => r.url.endsWith('/assets/pdfjs/pdf.min.js')), 'pdfjs not loaded lazily');
  await close();
});

await test('AT-F01 + AT-F15: MP4 plays, duration shown, speed changes, .vtt subtitles; after pause and after the end the video can play again (URL kept while open)', async () => {
  const { page, close } = await library();
  await pick(page, 'clip.mp4');
  await viewer(page);
  await page.waitForSelector('[data-testid=video-duration]');
  await page.click('button[aria-label*="1.5"]');
  assert(await page.evaluate(() => document.querySelector('video').playbackRate) === 1.5, 'speed');
  await page.setInputFiles('[data-testid=sub-input]', path.join(FX, 'subs.vtt'));
  await page.waitForSelector('[data-testid=subs-on]');
  assert(await page.locator('video track').count() === 1, 'track');
  assert(await live(page) === 2, 'video + subtitle URLs');
  await page.evaluate(async () => { const v = document.querySelector('video'); v.muted = true; v.playbackRate = 2; await v.play(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('video').pause());
  assert(await live(page) === 2, 'URL revoked on pause');
  await page.evaluate(() => new Promise((res) => { const v = document.querySelector('video'); v.onended = res; v.play(); }));
  assert(await live(page) === 2, 'URL revoked at the end');
  const replay = await page.evaluate(async () => { const v = document.querySelector('video'); v.currentTime = 0; await v.play(); await new Promise((r) => setTimeout(r, 300)); return v.currentTime > 0; });
  assert(replay, 'cannot replay');
  await page.setInputFiles('[data-testid=sub-input]', path.join(FX, 'subs.srt'));
  assert((await page.locator('[role=dialog] [role=alert]').innerText()).includes('.srt'), 'srt message');
  await closeViewer(page);
  assert(await live(page) === 0, 'URLs left after close');
  await close();
});

await test('AT-F02: PNG, JPEG and SVG show; zoom (buttons and keys), rotate, fit work; the SVG script does not run', async () => {
  const { page, close } = await library();
  for (const f of ['pic.png', 'pic.jpg', 'evil.svg']) {
    await pick(page, f);
    await viewer(page);
    await page.waitForFunction(() => document.querySelector('[data-testid=local-image]')?.naturalWidth > 0);
    await page.click('[role=dialog] button[aria-label="تكبير"]');
    assert((await page.getByTestId('zoom-level').innerText()).includes('125'), `${f}: zoom`);
    await page.locator('[role=dialog] [role=group][aria-label="منطقة الصورة"]').focus();
    await page.keyboard.press('0');
    assert((await page.getByTestId('zoom-level').innerText()) === 'ملاءمة الشاشة', `${f}: key 0`);
    await page.click('[role=dialog] button:has-text("تدوير")');
    assert((await page.getByTestId('local-image').getAttribute('style')).includes('rotate(90deg)'), `${f}: rotate`);
    await closeViewer(page);
  }
  assert(await page.evaluate(() => globalThis.__svgRan) === undefined, 'SVG script ran');
  assert(!(await page.title()).includes(SENT), 'SVG changed the title');
  await close();
});

await test('AT-F03: 3-page PDF — page count, next/previous/go-to, zoom, text layer, links only after a warning', async () => {
  const { page, requests, close } = await library();
  await pick(page, 'doc3.pdf');
  await pdfReady(page, 3);
  assert((await page.getByTestId('page-count').innerText()).includes('1') && (await page.getByTestId('page-count').innerText()).includes('3'), 'count');
  assert((await page.locator('.st-textlayer').innerText()).includes('Page one'), 'text layer');
  await page.click('[role=dialog] button[aria-label="الصفحة التالية"]');
  await pdfReady(page, 3, 2);
  assert(await page.getByTestId('local-pdf').getAttribute('data-page') === '2', 'next');
  await page.waitForSelector('.st-pdflink');
  await page.click('.st-pdflink');
  assert((await page.locator('[role=dialog] [role=alert]').innerText()).includes('example.org'), 'link warning');
  await page.click('[role=dialog] [role=alert] button:has-text("إلغاء")');
  await page.fill('[role=dialog] .st-goto input', '3');
  await page.click('[role=dialog] .st-goto button');
  await page.waitForTimeout(100);
  await pdfReady(page, 3, 3);
  assert((await page.locator('.st-textlayer').innerText()).includes('Page three'), 'go to page 3');
  const w1 = await page.locator('.st-pdfpage canvas').evaluate((c) => c.getBoundingClientRect().width);
  await page.click('[role=dialog] button[aria-label="تكبير"]');
  await page.waitForFunction((w) => document.querySelector('.st-pdfpage canvas').getBoundingClientRect().width !== w, w1);
  const w2 = await page.locator('.st-pdfpage canvas').evaluate((c) => c.getBoundingClientRect().width);
  assert(w2 !== w1, 'zoom did not change the page size');
  assert(!requests.some((r) => r.url.includes('example.org')), 'link opened without consent');
  await page.screenshot({ path: `${shots}/pdf-viewer.png` });
  await closeViewer(page);
  await close();
});

await test('AT-F04: .mkv and .docx get "not supported" — no empty player; protected PDF and damaged PDF get their own messages', async () => {
  const { page, close } = await library();
  for (const [f, p] of [['clip.mkv', 'unsupported'], ['notes.docx', 'unsupported'], ['protected.pdf', 'protected'], ['broken.pdf', 'broken']]) {
    await pick(page, f);
    await page.waitForSelector(`[data-problem=${p}]`, { timeout: 15000 });
    assert(await page.locator('[role=dialog] video, [role=dialog] img[data-testid], [role=dialog] canvas').count() === 0 || p !== 'unsupported', `${f}: player shown`);
    assert(await page.locator(`[data-problem=${p}][role=alert]`).count() === 1, `${f}: alert`);
    await closeViewer(page);
  }
  assert(await live(page) === 0, 'URLs left');
  await close();
});

await test('AT-F05 + AT-F06: over the provisional warn size → warning with continue/cancel; a file changed after choosing → "no longer available" + choose again; over the refuse size → polite refusal', async () => {
  const { page, close } = await library();
  const big = path.join(TMP, 'big-file.pdf');
  fs.writeFileSync(big, ''); fs.truncateSync(big, 101e6);
  await pick(page, big);
  await page.waitForSelector('.st-local__confirm');
  assert(await page.locator('[data-testid=local-viewer]').count() === 0, 'opened before confirming');
  await page.click('.st-local__confirm button:has-text("إلغاء")');
  assert(await page.locator('.st-local__confirm').count() === 0, 'cancel');
  await pick(page, big);
  await page.waitForSelector('.st-local__confirm');
  fs.appendFileSync(big, 'changed');
  await page.click('.st-local__confirm button:has-text("متابعة")');
  await page.waitForSelector('[data-problem=gone]', { timeout: 15000 });
  assert(await page.locator('[data-problem=gone] button:has-text("اختر الملف من جديد")').count() === 1, 'choose again');
  await closeViewer(page);
  const huge = path.join(TMP, 'huge-file.pdf');
  fs.writeFileSync(huge, ''); fs.truncateSync(huge, 501e6);
  await pick(page, huge);
  await page.waitForSelector('[data-problem=tooLarge]');
  await closeViewer(page);
  await close();
});

await test('AT-F07: zero live URLs after close, after replacing the file, after leaving the library, after D-04 locks, after sign-out; revoked URL is unreadable', async () => {
  const s = await library();
  const { page } = s;
  await pick(page, 'pic.png'); await viewer(page);
  const url = await page.getByTestId('local-image').getAttribute('src');
  await closeViewer(page);
  assert(await live(page) === 0, 'after close');
  const readable = await page.evaluate(async (u) => { try { await (await fetch(u)).blob(); return true; } catch { return false; } }, url);
  assert(!readable, 'revoked URL still readable');
  await pick(page, 'pic.png'); await viewer(page);
  await page.keyboard.press('Escape');
  await pick(page, 'pic.jpg'); await viewer(page);
  assert(await live(page) === 1, 'replace left two URLs');
  assert(await page.evaluate(() => globalThis.__blobPeak) <= 2, 'peak over 2');
  await page.evaluate(() => { location.hash = '#app/home'; });
  await page.waitForSelector('[data-page=home]');
  assert(await live(page) === 0, 'after leaving library');
  await s.close();
  // D-04 lock while a file is open: the preview tools open on top of the viewer and lock the session.
  const t = await library();
  await pick(t.page, 'clip.mp4'); await viewer(t.page);
  assert(await live(t.page) === 1, 'video URL');
  await t.page.evaluate(() => document.querySelector('[data-testid=sample-strip] button').click());
  await t.page.waitForSelector('[role=dialog] .auth-sim');
  await t.page.check('input[name=sim-scenario][value=locked]', { force: true });
  await t.page.click('[role=dialog] .auth-sim button');
  await t.page.waitForSelector('[data-testid=app-gate][data-screen=locked]');
  assert(await live(t.page) === 0, 'after D-04 lock');
  await t.close();
  const u = await library();
  await pick(u.page, 'pic.png'); await viewer(u.page);
  await u.page.keyboard.press('Escape');
  await u.page.click('.st-topbar__actions > .ui-menu > button');
  await u.page.click('[role=menuitem]:has-text("تسجيل الخروج")');
  await u.page.waitForFunction(() => location.hash === '#login');
  assert(await live(u.page) === 0, 'after sign-out');
  await u.close();
});

await test('AT-F09: cancelling the file chooser changes nothing and shows no error', async () => {
  const { page, logs, close } = await library();
  await page.setInputFiles('[data-testid=local-input]', []);
  await page.waitForTimeout(200);
  assert(await page.locator('[data-testid=local-viewer], .st-local [role=alert]').count() === 0, 'something opened');
  assert(!logs.length, logs.join(' | '));
  await close();
});

await test('AT-F10: the viewer is a dialog named after the file, traps focus, Esc closes and focus returns to "Open a file"', async () => {
  const { page, close } = await library();
  await page.getByTestId('open-local').focus();
  await pick(page, 'pic.png');
  await viewer(page);
  const name = await page.evaluate(() => { const d = document.querySelector('[role=dialog]'); return document.getElementById(d.getAttribute('aria-labelledby'))?.textContent; });
  assert(name?.includes('pic.png'), `dialog name ${name}`);
  for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
  assert(await page.evaluate(() => Boolean(document.activeElement?.closest('[role=dialog]'))), 'focus escaped the dialog');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  assert(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')) === 'open-local', 'focus not returned');
  await close();
});

await test('AT-F11: Arabic and Latin file names are isolated (no reordering); both languages, both themes and 360/768/1280/1920 have no horizontal overflow', async () => {
  for (const [w, h] of [[360, 760], [768, 1024], [1280, 900], [1920, 1080]]) {
    const { page, close } = await library({ width: w, height: h });
    await pick(page, 'صورة-تجريبية.png');
    await viewer(page);
    const title = await page.locator('[role=dialog] h2').innerText();
    assert(title.includes('صورة-تجريبية.png'), `name ${title}`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(over <= 0, `${w}: overflow ${over}`);
    await page.screenshot({ path: `${shots}/viewer-${w}.png` });
    await closeViewer(page);
    if (w === 1280) {
      await page.click('.st-topbar__actions > button[aria-label*="الوضع"]');
      await page.click('.st-topbar__actions > .ui-menu > button');
      await page.click('[role=menuitem]:has-text("English")');
      await page.waitForSelector('html[dir=ltr]');
      await pick(page, 'doc3.pdf'); await pdfReady(page, 3);
      assert((await page.getByTestId('page-count').innerText()).startsWith('Page 1 of 3'), 'English pdf UI');
      await page.screenshot({ path: `${shots}/viewer-en-dark.png` });
      await closeViewer(page);
    }
    await close();
  }
});

await test('AT-F12: no "upload" word or button anywhere in #app', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  for (const h of ['#app/home', '#app/library', LECTURE, '#app/courses/c-cs201/files', '#app/settings', '#app/assistant']) {
    await go(page, h);
    const text = await page.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('[aria-label],[title]')].map((e) => `${e.getAttribute('aria-label')} ${e.getAttribute('title')}`).join(' '));
    assert(!/رفع|upload/i.test(text), `${h}: upload wording`);
  }
  await close();
});

await test('AT-F13: a file dropped outside the zone changes nothing; dropped on the zone it opens in the viewer', async () => {
  const { page, close } = await library();
  const before = await page.evaluate(() => location.href);
  const drop = async (selector) => {
    const dt = await page.evaluateHandle(async () => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'dropped.png', { type: 'image/png' })); return d; });
    await page.dispatchEvent(selector, 'dragover', { dataTransfer: dt });
    await page.dispatchEvent(selector, 'drop', { dataTransfer: dt });
  };
  await drop('main h1');
  await page.waitForTimeout(200);
  assert(await page.evaluate(() => location.href) === before, 'navigated');
  assert(await page.locator('[data-testid=local-viewer]').count() === 0, 'opened from outside the zone');
  await drop('[data-testid=drop-zone]');
  await viewer(page);
  await close();
});

await test('AT-F14: viewing works during the read-only period, with the banner shown', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'readOnly');
  await go(page, LECTURE);
  assert(await page.locator('.ui-banner[data-kind=readonly]').count() === 1, 'banner');
  await pick(page, 'doc3.pdf');
  await pdfReady(page, 3);
  await close();
});

// ---------------- Offline (OF-1…OF-4) and privacy (P-1…P-7) ----------------
await test('OF-1: first PDF while offline → "the reader needs a connection the first time", no fake view, no request carries file data', async () => {
  const { page, context, requests, close } = await library();
  await context.setOffline(true);
  await pick(page, 'doc3.pdf');
  await page.waitForSelector('[data-problem=needsNetwork]', { timeout: 15000 });
  assert(await page.locator('[role=dialog] canvas').count() === 0, 'fake view');
  const bad = auditRequests(requests, ['doc3.pdf']);
  assert(!bad.length, bad.join(' | '));
  await close();
});

await test('OF-2 / OF-3 / OF-4 + P-1 positive control: reader loaded → offline still shows a PDF; a PDF needing a not-yet-loaded resource is never claimed complete; back online it renders and only GETs resources', async () => {
  const { page, context, requests, logs, close } = await library();
  await pick(page, 'doc3.pdf'); await pdfReady(page, 3); await closeViewer(page);
  await context.setOffline(true);
  const b = path.join(TMP, 'b.pdf'); fs.copyFileSync(path.join(FX, 'doc3.pdf'), b);
  await pick(page, b); await pdfReady(page, 3);
  assert((await page.locator('.st-textlayer').innerText()).includes('Page one'), 'OF-2 render offline');
  assert(await page.locator('.st-viewer__offline').count() === 1, 'offline notice');
  await closeViewer(page);
  const before = requests.length;
  await pick(page, 'cjk.pdf');
  await page.waitForSelector('[data-testid=local-pdf]');
  await page.waitForTimeout(1500);
  assert(await page.locator('.st-viewer__offline[role=status]').count() === 1, 'OF-3: completeness claimed while offline');
  await context.setOffline(false);
  await page.click('[role=dialog] button:has-text("إعادة الرسم")');
  await pdfReady(page, 1);
  const after = requests.slice(before);
  assert(after.some((r) => r.url.includes('/assets/pdfjs/cmaps/')), 'P-1 positive control: cmap request from the worker not seen');
  const bad = auditRequests(after, ['cjk.pdf']);
  assert(!bad.length, `OF-4: ${bad.join(' | ')}`);
  assert(!logs.some((l) => l.includes(SENT) || l.includes('cjk.pdf') || l.includes('doc3.pdf')), 'P-6 console');
  await close();
});

await test('P-1…P-6: full scenario over every type (open, play, navigate, close) — same-origin GETs without body only; no sentinel, file name, size or blob: in any request; storage empty; console clean', async () => {
  const { page, requests, logs, close } = await library();
  const names = ['clip.mp4', 'subs.vtt', 'pic.png', 'pic.jpg', 'evil.svg', 'doc3.pdf', 'cjk.pdf'];
  for (const f of ['clip.mp4', 'pic.png', 'pic.jpg', 'evil.svg', 'doc3.pdf', 'cjk.pdf']) {
    await pick(page, f);
    await viewer(page);
    if (f.endsWith('.pdf')) await page.waitForSelector('[data-testid=local-pdf][data-busy=false]', { timeout: 15000 });
    if (f === 'clip.mp4') { await page.setInputFiles('[data-testid=sub-input]', path.join(FX, 'subs.vtt')); await page.evaluate(async () => { const v = document.querySelector('video'); v.muted = true; await v.play(); }); await page.waitForTimeout(400); }
    await closeViewer(page);
  }
  const bad = auditRequests(requests, names);
  assert(!bad.length, bad.join(' | '));
  assert(!requests.some((r) => /^(ws|wss):/.test(r.url) || r.type === 'websocket' || r.type === 'ping'), 'websocket/beacon');
  const st = await storageSnapshot(page);
  assert(Object.values(st).every((v) => v === 0), `storage ${JSON.stringify(st)}`);
  assert(!logs.some((l) => names.some((n) => l.includes(n)) || l.includes(SENT)), `console: ${logs.join(' | ')}`);
  assert(await live(page) === 0, 'URLs left');
  const pdfFiles = [...new Set(requests.filter((r) => r.url.includes('/assets/pdfjs/')).map((r) => new URL(r.url).pathname))];
  return `${requests.length} requests; PDF.js files: ${pdfFiles.join(', ')}`;
});

await test('P-7 (separate): Google Fonts requests are GET without a body and carry no file data', async () => {
  const { page, requests, close } = await library();
  await pick(page, 'doc3.pdf'); await pdfReady(page, 3); await closeViewer(page);
  const fonts = requests.filter((r) => /fonts\.(googleapis|gstatic)\.com/.test(r.url));
  assert(fonts.length > 0, 'no font request seen (test incomplete)');
  assert(fonts.every((r) => r.method === 'GET' && !r.body && !r.url.includes(SENT) && !r.url.includes('doc3')), 'font request carries data');
  await close();
  return `${fonts.length} font request(s): ${fonts.map((r) => new URL(r.url).host).join(', ')}`;
});


await test('R-05 environment check (preview tools): blob: images and workers work here; PDF reader mode is reported', async () => {
  const { page, requests, close } = await library();
  await pick(page, 'doc3.pdf'); await pdfReady(page, 3); await closeViewer(page);
  await page.click('[data-testid=sample-strip] button');
  await page.click('[data-testid=env-check]');
  const txt = await page.getByTestId('env-result').innerText();
  assert((txt.match(/يعمل/g) || []).length >= 2 && !txt.includes('لا يعمل') && txt.includes('مع عامل منفصل'), txt);
  assert(await live(page) === 0, 'check left URLs');
  assert(!auditRequests(requests).length, 'requests');
  await close();
  return txt.replace(/\n/g, ' | ');
});

const failed = await H.finish('reports/e2e-student-files.json');
fs.rmSync(TMP, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
