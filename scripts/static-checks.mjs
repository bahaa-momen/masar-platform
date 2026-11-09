// Static checks for Phase 1 acceptance criteria (P1-01, P1-03, P1-04) + 1C no-backend rule.
import fs from 'node:fs';
import path from 'node:path';

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk('src');
const results = [];
const check = (name, failures) => { results.push({ name, failures }); };

// 1. No raw colours outside tokens.css (P1-01).
const colorRe = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g;
check('No raw colours outside styles/tokens.css', files
  .filter((f) => /\.(css|tsx?)$/.test(f) && !f.endsWith(path.join('styles', 'tokens.css')))
  .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
  .filter(([, , l]) => !/^\s*(\/\/|\*|\/\*)/.test(l) && colorRe.test(l) && (colorRe.lastIndex = 0, true))
  .map(([f, n, l]) => `${f}:${n}: ${l.trim()}`));

// 2. No physical direction properties (P1-03).
const physRe = /\b(margin|padding|border)-(left|right)\b|(?<![-\w])(left|right)\s*:|text-align\s*:\s*(left|right)|float\s*:\s*(left|right)|\b(marginLeft|marginRight|paddingLeft|paddingRight|textAlign:\s*'(left|right)')/;
check('No physical left/right CSS (logical properties only)', files
  .filter((f) => /\.(css|tsx)$/.test(f))
  .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
  .filter(([, , l]) => physRe.test(l))
  .map(([f, n, l]) => `${f}:${n}: ${l.trim()}`));

// 3. No Arabic text literals in components/preview code (P1-04). Allowed: i18n json, brand config.
const arabicRe = /[؀-ۿ]/;
check('No hardcoded Arabic text in TS/TSX (all text in i18n files)', files
  .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(path.join('config', 'brand.ts')))
  .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
  .filter(([, , l]) => arabicRe.test(l.replace(/\\u0600-\\u06FF/g, '')))
  .map(([f, n, l]) => `${f}:${n}: ${l.trim()}`));

// 4. ar.json and en.json have identical keys (future English support).
const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
const ar = new Set(keys(JSON.parse(fs.readFileSync('src/i18n/ar.json', 'utf8'))));
const en = new Set(keys(JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8'))));
check('ar.json and en.json have the same keys', [...[...ar].filter((k) => !en.has(k)).map((k) => `missing in en: ${k}`), ...[...en].filter((k) => !ar.has(k)).map((k) => `missing in ar: ${k}`)]);

// 5. Every t('…') key used in code exists.
const used = new Set(files.filter((f) => /\.tsx?$/.test(f)).flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)].map((m) => m[1])));
check('Every literal i18n key used in code exists', [...used].filter((k) => !ar.has(k)).map((k) => `unknown key: ${k}`));

// 6. Platform name is not hardcoded anywhere except config/brand.ts and index.html <title>.
check('Brand name only in config', files
  .filter((f) => /\.(tsx?|json)$/.test(f) && !f.endsWith(path.join('config', 'brand.ts')))
  .filter((f) => /مسار|Masar/.test(fs.readFileSync(f, 'utf8')))
  .map((f) => f));

