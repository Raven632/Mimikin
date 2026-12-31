// Работа с картинками галереи на устройстве: сеть, хранилище, расшифровка, разбор и склейка кадров. Один и тот же код идёт в
// рабочем потоке (worker.js, OffscreenCanvas) и — если потока или OffscreenCanvas нет — на странице (index.js), с обычным
// холстом. Страница получает готовое: байты картинки (still, tile) или ImageBitmap кадра (frame) — без перекодирования
// каждого кадра анимации
import { decrypt, plainColor, sniffType } from './decrypt.js';
import { CG_PREFIX, COMPOSITE, DRAW_RULES, cellRect, planOf, placeOf, thumbSize } from './compose.js';
import { openStore } from './store.js';

const MB = 1024 * 1024;
// Запросов к серверу сразу: по локальной сети это HTTP/1.1, у браузера 6 соединений на адрес
export const NET_MAX = 6;
// Предел одного холста в WebKit на iPhone и iPad; больше — холст пустой, такую картинку покажет сервер
export const IOS_CANVAS_PX = 16777216;
// Пределы холста остальных браузеров (Chrome: 32767 на сторону, 268 Мп)
const CANVAS_SIDE = 32767;
const CANVAS_PX = 268435456;
// Рецептов в одном запросе — больше сервер не примет
export const RECIPES_MAX = 256;
// Рецептов в памяти; сверх — забываем самые старые
const RECIPES_MEMO = 20000;
// Закрытие последнего окна отпускает разобранные слои сразу (index.js release). Окно открыто, но стоит (смотрят одну картинку,
// телефон убрали) — отпускаем через столько мс без работы: память телефона нужна другим
const IDLE_MS = 10000;
// Картинок целиком и плиток в склейке сразу. Склейка держит (pins) свои слои, пока ждёт остальные из сети; без предела сетка
// склеивала все плитки разом, и на iPhone закреплённых слоёв набиралось 267 МБ при бюджете 64 (замер)
export const COMPOSE_MAX = { phone: 2, desktop: 4 };
// Склейка больше стольких точек в Chromium — PNG, а не BMP (bmpOf): там большой BMP раскрывается дольше, чем PNG кодируется и
// раскрывается (2560×1440: 107 мс против 89, 3840×2160: 341 против 177; 1920×1080: 68 против 82). В WebKit BMP быстрее на любом
// размере (3840×2160: 285 против 876)
export const BLINK_BMP_PX = 1920 * 1200;
// На телефоне склейка больше стольких точек — тоже PNG: BMP весит 3/4 от RGBA, и холст, копия getImageData, BMP, его копия при
// передаче из рабочего потока и Blob держатся разом — на 4K-кадре это сотня мегабайт сверх бюджета iPhone. До 4 млн точек
// (2560×1600) выигрыш BMP в скорости остаётся
export const PHONE_BMP_PX = 2560 * 1600;
// BMP или PNG для склейки w×h. Небольшая — BMP везде (раскрывается быстрее PNG и в WebKit, и в Chromium). Большая — BMP только в
// WebKit на компьютере (замерен выигрыш), на телефоне — до PHONE_BMP_PX; в Chromium и Firefox (не замерен) — PNG
export const bmpFits = ({ phone = false, webkit = false } = {}, w, h) => w * h <= BLINK_BMP_PX || (webkit && (!phone || w * h <= PHONE_BMP_PX));

