// lazyFs.js — файлы игры RGSS «по запросу» в файловой системе ядра (MEMFS Emscripten), без пересборки ядра. Сервер —
// rgss/lazyIndex.js и routes/rgssPlay.js (формат оглавления, кусков, pre и списков карт описан там).
//
// Зачем: пакет целиком (у больших игр 2 ГБ) качался перед каждым «Играть», не держался в кэше браузера и лежал в памяти
// вкладки одним буфером. Здесь ядро получает папку игры, где каждый файл — узел MEMFS своего размера со своим read().
// Байты read() берёт из памяти страницы, а нет их там — синхронным запросом куска (256 КиБ, rgss/lazyIndex.js) с сервера.
//
// Почему так:
//   - синхронно. Ядро читает файлы глубоко внутри вызова Ruby, а в сборке 2 нет ни Asyncify, ни JSPI, ни потоков:
//     подождать байты внутри read() можно только синхронным XHR. Двоичное тело на главном потоке он отдаёт только текстом
//     в x-user-defined (responseType и timeout на главном потоке браузеры запрещают). Ядро сборки 3 (JSPI) ждёт иначе —
//     см. «Ожидание без остановки страницы» ниже; синхронный кусок у него — только запас для чтений не из цикла;
//   - синхронно — мало: один кусок. WebKit обрывает синхронный запрос через 10 с на весь ответ — кусок должен успеть и на
//     медленной связи. Следующие куски того же чтения просим асинхронно до синхронного запроса: пока страница стоит, они
//     идут параллельно и следующий промах берёт их из кэша браузера;
//   - синхронный запрос не должен стоять в очереди за своими же асинхронными: у браузера 6 соединений на адрес, поэтому
//     асинхронных сразу не больше asyncMax. На медленной связи (промах дольше slowMissMs) асинхронные канал уступают:
//     упреждение — после синхронного, по одному запросу, идущий фон обрываем (кусок вернётся в очередь). Иначе на ~1 Мбит/с
//     файл в 4,6 КБ шёл 8 с из 10 (проверка 11.12);
//   - read() отдаёт ядру только FS.ErrnoError. Обёртка ядра (_fd_read) пропускает наверх всё остальное — игра упала бы
//     с непонятной ошибкой JS. Кусок не пришёл (1–2 повтора) — EIO, а странице — onTrouble: она скажет человеку, какой
//     файл не дошёл (без адресов: в них ключ доступа);
//   - что уже пришло, держит память страницы (LRU по байтам, давно не читанное вытесняется первым) и HTTP-кэш браузера:
//     адрес куска постоянный, ответ на год. Своё хранилище (IndexedDB) на этом адресе общее с чужими играми MV/MZ — они
//     могли бы подменить байты, а кэш браузера страница подменить не может. Service Worker не помог бы: синхронный XHR
//     идёт мимо него, а по http его нет вовсе;
//   - связь пропала — повторы только у первого промаха: дальше по одной попытке, пока какой-нибудь кусок не придёт. Иначе
//     игра, которая ловит ошибку чтения и читает дальше, держала бы вкладку по 30 с (WebKit) на каждый файл;
//   - до старта — стартовый набор (оглавление говорит, что почти любая игра читает до титула) и pre архива XP/VX: ядро при
//     монтировании проходит заголовки всех записей RGSSAD/RGSS2A, и без них архив на 2 ГБ скачался бы почти весь;
//   - после первой картинки — фоновая догрузка (оглавление, warm) в кэш браузера, не в память: не больше 300 МБ на игру,
//     одинаково на ПК и iPhone (кэш браузера ~1 ГБ на все сайты, больше — вытеснит самое нужное), только пока вкладка видна и
//     не было промаха последние 2 с; и списки карт: ядро прочло карту — её картинки и звук в память, соседние карты — в кэш.
//
// Ожидание без остановки страницы (ядро сборки 3, JSPI). Перед каждым чтением ядро спрашивает узел: node.lazyNeed(position,
// len) (крючок ставит mount; спрашивает library_mimikin_lazy.js из tools/rgss-core-kit/kit/jspi). null — байты в памяти,
// читай; иначе Promise: стек ядра стоит, пока он не исполнится, а страница рисует, ловит нажатия и показывает «Жду файл…»:
//   - ждём сразу все куски чтения от его начала (не больше waitSpan): одна остановка вместо нескольких; идущее упреждение
//     того же куска не дублируем;
//   - у каждого запроса — свой тайм-аут (waitTimeoutMs) и waitTries попыток с паузой; событие online обрывает паузу —
//     связь вернулась, пробуем сразу. Связь уже пропадала и с тех пор ничего не пришло — одна попытка, как у синхронного
//     промаха: игра, которая ловит ошибку чтения и читает дальше, не стояла бы на каждом файле;
//   - ждём дольше waitShowMs — onWait({ path }) странице (тихая строка и «Выйти»), кончилось — onWait(null);
//   - не дождались — Promise отклонён: ядро получает EIO, страница — onTrouble, как при синхронном промахе;
//   - пока ядро ждёт, фон молчит: канал нужен этому чтению.
//
// Модуль без страницы и без ядра: fetch, XMLHttpRequest и видимость вкладки можно подменить (lazyFs.test.mjs).

const MB = 1024 * 1024;

