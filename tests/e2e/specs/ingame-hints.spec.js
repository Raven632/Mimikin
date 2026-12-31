import { test, expect, openLibrary, openGame } from '../fixtures.js';

// Помощь в самой игре (rpg-fixes): «В самой игре» в ⚙ «Подсказки» (значки у выбора, «Сцена рядом»), строка «Сцена рядом»
// на карте с невиденной сценой и «Облегчить этот бой» после второго проигрыша. Демо-игра — не RPG Maker: то немногое от
// движка, что читают эти части, кладём в страницу сами; панели, стили, rpg-fixes и cheats.js — настоящие, с сервера игр
const FRAME = '.game-frame iframe';
const GAME = 'Ember_and_Frost';

async function startGame(page, { state = { chosen: [], sceneCes: [], unseenMaps: [] }, marks = [] } = {}) {
  const posts = [];
  const asked = [];
  await page.route(new RegExp(`:3001/marks/[^/]+/${GAME}(/[^?]*)?(\\?.*)?$`), (route) => {
    const req = route.request();
    const rest = new URL(req.url()).pathname.split(`/${GAME}`)[1] || '';
    if (req.method() !== 'GET') {
      if (!rest) posts.push(req.postDataJSON());
      return route.fulfill({ json: rest ? { success: true } : { id: `p${posts.length}` } });
    }
    if (!rest) return route.fulfill({ json: marks });
    if (/\/thumb$/.test(rest)) return route.fulfill({ status: 404, body: '' });
    const one = marks.find((m) => `/${m.id}` === rest);
    return one ? route.fulfill({ json: { value: one.value } }) : route.fulfill({ status: 404, json: { error: 'not-found' } });
  });
  await page.route(new RegExp(`:3001/journal/[^/]+/${GAME}`), (route) => route.fulfill({ json: { id: 'j1' } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/state(\\?.*)?$`), (route) => { asked.push(Date.now()); return route.fulfill({ json: state }); });
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}(\\?.*)?$`), (route) => route.fulfill({ json: {
    docs: [{ name: 'readme.txt', rel: 'readme.txt' }], guides: [], note: '',
  } }));
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  // Движок в миниатюре — пока rpg-fixes ещё ставит свои перехваты (первые 30 с после загрузки)
  await frame.evaluate(() => {
    // Сцены движка — функции, как в MV и MZ: своя сцена загрузки rpg-fixes (inLoadScene) зовёт Scene_Base.apply
    function Scene_Base() {}
    Scene_Base.prototype.start = function () {};
    Object.assign(window, {
      Scene_Base, Scene_Map: class extends Scene_Base {}, Scene_Battle: class extends Scene_Base {}, Scene_Gameover: class extends Scene_Base {}, Scene_Boot: class {},
      SceneManager: { _scene: null, _nextScene: null, _sceneStarted: true },
      DataManager: { isDatabaseLoaded: () => true, makeSaveContents: () => ({}) },
      JsonEx: { stringify: JSON.stringify, parse: JSON.parse },
      $gameMap: { mapId: () => window.__map, displayName: () => `Карта ${window.__map}`, isEventRunning: () => false, _interpreter: {} },
      $gamePlayer: { isTransferring: () => false }, $gameScreen: { brightness: () => 255 },
      $gameMessage: { isBusy: () => !!window.__busy, hasText: () => false, isChoice: () => false },
      $gameSystem: { playtime: () => 60, _saveCount: 0 }, $gameTroop: { _troopId: 7 },
      BattleManager: { processVictory() {} }, Game_BattlerBase: class {}, __map: 1,
    });
    window.SceneManager._scene = new window.Scene_Map();
  });
  // Перехваты встали (их ставят раз в 500 мс)
  await frame.waitForFunction(() => !!window.Scene_Map.prototype.start.__rpgRewind && !!window.Scene_Gameover.prototype.start.__rpgRewind, null, { timeout: 5000 });
  return { frame, game: page.frameLocator(FRAME), posts, asked };
}

// Новая карта: сцена карты запускается, rpg-fixes смотрит её через 1,2 с (после затемнения перехода)
const enterMap = (frame, id) => frame.evaluate((n) => {
  window.__map = n;
  const scene = new window.Scene_Map();
  window.SceneManager._scene = scene;
  scene.start();
}, id);

test('подсказки: «В самой игре ›» — шаг со значками у выбора тремя уровнями (по умолчанию «Опасные»), «Сцена рядом» и нажатием на имя; запоминается на игру', async ({ page }) => {
  const { frame, game } = await startGame(page);
  await game.locator('#_sys_btn').click();
  await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).click();
  // Первый экран: «Куда идти ›» и «В самой игре ›» — строками-шагами, памятки автора — строками ниже
  await expect(game.locator('#_hints ._h_step', { hasText: 'Куда идти' })).toContainText('бесплатно');
  await expect(game.locator('#_hints ._h_step', { hasText: 'readme.txt' })).toHaveCount(1);
  await game.locator('#_hints ._h_step', { hasText: 'В самой игре' }).click();
  await expect(game.locator('#_hints ._h_hback')).toHaveText('Подсказки');
  const set = game.locator('#_hints ._h_set');
  await expect(set.locator('h3')).toHaveText('В самой игре');
  const seg = set.getByRole('radiogroup', { name: 'Значки у вариантов выбора' });
  await expect(seg.getByRole('radio')).toHaveText(['Выкл', 'Опасные', 'Все']);
  await expect(seg.getByRole('radio', { name: 'Опасные' })).toHaveAttribute('aria-checked', 'true');
  await expect(set.locator('._h_sub').first()).toContainText('конец игры, возврат к титулу или бой');
  // «Сцена рядом» по умолчанию выключена: она для того, кто хочет найти всё, — включает сам
  const near = set.getByRole('switch', { name: 'Сцена рядом' });
  await expect(near).toHaveAttribute('aria-checked', 'false');
  const look = await frame.evaluate(() => {
    const css = (sel) => getComputedStyle(document.querySelector(sel));
    const on = document.querySelector('#_hints ._h_seg button._on');
    return {
      seg: [css('#_hints ._h_seg').borderTopLeftRadius, css('#_hints ._h_seg').borderTopColor],
      on: [getComputedStyle(on).color, getComputedStyle(on).backgroundColor, getComputedStyle(on).boxShadow.includes('201, 168, 76')],
      sw: [css('#_hints ._h_sw').width, css('#_hints ._h_sw').height],
      font: css('#_hints ._h_seg button').fontFamily.replace(/["']/g, '').split(',')[0].trim(),
    };
  });
  expect(look).toEqual({
    seg: ['6px', 'rgba(201, 168, 76, 0.3)'], on: ['rgb(224, 191, 102)', 'rgba(201, 168, 76, 0.08)', true],
    sw: ['44px', '24px'], font: 'MimikinUI',
  });
  await seg.getByRole('radio', { name: 'Все' }).click();
  await expect(seg.getByRole('radio', { name: 'Все' })).toHaveAttribute('aria-checked', 'true');
  await expect(seg.getByRole('radio', { name: 'Опасные' })).toHaveAttribute('aria-checked', 'false');
  await expect(set.locator('._h_sub').first()).toContainText('Немного раскрывает сюжет');
  await near.click();
  await expect(near).toHaveAttribute('aria-checked', 'true');
  // Мышь по переключателю не забирает фокус у игры: пробел, которым листают реплики, не выключит его обратно
  await page.keyboard.press('Space');
  await expect(near).toHaveAttribute('aria-checked', 'true');
  // Включённый переключатель — золотой, как .set-toggle библиотеки
  expect(await frame.evaluate(() => getComputedStyle(document.querySelector('#_hints ._h_tog._on ._h_sw')).borderTopColor)).toBe('rgb(201, 168, 76)');
  await page.screenshot({ path: 'e2e/report/ingame-hints-panel.png' });
  const saved = await frame.evaluate((id) => JSON.parse(localStorage.getItem(`rpgfix_game_${id}`) || '{}'), GAME);
  expect([saved.choiceBadges, saved.sceneNear]).toEqual(['all', true]);
  // «‹ Подсказки» — к первому экрану; открыли снова — то же
  await game.locator('#_hints ._h_hback').click();
  await expect(game.locator('#_hints ._h_step', { hasText: 'В самой игре' })).toBeVisible();
  await game.locator('#_hints ._h_x').click();
  await game.locator('#_sys_btn').click();
  await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).click();
  await game.locator('#_hints ._h_step', { hasText: 'В самой игре' }).click();
  await expect(set.getByRole('radio', { name: 'Все' })).toHaveAttribute('aria-checked', 'true');
  await expect(set.getByRole('switch', { name: 'Сцена рядом' })).toHaveAttribute('aria-checked', 'true');
});

test('«Сцена рядом»: на карте с невиденной сценой — одна тихая строка без названия; второй раз на ту же карту — нет; поверх реплики — после неё', async ({ page }) => {
  // Одних пауз здесь на двадцать секунд
  test.setTimeout(60_000);
  const { frame, game, asked } = await startGame(page, { state: { chosen: [['Что делать?', 'Драться']], sceneCes: [4], unseenMaps: [3, 5, 6] } });
  await expect.poll(() => asked.length, { message: 'состояние прохождения спрошено, когда игра на экране' }).toBeGreaterThan(0);
  const note = game.locator('#_game_note');
  // Выключена по умолчанию: на карте с невиденной сценой — ничего, пока не включили в «Подсказках»
  await enterMap(frame, 6);
  await page.waitForTimeout(2500);
  await expect(note).toBeHidden();
  await game.locator('#_sys_btn').click();
  await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).click();
  await game.locator('#_hints ._h_step', { hasText: 'В самой игре' }).click();
  await game.locator('#_hints').getByRole('switch', { name: 'Сцена рядом' }).click();
  await expect(game.locator('#_hints').getByRole('switch', { name: 'Сцена рядом' })).toHaveAttribute('aria-checked', 'true');
  // × встал туда, где была ⚙: её нажатие 0,35 с гасит следующий щелчок в той же точке (onTap) — человек так быстро не нажимает
  await page.waitForTimeout(400);
  await game.locator('#_hints ._h_x').click();
  await expect(game.locator('#_hints')).toBeHidden();
  await enterMap(frame, 2);
  await page.waitForTimeout(1800);
  await expect(note).toBeHidden();
  await enterMap(frame, 3);
  await expect(note).toBeVisible({ timeout: 4000 });
  await expect(note).toHaveText('Здесь есть сцена, которую вы ещё не видели');
  await expect(note).toBeHidden({ timeout: 6000 });
  await enterMap(frame, 4);
  await page.waitForTimeout(1800);
  await enterMap(frame, 3);
  await page.waitForTimeout(2500);
  await expect(note).toBeHidden();
  // Идёт разговор — строка ждёт его конца
  await frame.evaluate(() => { window.__busy = true; });
  await enterMap(frame, 5);
  await page.waitForTimeout(2500);
  await expect(note).toBeHidden();
  await frame.evaluate(() => { window.__busy = false; });
  await expect(note).toBeVisible({ timeout: 4500 });
  await expect(note).toHaveText('Здесь есть сцена, которую вы ещё не видели');
  // Раз на карту — и после перезапуска вкладкой: показанные карты в sessionStorage
  expect(await frame.evaluate((id) => JSON.parse(sessionStorage.getItem(`rpgfix_near_${id}`) || '[]'), GAME)).toEqual([3, 5]);
  // Выключили в «Подсказках» — нет и на новой карте с невиденной сценой (6 ещё не показывали: тогда было выключено)
  await expect(note).toBeHidden({ timeout: 6000 });
  await game.locator('#_sys_btn').click();
  await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).click();
  await game.locator('#_hints ._h_step', { hasText: 'В самой игре' }).click();
  await game.locator('#_hints').getByRole('switch', { name: 'Сцена рядом' }).click();
  await expect(game.locator('#_hints').getByRole('switch', { name: 'Сцена рядом' })).toHaveAttribute('aria-checked', 'false');
  // × встал туда, где была ⚙: её нажатие 0,35 с гасит следующий щелчок в той же точке (onTap) — человек так быстро не нажимает
  await page.waitForTimeout(400);
  await game.locator('#_hints ._h_x').click();
  await expect(game.locator('#_hints')).toBeHidden();
  await enterMap(frame, 6);
  await page.waitForTimeout(2500);
  await expect(note).toBeHidden();
});

