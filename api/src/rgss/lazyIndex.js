// Игры RGSS (XP / VX / VX Ace) «файлами по запросу»: оглавление игры, куски файлов с постоянными адресами, подсказка для
// архивов (pre), стартовый набор, фоновая догрузка и списки «что нужно карте». Маршруты — в routes/rgssPlay.js.
// Зачем: пакет целиком (2 ГБ у больших игр) качался перед каждым запуском, не держался в кэше браузера и лежал в памяти
// вкладки одним буфером (Chromium больше ~2 ГиБ не выделяет). Теперь страница плеера кладёт в файловую систему ядра узлы
// по оглавлению; байты узел берёт из памяти страницы, а нет их — синхронно с сервера, куском. Отсюда правила:
//   - кусок 256 КиБ: синхронный запрос WebKit обрывает через 10 с на весь ответ, и кусок должен успеть и на ~0,5 Мбит/с
//     (512 КиБ там шли 8,4 с одни, без очереди — проверка 11.12). Отдельный размер у звука, видео и архива (smallChunk)
//     остался для настройки: их читают потоком, и первый промах должен быть коротким;
//   - адрес куска — метка версии файла, номер куска и путь; ответ на год (immutable). Отдельный адрес на кусок, а не Range:
//     WebKit кэширует 206 только для того же Range. HTTP-кэш браузера держит такие ответы, и подменить их страница не может
//     (IndexedDB на этом адресе общий с чужими играми MV/MZ);
//   - метка — номер файла (ino), размер, mtime и размер куска: файл заменили или переписали — адрес другой, старые байты из
//     кэша на год не придут. ctime в метке нет: его меняют chmod, chown и restorecon (SELinux) без смены байтов, и браузер
//     качал бы игру заново. Ревизия папки и так в ключе адреса (routes/play.js, revOf);
//   - оглавление идёт без долгого кэша (ETag): страница спрашивает его на каждом запуске и обычно получает 304.
// Что в оглавлении, решают те же правила, что у пакета (rgssPlay.planOf, mkxpConfig.packageSkip): без exe и dll, сейвов автора
// в корне и ссылок; Game.ini и архив — под именами, которые ищет ядро; наш mkxp.json — текстом прямо в оглавлении.
// Тяжёлое (обход архива формата 1, разбор карт) — асинхронно, с пределом времени и паузой после каждой карты; итог — в
// _media/<игра>/rgss-lazy.json (запись атомарная), чтобы после перезапуска сервера не повторять. В папку игры не пишем ничего.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { GAMES_DIR } = require('../config/index.js');
const gameArchive = require('../services/gameArchive.js');
const mkxp = require('./mkxpConfig.js');
const rgssArchive = require('../utils/rgssArchive.js');
const { readMarshal } = require('../utils/rgssSave.js');

const MB = 1024 * 1024;
// Меняется вместе с правилами кусков, стартового набора и списков: новый номер — новые метки файлов и адрес оглавления
const LAZY_RULES = 1;
// Формат файла _media/<игра>/rgss-lazy.json
const CACHE_FORMAT = 1;
const MEMO_MS = 30e3;
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);

const DEFAULTS = {
    chunk: 256 * 1024,
    smallChunk: 256 * 1024,
    // Стартовый набор: что почти любая игра читает до титула. Больше — остальное придёт промахами
    bootBytes: 96 * MB,
    // Из System (звуки меню, музыка титула) — первые куски каждого файла, всего не больше
    systemBytes: 16 * MB,
    // Фоновая догрузка — одна на ПК и iPhone: кэш браузера держит ~1 ГБ на все сайты сразу (проверка 11.12), больше — вытеснит
    // самое нужное (Chromium выкидывает старое — стартовый набор, WebKit — вразброс)
    warmBytes: 300 * MB,
    // Список карты: с каждого файла — первые куски (музыку дальше подхватит упреждение страницы), всего не больше
    mapFileChunks: 8,
    mapListBytes: 48 * MB,
    // Разбор: карта больше — без списка; узлов Marshal — не больше (карта с тысячами событий — сотни тысяч)
    mapMaxBytes: 8 * MB,
    mapNodes: 1e6,
    // Сроки: обход архива (2 ГБ формата 1 — секунды) и все карты игры (фоном)
    archDeadlineMs: 30e3,
    mapsDeadlineMs: 180e3,
    // Фоновых запросов кусков сразу на весь сервер (заголовок X-Mimikin-Bg): синхронные промахи страница ждёт, их не держим
    bgMax: 2,
    // Кусок с чужой меткой перестраивает оглавление игры (обход папки) не чаще: иначе любой с ключом игры гонял бы обход
    // 20 тыс. файлов раз в пару секунд
    retagMs: 10e3,
};
// Счётчики — для тестов: сколько раз обходили папку, разбирали архив, строили списки карт
const state = { ...DEFAULTS, walks: 0, archParses: 0, mapBuilds: 0 };

