// Writes docs/TEST_RESULTS.md from the reporters' own JSON output in test-report/. Never edit the numbers by hand.
import { readFileSync, writeFileSync } from 'node:fs';
const J = (n) => JSON.parse(readFileSync(`test-report/${n}.json`, 'utf8')), rows = [], lists = [];
for (const [n, ar] of [['unit', 'المنطق المشترك'], ['engine', 'المحرك على شبكة اصطناعية'], ['api', 'الواجهة البرمجية'], ['riyadh', 'الرياض ببيانات حقيقية']]) {
  const j = J(n), t = j.testResults.flatMap((f) => f.assertionResults); rows.push([ar, j.numPassedTests, j.numFailedTests, j.numPendingTests]);
  lists.push(`## ${ar}\n\n${t.map((x) => `- ${x.status === 'passed' ? '✓' : x.status === 'failed' ? '✗' : '–'} ${x.title}`).join('\n')}`);
}
const e = J('e2e'), out = [], perf = []; const walk = (s) => { (s.suites ?? []).forEach(walk); (s.specs ?? []).forEach((x) => x.tests.forEach((t) => { out.push([t.projectName, x.title, t.status]); t.annotations.filter((a) => a.type === 'perf').forEach((a) => perf.push([t.projectName, JSON.parse(a.description)])); })); }; e.suites.forEach(walk);
rows.push(['المتصفح (جوال وسطح مكتب)', e.stats.expected, e.stats.unexpected + e.stats.flaky, e.stats.skipped]);
lists.push(`## المتصفح\n\n${out.map(([p, t, s]) => `- ${s === 'expected' ? '✓' : s === 'skipped' ? '–' : '✗'} ${p}: ${t}`).join('\n')}`);
const sum = (i) => rows.reduce((n, r) => n + r[i], 0);
writeFileSync('docs/TEST_RESULTS.md', `<div dir="rtl">

# نتائج الاختبارات

## الملخص التنفيذي

آخر تشغيل كامل في ${e.stats.startTime.slice(0, 10)}: نجح ${sum(1)}، وفشل ${sum(2)}، وتُجووز ${sum(3)}. هذا الملف مولّد من مخرجات أدوات الاختبار بالأمر \`node scripts/test-report.mjs\`.

| المجموعة | نجح | فشل | متجاوز |
|---|---|---|---|
${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}

المتجاوز مقصود: اختبارا الحساب والإدارة يكفيهما سطح المكتب، ولسحب المسار اختبار بالفأرة على سطح المكتب وآخر باللمس على الجوال.

## الأداء المقاس (محليًا، دون شبكة جوال)

| الواجهة | ظهور التطبيق | اكتمال الخريطة | فتح رابط حتى ظهور المسار |
|---|---|---|---|
${perf.map(([p, x]) => `| ${p === 'mobile' ? 'جوال' : 'سطح مكتب'} | ${x.shell} مللي ثانية | ${x.mapMs} مللي ثانية | ${x.openLinkToRoute} مللي ثانية |`).join('\n')}

## فحوص أُجريت يدويًا

- حاوية المحرك والبوابة: بُنيتا وعملتا بمستخدم محدود الصلاحيات. البوابة ردّت 401 دون رمز و200 معه، والخادم الخفيف عمل من خلالها.
- سلامة ملفات Android وiOS، و\`npx cap sync\` نجح للمنصتين.
- \`npm audit --omit=dev\`: لا ثغرات معروفة.

## ما لم يُختبر

- **بناء تطبيقي Android وiOS وتشغيلهما على جهاز.** أدوات Android غير متاحة في بيئة التنفيذ، وiOS يتطلب جهاز Mac.
- الصور الفضائية والتضاريس والطقس من خوادمها الحية؛ تحويل بيانات الطقس مختبر بردّ مسجل.
- النشر الفعلي على Cloudflare، وملف CI على GitHub.
- القيادة الفعلية. الملاحة مختبرة بمواقع مرسلة إلى المتصفح.
- الإدخال الصوتي الفعلي والبوصلة، ومتصفحا Safari وFirefox.

${lists.join('\n\n')}

</div>
`);
console.log(rows, perf);
