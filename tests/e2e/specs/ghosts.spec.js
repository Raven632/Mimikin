import { test, expect, openGame, menu, openSettingsTab } from '../fixtures.js';
import { installStubEngine } from '../ghostEngine.js';

// «Призраки» (api/src/routes/ghosts.js, api/public/ghosts.js, frontend ghosts.js): два браузера, два человека, одна игра. Демо-игры —
// не проекты RPG Maker, поэтому движок в странице игры подставной (ghostEngine.js): у него те методы MV, которыми пользуется слой.
// Сервер, сокет, рамка библиотеки, переключатель в Настройках и сам слой игры — настоящие
const FRAME = '.game-frame iframe';
const GAME = 'Ember & Frost';
const SHOT = 'e2e/report';

// Человек со своим паролем: создаёт владелец (API), первый вход меняет временный пароль (как в together.spec.js)
async function person(page, browser, baseURL, name) {
  const made = await page.request.post('/api/users', { data: { name, shown: name, password: 'temp-pass-1' } });
  const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 960, height: 760 } });
  if (made.ok()) {
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'ghost-pass-1' } })).ok()).toBeTruthy();
  } else {
    // Уже есть с прошлого теста, но убрана (afterEach ниже) — возвращаем: пароль и всё своё у неё на месте
    const id = await personId(page, name);
    if (id) expect((await page.request.post(`/api/users/${id}/state`, { data: { state: '' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'ghost-pass-1' } })).ok()).toBeTruthy();
  }
  return ctx;
}
const personId = async (page, name) => (await (await page.request.get('/api/users')).json()).find((p) => p.name === name)?.id;

// База у тестов общая, а people.spec проверяет «людей ещё нет» (владельцу без людей вкладки «Запросы» нет — считаются все,
// кроме убранных). Поэтому Анну после каждого теста убираем, как not-shown.spec своего человека
test.afterEach(async ({ page }) => {
  const id = await personId(page, 'Анна').catch(() => null);
  if (id) await page.request.post(`/api/users/${id}/state`, { data: { state: 'removed' } }).catch(() => {});
});

// Библиотека человека без истории: на главной полок ещё нет, поэтому openLibrary из fixtures.js (ждёт полку) не годится
async function openLibrary(page) {
  await page.goto('/');
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
}

// «Призраки других игроков в игре» — настоящий переключатель в Настройках → «Для других», под «Меня видно другим»
async function switchGhosts(page, on) {
  await openLibrary(page);
  await menu(page, 'Настройки');
  await expect(page.locator('.settings-content')).toBeVisible();
  const narrow = await page.locator('.settings-row').count();
  if (narrow) await page.locator('.settings-row', { hasText: 'Для других' }).click(); else await openSettingsTab(page, 'Для других');
  const toggle = page.locator('.set-toggle', { hasText: 'Призраки других игроков в игре' }).locator('input');
  await expect(toggle).toBeVisible();
  if ((await toggle.isChecked()) !== on) await toggle.click();
  await expect(toggle).toBeChecked({ checked: on });
}

// Игра в рамке со стендом движка. Рамка к тому времени уже ответила слою игры «призраки включены или нет»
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
const near = (g, x, y) => Math.abs(g.x - x) < 0.1 && Math.abs(g.y - y) < 0.1;

test('призраки: два человека на одной карте видят друг друга с ником; ходьба доходит за долю секунды; другая карта и «выключено» — не видно', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  try {
    // По умолчанию включено: у кого выбора нет, слой в игре загружен. Явное «выключено» — слоя нет и после перезагрузки
    await openLibrary(page);
    expect(await page.evaluate(() => localStorage.getItem('rpg_ghosts'))).toBeNull();
    await switchGhosts(page, false);
    expect(await page.evaluate(() => localStorage.getItem('rpg_ghosts'))).toBe('off');
    await openLibrary(page);
    await openGame(page, GAME);
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText(GAME, { timeout: 15_000 });
    const off = await (await page.locator(FRAME).elementHandle()).contentFrame();
    await page.waitForTimeout(1200);
    expect(await off.evaluate(() => typeof window.__rpgGhosts)).toBe('undefined');
    await page.goBack();
    await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });

    await switchGhosts(page, true);
    await switchGhosts(apage, true);
    const mine = await play(page, { map: 3, x: 5, y: 6, me: 'владелец' });
    const hers = await play(apage, { map: 3, x: 9, y: 6, me: 'Анна', sprite: 'Actor2' });

    // Видят друг друга: ник — имя аккаунта, клетка там, где стоит другой, прозрачность призрака
    await expect.poll(async () => (await ghosts(mine)).map((g) => g.name), { timeout: 8_000 }).toEqual(['Анна']);
    await expect.poll(async () => (await ghosts(hers)).map((g) => g.name), { timeout: 8_000 }).toHaveLength(1);
    // Лист героини проверяется отдельным запросом: до ответа картинка у призрака пустая
    await expect.poll(async () => { const g = (await ghosts(mine))[0]; return g && [g.x, g.y, g.sprite]; }).toEqual([9, 6, 'Actor2']);
    const seen = (await ghosts(mine))[0];
    expect(seen.opacity).toBeLessThan(255);
    expect((await ghosts(hers))[0].name.length).toBeGreaterThan(0);

    // Анна идёт на две клетки вправо: у владельца призрак доходит до той же клетки быстро
    await hers.evaluate(() => { window.__stub.walk(1, 0); setTimeout(() => window.__stub.walk(1, 0), 280); });
    // Время считаем от того, как герой Анны сам дошёл до клетки: ход идёт по кадрам игры, а на занятом сервере кадров мало
    await expect.poll(async () => (await hers.evaluate(() => window.__stub.real())).x, { timeout: 30_000, intervals: [30] }).toBe(11);
    const t0 = Date.now();
    await expect.poll(async () => near((await ghosts(mine))[0] || {}, 11, 6), { timeout: 8_000, intervals: [50] }).toBe(true);
    const took = Date.now() - t0;
    console.log(`призрак дошёл до клетки через ${took} мс после того, как сам герой встал`);
    // Предел с запасом: сервер тестов и браузеры делят процессор с чужими прогонами; в тихую минуту выходит доля секунды
    expect(took).toBeLessThan(4000);
    await page.screenshot({ path: `${SHOT}/ghosts-owner.png` });
    await apage.screenshot({ path: `${SHOT}/ghosts-anna.png` });

    // Анна ушла на другую карту — владелец её не видит; вернулась — снова видит
    await hers.evaluate(() => window.__stub.transfer(4, 2, 2));
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 4_000 }).toBe(0);
    await hers.evaluate(() => window.__stub.transfer(3, 12, 6));
    await expect.poll(async () => (await ghosts(mine)).map((g) => g.name), { timeout: 4_000 }).toEqual(['Анна']);
    await expect.poll(async () => near((await ghosts(mine))[0] || {}, 12, 6), { timeout: 4_000 }).toBe(true);

    // Анна в меню: призрак бледнее, но на месте; вернулась — прежний
    await hers.evaluate(() => window.__stub.toMenu());
    await expect.poll(async () => (await ghosts(mine))[0]?.opacity, { timeout: 4_000 }).toBeLessThan(100);
    await hers.evaluate(() => window.__stub.toMap());
    await expect.poll(async () => (await ghosts(mine))[0]?.opacity, { timeout: 4_000 }).toBeGreaterThan(100);

    // Анна выключила призраков (на ходу, в библиотеке) — у владельца исчезла, и самой её больше никто не видит
    await apage.evaluate(() => { localStorage.setItem('rpg_ghosts', 'off'); window.dispatchEvent(new Event('rpg-ghosts')); });
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 4_000 }).toBe(0);
    // Включила — вернулась
    await apage.evaluate(() => { localStorage.setItem('rpg_ghosts', 'on'); window.dispatchEvent(new Event('rpg-ghosts')); });
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 6_000 }).toBe(1);
    expect(await mine.evaluate(() => window.__stubError || '')).toBe('');
    expect(await hers.evaluate(() => window.__stubError || '')).toBe('');
  } finally {
    await anna.close();
  }
});

test('призраки: у чужого героя нет листа в моей игре — силуэт, игра идёт; титульный экран и зацикленная карта — призрак уходит', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  try {
    await switchGhosts(page, true);
    await switchGhosts(apage, true);
    const mine = await play(page, { map: 6, x: 5, y: 6, me: 'владелец' });
    // У Анны другой лист героя, которого в игре владельца нет (другая сборка или подделанное имя)
    const hers = await play(apage, { map: 6, x: 9, y: 6, me: 'Анна', sprite: 'NoSuchSheet99', sheets: ['Actor1', 'Actor2', 'NoSuchSheet99'] });
    await expect.poll(async () => (await ghosts(mine)).map((g) => g.name), { timeout: 8_000 }).toEqual(['Анна']);
    await expect.poll(async () => (await ghosts(mine))[0]?.silhouette, { timeout: 4_000 }).toBe(true);
    const seen = (await ghosts(mine))[0];
    expect(seen.sprite).toBe('');
    // Игра идёт: стенд не получил «Failed to load», слой не выключился, призрак при этом ходит
    await hers.evaluate(() => window.__stub.walk(1, 0));
    await expect.poll(async () => near((await ghosts(mine))[0] || {}, 10, 6), { timeout: 4_000 }).toBe(true);
    expect(await mine.evaluate(() => window.__stubError || '')).toBe('');
    expect(await mine.evaluate(() => [window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual([false, 0]);
    await page.screenshot({ path: `${SHOT}/ghosts-silhouette.png` });

    // Анна вышла на титульный экран — у владельца её нет; вернулась на карту — снова есть
    await hers.evaluate(() => window.__stub.toTitle());
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 4_000 }).toBe(0);
    await hers.evaluate(() => window.__stub.toMap());
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 6_000 }).toBe(1);
    // Карта с зацикленным краем пока не поддерживается: Анна на ней не видна и никого не видит
    await hers.evaluate(() => window.__stub.transfer(7, 3, 3, true));
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 4_000 }).toBe(0);
    await mine.evaluate(() => window.__stub.transfer(7, 4, 3, true));
    await page.waitForTimeout(1200);
    expect((await ghosts(mine)).length + (await ghosts(hers)).length).toBe(0);
    await mine.evaluate(() => window.__stub.transfer(6, 5, 6));
    await hers.evaluate(() => window.__stub.transfer(6, 9, 6));
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 6_000 }).toBe(1);
  } finally {
    await anna.close();
  }
});

