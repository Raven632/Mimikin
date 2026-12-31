// Картинки галереи, приготовленные на этом устройстве (режим «это устройство»): сервер отдаёт
// файлы как есть (/raw) и рецепты склеек (/frames), а расшифровка, разбор, склейка кадров и миниатюры — здесь, в рабочем
// потоке (worker.js + work.js, OffscreenCanvas; нет его — на странице). Хранилище — IndexedDB (store.js), второй заход в
// игру не ходит в сеть за файлами.
//
// Открытый интерфейс (galleryWork или именованные):
//
//   still(game, rel, { v, crypt, signal, priority }) → Promise<string>
//     Адрес blob: картинки целиком. rel — файл альбома или склейка «@cg/…» (склеивается по рецепту, хранится BMP без сжатия — work.js bmpOf).
//     v — версия файлов и склеек «<файлы>~<склейки>» (wv из /api/gallery/:id, у старого сервера — builtAt), а не builtAt;
//     crypt — ключ оттуда же; signal — отмена; priority 'low' — заранее (в очереди сети после того, что на экране; по умолчанию
//     'high'). Отказ (нет createImageBitmap, сбой сети, не расшифровалось, холст больше предела iPhone — 16 777 216 точек) —
//     reject: вызывающий показывает адрес сервера (/image?f=). Одно предупреждение в консоль на игру. Отмена — reject с AbortError, без предупреждения.
//     Один и тот же адрес на повторный вызов; адрес живёт, пока его не вытеснят из памяти страницы (бюджет urls в work.js
//     limitsOf) — поэтому, показывая картинку снова, зовите still ещё раз (это дёшево), а не храните адрес вечно.
//
//   tile(game, rel, { v, crypt, signal, priority }) → Promise<string>
//     Адрес blob: миниатюры не шире 360 (как у сервера). Только когда thumb?ready=1 ответил 204 — миниатюры у сервера ещё нет.
//     Хранится в IndexedDB. Отказ — как у still.
//
//   player(canvas, { game, v, crypt, files, seq, delays, fps, speed, w, h, onStall, onFrame, onError })
//       → { play(), pause(), seek(i), destroy(), setSpeed(x) }
//     Покадровая анимация на холсте: окно кадров вперёд в пределах бюджета памяти (≈150 МБ телефон, ≈600 МБ компьютер;
//     w·h·4 на кадр — из w, h или первого кадра), кадры позади закрываются. Темп — animTiming.js (seq, delays, иначе fps),
//     speed делит задержки. seek(i) — номер кадра в files. onStall(true|false) — следующего кадра ещё нет / снова есть;
//     onFrame(i, pos) — кадр нарисован; onError(err, i) — кадр не приготовился, плеер встал: покажите альбом путём сервера. Сбой
//     сети (err.net) плеер сперва повторяет и пропавший кадр обходит: onError — когда пропало несколько подряд или кадр на паузе.
//     Размер холста плеер ставит по кадру; вид — CSS (те же классы, что у <img>). destroy() картинку на холсте не стирает;
//     убирая холст, обнулите его ширину и высоту.
//
//   supported() → boolean — может ли браузер вообще (createImageBitmap); нет — сразу путь сервера.
//
//   release() — закрыли последнее окно галереи: разобранные слои и готовые картинки отпустить сейчас, не дожидаясь простоя.
//
//   storedBytes() → Promise<number | null> — сколько байт картинок лежит в хранилище этого браузера (null — хранилища нет).
//   clearStored() → Promise — хранилище пусто; открытые окна работают дальше, картинки снова придут с сервера.
//
// Сеть: не больше 6 запросов сразу (HTTP/1.1 по локальной сети), 'high' раньше 'low'. Память и место — limitsOf в work.js.
import { createWork, deviceOf, limitsOf, Shared, abortError, isAbort } from './work.js';
import { makePlayer } from './player.js';
import { measure, wipe } from './store.js';

const nav = () => globalThis.navigator || {};
const device = () => deviceOf(nav().userAgent || '', nav().maxTouchPoints || 0);

export const supported = () => typeof createImageBitmap === 'function' && typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';

// OffscreenCanvas с 2D: есть на странице — есть и в рабочем потоке (Safari до 16.4 — нет, тогда всё на странице)
function offscreen2d() {
  try {
    return typeof OffscreenCanvas === 'function' && !!new OffscreenCanvas(1, 1).getContext('2d');
  } catch {
    return false;
  }
}

// Работа на странице: тот же work.js с обычным холстом
function localEngine(opts) {
  const work = createWork(opts);
  return { call: (op, args, signal) => work[op](args, signal), up: (args) => work.up(args) };
}

