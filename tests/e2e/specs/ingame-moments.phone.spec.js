import { test, expect, openLibrary } from '../fixtures.js';

// Телефон, одна рука: перемотка, плашка после P, «Подсказки», метка «Куда идти» и помощь с кодом (rpg-fixes) — всё нужное на экране, и
// касание попадает туда, куда целились. Демо-игра — не RPG Maker: холст 816×624 и то немногое от движка, что читают эти части, кладём в
// страницу сами; панели, стили и rpg-fixes — настоящие, с сервера игр
const FRAME = '.game-frame iframe';
const GAME = 'Ember_and_Frost';
const ago = (min) => Date.now() - min * 60e3;
const MARKS = () => [
  { id: 'm1', kind: 'auto', why: 'map', label: '', map: 'Деревня у озера', at: ago(52), thumb: true, value: '{"p":1}' },
  { id: 'm2', kind: 'auto', why: 'choice', label: 'Куда пойдём?', answer: 'Спросить про перевал', map: 'Деревня у озера', at: ago(40), thumb: true, value: '{"p":2}' },
  { id: 'o1', kind: 'mark', save: true, why: '', label: 'У пекарни', map: 'Деревня у озера', at: ago(30), thumb: true, value: '{"p":3}' },
  { id: 'm3', kind: 'auto', why: 'battle', label: 'Слизень', map: 'Пещера', at: ago(3), thumb: true, value: '{"p":4}' },
];

