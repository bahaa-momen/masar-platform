# تقرير الفروق — المرحلتان 1E و1F

المرجع: نسخة ما قبل 1E (`backups/phase1-pre-1E-20261108-0034.tar.gz`). الفرق الكامل في `docs/diff-1E-1F.patch` (دون `dist/` و`reports/` و`docs/`).

## ملفات 1A–1D التي تغيّرت (11)، بالمواضع المعتمدة فقط
| الملف | التغيير | السبب |
|---|---|---|
| `src/config/routes.ts` | إضافة `'admin'` إلى `RouteName` و`routeNames` | مسار `#admin` (نظير D-29أ) |
| `src/preview/router.ts` | سطر واحد: `admin/` → مسار `admin` | المسارات المتداخلة للوحة |
| `src/preview/PreviewApp.tsx` | استيراد `AdminApp`، سطر توجيه، واستثناء `admin` من ضبط العنوان | اللوحة تدير هيكلها وعناوينها |
| `src/i18n/ar.json` · `en.json` | كتلة `"admin"` كاملة بعد كتلة `"student"` مباشرة؛ لا تغيير في غيرها | نصوص اللوحة (400 مفتاح) |
| `scripts/static-checks.mjs` | فحصان (15، 16) قبل `let failed = 0;` | لا بيانات أكاديمية في اللوحة؛ السجل بالإضافة فقط |
| `package.json` | الإصدار 0.5.0-1f، الوصف، `test:admin` و`test:qa`، وإضافة الاختبارات الجديدة إلى `test` | — |
| `src/features/app/pages/Timetable.tsx` | تقسيم سطر الوقت في خانة الجدول إلى بداية/نهاية | إصلاح R-1F-01 |
| `src/features/app/app.css` | كتلة CSS ملحقة في آخر الملف | إصلاح R-1F-01 |
| `CHANGELOG.md` · `README.md` | إضافة فقط؛ كل السطور الأصلية باقية بترتيبها | التوثيق |

التحقق الآلي: `node tests/diff-allowlist-1e.mjs <نسخة ما قبل 1E>` يتراجع عن هذه المواضع ويقارن بالأصل بايتاً ببايت. النتيجة: 11/11 ناجحة، 158 ملفاً دون تغيير.

ملاحظة: `tests/diff-allowlist.mjs` (فحص 1D) يقارن بنسخة ما قبل 1D، فلا يعرف تعديلات 1E ويُبلغ عنها. السلسلة مثبتة بالفحصين معاً: ما قبل 1D ← ما قبل 1E (تسليم 1D) ← الحالي (هذا الفحص).

## ملفات جديدة (23)
| المسار | المحتوى |
|---|---|
| `src/features/admin/AdminApp.tsx` | الهيكل، «تتصرف بصفة»، التوجيه، الحالات الممنوعة |
| `src/features/admin/model.ts` | الأدوار والمفاتيح والمصفوفة، كل الإجراءات، سجل التدقيق، حالة D-04 (دوال خالصة) |
| `src/features/admin/store.tsx` | الحالة في ذاكرة الصفحة، الربط بجلسة 1C |
| `src/features/admin/seed.json` · `seed.ts` | بيانات وهمية ثنائية اللغة (14 طالباً، 5 موظفين، 6 تذاكر، 8 ملاحظات) |
| `src/features/admin/nav.ts` · `ui.tsx` · `admin.css` | الأقسام وصلاحياتها، مكوّنات مشتركة، التنسيق |
| `src/features/admin/pages/*.tsx` (11) | الأقسام |
| `tests/unit-admin.mjs` · `e2e-admin.mjs` · `e2e-1f.mjs` · `diff-allowlist-1e.mjs` | الاختبارات وفحص المواضع |

## وثائق جديدة
`docs/test-report-1E.md`، `docs/test-report-1F.md`، `docs/phase1-final-report.md`، `docs/decision-update-2026-11-08-1E-1F-delivery.md`، `docs/manual-checklist-1E-1F.md`، هذا الملف، و`docs/diff-1E-1F.patch`.
