<div dir="rtl">

# النشر والتشغيل

## الملخص التنفيذي

يلزم حساب Cloudflare وخادم Linux بذاكرة 8 ج.ب. لم يُنشر شيء ولم يُعدَّل أي DNS. الخطوات أدناه ينفذها مالك الحسابات.

## 1. خادم المحرك

</div>

```sh
cp .env.example .env                       # ثم ضع ENGINE_TOKEN: openssl rand -hex 32
npm ci && npm run engine:build
npm run data:ksa && npm run data:tiles     # أو انسخ مجلد data من جهاز آخر
sudo chown -R 10001 data/ksa/graph-cache
docker compose -f deploy/compose.yml --env-file .env up -d --build
curl http://127.0.0.1:8080/healthz         # ok
```

<div dir="rtl">

البوابة لا تُفتح على الإنترنت مباشرة. انشرها بشهادة TLS بإحدى طريقتين:

- **نفق Cloudflare (مجاني):** ضع `TUNNEL_TOKEN` وأضف `--profile tunnel`، ووجّه النفق إلى `http://gate:8080`.
- **وكيل عكسي لديك** (مثل Caddy) إلى المنفذ 8080.

## 2. الخادم الخفيف وقاعدة البيانات

</div>

```sh
cd apps/worker
npx wrangler login
npx wrangler d1 create seen-route          # انسخ database_id إلى wrangler.jsonc
# في wrangler.jsonc: ENGINE_URL وTILES_ORIGIN وPUBLIC_ORIGIN
npx wrangler d1 migrations apply seen-route --remote
npx wrangler secret put ENGINE_TOKEN
npx wrangler secret put ADMIN_SETUP_TOKEN
(cd ../.. && npm run build) && npx wrangler deploy
```

<div dir="rtl">

- يعمل الموقع أولًا على عنوان `workers.dev`، وهو كافٍ للتجربة قبل ربط النطاق.
- بعد إنشاء أول مدير من `/admin.html` احذف الرمز: `npx wrangler secret delete ADMIN_SETUP_TOKEN`.
- لربط `route.seensu.com`: لوحة Cloudflare ← Workers ← seen-route ← Domains ← Add. هذا يضيف سجل DNS، فلا يُنفذ إلا بموافقة المالك.
- الخطة المجانية تحدد زمن المعالجة لكل طلب بـ 10 مللي ثانية. تخطيط المسارات الطويلة قد يتجاوزها؛ راقبها، والحل خطة Workers المدفوعة.

## 3. التشغيل الدوري

| المهمة | الأمر | التكرار |
|---|---|---|
| تحديث الخريطة | احذف `data/raw/ksa-region.osm.pbf` ثم `npm run data:ksa && npm run data:tiles`، ثم أعد تشغيل المحرك | شهريًا |
| تقرير التغطية | `npm run data:coverage` | بعد كل تحديث |
| نسخة القاعدة | `npx wrangler d1 export seen-route --remote --output backup.sql` | أسبوعيًا |
| فحص الحالة | `GET /api/health` | آليًا كل 5 دقائق |

ابنِ البيانات الجديدة في مجلد آخر ثم بدّل `SEEN_DATA`، حتى لا تتوقف الخدمة أثناء البناء. التراجع يكون بإعادة المجلد السابق، و`npx wrangler rollback` للموقع.

</div>