// Только тесты: свои размеры и пределы, сброс памяти
function configure(over = {}) {
    Object.assign(state, DEFAULTS, over, { walks: 0, archParses: 0, mapBuilds: 0 });
    reset();
}

// Версия правил для адреса оглавления (mimikin-<версия>.idx): правила пакета (наш mkxp.json, шрифты) и правила кусков
const version = () => crypto.createHash('sha256').update(JSON.stringify([LAZY_RULES, mkxp.packageVersion(), state.chunk, state.smallChunk])).digest('hex').slice(0, 10);

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const tagOf = (ino, size, mtime, chunk) => sha(`${LAZY_RULES}\0${ino}\0${size}\0${mtime}\0${chunk}`).slice(0, 12);

// Карта: Data/Map001.rvdata2 (VX Ace), .rvdata (VX), .rxdata (XP)
const MAP_RE = /^data\/map(\d+)\.r[xv]data2?$/;
const SYSTEM_RE = /^data\/system\.r[xv]data2?$/;
const TILESETS_RE = /^data\/tilesets\.r[xv]data2?$/;
// До титула: Game.ini, данные без карт (первую карту добавляет complete по System), системная графика, титул, рамки окон
// (XP), шрифты игры
const isBoot = (low) => low === 'game.ini' || (low.startsWith('data/') && !MAP_RE.test(low))
    || /^graphics\/(?:system|titles\d*|windowskins)\//.test(low) || low.startsWith('fonts/');
// Порядок фоновой догрузки: то, что нужно каждой карте и каждому разговору, — раньше; дальше остальное от мелкого к крупному
const WARM_ORDER = [
    /^graphics\/tilesets\//, /^graphics\/autotiles\//, /^graphics\/characters\//, /^graphics\/faces\//, /^graphics\/system\//,
    /^graphics\/(?:parallaxes|panoramas|fogs)\//, /^graphics\/(?:battlers|battlebacks\d*)\//, /^graphics\/animations\//,
    /^audio\/se\//, /^audio\/me\//, MAP_RE,
];
// Звук, видео и архив — мелкими кусками: их читают потоком, и первый промах должен быть коротким
const smallChunked = (low, archive) => low === archive || low.startsWith('audio/') || low.startsWith('movies/');

const pause = () => new Promise((r) => setImmediate(r));

// ---------- куски ----------
const lastChunk = (f) => Math.max(0, Math.ceil(f.size / f.chunk) - 1);
const pieceBytes = (f, c) => Math.max(0, Math.min(f.chunk, f.size - c * f.chunk));

// Список кусков [номер файла, первый кусок, последний] — один вид у стартового набора, догрузки и списков карт. Повторы
// и то, что уже взято (taken), не берём; budget — предел байтов: не влезло — add отвечает false
class Pieces {
    constructor(files, taken = null) {
        this.files = files;
        this.taken = taken;
        this.seen = new Map();
        this.list = [];
        this.bytes = 0;
    }

    has(i, c) { return !!(this.seen.get(i)?.has(c) || this.taken?.has(i, c)); }

