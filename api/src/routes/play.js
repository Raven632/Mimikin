const express = require('express');
const rateLimit = require('express-rate-limit');
const { errorTail } = require('../utils/asyncRoutes.js');
const compression = require('compression');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');
const audioService = require('../services/audio.js');
const { findGameFolder } = require('../utils/archive.js');
const { isSafeSegment } = require('../utils/validate.js');
const { sendErrorPage } = require('../utils/errorPage.js');
const { GAMES_DIR, SYSTEM_DIRS } = require('../config/index.js');
const { endingsTotal } = require('../utils/endings.js');
const { deviceOf } = require('../services/gameErrors.js');
const { MAX_MARKS, MAX_SHOTS } = require('../utils/marks.js');
const { rigRoutes } = require('./rigFrame.js');

// Игры — на своём адресе (порт GAME_PORT), отдельно от библиотеки. Код игры — чужой: её скачали с
// форума или с сайта репаков. На адресе библиотеки он работал бы с вашим входом и мог бы позвать
// её API — скачать базу, удалить игры. Так же itch.io запускает игры с отдельного домена. Здесь у
// игры нет ни входа библиотеки, ни её API: только свои файлы и свои сейвы, по ключу в адресе
// (/g/<ключ>/<игра>/…). Ключ — подпись имени игры ключом сессии: выход из библиотеки меняет и его.
// Библиотека открывает игру в рамке на весь экран (frontend GameFrame) и отвечает на её сообщения
// только с этого адреса.
//
// Заодно игре закрыта связь с чужими сайтами (Content-Security-Policy): игры работают без сети, а
// собирать и отправлять куда-то данные ей незачем. Что заблокировано — в журнал ([CSP])

// rev — «ревизия» папки игры (номер папки на диске, revOf): обновление, патч или возврат прежней
// версии кладут на место другую папку, и у файлов игры меняется адрес. Поэтому файлы можно
// кэшировать надолго: старый кэш после обновления просто не пригодится
//
// Адрес файлов владельца — gameKey, один на игру. Строка подписи сменена один раз (play → play2): до учётных записей ключ был общим
// на всех и без входа, и тот, у кого он мог остаться, не должен открывать игры, которые потом закрыли. Ничего долговечного на
// значении ключа не держится: его выдаёт каждый запуск (POST /api/play), сейвы и моменты лежат по id игры
function gameKey(secret, id, rev = '') {
    return crypto.createHmac('sha256', String(secret)).update(`play2\n${id}${rev ? `\n${rev}` : ''}`).digest('hex').slice(0, 32);
}

// Адрес файлов человека (не владельца): его id и подпись «эти файлы — ему». Свой у каждого, поэтому доступ проверяется на каждом
// файле (createGameApp, mayOpen) и закрытая игра перестаёт открываться со следующего запроса, без кэша. Привязан к человеку, а не
// ко входу: так браузер не скачивает большую игру заново после каждого входа
const PERSON_KEY = /^(u[0-9a-f]{16})([0-9a-f]{32})$/;
function personKey(secret, uid, id, rev = '') {
    return uid + crypto.createHmac('sha256', String(secret)).update(`file\n${uid}\n${id}\n${rev}`).digest('hex').slice(0, 32);
}
const sameKey = (want, got) => {
    const a = Buffer.from(want);
    const b = Buffer.from(String(got || ''));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Ключ сессии для записей игры (сейвы, моменты, «путь», ошибки): 16 hex id входа и 32 hex подписи «эта игра у этого входа».
// Адрес файлов (gameKey) один на всех и живёт годами в кэше браузера; кто пишет — определяет только этот ключ, он
// приходит в ?s= при запуске (frontend launchGame) и подставляется в страницу игры. Пока выход закрывает вход — закрывается и он
const SESSION_KEY = /^([0-9a-f]{16})([0-9a-f]{32})$/;
function sessionKey(secret, sid, id) {
    return sid + crypto.createHmac('sha256', String(secret)).update(`play\n${sid}\n${id}`).digest('hex').slice(0, 32);
}
// Подпись сходится — id входа, иначе null. Что вход ещё жив, проверяет вызывающий
function sessionIdOf(secret, key, id) {
    const m = SESSION_KEY.exec(String(key || ''));
    if (!m) return null;
    const want = Buffer.from(sessionKey(secret, m[1], id));
    const got = Buffer.from(String(key));
    return crypto.timingSafeEqual(got, want) ? m[1] : null;
}

// Перевод игры (services/translate.js): включённый язык и подстановка перевода в data/*.json. Задаёт
// server.js; без него — игры как есть
let translation = { langOf: async () => '', overlay: async () => null, langs: [] };
function setTranslation(t) { translation = t; }

// Включённый перевод — тоже часть «ревизии»: у переведённой игры другой адрес, и браузер не возьмёт из
// кэша оригинальные файлы (и наоборот). Сам перевод, пока игра идёт, адрес не меняет
async function revOf(id) {
    let rev;
    try { rev = String((await fsp.stat(path.join(GAMES_DIR, id))).ino); } catch { return ''; }
    const lang = await translation.langOf(id).catch(() => '');
    return lang ? `${rev}:tl-${lang}` : rev;
}

// Какие ключи ещё подходят к игре: той же папки, с любым языком перевода или без. Перевод включили или
// выключили, пока игра открыта, — её адрес по-прежнему годится: иначе следующие файлы и, главное,
// сохранения получали бы 403, и прогресс пропал бы молча. Данные она с этого момента получает уже по
// нынешнему языку. Новый запуск — уже с новым адресом (кэш браузера не смешает оригинал и перевод)
async function revsOf(id) {
    let rev;
    try { rev = String((await fsp.stat(path.join(GAMES_DIR, id))).ino); } catch { return ['']; }
    return [rev, ...(translation.langs || []).map((l) => `${rev}:tl-${l}`)];
}

function keyMatches(secret, id, key, rev = '') {
    return sameKey(gameKey(secret, id, rev), key);
}

const CSP = [
    "default-src 'self' data: blob:",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:",
    "style-src 'self' 'unsafe-inline' data: blob:",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "connect-src 'self' data: blob:",
    "worker-src 'self' data: blob:",
    "frame-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    'report-uri /csp-report',
].join('; ');

// Версия rpg-fixes.js для адреса — по содержимому его и того, что он грузит с той же версией (чит-меню, «Играть вместе»,
// призраки): без неё браузер сутки держал старое cheats.js после обновления. Не по времени файла: в образе оно меняется с каждой
// сборкой, и после любого обновления все устройства качали бы те же скрипты заново. Файлы читаем, только когда их время
// или размер другие (проверяем не чаще раза в 10 секунд)
const SCRIPTS = ['rpg-fixes.js', 'cheats.js', 'together-host.js', 'ghosts.js'].map((f) => path.join(__dirname, '..', '..', 'public', f));
let fixesSeen = { at: 0, key: '', v: '' };
async function fixesVersion() {
    if (Date.now() - fixesSeen.at > 10e3) {
        const stats = await Promise.all(SCRIPTS.map((f) => fsp.stat(f).catch(() => null)));
        const key = stats.map((st) => (st ? `${st.mtimeMs}:${st.size}` : '')).join('|');
        let v = fixesSeen.v;
        if (!v || key !== fixesSeen.key) {
            const hash = crypto.createHash('sha256');
            for (const f of SCRIPTS) hash.update(path.basename(f)).update('\0').update(await fsp.readFile(f).catch(() => Buffer.alloc(0))).update('\0');
            v = hash.digest('hex').slice(0, 12);
        }
        fixesSeen = { at: Date.now(), key, v };
    }
    return fixesSeen.v;
}

// Содержимое папок для подбора регистра — на минуту: игра просит сотни файлов из одних и тех же папок
const dirCache = new Map();
async function listDir(dir) {
    const hit = dirCache.get(dir);
    if (hit && Date.now() - hit.at < 60e3) return hit.names;
    let names = null;
    try { names = await fsp.readdir(dir); } catch { names = null; }
    if (dirCache.size > 2000) dirCache.clear();
    dirCache.set(dir, { names, at: Date.now() });
    return names;
}

// Путь rel внутри root с подобранным регистром каждой части: «audio/se/Cursor2.ogg» → «Audio/se/Cursor2.ogg».
// Не нашлась часть — дальше как есть (файла нет, ответит 404)
async function fixCase(root, rel) {
    let cur = root;
    const parts = String(rel).split(/[\\/]+/).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
        const exact = path.join(cur, parts[i]);
        if (fs.existsSync(exact)) { cur = exact; continue; }
        const low = parts[i].toLowerCase();
        const match = (await listDir(cur))?.find((n) => n.toLowerCase() === low);
        if (!match) return path.join(cur, ...parts.slice(i));
        cur = path.join(cur, match);
    }
    return cur;
}

