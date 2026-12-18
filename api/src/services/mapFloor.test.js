const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const mf = require('./mapFloor.js');

// Игры для тестов — во временной папке: крошечные листы (тайл 8 точек) делает ffmpeg из сырых RGBA
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mapfloor-test-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function png(w, h, colorAt) {
    const raw = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(colorAt(x, y) || [0, 0, 0, 0], (y * w + x) * 4);
    const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', 'pipe:0', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { input: raw });
    assert.equal(r.status, 0, String(r.stderr));
    return r.stdout;
}

// Штатный шифр RPG Maker: заголовок RPGMV и первые 16 байт PNG, сложенные с ключом
const KEY = '0123456789abcdef0123456789abcdef';
function encrypt(buf) {
    const out = Buffer.from(buf);
    const key = Buffer.from(KEY, 'hex');
    for (let i = 0; i < 16; i++) out[i] ^= key[i];
    return Buffer.concat([Buffer.from('5250474d56000000000301000000000000', 'hex').subarray(0, 16), out]);
}

// Четверть автотайла (qx, qy) в блоке A2 — свой цвет: по нему видно, какую четверть движок положил в угол клетки
const quarterColor = (qx, qy) => [10 + qx * 40, 10 + qy * 40, 200, 255];
const T = 8;
const A2 = 2816;          // первый автотайл A2: kind 16, блок листа в левом верхнем углу
const B_PLAIN = 1, B_STAR = 2;
const RED = [250, 0, 0, 255], GREEN = [0, 250, 0, 255];

function makeGame(name, { mz = true, encrypted = false, maps = {}, plugins = [], tileSize = T, sheets = true, names = ['', 'A2', '', '', '', 'B', '', '', ''] } = {}) {
    const root = path.join(TMP, name);
    for (const d of ['data', 'js', 'img/tilesets', 'img/parallaxes']) fs.mkdirSync(path.join(root, d), { recursive: true });
    fs.writeFileSync(path.join(root, 'data/System.json'), JSON.stringify({ ...(mz ? { tileSize } : {}), hasEncryptedImages: encrypted, encryptionKey: encrypted ? KEY : '' }));
    if (mz) fs.writeFileSync(path.join(root, 'js/rmmz_core.js'), '');
    fs.writeFileSync(path.join(root, 'js/plugins.js'), `var $plugins =\n${JSON.stringify(plugins)};\n`);
    const flags = new Array(8192).fill(0);
    flags[B_STAR] = 0x10;
    fs.writeFileSync(path.join(root, 'data/Tilesets.json'), JSON.stringify([null, { id: 1, tilesetNames: names, flags }]));
    // A2: 16×12 тайлов; блок первого автотайла — 2×3 тайла, то есть 4×6 четвертей по T/2
    const a2 = png(16 * T, 12 * T, (x, y) => {
        const qx = Math.floor(x / (T / 2)), qy = Math.floor(y / (T / 2));
        return qx < 4 && qy < 6 ? quarterColor(qx, qy) : null;
    });
    // B: тайл 1 — красный, тайл 2 — зелёный «звезда» (флаг 0x10: рисуется над персонажами)
    const b = png(16 * T, 16 * T, (x, y) => (y < T && Math.floor(x / T) === B_PLAIN ? RED : y < T && Math.floor(x / T) === B_STAR ? GREEN : null));
    const ext = encrypted ? '.png_' : '.png';
    if (sheets) fs.writeFileSync(path.join(root, 'img/tilesets', `A2${ext}`), encrypted ? encrypt(a2) : a2);
    if (sheets) fs.writeFileSync(path.join(root, 'img/tilesets', `B${ext}`), encrypted ? encrypt(b) : b);
    for (const [id, m] of Object.entries(maps)) fs.writeFileSync(path.join(root, 'data', `Map${String(id).padStart(3, '0')}.json`), JSON.stringify(m));
    return root;
}

// Карта w×h: слои 0–5 (тайлы 0–3, тени, регионы); cells — { 'x,y': [z0, z1, z2, z3, тени] }
function mapOf(w, h, cells, extra = {}) {
    const data = new Array(w * h * 6).fill(0);
    for (const [k, v] of Object.entries(cells)) {
        const [x, y] = k.split(',').map(Number);
        v.forEach((id, z) => { data[(z * h + y) * w + x] = id; });
    }
    return { width: w, height: h, tilesetId: 1, scrollType: 0, parallaxName: '', parallaxLoopX: false, parallaxLoopY: false, note: '', events: [null], data, ...extra };
}

