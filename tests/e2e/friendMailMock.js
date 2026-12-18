// Ящик «От друзей» подставляем: настоящий сервер отдаёт картинки, только если у отправителя есть настоящие моменты и кадры галереи,
// а демо-библиотека их не имеет. Формат ответов — api/src/services/friendMail.js (inbox), маршруты — api/src/routes/friendMail.js.
// Людей, «Отправить» и «Отменить» подставлять не нужно: людей даёт настоящий сервер, запросы только записываются
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAAY0lEQVR4nO3PQQkAMAzAwMqpfxWTNRF7HINABFzm7H7dcEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAWPXY+gIMS2lVboAAAAAElFTkSuQmCC';

export const GAME = 'Ember_and_Frost';
export const pic = (id, over = {}) => ({
  id, game: GAME, kind: 'mark', from: { name: 'Анна' }, caption: '', at: Date.now(), seen: false,
  thumb: `/api/friendmail/picture/${id}/thumb`, full: `/api/friendmail/picture/${id}/full`, ...over,
});
export const rec = (id, over = {}) => ({ id, game: GAME, from: { name: 'Анна' }, line: 'Первая концовка — огонь', at: Date.now(), ...over });

// state: { recs, pics }. Возвращает то, что страница спрашивала: answered, deleted, seen, sent
export async function mockMail(page, state) {
  const log = { answered: [], deleted: [], seen: [], sent: [] };
  await page.route(/\/api\/friendmail\/inbox$/, (route) => route.fulfill({ json: { recs: state.recs, pics: state.pics } }));
  await page.route(/\/api\/friendmail\/picture\/[^/]+\/(thumb|full)$/, (route) => route.fulfill({ body: Buffer.from(PNG, 'base64'), contentType: 'image/png' }));
  await page.route(/\/api\/gallery\/[^/]+\/(thumb|image)\?/, (route) => route.fulfill({ body: Buffer.from(PNG, 'base64'), contentType: 'image/png' }));
  await page.route(/\/api\/friendmail\/recommend\/[^/]+\/answer$/, (route) => {
    const id = route.request().url().split('/').at(-2);
    log.answered.push({ id, ...route.request().postDataJSON() });
    state.recs = state.recs.filter((r) => r.id !== id);
    return route.fulfill({ json: { ok: true } });
  });
  await page.route(/\/api\/friendmail\/picture\/[^/]+$/, (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const id = route.request().url().split('/').at(-1);
    log.deleted.push(id);
    state.pics = state.pics.filter((p) => p.id !== id);
    return route.fulfill({ json: { ok: true } });
  });
  await page.route(/\/api\/friendmail\/seen$/, (route) => {
    const { game } = route.request().postDataJSON();
    log.seen.push(game);
    state.pics = state.pics.map((p) => (p.game === game ? { ...p, seen: true } : p));
    return route.fulfill({ json: { ok: true } });
  });
  await page.route(/\/api\/friendmail\/picture$/, (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    log.sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, id: 'sent1' } });
  });
  return log;
}
