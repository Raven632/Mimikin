import { test, expect, openHome, openLibrary, noHot, pageSearch, settled } from '../fixtures.js';
import { stubLibraryGenres } from './tag-groups.helpers.js';
import { LONG, LATIN, stubTitles, gridRows } from './library-rows.helpers.js';

test.describe('телефон', () => {
  test('нет прокрутки вбок; «Добавить игру» — в меню; «Играть» на сцене — с подписью, рядом значки; разделы в шапке', async ({ page }) => {
    await openHome(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.locator('.nav-tab')).toHaveText([/^Главная/, /^Библиотека/, /^Галерея/, /^Найти/]);
    const play = page.locator('.continue-btn');
    await expect(play).toBeVisible();
    await expect(play.locator('.continue-btn-text')).toBeVisible();
    await expect(page.locator('.upload-btn')).toBeHidden();
    // Поле поиска — в шапке, за лупой: строка открывается под рядом разделов и остаётся частью шапки
    await expect(page.locator('.header-find-btn')).toBeVisible();
    await expect(page.locator('.header-search input')).toBeHidden();
    const input = await pageSearch(page);
    await expect(input).toBeVisible();
    const header = await page.locator('header').boundingBox();
    const field = await input.boundingBox();
    expect(field.y).toBeGreaterThanOrEqual(await page.locator('.main-nav').evaluate((el) => el.getBoundingClientRect().bottom) - 1);
    expect(field.y + field.height).toBeLessThanOrEqual(header.y + header.height);
    await page.locator('.header-menu-btn').click();
    await expect(page.locator('.header-menu-item', { hasText: 'Добавить игру' })).toBeVisible();
  });

  test('«Недавно играли»: ряд обложек с заголовком и «Все», как «Что дальше»; порядок на экране; на 320 страница вбок не листается', async ({ page }) => {
    await noHot(page);
    // Сыгранные есть при любом порядке тестов: первые пять запускали только что
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const games = await res.json();
      // Рядом в первых двух карточках — длинное название и короткое японское: одна строка его обрывала бы, а иероглифы ниже латиницы
      const NAMES = ['', 'The Clockmaker of Misty Valley', '月影キャラバン'];
      return route.fulfill({ response: res, json: games.map((g, i) => (i < 5 ? { ...g, status: '', displayTitle: NAMES[i] || g.displayTitle, lastPlayed: Date.now() - i * 3600e3, playtime: 1800 } : g)) });
    });
    await openHome(page);
    const row = page.locator('section.shelf[aria-label="Недавно играли"]');
    const tiles = row.locator('.shelf-card');
    await expect(tiles.first()).toBeVisible();
    await expect(row.locator('.shelf-title')).toBeVisible();
    await expect(row.locator('.shelf-all')).toBeVisible();
    // «Все» — во всю ширину пальца
    expect((await row.locator('.shelf-all').boundingBox()).width).toBeGreaterThanOrEqual(44);
    // Название — до двух строк: подсказки с полным на телефоне нет. Строка под ним у всего ряда на одной линии
    const long = tiles.first().locator('.shelf-name');
    expect(await long.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth && el.clientHeight > 30)).toBe(true);
    const notes = await tiles.locator('.shelf-note').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
    expect(Math.max(...notes) - Math.min(...notes)).toBeLessThan(0.5);
    const [a, b, next] = await Promise.all([tiles.nth(0).boundingBox(), tiles.nth(1).boundingBox(),
      page.locator('section.shelf[aria-label="Что дальше"] .shelf-card').first().boundingBox()]);
    expect(a.y).toBe(b.y);
    expect(b.x).toBeGreaterThan(a.x + a.width - 1);
    // Та же карточка, что у «Что дальше»: обложка и подписи под ней, а не плашка со строкой
    expect(Math.abs(a.width - next.width)).toBeLessThanOrEqual(1);
    expect(await row.locator('.shelf-row').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    // Ряд уходит за край экрана, а не обрывается перед ним; первая обложка — на линии заголовка
    const [strip, head] = await Promise.all([row.locator('.shelf-row').boundingBox(), row.locator('.shelf-title').boundingBox()]);
    expect(Math.round(strip.x + strip.width)).toBe(page.viewportSize().width);
    expect(Math.abs(a.x - head.x)).toBeLessThanOrEqual(1);
    // Сверху вниз: сцена, ряд «Недавно играли», «Что дальше»
    const tops = await Promise.all(['.continue-strip', 'section.shelf[aria-label="Недавно играли"]', 'section.shelf[aria-label="Что дальше"]'].map(async (sel) => (await page.locator(sel).first().boundingBox()).y));
    expect(tops).toEqual([...tops].sort((x, y) => x - y));
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 700 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: `${width}px` }).toBe(true);
    }
    await tiles.first().tap();
    await expect(page.locator('.modal-content')).toBeVisible();
  });

  test('переключатель подборок — во всю ширину под названием; между ним и обложками ничего лишнего', async ({ page }) => {
    await openHome(page);
    const shelf = page.locator('section.shelf[aria-label="Что дальше"]');
    const title = await shelf.locator('.shelf-title').boundingBox();
    const tabs = await shelf.locator('.shelf-tabs').boundingBox();
    expect(tabs.y).toBeGreaterThanOrEqual(title.y + title.height);
    expect(tabs.width).toBeGreaterThan(250);
    // Именно во всю шапку: в 8.0.0 строке вкладок не хватало места под «Все», и с длинными подписями она раньше уходила в прокрутку
    const head = await shelf.locator('.shelf-head').boundingBox();
    expect(Math.abs(tabs.width - head.width)).toBeLessThanOrEqual(1);
    await expect(shelf.locator('.shelf-tab.active .shelf-tab-label')).toBeVisible();
    expect(await shelf.locator('.shelf-tabs').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const [tabsNow, cover] = await Promise.all([shelf.locator('.shelf-tabs').boundingBox(), shelf.locator('.shelf-cover').first().boundingBox()]);
    expect(cover.y).toBeGreaterThanOrEqual(tabsNow.y + tabsNow.height);
    expect(cover.y - (tabsNow.y + tabsNow.height)).toBeLessThan(40);
  });

  test('«Фильтры»: лист снизу, как в «Найти»; выбор копится и применяется «Показать N», закрыли иначе — прежнее остаётся; сетка не двигается', async ({ page }) => {
    await stubLibraryGenres(page);
    await openLibrary(page);
    const gridTop = () => page.locator('.library > .game-card').first().evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const before = await gridTop();
    await page.locator('.lib-actions .filters-toggle').tap();
    const sheet = page.locator('.find-fsheet');
    await expect(sheet).toBeVisible();
    // Лист поверх страницы: сетка стоит на месте, выпадающих списков внутри нет
    expect(await gridTop()).toBe(before);
    await expect(sheet.locator('.lib-genre')).toBeVisible();
    await expect(sheet.locator('.picker')).toHaveCount(0);
    const total = await page.locator('.library > .game-card').count();
    // Выбор копится в черновике: сетка и число на кнопке «Фильтры» не меняются, пока не нажали «Показать N»
    await sheet.locator('.tgrp-head').first().tap();
    await sheet.locator('.tag-row-main').first().tap();
    await expect(sheet.locator('.find-fshow')).toContainText(/\d/);
    await expect(page.locator('.lib-actions .filters-toggle .filters-count')).toHaveCount(0);
    await expect(page.locator('.library > .game-card')).toHaveCount(total);
    // «Назад» (Escape) закрывает без применения
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.lib-actions .filters-toggle .filters-count')).toHaveCount(0);
    // Снова: тот же выбор и «Показать N» — применяется, лист закрывается
    await page.locator('.lib-actions .filters-toggle').tap();
    // Открытые разделы помнятся на время вкладки: раздел уже может быть открыт
    if (!(await sheet.locator('.tag-row').count())) await sheet.locator('.tgrp-head').first().tap();
    await sheet.locator('.tag-row-main').first().tap();
    await sheet.locator('.find-fshow').tap();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.lib-actions .filters-toggle .filters-count')).toHaveText('1');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('строка кнопок: липнет под шапкой, медленная прокрутка вниз её прячет, дрожание вверх на пару точек не возвращает, настоящая прокрутка вверх возвращает', async ({ page }) => {
    await openLibrary(page);
    const row = page.locator('.lib-top');
    const scrollBy = (dy) => page.evaluate((d) => { window.scrollBy(0, d); }, dy);
    // Видна ли строка на самом деле: не только атрибут, а положение — под шапкой (прилипла) или за краем экрана
    const under = async () => {
      const [r, h] = await Promise.all([row.boundingBox(), page.locator('header').boundingBox()]);
      return r && Math.abs(r.y - (h.y + h.height)) < 4 && (await row.evaluate((el) => getComputedStyle(el).visibility)) === 'visible';
    };
    await scrollBy(300);
    // По 3 точки за раз: ни один шаг не больше порога, но вместе они его превышают
    for (let i = 0; i < 14; i++) { await scrollBy(3); await page.waitForTimeout(30); }
    await expect(row).toHaveAttribute('data-away', '1');
    await expect(row.locator('.filters-toggle')).toBeHidden();
    await scrollBy(-3); await page.waitForTimeout(40); await scrollBy(-3); await page.waitForTimeout(40);
    await expect(row).toHaveAttribute('data-away', '1');
    await expect(row.locator('.filters-toggle')).toBeHidden();
    for (let i = 0; i < 12; i++) { await scrollBy(-3); await page.waitForTimeout(30); }
    await expect(row).not.toHaveAttribute('data-away', '1');
    await expect.poll(under).toBe(true);
    await expect(row.locator('.filters-toggle')).toBeVisible();
    // Вернулись — кнопка работает: лист «Фильтры» открывается прямо отсюда, без прокрутки к началу
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(120);
    await row.locator('.filters-toggle').tap();
    await expect(page.locator('.find-fsheet')).toBeVisible();
  });

  // «Вид» — значок в ряду над играми; меню — лист снизу: виды строками, размер и группировка кнопками, «Выбрать игры» — строка внизу
  for (const width of [390, 320]) test(`меню «Вид» на телефоне ${width}: лист, виды строками, кнопки от 44, без бокового сдвига`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const json = (await res.json()).map((g, i) => ({ ...g, lists: i < 2 ? ['Моя'] : [] }));
      return route.fulfill({ response: res, json });
    });
    await openLibrary(page);
    const btn = page.locator('.look-btn[aria-expanded]');
    // «Вид» — значок справа от «16 игр», на одной линии с «Фильтры» и «Порядок»; отдельной кнопки «Выбрать» нет — оно в меню вида
    const [a, f] = await Promise.all([btn.boundingBox(), page.locator('.lib-actions .filters-toggle').boundingBox()]);
    expect(Math.abs(a.y - f.y)).toBeLessThan(2);
    expect(a.width).toBeGreaterThanOrEqual(44);
    expect(a.height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('.look-select')).toHaveCount(0);
    await btn.tap();
    const sheet = page.locator('.find-fsheet.lib-vsheet');
    await expect(sheet).toBeVisible();
    await settled(sheet);
    const row = sheet.locator('.look-row');
    await expect(row.getByRole('button', { name: 'Выбрать игры', exact: true })).toBeVisible();
    const left = (q) => sheet.locator(q).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
    // Виды — строки одним столбцом, размер 3 в ряд («Средне» здесь нет: то же, что «Авто»), способов группировки четыре (есть подборка) — два на два
    expect(new Set(await left('.g-view .look-opt')).size).toBe(1);
    expect(new Set(await left('.g-size .look-opt')).size).toBe(3);
    expect(new Set(await left('.g-group .look-opt')).size).toBe(2);
    for (const el of await row.locator('.look-opt').all()) expect((await el.boundingBox()).height).toBeGreaterThanOrEqual(44);
    for (const g of await row.locator('.look-grp').all()) {
      const r = await g.boundingBox();
      expect(r.x + r.width).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Выбрали вид — лист ушёл, значок показывает выбранный
    await sheet.locator('.g-view').getByRole('button', { name: 'Стена', exact: true }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.library')).toHaveClass(/look-wall/);
  });

  test('окно игры: подборки и заметка влезают, список подборок не уходит за край', async ({ page }) => {
    await openLibrary(page);
    await page.locator('.library > .game-card .card-title').first().click();
    await page.locator('.mine-quick .mine-fold').click();
    await page.locator('.game-list-add').scrollIntoViewIfNeeded();
    // Маленькая кнопка: 40 на вид, зона касания 44
    expect(await page.locator('.game-list-add').evaluate((el) => [el.getBoundingClientRect().height, getComputedStyle(el, '::after').height])).toEqual([40, '44px']);
    await page.locator('.game-list-add').click();
    const panel = await page.locator('.game-list-panel').boundingBox();
    const width = page.viewportSize().width;
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await expect(page.locator('.game-list-panel')).toHaveCount(0);
    // Заметка у игры может остаться от теста людей — тогда поле уже открыто, кнопки «+ Заметка» нет
    const addNote = page.locator('.game-notes-add');
    if (await addNote.count()) await addNote.click();
    const note = await page.locator('#game-notes-text').boundingBox();
    expect(note.x + note.width).toBeLessThanOrEqual(width);
    // Заметка — ниже названия и обложки, а не над ними
    const title = await page.locator('.modal-title-block').boundingBox();
    const cover = await page.locator('.modal-cover-wrapper').boundingBox();
    expect(note.y).toBeGreaterThan(title.y + title.height - 1);
    expect(note.y).toBeGreaterThan(cover.y + cover.height - 1);
    // Статус на телефоне — сразу, в один ряд из четырёх под звёздами; длинное слово переносится по слогам, а не вылезает из своей части
    const columns = await page.locator('.mine-quick .status-row').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(4);
    expect(await page.locator('.mine-quick .status-row .chip').evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1))).toBe(true);
  });

  test('окно игры на весь экран, крестик закрывает', async ({ page }) => {
    await openLibrary(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await expect(page.locator('.modal-content')).toBeVisible();
    await page.locator('.modal-close').tap();
    await expect(page.locator('.modal-content')).toHaveCount(0);
  });

  test('сцена столбиком: кадр на всю ширину, текст под ним, без скриншотов; «Продолжить» и значок «Кадры», с чего продолжит — в подсказке', async ({ page }) => {
    // «Продолжить» — Starfall Inn: другие тесты запускали другие игры
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const games = await res.json();
      games.find((g) => g.id === 'Starfall_Inn').lastPlayed = Date.now();
      await route.fulfill({ response: res, json: games });
    });
    // В демо нет сейвов и моментов — подставляем момент: «Продолжить» продолжит с него; строки под кнопками нет, это — в имени кнопки
    await page.route(/\/api\/marks\/Starfall_Inn$/, (route) => route.fulfill({ json: [{ id: 'm1', kind: 'moment', label: 'Перед ужином в таверне', at: Date.now() - 3600e3 }] }));
    await openHome(page);
    const card = page.locator('.home-continue');
    await expect(card.locator('.continue-btn')).toHaveAccessibleName(/Перед ужином в таверне/);
    await expect(card.locator('.continue-resume')).toHaveCount(0);
    const box = await card.boundingBox();
    const cover = await card.locator('.continue-cover').boundingBox();
    const title = await card.locator('.continue-title').boundingBox();
    expect(Math.abs(cover.width - box.width)).toBeLessThanOrEqual(1);
    expect(cover.width / cover.height).toBeGreaterThan(1.55);
    expect(title.y).toBeGreaterThanOrEqual(cover.y + cover.height);
    await expect(card.locator('.continue-shots')).toBeHidden();
    const more = card.locator('.continue-more button');
    await expect(more).toHaveCount(1);
    for (const b of await more.all()) {
      await expect(b).toBeVisible();
      // Та же высота, что у «Продолжить» (48): значок со словом под ним, одного вида с рядом «Играть» в окне игры
      expect(Math.round((await b.boundingBox()).height)).toBe(48);
    }
    await expect(more.first()).toHaveAccessibleName('Кадры');
    // «Продолжить» с подписью (есть с чего — момент), значки справа в той же строке; всё внутри сцены и не наезжает
    const [play, first, last] = await Promise.all([card.locator('.continue-btn').boundingBox(), more.first().boundingBox(), more.last().boundingBox()]);
    await expect(card.locator('.continue-btn-text')).toHaveText('Продолжить');
    expect(first.x).toBeGreaterThanOrEqual(play.x + play.width);
    expect(Math.abs((first.y + first.height / 2) - (play.y + play.height / 2))).toBeLessThanOrEqual(2);
    expect(last.x + last.width).toBeLessThanOrEqual(box.x + box.width);
    // Ряд кнопок — во всю сцену: справа только её поле (12), а не пустая треть
    expect(box.x + box.width - (last.x + last.width)).toBeLessThanOrEqual(13);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await more.first().tap();
    await expect(page.locator('.gallery')).toBeVisible();
  });

  test('окно игры: ряд кнопок в одну строку, у значков — слова, шапка без полосы и теней', async ({ page }) => {
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await expect(page.locator('.modal-content')).toBeVisible();
    const row = page.locator('.modal-actions');
    await expect(row.locator('.act-word', { hasText: 'Кадры' })).toBeVisible();
    await expect(row.locator('.btn4-word', { hasText: 'Изменить' })).toBeVisible();
    // Одна строка, ничего не вылезает за окно
    const boxes = await row.locator('> :not(input)').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { y: Math.round(r.y), r: r.right }; }));
    expect(new Set(boxes.map((b) => b.y)).size).toBe(1);
    const win = await page.locator('.modal-content').boundingBox();
    expect(Math.max(...boxes.map((b) => b.r))).toBeLessThanOrEqual(win.x + win.width);
    // Обложка — на всю ширину окна, названием сразу под ней; полосы нет
    await expect(page.locator('.modal-strip')).toHaveCount(0);
    const cover = await page.locator('.modal-cover-wrapper').boundingBox();
    expect(cover.width).toBeGreaterThanOrEqual(win.width - 2);
    expect(await page.locator('.modal-close').evaluate((el) => getComputedStyle(el).boxShadow)).toBe('none');
  });

  test('окно игры: прокрутили — крестик на своей полосе и не лежит на «Играть»; лента вкладок затухает у края', async ({ page }) => {
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await expect(page.locator('.modal-content')).toBeVisible();
    // Вкладок не больше пяти, пустых нет: у этой игры лента помещается в экран — листать вбок нечего, затухания нет
    const tabs = page.locator('.modal-content .modal-tabs');
    expect(await tabs.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(tabs).not.toHaveAttribute('data-fade', /./);
    // Лента шире места (длинные подписи, временная вкладка «Перевод»): справа затухание, пока есть что листать, потом слева
    await tabs.evaluate((el) => { el.style.maxWidth = '160px'; });
    expect(await tabs.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await expect(tabs).toHaveAttribute('data-fade', 'right');
    expect(await tabs.evaluate((el) => getComputedStyle(el).maskImage)).toContain('linear-gradient');
    await tabs.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await expect(tabs).toHaveAttribute('data-fade', 'left');
    await tabs.evaluate((el) => { el.style.maxWidth = ''; el.scrollLeft = 0; });

    // Крестик против «Играть» на каждом шаге прокрутки: видимая часть кнопки (ниже полосы) его не задевает
    const overlaps = [];
    for (let top = 0; top <= 600; top += 30) {
      const hit = await page.evaluate((y) => {
        const header = document.querySelector('.modal-header');
        header.scrollTop = y;
        return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
          const rect = (s) => document.querySelector(s).getBoundingClientRect();
          const close = rect('.modal-close'), play = rect('#modal-play-btn'), bar = rect('.modal-actions-top');
          const scrolled = document.querySelector('.modal-actions-top').classList.contains('scrolled');
          const visibleTop = Math.max(play.top, scrolled ? bar.bottom : 0);
          const cross = close.left < play.right && close.right > play.left && close.top < play.bottom && close.bottom > visibleTop;
          resolve({ y, scrolled: header.scrollTop > 8, barOn: scrolled, cross });
        })));
      }, top);
      if (hit.scrolled !== hit.barOn || hit.cross) overlaps.push(hit);
    }
    expect(overlaps).toEqual([]);
  });

  test('галерея: кнопки панели просмотра — одна строка в экране, название альбома — шапкой листа «Ещё»', async ({ page }) => {
    await page.route(/\/api\/gallery\/Starfall_Inn$/, (route) => route.fulfill({ json: {
      state: 'ready', v: 4, screen: { w: 816, h: 624 }, counts: { cg: 1 },
      albums: [{ key: 'events/00001/hanabi-scene 1#parts', kind: 'cg', w: 816, h: 624, files: ['a1.png', 'a2.png', 'a3.png'], cover: 'a1.png' }],
    } }));
    await page.route(/\/api\/gallery\/Starfall_Inn\/(thumb|image|video)\?/, (route) => route.fulfill({ status: 404, body: '' }));
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await page.locator('.act-gallery').tap();
    await page.locator('.gallery-tile').first().tap({ timeout: 20_000 });
    const bar = page.locator('.gallery-bar');
    await expect(bar).toBeVisible();
    // Строки с названием над кнопками на телефоне нет: панель — один ряд
    await expect(page.locator('.gallery-where')).toBeHidden();
    const btns = await bar.locator('.bar-btns > button, .bar-btns > .viewer-more > button').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }));
    expect(btns.length).toBeGreaterThan(1);
    expect(btns.length).toBeLessThanOrEqual(5);
    // Одна строка, всё внутри экрана; листать вбок нечего
    expect(new Set(btns.map((b) => Math.round(b.y))).size).toBe(1);
    for (const b of btns) { expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.w).toBeLessThanOrEqual(390); }
    expect(await bar.locator('.bar-btns').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    // Альбом один — в счёте только кадры
    await expect(page.locator('.gallery-where-pos')).toHaveText('Кадр 1 из 3');
    // Название — шапкой листа «Ещё»
    await bar.getByRole('button', { name: 'Ещё' }).tap();
    await expect(page.locator('.viewer-more-title')).toHaveText('hanabi-scene 1');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('галерея: шапка на телефоне — разделы и × одной строкой, чипы под ней, кнопки значками; сетка в две колонки; пилюля сцены влезает', async ({ page }) => {
    const { mockScene } = await import('../scene.js');
    await mockScene(page, {
      albums: [
        { key: 'events/00001/Night scene', album: { sum: { l: 118, p: 3, f: 'x', w: ['Анна', 'Борис'], c: 1, b: 1, v: 1, m: 1, a: 1 } } },
        { key: 'events/00002/Night scene', album: { sum: { l: 7, p: 1 } } },
        { key: 'dialogue/00000/Talk', album: { kind: 'dialogue', files: [], cover: 'pic0.png', sum: { l: 5, p: 2, f: 'Привет, мир', w: ['Анна'] } } },
      ],
      scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'one' }] }),
    });
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await page.locator('.act-gallery').tap();
    await expect(page.locator('.gallery-source')).toHaveCount(2, { timeout: 20_000 });
    // Кнопки раздела — значками: подписи нет на экране, но есть для чтения с экрана
    // exact: в окне игры под галереей есть кнопка «Не показывать такое»
    const show = page.getByRole('button', { name: 'Показ', exact: true });
    await expect(show).toBeVisible();
    await expect(show.locator('.tool-label')).toBeHidden();
    expect((await show.boundingBox()).width).toBeLessThan(60);
    // Шапка — не больше трети экрана (844): до первой плитки
    const tile = await page.locator('.gallery-tile').first().boundingBox();
    expect(tile.y).toBeLessThan(844 / 3);
    // Сцены: две колонки, плитки целиком в экране, пилюля «▶ 118 реплик» внутри плитки
    await page.locator('.gallery-source', { hasText: 'Сцены' }).tap();
    const tiles = page.locator('.gallery-tile.scene-tile');
    await expect(tiles).toHaveCount(2);
    const boxes = [await tiles.nth(0).boundingBox(), await tiles.nth(1).boundingBox()];
    expect(boxes[0].y).toBe(boxes[1].y);
    expect(boxes[1].x + boxes[1].width).toBeLessThanOrEqual(390);
    const pill = await tiles.nth(0).locator('.gallery-count').boundingBox();
    expect(pill.x).toBeGreaterThanOrEqual(boxes[0].x);
    expect(pill.x + pill.width).toBeLessThanOrEqual(boxes[0].x + boxes[0].width);
    // Все значки плитки видны и не заходят под пилюлю
    const badges = tiles.nth(0).locator('.gallery-badge');
    const nb = await badges.count();
    expect(nb).toBeGreaterThan(1);
    for (let i = 0; i < nb; i++) await expect(badges.nth(i)).toBeVisible();
    const lastB = await badges.nth(nb - 1).boundingBox();
    expect(lastB.x + lastB.width).toBeLessThanOrEqual(pill.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await tiles.nth(0).tap();
    await expect(page.locator('.scene')).toBeVisible();
  });

  test('галерея: «Кто в сцене» на телефоне — в листе «Фильтры»: две строки имён и «Ещё N», кнопки листа на экране; выбор работает и виден', async ({ page }) => {
    const { mockScene } = await import('../scene.js');
    const names = Array.from({ length: 14 }, (_, i) => [`Персонаж ${i + 1}`, 14 - i]);
    await mockScene(page, {
      albums: ['events/00001/Night scene', 'events/00002/Other'],
      scene: () => ({ files: ['pic0.png'], steps: [{ k: 'pic', i: 0 }, { k: 'say', who: '', text: 'one' }] }),
      cast: { scenes: { names, rows: { 'events/00001/Night scene\n0': [0, 1], 'events/00002/Other\n0': [1] }, w: {} } },
    });
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).tap();
    await page.locator('.act-gallery').tap();
    await page.locator('.gallery-source', { hasText: 'Сцены' }).tap({ timeout: 20_000 });
    // В шапке ряда нет — он в листе
    await expect(page.locator('.gallery-tile.scene-tile')).toHaveCount(2);
    await expect(page.locator('.gallery-cast')).toHaveCount(0);
    const sheet = page.locator('.find-fsheet');
    await page.locator('.gallery-row .row-filters').tap();
    const row = sheet.locator('.gallery-cast');
    const shown = row.locator('.chip:not(.cast-more):visible');
    // Считаем опросом: нажатый чип утоплен на точку, пока держится :active, и сошёл бы за свою строку
    const lines = () => row.locator('.chip:visible').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().y))).size);
    // Первые по числу сцен — в двух строках, остальные за «Ещё N»: вместе с «Все» на экране столько же, сколько не ушло за «Ещё»
    const more = row.locator('.cast-more');
    await expect(more).toHaveText(/^Ещё \d+$/);
    const rest = Number((await more.innerText()).match(/\d+/)[0]);
    expect(await shown.count()).toBe(1 + 14 - rest);
    await expect.poll(lines).toBe(2);
    await expect(sheet.locator('.gallery-tools .gallery-play').first()).toBeInViewport({ ratio: 1 });
    // Скрытое имя выбирают из полного списка; свернули — оно осталось на виду, строк по-прежнему две
    await more.tap();
    await expect(shown).toHaveCount(15);
    await more.tap();
    await expect.poll(lines).toBe(2);
    await shown.filter({ hasText: 'Персонаж 1' }).first().tap();
    await expect(page.locator('.gallery-tile.scene-tile')).toHaveCount(1);
    await more.tap();
    await shown.filter({ hasText: 'Персонаж 14' }).tap();
    await more.tap();
    await expect(shown.filter({ hasText: 'Персонаж 14' })).toHaveClass(/active/);
    await expect.poll(lines).toBe(2);
    await shown.filter({ hasText: 'Персонаж 2' }).tap();
    await expect(page.locator('.gallery-tile.scene-tile')).toHaveCount(2);
    await sheet.getByRole('button', { name: 'Показать 2 сцены' }).tap();
    await expect(sheet).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('окно игры на 320, 360 и 390: «Играть» и значки в ряд; «Продолжить» и под ней ссылка «Другое место…» (цель от 44 px); шапка не уходит вбок', async ({ page }) => {
    const slot = { key: 'RPG File2', shot: false, versions: [], current: { at: 2000, summary: { map: 'Hall', playtime: 4500, leader: 'Алиса' } } };
    await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: { slots: [slot] } }));
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [] }));
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Ember & Frost' }).tap();
    await expect(page.locator('.continue-line-go')).toBeVisible();
    await expect(page.locator('.continue-line-other')).toHaveText('Другое место…');
    for (const w of [390, 360, 320]) {
      await page.setViewportSize({ width: w, height: 844 });
      const play = await page.locator('#modal-play-btn').boundingBox();
      // Значки — правее «Играть» и целиком в экране
      let prev = play.x + play.width;
      for (const sel of ['.act-gallery', '.act-edit', '.modal-more-btn']) {
        const b = await page.locator(sel).boundingBox();
        expect(b.x, `${sel} на ${w}`).toBeGreaterThanOrEqual(prev - 1);
        expect(b.x + b.width).toBeLessThanOrEqual(w);
        prev = b.x + b.width;
      }
      // Ссылка «Другое место…» — отдельной строкой под «Продолжить», целиком в экране; цель нажатия не ниже 44 px
      const [go, pick] = await Promise.all([page.locator('.continue-line-go').boundingBox(), page.locator('.continue-line-other').boundingBox()]);
      expect(Math.round(pick.height), `ссылка на ${w}`).toBeGreaterThanOrEqual(44);
      expect(pick.y).toBeGreaterThanOrEqual(go.y + go.height - 8);
      expect(pick.x + pick.width).toBeLessThanOrEqual(w);
      expect(go.x).toBeGreaterThanOrEqual(0);
      expect(await page.locator('.modal-header').evaluate((el) => el.scrollWidth <= el.clientWidth), `шапка вбок на ${w}`).toBe(true);
    }
  });

  // «Где вышли» — самая частая точка после игры. Впереди короткое «Продолжить:», а что это — первым в мелкой строке:
  // длинное «Продолжить с места, где вышли:» занимало всю строку, и места не было видно
  test('«Продолжить» с места, где вышли, на 390: место видно целиком, «С места, где вышли» — в мелкой строке', async ({ page }) => {
    const exit = { id: 'e1', kind: 'auto', why: 'exit', label: '', map: 'Портовый город', at: Date.now() - 600e3, save: true };
    await page.route(/\/api\/saves\/history\/Ember_and_Frost(\?.*)?$/, (route) => route.fulfill({ json: { slots: [] } }));
    await page.route(/\/api\/marks\/Ember_and_Frost$/, (route) => route.fulfill({ json: [exit] }));
    await openLibrary(page);
    await page.locator('.library > .game-card', { hasText: 'Ember & Frost' }).tap();
    const what = page.locator('.continue-line-what');
    await expect(what).toHaveText('Продолжить: Портовый город');
    expect(await what.evaluate((el) => el.scrollWidth <= el.clientWidth), 'место не обрезано').toBe(true);
    const sub = page.locator('.continue-line-sub .meta-part');
    await expect(sub.first()).toHaveText('С места, где вышли');
    await expect(sub.nth(1)).toBeVisible();
    // На 320 строка узкая (~140 px), но место не уходит целиком в многоточие: после слова впереди остаётся хотя бы несколько букв
    await page.setViewportSize({ width: 320, height: 844 });
    const [line, lead] = await Promise.all([what.boundingBox(), what.locator('b').boundingBox()]);
    expect(line.width - lead.width, 'место под название на 320').toBeGreaterThanOrEqual(40);
  });

  test('вторая строка названия — только в ряду, где она нужна: телефон и планшет без мыши; сведения ряда на одной линии', async ({ page }) => {
    await stubTitles(page, ['Starfall Inn', LONG, 'Ashen Crown', 'Tidecaller', LATIN, 'Seven Keys']);
    await openLibrary(page);
    for (const [width, height] of [[390, 844], [360, 740], [844, 390], [768, 1024]]) {
      await page.setViewportSize({ width, height });
      const rows = await gridRows(page);
      expect(rows[0].need, `${width}: длинное название — в две строки`).toBe(2);
      expect(rows.some((r) => r.need === 1)).toBe(true);
      for (const r of rows) {
        expect(Math.abs(r.room - r.need), `${width}: строк под название ${r.room}, нужно ${r.need}`).toBeLessThan(0.4);
        expect(new Set(r.meta).size, `${width}: сведения на одной линии`).toBe(1);
      }
    }
  });

  test('«Стена»: на обложках ничего не лежит, «Названия всегда» — одной строкой; размеров три: «Средне» здесь то же, что «Авто»', async ({ page }) => {
    await stubTitles(page, [LONG, 'Starfall Inn', LATIN]);
    await page.addInitScript(() => localStorage.setItem('rpg_libview', 'wall'));
    await openLibrary(page);
    // Какую долю обложки закрывает плашка с названием; меньше нуля — она вся за нижним краем, вместе со своей золотой чертой
    const closed = () => page.locator('.library > .game-card').evaluateAll((els) => Math.max(...els.slice(0, 9).map((el) => {
      const c = el.querySelector('.card-cover').getBoundingClientRect(), i = el.querySelector('.card-info').getBoundingClientRect();
      return (c.bottom - Math.max(c.top, i.top)) / c.height;
    })));
    await expect.poll(closed).toBeLessThan(-0.01);
    // Обложки скрыли: плитки одинаково серые, и без названия игру не найти; вернули — снова одни обложки
    const hide = () => page.keyboard.press('h');
    await hide();
    await expect(page.locator('.app-container')).toHaveClass(/covers-hidden/);
    const names = () => page.locator('.library > .game-card').evaluateAll((els) => els.slice(0, 9).filter((el) => {
      const t = el.querySelector('.card-title').getBoundingClientRect(), c = el.getBoundingClientRect();
      return t.height > 0 && t.top >= c.top && t.bottom <= c.bottom + 1;
    }).length);
    await expect.poll(names).toBe(9);
    expect(await closed(), 'и тогда одна строка').toBeLessThan(0.36);
    await hide();
    await expect.poll(closed).toBeLessThan(-0.01);
    await page.locator('.look-btn').tap();
    const row = page.locator('.look-row');
    await expect(row.locator('.g-size .look-opt')).toHaveText(['Авто', 'Мельче', 'Крупнее']);
    await row.getByRole('button', { name: 'Названия всегда', exact: true }).tap();
    await expect.poll(closed).toBeGreaterThan(0.2);
    expect(await closed(), 'одна строка').toBeLessThan(0.36);
  });

  test('крупная карточка — чёткая: «Крупнее» и «Описание» берут копию 720, сетка в две колонки — 360', async ({ page }) => {
    await openLibrary(page);
    const src = () => page.locator('.library .card-cover img').first().getAttribute('src');
    expect(await src()).toMatch(/\?w=360$/);
    const pick = async (group, name) => { await page.locator('.look-btn').tap(); await page.locator(`.look-row .${group}`).getByRole('button', { name, exact: true }).tap(); };
    await pick('g-view', 'Описание');
    await expect.poll(src).toMatch(/\?w=720$/);
    await pick('g-view', 'Стена');
    await expect.poll(src).toMatch(/\?w=360$/);
    await pick('g-view', 'Сетка');
    await pick('g-size', 'Крупнее');
    await expect.poll(src).toMatch(/\?w=720$/);
  });

  test('японское название с латиницей — в две строки, как остальные: под коротким соседом нет дыры', async ({ page }) => {
    await stubTitles(page, [{ displayTitle: '時計塔の夜想曲 ～止まった街と銀の鍵～と星の渡し守', latinTitle: 'Tokeitou no Nocturne' }, 'Starfall Inn']);
    await openLibrary(page);
    expect((await gridRows(page))[0].room).toBeLessThan(2.2);
  });
});