const px = (img, x, y) => [...img.px.subarray((y * img.w + x) * 4, (y * img.w + x) * 4 + 3)];

describe('mapFloor: камера как в движке', () => {
    const mv = { mz: false }, mz = { mz: true };
    const room = { w: 40, h: 30, tile: 48, loopX: false, loopY: false };
    const screen = { w: 816, h: 624 };    // 17×13 тайлов

    test('упор в края карты и середина', () => {
        assert.deepEqual(mf.camera(mv, room, { x: 0, y: 0 }, screen), { dx: 0, dy: 0, px: 0, py: 0 });
        assert.deepEqual(mf.camera(mv, room, { x: 39, y: 29 }, screen), { dx: 23, dy: 17, px: 23, py: 17 });
        assert.deepEqual(mf.camera(mv, room, { x: 20, y: 15 }, screen), { dx: 12, dy: 9, px: 12, py: 9 });
        // Готовое положение экрана (setDisplayPos) упирается так же
        assert.deepEqual(mf.camera(mv, room, { dx: -5, dy: 100 }, screen), { dx: 0, dy: 17, px: 0, py: 17 });
    });

    test('карта меньше экрана — по середине, где бы ни стоял игрок', () => {
        const small = { w: 10, h: 8, tile: 48, loopX: false, loopY: false };
        for (const at of [{ x: 0, y: 0 }, { x: 9, y: 7 }]) assert.deepEqual(mf.camera(mv, small, at, screen), { dx: -3.5, dy: -2.5, px: -3.5, py: -2.5 });
    });

    test('кольцо — по модулю, параллакс едет без модуля', () => {
        const ring = { w: 20, h: 15, tile: 48, loopX: true, loopY: false };
        assert.deepEqual(mf.camera(mv, ring, { x: 0, y: 7 }, screen), { dx: 12, dy: 1, px: -8, py: 1 });
    });

    test('MZ округляет число тайлов экрана до 1/16, MV — нет', () => {
        const wide = { w: 60, h: 40, tile: 48, loopX: false, loopY: false };
        const s = { w: 1000, h: 700 };      // 20,8333 тайла: MZ — 20,8125
        assert.equal(mf.camera(mz, wide, { x: 20, y: 20 }, s).dx, 20 - (20.8125 - 1) / 2);
        assert.ok(Math.abs(mf.camera(mv, wide, { x: 20, y: 20 }, s).dx - (20 - (1000 / 48 - 1) / 2)) < 1e-9);
    });

    test('прокрутка (204) упирается в край, у маленькой карты не едет', () => {
        assert.equal(mf.camera(mv, room, { x: 20, y: 15, sy: 3 }, screen).dy, 12);
        assert.equal(mf.camera(mv, room, { x: 20, y: 15, sy: 10 }, screen).dy, 17);
        assert.equal(mf.camera(mv, room, { x: 20, y: 15, sx: -20 }, screen).dx, 0);
        const small = { w: 10, h: 8, tile: 48, loopX: false, loopY: false };
        assert.equal(mf.camera(mv, small, { x: 5, y: 5, sy: 3 }, screen).dy, -2.5);
        // Несколько прокруток (прогон сцены копит их по порядку): каждая упирается в край сама — вниз до упора и на 3 вверх
        // — это 3 от нижнего края, а не сумма
        assert.equal(mf.camera(mv, room, { x: 20, y: 15, sy: [10, -3] }, screen).dy, 14);
        assert.equal(mf.camera(mv, room, { x: 20, y: 15, sy: [7] }, screen).dy, 16);
    });

    test('ScrollForceCenter: без упора и со сдвигом; метка карты <SFC禁止> выключает', async () => {
        const plugins = [{ name: 'ScrollForceCenter', status: true, parameters: { adjustX: '4', adjustY: '0' } }];
        const root = makeGame('force', { mz: false, plugins, sheets: false, maps: { 1: mapOf(31, 30, {}), 2: mapOf(31, 30, {}, { note: '<SFC禁止>' }) } });
        const game = await mf.openGame(root);
        const s = { w: 1280, h: 800 };      // MV, тайл 48: 26,67×16,67 — числа сняты с игры в движке
        const free = mf.camera(game, await mf.openMap(game, 1), { x: 11, y: 4 }, s);
        assert.ok(Math.abs(free.dx - 2.1666667) < 1e-6 && Math.abs(free.dy + 3.8333333) < 1e-6, JSON.stringify(free));
        assert.deepEqual(mf.camera(game, await mf.openMap(game, 2), { x: 11, y: 4 }, s), { dx: 0, dy: 0, px: 0, py: 0 });
    });
});

