'use strict';
// Пол кадра сцены из карты RPG Maker MV/MZ: участок карты размером с экран, как его рисует Tilemap движка (rmmz_core.js
// _addSpot/_addAutotile/_addTableEdge/_addShadow; в rpg_core.js MV логика та же). Нужен сценам, где игра рисует CG-фигуру
// поверх живой карты: без комнаты галерея показывает фигуру на чёрном. Рисуем первый кадр анимации тайлов (вода, водопад),
// без людей: на кадре их рисует CG. Плагины света, тумана и «карт-картинок» не рисуются — для них есть coverage.
// Картинки читает ffmpeg в сырой RGBA, склейка — в Buffer, ответ — снова ffmpeg. Новых npm-зависимостей нет.
// Файлы игры только читаем: готовый пол — в _media/<игра>/maps/ (папку даёт вызывающий), в папку игры не пишем ничего.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { readGameJson, mediaKey, dataStamp } = require('../utils/gameData.js');
const { decrypt } = require('../utils/rpgCrypt.js');
const imageHead = require('../utils/imageHead.js');
const { FFMPEG_ONE } = require('./galleryModels.js');

// Таблицы автотайлов — постоянные RPG Maker (Tilemap.FLOOR/WALL/WATERFALL_AUTOTILE_TABLE, в MV и MZ одинаковые). Берём свои, а
// не из ядра игры: ядро бывает сжатым или переписанным плагином. Строка — форма автотайла, четыре пары [x, y] — четверти тайла
// в блоке листа (в четвертях)
const FLOOR = [[[2, 4], [1, 4], [2, 3], [1, 3]], [[2, 0], [1, 4], [2, 3], [1, 3]], [[2, 4], [3, 0], [2, 3], [1, 3]], [[2, 0], [3, 0], [2, 3], [1, 3]], [[2, 4], [1, 4], [2, 3], [3, 1]], [[2, 0], [1, 4], [2, 3], [3, 1]], [[2, 4], [3, 0], [2, 3], [3, 1]], [[2, 0], [3, 0], [2, 3], [3, 1]], [[2, 4], [1, 4], [2, 1], [1, 3]], [[2, 0], [1, 4], [2, 1], [1, 3]], [[2, 4], [3, 0], [2, 1], [1, 3]], [[2, 0], [3, 0], [2, 1], [1, 3]], [[2, 4], [1, 4], [2, 1], [3, 1]], [[2, 0], [1, 4], [2, 1], [3, 1]], [[2, 4], [3, 0], [2, 1], [3, 1]], [[2, 0], [3, 0], [2, 1], [3, 1]], [[0, 4], [1, 4], [0, 3], [1, 3]], [[0, 4], [3, 0], [0, 3], [1, 3]], [[0, 4], [1, 4], [0, 3], [3, 1]], [[0, 4], [3, 0], [0, 3], [3, 1]], [[2, 2], [1, 2], [2, 3], [1, 3]], [[2, 2], [1, 2], [2, 3], [3, 1]], [[2, 2], [1, 2], [2, 1], [1, 3]], [[2, 2], [1, 2], [2, 1], [3, 1]], [[2, 4], [3, 4], [2, 3], [3, 3]], [[2, 4], [3, 4], [2, 1], [3, 3]], [[2, 0], [3, 4], [2, 3], [3, 3]], [[2, 0], [3, 4], [2, 1], [3, 3]], [[2, 4], [1, 4], [2, 5], [1, 5]], [[2, 0], [1, 4], [2, 5], [1, 5]], [[2, 4], [3, 0], [2, 5], [1, 5]], [[2, 0], [3, 0], [2, 5], [1, 5]], [[0, 4], [3, 4], [0, 3], [3, 3]], [[2, 2], [1, 2], [2, 5], [1, 5]], [[0, 2], [1, 2], [0, 3], [1, 3]], [[0, 2], [1, 2], [0, 3], [3, 1]], [[2, 2], [3, 2], [2, 3], [3, 3]], [[2, 2], [3, 2], [2, 1], [3, 3]], [[2, 4], [3, 4], [2, 5], [3, 5]], [[2, 0], [3, 4], [2, 5], [3, 5]], [[0, 4], [1, 4], [0, 5], [1, 5]], [[0, 4], [3, 0], [0, 5], [1, 5]], [[0, 2], [3, 2], [0, 3], [3, 3]], [[0, 2], [1, 2], [0, 5], [1, 5]], [[0, 4], [3, 4], [0, 5], [3, 5]], [[2, 2], [3, 2], [2, 5], [3, 5]], [[0, 2], [3, 2], [0, 5], [3, 5]], [[0, 0], [1, 0], [0, 1], [1, 1]]];
const WALL = [[[2, 2], [1, 2], [2, 1], [1, 1]], [[0, 2], [1, 2], [0, 1], [1, 1]], [[2, 0], [1, 0], [2, 1], [1, 1]], [[0, 0], [1, 0], [0, 1], [1, 1]], [[2, 2], [3, 2], [2, 1], [3, 1]], [[0, 2], [3, 2], [0, 1], [3, 1]], [[2, 0], [3, 0], [2, 1], [3, 1]], [[0, 0], [3, 0], [0, 1], [3, 1]], [[2, 2], [1, 2], [2, 3], [1, 3]], [[0, 2], [1, 2], [0, 3], [1, 3]], [[2, 0], [1, 0], [2, 3], [1, 3]], [[0, 0], [1, 0], [0, 3], [1, 3]], [[2, 2], [3, 2], [2, 3], [3, 3]], [[0, 2], [3, 2], [0, 3], [3, 3]], [[2, 0], [3, 0], [2, 3], [3, 3]], [[0, 0], [3, 0], [0, 3], [3, 3]]];
const WATERFALL = [[[2, 0], [1, 0], [2, 1], [1, 1]], [[0, 0], [1, 0], [0, 1], [1, 1]], [[2, 0], [3, 0], [2, 1], [3, 1]], [[0, 0], [3, 0], [0, 1], [3, 1]]];

