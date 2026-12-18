// Текст в stdout тестового файла ломает запускатель (см. http.test.js) — журнал приложения в stderr
console.log = console.info = console.debug = console.error;
// Игры RGSS файлами по запросу (rgss/lazyIndex.js, маршруты в routes/rgssPlay.js): оглавление, куски и их кэш, регистр имён,
// подсказка pre для архивов формата 1 и 3 (её сверяем с обходом, как у ядра), стартовый набор, фоновая догрузка, списки карт,
// кэш в _media, предел размера по факту и отказ без ключа в тексте, доступ только с ключом. Всё во временной папке игр
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');

// До подключения модулей: папки читаются при загрузке config/index.js
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rgss-lazy-'));
const games = path.join(root, 'games');
fs.mkdirSync(games);
process.env.GAMES_DIR = games;
for (const k of ['EXTRACT_TMP', 'SAVES_DIR', 'OLD_DIR', 'TRASH_DIR', 'INBOX_DIR', 'BACKUPS_DIR', 'AUDIOCACHE', 'RGSS_MAX_MB', 'RGSS_LAZY']) delete process.env[k];
process.env.OFFLINE = '1';

const { createGameApp, gameKey, personKey, sessionKey, revOf } = require('./play.js');
const rgssPlay = require('./rgssPlay.js');
const core = require('../rgss/core.js');
const mkxp = require('../rgss/mkxpConfig.js');
const lazy = require('../rgss/lazyIndex.js');
const rgssArchive = require('../utils/rgssArchive.js');
const { readMarshal } = require('../utils/rgssSave.js');
const fx = require('../utils/rgssFixture.js');

const SECRET = 'rgss-lazy-secret';
const SID = '0123456789abcdef';
const FOLDER = 'Lazy_Folder';
const V1 = 'Lazy_V1';
const V3 = 'Lazy_V3';
const XP = 'Lazy_Xp';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const bytes = (n, seed) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed * 7 + (i >> 8)) & 0xff; return b; };

// Поддельное ядро: playCheck и страница без него отказывают
const JS = Buffer.from('// не настоящее ядро\n');
const WASM = Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), crypto.randomBytes(256)]);
const coreDir = path.join(root, 'core');

// Данные игры в Marshal — как их пишет RPG Maker (объекты RPG::*, строки в UTF-8)
const cmd = (code, parameters) => ({ __cls: 'RPG::EventCommand', '@code': code, '@indent': 0, '@parameters': parameters });
const audio = (cls, name) => ({ __cls: cls, '@name': name, '@volume': 100, '@pitch': 100 });
function map({ tileset = 0, character = '', list = [] } = {}) {
    const page = { __cls: 'RPG::Event::Page', '@graphic': { __cls: 'RPG::Event::Page::Graphic', '@character_name': character, '@character_index': 0 }, '@list': [...list, cmd(0, [])] };
    return fx.marshal({
        __cls: 'RPG::Map', '@tileset_id': tileset, '@width': 2, '@height': 2, '@bgm': audio('RPG::BGM', ''),
        '@data': { __user: 'Table', data: Buffer.alloc(40) },
        '@events': new Map([[1, { __cls: 'RPG::Event', '@id': 1, '@name': 'EV001', '@pages': [page] }]]),
    });
}
const system = (bgm, se, start = 0) => fx.marshal({
    __cls: 'RPG::System', '@game_title': 'Lazy', '@title_bgm': audio('RPG::BGM', bgm), '@sounds': [audio('RPG::SE', se)],
    ...(start ? { '@start_map_id': start } : {}),
});

let server;
function request(method, url, headers = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: server.address().port, path: url, method, headers }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        req.end();
    });
}
const get = (url, headers) => request('GET', url, headers);
const keyOf = async (id) => gameKey(SECRET, id, await revOf(id));
const live = (id) => sessionKey(SECRET, SID, id);
const configOf = (html) => JSON.parse(/<script type="application\/json" id="rgss-config">(.*?)<\/script>/s.exec(html)[1]);
const base = async (id) => `/g/${await keyOf(id)}/${id}/`;
const idxUrl = async (id) => `${await base(id)}mimikin-${lazy.version()}.idx`;
const indexOf = async (id) => {
    const res = await get(await idxUrl(id));
    assert.strictEqual(res.status, 200, res.body.toString());
    return JSON.parse(res.body.toString());
};
// Адрес куска — как его соберёт страница: шаблон piece, путь по частям через encodeURIComponent
const pieceUrl = async (id, m, i, c, pathOverride = null) => {
    const [p, , tag] = m.files[i];
    return `${await base(id)}${m.piece.replace('{tag}', tag).replace('{c}', c).replace('{path}', (pathOverride || p).split('/').map(encodeURIComponent).join('/'))}`;
};
const chunkOf = (m, i) => m.files[i][3] || m.chunk;
const find = (m, p) => m.files.findIndex((f) => f[0] === p);
// Развернуть список кусков [файл, первый, последний] в набор «файл:кусок»
const expand = (list) => new Set(list.flatMap(([i, a, b]) => Array.from({ length: b - a + 1 }, (_, k) => `${i}:${a + k}`)));
// Ждать с пределом: списки карт строятся фоном
async function until(fn, ms, what) {
    const end = Date.now() + ms;
    for (;;) {
        const v = await fn();
        if (v) return v;
        if (Date.now() > end) throw new Error(`не дождались: ${what}`);
        await new Promise((r) => setTimeout(r, 50));
    }
}
const mapsOf = async (id, m) => JSON.parse((await until(async () => {
    const r = await get(`${await base(id)}${m.maps}`);
    assert.ok([200, 202].includes(r.status), String(r.status));
    return r.status === 200 ? r : null;
}, 15000, `списки карт ${id}`)).body.toString());

