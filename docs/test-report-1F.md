# تقرير الفحص الشامل — المرحلة 1F

**الإصدار:** 0.5.0-1f · **التاريخ:** 2026-11-08 · **البيئة:** Chrome for Testing 153 (Playwright)، Node 20.

## 1. إعادة كل اختبارات المرحلة الأولى (الانحدار)
| المجموعة | المرحلة | النتيجة |
|---|---|---|
| `scripts/static-checks.mjs` | 1A–1E | 16/16 |
| `tests/unit.mjs` | 1A–1C | 47/47 |
| `tests/e2e.mjs` | 1A | 12/12 |
| `tests/e2e-public.mjs` | 1B | 11/11 |
| `tests/e2e-auth.mjs` | 1C | 17/17 |
| `tests/unit-student.mjs` | 1D | 52/52 |
| `tests/e2e-student.mjs` | 1D | 45/45 |
| `tests/e2e-student-files.mjs` | 1D | 22/22 |
| `tests/unit-admin.mjs` | 1E | 84/84 |
| `tests/e2e-admin.mjs` | 1E | 27/27 |
| `tests/e2e-1f.mjs` | 1F | 9/9 |
| `tests/g1-snapshots.mjs` (مزدوج مع نسخة ما قبل 1D) | 1A–1C | 48 لقطة متطابقة |
| فحص الأنواع (`tsconfig.offline.json`) | الكل | بلا أخطاء |
| **المجموع** | | **327 اختباراً + 16 فحصاً ثابتاً، كلها ناجحة** |

## 2. اختبارات 1F الجديدة
- ✅ QA-01: R-1F-01 — no timetable slot line overflows its box at six widths, in Arabic and English — 12 combinations, 18 slots each
- ✅ QA-02: every route renders in both languages with one h1, the right dir/lang and no console errors — 24 routes × 2 languages
- ✅ QA-03: full journey — public site → sign-in → student app → admin renews → account page; admin data survives leaving #admin
- ✅ QA-04: escaping — markup typed into names, replies and notes is shown as text, never as HTML
- ✅ QA-05: external links open in a new tab with rel=noopener; no request leaves the preview except the font stylesheet
- ✅ QA-06: performance — every admin and student section renders within 300 ms of navigation — median 22 ms, max 33 ms over 26 routes
- ✅ QA-07: memory — cycling through every section five times does not keep growing the JS heap — heap 5.1 → 5.7 MB after 4 more cycles
- ✅ QA-08: keyboard — the admin dashboard is usable without a mouse (skip link, act-as, navigation, dialogs)
- ✅ QA-09: the 1C account states still gate the student app after admin actions (D-04 regression) — readOnly, locked, suspended, pending

## 3. الأداء والحجم
| القياس | النتيجة | الحد |
|---|---|---|
| D-27: التحميل الأول بعد gzip-9 | **202.8 kB** (كان 169.5 kB في 1D؛ +33.3 kB للوحة الإدارة ونصوصها) | تنبيه 225 / هدف 250 / توقف 300 |
| زمن عرض أي قسم بعد التنقل (26 مساراً) | الوسيط 23 ms، الأقصى 37 ms | 300 ms |
| الذاكرة بعد 4 دورات على كل الأقسام | 5.1 → 5.7 MB | نمو < 8 MB |
| 500 إجراء على 5,014 طالباً (النموذج) | 36 ms | 3000 ms |
| حساب حالة D-04 لـ5,014 اشتراكاً | 1.8 ms | 100 ms |

**ملاحظة للمرحلة 2:** الحجم ما زال تحت حد التنبيه، لكن الهامش صار 22 kB. أقترح تقسيم الحزمة حسب المنطقة (العام/الطالب/الإدارة) عند الانتقال إلى Next.js، حيث يحدث ذلك تلقائياً لكل مسار.

## 4. الخصوصية والأمان
- لا طلب يخرج من المعاينة إلا ورقة خط Google (QA-05، AD-22)، وكل الطلبات GET.
- لا شيء في localStorage أو sessionStorage أو IndexedDB أو Cache أو OPFS أو الكوكيز بعد جلسة كاملة (AD-22، QA-03).
- أي نص فيه وسوم HTML يُعرض نصاً ولا يُنفَّذ: الأسماء والردود واسم المنصة (QA-04). لا `eval` ولا `innerHTML` (الفحص الثابت 9).
- الروابط الخارجية (واتساب) تُفتح في نافذة جديدة مع `rel="noopener noreferrer"` (QA-05).
- لوحة الإدارة لا تستورد طبقة البيانات الأكاديمية ولا صفحات الطالب (الفحص الثابت 15)، ولا يظهر فيها أي نص أكاديمي (AD-08).
- سجل التدقيق لا يُكتب إلا بالإضافة (الفحص الثابت 16، AUD-1…5).
- لم يُنشأ أي اتصال بـSupabase أو أي خدمة خارجية، ولم يُرفع أو يُخزَّن أي ملف.

## 5. الوصول والتوافق
- كل عنصر تفاعلي له اسم، والمعرّفات فريدة، وعنوان h1 واحد، والمعالم موسومة (AD-26)، في 24 مساراً باللغتين مع الاتجاه الصحيح (QA-02).
- لوحة المفاتيح: رابط التخطي، المبدّل، التنقل، حصر التركيز في النوافذ، Escape يعيد التركيز (QA-08، AD-24).
- الجوال 390 px بلا تمرير أفقي في 10 صفحات (AD-25)؛ الوضع الداكن (AD-26).
- **لم يُختبر:** Firefox وSafari وأجهزة جوال حقيقية وقارئ شاشة حقيقي (المتصفح الوحيد المتوفر هنا Chrome). إصلاح R-1F-01 يستخدم استعلامات الحاوية (Chrome 105+، Safari 16+، Firefox 110+)؛ في المتصفحات الأقدم يعود الشكل كما كان في 1D.

## 6. أخطاء وُجدت في 1F وأُصلحت
| الرقم | الخطأ | الخطورة | الإصلاح | الاختبار |
|---|---|---|---|---|
| R-1F-01 | نصوص خانات الجدول الأسبوعي القصيرة تُقصّ (معروف من 1D) | تجميلي | الاسم بسطر واحد بنقاط، وقت البداية فقط في الخانات القصيرة أو الضيقة، والقاعة تُخفى عند ضيق الارتفاع | QA-01 (12 تركيبة) + 1D كاملة |
| R-1F-02 | حالة لوحة الإدارة تعود للبيانات التجريبية عند مغادرة `#admin` والعودة | متوسط (يكسر رحلة الربط) | حفظ الحالة في ذاكرة الصفحة حتى إعادة التحميل | QA-03 |

لا أخطاء حرجة أو عالية الخطورة مفتوحة.

## 7. سلامة ملفات 1A–1D
`tests/diff-allowlist-1e.mjs` مقابل نسخة ما قبل 1E: 158 ملفاً بلا تغيير، و11 ملفاً تغيّرت في المواضع المعتمدة فقط (يعود كل منها لأصله بايتاً ببايت بعد التراجع عن تلك المواضع)، و23 ملفاً جديداً. التفاصيل في `docs/files-1E-1F.md` و`docs/diff-1E-1F.patch`.
