// Phase 9A — unit tests of reading the text of the student's files in her browser
// (product/student/library/text.ts; Q-69 a): which kinds are read, the database limits, plain text,
// a small ZIP reader (stored and deflate entries, a damaged file, an entry too large), Word and
// PowerPoint XML to text (slide order), the snippet under a result (Arabic forms folded like the
// database), the 3-letter rule and which files still need reading.
//   node tests/product/unit-filetext.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import zlib from 'node:zlib';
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
const m = await import('../../product/student/library/text.ts');

const results = [];
const test = async (name, fn) => { try { await fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

/** A ZIP file from [name, text, deflate?] entries — what Word and PowerPoint write. */
function zip(entries) {
  const locals = []; const central = []; let offset = 0;
  for (const [name, text, deflate = true] of entries) {
    const raw = Buffer.from(text, 'utf8');
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const n = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    locals.push(lh, n, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, n);
    offset += lh.length + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}
const W = (paras) => `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${paras.map((p) => `<w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`;
const S = (lines) => `<p:sld xmlns:a="x" xmlns:p="y"><p:cSld><p:spTree>${lines.map((l) => `<a:p><a:r><a:t>${l}</a:t></a:r></a:p>`).join('')}</p:spTree></p:cSld></p:sld>`;

await test('Q-69 kinds: PDF, plain text / Markdown / CSV, Word .docx and PowerPoint .pptx are read; images, audio, video, old Office, spreadsheets are not', () => {
  assert.equal(m.extractorOf('application/pdf'), 'pdf');
  for (const t of ['text/plain', 'text/markdown', 'text/csv']) assert.equal(m.extractorOf(t), 'text');
  assert.equal(m.extractorOf(m.DOCX), 'docx');
  assert.equal(m.extractorOf(m.PPTX), 'pptx');
  for (const t of ['image/png', 'audio/mpeg', 'video/mp4', 'application/msword', 'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/rtf']) assert.equal(m.extractorOf(t), null, t);
});

await test('limits: the database\'s 2000 pages, 20 000 characters a page and 1 000 000 in all — cut and marked truncated; no text at all = empty', () => {
  const r = m.bounded('pdf', Array.from({ length: 2100 }, () => 'x'), 2100);
  assert.equal(r.pages.length, 2000); assert.equal(r.truncated, true); assert.equal(r.pageCount, 2100); assert.equal(r.status, 'ok');
  const long = m.bounded('pdf', ['a'.repeat(25000)]);
  assert.equal(long.pages[0].length, 20000); assert.equal(long.truncated, true);
  const total = m.bounded('pdf', Array.from({ length: 60 }, () => 'b'.repeat(20000)));
  assert.equal(total.pages.reduce((s, p) => s + p.length, 0), 1000000); assert.equal(total.truncated, true); assert.equal(total.pages.length, 50);
  const empty = m.bounded('pdf', ['', '  ', '\n'], 3);
  assert.deepEqual([empty.status, empty.pages.length, empty.pageCount, empty.truncated], ['empty', 0, 3, false]);
  const kept = m.bounded('pdf', ['', 'page two', ''], 3);
  assert.deepEqual(kept.pages, ['', 'page two', ''], 'empty pages keep the numbering');
});

await test('tidy and chunk: control characters out, spaces collapsed; a long text cut at a line end, every part within a page', () => {
  assert.equal(m.tidy('a\u0000b  \t c\r\n\r\n\r\n\r\n\r\nd'), 'a b c\n\n\nd');
  const lines = Array.from({ length: 3000 }, (_, i) => `line ${i} of the lecture notes`).join('\n');
  const parts = m.chunk(lines, 20000);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 20000));
  assert.ok(parts.slice(0, -1).every((p) => p.endsWith('notes')), 'cut at line ends');
  assert.equal(parts.join('\n').replace(/\n+/g, '\n'), lines);
});

await test('plain text: UTF-8 with a byte order mark (Arabic kept as is)', () => {
  const r = m.plainText(new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('ملخّص: قانون أوم V = I × R', 'utf8')])));
  assert.deepEqual([r.status, r.extractor, r.pages], ['ok', 'text', ['ملخّص: قانون أوم V = I × R']]);
  assert.equal(m.plainText(new Uint8Array(0)).status, 'empty');
});

await test('XML: entities decoded; Word paragraphs, tabs and breaks; PowerPoint paragraphs', () => {
  assert.equal(m.xmlText('a &amp; b &lt;c&gt; &#1605;&#x0646; &quot;x&quot;'), 'a & b <c> من "x"');
  const w = '<w:p><w:r><w:t>Ohm</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve">law </w:t></w:r><w:r><w:br/><w:t>V=IR</w:t></w:r></w:p><w:p><w:r><w:t>التالي</w:t></w:r></w:p>';
  assert.equal(m.ooxmlText(w, 'w'), 'Ohm\tlaw \nV=IR\nالتالي\n');
  assert.equal(m.ooxmlText('<a:p><a:r><a:t>عنوان</a:t></a:r></a:p><a:p><a:r><a:t>نقطة &amp; أخرى</a:t></a:r></a:p>', 'a'), 'عنوان\nنقطة & أخرى\n');
});

await test('ZIP: stored and deflate entries read back; a damaged file and an entry larger than allowed are refused', async () => {
  const z = zip([['a.txt', 'stored text', false], ['b.xml', 'deflated '.repeat(500)]]);
  const es = m.zipEntries(z);
  assert.deepEqual(es.map((e) => [e.name, e.method]), [['a.txt', 0], ['b.xml', 8]]);
  assert.equal(new TextDecoder().decode(await m.zipRead(z, es[0])), 'stored text');
  assert.equal(new TextDecoder().decode(await m.zipRead(z, es[1])), 'deflated '.repeat(500));
  assert.throws(() => m.zipEntries(new Uint8Array([1, 2, 3, 4])), /zip:eocd/);
  await assert.rejects(() => m.zipRead(z, es[1], 100), /zip:big/);
  await assert.rejects(() => m.zipRead(z, { ...es[1], size: 10 }, 100), /zip:big/, 'an entry that grows past the limit while unpacking');
});

await test('Word (.docx): the body text, paragraphs on their own lines', async () => {
  const z = zip([['[Content_Types].xml', '<Types/>'], ['word/document.xml', W(['الفصل الأول: الدوائر الكهربائية', 'قانون كيرشوف &amp; أوم'])]]);
  const r = await m.docxText(z);
  assert.deepEqual([r.status, r.extractor, r.pages], ['ok', 'docx', ['الفصل الأول: الدوائر الكهربائية\nقانون كيرشوف & أوم']]);
  await assert.rejects(() => m.docxText(zip([['other.xml', '<x/>']])), /docx:body/);
});

await test('PowerPoint (.pptx): one page per slide, in slide order (slide10 after slide2), other parts ignored', async () => {
  const z = zip([['ppt/slides/slide10.xml', S(['ten'])], ['ppt/slides/slide2.xml', S(['two', 'ثانية'])], ['ppt/slides/slide1.xml', S(['one'])], ['ppt/slideLayouts/slideLayout1.xml', S(['layout'])], ['ppt/notesSlides/notesSlide1.xml', S(['note'])]]);
  const r = await m.pptxText(z);
  assert.deepEqual([r.status, r.extractor, r.pageCount, r.pages], ['ok', 'pptx', 3, ['one', 'two\nثانية', 'ten']]);
  await assert.rejects(() => m.pptxText(zip([['word/document.xml', W(['x'])]])), /pptx:slides/);
});

await test('snippet: the words found with diacritics and letter forms folded like the database; presentation forms map back; the whole phrase first', () => {
  const body = 'مقدمة طويلة جدًا عن الدوائر. قانونُ كيرشوف للجهد: مجموع الجهود في المسار المُغلَق يساوي صفرًا. ثم أمثلة كثيرة بعد ذلك';
  const s = m.snippet(body, 'المسار المغلق', 20);
  assert.equal(s.match, 'المسار المُغلَق');
  assert.ok(s.before.startsWith('…') && s.after.endsWith('…'));
  assert.equal(m.snippet(body, 'كيرشوف', 500).match, 'كيرشوف');
  assert.equal(m.snippet('ﻗﺎﻧﻮﻥ أوم', 'قانون').match, 'ﻗﺎﻧﻮﻥ', 'presentation forms (as PDFs hold them) found and shown as they are');
  const none = m.snippet('nothing here', 'absent');
  assert.equal(none.match, ''); assert.equal(none.after, 'nothing here');
  const { folded, at } = m.foldWithMap('أَب');
  assert.equal(folded, 'اب'); assert.equal(at.length, folded.length + 1);
});

await test('3-letter rule (as the database): a query needs one word of 3 letters or more', () => {
  assert.equal(m.contentQueryOk('V I'), false);
  assert.equal(m.contentQueryOk('  '), false);
  assert.equal(m.contentQueryOk('أوم'), true);
  assert.equal(m.contentQueryOk('مُ'), false, 'diacritics do not count as letters');
});

await test('indexState: her ready files whose kind is read, split into indexed, empty, failed and not read yet', () => {
  const f = (id, mimeType, status = 'ready') => ({ id, mimeType, status });
  const files = [f('a', 'application/pdf'), f('b', 'application/pdf'), f('c', 'text/plain'), f('d', m.DOCX), f('e', 'image/png'), f('u', 'application/pdf', 'uploading')];
  const st = m.indexState(files, [{ fileId: 'a', status: 'ok' }, { fileId: 'b', status: 'empty' }, { fileId: 'c', status: 'failed' }, { fileId: 'e', status: 'ok' }]);
  assert.deepEqual([st.readable, st.ok, st.empty, st.failed, st.pending].map((x) => x.map((y) => y.id).join('')), ['abcd', 'a', 'b', 'c', 'd']);
});

const failed = results.filter(([, ok]) => !ok).length;
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/unit-filetext.json', JSON.stringify(results.map(([name, ok]) => ({ name, ok })), null, 2));
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