test('второй проигрыш в том же бою: плёнка предлагает «Облегчить этот бой» — сначала момент «До облегчения», потом облегчает этот отряд', async ({ page }) => {
  const now = Date.now();
  const marks = [
    { id: 'm1', kind: 'auto', why: 'map', label: '', map: 'Таверна', at: now - 30 * 60e3, thumb: false, value: '{"a":1}' },
    { id: 'm3', kind: 'auto', why: 'battle', label: 'Слизень', map: 'Подвал', at: now - 3 * 60e3, thumb: false, value: '{"before":"battle"}', line: 'L1', playtime: 600 },
  ];
  const { frame, game, posts } = await startGame(page, { marks });
  // Загрузка сейва в миниатюре: своя сцена загрузки, объекты игры из сейва, потом карта. Что загрузили — в __loaded
  await frame.evaluate(() => {
    window.__loaded = [];
    Object.assign(window.SceneManager, { goto(Cls) { const scene = new Cls(); this._scene = scene; scene.start(); }, clearStack() {} });
    Object.assign(window.DataManager, { createGameObjects() {}, extractSaveContents(c) { if (window.__badSave) throw new Error('bad save'); window.__loaded.push(c); } });
  });
  const rewind = game.locator('#_rewind');
  const ease = rewind.getByRole('button', { name: 'Облегчить этот бой' });
  const over = () => frame.evaluate(() => {
    window.SceneManager._previousClass = window.Scene_Battle;
    const scene = new window.Scene_Gameover();
    window.SceneManager._scene = scene;
    scene.start();
  });
  await over();
  await expect(rewind.locator('._rw_title')).toHaveText('Перемотать назад?');
  await expect(rewind.locator('._rw_card')).toHaveCount(2);
  await expect(ease).toBeHidden();
  await rewind.locator('._rw_x').click();
  // Проигрыш не в бою (событие с «Игра окончена») — не в счёт
  await frame.evaluate(() => { window.SceneManager._previousClass = window.Scene_Map; const s = new window.Scene_Gameover(); window.SceneManager._scene = s; s.start(); });
  await expect(rewind.locator('._rw_title')).toHaveText('Перемотать назад?');
  await expect(ease).toBeHidden();
  await rewind.locator('._rw_x').click();
  await over();
  await expect(ease).toBeVisible();
  await expect(rewind.locator('._rw_sub')).toContainText('Второе поражение');
  await expect(rewind.locator('._rw_cap b')).toHaveText('Перед боем: Слизень');
  await page.screenshot({ path: 'e2e/report/ingame-ease.png' });
  await ease.click();
  await expect(rewind).toBeHidden();
  await expect.poll(() => frame.evaluate(() => window.__rpgCheats && window.__rpgCheats.actions.mode.easyTroop)).toBe(7);
  expect(await frame.evaluate(() => window.__loaded)).toEqual([{ before: 'battle' }]);
  // «До облегчения» — точка перемотки «перед читом», а не свой момент: не в «Моих» и не в лимите 200
  const moment = posts.find((p) => p.why === 'cheat');
  expect(moment).toMatchObject({ kind: 'auto', why: 'cheat', label: 'До облегчения', value: '{"before":"battle"}', parent: 'm3', line: 'L1', map: 'Подвал' });
  // Победа над этим отрядом — облегчение снято, счёт проигрышей тоже
  await frame.evaluate(() => window.BattleManager.processVictory());
  expect(await frame.evaluate(() => window.__rpgCheats.actions.mode.easyTroop)).toBe(0);
  expect(await frame.evaluate((id) => JSON.parse(sessionStorage.getItem(`rpgfix_over_${id}`) || '{}'), GAME)).toEqual({});
  // Сейв перед боем не загрузился — игра осталась, где была: облегчение не остаётся висеть до победы
  await frame.evaluate(() => { window.__badSave = true; });
  await over();
  await rewind.locator('._rw_x').click();
  await over();
  await ease.click();
  await expect(game.locator('#_game_note')).toHaveText('Момент не загрузился');
  expect(await frame.evaluate(() => window.__rpgCheats.actions.mode.easyTroop)).toBe(0);
});

