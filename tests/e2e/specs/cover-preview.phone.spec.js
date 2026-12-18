import { test, expect, openLibrary } from '../fixtures.js';

// Предпросмотр на обложке на телефоне: наведения нет — играет карточка, что остановилась ближе всех к середине экрана
// (frontend/src/coverPreview.js). Демо-игр на прокрутку мало, поэтому размножены; подбор CG и картинки подставлены

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==', 'base64');

test('телефон: остановились — играет карточка в середине экрана (из двух в ряду левая), листаем дальше — обложка; без прокрутки запросов нет, вбок не листается', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const real = await res.json();
    const json = Array.from({ length: 24 }, (_, i) => ({ ...real[i % real.length], id: i < real.length ? real[i].id : `${real[i % real.length].id}_${i}`, shelf: null, screens: ['_t/a.png', '_t/b.png'] }));
    return route.fulfill({ response: res, json });
  });
  const picks = [];
  await page.route(/\/api\/gallery\/[^/]+\/picks/, (route) => { picks.push(route.request().url()); return route.fulfill({ json: { frames: [], total: 0, held: false } }); });
  await page.route(/_t\/\w+\.png/, (route) => route.fulfill({ contentType: 'image/png', body: PIXEL }));
  await openLibrary(page);
  await page.waitForTimeout(900);
  expect(picks).toEqual([]);
  await expect(page.locator('.card-pv')).toHaveCount(0);

  await page.evaluate(() => window.scrollBy(0, 420));
  const playing = page.locator('.library > .game-card:has(.card-pv)');
  await expect(playing).toHaveCount(1, { timeout: 4000 });
  // Ближе всех к середине экрана и левая в своём ряду
  const where = await page.evaluate(() => {
    const mid = window.innerHeight / 2;
    const all = [...document.querySelectorAll('.library > .game-card')].map((el) => {
      const r = el.querySelector('.card-cover').getBoundingClientRect();
      return { on: !!el.querySelector('.card-pv'), dy: Math.abs(r.top + r.height / 2 - mid), left: r.left };
    });
    const best = Math.min(...all.map((c) => c.dy));
    const mine = all.find((c) => c.on);
    return { nearest: mine.dy <= best + 2, leftmost: all.filter((c) => Math.abs(c.dy - mine.dy) <= 2).every((c) => c.left >= mine.left) };
  });
  expect(where).toEqual({ nearest: true, leftmost: true });
  await expect(playing.locator('.card-pv-ticks i')).toHaveCount(3);
  await expect(playing.locator('.card-pv img.on').last()).toHaveAttribute('src', /a\.png/, { timeout: 4000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(picks).toHaveLength(1);

  // Листаем дальше — обложка сразу; остановились — играет уже другая
  const first = await playing.getAttribute('data-game');
  await page.evaluate(() => window.scrollBy(0, 300));
  await expect.poll(async () => (await playing.count()) === 1 && (await playing.getAttribute('data-game')) !== first, { timeout: 4000 }).toBe(true);

  // «Скрыть» — ничего не играет
  await page.keyboard.press('h');
  await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
  await expect(page.locator('.card-pv')).toHaveCount(0);
  const asked = picks.length;
  await page.evaluate(() => window.scrollBy(0, 200));
  await page.waitForTimeout(1000);
  await expect(page.locator('.card-pv')).toHaveCount(0);
  expect(picks).toHaveLength(asked);
});