// Номера тайлов движка: A5 1536…2047, A1 2048…, A2 2816…, A3 4352…, A4 5888…8191
const ID_A5 = 1536, ID_A1 = 2048, ID_A2 = 2816, ID_A3 = 4352, ID_A4 = 5888, ID_MAX = 8192;
const isAuto = (t) => t >= ID_A1;
const isA2 = (t) => t >= ID_A2 && t < ID_A3;
const isShadowing = (t) => t >= ID_A3 && t < ID_MAX;     // A3 и A4: под ними край стола не рисуется (Tilemap.isShadowingTile)
// Лист, с которого берётся тайл: A1…A4 — 0…3, A5 — 4, B…E — 5…8 (Tilemap._addAutotile/_addNormalTile)
const setOf = (t) => (t >= ID_A1 ? (t < ID_A2 ? 0 : t < ID_A3 ? 1 : t < ID_A4 ? 2 : 3) : t >= ID_A5 ? 4 : 5 + Math.floor(t / 256));
const mod = (a, n) => ((a % n) + n) % n;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const TILE_DEFAULT = 48;
// Пределы памяти (объект — чтобы тесты могли их уменьшить, не делая картинок на десятки мегабайт):
//   parallaxFull — параллакс больше этого (точек) читаем не целиком, а окном экрана: у карт-картинок («!»-параллакс) бывает
//                  10000×10000; в кэш листов он не идёт;
//   parallaxAny  — огромный параллакс не рисуем совсем (чёрное), чем держать гигабайт в памяти: ffmpeg и окно читает, декодируя
//                  картинку целиком. Самый большой в библиотеке — 5000×4921;
//   mapCells     — карта больше этого (клеток на слой) пола не получает: 1000×1000 — это 6 млн чисел, а карт в кэше десятки.
//                  Обычные карты — до 200×200
const LIMITS = { parallaxFull: 4 * 1024 * 1024, parallaxAny: 64 * 1024 * 1024, mapCells: 512 * 512 };
// Картинка параллакса меньше этого по стороне повторяется заранее в плитку побольше: 1×1 точка иначе — сотни тысяч blit на экран
const PARALLAX_TILE_MIN = 64;
// Лист тайлов больше этого (точек) не читаем: штатный лист 48 px — 768×768, даже 96 px — 1536×1536
const SHEET_MAX = 4096 * 4096;
const DECODE_TIMEOUT_MS = 20000;
// Пол, который не нарисовался (таймаут ffmpeg, битый лист), столько времени не рисуется снова — сразу та же ошибка: плеер просит
// кадры десятками, и огромный параллакс жёг бы по 20 с процессора на каждый. Потом — новая попытка (лист могли починить)
const FAIL_TTL_MS = 10 * 60 * 1000;
const FAILS_MAX = 500;
// Размер тайла вне этого — пола нет: при 1 точке экран — сотни тысяч клеток
const TILE_MIN = 8, TILE_MAX = 512;
// В памяти — листы двух последних игр: первый пол игры дорогой (1–1,8 с на чтение листов), следующие кадры той же игры —
// десятки миллисекунд. Листы одной игры — 11–40 МБ RGBA; параллаксы кэшируются там же, поэтому у игры свой предел байт
const GAMES_MAX = 2;
const GAME_PIXELS_MAX = 96 * 1024 * 1024;
// Карт одной игры в памяти (данные и тайлсет без картинок): прогон сцен зовёт десятки карт. Предел — и по числу, и по байтам
// данных (Uint16 на клетку слоя: карта 200×200 — 480 КБ, 512×512 — 3 МБ)
const MAPS_MAX = 64;
const MAP_BYTES_MAX = 64 * 1024 * 1024;
// Окно экрана — в пределах разумного: ffmpeg и Buffer на 4 байта точки
const SCREEN_MAX = 4096;
const SCALE_MAX = 4;
// Версия рисунка: меняем — старые файлы полов перестают совпадать по ключу и рисуются заново
const FLOOR_VERSION = 'floor-v1';

// --- чтение картинок -------------------------------------------------------------------------------------------------

