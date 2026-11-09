// End-to-end checks for Phase 1A, run in a real browser against dist/.
// Usage: npm test   (needs: npx playwright install chromium — or set CHROME_PATH)
import fs from 'node:fs';
import { startHarness, assert, setRadio } from './harness.mjs';

const H = await startHarness();
const test = H.test;
const shots = H.shots;
/** The 1A component gallery now lives at #design-system. */
const open = (viewport) => H.open('#design-system', viewport);

/* 1. Loads cleanly */
await test('Page loads with zero console errors or warnings (incl. missing i18n keys and buttons without actions)', async () => {
  const { page, logs } = await open();
  await page.waitForTimeout(300);
  assert(logs.length === 0, logs.join(' | '));
  const n = await page.locator('.ui-btn, .ui-menu__item, [role="tab"], .ui-accordion__trigger').count();
  await page.close();
  return `${n} interactive controls rendered`;
});

/* 2. Responsive: 4 widths × light/dark, no horizontal scroll */
await test('Responsive at 360 / 768 / 1280 / 1920 in light and dark — no horizontal scrolling', async () => {
  const out = [];
  for (const width of [360, 768, 1280, 1920]) {
    for (const mode of ['light', 'dark']) {
      const { page } = await open({ width, height: 900 });
      await setRadio(page, 'theme', mode);
      await page.waitForTimeout(100);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert(over <= 0, `${width}px ${mode}: page overflows by ${over}px`);
      await page.screenshot({ path: `${shots}/gallery-${width}-${mode}.png` });
      if (width === 360 && mode === 'light') await page.screenshot({ path: `${shots}/gallery-360-light-full.png`, fullPage: true });
      out.push(`${width}/${mode}`);
      await page.close();
    }
  }
  return out.join(', ');
});

/* 3. Contrast for every mode × accent */
await test('Colour contrast meets WCAG AA in 2 modes × 4 colour themes', async () => {
  const { page } = await open();
  const pairs = [
    ['--color-ink', '--color-bg', 4.5], ['--color-ink', '--color-surface', 4.5], ['--color-muted', '--color-bg', 4.5],
    ['--color-muted', '--color-surface', 4.5], ['--color-muted', '--color-surface-2', 4.5], ['--color-brand', '--color-surface', 4.5],
    ['--color-brand', '--color-bg', 4.5], ['--color-on-brand', '--color-brand', 4.5], ['--color-on-brand', '--color-brand-hover', 4.5],
    ['--color-gold', '--color-surface', 4.5], ['--color-on-gold', '--color-gold', 4.5], ['--color-success', '--color-surface', 4.5],
    ['--color-warning', '--color-surface', 4.5], ['--color-danger', '--color-surface', 4.5], ['--color-brand', '--color-brand-soft', 4.5],
    ['--color-success', '--color-success-soft', 4.5], ['--color-warning', '--color-warning-soft', 4.5], ['--color-danger', '--color-danger-soft', 4.5],
    ['--color-gold', '--color-gold-soft', 4.5], ['--color-ink', '--color-warning-soft', 4.5], ['--color-bg', '--color-ink', 4.5],
    ['--color-line-strong', '--color-surface', 3], ['--color-focus', '--color-surface', 3], ['--color-focus', '--color-bg', 3],
  ];
  const failures = []; let worst = 99;
  for (const mode of ['light', 'dark']) {
    for (const accent of ['emerald', 'sapphire', 'plum', 'sand']) {
      await setRadio(page, 'theme', mode); await setRadio(page, 'accent', accent);
      await page.waitForTimeout(50);
      const res = await page.evaluate((pairs) => {
        const cs = getComputedStyle(document.documentElement);
        const rgb = (v) => { const s = cs.getPropertyValue(v).trim(); const h = s.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
        const lum = (c) => { const [r, g, b] = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        return pairs.map(([a, b, min]) => { const [l1, l2] = [lum(rgb(a)), lum(rgb(b))].sort((x, y) => y - x); return [a, b, min, (l1 + 0.05) / (l2 + 0.05)]; });
      }, pairs);
      for (const [a, b, min, r] of res) { worst = Math.min(worst, r / min); if (r < min) failures.push(`${mode}/${accent}: ${a} on ${b} = ${r.toFixed(2)} (< ${min})`); }
    }
  }
  await page.close();
  assert(!failures.length, failures.join('; '));
  return `${pairs.length} pairs × 8 combinations = ${pairs.length * 8} checks, all pass`;
});

/* 4. Keyboard focus visible */
await test('Keyboard: Tab reaches controls in order, each with a visible focus indicator; skip link first', async () => {
  const { page } = await open();
  await page.keyboard.press('Tab');
  const first = await page.evaluate(() => document.activeElement?.className);
  assert(String(first).includes('skip-link'), `first Tab stop is ${first}`);
  let checked = 0; const bad = [];
  for (let i = 0; i < 70; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement; if (!el || el === document.body) return null;
      const target = (el.matches('input[type=checkbox], input[type=radio]') && getComputedStyle(el).opacity === '0') ? el.nextElementSibling : el;
      const cs = getComputedStyle(target);
      const visible = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2);
      return { tag: el.tagName, text: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '').trim().slice(0, 30), visible };
    });
    if (!info) continue;
    checked++;
    if (!info.visible) bad.push(`${info.tag} "${info.text}"`);
  }
  await page.close();
  assert(!bad.length, `no visible focus on: ${bad.join(', ')}`);
  return `${checked} focus stops checked`;
});

