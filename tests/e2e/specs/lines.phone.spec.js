import { test, expect, openLibrary, apiGames, pageSearch, galleryTab } from '../fixtures.js';

// Телефон: полка «В репликах» под поиском — одна строка, листается вбок, не больше двух плиток от игры
test('телефон: полка «В репликах» листается вбок, от игры — не больше двух плиток', async ({ page }) => {
  const ids = (await apiGames(page)).map((g) => g.id).slice(0, 4);
  const scenes = ids.flatMap((game) => [0, 1, 2].map((i) => ({ game, key: `events/0000${i}/S`, n: 0, kind: 'cg', title: `Сцена ${i}`, cover: 'pic0.png',
    lines: [{ stop: i, lang: 'orig', who: 'Алиса', text: `Мой муж, раз ${i}`, hl: [[4, 7]], pic: '' }], more: 0 })));
  await page.route(/\/api\/lines\/search\?/, (route) => route.fulfill({ json: { total: scenes.length, games: ids.map((id) => ({ id, lines: 3, scenes: 3 })), indexed: 4, library: 4, building: null, scenes } }));
  await page.route(/\/api\/gallery\/[^/]+\/thumb\?/, (route) => route.fulfill({ status: 404, body: '' }));
  await openLibrary(page);
  await (await pageSearch(page)).fill('муж');
  const row = page.locator('.line-shelf .shelf-row');
  await expect(row.locator('.line-tile')).toHaveCount(8);
  await expect(row.locator('.line-who').first()).toHaveText('Алиса');
  const { scroll, client } = await row.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(scroll).toBeGreaterThan(client);
  await row.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});

// Телефон: «Сцены» — над сеткой один ряд («Фильтры» и кнопки раздела), чипы и «Без спойлеров» — в листе снизу, как «Фильтры» в «Найти»
test('телефон: «Сцены» — кнопка «Фильтры» и лист снизу; отбор уходит в запрос, «Показать N» и Escape закрывают', async ({ page }) => {
  const asked = [];
  const row = (i) => ({ key: `events/0000${i}/S`, kind: 'cg', n: 0, title: `Сцена ${i + 1}`, sum: { l: 3 }, cover: 'pic0.png' });
  await page.route(/\/api\/scenes(\?|$)/, (route) => {
    const p = new URL(route.request().url()).searchParams;
    asked.push(p);
    return route.fulfill({ json: { total: p.get('voice') ? 4 : 9, closed: 2, counts: { all: 11, scenes: 9, dialogue: 2 }, games: [{ id: 'Starfall_Inn', count: 4, rows: [0, 1, 2, 3].map(row) }] } });
  });
  await page.route(/\/api\/gallery\/[^/]+\/thumb\?/, (route) => route.fulfill({ status: 404, body: '' }));
  await openLibrary(page);
  await galleryTab(page, 'Сцены');
  const win = page.locator('.line-search');
  const bar = win.locator('.lib-scenes-bar');
  // Чипов над сеткой нет: «Фильтры» не меньше 44 px, первая плитка выше, чем было бы с чипами и двумя строками
  await expect(bar.locator('.chip')).toHaveCount(0);
  for (const note of await win.locator('.pics-covered').all()) await expect(note).toBeHidden();
  const filters = bar.locator('.lib-scenes-filters');
  expect((await filters.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
  await expect(win.locator('.scene-tile').first()).toBeVisible();
  const tileTop = await win.locator('.scene-tile').first().evaluate((el) => el.getBoundingClientRect().top);
  expect(tileTop).toBeLessThan(320);
  await filters.tap();
  const sheet = page.locator('.find-fsheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.chip')).toHaveText([/Сцены\s*9/, /Диалоги\s*2/, 'С голосом', 'С анимацией']);
  await expect(sheet.locator('.find-fshow')).toHaveText('Показать 9 сцен');
  await sheet.locator('.chip', { hasText: 'С голосом' }).tap();
  await expect.poll(() => asked.at(-1).get('voice')).toBe('1');
  await expect(sheet.locator('.find-fshow')).toHaveText('Показать 4 сцены');
  await expect(filters.locator('.filters-count')).toHaveText('1');
  await sheet.locator('.find-fshow').tap();
  await expect(sheet).toHaveCount(0);
  await filters.tap();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