// Ширина и высота из IHDR. Под именем PNG бывает JPEG — игра рисует и его (браузер разбирает картинку сам): размер по маркеру
// SOF (utils/imageHead.js), если он в прочитанном. null — ни то ни другое
function pngSize(buf) {
    if (imageHead.isJpeg(buf)) return imageHead.jpegHead(buf);
    if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

// Размер листа по началу файла (64 байта хватает PNG); JPEG — дочитываем до маркера SOF
async function sizeOfFile(game, file) {
    const head = await readImage(game, file, 64);
    if (!imageHead.isJpeg(head)) return pngSize(head);
    return pngSize(head) || imageHead.jpegFileSize(file, game.key);
}

// PNG → сырой RGBA (прямая альфа). crop — { x, y, w, h } окно; палитра с tRNS, серый, 16 бит — ffmpeg приводит к rgba сам
function decodeRgba(buf, crop = null) {
    return new Promise((resolve, reject) => {
        const vf = crop ? `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},format=rgba` : 'format=rgba';
        const proc = spawn('ffmpeg', ['-v', 'error', ...FFMPEG_ONE, '-i', 'pipe:0', '-frames:v', '1', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
        const parts = [];
        let err = '';
        const timer = setTimeout(() => proc.kill('SIGKILL'), DECODE_TIMEOUT_MS);
        proc.stdout.on('data', (d) => parts.push(d));
        proc.stderr.on('data', (d) => { err += d; });
        proc.stdin.on('error', () => {});
        proc.on('error', (e) => { clearTimeout(timer); reject(e); });
        proc.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(Buffer.concat(parts)) : reject(new Error(`ffmpeg ${code}: ${err.slice(-200)}`)); });
        proc.stdin.end(buf);
    });
}

// Большие параллаксы (окном и с повтором) декодируем по одному на процесс: ffmpeg читает PNG целиком, у карты-картинки это сотни
// мегабайт памяти и секунды процессора, а кадры сцены просят полы пачкой (pool в галерее)
let bigChain = Promise.resolve();
function oneBig(fn) {
    const run = bigChain.then(() => fn());
    bigChain = run.then(() => {}, () => {});
    return run;
}

const isFile = (file) => fsp.stat(file).then((s) => s.isFile(), () => false);

// Содержимое папки игры для подбора регистра — одно чтение на папку, пока игра в памяти
function listOf(game, dir) {
    if (!game.listing.has(dir)) {
        if (game.listing.size > 200) game.listing.clear();
        game.listing.set(dir, fsp.readdir(dir).catch(() => []));
    }
    return game.listing.get(dir);
}

// Путь внутри игры с подобранным регистром каждой части, как его подберёт сама игра на этом сервере (routes/play.js fixCase):
// игры делают на Windows, где «Inside_A2» и «inside_a2.png» — один файл. null — такого нет
async function caseFix(game, rel) {
    let cur = game.root;
    for (const part of rel.split(/[\\/]+/).filter(Boolean)) {
        const exact = path.join(cur, part);
        if (await fsp.stat(exact).then(() => true, () => false)) { cur = exact; continue; }
        const low = part.toLowerCase();
        const match = (await listOf(game, cur)).find((n) => n.toLowerCase() === low);
        if (!match) return null;
        cur = path.join(cur, match);
    }
    return (await isFile(cur)) ? cur : null;
}

// Файл картинки игры: img/<папка>/<имя>.png или зашифрованный (.png_ у MZ, .rpgmvp у MV). С hasEncryptedImages игра просит
// зашифрованный — его и первым. Имя из данных игры с «..» за пределы её папки не уводит. Ответ — путь или null
async function findImage(game, folder, name) {
    if (!name || typeof name !== 'string' || name.split(/[\\/]/).includes('..')) return null;
    const exts = game.encrypted ? ['.png_', '.rpgmvp', '.png'] : ['.png', '.png_', '.rpgmvp'];
    for (const ext of exts) {
        const file = path.join(game.root, folder, name + ext);
        if (await isFile(file)) return file;
    }
    for (const ext of exts) {
        const file = await caseFix(game, path.join(folder, name + ext));
        if (file) return file;
    }
    return null;
}

// Содержимое картинки (расшифрованное). head — сколько байт читать с начала (размер из IHDR), иначе целиком
async function readImage(game, file, head = 0) {
    if (!head) return decrypt(await fsp.readFile(file), game.key);
    const fh = await fsp.open(file, 'r');
    try {
        const buf = Buffer.alloc(head);
        const { bytesRead } = await fh.read(buf, 0, head, 0);
        return decrypt(buf.subarray(0, bytesRead), game.key);
    } finally {
        await fh.close();
    }
}

// Картинка в памяти игры: { w, h, px } или null (нет файла или это не PNG — её тайлы просто не рисуются, как в игре).
// Кэш — по папке и имени; одновременные просьбы одной картинки ждут одно чтение. Сверх предела байт уходят самые старые.
// Сбой чтения или ffmpeg (занятый процессор, таймаут) — исключение и не в кэш: иначе пол без листа лёг бы в файл под верным
// ключом и остался бы таким навсегда
function pixelsOf(game, folder, name) {
    const k = `${folder}/${name}`;
    const had = game.pixels.get(k);
    if (had) { game.pixels.delete(k); game.pixels.set(k, had); return had.job; }
    const entry = { bytes: 0, job: null };
    entry.job = loadPixels(game, folder, name, SHEET_MAX).then((img) => {
        // Пока читали, запись могли вытеснить — тогда её байты не считаем
        if (img && game.pixels.get(k) === entry) {
            entry.bytes = img.px.length;
            game.pixelBytes += entry.bytes;
            for (const [oldKey, old] of game.pixels) {
                if (game.pixelBytes <= GAME_PIXELS_MAX || old === entry) break;
                game.pixels.delete(oldKey);
                game.pixelBytes -= old.bytes;
            }
        }
        return img;
    }, (e) => {
        if (game.pixels.get(k) === entry) game.pixels.delete(k);
        throw e;
    });
    game.pixels.set(k, entry);
    return entry.job;
}

// Картинку — из файла в RGBA, без кэша. null — нет файла, не PNG или больше maxPx точек; сбой чтения — исключение
async function loadPixels(game, folder, name, maxPx) {
    const file = await findImage(game, folder, name);
    if (!file) return null;
    const buf = await readImage(game, file);
    const size = pngSize(buf);
    if (!size || !size.w || !size.h || size.w * size.h > maxPx) return null;
    const px = await decodeRgba(buf);
    if (px.length !== size.w * size.h * 4) throw new Error(`mapFloor: ffmpeg дал ${px.length} байт вместо ${size.w}×${size.h}`);
    return { ...size, px };
}

// --- игра и карта ----------------------------------------------------------------------------------------------------

// plugins.js — `var $plugins = [...]`: JSON массива внутри
function parsePlugins(text) {
    if (!text) return [];
    const a = text.indexOf('['), b = text.lastIndexOf(']');
    try { return a >= 0 && b > a ? JSON.parse(text.slice(a, b + 1)) : []; } catch { return []; }
}

// Плагин смены размера тайла (Triacontane ChangeTileSize у MV): размер и свои папки листов и параллаксов. MZ берёт размер из
// System.json (tileSize)
function tilePlugin(plugins) {
    for (const p of Array.isArray(plugins) ? plugins : []) {
        if (!p || !p.status || !/ChangeTileSize/i.test(p.name || '')) continue;
        const v = p.parameters || {};
        const size = Number(v['Tile Size'] ?? v.TileSize ?? v['タイルサイズ']);
        // Папку плагина держим внутри игры: «../» в параметре не уводит чтение за её пределы
        const dir = (s) => (typeof s === 'string' && s.trim() && !s.includes('..') ? s.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : null);
        return { size: size > 0 ? size : null, tilesets: dir(v['Tileset Image Folder'] ?? v['タイルセット画像フォルダ']), parallaxes: dir(v['Parallax Image Folder'] ?? v['遠景画像フォルダ']) };
    }
    return null;
}

// Плагин «игрок всегда в середине экрана» (Triacontane ScrollForceCenter): экран не упирается в края карты, а середина сдвинута
// на adjustX/adjustY тайлов. Без него пол такой игры — другой участок комнаты, чем в игре
function forceCenterPlugin(plugins) {
    for (const p of Array.isArray(plugins) ? plugins : []) {
        if (!p || !p.status || !/ScrollForceCenter/i.test(p.name || '')) continue;
        const v = p.parameters || {};
        return { x: Number(v.adjustX) || 0, y: Number(v.adjustY) || 0 };
    }
    return null;
}

// Метки заметки (DataManager.extractMetadata): <имя> — true, <имя:значение> — строка
function metaOf(note) {
    const meta = {};
    for (const m of String(note || '').matchAll(/<([^<>:]+)(:?)([^>]*)>/g)) meta[m[1]] = m[2] === ':' ? m[3] : true;
    return meta;
}

const games = new Map();      // «корень\nотметка» → Promise<игра>: две последние (GAMES_MAX)
const gameKey = (root, stamp) => `${root}\n${stamp}`;

// Убрать из памяти все записи игры с этим корнем (любой отметки)
function dropGame(root) {
    for (const k of [...games.keys()]) if (k.startsWith(`${root}\n`)) games.delete(k);
}

// Игра для пола: корень с data/ и img/ (у MV бывает www/), движок, ключ картинок, размер тайла, папки листов, отметка данных.
// Одна на корень, пока не сменилась отметка (игру обновили — листы и карты читаем заново). null — нет System.json
async function openGame(root) {
    if (await fsp.stat(path.join(root, 'www', 'data', 'System.json')).then(() => true, () => false)) root = path.join(root, 'www');
    const stamp = await dataStamp(root);
    if (!stamp) return null;
    // Ключ с отметкой: два одновременных вызова после обновления игры получают одну запись, а не стирают запись друг друга
    const k = gameKey(root, stamp);
    const had = games.get(k);
    if (had) {
        games.delete(k);
        games.set(k, had);
        return had.catch(() => null);
    }
    // Игру обновили — прежние листы и карты этого корня больше не нужны
    dropGame(root);
    const job = (async () => {
        const system = await readGameJson(root, path.join(root, 'data', 'System.json'));
        if (!system) return null;
        const mz = await fsp.stat(path.join(root, 'js', 'rmmz_core.js')).then(() => true, () => false);
        const plugins = parsePlugins(await fsp.readFile(path.join(root, 'js', 'plugins.js'), 'utf8').catch(() => ''));
        const tp = tilePlugin(plugins);
        const forceCenter = forceCenterPlugin(plugins);
        const tile = (mz && Number(system.tileSize) > 0 ? Number(system.tileSize) : tp?.size) || TILE_DEFAULT;
        return {
            root, stamp, mz, tile, forceCenter,
            key: await mediaKey(root).catch(() => ''),
            encrypted: !!system.hasEncryptedImages,
            dirs: { tilesets: tp?.tilesets || 'img/tilesets', parallaxes: tp?.parallaxes || 'img/parallaxes', characters: 'img/characters' },
            tilesets: null,          // Tilesets.json — один раз на игру
            maps: new Map(),         // номер карты → Promise<карта>
            mapSize: new Map(),      // номер карты → байт её данных (предел MAP_BYTES_MAX)
            mapBytes: 0,
            listing: new Map(),      // папка → Promise<имена файлов> (подбор регистра)
            pixels: new Map(),       // «папка/имя» → { bytes, job: Promise<{ w, h, px } | null> }
            pixelBytes: 0,
        };
    })();
    games.set(k, job);
    while (games.size > GAMES_MAX) games.delete(games.keys().next().value);
    const g = await job.catch(() => null);
    if (!g && games.get(k) === job) games.delete(k);
    return g;
}

// Событие карты — только то, что нужно полу: место и страницы (условия, картинка, приоритет). Списки команд не держим
function slimEvent(ev) {
    if (!ev || !Array.isArray(ev.pages)) return null;
    return { id: ev.id, x: ev.x | 0, y: ev.y | 0, pages: ev.pages.map((p) => ({ conditions: p?.conditions || {}, image: p?.image || null, priorityType: p?.priorityType ?? 1 })) };
}

// Убрать карту из памяти игры (и её байты из счёта)
function dropMap(game, id) {
    game.maps.delete(id);
    game.mapBytes -= game.mapSize.get(id) || 0;
    game.mapSize.delete(id);
}

// Карты сверх предела по числу или байтам уходят, самые старые первыми; keep — только что открытая
function trimMaps(game, keep = null) {
    for (const id of [...game.maps.keys()]) {
        if (game.maps.size <= MAPS_MAX && game.mapBytes <= MAP_BYTES_MAX) break;
        if (id !== keep) dropMap(game, id);
    }
}

// Карта: размеры, данные, тайлсет (имена листов, их размеры по заголовку и флаги), параллакс, кольцо, события, отметка
// содержимого (stamp — для ключа пола). Пиксели листов не читаются: их читает paint, и только те листы, что видны. null — карты
// нет, она битая или больше LIMITS.mapCells
function openMap(game, mapId) {
    const id = Number(mapId);
    if (!game || !(id > 0)) return Promise.resolve(null);
    const had = game.maps.get(id);
    if (had) { game.maps.delete(id); game.maps.set(id, had); return had; }
    const job = (async () => {
        const data = await readGameJson(game.root, path.join(game.root, 'data', `Map${String(id).padStart(3, '0')}.json`));
        if (!data || !Array.isArray(data.data) || !(data.width > 0) || !(data.height > 0) || data.width * data.height > LIMITS.mapCells) return null;
        game.tilesets = game.tilesets || readGameJson(game.root, path.join(game.root, 'data', 'Tilesets.json')).catch(() => null);
        const ts = (await game.tilesets)?.[data.tilesetId];
        const names = Array.isArray(ts?.tilesetNames) ? ts.tilesetNames : [];
        // Размер листа — по заголовку PNG (первые байты файла; у шифра до 32 байт заголовка сверху); байты файла — для отметки
        const sheets = [];
        const sheetBytes = [];
        for (let i = 0; i < 9; i++) {
            const name = typeof names[i] === 'string' ? names[i] : '';
            const file = await findImage(game, game.dirs.tilesets, name);
            // Сбой чтения — вся карта null (и не в кэш): лучше без пола, чем пол без листа
            const size = file ? await sizeOfFile(game, file) : null;
            sheets.push(size && size.w * size.h <= SHEET_MAX ? { name, ...size } : null);
            sheetBytes.push(file ? (await fsp.stat(file)).size : 0);
        }
        // Размер тайла — по ширине листа: A1–A4 и B–E — 16 тайлов, A5 — 8. Сходится с System.json или плагином — хорошо; нет —
        // верим листу: плагин размера бывает не тот, что мы знаем, а движок с чужим размером нарисовал бы кашу
        const i0 = sheets.findIndex(Boolean);
        const cols = i0 === 4 ? 8 : 16;
        const tile = i0 >= 0 && sheets[i0].w % cols === 0 && sheets[i0].w / cols >= 8 ? sheets[i0].w / cols : game.tile;
        if (!(tile >= TILE_MIN && tile <= TILE_MAX)) return null;
        // ScrollForceCenter выключают на карте меткой <SFC禁止> или <SFC_Disable> (командой — тоже, но её прогон не знает)
        const meta = metaOf(data.note);
        const force = game.forceCenter && !meta['SFC禁止'] && !meta.SFC_Disable ? game.forceCenter : null;
        // Клетки — Uint16: номера тайлов до 8191, тени и регионы до 255. Число вне 0…65535 (мусор плагина) — пустая клетка, а не
        // чужой тайл после обрезки. Короткие данные дополняются нулями
        const cells = new Uint16Array(data.width * data.height * 6);
        for (let i = 0; i < Math.min(cells.length, data.data.length); i++) { const v = data.data[i]; cells[i] = v >= 0 && v <= 0xffff ? v | 0 : 0; }
        const flags = Array.isArray(ts?.flags) ? ts.flags : [];
        const parallax = { name: typeof data.parallaxName === 'string' ? data.parallaxName : '', loopX: !!data.parallaxLoopX, loopY: !!data.parallaxLoopY };
        // scrollType: 1 — кольцо по вертикали, 2 — по горизонтали, 3 — оба
        const loopX = data.scrollType === 2 || data.scrollType === 3, loopY = data.scrollType === 1 || data.scrollType === 3;
        // Отметка содержимого для ключа пола: клетки, листы (имя, размер, байты файла), флаги, параллакс, кольцо, размер тайла и
        // ScrollForceCenter. Не отметка System.json: копия игры или правка системы не меняет адреса кадров с полом, а правка
        // карты или листа — меняет
        const stamp = crypto.createHash('sha1')
            .update(JSON.stringify([data.width, data.height, tile, force, loopX, loopY, parallax, sheets, sheetBytes, flags]))
            .update(Buffer.from(cells.buffer, cells.byteOffset, cells.byteLength)).digest('hex').slice(0, 16);
        return {
            id, w: data.width, h: data.height, tile, force, stamp,
            data: cells,
            flags,
            sheets,
            loopX, loopY,
            parallax,
            events: Array.isArray(data.events) ? data.events.map(slimEvent).filter(Boolean) : [],
        };
    })().catch(() => null);
    game.maps.set(id, job);
    trimMaps(game, id);
    job.then((m) => {
        if (game.maps.get(id) !== job) return;
        if (!m) { game.maps.delete(id); return; }
        game.mapSize.set(id, m.data.byteLength);
        game.mapBytes += m.data.byteLength;
        trimMaps(game, id);
    });
    return job;
}

// --- камера ----------------------------------------------------------------------------------------------------------

// Сколько тайлов на экране: MZ округляет до 1/16 (Game_Map.screenTileX), MV — как есть
function screenTiles(game, map, screen) {
    const sx = screen.w / map.tile, sy = screen.h / map.tile;
    return game.mz ? { x: Math.round(sx * 16) / 16, y: Math.round(sy * 16) / 16 } : { x: sx, y: sy };
}

// Одна ось Game_Map.setDisplayPos: кольцо — по модулю (параллакс едет без модуля), карта уже экрана — по середине (отрицательное
// положение, по бокам чёрное), иначе упор в края. shift — сдвиг ScrollForceCenter: тогда без упора и без середины
function displayAxis(want, size, tiles, loop, shift = null) {
    if (loop) return { d: mod(want, size), p: want };
    if (shift !== null) return { d: want + shift, p: want + shift };
    const end = size - tiles;
    const d = end < 0 ? end / 2 : Math.max(0, Math.min(end, want));
    return { d, p: d };
}

// Прокрутка карты (204) на s тайлов по оси, как Game_Map.scrollDown/Up/Left/Right: кольцо — по модулю, карта меньше экрана — не
// едет, иначе упор в край (с ScrollForceCenter — без упора). Параллакс едет на столько же, на сколько уехал экран
function scrollAxis(c, s, size, tiles, loop, free = false) {
    if (!s) return c;
    if (loop) return { d: mod(c.d + s, size), p: c.p + s };
    if (free) return { d: c.d + s, p: c.p + s };
    if (size < tiles) return c;
    const d = Math.max(0, Math.min(size - tiles, c.d + s));
    return { d, p: c.p + (d - c.d) };
}

// Положение экрана, как в движке. at — { x, y } клетка игрока (Game_Player.center: игрок в середине экрана) или { dx, dy }
// аргумент $gameMap.setDisplayPos (до упора), по каждой оси своё; sx, sy — прокрутка (204) в тайлах после этого: число или
// список прокруток по порядку (каждая упирается в край сама, как в игре: вниз до упора и вверх на 3 — это на 3 вверх от края).
// Ответ в тайлах: { dx, dy } — экран (displayX/Y), { px, py } — параллакс (_parallaxX/Y)
function camera(game, map, at, screen) {
    const t = screenTiles(game, map, screen);
    const want = (d, p, tiles) => (num(d) ?? (num(p) ?? 0) - (tiles - 1) / 2);
    const f = map.force || null;
    const scrolls = (v) => (Array.isArray(v) ? v : [v]).map((n) => Number(n) || 0).filter(Boolean);
    let X = displayAxis(want(at.dx, at.x, t.x), map.w, t.x, map.loopX, f ? f.x : null);
    let Y = displayAxis(want(at.dy, at.y, t.y), map.h, t.y, map.loopY, f ? f.y : null);
    for (const s of scrolls(at.sx)) X = scrollAxis(X, s, map.w, t.x, map.loopX, !!f);
    for (const s of scrolls(at.sy)) Y = scrollAxis(Y, s, map.h, t.y, map.loopY, !!f);
    return { dx: X.d, dy: Y.d, px: X.p, py: Y.p };
}

// Сдвиг карты на экране в точках: MZ Tilemap.updateTransform — Math.ceil(origin), MV — Math.floor
function originOf(game, map, cam) {
    const T = map.tile;
    return game.mz ? { x: Math.ceil(cam.dx * T), y: Math.ceil(cam.dy * T) } : { x: Math.floor(cam.dx * T), y: Math.floor(cam.dy * T) };
}

// --- рисование -------------------------------------------------------------------------------------------------------

// Прямоугольник картинки на экран с прозрачностью (source-over; экран всегда непрозрачный — чёрный низ)
function blit(dst, D, src, sx, sy, dx, dy, w, h) {
    if (!src) return;
    sx = Math.floor(sx); sy = Math.floor(sy); dx = Math.floor(dx); dy = Math.floor(dy); w = Math.floor(w); h = Math.floor(h);
    const x0 = Math.max(0, -dx, -sx), y0 = Math.max(0, -dy, -sy);
    const x1 = Math.min(w, D.w - dx, src.w - sx), y1 = Math.min(h, D.h - dy, src.h - sy);
    if (x1 <= x0 || y1 <= y0) return;
    const S = src.px, SW = src.w;
    for (let j = y0; j < y1; j++) {
        let s = ((sy + j) * SW + sx + x0) * 4;
        let d = ((dy + j) * D.w + dx + x0) * 4;
        for (let i = x0; i < x1; i++, s += 4, d += 4) {
            const a = S[s + 3];
            if (a === 0) continue;
            if (a === 255) { dst[d] = S[s]; dst[d + 1] = S[s + 1]; dst[d + 2] = S[s + 2]; continue; }
            const b = 255 - a;
            dst[d] = (S[s] * a + dst[d] * b + 127) / 255 | 0;
            dst[d + 1] = (S[s + 1] * a + dst[d + 1] * b + 127) / 255 | 0;
            dst[d + 2] = (S[s + 2] * a + dst[d + 2] * b + 127) / 255 | 0;
        }
    }
}

// Тень стены (биты 0–3 слоя 4): чёрный с прозрачностью 0,5 на четверть тайла (MZ vec4(0,0,0,0.5), MV rgba(0,0,0,0.5))
function shade(dst, D, dx, dy, w, h) {
    for (let j = Math.max(0, Math.floor(dy)); j < Math.min(D.h, Math.floor(dy + h)); j++) {
        for (let i = Math.max(0, Math.floor(dx)); i < Math.min(D.w, Math.floor(dx + w)); i++) {
            const d = (j * D.w + i) * 4;
            dst[d] >>= 1; dst[d + 1] >>= 1; dst[d + 2] >>= 1;
        }
    }
}

// Обычный тайл: A5 — лист 4, B–E — 5–8 (Tilemap._addNormalTile)
function normalTile(out, D, map, sheets, id, dx, dy) {
    const T = map.tile;
    const sx = ((Math.floor(id / 128) % 2) * 8 + (id % 8)) * T;
    const sy = (Math.floor((id % 256) / 8) % 16) * T;
    blit(out, D, sheets[setOf(id)], sx, sy, dx, dy, T, T);
}

// Автотайл из четырёх четвертей по таблице формы — Tilemap._addAutotile, кадр анимации 0 (вода, водопад)
function autoTile(out, D, map, sheets, id, dx, dy) {
    const kind = Math.floor((id - ID_A1) / 48), shape = (id - ID_A1) % 48;
    const tx = kind % 8, ty = Math.floor(kind / 8);
    let bx = 0, by = 0, table = FLOOR, isTable = false;
    if (id < ID_A2) {
        if (kind === 0) { bx = 0; by = 0; } else if (kind === 1) { bx = 0; by = 3; } else if (kind === 2) { bx = 6; by = 0; } else if (kind === 3) { bx = 6; by = 3; } else {
            bx = Math.floor(tx / 4) * 8;
            by = ty * 6 + (Math.floor(tx / 2) % 2) * 3;
            if (kind % 2 === 1) { bx += 6; table = WATERFALL; }
        }
    } else if (id < ID_A3) {
        bx = tx * 2; by = (ty - 2) * 3; isTable = !!(map.flags[id] & 0x80);
    } else if (id < ID_A4) {
        bx = tx * 2; by = (ty - 6) * 2; table = WALL;
    } else {
        bx = tx * 2; by = Math.floor((ty - 10) * 2.5 + (ty % 2 === 1 ? 0.5 : 0));
        if (ty % 2 === 1) table = WALL;
    }
    const q = table[shape];
    if (!q) return;
    const w1 = map.tile / 2, h1 = map.tile / 2, src = sheets[setOf(id)];
    if (!src) return;
    for (let i = 0; i < 4; i++) {
        const [qsx, qsy] = q[i];
        const sx1 = (bx * 2 + qsx) * w1, sy1 = (by * 2 + qsy) * h1;
        const dx1 = dx + (i % 2) * w1, dy1 = dy + Math.floor(i / 2) * h1;
        if (isTable && (qsy === 1 || qsy === 5)) {
            // Стол: верх четверти — из середины блока, ножки — нижняя половина четверти
            const qsx2 = qsy === 1 ? (4 - qsx) % 4 : qsx;
            blit(out, D, src, (bx * 2 + qsx2) * w1, (by * 2 + 3) * h1, dx1, dy1, w1, h1);
            blit(out, D, src, sx1, sy1, dx1, dy1 + h1 / 2, w1, h1 / 2);
        } else {
            blit(out, D, src, sx1, sy1, dx1, dy1, w1, h1);
        }
    }
}

function tileAt(out, D, map, sheets, id, dx, dy) {
    if (!(id > 0 && id < ID_MAX)) return;
    if (isAuto(id)) autoTile(out, D, map, sheets, id, dx, dy); else normalTile(out, D, map, sheets, id, dx, dy);
}

// Нижняя половина края стола (A2 со столом) под тайлом стола сверху — Tilemap._addTableEdge
function tableEdge(out, D, map, sheets, id, dx, dy) {
    const kind = Math.floor((id - ID_A1) / 48), shape = (id - ID_A1) % 48;
    const tx = kind % 8, ty = Math.floor(kind / 8), bx = tx * 2, by = (ty - 2) * 3;
    const q = FLOOR[shape], w1 = map.tile / 2, h1 = map.tile / 2;
    for (let i = 0; i < 2; i++) {
        const [qsx, qsy] = q[2 + i];
        blit(out, D, sheets[1], (bx * 2 + qsx) * w1, (by * 2 + qsy) * h1 + h1 / 2, dx + (i % 2) * w1, dy, w1, h1 / 2);
    }
}

// Параллакс — TilingSprite во весь экран: точка экрана (x, y) — точка картинки ((x + ox) mod w, (y + oy) mod h). ox по
// Game_Map.parallaxOx: «!» в имени — едет с картой, петля — вдвое медленнее, иначе стоит (0)
async function paintParallax(out, D, game, map, cam, par) {
    if (!par || !par.name) return;
    const zero = par.name.startsWith('!');     // ImageManager.isZeroParallax: первый знак «!»
    const T = map.tile;
    const ox = zero ? cam.px * T : par.loopX ? (cam.px * T) / 2 : 0;
    const oy = zero ? cam.py * T : par.loopY ? (cam.py * T) / 2 : 0;
    const file = await findImage(game, game.dirs.parallaxes, par.name);
    const size = file && await sizeOfFile(game, file);
    if (!size || !size.w || !size.h || size.w * size.h > LIMITS.parallaxAny) return;
    const x0 = mod(Math.round(ox), size.w), y0 = mod(Math.round(oy), size.h);
    let img;
    if (size.w * size.h <= LIMITS.parallaxFull) {
        img = await pixelsOf(game, game.dirs.parallaxes, par.name);
    } else if (x0 + D.w <= size.w && y0 + D.h <= size.h) {
        // Большая картинка без повтора в окне экрана — читаем только окно, в кэш не кладём (готовый пол и так ляжет файлом по
        // ключу). По одной за раз. Окно не того размера — сбой, а не пол без параллакса: такой пол остался бы в файле навсегда
        const px = await oneBig(async () => decodeRgba(await readImage(game, file), { x: x0, y: y0, w: D.w, h: D.h }));
        if (px.length !== D.w * D.h * 4) throw new Error(`mapFloor: окно параллакса ${px.length} байт вместо ${D.w}×${D.h}`);
        blit(out, D, { w: D.w, h: D.h, px }, 0, 0, 0, 0, D.w, D.h);
        return;
    } else {
        // Большая и с повтором — целиком, но мимо кэша (он на листы) и по одной за раз
        img = await oneBig(() => loadPixels(game, game.dirs.parallaxes, par.name, LIMITS.parallaxAny));
    }
    if (!img) return;
    // Крошечная картинка (1×1, полоска) — сначала плиткой побольше: сдвиг x0, y0 в ней тот же по модулю
    const tile = tileUp(img);
    for (let y = -(y0 % tile.h); y < D.h; y += tile.h) for (let x = -(x0 % tile.w); x < D.w; x += tile.w) blit(out, D, tile, 0, 0, x, y, tile.w, tile.h);
}

// Картинка, повторённая до стороны не меньше PARALLAX_TILE_MIN (кратно своей): плитка той же картинки по кругу. Большая — как есть
function tileUp(img) {
    const kx = img.w < PARALLAX_TILE_MIN ? Math.ceil(PARALLAX_TILE_MIN / img.w) : 1;
    const ky = img.h < PARALLAX_TILE_MIN ? Math.ceil(PARALLAX_TILE_MIN / img.h) : 1;
    if (kx === 1 && ky === 1) return img;
    const w = img.w * kx, h = img.h * ky;
    const px = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) {
        const row = img.px.subarray((y % img.h) * img.w * 4, ((y % img.h) + 1) * img.w * 4);
        for (let k = 0; k < kx; k++) row.copy(px, (y * w + k * img.w) * 4);
    }
    return { w, h, px };
}