// Обход архива, как у ядра (rgssad.cpp), по своей копии логики: чтение — только через read(смещение, длина). Подсказка pre
// годится, если ядро, читая только из неё, проходит весь архив и находит все файлы
function coreWalk(read, size) {
    const next = (m) => (Math.imul(m, 7) + 3) >>> 0;
    const u32 = (pos) => read(pos, 4).readUInt32LE(0);
    const head = read(0, 8);
    const names = [];
    if (head[7] === 1) {
        let pos = 8;
        let magic = 0xDEADCAFE;
        while (pos + 4 <= size) {
            const len = (u32(pos) ^ magic) >>> 0;
            magic = next(magic);
            let name = '';
            for (let i = 0; i < len; i++) { name += String.fromCharCode(read(pos + 4 + i, 1)[0] ^ (magic & 0xff)); magic = next(magic); }
            const n = (u32(pos + 4 + len) ^ magic) >>> 0;
            magic = next(magic);
            names.push(name.replace(/\\/g, '/'));
            pos = pos + 8 + len + n;
        }
        return names;
    }
    const key = (Math.imul(u32(8), 9) + 3) >>> 0;
    for (let pos = 12; ;) {
        const off = (u32(pos) ^ key) >>> 0;
        if (!off) return names;
        const len = (u32(pos + 12) ^ key) >>> 0;
        const raw = read(pos + 16, len);
        names.push(Buffer.from(raw.map((b, i) => b ^ ((key >>> (8 * (i % 4))) & 0xff))).toString('utf8').replace(/\\/g, '/'));
        pos += 16 + len;
    }
}
// Разбор ответа ~pre: диапазоны и байты
function parsePre(buf) {
    assert.strictEqual(buf.toString('latin1', 0, 4), 'MKPR');
    assert.strictEqual(buf.readUInt32LE(4), 1);
    const n = buf.readUInt32LE(8);
    const ranges = [];
    let at = 12 + 12 * n;
    for (let k = 0; k < n; k++) {
        const off = buf.readUInt32LE(12 + 12 * k) + buf.readUInt32LE(16 + 12 * k) * 2 ** 32;
        const len = buf.readUInt32LE(20 + 12 * k);
        ranges.push({ off, len, data: buf.subarray(at, at + len) });
        at += len;
    }
    assert.strictEqual(at, buf.length, 'после диапазонов ничего лишнего');
    return ranges;
}
const fromPre = (ranges) => (pos, len) => {
    const r = ranges.find((x) => pos >= x.off && pos + len <= x.off + x.len);
    if (!r) throw new Error(`чтение мимо подсказки: ${pos}+${len}`);
    return r.data.subarray(pos - r.off, pos - r.off + len);
};

// Что лежит в папках игр — до и после: сервер в них ничего не пишет
const snapshot = (dir) => {
    const out = [];
    const walk = (d, rel) => {
        for (const i of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
            const full = path.join(d, i.name);
            const r = rel ? `${rel}/${i.name}` : i.name;
            const st = fs.lstatSync(full);
            out.push(`${r} ${st.size} ${st.mtimeMs}`);
            if (i.isDirectory()) walk(full, r);
        }
    };
    walk(dir, '');
    return out.join('\n');
};
const before0 = {};
const V1_FILES = {};
const V3_FILES = {};

