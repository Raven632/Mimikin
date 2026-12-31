import { test, expect, apiGames, menu, openHome, openLibrary, openTogether } from '../fixtures.js';

// Быстрое открытие: язык и первые ответы сервера страница просит до своего кода (frontend/vite.config.js, src/early.js), а окно игры,
// запуск и «Вместе» догружаются после Главной (src/laterView.jsx). Здесь — что из-за этого ничего не теряется: выкладка при
// открытой вкладке, обрыв сети посреди догрузки, отказ раннего запроса
const LATER = /\/assets\/(GameModal|GameFrame|TogetherView|InviteSheet|JdLinkPanel)-[^/]+\.js$/;
const EARLY = ['/api/me', '/api/setup/status', '/api/games', '/api/hide-tags'];
const mark = (page) => page.evaluate(() => { window.__same = true; });
const same = (page) => page.evaluate(() => window.__same === true);

test('язык и ответы сервера просят до кода, каждый — один раз, даже когда код едет дольше срока ответа «кто вошёл»', async ({ page }) => {
  const seen = [];
  page.on('request', (r) => seen.push(new URL(r.url()).pathname));
  // Срок «кто вошёл» (8 с) — 300 мс, а код придёт через секунду: прочитанный заранее ответ срок уже не портит
  await page.addInitScript(() => { const real = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = (ms) => real(ms === 8000 ? 300 : ms); });
  let give;
  const held = new Promise((r) => { give = r; });
  await page.route(/\/assets\/app-[^/]+\.js$/, async (route) => { await held; await route.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await expect.poll(() => EARLY.filter((u) => seen.includes(u))).toEqual(EARLY);
  expect(seen.filter((u) => /\/assets\/(ru|en|de)-/.test(u)).map((u) => u.slice(8, 10))).toEqual(['ru']);
  await page.waitForTimeout(1000);
  give();
  await expect(page.locator('.shelf-card').first()).toBeVisible();
  for (const u of EARLY) expect(seen.filter((x) => x === u), u).toHaveLength(1);
});

test.describe('язык браузера немецкий, свой не выбирали', () => {
  test.use({ locale: 'de-DE' });
  test('заранее приходит он, и только он', async ({ page }) => {
    const langs = [];
    page.on('request', (r) => { const m = /\/assets\/(ru|en|de)-/.exec(r.url()); if (m) langs.push(m[1]); });
    await openHome(page);
    expect([...new Set(langs)]).toEqual(['de']);
  });
});

test('ранний запрос игр оборвался — страница спрашивает сама и открывается сразу', async ({ page }) => {
  let asked = 0;
  await page.route(/\/api\/games$/, (route) => (asked++ ? route.continue() : route.abort('connectionreset')));
  await openHome(page);
  expect(asked).toBe(2);
});

test('первый запуск в двух вкладках: владельца завели в другой — вернулись сюда, и открывается библиотека, а не прежний отказ', async ({ page }) => {
  // Как у вкладки, открытой до того, как завели владельца: настроена — «нет», на остальное — отказ
  let fresh = true;
  await page.route(/\/api\/setup\/status$/, (route) => (fresh ? route.fulfill({ json: { initialized: false } }) : route.continue()));
  await page.route(/\/api\/(me|games|hide-tags)$/, (route) => (fresh ? route.fulfill({ status: 401, json: {} }) : route.continue()));
  await page.goto('/');
  await expect(page.locator('.auth-card')).toBeVisible();
  fresh = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.shelf-card').first()).toBeVisible();
});

test('новая версия при открытой вкладке: файлов окна на сервере уже нет, а игра открывается без перезагрузки', async ({ page }) => {
  const got = page.waitForResponse((r) => /\/assets\/GameModal-/.test(r.url()));
  await openHome(page);
  await (await got).finished();
  await mark(page);
  await page.route(LATER, (route) => route.fulfill({ status: 404, body: '' }));
  await page.locator('.shelf-card').first().click();
  await expect(page.locator('.modal-content')).toBeVisible();
  expect(await same(page)).toBe(true);
});

test('сеть пропала, пока окна догружались: библиотека остаётся, окно ждёт сеть и потом открывается', async ({ page }) => {
  let net = false;
  await page.route(LATER, (route) => (net ? route.continue() : route.abort('internetdisconnected')));
  await page.route(/:\d+\/$/, (route) => (net || route.request().method() !== 'HEAD' ? route.continue() : route.abort('internetdisconnected')));
  const failed = page.waitForEvent('requestfailed', (r) => /GameModal-/.test(r.url()));
  await openHome(page);
  await mark(page);
  await failed;
  // Нажали без сети — мимик, а не «Страница сломалась» и не страница ошибки браузера
  await page.locator('.shelf-card').first().click();
  await expect(page.locator('.window-wait .mimic-wait')).toBeVisible();
  await expect(page.locator('.app-crash')).toHaveCount(0);
  expect(await same(page)).toBe(true);
  // Chromium упавший import() не повторяет: сеть вернулась — страница один раз перезагружается сама, и окно открывается
  const reload = page.waitForEvent('load', { timeout: 20_000 });
  net = true;
  await reload;
  await page.locator('.shelf-card').first().click();
  await expect(page.locator('.modal-content')).toBeVisible();
});

// Кусок, который не приехал: сервер отвечает 404 (вышла новая версия) или запрос висит, пока не позовут give()
const gone = (route) => route.fulfill({ status: 404, body: '' });
const hang = async (page, chunk) => {
  let give;
  const held = new Promise((r) => { give = r; });
  await page.route(chunk, async (route) => (await held)(route));
  return give;
};

test('файла окна на сервере нет, открыта «Библиотека»: страница перезагружается сама, а не остаётся «сломанной»', async ({ page }) => {
  await page.route(LATER, gone);
  await openLibrary(page);
  await mark(page);
  const reload = page.waitForEvent('load');
  await page.locator('.library > .game-card').first().click();
  await reload;
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
  await expect(page.locator('.app-crash')).toHaveCount(0);
  expect(await same(page)).toBe(false);
});

test('пока окно игры догружается, не нашёлся файл другого окна: страница перезагружается, как и раньше', async ({ page }) => {
  await hang(page, /\/assets\/GameModal-/);
  const asked = page.waitForRequest(/\/assets\/GameModal-/);
  await openLibrary(page);
  await asked;
  await page.route(/\/assets\/SettingsModal-/, gone);
  await mark(page);
  const reload = page.waitForEvent('load');
  await menu(page, 'Настройки');
  await reload;
  await expect(page.locator('.library > .game-card').first()).toBeVisible();
  await expect(page.locator('.app-crash')).toHaveCount(0);
  expect(await same(page)).toBe(false);
});

test('файла рамки на сервере нет: после «Играть» страница перезагружается и открывает игру сама', async ({ page }) => {
  let old = true;
  await page.route(LATER, (route) => (old ? gone(route) : route.continue()));
  await openHome(page);
  await mark(page);
  const reload = page.waitForEvent('load');
  await page.locator('.home-continue .continue-btn').click();
  await reload;
  old = false;
  await expect(page.frameLocator('.game-frame iframe').locator('#demo-game')).toBeVisible({ timeout: 15_000 });
  expect(await same(page)).toBe(false);
});

test('код рамки завис: из чёрного экрана выходят «Назад», Escape и нажатие; приехал — игра открывается, и «Назад» закрывает её, а не сайт', async ({ page }) => {
  const give = await hang(page, /\/assets\/GameFrame-/);
  await openHome(page);
  await mark(page);
  const frame = page.locator('.game-frame');
  const play = async () => {
    await page.locator('.home-continue .continue-btn').click();
    await expect(frame.locator('.mimic-wait.show')).toBeVisible();
  };
  await play();
  await page.goBack();
  await expect(frame).toHaveCount(0);
  for (const leave of [() => page.keyboard.press('Escape'), () => page.mouse.click(40, 40)]) {
    await play();
    // Первые секунды — обычная загрузка: случайное нажатие запуск не отменяет
    await leave();
    await expect(frame).toBeVisible();
    await page.waitForTimeout(3000);
    await leave();
    await expect(frame).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  }
  await play();
  give((route) => route.continue());
  await expect(page.frameLocator('.game-frame iframe').locator('#demo-game')).toBeVisible({ timeout: 15_000 });
  await page.goBack();
  await expect(frame).toHaveCount(0);
  await expect(page.locator('.home-continue')).toBeVisible();
  expect(await same(page)).toBe(true);
});

test('код рамки едет, а игру запустили из «Вместе»: окно закрылось и сняло свою запись в истории — запуск не отменился', async ({ page }) => {
  const give = await hang(page, /\/assets\/GameFrame-/);
  const game = (await apiGames(page))[0];
  await openHome(page);
  await openTogether(page);
  // То же событие, что у «Начать и позвать» (launchGame.js)
  await page.evaluate((g) => { window.dispatchEvent(new CustomEvent('rpg-play', { detail: { game: g, url: 'about:blank', origin: window.location.origin } })); }, game);
  await page.waitForTimeout(1000);
  await expect(page.locator('.game-frame .mimic-wait.show')).toBeVisible();
  give((route) => route.continue());
  await expect(page.locator('.game-frame iframe')).toBeAttached();
  await expect(page).toHaveURL(/[?]play=/);
});

test('код окна завис: мимика убирают Escape, нажатие, крестик и «Назад»; окно не дождались — страница не перезагружается', async ({ page }) => {
  const give = await hang(page, /\/assets\/GameModal-/);
  await openHome(page);
  await mark(page);
  const wait = page.locator('.window-wait');
  const open = async () => {
    await page.locator('.shelf-card').first().click();
    await expect(wait.locator('.mimic-wait.show')).toBeVisible();
  };
  for (const close of [() => page.keyboard.press('Escape'), () => page.mouse.click(40, 400), () => wait.getByRole('button', { name: 'Закрыть' }).click(), () => page.goBack()]) {
    await open();
    await close();
    await expect(wait).toHaveCount(0);
    await expect(page.locator('.home-continue')).toBeVisible();
  }
  const answered = page.waitForResponse((r) => /GameModal-/.test(r.url()));
  give(gone);
  await answered;
  await page.waitForTimeout(1500);
  expect(await same(page)).toBe(true);
  await expect(page.locator('.app-crash')).toHaveCount(0);
});

test('окно приехало позже нажатия: открывается само, и «Назад» закрывает его, а не сайт', async ({ page }) => {
  const give = await hang(page, /\/assets\/GameModal-/);
  await openHome(page);
  await page.locator('.shelf-card').first().click();
  await expect(page.locator('.window-wait .mimic-wait.show')).toBeVisible();
  give((route) => route.continue());
  await expect(page.locator('.modal-content')).toBeVisible();
  await expect(page.locator('.window-wait')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('.modal-content')).toHaveCount(0);
  await expect(page.locator('.home-continue')).toBeVisible();
});
