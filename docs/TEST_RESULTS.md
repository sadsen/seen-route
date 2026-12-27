<div dir="rtl">

# نتائج الاختبارات

## الملخص التنفيذي

آخر تشغيل كامل في 2026-12-27: نجح 214، وفشل 0، وتُجووز 3. هذا الملف مولّد من مخرجات أدوات الاختبار بالأمر `node scripts/test-report.mjs`.

| المجموعة | نجح | فشل | متجاوز |
|---|---|---|---|
| المنطق المشترك | 51 | 0 | 0 |
| المحرك على شبكة اصطناعية | 27 | 0 | 0 |
| الواجهة البرمجية | 16 | 0 | 0 |
| الرياض ببيانات حقيقية | 35 | 0 | 0 |
| المتصفح (جوال وسطح مكتب) | 85 | 0 | 3 |

المتجاوز مقصود: اختبارا الحساب والإدارة يكفيهما سطح المكتب، ولسحب المسار اختبار بالفأرة على سطح المكتب وآخر باللمس على الجوال.

## الأداء المقاس (محليًا، دون شبكة جوال)

| الواجهة | ظهور التطبيق | اكتمال الخريطة | فتح رابط حتى ظهور المسار |
|---|---|---|---|
| جوال | 460 مللي ثانية | 1693 مللي ثانية | 860 مللي ثانية |
| سطح مكتب | 464 مللي ثانية | 1917 مللي ثانية | 805 مللي ثانية |

## فحوص أُجريت يدويًا

- حاوية المحرك والبوابة: بُنيتا وعملتا بمستخدم محدود الصلاحيات. البوابة ردّت 401 دون رمز و200 معه، والخادم الخفيف عمل من خلالها.
- سلامة ملفات Android وiOS، و`npx cap sync` نجح للمنصتين.
- `npm audit --omit=dev`: لا ثغرات معروفة.

## ما لم يُختبر

- **بناء تطبيقي Android وiOS وتشغيلهما على جهاز.** أدوات Android غير متاحة في بيئة التنفيذ، وiOS يتطلب جهاز Mac.
- الصور الفضائية والتضاريس والطقس من خوادمها الحية؛ تحويل بيانات الطقس مختبر بردّ مسجل.
- النشر الفعلي على Cloudflare، وملف CI على GitHub.
- القيادة الفعلية. الملاحة مختبرة بمواقع مرسلة إلى المتصفح.
- الإدخال الصوتي الفعلي والبوصلة، ومتصفحا Safari وFirefox.

## المنطق المشترك

- ✓ every preference changes the engine model on both levels
- ✓ strength 0 keeps bans and removes soft costs
- ✓ reports unsupported data instead of ignoring it
- ✓ handles windows, weekdays and midnight
- ✓ ودني للبيت بدون كباري ولا أنفاق
- ✓ أبي طريقًا مريحًا حتى لو زاد الوقت عشر دقائق
- ✓ أبي طريقًا بدون مطبات قدر الإمكان
- ✓ وصلني للوجهة بحيث تكون على يميني
- ✓ أبي أتمشى لمدة ساعة وأرجع لنقطة البداية
- ✓ تجنب الشوارع التي لا أحبها
- ✓ اختر طريقًا توجد عليه محطات وقود
- ✓ لا تدخلني داخل الأحياء
- ✓ finds a searched destination and asks for confirmation
- ✓ English
- ✓ عبور الشارع فوق طريق سريع خيار مستقل
- ✓ الجسور الصغيرة والعبّارات ليست كباري ولا سفنًا
- ✓ conflicts need confirmation; nonsense is empty
- ✓ external AI output is whitelisted
- ✓ 24.7136, 46.6753
- ✓ ٢٤٫٧١٣٦، ٤٦٫٦٧٥٣
- ✓ geo:24.7136,46.6753
- ✓ geo:0,0?q=24.7136,46.6753(Test)
- ✓ https://www.google.com/maps?q=24.7136,46.6753
- ✓ https://www.google.com/maps/@24.7136,46.6753,15z
- ✓ https://www.google.com/maps/place/X/@24.1,46.1,15z/data=!3d24.7136!4d46.6753
- ✓ https://maps.apple.com/?ll=24.7136,46.6753&q=X
- ✓ https://waze.com/ul?ll=24.7136,46.6753
- ✓ https://www.openstreetmap.org/#map=15/24.7136/46.6753
- ✓ https://www.google.com/maps/dir/?api=1&destination=24.7136,46.6753
- ✓ short links are flagged for expansion
- ✓ own links round-trip
- ✓ rejects garbage
- ✓ gpx escapes
- ✓ progresses, announces and warns
- ✓ detects leaving the route after consecutive fixes only
- ✓ one stale position near the destination neither jumps nor arrives; two fixes there do
- ✓ counts down between two fixes
- ✓ detects driving the wrong way
- ✓ profiles: 14 built-in, valid for the API
- ✓ validation rejects bad input
- ✓ suggestions never touch or propose bans
- ✓ stats and complexity
- ✓ polygon crossing without a vertex inside
- ✓ reads the place name directly after the verb
- ✓ never calls left "الشمال" and names the roundabout exit
- ✓ gives each stretch its state, also when the route joins between two rows
- ✓ ignores a break shorter than 200 m between equal stretches
- ✓ says nothing on ramps, on ordinary roads and where the data has no rows
- ✓ geojson feed: maps kinds, drops expired and unknown
- ✓ open-meteo: picks the right hour and rounds coordinates
- ✓ feeds must be public https

