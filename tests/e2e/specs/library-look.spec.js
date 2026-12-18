import { test, expect, openHome, openLibrary, openViewRow, imagesLoaded } from '../fixtures.js';

// Вид библиотеки: шапка, четыре вида, размер. Главное условие владельца: первый ряд виден целиком, крутить ради него не нужно
const firstFits = async (page) => {
  const { bottom, height } = await page.evaluate(() => ({ bottom: document.querySelector('.library .game-card').getBoundingClientRect().bottom, height: innerHeight }));
  expect(bottom).toBeLessThanOrEqual(height);
};

test('библиотека: первый ряд виден целиком и в низком окне, и в обычном', async ({ page }) => {
  await openLibrary(page);
  for (const [width, height] of [[1000, 533], [1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    // Пересчёт идёт по изменению окна: ждём, пока сетка догонит
    await expect.poll(async () => page.evaluate(() => document.querySelector('.library .game-card').getBoundingClientRect().bottom <= innerHeight)).toBe(true);
    await firstFits(page);
  }
});

test('библиотека: вид переключается и запоминается, карточка открывает игру в любом виде', async ({ page }) => {
  await openLibrary(page);
  const library = page.locator('.library');
  const view = page.locator('.g-view');
  await expect(library).toHaveClass(/look-grid/);
  for (const [name, cls] of [['Описание', /look-feat/], ['Список', /look-list/], ['Стена', /look-wall/]]) {
    await openViewRow(page);
    await view.getByRole('button', { name, exact: true }).click();
    await expect(library).toHaveClass(cls);
    // Выбор вида закрывает окошко, а значок «Вид» называет текущий вид в aria-label
    await expect(page.locator('.look-row')).toHaveCount(0);
    await expect(page.locator('.look-btn[aria-expanded]')).toHaveAttribute('aria-label', new RegExp(`: ${name}$`));
    await openViewRow(page);
    await expect(view.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(library.locator('.game-card').first()).toBeVisible();
  }
  await page.reload();
  await page.locator('.nav-tab', { hasText: 'Библиотека' }).click();
  await expect(page.locator('.library')).toHaveClass(/look-wall/);
  // Окошко каждый раз закрыто, а сам вид помнится
  await expect(page.locator('.look-row')).toHaveCount(0);
  // Мимо «Играть» в середине плитки: у стены карточка — только обложка
  await page.locator('.library .game-card').first().click({ position: { x: 12, y: 12 } });
  await expect(page.locator('#modal-title')).toBeVisible();
});

test('библиотека: «Вид» открывает окошко под значком поверх игр, Escape и нажатие мимо закрывают, фокус возвращается на значок', async ({ page }) => {
  await openLibrary(page);
  const btn = page.locator('.look-btn[aria-expanded]');
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.look-row')).toHaveCount(0);
  // Отдельных кнопок «Вид» и «Выбрать» в ряду нет — одна кнопка-значок
  await expect(page.locator('.look-seg, .look-select')).toHaveCount(0);
  const top = () => page.locator('.library .game-card').first().evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  await btn.click();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  const pop = page.locator('.find-fpop.lib-vpop');
  await expect(pop).toBeVisible();
  await expect(pop).toHaveAttribute('role', 'dialog');
  // Окошко — поверх игр, а не в потоке: сетка не сдвинулась; правый край — по правому краю значка, в экране
  expect(await top()).toBe(before);
  const [p, b] = await Promise.all([pop.boundingBox(), btn.boundingBox()]);
  expect(Math.abs(p.x + p.width - (b.x + b.width))).toBeLessThanOrEqual(1);
  expect(p.x + p.width).toBeLessThanOrEqual(1440);
  expect(p.y).toBeGreaterThanOrEqual(b.y + b.height);
  // Выбор размера не закрывает окошко; Escape — закрывает, и фокус на значке
  const row = page.locator('.look-row');
  await row.getByRole('button', { name: 'Крупнее', exact: true }).click();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Крупнее', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(row).toHaveCount(0);
  await expect(btn).toBeFocused();
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  // Нажатие мимо закрывает, и игра под курсором не открывается
  await btn.click();
  await expect(row).toBeVisible();
  await page.mouse.click(700, 600);
  await expect(row).toHaveCount(0);
  await expect(page.locator('#modal-title')).toHaveCount(0);
  // Escape в поиске окошко не трогает: оно закрыто
  await page.locator('.search-box input').fill('abc');
  await page.keyboard.press('Escape');
  await expect(row).toHaveCount(0);
});

test('библиотека: размер меняет плитки, в списке и «Описание» его нет; стена даёт «Названия всегда»', async ({ page }) => {
  await openLibrary(page);
  await openViewRow(page);
  const width = () => page.locator('.library .card-cover').first().evaluate((el) => el.getBoundingClientRect().width);
  const row = page.locator('.look-row');
  // Размер и «Названия всегда» — только там, где они что-то делают: в окошке нет групп, которые ничего не меняют
  await expect(row.locator('.g-wall')).toHaveCount(0);
  await row.getByRole('button', { name: 'Мельче', exact: true }).click();
  const small = await width();
  await row.getByRole('button', { name: 'Крупнее', exact: true }).click();
  await expect.poll(width).toBeGreaterThan(small);
  // Выбор вида закрывает окошко: перед каждой проверкой открываем его снова
  await row.getByRole('button', { name: 'Список', exact: true }).click();
  await openViewRow(page);
  await expect(row.locator('.g-size')).toHaveCount(0);
  await row.getByRole('button', { name: 'Описание', exact: true }).click();
  await openViewRow(page);
  await expect(row.locator('.g-size')).toHaveCount(0);
  await row.getByRole('button', { name: 'Стена', exact: true }).click();
  await openViewRow(page);
  await expect(row.locator('.g-size')).toBeVisible();
  const titles = row.getByRole('button', { name: 'Названия всегда', exact: true });
  await expect(page.locator('.library')).not.toHaveClass(/wall-titles/);
  await titles.click();
  await expect(titles).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.library')).toHaveClass(/wall-titles/);
  await expect(row).toBeVisible();
});

test('библиотека: «Подборка» только при подборках, группировка выбирается в ряду', async ({ page }) => {
  await openLibrary(page);
  await openViewRow(page);
  const group = page.locator('.g-group');
  // В демо-библиотеке подборок нет
  await expect(group.locator('.look-opt')).toHaveText(['Нет', 'Статус', 'Дата']);
  await group.getByRole('button', { name: 'Статус', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Статус', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.library > .lib-group').first()).toBeVisible();
  await group.getByRole('button', { name: 'Нет', exact: true }).click();
  await expect(page.locator('.library > .lib-group')).toHaveCount(0);
});

// Окошко «Вид» при каждом языке и ширине: подписи не переносятся и не налезают друг на друга, окошко не выходит за экран
for (const [lang, width] of [['ru', 1440], ['en', 1440], ['de', 1440], ['ru', 1280], ['en', 1280], ['de', 1280], ['ru', 1100], ['en', 1100], ['de', 1100], ['ru', 800], ['de', 800]]) {
  test(`библиотека: ряд «Вид» не переносит подписи на ${width} (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((code) => localStorage.setItem('rpg_lang', code), lang);
    // Самый длинный набор: стена с названиями и подборки
    await page.addInitScript(() => localStorage.setItem('rpg_libview', 'wall'));
    await page.route(/\/api\/games(\?.*)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const json = (await res.json()).map((g, i) => ({ ...g, lists: i < 2 ? ['One'] : [] }));
      return route.fulfill({ response: res, json });
    });
    // Название вкладки зависит от языка: библиотека — вторая
    await openHome(page);
    await page.locator('.nav-tab').nth(1).click();
    await expect(page.locator('.library > .game-card').first()).toBeVisible();
    await openViewRow(page);
    await expect(page.locator('.g-wall')).toBeVisible();
    await expect(page.locator('.g-group .look-opt')).toHaveCount(4);
    const bad = await page.evaluate(() => [...document.querySelectorAll('.look-row .look-opt')].filter((el) => {
      const r = el.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(el);
      const t = text.getBoundingClientRect();
      // Один ряд (высота не выросла) и текст внутри кнопки целиком
      return r.height > 48 || el.scrollWidth > el.clientWidth + 1 || t.right > r.right + 0.5 || t.left < r.left - 0.5;
    }).map((el) => el.textContent));
    expect(bad).toEqual([]);
    // Группы стоят столбцом (вид, размер, стена, группировка), окошко — внутри экрана
    const tops = await page.evaluate(() => [...document.querySelectorAll('.look-row .look-grp:not(.g-select)')].map((el) => el.getBoundingClientRect().top));
    expect(new Set(tops.map(Math.round)).size).toBe(4);
    expect((await page.locator('.lib-vpop').boundingBox()).x + (await page.locator('.lib-vpop').boundingBox()).width).toBeLessThanOrEqual(width);
  });
}

test('библиотека: первый ряд виден целиком, когда окошко «Вид» открыто', async ({ page }) => {
  await openLibrary(page);
  await openViewRow(page);
  await expect.poll(async () => page.evaluate(() => document.querySelector('.library .game-card').getBoundingClientRect().bottom <= innerHeight)).toBe(true);
});

test('библиотека: картинка шапки справа, только в шапке и не меняется при наведении; «Скрыть обложки» её убирает', async ({ page }) => {
  await openLibrary(page);
  await imagesLoaded(page);
  await expect(page.locator('.lib-mast-art')).toBeVisible();
  const before = await page.locator('.lib-mast-art img.on').getAttribute('src');
  // Справа, не на всю ширину, и не уходит под ряд «Фильтры / Порядок» над играми (поиск на компьютере — в шапке, с 2026-11-27)
  const [mast, art, zone] = await Promise.all(['.lib-mast', '.lib-mast-art', '.library-bar:visible'].map((sel) => page.locator(sel).first().boundingBox()));
  expect(art.x).toBeGreaterThan(mast.x + 100);
  expect(Math.abs(art.x + art.width - (mast.x + mast.width))).toBeLessThanOrEqual(1);
  expect(art.y + art.height).toBeLessThanOrEqual(zone.y + 1);
  await page.locator('.library .game-card').filter({ hasNotText: 'Starfall Inn' }).first().hover();
  await page.waitForTimeout(500);
  expect(await page.locator('.lib-mast-art img.on').getAttribute('src')).toBe(before);
  await page.locator('.cover-toggle').click();
  await expect(page.locator('.lib-mast-art')).toHaveCount(0);
  await page.locator('.cover-toggle').click();
});
