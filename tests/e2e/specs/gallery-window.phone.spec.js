import { test, expect, openLibrary } from '../fixtures.js';
import { mockScene } from '../scene.js';
import { mockFeed, openFeed } from '../feedMock.js';
import { mockGallery } from '../galleryMock.js';

// Окно «Галерея» на телефоне: кадр на всю ширину, по одному в ряду; кнопки на кадре и вкладки — не меньше 44 пикселей
const FRAMES = [[1280, 720], [800, 600], [600, 800]].map(([w, h], i) => ({ file: `p${i}.png`, w, h, key: 'loose' }));

test.describe('телефон: окно «Галерея»', () => {
  test('лента: по одному кадру на ширину экрана, значки на кадре и вкладки — от 44 пикселей', async ({ page }) => {
    await page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }));
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }] }) });
    await openLibrary(page);
    await page.locator('.nav-tab', { hasText: 'Галерея' }).tap();
    await expect(page.locator('.feed-frame').first()).toBeVisible();
    await expect(page.locator('.feed-row')).toHaveCount(0);
    const vw = page.viewportSize().width;
    const boxes = await page.locator('.feed-frame').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), w: Math.round(r.width) }; }));
    for (const b of boxes) expect(b.w).toBeGreaterThanOrEqual(vw - 2);
    expect(new Set(boxes.map((b) => b.x)).size).toBe(1);
    // Значки на кадре видны сразу и крупные
    for (const sel of ['.feed-heart', '.pic-act:not(.feed-heart)']) {
      const box = await page.locator(sel).first().boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    await expect(page.locator('.pic-act span').first()).toBeHidden();
    expect((await page.locator('.lib-tabs .chip').first().boundingBox()).height).toBeGreaterThanOrEqual(44);
  });

  // Вкладки подчёркнуты, как режимы «Найти»: все три на 390 px помещаются без прокрутки, выбранная — с золотой чертой
  test('вкладки: три в ряд без прокрутки, выбранная подчёркнута, каждая — не меньше 44 px', async ({ page }) => {
    await page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }));
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [{ id: 'Starfall_Inn', total: 3, frames: FRAMES }] } }));
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }] }) });
    await openLibrary(page);
    await page.locator('.nav-tab', { hasText: 'Галерея' }).tap();
    const row = page.locator('.lib-tabs:visible');
    await expect(row.locator('[role="tab"]')).toHaveCount(3);
    expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    for (const h of await row.locator('[role="tab"]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
    for (const tab of ['Сцены', 'Избранное', 'Лента']) {
      await row.locator('[role="tab"]', { hasText: tab }).tap();
      await expect(row.locator('[role="tab"][aria-selected="true"]')).toHaveText(tab);
      await expect(row.locator('[role="tab"][aria-selected="true"]')).toHaveCSS('border-bottom-color', 'rgb(201, 168, 76)');
      await expect.poll(async () => { const [r, c] = [await row.boundingBox(), await row.locator('[role="tab"][aria-selected="true"]').boundingBox()]; return c.x >= r.x - 1 && c.x + c.width <= r.x + r.width + 1; }).toBe(true);
    }
  });
});

// «Кадры» игры, открытые из ленты, — со своим ×; «Галерея» в шапке, нажатая ещё раз, закрывает их и возвращает в ленту. На iPhone
// в режиме приложения жеста «Назад» нет: без этого из «Кадров» было не выйти обратно в ленту (× прятало правило для окон-вкладок)
test('телефон: «Кадры» игры из ленты — × на месте, «Галерея» в шапке возвращает в ленту', async ({ page }) => {
  await mockFeed(page, { ids: ['Starfall_Inn'] });
  await mockGallery(page);
  await openFeed(page, { phone: true });
  const kadry = page.locator('.gallery:not(.feed)');
  await page.locator('.feed-all').first().tap();
  await expect(kadry.locator('.gallery-tile').first()).toBeVisible();
  await expect(kadry.locator('.gallery-head > .gallery-close')).toBeVisible();
  await expect(page.locator('.gallery.feed .gallery-head > .gallery-close')).toBeHidden();
  await page.locator('.nav-tab', { hasText: 'Галерея' }).tap();
  await expect(kadry).toHaveCount(0);
  await expect(page.locator('.gallery.feed .feed-frame').first()).toBeVisible();
  await expect(page.locator('.nav-tab.active')).toHaveText('Галерея');
  // И × тоже ведёт в ленту, а не из галереи
  await page.locator('.feed-all').first().tap();
  await kadry.locator('.gallery-head > .gallery-close').tap();
  await expect(kadry).toHaveCount(0);
  await expect(page.locator('.gallery.feed .feed-frame').first()).toBeVisible();
  await expect(page.locator('.nav-tab.active')).toHaveText('Галерея');
});
