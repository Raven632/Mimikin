import { useEffect, useState } from 'react';
import { readGalleryWork } from './galleryView';
import { still, tile, player, supported, prepare, release, live } from './galleryWork/index.js';
import { galleryUrl } from './apiUrl';

// Режим «это устройство» для окон просмотра (GameGallery, «Избранное», плеер сцены, «Дальше похожие», лента): картинку целиком,
// плитку и анимацию готовит браузер (galleryWork/), а всё, что у него не вышло, — путь сервера, как в режиме «сервер». Здесь — то,
// что окнам нужно одинаково: включён ли режим, версия и ключ игры, память о том, что не вышло, и картинка для показа

// Выбор устройства (Настройки → «Вид и игра») и браузер, который умеет разбирать картинки сам. Читаем при открытии окна: выбор
// посреди просмотра подхватит следующее окно. Включён — рабочий поток и хранилище поднимаются сразу, до первой картинки
export const deviceOn = () => {
  const on = readGalleryWork() === 'device' && supported();
  if (on) prepare();
  return on;
};

// Открытые окна в режиме «это устройство». Закрыли последнее — рабочий поток сразу отпускает разобранные слои (на компьютере
// до 256 МБ, замер), а не держит их до простоя. Через круг событий: сцену в подряд идущих сменяет новая того же
// окна (другой key) — её слои пригодятся
let viewers = 0;
export function useDeviceViewer(on) {
  useEffect(() => {
    if (!on) return undefined;
    viewers++;
    return () => {
      viewers--;
      setTimeout(() => { if (viewers === 0) release(); }, 0);
    };
  }, [on]);
}

// Версия и ключ картинок по играм: { v, crypt }. v — версия файлов и склеек (wv, «<файлы>~<склейки>»), а не builtAt: пересборка,
// не сменившая файлов игры, не стирает их из хранилища. Старый сервер wv не присылает — тогда builtAt, как раньше.
// Галерея игры знает их из своего оглавления (rememberGame); окнам с кадрами разных игр сервер отвечает коротким /work. Без
// версии хранилище браузера не используется, без ключа не расшифруется только JPEG и WebP под шифром RPG Maker — такая картинка
// уйдёт к серверу
const keys = new Map();
const NO_KEYS = { v: '', crypt: '' };
// Галерея ещё не собрана (/work ответил 404) или сеть не ответила — столько мс картинки этой игры идут путём сервера, потом
// спрашиваем снова: не на каждой картинке
const NO_KEYS_MS = 30000;
export const rememberGame = (game, index) => {
  if (game && index?.builtAt) keys.set(game, Promise.resolve({ v: String(index.wv || index.builtAt), crypt: String(index.crypt || '') }));
};
export function keysOf(game) {
  let p = keys.get(game);
  if (p) return p;
  p = fetch(`/api/gallery/${encodeURIComponent(game)}/work`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => (d?.v ? { v: String(d.wv || d.v), crypt: String(d.crypt || '') } : NO_KEYS), () => NO_KEYS);
  keys.set(game, p);
  // Не узнали (сеть, галерею ещё собирают) — спросим снова чуть позже
  p.then((k) => {
    if (k.v) return;
    const t = setTimeout(() => { if (keys.get(game) === p) keys.delete(game); }, NO_KEYS_MS);
    t?.unref?.();
  });
  return p;
}
// Версия и ключ, только если галерея собрана. Без них устройство скачало бы /raw и не расшифровало — сразу путь сервера (без
// отметки «не вышло»: соберут галерею — пойдёт и на устройстве)
const builtKeys = (game) => keysOf(game).then((k) => {
  if (!k.v) throw Object.assign(new Error('галерея ещё не собрана'), { notBuilt: true });
  return k;
});

// Картинки, которые на устройстве не вышли: до конца сессии их показывает сервер, второй раз не пробуем. Анимации — по альбому
const failed = new Set();
const fkey = (game, rel) => `${game}\n${rel}`;
export const deviceFailed = (game, rel) => failed.has(fkey(game, rel));
export const markFailed = (game, rel) => { failed.add(fkey(game, rel)); };
const isAbort = (e) => e?.name === 'AbortError';

// Запомненный адрес соседа, если он ещё жив (лента свайпа)
export { live };

// Картинка целиком: адрес blob:. Отказ — путь сервера (отмена — без отметки). priority 'low' — заранее, после того, что на экране
export function makeStill(game, rel, { signal, priority } = {}) {
  if (deviceFailed(game, rel)) return Promise.reject(new Error('на устройстве уже не вышло'));
  return builtKeys(game).then((k) => still(game, rel, { ...k, signal, priority })).catch((err) => {
    // Пропала сеть — картинка не виновата: в следующий раз снова пробуем здесь
    if (!isAbort(err) && !err?.notBuilt && !err?.net) markFailed(game, rel);
    throw err;
  });
}