test('призраки: проверка листов чужих героев — не больше 4 в секунду, очередь сбрасывается со сменой карты, кэш не сбрасывается целиком', async ({ page }) => {
  test.setTimeout(90_000);
  await switchGhosts(page, true);
  const mine = await play(page, { map: 3, x: 5, y: 6, me: 'владелец' });
  await expect.poll(() => mine.evaluate(() => typeof window.__rpgGhostsApi?.sheetState), { timeout: 8_000 }).toBe('function');
  // Слой уже вошёл в комнату карты: первый вход сам сбрасывает очередь, и тогда проверять было бы нечего
  await expect.poll(() => mine.evaluate(() => !!window.__rpgGhosts.fp && !window.__rpgGhosts.joining), { timeout: 8_000 }).toBe(true);
  // Считаем начатые проверки (первый HEAD на имя — «.png») в самой странице игры
  await mine.evaluate(() => {
    window.__heads = [];
    const o = window.fetch;
    window.fetch = function (u, init) { if (init && init.method === 'HEAD' && /\.png$/.test(String(u))) window.__heads.push(Date.now()); return o.apply(this, arguments); };
  });
  // Подделанный клиент прислал 20 новых имён разом
  await mine.evaluate(() => { for (let i = 0; i < 20; i++) window.__rpgGhostsApi.sheetState('Fake' + i); });
  await page.waitForTimeout(1500);
  const heads = await mine.evaluate(() => window.__heads);
  const early = heads.length;
  expect(early).toBeGreaterThan(0);
  // Не больше четырёх в секунду: за 1,5 с — одно окно и начало второго, то есть не больше 8
  expect(early).toBeLessThanOrEqual(8);
  const queued = await mine.evaluate(() => window.__rpgGhostsApi.probeQueued());
  expect(queued).toBeGreaterThan(8);
  // Карта сменилась — очередь пуста
  await mine.evaluate(() => window.__stub.transfer(4, 2, 2));
  await expect.poll(() => mine.evaluate(() => window.__rpgGhostsApi.probeQueued()), { timeout: 6_000 }).toBe(0);
});

test('призраки: эмоция из меню ⚙ — шар над своим героем и над призраком у другого; не чаще раза в 2 с; в другой комнате не видно; нет листа шаров — пункта нет', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  try {
    await switchGhosts(page, true);
    await switchGhosts(apage, true);
    const mine = await play(page, { map: 8, x: 5, y: 6, me: 'владелец' });
    const hers = await play(apage, { map: 8, x: 9, y: 6, me: 'Анна', sprite: 'Actor2' });
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 8_000 }).toBe(1);
    await expect.poll(async () => (await ghosts(hers)).length, { timeout: 8_000 }).toBe(1);

    // Пункт «Эмоция» появляется, когда слой готов; открывает ряд из десяти шаров, нарисованных из листа игры
    // Слой готов (вошёл в комнату, лист шаров проверен): меню рисует пункты при открытии и тогда уже видит «Эмоцию»
    await expect.poll(() => mine.evaluate(() => window.__rpgGhostsApi && window.__rpgGhostsApi.emoteAvail()), { timeout: 10_000 }).toBe(true);
    const frameOf = page.frameLocator(FRAME);
    await expect(frameOf.locator('#_sys_btn')).toBeVisible({ timeout: 10_000 });
    await frameOf.locator('#_sys_btn').click();
    // Одна строка «Рядом» вместо «Эмоции» и «Передать предмет»; панель открывается на «Шарах»
    await expect(frameOf.locator('#_sys_near')).toBeVisible({ timeout: 6_000 });
    await expect(frameOf.locator('#_sys_near')).toContainText('Рядом');
    await expect(frameOf.locator('#_sys_emote')).toHaveCount(0);
    await expect(frameOf.locator('#_sys_trade')).toHaveCount(0);
    await frameOf.locator('#_sys_near').click();
    await expect(frameOf.locator('#_near')).toBeVisible();
    await expect(frameOf.locator('#_near ._n_tab[aria-selected="true"]')).toHaveText('Шары');
    await expect(frameOf.locator('#_emote_row')).toBeVisible();
    await expect(frameOf.locator('#_emote_row ._emote_b')).toHaveCount(10);
    // Значки из Balloon.png: у каждой кнопки своя картинка из листа игры
    await expect.poll(() => mine.evaluate(() => [...document.querySelectorAll('#_emote_row ._emote_i')].map((e) => e.style.backgroundImage.startsWith('url("data:image/png')).filter(Boolean).length), { timeout: 4_000 }).toBe(10);
    await page.screenshot({ path: `${SHOT}/emote-row-desktop.png` });
    await frameOf.locator('#_emote_row ._emote_b[data-b="4"]').click();
    await expect(frameOf.locator('#_near')).toBeHidden();

    // Шар 4: над своим героем у владельца и над призраком владельца у Анны
    // Второй шар сразу следом — нет; проверяем до скриншотов и опросов: на медленном процессоре они съедают те самые 2 с
    expect(await mine.evaluate(() => window.__rpgGhostsApi.emote(7))).toBe(false);
    await expect.poll(() => mine.evaluate(() => window.__stub.balloons()), { timeout: 4_000 }).toEqual([{ who: 'я', id: 4 }]);
    await expect.poll(() => hers.evaluate(() => window.__stub.shownOnGhost()), { timeout: 6_000 }).toEqual([4]);
    await page.screenshot({ path: `${SHOT}/emote-own.png` });
    await apage.screenshot({ path: `${SHOT}/emote-ghost.png` });
    expect((await hers.evaluate(() => window.__stub.balloons())).map((b) => b.id)).toEqual([4]);

    // Ни у себя, ни у Анны второго шара нет; через две секунды — да
    await page.waitForTimeout(1000);
    expect((await hers.evaluate(() => window.__stub.balloons())).length).toBe(1);
    await page.waitForTimeout(1500);
    expect(await mine.evaluate(() => window.__rpgGhostsApi.emote(7))).toBe(true);
    expect(await mine.evaluate(() => window.__rpgGhostsApi.emote(8))).toBe(false);
    await expect.poll(() => hers.evaluate(() => window.__stub.balloons().map((b) => b.id)), { timeout: 4_000 }).toEqual([4, 7]);
    await page.waitForTimeout(800);
    expect((await hers.evaluate(() => window.__stub.balloons())).length).toBe(2);

    // Анна ответила: шар над её призраком у владельца
    await page.waitForTimeout(1500);
    await hers.evaluate(() => window.__rpgGhostsApi.emote(10));
    await expect.poll(() => mine.evaluate(() => window.__stub.balloons().filter((b) => b.who !== 'я').map((b) => b.id)), { timeout: 4_000 }).toEqual([10]);

    // Идёт событие игры — шара нет, и никому ничего не ушло
    await page.waitForTimeout(2200);
    await mine.evaluate(() => window.__stub.setEvent(true));
    expect(await mine.evaluate(() => window.__rpgGhostsApi.emote(2))).toBe(false);
    await mine.evaluate(() => window.__stub.setEvent(false));

    // Анна на другой карте: владельцева эмоция ей не приходит
    await hers.evaluate(() => window.__stub.transfer(9, 2, 2));
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 4_000 }).toBe(0);
    const before = (await hers.evaluate(() => window.__stub.balloons())).length;
    expect(await mine.evaluate(() => window.__rpgGhostsApi.emote(3))).toBe(true);
    await page.waitForTimeout(1200);
    expect((await hers.evaluate(() => window.__stub.balloons())).length).toBe(before);
    expect(await mine.evaluate(() => window.__stubError || '')).toBe('');
    expect(await hers.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    await anna.close();
  }
});

test('призраки: в игре без листа шаров «Рядом» есть, но без вкладки «Шары» — открывается на «Фразах»; призраки выключены — пункта нет', async ({ page }) => {
  test.setTimeout(90_000);
  await switchGhosts(page, true);
  const mine = await play(page, { map: 3, x: 5, y: 6, me: 'владелец', noBalloon: true });
  await expect.poll(() => mine.evaluate(() => !!window.__rpgGhosts.fp && !window.__rpgGhosts.joining), { timeout: 8_000 }).toBe(true);
  await expect.poll(() => mine.evaluate(() => window.__rpgGhosts.balloon), { timeout: 4_000 }).toBe('error');
  const frameOf = page.frameLocator(FRAME);
  await frameOf.locator('#_sys_btn').click();
  await expect(frameOf.locator('#_sys_panel')).toBeVisible();
  await expect(frameOf.locator('#_sys_emote')).toHaveCount(0);
  await expect(frameOf.locator('#_sys_near')).toBeVisible();
  await frameOf.locator('#_sys_near').click();
  await expect(frameOf.locator('#_near ._n_tab')).toHaveText(['Фразы', 'Люди', 'Передать', 'Записка']);
  await expect(frameOf.locator('#_near ._n_tab[aria-selected="true"]')).toHaveText('Фразы');
  expect(await mine.evaluate(() => window.__rpgGhostsApi.emote(3))).toBe(false);
  // Фразы от листа шаров не зависят
  expect(await mine.evaluate(() => window.__rpgGhostsApi.phrase(1))).toBe(true);
  await page.goBack();
  // Призраки выключены: слоя нет, пункта нет
  await switchGhosts(page, false);
  const off = await play(page, { map: 3, x: 5, y: 6, me: 'владелец' });
  await page.waitForTimeout(1200);
  await page.frameLocator(FRAME).locator('#_sys_btn').click();
  await expect(page.frameLocator(FRAME).locator('#_sys_near')).toHaveCount(0);
  expect(await off.evaluate(() => typeof window.__rpgGhostsApi)).toBe('undefined');
});

