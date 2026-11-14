// Phase 6A — unit tests of the library rules (product/student/library/model.ts): approved types
// (Q-38), what is shown inside the site (Q-40), names (unique, kept extension, forbidden
// characters), the folder tree (path, sub-tree, 8 levels, where a folder may move), the upload
// check before sending (type, 50 MB, 2 GB left, Q-35), stale uploads and sizes in text.
//   node tests/product/unit-library.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(spec, ctx, next) {
    if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]sx?$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
      const url = new URL(`${spec}.ts`, ctx.parentURL);
      if (fs.existsSync(fileURLToPath(url))) return next(url.href, ctx);
    }
    return next(spec, ctx);
  },
});
const m = await import('../../product/student/library/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

const fo = (id, parentId = null, name = id) => ({ id, parentId, name, createdAt: '2026-11-14T00:00:00Z', updatedAt: '2026-11-14T00:00:00Z' });
const fi = (id, folderId = null, o = {}) => ({ id, folderId, name: `${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 100, storagePath: `u/${id}`, status: 'ready', createdAt: '2026-11-14T00:00:00Z', updatedAt: '2026-11-14T00:00:00Z', ...o });

test('Q-38 types: approved extensions map to their stored type (case-insensitive); programs and unknown types are refused', () => {
  assert.deepEqual(m.typeOf('Lecture 1.PDF'), { mime: 'application/pdf', kind: 'pdf' });
  assert.deepEqual(m.typeOf('a.docx'), { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'doc' });
  assert.deepEqual(m.typeOf('rec.m4a'), { mime: 'audio/mp4', kind: 'audio' });
  assert.deepEqual(m.typeOf('notes.md'), { mime: 'text/markdown', kind: 'text' });
  assert.deepEqual(m.typeOf('IMG_1.HEIC'), { mime: 'image/heic', kind: 'image' });
  for (const bad of ['setup.exe', 'x.bat', 'x.sh', 'x.js', 'x.html', 'x.zip', 'noext', 'x.pdf.exe', '.pdf ']) assert.equal(m.typeOf(bad), bad === '.pdf ' ? m.typeOf('.pdf') : null, bad);
  assert.ok(m.ACCEPT.includes('.pdf') && !m.ACCEPT.includes('.exe'));
});
test('Q-40 preview: PDF, images (not HEIC), audio, video and text inside the site; Office files are downloaded', () => {
  assert.equal(m.previewOf('application/pdf'), 'pdf');
  assert.equal(m.previewOf('image/png'), 'image');
  assert.equal(m.previewOf('image/heic'), null);
  assert.equal(m.previewOf('audio/mpeg'), 'audio');
  assert.equal(m.previewOf('video/mp4'), 'video');
  assert.equal(m.previewOf('text/plain'), 'text');
  assert.equal(m.previewOf('application/vnd.openxmlformats-officedocument.presentationml.presentation'), null);
  assert.equal(m.kindOf('application/vnd.ms-excel'), 'sheet');
});
test('names: required, length, no slash or control characters; rename keeps the extension; unique names get (2), (3)…', () => {
  assert.equal(m.nameError('  ', 'folder'), 'required');
  assert.equal(m.nameError('a/b', 'folder'), 'chars');
  assert.equal(m.nameError('a\\b', 'file'), 'chars');
  assert.equal(m.nameError('x'.repeat(121), 'folder'), 'tooLong');
  assert.equal(m.nameError('x'.repeat(121), 'file'), undefined);
  assert.equal(m.nameError('الدوائر', 'folder'), undefined);
  assert.equal(m.renameKeepingExt('Lecture.pdf', 'المحاضرة الأولى'), 'المحاضرة الأولى.pdf');
  assert.equal(m.renameKeepingExt('Lecture.pdf', 'x.PDF'), 'x.PDF');
  assert.equal(m.renameKeepingExt('notes', 'new'), 'new');
  assert.equal(m.uniqueName('a.pdf', []), 'a.pdf');
  assert.equal(m.uniqueName('a.pdf', ['A.PDF']), 'a (2).pdf');
  assert.equal(m.uniqueName('a.pdf', ['a.pdf', 'a (2).pdf']), 'a (3).pdf');
  assert.equal(m.uniqueName('folder', ['folder']), 'folder (2)');
  const long = `${'x'.repeat(198)}.pdf`;
  const first = m.uniqueName(long, []);
  assert.ok(first.length === 200 && first.endsWith('.pdf'), 'a long name is cut but keeps its extension');
  const u = m.uniqueName(long, [first]);
  assert.ok(u.length <= 200 && u.endsWith(' (2).pdf'), u);
});
test('folder tree: path from the top, sub-tree, height, depth, files under a folder', () => {
  const fs_ = [fo('a'), fo('b', 'a'), fo('c', 'b'), fo('d', 'a'), fo('e')];
  assert.deepEqual(m.pathOf(fs_, 'c').map((f) => f.id), ['a', 'b', 'c']);
  assert.deepEqual(m.pathOf(fs_, null), []);
  assert.deepEqual([...m.subtreeOf(fs_, 'a')].sort(), ['a', 'b', 'c', 'd']);
  assert.equal(m.heightOf(fs_, 'a'), 3);
  assert.equal(m.depthOf(fs_, 'c'), 3);
  assert.deepEqual(m.filesUnder([fi('1', 'c'), fi('2', 'a'), fi('3', 'e'), fi('4')], fs_, 'a').map((f) => f.id), ['1', '2']);
  assert.deepEqual(m.childFolders(fs_, null).map((f) => f.id), ['a', 'e']);
  assert.deepEqual(m.treeOrder(fs_).map((x) => `${x.folder.id}${x.level}`), ['a1', 'b2', 'c3', 'd2', 'e1']);
  // a loop in bad data does not hang
  assert.ok(m.pathOf([fo('x', 'y'), fo('y', 'x')], 'x').length <= 2);
});
test('8 levels: a new folder only up to the 8th level; a folder never moves inside itself, its sub-folders, or past 8 levels', () => {
  const chain = [fo('l1')]; for (let i = 2; i <= 8; i += 1) chain.push(fo(`l${i}`, `l${i - 1}`));
  assert.equal(m.canAddFolder(chain, 'l7'), true);
  assert.equal(m.canAddFolder(chain, 'l8'), false);
  const fs_ = [fo('a'), fo('b', 'a'), fo('c', 'b'), fo('x'), fo('y', 'x')];
  assert.deepEqual(m.moveTargets(fs_, 'b').sort((p, q) => String(p).localeCompare(String(q))), [null, 'x', 'y'].sort((p, q) => String(p).localeCompare(String(q))), 'not a (already there), not b or c');
  assert.deepEqual(m.moveTargets(fs_, 'x'), ['a', 'b', 'c'], 'at the top already: no "top" target');
  const deep = [...chain, fo('m'), fo('n', 'm')];
  // n (height 1) may go anywhere up to l7; m (height 2) up to l6
  assert.ok(m.moveTargets(deep, 'n').includes('l7') && !m.moveTargets(deep, 'n').includes('l8'));
  assert.ok(m.moveTargets(deep, 'm').includes('l6') && !m.moveTargets(deep, 'm').includes('l7'));
});
test('Q-35 upload check: type, 50 MB per file, the 2 GB left counting earlier files of the batch, names made unique', () => {
  const MB = 1024 * 1024;
  const plan = m.planUploads([
    { name: 'a.pdf', size: 10 * MB }, { name: 'a.pdf', size: 1 }, { name: 'v.exe', size: 1 }, { name: 'big.mp4', size: 50 * MB + 1 }, { name: 'edge.mp4', size: 50 * MB },
  ], ['A.pdf'], 0);
  assert.deepEqual(plan[0], { name: 'a (2).pdf', mime: 'application/pdf', size: 10 * MB });
  assert.deepEqual(plan[1], { name: 'a (3).pdf', mime: 'application/pdf', size: 1 });
  assert.deepEqual(plan[2], { error: 'type' });
  assert.deepEqual(plan[3], { error: 'size' });
  assert.equal(plan[4].name, 'edge.mp4');
  const full = m.planUploads([{ name: 'x.pdf', size: 30 * MB }, { name: 'y.pdf', size: 30 * MB }], [], m.QUOTA_BYTES - 40 * MB);
  assert.equal(full[0].name, 'x.pdf');
  assert.deepEqual(full[1], { error: 'quota' }, 'the second no longer fits once the first is counted');
  assert.equal(m.MAX_FILE_BYTES, 52428800);
  assert.equal(m.QUOTA_BYTES, 2147483648);
});
test('space used, stale uploads (over an hour), sizes in text', () => {
  assert.equal(m.usedBytes([fi('1', null, { sizeBytes: 5 }), fi('2', null, { sizeBytes: 7, status: 'uploading' })]), 12);
  const now = new Date('2026-11-14T12:00:00Z');
  const stale = m.staleUploads([fi('old', null, { status: 'uploading', createdAt: '2026-11-14T10:59:00Z' }), fi('new', null, { status: 'uploading', createdAt: '2026-11-14T11:30:00Z' }), fi('done', null, { createdAt: '2026-11-01T00:00:00Z' })], now);
  assert.deepEqual(stale.map((f) => f.id), ['old']);
  assert.equal(m.formatBytes(512, 'en'), '512 byte');
  assert.equal(m.formatBytes(1536, 'en'), '1.5 kB');
  assert.equal(m.formatBytes(52428800, 'en'), '50 MB');
  assert.equal(m.formatBytes(2147483648, 'en'), '2 GB');
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} library unit tests passed`);
process.exit(failed ? 1 : 0);
