// Plan §6.2 measurement protocol (reduced, desktop Chrome in this sandbox only):
// time to first display and JS heap after opening large local files. Results feed A-4
// (proposed limits await the owner's approval). Phones are NOT measured here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startStudentHarness, enterApp } from './student-harness.mjs';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'measure1d-'));
const make = (name, fn) => { const p = path.join(TMP, name); fn(p); return p; };
console.log('generating files in', TMP);
const files = [
  ['video-100MB.mp4', 'video', make('video-100MB.mp4', (p) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-t', '40', '-c:v', 'libx264', '-b:v', '20M', '-minrate', '20M', '-maxrate', '20M', '-bufsize', '20M', '-pix_fmt', 'yuv420p', p]))],
  ['image-12MP.jpg', 'image', make('image-12MP.jpg', (p) => execFileSync('python3', ['-c', `from PIL import Image; import os; Image.frombytes('RGB',(4000,3000),os.urandom(4000*3000*3)).save('${p}',quality=92)`]))],
  ['image-50MP.jpg', 'image', make('image-50MP.jpg', (p) => execFileSync('python3', ['-c', `from PIL import Image; import os; Image.frombytes('RGB',(8660,5773),os.urandom(8660*5773*3)).save('${p}',quality=80)`]))],
  ['pdf-300pages.pdf', 'pdf', make('pdf-300pages.pdf', (p) => execFileSync('python3', ['-c', `
from reportlab.pdfgen import canvas
c=canvas.Canvas('${p}')
for i in range(300):
    c.setFont('Helvetica',12)
    for j in range(45): c.drawString(50,800-j*16,'Page %d line %d lorem ipsum dolor sit amet consectetur'%(i+1,j))
    c.showPage()
c.save()`]))],
  ['pdf-images-50MB.pdf', 'pdf', make('pdf-images-50MB.pdf', (p) => execFileSync('python3', ['-c', `
from PIL import Image; import os, io
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
c=canvas.Canvas('${p}')
for i in range(10):
    b=io.BytesIO(); Image.frombytes('RGB',(2400,2400),os.urandom(2400*2400*3)).save(b,'JPEG',quality=90); b.seek(0)
    c.drawImage(ImageReader(b),20,100,width=550,height=550); c.showPage()
c.save()`]))],
];

const H = await startStudentHarness();
const rows = [];
for (const [name, kind, file] of files) {
  const { page, context, close } = await H.open('#app');
  await enterApp(page, 'active');
  await page.evaluate(() => { location.hash = '#app/library/sp-cs/c-cs201/i0/ll-c-cs201-0-1'; });
  await page.waitForSelector('[data-testid=local-opener]');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const heap0 = (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSHeapUsedSize').value;
  const t0 = Date.now();
  await page.setInputFiles('[data-testid=local-input]', file);
  if (await page.locator('.st-local__confirm').count()) await page.click('.st-local__confirm button:has-text("متابعة")');
  let ok = true;
  try {
    if (kind === 'video') await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 60000 });
    if (kind === 'image') await page.waitForFunction(() => document.querySelector('[data-testid=local-image]')?.naturalWidth > 0, null, { timeout: 60000 });
    if (kind === 'pdf') await page.waitForSelector('[data-testid=local-pdf][data-busy=false]', { timeout: 60000 });
  } catch { ok = false; }
  const ms = Date.now() - t0;
  const heap1 = (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSHeapUsedSize').value;
  const problem = await page.locator('[data-problem]').getAttribute('data-problem').catch(() => null);
  rows.push({ file: name, kind, bytes: fs.statSync(file).size, firstDisplayMs: ok ? ms : null, jsHeapDeltaMB: +((heap1 - heap0) / 1e6).toFixed(1), problem });
  await close();
}
await H.finish('/dev/null');
fs.rmSync(TMP, { recursive: true, force: true });
const report = { measuredAt: new Date().toISOString(), environment: 'headless Chrome (Playwright) in the build sandbox, desktop class; phones not measured', rows };
fs.writeFileSync('reports/local-files-measurement.json', JSON.stringify(report, null, 2));
for (const r of rows) console.log(`${r.file.padEnd(22)} ${(r.bytes / 1e6).toFixed(1).padStart(7)} MB  first display ${r.firstDisplayMs ?? 'FAILED'} ms  JS heap +${r.jsHeapDeltaMB} MB ${r.problem ?? ''}`);
