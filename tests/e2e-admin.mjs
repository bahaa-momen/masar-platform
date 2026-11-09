// Phase 1E end-to-end tests: admin dashboard sections, permissions per role, every function,
// audit logging, privacy (§5.3), integration with the 1C session / student app, a11y basics, mobile.
import fs from 'node:fs';
import { startStudentHarness, assert, enterApp, storageSnapshot } from './student-harness.mjs';

const h = await startStudentHarness();
const shots = 'reports/screenshots/1e';
fs.mkdirSync(shots, { recursive: true });

const go = async (page, hash) => { await page.evaluate((x) => { window.location.hash = x; }, hash); await page.waitForTimeout(120); };
const actAs = async (page, id) => { await page.selectOption('[data-testid=act-as] select', id); await page.waitForTimeout(80); };
const text = (page) => page.evaluate(() => document.body.innerText);
const toastText = (page) => page.evaluate(() => [...document.querySelectorAll('.ui-toast')].map((x) => x.textContent).join(' | '));
const lockedNav = (page) => page.$$eval('.ad-sidebar .ad-nav__link.is-locked', (l) => l.map((a) => a.dataset.section));
const auditActions = async (page) => { await go(page, '#admin/audit'); return page.$$eval('[data-audit]', (l) => l.map((x) => x.getAttribute('data-audit'))); };
const ACADEMIC = ['DEMO-', 'هياكل البيانات', 'Data Structures', 'Discrete', 'الرياضيات المتقطعة'];

await h.test('AD-01: #admin redirects to the first section, owns its title, shows the simulation strip and the server-side note (P1-18)', async () => {
  const { page, logs, close } = await h.open('#admin');
  await page.waitForSelector('[data-testid=admin-app]');
  assert(page.url().endsWith('#admin/overview'), `url ${page.url()}`);
  const title = await page.title();
  assert(/النظرة التشغيلية/.test(title) && /لوحة الإدارة/.test(title), `title ${title}`);
  const strip = await page.textContent('[data-testid=admin-sim-strip]');
  assert(/الخادم/.test(strip) && /محاكاة/.test(strip), 'strip');
  assert(await page.$('.st-app') === null, 'student shell must not render');
  await page.screenshot({ path: `${shots}/overview-owner.png`, fullPage: true });
  assert(!logs.length, logs.join(' | '));
  await close();
});

await h.test('AD-02: owner sees every section; exceptional access is locked for everyone (D-05)', async () => {
  const { page, close } = await h.open('#admin/overview');
  eqArr(await lockedNav(page), ['access']);
  await go(page, '#admin/access');
  await page.waitForSelector('[data-testid=pending-section]');
  assert(/D-05/.test(await text(page)), 'D-05 text');
  await close();
});

function eqArr(a, b) { assert(JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); }

await h.test('AD-03: each role sees exactly its sections (owner / admin / supervisors / new supervisor)', async () => {
  const { page, close } = await h.open('#admin/overview');
  await actAs(page, 'stf-admin');
  eqArr(await lockedNav(page), ['staff', 'audit', 'settings', 'access']);
  await actAs(page, 'stf-sup-support');
  eqArr(await lockedNav(page), ['overview', 'students', 'subscriptions', 'staff', 'audit', 'settings', 'access']);
  await actAs(page, 'stf-sup-subs');
  eqArr(await lockedNav(page), ['support', 'feedback', 'staff', 'audit', 'settings', 'access']);
  await actAs(page, 'stf-sup-new');
  eqArr(await lockedNav(page), ['overview', 'students', 'subscriptions', 'support', 'feedback', 'staff', 'audit', 'settings', 'access']);
  await close();
});

await h.test('AD-04: direct navigation to a forbidden section shows ForbiddenState and no data', async () => {
  const { page, close } = await h.open('#admin/overview');
  await actAs(page, 'stf-sup-support');
  for (const s of ['students', 'students/stu-s01', 'subscriptions', 'staff', 'audit', 'settings']) {
    await go(page, `#admin/${s}`);
    await page.waitForSelector('[data-testid=forbidden]');
    const t = await text(page);
    assert(!t.includes('leen@student.example') && !t.includes('Leen'), `data leaked on ${s}`);
  }
  await page.screenshot({ path: `${shots}/forbidden-supervisor.png` });
  await close();
});

