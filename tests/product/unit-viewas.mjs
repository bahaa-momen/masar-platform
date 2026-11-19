// Phase 12C — unit tests of the owner's read-only view of a student's pages (product/viewas/readonlyClient.ts):
// it reads only the window's rows (filters, order, limits, single rows, counts), refuses every write, file link,
// function call and unknown database function, reads only public tables with the owner's client, and never
// counts the view as the student's use of a section.
//   node tests/product/unit-viewas.mjs
import assert from 'node:assert/strict';

const { readonlyClient, tableQuery, cmp, READ_ONLY, PUBLIC_TABLES } = await import('../../product/viewas/readonlyClient.ts');

const results = [];
const test = async (name, fn) => { try { await fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

const SID = 'stu-1';
const tasks = [
  { id: 't1', owner: SID, title: 'A', due_at: '2026-11-20T10:00:00+00:00', priority: 'high', status: 'todo', archived_at: null, n: 3 },
  { id: 't2', owner: SID, title: 'B', due_at: '2026-11-18T10:00:00+00:00', priority: 'low', status: 'done', archived_at: null, n: 1 },
  { id: 't3', owner: SID, title: 'C', due_at: null, priority: 'high', status: 'todo', archived_at: '2026-11-01T00:00:00+00:00', n: 2 },
];
const view = { windowId: 'w', studentId: SID, name: 'Sara', email: 's@example.com', expiresAt: new Date(Date.now() + 3600e3).toISOString(), tables: { tasks, courses: [] }, back: '#admin' };
const realCalls = [];
const real = {
  from(t) {
    realCalls.push(t);
    return { select: (...a) => Promise.resolve({ data: [{ table: t, args: a }], error: null }), insert: () => { throw new Error('the owner client wrote'); } };
  },
};
const c = readonlyClient(view, real);

await test('12C reads: eq / neq / in / is / not is null / gte / lte / order / limit / range — from the window rows only', async () => {
  assert.deepEqual((await c.from('tasks').select('*').eq('status', 'todo').order('n')).data.map((r) => r.id), ['t3', 't1']);
  assert.deepEqual((await c.from('tasks').select('*').neq('status', 'todo')).data.map((r) => r.id), ['t2']);
  assert.deepEqual((await c.from('tasks').select('*').in('id', ['t1', 't3'])).data.map((r) => r.id), ['t1', 't3']);
  assert.deepEqual((await c.from('tasks').select('*').is('archived_at', null)).data.map((r) => r.id), ['t1', 't2']);
  assert.deepEqual((await c.from('tasks').select('*').not('due_at', 'is', null).order('due_at')).data.map((r) => r.id), ['t2', 't1']);
  assert.deepEqual((await c.from('tasks').select('*').gte('due_at', '2026-11-19T00:00:00.000Z')).data.map((r) => r.id), ['t1'], 'a date in another format compares as a date');
  assert.deepEqual((await c.from('tasks').select('*').lte('n', 2).order('n', { ascending: false })).data.map((r) => r.id), ['t3', 't2']);
  assert.deepEqual((await c.from('tasks').select('*').order('n').limit(2)).data.map((r) => r.id), ['t2', 't3']);
  assert.deepEqual((await c.from('tasks').select('*').order('n').range(1, 2)).data.map((r) => r.id), ['t3', 't1']);
  assert.deepEqual((await c.from('tasks').select('*').order('due_at')).data.map((r) => r.id), ['t2', 't1', 't3'], 'nulls last');
});

await test('12C reads: single / maybeSingle / count / head; a table outside the window is empty; her profile is her name only', async () => {
  assert.equal((await c.from('tasks').select('*').eq('id', 't2').single()).data.title, 'B');
  assert.ok((await c.from('tasks').select('*').single()).error, 'several rows are not one');
  assert.equal((await c.from('tasks').select('*').eq('id', 'zz').maybeSingle()).data, null);
  const n = await c.from('tasks').select('*', { count: 'exact', head: true }).eq('status', 'todo');
  assert.equal(n.count, 2); assert.equal(n.data, null);
  assert.deepEqual((await c.from('support_tickets').select('*')).data, [], 'not in the window → empty');
  assert.deepEqual((await c.from('student_preferences').select('*').eq('user_id', SID).maybeSingle()).data, null);
  assert.deepEqual(Object.keys((await c.from('profiles').select('*').eq('id', SID).single()).data).sort(), ['display_name', 'email', 'id', 'suspension_reason']);
});

await test('12C writes: insert / update / upsert / delete are refused, with whatever is chained after them, and change nothing', async () => {
  for (const r of [
    await c.from('tasks').insert({ title: 'x' }).select('id').single(),
    await c.from('tasks').update({ title: 'x' }).eq('id', 't1').select('id'),
    await c.from('tasks').upsert({ id: 't1' }),
    await c.from('tasks').delete().eq('id', 't1'),
    await c.from('section_verses').insert({ body: 'x' }),
    await c.from('anything_else').delete().eq('id', 1),
  ]) assert.equal(r.error?.message, READ_ONLY);
  assert.equal(tasks.length, 3); assert.equal(tasks[0].title, 'A');
  assert.equal(realCalls.length, 0, 'a write reached the owner\'s client');
});

await test('12C functions, files, edge functions: every database function that changes something is refused; her read answers are safe; the view is never counted as her use', async () => {
  for (const fn of ['notification_mark', 'recurrence_save', 'files_finalize', 'flashcard_review', 'deletion_request', 'ai_consent_set', 'coupon_check', 'admin_sub_renew_plan', 'owner_student_content']) {
    assert.equal((await c.rpc(fn, {})).error?.message, READ_ONLY, fn);
  }
  assert.equal((await c.rpc('my_account')).data.access, 'read_only');
  assert.equal((await c.rpc('my_account')).data.id, SID);
  assert.deepEqual((await c.rpc('my_ai_status')).data, { enabled: false });
  assert.equal((await c.rpc('usage_ping', { p_feature: 'tasks' })).error, null, 'answered without counting');
  assert.equal((await c.storage.from('library').createSignedUrl('a/b.pdf', 60)).error?.message, READ_ONLY, 'files do not open');
  assert.equal((await c.storage.from('library').upload('a/b.pdf', 'x')).error?.message, READ_ONLY);
  assert.equal((await c.functions.invoke('ai', { body: {} })).error?.message, READ_ONLY);
  assert.equal((await c.auth.getUser()).data.user.id, SID);
  assert.equal((await c.auth.updateUser({ password: 'x' })).error?.message, READ_ONLY);
});

await test('12C public tables (verses, announcements, ticket categories, plans) are read with the owner\'s own client — reading only', async () => {
  assert.deepEqual([...PUBLIC_TABLES].sort(), ['announcements', 'plans', 'section_verses', 'ticket_categories']);
  const r = await c.from('section_verses').select('id,body');
  assert.equal(r.data[0].table, 'section_verses');
  assert.deepEqual(realCalls, ['section_verses']);
  assert.ok(!PUBLIC_TABLES.has('subscriptions') && !PUBLIC_TABLES.has('support_tickets') && !PUBLIC_TABLES.has('profiles'), 'no personal table goes to the owner\'s client');
});

await test('12C compare: dates in different formats, numbers, text', () => {
  assert.ok(cmp('2026-11-19T10:00:00+02:00', '2026-11-19T09:00:00.000Z') < 0);
  assert.ok(cmp(2, 10) < 0); assert.ok(cmp('b', 'a') > 0); assert.equal(cmp(null, null), 0); assert.ok(cmp(null, 1) > 0);
  assert.equal(tableQuery([]).then !== undefined, true);
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
