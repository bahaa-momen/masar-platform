# تقرير اختبارات المرحلة 1C (بعد تصحيحات التدقيق)

التاريخ: 2026-11-07 · الإصدار 0.3.1-1c · Chrome بلا واجهة · بيئة بلا إنترنت (الخطوط تُستبدل بالبديل أثناء الاختبار).

## الملخص (جولة واحدة كاملة بعد التصحيحات)

- فحص الأنواع بتعريفات React المبسّطة: **ناجح** · بالتعريفات الرسمية: **لم يُشغَّل** (غير متوفرة بلا إنترنت)
- الفحوص الثابتة: **7/7**
- الوحدة: **47/47**
- واجهات الحساب 1C: **17/17** (منها اختبار جديد للهيكل المقيّد)
- إعادة 1B: **11/11**
- إعادة 1A: **12/12**

## واجهات الحساب (1C)

| الاختبار | النتيجة | التفاصيل |
|---|---|---|
| Every account route renders one h1, a title, the "simulated" badge and note, and no console errors | ناجح | #login, #register, #forgot-password, #account |
| Login validation: empty submit flags both fields, focuses the first, links each message to its field; bad email message | ناجح | messages: "هذا الحقل مطلوب." / "هذا الحقل مطلوب." |
| Wrong credentials: one generic message that is identical for any email and never says whether the account exists | ناجح | تعذّر تسجيل الدخول —  — تحقّق من البريد الإلكتروني وكلمة المرور ثم أعد المحاولة. |
| Double submit is blocked: two fast clicks make exactly one simulated request | ناجح | طلبات محاكاة نُفّذت: 1; network error shown with retry advice |
| Each login outcome opens the right screen (active, ends soon, pending, suspended, read-only, locked) | ناجح | active, expiring, pending, suspended, readOnly, locked |
| Register (D-18): validation for every field, optional phone, then "pending activation" — never the app | ناجح | messages:  أدخل الرقم بالصيغة الدولية مع /  يجب أن تحتوي على حروف وأرقام  /  يجب ألا يقل عن 8 أحرف. |
| Forgot password: same neutral confirmation for any email, and says nothing is actually sent | ناجح |  |
| Read-only (first 72 h, D-04/D-04a): countdown and end time, export works as a labelled simulation, add/edit/delete unavailable with a reason | ناجح | الوقت المتبقي قبل إيقاف الوصول: 51 ساعة و59 دقيقة; export: "محاكاة: لا توجد بيانات حقيقية ولا تصدير فعلي في هذه المعاينة…" |
| Locked after 72 h (D-04b): status + renew + language/appearance + deletion request only — no content, no export | ناجح |  |
| Suspended (admin, separate from expiry): reason, contact supervisor, language/appearance only | ناجح |  |
| Simulation panel: apply to current session switches screens; "invalid"/"network" cannot be applied and say why; sign-out clears the session | ناجح |  |
| English / LTR on every account screen: no Arabic left over | ناجح | 4 pages + 6 account states clean |
| Numerals (١٢٣) and Hijri calendar apply to the countdown and dates | ناجح | الوقت المتبقي قبل إيقاف الوصول: ٥١ ساعة و٥٩ دقيقة |
| Responsive: login, register, read-only and locked at 360/768/1280/1920 in Arabic and English — no horizontal scrolling | ناجح | 32 combinations, screenshots at 360 and 1280 |
| No real services: no external requests and nothing written to browser storage during a full flow | ناجح | session is in memory only (gone after reload) |
| Accessibility and keyboard on login and register: one h1, no skipped levels, every control named; Tab order follows the form | ناجح | login Tab order: email → password → ui-input-toggle → #forgot-password → ui-btn |
| Restricted shell (audit fix 6.1): suspended and locked show no navigation, no public links and no extra settings; other states keep the full site shell | ناجح | suspended: acct-reason, acct-contact, acct-display / locked: acct-dates, acct-contact, acct-display, acct-delete; read-only/active/pending keep the full shell |