## المحرك على شبكة اصطناعية

- ✓ baseline uses the bridge
- ✓ never crosses a forbidden bridge
- ✓ never uses a forbidden tunnel
- ✓ never uses forbidden dirt, then forbidden bumps
- ✓ forbidden signals and tolls lead to the last free corridor
- ✓ respects height limits only for vehicles that exceed them
- ✓ forbids recorded u-turn connectors
- ✓ reports infeasibility with the responsible constraint and changes nothing by itself
- ✓ can forbid roads with unrecorded data
- ✓ excluded street is never used
- ✓ drawn polygon and circle are never entered
- ✓ excluded part of a street and excluded junction
- ✓ schedules and expiry decide whether a rule applies
- ✓ live closures from a feed are obeyed when closures are forbidden
- ✓ soft preferences are honoured inside the budget and scaled back outside of it
- ✓ hard constraints beyond the budget are reported, not dropped
- ✓ never drives against a one-way street
- ✓ arrives on the requested side and in the requested direction
- ✓ shortest differs from fastest and has a smaller or equal length
- ✓ avoided turns, signals and roundabout-free goals never break routing
- ✓ via points are mandatory
- ✓ optimises the stop order
- ✓ round trip returns to the start and keeps bans
- ✓ returns on the same road where legal
- ✓ unknown data is never shown as zero
- ✓ flags preferences the engine cannot evaluate
- ✓ offers distinct alternatives

## الواجهة البرمجية

- ✓ config exposes sources and licences but no secrets
- ✓ plans through the whole stack without an account
- ✓ rejects malformed and injected input
- ✓ outside the covered area is explained
- ✓ search, street, corridor
- ✓ expand only follows known map hosts
- ✓ sources that are not configured say so
- ✓ wrong password and weak password
- ✓ session cookie is HttpOnly + SameSite
- ✓ sync is per user, newest wins, deletions propagate
- ✓ cross-site writes are refused
- ✓ account deletion removes everything
- ✓ admin endpoints are closed to others
- ✓ a closure influences routing only after review; duplicates merge
- ✓ roles, settings validation, coverage switches
- ✓ rate limits

## الرياض ببيانات حقيقية

