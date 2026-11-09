// Browser tests for Phase 1C account screens (P1-11 … P1-14) and decision D-04 (final).
import { startHarness, assert, setRadio } from './harness.mjs';

const H = await startHarness();
const { open, test, shots } = H;
const AUTH = ['#login', '#register', '#forgot-password', '#account'];

/** Simulated sign-in with the given panel scenario; resolves on the resulting page. */
async function login(page, scenario, { email = 'student@example.com', expect = '#account' } = {}) {
  await setRadio(page, 'sim-scenario', scenario);
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'any-password-1');
  await page.click('form button[type=submit]');
  if (expect) { await page.waitForFunction((h) => location.hash === h, expect); await page.waitForSelector('#page-title'); }
}
const text = (page) => page.evaluate(() => document.querySelector('main').innerText);
const describedBy = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((b) => document.getElementById(b.getAttribute('aria-describedby'))?.textContent || ''), sel);
const externalRequests = (page) => { const list = []; page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !/fonts\.(googleapis|gstatic)\.com/.test(u.hostname)) list.push(r.url()); }); return list; };

await test('Every account route renders one h1, a title, the "simulated" badge and note, and no console errors', async () => {
  const out = [];
  for (const hash of AUTH) {
    const { page, logs } = await open(hash);
    await page.waitForTimeout(120);
    assert(await page.locator('h1').count() === 1, `${hash}: h1 count`);
    const title = await page.title();
    assert(title && !title.includes('public.titles'), `${hash}: bad title ${title}`);
    assert(await page.locator('main .ui-badge').filter({ hasText: 'محاكاة' }).count() >= 1, `${hash}: no simulated badge`);
    assert(await page.locator('main .ui-notice--simulated').count() >= 1, `${hash}: no simulated note`);
    assert(!logs.length, `${hash}: ${logs.join(' | ')}`);
    out.push(hash);
    await page.close();
  }
  return out.join(', ');
});

await test('Login validation: empty submit flags both fields, focuses the first, links each message to its field; bad email message', async () => {
  const { page } = await open('#login');
  await page.click('form button[type=submit]');
  await page.waitForTimeout(80);
  const r = await page.evaluate(() => ['email', 'password'].map((n) => { const i = document.querySelector(`input[name=${n}]`); const ids = (i.getAttribute('aria-describedby') || '').split(' '); return { invalid: i.getAttribute('aria-invalid'), msg: ids.map((id) => document.getElementById(id)?.textContent || '').join(' ').trim() }; }));
  assert(r.every((x) => x.invalid === 'true' && x.msg.length > 3), JSON.stringify(r));
  assert(await page.evaluate(() => document.activeElement?.getAttribute('name')) === 'email', 'focus not on first invalid field');
  assert(await page.locator('.auth-form__summary[role=alert]').count() === 1, 'no error summary');
  await page.fill('input[name=email]', 'not-an-email');
  await page.locator('input[name=email]').blur();
  const msg = await page.locator('.ui-field.has-error .ui-field__error').first().innerText();
  assert(/name@example\.com/.test(msg), `email message: ${msg}`);
  assert(await page.evaluate(() => document.querySelector('[data-testid=sim-calls]').textContent.includes('0')), 'a request was made despite invalid input');
  await page.close();
  return `messages: "${r[0].msg}" / "${r[1].msg}"`;
});

await test('Wrong credentials: one generic message that is identical for any email and never says whether the account exists', async () => {
  const { page } = await open('#login');
  const msgs = [];
  for (const email of ['someone@example.com', 'other.person@uni.edu']) {
    await login(page, 'invalid', { email, expect: null });
    await page.waitForSelector('.ui-state--error');
    msgs.push(await page.locator('.ui-state--error').innerText());
  }
  assert(msgs[0] === msgs[1], 'message differs by email');
  assert(!/غير مسجّل|غير موجود|not registered|doesn.t exist|no account/i.test(msgs[0]), `reveals existence: ${msgs[0]}`);
  assert(await page.evaluate(() => location.hash) === '#login', 'navigated away on failure');
  await page.close();
  return msgs[0].replace(/\n/g, ' — ');
});

