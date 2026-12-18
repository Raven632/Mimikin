import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockGallery } from '../galleryMock.js';
import { startShow } from '../filmMock.js';

// Экран не гаснет в «Показе» (keepAwake.js): считаем запросы блокировки экрана. Без показа их нет. «Дальше похожие» держит экран
// так же, но в этой версии входа в цепочку нет (frontend/src/framePicks.js)
const spyWakeLock = (page) => page.addInitScript(() => {
  window.__wake = { asked: 0, released: 0 };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {
    request: async () => { window.__wake.asked++; return { release: async () => { window.__wake.released++; }, addEventListener() {} }; },
  } });
});
const asked = (page) => page.evaluate(() => window.__wake.asked);
const open = async (page) => {
  await openLibrary(page);
  await openGame(page, 'Starfall Inn');
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-tile').first().click({ timeout: 20_000 });
};

test.describe('экран не гаснет, пока кадры листаются сами', () => {
  test('«Показ»: блокировка берётся при запуске и отпускается при остановке', async ({ page }) => {
    await spyWakeLock(page);
    await mockGallery(page);
    await open(page);
    expect(await asked(page)).toBe(0);
    await startShow(page);
    await expect.poll(() => asked(page)).toBeGreaterThan(0);
    await page.locator('.gallery-bar').getByRole('button', { name: 'Показ' }).click();
    await expect.poll(() => page.evaluate(() => window.__wake.released)).toBeGreaterThan(0);
  });
});
