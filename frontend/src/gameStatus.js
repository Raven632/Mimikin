// Статус игры: вписанный руками, а если его нет — сам по себе, по наигранному. Руками статусы почти
// не ставят, а «во что я сейчас играю» и «что ещё не начинал» видно и так:
//   playing — играли по-настоящему и запускали за последние две недели
//   new     — ещё не играли: ни разу не запускали или открыли на пару минут посмотреть
// Вписанный руками главнее. Считаем на лету, в базе автоматический статус не хранится
const RECENT_MS = 14 * 24 * 3600 * 1000;
const PLAYED_SEC = 10 * 60;
const SAVED_SEC = 3 * 60;

// «Во что играл по-настоящему»: наиграно 10 минут, а с сейвом хватит трёх. Одного сейва мало: автосейв игра пишет на первой же
// минуте. По этому правилу выбирается «Продолжить» на главной: запуск на минуту карточку не забирает. Подбор на сервере считает так же
// (api/src/services/recommend.js). Моментов в списке игр нет — игра только с моментом попадёт сюда, когда наберётся время.
// Вписал «Играю» сам — играет, сколько бы ни наиграл: без этого такой игры на Главной не было нигде
export const playedForReal = (game) => game.status === 'playing' || (game.playtime || 0) >= (game.progress ? SAVED_SEC : PLAYED_SEC);

export function autoStatus(game, now = Date.now()) {
  if (!playedForReal(game)) return 'new';
  return now - (game.lastPlayed || 0) < RECENT_MS ? 'playing' : '';
}

// Что написано на карточке: вписанный руками или «Играю». «Не начата» не показываем: висела бы на половине карточек
export const shownStatus = (game) => game.status || (autoStatus(game) === 'playing' ? 'playing' : '');

export const effectiveStatus = (game, now) => game.status || autoStatus(game, now);

// Ряд «Не начато» на Главной: каждый день другие игры. По длине или по дате наверху неделями стояли одни и те же шесть. Место в
// очереди — из id и дня (now, часы устройства): весь день ряд один, а новая игра просто встаёт на своё место. Первой — открытая
// посмотреть последней, если это было за две недели: в «Недавно играли» её нет, и на Главной её было не найти. Дальше ни разу не
// запущенные, за ними — остальные открытые
export function unplayedOfDay(games, now = new Date()) {
  const day = now.toDateString();
  const place = new Map(games.map((g) => {
    let hash = 2166136261;
    for (const c of `${g.id}|${day}`) hash = Math.imul(hash ^ c.codePointAt(0), 16777619);
    return [g.id, hash >>> 0];
  }));
  const last = games.reduce((a, g) => ((g.lastPlayed || 0) > (a?.lastPlayed || 0) && now - g.lastPlayed < RECENT_MS ? g : a), null);
  const turn = (g) => (g === last ? 0 : g.lastPlayed || g.playtime ? 2 : 1);
  return [...games].sort((a, b) => turn(a) - turn(b) || place.get(a.id) - place.get(b.id));
}
