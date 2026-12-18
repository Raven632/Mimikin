import { devices } from '@playwright/test';
import { test, expect, USER, openLibrary, openGame, menu, openSettingsTab, morePeople } from '../fixtures.js';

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
    };
    // Клавиатура хозяина — как у движка: keydown/keyup на документе ставят состояние кнопки
    const own = (down) => (e) => { const n = window.Input.keyMapper[e.keyCode]; if (n) window.Input._currentState[n] = down; };
    document.addEventListener('keydown', own(true));
    document.addEventListener('keyup', own(false));
    let t = 0;
    const loop = () => {
      window.SceneManager.updateInputData();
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

// Кадры у гостя: сколько пришло за ms и цвет точки картинки вдали от движущегося квадрата. Первую секунду после входа не считаем:
// сжатие у хозяина ещё разгоняется (оценка канала начинается с малого)
async function frames(guest, ms) {
  await expect.poll(() => guest.evaluate(() => document.querySelector('.tg-video')?.videoWidth || 0), { timeout: 10_000 }).toBeGreaterThan(0);
  await guest.waitForTimeout(1000);
  return countFrames(guest, ms);
}
const countFrames = (guest, ms) => guest.evaluate((ms) => new Promise((resolve) => {
  const v = document.querySelector('.tg-video');
  let n = 0;
  const end = performance.now() + ms;
  const step = () => { n++; if (performance.now() < end) v.requestVideoFrameCallback(step); else resolve(n); };
  v.requestVideoFrameCallback(step);
  setTimeout(() => resolve(n), ms + 1000);
}), ms);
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
    await expect(page.locator('.tg-panel .tg-warn')).toHaveText('Не сворачивайте вкладку — у гостей картинка встанет');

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

      // Картинка идёт (больше 20 кадров за 3 с), цвет — как у холста игры, звук есть
      await expect(guest.locator('.tg-bar-control')).toHaveText('Вместе', { timeout: 15_000 });
      await expect.poll(() => guest.evaluate(() => document.querySelector('.tg-video')?.videoWidth || 0), { timeout: 10_000 }).toBeGreaterThan(0);
      expect(await frames(guest, 3000)).toBeGreaterThanOrEqual(20);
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
      // Меню игры (Esc на карте) другому человеку закрыто…
      const esc0 = (await seen(frame)).escape;
      await guest.keyboard.press('Escape');
      await guest.waitForTimeout(600);
      expect((await seen(frame)).escape).toBe(esc0);
      // …пока хозяин не разрешит
      await panel.locator('.tg-toggle input').check();
      await guest.waitForTimeout(300);
      await guest.keyboard.press('Escape');
      await expect.poll(async () => (await seen(frame)).escape, { timeout: 5_000 }).toBeGreaterThan(esc0);

      // «Только смотреть»: нажатия гостя игра не слышит, экранные кнопки тусклые
      await panel.getByRole('radio', { name: 'Только смотреть' }).click();
      await expect(guest.locator('.tg-bar-control')).toHaveText('Только смотреть');
      await expect(guest.locator('.tg-pad')).toHaveClass(/off/);
      const watch = (await seen(frame)).right;
      await guest.keyboard.press('ArrowRight');
      await guest.waitForTimeout(600);
      expect((await seen(frame)).right).toBe(watch);

      // «По очереди»: управляет хозяин → передать гостю → гость жмёт → забрать
      await panel.getByRole('radio', { name: 'По очереди' }).click();
      await expect(panel.locator('.tg-holder')).toHaveText('Управляете вы');
      await expect(guest.locator('.tg-bar-control')).toHaveText('Управляет #1');
      // Строка сверху прячется через 3 с — движение её возвращает
      // Строка прячется по таймеру от прошлого касания — он мог сработать между движением и щелчком: двигаем и щёлкаем заново
      await expect(async () => {
        await guest.locator('.tg-view').dispatchEvent('pointermove');
        await guest.getByRole('button', { name: 'Попросить управление' }).click({ timeout: 2000 });
      }).toPass({ timeout: 30_000 });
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

      // Хозяин вышел из игры — у гостя «Игра закончилась»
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
      await phone.goto('/');
      const bar = phone.locator('.handoff-bar');
      await expect(bar).toContainText('Сейчас на компьютере:', { timeout: 10_000 });
      await bar.getByRole('button', { name: 'Подключиться' }).click();
      // Без стука: у хозяина — «Телефон подключён» и гость в списке
      await expect(panel.locator('.tg-plate-own')).toHaveText('Телефон подключён', { timeout: 10_000 });
      await expect(phone.locator('.tg-bar-control')).toHaveText('Вместе', { timeout: 15_000 });
      expect(await frames(phone, 3000)).toBeGreaterThanOrEqual(20);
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
      await phone.locator('.tg-view').dispatchEvent('pointermove');
      await phone.locator('.tg-leave').click();
      await expect(phone.locator('.tg-view')).toHaveCount(0);
      await expect(panel.locator('.tg-item[data-guest]')).toHaveCount(0, { timeout: 10_000 });
      await expect(panel.locator('.tg-sec', { hasText: 'Мои устройства' }).getByRole('button', { name: 'Позвать' })).toBeVisible({ timeout: 20_000 });
      await panel.locator('.tg-sec', { hasText: 'Мои устройства' }).getByRole('button', { name: 'Позвать' }).click();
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

      // Свернуть панель — золотой значок «Смотрят: 1»; в игре меню ⚙ → «Играть вместе» раскрывает её снова
      await panel.getByRole('button', { name: 'Свернуть панель' }).click();
      await expect(page.locator('.tg-badge')).toHaveText('Смотрят: 1');
      await page.frameLocator(FRAME).locator('#_sys_btn').click();
      await page.frameLocator(FRAME).locator('#_sys_together').click();
      await expect(page.locator('.tg-panel')).toBeVisible();

      // «Закончить» — у гостя «Игра закончилась», игра у хозяина остаётся
      await panel.getByRole('button', { name: 'Закончить' }).click();
      await page.locator('.tg-end-q').getByRole('button', { name: 'Закончить' }).click();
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
    await expect(badge).toHaveText('Вместе: пока никого');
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
    // Значок нажали, пока П открыта, — панель комнаты открывается (человек сам попросил)
    await badge.click();
    await expect(page.locator('.tg-panel.placed')).toBeVisible();
  });

  test('настройки → Связь → «Играть вместе»: свой STUN открыт, как открыть порт — ссылкой в README; 60 кадров — в «О программе → Для проверки»; сервер-посредник — адрес виден, секрет нет', async ({ page }) => {
    await page.goto('/');
    await menu(page, 'Настройки');
    await openSettingsTab(page, 'Играть вместе');
    // Часть раздела «Связь» под своим заголовком (12.12.2026): работающий STUN — строкой в части, а не под «Связью» в оглавлении —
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