// Спрайты событий, которые сами — часть комнаты: тайл из B–E (кровать, дверь) и предмет с «!» в имени листа. Люди — нет: на
// кадре их рисует CG. upper — приоритет 2 («над персонажами»), он выше верхнего слоя тайлов
async function paintSprites(out, D, game, map, sheets, cam, sprites, upper) {
    const T = map.tile;
    for (const s of sprites) {
        if ((s.priority === 2) !== upper) continue;
        let sx = s.x - cam.dx, sy = s.y - cam.dy;
        if (map.loopX) sx = mod(sx + map.w / 2, map.w) - map.w / 2;    // Game_Map.adjustX: ближайшая копия на кольце
        if (map.loopY) sy = mod(sy + map.h / 2, map.h) - map.h / 2;
        // Sprite_Character: якорь — середина низа; у предметов и тайлов нет сдвига вверх на 6 точек (shiftY)
        const cx = Math.round(sx * T + T / 2), by = Math.round(sy * T + T);
        if (s.tileId > 0) {
            // Sprite_Character.tilesetBitmap: лист 5 + tileId/256 — только B–E
            const set = 5 + Math.floor(s.tileId / 256);
            if (set > 8) continue;
            blit(out, D, sheets[set], ((Math.floor(s.tileId / 128) % 2) * 8 + (s.tileId % 8)) * T, (Math.floor((s.tileId % 256) / 8) % 16) * T, cx - T / 2, by - T, T, T);
            continue;
        }
        const sheet = await pixelsOf(game, game.dirs.characters, s.characterName);
        if (!sheet) continue;
        const { cols, rows, col, row } = charCell(s.characterName, s.characterIndex, s.direction, s.pattern ?? 1);
        const pw = Math.floor(sheet.w / cols), ph = Math.floor(sheet.h / rows);
        blit(out, D, sheet, col * pw, row * ph, cx - Math.floor(pw / 2), by - ph, pw, ph);
    }
}