test('призраки: на телефоне — круглая кнопка «Рядом» рядом с ⚙ (строки в ⚙ нет), шторка на всю ширину; лёжа 844×390 и 667×375 шары и фразы — не выше 45% экрана', async ({ browser, baseURL, page }) => {
  test.setTimeout(120_000);
  await switchGhosts(page, true);
  const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() });
  const ph = await ctx.newPage();
  try {
    const mine = await play(ph, { map: 3, x: 5, y: 6, me: 'владелец' });
    await expect.poll(() => mine.evaluate(() => !!window.__rpgGhosts.fp && !window.__rpgGhosts.joining), { timeout: 10_000 }).toBe(true);
    const frameOf = ph.frameLocator(FRAME);
    const btn = frameOf.locator('#_near_btn');
    await expect(btn).toBeVisible({ timeout: 8_000 });
    await expect(frameOf.locator('#_emote_btn')).toHaveCount(0);
    // В ⚙ строки «Рядом» на телефоне нет: вход один
    await frameOf.locator('#_sys_btn').tap();
    await expect(frameOf.locator('#_sys_panel')).toBeVisible();
    await expect(frameOf.locator('#_sys_near')).toBeHidden();
    await frameOf.locator('#_sys_btn').tap();
    await btn.tap();
    const sheet = frameOf.locator('#_near');
    await expect(sheet).toBeVisible();
    expect(await mine.evaluate(() => document.getElementById('_near').classList.contains('_sheet'))).toBe(true);
    // «Назад» закрывает шторку, а не игру
    await ph.goBack();
    await expect(sheet).toBeHidden();
    await expect(ph.locator('.game-frame')).toHaveCount(1);
    await btn.tap();
    await expect(sheet).toBeVisible();
    const box = await sheet.boundingBox();
    expect(box.width).toBeGreaterThan(380);
    await ph.screenshot({ path: `${SHOT}/near-phone.png` });
    await frameOf.locator('#_emote_row ._emote_b[data-b="9"]').tap();
    await expect(sheet).toBeHidden();
    // Шар у своего героя запрошен: у стенда это запись «я»
    await expect.poll(() => mine.evaluate(() => window.__stub.balloons()), { timeout: 4_000 }).toEqual([{ who: 'я', id: 9 }]);

    // Размеры: значок шара фиксированный; стоя шары в две строки, лёжа — в одну, фразы в две, вся шторка не выше 45% экрана
    const measure = (sel) => mine.evaluate((q) => {
      const r = (e) => e.getBoundingClientRect();
      const bs = [...document.querySelectorAll(q)].map(r);
      return { tops: bs.map((b) => Math.round(b.top)), minH: Math.min(...bs.map((b) => b.height)), sheet: r(document.getElementById('_near')).height, vh: innerHeight, icon: Math.max(...[...document.querySelectorAll('#_emote_row ._emote_i')].map((e) => Math.max(r(e).width, r(e).height))) };
    }, sel);
    const reopen = async (tab) => {
      if (await sheet.isHidden()) await btn.tap();
      await expect(sheet).toBeVisible();
      await frameOf.locator(`#_near ._n_tab[data-tab="${tab}"]`).tap();
    };
    await reopen('b');
    const portrait = await measure('#_emote_row ._emote_b');
    expect(portrait.icon).toBeLessThanOrEqual(40);
    expect(portrait.minH).toBeGreaterThanOrEqual(44);
    expect(new Set(portrait.tops).size).toBe(2);
    await reopen('p');
    const phr = await measure('#_near ._n_ph');
    expect(phr.minH).toBeGreaterThanOrEqual(44);
    expect(new Set(phr.tops).size).toBe(5);
    await ph.screenshot({ path: `${SHOT}/near-phone-phrases.png` });
    for (const [w, h] of [[844, 390], [667, 375]]) {
      await ph.setViewportSize({ width: w, height: h });
      await expect.poll(() => mine.evaluate(() => innerHeight), { timeout: 4_000 }).toBe(h);
      await reopen('b');
      const land = await measure('#_emote_row ._emote_b');
      expect(new Set(land.tops).size, `шары ${w}`).toBe(1);
      expect(land.minH).toBeGreaterThanOrEqual(44);
      expect(land.sheet, `шторка ${w}`).toBeLessThanOrEqual(land.vh * 0.45);
      await ph.screenshot({ path: `${SHOT}/near-phone-landscape-${w}.png` });
      await reopen('p');
      const lp = await measure('#_near ._n_ph');
      expect(new Set(lp.tops).size, `фразы ${w}`).toBe(2);
      expect(lp.sheet).toBeLessThanOrEqual(lp.vh * 0.45);
      await ph.screenshot({ path: `${SHOT}/near-phone-landscape-phrases-${w}.png` });
      await frameOf.locator('#_near_btn').tap();
      await expect(sheet).toBeHidden();
    }
    // Шторка не уходит вниз за экран и не закрывает кнопку ⚙ у верхнего края (кнопка «Рядом» остаётся доступной)
    expect(await mine.evaluate(() => { const r = document.getElementById('_near_btn').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })).toBe(true);
    expect(await mine.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    await ctx.close();
  }
});

// Передача предмета: у владельца и Анны своя сумка (стенд), сделку ведёт настоящий сервер. Меню ⚙ — настоящее меню слоя fixes
const inv = (frame) => frame.evaluate(() => window.__stub.inventory());
async function openTrade(page, frame) {
  const frameOf = page.frameLocator(FRAME);
  await expect.poll(() => frame.evaluate(() => window.__rpgGhostsApi && window.__rpgGhostsApi.tradeAvail()), { timeout: 10_000 }).toBe(true);
  await expect(frameOf.locator('#_sys_btn')).toBeVisible({ timeout: 10_000 });
  await frameOf.locator('#_sys_btn').click();
  await expect(frameOf.locator('#_sys_near')).toBeVisible({ timeout: 6_000 });
  await frameOf.locator('#_sys_near').click();
  await frameOf.locator('#_near ._n_tab[data-tab="give"]').click();
  // Один человек рядом — одна кнопка с его именем; выбор человека ведёт сразу к сумке
  await frameOf.locator('#_near ._n_go').first().click();
  await expect(frameOf.locator('#_trade')).toBeVisible();
  return frameOf;
}

test('призраки: передача предмета — выбор из сумки без ключевых и <no trade>, просьба у Ани, «Взять»: у одного меньше, у другого больше; отказ ничего не меняет; далеко — пункта нет', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  try {
    await switchGhosts(page, true);
    await switchGhosts(apage, true);
    const mine = await play(page, { map: 11, x: 5, y: 6, me: 'владелец' });
    const hers = await play(apage, { map: 11, x: 7, y: 6, me: 'Анна', sprite: 'Actor2', items: { i: { 1: 1 }, w: {}, a: {} } });
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 8_000 }).toBe(1);
    await expect.poll(async () => (await ghosts(hers)).length, { timeout: 8_000 }).toBe(1);
    const owner = (await ghosts(hers))[0].name;

    // Пункта «Передать предмет» нет, пока рядом никого: Аня уходит на 6 клеток
    await hers.evaluate(() => { for (let i = 0; i < 6; i++) setTimeout(() => window.__stub.walk(1, 0), i * 20); });
    await expect.poll(() => mine.evaluate(() => window.__rpgGhostsApi.tradeAvail()), { timeout: 20_000 }).toBe(false);
    await hers.evaluate(() => { for (let i = 0; i < 6; i++) setTimeout(() => window.__stub.walk(-1, 0), i * 20); });
    await expect.poll(() => mine.evaluate(() => window.__rpgGhostsApi.tradeAvail()), { timeout: 20_000 }).toBe(true);

    // Окно выбора: Аня одна рядом — сразу сумка. Зелье, Эликсир, Меч, Щит нет (пусто); Ключа и Бомбы нет; название — текстом
    const frameOf = await openTrade(page, mine);
    const rows = frameOf.locator('#_trade ._t_row');
    await expect(rows).toHaveCount(3);
    expect(await mine.evaluate(() => [...document.querySelectorAll('#_trade ._t_name')].map((e) => e.textContent))).toEqual(['Зелье', '<b>Эликсир</b>', 'Меч']);
    expect(await mine.evaluate(() => document.querySelectorAll('#_trade ._t_name b').length)).toBe(0);
    expect(await mine.evaluate(() => [...document.querySelectorAll('#_trade ._t_h')].map((e) => e.textContent))).toEqual(['Предметы', 'Оружие']);
    expect(await mine.evaluate(() => Math.min(...[...document.querySelectorAll('#_trade ._t_row')].map((e) => e.getBoundingClientRect().height)))).toBeGreaterThanOrEqual(44);
    await rows.first().click();
    await frameOf.locator('#_trade ._t_qty ._t_btn').last().click();
    await expect(frameOf.locator('#_trade ._t_qn')).toHaveText('2');
    await page.screenshot({ path: `${SHOT}/trade-picker.png` });
    await frameOf.locator('#_trade ._t_go').click();
    await expect(frameOf.locator('#_trade')).toHaveCount(0);
    await expect(frameOf.locator('#_trade_card')).toContainText('Ждём ответа: Анна');

    // У Ани просьба: «владелец предлагает: Зелье ×2»
    const hf = apage.frameLocator(FRAME);
    await expect(hf.locator('#_trade_card')).toContainText(`${owner} предлагает: Зелье ×2`, { timeout: 8_000 });
    await apage.screenshot({ path: `${SHOT}/trade-request.png` });
    expect(await hers.evaluate(() => Math.min(...[...document.querySelectorAll('#_trade_card ._t_btn')].map((e) => e.getBoundingClientRect().height)))).toBeGreaterThanOrEqual(44);
    // Пока даритель ждёт, второе предложение он не откроет: пункта нет
    expect(await mine.evaluate(() => window.__rpgGhostsApi.tradeAvail())).toBe(false);
    await hf.locator('#_trade_card ._t_btn', { hasText: 'Взять' }).click();
    await expect.poll(() => inv(mine), { timeout: 8_000 }).toMatchObject({ i: { 1: 3, 2: 1, 3: 2, 4: 1 } });
    await expect.poll(() => inv(hers), { timeout: 8_000 }).toMatchObject({ i: { 1: 3 } });
    await expect(frameOf.locator('#_trade_card')).toContainText('Передано, Анна: Зелье ×2');
    await expect(hf.locator('#_trade_card')).toContainText(`Получено, ${owner}: Зелье ×2`);
    await expect(frameOf.locator('#_trade_card')).toHaveCount(0, { timeout: 9_000 });

    // Отказ: Аня «Не нужно» — сумки те же, у дарителя итог
    const before = await inv(mine);
    const f2 = await openTrade(page, mine);
    await f2.locator('#_trade ._t_row', { hasText: 'Меч' }).click();
    await f2.locator('#_trade ._t_go').click();
    await hf.locator('#_trade_card ._t_btn', { hasText: 'Не нужно' }).click();
    await expect(f2.locator('#_trade_card')).toContainText('Анна: спасибо, не нужно');
    expect(await inv(mine)).toEqual(before);
    expect((await inv(hers)).w).toEqual({});

    // Сам предложил, а предмета к «Взять» уже нет (потратил): итог «этого предмета у вас нет», получатель ничего не получил
    await expect(f2.locator('#_trade_card')).toHaveCount(0, { timeout: 9_000 });
    const f3 = await openTrade(page, mine);
    await f3.locator('#_trade ._t_row', { hasText: 'Меч' }).click();
    await f3.locator('#_trade ._t_go').click();
    await expect(hf.locator('#_trade_card')).toContainText('предлагает: Меч');
    await mine.evaluate(() => window.__stub.setItem('w', 1, 0));
    await hf.locator('#_trade_card ._t_btn', { hasText: 'Взять' }).click();
    await expect(f3.locator('#_trade_card')).toContainText('Этого предмета у вас уже нет');
    await expect(hf.locator('#_trade_card')).toContainText('Передача отменена');
    expect((await inv(hers)).w).toEqual({});
    expect((await inv(mine)).w).toEqual({});
    expect(await mine.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
    expect(await hers.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    await anna.close();
  }
});

