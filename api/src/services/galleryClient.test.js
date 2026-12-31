const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const express = require('express');

// Режим «на устройстве» (SPEC client-load): сервер отдаёт файлы как на диске (/raw), рецепты склеек (/frames), ключ картинок в
// оглавлении (crypt) и миниатюру без ожидания (thumb?ready=1); /image — с дешёвым ETag; прогрев не склеивает начала анимаций.
// Игры синтетические: настоящие маленькие PNG (zlib), маршруты — на своём маленьком приложении (routes/galleryFiles.js)

const KEY = '0123456789abcdef0123456789abcdef';
const rpgCrypt = require('../utils/rpgCrypt.js');
const mapFloor = require('./mapFloor.js');
const { createGalleryFilesRouter, FRAMES_MAX, IMMUTABLE } = require('../routes/galleryFiles.js');
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

// PNG w×h, цвет точки — px(x, y) → [r, g, b, a]
function pngOf(w, h, px) {
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) Buffer.from(px(x, y)).copy(raw, y * (w * 4 + 1) + 1 + x * 4);
    const chunk = (type, data) => {
        const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
        const out = Buffer.alloc(td.length + 8);
        out.writeUInt32BE(data.length, 0);
        td.copy(out, 4);
        out.writeUInt32BE(zlib.crc32(td), td.length + 4);
        return out;
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// Как RPG Maker MV: заголовок 16 байт и первые 16 байт файла, сложенные с ключом. ART — 32 и 32
const rpgm = (buf, key = KEY) => {
    const out = Buffer.from(buf);
    const k = Buffer.from(key, 'hex');
    for (let i = 0; i < 16; i++) out[i] ^= k[i];
    return Buffer.concat([Buffer.from('5250474d560000000003010000000000', 'hex'), out]);
};
const art = (buf, keyHex) => {
    const out = Buffer.from(buf);
    const k = Buffer.from(keyHex, 'hex');
    for (let i = 0; i < 32; i++) out[i] ^= k[i];
    return Buffer.concat([rpgCrypt.ART, out]);
};
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const JOB = () => ({ done: 0, total: 0 });
// Версия файлов — первая часть версии устройства (gallery.workVersion), склеек — вторая
const filesPart = (k) => k.wv.split('~')[0];
const drawPart = (k) => k.wv.split('~')[1];
const tagOf = (st) => `W/"${st.size.toString(16)}-${st.mtime.getTime().toString(16)}"`;
const until = async (fn, ms, what) => {
    const end = Date.now() + ms;
    for (;;) {
        if (await fn()) return;
        if (Date.now() > end) assert.fail(`не дождались: ${what}`);
        await new Promise((r) => setTimeout(r, 25));
    }
};

// Игра на диске (files: путь → байты, system — System.json) и её оглавление: сборка без замеров ffmpeg и распознавания
async function makeGame(svc, root, id, files, system) {
    const game = path.join(root, id, 'www');
    await fsp.mkdir(path.join(game, 'data'), { recursive: true });
    await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify(system));
    for (const [rel, data] of Object.entries(files)) {
        await fsp.mkdir(path.dirname(path.join(game, rel)), { recursive: true });
        await fsp.writeFile(path.join(game, rel), data);
    }
    const index = await svc.runBuild(id, { done: 0, total: 0 });
    assert.ok(await svc.cached(id), `${id}: оглавление записано`);
    for (const rel of Object.keys(files)) assert.ok(svc.memo.get(id).files.has(rel), `${rel} в оглавлении`);
    return { game, index };
}

