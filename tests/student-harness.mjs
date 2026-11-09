// Browser harness for the Phase 1D student-app tests. Separate from harness.mjs (left untouched):
// serves the extra file types PDF.js needs, records every request (page and workers) and
// switches on the test-only data-call counter.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { requireTool } from '../scripts/resolve-tool.mjs';

const { chromium } = requireTool('playwright').mod;
const root = path.resolve('dist');
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain',
  '.wasm': 'application/wasm', '.json': 'application/json', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf', '.icc': 'application/octet-stream',
};

export async function startStudentHarness({ offlineAfterLoad = false } = {}) {
  const served = [];
  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    served.push({ method: req.method, url });
    const p = path.join(root, decodeURIComponent(url));
    const f = p.endsWith('/') ? path.join(p, 'index.html') : p;
    if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  }).listen(0);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const results = [];
  const shots = 'reports/screenshots/1d';
  fs.mkdirSync(shots, { recursive: true });

  /** Opens a fresh context (no shared state) and records every request it makes. */
  async function open(hash = '', viewport = { width: 1280, height: 900 }, { fonts = 'stub' } = {}) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const requests = [];
    context.on('request', (r) => requests.push({ url: r.url(), method: r.method(), body: r.postData(), type: r.resourceType(), headers: r.headers() }));
    const page = await context.newPage();
    const logs = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text()}`); });
    page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
    // P-7: Google Fonts are tested separately; here they are stubbed like in harness.mjs.
    if (fonts === 'stub') await context.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await context.addInitScript(() => { globalThis.__ACADEMIC_TEST__ = true; globalThis.__studentDataCalls = 0; });
    await page.goto(base + hash);
    await page.waitForSelector('#main');
    return { page, context, logs, requests, close: () => context.close() };
  }

  async function test(name, fn) {
    if (process.env.ONLY && !name.includes(process.env.ONLY)) return; // debugging aid: run matching tests only
    try { const detail = await fn(); results.push({ name, ok: true, detail: detail ?? '' }); }
    catch (e) { results.push({ name, ok: false, detail: String(e.message || e).split('\n')[0] }); }
  }
  async function finish(reportFile) {
    await browser.close();
    server.close();
    fs.writeFileSync(reportFile, JSON.stringify(results, null, 2));
    let failed = 0;
    for (const r of results) { if (!r.ok) failed++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `\n      ${r.detail}` : ''}`); }
    console.log(`\n${results.length - failed}/${results.length} passed`);
    return failed;
  }
  return { open, test, finish, shots, base, served, offlineAfterLoad };
}

export const assert = (c, msg) => { if (!c) throw new Error(msg); };

/** Signs in from the #app gate with a scenario of the 1C simulation and waits for the result. */
export async function enterApp(page, scenario = 'active', expect = 'app') {
  await page.waitForSelector('[data-testid=app-gate]');
  await page.check(`input[name=gate-scenario][value=${scenario}]`, { force: true });
  await page.click('.st-gate__sim button');
  if (expect === 'app') await page.waitForSelector('[data-testid=student-app]');
  else await page.waitForSelector(`[data-testid=app-gate][data-screen=${expect}]`);
  await page.waitForTimeout(150);
}

/** Academic text that must never reach the DOM while access is denied. */
export const SENTINELS = ['DEMO-', 'هياكل البيانات', 'Data Structures', 'ليان أحمد', 'Layan Ahmad'];
export const sentinelHits = (page) => page.evaluate((list) => list.filter((s) => document.documentElement.outerHTML.includes(s)), SENTINELS);

/** True when nothing is kept in browser storage (P-5). */
export async function storageSnapshot(page) {
  return page.evaluate(async () => {
    const idb = indexedDB.databases ? (await indexedDB.databases()).length : 0;
    const caches = self.caches ? (await self.caches.keys()).length : 0;
    let opfs = 0;
    try { const d = await navigator.storage.getDirectory(); for await (const _ of d.keys()) opfs++; } catch { /* unsupported */ }
    return { local: localStorage.length, session: sessionStorage.length, idb, caches, opfs, cookies: document.cookie.length };
  });
}
