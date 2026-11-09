# تقرير اختبارات المرحلة 1E — لوحة الإدارة

**الإصدار:** 0.5.0-1f · **التاريخ:** 2026-11-08 · **البيئة:** Chrome for Testing 153 (Playwright)، Node 20، بلا إنترنت باستثناء خط Google المحجوب في الاختبارات.

## 1. ما نُفّذ
| البند (المرحلة 0 §2.3، §3، §5 / P1-18) | التنفيذ |
|---|---|
| هيكل منفصل `#admin` ومختلف بوضوح | شريط جانبي بلون العلامة، شريط علوي بخط سفلي، جداول مدمجة، قائمة أقسام منبثقة على الجوال |
| الأقسام حسب مفاتيح الصلاحيات نفسها | `model.ts`: `PERMISSIONS` (19 مفتاحاً)، `ROLE_DEFAULTS`، `GRANTABLE`، `OWNER_ONLY`، `permissionsOf`، `can` |
| مبدّل «تتصرف بصفة» موسوم محاكاة | المالك، المدير، 3 مشرفين بمنح مختلفة، أي موظف تضيفه، وطالب |
| عبارة أن الحماية الحقيقية من الخادم | شريط المحاكاة في كل صفحة + صفحة «غير متاح» + صفحة الصلاحيات |
| النظرة التشغيلية | أرقام مجمّعة فقط، تجديدات قادمة، الدعم، استخدام الميزات (أعداد تجريبية موسومة) |
| الطلاب | بحث، تصفية، إضافة مع التحقق، بطاقة الحساب (§5.3)، إيقاف/إعادة تفعيل بسبب، حذف نهائي للمالك بتأكيدين، المسؤول، من أنشأ ومتى |
| الاشتراكات | إنشاء/تفعيل/تجديد/تمديد/إيقاف/إلغاء، أي مدة 1–3650 يوماً (D-11)، تصفية بحالات D-04 (ينتهي قريباً/قراءة فقط/مقفل)، سجل `subscription_events`، ملاحظات إدارية، بلا أسعار |
| الدعم | تصفية، محادثة، رد للطالب، ملاحظات داخلية مميزة، إسناد لمن يملك صلاحية الرد، الحالة |
| الملاحظات | تقييمات/اقتراحات/أخطاء/طلبات، حالات، متوسط التقييم، لا نشر (`allow_public=false`) |
| المشرفون والصلاحيات (المالك فقط) | إنشاء، مصفوفة منح/منع لكل مفتاح، مفاتيح المالك وD-05 مقفلة، تعطيل/إعادة تفعيل |
| التواصل | أرقام واتساب والساعات والتوفر ورسالة البداية، معاينة البطاقة برابط واتساب؛ المشرف يغيّر توفّره فقط؛ لا أرقام مخترعة |
| سجل التدقيق (المالك فقط) | للقراءة فقط، تصفية بالنوع والمنفّذ، قبل/بعد |
| إعدادات المنصة (المالك فقط) | اسم المنصة (يُطبَّق فوراً)، أيام التذكير؛ 72 ساعة ثابتة (D-04c)؛ D-06/D-09/D-11 معروضة كمعلّقة |
| الوصول الاستثنائي | مقفل للجميع بانتظار D-05 |

## 2. نتائج الاختبارات
| المجموعة | النتيجة |
|---|---|
| `tests/unit-admin.mjs` | **84/84** |
| `tests/e2e-admin.mjs` | **27/27** |
| الفحوص الثابتة (منها 2 جديدان لـ1E) | 16/16 |

