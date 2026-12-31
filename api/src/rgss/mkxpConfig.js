// mkxp.json для пакета плеера RGSS (routes/rgssPlay.js): ядро mkxp-z читает его из корня пакета, и только там.
// Пакет — поток из папки игры, mkxp.json идёт в нём первым файлом из памяти: в папку игры мы ничего не пишем.
// Три наших правила на все игры:
//   syntaxTransform: 2 — всегда. Без mkxp.json ядро и так берёт 2 (совместимость со старым Ruby 1.8 у скриптов XP/VX),
//     а с файлом, где ключа нет, — 0. Игра со своим mkxp.json, где стоит 0 или 1, тоже получит 2: так решено в шаге 1
//   windowTitle: "Mimikin" — по нему ядро называет папку сейвов (…/mkxp-z/Saves/Mimikin-), и страница знает её заранее,
//     не разбирая Game.ini (Title в Shift_JIS или cp1251 движок перекодирует по-своему)
//   fontSub — шрифты Windows, которых в браузере нет, на свободные. Только на файлы, которые реально есть: подмена на
//     несуществующий шрифт не помогает (Font.exist? видит лишь файлы в папках Fonts), а ломает расчёт ширины.
//     И не поверх своего у игры: подмена в ядре главнее шрифта из папки Fonts игры и последняя строка fontSub побеждает,
//     поэтому шрифты, которые игра везёт сама или подменяет в своём mkxp.json, мы не трогаем (packageConfig, gameFontFamilies)
//   midiSoundFont — наш звуковой шрифт TimGM6mb для MIDI. Своего в ядре нет: обе сборки собраны без вшитого GMGSx
//     (происхождение неизвестно, см. THIRD_PARTY_NOTICES.md), без midiSoundFont MIDI молчит. Только играм, которые могут
//     играть MIDI (usesMidi), и не поверх своего у игры
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { RGSS_SAVE_FILE_RE } = require('../utils/rgssGame.js');

// Меняется вместе с правилами сборки пакета (что берём, что пропускаем, что в mkxp.json): новый номер — новый адрес пакета,
// и браузер не возьмёт из кэша пакет по старым правилам. 2 — подмены не встают поверх шрифтов самой игры; 3 — midiSoundFont;
// 4 — midiSoundFont и игре, чью папку usesMidi не обошёл до конца
const PACKAGE_RULES = 4;
const WINDOW_TITLE = 'Mimikin';
// Свои шрифты (fonts/, в git, откуда и под какой лицензией — fonts/README.md) — главнее системных
const OWN_FONTS = path.join(__dirname, 'fonts');
const SYSTEM_FONTS = '/usr/share/fonts/truetype/dejavu';
// Звуковой шрифт для MIDI (soundfonts/, в git, откуда и под какой лицензией — soundfonts/README.md). Ядро монтирует
// системную папку как /System (там же шрифты), поэтому путь в mkxp.json — туда, куда страница кладёт файл (systemFiles)
const SOUNDFONT_DIR = path.join(__dirname, 'soundfonts');
const SOUNDFONT_FILE = 'TimGM6mb.sf2';
const SOUNDFONT_PATH = `mkxp-z/SoundFonts/${SOUNDFONT_FILE}`;
const SOUNDFONT_IN_CORE = `/System/SoundFonts/${SOUNDFONT_FILE}`;

