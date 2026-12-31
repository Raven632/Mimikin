import { test, expect, openLibrary } from '../fixtures.js';

// Телефон: касания в игре и экранный пульт (rpg-fixes: setupTapToRead, setupMenuAway, setupTwoFingers, setupTouchControls). Демо-игра —
// не RPG Maker: холст, ввод и ждущую реплику кладём в страницу сами. Пальцы — через CDP: настоящие касания браузера
const FRAME = '.game-frame iframe';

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
    cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;background:#3f6b3a';
    document.body.appendChild(cv);
    document.getElementById('demo-game').style.display = 'none';
    const input = { _currentState: {}, keyMapper: { 13: 'ok', 17: 'control', 88: 'cancel' }, update() {}, clear() { this._currentState = {}; }, isPressed(k) { return !!this._currentState[k]; } };
    Object.assign(window, {
      Input: input, Graphics: { width: 816, height: 624, _canvas: cv }, SceneManager: { _scene: { _messageWindow: { pause: true, visible: true, openness: 255 } } },
      $gameMessage: { isBusy: () => true, hasText: () => true, allText: () => 'Bread is still warm.', isChoice: () => false, isNumberInput: () => false, isItemChoice: () => false },
    });
    // Что дошло до игры: слушает там же, где движок, — на document. Ctrl у игры занят своим (Saltmarsh прячет им окно текста)
    window.__seen = [];
    window.__ctrl = 0;
    document.addEventListener('keydown', (e) => { if (e.keyCode === 17) window.__ctrl++; });
    setInterval(() => { if (input._currentState.control) window.__ctrl++; }, 10);
    for (const type of ['touchstart', 'pointerdown', 'mousedown', 'click']) document.addEventListener(type, (e) => { if (e.target === cv) window.__seen.push(type); });
  });
  const cdp = await page.context().newCDPSession(page);
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  return { frame, game, send, at: (sel) => frame.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel) };
}
const clean = (frame) => frame.evaluate(() => document.documentElement.classList.contains('_rpg_clean'));
const skipping = (frame) => frame.evaluate(() => !!window.Input._currentState.rpgSkip);

