#!/usr/bin/env python3
"""Measures how complete OSM road attributes are in Riyadh. Writes docs/COVERAGE_RIYADH.md and the JSON shown inside the app."""
import json, math, sys, osmium
SRC, BOX = sys.argv[1], (46.40, 24.45, 47.00, 25.05)  # w,s,e,n: urban Riyadh
BIG = {'motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link'}
DRIVE = BIG | {'tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service', 'road', 'track'}
KEYS = [('الاسم', 'Name', lambda t: 'name' in t or 'ref' in t), ('السرعة المحددة', 'Speed limit', lambda t: 'maxspeed' in t), ('عدد المسارات', 'Lanes', lambda t: 'lanes' in t), ('نوع السطح', 'Surface', lambda t: 'surface' in t),
        ('جودة السطح', 'Smoothness', lambda t: 'smoothness' in t), ('الإضاءة', 'Lighting', lambda t: 'lit' in t), ('العرض', 'Width', lambda t: 'width' in t or 'est_width' in t),
        ('حد الارتفاع أو الوزن أو العرض', 'Height, weight or width limit', lambda t: any(k in t for k in ('maxheight', 'maxweight', 'maxwidth', 'maxaxleload'))), ('الاتجاه الواحد', 'One-way tag', lambda t: 'oneway' in t)]
m = lambda a, b: math.hypot((a.lon - b.lon) * 111195 * math.cos(math.radians(a.lat)), (a.lat - b.lat) * 111195)
tot, big, have, hbig, cls = 0.0, 0.0, [0.0] * len(KEYS), [0.0] * len(KEYS), {}
count = {'bridge': [0, 0.0], 'tunnel': [0, 0.0]}; nodes = {'traffic_signals': 0, 'bump': 0, 'crossing': 0}
class H(osmium.SimpleHandler):
    def node(self, n):
        if not (BOX[0] < n.location.lon < BOX[2] and BOX[1] < n.location.lat < BOX[3]): return
        t = n.tags
        if t.get('highway') == 'traffic_signals': nodes['traffic_signals'] += 1
        if t.get('traffic_calming') in ('bump', 'hump', 'table', 'cushion', 'yes', 'rumble_strip'): nodes['bump'] += 1
        if t.get('highway') == 'crossing': nodes['crossing'] += 1
    def way(self, w):
        global tot, big
        c = w.tags.get('highway')
        if c not in DRIVE: return
        p = [n.location for n in w.nodes if n.location.valid()]
        if len(p) < 2 or not (BOX[0] < p[0].lon < BOX[2] and BOX[1] < p[0].lat < BOX[3]): return
        d = sum(m(a, b) for a, b in zip(p, p[1:])); t = dict(w.tags); tot += d; cls[c] = cls.get(c, 0) + d
        if c in BIG: big += d
        for i, k in enumerate(KEYS):
            if k[2](t): have[i] += d; hbig[i] += d if c in BIG else 0
        for k in count:
            if t.get(k) not in (None, 'no', 'culvert'): count[k][0] += 1; count[k][1] += d
H().apply_file(SRC, locations=True)
date = osmium.io.Reader(sys.argv[2], osmium.osm.osm_entity_bits.NOTHING).header().get('osmosis_replication_timestamp')[:10]
rows = [{'ar': k[0], 'en': k[1], 'pct': round(100 * have[i] / tot, 2), 'pctMajor': round(100 * hbig[i] / big, 2)} for i, k in enumerate(KEYS)]
json.dump({'date': date, 'area': {'ar': 'الرياض', 'en': 'Riyadh'}, 'km': round(tot / 1000), 'rows': rows}, open('apps/web/public/coverage.json', 'w'), ensure_ascii=False, indent=1)
f = lambda x: '<0.1' if 0 < x < 0.1 else f'{x:.1f}'
out = f"""# تغطية بيانات الطرق في الرياض

**الملخص التنفيذي**

- فُحصت {tot/1000:,.0f} كم من الطرق الصالحة للمركبات في نطاق الرياض الحضري، منها {big/1000:,.0f} كم طرق رئيسية.
- تاريخ البيانات: {date}. المصدر: OpenStreetMap (رخصة ODbL 1.0).
- قوية: شبكة الطرق والاتجاهات والجسور ({count['bridge'][0]:,} مقطعًا) والأنفاق ({count['tunnel'][0]:,} مقطعًا).
- ضعيفة: المطبات، والإضاءة، والعرض، وحدود الارتفاع والوزن، وجودة السطح. لا يصح الاعتماد على غيابها كدليل على عدم وجودها.

## نسبة الطول الذي سُجلت له كل معلومة

| المعلومة | كل الطرق % | الطرق الرئيسية % |
|---|---:|---:|
""" + '\n'.join(f"| {r['ar']} | {f(r['pct'])} | {f(r['pctMajor'])} |" for r in rows) + f"""

## العناصر المسجلة

| العنصر | العدد | الطول |
|---|---:|---:|
| مقاطع الجسور | {count['bridge'][0]:,} | {count['bridge'][1]/1000:,.1f} كم |
| مقاطع الأنفاق | {count['tunnel'][0]:,} | {count['tunnel'][1]/1000:,.1f} كم |
| إشارات مرورية | {nodes['traffic_signals']:,} | — |
| مطبات | {nodes['bump']:,} | — |
| معابر مشاة | {nodes['crossing']:,} | — |

«مقاطع الجسور» عدد أجزاء الخريطة وليس عدد الجسور القائمة، لأن الجسر الواحد يُقسم إلى أجزاء.

## أطوال الطرق حسب الفئة

| الفئة | كم | % |
|---|---:|---:|
""" + '\n'.join(f'| `{k}` | {v/1000:,.0f} | {100*v/tot:.1f} |' for k, v in sorted(cls.items(), key=lambda x: -x[1])) + f"""

## كيف تتعامل المنصة مع النقص

- تعرض «غير معروف» أو «لا يوجد مسجّل» ولا تعرض صفرًا.
- تعرض نسبة الجزء المجهول من كل مسار ودرجة الثقة في التطابق.
- يختار المستخدم معاملة الطرق المجهولة: استخدامها، أو تجنبها، أو منعها.
- البلاغات المؤكدة تكمل النقص مع الوقت.

لإعادة القياس: `npm run data:coverage`
"""
open('docs/COVERAGE_RIYADH.md', 'w').write(out); print(out[:2600])
