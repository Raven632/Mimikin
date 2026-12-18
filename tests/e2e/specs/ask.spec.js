import { test, expect, openLibrary, openGame, openTab } from '../fixtures.js';
import { mockScene } from '../scene.js';

// «Спросить игру» (api/src/services/ask.js, AskGame, rpg-fixes ⚙ «Подсказки»): в начале «Подсказок» — вопрос своими словами, короткий
// ответ по тексту игры с источниками номерами (место, событие) и «Открыть сцену» у сцены галереи; цена — рядом. Не нашлось в
// увиденном — так и сказано, и сколько есть дальше по игре, с кнопкой «Показать со спойлерами». Нейросети нет —
// «Поиск по игре». «Что делать дальше?» — кнопкой с ценой: 1–3 предложения о следующем шаге; в самой игре — по живой игре (карта,
// переключатели, отряд). Нейросети и данных игры в демо нет — ответы сервера подставляем (снимки — только вид, данные выдуманы)
const KEY = 'events/00001/Night scene';
const ANSWER = {
  found: true, answer: 'Ключ от подвала лежит в колодце — так говорит Старик в Деревне.', usd: 0.0009,
  sources: [
    { n: 1, kind: 'event', place: 'Деревня', event: 'Старик', text: 'Старик: Ключ от подвала лежит в колодце.' },
    { n: 3, kind: 'scene', title: 'Ночь в таверне', place: 'Таверна', scene: { key: KEY, n: 0, stop: 1 }, text: 'Лира: Ключ? Спроси у Старика.' },
  ],
};
const NONE = { found: false, answer: '', sources: [], more: { game: 3 }, usd: 0.0004 };
const NEXT = {
  found: true, answer: 'Поговорите со Стражником у ворот — он рядом с вами и ещё не договорил.', usd: 0.0007,
  sources: [
    { n: 1, kind: 'near', place: 'Деревня', text: 'Стражник, Старик' },
    { n: 4, kind: 'ahead', place: 'Деревня', text: '', spoiler: true },
  ],
};

// Человек для вкладки «Кто есть кто» (в демо-игре людей нет): без лица и сцен — только имя
const LIRA = { id: 'a1', name: 'Лира', src: 'Lira', group: 'main', lead: 1, cast: ['Lira'], role: '', manner: '', face: null, pic: null, scenes: 0, found: 0, met: true,
  party: false, profile: '', start: [], full: [], refs: [], edited: [], gender: 'f', nameFrom: '', strip: [] };

// Игра начата в Mimikin — так говорит ответ людей игры (started). В демо-библиотеке «Пути» нет, игры не начаты: «Кто есть кто» и
// галерею общий выбор «Без спойлеров» у них не закрывает («Подсказки» закрывает в любой игре)
const startedGame = (page) => page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, async (route) => {
  const res = await route.fetch();
  return route.fulfill({ response: res, json: { ...(await res.json()), started: true } });
});

async function mockAsk(page, { price = { allowed: true, usd: [0.0012, 0.0024], peak: false, owner: true, next: [0.0014, 0.0028] }, reply } = {}) {
  const posts = [];
  await page.route(/\/api\/ask\/Starfall_Inn\/price$/, (route) => route.fulfill({ json: price }));
  await page.route(/\/api\/ask\/Starfall_Inn$/, (route) => {
    const body = route.request().postDataJSON();
    posts.push(body);
    return route.fulfill({ json: reply(body, posts.length) });
  });
  return posts;
}

