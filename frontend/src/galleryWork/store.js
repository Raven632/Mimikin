// Хранилище галереи на устройстве (IndexedDB): файлы игр (raw:), склеенные кадры (cg:) и миниатюры (tile:). Ключ —
// «вид:игра:версия:файл». Версия — та часть версии игры (work.js), от которой запись зависит: у файлов — версия файлов, у склеек —
// версия целиком и номер правил рисования. Игру обновили — новая версия, прежние записи этой игры уходят (dropOther).
// Значение — { buf: ArrayBuffer, type, at, size }, не Blob: в приватном окне WebKit Blob в IndexedDB не кладётся (замер).
// Места — бюджет в байтах, сверх него уходит то, что брали давнее всего. Любой сбой (приватное окно Firefox,
// квота, базу держит другая вкладка) — просто без хранилища: картинка всё равно придёт по сети.
// Учёт (что лежит, сколько весит, когда брали) — в памяти, из второго склада meta: так get не лезет в базу за тем, чего нет,
// а вытеснение не читает самих файлов

const DB_NAME = 'mimikin-gallery';
const FILES = 'files', META = 'meta';
// Один файл — не больше десятой части бюджета: огромная APNG не вытеснит сотню кадров
const ONE_MAX = 0.1;
// Переполнилось — чистим с запасом, чтобы не удалять по файлу на каждую запись
const LOW_WATER = 0.9;
// Сбоев записи подряд, после которых хранилище выключаем до перезагрузки страницы (квота кончилась, база закрыта)
const FAILS_MAX = 3;

// Учёт по давности: Map хранит порядок вставки, поэтому «брали» — вынуть и положить в конец; первые — самые давние
export class Lru {
  constructor(budget) {
    this.budget = budget;
    this.items = new Map();
    this.total = 0;
  }

  has(key) { return this.items.has(key); }

  add(key, meta) {
    this.remove(key);
    this.items.set(key, meta);
    this.total += meta.size;
  }

  remove(key) {
    const m = this.items.get(key);
    if (!m) return null;
    this.items.delete(key);
    this.total -= m.size;
    return m;
  }

  clear() {
    this.items.clear();
    this.total = 0;
  }

  touch(key, at) {
    const m = this.items.get(key);
    if (!m) return null;
    this.items.delete(key);
    m.at = at;
    this.items.set(key, m);
    return m;
  }

  // Ключи на выселение (самые давние), чтобы общий вес стал не больше goal
  overflow(goal = this.budget) {
    const out = [];
    let t = this.total;
    for (const [k, m] of this.items) {
      if (t <= goal) break;
      out.push(k);
      t -= m.size;
    }
    return out;
  }
}

// Хранилище поверх backend (IndexedDB или подделка в тестах): get / put / dropOther / clear. Ни один вызов не бросает ошибку
export function createStore({ backend, budget, now = () => Date.now(), touchMs = 2000 }) {
  const lru = new Lru(budget);
  let broken = !backend;
  let fails = 0;
  // Записи и удаления — по одной: учёт в памяти и база не расходятся
  let chain = Promise.resolve();
  const later = (fn) => { chain = chain.then(fn).catch(() => {}); return chain; };
  const touched = new Set();
  let timer = 0;
  // Записанное, но ещё не дошедшее до базы: сразу следующий get его уже видит
  const pending = new Map();

  async function drop(keys) {
    if (!keys.length) return;
    for (const k of keys) lru.remove(k);
    // Не удалилось — уйдут при следующем открытии: учёт в памяти их уже не считает
    await backend.del(keys).catch(() => {});
  }

  const trim = () => (lru.total > budget ? drop(lru.overflow(budget * LOW_WATER)) : null);

  // База открыта — можно читать; учёт поднят (loaded) — можно и не ходить в неё за тем, чего нет. Первая картинка второго захода
  // не ждёт, пока прочитается учёт всех записей: с ним она выходила позже, чем у сервера (245 мс против 105, замер)
  let loaded = false;
  const opened = broken ? Promise.resolve() : Promise.resolve().then(() => backend.open()).catch(() => { broken = true; });
  const ready = opened.then(async () => {
    if (broken) return;
    const list = await backend.metas();
    list.filter((m) => m && typeof m.key === 'string' && m.size > 0)
      .sort((a, b) => (a.at || 0) - (b.at || 0))
      .forEach((m) => lru.add(m.key, { size: m.size, at: m.at || 0, game: m.game || '', v: m.v || '' }));
    loaded = true;
    // Бюджет меньше прежнего или другая вкладка переполнила — сразу вниз
    await trim();
  }).catch(() => { broken = true; });

  // Когда брали — пишем пачкой раз в touchMs, а не по записи на каждый показ
  function flushTouch() {
    timer = 0;
    const list = [...touched].filter((k) => lru.has(k)).map((key) => ({ key, meta: { ...lru.items.get(key) } }));
    touched.clear();
    if (list.length) later(() => backend.touch(list));
  }

  async function get(key) {
    const fresh = pending.get(key);
    if (fresh) return { buf: fresh.buf, type: String(fresh.type || '') };
    await opened;
    if (broken || (loaded && !lru.has(key))) return null;
    try {
      const val = await backend.get(key);
      if (!val || !(val.buf instanceof ArrayBuffer)) {
        if (loaded) later(() => drop([key]));
        return null;
      }
      // «Брали» — в учёт, когда он поднят (до того запись ещё не в нём)
      ready.then(() => {
        if (!lru.touch(key, now())) return;
        touched.add(key);
        if (!timer) { timer = setTimeout(flushTouch, touchMs); timer?.unref?.(); }
      });
      return { buf: val.buf, type: String(val.type || '') };
    } catch {
      return null;
    }
  }

  // buf — ArrayBuffer целиком (не кусок чужого): база копирует его при записи
  function put(key, { buf, type }, { game = '', v = '' } = {}) {
    const size = buf?.byteLength || 0;
    if (broken || !size || size > budget * ONE_MAX) return Promise.resolve();
    const mine = { buf, type };
    pending.set(key, mine);
    return later(async () => {
      try {
        await ready;
        if (broken) return;
        const at = now();
        try {
          await backend.put(key, { buf, type, at, size }, { size, at, game, v });
        } catch {
          if (++fails >= FAILS_MAX) broken = true;
          return;
        }
        fails = 0;
        lru.add(key, { size, at, game, v });
        await trim();
      } finally {
        if (pending.get(key) === mine) pending.delete(key);
      }
    });
  }

  // Записи игры, которые не нужны нынешней версии, — прочь (игру обновили: старые файлы и кадры больше не понадобятся). keep —
  // версия (остаётся только она) или правило (key, meta) → true, если запись оставить: пересборка без смены файлов убирает только склейки
  const dropOther = (game, keep) => later(async () => {
    await ready;
    if (broken) return;
    const stays = typeof keep === 'function' ? keep : (k, m) => m.v === keep;
    await drop([...lru.items].filter(([k, m]) => m.game === game && !stays(k, m)).map(([k]) => k));
  });

  // Всё прочь (Настройки → «Очистить», index.js clearStored): склады целиком, а не по учёту — уходят и записи, которых учёт этой
  // вкладки не знает (их положила другая). В общей очереди с записями: записанное до очистки уходит, после — остаётся и в учёте
  const clear = () => later(async () => {
    await ready;
    if (broken) return;
    await backend.clear();
    lru.clear();
  });

  return { get, put, dropOther, clear, ready, lru, isBroken: () => broken };
}

