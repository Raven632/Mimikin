import { test, expect, openHome, openLibrary, openViewRow, menu, noHot } from '../fixtures.js';

// Предпросмотр на обложке, «Кадры по кругу» (frontend/src/coverPreview.js). Настоящий сервер и демо-игры; ответ подбора CG
// и сами картинки подставлены: у демо-игр галереи нет. Правила подбора (фоны, спойлеры, теги) проверяют тесты API

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==', 'base64');
const card = (page, n = 0) => page.locator('.library > .game-card').nth(n);
const shown = (page, n = 0) => card(page, n).locator('.card-pv img.on').last();
const away = (page) => page.mouse.move(0, 0);

// Кадры магазина у всех игр — свои адреса; change — что ещё поменять в игре
async function games(page, change = (g) => g) {
  await page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const json = (await res.json()).map((g) => change({ ...g, shelf: null, screens: ['_t/a.png', '_t/broken.png', '_t/b.png'] }));
    return route.fulfill({ response: res, json });
  });
}
// Что спрашивали у сервера: подбор CG, кадры магазина, кадры галереи
async function watch(page, picks = () => ({ frames: [], total: 0, held: false })) {
  const asked = { picks: [], pics: [] };
  await page.route(/\/api\/gallery\/[^/]+\/picks/, (route) => {
    asked.picks.push(route.request().url());
    return route.fulfill({ json: picks(route.request().url()) });
  });
  await page.route(/_t\/\w+\.png|\/api\/gallery\/[^/]+\/thumb/, (route) => {
    asked.pics.push(route.request().url());
    return /broken/.test(route.request().url()) ? route.abort() : route.fulfill({ contentType: 'image/png', body: PIXEL });
  });
  return asked;
}

