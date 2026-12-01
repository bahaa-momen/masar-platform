// Batch 3 — unit tests of the notebook's pure rules (product/student/notebook/model.ts).
//   node tests/product/unit-notebook.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const m = await import('../../product/student/notebook/model.ts');
const lk = await import('../../product/student/notebook/links.ts');
const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`); } };
const ID = '0a1b2c3d-1111-4222-8333-444455556666';

test('a picture is a line of its own; the rest stays Markdown, in order', () => {
  const body = `# أوم\nV = I·R\n${m.IMAGE_LINE('لوحة', ID)}\n\nبعد الصورة\n  ![x](file:not-an-id)`;
  const p = m.pieces(body);
  assert.deepEqual(p.map((x) => x.k), ['md', 'img', 'md']);
  assert.equal(p[1].fileId, ID); assert.equal(p[1].alt, 'لوحة');
  assert.match(p[2].text, /file:not-an-id/, 'a broken picture line stays text');
  assert.deepEqual(m.pieces(''), []);
  assert.deepEqual(m.pieces(m.IMAGE_LINE('', ID)).map((x) => x.k), ['img']);
});
test('search: every word, title or body, Arabic folded (hamza, taa marbuta, tashkeel)', () => {
  const pages = [{ title: 'قانونُ أوم', body: 'المقاومة الكهربائية' }, { title: 'كيرشوف', body: 'الجهد والتيار' }];
  assert.deepEqual(m.searchPages(pages, 'اوم المقاومه').map((p) => p.title), ['قانونُ أوم']);
  assert.deepEqual(m.searchPages(pages, 'قانون').length, 1);
  assert.deepEqual(m.searchPages(pages, '  ').length, 2);
  assert.deepEqual(m.searchPages(pages, 'اوم كيرشوف').length, 0);
});
test('toolbar: a snippet at the cursor, or around the selection', () => {
  assert.deepEqual(m.insertAt('ab', 1, 1, '\n## '), { text: 'a\n## b', caret: 5 });
  assert.deepEqual(m.insertAt('V=IR ok', 0, 4, '$', true), { text: '$V=IR$ ok', caret: 6 });
  assert.deepEqual(m.insertAt('x', 1, 1, '**', true), { text: 'x****', caret: 3 });
  assert.deepEqual(m.insertAt('x', 99, 99, '-'), { text: 'x-', caret: 2 });
});

test('14J links: a name and an http(s) address; a bare host gets https://; javascript: and spaces refused', () => {
  assert.deepEqual(lk.checkLink('بوابة', 'portal.example.edu'), { url: 'https://portal.example.edu', errors: {} });
  assert.equal(lk.checkLink('x', 'http://moodle.uni.ps/course/7').url, 'http://moodle.uni.ps/course/7');
  assert.deepEqual(lk.checkLink('x', 'javascript:alert(1)').errors, { url: 'bad' });
  assert.deepEqual(lk.checkLink('x', 'ftp://a.b').errors, { url: 'bad' });
  assert.deepEqual(lk.checkLink('x', 'https://a b.com').errors, { url: 'bad' });
  assert.deepEqual(lk.checkLink('', '').errors, { title: 'required', url: 'required' });
  assert.deepEqual(lk.checkLink('x'.repeat(81), 'localhost').errors, { title: 'tooLong', url: 'bad' });
});

const passed = results.filter(([, ok]) => ok).length;
fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/unit-notebook.json', JSON.stringify(results.map(([name, ok]) => ({ name, ok })), null, 2));
console.log(`\n${passed}/${results.length} notebook unit tests passed`);
process.exit(passed === results.length ? 0 : 1);
