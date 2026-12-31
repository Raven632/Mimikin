import { devices } from '@playwright/test';
import { test, expect, openLibrary, openGame, morePeople } from '../fixtures.js';

// «Играть вместе» у хозяина на телефоне (TogetherPanel, togetherDock.js, rpg-fixes setupTogether): шторка снизу или полоса справа стоит в
// месте П игры, поэтому картинка уходит из-под неё, а с панелями самой игры они закрывают друг друга. Свёрнутая — круг под ⚙.
// Демо-игра — не RPG Maker: холст 816×624 и данные движка кладём в страницу сами, место П и его панели — настоящие
const FRAME = '.game-frame iframe';
const PHONE = { width: 390, height: 664 };
const LAND = { width: 844, height: 390 };

async function install(page) {
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.id = 'GameCanvas';
    cv.width = 816;
    cv.height = 624;
    const g = cv.getContext('2d');
    g.fillStyle = '#3f6b3a';
    g.fillRect(0, 0, 816, 624);
    document.body.appendChild(cv);
    document.getElementById('demo-game').style.display = 'none';
    function Scene_Base() {}
    Scene_Base.prototype.start = function () {};
    Object.assign(window, {
      Graphics: { width: 816, height: 624, _canvas: cv }, Scene_Base, Scene_Map: class extends Scene_Base {},
      SceneManager: { _scene: null, _nextScene: null, _sceneStarted: true },
      $gameMessage: { isBusy: () => false, hasText: () => false, isChoice: () => false, _texts: [] },
      $gameMap: { mapId: () => 1, displayName: () => '', isEventRunning: () => false, event: () => null, _interpreter: {} },
      $gamePlayer: { isTransferring: () => false }, $gameScreen: { brightness: () => 255 }, $gameSystem: { playtime: () => 60, _saveCount: 0 },
    });
    window.SceneManager._scene = new window.Scene_Map();
  });
  // Холст вписан в экран — дальше его место меняют только панели
  await expect.poll(async () => (await canvasBox(frame)).w).toBe(390);
  return frame;
}
const canvasBox = (frame) => frame.evaluate(() => { const r = document.getElementById('GameCanvas').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), right: Math.round(r.right) }; });
const placeTop = (frame) => frame.evaluate(() => window.__rpgPanel.top());
const box = async (l) => { const b = await l.boundingBox(); return b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };

async function start(page) {
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  await page.locator('#modal-play-btn').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  return install(page);
}
async function item(frame, id) {
  await frame.locator('#_sys_btn').tap();
  await frame.locator(id).tap();
}
async function openRoom(page, frame) {
  await item(frame, '#_sys_together');
  const panel = page.locator('.tg-panel');
  await expect(panel.locator('.tg-code')).toHaveAttribute('data-code', /^[A-HJ-NP-Z2-9]{6}$/, { timeout: 10_000 });
  return { panel, code: await panel.locator('.tg-code').getAttribute('data-code') };
}

