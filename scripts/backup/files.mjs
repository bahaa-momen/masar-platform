// Phase 11F — the files themselves (the database dump holds only their records).
//   SUPABASE_URL=… SUPABASE_SECRET_KEY=… node scripts/backup/files.mjs download <backup folder>
//   SUPABASE_URL=… SUPABASE_SECRET_KEY=… node scripts/backup/files.mjs upload   <backup folder>   (restore, into a NEW project)
// `download` reads objects.tsv (bucket, name, size) written by backup.sh and saves every file under
// <folder>/files/<bucket>/<name>; a file whose size differs from its record fails the backup.
// The secret key is read from the environment and sent only to the project's own storage address.
import fs from 'node:fs';
import path from 'node:path';

export function parseObjects(tsv) {
  return tsv.split('\n').filter(Boolean).map((l) => { const [bucket, name, size] = l.split('\t'); return { bucket, name, size: Number(size) }; });
}
/** Refuses names that would leave the backup folder. */
export function localPath(dir, o) {
  const p = path.resolve(dir, 'files', o.bucket, o.name);
  if (!p.startsWith(path.resolve(dir, 'files') + path.sep) || o.name.split('/').some((s) => s === '..' || s === '')) throw new Error(`unsafe object name: ${o.bucket}/${o.name}`);
  return p;
}
const enc = (name) => name.split('/').map(encodeURIComponent).join('/');

async function main() {
  const [mode, dir] = process.argv.slice(2);
  const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SECRET_KEY || '';
  if (!['download', 'upload'].includes(mode) || !dir) { console.log('usage: files.mjs download|upload <backup folder>'); process.exit(2); }
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) { console.log('SUPABASE_URL is missing or not a Supabase project address'); process.exit(2); }
  if (key.length < 20) { console.log('SUPABASE_SECRET_KEY is missing'); process.exit(2); }
  const headers = { Authorization: `Bearer ${key}`, apikey: key };
  const objects = parseObjects(fs.readFileSync(path.join(dir, 'objects.tsv'), 'utf8'));
  // Upload keeps each file's real type (the buckets only accept their allowed types): restore.sh writes
  // mimes.tsv (bucket, name, type) from the restored storage records.
  const mimes = new Map();
  if (mode === 'upload' && fs.existsSync(path.join(dir, 'mimes.tsv'))) {
    for (const l of fs.readFileSync(path.join(dir, 'mimes.tsv'), 'utf8').split('\n').filter(Boolean)) { const [b, n, t] = l.split('\t'); if (t) mimes.set(`${b}/${n}`, t); }
  }
  let bytes = 0; const failed = [];
  for (const o of objects) {
    const file = localPath(dir, o);
    try {
      if (mode === 'download') {
        const r = await fetch(`${url}/storage/v1/object/${encodeURIComponent(o.bucket)}/${enc(o.name)}`, { headers });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length !== o.size) throw new Error(`size ${buf.length}, record says ${o.size}`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, buf);
        bytes += buf.length;
      } else {
        const buf = fs.readFileSync(file);
        const r = await fetch(`${url}/storage/v1/object/${encodeURIComponent(o.bucket)}/${enc(o.name)}`, { method: 'POST', headers: { ...headers, 'x-upsert': 'true', 'Content-Type': mimes.get(`${o.bucket}/${o.name}`) || 'application/octet-stream' }, body: buf });
        if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error(`HTTP ${r.status} ${t.slice(0, 160)}`); }
        bytes += buf.length;
      }
    } catch (e) { failed.push(`${o.bucket}/${o.name}: ${e.message}`); }
  }
  if (mode === 'download') fs.writeFileSync(path.join(dir, 'files.done'), `${objects.length - failed.length} of ${objects.length}\n`);
  console.log(`${mode}: ${objects.length - failed.length} of ${objects.length} files, ${(bytes / 1048576).toFixed(1)} MB`);
  if (failed.length) { console.log(failed.slice(0, 20).join('\n')); process.exit(1); }
}
if (import.meta.url === `file://${process.argv[1]}`) await main();
