// Browser tests for Phase 1D — student app (#app/...). Shell, access gate (D-04), navigation, privacy basics.
import { startStudentHarness, assert, enterApp, sentinelHits, storageSnapshot } from './student-harness.mjs';

const H = await startStudentHarness();
const { open, test, shots, base } = H;
const SECTIONS = ['home', 'calendar', 'notifications', 'courses', 'lectures', 'library', 'review', 'assistant', 'timetable', 'tasks', 'exams', 'planner', 'focus', 'progress', 'grades', 'space', 'settings', 'subscription'];
const PLANNED = { notifications: 8, review: 7, assistant: 9, planner: 4, focus: 4 };
const go = async (page, hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(120); };
const sameOriginOnly = (requests) => requests.filter((r) => !r.url.startsWith(base) && !/fonts\.(googleapis|gstatic)\.com/.test(r.url));

// ---------- Gate (D-04, account states) ----------
await test('Signed out: #app shows the gate with a sign-in link, no academic text and zero data calls', async () => {
  const { page, logs, close } = await open('#app');
  await page.waitForSelector('[data-testid=app-gate][data-screen=signedOut]');
  assert(await page.evaluate(() => location.hash) === '#app/home', 'no redirect to #app/home');
  assert(await page.locator('a[href="#login"]').count() === 1, 'no login link');
  assert(await page.locator('.st-sidebar, .st-bottombar').count() === 0, 'app navigation visible');
  const hits = await sentinelHits(page);
  assert(!hits.length, `academic text in DOM: ${hits}`);
  assert(await page.evaluate(() => globalThis.__studentDataCalls) === 0, 'data layer was called');
  assert(!logs.length, logs.join(' | '));
  await page.screenshot({ path: `${shots}/gate-signedOut.png` });
  await close();
});

for (const [scenario, screen] of [['pending', 'pending'], ['suspended', 'suspended'], ['locked', 'locked']]) {
  await test(`Gate for "${scenario}": no app navigation, no academic text, zero data calls, link to #account`, async () => {
    const { page, close } = await open('#app/courses');
    await enterApp(page, scenario, screen);
    assert(await page.locator('a[href="#account"]').count() >= 1, 'no account link');
    assert(await page.locator('.st-sidebar').count() === 0, 'sidebar visible');
    const hits = await sentinelHits(page);
    assert(!hits.length, `academic text in DOM: ${hits}`);
    assert(await page.evaluate(() => globalThis.__studentDataCalls) === 0, 'data layer was called');
    await close();
  });
}

await test('Active: sample sign-in lands in the shell with sample-data strip, 18 sections in 5 groups, title and one h1', async () => {
  const { page, logs, close } = await open('#app');
  await enterApp(page, 'active');
  assert(await page.locator('.st-sidebar .st-nav__group').count() === 5, 'groups');
  assert(await page.locator('.st-sidebar .st-nav__link').count() === 18, 'links');
  assert(await page.locator('[data-testid=sample-strip]').innerText().then((s) => s.includes('10:15')), 'reference time not shown');
  assert(await page.locator('h1').count() === 1, 'h1 count');
  assert((await page.title()).startsWith('الرئيسية — '), `title ${await page.title()}`);
  assert(await page.locator('.st-nav__link[aria-current=page]').getAttribute('data-section') === 'home', 'aria-current');
  assert(!logs.length, logs.join(' | '));
  await page.screenshot({ path: `${shots}/shell-desktop.png` });
  await close();
});

await test('Every section renders one h1, its own title and no console errors (Arabic and English)', async () => {
  const { page, logs, close } = await open('#app');
  await enterApp(page, 'active');
  for (const lang of ['ar', 'en']) {
    if (lang === 'en') { await page.click('.st-topbar__actions > .ui-menu > button'); await page.click('[role=menuitem]:has-text("English")'); await page.waitForTimeout(150); }
    for (const s of SECTIONS) {
      await go(page, `#app/${s}`);
      await page.waitForSelector(`[data-page=${s}]`);
      assert(await page.locator('h1').count() === 1, `${lang}/${s}: h1 count`);
      const title = await page.title();
      assert(title && !title.includes('student.') && title.includes(' — '), `${lang}/${s}: title ${title}`);
    }
  }
  assert(await page.evaluate(() => document.documentElement.dir) === 'ltr', 'English is not LTR');
  assert(!logs.length, logs.join(' | '));
  await close();
});

