// Visual review set for 1D: every student-app section in Arabic and English, light and dark (desktop),
// plus a mobile pass. Also fails on console errors or horizontal overflow, so it doubles as a check.
import fs from 'node:fs';
import { startStudentHarness, assert, enterApp } from './student-harness.mjs';

const H = await startStudentHarness();
const OUT = 'reports/screenshots/1d/sections';
fs.mkdirSync(OUT, { recursive: true });
const SECTIONS = ['home', 'calendar', 'notifications', 'courses', 'courses/c-cs201', 'lectures', 'library', 'library/sp-cs/c-cs201/i0/ll-c-cs201-0-1', 'review', 'assistant', 'timetable', 'tasks', 'exams', 'planner', 'focus', 'progress', 'grades', 'space', 'settings', 'subscription'];
for (const [lang, theme, w, h] of [['ar', 'light', 1280, 900], ['ar', 'dark', 1280, 900], ['en', 'light', 1280, 900], ['en', 'dark', 1280, 900], ['ar', 'light', 390, 844], ['en', 'dark', 390, 844]]) {
  await H.test(`Visual set ${lang}/${theme}/${w}px: ${SECTIONS.length} screens, no console errors, no horizontal overflow`, async () => {
    const { page, logs, close } = await H.open('#app', { width: w, height: h });
    await enterApp(page, 'active');
    if (theme === 'dark') await page.click('.st-topbar__actions > button[aria-label*="الوضع"]');
    if (lang === 'en') { await page.click('.st-topbar__actions > .ui-menu > button'); await page.click('[role=menuitem]:has-text("English")'); await page.waitForSelector('html[dir=ltr]'); }
    for (const s of SECTIONS) {
      await page.evaluate((x) => { location.hash = `#app/${x}`; }, s);
      await page.waitForTimeout(450);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert(over <= 0, `${s}: overflow ${over}px`);
      await page.screenshot({ path: `${OUT}/${lang}-${theme}-${w}-${s.replace(/\//g, '_')}.png`, fullPage: w < 500 });
    }
    assert(!logs.length, logs.join(' | '));
    await close();
  });
}
const failed = await H.finish('reports/screenshots-1d.json');
process.exit(failed ? 1 : 0);