await h.test('AD-05: a bare #admin for a limited role goes to its first allowed section', async () => {
  const { page, close } = await h.open('#admin/overview');
  await actAs(page, 'stf-sup-support');
  await go(page, '#admin');
  await page.waitForTimeout(150);
  assert(page.url().endsWith('#admin/support'), page.url());
  await close();
});

await h.test('AD-06: acting as a student shows no admin section at all', async () => {
  const { page, close } = await h.open('#admin/students');
  await actAs(page, 'student');
  const t = await text(page);
  assert(/ليست للطلاب/.test(t), 'student forbidden text');
  assert(!t.includes('leen@student.example'), 'no student list');
  eqArr((await lockedNav(page)).length, 10);
  await page.screenshot({ path: `${shots}/act-as-student.png` });
  await close();
});

await h.test('AD-07: add a student — validation, duplicate email, success, audit (who/when)', async () => {
  const { page, close } = await h.open('#admin/students');
  await page.click('[data-testid=add-student]');
  await page.click('[data-testid=add-student-submit]');
  assert(await page.$$eval('.ui-field.has-error', (l) => l.length) >= 2, 'required errors');
  await page.fill('.ui-modal input[name=name]', 'طالب اختبار');
  await page.fill('.ui-modal input[name=email]', 'leen@student.example');
  await page.click('[data-testid=add-student-submit]');
  await page.waitForTimeout(100);
  assert(/مستخدم بالفعل/.test(await page.textContent('.ui-modal')), 'duplicate error shown');
  await page.fill('.ui-modal input[name=email]', 'test.one@student.example');
  await page.fill('.ui-modal input[name=phone]', '+970 599 000 111');
  await page.check('.ui-modal input[name=activate]', { force: true });
  await page.click('[data-testid=add-student-submit]');
  await page.waitForTimeout(150);
  assert(!(await page.$('.ui-modal')), 'dialog closed');
  assert((await text(page)).includes('test.one@student.example'), 'row added');
  const acts = await auditActions(page);
  assert(acts.includes('student.create') && acts.includes('sub.activate'), acts.join());
  await close();
});

await h.test('AD-08: opening a student card logs "admin access" and shows the account card only (§5.3)', async () => {
  const { page, close } = await h.open('#admin/students/stu-s01');
  await page.waitForSelector('[data-testid=account-card]');
  const t = await text(page);
  for (const w of ACADEMIC) assert(!t.includes(w), `academic text ${w}`);
  const html = await page.content();
  for (const w of ACADEMIC) assert(!html.includes(w), `academic html ${w}`);
  assert(await page.$('[data-testid=privacy-note]'), 'privacy note');
  await page.screenshot({ path: `${shots}/student-card.png`, fullPage: true });
  const acts = await auditActions(page);
  eqArr(acts.filter((a) => a === 'student.open').length, 1);
  await close();
});

await h.test('AD-09: suspend then reactivate a student account (with reason)', async () => {
  const { page, close } = await h.open('#admin/students/stu-s03');
  await page.click('[data-action=suspend]');
  await page.fill('.ui-modal textarea[name=reason]', 'مراجعة');
  await page.click('[data-testid=suspend-confirm]');
  await page.waitForSelector('[data-action=reactivate]');
  assert(/موقوف/.test(await page.textContent('[data-testid=account-card]')), 'suspended badge');
  await page.click('[data-action=reactivate]');
  await page.waitForSelector('[data-action=suspend]');
  const acts = await auditActions(page);
  assert(acts.includes('student.suspend') && acts.includes('student.reactivate'), acts.join());
  await close();
});

