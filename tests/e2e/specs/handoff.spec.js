import { devices } from '@playwright/test';
import { test, expect, USER, openLibrary, openGame, onStage } from '../fixtures.js';

// «Продолжить на телефоне» (api/src/routes/handoff.js, useHandoffNow, GameFrame): два браузера одного человека. Компьютер играет,
// на главной телефона — «Сейчас на компьютере», «Играть здесь» закрывает игру на компьютере и открывает её на телефоне
// с самого свежего места. Та же игра, что в «Продолжить», — всё это внутри сцены (ContinueCard), другая — полосой под сценой (HandoffBar).
// Демо-игра не RPG Maker: «Где вышли» она не пишет — его подставляем телефону, как ответ сервера моментов
const FRAME = '.game-frame iframe';
const MARKS = /\/api\/marks\/(Ember_and_Frost|Starfall_Inn)$/;
const exitMark = (id, at, map = 'Hall') => ({ id, kind: 'auto', why: 'exit', label: 'Где вышли', map, at, save: true });
// Что открыто на другом устройстве — так отвечает сервер. state — { game, device, place } или {}; меняется между вопросами. gate — ответ ждёт
const elsewhere = (page, state) => page.route(/\/api\/handoff\/now\?/, async (route) => {
  await state.gate;
  await route.fulfill({ json: state.game ? { title: state.game, device: 'computer', place: '', at: Date.now(), ...state, gate: undefined } : { game: null } });
});
// Есть откуда продолжать — на сцене «Продолжить», а не «Играть»
const canContinue = (page) => page.route(MARKS, (route) => route.fulfill({ json: [exitMark('exit1', Date.now())] }));
const back = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const box = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, right: r.right, bottom: r.bottom + scrollY, width: r.width, height: r.height }; });

