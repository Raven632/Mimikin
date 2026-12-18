import { test, expect, openLibrary, menu, galleryTab } from '../fixtures.js';
import { mockScene } from '../scene.js';

// Окно «Галерея»: вкладки Лента / Избранное / Сцены (поиск по картинкам — «Лента» с текстом, своей вкладки нет), ровные ряды ленты, конец круга, Esc из кадра — в ленту,
// «Ничего не нашлось». Сервер отвечает подменой: на dev и в демо-библиотеке разобранных игр нет
const status = (page, json = {}) => page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false, ...json } }));
// Кадры разных пропорций: широкие, обычные, высокий
const FRAMES = [[1280, 720], [800, 600], [600, 800], [1920, 1080], [1024, 768], [640, 480], [3000, 600]]
  .map(([w, h], i) => ({ file: `p${i}.png`, w, h, key: 'events/00001/Night scene', ...(i === 1 ? { scene: { key: 'events/00001/Night scene', n: 0, title: 'Night scene' } } : {}) }));
const feedOf = (frames = FRAMES) => ({ games: [{ id: 'Starfall_Inn', total: 37, frames }] });
const scene = () => ({ files: ['pic0.png', 'pic1.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'Реплика' }] });

test.describe('окно «Галерея»', () => {
  test('вкладка шапки «Галерея» открывает три вкладки картинок; в меню её нет; «Избранное» пустое — с объяснением', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    await page.route(/\/api\/favorites$/, (route) => route.fulfill({ json: [] }));
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    const tabs = page.locator('.lib-tabs:visible [role="tab"]');
    await expect(tabs).toHaveText(['Лента', 'Избранное', 'Сцены']);
    // «По картинке» и «Теги» — рядом с полем, в «Ленте»
    await expect(page.locator('.feed .pics-image')).toBeVisible();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.feed-game')).toHaveCount(1);
    await tabs.nth(1).click();
    await expect(page.locator('.favorites .state-title')).toHaveText('Пока пусто');
    await expect(page.locator('.favorites .state-hint')).toContainText('сердечко');
    // Вкладки подчёркнуты, как режимы «Найти»: без рамки-пилюли, золотая черта под выбранной
    await expect(tabs.nth(1)).toHaveCSS('border-top-width', '0px');
    await expect(tabs.nth(1)).toHaveCSS('border-bottom-width', '2px');
    await expect(tabs.nth(1)).toHaveCSS('border-bottom-color', 'rgb(201, 168, 76)');
    await expect(tabs.nth(0)).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');
    await expect(page.locator('.header-search input')).toBeVisible();
    await tabs.nth(2).click();
    await expect(page.locator('.line-search')).toBeVisible();
    // Одно окно: Esc закрывает его целиком. Поле шапки на «Сценах» в фокусе: первый Esc снимает фокус, второй закрывает
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    // Вход один — вкладка шапки: в меню «⋯» ни её, ни прежних пунктов на каждую вкладку нет
    await page.locator('.header-menu-btn').click();
    await expect(page.locator('.header-menu-item', { hasText: /^(Галерея|Лента картинок|Поиск по картинкам|Сцены|Избранное)/ })).toHaveCount(0);
  });

  // Строка поиска одна на все вкладки и стоит в шапке (слот .header-search): у ленты своего текста нет — первый же знак ведёт в поиск по
  // картинкам с этим текстом (подчёркнута по-прежнему «Лента»), и курсор остаётся в поле; у каждой вкладки текст свой
  test('строка поиска в шапке: ввод в ленте ведёт в поиск по картинкам; у вкладок свой текст; «Избранное» отбирает по игре на месте', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    await page.route(/\/api\/pictures\/search\?/, (route) => route.fulfill({ json: { games: 3, results: [], more: false } }));
    await page.route(/\/api\/favorites(\?film=1)?$/, (route) => route.fulfill({ json: [{ game: 'Starfall_Inn', file: 'p0.png', kind: 'cg' }] }));
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    const field = page.locator('.header-search input');
    const tab = (name) => page.locator('.lib-tabs:visible [role="tab"]', { hasText: name });
    await expect(field).toBeVisible();
    await expect(page.locator('.pics-search')).toHaveCount(0);
    await field.fill('г');
    await expect(page.getByRole('dialog', { name: 'Поиск по картинкам' })).toBeVisible();
    await expect(tab('Лента')).toHaveAttribute('aria-selected', 'true');
    await expect(field).toHaveValue('г');
    await expect(field).toBeFocused();
    await tab('Сцены').click();
    await expect(field).toHaveValue('');
    // «Лента» из поиска — снова лента, строка пустая
    await tab('Лента').click();
    await expect(page.locator('.feed:not(.gallery-away) .feed-game')).toHaveCount(1);
    await expect(field).toHaveValue('');
    await tab('Избранное').click();
    await expect(page.locator('.favorites .gallery-tile')).toHaveCount(1);
    await field.fill('нет такой игры');
    await expect(page.locator('.favorites:not(.gallery-away) .state-title')).toHaveText('Ничего не нашлось');
    await page.locator('.favorites .state button', { hasText: 'Очистить поиск' }).click();
    await expect(page.locator('.favorites .gallery-tile')).toHaveCount(1);
  });

  // Пустой поиск (стёрли слова) — тихо: пояснение в самой строке, без абзаца; под ней недавние запросы (на этом устройстве), нажатие ищет снова
  test('пустой поиск: подсказка в строке, недавние запросы нажимаются и очищаются; найденный запрос запоминается', async ({ page }) => {
    await status(page);
    await page.addInitScript(() => { if (!localStorage.getItem('mimikin_pic_recent')) localStorage.setItem('mimikin_pic_recent', JSON.stringify(['red hair', 'горничная'])); });
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    const asked = [];
    await page.route(/\/api\/pictures\/search\?/, (route) => { asked.push(new URL(route.request().url()).searchParams.get('q')); route.fulfill({ json: { games: 3, results: [{ game: 'Starfall_Inn', file: 'p0.png' }], more: false } }); });
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    const field = page.locator('.header-search input');
    // Своей вкладки у поиска нет: знак в строке ведёт в него, стёрли — остаётся пустой поиск с недавними запросами
    await field.fill('x');
    await field.fill('');
    await expect(field).toHaveAttribute('placeholder', 'Что на картинке: горничная, ванная…');
    // Вступительного абзаца нет: только заголовок списка и строки
    await expect(page.locator('.favorites:not(.gallery-away) .state')).toHaveCount(0);
    const rows = page.locator('.pics-recent-row');
    await expect(rows).toHaveText(['red hair', 'горничная']);
    await rows.nth(1).click();
    await expect(field).toHaveValue('горничная');
    await expect.poll(() => asked).toContain('горничная');
    await expect(page.locator('.pics-recent')).toHaveCount(0);
    // Нашлось — запрос уходит наверх списка
    await field.fill('');
    await expect(rows.first()).toHaveText('горничная');
    await field.fill('elbow gloves');
    await expect.poll(() => asked).toContain('elbow gloves');
    await field.fill('');
    await expect(rows).toHaveText(['elbow gloves', 'горничная', 'red hair']);
    await page.locator('.pics-recent-clear').click();
    await expect(page.locator('.pics-recent')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('mimikin_pic_recent'))).toBe('[]');
  });

  // На телефоне при первом переходе на вкладку окно на миг пропадало (код вкладки ещё грузился), и сквозь него мелькала
  // библиотека. Теперь переход держит прежнюю вкладку, пока новая не готова: видимое окно «Галерея» есть всё время
  test('переключение вкладок: окно ни на миг не пропадает, библиотека сквозь него не мелькает', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    await page.route(/\/api\/favorites$/, (route) => route.fulfill({ json: [] }));
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    await expect(page.locator('.feed-game')).toHaveCount(1);
    await page.evaluate(() => {
      window.__gaps = 0;
      const check = () => { if (!document.querySelector('.gallery:not(.gallery-away)')) window.__gaps += 1; };
      new MutationObserver(check).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    });
    for (const tab of ['Избранное', 'Сцены', 'Лента', 'Сцены', 'Избранное']) {
      await page.locator('.lib-tabs:visible [role="tab"]', { hasText: tab }).click();
      await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText(tab);
    }
    expect(await page.evaluate(() => window.__gaps)).toBe(0);
  });

  // Окно «Сцены» после «Поиска» не удалялось (у двух вкладок был один ключ): висело поверх всего, Esc и × его не закрывали, и
  // с каждой перерисовкой страницы таких окон становилось больше — на dev страница перерисовывается от событий сервера.
  // Перерисовка здесь — возврат во вкладку браузера (visibilitychange → список игр заново)
  test('Лента → Сцены → поиск → Сцены и перерисовка страницы: окно «Сцены» одно, Esc закрывает всё', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    await page.route(/\/api\/favorites$/, (route) => route.fulfill({ json: [] }));
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    const go = async (tab) => {
      await page.locator('.lib-tabs:visible [role="tab"]', { hasText: tab }).click();
      await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText(tab);
    };
    await go('Лента');
    await go('Сцены');
    // Поиск по картинкам — знак в строке шапки на «Ленте»
    await go('Лента');
    await page.locator('.header-search input').fill('ab');
    await expect(page.getByRole('dialog', { name: 'Поиск по картинкам' })).toBeVisible();
    await go('Сцены');
    for (let i = 0; i < 3; i++) {
      const games = page.waitForResponse(/\/api\/games(\?|$)/, { timeout: 10_000 }).catch(() => null);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await games;
      await expect(page.locator('.line-search')).toHaveCount(1);
    }
    // Первый Esc снимает фокус с поля шапки, второй закрывает всё
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
  });

  test('лента на компьютере: ровные ряды без дыр, одна высота в ряду, последний ряд не растянут; кадры не прыгают', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    await expect(page.locator('.feed-row').first()).toBeVisible();
    const rows = await page.locator('.feed-row').evaluateAll((els) => els.map((row) => {
      const kids = [...row.children].map((k) => k.getBoundingClientRect());
      return { width: row.getBoundingClientRect().width, heights: kids.map((k) => Math.round(k.height)), sum: kids.reduce((s, k) => s + k.width, 0) + 2 * (kids.length - 1), short: row.classList.contains('short') };
    }));
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) {
      expect(new Set(r.heights).size, `высоты ряда ${r.heights}`).toBe(1);
      if (!r.short) expect(Math.abs(r.sum - r.width), `ряд ${r.sum} из ${r.width}`).toBeLessThan(4);
      else expect(r.sum).toBeLessThanOrEqual(r.width);
      expect(r.heights[0]).toBeGreaterThan(200);
    }
    // Очень широкий кадр (3000×600) — один в своём ряду
    expect(rows.at(-1).heights.length).toBe(1);
    // Размеры известны заранее: клетка кадра не меняется, когда пришла картинка
    const before = await page.locator('.feed-frame').first().boundingBox();
    await page.waitForTimeout(400);
    expect(await page.locator('.feed-frame').first().boundingBox()).toEqual(before);
    // Заголовок главы: название, число картинок
    await expect(page.locator('.feed-title .feed-n')).toHaveText('37 картинок');
    // Игр в библиотеке больше, чем в ленте — сказано и почему
    await page.locator('.feed').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(page.locator('.feed-count')).toContainText('В ленте 1 игра из');
    await expect(page.locator('.feed-end .feed-note').first()).toContainText('разметил');
  });

  test('конец ленты: «Ещё круг» дописывает новый круг, «Начать заново» — наверх и сначала; без тупика', async ({ page }) => {
    await status(page);
    let asked = 0;
    await page.route(/\/api\/pictures\/feed$/, (route) => { asked++; return route.fulfill({ json: feedOf(FRAMES.slice(0, 3)) }); });
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    await expect(page.locator('.feed-game')).toHaveCount(1);
    await page.locator('.feed').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(page.locator('.feed-end')).toContainText('Это был весь круг');
    await page.locator('.feed-end .gallery-play', { hasText: 'Ещё круг' }).click();
    await expect(page.locator('.feed-game')).toHaveCount(2);
    expect(asked).toBe(2);
    await page.locator('.feed').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.locator('.feed-restart').click();
    await expect.poll(() => page.locator('.feed').evaluate((el) => el.scrollTop)).toBe(0);
    await expect(page.locator('.feed-game')).toHaveCount(1);
    expect(asked).toBe(3);
  });

  test('«Избранное»: P в кадре снимает сердечко, второе P возвращает; кадр уходит из списка, когда просмотр закрыт', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/(thumb|image)\?/, (route) => route.fulfill({ status: 404, body: '' }));
    const calls = [];
    await page.route(/\/api\/favorites(\?.*)?$/, (route) => {
      const m = route.request().method();
      if (m === 'GET') return route.fulfill({ json: [{ game: 'Starfall_Inn', file: 'p0.png', kind: 'cg', at: 2 }, { game: 'Starfall_Inn', file: 'p1.png', kind: 'cg', at: 1 }] });
      calls.push(m);
      return route.fulfill({ json: { ok: true } });
    });
    await mockScene(page, { scene });
    await openLibrary(page);
    await galleryTab(page, 'Избранное');
    await expect(page.locator('.favorites .gallery-tile')).toHaveCount(2);
    await page.locator('.favorites .gallery-tile').first().click();
    const heart = page.locator('.gallery-view .gallery-fav');
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('KeyP');
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    // Кадр не пропал и не сменился: ошибку исправляет второе P
    await page.keyboard.press('KeyP');
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
    expect(calls).toEqual(['DELETE', 'PUT']);
    await page.keyboard.press('KeyP');
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Escape');
    await expect(page.locator('.favorites .gallery-tile')).toHaveCount(1);
  });

  test('«Избранное»: быстрое P, P, пока сервер не ответил, шлёт один запрос; P и сразу Esc убирают кадр, когда ответ пришёл', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/(thumb|image)\?/, (route) => route.fulfill({ status: 404, body: '' }));
    const calls = [];
    let answer = null;
    await page.route(/\/api\/favorites(\?.*)?$/, async (route) => {
      const m = route.request().method();
      if (m === 'GET') return route.fulfill({ json: [{ game: 'Starfall_Inn', file: 'p0.png', kind: 'cg', at: 2 }, { game: 'Starfall_Inn', file: 'p1.png', kind: 'cg', at: 1 }] });
      calls.push(m);
      // Сервер медлит, пока тест не отпустит: оба нажатия и Esc приходят до ответа
      await new Promise((done) => { answer = done; });
      return route.fulfill({ json: { ok: true } });
    });
    await mockScene(page, { scene });
    await openLibrary(page);
    await galleryTab(page, 'Избранное');
    await expect(page.locator('.favorites .gallery-tile')).toHaveCount(2);
    await page.locator('.favorites .gallery-tile').first().click();
    // Просмотр должен успеть открыться и принять клавиши: P сразу после щелчка бывает раньше слушателя
    await expect(page.locator('.gallery-view .gallery-fav')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('KeyP');
    await expect.poll(() => calls.length).toBe(1);
    await page.keyboard.press('KeyP');
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    // Ответа ещё нет: кадр на месте, второго запроса нет
    await expect(page.locator('.favorites .gallery-tile')).toHaveCount(2);
    expect(calls).toEqual(['DELETE']);
    answer();
    await expect(page.locator('.favorites .gallery-tile')).toHaveCount(1);
    expect(calls).toEqual(['DELETE']);
  });

  test('кадр из ленты: Esc возвращает в ленту на то же место, а не в сетку галереи игры; сердечко кладёт кадр в избранное', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    const put = [];
    await page.route(/\/api\/favorites$/, (route) => {
      if (route.request().method() === 'PUT') { put.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true } }); }
      return route.fulfill({ json: [] });
    });
    await mockScene(page, { albums: [{ key: 'events/00001/Night scene', album: { files: FRAMES.map((f) => f.file) } }], scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    await expect(page.locator('.feed-row').first()).toBeVisible();
    // Сердечко: на кадре под мышью
    const frame = page.locator('.feed-frame').first();
    await frame.hover();
    await frame.locator('.feed-heart').click();
    await expect(frame.locator('.feed-heart')).toHaveAttribute('aria-pressed', 'true');
    expect(put[0]).toMatchObject({ game: 'Starfall_Inn', file: FRAMES[0].file });
    // Прокрутили, открыли кадр, Esc — то же место
    await page.locator('.feed').evaluate((el) => { el.scrollTop = 300; });
    await page.locator('.feed-open:visible').nth(2).click({ force: true });
    await expect(page.locator('.gallery-view')).toBeVisible({ timeout: 20_000 });
    const at = await page.locator('.feed').evaluate((el) => el.scrollTop);
    expect(at).toBeGreaterThan(100);
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    await expect(page.locator('.gallery:not(.feed)')).toHaveCount(0);
    expect(await page.locator('.feed').evaluate((el) => el.scrollTop)).toBe(at);
    // «Все картинки игры» — кнопка с рамкой
    await expect(page.locator('.feed-all')).toHaveCSS('border-top-style', 'solid');
  });

  test('лента: ошибка, пусто и «разбор выключен» — в колонке, с «Ещё раз» и «Открыть настройки»', async ({ page }) => {
    await status(page);
    let mode = 'error';
    await page.route(/\/api\/pictures\/feed$/, (route) => {
      if (mode === 'error') return route.fulfill({ status: 500, json: { error: 'feed-failed' } });
      if (mode === 'off') return route.fulfill({ json: { games: [], off: true } });
      return route.fulfill({ json: feedOf() });
    });
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    await expect(page.locator('.feed .state-title')).toContainText('Ленту не загрузить');
    // Не у левого края окна: тот же отступ, что у колонки
    expect((await page.locator('.feed-state').boundingBox()).x).toBeGreaterThanOrEqual(0);
    expect((await page.locator('.feed-state .state').boundingBox()).x).toBeGreaterThanOrEqual(16);
    mode = 'ok';
    await page.locator('.feed .state-retry').click();
    await expect(page.locator('.feed-game')).toHaveCount(1);
    await page.keyboard.press('Escape');
    mode = 'off';
    await menu(page, 'Галерея');
    await expect(page.locator('.feed .state-title')).toHaveText('Разбор картинок выключен');
    await page.locator('.feed-state-btn', { hasText: 'Открыть настройки' }).click();
    await expect(page.locator('.feed')).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Настройки' })).toBeVisible();
  });

  test('поиск по картинкам: бессмыслица — «Ничего не нашлось»', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/search\?/, (route) => route.fulfill({ json: { games: 3, results: [], more: false } }));
    await openLibrary(page);
    await galleryTab(page, 'Лента');
    await page.locator('.header-search input').fill('zzqxw');
    await expect(page.locator('.favorites .state-title')).toHaveText('Ничего не нашлось');
    await expect(page.locator('.pics-tile')).toHaveCount(0);
  });
  test('лента → «Похожие» → вкладка «Лента»: то же место и тот же порядок, лента не запрашивается заново', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await status(page);
    let asked = 0;
    await page.route(/\/api\/pictures\/feed$/, (route) => { asked++; return route.fulfill({ json: feedOf() }); });
    await page.route(/\/api\/pictures\/similar\?/, (route) => route.fulfill({ json: { games: 1, results: [{ game: 'Starfall_Inn', file: 'p1.png', score: 0.5 }], more: false } }));
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    await expect(page.locator('.feed-row').first()).toBeVisible();
    await page.locator('.feed').evaluate((el) => { el.scrollTop = 350; });
    const frame = page.locator('.feed-frame:visible').first();
    await frame.hover();
    await frame.locator('.pic-act', { hasText: 'Похожие' }).click({ force: true });
    const at = await page.locator('.feed').evaluate((el) => el.scrollTop);
    // Поиск по картинкам — не вкладка: подчёркнута по-прежнему «Лента»
    await expect(page.locator('.lib-tabs:visible [aria-selected="true"]')).toHaveText('Лента');
    await expect(page.locator('.pics-like')).toBeVisible();
    await page.locator('.lib-tabs:visible [role="tab"]', { hasText: 'Лента' }).click();
    await expect(page.locator('.feed')).toBeVisible();
    expect(await page.locator('.feed').evaluate((el) => el.scrollTop)).toBeGreaterThan(at - 60);
    expect(asked).toBe(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
  });

  test('кнопка «Теги» в ленте: выбранный тег сужает ленту, тот же отбор виден в поиске, «Сбросить» возвращает всё', async ({ page }) => {
    await status(page);
    const asked = [];
    await page.route(/\/api\/pictures\/feed(\?.*)?$/, (route) => {
      const url = route.request().url();
      asked.push(url.includes('?') ? url.split('?')[1] : '');
      return route.fulfill({ json: feedOf(url.includes('tag=maid') ? FRAMES.slice(0, 2) : FRAMES) });
    });
    await page.route(/\/api\/pictures\/tags/, (route) => route.fulfill({ json: route.request().url().includes('tag=maid')
      ? { total: 2, tags: [{ tag: 'maid', n: 2 }], hidden: [] } : { total: 7, tags: [{ tag: 'bed', n: 5 }, { tag: 'maid', n: 2 }], hidden: [] } }));
    await page.route(/\/api\/pictures\/search\?/, (route) => route.fulfill({ json: { games: 1, results: [], more: false } }));
    await mockScene(page, { scene });
    await openLibrary(page);
    await menu(page, 'Галерея');
    await expect(page.locator('.feed-frame')).toHaveCount(7);
    await page.locator('.feed .tag-tool').click();
    await expect(page.locator('.tag-row')).toHaveCount(2);
    await page.locator('.tag-row-main', { hasText: 'maid' }).click();
    await expect(page.locator('.feed-frame')).toHaveCount(2);
    expect(asked.at(-1)).toBe('tag=maid');
    await expect(page.locator('.feed .tag-tool-n')).toHaveText('1');
    await expect(page.locator('.feed .tag-picked-n')).toHaveText('2 картинки');
    await page.keyboard.press('Escape');
    // Тот же отбор — в поиске по картинкам: кнопка со счётчиком и выбранные теги
    await page.locator('.header-search input').fill('кровать');
    await expect(page.locator('.favorites .tag-tool-n')).toHaveText('1');
    await page.locator('.favorites .tag-picked .tag-reset', { hasText: 'Сбросить' }).click();
    await expect(page.locator('.favorites .tag-picked')).toHaveCount(0);
    await page.locator('.lib-tabs:visible [role="tab"]', { hasText: 'Лента' }).click();
    await expect(page.locator('.feed-frame')).toHaveCount(7);
    expect(asked.at(-1)).toBe('');
  });

  test('«По картинке» в ленте: файл уходит в поиск, сверху — «Похожие на вашу картинку», подчёркнута «Лента»', async ({ page }) => {
    await status(page);
    await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: feedOf() }));
    const asked = [];
    await page.route(/\/api\/pictures\/by-image$/, (route) => route.fulfill({ json: { v: 'VEC' } }));
    await page.route(/\/api\/pictures\/similar\?/, (route) => { asked.push(new URL(route.request().url()).searchParams); return route.fulfill({ json: { games: 1, results: [{ game: 'Starfall_Inn', file: 'p1.png', score: 0.5 }], more: false } }); });
    await openLibrary(page);
    await menu(page, 'Галерея');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.feed .pics-image').click();
    await (await chooser).setFiles({ name: 'my.png', mimeType: 'image/png', buffer: png });
    await expect(page.locator('.pics-like')).toContainText('Похожие на вашу картинку');
    await expect(page.locator('.pics-tile')).toHaveCount(1);
    expect(asked[0].get('v')).toBe('VEC');
    await expect(page.locator('.lib-tabs:visible [aria-selected="true"]')).toHaveText('Лента');
  });
});