async function startGame(page, { marks = MARKS(), hints = {} } = {}) {
  const games = await (await page.request.get('/api/games')).json();
  const pic = await (await page.request.get(`/${games.find((g) => (g.screens || []).length).screens[0]}`)).body();
  const writes = [];
  // slow — сколько мс сервер думает над записью и над точкой, куда возвращаются; limit — моментов уже столько, новый не записать;
  // sent — сколько записей дошло; mute — на записи этого вида сервер не отвечает никогда
  const list = { marks, fail: false, failPoint: false, slow: 0, limit: 0, sent: 0, mute: '' };
  await page.route(new RegExp(`:3001/marks/[^/]+/${GAME}(/[^?]*)?(\\?.*)?$`), async (route) => {
    const req = route.request();
    const rest = new URL(req.url()).pathname.split(`/${GAME}`)[1] || '';
    const write = req.method() !== 'GET';
    if (req.method() === list.mute) return;
    if (list.slow && (write || (rest && !/\/thumb$|^\/trail\//.test(rest)))) await new Promise((done) => setTimeout(done, list.slow));
    if (list.limit && write && !rest && req.postDataJSON().kind === 'mark') return route.fulfill({ status: 409, headers: { 'X-Marks-Limit': String(list.limit) }, json: { error: 'too-many' } });
    if (write) list.sent++;
    if (req.method() !== 'GET') { writes.push([req.method(), rest, req.postDataJSON()]); return route.fulfill({ json: rest ? { ok: true } : { id: `p${writes.length}` } }); }
    if (/\/thumb$/.test(rest)) return route.fulfill({ body: pic, contentType: 'image/png' });
    if (!rest) return list.fail ? route.fulfill({ status: 500, json: { error: 'x' } }) : route.fulfill({ json: list.marks });
    if (list.failPoint) return route.fulfill({ status: 500, json: { error: 'x' } });
    const one = list.marks.find((m) => `/${m.id}` === rest);
    return one ? route.fulfill({ json: { value: one.value } }) : route.fulfill({ status: 404, json: { error: 'not-found' } });
  });
  await page.route(new RegExp(`:3001/journal/[^/]+/${GAME}`), (route) => route.fulfill({ json: { id: 'j1' } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/ask(\\?.*)?$`), (route) => route.fulfill({ json: route.request().method() === 'GET'
    ? { allowed: true, owner: true, usd: [0.001, 0.001] } : { found: true, answer: 'Ключ лежит под вазой у двери.', sources: [{ n: 1, kind: 'event', event: 'Старик', place: 'Деревня', text: 'Ключ под вазой.' }] } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}(\\?.*)?$`), (route) => route.fulfill({ json: { docs: [{ name: 'readme.txt', rel: 'readme.txt' }], guides: [], note: '', ...hints } }));
  await openLibrary(page);
  await page.locator('.library > .game-card').filter({ hasText: 'Ember & Frost' }).first().locator('.card-title').tap();
  await page.locator('#modal-play-btn').tap();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.id = 'GameCanvas';
    cv.width = 816; cv.height = 624;
    const g = cv.getContext('2d');
    g.fillStyle = '#3f6b3a'; g.fillRect(0, 0, 816, 624);
    document.body.appendChild(cv);
    document.getElementById('demo-game').style.display = 'none';
    function Scene_Base() {}
    Scene_Base.prototype.start = function () {};
    const goal = { x: 5, y: 5, _realX: 5, _realY: 5, _erased: false };
    window.__loaded = [];
    Object.assign(window, {
      Graphics: { width: 816, height: 624, _canvas: cv }, Scene_Base, Scene_Map: class extends Scene_Base {}, Scene_Battle: class extends Scene_Base {}, Scene_Gameover: class extends Scene_Base {}, Scene_Boot: class {},
      SceneManager: { _scene: null, _nextScene: null, _sceneStarted: true, snap: () => ({ canvas: cv }), goto(Cls) { const s = new Cls(); this._scene = s; s.start(); }, clearStack() {} },
      DataManager: { isDatabaseLoaded: () => true, makeSaveContents: () => ({}), createGameObjects() {}, extractSaveContents(c) { window.__loaded.push(c.p); } },
      JsonEx: { stringify: JSON.stringify, parse: JSON.parse },
      $gameMap: { mapId: () => 1, displayName: () => 'Деревня у озера', isEventRunning: () => !!window.__busy, _interpreter: {}, event: (id) => (id === 3 ? goal : null), width: () => 17, height: () => 13,
        isLoopHorizontal: () => false, isLoopVertical: () => false, tileWidth: () => 48, tileHeight: () => 48, adjustX: (x) => x, adjustY: (y) => y, eventsXy: () => [] },
      $gamePlayer: { isTransferring: () => false, x: 2, y: 5, canPass: () => true }, $gameScreen: { brightness: () => 255 },
      $gameMessage: { isBusy: () => !!window.__busy, hasText: () => !!window.__busy, isChoice: () => false, allText: () => '', _texts: [] },
      $gameSystem: { playtime: () => 60, _saveCount: 0 }, $gameTroop: { _troopId: 7 }, BattleManager: { processVictory() {}, setup() {} }, Game_BattlerBase: class {},
      Game_Interpreter: class { setupNumInput() {} },
    });
    window.SceneManager._scene = new window.Scene_Map();
  });
  await frame.waitForFunction(() => !!window.Scene_Map.prototype.start.__rpgRewind && !!window.Scene_Gameover.prototype.start.__rpgRewind, null, { timeout: 5000 });
  return { frame, game: page.frameLocator(FRAME), writes, list };
}
const box = (frame, sel) => frame.evaluate((s) => [...document.querySelectorAll(s)].map((e) => { const r = e.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; }).filter((r) => r.w && r.h), sel);
const cross = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
const openRewind = async (game) => {
  const btn = game.locator('#_btn_rewind');
  await btn.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true });
  await btn.dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true });
  await expect(game.locator('#_rewind')).toBeVisible();
};
const openHints = async (page, game) => {
  await game.locator('#_sys_btn').tap();
  await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).tap();
  await expect(game.locator('#_hints ._h_navs ._h_step')).toHaveCount(2);
  // Щелчок в той же точке, где был пункт меню, первые 0,35 с гасится (onTap)
  await page.waitForTimeout(400);
};

// Второе поражение подряд в одном бою: плёнка предлагает «Облегчить»
async function secondDefeat(frame, game) {
  const over = () => frame.evaluate(() => { SceneManager._previousClass = Scene_Battle; const s = new Scene_Gameover(); SceneManager._scene = s; s.start(); });
  await over();
  await expect(game.locator('#_rewind ._rw_card')).toHaveCount(4);
  await game.locator('#_rewind ._rw_x').tap();
  await over();
  await expect(game.locator('#_rewind ._rw_ease')).toBeVisible();
}
test('второе поражение: «Облегчить этот бой» целиком на экране и на узком 360, крестик в первой строке', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await secondDefeat(frame, game);
  for (const [width, height] of [[390, 844], [360, 740]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const buttons = await box(frame, '#_rewind ._rw_bar button');
    expect(buttons.length).toBe(3);
    for (const b of buttons) expect([b.l >= 0, b.r <= width, b.b <= height], `${width}×${height}: кнопка ${b.l}–${b.r}, низ ${b.b}`).toEqual([true, true, true]);
    const [x] = await box(frame, '#_rewind ._rw_x');
    const [title] = await box(frame, '#_rewind ._rw_title');
    expect(x.t, 'крестик не упал под текст').toBeLessThan(title.b + 8);
    expect(width - x.r).toBeLessThanOrEqual(20);
  }
});

