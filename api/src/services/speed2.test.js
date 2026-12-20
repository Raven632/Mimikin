const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { GalleryService } = require('./gallery.js');
const { runList } = require('./galleryScenes.js');

// Пачка «Скорость 2» (11.12.2026): отметка сборки по началу файла (2a), обход общих событий без повторов (2b)
const V = Number(fs.readFileSync(path.join(__dirname, 'gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
const tmp = async (t, prefix) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    return root;
};

test('2a: builtAtOf читает только начало gallery.json на 2 МБ; файл без отметки в начале разбирается целиком, ответ тот же', async (t) => {
    const root = await tmp(t, 'speed2-a-');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: root });
    await fsp.mkdir(path.join(root, 'BIG'), { recursive: true });
    await fsp.mkdir(path.join(root, 'ODD'), { recursive: true });
    const filler = Array.from({ length: 60000 }, (_, i) => ({ key: `album-${i}`, kind: 'cg', w: 816, h: 624, files: [`img/cg/${i}.png`] }));
    // Так записывает оглавление runBuild: v, builtAt — первые поля
    await fsp.writeFile(svc.indexPath('BIG'), JSON.stringify({ v: V, builtAt: 12345, albums: filler }));
    assert.ok((await fsp.stat(svc.indexPath('BIG'))).size > 2 * 2 ** 20, 'файл больше 2 МБ');
    // Прежний вид: отметка не в начале — быстрый путь не совпадёт
    await fsp.writeFile(svc.indexPath('ODD'), JSON.stringify({ albums: [], builtAt: 777, v: V }));
    let whole = 0;
    let bytes = 0;
    const realRead = fsp.readFile;
    t.mock.method(fsp, 'readFile', (file, ...rest) => { if (/gallery\.json$/.test(String(file))) whole++; return realRead.call(fsp, file, ...rest); });
    const realOpen = fsp.open;
    t.mock.method(fsp, 'open', async (...a) => {
        const fh = await realOpen.apply(fsp, a);
        const read = fh.read.bind(fh);
        fh.read = async (...r) => { const x = await read(...r); bytes += x.bytesRead; return x; };
        return fh;
    });
    assert.deepStrictEqual(await svc.builtAtOf('BIG'), { builtAt: 12345 });
    assert.strictEqual(whole, 0, 'readFile не зовётся');
    assert.ok(bytes > 0 && bytes <= 4096, `прочитано ${bytes} байт`);
    // Файл без отметки в начале — полный разбор, ответ тот же
    assert.deepStrictEqual(await svc.builtAtOf('ODD'), { builtAt: 777 });
    assert.strictEqual(whole, 1);
});

// Страница зовёт цепочку общих событий; на глубине MAX_DEPTH событие уже не открывают, а его «лестница» из 20 общих событий, каждое из
// которых зовёт следующее дважды и пишет переменную, прежний ceWrites обходил по 2^20 путей и падал RangeError — сцена выпадала
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
const ladder = () => {
    const ces = [null, { list: [c(117, [2]), c(0)] }, { list: [c(117, [3]), c(0)] }, { list: [c(117, [4]), c(0)] }];
    for (let k = 0; k < 20; k++) ces[4 + k] = { list: [c(122, [10 + k, 10 + k, 0, 0, 1]), ...(k < 19 ? [c(117, [5 + k]), c(117, [5 + k])] : []), c(0)] };
    return ces;
};
const frames = (r) => r.frames.filter((f) => f.msg).map((f) => f.pics.map((p) => p.name).join('+'));

