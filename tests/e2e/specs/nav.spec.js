import { test, expect, openHome, openLibrary, noHot, enterSelect } from '../fixtures.js';
import { mockScene } from '../scene.js';

// Навигация шапки: «Назад» по вкладкам и из меню, «Галерея» — вкладка, поиск Библиотеки в шапке,
// пояснения в меню. Галерея подменяет ответы сервера: в демо-библиотеке разобранных игр нет
const status = (page) => page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }));
const galleryMocks = async (page) => {
  await status(page);
  await page.route(/\/api\/pictures\/feed$/, (route) => route.fulfill({ json: { games: [] } }));
  await page.route(/\/api\/favorites$/, (route) => route.fulfill({ json: [] }));
  await mockScene(page, { scene: () => ({ files: [], steps: [] }) });
};
const tab = (page, name) => page.locator('.nav-tab', { hasText: name });
const current = (page) => page.locator('.nav-tab.active');

test.describe('«Назад» и вкладки шапки', () => {
  test.beforeEach(async ({ page }) => { await noHot(page); });

  test('Библиотека → Найти → «Назад» возвращает в Библиотеку, ещё раз — на Главную; вкладка, где уже были, стопку не растит', async ({ page }) => {
    await openLibrary(page);
    await tab(page, 'Найти').click();
    await expect(current(page)).toHaveText(/Найти/);
    await page.goBack();
    await expect(current(page)).toHaveText(/Библиотека/);
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await page.goBack();
    await expect(current(page)).toHaveText(/Главная/);
    // Библиотека → Найти → Библиотека: третья запись не добавляется, «Назад» ведёт на Главную, а не по кругу
    await tab(page, 'Библиотека').click();
    await tab(page, 'Найти').click();
    await tab(page, 'Библиотека').click();
    await expect(current(page)).toHaveText(/Библиотека/);
    await page.goBack();
    await expect(current(page)).toHaveText(/Главная/);
  });

  test('открытое меню шапки: «Назад» закрывает меню и больше ничего — страница остаётся на своей вкладке', async ({ page }) => {
    await openLibrary(page);
    await page.locator('.header-menu-btn').click();
    await expect(page.locator('.header-menu-list')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.header-menu-list')).toHaveCount(0);
    await expect(current(page)).toHaveText(/Библиотека/);
    // Второе «Назад» — уже вкладка: на Главную
    await page.goBack();
    await expect(current(page)).toHaveText(/Главная/);
    // Закрытое Escape меню записи в истории не оставляет: «Назад» после него — не лишний шаг
    await tab(page, 'Библиотека').click();
    await page.locator('.header-menu-btn').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.header-menu-list')).toHaveCount(0);
    // Запись меню браузер снимает шагом назад не сразу (layers.js): ждём, пока он дойдёт
    await expect.poll(() => page.evaluate(() => history.state?.rpgLayer ?? 0)).toBe(1);
    await page.goBack();
    await expect(current(page)).toHaveText(/Главная/);
  });

  test('пункт меню открывает окно, а «Назад» закрывает окно — не меню и не вкладку', async ({ page }) => {
    await openLibrary(page);
    await page.locator('.header-menu-btn').click();
    await page.locator('.header-menu-item', { hasText: 'Настройки' }).click();
    await expect(page.locator('[role="dialog"]').first()).toBeVisible();
    await page.goBack();
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    await expect(current(page)).toHaveText(/Библиотека/);
  });
});

test.describe('«Галерея» — вкладка шапки', () => {
  test.beforeEach(async ({ page }) => { await noHot(page); await galleryMocks(page); });

  test('четыре вкладки по порядку; галерея подчёркнута, шапка над ней на месте; «Назад» и Escape уводят на прежнюю вкладку; в меню галереи нет', async ({ page }) => {
    await openLibrary(page);
    await expect(page.locator('.nav-tab')).toHaveText([/Главная/, /Библиотека/, /Галерея/, /Найти/]);
    await tab(page, 'Галерея').click();
    await expect(current(page)).toHaveText(/Галерея/);
    await expect(page.locator('.lib-tabs:visible [role="tab"]').first()).toBeVisible();
    // Окно начинается под шапкой: она на месте и не закрыта
    const head = await page.locator('header').boundingBox();
    // Повторяем замер: заставка вкладки как раз сменяется самой галереей, и окна на миг нет
    await expect.poll(async () => (await page.locator('.gallery:visible').first().boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(head.y + head.height - 1);
    await page.goBack();
    await expect(page.locator('.gallery')).toHaveCount(0);
    await expect(current(page)).toHaveText(/Библиотека/);
    await tab(page, 'Галерея').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    await expect(current(page)).toHaveText(/Библиотека/);
    await page.locator('.header-menu-btn').click();
    await expect(page.locator('.header-menu-item', { hasText: 'Галерея' })).toHaveCount(0);
  });

  test('выбор игр в Библиотеке переживает заход в «Галерею» и возврат; Tab из окна галереи доходит до вкладок шапки', async ({ page }) => {
    await openLibrary(page);
    await enterSelect(page);
    await page.locator('.select-bar button', { hasText: 'Выбрать все' }).click();
    const count = await page.locator('.select-count').textContent();
    await tab(page, 'Галерея').click();
    await expect(current(page)).toHaveText(/Галерея/);
    // Tab с последнего элемента окна уходит за его пределы, а не замыкается в нём
    await page.locator('.gallery:visible').first().focus();
    let out = false;
    for (let i = 0; i < 60 && !out; i++) {
      await page.keyboard.press('Tab');
      out = await page.evaluate(() => !document.querySelector('.gallery')?.contains(document.activeElement));
    }
    expect(out).toBe(true);
    await page.goBack();
    await expect(page.locator('.gallery')).toHaveCount(0);
    await expect(page.locator('.select-count')).toHaveText(count);
  });

  test('галерея открывается там, где закончили; первый вход — по тому, что есть; «Найти» из галереи и «Назад» — в Библиотеку', async ({ page }) => {
    await openLibrary(page);
    await tab(page, 'Галерея').click();
    await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText('Лента');
    await page.locator('.lib-tabs:visible [role="tab"]', { hasText: 'Избранное' }).click();
    await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText('Избранное');
    await tab(page, 'Библиотека').click();
    await expect(page.locator('.gallery')).toHaveCount(0);
    await tab(page, 'Галерея').click();
    await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText('Избранное');
    // Из галереи на «Найти»: «Назад» — в Библиотеку, откуда пришли в галерею, а не обратно в галерею
    await tab(page, 'Найти').click();
    await expect(current(page)).toHaveText(/Найти/);
    await page.goBack();
    await expect(current(page)).toHaveText(/Библиотека/);
  });

  test('первый вход ждёт ответ сервера: другая вкладка или «Назад» за это время вход отменяют — поздний ответ в галерею не уводит', async ({ page }) => {
    // Медленный ответ: 800 мс (вход ждёт его не дольше 1,5 с). Маршрут позже — он и отвечает
    await page.route(/\/api\/pictures\/status\?peek=1&tagged=1$/, async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }).catch(() => {});
    });
    await openLibrary(page);
    await tab(page, 'Галерея').click();
    await tab(page, 'Найти').click();
    await expect(current(page)).toHaveText(/Найти/);
    // Ответ пришёл и запасные 1,5 с вышли — человек там, куда ушёл
    await page.waitForTimeout(1800);
    await expect(current(page)).toHaveText(/Найти/);
    await expect(page.locator('.gallery')).toHaveCount(0);
    // «Назад» во время ожидания: на Библиотеку, и там остаётся
    await tab(page, 'Галерея').click();
    await page.goBack();
    await expect(current(page)).toHaveText(/Библиотека/);
    await page.waitForTimeout(1800);
    await expect(current(page)).toHaveText(/Библиотека/);
    await expect(page.locator('.gallery')).toHaveCount(0);
    // Без отмены вход доходит до галереи
    await tab(page, 'Галерея').click();
    await expect(current(page)).toHaveText(/Галерея/);
    await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText('Лента');
  });

  test('событие rpg-pictures («Похожие», поиск по тегу из кадра) ведёт на вкладку «Галерея» и подчёркивает её', async ({ page }) => {
    await openLibrary(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('rpg-pictures', { detail: { q: 'cat' } })));
    await expect(current(page)).toHaveText(/Галерея/);
    // Вкладки «Поиск» больше нет: поиск по картинкам — «Лента» со словами в поле
    await expect(page.locator('.lib-tabs:visible [role="tab"][aria-selected="true"]')).toHaveText('Лента');
  });
});

