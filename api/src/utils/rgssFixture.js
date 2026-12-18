// Крошечная игра RPG Maker XP / VX / VX Ace для тестов: Game.ini и Data/Scripts.* со своим скриптом.
// Настоящие игры в репозиторий, CI и образы не кладём (чужие права, сотни мегабайт), а проверять загрузку,
// пакет и запуск в браузере на чём-то надо. Без зависимостей (node:fs, node:path, node:zlib): тот же файл
// берёт e2e-раннер — он смонтирован туда как /runner/rgssFixture.cjs, потому что /runner — ESM-проект.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---- Marshal 4.8 (формат Ruby, в нём движок читает Data/Scripts.*): nil, true/false, Integer, String, Array, Hash.
// Строка JS — строка Ruby в UTF-8 (с пометкой кодировки, как пишет Ruby 1.9+), Buffer — двоичная (так лежит сжатый код).
// Объект Ruby — { __cls: 'RPG::Map', '@tileset_id': 1, … } (карты и данные игры для списков «что нужно карте»),
// { __user: 'Table', data: Buffer } — значение со своим _dump (Table, Color).
// Ссылок «@» на повторные объекты не пишем: Ruby читает и копии
function marshal(value) {
    const out = [];
    const symbols = new Map();
    const byte = (b) => out.push(Buffer.from([b & 0xff]));
    // Целое в упаковке Ruby (w_long): 0; 1..122 → n+5; -123..-1 → n-5; иначе длина и байты от младшего
    const long = (n) => {
        if (n === 0) return byte(0);
        if (n > 0 && n < 123) return byte(n + 5);
        if (n < 0 && n > -124) return byte(n - 5);
        const bytes = [];
        let x = n;
        for (let i = 0; i < 4; i++) {
            bytes.push(x & 0xff);
            x >>= 8;
            if (x === 0 || x === -1) break;
        }
        byte(n > 0 ? bytes.length : -bytes.length);
        bytes.forEach(byte);
    };
    const raw = (buf) => { long(buf.length); out.push(buf); };
    const symbol = (name) => {
        if (symbols.has(name)) { byte(0x3b); return long(symbols.get(name)); }   // ';' — уже был
        symbols.set(name, symbols.size);
        byte(0x3a);                                                              // ':'
        raw(Buffer.from(name, 'utf8'));
    };
    const write = (v) => {
        if (v === null || v === undefined) return byte(0x30);                    // '0'
        if (v === true) return byte(0x54);                                       // 'T'
        if (v === false) return byte(0x46);                                      // 'F'
        if (typeof v === 'number' || typeof v === 'bigint') {
            if (typeof v === 'number' && !Number.isInteger(v)) throw new Error(`marshal: не целое ${v}`);
            const big = BigInt(v);
            if (big >= -(2n ** 31n) && big < 2n ** 31n) { byte(0x69); return long(Number(big)); }   // 'i'
            // Большое целое: 'l', знак, длина в 16-битных словах, байты от младшего
            byte(0x6c);
            byte(big < 0n ? 0x2d : 0x2b);
            let abs = big < 0n ? -big : big;
            const bytes = [];
            while (abs > 0n) { bytes.push(Number(abs & 0xffn)); abs >>= 8n; }
            if (bytes.length % 2) bytes.push(0);
            long(bytes.length / 2);
            bytes.forEach(byte);
            return undefined;
        }
        if (typeof v === 'string') {
            byte(0x49);                                                          // 'I' — строка с пометкой
            byte(0x22);                                                          // '"'
            raw(Buffer.from(v, 'utf8'));
            long(1);
            symbol('E');
            return byte(0x54);                                                   // E: true — UTF-8
        }
        if (Buffer.isBuffer(v) || v instanceof Uint8Array) { byte(0x22); return raw(Buffer.from(v)); }
        if (v && typeof v === 'object' && typeof v.__user === 'string') {
            byte(0x75);                                                          // 'u' — класс и байты _dump
            symbol(v.__user);
            return raw(Buffer.from(v.data || []));
        }
        if (v && typeof v === 'object' && typeof v.__cls === 'string') {
            byte(0x6f);                                                          // 'o' — класс и переменные
            symbol(v.__cls);
            const ivars = Object.entries(v).filter(([k]) => k !== '__cls');
            long(ivars.length);
            for (const [k, val] of ivars) { symbol(k); write(val); }
            return undefined;
        }
        if (Array.isArray(v)) { byte(0x5b); long(v.length); return v.forEach(write); }   // '['
        const entries = v instanceof Map ? [...v.entries()] : Object.entries(v);
        byte(0x7b);                                                              // '{'
        long(entries.length);
        for (const [k, val] of entries) { write(k); write(val); }
        return undefined;
    };
    out.push(Buffer.from([4, 8]));
    write(value);
    return Buffer.concat(out);
}

