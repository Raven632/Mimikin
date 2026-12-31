import { devices } from '@playwright/test';
import { test, expect, USER, openLibrary, openGame, menu, openSettingsTab, morePeople, onStage } from '../fixtures.js';

// «Играть вместе» (api/src/routes/together.js, api/public/together-host.js, frontend together.js, TogetherPanel, TogetherView):
// два браузера. Хозяин — компьютер с игрой в рамке, гость — телефон (iPhone 13) другого человека или того же. Демо-игра — не
// RPG Maker: что читает together-host.js, кладём в страницу игры сами — холст известного цвета, который всё время рисуется,
// звук генератора через WebAudio._masterGainNode, состояние клавиш движка Input._currentState и его кадр
// SceneManager.updateInputData. Камера и микрофон не нужны: поток — это холст и звук игры
const FRAME = '.game-frame iframe';
const GAME_PORT = ':3001';

// Подставной движок MV в странице игры. __seen — что увидела «игра»: сколько кадров были зажаты right, ok, escape и касания
async function fakeEngine(page) {
  const frame = await (await page.locator(FRAME).elementHandle()).contentFrame();
  await frame.evaluate(() => {
    const W = 816, H = 624;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H; canvas.id = 'tg-fake'; canvas.tabIndex = 0;
    canvas.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:1';
    document.body.appendChild(canvas);
    const g = canvas.getContext('2d');
    const ctx = new AudioContext();
    const master = ctx.createGain();
    master.connect(ctx.destination);
    const osc = ctx.createOscillator();
    osc.frequency.value = 440;
    osc.connect(master);
    osc.start();
    // Звук без нажатия браузер не пускает — нажатие в игру его включит (тест щёлкает по холсту)
    document.addEventListener('pointerdown', () => ctx.resume(), true);
    window.Graphics = { _canvas: canvas, width: W, height: H };
    window.WebAudio = { _context: ctx, _masterGainNode: master };
    window.Input = { keyMapper: { 13: 'ok', 32: 'ok', 90: 'ok', 27: 'escape', 88: 'escape', 37: 'left', 38: 'up', 39: 'right', 40: 'down', 16: 'shift', 17: 'control' }, _currentState: {} };
    window.__seen = { right: 0, ok: 0, escape: 0, taps: [] };
    window.TouchInput = { _screenPressed: false, _onTrigger: (x, y) => window.__seen.taps.push([x, y]), _onMove() {}, _onRelease() {} };
    window.Scene_Map = class {};
    window.$gameMessage = { isBusy: () => false };
    // Как у движка: состояние клавиш читается внутри updateInputData (Input.update) — там и считаем
    // _sceneStarted, как у MV после старта сцены: иначе сторож загрузки rpg-fixes через 20 с закрывает игру «Игра не догружается»
    window.SceneManager = {
      _scene: new window.Scene_Map(),
      _sceneStarted: true,
      updateInputData() {
        const st = window.Input._currentState;
        for (const name of ['right', 'ok', 'escape']) if (st[name]) window.__seen[name]++;
      },
      // Кадр сцены: за него держатся пауза и «ввод — раз за кадр» (rpg-fixes, holdHook) — поверх них встаёт и хук комнаты
      updateScene() {},
    };
    // Клавиатура хозяина — как у движка: keydown/keyup на документе ставят состояние кнопки
    const own = (down) => (e) => { const n = window.Input.keyMapper[e.keyCode]; if (n) window.Input._currentState[n] = down; };
    document.addEventListener('keydown', own(true));
    document.addEventListener('keyup', own(false));
    let t = 0;
    const loop = () => {
      window.SceneManager.updateInputData();
      window.SceneManager.updateScene();
      g.fillStyle = 'rgb(200,40,160)';
      g.fillRect(0, 0, W, H);
      g.fillStyle = '#fff';
      g.fillRect((t++ * 4) % W, 300, 40, 40);
      requestAnimationFrame(loop);
    };
    loop();
  });
  // Щелчок в игру: звук включается (и это не клавиша игры)
  await frame.locator('#tg-fake').click({ position: { x: 40, y: 40 } });
  return frame;
}

// Хозяин: окно игры → «Играть вместе»; рамка с панелью и кодом
async function hostGame(page) {
  // У игры есть сейв и момент: «Играть вместе» всё равно открывает её с титула — гостя не бросают посреди чужого прохождения
  await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: { slots: [{ key: 'RPG File2', shot: false, versions: [], current: { at: 2000, summary: { map: 'Hall' } } }] } }));
  await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [{ id: 'exit1', kind: 'auto', why: 'exit', label: 'Где вышли', map: 'Hall', at: Date.now(), save: true }] }) : route.continue()));
  await openLibrary(page);
  await openGame(page, 'Ember & Frost');
  await expect(page.locator('.continue-line-what')).toContainText('Продолжить:');
  // «Играть вместе» — первый пункт «⋯» на любой ширине
  // «Играть вместе» — в «⋯» (в общей библиотеке — на странице «Вместе…»)
  await morePeople(page);
  await page.locator('.modal-content .act-together').click();
  await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  expect(await page.locator(FRAME).getAttribute('src')).not.toMatch(/[?&](slot|mark)=/);
  const frame = await fakeEngine(page);
  const panel = page.locator('.tg-panel');
  await expect(panel.locator('.tg-code')).toHaveAttribute('data-code', /^[A-HJ-NP-Z2-9]{6}$/, { timeout: 10_000 });
  return { frame, panel, code: await panel.locator('.tg-code').getAttribute('data-code') };
}
// Как играем, меню игры для гостей и проверка связи — шагом «Настройки комнаты»: открыть, сделать, вернуться к гостям
async function roomSettings(panel, act) {
  await panel.locator('.tg-more').click();
  await expect(panel.locator('.tg-back')).toHaveText('Настройки комнаты');
  await act();
  await panel.locator('.tg-back').click();
  await expect(panel.locator('.tg-code')).toBeVisible();
}