await test('Double submit is blocked: two fast clicks make exactly one simulated request', async () => {
  const { page } = await open('#login');
  await setRadio(page, 'sim-scenario', 'network');
  await page.fill('input[name=email]', 'a@b.co');
  await page.fill('input[name=password]', 'x1');
  await page.click('form button[type=submit]');
  await page.click('form button[type=submit]', { force: true });
  await page.keyboard.press('Enter');
  await page.waitForSelector('.ui-state--error');
  const calls = await page.locator('[data-testid=sim-calls]').innerText();
  assert(/: 1$/.test(calls.trim()), calls);
  assert(/الاتصال/.test(await page.locator('.ui-state--error').innerText()), 'network error message missing');
  await page.close();
  return `${calls}; network error shown with retry advice`;
});

await test('Each login outcome opens the right screen (active, ends soon, pending, suspended, read-only, locked)', async () => {
  const expect = { active: 'تم تسجيل الدخول', expiring: 'تم تسجيل الدخول', pending: 'حسابك بانتظار التفعيل', suspended: 'حسابك موقوف مؤقتاً', readOnly: 'وضع القراءة فقط', locked: 'توقّف الوصول إلى محتواك الأكاديمي' };
  const out = [];
  for (const [sc, h1] of Object.entries(expect)) {
    const { page, logs } = await open('#login');
    await login(page, sc);
    const got = await page.locator('h1').innerText();
    assert(got.startsWith(h1), `${sc}: h1 "${got}"`);
    assert(await page.evaluate(() => document.activeElement?.id) === 'page-title', `${sc}: focus not on h1`);
    if (sc === 'expiring') assert(await page.locator('.ui-banner[data-kind=expiring]').count() === 1, 'no ends-soon banner');
    if (sc === 'active') assert(await page.locator('.ui-banner[data-kind=expiring]').count() === 0, 'ends-soon banner on a 30-day subscription');
    assert(!logs.length, `${sc}: ${logs.join(' | ')}`);
    out.push(sc);
    await page.close();
  }
  return out.join(', ');
});

await test('Register (D-18): validation for every field, optional phone, then "pending activation" — never the app', async () => {
  const { page } = await open('#register');
  await page.click('form button[type=submit]');
  await page.waitForTimeout(80);
  const invalid = await page.$$eval('input[aria-invalid=true]', (els) => els.map((e) => e.name));
  assert(JSON.stringify(invalid) === JSON.stringify(['fullName', 'email', 'password', 'confirm', 'terms']), `invalid on empty: ${invalid}`);
  assert(await page.evaluate(() => document.activeElement?.getAttribute('name')) === 'fullName', 'focus not on first field');
  const fields = await page.$$eval('form input', (els) => els.map((e) => e.name));
  assert(JSON.stringify(fields) === JSON.stringify(['fullName', 'email', 'phone', 'password', 'confirm', 'terms']), `fields: ${fields}`);
  const cases = [['phone', '0599123456'], ['password', 'abcdefgh'], ['password', 'abc1']];
  const msgs = [];
  for (const [n, v] of cases) {
    await page.fill(`input[name=${n}]`, v); await page.locator(`input[name=${n}]`).blur();
    msgs.push(await page.evaluate((name) => { const i = document.querySelector(`input[name=${name}]`); return i.getAttribute('aria-invalid') === 'true' ? document.getElementById(i.getAttribute('aria-describedby').split(' ')[0]).textContent : ''; }, n));
  }
  assert(msgs.every(Boolean), `missing messages: ${JSON.stringify(msgs)}`);
  await page.fill('input[name=fullName]', 'سارة أحمد');
  await page.fill('input[name=email]', 'sara@example.com');
  await page.fill('input[name=phone]', '');
  await page.fill('input[name=password]', 'abcd1234');
  await page.fill('input[name=confirm]', 'abcd1235'); await page.locator('input[name=confirm]').blur();
  assert(await page.locator('input[name=confirm][aria-invalid=true]').count() === 1, 'mismatch not flagged');
  await page.fill('input[name=confirm]', 'abcd1234');
  await page.check('input[name=terms]', { force: true });
  await page.click('form button[type=submit]');
  await page.waitForFunction(() => location.hash === '#account');
  await page.waitForSelector('#page-title');
  assert((await page.locator('h1').innerText()).startsWith('حسابك بانتظار التفعيل'), 'did not end at pending activation');
  assert(await page.locator('main .ui-notice--planned').count() === 0, 'app placeholder shown to a pending account');
  await page.close();
  return `messages: ${msgs.map((m) => m.slice(0, 30)).join(' | ')}`;
});

