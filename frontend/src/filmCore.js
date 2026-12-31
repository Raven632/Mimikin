import { fold } from './sceneFold.js';
import { picksTo, routeOf, isStop, allSteps } from './sceneRoute.js';

// Чистая часть «Как кино» (film.js): числа, выбор кадра и звука. Без React и браузера — её проверяют юнит-тесты

// Во сколько раз картинка вырастает за кадр показа: ×1,1 — наезд, который глаз чувствует, но лицо не вылезает за край
export const FILM_SCALE = 1.1;
// Наплыв между кадрами вместо 140 мс обычного показа
export const FILM_FADE_MS = 1000;
const MIX_DEFAULT = { volume: 0.5, music: true, bg: true, voice: true };

// Окошко «Звук сцены»: громкость кино и три канала. Испорченное — по умолчанию
export function parseMix(raw) {
  let v = null;
  try { v = JSON.parse(raw); } catch { /* испорчено */ }
  if (!v || typeof v !== 'object') return { ...MIX_DEFAULT };
  const vol = Number(v.volume);
  return {
    volume: Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : MIX_DEFAULT.volume,
    music: v.music !== false,
    bg: v.bg !== false,
    voice: v.voice !== false,
  };
}

// Точка наезда в точках элемента: середина лица (face — [x, y, w, h] в точках кадра шириной nw), зажатая в пределах картинки.
// box — где картинка лежит внутри элемента (containIn). Лица нет — середина картинки
export function filmOrigin(face, box, nw, nh) {
  const mid = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  if (!Array.isArray(face) || face.length < 4 || !(nw > 0) || !(nh > 0)) return mid;
  const x = box.x + ((face[0] + face[2] / 2) * box.w) / nw;
  const y = box.y + ((face[1] + face[3] / 2) * box.h) / nh;
  return { x: Math.max(box.x, Math.min(box.x + box.w, x)), y: Math.max(box.y, Math.min(box.y + box.h, y)) };
}

// Следующий кадр показа по кругу (внутри альбома, потом следующие альбомы), который годен для кино: ok(альбом, файл). Дошли до
// самого себя или годных нет — null: показ идёт как обычный
export function nextFilmIn(albums, view, ok) {
  const total = albums.reduce((n, a) => n + a.files.length, 0);
  let a = view.album;
  let i = view.index;
  for (let k = 0; k < total - 1; k++) {
    i += 1;
    if (i >= albums[a].files.length) { a = (a + 1) % albums.length; i = 0; }
    if (ok(albums[a], albums[a].files[i])) return { album: a, index: i };
  }
  return null;
}
// То же для «Избранного» (плоский список): номер в списке
export function nextFilmItem(list, at, ok) {
  for (let k = 1; k < list.length; k++) {
    const i = (at + k) % list.length;
    if (ok(list[i])) return i;
  }
  return null;
}

// Какая сцена у кадра альбома: { key, ev?, n, title } для ролика-сцены игры (ev — событие альбома: по нему помнится место, где сцену
// остановили). У альбома со сценами-гостями — та, где есть этот кадр (как «Смотреть сцену»), иначе первая; без сцены — null
export function sceneOfFrame(album, index) {
  if (!album?.script) return null;
  const list = album.scenes;
  const own = { key: album.key, ...(album.ev ? { ev: album.ev } : {}) };
  if (!list?.length) return { ...own, n: 0, title: '' };
  // Номера кадров у сцен — по всему альбому: часть кадров убрал отбор (all) — номер кадра на экране у него другой
  const at = album.all ? album.all.indexOf(album.files[index]) : index;
  const n = Math.max(0, list.findIndex((s) => s.f?.includes(at)));
  return { ...own, n, title: list[n]?.t || '' };
}

// Звук кадра сцены: что должно играть, пока кадр на экране. Маршрут — по ветке, где кадр виден; шаги до первой реплики после
// картинки свёрнуты, как в плеере сцены (fold): петли музыки и фона, голос по кругу и голос самой реплики (звучит один раз)
export function soundAt(data, file) {
  const steps = data?.steps;
  if (!Array.isArray(steps) || !Array.isArray(data.files)) return null;
  const { picks } = picksTo(steps, file, data.files);
  const route = routeOf(steps, picks);
  let j = route.findIndex((s) => s.k === 'pic' && s.i >= 0 && data.files[s.i] === file);
  if (j < 0) j = Math.max(0, route.findIndex((s) => s.k === 'pic' && s.i >= 0));
  let to = route.findIndex((s, x) => x > j && isStop(s));
  if (to < 0) to = route.length;
  const st = fold(route, to, j);
  const kinds = { music: false, bg: false, voice: false };
  for (const s of allSteps(steps)) {
    if (s.k !== 'snd') continue;
    if (s.kind === 'bgm') kinds.music = true;
    else if (s.kind === 'bgs') kinds.bg = true;
    else if (s.kind === 'vloop' || s.kind === 'voice') kinds.voice = true;
  }
  const want = {};
  for (const [slot, s] of Object.entries(st.want)) if (s) want[slot] = s;
  return { want, voice: st.voice || null, kinds };
}

