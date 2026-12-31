import { test, expect, openGame, menu, openSettingsTab, apiGames, morePeople, openTogether } from '../fixtures.js';
import { installStubEngine } from '../ghostEngine.js';

// «Сейчас здесь» и «Позвать играть» (api/src/routes/presence.js, invites.js; frontend hereNow.js, invites.js, TogetherHub, HereList,
// InviteBar, InvitePlate, InviteSheet): два браузера, два человека. Список «Сейчас здесь» — в окне «Вместе» (пункт меню человека). Владелец в этих тестах для других — «#1» (имени для других у него нет).
// Сервер, сокет, меню, окна и плашки настоящие; в игре — подставной движок (ghostEngine.js), как в ghosts.spec.js
const FRAME = '.game-frame iframe';
const GAME = 'Ember & Frost';
const ANNA = 'Анна';
const OWNER = '#1';
// Сервер пускает 3 приглашения в час на пару «кто → кого»: тесты, которые зовут больше одного раза, берут своего человека
const OTHERS = ['Лида', 'Ася'];

// Человек со своим паролем (как в ghosts.spec.js): создаёт владелец, первый вход меняет временный пароль
async function person(page, browser, baseURL, name, extra = {}) {
  const made = await page.request.post('/api/users', { data: { name, shown: name, password: 'temp-pass-1' } });
  const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 960, height: 760 }, ...extra });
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

// Анну после каждого теста убираем (people.spec проверяет «людей ещё нет»); у владельца возвращаем то, что трогали тесты
test.afterEach(async ({ page }) => {
  for (const name of [ANNA, ...OTHERS]) {
    const id = await personId(page, name).catch(() => null);
    if (id) await page.request.post(`/api/users/${id}/state`, { data: { state: 'removed' } }).catch(() => {});
  }
});

async function openLib(page) {
  await page.goto('/');
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
}

// «Призраки других игроков в игре» — настоящий переключатель в Настройках → «Для других»
async function switchGhosts(page, on) {
  await openLib(page);
  await menu(page, 'Настройки');
  await expect(page.locator('.settings-content')).toBeVisible();
  if (await page.locator('.settings-row').count()) await page.locator('.settings-row', { hasText: 'Для других' }).click(); else await openSettingsTab(page, 'Для других');
  const toggle = page.locator('.set-toggle', { hasText: 'Призраки других игроков в игре' }).locator('input');
  await expect(toggle).toBeVisible();
  if ((await toggle.isChecked()) !== on) await toggle.click();
  await expect(toggle).toBeChecked({ checked: on });
}

// Игра в рамке со стендом движка: сервер узнаёт о ней по призракам (ghosts.present)
async function play(page, opts) {
  await openLib(page);
  await openGame(page, GAME);
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText(GAME, { timeout: 15_000 });
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(installStubEngine, opts);
  return frame;
}

const chip = (page) => page.locator('.header-menu-btn .here-n');