test('призраки: передача — у получателя нет места: «Взять» → итог, предмет остаётся у дарителя; даритель отозвал; на телефоне шторка и кнопки от 44 px', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  let phone = null, ph = null;
  try {
    await switchGhosts(page, true);
    await switchGhosts(await anna.newPage(), true);
    // Телефон — тот же человек (Аня) со своими куками и выбором «призраки включены»
    phone = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, storageState: await anna.storageState() });
    ph = await phone.newPage();
    const mine = await play(page, { map: 12, x: 5, y: 6, me: 'владелец' });
    const hers = await play(ph, { map: 12, x: 6, y: 6, me: 'Анна', sprite: 'Actor2', items: { i: { 1: 98 }, w: {}, a: {} } });
    await expect.poll(async () => (await ghosts(hers)).length, { timeout: 10_000 }).toBe(1);
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 10_000 }).toBe(1);
    const hf = ph.frameLocator(FRAME);

    // Владелец отозвал, пока Аня не ответила: у Ани просьба пропала
    const f1 = await openTrade(page, mine);
    await f1.locator('#_trade ._t_row', { hasText: 'Зелье' }).click();
    await f1.locator('#_trade ._t_go').click();
    await expect(hf.locator('#_trade_card')).toContainText('предлагает: Зелье', { timeout: 8_000 });
    await f1.locator('#_trade_card ._t_btn', { hasText: 'Отозвать' }).click();
    await expect(hf.locator('#_trade_card')).toContainText('Передача отменена');
    await expect.poll(() => hers.evaluate(() => window.__stub.inventory().i[1])).toBe(98);

    // Три Зелья Ане не поместятся (98 + 3 > 99): «Взять» — «в сумке не помещается», у дарителя тот же итог с возвратом не нужен
    await expect(f1.locator('#_trade_card')).toHaveCount(0, { timeout: 9_000 });
    const f2 = await openTrade(page, mine);
    await f2.locator('#_trade ._t_row', { hasText: 'Зелье' }).click();
    for (let i = 0; i < 2; i++) await f2.locator('#_trade ._t_qty ._t_btn').last().click();
    await f2.locator('#_trade ._t_go').click();
    await expect(hf.locator('#_trade_card')).toContainText('предлагает: Зелье ×3', { timeout: 8_000 });
    await ph.screenshot({ path: `${SHOT}/trade-request-phone.png` });
    expect(await hers.evaluate(() => Math.min(...[...document.querySelectorAll('#_trade_card ._t_btn')].map((e) => e.getBoundingClientRect().height)))).toBeGreaterThanOrEqual(44);
    await hf.locator('#_trade_card ._t_btn', { hasText: 'Взять' }).tap();
    await expect(hf.locator('#_trade_card')).toContainText('В сумке не помещается');
    await expect(f2.locator('#_trade_card')).toContainText('Анна: в сумке нет места');
    expect((await inv(mine)).i[1]).toBe(5);
    expect((await inv(hers)).i[1]).toBe(98);

    // Телефон: окно выбора — шторка на всю ширину, строки от 44 px (Аня дарит владельцу)
    await expect(hf.locator('#_trade_card')).toHaveCount(0, { timeout: 9_000 });
    await expect.poll(() => hers.evaluate(() => window.__rpgGhostsApi.tradeAvail()), { timeout: 10_000 }).toBe(true);
    await hf.locator('#_near_btn').tap();
    await hf.locator('#_near ._n_tab[data-tab="give"]').tap();
    await hf.locator('#_near ._n_go').first().tap();
    const ov = hf.locator('#_trade');
    await expect(ov).toBeVisible();
    expect(await hers.evaluate(() => document.getElementById('_trade').classList.contains('_sheet'))).toBe(true);
    expect((await hf.locator('#_trade ._t_panel').boundingBox()).width).toBeGreaterThan(380);
    expect(await hers.evaluate(() => Math.min(...[...document.querySelectorAll('#_trade ._t_row, #_trade ._mk_x')].map((e) => e.getBoundingClientRect().height)))).toBeGreaterThanOrEqual(44);
    await ph.screenshot({ path: `${SHOT}/trade-sheet-phone.png` });
    // Стоя шторка прижата к низу экрана и во всю ширину
    const panelBox = () => hers.evaluate(() => { const r = document.querySelector('#_trade ._t_panel').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, width: r.width, vw: innerWidth, vh: innerHeight }; });
    const pBox = await panelBox();
    expect(Math.abs(pBox.bottom - pBox.vh)).toBeLessThanOrEqual(1);
    expect(Math.abs(pBox.width - pBox.vw)).toBeLessThanOrEqual(1);
    // Лёжа (на обычном и самом низком телефоне) окно — центральная панель: не выше экрана, кнопка «Передать» достижима
    for (const [w, h] of [[844, 390], [667, 375]]) {
      await hf.locator('#_trade ._mk_x').tap();
      await expect(ov).toHaveCount(0);
      await ph.setViewportSize({ width: w, height: h });
      await expect.poll(() => hers.evaluate(() => innerHeight), { timeout: 4_000 }).toBe(h);
      await expect.poll(() => hers.evaluate(() => window.__rpgGhostsApi.tradeAvail()), { timeout: 10_000 }).toBe(true);
      await hf.locator('#_near_btn').tap();
      await hf.locator('#_near ._n_tab[data-tab="give"]').tap();
      await hf.locator('#_near ._n_go').first().tap();
      await expect(ov).toBeVisible();
      await hf.locator('#_trade ._t_row').first().tap();
      const land = await panelBox();
      expect(land.top).toBeGreaterThanOrEqual(0);
      expect(land.bottom).toBeLessThanOrEqual(land.vh);
      expect(land.width).toBeLessThanOrEqual(440);
      const go = await hf.locator('#_trade ._t_go').boundingBox();
      expect(go.y).toBeGreaterThanOrEqual(0);
      expect(go.y + go.height).toBeLessThanOrEqual(h);
      await ph.screenshot({ path: `${SHOT}/trade-sheet-phone-${w}.png` });
    }
    // «Назад» телефона — тоже закрыть
    await ph.goBack();
    await expect(ov).toHaveCount(0);
    await expect(ph.locator('.game-frame')).toHaveCount(1);
    // Карточка просьбы лёжа: прижата к верху и не выше экрана (внутри прокрутка)
    const f4 = await openTrade(page, mine);
    await f4.locator('#_trade ._t_row', { hasText: 'Зелье' }).click();
    await f4.locator('#_trade ._t_go').click();
    await expect(hf.locator('#_trade_card')).toContainText('предлагает: Зелье', { timeout: 8_000 });
    const cardBox = await hf.locator('#_trade_card').boundingBox();
    expect(cardBox.y).toBeLessThanOrEqual(16);
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(375);
    await f4.locator('#_trade_card ._t_btn', { hasText: 'Отозвать' }).click();
    expect(await hers.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    if (phone) await phone.close();
    await anna.close();
  }
});