test('второе поражение лёжа: вкладка «Мои» — под палец, карточки не уходят за низ экрана', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await secondDefeat(frame, game);
  await page.waitForTimeout(150);
  for (const t of await box(frame, '#_rewind ._rw_tab')) expect(t.w).toBeGreaterThanOrEqual(44);
  for (const c of await box(frame, '#_rewind ._rw_card')) expect(c.b, 'низ карточки').toBeLessThanOrEqual(390);
  for (const b of await box(frame, '#_rewind ._rw_bar button')) expect([b.r <= 844, b.b <= 390]).toEqual([true, true]);
  // Подпись под маленьким кадром — не столбик по слову: с прошлым ответом она вырастала до низа экрана и за него
  for (const w of await box(frame, '#_rewind ._rw_when')) { expect(w.h, 'подпись карточки — две строки').toBeLessThanOrEqual(36); expect(w.b).toBeLessThanOrEqual(390); }
});

test('перемотка: первое касание по самой новой карточке только выбирает, второе — возвращает, «До перемотки» записана, и об этом сказано', async ({ page }) => {
  const { frame, game, writes } = await startGame(page);
  await openRewind(game);
  const last = game.locator('#_rewind ._rw_card').last();
  await expect(last).toHaveClass(/_on/);
  await last.tap();
  await page.waitForTimeout(400);
  await expect(game.locator('#_rewind')).toBeVisible();
  expect(await frame.evaluate(() => window.__loaded)).toEqual([]);
  await last.tap();
  await expect(game.locator('#_rewind')).toBeHidden();
  await expect.poll(() => frame.evaluate(() => window.__loaded)).toEqual([4]);
  await expect(game.locator('#_game_note')).toHaveText(/«До перемотки»/);
  expect(writes.at(-1)[2]).toMatchObject({ kind: 'auto', why: 'back' });
});

test('перемотка открыта: P — это «Оставить», а не снимок под ней; ответ виден над плёнкой', async ({ page }) => {
  const { frame, game, writes } = await startGame(page);
  await openRewind(game);
  await expect(game.locator('#_rewind ._rw_card').last()).toHaveClass(/_on/);
  await page.keyboard.press('p');
  await expect.poll(() => writes.map(([m, p]) => [m, p])).toEqual([['POST', '/m3/keep']]);
  await expect(game.locator('#_game_note')).toHaveText(/Теперь это ваш момент/);
  expect(await frame.evaluate(() => Number(getComputedStyle(document.getElementById('_game_note')).zIndex) > Number(getComputedStyle(document.getElementById('_rewind')).zIndex))).toBe(true);
});

test('перемотка: сервер не ответил — «Точки не загрузились» и «Повторить», а не «Точек пока нет»; подписи прошлой точки нет', async ({ page }) => {
  const { game, list } = await startGame(page);
  await openRewind(game);
  await expect(game.locator('#_rewind ._rw_cap b')).toContainText('Слизень');
  await game.locator('#_rewind ._rw_x').tap();
  list.fail = true;
  await openRewind(game);
  await expect(game.locator('#_rewind ._rw_empty')).toContainText('Точки не загрузились');
  await expect(game.locator('#_rewind ._rw_cap')).toBeHidden();
  await expect(game.locator('#_rewind ._rw_go')).toBeHidden();
  list.fail = false;
  await game.locator('#_rewind').getByRole('button', { name: 'Повторить' }).tap();
  await expect(game.locator('#_rewind ._rw_card')).toHaveCount(4);
  await expect(game.locator('#_rewind ._rw_go')).toBeEnabled();
});

test('перемотка: точка не отдалась из-за сбоя — игра на месте, и никто не говорит, что точку «сменили новые»', async ({ page }) => {
  const { frame, game, list } = await startGame(page);
  await openRewind(game);
  list.failPoint = true;
  await game.locator('#_rewind ._rw_go').tap();
  await expect(game.locator('#_game_note')).toHaveText('Момент не загрузился');
  await expect(game.locator('#_rewind')).toBeVisible();
  expect(await frame.evaluate(() => window.__loaded)).toEqual([]);
});

