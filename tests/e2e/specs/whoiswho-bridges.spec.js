import { devices } from '@playwright/test';
import { test, expect, USER, openLibrary, openGame, openTab, onStage } from '../fixtures.js';
import { mockScene } from '../scene.js';

// Мосты «Кто есть кто» между игрой и окном (GameFrame, GameGallery, UnlockHint, AskGame): «Её сцены» из карточки в игре — галерея
// библиотеки поверх рамки на этом человеке, игра на паузе (rpg:hold); H и Escape над ней — галереи, а не игры; «назад» — сначала
// галерея, потом просьба уйти с причиной (rpg:stay держит игру только при «назад», не при передаче на другое устройство);
// «Как открыть сцену» под «Без спойлеров» не называет мест, где человек не был; ссылки на человека из галереи и «Спросить игру».
// Карточку в игре заменяет сообщение из страницы игры (демо-игра — не RPG Maker): что рамка шлёт игре, пишет шпион в самой игре
const FRAME = '.game-frame iframe';
const key = (i) => `events/0000${i}/S${i}`;
const ALBUMS = [0, 1, 2].map((i) => ({ key: key(i), album: { files: [`s${i}.png`], cover: `s${i}.png` } }));
// «リゼ» и «Lise» — одна Лиза (a3), «Bernan» — Бернан (a7)
const CAST = {
  scenes: { names: [['リゼ', 1], ['Lise', 1], ['Bernan', 1]], rows: { [`${key(0)}\n0`]: [0], [`${key(1)}\n0`]: [0, 1], [`${key(2)}\n0`]: [2] } },
  shown: { リゼ: 'Лиза', Lise: 'Лиза', Bernan: 'Бернан' }, who: { リゼ: 'a3', Lise: 'a3', Bernan: 'a7' },
};
const scene = () => ({ files: ['s0.png'], steps: [{ k: 'pic', i: 0 }] });

// Игра в рамке и шпион в ней: что пришло от рамки (window.__got). Сама страница игры — с настоящим rpg-fixes: меню ⚙, «назад» и
// уход — его
async function playGame(page, id = 'Starfall_Inn', title = 'Starfall Inn') {
  await page.route(new RegExp(`/api/recap/${id}\\?`), (route) => route.fulfill({ json: { away: 0 } }));
  await openLibrary(page);
  await openGame(page, title);
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText(title, { timeout: 15_000 });
  const game = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await game.evaluate(() => {
    window.__got = [];
    window.addEventListener('message', (e) => { if (e.source === window.parent && e.data?.type) window.__got.push(e.data); });
  });
  return game;
}
const got = (game, type) => game.evaluate((t) => window.__got.filter((m) => m.type === t), type);
// Карточка в игре → «Её сцены»
const openHer = (game, extra = {}) => game.evaluate((x) => window.parent.postMessage({ type: 'rpg:gallery-open', id: 'a3', ...x }, '*'), extra);