## الوحدة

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
| validation: optional phone empty is fine | ناجح |
| validation: international phone with spaces accepted | ناجح |
| validation: local phone with leading 0 rejected | ناجح |
| validation: phone with letters rejected | ناجح |
| validation: phone normalised to +digits | ناجح |
| router: #forgot-password → page | ناجح |
| router: #account → page | ناجح |
| duration: 52 h 10 min (en) | ناجح |
| duration: Arabic-Indic digits | ناجح |
| duration: under a minute → 0 minutes | ناجح |
| D-04: window constant is exactly 72 h | ناجح |
| D-04: 1 ms before expiry → full | ناجح |
| D-04: at the moment of expiry → readOnly | ناجح |
| D-04: readOnly rights (read + export, no write) | ناجح |
| D-04: 1 ms before 72 h → still readOnly, 1 ms left | ناجح |
| D-04: exactly 72 h → locked | ناجح |
| D-04: locked rights (no read, write or export) | ناجح |
| D-04: read-only end = expiry + 72 h | ناجح |
| D-04: renewal (new future expiry) restores full access | ناجح |
| D-04: ends within 7 days → expiringSoon | ناجح |
| D-04: no subscription → no academic access | ناجح |
| screen: signed out / pending / suspended win over subscription | ناجح |
| screen: active → app / readOnly / locked by time | ناجح |
| mock auth: wrong credentials → generic invalid_credentials, no session | ناجح |
| mock auth: network scenario rejects with network | ناجح |
| mock auth: any well-formed login accepted, state from scenario | ناجح |
| mock auth: apply scenario to current session | ناجح |
| mock auth: sign-up always ends pending (D-03), keeps optional phone | ناجح |
| mock auth: reset request resolves for any email | ناجح |
| mock auth: sign-out clears session; every request counted | ناجح |

## الموقع العام 1B (إعادة)

| الاختبار | النتيجة |
|---|---|
| Every route renders one h1 and a page title, with zero console errors/warnings | ناجح |
| Header navigation: section links scroll and move focus; page links navigate and mark aria-current | ناجح |
| Every internal link on home and subscribe points to an existing page or section | ناجح |
| Mobile menu (360px): opens, focuses first link, Esc closes and returns focus, link navigates and closes | ناجح |
| Responsive: home and subscribe at 360 / 768 / 1280 / 1920 in light and dark — no horizontal scrolling | ناجح |
| English / LTR on every public page: dir=ltr, English title, no Arabic text left over | ناجح |
| Theme toggle and footer display settings (numerals, calendar) apply across the site | ناجح |
| Honesty: no prices, no phone/WhatsApp/email links, WhatsApp button explains why it is unavailable, planned pages (privacy, terms) have no fake forms | ناجح |
| Accessibility structure on home and subscribe: landmarks, one h1, no skipped heading levels, named controls and images | ناجح |
| Keyboard on home: skip link first and moves focus to main; every Tab stop shows a focus indicator | ناجح |
| Product tour tabs (RTL arrows) and FAQ accordion work from the keyboard | ناجح |

## نظام التصميم 1A (إعادة)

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

## الفحوص الثابتة

| الفحص | النتيجة |
|---|---|
| No raw colours outside styles/tokens.css | ناجح |
| No physical left/right CSS (logical properties only) | ناجح |
| No hardcoded Arabic text in TS/TSX (all text in i18n files) | ناجح |
| ar.json and en.json have the same keys | ناجح |
| Every literal i18n key used in code exists | ناجح |
| Brand name only in config | ناجح |
| No network/storage APIs or backend SDKs in src (simulation stays in memory) | ناجح |

## تعديلات على الاختبارات

- `tests/e2e-public.mjs` (في 1C): فحص «لا نماذج في الصفحات المخططة» صار للخصوصية والشروط فقط؛ أُضيف `#forgot-password` و`#account`.
- `tests/e2e-auth.mjs` (تصحيحات التدقيق): اختبار جديد للهيكل المقيّد. لم يُحذف أي اختبار.

## ملاحظة توقيت

أثناء التحقق من التصحيحات فشل اختبار «الإنجليزية في كل شاشات الحساب» مرة واحدة من أربع جولات كاملة (خطأ أداة الاختبار: «العنصر خارج إطار العرض» عند اختيار زر محاكاة مخفي بصرياً). لم يتكرر في 72 إعادة موجّهة ولا في الجولات التالية، ومنها الجولة المسجّلة أعلاه.

## لم يُختبر بعد

- فحص الأنواع بالتعريفات الرسمية؛ Safari وFirefox وأجهزة حقيقية وقارئ شاشة؛ عرض الرابط المنشور حياً (متصفح المعاينة غير مسجّل الدخول إلى claude.ai). تطابق ملفات النسخة المنشورة مع البناء المختبر يُتحقق منه بالبصمات.