// Ввод движка: время последнего нажатия (date), а clear() его обнуляет, как в rpg_core.js. Меню самой игры — Scene_MenuBase поверх карты
async function withInput(frame) {
  await frame.evaluate(() => {
    const input = { _currentState: {}, _date: 0, get date() { return this._date; }, keyMapper: {}, isPressed: () => false, update() {}, clear() { this._currentState = {}; this._date = 0; } };
    Object.assign(window, { Input: input, Scene_MenuBase: class extends window.Scene_Base {}, $gameParty: { inBattle: () => false, members: () => [], leader: () => null } });
    window.__played = () => { window.Input._date = Date.now() + 5; };
    // Телефон заблокировали или свернули — и вернулись
    window.__away = () => { for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); } };
  });
  await frame.waitForFunction(() => window.Input.clear.__rpgRewind);
}
test('«Где вышли»: поиграли — точка пишется, как бы ни ушли: после меню ⚙, из-под «Скрыть», из меню самой игры, кнопкой «В библиотеку»; с титула — нет', async ({ page }) => {
  const { frame, game, writes } = await startGame(page);
  await withInput(frame);
  const exits = () => writes.filter(([, , b]) => b && b.why === 'exit').length;
  const gear = game.locator('#_sys_btn');
  const away = async (n, how) => { await page.waitForTimeout(100); await frame.evaluate(() => window.__away()); await page.waitForTimeout(250); expect(exits(), how).toBe(n); await page.waitForTimeout(20); await frame.evaluate(() => window.__played()); };
  await frame.evaluate(() => window.__played());
  await gear.tap();
  await gear.tap();
  await away(1, 'открыли и закрыли меню ⚙');
  await frame.evaluate(() => window.__rpgPanic.set(true));
  await away(2, 'скрыли и заблокировали');
  await frame.evaluate(() => { window.__rpgPanic.set(false); });
  await away(3, 'скрыли, вернули и заблокировали');
  await frame.evaluate(() => { SceneManager._stack = [Scene_Map]; SceneManager._scene = new Scene_MenuBase(); });
  await away(4, 'в меню самой игры');
  await frame.evaluate(() => { SceneManager._stack = [Scene_Boot]; });
  await away(4, 'экран загрузки с титула — не игра');
  await frame.evaluate(() => { SceneManager._scene = new Scene_Map(); window.__played(); });
  await gear.tap();
  await game.locator('#_sys_home').tap();
  await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });
  expect(exits(), 'через меню ⚙ в библиотеку').toBe(5);
});

test('момент, пока он отправляется, и его подпись: уход их ждёт; моменту не нашлось места — вместо него пишется «Где вышли»; второе «Отменить» второпях — ни на что', async ({ page }) => {
  const { frame, game, writes, list } = await startGame(page);
  await withInput(frame);
  const moment = game.locator('#_btn_moment');
  // Мест нет: момента не будет, значит, выход обязан записаться
  list.limit = 200;
  await frame.evaluate(() => window.__played());
  await moment.tap();
  await expect(game.locator('#_shot b').first()).toHaveText('Момент не сохранён');
  await frame.evaluate(() => window.__away());
  await expect.poll(() => writes.map(([, , b]) => b && b.why)).toContain('exit');
  list.limit = 0;
  // «Отменить» двумя касаниями подряд
  await moment.tap();
  const undo = game.locator('#_shot:not(._out) ._t_undo');
  await expect(undo).toBeVisible();
  const b = await undo.boundingBox();
  list.slow = 500;
  for (let n = 0; n < 2; n++) { await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(150); }
  await expect(game.locator('#_game_note')).toHaveText('Момент убран');
  await page.waitForTimeout(700);
  await expect(game.locator('#_game_note')).toHaveText('Момент убран');
  expect(writes.filter(([method]) => method === 'DELETE')).toHaveLength(1);
  // Подписали и сразу «назад»: рамка закрывается, когда подпись дошла
  list.slow = 0;
  await moment.tap();
  await game.locator('#_shot:not(._out) ._t_sign').tap();
  await game.locator('#_shot input').fill('У мельницы');
  list.slow = 1200;
  const sent = list.sent;
  await game.locator('#_shot ._t_ok').tap();
  await page.goBack();
  await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 10_000 });
  expect(list.sent, 'подпись дошла раньше, чем закрылась рамка').toBeGreaterThan(sent);
});