await h.test('AD-10: permanent delete is owner-only with two confirmations; the audit log keeps the record', async () => {
  const { page, close } = await h.open('#admin/students/stu-s07');
  await actAs(page, 'stf-admin');
  assert(await page.getAttribute('[data-action=delete]', 'aria-disabled') === 'true', 'admin cannot delete');
  await actAs(page, 'stf-owner');
  await page.click('[data-action=delete]');
  await page.click('[data-testid=delete-step1]');
  assert(await page.getAttribute('[data-testid=delete-confirm]', 'aria-disabled') === 'true', 'final button waits for email');
  await page.click('[data-testid=delete-confirm]', { force: true });
  assert(await page.$('.ui-modal'), 'still open');
  await page.fill('.ui-modal input[name=confirmEmail]', 'tala@student.example');
  await page.click('[data-testid=delete-confirm]');
  await page.waitForTimeout(150);
  assert(page.url().endsWith('#admin/students'), page.url());
  assert(!(await text(page)).includes('tala@student.example'), 'row removed');
  const acts = await auditActions(page);
  assert(acts.includes('student.delete') && acts.includes('student.open'), acts.join());
  await close();
});

await h.test('AD-11: subscriptions — filters by D-04 state, renew a read-only one, extend, deactivate, history', async () => {
  const { page, close } = await h.open('#admin/subscriptions');
  await page.selectOption('select[name=filter]', 'readOnly');
  const rows = await page.$$eval('.ui-table tbody tr', (l) => l.length);
  eqArr(rows, 1);
  await page.click('[data-manage]');
  await page.waitForSelector('[data-testid=sub-manage]');
  await page.click('[data-testid=sub-manage] [data-action=renew]');
  await page.fill('.ui-modal input[name=days]', '0');
  assert(await page.$('.ui-modal input[name=days][aria-invalid=true]'), 'zero days is flagged');
  await page.click('[data-testid=sub-confirm]');
  assert(!/جُدّد/.test(await toastText(page)), 'nothing renewed with 0 days');
  await page.fill('input[name=days]', '45');
  await page.click('[data-testid=sub-confirm]');
  await page.waitForTimeout(150);
  assert(/جُدّد/.test(await toastText(page)), await toastText(page));
  await page.keyboard.press('Escape');
  await page.selectOption('select[name=filter]', 'readOnly');
  eqArr(await page.$$eval('.ui-table tbody tr td .ui-state', (l) => l.length), 1); // empty state row
  await page.selectOption('select[name=filter]', 'locked');
  await page.click('[data-manage]');
  await page.click('[data-testid=sub-manage] [data-action=extend]');
  await page.fill('input[name=days]', '10');
  await page.click('[data-testid=sub-confirm]');
  await page.waitForTimeout(120);
  await page.click('[data-testid=sub-manage] [data-action=deactivate]');
  await page.click('[data-testid=sub-confirm]');
  await page.waitForTimeout(120);
  const hist = await page.textContent('[data-testid=sub-manage]');
  assert(/تمديد/.test(hist) && /إلغاء/.test(hist), 'history shows extend and deactivate');
  await page.screenshot({ path: `${shots}/subscription-manage.png` });
  await page.keyboard.press('Escape');
  const acts = await auditActions(page);
  for (const a of ['sub.renew', 'sub.extend', 'sub.deactivate']) assert(acts.includes(a), a);
  await close();
});

await h.test('AD-12: a supervisor granted "renew" can renew but suspend is unavailable with a reason; the audit names them', async () => {
  const { page, close } = await h.open('#admin/subscriptions');
  await actAs(page, 'stf-sup-subs');
  await page.click('[data-manage=sub-s01]');
  const suspend = await page.$('[data-testid=sub-manage] [data-action=suspend]');
  assert(await suspend.getAttribute('aria-disabled') === 'true', 'suspend disabled');
  assert(/subscriptions|الاشتراكات/.test(await suspend.getAttribute('title')), 'reason');
  await page.click('[data-testid=sub-manage] [data-action=renew]');
  await page.click('[data-testid=sub-confirm]');
  await page.waitForTimeout(120);
  await page.keyboard.press('Escape');
  await actAs(page, 'stf-owner');
  await go(page, '#admin/audit');
  const row = await page.$eval('[data-audit="sub.renew"]', (el) => el.closest('tr').textContent);
  assert(/عمر حداد/.test(row), row);
  await close();
});