    add(i, c0, c1, budget = Infinity) {
        const f = this.files[i];
        if (!f || !f.size) return true;
        for (let c = c0; c <= Math.min(c1, lastChunk(f)); c++) {
            if (this.has(i, c)) continue;
            const n = pieceBytes(f, c);
            if (this.bytes + n > budget) return false;
            let s = this.seen.get(i);
            if (!s) this.seen.set(i, (s = new Set()));
            s.add(c);
            this.bytes += n;
            const last = this.list[this.list.length - 1];
            if (last && last[0] === i && last[2] === c - 1) last[2] = c;
            else this.list.push([i, c, c]);
        }
        return true;
    }

    // Файл целиком (или первые max кусков) — или запись архива i по её байтам
    addItem(it, budget, max = Infinity) {
        if (it.arch == null) return this.add(it.i, 0, max - 1, budget);
        if (!it.size) return true;
        const ch = this.files[it.arch].chunk;
        const end = it.off + Math.min(it.size, max === Infinity ? it.size : max * ch) - 1;
        return this.add(it.arch, Math.floor(it.off / ch), Math.floor(end / ch), budget);
    }
}

// ---------- память и диск ----------
// id → { ino, pkgv, root, ver, at, files: Promise, full: Promise }
const memo = new Map();
// метка архива → Promise оглавления архива
const archMemo = new Map();
// id → { v, json } — списки карт
const mapsMemo = new Map();
// метка архива → Buffer ответа ~pre
const preMemo = new Map();

function reset() {
    memo.clear();
    archMemo.clear();
    mapsMemo.clear();
    preMemo.clear();
}

const cacheFile = (id) => path.join(GAMES_DIR, '_media', id, 'rgss-lazy.json');
async function readCache(id) {
    try {
        const j = JSON.parse(await fsp.readFile(cacheFile(id), 'utf8'));
        return j && j.f === CACHE_FORMAT ? j : {};
    } catch { return {}; }
}
// Оглавление архива и списки карт пишут в один файл — по очереди на игру; запись через временный файл и rename
const writing = new Map();
function writeCache(id, patch) {
    const prev = writing.get(id) || Promise.resolve();
    const p = prev.then(async () => {
        const file = cacheFile(id);
        const tmp = `${file}.${process.pid}.tmp`;
        try {
            const next = { ...await readCache(id), ...patch, f: CACHE_FORMAT };
            await fsp.mkdir(path.dirname(file), { recursive: true });
            await fsp.writeFile(tmp, JSON.stringify(next));
            await fsp.rename(tmp, file);
        } catch (e) {
            await fsp.rm(tmp, { force: true }).catch(() => {});
            console.warn(`[RGSS] ${id}: кэш оглавления не записан — ${e.message}`);
        }
    });
    writing.set(id, p);
    p.finally(() => { if (writing.get(id) === p) writing.delete(id); });
    return p;
}

// ---------- оглавление ----------
// inputs() → { mkxp: Buffer, rename: Map } — наш mkxp.json и переименования (rgssPlay.packageInputs). maxAgeMs — сколько
// годится построенное: оглавлению и проверке перед запуском — 30 с, кускам — пока не попросят чужое (pieceOf).
// Возвращает { files, full } — два обещания: файлы папки (размер для /api/play) и всё оглавление.
// Вызовы на одну игру идут по очереди: страница после перезапуска сервера просит 6 кусков сразу, и без очереди каждый
// начал бы свой обход папки в 20 тыс. файлов
const preparing = new Map();
function prepare(id, info, inputs, opts) {
    const p = (preparing.get(id) || Promise.resolve()).then(() => prepareNow(id, info, inputs, opts));
    const tail = p.catch(() => {});
    preparing.set(id, tail);
    tail.then(() => { if (preparing.get(id) === tail) preparing.delete(id); });
    return p;
}
// Оглавлений в памяти — немного: у игры на 20 тыс. файлов это ~10 МБ, а играют обычно в одну-две
const MEMO_GAMES = 8;
function prepareNow(id, info, inputs, { maxAgeMs = MEMO_MS } = {}) {
    return fsp.stat(path.join(GAMES_DIR, id)).then((st) => {
        const pkgv = mkxp.packageVersion();
        const ver = version();
        const hit = memo.get(id);
        if (hit && hit.ino === st.ino && hit.pkgv === pkgv && hit.ver === ver && hit.root === info.root && Date.now() - hit.at < maxAgeMs) return hit;
        const files = walkFiles(info, inputs);
        const full = files.then((f) => complete(id, info, f));
        const entry = { ino: st.ino, pkgv, ver, root: info.root, at: Date.now(), files, full };
        // Не вышло (папку унесли посреди чтения) — в памяти не держим
        const drop = () => { if (memo.get(id) === entry) memo.delete(id); };
        files.catch(drop);
        full.catch(drop);
        memo.delete(id);
        while (memo.size >= MEMO_GAMES) memo.delete(memo.keys().next().value);
        memo.set(id, entry);
        return entry;
    });
}
const filesOf = (id, info, inputs, opts) => prepare(id, info, inputs, opts).then((e) => e.files);
const manifestOf = (id, info, inputs, opts) => prepare(id, info, inputs, opts).then((e) => e.full);

