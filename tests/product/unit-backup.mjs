// Phase 11F — unit tests of the file step of the backup (scripts/backup/files.mjs): the object list and
// the rule that no stored name can write outside the backup folder.
//   node tests/product/unit-backup.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const f = await import('../../scripts/backup/files.mjs');
let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`PASS  ${name}`); };

t('object list: bucket, name (Arabic and spaces kept) and size', () => {
  const list = f.parseObjects('library\tu1/ملف 1.pdf\t120\navatars\tu1/avatar\t9\n\n');
  assert.deepEqual(list, [{ bucket: 'library', name: 'u1/ملف 1.pdf', size: 120 }, { bucket: 'avatars', name: 'u1/avatar', size: 9 }]);
});
t('paths: every file lands under <folder>/files/<bucket>/', () => {
  assert.equal(f.localPath('/b', { bucket: 'library', name: 'u1/a.pdf', size: 1 }), path.resolve('/b/files/library/u1/a.pdf'));
});
t('paths: a name that climbs out of the folder is refused', () => {
  for (const name of ['../x', 'u1/../../x', '/etc/passwd', 'u1//x', '..']) assert.throws(() => f.localPath('/b', { bucket: 'library', name, size: 1 }), /unsafe/, name);
  assert.throws(() => f.localPath('/b', { bucket: '..', name: 'x', size: 1 }), /unsafe/);
});
t('workflow: only by hand, on a schedule or from the run-backup branch; refuses another project; never writes to the database', () => {
  const y = fs.readFileSync('.github/workflows/backup.yml', 'utf8');
  assert.ok(/workflow_dispatch:/.test(y) && /schedule:/.test(y) && /branches: \[run-backup\]/.test(y));
  assert.ok(y.includes('ekoinshudojsqghchgqb') && y.includes('BACKUP_PASSPHRASE') && y.includes('retention-days: 90'));
  for (const s of ['scripts/backup/backup.sh', 'scripts/backup/pack.sh', 'scripts/backup/files.mjs']) {
    const code = fs.readFileSync(s, 'utf8').split('\n').filter((l) => !/^\s*(#|\/\/)/.test(l)).join('\n');
    assert.ok(!/\b(insert into|update |delete from|truncate|drop |alter )/i.test(code) || s.endsWith('files.mjs'), `${s} must only read the database`);
  }
  for (const line of y.split('\n')) assert.ok(!/\b(echo|printf|tee)\b.*\$\{?(BACKUP_PASSPHRASE|SUPABASE_SECRET_KEY|SUPABASE_DB_URL|RESTORE_DB_URL)\b/.test(line), `a secret is printed: ${line.trim()}`);
});
console.log(`${n}/${n} backup unit tests passed`);
