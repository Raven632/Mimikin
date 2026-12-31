import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockGallery } from '../galleryMock.js';
import { startShow } from '../filmMock.js';
import { mockScene, openScene } from '../scene.js';

// Экран не гаснет в «Показе» (keepAwake.js): считаем запросы блокировки экрана. Без показа их нет. «Дальше похожие» держит экран
// так же, но вход в цепочку выключен (frontend/src/framePicks.js)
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

  test('сцена с «Авто», которую скрыли (H) и оставили: через десять минут экран может гаснуть', async ({ page }) => {
    await spyWakeLock(page);
    await page.clock.install();
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, ...Array.from({ length: 5 }, (_, i) => ({ k: 'say', who: '', text: `L${i}` }))] }) });
    await openScene(page);
    await expect(page.locator('.scene-text')).toHaveText('L0');
    await expect.poll(() => asked(page)).toBeGreaterThan(0);
    await page.locator('.scene-bar .gallery-play', { hasText: 'Авто' }).click();
    await page.keyboard.press('h');
    await expect(page.locator('.scene-text')).toHaveCount(0);
    const held = () => page.evaluate(() => window.__wake.asked - window.__wake.released);
    expect(await held()).toBeGreaterThan(0);
    for (let i = 0; i < 24; i++) await page.clock.runFor(30_000);
    expect(await held()).toBe(0);
  });
});
