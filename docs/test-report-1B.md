# تقرير اختبارات المرحلة 1B

التاريخ: 2026-11-07 · Chrome بلا واجهة · بيئة بلا إنترنت (الخطوط تُستبدل بالبديل أثناء الاختبار).

## الملخص

- فحص الأنواع الصارم (بتعريفات React المبسّطة): **ناجح**
- الفحوص الثابتة: **6/6**
- اختبارات الوحدة: **17/17**
- اختبارات المتصفح للموقع العام (جديدة): **11/11**
- اختبارات نظام التصميم 1A (إعادة تشغيل للتأكد من عدم الانكسار): **12/12**

## اختبارات الموقع العام

| الاختبار | النتيجة | التفاصيل |
|---|---|---|
| Every route renders one h1 and a page title, with zero console errors/warnings | ناجح | home, subscribe, login, register, privacy, terms, design-system, notFound |
| Header navigation: section links scroll and move focus; page links navigate and mark aria-current | ناجح | scroll, focus, aria-current and browser Back work |
| Every internal link on home and subscribe points to an existing page or section | ناجح | 46 links checked |
| Mobile menu (360px): opens, focuses first link, Esc closes and returns focus, link navigates and closes | ناجح |  |
| Responsive: home and subscribe at 360 / 768 / 1280 / 1920 in light and dark — no horizontal scrolling | ناجح | 16 combinations, full-page screenshots for 360 and 1280 |
| English / LTR on every public page: dir=ltr, English title, no Arabic text left over | ناجح | language persists across navigation; 7 pages clean |
| Theme toggle and footer display settings (numerals, calendar) apply across the site | ناجح | mode light → dark; Arabic-Indic digits in year, steps and subscription page |
| Honesty: no prices, no phone/WhatsApp/email links, WhatsApp button explains why it is unavailable, auth pages have no fake forms | ناجح | WhatsApp reason announced: "رقم واتساب لم يُحدَّد بعد" |
| Accessibility structure on home and subscribe: landmarks, one h1, no skipped heading levels, named controls and images | ناجح | home, #subscribe |
| Keyboard on home: skip link first and moves focus to main; every Tab stop shows a focus indicator | ناجح | 59 focus stops |
| Product tour tabs (RTL arrows) and FAQ accordion work from the keyboard | ناجح |  |

## اختبارات الوحدة

| الاختبار | النتيجة |
|---|---|
| router: empty hash → home | ناجح |
| router: #subscribe → page | ناجح |
| router: #faq → home section | ناجح |
| router: #design-system → gallery | ناجح |
| router: unknown → notFound | ناجح |
| router: skip-link #main → home (not 404) | ناجح |
| whatsapp: valid international number | ناجح |
| whatsapp: local number with leading 0 rejected | ناجح |
| whatsapp: empty rejected | ناجح |
| whatsapp: too long rejected | ناجح |
| format: year without grouping (latn) | ناجح |
| format: year without grouping (arab) | ناجح |
| format: decimal 2 digits | ناجح |
| format: Hijri date has era marker | ناجح |
| validation: all errors | ناجح |
| validation: valid input | ناجح |
| validation: Arabic letters + digits accepted | ناجح |

## اختبارات 1A المعاد تشغيلها

| الاختبار | النتيجة |
|---|---|
| Page loads with zero console errors or warnings (incl. missing i18n keys and buttons without actions) | ناجح |
| Responsive at 360 / 768 / 1280 / 1920 in light and dark — no horizontal scrolling | ناجح |
| Colour contrast meets WCAG AA in 2 modes × 4 colour themes | ناجح |
| Keyboard: Tab reaches controls in order, each with a visible focus indicator; skip link first | ناجح |
| Dialog: focus moves inside, Tab is trapped, Esc closes, focus returns to the opener | ناجح |
| Tabs follow reading direction (RTL: ← = next) and Menu supports arrows/Esc | ناجح |
| Every form control and button has an accessible name; heading levels never skip | ناجح |
| Form: errors on empty submit with focus on first invalid field; success; simulated failure; double-click submits once | ناجح |
| Switch to English: dir=ltr, lang=en, no Arabic text left except the language/numeral options | ناجح |
| Numerals (١٢٣) and Hijri calendar switch apply to formatted dates and numbers | ناجح |
| Brand name is configurable from one place and updates everywhere | ناجح |
| Directional icons mirror in RTL and not in LTR | ناجح |

## لم يُختبر بعد

- فحص الأنواع بتعريفات React الرسمية (يحتاج `npm install` بإنترنت).
- Safari وFirefox وأجهزة جوال حقيقية وقارئ شاشة حقيقي وأداة axe.
- الصفحة المنشورة داخل Claude (الحزمة نفسها المختبرة، لكن لا يمكنني فتح الرابط من هذه البيئة).
- عرض قنوات واتساب بعد إدخال أرقام حقيقية: منطق إنشاء الرابط مختبر بوحدات، لكن شكل البطاقات بأرقام فعلية لم يُعرض لأننا لا نعرض أرقاماً مختلقة.

## ملاحظة على لقطات الشاشة

في اللقطات الكاملة للصفحة يظهر الرأس الثابت في منتصف الصورة أحياناً؛ هذا أثر لطريقة التصوير بعد التمرير إلى إعدادات التذييل، وليس خللاً في الصفحة.