test('призраки: передача — сокет переподключился: карточка просьбы снимается; сервер не знает сделку («none») — просьба закрывается сама', async ({ page }) => {
  test.setTimeout(90_000);
  await switchGhosts(page, true);
  const mine = await play(page, { map: 14, x: 5, y: 6, me: 'владелец' });
  await expect.poll(() => mine.evaluate(() => !!window.__rpgGhosts.fp && !window.__rpgGhosts.joining), { timeout: 8_000 }).toBe(true);
  const frameOf = page.frameLocator(FRAME);
  // Сообщения серверу идут от страницы библиотеки так же, как от рамки: слой игры верит только своей родительской странице
  const say = (m) => page.evaluate((msg) => document.querySelector('.game-frame iframe').contentWindow.postMessage({ type: 'rpg:gh', ...msg }, '*'), m);
  const offered = (offerId) => say({ what: 'offered', offerId, name: 'Борис', k: 'i', id: 1, n: 1 });
  await offered('ghost-offer-1');
  await expect(frameOf.locator('#_trade_card')).toContainText('Борис');
  // Обрыв и возврат сокета: сервер сделку закрыл, итог ушёл в пустоту — карточка не должна висеть
  await say({ what: 'rejoin' });
  await expect(frameOf.locator('#_trade_card')).toHaveCount(0);
  // «Взять» по сделке, которой сервер не знает: итог не придёт, игра закрывает просьбу и ничего не добавляет
  await offered('ghost-offer-2');
  await frameOf.locator('#_trade_card ._t_btn', { hasText: 'Взять' }).click();
  await expect(frameOf.locator('#_trade_card')).toContainText('Передача отменена');
  expect(await inv(mine)).toMatchObject({ i: { 1: 5 } });
  expect(await mine.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
});

// ---- «Рядом»: фразы, люди в игре, значки занятости, блокировка ----
// Панель открываем так же, как человек: ⚙ → «Рядом» (компьютер) → вкладка
async function openNear(page, frame, tab) {
  const frameOf = page.frameLocator(FRAME);
  await expect.poll(() => frame.evaluate(() => window.__rpgGhostsApi && window.__rpgGhostsApi.nearAvail()), { timeout: 10_000 }).toBe(true);
  if (!(await frameOf.locator('#_near').isVisible())) {
    await frameOf.locator('#_sys_btn').click();
    await expect(frameOf.locator('#_sys_near')).toBeVisible({ timeout: 6_000 });
    await frameOf.locator('#_sys_near').click();
  }
  await frameOf.locator(`#_near ._n_tab[data-tab="${tab}"]`).click();
  return frameOf;
}
const otherId = (frame) => frame.evaluate(() => [...window.__rpgGhostsApi.peers.keys()][0]);

test('призраки: фразы — плашка над своим героем и над призраком на языке смотрящего; предел общий с шарами; через 4 с исчезает; пока идёт событие, кнопки неактивны', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  try {
    await switchGhosts(page, true);
    await switchGhosts(apage, true);
    const mine = await play(page, { map: 15, x: 5, y: 6, me: 'владелец' });
    const hers = await play(apage, { map: 15, x: 9, y: 6, me: 'Анна', sprite: 'Actor2' });
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 8_000 }).toBe(1);
    await expect.poll(async () => (await ghosts(hers)).length, { timeout: 8_000 }).toBe(1);
    // Анна читает фразы по-английски: слова у каждого свои, по сети идёт только номер. Язык игры берётся из адреса (?lang), а вся
    // библиотека теста русская, поэтому у Анны подменяем таблицу слов, которую слою отдал rpg-fixes
    await hers.evaluate(() => { window.__rpgGhostsText.phrases = ['Come here', 'Wait', 'Let’s go', 'Thanks', 'Yes', 'No', 'Be right back', 'I’m back', 'Bye', 'Look']; });
    const frameOf = await openNear(page, mine, 'p');
    await expect(frameOf.locator('#_near ._n_ph')).toHaveCount(10);
    await expect(frameOf.locator('#_near ._n_ph').nth(1)).toHaveText('Подожди');
    await page.screenshot({ path: `${SHOT}/near-desktop-phrases.png` });
    await frameOf.locator('#_near ._n_ph[data-p="2"]').click();
    await expect(frameOf.locator('#_near')).toBeHidden();
    expect(await mine.evaluate(() => window.__rpgGhostsApi.plates())).toEqual([{ who: 'me', text: 'Подожди' }]);
    // Общий предел проверяем сразу, до скриншотов и опросов: на медленном процессоре они съедают те самые 2 с
    expect(await mine.evaluate(() => window.__rpgGhostsApi.emote(3))).toBe(false);
    expect(await mine.evaluate(() => window.__rpgGhostsApi.phrase(3))).toBe(false);
    const ownerGhost = await otherId(hers);
    await expect.poll(() => hers.evaluate(() => window.__rpgGhostsApi.plates()), { timeout: 6_000 }).toEqual([{ who: ownerGhost, text: 'Wait' }]);
    await page.screenshot({ path: `${SHOT}/phrase-own.png` });
    await apage.screenshot({ path: `${SHOT}/phrase-ghost.png` });
    // Плашка держится 4 с и уходит у обоих; кадры, чужие кривые номера — игру не ломают
    await expect.poll(() => mine.evaluate(() => window.__rpgGhostsApi.plates().length), { timeout: 7_000 }).toBe(0);
    await expect.poll(() => hers.evaluate(() => window.__rpgGhostsApi.plates().length), { timeout: 7_000 }).toBe(0);
    // Шар вытесняет плашку, а не ложится на неё: фраза, через 2 с шар — плашки нет
    expect(await mine.evaluate(() => window.__rpgGhostsApi.phrase(1))).toBe(true);
    await page.waitForTimeout(2200);
    expect(await mine.evaluate(() => window.__rpgGhostsApi.emote(5))).toBe(true);
    expect(await mine.evaluate(() => window.__rpgGhostsApi.plates())).toEqual([]);
    await expect.poll(() => hers.evaluate(() => window.__rpgGhostsApi.plates()), { timeout: 4_000 }).toEqual([]);
    // Идёт событие: кнопки неактивны, одна строка объясняет почему, нажатие ничего не шлёт
    await page.waitForTimeout(2200);
    await mine.evaluate(() => window.__stub.setEvent(true));
    await openNear(page, mine, 'p');
    await expect(frameOf.locator('#_near ._n_note')).toHaveText('Подождите конца сцены');
    await expect(frameOf.locator('#_near ._n_ph').first()).toHaveAttribute('aria-disabled', 'true');
    // Кнопка не отключена (aria-disabled, не disabled): нажатие есть, но ничего не шлёт
    await frameOf.locator('#_near ._n_ph').first().click({ force: true });
    await expect(frameOf.locator('#_near')).toBeVisible();
    expect(await mine.evaluate(() => window.__rpgGhostsApi.plates())).toEqual([]);
    await mine.evaluate(() => window.__stub.setEvent(false));
    await expect(frameOf.locator('#_near ._n_note')).toBeHidden();
    // Подделанные номера — отброшены, слой цел
    const page2 = page;
    await page2.evaluate(() => { const w = document.querySelector('.game-frame iframe').contentWindow; for (const p of [0, 11, '3', null, 1.5]) w.postMessage({ type: 'rpg:gh', what: 'emote', id: 'x', p }, '*'); });
    expect(await mine.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
    expect(await hers.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    await anna.close();
  }
});

test('призраки: «Люди» — на другой карте, рядом с шагами, на титуле; «Анна тоже в этой игре» один раз и не во время события; H и «выключено» убирают строку', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  try {
    await switchGhosts(page, true);
    await switchGhosts(apage, true);
    const mine = await play(page, { map: 16, x: 5, y: 6, me: 'владелец' });
    await expect.poll(() => mine.evaluate(() => !!window.__rpgGhosts.fp && !window.__rpgGhosts.joining), { timeout: 8_000 }).toBe(true);
    // Слушаем плашки слоя: идёт событие — Анна приходит, а плашки нет
    await mine.evaluate(() => { window.__notes = []; const o = window.__rpgNote; window.__rpgNote = (t, ms) => { window.__notes.push(t); return o(t, ms); }; window.__stub.setEvent(true); });
    const hers = await play(apage, { map: 17, x: 9, y: 6, me: 'Анна', sprite: 'Actor2' });
    await expect.poll(() => mine.evaluate(() => window.__rpgGhostsApi.roster().map((r) => [r.name, r.w])), { timeout: 10_000 }).toEqual([['Анна', 'm']]);
    await page.waitForTimeout(2000);
    expect(await mine.evaluate(() => window.__notes)).toEqual([]);
    await mine.evaluate(() => window.__stub.setEvent(false));
    await expect.poll(() => mine.evaluate(() => window.__notes), { timeout: 6_000 }).toEqual(['Анна тоже в этой игре']);
    await expect(page.frameLocator(FRAME).locator('#_game_note')).toContainText('Анна тоже в этой игре');
    await page.screenshot({ path: `${SHOT}/join-note.png` });

    // Вкладка «Люди»: другая карта — без места и статуса
    const frameOf = await openNear(page, mine, 'people');
    await expect(frameOf.locator('#_near ._n_row')).toHaveCount(1);
    await expect(frameOf.locator('#_near ._n_name')).toHaveText('Анна');
    await expect(frameOf.locator('#_near ._n_where')).toHaveText('на другой карте');
    await page.screenshot({ path: `${SHOT}/people-tab-other-map.png` });
    // Пришла на нашу карту, 4 клетки: «рядом, 4 шага»; расстояние обновляется само
    await hers.evaluate(() => window.__stub.transfer(16, 9, 6));
    await expect(frameOf.locator('#_near ._n_where')).toHaveText('рядом, 4 шага', { timeout: 6_000 });
    await mine.evaluate(() => { window.__stub.walk(1, 0); window.__stub.walk(1, 0); window.__stub.walk(1, 0); });
    await expect(frameOf.locator('#_near ._n_where')).toHaveText('рядом с вами', { timeout: 8_000 });
    await mine.evaluate(() => { for (let i = 0; i < 3; i++) window.__stub.walk(-1, 0); });
    await expect(frameOf.locator('#_near ._n_where')).toHaveText('рядом, 4 шага', { timeout: 8_000 });
    await page.screenshot({ path: `${SHOT}/people-tab.png` });
    // Титульный экран: «в меню или на титуле»
    await hers.evaluate(() => window.__stub.toTitle());
    await expect(frameOf.locator('#_near ._n_where')).toHaveText('в меню или на титуле', { timeout: 6_000 });
    await hers.evaluate(() => window.__stub.toMap());
    await expect(frameOf.locator('#_near ._n_where')).toHaveText('рядом, 4 шага', { timeout: 8_000 });
    // Плашка про Анну не повторилась: ни при уходе на другую карту, ни при возвращении
    expect(await mine.evaluate(() => window.__notes)).toEqual(['Анна тоже в этой игре']);
    // «Скрыть» (H) у Анны — строки нет; вернулась — есть. Панель на телефоне и ⚙ при H у самого владельца тоже убираются
    await hers.evaluate(() => window.__rpgPanic.set(true));
    await expect(frameOf.locator('#_near ._n_row')).toHaveCount(0, { timeout: 6_000 });
    await expect(frameOf.locator('#_near ._n_empty')).toHaveText('Сейчас в этой игре никого');
    await hers.evaluate(() => window.__rpgPanic.set(false));
    await expect(frameOf.locator('#_near ._n_row')).toHaveCount(1, { timeout: 8_000 });
    // Анна выключила призраков — строки нет
    await apage.evaluate(() => { localStorage.setItem('rpg_ghosts', 'off'); window.dispatchEvent(new Event('rpg-ghosts')); });
    await expect(frameOf.locator('#_near ._n_row')).toHaveCount(0, { timeout: 6_000 });
    // Своя игра скрыта (H): панель закрывается и кнопки нет
    await mine.evaluate(() => window.__rpgPanic.set(true));
    await expect(frameOf.locator('#_near')).toBeHidden({ timeout: 4_000 });
    await mine.evaluate(() => window.__rpgPanic.set(false));
    expect(await mine.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    await anna.close();
  }
});

