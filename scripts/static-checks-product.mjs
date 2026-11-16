// Phase 2 static checks for the real product (app/, product/) and the database migrations.
// The Phase 1 rules (scripts/static-checks.mjs) keep applying to src/ unchanged.
import fs from 'node:fs';
import path from 'node:path';

const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
const product = [...walk('app'), ...walk('product')].map((f) => f.split(path.sep).join('/'));
const src = walk('src').map((f) => f.split(path.sep).join('/'));
const code = (list) => list.filter((f) => /\.(tsx?|mjs)$/.test(f));
const lines = (list) => list.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]));
const isComment = (l) => /^\s*(\/\/|\*|\/\*)/.test(l);
const results = [];
const check = (name, failures) => results.push({ name, failures });
const fmt = ([f, n, l]) => `${f}:${n}: ${l.trim().slice(0, 140)}`;

// P-1. No raw colours (tokens.css is the only palette).
const colorRe = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
check('P-1 No raw colours in app/ and product/', lines(product.filter((f) => /\.(css|tsx?)$/.test(f)))
  .filter(([, , l]) => !isComment(l) && colorRe.test(l) && !/&#|href=|`#\$\{|'#'|"#/.test(l)).map(fmt));

// P-2. Logical CSS properties only (RTL/LTR).
const physRe = /\b(margin|padding|border)-(left|right)\b|(?<![-\w])(left|right)\s*:|text-align\s*:\s*(left|right)|float\s*:\s*(left|right)|\b(marginLeft|marginRight|paddingLeft|paddingRight|textAlign:\s*'(left|right)')/;
check('P-2 No physical left/right CSS in app/ and product/', lines(product.filter((f) => /\.(css|tsx)$/.test(f))).filter(([, , l]) => physRe.test(l)).map(fmt));

// P-3. No Arabic text in code: every text lives in src/i18n/{ar,en}.json.
check('P-3 No hardcoded Arabic text in app/ and product/', lines(code(product)).filter(([, , l]) => /[؀-ۿ]/.test(l)).map(fmt));

// P-4. The platform name only comes from src/config/brand.ts.
check('P-4 Brand name only in config', product.filter((f) => /مسار|Masar/.test(fs.readFileSync(f, 'utf8'))));

// P-5. Every literal i18n key used anywhere exists in both languages.
const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
const ar = new Set(keys(JSON.parse(fs.readFileSync('src/i18n/ar.json', 'utf8'))));
const en = new Set(keys(JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8'))));
const used = new Set([...code(product), ...code(src)].flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([a-zA-Z0-9_.-]+)'/g)].map((m) => m[1])));
const aliasFile = fs.readFileSync('product/textAliases.ts', 'utf8');
[...aliasFile.matchAll(/'([a-zA-Z0-9_.-]+)'/g)].forEach((m) => used.add(m[1]));
check('P-5 Every literal i18n key (and alias) exists in ar.json and en.json', [...used].filter((k) => !ar.has(k) || !en.has(k)).map((k) => `unknown key: ${k}`));

// P-6. Browser storage: none, except the Supabase session cookie inside product/supabase/client.ts.
// Phase 11 (Q-94 a, approved 2026-11-16): the exception has two parts, each in ONE place — (1) public/sw.js keeps the
// site's own public interface files (rules in P-20); (2) the student's opt-in offline store (Phase 11B). Nothing else.
const storageRe = /localStorage|sessionStorage|indexedDB|document\.cookie/;
// Phase 11B: `indexedDB` may appear in product/offline/store.ts (the device store) and, as a feature test only
// (`typeof indexedDB`), in product/offline/OfflineUi.tsx. localStorage, sessionStorage and cookies stay forbidden everywhere.
{
  const fails = lines(code([...product, ...src])).filter(([f, , l]) => {
    if (isComment(l) || !storageRe.test(l)) return false;
    if (f === 'product/offline/store.ts') return /localStorage|sessionStorage|document\.cookie/.test(l);
    if (f === 'product/offline/OfflineUi.tsx') return l.replace(/typeof indexedDB/g, '').match(storageRe) !== null;
    return true;
  }).map(fmt);
  // the device store is reached only through product/offline/offline.ts, so every read and write obeys the opt-in
  fails.push(...lines(code([...product, ...src])).filter(([f, , l]) => /from\s+['"][^'"]*offline\/store['"]/.test(l) && f !== 'product/offline/offline.ts').map(fmt));
  const offline = fs.existsSync('product/offline/offline.ts') ? fs.readFileSync('product/offline/offline.ts', 'utf8') : '';
  for (const fn of ['keep', 'kept', 'keepAccount', 'queue', 'keepFile', 'keptFile']) {
    const body = offline.split(new RegExp(`export async function ${fn}\\b`))[1]?.split('\nexport ')[0] ?? '';
    if (!/state\.enabled/.test(body)) fails.push(`product/offline/offline.ts: ${fn}() must check that offline work is on for this device`);
  }
  check('P-6 No browser storage in app/, product/, src/ — except the session cookie (product/supabase/client.ts) and the opt-in device store (product/offline/store.ts, reached only through offline.ts)', fails);
}

// P-7. Network: Supabase SDK value imports only in product/supabase/; fetch() only in product/admin/api.ts
// and (Phase 6A, uploads with progress + text preview) product/supabase/storage.ts.
check('P-7a @supabase value imports only in product/supabase/', lines(code([...product, ...src]))
  .filter(([f, , l]) => /from\s+['"]@supabase\//.test(l) && !/^\s*import\s+type\b/.test(l) && !f.startsWith('product/supabase/')).map(fmt));
check('P-7b fetch() only in product/admin/api.ts and product/supabase/storage.ts', lines(code([...product, ...src]))
  .filter(([f, , l]) => !isComment(l) && /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket\(/.test(l) && f !== 'product/admin/api.ts' && f !== 'product/supabase/storage.ts').map(fmt));

// P-8. Secrets never in the repository's code (the secret key lives in Netlify only; Phase 9B: nor an
// Anthropic API key — it lives in the Supabase Edge Function secrets only).
const secretRe = /sb_secret_[A-Za-z0-9]|sk-ant-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.|service_role["']?\s*[:=]\s*["'][A-Za-z0-9]/;
const tracked = [...product, ...src, ...walk('scripts'), ...walk('tests'), ...walk('supabase'), 'netlify.toml', 'next.config.mjs', 'package.json']
  .filter((f) => fs.existsSync(f) && fs.statSync(f).isFile() && /\.(tsx?|mjs|js|json|toml|sql|ya?ml|md|sh)$/.test(f));
check('P-8 No secret keys or service-role tokens in the repository code', lines(tracked).filter(([, , l]) => secretRe.test(l)).map(([f, n]) => `${f}:${n}`));

// P-9. The secret key is read only by server code; client code never imports server modules.
check('P-9a SUPABASE_SECRET_KEY read only in product/supabase/server.ts', lines(code([...product, ...src]))
  .filter(([f, , l]) => /SUPABASE_SECRET_KEY/.test(l) && !isComment(l) && f !== 'product/supabase/server.ts').map(fmt));
const serverOnly = (f) => f.startsWith('app/api/') || f.startsWith('product/server/') || f === 'product/supabase/server.ts';
check('P-9b Server modules imported only by server code', lines(code([...product, ...src]))
  .filter(([f, , l]) => /from\s+['"][^'"]*(product\/server\/|supabase\/server)['"]/.test(l) && !serverOnly(f)).map(fmt));
check('P-9c Server modules start with import \'server-only\'', ['product/supabase/server.ts', ...product.filter((f) => f.startsWith('product/server/'))]
  .filter((f) => !/^import 'server-only';/m.test(fs.readFileSync(f, 'utf8'))));

// P-10. No dynamic code execution or raw HTML injection.
check('P-10 No eval, new Function or raw HTML injection', lines(code(product))
  .filter(([, , l]) => !isComment(l) && /\beval\s*\(|new\s+Function\s*\(|dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\(/.test(l)).map(fmt));

// P-11. §5.3: product admin code never imports the academic data layer or the student app.
check('P-11 product/admin does not import academic data or student pages', lines(code(product.filter((f) => f.startsWith('product/admin/'))))
  .filter(([, , l]) => /from\s+['"][^'"]*(services\/data|features\/app|product\/student)/.test(l)).map(fmt));

// P-12. Every table created by a migration has row-level security enabled.
const sql = walk('supabase/migrations').filter((f) => f.endsWith('.sql')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const tables = [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(public\.\w+)/gi)].map((m) => m[1].toLowerCase());
check('P-12 Every public table has RLS enabled', tables.filter((t) => !new RegExp(`alter\\s+table\\s+${t.replace('.', '\\.')}\\s+enable\\s+row\\s+level\\s+security`, 'i').test(sql)));

// P-13. D-09: every admin function checks staff + AAL2 + permission (private.require), as its first step.
const adminFns = [...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(admin_\w+)\s*\([\s\S]*?\$\$([\s\S]*?)\$\$/gi)];
check('P-13 Every public.admin_* function calls private.require (staff + AAL2 + key)', adminFns.filter((m) => !/private\.require\(/.test(m[2])).map((m) => m[1]));

// P-14. Only approved routes exist under app/ (no stray pages or API routes).
const allowed = new Set(['app/layout.tsx', 'app/page.tsx', 'app/manifest.ts', /* 11A: the app manifest, built on the server */ 'app/auth/callback/page.tsx', 'app/api/admin/students/route.ts', 'app/api/admin/staff/route.ts', 'app/api/admin/staff/[id]/mfa-reset/route.ts', 'app/api/admin/deletions/[id]/route.ts' /* 11D: the approved final deletion */]);
check('P-14 Only the approved Next.js routes exist', walk('app').map((f) => f.split(path.sep).join('/')).filter((f) => !allowed.has(f)));

// P-15. P2-2: the product never loads the preview's sample data, simulation panels or local-file viewers.
check('P-15 product/ does not import sample data, simulation or preview-only modules', lines(code(product))
  .filter(([, , l]) => /from\s+['"][^'"]*(services\/data|mockAuth|SimulationPanel|StudentSimPanel|features\/app\/files|features\/app\/pages\/(Mine|Home|Library|Courses|Lectures|Calendar|Tasks|Exams|Timetable|Performance|index)|features\/app\/StudentApp|admin\/seed|src\/preview\/(Gallery|Sections|main|PreviewApp))['"]/.test(l)).map(fmt));

// P-16. Every audit action and target kind written by the database or the API routes has a label in both languages.
const auditSrc = [sql, ...code(product.filter((f) => f.startsWith('app/api/') || f.startsWith('product/server/'))).map((f) => fs.readFileSync(f, 'utf8'))].join('\n');
const auditActions = new Set([...auditSrc.matchAll(/'((?:account|owner|student|staff|sub|settings|library|announcement|tip|verse|contact|ticket|feedback|access)\.[a-z_]+)'/g)].map((m) => m[1]).filter((a) => !['settings.manage', 'staff.manage', 'library.manage', 'contact.manage', 'contact.own', 'feedback.view', 'feedback.manage', 'access.exceptional'].includes(a)));
const auditKinds = new Set([...sql.matchAll(/private\.audit\([^,]+,[^,]+,\s*'([a-z_]+)'/g)].map((m) => m[1]));
check('P-16 Audit actions and kinds have labels (ar + en)', [
  ...[...auditActions].filter((a) => !ar.has(`admin.audit.actions.${a}`) || !en.has(`admin.audit.actions.${a}`)).map((a) => `action ${a}`),
  ...[...auditKinds].filter((k) => !ar.has(`admin.audit.kinds.${k}`) || !en.has(`admin.audit.kinds.${k}`)).map((k) => `kind ${k}`),
]);

// P-17. Phase 3A: every academic table (a public table with an `owner` column) follows exactly the
// fixed pattern — read: owner + can_read_content; insert/update/delete: owner + can_write_content —
// and no policy on it mentions staff (§34). The database catalog test checks the same at runtime.
{
  const academic = [...sql.matchAll(/create\s+table\s+(public\.\w+)\s*\(([\s\S]*?)\n\);/gi)]
    .filter((m) => /^\s*owner\s+uuid\b/m.test(m[2])).map((m) => m[1].toLowerCase());
  const fails = [];
  if (!academic.length) fails.push('no academic table found (expected at least public.courses)');
  for (const tbl of academic) {
    const pols = [...sql.matchAll(new RegExp(`create\\s+policy\\s+\\w+\\s+on\\s+${tbl.replace('.', '\\.')}\\s+for\\s+(\\w+)\\s+to\\s+(\\w+)([\\s\\S]*?);`, 'gi'))]
      .map((m) => ({ cmd: m[1].toLowerCase(), role: m[2].toLowerCase(), body: m[3].replace(/\s+/g, ' ') }));
    for (const cmd of ['select', 'insert', 'update', 'delete']) {
      const p = pols.filter((x) => x.cmd === cmd);
      if (p.length !== 1) { fails.push(`${tbl}: ${p.length} ${cmd} policies (expected exactly 1)`); continue; }
      const gate = cmd === 'select' ? 'private.can_read_content()' : 'private.can_write_content()';
      const parts = cmd === 'update' ? ['using', 'with check'] : [cmd === 'insert' ? 'with check' : 'using'];
      for (const part of parts) {
        const m = p[0].body.match(new RegExp(`${part} \\(([^;]*?)\\)(?: with check|$)`, 'i'));
        if (!m || !m[1].includes('owner = auth.uid()') || !m[1].includes(gate)) fails.push(`${tbl}: ${cmd} ${part} is not "owner = auth.uid() and ${gate}"`);
      }
      if (p[0].role !== 'authenticated') fails.push(`${tbl}: ${cmd} policy is for ${p[0].role}`);
    }
    if (pols.some((x) => /has_perm|is_staff|staff_members|perms_of/.test(x.body))) fails.push(`${tbl}: a policy mentions staff`);
    if (pols.some((x) => !['select', 'insert', 'update', 'delete'].includes(x.cmd))) fails.push(`${tbl}: a "for all" policy`);
  }
  check(`P-17 Academic tables use exactly the owner + content-gate policies, no staff policy (${academic.length} tables)`, fails);
}

// P-18. Q-1 (a): the text parts the product loads (product/i18n/gen) match src/i18n/{ar,en}.json.
{
  const { execFileSync } = await import('node:child_process');
  let out = '';
  try { execFileSync(process.execPath, ['scripts/i18n-split.mjs', '--check'], { encoding: 'utf8' }); } catch (e) { out = String(e.stdout || e.message).trim(); }
  check('P-18 Generated text parts are up to date (node scripts/i18n-split.mjs)', out ? [out] : []);
}

// P-19. Q-1 (a): the product never bundles the full dictionaries — only product/i18n/store.ts loads texts
// (app/layout.tsx is server-only: it reads two strings for <head> and ships nothing to the browser).
check('P-19 Product client code never imports the full dictionaries or the preview store', lines(code([...product, ...src]))
  .filter(([f, , l]) => /from\s+['"][^'"]*(i18n\/(ar|en)\.json|i18n\/bundled)['"]|import\(\s*['"][^'"]*i18n\/(ar|en)\.json/.test(l)
    && f !== 'app/layout.tsx' && f !== 'app/manifest.ts' && !f.startsWith('src/preview/') && f !== 'src/i18n/bundled.ts').map(fmt));

// P-20. Phase 11A (Q-94 a, part 1): the service worker keeps public interface files only.
{
  const fails = [];
  const sw = fs.existsSync('public/sw.js') ? fs.readFileSync('public/sw.js', 'utf8') : '';
  if (!sw) fails.push('public/sw.js is missing');
  const swCode = sw.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  if (/supabase|indexedDB|localStorage|sessionStorage|document\.cookie|importScripts|credentials/i.test(swCode)) fails.push('public/sw.js mentions Supabase, another store, credentials or importScripts');
  if (!/method !== 'GET' \|\| url\.origin !== origin\) return null/.test(swCode)) fails.push('public/sw.js must refuse non-GET and other origins first');
  for (const p of ["'/api/'", "'/auth/'", "'/preview/'"]) if (!swCode.includes(`p.startsWith(${p})`)) fails.push(`public/sw.js must leave ${p} to the network`);
  if ((swCode.match(/respondWith\(/g) || []).length !== 2) fails.push('public/sw.js answers exactly two kinds of request (the page and build files)');
  // only product/pwa/pwa.ts registers a worker or reads the Cache Storage API
  fails.push(...lines(code([...product, ...src])).filter(([f, , l]) => !isComment(l) && /serviceWorker\.register|\bcaches\.(open|match|keys|delete)/.test(l) && f !== 'product/pwa/pwa.ts').map(fmt));
  const { execFileSync } = await import('node:child_process');
  try { execFileSync(process.execPath, ['scripts/pwa-build.mjs', '--check'], { encoding: 'utf8' }); } catch (e) { fails.push(String(e.stdout || e.message).trim()); }
  check('P-20 The service worker keeps public interface files only; one place registers it; icons and colours are up to date', fails);
}

let failed = 0;
for (const r of results) {
  const ok = r.failures.length === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${r.name}${ok ? '' : `\n      ${r.failures.slice(0, 15).join('\n      ')}`}`);
}
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/static-checks-product.json', JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed}/${results.length} product checks passed`);
process.exit(failed ? 1 : 0);
