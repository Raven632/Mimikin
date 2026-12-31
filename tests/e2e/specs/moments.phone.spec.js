import { test, expect, openLibrary } from '../fixtures.js';

// «Моменты» на телефоне (390×844): полки вкладками на всю ширину, два кадра в ряд; нажатие на кадр — страница «‹ Мои моменты, 1 из N»
const GAME = 'Ember_and_Frost';
const NOW = Date.now();
// «N минут назад» — сегодня в любое время суток: после полуночи дню столько ещё нет, и минуты короче, порядок тот же
const min = (n) => NOW - n * Math.min(60e3, (NOW - new Date(NOW).setHours(0, 0, 0, 0)) / 91);
const own = (id, label, map, at) => ({ id, kind: 'mark', why: '', label, map, at, thumb: true, full: false, save: true, playtime: 0 });

test('телефон: полки на всю ширину, «Мои» короче; кадр — страницей с «Играть отсюда», «Подписать», «Убрать»; цели от 44 px; «Вернуть»', async ({ page }) => {
  const games = await (await page.request.get('/api/games')).json();
  const pic = await (await page.request.get(`/${games.find((g) => (g.screens || []).length).screens[0]}`)).body();
  let marks = [own('m1', 'Свежий хлеб', 'Hall', min(5)), own('m2', 'Ворота', 'Square', min(40)), own('m3', '', 'Cellar', min(90))];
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

test('телефон: два дня по одному кадру — рядом, день из трёх кадров — с нового ряда; кадр прежней ширины', async ({ page }) => {
  const games = await (await page.request.get('/api/games')).json();
  const pic = await (await page.request.get(`/${games.find((g) => (g.screens || []).length).screens[0]}`)).body();
  const noon = (n, k = 0) => new Date(new Date(NOW).setHours(0, 0, 0, 0)).getTime() - (n - 0.5) * 86400e3 - k * 60e3;
  const marks = [own('a', 'a', 'Hall', NOW), own('b', 'b', 'Hall', noon(1)), own('c0', 'c0', 'Hall', noon(3)), own('c1', 'c1', 'Hall', noon(3, 1)), own('c2', 'c2', 'Hall', noon(3, 2)), own('d', 'd', 'Hall', noon(400)), own('e', 'e', 'Hall', noon(401))];
  await page.route(new RegExp(`/api/marks/${GAME}/[^/]+/(thumb|shot)`), (route) => route.fulfill({ body: pic, contentType: 'image/png' }));
  await page.route(new RegExp(`/api/marks/${GAME}$`), (route) => route.fulfill({ json: marks, headers: { 'X-Marks-Limit': '200' } }));
  await page.route(new RegExp(`/api/saves/history/${GAME}(\\?.*)?$`), (route) => route.fulfill({ json: { slots: [] } }));
  await openLibrary(page);
  await page.locator('.library > .game-card', { hasText: 'Ember & Frost' }).tap();
  await page.locator('.modal-tab', { hasText: 'Моменты' }).tap();
  await expect(page.locator('.shots-card')).toHaveCount(marks.length);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    const shelf = await page.locator('.shots').boundingBox();
    const cards = await page.locator('.shots-card').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: r.width }; }));
    const [a, b, c0, c1, c2, d, e] = cards;
    expect([b.y, c1.y, e.y], `${width}: пары в ряд`).toEqual([a.y, c0.y, d.y]);
    expect([c0.x, c2.x, d.x]).toEqual([a.x, a.x, a.x]);
    expect(b.x).toBeGreaterThan(a.x);
    // Два кадра в ряд с 12 px между ними, как и раньше
    for (const card of cards) expect(Math.abs(card.w - (shelf.width - 12) / 2)).toBeLessThan(0.6);
    // Дата с годом («14 ноября 2025») в узкой колонке не переносится: иначе кадры соседних дней встали бы на разной высоте
    for (const head of await page.locator('.shots-day-head').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) expect(head).toBeLessThan(32);
  }
});
