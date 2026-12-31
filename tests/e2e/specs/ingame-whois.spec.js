import { test, expect, openLibrary, openGame } from '../fixtures.js';

// «Кто есть кто» в игре и место П (rpg-fixes: setupPanelPlace, setupWhois, «Подсказки», чит-меню). Демо-игра — не RPG Maker: холст 816×624,
// окно имени и сообщения, переменные и карту кладём в страницу сами; панели, стили, rpg-fixes и cheats.js — настоящие, с сервера игр.
// Люди и «Что дальше с ней» — подставной ответ сервера (/hints/…/people)
const FRAME = '.game-frame iframe';
const GAME = 'Ember_and_Frost';
const PEOPLE = [
  { id: 'm', src: 'Vesna', name: 'Vesna', gender: 'f', role: 'спутница Greta', met: true, group: 'main', scenes: 43, found: 5, start: ['Сбежала из тюрьмы вместе с Greta. Резкая: торопит её и злится, когда та отстаёт.'],
    stats: [{ v: 25, name: 'Openness (Vesna)', label: 'Открытость' }], at: ['m1e3'] },
  { id: 'r', src: 'Greta', name: 'Greta', gender: 'f', role: 'главная героиня', met: true, group: 'main', scenes: 200, found: 12, at: ['m1e1'] },
  { id: 'g', src: 'Tobo', name: 'Tobo', gender: 'm', role: 'деревенский врач', met: true, group: 'minor', at: ['m1e5'], ready: true },
  { id: 'z', src: 'Tarn', name: 'Tarn', gender: 'f', met: false, group: 'scenes', scenes: 4, at: ['m1e9'] },
];
const NEXT = { ev: 'm1e3p1', sure: true, at: { map: 'Больница', id: 1, event: 'Врач', seen: true }, need: [{ kind: 'var', name: 'открытость', want: 3, now: 2 }] };

