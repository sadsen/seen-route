import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const line = (p: Page) => p.evaluate(() => new Promise<[number, number][]>((ok) => { const r = indexedDB.open('seen-route'); r.onsuccess = () => { const q = r.result.transaction('items').objectStore('items').getAll(); q.onsuccess = () => { const s = (q.result as any[]).find((i) => i.kind === 'session').data; ok(s.plan.routes.find((x: any) => x.id === s.routeId).points); r.result.close(); }; }; }));
const OLAYA = '24.7136, 46.6753';
/** Every test fails on page errors and on any request that leaves the origin. */
const test = base.extend<{ watch: void }>({
  // the server limits requests per address; each test acts as its own visitor (Cloudflare overwrites this header in production)
  extraHTTPHeaders: async ({}, use) => { await use({ 'cf-connecting-ip': `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join('.')}` }); },
  watch: [async ({ page }, use) => {
    const bad: string[] = [];
    page.on('pageerror', (e) => bad.push(`page error: ${e.message}`));
    page.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.hostname !== '127.0.0.1') bad.push(`external request: ${u.host}`); });
    await use(); expect(bad).toEqual([]);
  }, { auto: true }],
});
const tab = (p: Page, n: string) => p.locator('.tabs').getByRole('button', { name: n, exact: true });
const start = async (p: Page, path = '/') => { const cfg = p.waitForResponse((r) => r.url().endsWith('/api/config')); await p.goto(path); await cfg; await p.waitForFunction(() => (window as any).__map?.getStyle()?.layers.length > 20); };
/** Opens a shared route link: two exact points, no search involved. */
const link = (pts: [number, number, string][]) => '/#r=' + Buffer.from(JSON.stringify(pts.map((q) => [q[0], q[1], q[2], 0, 'any'])), 'utf8').toString('base64url');
const A: [number, number, string] = [46.5734, 24.7336, 'الدرعية'], B: [number, number, string] = [46.6753, 24.7136, 'العليا'], AIR: [number, number, string] = [46.7018, 24.9578, 'المطار'];
const routed = async (p: Page, pts = [A, B]) => { await start(p, link(pts)); await expect(p.locator('.alt').first()).toBeVisible({ timeout: 25000 }); };
const level = (p: Page, id: string, name: string) => p.locator(`[data-pref=${id}]`).getByRole('radio', { name, exact: true });
const items = (p: Page) => p.evaluate(() => new Promise<{ kind: string; id: string; data: any; deleted?: boolean }[]>((ok) => { const r = indexedDB.open('seen-route'); r.onsuccess = () => { const q = r.result.transaction('items').objectStore('items').getAll(); q.onsuccess = () => { ok(q.result as never); r.result.close(); }; }; }));
const overflow = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const mapPoint = (p: Page, lngLat: [number, number]) => p.evaluate((x) => { const q = (window as any).__map.project(x), r = (window as any).__map.getContainer().getBoundingClientRect(); return { x: q.x + r.left, y: q.y + r.top }; }, lngLat);
const still = (p: Page) => p.waitForFunction(() => !(window as any).__map.isMoving()).then(() => p.waitForTimeout(400));

