const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const LZString = require('lz-string');
const { headOf, decrypt, pngKey, artKey } = require('./rpgCrypt.js');
const { note, readAgain } = require('./trouble.js');

// Файлы игры, которые автор зашифровал поверх RPG Maker. Tin Lantern держит System.json и события в
// AES (CryptoJS, формат OpenSSL «Salted__», в base64 — «U2FsdGVkX1…»), а пароль — в своём же коде:
// CryptoJS.AES.decrypt(file, "…") в rmmz_managers.js. Игра в браузере расшифровывает так же; галерее и звуку без
// этого не прочитать ни событий, ни ключа картинок
const SALTED = 'U2FsdGVkX1';
const PASS_RE = /AES\s*\.\s*decrypt\s*\(\s*[\w$.[\]]+\s*,\s*(["'])((?:\\.|(?!\1)[^\\\n])+)\1/g;
const JS_MAX = 8 * 1024 * 1024;
const passes = new Map();      // папка игры → Promise<пароли из кода (у плагинов сохранений бывают свои)>
const keys = new Map();        // папка игры → Promise<ключ картинок (hex) | ''>
const CACHE_MAX = 200;

const remember = (map, k, v) => { if (map.size >= CACHE_MAX) map.delete(map.keys().next().value); map.set(k, v); return v; };

// Пустые ответы не запоминаем: игру могли докачивать или распаковывать, и в следующий раз найдётся
function cached(map, root, make) {
    if (map.has(root)) return map.get(root);
    const job = make().then((v) => { if (!v || (Array.isArray(v) && !v.length)) map.delete(root); return v; }, (e) => { map.delete(root); throw e; });
    return remember(map, root, job);
}

function aesPasses(root) {
    return cached(passes, root, async () => {
        const found = [];
        for (const dir of ['js', path.join('js', 'plugins')]) {
            let names = [];
            try { names = (await fsp.readdir(path.join(root, dir))).filter((n) => n.endsWith('.js')); } catch { continue; }
            for (const n of names) {
                const file = path.join(root, dir, n);
                const st = await fsp.stat(file).catch(() => null);
                if (!st || st.size > JS_MAX) continue;
                for (const m of (await fsp.readFile(file, 'utf8').catch(() => '')).matchAll(PASS_RE)) {
                    const pass = m[2].replace(/\\(.)/g, '$1');
                    if (!found.includes(pass)) found.push(pass);
                }
            }
        }
        return found;
    });
}

// OpenSSL: соль после «Salted__», ключ и IV — EVP_BytesToKey на MD5 (так делает CryptoJS с паролем-строкой)
function opensslDecrypt(b64, pass) {
    const buf = Buffer.from(b64.trim(), 'base64');
    if (buf.subarray(0, 8).toString('latin1') !== 'Salted__') throw new Error('не OpenSSL');
    const salt = buf.subarray(8, 16);
    let d = Buffer.alloc(0);
    let prev = Buffer.alloc(0);
    while (d.length < 48) { prev = crypto.createHash('md5').update(Buffer.concat([prev, Buffer.from(pass, 'utf8'), salt])).digest(); d = Buffer.concat([d, prev]); }
    const decipher = crypto.createDecipheriv('aes-256-cbc', d.subarray(0, 32), d.subarray(32, 48));
    return Buffer.concat([decipher.update(buf.subarray(16)), decipher.final()]).toString('utf8');
}

// Путь внутри игры — для отметок «не прочиталось» (utils/trouble.js)
const inGame = (root, file) => path.relative(root, file).replace(/\\/g, '/');

// Текст файла игры: обычный — как есть, зашифрованный AES — расшифрованный (пароля не нашли — как есть)
async function readGameText(root, file) {
    const text = (await readAgain(inGame(root, file), () => fsp.readFile(file, 'utf8'))).replace(/^﻿/, '');
    if (!text.startsWith(SALTED)) return text;
    // Паролей в коде бывает несколько: подходит тот, с которым текст расшифровывается без ошибки
    for (const pass of await aesPasses(root)) {
        try { return opensslDecrypt(text, pass).replace(/^﻿/, ''); } catch { /* следующий */ }
    }
    return text;
}

// Текст -> JSON. Не JSON, но весь из букв base64 — LZString: так игра сжимает свою базу сама (compressToBase64)
const B64 = /^[A-Za-z0-9+/=\r\n]+$/;
function parseData(text) {
    try { return JSON.parse(text); } catch { /* дальше */ }
    const t = text.trim();
    if (t.length < 8 || !B64.test(t)) return null;
    try {
        const s = LZString.decompressFromBase64(t);
        return s && /^\s*[[{]/.test(s) ? JSON.parse(s) : null;
    } catch { return null; }
}

// Игра переименовала расширение базы: нет data/<Имя>.json, зато у трёх и больше стандартных имён одно и то же другое
// расширение (Cobalt Reach: .lzpack). Резервные копии (.bak, .old…) и двойные расширения — не база
const DB_NAMES = new Set(['actors', 'classes', 'skills', 'items', 'weapons', 'armors', 'enemies', 'troops', 'states', 'animations', 'tilesets', 'commonevents', 'system', 'mapinfos']);
const BACKUP_EXT = /^(?:bak|old|orig|tmp|backup|bk|swp)$/i;
const packs = new Map();       // папка data → Promise<{ stamp, ext, files: имя без расширения (нижним регистром) → имя файла }>
const mapLists = new Map();    // папка data → Promise<{ stamp, ids: [[номер, имя файла]] , infos }>

// Память по mtime папки: докачали или обновили игру — разбор заново
const byDir = (map, dir, make) => fsp.stat(dir).then((st) => {
    const stamp = String(st.mtimeMs);
    const had = map.get(dir);
    if (had) return had.then((v) => (v.stamp === stamp ? v : fresh(map, dir, stamp, make)), () => fresh(map, dir, stamp, make));
    return fresh(map, dir, stamp, make);
}, () => null);
function fresh(map, dir, stamp, make) {
    const job = make().then((v) => ({ stamp, ...v }), (e) => { map.delete(dir); throw e; });
    return remember(map, dir, job);
}

const packedOf = (dir) => byDir(packs, dir, async () => {
    const names = await readAgain('data', () => fsp.readdir(dir));
    const have = new Set(names.map((n) => n.toLowerCase()));
    const count = new Map();
    const files = new Map();
    for (const n of names) {
        const m = /^([A-Za-z]+)\.([A-Za-z0-9_]+)$/.exec(n);
        if (!m || !DB_NAMES.has(m[1].toLowerCase()) || /^json$/i.test(m[2]) || BACKUP_EXT.test(m[2]) || have.has(`${m[1].toLowerCase()}.json`)) continue;
        const ext = m[2].toLowerCase();
        count.set(ext, (count.get(ext) || 0) + 1);
        files.set(`${ext}:${m[1].toLowerCase()}`, n);
    }
    let ext = '';
    for (const [e, c] of count) if (c >= 3 && (!ext || c > count.get(ext))) ext = e;
    return { ext, files };
}).catch(() => null);   // папка не прочиталась: ответ «базы нет» не запоминаем (byDir), спросят — прочитаем снова

// Нет MapInfos.json: список карт — из файлов MapNNN.json (номер из трёх и больше цифр, как просит игра). Название —
// displayName из начала файла (в RPG Maker он стоит в первых килобайтах), иначе ''. Массив по номеру, как у MapInfos
const mapsOf = (dir) => byDir(mapLists, dir, async () => {
    const found = (await readAgain('data', () => fsp.readdir(dir))).map((n) => [n, /^Map(\d{3,})\.json$/i.exec(n)]).filter(([, m]) => m).map(([n, m]) => [Number(m[1]), n]);
    const infos = [null];
    for (const [id, n] of found) {
        let name = '';
        const fh = await fsp.open(path.join(dir, n), 'r').catch(() => null);
        if (fh) {
            try {
                const buf = Buffer.alloc(8192);
                const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
                const m = /"displayName"\s*:\s*("(?:\\.|[^"\\])*")/.exec(buf.subarray(0, bytesRead).toString('utf8'));
                if (m) { try { name = String(JSON.parse(m[1])); } catch { /* имя не разобралось */ } }
            } finally { await fh.close(); }
        }
        while (infos.length <= id) infos.push(null);
        infos[id] = { id, name, parentId: 0, order: id, expanded: false, scrollX: 0, scrollY: 0 };
    }
    return { count: found.length, list: infos };
}).catch(() => null);

// Упакованное расширение базы игры (без точки) или '' — по папке data/. Галерея берёт его как отметку пересборки
async function packedData(root) {
    const dir = await dataFolder(root);
    return dir ? ((await packedOf(dir))?.ext || '') : '';
}

// Папка данных — та же, что у dataOf() сервисов: data/ рядом с img
async function dataFolder(root) {
    const dir = path.join(root, 'data');
    return (await fsp.stat(path.join(dir, 'System.json')).catch(() => null)) ? dir : null;
}

// Если .json нет вовсе (ENOENT): упакованный сосед, а для MapInfos — список карт с диска. Существующий, но битый .json — null, и
// сборке галереи про него сказано (trouble.note): файл есть, а сцен из него не будет
async function readGameJson(root, file) {
    const parsed = (t, f) => {
        const v = parseData(t);
        if (v === null && t.trim() !== 'null') note(`${inGame(root, f)} не разобран`);
        return v;
    };
    let text;
    try { text = await readGameText(root, file); } catch (e) { if (e.code !== 'ENOENT') return null; }
    if (text !== undefined) return parsed(text, file);
    const dir = path.dirname(file);
    const m = /^([A-Za-z]+)\.json$/i.exec(path.basename(file));
    if (!m || path.basename(dir).toLowerCase() !== 'data') return null;
    const pk = await packedOf(dir);
    const name = pk?.ext && pk.files.get(`${pk.ext}:${m[1].toLowerCase()}`);
    if (name) {
        const v = await readGameText(root, path.join(dir, name)).then((t) => parsed(t, path.join(dir, name)), () => null);
        if (v) return v;
    }
    if (/^mapinfos$/i.test(m[1]) && !name) {
        const maps = await mapsOf(dir);
        if (maps?.count) return maps.list;
    }
    return null;
}

// Отметка данных игры для памяти «один разбор на отметку»: System.json (mtime|size), как было, и свой формат/карты с диска,
// если игра читается через них. У обычной игры строка прежняя — её разборы не пересчитываются
async function dataStamp(root) {
    const dir = await dataFolder(root);
    const st = dir && await fsp.stat(path.join(dir, 'System.json')).catch(() => null);
    if (!st) return null;
    let stamp = `${st.mtimeMs}|${st.size}`;
    const pk = await packedOf(dir);
    if (pk?.ext) stamp += `|packed:${pk.ext}`;
    if (!(await fsp.stat(path.join(dir, 'MapInfos.json')).catch(() => null)) && !(pk?.ext && pk.files.has(`${pk.ext}:mapinfos`))) {
        const maps = await mapsOf(dir);
        if (maps?.count) stamp += `|maps:${maps.count}`;
    }
    return stamp;
}

// Первая зашифрованная картинка игры: сначала img/pictures, потом остальные папки img
async function encryptedSample(root) {
    const img = path.join(root, 'img');
    let dirs = [];
    try { dirs = (await fsp.readdir(img, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return null; }
    dirs.sort((a, b) => (b === 'pictures') - (a === 'pictures'));
    for (const d of dirs) {
        let names = [];
        try { names = await fsp.readdir(path.join(img, d)); } catch { continue; }
        const n = names.find((x) => /\.(png_|rpgmvp)$/i.test(x));
        if (n) return path.join(img, d, n);
    }
    return null;
}

// Ключ картинок и звука (hex) для utils/rpgCrypt.js decrypt. Вид шифра — по первой зашифрованной картинке: у ART ключ свой
// (MD5 от encryptionKey), у штатного — сам encryptionKey. Нет его в System.json (System.json зашифрован, ключ вырезан) — из
// самой картинки (rpgCrypt.pngKey): первые 16 байт PNG у всех одни и те же, а в файле они сложены с ключом по XOR
function mediaKey(root) {
    return cached(keys, root, async () => {
        const system = await readGameJson(root, path.join(root, 'data', 'System.json'));
        const own = system && typeof system.encryptionKey === 'string' ? system.encryptionKey : '';
        const head = await sampleHead(root);
        if (headOf(head) === 32) {
            // Ключ из System.json бывает не тем, которым зашифрованы картинки (переупакованная сборка): пробуем его на картинке
            const k = own ? artKey(own) : '';
            return k && /^(\x89PNG|RIFF)/.test(decrypt(head, k).subarray(0, 4).toString('latin1')) ? k : pngKey(head);
        }
        if (/^[0-9a-f]{32}$/i.test(own)) return own;
        return pngKey(head);
    });
}

// Начало первой зашифрованной картинки: заголовок и первые 16 байт PNG (у ART заголовок 32 байта). null — нет такой
async function sampleHead(root) {
    const sample = await encryptedSample(root);
    const fh = sample && await fsp.open(sample, 'r').catch(() => null);
    if (!fh) return null;
    try {
        const buf = Buffer.alloc(48);
        const { bytesRead } = await fh.read(buf, 0, 48, 0);
        return buf.subarray(0, bytesRead);
    } finally {
        await fh.close();
    }
}

// Игру обновили — пароль и ключ могли смениться
function forgetGame(root) {
    passes.delete(root);
    keys.delete(root);
    packs.delete(path.join(root, 'data'));
    mapLists.delete(path.join(root, 'data'));
}

module.exports = { readGameText, readGameJson, packedData, dataStamp, mediaKey, forgetGame, opensslDecrypt };
