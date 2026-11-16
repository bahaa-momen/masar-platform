// Q-1 (a), Phase 3A: splits src/i18n/{ar,en}.json (the only files people edit) into the parts the
// real product loads separately: `core` (public site, sign-in, account, shared components),
// `student` (the student app) and `admin` (the dashboard). Output: product/i18n/gen/<lang>.<area>.json.
// Usage: node scripts/i18n-split.mjs          → writes the files
//        node scripts/i18n-split.mjs --check  → exits 1 if the committed files are out of date (P-18)
import fs from 'node:fs';
import path from 'node:path';

/** Top-level key → area; `product.<sub>` follows the same rule. `admin.roles` stays in core (staff account page). */
const AREA_OF = { student: 'student', admin: 'admin' };
const CORE_EXCEPTIONS = { admin: ['roles'] };
/** `product.<sub>` groups used only inside the student app (Phase 11: kept out of the first load). */
const PRODUCT_AREA = { export: 'student', myData: 'student', offline: 'student', push: 'student' };
export const AREAS = ['core', 'student', 'admin'];
export const LANGS = ['ar', 'en'];
const OUT = 'product/i18n/gen';

function split(dict) {
  const parts = Object.fromEntries(AREAS.map((a) => [a, {}]));
  const put = (area, top, sub, value) => {
    const p = parts[area];
    if (sub === null) { p[top] = value; return; }
    p[top] = p[top] ?? {};
    p[top][sub] = value;
  };
  for (const [top, value] of Object.entries(dict)) {
    if (top === 'product') {
      for (const [sub, v] of Object.entries(value)) put(AREA_OF[sub] ?? PRODUCT_AREA[sub] ?? 'core', 'product', sub, v);
    } else if (AREA_OF[top]) {
      const keep = CORE_EXCEPTIONS[top] ?? [];
      for (const [sub, v] of Object.entries(value)) put(keep.includes(sub) ? 'core' : AREA_OF[top], top, sub, v);
    } else put('core', top, null, value);
  }
  return parts;
}

export function generate() {
  const files = {};
  for (const lang of LANGS) {
    const parts = split(JSON.parse(fs.readFileSync(`src/i18n/${lang}.json`, 'utf8')));
    for (const area of AREAS) files[path.join(OUT, `${lang}.${area}.json`)] = `${JSON.stringify(parts[area])}\n`;
  }
  return files;
}

const files = generate();
if (process.argv.includes('--check')) {
  const stale = Object.entries(files).filter(([f, c]) => !fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== c).map(([f]) => f);
  if (stale.length) { console.log(`out of date: ${stale.join(', ')} — run node scripts/i18n-split.mjs`); process.exit(1); }
  console.log('i18n parts up to date');
} else {
  // Phase 11E: the phone notification texts, flattened, for the push function (it cannot read src/i18n)
  const pushTexts = {};
  for (const lang of ['ar', 'en']) {
    const all = JSON.parse(fs.readFileSync(`src/i18n/${lang}.json`, 'utf8'));
    pushTexts[lang] = Object.fromEntries(Object.entries(all.product.push).flatMap(([kind, v]) => Object.entries(v).map(([k, txt]) => [`${kind}.${k}`, txt])));
  }
  files['supabase/functions/push/texts.json'] = `${JSON.stringify(pushTexts, null, 2)}\n`;
  fs.mkdirSync(OUT, { recursive: true });
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(f, c);
  console.log(`i18n parts written: ${Object.keys(files).map((f) => `${path.basename(f)} ${(Buffer.byteLength(files[f]) / 1000).toFixed(1)} kB`).join(', ')}`);
}
