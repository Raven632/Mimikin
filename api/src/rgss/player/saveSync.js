// Сейвы игры RGSS через сервер игр (routes/play.js, /saves/<ключ записи>/<игра>[/<файл>]) — как у MV в rpg-fixes
// (setupCloudSaves), но без движка MV: страница плеера (page.js) отдаёт сюда файлы, которые пишет игра, а перед стартом
// берёт отсюда, что положить в папку сейвов ядра.
// Ключ на сервере — имя файла движка (Save01.rvdata2), значение — base64 байтов (сервер хранит сейвы строкой utf8:
// сырые байты Marshal он бы испортил), updatedAt — мс. Кто новее — решает сервер: старое он не пишет поверх нового,
// а кладёт в историю (ответ kept: 'server').
// Очередь без сети — в localStorage под тем же ключом и в том же виде, что у MV: { ключ: { value, updatedAt } }.
// Сначала очередь, потом запрос: закрыли вкладку посреди отправки — сейв уйдёт при следующем открытии.
// Модуль без DOM и без страницы: его проверяет node (saveSync.test.mjs).

// Все файлы папки сейвов, которые синхронизируем (слоты + Global.rvdata2 и т. п. от скриптов), без путей.
// Копия из api/src/utils/rgssGame.js (браузер не возьмёт CJS): держать вместе, тест сверяет .source
export const RGSS_SAVE_FILE_RE = /^[\w .()+-]{1,80}\.(?:rxdata|rvdata2?)$/i;

// Сколько ждать запрос: iOS иногда не завершает POST вовсе, а повтор безопасен (сервер ответит «тот же»)
const POST_TIMEOUT_MS = 20000;
const GET_TIMEOUT_MS = 10000;
// Паузы между повторами отправки и между попытками получить сейвы перед стартом
const POST_RETRY_MS = [500, 1000, 2000];
const LOAD_RETRY_MS = [1000, 3000, 6000];
// keepalive (запрос переживает закрытие страницы) браузеры дают только телам до 64 КБ на всё сразу — берём с запасом
const KEEPALIVE_MAX = 60000;
// base64 кусками: String.fromCharCode(...u8) на сотнях КБ бросает RangeError (слишком много аргументов). Кратно 3 —
// у кусков нет «=» в середине
const B64_CHUNK = 32766;

export function toBase64(u8) {
  if (typeof u8.toBase64 === 'function') return u8.toBase64();
  let out = '';
  for (let i = 0; i < u8.length; i += B64_CHUNK) out += btoa(String.fromCharCode.apply(null, u8.subarray(i, i + B64_CHUNK)));
  return out;
}