test.describe('спросить игру', () => {
  test('один «Без спойлеров» на игру — в ряду вкладок; «Подсказки» общий выбор закрывает и в не начатой игре, «Кто есть кто» — только в начатой', async ({ page }) => {
    const posts = await mockAsk(page, { reply: () => NONE });
    await page.addInitScript(() => { try { localStorage.removeItem('rpg_scenes_nospoil'); } catch { /* без хранилища */ } });
    // Игра начата в Mimikin (ответ людей игры): общий выбор по умолчанию включён — вопрос уходит без спойлеров. Один человек — чтобы
    // была вкладка «Кто есть кто» (в демо-игре людей нет)
    let started = true;
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, async (route) => {
      const res = await route.fetch();
      return route.fulfill({ response: res, json: { ...(await res.json()), started, people: [LIRA] } });
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Подсказки');
    const ask = page.locator('.ask');
    const sw = page.locator('.modal-tabs-bar .tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' });
    await expect(sw).toBeChecked();
    // Переключатель один: во вкладке своего нет
    await expect(page.locator('#modal-tab-panel').getByRole('switch', { name: 'Без спойлеров' })).toHaveCount(0);
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('Где ключ от подвала?');
    await ask.getByRole('button', { name: 'Спросить' }).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].spoilers).toBe(false);
    // Человек выключил сам — «Без спойлеров» снят только с этой игры (ключ игры «0», общий выбор не тронут), и вопрос уходит со спойлерами
    await sw.uncheck();
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('Кто такая Мира?');
    await ask.getByRole('textbox', { name: 'Спросить игру' }).press('Enter');
    await expect.poll(() => posts.length).toBe(2);
    expect(posts[1].spoilers).toBe(true);
    expect(await page.evaluate(() => [localStorage.getItem('rpg_scenes_nospoil'), localStorage.getItem('rpg_scenes_nospoil_game:Starfall_Inn')])).toEqual([null, '0']);
    // Тот же переключатель — и на «Кто есть кто»: там он тоже выключен
    await openTab(page, 'Кто есть кто');
    await expect(page.locator('.modal-tabs-bar .tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' })).not.toBeChecked();
    // На «Обзоре» его нет: прятать там нечего, кроме «Из игры», а они слушаются того же выбора
    await openTab(page, 'Обзор');
    await expect(page.locator('.tabs-nospoil')).toHaveCount(0);

    // Не начатая в Mimikin игра: платный ответ всё равно без спойлеров — о такой игре и спрашивают, ради неё замок и включают
    started = false;
    await page.evaluate(() => localStorage.removeItem('rpg_scenes_nospoil_game:Starfall_Inn'));
    await page.keyboard.press('Escape');
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Подсказки');
    await expect(sw).toBeChecked();
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('Где ключ?');
    await ask.getByRole('textbox', { name: 'Спросить игру' }).press('Enter');
    await expect.poll(() => posts.length).toBe(3);
    expect(posts[2].spoilers).toBe(false);
    // «Кто есть кто» не начатую игру общий выбор не закрывает (правило галереи): смотрят, кто в ней есть
    await openTab(page, 'Кто есть кто');
    await expect(sw).not.toBeChecked();
    // Включили там руками — замок игры (ключ «1»), закрыты обе вкладки
    await sw.check();
    expect(await page.evaluate(() => localStorage.getItem('rpg_scenes_nospoil_game:Starfall_Inn'))).toBe('1');
    await openTab(page, 'Подсказки');
    await expect(sw).toBeChecked();
    // Выключили на «Подсказках» — открыта только эта игра (ключ «0»), вопрос со спойлерами
    await sw.uncheck();
    expect(await page.evaluate(() => localStorage.getItem('rpg_scenes_nospoil_game:Starfall_Inn'))).toBe('0');
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('Где дверь?');
    await ask.getByRole('textbox', { name: 'Спросить игру' }).press('Enter');
    await expect.poll(() => posts.length).toBe(4);
    expect(posts[3].spoilers).toBe(true);
  });

  test('замок этой игры, включённый руками («Кто есть кто», галерея), закрывает и «Подсказки»: общий выбор выключен, а переключатель «вкл» и вопрос без спойлеров; выключили — замок игры заменён на «открыта только эта игра»', async ({ page }) => {
    const posts = await mockAsk(page, { reply: () => NONE });
    await page.addInitScript(() => { try { localStorage.setItem('rpg_scenes_nospoil', '0'); localStorage.setItem('rpg_scenes_nospoil_game:Starfall_Inn', '1'); } catch { /* без хранилища */ } });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Подсказки');
    const ask = page.locator('.ask');
    const sw = page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' });
    await expect(sw).toBeChecked();
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('Где ключ от подвала?');
    await ask.getByRole('button', { name: 'Спросить' }).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].spoilers).toBe(false);
    await sw.uncheck();
    await expect(sw).not.toBeChecked();
    expect(await page.evaluate(() => [localStorage.getItem('rpg_scenes_nospoil'), localStorage.getItem('rpg_scenes_nospoil_game:Starfall_Inn')])).toEqual(['0', '0']);
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('Кто такая Мира?');
    await ask.getByRole('textbox', { name: 'Спросить игру' }).press('Enter');
    await expect.poll(() => posts.length).toBe(2);
    expect(posts[1].spoilers).toBe(true);
  });

  test('окно игры: ответ с источниками и «Открыть сцену»; цена рядом; не нашлось в увиденном — сколько есть дальше и «Показать со спойлерами»; без нейросети — поиск по игре', async ({ page }) => {
    const { urls } = await mockScene(page, { albums: [KEY], scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: 'Лира', text: 'Ночь тиха.' }, { k: 'say', who: 'Лира', text: 'Ключ? Спроси у Старика.' }] }) });
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await startedGame(page);
    const posts = await mockAsk(page, { reply: (body) => (body.stuck ? NEXT : /подвал/.test(body.q || '') ? ANSWER : NONE) });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Подсказки');
    const ask = page.locator('.ask');
    await expect(ask.locator('.ask-title')).toHaveText('Спросить игру');
    await expect(ask.locator('.ask-price')).toHaveText('вопрос — около 0,1 ¢');
    // Один «Без спойлеров» на игру — в ряду вкладок (общий со «Сценами» и «Кто есть кто»); включён — ответ не раскрывает невиденное
    const spoil = page.locator('.tabs-nospoil').getByRole('switch', { name: 'Без спойлеров' });
    await expect(spoil).toBeChecked();
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('Где ключ от подвала?');
    await ask.getByRole('button', { name: 'Спросить' }).click();
    await expect(ask.locator('.ask-answer')).toHaveText(ANSWER.answer);
    expect(posts[0]).toEqual({ q: 'Где ключ от подвала?', lang: 'ru', spoilers: false });
    const src = ask.locator('.ask-source');
    await expect(src).toHaveCount(2);
    await expect(src.nth(0).locator('.ask-source-n')).toHaveText('1');
    await expect(src.nth(0).locator('.ask-source-where')).toHaveText('Деревня, событие «Старик»');
    await expect(src.nth(0).locator('.ask-open')).toHaveCount(0);
    await expect(src.nth(1).locator('.ask-source-where')).toHaveText('Сцена «Ночь в таверне», Таверна');
    await expect(ask.locator('.ask-cost')).toHaveText('Этот ответ — 0,09 ¢');
    // Своя золотая черта у ответа, без карточки с тенью
    expect(await ask.locator('.ask-answer').evaluate((el) => [getComputedStyle(el).borderLeftColor, getComputedStyle(el).boxShadow])).toEqual(['rgb(201, 168, 76)', 'none']);
    await page.screenshot({ path: 'e2e/report/ask-answer.png' });
    // Сцена — с той реплики, где ответ
    await src.nth(1).locator('.ask-open').click();
    await expect(page.locator('.scene')).toBeVisible();
    await expect(page.locator('.scene-text')).toHaveText('Ключ? Спроси у Старика.');
    expect(urls[0].searchParams.get('key')).toBe(KEY);
    await page.keyboard.press('Escape');
    await expect(page.locator('.scene')).toHaveCount(0);
    await expect(page.locator('.modal-content .modal-tab.active')).toContainText('Подсказки');

    // Ушли на другую вкладку и вернулись (имя в ответе ведёт во «Кто есть кто») — вопрос и ответ на месте, второго запроса нет
    await openTab(page, 'Обзор');
    await openTab(page, 'Подсказки');
    await expect(ask.locator('.ask-answer')).toHaveText(ANSWER.answer);
    await expect(ask.getByRole('textbox', { name: 'Спросить игру' })).toHaveValue('Где ключ от подвала?');
    expect(posts.length).toBe(1);

    // Не нашлось в увиденном: так и сказано; есть дальше по игре — со спойлерами по кнопке
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('Кто такая Мира?');
    await ask.getByRole('textbox', { name: 'Спросить игру' }).press('Enter');
    await expect(ask.locator('.ask-none')).toHaveText('В том, что вы видели, этого нет.');
    await expect(ask.locator('.ask-more span')).toHaveText('Слова вопроса есть ещё дальше по игре (3).');
    await ask.locator('.ask-more').getByRole('button', { name: 'Показать со спойлерами' }).click();
    await expect.poll(() => posts.length).toBe(3);
    expect(posts[2]).toEqual({ q: 'Кто такая Мира?', lang: 'ru', spoilers: true });
    await expect(spoil).toBeChecked();
    await expect(ask.locator('.ask-none')).toHaveText('В тексте игры об этом ничего нет.');
    await expect(ask.locator('.ask-more')).toHaveCount(0);

    // «Что делать дальше?» — цена на кнопке; по сейву и «Пути» (в окне игры живой игры нет). Невиденное — местом, без названия
    // «Показать со спойлерами» держится до закрытия окна: переключатель не трогаем, а следующий вопрос уже со спойлерами
    await ask.getByRole('button', { name: 'Что делать дальше — около 0,1 ¢' }).click();
    await expect.poll(() => posts.length).toBe(4);
    expect(posts[3]).toEqual({ stuck: {}, lang: 'ru', spoilers: true });
    await expect(ask.locator('.ask-answer')).toHaveText(NEXT.answer);
    await expect(src.locator('.ask-source-where')).toHaveText(['Рядом с вами', 'Ещё не видели: Деревня']);
    await expect(src.nth(0).locator('.ask-source-text')).toHaveText('Стражник, Старик');
    await expect(src.nth(1).locator('.ask-source-text')).toHaveCount(0);
    await page.screenshot({ path: 'e2e/report/ask-next.png' });
  });

  test('окно игры: людям нельзя или нейросети нет — «Поиск по игре» с причиной; отказ сервера посреди дня — дальше поиском; «Что делать дальше?» — списком', async ({ page }) => {
    const posts = await mockAsk(page, {
      price: { allowed: true, usd: [0.0008, 0.0016], peak: true, capLeft: 14.4 },
      reply: (body) => {
        if (body.stuck) return { search: [], more: null, stuck: { place: 'Деревня', exits: [{ name: 'Пещера', visited: false }, { name: 'Таверна', visited: true }], todo: [{ event: 'Старик', line: 'Старик: Ключ от подвала лежит в колодце.' }], scenes: 2 } };
        return { search: [{ n: 1, kind: 'item', event: 'Ключ от подвала', text: 'Открывает дверь подвала.' }], more: { game: 2 } };
      },
    });
    // Ответ 429 — поиском тот же вопрос
    await page.route(/\/api\/ask\/Starfall_Inn$/, async (route) => {
      const body = route.request().postDataJSON();
      if (!body.search && !body.stuck) { posts.push(body); return route.fulfill({ status: 429, json: { error: 'cap', reason: 'ask-cap' } }); }
      return route.fallback();
    });
    await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    // Общий «Без спойлеров» закрывает только начатую в Mimikin игру (правило галереи)
    await startedGame(page);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Подсказки');
    const ask = page.locator('.ask');
    await expect(ask.locator('.ask-price')).toHaveText('Платит владелец, на сегодня осталось около 14 ¢');
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('где ключ');
    await ask.getByRole('button', { name: 'Спросить' }).click();
    await expect(ask.locator('.ask-title')).toHaveText('Поиск по игре');
    await expect(ask.locator('.ask-why')).toHaveText('Ответы на сегодня кончились — поиск по тексту игры. Завтра снова можно спрашивать.');
    await expect(ask.locator('.ask-sub')).toHaveText('Что нашлось в тексте игры');
    await expect(ask.locator('.ask-source-where')).toHaveText('Предмет «Ключ от подвала»');
    await expect(ask.locator('.ask-more span')).toHaveText('Слова вопроса есть ещё дальше по игре (2).');
    expect(posts.map((p) => !!p.search)).toEqual([false, true]);
    // Без нейросети «Что делать дальше?» — без цены, списком
    await ask.getByRole('button', { name: 'Что делать дальше?', exact: true }).click();
    const list = ask.locator('.ask-stuck-list');
    await expect(list.locator('.ask-here')).toHaveText('Вы здесь: Деревня');
    await expect(list.locator('h4')).toHaveText(['Отсюда можно пройти', 'Здесь ещё не говорили']);
    await expect(list.locator('li')).toHaveText(['Пещераещё не были', 'Таверна', 'СтарикСтарик: Ключ от подвала лежит в колодце.']);
    await expect(list.locator('.guides-hint')).toHaveText('Здесь 2 сцены, которых вы не видели.');
    expect(posts.at(-1)).toEqual({ stuck: {}, lang: 'ru', spoilers: false, search: true });
  });
});