/* 5. Modal */
await test('Dialog: focus moves inside, Tab is trapped, Esc closes, focus returns to the opener', async () => {
  const { page } = await open();
  const opener = page.locator('#overlays .ui-btn--primary').first();
  await opener.focus(); await page.keyboard.press('Enter');
  await page.waitForSelector('[role="dialog"]');
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    assert(inside, `focus escaped the dialog after ${i + 1} Tab presses`);
  }
  await page.keyboard.press('Escape');
  assert(await page.locator('[role="dialog"]').count() === 0, 'dialog still open after Esc');
  const back = await page.evaluate(() => document.activeElement?.closest('#overlays') !== null && document.activeElement?.classList.contains('ui-btn--primary'));
  assert(back, 'focus did not return to the opener');
  await page.close();
});

/* 6. Tabs + menu */
await test('Tabs follow reading direction (RTL: ← = next) and Menu supports arrows/Esc', async () => {
  const { page } = await open();
  const tab = page.locator('#navigation [role="tab"]').first();
  await tab.focus(); await page.keyboard.press('ArrowLeft');
  const sel = await page.locator('#navigation [role="tab"][aria-selected="true"]').innerText();
  const second = await page.locator('#navigation [role="tab"]').nth(1).innerText();
  assert(sel === second, `ArrowLeft selected "${sel}", expected "${second}"`);
  const btn = page.locator('#navigation [aria-haspopup="menu"]');
  await btn.focus(); await page.keyboard.press('Enter');
  await page.waitForSelector('[role="menu"]');
  await page.keyboard.press('ArrowDown');
  const focusedItem = await page.evaluate(() => document.activeElement?.getAttribute('role'));
  assert(focusedItem === 'menuitem', 'arrow did not move focus to a menu item');
  await page.keyboard.press('Escape');
  assert(await page.locator('[role="menu"]').count() === 0, 'menu still open');
  assert(await page.evaluate(() => document.activeElement?.getAttribute('aria-haspopup') === 'menu'), 'focus not returned to menu button');
  await page.close();
});

/* 7. Accessible names & headings */
await test('Every form control and button has an accessible name; heading levels never skip', async () => {
  const { page } = await open();
  const res = await page.evaluate(() => {
    const bad = [];
    const nameOf = (el) => {
      if (el.getAttribute('aria-label')) return el.getAttribute('aria-label');
      const lb = el.getAttribute('aria-labelledby'); if (lb) return lb.split(' ').map((id) => document.getElementById(id)?.textContent).join(' ');
      if (el.id) { const l = document.querySelector(`label[for="${el.id}"]`); if (l) return l.textContent; }
      if (el.closest('label')) return el.closest('label').textContent;
      return el.tagName === 'BUTTON' ? el.textContent : '';
    };
    document.querySelectorAll('input, select, textarea, button').forEach((el) => { if (!String(nameOf(el) || '').trim()) bad.push(el.outerHTML.slice(0, 80)); });
    const levels = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => Number(h.tagName[1]));
    const skips = levels.filter((l, i) => i > 0 && l - levels[i - 1] > 1);
    return { bad, skips, count: document.querySelectorAll('input, select, textarea, button').length, h1: levels.filter((l) => l === 1).length };
  });
  await page.close();
  assert(!res.bad.length, `unnamed: ${res.bad.join(' | ')}`);
  assert(!res.skips.length, 'heading level skipped');
  assert(res.h1 === 1, `expected exactly one h1, found ${res.h1}`);
  return `${res.count} controls named; one h1; no skipped heading levels`;
});