test('opens in Arabic, right to left, without layout overflow; map shows Arabic street names', async ({ page }) => {
  await start(page); expect(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir])).toEqual(['ar', 'rtl']);
  await expect(page.getByRole('heading', { name: 'إلى أين؟' })).toBeVisible(); expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.evaluate(() => (window as any).__map.jumpTo({ center: [46.675, 24.7], zoom: 13.5 }));
  await expect.poll(() => page.evaluate(() => (window as any).__map.queryRenderedFeatures({ layers: ['t-road'] }).length), { timeout: 15000 }).toBeGreaterThan(3);
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenStreetMap'); await expect(page.locator('.maplibregl-ctrl-scale')).toBeVisible();
});
test('switches to English and left to right, and keeps it after a reload', async ({ page }) => {
  await start(page); await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'الإعدادات والخصوصية' }).click(); await page.getByRole('radio', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr'); await page.waitForTimeout(500); await page.reload(); await expect(tab(page, 'Preferences')).toBeVisible(); await expect(page.locator('html')).toHaveAttribute('lang', 'en'); expect(await overflow(page)).toBeLessThanOrEqual(0);
});
test('searches a real place, routes to it from the current location', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await start(page);
  await page.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('مركز المملكة'); await page.locator('.results .row', { hasText: 'مركز المملكة' }).first().click();
  await expect(page.locator('.alt[data-role=preferred]')).toBeVisible({ timeout: 20000 }); await expect(page.locator('.stops .from')).toContainText('موقعي الحالي'); await expect(page.locator('.stops .to')).toContainText('مركز المملكة');
});
test('from / to box: current location by default, both ends editable, swap, stop, choose on map', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await start(page); const from = page.locator('.stops .from'), to = page.locator('.stops .to'), ends = () => page.waitForRequest((r) => r.url().endsWith('/api/plan')).then((r) => r.postDataJSON().stops.map((x: any) => x.point.map((v: number) => +v.toFixed(4))));
  await expect(from).toContainText('موقعي الحالي'); let q = ends(); await page.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('24.7336, 46.5734'); await page.locator('.row', { hasText: 'إحداثيات' }).click(); expect((await q)[1]).toEqual([46.5734, 24.7336]); await expect(page.locator('.alt').first()).toBeVisible({ timeout: 20000 });
  await from.locator('.name').click(); await expect(from.getByRole('button', { name: 'موقعي الحالي' })).toBeVisible(); q = ends(); await page.getByRole('textbox', { name: 'بحث عن نقطة الانطلاق' }).fill(OLAYA); await page.locator('.row', { hasText: 'إحداثيات' }).click(); expect(await q).toEqual([[46.6753, 24.7136], [46.5734, 24.7336]]);
  q = ends(); await page.getByRole('button', { name: 'اعكس الاتجاه' }).click(); expect(await q).toEqual([[46.5734, 24.7336], [46.6753, 24.7136]]);
  await page.getByRole('button', { name: 'أضف محطة' }).click(); q = ends(); await page.getByRole('textbox', { name: 'بحث عن محطة' }).fill('24.7236, 46.6194'); await page.locator('.row', { hasText: 'إحداثيات' }).click(); expect((await q)[1]).toEqual([46.6194, 24.7236]); await expect(page.locator('.stops li')).toHaveCount(3);
  await to.locator('.name').click(); await to.getByRole('button', { name: 'اختر من الخريطة' }).click(); await expect(page.getByText('اضغط على الخريطة عند الوجهة')).toBeVisible(); await still(page); q = ends(); await page.locator('.map').click({ position: { x: 150, y: 260 } }); const got = await q; expect(got).toHaveLength(3); expect(got[2]).not.toEqual([46.6753, 24.7136]);
});
test('trip details follow the selected route; every route is on the map and can be chosen by its label or its line', async ({ page }) => {
  await start(page); await tab(page, 'التفضيلات').click(); await level(page, 'bridges', 'يفضل تجنبه').click(); await level(page, 'tunnels', 'يفضل تجنبه').click(); await page.waitForTimeout(500);
  await page.goto('about:blank'); await start(page, link([[46.502831, 24.647625, 'المهدية'], [46.571768, 24.748303, 'الدرعية']])); const cards = page.locator('.alt'), tags = page.locator('.route-tag'), trip = page.getByTestId('trip'); await expect(cards.first()).toBeVisible({ timeout: 25000 });
  const n = await cards.count(); expect(n).toBeGreaterThan(2); await expect(tags).toHaveCount(n); for (const t of ['الوقت المتوقع', 'المسافة', 'الوصول', 'متوسط السرعة', 'الاستهلاك التقديري']) await expect(trip).toContainText(t); await expect(trip).toContainText(await cards.first().locator('.time').innerText());
  await still(page); const at = await tags.evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })); // no label hides more than a third of another
  for (const [i, a] of at.entries()) for (const b of at.slice(i + 1)) expect(Math.max(0, Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!)) * Math.max(0, Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!)) / ((a[2]! - a[0]!) * (a[3]! - a[1]!))).toBeLessThan(0.34);
  const time = await tags.nth(1).locator('b').innerText(); await tags.nth(1).click(); await expect(cards.nth(1)).toHaveAttribute('aria-checked', 'true'); await expect(trip).toContainText(time); await expect(page.locator('.route-tag.on')).toHaveCount(1); await expect(cards.nth(1)).toBeInViewport();
  const look = await page.evaluate(() => { const m = (window as any).__map; return [m.queryRenderedFeatures({ layers: ['route'] })[0].properties.color, new Set(m.queryRenderedFeatures({ layers: ['alts'] }).map((f: any) => f.properties.id)).size]; }); expect(look).toEqual(['#1a73e8', n - 1]);
  const spot = await page.evaluate(() => { // a visible place where only a dimmed line runs, away from labels
    const m = (window as any).__map, c = m.getContainer().getBoundingClientRect(); for (let y = 100; y < c.height - 20; y += 6) for (let x = 90; x < c.width - 20; x += 6) { if (document.elementFromPoint(x + c.left, y + c.top) !== m.getCanvas()) continue; const f = m.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: ['route', 'alts-hit', 'pts'] }), at = m.queryRenderedFeatures([x, y], { layers: ['alts'] }); if (at.length && f.every((q: any) => q.layer.id === 'alts-hit')) return { x: x + c.left, y: y + c.top }; } return null; });
  expect(spot).not.toBeNull(); await page.mouse.click(spot!.x, spot!.y); await expect(cards.nth(1)).toHaveAttribute('aria-checked', 'false'); expect(await page.locator('.alt[aria-checked=true] .time').innerText()).not.toBe(time);
});
test('the start is the real position: used at once when allowed before, otherwise offered, and a refusal is explained', async ({ page, context }) => {
  await start(page); const from = page.locator('.stops .from'); await expect(from).toContainText('موقعي الحالي'); await from.getByRole('button', { name: /اسمح بالموقع|أعد المحاولة/ }).click(); await expect(page.getByTestId('geo')).toBeVisible();
  await context.grantPermissions(['geolocation']); await from.getByRole('button', { name: 'أعد المحاولة' }).click(); await expect(from).toContainText('بدقة'); await expect(page.locator('.me-pin')).toBeVisible(); await expect(page.getByTestId('geo')).toHaveCount(0);
  await page.reload(); await expect(from).toContainText('بدقة', { timeout: 15000 });
});
test('without permission for the location, the start is asked for and nothing is guessed', async ({ page }) => {
  await start(page); await page.getByRole('textbox', { name: 'بحث عن وجهة' }).fill(OLAYA); await page.locator('.row', { hasText: 'إحداثيات' }).click();
  await expect(page.getByTestId('geo')).toBeVisible({ timeout: 20000 }); await page.getByRole('textbox', { name: 'بحث عن نقطة الانطلاق' }).fill('24.7336, 46.5734'); await page.locator('.row', { hasText: 'إحداثيات' }).click(); await expect(page.locator('.alt').first()).toBeVisible({ timeout: 20000 });
});
test('avoiding bridges selects the Wadi Hanifa road and explains its small bridge', async ({ page }) => {
  await start(page); await tab(page, 'التفضيلات').click(); await level(page, 'bridges', 'يفضل تجنبه').click(); await level(page, 'tunnels', 'يفضل تجنبه').click(); await page.waitForTimeout(500);
  await page.goto('about:blank'); await start(page, link([[46.502831, 24.647625, 'المهدية'], [46.571768, 24.748303, 'الدرعية']])); const full = page.locator('.alt[data-role=full]'); await expect(full).toHaveAttribute('aria-checked', 'true', { timeout: 25000 });
  await expect(full).toContainText('يتجنب كل ما طلبته'); await expect(full).toContainText('بلا جسور كبيرة'); await expect(full).toContainText('بلا أنفاق'); await expect(page.getByTestId('small-bridges')).toContainText('لا يوجد في المسار جسر كبير');
  const rows = page.getByTestId('structures').locator('.row'), row = rows.first(); await expect(row).toContainText('عبور فوق طريق سريع: السيل الكبير'); await expect(row).toContainText('الطريق الدائري الغربي'); await expect(rows.filter({ hasText: 'جسر صغير' }).first()).toContainText('وادي حنيفة'); await expect(row).toContainText('الطول'); await expect(row).toContainText('الارتفاع غير مسجّل'); await row.click(); await expect.poll(() => page.evaluate(() => (window as any).__map.querySourceFeatures('feat').length)).toBeGreaterThan(0);
});
test('forbidding bridges and tunnels changes the real route and survives a reload', async ({ page }) => {
  await routed(page); await tab(page, 'التفضيلات').click(); await level(page, 'bridges', 'ممنوع').click(); const re = page.waitForResponse((r) => r.url().endsWith('/api/plan') && r.request().postData()!.includes('"tunnels":"forbid"')); await level(page, 'tunnels', 'ممنوع').click(); await re;
  await tab(page, 'الخريطة').click(); await expect(page.locator('.alt[data-role=fastest]')).toBeVisible(); await expect(page.locator('.alt[data-role=preferred]')).toContainText(/بلا جسور كبيرة.*بلا أنفاق/);
  await page.getByRole('button', { name: 'حلّل وقارن' }).click(); await expect(page.locator('[data-metric=bridges] td').first()).toHaveText('لا يوجد مسجّل'); await expect(page.locator('[data-metric=tunnels] td').first()).toHaveText('لا يوجد مسجّل');
  await page.waitForTimeout(600); await page.reload(); await expect(page.locator('.alt[data-role=preferred]')).toBeVisible(); await tab(page, 'التفضيلات').click(); await expect(level(page, 'bridges', 'ممنوع')).toBeChecked(); await expect(level(page, 'tunnels', 'ممنوع')).toBeChecked();
});
test('analysis never prints zero for data that is not recorded, and highlights features on the map', async ({ page }) => {
  await routed(page); await page.getByRole('button', { name: 'حلّل وقارن' }).click(); const t = page.getByTestId('analysis');
  for (const k of ['bridges', 'tunnels', 'bumps', 'signals', 'narrowPct', 'litPct']) for (const c of await t.locator(`[data-metric=${k}] td`).allInnerTexts()) expect(c.trim().split('\n')[0]).not.toBe('0');
  await t.locator('[data-metric=bridges] .link').click(); await expect.poll(() => page.evaluate(() => (window as any).__map.querySourceFeatures('feat').length)).toBeGreaterThan(0);
});
test('impossible constraints: explains why, changes nothing until the user picks a suggestion', async ({ page }) => {
  await start(page); await tab(page, 'التفضيلات').click(); await level(page, 'bridges', 'ممنوع').click(); await page.waitForTimeout(500);
  await page.goto('about:blank'); await start(page, link([AIR, B])); const box = page.getByTestId('infeasible'); await expect(box).toBeVisible({ timeout: 25000 }); await expect(box).toContainText('الجسور');
  await tab(page, 'التفضيلات').click(); await expect(level(page, 'bridges', 'ممنوع')).toBeChecked(); await tab(page, 'الخريطة').click();
  await box.getByRole('button', { name: /الجسور/ }).click(); await expect(page.locator('.alt[data-role=preferred]')).toBeVisible({ timeout: 20000 });
});
test('dragging the line adds a mandatory shaping point; undo removes it', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'mouse variant'); await routed(page); await still(page);
  const mid = await page.evaluate(() => { const f = (window as any).__map.querySourceFeatures('route')[0]; const g = (window as any).__map; const all = g.queryRenderedFeatures({ layers: ['route-hit'] })[0].geometry.coordinates as [number, number][]; void f; return all[Math.floor(all.length / 2)]!; });
  const q = await mapPoint(page, mid); await page.mouse.move(q.x, q.y); await page.mouse.down(); await page.mouse.move(q.x + 25, q.y + 30, { steps: 5 }); const re = page.waitForRequest((r) => r.url().endsWith('/api/plan')); await page.mouse.move(q.x + 45, q.y + 60, { steps: 5 }); await page.mouse.up();
  expect((await re).postDataJSON().stops.map((s: any) => !!s.via)).toEqual([false, true, false]); await expect(page.locator('.stop-pin.via')).toHaveCount(1); await expect(page.locator('.alt[data-role=preferred]')).toBeVisible();
  await page.getByRole('button', { name: 'تراجع' }).click(); await expect(page.locator('.stop-pin.via')).toHaveCount(0);
});
test('long press on the map opens the point panel @mobile', async ({ page }) => {
  await start(page); await still(page); const cdp = await page.context().newCDPSession(page); const pt = { x: 200, y: 220 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] }); await page.waitForTimeout(800); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByRole('button', { name: 'الاتجاهات' })).toBeVisible(); await expect(page.locator('.pick-pin')).toBeVisible();
});
test('excludes a street from the map, and it is no longer driven', async ({ page }) => {
  await routed(page); await still(page);
  await page.evaluate(() => { const m = (window as any).__map; const all = m.queryRenderedFeatures({ layers: ['route-hit'] })[0].geometry.coordinates; const c = all[Math.floor(all.length * 0.5)]; m.fire('contextmenu', { lngLat: { lng: c[0], lat: c[1] } }); });
  await page.getByRole('button', { name: 'استبعد من مساراتي' }).click(); const re = page.waitForResponse((r) => r.url().endsWith('/api/plan')); await page.getByRole('button', { name: 'الشارع كاملًا' }).click(); const r = await re, sent = r.request().postDataJSON().exclusions[0], got = await r.json();
  expect(sent.level).toBe('forbid'); const pref = got.routes.find((x: any) => x.role === 'preferred'); if (got.status !== 'infeasible') expect(pref.ways.filter((w: number) => sent.wayIds.includes(w))).toEqual([]);
  await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'الاستبعادات' }).click(); await expect(page.getByTestId('exclusion')).toHaveCount(1);
  await page.getByTestId('exclusion').getByRole('button', { expanded: false }).click(); await page.getByRole('radio', { name: 'مؤقت' }).click(); await expect(page.locator('input[type=date]')).not.toHaveValue(''); await page.getByRole('switch', { name: 'في أوقات محددة فقط' }).click(); await expect(page.locator('input[type=time]')).toHaveCount(2);
});
test('draws a polygon and a circle to exclude', async ({ page }) => {
  await start(page); await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'الاستبعادات' }).click(); await page.getByRole('button', { name: 'ارسم منطقة' }).click(); await still(page);
  for (const [x, y] of [[150, 150], [260, 160], [240, 260]] as const) { await page.mouse.click(x, y); await page.waitForTimeout(350); }
  await expect(page.getByText('3 من 3 على الأقل')).toBeVisible(); await page.getByLabel('الاسم').fill('منطقة أعمال'); await page.getByRole('button', { name: 'استبعدها' }).click(); await expect(page.getByTestId('exclusion')).toContainText('منطقة أعمال');
  await page.getByRole('button', { name: 'دائرة' }).click(); await page.mouse.click(180, 200); await page.getByRole('button', { name: 'استبعدها' }).click(); await expect(page.getByTestId('exclusion')).toHaveCount(2);
  const ex = (await items(page)).filter((i) => i.kind === 'exclusion'); expect(ex.every((e) => e.data.polygon.length >= 3)).toBe(true);
});
test('a locked route is not replaced when preferences change', async ({ page }) => {
  await routed(page); await page.getByRole('button', { name: 'اقفل المسار' }).click(); const before = await page.locator('.alt').first().innerText(); let calls = 0; page.on('request', (r) => { if (r.url().endsWith('/api/plan')) calls++; });
  await tab(page, 'التفضيلات').click(); await level(page, 'tunnels', 'ممنوع').click(); await page.waitForTimeout(1200); expect(calls).toBe(0); await tab(page, 'الخريطة').click(); await expect(page.locator('.alt').first()).toHaveText(before.replace(/\n/g, ''), { useInnerText: false }); await expect(page.getByText('المسار مقفل')).toBeVisible();
  await page.getByRole('button', { name: 'أعد الحساب' }).click(); await expect.poll(() => calls).toBe(1);
});
test('extra time limit is sent and respected', async ({ page }) => {
  await routed(page); await tab(page, 'التفضيلات').click(); await level(page, 'bridges', 'يفضل تجنبه').click(); await level(page, 'motorways', 'يفضل تجنبه').click(); const re = page.waitForResponse((r) => r.url().endsWith('/api/plan') && r.request().postDataJSON().profile.budget.value === 10); await page.getByRole('radio', { name: '10 دقائق' }).click(); const j = await (await re).json();
  expect(j.routes.find((x: any) => x.role === 'preferred').extraMs).toBeLessThanOrEqual(600500);
});
test('several stops are ordered by real driving time', async ({ page }) => {
  await routed(page, [A, AIR, [46.6194, 24.7236, 'الجامعة'], [46.6405, 24.7634, 'المركز المالي'], B]); await expect(page.locator('.stops li')).toHaveCount(5); await page.getByRole('button', { name: 'رتّب المحطات' }).click(); await expect(page.getByText(/رُتبت المحطات|الترتيب الحالي/)).toBeVisible({ timeout: 20000 }); await expect(page.locator('.stops li').first()).toContainText('الدرعية'); await expect(page.locator('.stops li').last()).toContainText('العليا');
});
test('assistant: understands an Arabic request, shows it first, then routes', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await start(page); await tab(page, 'المساعد').click(); await page.getByLabel('ماذا تريد؟').fill('وصلني مطار الملك خالد وتجنب المطبات'); await page.getByRole('button', { name: 'نفّذ' }).click();
  const u = page.getByTestId('understood'); await expect(u).toContainText('مطار الملك خالد'); await expect(u).toContainText('المطبات'); await u.getByRole('button', { name: 'طبّق' }).click(); await expect(page.locator('.alt').first()).toBeVisible({ timeout: 25000 }); await expect(page.locator('.stops li').last()).toContainText('مطار الملك خالد');
});
test('round trip returns to its start', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await start(page); await page.getByRole('button', { name: 'جولة ترفيهية' }).click(); await page.getByLabel('المدة (دقيقة)').fill('45'); const got: any[] = []; await page.route('**/api/plan', async (x) => { const res = await x.fetch(), body = await res.json(); got.push(body); await x.fulfill({ response: res, json: body }); }); await page.getByRole('button', { name: 'أنشئ الجولة' }).click(); await expect(page.locator('.alt').first()).toBeVisible({ timeout: 20000 }); expect(got).toHaveLength(1); const r = got[0].routes[0];
  expect(Math.abs(r.points[0][0] - r.points.at(-1)[0]) + Math.abs(r.points[0][1] - r.points.at(-1)[1])).toBeLessThan(0.004); expect(r.timeMs / 60000).toBeGreaterThan(27); expect(r.timeMs / 60000).toBeLessThan(63);
});
test('services along the route', async ({ page }) => {
  await routed(page, [B, [46.7018, 24.9578, 'المطار']]); await page.getByRole('button', { name: 'خدمات الطريق' }).click(); await expect(page.getByRole('heading', { name: /على المسار \([1-9]/ })).toBeVisible({ timeout: 15000 }); await page.getByRole('button', { name: 'أضف' }).last().click(); await expect(page.locator('.stops li')).toHaveCount(3);
});
test.describe(() => {
  test.use({ serviceWorkers: 'block' }); // a controlling service worker can bypass page.route
test('a failed services request is shown as a failure, not as an empty road', async ({ page }) => {
  await routed(page); await page.route('**/api/corridor', (r) => r.fulfill({ status: 429, json: { error: { code: 'rate_limited', message: '' } } })); await page.getByRole('button', { name: 'خدمات الطريق' }).click(); await expect(page.getByRole('alert')).toContainText('طلبات كثيرة'); await expect(page.getByText('لا مواقع مسجلة')).toHaveCount(0);
});
});
test('navigation: instructions advance, voice speaks, rerouting keeps the same preferences', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await page.addInitScript(() => { (window as any).__said = []; speechSynthesis.speak = (u) => { (window as any).__said.push(u.text); }; });
  await page.goto('about:blank'); await start(page); await tab(page, 'التفضيلات').click(); await level(page, 'tunnels', 'ممنوع').click(); await page.waitForTimeout(400); await page.goto('about:blank'); await routed(page, [B, A]);
  await context.setGeolocation({ latitude: B[1], longitude: B[0], accuracy: 5 }); await page.getByRole('button', { name: 'ابدأ الملاحة' }).click(); await expect(page.getByTestId('nav-top')).toContainText(/م|كم/);
  for (let i = 0; i < 5; i++) { await context.setGeolocation({ latitude: 24.7 - i * 0.0004, longitude: 46.69, accuracy: 5 }); await page.waitForTimeout(350); }
  await expect(page.getByText('خرجت عن المسار.')).toBeVisible(); const re = page.waitForRequest((r) => r.url().endsWith('/api/plan')); await page.getByRole('button', { name: 'أعد حساب المسار' }).click(); const b = (await re).postDataJSON(); expect(b.profile.levels.tunnels).toBe('forbid'); expect(b.stops.at(-1).point).toEqual([A[0], A[1]]);
  await expect(page.getByText('خرجت عن المسار.')).toHaveCount(0); expect(await page.evaluate(() => (window as any).__said.length)).toBeGreaterThan(0); await page.getByRole('button', { name: 'إغلاق' }).click(); await expect(page.locator('.tabs')).toBeVisible();
});
test('a route stored by an older version is calculated again on opening', async ({ page }) => {
  await page.goto('about:blank'); await routed(page); await page.waitForTimeout(600);
  await page.evaluate(() => new Promise<void>((ok) => { const r = indexedDB.open('seen-route'); r.onsuccess = () => { const st = r.result.transaction('items', 'readwrite').objectStore('items'), q = st.getAll(); q.onsuccess = () => { const s = (q.result as any[]).find((i) => i.kind === 'session'); delete s.data.planV; s.data.plan.routes[0].timeMs = 99 * 60000; st.put(s).onsuccess = () => { r.result.close(); ok(); }; }; }; }));
  const again = page.waitForRequest((r) => r.url().endsWith('/api/plan')); await page.goto('about:blank'); await page.goto('/'); await again; await expect(page.locator('.alt').first()).toBeVisible({ timeout: 20000 }); await expect(page.locator('.alt .time').first()).not.toContainText('39');
});
test('live navigation: starts from the bar under the route, counts the driven distance down between fixes, and trims the blue line', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await page.goto('about:blank'); await routed(page); const go = page.getByTestId('go'); await expect(go).toBeInViewport(); await expect(go).toContainText('كم');
  const pts: [number, number][] = await line(page), m = (a: number[], b: number[]) => Math.hypot((a[0]! - b[0]!) * 101000, (a[1]! - b[1]!) * 111195), at = (d: number) => { for (let i = 1; i < pts.length; i++) { const l = m(pts[i - 1]!, pts[i]!); if (l > 0 && d <= l) return [pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * d / l, pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * d / l]; d -= l; } return pts.at(-1)!; };
  const put = async (d: number) => { const p = at(d); await context.setGeolocation({ longitude: p[0]!, latitude: p[1]!, accuracy: 5 }); }; await put(0); await go.getByRole('button', { name: 'ابدأ الملاحة' }).click(); await expect(page.getByTestId('eta')).toContainText('قطعت');
  const seen = await page.evaluateHandle(() => { const l: string[] = []; const f = () => { const p = document.querySelector('.me-pin') as HTMLElement | null; if (p) { const c = (window as any).__map.unproject((() => { const r = p.getBoundingClientRect(), b = (window as any).__map.getContainer().getBoundingClientRect(); return [r.left + r.width / 2 - b.left, r.top + r.height / 2 - b.top]; })()); l.push(`${c.lng.toFixed(5)},${c.lat.toFixed(5)}`); } setTimeout(f, 100); }; f(); return l; });
  for (let i = 1; i <= 8; i++) { await put(i * 45); await page.waitForTimeout(700); }
  await expect(page.getByTestId('eta')).toContainText(/قطعت (3|4)\d0 م/); expect(new Set(await seen.jsonValue()).size).toBeGreaterThan(16); // more places shown than the 9 fixes given
  const cut = await page.evaluate(() => { const g = (id: string) => (window as any).__map.getSource(id)._data; const c = (x: any) => (x.geojson ?? x).features?.[0]?.geometry.coordinates; return { done: c(g('done')), left: c(g('route')) }; });
  expect(cut.done.at(-1)).toEqual(cut.left[0]); expect(m(cut.left[0], pts[0]!)).toBeGreaterThan(100); expect(cut.done[0]).toEqual(pts[0]);
  await page.getByRole('button', { name: 'إغلاق' }).click(); await expect(go).toBeVisible(); expect(await page.evaluate(() => { const d = (window as any).__map.getSource('done')._data; return (d.geojson ?? d).features.length; })).toBe(0);
});
test('simulation runs, is labelled, and is never stored as a trip; landscape stays usable', async ({ page }) => {
  await routed(page); await page.getByRole('button', { name: 'محاكاة' }).click(); await expect(page.locator('.sim')).toHaveText(/^محاكاة( ×\d+)?$/); await expect(page.locator('.speed .now b')).toBeVisible(); await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(300); expect(await overflow(page)).toBeLessThanOrEqual(0);
  const top = (await page.locator('.nav-top').boundingBox())!, bot = (await page.locator('.nav-bot').boundingBox())!; expect(top.y + top.height).toBeLessThan(bot.y); await page.getByRole('button', { name: 'إغلاق' }).click(); expect((await items(page)).filter((i) => i.kind === 'trip')).toEqual([]);
});
test('privacy: no location request and no history before consent; deleting removes everything', async ({ page, context }) => {
  await page.addInitScript(() => { (window as any).__geo = 0; const g = navigator.geolocation, f = g.getCurrentPosition.bind(g); g.getCurrentPosition = (...a) => { (window as any).__geo++; f(...a); }; const w = g.watchPosition.bind(g); g.watchPosition = (...a) => { (window as any).__geo++; return w(...a); }; });
  const asked = () => page.evaluate(() => (window as any).__geo); await start(page); await page.waitForTimeout(800); expect(await asked()).toBe(0); // nothing is read before the person allows it
  await context.grantPermissions(['geolocation']); await page.reload(); await expect(page.locator('.stops .from')).toContainText('بدقة'); expect(await asked()).toBe(1); expect((await context.cookies()).length).toBe(0);
  await page.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('مركز المملكة'); await page.locator('.results .row').first().click(); await expect(page.locator('.alt').first()).toBeVisible({ timeout: 20000 }); expect((await items(page)).filter((i) => ['recent', 'trip', 'tweak'].includes(i.kind))).toEqual([]);
  await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'الإعدادات والخصوصية' }).click(); await page.getByRole('button', { name: 'احذف كل بياناتي من الجهاز' }).click(); await page.getByRole('button', { name: 'نعم، احذف' }).click(); await expect(page.getByRole('heading', { name: 'إلى أين؟' })).toBeVisible(); expect((await items(page)).filter((i) => i.kind !== 'session')).toEqual([]);
});
test('denied location gives a clear way forward', async ({ page, context }) => { await context.clearPermissions(); await start(page); await page.getByRole('button', { name: 'حدد موقعي' }).click(); await expect(page.locator('.toast')).toContainText('اسمح بالوصول للموقع', { timeout: 15000 }); });
test('installable PWA: works offline with a saved route and a downloaded map; new routing says it needs a connection', async ({ page, context }) => {
  await routed(page); await page.waitForFunction(() => navigator.serviceWorker.ready.then((r) => r.active?.state === 'activated')); const m = await (await page.request.get('/manifest.webmanifest')).json(); expect(m.icons.some((i: any) => i.sizes === '512x512')).toBe(true); expect(m.display).toBe('standalone');
  await page.getByRole('button', { name: 'احفظ', exact: true }).click(); await still(page); await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'دون إنترنت' }).click(); await page.evaluate(() => (window as any).__map.jumpTo({ center: [46.62, 24.72], zoom: 13 })); await page.getByRole('button', { name: 'حمّل المنطقة المعروضة' }).click(); await expect(page.locator('.row', { hasText: 'منطقة 1' })).toBeVisible({ timeout: 30000 });
  await context.setOffline(true); await page.reload(); await expect(page.locator('.offline')).toBeVisible(); await tab(page, 'المحفوظات').click(); await page.getByRole('button', { name: /الدرعية ← العليا/ }).click(); await expect(page.locator('.alt[data-role=preferred]')).toBeVisible();
  await page.evaluate(() => (window as any).__map.jumpTo({ center: [46.62, 24.72], zoom: 13 })); await expect.poll(() => page.evaluate(() => (window as any).__map.querySourceFeatures('base', { sourceLayer: 'roads' }).length), { timeout: 15000 }).toBeGreaterThan(50);
  await page.getByRole('button', { name: 'أعد الحساب' }).click(); await expect(page.getByRole('alert')).toContainText('حساب مسار جديد يحتاج إلى الإنترنت'); await expect(page.locator('.alt[data-role=preferred]')).toBeVisible();
  await page.getByRole('button', { name: 'محاكاة' }).click(); await expect(page.getByTestId('nav-top')).toContainText(/م|كم/); await context.setOffline(false);
});
test('backup: export, wipe, import restores places and preferences', async ({ page }) => {
  await start(page); await page.getByRole('textbox', { name: 'بحث عن وجهة' }).fill(OLAYA); await page.getByRole('button', { name: 'تفاصيل النقطة' }).click(); await page.getByRole('button', { name: 'البيت', exact: true }).click(); await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'الإعدادات والخصوصية' }).click();
  const dl = page.waitForEvent('download'); await page.getByRole('button', { name: 'صدّر بياناتي' }).click(); const f = await (await dl).path(); expect(JSON.parse(readFileSync(f, 'utf8')).items.some((i: any) => i.kind === 'place')).toBe(true);
  await page.getByRole('button', { name: 'احذف كل بياناتي من الجهاز' }).click(); await page.getByRole('button', { name: 'نعم، احذف' }).click(); await expect(page.getByRole('heading', { name: 'إلى أين؟' })).toBeVisible(); await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'الإعدادات والخصوصية' }).click(); await page.locator('input[type=file]').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: readFileSync(f) }); await expect(page.locator('.toast')).toContainText('استُعيد'); await tab(page, 'المحفوظات').click(); await expect(page.getByRole('button', { name: 'البيت' })).toBeVisible();
});
test('links: shared place, Google Maps URL, GPX export', async ({ page }) => {
  await start(page); await page.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('https://www.google.com/maps/place/X/@24.7116,46.6744,17z/data=!3m1!4b1!4m5!3m4!1s0x0!8m2!3d24.7116!4d46.6744'); await page.getByRole('button', { name: 'افتح الموقع من الرابط' }).click(); await expect(page.locator('.sheet-body')).toContainText('24.71160, 46.67440');
  await page.goto('about:blank'); await routed(page); const dl = page.waitForEvent('download'); await page.getByRole('button', { name: 'GPX' }).click(); expect(readFileSync(await (await dl).path(), 'utf8')).toContain('<trkpt');
});
test('vehicle limits, entrances with a photo, ratings and custom profiles are stored', async ({ page }) => {
  await start(page); await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'مركباتي' }).click(); await page.getByRole('button', { name: 'أضف' }).click(); await page.getByLabel('النوع').selectOption('truck'); await expect(page.getByLabel('الارتفاع (م)')).toHaveValue('4');
  await tab(page, 'التفضيلات').click(); await level(page, 'signals', 'يفضل تجنبه').click(); await page.getByRole('button', { name: 'احفظ نمطًا جديدًا' }).click(); await page.getByLabel('اسم النمط').fill('نمطي'); await page.getByRole('button', { name: 'احفظ النمط' }).click(); await expect(page.getByRole('radio', { name: 'نمطي' })).toBeChecked();
  await page.evaluate(() => (window as any).__map.fire('contextmenu', { lngLat: { lng: 46.6753, lat: 24.7136 } })); await page.getByRole('button', { name: 'قيّم الطريق' }).click(); await page.getByRole('radiogroup', { name: 'الانطباع العام' }).getByRole('radio', { name: '5' }).click(); await page.getByRole('button', { name: 'احفظ التقييم' }).click();
  await page.getByRole('button', { name: 'احفظ مدخلًا أو موقفًا هنا' }).click(); await page.getByLabel('البوابة أو المدخل').fill('البوابة 3'); await page.locator('input[type=file]').setInputFiles('apps/web/public/icons/icon-192.png'); await page.locator('.sheet').getByRole('button', { name: 'احفظ', exact: true }).click(); await expect(page.locator('img[alt="صورة المدخل"]')).toBeVisible();
  const kinds = (await items(page)).map((i) => i.kind); for (const k of ['vehicle', 'profile', 'rating', 'entrance']) expect(kinds).toContain(k);
});
test('accessibility: no serious axe findings on the main screens, in both themes', async ({ page }) => {
  await routed(page); const scan = async (n: string) => { const r = await new AxeBuilder({ page }).exclude('.maplibregl-canvas').analyze(); expect(r.violations.filter((v) => ['serious', 'critical'].includes(v.impact!)).map((v) => `${n}: ${v.id} ${v.nodes[0]!.html.slice(0, 140)}`)).toEqual([]); };
  await scan('route'); await page.getByRole('button', { name: 'حلّل وقارن' }).click(); await scan('analysis'); for (const t of ['التفضيلات', 'المساعد', 'المحفوظات', 'المزيد']) { await tab(page, t).click(); await scan(t); } await page.emulateMedia({ colorScheme: 'dark' }); await tab(page, 'التفضيلات').click(); await page.waitForTimeout(300); await scan('dark');
});
test('performance: shell, map and routing stay within limits', async ({ page }) => {
  const t0 = Date.now(); await start(page); const shell = Date.now() - t0; await page.waitForFunction(() => (window as any).__map.loaded(), null, { timeout: 20000 }); const mapMs = Date.now() - t0; const t1 = Date.now(); await page.goto('about:blank'); await routed(page); const route = Date.now() - t1;
  test.info().annotations.push({ type: 'perf', description: JSON.stringify({ shell, mapMs, openLinkToRoute: route }) }); expect(shell).toBeLessThan(5000); expect(route).toBeLessThan(10000);
});

