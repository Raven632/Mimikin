import { test, expect } from '../fixtures.js';
import { mockScene, openScene } from '../scene.js';

// Телефон: сердечко в панели плеера сцен — значок без подписи, цель от 44 px, нажатие кладёт кадр в «Избранное»
test('телефон: сердечко в панели — значок от 44 px, касание кладёт кадр в «Избранное»', async ({ page }) => {
  const puts = [];
  await page.route(/\/api\/favorites/, (route) => {
    const r = route.request();
    if (r.method() === 'PUT') { puts.push(r.postDataJSON()); return route.fulfill({ json: { success: true } }); }
    return route.fulfill({ json: r.method() === 'GET' ? [] : { success: true } });
  });
  await mockScene(page, { scene: () => ({ files: ['pic0.png'], screen: { w: 816, h: 624 }, steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Раз' }] }) });
  await openScene(page);
  const heart = page.locator('.scene-bar .gallery-fav');
  await expect(heart).toBeVisible();
  expect((await heart.innerText()).trim()).toBe('');
  const box = await heart.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await heart.tap();
  await expect.poll(() => puts.length).toBe(1);
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
});