// family — имя шрифта внутри файла (по нему ищет движок), from — какие шрифты Windows им заменяем (имена, которые пишут игры
// и их стандартные скрипты: XP — Arial или «ＭＳ Ｐゴシック», VX — UmePlus Gothic, MS Gothic, VX Ace — VL Gothic, Verdana,
// Arial; японские имена — и латиницей, и полной шириной, как их пишут японские версии), license — текст лицензии рядом.
// DejaVu Sans Mono ставит Dockerfile (пакет fonts-dejavu-core); он по ширине почти как Courier New — замена безопасна.
// Liberation Sans — по ширине букв как Arial; им же ядро рисует любой ненайденный шрифт, так что подмена на него меняет
// только ответ Font.exist? (игры, которые проверяют Arial при старте, закрывались). WenQuanYi Micro Hei — японский и
// китайский текст: без него вместо иероглифов квадратики. Оба файла — из исходников ядра того же коммита
const DEFAULT_FONTS = [
    { family: 'DejaVu Sans Mono', file: 'DejaVuSansMono.ttf', dirs: [OWN_FONTS, SYSTEM_FONTS], from: ['Courier New', 'Lucida Console', 'Consolas'] },
    {
        family: 'Liberation Sans', file: 'LiberationSans-Regular.ttf', license: 'LiberationSans.LICENSE.txt', dirs: [OWN_FONTS],
        from: ['Arial', 'Arial Unicode MS', 'Tahoma', 'Verdana', 'Times New Roman'],
    },
    {
        family: 'WenQuanYi Micro Hei', file: 'WenQuanYiMicroHei.ttf', license: 'WenQuanYiMicroHei.LICENSE.txt', dirs: [OWN_FONTS],
        from: [
            'MS Gothic', 'MS PGothic', 'MS UI Gothic', 'MS Mincho', 'MS PMincho', 'Meiryo',
            'ＭＳ ゴシック', 'ＭＳ Ｐゴシック', 'ＭＳ 明朝', 'ＭＳ Ｐ明朝', 'メイリオ',
            'UmePlus Gothic', 'UmePlus P Gothic', 'VL Gothic', 'VL PGothic',
        ],
    },
];
const FONT_FILE = /^[\w.-]{1,80}\.(?:ttf|otf|ttc)$/i;
const LICENSE_FILE = /^[\w.-]{1,80}\.txt$/;

let table = DEFAULT_FONTS;
let found = null;

// Только тесты: своя таблица шрифтов (и сброс найденного)
function configure({ fonts } = {}) {
    table = fonts || DEFAULT_FONTS;
    found = null;
}

const isPlainFile = (full) => {
    try { return fs.lstatSync(full).isFile(); } catch { return false; }
};

// Полный путь к звуковому шрифту или null, если файла нет (тогда MIDI молчит: своего шрифта в ядре нет).
// Проверяем на каждый вызов: lstat одного файла дешевле, чем помнить и сбрасывать
const soundfont = () => {
    const full = path.join(SOUNDFONT_DIR, SOUNDFONT_FILE);
    return isPlainFile(full) ? full : null;
};
// Размер файла — в адрес пакета и самого файла: заменят звуковой шрифт под тем же именем — кэш (год, immutable) не залипнет
const soundfontSize = () => {
    const full = soundfont();
    try { return full ? fs.statSync(full).size : 0; } catch { return 0; }
};
// Есть ли у игры свой midiSoundFont в mkxp.json (пустая строка у ядра значит «встроенный», а его в наших сборках нет: не свой)
function ownSoundFont(gameText) {
    if (gameText == null) return false;
    try {
        const game = JSON.parse(stripJson5(gameText));
        return !!game && typeof game === 'object' && typeof game.midiSoundFont === 'string' && game.midiSoundFont.trim() !== '';
    } catch { return false; }
}

// Какие шрифты из таблицы есть на диске: { family, file, full, from, license?, licenseFull? }. Ищем один раз — при первом
// обращении после старта; положили файл — он появится после перезапуска сервера. Текст лицензии — рядом со шрифтом
function fonts() {
    if (found) return found;
    found = [];
    for (const f of table) {
        if (!FONT_FILE.test(f.file)) continue;
        for (const dir of f.dirs) {
            const full = path.join(dir, f.file);
            if (!isPlainFile(full)) continue;
            const item = { family: f.family, file: f.file, full, from: f.from };
            if (f.license && LICENSE_FILE.test(f.license) && isPlainFile(path.join(dir, f.license))) {
                Object.assign(item, { license: f.license, licenseFull: path.join(dir, f.license) });
            }
            found.push(item);
            break;
        }
    }
    return found;
}

// Имена шрифтов ядро сравнивает без регистра, но опускает только латиницу (std::tolower на байтах): так же и мы,
// иначе «ＭＳ ゴシック» (полная ширина) у нас и у ядра значили бы разное
const fontKey = (name) => String(name).trim().replace(/[A-Z]/g, (c) => c.toLowerCase());