test('призраки: значки занятости — меню 4, бой 2, «нет на месте» 5 через две минуты; значок рядом с ником и слово в списке «Люди»', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  try {
    await switchGhosts(page, true);
    await switchGhosts(apage, true);
    const mine = await play(page, { map: 18, x: 5, y: 6, me: 'владелец' });
    const hers = await play(apage, { map: 18, x: 8, y: 6, me: 'Анна', sprite: 'Actor2' });
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 8_000 }).toBe(1);
    const state = () => mine.evaluate(() => [...window.__rpgGhostsApi.peers.values()][0].a);
    expect(await state()).toBe(0);
    const plain = (await ghosts(mine))[0].labelW;
    // Меню (Scene_MenuBase): код 4, подпись шире на значок 20 px, призрак бледнее
    await hers.evaluate(() => window.__stub.toMenu());
    await expect.poll(state, { timeout: 4_000 }).toBe(4);
    await expect.poll(async () => (await ghosts(mine))[0].labelW, { timeout: 4_000 }).toBe(plain + 20);
    const frameOf = await openNear(page, mine, 'people');
    await expect(frameOf.locator('#_near ._n_where')).toHaveText('рядом, 3 шага, в меню', { timeout: 6_000 });
    await expect(frameOf.locator('#_near ._n_ic svg')).toHaveAttribute('aria-label', 'в меню');
    await page.screenshot({ path: `${SHOT}/status-icons.png` });
    await hers.evaluate(() => window.__stub.toBattle());
    await expect.poll(state, { timeout: 4_000 }).toBe(2);
    await expect(frameOf.locator('#_near ._n_where')).toHaveText('рядом, 3 шага, в бою', { timeout: 6_000 });
    await hers.evaluate(() => window.__stub.toMap());
    await expect.poll(state, { timeout: 4_000 }).toBe(0);
    await expect.poll(async () => (await ghosts(mine))[0].labelW, { timeout: 4_000 }).toBe(plain);
    // Сцена на карте — 3
    await hers.evaluate(() => window.__stub.setEvent(true));
    await expect.poll(state, { timeout: 4_000 }).toBe(3);
    await hers.evaluate(() => window.__stub.setEvent(false));
    await expect.poll(state, { timeout: 4_000 }).toBe(0);
    // Три минуты без нажатий: «нет на месте», даже когда человек в меню; нажал — снова свободен
    await hers.evaluate(() => { window.__rpgActiveAt = Date.now() - 3 * 60e3; });
    await expect.poll(state, { timeout: 4_000 }).toBe(5);
    await expect(frameOf.locator('#_near ._n_where')).toHaveText('рядом, 3 шага, нет на месте', { timeout: 6_000 });
    await hers.evaluate(() => window.__stub.toMenu());
    await page.waitForTimeout(1200);
    expect(await state()).toBe(5);
    await hers.evaluate(() => { window.__rpgActiveAt = Date.now(); window.__stub.toMap(); });
    await expect.poll(state, { timeout: 4_000 }).toBe(0);
    expect(await mine.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
    expect(await hers.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    await anna.close();
  }
});

test('призраки: «Заблокировать» в списке «Люди» — подтверждение с отменой; после согласия строка и призраки пропадают с обеих сторон', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  let annaId = null;
  try {
    await switchGhosts(page, true);
    await switchGhosts(apage, true);
    annaId = await personId(page, 'Анна');
    const mine = await play(page, { map: 19, x: 5, y: 6, me: 'владелец' });
    const hers = await play(apage, { map: 19, x: 8, y: 6, me: 'Анна', sprite: 'Actor2' });
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 8_000 }).toBe(1);
    await expect.poll(async () => (await ghosts(hers)).length, { timeout: 8_000 }).toBe(1);
    const frameOf = await openNear(page, mine, 'people');
    // В покое — «⋯» с понятным именем для диктора; Анна в трёх шагах — в раскрытой строке есть и «Передать предмет»
    await expect(frameOf.locator('#_near ._n_blk')).toHaveAttribute('aria-label', 'Заблокировать, Анна');
    await frameOf.locator('#_near ._n_blk').click();
    await expect(frameOf.locator('#_near ._n_row ._n_give')).toHaveText('Передать предмет');
    await expect(frameOf.locator('#_near ._n_ask')).toContainText(/Вы и .+ перестанете видеть друг друга/);
    await expect(frameOf.locator('#_near ._n_ask')).toContainText('Для других');
    await page.screenshot({ path: `${SHOT}/block-confirm.png` });
    // Отмена — ничего не случилось
    await frameOf.locator('#_near ._n_bar button', { hasText: 'Отмена' }).click();
    await expect(frameOf.locator('#_near ._n_blk')).toBeVisible();
    expect((await ghosts(mine)).length).toBe(1);
    await frameOf.locator('#_near ._n_blk').click();
    await frameOf.locator('#_near ._n_bar button', { hasText: 'Заблокировать' }).click();
    await expect(frameOf.locator('#_near ._n_row')).toHaveCount(0, { timeout: 6_000 });
    await expect.poll(async () => (await ghosts(mine)).length, { timeout: 6_000 }).toBe(0);
    await expect.poll(async () => (await ghosts(hers)).length, { timeout: 6_000 }).toBe(0);
    expect(await mine.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    // Блок хранится у аккаунта: снимаем, иначе следующие проверки Анну не увидят
    if (annaId) await page.request.delete(`/api/account/blocks/${annaId}`).catch(() => {});
    await anna.close();
  }
});

// ---- Окна слоя поверх игры: нажатие мимо, «назад», просьба рядом с запиской и панелью сбоку ----
// Соседей показываем сообщениями рамки, как их шлёт библиотека: второй человек для этого не нужен
const ANNA = { id: 'p1', name: 'Анна', x: 7, y: 6, d: 4, m: 0, a: 0, c: 'Actor2', i: 0 };
async function withAnna(page, opts) {
  const frame = await play(page, { me: 'владелец', x: 5, y: 6, ...opts });
  await expect.poll(() => frame.evaluate(() => !!window.__rpgGhosts && !!window.__rpgGhosts.fp && !window.__rpgGhosts.joining && window.__rpgGhostsApi.nearAvail()), { timeout: 10_000 }).toBe(true);
  const say = (m) => page.evaluate((msg) => document.querySelector('.game-frame iframe').contentWindow.postMessage({ type: 'rpg:gh', ...msg }, '*'), m);
  // Сервер мог в ту же секунду прислать свой, пустой список (вход в комнату) — повторяем, пока Анна не встанет на карту
  const come = () => expect.poll(async () => { await say({ what: 'peers', list: [ANNA] }); await say({ what: 'roster', l: [['k1', 'Анна', 'h', 'p1']] }); return (await ghosts(frame)).length; }).toBe(1);
  // Что дошло до игры: движок слушает document и холст
  const hits = async () => frame.evaluate(() => {
    if (!window.__hits) { window.__hits = []; for (const t of ['pointerdown', 'mousedown', 'touchstart', 'click']) document.addEventListener(t, (e) => { if (e.target.id === 'stub-map') window.__hits.push(t); }); }
    return window.__hits.splice(0);
  });
  return { frame, say, come, hits, ui: page.frameLocator(FRAME) };
}
// Просьба Анны: на экране видна, кнопка под пальцем — она сама, а не то, что легло сверху
const askShown = (frame) => frame.evaluate(() => {
  const b = document.querySelector('#_trade_card ._t_btn');
  if (!b || getComputedStyle(b).visibility !== 'visible') return 'не видно';
  const r = b.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return t === b ? 'видна' : `закрыта: ${t && (t.closest('[id]') || t).id}`;
});

