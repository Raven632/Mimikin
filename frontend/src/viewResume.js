// «Дальше с места»: галерея игры открывается на той вкладке, где её закрыли, а сцена — с реплики, на которой её закрыли.
// Лежит в браузере одним списком на всё (последние сначала, не больше MAX) и стирается при смене человека (me.js, KEPT): чужое
// «где остановился» одному человеку не нужно. Без хранилища (приватное окно) — как будто ничего не помнили
const GALLERY = 'rpg_gallery_at';
const SCENE = 'rpg_scene_at';
const MAX = 50;
// Сцену, которую только приоткрыли (закрыли на второй-третьей реплике), «продолжать» незачем: человек не успел во что-то
// вчитаться, и ждёт её с начала. Помним с четвёртой реплики (stop считается с нуля)
export const MIN_STOP = 3;

const load = (key) => {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list.filter((x) => x && typeof x === 'object') : [];
  } catch { return []; }
};
const save = (key, list) => { try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* без хранилища */ } };

// Список с новой записью впереди: прежняя запись о том же месте заменяется, лишние (самые старые) уходят
export const putFirst = (list, entry, same, max = MAX) => [entry, ...list.filter((x) => !same(x))].slice(0, max);

// Галерея игры: { sec — раздел, tab — чип, at — кадр, на котором остановились: { tab, key — альбом, i — кадр в нём } или null }
export const readGalleryAt = (game) => {
  const x = load(GALLERY).find((e) => e.g === game);
  if (!x || typeof x.sec !== 'string' || typeof x.tab !== 'string') return null;
  const at = x.at && typeof x.at.key === 'string' && typeof x.at.tab === 'string' && Number.isInteger(x.at.i) && x.at.i >= 0 ? x.at : null;
  return { sec: x.sec, tab: x.tab, at };
};
export const writeGalleryAt = (game, v) => save(GALLERY, putFirst(load(GALLERY), { g: game, sec: v.sec, tab: v.tab, at: v.at || null }, (e) => e.g === game));

// Сцена: { stop — номер реплики, picks — [[выбор, вариант]], sig — отпечаток шагов (сцену пересобрали — старое место не годится) }
const sceneIs = (game, key, n) => (e) => e.g === game && e.k === key && e.n === n;
export const readSceneAt = (game, key, n) => {
  const x = load(SCENE).find(sceneIs(game, key, n));
  if (!x || !Number.isInteger(x.stop) || x.stop < MIN_STOP) return null;
  const picks = Array.isArray(x.picks) ? x.picks.filter((p) => Array.isArray(p) && p.length === 2 && Number.isInteger(p[1])) : [];
  return { stop: x.stop, picks, sig: x.sig ?? null };
};
export const writeSceneAt = (game, key, n, v) => save(SCENE, putFirst(load(SCENE), { g: game, k: key, n, stop: v.stop, picks: v.picks, sig: v.sig }, sceneIs(game, key, n)));
export const forgetSceneAt = (game, key, n) => {
  const list = load(SCENE);
  const rest = list.filter((e) => !sceneIs(game, key, n)(e));
  if (rest.length !== list.length) save(SCENE, rest);
};

// Короткий отпечаток строки: узнать, что шаги сцены те же
export const sigOf = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
};