// Клетка листа персонажа, как её берёт Sprite_Character: «$» в начале имени (ImageManager.isBigCharacter) — один персонаж
// 3×4 клетки, иначе восемь персонажей 4×2 по 3×4 (лист 12×8). Столбец — кадр шага (pattern), строка — направление. frames —
// кадров на персонажа у листа плагина кадров (gallerySprites.framesOf: «[8 8 8 8]», «%(8)»), 0 — обычные три. Ответ:
// { big, cols, rows, col, row } — размер сетки листа и клетка в ней (и для анимаций спрайтов в галерее, gallerySprites.js)
function charCell(name, index, direction, pattern, frames = 0) {
    const big = /^[!$]*\$/.test(String(name || ''));
    const idx = big ? 0 : (index | 0);
    const w = frames > 0 ? frames : 3;
    return { big, cols: big ? w : 4 * w, rows: big ? 4 : 8, col: (idx % 4) * w + (pattern | 0), row: Math.floor(idx / 4) * 4 + Math.max(0, ((direction || 2) - 2) / 2) };
}

// Тон экрана (223): фильтр на всё, что под картинками, — карту и чёрный низ; картинки он не трогает. tone — [r, g, b, gray].
// Сначала серый, потом сдвиг цвета. Серый: MZ (ColorFilter) снижает насыщенность HSL — к середине между наибольшим и
// наименьшим каналом, MV (ToneFilter, PIXI saturate) — к среднему из трёх
function applyTone(game, out, tone) {
    if (!tone) return;
    const [r, g, b] = tone, k = tone[3] / 255;
    for (let i = 0; i < out.length; i += 4) {
        let R = out[i], G = out[i + 1], B = out[i + 2];
        if (k) {
            if (game.mz) {
                const l = (Math.max(R, G, B) + Math.min(R, G, B)) / 2;
                R = l + (R - l) * (1 - k); G = l + (G - l) * (1 - k); B = l + (B - l) * (1 - k);
            } else {
                const m = (R + G + B) / 3;
                R += (m - R) * k; G += (m - G) * k; B += (m - B) * k;
            }
        }
        out[i] = Math.max(0, Math.min(255, Math.round(R + r)));
        out[i + 1] = Math.max(0, Math.min(255, Math.round(G + g)));
        out[i + 2] = Math.max(0, Math.min(255, Math.round(B + b)));
    }
}