before(async () => {
    fs.mkdirSync(path.join(coreDir, 'LICENSES'), { recursive: true });
    fs.writeFileSync(path.join(coreDir, 'mkxp-z_libretro.js'), JS);
    fs.writeFileSync(path.join(coreDir, 'mkxp-z_libretro.wasm.gz'), zlib.gzipSync(WASM));
    core.configure({ dir: coreDir, pin: { js: sha(JS), wasm: sha(WASM), wasmBytes: WASM.length } });
    mkxp.configure({ fonts: [] });
    // Куски по 1 КиБ и 512 байт: на маленьких файлах видны и границы, и короткий последний кусок
    lazy.configure({ chunk: 1024, smallChunk: 512 });

    // VX Ace папкой: GAME.INI (ядру нужно Game.ini), exe, сейв автора, свой mkxp.json, тот же путь в другом регистре,
    // пустая папка, карты с переходом и картинкой, набор тайлов, System с музыкой титула и звуком меню
    const dir = path.join(games, FOLDER);
    fx.makeGame(dir, { engine: 'vxace', extra: {
        'Game.exe': 'MZ', 'System/RGSS301.dll': 'MZ', 'Save01.rvdata2': 'author save', 'mkxp.json': '{"syntaxTransform": 0}',
        'Graphics/Titles1/Title.png': bytes(3000, 1),
        'Graphics/Characters/Actor1.png': bytes(1500, 2),
        'graphics/characters/ACTOR1.png': bytes(10, 3),
        'Graphics/Faces/Actor1.png': bytes(700, 4),
        'Graphics/Pictures/Big Picture.png': bytes(12000, 5),
        'Graphics/Tilesets/World_A1.png': bytes(900, 6),
        'Graphics/Parallaxes/Sky.png': bytes(800, 7),
        'Audio/BGM/Theme.ogg': bytes(2000, 8),
        'Audio/SE/Cursor1.ogg': bytes(300, 9),
        'Audio/BGS/Rain.ogg': bytes(5000, 10),
        'Movies/Intro.ogv': bytes(100, 11),
        'Fonts/Own.ttf': bytes(1200, 12),
        'Data/System.rvdata2': system('Theme', 'Cursor1', 2),
        'Data/Tilesets.rvdata2': fx.marshal([null, { __cls: 'RPG::Tileset', '@id': 1, '@name': 'Field', '@tileset_names': ['World_A1', '', ''] }]),
        'Data/Map001.rvdata2': map({ tileset: 1, character: 'Actor1', list: [cmd(101, ['Actor1', 0, 0, 2]), cmd(201, [0, 2, 5, 5, 0, 0])] }),
        'Data/Map002.rvdata2': map({ list: [cmd(231, [1, 'Big Picture', 0, 0, 0, 0, 100, 100, 255, 0]), cmd(201, [1, 1, 2, 3, 0, 0])] }),
    } });
    fs.renameSync(path.join(dir, 'Game.ini'), path.join(dir, 'GAME.INI'));
    fs.mkdirSync(path.join(dir, 'Graphics', 'Empty'));

    // VX с архивом формата 1 под чужим регистром; в папке рядом — тот же путь, что в архиве (архив главнее), и графика
    Object.assign(V1_FILES, {
        'Data/Scripts.rvdata': fx.marshal([[1, 'Main', zlib.deflateSync('# x')]]),
        'Data/System.rvdata': system('Field', 'Decision'),
        'Data/Map001.rvdata': map({ character: 'Hero', list: [cmd(201, [0, 3, 1, 1, 0, 0])] }),
        'Data/Map003.rvdata': map({ character: 'People' }),
        'Graphics/Characters/Hero.png': bytes(2600, 21),
        'Graphics/System/Window.png': bytes(800, 22),
        'Audio/BGM/Field.mid': bytes(1300, 23),
        'Audio/SE/Decision.ogg': bytes(333, 24),
    });
    for (let i = 0; i < 40; i++) V1_FILES[`Graphics/Pictures/p${i}.png`] = bytes(i * 37, 30 + i);
    const v1 = path.join(games, V1);
    fx.makeGame(v1, { engine: 'vx', archiveOnly: true, extra: { 'Graphics/Characters/Hero.png': bytes(50, 99), 'Graphics/Characters/People.png': bytes(400, 98) } });
    fs.rmSync(path.join(v1, 'Game.rgss2a'));
    fs.writeFileSync(path.join(v1, 'game.RGSS2A'), fx.rgssArchive(1, V1_FILES));

    // VX Ace с архивом формата 3
    Object.assign(V3_FILES, {
        'Data/Scripts.rvdata2': fx.marshal([[1, 'Main', zlib.deflateSync('# x')]]),
        'Data/System.rvdata2': system('Title', 'Cursor'),
        'Data/Map001.rvdata2': map({ character: 'Hero' }),
        'Graphics/Characters/Hero.png': bytes(1900, 41),
        'Graphics/Titles1/Book.png': bytes(1100, 42),
        'Audio/BGM/Title.ogg': bytes(1700, 43),
    });
    const v3 = path.join(games, V3);
    fx.makeGame(v3, { engine: 'vxace', archiveOnly: true });
    fs.writeFileSync(path.join(v3, 'Game.rgss3a'), fx.rgssArchive(3, V3_FILES, { key: 0x1234567 }));

    // XP папкой: у карты номер набора тайлов, у набора — тайлы и автотайлы
    fx.makeGame(path.join(games, XP), { engine: 'xp', extra: {
        'Data/Tilesets.rxdata': fx.marshal([null, { __cls: 'RPG::Tileset', '@id': 1, '@tileset_name': 'Town', '@autotile_names': ['Water', '', ''], '@panorama_name': '', '@fog_name': '' }]),
        'Data/Map001.rxdata': map({ tileset: 1 }),
        'Graphics/Tilesets/Town.png': bytes(1500, 51),
        'Graphics/Autotiles/Water.png': bytes(600, 52),
    } });

    for (const id of [FOLDER, V1, V3, XP]) before0[id] = snapshot(path.join(games, id));

    const app = createGameApp({
        secret: () => SECRET,
        sessions: { find: async (sid) => (sid === SID ? { userId: 'owner' } : null), legacyOpen: () => false },
        store: { list: async () => ({}), write: async () => 'saved', remove: async () => {} },
        mayOpen: async () => false,
        publicDir: path.join(__dirname, '..', '..', 'public'),
        rgss: rgssPlay,
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
});

after(() => {
    server?.close();
    core.configure();
    mkxp.configure();
    lazy.configure();
    fs.rmSync(root, { recursive: true, force: true });
});

test('RGSS по запросу: страница получает адрес оглавления — относительный, без ключа; RGSS_LAZY=0 — его нет', async (t) => {
    const page = await get(`${await base(FOLDER)}?s=${live(FOLDER)}`);
    assert.strictEqual(page.status, 200);
    const cfg = configOf(page.body.toString());
    assert.deepStrictEqual(cfg.lazy, { index: `mimikin-${lazy.version()}.idx` });
    assert.doesNotMatch(JSON.stringify(cfg.lazy), new RegExp(await keyOf(FOLDER)));
    t.after(() => { delete process.env.RGSS_LAZY; });
    process.env.RGSS_LAZY = '0';
    assert.strictEqual(configOf((await get(`${await base(FOLDER)}?s=${live(FOLDER)}`)).body.toString()).lazy, null);
    assert.strictEqual((await get(await idxUrl(FOLDER))).status, 404, 'пакет вместо файлов: оглавления нет');
});

test('RGSS по запросу: оглавление — файлы по правилам пакета, mkxp.json текстом, без кэша на год (ETag и 304)', async () => {
    const res = await get(await idxUrl(FOLDER));
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /^application\/json/);
    assert.strictEqual(res.headers['cache-control'], 'private, no-cache');
    assert.strictEqual(res.headers['cross-origin-resource-policy'], 'same-origin');
    const m = JSON.parse(res.body.toString());
    assert.strictEqual(res.headers.etag, `"${m.v}"`);
    assert.match(m.v, /^[0-9a-f]{10}$/);
    assert.strictEqual((await get(await idxUrl(FOLDER), { 'if-none-match': res.headers.etag })).status, 304);
    const paths = m.files.map((f) => f[0]);
    assert.ok(paths.includes('Game.ini') && !paths.includes('GAME.INI'), 'Game.ini — под именем, которое ищет ядро');
    for (const gone of ['Game.exe', 'System/RGSS301.dll', 'Save01.rvdata2', 'mkxp.json']) assert.ok(!paths.includes(gone), gone);
    // Тот же путь в другом регистре — один раз, первый по порядку
    assert.deepStrictEqual(paths.filter((p) => p.toLowerCase() === 'graphics/characters/actor1.png'), ['Graphics/Characters/Actor1.png']);
    assert.ok(m.dirs.includes('Graphics/Empty'));
    const own = JSON.parse(m.inline['mkxp.json']);
    assert.deepStrictEqual([own.windowTitle, own.syntaxTransform], ['Mimikin', 2], 'наш mkxp.json поверх своего у игры');
    // Размеры — как на диске, сумма — total; метка — 12 hex; у звука и видео кусок меньше
    for (const [p, size, tag] of m.files) {
        assert.strictEqual(size, fs.statSync(path.join(games, FOLDER, p === 'Game.ini' ? 'GAME.INI' : p)).size, p);
        assert.match(tag, /^[0-9a-f]{12}$/);
    }
    assert.strictEqual(m.total, m.files.reduce((a, f) => a + f[1], 0));
    assert.strictEqual(m.chunk, 1024);
    assert.strictEqual(chunkOf(m, find(m, 'Audio/BGM/Theme.ogg')), 512);
    assert.strictEqual(chunkOf(m, find(m, 'Movies/Intro.ogv')), 512);
    assert.strictEqual(m.files[find(m, 'Graphics/Pictures/Big Picture.png')].length, 3, 'обычный кусок — без четвёртого поля');
    assert.strictEqual(m.arch, null);
    assert.strictEqual(m.maps, `~maps/${m.v}.json`);
});

test('RGSS по запросу: стартовый набор — Game.ini, данные без карт (кроме первой), титул, шрифты, музыка и звуки из System; догрузка — по порядку и без них', async () => {
    const m = await indexOf(FOLDER);
    const boot = expand(m.boot);
    const has = (p, c = 0) => boot.has(`${find(m, p)}:${c}`);
    for (const p of ['Game.ini', 'Data/Scripts.rvdata2', 'Data/System.rvdata2', 'Data/Tilesets.rvdata2', 'Fonts/Own.ttf', 'Audio/SE/Cursor1.ogg']) assert.ok(has(p), p);
    assert.ok(has('Graphics/Titles1/Title.png', 0) && has('Graphics/Titles1/Title.png', 2), 'титул — всеми кусками');
    // Музыка титула из System — только первые два куска: дальше её дочитает упреждение страницы
    assert.ok(has('Audio/BGM/Theme.ogg', 1) && !has('Audio/BGM/Theme.ogg', 2));
    assert.ok(!has('Data/Map001.rvdata2') && !has('Graphics/Characters/Actor1.png'), 'карты и персонажи — не до титула');
    // Первая карта (start_map_id в System) — до титула: «Новая игра» читает её сразу
    assert.ok(has('Data/Map002.rvdata2'), 'первая карта');
    assert.strictEqual(m.bootBytes, [...boot].reduce((a, k) => { const [i, c] = k.split(':').map(Number); return a + Math.min(chunkOf(m, i), m.files[i][1] - c * chunkOf(m, i)); }, 0));
    // Догрузка: тайлы раньше персонажей, персонажи раньше лиц, карты — после звуков; стартового набора в ней нет
    const order = m.warm.map(([i]) => m.files[i][0]);
    const at = (p) => order.indexOf(p);
    assert.ok(at('Graphics/Tilesets/World_A1.png') < at('Graphics/Characters/Actor1.png'));
    assert.ok(at('Graphics/Characters/Actor1.png') < at('Graphics/Faces/Actor1.png'));
    assert.ok(at('Graphics/Faces/Actor1.png') < at('Graphics/Parallaxes/Sky.png'));
    assert.ok(at('Data/Map001.rvdata2') > at('Graphics/Parallaxes/Sky.png'));
    assert.ok(at('Graphics/Pictures/Big Picture.png') > at('Data/Map001.rvdata2'), 'остальное — в конце');
    for (const k of expand(m.warm)) assert.ok(!boot.has(k), `${k} уже в стартовом наборе`);
    assert.strictEqual(new Set(m.warm.map((x) => `${x[0]}:${x[1]}`)).size, m.warm.length);
});

test('RGSS по запросу: предел фоновой догрузки — не больше warmBytes', async (t) => {
    t.after(() => lazy.configure({ chunk: 1024, smallChunk: 512 }));
    lazy.configure({ chunk: 1024, smallChunk: 512, warmBytes: 4000 });
    const m = await indexOf(FOLDER);
    assert.ok(m.warmBytes <= 4000 && m.warmBytes > 0, String(m.warmBytes));
    assert.strictEqual(m.files[m.warm[0][0]][0], 'Graphics/Tilesets/World_A1.png', 'первым — нужное каждой карте');
});

test('RGSS по запросу: куски — байты файла, кэш на год по метке, ETag/304, без сжатия; регистр пути не важен', async () => {
    const m = await indexOf(FOLDER);
    for (let i = 0; i < m.files.length; i++) {
        const [p, size] = m.files[i];
        const disk = fs.readFileSync(path.join(games, FOLDER, p === 'Game.ini' ? 'GAME.INI' : p));
        const parts = [];
        for (let c = 0; c * chunkOf(m, i) < Math.max(size, 1); c++) {
            const r = await get(await pieceUrl(FOLDER, m, i, c), { 'accept-encoding': 'gzip, br' });
            assert.strictEqual(r.status, 200, `${p} ${c}`);
            assert.strictEqual(r.headers['cache-control'], 'private, max-age=31536000, immutable, no-transform');
            assert.strictEqual(r.headers['content-type'], 'application/octet-stream');
            assert.strictEqual(r.headers['content-encoding'], undefined);
            assert.strictEqual(r.headers['cross-origin-resource-policy'], 'same-origin');
            assert.strictEqual(r.headers.etag, `"${m.files[i][2]}.${c}"`);
            assert.strictEqual(Number(r.headers['content-length']), r.body.length);
            parts.push(r.body);
        }
        assert.deepStrictEqual(Buffer.concat(parts), disk, p);
    }
    const big = find(m, 'Graphics/Pictures/Big Picture.png');
    const url = await pieceUrl(FOLDER, m, big, 3);
    assert.strictEqual((await get(url, { 'if-none-match': `"${m.files[big][2]}.3"` })).status, 304);
    const lower = await get(await pieceUrl(FOLDER, m, big, 3, 'graphics/PICTURES/big picture.png'));
    assert.deepStrictEqual([lower.status, sha(lower.body)], [200, sha((await get(url)).body)], 'имя без учёта регистра');
});

test('RGSS по запросу: чужая метка, номер за концом, файл не из оглавления, обход папки — 404 без кэша', async () => {
    const m = await indexOf(FOLDER);
    const b = await base(FOLDER);
    const title = find(m, 'Graphics/Titles1/Title.png');
    const tag = m.files[title][2];
    const bad = [
        `${b}~f/${'0'.repeat(12)}/0/Graphics/Titles1/Title.png`,
        `${b}~f/${tag}/3/Graphics/Titles1/Title.png`,
        `${b}~f/${tag}/0/Game.exe`,
        `${b}~f/${tag}/0/Save01.rvdata2`,
        `${b}~f/${tag}/0/mkxp.json`,
        `${b}~f/${tag}/x/Graphics/Titles1/Title.png`,
        `${b}~f/${tag}/0/`,
        `${b}~pre/${tag}`,
        `${b}~maps/0000000000.json`,
    ];
    for (const url of bad) {
        const r = await get(url);
        assert.strictEqual(r.status, 404, url);
        assert.strictEqual(r.headers['cache-control'], 'no-store', url);
    }
    for (const url of [`${b}~f/${tag}/0/../../${V1}/Game.ini`, `${b}~f/${tag}/0/..%2F..%2F${V1}%2FGame.ini`]) {
        assert.notStrictEqual((await get(url)).status, 200, url);
    }
});

test('RGSS по запросу: файл переписали — по старому адресу 404 (не старые байты), новое оглавление — с новой меткой', async (t) => {
    // Своя игра: папки остальных последний тест сверяет до байта и до времени
    const id = 'Lazy_Change';
    t.after(() => { fs.rmSync(path.join(games, id), { recursive: true, force: true }); lazy.reset(); });
    fx.makeGame(path.join(games, id), { engine: 'vxace', extra: { 'Graphics/Titles1/Title.png': bytes(3000, 1) } });
    const m = await indexOf(id);
    const title = find(m, 'Graphics/Titles1/Title.png');
    const tag = m.files[title][2];
    assert.strictEqual((await get(await pieceUrl(id, m, title, 0))).status, 200);
    fs.writeFileSync(path.join(games, id, 'Graphics', 'Titles1', 'Title.png'), bytes(3000, 77));
    const old = await get(await pieceUrl(id, m, title, 0));
    assert.deepStrictEqual([old.status, old.headers['cache-control']], [404, 'no-store']);
    lazy.reset();
    const m2 = await indexOf(id);
    assert.notStrictEqual(m2.files[title][2], tag);
    assert.notStrictEqual(m2.v, m.v);
    const fresh = await get(await pieceUrl(id, m2, title, 0));
    assert.deepStrictEqual(fresh.body, bytes(3000, 77).subarray(0, 1024));
});

// chmod, chown, restorecon (SELinux) меняют ctime без смены байтов: адреса кусков те же, кэш браузера на год не пропадает
test('RGSS по запросу: смена прав файла (ctime) — метка прежняя; куски с чужой меткой — обход папки не чаще retagMs', async (t) => {
    const id = 'Lazy_Retag';
    t.after(() => { fs.rmSync(path.join(games, id), { recursive: true, force: true }); lazy.state.retagMs = 10e3; lazy.reset(); });
    fx.makeGame(path.join(games, id), { engine: 'vxace', extra: { 'Graphics/Titles1/Title.png': bytes(3000, 1) } });
    const file = path.join(games, id, 'Graphics', 'Titles1', 'Title.png');
    const m = await indexOf(id);
    const title = find(m, 'Graphics/Titles1/Title.png');
    const ctime = fs.statSync(file).ctimeMs;
    await new Promise((r) => setTimeout(r, 30));
    fs.chmodSync(file, 0o640);
    assert.notStrictEqual(fs.statSync(file).ctimeMs, ctime, 'ctime сменился — проверка не пустая');
    assert.strictEqual((await get(await pieceUrl(id, m, title, 0))).status, 200, 'старый адрес — те же байты');
    lazy.reset();
    assert.strictEqual((await indexOf(id)).files[title][2], m.files[title][2], 'новое оглавление — та же метка');

    // Чужая метка: двадцать запросов подряд — ни одного нового обхода (оглавлению меньше retagMs)
    const b = await base(id);
    const walks = lazy.state.walks;
    for (let n = 0; n < 20; n++) {
        const r = await get(`${b}~f/${n.toString(16).padStart(12, '0')}/0/Graphics/Titles1/Title.png`);
        assert.deepStrictEqual([r.status, r.headers['cache-control']], [404, 'no-store']);
    }
    assert.strictEqual(lazy.state.walks - walks, 0, 'обход по чужой метке — не чаще retagMs');
    // Прошло retagMs — один обход (папку могли поменять руками)
    lazy.state.retagMs = 20;
    await new Promise((r) => setTimeout(r, 40));
    assert.strictEqual((await get(`${b}~f/${'f'.repeat(12)}/0/Graphics/Titles1/Title.png`)).status, 404);
    assert.strictEqual(lazy.state.walks - walks, 1);
});

test('RGSS по запросу: шесть кусков сразу после перезапуска сервера — один обход папки, а не шесть', async () => {
    const m = await indexOf(FOLDER);
    lazy.reset();
    const walks = lazy.state.walks;
    const urls = await Promise.all(m.files.slice(0, 6).map((f, i) => pieceUrl(FOLDER, m, i, 0)));
    const got = await Promise.all(urls.map((u) => get(u)));
    assert.deepStrictEqual(got.map((r) => r.status), [200, 200, 200, 200, 200, 200]);
    assert.strictEqual(lazy.state.walks - walks, 1);
});

test('RGSS по запросу: фоновых запросов сразу — не больше bgMax, лишний — 429 с Retry-After, синхронные не ограничены', async (t) => {
    const m = await indexOf(FOLDER);
    const url = await pieceUrl(FOLDER, m, find(m, 'Game.ini'), 0);
    t.after(() => { lazy.state.bgMax = 2; });
    lazy.state.bgMax = 0;
    const busy = await get(url, { 'x-mimikin-bg': '1' });
    assert.deepStrictEqual([busy.status, busy.headers['retry-after'], busy.headers['cache-control']], [429, '30', 'no-store']);
    assert.strictEqual((await get(url)).status, 200);
    lazy.state.bgMax = 2;
    assert.strictEqual((await get(url, { 'x-mimikin-bg': '1' })).status, 200);
});

test('RGSS по запросу: архив формата 1 (VX) — pre с заголовками всех записей; ядро, читая только из неё, проходит весь архив', async () => {
    const m = await indexOf(V1);
    const ai = find(m, 'Game.rgss2a');
    assert.ok(ai >= 0, 'game.RGSS2A — под именем, которое ищет ядро');
    assert.strictEqual(chunkOf(m, ai), 512, 'архив — мелкими кусками');
    // Папки внутри архива — страница повторит их в папке сейвов (иначе движок не перезапишет файл архива во вложенной папке)
    const dirsIn = [...new Set(Object.keys(V1_FILES).filter((n) => n.includes('/')).map((n) => n.slice(0, n.lastIndexOf('/'))))].sort();
    assert.ok(dirsIn.includes('Graphics/Pictures') && dirsIn.includes('Data'), dirsIn.join(' '));
    assert.deepStrictEqual([...m.arch.dirs].sort(), dirsIn);
    assert.deepStrictEqual({ ...m.arch, preRanges: undefined, preBytes: undefined, dirs: undefined }, { i: ai, ver: 1, count: Object.keys(V1_FILES).length, partial: false, pre: `~pre/${m.files[ai][2]}`, preRanges: undefined, preBytes: undefined, dirs: undefined });
    const res = await get(`${await base(V1)}${m.arch.pre}`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['cache-control'], 'private, max-age=31536000, immutable, no-transform');
    assert.strictEqual(res.headers['content-type'], 'application/octet-stream');
    assert.strictEqual((await get(`${await base(V1)}${m.arch.pre}`, { 'if-none-match': res.headers.etag })).status, 304);
    const ranges = parsePre(res.body);
    assert.strictEqual(ranges.length, m.arch.preRanges);
    assert.strictEqual(ranges.reduce((a, r) => a + r.len, 0), m.arch.preBytes);
    const file = fs.readFileSync(path.join(games, V1, 'game.RGSS2A'));
    for (const r of ranges) assert.deepStrictEqual(r.data, file.subarray(r.off, r.off + r.len), `байты диапазона ${r.off}`);
    assert.ok(m.arch.preBytes < file.length / 4, 'подсказка — малая часть архива');
    assert.deepStrictEqual(coreWalk(fromPre(ranges), file.length), Object.keys(V1_FILES));
    // В стартовом наборе — куски архива с данными (Scripts, System) и системной графикой
    const idx = await rgssArchive.readIndex(path.join(games, V1, 'game.RGSS2A'));
    const boot = expand(m.boot);
    for (const name of ['Data/Scripts.rvdata', 'Data/System.rvdata', 'Graphics/System/Window.png']) {
        const e = idx.entries.find((x) => x.name === name);
        for (let c = Math.floor(e.off / 512); c <= Math.floor((e.off + e.size - 1) / 512); c++) assert.ok(boot.has(`${ai}:${c}`), `${name} кусок ${c}`);
    }
});

test('RGSS по запросу: архив формата 3 (VX Ace) — pre это таблица в начале, ключ из заголовка', async () => {
    const m = await indexOf(V3);
    const ai = find(m, 'Game.rgss3a');
    assert.deepStrictEqual([m.arch.ver, m.arch.count, m.arch.preRanges], [3, Object.keys(V3_FILES).length, 1]);
    const ranges = parsePre((await get(`${await base(V3)}${m.arch.pre}`)).body);
    assert.strictEqual(ranges[0].off, 0);
    const file = fs.readFileSync(path.join(games, V3, 'Game.rgss3a'));
    assert.deepStrictEqual(coreWalk(fromPre(ranges), file.length), Object.keys(V3_FILES));
    assert.ok(ranges[0].len < 300, 'только таблица, без данных');
    // Расшифровка данных — как у ядра: System из архива разбирается
    const idx = await rgssArchive.readIndex(path.join(games, V3, 'Game.rgss3a'));
    const sys = idx.entries.find((e) => e.name === 'Data/System.rvdata2');
    const data = await rgssArchive.readEntry(path.join(games, V3, 'Game.rgss3a'), sys);
    assert.deepStrictEqual(data, Buffer.from(V3_FILES['Data/System.rvdata2']));
    assert.strictEqual(readMarshal(data).value.ivars['@title_bgm'].ivars['@name'], 'Title');
    assert.ok(expand(m.boot).has(`${ai}:0`));
});

test('RGSS по запросу: списки карт — персонажи и лица событий, картинки, набор тайлов, соседние карты; из архива — расшифрованные', async () => {
    const m = await indexOf(FOLDER);
    const maps = await mapsOf(FOLDER, m);
    assert.strictEqual(maps.v, m.v);
    const names = (n) => new Set(maps.maps[n].p.map(([i]) => m.files[i][0]));
    const one = names(1);
    for (const p of ['Graphics/Characters/Actor1.png', 'Graphics/Faces/Actor1.png', 'Graphics/Tilesets/World_A1.png']) assert.ok(one.has(p), p);
    assert.deepStrictEqual(maps.maps[1].n, [2], 'переход на карту 2');
    assert.deepStrictEqual(maps.maps[1].src, [find(m, 'Data/Map001.rvdata2'), 0, m.files[find(m, 'Data/Map001.rvdata2')][1]]);
    assert.ok(names(2).has('Graphics/Pictures/Big Picture.png'));
    assert.deepStrictEqual(maps.maps[2].n, [], 'переход «по переменным» — не сосед');
    // С большого файла — только первые mapFileChunks кусков
    const big = maps.maps[2].p.find(([i]) => m.files[i][0] === 'Graphics/Pictures/Big Picture.png');
    assert.deepStrictEqual(big.slice(1), [0, lazy.state.mapFileChunks - 1]);
    const r = await get(`${await base(FOLDER)}${m.maps}`, { 'accept-encoding': 'gzip' });
    assert.strictEqual(r.headers['cache-control'], 'private, max-age=31536000, immutable', 'JSON можно сжимать');

    // Архив формата 1: карта — место внутри архива, персонаж — из архива, а не одноимённый файл папки
    const a = await indexOf(V1);
    const am = await mapsOf(V1, a);
    const ai = a.arch.i;
    const idx = await rgssArchive.readIndex(path.join(games, V1, 'game.RGSS2A'));
    const e1 = idx.entries.find((e) => e.name === 'Data/Map001.rvdata');
    assert.deepStrictEqual(am.maps[1].src, [ai, e1.off, e1.size]);
    assert.deepStrictEqual(am.maps[1].n, [3]);
    const hero = idx.entries.find((e) => e.name === 'Graphics/Characters/Hero.png');
    assert.deepStrictEqual(am.maps[1].p, [[ai, Math.floor(hero.off / 512), Math.floor((hero.off + hero.size - 1) / 512)]]);
    assert.ok(am.maps[3].p.some(([i]) => a.files[i][0] === 'Graphics/Characters/People.png'), 'чего нет в архиве — из папки');

    // XP: набор тайлов карты — тайлы и автотайлы
    const x = await indexOf(XP);
    const xm = await mapsOf(XP, x);
    const xs = new Set(xm.maps[1].p.map(([i]) => x.files[i][0]));
    assert.ok(xs.has('Graphics/Tilesets/Town.png') && xs.has('Graphics/Autotiles/Water.png'), [...xs].join(', '));
    // Старая версия оглавления — 404 (страница перечитает оглавление)
    const stale = await get(`${await base(XP)}~maps/${'0'.repeat(10)}.json`);
    assert.deepStrictEqual([stale.status, stale.headers['cache-control']], [404, 'no-store']);
});

test('RGSS по запросу: кэш в _media — атомарно, без временных файлов; после перезапуска архив не разбирается заново', async () => {
    const a = await indexOf(V1);
    await mapsOf(V1, a);
    const file = lazy.cacheFile(V1);
    assert.strictEqual(file, path.join(games, '_media', V1, 'rgss-lazy.json'));
    await until(() => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).maps?.v === a.v; } catch { return false; } }, 5000, 'запись кэша');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(saved.f, 1);
    assert.strictEqual(saved.arch.tag, a.files[a.arch.i][2]);
    assert.strictEqual(saved.arch.entries.length, a.arch.count);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.tmp')), []);
    // «Перезапуск»: память пуста — оглавление архива и списки карт берутся из _media
    lazy.reset();
    const parses = lazy.state.archParses;
    const builds = lazy.state.mapBuilds;
    const again = await indexOf(V1);
    assert.strictEqual(again.v, a.v);
    const maps = await get(`${await base(V1)}${again.maps}`);
    assert.strictEqual(maps.status, 200, 'списки готовы сразу');
    assert.deepStrictEqual([lazy.state.archParses, lazy.state.mapBuilds], [parses, builds]);
    // Испорченный кэш — просто строим заново
    fs.writeFileSync(file, '{ broken');
    lazy.reset();
    assert.strictEqual((await indexOf(V1)).v, a.v);
});

