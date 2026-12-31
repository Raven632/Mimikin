import { test, expect, openGame, menu, openSettingsTab } from '../fixtures.js';
import { installStubEngine } from '../ghostEngine.js';

// «Для других» (api/src/services/others.js, frontend others.js, OthersSettings.jsx): имя вместо логина, «Меня видно другим»,
// скрытая игра, блокировка. Два браузера, два человека, одна игра; движок в странице игры подставной (ghostEngine.js), как в ghosts.spec.js.
// Сервер, сокет, окно настроек и меню «⋯» игры — настоящие
const FRAME = '.game-frame iframe';
const GAME = 'Ember & Frost';
// Свой человек, а не «Анна» других файлов: тест меняет ему имя для других, а база у тестов общая — чужие проверки имени не ломаются
const ANNA = 'Ксения';
const SHOWN = 'Ксюша';
const BOSS = 'Босс';

// Человек со своим паролем: создаёт владелец (API) с именем для других, первый вход меняет временный пароль
async function person(page, browser, baseURL, name, shown) {
  const made = await page.request.post('/api/users', { data: { name, shown, password: 'temp-pass-1' } });
  const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 960, height: 760 } });
  if (made.ok()) {
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'ghost-pass-1' } })).ok()).toBeTruthy();
  } else {
    const id = await personId(page, name);
    if (id) expect((await page.request.post(`/api/users/${id}/state`, { data: { state: '' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'ghost-pass-1' } })).ok()).toBeTruthy();
    // Вернули прежнюю запись: её имя для других, выключатель и блокировки — как оставил предыдущий тест; приводим к исходному
    expect((await ctx.request.put('/api/account/others', { data: { name: shown, visible: true, share: false } })).ok()).toBeTruthy();
  }
  return ctx;
}
const personId = async (page, name) => (await (await page.request.get('/api/users')).json()).find((p) => p.name === name)?.id;

// Сброс владельца записывает только то, что тест поменял: сервер пускает 30 записей в минуту, и сброс «на всякий случай» по каждой игре его выбирал
async function resetOwner(page) {
  const now = await (await page.request.get('/api/account/others')).json().catch(() => null);
  if (!now) return;
  if (now.name || !now.visible || now.share === 'on') await page.request.put('/api/account/others', { data: { name: '', visible: true, share: false } }).catch(() => {});
  for (const g of now.hidden) await page.request.put(`/api/account/others/games/${g.id}`, { data: { hidden: false } }).catch(() => {});
}

// База у тестов общая: людей убираем (people.spec проверяет «людей ещё нет»), у владельца сбрасываем всё, что тест поменял
test.afterEach(async ({ page }) => {
  const id = await personId(page, ANNA).catch(() => null);
  await resetOwner(page);
  if (id) {
    await page.request.delete(`/api/account/blocks/${id}`).catch(() => {});
    await page.request.post(`/api/users/${id}/state`, { data: { state: 'removed' } }).catch(() => {});
  }
});

async function openLibrary(page) {
  await page.goto('/');
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
}

// Вкладка «Для других» в «Настройках»; на узком окне раздел открывает строка списка
async function openOthers(page) {
  await menu(page, 'Настройки');
  await expect(page.locator('.settings-content')).toBeVisible();
  if (await page.locator('.settings-row').count()) await page.locator('.settings-row', { hasText: 'Для других' }).click();
  else await openSettingsTab(page, 'Для других');
  await expect(page.locator('[data-section=others-name]')).toBeVisible();
}

async function play(page, opts) {
  await openLibrary(page);
  await openGame(page, GAME);
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText(GAME, { timeout: 15_000 });
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(installStubEngine, opts);
  return frame;
}
const ghosts = (frame) => frame.evaluate(() => window.__stub.ghosts());
const visibleSwitch = (page) => page.locator('.set-toggle', { hasText: 'Меня видно другим' }).locator('input');

