import { lookup } from 'node:dns/promises';
import { test, expect, USER, ONLINE_MODES, openLibrary, openGame } from '../fixtures.js';

// Порт игр опубликован не тот (docker run -p 9000:3001) или там другая установка: вместо белой страницы — окно с адресом
// и подсказкой, что поправить. Запрос /ready подменяем: адрес игр в этой сети один и настоящий
const FRAME = '.game-frame iframe';

test.describe('сервер игр не отвечает', () => {
  test('нет ответа: окно с адресом и GAME_PORT, рамки нет, слой запуска убран', async ({ page }) => {
    await page.route('**/ready/**', (route) => route.abort());
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    const box = page.locator('.confirm-box');
    await expect(box).toBeVisible();
    await expect(box.locator('.confirm-name')).toHaveText(/^http:\/\/[^/]+:3001$/);
    await expect(box.locator('.confirm-text')).toContainText('GAME_PORT');
    await expect(page.locator('.game-frame')).toHaveCount(0);
    await expect(page.locator('.frame-intro')).toHaveCount(0);
    await box.locator('.confirm-cancel').click();
    await expect(box).toHaveCount(0);
    await expect(page.locator('.game-frame')).toHaveCount(0);
    await expect(page.locator('#modal-play-btn')).toBeEnabled();
  });

  test('другая установка на этом порту (403): то же окно, «Открыть всё равно» открывает игру', async ({ page }) => {
    await page.route('**/ready/**', (route) => route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: 'Нет доступа' }));
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await page.locator('.confirm-ok').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  });

  test('чужой ответ 200 — не наша библиотека: окно', async ({ page }) => {
    await page.route('**/ready/**', (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'text/html', body: '<html></html>' }));
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.locator('.confirm-box')).toBeVisible();
  });

  test('адрес из GAME_ORIGIN: подсказка про него, а не про порт', async ({ page }) => {
    await page.route('**/api/play/*', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), origin: 'https://games.invalid' } });
    });
    await page.route('https://games.invalid/**', (route) => route.abort());
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    const box = page.locator('.confirm-box');
    await expect(box.locator('.confirm-name')).toHaveText('https://games.invalid');
    await expect(box.locator('.confirm-text')).toContainText('GAME_ORIGIN');
  });

  // Страница по http с IP — «дом»: GAME_ORIGIN из ответа игнорируем и берём порт игр на том же адресе. Имя mimikin без точки
  // домашним не считается (тест выше), поэтому в браузер идём по IP того же сервера
  test('домашний адрес по http: игра идёт с порта игр, а не с GAME_ORIGIN', async ({ browser, baseURL }) => {
    const url = new URL(baseURL);
    const { address } = await lookup(url.hostname, { family: 4 });
    const ctx = await browser.newContext({ baseURL: `http://${address}:${url.port || 80}`, locale: 'ru-RU', reducedMotion: 'reduce' });
    try {
      expect((await ctx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
      // Свой контекст — то же, что делает общая фикстура page: без чужой «Сейчас на компьютере», записок первого раза и с сетью
      await ctx.addInitScript(() => { try { localStorage.setItem('mimikin_coach_seen', '["words","continue","shuffle","scenes_all","nospoil","hide_touch"]'); } catch { /* без хранилища */ } });
      const page = await ctx.newPage();
      await page.route(/\/api\/recommend\/modes/, (route) => route.fulfill({ json: ONLINE_MODES }));
      await page.route(/\/api\/handoff\/now\?/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { game: null } }) : route.fallback()));
      await page.route('**/api/play/*', async (route) => {
        const res = await route.fetch();
        await route.fulfill({ response: res, json: { ...(await res.json()), origin: 'https://games.invalid' } });
      });
      await page.route('https://games.invalid/**', (route) => route.abort());
      await openLibrary(page);
      await openGame(page, 'Ember & Frost');
      await page.locator('#modal-play-btn').click();
      await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
      expect(new URL(await page.locator(FRAME).getAttribute('src')).origin).toBe(`http://${address}:3001`);
    } finally {
      await ctx.close();
    }
  });

  test('сервер игр на месте: окна нет, игра открывается', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
    await expect(page.locator('.confirm-box')).toHaveCount(0);
  });
});

// Тревога владельцу (api/src/services/gameTrouble.js): страница шлёт одно сообщение, когда игры не открылись или движок встал
const TROUBLE = '**/api/play/*/trouble';
const recordTrouble = async (page) => {
  const sent = [];
  await page.route(TROUBLE, async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, json: { told: true } });
  });
  return sent;
};