// Адрес сервера для картинки целиком — и запасной путь, когда адрес устройства не открылся. Нужен только ленте (FeedOne, PictureFeed):
// near=0 говорит серверу не готовить 8 соседних копий альбома — в ленте соседи другие, а кадр на экране ждал бы их в единственном
// фоновом месте
export const serverPicture = (game, rel) => galleryUrl(game, 'image', rel, 0, '&near=0');

// Ленте (FeedOne, PictureFeed) устройство готовит только склейки: обычную картинку сервер отдаёт лёгкой копией WebP (gallery.view),
// а оригинал с /raw тяжелее в разы — на сотнях кадров ленты по мобильной сети это лишние сотни мегабайт
export const feedOnDevice = (dev, rel) => !!dev && String(rel).startsWith('@cg/');

// Картинка целиком для ленты: адрес, когда она загрузилась. На устройстве не вышло — с сервера, как раньше
export function fullPicture(game, rel, { dev, signal, priority } = {}) {
  const server = serverPicture(game, rel);
  const load = (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(url);
    img.onerror = () => reject(new Error('картинка не открылась'));
    img.src = url;
  });
  if (!feedOnDevice(dev, rel) || deviceFailed(game, rel)) return load(server);
  return makeStill(game, rel, { signal, priority }).then((url) => load(url).catch((err) => { markFailed(game, rel); throw err; }))
    .catch((err) => { if (isAbort(err)) throw err; return load(server); });
}

// Плитка, когда у сервера готовой ещё нет (thumb?ready=1 ответил 204)
export const makeTile = (game, rel, { signal } = {}) => builtKeys(game).then((k) => tile(game, rel, { ...k, signal }));

// Плеер покадровой анимации на холсте: версия и ключ — когда придут; до того плеер не создаётся (галерея не собрана — onError,
// анимацию покажет сервер). Ответ — как у galleryWork.player, и ещё ready (Promise самого плеера)
export function makePlayer(canvas, game, opts) {
  let p = null;
  let dead = false;
  const want = { play: false, seek: null, speed: null };
  const ready = builtKeys(game).then((k) => {
    if (dead) return null;
    p = player(canvas, { ...opts, game, ...k });
    if (want.speed) p.setSpeed(want.speed);
    if (want.seek) p.seek(...want.seek);
    if (want.play) p.play();
    return p;
  }, (err) => {
    if (!dead) opts.onError?.(err, 0);
    return null;
  });
  return {
    ready,
    play: () => { want.play = true; p?.play(); },
    pause: () => { want.play = false; p?.pause(); },
    seek: (i, at) => { want.seek = [i, at]; p?.seek(i, at); },
    setSpeed: (x) => { want.speed = x; p?.setSpeed(x); },
    destroy: () => { dead = true; p?.destroy(); },
  };
}

// Холст плеера — как картинка для общих мерок просмотра (pixelFit, «Заполнить», границы увеличения): у них naturalWidth, а у холста
// только width. Размер холста ставит плеер по кадру
export function asPicture(canvas, name) {
  if (!canvas || canvas.naturalWidth !== undefined) return canvas;
  Object.defineProperties(canvas, {
    naturalWidth: { get() { return this.width; }, configurable: true },
    naturalHeight: { get() { return this.height; }, configurable: true },
    complete: { get() { return this.width > 0; }, configurable: true },
    currentSrc: { value: name, configurable: true },
  });
  return canvas;
}

// Картинка для показа в режиме «это устройство»: адрес blob:, когда готова; '' — ещё готовится; null — показывает сервер (режим
// «сервер», не вышло, нет файла). Новый файл — новая работа, прежняя отменяется
export function useDeviceStill(game, rel, on) {
  const key = on && game && rel && !deviceFailed(game, rel) ? fkey(game, rel) : '';
  const [got, setGot] = useState({ key: '', url: '', fail: false });
  useEffect(() => {
    if (!key) return undefined;
    const ctl = new AbortController();
    makeStill(game, rel, { signal: ctl.signal }).then(
      (url) => setGot({ key, url, fail: false }),
      (err) => { if (!isAbort(err)) setGot({ key, url: '', fail: true }); },
    );
    return () => ctl.abort();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!key) return null;
  if (got.key !== key) return '';
  return got.fail ? null : got.url;
}
