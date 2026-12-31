import { test, expect, openLibrary, openFilters, openViewRow, pickLibGenre, pickLibChip, settled } from '../fixtures.js';
import { stubLibraryGenres } from './tag-groups.helpers.js';

// Верх Библиотеки на телефоне, вариант «б»: «N игр» и три значка (Фильтры, Порядок, Вид), под
// ними лента статусов. Все три меню — листом снизу
const PRICE = { allowed: true, usd: [0.003, 0.006], peak: false, owner: true, games: 16 };
const FOUND = {
  items: [
    { id: 'Ember_and_Frost', why: 'Две сестры идут через замёрзшее королевство, пошаговые бои' },
    { id: 'Sky_Knight_Chronicles', why: 'Летающие острова и рыцарь; длина не известна' },
  ],
  total: 16, sent: 16, cut: false, usd: 0.0021,
};
const cards = (page) => page.locator('.library > .game-card');

test.describe('верх Библиотеки, телефон', () => {
  test('«N игр» слева и три значка справа в одной строке, статусы лентой ниже; первая обложка не ниже 130 px от шапки', async ({ page }) => {
    await openLibrary(page);
    const total = await cards(page).count();
    // Часы в играх — после запятой, если играли («121 игра, 27 ч»): полной сводки шапки на телефоне нет
    await expect(page.locator('.lib-top-count')).toHaveText(new RegExp(`^${total} ${total === 1 ? 'игра' : total < 5 ? 'игры' : 'игр'}(, \\d+ ч)?$`));
    // Длинной сводки («7 начато, 38 ч в игре») на телефоне нет
    await expect(page.locator('.lib-mast-stats')).toBeHidden();
    const names = [/Фильтры/, /Порядок: /, /Вид библиотеки: /];
    const buttons = [page.locator('.lib-actions .filters-toggle'), page.locator('.lib-actions .sort-order .picker-btn'), page.locator('.look-btn')];
    const boxes = [];
    for (const [i, b] of buttons.entries()) {
      await expect(b).toBeVisible();
      await expect(b).toHaveAccessibleName(names[i]);
      const r = await b.boundingBox();
      expect(r.width, `ширина значка ${i}`).toBeGreaterThanOrEqual(44);
      expect(r.height, `высота значка ${i}`).toBeGreaterThanOrEqual(44);
      boxes.push(r);
    }
    expect(Math.abs(boxes[0].y - boxes[1].y) + Math.abs(boxes[1].y - boxes[2].y)).toBeLessThan(2);
    const count = await page.locator('.lib-top-count').boundingBox();
    expect(count.x + count.width, 'счёт слева от значков').toBeLessThanOrEqual(boxes[0].x);
    // Лента статусов — ниже, во всю ширину; кнопки «Вид» в её конце больше нет
    const chips = await page.locator('.status-chips').boundingBox();
    expect(chips.y).toBeGreaterThanOrEqual(boxes[0].y + boxes[0].height);
    expect(chips.width).toBeGreaterThan(390 - 40);
    await expect(page.locator('.status-chips .look-btn')).toHaveCount(0);
    const [header, cover] = await Promise.all([page.locator('header').boundingBox(), cards(page).first().locator('.card-cover').boundingBox()]);
    expect(cover.y - (header.y + header.height)).toBeLessThanOrEqual(130);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('на 360 px «N игр, M ч» помещается целиком рядом с тремя значками', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const json = (await res.json()).map((g, i) => ({ ...g, playtime: i === 0 ? 27 * 3600 : 0 }));
      return route.fulfill({ response: res, json });
    });
    await openLibrary(page);
    const count = page.locator('.lib-top-count');
    await expect(count).toHaveText(/^\d+ игр\S*, 27 ч$/);
    expect(await count.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test('«Порядок»: значение — в названии кнопки, золотая метка не по умолчанию; лист снизу, видны все восемь строк; закрывается Escape и нажатием мимо', async ({ page }) => {
    await openLibrary(page);
    const btn = page.locator('.lib-actions .sort-order .picker-btn');
    await expect(btn).toHaveAccessibleName('Порядок: Сначала новые');
    await expect(btn).not.toHaveClass(/set/);
    const firstGame = await cards(page).first().getAttribute('data-game');
    await btn.tap();
    const sheet = page.locator('.find-fsheet.picker-sheet');
    const list = page.getByRole('dialog', { name: 'Порядок' }).getByRole('listbox');
    await expect(list).toBeVisible();
    await settled(sheet);
    // Лист — у нижнего края, как «Фильтры» и «Вид»; каждая строка — 44 и видна целиком: обрезанный ровно по строке список казался законченным
    const at = await sheet.boundingBox();
    expect(Math.round(at.y + at.height)).toBe(page.viewportSize().height);
    const options = await list.locator('[role="option"]').all();
    expect(options).toHaveLength(8);
    for (const o of options) {
      const r = await o.boundingBox();
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.y + r.height).toBeLessThanOrEqual(page.viewportSize().height);
    }
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await btn.tap();
    await page.locator('.find-fscrim').tap({ position: { x: 5, y: 80 } });
    await expect(list).toHaveCount(0);
    await btn.tap();
    await list.locator('[role="option"]', { hasText: 'По алфавиту' }).first().tap();
    await expect(list).toHaveCount(0);
    await expect(btn).toHaveAccessibleName('Порядок: По алфавиту');
    await expect(btn).toHaveClass(/set/);
    // Порядок поменялся: первой стала другая игра
    await expect(cards(page).first()).not.toHaveAttribute('data-game', firstGame);
  });

  test('«Вид»: лист с видами и «Выбрать игры»; «Выбрать игры» включает выбор и на значке золотая метка; закрывается крестиком и Escape', async ({ page }) => {
    await openLibrary(page);
    const btn = page.locator('.look-btn');
    await btn.tap();
    const sheet = page.locator('.lib-vsheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('button', { name: /^(Сетка|Описание|Список|Стена)$/ })).toHaveCount(4);
    await sheet.locator('.find-fsheet-x').tap();
    await expect(sheet).toHaveCount(0);
    await btn.tap();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await btn.tap();
    await sheet.getByRole('button', { name: 'Выбрать игры' }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.library')).toHaveClass(/picking/);
    await expect(btn).toHaveClass(/set/);
    await expect(page.locator('.select-bar')).toBeVisible();
  });

  test('«Фильтры»: число выбранного — на значке; лист тот же, что был', async ({ page }) => {
    await stubLibraryGenres(page);
    await openLibrary(page);
    const btn = page.locator('.lib-actions .filters-toggle');
    await expect(btn.locator('.filters-count')).toHaveCount(0);
    await btn.tap();
    const sheet = page.locator('.find-fsheet');
    await expect(sheet).toBeVisible();
    if (!(await sheet.locator('.tag-row').count())) await sheet.locator('.tgrp-head').first().tap();
    await sheet.locator('.tag-row-main').first().tap();
    await sheet.locator('.find-fshow').tap();
    await expect(sheet).toHaveCount(0);
    await expect(btn.locator('.filters-count')).toHaveText('1');
    await expect(btn).toHaveAccessibleName(/Фильтры/);
    const [b, n] = await Promise.all([btn.boundingBox(), btn.locator('.filters-count').boundingBox()]);
    expect(n.x + n.width).toBeLessThanOrEqual(b.x + b.width + 1);
  });

  test('искать по смыслу на телефоне: строка с ценой влезает, нажатие ищет, итог и «Сбросить»', async ({ page }) => {
    await page.route(/\/api\/library-search(\?lang=ru)?$/, (route) => (route.request().method() === 'POST' ? route.fulfill({ json: FOUND }) : route.fulfill({ json: PRICE })));
    await openLibrary(page);
    await page.locator('.header-find-btn').tap();
    const input = page.locator('.header-search input');
    await input.fill('frost');
    await expect(cards(page)).toHaveCount(1);
    const line = page.locator('.words-line');
    await expect(line.locator('.words-text')).toContainText('Найдено 1 из');
    const go = line.locator('.words-go');
    await expect(go.locator('.words-go-cost')).toHaveText('≈ 0,3 ¢');
    expect((await go.boundingBox()).height).toBeGreaterThanOrEqual(44);
    const box = await line.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await go.tap();
    await expect(cards(page)).toHaveCount(2);
    await expect(line.locator('.words-text')).toContainText('По смыслу: 2 из');
    await expect(line.locator('.words-text')).toContainText('Списано ≈ 0,2 ¢');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await line.getByRole('button', { name: 'Сбросить' }).tap();
    await expect(cards(page)).toHaveCount(1);
  });

  // Игр больше экрана: ряд прячется и страница листается, как в большой библиотеке
  const many = (page, change = () => ({})) => page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const real = await res.json();
    return route.fulfill({ response: res, json: Array.from({ length: 48 }, (_, i) => ({ ...real[i % real.length], ...(i < real.length ? {} : { id: `${real[i % real.length].id}_${i}` }), shelf: null, ...change(i) })) });
  });

  test('выбранный статус — в конце ленты: чип целиком на экране, как только Библиотека открылась; нажатый виден и так — лента не едет', async ({ page }) => {
    await many(page, (i) => ({ status: ['playing', 'done', 'dropped', 'wish'][i] || '' }));
    await page.addInitScript(() => localStorage.setItem('rpg_status', 'wish'));
    await openLibrary(page);
    const chips = page.locator('.status-chips');
    const active = chips.locator('.chip.active');
    await expect(active).toContainText('В планах');
    const inside = () => active.evaluate((el) => { const [a, b] = [el.getBoundingClientRect(), el.parentElement.getBoundingClientRect()]; return a.left >= b.left - 1 && a.right <= b.right + 1; });
    await expect.poll(inside).toBe(true);
    const was = await chips.evaluate((el) => el.scrollLeft);
    expect(was).toBeGreaterThan(0);
    // Соседний чип виден целиком: нажали — лента на месте
    const near = chips.locator('.chip').nth(-2);
    await near.tap();
    await expect(near).toHaveClass(/active/);
    expect(await inside()).toBe(true);
    expect(await chips.evaluate((el) => el.scrollLeft)).toBe(was);
  });

  test('пока печатают, ряд над играми уступает место найденному; касание карточки открывает её, а не соседнюю; выбран статус — ряд стоит', async ({ page }) => {
    await many(page);
    await openLibrary(page);
    const row = page.locator('.lib-top');
    await page.locator('.header-find-btn').tap();
    const input = page.locator('.header-search input');
    await expect(row, 'поле открыли, ещё не печатают').toBeVisible();
    await input.pressSequentially('s');
    await expect(row).toBeHidden();
    const third = cards(page).nth(2);
    const title = await third.locator('.card-title').textContent();
    await third.locator('.card-title').tap();
    await expect(page.locator('#modal-title')).toHaveText(title);
    await page.locator('.modal-close').first().tap();
    await expect(page.locator('#modal-title')).toHaveCount(0);
    await expect(row).toBeVisible();
    await page.locator('.status-chips .chip', { hasText: 'Не начато' }).tap();
    await input.tap();
    await input.pressSequentially('t');
    await expect(input).toBeFocused();
    await expect(row, 'по ряду видно, что прячет остальное').toBeVisible();
  });

  test('второе нажатие открытого раздела — наверх', async ({ page }) => {
    await many(page);
    await openLibrary(page);
    await page.evaluate(() => scrollTo(0, 1500));
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(1000);
    await page.locator('.nav-tab', { hasText: 'Библиотека' }).tap();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  });
});

// Телефон лёжа: по высоте всего 390, и шапка с прилипшим рядом занимала треть экрана всегда
test.describe('верх Библиотеки, телефон лёжа', () => {
  test.use({ viewport: { width: 844, height: 390 } });
  const manyGames = (page) => page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const list = await res.json();
    return route.fulfill({ response: res, json: [0, 1, 2].flatMap((k) => list.map((g) => ({ ...g, id: k ? `${g.id}-${k}` : g.id }))) });
  });

  test('шапки «Библиотека» не видно, заголовок остался читалке; ряд кнопок уходит вниз и возвращается вверх; под шапкой текст не просвечивает', async ({ page }) => {
    await manyGames(page);
    await openLibrary(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Библиотека' })).toHaveCount(1);
    expect((await page.locator('.lib-mast h1').boundingBox()).width).toBeLessThanOrEqual(1);
    const [header, cover] = await Promise.all([page.locator('header').boundingBox(), cards(page).first().locator('.card-cover').boundingBox()]);
    expect(cover.y - (header.y + header.height)).toBeLessThanOrEqual(75);
    // Карточка — как стоя, в две колонки: четыре в ряд, а не три крупных
    expect(await cards(page).evaluateAll((all) => all.filter((e) => Math.abs(e.getBoundingClientRect().y - all[0].getBoundingClientRect().y) < 2).length)).toBe(4);
    // Сплошной фон: полупрозрачная шапка пропускала названия игр
    expect(await page.locator('header').evaluate((el) => getComputedStyle(el).backgroundColor)).toMatch(/^rgb\(/);
    const row = page.locator('.lib-top');
    const roll = async (dy, n) => { for (let i = 0; i < n; i++) { await page.evaluate((y) => window.scrollBy(0, y), dy); await page.waitForTimeout(40); } };
    await roll(120, 5);
    await expect(row).toHaveAttribute('data-away', '1');
    await expect(row).toBeHidden();
    await roll(-30, 3);
    await expect(row).not.toHaveAttribute('data-away', '1');
    await expect(row).toBeVisible();
    // Больше полэкрана за раз — страница двинулась сама (сменили вид, вернулись на своё место), а не палец: ряд стоит
    await page.evaluate(() => window.scrollBy(0, innerHeight * 0.6));
    await page.waitForTimeout(100);
    await expect(row).not.toHaveAttribute('data-away', '1');
  });

  test('«Фильтры», «Порядок» и «Вид» — листом снизу; в «Порядке» видны все восемь строк, в «Виде» достижимы «Выбрать игры»', async ({ page }) => {
    await openLibrary(page);
    const bottom = async (sheet) => { await settled(sheet); const r = await sheet.boundingBox(); expect(Math.round(r.y + r.height)).toBe(390); return r; };
    await openFilters(page);
    await bottom(page.locator('.find-fsheet.steady'));
    await page.keyboard.press('Escape');
    await expect(page.locator('.find-fsheet')).toHaveCount(0);
    await page.locator('.lib-actions .sort-order .picker-btn').tap();
    await bottom(page.locator('.picker-sheet'));
    const options = await page.locator('.picker-sheet [role="option"]').all();
    expect(options).toHaveLength(8);
    for (const o of options) { const r = await o.boundingBox(); expect(r.height).toBeGreaterThanOrEqual(44); expect(r.y + r.height).toBeLessThanOrEqual(390); }
    await page.keyboard.press('Escape');
    await expect(page.locator('.find-fsheet')).toHaveCount(0);
    await openViewRow(page);
    const view = await bottom(page.locator('.lib-vsheet'));
    const pick = page.locator('.lib-vsheet').getByRole('button', { name: 'Выбрать игры' });
    await pick.scrollIntoViewIfNeeded();
    const r = await pick.boundingBox();
    expect(r.y).toBeGreaterThanOrEqual(view.y);
    expect(r.y + r.height).toBeLessThanOrEqual(390);
    // Все четыре вида — в одну строку: столбиком они занимали весь лист
    expect(new Set(await page.locator('.lib-vsheet .g-view .look-opt').evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().y)))).size).toBe(1);
    await pick.tap();
    // Панель выбора — одной строкой и мимо выреза: в две она занимала треть экрана, а «Готово» уходило под него
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 21, left: 59, right: 59 } });
    const bar = page.locator('.select-bar');
    await expect.poll(async () => (await bar.locator('.select-exit').boundingBox()).x + (await bar.locator('.select-exit').boundingBox()).width).toBeLessThanOrEqual(844 - 59);
    expect((await bar.locator('.select-count').boundingBox()).x).toBeGreaterThanOrEqual(59);
    expect((await bar.boundingBox()).height).toBeLessThan(100);
  });

  test('вырез iPhone по бокам: знак, чип «Все», обложки и буквы не заходят под него; стоя поля прежние', async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 21, left: 59, right: 59 } });
    await page.addInitScript(() => { localStorage.setItem('rpg_sort', 'name'); });
    await manyGames(page);
    await openLibrary(page);
    await expect(page.locator('.lib-letters')).toBeVisible();
    const box = await page.evaluate(() => {
      const r = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect());
      const left = Math.min(...['.brand', '.status-chips .chip', '.library > .game-card'].flatMap((s) => r(s).map((x) => x.left)));
      return { left, right: Math.max(...['.library > .game-card', '.lib-ctl'].flatMap((s) => r(s).map((x) => x.right))), letters: r('.lib-letters')[0].right, wide: document.documentElement.scrollWidth };
    });
    expect(box.left).toBeGreaterThanOrEqual(59);
    expect(box.right).toBeLessThanOrEqual(844 - 59);
    expect(box.letters).toBeLessThanOrEqual(844 - 40);
    expect(box.wide).toBeLessThanOrEqual(844);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34, left: 0, right: 0 } });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => cards(page).first().evaluate((el) => Math.round(el.getBoundingClientRect().left))).toBe(16);
  });
});