await h.test('AD-13: support — internal note (status unchanged), public reply (waiting), assign, closed blocks replies', async () => {
  const { page, close } = await h.open('#admin/support/tk-1');
  await page.fill('textarea[name=body]', 'ملاحظة للفريق');
  await page.check('input[name=internal]', { force: true });
  await page.click('[data-testid=send-reply]');
  await page.waitForTimeout(100);
  assert(await page.$('[data-testid=thread] [data-internal]'), 'internal message flagged');
  assert(await page.inputValue('select[name=ticketStatus]') === 'open', 'status unchanged');
  await page.fill('textarea[name=body]', 'مرحبًا، جرّب مرة أخرى.');
  await page.click('[data-testid=send-reply]');
  await page.waitForTimeout(100);
  assert(await page.inputValue('select[name=ticketStatus]') === 'pending', 'status pending');
  await page.selectOption('select[name=assignee]', 'stf-sup-support');
  await page.waitForTimeout(80);
  await page.selectOption('select[name=ticketStatus]', 'closed');
  await page.waitForTimeout(80);
  assert(await page.getAttribute('[data-testid=send-reply]', 'aria-disabled') === 'true', 'reply blocked when closed');
  await page.screenshot({ path: `${shots}/ticket.png`, fullPage: true });
  const acts = await auditActions(page);
  for (const a of ['ticket.note', 'ticket.reply', 'ticket.assign', 'ticket.status']) assert(acts.includes(a), a);
  await close();
});

await h.test('AD-14: feedback — filter by type, change status; read-only for a supervisor without manage', async () => {
  const { page, close } = await h.open('#admin/feedback');
  await page.selectOption('select[name=type]', 'bug');
  eqArr(await page.$$eval('[data-testid=feedback-item]', (l) => l.length), 2);
  await page.selectOption('select[name="fb-fb-7"]', 'reviewed');
  await page.waitForTimeout(80);
  assert(/حُدّثت/.test(await toastText(page)), 'toast');
  await actAs(page, 'stf-sup-support'); // feedback.view only
  assert(await page.$eval('select[name="fb-fb-7"]', (s) => s.disabled), 'disabled without manage');
  await close();
});

await h.test('AD-15: staff — create a supervisor, grant support access, the new role works at once; deny for admin', async () => {
  const { page, close } = await h.open('#admin/staff');
  await page.click('[data-testid=add-staff]');
  await page.fill('.ui-modal input[name=name]', 'مشرف جديد');
  await page.fill('.ui-modal input[name=email]', 'new.sup@staff.example');
  await page.click('[data-testid=add-staff-submit]');
  await page.waitForTimeout(100);
  const link = await page.$('a:has-text("مشرف جديد")');
  await link.click();
  await page.waitForSelector('[data-testid=perm-matrix]');
  assert(await page.getAttribute('[data-testid=save-perms]', 'aria-disabled') === 'true', 'nothing to save yet');
  for (const k of ['tickets.view', 'tickets.reply']) await page.click(`[data-perm="${k}"] [role=switch], [data-perm="${k}"] input[type=checkbox]`, { force: true });
  await page.click('[data-testid=save-perms]');
  await page.waitForTimeout(100);
  const fixed = await page.$$eval('[data-perm].is-fixed', (l) => l.map((x) => x.dataset.perm));
  assert(fixed.includes('audit.view') && fixed.includes('access.exceptional'), fixed.join());
  await page.screenshot({ path: `${shots}/staff-permissions.png`, fullPage: true });
  const id = page.url().split('/').pop();
  await actAs(page, decodeURIComponent(id));
  await go(page, '#admin/support');
  assert(!(await page.$('[data-testid=forbidden]')), 'support open for the new supervisor');
  await actAs(page, 'stf-owner');
  await go(page, '#admin/staff/stf-admin');
  await page.click('[data-perm="users.suspend"] [role=switch], [data-perm="users.suspend"] input[type=checkbox]', { force: true });
  await page.click('[data-testid=save-perms]');
  await page.waitForTimeout(80);
  await actAs(page, 'stf-admin');
  await go(page, '#admin/students/stu-s01');
  assert(await page.getAttribute('[data-action=suspend]', 'aria-disabled') === 'true', 'denied key takes effect');
  await close();
});

