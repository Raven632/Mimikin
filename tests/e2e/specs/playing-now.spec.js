import { test, expect, openGame, openViewRow } from '../fixtures.js';

// «Сейчас играют» (api/src/routes/ghosts.js: gh:open, gh:watch, gh:playing; frontend ghosts.js, PlayingNow.jsx): у игры в библиотеке и в её окне
// видно, сколько людей держат её открытой. Считаются люди с включёнными призраками, себя не считаем. Слой игры для счёта не нужен —
// хватает открытого окна игры, поэтому подставной движок здесь не используется
const FRAME = '.game-frame iframe';
const GAME = 'Ember & Frost';
const SHOT = 'e2e/report';

// Человек со своим паролем (как в ghosts.spec.js): создаёт владелец, первый вход меняет временный пароль
async function person(page, browser, baseURL, name) {
  const made = await page.request.post('/api/users', { data: { name, shown: name, password: 'temp-pass-1' } });
  const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 960, height: 760 } });
  if (made.ok()) {
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'ghost-pass-1' } })).ok()).toBeTruthy();
  } else {
    const id = await personId(page, name);
    if (id) expect((await page.request.post(`/api/users/${id}/state`, { data: { state: '' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'ghost-pass-1' } })).ok()).toBeTruthy();
  }
  return ctx;
}
const personId = async (page, name) => (await (await page.request.get('/api/users')).json()).find((p) => p.name === name)?.id;

// people.spec проверяет «людей ещё нет»: Анну после каждого теста убираем, как в ghosts.spec.js
test.afterEach(async ({ page }) => {
  const id = await personId(page, 'Анна').catch(() => null);
  if (id) await page.request.post(`/api/users/${id}/state`, { data: { state: 'removed' } }).catch(() => {});
});

async function openLibrary(page) {
  await page.goto('/');
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
}
const card = (page) => page.locator('.library > .game-card', { hasText: GAME });
const setGhosts = (page, mode) => page.evaluate((m) => { localStorage.setItem('rpg_ghosts', m); window.dispatchEvent(new Event('rpg-ghosts')); }, mode);

async function startPlaying(apage) {
  await openLibrary(apage);
  await openGame(apage, GAME);
  await apage.locator('#modal-play-btn').click();
  await expect(apage.frameLocator(FRAME).locator('#demo-game')).toContainText(GAME, { timeout: 15_000 });
}

test('сейчас играют: Анна открыла игру — у владельца на карточке и в окне игры «1 играет», закрыла — пропало; без призраков не считается', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  try {
    await openLibrary(page);
    await expect(page.locator('.card-playing')).toHaveCount(0);

    await startPlaying(apage);
    // Счёт приходит сам, без обновления страницы; до секунды на сборку, остальное — запас занятого сервера
    await expect(card(page).locator('.card-playing')).toHaveText('1 играет', { timeout: 10_000 });
    // На обложке ничего нет: значок — в строке сведений под ней
    expect(await card(page).locator('.card-cover .card-playing').count()).toBe(0);
    await page.screenshot({ path: `${SHOT}/playing-now-card.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card(page).locator('.card-playing')).toBeVisible();
    await card(page).scrollIntoViewIfNeeded();
    await card(page).screenshot({ path: `${SHOT}/playing-now-card-phone.png` });
    await page.setViewportSize({ width: 1280, height: 800 });

    // Окно игры: тот же счёт у названия
    await card(page).click();
    await expect(page.locator('.modal-summary .card-playing')).toHaveText('1 играет');
    const box = await page.locator('.modal-title-block').boundingBox();
    await page.screenshot({ path: `${SHOT}/playing-now-modal.png`, clip: { x: box.x - 10, y: box.y - 10, width: box.width + 20, height: 150 } });
    await page.goBack();
    await expect(page.locator('.modal-summary')).toHaveCount(0);

    // «Список»: на широком окне строки сведений нет — счёт стоит справа от названия
    await openViewRow(page);
    await page.locator('.g-view').getByRole('button', { name: 'Список', exact: true }).click();
    await expect(page.locator('.library')).toHaveClass(/look-list/);
    await expect(card(page).locator('.card-titlecell .card-playing')).toBeVisible();
    await expect(card(page).locator('.card-meta .card-playing')).toBeHidden();
    await page.screenshot({ path: `${SHOT}/playing-now-list.png` });
    await openViewRow(page);
    await page.locator('.g-view').getByRole('button', { name: 'Сетка', exact: true }).click().catch(() => {});

    // Анна закрыла игру
    await apage.goBack();
    await expect(apage.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator('.card-playing')).toHaveCount(0, { timeout: 10_000 });

    // Открыла снова, но выключила призраков: не считается — она выбрала быть невидимой
    await apage.goBack().catch(() => {});
    await startPlaying(apage);
    await expect(card(page).locator('.card-playing')).toHaveText('1 играет', { timeout: 10_000 });
    await setGhosts(apage, 'off');
    await expect(page.locator('.card-playing')).toHaveCount(0, { timeout: 10_000 });
    await setGhosts(apage, 'on');
    await expect(card(page).locator('.card-playing')).toHaveText('1 играет', { timeout: 10_000 });

    // Владелец сам выключил призраков: счёта у него нет
    await setGhosts(page, 'off');
    await expect(page.locator('.card-playing')).toHaveCount(0, { timeout: 5_000 });
    await setGhosts(page, 'on');
    await expect(card(page).locator('.card-playing')).toHaveText('1 играет', { timeout: 10_000 });
  } finally {
    await anna.close();
  }
});

test('сейчас играют: свои игры владельца не считаются — открытая им игра счёта не даёт', async ({ page }) => {
  test.setTimeout(90_000);
  await openLibrary(page);
  await openGame(page, GAME);
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText(GAME, { timeout: 15_000 });
  await page.waitForTimeout(2500);
  await page.goBack();
  await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator('.card-playing')).toHaveCount(0);
});