test('подпись зависла (сервер молчит): следующий момент всё равно записывается', async ({ page }) => {
  const { frame, game, writes, list } = await startGame(page);
  await withInput(frame);
  const moment = game.locator('#_btn_moment'), moments = () => writes.filter(([, , b]) => b && b.kind === 'mark').length;
  await moment.tap();
  await game.locator('#_shot:not(._out) ._t_sign').tap();
  list.mute = 'PATCH';
  await game.locator('#_shot input').fill('У мельницы');
  await game.locator('#_shot ._t_ok').tap();
  await expect(game.locator('#_shot')).toHaveClass(/_out/);
  await frame.evaluate(() => window.__played());
  await moment.tap();
  await expect.poll(moments).toBe(2);
  await expect(game.locator('#_shot:not(._out) b').first()).toHaveText('Момент сохранён');
});

test('перемотка: закрыли, пока точка грузилась, — игра остаётся, где была, и «До перемотки» не пишется; нажали на другой вкладке ещё раз — загрузка одна', async ({ page }) => {
  const { frame, game, writes, list } = await startGame(page);
  const loaded = () => frame.evaluate(() => window.__loaded);
  const go = game.locator('#_rewind ._rw_go');
  await openRewind(game);
  await expect(go).toBeEnabled();
  list.slow = 700;
  await go.tap();
  await game.locator('#_rewind ._rw_x').tap();
  await page.waitForTimeout(1100);
  expect([await loaded(), writes.length]).toEqual([[], 0]);
  await openRewind(game);
  await expect(go).toBeEnabled();
  await go.tap();
  await game.locator('#_rewind ._rw_tab', { hasText: 'Мои' }).tap();
  await expect(go).toBeEnabled();
  await go.tap();
  await expect(game.locator('#_rewind')).toBeHidden();
  await page.waitForTimeout(900);
  expect(await loaded(), 'туда, что нажали последним').toEqual([3]);
  expect(writes.filter(([, , b]) => b && b.why === 'back')).toHaveLength(1);
});

test('поражение, а список точек не пришёл: «Повторить», а не голый экран «Игра окончена»', async ({ page }) => {
  const { frame, game, list } = await startGame(page);
  list.fail = true;
  await frame.evaluate(() => { const s = new Scene_Gameover(); SceneManager._scene = s; s.start(); });
  await expect(game.locator('#_rewind ._rw_again')).toBeVisible();
  list.fail = false;
  await game.locator('#_rewind ._rw_again').tap();
  await expect(game.locator('#_rewind ._rw_card').first()).toBeVisible();
});

test('подпись к моменту: касание мимо записывает её и не нажимает то, что под пальцем', async ({ page }) => {
  const { frame, game, writes } = await startGame(page);
  await game.locator('#_btn_moment').tap();
  await expect(game.locator('#_shot:not(._out)')).toBeVisible();
  await game.locator('#_shot ._t_sign').tap();
  await game.locator('#_shot input').fill('Перед перевалом');
  // Палец — на кнопке «перемотка»: она не должна сработать
  const [r] = await box(frame, '#_btn_rewind');
  const host = await page.locator(FRAME).boundingBox();
  await page.touchscreen.tap(host.x + (r.l + r.r) / 2, host.y + (r.t + r.b) / 2);
  await expect(game.locator('#_shot')).toHaveClass(/_out/);
  await expect.poll(() => writes.filter(([m]) => m === 'PATCH').map(([, , b]) => b)).toEqual([{ label: 'Перед перевалом' }]);
  await expect(game.locator('#_rewind')).toHaveCount(0);
});

test('первый запуск: карточка «клавиши» не ложится на плашку после P, а приходит после неё', async ({ page }) => {
  // Карточка приходит через 1,5 с после начала игры — здесь позже, чтобы P всегда успевал раньше неё
  await page.addInitScript(() => { if (window === window.top) return; const later = window.setTimeout; window.setTimeout = (fn, ms, ...rest) => later(fn, ms === 1500 ? 9000 : ms, ...rest); });
  const { game } = await startGame(page);
  await game.locator('#_btn_moment').tap();
  await expect(game.locator('#_shot:not(._out)')).toBeVisible();
  await game.locator('#_shot ._t_sign').tap();
  await page.waitForTimeout(9500);
  await expect(game.locator('#_keys')).toHaveCount(0);
  await game.locator('#_shot ._t_edit button').filter({ hasText: 'Отмена' }).tap();
  await expect(game.locator('#_keys')).toBeVisible();
});