test.describe('телефон: касания в игре', () => {
  test('левая половина картинки: держать — пропуск, пока палец на экране, и Ctrl самой игры ни палец, ни кнопка » не жмут; вверх — без текста. На круге джойстика — нет', async ({ page }) => {
    const { frame, send, at } = await startGame(page);
    const [sx, sy] = await at('#_stick');
    const left = [70, 230];
    await send('touchStart', [left]);
    await expect.poll(() => skipping(frame)).toBe(true);
    await send('touchEnd', []);
    await expect.poll(() => skipping(frame)).toBe(false);
    for (const on of [true, false]) {
      await page.touchscreen.tap(...await at('#_btn_skip'));
      await expect.poll(() => skipping(frame), 'кнопка »').toBe(on);
    }
    expect(await frame.evaluate(() => window.__ctrl), 'Ctrl игры не нажали ни пальцем, ни кнопкой').toBe(0);
    await send('touchStart', [left]);
    for (const dy of [30, 60, 90]) await send('touchMove', [[left[0], left[1] - dy]]);
    await send('touchEnd', []);
    await expect.poll(() => clean(frame)).toBe(true);
    await page.touchscreen.tap(200, 100);
    await expect.poll(() => clean(frame)).toBe(false);
    // Большой палец лежит на джойстике, пока идёт реплика
    await page.waitForTimeout(500);
    await send('touchStart', [[sx, sy]]);
    await page.waitForTimeout(700);
    expect(await skipping(frame)).toBe(false);
    for (const dy of [30, 60, 90]) await send('touchMove', [[sx, sy - dy]]);
    await send('touchEnd', []);
    await page.waitForTimeout(200);
    expect(await clean(frame)).toBe(false);
  });

  test('«Касания по игре» включены: касание мимо меню ⚙ только закрывает его, следующее — уже игре', async ({ page }) => {
    const { frame, game, send, at } = await startGame(page);
    await game.locator('#_sys_btn').tap();
    await game.locator('#_sys_touch').tap();
    const panel = game.locator('#_sys_panel');
    if (!(await panel.isVisible())) await game.locator('#_sys_btn').tap();
    await expect(panel).toBeVisible();
    await frame.evaluate(() => { window.__seen.length = 0; });
    // Меню почти во весь экран: игра видна полоской слева. Невидимая зона джойстика уходит с неё через миг после переключателя
    await expect.poll(() => frame.evaluate(() => document.elementFromPoint(12, 240)?.id)).toBe('GameCanvas');
    await page.touchscreen.tap(12, 240);
    await expect(panel).toBeHidden();
    await page.waitForTimeout(600);
    expect(await frame.evaluate(() => window.__seen), 'закрывающее касание до игры не дошло').toEqual([]);
    await page.touchscreen.tap(12, 240);
    await expect.poll(() => frame.evaluate(() => window.__seen)).toContain('touchstart');
    // Палец лежит на джойстике, другой коснулся игры: движок видит одну точку — по двум RPG Maker делает «отмену»
    await frame.evaluate(() => { document.addEventListener('touchstart', (e) => { if (e.target.id === 'GameCanvas') window.__points = e.touches.length; }); });
    const stick = await at('#_stick');
    await send('touchStart', [stick]);
    await page.waitForTimeout(300);
    await send('touchStart', [stick, [200, 260]]);
    await expect.poll(() => frame.evaluate(() => window.__points)).toBe(1);
    await send('touchEnd', []);
  });

  test('два пальца поверх меню ⚙ — «Скрыть», и ни один пункт под ними не нажался', async ({ page }) => {
    const { frame, game, send, at } = await startGame(page);
    await game.locator('#_sys_btn').tap();
    await expect(game.locator('#_sys_panel')).toBeVisible();
    const [x, y] = await at('#_sys_turbo');
    await send('touchStart', [[x - 40, y]]);
    await send('touchStart', [[x - 40, y], [x + 40, y]]);
    await send('touchEnd', [[x + 40, y]]);
    await send('touchEnd', []);
    await expect(game.locator('#_panic')).toBeVisible();
    expect(await frame.evaluate(() => !!window.__rpgTurbo)).toBe(false);
  });

  test('«Картинка без текста»: два пальца прячут игру, щипок увеличивает и текста не возвращает; одно касание — возвращает', async ({ page }) => {
    const { frame, send } = await startGame(page);
    const show = () => frame.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyV', key: 'v', keyCode: 86, cancelable: true })));
    const width = () => frame.evaluate(() => Math.round(document.getElementById('GameCanvas').getBoundingClientRect().width));
    await show();
    await expect.poll(() => clean(frame)).toBe(true);
    const was = await width();
    await send('touchStart', [[160, 230]]);
    await send('touchStart', [[160, 230], [230, 230]]);
    for (const d of [30, 60, 90]) await send('touchMove', [[160 - d, 230], [230 + d, 230]]);
    await send('touchEnd', [[320, 230]]);
    await send('touchEnd', []);
    await page.waitForTimeout(500);
    expect([await clean(frame), (await width()) > was * 1.5]).toEqual([true, true]);
    await send('touchStart', [[160, 230]]);
    await send('touchStart', [[160, 230], [230, 230]]);
    await send('touchEnd', [[230, 230]]);
    await send('touchEnd', []);
    await expect.poll(() => frame.evaluate(() => window.__rpgPanic.isOn())).toBe(true);
    await page.waitForTimeout(650);
    await page.touchscreen.tap(200, 200);
    await expect.poll(() => frame.evaluate(() => window.__rpgPanic.isOn())).toBe(false);
    await page.waitForTimeout(500);
    await show();
    await expect.poll(() => clean(frame)).toBe(true);
    await page.touchscreen.tap(200, 230);
    await expect.poll(() => clean(frame)).toBe(false);
  });

  test('касание картинки говорит библиотеке, что человек здесь: замок не запрёт её посреди игры; вопрос, пока печатается, касание дописывает', async ({ page }) => {
    await page.addInitScript(() => { if (window === window.top) { window.__alive = 0; window.addEventListener('message', (e) => { if (e.data?.type === 'rpg:active') window.__alive++; }); } });
    const { frame } = await startGame(page);
    // Говорит не чаще раза в 10 с: часы игры — вперёд, прошлое касание («Играть») уже не в счёт
    await frame.evaluate(() => { const now = Date.now; Date.now = () => now() + 60e3; });
    const was = await page.evaluate(() => window.__alive);
    await page.touchscreen.tap(200, 230);
    await expect.poll(() => page.evaluate(() => window.__alive)).toBe(was + 1);
    // Дописывает сама (_showFast): «ОК» игра приняла бы и за ответ на открывшийся выбор. Допечатан — отвечает человек
    const tap = async (typing) => {
      await frame.evaluate((on) => { window.Input._currentState = {}; Object.assign(window.SceneManager._scene._messageWindow, { _textState: on ? { index: 3 } : null, _showFast: false, pause: false }); }, typing);
      await page.touchscreen.tap(200, 230);
      await page.waitForTimeout(150);
      return frame.evaluate(() => [window.SceneManager._scene._messageWindow._showFast, !!window.Input._currentState.ok]);
    };
    await frame.evaluate(() => { window.$gameMessage.isChoice = () => true; });
    expect(await tap(true)).toEqual([true, false]);
    expect(await tap(false)).toEqual([false, false]);
  });

  // Карточку первого запуска демо-игре показать нечем (базы игры нет) — та же карточка по пункту меню
  test('карточка «клавиши и касания» уходит от касания по игре', async ({ page }) => {
    const { game } = await startGame(page);
    await game.locator('#_sys_btn').tap();
    await game.locator('#_sys_more').tap();
    await game.locator('#_sys_keys').tap();
    const card = game.locator('#_keys');
    await expect(card).toBeVisible();
    const text = await card.textContent();
    await page.waitForTimeout(700);
    await page.touchscreen.tap(200, 640);
    await expect(card).toHaveCount(0, { timeout: 3000 });
    expect(text).toContain('Двумя пальцами — скрыть игру');
  });

  test('A без своего дела в игре: подпись «авто», и кнопка горит, пока авто-текст включён', async ({ page }) => {
    const { game } = await startGame(page);
    const a = game.locator('#_btn_a');
    await expect(a.locator('._cap')).toHaveText('авто');
    await expect(a).not.toHaveClass(/_auto_on/);
    await a.tap();
    await expect(a).toHaveClass(/_auto_on/);
    await a.tap();
    await expect(a).not.toHaveClass(/_auto_on/);
  });
});