export function fromBase64(s) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(s);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Новее по updatedAt; при равном — второй (очередь этого устройства главнее ответа сервера, как у MV)
export function chooseNewer(a, b) {
  if (!a) return b;
  if (!b) return a;
  return (Number(b.updatedAt) || 0) >= (Number(a.updatedAt) || 0) ? b : a;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timeoutSignal = (ms) => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

/**
 * base — адрес сейвов из конфигурации страницы ('/saves/<ключ записи>'), id — игра, who — человек (не владелец): его очередь
 * в браузере отдельно, хранилище страницы общее у людей одного браузера.
 * onState(state): 'offline' — сеть не ответила, сейв в очереди; 'lost' — и в очередь не влез (localStorage полон), держим
 * в памяти вкладки; 'conflict' — на сервере новее, наш ушёл в историю; 'error' — сервер не принял (вход истёк и т. п.)
 */
export function createSaveSync({ base, id, who = '', fetchImpl = (...a) => fetch(...a), storage = globalThis.localStorage, now = Date.now, onState = () => {}, wait = sleep } = {}) {
  const QUEUE_KEY = `_rpg_offline_queue_${who ? who + '_' : ''}${id}`;
  const url = (name) => `${base}/${encodeURIComponent(id)}${name ? '/' + encodeURIComponent(name) : ''}`;
  // То, что не влезло в localStorage: живёт, пока открыта вкладка
  const memQueue = {};
  const inflight = new Set();
  const track = (p) => { inflight.add(p); const done = () => inflight.delete(p); p.then(done, done); return p; };
  const state = (s) => { try { onState(s); } catch { /* показ — не наша забота */ } };

  const getQueue = () => {
    try {
      const q = JSON.parse(storage?.getItem(QUEUE_KEY) || '{}');
      return q && typeof q === 'object' && !Array.isArray(q) ? q : {};
    } catch { return {}; }
  };
  const saveQueue = (q) => {
    try {
      if (Object.keys(q).length) storage.setItem(QUEUE_KEY, JSON.stringify(q));
      else storage.removeItem(QUEUE_KEY);
      return true;
    } catch { return false; }
  };
  // Очередь вместе с памятью, только наши ключи (у MV-игры с тем же id могли остаться свои — их не трогаем)
  const pending = () => {
    const all = {};
    const q = getQueue();
    for (const k of Object.keys(q)) if (RGSS_SAVE_FILE_RE.test(k)) all[k] = q[k];
    for (const k of Object.keys(memQueue)) all[k] = chooseNewer(all[k], memQueue[k]);
    return all;
  };
  // Отправлено — из очереди вон, если там за это время не легло новее
  const settle = (name, payload) => {
    const q = getQueue();
    if (q[name] && (Number(q[name].updatedAt) || 0) <= payload.updatedAt) { delete q[name]; saveQueue(q); }
    if (memQueue[name] && memQueue[name].updatedAt <= payload.updatedAt) delete memQueue[name];
  };

  // Один POST с повторами при обрыве сети. Ответ сервера (даже 403) — не повод повторять: значит, дошло
  async function post(name, payload) {
    const body = JSON.stringify(payload);
    const init = (keepalive) => ({
      method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body,
      ...(keepalive ? { keepalive: true } : {}), signal: timeoutSignal(POST_TIMEOUT_MS),
    });
    let last;
    for (let i = 0; i <= POST_RETRY_MS.length; i++) {
      try {
        // Малое тело — с keepalive (уйдёт и при закрытии страницы); браузер его отклонил (предел на всё в полёте) — тот же
        // запрос сразу без него
        if (body.length < KEEPALIVE_MAX) {
          try { return await fetchImpl(url(name), init(true)); } catch (e) { last = e; }
        }
        return await fetchImpl(url(name), init(false));
      } catch (e) {
        last = e;
        if (i < POST_RETRY_MS.length) await wait(POST_RETRY_MS[i]);
      }
    }
    throw last;
  }

  async function send(name, payload, inStorage) {
    let res;
    try { res = await post(name, payload); } catch {
      state(inStorage ? 'offline' : 'lost');
      return false;
    }
    // 403 с сервера игр — страница HTML: не разбирается, запись остаётся в очереди
    const out = await res.json().catch(() => null);
    if (!res.ok) { state('error'); return false; }
    settle(name, payload);
    if (out && out.kept === 'server') state('conflict');
    return true;
  }

  async function remove(name) {
    delete memQueue[name];
    const q = getQueue();
    if (q[name]) { delete q[name]; saveQueue(q); }
    // Удаление без сети в очередь не встаёт: слот вернётся с сервера при следующем открытии (игры RGSS удаляют сейвы редко)
    try {
      await fetchImpl(url(name), { method: 'DELETE', credentials: 'same-origin', cache: 'no-store', signal: timeoutSignal(POST_TIMEOUT_MS) });
    } catch { state('offline'); }
  }

  // Изменившиеся файлы от обёртки: [{ name, data: Uint8Array | null }]; null — файл удалён
  function push(files) {
    const all = [];
    for (const f of files || []) {
      if (!f || !RGSS_SAVE_FILE_RE.test(f.name || '')) continue;
      if (f.data == null) { all.push(track(remove(f.name))); continue; }
      const payload = { value: toBase64(f.data), updatedAt: now() };
      // Сначала в очередь: оборвись запрос — сейв не пропадёт
      const q = getQueue();
      q[f.name] = payload;
      const stored = saveQueue(q);
      if (stored) delete memQueue[f.name];
      else { memQueue[f.name] = payload; state('lost'); }
      all.push(track(send(f.name, payload, stored)));
    }
    return Promise.all(all);
  }

  // Дослать всё, что ждёт в очереди (сеть вернулась, страница открылась)
  function resend() {
    const all = pending();
    const q = getQueue();
    return Promise.all(Object.keys(all).map((k) => track(send(k, all[k], !!q[k]))));
  }

  // Сейвы для старта: сервер + очередь, кто новее. Новое из очереди сразу уходит на сервер. Не вышло за несколько попыток —
  // отказ (страница спросит человека: повторить или играть без них)
  async function load() {
    let saves = null;
    let last;
    for (let i = 0; i <= LOAD_RETRY_MS.length && !saves; i++) {
      try {
        const res = await fetchImpl(`${url('')}?_t=${now()}`, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: timeoutSignal(GET_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`saves: HTTP ${res.status}`);
        saves = await res.json();
        if (!saves || typeof saves !== 'object' || Array.isArray(saves)) throw new Error('saves: bad answer');
      } catch (e) {
        saves = null;
        last = e;
        if (i < LOAD_RETRY_MS.length) await wait(LOAD_RETRY_MS[i]);
      }
    }
    if (!saves) throw last || new Error('saves: no answer');
    const merged = {};
    for (const k of Object.keys(saves)) {
      const v = saves[k];
      if (RGSS_SAVE_FILE_RE.test(k) && v && typeof v.value === 'string') merged[k] = { value: v.value, updatedAt: Number(v.updatedAt) || 0 };
    }
    // Очередь досылаем всю, как MV: что старее сервера, сервер положит в историю (conflict), а не поверх
    const local = pending();
    for (const k of Object.keys(local)) merged[k] = chooseNewer(merged[k], local[k]);
    if (Object.keys(local).length) resend();
    return toFiles(merged);
  }

  // Только очередь этого устройства — «Играть без них», когда сервер не ответил
  const queued = () => toFiles(pending());

  // Ждать всё, что в пути, но не дольше ms (рамка библиотеки ждёт ответа на уход 6 с)
  function flush(ms = 4000) {
    return Promise.race([Promise.allSettled([...inflight]), sleep(ms)]).then(() => undefined);
  }

  return { load, queued, push, resend, flush };
}

function toFiles(map) {
  const out = [];
  for (const name of Object.keys(map).sort()) {
    const v = map[name];
    if (!v || typeof v.value !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(v.value)) continue;
    let data;
    try { data = fromBase64(v.value); } catch { continue; }
    out.push({ name, data, mtime: Number(v.updatedAt) || 0 });
  }
  return out;
}