// Файлы игры по правилам пакета: [{ path, full, size, chunk, tag }], без повторов имени без учёта регистра (на Windows
// таких двух не бывает, а ядро ищет имена без регистра — какой из двух оно взяло бы, неизвестно; берём первый по порядку)
async function walkFiles(info, inputs) {
    state.walks++;
    const { mkxp: mkxpJson, rename } = await inputs();
    const plan = await gameArchive.plan(info.root, '', null, { skip: mkxp.packageSkip, rename: (name) => rename.get(name) || null });
    const archive = info.archive ? (rename.get(info.archive) || info.archive).toLowerCase() : '';
    const files = [];
    const dirs = [];
    const byLower = new Map();
    let bytes = 0;
    for (const e of plan.entries) {
        if (e.dir) { dirs.push(e.name.replace(/\/$/, '')); continue; }
        const low = e.name.toLowerCase();
        // mkxp.json в корне — наш, из памяти (свой игры пакет и так не берёт)
        if (byLower.has(low) || low === 'mkxp.json') continue;
        const chunk = smallChunked(low, archive) ? state.smallChunk : state.chunk;
        byLower.set(low, files.length);
        files.push({ path: e.name, full: e.full, size: e.size, chunk, tag: tagOf(e.ino, e.size, e.mtime, chunk) });
        bytes += e.size;
    }
    return { files, dirs, byLower, bytes, mkxp: mkxpJson.toString('utf8'), archive: archive && byLower.has(archive) ? byLower.get(archive) : -1 };
}

// Оглавление архива: из памяти, из _media или обходом (с пределом времени). Метка архива — его ключ: архив заменили — заново
function archiveOf(id, f) {
    if (archMemo.has(f.tag)) return archMemo.get(f.tag);
    const p = (async () => {
        const cached = (await readCache(id)).arch;
        if (cached && cached.tag === f.tag && Array.isArray(cached.entries) && typeof cached.preData === 'string') {
            return {
                ver: cached.ver, partial: !!cached.partial, pre: cached.pre, preData: Buffer.from(cached.preData, 'base64'),
                entries: cached.entries.map(([name, off, size, magic]) => ({ name, off, size, magic })),
            };
        }
        state.archParses++;
        const t = Date.now();
        const idx = await rgssArchive.readIndex(f.full, { deadline: t + state.archDeadlineMs });
        if (!idx) return null;
        if (idx.partial) console.warn(`[RGSS] ${id}: архив ${f.path} разобран не до конца (${idx.entries.length} файлов за ${Date.now() - t} мс)`);
        await writeCache(id, {
            arch: {
                tag: f.tag, ver: idx.ver, partial: idx.partial, pre: idx.pre, preData: idx.preData.toString('base64'),
                entries: idx.entries.map((e) => [e.name, e.off, e.size, e.magic]),
            },
        });
        return idx;
    })().catch(() => null).then((idx) => {
        // Не прочли (диск занят, файл открыт другим) — в памяти не держим: следующее оглавление попробует снова
        if (!idx && archMemo.get(f.tag) === p) archMemo.delete(f.tag);
        return idx;
    });
    if (archMemo.size >= MEMO_GAMES) archMemo.delete(archMemo.keys().next().value);
    archMemo.set(f.tag, p);
    return p;
}

