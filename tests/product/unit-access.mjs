// Phase 11G — unit tests of the readable view of the owner's exceptional access (product/admin/accessView.ts).
//   node tests/product/unit-access.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
const a = await import('../../product/admin/accessView.ts');
let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`PASS  ${name}`); };
const ar = JSON.parse(fs.readFileSync('src/i18n/ar.json', 'utf8')).product.admin.exceptional;
const en = JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8')).product.admin.exceptional;

t('every academic table of the schema is in exactly one section (55, P-17; 13A bin + 13B reviews + 14C guides + 14D mock exams + batch 3: mind maps, notebook, links, ratings + 14G transcripts)', () => {
  const all = a.GROUPS.flatMap((g) => g.tables);
  assert.equal(all.length, 55);
  assert.equal(new Set(all).size, 55);
  // every table created with an `owner` column in the migrations is known here
  const sql = fs.readdirSync('supabase/migrations').map((f) => fs.readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n');
  const made = [...sql.matchAll(/create table (?:if not exists )?public\.(\w+) \(([\s\S]*?)\n\);/g)]
    .filter((m) => /^\s*owner\s/m.test(m[2])).map((m) => m[1]);
  assert.ok(made.length >= 40, `only ${made.length} tables found in the migrations`);
  for (const x of made) assert.ok(a.KNOWN_TABLES.has(x), `table ${x} has no section`);
});
t('every section, table and named field has an Arabic and an English text', () => {
  for (const g of [...a.GROUPS.map((x) => x.id), a.OTHER_GROUP]) { assert.ok(ar.groups[g], `ar group ${g}`); assert.ok(en.groups[g], `en group ${g}`); }
  for (const x of a.KNOWN_TABLES) { assert.ok(ar.tables[x], `ar table ${x}`); assert.ok(en.tables[x], `en table ${x}`); }
  for (const c of a.KNOWN_COLS) { assert.ok(ar.cols[c], `ar field ${c}`); assert.ok(en.cols[c], `en field ${c}`); }
  assert.deepEqual(Object.keys(ar.cols).sort(), [...a.KNOWN_COLS].sort());
  assert.deepEqual(Object.keys(ar.tables).sort(), [...a.KNOWN_TABLES].sort());
});
t('groupTables: only what the database offers, in the menu order; an unknown table goes to "other"', () => {
  assert.deepEqual(a.groupTables(['tasks', 'courses', 'new_thing']), [
    { id: 'study', tables: ['courses'] }, { id: 'work', tables: ['tasks'] }, { id: 'other', tables: ['new_thing'] }]);
  assert.deepEqual(a.groupTables([]), []);
  assert.equal(a.groupOf('ai_messages'), 'assistant');
  assert.equal(a.groupOf('new_thing'), 'other');
});
t('kindOf: yes/no, numbers, dates, date-times, lists, objects, the course', () => {
  assert.equal(a.kindOf('done', false), 'bool');
  assert.equal(a.kindOf('credits', 3), 'number');
  assert.equal(a.kindOf('due_at', '2026-11-20T08:00:00+00:00'), 'datetime');
  assert.equal(a.kindOf('starts_on', '2026-09-01'), 'date');
  assert.equal(a.kindOf('start_time', '08:00:00'), 'text');
  assert.equal(a.kindOf('tags', ['a', 'b']), 'list');
  assert.equal(a.kindOf('scores', { a: 1 }), 'json');
  assert.equal(a.kindOf('sources', [{ a: 1 }]), 'json');
  assert.equal(a.kindOf('course_id', 'c1'), 'course');
});
t('cardOf: the title heads the card, the student id is never shown, empty fields are left out, internal fields are folded', () => {
  const c = a.cardOf({ id: 'r1', owner: 'student', course_id: 'c1', title: 'Homework 3', description: '', due_at: '2026-11-20T08:00:00+00:00',
    status: 'todo', series_id: 's1', archived_at: null, tags: [], time_zone: 'Asia/Hebron', brand_new_column: 'x' });
  assert.equal(c.title, 'Homework 3');
  assert.deepEqual(c.main.map((x) => x.col), ['course_id', 'due_at', 'status']);
  assert.deepEqual(c.more.map((x) => x.col), ['id', 'series_id', 'time_zone', 'brand_new_column']);
  assert.ok(![...c.main, ...c.more].some((x) => x.col === 'owner'));
  assert.equal(a.cardOf({ id: 'r2', owner: 'o', new_per_day: 10 }).title, null);
  assert.equal(a.cardOf({ id: 'r3', owner: 'o', body: 'x'.repeat(500) }).title.length, 201);
});
t('nothing the database returned is dropped: every non-empty field except the student id is in the card', () => {
  const row = { id: '1', owner: 'o', name: 'N', code: 'C', notes: 'n', color: 'green', icon: 'book', credits: 3, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' };
  const c = a.cardOf(row);
  const shown = new Set([...c.main, ...c.more].map((x) => x.col));
  for (const k of Object.keys(row)) if (k !== 'owner' && k !== 'name') assert.ok(shown.has(k), k);
});
t('clip: long text is cut with an ellipsis', () => {
  assert.equal(a.clip('abc', 10), 'abc');
  assert.equal(a.clip('abcdef', 3), 'abc…');
});
t('course names: needed only where a row names a course; the name with its code', () => {
  assert.equal(a.needsCourses('tasks', [{ course_id: 'c1' }]), true);
  assert.equal(a.needsCourses('tasks', [{ course_id: null }]), false);
  assert.equal(a.needsCourses('courses', [{ id: 'c1', course_id: 'x' }]), false);
  assert.deepEqual(a.courseNames([{ id: 'c1', name: 'Circuits', code: 'EE201' }, { id: 'c2', name: 'Math', code: null }, { id: 'c3' }]), { c1: 'Circuits (EE201)', c2: 'Math' });
});
t('windowState: open, closed, expired', () => {
  const now = new Date('2026-11-16T12:00:00Z');
  assert.equal(a.windowState({ closedAt: null, expiresAt: '2026-11-16T12:30:00Z' }, now), 'open');
  assert.equal(a.windowState({ closedAt: null, expiresAt: '2026-11-16T11:59:00Z' }, now), 'expired');
  assert.equal(a.windowState({ closedAt: '2026-11-16T11:00:00Z', expiresAt: '2026-11-16T12:30:00Z' }, now), 'closed');
});
console.log(`${n}/${n} access view unit tests passed`);