// Что знает фикстура о каждом движке: расширение данных, библиотека из Game.ini, ключи RTP, архив, размер экрана
const ENGINES = {
    xp: { ext: 'rxdata', library: 'RGSS102E.dll', rtpKeys: ['RTP1', 'RTP2', 'RTP3'], archive: 'Game.rgssad', version: 1, w: 640, h: 480 },
    vx: { ext: 'rvdata', library: 'RGSS202E.dll', rtpKeys: ['RTP', 'RTP1', 'RTP2'], archive: 'Game.rgss2a', version: 1, w: 544, h: 416 },
    vxace: { ext: 'rvdata2', library: 'System\\RGSS300.dll', rtpKeys: ['RTP', 'RTP1', 'RTP2'], archive: 'Game.rgss3a', version: 3, w: 544, h: 416 },
};
const GOLD = [201, 168, 76];       // #c9a84c — по нему тест ищет картинку в рамке
const DARK = [10, 10, 11];         // #0a0a0b

// Код игры. ok: тёмный фон, золотой прямоугольник 200×40 (по нему проверка пикселей и «первая картинка»), золотая надпись,
// сразу пишет Save01, по «Да» (Enter) — Save02. Надпись — в rescue: шрифтов в шаге 1 нет, а прямоугольник и сейвы
// от шрифта зависеть не должны. Перед Save01 перезаписывает свой файл во вложенной папке (Mimikin/Flag.dat, если он есть
// в игре) и читает его обратно, а в Save01 тогда кладёт строку "flag" (тест видит, что перезапись была): так делают игры («Extra/Flags.rvdata2»), а движок пишет его в папку сейвов, где такой
// папки нет без обёртки (rgss-player.js, «Папки игры в папке сейвов»). err: падает со своим текстом — его должен
// показать экран остановки.
// Добавки к ok (opts; без них код прежний, байт в байт): bgm — путь музыки без расширения («Audio/BGM/Mimikin»), игра ставит её
// сразу (MIDI: звуковой шрифт и синтезатор ядра); again — старт видит Save02 прошлой сессии и пишет Save03 со строкой "again"
// (сейвы с сервера дошли до игры после перезапуска); late — путь файла игры, который она читает только по «Да» и кладёт его
// байты в Save02 (файл по запросу приходит посреди игры — ожидание ядра)
function scriptCode(kind, engine = 'vxace', { bgm = '', again = false, late = '' } = {}) {
    const e = ENGINES[engine];
    if (!e) throw new Error(`rgssFixture: неизвестный движок ${engine}`);
    if (kind === 'err') return 'raise "MIMIKIN-ERR"\n';
    if (kind !== 'ok') return String(kind);
    const save = (n, value) => `File.open("Save0${n}.${e.ext}", "wb") { |f| Marshal.dump({ "mimikin" => ${value} }, f) }`;
    const ruby = (str) => JSON.stringify(String(str));
    return [
        `w, h = ${e.w}, ${e.h}`,
        'bmp = Bitmap.new(w, h)',
        `bmp.fill_rect(0, 0, w, h, Color.new(${DARK.join(', ')}))`,
        `gold = Color.new(${GOLD.join(', ')})`,
        'bmp.fill_rect((w - 200) / 2, h / 2 - 50, 200, 40, gold)',
        'begin',
        '  bmp.font.color = gold',
        '  bmp.draw_text(0, h / 2 + 10, w, 32, "MIMIKIN RGSS OK", 1)',
        'rescue StandardError',
        'end',
        'sprite = Sprite.new',
        'sprite.bitmap = bmp',
        'flag = false',
        'if File.exist?("Mimikin/Flag.dat")',
        '  File.open("Mimikin/Flag.dat", "wb") { |f| f.write("written") }',
        '  raise "MIMIKIN-FLAG" unless File.open("Mimikin/Flag.dat", "rb") { |f| f.read } == "written"',
        '  flag = true',
        'end',
        ...(again ? [`again = File.exist?("Save02.${e.ext}")`] : []),
        save(1, '(flag ? "flag" : 1)'),
        ...(again ? [`${save(3, '"again"')} if again`] : []),
        ...(bgm ? [`Audio.bgm_play(${ruby(bgm)}, 100, 100)`] : []),
        'saved = false',
        'loop do',
        '  Graphics.update',
        '  Input.update',
        '  if !saved && Input.trigger?(Input::C)',
        ...(late ? [`    late = File.open(${ruby(late)}, "rb") { |f| f.read }`] : []),
        `    ${save(2, late ? 'late' : 2)}`,
        '    saved = true',
        '  end',
        'end',
        '',
    ].join('\n');
}