test('P в бою лёжа: плашка кадра не дотягивается до кнопки A, а её пояснение не обрезано', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await page.setViewportSize({ width: 844, height: 390 });
  // Точка перед боем уже есть: P в бою оставит её в «Моих» — у этой плашки самый длинный текст
  await frame.waitForFunction(() => !!window.BattleManager.setup.__rpgRewind, null, { timeout: 4000 });
  await frame.evaluate(() => window.BattleManager.setup(7));
  await frame.evaluate(() => { SceneManager._scene = new Scene_Battle(); window.$gameParty = { inBattle: () => true }; });
  await game.locator('#_btn_moment').tap();
  await expect(game.locator('#_shot:not(._out) b').first()).toHaveText('Кадр сохранён в картинки');
  await expect(game.locator('#_shot ._s1')).toContainText('Начало боя');
  expect(await frame.evaluate(() => { const e = document.querySelector('#_shot ._s1'); return e.scrollHeight - e.clientHeight; }), 'пояснение целиком').toBeLessThanOrEqual(1);
  const [shot] = await box(frame, '#_shot');
  const [a] = await box(frame, '#_btn_a');
  expect(shot.b, 'плашка выше кнопки A').toBeLessThanOrEqual(a.t);
});

test('P лёжа, картинка на весь экран: плашка встаёт слева от кнопок угла — «скрыть», «момент» и «перемотка» под ⚙ видны и нажимаются; подпись — там же, и «скрыть» прячет сразу и её', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await frame.evaluate(() => window.__toggleRpgStretch());
  const corner = ['#_btn_hide', '#_btn_moment', '#_btn_rewind', '#_sys_btn', '#_btn_keys'];
  await expect.poll(async () => (await box(frame, '#_btn_hide'))[0].t).toBe(64);
  await game.locator('#_btn_moment').tap();
  const shot = game.locator('#_shot:not(._out)');
  await expect(shot).toBeVisible();
  const free = async () => { const [s] = await box(frame, '#_shot'); for (const sel of corner) expect(cross(s, (await box(frame, sel))[0]), sel).toBe(false); };
  await free();
  for (const sel of corner.slice(0, 3)) await expect(game.locator(sel)).toBeVisible();
  await shot.locator('._t_sign').tap();
  await expect(shot.locator('input')).toBeVisible();
  await free();
  // Пишут подпись — касание мимо плашки её записывает; попали в «скрыть» — ещё и прячет, второго касания не надо
  const [eye] = await box(frame, '#_btn_hide');
  await page.touchscreen.tap((eye.l + eye.r) / 2, (eye.t + eye.b) / 2);
  await expect(game.locator('#_panic')).toBeVisible();
  await expect(shot).toBeHidden();
});

test('«Подсказки»: ответ на вопрос виден сразу, без прокрутки', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await openHints(page, game);
  const ask = game.locator('#_hints ._h_ask');
  await ask.getByRole('textbox').fill('Где ключ?');
  await ask.getByRole('button', { name: 'Спросить' }).tap();
  await expect(ask.locator('._h_said')).toHaveText('Ключ лежит под вазой у двери.');
  await expect.poll(async () => { const [s] = await box(frame, '#_hints ._h_ans'); const [b] = await box(frame, '#_hints ._h_body'); return s.t >= b.t && s.b <= b.b; }, 'ответ целиком на экране').toBe(true);
});

test('«Подсказки»: нажатие на ручку раскрывает шторку, а не файл, который окажется под пальцем', async ({ page }) => {
  const docs = Array.from({ length: 30 }, (_, i) => ({ name: `note-${i}.txt`, rel: `note-${i}.txt` }));
  const { frame, game } = await startGame(page, { hints: { docs } });
  await openHints(page, game);
  await frame.evaluate(() => { document.querySelector('#_hints ._h_body').scrollTop = 900; });
  const handle = game.locator('#_hints ._h_handle');
  await handle.tap();
  await expect(game.locator('#_hints')).toHaveClass(/_full/);
  await page.waitForTimeout(400);
  // Открылся бы файл — вместо разделов была бы его страница с «‹ Подсказки»
  await expect(game.locator('#_hints ._h_navs')).toHaveCount(1);
  await expect(handle).toHaveAttribute('aria-label', 'Свернуть');
  await handle.tap();
  await expect(game.locator('#_hints')).not.toHaveClass(/_full/);
  await expect(handle).toHaveAttribute('aria-label', 'Развернуть');
});