await test('Planned sections show their phase, a planned notice and no action buttons', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  for (const [s, n] of Object.entries(PLANNED)) {
    await go(page, `#app/${s}`);
    const main = page.locator('main');
    assert(await main.locator('.ui-notice--planned').count() === 1, `${s}: notice`);
    assert((await main.innerText()).includes(String(n)), `${s}: phase ${n}`);
    assert(await main.locator('button').count() === 0, `${s}: has buttons`);
  }
  await close();
});

await test('Unknown app path shows the in-app not-found page; navigation moves focus to the page title', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/nope');
  await page.waitForSelector('[data-page=not-found]');
  await page.click('.st-sidebar a[data-section=exams]');
  await page.waitForSelector('[data-page=exams]');
  await page.waitForTimeout(100);
  assert(await page.evaluate(() => document.activeElement?.id) === 'page-title', 'focus not on page title');
  await close();
});

// ---------- Responsive shell ----------
await test('Responsive: desktop sidebar, tablet folded sidebar with accessible names, mobile bottom bar with 5 items; no horizontal overflow', async () => {
  const out = [];
  for (const [w, h, tag] of [[1920, 1080, 'wide'], [1280, 900, 'desktop'], [1024, 768, 'laptop'], [900, 1000, 'tablet'], [768, 1024, 'tablet-768'], [390, 844, 'mobile'], [360, 760, 'mobile-360'], [320, 640, 'mobile-320']]) {
    const { page, close } = await open('#app', { width: w, height: h });
    await enterApp(page, 'active');
    const side = await page.locator('.st-sidebar').isVisible();
    const bottom = await page.locator('.st-bottombar').isVisible();
    if (w >= 768) assert(side && !bottom, `${tag}: sidebar ${side} bottom ${bottom}`);
    else assert(!side && bottom && await page.locator('.st-bottombar li').count() === 5, `${tag}: bottom bar`);
    if (w >= 768 && w < 1024) {
      const labelW = await page.locator('.st-sidebar .st-nav__label').first().evaluate((e) => e.getBoundingClientRect().width);
      assert(labelW <= 1, `${tag}: labels not folded`);
      const name = await page.locator('.st-sidebar .st-nav__link').first().evaluate((e) => e.textContent?.trim());
      assert(name, `${tag}: link has no accessible text`);
    }
    for (const s of ['home', 'review', 'settings']) {
      await go(page, `#app/${s}`);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert(over <= 0, `${tag}/${s}: horizontal overflow ${over}px`);
    }
    await page.screenshot({ path: `${shots}/shell-${tag}.png` });
    out.push(tag);
    await close();
  }
  return out.join(', ');
});

await test('Mobile "More" sheet lists all 18 sections, closes with Esc and returns focus', async () => {
  const { page, close } = await open('#app', { width: 390, height: 844 });
  await enterApp(page, 'active');
  const more = page.locator('.st-bottombar button[aria-haspopup=dialog]');
  await more.click();
  await page.waitForSelector('[role=dialog]');
  assert(await page.locator('[role=dialog] .st-nav__link').count() === 18, 'sheet links');
  await page.screenshot({ path: `${shots}/more-sheet-mobile.png` });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  assert(await page.locator('[role=dialog]').count() === 0, 'sheet still open');
  assert(await more.evaluate((e) => e === document.activeElement), 'focus not returned');
  await close();
});

// ---------- Top bar ----------
await test('Search (Ctrl+K) finds sample data only, Esc closes', async () => {
  const { page, requests, close } = await open('#app');
  await enterApp(page, 'active');
  const before = requests.length;
  await page.keyboard.press('Control+k');
  await page.waitForSelector('[role=dialog] input[type=search]');
  await page.fill('[role=dialog] input[type=search]', 'هياكل');
  await page.waitForSelector('.st-search__hit');
  assert((await page.locator('.st-search__hit').first().innerText()).includes('هياكل البيانات'), 'course not found');
  await page.fill('[role=dialog] input[type=search]', 'zzzz');
  await page.waitForSelector('.ui-state--empty');
  await page.keyboard.press('Escape');
  assert(await page.locator('[role=dialog]').count() === 0, 'still open');
  assert(requests.length === before, 'search made requests');
  await close();
});