test('2b: лестница общих событий за границей глубины — быстро, без RangeError, и сцена после неё на месте', () => {
    const list = [show(1, 'cg/base'), c(122, [10, 10, 0, 0, 1]), c(117, [1]), show(2, 'cg/after'), c(101, ['', 0, 0, 2]), c(401, ['…']), c(0)];
    const t0 = Date.now();
    const r = runList(list, ladder());
    assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} мс`);
    assert.deepStrictEqual(frames(r), ['cg/base+cg/after']);
});

test('2b: событие, которое не разобрали из-за переполнения (RangeError), попадает в журнал, а не пропадает молча', async (t) => {
    const { analyze } = require('./galleryScenes.js');
    const lines = [];
    t.mock.method(console, 'warn', (...a) => lines.push(a.join(' ')));
    // Условие-скрипт со скобками на сто тысяч уровней: разбор выражения упирается в стек — настоящий RangeError, как у Hollowmere
    const deep = '('.repeat(100000) + '1' + ')'.repeat(100000);
    const bad = { id: 'm1e1p0', name: 'Событие', where: '', list: [show(1, 'cg/a'), c(111, [12, deep]), c(0, [], 1), c(412), c(101, ['', 0, 0, 2]), c(401, ['…']), c(0)] };
    analyze([bad], [], () => 'cg');
    assert.ok(lines.some((l) => /не разобрано/.test(l) && /call stack/i.test(l)), JSON.stringify(lines));
});

// --- 2c: разрез сборки на вычисление и запись ---------------------------------------------------------------------------------

const showAt = (n, name, x = 0, y = 0) => c(231, [n, name, 0, 0, x, y, 100, 100, 255, 0]);
const say = (text) => [c(101, ['', 0, 0, 2]), c(401, [text])];
let uniq = 0;
const png = (w, h) => {
    const b = Buffer.alloc(Math.max(64, Math.round(w * h * 0.3)));
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
    b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = 6;
    b.writeUInt32BE(++uniq, b.length - 4);
    return b;
};
// Маленькая игра G: слой-основа и два слоя поверх, события склеивают их в кадры (gallery-scenes.json)
async function smallGame(t, extra = []) {
    const root = await tmp(t, 'speed2-c-');
    const game = path.join(root, 'G');
    for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
    for (const n of ['bg', 'fa', 'fb', ...extra]) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(816, 624));
    const page = (list) => ({ conditions: {}, image: { characterName: '', characterIndex: 0, direction: 2, pattern: 0, tileId: 0 }, list: [...list, c(0)], trigger: 0, moveType: 0 });
    const ev = (id, list) => ({ id, name: `E${id}`, x: id, y: 0, pages: [page(list)] });
    const events = [null, ev(1, [showAt(1, 'bg'), showAt(2, 'fa', 100, 100), ...lines('one', 4), showAt(3, 'fb', 300, 100), ...lines('two', 4)]), ev(2, [showAt(1, 'bg'), showAt(2, 'fb', 50, 50), ...lines('three', 4), showAt(3, 'fa', 400, 200), ...lines('four', 4)])];
    await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify({ width: 10, height: 10, tilesetId: 1, data: [], events }));
    await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Room', order: 1, parentId: 0 }]));
    await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null]));
    await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ gameTitle: 'G', screenWidth: 816, screenHeight: 624 }));
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.thumb = async (id, rel) => rel;
    svc.vision = { available: false, version: 'v', score: async () => 0.9 };
    const dense = { share: 1, cols: 1, box: [0, 0, 1, 1], visible: 1, tones: [120, 60] };
    svc.opaqueShare = async () => dense;
    svc.tonesOf = async () => dense.tones;
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', () => {});
    return { root, svc };
}
const lines = (tag, n) => Array.from({ length: n }, (_, i) => say(`${tag} ${i + 1}`)).flat();
const names = async (dir) => (await fsp.readdir(dir).catch(() => [])).sort();

test('T7: склейки и полы меняются вместе с оглавлением, а не в середине сборки', async (t) => {
    const { root, svc } = await smallGame(t);
    const media = path.join(root, '_media', 'G');
    await fsp.mkdir(path.join(media, 'maps'), { recursive: true });
    const oldFloor = `${'a'.repeat(20)}.png`;
    await fsp.writeFile(path.join(media, 'maps', oldFloor), 'x');
    await fsp.writeFile(svc.scenesPath('G'), JSON.stringify({ old: [] }));
    await fsp.writeFile(svc.indexPath('G'), JSON.stringify({ v: V - 1, builtAt: 1, albums: [] }));
    // commitIndex стоит: ждём, пока вычисление закончилось, и смотрим диск
    const commit = svc.commitIndex.bind(svc);
    let seen = null;
    svc.commitIndex = async (id, gen, b) => {
        assert.equal(b.scenes, 'new', JSON.stringify(b.index.albums.map((a) => [a.key, a.kind, a.files])));
        seen = { scenes: JSON.parse(await fsp.readFile(svc.scenesPath(id), 'utf8')), floor: await names(path.join(media, 'maps')), next: await fsp.stat(svc.scenesNext(id, b.tag)).then(() => true, () => false), thumbsNext: await fsp.stat(svc.thumbsNext(id, b.tag)).then(() => true, () => false) };
        await new Promise((r) => setTimeout(r, 30));
        return commit(id, gen, b);
    };
    const index = await svc.runBuild('G', { done: 0, total: 0 });
    assert.ok(index && index.albums.length);
    assert.deepEqual(seen.scenes, { old: [] }, 'до записи оглавления на диске прежние склейки');
    assert.deepEqual(seen.floor, [oldFloor], 'и прежние полы');
    assert.ok(seen.next, 'новые склейки лежат рядом');
    const now = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8'));
    assert.ok(!('old' in now) && Object.keys(now).length, 'после — новые');
    // Карта миниатюр (2e) встала вместе со склейками и подходит к ним: первый вопрос миниатюры её не перестраивает
    assert.ok(seen.thumbsNext, 'карта лежала рядом, как и склейки');
    const st = await fsp.stat(svc.scenesPath('G'));
    const map = JSON.parse(await fsp.readFile(svc.thumbsPath('G'), 'utf8'));
    assert.ok(map.s.endsWith(`:${st.size}:${st.mtimeMs}`), map.s);
    assert.deepEqual(Object.keys(map.t).sort(), Object.keys(now).filter((k) => !k.startsWith('~')).sort());
    // Имена сборка считала по склейкам в памяти — они те же, что по записанному файлу
    for (const h of Object.keys(map.t)) assert.equal(await svc.cgThumb('G', `@cg/${h}`), await svc.cgThumb('G', `@cg/${h}`, now));
    assert.deepEqual(await names(path.join(media, 'maps')), [], 'пол, на который никто не ссылается, убран после записи');
    assert.ok(!(await names(media)).some((n) => n.endsWith('.next') || n.endsWith('.tmp')), `временных файлов не осталось: ${await names(media)}`);
});

test('2e: миниатюра, спрошенная между rename склеек и rename карты (commitIndex), — по новым склейкам; карта сборки потом подходит', async (t) => {
    const { svc } = await smallGame(t);
    // Прежние склейки и их карта — на диске и в памяти: в окне по ней ответ был бы «склейки нет» и имя без слоёв
    const OLD = '0'.repeat(20);
    await fsp.mkdir(path.dirname(svc.scenesPath('G')), { recursive: true });
    await fsp.writeFile(svc.scenesPath('G'), JSON.stringify({ [OLD]: [] }));
    await svc.cgThumb('G', `@cg/${OLD}`);
    assert.ok(svc.thumbMemo.has('G'));
    const rename = fsp.rename;
    const inWindow = [];
    t.mock.method(fsp, 'rename', async (from, to) => {
        if (to === svc.thumbsPath('G') && String(from).endsWith('.next')) {
            const now = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8'));
            for (const h of Object.keys(now).filter((k) => !k.startsWith('~'))) inWindow.push([h, await svc.cgThumb('G', `@cg/${h}`), await svc.cgThumb('G', `@cg/${h}`, now)]);
        }
        return rename.call(fsp, from, to);
    });
    assert.ok(await svc.runBuild('G', { done: 0, total: 0 }));
    assert.ok(inWindow.length && !inWindow.some(([h]) => h === OLD), 'в окне на месте уже новые склейки');
    for (const [h, byMap, byLayers] of inWindow) assert.equal(byMap, byLayers, h);
    // После записи: карта от сборки, с отметкой лежащего файла склеек — следующий вопрос её не перестраивает
    const st = await fsp.stat(svc.scenesPath('G'));
    const map = JSON.parse(await fsp.readFile(svc.thumbsPath('G'), 'utf8'));
    assert.ok(map.s.endsWith(`:${st.size}:${st.mtimeMs}`), map.s);
    const now = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8'));
    const open = fsp.open;
    const opened = [];
    t.mock.method(fsp, 'open', (file, ...rest) => { opened.push(String(file)); return open.call(fsp, file, ...rest); });
    for (const [h] of inWindow) assert.equal(await svc.cgThumb('G', `@cg/${h}`), await svc.cgThumb('G', `@cg/${h}`, now));
    assert.ok(!opened.includes(svc.scenesPath('G')), 'карту не перестраивали');
});

test('T6 (в процессе): forget() сразу за build() — оглавления и временных файлов нет', async (t) => {
    const { root, svc } = await smallGame(t);
    const media = path.join(root, '_media', 'G');
    const job = svc.build('G');
    svc.forget('G');
    assert.equal(await job.promise, null);
    const left = await names(media);
    assert.ok(!left.includes('gallery.json') && !left.some((n) => n.endsWith('.next')), `осталось: ${left}`);
});

test('commitIndex: forget() между переименованиями — оба файла убраны, вернулся null', async (t) => {
    const { root, svc } = await smallGame(t);
    const media = path.join(root, '_media', 'G');
    const built = await svc.computeIndex('G', { done: 0, total: 0 }, { tag: process.pid });
    assert.equal(built.scenes, 'new');
    const gen = svc.forgotten.get('G') || 0;
    // forget() встаёт ровно после первой проверки: на rename оглавления
    const rename = fsp.rename;
    t.mock.method(fsp, 'rename', async (a, b) => { const r = await rename(a, b); if (String(b) === svc.scenesPath('G')) svc.forgotten.set('G', gen + 1); return r; });
    const res = await svc.commitIndex('G', gen, { ...built, tag: process.pid });
    assert.equal(res, null);
    const left = await names(media);
    assert.ok(!left.includes('gallery.json') && !left.includes('gallery-scenes.json') && !left.some((n) => n.endsWith('.next')), `осталось: ${left}`);
});

test('кэш замеров: запись оборвалась на половине — прежний целый файл на месте, обрывка нет', async (t) => {
    const { root, svc } = await smallGame(t);
    const media = path.join(root, '_media', 'G');
    await fsp.mkdir(media, { recursive: true });
    const probe = path.join(media, 'gallery-probe.json');
    await fsp.writeFile(probe, JSON.stringify({ 'movies/a.mp4': 1 }));
    // Все пять кэшей замеров пишет одна writeAtomic — проверяем её: сборка с настоящими роликами здесь не нужна
    const write = fsp.writeFile;
    t.mock.method(fsp, 'writeFile', async (f, data, ...rest) => {
        if (String(f).startsWith(probe)) { await write(f, String(data).slice(0, 5)); throw new Error('диск полон'); }
        return write(f, data, ...rest);
    });
    const { writeAtomic } = require('./gallery.js');
    await assert.rejects(() => writeAtomic(probe, JSON.stringify({ 'movies/b.mp4': 2 })), /диск полон/);
    assert.deepEqual(JSON.parse(await fsp.readFile(probe, 'utf8')), { 'movies/a.mp4': 1 });
    assert.deepEqual(await names(media), ['gallery-probe.json']);
});

// --- 2f: лёгкие копии заранее ---
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bigFile = (file) => fsp.mkdir(path.dirname(file), { recursive: true }).then(() => fsp.writeFile(file, Buffer.alloc(300 * 1024)));

test('V1: кадр без копии — view() отвечает сразу пустой строкой (оригинал), копия делается фоном', async (t) => {
    const root = await tmp(t, 'speed2-v1-');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: root });
    await bigFile(path.join(root, 'big.png'));
    svc.resolve = async () => ({ file: path.join(root, 'big.png') });
    svc.viewAhead = () => {};
    let started = 0;
    let finish;
    svc.makeView = () => { started++; return new Promise((r) => { finish = r; }); };
    const t0 = performance.now();
    assert.equal(await svc.view('G', 'img/big.png'), '');
    assert.ok(performance.now() - t0 < 50, `${Math.round(performance.now() - t0)} мс`);
    assert.equal(started, 1, 'копия запущена');
    assert.equal(svc.viewJobs.size, 1);
    finish(false);
    for (let i = 0; i < 50 && svc.viewJobs.size; i++) await sleep(10);
    assert.equal(svc.viewJobs.size, 0);
});

test('V2: очередь копий ленты — по одной, заранее, новая пачка раньше остатка прежней, повторы один раз, не больше 2000', async () => {
    const svc = new GalleryService();
    const calls = [];
    let now = 0;
    let most = 0;
    svc.viewDone = async (id, rel) => rel === 'have.png';
    svc.view = async (id, rel, ahead) => { calls.push([id, rel, ahead]); most = Math.max(most, ++now); await sleep(5); now--; return 'x'; };
    svc.queueViews([['A', 'a1.png'], ['A', 'a2.png'], ['A', 'a3.png'], ['A', 'a1.png'], ['A', 'have.png']]);
    // a1 уже взят в работу; вторая лента — раньше a2 и a3, её a3 — один раз и на её месте; склейки и JPEG — мимо
    svc.queueViews([['B', 'b1.png'], ['A', 'a3.png'], ['B', 'b1.png'], ['B', 'b.jpg'], ['B', '@cg/0123456789abcdef0123'], ['B', 'movies/m.webm']]);
    await svc.runViewQueue();
    assert.deepEqual(calls, [['A', 'a1.png', true], ['B', 'b1.png', true], ['A', 'a3.png', true], ['A', 'a2.png', true]]);
    assert.equal(most, 1, 'по одной');
    assert.equal(svc.viewQueueRun, null);
    // Длинная очередь: хвост сверх 2000 отбрасывается
    let open;
    svc.view = () => new Promise((r) => { open = r; });
    svc.queueViews(Array.from({ length: 2500 }, (_, i) => ['A', `f${i}.png`]));
    await sleep(5);
    assert.equal(svc.viewQueue.length, 1999, 'первый в работе, в очереди остальные из 2000');
    svc.viewQueue = [];
    open('x');
    await svc.runViewQueue();
});

// Три игры: у A — обложка CG, анимация, «панель» и портрет; у B — альбом CG без обложки (берётся первый кадр);
// у C — маленькая обложка и JPEG: копия не нужна
async function prepRig(t) {
    const root = await tmp(t, 'speed2-v3-');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    const indexes = {
        A: { albums: [{ key: 'a', kind: 'cg', cover: 'img/pictures/a2.png', files: ['img/pictures/a1.png', 'img/pictures/a2.png'] },
            { key: 'an', kind: 'cg', anim: true, files: ['img/pictures/an.png'] }, { key: 'p', kind: 'cg', panel: true, files: ['img/pictures/p.png'] },
            { key: 'port', kind: 'portrait', files: ['img/pictures/port.png'] }] },
        B: { albums: [{ key: 'b', kind: 'cg', files: ['img/pictures/b1.png', 'img/pictures/b2.png'] }] },
        C: { albums: [{ key: 'c', kind: 'cg', files: ['img/pictures/small.png'] }, { key: 'j', kind: 'cg', files: ['img/pictures/c.jpg'] }] },
    };
    for (const [id, ix] of Object.entries(indexes)) {
        for (const a of ix.albums) for (const f of a.files) await bigFile(path.join(root, id, f));
        // Оглавления — настоящими файлами: проход читает их сам, мимо памяти оглавлений
        await fsp.mkdir(path.dirname(svc.indexPath(id)), { recursive: true });
        await fsp.writeFile(svc.indexPath(id), JSON.stringify({ v: V, builtAt: 1, ...ix }));
    }
    await fsp.writeFile(path.join(root, 'C', 'img/pictures/small.png'), Buffer.alloc(1000));
    svc.cached = async () => assert.fail('проход не поднимает оглавления в память (cached)');
    // Чтения оглавлений целиком (prepCovers): builtAtOf читает только начало файла
    const reads = [];
    const readFile = fsp.readFile;
    t.mock.method(fsp, 'readFile', (file, ...rest) => { if (String(file).endsWith('gallery.json')) reads.push(path.basename(path.dirname(String(file)))); return readFile.call(fsp, file, ...rest); });
    svc.resolve = async (id, rel) => ({ root: path.join(root, id), file: path.join(root, id, rel) });
    const made = [];
    svc.makeView = async (id, rel, out, low) => {
        made.push([id, rel, low]);
        await fsp.mkdir(path.dirname(out), { recursive: true });
        await fsp.writeFile(out, Buffer.alloc(1000));
        svc.viewBytes.set(id, (svc.viewBytes.get(id) || 0) + 1000);
        return true;
    };
    svc.humanQuietMs = 200;
    svc.viewPrepPauseMs = 20;
    t.mock.method(os, 'loadavg', () => [0, 0, 0]);
    // Ожидания прохода — на unref-таймерах (серверу не держать процесс); тесту — держать
    const keep = setInterval(() => {}, 1000);
    t.after(() => clearInterval(keep));
    return { root, svc, made, reads };
}

test('V3: prepViews — пока человек здесь, ни копий, ни чтения оглавлений; потом ровно обложки CG; игры с готовыми копиями — мимо', async (t) => {
    const { svc, made, reads } = await prepRig(t);
    svc.noteHuman();
    const pass = svc.prepViews(['A', 'B', 'C']);
    assert.equal(svc.prepViews(['A']), pass, 'второй проход не начинается, пока идёт первый');
    await sleep(120);
    assert.deepEqual(made, [], 'человек спрашивал сервер только что');
    assert.deepEqual(reads, [], 'и оглавления не разбирали');
    assert.equal(svc.viewsBusy(), false, 'проход ждёт тишины — журнал остановок его не называет');
    assert.equal(await pass, 2);
    assert.deepEqual(made, [['A', 'img/pictures/a2.png', true], ['B', 'img/pictures/b1.png', true]]);
    assert.deepEqual(reads, ['A', 'B', 'C']);
    assert.equal(svc.viewPrep, null);
    // Второй проход: у всех игр копии уже есть — оглавления не читаются вовсе
    assert.equal(await svc.prepViews(['A', 'B', 'C']), 0);
    assert.deepEqual(reads, ['A', 'B', 'C']);
    // Пересборка B (другой builtAt) — её оглавление читается снова, остальные нет
    await sleep(5);
    const ix = JSON.parse(fs.readFileSync(svc.indexPath('B'), 'utf8'));
    await fsp.writeFile(svc.indexPath('B'), JSON.stringify({ ...ix, builtAt: 2 }));
    assert.equal(await svc.prepViews(['A', 'B', 'C']), 0);
    assert.deepEqual(reads, ['A', 'B', 'C', 'B']);
});

test('V3: prepViews — предел места останавливает проход; занятая машина — ждёт', async (t) => {
    const { root, svc, made } = await prepRig(t);
    // Уже лежит 5000 байт копий: предел ниже — ни одной; предел на одну копию выше — одна, и проход встаёт
    await fsp.mkdir(path.join(root, '_media', 'B', 'view'), { recursive: true });
    await fsp.writeFile(path.join(root, '_media', 'B', 'view', 'old.webp'), Buffer.alloc(5000));
    svc.viewPrepMax = 4000;
    assert.equal(await svc.prepViews(['A', 'B', 'C']), 0);
    svc.viewPrepMax = 5500;
    assert.equal(await svc.prepViews(['A', 'B', 'C']), 1);
    assert.deepEqual(made, [['A', 'img/pictures/a2.png', true]]);
    // Загрузка выше 0,75 на ядро — пауза, пока не спадёт
    svc.viewPrepMax = 1e9;
    let load = 99;
    os.loadavg.mock.mockImplementation(() => [load, load, load]);
    const pass = svc.prepViews(['A', 'B', 'C']);
    await sleep(120);
    assert.equal(made.length, 1, 'машина занята — копий нет');
    load = 0;
    assert.equal(await pass, 1);
    assert.deepEqual(made[1], ['B', 'img/pictures/b1.png', true]);
});

test('V4: копия заранее — ffmpeg с nice 15; копия по запросу человека — без него', async (t) => {
    const { spawnSync } = require('child_process');
    if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
    const root = await tmp(t, 'speed2-v4-');
    const pics = path.join(root, 'G', 'img', 'pictures');
    await fsp.mkdir(pics, { recursive: true });
    // Цвета и концы градиента — свои: случайные (seed gradients их не держит) давали PNG 320×240 то больше, то меньше порога копии
    // в 256 КБ. 400×300 — ~415 КБ, всегда один и тот же; seed — у шума
    for (const [n, seed] of [['a', 3], ['b', 5]]) spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=400x300:c0=0x2050a0:c1=0xd09040:x0=0:y0=0:x1=399:y1=299:nb_colors=2:d=1', '-vf', `noise=alls=25:allf=t:all_seed=${seed}`, '-frames:v', '1', path.join(pics, `${n}.png`)]);
    // Меньше порога копии не было бы вовсе, и проверки ниже прошли бы впустую
    assert.ok(fs.statSync(path.join(pics, 'a.png')).size > 256 * 1024, 'картинка крупнее порога копии');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    // Запас диска (5 ГБ) не в счёт: временная папка CI бывает в памяти, и свободного места в ней бывает меньше — копий не было бы вовсе
    svc.viewMinFree = 0;
    svc.resolve = async (id, rel) => ({ root: path.join(root, id), file: path.join(root, id, rel) });
    const nice = t.mock.method(os, 'setPriority', () => {});
    // Человек: оригинал сейчас, копия фоном — с обычным приоритетом
    assert.equal(await svc.view('G', 'img/pictures/a.png', false, { near: false }), '');
    for (let i = 0; i < 400 && svc.viewJobs.size; i++) await sleep(50);
    assert.ok(await svc.view('G', 'img/pictures/a.png', false, { near: false }), 'копия готова');
    assert.equal(nice.mock.callCount(), 0);
    // Заранее (обход вперёд, очередь ленты, проход по обложкам): nice 15 у самого ffmpeg
    assert.ok(await svc.view('G', 'img/pictures/b.png', true));
    assert.equal(nice.mock.callCount(), 1);
    const [pid, prio] = nice.mock.calls[0].arguments;
    assert.ok(Number.isInteger(pid) && pid > 0 && pid !== process.pid);
    assert.equal(prio, 15);
});
