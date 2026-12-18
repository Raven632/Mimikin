// Игры на RPG Maker XP / VX / VX Ace (движок RGSS) на сервере игр: страница плеера, файлы игры по запросу или пакет, ядро и
// его лицензии, скрипты страницы, шрифты. Подключается в createGameApp({ rgss }) (routes/play.js); проверку перед запуском
// (playCheck) зовёт POST /api/play (server.js).
// Файлы игры — по запросу (rgss/lazyIndex.js): оглавление, куски с постоянными адресами, подсказка для архивов XP и VX, списки
// карт. Так большая игра не качается целиком перед каждым запуском и не лежит в памяти вкладки. RGSS_LAZY=0 — по-старому,
// одним пакетом (запасной путь).
// Ядро — mkxp-z, собранный в WebAssembly (rgss/core.js: только закреплённые сборки). Сборка 2 — всегда; сборка 3 (JSPI: чтение
// файла ждёт сеть без остановки страницы) — рядом, если она есть и не выключена (RGSS_JSPI=0): выбирает страница по браузеру.
// Пакет — stored zip потоком прямо из папки
// игры (services/gameArchive.js), наш mkxp.json первым файлом из памяти (rgss/mkxpConfig.js): на диск ничего не пишем, ни
// в папку игры, ни рядом. Сейвы — нынешние маршруты сервера игр (/saves/…), их шлёт страница (rgss/player/saveSync.js).
// Что игра RGSS, решают файлы папки (rgssGame.detect), а не столбец engine в базе: так запуск отдаёт игру тем же движком,
// что увидела загрузка, и папку, положенную руками, тоже.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream');
const { GAMES_DIR, SYSTEM_DIRS } = require('../config/index.js');
const { isSafeSegment } = require('../utils/validate.js');
const rgssGame = require('../utils/rgssGame.js');
const core = require('../rgss/core.js');
const mkxp = require('../rgss/mkxpConfig.js');
const lazy = require('../rgss/lazyIndex.js');
const gameArchive = require('../services/gameArchive.js');
const { sendErrorPage } = require('../utils/errorPage.js');

const PLAYER_DIR = path.join(__dirname, '..', 'rgss', 'player');
// Скрипты и стили страницы — только эти имена (package.json папки и тесты наружу не отдаём)
const PAGE_FILES = ['page.js', 'page.css', 'rgss-player.js', 'saveSync.js', 'lazyFs.js'];
const CORE_JS = 'mkxp-z_libretro.js';
const CORE_WASM = 'mkxp-z_libretro.wasm';
// Пакетов игр сразу — не больше 3 (чтение сотен МБ с диска на каждый первый запуск), ядер — не больше 8: ядро — статичный
// файл с кэшем браузера на год, двое запустивших одновременно не должны получать отказ. Архив исходников ядра (сотни МБ,
// адрес открыт без ключа) — не больше 2 сразу: его скачивают редко, а диск и канал общие с играми (зависшие — sendSource)
const RGSS_STREAMS = 3;
const CORE_STREAMS = 8;
const SOURCE_STREAMS = 2;
// Сколько пакет ждёт свободного места, прежде чем ответить 429 (тесты ставят меньше)
const state = { busyWaitMs: 30e3 };
const MEMO_MS = 30e3;
const MB = 1024 * 1024;
// Файлы по запросу (по умолчанию) или пакет целиком (RGSS_LAZY=0)
const lazyOn = () => String(process.env.RGSS_LAZY ?? '').trim() !== '0';
// Ядро сборки 3 (JSPI) странице — по умолчанию, если его файлы лежат и прошли сверку; RGSS_JSPI=0 — всем сборка 2. Только с файлами
// по запросу: при пакете целиком ждать посреди игры нечего, и путь остаётся прежним
const jspiOn = () => String(process.env.RGSS_JSPI ?? '').trim() !== '0' && lazyOn();
// Сведения о сборке 3 для страницы и адресов, пока она включена и прошла сверку; иначе null
async function jspiInfo() {
    return jspiOn() && (await core.jspi.ready()) ? core.jspi.info() : null;
}
// Предел размера игры, МБ (RGSS_MAX_MB). По запросу размер игры памяти вкладки почти не стоит — по умолчанию 8 ГБ. Пакет лежит
// в памяти вкладки целиком (на телефоне у неё 1,7–2,5 ГБ на всё) — 500. Размер — по факту, по файлам папки: база отстаёт,
// когда папку докладывают руками
const maxMb = () => { const n = Number(process.env.RGSS_MAX_MB); return n > 0 ? n : (lazyOn() ? 8192 : 500); };
// Пакет при файлах по запросу — только для страницы, открытой до обновления: его предел прежний
const packageMaxMb = () => (lazyOn() ? Math.min(maxMb(), 500) : maxMb());