export const LIMITS = {
  // Стартовый набор — столько запросов сразу (как соединений у браузера на адрес)
  bootParallel: 6,
  // Упреждение: следующие куски того же файла, асинхронно в память. Читают больше — до aheadMax
  ahead: 3,
  aheadMax: 8,
  aheadQueue: 32,
  // Повторы синхронного куска после первой неудачи (связь уже пропадала и ни один кусок с тех пор не пришёл — без повторов)
  syncRetries: 2,
  // Повторы куска стартового набора; потом — пакет целиком (запасной путь)
  bootRetries: 2,
  // Асинхронно в память (упреждение, карта) — столько сразу
  fgParallel: 4,
  // Асинхронных всего (в память и фоном) — не больше: из 6 соединений браузера на адрес два всегда свободны синхронному промаху
  asyncMax: 4,
  // Промах дольше — связь медленная: асинхронные уступают канал синхронному (см. шапку). Обратно — когда кусок не меньше
  // fastBytes пришёл быстрее трети этого
  slowMissMs: 1500,
  fastBytes: 64 * 1024,
  // Фоновая догрузка в кэш браузера: столько сразу (сервер пускает 2 фоновых на всех), предел байтов за сессию, попыток на
  // кусок, неудач подряд до остановки (связь пропала — не долбим сервер)
  bgParallel: 2,
  warmMax: 300 * MB,
  bgTries: 3,
  bgFailStop: 8,
  // Фон молчит столько после синхронного промаха: игра сейчас читает, канал нужен ей
  quietAfterMissMs: 2000,
  // Ядро JSPI ждёт кусок (см. шапку): предел одного запроса, попыток, пауза перед повтором (растёт с номером), когда сказать
  // странице «Жду файл…», сколько байт чтения ждать за одну остановку. Худший случай до EIO — около 50 с, но страница живая,
  // и «Выйти» работает
  waitTimeoutMs: 15e3,
  waitTries: 3,
  waitPauseMs: 1000,
  waitShowMs: 2000,
  waitSpan: 2 * MB,
  // Вкладка скрыта — фон стоит; проверяем снова через столько (и сразу по visibilitychange)
  hiddenCheckMs: 1000,
  // 429 без Retry-After
  busyMs: 30e3,
  // Списки карт: пока сервер строит — 202 и Retry-After (нет его — mapsWaitMs); столько попыток
  mapsTries: 18,
  mapsWaitMs: 10e3,
  // Соседних карт за раз — в кэш браузера
  neighbours: 4,
  // Одна и та же карта снова — не раньше (игра читает карту много раз подряд мелкими чтениями)
  mapRepeatMs: 5000,
  // Память страницы под куски: телефон и планшет — меньше (вкладке iPhone на всё ~1,7–2,5 ГБ, ядро берёт ~1 ГБ)
  budgetPhone: 160 * MB,
  budgetDesktop: 512 * MB,
  // Списку карты в память — не больше этой доли памяти; остальное — в кэш браузера
  mapShare: 4,
  // Память — не меньше стартового набора и этого запаса: иначе набор вытеснял бы сам себя ещё до старта
  bootSlack: 32 * MB,
};

// Коды ошибок Emscripten (нумерация WASI)
const EIO = 29;
const EPERM = 63;
const ENODEV = 43;
const INDEX_NAME = 'mimikin.idx';
// Номер куска в ключе: до 2^20 кусков на файл (256 ГиБ при кусках 256 КиБ)
const KEY_SPAN = 2 ** 20;

// Память под куски по устройству: iPhone, iPad (и iPadOS, который зовёт себя Mac), Android, мало памяти по deviceMemory
export function defaultBudget(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent || '');
  const phone = /iPhone|iPad|iPod|Android/i.test(ua) || (/Macintosh/.test(ua) && Number(nav?.maxTouchPoints) > 1)
    || (Number(nav?.deviceMemory) > 0 && Number(nav.deviceMemory) <= 4);
  return phone ? LIMITS.budgetPhone : LIMITS.budgetDesktop;
}

// Путь из оглавления — только вниз от папки игры: «..», абсолютные пути и «\» не кладём в файловую систему ядра
const safePath = (p) => typeof p === 'string' && p.length > 0 && p.length <= 1024 && !p.startsWith('/')
  && p.split('/').every((s) => s && s !== '.' && s !== '..' && !s.includes('\\') && !s.includes('\0'));

// Ошибка, после которой страница берёт пакет целиком: оглавление или стартовый набор недоступны. lost — какой файл не дошёл
// и почему (как у onTrouble): пакет не помог — страница скажет это человеку, а не текст ошибки
const fallback = (why, lost) => Object.assign(new Error(`${INDEX_NAME}: ${why}`), { fallback: true }, lost ? { lost } : {});
// Файл до старта не дошёл, и пакет не поможет: метка не та — игра на сервере изменилась после оглавления
const changed = (why, path) => Object.assign(new Error(`${INDEX_NAME}: ${why}`), { lost: { path, status: 404, kind: 'changed' } });

// Текст x-user-defined → байты: каждый знак несёт один байт в младших 8 битах
function bytesOf(text) {
  const out = new Uint8Array(text.length);
  for (let k = 0; k < text.length; k++) out[k] = text.charCodeAt(k) & 0xff;
  return out;
}

/**
 * Игра файлами по запросу. opts.index — адрес оглавления от адреса страницы (config.lazy.index; в нём нет ключа).
 * Необязательно: base (адрес страницы), budget (байтов памяти под куски), onTrouble({ path, status, kind }) — кусок не
 * пришёл (kind 'network' — связь, 'changed' — файл на сервере изменился), onWait({ path } | null) — ядро JSPI ждёт файл
 * дольше waitShowMs и когда перестало, log(строка), visible() — вкладка видна, fetch, XMLHttpRequest, now, limits,
 * online (откуда ждать событие online; по умолчанию globalThis) — для тестов.
 */
