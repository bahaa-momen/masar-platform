// D-29(c) before/after: same build options, with and without charset: 'utf8'.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { requireTool } from '../scripts/resolve-tool.mjs';
const { mod: esbuild, dir } = requireTool('esbuild');
const opts = { entryPoints: ['src/preview/main.tsx'], bundle: true, format: 'esm', target: ['es2020', 'chrome100', 'safari15', 'firefox100'], jsx: 'automatic', minify: true, legalComments: 'none', nodePaths: [dir], define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.json': 'json' }, logLevel: 'error', write: false, outdir: '/tmp/cs' };
const res = {};
for (const [k, extra] of [['ascii', {}], ['utf8', { charset: 'utf8' }]]) {
  const r = await esbuild.build({ ...opts, ...extra });
  const js = r.outputFiles.find((f) => f.path.endsWith('.js')).contents;
  fs.writeFileSync(`/tmp/cs-${k}.js`, js);
  res[k] = { raw: js.length, gz: execFileSync('gzip', ['-9', '-c', `/tmp/cs-${k}.js`]).length };
}
console.log(JSON.stringify(res));
fs.writeFileSync('reports/d29c-charset.json', JSON.stringify({ measuredAt: new Date().toISOString(), file: 'assets/app.js', ...res, deltaRaw: res.utf8.raw - res.ascii.raw, deltaGz: res.utf8.gz - res.ascii.gz }, null, 2));