await test('Forgot password: same neutral confirmation for any email, and says nothing is actually sent', async () => {
  const { page } = await open('#forgot-password');
  const got = [];
  for (const email of ['known@example.com', 'random@nowhere.io']) {
    await page.fill('input[name=email]', email);
    await page.click('form button[type=submit]');
    await page.waitForSelector('.ui-state--success');
    got.push(await page.locator('.auth-body').innerText()); // the review panel's request counter is excluded
    await page.click('main .auth-form button');
    await page.waitForSelector('input[name=email]');
  }
  assert(got[0] === got[1], 'confirmation differs by email');
  assert(/إن كان هذا البريد مسجّلاً/.test(got[0]) && /لا تُرسل أي رسالة/.test(got[0]), 'neutral wording or no-send note missing');
  await page.close();
});

await test('Read-only (first 72 h, D-04/D-04a): countdown and end time, export works as a labelled simulation, add/edit/delete unavailable with a reason', async () => {
  const { page } = await open('#login');
  await login(page, 'readOnly');
  const body = await text(page);
  const remaining = await page.locator('.acct-remaining').innerText();
  assert(/51 ساعة و59 دقيقة|51 ساعة و58 دقيقة|52 ساعة/.test(remaining), `remaining: ${remaining}`);
  assert(/ينتهي وضع القراءة فقط في/.test(body) && /Asia\/Hebron/.test(body), 'end time / time zone missing');
  assert(/لم يُحذف/.test(body), 'no "nothing deleted" message');
  const blocked = await page.locator('.acct-demo .ui-btn[aria-disabled=true]').count();
  assert(blocked === 5, `${blocked} disabled write buttons (expected add + 2×edit + 2×delete)`);
  const reasons = await describedBy(page, '.acct-demo .ui-btn[aria-disabled=true]');
  assert(reasons.every((r) => /القراءة فقط/.test(r)), `reasons: ${reasons}`);
  assert(await page.locator('.acct-demo .ui-badge').innerText() === 'بيانات تجريبية', 'demo content not labelled');
  const exp = page.locator('.acct-export');
  assert(await exp.getAttribute('aria-disabled') === null, 'export should be available in read-only');
  await exp.click();
  const toast = await page.locator('.ui-toast').first().innerText();
  assert(/محاكاة/.test(toast) && /لا توجد بيانات حقيقية/.test(toast), `export toast: ${toast}`);
  await page.screenshot({ path: `${shots}/account-readonly-1280.png`, fullPage: true });
  await page.close();
  return `${remaining}; export: "${toast.slice(0, 60)}…"`;
});

