import { test, expect, openLibrary, menu } from '../fixtures.js';

// Одно правило для подсказок (Tip.jsx, floatPlace.js): плашка у мыши и целиком на экране — в том числе на широком окне,
// где страница увеличена (base.css, html { zoom }) и раньше плашку уносило вправо-вниз; элемент уехал — подсказка гаснет
test.describe('подсказки у мыши', () => {
  for (const [w, h] of [[1280, 800], [2560, 1440]]) {
    test(`значок в шапке, окно ${w}×${h}: плашка у мыши, хвостиком к ней, целиком на экране`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await openLibrary(page);
      const eye = page.locator('.cover-toggle').first();
      const eb = await eye.boundingBox();
      const m = { x: eb.x + eb.width * 0.4, y: eb.y + eb.height / 2 };
      await page.mouse.move(m.x - 30, m.y);
      await page.mouse.move(m.x, m.y);
      const tip = page.locator('.tip');
      await expect(tip).toBeVisible({ timeout: 3000 });
      await expect(tip).toHaveCSS('visibility', 'visible');
      const b = await tip.boundingBox();
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(w);
      expect(b.y + b.height).toBeLessThanOrEqual(h);
      // Под мышью: мышь над плашкой по горизонтали, плашка не дальше 32 + 9 px вёрстки (с увеличением страницы — больше) ниже неё
      expect(m.x).toBeGreaterThanOrEqual(b.x);
      expect(m.x).toBeLessThanOrEqual(b.x + b.width);
      expect(b.y).toBeGreaterThan(m.y);
      expect(b.y - m.y).toBeLessThanOrEqual(48 * (w / 1280));
    });
  }

  // Подсказки, которые повторяли подпись: у вкладок шапки и разделов настроек их нет
  test('вкладки шапки и разделы настроек — без подсказок: подпись видна и так', async ({ page }) => {
    await openLibrary(page);
    const nav = page.locator('.nav-tab', { hasText: 'Найти' });
    await expect(nav).not.toHaveAttribute('data-tip', /./);
    await nav.hover();
    await page.waitForTimeout(800);
    await expect(page.locator('.tip')).toHaveCount(0);
    await menu(page, 'Настройки');
    const tabs = page.locator('.settings-tab');
    await expect(tabs.first()).toBeVisible();
    expect(await tabs.evaluateAll((els) => els.filter((el) => el.hasAttribute('data-tip')).length)).toBe(0);
    await tabs.nth(1).hover();
    await page.waitForTimeout(800);
    await expect(page.locator('.tip')).toHaveCount(0);
  });

  test('элемент под плашкой уехал — подсказка гаснет', async ({ page }) => {
    await openLibrary(page);
    const btn = page.locator('.brand').first();
    const bb = await btn.boundingBox();
    await page.mouse.move(bb.x + 2, bb.y + 2);
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await expect(page.locator('.tip')).toBeVisible({ timeout: 3000 });
    await btn.evaluate((el) => { el.style.position = 'relative'; el.style.left = '300px'; });
    await expect(page.locator('.tip')).toHaveCount(0);
  });

  // Щелчок и Escape гасят подсказку; сдвиг мыши на пиксель её не возвращает, пока мышь не зайдёт на другой элемент
  for (const how of ['щелчка', 'Escape']) {
    test(`после ${how} подсказка не возвращается от сдвига мыши`, async ({ page }) => {
      await openLibrary(page);
      const btn = page.locator('.brand').first();
      const bb = await btn.boundingBox();
      const x = bb.x + bb.width / 2;
      const y = bb.y + bb.height / 2;
      await page.mouse.move(x - 5, y);
      await page.mouse.move(x, y);
      await expect(page.locator('.tip')).toBeVisible({ timeout: 3000 });
      if (how === 'Escape') await page.keyboard.press('Escape');
      else await page.mouse.down();
      await expect(page.locator('.tip')).toHaveCount(0);
      await page.mouse.move(x + 1, y);
      await page.mouse.move(x + 2, y);
      await page.waitForTimeout(700);
      await expect(page.locator('.tip')).toHaveCount(0);
      if (how !== 'Escape') await page.mouse.up();
    });
  }
});
