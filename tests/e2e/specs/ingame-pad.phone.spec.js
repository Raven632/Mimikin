import { test, expect, openLibrary } from '../fixtures.js';

// Телефон: пульт на картинке игры и кнопка «скрыть» (rpg-fixes: setupTouchControls, look; setupPanic, setupTwoFingers). Демо-игра — не
// RPG Maker: холст 816×624 и окна движка (реплика, список) кладём в страницу сами. Пальцы — через CDP: настоящие касания браузера
const FRAME = '.game-frame iframe';
const LAND = { width: 844, height: 390 };

async function startGame(page) {
  await page.addInitScript(() => { try { localStorage.setItem('rpgfix_keys_seen', '1'); localStorage.setItem('rpgfix_gestures_seen', '1'); } catch { /* чужое окно */ } });
  await page.route(/\/api\/handoff\/now\?/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { game: null } }) : route.fallback()));
  await openLibrary(page);
  await page.locator('.library > .game-card').filter({ hasText: 'Ember & Frost' }).first().locator('.card-title').tap();
  await expect(page.locator('#modal-title')).toHaveText('Ember & Frost');
  await page.locator('#modal-play-btn').tap();
  const game = page.frameLocator(FRAME);
  await expect(game.locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.id = 'GameCanvas'; cv.width = 816; cv.height = 624;
    cv.style.background = '#3f6b3a';
    document.body.appendChild(cv);
    document.getElementById('demo-game').style.display = 'none';
    class Win { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height, padding: 18, openness: 255, visible: true, active: false, pause: true }); } isOpen() { return this.openness >= 255; } }
    class Window_Selectable extends Win {}
    class Scene_Map {}
    class Scene_Battle {}
    const input = { _currentState: {}, keyMapper: { 13: 'ok', 37: 'left', 38: 'up', 39: 'right', 40: 'down', 88: 'cancel', 90: 'ok' }, update() {}, clear() { this._currentState = {}; }, isPressed(k) { return !!this._currentState[k]; } };
    // Стрелка доходит до движка его же обработчиком клавиш
    for (const [type, on] of [['keydown', true], ['keyup', false]]) document.addEventListener(type, (e) => { const k = input.keyMapper[e.keyCode]; if (k) input._currentState[k] = on; });
    // say — окно реплики: 'low', 'top' или ''; list — открытый список: [x, y, ширина, высота]; battle — сцена боя
    window.__show = ({ say = '', list = null, battle = false } = {}) => {
      const msg = new Win(0, say === 'top' ? 0 : 444, 816, 180);
      if (!say) msg.openness = 0;
      const lists = list ? [Object.assign(new Window_Selectable(...list), { active: true })] : [];
      const scene = battle ? new Scene_Battle() : new Scene_Map();
      Object.assign(scene, { _messageWindow: msg, _choiceListWindow: lists[0], _windowLayer: { x: 0, y: 0, visible: true, children: [msg, ...lists] } });
      window.SceneManager._scene = scene;
      window.$gameMessage = { isBusy: () => !!say, hasText: () => !!say, allText: () => 'Bread is still warm.', isChoice: () => !!say && !!list, isNumberInput: () => false, isItemChoice: () => false };
    };
    const at = (v, from, scale) => (v - from) * scale;
    const G = { width: 816, height: 624, _canvas: cv, pageToCanvasX: (v) => { const r = cv.getBoundingClientRect(); return at(v, r.left, 816 / r.width); }, pageToCanvasY: (v) => { const r = cv.getBoundingClientRect(); return at(v, r.top, 624 / r.height); } };
    // Касания, что дошли до движка: по ним он сам выбирает строку
    window.__touches = [];
    const T = { _onTouchStart: () => window.__touches.push('down'), _onTouchEnd: () => window.__touches.push('up') };
    Object.assign(window, { Input: input, TouchInput: T, Graphics: G, Window_Selectable, Scene_Map, Scene_Battle, SceneManager: {} });
    window.__show();
  });
  // Холст вписан в экран — дальше его место меняет только сама страница игры
  await expect.poll(() => frame.evaluate(() => Math.round(document.getElementById('GameCanvas').getBoundingClientRect().width))).toBe(page.viewportSize().width);
  const cdp = await page.context().newCDPSession(page);
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  const show = (o) => frame.evaluate((v) => window.__show(v), o);
  const held = () => frame.evaluate(() => Object.keys(window.Input._currentState).filter((k) => window.Input._currentState[k]));
  return { frame, game, send, show, held };
}
// Ответы у правого края над окном реплики, как их ставит движок: n строк по 36
const answers = (n) => [450, 444 - (n * 36 + 36), 366, n * 36 + 36];
// Что из пульта видно: сама кнопка и её подпись
const seen = (frame) => frame.evaluate(() => {
  const shown = (e) => { if (!e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') return false; for (let p = e; p instanceof HTMLElement; p = p.parentElement) if (Number(getComputedStyle(p).opacity) < 0.3) return false; return true; };
  const names = { _stick: 'джойстик', _btn_a: 'A', _btn_skip: '»', _btn_x: 'X', _btn_z: 'Z', _btn_hide: 'скрыть', _btn_moment: 'момент', _btn_rewind: 'перемотка' };
  return { видно: Object.keys(names).filter((id) => shown(document.getElementById(id))).map((id) => names[id]).join(' '), подписи: [...document.querySelectorAll('#_mob_ctrl ._cap')].filter((e) => e.textContent && shown(e)).length };
});
const box = (frame, id) => frame.evaluate((q) => { const r = document.getElementById(q).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }, id);
const dark = (frame) => frame.evaluate(() => window.__rpgPanic.isOn());
const ALL = 'джойстик A » X Z скрыть момент перемотка';

test.describe('телефон: пульт на картинке игры', () => {
  test('лёжа на весь экран: «скрыть», «момент» и «перемотка» — вторым рядом под ⚙; у реплики нет джойстика, у выбора ещё A и »; окно игры под рядом — уступает всё, кроме «скрыть»', async ({ page }) => {
    const { frame, show } = await startGame(page);
    await page.setViewportSize(LAND);
    // Обычная игра 4:3: пульт сбоку от картинки, ряд над », «скрыть» над джойстиком. Реплика ничего не прячет
    const rowAt = async () => (await box(frame, '_btn_moment'))[1];
    await expect.poll(rowAt).toBeGreaterThan(150);
    const [stick, hide] = [await box(frame, '_stick'), await box(frame, '_btn_hide')];
    expect(Math.abs(hide[0] + 22 - stick[0] - stick[2] / 2), 'над серединой джойстика').toBeLessThan(2);
    expect(hide[1] + 44, 'выше него').toBeLessThan(stick[1]);
    await show({ say: 'low', list: answers(3) });
    await page.waitForTimeout(600);
    expect((await seen(frame)).видно).toBe(ALL);
    await show();

    await frame.evaluate(() => window.__toggleRpgStretch());
    await expect.poll(rowAt).toBe(64);
    const gear = await box(frame, '_sys_btn');
    expect([await box(frame, '_btn_rewind'), await box(frame, '_btn_moment'), await box(frame, '_btn_hide')]).toEqual([0, 52, 104].map((x) => [gear[0] - x, gear[1] + 52, 44, 44]));
    await expect.poll(() => seen(frame)).toEqual({ видно: ALL, подписи: 3 });
    await show({ say: 'low' });
    await expect.poll(() => seen(frame)).toEqual({ видно: 'A » X Z скрыть момент перемотка', подписи: 0 });
    // Семь ответов под ряд помещаются, восемь — уже нет
    await show({ say: 'low', list: answers(7) });
    await expect.poll(() => seen(frame)).toEqual({ видно: 'X Z скрыть момент перемотка', подписи: 0 });
    await show({ say: 'low', list: answers(8) });
    await expect.poll(async () => (await seen(frame)).видно).toBe('X Z скрыть');
    await show({ say: 'top' });
    await expect.poll(async () => (await seen(frame)).видно).toBe('A » X Z скрыть');
    // Пошли дальше: всё на месте. Через 3,5 с без касаний клавиши игры бледнеют, ряд — нет
    await show();
    await expect.poll(() => seen(frame)).toEqual({ видно: ALL, подписи: 3 });
    await expect(frame.locator('#_mob_ctrl')).toHaveClass(/_idle/, { timeout: 6000 });
    await expect.poll(() => frame.evaluate(() => ['_btn_z', '_btn_moment', '_btn_hide'].map((id) => { let o = 1; for (let e = document.getElementById(id); e instanceof HTMLElement; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return Math.round(o * 100); }))).toEqual([38, 92, 92]);
  });

  test('джойстик: держали, когда началась реплика, — отпустили, и он не залип, а потом вернулся; палец в его углу водит по ответам и по списку боя, хотя самого его не видно; короткое касание «Атаки» — ей', async ({ page }) => {
    const { frame, send, show, held } = await startGame(page);
    await page.setViewportSize(LAND);
    await frame.evaluate(() => window.__toggleRpgStretch());
    await expect.poll(async () => (await box(frame, '_btn_moment'))[1]).toBe(64);
    const stick = await box(frame, '_stick');
    const [x, y] = [stick[0] + stick[2] / 2, stick[1] + stick[3] / 2];
    const visible = async () => (await seen(frame)).видно.includes('джойстик');
    await send('touchStart', [[x, y]]);
    await send('touchMove', [[x + 30, y]]);
    await expect.poll(held).toEqual(['right']);
    await show({ say: 'low' });
    await page.waitForTimeout(300);
    await send('touchEnd', []);
    await expect.poll(held).toEqual([]);
    await expect.poll(visible).toBe(false);
    await show();
    await expect.poll(visible).toBe(true);
    expect(await held()).toEqual([]);
    // Выбор: касание места, где была стрелка, ответ не сдвигает; провели — джойстик под пальцем
    await show({ say: 'low', list: answers(3) });
    await expect.poll(visible).toBe(false);
    await page.touchscreen.tap(x, stick[1] + stick[3] - 8);
    expect(await held()).toEqual([]);
    await page.waitForTimeout(300);
    await send('touchStart', [[90, 300]]);
    await send('touchMove', [[90, 335]]);
    await expect.poll(held).toEqual(['down']);
    await expect.poll(visible).toBe(true);
    await send('touchEnd', []);
    await expect.poll(held).toEqual([]);
    // Плагин пояснений к ответам (MPP_ChoiceEX) печатает своё на каждый шаг: список открыт — джойстик водит и тогда
    await frame.evaluate(() => { window.SceneManager._scene._messageWindow._textState = { index: 3 }; });
    await send('touchStart', [[90, 300]]);
    await send('touchMove', [[90, 335]]);
    await expect.poll(held, 'пояснение ещё печатается').toEqual(['down']);
    await send('touchEnd', []);
    await expect.poll(held).toEqual([]);
    // Бой: под джойстиком «Атака»
    await show({ battle: true });
    await expect.poll(visible).toBe(true);
    await show({ battle: true, list: [0, 444, 192, 180] });
    await expect.poll(visible).toBe(false);
    await send('touchStart', [[180, 250]]);
    await send('touchMove', [[180, 215]]);
    await expect.poll(held).toEqual(['up']);
    await send('touchEnd', []);
    // Водили — строку не нажали; коснулись, хоть и не спеша (прицелился), — нажали
    expect(await frame.evaluate(() => window.__touches)).toEqual([]);
    await page.touchscreen.tap(60, 320);
    await expect.poll(() => frame.evaluate(() => window.__touches)).toEqual(['down', 'up']);
    await send('touchStart', [[60, 320]]);
    await page.waitForTimeout(350);
    await send('touchMove', [[60, 328]]);
    await send('touchEnd', []);
    await expect.poll(() => frame.evaluate(() => window.__touches)).toEqual(['down', 'up', 'down', 'up']);
    expect(await held()).toEqual([]);
    // Реплика: джойстика не видно, и на его месте такой же экран — держать мотает текст
    await show({ say: 'low' });
    await expect.poll(visible).toBe(false);
    await send('touchStart', [[x, y]]);
    await expect.poll(held).toEqual(['rpgSkip']);
    await send('touchEnd', []);
    await expect.poll(held).toEqual([]);
  });

  test('лёжа на весь экран, меню игры справа (обычное место у MZ): «скрыть» уходит с его строки на место над джойстиком, ⌨ уступает своё, и касание выбирает строку, а не гасит игру; список во весь экран — кнопка в ряду', async ({ page }) => {
    const { frame, show } = await startGame(page);
    await page.setViewportSize(LAND);
    await frame.evaluate(() => window.__toggleRpgStretch());
    const at = () => box(frame, '_btn_hide');
    await expect.poll(async () => (await at())[1]).toBe(64);
    const slot = await at(), stick = await box(frame, '_stick');
    const keys = await box(frame, '_btn_keys'), keysSeen = () => frame.evaluate(() => getComputedStyle(document.getElementById('_btn_keys')).visibility);
    expect(await keysSeen()).toBe('visible');
    await show({ battle: true, list: [576, 0, 240, 400] });
    await expect.poll(async () => Math.abs((await at())[0] + 22 - stick[0] - stick[2] / 2), 'над серединой джойстика').toBeLessThan(2);
    expect((await at())[1] + 44).toBeLessThan(stick[1]);
    await page.touchscreen.tap(slot[0] + 22, slot[1] + 22);
    await expect.poll(() => frame.evaluate(() => window.__touches), 'касание — строке меню').toEqual(['down']);
    // И ⌨ — у первых строк
    expect(await keysSeen()).toBe('hidden');
    await page.waitForTimeout(400);
    await page.touchscreen.tap(keys[0] + 22, keys[1] + 22);
    await expect.poll(() => frame.evaluate(() => window.__touches), 'и под ⌨ — строке').toEqual(['down', 'down']);
    expect(await dark(frame)).toBe(false);
    // Кнопка под рукой и там; меню закрыли — снова в ряду
    await show();
    await expect.poll(at).toEqual(slot);
    await expect.poll(keysSeen).toBe('visible');
    // Строки во всю ширину лежат под обоими местами — тогда в ряду, у правого края: слова у левого
    await show({ battle: true, list: [0, 60, 816, 560] });
    await page.waitForTimeout(600);
    expect(await at()).toEqual(slot);
  });

  test('стоя: «скрыть» внизу посередине, вровень с X, и не уходит никогда; два касания подряд — всё равно темно и тихо, позже касание возвращает; так же — плитка в ⚙ и два пальца', async ({ page }) => {
    const { frame, game, send, show } = await startGame(page);
    const hide = await box(frame, '_btn_hide');
    const x = await box(frame, '_btn_x');
    const size = page.viewportSize();
    expect(hide[0]).toBe(size.width / 2 - 22);
    expect(Math.abs(hide[1] + 22 - x[1] - x[3] / 2), 'вровень с X').toBeLessThan(2);
    const at = [hide[0] + 22, hide[1] + 22];
    // «Растянуть» и реплика под кнопками: ряд уступает, «скрыть» на месте
    await show({ say: 'low', list: answers(3) });
    await frame.evaluate(() => window.__toggleRpgStretch());
    await expect.poll(async () => (await seen(frame)).видно).toBe('X Z скрыть');
    expect(await box(frame, '_btn_hide')).toEqual(hide);
    await frame.evaluate(() => window.__toggleRpgStretch());
    await expect.poll(async () => (await seen(frame)).видно).toBe(ALL);

    // Невысокий экран (Safari с полосами): картинка выше середины — ряд над пультом на неё не заходит и остаётся при реплике
    await page.setViewportSize({ width: 390, height: 664 });
    await show({ say: 'low' });
    const gap = () => frame.evaluate(() => Math.round(document.getElementById('_btn_moment').getBoundingClientRect().top - document.getElementById('GameCanvas').getBoundingClientRect().bottom));
    await expect.poll(gap).toBe(8);
    await page.waitForTimeout(500);
    expect((await seen(frame)).видно).toBe(ALL);
    // Совсем низкий: подниматься некуда (вверху ⚙) — под рядом реплика, он уступает
    await page.setViewportSize({ width: 375, height: 500 });
    await expect.poll(async () => (await seen(frame)).видно).toBe('джойстик A » X Z скрыть');
    await show();
    await expect.poll(async () => (await seen(frame)).видно).toBe(ALL);
    await page.setViewportSize(size);
    await expect.poll(() => box(frame, '_btn_hide')).toEqual(hide);

    // Звук движка: его будит конец любого касания, что дошло до документа (WebAudio._setupEventHandlers)
    await frame.evaluate(() => {
      const c = new AudioContext();
      window.WebAudio = { _context: c };
      document.addEventListener('touchend', () => { if (c.state === 'suspended') c.resume(); });
    });
    await page.touchscreen.tap(200, 200);
    const sound = () => frame.evaluate(() => window.WebAudio._context.state);
    await expect.poll(sound).toBe('running');
    const twice = async (tap) => {
      await tap();
      await page.waitForTimeout(100);
      await tap();
      await page.waitForTimeout(250);
      expect([await dark(frame), await sound()], 'второе касание подряд не вернуло ни картинку, ни звук').toEqual([true, 'suspended']);
      await page.waitForTimeout(450);
      await page.touchscreen.tap(200, 200);
      await expect.poll(() => dark(frame)).toBe(false);
      await expect.poll(sound).toBe('running');
    };
    await twice(() => page.touchscreen.tap(...at));
    // Возвращают тоже двумя касаниями подряд, и строка «Коснитесь, чтобы вернуть» стоит на месте «скрыть»: второе — ни на что
    await page.waitForTimeout(450);
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(700);
    for (let n = 0; n < 2; n++) { await page.touchscreen.tap(...at); await page.waitForTimeout(120); }
    expect(await dark(frame)).toBe(false);
    await page.waitForTimeout(450);
    await twice(async () => {
      await send('touchStart', [[150, 250]]);
      await send('touchStart', [[150, 250], [230, 250]]);
      await send('touchEnd', [[230, 250]]);
      await send('touchEnd', []);
    });
    await game.locator('#_sys_btn').tap();
    const tile = await game.locator('#_sys_hide').boundingBox();
    await twice(() => page.touchscreen.tap(tile.x + tile.width / 2, tile.y + tile.height / 2));

    // Открыто меню ⚙ — «скрыть» под ним видна и прячет с одного касания: оно же меню и закрыло
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => (await box(frame, '_btn_hide'))[1]).toBeGreaterThan(hide[1]);
    const low = await box(frame, '_btn_hide');
    await game.locator('#_sys_btn').tap();
    await expect(game.locator('#_sys_panel')).toBeVisible();
    await page.touchscreen.tap(low[0] + 22, low[1] + 22);
    await expect.poll(() => dark(frame)).toBe(true);
  });
});