await test('Locked after 72 h (D-04b): status + renew + language/appearance + deletion request only — no content, no export', async () => {
  const { page } = await open('#login');
  await login(page, 'locked');
  assert(await page.locator('.acct-demo').count() === 0, 'academic demo content shown');
  assert(await page.locator('main button', { hasText: 'تصدير' }).count() === 0, 'export button present');
  const body = await text(page);
  assert(/تصدير البيانات غير متاح/.test(body) && /لم يُحذف/.test(body) && /انتهت فترة القراءة فقط في/.test(body), 'status lines missing');
  const wa = await describedBy(page, '.acct-contact .ui-btn[aria-disabled=true]');
  assert(wa.length === 1 && wa[0].length > 5, 'renew via WhatsApp not offered with a reason');
  await setRadio(page, 'acct-theme', 'dark');
  assert(await page.evaluate(() => document.documentElement.dataset.mode) === 'dark', 'appearance did not change');
  await setRadio(page, 'acct-theme', 'light');
  const delBtn = page.locator('.acct-delete .ui-btn--danger');
  await delBtn.click();
  const dialog = page.locator('[role=dialog]');
  assert(await dialog.isVisible(), 'deletion dialog not open');
  assert(/لن يُحذف شيء/.test(await dialog.innerText()), 'dialog does not say nothing is deleted');
  await page.keyboard.press('Escape');
  assert(!(await dialog.isVisible()), 'Esc did not close');
  assert(await page.evaluate(() => document.activeElement?.classList.contains('ui-btn--danger')), 'focus not returned to opener');
  await delBtn.click();
  await page.locator('[role=dialog] .ui-btn--danger').click();
  assert(/سُجّل طلب الحذف في المحاكاة فقط/.test(await page.locator('.acct-delete__done').innerText()), 'no simulated confirmation');
  await setRadio(page, 'acct-lang', 'en');
  await page.waitForFunction(() => document.documentElement.dir === 'ltr');
  assert(/Access to your academic content has stopped/.test(await page.locator('h1').innerText()), 'language did not change');
  await page.screenshot({ path: `${shots}/account-locked-1280-english.png`, fullPage: true });
  await page.close();
});

await test('Suspended (admin, separate from expiry): reason, contact supervisor, language/appearance only', async () => {
  const { page } = await open('#login');
  await login(page, 'suspended');
  assert(await page.locator('.acct-reason').count() === 1, 'no reason card');
  assert(await page.locator('.acct-contact').count() === 1, 'no contact card');
  assert(await page.locator('.acct-display input[name=acct-lang]').count() === 2 && await page.locator('.acct-display input[name=acct-theme]').count() === 3, 'display card incomplete');
  assert(await page.locator('.acct-display input[name=acct-numerals], .acct-display input[name=acct-calendar]').count() === 0, 'extra settings shown');
  assert(await page.locator('.acct-delete, .acct-export, .acct-demo').count() === 0, 'delete/export/content offered while suspended');
  await page.close();
});

await test('Simulation panel: apply to current session switches screens; "invalid"/"network" cannot be applied and say why; sign-out clears the session', async () => {
  const { page } = await open('#login');
  await login(page, 'active');
  for (const [sc, h1] of [['readOnly', 'وضع القراءة فقط'], ['locked', 'توقّف'], ['active', 'تم تسجيل الدخول']]) {
    await setRadio(page, 'sim-scenario', sc);
    await page.click('.auth-sim .ui-btn');
    await page.waitForFunction((h) => document.querySelector('h1').innerText.startsWith(h), h1);
  }
  await setRadio(page, 'sim-scenario', 'invalid');
  assert(await page.locator('.auth-sim .ui-btn[aria-disabled=true]').count() === 1, 'apply not disabled for invalid');
  await page.locator('main button', { hasText: 'تسجيل الخروج' }).click();
  await page.waitForFunction(() => location.hash === '#login');
  await page.evaluate(() => { location.hash = '#account'; });
  await page.waitForFunction(() => document.querySelector('h1')?.innerText.includes('لم تسجّل الدخول'));
  await page.close();
});