describe('mapFloor: рисунок', () => {
    // Карта 3×3 из A2-автотайла с разными формами. Форма 0 и 47 — постоянные RPG Maker, сверены отдельно от таблицы модуля
    const shapes = [0, 1, 20, 33, 46, 47, 16, 24, 28];
    const cells = {};
    shapes.forEach((s, i) => { cells[`${i % 3},${Math.floor(i / 3)}`] = [A2 + s]; });
    const screen = { w: 3 * T, h: 3 * T };

    test('плагин размера тайла: размер и свои папки листов; «..» в папке не принимается', () => {
        const p = (parameters) => [{ name: 'ChangeTileSize', status: true, parameters }];
        assert.deepEqual(mf.tilePlugin(p({ 'Tile Size': '32', 'Tileset Image Folder': 'img/tilesets32/', 'Parallax Image Folder': '../parallax' })), { size: 32, tilesets: 'img/tilesets32', parallaxes: null });
        assert.equal(mf.tilePlugin([{ name: 'ChangeTileSize', status: false, parameters: { 'Tile Size': '32' } }]), null);
    });

    test('таблица форм: 0 и 47 как у RPG Maker', () => {
        assert.deepEqual(mf.FLOOR[0], [[2, 4], [1, 4], [2, 3], [1, 3]]);
        assert.deepEqual(mf.FLOOR[47], [[0, 0], [1, 0], [0, 1], [1, 1]]);
        assert.equal(mf.FLOOR.length, 48);
        assert.equal(mf.WALL.length, 16);
    });

    test('A2-автотайл: в каждом углу клетки — четверть по таблице формы; размер тайла — по ширине листа', async () => {
        for (const encrypted of [false, true]) {
            const root = makeGame(`auto-${encrypted}`, { encrypted, maps: { 1: mapOf(3, 3, cells) } });
            const game = await mf.openGame(root);
            const map = await mf.openMap(game, 1);
            assert.equal(map.tile, T);
            const plan = mf.floorPlan(game, map, { x: 1, y: 1 }, screen, { sprites: [] });
            assert.deepEqual(plan.cam, { dx: 0, dy: 0, px: 0, py: 0 });
            assert.deepEqual(plan.cover, { filled: 1, inMap: 1 });
            const img = await mf.paint(game, map, plan.cam, screen, {});
            shapes.forEach((s, i) => {
                const cx = (i % 3) * T, cy = Math.floor(i / 3) * T;
                for (let q = 0; q < 4; q++) {
                    const [qx, qy] = mf.FLOOR[s][q];
                    assert.deepEqual(px(img, cx + (q % 2) * (T / 2) + 1, cy + Math.floor(q / 2) * (T / 2) + 1), quarterColor(qx, qy).slice(0, 3), `форма ${s}, четверть ${q}, шифр ${encrypted}`);
                }
            });
        }
    });

    test('регистр имени листа подбирается, как у игры на сервере; «..» в имени за папку игры не уводит', async () => {
        const root = makeGame('case', { names: ['', 'a2', '', '', '', '../B', '', '', ''], maps: { 1: mapOf(3, 3, cells) } });
        const game = await mf.openGame(root);
        const map = await mf.openMap(game, 1);
        assert.deepEqual(map.sheets[1], { name: 'a2', w: 16 * T, h: 12 * T });
        assert.equal(map.sheets[5], null);
        const img = await mf.paint(game, map, { dx: 0, dy: 0, px: 0, py: 0 }, screen, {});
        assert.deepEqual(px(img, T + 1, T + 1), quarterColor(...mf.FLOOR[shapes[4]][0]).slice(0, 3));
    });

    test('тени, «звёзды» над предметом и предмет приоритета 2 над «звездой»', async () => {
        const ev = (id, x, y, tileId, priorityType) => ({ id, x, y, pages: [{ conditions: {}, image: { tileId, characterName: '', characterIndex: 0, direction: 2, pattern: 0 }, priorityType, list: [] }] });
        const m = mapOf(3, 3, { '0,0': [A2 + 47, 0, 0, 0, 0b0001], '1,1': [A2 + 47, 0, B_STAR], '2,2': [A2 + 47, 0, B_STAR] }, { events: [null, ev(1, 1, 1, B_PLAIN, 1), ev(2, 2, 2, B_PLAIN, 2)] });
        const root = makeGame('layers', { maps: { 1: m } });
        const game = await mf.openGame(root);
        const map = await mf.openMap(game, 1);
        const plan = mf.floorPlan(game, map, { x: 1, y: 1 }, screen);
        assert.equal(plan.spec.sprites.length, 2);
        const img = await mf.paint(game, map, plan.cam, screen, { sprites: plan.spec.sprites });
        // Тень — левая верхняя четверть клетки (0,0) вдвое темнее, правая — как была
        const [r, g] = quarterColor(0, 0);
        assert.deepEqual(px(img, 1, 1), [r >> 1, g >> 1, 100]);
        assert.deepEqual(px(img, T / 2 + 1, 1), quarterColor(1, 0).slice(0, 3));
        assert.deepEqual(px(img, T + 3, T + 3), GREEN.slice(0, 3), '«звезда» выше предмета с приоритетом 1');
        assert.deepEqual(px(img, 2 * T + 3, 2 * T + 3), RED.slice(0, 3), 'предмет с приоритетом 2 выше «звезды»');
    });

    test('тон: MZ — серый к середине HSL, MV — к среднему из трёх; потом сдвиг цвета', async () => {
        const root = makeGame('tone', { maps: { 1: mapOf(3, 3, { '1,1': [A2 + 47] }) } });
        const game = await mf.openGame(root);
        const map = await mf.openMap(game, 1);
        const cam = { dx: 0, dy: 0, px: 0, py: 0 };
        const [r, g, b] = quarterColor(0, 0);
        const tone = [10, 0, -10, 255];
        const mzImg = await mf.paint(game, map, cam, screen, { tone });
        const l = (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
        assert.deepEqual(px(mzImg, T + 1, T + 1), [l + 10, l, l - 10]);
        const mvImg = await mf.paint({ ...game, mz: false }, map, cam, screen, { tone });
        const m = Math.round((r + g + b) / 3);
        assert.deepEqual(px(mvImg, T + 1, T + 1), [m + 10, m, m - 10]);
        // Чёрный низ тоже под тоном: в движке фильтр висит на всём, что под картинками
        assert.deepEqual(px(mzImg, 0, 0), [10, 0, 0]);
    });
});

describe('mapFloor: чего нет и что велико', () => {
    const screen = { w: 3 * T, h: 3 * T };
    const cells = { '0,0': [A2 + 47], '1,1': [A2 + 47, 0, B_PLAIN], '2,2': [A2 + 47] };

    test('листов нет совсем: экран без тайлов (coverage 0) — такой пол сборка не берёт; рисунок не падает', async () => {
        const root = makeGame('nosheets', { sheets: false, maps: { 1: mapOf(3, 3, cells) } });
        const game = await mf.openGame(root);
        const map = await mf.openMap(game, 1);
        assert.deepEqual(map.sheets, new Array(9).fill(null));
        const plan = mf.floorPlan(game, map, { x: 1, y: 1 }, screen);
        assert.equal(plan.cover.filled, 0);
        const img = await mf.paint(game, map, plan.cam, screen, {});
        assert.deepEqual(px(img, T + 1, T + 1), [0, 0, 0]);
    });

    test('нет Tilesets.json или номер тайлсета вне списка: карта без листов, coverage 0', async () => {
        const root = makeGame('notileset', { maps: { 1: mapOf(3, 3, cells), 2: mapOf(3, 3, cells, { tilesetId: 99 }) } });
        const game = await mf.openGame(root);
        assert.equal(mf.floorPlan(game, await mf.openMap(game, 2), { x: 1, y: 1 }, screen).cover.filled, 0);
        fs.rmSync(path.join(root, 'data/Tilesets.json'));
        const bare = await mf.openGame(makeGame('notileset2', { maps: { 1: mapOf(3, 3, cells) } }));
        fs.rmSync(path.join(bare.root, 'data/Tilesets.json'));
        const map = await mf.openMap(bare, 1);
        assert.ok(map, 'карта открывается и без тайлсета');
        assert.equal(mf.floorPlan(bare, map, { x: 1, y: 1 }, screen).cover.filled, 0);
    });

    test('огромная карта пола не получает; кэш карт держит предел и верно считает байты', async () => {
        const maps = {};
        for (let i = 1; i <= 70; i++) maps[i] = mapOf(4, 4, {});
        maps[71] = mapOf(40, 40, {});
        const root = makeGame('huge', { sheets: false, maps });
        const game = await mf.openGame(root);
        const was = mf.LIMITS.mapCells;
        mf.LIMITS.mapCells = 1000;
        try {
            assert.equal(await mf.openMap(game, 71), null, '40×40 больше предела в 1000 клеток');
        } finally {
            mf.LIMITS.mapCells = was;
        }
        for (let i = 1; i <= 70; i++) assert.ok(await mf.openMap(game, i));
        assert.ok(game.maps.size <= 64, `карт в памяти ${game.maps.size}`);
        // Клетки — Uint16: 4×4×6 по 2 байта; в счёте — ровно карты, что остались
        assert.equal(game.mapBytes, game.maps.size * 4 * 4 * 6 * 2);
        assert.equal(game.mapSize.size, game.maps.size);
    });

    test('мусор в клетках (число вне 0…65535) — пустая клетка, а не чужой тайл после обрезки', async () => {
        const m = mapOf(3, 3, { '1,1': [A2 + 47] });
        m.data[(0 * 3 + 0) * 3 + 0] = 65536 + B_PLAIN;      // после обрезки до 16 бит стало бы тайлом B
        m.data[(0 * 3 + 0) * 3 + 2] = -5;
        const game = await mf.openGame(makeGame('garbage', { maps: { 1: m } }));
        const map = await mf.openMap(game, 1);
        assert.deepEqual([map.data[0], map.data[2], map.data[4]], [0, 0, A2 + 47]);
    });

    // Параллакс: цвет точки — от её места в картинке (R — x, G — y): по цвету видно, какой кусок лёг на экран
    const parPng = (w, h) => png(w, h, (x, y) => [x * 3 % 256, y * 3 % 256, 100, 255]);
    const parAt = (img, sx, sy, ox, oy, w, h) => [((sx + ox) % w) * 3 % 256, ((sy + oy) % h) * 3 % 256, 100];

    test('большой параллакс: окном экрана, мимо кэша; не влезает (повтор) — целиком; «!» едет с картой, петля — вдвое медленнее', async () => {
        const root = makeGame('bigpar', { sheets: false, maps: { 1: mapOf(80, 3, {}, { parallaxName: '!pp' }), 2: mapOf(80, 3, {}, { parallaxName: 'pp', parallaxLoopX: true }) } });
        fs.writeFileSync(path.join(root, 'img/parallaxes/!pp.png'), parPng(64, 40));
        fs.writeFileSync(path.join(root, 'img/parallaxes/pp.png'), parPng(64, 40));
        const game = await mf.openGame(root);
        const was = mf.LIMITS.parallaxFull;
        mf.LIMITS.parallaxFull = 1000;      // 64×40 — «большой»
        try {
            const map = await mf.openMap(game, 1);
            // «!»: сдвиг — положение экрана в точках (px 1 → 8 точек): окно (8, 0) внутри картинки
            const win = await mf.paint(game, map, { dx: 1, dy: 0, px: 1, py: 0 }, screen, {});
            assert.deepEqual(px(win, 5, 7), parAt(null, 5, 7, 8, 0, 64, 40));
            // Окно за правым краем (px 6 → 48: 48 + 24 > 64) — картинка целиком и по кругу
            const wrap = await mf.paint(game, map, { dx: 6, dy: 0, px: 6, py: 0 }, screen, {});
            assert.deepEqual(px(wrap, 20, 3), parAt(null, 20, 3, 48, 0, 64, 40));
            assert.equal([...game.pixels.keys()].some((k) => k.includes('pp')), false, 'большой параллакс в кэш листов не идёт');
            // Петля без «!»: сдвиг — половина положения экрана (px 2 → 8 точек)
            const loop = await mf.paint(game, await mf.openMap(game, 2), { dx: 2, dy: 0, px: 2, py: 0 }, screen, {});
            assert.deepEqual(px(loop, 3, 2), parAt(null, 3, 2, 8, 0, 64, 40));
        } finally {
            mf.LIMITS.parallaxFull = was;
        }
    });

    test('параллакс в одну точку заливает весь экран', async () => {
        const root = makeGame('dotpar', { sheets: false, maps: { 1: mapOf(3, 3, {}, { parallaxName: 'dot' }) } });
        fs.writeFileSync(path.join(root, 'img/parallaxes/dot.png'), png(1, 1, () => [12, 34, 56, 255]));
        const game = await mf.openGame(root);
        const img = await mf.paint(game, await mf.openMap(game, 1), { dx: 0, dy: 0, px: 0, py: 0 }, screen, {});
        for (const [x, y] of [[0, 0], [23, 23], [11, 5]]) assert.deepEqual(px(img, x, y), [12, 34, 56]);
    });

    test('ключ пола — от содержимого карты, а не от System.json: копия игры даёт тот же ключ, правка карты — другой', async () => {
        const m = mapOf(3, 3, { '1,1': [A2 + 47] });
        const g1 = await mf.openGame(makeGame('stampA', { maps: { 1: m } }));
        const rootB = makeGame('stampB', { maps: { 1: m } });
        // Другая отметка System.json (копия игры, патч системы) — пол тот же
        fs.writeFileSync(path.join(rootB, 'data/System.json'), JSON.stringify({ tileSize: T, hasEncryptedImages: false, encryptionKey: '', gameTitle: 'copy' }));
        const g2 = await mf.openGame(rootB);
        const key = async (g) => mf.floorPlan(g, await mf.openMap(g, 1), { x: 1, y: 1 }, screen).key;
        assert.equal(await key(g1), await key(g2));
        const rootC = makeGame('stampC', { maps: { 1: mapOf(3, 3, { '1,1': [A2 + 46] }) } });
        assert.notEqual(await key(await mf.openGame(rootC)), await key(g1));
    });

    test('огромный параллакс (по заголовку больше parallaxAny) не читается вовсе: ffmpeg не зовётся, пол — без него', async () => {
        const root = makeGame('hugepar', { maps: { 1: mapOf(3, 3, { '1,1': [A2 + 47] }, { parallaxName: '!huge' }) } });
        // Настоящий PNG 8×8, в заголовке — 40000×40000: ffmpeg на нём упал бы или дал не тот размер, и пол не нарисовался бы
        const head = Buffer.from(png(8, 8, () => [1, 2, 3, 255]));
        head.writeUInt32BE(40000, 16);
        head.writeUInt32BE(40000, 20);
        fs.writeFileSync(path.join(root, 'img/parallaxes/!huge.png'), head);
        const game = await mf.openGame(root);
        const map = await mf.openMap(game, 1);
        const plan = mf.floorPlan(game, map, { x: 1, y: 1 }, screen);
        const r = await mf.renderFloor(game, plan.spec, screen, path.join(TMP, '_media', 'hugepar', 'maps'));
        const img = { w: screen.w, h: screen.h, px: await mf.decodeRgba(fs.readFileSync(r.file)) };
        assert.deepEqual(px(img, 1, 1), [0, 0, 0], 'клетка без тайла — чёрная, параллакса нет');
    });

    test('размер тайла 1 или 0,5 (System.json или плагин) при карте без листов — пола нет, а не сотни тысяч клеток', async () => {
        for (const [name, tileSize] of [['tile1', 1], ['tilehalf', 0.5]]) {
            const game = await mf.openGame(makeGame(name, { sheets: false, tileSize, maps: { 1: mapOf(3, 3, cells) } }));
            assert.equal(game.tile, tileSize);
            assert.equal(await mf.openMap(game, 1), null, `тайл ${tileSize}`);
        }
    });

    test('игру обновили: два одновременных openGame получают одну и ту же новую игру', async () => {
        const root = makeGame('race', { maps: { 1: mapOf(3, 3, cells) } });
        const old = await mf.openGame(root);
        fs.writeFileSync(path.join(root, 'data/System.json'), JSON.stringify({ tileSize: T, hasEncryptedImages: false, encryptionKey: '', gameTitle: 'v2' }));
        const [a, b] = await Promise.all([mf.openGame(root), mf.openGame(root)]);
        assert.notEqual(a, old);
        assert.equal(a, b, 'вторая не открыла игру заново и не стёрла запись первой');
        assert.equal(await mf.openGame(root), a);
    });

    test('forget: и по корню, и по папке www игра открывается заново', async () => {
        const root = path.dirname(makeGame('wwwgame/www', { maps: { 1: mapOf(3, 3, cells) } }));
        const g1 = await mf.openGame(root);
        assert.equal(path.basename(g1.root), 'www');
        assert.equal(await mf.openGame(root), g1);
        mf.forget(root);
        const g2 = await mf.openGame(root);
        assert.notEqual(g2, g1);
        mf.forget(path.join(root, 'www'));
        assert.notEqual(await mf.openGame(root), g2);
    });
});

describe('mapFloor: ключ и файл', () => {
    test('ключ один при той же камере после упора, меняется от тона; масштаб — только в имени файла', async () => {
        const cells = { '1,1': [A2 + 47] };
        const root = makeGame('key', { maps: { 1: mapOf(3, 3, cells) } });
        const game = await mf.openGame(root);
        const map = await mf.openMap(game, 1);
        const screen = { w: 3 * T, h: 3 * T };
        const a = mf.floorPlan(game, map, { x: 0, y: 0 }, screen);
        const b = mf.floorPlan(game, map, { x: 2, y: 2 }, screen);
        assert.equal(a.key, b.key, 'камера упёрлась в одно место — пол тот же');
        assert.equal(mf.floorPlan(game, map, { x: 0, y: 0 }, screen, { tone: [0, 0, 0, 0] }).key, a.key);
        const night = mf.floorPlan(game, map, { x: 0, y: 0 }, screen, { tone: [-68, -68, 0, 68] });
        assert.notEqual(night.key, a.key);
        assert.equal(mf.floorPlan(game, map, { x: 0, y: 0 }, { w: 1, h: 1 }), null, 'странный экран — без пола');

        const dir = path.join(TMP, '_media', 'key', 'maps');
        const r1 = await mf.renderFloor(game, a.spec, screen, dir);
        assert.equal(r1.key, a.key);
        assert.equal(r1.cached, false);
        assert.equal(path.basename(r1.file), `${a.key}.png`);
        const again = await mf.renderFloor(game, a.spec, screen, dir);
        assert.equal(again.cached, true);
        // Файл — тот же рисунок, что paint
        const fromFile = await mf.decodeRgba(fs.readFileSync(r1.file));
        const painted = await mf.paint(game, map, a.cam, screen, { sprites: a.spec.sprites });
        for (let i = 0; i < fromFile.length; i += 4) assert.deepEqual([...fromFile.subarray(i, i + 3)], [...painted.px.subarray(i, i + 3)]);
        // Вдвое: тот же ключ, файл <ключ>-2x.png, тайлы ближайшим соседом
        const r2 = await mf.renderFloor(game, a.spec, screen, dir, { scale: 2 });
        assert.equal(r2.key, a.key);
        assert.equal(path.basename(r2.file), `${a.key}-2x.png`);
        assert.deepEqual(mf.pngSize(fs.readFileSync(r2.file)), { w: 6 * T, h: 6 * T });
        const big = { w: 6 * T, h: 6 * T, px: await mf.decodeRgba(fs.readFileSync(r2.file)) };
        assert.deepEqual(px(big, 2 * T + 2, 2 * T + 2), px(painted, T + 1, T + 1));
        // В папку игры не пишем
        await assert.rejects(mf.renderFloor(game, a.spec, screen, path.join(root, 'maps')), /внутри папки игры/);
        assert.equal(fs.existsSync(path.join(root, 'maps')), false);
    });

    test('пять разных полов разом: рисуются не больше двух сразу, все готовы; два одинаковых — одна отрисовка', async () => {
        const cells = {};
        for (let i = 0; i < 9; i++) cells[`${i},1`] = [A2 + 47];
        const root = makeGame('queue', { maps: { 1: mapOf(9, 3, cells) } });
        const game = await mf.openGame(root);
        const map = await mf.openMap(game, 1);
        const screen = { w: 3 * T, h: 3 * T };
        const dir = path.join(TMP, '_media', 'queue', 'maps');
        const specs = [2, 3, 4, 5, 6].map((x) => mf.floorPlan(game, map, { x, y: 1 }, screen).spec);
        const real = mf.paint;
        let now = 0, top = 0, calls = 0;
        mf.paint = async (...a) => {
            calls++; now++; top = Math.max(top, now);
            await new Promise((r) => setTimeout(r, 40));
            try { return await real(...a); } finally { now--; }
        };
        try {
            const rs = await Promise.all([...specs, specs[0]].map((sp) => mf.renderFloor(game, sp, screen, dir)));
            assert.equal(top, 2, 'одновременно — ровно два');
            assert.equal(calls, 5, 'повтор первого — не новая отрисовка');
            assert.equal(new Set(rs.map((r) => r.file)).size, 5);
            assert.ok(rs.every((r) => fs.statSync(r.file).size > 0));
        } finally {
            mf.paint = real;
        }
    });

    test('битый лист (ffmpeg не прочитал): пол не рисуется и не кэшируется; 10 минут — тот же сбой без ffmpeg, потом пол есть', async () => {
        const root = makeGame('broken', { maps: { 1: mapOf(3, 3, { '1,1': [A2 + 47, 0, B_PLAIN] }) } });
        const good = fs.readFileSync(path.join(root, 'img/tilesets/B.png'));
        // Заголовок PNG с размером целый, данные — мусор: размер листа читается, а картинка — нет
        const bad = Buffer.concat([good.subarray(0, 33), Buffer.alloc(200, 7)]);
        fs.writeFileSync(path.join(root, 'img/tilesets/B.png'), bad);
        const game = await mf.openGame(root);
        const map = await mf.openMap(game, 1);
        const screen = { w: 3 * T, h: 3 * T };
        const plan = mf.floorPlan(game, map, { x: 1, y: 1 }, screen);
        const dir = path.join(TMP, '_media', 'broken', 'maps');
        await assert.rejects(mf.renderFloor(game, plan.spec, screen, dir));
        assert.equal(fs.existsSync(mf.floorFile(dir, plan.key)), false, 'пол без листа не лёг в файл');
        assert.equal([...game.pixels.keys()].some((k) => k.endsWith('/B')), false, 'сбой не остался в кэше листов');
        fs.writeFileSync(path.join(root, 'img/tilesets/B.png'), good);
        // Недавний сбой не рисуется снова: та же ошибка сразу, без ffmpeg (плеер просит кадры десятками)
        await assert.rejects(mf.renderFloor(game, plan.spec, screen, dir));
        assert.equal([...game.pixels.keys()].some((k) => k.endsWith('/B')), false, 'лист в этот раз не читали');
        // Через 10 минут — новая попытка
        const now = Date.now;
        Date.now = () => now() + 11 * 60 * 1000;
        let r;
        try {
            r = await mf.renderFloor(game, plan.spec, screen, dir);
        } finally {
            Date.now = now;
        }
        assert.equal(r.cached, false);
        assert.deepEqual(px({ w: screen.w, h: screen.h, px: await mf.decodeRgba(fs.readFileSync(r.file)) }, T + 1, T + 1), RED.slice(0, 3));
    });

    test('один пол, попрошенный дважды сразу, рисуется один раз', async () => {
        const root = makeGame('twice', { maps: { 1: mapOf(3, 3, { '1,1': [A2 + 47] }) } });
        const game = await mf.openGame(root);
        const map = await mf.openMap(game, 1);
        const screen = { w: 3 * T, h: 3 * T };
        const plan = mf.floorPlan(game, map, { x: 1, y: 1 }, screen);
        const dir = path.join(TMP, '_media', 'twice', 'maps');
        const a = mf.renderFloor(game, plan.spec, screen, dir);
        const b = mf.renderFloor(game, plan.spec, screen, dir);
        const [ra, rb] = await Promise.all([a, b]);
        assert.equal(ra, rb, 'второй просящий ждёт то же рисование');
        assert.equal(ra.cached, false);
        assert.deepEqual(fs.readdirSync(dir), [path.basename(ra.file)]);
        assert.equal((await mf.renderFloor(game, plan.spec, screen, dir)).cached, true);
    });

    // Необязательная сверка с настоящей игрой: MAPFLOOR_REAL='{"root":"…","map":6,"x":10,"y":25,"w":1280,"h":720,"truth":"…png"}'
    // (truth — снимок карты из движка без событий и окон; можно ещё "tone":[r,g,b,gray] и "sprites":true). Без переменной — пропуск
    const real = process.env.MAPFLOOR_REAL ? JSON.parse(process.env.MAPFLOOR_REAL) : null;
    test('настоящая игра: пол совпадает со снимком движка не хуже 99 % точек', { skip: !real || !fs.existsSync(real.truth || '') }, async () => {
        const game = await mf.openGame(real.root);
        const map = await mf.openMap(game, real.map);
        const screen = { w: real.w, h: real.h };
        const plan = mf.floorPlan(game, map, real, screen, { sprites: real.sprites ? undefined : [], tone: real.tone });
        const img = await mf.paint(game, map, plan.cam, screen, { sprites: plan.spec.sprites, tone: plan.spec.tone });
        const truth = await mf.decodeRgba(fs.readFileSync(real.truth));
        assert.equal(truth.length, img.px.length);
        let close = 0;
        for (let i = 0; i < truth.length; i += 4) if (Math.max(Math.abs(truth[i] - img.px[i]), Math.abs(truth[i + 1] - img.px[i + 1]), Math.abs(truth[i + 2] - img.px[i + 2])) <= 24) close++;
        assert.ok(close / (truth.length / 4) >= 0.99, `совпало ${(100 * close / (truth.length / 4)).toFixed(2)} %`);
    });
});