test.describe('предпросмотр на обложке', () => {
  test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'no-preference' }); });

  test('навели — кадры идут по кругу с чёрточками, битый кадр выпадает; до наведения запросов нет, размер обложки прежний, увели — обложка', async ({ page }) => {
    await games(page);
    const asked = await watch(page);
    await openLibrary(page);
    const cover = card(page).locator('.card-cover');
    const size = await cover.boundingBox();
    const src = await cover.locator('> img').getAttribute('src');
    // Главная сама показывает кадры магазина, поэтому считаем с этого места: без наведения сетка ничего не просит
    asked.pics.length = 0;
    await page.waitForTimeout(800);
    expect(asked).toEqual({ picks: [], pics: [] });

    await card(page).hover();
    // «Играть» стоит в углу сразу, ещё до кадров, и потом не переезжает
    const play0 = await card(page).locator('.card-play').boundingBox();
    expect(play0.width).toBe(36);
    expect(play0.y).toBeGreaterThan(size.y + size.height / 2);
    // Круг начинается с обложки: чёрточки уже есть, первая идёт
    const ticks = card(page).locator('.card-pv-ticks i');
    await expect(ticks.first()).toHaveClass('now');
    await expect(card(page).locator('.card-pv img.on')).toHaveCount(0);
    await expect(shown(page)).toHaveAttribute('src', /a\.png\?w=360/, { timeout: 4000 });
    // Кадры начались, а «Играть» осталась на месте в углу и нажимаема
    const play = await card(page).locator('.card-play').boundingBox();
    expect(play.width).toBe(36);
    expect({ x: play.x, y: play.y }).toEqual({ x: play0.x, y: play0.y });
    expect(play.x + play.width).toBeLessThanOrEqual(size.x + size.width);
    expect(play.y).toBeGreaterThan(size.y + size.height / 2);
    await expect(shown(page)).toHaveAttribute('src', /b\.png/, { timeout: 4000 });
    // Битый кадр выпал: обложка и два кадра
    await expect(ticks).toHaveCount(3);
    await expect(ticks.nth(2)).toHaveClass('now');
    await expect(ticks.nth(0)).toHaveClass('done');
    // Круг замкнулся — снова обложка
    await expect(card(page).locator('.card-pv')).toHaveAttribute('data-at', '0', { timeout: 4000 });
    expect(await cover.boundingBox()).toEqual(size);
    expect(await cover.locator('> img').getAttribute('src')).toBe(src);
    expect(asked.picks).toHaveLength(1);

    // Играет всегда одна карточка
    await card(page, 1).hover();
    await expect(card(page, 1).locator('.card-pv')).toBeVisible();
    await expect(page.locator('.card-pv')).toHaveCount(1);
    await away(page);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    await expect(page.locator('.card-pv-ticks')).toHaveCount(0);
    // Второй раз подбор не спрашиваем
    await card(page).hover();
    await expect(card(page).locator('.card-pv')).toBeVisible();
    expect(asked.picks).toHaveLength(2);
    expect(asked.picks.filter((u) => u === asked.picks[0])).toHaveLength(1);
  });

  test('кадры — из галереи игры, если она есть; «Без спойлеров» без найденных сцен и отсечённая игра — без предпросмотра, кадрами магазина не подменяем', async ({ page }) => {
    await games(page);
    const answer = { now: { frames: [{ file: 'cg/one.png', w: 800, h: 600 }, { file: 'cg/two.png', w: 800, h: 600 }], total: 9, held: false } };
    const asked = await watch(page, () => answer.now);
    await openLibrary(page);
    asked.pics.length = 0;
    await card(page).hover();
    await expect(shown(page)).toHaveAttribute('src', /\/api\/gallery\/[^/]+\/thumb\?f=cg%2Fone\.png/, { timeout: 4000 });
    await expect(card(page).locator('.card-pv-ticks i')).toHaveCount(3);
    expect(asked.pics.some((u) => u.includes('_t/'))).toBe(false);
    expect(asked.picks[0]).not.toContain('nospoil');
    await away(page);

    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    answer.now = { frames: [], total: 9, held: true };
    await card(page, 1).hover();
    await expect.poll(() => asked.picks.length).toBe(2);
    expect(asked.picks[1]).toContain('nospoil=1');
    await page.waitForTimeout(600);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    await away(page);
    answer.now = { frames: [], total: 0, held: false, barred: true };
    await card(page, 2).hover();
    await expect.poll(() => asked.picks.length).toBe(3);
    await page.waitForTimeout(600);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    expect(asked.pics.some((u) => u.includes('_t/'))).toBe(false);
  });

  test('игру ещё не разметили (tagged: false) — кадры магазина, а не CG подбора; кадров магазина нет — предпросмотра нет', async ({ page }) => {
    // У неразмеченной игры в подбор проходят и фоны (море, занавес): CG из ответа на обложке не показываем
    const store = { none: false };
    await games(page, (g) => (store.none ? { ...g, screens: [] } : g));
    const asked = await watch(page, () => ({ frames: [{ file: 'cg/sea.png', w: 800, h: 600 }], total: 9, held: false, tagged: false }));
    await openLibrary(page);
    asked.pics.length = 0;
    await card(page).hover();
    await expect(shown(page)).toHaveAttribute('src', /a\.png\?w=360/, { timeout: 4000 });
    await expect(shown(page)).toHaveAttribute('src', /b\.png/, { timeout: 4000 });
    await expect(card(page).locator('.card-pv-ticks i')).toHaveCount(3);
    expect(asked.picks).toHaveLength(1);
    expect(asked.pics.some((u) => u.includes('/thumb'))).toBe(false);
    await away(page);

    // Перезагрузка: и список игр (уже без кадров магазина), и подбор в памяти страницы — заново
    store.none = true;
    await page.reload();
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await expect(card(page)).toBeVisible();
    await card(page).hover();
    await expect.poll(() => asked.picks.length).toBe(2);
    await page.waitForTimeout(600);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    expect(asked.pics.some((u) => u.includes('/thumb'))).toBe(false);
  });

  test('под «Скрыть» кадров нет и их не спрашивают; H на ходу возвращает обложку; в «Списке» и у игры на полке предпросмотра нет', async ({ page }) => {
    await games(page, (g) => (g.title === 'Starfall Inn' ? { ...g, shelf: { key: '', until: 0 } } : g));
    const asked = await watch(page);
    await openLibrary(page);
    const free = page.locator('.library > .game-card:not(.shelved)').first();
    await page.keyboard.press('h');
    await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
    await free.hover();
    await page.waitForTimeout(900);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    expect(asked.picks).toEqual([]);
    await page.keyboard.press('h');
    await away(page);
    await free.hover();
    await expect(free.locator('.card-pv')).toBeVisible();
    await page.keyboard.press('h');
    await expect(page.locator('.card-pv')).toHaveCount(0);
    await page.keyboard.press('h');
    await away(page);

    const before = asked.picks.length;
    await page.locator('.library > .game-card.shelved').first().hover();
    await page.waitForTimeout(900);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    await away(page);
    await openViewRow(page);
    await page.locator('.g-view').getByRole('button', { name: 'Список', exact: true }).click();
    await free.hover();
    await page.waitForTimeout(900);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    expect(asked.picks).toHaveLength(before);
  });

  test('настройка «Предпросмотр на обложке»: включена сама, выключенная помнится; без анимаций и при экономии трафика предпросмотра нет', async ({ page }) => {
    await games(page);
    const asked = await watch(page);
    await openLibrary(page);
    await menu(page, 'Настройки');
    const toggle = page.locator('.set-toggle', { hasText: 'Предпросмотр на обложке' });
    await expect(toggle.locator('input')).toBeChecked();
    await toggle.click();
    await expect(toggle.locator('input')).not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-content')).toHaveCount(0);
    // Пока открывалось окно настроек, мышь могла постоять на карточке под закрывшимся меню — считаем с выключенной настройки
    asked.picks.length = 0;
    await away(page);
    await card(page).hover();
    await page.waitForTimeout(900);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    await page.reload();
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await card(page).hover();
    await page.waitForTimeout(900);
    await expect(page.locator('.card-pv')).toHaveCount(0);

    await page.evaluate(() => localStorage.removeItem('rpg_cover_preview'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await away(page);
    await card(page).hover();
    await page.waitForTimeout(900);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => Object.defineProperty(navigator, 'connection', { configurable: true, get: () => ({ saveData: true }) }));
    await away(page);
    await card(page).hover();
    await page.waitForTimeout(900);
    await expect(page.locator('.card-pv')).toHaveCount(0);
    expect(asked.picks).toEqual([]);
    await page.evaluate(() => Object.defineProperty(navigator, 'connection', { configurable: true, get: () => ({ saveData: false }) }));
    await away(page);
    await card(page).hover();
    await expect(card(page).locator('.card-pv')).toBeVisible();
  });

  test('полка главной: тот же предпросмотр, «Играть» в углу', async ({ page }) => {
    await noHot(page);
    await games(page);
    await watch(page);
    await openHome(page);
    const tile = page.locator('section.shelf[aria-label="Что дальше"] .shelf-card').first();
    await tile.hover();
    await expect(tile.locator('.card-pv img.on').last()).toHaveAttribute('src', /a\.png/, { timeout: 4000 });
    expect((await tile.locator('.card-play').boundingBox()).width).toBe(36);
    await away(page);
    await expect(page.locator('.card-pv')).toHaveCount(0);
  });
});
