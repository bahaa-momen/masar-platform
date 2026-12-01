// Phase 11B — unit tests of the offline rules (product/offline/rules.ts).
//   node tests/product/unit-offline.mjs
import assert from 'node:assert/strict';
const r = await import('../../product/offline/rules.ts');
let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`PASS  ${name}`); };
const T0 = Date.UTC(2026, 10, 16, 10);
const at = '2026-11-16T10:00:00.000Z';
const task = (id, over = {}) => ({ id, title: `t-${id}`, status: 'todo', completedAt: null, updatedAt: 'v1', priority: 'medium', ...over });

t('Q-94 a: the device copy ends after 14 days without a connection, not before', () => {
  assert.equal(r.OFFLINE_DAYS, 14);
  assert.equal(r.expired(T0, T0 + 14 * r.DAY_MS), false);
  assert.equal(r.expired(T0, T0 + 14 * r.DAY_MS + 1), true);
  assert.equal(r.daysLeftOffline(T0, T0), 14);
  assert.equal(r.daysLeftOffline(T0, T0 + 13.5 * r.DAY_MS), 1);
  assert.equal(r.daysLeftOffline(T0, T0 + 20 * r.DAY_MS), 0);
});
t('outbox: a new op gets the next number and keeps the order', () => {
  let o = r.enqueue([], { kind: 'task.create', tempId: 'local-1', input: { title: 'أ' }, at }, 1);
  o = r.enqueue(o, { kind: 'note.create', tempId: 'local-2', input: { body: 'ب' }, at }, 2);
  assert.deepEqual(o.map((x) => [x.seq, x.kind]), [[1, 'task.create'], [2, 'note.create']]);
});
t('outbox: two edits of the same task become one op that keeps the FIRST base (no conflict with oneself)', () => {
  let o = r.enqueue([], { kind: 'task.update', id: 'a', patch: { title: 'واحد' }, base: 'v1', at }, 1);
  o = r.enqueue(o, { kind: 'task.update', id: 'a', patch: { status: 'done' }, base: 'v1-local', at: 'later' }, 2);
  assert.equal(o.length, 1);
  assert.deepEqual(o[0].patch, { title: 'واحد', status: 'done' });
  assert.equal(o[0].base, 'v1');
  assert.equal(o[0].at, 'later');
});
t('outbox: an edit of a record created offline goes into its create op', () => {
  let o = r.enqueue([], { kind: 'task.create', tempId: 'local-1', input: { title: 'أ' }, at }, 1);
  o = r.enqueue(o, { kind: 'task.update', id: 'local-1', patch: { title: 'ب', priority: 'high' }, base: at, at }, 2);
  assert.equal(o.length, 1);
  assert.deepEqual(o[0].input, { title: 'ب', priority: 'high' });
  let m = r.enqueue([], { kind: 'note.create', tempId: 'local-9', input: { body: 'x' }, at }, 1);
  m = r.enqueue(m, { kind: 'note.update', id: 'local-9', patch: { body: 'y' }, base: at, at }, 2);
  assert.deepEqual(m.map((x) => x.input), [{ body: 'y' }]);
});
t('outbox: a task and a note with the same id are never merged; an op with a problem is left alone', () => {
  let o = r.enqueue([], { kind: 'task.update', id: 'a', patch: { title: '1' }, base: 'v1', at }, 1);
  o = r.enqueue(o, { kind: 'note.update', id: 'a', patch: { body: '2' }, base: 'v1', at }, 2);
  assert.equal(o.length, 2);
  const stuck = [{ seq: 1, kind: 'task.update', id: 'a', patch: { title: 'mine' }, base: 'v1', at, problem: 'conflict', server: {} }];
  const next = r.enqueue(stuck, { kind: 'task.update', id: 'a', patch: { title: 'again' }, base: 'v2', at }, 2);
  assert.equal(next.length, 2);
  assert.deepEqual(next[0].patch, { title: 'mine' });
});
t('outbox: enqueue never changes the list it was given', () => {
  const o = [{ seq: 1, kind: 'task.update', id: 'a', patch: { title: '1' }, base: 'v1', at }];
  r.enqueue(o, { kind: 'task.update', id: 'a', patch: { title: '2' }, base: 'v1', at }, 2);
  assert.deepEqual(o[0].patch, { title: '1' });
});
t('outbox: after a create is sent, later ops point at the real id with the real version', () => {
  const o = [
    { seq: 2, kind: 'task.update', id: 'local-1', patch: { status: 'done' }, base: at, at },
    { seq: 3, kind: 'note.create', tempId: 'local-2', input: { body: 'x', taskId: 'local-1' }, at },
    { seq: 4, kind: 'note.update', id: 'n', patch: { taskId: 'local-1' }, base: 'v1', at },
    { seq: 5, kind: 'task.update', id: 'other', patch: { title: 'z' }, base: 'v7', at },
  ];
  const m = r.remap(o, 'local-1', 'real-1', 'v-server');
  assert.deepEqual([m[0].id, m[0].base], ['real-1', 'v-server']);
  assert.equal(m[1].input.taskId, 'real-1');
  assert.equal(m[2].patch.taskId, 'real-1');
  assert.deepEqual([m[3].id, m[3].base], ['other', 'v7']);
});
t('pages: waiting creates are added and waiting edits applied; "done" sets the completion time, undoing clears it', () => {
  const o = [
    { seq: 1, kind: 'task.create', tempId: 'local-1', input: { title: 'جديدة', priority: 'high' }, at },
    { seq: 2, kind: 'task.update', id: 'a', patch: { status: 'done' }, base: 'v1', at },
    { seq: 3, kind: 'task.update', id: 'b', patch: { status: 'todo' }, base: 'v1', at },
  ];
  const out = r.overlayTasks([task('a'), task('b', { status: 'done', completedAt: 'x' })], o);
  assert.deepEqual(out.map((x) => [x.id, x.status, x.completedAt]), [['a', 'done', at], ['b', 'todo', null], ['local-1', 'todo', null]]);
  assert.equal(out[2].title, 'جديدة');
  assert.equal(out[2].priority, 'high');
  assert.equal(out[2].courseId, null);
  assert.ok(r.isTemp(out[2].id));
});
t('pages: an op with a problem is NOT shown as if it were applied; the given list is not changed', () => {
  const tasks = [task('a')];
  const out = r.overlayTasks(tasks, [{ seq: 1, kind: 'task.update', id: 'a', patch: { title: 'mine' }, base: 'v1', at, problem: 'conflict', server: {} }]);
  assert.equal(out[0].title, 't-a');
  r.overlayTasks(tasks, [{ seq: 1, kind: 'task.update', id: 'a', patch: { title: 'x' }, base: 'v1', at }]);
  assert.equal(tasks[0].title, 't-a');
});
t('pages: a create already present (after a reload) is not added twice', () => {
  const o = [{ seq: 1, kind: 'task.create', tempId: 'local-1', input: { title: 'x' }, at }];
  assert.equal(r.overlayTasks(r.overlayTasks([], o), o).length, 1);
});
t('pages: quick notes — new ones first, edits applied', () => {
  const notes = [{ id: 'n1', body: 'قديمة', taskId: null, createdAt: 'c', updatedAt: 'v1' }];
  const out = r.overlayNotes(notes, [
    { seq: 1, kind: 'note.create', tempId: 'local-2', input: { body: 'جديدة' }, at },
    { seq: 2, kind: 'note.update', id: 'n1', patch: { body: 'معدّلة' }, base: 'v1', at },
  ]);
  assert.deepEqual(out.map((x) => [x.id, x.body]), [['local-2', 'جديدة'], ['n1', 'معدّلة']]);
});
t('pages: the ids that carry the "waiting to sync" mark', () => {
  assert.deepEqual(r.waitingIds([
    { seq: 1, kind: 'task.create', tempId: 'local-1', input: {}, at },
    { seq: 2, kind: 'task.update', id: 'a', patch: {}, base: 'v', at },
    { seq: 3, kind: 'note.update', id: 'n', patch: {}, base: 'v', at, problem: 'gone' },
  ]), ['local-1', 'a']);
});
t('§30: the four states — on the device, waiting to sync, synced, and off', () => {
  const base = { enabled: true, online: true, fromDevice: false, savedAt: 5, outbox: [], syncedAt: null, now: T0 };
  const w = { seq: 1, kind: 'task.update', id: 'a', patch: {}, base: 'v', at };
  const p = { ...w, seq: 2, problem: 'conflict' };
  assert.deepEqual(r.viewOf({ ...base, enabled: false, outbox: [w] }), { state: 'off' });
  assert.deepEqual(r.viewOf({ ...base, online: false, outbox: [w, p] }), { state: 'offline', savedAt: 5, waiting: 1, problems: 1 });
  assert.deepEqual(r.viewOf({ ...base, fromDevice: true }), { state: 'offline', savedAt: 5, waiting: 0, problems: 0 }); // "connected" but the server did not answer
  assert.deepEqual(r.viewOf({ ...base, outbox: [w, p] }), { state: 'waiting', waiting: 1, problems: 1 });
  assert.deepEqual(r.viewOf({ ...base, outbox: [p] }), { state: 'problems', problems: 1 });
  assert.deepEqual(r.viewOf({ ...base, syncedAt: T0 - 1000 }), { state: 'synced', at: T0 - 1000 });
  assert.deepEqual(r.viewOf({ ...base, syncedAt: T0 - 60000 }), { state: 'idle' });
  assert.deepEqual(r.viewOf(base), { state: 'idle' });
});
t('Q-96 a: PDF and images only, 200 MB in total on the device', () => {
  const MB = 1024 * 1024;
  assert.equal(r.FILES_LIMIT, 200 * MB);
  assert.equal(r.canKeep({ mime: 'application/pdf', size: 10 * MB }, 0), null);
  assert.equal(r.canKeep({ mime: 'image/png', size: MB }, 199 * MB), null);
  assert.equal(r.canKeep({ mime: 'image/jpeg', size: 2 * MB }, 199 * MB), 'limit');
  for (const mime of ['video/mp4', 'audio/mpeg', 'application/zip', 'text/html', 'image/svg+xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
    assert.equal(r.canKeep({ mime, size: 1 }, 0), 'kind', mime);
  assert.equal(r.offlineKind('application/pdf'), 'pdf');
  assert.equal(r.offlineKind('image/webp'), 'image');
});
t('batch 3: notebook pages offline — an edit of a page written offline joins its create; two edits merge keeping the first base; the pages show what waits; remap after sending', () => {
  let o = r.enqueue([], { kind: 'page.create', tempId: 'local-p1', input: { title: 'أوم', body: 'V=IR', courseId: 'c1', lectureId: null }, at }, 1);
  o = r.enqueue(o, { kind: 'page.update', id: 'local-p1', patch: { body: 'V = I·R' }, base: '', at }, 2);
  assert.equal(o.length, 1); assert.equal(o[0].input.body, 'V = I·R');
  o = r.enqueue(o, { kind: 'page.update', id: 'p2', patch: { title: 'x' }, base: 'v1', at }, 2);
  o = r.enqueue(o, { kind: 'page.update', id: 'p2', patch: { pinned: true }, base: 'v2', at: '2026-11-16T11:00:00.000Z' }, 3);
  assert.equal(o.length, 2); assert.deepEqual(o[1].patch, { title: 'x', pinned: true }); assert.equal(o[1].base, 'v1');
  const pages = [{ id: 'p2', courseId: null, lectureId: null, title: 'old', body: '', pinned: false, createdAt: at, updatedAt: 'v1' }];
  const shown = r.overlayPages(pages, o);
  assert.deepEqual(shown.map((p) => [p.id, p.title, p.pinned]), [['local-p1', 'أوم', false], ['p2', 'x', true]]);
  assert.deepEqual(r.waitingIds(o).sort(), ['local-p1', 'p2']);
  const m = r.remap([...o, { seq: 9, kind: 'page.update', id: 'local-p1', patch: { title: 'y' }, base: '', at }], 'local-p1', 'real-1', 'v9');
  assert.equal(m[2].id, 'real-1'); assert.equal(m[2].base, 'v9');
  assert.equal(r.overlayPages(pages, [{ ...o[1], problem: 'conflict' }])[0].title, 'old', 'an op with a problem is not applied');
});
console.log(`${n}/${n} offline unit tests passed`);