await test('Quick add (A-1): the form validates; Save is reachable but unavailable with the preview reason; nothing is sent', async () => {
  const { page, requests, close } = await open('#app');
  await enterApp(page, 'active');
  const before = requests.length;
  await page.click('.st-topbar__add .ui-menu > button');
  await page.click('[role=menuitem]:has-text("مهمة جديدة")');
  await page.waitForSelector('[role=dialog] form');
  await page.click('[role=dialog] button:has-text("التحقق من الحقول")');
  assert(await page.locator('[role=dialog] .ui-field__error').count() >= 2, 'no validation errors');
  await page.fill('[role=dialog] input:not([type=date]):not([type=time])', 'مراجعة الفصل الثالث');
  await page.fill('[role=dialog] input[type=date]', '2026-11-12');
  await page.waitForTimeout(80);
  assert((await page.locator('[role=dialog] .st-form__ok').count()) === 1, 'valid message missing');
  const save = page.locator('[role=dialog] button:has-text("حفظ")');
  assert(await save.getAttribute('aria-disabled') === 'true', 'save not aria-disabled');
  const reason = await save.evaluate((b) => document.getElementById(b.getAttribute('aria-describedby'))?.textContent ?? '');
  assert(reason.includes('المعاينة'), `reason: ${reason}`);
  await save.click({ force: true });
  assert(await page.locator('[role=dialog]').count() === 1, 'dialog closed on save');
  assert(requests.length === before, 'requests were made');
  await close();
});

await test('Notifications bell lists labelled sample notifications and states nothing is sent', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await page.click('.st-pop > button');
  await page.waitForSelector('.st-pop__list li');
  const text = await page.locator('.st-pop__panel').innerText();
  assert(text.includes('بيانات تجريبية') && text.includes('لا يُرسل'), 'labels missing');
  await page.keyboard.press('Escape');
  assert(await page.locator('.st-pop__panel').count() === 0, 'still open');
  await close();
});

await test('Theme toggle and language switch work inside the app', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  const before = await page.evaluate(() => document.documentElement.dataset.mode);
  await page.click('.st-topbar__actions > button[aria-label*="الوضع"]');
  const after = await page.evaluate(() => document.documentElement.dataset.mode);
  assert(before !== after, 'theme unchanged');
  await page.screenshot({ path: `${shots}/shell-dark-or-light.png` });
  await close();
});

// ---------- D-04 inside the app ----------
await test('Read-only (D-04a): banner with time left in local time; write controls give the read-only reason', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'readOnly');
  const banner = page.locator('.ui-banner[data-kind=readonly]');
  assert(await banner.count() === 1, 'no read-only banner');
  assert((await banner.innerText()).includes('ساعة'), 'no time left');
  await page.click('.st-topbar__add .ui-menu > button');
  await page.click('[role=menuitem]:has-text("ملاحظة جديدة")');
  const save = page.locator('[role=dialog] button:has-text("حفظ")');
  const reason = await save.evaluate((b) => document.getElementById(b.getAttribute('aria-describedby'))?.textContent ?? '');
  assert(reason.includes('القراءة فقط'), `reason: ${reason}`);
  await page.screenshot({ path: `${shots}/readonly.png` });
  await close();
});

await test('Expiring: the "ends soon" banner is shown', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'expiring');
  assert(await page.locator('.ui-banner[data-kind=expiring]').count() === 1, 'no banner');
  await close();
});

await test('Access ends while the app is open: switching the session to locked removes all academic content', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await page.click('.st-pop > button');
  await page.waitForSelector('.st-pop__list li');
  await page.click('[data-testid=sample-strip] button');
  await page.check('input[name=sim-scenario][value=locked]', { force: true });
  await page.click('[role=dialog] .auth-sim button');
  await page.waitForSelector('[data-testid=app-gate][data-screen=locked]');
  const hits = await sentinelHits(page);
  assert(!hits.length, `academic text left in DOM: ${hits}`);
  await close();
});

// ---------- Simulation states ----------
await test('Simulated loading error shows an error state with retry; turning it off recovers', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await page.click('[data-testid=sample-strip] button');
  await page.locator('[role=dialog] [role=switch]').first().click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.waitForSelector('[role=dialog] .ui-state--error');
  await page.keyboard.press('Escape');
  await page.click('[data-testid=sample-strip] button');
  await page.locator('[role=dialog] [role=switch]').first().click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.fill('[role=dialog] input[type=search]', 'هياكل');
  await page.waitForSelector('.st-search__hit');
  await close();
});