- ✓ no preferences
- ✓ truck
- ✓ no bridges
- ✓ no tunnels, fewer turns
- ✓ cost of entering a bridge
- ✓ no u-turns
- ✓ shortest
- ✓ excluded area
- ✓ three stops
- ✓ arrive on the right side
- ✓ gives the same turn instructions, continue notices aside
- ✓ finds the same places and roads
- ✓ Abu Bakr Al-Siddiq tunnel is used normally and never when tunnels are forbidden
- ✓ forbidden bridges and tunnels: raw OSM tags of every driven way confirm none is a bridge or tunnel
- ✓ an avoided bridge is still possible, a forbidden one is reported as the reason when nothing else exists
- ✓ avoiding bridges and tunnels leads through Wadi Hanifa, over small bridges only, and says what they are
- ✓ goes straight on over the Western Ring Road, not through Laban: bridges avoid, tunnels avoid, small bridges allow
- ✓ goes straight on over the Western Ring Road, not through Laban: bridges avoid, tunnels avoid, small bridges avoid
- ✓ goes straight on over the Western Ring Road, not through Laban: bridges forbid, tunnels forbid, small bridges allow
- ✓ goes straight on over the Western Ring Road, not through Laban: bridges forbid, tunnels forbid, small bridges forbid
- ✓ the crossing itself can still be ruled out by the driver
- ✓ the suggestions are different roads, and all but the time-limited one keep the wishes
- ✓ a time limit the user chose personally is respected first; without a limit the wishes decide
- ✓ small bridges can be ruled out too
- ✓ when no road is free of flyovers, the rest is still applied and the remaining flyovers are few and named as unmet
- ✓ an excluded street is not driven
- ✓ a drawn circle and a drawn polygon on the usual way are not entered
- ✓ extra time stays inside the budget while soft preferences are scaled
- ✓ one-way streets are driven in the legal direction (checked against raw OSM node order)
- ✓ a truck never gets a way whose recorded height limit is too low
- ✓ missing data is null, never zero
- ✓ return trip follows the outbound road where legal
- ✓ long trip Riyadh to Abha: answers quickly and reports the longest gap without fuel
- ✓ Diriyah to the airport: every stretch called open has a drivable one-way road 6 to 60 m to the right in the raw map, and none where it says so
- ✓ a trip without highways lists none

## المتصفح