// Сколько байт картинок в хранилище: сумма размеров склада meta, как её считает учёт (createStore)
export const sizeOf = (metas) => metas.reduce((sum, m) => sum + (m && typeof m.key === 'string' && m.size > 0 ? m.size : 0), 0);

// Число для Настроек (index.js storedBytes) — своей связью с базой, а не учётом рабочего потока: тот знает только записи своей
// вкладки и есть, лишь когда галерею открывали. null — хранилища в этом браузере нет (нет IndexedDB, база не открылась). Базы
// ещё нет — 0, и ради числа её не создаём
export async function measure(backend = idbBackend()) {
  try {
    if (!(await backend.exists())) return 0;
    await backend.open();
    try { return sizeOf(await backend.metas()); } finally { backend.close(); }
  } catch {
    return null;
  }
}

// Очистка без рабочего потока (галерею в этой вкладке не открывали): склады целиком. Сбой — молча, число после очистки покажет,
// что осталось
export async function wipe(backend = idbBackend()) {
  try {
    if (!(await backend.exists())) return;
    await backend.open();
    try { await backend.clear(); } finally { backend.close(); }
  } catch { /* не открылась — нечего чистить */ }
}

const request = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const finished = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('запись отменена'));
});

// IndexedDB: склад files (значения) и склад meta (учёт: size, at, game, v) с одними ключами
export function idbBackend(name = DB_NAME, idb = globalThis.indexedDB) {
  let db = null;
  return {
    // Есть ли база: open создал бы пустую. Без databases() (Firefox до 126) — считаем, что есть
    async exists() {
      if (!idb) throw new Error('нет IndexedDB');
      if (typeof idb.databases !== 'function') return true;
      return (await idb.databases()).some((d) => d.name === name);
    },
    async open() {
      if (!idb) throw new Error('нет IndexedDB');
      db = await new Promise((resolve, reject) => {
        let late = false;
        // Базу держит открытой вкладка со старой версией — не ждём вечно
        const timer = setTimeout(() => { late = true; reject(new Error('IndexedDB не открылась')); }, 5000);
        const r = idb.open(name, 1);
        r.onupgradeneeded = () => {
          const d = r.result;
          if (!d.objectStoreNames.contains(FILES)) d.createObjectStore(FILES);
          if (!d.objectStoreNames.contains(META)) d.createObjectStore(META);
        };
        r.onsuccess = () => { clearTimeout(timer); if (late) r.result.close(); else resolve(r.result); };
        r.onerror = () => { clearTimeout(timer); reject(r.error); };
      });
      db.onversionchange = () => db.close();
    },
    async metas() {
      const st = db.transaction(META, 'readonly').objectStore(META);
      // Ключи и значения одного склада приходят в одном порядке
      const [keys, vals] = await Promise.all([request(st.getAllKeys()), request(st.getAll())]);
      return keys.map((key, i) => ({ ...vals[i], key }));
    },
    get: (key) => request(db.transaction(FILES, 'readonly').objectStore(FILES).get(key)),
    async put(key, value, meta) {
      const tx = db.transaction([FILES, META], 'readwrite');
      tx.objectStore(FILES).put(value, key);
      tx.objectStore(META).put(meta, key);
      await finished(tx);
    },
    async del(keys) {
      const tx = db.transaction([FILES, META], 'readwrite');
      for (const k of keys) { tx.objectStore(FILES).delete(k); tx.objectStore(META).delete(k); }
      await finished(tx);
    },
    async touch(list) {
      const tx = db.transaction(META, 'readwrite');
      const st = tx.objectStore(META);
      for (const { key, meta } of list) st.put(meta, key);
      await finished(tx);
    },
    async clear() {
      const tx = db.transaction([FILES, META], 'readwrite');
      tx.objectStore(FILES).clear();
      tx.objectStore(META).clear();
      await finished(tx);
    },
    close() { db?.close(); db = null; },
  };
}

// Хранилище этого браузера с бюджетом budget байт
export const openStore = (budget) => createStore({ backend: idbBackend(), budget });