// В самой игре: демо-игра — не RPG Maker, то немногое от движка, что читает «Спросить игру» (карта, свои переключатели), кладём сами
const FRAME = '.game-frame iframe';
const GAME = 'Ember_and_Frost';
test('спросить игру в самой игре: в начале ⚙ «Подсказок»; вопрос — с языком и без спойлеров; «Что делать дальше?» — с ценой на кнопке и живой игрой; ответ с источниками', async ({ page }) => {
  const posts = [];
  await page.route(new RegExp(`:3001/marks/[^/]+/${GAME}`), (route) => route.fulfill({ json: route.request().method() === 'GET' ? [] : { id: 'p1' } }));
  await page.route(new RegExp(`:3001/journal/[^/]+/${GAME}`), (route) => route.fulfill({ json: { id: 'j1' } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/state(\\?.*)?$`), (route) => route.fulfill({ json: { chosen: [], sceneCes: [], unseenMaps: [] } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/ask$`), (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { allowed: true, usd: [0.0012, 0.0024], peak: false, owner: true, next: [0.0014, 0.0028] } });
    const body = route.request().postDataJSON();
    posts.push(body);
    if (body.stuck) return route.fulfill({ json: { found: true, answer: 'Сходите в Пещеру — вы там ещё не были.', usd: 0.001, sources: [{ n: 2, kind: 'exits', place: 'Деревня', text: 'Пещера' }] } });
    return route.fulfill({ json: ANSWER });
  });
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}(\\?.*)?$`), (route) => route.fulfill({ json: { docs: [], guides: [], note: '' } }));
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  // Движок в миниатюре — как в ingame-hints.spec.js; карта 7, переключатели, числа, сумка, отряд, место героя — то, что «Что делать
  // дальше?» берёт из живой игры
  await frame.evaluate(() => {
    function Scene_Base() {}
    Scene_Base.prototype.start = function () {};
    Object.assign(window, {
      Scene_Base, Scene_Map: class extends Scene_Base {}, Scene_Battle: class extends Scene_Base {}, Scene_Gameover: class extends Scene_Base {}, Scene_Boot: class {},
      SceneManager: { _scene: null, _nextScene: null, _sceneStarted: true },
      DataManager: { isDatabaseLoaded: () => true, makeSaveContents: () => ({}) },
      JsonEx: { stringify: JSON.stringify, parse: JSON.parse },
      $gameMap: { mapId: () => 7, displayName: () => 'Деревня', isEventRunning: () => false, _interpreter: {} },
      $gameSelfSwitches: { _data: { '7,3,A': true, '7,4,B': false, '8,1,A': true } },
      $gameSwitches: { _data: [null, true, false, true] }, $gameVariables: { _data: [null, 0, 5] },
      $gameParty: { _items: { 3: 2, 4: 0 }, members: () => [{ name: () => '\\C[2]Ария\\C[0]', level: 5 }], gold: () => 120 },
      $gamePlayer: { isTransferring: () => false, x: 4, y: 9 }, $gameScreen: { brightness: () => 255 },
      $gameMessage: { isBusy: () => false, hasText: () => false, isChoice: () => false },
      $gameSystem: { playtime: () => 60, _saveCount: 0 }, $gameTroop: { _troopId: 7 },
      BattleManager: { processVictory() {} }, Game_BattlerBase: class {},
    });
    window.SceneManager._scene = new window.Scene_Map();
  });
  const game = page.frameLocator(FRAME);
  await game.locator('#_sys_btn').click();
  await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).click();
  const box = game.locator('#_hints ._h_ask');
  await expect(box.locator('h3')).toHaveText('Спросить игру');
  // Щелчок в той же точке, где был пункт меню, первые 0,35 с гасится (onTap: хвост касания не нажимает то, что открылось под пальцем).
  // «Что делать дальше?» встаёт как раз там, а тест быстрее человека
  await page.waitForTimeout(400);
  // Первый экран: «Кто здесь» (если есть кто), под ним вопрос, потом шаги «Куда идти ›» и «В самой игре ›»
  await expect(game.locator('#_hints ._h_body > :not(._h_who)').first()).toHaveClass(/_h_ask/);
  await expect(game.locator('#_hints ._h_navs ._h_step')).toHaveCount(2);
  await expect(box.locator('._h_sub')).toHaveText('Вопрос — около 0,1 ¢');
  await expect(box.getByRole('switch', { name: 'Ответы со спойлерами' })).toHaveAttribute('aria-checked', 'false');
  await box.getByRole('textbox', { name: 'Спросить игру' }).fill('Где ключ от подвала?');
  await box.getByRole('button', { name: 'Спросить' }).click();
  await expect(box.locator('._h_said')).toHaveText(ANSWER.answer);
  await expect(box.locator('._h_src')).toHaveCount(2);
  await expect(box.locator('._h_src').first()).toContainText('1Деревня, событие «Старик»');
  expect(posts[0]).toEqual({ q: 'Где ключ от подвала?', lang: 'ru', spoilers: false });
  await box.getByRole('button', { name: 'Что делать дальше — около 0,1 ¢' }).click();
  await expect(box.locator('._h_said')).toHaveText('Сходите в Пещеру — вы там ещё не были.');
  await expect(box.locator('._h_src')).toHaveText('2Куда можно пройтиПещера');
  expect(posts[1]).toEqual({ stuck: { mapId: 7, self: ['7,3,A', '8,1,A'], live: { sw: [1, 3], vars: [[2, 5]], items: [[3, 2]], lines: [], x: 4, y: 9, party: [{ name: 'Ария', level: 5 }], gold: 120 } },
    lang: 'ru', spoilers: false });
  // Клавиши в поле — не игре: панель их не отпускает
  await box.getByRole('textbox', { name: 'Спросить игру' }).fill('');
  await box.getByRole('textbox', { name: 'Спросить игру' }).pressSequentially('ab');
  await expect(box.getByRole('textbox', { name: 'Спросить игру' })).toHaveValue('ab');
  await page.screenshot({ path: 'e2e/report/ask-ingame.png' });
});