- – mobile: account: sync moves a place to a second device; deleting the account removes it
- – mobile: admin: protected, reviews a report, edits settings; ordinary accounts are refused
- ✓ desktop: account: sync moves a place to a second device; deleting the account removes it
- ✓ desktop: admin: protected, reviews a report, edits settings; ordinary accounts are refused
- ✓ mobile: a failed services request is shown as a failure, not as an empty road
- ✓ desktop: a failed services request is shown as a failure, not as an empty road
- ✓ mobile: opens in Arabic, right to left, without layout overflow; map shows Arabic street names
- ✓ mobile: switches to English and left to right, and keeps it after a reload
- ✓ mobile: searches a real place, routes to it from the current location
- ✓ mobile: from / to box: current location by default, both ends editable, swap, stop, choose on map
- ✓ mobile: trip details follow the selected route; every route is on the map and can be chosen by its label or its line
- ✓ mobile: the start is the real position: used at once when allowed before, otherwise offered, and a refusal is explained
- ✓ mobile: without permission for the location, the start is asked for and nothing is guessed
- ✓ mobile: avoiding bridges selects the Wadi Hanifa road and explains its small bridge
- ✓ mobile: forbidding bridges and tunnels changes the real route and survives a reload
- ✓ mobile: analysis never prints zero for data that is not recorded, and highlights features on the map
- ✓ mobile: impossible constraints: explains why, changes nothing until the user picks a suggestion
- – mobile: dragging the line adds a mandatory shaping point; undo removes it
- ✓ mobile: long press on the map opens the point panel @mobile
- ✓ mobile: excludes a street from the map, and it is no longer driven
- ✓ mobile: draws a polygon and a circle to exclude
- ✓ mobile: a locked route is not replaced when preferences change
- ✓ mobile: extra time limit is sent and respected
- ✓ mobile: several stops are ordered by real driving time
- ✓ mobile: assistant: understands an Arabic request, shows it first, then routes
- ✓ mobile: round trip returns to its start
- ✓ mobile: services along the route
- ✓ mobile: navigation: instructions advance, voice speaks, rerouting keeps the same preferences
- ✓ mobile: a route stored by an older version is calculated again on opening
- ✓ mobile: live navigation: starts from the bar under the route, counts the driven distance down between fixes, and trims the blue line
- ✓ mobile: simulation runs, is labelled, and is never stored as a trip; landscape stays usable
- ✓ mobile: privacy: no location request and no history before consent; deleting removes everything
- ✓ mobile: denied location gives a clear way forward
- ✓ mobile: installable PWA: works offline with a saved route and a downloaded map; new routing says it needs a connection
- ✓ mobile: backup: export, wipe, import restores places and preferences
- ✓ mobile: links: shared place, Google Maps URL, GPX export
- ✓ mobile: vehicle limits, entrances with a photo, ratings and custom profiles are stored
- ✓ mobile: accessibility: no serious axe findings on the main screens, in both themes
- ✓ mobile: performance: shell, map and routing stay within limits
- ✓ mobile: service roads: listed on the route, shown on the map and told while driving the highway
- ✓ mobile: map layers: satellite, hybrid, terrain and service roads
- ✓ mobile: my choices are the defaults on every visit, also after a round trip that used other ones
- ✓ desktop: opens in Arabic, right to left, without layout overflow; map shows Arabic street names
- ✓ desktop: switches to English and left to right, and keeps it after a reload
- ✓ desktop: searches a real place, routes to it from the current location
- ✓ desktop: from / to box: current location by default, both ends editable, swap, stop, choose on map
- ✓ desktop: trip details follow the selected route; every route is on the map and can be chosen by its label or its line
- ✓ desktop: the start is the real position: used at once when allowed before, otherwise offered, and a refusal is explained
- ✓ desktop: without permission for the location, the start is asked for and nothing is guessed
- ✓ desktop: avoiding bridges selects the Wadi Hanifa road and explains its small bridge
- ✓ desktop: forbidding bridges and tunnels changes the real route and survives a reload
- ✓ desktop: analysis never prints zero for data that is not recorded, and highlights features on the map
- ✓ desktop: impossible constraints: explains why, changes nothing until the user picks a suggestion
- ✓ desktop: dragging the line adds a mandatory shaping point; undo removes it
- ✓ desktop: excludes a street from the map, and it is no longer driven
- ✓ desktop: draws a polygon and a circle to exclude
- ✓ desktop: a locked route is not replaced when preferences change
- ✓ desktop: extra time limit is sent and respected
- ✓ desktop: several stops are ordered by real driving time
- ✓ desktop: assistant: understands an Arabic request, shows it first, then routes
- ✓ desktop: round trip returns to its start
- ✓ desktop: services along the route
- ✓ desktop: navigation: instructions advance, voice speaks, rerouting keeps the same preferences
- ✓ desktop: a route stored by an older version is calculated again on opening
- ✓ desktop: live navigation: starts from the bar under the route, counts the driven distance down between fixes, and trims the blue line
- ✓ desktop: simulation runs, is labelled, and is never stored as a trip; landscape stays usable
- ✓ desktop: privacy: no location request and no history before consent; deleting removes everything
- ✓ desktop: denied location gives a clear way forward
- ✓ desktop: installable PWA: works offline with a saved route and a downloaded map; new routing says it needs a connection
- ✓ desktop: backup: export, wipe, import restores places and preferences
- ✓ desktop: links: shared place, Google Maps URL, GPX export
- ✓ desktop: vehicle limits, entrances with a photo, ratings and custom profiles are stored
- ✓ desktop: accessibility: no serious axe findings on the main screens, in both themes
- ✓ desktop: performance: shell, map and routing stay within limits
- ✓ desktop: service roads: listed on the route, shown on the map and told while driving the highway
- ✓ desktop: map layers: satellite, hybrid, terrain and service roads
- ✓ desktop: my choices are the defaults on every visit, also after a round trip that used other ones
- ✓ mobile: dragging the line with a finger adds a shaping point @mobile
- ✓ mobile: repeated changes become a suggestion only after consent
- ✓ mobile: with consent a finished drive is recorded with statistics and explored roads
- ✓ mobile: long trip: regular breaks and the fuel gap are shown
- ✓ mobile: text shared from another app opens the place
- ✓ mobile: arrival side is sent to the engine and kept
- ✓ desktop: repeated changes become a suggestion only after consent
- ✓ desktop: with consent a finished drive is recorded with statistics and explored roads
- ✓ desktop: long trip: regular breaks and the fuel gap are shown
- ✓ desktop: text shared from another app opens the place
- ✓ desktop: arrival side is sent to the engine and kept

</div>