test.describe('поиск Библиотеки в шапке', () => {
  test.beforeEach(async ({ page }) => { await noHot(page); });

  test('поле — в слоте шапки справа и то же, что на Главной; «Фильтры», «Порядок», «Вид» — одним рядом над играми; поиск работает из шапки', async ({ page }) => {
    await openHome(page);
    const input = page.locator('.header-search input');
    await input.fill('a');
    await input.clear();
    await tab(page, 'Библиотека').click();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    const [header, box] = await Promise.all([page.locator('header').boundingBox(), page.locator('.header-search .search-box').boundingBox()]);
    expect(box.y).toBeGreaterThanOrEqual(header.y);
    expect(box.y + box.height).toBeLessThanOrEqual(header.y + header.height);
    // Ряд над играми: чипы слева, справа Фильтры → Порядок → Вид; в панели шапки их нет
    const bar = page.locator('.library-bar').first();
    for (const sel of ['.status-chips', '.lib-actions .filters-toggle', '.lib-actions .sort-order', '.look-wrap']) await expect(bar.locator(sel)).toBeVisible();
    await expect(page.locator('.controls-zone .filters-toggle, .controls-zone .sort-order')).toHaveCount(0);
    const [a, b, c] = await Promise.all(['.lib-actions .filters-toggle', '.lib-actions .sort-order', '.look-wrap'].map(async (s) => bar.locator(s).boundingBox()));
    expect(a.y).toBeLessThan(b.y + b.height);
    expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1);
    expect(b.x + b.width).toBeLessThanOrEqual(c.x + 1);
    // Поиск из шапки сужает игры, как на Главной
    const before = await page.locator('.library > .game-card').count();
    await input.fill('zzzzzz-нет-такой');
    await expect(page.locator('.library > .game-card')).toHaveCount(0);
    await input.clear();
    await expect(page.locator('.library > .game-card')).toHaveCount(before);
    // «Фильтры» открывают список под рядом, а не в шапке
    await page.locator('.lib-actions .filters-toggle').click();
    const panel = await page.locator('.find-fpop').boundingBox();
    expect(panel.y).toBeGreaterThan(b.y);
  });
});

