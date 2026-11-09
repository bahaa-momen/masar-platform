// Browser tests for Phase 1B public pages (P1-09 landing, P1-10 subscription & contact).
// 1C update: login/register are real (simulated) screens now, so the "no forms on planned pages" check covers privacy/terms only; account routes added.
import { startHarness, assert, setRadio } from './harness.mjs';

const H = await startHarness();
const { open, test, shots } = H;
const ROUTES = [
  ['', 'home'], ['#subscribe', 'subscribe'], ['#login', 'login'], ['#register', 'register'], ['#forgot-password', 'forgot-password'], ['#account', 'account'],
  ['#privacy', 'privacy'], ['#terms', 'terms'], ['#design-system', 'design-system'], ['#does-not-exist', 'notFound'],
];
const VALID = ['', 'subscribe', 'login', 'register', 'forgot-password', 'account', 'privacy', 'terms', 'design-system', 'about', 'benefits', 'features', 'tour', 'how', 'data-privacy', 'pricing-info', 'faq', 'main'];
const allowedArabicInEnglish = ['العربية', '١٢٣'];

await test('Every route renders one h1 and a page title, with zero console errors/warnings', async () => {
  const out = [];
  for (const [hash, name] of ROUTES) {
    const { page, logs } = await open(hash);
    await page.waitForTimeout(150);
    const h1 = await page.locator('h1').count();
    const title = await page.title();
    assert(h1 === 1, `${name}: ${h1} h1 elements`);
    assert(title && !title.includes('public.titles'), `${name}: bad title "${title}"`);
    assert(!logs.length, `${name}: ${logs.join(' | ')}`);
    out.push(name);
    await page.close();
  }
  return out.join(', ');
});

await test('Header navigation: section links scroll and move focus; page links navigate and mark aria-current', async () => {
  const { page } = await open('');
  await page.click('.pub-header__nav a[href="#features"]');
  await page.waitForFunction(() => location.hash === '#features');
  await page.waitForTimeout(150);
  const top = await page.evaluate(() => document.getElementById('features').getBoundingClientRect().top);
  assert(top >= -5 && top < 200, `features section top at ${top}px`);
  assert(await page.evaluate(() => document.activeElement?.id) === 'features-title', 'focus not moved to section heading');
  await page.click('.pub-header__nav a[href="#subscribe"]');
  await page.waitForSelector('#contact-title');
  await page.waitForTimeout(100);
  assert(await page.evaluate(() => document.activeElement?.id) === 'page-title', 'focus not on the new page h1');
  assert(await page.locator('.pub-header__nav a[href="#subscribe"][aria-current="page"]').count() === 1, 'aria-current missing');
  await page.goBack();
  await page.waitForFunction(() => location.hash === '#features');
  assert(await page.locator('#features').count() === 1, 'browser Back did not return to the landing page');
  await page.close();
  return 'scroll, focus, aria-current and browser Back work';
});

await test('Every internal link on home and subscribe points to an existing page or section', async () => {
  const bad = []; let n = 0;
  for (const hash of ['', '#subscribe']) {
    const { page } = await open(hash);
    const hrefs = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')));
    for (const h of hrefs) {
      n++;
      if (h.startsWith('#')) { if (!VALID.includes(h.slice(1))) bad.push(h); }
      else bad.push(`external: ${h}`);
    }
    await page.close();
  }
  assert(!bad.length, bad.join(', '));
  return `${n} links checked`;
});

await test('Mobile menu (360px): opens, focuses first link, Esc closes and returns focus, link navigates and closes', async () => {
  const { page } = await open('', { width: 360, height: 780 });
  assert(!(await page.locator('.pub-header__nav').isVisible()), 'desktop nav visible on mobile');
  const btn = page.locator('.pub-header__menu-btn');
  await btn.click();
  assert(await page.locator('.pub-header__panel').isVisible(), 'panel not visible');
  assert(await btn.getAttribute('aria-expanded') === 'true', 'aria-expanded not true');
  assert(await page.evaluate(() => !!document.activeElement?.closest('.pub-header__panel')), 'focus not in panel');
  await page.keyboard.press('Escape');
  assert(!(await page.locator('.pub-header__panel').isVisible()), 'Esc did not close');
  assert(await page.evaluate(() => document.activeElement?.classList.contains('pub-header__menu-btn')), 'focus not returned');
  await btn.click();
  await page.click('.pub-header__panel a[href="#subscribe"]');
  await page.waitForSelector('#contact-title');
  assert(!(await page.locator('.pub-header__panel').isVisible()), 'panel stayed open after navigation');
  await page.close();
});

