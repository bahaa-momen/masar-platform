// Phase 8B — unit tests of the global search (product/student/search/model.ts, Q-60 a) and the
// templates and ideas box (product/student/templates/model.ts, Q-61 a, Q-62 a).
//   node tests/product/unit-capture.mjs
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
const s = await import('../../product/student/search/model.ts');
const m = await import('../../product/student/templates/model.ts');

const results = [];
const test = (name, fn) => { try { fn(); results.push([name, true]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, false]); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join(' | ')}`); } };

const course = (id, name, o = {}) => ({ id, semesterId: 'S', specializationId: null, name, code: '', section: '', instructors: [], description: '', credits: 3, color: 'brand', icon: 'book', status: 'in_progress', archivedAt: null, notes: '', updatedAt: 'x', ...o });
const data = (o = {}) => ({ courses: [], lectures: [], tasks: [], exams: [], events: [], files: [], folders: [], decks: [], cards: [], questions: [], publicItems: [], ...o });

test('search: every kind is found, with its page; Arabic forms and diacritics folded; every word must match', () => {
  const d = data({
    courses: [course('C', 'الدوائر الكهربائية', { code: 'EE201', instructors: ['د. حازم'] })],
    lectures: [{ id: 'L', courseId: 'C', title: '', topic: 'قانون أوم', notes: 'مثال المقاومة', number: 3, cancelledAt: null }],
    tasks: [{ id: 'T', courseId: 'C', title: 'تقرير المختبر', description: 'قياس الجهد', archivedAt: null }, { id: 'T2', courseId: null, title: 'مؤرشفة', description: '', archivedAt: 'x' }],
    exams: [{ id: 'X', courseId: 'C', title: 'امتحان نصفي', topics: 'كيرشوف', notes: '', location: '' }],
    events: [{ id: 'E', title: 'موعد طبيب', location: 'العيادة', notes: '', cancelledAt: null }],
    files: [{ id: 'F', folderId: 'D', name: 'ملخص الإحصاء.pdf', tags: ['نهائي'], status: 'ready' }],
    folders: [{ id: 'D', name: 'ملخصات' }],
    decks: [{ id: 'K', name: 'بطاقات أوم', description: '', courseId: 'C' }],
    cards: [{ id: 'R', deckId: 'K', front: 'ما وحدة المقاومة؟', back: 'الأوم', topic: 'الوحدات' }],
    questions: [{ id: 'Q', courseId: 'C', prompt: 'اذكر قانون كيرشوف', answer: '', explanation: '', topic: '', options: [] }],
    publicItems: [{ id: 'P', title: 'دليل الإحصاء', description: '', university: 'بيرزيت', specialization: '', courseName: 'الإحصاء', courseCode: '', tags: [], author: '', fileName: 'x.pdf' }],
  });
  const idx = s.buildIndex(d, [{ id: 'N', body: 'فكرة: مجموعة دراسة يوم الخميس\nتفاصيل', taskId: null, createdAt: 'x', updatedAt: 'x' }]);
  const one = (q, kind = 'all') => s.searchIndex(idx, q, kind).map((e) => `${e.kind}:${e.id}`);
  assert.deepEqual(one('EE201'), ['course:C']);
  assert.deepEqual(one('حازم'), ['course:C'], 'instructor');
  assert.ok(one('اوم').includes('lecture:L') && one('اوم').includes('deck:K') && one('اوم').includes('card:R'), 'أوم ≈ اوم');
  assert.deepEqual(one('المختبر'), ['task:T']);
  assert.deepEqual(one('مؤرشفة'), [], 'archived tasks are left out');
  assert.deepEqual(one('كيرشوف').sort(), ['exam:X', 'question:Q']);
  assert.deepEqual(one('العياده'), ['event:E'], 'ة ≈ ه');
  assert.deepEqual(one('نهائي'), ['file:F'], 'file tags');
  assert.deepEqual(one('الاحصاء').sort(), ['file:F', 'public:P']);
  assert.deepEqual(one('الخميس'), ['note:N']);
  assert.deepEqual(one('الإحصاء ملخص'), ['file:F'], 'every word');
  assert.deepEqual(one('الإحصاء', 'public'), ['public:P'], 'kind filter');
  assert.deepEqual(one('   '), []);
  const hrefs = Object.fromEntries(idx.map((e) => [e.kind, e.href]));
  assert.deepEqual(hrefs, {
    course: '#app/courses/C', lecture: '#app/lectures/L', task: '#app/tasks/T', exam: '#app/exams/X', event: '#app/calendar/event/E', file: '#app/library/f/D',
    deck: '#app/review/deck/K', card: '#app/review/deck/K', question: '#app/review/questions', public: '#app/library/public', note: '#app/space/ideas',
  });
  const lec = idx.find((e) => e.kind === 'lecture');
  assert.equal(lec.title, ''); assert.equal(lec.courseName, 'الدوائر الكهربائية'); assert.equal(lec.number, 3);
  assert.equal(s.countByKind(idx, 'اوم').lecture, 1);
});

test('search: a match in the title ranks before a match in the notes', () => {
  const idx = s.buildIndex(data({ courses: [course('A', 'الفيزياء', { notes: 'الرياضيات مطلوبة' }), course('B', 'الرياضيات')] }), []);
  assert.deepEqual(s.searchIndex(idx, 'الرياضيات').map((e) => e.id), ['B', 'A']);
});

const C = [course('C1', 'الدوائر'), course('C2', 'الإحصاء'), course('C3', 'قديمة', { status: 'completed' }), course('C4', 'أخرى', { semesterId: 'OLD' })];
const SEMS = [{ id: 'S', name: 'الخريف', startsOn: '2026-09-01', endsOn: '2027-01-20' }, { id: 'OLD', name: 'قديم', startsOn: '2026-02-01', endsOn: '2026-06-01' }];
const ctx = { courses: C, exams: [{ id: 'X', courseId: 'C1', startsAt: '2026-11-25T08:00:00.000Z' }], semesters: SEMS, today: '2026-11-18', zone: 'Asia/Hebron' };
const P = (o) => ({ ...m.EMPTY_PARAMS, ...o });

test('templates: each needs its choice first; the weekly plan gives two 60-minute items per active course, never on Friday', () => {
  assert.deepEqual(m.builtinRows('weekly', P({}), ctx), { missing: 'week' });
  assert.deepEqual(m.builtinRows('exam', P({}), ctx), { missing: 'exam' });
  assert.deepEqual(m.builtinRows('assignment', P({ title: 'تقرير' }), ctx), { missing: 'dueDate' });
  assert.deepEqual(m.builtinRows('revision', P({ courseId: 'nope' }), ctx), { missing: 'course' });
  const rows = m.builtinRows('weekly', P({ weekFrom: '2026-11-14' }), ctx);
  assert.equal(rows.length, 4);
  assert.deepEqual([...new Set(rows.map((r) => r.courseId))].sort(), ['C1', 'C2'], 'active courses of the semester only');
  assert.ok(rows.every((r) => r.kind === 'item' && r.minutes === 60 && r.date >= '2026-11-14' && r.date <= '2026-11-20' && r.date !== '2026-11-20'), JSON.stringify(rows));
  assert.equal(new Set(rows.filter((r) => r.courseId === 'C1').map((r) => r.date)).size, 2, 'two different days');
  assert.equal(rows[0].titleKey, 'study'); assert.ok(rows[0].params.course);
});

test('templates: exam preparation — four tasks 7/5/3/1 days before, linked to the exam, never before today', () => {
  const rows = m.builtinRows('exam', P({ examId: 'X' }), ctx);
  assert.deepEqual(rows.map((r) => r.date), ['2026-11-18', '2026-11-20', '2026-11-22', '2026-11-24']);
  assert.ok(rows.every((r) => r.kind === 'task' && r.examId === 'X' && r.courseId === 'C1' && r.time === '20:00'));
});

test('templates: course organisation (tasks without a date), revision (30 min every other day), assignment (before its date), semester (goals)', () => {
  const org = m.builtinRows('course', P({ courseId: 'C2' }), ctx);
  assert.ok(org.length === 4 && org.every((r) => r.kind === 'task' && !r.date && r.courseId === 'C2'));
  assert.deepEqual(m.builtinRows('revision', P({ courseId: 'C2' }), ctx).map((r) => `${r.date}/${r.minutes}`), ['2026-11-19/30', '2026-11-21/30', '2026-11-23/30', '2026-11-25/30']);
  assert.deepEqual(m.builtinRows('assignment', P({ title: ' تقرير ', dueDate: '2026-11-21', courseId: 'C1' }), ctx).map((r) => r.date), ['2026-11-18', '2026-11-18', '2026-11-19', '2026-11-21']);
  assert.equal(m.builtinRows('assignment', P({ title: 'تقرير', dueDate: '2026-11-21', courseId: 'C1' }), ctx)[0].params.title, 'تقرير');
  const sem = m.builtinRows('semester', P({ semesterId: 'S' }), ctx);
  assert.ok(sem.length === 4 && sem.every((r) => r.kind === 'goal'));
});

test('templates: her week as a template and back (days of the week, courses that no longer exist dropped)', () => {
  const items = [
    { id: '1', planId: 'w', day: '2026-11-16', courseId: 'C1', lectureId: null, taskId: null, examId: null, title: 'مراجعة', plannedMinutes: 45, position: 0, status: 'planned', completedAt: null },
    { id: '2', planId: 'w', day: '2026-11-14', courseId: null, lectureId: null, taskId: null, examId: null, title: ' ', plannedMinutes: 2000, position: 0, status: 'done', completedAt: null },
    { id: '3', planId: 'x', day: '2026-11-21', courseId: null, lectureId: null, taskId: null, examId: null, title: 'next week', plannedMinutes: 30, position: 0, status: 'planned', completedAt: null },
  ];
  const tpl = m.templateFromWeek(items, '2026-11-14');
  assert.deepEqual(tpl, [{ day: 0, title: '—', minutes: 720, course: null }, { day: 2, title: 'مراجعة', minutes: 45, course: 'C1' }]);
  const back = m.userTemplateRows({ id: 't', name: 'x', kind: 'week', items: [...tpl, { day: 6, title: 'z', minutes: 30, course: 'GONE' }], createdAt: 'x' }, '2026-11-21', C);
  assert.deepEqual(back.map((r) => `${r.date}|${r.title}|${r.minutes}|${r.courseId}`), ['2026-11-21|—|720|null', '2026-11-23|مراجعة|45|C1', '2026-11-27|z|30|null']);
});

test('templates: the preview — leave a row out, edit it, validation; weeks of the chosen items; template names', () => {
  const d = m.draftOf({ kind: 'item', titleKey: 'x', params: {}, date: '2026-11-19', time: '', minutes: 30, courseId: 'C1', examId: null }, 'مراجعة');
  assert.deepEqual(m.draftErrors(d), {});
  assert.deepEqual(m.draftErrors({ ...d, title: ' ', minutes: '3', date: 'x' }), { title: 'title', date: 'date', minutes: 'minutes' });
  assert.deepEqual(m.draftErrors({ ...d, include: false, title: '' }), {}, 'a row left out is not checked');
  const t = m.draftOf({ kind: 'task', titleKey: 'x', params: {}, date: '', time: '', minutes: 0, courseId: null, examId: null }, 'مهمة');
  assert.deepEqual(m.draftErrors(t), {}); assert.deepEqual(m.draftErrors({ ...t, time: '20:00' }), { date: 'date' });
  assert.equal(m.anyErrors([d, { ...t, title: '' }]), true);
  assert.deepEqual(m.weeksOf([d, { ...d, date: '2026-11-22' }, { ...d, include: false, date: '2026-12-01' }, t], (x) => (x < '2026-11-21' ? '2026-11-14' : '2026-11-21')), ['2026-11-14', '2026-11-21']);
  const existing = [{ id: 'a', name: 'أسبوعي', kind: 'week', items: [], createdAt: 'x' }];
  assert.equal(m.templateNameError(' أسبوعي ', existing), 'nameTaken'); assert.equal(m.templateNameError('', existing), 'name');
  assert.equal(m.templateNameError('x'.repeat(81), existing), 'nameLong'); assert.equal(m.templateNameError('جديد', existing), undefined);
});

test('ideas box: a task from an idea — the first line is the title (200 characters at most), the rest stays in the description', () => {
  assert.deepEqual(m.taskFromNote('  اسأل عن صيغة التقرير  '), { title: 'اسأل عن صيغة التقرير', description: '' });
  assert.deepEqual(m.taskFromNote('عنوان\nتفاصيل أكثر'), { title: 'عنوان', description: 'عنوان\nتفاصيل أكثر' });
  const long = m.taskFromNote('ك'.repeat(250));
  assert.equal(long.title.length, 200); assert.ok(long.title.endsWith('…')); assert.equal(long.description, 'ك'.repeat(250));
});

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} search, template and ideas rule tests passed`);
process.exit(failed ? 1 : 0);
