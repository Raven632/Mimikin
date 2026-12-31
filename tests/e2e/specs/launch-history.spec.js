import { test, expect, apiGames, openGame, openHome, openLibrary, openTogether } from '../fixtures.js';

// Запись игры в истории браузера (GameFrame, layers.js pushOver): «назад» закрывает игру, и только её. Окно, которое закрылось под игрой, —
// в миг запуска, посреди игры, при замке — снимает свою запись шагом назад, и с ней уходит запись игры. Раньше игра принимала этот шаг за
// «назад» и через 6 секунд закрывалась сама
const GAME = 'Ember & Frost';
const ID = 'Ember_and_Frost';
const PIN = '2468';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const frame = (page) => page.locator('.game-frame');
const level = (page) => page.evaluate(() => window.history.state?.rpgLayer || 0);
const started = (page) => expect(page.frameLocator('.game-frame iframe').locator('#demo-game')).toContainText(GAME, { timeout: 15_000 });
// Просьбу уйти рамка шлёт игре сразу, а сама закрывается через 6 секунд: слушаем просьбу и не ждём
const listen = (page) => page.addInitScript(() => window.addEventListener('message', (e) => { if (e.data?.type === 'rpg:leave-request') window.__leave = e.data.why; }));
const stays = async (page) => {
  await page.waitForTimeout(700);
  const game = await (await page.locator('.game-frame iframe').elementHandle()).contentFrame();
  expect(await game.evaluate(() => window.__leave || '')).toBe('');
  await expect(page).toHaveURL(/[?]play=/);
};
const back = async (page) => {
  await page.goBack();
  await expect(frame(page)).toHaveCount(0, { timeout: 10_000 });
};
// Игру запустило окно, а не кнопка на странице: то же событие, что у «Начать и позвать» и «Играть здесь» (launchGame.js)
const launch = async (page) => {
  const game = (await apiGames(page)).find((g) => g.id === ID);
  await page.evaluate(async (g) => {
    const d = await (await fetch(`/api/play/${g.id}`, { method: 'POST' })).json();
    const origin = `${window.location.protocol}//${window.location.hostname}:${d.port}`;
    window.dispatchEvent(new CustomEvent('rpg-play', { detail: { game: g, url: `${origin}${d.path}?lang=ru&s=${d.session}`, origin } }));
  }, game);
};

for (const [where, use] of [['компьютер', {}], ['телефон 390', PHONE]]) {
  test.describe(where, () => {
    test.use(use);
    test('игру запустили из «Вместе»: окно закрылось, игра идёт; «назад» закрывает её и возвращает на Главную без лишнего шага', async ({ page }) => {
      await listen(page);
      await openHome(page);
      await openTogether(page);
      await launch(page);
      await started(page);
      await expect(page.locator('[data-together-hub]')).toHaveCount(0);
      await stays(page);
      await back(page);
      await expect(page.locator('.home-continue')).toBeVisible();
      expect(await level(page)).toBe(0);
    });
  });
}

test('окно игры под рамкой закрылось посреди игры (игру убрали с другого устройства): игра идёт дальше', async ({ page }) => {
  await listen(page);
  await openLibrary(page);
  await openGame(page, GAME);
  await page.locator('#modal-play-btn').click();
  await started(page);
  const rest = (await apiGames(page)).filter((g) => g.id !== ID);
  await page.route(/\/api\/games$/, (route) => route.fulfill({ json: rest }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.modal-content')).toHaveCount(0);
  await stays(page);
  await back(page);
  await expect(page.locator('.library')).toBeVisible();
});

test.describe('телефон 390, замок', () => {
  test.use(PHONE);
  test.afterEach(async ({ page }) => { await page.request.delete('/api/lock/pin', { data: { current: PIN } }); });

  test('заперли и открыли дважды, «назад» на замке игру не закрывает; потом «назад» — игра, окно игры, «Библиотека», Главная, без пустых шагов', async ({ page }) => {
    expect((await page.request.post('/api/lock/pin', { data: { pin: PIN, current: PIN } })).ok()).toBeTruthy();
    await page.addInitScript(() => { if (!sessionStorage.getItem('e2e_lock')) { sessionStorage.setItem('e2e_lock', '1'); localStorage.setItem('rpg_lock_on', '1'); } });
    await listen(page);
    await openLibrary(page);
    await openGame(page, GAME);
    await page.locator('#modal-play-btn').click();
    await started(page);
    const playing = await level(page);
    for (const under of [false, true]) {
      // Заперли из соседней вкладки (меню под игрой не достать)
      await page.evaluate(() => { localStorage.setItem('rpg_locked', '1'); window.dispatchEvent(new StorageEvent('storage', { key: 'rpg_locked' })); });
      await expect(page.locator('.lock-screen')).toBeVisible();
      await expect(page.locator('.modal-content')).toHaveCount(0);
      await expect.poll(() => page.url()).not.toContain('play=');
      await page.waitForTimeout(500);
      if (under) await page.goBack();
      await page.locator('.lock-pin').fill(PIN);
      await page.keyboard.press('Enter');
      await expect(page.locator('.lock-screen')).toHaveCount(0);
      await expect(page.locator('.modal-content')).toHaveCount(1);
      await expect.poll(() => page.url()).toContain('play=');
      await stays(page);
      expect(await level(page)).toBe(playing);
    }
    await back(page);
    await expect(page.locator('.modal-content')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.modal-content')).toHaveCount(0);
    await expect(page.locator('.library')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.home-continue')).toBeVisible();
    expect(await level(page)).toBe(0);
  });
});