await h.test('AD-16: deactivating staff locks them out and clears their tickets', async () => {
  const { page, close } = await h.open('#admin/staff/stf-sup-support');
  await page.click('[data-action=toggle-active]');
  await page.waitForTimeout(80);
  await actAs(page, 'stf-sup-support');
  assert(/معطّل/.test(await text(page)), 'inactive page');
  await actAs(page, 'stf-owner');
  await go(page, '#admin/support/tk-2');
  assert(await page.inputValue('select[name=assignee]') === '', 'assignment cleared');
  await go(page, '#admin/staff/stf-owner');
  assert(await page.getAttribute('[data-action=toggle-active]', 'aria-disabled') === 'true', 'owner fixed');
  await close();
});

await h.test('AD-17: contact — invalid number refused, valid number shows a WhatsApp preview; supervisors change only their availability', async () => {
  const { page, requests, close } = await h.open('#admin/contact');
  const card = '[data-testid="contact-stf-admin"]';
  await page.fill(`${card} input[name=whatsapp]`, '0599123456');
  await page.click(`${card} [data-testid=save-contact]`);
  await page.waitForTimeout(80);
  assert(await page.$(`${card} .ui-field.has-error`), 'invalid number error');
  await page.fill(`${card} input[name=whatsapp]`, '+970 599 123 456');
  await page.click(`${card} [data-testid=save-contact]`);
  await page.waitForTimeout(100);
  const href = await page.getAttribute('[data-testid="preview-stf-admin"] a', 'href');
  assert(href.startsWith('https://wa.me/970599123456?text='), href);
  assert(!requests.some((r) => r.url.includes('wa.me')), 'nothing was opened or fetched');
  await actAs(page, 'stf-sup-new');
  await page.waitForSelector('[data-testid=own-availability]');
  eqArr(await page.$$eval('[data-testid^=contact-]', (l) => l.length), 0);
  await page.screenshot({ path: `${shots}/contact-own.png` });
  await close();
});

await h.test('AD-18: settings — platform name applies live across the preview; reminder days validated; 72 h is fixed', async () => {
  const { page, close } = await h.open('#admin/settings');
  assert(/D-04/.test(await page.textContent('[data-testid=readonly-fixed]')), '72 h fixed');
  assert(!(await page.$('[data-testid=readonly-fixed] input')), 'not editable');
  for (const d of [7, 3, 1]) await page.uncheck(`input[name=rem-${d}]`, { force: true });
  await page.click('[data-testid=save-settings]');
  await page.waitForTimeout(80);
  assert(/خمسة/.test(await text(page)), 'reminder error');
  await page.check('input[name=rem-14]', { force: true });
  await page.fill('input[name=platformName]', 'منصة اختبار');
  await page.click('[data-testid=save-settings]');
  await page.waitForTimeout(120);
  assert((await page.textContent('.ad-sidebar__name')) === 'منصة اختبار', 'sidebar name');
  assert((await page.title()).includes('منصة اختبار'), 'title');
  await go(page, '#admin/subscriptions');
  assert(/14/.test(await page.textContent('.ad-page-head__desc')) || /١٤/.test(await page.textContent('.ad-page-head__desc')), 'longest reminder day drives "ending soon"');
  await go(page, '#home');
  await page.waitForTimeout(150);
  assert((await text(page)).includes('منصة اختبار'), 'public site uses the new name');
  await close();
});

await h.test('AD-19: the audit log is read-only (no edit/delete controls) and owner-only', async () => {
  const { page, close } = await h.open('#admin/students/stu-s01');
  await go(page, '#admin/audit');
  const buttons = await page.$$eval('.ad-main .ui-table button, .ad-main .ui-table input', (l) => l.length);
  eqArr(buttons, 0);
  await actAs(page, 'stf-admin');
  assert(await page.$('[data-testid=forbidden]'), 'admin cannot see audit');
  await close();
});