test('«Рядом» на компьютере: нажатие мимо и крестик закрывают панель, нажатие мимо до игры не доходит; «назад» снимает панель и окно передачи, а игра остаётся', async ({ page }) => {
  test.setTimeout(90_000);
  await switchGhosts(page, true);
  const { frame, come, hits, ui } = await withAnna(page, { map: 51 });
  await come();
  await openNear(page, frame, 'people');
  await hits();
  await page.mouse.click(200, 560);
  await expect(ui.locator('#_near')).toBeHidden();
  expect(await hits()).toEqual([]);
  // Следующее нажатие — снова игре
  await page.waitForTimeout(500);
  await page.mouse.click(200, 560);
  expect(await hits()).toContain('mousedown');
  await openNear(page, frame, 'people');
  await ui.locator('#_near ._mk_x').click();
  await expect(ui.locator('#_near')).toBeHidden();

  await openNear(page, frame, 'give');
  await page.goBack();
  await expect(ui.locator('#_near')).toBeHidden();
  await expect(page.locator('.game-frame')).toHaveCount(1);
  await openNear(page, frame, 'give');
  await ui.locator('#_near ._n_go').click();
  await expect(ui.locator('#_trade')).toBeVisible();
  await page.goBack();
  await expect(ui.locator('#_trade')).toHaveCount(0);
  await expect(page.locator('.game-frame')).toHaveCount(1);

  // «Играть вместе» рамки стоит в том же углу: под «Рядом» она — круг слева от окошка, крестик свободен; закрыли «Рядом» — снова открыта
  const room = page.locator('.tg-panel');
  await ui.locator('#_sys_btn').click();
  await ui.locator('#_sys_together').click();
  await expect(room.locator('.tg-code')).toBeVisible({ timeout: 10_000 });
  await openNear(page, frame, 'people');
  await expect(room).toHaveCount(0);
  const [near, badge] = [await ui.locator('#_near').boundingBox(), await page.locator('.tg-badge').boundingBox()];
  expect(badge.x + badge.width).toBeLessThanOrEqual(near.x);
  await ui.locator('#_near ._mk_x').click();
  await expect(ui.locator('#_near')).toBeHidden();
  await expect(room).toBeVisible();
  expect(await frame.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
});

test('«Рядом» на телефоне стоя берёт место под картинкой, лёжа лежит поверх; касание мимо закрывает и до игры не доходит, двумя пальцами — «скрыть»; имена не мельче 11 px', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  await switchGhosts(page, true);
  const phone = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() });
  try {
    const ph = await phone.newPage();
    const { frame, come, hits, ui } = await withAnna(ph, { map: 52 });
    // «Касания по игре» включены: тогда касания холста идут движку, и видно, дошло ли лишнее
    await frame.evaluate(() => { if (!window.__rpgTouchEnabled) window.__toggleRpgTouchMode(); });
    await come();
    const place = () => frame.evaluate(() => { const c = document.documentElement; return { sheet: c.classList.contains('_rpg_psheet'), strip: c.classList.contains('_rpg_pstrip'), h: parseFloat(c.style.getPropertyValue('--rpg-ph')) || 0, near: Math.round(document.getElementById('_near').getBoundingClientRect().height) }; });
    await ui.locator('#_near_btn').tap();
    await expect(ui.locator('#_near')).toBeVisible();
    const low = await place();
    expect(low.sheet).toBe(true);
    expect(Math.abs(low.h - low.near)).toBeLessThanOrEqual(1);
    await ui.locator('#_near ._n_tab[data-tab="p"]').tap();
    const high = await place();
    expect(high.near).toBeGreaterThan(low.near);
    expect(Math.abs(high.h - high.near)).toBeLessThanOrEqual(1);
    await hits();
    await ph.touchscreen.tap(200, 260);
    await expect(ui.locator('#_near')).toBeHidden();
    expect((await place()).sheet).toBe(false);
    await ph.waitForTimeout(500);
    expect(await hits()).toEqual([]);

    // Два пальца при открытой панели — всё та же «скрыть»
    await ui.locator('#_near_btn').tap();
    await expect(ui.locator('#_near')).toBeVisible();
    const cdp = await phone.newCDPSession(ph);
    const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    await send('touchStart', [[150, 260]]); await send('touchStart', [[150, 260], [230, 260]]); await send('touchEnd', [[230, 260]]); await send('touchEnd', []);
    await expect.poll(() => frame.evaluate(() => window.__rpgPanic.isOn())).toBe(true);
    await frame.evaluate(() => window.__rpgPanic.set(false));
    // Вернулись — слой входит в комнату заново; пока входит, «Рядом» закрыта
    await ph.waitForTimeout(1000);
    await expect.poll(() => frame.evaluate(() => window.__rpgGhostsApi.nearAvail())).toBe(true);

    // Имя над призраком: кегль в точках игры вырос настолько, чтобы на экране было не меньше 11 px
    const seen = () => frame.evaluate(() => { const c = document.getElementById('stub-map'); return Math.round(window.__stub.ghosts()[0].labelSize * c.getBoundingClientRect().width / c.width); });
    await come();
    await expect.poll(seen).toBeGreaterThanOrEqual(11);

    // Лёжа — прежняя низкая полоса поверх: игра под ней не двигается
    await ph.setViewportSize({ width: 844, height: 390 });
    await expect.poll(() => frame.evaluate(() => innerHeight)).toBe(390);
    await ui.locator('#_near_btn').tap();
    await expect(ui.locator('#_near')).toBeVisible();
    expect(await place()).toMatchObject({ sheet: false, strip: false, h: 0 });
    await ph.goBack();
    await expect(ui.locator('#_near')).toBeHidden();
    await expect(ph.locator('.game-frame')).toHaveCount(1);
    expect(await frame.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    await phone.close();
  }
});

test('«Рядом» на телефоне лёжа: шары — низкой полосой поверх игры, «Люди», «Передать», «Записка» — полосой справа, картинка рядом; вкладка и записка не теряются, поворот и любое закрытие возвращают картинку; просьба нажимается, не закрывая полосу', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  await switchGhosts(page, true);
  const phone = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() });
  try {
    const ph = await phone.newPage();
    const { frame, say, come, hits, ui } = await withAnna(ph, { map: 54 });
    await frame.evaluate(() => { if (!window.__rpgTouchEnabled) window.__toggleRpgTouchMode(); });
    await come();
    const look = () => frame.evaluate(() => {
      const box = (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
      const html = document.documentElement, n = document.getElementById('_near'), t = n && n.querySelector('[aria-selected="true"]');
      return { game: box(document.getElementById('stub-map')), near: n && box(n), side: html.classList.contains('_rpg_pstrip'), sheet: html.classList.contains('_rpg_psheet'), h: Math.round(parseFloat(html.style.getPropertyValue('--rpg-ph')) || 0), tab: t && t.dataset.tab, note: (document.querySelector('#_near ._n_pv') || {}).textContent };
    });
    const tab = (id) => ui.locator(`#_near ._n_tab[data-tab="${id}"]`).tap();
    const reopen = async (id) => { await ui.locator('#_near_btn').tap(); await tab(id); };
    const home = (await look()).game;

    // Шары — снизу, картинка не двигается; «Люди» — справа, картинка рядом, а не под полосой
    await reopen('b');
    const low = await look();
    expect(low).toMatchObject({ side: false, game: home, near: { x: 0, w: 844 } });
    expect(low.near.y + low.near.h).toBe(390);
    await tab('people');
    const side = await look();
    expect(side).toMatchObject({ side: true, near: { x: 524, y: 0, w: 320, h: 390 } });
    expect(side.game.x + side.game.w).toBeLessThanOrEqual(524);
    // Туда-обратно подряд: место у игры то же, что у выбранной вкладки
    for (const id of ['b', 'people', 'b', 'people', 'b']) await tab(id);
    expect(await look()).toMatchObject({ tab: 'b', side: false, game: home });
    // Двойное касание вкладки: окно от первого уехало вправо, второе пришлось на картинку — панель остаётся, до игры не дошло
    const at = await ui.locator('#_near ._n_tab[data-tab="people"]').boundingBox();
    const poke = () => ph.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    await hits();
    await Promise.all([poke(), poke()]);
    await ph.waitForTimeout(500);
    expect(await look()).toMatchObject({ tab: 'people', side: true });
    expect(await hits()).toEqual([]);
    // Записка набрана — и цела после шаров и поворота; стоя место берёт шторка, её настоящей высоты
    await tab('note');
    await ui.locator('#_near ._n_chip', { hasText: /^Осторожно$/ }).tap();
    await tab('b');
    await tab('note');
    expect(await look()).toMatchObject({ side: true, note: 'Осторожно: …' });
    await tab('give');
    await ph.setViewportSize({ width: 390, height: 780 });
    await expect.poll(async () => { const l = await look(); return [l.sheet, l.side, l.tab, Math.abs(l.h - l.near.h) <= 1, l.near.w]; }).toEqual([true, false, 'give', true, 390]);
    await tab('note');
    expect((await look()).note).toBe('Осторожно: …');
    await ph.setViewportSize({ width: 844, height: 390 });
    await expect.poll(async () => { const l = await look(); return [l.side, l.sheet, l.tab, l.near.x, l.note]; }).toEqual([true, false, 'note', 524, 'Осторожно: …']);

    // Крестик, «назад», Esc, касание мимо — картинка на месте, до игры не дошло
    const ways = [() => ui.locator('#_near ._mk_x').tap(), () => ph.goBack(), () => ph.keyboard.press('Escape'), () => ph.touchscreen.tap(200, 200)];
    for (const [i, go] of ways.entries()) {
      if (i) await reopen('people');
      expect((await look()).side).toBe(true);
      await hits();
      await go();
      await expect(ui.locator('#_near')).toBeHidden();
      expect(await look()).toMatchObject({ side: false, game: home });
      await ph.waitForTimeout(500);
      expect(await hits()).toEqual([]);
    }
    await expect(ph.locator('.game-frame')).toHaveCount(1);

    // Просьба посередине картинки, пока открыта полоса: касание — кнопке. Закройся полоса, картинка увезла бы кнопку из-под пальца
    await reopen('people');
    await say({ what: 'offered', offerId: 'o1', name: 'Анна', k: 'i', id: 1, n: 1 });
    await expect(ui.locator('#_trade_card')).toContainText('Анна предлагает: Зелье');
    expect(await askShown(frame)).toBe('видна');
    await ui.locator('#_trade_card ._t_btn', { hasText: 'Не нужно' }).tap();
    await expect(ui.locator('#_trade_card')).toHaveCount(0);
    expect(await look()).toMatchObject({ side: true, tab: 'people' });
    // Один палец на списке, второй задел картинку: движку это «отмена», и открылось бы меню игры
    const cdp = await phone.newCDPSession(ph), send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const [list, game] = [{ x: 684, y: 250, id: 1 }, { x: 250, y: 200, id: 2 }];
    await hits();
    await send('touchStart', [list]);
    // Первый палец уже лежит: два разом — это «Скрыть»
    await ph.waitForTimeout(250);
    await send('touchStart', [list, game]); await send('touchEnd', [game]); await send('touchEnd', []);
    expect(await hits()).not.toContain('touchstart');
    expect(await look()).toMatchObject({ side: true, tab: 'people' });
    // Крестик — круглый 44, в 12 от края, как у остальных панелей; у окна передачи тот же
    const cross = (q) => frame.evaluate((sel) => { const p = document.querySelector(sel).getBoundingClientRect(), x = document.querySelector(`${sel} ._mk_x`), r = x.getBoundingClientRect(); return [r.width, r.height, Math.round(p.right - r.right), getComputedStyle(x).borderTopLeftRadius]; }, q);
    expect(await cross('#_near')).toEqual([44, 44, 12, '50%']);
    await tab('give');
    await ui.locator('#_near ._n_go').tap();
    await expect(ui.locator('#_trade')).toBeVisible();
    expect(await cross('#_trade ._t_panel')).toEqual([44, 44, 13, '50%']);
    expect(await look()).toMatchObject({ side: false, game: home });
    expect(await frame.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    await phone.close();
  }
});

