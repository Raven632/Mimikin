// Игры на RPG Maker XP, VX и VX Ace (движок RGSS): одно место, где решаем, что папка — такая игра, на какой она
// версии движка, как называется и просит ли RTP. На это опираются загрузка, база, запуск и сейвы — решение должно
// быть одно на всех, иначе загрузка записала бы игру одним движком, а запуск отдал бы другим.
// Только читаем: в папку игры ничего не пишем. Без зависимостей — модуль берут и тесты, и фикстура.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const RGSS_ENGINES = ['xp', 'vx', 'vxace'];
const isRgssEngine = (e) => RGSS_ENGINES.includes(e);
// Слоты, которые пишет движок: XP Save1.rxdata, VX Save1.rvdata, VX Ace Save01.rvdata2
const RGSS_SLOT_RE = /^save\d{1,3}\.(?:rxdata|rvdata2?)$/i;
// Все файлы папки сейвов, которые синхронизируем (слоты + Global.rvdata2 и т. п. от скриптов), без путей.
// Копия — в rgss/player/saveSync.js (браузер не возьмёт CJS); тест сверяет, что они совпадают
const RGSS_SAVE_FILE_RE = /^[\w .()+-]{1,80}\.(?:rxdata|rvdata2?)$/i;
const ENGINE_NAMES = { xp: 'RPG Maker XP', vx: 'RPG Maker VX', vxace: 'RPG Maker VX Ace' };

// Game.ini больше 64 КБ не бывает — такой файл не читаем вовсе
const INI_MAX = 64 * 1024;
// Архив игры ищем среди первых 200 файлов корня: у настоящей игры в корне их единицы, а читать каждый файл огромной папки незачем
const ARCHIVE_SCAN = 200;
// Сколько папок самое большее обходим в поиске Game.ini: распакованная игра — тысячи папок картинок, а игра лежит в первых уровнях
const MAX_DIRS = 5000;
// «RGSSAD\0» + версия: 1 у XP и VX (.rgssad/.rgss2a), 3 у VX Ace (.rgss3a)
const MAGIC = Buffer.from('RGSSAD\0', 'latin1');
// В эти папки игру не ищем: служебные (точка, мусор macOS) и www — это MV/MZ
const skipDir = (name) => name.startsWith('.') || name === '__MACOSX' || name.toLowerCase() === 'www';
// O_NONBLOCK: если вместо файла окажется канал (FIFO), открытие не повиснет; O_NOFOLLOW — ссылку не открываем
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);

const list = (dir) => fsp.readdir(dir, { withFileTypes: true }).then(
    (items) => items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    () => []);
// Имя без учёта регистра: игры приходят с Windows («DATA/scripts.rvdata2»), а Linux регистр различает.
// Ссылки не считаются ни файлом, ни папкой (Dirent смотрит на саму ссылку): они могут вести из папки игры наружу
function pick(items, name, kind) {
    const low = name.toLowerCase();
    return items.find((i) => i.name.toLowerCase() === low && (kind === 'dir' ? i.isDirectory() : i.isFile())) || null;
}

// Небольшой обычный файл целиком; ссылку, канал и файл больше max не читаем (null)
async function readRegular(file, max) {
    const fh = await fsp.open(file, OPEN_FLAGS);
    try {
        const st = await fh.stat();
        if (!st.isFile() || st.size > max) return null;
        const buf = Buffer.alloc(st.size);
        const { bytesRead } = await fh.read(buf, 0, st.size, 0);
        return buf.subarray(0, bytesRead);
    } finally {
        await fh.close();
    }
}

async function readHead(file, n) {
    const fh = await fsp.open(file, OPEN_FLAGS);
    try {
        const st = await fh.stat();
        if (!st.isFile()) return null;
        const buf = Buffer.alloc(n);
        const { bytesRead } = await fh.read(buf, 0, n, 0);
        return buf.subarray(0, bytesRead);
    } finally {
        await fh.close();
    }
}

