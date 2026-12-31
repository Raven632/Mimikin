import { test, expect, settled } from '../fixtures.js';
import { mockLooks, openScenes, panel, option, wearing, SHOP } from '../lookMock.js';
import { touch } from '../scene.js';

// «Внешность» на телефоне: кнопка — в листе «Фильтры» сразу после «Тегов», выбор — невысокий лист снизу без затемнения: над ним видно, как
// меняются обложки. Лёжа — список под «Фильтрами». Сервер и картинки — lookMock.js
const filters = (page) => page.locator('.gallery-row .row-filters');
const tool = (page) => page.locator('.find-fsheet .look-tool');
const open = async (page) => {
  await filters(page).tap();
  await settled(page.locator('.find-fsheet'));
  await tool(page).tap();
  await expect(page.locator('.find-fsheet')).toHaveCount(0);
  await settled(panel(page));
};
const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; });
// Ничего не вылезло вбок: ни страница, ни лист, ни подпись
const fits = async (page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(await panel(page).evaluate((e) => [...e.querySelectorAll('.look-head, .look-head > *, .look-sets, .look-set-head, .look-name, .look-err')].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.className || x.textContent))).toEqual([]);
};

test.describe('телефон: «Внешность»', () => {
  test('настройки нет — в листе «Фильтры» её нет', async ({ page }) => {
    await mockLooks(page, { sets: [] });
    await openScenes(page);
    await filters(page).tap();
    await expect(page.locator('.find-fsheet .tag-tool')).toBeVisible();
    await expect(tool(page)).toHaveCount(0);
  });

  test('в листе «Фильтры» — сразу после «Тегов»; числу «Фильтров» выбор не прибавляет', async ({ page }) => {
    await mockLooks(page);
    await openScenes(page);
    await filters(page).tap();
    await settled(page.locator('.find-fsheet'));
    await expect(page.locator('.find-fsheet .gallery-tools .gallery-play')).toHaveText(['Смотреть подряд', 'Случайная', 'Теги', 'Внешность']);
    expect((await box(tool(page))).h).toBeGreaterThanOrEqual(44);
    // Два на два: «Внешность» — не одна во втором ряду
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 664 });
      const rows = await page.locator('.find-fsheet .gallery-tools .gallery-play').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect([rows[0] === rows[1], rows[1] < rows[2], rows[2] === rows[3]], `${width}`).toEqual([true, true, true]);
    }
    await tool(page).tap();
    await settled(panel(page));
    await option(page, 'Доспех').tap();
    await wearing(page, 'v6-1');
    await expect(filters(page)).toHaveAccessibleName('Фильтры');
  });

  for (const w of [390, 360]) {
    test(`${w} точек: лист внизу, над ним видны обложки; нажали — они сменились, список листается под листом и остаётся на месте`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 664 });
      await mockLooks(page, { save: { v6: '0' } });
      await openScenes(page);
      await open(page);
      const p = await box(panel(page));
      expect([p.l, p.r, Math.round(p.b)]).toEqual([0, w, 664]);
      expect(p.h).toBeLessThanOrEqual(664 * 0.62 + 1);
      await fits(page);
      // Три образца в ряд, каждый — от 44 точек, видны целиком
      const tops = new Set();
      for (const o of await panel(page).locator('.look-item').all()) { const b = await box(o); tops.add(Math.round(b.t)); expect(b.w).toBeGreaterThanOrEqual(44); expect(b.h).toBeGreaterThanOrEqual(44); await expect(o).toBeInViewport({ ratio: 1 }); }
      expect(tops.size).toBe(1);
      // Хотя бы ряд обложек целиком над листом
      const first = await box(page.locator('.scene-tile').first());
      expect(first.b).toBeLessThan(p.t);
      const gallery = page.locator('.gallery');
      const t = await touch(page);
      const y = first.t + 40;
      await t.down(80, y + 60);
      for (let k = 1; k <= 8; k++) await t.move(80, y + 60 - k * 12);
      await t.up();
      await expect.poll(() => gallery.evaluate((e) => e.scrollTop)).toBeGreaterThan(20);
      await page.waitForTimeout(600);   // список докатился
      await expect(panel(page)).toBeVisible();
      const at = await gallery.evaluate((e) => e.scrollTop);
      await option(page, 'Вид 3').tap();
      await wearing(page, 'v6-2');
      expect(await gallery.evaluate((e) => e.scrollTop)).toBe(at);
      await expect(panel(page).getByRole('button', { name: 'Как в игре' })).toBeVisible();
      expect((await box(panel(page).getByRole('button', { name: 'Как в игре' }))).h).toBeGreaterThanOrEqual(44);
      await fits(page);
      // Мимо листа — закрылся он, сцена не открылась
      await page.locator('.scene-tile').nth(4).tap();
      await expect(panel(page)).toHaveCount(0);
      await expect(page.locator('.scene')).toHaveCount(0);
    });
  }

  test('четыре настройки на 360 точках: лист не выше 62 % экрана, листается внутри; «назад» закрывает только его, смахнули вниз — тоже', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 664 });
    await mockLooks(page, { sets: SHOP });
    await openScenes(page);
    await open(page);
    expect((await box(panel(page))).h).toBeLessThanOrEqual(664 * 0.62 + 1);
    await fits(page);
    const last = panel(page).locator('.look-set').nth(3);
    await last.scrollIntoViewIfNeeded();
    await last.locator('.look-item', { hasText: 'Есть' }).tap();
    await wearing(page, 's7-1');
    await page.goBack();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator('.gallery')).toBeVisible();
    await open(page);
    const p = await box(panel(page));
    const t = await touch(page);
    await t.down(180, p.t + 12);
    for (let k = 1; k <= 8; k++) await t.move(180, p.t + 12 + k * 20);
    await t.up();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator('.gallery')).toBeVisible();
  });

  test('лёжа: список под «Фильтрами», целиком на экране; повернули — он снова лист', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await mockLooks(page, { save: { v6: '0' } });
    await openScenes(page);
    await open(page);
    const p = await box(panel(page));
    const row = await box(page.locator('.gallery-row'));
    expect(p.t).toBeGreaterThanOrEqual(row.b - 8);
    expect(p.b).toBeLessThanOrEqual(390);
    expect(p.r).toBeLessThanOrEqual(844);
    await fits(page);
    for (const o of await panel(page).locator('.look-item').all()) await expect(o).toBeInViewport({ ratio: 1 });
    await option(page, 'Доспех').tap();
    await wearing(page, 'v6-1');
    await page.setViewportSize({ width: 390, height: 664 });
    await expect.poll(async () => { const b = await box(panel(page)); return [b.l, b.r, Math.round(b.b)]; }).toEqual([0, 390, 664]);
  });
});
