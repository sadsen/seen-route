import { expect, test, type FrameLocator, type Page } from '@playwright/test';
const open = async (page: Page, how: string): Promise<FrameLocator> => { await page.goto(how); const f = page.frameLocator('iframe'); await expect(f.getByRole('textbox', { name: 'بحث عن وجهة' })).toBeVisible({ timeout: 40000 }); return f; };
const watch = (page: Page) => { const bad: string[] = []; page.on('pageerror', (e) => bad.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') bad.push(m.text()); }); page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1:8791|blob:|data:)/.test(r.url())) bad.push(r.url()); }); return bad; };
const tab = (f: FrameLocator, n: string) => f.locator('.tabs').getByRole('button', { name: n, exact: true });
async function route(f: FrameLocator) {
  await f.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('24.7336, 46.5734'); await f.locator('.row', { hasText: 'إحداثيات' }).click(); await expect(f.getByText('بقيت نقطة الانطلاق')).toBeVisible();
  await f.getByRole('textbox', { name: 'بحث عن نقطة الانطلاق' }).fill('24.7136, 46.6753'); await f.locator('.row', { hasText: 'إحداثيات' }).click();
  await expect(f.locator('.alt').first()).toBeVisible({ timeout: 30000 });
}
for (const how of ['/frame', '/opaque']) {
  test(`${how}: route, ban bridges, analysis, simulated navigation`, async ({ page }) => {
    const bad = watch(page), f = await open(page, how);
    await route(f); const before = await f.locator('.alt').first().innerText(); await page.waitForTimeout(3500); await page.screenshot({ path: `test-report/trial${how.replace('/', '-')}-route.png` });
    await tab(f, 'التفضيلات').click(); await f.locator('[data-pref=bridges]').getByRole('radio', { name: 'ممنوع', exact: true }).click(); await tab(f, 'الخريطة').click(); await expect(f.locator('.alt').first()).toBeVisible({ timeout: 30000 });
    await expect(f.locator('.alt').first()).not.toHaveText(before); await page.waitForTimeout(3000); await page.screenshot({ path: `test-report/trial${how.replace('/', '-')}-avoid.png` });
    for (const n of ['GPX', 'شارك', 'ابدأ الملاحة', 'حدد موقعي']) await expect(f.getByRole('button', { name: n, exact: true })).toHaveCount(0);
    await f.getByRole('button', { name: 'محاكاة الملاحة' }).click(); await page.waitForTimeout(4000); await page.screenshot({ path: `test-report/trial${how.replace('/', '-')}-nav.png` });
    expect(bad).toEqual([]);
  });
}
test('Al Mahdiyah to Diriyah without bridges and tunnels goes through Wadi Hanifa', async ({ page }) => {
  const bad = watch(page), f = await open(page, '/frame');
  await tab(f, 'التفضيلات').click(); for (const id of ['bridges', 'tunnels']) await f.locator(`[data-pref=${id}]`).getByRole('radio', { name: 'يفضل تجنبه', exact: true }).click(); await tab(f, 'الخريطة').click();
  await f.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('الدرعية'); await f.locator('.results .row', { hasText: 'منطقة' }).first().click(); await f.getByRole('textbox', { name: 'بحث عن نقطة الانطلاق' }).fill('المهدية'); await f.locator('.results .row', { hasText: 'منطقة' }).first().click();
  await expect(f.locator('.alt[data-role=full]')).toHaveAttribute('aria-checked', 'true', { timeout: 30000 }); await expect(f.getByTestId('small-bridges')).toBeVisible(); await expect(f.getByTestId('structures')).toContainText('وادي حنيفة'); await page.waitForTimeout(3500); await page.screenshot({ path: 'test-report/trial-wadi.png' });
  await f.getByTestId('structures').scrollIntoViewIfNeeded(); await page.screenshot({ path: 'test-report/trial-wadi-bridge.png' }); expect(bad).toEqual([]);
});
test('opened from its own address, the same build uses the real position and real navigation', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await context.setGeolocation({ longitude: 46.502831, latitude: 24.647625, accuracy: 9 }); const bad = watch(page); await page.goto('/index.html');
  await expect(page.locator('.stops .from')).toContainText('بدقة 9 م', { timeout: 40000 }); await page.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('24.748303, 46.571768'); await page.locator('.row', { hasText: 'إحداثيات' }).click();
  await expect(page.locator('.alt').first()).toBeVisible({ timeout: 30000 }); await expect(page.locator('.stops .from')).toContainText('موقعي الحالي'); await expect(page.getByRole('button', { name: 'ابدأ الملاحة' })).toBeVisible(); await expect(page.getByRole('button', { name: 'حدد موقعي' })).toBeVisible(); expect(bad).toEqual([]);
});
test('search and trial note', async ({ page }) => {
  const bad = watch(page), f = await open(page, '/frame');
  await f.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('المملكة'); await expect(f.locator('.sheet-body .row').filter({ hasText: 'المملكة' }).first()).toBeVisible(); await page.screenshot({ path: 'test-report/trial-search.png' });
  await tab(f, 'المزيد').click(); await expect(f.getByText('نسخة تجربة: مدينة الرياض')).toBeVisible(); await expect(f.getByRole('button', { name: 'دون إنترنت' })).toHaveCount(0); await page.screenshot({ path: 'test-report/trial-more.png' });
  expect(bad).toEqual([]);
});
test('a stop outside Riyadh is explained, and a loop works', async ({ page }) => {
  const bad = watch(page), f = await open(page, '/frame');
  await f.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('24.7336, 46.5734'); await f.locator('.row', { hasText: 'إحداثيات' }).click(); 
  await f.getByRole('textbox', { name: 'بحث عن نقطة الانطلاق' }).fill('21.4225, 39.8262'); await f.locator('.row', { hasText: 'إحداثيات' }).click(); await expect(f.getByRole('alert')).toContainText('نسخة التجربة تغطي الرياض فقط');
  await tab(f, 'المساعد').click(); await f.getByRole('textbox').first().fill('أبي جولة 40 دقيقة'); await f.getByRole('button', { name: 'نفّذ' }).click(); await page.waitForTimeout(2500); await page.screenshot({ path: 'test-report/trial-loop.png' });
  expect(bad).toEqual([]);
});

test('at its own address: layers can be picked, and choices and layer are kept for the next visit', async ({ page }) => {
  const ready = async () => { await page.goto('/index.html'); await page.waitForFunction(() => (window as any).__map?.getStyle()?.layers.length > 20, null, { timeout: 40000 }); }, ids = () => page.evaluate(() => (window as any).__map.getStyle().layers.map((l: any) => l.id) as string[]);
  const pick = (n: string) => page.getByRole('radio', { name: n, exact: true }).click(), tabs = (n: string) => page.locator('.tabs').getByRole('button', { name: n, exact: true });
  await ready(); await tabs('التفضيلات').click(); for (const id of ['bridges', 'tunnels']) await page.locator(`[data-pref=${id}]`).getByRole('radio', { name: 'يفضل تجنبه', exact: true }).click();
  await tabs('الخريطة').click(); await page.getByRole('button', { name: 'الطبقات' }).click(); await pick('تضاريس'); await expect.poll(ids).toContain('hills'); await pick('قمر صناعي'); await expect.poll(ids).toContain('sat'); expect(await ids()).not.toContain('main-sur'); await pick('قمر وطرق'); await expect.poll(ids).toContain('main-sur'); expect(await ids()).toContain('sat');
  await page.goto('about:blank'); await ready(); await expect.poll(ids).toContain('sat'); await tabs('التفضيلات').click(); for (const id of ['bridges', 'tunnels']) await expect(page.locator(`[data-pref=${id}]`).getByRole('radio', { name: 'يفضل تجنبه', exact: true })).toBeChecked();
});
test('framed: imagery that cannot load is not offered, service roads are', async ({ page }) => {
  const bad = watch(page), f = await open(page, '/opaque'); await f.getByRole('button', { name: 'الطبقات' }).click(); await expect(f.getByText('لا تعملان داخل صفحات')).toBeVisible(); await expect(f.getByRole('radio', { name: 'قمر صناعي' })).toHaveCount(0); await f.getByRole('switch', { name: /طرق الخدمة/ }).click(); await page.waitForTimeout(1500); expect(bad).toEqual([]);
});