test('RGSS по запросу: размер — по факту; больше предела — 413 с числами и без ключа; пакет — со своим пределом 500', async (t) => {
    t.after(() => { delete process.env.RGSS_MAX_MB; delete process.env.RGSS_LAZY; });
    assert.deepStrictEqual([rgssPlay.maxMb(), rgssPlay.packageMaxMb()], [8192, 500]);
    // База говорит «600 МБ» — не верим: игра маленькая
    assert.strictEqual(await rgssPlay.playCheck(FOLDER, { isolated: true, size: 600 * 1024 * 1024 }), null);
    process.env.RGSS_MAX_MB = '0.01';
    const key = await keyOf(FOLDER);
    const m = await indexOf(V1).catch(() => null);
    assert.strictEqual(m, null, 'V1 больше 10 КБ');
    const big = await get(await idxUrl(V1));
    assert.strictEqual(big.status, 413);
    assert.strictEqual(big.headers['cache-control'], 'no-store');
    const why = JSON.parse(big.body.toString());
    assert.strictEqual(why.reason, 'rgss-too-big');
    assert.strictEqual(why.params.limit, 0.01);
    assert.ok(why.params.size >= 1);
    assert.doesNotMatch(big.body.toString(), new RegExp(`${await keyOf(V1)}|/g/`), 'ключа и адреса в отказе нет');
    // База говорит «0» — всё равно отказ по файлам
    assert.strictEqual((await rgssPlay.playCheck(V1, { isolated: true, size: 1 })).reason, 'rgss-too-big');
    // Пакет (RGSS_LAZY=0): предел — RGSS_MAX_MB, без него 500; отказ — тоже числами и без ключа
    process.env.RGSS_LAZY = '0';
    assert.strictEqual(rgssPlay.packageMaxMb(), 0.01);
    const pkg = await get(`/g/${key}/${FOLDER}/mimikin-${mkxp.packageVersion()}.mkxpz`);
    assert.deepStrictEqual([pkg.status, pkg.headers['cache-control']], [413, 'no-store']);
    assert.doesNotMatch(String(pkg.headers.etag), new RegExp(mkxp.packageVersion()), 'отказ — не под ETag пакета');
    assert.strictEqual(JSON.parse(pkg.body.toString()).reason, 'rgss-too-big');
    assert.doesNotMatch(pkg.body.toString(), new RegExp(`${key}|/g/`));
    assert.strictEqual((await rgssPlay.playCheck(FOLDER, { isolated: true })).reason, 'rgss-too-big');
    delete process.env.RGSS_MAX_MB;
    assert.deepStrictEqual([rgssPlay.maxMb(), rgssPlay.packageMaxMb()], [500, 500]);
    assert.strictEqual(await rgssPlay.playCheck(FOLDER, { isolated: true }), null);
    assert.strictEqual((await get(`/g/${key}/${FOLDER}/mimikin-${mkxp.packageVersion()}.mkxpz`)).status, 200);
});

