const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { GalleryService } = require('./gallery.js');
const { ByteLru } = require('../utils/byteLru.js');

// Память оглавлений по весу (GALLERY_MEMO_MB), а не «20 игр»
const V = Number(fs.readFileSync(path.join(__dirname, 'gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
const tmp = async (t, prefix) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    return root;
};
const write = async (svc, id) => {
    await fsp.mkdir(path.dirname(svc.indexPath(id)), { recursive: true });
    // Тексты одной длины: вес записи один и тот же
    const files = ['img/cg/one.png'];
    await fsp.writeFile(svc.indexPath(id), JSON.stringify({ v: V, builtAt: 5, screen: { w: 816, h: 624 }, counts: { cg: 1 }, albums: [{ key: 'img/cg/one', kind: 'cg', w: 816, h: 624, files }] }));
};

test('бюджет на два оглавления — чтение A, B, A, C вытесняет B, а не A', async (t) => {
    const root = await tmp(t, 'memo-m1-');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: root });
    for (const id of ['A', 'B', 'C']) await write(svc, id);
    const one = (await fsp.stat(svc.indexPath('A'))).size;
    svc.memo = new ByteLru(Math.floor(one * 2.5));
    for (const id of ['A', 'B', 'A', 'C']) assert.ok(await svc.cached(id));
    assert.deepStrictEqual([...svc.memo.keys()].sort(), ['A', 'C']);
    assert.ok(svc.memo.total <= svc.memo.budget);
});

test('30 игр — второй обход cached() не читает ни одного gallery.json', async (t) => {
    const root = await tmp(t, 'memo-m2-');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: root });
    const ids = Array.from({ length: 30 }, (_, i) => `G${i}`);
    for (const id of ids) await write(svc, id);
    for (const id of ids) await svc.cached(id);
    const reads = [];
    const real = fsp.readFile;
    t.mock.method(fsp, 'readFile', (file, ...rest) => { reads.push(String(file)); return real.call(fsp, file, ...rest); });
    for (const id of ids) assert.ok(await svc.cached(id));
    assert.deepStrictEqual(reads.filter((f) => /gallery\.json$/.test(f)), []);
});

test('ByteLru: delete и clear ведут учёт веса; самая свежая запись остаётся, даже если больше бюджета', () => {
    const m = new ByteLru(100);
    m.set('a', { bytes: 60 });
    m.set('b', { bytes: 60 });
    assert.deepStrictEqual([...m.keys()], ['b']);
    m.set('huge', { bytes: 500 });
    assert.deepStrictEqual([...m.keys()], ['huge']);
    m.delete('huge');
    assert.strictEqual(m.total, 0);
    m.set('x', { bytes: 10 });
    m.set('x', { bytes: 30 });
    assert.strictEqual(m.total, 30);
    m.clear();
    assert.strictEqual(m.total, 0);
    assert.strictEqual(m.size, 0);
});

// --- 2e: миниатюры склеек по карте gallery-thumbs.json, без разбора gallery-scenes.json ---------------------------------------

const hash = (x) => crypto.createHash('sha1').update(x).digest('hex').slice(0, 20);
const L = (name, extra = {}) => ({ name, rel: `img/pictures/${name}`, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
// Игра со склейками, как в galleryClient.test.js: h1 — основа и фигура, h2 — врезка и кадр листа, h3 — в разрешении CG ×2 с полом
// из карты; out — склейка не из оглавления (её пол тоже)
async function sceneGame(t) {
    const root = await tmp(t, 'memo-thumbs-');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: path.join(root, 'games'), mediaDir: path.join(root, '_media') });
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', () => {});
    await fsp.mkdir(path.join(root, 'games', 'G', 'img', 'pictures'), { recursive: true });
    const [h1, h2, h3, out] = ['one', 'two', 'three', 'out'].map(hash);
    const scenes = {
        [h1]: [L('base.rpgmvp'), L('fig.png', { x: 160, y: 120, o: 1, zx: 150, zy: 50, op: 128 })],
        [h2]: [L('base.rpgmvp', { crop: [10, 10, 201, 151] }), L('sheet.png', { x: 20, y: 20, cell: { i: 1, n: 3, dir: 'h' } })],
        [h3]: [L('fig.png', { x: 5, y: 6 })],
        [out]: [L('fig.png')],
        '~hires': { [h3]: 2 },
        '~floors': { [h3]: { key: hash('floor-in'), map: { id: 1 } }, [out]: { key: hash('floor-out'), map: { id: 1 } } },
    };
    const rels = [h1, h2, h3].map((h) => `@cg/${h}`);
    await fsp.mkdir(path.dirname(svc.indexPath('G')), { recursive: true });
    await fsp.writeFile(svc.indexPath('G'), JSON.stringify({ v: V, builtAt: 5, screen: { w: 320, h: 240 }, counts: { cg: 3 }, albums: [{ key: 'events/test', kind: 'cg', w: 320, h: 240, files: rels }] }));
    await fsp.writeFile(svc.scenesPath('G'), JSON.stringify(scenes));
    return { svc, scenes, rels, h1, h2, h3, out };
}
// Отметка карты — «<знак формулы имён>:<размер>:<mtime>» файла склеек
const stampOf = async (file) => { const st = await fsp.stat(file); return `:${st.size}:${st.mtimeMs}`; };