test('подсказки: перевод памяток автора — кнопка с ценой, ход, потом «Перевод | Оригинал» (сервер подменён: нейросеть не вызывается)', async ({ page }) => {
  let started = 0;
  let ready = false;
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/doc-tl(\\?.*)?$`), (route) => {
    if (route.request().method() === 'POST') { started++; ready = true; return route.fulfill({ json: { docs: {}, state: 'running', done: 1, total: 2 } }); }
    return route.fulfill({ json: ready ? { docs: { 'readme.txt': { need: true, done: true } }, state: 'idle', done: 0, total: 0 }
      : { docs: { 'readme.txt': { need: true, done: false } }, state: 'idle', done: 0, total: 0, price: { files: 1, chars: 3000, usd: 0.004, sec: 12 } } });
  });
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/doc\\?f=readme.txt.*$`), (route) => route.fulfill({ json: {
    name: 'readme.txt', text: '操作: Zキーで決定\n暗証番号は4821', tl: { text: 'Controls: Z to confirm\nThe PIN is 4821', skipped: 1, cut: false, engine: 'm' },
  } }));
  const { game } = await startGame(page);
  await game.locator('#_sys_btn').click();
  await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).click();
  const go = game.locator('#_hints ._h_tl ._h_back');
  await expect(go).toHaveText(/Перевести заметки автора — около 0,4 ¢/);
  await go.click();
  await expect(game.locator('#_hints ._h_tl')).toContainText('Перевожу: 1 из 2');
  expect(started).toBe(1);
  await game.locator('#_hints ._h_row', { hasText: 'readme.txt' }).click();
  await expect(game.locator('#_hints ._h_text')).toHaveText(/The PIN is 4821/);
  await expect(game.locator('#_hints ._h_sub')).toHaveText('Не переведено строк: 1');
  await game.locator('#_hints ._h_seg button', { hasText: 'Оригинал' }).click();
  await expect(game.locator('#_hints ._h_text')).toHaveText(/暗証番号は4821/);
});
