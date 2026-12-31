import { test, expect, openLibrary, menu, openSites } from '../fixtures.js';

test.describe('пусто, загрузка, ошибка', () => {
  test('пустая библиотека: экран приветствия, статистика без нулей', async ({ page }) => {
    await page.route(/\/api\/games(\?.*)?$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.continue()));
    await page.goto('/');
    await expect(page.locator('.welcome')).toBeVisible();
    await expect(page.locator('.welcome-title')).toHaveText('Первая игра');
    await expect(page.locator('.empty-state')).toHaveCount(0);
    await menu(page, 'Статистика');
    await expect(page.locator('.stats-content .state-empty')).toContainText('Статистики пока нет');
  });

  test('список игр не пришёл (500) — ошибка с «Ещё раз», а не «Библиотека пока пустая»; повтор показывает игры', async ({ page }) => {
    let fail = true;
    await page.route(/\/api\/games(\?.*)?$/, (route) => (fail && route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: 'x' } }) : route.continue()));
    await page.goto('/');
    await expect(page.locator('.library > .state-error')).toContainText('Не удалось загрузить библиотеку');
    await expect(page.locator('.welcome')).toHaveCount(0);
    fail = false;
    await page.locator('.library > .state-error .state-retry').click();
    await expect(page.locator('.home-continue')).toBeVisible();
    await expect(page.locator('.state-error')).toHaveCount(0);
  });

  test('Библиотека грузится, не пришла или пуста: кнопок «Фильтры» и «Порядок» нет, сообщение не липнет к шапке; игры пришли — кнопки в ряду над ними', async ({ page }) => {
    await openLibrary(page);
    let answer = 'fail';
    let release;
    const held = new Promise((done) => { release = done; });
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      if (answer === 'wait') await held;
      if (answer === 'fail') return route.fulfill({ status: 500, json: { error: 'x' } });
      return answer === 'none' ? route.fulfill({ json: [] }) : route.continue();
    });
    const buttons = page.locator('.filters-toggle, .sort-order');
    const gap = (sel) => page.evaluate((q) => document.querySelector(q).getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom, sel);
    // Страница помнит вкладку: после перезагрузки снова «Библиотека»
    await page.reload();
    await expect(page.locator('.library > .state-error')).toBeVisible();
    await expect(buttons).toHaveCount(0);
    expect(await gap('.library > .state-error')).toBeGreaterThanOrEqual(16);
    answer = 'none';
    await page.reload();
    await expect(page.locator('.library .welcome')).toBeVisible();
    await expect(buttons).toHaveCount(0);
    expect(await gap('.library .welcome')).toBeGreaterThanOrEqual(16);
    answer = 'wait';
    await page.reload();
    await expect(page.locator('.library-wait')).toBeVisible();
    await expect(buttons).toHaveCount(0);
    answer = 'games';
    release();
    await expect(page.locator('.lib-top .filters-toggle')).toBeVisible();
    await expect(page.locator('.lib-top .sort-order')).toBeVisible();
  });

  test('ревизия не собралась — ошибка с «Ещё раз», повтор её собирает', async ({ page }) => {
    let fail = true;
    await page.route('**/api/games/audit', (route) => (fail ? route.fulfill({ status: 500, json: { error: 'x' } }) : route.continue()));
    await openLibrary(page);
    await menu(page, 'Статистика');
    await page.locator('.library-tab', { hasText: 'Ревизия' }).click();
    await expect(page.locator('.state-error')).toContainText('Не удалось собрать ревизию');
    fail = false;
    await page.locator('.state-error .state-retry').click();
    await expect(page.locator('.state-error')).toHaveCount(0);
    await expect(page.locator('.audit-hint').first()).toBeVisible();
  });

  test('сайт не ответил — ошибка с «Ещё раз»; «Отложенные» пуст и говорит, как туда попасть', async ({ page }) => {
    await openLibrary(page);
    await openSites(page);
    await expect(page.locator('.catalog-content .state-error')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.catalog-content .state-retry')).toBeVisible();
    await page.locator('.catalog-sources .chip', { hasText: 'Отложенные' }).click();
    await expect(page.locator('.catalog-content .state-empty')).toContainText('Список «Отложенные» пуст');
    await expect(page.locator('.catalog-content .state-empty')).toContainText('закладкой на её карточке');
  });
});