// Путь внутри GAMES_DIR → адрес для перехода, с приставкой (/g/<ключ> или пусто)
const toUrl = (prefix, rel) => `${prefix}/${rel.split(/[\\/]/).map(encodeURIComponent).join('/')}`;

// Все карты игры одним ответом для чит-меню (data/mimikin-maps.json, cheats.js, readMaps). У больших игр карты весят
// 150–200 МБ, и почти всё это — поле data (плитки), которое меню не читает: без него в пять раз меньше. Файла на диске
// нет и не будет: в папке игры ничего не пишем, ответ живёт в памяти и только для последней игры — он сжат, но у
// большой игры это всё равно мегабайты. Обновление игры, патч или недораспакованная игра меняют файлы карт — тогда
// собираем заново (mapsStamp)
const MAPS_FILE = /(?:^|[\\/])data[\\/]mimikin-maps\.json$/i;
let mapsMemo = null;           // { dir, stamp, gz }
const mapsBuilds = new Map();  // папка → идущая сборка: запросы, пришедшие во время неё, ждут её же

// Как прочитает карту сама игра: файл ровно с тем номером, который она спросит (Map001.json, Map1000.json, а не
// Map1.json), и с точным именем, если рядом есть такое же в другом регистре. Битого файла или файла, которого уже нет,
// нет и в ответе: игра его тоже не откроет. Другая ошибка чтения (нет прав, сбой диска) — сбой всей сборки: такой ответ
// не запомнится как полный, а меню прочитает карты по одной и само скажет, что прочиталось не всё. Читаем по одному и
// ждём каждый: большая игра не должна останавливать сервер на секунды
async function buildMaps(dir, names) {
    const files = new Map();
    for (const name of names) {
        const digits = (/^map(\d+)\.json$/i.exec(name) || [])[1];
        if (digits && String(Number(digits)).padStart(3, '0') === digits && (!files.has(digits) || name === `Map${digits}.json`)) files.set(digits, name);
    }
    const parts = [];
    for (const [digits, name] of files) {
        let map = null;
        try {
            map = JSON.parse((await fsp.readFile(path.join(dir, name), 'utf8')).replace(/^\uFEFF/, ''));
        } catch (e) {
            if (e instanceof SyntaxError || e.code === 'ENOENT' || e.code === 'EISDIR') continue;
            throw e;
        }
        if (!map) continue;
        if (typeof map === 'object') delete map.data;
        parts.push(`"${Number(digits)}":${JSON.stringify(map)}`);
    }
    return promisify(zlib.gzip)(`{${parts.join(',')}}`);
}

// Отпечаток файлов карт: имя, размер, время. Одного MapInfos.json мало: патч часто меняет только MapNNN.json. Архив
// сохраняет старое время файла, поэтому смотрим все файлы, а не самое новое время. Сотни stat — миллисекунды рядом со сборкой
async function mapsStamp(dir, names) {
    const hash = crypto.createHash('sha1');
    for (const name of names) {
        if (!/^map(infos|\d+)\.json$/i.test(name)) continue;
        const st = await fsp.stat(path.join(dir, name)).catch(() => null);
        if (st) hash.update(`${name}:${st.size}:${st.mtimeMs}\n`);
    }
    return hash.digest('hex');
}

async function mapsGz(dir) {
    const names = await fsp.readdir(dir);
    const stamp = await mapsStamp(dir, names);
    if (mapsMemo && mapsMemo.dir === dir && mapsMemo.stamp === stamp) return mapsMemo.gz;
    let build = mapsBuilds.get(dir);
    if (!build) {
        build = buildMaps(dir, names).then((gz) => { mapsMemo = { dir, stamp, gz }; return gz; }).finally(() => mapsBuilds.delete(dir));
        mapsBuilds.set(dir, build);
    }
    return build;
}

async function serveMaps(req, res, dir, gameId) {
    res.setHeader('Cache-Control', 'no-cache');
    // Перевод меняет тексты, которые вход в комнату потом покажет (goRoom): такая игра читает карты по одной, с переводом
    if (await translation.langOf(gameId).catch(() => '')) return res.status(404).json({});
    if (!(await fsp.stat(dir).then((st) => st.isDirectory(), () => false))) return res.status(404).json({});
    try {
        const gz = await mapsGz(dir);
        res.vary('Accept-Encoding');
        res.type('json');
        if (!req.acceptsEncodings('gzip')) return res.send(await promisify(zlib.gunzip)(gz));
        // С этим заголовком compression() не сожмёт ответ второй раз
        res.setHeader('Content-Encoding', 'gzip');
        return res.send(gz);
    } catch (e) {
        console.error(`[Чит-меню] ${gameId}: не собрались карты:`, e.message);
        return res.status(500).json({});
    }
}