test.describe('игры не открылись у человека', () => {
  test('человек читает спокойное сообщение без GAME_PORT, одна кнопка; владельцу уходит одно сообщение с адресом', async ({ page }) => {
    const sent = await recordTrouble(page);
    await page.route('**/api/me', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), isOwner: false, role: 'user', rights: { request: true, download: false, upload: false, view: true } } });
    });
    await page.route('**/ready/**', (route) => route.abort());
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    const box = page.locator('.confirm-box');
    await expect(box).toBeVisible();
    await expect(box.locator('.confirm-text')).toHaveText('На этом устройстве игры пока не открываются. Администратор уже знает.');
    await expect(box).not.toContainText('GAME_PORT');
    await expect(box.locator('button')).toHaveCount(1);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].kind).toBe('unreachable');
    expect(sent[0].origin).toMatch(/^http:\/\/[^/]+:3001$/);
    await box.locator('.confirm-ok').click();
    await expect(box).toHaveCount(0);
    await expect(page.locator('.game-frame')).toHaveCount(0);
  });

  test('владельцу о собственной неудаче сообщать не нужно: окно с GAME_PORT, сообщения нет', async ({ page }) => {
    const sent = await recordTrouble(page);
    await page.route('**/ready/**', (route) => route.abort());
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.locator('.confirm-box .confirm-text')).toContainText('GAME_PORT');
    expect(sent).toEqual([]);
  });
});

// Игра встала: rpg-fixes ловит SceneManager.catchException и через 0,4 с смотрит, остановился ли движок (_stopped).
// Движок в демо-игре подменяем: настоящих плагинов там нет
test.describe('игра остановилась', () => {
  // mz — движок MZ: _stopped не ставится, SceneManager.stop() только останавливает PIXI-тикер (Graphics._app.ticker)
  const openStopped = async (page, { stops, mz = false }) => {
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
    const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
    await frame.evaluate(({ stop, mz }) => {
      if (mz) {
        window.Graphics = { _app: { ticker: { started: true } } };
        window.SceneManager = { catchException() { if (stop) window.Graphics._app.ticker.started = false; } };
      } else {
        window.SceneManager = { _stopped: false, catchException() { if (stop) this._stopped = true; } };
      }
    }, { stop: stops, mz });
    // Ловушку rpg-fixes ставит с запозданием: ждём, пока свойство станет её
    await frame.waitForFunction(() => !!Object.getOwnPropertyDescriptor(window.SceneManager, 'catchException').get);
    return frame;
  };
  const fail = (frame) => frame.evaluate(() => {
    const e = new Error('Cannot read properties of undefined');
    e.stack = 'Error: Cannot read properties of undefined\n    at Game_Actor.setup (http://h:3001/g/key/Game/js/plugins/DreamX_Test.js:214:9)';
    window.SceneManager.catchException(e);
  });

  test('движок встал: экран с плагином и тремя ответами, владельцу одно сообщение, «Перезапустить» открывает игру заново', async ({ page }) => {
    const sent = await recordTrouble(page);
    const frame = await openStopped(page, { stops: true });
    await fail(frame);
    const crash = page.locator('.game-crash');
    await expect(crash).toBeVisible();
    await expect(crash.locator('#game-crash-title')).toHaveText('Игра остановилась');
    await expect(crash.locator('.game-crash-why')).toHaveText('Ошибка в плагине DreamX_Test.js');
    await expect(crash.locator('.game-crash-actions button')).toHaveCount(2);   // момента и сейва в демо нет: без «Продолжить: <место>»
    await expect(crash.locator('.confirm-ok')).toBeFocused();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ kind: 'crash', plugin: 'DreamX_Test.js' });
    await crash.locator('.game-crash-actions button', { hasText: 'Скопировать отчёт' }).click();
    await expect(crash.locator('.game-crash-note')).not.toHaveText('');
    await crash.locator('.confirm-ok').click();
    await expect(crash).toHaveCount(0);
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
    expect(sent.length).toBe(1);
  });

  test('сторож зависания: rpg:stuck — тот же экран с другим текстом, rpg:unstuck убирает его сам', async ({ page }) => {
    const sent = await recordTrouble(page);
    const frame = await openStopped(page, { stops: true });
    await frame.evaluate(() => parent.postMessage({ type: 'rpg:stuck', file: '/Game/www/audio/bgm/Big.ogg', bytes: 3 * 1024 * 1024 }, '*'));
    const crash = page.locator('.game-crash');
    await expect(crash.locator('#game-crash-title')).toHaveText('Игра не догружается');
    await expect(crash.locator('.game-crash-why')).toContainText('Big.ogg');
    await expect(crash.locator('.game-crash-actions button')).toHaveCount(2);   // «Перезапустить» и «Скопировать отчёт»; «В библиотеку» — ссылкой ниже
    await expect(crash.locator('.game-crash-leave')).toBeVisible();
    await frame.evaluate(() => parent.postMessage({ type: 'rpg:unstuck' }, '*'));
    await expect(crash).toHaveCount(0);
    expect(sent).toEqual([]);   // сторож владельцу тревогу не шлёт: он пишет в журнал ошибок
  });

  test('игра уже падала на старте: строка «То же было …», первой кнопкой «В библиотеку», «Перезапустить» второй', async ({ page }) => {
    await recordTrouble(page);
    await page.route(/\/api\/game-trouble\//, (route) => route.fulfill({ json: { trouble: { since: Date.parse('2026-11-27T10:00:00'), last: Date.now() - 3600e3, where: 'Windows · Firefox', updated: false } } }));
    const frame = await openStopped(page, { stops: true });
    await fail(frame);
    const crash = page.locator('.game-crash');
    await expect(crash.locator('.game-crash-why').nth(1)).toHaveText('То же было 27.11 в Firefox на Windows');
    await expect(crash.locator('.game-crash-actions button').first()).toHaveText('В библиотеку');
    await expect(crash.locator('.game-crash-actions .confirm-ok')).toHaveText('В библиотеку');
    await expect(crash.locator('.game-crash-actions button', { hasText: 'Перезапустить' })).toHaveClass(/confirm-cancel/);
  });

  test('есть момент: на экране падения «Продолжить: <место>», как у главной строки', async ({ page }) => {
    await recordTrouble(page);
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [
      { id: 'm1', kind: 'mark', why: '', label: 'Перед боссом', map: 'Hall', at: Date.now() - 60e3, thumb: false, full: false, save: true, playtime: 0 },
    ] }));
    const frame = await openStopped(page, { stops: true });
    await fail(frame);
    await expect(page.locator('.game-crash-actions button', { hasText: 'Продолжить: Перед боссом' })).toBeVisible();
  });

  test('движок MZ встал (тикер остановлен, _stopped нет): тот же экран', async ({ page }) => {
    const sent = await recordTrouble(page);
    const frame = await openStopped(page, { stops: true, mz: true });
    await fail(frame);
    await expect(page.locator('.game-crash')).toBeVisible();
    await expect.poll(() => sent.length).toBe(1);
  });

  test('«В библиотеку» и Escape закрывают рамку', async ({ page }) => {
    await recordTrouble(page);
    const frame = await openStopped(page, { stops: true });
    await fail(frame);
    await expect(page.locator('.game-crash')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });
  });

  test('ошибка, после которой движок не остановился (плагин проглотил её), экрана и сообщения не даёт', async ({ page }) => {
    const sent = await recordTrouble(page);
    const frame = await openStopped(page, { stops: false });
    await fail(frame);
    await page.waitForTimeout(1200);
    await expect(page.locator('.game-crash')).toHaveCount(0);
    expect(sent).toEqual([]);
  });
});