test.describe('сейчас здесь и приглашения', () => {
  test('«Сейчас здесь»: человек в библиотеке — число на знаке и у пункта «Вместе», строка в окне «Вместе» без названия игры; призраки выключены — исчезает', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const anna = await person(page, browser, baseURL, ANNA);
    const apage = await anna.newPage();
    try {
      await openLib(page);
      await openLib(apage);
      await expect(chip(page)).toHaveText('1', { timeout: 15_000 });
      await expect(page.locator('.header-menu-btn')).toHaveAttribute('aria-label', /Сейчас здесь: 1/);
      // Само меню — без списка людей: у пункта «Вместе» то же число, золотом, и точки новостей оно не ставит
      await page.locator('.header-menu-btn').click();
      await expect(page.locator('.header-menu-list .here-row')).toHaveCount(0);
      await expect(page.locator('.header-menu-item', { hasText: 'Вместе' }).locator('[data-menu-count]')).toHaveText('1');
      await expect(page.locator('.header-menu-btn')).not.toHaveClass(/has-news/);
      await page.keyboard.press('Escape');
      const hub = await openTogether(page);
      const row = hub.locator('.here-row', { hasText: ANNA });
      await expect(row).toBeVisible();
      // Название игры — только если человек сам включил «Показывать, во что играю»
      await expect(row.locator('.here-sub')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(hub).toHaveCount(0);
      await switchGhosts(apage, false);
      await expect(chip(page)).toHaveCount(0, { timeout: 25_000 });
      // Анну больше не видно: в окне «Вместе» — «никого нет»; у неё самой — почему пусто (её саму не видно)
      await expect(await openTogether(page)).toContainText('Сейчас никого нет');
      await page.keyboard.press('Escape');
      await apage.keyboard.press('Escape');
      await expect(apage.locator('.settings-content')).toHaveCount(0);
      await expect(await openTogether(apage)).toContainText('Вас не видно, поэтому и вам никого не видно');
    } finally { await anna.close(); }
  });

  test('«Показывать, во что играю»: выключено по умолчанию; включила — у владельца под именем название игры, оно открывает окно игры; H — Анны в списке нет', async ({ page, browser, baseURL }) => {
    test.setTimeout(150_000);
    const anna = await person(page, browser, baseURL, ANNA);
    const apage = await anna.newPage();
    try {
      // Переключатель в «Для других»: под «Меня видно другим», сначала выключен
      await openLib(apage);
      await menu(apage, 'Настройки');
      if (await apage.locator('.settings-row').count()) await apage.locator('.settings-row', { hasText: 'Для других' }).click(); else await openSettingsTab(apage, 'Для других');
      const shows = apage.locator('.set-toggle', { hasText: 'Показывать, во что играю' }).locator('input');
      await expect(shows).not.toBeChecked();
      await shows.click();
      await expect(shows).toBeChecked();
      // «Меня видно другим» выключено — переключатель недоступен и выглядит выключенным; вернули — снова доступен
      const seen = apage.locator('.set-toggle', { hasText: 'Меня видно другим' }).locator('input');
      await seen.click();
      await expect(shows).toBeDisabled();
      await expect(shows).not.toBeChecked();
      await seen.click();
      await expect(shows).toBeEnabled();
      await expect(shows).toBeChecked();

      await openLib(page);
      await play(apage, { map: 3, x: 9, y: 6, me: ANNA, sprite: 'Actor2' });
      const hub = await openTogether(page);
      const row = hub.locator('.here-row', { hasText: ANNA });
      await expect(row.locator('.here-sub')).toHaveText(GAME, { timeout: 15_000 });
      // Название открывает окно игры, «Вместе» при этом закрывается
      await row.locator('.here-who').click();
      await expect(page.locator('#modal-title')).toHaveText(GAME);
      await expect(hub).toHaveCount(0);
      // H в игре: человек скрылся — в списке его больше нет
      await apage.keyboard.press('h');
      await expect(chip(page)).toHaveCount(0, { timeout: 25_000 });
    } finally { await anna.close(); }
  });

  test('позвать «Рядом» из окна игры: у Анны полоса, у владельца «Показано», «Открыть» — игра открылась, владелец видит «Анна идёт»', async ({ page, browser, baseURL }) => {
    test.setTimeout(150_000);
    const anna = await person(page, browser, baseURL, ANNA);
    const apage = await anna.newPage();
    try {
      await openLib(apage);
      await openLib(page);
      await openGame(page, GAME);
      // «Позвать…» — на странице «Вместе…» меню «⋯»
      await morePeople(page);
      await page.locator('.modal-content .act-invite').click();
      const sheet = page.locator('[data-invite-sheet]');
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('.stats-title')).toHaveText('Позвать играть');
      const row = sheet.locator('.inv-item', { hasText: ANNA });
      await expect(row.locator('.inv-here')).toHaveText('в библиотеке', { timeout: 15_000 });
      await row.getByRole('button', { name: 'Позвать' }).click();

      const bar = apage.locator('.inv-bar');
      await expect(bar).toContainText(`${OWNER} зовёт играть рядом:`, { timeout: 10_000 });
      await expect(bar.locator('.handoff-game')).toHaveText(GAME);
      await expect(row.locator('.inv-st')).toHaveText('Показано', { timeout: 15_000 });
      await bar.getByRole('button', { name: 'Открыть', exact: true }).click();
      // «Идёт» уходит позвавшему, когда игра у Анны правда открылась (App inviteOpen): под нагрузкой это дольше 10 с.
      // Тост живёт 4 секунды, ожидание проверяет его раз в секунду — не пропустит
      await expect(page.locator('.toast.show')).toContainText(`${ANNA} идёт: ${GAME}`, { timeout: 40_000 });
      await expect(row.locator('.inv-st')).toHaveText('Идёт');
      await expect(apage.locator('.game-frame')).toBeVisible({ timeout: 15_000 });
      await expect(apage.locator('.inv-bar')).toHaveCount(0);
    } finally { await anna.close(); }
  });

  test('приглашение поверх игры: «После игры» и «Не сейчас»; через 8 секунд — квадрат с буквой; «Не сейчас» доходит до позвавшего; «После игры» — полоса в библиотеке', async ({ page, browser, baseURL }) => {
    test.setTimeout(180_000);
    const anna = await person(page, browser, baseURL, 'Лида');
    const apage = await anna.newPage();
    try {
      const other = (await apiGames(page)).find((g) => g.title !== GAME && !g.shelf);
      const otherTitle = other.displayTitle || other.title;
      await play(apage, { map: 3, x: 9, y: 6, me: 'Лида', sprite: 'Actor2' });
      await openLib(page);
      const hub = await openTogether(page);
      await hub.locator('.here-row', { hasText: 'Лида' }).getByRole('button', { name: 'Позвать' }).click();
      const sheet = page.locator('[data-invite-sheet]');
      await expect(sheet).toBeVisible();
      await sheet.locator('.inv-find').fill(otherTitle);
      await sheet.locator('.inv-game', { hasText: otherTitle }).first().click();
      await sheet.getByRole('button', { name: 'Позвать' }).click();

      const plate = apage.locator('.game-frame .inv-plate');
      await expect(plate).toContainText(`${OWNER} зовёт играть рядом:`, { timeout: 10_000 });
      await expect(plate.getByRole('button', { name: 'После игры' })).toBeVisible();
      await expect(plate.getByRole('button', { name: 'Не сейчас' })).toBeVisible();
      // Свёрнутая плашка — квадрат с буквой позвавшего; нажатие разворачивает
      await expect(apage.locator('.game-frame .inv-fold')).toBeVisible({ timeout: 15_000 });
      await expect(plate).toHaveCount(0);
      await apage.locator('.game-frame .inv-fold').click();
      await expect(plate).toBeVisible();
      await plate.getByRole('button', { name: 'Не сейчас' }).click();
      await expect(sheet.locator('.inv-who .inv-st')).toHaveText('Не сейчас', { timeout: 10_000 });

      // «После игры»: плашка прячется, приглашение ждёт полосой в библиотеке
      await sheet.getByRole('button', { name: 'Позвать' }).click();
      await expect(plate).toBeVisible({ timeout: 10_000 });
      await plate.getByRole('button', { name: 'После игры' }).click();
      await expect(apage.locator('.game-frame .inv-plate, .game-frame .inv-fold')).toHaveCount(0);
      await apage.goBack();
      await expect(apage.locator('.game-frame')).toHaveCount(0, { timeout: 15_000 });
      await expect(apage.locator('.inv-bar')).toContainText('зовёт играть рядом:', { timeout: 10_000 });
    } finally { await anna.close(); }
  });

  test('«Вместе» из «Сейчас здесь»: «Начать и позвать» — игра открыта с комнатой, в «Людях» у Анны «Показано»; её «Присоединиться» впускает без стука', async ({ page, browser, baseURL }) => {
    test.setTimeout(180_000);
    const anna = await person(page, browser, baseURL, 'Ася');
    const apage = await anna.newPage();
    try {
      await openLib(apage);
      await openLib(page);
      const hub = await openTogether(page);
      await hub.locator('.here-row', { hasText: 'Ася' }).getByRole('button', { name: 'Позвать' }).click();
      const sheet = page.locator('[data-invite-sheet]');
      await sheet.getByRole('radio', { name: 'Вместе' }).click();
      await sheet.locator('.inv-find').fill(GAME);
      await sheet.locator('.inv-game', { hasText: GAME }).first().click();
      await sheet.getByRole('button', { name: 'Начать и позвать' }).click();
      await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText(GAME, { timeout: 20_000 });
      // «Вместе» и «Позвать» закрылись с запуском — запись игры в истории на месте (launch-history.spec.js)
      await page.waitForTimeout(700);
      await expect(page).toHaveURL(/[?]play=/);

      const panel = page.locator('.tg-panel');
      const hers = panel.locator('.tg-item[data-person]', { hasText: 'Ася' });
      await expect(hers.locator('.inv-st')).toHaveText('Показано', { timeout: 20_000 });
      const bar = apage.locator('.inv-bar');
      await expect(bar).toContainText(`${OWNER} зовёт играть вместе:`);
      await bar.getByRole('button', { name: 'Присоединиться' }).click();
      await expect(panel.locator('.tg-item[data-guest]')).toContainText('Ася', { timeout: 20_000 });
      await expect(panel.locator('.tg-plate', { hasText: 'хочет присоединиться' })).toHaveCount(0);
    } finally { await anna.close(); }
  });
});