// Какие листы нужны видимой части карты (и спрайтам-тайлам): только их и читаем
function neededSets(map, cells, sprites) {
    const need = new Set();
    for (const id of cells) if (id > 0 && id < ID_MAX) need.add(setOf(id));
    for (const s of sprites) if (s.tileId > 0 && 5 + Math.floor(s.tileId / 256) <= 8) need.add(5 + Math.floor(s.tileId / 256));
    return need;
}

// Экран: чёрный низ (Spriteset_Base._blackScreen), параллакс, нижний слой, спрайты приоритета 0/1, верхний слой («звёзды»),
// спрайты 2, тон. cam — ответ camera. opts: { sprites, tone, par } (как у floorPlan, уже приведённые). Ответ — { w, h, px }
// RGBA, непрозрачный
async function paint(game, map, cam, screen, opts = {}) {
    const sprites = Array.isArray(opts.sprites) ? opts.sprites : [];
    const par = opts.par === undefined || opts.par === null ? map.parallax : opts.par;
    const D = { w: screen.w, h: screen.h };
    const out = Buffer.alloc(D.w * D.h * 4);
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    await paintParallax(out, D, game, map, cam, par);
    const T = map.tile;
    const o = originOf(game, map, cam);
    const startX = Math.floor(o.x / T), startY = Math.floor(o.y / T);
    const cols = Math.ceil((D.w + o.x - startX * T) / T) + 1, rows = Math.ceil((D.h + o.y - startY * T) / T) + 1;
    const read = (x, y, z) => {
        if (map.loopX) x = mod(x, map.w);
        if (map.loopY) y = mod(y, map.h);
        return x >= 0 && x < map.w && y >= 0 && y < map.h ? map.data[(z * map.h + y) * map.w + x] || 0 : 0;
    };
    // Клетки видимой части: [z0, z1, z2, z3, тени, z1 клетки выше] — читаем один раз на оба слоя
    const grid = [];
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
            const mx = startX + x, my = startY + y;
            grid.push([read(mx, my, 0), read(mx, my, 1), read(mx, my, 2), read(mx, my, 3), read(mx, my, 4), read(mx, my - 1, 1)]);
        }
    }
    const sheets = [];
    const need = neededSets(map, grid.flatMap((c) => [c[0], c[1], c[2], c[3], c[5]]), sprites);
    for (let i = 0; i < 9; i++) sheets.push(need.has(i) && map.sheets[i] ? await pixelsOf(game, game.dirs.tilesets, map.sheets[i].name) : null);
    const higher = (id) => !!(map.flags[id] & 0x10);
    const tableTile = (id) => isA2(id) && !!(map.flags[id] & 0x80);
    for (const upper of [false, true]) {
        if (upper) await paintSprites(out, D, game, map, sheets, cam, sprites, false);
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                const [t0, t1, t2, t3, sh, up1] = grid[y * cols + x];
                const dx = (startX + x) * T - o.x, dy = (startY + y) * T - o.y;
                if (!upper) {
                    if (!higher(t0)) tileAt(out, D, map, sheets, t0, dx, dy);
                    if (!higher(t1)) tileAt(out, D, map, sheets, t1, dx, dy);
                    if (sh & 0x0f) for (let i = 0; i < 4; i++) if (sh & (1 << i)) shade(out, D, dx + (i % 2) * T / 2, dy + Math.floor(i / 2) * T / 2, T / 2, T / 2);
                    if (tableTile(up1) && !tableTile(t1) && !isShadowing(t0)) tableEdge(out, D, map, sheets, up1, dx, dy);
                    if (!higher(t2)) tileAt(out, D, map, sheets, t2, dx, dy);
                    if (!higher(t3)) tileAt(out, D, map, sheets, t3, dx, dy);
                } else {
                    for (const id of [t0, t1, t2, t3]) if (higher(id)) tileAt(out, D, map, sheets, id, dx, dy);
                }
            }
        }
    }
    await paintSprites(out, D, game, map, sheets, cam, sprites, true);
    applyTone(game, out, opts.tone || null);
    return { w: D.w, h: D.h, px: out };
}

