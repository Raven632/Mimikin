import { test, expect, blurOf } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';
import { touch } from '../scene.js';

// Телефон, H: свайп кадра под размытием. Копии соседей в ленте свайпа испечены заранее (bakeAhead): ни один кадр ленты не рисуется
// с CSS filter — это и было «листаешь — лагает» в Safari
test('свайп под H: копии соседей испечены заранее — ни одна не рисуется с CSS filter, после свайпа кадр — тоже копия', async ({ page }) => {
  await mockGallery(page);
  // Кадры с сервера: соседей просмотр грузит заранее (decodeIn) по тем же адресам, что у копий ленты. В режиме «это устройство» без файлов
  // игры (мок) сосед — миниатюра, которую заранее не грузят: её копия печётся по load, а до того — CSS filter
  await page.addInitScript(() => { localStorage.setItem('rpg_blur', '1'); localStorage.setItem('rpg_gallery_work', 'server'); });
  await openTrio(page);
  const img = page.locator('.gallery-view > img:not(.gallery-layer)');
  await expect.poll(() => blurOf(img)).toBe('baked');
  // Соседи загружены заранее (preload) — даём им испечься
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    window.__layerBlur = [];
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) {
        if (!n.classList?.contains('gallery-layer')) continue;
        // К первой отрисовке картинки: уже загружена — к ближайшему кадру (rAF — до него), ещё нет (тест подменяет ответы, кэш картинок
        // Playwright выключает) — к её load: рисовать до него нечего
        const look = () => window.__layerBlur.push(n.hasAttribute('data-blur') ? 'baked' : getComputedStyle(n).filter);
        requestAnimationFrame(() => { if (n.complete) look(); else n.addEventListener('load', look, { once: true }); });
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  const t = await touch(page);
  await t.down(300, 400);
  await t.move(290, 400);
  await t.move(180, 400);
  await t.move(90, 400);
  await t.up();
  await expect(img).toHaveAttribute('src', /p2\.png/);
  const seen = await page.evaluate(() => window.__layerBlur);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((x) => x === 'baked')).toBe(true);
  await expect.poll(() => blurOf(img)).toBe('baked');
});