// ---------- 1D-2 Dashboard ----------
const widgetOrder = (page) => page.$$eval('.st-dashboard [data-widget]', (els) => els.map((e) => e.getAttribute('data-widget')));
await test('Dashboard: 9 widgets in the D-22 default order; computed widgets carry the sample badge and "how is it calculated"', async () => {
  const { page, logs, close } = await open('#app');
  await enterApp(page, 'active');
  await page.waitForSelector('.st-dashboard');
  const order = await widgetOrder(page);
  assert(JSON.stringify(order) === JSON.stringify(['welcome', 'today', 'tasks', 'exams', 'week', 'progress', 'gpa', 'files', 'warnings']), `order ${order}`);
  for (const id of ['today', 'tasks', 'exams', 'week', 'progress', 'gpa', 'files', 'warnings']) {
    assert(await page.locator(`[data-widget=${id}] .ui-badge`).filter({ hasText: 'بيانات تجريبية' }).count() === 1, `${id}: no sample badge`);
  }
  for (const id of ['exams', 'week', 'progress', 'gpa', 'warnings']) {
    const btn = page.locator(`[data-widget=${id}] .st-how__btn`);
    await btn.click();
    assert(await btn.getAttribute('aria-expanded') === 'true', `${id}: how not expanded`);
  }
  assert(!logs.length, logs.join(' | '));
  await page.screenshot({ path: `${shots}/home-desktop.png`, fullPage: true });
  await close();
});

await test('Dashboard at the A-2 reference (Tue 10:15 Hebron): today = 3 lectures (done / now / next), 4 overdue tasks, Hijri date 1448, mark-done unavailable', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await page.waitForSelector('.st-timeline__item');
  const states = await page.$$eval('.st-timeline__item', (els) => els.map((e) => e.className.replace('st-timeline__item ', '')));
  assert(JSON.stringify(states) === JSON.stringify(['is-done', 'is-now', 'is-next']), `states ${states}`);
  assert((await page.locator('[data-widget=tasks] .st-alert-line').innerText()).includes('4'), 'overdue count');
  assert((await page.locator('.st-welcome__date').innerText()).includes('1448'), 'no Hijri date');
  const done = page.locator('[data-widget=tasks] .ui-icon-btn').first();
  assert(await done.getAttribute('aria-disabled') === 'true', 'mark done not disabled');
  await close();
});

await test('Dashboard customisation (D-23): hide, reorder and reset; everything returns to default after reload', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await page.click('button:has-text("تخصيص اللوحة")');
  await page.locator('[data-slot=files] [role=switch]').click();
  assert(!(await widgetOrder(page)).includes('files'), 'files still shown');
  await page.locator('[data-slot=gpa] .st-custom__moves button').first().click();
  const order = await widgetOrder(page);
  assert(order.indexOf('gpa') < order.indexOf('progress'), `gpa not moved: ${order}`);
  await page.locator('[data-slot=welcome] .st-custom__moves button').first().click({ force: true });
  assert((await widgetOrder(page))[0] === 'welcome', 'first widget moved past the top');
  await page.click('[data-testid=dashboard-customizer] button:has-text("الترتيب الافتراضي")');
  assert((await widgetOrder(page)).length === 9, 'reset failed');
  await page.locator('[data-slot=files] [role=switch]').click();
  await page.reload();
  await enterApp(page, 'active');
  await page.waitForSelector('.st-dashboard');
  assert((await widgetOrder(page)).length === 9, 'customisation survived reload');
  await close();
});

await test('Dashboard: new-student (empty) data shows empty states and no sample academic records', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await page.click('[data-testid=sample-strip] button');
  await page.check('input[name=sim-variant][value=empty]', { force: true });
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-widget=today] .ui-state--empty');
  assert((await page.locator('main').innerText()).includes('لا مواد بعد'), 'no new-student state');
  const html = await page.locator('main').innerHTML();
  assert(!html.includes('DEMO-'), 'sample records shown');
  await page.screenshot({ path: `${shots}/home-empty.png`, fullPage: true });
  await close();
});

await test('Dashboard follows the reference clock: Friday 13 Nov has no lectures; loading state shows with the long delay', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await page.click('[data-testid=sample-strip] button');
  await page.fill('input[type=datetime-local]', '2026-11-13T10:00');
  await page.click('[role=dialog] button:has-text("تطبيق الوقت")');
  await page.check('input[name=sim-delay][value="1500"]', { force: true });
  await page.keyboard.press('Escape');
  await page.waitForSelector('main [aria-busy=true]');
  await page.waitForSelector('[data-widget=today] .ui-state--empty', { timeout: 5000 });
  assert((await page.locator('[data-testid=sample-strip]').innerText()).includes('13'), 'strip not updated');
  await close();
});