// Сколько экрана нарисовано тайлами: filled — доля клеток экрана внутри карты, где есть хоть один тайл с листом (или под ними
// параллакс). Мало (< 0,6) — карту рисует плагин (слои-картинки, дудады) или место пустое: такой пол брать нельзя. inMap — доля
// экрана, занятая картой (у маленькой комнаты по бокам чёрное, как в игре)
function coverage(game, map, cam, screen, par = null) {
    const T = map.tile;
    const o = originOf(game, map, cam);
    const parName = (par === null || par === undefined ? map.parallax : par).name;
    let cells = 0, filled = 0, total = 0;
    for (let my = Math.floor(o.y / T); my * T < o.y + screen.h; my++) {
        for (let mx = Math.floor(o.x / T); mx * T < o.x + screen.w; mx++) {
            total++;
            const x = map.loopX ? mod(mx, map.w) : mx, y = map.loopY ? mod(my, map.h) : my;
            if (x < 0 || x >= map.w || y < 0 || y >= map.h) continue;
            cells++;
            // Параллакс за картой — тоже комната (карта-картинка «!»: тайлов нет совсем, рисунок весь в параллаксе)
            let any = !!parName;
            for (let z = 0; z < 4 && !any; z++) {
                const id = map.data[(z * map.h + y) * map.w + x];
                any = id > 0 && id < ID_MAX && !!map.sheets[setOf(id)];
            }
            if (any) filled++;
        }
    }
    return { filled: cells ? filled / cells : 0, inMap: total ? cells / total : 0 };
}

// Страница события, которую игра покажет, пока ничего не включено: последняя без условий. Прогон событий (galleryScenes) знает
// переключатели и может выбрать свою — pageOf
function plainPage(ev) {
    for (let i = ev.pages.length - 1; i >= 0; i--) {
        const c = ev.pages[i].conditions || {};
        if (!c.switch1Valid && !c.switch2Valid && !c.variableValid && !c.selfSwitchValid && !c.itemValid && !c.actorValid) return ev.pages[i];
    }
    return null;
}

// Спрайты-предметы карты: у каждого события — страница pageOf(событие) (номер с 0, страница или null; по умолчанию plainPage),
// с неё тайл B–E или лист с «!» в начале имени. Ответ — [{ x, y, tileId, characterName, characterIndex, direction, pattern,
// priority }]
function spritesOf(map, pageOf = plainPage) {
    const out = [];
    for (const ev of map?.events || []) {
        let page = pageOf(ev);
        if (Number.isInteger(page)) page = ev.pages[page] || null;
        const im = page?.image;
        if (!im) continue;
        const name = typeof im.characterName === 'string' ? im.characterName : '';
        if (!(im.tileId > 0) && !/^[!$]*!/.test(name)) continue;
        out.push({ x: ev.x, y: ev.y, tileId: im.tileId | 0, characterName: im.tileId > 0 ? '' : name, characterIndex: im.characterIndex | 0, direction: im.direction | 0 || 2, pattern: Number.isInteger(im.pattern) ? im.pattern : 1, priority: page.priorityType ?? 1 });
    }
    return out;
}

// --- ключ, файл, рисование в файл ------------------------------------------------------------------------------------

// Тон: [r, g, b, gray] в пределах движка или null (нет тона — пол тот же, что без него)
function normTone(tone) {
    if (!Array.isArray(tone)) return null;
    const t = [0, 1, 2, 3].map((i) => Math.round(Math.max(i < 3 ? -255 : 0, Math.min(255, Number(tone[i]) || 0))));
    return t.some(Boolean) ? t : null;
}

// Параллакс после 284 «Сменить параллакс»: { name, loopX, loopY } ('' — без параллакса) или null (как в карте)
function normPar(par) {
    if (par === null || par === undefined) return null;
    if (typeof par === 'string') return { name: par, loopX: false, loopY: false };
    return { name: typeof par.name === 'string' ? par.name : '', loopX: !!par.loopX, loopY: !!par.loopY };
}

const r4 = (v) => Math.round(Number(v) * 10000) / 10000;
const spriteRow = (s) => [s.x, s.y, s.tileId | 0, s.characterName || '', s.characterIndex | 0, s.direction | 0, s.pattern ?? 1, s.priority ?? 1];

// Ключ пола: версия рисунка, отметка содержимого карты (openMap: клетки, листы, параллакс), карта и размер тайла, камера после
// упора (кадры с разных клеток посреди комнаты делят один файл), экран, тон, параллакс, спрайты. Масштаб в ключ не входит: это
// правило отрисовки, а не другой пол — хэш кадра от него не меняется; он только в имени файла (floorFile)
function floorKey(game, map, cam, screen, { tone = null, par = null, sprites = [] } = {}) {
    const s = JSON.stringify([FLOOR_VERSION, map.stamp || '', map.id, map.tile, game.mz ? 1 : 0, r4(cam.dx), r4(cam.dy), r4(cam.px), r4(cam.py), screen.w, screen.h, normTone(tone), normPar(par), sprites.map(spriteRow)]);
    return crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
}