// Что из игры можно взять: файлы папки ({ i }) и записи архива ({ arch, off, size, name }) по пути без учёта регистра.
// Записи архива главнее файлов папки с тем же путём — как у ядра, где архив подключён поверх папки
function itemsOf(m, arch) {
    const out = new Map();
    if (arch) {
        for (const e of arch.entries) {
            const low = e.name.toLowerCase();
            if (!out.has(low)) out.set(low, { arch: m.archive, off: e.off, size: e.size, magic: e.magic, low });
        }
    }
    m.files.forEach((f, i) => {
        const low = f.path.toLowerCase();
        if (!out.has(low)) out.set(low, { i, size: f.size, low });
    });
    return out;
}

// Байты файла игры для разбора на сервере (System, Tilesets, карты): из папки или расшифрованные из архива
async function readItem(m, it, max) {
    if (it.size > max) return null;
    if (it.arch != null) return rgssArchive.readEntry(m.files[it.arch].full, it, max);
    let fh;
    try {
        fh = await fsp.open(m.files[it.i].full, OPEN_FLAGS);
        const st = await fh.stat();
        if (!st.isFile() || st.size > max) return null;
        return await fh.readFile();
    } catch { return null; } finally { await fh?.close().catch(() => {}); }
}

// ---------- имена из данных игры ----------
// Все строки значения Marshal (карта, System, набор тайлов) — среди них имена картинок и звуков: персонажи событий, лица
// в диалогах, «Показать картинку», музыка карты. Разбирать каждую команду по номеру незачем: лишнее совпадение — лишний
// кусок в фоне, а пропуск — промах. И номера карт, куда ведут переходы (команда 201, «сразу на карту»)
function scan(value) {
    const strings = new Set();
    const maps = new Set();
    const seen = new Set();
    const stack = [value];
    while (stack.length) {
        const v = stack.pop();
        if (typeof v === 'string') { if (v.length <= 200) strings.add(v); continue; }
        if (!v || typeof v !== 'object' || seen.has(v)) continue;
        seen.add(v);
        if (v instanceof Map) { for (const [k, x] of v) stack.push(k, x); continue; }
        if (Array.isArray(v)) { for (const x of v) stack.push(x); continue; }
        if (v.ivars) {
            const iv = v.ivars;
            if (v.cls === 'RPG::EventCommand' && iv['@code'] === 201 && Array.isArray(iv['@parameters'])) {
                const [how, map] = iv['@parameters'];
                if (how === 0 && Number.isInteger(map) && map > 0) maps.add(map);
            }
            for (const k of Object.keys(iv)) stack.push(iv[k]);
            if (v.data !== undefined) stack.push(v.data);
        }
    }
    return { strings, maps };
}

// Ключ имени ресурса: путь внутри папки вида (Graphics/Characters, Audio/SE, Movies) без расширения, строчными. Так его
// пишут данные игры: «Actor1», «!Door1», «sub/Face2»
const RES_EXT = /\.(?:png|jpe?g|bmp|gif|ogg|mp3|wav|mid|midi|wma|m4a|ogv|webm|mp4|avi|mpe?g)$/;
function resKey(low) {
    const parts = low.split('/');
    let rest;
    if ((parts[0] === 'graphics' || parts[0] === 'audio') && parts.length >= 3) rest = parts.slice(2);
    else if (parts[0] === 'movies' && parts.length >= 2) rest = parts.slice(1);
    else return null;
    const name = rest.join('/');
    const dot = name.lastIndexOf('.');
    return dot > name.lastIndexOf('/') ? name.slice(0, dot) : name;
}
const wantKey = (s) => String(s).replace(/\\/g, '/').trim().toLowerCase().replace(RES_EXT, '');

function resourceIndex(items) {
    const out = new Map();
    for (const it of items.values()) {
        const key = resKey(it.low);
        if (!key) continue;
        if (!out.has(key)) out.set(key, []);
        out.get(key).push(it);
    }
    return out;
}