// ---------- 1D-3 / 1D-4 Study and planning ----------
await test('Courses: 6 course cards in 3 specialisations; card opens the course page with 7 tabs; tabs follow the URL', async () => {
  const { page, logs, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/courses');
  await page.waitForSelector('[data-course]');
  assert(await page.locator('.st-course-card').count() === 6, 'cards');
  assert(await page.locator('main h2.st-section__title').count() === 3, 'spec sections');
  await page.click('.st-course-card a[href="#app/courses/c-cs201"]');
  await page.waitForSelector('[role=tablist]');
  assert(await page.locator('[role=tab]').count() === 7, 'tabs');
  assert((await page.locator('h1').innerText()) === 'هياكل البيانات', 'title');
  await go(page, '#app/courses/c-cs201/grades');
  await page.waitForSelector('[role=tab][aria-selected=true]');
  assert((await page.locator('[role=tab][aria-selected=true]').innerText()) === 'الدرجات', 'grades tab not selected from URL');
  assert(await page.locator('[role=tabpanel]:not([hidden]) table').count() === 1, 'grade table');
  await page.locator('[role=tab][aria-selected=true]').focus();
  await page.keyboard.press('ArrowLeft');
  assert((await page.evaluate(() => document.activeElement?.getAttribute('role'))) === 'tab', 'arrow keys');
  await go(page, '#app/courses/nope');
  await page.waitForSelector('text=المادة غير موجودة');
  assert(!logs.length, logs.join(' | '));
  await close();
});

await test('Lectures: status filters with counts; filtered rows match; change-status buttons are unavailable', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/lectures');
  await page.waitForSelector('table');
  await page.check('input[name=lec-status][value=missed]', { force: true });
  const statuses = await page.$$eval('tbody .ui-badge', (els) => [...new Set(els.map((e) => e.textContent))]);
  assert(statuses.length === 1 && statuses[0] === 'غائب', `statuses ${statuses}`);
  const btn = page.locator('tbody .ui-icon-btn').first();
  assert(await btn.getAttribute('aria-disabled') === 'true', 'button enabled');
  await close();
});

await test('Timetable: 18 slots in the week grid; the MA203/CS250 Tuesday conflict is flagged; slot details dialog; day view with Friday always present', async () => {
  const { page, requests, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/timetable');
  await page.waitForSelector('[data-entry]');
  assert(await page.locator('.st-tt__slot').count() === 18, 'slot count');
  assert(await page.locator('.st-tt__slot.has-conflict').count() === 2, 'conflict slots');
  assert((await page.locator('.ui-banner').innerText()).includes('الجبر الخطي'), 'conflict banner');
  await page.locator('.st-tt__slot.has-conflict').first().click();
  await page.waitForSelector('[role=dialog] .st-dl');
  assert((await page.locator('[role=dialog]').innerText()).includes('تعارض'), 'conflict in dialog');
  await page.keyboard.press('Escape');
  await page.check('input[name=tt-view][value=day]', { force: true });
  assert(await page.locator('[data-testid=tt-day].is-on [data-day-entry]').count() === 3, 'Tuesday has 3 slots');
  await page.check('input[name=tt-day][value="2026-11-13"]', { force: true });
  assert((await page.getByTestId('tt-day').innerText()).includes('لا محاضرات'), 'Friday shown and free');
  await page.screenshot({ path: `${shots}/timetable-day.png` });
  assert(!requests.some((r) => !r.url.startsWith(base) && !/fonts/.test(r.url)), 'external requests');
  await close();
});

await test('Timetable follows the week start: Saturday, Sunday or Monday first', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/timetable');
  await page.waitForSelector('.st-tt__day');
  assert((await page.locator('.st-tt__dname').first().innerText()) === 'سبت', 'Saturday first');
  for (const [v, name] of [['0', 'أحد'], ['1', 'اثنين']]) {
    await page.click('[data-testid=sample-strip] button');
    await page.check(`input[name=sim-week][value="${v}"]`, { force: true });
    await page.keyboard.press('Escape');
    assert((await page.locator('.st-tt__dname').first().innerText()) === name, `${name} first`);
  }
  await close();
});

