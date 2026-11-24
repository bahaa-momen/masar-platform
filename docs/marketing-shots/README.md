# لقطات الموقع العام (13G، 2026-11-24)

اللقطات في `public/marketing/*-ar|en.jpg` مأخوذة من **تطبيق الطالب الحقيقي** (المنتج، لا المعاينة) ببيانات **مصطنعة** (طالبتان وهميتان «سارة خليل» / «Sara Khalil»؛ لا بيانات حقيقية).

الطريقة (خارج المستودع؛ الملفات هنا بامتداد `.txt` لتبقى خارج الفحوص والبناء):
1. قاعدة محلية بكل الترحيلات (`/home/claude/tools/devdb.sh` يعيد `scripts/db/test-local.sh` دون إيقاف) ← `seed.sql` (البيانات نسبية لتاريخ اليوم) ← `export.sql` يصدّر صفوف كل جدول أكاديمي إلى `data-ar.json` و`data-en.json`.
2. `demoClient.ts`: عميل وهمي مبني على `tableQuery` من `product/viewas/readonlyClient.ts` (القراءة من الصفوف المصدَّرة؛ الكتابة لا تفعل شيئًا).
3. `entry.tsx` يعرض `ProductStudentApp` الحقيقي داخل نفس المزوّدين؛ `build.mjs` (esbuild، `@supabase/ssr` بديل `mock-ssr.js`)؛ الخطوط IBM Plex Sans Arabic وReadex Pro من `github.com/google/fonts` (OFL) عبر `fonts.css`.
4. الوضع الليلي: `alld.sh` (نفس `shot.mjs` بوسيط `dark`) ← `*-dark.jpg`؛ الموقع يختار حسب وضع الزائر.
5. `shot.mjs` (Playwright، الساعة ثابتة الثلاثاء 10:20 بتوقيت الخليل، 1280×800، والهاتف 390×844 ×2) و`all.sh` للقطات الـ18، ثم JPEG جودة 82.

**عند تغيّر واجهة الطالب لاحقًا:** أعد الخطوات وأعد التقاط اللقطات.