await test('Responsive: home and subscribe at 360 / 768 / 1280 / 1920 in light and dark — no horizontal scrolling', async () => {
  const done = [];
  for (const hash of ['', '#subscribe']) {
    for (const width of [360, 768, 1280, 1920]) {
      for (const mode of ['light', 'dark']) {
        const { page } = await open(hash, { width, height: 900 });
        await setRadio(page, 'theme', mode);
        await page.waitForTimeout(80);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(over <= 0, `${hash || 'home'} ${width}px ${mode}: overflow ${over}px`);
        const name = `${hash ? hash.slice(1) : 'home'}-${width}-${mode}`;
        await page.screenshot({ path: `${shots}/${name}.png`, fullPage: width === 360 || width === 1280 });
        done.push(name);
        await page.close();
      }
    }
  }
  return `${done.length} combinations, full-page screenshots for 360 and 1280`;
});

await test('English / LTR on every public page: dir=ltr, English title, no Arabic text left over', async () => {
  const { page, logs } = await open('');
  await page.click('.pub-lang');
  await page.waitForFunction(() => document.documentElement.dir === 'ltr');
  const leftovers = [];
  for (const hash of ['', '#subscribe', '#login', '#register', '#privacy', '#terms', '#nope']) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await page.waitForTimeout(120);
    const { text, title, lang } = await page.evaluate(() => ({ text: document.body.innerText, title: document.title, lang: document.documentElement.lang }));
    assert(lang === 'en', `lang=${lang} after navigating to ${hash || 'home'}`);
    assert(!/[؀-ۿ]/.test(title), `Arabic in title on ${hash || 'home'}`);
    const left = (text.match(/[؀-ۿ][؀-ۿ\s]*/g) || []).map((s) => s.trim()).filter((s) => s && !allowedArabicInEnglish.includes(s));
    if (left.length) leftovers.push(`${hash || 'home'}: ${[...new Set(left)].slice(0, 3).join(' / ')}`);
  }
  await page.evaluate(() => { location.hash = ''; });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${shots}/home-1280-english.png`, fullPage: true });
  assert(!leftovers.length, leftovers.join('; '));
  assert(!logs.length, logs.join(' | '));
  await page.close();
  return 'language persists across navigation; 7 pages clean';
});

await test('Theme toggle and footer display settings (numerals, calendar) apply across the site', async () => {
  const { page } = await open('');
  const before = await page.evaluate(() => document.documentElement.dataset.mode);
  await page.click('.pub-header__tools .ui-icon-btn:not(.pub-header__menu-btn)');
  const after = await page.evaluate(() => document.documentElement.dataset.mode);
  assert(before !== after, `theme did not change (${before} → ${after})`);
  await setRadio(page, 'numerals', 'arab');
  await page.waitForTimeout(80);
  const rights = await page.locator('.pub-footer__rights').innerText();
  const steps = await page.locator('#how .pub-step__num').allInnerTexts();
  assert(/[٠-٩]{4}/.test(rights), `year not in Arabic-Indic digits: ${rights}`);
  assert(steps.join('') === '١٢٣', `step numbers: ${steps.join(',')}`);
  await setRadio(page, 'calendar', 'islamic-umalqura');
  await page.click('.pub-header__nav a[href="#subscribe"]');
  await page.waitForSelector('#contact-title');
  const days = await page.locator('.pub-subscribe').innerText();
  assert(/[٠-٩]/.test(days), 'numerals setting lost after navigation');
  await page.close();
  return `mode ${before} → ${after}; Arabic-Indic digits in year, steps and subscription page`;
});

await test('Honesty: no prices, no phone/WhatsApp/email links, WhatsApp button explains why it is unavailable, planned pages (privacy, terms) have no fake forms', async () => {
  const issues = [];
  for (const hash of ['', '#subscribe']) {
    const { page } = await open(hash);
    const text = await page.evaluate(() => document.body.innerText);
    if (/(₪|\$|€|JOD|ILS|USD|JD\b|دينار|شيكل|دولار)/.test(text)) issues.push(`${hash || 'home'}: currency/price text`);
    const links = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')).filter((h) => /^(tel:|mailto:|https?:\/\/wa\.me)/.test(h)));
    if (links.length) issues.push(`${hash || 'home'}: contact links ${links.join(',')}`);
    await page.close();
  }
  const { page } = await open('#subscribe');
  const wa = page.locator('.pub-subscribe__contact .ui-btn[aria-disabled="true"]');
  assert(await wa.count() === 1, 'WhatsApp button not marked unavailable');
  const reason = await page.evaluate(() => { const b = document.querySelector('.pub-subscribe__contact .ui-btn[aria-disabled="true"]'); return document.getElementById(b.getAttribute('aria-describedby'))?.textContent; });
  assert(reason && reason.length > 5, 'no announced reason for the disabled WhatsApp button');
  await page.close();
  for (const hash of ['#privacy', '#terms']) {
    const p = await open(hash);
    const n = await p.page.locator('main input, main form').count();
    if (n) issues.push(`${hash}: ${n} form controls on a planned page`);
    assert(await p.page.locator('main .ui-notice--planned').count() === 1, `${hash}: no planned notice`);
    await p.page.close();
  }
  assert(!issues.length, issues.join('; '));
  return `WhatsApp reason announced: "${reason}"`;
});

await test('Accessibility structure on home and subscribe: landmarks, one h1, no skipped heading levels, named controls and images', async () => {
  const out = [];
  for (const hash of ['', '#subscribe']) {
    const { page } = await open(hash);
    const r = await page.evaluate(() => {
      const levels = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => h.offsetParent !== null || h.classList.contains('visually-hidden')).map((h) => Number(h.tagName[1]));
      const skips = levels.filter((l, i) => i > 0 && l - levels[i - 1] > 1).length;
      const nameOf = (el) => el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)?.textContent || '').join(' ') || (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent) || el.textContent;
      const unnamed = [...document.querySelectorAll('a, button, input, select, textarea')].filter((el) => !String(nameOf(el) || '').trim()).map((el) => el.outerHTML.slice(0, 60));
      const imgs = [...document.querySelectorAll('svg[role="img"], img')].filter((el) => !(el.getAttribute('aria-label') || el.getAttribute('alt'))).length;
      return { h1: levels.filter((l) => l === 1).length, skips, unnamed, imgs, landmarks: ['header', 'nav', 'main', 'footer'].filter((s) => !document.querySelector(s)) };
    });
    assert(r.h1 === 1, `${hash || 'home'}: h1 count ${r.h1}`);
    assert(!r.skips, `${hash || 'home'}: skipped heading level`);
    assert(!r.unnamed.length, `${hash || 'home'}: unnamed ${r.unnamed.join(' | ')}`);
    assert(!r.imgs, `${hash || 'home'}: ${r.imgs} images without text alternative`);
    assert(!r.landmarks.length, `${hash || 'home'}: missing ${r.landmarks.join(',')}`);
    out.push(hash || 'home');
    await page.close();
  }
  return out.join(', ');
});

await test('Keyboard on home: skip link first and moves focus to main; every Tab stop shows a focus indicator', async () => {
  const { page } = await open('');
  await page.keyboard.press('Tab');
  assert(await page.evaluate(() => document.activeElement?.classList.contains('skip-link')), 'first stop is not the skip link');
  await page.keyboard.press('Enter');
  assert(await page.evaluate(() => document.activeElement?.id) === 'main', 'skip link did not move focus to main');
  assert(await page.evaluate(() => location.hash === ''), 'skip link changed the route');
  let n = 0; const bad = [];
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement; if (!el || el === document.body) return null;
      const t = (el.matches('input[type=radio], input[type=checkbox]') && getComputedStyle(el).opacity === '0') ? el.nextElementSibling : el;
      const cs = getComputedStyle(t);
      return { ok: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2, label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 25) };
    });
    if (!info) continue; n++;
    if (!info.ok) bad.push(info.label);
  }
  assert(!bad.length, `no visible focus: ${bad.join(', ')}`);
  await page.close();
  return `${n} focus stops`;
});

await test('Product tour tabs (RTL arrows) and FAQ accordion work from the keyboard', async () => {
  const { page } = await open('#tour');
  const first = page.locator('#tour [role="tab"]').first();
  await first.focus();
  await page.keyboard.press('ArrowLeft');
  assert(await page.locator('#tour [role="tab"]').nth(1).getAttribute('aria-selected') === 'true', 'ArrowLeft did not select next tab');
  const q = page.locator('#faq .ui-accordion__trigger').first();
  await q.focus(); await page.keyboard.press('Enter');
  assert(await q.getAttribute('aria-expanded') === 'true', 'FAQ did not expand');
  assert(await page.locator('#faq [role="region"]:not([hidden])').count() === 1, 'answer panel not visible');
  await page.close();
});

const failed = await H.finish('reports/e2e-public.json');
process.exit(failed ? 1 : 0);