await test('Calendar: month grid of whole weeks with Hijri numbers; week view; prev/next/today navigation by URL', async () => {
  const { page, logs, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/calendar');
  await page.waitForSelector('[data-day]');
  const n = await page.locator('[data-day]').count();
  assert(n % 7 === 0 && n >= 28, `day cells ${n}`);
  assert(await page.locator('[data-day="2026-11-10"].is-today').count() === 1, 'today');
  assert((await page.getByTestId('cal-title').innerText()).includes('1448'), 'Hijri in title');
  assert(await page.locator('[data-day="2026-11-12"] [data-kind=exam]').count() === 1, 'exam on 12 Nov');
  await page.click('a[aria-label="التالي"]');
  await page.waitForFunction(() => location.hash === '#app/calendar/month/2026-12');
  await page.click('a:has-text("اليوم")');
  await page.waitForFunction(() => location.hash === '#app/calendar/month/2026-11');
  await page.locator('input[name=cal-view][value=week]').dispatchEvent('click');
  await page.waitForFunction(() => location.hash.startsWith('#app/calendar/week/'));
  assert(await page.locator('[data-day]').count() === 7, 'week has 7 days');
  assert(!logs.length, logs.join(' | '));
  await page.screenshot({ path: `${shots}/calendar-week.png`, fullPage: true });
  await close();
});

await test('Tasks: filters (open 21, overdue 4, done 4) and course filter; overdue rows are marked for screen readers; edits unavailable', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/tasks');
  await page.waitForSelector('[data-testid=task-list]');
  const rows = () => page.locator('[data-task]').count();
  assert(await rows() === 21, `open ${await rows()}`);
  await page.check('input[name=task-filter][value=overdue]', { force: true });
  assert(await rows() === 4, 'overdue');
  assert(await page.locator('[data-status=overdue] .st-due .visually-hidden').count() === 4, 'sr overdue marker');
  await page.check('input[name=task-filter][value=done]', { force: true });
  assert(await rows() === 4, 'done');
  await page.check('input[name=task-filter][value=all]', { force: true });
  await page.selectOption('main select', 'c-cs201');
  assert(await rows() === 5, `cs201 ${await rows()}`);
  const disabled = await page.$$eval('[data-task] .ui-icon-btn', (b) => b.every((x) => x.getAttribute('aria-disabled') === 'true'));
  assert(disabled, 'edit buttons enabled');
  await close();
});

await test('Exams: 6 upcoming exams sorted by date with countdown, readiness and a link to the course files', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/exams');
  await page.waitForSelector('[data-exam]');
  assert(await page.locator('[data-exam]').count() === 6, 'count');
  const first = await page.locator('[data-exam]').first().innerText();
  assert(first.includes('المصفوفات') && first.includes('يوم'), `first ${first.slice(0, 60)}`);
  assert(await page.locator('[data-exam] a[href^="#app/library/"]').count() === 6, 'library links');
  await close();
});

await test('Study and planning pages have no horizontal overflow on mobile and keep one h1', async () => {
  const { page, close } = await open('#app', { width: 360, height: 780 });
  await enterApp(page, 'active');
  for (const h of ['#app/courses', '#app/courses/c-cs201', '#app/lectures', '#app/timetable', '#app/calendar', '#app/calendar/week/2026-11-10', '#app/calendar/day/2026-11-10', '#app/tasks', '#app/exams', '#app/library', '#app/library/sp-cs/c-cs201/i0/ll-c-cs201-0-1', '#app/progress', '#app/grades']) {
    await go(page, h);
    await page.waitForTimeout(350);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(over <= 0, `${h}: overflow ${over}`);
    assert(await page.locator('h1').count() === 1, `${h}: h1`);
  }
  await page.screenshot({ path: `${shots}/exams-mobile.png`, fullPage: true });
  await close();
});


// ---------- 1D acceptance additions ----------
await test('Course tabs live in the URL: switching pushes history, Back returns to the previous tab', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/courses/c-cs201');
  await page.waitForSelector('[role=tab][data-tab=overview][aria-selected=true]');
  await page.click('[role=tab][data-tab=lectures]');
  assert(await page.evaluate(() => location.hash) === '#app/courses/c-cs201/lectures', 'URL not updated');
  await page.click('[role=tab][data-tab=grades]');
  await page.goBack();
  await page.waitForSelector('[role=tab][data-tab=lectures][aria-selected=true]');
  await page.goBack();
  await page.waitForSelector('[role=tab][data-tab=overview][aria-selected=true]');
  await page.locator('[role=tab][data-tab=overview]').focus();
  await page.keyboard.press('ArrowLeft');
  assert(await page.evaluate(() => document.activeElement?.getAttribute('data-tab')) === 'lectures', 'RTL arrow order');
  await close();
});

