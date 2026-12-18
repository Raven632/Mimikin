import { test, expect } from '../fixtures.js';
import { mockGallery, openTrio } from '../galleryMock.js';
import { mockScene } from '../scene.js';
import { openLibrary } from '../fixtures.js';

// Телефон: тихое касание двумя пальцами в окнах картинок и сцен — то же, что H (twoFinger.js), ещё одно — вернуть. Щипок
// (пальцы разошлись) и долгое касание — не скрытие. Касания — через CDP: настоящие touch-события браузера
async function fingers(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  return {
    // Два пальца по очереди, как рука: первый, второй, первый поднялся, второй поднялся
    tap: async (x, y, hold = 0) => {
      await send('touchStart', [[x - 40, y]]);
      await send('touchStart', [[x - 40, y], [x + 40, y]]);
      if (hold) await page.waitForTimeout(hold);
      await send('touchEnd', [[x + 40, y]]);
      await send('touchEnd', []);
    },
    pinch: async (x, y) => {
      await send('touchStart', [[x - 40, y], [x + 40, y]]);
      for (let k = 1; k <= 4; k++) await send('touchMove', [[x - 40 - 10 * k, y], [x + 40 + 10 * k, y]]);
      await send('touchEnd', []);
    },
  };
}
const hidden = (page) => page.evaluate(() => !!document.querySelector('.app-container.covers-hidden'));

test.describe('телефон: скрыть касанием двумя пальцами', () => {
  test('просмотр галереи: касание двумя пальцами скрывает, ещё одно возвращает; просмотр не закрылся; щипок и долгое касание — нет', async ({ page }) => {
    await mockGallery(page);
    await openTrio(page);
    const view = page.locator('.gallery-view');
    const box = await view.boundingBox();
    const f = await fingers(page);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await f.tap(x, y);
    await expect(page.locator('.gallery.covers-hidden')).toHaveCount(1);
    await expect(view).toBeVisible();
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /p1\.png/);
    await page.waitForTimeout(500);
    await f.tap(x, y);
    await expect(page.locator('.gallery.covers-hidden')).toHaveCount(0);
    await expect.poll(() => hidden(page)).toBe(false);
    await expect(view).toBeVisible();
    // Пальцы держали дольше 300 мс — не касание
    await f.tap(x, y, 450);
    await page.waitForTimeout(300);
    expect(await hidden(page)).toBe(false);
    // Щипок: расстояние между пальцами выросло — это масштаб, не скрытие
    await f.pinch(x, y);
    await page.waitForTimeout(300);
    expect(await hidden(page)).toBe(false);
  });

  test('«Её сцены» над игрой: касание двумя пальцами размывает галерею (библиотеки), игре не уходит; закрыли размытую — игре «Скрыть»', async ({ page }) => {
    const FRAME = '.game-frame iframe';
    await mockScene(page, { albums: ['events/00001/Night scene'], scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }] }),
      cast: { scenes: { names: [['Lise', 1]], rows: { 'events/00001/Night scene\n0': [0] } }, shown: { Lise: 'Лиза' }, who: { Lise: 'a3' } } });
    await page.route(/\/api\/recap\/Starfall_Inn\?/, (route) => route.fulfill({ json: { away: 0 } }));
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await page.locator('#modal-play-btn').tap();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
    const game = await (await page.locator(FRAME).elementHandle()).contentFrame();
    // rpg:gh — свой канал призраков (включены сами): «скрыть» говорит и им, тут смотрим только паузу и «Скрыть»
    await game.evaluate(() => { window.__got = []; window.addEventListener('message', (e) => { if (e.source === window.parent && e.data?.type && e.data.type !== 'rpg:gh') window.__got.push(e.data.type); }); });
    await game.evaluate(() => window.parent.postMessage({ type: 'rpg:gallery-open', id: 'a3', name: 'Lise', line: 'Huff…' }, '*'));
    const gallery = page.locator('.game-frame > .gallery.over-game');
    await expect(gallery.locator('.scene-tile')).toHaveCount(1);
    // Телефон: строка паузы — первой, вместо заголовка; × — цель 44 px
    await expect(gallery.locator('.gallery-head h2')).toBeHidden();
    await expect(gallery.locator('.gallery-paused')).toHaveText('Игра на паузе: Lise «Huff…»');
    expect((await gallery.locator('.gallery-close').boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Пальцы — по тихому месту шапки, а не по плитке
    const box = await gallery.locator('.gallery-paused').boundingBox();
    const f = await fingers(page);
    await f.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(gallery).toHaveClass(/covers-hidden/);
    expect(await game.evaluate(() => window.__got)).not.toContain('rpg:quiet-toggle');
    // Нажатие сразу после жеста гасится (twoFinger.js) — как рука: × чуть позже
    await page.waitForTimeout(500);
    await gallery.locator('.gallery-close').tap();
    await expect(gallery).toHaveCount(0);
    await expect.poll(() => game.evaluate(() => window.__got)).toEqual(['rpg:hold', 'rpg:hold', 'rpg:quiet-set']);
  });

  test('плеер сцены: касание двумя пальцами скрывает (текста нет) и не листает реплику; ещё одно — та же реплика', async ({ page }) => {
    const scene = () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Line 1' }, { k: 'say', who: '', text: 'Line 2' }] });
    await mockScene(page, { albums: [{ key: 'events/00001/Night scene', album: { sum: { l: 2, p: 1 } } }], scene });
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await page.locator('.act-gallery').tap();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).tap({ timeout: 20_000 });
    await page.locator('.gallery-tile.scene-tile').first().tap();
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Line 1');
    const box = await page.locator('.scene').boundingBox();
    const f = await fingers(page);
    await f.tap(box.x + box.width / 2, box.y + box.height / 3);
    await expect.poll(() => hidden(page)).toBe(true);
    await expect(page.locator('.scene-box')).toHaveCount(0);
    await page.waitForTimeout(500);
    await f.tap(box.x + box.width / 2, box.y + box.height / 3);
    await expect(text).toHaveText('Line 1');
    await expect.poll(() => hidden(page)).toBe(false);
  });
});