// Человек со своим паролем: создаёт владелец (API), первый вход меняет временный пароль. games — какие игры ему открыты (null — все)
async function person(page, browser, baseURL, name, games = null, extra = {}) {
  const made = await page.request.post('/api/users', { data: { name, shown: name, password: 'temp-pass-1' } });
  const ctx = await browser.newContext({ baseURL, locale: 'ru-RU', reducedMotion: 'reduce', ...extra });
  if (made.ok()) {
    const { id } = await made.json();
    if (games) expect((await page.request.put(`/api/users/${id}/games`, { data: { limited: true, games } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'temp-pass-1' } })).ok()).toBeTruthy();
    expect((await ctx.request.post('/api/account/password', { data: { current: 'temp-pass-1', next: 'together-pass-1' } })).ok()).toBeTruthy();
  } else {
    // Повтор теста: человек уже есть
    expect((await ctx.request.post('/api/login', { data: { username: name, password: 'together-pass-1' } })).ok()).toBeTruthy();
  }
  return ctx;
}

// Картинка у гостя идёт: белый квадрат на холсте игры едет (fakeEngine), ждём его на пяти разных местах. Кадры за секунду не считаем: на
// занятой машине их мало, и это скорость стенда, а не потока. Застывшая картинка — одно место, сколько бы раз её ни прислали
async function pictureMoves(guest) {
  await expect.poll(() => guest.evaluate(() => document.querySelector('.tg-video')?.videoWidth || 0), { timeout: 10_000 }).toBeGreaterThan(0);
  const places = new Set();
  await expect.poll(async () => {
    places.add(await guest.evaluate(() => {
      const v = document.querySelector('.tg-video');
      const c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      const g = c.getContext('2d');
      g.drawImage(v, 0, 0);
      const row = g.getImageData(0, Math.floor(c.height * 320 / 624), c.width, 1).data;
      return row.findIndex((x, n) => n % 4 === 1 && x > 150);
    }));
    return places.size;
  }, { timeout: 15_000, message: 'картинка едет' }).toBeGreaterThanOrEqual(5);
}
// Цвет точки картинки вдали от движущегося квадрата
const pixel = (guest) => guest.evaluate(() => {
  const v = document.querySelector('.tg-video');
  const c = document.createElement('canvas');
  c.width = v.videoWidth; c.height = v.videoHeight;
  const g = c.getContext('2d');
  g.drawImage(v, 0, 0);
  return [...g.getImageData(Math.floor(c.width * 0.2), Math.floor(c.height * 0.2), 1, 1).data].slice(0, 3);
});
// Звук пришёл: громкость потока гостя (анализатор, 0,6 с). AudioContext — из нажатия: без него браузер его не включит
async function loudness(guest) {
  await guest.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'tg-test-audio';
    b.style.cssText = 'position:fixed;left:0;bottom:0;width:24px;height:24px;z-index:99999';
    b.onclick = () => { window.__ac = new AudioContext(); };
    document.body.appendChild(b);
  });
  await guest.locator('#tg-test-audio').click();
  return guest.evaluate(async () => {
    const ac = window.__ac;
    await ac.resume().catch(() => {});
    const an = ac.createAnalyser();
    an.fftSize = 2048;
    ac.createMediaStreamSource(document.querySelector('.tg-video').srcObject).connect(an);
    const buf = new Float32Array(an.fftSize);
    let peak = 0;
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 50));
      an.getFloatTimeDomainData(buf);
      let s = 0;
      for (const x of buf) s += x * x;
      peak = Math.max(peak, Math.sqrt(s / buf.length));
    }
    return peak;
  });
}
const seen = (frame) => frame.evaluate(() => ({ ...window.__seen, taps: window.__seen.taps.length }));

