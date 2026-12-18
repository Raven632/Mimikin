import { test, expect } from '../fixtures.js';
import { mockScene, openScene } from '../scene.js';

// Крупная картинка в плеере сцены на компьютере: «+», «−» и «0», Ctrl + колесо (щипок тачпада), увеличенную тащат мышью —
// нажатие после сдвига не листает; «Заполнить» нет — на широком экране кадр полей сверху и снизу не оставляет; F — во весь
// экран, там панель гаснет через 3 с и возвращается движением мыши

// Кадр 816×459 (16:9): на широком экране увеличенный шире и выше окна — его можно тащить
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="816" height="459"><rect width="816" height="459" fill="#334"/></svg>';
const lines = (n) => Array.from({ length: n }, (_, i) => ({ k: 'say', who: '', text: `Line ${i + 1}` }));
const scale = (page) => page.evaluate(() => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.scene-stage')).transform));

test.describe('плеер сцены: крупная картинка на компьютере', () => {
  test('«+», «−», «0» и Ctrl + колесо увеличивают весь экран сцены; увеличенный тащат мышью, нажатие после сдвига — не «дальше»', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, ...lines(4)] }) });
    await page.route(/\/api\/gallery\/Starfall_Inn\/image\?/, (route) => route.fulfill({ body: SVG, contentType: 'image/svg+xml' }));
    await openScene(page);
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Line 1');
    await page.waitForFunction(() => document.querySelector('.scene-pic')?.naturalWidth === 816);
    await expect(page.locator('.scene-bar .gallery-play[aria-label="Заполнить"]')).toHaveCount(0);
    await page.keyboard.press('+');
    expect((await scale(page)).a).toBeCloseTo(1.25, 3);
    await page.keyboard.press('+');
    expect((await scale(page)).a).toBeCloseTo(1.5625, 3);
    await page.keyboard.press('-');
    expect((await scale(page)).a).toBeCloseTo(1.25, 3);
    await page.keyboard.press('0');
    expect((await scale(page)).a).toBe(1);
    // Ctrl + колесо: шаг вверх — крупнее; реплика та же
    const box = await page.locator('.scene').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.evaluate(() => document.querySelector('.scene-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true, clientX: 720, clientY: 300 })));
    expect((await scale(page)).a).toBeCloseTo(1.25, 3);
    await expect(text).toHaveText('Line 1');
    // Увеличенный тащат мышью: сдвиг есть, реплика стоит
    const before = (await scale(page)).e;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 3, { steps: 6 });
    await page.mouse.up();
    expect((await scale(page)).e).toBeLessThan(before - 50);
    await expect(text).toHaveText('Line 1');
    // Нажатие без сдвига — дальше, увеличение держится
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    await expect(text).toHaveText('Line 2');
    expect((await scale(page)).a).toBeCloseTo(1.25, 3);
    await page.keyboard.press('0');
    expect((await scale(page)).a).toBe(1);
  });

  // Настоящая клавиша Ctrl, а не только ctrlKey у колеса: Ctrl держать — ещё и пропуск, и он не должен листать реплики, пока
  // человек увеличивает картинку
  test('Ctrl + колесо мышью: картинка крупнее, реплика та же — пропуск по Ctrl не включается; Ctrl держат без колеса — пропуск', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, ...lines(12)] }) });
    await page.route(/\/api\/gallery\/Starfall_Inn\/image\?/, (route) => route.fulfill({ body: SVG, contentType: 'image/svg+xml' }));
    await openScene(page);
    const text = page.locator('.scene-text');
    const skipBtn = page.locator('.scene .gallery-play', { hasText: 'Пропуск' });
    await expect(text).toHaveText('Line 1');
    await page.waitForFunction(() => document.querySelector('.scene-pic')?.naturalWidth === 816);
    const box = await page.locator('.scene').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.keyboard.down('Control');
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(250); }
    // Ctrl ещё держат после колеса — пропуск так и не встаёт
    await page.waitForTimeout(600);
    await expect(skipBtn).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.up('Control');
    expect((await scale(page)).a).toBeGreaterThan(1.5);
    await expect(text).toHaveText('Line 1');
    // Ctrl держат без колеса — пропуск, как раньше
    await page.keyboard.press('0');
    await page.keyboard.down('Control');
    await expect(skipBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(text).not.toHaveText('Line 1');
    await page.keyboard.up('Control');
    await expect(skipBtn).toHaveAttribute('aria-pressed', 'false');
  });

  test('F — во весь экран: панель гаснет через 3 с, мышь её возвращает; F ещё раз — обычный экран', async ({ page }) => {
    await mockScene(page, { scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, ...lines(3)] }) });
    await openScene(page);
    await expect(page.locator('.scene-text')).toHaveText('Line 1');
    test.skip(!(await page.evaluate(() => document.fullscreenEnabled)), 'браузер без полноэкранного режима');
    const btn = page.locator('.scene-bar .gallery-play[aria-label="Во весь экран"]');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    // Мышь над панелью держит её — уводим на картинку
    await page.mouse.move(700, 250);
    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains('scene') || false)).toBe(true);
    await expect(page.locator('.scene-bar .gallery-play[aria-label="Выйти из полноэкранного режима"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.scene-ui.bar-off')).toHaveCount(1, { timeout: 6000 });
    await page.mouse.move(720, 260);
    await expect(page.locator('.scene-ui.bar-off')).toHaveCount(0);
    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
  });
});
