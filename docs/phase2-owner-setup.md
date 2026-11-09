# المرحلة 2 — خطوات المالك للنشر التجريبي

> قاعدة أمان: لا ترسل في المحادثة أي كلمة مرور، ولا المفتاح السري (`sb_secret_…`)، ولا رابط الاتصال بقاعدة البيانات. أنت تلصقها بنفسك في الأماكن السرية المذكورة هنا فقط.

الترتيب مهم: (1) قاعدة البيانات ← (2) Netlify ← (3) إعدادات المصادقة في Supabase ← (4) حسابك والتحقق بخطوتين.

## 1) تطبيق بنية قاعدة البيانات على مشروع Supabase الجديد
**أ. انسخ رابط الاتصال (يبقى عندك):**
1. افتح supabase.com ← مشروعك الجديد `ekoinshudojsqghchgqb` (تأكد من الاسم).
2. اضغط زر **Connect** أعلى الصفحة.
3. اختر **Session pooler** (وليس Direct connection)، وانسخ الرابط الذي يبدأ بـ `postgresql://postgres.ekoinshudojsqghchgqb:`.
4. استبدل `[YOUR-PASSWORD]` في الرابط بكلمة مرور قاعدة البيانات التي اخترتها عند إنشاء المشروع.
   - إذا كانت كلمة المرور فيها رموز مثل `@` أو `#` أو `/`، فالأسهل: **Project Settings ← Database ← Reset database password**، واختر كلمة من حروف وأرقام فقط.

**ب. ضعه سرًّا في GitHub:**
1. افتح github.com/bahaa-momen/masar-platform ← **Settings** ← **Secrets and variables** ← **Actions**.
2. **New repository secret**: الاسم `SUPABASE_DB_URL`، والقيمة الرابط من الخطوة أ. ثم **Add secret**.

**ج. شغّل التطبيق:**
1. في المستودع افتح تبويب **Actions** ← من القائمة اليسرى **db-apply** ← زر **Run workflow**.
2. اختر الفرع `phase-2`، واكتب في الخانة `APPLY` بالأحرف الكبيرة، ثم **Run workflow**.
3. انتظر العلامة الخضراء (دقيقة إلى ثلاث). إن ظهرت حمراء، أخبرني فقط «db-apply فشل» وسأقرأ السجل بنفسي.

> الإجراء يرفض العمل إن لم يكن الرابط لمشروع `ekoinshudojsqghchgqb`، فلا يمكن أن يلمس المشروع القديم.

## 2) ربط Netlify بالمستودع
1. ادخل app.netlify.com ← **Add new project** ← **Import an existing project** ← **GitHub**، ووافق على الوصول إلى المستودع `masar-platform` فقط.
2. **Branch to deploy:** اختر `phase-2`. باقي إعدادات البناء تُقرأ تلقائيًا من الملف `netlify.toml` (لا تغيّرها).
3. اختر اسمًا للموقع (يصبح الرابط `اسم-تختاره.netlify.app`).
4. قبل **Deploy**، اضغط **Add environment variables** وأضف ثلاثة:

| الاسم | القيمة | سرّي؟ |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://ekoinshudojsqghchgqb.supabase.co` | لا |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | المفتاح العام `sb_publishable_…` | لا |
| `SUPABASE_SECRET_KEY` | المفتاح السري `sb_secret_…` من Supabase: **Project Settings ← API Keys ← Secret keys** | **نعم**: فعّل «Contains secret values» |

5. اضغط **Deploy** وانتظر (3–5 دقائق). أرسل لي **رابط الموقع فقط**.

## 3) إعدادات المصادقة في Supabase (بعد معرفة الرابط)
1. Supabase ← **Authentication** ← **URL Configuration**.
2. **Site URL:** `https://اسم-موقعك.netlify.app`
3. **Redirect URLs** ← **Add URL:** `https://اسم-موقعك.netlify.app/**` ← **Save**.
4. **Authentication ← Sign In / Providers ← Email:** تأكد أن **Confirm email** مفعّل (هو الافتراضي).

## 4) حسابك أنت والتحقق بخطوتين
1. افتح موقعك ← **إنشاء حساب** ببريدك (بريد حساب Supabase نفسه، لأن البريد المدمج لا يرسل إلا لعناوين فريق المشروع — P2-3).
2. افتح رسالة التأكيد واضغط الرابط.
3. في Supabase ← **SQL Editor** ← **New query**، الصق السطر التالي ببريدك، ثم **Run** (مرة واحدة فقط):
   ```sql
   select private.bootstrap_owner('بريدك@example.com');
   ```
   النتيجة رقم طويل (معرّف حسابك). إن ظهر «owner already exists» فالترقية تمت سابقًا.
4. ارجع للموقع ← سجّل الدخول ← **فتح لوحة الإدارة**.
5. ستظهر شاشة «فعّل التحقق بخطوتين»: افتح Google Authenticator أو Microsoft Authenticator ← **+** ← امسح الرمز. **أضف المفتاح نفسه إلى جهاز ثانٍ الآن** (P2-7).
6. اكتب الرمز المكوّن من 6 أرقام ← **تفعيل ومتابعة**. تظهر لوحة الإدارة.

بعدها راجع قائمة المراجعة اليدوية في `docs/phase2-manual-checklist.md`.
