import { test, expect, openLibrary, openGame } from '../fixtures.js';
import { mockScene, openScene } from '../scene.js';

// Плеер сцен: «Авто» помнится между сценами, сердечко (P и значок) кладёт кадр на экране в «Избранное»; кадр, который сервер не берёт
// (склейка не из оглавления), значка не получает
const scene = () => ({
  files: ['pic0.png', 'pic1.png'], screen: { w: 816, h: 624 },
  steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Первая' }, { k: 'pic', i: 1 }, { k: 'say', who: '', text: 'Вторая' }],
});
const mockFavs = async (page, { reject = () => false } = {}) => {
  const puts = [];
  await page.route(/\/api\/favorites/, (route) => {
    const r = route.request();
    if (r.method() === 'GET') return route.fulfill({ json: [] });
    if (r.method() === 'PUT') {
      const body = r.postDataJSON();
      puts.push(body);
      return reject(body.file) ? route.fulfill({ status: 400, json: { error: 'bad-file' } }) : route.fulfill({ json: { success: true } });
    }
    return route.fulfill({ json: { success: true } });
  });
  return puts;
};

test.describe('плеер сцен: «Авто» и сердечко', () => {
  test('«Авто» помнится: включили — следующая сцена идёт сама, выключили — стоит', async ({ page }) => {
    await mockFavs(page);
    await mockScene(page, { scene });
    await openScene(page);
    const auto = page.locator('.scene-bar .gallery-play', { hasText: 'Авто' });
    await expect(auto).toHaveAttribute('aria-pressed', 'false');
    await auto.click();
    await expect(auto).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => localStorage.getItem('rpg_scene_auto'))).toBe('1');
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await page.locator('.gallery-play', { hasText: 'Смотреть сцену' }).click();
    await expect(page.locator('.scene-bar .gallery-play', { hasText: 'Авто' })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('a');
    await expect(page.locator('.scene-bar .gallery-play', { hasText: 'Авто' })).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('rpg_scene_auto'))).toBe('0');
  });

  test('«Смотреть подряд» с «Авто»: в конце сцены следующая открывается сама, без касания; без «Авто» — ждёт', async ({ page }) => {
    await mockFavs(page);
    const albums = [1, 2].map((i) => ({ key: `events/0000${i}/Scene ${i}`, album: { sum: { l: 1, p: 1 } } }));
    await mockScene(page, { albums, scene: (url) => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: `Only ${url.searchParams.get('key').slice(-1)}` }] }) });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).click({ timeout: 20_000 });
    await page.locator('.gallery-tools .gallery-play', { hasText: 'Смотреть подряд' }).click();
    const text = page.locator('.scene-text');
    await expect(text).toHaveText('Only 1');
    // Без «Авто» конец сцены ждёт касания
    await page.keyboard.press('Space');
    await expect(page.locator('.scene-end')).toBeVisible();
    await page.waitForTimeout(2500);
    await expect(page.locator('.scene-end')).toBeVisible();
    // «Авто»: конец — и через паузу следующая сцена, сама
    await page.locator('.scene-bar .gallery-play', { hasText: 'Авто' }).click();
    await expect(text).toHaveText('Only 2', { timeout: 6000 });
  });

  test('P и значок: кадр на экране уходит в «Избранное», повтор снимает', async ({ page }) => {
    const puts = await mockFavs(page);
    await mockScene(page, { scene });
    await openScene(page);
    const heart = page.locator('.scene-bar .gallery-fav');
    await expect(heart).toBeVisible();
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('p');
    await expect.poll(() => puts.length).toBe(1);
    expect(puts[0]).toMatchObject({ game: 'Starfall_Inn', file: 'pic0.png', kind: 'cg' });
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
    await heart.click();
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
  });

  test('сервер не берёт кадр (400): значок пропадает без ошибки, P больше ничего не шлёт', async ({ page }) => {
    const puts = await mockFavs(page, { reject: (f) => f === 'pic0.png' });
    await mockScene(page, { scene });
    await openScene(page);
    await page.keyboard.press('p');
    await expect.poll(() => puts.length).toBe(1);
    await expect(page.locator('.scene-bar .gallery-fav')).toHaveCount(0);
    await expect(page.locator('.scene-note')).toHaveCount(0);
    await page.keyboard.press('p');
    expect(puts.length).toBe(1);
  });
});
