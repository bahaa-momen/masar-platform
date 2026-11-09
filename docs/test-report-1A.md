# تقرير اختبارات المرحلة 1A

التاريخ: 2026-11-07 · المتصفح: Chrome (headless) · بيئة بلا إنترنت (الخطوط تُستبدل بالبديل أثناء الاختبار).

## الملخص

- فحص الأنواع الصارم (TypeScript strict، بتعريفات React المبسّطة): **ناجح**
- الفحوص الثابتة: **6/6 ناجحة**
- اختبارات المتصفح: **12/12 ناجحة**

## الفحوص الثابتة

| الفحص | النتيجة |
|---|---|
| No raw colours outside styles/tokens.css | ناجح |
| No physical left/right CSS (logical properties only) | ناجح |
| No hardcoded Arabic text in TS/TSX (all text in i18n files) | ناجح |
| ar.json and en.json have the same keys | ناجح |
| Every literal i18n key used in code exists | ناجح |
| Brand name only in config | ناجح |

## اختبارات المتصفح

| الاختبار | النتيجة | التفاصيل |
|---|---|---|
| Page loads with zero console errors or warnings (incl. missing i18n keys and buttons without actions) | ناجح | 30 interactive controls rendered |
| Responsive at 360 / 768 / 1280 / 1920 in light and dark — no horizontal scrolling | ناجح | 360/light, 360/dark, 768/light, 768/dark, 1280/light, 1280/dark, 1920/light, 1920/dark |
| Colour contrast meets WCAG AA in 2 modes × 4 colour themes | ناجح | 24 pairs × 8 combinations = 192 checks, all pass |
| Keyboard: Tab reaches controls in order, each with a visible focus indicator; skip link first | ناجح | 69 focus stops checked |
| Dialog: focus moves inside, Tab is trapped, Esc closes, focus returns to the opener | ناجح |  |
| Tabs follow reading direction (RTL: ← = next) and Menu supports arrows/Esc | ناجح |  |
| Every form control and button has an accessible name; heading levels never skip | ناجح | 66 controls named; one h1; no skipped heading levels |
| Form: errors on empty submit with focus on first invalid field; success; simulated failure; double-click submits once | ناجح | validation, focus, success, failure state and duplicate guard all behave |
| Switch to English: dir=ltr, lang=en, no Arabic text left except the language/numeral options | ناجح |  |
| Numerals (١٢٣) and Hijri calendar switch apply to formatted dates and numbers | ناجح | digits and Hijri era marker present |
| Brand name is configurable from one place and updates everywhere | ناجح |  |
| Directional icons mirror in RTL and not in LTR | ناجح |  |

## مشكلات اكتُشفت وأُصلحت أثناء الاختبار

1. نطاق حروف عربية في قاعدة التحقق من كلمة المرور حُفظ كحروف حرفية بدل رموز — أُصلح (اكتشفه فحص النصوص الثابتة).
2. وصف الشعار استخدم كلمة «مسار» كاسم عام فتطابق مع فحص اسم المنصة — أُعيدت الصياغة.
3. الأيقونات الاتجاهية كانت تعتمد على محدد CSS للأب `[dir]`؛ صارت تنعكس من حالة اللغة مباشرة (أكثر موثوقية وأنسب لـ Next.js).
4. خطأ في أداة الاختبار نفسها (حظر الخطوط كان يُسجَّل كخطأ، وقراءة النمط قبل انتهاء انتقال 0.01ms) — أُصلح في الاختبار، لا في المنتج.

## ما لم يُختبر بعد

- فحص الأنواع بتعريفات React الرسمية (`npm run typecheck`) — يحتاج `npm install` بإنترنت.
- أداة الوصولية axe وقارئ شاشة حقيقي (NVDA/VoiceOver) — الفحوص هنا آلية مخصّصة.
- متصفحا Safari وFirefox وأجهزة جوال حقيقية — الاختبار على Chrome بمقاسات جوال.
- الصفحة المنشورة داخل Claude: الحزمة نفسها المختبرة هنا، لكني لم أفتح الرابط المنشور بنفسي.

## لقطات الشاشة

في `reports/screenshots/`: 4 مقاسات × فاتح/داكن، ولقطة كاملة للجوال، ولقطة بالإنجليزية.