### 2.1 اختبارات الوحدة
- ✅ PERM-1: owner holds every key except the pending D-05 one
- ✅ PERM-2: admin has the ✅ keys of the matrix
- ✅ PERM-3: admin never has owner-only keys
- ✅ PERM-4: admin has no contact.manage by default (⚙️)
- ✅ PERM-5: a supervisor with no grants only changes own availability — got ["contact.own"], expected ["contact.own"]
- ✅ PERM-6: grants extend a supervisor
- ✅ PERM-7: a grant of an owner-only key is ignored
- ✅ PERM-8: a deny removes a default key
- ✅ PERM-9: a deactivated account has no permission — got 0, expected 0
- ✅ PERM-10: a student can do nothing
- ✅ PERM-11: supervisor cannot be granted contact.manage (admin only ⚙️)
- ✅ PERM-12: every action maps to a known key
- ✅ ACT-0: the sample covers every action type — got [], expected []
- ✅ ACT-1: a student is refused every action — got 24, expected 24
- ✅ ACT-2: a supervisor without grants may only change own availability — got ["contact.availability"], expected ["contact.availability"]
- ✅ ACT-3: the owner can run every action — got 24, expected 24
- ✅ ACT-4: admin is refused exactly the owner-only and ⚙️ actions (and someone else's availability) — got ["contact.availability","contact.message","contact.update","settings.update","staff.active","staff.create","staff.permissions","student.delete"], expected ["contact.availability","contact.message","contact.update","settings.update","staff.active","staff.create","staff.permissions","student.delete"]
- ✅ ACT-5: unknown action types are rejected
- ✅ ACT-6: reduce never mutates its input
- ✅ AUD-1: every successful action appends exactly one audit entry (student.create: two, account + subscription) — [2,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1]
- ✅ AUD-2: deleting a student keeps every earlier audit entry and adds one
- ✅ AUD-3: entries record actor, action, target and before/after
- ✅ AUD-4: opening a student file is logged as admin access — got ["student.open"], expected ["student.open"]
- ✅ AUD-5: no action type touches the audit log by name
- ✅ D04-1: more than 7 days left → active — got "active", expected "active"
- ✅ D04-2: 7 days left → expiring — got "expiring", expected "expiring"
- ✅ D04-3: 1 ms after expiry → readOnly — got "readOnly", expected "readOnly"
- ✅ D04-4: 71 h 59 m after expiry → readOnly — got "readOnly", expected "readOnly"
- ✅ D04-5: exactly 72 h after expiry → locked — got "locked", expected "locked"
- ✅ D04-6: suspended/deactivated/pending keep their stored state — got ["suspended","deactivated","pending"], expected ["suspended","deactivated","pending"]
- ✅ D04-7: same 72 h constant as lib/access (D-04c, not a setting) — got 259200000, expected 259200000
- ✅ D04-8: the seed covers every state — got ["active","deactivated","expiring","locked","pending","readOnly","suspended"], expected ["active","deactivated","expiring","locked","pending","readOnly","suspended"]
- ✅ SUB-1: renewing an expired subscription starts from now — got "2026-12-10T08:00:00.000Z", expected "2026-12-10T08:00:00.000Z"
- ✅ SUB-2: renewal restores full access (D-04) — got "active", expected "active"
- ✅ SUB-3: renewing an active subscription continues from its end — got "2027-04-24T08:00:00.000Z", expected "2027-04-24T08:00:00.000Z"
- ✅ SUB-4: extension adds days to the current end (even a past one) — got "2026-11-07T08:00:00.000Z", expected "2026-11-07T08:00:00.000Z"
- ✅ SUB-5: activating a pending subscription starts it now and activates the account — got ["active","2027-02-08T08:00:00.000Z","active"], expected ["active","2027-02-08T08:00:00.000Z","active"]
- ✅ SUB-6: re-activating a suspended subscription keeps its remaining time — got "2026-11-22T08:00:00.000Z", expected "2026-11-22T08:00:00.000Z"
- ✅ SUB-7: D-11 — any duration from 1 to 3650 days — got ["invalid","invalid","invalid",null], expected ["invalid","invalid","invalid",null]
- ✅ SUB-8: wrong-state actions are refused — got ["state","state","state"], expected ["state","state","state"]
- ✅ SUB-9: after deactivation a new subscription can be created
- ✅ SUB-10: only one live subscription per student
- ✅ SUB-11: every change writes a subscription_event with old/new end — got [["renew",true,"stf-owner"]], expected [["renew",true,"stf-owner"]]
- ✅ SUB-12: a supervisor granted renew can renew but not suspend — got [null,"forbidden"], expected [null,"forbidden"]
- ✅ STU-1: required/invalid fields are reported by field — got ["invalid","email","phone"], expected ["invalid","email","phone"]
- ✅ STU-2: duplicate email is refused (case-insensitive)
- ✅ STU-3: the new card records who created it and when — got ["stf-owner","2026-11-10T08:00:00.000Z","+970599123456","active"], expected ["stf-owner","2026-11-10T08:00:00.000Z","+970599123456","active"]
- ✅ STU-4: the new student gets an active subscription when asked
- ✅ STU-5: activating on creation needs subscriptions.manage too
- ✅ STU-6: deletion removes the account, its subscriptions, tickets, messages and feedback
- ✅ STU-7: deletion needs the exact email (second confirmation)
- ✅ STU-8: deletion is owner-only
- ✅ STU-9: the 1C session account cannot be deleted, nor its subscription suspended/deactivated — got ["linked","linked","linked"], expected ["linked","linked","linked"]
- ✅ STU-10: suspend then reactivate — got ["suspended","active"], expected ["suspended","active"]
- ✅ SUP-1: an internal note keeps the status and is flagged internal — got ["open",true,"ticket.note"], expected ["open",true,"ticket.note"]
- ✅ SUP-2: a public reply sets "waiting for student" — got "pending", expected "pending"
- ✅ SUP-3: closed tickets take no reply
- ✅ SUP-4: tickets go only to active staff who can reply
- ✅ FB-1: feedback status changes and stays private
- ✅ STF-1: owner-only and D-05 keys cannot be granted — got ["invalid","invalid","invalid","invalid"], expected ["invalid","invalid","invalid","invalid"]
- ✅ STF-2: grant and deny of the same key is refused
- ✅ STF-3: the owner cannot be restricted or deactivated
- ✅ STF-4: deactivating staff clears their ticket assignments
- ✅ STF-5: grants and denies take effect at once
- ✅ CON-1: an own-availability change by a supervisor on someone else is refused
- ✅ CON-2: WhatsApp numbers are validated and stored without "+" — got ["invalid","970599123456"], expected ["invalid","970599123456"]
- ✅ SET-1: reminder days are 1–5 unique values in 1..30, stored descending — got ["invalid","invalid",[7,3,1]], expected ["invalid","invalid",[7,3,1]]
- ✅ SET-2: an empty platform name means "use the default"
- ✅ SET-3: there is no setting for the read-only period (D-04c)
- ✅ SEED-1: student cards hold account fields only (§5.3) — no courses/notes/files/grades — id,name,email,phone,status,suspensionReason,createdAt,createdBy,responsible,storageMb,lastActiveAt
- ✅ SEED-2: no invented WhatsApp numbers
- ✅ SEED-3: sample emails use the reserved .example domain
- ✅ SEED-4: the audit log starts empty for each session
- ✅ SEED-5: every referenced staff/student id exists
- ✅ SEED-6: the seed does not reuse the 1D sample-student name (sentinel)
- ✅ NAV-1: #admin parses as the admin route — got "admin", expected "admin"
- ✅ NAV-2: nested admin paths stay on the admin route — got "admin", expected "admin"
- ✅ NAV-3: parseAdminHash — got [null,{"section":"students","id":null},{"section":"support","id":"tk-1"},null], expected [null,{"section":"students","id":null},{"section":"support","id":"tk-1"},null]
- ✅ NAV-4: #app routes are unaffected — got ["app","account","home"], expected ["app","account","home"]
- ✅ NAV-5: the exceptional-access section waits for D-05 — got [["access","D-05"]], expected [["access","D-05"]]
- ✅ I18N-ar: every dynamic admin key exists — got [], expected []
- ✅ I18N-en: every dynamic admin key exists — got [], expected []
- ✅ LOAD-1: 500 renewals over 5,014 students stay fast (31 ms < 3000 ms) and log 500 audit entries — 31.332615000000004 ms
- ✅ LOAD-2: D-04 view of 5,014 subscriptions (2.0 ms < 100 ms)

### 2.2 اختبارات المتصفح
- ✅ AD-01: #admin redirects to the first section, owns its title, shows the simulation strip and the server-side note (P1-18)
- ✅ AD-02: owner sees every section; exceptional access is locked for everyone (D-05)
- ✅ AD-03: each role sees exactly its sections (owner / admin / supervisors / new supervisor)
- ✅ AD-04: direct navigation to a forbidden section shows ForbiddenState and no data
- ✅ AD-05: a bare #admin for a limited role goes to its first allowed section
- ✅ AD-06: acting as a student shows no admin section at all
- ✅ AD-07: add a student — validation, duplicate email, success, audit (who/when)
- ✅ AD-08: opening a student card logs "admin access" and shows the account card only (§5.3)
- ✅ AD-09: suspend then reactivate a student account (with reason)
- ✅ AD-10: permanent delete is owner-only with two confirmations; the audit log keeps the record
- ✅ AD-11: subscriptions — filters by D-04 state, renew a read-only one, extend, deactivate, history
- ✅ AD-12: a supervisor granted "renew" can renew but suspend is unavailable with a reason; the audit names them
- ✅ AD-13: support — internal note (status unchanged), public reply (waiting), assign, closed blocks replies
- ✅ AD-14: feedback — filter by type, change status; read-only for a supervisor without manage
- ✅ AD-15: staff — create a supervisor, grant support access, the new role works at once; deny for admin
- ✅ AD-16: deactivating staff locks them out and clears their tickets
- ✅ AD-17: contact — invalid number refused, valid number shows a WhatsApp preview; supervisors change only their availability
- ✅ AD-18: settings — platform name applies live across the preview; reminder days validated; 72 h is fixed
- ✅ AD-19: the audit log is read-only (no edit/delete controls) and owner-only
- ✅ AD-20: integration — a pending 1C session appears in Students; activating it opens the student app
- ✅ AD-21: integration — renewing a read-only session restores full access; suspending the account shows the suspended gate
- ✅ AD-22: no network beyond the preview files and nothing in browser storage after a full admin session
- ✅ AD-23: the in-memory state is lost on reload and can be reset
- ✅ AD-24: English and LTR; unknown admin page; Escape closes dialogs and returns focus
- ✅ AD-25: mobile (390 px) — section menu sheet, no horizontal overflow on any section
- ✅ AD-26: accessibility basics — names for controls, unique ids, one h1, labelled landmarks, dark mode
- ✅ AD-27: regression — the student app and the account page are unchanged by visiting the dashboard

اللقطات: `reports/screenshots/1e/` (12 لقطة: النظرة التشغيلية، غير متاح للمشرف، صفة الطالب، بطاقة الطالب، إدارة الاشتراك، التذكرة، الصلاحيات، التواصل للمشرف، الإنجليزية، الجوال، الوضع الداكن).

## 3. أخطاء وُجدت أثناء 1E وأُصلحت
1. خانات أيام التذكير لم تكن تتغيّر: كانت دالة التحديث تقرأ `e.currentTarget` بعد انتهاء الحدث. صارت القيمة تُقرأ قبل التحديث.
2. أزرار الإجراءات في جدول الاشتراكات كانت مزدحمة وتختفي على الجوال: صار في كل صف زر «إدارة» يفتح نافذة فيها الحالة والإجراءات والسجل، وعمود الإجراءات بعد الحالة مباشرة.
3. اسم الطالب الأول في البيانات الوهمية كان يطابق اسم طالبة 1D المستخدم كعلامة في اختبارات الخصوصية؛ غُيّر.

## 4. حدود معروفة
- كل ما في اللوحة محاكاة في ذاكرة الصفحة: لا خادم ولا قاعدة بيانات ولا تخزين. تبقى البيانات أثناء التنقل وتعود عند إعادة التحميل.
- «تتصرف بصفة» لا يحمي شيئاً؛ الفرض الحقيقي بالصلاحيات نفسها في المرحلة 2 (RLS) والمرحلة 10.
- حساب الجلسة التجريبية يرتبط بحالات محاكاة 1C فقط: التجديد أو التمديد يعطيه 30 يوماً مهما كانت المدة المختارة، وإيقاف اشتراكه أو إلغاؤه غير مفعّل (أثرهما على الوصول يُعرّف في المرحلة 10).
- صفحة «الاشتراك» العامة ما زالت تقرأ `config/contact.ts` الفارغ؛ ربطها بأرقام اللوحة في المرحلة 10.
- استخدام الميزات في النظرة التشغيلية أعداد تجريبية ثابتة.