// 7. No network or storage APIs and no backend SDKs in app code (1C rule: preview only, no real services).
const netRe = /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|from\s+['"]@?supabase/;
check('No network/storage APIs or backend SDKs in src (simulation stays in memory)', files
  .filter((f) => /\.tsx?$/.test(f))
  .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
  .filter(([, , l]) => !/^\s*(\/\/|\*|\/\*)/.test(l) && netRe.test(l))
  .map(([f, n, l]) => `${f}:${n}: ${l.trim()}`));

// 8. 1D (A-1): the student data contracts are read-only — no write methods.
const repoSrc = fs.readFileSync('src/services/data/repositories.ts', 'utf8');
check('1D: student data contracts have no write methods', [...repoSrc.matchAll(/\b(create|update|delete|remove|save|add|insert|upsert|set)[A-Z]?\w*\s*\(/g)].map((m) => `repositories.ts: ${m[0]}`));

// 9. 1D: no dynamic code execution or raw HTML injection in app code.
const evalRe = /\beval\s*\(|new\s+Function\s*\(|dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\(/;
check('1D: no eval, new Function or raw HTML injection in src', files
  .filter((f) => /\.tsx?$/.test(f))
  .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
  .filter(([, , l]) => !/^\s*(\/\/|\*|\/\*)/.test(l) && evalRe.test(l))
  .map(([f, n, l]) => `${f}:${n}: ${l.trim()}`));

// 10. 1D: sample data (mock/) is imported only by the data gate and the mock layer itself.
check('1D: mock data imported only inside services/data', files
  .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('src/services/data/'))
  .filter((f) => /from\s+['"][^'"]*\/mock\//.test(fs.readFileSync(f, 'utf8'))));

// 11. 1D (D-28): temporary file URLs are created only by the local-file session.
check('1D: URL.createObjectURL only in features/app/files/', files
  .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('src/features/app/files/'))
  .filter((f) => /createObjectURL|revokeObjectURL|FileReader/.test(fs.readFileSync(f, 'utf8'))));

// 12. 1D (D-28): no upload paths — no FormData, no postMessage to other windows, no form actions.
check('1D: no FormData, postMessage or form action in src', files
  .filter((f) => /\.tsx?$/.test(f))
  .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
  .filter(([f, , l]) => /\bFormData\b|\.postMessage\s*\(|<form[^>]*\baction=/.test(l) && !(f.startsWith('src/features/app/files/session.ts') && /postMessage\(1\)/.test(l)))
  .map(([f, n, l]) => `${f}:${n}: ${l.trim()}`));

// 13. 1D (AT-F12): no "upload" wording in the student app texts.
{
  const ar = JSON.parse(fs.readFileSync('src/i18n/ar.json', 'utf8')).student;
  const en = JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8')).student;
  const hits = [];
  const walk = (o, p, re) => Object.entries(o).forEach(([k, v]) => (typeof v === 'string' ? re.test(v) && hits.push(`${p}.${k}: ${v}`) : walk(v, `${p}.${k}`, re)));
  walk(ar, 'ar.student', /رفع|يرفع|ارفع|تحميل إلى/);
  walk(en, 'en.student', /upload/i);
  check('1D: no upload wording in student.* texts', hits);
}

// 14. 1D (D-30): no absolute http(s) URLs or CDN names in the student app code.
check('1D: no CDN or absolute URLs in the student app code', files
  .filter((f) => /\.tsx?$/.test(f) && (f.startsWith('src/features/app/') || f.startsWith('src/services/data/')))
  .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
  .filter(([, , l]) => /https?:\/\/|cdnjs|jsdelivr|unpkg|cdn\./i.test(l))
  .map(([f, n, l]) => `${f}:${n}: ${l.trim()}`));

// 15. 1E (§5.3): the admin dashboard never reads academic data — no import of the student data layer or the student app.
check('1E: admin code does not import the academic data layer or student pages', files
  .filter((f) => /\.tsx?$/.test(f) && f.startsWith('src/features/admin/'))
  .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
  .filter(([, , l]) => /from\s+['"][^'"]*(services\/data|features\/app)/.test(l))
  .map(([f, n, l]) => `${f}:${n}: ${l.trim()}`));

// 16. 1E: the audit log is append-only — the only write to it is `[...s.audit, …]`.
{
  const src = fs.readFileSync('src/features/admin/model.ts', 'utf8');
  const writes = [...src.matchAll(/\.audit\s*=\s*([^;]+);/g)].map((m) => m[1]);
  check('1E: audit log is append-only in the admin model', writes.filter((w) => !/^\[\.\.\.s\.audit,/.test(w.trim())).map((w) => `model.ts: audit = ${w.slice(0, 60)}`));
}

let failed = 0;
for (const r of results) {
  const ok = r.failures.length === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${r.name}${ok ? '' : `\n      ${r.failures.slice(0, 15).join('\n      ')}`}`);
}
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/static-checks.json', JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
