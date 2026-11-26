import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const [,, w, h, theme, out, route='home', full=''] = process.argv;
const css = fs.readFileSync('/tmp/rmd/ramadan.css', 'utf8');
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2, locale: 'ar', timezoneId: 'Asia/Hebron', colorScheme: theme });
await p.clock.setFixedTime(new Date('2026-11-24T19:20:00+02:00'));
await p.goto(`http://localhost:8081/?lang=ar&theme=${theme}#app/${route}`); await p.waitForTimeout(2200);
await p.addStyleTag({ content: css });
await p.evaluate(() => {
  const t = document.querySelector('.pr-home-hero .st-page-head__title');
  if (t) t.textContent = t.textContent.replace(/^(صباح الخير|مساء الخير)/, 'رمضان كريم');
  const d = document.querySelector('.pr-home-hero .st-page-head__desc');
  if (d) { const s = document.createElement('span'); s.className = 'rm-badge'; s.textContent = '☾ 12 رمضان 1448 · تقبّل الله صيامك'; d.after(s); }
});
await p.waitForTimeout(300);
await p.screenshot({ path: out, fullPage: !!full });
await b.close();