const RGSS_NUM = { xp: 1, vx: 2, vxace: 3 };
const isGameId = (id) => isSafeSegment(id) && !id.startsWith('.') && !SYSTEM_DIRS.includes(id);

// Точный CSP страницы плеера. В ядро вкомпилирована сеть RetroArch: connect-src 'self' — единственное, что не пускает её наружу,
// не ослаблять никогда. 'wasm-unsafe-eval' — компиляция WebAssembly (без 'unsafe-eval' для JS). frame-ancestors нет:
// библиотека открывает страницу в своей рамке
const PAGE_CSP = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    'report-uri /csp-report',
].join('; ');

// ---------- что за игра ----------
// id → { at, ino, promise }: обработчик /g/ спрашивает на каждый файл любой игры, а detect читает папки — помним 30 с
const infoMemo = new Map();
async function infoOf(id) {
    if (!isGameId(id)) return null;
    const dir = path.join(GAMES_DIR, id);
    const st = await fsp.stat(dir).catch(() => null);
    if (!st || !st.isDirectory()) return null;
    const hit = infoMemo.get(id);
    if (hit && hit.ino === st.ino && Date.now() - hit.at < MEMO_MS) return hit.promise;
    // midi — может ли игра играть MIDI (mkxpConfig.usesMidi): от него зависят звуковой шрифт в mkxp.json и системные файлы
    // Игре со своим midiSoundFont наш шрифт не нужен и не качается
    const promise = rgssGame.detect(dir)
        .then(async (i) => (i ? { ...i, midi: (await mkxp.usesMidi(i)) && !mkxp.ownSoundFont(await gameMkxpJson(i.root)) } : i))
        .catch(() => null);
    if (infoMemo.size > 2000) infoMemo.clear();
    infoMemo.set(id, { at: Date.now(), ino: st.ino, promise });
    return promise;
}