// Наш mkxp.json без игры
function baseMkxpConfig() {
    // midiSoundFont сюда не входит: он только у игр с MIDI (packageConfig)
    return {
        syntaxTransform: 2,
        windowTitle: WINDOW_TITLE,
        fontSub: fonts().flatMap((f) => f.from.map((name) => `${name}>${f.family}`)),
    };
}

// mkxp.json игры пишут как JSON5: с комментариями // и /* */ и висячими запятыми. Убираем их вне строк — дальше обычный JSON
function stripJson5(text) {
    const s = String(text).replace(/^﻿/, '');
    let out = '';
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (c === '"') {
            let j = i + 1;
            while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
            out += s.slice(i, j + 1);
            i = j;
        } else if (c === '/' && s[i + 1] === '/') {
            while (i < s.length && s[i] !== '\n') i++;
            out += '\n';
        } else if (c === '/' && s[i + 1] === '*') {
            const end = s.indexOf('*/', i + 2);
            i = end < 0 ? s.length : end + 1;
            out += ' ';
        } else if (c === ',') {
            // Запятая перед } или ] (через пробелы и комментарии) — висячая
            let j = i + 1;
            for (;;) {
                while (j < s.length && /\s/.test(s[j])) j++;
                if (s[j] === '/' && s[j + 1] === '/') { while (j < s.length && s[j] !== '\n') j++; continue; }
                if (s[j] === '/' && s[j + 1] === '*') { const end = s.indexOf('*/', j + 2); j = end < 0 ? s.length : end + 2; continue; }
                break;
            }
            if (s[j] !== '}' && s[j] !== ']') out += c;
        } else out += c;
    }
    return out;
}

// Наши подмены без тех, что встали бы поверх своего у игры: шрифта, который игра везёт в Fonts/ (families — имена из её
// файлов), и подмены из её mkxp.json (own). В ядре подмена главнее файла игры, а из двух строк для одного имени побеждает
// последняя, то есть наша
function ourSubs(families, own = []) {
    const taken = new Set([...families].map(fontKey));
    for (const line of own) if (line.includes('>')) taken.add(fontKey(line.slice(0, line.indexOf('>'))));
    return baseMkxpConfig().fontSub.filter((line) => !taken.has(fontKey(line.slice(0, line.indexOf('>')))));
}

// mkxp.json пакета: ключи игры + наши. syntaxTransform и windowTitle — всегда наши, fontSub — сначала игры, потом наши
// (кроме тех, что игра решила сама: ourSubs). RTP игры оставляем: свой RTP рядом с игрой по относительному пути должен
// работать. gameText — текст mkxp.json игры или null; не разобрался — пакет идёт с нашим, а в журнал строка (id — чья
// игра). families — имена шрифтов из папки Fonts игры (gameFontFamilies)
function packageConfig(gameText = null, id = '', { families = [], midi = false } = {}) {
    const ours = midi && soundfont() ? { midiSoundFont: SOUNDFONT_IN_CORE } : {};
    const base = { ...baseMkxpConfig(), fontSub: ourSubs(families), ...ours };
    if (gameText == null) return base;
    let game;
    try { game = JSON.parse(stripJson5(gameText)); } catch (e) {
        console.warn(`[RGSS] ${id || 'игра'}: свой mkxp.json не разобран (${e.message}), пакет — с нашим`);
        return base;
    }
    if (!game || typeof game !== 'object' || Array.isArray(game)) return base;
    const own = Array.isArray(game.fontSub) ? game.fontSub.filter((x) => typeof x === 'string') : [];
    // Свой midiSoundFont игры главнее нашего; пустая строка у ядра значит «встроенный», её заменяем
    return { ...game, ...(ownSoundFont(gameText) ? {} : ours), syntaxTransform: base.syntaxTransform, windowTitle: base.windowTitle, fontSub: [...own, ...ourSubs(families, own)] };
}