test.describe('«Играть вместе» на телефоне', () => {
  test('шторка снизу: картинка игры целиком над ней, свернули — на прежнем месте; с «Подсказками» и карточкой человека они закрывают друг друга, комната та же', async ({ page }) => {
    test.setTimeout(90_000);
    await page.route(/\/hints\/[^/]+\/Ember_and_Frost\/people\?/, (route) => route.fulfill({ json: { people: [{ id: 'm', src: 'Мирта', name: 'Мирта', gender: 'f', met: true, group: 'main' }] } }));
    const frame = await start(page);
    const free = await canvasBox(frame);
    const { panel, code } = await openRoom(page, frame);
    await expect(panel).toHaveClass(/\bsheet\b/);
    const b = await box(panel);
    expect([b.x, b.w, b.y + b.h]).toEqual([0, PHONE.width, PHONE.height]);
    expect(b.h, 'не выше половины экрана').toBeLessThanOrEqual(PHONE.height / 2);
    await expect.poll(async () => (await canvasBox(frame)).y, { message: 'картинка под ⚙' }).toBe(60);
    expect((await canvasBox(frame)).bottom, 'картинка над шторкой').toBeLessThanOrEqual(b.y);

    // «Настройки комнаты» выше первого экрана, пока звать некого: картинка снова целиком над шторкой. «Назад» — к коду, и ниже шторка
    // уже не становится, картинка стоит; ещё раз — в круг, игра открыта
    await panel.locator('.tg-more').tap();
    await expect(panel.locator('.tg-modes')).toBeVisible();
    const high = await box(panel);
    expect(high.h).toBeGreaterThanOrEqual(b.h);
    await expect.poll(async () => (await canvasBox(frame)).bottom).toBeLessThanOrEqual(high.y);
    const up = await canvasBox(frame);
    await page.goBack();
    await expect(panel.locator('.tg-code')).toBeVisible();
    expect(await box(panel)).toEqual(high);
    expect(await canvasBox(frame)).toEqual(up);
    await page.goBack();
    await expect(panel).toHaveCount(0);
    await expect(page.locator('.game-frame')).toHaveCount(1);
    await expect.poll(() => canvasBox(frame)).toEqual(free);
    expect(await placeTop(frame)).toBe('');

    // Открыли «Подсказки» — комната свёрнута в круг, а место у них; нажали круг — закрылись они
    await page.locator('.tg-badge').tap();
    await expect.poll(() => placeTop(frame)).toBe('together');
    await item(frame, '#_sys_hints');
    await expect(panel).toHaveCount(0);
    await expect(frame.locator('#_hints')).toBeVisible();
    expect(await placeTop(frame)).toBe('hints');
    await page.locator('.tg-badge').tap();
    await expect(panel.locator('.tg-code')).toHaveAttribute('data-code', code);
    await expect(frame.locator('#_hints')).toBeHidden();
    expect(await placeTop(frame)).toBe('together');
    // Карточка из «Ранее в игре» (лицо) — тоже вместо неё. Встань она шагом поверх, панель, отдавая место, закрыла бы и карточку
    await page.locator(FRAME).evaluate((el) => el.contentWindow.postMessage({ type: 'rpg:whois-card', id: 'm' }, '*'));
    await expect(frame.locator('#_whois')).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => placeTop(frame)).toBe('whois-card');
    await page.locator('.tg-badge').tap();
    await expect.poll(() => placeTop(frame)).toBe('together');
    await expect(frame.locator('#_whois')).toBeHidden();
    // …и сама не возвращается, когда закрыли её крестиком
    await panel.locator('.tg-x').tap();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => canvasBox(frame)).toEqual(free);
  });

  test('лёжа — полоса справа во всю высоту, картинка левее неё; повернули обратно — снова шторка; меню ⚙ прячет её, а картинка не прыгает', async ({ page }) => {
    test.setTimeout(90_000);
    const frame = await start(page);
    const { panel, code } = await openRoom(page, frame);
    // Люди в списке уже есть — шторка своей высоты, и картинка больше не меняется
    await expect.poll(() => placeTop(frame)).toBe('together');
    const up = await canvasBox(frame);
    await page.setViewportSize(LAND);
    await expect(panel).toHaveClass(/\bstrip\b/);
    expect(await box(panel)).toEqual({ x: LAND.width - 320, y: 0, w: 320, h: LAND.height });
    await expect.poll(async () => (await canvasBox(frame)).right).toBeLessThanOrEqual(LAND.width - 320);
    await page.setViewportSize(PHONE);
    await expect(panel).toHaveClass(/\bsheet\b/);
    await expect.poll(() => canvasBox(frame)).toEqual(up);
    const say = (data) => frame.evaluate((d) => window.parent.postMessage(d, '*'), data);
    await say({ type: 'rpg:menu', on: true });
    await expect(panel).toBeHidden();
    expect(await canvasBox(frame)).toEqual(up);
    await say({ type: 'rpg:menu', on: false });
    await expect(panel).toBeVisible();
    await expect(panel.locator('.tg-code')).toHaveAttribute('data-code', code);
  });

  test('лёжа, картинка во весь экран: под ⚙ стоят кнопки пульта — круг в том же ряду левее них, плашка библиотеки тоже; обратно к 4:3 и после перезапуска при плашке — снова под ⚙', async ({ page }) => {
    const frame = await start(page);
    // Плашка библиотеки («Вышла новая версия»), пока комнаты нет: на кнопки не ложится
    await page.setViewportSize(LAND);
    await frame.evaluate(() => window.__toggleRpgStretch());
    await page.evaluate(() => window.dispatchEvent(new Event('rpg-new-version')));
    const plate = page.locator('.game-stale');
    await expect.poll(async () => { const b = await box(plate); return b && b.x + b.w; }).toBe(676);
    await plate.locator('.tg-x').tap();
    await frame.evaluate(() => window.__toggleRpgStretch());
    const { panel } = await openRoom(page, frame);
    await panel.locator('.tg-x').tap();
    const badge = page.locator('.tg-badge');
    await expect.poll(() => box(badge)).toEqual({ x: LAND.width - 56, y: 64, w: 44, h: 44 });
    await frame.evaluate(() => window.__toggleRpgStretch());
    await expect.poll(() => box(badge)).toEqual({ x: LAND.width - 12 - 4 * 44 - 3 * 8, y: 64, w: 44, h: 44 });
    const row = await frame.evaluate(() => ['_btn_hide', '_btn_moment', '_btn_rewind', '_sys_btn', '_btn_keys'].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }));
    expect(row).toEqual([[684, 64], [736, 64], [788, 64], [788, 12], [736, 12]]);
    // Плашка после P встаёт туда же, где стоял круг, — он левее неё, а не под ней: ниже ответы игры
    const say = (m) => frame.evaluate((v) => window.parent.postMessage(v, '*'), m);
    await say({ type: 'rpg:toast', on: true, bottom: 130, right: 508 });
    await expect.poll(() => box(badge)).toEqual({ x: LAND.width - 508 - 8 - 44, y: 64, w: 44, h: 44 });
    await say({ type: 'rpg:toast', on: false });
    // Окно обмена лёжа (rpg:panel, right 1) стоит посередине и накрывает кнопки угла: круг под их рядом у края, а не левее — там он лёг
    // бы на само окно; ряда нет — под ⚙
    await say({ type: 'rpg:panel', open: true, right: 1, bottom: 0 });
    await expect.poll(() => box(badge)).toEqual({ x: LAND.width - 56, y: 116, w: 44, h: 44 });
    await frame.evaluate(() => window.__toggleRpgStretch());
    await expect.poll(() => box(badge)).toEqual({ x: LAND.width - 56, y: 64, w: 44, h: 44 });
    await say({ type: 'rpg:panel', open: false });
    await expect.poll(async () => (await box(badge)).x).toBe(LAND.width - 56);
    // Игру перезапустили, пока плашка на экране: сказать «ушла» она уже не могла, а круг остался бы посреди картинки
    await say({ type: 'rpg:toast', on: true, bottom: 130, right: 508 });
    await expect.poll(async () => (await box(badge)).x).toBeLessThan(400);
    await frame.evaluate(() => { window.location.reload(); }).catch(() => {});
    await expect.poll(async () => (await box(badge))?.x, { timeout: 15_000 }).toBe(LAND.width - 56);
  });

  test('ручку потянули вниз — панель свернулась; игра перезапустилась при открытой панели — место снова её', async ({ page }) => {
    test.setTimeout(90_000);
    const frame = await start(page);
    const { panel } = await openRoom(page, frame);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
    const g = await box(panel.locator('.tg-grip'));
    const x = g.x + g.w / 2, y = g.y + g.h / 2;
    await touch('touchStart', [x, y]);
    for (let d = 20; d <= 120; d += 20) await touch('touchMove', [x, y + d]);
    // Отпускаем с остановкой: после броска Chrome первое касание не считает нажатием — им он «ловит» прокрутку
    await page.waitForTimeout(200);
    await touch('touchEnd');
    await expect(panel).toHaveCount(0);
    await page.locator('.tg-badge').tap();
    await expect.poll(() => placeTop(frame)).toBe('together');
    await frame.evaluate(() => location.reload()).catch(() => { /* страница ушла вместе с ответом */ });
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
    const again = await (await page.locator(FRAME).elementHandle()).contentFrame();
    await expect(panel).toBeVisible();
    await expect.poll(() => again.evaluate(() => (window.__rpgPanel ? window.__rpgPanel.top() : 'нет')), { timeout: 10_000 }).toBe('together');
  });

  test('меню ⚙ над комнатой и поворот: на планшете остаётся открытым, на телефоне полоса занимает его угол — закрывается, и игра не стоит под невидимым меню', async ({ page }) => {
    test.setTimeout(90_000);
    const frame = await start(page);
    const { panel } = await openRoom(page, frame);
    const gear = frame.locator('#_sys_panel');
    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(panel).toHaveClass(/\bsheet\b/);
    await frame.locator('#_sys_btn').tap();
    await expect(gear).toBeVisible();
    for (const size of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }]) {
      await page.setViewportSize(size);
      await expect.poll(() => placeTop(frame)).toBe(size.width < size.height ? 'together' : '');
      await expect(gear, 'меню закрывает человек, а не поворот').toBeVisible();
      await expect(panel).toBeHidden();
    }
    await page.setViewportSize(PHONE);
    await expect.poll(async () => (await canvasBox(frame)).w).toBeLessThanOrEqual(PHONE.width);
    await expect(gear).toBeVisible();
    await page.setViewportSize(LAND);
    await expect(panel).toHaveClass(/\bstrip\b/);
    await expect(panel, 'рамка знает, что меню закрыто').toBeVisible();
    expect(await gear.evaluate((el) => el.classList.contains('_open'))).toBe(false);
  });

  test('меню ⚙ открыли, пока страница игры догружалась: круг не ложится на его плитки и тогда, когда она загрузилась', async ({ page }) => {
    test.setTimeout(90_000);
    let go;
    const gate = new Promise((r) => { go = r; });
    // Картинка держит загрузку страницы: код игры уже работает, а load ещё впереди
    await page.addInitScript(() => { try { if (sessionStorage.getItem('slow')) document.addEventListener('DOMContentLoaded', () => { document.body.appendChild(new Image()).src = '/slow.png'; }); } catch { /* без хранилища */ } });
    await page.route(/\/slow\.png$/, async (route) => { await gate; await route.fulfill({ status: 404, body: '' }).catch(() => {}); });
    const frame = await start(page);
    const { panel } = await openRoom(page, frame);
    await panel.locator('.tg-x').tap();
    const badge = page.locator('.tg-badge');
    await expect(badge).toBeVisible();
    await frame.evaluate(() => { sessionStorage.setItem('slow', '1'); window.location.reload(); }).catch(() => {});
    await expect.poll(() => frame.evaluate(() => sessionStorage.getItem('slow') && document.readyState).catch(() => '')).toBe('interactive');
    // Рамка отвечает на load этим сообщением — после него она о загрузке знает
    await frame.evaluate(() => window.addEventListener('message', (e) => { if (e.data?.type === 'rpg:fs-state') window.__told = true; }));
    await frame.locator('#_sys_btn').tap();
    await expect(frame.locator('#_sys_panel')).toBeVisible();
    await expect(badge).toBeHidden();
    go();
    await expect.poll(() => frame.evaluate(() => window.__told === true)).toBe(true);
    await expect(frame.locator('#_sys_panel')).toBeVisible();
    await expect(badge).toBeHidden();
    await frame.locator('#_sys_btn').tap();
    await expect(badge).toBeVisible();
  });

  test('медленная сеть: «Игра ещё загружается» и «В библиотеку» стоят над шторкой комнаты и левее полосы, кнопка нажимается', async ({ page }) => {
    await page.clock.install();
    let go;
    const gate = new Promise((r) => { go = r; });
    await page.route((u) => u.port === '3001', async (route) => { if (route.request().resourceType() === 'document') await gate; await route.continue().catch(() => {}); });
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await morePeople(page);
    await page.locator('.modal-content .act-together').click();
    const panel = page.locator('.tg-panel');
    await expect(panel.locator('.tg-code')).toBeVisible({ timeout: 10_000 });
    await page.clock.fastForward(9000);
    const slow = page.locator('.game-frame-slow');
    await expect(slow.locator('button')).toBeVisible();
    for (const [size, kind] of [[LAND, 'strip'], [{ width: 667, height: 375 }, 'strip'], [PHONE, 'sheet']]) {
      await page.setViewportSize(size);
      await expect(panel).toHaveClass(new RegExp(`\\b${kind}\\b`));
      const p = await box(panel);
      for (const part of ['.game-frame-wait .mimic-wait', '.game-frame-slow p', '.game-frame-slow button']) {
        const b = await box(page.locator(part));
        expect(b.x + b.w <= p.x || b.y + b.h <= p.y, `${part} не под панелью, ${size.width}×${size.height}`).toBe(true);
      }
    }
    await slow.locator('button').tap();
    await expect(page.locator('.game-frame')).toHaveCount(0);
    go();
  });

  test('круг под ⚙ не лежит на крестике шторки, что дошла до верха: во весь экран или с клавиатурой его нет, опустилась — снова есть', async ({ page }) => {
    test.setTimeout(90_000);
    const frame = await start(page);
    const { panel } = await openRoom(page, frame);
    await panel.locator('.tg-x').tap();
    const badge = page.locator('.tg-badge');
    await expect(badge).toBeVisible();
    // Клавиатуры в тесте нет: подменяем высоту видимого окна, как её меняет телефон
    const keyboard = (h) => frame.evaluate((v) => { const vv = window.visualViewport; if (v) Object.defineProperty(vv, 'height', { configurable: true, get: () => v }); else delete vv.height; vv.dispatchEvent(new Event('resize')); }, h);
    for (const [name, root, handle, field, x] of [['#_sys_cheat', '#_cheats', '._ch_handle', '._ch_q', '._ch_x1'], ['#_sys_hints', '#_hints', '._h_handle', '._h_in', '._h_x']]) {
      await item(frame, name);
      const sheet = frame.locator(root);
      await expect(sheet).toBeVisible();
      await expect(badge).toBeVisible();
      // Щелчок в точке пункта меню первые 0,35 с гасится
      await page.waitForTimeout(400);
      await sheet.locator(handle).tap();
      await expect(badge).toBeHidden();
      await sheet.locator(handle).tap();
      await expect(badge).toBeVisible();
      // После ручки щелчки гасятся столько же: дальше по шторке бьют не раньше
      await page.waitForTimeout(400);
      await sheet.locator(field).tap();
      await keyboard(330);
      await expect(badge).toBeHidden();
      await expect(frame.locator('#_sys_btn')).toBeHidden();
      await keyboard(0);
      await expect(badge).toBeVisible();
      await expect(frame.locator('#_sys_btn')).toBeVisible();
      await sheet.locator(x).tap();
      await expect(sheet).toBeHidden();
    }
  });

  test('страница игры, которая места не даёт (старая): короткое окно под ⚙, картинка на месте', async ({ page }) => {
    test.setTimeout(90_000);
    // Старая страница о месте молчит. Слушатель стоит раньше слушателей библиотеки
    await page.addInitScript(() => window.addEventListener('message', (e) => { if (e.data && e.data.type === 'rpg:place') e.stopImmediatePropagation(); }, true));
    const frame = await start(page);
    const free = await canvasBox(frame);
    const { panel } = await openRoom(page, frame);
    await expect(panel).not.toHaveClass(/sheet|strip/);
    const b = await box(panel);
    expect([b.y, b.x + b.w]).toEqual([64, PHONE.width - 12]);
    expect(b.h).toBeLessThanOrEqual(PHONE.height / 2);
    expect(await canvasBox(frame)).toEqual(free);
  });

  test('круг под ⚙: число гостей и стуков, имя для чтения вслух; стук встаёт под ним и его не двигает; под панелью игры ждёт числом', async ({ page, browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const name = testInfo.retry ? `Рита${testInfo.retry}` : 'Рита';
    await page.request.post('/api/users', { data: { name, shown: name, password: 'temp-pass-1' } });
    const ctx = await browser.newContext({ ...devices['Desktop Chrome'], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
    try {
      expect((await ctx.request.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
      expect((await ctx.request.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'together-pass-1' } })).ok()).toBeTruthy();
      const frame = await start(page);
      const { panel, code } = await openRoom(page, frame);
      await panel.locator('.tg-x').tap();
      const badge = page.locator('.tg-badge');
      await expect(badge).toHaveAttribute('aria-label', 'Играть вместе. Пока никого');
      await expect(badge).toHaveText('');
      expect(await badge.getAttribute('data-tip'), 'всплывающей подписи нет').toBeNull();
      const at = await box(badge);
      const gear = await box(page.frameLocator(FRAME).locator('#_sys_btn'));
      expect([at.w, at.h]).toEqual([44, 44]);
      expect(at.x + at.w, 'под ⚙').toBe(gear.x + gear.w);

      const guest = await ctx.newPage();
      await guest.goto(`/?join=${code}`);
      const knock = page.locator('.tg-dock .tg-plate', { hasText: `${name} хочет присоединиться` });
      await expect(knock).toBeVisible({ timeout: 20_000 });
      expect(await box(badge), 'круг не прыгает').toEqual(at);
      expect((await box(knock)).y).toBeGreaterThanOrEqual(at.y + at.h);

      await item(frame, '#_sys_hints');
      await expect(knock).toHaveCount(0);
      await expect(badge.locator('.tg-badge-n.wait')).toHaveText('1');
      await expect(badge).toHaveAttribute('aria-label', 'Играть вместе. Пока никого. Ждут ответа: 1');
      expect(await box(badge)).toEqual(at);
      await frame.locator('#_hints ._mk_x').first().tap();
      // Панель открыта, а список прокручен: стук не остаётся за верхним краем
      await badge.tap();
      const inside = panel.locator('.tg-plate', { hasText: name });
      await expect(inside).toBeVisible();
      expect(await panel.locator('.tg-body').evaluate((el) => { el.scrollTop = 9999; return el.scrollTop; }), 'список прокручивается').toBeGreaterThan(20);
      await expect(inside).toBeInViewport({ ratio: 0.99 });
      await panel.locator('.tg-x').tap();
      await knock.getByRole('button', { name: 'Пустить' }).tap();
      await expect(badge).toHaveText('1', { timeout: 15_000 });
      await expect(badge).toHaveAttribute('aria-label', 'Играть вместе. Смотрят: 1');
      expect(await box(badge)).toEqual(at);

      // «По очереди»: «Передать управление» — на первом экране, и имена видны сразу, хотя список раскрылся ниже края шторки
      await badge.tap();
      await panel.locator('.tg-more').tap();
      await panel.locator('[data-mode="turns"]').tap();
      await panel.locator('.tg-back').tap();
      await panel.getByRole('button', { name: 'Передать управление' }).tap();
      await expect(panel.locator('.tg-pick-btn', { hasText: name })).toBeInViewport({ ratio: 0.99 });
    } finally {
      await ctx.close();
    }
  });
});
