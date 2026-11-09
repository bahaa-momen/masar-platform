// Bundles src/preview/main.tsx → dist/assets/app.{js,css} and copies index.html.
import fs from 'node:fs';
import path from 'node:path';
import { requireTool } from './resolve-tool.mjs';

const { mod: esbuild, dir } = requireTool('esbuild');
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist/assets', { recursive: true });

const result = await esbuild.build({
  entryPoints: ['src/preview/main.tsx'],
  bundle: true,
  outfile: 'dist/assets/app.js',
  format: 'esm',
  target: ['es2020', 'chrome100', 'safari15', 'firefox100'],
  jsx: 'automatic',
  minify: true,
  sourcemap: false,
  legalComments: 'linked',
  nodePaths: [dir],
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.json': 'json' },
  logLevel: 'warning',
  metafile: true,
  charset: 'utf8',
});
fs.copyFileSync('index.html', 'dist/index.html');
// 1D (D-29b, D-30): PDF.js 6.2.108 — approved files only, with their licences, copied next to the app
// for lazy loading from the same origin (never a CDN). Not bundled into app.js. Not copied: scripting
// sandbox, QuickJS, legacy/, web/, image_decoders/, types/, source maps.
{
  const pdfSrc = path.join(dir, 'pdfjs-dist');
  const pdfOut = 'dist/assets/pdfjs';
  const pkg = JSON.parse(fs.readFileSync(path.join(pdfSrc, 'package.json'), 'utf8'));
  if (pkg.version !== '6.2.108') throw new Error(`pdfjs-dist ${pkg.version} found; 6.2.108 is the approved version (D-30)`);
  // Licence files get a .txt extension so static hosts serve them as text.
  const copy = (from, to) => { const t = /(^|\/)LICENSE[^/.]*$/.test(to) ? `${to}.txt` : to; fs.mkdirSync(path.dirname(path.join(pdfOut, t)), { recursive: true }); fs.copyFileSync(path.join(pdfSrc, from), path.join(pdfOut, t)); };
  copy('build/pdf.min.mjs', 'pdf.min.js');
  copy('build/pdf.worker.min.mjs', 'pdf.worker.min.js');
  copy('LICENSE', 'LICENSE');
  for (const d of ['cmaps', 'standard_fonts', 'iccs']) for (const f of fs.readdirSync(path.join(pdfSrc, d))) copy(`${d}/${f}`, `${d}/${f}`);
  for (const f of fs.readdirSync(path.join(pdfSrc, 'wasm'))) if (!/quickjs/i.test(f)) copy(`wasm/${f}`, `wasm/${f}`);
}
// end 1D PDF.js copy
const out = Object.entries(result.metafile.outputs).map(([f, o]) => `${path.basename(f)} ${(o.bytes / 1024).toFixed(1)} KB`);
console.log('build ok →', out.join(', '));