await h.test('AD-20: integration — a pending 1C session appears in Students; activating it opens the student app', async () => {
  const { page, close } = await h.open('#app');
  await enterApp(page, 'pending', 'pending');
  await go(page, '#admin/students');
  await page.waitForSelector('a[href="#admin/students/stu-linked"]');
  await go(page, '#admin/students/stu-linked');
  await page.waitForSelector('[data-testid=linked-note]');
  await page.click('[data-action=activate]');
  await page.click('[data-testid=sub-confirm]');
  await page.waitForTimeout(150);
  await go(page, '#app/home');
  await page.waitForSelector('[data-testid=student-app]');
  await close();
});

await h.test('AD-21: integration — renewing a read-only session restores full access; suspending the account shows the suspended gate', async () => {
  const { page, close } = await h.open('#app');
  await enterApp(page, 'readOnly');
  assert(/قراءة فقط/.test(await page.textContent('.st-status')), 'read-only banner before');
  await go(page, '#admin/subscriptions');
  await page.click('[data-manage=sub-linked]');
  assert(await page.getAttribute('[data-testid=sub-manage] [data-action=suspend]', 'aria-disabled') === 'true', 'subscription suspend not wired for the session (Phase 10)');
  await page.click('[data-testid=sub-manage] [data-action=renew]');
  await page.click('[data-testid=sub-confirm]');
  await page.waitForTimeout(150);
  await page.keyboard.press('Escape');
  await go(page, '#app/home');
  await page.waitForSelector('[data-testid=student-app]');
  assert(!/قراءة فقط/.test(await page.textContent('.st-status')), 'full access after renewal: no read-only banner');
  await go(page, '#admin/students/stu-linked');
  await page.click('[data-action=suspend]');
  await page.click('[data-testid=suspend-confirm]');
  await page.waitForTimeout(120);
  await go(page, '#app/home');
  await page.waitForSelector('[data-testid=app-gate][data-screen=suspended]');
  await go(page, '#admin/students/stu-linked');
  assert(await page.getAttribute('[data-action=delete]', 'aria-disabled') === 'true', 'session account cannot be deleted');
  await page.click('[data-action=reactivate]');
  await page.waitForTimeout(120);
  await go(page, '#app/home');
  await page.waitForSelector('[data-testid=student-app]');
  await close();
});

await h.test('AD-22: no network beyond the preview files and nothing in browser storage after a full admin session', async () => {
  const { page, requests, close } = await h.open('#admin/overview');
  for (const s of ['students', 'students/stu-s01', 'subscriptions', 'support/tk-1', 'feedback', 'staff/stf-admin', 'contact', 'audit', 'settings', 'access', 'nope']) await go(page, `#admin/${s}`);
  const foreign = requests.filter((r) => !r.url.startsWith(h.base) && !/fonts\.(googleapis|gstatic)/.test(r.url));
  assert(!foreign.length, foreign.map((r) => r.url).join());
  assert(!requests.some((r) => r.method !== 'GET'), 'only GET');
  const st = await storageSnapshot(page);
  assert(Object.values(st).every((v) => v === 0), JSON.stringify(st));
  await close();
});

await h.test('AD-23: the in-memory state is lost on reload and can be reset', async () => {
  const { page, close } = await h.open('#admin/students/stu-s04');
  await page.reload();
  await page.waitForSelector('[data-testid=admin-app]');
  await go(page, '#admin/audit');
  // Reload clears the previous session; only the "admin access" logged by the reload itself may be present.
  const after = await page.$$eval('[data-audit]', (l) => l.length);
  assert(after <= 1, `audit after reload: ${after}`);
  await page.click('button:has-text("إعادة البيانات التجريبية")');
  await page.click('.ui-modal button.ui-btn--danger');
  await page.waitForTimeout(100);
  eqArr(await page.$$eval('[data-audit]', (l) => l.length), 0);
  await close();
});