// Устройство по строке браузера: телефон (меньше памяти и места), iPhone/iPad (предел холста) и движок Chromium (Chrome, Edge,
// Android; Chrome на iPhone — это WebKit): большую склейку он раскрывает из BMP дольше, чем из PNG (BLINK_BMP_PX). iPad с
// iPadOS 13 называет себя Mac — отличаем по касаниям
export function deviceOf(ua = '', touch = 0) {
  const appleTouch = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  const blink = !appleTouch && /Chrom(e|ium)\//.test(ua);
  // WebKit: Safari, и на iPhone любой браузер (Chrome там — CriOS без «Chrome/»); у Firefox на компьютере AppleWebKit в строке нет
  return { phone: appleTouch || /Android/i.test(ua), appleTouch, blink, webkit: !blink && /AppleWebKit\//.test(ua) };
}

// Бюджеты в байтах. store — хранилище IndexedDB; sources — разобранные слои и листы в памяти; player — окно кадров
// анимации (w·h·4 на кадр); urls — готовые файлы под адресами blob: на странице
export function limitsOf(phone) {
  return phone
    ? { store: 300 * MB, sources: 64 * MB, player: 150 * MB, urls: 96 * MB }
    : { store: 1024 * MB, sources: 256 * MB, player: 600 * MB, urls: 192 * MB };
}

export const abortError = () => new DOMException('Aborted', 'AbortError');
export const isAbort = (e) => e?.name === 'AbortError';
const stopIf = (signal) => { if (signal?.aborted) throw abortError(); };

// Очередь сети: не больше max запросов сразу; 'high' (то, что на экране) — раньше 'low' (заранее). Отменённое в очереди
// уходит из неё, не заняв места. key — что это за работа: up(key) переносит ждущую 'low' в 'high' (картинку, которую готовили
// заранее, теперь ждёт экран — она не стоит за остальными «заранее»)
export class Gate {
  constructor(max = NET_MAX) {
    this.max = max;
    this.busy = 0;
    this.high = [];
    this.low = [];
  }

  run(fn, { priority = 'high', signal, key } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(abortError()); return; }
      const list = priority === 'low' ? this.low : this.high;
      const job = { fn, resolve, reject, signal, key };
      const onAbort = () => {
        for (const l of [this.high, this.low]) {
          const i = l.indexOf(job);
          if (i >= 0) { l.splice(i, 1); reject(abortError()); return; }
        }
      };
      job.off = () => signal?.removeEventListener('abort', onAbort);
      signal?.addEventListener('abort', onAbort, { once: true });
      list.push(job);
      this.next();
    });
  }

  up(key) {
    if (key === undefined) return;
    const moved = this.low.filter((job) => job.key === key);
    if (!moved.length) return;
    this.low = this.low.filter((job) => job.key !== key);
    this.high.push(...moved);
  }

  next() {
    while (this.busy < this.max) {
      const job = this.high.shift() || this.low.shift();
      if (!job) return;
      job.off();
      if (job.signal?.aborted) { job.reject(abortError()); continue; }
      this.busy++;
      Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => { this.busy--; this.next(); });
    }
  }
}

// Одна работа на всех, кто ждёт тот же ключ. Каждый может уйти по своему signal; ушли все — работу отменяем. Работу начали
// 'low' (заранее), а теперь её же ждут 'high' — один раз зовём up: пусть работа передвинется в своих очередях
export class Shared {
  constructor() { this.map = new Map(); }

  run(key, start, signal, { priority = 'high', up } = {}) {
    if (signal?.aborted) return Promise.reject(abortError());
    let e = this.map.get(key);
    if (e && e.low && priority !== 'low') { e.low = false; e.up?.(); }
    if (!e) {
      const ctl = new AbortController();
      e = { ctl, n: 0, low: priority === 'low', up };
      // Все ушли раньше, чем работа началась, — и не начинаем
      e.promise = Promise.resolve().then(() => { stopIf(ctl.signal); return start(ctl.signal); });
      const clear = () => { if (this.map.get(key) === e) this.map.delete(key); };
      e.promise.then(clear, clear);
      this.map.set(key, e);
    }
    e.n++;
    return new Promise((resolve, reject) => {
      let left = false;
      const leave = () => { left = true; e.n--; signal?.removeEventListener('abort', onAbort); };
      const onAbort = () => {
        if (left) return;
        leave();
        reject(abortError());
        if (e.n === 0) {
          if (this.map.get(key) === e) this.map.delete(key);
          e.ctl.abort();
        }
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      e.promise.then((v) => { if (!left) { leave(); resolve(v); } }, (err) => { if (!left) { leave(); reject(err); } });
    });
  }
}

// Ждать promise, но уйти по signal (сама работа при этом идёт дальше — её результат пригодится другим)
const until = (promise, signal) => (!signal ? promise : new Promise((resolve, reject) => {
  if (signal.aborted) { reject(abortError()); return; }
  const onAbort = () => reject(abortError());
  signal.addEventListener('abort', onAbort, { once: true });
  promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
}));

// Разобранные источники (слой, лист, кадр листа): ключ → { img, w, h, bytes, pins }. Сверх бюджета закрываем самые давние,
// кроме тех, что сейчас рисуются (pins). Новый не закрывается сразу, даже если он один больше бюджета: его ждут
export class Bitmaps {
  constructor(budget) {
    this.budget = budget;
    this.map = new Map();
    this.total = 0;
  }