async function marshalOf(m, it, max) {
    const buf = it ? await readItem(m, it, max) : null;
    if (!buf) return null;
    try { return readMarshal(buf, 0, { maxNodes: state.mapNodes }).value; } catch { return null; }
}

// ---------- стартовый набор и догрузка ----------
async function complete(id, info, m) {
    const af = m.archive >= 0 ? m.files[m.archive] : null;
    const arch = af ? await archiveOf(id, af) : null;
    const items = itemsOf(m, arch);
    const res = resourceIndex(items);
    // У игры из 20 тыс. файлов каждый этап ниже — десятки мс на главном потоке: между ними отдаём очередь другим запросам
    await pause();

    // Стартовый набор: правило isBoot по файлам папки и записям архива, потом звуки и музыка из System (меню титула)
    const boot = new Pieces(m.files);
    for (const it of items.values()) if (isBoot(it.low) && !boot.addItem(it, state.bootBytes)) break;
    const sysItem = [...items.values()].find((it) => SYSTEM_RE.test(it.low));
    const system = await marshalOf(m, sysItem, 4 * MB);
    // Первая карта (start_map_id в System) — тоже: «Новая игра» читает её сразу, а в догрузке карты идут после графики, и на
    // первом запуске это всегда был синхронный промах
    const start = Number(system?.ivars?.['@start_map_id']);
    if (Number.isInteger(start) && start > 0) {
        const it = [...items.values()].find((x) => Number((MAP_RE.exec(x.low) || [])[1]) === start);
        if (it) boot.addItem(it, state.bootBytes);
    }
    if (system) {
        const budget = Math.min(state.bootBytes, boot.bytes + state.systemBytes);
        for (const s of scan(system).strings) {
            for (const it of res.get(wantKey(s)) || []) if (it.low.startsWith('audio/') || it.low.startsWith('graphics/')) boot.addItem(it, budget, 2);
        }
    }

    await pause();
    // Фоновая догрузка: по порядку WARM_ORDER, потом остальное от мелкого к крупному; без стартового набора и самого архива
    // (его куски идут по записям внутри)
    const warm = new Pieces(m.files, boot);
    const rest = [];
    const all = [...items.values()].filter((it) => it.i !== m.archive);
    const taken = new Set();
    outer: for (const re of WARM_ORDER) {
        for (const it of all) {
            if (taken.has(it) || !re.test(it.low)) continue;
            taken.add(it);
            if (!warm.addItem(it, state.warmBytes)) break outer;
        }
    }
    if (warm.bytes < state.warmBytes) {
        for (const it of all) if (!taken.has(it)) rest.push(it);
        rest.sort((a, b) => a.size - b.size);
        for (const it of rest) if (!warm.addItem(it, state.warmBytes)) break;
    }

    await pause();
    const hasMaps = [...items.values()].some((it) => MAP_RE.test(it.low));
    const body = {
        engine: info.engine,
        chunk: state.chunk,
        // Путь, размер, метка; четвёртым — размер куска, если он не chunk
        files: m.files.map((f) => (f.chunk === state.chunk ? [f.path, f.size, f.tag] : [f.path, f.size, f.tag, f.chunk])),
        dirs: m.dirs,
        inline: { 'mkxp.json': m.mkxp },
        total: m.bytes,
        // Адреса — от адреса страницы; путь — по частям через encodeURIComponent
        piece: '~f/{tag}/{c}/{path}',
        arch: af && arch ? {
            i: m.archive, ver: arch.ver, count: arch.entries.length, partial: !!arch.partial,
            pre: `~pre/${af.tag}`, preRanges: arch.pre.length, preBytes: arch.pre.reduce((a, r) => a + r[1], 0),
            // Папки внутри архива: страница повторяет их в папке сейвов, иначе движок не перезапишет файл архива во
            // вложенной папке (шапка rgss/player/rgss-player.js, «Папки игры в папке сейвов»)
            dirs: [...new Set(arch.entries.map((e) => e.name.slice(0, Math.max(0, e.name.lastIndexOf('/')))).filter(Boolean))],
        } : null,
        boot: boot.list,
        bootBytes: boot.bytes,
        warm: warm.list,
        warmBytes: warm.bytes,
    };
    const raw = JSON.stringify(body);
    await pause();
    const v = sha(raw).slice(0, 10);
    const json = JSON.stringify({ v, ...body, maps: hasMaps ? `~maps/${v}.json` : null });
    const out = { ...m, v, json, arch, items, res, hasMaps };
    // Списки карт строятся фоном сразу: страница спросит их после титула
    if (hasMaps) mapsFor(id, out, { start: true }).catch(() => {});
    return out;
}