// Короткий MIDI (SMF формат 0): квадратная волна (программа 80) по кругу четыре ноты по четверти, громко — чтобы звук на выходе
// ядра был виден сразу, а не через такт тишины. Свои байты, без чужих файлов
function midiFile() {
    const vlq = (n) => {
        const out = [n & 0x7f];
        for (let x = n >> 7; x > 0; x >>= 7) out.unshift((x & 0x7f) | 0x80);
        return out;
    };
    const ev = [0, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0, 0xc0, 80];      // темп 120, программа 80
    for (let i = 0; i < 64; i++) {
        const note = [60, 64, 67, 72][i % 4];
        ev.push(0, 0x90, note, 0x7f, ...vlq(96), 0x80, note, 0x40);
    }
    ev.push(0, 0xff, 0x2f, 0x00);
    const track = Buffer.from(ev);
    const head = Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(track.length);
    return Buffer.concat([head, Buffer.from('MTrk', 'latin1'), len, track]);
}

// Пустой, но правильный архив RGSS: заголовок и конец списка файлов. Для v3 — ключ 0 → магия 0*9+3, смещение 0 ^ 3
function emptyArchive(version) {
    const head = Buffer.from(`RGSSAD\0${String.fromCharCode(version)}`, 'latin1');
    return version === 3 ? Buffer.concat([head, Buffer.from([0, 0, 0, 0, 3, 0, 0, 0])]) : head;
}