// Работа в рабочем потоке. Поток не поднялся (старый браузер, сбой загрузки, не ответил за 10 с) — всё, что ждёт, и всё
// дальнейшее идёт на страницу
function workerEngine(opts) {
  const pending = new Map();
  let local = null;
  let seq = 0;
  let w = null;
  let timer = 0;
  const toLocal = () => {
    if (local) return;
    clearTimeout(timer);
    local = localEngine(opts);
    try { w?.terminate(); } catch { /* уже нет */ }
    const left = [...pending.values()];
    pending.clear();
    for (const p of left) { p.off(); local.call(p.op, p.args, p.signal).then(p.resolve, p.reject); }
  };
  try {
    w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  } catch {
    toLocal();
    return local;
  }
  timer = setTimeout(toLocal, 10000);
  w.onmessage = (e) => {
    const m = e.data || {};
    if (m.op === 'ready') { clearTimeout(timer); return; }
    const p = pending.get(m.id);
    if (!p) { if (m.ok) m.out?.close?.(); return; }
    pending.delete(m.id);
    p.off();
    if (m.ok) p.resolve(m.out);
    else p.reject(Object.assign(new Error(m.error?.message || 'ошибка рабочего потока'), { name: m.error?.name || 'Error', missing: !!m.error?.missing, net: !!m.error?.net }));
  };
  w.onerror = (e) => { e.preventDefault?.(); toLocal(); };
  w.postMessage({ op: 'init', opts });
  return {
    // Закрыть поток: true — закрыт. Кто-то ещё ждёт картинку или работает страница — нет
    stop() {
      if (local || pending.size) return false;
      clearTimeout(timer);
      w.terminate();
      return true;
    },
    up(args) { if (local) local.up(args); else w.postMessage({ op: 'up', args }); },
    call(op, args, signal) {
      if (local) return local.call(op, args, signal);
      return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(abortError()); return; }
        const id = ++seq;
        const onAbort = () => {
          if (!pending.delete(id)) return;
          w.postMessage({ op: 'abort', id });
          reject(abortError());
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        pending.set(id, { op, args, signal, resolve, reject, off: () => signal?.removeEventListener('abort', onAbort) });
        w.postMessage({ id, op, args });
      });
    },
  };
}

// Окон галереи нет столько мс — рабочий поток закрываем: после сотен картинок он держит сотни мегабайт, и браузер их сам не
// возвращает (замер: вкладка 427 → 238 МБ). Не сразу: сцену сменяет сцена, человек открывает соседнюю игру
const STOP_MS = 10000;
let stopping = 0;
let engine = null;
const getEngine = () => {
  clearTimeout(stopping);
  if (!engine) engine = typeof Worker === 'function' && offscreen2d() ? workerEngine(device()) : localEngine(device());
  return engine;
};

// Сколько мс вытесненный адрес ещё живёт: его могли только что отдать окну (сосед для свайпа, картинка, которая вот-вот
// откроется), и отозванный сразу он показал бы пустоту. Больше не нужно: пока он живёт, живут и байты, и при быстром листании
// 15 секунд набирали лишние сотни мегабайт (замер)
const HOLD_MS = 5000;
// Адрес на экране — у картинки страницы. Его не отзываем: WebKit может разобрать картинку заново по адресу (память, поворот), а
// по отозванному там будет пусто
const onScreen = (url) => typeof document !== 'undefined' && !!document.querySelector?.(`img[src="${url}"]`);

// Готовые файлы под адресами blob: — по байтам, самые давние отпускаются (revokeObjectURL): не сразу, а через HOLD_MS и когда
// их больше нет на экране
export class Urls {
  constructor(budget, { now = () => Date.now(), holdMs = HOLD_MS, shown = onScreen } = {}) {
    this.budget = budget;
    this.map = new Map();
    this.total = 0;
    this.now = now;
    this.holdMs = holdMs;
    this.shown = shown;
    this.retired = [];
    this.timer = 0;
  }

  get(key) {
    const e = this.map.get(key);
    if (!e) return '';
    this.map.delete(key);
    this.map.set(key, e);
    return e.url;
  }

  add(key, blob) {
    const old = this.get(key);
    if (old) return old;
    for (const [k, e] of this.map) {
      if (this.total + blob.size <= this.budget) break;
      this.map.delete(k);
      this.total -= e.size;
      this.retired.push({ url: e.url, at: this.now() });
    }
    this.sweep();
    const url = URL.createObjectURL(blob);
    this.map.set(key, { url, size: blob.size });
    this.total += blob.size;
    return url;
  }

  // Адрес ещё наш, не вытеснен
  alive(url) {
    for (const e of this.map.values()) if (e.url === url) return true;
    return false;
  }