test('«Подсказки»: ручку потянули вверх и отпустили на полпути — картинка той же величины, а не крошечная', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await openHints(page, game);
  const look = async () => [(await box(frame, '#GameCanvas'))[0], (await box(frame, '#_hints'))[0]];
  const was = await look();
  const [h] = await box(frame, '#_hints ._h_handle');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y ? [{ x: (h.l + h.r) / 2, y }] : [] });
  const y = (h.t + h.b) / 2;
  await touch('touchStart', y);
  for (let d = 20; d <= 100; d += 20) { await touch('touchMove', y - d); await page.waitForTimeout(40); }
  expect((await look())[1].h, 'шторка идёт за пальцем').toBeGreaterThan(was[1].h + 50);
  await touch('touchEnd');
  await expect.poll(look).toEqual(was);
});

test('лёжа рядом с полосой «Играть вместе»: плашка после P стоит на картинке, а не под полосой; подпись к моменту — тоже; свернули комнату — круг левее плашки, а не на кнопках пульта', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await game.locator('#_sys_btn').tap();
  await game.locator('#_sys_together').tap();
  await expect(page.locator('.tg-panel .tg-code')).toBeVisible({ timeout: 10_000 });
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('.tg-panel')).toHaveClass(/\bstrip\b/);
  await frame.evaluate(() => window.__rpgMarkPad.shot());
  const toast = game.locator('#_shot');
  await expect(toast).toBeVisible();
  const free = async () => { const [b] = await box(frame, '#_shot'); return b.l >= 0 && b.r <= 844 - 320; };
  expect(await free(), 'плашка левее полосы').toBe(true);
  await toast.locator('._t_sign').tap();
  await expect(toast.locator('input')).toBeFocused();
  expect(await free(), 'с полем подписи — тоже').toBe(true);
  // Комнату свернули: плашка снова в чёрной полосе у ⚙, под ней — Z, X, A и ». Круг встаёт левее неё
  await toast.locator('._t_no').tap();
  await page.locator('.tg-panel .tg-x').tap();
  await expect(page.locator('.tg-badge')).toBeVisible();
  await expect(toast).toHaveClass(/\b_out\b/);
  await frame.evaluate(() => window.__rpgMarkPad.shot());
  await expect(toast).toHaveClass(/\b_col\b/);
  const badge = async () => { const b = await page.locator('.tg-badge').boundingBox(); return { l: b.x, t: b.y, r: b.x + b.width, b: b.y + b.height }; };
  const [plate] = await box(frame, '#_shot');
  await expect.poll(async () => (await badge()).r).toBeLessThanOrEqual(plate.l);
  for (const id of ['#_btn_skip', '#_btn_a', '#_btn_x', '#_btn_z']) expect(cross(await badge(), (await box(frame, id))[0]), id).toBe(false);
});

test('«Подсказки» во весь экран: ⚙ не лежит на крестике; свернули или закрыли — ⚙ на месте', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await openHints(page, game);
  const handle = game.locator('#_hints ._h_handle');
  await handle.tap();
  await expect(game.locator('#_hints')).toHaveClass(/_full/);
  await page.waitForTimeout(400);
  const [x] = await box(frame, '#_hints ._h_x');
  const hit = await frame.evaluate(([l, t, w, h]) => [[0.5, 0.15], [0.5, 0.5], [0.85, 0.5]].map(([a, b]) => !!document.elementFromPoint(l + w * a, t + h * b).closest('#_hints ._h_x')), [x.l, x.t, x.w, x.h]);
  expect(hit, 'весь крестик — крестик').toEqual([true, true, true]);
  await expect(game.locator('#_sys_btn')).toBeHidden();
  await handle.tap();
  await expect(game.locator('#_sys_btn')).toBeVisible();
  await handle.tap();
  await expect(game.locator('#_sys_btn')).toBeHidden();
  await game.locator('#_hints ._h_x').tap();
  await expect(game.locator('#_hints')).toBeHidden();
  await expect(game.locator('#_sys_btn')).toBeVisible();
});

const setGoal = (frame, name) => frame.evaluate((n) => window.__rpgGoal.set({ map: 1, ev: 3, name: n }), name);
test('метка «Куда идти» на 360: имя места не рвётся, кнопки под палец и на экране', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await setGoal(frame, 'Снежный перевал');
  await expect(game.locator('#_goal ._g_plate')).toBeVisible();
  const [name] = await box(frame, '#_goal ._g_t b');
  expect(name.h, 'имя — одной строкой').toBeLessThan(24);
  for (const b of await box(frame, '#_goal ._g_plate button')) { expect(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(44); expect(b.r).toBeLessThanOrEqual(360); }
});