test('имя миниатюры склейки по карте — то же, что по слоям (с полом, без, после сбоя пола); потом склейки не читаются', async (t) => {
    const g = await sceneGame(t);
    const { svc, scenes } = g;
    const same = async (what) => {
        for (const h of [g.h1, g.h2, g.h3, g.out, hash('nobody')]) {
            for (const real of [true, false]) {
                assert.strictEqual(await svc.cgThumb('G', `@cg/${h}`, null, real), await svc.cgThumb('G', `@cg/${h}`, scenes, real), `${what}: ${h}, real=${real}`);
            }
        }
    };
    await same('пол на месте');
    // Пол h3 в прошлый раз не нарисовался: обычный путь — без пола, настоящий (real) — с полом
    svc.floorMissed.add(`G\n${g.h3}`);
    await same('пол не нарисовался');
    assert.notStrictEqual(await svc.cgThumb('G', `@cg/${g.h3}`, null, true), await svc.cgThumb('G', `@cg/${g.h3}`));
    svc.floorMissed.clear();
    // Карта лежит рядом, с отметкой файла склеек
    const map = JSON.parse(await fsp.readFile(svc.thumbsPath('G'), 'utf8'));
    assert.match(map.s, /^[0-9a-f]{8}:/);
    assert.ok(map.s.endsWith(await stampOf(svc.scenesPath('G'))), map.s);
    assert.deepStrictEqual(Object.keys(map.t).sort(), [g.h1, g.h2, g.h3, g.out].sort());
    // Перезапуск: памяти нет, склейки читать нельзя — готовая миниатюра всё равно находится
    const thumb = await svc.cgThumb('G', g.rels[0], scenes, true);
    await fsp.mkdir(path.dirname(thumb), { recursive: true });
    await fsp.writeFile(thumb, Buffer.from('RIFF\x04\0\0\0WEBP', 'latin1'));
    svc.memo.clear();
    svc.sceneMemo?.clear();
    svc.thumbMemo.clear();
    svc.scenesOf = () => assert.fail('склейки не читаем');
    const opened = [];
    for (const m of ['readFile', 'open']) {
        const real = fsp[m];
        t.mock.method(fsp, m, (file, ...rest) => { opened.push(String(file)); return real.call(fsp, file, ...rest); });
    }
    assert.strictEqual(await svc.readyThumb('G', g.rels[0]), thumb);
    assert.strictEqual(await svc.hasThumb('G', g.rels[0]), true);
    assert.deepStrictEqual(opened.filter((f) => f === svc.scenesPath('G')), [], 'gallery-scenes.json не открывали');
});

test('gallery-scenes.json переписан — карта строится заново, имя другое; устаревший файл карты тоже не берётся; forget() её стирает', async (t) => {
    const g = await sceneGame(t);
    const { svc } = g;
    const rel = `@cg/${g.h1}`;
    const before = await svc.cgThumb('G', rel);
    const oldMap = await fsp.readFile(svc.thumbsPath('G'), 'utf8');
    // Другой слой у h1 (и другой размер файла: отметка меняется, даже если mtime совпал бы)
    const scenes = { ...g.scenes, [g.h1]: [L('base.rpgmvp'), L('fig.png', { x: 12345 })] };
    await fsp.writeFile(svc.scenesPath('G'), JSON.stringify(scenes));
    const after = await svc.cgThumb('G', rel);
    assert.notStrictEqual(after, before);
    assert.strictEqual(after, await svc.cgThumb('G', rel, scenes));
    assert.ok(JSON.parse(await fsp.readFile(svc.thumbsPath('G'), 'utf8')).s.endsWith(await stampOf(svc.scenesPath('G'))), 'на диске — новая карта');
    // Склейки переписал код без карт (откат), карта на диске осталась прежней: после перезапуска её отметка не подходит
    await fsp.writeFile(svc.thumbsPath('G'), oldMap);
    svc.thumbMemo.clear();
    assert.strictEqual(await svc.cgThumb('G', rel), after);
    // Формулу имён поменяли (другой знак в отметке), склейки те же: карта с прежним знаком не берётся, хоть размер и время совпали
    const map = JSON.parse(await fsp.readFile(svc.thumbsPath('G'), 'utf8'));
    await fsp.writeFile(svc.thumbsPath('G'), JSON.stringify({ s: map.s.replace(/^[0-9a-f]{8}:/, '00000000:'), t: { ...map.t, [g.h1]: 'f'.repeat(20) } }));
    svc.thumbMemo.clear();
    assert.strictEqual(await svc.cgThumb('G', rel), after);
    await svc.forget('G');
    await assert.rejects(fsp.access(svc.thumbsPath('G')));
});
