import { test, expect, jdConnected } from '../fixtures.js';

// «Добавить игру» на телефоне: пункт меню шапки открывает шторку с выбором (AddGameMenu.jsx)
const shot = (page, name) => page.screenshot({ path: `e2e/report/addlink/${name}.png` });
const LINK = 'https://gofile.io/d/AbCdEf';

test('телефон: шторка «Добавить игру» — файлы или ссылка, строки от 44 px, ссылка уходит на сервер', async ({ page }) => {
  await jdConnected(page);
  const sent = [];
  await page.route('**/api/downloads', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { key: 'link:0123456789ab' } });
  });
  await page.goto('/');
  await page.locator('.header-menu-btn').click();
  await page.locator('.header-menu-item', { hasText: 'Добавить игру' }).click();
  const sheet = page.locator('.add-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.header-menu-item').first()).toHaveText('Файлы или архив');
  expect((await sheet.locator('.header-menu-item').first().boundingBox()).height).toBeGreaterThanOrEqual(44);
  await shot(page, '05 Телефон меню');
  await sheet.locator('input[type=url]').fill(LINK);
  expect((await sheet.locator('.cat-link-form button').boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect((await sheet.locator('input[type=url]').boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, '06 Телефон по ссылке');
  await sheet.locator('.cat-link-form button').tap();
  await expect(page.locator('.toast.show')).toContainText('Загрузка пошла');
  await expect(sheet).toHaveCount(0);
  expect(sent).toEqual([{ url: LINK }]);
});

test('телефон: «Файлы или архив» открывает выбор файлов', async ({ page }) => {
  await jdConnected(page);
  await page.goto('/');
  await page.locator('.header-menu-btn').click();
  await page.locator('.header-menu-item', { hasText: 'Добавить игру' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.add-sheet .header-menu-item').first().tap();
  await chooser;
  await expect(page.locator('.add-sheet')).toHaveCount(0);
});

test('телефон: отказ сервера под полем в шторке', async ({ page }) => {
  await jdConnected(page);
  await page.route('**/api/downloads', (route) => (route.request().method() !== 'POST' ? route.fallback()
    : route.fulfill({ status: 400, json: { error: 'x', reason: 'site' } })));
  await page.goto('/');
  await page.locator('.header-menu-btn').click();
  await page.locator('.header-menu-item', { hasText: 'Добавить игру' }).click();
  await page.locator('.add-sheet input[type=url]').fill('https://example.com/a');
  await page.locator('.add-sheet .cat-link-form button').tap();
  await expect(page.locator('.add-sheet .add-link-bad')).toBeVisible();
});

test('телефон: MyJDownloader не подключён — строка и кнопка в шторке', async ({ page }) => {
  await page.route(/\/api\/settings$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const body = await res.json().catch(() => null);
  return route.fulfill({ response: res, json: { ...body, myjd: { set: false } } }).catch(() => {});
  });
  await page.goto('/');
  await page.locator('.header-menu-btn').click();
  await page.locator('.header-menu-item', { hasText: 'Добавить игру' }).click();
  await expect(page.locator('.add-sheet .cat-code-note')).toContainText('MyJDownloader');
  await expect(page.locator('.add-sheet input[type=url]')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
});