// ---------- MIDI ----------
// Может ли игра играть MIDI: XP и VX — почти всегда (их RTP — это .mid), VX Ace — если в папке есть .mid или игра в
// зашифрованном архиве, где не видно (RTP VX Ace — ogg). Папку обходим неглубоко: музыка лежит в Audio/BGM, Audio/ME.
// Обход упёрся в лимит, не найдя .mid, — тоже «может»: в сборке 3 нет вшитого шрифта, и ошибка «нет» — это музыка без
// звука, а ошибка «да» — 6 МБ один раз
const MIDI_FILE = /\.midi?$/i;
const MIDI_SCAN_DEPTH = 3;
const MIDI_SCAN_ENTRIES = 5000;
const MIDI_SKIP_DIRS = /^(?:graphics|data|movies)$/i;
async function usesMidi(info) {
    if (!info) return false;
    if (info.engine !== 'vxace' || info.archive) return true;
    let left = MIDI_SCAN_ENTRIES;
    let cut = false;
    const walk = async (dir, depth) => {
        const items = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const i of items) {
            if (--left < 0) { cut = true; return false; }
            if (i.isFile() && MIDI_FILE.test(i.name)) return true;
        }
        if (depth >= MIDI_SCAN_DEPTH) return false;
        // Графика и данные — тысячи файлов без музыки: не даём им съесть лимит раньше Audio (порядок readdir не определён)
        for (const i of items) if (i.isDirectory() && !(depth === 0 && MIDI_SKIP_DIRS.test(i.name)) && await walk(path.join(dir, i.name), depth + 1)) return true;
        return false;
    };
    return (await walk(info.root, 0)) || cut;
}

// ---------- шрифты самой игры ----------
// Ядро само находит папку Fonts игры: перебирает корень игры (/Game), берёт каждую папку с именем fonts в любом регистре
// и из неё все .ttf и .otf (filesystem.cpp: initFontSets, findFontsFolderCB, fontSetEnumCB). Наши шрифты лежат в системной
// папке ядра, а она подключена туда же, в /Game/Fonts, позади игры (core.cpp) — их видно вместе, писать в папку игры не надо.
// Здесь только читаем имена из этих файлов, чтобы наши подмены их не перекрыли.
const GAME_FONT = /\.(?:ttf|otf)$/i;
const MAX_GAME_FONTS = 200;
const MAX_FONT_BYTES = 64 * 1024 * 1024;

// Имена семейства из таблицы name шрифта (ID 1 — семейство, ID 16 — типографское семейство, по ним ищет ядро через
// FreeType): все языки и платформы. Файл чужой — каждое смещение проверяем, сломанный шрифт даёт пустой список
async function fontFamilies(fh, size) {
    const read = async (pos, len) => {
        if (pos < 0 || len < 0 || pos + len > size) return null;
        const buf = Buffer.alloc(len);
        const { bytesRead } = await fh.read(buf, 0, len, pos);
        return bytesRead === len ? buf : null;
    };
    const head = await read(0, 12);
    if (!head) return [];
    const tables = head.readUInt16BE(4);
    if (!tables || tables > 100) return [];
    const dir = await read(12, tables * 16);
    if (!dir) return [];
    let at = -1;
    let len = 0;
    for (let i = 0; i < tables; i++) {
        if (dir.toString('latin1', i * 16, i * 16 + 4) === 'name') { at = dir.readUInt32BE(i * 16 + 8); len = dir.readUInt32BE(i * 16 + 12); }
    }
    if (at < 0 || len < 6 || len > 1024 * 1024) return [];
    const name = await read(at, len);
    if (!name) return [];
    const count = name.readUInt16BE(2);
    const strings = name.readUInt16BE(4);
    const out = new Set();
    for (let i = 0; i < count && 6 + i * 12 + 12 <= len; i++) {
        const r = 6 + i * 12;
        const [platform, id, slen, soff] = [name.readUInt16BE(r), name.readUInt16BE(r + 6), name.readUInt16BE(r + 8), name.readUInt16BE(r + 10)];
        if (id !== 1 && id !== 16) continue;
        const from = strings + soff;
        if (from + slen > len) continue;
        const raw = name.subarray(from, from + slen);
        // Windows и Unicode — UTF-16BE, Mac — однобайтовая (латиница совпадает)
        let text = '';
        if (platform === 1) text = raw.toString('latin1');
        else if (slen % 2 === 0) text = Buffer.from(raw).swap16().toString('utf16le');
        const clean = text.replace(/\0/g, '').trim();
        if (clean) out.add(clean);
    }
    return [...out];
}