test('RGSS по запросу: оглавление, куски, pre и карты — только с ключом этой игры; человеку без доступа — 403', async () => {
    const m = await indexOf(V1);
    const key = await keyOf(V1);
    const own = await base(V1);
    const paths = [
        `mimikin-${lazy.version()}.idx`,
        m.piece.replace('{tag}', m.files[0][2]).replace('{c}', '0').replace('{path}', m.files[0][0]),
        m.arch.pre,
        m.maps,
    ];
    for (const p of paths) assert.strictEqual((await get(own + p)).status, 200, p);
    const person = personKey(SECRET, 'u0123456789abcdef', V1, await revOf(V1));
    for (const k of ['0'.repeat(32), await keyOf(FOLDER), person]) {
        for (const p of paths) {
            const r = await get(`/g/${k}/${V1}/${p}`);
            assert.strictEqual(r.status, 403, `${k} ${p}`);
            assert.ok(!r.body.toString().includes(k) && !r.body.toString().includes(key), 'ключей в ответе нет');
        }
    }
});

test('RGSS по запросу: разбор архива не падает на чужих и испорченных файлах', async () => {
    const dir = path.join(root, 'broken');
    fs.mkdirSync(dir, { recursive: true });
    const w = (name, buf) => { fs.writeFileSync(path.join(dir, name), buf); return path.join(dir, name); };
    assert.strictEqual(await rgssArchive.readIndex(w('none.bin', Buffer.from('not an archive'))), null);
    assert.strictEqual(await rgssArchive.readIndex(path.join(dir, 'missing')), null);
    assert.strictEqual(await rgssArchive.readIndex(w('v2.bin', Buffer.from('RGSSAD\0\x02'))), null, 'неизвестная версия');
    const empty = await rgssArchive.readIndex(w('e1.bin', Buffer.from('RGSSAD\0\x01')));
    assert.deepStrictEqual([empty.ver, empty.entries.length, empty.partial, empty.pre], [1, 0, false, [[0, 8]]]);
    // Длина имени — мусор: дальше не читаем, но и не падаем
    const good = fx.rgssArchive(1, { 'Data/A.rvdata': 'aaaa', 'Data/B.rvdata': 'bbbb' });
    const junk = Buffer.concat([good, Buffer.from([0xff, 0xff, 0xff, 0x7f, 1, 2, 3])]);
    const bad = await rgssArchive.readIndex(w('junk.bin', junk));
    assert.deepStrictEqual([bad.entries.map((e) => e.name), bad.partial], [['Data/A.rvdata', 'Data/B.rvdata'], true]);
    // Обрезанный: размер записи за концом файла
    const cut = await rgssArchive.readIndex(w('cut.bin', good.subarray(0, good.length - 2)));
    assert.strictEqual(cut.partial, true);
    // Формат 3 без конца таблицы
    const v3 = fx.rgssArchive(3, { 'Data/A.rvdata2': 'x' }, { key: 5 });
    const t3 = await rgssArchive.readIndex(w('t3.bin', v3.subarray(0, 12 + 16 + 14)));
    assert.deepStrictEqual([t3.entries.length, t3.partial], [1, true]);
    // Срок вышел — partial, с тем, что успели
    const late = await rgssArchive.readIndex(w('late.bin', good), { deadline: 0 });
    assert.deepStrictEqual([late.entries.length, late.partial], [0, true]);
    // Расшифровка — та же операция, что и шифр фикстуры (XOR): дважды — исходные байты
    const data = crypto.randomBytes(103);
    assert.deepStrictEqual(rgssArchive.decrypt(rgssArchive.decrypt(data, 0xabcdef01), 0xabcdef01), data);
    assert.deepStrictEqual(rgssArchive.merge([[0, 8], [8, 4], [100, 10], [110, 2], [300, 0], [300, 1]]), [[0, 12], [100, 12], [300, 1]]);
});

test('RGSS по запросу: в папках игр ничего не появилось и не изменилось', () => {
    for (const id of [FOLDER, V1, V3, XP]) assert.strictEqual(snapshot(path.join(games, id)), before0[id], id);
});