// Файл пола: <dir>/<ключ>.png, увеличенный — <ключ>-2x.png. PNG, а не WebP: без потерь, размер читается из заголовка, как у
// остальных источников склейки, и помощнику уходит обычной картинкой
const floorFile = (dir, key, scale = 1) => path.join(dir, `${key}${scale > 1 ? `-${scale}x` : ''}.png`);
// Ключ пола по имени готового файла (обратное floorFile); не файл пола — null
const keyOfFile = (name) => { const m = /^([0-9a-f]{20})(?:-\dx)?\.png$/.exec(name); return m ? m[1] : null; };

function checkScreen(screen) {
    const w = Math.round(Number(screen?.w)), h = Math.round(Number(screen?.h));
    if (!(w >= 16 && h >= 16 && w <= SCREEN_MAX && h <= SCREEN_MAX)) throw new Error(`mapFloor: странный экран ${screen?.w}×${screen?.h}`);
    return { w, h };
}

// Пол для кадра без рисования — синхронно, карта уже открыта (openMap): камера после упора, ключ и доля экрана с тайлами.
// at — как у camera; opts: { tone, par, sprites } (sprites не дали — предметы по plainPage). spec — что хранить в кадре и
// отдать renderFloor: { id, dx, dy, px, py, tone, par, sprites }; sprites по plainPage можно не хранить — renderFloor возьмёт
// те же, и ключ совпадёт. null — нет игры, карты или экран странный: кадр без пола
function floorPlan(game, map, at, screen, opts = {}) {
    if (!game || !map) return null;
    try { screen = checkScreen(screen); } catch { return null; }
    const cam = camera(game, map, at || {}, screen);
    const tone = normTone(opts.tone), par = normPar(opts.par);
    const sprites = Array.isArray(opts.sprites) ? opts.sprites : spritesOf(map);
    const key = floorKey(game, map, cam, screen, { tone, par, sprites });
    return { key, cam, cover: coverage(game, map, cam, screen, par), spec: { id: map.id, dx: cam.dx, dy: cam.dy, px: cam.px, py: cam.py, tone, par, sprites } };
}

// RGBA → PNG через ffmpeg. scale — целое k: тайлы увеличиваются ближайшим соседом, без мыла
function encode(img, file, scale = 1) {
    return new Promise((resolve, reject) => {
        const vf = scale > 1 ? ['-vf', `scale=${img.w * scale}:${img.h * scale}:flags=neighbor`] : [];
        const proc = spawn('ffmpeg', ['-v', 'error', '-y', ...FFMPEG_ONE, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${img.w}x${img.h}`, '-i', 'pipe:0', ...vf, '-frames:v', '1', '-pix_fmt', 'rgb24', '-c:v', 'png', '-f', 'image2', file]);
        let err = '';
        const timer = setTimeout(() => proc.kill('SIGKILL'), DECODE_TIMEOUT_MS);
        proc.stderr.on('data', (d) => { err += d; });
        proc.stdin.on('error', () => {});
        proc.on('error', (e) => { clearTimeout(timer); reject(e); });
        proc.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(file) : reject(new Error(`ffmpeg ${code}: ${err.slice(-200)}`)); });
        proc.stdin.end(img.px);
    });
}

// Папка игры — только для чтения: пол туда не пишем, даже если позвали с такой папкой по ошибке
function insideGame(game, dir) {
    const base = path.basename(game.root) === 'www' ? path.dirname(game.root) : game.root;
    const rel = path.relative(path.resolve(base), path.resolve(dir));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

const jobs = new Map();       // файл → Promise: один пол, попрошенный дважды сразу, рисуется один раз
const fails = new Map();      // файл → { at, err }: недавний сбой (FAIL_TTL_MS)

// Очередь рисования: плеер просит до 24 кадров разом, а каждый новый пол — paint в памяти и свой ffmpeg. Рисуем по FLOOR_PARALLEL,
// остальные ждут своей очереди (одинаковые запросы до очереди не доходят: их сводит jobs)
const FLOOR_PARALLEL = 2;
let floorBusy = 0;
const floorWait = [];
function inQueue(work) {
    return new Promise((resolve, reject) => {
        const run = () => {
            floorBusy++;
            work().then(resolve, reject).finally(() => { floorBusy--; const next = floorWait.shift(); if (next) next(); });
        };
        if (floorBusy < FLOOR_PARALLEL) run(); else floorWait.push(run);
    });
}

// Пол в файл по spec из floorPlan. dir — папка кэша (_media/<игра>/maps). opts.scale — целое 1…4 (W2-hires: склейка в
// разрешении CG). Готовый файл с тем же ключом не рисуется заново. Ответ — { file, key, cached } или null (карты нет)
async function renderFloor(game, spec, screen, dir, opts = {}) {
    if (!game || !spec) return null;
    screen = checkScreen(screen);
    const scale = Math.round(Number(opts.scale) || 1);
    if (!(scale >= 1 && scale <= SCALE_MAX)) throw new Error(`mapFloor: масштаб ${opts.scale}`);
    if (insideGame(game, dir)) throw new Error('mapFloor: папка кэша внутри папки игры');
    const map = await openMap(game, spec?.id);
    if (!map) return null;
    const cam = { dx: num(spec.dx) ?? 0, dy: num(spec.dy) ?? 0 };
    cam.px = num(spec.px) ?? cam.dx;
    cam.py = num(spec.py) ?? cam.dy;
    const tone = normTone(spec.tone), par = normPar(spec.par);
    const sprites = Array.isArray(spec.sprites) ? spec.sprites : spritesOf(map);
    const key = floorKey(game, map, cam, screen, { tone, par, sprites });
    const file = floorFile(dir, key, scale);
    if (await fsp.stat(file).then((s) => s.size > 0, () => false)) return { file, key, cached: true };
    const failed = fails.get(file);
    if (failed && Date.now() - failed.at < FAIL_TTL_MS) throw failed.err;
    if (!jobs.has(file)) {
        const job = inQueue(async () => {
            // Через module.exports: тест подменяет paint, чтобы считать одновременные рисования
            const img = await module.exports.paint(game, map, cam, screen, { sprites, tone, par });
            await fsp.mkdir(dir, { recursive: true });
            // Во временный файл и переименованием: недописанный пол не должен выглядеть готовым (.tmp убирает уборка галереи)
            const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
            try {
                await encode(img, tmp, scale);
                await fsp.rename(tmp, file);
            } catch (e) {
                await fsp.rm(tmp, { force: true });
                throw e;
            }
            fails.delete(file);
            return { file, key, cached: false };
        }).catch((e) => {
            fails.set(file, { at: Date.now(), err: e });
            if (fails.size > FAILS_MAX) fails.delete(fails.keys().next().value);
            throw e;
        }).finally(() => jobs.delete(file));
        jobs.set(file, job);
    }
    return jobs.get(file);
}

// Забыть игру (обновили или удалили): листы и карты уходят из памяти
function forget(root) {
    dropGame(root);
    dropGame(path.join(root, 'www'));
    if (path.basename(root) === 'www') dropGame(path.dirname(root));
}

module.exports = {
    openGame, openMap, camera, coverage, floorPlan, floorKey, floorFile, keyOfFile, renderFloor, paint, spritesOf, plainPage, encode, forget, charCell,
    // для тестов
    FLOOR, WALL, WATERFALL, LIMITS, pngSize, decodeRgba, tilePlugin,
};