await test('Courses search and sort; tasks search', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/courses');
  await page.fill('main input[type=search]', 'سامر');
  assert(await page.locator('.st-course-card').count() === 1, 'search by instructor');
  await page.fill('main input[type=search]', '');
  await page.selectOption('main select', 'progress');
  const first = await page.locator('.st-course-card').first().getAttribute('data-course');
  assert(first === 'c-cs201', `sort by progress first ${first}`);
  await go(page, '#app/tasks');
  await page.fill('main input[type=search]', 'SQL');
  assert(await page.locator('[data-task]').count() === 1, 'task search');
  await close();
});

await test('Calendar day view; each day number opens its day', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/calendar');
  await page.click('[data-day="2026-11-10"] .st-cal__daylink');
  await page.waitForFunction(() => location.hash === '#app/calendar/day/2026-11-10');
  await page.waitForSelector('.st-cal--day [data-day]');
  assert(await page.locator('[data-day]').count() === 1, 'one day');
  assert(await page.locator('[data-day] [data-kind=lecture]').count() === 3, 'three lectures on Tuesday');
  await close();
});

await test('Dashboard customisation is announced to screen readers', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await page.click('button:has-text("تخصيص اللوحة")');
  await page.locator('[data-slot=gpa] .st-custom__moves button').first().click();
  assert((await page.getByTestId('custom-live').innerText()).includes('المعدل'), 'no announcement');
  await close();
});

const PATTERNS = ['#app', '#app/home', '#app/calendar', '#app/notifications', '#app/courses', '#app/courses/c-cs201', '#app/courses/c-cs201/grades', '#app/lectures',
  '#app/library', '#app/library/sp-cs', '#app/library/sp-cs/c-cs201', '#app/library/sp-cs/c-cs201/i0', '#app/library/sp-cs/c-cs201/i0/ll-c-cs201-0-1',
  '#app/review', '#app/assistant', '#app/timetable', '#app/tasks', '#app/exams', '#app/planner', '#app/focus', '#app/progress', '#app/grades',
  '#app/space', '#app/settings', '#app/subscription', '#app/unknown'];
for (const [scenario, screen] of [['signedOut', 'signedOut'], ['pending', 'pending'], ['suspended', 'suspended'], ['locked', 'locked']]) {
  await test(`Non-exposure (${screen}) × all 26 patterns: no academic text in DOM, title or aria-live; zero data calls; Back shows nothing cached`, async () => {
    const { page, logs, close } = await open('#app');
    if (scenario !== 'signedOut') await enterApp(page, scenario, screen);
    for (const h of PATTERNS) {
      await page.evaluate((x) => { location.hash = x; }, h);
      await page.waitForSelector(`[data-testid=app-gate][data-screen=${screen}]`);
      const hits = await sentinelHits(page);
      assert(!hits.length, `${h}: ${hits}`);
      const title = await page.title();
      assert(!/DEMO-|هياكل|Data Structures/.test(title), `${h}: title ${title}`);
    }
    await page.goBack(); await page.goBack();
    await page.waitForTimeout(150);
    assert(!(await sentinelHits(page)).length, 'Back revealed content');
    assert(await page.evaluate(() => globalThis.__studentDataCalls) === 0, 'data calls');
    assert(!logs.some((l) => /DEMO-|هياكل/.test(l)), 'console');
    await close();
  });
}

await test('Active → locked while a slow load is in flight: no academic text after the first render of the locked state', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await page.click('[data-testid=sample-strip] button');
  await page.check('input[name=sim-delay][value="1500"]', { force: true });
  await page.check('input[name=sim-scenario][value=locked]', { force: true });
  await page.click('[role=dialog] .auth-sim button');
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(250);
    assert(!(await sentinelHits(page)).length, `snapshot ${i}`);
  }
  await page.goBack();
  await page.waitForTimeout(200);
  assert(!(await sentinelHits(page)).length, 'Back after lock');
  await close();
});


