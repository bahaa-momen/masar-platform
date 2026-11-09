// 1E/1F diff allowlist check: every 1A–1D file is byte-identical to the pre-1E backup, except the
// approved 1E/1F positions. For each allowed file, undoing exactly those edits must give back the
// original byte for byte. Usage:
//   node tests/diff-allowlist-1e.mjs <path-to-extracted-pre-1E-project>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const orig = process.argv[2];
if (!orig || !fs.existsSync(orig)) { console.error('usage: node tests/diff-allowlist-1e.mjs <pre-1E project dir>'); process.exit(2); }
const read = (root, f) => fs.readFileSync(path.join(root, f), 'utf8');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const walk = (d, base = d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) return ['dist', 'reports', 'node_modules'].includes(e.name) && d === base ? [] : walk(p, base);
  return [path.relative(base, p)];
});

const without = (s, line) => { if (!s.includes(line)) throw new Error(`expected line missing: ${line.trim().slice(0, 80)}`); return s.replace(line, ''); };

/** file → function that removes the approved 1E/1F edits from the current text. */
const UNDO = {
  'src/config/routes.ts': (s) => s
    .replace(" | 'app' | 'admin';", " | 'app';")
    .replace(", 'app', 'admin'];", ", 'app'];"),
  'src/preview/router.ts': (s) => without(s, "  if (h.startsWith('admin/')) return { route: 'admin', section: null }; // 1E: nested admin paths; the admin dashboard reads the rest itself.\n"),
  'src/preview/PreviewApp.tsx': (s) => without(without(s, "import { AdminApp } from '../features/admin/AdminApp';\n"), "  if (route === 'admin') return <AdminApp />; // 1E: the admin dashboard owns its own shell and titles.\n")
    .replace("    if (route !== 'app' && route !== 'admin') document.title", "    if (route !== 'app') document.title"),
  'src/i18n/ar.json': (s) => undoBlock(s, 'admin'),
  'src/i18n/en.json': (s) => undoBlock(s, 'admin'),
  'scripts/static-checks.mjs': (s) => {
    const a = s.indexOf('// 15. 1E'); const b = s.indexOf('let failed = 0;');
    if (a < 0 || b < a) throw new Error('1E checks block not found before "let failed = 0;"');
    return s.slice(0, a) + s.slice(b);
  },
  'package.json': (s) => s
    .replace(/\n {4}"test:admin": "[^"]*",/, '')
    .replace(/\n {4}"test:qa": "[^"]*",/, '')
    .replace(' && node tests/e2e-1f.mjs', '')
    .replace(' && node tests/unit-admin.mjs && node tests/e2e-admin.mjs && node tests/g1-snapshots.mjs"', ' && node tests/g1-snapshots.mjs"')
    .replace(/"version": "[^"]*"/, '"version": "0.4.0-1d"')
    .replace(/"description": "[^"]*"/, () => `"description": ${JSON.stringify(JSON.parse(read(orig, 'package.json')).description)}`),
  // 1F fix R-1F-01 (timetable slots clipped their text): one span split in two, plus an appended CSS block.
  'src/features/app/pages/Timetable.tsx': (s) => s.replace(
    '<span className="st-small num st-tt__time"><bdi>{hm(todayKey, e.start)}</bdi><span className="st-tt__end"> – <bdi>{hm(todayKey, e.end)}</bdi></span></span>',
    '<span className="st-small num">{hm(todayKey, e.start)} – {hm(todayKey, e.end)}</span>'),
  'src/features/app/app.css': (s) => {
    const a = s.indexOf('\n/* 1F fix (R-1F-01)');
    if (a < 0) throw new Error('1F CSS block missing');
    return s.slice(0, a);
  },
};
/** Insert-only docs: every original line is kept, in order; only new lines are added. */
const APPEND_ONLY = new Set(['CHANGELOG.md', 'README.md']);
function insertOnly(a, b) { const o = a.split('\n'); let i = 0; for (const l of b.split('\n')) if (i < o.length && l === o[i]) i++; return i === o.length; }

/** Removes the top-level block `"name": {...},\n` that sits right after the "student" block. */
function undoBlock(s, name) {
  const start = s.indexOf(`\n  "${name}": {`);
  if (start < 0) throw new Error(`"${name}" block missing`);
  let i = s.indexOf('{', start + 3); let depth = 0; let inStr = false;
  for (; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
  }
  if (s.slice(i + 1, i + 3) !== ',\n') throw new Error(`${name} block not followed by ",\\n"`);
  // Position check: the block must directly follow the student block.
  if (!/\n  },$/.test(s.slice(0, start + 1).trimEnd() + '\n') && !s.slice(0, start).endsWith('},')) throw new Error(`${name} block not right after the student block`);
  return s.slice(0, start + 1) + s.slice(i + 3);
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
fs.writeFileSync('reports/diff-allowlist-1e.json', JSON.stringify({ changed: results, added }, null, 2));
let bad = 0;
for (const r of results) { if (!r.ok) bad++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.f} — ${r.why}`); }
console.log(`unchanged: ${origFiles.length - results.length}, changed: ${results.length}, added: ${added.length}`);
process.exit(bad ? 1 : 0);