const strict = (enc, buf) => { try { return new TextDecoder(enc, { fatal: true }).decode(buf); } catch { return null; } };
const KANA = /[぀-ヿ]/;
const KANJI = /[一-鿿！-～　-〿]/;
const HALF_KANA = /[｡-ﾟ]/;
const PUA = /[-]/;
// 3 и больше байта подряд из C0–FF — русские буквы cp1251; в западных cp1252 так подряд почти не бывает («Größe» — два)
function highRun(buf) {
    let run = 0;
    for (const b of buf) {
        run = b >= 0xC0 ? run + 1 : 0;
        if (run >= 3) return true;
    }
    return false;
}

// Game.ini пишет Windows в кодировке системы: у японских игр Shift_JIS, у русских cp1251, у западных cp1252.
// Метки в файле нет — угадываем по байтам. Shift_JIS читает без ошибки и многие русские слова («Мир» → «ﾌ頏»),
// поэтому верим ему, только если вышла кана или кандзи без полуширинной катаканы и без частной области:
// заглавная буква cp1251 (C0–DF) в Shift_JIS — полуширинная катакана, пара строчных с F0–F9 — частная область
function decodeIni(buf) {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return new TextDecoder('utf-8').decode(b.subarray(3));
    if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b.subarray(2));
    if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b.subarray(2));
    const utf8 = strict('utf-8', b);
    if (utf8 !== null) return utf8;
    const sjis = strict('shift_jis', b);
    if (sjis !== null && (KANA.test(sjis) || (KANJI.test(sjis) && !HALF_KANA.test(sjis) && !PUA.test(sjis)))) return sjis;
    // Node без полного ICU кодовых страниц Windows не знает — тогда латиница, но не падение
    const ansi = highRun(b) ? 'windows-1251' : 'windows-1252';
    try { return new TextDecoder(ansi).decode(b); } catch { return new TextDecoder('latin1').decode(b); }
}

// INI как его читает Windows: секции и ключи без учёта регистра, строки с «;» или «#» в начале — комментарии,
// у повторного ключа главнее первый. Объекты без прототипа: имя секции или ключа «__proto__» ничего не сломает
function parseIni(text) {
    const out = Object.create(null);
    let section = null;
    for (const raw of String(text).replace(/^﻿/, '').split(/\r\n|\r|\n/)) {
        const line = raw.trim();
        if (!line || line[0] === ';' || line[0] === '#') continue;
        const head = /^\[([^\]]*)\]/.exec(line);
        if (head) {
            section = head[1].trim().toLowerCase();
            if (!out[section]) out[section] = Object.create(null);
            continue;
        }
        const eq = line.indexOf('=');
        if (section === null || eq <= 0) continue;
        const key = line.slice(0, eq).trim().toLowerCase();
        let value = line.slice(eq + 1).trim();
        if (value.length >= 2 && value[0] === '"' && value[value.length - 1] === '"') value = value.slice(1, -1);
        if (!(key in out[section])) out[section][key] = value;
    }
    return out;
}

// Настоящая MV/MZ: www/index.html или index.html вместе с js/rpg_core.js | js/rmmz_core.js (как foundSaves.engineOf).
// Одиночный index.html (руководство, ссылка на сайт автора) игрой MV не делает
async function isMvRoot(dir) {
    const items = await list(dir);
    const www = pick(items, 'www', 'dir');
    if (www && pick(await list(path.join(dir, www.name)), 'index.html', 'file')) return true;
    if (!pick(items, 'index.html', 'file')) return false;
    const js = pick(items, 'js', 'dir');
    if (!js) return false;
    const jsItems = await list(path.join(dir, js.name));
    return !!(pick(jsItems, 'rpg_core.js', 'file') || pick(jsItems, 'rmmz_core.js', 'file'));
}

