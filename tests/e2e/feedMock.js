import { expect, openLibrary } from './fixtures.js';

// Подмены для тестов Ленты и «По одному» (feed-one, frame-picks — «По вкусу» в этой версии нет): ответы сервера и цветные кадры.
// В демо-библиотеке нет разобранных игр, поэтому ленту, журнал и картинки отвечаем сами
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
export const status = (page) => page.route(/\/api\/pictures\/status(\?peek=1(&tagged=1)?)?$/, (route) => route.fulfill({ json: { state: 'ready', analysis: { on: true, state: 'done' }, tagged: true, faved: false } }));

// Три игры из демо-библиотеки (id берём у сервера): в каждой несколько кадров; у первых двух метка «по вкусу», у третьей — «наугад»
export async function demoIds(page, n = 3) {
  const list = await (await page.request.get('/api/games')).json();
  return list.slice(0, n).map((g) => g.id);
}
const sizes = [[1280, 720], [800, 600], [600, 800], [1920, 1080], [1024, 768]];
export const framesOf = (id, n) => Array.from({ length: n }, (_, i) => ({ file: `${id}-p${i}.png`, w: sizes[i % sizes.length][0], h: sizes[i % sizes.length][1], key: 'loose', ...(i === 1 ? { scene: { key: 'events/1/x', n: 0, title: 'x' } } : {}) }));
// ready — вкус набран: главы по вкусу с why и метками; иначе — главы без меток и блок «3 из 12»
export const tasteFeed = (ids, { ready = true, marks = 143, remember = true } = {}) => ({
  games: ids.map((id, i) => ({
    id, total: 12 + i, frames: framesOf(id, 4 - (i % 2)),
    ...(ready ? { pick: i === 2 ? 'random' : 'taste' } : {}),
    ...(ready && i !== 2 ? { why: [0, 1, 2].map((k) => ({ game: ids[(i + 1) % ids.length], file: `${ids[(i + 1) % ids.length]}-p${k}.png`, kind: 'look' })) } : {}),
  })),
  taste: { ready, marks: ready ? marks : 3, need: 12, remember, round: { taste: ready ? 2 : 0, random: ready ? 1 : ids.length } },
});

// Подставляет ленту, картинки, избранное и журнал; возвращает то, что страница просила: feeds — адреса ленты, marks — отметки,
// favs — тела PUT /api/favorites, unfavs — адреса DELETE
export async function mockFeed(page, { ids, feed = (url) => tasteFeed(ids), plain = null } = {}) {
  const seen = { feeds: [], marks: [], favs: [], unfavs: [] };
  await status(page);
  await page.route(/\/api\/pictures\/feed(\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    seen.feeds.push(url);
    if (url.searchParams.get('taste') === '1') return route.fulfill({ json: feed(url) });
    return route.fulfill({ json: plain || { games: ids.map((id) => ({ id, total: 5, frames: framesOf(id, 3) })) } });
  });
  await page.route(/\/api\/gallery\/[^/]+\/(thumb|image)\?/, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
  await page.route(/\/api\/favorites(\?.*)?$/, (route) => {
    const req = route.request();
    if (req.method() === 'PUT') { seen.favs.push(req.postDataJSON()); return route.fulfill({ json: { success: true } }); }
    if (req.method() === 'DELETE') { seen.unfavs.push(req.url()); return route.fulfill({ json: { success: true } }); }
    return route.fulfill({ json: [] });
  });
  await page.route(/\/api\/taste\/mark$/, (route) => { seen.marks.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true } }); });
  return seen;
}

// Окно «Галерея» с лентой: вкладка шапки (с 2026-11-27, раньше — пункт меню); компьютер — щелчком, телефон — тапом
// again — страница уже открыта (после перезагрузки приложение само встаёт на «Библиотеку»): в библиотеку заново не заходим
export async function openFeed(page, { phone = false, wait = true, again = false } = {}) {
  if (again) await expect(page.locator('.library > .game-card').first()).toBeVisible();
  else await openLibrary(page);
  const tab = page.locator('.nav-tab', { hasText: 'Галерея' });
  if (phone) await tab.tap();
  else await tab.click();
  if (wait) await expect(page.locator('.feed-frame').first()).toBeVisible();
  else await expect(page.locator('.gallery.feed')).toBeVisible();
}