// ---------- куски ----------
// Кусок файла по адресу ~f/<метка>/<номер>/<путь>: { buf, etag } или null (нет такого файла в оглавлении, метка не та —
// файл изменился, номер за концом). Файл открываем заново и сверяем метку по нему самому, а не по памяти
async function pieceOf(id, info, inputs, { tag, c, rel }) {
    let m = await filesOf(id, info, inputs, { maxAgeMs: Infinity });
    let i = m.byLower.get(rel.toLowerCase());
    if (i === undefined || m.files[i].tag !== tag) {
        // Оглавление в памяти старое (папку поменяли руками) — перестроить, но не чаще раза в retagMs: между ними — 404 без обхода
        m = await filesOf(id, info, inputs, { maxAgeMs: state.retagMs });
        i = m.byLower.get(rel.toLowerCase());
    }
    if (i === undefined) return null;
    const f = m.files[i];
    if (f.tag !== tag || !(c * f.chunk < f.size || (c === 0 && f.size === 0))) return null;
    let fh;
    try {
        fh = await fsp.open(f.full, OPEN_FLAGS);
        const st = await fh.stat();
        if (!st.isFile() || tagOf(st.ino, st.size, st.mtimeMs, f.chunk) !== tag) return null;
        const n = pieceBytes(f, c);
        const buf = Buffer.allocUnsafe(n);
        const { bytesRead } = n ? await fh.read(buf, 0, n, c * f.chunk) : { bytesRead: 0 };
        return bytesRead === n ? { buf, etag: `"${tag}.${c}"` } : null;
    } catch { return null; } finally { await fh?.close().catch(() => {}); }
}

// Ответ ~pre/<метка архива>: «MKPR», версия 1, число диапазонов N (uint32 LE), N раз { смещение — младшие и старшие 32 бита,
// длина } (uint32 LE), потом байты всех диапазонов подряд. Страница отдаёт ядру чтения из этих диапазонов без сети
async function preOf(id, info, inputs, tag) {
    if (preMemo.has(tag)) return preMemo.get(tag);
    const m = await manifestOf(id, info, inputs);
    if (m.archive < 0 || !m.arch || m.files[m.archive].tag !== tag) return null;
    const ranges = m.arch.pre;
    // Байты заголовков собраны тем же обходом архива и лежат вместе с его оглавлением (в памяти и в _media)
    const data = m.arch.preData;
    if (!data || data.length !== ranges.reduce((a, r) => a + r[1], 0)) return null;
    const head = Buffer.alloc(12 + 12 * ranges.length);
    head.write('MKPR', 0, 'latin1');
    head.writeUInt32LE(1, 4);
    head.writeUInt32LE(ranges.length, 8);
    ranges.forEach(([off, len], k) => {
        head.writeUInt32LE(off % 2 ** 32, 12 + 12 * k);
        head.writeUInt32LE(Math.floor(off / 2 ** 32), 16 + 12 * k);
        head.writeUInt32LE(len, 20 + 12 * k);
    });
    const buf = Buffer.concat([head, data]);
    while (preMemo.size >= 4) preMemo.delete(preMemo.keys().next().value);
    preMemo.set(tag, buf);
    return buf;
}

// ---------- списки карт ----------
// Для каждой карты: где она лежит (src: [файл, смещение, размер] — у карты из архива это место внутри архива), какие куски
// ей нужны (p: картинки событий, лица, музыка, набор тайлов — первые куски каждого файла) и куда из неё ведут переходы (n).
// Страница, увидев чтение карты, ставит её куски и карты-соседи в фоновую очередь. Строим все карты разом, фоном, одну игру
// за раз, с паузой после каждой карты и пределом времени; итог — в _media
const mapsQueue = [];
let mapsBusy = null;
const mapsWaiters = new Map();

