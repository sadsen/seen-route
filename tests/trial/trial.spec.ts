import { expect, test, type FrameLocator, type Page } from '@playwright/test';
const open = async (page: Page, how: string): Promise<FrameLocator> => { await page.goto(how); const f = page.frameLocator('iframe'); await expect(f.getByRole('textbox', { name: 'بحث عن وجهة' })).toBeVisible({ timeout: 40000 }); return f; };
const watch = (page: Page) => { const bad: string[] = []; page.on('pageerror', (e) => bad.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') bad.push(m.text()); }); page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1:8791|blob:|data:)/.test(r.url())) bad.push(r.url()); }); return bad; };
const tab = (f: FrameLocator, n: string) => f.locator('.tabs').getByRole('button', { name: n, exact: true });
async function route(f: FrameLocator) {
  await f.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('24.7336, 46.5734'); await f.locator('.row', { hasText: 'إحداثيات' }).click(); await f.getByRole('button', { name: 'ابدأ من هنا' }).click();
  const add = f.getByRole('button', { name: /أضف/ }).first(); if (await add.isVisible()) await add.click();
  await f.getByRole('textbox').first().fill('24.7136, 46.6753'); await f.locator('.row', { hasText: 'إحداثيات' }).click();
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
test('search and trial note', async ({ page }) => {
  const bad = watch(page), f = await open(page, '/frame');
  await f.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('المملكة'); await expect(f.locator('.sheet-body .row').filter({ hasText: 'المملكة' }).first()).toBeVisible(); await page.screenshot({ path: 'test-report/trial-search.png' });
  await tab(f, 'المزيد').click(); await expect(f.getByText('نسخة تجربة: مدينة الرياض')).toBeVisible(); await expect(f.getByRole('button', { name: 'دون إنترنت' })).toHaveCount(0); await page.screenshot({ path: 'test-report/trial-more.png' });
  expect(bad).toEqual([]);
});
test('a stop outside Riyadh is explained, and a loop works', async ({ page }) => {
  const bad = watch(page), f = await open(page, '/frame');
  await f.getByRole('textbox', { name: 'بحث عن وجهة' }).fill('24.7336, 46.5734'); await f.locator('.row', { hasText: 'إحداثيات' }).click(); await f.getByRole('button', { name: 'ابدأ من هنا' }).click(); await f.getByRole('button', { name: /أضف/ }).first().click();
  await f.getByRole('textbox').first().fill('21.4225, 39.8262'); await f.locator('.row', { hasText: 'إحداثيات' }).click(); await expect(f.getByRole('alert')).toContainText('نسخة التجربة تغطي الرياض فقط');
  await tab(f, 'المساعد').click(); await f.getByRole('textbox').first().fill('أبي جولة 40 دقيقة'); await f.getByRole('button', { name: 'نفّذ' }).click(); await page.waitForTimeout(2500); await page.screenshot({ path: 'test-report/trial-loop.png' });
  expect(bad).toEqual([]);
});