  get(key) {
    const e = this.map.get(key);
    if (!e) return null;
    this.map.delete(key);
    this.map.set(key, e);
    return e;
  }

  add(key, img, w, h) {
    // Прежний под тем же ключом уходит из учёта; если его сейчас рисуют — закроет сборщик
    const old = this.map.get(key);
    if (old) {
      this.map.delete(key);
      this.total -= old.bytes;
      old.closed = true;
      if (!old.pins) old.img.close?.();
    }
    const e = { img, w, h, bytes: w * h * 4, pins: 0, closed: false };
    this.trim(this.budget - e.bytes);
    this.map.set(key, e);
    this.total += e.bytes;
    return e;
  }

  drop(key) {
    const e = this.map.get(key);
    if (!e || e.pins) return;
    this.map.delete(key);
    this.total -= e.bytes;
    e.closed = true;
    e.img.close?.();
  }

  trim(goal) {
    for (const [k, e] of this.map) {
      if (this.total <= goal) break;
      if (!e.pins) this.drop(k);
    }
  }
}

// Рецепты кадров (@cg) с сервера: POST /api/gallery/:id/frames пачками до RECIPES_MAX. Просьбы одного мгновения (плеер
// просит окно кадров разом) уходят одним запросом
export class Recipes {
  constructor(post) {
    this.post = post;
    this.memo = new Map();
    this.wait = new Map();
    this.queue = new Map();
    this.timer = 0;
  }

  get(game, v, rel) {
    const k = `${game}\n${v}\n${rel}`;
    if (this.memo.has(k)) return Promise.resolve(this.memo.get(k));
    let p = this.wait.get(k);
    if (p) return p;
    p = new Promise((resolve, reject) => {
      const g = `${game}\n${v}`;
      if (!this.queue.has(g)) this.queue.set(g, { game, list: [] });
      this.queue.get(g).list.push({ rel, k, resolve, reject });
    });
    this.wait.set(k, p);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 0);
    return p;
  }

  flush() {
    this.timer = 0;
    const groups = [...this.queue.values()];
    this.queue.clear();
    for (const { game, list } of groups) {
      for (let i = 0; i < list.length; i += RECIPES_MAX) {
        const part = list.slice(i, i + RECIPES_MAX);
        Promise.resolve().then(() => this.post(game, part.map((x) => x.rel))).then((frames) => {
          for (const x of part) {
            const r = frames && Object.prototype.hasOwnProperty.call(frames, x.rel) ? frames[x.rel] : null;
            // Кадр без пола (partial) не запоминаем: в следующий раз пол может нарисоваться
            if (!r?.partial) this.remember(x.k, r);
            this.wait.delete(x.k);
            x.resolve(r);
          }
        }, (err) => {
          for (const x of part) { this.wait.delete(x.k); x.reject(err); }
        });
      }
    }
  }

  remember(k, r) {
    this.memo.set(k, r);
    if (this.memo.size <= RECIPES_MEMO) return;
    for (const old of this.memo.keys()) {
      this.memo.delete(old);
      if (this.memo.size <= RECIPES_MEMO * 0.75) break;
    }
  }
}

// Холст: OffscreenCanvas (рабочий поток, новые браузеры) или обычный на странице
function surface(w, h) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
const context = (cv) => {
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('нет холста 2D');
  return ctx;
};
const encode = (cv, type, quality) => (cv.convertToBlob
  ? cv.convertToBlob({ type, quality })
  : new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('холст не сохранился'))), type, quality)));
