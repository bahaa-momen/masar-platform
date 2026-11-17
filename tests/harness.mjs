// Shared browser-test harness: static server for dist/, Chromium, result collection.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { requireTool } from '../scripts/resolve-tool.mjs';

const { chromium } = requireTool('playwright').mod;
const root = path.resolve('dist');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' };

export async function startHarness() {
  const server = http.createServer((req, res) => {
    const p = path.join(root, decodeURIComponent((req.url || '/').split('?')[0]));
    const f = p.endsWith('/') ? path.join(p, 'index.html') : p;
    if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  }).listen(0);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const results = [];
  const shots = 'reports/screenshots';
  fs.mkdirSync(shots, { recursive: true });

  async function open(hash = '', viewport = { width: 1280, height: 900 }) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
    const logs = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text()}`); });
    page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await page.goto(base + hash);
    await page.waitForSelector('#main');
    return { page, logs };
  }
  async function test(name, fn) {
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
  return { open, test, finish, shots, base };
}

export const assert = (c, msg) => { if (!c) throw new Error(msg); };
/** A radio of the simulation panel. Retried briefly: right after a language switch the panel re-renders under the click (seen in CI, 2026-11-17). */
export const setRadio = async (page, name, value) => {
  const sel = `input[name="${name}"][value="${value}"]`;
  for (let i = 0; ; i++) {
    try { await page.check(sel, { force: true }); return; } catch (e) { if (i >= 2) throw e; await page.waitForTimeout(250); }
  }
};