await test('English / LTR on every account screen: no Arabic left over', async () => {
  const { page, logs } = await open('#login');
  await page.click('.pub-lang');
  await page.waitForFunction(() => document.documentElement.dir === 'ltr');
  const bad = [];
  const check = async (label) => {
    const t = await page.evaluate(() => document.body.innerText);
    const left = (t.match(/[؀-ۿ][؀-ۿ\s]*/g) || []).map((s) => s.trim()).filter((s) => s && !['العربية', '١٢٣'].includes(s));
    if (left.length) bad.push(`${label}: ${[...new Set(left)].slice(0, 3).join(' / ')}`);
  };
  for (const h of ['#login', '#register', '#forgot-password', '#account']) { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(120); await check(h); }
  for (const sc of ['active', 'expiring', 'pending', 'suspended', 'readOnly', 'locked']) {
    await page.evaluate(() => { location.hash = '#login'; }); await page.waitForSelector('input[name=email]');
    await login(page, sc); await check(sc);
  }
  assert(!bad.length, bad.join('; '));
  assert(!logs.length, logs.join(' | '));
  await page.close();
  return '4 pages + 6 account states clean';
});

await test('Numerals (١٢٣) and Hijri calendar apply to the countdown and dates', async () => {
  const { page } = await open('#login');
  await setRadio(page, 'numerals', 'arab');
  await setRadio(page, 'calendar', 'islamic-umalqura');
  await login(page, 'readOnly');
  const r = await page.locator('.acct-remaining').innerText();
  const d = await page.locator('.acct-dates').innerText();
  assert(/[٠-٩]/.test(r) && !/[0-9]/.test(r), `countdown digits: ${r}`);
  assert(/هـ/.test(d), 'dates not in Hijri');
  await page.close();
  return r;
});

await test('Responsive: login, register, read-only and locked at 360/768/1280/1920 in Arabic and English — no horizontal scrolling', async () => {
  let n = 0;
  for (const target of ['#login', '#register', 'readOnly', 'locked']) {
    for (const width of [360, 768, 1280, 1920]) {
      for (const lang of ['ar', 'en']) {
        const { page } = await open(target.startsWith('#') ? target : '#login', { width, height: 900 });
        if (lang === 'en') { await setRadio(page, 'lang', 'en'); await page.waitForFunction(() => document.documentElement.dir === 'ltr'); }
        if (!target.startsWith('#')) await login(page, target);
        await page.waitForTimeout(60);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(over <= 0, `${target} ${width}px ${lang}: overflow ${over}px`);
        if (width === 360 || width === 1280) await page.screenshot({ path: `${shots}/auth-${target.replace('#', '')}-${width}-${lang}.png`, fullPage: true });
        n++;
        await page.close();
      }
    }
  }
  return `${n} combinations, screenshots at 360 and 1280`;
});

await test('No real services: no external requests and nothing written to browser storage during a full flow', async () => {
  const { page } = await open('#register');
  const ext = externalRequests(page);
  await page.fill('input[name=fullName]', 'Test User'); await page.fill('input[name=email]', 't@example.com');
  await page.fill('input[name=password]', 'abcd1234'); await page.fill('input[name=confirm]', 'abcd1234');
  await page.check('input[name=terms]', { force: true });
  await page.click('form button[type=submit]');
  await page.waitForFunction(() => location.hash === '#account');
  await page.evaluate(() => { location.hash = '#login'; }); await page.waitForSelector('input[name=email]');
  await login(page, 'readOnly');
  await page.locator('.acct-export').click();
  const storage = await page.evaluate(() => localStorage.length + sessionStorage.length);
  assert(!ext.length, `external requests: ${ext.join(', ')}`);
  assert(storage === 0, `${storage} storage entries`);
  await page.reload(); await page.waitForSelector('#main');
  await page.evaluate(() => { location.hash = '#account'; });
  await page.waitForFunction(() => document.querySelector('h1')?.innerText.includes('لم تسجّل الدخول'));
  await page.close();
  return 'session is in memory only (gone after reload)';
});