export function createLazyGame(opts) {
  const L = { ...LIMITS, ...(opts.limits || {}) };
  const base = opts.base || globalThis.location?.href;
  const doFetch = opts.fetch || ((...a) => globalThis.fetch(...a));
  const XHR = opts.XMLHttpRequest || globalThis.XMLHttpRequest;
  const now = opts.now || (() => performance.now());
  const visible = opts.visible || (() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const log = (line) => { try { opts.log?.(line); } catch { /* журнал не главное */ } };
  const abs = (rel) => new URL(rel, base).href;

  let FS = null;
  let idx = null;
  let files = [];
  const lower = new Map();
  let budget = Number(opts.budget) > 0 ? Number(opts.budget) : defaultBudget();
  const ctl = new AbortController();
  let stopped = false;
  let active = false;

  // ---- память: куски по ключу, порядок Map — давность чтения (первый — давно не читанный) ----
  const store = new Map();
  let held = 0;
  const key = (i, c) => i * KEY_SPAN + c;
  const pieceSize = (f, c) => Math.max(0, Math.min(f.ch, f.s - c * f.ch));
  const lastChunk = (f) => Math.max(0, Math.ceil(f.s / f.ch) - 1);
  const put = (k, data) => {
    if (store.has(k)) return;
    store.set(k, data);
    held += data.length;
    while (held > budget && store.size > 1) {
      const [old, d] = store.entries().next().value;
      store.delete(old);
      held -= d.length;
      st.evicted++;
    }
    if (held > st.peak) st.peak = held;
  };
  const touch = (k) => {
    const d = store.get(k);
    if (d) { store.delete(k); store.set(k, d); }
    return d;
  };

  const st = {
    reads: 0, hits: 0, preHits: 0, misses: 0, missMs: 0, missMax: 0, syncBytes: 0, aheadBytes: 0, mapBytes: 0,
    warmBytes: 0, bootBytes: 0, bootMs: 0, evicted: 0, peak: 0, failures: 0, maps: 'none', mapsEntered: 0,
    waits: 0, waitMs: 0, waitMax: 0, waitBytes: 0,
  };
  let failure = null;
  let failureAt = -Infinity;
  let lastMissAt = -Infinity;
  // Связь пропала (синхронный кусок не пришёл) и с тех пор не пришло ни одного куска; связь медленная (см. LIMITS.slowMissMs)
  let netDown = false;
  let slow = false;
  // Сколько ожиданий ядра JSPI идёт сейчас (фон в это время молчит)
  let coreWaits = 0;
  // Может ли ядро сейчас ждать (mount, opts.canWait): стек ядра — promising (кадр цикла или main). Нет — промах не запускает
  // запрос: ядро ответит узлу «ждать нельзя» (2), и кусок возьмёт синхронное чтение. Иначе тот же кусок качался бы дважды,
  // а брошенный Promise отклонился бы без обработчика и уже успел бы пометить связь упавшей
  let canWait = null;

  // ---- pre архива: отсортированные диапазоны и их байты ----
  let pre = null;
  let archI = -1;
  function parsePre(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    if (u8.length < 12 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'MKPR' || dv.getUint32(4, true) !== 1) throw new Error('pre');
    const n = dv.getUint32(8, true);
    const off = new Float64Array(n);
    const len = new Uint32Array(n);
    const at = new Float64Array(n);
    let p = 12 + 12 * n;
    for (let k = 0; k < n; k++) {
      off[k] = dv.getUint32(12 + 12 * k, true) + dv.getUint32(16 + 12 * k, true) * 2 ** 32;
      len[k] = dv.getUint32(20 + 12 * k, true);
      at[k] = p;
      p += len[k];
      if (k && off[k] < off[k - 1] + len[k - 1]) throw new Error('pre order');
    }
    if (p !== u8.length) throw new Error('pre size');
    return { n, off, len, at, data: u8 };
  }
  // Номер диапазона pre, где лежит position, или -1
  function preRange(position) {
    let lo = 0;
    let hi = pre.n - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pre.off[mid] <= position) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found >= 0 && position < pre.off[found] + pre.len[found] ? found : -1;
  }

  // ---- оглавление ----
  function parseIndex(j) {
    if (!j || typeof j !== 'object' || !Array.isArray(j.files) || typeof j.piece !== 'string') throw fallback('bad index');
    const chunk = Number(j.chunk);
    if (!Number.isInteger(chunk) || chunk <= 0 || chunk > 16 * MB) throw fallback('bad chunk');
    files = [];
    lower.clear();
    for (const row of j.files) {
      const [p, s, tag, ch = chunk] = Array.isArray(row) ? row : [];
      if (!safePath(p) || !Number.isSafeInteger(s) || s < 0 || !/^[0-9a-f]{12}$/.test(String(tag))
        || !Number.isInteger(ch) || ch <= 0 || ch > 16 * MB) throw fallback('bad file');
      const low = p.toLowerCase();
      if (lower.has(low)) throw fallback('duplicate file');
      const enc = p.split('/').map(encodeURIComponent).join('/');
      const [head, tail] = j.piece.replace('{tag}', () => tag).replace('{path}', () => enc).split('{c}');
      if (tail === undefined) throw fallback('bad piece');
      lower.set(low, files.length);
      files.push({ p, s, ch, head, tail, ahead: -1 });
    }
    const inline = j.inline && typeof j.inline === 'object' ? j.inline : {};
    for (const [name, text] of Object.entries(inline)) {
      if (!safePath(name) || typeof text !== 'string' || lower.has(name.toLowerCase())) throw fallback('bad inline');
    }
    const dirs = Array.isArray(j.dirs) ? j.dirs.filter(safePath) : [];
    const ranges = (list) => (Array.isArray(list) ? list : []).filter((r) => Array.isArray(r) && files[r[0]]
      && Number.isInteger(r[1]) && Number.isInteger(r[2]) && r[1] >= 0 && r[2] >= r[1]);
    const arch = j.arch && files[j.arch.i] && typeof j.arch.pre === 'string' ? j.arch : null;
    idx = { v: String(j.v || ''), inline, dirs, boot: ranges(j.boot), warm: ranges(j.warm), arch, maps: typeof j.maps === 'string' ? j.maps : null };
    archI = arch ? arch.i : -1;
  }
  const urlOf = (i, c) => abs(files[i].head + c + files[i].tail);
  const expand = (list, out = []) => {
    for (const [i, c0, c1] of list) for (let c = c0; c <= Math.min(c1, lastChunk(files[i])); c++) out.push([i, c]);
    return out;
  };

  // ---- сеть ----
  // Синхронный кусок: { data } или { status } (0 — сеть, обрыв, таймаут WebKit)
  function syncGet(i, c) {
    try {
      const xhr = new XHR();
      xhr.open('GET', urlOf(i, c), false);
      xhr.overrideMimeType('text/plain; charset=x-user-defined');
      xhr.send(null);
      if (xhr.status !== 200) return { status: xhr.status };
      const data = bytesOf(xhr.responseText || '');
      return data.length === pieceSize(files[i], c) ? { data } : { status: -1 };
    } catch {
      return { status: 0 };
    }
  }
  const httpError = (res) => Object.assign(new Error(`HTTP ${res.status}`), { status: res.status, retryAfter: Number(res.headers?.get?.('Retry-After')) || 0 });
  // Асинхронный кусок; bg — фоновый (заголовок, не адрес: адрес должен совпасть с синхронным, иначе кэш браузера мимо)
  async function getPiece(i, c, bg, signal = ctl.signal) {
    const res = await doFetch(urlOf(i, c), { credentials: 'same-origin', signal, ...(bg ? { headers: { 'X-Mimikin-Bg': '1' } } : {}) });
    if (!res.ok) throw httpError(res);
    const data = new Uint8Array(await res.arrayBuffer());
    if (data.length !== pieceSize(files[i], c)) throw new Error('short piece');
    // Кусок пришёл — связь есть: следующий промах снова с повторами
    netDown = false;
    return data;
  }

  // ---- асинхронно в память: упреждение и карта ----
  const inflight = new Map();
  const aheadQ = [];
  let mapQ = [];
  let fgActive = 0;
  function startFg(i, c, kind) {
    const k = key(i, c);
    fgActive++;
    const p = getPiece(i, c, false)
      .then((data) => { put(k, data); st[kind === 'map' ? 'mapBytes' : 'aheadBytes'] += data.length; })
      // Не пришло — не беда: понадобится, возьмёт синхронный промах (или ожидание ядра JSPI)
      .catch(() => {})
      // Ждущее ядро могло не дождаться этого запроса и поставить свой — его запись не трогаем
      .finally(() => { if (inflight.get(k) === p) inflight.delete(k); fgActive--; pump(); });
    inflight.set(k, p);
  }
  function ahead(i, c, end) {
    const f = files[i];
    const last = lastChunk(f);
    if (c >= last || f.ahead === c) return;
    f.ahead = c;
    const want = Math.min(last, c + Math.min(L.aheadMax, Math.max(L.ahead, Math.floor((end - 1) / f.ch) - c)));
    for (let a = c + 1; a <= want; a++) {
      const k = key(i, a);
      if (!store.has(k) && !inflight.has(k)) aheadQ.push([i, a]);
    }
    // Связь медленная, а игра читает дальше — старое упреждение уже не нужно: важнее то, что читают сейчас
    if (aheadQ.length > L.aheadQueue) aheadQ.splice(0, aheadQ.length - L.aheadQueue);
    pump();
  }

  // ---- фон: соседние карты и догрузка — в кэш браузера ----
  let bgOn = false;
  let bgStopped = false;
  let bgActive = 0;
  let bgFails = 0;
  let bgUntil = 0;
  let nearQ = [];
  let warmQ = [];
  const bgDone = new Set();
  // Идущие фоновые запросы: на медленной связи промах их обрывает (dropBg)
  const bgRunning = new Set();
  let timer = 0;
  const later = (ms) => {
    if (timer || stopped) return;
    timer = setTimeout(() => { timer = 0; pump(); }, Math.max(50, ms));
  };
  function startBg(item) {
    const [i, c] = item;
    const k = key(i, c);
    const own = new AbortController();
    bgActive++;
    bgDone.add(k);
    bgRunning.add(own);
    getPiece(i, c, true, own.signal).then((data) => {
      st.warmBytes += data.length;
      bgFails = 0;
    }, (e) => {
      bgDone.delete(k);
      if (stopped) return;
      // Оборвали ради промаха — кусок не потерян и не считается неудачей
      if (own.signal.aborted) { warmQ.unshift(item); return; }
      if (e.status === 429 || e.status === 503) {
        // Сервер занят чужим фоном — ждём, кусок не теряем
        bgUntil = now() + (e.retryAfter ? e.retryAfter * 1000 : L.busyMs);
        warmQ.unshift(item);
        return;
      }
      if (e.status === 404) { bgStopped = true; log('[lazy] background stopped: the game changed on the server'); return; }
      item[2] = (item[2] || 0) + 1;
      if (item[2] < L.bgTries) warmQ.push(item);
      if (++bgFails >= L.bgFailStop) { bgStopped = true; log('[lazy] background stopped: no connection'); }
    }).finally(() => { bgActive--; bgRunning.delete(own); pump(); });
  }
  // Медленная связь, игра ждёт кусок: фон — только догрузка в кэш, его байты подождут
  function dropBg() {
    for (const own of bgRunning) own.abort();
  }

  function pump() {
    if (stopped) return;
    const room = () => fgActive + bgActive < L.asyncMax;
    while (fgActive < (slow ? 1 : L.fgParallel) && room() && (aheadQ.length || mapQ.length)) {
      const kind = aheadQ.length ? 'ahead' : 'map';
      const [i, c] = kind === 'ahead' ? aheadQ.shift() : mapQ.shift();
      const k = key(i, c);
      if (store.has(k) || inflight.has(k)) continue;
      startFg(i, c, kind);
    }
    if (!bgOn || bgStopped) return;
    const t = now();
    if (!visible()) { later(L.hiddenCheckMs); return; }
    const wait = Math.max(bgUntil - t, lastMissAt + L.quietAfterMissMs - t, coreWaits > 0 ? L.quietAfterMissMs : 0);
    if (wait > 0) { later(wait); return; }
    while (bgActive < (slow ? 1 : L.bgParallel) && room() && st.warmBytes < L.warmMax && (nearQ.length || warmQ.length)) {
      const item = nearQ.length ? nearQ.shift() : warmQ.shift();
      const k = key(item[0], item[1]);
      if (bgDone.has(k) || store.has(k) || inflight.has(k)) continue;
      startBg(item);
    }
  }
  const onVisible = () => pump();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);

  // ---- списки карт ----
  // i файла → [[смещение, конец, номер карты]] по возрастанию (у карт из архива — места внутри архива)
  let mapsByFile = null;
  let mapsData = null;
  let lastMap = { n: 0, at: -Infinity };
  const sleep = (ms) => new Promise((r) => { const id = setTimeout(r, ms); ctl.signal.addEventListener('abort', () => { clearTimeout(id); r(); }, { once: true }); });
  async function loadMaps() {
    if (!idx.maps) return;
    st.maps = 'waiting';
    for (let n = 0; n < L.mapsTries && !stopped; n++) {
      let res;
      try { res = await doFetch(abs(idx.maps), { credentials: 'same-origin', signal: ctl.signal }); } catch { await sleep(L.mapsWaitMs); continue; }
      if (res.status === 202) { const ra = Number(res.headers?.get?.('Retry-After')); await sleep(ra > 0 ? ra * 1000 : L.mapsWaitMs); continue; }
      if (!res.ok) { st.maps = `HTTP ${res.status}`; return; }
      let j;
      try { j = await res.json(); } catch { st.maps = 'bad'; return; }
      const by = new Map();
      for (const [no, m] of Object.entries(j?.maps || {})) {
        const src = m?.src;
        if (!Array.isArray(src) || !files[src[0]]) continue;
        if (!by.has(src[0])) by.set(src[0], []);
        by.get(src[0]).push([src[1], src[1] + src[2], Number(no)]);
      }
      for (const list of by.values()) list.sort((a, b) => a[0] - b[0]);
      mapsData = j.maps;
      mapsByFile = by;
      st.maps = 'ready';
      return;
    }
    if (st.maps === 'waiting') st.maps = 'timeout';
  }
  function noteMap(i, position) {
    const list = mapsByFile.get(i);
    if (!list) return;
    let lo = 0;
    let hi = list.length - 1;
    let hit = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid][0] <= position) { hit = list[mid]; lo = mid + 1; } else hi = mid - 1;
    }
    if (!hit || position >= hit[1]) return;
    const t = now();
    if (hit[2] === lastMap.n && t - lastMap.at < L.mapRepeatMs) return;
    lastMap = { n: hit[2], at: t };
    enterMap(hit[2]);
  }
  // Карту читают — её картинки и звук в память (сколько влезает в долю памяти), остальное и соседние карты — в кэш браузера.
  // Очереди не копятся, а заменяются: игра, которая читает все карты подряд (миникарта), оставит только последнюю
  function enterMap(n) {
    const m = mapsData[n];
    if (!m) return;
    st.mapsEntered++;
    const cap = budget / L.mapShare;
    let bytes = 0;
    const mem = [];
    const rest = [];
    for (const [i, c] of expand(m.p || [])) {
      const k = key(i, c);
      if (store.has(k)) continue;
      const b = pieceSize(files[i], c);
      if (bytes + b <= cap) { bytes += b; mem.push([i, c]); } else rest.push([i, c]);
    }
    mapQ = mem;
    for (const nb of (m.n || []).slice(0, L.neighbours)) {
      const x = mapsData[nb];
      if (!x || !Array.isArray(x.src)) continue;
      const [i, off, size] = x.src;
      const f = files[i];
      if (f && size > 0) for (let c = Math.floor(off / f.ch); c <= Math.floor((off + size - 1) / f.ch); c++) rest.push([i, c]);
      expand(x.p || [], rest);
    }
    nearQ = rest;
    pump();
  }

  // ---- чтение для ядра ----
  function fail(path, status, kind) {
    st.failures++;
    const info = { path, status, kind };
    failure = info;
    failureAt = now();
    log(`[lazy] ${path} not read: ${kind} (${status})`);
    try { opts.onTrouble?.(info); } catch { /* страница сама разберётся */ }
  }
  function miss(i, c, end) {
    const f = files[i];
    // Игру уже остановили (ядро дочитывает в последнем проходе) — в сеть не идём
    if (stopped) throw new FS.ErrnoError(EIO);
    lastMissAt = now();
    // Следующие куски — асинхронно и раньше синхронного: идут параллельно, пока страница стоит. Связь медленная — наоборот:
    // фон обрываем, упреждение — после (см. шапку)
    if (slow) dropBg();
    else ahead(i, c, end);
    const t = now();
    let got = null;
    let status = 0;
    const tries = netDown ? 0 : L.syncRetries;
    for (let a = 0; a <= tries && !got; a++) {
      const r = syncGet(i, c);
      if (r.data) got = r.data;
      else {
        status = r.status;
        // Метка не та — файл на сервере изменился: повтор не поможет
        if (status === 404) break;
      }
    }
    const ms = now() - t;
    st.misses++;
    st.missMs += ms;
    if (ms > st.missMax) st.missMax = ms;
    lastMissAt = now();
    if (!got) {
      if (status !== 404) netDown = true;
      fail(f.p, status, status === 404 ? 'changed' : 'network');
      throw new FS.ErrnoError(EIO);
    }
    netDown = false;
    if (ms >= L.slowMissMs) slow = true;
    else if (ms * 3 < L.slowMissMs && got.length >= L.fastBytes) slow = false;
    st.syncBytes += got.length;
    put(key(i, c), got);
    // Упреждения ещё не было (связь медленная) — сейчас; было — ahead ничего не делает
    ahead(i, c, end);
    return got;
  }
  // stream_ops.read узла: короткое чтение законно (libc дочитает сам) — отдаём до конца куска или диапазона pre
  function readAt(i, buffer, offset, length, position) {
    try {
      const f = files[i];
      st.reads++;
      if (position >= f.s || length <= 0) return 0;
      const dst = (n) => new Uint8Array(buffer.buffer, buffer.byteOffset + offset, n);
      if (pre && i === archI) {
        const r = preRange(position);
        if (r >= 0) {
          const from = pre.at[r] + (position - pre.off[r]);
          const n = Math.min(length, pre.off[r] + pre.len[r] - position);
          dst(n).set(pre.data.subarray(from, from + n));
          st.preHits++;
          if (mapsByFile) noteMap(i, position);
          return n;
        }
      }
      const c = Math.floor(position / f.ch);
      let data = touch(key(i, c));
      if (data) { st.hits++; ahead(i, c, position + length); } else data = miss(i, c, position + length);
      // Списки карты — когда сама карта уже пришла: её синхронный кусок не стоит в очереди за её же картинками
      if (mapsByFile) noteMap(i, position);
      const from = position - c * f.ch;
      const n = Math.min(length, data.length - from);
      if (n <= 0) return 0;
      dst(n).set(data.subarray(from, from + n));
      return n;
    } catch (e) {
      if (e && e.name === 'ErrnoError') throw e;
      // Своя ошибка (сбой разбора, нехватка памяти) — тоже EIO: ядро должно получить ошибку чтения, а не исключение JS
      fail(files[i]?.p || '?', -2, 'error');
      throw new FS.ErrnoError(EIO);
    }
  }

  // ---- ожидание для ядра JSPI (см. шапку «Ожидание без остановки страницы») ----
  // Пауза перед повтором: обрывается событием online (связь вернулась — пробуем сразу) и остановкой игры
  const onlineTarget = opts.online || globalThis;
  const pause = (ms) => new Promise((resolve) => {
    let id = 0;
    const done = () => {
      clearTimeout(id);
      try { onlineTarget.removeEventListener?.('online', done); } catch { /* нет такого */ }
      resolve();
    };
    id = setTimeout(done, ms);
    try { onlineTarget.addEventListener?.('online', done, { once: true }); } catch { /* нет такого */ }
    ctl.signal.addEventListener('abort', done, { once: true });
  });
  // Свой запрос куска с пределом времени: обрыв по тайм-ауту — как сбой сети (status 0)
  function timedPiece(i, c) {
    const own = new AbortController();
    const stop = () => own.abort();
    ctl.signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, L.waitTimeoutMs);
    return getPiece(i, c, false, own.signal).finally(() => {
      clearTimeout(timer);
      ctl.signal.removeEventListener('abort', stop);
    });
  }
  // Кусок для ждущего ядра: идущий запрос упреждения того же куска — дождаться (не дольше тайм-аута), иначе свой, с повтором.
  // Занят сервер (429/503) — пауза по Retry-After, но не дольше паузы повтора; 404 — файл изменился, повтор не поможет
  async function waitPiece(i, c) {
    const k = key(i, c);
    const tries = netDown ? 1 : L.waitTries;
    let err = null;
    for (let a = 0; a < tries; a++) {
      if (stopped) break;
      if (store.has(k)) return;
      const running = inflight.get(k);
      if (running) {
        let id = 0;
        await Promise.race([running, new Promise((r) => { id = setTimeout(r, L.waitTimeoutMs); })]);
        clearTimeout(id);
        if (store.has(k)) return;
      }
      if (stopped) break;
      const p = timedPiece(i, c);
      inflight.set(k, p);
      try {
        const data = await p;
        put(k, data);
        st.waitBytes += data.length;
        return;
      } catch (e) {
        err = e;
        if (stopped || e.status === 404) break;
        if (a + 1 < tries) await pause((e.status === 429 || e.status === 503) && e.retryAfter ? Math.min(e.retryAfter * 1000, L.waitPauseMs * (a + 2)) : L.waitPauseMs * (a + 1));
      } finally {
        if (inflight.get(k) === p) inflight.delete(k);
      }
    }
    throw err || Object.assign(new Error('stopped'), { status: 0 });
  }
  // Все куски чтения от c0 до c1 сразу; читать можно, когда пришёл c0 (остальные — сколько успели, недостающий потом возьмёт
  // следующее чтение)
  async function waitRead(i, c0, c1, end) {
    const f = files[i];
    const t = now();
    coreWaits++;
    st.waits++;
    lastMissAt = t;
    if (slow) dropBg();
    // Сторож страницы («не догружается») назовёт этот файл, пока ждём
    const was = game.waiting;
    game.waiting = f.p;
    let shown = false;
    const showTimer = setTimeout(() => {
      if (stopped) return;
      shown = true;
      try { opts.onWait?.({ path: f.p }); } catch { /* страница сама разберётся */ }
    }, L.waitShowMs);
    let bytes = 0;
    try {
      const jobs = [];
      for (let c = c0; c <= c1; c++) {
        if (!store.has(key(i, c))) jobs.push(waitPiece(i, c).then(() => { bytes += pieceSize(f, c); }));
      }
      const [first] = await Promise.allSettled(jobs);
      if (!store.has(key(i, c0))) {
        const e = first && first.status === 'rejected' ? first.reason : null;
        throw e || Object.assign(new Error('evicted'), { status: -2 });
      }
    } catch (e) {
      if (!stopped) {
        const status = Number(e && e.status) || 0;
        if (status !== 404) netDown = true;
        fail(f.p, status, status === 404 ? 'changed' : 'network');
      }
      throw e;
    } finally {
      clearTimeout(showTimer);
      coreWaits--;
      if (game.waiting === f.p) game.waiting = was;
      const ms = now() - t;
      st.waitMs += ms;
      if (ms > st.waitMax) st.waitMax = ms;
      lastMissAt = now();
      if (shown) { try { opts.onWait?.(null); } catch { /* страница сама разберётся */ } }
      pump();
    }
    const ms = now() - t;
    if (ms >= L.slowMissMs) slow = true;
    else if (ms * 3 < L.slowMissMs && bytes >= L.fastBytes) slow = false;
    // Игра читает дальше — следующие куски асинхронно, как после синхронного промаха
    ahead(i, c1, end);
  }
  // Вопрос ядра перед чтением: null — байты есть (или читать нечего), иначе Promise прихода первого куска. Ждать ядру сейчас
  // нельзя (canWait) — true: «байтов нет», и ничего не качаем, кусок возьмёт синхронное чтение узла. Не бросает никогда:
  // исключение ушло бы в ядро посреди чтения
  function need(i, position, len) {
    try {
      const f = files[i];
      if (stopped || !f || !(position >= 0) || position >= f.s) return null;
      if (pre && i === archI && preRange(position) >= 0) return null;
      const c0 = Math.floor(position / f.ch);
      const end = Math.min(f.s, position + Math.max(1, Number(len) || 1));
      const span = Math.max(1, Math.floor(L.waitSpan / f.ch));
      const c1 = Math.min(lastChunk(f), Math.floor((end - 1) / f.ch), c0 + span - 1);
      // Все куски чтения, а не только первый: иначе чтение, перешагнувшее границу в отсутствующий кусок, ушло бы в
      // синхронный запрос узла и замерзило вкладку. Дальше предела span не смотрим — его добирает следующий вопрос
      let all = true;
      for (let c = c0; c <= c1; c++) if (!store.has(key(i, c))) { all = false; break; }
      if (all) return null;
      // true — «ждать нельзя» (как mimikin_lazy_need при LZ.running == false): байтов нет, но ничего не качаем
      if (canWait && !canWait()) return true;
      const p = waitRead(i, c0, Math.max(c0, c1), end);
      // Отказ разбирает ядро (EIO); эта ветка только гасит «необработанный отказ», если Promise всё же бросят
      p.catch(() => {});
      return p;
    } catch {
      return null;
    }
  }
  // Крючок узла (mount): this — узел MEMFS
  function lazyNeed(position, len) { return need(this.mimikinFile, position, len); }

  const game = {
    get failure() { return failure; },
    // Кусок не дошёл не раньше ms назад — или null. Игра упала сразу после ошибки чтения — из-за неё; через минуту — уже нет
    failedWithin: (ms) => (failure && now() - failureAt <= ms ? failure : null),
    get active() { return active; },
    get stopped() { return stopped; },
    // Сколько байтов показывает загрузка до старта и какого файла ждёт (для сторожа «не догружается»)
    waiting: INDEX_NAME,

    // Оглавление, pre архива и стартовый набор — до старта ядра, в память. Отказ fallback — страница берёт пакет
    async prepare(progress = () => {}, signal) {
      if (signal) signal.addEventListener('abort', () => ctl.abort(), { once: true });
      let res;
      try {
        res = await doFetch(abs(opts.index), { credentials: 'same-origin', signal: ctl.signal });
      } catch (e) {
        if (ctl.signal.aborted) throw e;
        throw fallback('network', { path: INDEX_NAME, status: 0, kind: 'network' });
      }
      if (res.status === 413) {
        const j = await res.json().catch(() => null);
        throw Object.assign(new Error(`${INDEX_NAME}: HTTP 413`), { reason: 'rgss-too-big', params: j?.params || null });
      }
      // Сервер занят — как у пакета: страница повторит запуск сама
      if (res.status === 429 || res.status === 503) throw new Error(`${INDEX_NAME}: HTTP ${res.status}`);
      if (!res.ok) throw fallback(`HTTP ${res.status}`);
      let j;
      try { j = await res.json(); } catch { throw fallback('bad json'); }
      parseIndex(j);
      const t0 = now();
      const list = expand(idx.boot);
      const preBytes = idx.arch ? Number(idx.arch.preBytes) || 0 : 0;
      const total = list.reduce((a, [i, c]) => a + pieceSize(files[i], c), 0) + preBytes;
      budget = Math.max(budget, total + L.bootSlack);
      let loaded = 0;
      progress('game', 0, total);
      const tasks = [];
      if (idx.arch) {
        tasks.push(async () => {
          const arch = files[idx.arch.i].p;
          let r;
          try {
            r = await doFetch(abs(idx.arch.pre), { credentials: 'same-origin', signal: ctl.signal });
          } catch (e) {
            if (ctl.signal.aborted) throw e;
            throw fallback('pre network', { path: arch, status: 0, kind: 'network' });
          }
          if (r.status === 404) throw changed('pre 404', arch);
          if (!r.ok) throw fallback(`pre HTTP ${r.status}`, { path: arch, status: r.status, kind: 'network' });
          pre = parsePre(await r.arrayBuffer());
          loaded += preBytes;
          progress('game', loaded, total);
        });
      }
      for (const [i, c] of list) {
        tasks.push(async () => {
          const k = key(i, c);
          if (store.has(k)) return;
          game.waiting = files[i].p;
          for (let a = 0; ; a++) {
            try {
              put(k, await getPiece(i, c, false));
              break;
            } catch (e) {
              if (ctl.signal.aborted) throw e;
              // Метка не та: файл изменился после оглавления (или сервер его не читает) — пакет не нужен, нужен новый запуск
              if (e.status === 404) throw changed('boot 404', files[i].p);
              if (a >= L.bootRetries) throw fallback(`boot ${e.status || 0}`, { path: files[i].p, status: e.status || 0, kind: 'network' });
            }
          }
          loaded += pieceSize(files[i], c);
          progress('game', loaded, total);
        });
      }
      let next = 0;
      const worker = async () => { while (next < tasks.length) await tasks[next++](); };
      try {
        await Promise.all(Array.from({ length: L.bootParallel }, worker));
      } catch (e) {
        if (ctl.signal.aborted) throw e;
        // Сбой разбора pre и подобное — тоже пакет
        throw e && (e.fallback || e.lost) ? e : fallback(String((e && e.message) || e));
      }
      st.bootBytes = total;
      st.bootMs = Math.round(now() - t0);
      game.waiting = 'first picture';
      progress('game', total, total, true);
    },

    // Дерево игры в MEMFS под dir: папки, mkxp.json текстом, узлы файлов со своим read(). Возвращает путь, который
    // получает ядро: Game.ini (ядро монтирует его папку), а нет его — mkxp.json. o.canWait() — ядро сборки 3 сейчас может ждать
    // (Module.LZ.running); без него крючок узла запускает ожидание всегда
    mount(fs, dir, o = {}) {
      FS = fs;
      canWait = typeof o.canWait === 'function' ? o.canWait : null;
      const made = new Set();
      const mk = (d) => { if (!made.has(d)) { FS.mkdirTree(d); made.add(d); } };
      mk(dir);
      for (const d of idx.dirs) mk(`${dir}/${d}`);
      for (const [name, text] of Object.entries(idx.inline)) {
        const full = `${dir}/${name}`;
        mk(full.slice(0, full.lastIndexOf('/')));
        FS.writeFile(full, text);
      }
      // Таблицы MEMFS для файлов берём у первого узла: свои — только запись (файлы игры только для чтения, как в zip) и
      // чтение. Размер узла — usedBytes (его читают getattr и llseek); setattr не даёт его поменять
      let ops = null;
      files.forEach((f, i) => {
        const full = `${dir}/${f.p}`;
        const slash = full.lastIndexOf('/');
        mk(full.slice(0, slash));
        const node = FS.createFile(full.slice(0, slash), full.slice(slash + 1), {}, true, false);
        if (!ops) {
          const memNode = node.node_ops;
          const memStream = node.stream_ops;
          ops = {
            node: {
              getattr: memNode.getattr,
              setattr(n, attr) {
                if (attr.size !== undefined && attr.size !== n.usedBytes) throw new FS.ErrnoError(EPERM);
                memNode.setattr(n, { ...attr, size: undefined });
              },
            },
            stream: {
              llseek: memStream.llseek,
              read: (stream, buffer, offset, length, position) => readAt(stream.node.mimikinFile, buffer, offset, length, position),
              write() { throw new FS.ErrnoError(EPERM); },
              mmap() { throw new FS.ErrnoError(ENODEV); },
              msync() { return 0; },
            },
          };
        }
        node.node_ops = ops.node;
        node.stream_ops = ops.stream;
        node.contents = null;
        node.usedBytes = f.s;
        node.mimikinFile = i;
        // Ядро JSPI спрашивает узел перед чтением (см. шапку); ядру сборки 2 крючок не нужен и не мешает
        node.lazyNeed = lazyNeed;
      });
      active = true;
      const ini = lower.get('game.ini');
      return `${dir}/${ini !== undefined ? files[ini].p : 'mkxp.json'}`;
    },

    // После первой картинки: списки карт и фоновая догрузка
    startBackground() {
      if (!active || bgOn || stopped) return;
      bgOn = true;
      warmQ = expand(idx.warm);
      loadMaps().catch(() => {});
      pump();
    },

    stop() {
      if (stopped) return;
      stopped = true;
      ctl.abort();
      clearTimeout(timer);
      aheadQ.length = 0;
      mapQ = [];
      nearQ = [];
      warmQ = [];
      store.clear();
      held = 0;
      dropBg();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    },

    // Папки игры от её корня (с пустыми и с папками внутри архива): обёртка повторяет их в папке сейвов, см. «Папки игры
    // в папке сейвов» в шапке rgss-player.js
    dirs() {
      const inArch = idx.arch && Array.isArray(idx.arch.dirs) ? idx.arch.dirs.filter(safePath) : [];
      const out = new Set([...idx.dirs, ...inArch]);
      for (const f of files) {
        const slash = f.p.lastIndexOf('/');
        if (slash > 0) out.add(f.p.slice(0, slash));
      }
      return [...out];
    },

    stats: () => ({ ...st, held, pieces: store.size, files: files.length, budget }),
    // Строка для журнала ошибок и отчёта: промахи (остановки игры), что пришло по сети, память
    line() {
      const mb = (n) => (n / MB).toFixed(1);
      return `[lazy] files ${files.length}, boot ${mb(st.bootBytes)} MB in ${st.bootMs} ms, misses ${st.misses} (${(st.missMs / 1000).toFixed(2)} s, max ${Math.round(st.missMax)} ms, ${mb(st.syncBytes)} MB), `
        + `ahead ${mb(st.aheadBytes)} MB, map ${mb(st.mapBytes)} MB, warm ${mb(st.warmBytes)} MB, memory ${mb(held)}/${mb(budget)} MB (evicted ${st.evicted}), `
        + `maps ${st.maps}${pre ? `, pre ${pre.n}` : ''}${st.failures ? `, failed reads ${st.failures}` : ''}`
        + (st.waits ? `, waits ${st.waits} (${(st.waitMs / 1000).toFixed(2)} s, max ${Math.round(st.waitMax)} ms, ${mb(st.waitBytes)} MB)` : '');
    },
    // Для тестов: прочесть из узла i, как ядро; спросить, как ядро JSPI перед чтением
    _read: (i, buffer, offset, length, position) => readAt(i, buffer, offset, length, position),
    _need: (i, position, len) => need(i, position, len),
  };
  return game;
}
