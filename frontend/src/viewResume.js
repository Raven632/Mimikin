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

// Ключ альбома события — его номер в оглавлении и название: пересобрали галерею, альбомов стало больше — номера сдвинулись, и под
// прежним ключом может лежать чужой альбом. Поэтому помним и событие (ev), а у записей без него сравниваем ключ без номера
const tailOf = (key) => String(key).replace(/^(events|dialogue)\/\d+\//, '$1/');
const isAlbum = (at, key, ev) => (at.ev && ev ? at.ev === ev : tailOf(at.key) === tailOf(key));
// Где в списке альбом, на котором остановились: сам он или он же после пересборки. Два одинаково подходящих — не гадаем (-1)
export const albumAt = (albums, at) => {
  const fits = albums.flatMap((a, i) => (isAlbum(at, a.key, a.ev) ? [i] : []));
  const same = fits.find((i) => albums[i].key === at.key);
  return same ?? (fits.length === 1 ? fits[0] : -1);
};
// Кадр в нём: по файлу (f), а если его там уже нет — по номеру
export const frameOf = (album, at) => {
  const i = at.f ? album.files.indexOf(at.f) : -1;
  return i >= 0 ? i : at.i;
};

// Галерея игры: { sec — раздел, tab — чип, at — кадр, на котором остановились: { tab, key — альбом, ev — его событие, i — кадр в нём,
// f — файл кадра } или null }
export const readGalleryAt = (game) => {
  const x = load(GALLERY).find((e) => e.g === game);
  if (!x || typeof x.sec !== 'string' || typeof x.tab !== 'string') return null;
  const at = x.at && typeof x.at.key === 'string' && typeof x.at.tab === 'string' && Number.isInteger(x.at.i) && x.at.i >= 0 ? x.at : null;
  return { sec: x.sec, tab: x.tab, at };
};
export const writeGalleryAt = (game, v) => save(GALLERY, putFirst(load(GALLERY), { g: game, sec: v.sec, tab: v.tab, at: v.at || null }, (e) => e.g === game));

// Сцена: { stop — номер реплики, picks — [[выбор, вариант]], sig — отпечаток шагов (сцену пересобрали — старое место не годится) }.
// ev — событие альбома: по нему сцена находится и под новым ключом. nth — выборы записаны по имени «который это раз» (sceneRoute.keyOf);
// у прежних записей отметки нет, и один ответ шёл на все разы меню: такую отдаём с once, плеер раздаёт ответ сам (everyTime)
const sceneIs = (game, key, n, ev) => (e) => e.g === game && e.n === n && (e.ev && ev ? e.ev === ev : e.k === key);
export const readSceneAt = (game, key, n, ev = '', sig = null) => {
  const list = load(SCENE);
  const here = sceneIs(game, key, n, ev);
  let x = list.find((e) => here(e) && (e.ev || sig === null || e.sig === sig));
  // Запись без события — от прежней версии: под этим же ключом тогда могла лежать тёзка с соседним номером. То же название и те же
  // шаги — это она; дальше живёт под новым ключом
  if (!x && sig !== null) {
    x = list.find((e) => e.g === game && e.n === n && !e.ev && e.sig === sig && tailOf(e.k) === tailOf(key));
    if (x) { Object.assign(x, { k: key, ...(ev ? { ev } : {}) }); save(SCENE, list); }
  }
  if (!x || !Number.isInteger(x.stop) || x.stop < MIN_STOP) return null;
  const picks = Array.isArray(x.picks) ? x.picks.filter((p) => Array.isArray(p) && p.length === 2 && Number.isInteger(p[1])) : [];
  return { stop: x.stop, picks, sig: x.sig ?? null, ...(x.nth ? {} : { once: true }) };
};
export const writeSceneAt = (game, key, n, v, ev = '') => save(SCENE, putFirst(load(SCENE), { g: game, k: key, ...(ev ? { ev } : {}), n, stop: v.stop, picks: v.picks, sig: v.sig, nth: 1 }, sceneIs(game, key, n, ev)));
export const forgetSceneAt = (game, key, n, ev = '') => {
  const list = load(SCENE);
  const rest = list.filter((e) => !sceneIs(game, key, n, ev)(e));
  if (rest.length !== list.length) save(SCENE, rest);
};

// Короткий отпечаток строки: узнать, что шаги сцены те же
export const sigOf = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
};