// «Играть» с запоминанием «во весь экран» и с передачей игры с другого устройства (launchGame.js)
test.describe('запуск игры: полный экран и игра на другом устройстве', () => {
  test('игра открыта на другом устройстве: «Играть» просит её себе до запуска, полный экран просят на нажатии', async ({ page }) => {
    const calls = [];
    await page.addInitScript(() => { try { localStorage.setItem('rpg_fullscreen', '1'); } catch { /* без хранилища */ } });
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    const id = await page.evaluate(async () => (await (await fetch('/api/games')).json()).find((g) => (g.displayTitle || g.title) === 'Ember & Frost').id);
    await page.route(/\/api\/handoff\/now\?/, (route) => route.fulfill({ json: { game: id, title: 'Ember & Frost', device: 'phone', at: Date.now() } }));
    await page.route('**/api/handoff/take', (route) => { calls.push('take'); return route.fulfill({ json: { ok: true } }); });
    await page.route('**/api/play/*', (route) => { calls.push('play'); return route.fallback(); });
    await page.locator('#modal-play-btn').click();
    // Тот, кто забрал игру, ждёт ответа до 10 с; в тесте ответа нет — запускаем после ожидания
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 30_000 });
    expect(calls.indexOf('take')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('take')).toBeLessThan(calls.indexOf('play'));
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  });

  test('выбор «во весь экран» меняет только rpg:fullscreen из игры', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
    const kept = () => page.evaluate(() => localStorage.getItem('rpg_fullscreen'));
    expect(await kept()).toBeNull();
    await page.evaluate(() => window.postMessage({ type: 'rpg:fullscreen', on: true }, '*'));
    // Сообщение не из рамки игры игнорируется
    expect(await kept()).toBeNull();
  });
});