test.describe('продолжить на телефоне', () => {
  test('компьютер играет: на телефоне «Сейчас на компьютере», «Играть здесь» закрывает игру там и открывает здесь с «Где вышли»; «Вернуть сюда» — снова на компьютере', async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    // И компьютеру — то же «Где вышли», когда игру вернут сюда (телефон записал бы его, отдавая игру)
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [{ id: 'exit1', kind: 'auto', why: 'exit', label: 'Где вышли', map: 'Hall', at: Date.now(), save: true }] }) : route.continue()));
    await openLibrary(page);
    await openGame(page, 'Ember & Frost');
    await page.locator('#modal-play-btn').click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
    // «Играть» — с титула; с места продолжают только «Играть здесь» и «Вернуть сюда»
    expect(await page.locator(FRAME).getAttribute('src')).not.toMatch(/[?&](slot|mark)=/);

    const phoneCtx = await browser.newContext({ ...devices['iPhone 13'], baseURL, locale: 'ru-RU', reducedMotion: 'reduce' });
    try {
      expect((await phoneCtx.request.post('/api/login', { data: USER })).ok()).toBeTruthy();
      const phone = await phoneCtx.newPage();
      await onStage(phone, 'Ember_and_Frost');
      // Свежее «Где вышли» — то, что компьютер записал бы, выходя из игры. До просьбы отдать игру его ещё нет: у телефона есть только
      // прежнее место, прочитанное при открытии Главной, — с него продолжать нельзя
      let asked = false;
      phone.on('request', (req) => { if (/\/api\/handoff\/take$/.test(req.url())) asked = true; });
      await phone.route(MARKS, (route) => route.fulfill({ json: [asked ? exitMark('exit1', Date.now()) : exitMark('old1', Date.now() - 3600e3, 'Gate')] }));
      await phone.goto('/');
      const stage = phone.locator('.home-continue');
      await expect(stage.locator('.continue-title')).toHaveText('Ember & Frost');
      await expect(stage.locator('.continue-now')).toHaveText('Сейчас на компьютере');
      // Второй раз ту же игру полоса не называет
      await expect(phone.locator('.handoff-bar')).toHaveCount(0);
      await stage.getByRole('button', { name: /^Играть здесь/ }).click();

      // Компьютер: игра закрылась (сейвы ушли), внизу — где она теперь и «Вернуть сюда»
      await expect(page.locator('.game-frame')).toHaveCount(0, { timeout: 12_000 });
      const away = page.locator('.handoff-away');
      await expect(away).toContainText('Игра продолжена на телефоне:');
      await expect(away.locator('.handoff-game')).toHaveText('Ember & Frost');
      // Телефон: та же игра, с «Где вышли»
      await expect(phone.locator(FRAME)).toHaveAttribute('src', /[?&]mark=exit1(&|$)/, { timeout: 15_000 });
      await expect(phone.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });

      // Теперь игра у телефона: на главной компьютера (под окном игры) — «Сейчас на телефоне»; «Вернуть сюда» запускает игру здесь
      await away.getByRole('button', { name: 'Вернуть сюда' }).click();
      await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=exit1(&|$)/, { timeout: 15_000 });
      await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
      await expect(page.locator('.handoff-away')).toHaveCount(0);
    } finally {
      await phoneCtx.close();
    }
  });

  test('компьютер не ответил (уснул, игра зависла): здесь ждём не дольше 10 с и запускаем игру с последней точки', async ({ page }) => {
    test.setTimeout(60_000);
    await onStage(page, 'Starfall_Inn');
    // На компьютере «открыта» игра — так отвечает сервер, а самой вкладки нет: handoff-ready не придёт никогда
    await elsewhere(page, { game: 'Ember_and_Frost', place: 'Hall' });
    const took = [];
    await page.route(/\/api\/handoff\/take$/, (route) => { took.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true } }); });
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [{ id: 'exit1', kind: 'auto', why: 'exit', label: 'Где вышли', map: 'Hall', at: Date.now(), save: true }] }));
    await page.goto('/');
    const bar = page.locator('.handoff-bar');
    await expect(bar).toContainText('Сейчас на компьютере:');
    await bar.getByRole('button', { name: 'Играть здесь' }).click();
    const asked = Date.now();
    await expect(bar.locator('.handoff-wait')).toBeVisible();
    await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=exit1(&|$)/, { timeout: 15_000 });
    expect(Date.now() - asked, 'ждали ответа той вкладки').toBeGreaterThan(8000);
    expect(took.map((b) => b.game)).toEqual(['Ember_and_Frost']);
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 15_000 });
  });

  test('то же из сцены, обложки скрыты (чёрного экрана запуска нет): кнопка занята, второе нажатие ждать не отменяет; игра — с того места, что записали там, выходя', async ({ page }) => {
    test.setTimeout(60_000);
    await page.addInitScript(() => localStorage.setItem('rpg_blur', '1'));
    await onStage(page, 'Ember_and_Frost');
    await elsewhere(page, { game: 'Ember_and_Frost', place: 'Hall' });
    let took = 0;
    await page.route(/\/api\/handoff\/take$/, (route) => { took++; return route.fulfill({ json: { ok: true } }); });
    await page.route(MARKS, (route) => route.fulfill({ json: [took ? exitMark('exit1', Date.now()) : exitMark('old1', Date.now() - 3600e3, 'Gate')] }));
    const read = page.waitForResponse(MARKS);
    await page.goto('/');
    await read;
    const play = page.locator('.continue-btn');
    await play.click();
    const asked = Date.now();
    await expect.soft(play).toHaveAttribute('aria-busy', 'true', { timeout: 1500 });
    await expect(page.locator('.toast.show')).toContainText('Там сохраняется игра…');
    await play.click();
    // Строка держится, пока ждём, а не обычные 4 секунды
    await page.waitForTimeout(6000);
    await expect.soft(page.locator('.toast.show'), 'строка держится').toContainText('Там сохраняется игра…', { timeout: 500 });
    await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=exit1(&|$)/, { timeout: 15_000 });
    expect(Date.now() - asked, 'ждали ответа той вкладки').toBeGreaterThan(8000);
    expect(took).toBe(1);
  });

  // Просьбу отдать игру видит «компьютер»: он сохраняет и отвечает (настоящее событие сервера). До этого места там ещё старые
  const asked = async (page, { game = 'Starfall_Inn', answers = () => true } = {}) => {
    const st = { took: 0, saved: false };
    await page.route(/\/api\/handoff\/take$/, async (route) => {
      st.took++;
      await route.fulfill({ json: { ok: true } });
      if (!answers(st.took)) return;
      st.saved = true;
      await page.request.post('/api/handoff/ready', { data: { tab: 'computer01', game } });
    });
    await page.route(MARKS, (route) => route.fulfill({ json: [st.saved ? exitMark('exit1', Date.now()) : exitMark('old1', Date.now() - 3600e3, 'Gate')] }));
    return st;
  };

  test('«Играть здесь», устал ждать, отменил и нажал снова — сеть в этот миг моргнула: игра всё равно ждёт сейва оттуда, а не открывается со старого места', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    let blink = false;
    await page.route(/\/api\/handoff\/now\?/, (route) => (blink ? route.fulfill({ status: 502, body: '' }) : route.fulfill({ json: { game: 'Starfall_Inn', title: 'Starfall Inn', place: '', device: 'computer', at: Date.now() } })));
    // Первую просьбу компьютер ещё выполняет, когда её отменяют; ответ — на вторую
    const st = await asked(page, { answers: (n) => n > 1 });
    await page.goto('/');
    const play = page.locator('.continue-btn');
    await expect(play).toHaveText('Играть здесь');
    await play.click();
    await expect.poll(() => st.took).toBe(1);
    const dark = page.locator('.frame-intro');
    await expect(dark).toBeVisible();
    // Чёрный экран отменяет Escape (на телефоне — касание), когда ждать уже долго
    await expect.poll(async () => { await page.keyboard.press('Escape'); return dark.count(); }, { timeout: 10_000 }).toBe(0);
    await expect(page.locator(FRAME)).toHaveCount(0);
    blink = true;
    await play.click();
    await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=exit1(&|$)/, { timeout: 15_000 });
    expect(st.took).toBe(2);
  });

  test('просьба отдать игру не дошла (сеть): «Играть здесь» говорит об этом и ничего не запускает; нажали снова — игра с места, что записали там', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    await elsewhere(page, { game: 'Starfall_Inn' });
    const st = await asked(page);
    let down = true;
    await page.route(/\/api\/handoff\/take$/, (route) => (down ? route.abort() : route.fallback()));
    await page.goto('/');
    const play = page.locator('.continue-btn');
    await expect(play).toHaveText('Играть здесь');
    await play.click();
    await expect(page.locator('.toast.error.show')).toBeVisible();
    await expect(page.locator(FRAME)).toHaveCount(0);
    down = false;
    await play.click();
    await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=exit1(&|$)/, { timeout: 15_000 });
    expect(st.took).toBe(1);
  });

  // Строки «Сейчас на компьютере» ещё нет: страница узнаёт об игре там только в миг нажатия. Первый запрос теряется
  for (const [what, lost] of [['вопрос, где она открыта', /\/api\/handoff\/now\?/], ['просьба отдать её', /\/api\/handoff\/take$/]]) {
    test(`«Продолжить», а игра открыта на компьютере; с первого раза не доходит ${what}: со старого места игра не открывается`, async ({ page }) => {
      await onStage(page, 'Starfall_Inn');
      const there = { game: null };
      await elsewhere(page, there);
      const st = await asked(page);
      let answers = 0, n = 0;
      page.on('response', (r) => { if (/\/api\/handoff\/now\?/.test(r.url())) answers++; });
      await page.goto('/');
      const play = page.locator('.continue-btn');
      await expect(play).toHaveText('Продолжить');
      // Главная спрашивает сама дважды (открылась, подключилась к событиям): оба ответа — «там не играют»
      await expect.poll(() => answers).toBeGreaterThan(1);
      there.game = 'Starfall_Inn';
      await page.route(lost, (route) => (n++ ? route.fallback() : route.abort()));
      await play.click();
      // Потерялся вопрос — спросили ещё раз; потерялась просьба — ошибка, и нажимают снова
      if (what.startsWith('просьба')) {
        await expect(page.locator('.toast.error.show')).toBeVisible();
        await expect(page.locator(FRAME)).toHaveCount(0);
        await play.click();
      }
      await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=/, { timeout: 15_000 });
      expect(await page.locator(FRAME).getAttribute('src')).toMatch(/[?&]mark=exit1(&|$)/);
      expect(st.took).toBe(1);
    });
  }

  test('там открыта другая игра, и просьба из полосы под сценой не дошла: запуск просит сам, и игра идёт с места, что записали там', async ({ page }) => {
    await onStage(page, 'Ember_and_Frost');
    await elsewhere(page, { game: 'Starfall_Inn' });
    const st = await asked(page);
    let n = 0;
    await page.route(/\/api\/handoff\/take$/, (route) => (n++ ? route.fallback() : route.abort()));
    await page.goto('/');
    await page.locator('.handoff-bar').getByRole('button', { name: 'Играть здесь' }).click();
    await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=/, { timeout: 15_000 });
    expect(await page.locator(FRAME).getAttribute('src')).toMatch(/[?&]mark=exit1(&|$)/);
    expect(st.took).toBe(1);
  });

  test('страницу с игрой телефон выгрузил, а играли на компьютере: открытая заново (?play=) сначала забирает игру и продолжает с того, что записали там', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    await elsewhere(page, { game: 'Starfall_Inn' });
    const st = await asked(page);
    await page.goto('/?play=Starfall_Inn');
    await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=/, { timeout: 15_000 });
    expect(await page.locator(FRAME).getAttribute('src')).toMatch(/[?&]mark=exit1(&|$)/);
    expect(st.took).toBe(1);
  });

  test('сейвы и моменты не прочитались (сервер моргнул): «Играть здесь» всё равно открывает игру — с титула, без ошибки', async ({ page }) => {
    test.setTimeout(60_000);
    await onStage(page, 'Starfall_Inn');
    await elsewhere(page, { game: 'Ember_and_Frost', place: 'Hall' });
    await page.route(/\/api\/handoff\/take$/, (route) => route.fulfill({ json: { ok: true } }));
    await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.abort());
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ status: 500, json: { error: 'x' } }));
    await page.goto('/');
    await page.locator('.handoff-bar').getByRole('button', { name: 'Играть здесь' }).click();
    await expect(page.frameLocator(FRAME).locator('#demo-game')).toContainText('Ember & Frost', { timeout: 20_000 });
    expect(await page.locator(FRAME).getAttribute('src')).not.toMatch(/[?&](slot|mark)=/);
    await expect(page.locator('.toast.error.show')).toHaveCount(0);
  });

  test('на телефоне другая игра: полоса с местом — под сценой, и сцена от позднего ответа не двигается; крестик убирает строку, пока там не откроют другую', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    await canContinue(page);
    // Телефон играет — так отвечает сервер (настоящую передачу проверяет тест выше); ответ приходит на готовую страницу
    let answer;
    const there = { game: 'Ember_and_Frost', place: 'Frozen Gate', device: 'phone', gate: new Promise((r) => { answer = r; }) };
    await elsewhere(page, there);
    await page.goto('/');
    const stage = page.locator('.continue-strip'), play = page.locator('.continue-btn');
    await expect(play).toContainText('Продолжить');
    const [was, wasPlay] = [await box(stage), await box(play)];
    answer();
    const bar = page.locator('.handoff-bar');
    await expect(bar).toContainText('Сейчас на телефоне:');
    await expect(bar.locator('.handoff-game')).toHaveText('Ember & Frost');
    await expect(bar.locator('.handoff-place')).toHaveText('Frozen Gate');
    expect(await box(stage)).toEqual(was);
    expect(await box(play)).toEqual(wasPlay);
    // Под сценой, края те же; сцена про другую игру молчит
    const at = await box(bar);
    expect(at.y).toBeGreaterThanOrEqual(was.bottom);
    expect(at.y).toBeLessThan((await box(page.locator('.shelf').first())).y);
    expect(Math.abs(at.x - was.x) + Math.abs(at.right - was.right)).toBeLessThanOrEqual(1);
    await expect(play).toContainText('Продолжить');
    await expect(page.locator('.continue-now')).toHaveCount(0);

    await bar.getByRole('button', { name: 'Скрыть' }).click();
    await expect(bar).toHaveCount(0);
    const next = (await (await page.request.get('/api/games')).json()).find((g) => !g.shelf && !['Ember_and_Frost', 'Starfall_Inn'].includes(g.id));
    there.game = next.id;
    await back(page);
    await expect(bar.locator('.handoff-game')).toHaveText(next.displayTitle || next.title);
  });

  test('та же игра, что в «Продолжить»: «Сейчас на…» в самой сцене вместо «наиграно…», кнопка не сдвигается; там закрыли — снова «Продолжить»', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    let answer;
    const there = { game: 'Starfall_Inn', device: 'phone', gate: new Promise((r) => { answer = r; }) };
    await elsewhere(page, there);
    await canContinue(page);
    await page.goto('/');
    const strip = page.locator('.continue-strip'), play = page.locator('.continue-btn');
    await expect(play).toHaveAccessibleName(/Продолжить: Starfall Inn — .*Hall/);
    await expect(page.locator('.continue-meta')).toBeVisible();
    const [was, wasPlay, wasLine] = [await box(strip), await box(play), await box(page.locator('.continue-meta'))];
    answer();
    const now = page.locator('.continue-now');
    await expect(now).toHaveText('Сейчас на телефоне');
    await expect(page.locator('.continue-meta')).toHaveCount(0);
    await expect(play).toHaveText('Играть здесь');
    // Место там ещё сменится — подсказка его не обещает
    await expect(play).toHaveAccessibleName('Играть здесь: Starfall Inn');
    await expect(page.locator('.handoff-bar')).toHaveCount(0);
    expect(await box(strip)).toEqual(was);
    expect((await box(play)).y).toBe(wasPlay.y);
    expect([(await box(now)).y, (await box(now)).height]).toEqual([wasLine.y, wasLine.height]);
    // «Вместе» — рядом с «Кадрами», объясняет себя подсказкой
    await expect(page.locator('.continue-more button')).toHaveText(['Кадры', 'Вместе']);
    await expect(page.getByRole('button', { name: /^Вместе: Смотреть и играть с этого устройства/ })).toBeVisible();

    // Телефон закрыл игру, пока Главная открыта
    there.game = null;
    await back(page);
    await expect(play).toHaveText('Продолжить');
    await expect(now).toHaveCount(0);
    await expect(page.locator('.continue-meta')).toBeVisible();
    expect(await box(strip)).toEqual(was);
  });

  test('на телефоне поиграли и вышли, пока Главная здесь открыта: «Продолжить» ведёт туда, где вышли сейчас, а не где было при открытии страницы', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    let mark = exitMark('old1', Date.now() - 3600e3, 'Cellar');
    const there = { game: 'Starfall_Inn', device: 'phone' };
    await elsewhere(page, there);
    await page.route(MARKS, (route) => route.fulfill({ json: [mark] }));
    const read = page.waitForResponse(MARKS);
    await page.goto('/');
    await read;
    await expect(page.getByText(/^Сейчас на телефоне/)).toBeVisible();
    mark = exitMark('exit2', Date.now(), 'Rooftop');
    there.game = null;
    await back(page);
    await expect(page.getByText(/^Сейчас на телефоне/)).toHaveCount(0);
    await expect(page.locator('.continue-btn')).toHaveAccessibleName(/Продолжить: Starfall Inn — .*Rooftop/);
  });

  test('там только что вышли, новое место ещё читается, а «Продолжить» уже нажали: игра открывается с нового', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    let mark = exitMark('old1', Date.now() - 3600e3, 'Cellar'), wait = 0;
    const there = { game: 'Starfall_Inn', device: 'phone' };
    await elsewhere(page, there);
    await page.route(MARKS, async (route) => { await new Promise((r) => setTimeout(r, wait)); await route.fulfill({ json: [mark] }); });
    const read = page.waitForResponse(MARKS);
    await page.goto('/');
    await read;
    await expect(page.locator('.continue-now')).toBeVisible();
    mark = exitMark('exit2', Date.now(), 'Rooftop');
    wait = 1500;
    there.game = null;
    await back(page);
    const play = page.locator('.continue-btn');
    await expect(play).toHaveText('Продолжить');
    await play.click();
    await expect(page.locator(FRAME)).toHaveAttribute('src', /[?&]mark=/, { timeout: 15_000 });
    expect(await page.locator(FRAME).getAttribute('src')).toMatch(/[?&]mark=exit2(&|$)/);
  });

  test('опоздавший ответ «играет» не возвращает строку после ответа «закрыли»', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    await canContinue(page);
    let first, go;
    const gate = new Promise((r) => { go = r; });
    await page.route(/\/api\/handoff\/now\?/, async (route) => {
      if (first) return route.fulfill({ json: { game: null } });
      first = route.request();
      await gate;
      return route.fulfill({ json: { game: 'Starfall_Inn', title: 'Starfall Inn', place: '', device: 'computer', at: Date.now() } });
    });
    await page.goto('/');
    await expect(page.locator('.continue-btn')).toContainText('Продолжить');
    const second = page.waitForResponse(/\/api\/handoff\/now\?/);
    await back(page);
    await second;
    const late = page.waitForEvent('requestfinished', { predicate: (req) => req === first });
    go();
    await late;
    await page.waitForTimeout(300);
    await expect(page.locator('.continue-now, .handoff-bar')).toHaveCount(0);
    await expect(page.locator('.continue-btn')).toContainText('Продолжить');
  });

  test('игра на RPG Maker VX Ace: «Вместе» её не понимает — ни в сцене, ни в полосе кнопки нет, «Играть здесь» есть', async ({ page }) => {
    await onStage(page, 'Starfall_Inn', { Starfall_Inn: { engine: 'vxace' }, Ember_and_Frost: { engine: 'vxace' } });
    const there = { game: 'Starfall_Inn' };
    await elsewhere(page, there);
    await page.goto('/');
    await expect(page.locator('.continue-now')).toHaveText('Сейчас на компьютере');
    await expect(page.locator('.continue-actions button')).toHaveText(['Играть здесь']);
    there.game = 'Ember_and_Frost';
    await back(page);
    const bar = page.locator('.handoff-bar');
    await expect(bar.getByRole('button', { name: 'Играть здесь' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Подключиться' })).toHaveCount(0);
    await expect(page.locator('.continue-now')).toHaveCount(0);
  });
});

test.describe('продолжить на телефоне: узкий экран', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('полоса под сценой: края и поля как у сцены, крестик — справа в строке с названием, кнопки — второй строкой; не выше двух строк', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    await elsewhere(page, { game: 'Ember_and_Frost', place: 'Frozen Gate' });
    await page.goto('/');
    const bar = page.locator('.handoff-bar');
    await expect(bar.locator('.handoff-game')).toHaveText('Ember & Frost');
    const [at, text, close, play, join, stage] = await Promise.all([box(bar), box(bar.locator('.handoff-text')), box(bar.locator('.handoff-close')),
      box(bar.getByRole('button', { name: 'Играть здесь' })), box(bar.getByRole('button', { name: 'Подключиться' })), box(page.locator('.continue-strip'))]);
    expect(at.y).toBeGreaterThanOrEqual(stage.bottom);
    expect([at.x, at.right]).toEqual([stage.x, stage.right]);
    // × в первой строке, у правого края, вровень с текстом
    expect(close.x).toBeGreaterThan(text.right - 1);
    expect(close.y).toBeLessThan(play.y);
    expect(at.right - close.right).toBeLessThanOrEqual(12);
    // Кнопки — одной строкой под ней, во всю ширину, поля слева и справа одинаковые
    expect(Math.abs(play.y - join.y)).toBeLessThanOrEqual(1);
    expect(play.y).toBeGreaterThanOrEqual(close.bottom - 1);
    expect(Math.abs((play.x - at.x) - (at.right - join.right))).toBeLessThanOrEqual(1);
    // Было почти 150 px (× третьей строкой) — теперь две строки
    expect(at.height).toBeLessThanOrEqual(114);
    await bar.getByRole('button', { name: 'Скрыть' }).tap();
    await expect(page.locator('.handoff-bar')).toHaveCount(0);
  });

  test('в сцене «Играть здесь», «Кадры» и «Вместе» — одной строкой со словами, под палец, и на 360; кнопка стоит там же, где «Продолжить»', async ({ page }) => {
    await onStage(page, 'Starfall_Inn');
    await canContinue(page);
    const there = {};
    await elsewhere(page, there);
    await page.goto('/');
    const play = page.locator('.continue-btn'), row = page.locator('.continue-actions button');
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      there.game = '';
      await back(page);
      await expect(play).toHaveText('Продолжить');
      const was = await box(play);
      there.game = 'Starfall_Inn';
      await back(page);
      await expect(row).toHaveText(['Играть здесь', 'Кадры', 'Вместе']);
      const all = await Promise.all([0, 1, 2].map((i) => box(row.nth(i))));
      const body = await box(page.locator('.continue-body'));
      for (const b of all) {
        expect(b.y, `${width}`).toBe(was.y);
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.right).toBeLessThanOrEqual(body.right - 11);
      }
      expect(await row.nth(2).locator('.continue-more-text').evaluate((el) => el.getClientRects().length > 0 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
  });
});