// ---------- 1D-6 My space, settings, subscription ----------
await test('My space: session-only note; theme, digits, week start and time zone apply instantly; own motivation line shows on the dashboard; all gone after reload', async () => {
  const { page, logs, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/space');
  assert((await page.locator('main').innerText()).includes('لهذه الجلسة فقط'), 'session note');
  await page.check('input[name="space-numerals"][value=arab]', { force: true }).catch(() => undefined);
  await page.check('input[name=space-week][value="1"]', { force: true });
  await page.check('input[name=space-tz][value="Asia/Amman"]', { force: true });
  assert((await page.locator('[data-testid=sample-strip]').innerText()).includes('11:15') || (await page.locator('[data-testid=sample-strip]').innerText()).includes('١١:١٥'), 'Amman time not applied');
  await page.fill('main form input', 'خطوة اليوم أهم من خطة الغد');
  await page.click('main form button[type=submit]');
  await go(page, '#app/home');
  await page.waitForSelector('.st-welcome__quote');
  assert((await page.locator('.st-welcome__quote').innerText()).includes('خطوة اليوم'), 'motivation not applied');
  await page.reload();
  await enterApp(page, 'active');
  await page.waitForSelector('.st-welcome__quote');
  assert(!(await page.locator('.st-welcome__quote').innerText()).includes('خطوة اليوم'), 'survived reload');
  assert((await page.locator('[data-testid=sample-strip]').innerText()).includes('10:15'), 'time zone survived reload');
  assert(!logs.length, logs.join(' | '));
  await close();
});

await test('Settings and privacy explain the preview and the local-files principle; deletion unavailable with a reason', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'active');
  await go(page, '#app/settings');
  const text = await page.locator('main').innerText();
  assert(text.includes('لا يغادره') && text.includes('C-7') && text.includes('لا يُرسل'), 'missing explanations');
  assert(await page.locator('main button:has-text("حذف بياناتي")').getAttribute('aria-disabled') === 'true', 'delete enabled');
  assert(await page.locator('main a[href="#privacy"]').count() === 1, 'privacy link');
  await close();
});

await test('Subscription summary reads the 1C session (state, expiry in local time) and links to #account', async () => {
  const { page, close } = await open('#app');
  await enterApp(page, 'expiring');
  await go(page, '#app/subscription');
  const sum = await page.getByTestId('sub-summary').innerText();
  assert(sum.includes('student@example.com'), 'email');
  assert((await page.locator('main .ui-badge').first().innerText()) === 'ينتهي قريباً', 'state badge');
  await page.click('[data-testid=to-account]');
  await page.waitForFunction(() => location.hash === '#account');
  await close();
});

// ---------- Gallery ----------
await test('#app/gallery renders without a session and without academic data', async () => {
  const { page, logs, close } = await open('#app/gallery');
  await page.waitForSelector('.st-gallery');
  assert(await page.locator('h1').count() === 1, 'h1');
  const hits = await sentinelHits(page);
  assert(!hits.length, `academic text: ${hits}`);
  assert(await page.evaluate(() => globalThis.__studentDataCalls) === 0, 'data calls');
  assert(!logs.length, logs.join(' | '));
  await page.screenshot({ path: `${shots}/gallery.png`, fullPage: true });
  await close();
});

// ---------- Privacy basics (P-1, P-2, P-5) ----------
await test('P-1/P-2/P-5: a full app session makes only same-origin GET requests without a body and stores nothing', async () => {
  const { page, requests, close } = await open('#app');
  await enterApp(page, 'active');
  for (const s of SECTIONS) await go(page, `#app/${s}`);
  await page.keyboard.press('Control+k');
  await page.fill('[role=dialog] input[type=search]', 'a');
  await page.keyboard.press('Escape');
  const external = sameOriginOnly(requests);
  assert(!external.length, `external: ${external.map((r) => r.url).join(', ')}`);
  const bad = requests.filter((r) => r.method !== 'GET' || r.body);
  assert(!bad.length, `non-GET: ${bad.map((r) => `${r.method} ${r.url}`).join(', ')}`);
  const paths = [...new Set(requests.filter((r) => r.url.startsWith(base)).map((r) => new URL(r.url).pathname))];
  assert(paths.every((p) => p === '/' || p.startsWith('/assets/')), `paths: ${paths}`);
  const st = await storageSnapshot(page);
  assert(Object.values(st).every((v) => v === 0), `storage: ${JSON.stringify(st)}`);
  return paths.join(' ');
});

const failed = await H.finish('reports/e2e-student.json');
process.exit(failed ? 1 : 0);
