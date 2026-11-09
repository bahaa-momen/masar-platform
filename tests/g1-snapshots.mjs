// G-1 behaviour-preservation snapshots for every 1A–1C route (D-29 / plan rev 2.1 §3.6).
// `node tests/g1-snapshots.mjs --baseline` records reports/g1-baseline.json from the current build;
// without the flag it compares the current build against that baseline and writes reports/g1.json.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { startHarness, assert, setRadio } from './harness.mjs';

const BASELINE = 'reports/g1-baseline.json';
const baselineMode = process.argv.includes('--baseline');
const H = await startHarness();
const { open, test } = H;

const ROUTES = ['', '#subscribe', '#about', '#benefits', '#features', '#tour', '#how', '#data-privacy', '#pricing-info', '#faq',
  '#login', '#register', '#forgot-password', '#account', '#privacy', '#terms', '#design-system', '#no-such-page'];
const STATES = ['active', 'expiring', 'pending', 'suspended', 'readOnly', 'locked'];

// Digits change with the clock (countdowns, dates relative to now); everything else must match exactly.
const norm = (s) => s.replace(/[0-9٠-٩]/g, '#');
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

async function snap(page) {
  return page.evaluate(() => ({
    title: document.title,
    html: document.body.innerHTML,
    focus: document.activeElement ? `${document.activeElement.tagName}#${document.activeElement.id}` : '',
    dir: document.documentElement.dir,
    lang: document.documentElement.lang,
  }));
}
const pack = (s) => ({ title: norm(s.title), html: hash(norm(s.html)), focus: s.focus, dir: s.dir, lang: s.lang });

async function setEnglish(page) {
  const btn = page.locator('input[name="lang"][value="en"], input[name$="lang"][value="en"]').first();
  if (await btn.count()) { await btn.check({ force: true }); await page.waitForTimeout(80); return true; }
  return false;
}

const out = {};
for (const lang of ['ar', 'en']) {
  for (const r of ROUTES) {
    const { page } = await open('#home');
    if (lang === 'en') assert(await setEnglish(page), 'no language control');
    await page.evaluate((h) => { location.hash = h || '#'; }, r);
    await page.waitForTimeout(250);
    out[`${lang}:${r || '#'}`] = pack(await snap(page));
    await page.close();
  }
  for (const s of STATES) {
    const { page } = await open('#login');
    if (lang === 'en') assert(await setEnglish(page), 'no language control');
    await setRadio(page, 'sim-scenario', s);
    await page.fill('input[name=email]', 'student@example.com');
    await page.fill('input[name=password]', 'any-password-1');
    await page.click('form button[type=submit]');
    await page.waitForFunction(() => location.hash === '#account');
    await page.waitForSelector('#page-title');
    await page.waitForTimeout(250);
    out[`${lang}:#account@${s}`] = pack(await snap(page));
    await page.close();
  }
}

if (baselineMode) {
  fs.writeFileSync(BASELINE, JSON.stringify(out, null, 2));
  await H.finish('reports/g1-baseline-run.json');
  console.log(`baseline: ${Object.keys(out).length} snapshots → ${BASELINE}`);
} else {
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  await test(`G-1: ${Object.keys(base).length} snapshots of 1A–1C routes (ar/en, six account states) are unchanged — title, DOM, focus, dir, lang`, async () => {
    const diffs = Object.keys(base).filter((k) => JSON.stringify(base[k]) !== JSON.stringify(out[k]));
    assert(!diffs.length, `changed: ${diffs.slice(0, 8).join(', ')}`);
    return `${Object.keys(base).length} identical`;
  });
  process.exitCode = await H.finish('reports/g1.json');
}
