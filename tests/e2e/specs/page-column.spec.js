import { test, expect, openHome, noHot } from '../fixtures.js';
import { mockScene } from '../scene.js';

// Одна ширина страницы: левые края Главной, Библиотеки, «Найти» и вкладок Галереи совпадают. Поля — 20 (1440), 220 (2000; колонка 1600 по центру), 16 (телефон)
const FRAMES = [[1280, 720], [800, 600], [600, 800]].map(([w, h], i) => ({ file: `p${i}.png`, w, h, key: 'events/00001/Night scene' }));
async function mockGalleryPage(page) {
  await page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }));
  await page.route(/\/api\/pictures\/feed(\?.*)?$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
  await page.route(/\/api\/favorites(\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }] }) });
}
const left = async (loc) => Math.round((await loc.first().boundingBox()).x);
// Левый край содержимого: у блоков на всю ширину поля страницы — внутренний отступ
const inner = async (loc) => loc.first().evaluate((el) => Math.round(el.getBoundingClientRect().x + parseFloat(getComputedStyle(el).paddingLeft)));
const right = async (loc) => { const b = await loc.first().boundingBox(); return Math.round(b.x + b.width); };

for (const [width, edge] of [[1440, 20], [2000, 220]]) {
  test.describe(`колонка страницы, ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    test('левые края совпадают; правый — край колонки', async ({ page }) => {
      await noHot(page);
      await mockGalleryPage(page);
      await openHome(page);
      expect(Math.abs(await inner(page.locator('.home-top')) - edge), 'Главная').toBeLessThanOrEqual(1);
      await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
      const card = page.locator('.library > .game-card');
      await expect(card.first()).toBeVisible();
      expect(Math.abs(await left(card) - edge), 'Библиотека').toBeLessThanOrEqual(1);
      await page.locator('.nav-tab', { hasText: 'Найти' }).click();
      const chip = page.locator('.catalog-sources .chip');
      await expect(chip.first()).toBeVisible();
      expect(Math.abs(await left(chip) - edge), 'Найти').toBeLessThanOrEqual(1);
      await page.locator('.nav-tab', { hasText: 'Галерея' }).click();
      const tabs = page.locator('.lib-tabs:visible [role="tab"]');
      for (const name of ['Лента', 'Избранное', 'Сцены']) {
        await tabs.filter({ hasText: name }).click();
        await expect(tabs.filter({ hasText: name })).toHaveAttribute('aria-selected', 'true');
        expect(Math.abs(await left(tabs) - edge), `Галерея › ${name}`).toBeLessThanOrEqual(1);
      }
      await tabs.filter({ hasText: 'Лента' }).click();
      const frame = page.locator('.feed-frame');
      await expect(frame.first()).toBeVisible();
      expect(Math.abs(await left(frame) - edge), 'кадр Ленты слева').toBeLessThanOrEqual(1);
      // Справа кадры не выходят за колонку (ряды растягиваются до неё, но у последнего ряда может быть свободное место)
      expect(Math.max(...await frame.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().right)))), 'кадры Ленты справа').toBeLessThanOrEqual(width - edge + 1);
      await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
      // Сетка до края колонки: правый край блока игр минус его правое поле
      const grid = await page.locator('.library').first().evaluate((el) => Math.round(el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight)));
      expect(Math.abs(grid - (width - edge)), 'Библиотека справа').toBeLessThanOrEqual(2);
    });
  });
}

test.describe('колонка страницы, телефон 390', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('поля 16; кадр Ленты — от края до края (нарочно)', async ({ page }) => {
    await noHot(page);
    await mockGalleryPage(page);
    await openHome(page);
    expect(Math.abs(await inner(page.locator('.home-top')) - 16), 'Главная').toBeLessThanOrEqual(1);
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).tap();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    expect(Math.abs(await left(page.locator('.library > .game-card')) - 16), 'Библиотека').toBeLessThanOrEqual(1);
    await page.locator('.nav-tab', { hasText: 'Найти' }).tap();
    await expect(page.locator('.catalog-sources .chip').first()).toBeVisible();
    expect(Math.abs(await left(page.locator('.catalog-sources .chip')) - 16), 'Найти').toBeLessThanOrEqual(1);
    await page.locator('.nav-tab', { hasText: 'Галерея' }).tap();
    const frame = page.locator('.feed-frame');
    await expect(frame.first()).toBeVisible();
    expect(await left(frame)).toBe(0);
    expect(await right(frame)).toBe(390);
    expect(Math.abs(await left(page.locator('.lib-tabs:visible [role="tab"]')) - 16), 'Галерея').toBeLessThanOrEqual(1);
  });
});