test('два фильтра на телефоне — одной строкой вместе со «Сбросить»; «Сбросить» снимает оба', async ({ page }) => {
  await openLibrary(page);
  const total = await cards(page).count();
  await pickLibGenre(page, 'fantasy');
  await pickLibChip(page, 'Английский');
  const row = page.locator('.lib-chips');
  await expect(row.locator('.all-chip')).toHaveCount(2);
  const reset = row.getByRole('button', { name: 'Сбросить', exact: true });
  const [r, b] = await Promise.all([row.boundingBox(), reset.boundingBox()]);
  expect(r.height).toBeLessThanOrEqual(52);
  expect(b.x + b.width).toBeLessThanOrEqual(390);
  await reset.tap();
  await expect(row).toHaveCount(0);
  await expect(cards(page)).toHaveCount(total);
});

test.describe('планшет, палец', () => {
  test.use({ viewport: { width: 820, height: 1180 } });
  test('«Порядок» — окошком: восемь строк по 44, видны все; открыли из середины и закрыли — страница на месте', async ({ page }) => {
    await openLibrary(page);
    await page.addStyleTag({ content: '.library { min-height: 4000px; }' });
    await page.evaluate(() => window.scrollTo({ top: 900, behavior: 'instant' }));
    await expect(page.locator('.lib-top')).toHaveAttribute('data-stuck', '1');
    const y = () => page.evaluate(() => window.scrollY);
    // Точкой экрана: locator.tap сам подкручивает страницу к липкой кнопке
    const btn = await page.locator('.sort-order .picker-btn').boundingBox();
    await page.touchscreen.tap(btn.x + btn.width / 2, btn.y + btn.height / 2);
    const list = page.locator('.sort-order .picker-pop [role="listbox"]');
    await expect(list).toBeVisible();
    await settled(list);
    expect(await y()).toBe(900);
    const seen = await list.evaluate((el) => { const box = el.getBoundingClientRect(); return [...el.children].map((o) => o.getBoundingClientRect()).filter((r) => r.height >= 44 && r.bottom <= box.bottom + 1).length; });
    expect(seen).toBe(8);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    expect(await y()).toBe(900);
  });
});