// Путь из Game.ini («Data\Scripts.rvdata2») → настоящий путь от корня игры с нужным регистром, или null.
// Только внутрь папки: абсолютный путь, диск и «..» не принимаем
async function resolveRel(root, rel) {
    const parts = String(rel).replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length || /^[a-z]:/i.test(parts[0]) || /^[\\/]/.test(rel) || parts.some((p) => p === '.' || p === '..')) return null;
    let dir = root;
    const real = [];
    for (let i = 0; i < parts.length; i++) {
        const hit = pick(await list(dir), parts[i], i === parts.length - 1 ? 'file' : 'dir');
        if (!hit) return null;
        real.push(hit.name);
        dir = path.join(dir, hit.name);
    }
    return real.join('/');
}

// Архив RGSS узнаём по первым 8 байтам, а не по имени: репаки называют его как угодно.
// Сначала файлы с привычным расширением — обычно первый же и есть архив
async function findArchive(root, items) {
    const files = items.filter((i) => i.isFile());
    const named = files.filter((i) => /\.rgss(?:ad|2a|3a)$/i.test(i.name));
    const ordered = [...named, ...files.filter((i) => !named.includes(i))].slice(0, ARCHIVE_SCAN);
    for (const item of ordered) {
        const head = await readHead(path.join(root, item.name), 8).catch(() => null);
        if (!head || head.length < 8 || !head.subarray(0, 7).equals(MAGIC)) continue;
        if (head[7] === 1 || head[7] === 3) return { name: item.name, version: head[7] };
    }
    return null;
}

// Движок — так, как его выберет mkxp-z: по расширению файла скриптов; нет его — по цифре в имени библиотеки;
// потом по архиву (3 — VX Ace; 1 — VX у .rgss2a, иначе XP); потом по имени RTP; ничего — XP
function engineOf({ scripts, library, archive, rtps }) {
    const ext = (/\.(rxdata|rvdata2?)$/i.exec(scripts) || [])[1];
    if (ext) return { rxdata: 'xp', rvdata: 'vx', rvdata2: 'vxace' }[ext.toLowerCase()];
    const lib = /RGSS([123])/i.exec(library);
    if (lib) return RGSS_ENGINES[Number(lib[1]) - 1];
    if (archive) return archive.version === 3 ? 'vxace' : /\.rgss2a$/i.test(archive.name) ? 'vx' : 'xp';
    for (const r of rtps) {
        if (/^rpgvxace$/i.test(r)) return 'vxace';
        if (/^rpgvx$/i.test(r)) return 'vx';
        if (/^standard$/i.test(r)) return 'xp';
    }
    return 'xp';
}

// Одна папка-кандидат: есть ли в ней Game.ini и чем запускать игру. null — не игра RGSS
async function inspect(dir, items) {
    const iniItem = pick(items, 'Game.ini', 'file');
    if (!iniItem) return null;
    const buf = await readRegular(path.join(dir, iniItem.name), INI_MAX).catch(() => null);
    if (!buf) return null;
    const game = parseIni(decodeIni(buf)).game || Object.create(null);
    const library = game.library || '';
    const scriptsName = game.scripts || '';
    const rtps = [];
    for (const k of ['rtp', 'rtp1', 'rtp2', 'rtp3']) {
        const v = (game[k] || '').trim();
        if (v && !rtps.some((r) => r.toLowerCase() === v.toLowerCase())) rtps.push(v);
    }
    const scripts = scriptsName ? await resolveRel(dir, scriptsName) : null;
    const archive = await findArchive(dir, items);
    // Запускать нечем — это перевод, патч или обрывок игры, а не игра
    if (!scripts && !archive) return null;
    // Game.ini есть и у других движков (RPG Maker 2000/2003) — нужен признак именно RGSS
    if (!/RGSS[123]/i.test(library) && !/\.(?:rxdata|rvdata2?)$/i.test(scriptsName) && !archive) return null;
    const version = library.replace(/\\/g, '/').split('/').pop().replace(/\.dll$/i, '').replace(/[^\w.-]/g, '').slice(0, 40);
    // Название — как его покажем в библиотеке: без управляющих знаков и не длиннее 200
    const title = (game.title || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 200);
    return {
        root: dir,
        engine: engineOf({ scripts: scriptsName, library, archive, rtps }),
        version,
        title,
        rtp: rtps.join(', '),
        rtps,
        scripts: scripts || '',
        archive: archive ? archive.name : '',
        ini: iniItem.name,
    };
}