await h.test('AD-24: English and LTR; unknown admin page; Escape closes dialogs and returns focus', async () => {
  const { page, close } = await h.open('#admin/students');
  await page.click('.ad-topbar button:has-text("English")');
  await page.waitForTimeout(100);
  eqArr(await page.evaluate(() => document.documentElement.dir), 'ltr');
  assert((await page.textContent('#page-title')) === 'Students', await page.textContent('#page-title'));
  await page.focus('[data-testid=add-student]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.ui-modal');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  assert(!(await page.$('.ui-modal')), 'closed');
  eqArr(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'add-student');
  await go(page, '#admin/does-not-exist');
  assert(/not found/i.test(await page.textContent('#page-title')), 'not found');
  await page.screenshot({ path: `${shots}/english-notfound.png` });
  await close();
});

await h.test('AD-25: mobile (390 px) — section menu sheet, no horizontal overflow on any section', async () => {
  const { page, close } = await h.open('#admin/overview', { width: 390, height: 844 });
  const over = [];
  for (const s of ['overview', 'students', 'students/stu-s01', 'subscriptions', 'support/tk-2', 'feedback', 'staff/stf-sup-support', 'contact', 'audit', 'settings']) {
    await go(page, `#admin/${s}`);
    const w = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (w > 1) over.push(`${s}:${w}`);
  }
  assert(!over.length, over.join(', '));
  await page.click('.ad-topbar__menu');
  await page.waitForSelector('.ad-nav--sheet');
  await page.screenshot({ path: `${shots}/mobile-nav.png` });
  await page.click('.ad-nav--sheet a[data-section=support]');
  await page.waitForTimeout(100);
  assert(page.url().endsWith('#admin/support') && !(await page.$('.ui-modal')), 'navigated and closed');
  await go(page, '#admin/subscriptions');
  await page.screenshot({ path: `${shots}/mobile-subscriptions.png`, fullPage: true });
  await close();
});

await h.test('AD-26: accessibility basics — names for controls, unique ids, one h1, labelled landmarks, dark mode', async () => {
  const { page, close } = await h.open('#admin/overview');
  const issues = [];
  for (const s of ['overview', 'students', 'students/stu-s01', 'subscriptions', 'support/tk-2', 'feedback', 'staff/stf-sup-support', 'contact', 'audit', 'settings', 'access']) {
    await go(page, `#admin/${s}`);
    const r = await page.evaluate(() => {
      const out = [];
      const name = (el) => (el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(' ').map((i) => document.getElementById(i)?.textContent || '').join('').trim() || el.textContent || '').trim() || (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent?.trim()) || el.getAttribute('title') || el.closest('label')?.textContent?.trim();
      document.querySelectorAll('button, a[href], input, select, textarea, [role=switch]').forEach((el) => { if (el.type !== 'hidden' && !name(el)) out.push(`no name: ${el.outerHTML.slice(0, 80)}`); });
      const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
      ids.filter((x, i) => ids.indexOf(x) !== i).forEach((x) => out.push(`dup id ${x}`));
      if (document.querySelectorAll('h1').length !== 1) out.push(`h1 count ${document.querySelectorAll('h1').length}`);
      document.querySelectorAll('nav, aside').forEach((n) => { if (!n.getAttribute('aria-label')) out.push('unlabelled landmark'); });
      return out;
    });
    r.forEach((x) => issues.push(`${s}: ${x}`));
  }
  assert(!issues.length, issues.slice(0, 5).join(' | '));
  await page.click('.ad-topbar button[aria-label="الوضع الداكن"]');
  await go(page, '#admin/subscriptions');
  await page.screenshot({ path: `${shots}/dark-subscriptions.png` });
  await close();
});

await h.test('AD-27: regression — the student app and the account page are unchanged by visiting the dashboard', async () => {
  const { page, logs, close } = await h.open('#admin/overview');
  await go(page, '#app');
  await enterApp(page, 'active');
  await go(page, '#app/timetable');
  await page.waitForSelector('[data-testid=student-app]');
  await go(page, '#account');
  await page.waitForTimeout(150);
  assert(!(await page.$('[data-testid=admin-app]')), 'admin shell gone');
  assert(!logs.length, logs.join(' | '));
  await close();
});

const failed = await h.finish('reports/e2e-admin.json');
process.exit(failed ? 1 : 0);