test('метка «Куда идти» и плашка после P: одна под другой, лёжа — рядом', async ({ page }) => {
  const { frame, game } = await startGame(page);
  const apart = async (what) => { const [[p], [s]] = await Promise.all([box(frame, '#_goal ._g_plate'), box(frame, '#_shot')]); expect(cross(p, s), what).toBe(false); };
  await page.setViewportSize({ width: 360, height: 740 });
  await setGoal(frame, 'Снежный перевал');
  await expect(game.locator('#_goal ._g_plate')).toBeVisible();
  // Не один раз: первая плашка появляется сразу, повторная — проявляется из прозрачной, и место под неё считалось как без неё
  for (const what of ['первая', 'повторная', 'третья']) {
    await game.locator('#_btn_moment').tap();
    await expect(game.locator('#_shot:not(._out)')).toBeVisible();
    await apart(`${what} плашка после P и плашка цели — одна под другой`);
    await game.locator('#_shot ._t_undo').tap();
    await expect(game.locator('#_shot')).toBeHidden();
  }
  // Лёжа плашка — полосой сбоку: длинная метка на это время короче и остаётся вверху, а не съезжает на середину игры
  await page.setViewportSize({ width: 844, height: 390 });
  await setGoal(frame, 'Снежный перевал за старой мельницей');
  await page.waitForTimeout(400);
  const [wide] = await box(frame, '#_goal ._g_plate');
  await game.locator('#_btn_moment').tap();
  await expect(game.locator('#_shot._col:not(._out)')).toBeVisible();
  await apart('лёжа: метка не заходит на плашку сбоку');
  expect((await box(frame, '#_goal ._g_plate'))[0].t, 'метка осталась вверху').toBe(wide.t);
});

test('метка «Куда идти»: в разговоре её нет, после него — снова', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await setGoal(frame, 'Снежный перевал');
  const plate = game.locator('#_goal ._g_plate');
  await expect(plate).toBeVisible();
  // Свежепоставленная 3 с видна и посреди разговора: нажатие «Показать путь» не пропало
  await page.waitForTimeout(3200);
  await frame.evaluate(() => { window.__busy = true; });
  await expect(plate).toBeHidden();
  await frame.evaluate(() => { window.__busy = false; });
  await expect(plate).toBeVisible();
});

// Окно числа игры открыто, и цифры уже встречались в тексте
async function openCode(page, frame, game) {
  await frame.evaluate((id) => {
    localStorage.setItem(`rpgfix_digits_${id}`, JSON.stringify([{ n: ['4821'], t: 'Код от сундука — 4821', m: 'Деревня', at: Date.now() }]));
  }, GAME);
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/code`), (route) => route.fulfill({ json: { seen: [] } }));
  await page.setViewportSize({ width: 844, height: 390 });
  await frame.waitForFunction(() => !!Game_Interpreter.prototype.setupNumInput.__rpgCode, null, { timeout: 4000 });
  await frame.evaluate(() => {
    const list = [{ code: 103, indent: 0, parameters: [5, 4] }, { code: 111, indent: 0, parameters: [1, 5, 0, 4821, 0] }];
    const win = { visible: true, openness: 255, active: true, width: 200, height: 72, worldTransform: { tx: 308, ty: 360 } };
    Object.assign(window.$gameMessage, { numInputVariableId: () => 5 });
    window.SceneManager._scene._numberInputWindow = win;
    window.Game_Interpreter.prototype.setupNumInput.call({ _list: list, _index: 0 });
  });
  await game.locator('#_codehelp ._ch_q').tap();
  await expect(game.locator('#_codehelp ._ch_line')).toContainText('Код от сундука');
  await page.waitForTimeout(300);
}
test('помощь с кодом: под найденной строкой нет «цифр не нашлось»', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await openCode(page, frame, game);
  await expect(game.locator('#_codehelp')).not.toContainText('не нашлось', { useInnerText: true });
});

test('помощь с кодом лёжа: окошко не ложится на число, которое набирают', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await openCode(page, frame, game);
  // «Показать ответ»: с предупреждением окошко выше всего
  await game.locator('#_codehelp ._ch_btn').first().tap();
  await page.waitForTimeout(400);
  const num = await frame.evaluate(() => { const r = Graphics._canvas.getBoundingClientRect(), k = r.width / 816; return { l: r.left + 308 * k, t: r.top + 360 * k, r: r.left + 508 * k, b: r.top + 432 * k }; });
  const [help] = await box(frame, '#_codehelp ._ch_box');
  expect(cross(help, num), 'окошко не на окне числа').toBe(false);
  expect([help.t >= 0, help.b <= 390], 'и целиком на экране').toEqual([true, true]);
});