// Имена шрифтов, которые игра везёт сама: папки fonts (любой регистр) в корне игры, файлы .ttf/.otf — обычные, не ссылки
// (пакет ссылок тоже не берёт). Только чтение; что не прочиталось — пропускаем
async function gameFontFamilies(root) {
    const out = new Set();
    const top = await fsp.readdir(root, { withFileTypes: true }).catch(() => []);
    let seen = 0;
    for (const d of top) {
        if (!d.isDirectory() || d.name.toLowerCase() !== 'fonts') continue;
        const items = await fsp.readdir(path.join(root, d.name), { withFileTypes: true }).catch(() => []);
        for (const f of items) {
            if (!f.isFile() || !GAME_FONT.test(f.name) || ++seen > MAX_GAME_FONTS) continue;
            let fh;
            try {
                fh = await fsp.open(path.join(root, d.name, f.name), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
                const st = await fh.stat();
                if (st.isFile() && st.size <= MAX_FONT_BYTES) for (const n of await fontFamilies(fh, st.size)) out.add(n);
            } catch { /* не прочитался — без него */ } finally { await fh?.close().catch(() => {}); }
        }
    }
    return [...out];
}

// Что из папки игры в пакет не берём: программы и ярлыки Windows и мусор проводника — на любой глубине (ядру они не нужны,
// а .exe бывают по сотне МБ); в корне — свой mkxp.json игры (наш идёт вместо него) и сейвы автора (пакет монтируется
// под папкой сейвов, и чужой Save01 подменил бы слот человека)
const SKIP_ANY = /\.(?:exe|dll|lnk|url)$/i;
const SKIP_NAMES = new Set(['thumbs.db', 'desktop.ini', '.ds_store']);
function packageSkip(name) {
    const base = name.slice(name.lastIndexOf('/') + 1);
    if (SKIP_ANY.test(base) || SKIP_NAMES.has(base.toLowerCase())) return true;
    if (name.includes('/')) return false;
    return base.toLowerCase() === 'mkxp.json' || RGSS_SAVE_FILE_RE.test(base);
}

// Версия правил пакета для его адреса (mimikin-<pkgv>.mkxpz): 10 hex. Меняется с правилами, нашим mkxp.json и шрифтами
function packageVersion() {
    const key = JSON.stringify({ rules: PACKAGE_RULES, base: baseMkxpConfig(), fonts: fonts().map((f) => f.file), sf: soundfontSize() });
    return crypto.createHash('sha256').update(key).digest('hex').slice(0, 10);
}

// Файлы, которые страница кладёт в системную папку ядра до старта: шрифты подмены (mkxp-z/Fonts — ядро смотрит туда само)
// и, играм с MIDI (info.midi — usesMidi), звуковой шрифт (6 МБ, качается раз: адрес с кэшем на год).
// RTP встанет сюда же ({ path: 'mkxp-z/RTP/<Имя>.mkxpz', url }) — не в шаге 1
function systemFiles(info) {
    const files = fonts().map((f) => ({ path: `mkxp-z/Fonts/${f.file}`, url: `/rgss/fonts/${f.file}` }));
    if (info && info.midi && soundfont()) files.push({ path: SOUNDFONT_PATH, url: `/rgss/soundfonts/${SOUNDFONT_FILE}?v=${soundfontSize()}` });
    return files;
}

module.exports = {
    PACKAGE_RULES, WINDOW_TITLE, configure, fonts, fontKey, baseMkxpConfig, stripJson5, packageConfig, packageSkip, packageVersion,
    systemFiles, gameFontFamilies, soundfont, soundfontSize, ownSoundFont, usesMidi, SOUNDFONT_FILE, SOUNDFONT_IN_CORE,
};