test('service roads: listed on the route, shown on the map and told while driving the highway', async ({ page, context }) => {
  await start(page, link([A, AIR])); await expect(page.getByTestId('service-sum')).toContainText('متاح للقيادة بجانب', { timeout: 25000 }); await expect(page.getByTestId('service-roads').locator('.row').first()).toBeVisible();
  const at = await page.evaluate(() => new Promise<{ p: [number, number]; heading: number }>((ok) => { const r = indexedDB.open('seen-route'); r.onsuccess = () => { const q = r.result.transaction('items').objectStore('items').getAll(); q.onsuccess = () => { const s = (q.result as any[]).find((i) => i.kind === 'session').data, x = s.plan.routes.find((y: any) => y.id === s.routeId), f = x.features.filter((y: any) => y.type === 'serviceRoad' && y.facts.state === 'open').sort((a: any, b: any) => b.lengthM - a.lengthM)[0], i = Math.floor((f.from + f.to) / 2), [a, b] = [x.points[i], x.points[i + 1]]; ok({ p: a, heading: (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI }); }; }; }));
  await context.grantPermissions(['geolocation']); await context.setGeolocation({ latitude: at.p[1], longitude: at.p[0], accuracy: 5 }); await page.getByRole('button', { name: 'ابدأ الملاحة' }).click();
  for (let i = 0; i < 6; i++) { await page.waitForTimeout(600); await context.setGeolocation({ latitude: at.p[1] + (i % 2) * 1e-6, longitude: at.p[0], accuracy: 5 }); }
  await expect(page.getByTestId('nav-service')).toContainText('طريق الخدمة متاح على يمينك', { timeout: 15000 });
});
test('map layers: satellite, hybrid, terrain and service roads', async ({ page }) => {
  await start(page); await page.getByRole('button', { name: 'الطبقات' }).click(); const ids = () => page.evaluate(() => (window as any).__map.getStyle().layers.map((l: any) => l.id) as string[]);
  await page.getByRole('switch', { name: /طرق الخدمة بجانب السريع/ }).click(); await expect.poll(() => page.evaluate(() => (window as any).__map.querySourceFeatures('service').length), { timeout: 15000 }).toBeGreaterThan(5);
  for (const n of ['قمر صناعي', 'قمر وطرق', 'تضاريس', 'شوارع']) await expect(page.getByRole('radio', { name: n, exact: true })).toBeVisible();
  expect(await ids()).not.toContain('sat');
});

test('my choices are the defaults on every visit, also after a round trip that used other ones', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await start(page); await tab(page, 'التفضيلات').click(); await level(page, 'bridges', 'ممنوع').click(); await level(page, 'signals', 'يفضل تجنبه').click();
  await tab(page, 'الخريطة').click(); await page.getByRole('button', { name: 'الطبقات' }).click(); await page.getByRole('radio', { name: 'ليلي', exact: true }).click(); await page.getByRole('switch', { name: /طرق الخدمة بجانب السريع/ }).click();
  await tab(page, 'الخريطة').click(); await page.getByRole('button', { name: 'جولة ترفيهية' }).click(); await page.getByRole('button', { name: 'أنشئ الجولة' }).click(); await expect(page.locator('.alt').first()).toBeVisible({ timeout: 20000 }); await page.waitForTimeout(500);
  await page.goto('about:blank'); await start(page); await tab(page, 'التفضيلات').click(); await expect(level(page, 'bridges', 'ممنوع')).toBeChecked(); await expect(level(page, 'signals', 'يفضل تجنبه')).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); await tab(page, 'الخريطة').click(); await page.getByRole('button', { name: 'الطبقات' }).click(); await expect(page.getByRole('switch', { name: /طرق الخدمة بجانب السريع/ })).toBeChecked();
});
