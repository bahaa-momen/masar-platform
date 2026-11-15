// Phase 9A (Q-69 a): the product reads the text of the student's PDFs in her browser with PDF.js.
// The same approved files as the Phase 1 preview (D-30: PDF.js 6.2.108 only, with its licence; no
// scripting sandbox, QuickJS, legacy/, web/, image_decoders/, types/ or source maps) are copied to
// public/pdfjs/ before `next build`, so they are served from this site itself — never a CDN.
// (The copy for the preview, scripts/build.mjs → dist/assets/pdfjs, is unchanged.)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const src = path.dirname(require.resolve('pdfjs-dist/package.json'));
const out = 'public/pdfjs';
const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
if (pkg.version !== '6.2.108') throw new Error(`pdfjs-dist ${pkg.version} found; 6.2.108 is the approved version (D-30)`);
fs.rmSync(out, { recursive: true, force: true });
const copy = (from, to) => {
  const t = /(^|\/)LICENSE[^/.]*$/.test(to) ? `${to}.txt` : to;
  fs.mkdirSync(path.dirname(path.join(out, t)), { recursive: true });
  fs.copyFileSync(path.join(src, from), path.join(out, t));
};
copy('build/pdf.min.mjs', 'pdf.min.js');
copy('build/pdf.worker.min.mjs', 'pdf.worker.min.js');
copy('LICENSE', 'LICENSE');
for (const d of ['cmaps', 'standard_fonts', 'iccs']) for (const f of fs.readdirSync(path.join(src, d))) copy(`${d}/${f}`, `${d}/${f}`);
for (const f of fs.readdirSync(path.join(src, 'wasm'))) if (!/quickjs/i.test(f)) copy(`wasm/${f}`, `wasm/${f}`);
console.log(`pdf.js ${pkg.version} copied to ${out}/`);