test.describe('«Добавить игру» в шапке', () => {
  test('ступень 2: тёмная плита с тонкой границей, не золотой контур; на экране одна золотая заливка', async ({ page }) => {
    await noHot(page);
    await openHome(page);
    const btn = page.locator('header .upload-btn');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveClass(/btn2/);
    const [look, gold] = await Promise.all([
      btn.evaluate((el) => { const c = getComputedStyle(el); return { border: c.borderTopColor, width: parseFloat(c.borderTopWidth), bg: c.backgroundColor }; }),
      page.evaluate(() => { const p = document.createElement('i'); p.style.color = 'var(--gold)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; }),
    ]);
    expect(look.border).not.toBe(gold);
    expect(look.bg).not.toBe(gold);
    expect(look.width).toBeGreaterThan(0);
    expect(look.width).toBeLessThanOrEqual(1);
    // В шапке золотой заливки нет: «Добавить игру» с главной кнопкой страницы («Продолжить») не спорит
    const golds = await page.locator('header button:visible').evaluateAll((els, g) => els.filter((el) => getComputedStyle(el).backgroundColor === g).length, gold);
    expect(golds).toBe(0);
  });
});

test.describe('меню шапки', () => {
  test('пункты — одной подписью, без серой строки, без места на диске, языка и подбора; у владельца подсказка «Статистики» говорит, что внутри', async ({ page }) => {
    await openHome(page);
    await page.locator('.header-menu-btn').click();
    const items = page.locator('.header-menu-item:visible');
    expect(await items.count()).toBeGreaterThan(2);
    await expect(page.locator('.header-menu-hint')).toHaveCount(0);
    // Подпись — одна строка: пункт не выше значка с отступами
    for (const box of await items.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) expect(box).toBeLessThan(48);
    // У вещи одно место: место на диске — в «Статистике → Место», язык — в «Настройки → Вид и игра», «Во что поиграть?» — кубик
    // на Главной. Внизу меню — только «Выйти»
    await expect(page.locator('.header-menu-extras .storage-monitor')).toHaveCount(0);
    await expect(page.locator('.header-menu-extras')).not.toContainText('Свободно');
    await expect(page.locator('.header-menu-extras button')).toHaveCount(1);
    await expect(page.locator('.header-menu-extras button')).toHaveText('Выйти');
    await expect(page.locator('.header-menu-item', { hasText: 'Во что поиграть?' })).toHaveCount(0);
    await expect(page.locator('.header-menu-item', { hasText: 'Статистика' })).toHaveAttribute('data-tip', /Ревизия/);
  });
});