// Обход в ширину: мельчайшая глубина первой. visit(dir, items) вернул не null — это ответ
async function walk(dir, maxDepth, visit) {
    let level = [dir];
    let seen = 0;
    for (let depth = 0; depth <= maxDepth && level.length; depth++) {
        const next = [];
        for (const cand of level) {
            if (++seen > MAX_DIRS) return null;
            const items = await list(cand);
            const hit = await visit(cand, items);
            if (hit) return hit;
            if (depth < maxDepth) for (const i of items) if (i.isDirectory() && !skipDir(i.name)) next.push(path.join(cand, i.name));
        }
        level = next;
    }
    return null;
}

// Игра RGSS в папке или в её подпапках до depth. Настоящая MV/MZ главнее: у неё — null.
// Подпапка, которая сама настоящая MV, тоже не RGSS — так же решает pickGameRoot при загрузке
async function detect(dir, { depth = 2 } = {}) {
    if (await isMvRoot(dir)) return null;
    return walk(dir, depth, async (cand, items) => {
        const info = await inspect(cand, items);
        if (!info) return null;
        if (cand !== dir && (await isMvRoot(cand))) return null;
        return info;
    });
}

// Папка с игрой RGSS в распакованном архиве (мельчайшая глубина первой), или null
async function findRgssRoot(dir, maxDepth = 4) {
    return walk(dir, maxDepth, async (cand, items) => {
        const info = await inspect(cand, items);
        return info && !(await isMvRoot(cand)) ? cand : null;
    });
}

const depthOf = (base, p) => path.relative(base, p).split(path.sep).filter(Boolean).length;

// Что загрузка заберёт в библиотеку: MV/MZ (findGameFolder из utils/archive.js) или RGSS.
// RGSS берём, если MV нет, если найденное — не настоящая MV (руководство manual/index.html рядом с игрой)
// или если RGSS лежит мельче. Иначе — как раньше. Ответ — тот же, что у findGameFolder (у MV — папка www)
async function pickGameRoot(dir, findGameFolder) {
    const rg = await findRgssRoot(dir);
    const mv = await findGameFolder(dir);
    if (!rg) return mv || null;
    if (!mv) return rg;
    const mvRoot = path.basename(mv).toLowerCase() === 'www' ? path.dirname(mv) : mv;
    if (!(await isMvRoot(mvRoot))) return rg;
    return depthOf(dir, rg) < depthOf(dir, mvRoot) ? rg : mv;
}

// Обложка из картинок самой игры (полный путь, или null): титульный экран — Graphics/Titles1 у VX Ace,
// Graphics/Titles у XP, Graphics/System/Title.* у VX. Те же правила, что у MV/MZ (utils/titleCover.js): без кнопок, логотипов,
// мелочи и полосок, из подходящих — самая большая. Название титула в Marshal-данных RGSS не читаем: выбор — по самим картинкам
async function rgssCover(root) {
    const { pickFromDir } = require('./titleCover.js');
    const graphics = pick(await list(root), 'Graphics', 'dir');
    if (!graphics) return null;
    const gdir = path.join(root, graphics.name);
    const gitems = await list(gdir);
    for (const [sub, only] of [['Titles1', null], ['Titles', null], ['System', /^title\./i]]) {
        const d = pick(gitems, sub, 'dir');
        if (!d) continue;
        const got = await pickFromDir(path.join(gdir, d.name), { dirName: sub.toLowerCase(), only });
        if (got) return got.file;
    }
    return null;
}

module.exports = {
    RGSS_ENGINES, isRgssEngine, RGSS_SLOT_RE, RGSS_SAVE_FILE_RE, ENGINE_NAMES,
    decodeIni, parseIni, isMvRoot, detect, findRgssRoot, pickGameRoot, rgssCover,
};