// ---------- пакет ----------
// Свой mkxp.json игры (в корне, без учёта регистра): обычный файл до 256 КБ, ссылку не открываем
async function gameMkxpJson(root) {
    const items = await fsp.readdir(root, { withFileTypes: true }).catch(() => []);
    const item = items.find((i) => i.isFile() && i.name.toLowerCase() === 'mkxp.json');
    if (!item) return null;
    let fh;
    try {
        fh = await fsp.open(path.join(root, item.name), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
        const st = await fh.stat();
        if (!st.isFile() || st.size > 256 * 1024) return null;
        return (await fh.readFile()).toString('utf8');
    } catch { return null; } finally { await fh?.close().catch(() => {}); }
}

// Ядро открывает Game.ini и архив RGSS по точному имени (src_config.cpp, src_core.cpp: execName «Game»), а PhysFS различает
// регистр. Windows — нет, и игры приходят с GAME.INI, game.rgss3a. В пакете кладём их под именами, которые ждёт ядро; архив под
// чужим именем (его узнали по первым байтам) — тоже: расширение своё, если оно из трёх известных, иначе по движку
const ARCHIVE_EXT = { xp: 'rgssad', vx: 'rgss2a', vxace: 'rgss3a' };
function canonicalNames(info) {
    const map = new Map();
    if (info.ini && info.ini !== 'Game.ini') map.set(info.ini, 'Game.ini');
    if (info.archive) {
        const ext = (/\.(rgssad|rgss2a|rgss3a)$/i.exec(info.archive) || [])[1];
        const want = `Game.${ext ? ext.toLowerCase() : ARCHIVE_EXT[info.engine]}`;
        if (info.archive !== want) map.set(info.archive, want);
    }
    return map;
}

// Наш mkxp.json игры и переименования — общие у пакета и оглавления (rgss/lazyIndex.js)
async function packageInputs(id, info) {
    // Свой mkxp.json игры и шрифты из её Fonts/: наши подмены не встают поверх того, что игра решила или привезла сама
    const [own, families] = await Promise.all([gameMkxpJson(info.root), mkxp.gameFontFamilies(info.root)]);
    return { mkxp: Buffer.from(JSON.stringify(mkxp.packageConfig(own, id, { families, midi: info.midi }))), rename: canonicalNames(info) };
}
const inputsOf = (id, info) => () => packageInputs(id, info);

// План пакета (список файлов и точная длина) — 30 с на папку: тот же план нужен проверке размера (/api/play) и отдаче
const planMemo = new Map();
async function planOf(id, info) {
    const st = await fsp.stat(path.join(GAMES_DIR, id));
    const pkgv = mkxp.packageVersion();
    const hit = planMemo.get(id);
    if (hit && hit.ino === st.ino && hit.pkgv === pkgv && hit.root === info.root && Date.now() - hit.at < MEMO_MS) return hit.promise;
    const promise = (async () => {
        const { mkxp: data, rename } = await packageInputs(id, info);
        return gameArchive.plan(info.root, '', null, { first: [{ name: 'mkxp.json', data }], skip: mkxp.packageSkip, rename: (name) => rename.get(name) || null });
    })();
    // Не вышло (папку унесли посреди чтения) — в памяти не держим
    promise.catch(() => { if (planMemo.get(id)?.promise === promise) planMemo.delete(id); });
    if (planMemo.size > 200) planMemo.clear();
    planMemo.set(id, { at: Date.now(), ino: st.ino, pkgv, root: info.root, promise });
    return promise;
}

// Поток меняет записи плана (CRC каждого файла): двум одновременным отдачам — свои копии
const copyPlan = (p) => ({ ...p, entries: p.entries.map((e) => ({ ...e })) });

// ---------- перед запуском ----------
const refusal = (error, reason, params) => ({ error, reason, ...(params ? { params } : {}) });

// Размер игры по факту (байты файлов, которые получит ядро) или null, если папку не прочесть. По запросу — по оглавлению:
// заодно оно и оглавление архива готовятся к странице, которая откроется следом
async function gameBytes(id, info) {
    if (!lazyOn()) return planOf(id, info).then((p) => p.bytes, () => null);
    const entry = await lazy.prepare(id, info, inputsOf(id, info)).catch(() => null);
    if (!entry) return null;
    entry.full.catch(() => {});
    return entry.files.then((m) => m.bytes, () => null);
}
const tooBig = (bytes, limit) => refusal(`Игра больше ${limit} МБ — такие игры на VX Ace, VX и XP пока не запускаются`, 'rgss-too-big', { size: Math.ceil(bytes / MB), limit });

// null — запускать можно (или это вовсе не игра RGSS); иначе { error, reason[, params] } для ответа 409.
// Размер — по файлам папки, а не из базы: база отстаёт, если папку докладывали руками (фон посчитал её на середине), и
// раньше «Играть» пускал, а пакет отвечал 413
async function playCheck(id, { isolated = true } = {}) {
    const info = await infoOf(id);
    if (!info) return null;
    // Без отдельного адреса игр страница с ядром (и сетью RetroArch внутри) жила бы на адресе библиотеки — не запускаем
    if (!isolated) return refusal('Игры на RPG Maker VX Ace, VX и XP запускаются только на отдельном адресе игр (GAME_ISOLATION)', 'rgss-isolation');
    if (!(await core.ready())) return refusal('Движок для игр на VX Ace, VX и XP здесь не установлен', 'rgss-core');
    const bytes = (await gameBytes(id, info)) || 0;
    if (bytes > maxMb() * MB) return tooBig(bytes, maxMb());
    return null;
}

// ---------- страница ----------
// Версия скриптов страницы для их адреса (/rgss/p/<pv>/…): 10 hex от содержимого, перепроверка не чаще раза в 10 с
let pageSeen = { at: 0, v: '' };
async function pageVersion() {
    if (Date.now() - pageSeen.at > 10e3 || !pageSeen.v) {
        const hash = crypto.createHash('sha256');
        for (const f of PAGE_FILES) hash.update(f).update('\0').update(await fsp.readFile(path.join(PLAYER_DIR, f)).catch(() => Buffer.alloc(0))).update('\0');
        pageSeen = { at: Date.now(), v: hash.digest('hex').slice(0, 10) };
    }
    return pageSeen.v;
}

const pageHeaders = (res) => {
    res.setHeader('Content-Security-Policy', PAGE_CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), bluetooth=()');
};

async function sendPage(req, res, { game, info, inject }) {
    const injected = await inject();
    if (!injected) return sendErrorPage(req, res, 403, 'denied');
    const ok = await core.ready();
    const ci = ok ? core.info() : null;
    // Сборка 3 — только вместе со сборкой 2: на ней страница остаётся, если браузер не умеет JSPI или сборка 3 не поднялась
    const cj = ci ? await jspiInfo() : null;
    const pv = await pageVersion();
    const config = {
        id: game,
        engine: info.engine,
        rgss: RGSS_NUM[info.engine],
        rtp: info.rtp,
        saveTitle: mkxp.WINDOW_TITLE,
        // Адрес как пришёл (ключ и имя игры уже закодированы): пакет лежит рядом со страницей
        package: `${req.path}mimikin-${mkxp.packageVersion()}.mkxpz`,
        // Файлы по запросу: оглавление рядом со страницей. Адрес относительный — в нём нет ключа, и в текст ошибки на странице
        // ключ отсюда не попадёт. Нет (RGSS_LAZY=0) — страница берёт пакет
        lazy: lazyOn() ? { index: `mimikin-${lazy.version()}.idx` } : null,
        // Ядра нет (сняли после /api/play) — страница скажет «движок не установлен»
        core: ci ? { js: `/rgss/core/${ci.w12}/${CORE_JS}`, wasm: `/rgss/core/${ci.w12}/${CORE_WASM}`, bytes: ci.wasmBytes } : null,
        coreJspi: cj ? { js: `/rgss/core/${cj.w12}/${CORE_JS}`, wasm: `/rgss/core/${cj.w12}/${CORE_WASM}`, bytes: cj.wasmBytes } : null,
        systemFiles: mkxp.systemFiles(info),
        saves: injected.saves,
        errors: injected.errors,
        ...(injected.who ? { who: injected.who } : {}),
    };
    const json = JSON.stringify(config).replace(/</g, '\\u003c');
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="color-scheme" content="dark"><title>Mimikin</title>
<link rel="stylesheet" href="/rgss/p/${pv}/page.css">
<script type="application/json" id="rgss-config">${json}</script>
<script type="module" src="/rgss/p/${pv}/page.js"></script>
</head><body><canvas id="screen" tabindex="-1"></canvas></body></html>`;
    pageHeaders(res);
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(html);
}

let packages = 0;
async function sendPackage(req, res, { game, info }) {
    const st = await fsp.stat(path.join(GAMES_DIR, game));
    // Версия игры — номер папки (обновление кладёт другую), правила пакета — pkgv в имени
    const etag = `"${st.ino}-${mkxp.packageVersion()}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable, no-transform');
    if (String(req.headers['if-none-match'] || '').split(',').some((x) => x.trim().replace(/^W\//, '') === etag)) return res.status(304).end();
    const p = await planOf(game, info);
    if (p.bytes > packageMaxMb() * MB) {
        res.removeHeader('ETag');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(413).json(tooBig(p.bytes, packageMaxMb()));
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(p.total));
    if (req.method === 'HEAD') return res.end();
    // Места нет — ждём его здесь до 30 с и только потом 429. На 429 страница повторяет весь запуск через 5 с, до 5 раз, и каждый
    // раз заново берёт и собирает ядро (на телефоне — секунды и память), а так ответ просто приходит позже: пятеро запустивших
    // сразу дождутся очереди за несколько минут. 30 с — меньше порога сторожа страницы (45 с без байт — «не догружается»)
    let gone = false;
    res.once('close', () => { gone = true; });
    for (const until = Date.now() + state.busyWaitMs; packages >= RGSS_STREAMS && !gone && Date.now() < until;) {
        await new Promise((r) => setTimeout(r, 250));
    }
    if (gone) return;
    if (packages >= RGSS_STREAMS) {
        res.removeHeader('Content-Length');
        res.removeHeader('ETag');
        res.setHeader('Retry-After', '5');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(429).send('');
    }
    packages++;
    let released = false;
    const release = () => { if (!released) { released = true; packages--; } };
    res.on('close', release);
    const stopWatch = gameArchive.watchIdle(res, () => res.destroy());
    pipeline(gameArchive.stream(copyPlan(p)), res, (err) => {
        stopWatch();
        release();
        if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.warn(`[RGSS] ${game}: пакет оборвался — ${err.message}`);
    });
}

// Ветка RGSS в /g/<ключ>/<игра>/… (routes/play.js): ключ уже проверен, rel — путь от GAMES_DIR. Страница, пакет; остальное — 404
async function serve(req, res, next, { rel, game, inject }) {
    const info = await infoOf(game);
    if (!info) return next();
    const sub = rel.slice(game.length);
    if (sub === '') {
        // Строку запроса (язык, адрес библиотеки, ключ записи) при переходе на «/» не теряем
        const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
        return res.redirect(`${req.path}/${query}`);
    }
    if (sub === '/') return sendPage(req, res, { game, info, inject });
    if (sub === `/mimikin-${mkxp.packageVersion()}.mkxpz`) return sendPackage(req, res, { game, info });
    if (lazyOn()) {
        if (sub === `/mimikin-${lazy.version()}.idx`) return sendIndex(req, res, { game, info });
        const m = /^\/~(f|pre|maps)\/(.+)$/.exec(sub);
        if (m && m[1] === 'f') return sendPiece(req, res, { game, info, rest: m[2] });
        if (m && m[1] === 'pre') return sendPre(req, res, { game, info, rest: m[2] });
        if (m && m[1] === 'maps') return sendMaps(req, res, { game, info, rest: m[2] });
    }
    return res.status(404).send('');
}

// ---------- файлы по запросу ----------
// Ответы без кэша (отказ, «ещё строится», файл изменился) — чтобы браузер не держал их под адресом с кэшем на год
const noStore = (res) => { res.removeHeader('ETag'); res.setHeader('Cache-Control', 'no-store'); return res; };
const matches = (req, etag) => String(req.headers['if-none-match'] || '').split(',').some((x) => x.trim().replace(/^W\//, '') === etag);
const immutable = (res, etag, { transform = false } = {}) => {
    res.setHeader('ETag', etag);
    // private: адрес с ключом человека; no-transform — compression() сервера игр не жмёт картинки и звук ещё раз
    // (JSON списков карт — пусть жмёт)
    res.setHeader('Cache-Control', `private, max-age=31536000, immutable${transform ? '' : ', no-transform'}`);
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
};

// Оглавление: JSON (формат — rgss/lazyIndex.js, complete), без долгого кэша, с ETag: на каждом запуске страница
// спрашивает его заново и получает 304, пока игра не изменилась. Больше предела — 413 с числами, как отказ /api/play
async function sendIndex(req, res, { game, info }) {
    let m;
    try { m = await lazy.manifestOf(game, info, inputsOf(game, info)); } catch { return noStore(res).status(404).send(''); }
    if (m.bytes > maxMb() * MB) return noStore(res).status(413).json(tooBig(m.bytes, maxMb()));
    const etag = `"${m.v}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (matches(req, etag)) return res.status(304).end();
    res.type('application/json; charset=utf-8');
    res.send(m.json);
}

// Кусок файла: ~f/<метка 12 hex>/<номер куска>/<путь из оглавления>. Тело — байты как есть, кэш на год. Метка не та (файл
// изменился после оглавления), путь не из оглавления (exe, сейвы автора), номер за концом — 404 без кэша: страница
// перечитывает оглавление. Фоновые запросы (заголовок X-Mimikin-Bg: 1) — не больше lazy.state.bgMax сразу на сервер,
// иначе 429 и Retry-After: синхронный промах ждёт вся страница, его не держим
let bgActive = 0;
async function sendPiece(req, res, { game, info, rest }) {
    const m = /^([0-9a-f]{12})\/(\d{1,7})\/(.+)$/.exec(rest);
    if (!m) return noStore(res).status(404).send('');
    const [tag, c, rel] = [m[1], Number(m[2]), m[3]];
    if (matches(req, `"${tag}.${c}"`)) { immutable(res, `"${tag}.${c}"`); return res.status(304).end(); }
    const bg = req.get('x-mimikin-bg') === '1';
    if (bg && bgActive >= lazy.state.bgMax) {
        res.setHeader('Retry-After', '30');
        return noStore(res).status(429).send('');
    }
    if (bg) bgActive++;
    let got;
    try { got = await lazy.pieceOf(game, info, inputsOf(game, info), { tag, c, rel }); } catch { got = null; } finally { if (bg) bgActive--; }
    if (!got) return noStore(res).status(404).send('');
    immutable(res, got.etag);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(got.buf.length));
    res.end(got.buf);
}

// Подсказка для архива: ~pre/<метка архива>. Двоичный ответ (формат — lazyIndex.preOf), кэш на год по метке
async function sendPre(req, res, { game, info, rest }) {
    if (!/^[0-9a-f]{12}$/.test(rest)) return noStore(res).status(404).send('');
    const etag = `"pre.${rest}"`;
    if (matches(req, etag)) { immutable(res, etag); return res.status(304).end(); }
    const buf = await lazy.preOf(game, info, inputsOf(game, info), rest).catch(() => null);
    if (!buf) return noStore(res).status(404).send('');
    immutable(res, etag);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(buf.length));
    res.end(buf);
}

// Списки карт: ~maps/<версия оглавления>.json. Строятся фоном: ещё не готовы — 202 { pending: true } и Retry-After; оглавление
// уже другое — 404 (страница перечитает оглавление); готовы — JSON с кэшем на год (версия в адресе)
async function sendMaps(req, res, { game, info, rest }) {
    const v = (/^([0-9a-f]{10})\.json$/.exec(rest) || [])[1];
    if (!v) return noStore(res).status(404).send('');
    let m;
    try { m = await lazy.manifestOf(game, info, inputsOf(game, info)); } catch { return noStore(res).status(404).send(''); }
    if (m.v !== v) return noStore(res).status(404).send('');
    const out = await lazy.mapsFor(game, m).catch(() => ({ status: 'pending' }));
    if (out.status !== 'ready') {
        res.setHeader('Retry-After', '10');
        return noStore(res).status(202).json({ pending: true });
    }
    immutable(res, `"maps.${v}"`, { transform: true });
    res.type('application/json; charset=utf-8');
    res.send(out.json);
}

// ---------- ядро, лицензии, скрипты страницы, шрифты ----------
let coreStreams = 0;
function routes(app) {
    // Ядро и файлы рядом с ним: адрес с хешем сборки (<w12> — первые 12 hex sha256 wasm), кэш на год. Сборка 2 или 3 — по хешу.
    // Не та сборка, ядро не прошло проверку или сборка 3 выключена — 404
    app.get(/^\/rgss\/core\/([0-9a-f]{12})\/(.+)$/, async (req, res) => {
        const [w12, name] = [req.params[0], req.params[1]];
        const b2 = (await core.ready()) ? core.info() : null;
        const b3 = b2 && b2.w12 !== w12 ? await jspiInfo() : null;
        const ci = [b2, b3].find((c) => c && c.w12 === w12);
        if (!ci) return res.status(404).send('');
        const build = ci === b2 ? core : core.jspi;
        if (name === CORE_JS) {
            res.type('text/javascript; charset=utf-8');
            return res.sendFile(ci.js, { maxAge: '365d', immutable: true });
        }
        if (name === CORE_WASM) return sendWasm(req, res, ci);
        // Архив исходников этой сборки (GPL): свой, если администратор его положил, иначе — переадресация на копию в релизе
        // GitHub (core.sourceUrl). Имя сверяется строкой целиком, путь — из core
        if (name === core.sourceName(ci.w12)) return sendSource(req, res, build, ci.w12);
        // Папка LICENSES/ — списком имён: SOURCE.md (на него ссылается «О программе») говорит «лицензии — в LICENSES/», и без
        // списка тексты нашёл бы только тот, кто знает имена файлов. Список — те же ключи белого списка, не чтение папки
        if (name === 'LICENSES/') {
            const names = [...ci.extra.keys()].filter((k) => k.startsWith('LICENSES/'));
            res.type('text/plain; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return res.send(`License texts of the parts of this engine build (each at ./<name>):\n\n${names.map((k) => k.slice(9)).join('\n')}\n`);
        }
        // SOURCE.md, BUILD-INFO.txt, VERSIONS.txt, LICENSES/<файл> — где исходники и под какими лицензиями части (GPL).
        // Только по белому списку из core.info(): имя из адреса на диск не идёт
        const file = ci.extra.get(name);
        if (!file) return res.status(404).send('');
        res.type('text/plain; charset=utf-8');
        return res.sendFile(file, { maxAge: '1d' });
    });

    // Скрипты и стили страницы. Версия в адресе не та (страницу открыли до обновления, а скрипт просит после) — нынешний файл,
    // но без долгого кэша: иначе под старым адресом навсегда лёг бы новый файл
    app.get(/^\/rgss\/p\/([0-9a-f]{10})\/([\w.-]+)$/, async (req, res) => {
        const name = req.params[1];
        if (!PAGE_FILES.includes(name)) return res.status(404).send('');
        const fresh = req.params[0] === await pageVersion();
        res.type(name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.sendFile(path.join(PLAYER_DIR, name), fresh ? { maxAge: '365d', immutable: true } : { cacheControl: false, headers: { 'Cache-Control': 'no-cache' } });
    });

    // Шрифты подмены (mkxpConfig.fonts) и тексты их лицензий (OFL и Apache требуют отдавать лицензию вместе со шрифтом):
    // только найденные файлы из таблицы
    app.get(/^\/rgss\/fonts\/([\w.-]+)$/, (req, res) => {
        const name = req.params[0];
        const f = mkxp.fonts().find((x) => x.file === name);
        if (f) {
            res.type('font/ttf');
            return res.sendFile(f.full, { maxAge: '7d' });
        }
        const lic = mkxp.fonts().find((x) => x.license && x.license === name);
        if (!lic) return res.status(404).send('');
        res.type('text/plain; charset=utf-8');
        res.sendFile(lic.licenseFull, { maxAge: '1d' });
    });

    // Звуковой шрифт для MIDI и его лицензия (GPL-2: текст отдаём вместе с файлом). Имя в адресе — не путь: только то, что
    // найдено в таблице. Адрес страницы несёт размер файла (?v=), заменят файл — адрес другой, поэтому кэш на год
    app.get(/^\/rgss\/soundfonts\/([\w.-]+)$/, (req, res) => {
        const name = req.params[0];
        const full = mkxp.soundfont();
        if (full && name === mkxp.SOUNDFONT_FILE) {
            res.type('audio/x-soundfont');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            return res.sendFile(full, { maxAge: '365d', immutable: true });
        }
        if (!full || !/^TimGM6mb\.(?:LICENSE|copyright)\.txt$/.test(name)) return res.status(404).send('');
        res.type('text/plain; charset=utf-8');
        res.sendFile(path.join(path.dirname(full), name), { maxAge: '1d' });
    });
}

// Архив исходников ядра — как есть, для скачивания; Range и HEAD (докачка сотен МБ) умеет sendFile. dotfiles: папка по
// умолчанию — _media/.rgss-core-source, а sendFile иначе отказал бы пути с точкой.
// Места два, ключа нет: зависшую загрузку (ни байта 5 минут, gameArchive.watchIdle) закрываем, иначе двое на паузе держали бы
// архив закрытым для всех до перезапуска. Медленный, но живой клиент место держит — это касается только архива, не ядра и игр.
// Своего архива нет — 302 на копию (core.sourceUrl) с адресом и текстом: ссылка из SOURCE.md работает у любой установки, места
// не занимает. Без кэша: положат свой архив — отдаём его сразу. Копии для этой сборки нет (своя сборка без RGSS_SOURCE_URL) — 404
let sourceStreams = 0;
async function sendSource(req, res, build, w12) {
    const src = await build.sourceArchive();
    if (!src) {
        const url = core.sourceUrl(w12);
        if (!url) return res.status(404).send('');
        noStore(res).type('text/plain; charset=utf-8').location(url);
        return res.status(302).send(`The complete source code of this engine build: ${url}\n`);
    }
    if (sourceStreams >= SOURCE_STREAMS) {
        res.setHeader('Retry-After', '30');
        return res.status(503).send('');
    }
    sourceStreams++;
    let released = false;
    const stopWatch = gameArchive.watchIdle(res, () => res.destroy());
    const release = () => { if (!released) { released = true; sourceStreams--; stopWatch(); } };
    res.on('close', release);
    res.type('application/gzip');
    res.attachment(src.name);
    res.sendFile(src.file, { maxAge: '1d', dotfiles: 'allow' }, (err) => {
        release();
        if (err && !res.headersSent) res.status(err.status || 404).send('');
    });
}

// wasm — только готовым .gz как есть: все браузеры с WebAssembly понимают gzip, а распаковка 42 МБ на каждый запрос грузила
// бы процессор, общий с играми. no-transform — чтобы compression() сервера игр не взялся жать его ещё раз
function sendWasm(req, res, ci) {
    res.setHeader('Vary', 'Accept-Encoding');
    if (!req.acceptsEncodings('gzip')) return res.status(406).send('');
    if (coreStreams >= CORE_STREAMS) {
        res.setHeader('Retry-After', '5');
        return res.status(503).send('');
    }
    res.setHeader('Content-Type', 'application/wasm');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(ci.gzBytes));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable, no-transform');
    if (req.method === 'HEAD') return res.end();
    coreStreams++;
    let released = false;
    const release = () => { if (!released) { released = true; coreStreams--; } };
    res.on('close', release);
    pipeline(fs.createReadStream(ci.wasmGz), res, (err) => {
        release();
        if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.warn(`[RGSS] ядро не отдано: ${err.message}`);
    });
}

module.exports = { infoOf, playCheck, serve, routes, state, lazyOn, jspiOn, maxMb, packageMaxMb, PAGE_CSP, RGSS_STREAMS, CORE_STREAMS, SOURCE_STREAMS };
