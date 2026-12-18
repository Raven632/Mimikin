// Ответы для «Друзей в этой игре» подставляем: настоящему серверу нужны вторые люди с сыгранной игрой и общим согласием — это проверяют
// серверные тесты (api/http.test.js). Страница получает те же формы ответов, что у /api/journal/<игра>/friends и /choices/friends
export const G = 'Ember_and_Frost';
const HOUR = 3_600_000;
export const FRIENDS = [
  { name: 'Анна', minutes: 720, endings: { found: 2, total: 5 }, scenes: { found: 14, total: 30 }, rating: 5, status: 'done' },
  { name: 'Ваня', minutes: 40, scenes: { found: 3, total: 30 }, rating: 0, status: '' },
];
const CHOICES = [{
  key: 'm3e5p0:4', label: 'Помочь ей?', map: 'The Forest', asked: 2, point: 'p1', pointRun: 1, partial: false,
  options: [{ text: 'Да', picked: 1, runs: [1] }, { text: 'Нет', picked: 1, runs: [2], now: true }, { text: 'Уйти', picked: 0, runs: [] }],
}];
// У «Секретной» карты в ответе есть название места: в блок друзей оно не должно попасть ни в каком виде
export const SECRET_MAP = 'Тайная пещера';

// state: { shared, share, offer, friends, picks }. Возвращает то, что страница спрашивала и отправляла
export async function mockFriends(page, state) {
  const log = { friends: 0, picks: 0, put: [] };
  await page.route('**/api/me', async (route) => {
    const res = await route.fetch();
    const me = await res.json();
    return route.fulfill({ response: res, json: { ...me, shared: state.shared !== false, others: { name: '', fallback: '', share: state.share ?? 'on', visible: true, hidden: [] } } });
  });
  await page.route(/\/api\/account\/others$/, (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const body = route.request().postDataJSON();
    log.put.push(body);
    if (body.share !== undefined) state.share = body.share ? 'on' : 'off';
    return route.fulfill({ json: { others: { name: '', fallback: '', share: state.share, visible: true, hidden: [] } } });
  });
  await page.route(new RegExp(`/api/journal/${G}/friends$`), (route) => {
    log.friends += 1;
    const on = state.share === 'on';
    return route.fulfill({ json: { me: { share: state.share ?? '' }, offer: state.offer ?? false, friends: on ? (state.friends ?? FRIENDS) : [] } });
  });
  await page.route(new RegExp(`/api/journal/${G}/choices/friends$`), (route) => {
    log.picks += 1;
    return route.fulfill({ json: state.picks ?? { people: [], picks: {} } });
  });
  // Прохождение игрока: без него у игры нет «Моментов» и вкладки «Выборы» (hasPath)
  const T0 = Date.now() - 20 * HOUR;
  await page.route(new RegExp(`/api/marks/${G}$`), (route) => route.fulfill({ json: [{ id: 'm1', kind: 'own', label: 'Перед боссом', map: SECRET_MAP, at: T0, thumb: false, run: 1 }] }));
  await page.route(new RegExp(`/api/journal/${G}(\\?.*)?$`), (route) => route.fulfill({ json: [{ id: 'a', at: T0, kind: 'map', label: SECRET_MAP, mapId: 9, line: 'r1' }] }));
  await page.route(new RegExp(`/api/journal/${G}/lines$`), (route) => route.fulfill({ json: { now: 'r1', lines: [{ id: 'r1', n: 1, from: T0, to: T0, playtime: 600, count: 1 }] } }));
  await page.route(new RegExp(`/api/journal/${G}/choices$`), (route) => route.fulfill({ json: CHOICES }));
  await page.route(new RegExp(`/api/journal/${G}/(room|unseen)$`), (route) => route.fulfill({ json: null }));
  await page.route(new RegExp(`/api/journal/${G}/endings$`), (route) => route.fulfill({ json: { total: 7 } }));
  return log;
}

