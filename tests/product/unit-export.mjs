// Phase 11C — unit tests of the export formats (product/export/format.ts): CSV rules, safe and unique
// names, parts of 300 MB, and a ZIP that a real unzip tool opens (checked with Python's zipfile).
//   node tests/product/unit-export.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const f = await import('../../product/export/format.ts');
let n = 0;
const t = async (name, fn) => { await fn(); n += 1; console.log(`PASS  ${name}`); };

await t('csv: plain values, empty for null, JSON for objects and lists', () => {
  assert.equal(f.csvCell('نص'), 'نص');
  assert.equal(f.csvCell(null), '');
  assert.equal(f.csvCell(undefined), '');
  assert.equal(f.csvCell(12.5), '12.5');
  assert.equal(f.csvCell(false), 'false');
  assert.equal(f.csvCell({ a: 1 }), '"{""a"":1}"');
  assert.equal(f.csvCell(['x', 'y']), '"[""x"",""y""]"');
});
await t('csv: commas, quotes and line breaks are quoted', () => {
  assert.equal(f.csvCell('a,b'), '"a,b"');
  assert.equal(f.csvCell('قال "نعم"'), '"قال ""نعم"""');
  assert.equal(f.csvCell('سطر\nثانٍ'), '"سطر\nثانٍ"');
});
await t('csv: a text that a spreadsheet would run as a formula is neutralised; numbers are not touched', () => {
  assert.equal(f.csvCell('=1+1'), "'=1+1");
  assert.equal(f.csvCell('+962790000000'), "'+962790000000");
  assert.equal(f.csvCell('-5 درجات'), "'-5 درجات");
  assert.equal(f.csvCell('@name'), "'@name");
  assert.equal(f.csvCell(-5), '-5');
  assert.equal(f.csvCell('=HYPERLINK("x","y")'), '"\'=HYPERLINK(""x"",""y"")"');
});
await t('csv: a byte-order mark, a header, CRLF lines, and columns from every row', () => {
  const csv = f.toCsv([{ id: 1, name: 'أ' }, { id: 2, note: 'x' }]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.equal(csv.slice(1), 'id,name,note\r\n1,أ,\r\n2,,x\r\n');
  assert.equal(f.toCsv([], ['id', 'name']).slice(1), 'id,name\r\n');
});
await t('names: separators and control characters are replaced; never empty, never hidden, never too long', () => {
  assert.equal(f.safeName('ملخص/الفصل: 1?.pdf'), 'ملخص_الفصل_ 1_.pdf');
  for (const bad of ['..\\..\\etc', '../../etc/passwd', '..']) { const out = f.safeName(bad); assert.ok(!/[\\/]/.test(out) && !out.startsWith('.') && out !== '', bad); } // no path escape survives
  assert.equal(f.safeName('   '), 'file');
  assert.equal(f.safeName('', 'folder'), 'folder');
  assert.ok(!f.safeName('.hidden').startsWith('.'));
  assert.equal(f.safeName('name. . '), 'name');
  assert.ok(f.safeName('x'.repeat(400)).length <= 150);
});
await t('names: the same path twice gets a number, ignoring letter case', () => {
  assert.deepEqual(f.uniquePaths(['a.pdf', 'A.pdf', 'a.pdf', 'd/a.pdf', 'noext', 'noext']), ['a.pdf', 'A (2).pdf', 'a (3).pdf', 'd/a.pdf', 'noext', 'noext (2)']);
});
await t('paths: files sit under their folders; a looping or missing folder ends at the top', () => {
  const folders = [{ id: 'a', parentId: null, name: 'الفيزياء' }, { id: 'b', parentId: 'a', name: 'محاضرات' }, { id: 'x', parentId: 'y', name: 'X' }, { id: 'y', parentId: 'x', name: 'Y' }];
  const files = [
    { id: '1', folderId: 'b', name: 'م1.pdf', size: 1, storagePath: 'u/1' },
    { id: '2', folderId: null, name: 'جدول.png', size: 1, storagePath: 'u/2' },
    { id: '3', folderId: 'gone', name: 'x.pdf', size: 1, storagePath: 'u/3' },
    { id: '4', folderId: 'x', name: 'loop.pdf', size: 1, storagePath: 'u/4' },
    { id: '5', folderId: 'b', name: 'م1.pdf', size: 1, storagePath: 'u/5' },
  ];
  assert.deepEqual(f.filePaths(files, folders), ['الفيزياء/محاضرات/م1.pdf', 'جدول.png', 'x.pdf', 'Y/X/loop.pdf', 'الفيزياء/محاضرات/م1 (2).pdf']);
});
await t('parts: at most 300 MB each, order kept, a larger file alone', () => {
  const MB = 1024 * 1024;
  assert.equal(f.PART_LIMIT, 300 * MB);
  const sizes = [200, 90, 20, 50, 50, 50, 50, 50, 50, 10].map((s, i) => ({ id: i, size: s * MB }));
  const parts = f.splitParts(sizes);
  assert.deepEqual(parts.map((p) => p.map((x) => x.id)), [[0, 1], [2, 3, 4, 5, 6, 7], [8, 9]]);
  assert.ok(parts.every((p) => p.reduce((s, x) => s + x.size, 0) <= f.PART_LIMIT));
  assert.deepEqual(f.splitParts([{ size: 5 }, { size: 20 }, { size: 5 }], 10).map((p) => p.length), [1, 1, 1]);
  assert.deepEqual(f.splitParts([]), []);
});
await t('crc32: the standard check value, and the same in chunks', () => {
  const enc = new TextEncoder();
  assert.equal(f.crc32(enc.encode('123456789')), 0xcbf43926);
  assert.equal(f.crc32(enc.encode('6789'), f.crc32(enc.encode('12345'))), 0xcbf43926);
  assert.equal(f.crc32(new Uint8Array(0)), 0);
});
await t('zip: a real unzip tool opens it, with Arabic names, folders, an empty file and exact bytes', async () => {
  const big = new Uint8Array(5 * 1024 * 1024 + 123);
  for (let i = 0; i < big.length; i += 1) big[i] = (i * 31 + 7) & 0xff;
  const entries = [
    { path: 'data.json', data: JSON.stringify({ مرحبا: 'عالم' }) },
    { path: 'csv/المهام.csv', data: f.toCsv([{ id: 1, title: 'واجب' }]) },
    { path: 'الملفات/الفيزياء/م1.bin', data: new Blob([big]) },
    { path: 'empty.txt', data: '' },
  ];
  const zip = await f.makeZip(entries, new Date(2026, 10, 16, 5, 30, 0));
  assert.equal(zip.type, 'application/zip');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-'));
  const file = path.join(dir, 'x.zip');
  fs.writeFileSync(file, Buffer.from(await zip.arrayBuffer()));
  const py = `
import zipfile, json, sys, hashlib
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
out = {i.filename: [i.file_size, hashlib.sha256(z.read(i)).hexdigest(), list(i.date_time)] for i in z.infolist()}
print(json.dumps(out, ensure_ascii=False))`;
  const out = JSON.parse(execFileSync('python3', ['-I', '-c', py, file], { encoding: 'utf8' }));
  const { createHash } = await import('node:crypto');
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  assert.deepEqual(Object.keys(out), entries.map((e) => e.path));
  assert.deepEqual(out['الملفات/الفيزياء/م1.bin'].slice(0, 2), [big.length, sha(big)]);
  assert.equal(out['data.json'][1], sha(Buffer.from(entries[0].data)));
  assert.equal(out['empty.txt'][0], 0);
  assert.deepEqual(out['data.json'][2], [2026, 11, 16, 5, 30, 0]);
  fs.rmSync(dir, { recursive: true });
});
await t('zip: no entries is still a valid (empty) archive', async () => {
  const zip = await f.makeZip([]);
  assert.equal(zip.size, 22);
});
await t('file names carry the day in the browser time zone', () => {
  assert.equal(f.dayStamp(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});
console.log(`${n}/${n} export unit tests passed`);