const snapshot = (cv) => (cv.transferToImageBitmap ? cv.transferToImageBitmap() : createImageBitmap(cv));
// Память холста отпускаем сразу, не дожидаясь сборщика: на iPhone у всех холстов страницы общий предел
const free = (cv) => { cv.width = 0; cv.height = 0; };

// Цвет — как в файле, без поправки на профиль экрана: ffmpeg сервера профили (ICC, gAMA) тоже не читает. WebKit
// colorSpaceConversion не слушает — пометки цвета из файла вырезаем (plainColor)
const decode = (u8, type, opts = {}) => createImageBitmap(new Blob([plainColor(u8, type)], { type }), { colorSpaceConversion: 'none', ...opts });

// Ширина и высота PNG из заголовка IHDR (без разбора картинки), иначе null
function pngSize(u8) {
  if (u8.length < 24 || u8[12] !== 0x49 || u8[13] !== 0x48 || u8[14] !== 0x44 || u8[15] !== 0x52) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, 24);
  const w = dv.getUint32(16), h = dv.getUint32(20);
  return w && h ? { w, h } : null;
}

// Склейка целиком — BMP 24 бит без сжатия, строки снизу вверх: закодировать — переставить байты точек, раскрыть в <img> — почти
// даром. В WebKit PNG кодировался 155 мс и раскрывался 22 (медианы), BMP — 20 и 18, точки те же; склейка до картинки на экране
// стала 80 мс вместо 222. JPEG и WebP прореживают цвет и портят резкие края: из 342 кадров, что сходятся с сервером, JPEG 100 %
// в WebKit не сошёлся у 128, WebP 95 % — у 156 (из 355 кадров). Основа склейки — непрозрачный чёрный, альфа
// не нужна. Файл в 3–4 раза больше PNG: бюджеты хранилища и адресов считают байты
export function bmpOf(rgba, w, h) {
  const row = (w * 3 + 3) & ~3;
  const out = new Uint8Array(54 + row * h);
  const dv = new DataView(out.buffer);
  out[0] = 0x42; // «BM»
  out[1] = 0x4d;
  dv.setUint32(2, out.length, true);
  dv.setUint32(10, 54, true); // начало точек: сразу за заголовками
  dv.setUint32(14, 40, true); // BITMAPINFOHEADER
  dv.setInt32(18, w, true);
  dv.setInt32(22, h, true);
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 24, true);
  dv.setUint32(34, row * h, true);
  for (let y = 0; y < h; y++) {
    let s = y * w * 4;
    let d = 54 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++, s += 4, d += 3) {
      out[d] = rgba[s + 2];
      out[d + 1] = rgba[s + 1];
      out[d + 2] = rgba[s];
    }
  }
  return out;
}

// ArrayBuffer ровно под эти байты: хранилище копирует буфер целиком
const own = (u8) => (u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength ? u8.buffer : u8.slice().buffer);

const api = (game, what) => `/api/gallery/${encodeURIComponent(game)}/${what}`;

// net — сбой связи, а не картинки: запрос не дошёл, оборвался или сервер ответил временной ошибкой. Такое повторяют (player.js), и
// отметку «на устройстве не вышло» картинка не получает (galleryDevice.js)
const netError = (message) => Object.assign(new Error(message), { net: true });
const refused = (status) => (status >= 500 || status === 408 || status === 429 ? netError(`сервер ответил ${status}`) : new Error(`сервер ответил ${status}`));
const online = (p) => p.catch((err) => { throw isAbort(err) ? err : netError(String(err?.message || err)); });

// Версия игры v (wv сервера) — «<файлы>~<склейки>»; у старого сервера — builtAt без «~». Файл игры, его разобранный слой и
// плитка зависят только от файлов: пересборка, не сменившая их, оставляет их в хранилище. Склейка и её плитка — от версии целиком
export const filesOf = (v) => String(v).split('~')[0];
const drawnKey = (k) => k.startsWith('cg:') || k.includes(':@cg/');
// Что из записей игры оставить при версии v (store.dropOther): записи этой версии и файлы с той же версией файлов. Склейки
// прежней версии уходят, даже если файлы те же: их склеят заново из лежащих слоёв
export const keepOf = (v) => (k, m) => m.v === v || (m.v === filesOf(v) && !drawnKey(k));