test('для других: имя вместо логина над героем; «Меня видно другим» — выключил, и призрака нет на всех устройствах; переключатель призраков под ним тускнеет, включил — вернулись', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const anna = await person(page, browser, baseURL, ANNA, SHOWN);
  const apage = await anna.newPage();
  const second = await anna.newPage();
  try {
    // Имя владельца — в «Для других»; пока его нет, строка говорит, что видят «#1»
    await openLibrary(page);
    await openOthers(page);
    await expect(page.locator('[data-others=unset]')).toContainText('«#1»');
    await page.locator('input[name=others-name]').fill(BOSS);
    await page.locator('[data-section=others-name] .save-btn').click();
    await expect(page.locator('.toast')).toContainText(`Теперь вас видят как «${BOSS}»`);
    await expect(page.locator('[data-others=unset]')).toHaveCount(0);
    // Занятое имя (Анны) — на месте, регистр не важен
    await page.locator('input[name=others-name]').fill(SHOWN.toLowerCase());
    await page.locator('[data-section=others-name] .save-btn').click();
    await expect(page.locator('[data-section=others-name] .auth-error')).toHaveText('Так уже зовут другого человека');
    await page.locator('input[name=others-name]').fill(BOSS);

    const mine = await play(page, { map: 3, x: 5, y: 6, me: 'владелец' });
    const hers = await play(apage, { map: 3, x: 9, y: 6, me: ANNA, sprite: 'Actor2' });
    // Над героем — имя для других, не логин
    await expect.poll(async () => (await ghosts(mine)).map((g) => g.name), { timeout: 8_000 }).toEqual([SHOWN]);
    await expect.poll(async () => (await ghosts(hers)).map((g) => g.name), { timeout: 8_000 }).toEqual([BOSS]);

    // Анна на другом устройстве выключила «Меня видно другим»: у владельца её нет, у неё самой — тоже владельца
    await second.goto('/');
    await second.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await expect(second.locator('.library > .game-card').first()).toBeVisible();
    await openOthers(second);
    await visibleSwitch(second).click();
    await expect(visibleSwitch(second)).not.toBeChecked();
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 5_000 }).toBe(0);
    await expect.poll(async () => (await ghosts(hers)).length, { timeout: 5_000 }).toBe(0);

    // Призраки этого устройства — в том же разделе, под «Меня видно другим»: тот выключен — переключатель тусклый и выключен; в
    // «Вид и игра» его больше нет
    const ghostSwitch = second.locator('.set-toggle', { hasText: 'Призраки других игроков в игре' }).locator('input');
    await expect(ghostSwitch).toBeDisabled();
    await expect(ghostSwitch).not.toBeChecked();
    await visibleSwitch(second).click();
    await expect(visibleSwitch(second)).toBeChecked();
    await expect(ghostSwitch).toBeEnabled();
    await expect(ghostSwitch).toBeChecked();
    await openSettingsTab(second, 'Вид и игра');
    await expect(second.locator('.set-toggle', { hasText: 'Призраки других игроков в игре' })).toHaveCount(0);
    await expect.poll(async () => (await ghosts(mine)).map((g) => g.name), { timeout: 8_000 }).toEqual([SHOWN]);
    expect(await mine.evaluate(() => window.__stubError || '')).toBe('');
  } finally {
    await anna.close();
  }
});

test('для других: «Скрыть игру от других» в «⋯» окна игры — счёт «играют» у владельца пропадает, «Показать» в настройках возвращает', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const anna = await person(page, browser, baseURL, ANNA, SHOWN);
  const apage = await anna.newPage();
  try {
    await openLibrary(page);
    await openLibrary(apage);
    await openGame(apage, GAME);
    await apage.locator('#modal-play-btn').click();
    await expect(apage.frameLocator(FRAME).locator('#demo-game')).toContainText(GAME, { timeout: 15_000 });
    const card = page.locator('.library > .game-card', { hasText: GAME });
    await expect(card.locator('.card-playing')).toHaveText('1 играет', { timeout: 10_000 });

    await openGame(page, GAME);
    // «Скрыть игру от других» — на странице «Вместе…» меню «⋯»
    await page.locator('.modal-more-btn').click();
    await page.locator('.modal-more-list .act-people').click();
    const item = page.locator('.modal-more-item.switch');
    await expect(item).toHaveAttribute('role', 'menuitemcheckbox');
    await expect(item).toHaveAttribute('aria-checked', 'false');
    await item.click();
    await expect(page.locator('.toast')).toContainText('Игра скрыта');
    // Меню осталось открытым, переключатель встал
    await expect(item).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-summary .card-playing')).toHaveCount(0, { timeout: 10_000 });

    // В настройках игра в списке скрытых; «Показать» возвращает счёт
    await page.goBack();
    await openOthers(page);
    const row = page.locator('[data-others=hidden] .others-row', { hasText: GAME });
    await expect(row).toBeVisible();
    await row.locator('.meta-status-btn', { hasText: 'Показать' }).click();
    await expect(page.locator('[data-others=hidden]')).toHaveCount(0);
    await page.goBack().catch(() => {});
    await expect(card.locator('.card-playing')).toHaveText('1 играет', { timeout: 10_000 });
  } finally {
    await anna.close();
  }
});

test('для других: блокировка — обоих призраков нет, в списке «Заблокированные»; «Разблокировать» возвращает', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const anna = await person(page, browser, baseURL, ANNA, SHOWN);
  const apage = await anna.newPage();
  const second = await anna.newPage();
  try {
    const mine = await play(page, { map: 3, x: 5, y: 6, me: 'владелец' });
    const hers = await play(apage, { map: 3, x: 9, y: 6, me: ANNA, sprite: 'Actor2' });
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 8_000 }).toBe(1);

    await second.goto('/');
    await second.locator('.nav-tab', { hasText: 'Библиотека' }).click();
    await expect(second.locator('.library > .game-card').first()).toBeVisible();
    await openOthers(second);
    // Выбор человека: в списке только тот, с кем есть общая игра, — владелец без имени для других, то есть «#1», а не его логин
    await second.locator('.meta-status-btn', { hasText: 'Заблокировать человека' }).click();
    const pick = second.locator('[data-others=pick] .meta-status-btn', { hasText: '#1' });
    await expect(pick).toHaveCount(1);
    await pick.click();
    await expect(second.locator('.confirm-title')).toHaveText('Заблокировать человека «#1»?');
    await second.locator('.confirm-ok').click();
    await expect(second.locator('[data-others=blocked] .others-row')).toHaveCount(1);
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 5_000 }).toBe(0);
    await expect.poll(async () => (await ghosts(hers)).length, { timeout: 5_000 }).toBe(0);

    await second.locator('[data-others=blocked] .meta-status-btn', { hasText: 'Разблокировать' }).click();
    await expect(second.locator('[data-others=blocked]')).toHaveCount(0);
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 8_000 }).toBe(1);
    await expect.poll(async () => (await ghosts(hers)).length, { timeout: 8_000 }).toBe(1);
  } finally {
    await anna.close();
  }
});