  // Окна закрыты: все адреса — на выход, как вытесненные (уходящая картинка ещё гаснет на экране). Откроют снова — файлы в хранилище
  clear() {
    for (const e of this.map.values()) this.retired.push({ url: e.url, at: this.now() });
    this.map.clear();
    this.total = 0;
    this.sweep();
  }

  // Отозвать вытесненные, которые отлежали своё и не на экране; остальные — проверим позже
  sweep() {
    const t = this.now();
    this.retired = this.retired.filter((r) => {
      if (t - r.at < this.holdMs || this.shown(r.url)) return true;
      URL.revokeObjectURL(r.url);
      return false;
    });
    if (this.retired.length && !this.timer) {
      this.timer = setTimeout(() => { this.timer = 0; this.sweep(); }, this.holdMs);
      this.timer?.unref?.();
    }
  }
}

let urls = null;
const urlsOf = () => { if (!urls) urls = new Urls(limitsOf(device().phone).urls); return urls; };
const making = new Shared();

// Одно предупреждение на игру: картинки этой игры теперь местами идут с сервера
const warned = new Set();
function warnOnce(game, err) {
  if (warned.has(game)) return;
  warned.add(game);
  console.warn(`[Галерея] ${game}: на устройстве не вышло (${err?.message || err}) — эти картинки покажет сервер`);
}

function made(op, game, rel, { v, crypt, signal, priority } = {}) {
  const args = { game: String(game ?? ''), rel: String(rel ?? ''), v: v == null ? '' : String(v), crypt: String(crypt || ''), priority: priority === 'low' ? 'low' : 'high' };
  if (!supported()) {
    const err = new Error('браузер не разбирает картинки сам (нет createImageBitmap)');
    warnOnce(args.game, err);
    return Promise.reject(err);
  }
  const key = `${op}:${args.game}:${args.v}:${args.rel}`;
  const hit = urlsOf().get(key);
  if (hit) return Promise.resolve(hit);
  // Ту же картинку раньше просили заранее ('low'), теперь — на экран: работа в рабочем потоке передвигается вперёд (up), а не ждёт
  // за остальными «заранее» (на телефоне реплика до 6 с стояла над прежней CG)
  const up = op === 'still' ? () => getEngine().up?.(args) : undefined;
  return making.run(key, (sig) => getEngine().call(op, args, sig).then(({ buf, type }) => urlsOf().add(key, new Blob([buf], { type }))), signal, { priority: args.priority, up })
    .catch((err) => {
      if (!isAbort(err)) warnOnce(args.game, err);
      throw err;
    });
}

// Поднять рабочий поток и открыть хранилище заранее — когда открыли окно галереи, а не на первой картинке: иначе первая ждёт
// запуска потока, открытия IndexedDB и чтения учёта (второй заход: 245 мс против 105 у сервера, замер)
export const prepare = () => { if (supported()) getEngine(); };

// Окна галереи закрыты: рабочий поток (или страница) отпускает разобранные слои сейчас, страница — готовые картинки под адресами
// blob: (до 192 МБ), а чуть позже закрывается и сам поток. Работы ещё не было — и отпускать нечего
export const release = () => {
  engine?.call('trim', {}).catch(() => {});
  urls?.clear();
  clearTimeout(stopping);
  // Кто-то ещё ждёт ответа — поток остаётся до следующего закрытия окна
  stopping = setTimeout(() => { if (engine?.stop?.()) engine = null; }, STOP_MS);
  stopping?.unref?.();
};

// Адрес, который окно запомнило раньше (сосед для ленты свайпа): вытеснен — '' (по нему там была бы пустота), окно покажет миниатюру
export const live = (url) => (url && urls?.alive(url) ? url : '');

export const still = (game, rel, opts) => made('still', game, rel, opts);
export const tile = (game, rel, opts) => made('tile', game, rel, opts);

export function player(canvas, opts = {}) {
  return makePlayer(canvas, opts, {
    call: (op, args, signal) => getEngine().call(op, args, signal),
    budget: limitsOf(device().phone).player,
    warn: warnOnce,
  });
}

// Настройки → «Сохранено на устройстве». Число — по самой базе (store.js measure): учёт рабочего потока знает только свою вкладку.
// Очистка — через рабочий поток, если он уже есть: в одной очереди с его записями, и его учёт пустеет вместе с базой (иначе он
// считал бы место занятым и вытеснял лишнее). Потока нет — прямо в базе. Учёт другой открытой вкладки отстанет, но не навредит:
// запись, которой больше нет, он прочитает как пустую и возьмёт файл с сервера
export const storedBytes = () => measure();
export async function clearStored() {
  if (engine) await engine.call('clear', {}).catch(() => wipe());
  else await wipe();
}

export const galleryWork = { still, tile, player, supported, prepare, release, storedBytes, clearStored };
export default galleryWork;
