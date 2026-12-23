import { expect, test as base, type Page } from '@playwright/test';
const test = base.extend({ extraHTTPHeaders: async ({}, use) => { await use({ 'cf-connecting-ip': `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join('.')}` }); } });
const tab = (p: Page, n: string) => p.locator('.tabs').getByRole('button', { name: n, exact: true });
const start = async (p: Page, path = '/') => { const c = p.waitForResponse((r) => r.url().endsWith('/api/config')); await p.goto(path); await c; await p.waitForFunction(() => (window as any).__map?.getStyle()?.layers.length > 20); };
const routed = async (p: Page, pts: [number, number, string][]) => { await start(p, '/#r=' + Buffer.from(JSON.stringify(pts.map((q) => [...q, 0, 'any'])), 'utf8').toString('base64url')); await expect(p.locator('.alt').first()).toBeVisible({ timeout: 25000 }); };
const A: [number, number, string] = [46.5734, 24.7336, 'الدرعية'], B: [number, number, string] = [46.6753, 24.7136, 'العليا'];
const line = (p: Page) => p.evaluate(() => new Promise<[number, number][]>((ok) => { const r = indexedDB.open('seen-route'); r.onsuccess = () => { const q = r.result.transaction('items').objectStore('items').getAll(); q.onsuccess = () => { const s = (q.result as any[]).find((i) => i.kind === 'session').data; ok(s.plan.routes.find((x: any) => x.id === s.routeId).points); r.result.close(); }; }; }));

test('dragging the line with a finger adds a shaping point @mobile', async ({ page }) => {
  test.skip(test.info().project.name !== 'mobile', 'touch'); await routed(page, [A, B]); await page.waitForFunction(() => !(window as any).__map.isMoving()); await page.waitForTimeout(500);
  const q = await page.evaluate(() => { const m = (window as any).__map, c = m.queryRenderedFeatures({ layers: ['route-hit'] })[0].geometry.coordinates, pin = m.getContainer().getBoundingClientRect(); const x = m.project(c[Math.floor(c.length / 2)]); return { x: x.x + pin.left, y: x.y + pin.top }; });
  const cdp = await page.context().newCDPSession(page), send = (type: string, pts: object[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts } as never), re = page.waitForRequest((r) => r.url().endsWith('/api/plan'));
  await send('touchStart', [q]); for (let i = 1; i <= 6; i++) await send('touchMove', [{ x: q.x + i * 6, y: q.y - i * 7 }]); await send('touchEnd', []);
  expect((await re).postDataJSON().stops.map((s: any) => !!s.via)).toEqual([false, true, false]); await expect(page.locator('.stop-pin.via')).toHaveCount(1);
});
test('repeated changes become a suggestion only after consent', async ({ page }) => {
  const change = async () => { await tab(page, 'التفضيلات').click(); const g = page.locator('[data-pref=signals]'); for (let i = 0; i < 3; i++) { await g.getByRole('radio', { name: 'يفضل تجنبه', exact: true }).click(); await g.getByRole('radio', { name: 'مسموح', exact: true }).click(); } await tab(page, 'الخريطة').click(); };
  await start(page); await change(); await expect(page.getByRole('button', { name: 'اعتمد' })).toHaveCount(0);
  await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'رحلاتي وإحصاءاتي' }).click(); await page.getByRole('switch', { name: 'اقتراحات من سلوكي' }).click(); await change(); await expect(page.getByText(/عدّلت «الإشارات المرورية»/)).toBeVisible(); await page.getByRole('button', { name: 'اعتمد' }).click();
  await tab(page, 'التفضيلات').click(); await expect(page.locator('[data-pref=signals]').getByRole('radio', { name: 'يفضل تجنبه', exact: true })).toBeChecked();
});
test('with consent a finished drive is recorded with statistics and explored roads', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await start(page); await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'رحلاتي وإحصاءاتي' }).click(); await page.getByRole('button', { name: 'أوافق على حفظ السجل' }).click(); await page.waitForTimeout(300); await page.goto('about:blank'); await routed(page, [B, A]); await page.waitForTimeout(400);
  const pts = await line(page); await context.setGeolocation({ longitude: pts[0]![0], latitude: pts[0]![1], accuracy: 5 }); await page.getByRole('button', { name: 'ابدأ الملاحة' }).click(); await expect(page.getByTestId('nav-top')).toContainText(/م|كم/);
  for (let i = 2; i < Math.min(pts.length, 50); i += 3) { await context.setGeolocation({ longitude: pts[i]![0], latitude: pts[i]![1], accuracy: 5 }); await page.waitForTimeout(200); }
  await page.getByRole('button', { name: 'إغلاق' }).click(); await tab(page, 'المزيد').click(); await page.getByRole('button', { name: 'رحلاتي وإحصاءاتي' }).click(); await expect(page.locator('tr', { hasText: 'الرحلات' }).locator('td')).toHaveText('1'); await expect(page.locator('tr', { hasText: 'مقاطع طرق استكشفتها' }).locator('td')).not.toHaveText('0');
  await page.getByRole('switch', { name: 'اعرض الطرق التي استكشفتها' }).click(); await expect.poll(() => page.evaluate(() => JSON.stringify((window as any).__map.getStyle().layers.map((l: any) => l.id)).includes('explored'))).toBe(true);
});
test('long trip: regular breaks and the fuel gap are shown', async ({ page }) => {
  await routed(page, [B, [42.5053, 18.2164, 'أبها']]); await page.getByRole('button', { name: 'خدمات الطريق' }).click(); await expect(page.getByRole('heading', { name: 'توقفات دورية' })).toBeVisible({ timeout: 20000 }); await expect(page.locator('.row', { hasText: /^قرب/ }).first()).toBeVisible(); await expect(page.locator('.box', { hasText: 'أطول مسافة دون محطة مسجلة' })).toContainText(/مسجلة: [\d.]+ كم/);
});
test('text shared from another app opens the place', async ({ page }) => {
  await page.goto('/?share_text=' + encodeURIComponent('موقعنا https://www.google.com/maps/@24.7116,46.6744,17z')); await expect(page.locator('.sheet-body')).toContainText('24.71160, 46.67440', { timeout: 15000 });
});
test('arrival side is sent to the engine and kept', async ({ page }) => {
  await routed(page, [A, B]); await page.getByRole('button', { name: 'تفاصيل الوصول' }).click(); const re = page.waitForRequest((r) => r.url().endsWith('/api/plan')); await page.getByRole('radio', { name: 'على يميني' }).click(); expect((await re).postDataJSON().stops.at(-1).side).toBe('right');
});