async function startGame(page, viewport, { people = PEOPLE, next = NEXT } = {}) {
  await page.route(new RegExp(`:3001/marks/[^/]+/${GAME}`), (route) => route.fulfill({ json: route.request().method() === 'GET' ? [] : { id: 'p1' } }));
  await page.route(new RegExp(`:3001/journal/[^/]+/${GAME}`), (route) => route.fulfill({ json: { id: 'j1' } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/state(\\?.*)?$`), (route) => route.fulfill({ json: { chosen: [], sceneCes: [], unseenMaps: [] } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/people/m/next`), (route) => route.fulfill({ json: next }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/people\\?`), (route) => route.fulfill({ json: { people } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}/ask(\\?.*)?$`), (route) => route.fulfill({ json: { allowed: false, reason: 'no-engine' } }));
  await page.route(new RegExp(`:3001/hints/[^/]+/${GAME}(\\?.*)?$`), (route) => route.fulfill({ json: { docs: [{ name: 'readme.txt', rel: 'readme.txt' }], guides: [], note: '' } }));
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  await page.setViewportSize(viewport);
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(() => {
    // Холст игры 816×624 («4:3»): rpg-fixes вписывает его в область игры (без панели П) — по нему видно, что игра уменьшилась
    const cv = document.createElement('canvas');
    cv.id = 'GameCanvas';
    cv.width = 816;
    cv.height = 624;
    const g = cv.getContext('2d');
    g.fillStyle = '#3f6b3a'; g.fillRect(0, 0, 816, 624);
    g.fillStyle = '#c9a27a'; g.fillRect(380, 280, 40, 60);
    g.fillStyle = 'rgba(14,14,18,0.8)'; g.fillRect(8, 444, 800, 172); g.fillRect(8, 396, 150, 44);
    g.fillStyle = '#e8dfc8'; g.font = '28px monospace'; g.fillText('Vesna', 24, 428); g.fillText('Huff... Huff...', 30, 490);
    document.body.appendChild(cv);
    document.getElementById('demo-game').style.display = 'none';
    // Окно имени и окно сообщения — как у MZ: worldTransform в точках игры; реплика допечатана (_textState пуст)
    const nameWin = { _name: 'Vesna', visible: true, openness: 255, width: 150, height: 44, worldTransform: { tx: 8, ty: 396 } };
    const msgWin = { _textState: null, visible: true, openness: 255, width: 800, height: 172, x: 8, y: 444, worldTransform: { tx: 8, ty: 444 } };
    function Scene_Base() {}
    Scene_Base.prototype.start = function () {};
    Object.assign(window, {
      Graphics: { width: 816, height: 624, _canvas: cv }, Scene_Base, Scene_Map: class extends Scene_Base {},
      SceneManager: { _scene: null, _nextScene: null, _sceneStarted: true },
      $gameMessage: { speakerName: () => 'Vesna', faceName: () => '', faceIndex: () => 0, allText: () => 'Huff... Huff...', isBusy: () => true, hasText: () => true, isChoice: () => false, _texts: ['Huff... Huff...'] },
      $gameVariables: { value: (v) => (v === 25 ? window.__open || 2 : 0) },
      $gameMap: { mapId: () => 1, displayName: () => 'Деревня', isEventRunning: () => true, event: (id) => (id === 3 ? { x: 5, y: 5 } : null), _interpreter: {} },
      $gamePlayer: { isTransferring: () => false }, $gameScreen: { brightness: () => 255 }, $gameSystem: { playtime: () => 60, _saveCount: 0 },
    });
    window.SceneManager._scene = Object.assign(new window.Scene_Map(), { _nameBoxWindow: nameWin, _messageWindow: msgWin });
  });
  // Данные людей грузятся, когда окно имени на экране (раз в секунду)
  await frame.waitForFunction(() => !!window.__rpgWhoNow && !!window.__rpgWhoNow(), null, { timeout: 8000 });
  return { frame, game: page.frameLocator(FRAME) };
}
// Окно имени на странице: где холст и в каком масштабе — так, как его поставил rpg-fixes
const nameAt = (frame) => frame.evaluate(() => {
  const r = Graphics._canvas.getBoundingClientRect();
  const k = r.width / Graphics.width;
  return { x: r.left + (8 + 75) * k, y: r.top + (396 + 22) * k };
});
const canvasBox = (frame) => frame.evaluate(() => { const r = Graphics._canvas.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; });

test('карточка в игре на компьютере: окно имени — полоса справа 440, игра уменьшилась и под ней не лежит, ⚙ спрятана; строка числа — чит-меню шагом «‹ Vesna» с её именем в поиске; Escape — шаг назад', async ({ page }) => {
  const { frame, game } = await startGame(page, { width: 1440, height: 900 });
  const before = await canvasBox(frame);
  const at = await nameAt(frame);
  await page.mouse.click(at.x, at.y);
  const card = game.locator('#_whois');
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  expect([Math.round(box.x), Math.round(box.width), Math.round(box.height)]).toEqual([1000, 440, 900]);
  await expect(card.locator('._w_title')).toHaveText('Кто есть кто');
  await expect(card.locator('._w_name')).toHaveText('Vesna');
  await expect(card.locator('._w_count')).toHaveText('43 сцены, найдено 5');
  await expect(card.locator('._w_ntext')).toHaveText('Ближайшая сцена — Больница: открытость от 3, у вас 2');
  await expect(card.getByRole('button', { name: 'Показать путь' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Её сцены' })).toBeVisible();
  // Золотом залита одна главная — «Её сцены»; у второй подпись светлая
  await expect(card.locator('._w_main')).toHaveCSS('background-color', 'rgb(201, 168, 76)');
  await expect(card.getByRole('button', { name: 'Показать путь' })).toHaveCSS('color', 'rgb(232, 223, 200)');
  // Игра — слева от полосы и меньше; ⚙ спрятана: угол занят панелью
  const after = await canvasBox(frame);
  expect(after.x + after.w).toBeLessThanOrEqual(1000);
  expect(after.w).toBeLessThan(before.w);
  await expect(game.locator('#_sys_menu_container')).toBeHidden();
  await page.screenshot({ path: 'e2e/report/ingame-whois-card-desktop.png' });
  // «Числа персонажа»: живые, с изменением
  await frame.evaluate(() => { window.__open = 3; });
  const num = card.locator('._w_num').first();
  await expect(num).toContainText('Открытость');
  await expect(num.locator('._w_val')).toHaveText('3');
  await expect(num.locator('._w_diff')).toHaveText('+1');
  // Строка числа — чит-меню шагом, в том же месте, поиск — её имя
  await num.click();
  const cheats = game.locator('#_cheats');
  await expect(cheats).toBeVisible({ timeout: 10_000 });
  await expect(card).toBeHidden();
  await expect(cheats.locator('._ch_pback')).toHaveText('Vesna');
  await expect(cheats.locator('input._ch_q')).toHaveValue('Vesna');
  const cb = await cheats.boundingBox();
  expect([Math.round(cb.x), Math.round(cb.width)]).toEqual([1000, 440]);
  await page.screenshot({ path: 'e2e/report/ingame-whois-cheats-step.png' });
  // Первые 0,35 с чит-меню не принимает щелчки: это щелчок пальца, которым его открыли (cheats.js, build)
  await page.waitForTimeout(400);
  await cheats.locator('._ch_pback').click();
  await expect(cheats).toBeHidden();
  await expect(card).toBeVisible();
  // Escape — закрыть (первый шаг); игра снова во всё окно, ⚙ на месте
  await frame.evaluate(() => document.body.focus());
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await expect(game.locator('#_sys_menu_container')).toBeVisible();
  expect(await canvasBox(frame)).toEqual(before);
});

// Имена, которые «Кто есть кто» перевёл само (сервер: orig — как в игре, spoil — кто в имени назван и похоже ли на сцену): под «Без
// спойлеров» (nospoil=1 в адресе игры; тесты по умолчанию его выключают, fixtures.js) имя с ещё не встреченной Tarn остаётся как в игре,
// имя с встреченной Vesna — переводом; без замка — переводом всё
const TL_PEOPLE = PEOPLE.map((p) => (p.id === 'm' ? { ...p, stats: [
  { v: 26, name: 'ターンとの絆', tr: { ru: 'Связь с Тарн' }, orig: 'ターンとの絆', spoil: { who: ['z'] } },
  { v: 27, name: 'ヴェスナの勇気', tr: { ru: 'Смелость Весны' }, orig: 'ヴェスナの勇気', spoil: { who: ['m'] } },
] } : p));
const TL_NEXT = { ...NEXT, need: [{ kind: 'sw', name: 'Тарн отравлена', orig: 'ターンが道に迷い中', spoil: { who: ['z'] }, want: true, now: false }] };
for (const locked of [true, false]) {
  test(`карточка в игре: перевод «Кто есть кто» ${locked ? 'под «Без спойлеров» — имя с невстреченной как в игре, со встреченной переводом' : 'без замка — переводом'}`, async ({ page }) => {
    if (locked) await page.addInitScript(() => localStorage.setItem('rpg_scenes_nospoil', '1'));
    const { frame, game } = await startGame(page, { width: 1440, height: 900 }, { people: TL_PEOPLE, next: TL_NEXT });
    const at = await nameAt(frame);
    await page.mouse.click(at.x, at.y);
    const card = game.locator('#_whois');
    await expect(card).toBeVisible();
    await expect(card.locator('._w_ntext')).toHaveText(`Ближайшая сцена — Больница: «${locked ? 'ターンが道に迷い中' : 'Тарн отравлена'}» включено`);
    await expect(card.locator('._w_num ._w_lab')).toHaveText([locked ? 'ターンとの絆' : 'Связь с Тарн', 'Смелость Весны']);
  });
}

test('«Подсказки» на компьютере: «Кто здесь» лицами первым блоком, «Все люди 4 ›» — список шагом «‹ Подсказки», строка — карточка «‹ Все люди»; «В самой игре ›» — выключатель нажатия на имя', async ({ page }) => {
  const { frame, game } = await startGame(page, { width: 1440, height: 900 });
  await game.locator('#_sys_btn').click();
  await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).click();
  const hints = game.locator('#_hints');
  await expect(hints).toBeVisible();
  const hb = await hints.boundingBox();
  expect([Math.round(hb.x), Math.round(hb.width)]).toEqual([1000, 440]);
  // Говорит Vesna — первой и с подписью; невстреченной Tarn нет, хотя её событие на этой карте
  const faces = hints.locator('._w_hf');
  await expect(faces).toHaveCount(3);
  await expect(faces.first()).toContainText('Vesna');
  await expect(faces.first().locator('._w_hs')).toHaveText('говорит');
  await expect(hints.locator('._w_hf', { hasText: 'Tarn' })).toHaveCount(0);
  await expect(hints.locator('._w_hf', { hasText: 'Tobo' }).locator('._w_dot')).toHaveCount(1);
  await expect(hints.locator('._h_step', { hasText: 'Все люди' })).toContainText('4');
  await expect(hints.locator('._h_step', { hasText: 'Куда идти' })).toContainText('бесплатно');
  await page.screenshot({ path: 'e2e/report/ingame-whois-hints-desktop.png' });
  await hints.locator('._h_step', { hasText: 'Все люди' }).click();
  const list = game.locator('#_whois');
  await expect(list).toBeVisible();
  await expect(hints).toBeHidden();
  await expect(list.locator('._w_back')).toHaveText('Подсказки');
  await expect(list.locator('._w_ltitle')).toHaveText('Все люди игры4');
  await expect(list.locator('._w_grp')).toHaveText(['Главные2', 'Со сценами1', 'Эпизодические1']);
  await list.locator('._w_row', { hasText: 'главная героиня' }).click();
  await expect(list.locator('._w_back')).toHaveText('Все люди');
  await expect(list.locator('._w_name').first()).toHaveText('Greta');
  // Перемотка поверх карточки: Escape закрывает её, а карточка под ней на месте
  await page.keyboard.press('Backspace');
  await expect(game.locator('#_rewind')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(game.locator('#_rewind')).toBeHidden();
  await expect(list.locator('._w_name').first()).toHaveText('Greta');
  await page.keyboard.press('Escape');
  await expect(list.locator('._w_ltitle')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hints).toBeVisible();
  await expect(list).toBeHidden();
  // «В самой игре ›» — шаг с настройками; выключатель нажатия на имя или лицо по умолчанию включён и запоминается на игру
  await hints.locator('._h_step', { hasText: 'В самой игре' }).click();
  const tap = hints.getByRole('switch', { name: 'Нажатие на имя или лицо открывает карточку' });
  await expect(tap).toHaveAttribute('aria-checked', 'true');
  await tap.click();
  await expect(tap).toHaveAttribute('aria-checked', 'false');
  expect(await frame.evaluate((id) => JSON.parse(localStorage.getItem(`rpgfix_game_${id}`) || '{}').nameTap, GAME)).toBe(false);
  await hints.locator('._h_hback').click();
  await hints.locator('._h_x').click();
  await expect(hints).toBeHidden();
  // Выключено — окно имени карточку не открывает
  const at = await nameAt(frame);
  await page.mouse.click(at.x, at.y);
  await page.waitForTimeout(400);
  await expect(game.locator('#_whois')).toBeHidden();
});

// Момент (P) в миниатюре движка: кадр — сам холст, сейв — пустой (на сервер не уходит: marks подставные)
const momentReady = (frame) => frame.evaluate(() => {
  SceneManager.snap = () => ({ canvas: Graphics._canvas });
  window.JsonEx = { stringify: JSON.stringify };
  window.DataManager = { makeSaveContents: () => ({}) };
  document.body.focus();
});
const rectOf = (frame, sel) => frame.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; }, sel);
const cross = (a, b) => !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test('P при открытой карточке шагом: плашка после P — первой строкой в панели под шапкой, сдвигает карточку; «‹ Подсказки» и × открыты', async ({ page }) => {
  const { frame, game } = await startGame(page, { width: 1440, height: 900 });
  await game.locator('#_sys_btn').click();
  await game.locator('#_sys_panel ._sys_item', { hasText: 'Подсказки' }).click();
  // Карточку ещё не открывали, а лица уже в нашем стиле, не в белых кнопках браузера
  const face = game.locator('#_hints ._w_hf', { hasText: 'Vesna' });
  await expect(face).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(face).toHaveCSS('border-top-width', '0px');
  await face.click();
  const card = game.locator('#_whois');
  await expect(card.locator('._w_back')).toHaveText('Подсказки');
  const before = await card.locator('._w_card').boundingBox();
  await momentReady(frame);
  await page.keyboard.press('p');
  const shot = card.locator('._rpg_slot #_shot');
  await expect(shot).toBeVisible();
  const [head, sb, top] = await Promise.all([card.locator('._w_head').boundingBox(), shot.boundingBox(), card.locator('._w_card').boundingBox()]);
  expect(sb.y).toBeGreaterThanOrEqual(head.y + head.height - 1);
  expect(top.y, 'карточка ниже плашки, а не под ней').toBeGreaterThanOrEqual(sb.y + sb.height - 1);
  await expect(card.locator('._w_back')).toBeVisible();
  await expect(card.locator('._w_head ._mk_x')).toBeVisible();
  // Плашка — в панели, не на игре
  const cv = await canvasBox(frame);
  expect(sb.x).toBeGreaterThanOrEqual(cv.x + cv.w - 1);
  await page.screenshot({ path: 'e2e/report/ingame-whois-shot-in-panel.png' });
  // «Подписать», начали писать, Esc: отменяется подпись (набранное не записывается), а не шаг панели; плашка ушла — место под шапкой
  // свободно, карточка там, где была
  await shot.locator('._t_sign').click();
  await expect(shot.locator('input')).toBeFocused();
  const signed = [];
  page.on('request', (r) => { if (r.method() === 'PATCH') signed.push(r.url()); });
  await page.keyboard.type('Передумал');
  await page.keyboard.press('Escape');
  await expect(card.locator('._w_back')).toHaveText('Подсказки');
  await expect(card.locator('._rpg_slot #_shot')).toHaveCount(0);
  expect(Math.round((await card.locator('._w_card').boundingBox()).y)).toBe(Math.round(before.y));
  // Плашка видна, а панель закрыли (×) — плашка не пропадает с панелью, а встаёт на своё место над игрой
  await momentReady(frame);
  await page.keyboard.press('p');
  await expect(shot).toBeVisible();
  await card.locator('._w_head ._mk_x').click();
  await expect(card).toBeHidden();
  await expect(game.locator('body > #_shot')).toBeVisible();
  expect(signed).toEqual([]);
});

test.describe('телефон', () => {
  // Палец: цели от 44 px считаются для (pointer: coarse)
  test.use({ hasTouch: true });
  test('стоя: карточка — шторка снизу, игра поднялась к верху под ⚙, все цели от 44 px; лёжа: полоса 320, игра слева от неё', async ({ page }) => {
    const { frame, game } = await startGame(page, { width: 390, height: 844 });
    const at = await nameAt(frame);
    await page.mouse.click(at.x, at.y);
    const card = game.locator('#_whois');
    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    expect(Math.round(box.x)).toBe(0);
    expect(Math.round(box.width)).toBe(390);
    expect(Math.round(box.y + box.height)).toBe(844);
    // Крестик — круг 44 в 12 px от края, как у всех панелей поверх игры; лёжа — тоже
    const x = async (sel) => { const b = await card.locator(sel).boundingBox(); return [Math.round(b.width), Math.round(page.viewportSize().width - b.x - b.width)]; };
    expect(await x('._w_cardx')).toEqual([44, 12]);
    const cv = await canvasBox(frame);
    expect(cv.y).toBe(60);
    expect(cv.y + cv.h).toBeLessThanOrEqual(Math.round(box.y) + 1);
    await expect(game.locator('#_sys_btn')).toBeVisible();
    // Цели от 44 px
    const small = await frame.evaluate(() => [...document.querySelectorAll('#_whois button')].map((n) => ({ n, r: n.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0 && r.height < 43.5).map(({ n, r }) => `${n.className} ${Math.round(r.width)}×${Math.round(r.height)}`));
    expect(small).toEqual([]);
    await page.screenshot({ path: 'e2e/report/ingame-whois-card-phone.png' });
    await card.locator('._w_cardx').click();
    await expect(card).toBeHidden();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(300);
    const at2 = await nameAt(frame);
    await page.mouse.click(at2.x, at2.y);
    await expect(card).toBeVisible();
    const lb = await card.boundingBox();
    expect([Math.round(lb.x), Math.round(lb.width), Math.round(lb.height)]).toEqual([524, 320, 390]);
    const cv2 = await canvasBox(frame);
    expect(cv2.x + cv2.w).toBeLessThanOrEqual(524);
    expect(await x('._w_head ._mk_x')).toEqual([44, 12]);
    await page.screenshot({ path: 'e2e/report/ingame-whois-card-landscape.png' });
  });
  test('лёжа 844×390: карточка → «Показать путь» → сообщение: плашка цели и сообщение одно под другим, не на ⌨ и ⚙', async ({ page }) => {
    const { frame, game } = await startGame(page, { width: 844, height: 390 });
    // Карта в миниатюре для метки цели: клетки 48, всё проходимо, она — в 3 клетках от героя
    await frame.evaluate(() => {
      const her = { x: 5, y: 5, _realX: 5, _realY: 5, _erased: false };
      Object.assign($gameMap, { event: (id) => (id === 3 ? her : null), width: () => 17, height: () => 13, isLoopHorizontal: () => false, isLoopVertical: () => false,
        tileWidth: () => 48, tileHeight: () => 48, adjustX: (x) => x, adjustY: (y) => y, eventsXy: () => [] });
      Object.assign($gamePlayer, { x: 2, y: 5, canPass: () => true });
    });
    const at = await nameAt(frame);
    await page.mouse.click(at.x, at.y);
    const card = game.locator('#_whois');
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Показать путь' }).click();
    await expect(card).toBeHidden();
    // Разговор кончился: посреди него метки нет (картинка важнее)
    await frame.evaluate(() => { $gameMessage.isBusy = () => false; $gameMap.isEventRunning = () => false; });
    await expect(game.locator('#_goal ._g_plate')).toBeVisible();
    await expect(game.locator('#_sys_btn')).toBeVisible();
    // Сообщение: P без кадра движка — «Не получилось…» в столбике С
    await frame.evaluate(() => document.body.focus());
    await page.keyboard.press('p');
    await expect(game.locator('#_game_note')).toBeVisible();
    const [plate, note, gear, keys] = await Promise.all(['#_goal ._g_plate', '#_game_note', '#_sys_btn', '#_btn_keys'].map((s) => rectOf(frame, s)));
    expect(cross(plate, note), 'плашка цели и сообщение не друг на друге').toBe(false);
    expect(note.top).toBeGreaterThanOrEqual(plate.bottom);
    for (const [name, r] of [['плашка цели', plate], ['сообщение', note]]) {
      expect(cross(r, gear), `${name} не на ⚙`).toBe(false);
      expect(cross(r, keys), `${name} не на ⌨`).toBe(false);
    }
    await page.screenshot({ path: 'e2e/report/ingame-whois-goal-note-landscape.png' });
  });
});
