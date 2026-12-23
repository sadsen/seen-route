<div dir="rtl">

# سين | المسار — SEEN Route

**الطريق الذي يناسبك، وليس بالضرورة الطريق الأسرع.**

منصة خرائط وملاحة تحسب المسار حسب تفضيلاتك: ما تمنعه لا يُستخدم، وما تتجنبه يُقلَّل ضمن الوقت الذي تقبله. تعمل على بيانات OpenStreetMap ومحرك مستضاف ذاتيًا، دون أي خدمة مدفوعة إلزامية.

## المتطلبات

Node 22، وJava 21، وMaven، وPython 3 مع `pip install osmium`، وosmium-tool، وذاكرة 8 ج.ب. أوامر Capacitor وحدها تحتاج Node 24.

## التشغيل محليًا

</div>

```sh
npm ci
npm run engine:build      # محرك التوجيه
npm run data:ksa          # بيانات السعودية: تنزيل وتجهيز وبناء الشبكة
npm run data:tiles        # خريطة الأساس
npm run build
npm run dev               # http://127.0.0.1:8787
```

<div dir="rtl">

لوحة الإدارة: `/admin.html`. لإنشاء أول مدير ضع `ADMIN_SETUP_TOKEN` في `apps/worker/.dev.vars`.

## الاختبارات

| الأمر | ما يغطيه |
|---|---|
| `npm test` | منطق التفضيلات والتحليل والملاحة والمساعد |
| `npm run test:engine` | محرك حقيقي على شبكة اصطناعية معروفة الإجابات |
| `npm run test:api` | الواجهة البرمجية والحسابات والإدارة |
| `npm run test:riyadh` | الرياض الفعلية، مع تحقق مستقل من بيانات OpenStreetMap الخام |
| `npm run test:e2e -- --trace off` | المتصفح: جوال وسطح مكتب (يحتاج `npm run dev` قيد التشغيل) |

## نسخة التجربة (دون خادم)
```sh
npm run data:trial        # يستخرج شبكة الرياض وأماكنها وخريطتها من البيانات المبنية
npm run trial             # الناتج: apps/web/dist-trial، ويعمل على أي استضافة ملفات ثابتة
npm run test:trial -- --trace off
```
تحسب المسارات داخل المتصفح بمحرك محلي (`packages/core/src/local`) يُقارن بمحرك الخادم في `tests/riyadh/local.test.ts`. لا تشمل: الموقع المباشر، والملاحة أثناء القيادة، والحسابات، والبلاغات، والطقس، وتحميل الخرائط، والمشاركة، وتصدير GPX.

## المجلدات

| المجلد | المحتوى |
|---|---|
| `apps/web` | التطبيق (React وMapLibre)، ومشروعا iOS وAndroid |
| `apps/worker` | الواجهة البرمجية (Cloudflare Worker) وقاعدة D1 |
| `packages/core` | المنطق المشترك: التفضيلات والتخطيط والتحليل والملاحة |
| `engine` | امتداد GraphHopper |
| `scripts/data` | تجهيز البيانات وتقرير التغطية |
| `deploy` | Docker لخادم المحرك |

## الوثائق

- [مصفوفة المتطلبات](docs/TRACEABILITY.md)
- [نتائج الاختبارات](docs/TEST_RESULTS.md)
- [المعمارية والخوارزميات](docs/ARCHITECTURE.md)
- [النشر والتشغيل](docs/DEPLOY.md)
- [تطبيقا iOS وAndroid](docs/NATIVE.md)
- [مصادر البيانات والتراخيص](docs/DATA_SOURCES.md)
- [تكاليف التشغيل](docs/COSTS.md)
- [الخصوصية والأمان](docs/PRIVACY_SECURITY.md)
- [تغطية بيانات الرياض](docs/COVERAGE_RIYADH.md)

</div>
