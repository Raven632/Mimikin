import { test, expect, openLibrary } from '../fixtures.js';
import { installChoiceEngine } from '../choiceEngine.js';

// Телефон: ответы в игре (rpg-fixes, setupAnswers). Стоя — наши кнопки под картинкой, по строкам на картинке — первое касание выделяет,
// второе отвечает. Окно ответов — подставное, по правилам MV и MZ (choiceEngine.js). Пальцы — настоящие касания браузера
const FRAME = '.game-frame iframe';
const STAND = { width: 390, height: 844 }, LAND = { width: 844, height: 390 };
const EARLY = 420;   // столько после появления вопроса касания ещё не ответ (350 мс и кадр)

async function startGame(page, { size = STAND, ...engine } = {}) {
  await page.setViewportSize(size);
  await page.addInitScript(() => { try { localStorage.setItem('rpgfix_keys_seen', '1'); localStorage.setItem('rpgfix_gestures_seen', '1'); } catch { /* чужое окно */ } });
  await openLibrary(page);
  await page.locator('.library > .game-card').filter({ hasText: 'Ember & Frost' }).first().locator('.card-title').tap();
  await expect(page.locator('#modal-title')).toHaveText('Ember & Frost');
  await page.locator('#modal-play-btn').tap();
  const game = page.frameLocator(FRAME);
  await expect(game.locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(installChoiceEngine, engine);
  // Холст на месте, перехваты движка стоят (rpg-fixes ставит их раз в полсекунды)
  await frame.waitForFunction(() => /scale/.test(document.getElementById('GameCanvas').style.transform));
  await page.waitForTimeout(700);
  const log = () => frame.evaluate(() => window.__log);
  return {
    frame, game, log, buttons: game.locator('#_answers button'),
    // Спросить и дождаться, когда касания уже слушают
    async ask(...items) {
      await frame.evaluate((list) => window.__ask(...list), items);
      await frame.waitForFunction(() => window.__choice.active && window.__choice.isOpen());
      await page.waitForTimeout(EARLY);
    },
    tapRow: async (i) => { const [x, y] = await frame.evaluate((n) => window.__row(n), i); await page.touchscreen.tap(x, y); await page.waitForTimeout(80); },
    index: () => frame.evaluate(() => window.__choice.index()),
    active: () => frame.evaluate(() => window.__choice.active),
    cls: (name) => frame.evaluate((c) => document.documentElement.classList.contains(c), name),
  };
}
const THREE = ['Bread', 'The pass', 'Through the woods'];

test.describe('телефон: ответы в игре', () => {
  for (const mz of [false, true]) {
    test(`${mz ? 'MZ' : 'MV'}, стоя: те же ответы кнопками под картинкой, одно касание — ответ; второе касание второпях не отвечает на следующий вопрос и не листает реплику`, async ({ page }) => {
      const { frame, game, log, ask, buttons, cls } = await startGame(page, { mz });
      await ask({ list: THREE }, { list: ['Yes', 'No'] }, { text: 'Good road!' }, { text: 'Bye' });
      await expect(buttons).toHaveText(THREE);
      const place = await frame.evaluate(() => {
        const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, h: b.height }; };
        return { pic: r(document.getElementById('GameCanvas')), all: [...document.querySelectorAll('#_answers button')].map(r), moment: r(document.getElementById('_btn_moment')), h: innerHeight };
      });
      expect(place.all[0].t, 'под картинкой, не на ней').toBeGreaterThanOrEqual(place.pic.b);
      for (const b of place.all) { expect(b.h).toBeGreaterThanOrEqual(48); expect(b.b).toBeLessThanOrEqual(place.h); if (place.moment.h) expect(b.r).toBeLessThanOrEqual(place.moment.l - 8); }
      expect(place.all[1].t - place.all[0].b).toBeGreaterThanOrEqual(8);
      expect(await cls('_rpg_answers')).toBe(true);
      await expect(game.locator('#_stick')).toBeHidden();
      // Третий ответ — одним касанием; второе касание там же, сразу следом, — ни на что
      const b = await buttons.nth(1).boundingBox();
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await expect.poll(async () => (await log()).answers).toEqual([1]);
      await expect(buttons).toHaveText(['Yes', 'No']);
      await page.waitForTimeout(EARLY);
      await buttons.nth(0).tap();
      await expect.poll(async () => (await log()).answers).toEqual([1, 0]);
      // Дальше реплика: касание на месте кнопок её не листнуло, а чуть погодя листает
      await page.touchscreen.tap(b.x + b.width / 2, b.y - 40);
      await page.waitForTimeout(EARLY + 100);
      expect((await log()).reads).toBe(0);
      await expect(game.locator('#_stick')).toBeVisible();
      await expect(game.locator('#_answers')).toBeHidden();
      expect(await cls('_rpg_answers')).toBe(false);
      await page.touchscreen.tap(b.x + b.width / 2, b.y);
      await expect.poll(async () => (await log()).reads).toBe(1);
      // Стучал по чёрному полю, листая реплики, — и под пальцем появились ответы: касание в тот же миг — не ответ. Из страницы: только
      // так успеть сразу за появлением
      const early = await frame.evaluate(async (list) => {
        const press = () => { const b = document.querySelector('#_answers button'), r = b.getBoundingClientRect(); for (const type of ['pointerdown', 'pointerup']) b.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 9, pointerType: 'touch', clientX: r.x + 30, clientY: r.y + 20 })); return window.__log.answers.length; };
        const wait = (ms) => new Promise((done) => setTimeout(done, ms));
        window.__ask({ list });
        // «Bye» листнули. Держим, пока движок не увидел: на медленном кадре короткое нажатие он пропускал
        while (window.$gameMessage.allText() !== 'Bye') await wait(5);
        window.TouchInput._screenPressed = true; window.TouchInput._onTrigger(400, 300);
        while (window.__log.reads < 2) await wait(5);
        window.TouchInput._screenPressed = false;
        while (document.querySelectorAll('#_answers button').length !== list.length || !window.__choice.active) await wait(5);
        const at = press();
        await wait(420);
        return [at, press()];
      }, THREE);
      expect(early).toEqual([2, 3]);
    });

    test(`${mz ? 'MZ' : 'MV'}, лёжа и список слева: первое касание по строке выделяет (звук, подсказка), второе по той же — отвечает`, async ({ page }) => {
      const { game, log, ask, tapRow, index, active, buttons } = await startGame(page, { mz, size: LAND, side: 'left' });
      const note = game.locator('#_game_note');
      await ask({ list: THREE, cancel: 2 }, { list: THREE }, { list: THREE }, { list: THREE });
      await expect(buttons).toHaveCount(0);
      // Первый ответ уже выделен игрой: раньше одно касание по нему сразу отвечало
      await tapRow(0);
      expect(await active()).toBe(true);
      expect((await log()).cursor, 'касание слышно').toBe(1);
      await expect(note).toHaveText('Коснитесь ещё раз, чтобы ответить');
      // Другая строка — снова первое касание, вернулись — тоже
      await tapRow(2);
      expect([await index(), await active()]).toEqual([2, true]);
      await tapRow(0);
      expect([await index(), await active()]).toEqual([0, true]);
      await tapRow(0);
      await expect.poll(async () => (await log()).answers).toEqual([0]);
      // Подсказка — на трёх вопросах, дальше человек уже знает
      for (const n of [1, 2]) { await page.waitForTimeout(700); await tapRow(n); await expect(note).toBeVisible(); await tapRow(n); }
      await expect.poll(async () => (await log()).answers).toEqual([0, 1, 2]);
      await expect(note, 'ответили — подсказки уже нет').toBeHidden({ timeout: 1000 });
      await page.waitForTimeout(700);
      await tapRow(1);
      await expect(note).toBeHidden();
      await tapRow(1);
      await expect.poll(async () => (await log()).answers).toEqual([0, 1, 2, 1]);
    });
  }

  test('пять ответов и больше — строки игры; ответов на картинке касаются по тем же правилам и при наших кнопках', async ({ page }) => {
    const { log, ask, tapRow, active, buttons, game } = await startGame(page);
    await ask({ list: ['One', 'Two', 'Three', 'Four', 'Five'] }, { list: THREE });
    await expect(buttons).toHaveCount(0);
    await expect(game.locator('#_stick')).toBeVisible();
    await tapRow(0);
    expect(await active()).toBe(true);
    await tapRow(0);
    await expect.poll(async () => (await log()).answers).toEqual([0]);
    await expect(buttons).toHaveCount(3);
    await page.waitForTimeout(EARLY);
    await tapRow(0);
    expect((await log()).answers).toEqual([0]);
    await tapRow(0);
    await expect.poll(async () => (await log()).answers).toEqual([0, 0]);
  });

  test('слова: без кодов, с переменными и значком, пустой — номером, недоступный погашен; перевод посреди вопроса меняет кнопки', async ({ page }) => {
    const { frame, log, ask, buttons, active, game } = await startGame(page);
    await ask({ list: ['\\C[3]Pay\\C[0] \\V[1] coins', '\\I[64]Wait\\.', '', 'Run'], off: [3] });
    await expect(buttons).toHaveText(['Pay 3 coins', 'Wait', 'Вариант 3', 'Run']);
    await expect(buttons.nth(3)).toHaveAttribute('aria-disabled', 'true');
    // Недоступный — как в игре: гудок, вопрос остаётся
    await buttons.nth(3).tap({ force: true });
    await expect.poll(async () => (await log()).buzzer).toBe(1);
    expect(await active()).toBe(true);
    await frame.evaluate(() => { window.__choice.__rpgBadges = [null, 'over', null, null]; window.__RPG = window.__RPG || {}; window.__RPG.translateText = (s) => (s === 'Run' ? 'Бежать' : s); });
    await expect(buttons.nth(3)).toHaveText('Бежать');
    await expect(buttons.nth(1).locator('svg')).toHaveCount(1);
    await expect(buttons.nth(0).locator('svg')).toHaveCount(0);
    await page.waitForTimeout(EARLY);
    await buttons.nth(1).tap();
    await expect.poll(async () => (await log()).answers).toEqual([1]);
    // Одни картинки вместо слов — читать нечего, отвечают по строкам
    await ask({ list: ['', ''] });
    await expect(game.locator('#_answers')).toBeHidden();
  });

  test('меню ⚙, «Скрыть», поворот, клавиатура, отмена и смена сцены: кнопки уходят и возвращаются, лишнего касания не ловят, ничего не остаётся', async ({ page }) => {
    const { frame, game, log, ask, buttons, cls } = await startGame(page);
    const box = game.locator('#_answers');
    await ask({ list: THREE, cancel: -2 }, { list: ['Yes', 'No'] }, { list: ['A', 'B'] });
    await expect(buttons).toHaveCount(3);
    const b = await buttons.nth(0).boundingBox();
    const tapFirst = () => page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    // Меню поверх: кнопок нет; закрыли касанием мимо — следующее касание второпях ещё не ответ
    await game.locator('#_sys_btn').tap();
    await expect(box).toBeHidden();
    await page.touchscreen.tap(20, 830);
    await expect(game.locator('#_sys_panel')).toBeHidden();
    await tapFirst();
    // «Скрыть» и обратно двойным касанием
    await frame.evaluate(() => window.__rpgPanic.set(true));
    await page.waitForTimeout(250);
    await frame.evaluate(() => window.__rpgPanic.set(false));
    await tapFirst();
    await page.waitForTimeout(EARLY);
    expect((await log()).answers).toEqual([]);
    // Экран поверх мелькнул между двумя опросами (раз в 100 мс): кнопки его не застали, а касание вдогонку всё равно не ответ
    await page.evaluate((q) => { const w = document.querySelector(q).contentWindow; for (const on of [true, false]) w.postMessage({ type: 'rpg:hold', on }, '*'); }, FRAME);
    await tapFirst();
    await page.waitForTimeout(EARLY);
    expect((await log()).answers).toEqual([]);
    // Лёжа кнопкам нет места, стоя они снова тут; нажали настоящую клавишу — пульт спрятан, и кнопок нет
    await page.setViewportSize(LAND);
    await expect(box).toBeHidden();
    await expect(game.locator('#_stick')).toBeVisible();
    await page.setViewportSize(STAND);
    await expect(buttons).toHaveCount(3);
    await expect(box).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(box).toBeHidden();
    await page.touchscreen.tap(20, 40);
    await expect(box).toBeVisible();
    // X — отмена, если игра её разрешает
    await game.locator('#_btn_x').dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true });
    await page.waitForTimeout(120);   // движок видит клавишу, только если она зажата хотя бы кадр
    await game.locator('#_btn_x').dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true });
    await expect.poll(async () => (await log()).answers).toEqual([-2]);
    await expect(buttons).toHaveText(['Yes', 'No']);
    // Палец увели с кнопки — передумали
    await page.waitForTimeout(EARLY);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    await touch('touchStart', [[b.x + 60, b.y + 24]]);
    await expect(buttons.nth(0)).toHaveClass(/_down/);
    await touch('touchMove', [[b.x + 60, b.y + 100]]);
    await touch('touchEnd', []);
    // Два пальца по кнопкам — «скрыть», а не ответ
    await touch('touchStart', [[b.x + 60, b.y + 24]]);
    await touch('touchStart', [[b.x + 60, b.y + 24], [b.x + 60, b.y + 80]]);
    await touch('touchEnd', []);
    await expect(game.locator('#_panic')).toBeVisible();
    await frame.evaluate(() => window.__rpgPanic.set(false));
    expect((await log()).answers).toEqual([-2]);
    await expect(box).toBeVisible();
    // Загрузили другое место: вопроса больше нет
    await frame.evaluate(() => window.__newScene());
    await expect(box).toBeHidden();
    await expect(game.locator('#_stick')).toBeVisible();
    expect(await cls('_rpg_answers')).toBe(false);
  });

  test('на 360 обычные три ответа — тоже кнопками: рядом со «скрыть» ответ занимает до трёх строк и её не касается', async ({ page }) => {
    const { frame, ask, buttons } = await startGame(page, { size: { width: 360, height: 740 } });
    await ask({ list: ['Взять хлеб', 'Спросить про перевал', 'Пойти одному через тёмный лес'] });
    await expect(buttons).toHaveCount(3);
    await expect(buttons.nth(2)).toBeVisible();
    const { all, hide, low } = await frame.evaluate(() => {
      const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
      const cap = r(document.querySelector('#_btn_hide ._cap')), eye = r(document.getElementById('_btn_hide'));
      return { all: [...document.querySelectorAll('#_answers button')].map(r), hide: { l: Math.min(eye.l, cap.l), t: eye.t, b: cap.b }, low: innerHeight };
    });
    for (const b of all) { expect(b.b).toBeLessThanOrEqual(low); if (b.b + 8 > hide.t && b.t - 8 < hide.b) expect(b.r).toBeLessThanOrEqual(hide.l - 8 + 0.6); }
  });

  test('журнал реплик самой игры поверх вопроса: закрыли — кнопки снова на месте, и строка по-прежнему отвечает со второго касания', async ({ page }) => {
    const { frame, log, ask, buttons, tapRow, active, game } = await startGame(page);
    await ask({ list: THREE });
    await expect(buttons).toHaveCount(3);
    // Та же сцена, окно только выключено (YEP) — и свой экран с возвратом того же окна в новую сцену (DarkPlasma)
    for (const scene of [false, true]) {
      await frame.evaluate((s) => window.__journal(true, s), scene);
      await expect(game.locator('#_answers')).toBeHidden();
      await expect(game.locator('#_stick')).toBeVisible();
      await page.waitForTimeout(300);
      await frame.evaluate((s) => window.__journal(false, s), scene);
      await expect(game.locator('#_answers')).toBeVisible();
      await expect(buttons).toHaveText(THREE);
    }
    await page.waitForTimeout(EARLY);
    await tapRow(0);
    expect(await active(), 'первое касание только выделяет').toBe(true);
    await buttons.nth(2).tap();
    await expect.poll(async () => (await log()).answers).toEqual([2]);
    await expect(game.locator('#_answers')).toBeHidden();
  });

  test('ответы картинками (kz_PictureChoices): у окна размер нулевой, а касание картинки выделяет её, второе — отвечает', async ({ page }) => {
    const { frame, log, ask, index } = await startGame(page, { size: LAND });
    // Две картинки посреди экрана: где они, знает hitTest самого окна
    await frame.evaluate(() => {
      const w = window.__choice, C = Object.getPrototypeOf(w);
      C.updatePlacement = function () { this.x = this.y = this.width = this.height = 0; };
      C.hitTest = (x, y) => (y >= 200 && y < 400 ? (x >= 150 && x < 350 ? 0 : x >= 450 && x < 650 ? 1 : -1) : -1);
      C.isTouchedInsideFrame = function () { return this.hitTest(window.TouchInput.x, window.TouchInput.y) >= 0; };
    });
    await ask({ list: ['', ''] });
    const at = await frame.evaluate(() => { const r = document.getElementById('GameCanvas').getBoundingClientRect(), k = r.width / 816; return [r.left + 550 * k, r.top + 300 * k]; });
    await page.touchscreen.tap(...at);
    await expect.poll(index).toBe(1);
    expect((await log()).answers).toEqual([]);
    await page.waitForTimeout(200);
    await page.touchscreen.tap(...at);
    await expect.poll(async () => (await log()).answers).toEqual([1]);
  });

  test('MZ, «Касания по игре»: палец лёг до вопроса, а поднят над ответами — не ответ; «По очереди», управление у гостя — кнопок нет', async ({ page }) => {
    const { frame, log, ask, tapRow, active, buttons, game } = await startGame(page, { mz: true });
    await frame.evaluate(() => window.__toggleRpgTouchMode());
    await ask({ list: THREE });
    await tapRow(1);
    await tapRow(1);
    await expect.poll(async () => (await log()).answers).toEqual([1]);
    await page.waitForTimeout(500);
    // Окно помнит «второе нажатие» прошлого вопроса (_doubleTouch), а отвечает MZ по отпусканию
    const cdp = await page.context().newCDPSession(page);
    const [x, y] = await frame.evaluate(() => window.__row(1));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await ask({ list: ['Yes', 'No'] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(150);
    expect((await log()).answers).toEqual([1]);
    expect(await active()).toBe(true);
    // Клавиши пульта у хозяина сейчас молчат — молчат и ответы: и наши кнопки, и строки. Управление вернулось — кнопки снова тут
    await expect(buttons).toHaveCount(2);
    await frame.evaluate(() => { window.__guest = true; window.__rpgTogether = { peers: () => 1, mayPress: () => !window.__guest }; });
    await expect(game.locator('#_answers')).toBeHidden();
    await tapRow(0);
    await tapRow(0);
    expect((await log()).answers).toEqual([1]);
    await frame.evaluate(() => { window.__guest = false; });
    await expect(buttons).toHaveCount(2);
    await page.waitForTimeout(EARLY);
    await buttons.nth(1).tap();
    await expect.poll(async () => (await log()).answers).toEqual([1, 1]);
  });

  test('как в самой игре: мышь, гость «Играть вместе», список меню и «Касания по игре» мимо окна ответов', async ({ page }) => {
    const { frame, log, ask, active, tapRow } = await startGame(page, { size: LAND });
    await ask({ list: THREE }, { list: THREE }, { list: THREE });
    // Гость: touch() в together-host.js зовёт движок сам, без события страницы
    const guest = (i) => frame.evaluate(async (n) => {
      const [x, y] = window.__row(n), T = window.TouchInput, X = window.Graphics.pageToCanvasX(x), Y = window.Graphics.pageToCanvasY(y);
      T._screenPressed = true; T._onTrigger(X, Y);
      await new Promise((done) => setTimeout(done, 60));
      T._screenPressed = false; T._onRelease(X, Y);
    }, i);
    await guest(0);
    await expect.poll(async () => (await log()).answers).toEqual([0]);
    await page.waitForTimeout(700);
    const [x, y] = await frame.evaluate(() => window.__row(0));
    await frame.evaluate(([px, py]) => { for (const type of ['mousedown', 'mouseup']) document.dispatchEvent(new MouseEvent(type, { clientX: px, clientY: py, button: 0, bubbles: true })); }, [x, y]);
    await expect.poll(async () => (await log()).answers).toEqual([0, 0]);
    await page.waitForTimeout(700);
    // «Касания по игре»: событие идёт прямо в движок, правило то же
    await frame.evaluate(() => window.__toggleRpgTouchMode());
    await tapRow(0);
    expect(await active()).toBe(true);
    await tapRow(0);
    await expect.poll(async () => (await log()).answers).toEqual([0, 0, 0]);
    // Список меню (Window_Command, не окно ответов): выделенная строка нажимается сразу
    await frame.evaluate(() => {
      const w = window.__menu = new window.Window_Command(500, 200, 300, 160);
      w.makeCommandList = function () { this.addCommand('Items'); this.addCommand('Save'); };
      w.callOkHandler = () => { window.__menuOk = (window.__menuOk || 0) + 1; };
      w.refresh(); w.select(0); w.activate();
      window.SceneManager._scene._windowLayer.children.push(w);
    });
    await page.waitForTimeout(500);
    const [mx, my] = await frame.evaluate(() => { const r = document.getElementById('GameCanvas').getBoundingClientRect(), k = r.width / 816; return [r.left + 600 * k, r.top + 235 * k]; });
    await page.touchscreen.tap(mx, my);
    await expect.poll(() => frame.evaluate(() => window.__menuOk)).toBe(1);
  });
});