test.describe('играть вместе', () => {
  test('другой человек по коду: стук, картинка, звук и нажатия; «Только смотреть» и «По очереди»; меню игры — только с разрешения; третьему — «Не найдено»; хозяин ушёл — «Игра закончилась»', async ({ page, browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const name = testInfo.retry ? `Ира${testInfo.retry}` : 'Ира';
    const { frame, panel, code } = await hostGame(page);
    // Пока никого — просьба не сворачивать вкладку ни о чём; первый экран короткий, остальное за «Настройками комнаты»
    await expect(panel.locator('.tg-warn')).toHaveCount(0);
    await expect(panel.locator('.tg-modes')).toHaveCount(0);
    await expect(panel.locator('.tg-more')).toHaveText('Настройки комнатыВместе');

    const guestCtx = await person(page, browser, baseURL, name, null, { ...devices['iPhone 13'] });
    const strangerCtx = await person(page, browser, baseURL, testInfo.retry ? `Тим${testInfo.retry}` : 'Тим', []);
    try {
      const guest = await guestCtx.newPage();
      const toGame = [];
      guest.on('request', (r) => { if (r.url().includes(GAME_PORT)) toGame.push(r.url()); });
      await guest.goto('/');
      await expect(guest.locator('.shelf-card').first()).toBeVisible();
      // Меню человека → «Вместе» → «Присоединиться по коду», код строчными; «Присоединиться» закрывает «Вместе»
      await guest.locator('.header-menu-btn').click();
      await guest.locator('.header-menu-item', { hasText: 'Вместе' }).click();
      const hub = guest.locator('[data-together-hub]');
      await expect(hub.locator('[data-hub="join"] h3')).toHaveText('Присоединиться по коду');
      await hub.locator('.tg-join-field input').fill(code.toLowerCase());
      await hub.locator('.tg-join-form button[type="submit"]').click();
      await expect(hub).toHaveCount(0);
      await expect(guest.locator('.tg-stage-plate[data-phase="knock"]')).toContainText('Ждём, пока хозяин пустит');

      // Хозяин: стук — пускаем
      const knock = panel.locator('.tg-plate', { hasText: `${name} хочет присоединиться` });
      await expect(knock).toBeVisible({ timeout: 10_000 });
      await knock.getByRole('button', { name: 'Пустить' }).click();
      await expect(panel.locator('.tg-item[data-guest]')).toContainText(name, { timeout: 10_000 });
      await expect(panel.locator('.tg-warn')).toHaveText('Не сворачивайте вкладку — у гостей картинка встанет');
      // Щёлкнул мышью в панели — клавиши снова у игры, и на шаге «Настройки комнаты» тоже
      await expect(page.locator(FRAME)).toBeFocused();
      await panel.locator('.tg-more').click();
      await expect(panel.locator('.tg-back')).toBeVisible();
      await expect(page.locator(FRAME)).toBeFocused();
      const moved = (await seen(frame)).right;
      await page.keyboard.press('ArrowRight', { delay: 100 });
      await expect.poll(async () => (await seen(frame)).right).toBeGreaterThan(moved);
      // Дошёл клавишей Tab и нажал Enter — фокус остаётся в панели; Backspace открывает перемотку, и клавиши — ей
      await panel.locator('.tg-back').focus();
      await page.keyboard.press('Enter');
      await panel.locator('.tg-more').focus();
      await page.keyboard.press('Enter');
      await expect(panel.locator('.tg-back')).toBeFocused();
      await page.keyboard.press('Backspace');
      await expect(page.locator(FRAME)).toBeFocused();
      // Клавиша доходит до игры не сразу: закрываем, когда перемотка уже открылась, иначе она осталась бы поверх панели
      await expect.poll(() => frame.evaluate(() => window.__rpgRewindShut())).toBe(true);
      await panel.locator('.tg-back').click();

      // Картинка идёт, цвет — как у холста игры, звук есть
      await expect(guest.locator('.tg-bar-control')).toHaveText('Вместе', { timeout: 15_000 });
      await pictureMoves(guest);
      const [r, g, b] = await pixel(guest);
      expect(Math.abs(r - 200) + Math.abs(g - 40) + Math.abs(b - 160), `цвет ${r},${g},${b}`).toBeLessThan(60);
      expect(await loudness(guest)).toBeGreaterThan(0.001);
      await expect(panel.locator('.tg-item[data-guest] .tg-q')).toHaveText(/связь хорошая|связь слабая/, { timeout: 10_000 });

      // Нажатия доходят до игры: стрелка с клавиатуры (короткое нажатие игра держит не меньше 3 кадров) и касание картинки
      const before = await seen(frame);
      await guest.keyboard.press('ArrowRight');
      await expect.poll(async () => (await seen(frame)).right, { timeout: 5_000 }).toBeGreaterThanOrEqual(before.right + 3);
      // В середину картинки: по краям — поля (object-fit: contain), там касание игре не уходит
      await guest.locator('.tg-stage').tap();
      await expect.poll(async () => (await seen(frame)).taps, { timeout: 5_000 }).toBeGreaterThan(before.taps);
      // Меню игры (Esc на карте) другому человеку закрыто — и кнопки «Меню» нет…
      await expect(guest.locator('.tg-pad .tg-a')).toBeVisible();
      await expect(guest.locator('.tg-menu')).toHaveCount(0);
      const esc0 = (await seen(frame)).escape;
      await guest.keyboard.press('Escape');
      await guest.waitForTimeout(600);
      expect((await seen(frame)).escape).toBe(esc0);
      // …пока хозяин не разрешит
      await roomSettings(panel, () => panel.locator('.tg-toggle input').check());
      await expect(guest.locator('.tg-menu')).toBeVisible();
      await guest.keyboard.press('Escape');
      await expect.poll(async () => (await seen(frame)).escape, { timeout: 5_000 }).toBeGreaterThan(esc0);
      // У хозяина открыта карточка человека или «Рядом» (место П): Escape гостя — игре, а не им, событие клавиши их закрыло бы
      await frame.evaluate(() => {
        window.__fired = 0;
        window.addEventListener('keydown', (e) => { if (!e.isTrusted) window.__fired++; }, true);
        window.__rpgPanel.open({ owner: 'whois-card', leave: () => {}, over: () => true });
      });
      // Прошлое нажатие игра ещё держит несколько кадров
      await guest.waitForTimeout(600);
      const esc1 = (await seen(frame)).escape;
      await guest.keyboard.press('Escape');
      await expect.poll(async () => (await seen(frame)).escape, { timeout: 5_000 }).toBeGreaterThan(esc1);
      expect(await frame.evaluate(() => window.__fired)).toBe(0);
      await frame.evaluate(() => window.__rpgPanel.close());

      // «Только смотреть»: нажатия гостя игра не слышит, вместо пульта — строка
      await roomSettings(panel, () => panel.getByRole('radio', { name: 'Только смотреть' }).click());
      await expect(panel.locator('.tg-more b')).toHaveText('Только смотреть');
      await expect(guest.locator('.tg-bar-control')).toHaveText('Только смотреть');
      await expect(guest.locator('.tg-pad')).toHaveCount(0);
      await expect(guest.locator('.tg-pad-off')).toHaveText('Только смотреть');
      const watch = (await seen(frame)).right;
      await guest.keyboard.press('ArrowRight');
      await guest.waitForTimeout(600);
      expect((await seen(frame)).right).toBe(watch);

      // «По очереди»: управляет хозяин → передать гостю → гость жмёт → забрать
      await roomSettings(panel, () => panel.getByRole('radio', { name: 'По очереди' }).click());
      await expect(panel.locator('.tg-holder')).toHaveText('Управляете вы');
      await expect(guest.locator('.tg-bar-control')).toHaveText('Управляет #1');
      // На телефоне просьба — на месте пульта и на виду всегда, а не в строке сверху, которая прячется через 3 с
      await expect(guest.locator('.tg-pad-off p')).toContainText('Управляет #1');
      await guest.getByRole('button', { name: 'Попросить управление' }).tap();
      await expect(guest.locator('.tg-pad-off button')).toHaveText('Попросили');
      const asking = panel.locator('.tg-plate', { hasText: `${name} просит управление` });
      await expect(asking).toBeVisible();
      await asking.getByRole('button', { name: 'Дать' }).click();
      await expect(guest.locator('.tg-bar-control')).toHaveText('Управляете вы');
      await expect(panel.locator('.tg-holder')).toHaveText(`Управляет: ${name}`);
      const turn = (await seen(frame)).right;
      await guest.keyboard.press('ArrowRight');
      await expect.poll(async () => (await seen(frame)).right, { timeout: 5_000 }).toBeGreaterThan(turn);
      // Управление у гостя — клавиатуру хозяина игра не слышит. Сначала нажатие гостя должно закончиться
      await guest.waitForTimeout(400);
      const hostTurn = (await seen(frame)).right;
      await frame.locator('#tg-fake').press('ArrowRight', { delay: 400 });
      expect((await seen(frame)).right).toBe(hostTurn);
      await panel.getByRole('button', { name: 'Забрать' }).click();
      await expect(guest.locator('.tg-bar-control')).toHaveText('Управляет #1');
      const back = (await seen(frame)).right;
      await guest.keyboard.press('ArrowRight');
      await guest.waitForTimeout(600);
      expect((await seen(frame)).right).toBe(back);
      // …а хозяина — снова слышно
      await frame.locator('#tg-fake').press('ArrowRight', { delay: 400 });
      await expect.poll(async () => (await seen(frame)).right, { timeout: 5_000 }).toBeGreaterThan(back);

      // Третий — без доступа к игре: с верным кодом ответ тот же, что у неверного, хозяину он не стучится
      const stranger = await strangerCtx.newPage();
      await stranger.goto(`/?join=${code}`);
      await expect(stranger.locator('.tg-stage-plate[data-phase="not-found"]')).toContainText('Не найдено', { timeout: 10_000 });
      await expect(panel.locator('.tg-plate', { hasText: 'хочет присоединиться' })).toHaveCount(0);

      // Первое «назад» сворачивает панель: комната и гость на месте. Второе — хозяин вышел из игры, у гостя «Игра закончилась»
      await page.goBack();
      await expect(panel).toHaveCount(0);
      await expect(page.locator('.tg-badge')).toHaveAttribute('aria-label', 'Играть вместе. Смотрят: 1');
      await expect(page.locator('.tg-badge')).toHaveText('1');
      await expect(page.locator('.game-frame')).toHaveCount(1);
      await expect(guest.locator('.tg-stage-plate')).toHaveCount(0);
      await page.goBack();
      await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 12_000 });
      await expect(guest.locator('.tg-stage-plate')).toContainText('Игра закончилась', { timeout: 10_000 });
      expect(toGame, 'гость не ходит на сервер игр').toEqual([]);
    } finally {
      await guestCtx.close();
      await strangerCtx.close();
    }
  });

  test('человека зовут из списка «Люди»: «Показано», у него полоса «зовёт играть вместе», «Присоединиться» — без стука; «Отозвать» гасит полосу', async ({ page, browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const name = testInfo.retry ? `Нина${testInfo.retry}` : 'Нина';
    const { panel } = await hostGame(page);
    const guestCtx = await person(page, browser, baseURL, name, null, { ...devices['iPhone 13'] });
    try {
      const guest = await guestCtx.newPage();
      await guest.goto('/');
      await expect(guest.locator('.shelf-card').first()).toBeVisible();
      const row = panel.locator('.tg-item[data-person]', { hasText: name });
      await expect(row.getByRole('button', { name: 'Позвать' })).toBeVisible({ timeout: 20_000 });
      await row.getByRole('button', { name: 'Позвать' }).click();
      // Приглашение идёт через inv:send от имени комнаты: слово статуса вместо кнопки, у гостя — полоса внизу
      const bar = guest.locator('.inv-bar');
      await expect(bar).toContainText('зовёт играть вместе:', { timeout: 10_000 });
      await expect(bar.locator('.handoff-game')).toHaveText('Ember & Frost');
      await expect(row.locator('.inv-st')).toHaveText('Показано', { timeout: 15_000 });
      // Отозвали — полоса уходит, а «Позвать» снова на месте
      await row.getByRole('button', { name: /Отозвать/ }).click();
      await expect(bar).toHaveCount(0, { timeout: 10_000 });
      await expect(row.getByRole('button', { name: 'Позвать' })).toBeVisible({ timeout: 10_000 });
      await row.getByRole('button', { name: 'Позвать' }).click();
      await expect(bar).toContainText('зовёт играть вместе:', { timeout: 10_000 });
      // Вход по приглашению — без стука: хозяину не приходит «хочет присоединиться», гость сразу в списке
      await bar.getByRole('button', { name: 'Присоединиться' }).click();
      await expect(panel.locator('.tg-item[data-guest]')).toContainText(name, { timeout: 20_000 });
      await expect(panel.locator('.tg-plate', { hasText: 'хочет присоединиться' })).toHaveCount(0);
    } finally {
      await guestCtx.close();
    }
  });

  test('своё второе устройство: «Подключиться» на главной телефона — без стука, меню игры открывает; «Позвать» себя — приглашение внизу', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000);
    const { frame, panel } = await hostGame(page);
    const phoneCtx = await browser.newContext({ ...devices['iPhone 13'], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
    try {
      expect((await phoneCtx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
      const phone = await phoneCtx.newPage();
      const toGame = [];
      phone.on('request', (r) => { if (r.url().includes(GAME_PORT)) toGame.push(r.url()); });
      await onStage(phone, 'Starfall_Inn');
      await phone.goto('/');
      const bar = phone.locator('.handoff-bar');
      await expect(bar).toContainText('Сейчас на компьютере:', { timeout: 10_000 });
      await bar.getByRole('button', { name: 'Подключиться' }).click();
      // Без стука: у хозяина — «Телефон подключён» и гость в списке
      await expect(panel.locator('.tg-plate-own')).toHaveText('Телефон подключён', { timeout: 10_000 });
      await expect(phone.locator('.tg-bar-control')).toHaveText('Вместе', { timeout: 15_000 });
      await pictureMoves(phone);
      // Меню игры своему устройству открыто всегда
      const esc0 = (await seen(frame)).escape;
      await phone.locator('.tg-menu').dispatchEvent('pointerdown');
      await phone.waitForTimeout(150);
      await phone.locator('.tg-menu').dispatchEvent('pointerup');
      await expect.poll(async () => (await seen(frame)).escape, { timeout: 5_000 }).toBeGreaterThan(esc0);
      // Экранная A — ok
      const ok0 = (await seen(frame)).ok;
      await phone.locator('.tg-a').dispatchEvent('pointerdown');
      await phone.waitForTimeout(150);
      await phone.locator('.tg-a').dispatchEvent('pointerup');
      await expect.poll(async () => (await seen(frame)).ok, { timeout: 5_000 }).toBeGreaterThan(ok0);

      // Гость вышел; «Позвать» свои устройства — у телефона внизу приглашение, «Присоединиться» — снова без стука
      await phone.touchscreen.tap(195, 20);
      await phone.locator('.tg-leave').click();
      await expect(phone.locator('.tg-view')).toHaveCount(0);
      await expect(panel.locator('.tg-item[data-guest]')).toHaveCount(0, { timeout: 10_000 });
      const own = panel.locator('.tg-item[data-own]');
      await expect(own).toContainText('Телефон', { timeout: 20_000 });
      await own.getByRole('button', { name: 'Позвать' }).click();
      const invite = phone.locator('.tg-invite');
      await expect(invite).toContainText('Ваше устройство зовёт:');
      await expect(invite.locator('.handoff-game')).toHaveText('Ember & Frost');
      await invite.getByRole('button', { name: 'Присоединиться' }).click();
      await expect(phone.locator('.tg-bar-control')).toHaveText('Вместе', { timeout: 15_000 });

      // Вместо застывшего кадра — плашка: хозяин открыл меню ⚙, нажал H (картинка гостю — чёрная)
      await page.frameLocator(FRAME).locator('#_sys_btn').click();
      await expect(phone.locator('.tg-stage-plate[data-status="menu"]')).toHaveText('Хозяин в меню', { timeout: 5_000 });
      await page.frameLocator(FRAME).locator('#_sys_btn').click();
      await expect(phone.locator('.tg-stage-plate')).toHaveCount(0, { timeout: 5_000 });
      await frame.evaluate(() => window.__rpgPanic.set(true));
      await expect(phone.locator('.tg-stage-plate[data-status="paused"]')).toHaveText('Пауза', { timeout: 5_000 });
      await frame.evaluate(() => window.__rpgPanic.set(false));
      await expect(phone.locator('.tg-stage-plate')).toHaveCount(0, { timeout: 5_000 });

      // Свернуть панель — круг с числом гостей; в игре меню ⚙ → «Играть вместе» раскрывает её снова
      await panel.getByRole('button', { name: 'Свернуть панель' }).click();
      await expect(page.locator('.tg-badge')).toHaveText('1');
      await page.frameLocator(FRAME).locator('#_sys_btn').click();
      await page.frameLocator(FRAME).locator('#_sys_together').click();
      await expect(page.locator('.tg-panel')).toBeVisible();

      // «Закончить» спрашивает; «Нет» — кнопка снова на месте. Согласились — у гостя «Игра закончилась», игра у хозяина остаётся
      const stop = panel.locator('.tg-head').getByRole('button', { name: 'Закончить' });
      const ask = panel.getByRole('alertdialog', { name: 'Закончить игру вместе?' });
      await stop.click();
      await expect(stop).toHaveCount(0);
      // С вопросом и гостем окно самое длинное: на невысоком экране оно всё равно не ложится на реплику (нижние 29 % игры)
      const size = page.viewportSize();
      await page.setViewportSize({ width: size.width, height: 600 });
      await expect.poll(async () => { const b = await panel.boundingBox(); return b.y + b.height; }).toBeLessThanOrEqual(600 * 0.715);
      await page.setViewportSize(size);
      await ask.getByRole('button', { name: 'Нет' }).click();
      await expect(ask).toHaveCount(0);
      await stop.click();
      await ask.getByRole('button', { name: 'Закончить' }).click();
      await expect(phone.locator('.tg-stage-plate')).toContainText('Игра закончилась', { timeout: 10_000 });
      await expect(page.locator('.game-frame')).toHaveCount(1);
      expect(toGame, 'гость не ходит на сервер игр').toEqual([]);
    } finally {
      await phoneCtx.close();
    }
  });

  test('своя панель игры в месте П (rpg:panel): «Играть вместе» сворачивается в значок в угол того, что осталось игре, под плашкой после P — ниже неё; закрыли П — как было', async ({ page }) => {
    const { panel } = await hostGame(page);
    const game = await (await page.locator(FRAME).elementHandle()).contentFrame();
    const say = (data) => game.evaluate((d) => window.parent.postMessage(d, '*'), data);
    await say({ type: 'rpg:panel', open: true, right: 440, bottom: 0 });
    await expect(panel).toHaveCount(0);
    const badge = page.locator('.tg-dock.placed .tg-badge');
    await expect(badge).toHaveAttribute('aria-label', 'Играть вместе. Пока никого');
    // Полоса 440 справа заняла угол ⚙: значок — в 12 точках от неё и от верха
    let b = await badge.boundingBox();
    expect(Math.round(1440 - (b.x + b.width))).toBe(452);
    expect(Math.round(b.y)).toBe(12);
    // Плашка после P (низ на 90) — значок под ней, ушла — снова у верха
    await say({ type: 'rpg:toast', on: true, bottom: 90 });
    await expect.poll(async () => Math.round((await badge.boundingBox()).y)).toBe(98);
    await say({ type: 'rpg:toast', on: false });
    await expect.poll(async () => Math.round((await badge.boundingBox()).y)).toBe(12);
    // Игра закрыла П — панель комнаты снова открыта на обычном месте, раз была открыта
    await say({ type: 'rpg:panel', open: false });
    await expect(panel).toBeVisible();
    await expect(page.locator('.tg-panel.placed')).toHaveCount(0);
    // Шторка снизу угол ⚙ не трогает: значок на обычном месте под ⚙
    await say({ type: 'rpg:panel', open: true, right: 0, bottom: 420 });
    b = await badge.boundingBox();
    expect(Math.round(1440 - (b.x + b.width))).toBe(12);
    expect(Math.round(b.y)).toBe(64);
    // Столбик сообщений рядом, но одному значку не мешает — он не опускается; задел сам угол — встаёт под ним
    await say({ type: 'rpg:col', on: true, left: 820, right: 1200, bottom: 160 });
    await page.waitForTimeout(150);
    expect(Math.round((await badge.boundingBox()).y)).toBe(64);
    await say({ type: 'rpg:col', on: true, left: 1020, right: 1400, bottom: 160 });
    await expect.poll(async () => Math.round((await badge.boundingBox()).y)).toBe(168);
    await say({ type: 'rpg:col', on: false });
    // Значок нажали, пока П открыта, — панель комнаты открывается (человек сам попросил)
    await badge.click();
    await expect(page.locator('.tg-panel.placed')).toBeVisible();
  });

  test('слой над игрой: Escape и «назад» сворачивают панель, а не выходят; «Скрыть», «Без текста», меню ⚙ и перемотка прячут его, комната та же; заголовок панели не уезжает', async ({ page }) => {
    const { frame, panel, code } = await hostGame(page);
    const badge = page.locator('.tg-badge');
    const say = (data) => frame.evaluate((d) => window.parent.postMessage(d, '*'), data);
    // Escape, пока клавиатура у игры: панель свёрнута, а игра своего меню не открыла. Второй — уже ей
    const esc0 = (await seen(frame)).escape;
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect((await seen(frame)).escape).toBe(esc0);
    await page.keyboard.press('Escape', { delay: 100 });
    await expect.poll(async () => (await seen(frame)).escape).toBeGreaterThan(esc0);
    // Escape, пока клавиатура у самой панели
    await badge.click();
    await panel.locator('.tg-code').click();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    // «Назад»: первое сворачивает, игра и комната живы
    await badge.click();
    await expect(panel).toBeVisible();
    await page.goBack();
    await expect(panel).toHaveCount(0);
    await expect(page.locator('.game-frame')).toHaveCount(1);
    await badge.click();
    await expect(panel.locator('.tg-code')).toHaveAttribute('data-code', code);
    // Escape и «назад» из «Настроек комнаты» — шаг назад, к гостям, а не сразу в значок
    for (const back of [() => page.keyboard.press('Escape'), () => page.goBack()]) {
      await panel.locator('.tg-more').click();
      await expect(panel.locator('.tg-modes')).toBeVisible();
      await back();
      await expect(panel.locator('.tg-modes')).toHaveCount(0);
      await expect(panel.locator('.tg-code')).toBeVisible();
    }
    // Прокручивается только середина: шапка со стрелкой остаётся наверху
    await page.setViewportSize({ width: 667, height: 320 });
    await panel.locator('.tg-more').click();
    await panel.locator('.tg-body').evaluate((el) => { el.scrollTop = 9999; });
    expect(await panel.evaluate((el) => { const x = el.querySelector('.tg-x').getBoundingClientRect(), p = el.getBoundingClientRect(); return el.querySelector('.tg-body').scrollTop > 20 && x.top >= p.top && x.bottom < p.top + 60; })).toBe(true);
    await panel.locator('.tg-back').click();
    // Спрятан вместе с игрой — и вернулся тем же
    for (const type of ['rpg:quiet', 'rpg:clean', 'rpg:menu', 'rpg:rewind']) {
      await say({ type, on: true });
      await expect(panel, type).toBeHidden();
      await say({ type, on: false });
      await expect(panel, type).toBeVisible();
    }
    await expect(panel.locator('.tg-code')).toHaveAttribute('data-code', code);
    // Второе «назад» — уже из игры
    await page.goBack();
    await expect(panel).toHaveCount(0);
    await page.goBack();
    await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 12_000 });
  });

  test('новая версия, пока играют: плашка под ⚙, прячется вместе с игрой; «Позже» — больше не напоминает', async ({ page }) => {
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
    const game = await (await page.locator(FRAME).elementHandle()).contentFrame();
    const say = (data) => game.evaluate((d) => window.parent.postMessage(d, '*'), data);
    const out = () => page.evaluate(() => window.dispatchEvent(new Event('rpg-new-version')));
    const plate = page.locator('.game-stale');
    await out();
    await expect(plate).toContainText('Вышла новая версия Mimikin');
    const gear = await page.frameLocator(FRAME).locator('#_sys_btn').boundingBox();
    const b = await plate.boundingBox();
    expect(b.y, 'под ⚙').toBeGreaterThanOrEqual(gear.y + gear.height);
    expect(b.y, 'а не внизу, на реплике').toBeLessThan(200);
    for (const type of ['rpg:quiet', 'rpg:clean', 'rpg:menu']) {
      await say({ type, on: true });
      await expect(plate, type).toBeHidden();
      await say({ type, on: false });
      await expect(plate, type).toBeVisible();
    }
    await plate.getByRole('button', { name: 'Позже' }).click();
    await expect(plate).toHaveCount(0);
    await out();
    await page.waitForTimeout(300);
    await expect(plate).toHaveCount(0);
  });

  test('гость с телефона: крестовина ведёт за пальцем; строка сверху не выскакивает от касаний игры; два пальца прячут свой экран и до игры не доходят', async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    const { frame, panel } = await hostGame(page);
    const ctx = await browser.newContext({ ...devices['iPhone 13'], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
    try {
      expect((await ctx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
      const phone = await ctx.newPage();
      await onStage(phone, 'Starfall_Inn');
      await phone.goto('/');
      await phone.locator('.handoff-bar').getByRole('button', { name: 'Подключиться' }).click();
      await expect(panel.locator('.tg-plate-own')).toBeVisible({ timeout: 15_000 });
      await expect(phone.locator('.tg-cross')).toBeVisible({ timeout: 15_000 });
      const cdp = await ctx.newCDPSession(phone);
      const fingers = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
      const held = () => frame.evaluate(() => Object.keys(window.Input._currentState).filter((k) => window.Input._currentState[k]).sort());
      const c = await phone.locator('.tg-cross').boundingBox();
      const x = c.x + c.width / 2, y = c.y + c.height / 2;
      // Лёг на «вверх», съехал вправо, ушёл за край крестовины; угол — тоже сторона
      await fingers('touchStart', [x, y - 50]);
      await expect.poll(held).toEqual(['up']);
      await fingers('touchMove', [x + 30, y - 20]);
      await fingers('touchMove', [x + 100, y - 10]);
      await expect.poll(held).toEqual(['right']);
      await fingers('touchEnd');
      await expect.poll(held).toEqual([]);
      await fingers('touchStart', [x + 60, y + 50]);
      await expect.poll(held).toEqual(['right']);
      await fingers('touchEnd');
      await expect.poll(held).toEqual([]);
      // Строка ушла сама и от касания картинки и кнопок не возвращается; край экрана сверху её зовёт
      const bar = phone.locator('.tg-view.bar');
      await expect(bar).toHaveCount(0, { timeout: 8_000 });
      const taps = (await seen(frame)).taps;
      await phone.locator('.tg-stage').tap();
      await expect.poll(async () => (await seen(frame)).taps).toBe(taps + 1);
      await phone.locator('.tg-a').tap();
      await phone.waitForTimeout(300);
      await expect(bar).toHaveCount(0);
      await phone.touchscreen.tap(195, 20);
      await expect(bar).toHaveCount(1);
      // Два пальца по картинке
      const v = phone.viewportSize(), my = v.height / 2, one = [v.width / 2 - 40, my], two = [v.width / 2 + 40, my];
      // Разом, не дожидаясь ответа страницы на каждое: занятая видео страница отвечает за сотни миллисекунд, и касание вышло бы долгим
      const both = () => Promise.all([fingers('touchStart', one), fingers('touchStart', one, two), fingers('touchEnd', two), fingers('touchEnd')]);
      await both();
      await expect(phone.locator('.tg-hide')).toHaveText('Экран скрыт — касание вернёт');
      // Второе касание сразу следом — «скрыть» ещё раз, наверняка: картинку оно не возвращает
      await both();
      await phone.waitForTimeout(700);
      await expect(phone.locator('.tg-hide')).toHaveCount(1);
      expect((await seen(frame)).taps).toBe(taps + 1);
      await both();
      await expect(phone.locator('.tg-hide')).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test('настройки → Связь → «Играть вместе»: свой STUN открыт, как открыть порт — ссылкой в README; 60 кадров — в «О программе → Для проверки»; сервер-посредник — адрес виден, секрет нет', async ({ page }) => {
    await page.goto('/');
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Играть вместе');
    // Часть раздела «Связь» под своим заголовком: работающий STUN — строкой в части, а не под «Связью» в оглавлении —
    // там только загрузки и ошибки
    const row = page.locator('[data-section="together"]');
    await expect(page.locator('.settings-tab.active')).toContainText('Связь');
    await expect(page.locator('.settings-panel .set-part', { hasText: 'Играть вместе' }).locator('+ [data-section="together"]')).toHaveCount(1);
    await expect(row.locator('[data-stun="on"]')).toHaveText('Свой STUN открыт: UDP 3478');
    // .env и docker compose — в README, в окне ссылка на раздел «Играть вместе» на языке человека
    await expect(row).not.toContainText('.env');
    await expect(row.locator('a.set-ext', { hasText: 'Как подключить' })).toHaveAttribute('href', /README\.ru\.md#играть-вместе$/);
    await expect(row.locator('.set-toggle', { hasText: '60 кадров в домашней сети' })).toHaveCount(0);
    await openSettingsTab(page, 'О программе');
    const checks = page.locator('details[data-section="checks"]');
    await expect(checks).not.toHaveAttribute('open', '');
    await checks.locator('summary').click();
    const fps = checks.locator('.set-toggle', { hasText: '60 кадров в домашней сети' }).locator('input');
    await expect(fps).toBeChecked();
    // Переключатель показывает то, что ответил сервер: щелчок, потом ждём ответа
    await fps.click();
    await expect(fps).not.toBeChecked();
    await fps.click();
    await expect(fps).toBeChecked();
    await openSettingsTab(page, 'Играть вместе');
    const form = row.locator('form[data-secret="turn"]');
    // Ничего не сохранено — выбран Cloudflare: ID ключа и токен; неверный ID — свой текст ошибки
    await expect(form.locator('.set-choice-btn.active')).toHaveText('Cloudflare');
    await expect(form.getByText('1000 ГБ в месяц бесплатно')).toBeVisible();
    await form.getByLabel('ID ключа TURN').fill('abc');
    await form.getByLabel('API-токен ключа').fill('cloudflare-api-token-0123456789');
    await form.locator('button[type="submit"]').click();
    await expect(form.locator('.auth-error')).toContainText('Нужны ID ключа (32 знака) и API-токен');
    await expect(row.locator('[data-stun="on"]')).toBeVisible();
    // Свой coturn: адрес, где никто не слушает (порт 9) — «Проверить связь» ответит без интернета
    await form.getByRole('radio', { name: 'Свой coturn' }).click();
    await form.getByLabel('Адрес').fill('turn:127.0.0.1:9');
    await form.getByLabel('Секрет (static-auth-secret)').fill('coturn-shared-secret');
    await form.locator('button[type="submit"]').click();
    // Сводки «STUN и посредник» под «Связью» нет: там только загрузки и ошибки, а здесь — строка своего STUN и «Задан»
    await expect(form.locator('.set-status')).toHaveText('Задан');
    await expect(row.locator('[data-stun="on"]')).toBeVisible();
    await expect(form.getByLabel('Адрес')).toHaveValue('turn:127.0.0.1:9');
    await expect(form.getByLabel('Секрет (static-auth-secret)')).toHaveValue('');
    expect(JSON.stringify(await (await page.request.get('/api/settings')).json())).not.toContain('coturn-shared-secret');
    // Сохранённый вид выбран сам; «Проверить связь» — настоящая проверка в браузере, и до посредника здесь не достучаться
    await expect(form.locator('.set-choice-btn.active')).toHaveText('Свой coturn');
    await row.locator('[data-check-run]').click();
    await expect(row.locator('[data-check="unreachable"]')).toHaveText('Посредник не отвечает из этой сети', { timeout: 15_000 });
    // Убрать — после вопроса
    await form.getByRole('button', { name: 'Убрать' }).click();
    await expect(page.locator('.confirm-title')).toHaveText('Убрать сервер-посредник?');
    await page.locator('.confirm-ok').click();
    await expect(form.locator('.set-status')).toHaveText('Не задан');
    await expect(row.locator('[data-check-run]')).toHaveCount(0);
  });

  test('гость без пути: причина вместо вечного «подключаемся», у хозяина — строка у гостя и «Проверить связь»; хозяин пропал — «Хозяин пропал из сети»', async ({ page, browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    // Дорога не может найтись: адреса другой стороны отбрасываются (скрипт идёт и в рамку игры — в каждый кадр)
    const noPaths = () => {
      const proto = window.RTCPeerConnection?.prototype;
      if (!proto) return;
      proto.addIceCandidate = () => Promise.resolve();
      const setRemote = proto.setRemoteDescription;
      proto.setRemoteDescription = function (d) {
        return setRemote.call(this, d && d.sdp ? { type: d.type, sdp: d.sdp.split(/\r?\n/).filter((l) => !/^a=(candidate|end-of-candidates)/.test(l)).join('\r\n') } : d);
      };
    };
    await page.context().addInitScript(noPaths);
    const name = testInfo.retry ? `Лея${testInfo.retry}` : 'Лея';
    const { panel, code } = await hostGame(page);
    const guestCtx = await person(page, browser, baseURL, name, null, { ...devices['iPhone 13'] });
    await guestCtx.addInitScript(noPaths);
    try {
      const guest = await guestCtx.newPage();
      await guest.goto(`/?join=${code}`);
      const knock = panel.locator('.tg-plate', { hasText: `${name} хочет присоединиться` });
      await expect(knock).toBeVisible({ timeout: 15_000 });
      await knock.getByRole('button', { name: 'Пустить' }).click();
      // Через 25 с: причина, одно следующее действие и «Подключиться снова». Своя сеть неважна — посредника в библиотеке нет
      const plate = guest.locator('.tg-stage-plate[data-phase="no-path"]');
      await expect(plate).toHaveAttribute('data-why', 'none', { timeout: 45_000 });
      await expect(plate).toContainText('Напрямую пока не вышло, и посредника нет');
      await expect(plate).toContainText('Скажите владельцу библиотеки');
      await expect(plate.getByRole('button', { name: 'Подключиться снова' })).toBeVisible();
      // У хозяина — одна строка у гостя
      await expect(panel.locator('.tg-item[data-guest] .tg-q')).toHaveText('не подключился', { timeout: 20_000 });
      await expect(panel.locator('.tg-why[data-why="none"]')).toHaveText('Напрямую пока не вышло, и посредника нет');
      // «Через интернет» в панели: без посредника проверять нечего — результат сразу
      await panel.locator('.tg-more').click();
      await panel.locator('[data-check-sec] [data-check-run]').click();
      await expect(panel.locator('[data-check="none"]')).toHaveText('Посредника нет: гости из интернета, скорее всего, не подключатся');
      // Хозяин пропал (вкладка закрыта): сервер ждёт 20 с, потом гостю — своя плашка
      await page.close();
      await expect(guest.locator('.tg-stage-plate[data-phase="host-left"]')).toContainText('Хозяин пропал из сети', { timeout: 45_000 });
    } finally {
      await guestCtx.close();
    }
  });
});