async function rig(t) {
    const { GalleryService } = require('./gallery.js');
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-client-'));
    // Фоновые миниатюры дописывают файлы и после ответа — каталог убираем с повторами
    t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.vision = { available: false, version: 'v', score: async () => 0.9 };
    const dense = { share: 1, cols: 1, box: [0, 0, 1, 1], visible: 1, tones: [120, 60] };
    svc.opaqueShare = async () => dense;
    svc.tonesOf = async () => dense.tones;
    // Прогрев (из state() и после сборки) здесь не нужен: у него свой тест ниже
    svc.prewarm = () => null;
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', () => {});

    const base = pngOf(320, 240, (x, y) => [x % 256, y % 256, (x * y) % 256, 255]);
    const fig = pngOf(100, 80, (x, y) => [200, x * 2, y * 3, x < 50 ? 255 : 90]);
    const sheet = pngOf(120, 40, (x) => [x < 40 ? 255 : 0, x >= 40 && x < 80 ? 255 : 0, x >= 80 ? 255 : 0, 255]);
    const { game, index } = await makeGame(svc, root, 'G', {
        'img/pictures/base.rpgmvp': rpgm(base), 'img/pictures/fig.png': fig, 'img/pictures/sheet.png': sheet,
    }, { encryptionKey: KEY, advanced: { screenWidth: 320, screenHeight: 240 } });

    // Склейки: h1 — основа и фигура в центре со сжатием и прозрачностью, h2 — врезка и кадр листа, h3 — в разрешении CG ×2 с полом
    // из карты; out — склейка не из оглавления (её пол тоже чужой)
    const [h1, h2, h3, out] = ['one', 'two', 'three', 'out'].map(hash);
    const FK = hash('floor-in'), FK2 = hash('floor-out');
    const L = (name, extra = {}) => ({ name, rel: `img/pictures/${name}`, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
    const scenes = {
        [h1]: [L('base.rpgmvp'), L('fig.png', { x: 160, y: 120, o: 1, zx: 150, zy: 50, op: 128 })],
        [h2]: [L('base.rpgmvp', { crop: [10, 10, 201, 151] }), L('sheet.png', { x: 20, y: 20, cell: { i: 1, n: 3, dir: 'h' } })],
        [h3]: [L('fig.png', { x: 5, y: 6 })],
        [out]: [L('fig.png')],
        '~hires': { [h3]: 2 },
        '~floors': { [h3]: { key: FK, map: { id: 1 } }, [out]: { key: FK2, map: { id: 1 } } },
    };
    const rels = [h1, h2, h3].map((h) => `@cg/${h}`);
    const media = path.join(root, '_media', 'G');
    await fsp.writeFile(svc.indexPath('G'), JSON.stringify({ ...index, albums: [...index.albums, { key: 'events/test', kind: 'cg', files: rels, w: 320, h: 240 }] }));
    await fsp.writeFile(svc.scenesPath('G'), JSON.stringify(scenes));
    svc.memo.delete('G');
    svc.sceneMemo = new Map();
    // Пол из карты: настоящей карты нет — рисование подменяем, файл кладём сами (имя — как у mapFloor.floorFile)
    await fsp.mkdir(path.join(media, 'maps'), { recursive: true });
    const floorPng = pngOf(640, 480, () => [10, 80, 10, 255]);
    for (const name of [`${FK}-2x.png`, `${FK2}.png`, `${hash('nobody')}.png`]) await fsp.writeFile(path.join(media, 'maps', name), floorPng);
    t.mock.method(mapFloor, 'openGame', async () => ({}));
    t.mock.method(mapFloor, 'renderFloor', async (g, spec, screen, dir, { scale = 1 } = {}) => ({ file: path.join(dir, `${FK}${scale > 1 ? `-${scale}x` : ''}.png`), key: FK, cached: true }));

    const app = express();
    app.use(express.json());
    app.use('/api/gallery', createGalleryFilesRouter({ gallery: svc, isGameId: (x) => /^[A-Za-z0-9_]+$/.test(x) }));
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    t.after(() => new Promise((r) => server.close(r)));
    const call = (method, url, { headers = {}, json } = {}) => new Promise((resolve, reject) => {
        const body = json === undefined ? undefined : JSON.stringify(json);
        const req = http.request({ host: '127.0.0.1', port: server.address().port, path: url, method, headers: { ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                const raw = Buffer.concat(chunks);
                let data = null;
                try { data = JSON.parse(raw.toString()); } catch { /* не JSON */ }
                resolve({ status: res.statusCode, headers: res.headers, raw, data });
            });
        });
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
    const q = (f) => encodeURIComponent(f);
    return { svc, root, game, media, index: await svc.cached('G'), base, fig, sheet, scenes, rels, h1, h2, h3, out, FK, FK2, call, q };
}

test('оглавление: crypt — ключ, которым сервер расшифровывает картинки (RPGM, ART с ключом и без), в оглавление не пишется', async (t) => {
    const r = await rig(t);
    const { mediaKey } = require('../utils/gameData.js');
    const state = await r.svc.state('G');
    assert.deepStrictEqual([state.state, state.crypt], ['ready', KEY]);
    assert.ok(!('crypt' in JSON.parse(await fsp.readFile(r.svc.indexPath('G'), 'utf8'))), 'не в gallery.json');
    // ART: ключ — MD5 от ключа игры (artKey); ключа в System.json нет — из самой картинки (pngKey). Браузер расшифрует /raw этим
    // ключом ровно в то, что отдаёт image()
    const pic = pngOf(64, 48, (x, y) => [x * 4, y * 5, 7, 255]);
    const own = 'secret-key-of-game';
    for (const [id, system, key] of [['A', { encryptionKey: own }, rpgCrypt.artKey(own)], ['B', {}, rpgCrypt.artKey('another')]]) {
        const { game } = await makeGame(r.svc, r.root, id, { 'img/pictures/art.rpgmvp': art(pic, key) }, system);
        const s = await r.svc.state(id);
        assert.strictEqual(s.crypt, await mediaKey(game), id);
        if (id === 'A') assert.strictEqual(s.crypt, key);
        const raw = await r.call('GET', `/api/gallery/${id}/raw?f=${r.q('img/pictures/art.rpgmvp')}`);
        assert.ok(rpgCrypt.decrypt(raw.raw, s.crypt).equals(pic), `${id}: расшифровка ключом из оглавления`);
        assert.ok((await r.svc.image(id, 'img/pictures/art.rpgmvp')).data.equals(pic));
    }
    // У RPGM — тот же, что в System.json, и /raw с ним даёт исходный PNG
    const raw = await r.call('GET', `/api/gallery/G/raw?f=${r.q('img/pictures/base.rpgmvp')}`);
    assert.ok(rpgCrypt.decrypt(raw.raw, state.crypt).equals(r.base));
    // /work — то же без оглавления: версия для устройства (wv), версия оглавления (v — вкладкам со старым фронтом) и ключ; несобранная
    // галерея — 404, и сборка отсюда не начинается. Новая игра без склеек: версия файлов — эта сборка, второй части нет
    const work = await r.call('GET', '/api/gallery/G/work');
    assert.deepStrictEqual([work.status, work.data, work.headers['cache-control']], [200, { v: String(r.index.builtAt), wv: String(r.index.builtAt), crypt: KEY }, 'no-store']);
    assert.strictEqual(state.wv, String(r.index.builtAt));
    let built = 0;
    r.svc.build = () => { built++; return { done: 0, total: 0 }; };
    assert.strictEqual((await r.call('GET', '/api/gallery/Nope/work')).status, 404);
    assert.strictEqual((await r.call('GET', '/api/gallery/..%2FG/work')).status, 404);
    assert.strictEqual(built, 0);
});

test('/raw: файл как на диске, только из оглавления и полы его кадров; год в кэше — только с текущей версией', async (t) => {
    const r = await rig(t);
    const url = (f, extra = '') => `/api/gallery/G/raw?f=${r.q(f)}${extra}`;
    const file = path.join(r.game, 'img/pictures/base.rpgmvp');
    const got = await r.call('GET', url('img/pictures/base.rpgmvp'));
    assert.strictEqual(got.status, 200);
    assert.ok(got.raw.equals(await fsp.readFile(file)), 'зашифрованный — как есть');
    assert.deepStrictEqual([got.headers['content-type'], got.headers['x-content-type-options'], got.headers['cache-control']], ['application/octet-stream', 'nosniff', 'private, max-age=86400']);
    assert.strictEqual(got.headers.etag, tagOf(await fsp.stat(file)), 'ETag по stat, как у sendFile');
    assert.strictEqual((await r.call('GET', url('img/pictures/base.rpgmvp'), { headers: { 'if-none-match': got.headers.etag } })).status, 304);
    const part = await r.call('GET', url('img/pictures/base.rpgmvp'), { headers: { range: 'bytes=0-15' } });
    assert.deepStrictEqual([part.status, part.raw.toString('latin1', 0, 5), part.raw.length], [206, 'RPGMV', 16]);
    // Год — только с версией нынешнего оглавления
    assert.strictEqual((await r.call('GET', url('img/pictures/base.rpgmvp', `&v=${r.index.builtAt}`))).headers['cache-control'], IMMUTABLE);
    assert.strictEqual((await r.call('GET', url('img/pictures/base.rpgmvp', `&v=${r.index.builtAt - 1}`))).headers['cache-control'], 'private, max-age=86400');
    assert.strictEqual((await r.call('GET', url('img/pictures/fig.png'))).raw.equals(r.fig), true);
    // Пол кадра оглавления (×2 — «-2x») — да; пол кадра не из оглавления, ничей, с папкой или «..» — нет
    const floor = await r.call('GET', url(`@floor/${r.FK}-2x.png`, `&v=${r.index.builtAt}`));
    assert.deepStrictEqual([floor.status, floor.headers['cache-control'], floor.raw.equals(await fsp.readFile(path.join(r.media, 'maps', `${r.FK}-2x.png`)))], [200, IMMUTABLE, true]);
    for (const f of ['img/pictures/none.png', 'data/System.json', '../../etc/passwd', '/etc/passwd', 'img/pictures/../../data/System.json', `${r.game}/img/pictures/fig.png`,
        `@cg/${r.h1}`, `@cg/${r.out}`, `@floor/${r.FK2}.png`, `@floor/${hash('nobody')}.png`, `@floor/../gallery.json`, `@floor/x/${r.FK}-2x.png`, `@floor/${r.FK}-2x.png/..`,
        `@floor/${r.FK}.png`, '@floor/', '']) {
        assert.strictEqual((await r.call('GET', url(f))).status, 404, f);
    }
    assert.strictEqual((await r.call('GET', '/api/gallery/G/raw')).status, 404, 'без f');
    assert.strictEqual((await r.call('GET', `/api/gallery/Nope/raw?f=${r.q('img/pictures/fig.png')}`)).status, 404, 'игры нет');
    assert.strictEqual((await r.call('GET', `/api/gallery/..%2FG/raw?f=${r.q('img/pictures/fig.png')}`)).status, 404);
});

test('/frames: рецепты — слои склейки сервера (framePlan → drawOf: ×2, пол, врезка, кадр листа), только кадры оглавления', async (t) => {
    const r = await rig(t);
    const asked = [...r.rels, `@cg/${r.out}`, 'img/pictures/fig.png', '@cg/zz', `@cg/${'0'.repeat(20)}`, '@cg/../x'];
    const res = await r.call('POST', '/api/gallery/G/frames', { json: { files: asked } });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(Object.keys(res.data.frames).sort(), [...new Set(asked)].sort(), 'ровно спрошенные, gallery-scenes.json целиком не уходит');
    for (const rel of asked.slice(3)) assert.strictEqual(res.data.frames[rel], null, rel);
    const FIELDS = ['rel', 'x', 'y', 'o', 'zx', 'zy', 'op', 'cell', 'crop'];
    for (const rel of r.rels) {
        const plan = await r.svc.framePlan('G', rel);
        const want = { w: plan.w, h: plan.h, screen: plan.screen, crop: plan.crop, layers: plan.draw.map((l) => Object.fromEntries(FIELDS.filter((k) => k in l).map((k) => [k, l[k]]))) };
        assert.deepStrictEqual(res.data.frames[rel], JSON.parse(JSON.stringify(want)), rel);
        assert.ok(res.data.frames[rel].layers.every((l) => Object.keys(l).every((k) => FIELDS.includes(k))), 'без name и прочего');
    }
    const [f1, f2, f3] = r.rels.map((rel) => res.data.frames[rel]);
    assert.deepStrictEqual([f1.w, f1.h, f1.crop, f1.layers.length, f1.layers[1]], [320, 240, null, 2, { rel: 'img/pictures/fig.png', x: 160, y: 120, o: 1, zx: 150, zy: 50, op: 128 }]);
    // Врезка: окно чётное и в пределах экрана; кадр листа — как в данных
    assert.deepStrictEqual([f2.w, f2.h, f2.crop, f2.layers[1].cell], [200, 150, [10, 10, 201, 151], { i: 1, n: 3, dir: 'h' }]);
    // ×2: экран, место и масштаб слоя вдвое; пол — первым слоем, файлом из floorDir
    assert.deepStrictEqual([f3.screen, f3.w, f3.h, f3.layers.length], [{ w: 640, h: 480 }, 640, 480, 2]);
    assert.deepStrictEqual(f3.layers[0], { rel: `@floor/${r.FK}-2x.png`, x: 0, y: 0, zx: 100, zy: 100, op: 255 });
    assert.deepStrictEqual([f3.layers[1].x, f3.layers[1].y, f3.layers[1].zx], [10, 12, 200]);
    // Пол из рецепта браузер берёт через /raw
    assert.strictEqual((await r.call('GET', `/api/gallery/G/raw?f=${r.q(f3.layers[0].rel)}`)).status, 200);
    // Плохие просьбы
    for (const body of [{}, { files: 'x' }, { files: [1] }, { files: ['x'.repeat(1001)] }, { files: Array.from({ length: FRAMES_MAX + 1 }, (_, i) => `@cg/${i}`) }]) {
        assert.strictEqual((await r.call('POST', '/api/gallery/G/frames', { json: body })).status, 400, JSON.stringify(body).slice(0, 40));
    }
    assert.strictEqual((await r.call('POST', '/api/gallery/Nope/frames', { json: { files: r.rels } })).data.frames[r.rels[0]], null, 'чужая игра — пусто');
    assert.strictEqual((await r.call('POST', '/api/gallery/..%2FG/frames', { json: { files: r.rels } })).status, 404);
});

test('/image: ETag по размеру и времени файла (и у склейки), без SHA-1 по телу; 304 по нему', async (t) => {
    const r = await rig(t);
    const file = path.join(r.game, 'img/pictures/base.rpgmvp');
    const url = (f) => `/api/gallery/G/image?f=${r.q(f)}`;
    const got = await r.call('GET', url('img/pictures/base.rpgmvp'), { headers: { accept: 'image/webp,*/*' } });
    assert.deepStrictEqual([got.status, got.headers['content-type'], got.raw.equals(r.base)], [200, 'image/png', true]);
    assert.strictEqual(got.headers.etag, tagOf(await fsp.stat(file)));
    assert.strictEqual((await r.call('GET', url('img/pictures/base.rpgmvp'), { headers: { 'if-none-match': got.headers.etag } })).status, 304);
    assert.strictEqual((await r.call('GET', url('img/pictures/none.png'))).status, 404);
    if (!hasFfmpeg) return t.skip('нет ffmpeg');
    const cg = await r.call('GET', url(r.rels[0]));
    assert.deepStrictEqual([cg.status, cg.headers['content-type']], [200, 'image/webp']);
    assert.strictEqual(cg.headers.etag, tagOf(await fsp.stat((await r.svc.framePlan('G', r.rels[0])).out)), 'ETag файла склейки');
    assert.strictEqual((await r.call('GET', url(r.rels[0]), { headers: { 'if-none-match': cg.headers.etag } })).status, 304);
});

test('thumb?ready=1: нет миниатюры — 204 сразу и фоном одна работа; потом — файл; год по &v= — только у файлов игры', async (t) => {
    if (!hasFfmpeg) return t.skip('нет ffmpeg');
    const r = await rig(t);
    const url = (f, extra = '') => `/api/gallery/G/thumb?f=${r.q(f)}${extra}`;
    const idle = () => !r.svc.thumbsInFlight?.size;
    let made = 0;
    const makeThumb = r.svc.makeThumb.bind(r.svc);
    r.svc.makeThumb = (...a) => { made++; return makeThumb(...a); };
    for (const rel of ['img/pictures/fig.png', r.rels[0]]) {
        made = 0;
        const [a, b] = await Promise.all([r.call('GET', url(rel, '&ready=1')), r.call('GET', url(rel, '&ready=1'))]);
        assert.deepStrictEqual([a.status, b.status, a.headers['cache-control'], a.raw.length], [204, 204, 'no-store', 0], rel);
        await until(idle, 30000, `миниатюра ${rel}`);
        assert.strictEqual(made, 1, `${rel}: два запроса — одна работа`);
        const ready = await r.call('GET', url(rel, `&ready=1&v=${r.index.builtAt}`));
        assert.deepStrictEqual([ready.status, ready.raw.toString('latin1', 8, 12)], [200, 'WEBP'], rel);
        // Миниатюру склейки сервер переделывает и без пересборки (отзыв ответов помощника) — у неё обычный срок
        assert.strictEqual(ready.headers['cache-control'], rel.startsWith('@cg/') ? 'private, max-age=604800' : IMMUTABLE, rel);
        assert.strictEqual((await r.call('GET', url(rel, '&ready=1'))).headers['cache-control'], 'private, max-age=604800');
    }
    assert.strictEqual((await r.call('GET', url('img/pictures/none.png', '&ready=1'))).status, 404);
    assert.strictEqual((await r.call('GET', url(`@cg/${r.out}`, '&ready=1'))).status, 404, 'склейка не из оглавления');
    // Без ready — как раньше: ждём ffmpeg и отдаём файл
    const cold = await r.call('GET', url('img/pictures/sheet.png'));
    assert.deepStrictEqual([cold.status, cold.headers['cache-control'], cold.raw.toString('latin1', 8, 12)], [200, 'private, max-age=604800', 'WEBP']);
    await until(idle, 30000, 'фон затих');
});

test('прогрев: только миниатюры обложек — ни начал анимаций, ни лёгких копий; раз за запуск', async (t) => {
    const { GalleryService } = require('./gallery.js');
    const svc = new GalleryService();
    const calls = { thumb: [], image: [], view: [], ahead: [] };
    svc.thumb = async (id, rel) => { calls.thumb.push(rel); return null; };
    svc.image = async (id, rel) => { calls.image.push(rel); return null; };
    svc.view = async (id, rel) => { calls.view.push(rel); return null; };
    svc.composeAhead = async (id, rels, type) => { calls.ahead.push(type); return rels; };
    const frames = Array.from({ length: 30 }, (_, i) => `@cg/${hash(`f${i}`)}`);
    const index = { albums: [
        { key: 'cg1', kind: 'cg', files: ['img/pictures/cg1.png', 'img/pictures/cg2.png'] },
        { key: 'anim', kind: 'cg', anim: true, files: frames },
        { key: 'stand', kind: 'portrait', files: ['img/pictures/stand.png'] },
    ] };
    await svc.prewarm('P', index, { first: true });
    assert.deepStrictEqual(calls, { thumb: ['img/pictures/cg1.png', frames[0], 'img/pictures/stand.png'], image: [], view: [], ahead: ['thumb'] });
    assert.strictEqual(svc.prewarm('P', index), null, 'второй раз за запуск — ничего');
});

// --- Кэш устройства переживает пересборку: версия «<файлы>~<склейки>» вместо builtAt ---

test('пересборка без смены файлов — версия файлов прежняя, /raw и миниатюра по ней — на год; файл сменили или forget — новая', async (t) => {
    const r = await rig(t);
    const k1 = await r.svc.workKeys('G');
    await sleep(5);
    await r.svc.runBuild('G', JOB());
    const k2 = await r.svc.workKeys('G');
    assert.notStrictEqual(k2.v, k1.v, 'builtAt новый');
    assert.strictEqual(filesPart(k2), filesPart(k1), 'версия файлов та же');
    assert.strictEqual((await r.svc.state('G')).wv, k2.wv, 'state — та же версия, что /work');
    const raw = (v) => r.call('GET', `/api/gallery/G/raw?f=${r.q('img/pictures/fig.png')}&v=${encodeURIComponent(v)}`);
    assert.strictEqual((await raw(filesPart(k2))).headers['cache-control'], IMMUTABLE);
    assert.strictEqual((await raw(k2.v)).headers['cache-control'], IMMUTABLE, 'адрес вкладки со старым фронтом (builtAt)');
    assert.strictEqual((await raw('1')).headers['cache-control'], 'private, max-age=86400');
    // Готовая миниатюра файла: thumb?ready=1 отдаёт то, что лежит, ffmpeg не нужен
    const thumb = r.svc.thumbPath('G', 'img/pictures/fig.png');
    await fsp.mkdir(path.dirname(thumb), { recursive: true });
    await fsp.writeFile(thumb, Buffer.from('RIFF\x04\0\0\0WEBP', 'latin1'));
    const ready = (v) => r.call('GET', `/api/gallery/G/thumb?f=${r.q('img/pictures/fig.png')}&ready=1&v=${encodeURIComponent(v)}`);
    assert.strictEqual((await ready(k2.wv)).headers['cache-control'], IMMUTABLE);
    assert.strictEqual((await ready(`${filesPart(k2)}~0123456789ab`)).headers['cache-control'], 'private, max-age=604800', 'другие склейки — не на год');
    // Файл заменили без forget (руками): отпечаток другой — версия файлов новая, прежний адрес — уже не на год
    await fsp.writeFile(path.join(r.game, 'img/pictures/fig.png'), pngOf(100, 81, () => [1, 2, 3, 255]));
    await sleep(5);
    await r.svc.runBuild('G', JOB());
    const k3 = await r.svc.workKeys('G');
    assert.notStrictEqual(filesPart(k3), filesPart(k2));
    assert.strictEqual((await raw(filesPart(k2))).headers['cache-control'], 'private, max-age=86400');
    // Игру обновили (forget): пометка стёрта — версия новая, хоть файлы те же
    await r.svc.forget('G');
    assert.strictEqual(await fsp.access(r.svc.filesPath('G')).then(() => true, () => false), false, 'forget стёр пометку');
    await sleep(5);
    await r.svc.runBuild('G', JOB());
    const k4 = await r.svc.workKeys('G');
    assert.notStrictEqual(filesPart(k4), filesPart(k3));
    assert.strictEqual(filesPart(k4), k4.v, 'после forget версия файлов — эта сборка');
});

test('оглавление до версий файлов (без filesAt и пометки) — версия устройства = builtAt; первая пересборка оставляет её файлам', async (t) => {
    const r = await rig(t);
    // Прежняя сборка — после того, как легли файлы игры (иначе по ctime они «новее» неё)
    await sleep(5);
    const OLD = Date.now();
    const old = JSON.parse(await fsp.readFile(r.svc.indexPath('G'), 'utf8'));
    delete old.filesAt;
    delete old.scenesPrint;
    await fsp.writeFile(r.svc.indexPath('G'), JSON.stringify({ ...old, builtAt: OLD }));
    await fsp.rm(r.svc.filesPath('G'), { force: true });
    r.svc.memo.delete('G');
    r.svc.builtMemo.delete('G');
    const k0 = await r.svc.workKeys('G');
    assert.deepStrictEqual([k0.v, k0.wv], [String(OLD), String(OLD)], 'ключи браузера — прежние');
    assert.deepStrictEqual(await r.svc.builtAtOf('G'), { builtAt: OLD }, 'ответ builtAtOf прежнего вида');
    // Новая сборка — в другую миллисекунду: на быстрой машине (CI GitHub) всё выше укладывается в одну, и builtAt совпадал с OLD
    await sleep(5);
    await r.svc.runBuild('G', JOB());
    const k1 = await r.svc.workKeys('G');
    assert.notStrictEqual(k1.v, String(OLD));
    assert.strictEqual(filesPart(k1), String(OLD), 'файлам — прежний builtAt: хранилище браузера не стирается');
    assert.strictEqual(JSON.parse(await fsp.readFile(r.svc.filesPath('G'), 'utf8')).at, OLD, 'пометка записана');
    // filesAt — в начале файла, сразу за builtAt: builtAtOf видит его без разбора оглавления
    assert.ok((await fsp.readFile(r.svc.indexPath('G'), 'utf8')).startsWith(`{"v":${old.v},"builtAt":${k1.v},"filesAt":${OLD},`));
    assert.deepStrictEqual(await r.svc.builtAtOf('G'), { builtAt: Number(k1.v), filesAt: OLD });
    await sleep(5);
    await r.svc.runBuild('G', JOB());
    assert.strictEqual(filesPart(await r.svc.workKeys('G')), String(OLD), 'вторая пересборка — по пометке');
    // Пометка пропала (не записалась), а оглавление с filesAt есть — версия из него
    await fsp.rm(r.svc.filesPath('G'));
    await sleep(5);
    await r.svc.runBuild('G', JOB());
    assert.strictEqual(filesPart(await r.svc.workKeys('G')), String(OLD));
});

test('оглавление до версий файлов, файл заменили после той сборки руками (те же размер и время, без forget) — версия файлов новая', async (t) => {
    const r = await rig(t);
    await sleep(5);
    const OLD = Date.now();
    const old = JSON.parse(await fsp.readFile(r.svc.indexPath('G'), 'utf8'));
    delete old.filesAt;
    delete old.scenesPrint;
    await fsp.writeFile(r.svc.indexPath('G'), JSON.stringify({ ...old, builtAt: OLD }));
    await fsp.rm(r.svc.filesPath('G'), { force: true });
    r.svc.memo.delete('G');
    r.svc.builtMemo.delete('G');
    // Как cp -p или распаковка поверх: размер и mtime прежние — отпечаток сравнить не с чем, а ctime выдаёт замену
    await sleep(5);
    const file = path.join(r.game, 'img/pictures/fig.png');
    const st = await fsp.stat(file);
    await fsp.writeFile(file, await fsp.readFile(file));
    await fsp.utimes(file, st.atimeMs / 1000, st.mtimeMs / 1000);
    assert.strictEqual(Math.floor((await fsp.stat(file)).mtimeMs), Math.floor(st.mtimeMs), 'mtime в отпечатке тот же');
    await r.svc.runBuild('G', JOB());
    const k1 = await r.svc.workKeys('G');
    assert.notStrictEqual(filesPart(k1), String(OLD), 'прежняя версия файлов оставила бы у браузера старый файл на год');
    assert.strictEqual(filesPart(k1), k1.v, 'версия файлов — эта сборка');
});

test('враги и лица — в версии файлов: заменили картинку руками — версия новая; а появились они в галерее — браузер ничего не качает заново', async (t) => {
    const r = await rig(t);
    const queen = (n) => fsp.writeFile(path.join(r.game, 'img/enemies/Queen.png'), pngOf(320, 400, (x, y) => [(x * y) % 256, (x + n) % 256, y % 256, 255]));
    await fsp.mkdir(path.join(r.game, 'img/enemies'));
    await queen(1);
    const k1 = await r.svc.workKeys('G');
    // Пометка прежнего кода: врагов он не показывал и в отпечаток не клал
    const { at, print } = JSON.parse(await fsp.readFile(r.svc.filesPath('G'), 'utf8'));
    await fsp.writeFile(r.svc.filesPath('G'), JSON.stringify({ at, print }));
    for (const pass of ['первая сборка с врагами', 'вторая']) {
        await sleep(5);
        await r.svc.runBuild('G', JOB());
        assert.strictEqual(filesPart(await r.svc.workKeys('G')), filesPart(k1), pass);
        assert.strictEqual(await r.svc.knows('G', 'img/enemies/Queen.png'), true);
    }
    await queen(2);
    await sleep(5);
    await r.svc.runBuild('G', JOB());
    const k2 = await r.svc.workKeys('G');
    assert.strictEqual(filesPart(k2), k2.v, 'по прежнему адресу браузер показывал бы старую картинку до года');
});

test('правка событий меняет только версию склеек — файлы игры (data/ не в отпечатке) остаются', async (t) => {
    const r = await rig(t);
    const game = path.join(r.root, 'S', 'www');
    await fsp.mkdir(path.join(game, 'data'), { recursive: true });
    await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
    await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 320, screenHeight: 240 } }));
    await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
    await fsp.writeFile(path.join(game, 'img', 'pictures', 'base.png'), pngOf(320, 240, (x, y) => [x % 256, y % 256, 90, 255]));
    await fsp.writeFile(path.join(game, 'img', 'pictures', 'fig.png'), pngOf(100, 80, (x) => [200, x * 2, 40, 255]));
    const c = (code, parameters = []) => ({ code, indent: 0, parameters });
    const events = (x) => JSON.stringify([null, { id: 1, name: 'Scene', list: [
        c(231, [1, 'base', 0, 0, 0, 0, 100, 100, 255, 0]), c(231, [2, 'fig', 0, 0, x, 60, 100, 100, 255, 0]), c(101, ['', 0, 0, 2]), c(401, ['…']), c(0),
    ] }]);
    await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), events(40));
    await r.svc.runBuild('S', JOB());
    const cgs = (await r.svc.cached('S')).albums.flatMap((a) => a.files).filter((f) => f.startsWith('@cg/'));
    assert.ok(cgs.length, 'сборка склеила кадр');
    const a = await r.svc.workKeys('S');
    assert.match(a.wv, /^\d+~[0-9a-f]{12}$/);
    await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), events(80));
    await sleep(5);
    await r.svc.runBuild('S', JOB());
    const b = await r.svc.workKeys('S');
    assert.notStrictEqual(b.v, a.v);
    assert.strictEqual(filesPart(b), filesPart(a), 'файлы те же');
    assert.notStrictEqual(drawPart(b), drawPart(a), 'склейки другие');
    // Сборка без изменений — и склейки те же
    await sleep(5);
    await r.svc.runBuild('S', JOB());
    assert.strictEqual((await r.svc.workKeys('S')).wv, b.wv);
});

test('пол из карты не нарисовался — рецепт с partial: true (браузер его не сохранит); нарисовался — без пометки', async (t) => {
    const r = await rig(t);
    const [cg1, cg3] = [`@cg/${r.h1}`, `@cg/${r.h3}`];
    const ok = await r.svc.recipes('G', [cg1, cg3]);
    assert.ok(ok[cg3] && !('partial' in ok[cg3]) && ok[cg3].layers[0].rel.startsWith('@floor/'));
    assert.ok(!('partial' in ok[cg1]));
    mapFloor.renderFloor.mock.mockImplementation(async () => { throw new Error('лист карты битый'); });
    const bad = await r.svc.recipes('G', [cg1, cg3]);
    assert.strictEqual(bad[cg3].partial, true);
    assert.ok(bad[cg3].layers.every((l) => !l.rel.startsWith('@floor/')), 'кадр без пола');
    assert.ok(!('partial' in bad[cg1]), 'кадр без пола из карты — как был');
});
