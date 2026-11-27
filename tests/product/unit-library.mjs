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
const sh = await import('../../product/library/shared.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

const fo = (id, parentId = null, name = id) => ({ id, parentId, name, createdAt: '2026-11-14T00:00:00Z', updatedAt: '2026-11-14T00:00:00Z' });
const fi = (id, folderId = null, o = {}) => ({ id, folderId, name: `${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 100, storagePath: `u/${id}`, status: 'ready', createdAt: '2026-11-14T00:00:00Z', updatedAt: '2026-11-14T00:00:00Z', tags: [], isFavorite: false, ...o });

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

// ------------------------------------------------------------------ Phase 6B
const data = () => {
  const courses = [
    { id: 'c1', name: 'الدوائر الكهربائية', code: 'EE201', instructors: ['د. حازم'], specializationId: 's1' },
    { id: 'c2', name: 'Calculus', code: 'MATH101', instructors: [], specializationId: null },
  ];
  const lectures = [{ id: 'l1', courseId: 'c1', title: 'قانون أوم', startsAt: '2026-11-02T08:00:00Z' }, { id: 'l0', courseId: 'c1', title: 'مقدمة', startsAt: '2026-10-26T08:00:00Z' }];
  const tasks = [{ id: 't1', courseId: 'c2', title: 'Homework 3' }];
  const exams = [{ id: 'x1', courseId: 'c1', title: 'Midterm' }];
  const files = [
    fi('a', null, { name: 'ملخص.pdf', tags: ['امتحان'], isFavorite: true, createdAt: '2026-11-03T00:00:00Z', sizeBytes: 10 }),
    fi('b', 'f1', { name: 'board.png', mimeType: 'image/png', tags: [], isFavorite: false, createdAt: '2026-11-01T00:00:00Z', sizeBytes: 30 }),
    fi('c', null, { name: 'hw.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', tags: ['واجب', 'امتحان'], isFavorite: false, createdAt: '2026-11-02T00:00:00Z', sizeBytes: 20 }),
    fi('d', null, { name: 'half.pdf', status: 'uploading', tags: [], isFavorite: true }),
  ];
  const fileLinks = [
    { id: 'k1', fileId: 'a', kind: 'lecture', targetId: 'l1' }, { id: 'k2', fileId: 'a', kind: 'course', targetId: 'c1' },
    { id: 'k3', fileId: 'b', kind: 'exam', targetId: 'x1' }, { id: 'k4', fileId: 'c', kind: 'task', targetId: 't1' },
    { id: 'k5', fileId: 'd', kind: 'course', targetId: 'c1' },
  ];
  return { courses, lectures, tasks, exams, files, fileLinks, specializations: [{ id: 's1', name: 'هندسة كهربائية' }], folders: [] };
};
test('6B tags: rules (required, 30 characters, no twice in any case, at most 10); most used first', () => {
  assert.equal(m.tagError(' ', []), 'required');
  assert.equal(m.tagError('x'.repeat(31), []), 'tagLong');
  assert.equal(m.tagError('Exam', ['exam']), 'tagTwice');
  assert.equal(m.tagError('new', ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']), 'tagMany');
  assert.equal(m.tagError('مراجعة', ['امتحان']), undefined);
  assert.deepEqual(m.allTags(data().files), ['امتحان', 'واجب']);
});
test('6B search: name, tag, course name/code, instructor, specialization, linked title; Arabic letter forms folded; filters and sorts; unfinished never shown', () => {
  const d = data();
  const ids = (q) => m.searchFiles(d, { ...m.EMPTY_QUERY, ...q }).map((f) => f.id);
  assert.deepEqual(ids({}), ['a', 'c', 'b'], 'all ready files, newest first');
  assert.deepEqual(ids({ text: 'ملخص' }), ['a']);
  assert.deepEqual(ids({ text: 'EE201' }), ['a', 'b'], 'course code (direct, through lecture or exam)');
  assert.deepEqual(ids({ text: 'حازم' }), ['a', 'b'], 'instructor');
  assert.deepEqual(ids({ text: 'هندسه كهربائيه' }), ['a', 'b'], 'specialization, with ة/ه folded');
  assert.deepEqual(ids({ text: 'قانون اوم' }), ['a'], 'lecture title, with أ/ا folded');
  assert.deepEqual(ids({ text: 'homework' }), ['c'], 'task title, any letter case');
  assert.deepEqual(ids({ text: 'calculus' }), ['c'], 'course through the task');
  assert.deepEqual(ids({ text: 'امتحان' }), ['a', 'c'], 'tag');
  assert.deepEqual(ids({ text: 'zzz' }), []);
  assert.deepEqual(ids({ kind: 'image' }), ['b']);
  assert.deepEqual(ids({ tag: 'واجب' }), ['c']);
  assert.deepEqual(ids({ favorites: true }), ['a'], 'the unfinished favourite is not shown');
  assert.deepEqual(ids({ sort: 'old' }), ['b', 'c', 'a']);
  assert.deepEqual(ids({ sort: 'size' }), ['b', 'c', 'a']);
  assert.equal(m.queryActive(m.EMPTY_QUERY), false);
  assert.equal(m.queryActive({ ...m.EMPTY_QUERY, text: ' x ' }), true);
});
test('6B links: course of a link (direct, lecture, task, exam); files linked to one record', () => {
  const d = data();
  assert.deepEqual(d.fileLinks.map((l) => m.courseOfLink(l, d)), ['c1', 'c1', 'c1', 'c2', 'c1']);
  assert.deepEqual(m.filesLinkedTo(d, 'course', 'c1').map((x) => x.file.id), ['a'], 'ready files only');
  assert.deepEqual(m.filesLinkedTo(d, 'exam', 'x1').map((x) => x.link.id), ['k3']);
  assert.deepEqual(m.unlinkedFiles({ ...d, fileLinks: d.fileLinks.filter((l) => l.fileId !== 'c') }).map((f) => f.id), ['c']);
});
test('Q-37 by course: specialization → course → lecture → files, from links only; no specialization last', () => {
  const g = m.byCourse(data());
  assert.deepEqual(g.map((x) => x.specializationId), ['s1', null]);
  const c1 = g[0].courses[0];
  assert.equal(c1.courseId, 'c1');
  assert.deepEqual(c1.files.map((f) => f.id), ['a'], 'direct course link (the unfinished file is left out)');
  assert.deepEqual(c1.lectures.map((x) => [x.lectureId, x.files.map((f) => f.id)]), [['l1', ['a']]]);
  assert.deepEqual(c1.others.map((f) => f.id), ['b'], 'through the exam');
  assert.deepEqual(g[1].courses.map((c) => [c.courseId, c.others.map((f) => f.id)]), [['c2', ['c']]]);
});
test('Q-41: the upload check uses the limit the owner set', () => {
  const MB = 1024 * 1024;
  assert.deepEqual(m.planUploads([{ name: 'x.pdf', size: 10 * MB }], [], 0, 5 * MB), [{ error: 'quota' }]);
  // 13L: the plan's file limit (10 MB on the free plan), never above the bucket's 50 MB
  assert.deepEqual(m.planUploads([{ name: 'x.pdf', size: 10 * MB + 1 }], [], 0, 200 * MB, 10 * MB), [{ error: 'size' }]);
  assert.equal('name' in m.planUploads([{ name: 'x.pdf', size: 10 * MB }], [], 0, 200 * MB, 10 * MB)[0], true);
  assert.deepEqual(m.planUploads([{ name: 'x.pdf', size: 51 * MB }], [], 0, 2000 * MB, 100 * MB), [{ error: 'size' }]);
  assert.equal(m.planUploads([{ name: 'x.pdf', size: 10 * MB }], [], 0, 20 * MB)[0].name, 'x.pdf');
});

// ---------------------------------------------------------------- Phase 6C: the public library (product/library/shared.ts)
const it = (id, o = {}) => ({ id, title: id, description: '', university: '', specialization: '', courseName: '', courseCode: '', tags: [], author: '',
  fileName: `${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 100, storagePath: `items/${id}`, status: 'published', createdAt: '2026-11-14T00:00:00Z',
  updatedAt: '2026-11-14T00:00:00Z', publishedAt: '2026-11-14T00:00:00Z', ...o });
const BZU = '\u062c\u0627\u0645\u0639\u0629 \u0628\u064a\u0631\u0632\u064a\u062a'; // Birzeit University
const NAJAH = '\u062c\u0627\u0645\u0639\u0629 \u0627\u0644\u0646\u062c\u0627\u062d'; // An-Najah University
const items = [
  it('a', { title: '\u0645\u0644\u062e\u0635 \u0627\u0644\u0625\u062d\u0635\u0627\u0621', university: BZU, specialization: 'CS', courseName: 'Statistics', courseCode: 'STAT 101', tags: ['final'], publishedAt: '2026-11-10T00:00:00Z', sizeBytes: 5 }),
  it('b', { title: 'Calculus guide', university: NAJAH, specialization: 'Math', courseName: 'Calculus', author: 'Dr. Sami', mimeType: 'video/mp4', publishedAt: '2026-11-12T00:00:00Z', sizeBytes: 50 }),
  it('c', { title: 'General tips', publishedAt: '2026-11-11T00:00:00Z' }),
];
test('6C search: title, course code, tag, author — Arabic letter forms unified (hamza, alef)', () => {
  assert.deepEqual(sh.searchPublic(items, { ...sh.EMPTY_PUBLIC_QUERY, text: '\u0627\u062d\u0635\u0627\u0621' }).map((x) => x.id), ['a'], 'alef without hamza finds the word with hamza');
  assert.deepEqual(sh.searchPublic(items, { ...sh.EMPTY_PUBLIC_QUERY, text: 'stat 101' }).map((x) => x.id), ['a']);
  assert.deepEqual(sh.searchPublic(items, { ...sh.EMPTY_PUBLIC_QUERY, text: 'final' }).map((x) => x.id), ['a']);
  assert.deepEqual(sh.searchPublic(items, { ...sh.EMPTY_PUBLIC_QUERY, text: 'sami' }).map((x) => x.id), ['b']);
});
test('Q-47 filters: university → specialization → course, and type; sorted newest first by default', () => {
  assert.deepEqual(sh.searchPublic(items, sh.EMPTY_PUBLIC_QUERY).map((x) => x.id), ['b', 'c', 'a']);
  assert.deepEqual(sh.searchPublic(items, { ...sh.EMPTY_PUBLIC_QUERY, university: BZU }).map((x) => x.id), ['a']);
  assert.deepEqual(sh.searchPublic(items, { ...sh.EMPTY_PUBLIC_QUERY, course: 'Statistics (STAT 101)' }).map((x) => x.id), ['a']);
  assert.deepEqual(sh.searchPublic(items, { ...sh.EMPTY_PUBLIC_QUERY, kind: 'video' }).map((x) => x.id), ['b']);
  assert.deepEqual(sh.searchPublic(items, { ...sh.EMPTY_PUBLIC_QUERY, sort: 'size' }).map((x) => x.id), ['c', 'b', 'a']);
  const f = sh.publicFacets(items, { university: NAJAH, specialization: '' });
  assert.equal(f.universities.length, 3, 'every university is offered (the empty one = general, last)');
  assert.equal(f.universities[2], '');
  assert.deepEqual(f.specializations, ['Math']);
  assert.deepEqual(f.courses, ['Calculus']);
});
test('Q-45 saves: shortcuts show the current item; hidden or deleted ones are unavailable; saved items join the search', () => {
  const saves = [
    { id: 's1', itemId: 'a', title: 'old title', createdAt: '2026-11-13T00:00:00Z' },
    { id: 's2', itemId: null, title: 'deleted one', createdAt: '2026-11-14T00:00:00Z' },
    { id: 's3', itemId: 'd', title: 'hidden one', createdAt: '2026-11-12T00:00:00Z' },
  ];
  const v = sh.savedItems(saves, [...items, it('d', { status: 'draft' })]);
  assert.deepEqual(v.map((x) => [x.save.id, x.item?.id ?? null]), [['s2', null], ['s1', 'a'], ['s3', null]]);
  assert.equal(v[1].item.title, items[0].title, 'the current title, not the one saved');
  assert.deepEqual(sh.searchSaved(saves, items, 'stat').map((x) => x.id), ['a']);
  assert.deepEqual(sh.searchSaved(saves, items, ''), [], 'no text, no saved hits');
  assert.deepEqual(sh.searchSaved(saves, items, 'calculus'), [], 'only what she saved');
});
test('Q-46 form: title required, limits as the database, tags checked, the rights confirmation when adding', () => {
  const f = { ...sh.EMPTY_PUBLIC_FORM, title: 'x' };
  assert.deepEqual(sh.publicFormErrors(f, true, true), {});
  assert.equal(sh.publicFormErrors(f, true, false).rights, 'rights');
  assert.equal(sh.publicFormErrors(f, false, false).rights, undefined, 'editing needs no new confirmation');
  assert.equal(sh.publicFormErrors({ ...f, title: '  ' }, false, false).title, 'required');
  assert.equal(sh.publicFormErrors({ ...f, courseCode: 'x'.repeat(41) }, false, false).courseCode, 'tooLong');
  assert.equal(sh.publicFormErrors({ ...f, tagsText: 'a, A' }, false, false).tags, 'tagTwice');
  assert.equal(sh.publicFormErrors({ ...f, tagsText: Array.from({ length: 11 }, (_, i) => `t${i}`).join(',') }, false, false).tags, 'tagMany');
  assert.deepEqual(sh.parseTags('a, b\u060C c,, '), ['a', 'b', 'c'], 'comma or Arabic comma');
  assert.equal(sh.formOf(items[0]).tagsText, 'final');
});
test('6C shared module: the student library re-exports the same rules', () => {
  assert.equal(m.typeOf, sh.typeOf);
  assert.equal(m.fold, sh.fold);
  assert.equal(m.formatBytes, sh.formatBytes);
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} library unit tests passed`);
process.exit(failed ? 1 : 0);