// Отдать файл игры. rel — путь от GAMES_DIR («Игра/www/js/main.js»), prefix — приставка адреса для
// переходов, inject — что вставить в index.html перед rpg-fixes.js (window.__RPG)
// cache — адрес файла меняется вместе с папкой игры (сервер игр, gameKey с rev): файлы можно держать
// в кэше браузера год и не переспрашивать. Без этого каждый запуск — сотни проверок «не изменился ли»
async function serveGameFile(req, res, next, { rel, prefix, inject, cache = false }) {
    const LONG = 'private, max-age=31536000, immutable';
    // Перевод только для экрана (rpg-fixes берёт его рядом со страницей игры): строки, которые в файлах
    // не меняются. Файла на диске нет — его собирает сервер, когда перевод включён
    if (path.basename(rel) === 'mimikin-tl.json' && translation.displayDict) {
        const gameId = rel.split(/[\\/]/)[0];
        const dict = await translation.displayDict(gameId).catch(() => null);
        if (!dict) return res.status(404).json({});
        res.setHeader('Cache-Control', 'no-cache');
        return res.json(dict);
    }
    // Перевод по ходу игры (services/translate.js, part): событие, реплика которого на экране ещё японская, —
    // «mimikin-tl/part/<Map012.E7|CE45>.json» рядом со страницей. Ответ ждёт перевода не дольше нескольких секунд
    // Заголовок X-Mimikin-Part: soon — ранний запрос (событие ещё не началось), run — игрок в этом событии сейчас
    const part = /(?:^|[\\/])mimikin-tl[\\/]part[\\/]([A-Za-z0-9.]{1,40})\.json$/.exec(rel);
    if (part && translation.part) {
        const kind = req.get('x-mimikin-part');
        const how = kind === 'soon' ? { soon: true } : kind === 'run' ? { rush: true } : {};
        const out = await translation.part(rel.split(/[\\/]/)[0], part[1], undefined, how).catch(() => null);
        res.setHeader('Cache-Control', 'no-store');
        if (!out) return res.status(404).json({});
        return res.json(out);
    }
    // Заплатка, стирающая подпись на картинке (services/pictures.js): «mimikin-tl/patch/<хэш>.png» рядом со страницей
    const patch = /(?:^|[\\/])mimikin-tl[\\/]patch[\\/]([0-9a-f]{40})\.png$/.exec(rel);
    if (patch && translation.patch) {
        const png = await translation.patch(patch[1]).catch(() => null);
        if (!png) return res.status(404).end();
        res.setHeader('Cache-Control', LONG);
        return res.type('png').send(png);
    }
    let reqPath = rel;
    let filePath = path.join(GAMES_DIR, reqPath);

    // 1. Защита от выхода за пределы папки (Path Traversal)
    const normalizedGamesDir = path.resolve(GAMES_DIR);
    const normalizedFilePath = path.resolve(filePath);
    if (normalizedFilePath !== normalizedGamesDir && !normalizedFilePath.startsWith(normalizedGamesDir + path.sep)) {
        return sendErrorPage(req, res, 403, 'denied');
    }
    if (MAPS_FILE.test(rel)) return serveMaps(req, res, await fixCase(GAMES_DIR, path.dirname(rel)), rel.split(/[\\/]/)[0]);

    try {
        // 2. Регистр букв в пути: игры собирают под Windows, где «Audio» и «audio» — одна папка, а
        //    движок просит «audio/se/…», «fonts/…». Подбираем каждую часть пути, не только имя файла:
        //    иначе у игры с папками «Audio», «Fonts» не было ни звуков, ни шрифта, и она вставала
        if (!fs.existsSync(filePath)) {
            const fixed = await fixCase(GAMES_DIR, reqPath);
            if (fixed !== filePath && path.resolve(fixed).startsWith(normalizedGamesDir + path.sep)) {
                filePath = fixed;
                reqPath = path.relative(GAMES_DIR, filePath);
            }
        }

        let stat;
        try { stat = await fsp.stat(filePath); } catch(e) {}

        // 3. Если запрошена директория - ищем исполняемый файл (index.html)
        if (stat && stat.isDirectory()) {
            // Строку запроса при переходе в папку игры не теряем: в ней язык меню (?lang=), адрес
            // библиотеки (?lib=) и отладочные ?fps, ?dev
            const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
            if (!req.path.endsWith('/')) return res.redirect(req.path + '/' + query);

            if (fs.existsSync(path.join(filePath, 'index.html'))) {
                filePath = path.join(filePath, 'index.html');
            } else if (fs.existsSync(path.join(filePath, 'www', 'index.html'))) {
                return res.redirect(req.path + 'www/' + query);
            } else {
                const deepDir = await findGameFolder(filePath);
                if (deepDir) return res.redirect(toUrl(prefix, path.relative(GAMES_DIR, deepDir)) + '/' + query);
                return sendErrorPage(req, res, 404, 'start');
            }
        }

        // 4. Звук: отдаём тот формат, который попросили
        // Формат выбирает браузер: rpg-fixes проверяет, умеет ли он Ogg. .ogg — всегда
        // настоящий Ogg (MZ на старых iOS разбирает его своим декодером). .m4a просит только
        // браузер без Ogg — если готового m4a в игре нет, перекодируем (FFmpeg, с кэшем).
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.m4a' || ext === '.ogg') {
            const base = filePath.slice(0, -4);
            // Для m4a первыми — готовые (.rpgmvm — тот же m4a, зашифрованный): их не надо перекодировать
            const pathsToTry = ext === '.m4a'
                ? [filePath, base + '.rpgmvm', base + '.ogg', base + '.rpgmvo']
                : [filePath, base + '.m4a', filePath + '_', base + '.rpgmvm', base + '.rpgmvo'];

            let sourcePath = null;
            for (const p of pathsToTry) {
                try { await fsp.access(p); sourcePath = p; break; } catch {}
            }
            // Папка игры — та, где лежит audio/: в ней data/System.json с ключом шифрования.
            // Так находится и игра в www/, и во вложенной папке
            const parts = sourcePath ? path.relative(GAMES_DIR, sourcePath).split(path.sep) : [];
            const audioAt = parts.indexOf('audio');
            const gameRoot = path.join(GAMES_DIR, ...(audioAt > 0 ? parts.slice(0, audioAt) : parts.slice(0, 1)));

            if (sourcePath && sourcePath !== filePath && ext === '.m4a') {
                try {
                    const readyPath = await audioService.ensureM4aFromSource(sourcePath, gameRoot);
                    res.type('audio/mp4');
                    res.setHeader('Cache-Control', cache ? LONG : 'public, max-age=86400');
                    return res.sendFile(readyPath, { cacheControl: false });
                } catch (err) { filePath = sourcePath; }
            } else if (sourcePath && sourcePath !== filePath && /\.(rpgmvo|rpgmvm|ogg_)$/i.test(sourcePath)) {
                // Просили обычный .ogg, а в игре только зашифрованный — отдаём расшифрованным
                try {
                    const data = await audioService.decryptRpgmvo(sourcePath, gameRoot);
                    res.type(sourcePath.endsWith('.rpgmvm') ? 'audio/mp4' : 'audio/ogg');
                    res.setHeader('Cache-Control', cache ? LONG : 'public, max-age=86400');
                    return res.send(data);
                } catch (err) { filePath = sourcePath; }
            } else if (sourcePath) {
                filePath = sourcePath;
            }
        }

        // Ролики: в сборках для Windows они только .webm, а MV на телефоне просит .mp4.
        // Если файла в нужном формате нет, отдаём другой: браузер разберёт его по содержимому
        if (ext === '.webm' || ext === '.mp4') {
            try { await fsp.access(filePath); } catch {
                const other = filePath.slice(0, -ext.length) + (ext === '.webm' ? '.mp4' : '.webm');
                try { await fsp.access(other); filePath = other; } catch {}
            }
        }

        // 5. Инъекция патчей в HTML и JS файлы игр
        let finalStat;
        try { finalStat = await fsp.stat(filePath); } catch(e) {}

        if (finalStat && finalStat.isFile()) {
            // index.html: убираем CSP самой игры и вставляем наш скрипт-эмулятор rpg-fixes.js,
            // а перед ним — что игре знать о себе (window.__RPG)
            if (filePath.endsWith('index.html')) {
                let html = await fsp.readFile(filePath, 'utf8');
                html = html.replace(/<meta[^>]+http-equiv=['"]?Content-Security-Policy['"]?[^>]*>/gi, '');
                // Ранние версии библиотеки вписывали <script src="../rpg-fixes.js"> в сам index.html игры. Файл игры не
                // трогаем, а из отданного текста убираем: по такому адресу скрипта нет — 403 и ошибка в консоли на каждый запуск
                html = html.replace(/<script[^>]+src=["'](?:\.\.\/)+rpg-fixes\.js["'][^>]*>\s*<\/script>/gi, '');
                const injected = typeof inject === 'function' ? await inject() : inject;
                if (injected === null) return sendErrorPage(req, res, 403, 'denied');
                const config = injected ? `<script>window.__RPG=${JSON.stringify(injected).replace(/</g, '\\u003c')}</script>` : '';
                // Версия rpg-fixes — время его файла: новый выкачается, прежний берётся из кэша
                html = html.replace(/(<body[^>]*>)/i, `$1${config}<script src="/rpg-fixes.js?v=${await fixesVersion()}"></script>`);
                res.setHeader('Content-Type', 'text/html');
                res.setHeader('Cache-Control', 'no-store');
                return res.send(html);
            }

            // js/plugins.js при включённом переводе — с переводом подписей и подсказок из параметров плагинов
            if (path.basename(filePath) === 'plugins.js' && path.basename(path.dirname(filePath)).toLowerCase() === 'js' && translation.overlayPlugins) {
                const gameId = reqPath.split(/[\\/]/)[0];
                const lang = await translation.langOf(gameId).catch(() => '');
                if (lang) {
                    const raw = await fsp.readFile(filePath, 'utf8');
                    const out = await translation.overlayPlugins(gameId, raw).catch((e) => {
                        console.error(`[Перевод] ${gameId}: подстановка в plugins.js не вышла — отдаём оригинал:`, e.message);
                        return null;
                    });
                    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    return res.send(out ?? raw);
                }
            }

            // JS плагины: заменяем import.meta для обхода ошибок Webpack
            if (filePath.endsWith('.js') && finalStat.size < 5 * 1024 * 1024) {
                let jsContent = await fsp.readFile(filePath, 'utf8');
                if (jsContent.includes('import.meta')) {
                    jsContent = jsContent.replace(/\bimport\.meta\b/g, "window.__import_meta");
                    res.setHeader('Content-Type', 'application/javascript');
                    if (cache) res.setHeader('Cache-Control', LONG);
                    return res.send(jsContent);
                }
            }

            // Файл реплик плагина (CSV ExternMessage, DialogFromCSVwithPic и KNS_CsvReader, сценарий TS_ADVsystem .txt/.sl) при включённом
            // переводе — с переводом (services/translate.js, externFile). Чтение чит-меню и счёта сцен (X-Mimikin-Scan) — не вход: не ждёт
            // перевода. Не такой файл этой игры — null, дальше как обычно
            const lower = filePath.toLowerCase();
            if (translation.externFile && /\.(?:csv|txt|sl)$/.test(lower)) {
                const gameId = reqPath.split(/[\\/]/)[0];
                const out = await translation.externFile(gameId, filePath, { wait: !req.get('x-mimikin-scan') }).catch((e) => {
                    console.error(`[Перевод] ${gameId}: подстановка в файл реплик плагина не вышла — отдаём оригинал:`, e.message);
                    return null;
                });
                if (out != null) {
                    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    return res.send(out);
                }
            }

            // Таблица языков плагина (ROC_MultiLanguage languages/*.json, CSV «id, jp, en…»): плагин пишет её строки в базу по номеру
            // поверх перевода — отдаём её с тем же переводом (services/translate.js, overlayTable). Не таблица — null, дальше как обычно
            if (translation.overlayTable && (lower.endsWith('.csv') || (lower.endsWith('.json') && path.basename(path.dirname(lower)) !== 'data'))) {
                const gameId = reqPath.split(/[\\/]/)[0];
                const out = await translation.overlayTable(gameId, filePath).catch((e) => {
                    console.error(`[Перевод] ${gameId}: подстановка в таблицу языков не вышла — отдаём оригинал:`, e.message);
                    return null;
                });
                if (out != null) {
                    res.setHeader('Content-Type', lower.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    return res.send(out);
                }
            }

            // Данные игры (data/*.json) при включённом переводе — с переводом. Не в кэш браузера надолго:
            // перевод прибавляется, пока в игру не играют, и следующий запуск должен его увидеть
            if (filePath.toLowerCase().endsWith('.json') && path.basename(path.dirname(filePath)).toLowerCase() === 'data') {
                const gameId = reqPath.split(/[\\/]/)[0];
                const lang = await translation.langOf(gameId).catch(() => '');
                if (lang) {
                    // Игрок вошёл на карту, пока игра переводится: эту карту и соседние — в начало очереди перевода (translate.js, want).
                    // По ходу игры (enter) карта ещё и ждёт своего перевода несколько секунд, а файлы базы при запуске — базу.
                    // Чтение карт чит-меню и фоновый счёт сцен (cheats.js, заголовок X-Mimikin-Scan) — не вход: они читают все карты
                    // по одной, и каждая записалась бы пройденной и перевелась (по ходу игры через 3 минуты — вся игра). Перевод,
                    // что уже есть, им отдаём как всем
                    const name = path.basename(filePath, path.extname(filePath));
                    if (!req.get('x-mimikin-scan')) {
                        if (translation.enter) await translation.enter(gameId, name).catch(() => false);
                        else translation.want?.(gameId, name);
                    }
                    const raw = await fsp.readFile(filePath);
                    const out = await translation.overlay(gameId, name, raw).catch((e) => {
                        console.error(`[Перевод] ${gameId}: подстановка не вышла — отдаём оригинал:`, e.message);
                        return null;
                    });
                    res.setHeader('Content-Type', 'application/json; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    return res.send(out ?? raw);
                }
            }

            if (cache) {
                res.setHeader('Cache-Control', LONG);
                return res.sendFile(filePath, { cacheControl: false });
            }
            return res.sendFile(filePath);
        }
    } catch(e) {
        // Ошибки ФС просто прокидываем дальше (к 404)
    }

    // === ПРОПАВШИЕ ФАЙЛЫ И ШРИФТЫ (404) ===
    const reqExt = path.extname(reqPath).toLowerCase();
    // 1. Сейвы и конфиги -> отдаем пустой объект, чтобы не ломать плагины
    if (['.json', '.rpgsave', '.rmmzsave'].includes(reqExt)) {
        res.setHeader('Content-Type', 'application/json');
        return res.status(404).send('{}');
    }
    // 2. Стили (шрифты) -> отдаем пустой CSS, чтобы браузер не ругался на MIME type
    if (reqExt === '.css') {
        res.setHeader('Content-Type', 'text/css');
        return res.status(404).send('');
    }
    // 3. Картинка, звук или ролик, которых нет, при включённом переводе: может, перевод задел имя файла —
    //    отдаём настоящий (services/translate.js, originalFile)
    if (translation.originalFile && ['.png', '.jpg', '.jpeg', '.webp', '.m4a', '.ogg', '.webm', '.mp4', '.rpgmvp', '.rpgmvo', '.png_', '.ogg_', '.m4a_'].includes(reqExt)) {
        const gameId = reqPath.split(/[\\/]/)[0];
        const real = await translation.originalFile(gameId, reqPath).catch(() => null);
        if (real) {
            console.warn(`[Перевод] ${gameId}: игра попросила «${path.basename(reqPath)}» — отдаём «${path.basename(real)}» (перевод задел имя файла)`);
            res.setHeader('Cache-Control', 'no-cache');
            return res.sendFile(real, { dotfiles: 'allow' }, (err) => { if (err && !res.headersSent) res.status(404).send(''); });
        }
    }
    // 4. Остальные файлы (картинки, аудио, шрифты) -> просто отдаем пустоту
    if (['.js', '.png', '.jpg', '.m4a', '.ogg', '.ttf', '.woff', '.woff2'].includes(reqExt)) {
        return res.status(404).send('');
    }
    next();
}

// «%» без двух шестнадцатеричных цифр за ним — просто знак процента. MV 1.6 раскодирует путь картинки
// перед загрузкой (ImageManager.loadNormalBitmap → Bitmap.load(decodeURIComponent(path))), и файл
// «$Hero%(8).png» (так называет кадры плагин ExtraMovementFrames) приходит с голым «%(». Express не может
// раскодировать такой адрес и отвечает 400 ещё до нашего кода — игра висит на загрузке.
// Нашли и прислали исправление в сообщении об ошибке на GitHub
function fixBarePercent(req, res, next) {
    if (req.url.includes('%')) req.url = req.url.replace(/%(?![0-9A-Fa-f]{2})/g, '%25');
    next();
}

// Путь запроса без приставки → путь от GAMES_DIR. Битая %-кодировка — null
function relFrom(urlPath) {
    try { return decodeURIComponent(urlPath).replace(/^\/+/, ''); } catch { return null; }
}

const isGameId = (id) => isSafeSegment(id) && !id.startsWith('.') && !SYSTEM_DIRS.includes(id);

// Платных запросов в час на человека и игру из самой игры: вопросов (у людей и так 40 в сутки — services/ask.js, PER_PERSON) и
// запусков «Подписать» чит-меню (повторный идёт только по неподписанному)
const ASK_PER_HOUR = 40;
const NAMES_PER_HOUR = 5;
// Сообщения игры о словах, оставшихся на экране в оригинале: в час на человека и игру. Игра шлёт не чаще раза в 20 с (до 180),
// опрос готового — раз в 15 с до 10 минут (до 240 в час при частых «ждёт»): с запасом, а цикл в чужом скрипте упрётся
const SCREEN_PER_HOUR = 400;

// Сервер игр. secret() — ключ сессии (подпись адресов), sessions — входы: { find(id), legacyOpen() }; без него (тесты) годится
// и адрес файлов, как у прежних версий. store — сейвы (utils/savestore.js), storesFor(id человека) → { saves, marks, journal }
// его личные хранилища (utils/personStores.js); без него все пишут в store, marks и journal,
// onSaved(id, key) — после записи слота (прогресс игры), onMarked(id, playtime) — после нового момента или точки
// перемотки (время игры), publicDir — где rpg-fixes.js и чит-меню
// onError(id, отчёт, User-Agent, человек) — ошибка в игре (services/gameErrors.js), marks — моменты (utils/marks.js),
// mayOpen(id человека, игра) → открыта ли ему игра (services/gameAccess.js): без него адреса файлов людей и их ключи записи не
// принимаются вовсе
// hints — «Подсказки» в меню игры (services/gameHints.js): памятки автора, найденные прохождения, заметка того, кто играет,
// «Спросить игру»
// notes — записки на карте (services/mapNotes.js): список, оставить, «помогло», убрать; без него (тесты старых вызовов) маршрутов нет
// rgss — игры RPG Maker XP / VX / VX Ace (routes/rgssPlay.js): страница плеера, пакет игры, ядро; без него такие папки — как раньше
function createGameApp({ secret, sessions = null, store, marks = null, journal = null, hints = null, notes = null, storesFor = null, onSaved = () => {}, onMarked = () => {}, onError = async () => {}, mayOpen = null, publicDir, rgss = null, rig = null }) {
    const app = express();
    app.disable('x-powered-by');
    app.use(fixBarePercent);
    app.use(compression());
    app.use((req, res, next) => {
        res.setHeader('Content-Security-Policy', CSP);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        next();
    });

    // Наши скрипты для игр — открыты: в них ничего своего
    // rpg-fixes.js с версией в адресе (?v=) — надолго, чит-меню — на сутки. together-host.js — «Играть вместе», грузится
    // только когда игру кто-то смотрит
    for (const file of ['rpg-fixes.js', 'cheats.js', 'together-host.js', 'ghosts.js']) {
        app.get(`/${file}`, (req, res) => res.sendFile(path.join(publicDir, file), req.query.v ? { maxAge: '365d', immutable: true } : { maxAge: '1d' }));
    }
    // Шрифт переведённого текста (rpg-fixes, setupTranslationFont): латиница и кириллица M PLUS Rounded 1c, OFL
    for (const file of ['mplus-rounded-1c-latin-500.woff2', 'mplus-rounded-1c-cyrillic-500.woff2']) {
        // Адрес без версии — неделя без immutable: заменённый файл дойдёт до браузеров
        app.get(`/fonts/${file}`, (req, res) => res.sendFile(path.join(publicDir, 'fonts', file), { maxAge: '7d' }));
    }
    // Шрифты окон поверх игры (rpg-fixes, setupUiLook): Fira Sans и Tiny5 — те же файлы, что у библиотеки (сборка кладёт их
    // в public/ui-fonts). Только по списку имён; файла нет (сервер без собранного сайта) — 404, окна берут системный шрифт
    app.get(/^\/ui-fonts\/((?:fira-sans-(?:latin|cyrillic)-[4-7]00|tiny5-(?:latin|cyrillic)-400)-normal\.woff2)$/, (req, res) => {
        res.sendFile(path.join(publicDir, 'ui-fonts', req.params[0]), { maxAge: '7d' }, (err) => { if (err && !res.headersSent) res.status(404).end(); });
    });

    // Что заблокировал запрет на чужие сайты. Одно и то же — не чаще раза в час
    const reported = new Map();
    app.post('/csp-report', express.json({ type: ['application/csp-report', 'application/json', 'application/reports+json'], limit: '16kb' }), (req, res) => {
        const r = req.body?.['csp-report'] || req.body?.[0]?.body || req.body || {};
        const game = relFrom(new URL(r['document-uri'] || r.documentURL || 'http://x/', 'http://x').pathname)?.split('/')[2] || '?';
        const what = `${r['violated-directive'] || r.effectiveDirective || '?'} ${r['blocked-uri'] || r.blockedURL || '?'}`;
        const key = `${game}\n${what}`;
        if (!reported.has(key) || Date.now() - reported.get(key) > 3600e3) {
            if (reported.size > 500) reported.clear();
            reported.set(key, Date.now());
            console.log(`[CSP] ${game}: заблокировано ${what}`);
        }
        res.status(204).end();
    });

    // Ключ файлов подходит к игре: владельца (gameKey) или человека (personKey) — тогда ещё и игра ему открыта, каждый раз
    const keyOpens = async (key, game) => {
        const revs = await revsOf(game);
        const who = PERSON_KEY.exec(String(key || ''));
        if (!who) return revs.some((rev) => keyMatches(secret(), game, key, rev));
        return !!mayOpen && revs.some((rev) => sameKey(personKey(secret(), who[1], game, rev), key)) && await mayOpen(who[1], game);
    };
    // Ключ из адреса: подходит к этой игре — дальше, нет — 403
    const checkKey = async (req, res, next) => {
        const { key, game } = req.params;
        if (!isGameId(game) || !(await keyOpens(key, game))) return sendErrorPage(req, res, 403, 'denied');
        next();
    };

    // Чьи хранилища: у человека за ключом сессии — свои (utils/personStores.js), у владельца — переданные. Без storesFor
    // (тесты, старые вызовы) все пишут в переданные
    const mine = (req) => (storesFor && req.who ? storesFor(req.who.userId) : { saves: store, marks, journal });

    // Кто пишет: ключ сессии (48 hex) — живой вход; адрес файлов (32 hex) — как раньше, но только пока открыто окно старой куки,
    // тогда это владелец (вкладка, открытая до обновления, продолжает сохранять). req.who — для личных данных
    const checkWriter = async (req, res, next) => {
        const { key, game } = req.params;
        if (!isGameId(game)) return sendErrorPage(req, res, 403, 'denied');
        const who = await writerOf(key, game);
        if (!who) return sendErrorPage(req, res, 403, 'denied');
        req.who = who;
        next();
    };
    async function writerOf(key, game) {
        const sid = sessions && sessionIdOf(secret(), key, game);
        if (sid) {
            const live = await sessions.find(sid).catch(() => null);
            if (!live) return null;
            // Вход жив, но игру человеку закрыли: писать в неё (и открывать страницу) уже нельзя
            if (live.userId !== 'owner' && !(mayOpen && await mayOpen(live.userId, game))) return null;
            return { sid, userId: live.userId };
        }
        if (sessions && !sessions.legacyOpen()) return null;
        return (await revsOf(game)).some((rev) => keyMatches(secret(), game, key, rev)) ? { sid: null, userId: 'owner' } : null;
    }

    // «Здесь ли эта библиотека»: страница спрашивает перед тем, как открыть рамку (launchGame.js). Порт опубликован не тот —
    // ответа нет; там другая установка — её ключ сессии другой, 403. Рамка показала бы только белую страницу. Отдельного
    // «номера установки» нет намеренно: ответ открыт любому сайту (CORS), а так он не узнаёт ничего, кроме «подходит ли ключ»
    app.get('/ready/:key/:game', (req, res, next) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'no-store');
        next();
    }, checkKey, (req, res) => res.json({ mimikin: true }));

    // Сейвы — только этой игры
    app.get('/saves/:key/:game', checkWriter, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.json(await mine(req).saves.list(req.params.game));
    });
    app.post('/saves/:key/:game/:slot', checkWriter, express.json({ limit: '50mb' }), async (req, res) => {
        if (typeof req.body?.value !== 'string') return res.status(400).json({ error: 'Bad data' });
        try {
            const slot = path.basename(req.params.slot);
            const result = await mine(req).saves.write(req.params.game, slot, req.body.value, req.body.updatedAt);
            res.json(result === 'older' ? { success: true, kept: 'server' } : { success: true });
            if (result === 'older') console.log(`[Saves] ${req.params.game}: «${slot}» на сервере новее — присланный сейв ушёл в историю`);
            if (result === 'saved') onSaved(req.params.game, slot, req.who?.userId);
        } catch (e) {
            res.status(500).json({ error: 'Server error' });
        }
    });
    // Снимок экрана к только что записанному слоту: где был, когда игра сохранилась
    app.post('/saves/:key/:game/:slot/shot', checkWriter, express.json({ limit: '1mb' }), async (req, res) => {
        const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.thumb || ''));
        if (!m || typeof mine(req).saves.writeShot !== 'function') return res.status(400).json({ error: 'bad-shot' });
        try {
            const ok = await mine(req).saves.writeShot(req.params.game, path.basename(req.params.slot), Buffer.from(m[1], 'base64'), req.body?.updatedAt);
            res.status(ok ? 200 : 400).json({ success: ok });
        } catch (e) {
            res.status(500).json({ error: 'Server error' });
        }
    });
    app.delete('/saves/:key/:game/:slot', checkWriter, async (req, res) => {
        try { await mine(req).saves.remove(req.params.game, path.basename(req.params.slot)); } catch (e) {}
        res.json({ success: true });
    });

    // Моменты этой игры: список, сейв момента, снимок и новый момент (rpg-fixes, setupSceneMarks)
    if (marks) {
        app.get('/marks/:key/:game', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Marks-Limit', String(MAX_MARKS));
            res.setHeader('X-Shots-Limit', String(MAX_SHOTS));
            res.json(await mine(req).marks.list(req.params.game));
        });
        // Путь к нынешнему состоянию игры: from — последняя точка его истории; лента показывает его как «Это прохождение»
        app.get('/marks/:key/:game/trail/:from', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            res.json({ trail: await mine(req).marks.trail(req.params.game, req.params.from) });
        });
        app.get('/marks/:key/:game/:id', checkWriter, async (req, res) => {
            const value = await mine(req).marks.value(req.params.game, req.params.id);
            if (value === null) return res.status(404).json({ error: 'not-found' });
            res.setHeader('Cache-Control', 'no-store');
            res.json({ value });
        });
        app.get('/marks/:key/:game/:id/thumb', checkWriter, async (req, res) => {
            const file = await mine(req).marks.thumb(req.params.game, req.params.id);
            if (!file) return res.status(404).end();
            res.sendFile(file, { maxAge: '1d' });
        });
        // Ответ на выбор — к точке «перед выбором» (плёнка покажет, что ответили)
        app.post('/marks/:key/:game/:id/answer', checkWriter, express.json({ limit: '4kb' }), async (req, res) => {
            const ok = await mine(req).marks.setAnswer(req.params.game, req.params.id, String(req.body?.answer ?? ''), req.body?.cancel === true);
            res.status(ok ? 200 : 404).json({ success: ok });
        });
        // «Оставить» точку перемотки прямо в игре
        app.post('/marks/:key/:game/:id/keep', checkWriter, async (req, res) => {
            const result = await mine(req).marks.keep(req.params.game, req.params.id);
            res.status(result.error ? (result.error === 'too-many' ? 409 : 404) : 200).json(result);
        });
        // Плашка после P: «Подписать» и «Отменить» (в корзину, как в библиотеке)
        app.patch('/marks/:key/:game/:id', checkWriter, express.json({ limit: '4kb' }), async (req, res) => {
            if (typeof req.body?.label !== 'string') return res.status(400).json({ error: 'bad-label' });
            res.status((await mine(req).marks.rename(req.params.game, req.params.id, req.body.label)) ? 200 : 404).json({ success: true });
        });
        app.delete('/marks/:key/:game/:id', checkWriter, async (req, res) => {
            // Код игры чужой, а корзины в окне нет: убираем только свежий момент или кадр (плашка после P), остальное — 409
            const row = (await mine(req).marks.list(req.params.game)).find((m) => m.id === req.params.id);
            if (row && !((row.kind === 'mark' || row.kind === 'shot') && Date.now() - row.at < 2 * 60 * 1000)) return res.status(409).json({ success: false });
            const done = await mine(req).marks.remove(req.params.game, req.params.id);
            // Закреплённая точка не убирается
            res.status(done === 'pinned' ? 409 : done ? 200 : 404).json({ success: done === true });
        });
        // Закрепить точку перед необратимым выбором: сама не стирается (utils/marks.js, pin)
        app.post('/marks/:key/:game/:id/pin', checkWriter, async (req, res) => {
            const result = await mine(req).marks.pin(req.params.game, req.params.id);
            res.status(result.error ? 404 : 200).json(result);
        });
        app.post('/marks/:key/:game', checkWriter, express.json({ limit: '60mb' }), async (req, res) => {
            try {
                const result = await mine(req).marks.create(req.params.game, req.body || {});
                if (!result.error) onMarked(req.params.game, req.body?.playtime, req.who?.userId);
                // «Где вышли» — строкой в журнале: по docker logs видно, долетает ли точка с iPhone, когда вкладку выгружают
                if (!result.error && req.body?.kind === 'auto' && req.body?.why === 'exit') {
                    const kb = Math.round((Number(req.get('content-length')) || 0) / 1024);
                    console.log(`[Где вышли] ${req.params.game}: ${req.body.mid === true ? 'посреди сцены' : 'на карте'}, ${deviceOf(req.get('user-agent') || '', !!req.body.standalone)}, ${kb} КБ`);
                }
                res.status(result.error ? (result.error === 'too-many' ? 409 : 400) : 200).json(result);
            } catch (e) {
                res.status(500).json({ error: 'Server error' });
            }
        });
    }

    // «Путь» по игре: запись (локация, сцена, выбор с ответом, бой, снимок) и кадр сцены (utils/journal.js)
    if (journal) {
        app.post('/journal/:key/:game', checkWriter, express.json({ limit: '16kb' }), async (req, res) => {
            const result = await mine(req).journal.add(req.params.game, req.body || {});
            // Концовка: игре — какая она по счёту и сколько их в данных (для надписи в углу); число неизвестно — null
            if (result.id && req.body?.kind === 'ending') {
                const j = mine(req).journal;
                result.n = (await j.seen(req.params.game)).endings.size;
                result.total = await endingsTotal(req.params.game).catch(() => null);
            }
            res.status(result.error ? 400 : 200).json(result);
        });
        // «Открыть все сцены» (cheats.js): дальше показ сцен в этом прохождении находкой не считается. Без тела — текущее прохождение
        app.post('/journal/:key/:game/unlocked', checkWriter, express.json({ limit: '1kb' }), async (req, res) => {
            const ok = await mine(req).journal.setUnlocked(req.params.game, req.body?.line);
            res.status(ok ? 200 : 400).json({ success: ok });
        });
        app.post('/journal/:key/:game/room', checkWriter, express.json({ limit: '4kb' }), async (req, res) => {
            const ok = await mine(req).journal.setRoom(req.params.game, req.body || {});
            res.status(ok ? 200 : 400).json({ success: ok });
        });
        // Вопрос выбора со всеми вариантами (карта выборов): игра шлёт его, когда вопрос на экране. point — точка «перед выбором»:
        // с неё сервер делает долгоживущую развилку (utils/marks.js, pinFork). Сбой развилки вопрос не отменяет
        app.post('/journal/:key/:game/ask', checkWriter, express.json({ limit: '8kb' }), async (req, res) => {
            const body = req.body || {};
            const stores = mine(req);
            // Вопрос — сначала: ответ на него ждёт этой записи, а копия точки дольше
            const result = await stores.journal.askChoice(req.params.game, body);
            if (!result.error && stores.marks && stores.marks.validId(body.point)) await stores.marks.pinFork(req.params.game, body.point, body.key).catch(() => null);
            res.status(result.error ? 400 : 200).json(result);
        });
        app.post('/journal/:key/:game/:id/thumb', checkWriter, express.json({ limit: '400kb' }), async (req, res) => {
            res.status((await mine(req).journal.setThumb(req.params.game, req.params.id, req.body?.thumb)) ? 200 : 404).json({ success: true });
        });
    }

    // «Подсказки» в меню игры: памятки автора из её папки, найденные прохождения и своя заметка. Заметка — того, чьим ключом
    // открыта игра (req.who), чужая не видна и не меняется
    if (hints) {
        app.get('/hints/:key/:game', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            try { res.json(await hints.overview(req.who.userId, req.params.game)); } catch (e) { res.status(500).json({ error: 'hints-failed' }); }
        });
        // Что игре знать для значков выбора и «Сцена рядом» (gameHints.state): по «Пути» того, чьим ключом открыта игра
        app.get('/hints/:key/:game/state', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.state !== 'function') return res.status(404).json({ error: 'not-found' });
            try {
                const j = mine(req).journal;
                res.json(await hints.state(req.params.game, j ? await (j.seenEntries || j.list).call(j, req.params.game) : []));
            } catch (e) { res.status(500).json({ error: 'hints-failed' }); }
        });
        app.get('/hints/:key/:game/doc', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            const doc = typeof req.query.f === 'string' ? await hints.doc(req.params.game, req.query.f, typeof req.query.lang === 'string' ? req.query.lang : '').catch(() => null) : null;
            if (!doc) return res.status(404).json({ error: 'not-found' });
            res.json(doc);
        });
        app.post('/hints/:key/:game/note', checkWriter, express.json({ limit: '16kb' }), async (req, res) => {
            const ok = await hints.setNote(req.who.userId, req.params.game, req.body?.note).catch(() => false);
            res.status(ok ? 200 : 400).json({ success: ok });
        });
        // Слова, что игра нарисовала в оригинале (rpg-fixes, setupTranslationDisplay): принимаем бесплатно от любого, кто играет, —
        // решает и платит владелец в окне перевода. Ответ — готовые переводы принятого (translation.screen). Лимит в час — на
        // человека и игру; игра на 429 молчит. Перевод не включён — пустой ответ
        const screenLimit = rateLimit({
            windowMs: 60 * 60 * 1000,
            limit: SCREEN_PER_HOUR,
            standardHeaders: false,
            legacyHeaders: false,
            keyGenerator: (req) => `${req.who.userId}\n${req.params.game}`,
            handler: (req, res) => res.status(429).set('Cache-Control', 'no-store').json({ error: 'too-many' }),
        });
        app.post('/hints/:key/:game/screen', checkWriter, express.json({ limit: '32kb' }), screenLimit, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof translation?.screen !== 'function') return res.json({ words: {}, wait: false });
            try { res.json(await translation.screen(req.params.game, req.body?.lines)); } catch (e) { res.status(500).json({ error: 'screen-failed' }); }
        });
        // «Спросить игру» прямо в игре (gameHints.ask): цена и вопрос — того, чьим ключом открыта игра. «Что делать дальше?» шлёт
        // живое состояние игры (переключатели, числа, свои переключатели — до 3000 каждых): до 96 КБ
        // Платные запросы к нейросети отсюда может слать и скрипт самой игры: адрес с ключом записи лежит в её странице, а владельцу
        // дневной потолок не положен. Поэтому счёт в час на человека и игру — такой, что человек до него не дойдёт, а цикл в чужом
        // скрипте упрётся. Ответ 429 с reason: меню игры по нему переходит на поиск по тексту (rpg-fixes), чит-меню пишет
        // «попробуйте позже». Поиск без нейросети (search: true) бесплатен и в счёт не идёт
        const paidLimit = (limit, reason, always = false) => rateLimit({
            windowMs: 60 * 60 * 1000,
            limit,
            standardHeaders: false,
            legacyHeaders: false,
            keyGenerator: (req) => `${req.who.userId}\n${req.params.game}`,
            skip: (req) => !always && req.body?.search === true,
            handler: (req, res) => res.status(429).set('Cache-Control', 'no-store').json({ error: 'too-many', reason }),
        });
        const askLimit = paidLimit(ASK_PER_HOUR, 'ask-limit');
        const namesLimit = paidLimit(NAMES_PER_HOUR, 'busy', true);
        app.get('/hints/:key/:game/ask', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.askPrice !== 'function') return res.status(404).json({ error: 'not-found' });
            try { res.json(await hints.askPrice(req.who.userId, req.params.game)); } catch (e) { res.status(500).json({ error: 'ask-failed' }); }
        });
        app.post('/hints/:key/:game/ask', checkWriter, express.json({ limit: '96kb' }), askLimit, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.ask !== 'function') return res.status(404).json({ error: 'not-found' });
            try {
                const r = await hints.ask(req.who.userId, req.params.game, req.body || {});
                res.status(r.status).json(r.json);
            } catch (e) { res.status(500).json({ error: 'ask-failed' }); }
        });
        // Подписи переменных и переключателей чит-меню (gameHints.cheatNames): читать — всем, кто играет; цена и «Подписать» — владельцу
        app.get('/hints/:key/:game/cheat-names', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.cheatNames !== 'function') return res.status(404).json({ error: 'not-found' });
            try { res.json(await hints.cheatNames(req.who.userId, req.params.game, req.query.lang)); } catch (e) { console.error('[Подписи читов]', e.message); res.status(500).json({ error: 'names-failed' }); }
        });
        app.post('/hints/:key/:game/cheat-names', checkWriter, express.json({ limit: '4kb' }), namesLimit, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.cheatNamesStart !== 'function') return res.status(404).json({ error: 'not-found' });
            try {
                const r = await hints.cheatNamesStart(req.who.userId, req.params.game, req.body?.lang);
                res.status(r.status).json(r.json);
            } catch (e) { console.error('[Подписи читов]', e.message); res.status(500).json({ error: 'names-failed' }); }
        });
        // Перевод памяток автора (gameHints.docTl): читать — всем, кто играет; цена и «Перевести» — владельцу, свой счёт часа
        // Всегда платный: {search: true} из чужого скрипта страницы лимит не обходит
        const docTlLimit = paidLimit(NAMES_PER_HOUR, 'busy', true);
        app.get('/hints/:key/:game/doc-tl', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.docTl !== 'function') return res.status(404).json({ error: 'not-found' });
            try { res.json(await hints.docTl(req.who.userId, req.params.game, String(req.query.lang || ''))); } catch (e) { console.error('[Заметки автора]', e.message); res.status(500).json({ error: 'doc-tl-failed' }); }
        });
        app.post('/hints/:key/:game/doc-tl', checkWriter, express.json({ limit: '4kb' }), docTlLimit, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.docTlStart !== 'function') return res.status(404).json({ error: 'not-found' });
            try {
                const r = await hints.docTlStart(req.who.userId, req.params.game, req.body?.lang, req.body?.f);
                res.status(r.status).json(r.json);
            } catch (e) { console.error('[Заметки автора]', e.message); res.status(500).json({ error: 'doc-tl-failed' }); }
        });
        // «Кто есть кто» прямо в игре (gameHints.people): встречен ли — по «Пути» того, чьим ключом открыта игра. Лица и картинки —
        // отсюда же: адреса библиотеки странице игры не открыты (другой адрес, своя кука). quiet=1 — заранний запрос игры у реплики
        // без окна имени: только ответ, перевод мест в очередь не встаёт и язык не отмечается
        app.get('/hints/:key/:game/people', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.people !== 'function') return res.status(404).json({ error: 'not-found' });
            try { res.json(await hints.people(req.who.userId, req.params.game, String(req.query.lang || ''), { quiet: req.query.quiet === '1' })); } catch (e) { console.error('[Кто есть кто в игре]', e.message); res.status(500).json({ error: 'people-failed' }); }
        });
        // «Дальше с ней» в карточке (gameHints.personNext): ближайшая ненайденная сцена человека и как её открыть — по сейву и «Пути»
        // того, чьим ключом открыта игра. Спрашивает карточка при открытии, не опрос
        app.get('/hints/:key/:game/people/:pid/next', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.personNext !== 'function') return res.status(404).json({ error: 'not-found' });
            if (!/^(?:a\d{1,6}|s[0-9a-f]{10})$/.test(req.params.pid)) return res.status(400).json({ error: 'bad-person' });
            try { res.json(await hints.personNext(req.who.userId, req.params.game, req.params.pid, String(req.query.lang || ''))); } catch (e) {
                if (e.status === 404) return res.status(404).json({ error: 'not-found' });
                console.error('[Кто есть кто в игре]', e.message);
                res.status(500).json({ error: 'people-failed' });
            }
        });
        const sendImg = (res, img) => {
            if (!img) return res.status(404).end();
            res.setHeader('Content-Type', img.type);
            res.setHeader('Cache-Control', 'private, max-age=86400');
            res.end(img.data);
        };
        app.get('/hints/:key/:game/people/face', checkWriter, async (req, res) => {
            if (typeof hints.peopleFace !== 'function' || typeof req.query.f !== 'string') return res.status(404).end();
            try { sendImg(res, await hints.peopleFace(req.params.game, req.query.f)); } catch (e) { res.status(404).end(); }
        });
        app.get('/hints/:key/:game/people/pic/:hash', checkWriter, async (req, res) => {
            if (typeof hints.peoplePic !== 'function' || !/^[0-9a-f]{8,64}$/.test(req.params.hash)) return res.status(404).end();
            try { sendImg(res, await hints.peoplePic(req.params.game, req.params.hash)); } catch (e) { res.status(404).end(); }
        });
        // «Помощь с кодовыми замками» (gameHints.codeSeen): ?n=0712,712 — где эти цифры были в увиденных сценах его «Пути»
        app.get('/hints/:key/:game/code', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (typeof hints.codeSeen !== 'function') return res.status(404).json({ error: 'not-found' });
            try {
                const j = mine(req).journal;
                res.json({ seen: await hints.codeSeen(req.params.game, j ? await j.list(req.params.game) : [], String(req.query.n || '').split(',')) });
            } catch (e) { res.status(500).json({ error: 'code-failed' }); }
        });
    }

    // Записки на карте (слой призраков, api/public/ghosts.js). Человек — тот, чей ключ сессии: checkWriter сверяет и ключ, и то, что
    // игра ему открыта. Автор и время наружу не уходят (services/mapNotes.js); невидимому и скрывшему игру записок нет ни на чтение, ни на запись
    if (notes) {
        const hits = new Map();
        // Не чаще max раз в минуту на человека и вид запроса; сверх — 429 «slow», слой в игре молчит
        const tooMany = (req, kind, max) => {
            const key = `${req.who.userId}:${kind}`;
            const now = Date.now();
            const c = hits.get(key);
            if (!c || now - c.at > 60e3) {
                if (hits.size > 2000) for (const [k, v] of hits) if (now - v.at > 60e3) hits.delete(k);
                hits.set(key, { at: now, n: 1 });
                return false;
            }
            return ++c.n > max;
        };
        const slow = (res) => res.status(429).json({ error: 'slow' });
        app.get('/notes/:key/:game', checkWriter, async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            if (tooMany(req, 'list', 120)) return slow(res);
            res.json({ notes: await notes.list(req.who.userId, req.params.game, String(req.query.fp || ''), { nospoil: req.query.nospoil === '1' }) });
        });
        app.post('/notes/:key/:game', checkWriter, express.json({ limit: '2kb' }), async (req, res) => {
            if (tooMany(req, 'add', 20)) return slow(res);
            const r = await notes.add(req.who.userId, req.params.game, req.body || {});
            if (r.error) return res.status(r.error === 'hidden' ? 403 : 400).json({ error: r.error });
            res.json({ note: r.note });
        });
        app.post('/notes/:key/:game/:id/helped', checkWriter, async (req, res) => {
            if (tooMany(req, 'helped', 30)) return slow(res);
            const r = await notes.helped(req.who.userId, req.params.game, req.params.id);
            if (r.error) return res.status(r.error === 'none' ? 404 : 409).json({ error: r.error });
            res.json({ n: r.n });
        });
        app.delete('/notes/:key/:game/:id', checkWriter, async (req, res) => {
            if (tooMany(req, 'remove', 30)) return slow(res);
            res.status(await notes.remove(req.who.userId, req.params.game, req.params.id) ? 200 : 404).json({});
        });
    }

    // Ошибки игры с устройства — в журнал для «Ревизии»
    app.post('/errors/:key/:game', checkWriter, express.json({ limit: '64kb' }), async (req, res) => {
        try { await onError(req.params.game, req.body || {}, req.get('user-agent') || '', req.who?.userId); } catch (e) {}
        res.status(204).end();
    });

    // Ядро RGSS, его лицензии, скрипты страницы плеера и шрифты — открыты, как rpg-fixes.js: своего в них ничего
    if (rgss) rgss.routes(app);
    // Проигрыватели Spine и Live2D из игры (routes/rigFrame.js) — тоже открыты: они только рисуют, файлы игры берут по её ключу. rig —
    // { tex, lib }: ужатые текстуры Live2D и файлы, загруженные владельцем, — их отдаём только по ключу игры
    rigRoutes(app, { checkKey, tex: rig?.tex || null, lib: rig?.lib || null });

    // Файлы игры: /g/<ключ>/<игра>/<путь>
    app.get(['/g/:key/:game', '/g/:key/:game/*'], checkKey, async (req, res, next) => {
        const prefix = `/g/${req.params.key}`;
        const rel = relFrom(req.path.slice(prefix.length));
        if (rel === null) return sendErrorPage(req, res, 400, 'address');
        // Ключ — на одну игру: путь только внутри её папки («..%2flibrary.db» отдал бы базу с ключом сессии)
        const parts = rel.split(/[\\/]/);
        if (parts[0] !== req.params.game || parts.includes('..')) return sendErrorPage(req, res, 403, 'denied');
        // Адреса записи — только в index.html (serveGameFile зовёт это один раз): ключ сессии из ?s=, а без живого — адрес файлов
        // пока открыто окно старой куки. Иначе страница не открывается: писать ей было бы нечем
        const inject = async () => {
            const game = req.params.game;
            let writeKey = null;
            let who = typeof req.query.s === 'string' ? await writerOf(req.query.s, game) : null;
            if (who) writeKey = req.query.s;
            else if ((who = await writerOf(req.params.key, game))) writeKey = req.params.key;
            if (!writeKey) return null;
            const config = { id: game, saves: `/saves/${writeKey}`, errors: `/errors/${writeKey}`, framed: true };
            // Не владельцу — его id: rpg-fixes кладёт всё своё в браузере под ним (хранилище страницы общее у людей одного браузера)
            if (who.userId !== 'owner') config.who = who.userId;
            if (marks) config.marks = `/marks/${writeKey}`;
            if (journal) config.journal = `/journal/${writeKey}`;
            if (hints) config.hints = `/hints/${writeKey}`;
            if (notes) config.notes = `/notes/${writeKey}`;
            // Перевод включён — rpg-fixes переносит длинные строки в окне диалога
            const tl = await Promise.resolve(translation.langOf(game)).catch(() => '');
            if (tl) config.tl = tl;
            // И ширина строк автора: окно без своей рамки переносит перевод по ней (rpg-fixes, drawnFrame)
            const widest = tl && translation.widestOf ? await Promise.resolve(translation.widestOf(game)).catch(() => null) : null;
            if (widest) config.widest = widest;
            // По ходу игры: реплику, что ещё в оригинале, rpg-fixes просит у сервера частью и ждёт её перевода (setupTranslationParts).
            // tlSrc — письмо оригинала: по японским знакам видно, что реплика не переведена
            const how = tl && translation.playOf ? await Promise.resolve(translation.playOf(game)).catch(() => null) : null;
            if (how?.mode === 'play') {
                config.tlMode = 'play';
                config.tlSrc = how.src || 'other';
                // Готовые части (translate.js, playParts): их rpg-fixes не спрашивает и реплику не держит. Большие карты — события
                // рядом с игроком он спрашивает заранее
                const parts = translation.playParts ? await Promise.resolve(translation.playParts(game, tl)).catch(() => null) : null;
                if (Array.isArray(parts?.done)) config.tlDone = parts.done;
                if (parts?.big?.length) config.tlBig = parts.big;
            }
            // Слова, оставшиеся на экране в оригинале, игра сообщает сюда (rpg-fixes, setupTranslationDisplay)
            if (tl && hints && translation.screen) config.tlScreen = `/hints/${writeKey}/${game}/screen`;
            return config;
        };
        // Игра на RPG Maker XP / VX / VX Ace (по файлам папки): своя страница плеера и пакет, остальные пути — 404
        if (rgss && await rgss.infoOf(req.params.game)) return rgss.serve(req, res, next, { rel, game: req.params.game, key: req.params.key, inject });
        await serveGameFile(req, res, next, { rel, prefix, inject, cache: true });
    });

    app.use((req, res) => res.status(404).send(''));
    // Ошибка, дошедшая до конца (отказ async-обработчика — utils/asyncRoutes.js): ответ 500, процесс живёт
    app.use(errorTail);
    return app;
}

module.exports = { createGameApp, serveGameFile, gameKey, personKey, sessionKey, keyMatches, revOf, relFrom, isGameId, fixCase, fixBarePercent, CSP, setTranslation };
