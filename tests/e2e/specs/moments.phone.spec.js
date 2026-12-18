import { test, expect, openLibrary } from '../fixtures.js';

// «Моменты» на телефоне (390×844): полки вкладками на всю ширину, два кадра в ряд; нажатие на кадр — страница «‹ Мои моменты, 1 из N»
const GAME = 'Ember_and_Frost';
const NOW = Date.now();
const own = (id, label, map, at) => ({ id, kind: 'mark', why: '', label, map, at, thumb: true, full: false, save: true, playtime: 0 });

test('телефон: полки на всю ширину, «Мои» короче; кадр — страницей с «Играть отсюда», «Подписать», «Убрать»; цели от 44 px; «Вернуть»', async ({ page }) => {
  const games = await (await page.request.get('/api/games')).json();
  const pic = await (await page.request.get(`/${games.find((g) => (g.screens || []).length).screens[0]}`)).body();
  let marks = [own('m1', 'Свежий хлеб', 'Hall', NOW - 5 * 60e3), own('m2', 'Ворота', 'Square', NOW - 40 * 60e3), own('m3', '', 'Cellar', NOW - 90 * 60e3)];
  await page.route(new RegExp(`/api/marks/${GAME}/[^/]+/(thumb|shot)`), (route) => route.fulfill({ body: pic, contentType: 'image/png' }));
  await page.route(new RegExp(`/api/marks/${GAME}$`), (route) => route.fulfill({ json: marks, headers: { 'X-Marks-Limit': '200' } }));
  await page.route(new RegExp(`/api/marks/${GAME}/remove$`), (route) => { marks = marks.filter((m) => !route.request().postDataJSON().ids.includes(m.id)); return route.fulfill({ json: { removed: route.request().postDataJSON().ids } }); });
  await page.route(new RegExp(`/api/saves/history/${GAME}(\\?.*)?$`), (route) => route.fulfill({ json: { slots: [] } }));
  await openLibrary(page);
  await page.locator('.library > .game-card', { hasText: 'Ember & Frost' }).tap();
  await page.locator('.modal-tab', { hasText: 'Моменты' }).tap();
  const tabs = page.locator('.shots-seg [role="tab"]');
  await expect(tabs.first()).toContainText('Мои');
  await expect(tabs.first().locator('.sw-mine.sw-full')).toBeHidden();
  await expect(tabs.first().locator('.sw-mine.sw-short')).toBeVisible();
  for (const tab of await tabs.all()) expect((await tab.boundingBox()).height).toBeGreaterThanOrEqual(44);
  // Кнопка «Выбрать» — цель от 44 px; подсказка — про кнопку «Момент», а не клавишу P
  expect((await page.locator('.shots-select').boundingBox()).height).toBeGreaterThanOrEqual(44);
  await expect(page.locator('.shots-note').first()).toContainText('кнопка «Момент»');
  // Два кадра в ряд
  const xs = await page.locator('.shots-card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().x)));
  expect(xs[0]).toBeLessThan(xs[1]);
  expect(xs[2]).toBe(xs[0]);
  // Нажатие на кадр — страница кадра
  await page.locator('.shots-card').first().tap();
  const view = page.locator('.shots-view');
  await expect(view.locator('.shots-view-back')).toContainText('Мои моменты');
  await expect(view.locator('.shots-view-pos')).toHaveText('1 из 3');
  await expect(view.locator('.shots-view-cap b')).toHaveText('Свежий хлеб');
  for (const sel of ['.shots-view-play', '.shots-view-actions .meta-status-btn >> nth=0', '.shots-view-actions .meta-status-btn >> nth=1', '.shots-view-top .shots-act-sq >> nth=0']) {
    const b = await view.locator(sel).boundingBox();
    expect(b.height, sel).toBeGreaterThanOrEqual(44);
    expect(b.width, sel).toBeGreaterThanOrEqual(44);
  }
  await expect(view.locator('.shots-view-play')).toHaveText('Играть отсюда');
  // Действия — под подписью в границах экрана, а не второй колонкой за краем (flex-wrap у колонки)
  const play = await view.locator('.shots-view-play').boundingBox();
  expect(play.x).toBeGreaterThanOrEqual(0);
  expect(play.x + play.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  // «Убрать» с кадра: подтверждение, страница закрывается, в строке инструментов «Вернуть»
  await view.getByRole('button', { name: 'Убрать' }).tap();
  await page.locator('.confirm-ok').tap();
  await expect(view).toHaveCount(0);
  await expect(page.locator('.shots-undo .save-btn')).toHaveText('Вернуть');
  expect((await page.locator('.shots-undo .save-btn').boundingBox()).height).toBeGreaterThanOrEqual(40);
});