await test('Accessibility and keyboard on login and register: one h1, no skipped levels, every control named; Tab order follows the form', async () => {
  for (const hash of ['#login', '#register', '#forgot-password']) {
    const { page } = await open(hash);
    const r = await page.evaluate(() => {
      const levels = [...document.querySelectorAll('h1,h2,h3,h4')].filter((h) => h.offsetParent !== null || h.classList.contains('visually-hidden')).map((h) => Number(h.tagName[1]));
      const nameOf = (el) => el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)?.textContent || '').join(' ') || (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent) || el.textContent;
      return { h1: levels.filter((l) => l === 1).length, skips: levels.filter((l, i) => i > 0 && l - levels[i - 1] > 1).length, unnamed: [...document.querySelectorAll('main a, main button, main input')].filter((el) => !String(nameOf(el) || '').trim()).length };
    });
    assert(r.h1 === 1 && !r.skips && !r.unnamed, `${hash}: ${JSON.stringify(r)}`);
    await page.close();
  }
  const { page } = await open('#login');
  await page.focus('input[name=email]');
  const order = [];
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => { const e = document.activeElement; return e.name || e.getAttribute('href') || e.className.split(' ')[0]; })); }
  assert(JSON.stringify(order) === JSON.stringify(['password', 'ui-input-toggle', '#forgot-password', 'ui-btn']), `tab order: ${order}`);
  await page.close();
  return `login Tab order: email → ${order.join(' → ')}`;
});

await test('Restricted shell (audit fix 6.1): suspended and locked show no navigation, no public links and no extra settings; other states keep the full site shell', async () => {
  const allowed = { suspended: ['acct-reason', 'acct-contact', 'acct-display'], locked: ['acct-dates', 'acct-contact', 'acct-display', 'acct-delete'] };
  const out = [];
  for (const sc of ['suspended', 'locked']) {
    const { page } = await open('#login');
    await login(page, sc);
    const r = await page.evaluate(() => {
      const outsideMain = [...document.querySelectorAll('a[href]')].filter((a) => !a.closest('main')).map((a) => a.getAttribute('href'));
      return {
        links: outsideMain.filter((h) => h !== '#main'),
        insideMainLinks: [...document.querySelectorAll('main a[href]')].map((a) => a.getAttribute('href')),
        navs: document.querySelectorAll('nav').length,
        radiosOutsideMain: [...document.querySelectorAll('input[type=radio]')].filter((i) => !i.closest('main')).map((i) => i.name),
        extraSettings: document.querySelectorAll('input[name$="numerals"], input[name$="calendar"], input[name="accent"]').length,
        headerButtons: document.querySelectorAll('header button, header a').length,
        cards: [...document.querySelectorAll('main .auth-body > .ui-card, main .auth-body > div > .ui-card')].map((c) => [...c.classList].find((k) => k.startsWith('acct-'))),
      };
    });
    assert(!r.links.length, `${sc}: links outside main ${r.links}`);
    assert(!r.insideMainLinks.length, `${sc}: links inside main ${r.insideMainLinks}`);
    assert(r.navs === 0 && r.headerButtons === 0, `${sc}: navigation present (nav ${r.navs}, header controls ${r.headerButtons})`);
    assert(!r.radiosOutsideMain.length && r.extraSettings === 0, `${sc}: extra settings ${r.radiosOutsideMain} / ${r.extraSettings}`);
    assert(JSON.stringify(r.cards) === JSON.stringify(allowed[sc]), `${sc}: sections ${r.cards}`);
    out.push(`${sc}: ${r.cards.join(', ')}`);
    await page.close();
  }
  for (const sc of ['readOnly', 'active', 'pending']) {
    const { page } = await open('#login');
    await login(page, sc);
    assert(await page.locator('header nav').count() >= 1 && await page.locator('footer nav').count() === 1, `${sc}: full shell missing`);
    await page.close();
  }
  return `${out.join(' | ')}; read-only/active/pending keep the full shell`;
});

const failed = await H.finish('reports/e2e-auth.json');
process.exit(failed ? 1 : 0);