test('просьба о передаче: чужая записка и «тоже в этой игре» на «Взять» не ложатся; видна и при открытой сбоку панели', async ({ page }) => {
  test.setTimeout(90_000);
  await switchGhosts(page, true);
  // Записка на клетке героя: карточка с «Помогло» в том же столбике
  await page.route(/\/notes\/[^/]+\/[^/?]+\?fp=/, (route) => route.fulfill({ json: { notes: [{ id: 'n1', x: 5, y: 6, t: 2, w: 6, n: 3, me: false, mine: false, by: '' }] } }));
  const { frame, say, come, ui } = await withAnna(page, { map: 53 });
  await expect(ui.locator('#_map_note')).toBeVisible({ timeout: 10_000 });
  await say({ what: 'offered', offerId: 'o1', name: 'Анна', k: 'i', id: 1, n: 1 });
  await expect(ui.locator('#_trade_card')).toContainText('Анна предлагает: Зелье');
  await come();
  await page.waitForTimeout(1200);
  expect(await askShown(frame)).toBe('видна');
  await expect(ui.locator('#_map_note')).toBeHidden();
  await expect(ui.locator('#_game_note', { hasText: 'тоже в этой игре' })).toBeHidden();
  // Полоса сбоку (читы, «Подсказки», «Кто есть кто») прячет меню ⚙ — просьба остаётся на экране, посередине того, что осталось игре
  await frame.evaluate(() => window.__rpgPanel.open({ owner: 'проверка' }));
  await expect(ui.locator('#_sys_btn')).toBeHidden();
  expect(await askShown(frame)).toBe('видна');
  await frame.evaluate(() => window.__rpgPanel.close());
  // Ответили — записка вернулась на место, под итог
  await ui.locator('#_trade_card ._t_btn', { hasText: 'Не нужно' }).click();
  await expect(ui.locator('#_trade_card')).toHaveCount(0);
  await expect(ui.locator('#_map_note')).toBeVisible();
  expect(await frame.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
});

// ---- Записки на карте: вкладка «Записка» в «Рядом», знак на клетке в четырёх клетках, карточка рядом, «Помогло», «Без спойлеров», H ----
// Записки идут на настоящий сервер игр (/notes/<ключ>/<игра>): Анна оставляет, владелец заходит потом и читает
async function leaveNote(frameOf, apage, hers, what, word) {
  await openNear(apage, hers, 'note');
  await frameOf.locator('#_near ._n_chips ._n_chip', { hasText: new RegExp(`^${what}$`) }).click();
  await frameOf.locator('#_near ._n_chips ._n_chip', { hasText: new RegExp(`^${word}$`) }).click();
  await expect(frameOf.locator('#_near ._n_pv')).toHaveText(`${what}: ${word}`);
  await frameOf.locator('#_near ._n_nrow ._t_btn').click();
  await expect(frameOf.locator('#_map_note')).toContainText('Записка оставлена');
}

test('записки: оставить с вкладки «Записка»; знак виден в четырёх клетках, карточка — рядом; «Помогло»; H, событие и «Без спойлеров» прячут; автор видит счёт и убирает', async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const anna = await person(page, browser, baseURL, 'Анна');
  const apage = await anna.newPage();
  try {
    await switchGhosts(page, true);
    await switchGhosts(apage, true);
    // Записки прошлых прогонов не мешают: предел три на карту
    await page.request.delete('/api/map-notes/mine');
    await apage.request.delete('/api/map-notes/mine');
    const hers = await play(apage, { map: 41, x: 9, y: 6, me: 'Анна', sprite: 'Actor2' });
    const af = apage.frameLocator(FRAME);
    await openNear(apage, hers, 'note');
    // Шаблон «Впереди» просит слово: пока его нет, кнопка не нажимается
    await expect(af.locator('#_near ._n_nrow ._t_btn')).toBeDisabled();
    await expect(af.locator('#_near ._n_toggle')).toHaveAttribute('aria-checked', 'false');
    await expect(af.locator('#_near ._n_sub')).toHaveText('Без имени другие увидят «кто-то»');
    await apage.screenshot({ path: `${SHOT}/note-tab.png` });
    await leaveNote(af, apage, hers, 'Осторожно', 'ловушка');
    await expect.poll(() => hers.evaluate(() => window.__stub.signs())).toEqual([{ x: 9, y: 6, visible: true }]);
    // Через две с половиной секунды итог уступает место карточке своей записки: «Ваша записка» и «Убрать»
    await expect(af.locator('#_map_note')).toContainText('Ваша записка', { timeout: 6_000 });
    await expect(af.locator('#_map_note button')).toHaveText('Убрать');
    // Вторая — со словом-спойлером, дальше по карте
    await hers.evaluate(() => window.__stub.transfer(41, 12, 6));
    await leaveNote(af, apage, hers, 'Впереди', 'сцена');
    await hers.evaluate(() => window.__stub.transfer(41, 9, 6));

    // Владелец заходит позже и читает; его игра без «Без спойлеров»: видны обе записки, но показан только знак в четырёх клетках
    const mine = await play(page, { map: 41, x: 5, y: 6, me: 'владелец' });
    const mf = page.frameLocator(FRAME);
    await expect.poll(() => mine.evaluate(() => window.__stub.signs().length), { timeout: 10_000 }).toBe(2);
    await expect.poll(() => mine.evaluate(() => window.__stub.signs().map((s) => `${s.x},${s.y},${s.visible}`).sort()), { timeout: 4_000 }).toEqual(['12,6,false', '9,6,true']);
    await mine.evaluate(() => window.__stub.transfer(41, 4, 6));
    await expect.poll(() => mine.evaluate(() => window.__stub.signs().filter((s) => s.visible).length), { timeout: 4_000 }).toBe(0);
    await mine.evaluate(() => window.__stub.transfer(41, 7, 6));
    await expect.poll(() => mine.evaluate(() => window.__stub.signs().filter((s) => s.visible).length), { timeout: 4_000 }).toBe(1);
    await page.waitForTimeout(500);
    await expect(mf.locator('#_map_note')).toBeHidden();
    // Рядом — карточка: записка, автор без подписи, «Помогло»
    await mine.evaluate(() => window.__stub.transfer(41, 8, 6));
    await expect(mf.locator('#_map_note')).toContainText('Осторожно: ловушка');
    await expect(mf.locator('#_map_note')).toContainText('кто-то');
    await page.screenshot({ path: `${SHOT}/note-card.png` });
    await mf.locator('#_map_note button', { hasText: 'Помогло' }).click();
    await expect(mf.locator('#_map_note')).toContainText('помогло: 1');
    await expect(mf.locator('#_map_note button')).toHaveText('Отмечено');
    await expect(mf.locator('#_map_note button')).toBeDisabled();
    // Идёт событие: ни знаков, ни карточки; кончилось — вернулись
    await mine.evaluate(() => window.__stub.setEvent(true));
    await expect(mf.locator('#_map_note')).toBeHidden();
    await expect.poll(() => mine.evaluate(() => window.__stub.signs().filter((s) => s.visible).length)).toBe(0);
    await mine.evaluate(() => window.__stub.setEvent(false));
    await expect(mf.locator('#_map_note')).toBeVisible();
    // «Скрыть» (H): знаки сняты и карточки нет, вкладка недоступна
    await mine.evaluate(() => window.__rpgPanic.set(true));
    await expect(mf.locator('#_map_note')).toBeHidden();
    await expect.poll(() => mine.evaluate(() => window.__stub.signs().length)).toBe(0);
    expect(await mine.evaluate(() => window.__rpgGhostsApi.notesAvail())).toBe(false);
    await mine.evaluate(() => window.__rpgPanic.set(false));
    await expect(mf.locator('#_map_note')).toBeVisible();
    expect(await mine.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);

    // «Без спойлеров»: записка со словом «сцена» не рисуется (адрес игры с nospoil=1)
    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    const quiet = await play(page, { map: 41, x: 5, y: 6, me: 'владелец' });
    expect(await quiet.evaluate(() => location.search)).toContain('nospoil=1');
    await expect.poll(() => quiet.evaluate(() => window.__stub.signs().map((s) => `${s.x},${s.y}`)), { timeout: 10_000 }).toEqual(['9,6']);
    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '0'));

    // Анна снова в игре: у своей записки счёт «помогло: 1», и «Убрать» её убирает
    const again = await play(apage, { map: 41, x: 9, y: 6, me: 'Анна', sprite: 'Actor2' });
    await expect(af.locator('#_map_note')).toContainText('Ваша записка', { timeout: 10_000 });
    await expect(af.locator('#_map_note')).toContainText('помогло: 1');
    await af.locator('#_map_note button', { hasText: 'Убрать' }).click();
    await expect(af.locator('#_map_note')).toContainText('Записка убрана');
    await expect.poll(() => again.evaluate(() => window.__stub.signs().length)).toBe(0);
    expect(await again.evaluate(() => [window.__stubError || '', window.__rpgGhosts.broken, window.__rpgGhosts.errors])).toEqual(['', false, 0]);
  } finally {
    await page.request.delete('/api/map-notes/mine').catch(() => {});
    await apage.request.delete('/api/map-notes/mine').catch(() => {});
    await anna.close();
  }
});
