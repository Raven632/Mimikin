import { test, expect, openHome, openLibrary, noHot } from '../fixtures.js';

// Шапка телефона: глаз на всех вкладках, цели не меньше 44, четыре вкладки с подписями, 320 без прокрутки вбок
test.describe('шапка телефона', () => {
  test.beforeEach(async ({ page }) => { await noHot(page); });

  test('глаз «Скрыть обложки» в шапке на всех четырёх вкладках; все цели шапки не меньше 44; значки без подписей', async ({ page }) => {
    await openHome(page);
    for (const name of ['Главная', 'Библиотека', 'Галерея', 'Найти']) {
      await page.locator('.nav-tab', { hasText: name }).click();
      await expect(page.locator('.nav-tab.active')).toContainText(name);
      const eye = page.locator('header .cover-toggle');
      await expect(eye, name).toBeVisible();
      for (const loc of [eye, page.locator('.header-menu-btn'), page.locator('.nav-tab').first(), page.locator('.nav-tab.active')]) {
        const box = await loc.boundingBox();
        expect(box.width, `${name}: ширина`).toBeGreaterThanOrEqual(43.5);
        expect(box.height, `${name}: высота`).toBeGreaterThanOrEqual(43.5);
      }
    }
    // Глаз работает с любой вкладки: обложки скрыты, ещё раз — показаны
    await page.locator('header .cover-toggle').click();
    await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
    await page.locator('header .cover-toggle').click();
    await expect(page.locator('.app-container')).not.toHaveClass(/covers-hidden/);
    // На телефоне (≤560) подписи разделов убраны из вида, остаются для чтения с экрана; вбок страница не листается и на 320
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    const hidden = () => page.locator('.nav-label').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width <= 2));
    expect(await hidden()).toEqual([true, true, true, true]);
    await expect(page.locator('.nav-tab', { hasText: 'Найти' })).toHaveCount(1);
    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await hidden()).toEqual([true, true, true, true]);
    const box = await page.locator('.header-menu-btn').boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    // Одна строка: лупа, глаз и знак человека не падают под разделы (344 — складной телефон, 320 — маленький iPhone)
    for (const width of [344, 320]) {
      await page.setViewportSize({ width, height: 700 });
      const mids = await page.locator('.nav-tab, .header-find-btn, header .cover-toggle, .header-menu-btn').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
      expect(mids).toHaveLength(7);
      expect(Math.max(...mids) - Math.min(...mids), `${width}px`).toBeLessThanOrEqual(1);
    }
  });

  test('Библиотека на телефоне: «Фильтры» открывает списки, не меньше 44 по высоте', async ({ page }) => {
    await openLibrary(page);
    const btn = page.locator('.lib-actions .filters-toggle');
    expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
    await btn.tap();
    await expect(page.locator('.find-fsheet .lib-genre')).toBeVisible();
  });
});
