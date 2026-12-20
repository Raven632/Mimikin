import { test, expect, openLibrary, settled } from '../fixtures.js';
import { stubLibraryGenres } from './tag-groups.helpers.js';

// Верх Библиотеки на телефоне, вариант «б»: «N игр» и три значка (Фильтры, Порядок, Вид), под
// ними лента статусов. Меню — те же, что в «Найти»: список под значком (Порядок), лист снизу (Фильтры, Вид)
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

  test('«Порядок»: значение — в названии кнопки, золотая метка не по умолчанию; список открывается и закрывается Escape и нажатием мимо', async ({ page }) => {
    await openLibrary(page);
    const btn = page.locator('.lib-actions .sort-order .picker-btn');
    await expect(btn).toHaveAccessibleName('Порядок: Сначала новые');
    await expect(btn).not.toHaveClass(/set/);
    const firstGame = await cards(page).first().getAttribute('data-game');
    await btn.tap();
    const list = page.locator('.sort-order [role="listbox"]');
    await expect(list).toBeVisible();
    await settled(list);
    for (const o of await list.locator('[role="option"]').all()) expect((await o.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await btn.tap();
    await page.locator('.picker-backdrop').tap({ position: { x: 5, y: 600 } });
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
});