// Задание со страницы → строки, как их ждут ключи хранилища и адреса. К версии — номер правил рисования (DRAW_RULES): он входит в
// ключи склеек и их плиток, а у файлов — нет (filesOf берёт часть до первого «~»), и заново они не качаются
const norm = (job) => ({
  game: String(job.game ?? ''),
  v: job.v == null || job.v === '' ? '' : `${job.v}~${DRAW_RULES}`,
  crypt: String(job.crypt || ''),
  rel: String(job.rel ?? ''),
  priority: job.priority === 'low' ? 'low' : 'high',
});

// Работа на устройстве. phone, appleTouch и webkit — от страницы (deviceOf; в рабочем потоке нет maxTouchPoints); store —
// хранилище (null — без него; не задано — IndexedDB этого браузера)
export function createWork({ phone = false, appleTouch = false, webkit = false, store } = {}) {
  const lim = limitsOf(phone);
  const db = store === undefined ? openStore(lim.store) : store;
  const gate = new Gate(NET_MAX);
  const composing = new Gate(phone ? COMPOSE_MAX.phone : COMPOSE_MAX.desktop);
  const fetching = new Shared();
  const loading = new Shared();
  const bitmaps = new Bitmaps(lim.sources);
  const versions = new Set();
  // Файлы, которых у сервера нет (404): слой без них сервер пропускает, и просить их у него на каждом кадре незачем
  const gone = new Set();
  let idle = 0;

  const recipes = new Recipes((game, files) => gate.run(async () => {
    const res = await online(fetch(api(game, 'frames'), {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files }),
    }));
    if (!res.ok) throw refused(res.status);
    return (await res.json())?.frames || {};
  }));

  // Каждое задание: отложить уборку разобранных слоёв; первая встреча с версией игры — убрать из хранилища то, что ей не нужно
  // (keepOf: файлы с той же версией файлов остаются)
  function begin(j) {
    clearTimeout(idle);
    idle = setTimeout(() => bitmaps.trim(0), IDLE_MS);
    idle?.unref?.();
    const gv = `${j.game}\n${j.v}`;
    if (j.v && db && !versions.has(gv)) { versions.add(gv); db.dropOther(j.game, keepOf(j.v)); }
  }
  // Без версии хранилище не трогаем: нечем отличить старый файл от нового
  const cacheable = (j) => !!(j.v && db);

  function fits(w, h) {
    if (w > CANVAS_SIDE || h > CANVAS_SIDE || w * h > (appleTouch ? IOS_CANVAS_PX : CANVAS_PX)) throw new Error(`картинка ${w}×${h} больше холста устройства`);
  }

  // Файл игры, расшифрованный: { u8, type }. Сначала хранилище, потом сеть. Сервер не знает файла (404) — ошибка с missing:
  // такой слой сервер в склейке пропускает
  function bytes(j, signal) {
    const fv = filesOf(j.v);
    const key = `raw:${j.game}:${fv}:${j.rel}`;
    const missing = () => Object.assign(new Error('файла нет на сервере'), { missing: true });
    if (gone.has(key)) return Promise.reject(missing());
    j.raws?.add(key);
    return fetching.run(key, async (sig) => {
      const hit = cacheable(j) ? await db.get(key) : null;
      if (hit && hit.type) return { u8: new Uint8Array(hit.buf), type: hit.type };
      const raw = await gate.run(async () => {
        // Байты для склейки, не адрес <img>: apiUrl.js сюда не берём (модуль грузят и юнит-тесты без Vite), а в демо галереи
        // «на этом устройстве» нет (galleryView.js readGalleryWork)
        // eslint-disable-next-line no-restricted-syntax
        const url = `${api(j.game, 'raw')}?f=${encodeURIComponent(j.rel)}${fv ? `&v=${encodeURIComponent(fv)}` : ''}`;
        const res = await online(fetch(url, { signal: sig, credentials: 'same-origin', priority: j.priority }));
        if (res.status === 404) {
          if (gone.size > 5000) gone.clear();
          gone.add(key);
          throw missing();
        }
        if (!res.ok) throw refused(res.status);
        // Вход Cloudflare Access вместо файла (сессия кончилась) — страница, а не картинка
        if (/text\/html/i.test(res.headers.get('content-type') || '')) throw new Error('вместо файла пришла страница');
        return new Uint8Array(await online(res.arrayBuffer()));
      }, { priority: j.priority, signal: sig, key });
      const u8 = decrypt(raw, j.crypt);
      const type = sniffType(u8);
      if (!type) throw new Error('файл не картинка или не расшифровался');
      if (cacheable(j)) db.put(key, { buf: own(u8), type }, { game: j.game, v: fv });
      return { u8, type };
    }, signal);
  }

  // Разобранный источник слоя, закреплённый (pins) — после рисования его нужно отпустить: e.pins--
  async function source(j, layer, signal) {
    // Слой — это файл: ключ по версии файлов, разобранный слой переживает смену склеек
    const key = `${j.game}\n${filesOf(j.v)}\n${layer.key}`;
    for (;;) {
      const e = bitmaps.get(key) || await loading.run(key, (sig) => load(j, layer, key, sig), signal);
      stopIf(signal);
      // Пока ждали, его могли вытеснить — тогда разбираем снова
      if (!e.closed) { e.pins++; return e; }
    }
  }

  async function load(j, layer, key, sig) {
    let e;
    if (!layer.cell) {
      const { u8, type } = await bytes({ ...j, rel: layer.rel }, sig);
      const img = await decode(u8, type);
      e = bitmaps.add(key, img, img.width, img.height);
    } else {
      // Кадр листа: лист разбираем один раз (его ключ — сам файл), кадр вырезаем из него отдельной картинкой — иначе при
      // масштабе в кадр затекали бы края соседних
      const sheet = await source(j, { rel: layer.rel, key: layer.rel, cell: null }, sig);
      try {
        const r = cellRect(layer.cell, sheet.w, sheet.h);
        if (!r) throw new Error('лист не режется на кадры');
        const w = r.sw * r.k, h = r.sh * r.k;
        fits(w, h);
        let img;
        if (r.k === 1) img = await createImageBitmap(sheet.img, r.sx, r.sy, r.sw, r.sh);
        else {
          // Сетка листа персонажа: клетка увеличена ближайшим соседом в целое число раз, как flags=neighbor у сервера
          const cv = surface(w, h);
          const ctx = context(cv);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(sheet.img, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h);
          img = await snapshot(cv);
          free(cv);
        }
        e = bitmaps.add(key, img, w, h);
      } finally {
        sheet.pins--;
      }
    }
    // Закреплён до следующего круга событий: ждущие успеют закрепить его сами, прежде чем соседняя загрузка его вытеснит
    e.pins++;
    setTimeout(() => { e.pins--; }, 0);
    return e;
  }

  const recipeOf = (j, signal) => until(recipes.get(j.game, j.v, j.rel), signal).then((r) => {
    if (!r) throw new Error('у кадра нет рецепта');
    return r;
  });

  // Склейка кадра на холсте: чёрный экран, слои по порядку (масштаб, непрозрачность, центр, режим), окно врезки. Слоя нет у сервера
  // (404) — пропускаем, как сервер; нет пола или кадра листа — кадр не склеиваем, как сервер. Ответ — { canvas, w, h }
  async function compose(j, recipe, signal) {
    const plan = planOf(recipe);
    fits(plan.w, plan.h);
    const settled = await Promise.allSettled(plan.layers.map((l) => source(j, l, signal)));
    const got = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
    try {
      stopIf(signal);
      const drawn = settled.map((s, i) => {
        if (s.status === 'fulfilled') return s.value;
        const l = plan.layers[i];
        if (s.reason?.missing && !l.floor && !l.cell) return null;
        throw s.reason;
      });
      if (!drawn.some(Boolean)) throw new Error('у кадра нет ни одного слоя');
      const cv = surface(plan.w, plan.h);
      const ctx = context(cv);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, plan.w, plan.h);
      if (plan.crop) ctx.translate(-plan.crop.x, -plan.crop.y);
      ctx.imageSmoothingEnabled = true;
      // medium = high по замеру, low хуже на сжатых слоях. Увеличенный слой всё равно чуть мягче бикуба
      // ffmpeg (PSNR 37–41 у слоёв на 110–200 %, замер); high этого не исправил, а в WebKit вышел хуже
      ctx.imageSmoothingQuality = 'medium';
      plan.layers.forEach((l, i) => {
        const e = drawn[i];
        if (!e) return;
        const r = placeOf(l, e.w, e.h);
        if (!r.alpha) return;
        ctx.globalAlpha = r.alpha;
        ctx.globalCompositeOperation = COMPOSITE[l.b] || 'source-over';
        ctx.drawImage(e.img, r.x, r.y, r.w, r.h);
      });
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return { canvas: cv, w: plan.w, h: plan.h };
    } finally {
      for (const e of got) e.pins--;
    }
  }

  // Картинка целиком: { buf: Uint8Array, type }. Файл — расшифрованный оригинал (APNG так и останется анимацией), склейка — BMP
  // (bmpOf), большая — по bmpFits (PNG вне WebKit и на телефоне). В хранилище — со своим типом: прежние PNG оттуда читаются как раньше
  // Картинки целиком, что сейчас готовятся: ключ (как у up) → задание. raws — файлы, которые оно уже просило у сети
  const stills = new Map();
  const stillKey = (j) => `${j.game}\n${j.v}\n${j.rel}`;
  async function still(job, signal) {
    const j = { ...norm(job), raws: new Set() };
    const sk = stillKey(j);
    stills.set(sk, j);
    try { return await stillOf(j, signal); } finally { if (stills.get(sk) === j) stills.delete(sk); }
  }
  // Картинку, которую готовили заранее ('low'), теперь ждёт экран: её склейка и файлы — вперёд очередей, дальнейшие запросы — 'high'
  const up = (job) => {
    const j = stills.get(stillKey(norm(job)));
    if (!j || j.priority === 'high') return true;
    j.priority = 'high';
    for (const k of j.raws) gate.up(k);
    composing.up(`cg:${j.game}:${j.v}:${j.rel}`);
    return true;
  };
  async function stillOf(j, signal) {
    begin(j);
    if (!j.rel.startsWith(CG_PREFIX)) {
      const { u8, type } = await bytes(j, signal);
      return { buf: u8, type };
    }
    const key = `cg:${j.game}:${j.v}:${j.rel}`;
    const hit = cacheable(j) ? await db.get(key) : null;
    if (hit && hit.type) return { buf: new Uint8Array(hit.buf), type: hit.type };
    const recipe = await recipeOf(j, signal);
    return composing.run(async () => {
      const { canvas, w, h } = await compose(j, recipe, signal);
      try {
        let out;
        if (bmpFits({ phone, webkit }, w, h)) out = { buf: bmpOf(context(canvas).getImageData(0, 0, w, h).data, w, h), type: 'image/bmp' };
        else {
          const blob = await encode(canvas, 'image/png');
          out = { buf: new Uint8Array(await blob.arrayBuffer()), type: blob.type || 'image/png' };
        }
        // Кадр без пола (partial) — не в хранилище: версия склеек живёт дольше сборки, и он остался бы там без комнаты
        if (cacheable(j) && !recipe.partial) db.put(key, { buf: own(out.buf), type: out.type }, { game: j.game, v: j.v });
        return out;
      } finally {
        free(canvas);
      }
    }, { priority: j.priority, signal, key });
  }

  // Миниатюра (не шире 360, высота чётная — как у сервера), когда у сервера её ещё нет: { buf, type }. WebP, а где холст его
  // не пишет (Safari отдаёт PNG) — JPEG: плитка всё равно на чёрном
  async function tile(job, signal) {
    const j = norm(job);
    begin(j);
    // Плитка склейки — по версии целиком, плитка файла — по версии файлов
    const cg = j.rel.startsWith(CG_PREFIX);
    const key = `tile:${j.game}:${cg ? j.v : filesOf(j.v)}:${j.rel}`;
    const hit = cacheable(j) ? await db.get(key) : null;
    if (hit && hit.type) return { buf: new Uint8Array(hit.buf), type: hit.type };
    const recipe = cg ? await recipeOf(j, signal) : null;
    return composing.run(() => shrink(j, key, recipe, signal), { priority: j.priority, signal });
  }

  async function shrink(j, key, recipe, signal) {
    let src, w, h, done;
    if (recipe) {
      const c = await compose(j, recipe, signal);
      ({ w, h } = c);
      src = c.canvas;
      done = () => free(c.canvas);
    } else {
      const { u8, type } = await bytes(j, signal);
      // Большой PNG сразу разбираем уменьшенным (где браузер это умеет): миниатюре не нужны 90 МБ точек
      const size = type === 'image/png' ? pngSize(u8) : null;
      const t0 = size ? thumbSize(size.w, size.h) : null;
      const img = await decode(u8, type, t0 && t0.w < size.w && t0.h > 0 ? { resizeWidth: t0.w, resizeHeight: t0.h, resizeQuality: 'high' } : {});
      ({ w, h } = size || { w: img.width, h: img.height });
      src = img;
      done = () => img.close();
    }
    try {
      stopIf(signal);
      const t = thumbSize(w, h);
      const tw = Math.max(1, t.w), th = Math.max(2, t.h);
      const cv = surface(tw, th);
      const ctx = context(cv);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, 0, 0, tw, th);
      let blob = await encode(cv, 'image/webp', 0.8);
      if (blob.type !== 'image/webp') blob = await encode(cv, 'image/jpeg', 0.85);
      free(cv);
      const buf = new Uint8Array(await blob.arrayBuffer());
      // Метка версии — та же, что в ключе (tile): у плитки склейки — версия целиком, и без рецепта тоже (иначе keepOf её уберёт)
      if (cacheable(j) && !recipe?.partial) db.put(key, { buf: buf.buffer, type: blob.type }, { game: j.game, v: j.rel.startsWith(CG_PREFIX) ? j.v : filesOf(j.v) });
      return { buf, type: blob.type };
    } finally {
      done();
    }
  }

  // Кадр анимации: ImageBitmap (страница рисует его на своём холсте и закрывает). Без перекодирования в файл
  async function frame(job, signal) {
    const j = norm(job);
    begin(j);
    if (!j.rel.startsWith(CG_PREFIX)) {
      const { u8, type } = await bytes(j, signal);
      const img = await decode(u8, type);
      try {
        fits(img.width, img.height);
        stopIf(signal);
      } catch (err) {
        img.close();
        throw err;
      }
      return img;
    }
    const { canvas } = await compose(j, await recipeOf(j, signal), signal);
    try {
      return await snapshot(canvas);
    } finally {
      free(canvas);
    }
  }

  // Рецепты кадров заранее (плеер — на окно вперёд): один запрос на пачку вместо запроса на каждый кадр. Ответ — сколько
  // рецептов есть
  async function warm(job) {
    const j = norm(job);
    const files = (Array.isArray(job.files) ? job.files : []).map(String).filter((f) => f.startsWith(CG_PREFIX));
    const got = await Promise.all(files.map((f) => recipes.get(j.game, j.v, f).catch(() => null)));
    return got.filter(Boolean).length;
  }

  // Отпустить разобранные слои сейчас (плеер закрыли)
  const trim = () => { bitmaps.trim(0); return true; };

  // Настройки → «Очистить»: хранилище пусто, учёт тоже. Разобранные слои в памяти остаются — открытое окно не мигает, а файлы и
  // кадры снова придут с сервера, когда понадобятся
  const clear = async () => { if (db) await db.clear(); return true; };

  return { still, tile, frame, recipes: warm, trim, clear, up, bitmaps };
}
