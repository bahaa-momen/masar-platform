// D-27 measurement: initial load of the first student route (#app/home, active session).
// Files are taken from the browser's own request log (not assumed), then each is
// compressed with GNU gzip -9; kB = 1000 bytes. Thresholds: 225 warn / 250 target / 300 stop.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startStudentHarness, enterApp } from './student-harness.mjs';

const H = await startStudentHarness();
const { page, requests, close } = await H.open('#app');
await enterApp(page, 'active');
await page.waitForSelector('[data-page=home]');
await page.waitForLoadState('networkidle');
const files = [...new Set(requests.filter((r) => r.url.startsWith(H.base)).map((r) => new URL(r.url).pathname))];
await close();
await H.finish('/dev/null');

const rows = files.map((p) => {
  const f = path.join('dist', p === '/' ? 'index.html' : p);
  const raw = fs.statSync(f).size;
  const gz = execFileSync('gzip', ['-9', '-c', f]).length;
  return { file: p, raw, gz };
});
const total = rows.reduce((a, r) => ({ raw: a.raw + r.raw, gz: a.gz + r.gz }), { raw: 0, gz: 0 });
const kb = (n) => (n / 1000).toFixed(1);
const verdict = total.gz > 300000 ? 'STOP (>300 kB)' : total.gz > 250000 ? 'OVER TARGET (>250 kB) — needs written justification and approval' : total.gz > 225000 ? 'WARN (>225 kB)' : 'OK (≤225 kB)';
const gzipVersion = execFileSync('gzip', ['--version']).toString().split('\n')[0];
const report = { measuredAt: new Date().toISOString(), gzip: gzipVersion, route: '#app/home', files: rows, total, baseline1C: { raw: 444492, gz: 114813 }, verdict };
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/d27-size.json', JSON.stringify(report, null, 2));
for (const r of rows) console.log(`${r.file.padEnd(24)} raw ${kb(r.raw).padStart(8)} kB  gzip-9 ${kb(r.gz).padStart(7)} kB`);
console.log(`TOTAL                    raw ${kb(total.raw).padStart(8)} kB  gzip-9 ${kb(total.gz).padStart(7)} kB  → ${verdict}`);
console.log(`vs 1C baseline: +${kb(total.gz - 114813)} kB gzip`);
process.exit(total.gz > 250000 ? 1 : 0);