// { status: 'ready', json } | { status: 'pending' } — start: только поставить в очередь
async function mapsFor(id, m, { start = false } = {}) {
    const hit = mapsMemo.get(id);
    if (hit && hit.v === m.v) return { status: 'ready', json: hit.json };
    const cached = (await readCache(id)).maps;
    if (cached && cached.v === m.v && typeof cached.json === 'string') {
        mapsMemo.set(id, { v: m.v, json: cached.json });
        return { status: 'ready', json: cached.json };
    }
    const key = `${id}\n${m.v}`;
    if (!mapsWaiters.has(key)) {
        mapsWaiters.set(key, true);
        mapsQueue.push({ id, m, key });
        if (!mapsBusy) mapsBusy = runMaps().finally(() => { mapsBusy = null; });
    }
    return start ? { status: 'queued' } : { status: 'pending' };
}

async function runMaps() {
    while (mapsQueue.length) {
        const { id, m, key } = mapsQueue.shift();
        try {
            const json = await buildMaps(id, m);
            mapsMemo.set(id, { v: m.v, json });
            while (mapsMemo.size > 16) mapsMemo.delete(mapsMemo.keys().next().value);
            await writeCache(id, { maps: { v: m.v, json } });
        } catch (e) {
            console.warn(`[RGSS] ${id}: списки карт не построены — ${e.message}`);
        } finally {
            mapsWaiters.delete(key);
        }
    }
}

async function buildMaps(id, m) {
    state.mapBuilds++;
    const until = Date.now() + state.mapsDeadlineMs;
    // Наборы тайлов (XP и VX Ace: у карты @tileset_id): строки каждого набора по его номеру
    const tilesets = new Map();
    const tsItem = [...m.items.values()].find((it) => TILESETS_RE.test(it.low));
    const ts = await marshalOf(m, tsItem, state.mapMaxBytes);
    if (Array.isArray(ts)) ts.forEach((t, n) => { if (t && typeof t === 'object') tilesets.set(n, scan(t).strings); });
    await pause();
    const maps = {};
    let partial = false;
    const sources = [...m.items.values()].map((it) => ({ it, n: Number((MAP_RE.exec(it.low) || [])[1]) })).filter((x) => x.n > 0).sort((a, b) => a.n - b.n);
    for (const { it, n } of sources) {
        if (Date.now() > until) { partial = true; break; }
        const src = it.arch != null ? [it.arch, it.off, it.size] : [it.i, 0, it.size];
        const value = await marshalOf(m, it, state.mapMaxBytes);
        if (!value) { maps[n] = { src, p: [], n: [] }; await pause(); continue; }
        const { strings, maps: next } = scan(value);
        const tid = value.ivars?.['@tileset_id'];
        if (Number.isInteger(tid) && tilesets.has(tid)) for (const s of tilesets.get(tid)) strings.add(s);
        const list = new Pieces(m.files);
        let full = false;
        for (const s of strings) {
            for (const x of m.res.get(wantKey(s)) || []) {
                if (!list.addItem(x, state.mapListBytes, state.mapFileChunks)) { full = true; break; }
            }
            if (full) break;
        }
        maps[n] = { src, p: list.list, n: [...next].filter((x) => x !== n).sort((a, b) => a - b) };
        // Разбор карты — на главном потоке: после каждой отдаём очередь другим запросам
        await pause();
    }
    if (partial) console.warn(`[RGSS] ${id}: списки карт — не все (${Object.keys(maps).length} из ${sources.length} за ${Math.round(state.mapsDeadlineMs / 1000)} с)`);
    return JSON.stringify({ v: m.v, partial, maps });
}

module.exports = {
    state, configure, reset, version, tagOf, prepare, filesOf, manifestOf, pieceOf, preOf, mapsFor, cacheFile, isBoot, resKey, wantKey, scan,
    LAZY_RULES, MAP_RE,
};
