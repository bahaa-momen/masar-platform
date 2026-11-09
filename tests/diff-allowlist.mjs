// 1D diff allowlist check (D-29 + quality conditions): every 1A–1C file is byte-identical to the
// pre-1D backup, except the approved positions. For each allowed file, undoing exactly the approved
// edits must give back the original byte for byte. Usage:
//   node tests/diff-allowlist.mjs <path-to-extracted-pre-1D-project>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const orig = process.argv[2];
if (!orig || !fs.existsSync(orig)) { console.error('usage: node tests/diff-allowlist.mjs <pre-1D project dir>'); process.exit(2); }
const read = (root, f) => fs.readFileSync(path.join(root, f), 'utf8');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const walk = (d, base = d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) return ['dist', 'reports', 'node_modules'].includes(e.name) && d === base ? [] : walk(p, base);
  return [path.relative(base, p)];
});

const without = (s, line) => { if (!s.includes(line)) throw new Error(`expected line missing: ${line.trim().slice(0, 80)}`); return s.replace(line, ''); };

/** file → function that removes the approved 1D edits from the current text. */
const UNDO = {
  'src/config/routes.ts': (s) => s
    .replace(" | 'design-system' | 'app';", " | 'design-system';")
    .replace(", 'design-system', 'app'];", ", 'design-system'];"),
  'src/preview/router.ts': (s) => without(s, "  if (h.startsWith('app/')) return { route: 'app', section: null }; // 1D: nested student-app paths; the app reads the rest of the hash itself.\n"),
  'src/preview/PreviewApp.tsx': (s) => without(without(s, "import { StudentApp } from '../features/app/StudentApp';\n"), "  if (route === 'app') return <StudentApp />; // 1D: the student app owns its own shell and titles.\n")
    .replace("    if (route !== 'app') document.title = t(`public.titles.${route}`, { name: brandName });", '    document.title = t(`public.titles.${route}`, { name: brandName });'),
  'src/i18n/ar.json': (s) => undoStudent(s),
  'src/i18n/en.json': (s) => undoStudent(s),
  'scripts/static-checks.mjs': (s) => {
    const a = s.indexOf('// 8. 1D (A-1)'); const b = s.indexOf('let failed = 0;');
    if (a < 0 || b < a) throw new Error('1D checks block not found before "let failed = 0;"');
    return s.slice(0, a) + s.slice(b);
  },
  'package.json': (s) => s
    .replace(/\n {4}"test:student": "[^"]*",/, '')
    .replace(' && node tests/unit-student.mjs && node tests/e2e-student.mjs && node tests/e2e-student-files.mjs && node tests/g1-snapshots.mjs"', '"')
    .replace(/"version": "0\.4\.0-1d"/, '"version": "0.3.1-1c"')
    .replace(/\n {4}"pdfjs-dist": "6\.2\.108",/, ''),
  'scripts/build.mjs': (s) => {
    let out = s.replace("  charset: 'utf8',\n", '');
    const a = out.indexOf('// 1D (D-29b, D-30)'); const b = out.indexOf('// end 1D PDF.js copy');
    if (a >= 0) { if (b < a) throw new Error('PDF.js block end marker missing'); out = out.slice(0, a) + out.slice(out.indexOf('\n', b) + 1); }
    return out;
  },
};
/** Insert-only docs (plan §3.5): every original line is kept, in order; only new lines are added. */
const APPEND_ONLY = new Set(['CHANGELOG.md', 'README.md']);
function insertOnly(a, b) { const o = a.split('\n'); let i = 0; for (const l of b.split('\n')) if (i < o.length && l === o[i]) i++; return i === o.length; }

function undoStudent(s) {
  if (!s.startsWith('{\n  "student": {')) throw new Error('"student" block not right after line 1');
  // Find the matching closing brace of the student object.
  let i = s.indexOf('{', 2); let depth = 0; let inStr = false;
  for (; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
  }
  if (s.slice(i + 1, i + 3) !== ',\n') throw new Error('student block not followed by ",\\n"');
  return '{\n' + s.slice(i + 3);
}

const results = [];
const origFiles = walk(orig);
for (const f of origFiles) {
  const cur = path.join('.', f);
  if (!fs.existsSync(cur)) { results.push({ f, ok: false, why: 'deleted' }); continue; }
  const a = fs.readFileSync(path.join(orig, f)); const b = fs.readFileSync(cur);
  if (sha(a) === sha(b)) continue;
  try {
    if (APPEND_ONLY.has(f)) { const ok = insertOnly(a.toString('utf8'), b.toString('utf8')); results.push({ f, ok, why: ok ? 'insert-only doc: all original lines kept in order' : 'original lines changed or removed' }); continue; }
    if (!UNDO[f]) { results.push({ f, ok: false, why: 'changed but not in the allowlist' }); continue; }
    const undone = UNDO[f](b.toString('utf8'));
    results.push({ f, ok: undone === a.toString('utf8'), why: undone === a.toString('utf8') ? 'only approved positions changed' : 'changes outside the approved positions' });
  } catch (e) { results.push({ f, ok: false, why: e.message }); }
}
const added = walk('.').filter((f) => !origFiles.includes(f));
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/diff-allowlist.json', JSON.stringify({ changed: results, added }, null, 2));
let bad = 0;
for (const r of results) { if (!r.ok) bad++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.f} — ${r.why}`); }
console.log(`unchanged: ${origFiles.length - results.length}, changed: ${results.length}, added: ${added.length}`);
process.exit(bad ? 1 : 0);