// Настоящая карточка rpg-fixes, без подставных сообщений: люди игры — подставной ответ сервера игр (/hints/…/people, как в
// ingame-whois.spec.js), движок в миниатюре — холст 816×624, окно имени и реплика «Huff... Huff...»
const MEL = { id: 'm', src: 'Vesna', name: 'Vesna', gender: 'f', role: 'спутница', met: true, group: 'main', scenes: 2, found: 2, at: ['m1e3'] };
async function gameServer(page, id = 'Starfall_Inn') {
  await page.route(new RegExp(`:3001/marks/[^/]+/${id}`), (route) => route.fulfill({ json: route.request().method() === 'GET' ? [] : { id: 'p1' } }));
  await page.route(new RegExp(`:3001/journal/[^/]+/${id}`), (route) => route.fulfill({ json: { id: 'j1' } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${id}/state(\\?.*)?$`), (route) => route.fulfill({ json: { chosen: [], sceneCes: [], unseenMaps: [] } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${id}/people/m/next`), (route) => route.fulfill({ json: { sure: false } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${id}/people\\?`), (route) => route.fulfill({ json: { people: [MEL] } }));
}
async function withEngine(game) {
  await game.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.id = 'GameCanvas';
    cv.width = 816;
    cv.height = 624;
    const g = cv.getContext('2d');
    g.fillStyle = '#3f6b3a'; g.fillRect(0, 0, 816, 624);
    g.fillStyle = 'rgba(14,14,18,0.8)'; g.fillRect(8, 444, 800, 172); g.fillRect(8, 396, 150, 44);
    document.body.appendChild(cv);
    document.getElementById('demo-game').style.display = 'none';
    const nameWin = { _name: 'Vesna', visible: true, openness: 255, width: 150, height: 44, worldTransform: { tx: 8, ty: 396 } };
    const msgWin = { _textState: null, visible: true, openness: 255, width: 800, height: 172, x: 8, y: 444, worldTransform: { tx: 8, ty: 444 } };
    function Scene_Base() {}
    Scene_Base.prototype.start = function () {};
    Object.assign(window, {
      Graphics: { width: 816, height: 624, _canvas: cv }, Scene_Base, Scene_Map: class extends Scene_Base {},
      SceneManager: { _scene: null, _nextScene: null, _sceneStarted: true },
      $gameMessage: { speakerName: () => 'Vesna', faceName: () => '', faceIndex: () => 0, allText: () => 'Huff... Huff...', isBusy: () => true, hasText: () => true, isChoice: () => false, _texts: ['Huff... Huff...'] },
      $gameVariables: { value: () => 0 },
      $gameMap: { mapId: () => 1, displayName: () => 'Деревня', isEventRunning: () => true, event: () => null, _interpreter: {} },
      $gamePlayer: { isTransferring: () => false }, $gameScreen: { brightness: () => 255 }, $gameSystem: { playtime: () => 60, _saveCount: 0 },
    });
    window.SceneManager._scene = Object.assign(new window.Scene_Map(), { _nameBoxWindow: nameWin, _messageWindow: msgWin });
  });
  await game.waitForFunction(() => !!window.__rpgWhoNow && !!window.__rpgWhoNow(), null, { timeout: 8000 });
}
// Окно имени на странице — там, куда rpg-fixes поставил холст
const nameAt = (game) => game.evaluate(() => {
  const r = Graphics._canvas.getBoundingClientRect();
  const k = r.width / Graphics.width;
  return { x: r.left + (8 + 75) * k, y: r.top + (396 + 22) * k };
});
// В ряду «Кто в сцене» подписи игры как есть: сервер не сказал, чьи они (нет shown и who) — галерея выбирает её по подписям из карточки
const MEL_CAST = { scenes: { names: [['Vesna', 2], ['Greta', 1]], rows: { [`${key(0)}\n0`]: [0], [`${key(1)}\n0`]: [0, 1], [`${key(2)}\n0`]: [1] } } };

test.describe('кто есть кто: мосты', () => {
  test('«Её сцены» из игры: галерея над рамкой на этом человеке, игра на паузе и без клавиш; H размывает галерею, а не игру; Escape — снова игра; закрыли размытую — игра под «Скрыть»', async ({ page }) => {
    await mockScene(page, { albums: ALBUMS, cast: CAST, scene });
    const game = await playGame(page);
    await openHer(game, { name: 'Lise', line: 'Huff…   Huff…' });
    const gallery = page.locator('.game-frame > .gallery.over-game');
    await expect(gallery).toBeVisible();
    await expect(gallery.locator('.gallery-paused')).toHaveText('Игра на паузе: Lise «Huff… Huff…»');
    await expect(gallery.locator('.gallery-source.active')).toContainText('Сцены');
    // «Звуков» над игрой нет: звук игры стоит, а телефону не держать в памяти ещё и их
    await expect(gallery.locator('.gallery-source', { hasText: 'Звуки' })).toHaveCount(0);
    const names = gallery.getByRole('group', { name: 'Кто в сцене' }).locator('.chip');
    await expect(names).toHaveText(['Все3', 'Лиза2', 'Бернан1']);
    await expect(names.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(gallery.locator('.scene-tile')).toHaveCount(2);
    // В рамке ссылки на её страницу нет: окно игры лежит под рамкой
    await expect(gallery.locator('.gallery-person')).toHaveCount(0);
    await expect(page.locator(FRAME)).toHaveAttribute('inert', '');
    await expect.poll(() => got(game, 'rpg:hold')).toEqual([{ type: 'rpg:hold', on: true }]);
    // Плеер сцены поверх галереи: его закрытие снимает свою запись истории — это не «назад» из игры
    await gallery.locator('.scene-tile').first().click();
    await expect(gallery.locator('.scene')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(gallery.locator('.scene')).toHaveCount(0);
    await expect(gallery).toBeVisible();
    await page.waitForTimeout(300);
    expect(await got(game, 'rpg:leave-request')).toEqual([]);

    // H — размытие галереи (библиотеки), игре не уходит; снимок и чит-меню игре на паузе тоже не шлём
    await page.keyboard.press('h');
    await expect(gallery).toHaveClass(/covers-hidden/);
    await page.keyboard.press('p');
    await page.keyboard.press('c');
    await page.waitForTimeout(300);
    expect(await got(game, 'rpg:quiet-toggle')).toEqual([]);
    expect(await got(game, 'rpg:key')).toEqual([]);

    // Escape закрывает галерею, рамка на месте: игра идёт дальше и снова получает клавиши; закрыли размытую — игра под своим «Скрыть»
    await page.keyboard.press('Escape');
    await expect(gallery).toHaveCount(0);
    await expect(page.locator('.game-frame')).toBeVisible();
    await expect(page.locator(FRAME)).not.toHaveAttribute('inert', '');
    await expect(page.locator(FRAME)).toBeFocused();
    await expect.poll(() => got(game, 'rpg:hold')).toEqual([{ type: 'rpg:hold', on: true }, { type: 'rpg:hold', on: false }]);
    expect(await got(game, 'rpg:quiet-set')).toEqual([{ type: 'rpg:quiet-set', on: true }]);
    expect(page.url()).toContain('play=Starfall_Inn');

    // Ещё раз: H не снимали — галерея открывается размытой; без реплики — просто «Игра на паузе». Сняли H, закрыли × — «Скрыть» не шлём
    // (размытие было до галереи — её закрытие игру не скрывает, см. тест «размытие библиотеки включено заранее»)
    await openHer(game);
    await expect(gallery).toHaveClass(/covers-hidden/);
    await expect(gallery.locator('.gallery-paused')).toHaveText('Игра на паузе');
    await page.keyboard.press('h');
    await expect(gallery).not.toHaveClass(/covers-hidden/);
    await gallery.locator('.gallery-close').click();
    await expect(gallery).toHaveCount(0);
    await expect.poll(() => got(game, 'rpg:hold')).toHaveLength(4);
    expect(await got(game, 'rpg:quiet-set')).toHaveLength(1);
  });

  test('«назад»: над игрой галерея — закрывает её, игра остаётся; открыто меню ⚙ игры — «назад» закрывает его (why: back, игра отвечает rpg:stay), рамка остаётся; потом — уход из игры', async ({ page }) => {
    await mockScene(page, { albums: ALBUMS, cast: CAST, scene });
    const game = await playGame(page);
    await openHer(game);
    const gallery = page.locator('.game-frame > .gallery.over-game');
    await expect(gallery).toBeVisible();
    await page.goBack();
    await expect(gallery).toHaveCount(0);
    await expect(page.locator('.game-frame')).toBeVisible();
    await expect.poll(() => got(game, 'rpg:hold')).toHaveLength(2);
    expect(await got(game, 'rpg:leave-request')).toEqual([]);
    expect(page.url()).toContain('play=Starfall_Inn');

    // Меню ⚙ игры открыто: «назад» снимает его, игра остаётся — и после срока ожидания ухода; адрес игры на месте
    const inGame = page.frameLocator(FRAME);
    await inGame.locator('#_sys_btn').click();
    await expect(inGame.locator('#_sys_panel')).toBeVisible();
    await page.goBack();
    await expect.poll(() => got(game, 'rpg:leave-request')).toEqual([{ type: 'rpg:leave-request', why: 'back' }]);
    await expect(inGame.locator('#_sys_panel')).toBeHidden();
    await expect.poll(() => page.url()).toContain('play=Starfall_Inn');
    await page.waitForTimeout(6500);
    await expect(page.locator('.game-frame')).toBeVisible();

    // Ничего не открыто — «назад» уводит из игры, окно игры под рамкой остаётся
    await page.goBack();
    await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator('.modal-content')).toBeVisible();
  });

  test('передача игры на телефон: просьба уйти с причиной handoff; даже если игра ответила rpg:stay, рамка закрывается — игра уходит', async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    // Игра, которая на любую просьбу отвечает «остаюсь» (шпион встаёт раньше rpg-fixes и не пускает просьбу к нему)
    await page.addInitScript(() => {
      if (window === window.top) return;
      window.addEventListener('message', (e) => {
        if (e.source !== window.parent || e.data?.type !== 'rpg:leave-request') return;
        e.stopImmediatePropagation();
        window.__asked = e.data.why;
        window.parent.postMessage({ type: 'rpg:stay' }, '*');
      });
    });
    const game = await playGame(page, 'Ember_and_Frost', 'Ember & Frost');
    const phoneCtx = await browser.newContext({ ...devices['iPhone 13'], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
    try {
      expect((await phoneCtx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
      const phone = await phoneCtx.newPage();
      await onStage(phone, 'Starfall_Inn');
      await phone.goto('/');
      await phone.locator('.handoff-bar').getByRole('button', { name: 'Играть здесь' }).click();
      await expect.poll(() => game.evaluate(() => window.__asked || ''), { timeout: 10_000 }).toBe('handoff');
      await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 12_000 });
      await expect(page.locator('.handoff-away')).toContainText('Игра продолжена на телефоне:');
    } finally {
      await phoneCtx.close();
    }
  });

  test('передача игры на телефон, когда над игрой галерея «Её сцены»: рамка и галерея закрыты, в адресе нет play= — обновление вкладки отданную игру не запускает', async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    await mockScene(page, { albums: ALBUMS, cast: CAST, scene, id: 'Ember_and_Frost' });
    const game = await playGame(page, 'Ember_and_Frost', 'Ember & Frost');
    await openHer(game);
    const gallery = page.locator('.game-frame > .gallery.over-game');
    await expect(gallery).toBeVisible();
    // Плеер сцены поверх галереи — ещё одна запись истории над записью игры
    await gallery.locator('.scene-tile').first().click();
    await expect(gallery.locator('.scene')).toBeVisible();
    const phoneCtx = await browser.newContext({ ...devices['iPhone 13'], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
    try {
      expect((await phoneCtx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
      const phone = await phoneCtx.newPage();
      await onStage(phone, 'Starfall_Inn');
      await phone.goto('/');
      await phone.locator('.handoff-bar').getByRole('button', { name: 'Играть здесь' }).click();
      await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 12_000 });
      await expect(page.locator('.handoff-away')).toContainText('Игра продолжена на телефоне:');
      await expect.poll(() => page.url()).not.toContain('play=');
      await expect(page.locator('.modal-content')).toBeVisible();
      await page.waitForTimeout(600);
      expect(page.url()).not.toContain('play=');
      await page.reload();
      await expect(page.locator('.app-container')).toBeVisible();
      await page.waitForTimeout(1500);
      await expect(page.locator('.game-frame')).toHaveCount(0);
    } finally {
      await phoneCtx.close();
    }
  });

  test('«Как открыть сцену» под «Без спойлеров»: место сцены и места условий — только где человек был; без замка — все названия', async ({ page }) => {
    const albums = [{ key: key(0), album: { ev: 'm3e5p0' } }, { key: key(1), album: { ev: 'm4e1p2' } }];
    await mockScene(page, { albums, scene });
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [{ id: 'j1', at: 1, kind: 'scene', label: 'x', key: '3:5:40' }] }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/unlock\?/, (route) => route.fulfill({ json: {
      sure: true,
      at: { map: 'Пещера', id: 9, event: 'Ведьма', how: 'talk', seen: false },
      need: [
        { kind: 'var', name: 'Доверие', want: 50, now: 45, where: [{ map: 'Бар', id: 2, event: 'Стойка', seen: true }, { map: 'Спальня', id: 5, event: 'Кровать', seen: false }] },
        { kind: 'sw', name: 'Знакомы с ведьмой', want: true, now: false, where: [{ map: 'Пещера', id: 9, event: 'Ведьма', seen: false }] },
      ],
    } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).click();
    await page.getByRole('switch', { name: 'Без спойлеров' }).check();
    await page.locator('.scene-cell .tile-key').click();
    const hint = page.getByRole('dialog', { name: 'Как открыть сцену' });
    await expect(hint.locator('.unlock-at')).toHaveText('Событие в месте, где вы ещё не былиПодойти и нажать кнопку действия');
    const need = hint.locator('.unlock-need li');
    await expect(need.first().locator('small')).toHaveText('Меняется: «Бар» и в местах, где вы не были');
    await expect(need.nth(1).locator('small')).toHaveText('Включается: в местах, где вы ещё не были');
    await expect(hint).not.toContainText('Пещера');
    await expect(hint).not.toContainText('Спальня');
    await expect(hint).not.toContainText('Ведьма');
    // Замок сняли — тот же лист называет всё
    await page.keyboard.press('Escape');
    await page.getByRole('switch', { name: 'Без спойлеров' }).uncheck();
    await page.locator('.scene-cell .tile-key').click();
    await expect(hint.locator('.unlock-at')).toContainText('Событие «Ведьма» на карте «Пещера»');
    await expect(need.first().locator('small')).toHaveText('Меняется: «Бар», «Спальня»');
  });

  test('галерея окна игры: выбрано одно имя — у ряда «Её страница», она ведёт во вкладку на ней; невстреченного под замком — ссылки нет', async ({ page }) => {
    await mockScene(page, { albums: ALBUMS, cast: CAST, scene });
    const bare = { role: '', manner: '', face: null, party: false, profile: '', start: [], full: [], refs: [], edited: [], found: 0 };
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: {
      people: [{ ...bare, id: 'a3', name: 'Лиза', src: 'リゼ', gender: 'f', met: true, scenes: 2, cast: ['リゼ', 'Lise'] },
        { ...bare, id: 'a7', name: 'Бернан', src: 'Bernan', gender: 'm', met: false, scenes: 1, cast: ['Bernan'] }],
      places: [], links: [], state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
    // Три карты — игра начата всерьёз (одна карта — пробный запуск, замка нет: foundScenes.startedOf)
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?seen=1)?$/, (route) => route.fulfill({ json: [2, 3, 4].map((m) => ({ id: `j${m}`, at: m, kind: 'map', label: 'x', mapId: m })) }));
    await openLibrary(page);
    await page.evaluate(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).click();
    const gallery = page.locator('.gallery');
    const names = gallery.getByRole('group', { name: 'Кто в сцене' }).locator('.chip');
    await expect(gallery.locator('.gallery-person')).toHaveCount(0);
    // Бернана ещё не встретили — его страницу не выдаём
    await names.filter({ hasText: 'Бернан' }).click();
    await expect(gallery.locator('.gallery-person')).toHaveCount(0);
    await names.filter({ hasText: 'Лиза' }).click();
    const link = gallery.locator('.gallery-person');
    await expect(link).toHaveText('Её страница');
    await link.click();
    await expect(page.locator('.gallery')).toHaveCount(0);
    await expect(page.locator('.modal-content .modal-tab', { hasText: 'Кто есть кто' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.wh-rail .wh-face.on')).toHaveAttribute('data-id', 'a3');
  });

  test('«Спросить игру»: имя встреченного в ответе — переход к нему во вкладку «Кто есть кто»; без pid — просто текст', async ({ page }) => {
    await page.route(/\/api\/ask\/Starfall_Inn\/price$/, (route) => route.fulfill({ json: { allowed: true, usd: [0.0012, 0.0024], peak: false, owner: true, next: [0.0014, 0.0028] } }));
    await page.route(/\/api\/ask\/Starfall_Inn$/, (route) => route.fulfill({ json: {
      found: true, answer: 'Лира — служанка таверны.', usd: 0.0009,
      sources: [{ n: 1, kind: 'person', event: 'Лира', pid: 'a2', text: 'Служанка таверны.' }, { n: 2, kind: 'person', event: 'Тень', text: 'Кто-то в тени.' }],
    } }));
    const bare = { role: '', manner: '', face: null, party: false, profile: '', start: [], full: [], refs: [], edited: [], found: 0, scenes: 0, met: true };
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: {
      people: [{ ...bare, id: 'a1', name: 'Герой', src: 'Hero', gender: 'm' }, { ...bare, id: 'a2', name: 'Лира', src: 'リラ', gender: 'f' }],
      places: [], links: [], state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await openTab(page, 'Подсказки');
    const ask = page.locator('.ask');
    await ask.getByRole('textbox', { name: 'Спросить игру' }).fill('Кто такая Лира?');
    await ask.getByRole('button', { name: 'Спросить' }).click();
    const sources = ask.locator('.ask-source');
    await expect(sources).toHaveCount(2);
    await expect(sources.nth(1).locator('.ask-person')).toHaveCount(0);
    await expect(sources.nth(1).locator('.ask-source-where')).toHaveText('Тень');
    const lira = sources.first().locator('.ask-person');
    await expect(lira).toHaveAccessibleName('Лира — в «Кто есть кто»');
    await lira.click();
    await expect(page.locator('.modal-content .modal-tab', { hasText: 'Кто есть кто' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.wh-rail .wh-face.on')).toHaveAttribute('data-id', 'a2');
  });

  test('настоящая карточка в игре: «Её сцены» — галерея над игрой на ней, Escape — карточка на месте, игра снова идёт; H размыла, Escape — игра под тёмным экраном, H — карточка на месте', async ({ page }) => {
    await mockScene(page, { albums: ALBUMS, cast: MEL_CAST, scene });
    await gameServer(page);
    const game = await playGame(page);
    await withEngine(game);
    const inGame = page.frameLocator(FRAME);
    const at = await nameAt(game);
    await page.mouse.click(at.x, at.y);
    const card = inGame.locator('#_whois');
    await expect(card.locator('._w_name')).toHaveText('Vesna');
    await card.getByRole('button', { name: 'Её сцены' }).click();
    const gallery = page.locator('.game-frame > .gallery.over-game');
    await expect(gallery).toBeVisible();
    await expect(gallery.locator('.gallery-paused')).toHaveText('Игра на паузе: Vesna «Huff... Huff...»');
    const names = gallery.getByRole('group', { name: 'Кто в сцене' }).locator('.chip');
    await expect(names).toHaveText(['Все3', 'Vesna2', 'Greta1']);
    await expect(names.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(gallery.locator('.scene-tile')).toHaveCount(2);
    await expect.poll(() => got(game, 'rpg:hold')).toEqual([{ type: 'rpg:hold', on: true }]);
    await page.keyboard.press('Escape');
    await expect(gallery).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(card.locator('._w_name')).toHaveText('Vesna');
    await expect.poll(() => got(game, 'rpg:hold')).toHaveLength(2);
    await expect(page.locator(FRAME)).toBeFocused();

    // H размыла галерею, Escape — игра под своим тёмным экраном; H в игре его снимает, карточка на месте
    await card.getByRole('button', { name: 'Её сцены' }).click();
    await expect(gallery).toBeVisible();
    await page.keyboard.press('h');
    await expect(gallery).toHaveClass(/covers-hidden/);
    await page.keyboard.press('Escape');
    await expect(gallery).toHaveCount(0);
    await expect(inGame.locator('#_panic')).toBeVisible();
    await expect(page.locator(FRAME)).toBeFocused();
    await page.keyboard.press('h');
    await expect(inGame.locator('#_panic')).toBeHidden();
    await expect(card.locator('._w_name')).toHaveText('Vesna');
  });

  test('размытие библиотеки включено заранее (кнопка-глаз): галерея над игрой открывается размытой, но её закрытие игру не скрывает; размыли снова, пока она открыта, — скрывает', async ({ page }) => {
    await page.addInitScript(() => { if (window === window.top) localStorage.setItem('rpg_blur', '1'); });
    await mockScene(page, { albums: ALBUMS, cast: CAST, scene });
    const game = await playGame(page);
    const gallery = page.locator('.game-frame > .gallery.over-game');
    await openHer(game);
    await expect(gallery).toHaveClass(/covers-hidden/);
    await page.keyboard.press('Escape');
    await expect(gallery).toHaveCount(0);
    await expect.poll(() => got(game, 'rpg:hold')).toHaveLength(2);
    await page.waitForTimeout(300);
    expect(await got(game, 'rpg:quiet-set')).toEqual([]);
    // Сняли и снова размыли, пока галерея открыта, — это уже просьба скрыть
    await openHer(game);
    await page.keyboard.press('h');
    await expect(gallery).not.toHaveClass(/covers-hidden/);
    await page.keyboard.press('h');
    await expect(gallery).toHaveClass(/covers-hidden/);
    await gallery.locator('.gallery-close').click();
    await expect(gallery).toHaveCount(0);
    await expect.poll(() => got(game, 'rpg:quiet-set')).toEqual([{ type: 'rpg:quiet-set', on: true }]);
  });

  test('«Ранее в игре» → лицо: плашка уходит, настоящая игра открывает карточку этого человека', async ({ page }) => {
    await page.route(/\/api\/recap\/Starfall_Inn\?/, (route) => route.fulfill({ json: { away: 12, text: null, engine: null } }));
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?line=now)?$/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/api\/people\/Starfall_Inn\/recent(\?.*)?$/, (route) => route.fulfill({ json: { people: [{ id: 'm', name: 'Vesna', src: 'Vesna', gender: 'f', face: null }] } }));
    await gameServer(page);
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').click();
    const plate = page.locator('.game-recap');
    await expect(plate.locator('.game-recap-face')).toHaveText(['Vesna']);
    // Игра под плашкой догрузилась — движок в миниатюре ставим до касания: карточке нужно окно игры
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Starfall Inn', { timeout: 15_000 });
    await withEngine(await (await page.locator(FRAME).elementHandle()).contentFrame());
    await plate.getByRole('button', { name: 'Vesna: карточка в игре' }).click();
    await expect(plate).toHaveCount(0);
    await expect(page.frameLocator(FRAME).locator('#_whois ._w_name')).toHaveText('Vesna');
  });

  test('«Ранее в игре»: лица не пришли за полторы секунды (холодная большая игра) — плашка не ждёт их, без лиц', async ({ page }) => {
    await page.route(/\/api\/recap\/Starfall_Inn\?/, (route) => route.fulfill({ json: { away: 12, text: null, engine: null } }));
    await page.route(/\/api\/journal\/Starfall_Inn(?:\?line=now)?$/, (route) => route.fulfill({ json: [{ id: 'j1', at: Date.now() - 12 * 86400e3, kind: 'map', label: 'Rooftop Kitchen', mapId: 2 }] }));
    await page.route(/\/api\/people\/Starfall_Inn\/recent(\?.*)?$/, async (route) => {
      await new Promise((done) => setTimeout(done, 6000));
      return route.fulfill({ json: { people: [{ id: 'm', name: 'Vesna', src: 'Vesna', gender: 'f', face: null }] } }).catch(() => {});
    });
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('#modal-play-btn').click();
    const plate = page.locator('.game-recap');
    await expect(plate.locator('.game-recap-box')).toBeVisible();
    const t0 = Date.now();
    await expect(plate.getByRole('button', { name: 'Играть' })).toBeFocused({ timeout: 3000 });
    expect(Date.now() - t0).toBeLessThan(3000);
    await expect(plate.locator('.game-recap-box')).not.toHaveClass(/game-recap-wait/);
    await expect(plate.locator('.game-recap-step')).toHaveCount(1);
    await expect(plate.locator('.game-recap-people')).toHaveCount(0);
  });

  test('галерея окна: сервер не сказал, чьи подписи ряда (нет who: английская игра по-английски), — человек по имени из «Кто есть кто»; «Её страница» есть', async ({ page }) => {
    const cast = { scenes: { names: [['Lise', 2], ['Bernan', 1]], rows: { [`${key(0)}\n0`]: [0], [`${key(1)}\n0`]: [0, 1], [`${key(2)}\n0`]: [1] } } };
    await mockScene(page, { albums: ALBUMS, cast, scene });
    const bare = { role: '', manner: '', face: null, party: false, profile: '', start: [], full: [], refs: [], edited: [], found: 0 };
    await page.route(/\/api\/people\/Starfall_Inn(\?.*)?$/, (route) => route.fulfill({ json: {
      people: [{ ...bare, id: 'a3', name: 'Lise', src: 'Lise', gender: 'f', met: true, scenes: 2 }, { ...bare, id: 'a7', name: 'Bernan', src: 'Bernan', gender: 'm', met: true, scenes: 1 }],
      places: [], links: [], state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
    await openLibrary(page);
    await openGame(page, 'Starfall Inn');
    await page.locator('.act-gallery').click();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).click();
    const gallery = page.locator('.gallery');
    await gallery.getByRole('group', { name: 'Кто в сцене' }).locator('.chip', { hasText: 'Lise' }).click();
    const link = gallery.locator('.gallery-person');
    await expect(link).toHaveText('Её страница');
    await link.click();
    await expect(page.locator('.wh-rail .wh-face.on')).toHaveAttribute('data-id', 'a3');
  });
});