/* 8. Form validation and duplicate-submit guard */
await test('Form: errors on empty submit with focus on first invalid field; success; simulated failure; double-click submits once', async () => {
  const { page } = await open();
  const form = page.locator('#forms form');
  await form.locator('[data-testid="signup-submit"]').click();
  await page.waitForTimeout(100);
  const invalid = await form.locator('[aria-invalid="true"]').count();
  assert(invalid === 5, `expected 5 invalid fields, got ${invalid}`);
  assert(await page.evaluate(() => document.activeElement?.getAttribute('name')) === 'name', 'focus not on first invalid field');
  assert(await form.locator('[role="alert"]').count() >= 1, 'no error summary announced');
  await form.locator('input[name="name"]').fill('ليان أحمد');
  await form.locator('input[name="email"]').fill('bad-email');
  await form.locator('input[name="email"]').blur();
  assert(await form.locator('input[name="email"][aria-invalid="true"]').count() === 1, 'invalid email not flagged on blur');
  await form.locator('input[name="email"]').fill('layan@example.com');
  await form.locator('input[name="password"]').fill('abc12345');
  await form.locator('input[name="confirm"]').fill('abc12345');
  await form.locator('input[name="terms"]').check({ force: true });
  const submit = form.locator('[data-testid="signup-submit"]');
  await submit.click(); await submit.click({ force: true }); await submit.click({ force: true });
  assert(await submit.getAttribute('aria-busy') === 'true', 'submit button not busy while sending');
  await page.waitForSelector('#forms .ui-state--success', { timeout: 4000 });
  const count = await page.locator('[data-testid="submit-count"]').innerText();
  assert(/\b1\b/.test(count), `duplicate submissions not blocked: ${count}`);
  await form.getByRole('checkbox').nth(1).check({ force: true });
  await submit.click();
  await page.waitForSelector('#forms .ui-state--error', { timeout: 4000 });
  await page.close();
  return 'validation, focus, success, failure state and duplicate guard all behave';
});

/* 9. English / LTR, numerals, calendar, brand name, mirrored icons */
await test('Switch to English: dir=ltr, lang=en, no Arabic text left except the language/numeral options', async () => {
  const { page, logs } = await open();
  await setRadio(page, 'lang', 'en');
  await page.waitForFunction(() => document.documentElement.dir === 'ltr');
  const r = await page.evaluate(() => ({ dir: document.documentElement.dir, lang: document.documentElement.lang, text: document.body.innerText }));
  assert(r.dir === 'ltr' && r.lang === 'en', `dir=${r.dir} lang=${r.lang}`);
  const leftovers = (r.text.match(/[؀-ۿ][؀-ۿ\s]*/g) || []).map((s) => s.trim()).filter((s) => s && !['العربية', '١٢٣'].includes(s));
  assert(!leftovers.length, `Arabic left in English UI: ${[...new Set(leftovers)].slice(0, 5).join(' / ')}`);
  await page.screenshot({ path: `${shots}/gallery-1280-english-ltr.png` });
  assert(!logs.length, logs.join(' | '));
  await page.close();
});

await test('Numerals (١٢٣) and Hijri calendar switch apply to formatted dates and numbers', async () => {
  const { page } = await open();
  await setRadio(page, 'numerals', 'arab');
  await setRadio(page, 'calendar', 'islamic-umalqura');
  await page.waitForTimeout(100);
  const txt = await page.locator('#dates').innerText();
  assert(/[٠-٩]/.test(txt), 'no Arabic-Indic digits after switching');
  assert(/هـ/.test(txt), 'Hijri marker not found after switching calendar');
  await page.close();
  return 'digits and Hijri era marker present';
});

await test('Brand name is configurable from one place and updates everywhere', async () => {
  const { page } = await open();
  await page.fill('input[name="brand-name"]', 'اسم تجريبي');
  const names = await page.locator('.ui-logo__name').allInnerTexts();
  assert(names.length > 0 && names.every((n) => n === 'اسم تجريبي'), `logo names: ${names.join(', ')}`);
  await page.close();
});

await test('Directional icons mirror in RTL and not in LTR', async () => {
  const { page } = await open();
  const rtl = await page.evaluate(() => getComputedStyle(document.querySelector('.icon-directional')).transform);
  await setRadio(page, 'lang', 'en');
  await page.waitForFunction(() => document.documentElement.dir === 'ltr');
  await page.waitForTimeout(150); // let reduced-motion 0.01ms transitions settle
  const ltr = await page.evaluate(() => getComputedStyle(document.querySelector('.icon-directional')).transform);
  assert(rtl.startsWith('matrix(-1'), `RTL transform ${rtl}`);
  assert(ltr === 'none', `LTR transform ${ltr}`);
  await page.close();
});

const failed = await H.finish('reports/e2e-design-system.json');
process.exit(failed ? 1 : 0);