// Архив RGSS из файлов, как его пишет RPG Maker: формат 1 (.rgssad у XP, .rgss2a у VX) или 3 (.rgss3a у VX Ace).
// files — { 'Data/Map001.rvdata': Buffer | строка }, порядок — как в объекте; имена внутри — с «\», как у Windows.
// Формат 1: за 8 байтами заголовка записи «длина имени, имя, размер, данные»; ключ 0xDEADCAFE, после каждого поля и каждого
// байта имени — ключ * 7 + 3. Формат 3: ключ из заголовка (key * 9 + 3), таблица в начале, нулевое смещение — конец.
// Данные обоих — XOR с ключом записи по 4 байта, ключ * 7 + 3 после каждых 4. Своя запись, отдельно от разборщика
// сервера (utils/rgssArchive.js): тест сверяет одно с другим
function rgssArchive(version, files, { key = 0 } = {}) {
    const next = (m) => (Math.imul(m, 7) + 3) >>> 0;
    const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
    const xorData = (data, magic) => {
        const out = Buffer.alloc(data.length);
        let m = magic >>> 0;
        for (let i = 0; i < data.length; i += 4) {
            for (let k = 0; k < 4 && i + k < data.length; k++) out[i + k] = data[i + k] ^ ((m >>> (8 * k)) & 0xff);
            m = next(m);
        }
        return out;
    };
    const items = Object.entries(files).map(([name, data]) => ({ name: Buffer.from(name.replace(/\//g, '\\'), 'utf8'), data: Buffer.from(data) }));
    const head = Buffer.from(`RGSSAD\0${String.fromCharCode(version)}`, 'latin1');
    if (version === 1) {
        const parts = [head];
        let magic = 0xDEADCAFE;
        for (const { name, data } of items) {
            parts.push(u32(name.length ^ magic));
            magic = next(magic);
            const enc = Buffer.alloc(name.length);
            for (let i = 0; i < name.length; i++) { enc[i] = name[i] ^ (magic & 0xff); magic = next(magic); }
            parts.push(enc, u32(data.length ^ magic));
            magic = next(magic);
            parts.push(xorData(data, magic));
        }
        return Buffer.concat(parts);
    }
    const base = (Math.imul(key, 9) + 3) >>> 0;
    let offset = 12 + items.reduce((a, it) => a + 16 + it.name.length, 0) + 4;
    const table = [head, u32(key)];
    const blobs = [];
    items.forEach(({ name, data }, n) => {
        const magic = (0x9E3779B9 + Math.imul(n, 0x01000193)) >>> 0;
        const enc = Buffer.alloc(name.length);
        for (let i = 0; i < name.length; i++) enc[i] = name[i] ^ ((base >>> (8 * (i % 4))) & 0xff);
        table.push(u32(offset ^ base), u32(data.length ^ base), u32(magic ^ base), u32(name.length ^ base), enc);
        blobs.push(xorData(data, magic));
        offset += data.length;
    });
    table.push(u32(base));
    return Buffer.concat([...table, ...blobs]);
}

function writeFile(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
}

// Игра в папке dir. title — строка (UTF-8) или Buffer (байты как есть: проверка кодировок Game.ini).
// rtp — имя или имена через запятую (XP пишет RTP1=, VX и VX Ace — RTP=). archiveOnly — вместо Data/Scripts.* архив
// Game.rgss3a / .rgss2a / .rgssad с верными 8 байтами. extra — { 'путь/от/корня': строка | Buffer }; scriptOpts — добавки к коду ok
// (scriptCode)
function makeGame(dir, { engine = 'vxace', title = 'Mimikin RGSS Test', rtp = '', script = 'ok', scriptOpts = {}, archiveOnly = false, extra = {} } = {}) {
    const e = ENGINES[engine];
    if (!e) throw new Error(`rgssFixture: неизвестный движок ${engine}`);
    const scripts = `Data/Scripts.${e.ext}`;
    const names = (Array.isArray(rtp) ? rtp : String(rtp || '').split(',')).map((s) => s.trim()).filter(Boolean);
    const ini = [
        Buffer.from(`[Game]\r\nLibrary=${e.library}\r\nScripts=${scripts.replace('/', '\\')}\r\nTitle=`, 'latin1'),
        Buffer.isBuffer(title) ? title : Buffer.from(String(title), 'utf8'),
        Buffer.from(`\r\n${names.map((n, i) => `${e.rtpKeys[i]}=${n}\r\n`).join('')}`, 'latin1'),
    ];
    writeFile(path.join(dir, 'Game.ini'), Buffer.concat(ini));
    if (archiveOnly) {
        writeFile(path.join(dir, e.archive), emptyArchive(e.version));
    } else {
        // Так RPG Maker хранит скрипты: [[номер, имя, код, сжатый zlib]]
        const code = zlib.deflateSync(Buffer.from(scriptCode(script, engine, scriptOpts), 'utf8'));
        writeFile(path.join(dir, scripts), marshal([[61392713, 'Main', code]]));
    }
    for (const [rel, data] of Object.entries(extra)) writeFile(path.join(dir, rel), data);
    return { root: dir, engine, scripts: archiveOnly ? '' : scripts, archive: archiveOnly ? e.archive : '' };
}

// CRC-32 для zip: zlib.crc32 есть с Node 22.2, у e2e-раннера Node может быть старше — тогда своя таблица
let table = null;
function crc32(buf) {
    if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
    if (!table) {
        table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            table[n] = c >>> 0;
        }
    }
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function filesOf(root, rel = '') {
    const out = [];
    const items = fs.readdirSync(path.join(root, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const i of items) {
        const r = rel ? `${rel}/${i.name}` : i.name;
        if (i.isDirectory()) out.push(...filesOf(root, r));
        else if (i.isFile()) out.push(r);
    }
    return out;
}

// Zip без сжатия из папки (обычный, не ZIP64 — фикстура маленькая): так игру загружают через поле файла.
// top — папка внутри архива (как у архивов с сайтов: «Игра/Game.ini»)
function zipStored(dir, { top = '' } = {}) {
    const local = [];
    const central = [];
    let offset = 0;
    const date = ((2026 - 1980) << 9) | (12 << 5) | 6;   // постоянная дата: одинаковая папка — одинаковые байты
    for (const rel of filesOf(dir)) {
        const data = fs.readFileSync(path.join(dir, rel));
        const name = Buffer.from(top ? `${top}/${rel}` : rel, 'utf8');
        const flags = /[^\x20-\x7e]/.test(name.toString('latin1')) ? 0x0800 : 0;   // бит 11 — имя в UTF-8
        const crc = crc32(data);
        const head = Buffer.alloc(30);
        head.writeUInt32LE(0x04034b50, 0);
        head.writeUInt16LE(20, 4);
        head.writeUInt16LE(flags, 6);
        head.writeUInt16LE(0, 8);
        head.writeUInt16LE(0, 10);
        head.writeUInt16LE(date, 12);
        head.writeUInt32LE(crc, 14);
        head.writeUInt32LE(data.length, 18);
        head.writeUInt32LE(data.length, 22);
        head.writeUInt16LE(name.length, 26);
        head.writeUInt16LE(0, 28);
        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(flags, 8);
        cd.writeUInt16LE(0, 10);
        cd.writeUInt16LE(0, 12);
        cd.writeUInt16LE(date, 14);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(data.length, 20);
        cd.writeUInt32LE(data.length, 24);
        cd.writeUInt16LE(name.length, 28);
        cd.writeUInt32LE(offset, 42);
        local.push(head, name, data);
        central.push(cd, name);
        offset += head.length + name.length + data.length;
    }
    const cdBuf = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    const count = central.length / 2;
    end.writeUInt16LE(count, 8);
    end.writeUInt16LE(count, 10);
    end.writeUInt32LE(cdBuf.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, cdBuf, end]);
}

module.exports = { marshal, makeGame, zipStored, rgssArchive, scriptCode, midiFile, GOLD, DARK };
