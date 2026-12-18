const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const { GalleryService } = require('./gallery.js');
const { watchStalls } = require('../utils/stallLog.js');
const { createGalleryFilesRouter } = require('../routes/galleryFiles.js');

// Пачка «Скорость 1» (10.12.2026): отметка сборки оглавления без его разбора (A1), прогрев ленты сразу после старта (A3), миниатюры
// кругов анимаций (A4), журнал остановок (A5), лента без соседних копий (A6), «старое оглавление, пока собирается новое» и одна очередь
// сборок (B1). Игры синтетические, сборки подменены: проверяем порядок, а не ffmpeg
const V = Number(fs.readFileSync(path.join(__dirname, 'gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => {
    const end = Date.now() + ms;
    for (;;) {
        if (await fn()) return;
        if (Date.now() > end) assert.fail(`не дождались: ${what}`);
        await sleep(5);
    }
};
const tmp = async (t, prefix) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    return root;
};

// Оглавление игры на диске (mediaDir/<id>/gallery.json)
async function indexGame(svc, id, { builtAt = 5, files = ['img/cg/one.png', 'img/cg/two.png'] } = {}) {
    await fsp.mkdir(path.dirname(svc.indexPath(id)), { recursive: true });
    const index = { v: V, builtAt, screen: { w: 816, h: 624 }, counts: { cg: files.length }, albums: files.map((f) => ({ key: f.replace(/\.png$/, ''), kind: 'cg', w: 816, h: 624, files: [f] })) };
    await writeIndex(svc, id, index);
}
// Запись с новым временем изменения: ключ памяти builtAtOf — время и размер файла, а запись в ту же миллисекунду его бы не сменила
let bump = 0;
async function writeIndex(svc, id, index) {
    await fsp.writeFile(svc.indexPath(id), JSON.stringify(index));
    const at = new Date(Date.now() + 1000 * ++bump);
    await fsp.utimes(svc.indexPath(id), at, at);
    svc.memo.delete(id);
}

test('A1: отметка сборки по времени файла: повторный обход игр не читает gallery.json; пересобранное — новая отметка', async (t) => {
    const root = await tmp(t, 'speed-a1-');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: root });
    const ids = Array.from({ length: 30 }, (_, i) => `G${i}`);
    for (const id of ids) await indexGame(svc, id);
    for (const id of ids) assert.deepStrictEqual(await svc.builtAtOf(id), { builtAt: 5 });
    // Память оглавлений была на 21 игру: каждый новый обход перечитывал gallery.json остальных. Теперь она по весу, но builtAtOf
    // всё равно не должен их читать
    const reads = [];
    const real = fsp.readFile;
    t.mock.method(fsp, 'readFile', (file, ...rest) => { reads.push(String(file)); return real.call(fsp, file, ...rest); });
    for (const id of ids) assert.deepStrictEqual(await svc.builtAtOf(id), { builtAt: 5 });
    assert.deepStrictEqual(reads.filter((f) => /gallery\.json$/.test(f)), [], 'второй обход: оглавления не читались');
    // Оглавление пересобрано (другая отметка): ответ новый
    const index = JSON.parse(await real.call(fsp, svc.indexPath('G3'), 'utf8'));
    await writeIndex(svc, 'G3', { ...index, builtAt: 600000 });
    assert.deepStrictEqual(await svc.builtAtOf('G3'), { builtAt: 600000 });
    assert.strictEqual(await svc.builtAtOf('нет-такой'), null);
});

test('A1b: builtAtOf читает только начало gallery.json и даёт тот же ответ, что полный разбор', async (t) => {
    const root = await tmp(t, 'speed-a1b-');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: root });
    // Оглавление в мегабайты: отметка стоит в начале, как пишет сборка
    const albums = Array.from({ length: 20000 }, (_, i) => ({ key: `a${i}`, kind: 'cg', w: 1, h: 1, files: [`img/cg/${i}.png`] }));
    await fsp.mkdir(path.dirname(svc.indexPath('BIG')), { recursive: true });
    await writeIndex(svc, 'BIG', { v: V, builtAt: 1234567890123, screen: { w: 816, h: 624 }, counts: {}, albums });
    const size = (await fsp.stat(svc.indexPath('BIG'))).size;
    assert.ok(size > 1000000);
    const real = fsp.readFile;
    const reads = [];
    t.mock.method(fsp, 'readFile', (file, ...rest) => { reads.push(String(file)); return real.call(fsp, file, ...rest); });
    const full = JSON.parse(await real.call(fsp, svc.indexPath('BIG'), 'utf8'));
    assert.deepStrictEqual(await svc.builtAtOf('BIG'), { builtAt: full.builtAt });
    assert.deepStrictEqual(reads.filter((f) => /gallery\.json$/.test(f)), [], 'весь файл не читался');
    // Другая версия — null, как при полном разборе
    await fsp.mkdir(path.dirname(svc.indexPath('OLD')), { recursive: true });
    await writeIndex(svc, 'OLD', { v: V - 1, builtAt: 5, albums: [] });
    assert.strictEqual(await svc.builtAtOf('OLD'), null);
    // Ключи в другом порядке — начало не похоже на ожидаемое: полный разбор, ответ тот же
    await fsp.mkdir(path.dirname(svc.indexPath('ODD')), { recursive: true });
    await writeIndex(svc, 'ODD', { albums: [], builtAt: 77, v: V });
    assert.deepStrictEqual(await svc.builtAtOf('ODD'), { builtAt: 77 });
    assert.ok(reads.some((f) => /ODD.*gallery\.json$/.test(f)));
});

test('A3: прогрев ленты — отдельным таймером в начале, а не в хвосте «Кто есть кто»', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');
    const people = src.slice(src.indexOf('const warmPeople = async'), src.indexOf('const countTimers'));
    assert.ok(!/warmFeed/.test(people), 'внутри прогрева «Кто есть кто» ленты больше нет');
    const m = src.match(/const feedTimer = peopleWarmOn \? setTimeout\([\s\S]*?\}, (\d+) \* 1000\)/);
    assert.ok(m && /warmFeed/.test(m[0]), 'у ленты свой таймер');
    assert.ok(Number(m[1]) <= 15, `через ${m[1]} с после запуска`);
});

test('A4: прогрев просит миниатюру первого кадра каждого круга анимации — с учётом порядка показа seq', async () => {
    const svc = new GalleryService();
    const thumbs = [];
    svc.thumb = async (id, rel) => { thumbs.push(rel); return null; };
    svc.composeAhead = async (id, rels) => rels;
    const nine = Array.from({ length: 9 }, (_, i) => `@cg/f${i}`);
    const four = ['@cg/a', '@cg/b', '@cg/c', '@cg/d'];
    const index = { albums: [
        { key: 'loops', kind: 'animation', anim: true, files: nine, clips: [0, 3, 6] },
        // Порядок показа: a b c d d c — круги с позиций 0, 2, 4 начинаются кадрами a, c, d
        { key: 'seq', kind: 'animation', anim: true, files: four, seq: [0, 1, 2, 3, 3, 2], clips: [0, 2, 4] },
        // clips негодные (не с нуля) — альбом одной плиткой, как в окне (clipCount = 0)
        { key: 'bad', kind: 'animation', anim: true, files: ['@cg/x', '@cg/y', '@cg/z'], clips: [1, 2] },
    ] };
    await svc.prewarm('P', index);
    assert.deepStrictEqual(thumbs, ['@cg/f0', '@cg/a', '@cg/x', '@cg/f3', '@cg/f6', '@cg/c', '@cg/d']);
});

test('A5: цикл событий стоял дольше порога — строка «сервер стоял N мс, идёт: …»; пока всё спокойно — тишина', async () => {
    const lines = [];
    const stop = watchStalls({ over: 60, every: 10, describe: () => ['сборка Hollowmere'], log: (s) => lines.push(s) });
    await sleep(80);
    assert.deepStrictEqual(lines, []);
    const end = Date.now() + 150;
    while (Date.now() < end) { /* поток занят */ }
    await sleep(40);
    stop();
    assert.strictEqual(lines.length, 1, lines.join('\n'));
    assert.match(lines[0], /^\[Медленно\] сервер стоял \d+ мс, идёт: сборка Hollowmere$/);
    assert.ok(Number(lines[0].match(/стоял (\d+) мс/)[1]) >= 100);
    // Названия берутся у галереи: идущие и только что закончившиеся сборки
    const svc = new GalleryService();
    svc.runBuild = async () => { await sleep(5); return {}; };
    const from = Date.now();
    await svc.build('Stone_Bay').promise;
    assert.deepStrictEqual(svc.busyNow(from), ['сборка Stone_Bay']);
    assert.deepStrictEqual(svc.busyNow(Date.now() + 1000), []);
});

test('A6: /image?near=0 (лента) не готовит соседей по альбому; без флага — как раньше', async (t) => {
    const calls = [];
    const gallery = { view: async (id, rel, ahead, opts) => { calls.push([rel, ahead, opts]); return null; }, image: async () => null };
    const app = express();
    app.use('/api/gallery', createGalleryFilesRouter({ gallery, webPictures: { isWeb: () => false }, webGallery: {}, isGameId: () => true }));
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const { port } = server.address();
    const get = (qs) => new Promise((resolve) => http.get({ port, path: `/api/gallery/G/image?f=a.png${qs}`, headers: { accept: 'image/webp' } }, (res) => { res.resume(); res.on('end', resolve); }));
    await get('&near=0');
    await get('');
    assert.deepStrictEqual(calls, [['a.png', false, { near: false }], ['a.png', false, { near: true }]]);
    // Сама галерея: near=false — viewAhead не зовётся
    const svc = new GalleryService();
    const root = await tmp(t, 'speed-a6-');
    svc.setDependencies({ gamesDir: root, mediaDir: root });
    svc.resolve = async () => ({ file: path.join(root, 'big.png') });
    await fsp.writeFile(path.join(root, 'big.png'), Buffer.alloc(300 * 1024));
    let ahead = 0;
    svc.viewAhead = () => { ahead++; };
    svc.makeView = async () => false;
    await svc.view('G', 'big.png', false, { near: false });
    assert.strictEqual(ahead, 0);
    await svc.view('G', 'big.png', false);
    assert.strictEqual(ahead, 1);
});

// --- B1: старое, пока собирается новое ---
async function staleGame(svc, id, extra = {}) {
    await fsp.mkdir(path.dirname(svc.indexPath(id)), { recursive: true });
    await fsp.writeFile(svc.indexPath(id), JSON.stringify({ v: V, builtAt: 1, screen: { w: 816, h: 624 }, counts: { cg: 1 }, albums: [{ key: 'k', kind: 'cg', w: 816, h: 624, files: ['img/a.png'] }], retryAt: Date.now() - 1, ...extra }));
}
function rig(t, root) {
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: root });
    svc.prewarm = () => null;
    const log = { start: [], end: [], active: 0, max: 0 };
    svc.runBuild = async (id) => {
        log.start.push(id);
        log.active++; log.max = Math.max(log.max, log.active);
        await (log.gate?.[id] || sleep(15));
        log.active--; log.end.push(id);
        return {};
    };
    return { svc, log };
}

test('B1: мягко устаревшее оглавление отдаётся сразу, state() — «ready», пересборка — в очереди; без оглавления — «building»', async (t) => {
    const root = await tmp(t, 'speed-b1a-');
    const { svc, log } = rig(t, root);
    await staleGame(svc, 'Old');
    svc.noteHuman();   // человек рядом — фон не начнёт, пока тест смотрит
    const st = await svc.state('Old');
    assert.strictEqual(st.state, 'ready');
    assert.strictEqual(st.albums.length, 1);
    assert.strictEqual(await svc.isStale('Old'), true);
    assert.deepStrictEqual(svc.refreshQueue.concat(svc.refreshCurrent || []), ['Old']);
    assert.deepStrictEqual(log.start, []);
    // Прежнего вида (v) — по-прежнему «нет оглавления»: читать его нельзя
    await staleGame(svc, 'Ancient', { v: V - 1 });
    assert.strictEqual(await svc.cached('Ancient'), null);
    // Совсем нет — собирается по открытию, сразу, хоть человек и рядом
    const miss = await svc.state('Fresh');
    assert.strictEqual(miss.state, 'building');
    await until(() => log.start.includes('Fresh'), 500, 'сборка новой игры по открытию');
});

test('B1: пять устаревших игр — по одной за раз, и ни одной, пока люди спрашивают сервер', async (t) => {
    const root = await tmp(t, 'speed-b1b-');
    const { svc, log } = rig(t, root);
    svc.humanQuietMs = 80;
    svc.refreshPauseMs = 5;
    const ids = ['A', 'B', 'C', 'D', 'E'];
    for (const id of ids) await staleGame(svc, id);
    svc.noteHuman();
    for (const id of ids) await svc.cached(id);
    // Человек спрашивает каждые 20 мс — 250 мс подряд: фон стоит
    const end = Date.now() + 250;
    while (Date.now() < end) { svc.noteHuman(); await sleep(20); }
    assert.deepStrictEqual(log.start, [], 'пока люди рядом, фоновых сборок нет');
    await until(() => log.end.length === 5, 3000, 'все пять собраны');
    assert.strictEqual(log.max, 1, 'в любой момент строится не больше одной');
    assert.deepStrictEqual(log.start, ids);
});

test('B1: очередь сборок — одна за раз, человек впереди фона; фон ждёт тишины; запас ожидания ограничен', async (t) => {
    const root = await tmp(t, 'speed-b1c-');
    const { svc, log } = rig(t, root);
    let open;
    log.gate = { Busy: new Promise((r) => { open = r; }) };
    const busy = svc.build('Busy');
    await until(() => log.start.includes('Busy'), 500, 'первая сборка пошла');
    const back = svc.buildQuiet('Back');                 // фон встал в очередь первым
    const human = svc.build('Human');                    // человек открыл игру позже
    await sleep(30);
    assert.deepStrictEqual(log.start, ['Busy'], 'пока идёт одна, другие ждут');
    open();
    await Promise.all([busy.promise, human.promise, back]);
    assert.deepStrictEqual(log.start, ['Busy', 'Human', 'Back'], 'человек обгоняет фон');
    assert.strictEqual(log.max, 1);
    // Люди не замолкают: ждём не дольше refreshWaitMax
    svc.humanQuietMs = 1e9;
    svc.refreshWaitMax = 60;
    svc.noteHuman();
    const t0 = Date.now();
    await svc.buildQuiet('Late');
    assert.ok(Date.now() - t0 < 500 && log.start.includes('Late'));
});

test('B1: подготовка после старта собирает только игры без оглавления; устаревшие — в фоновой очереди', async (t) => {
    const root = await tmp(t, 'speed-b1d-');
    const { svc, log } = rig(t, root);
    svc.contentRoot = async () => root;
    await staleGame(svc, 'Stale');
    svc.prepareIds = ['Stale', 'Fresh'];
    // Фоновую очередь пересборки заглушаем: смотрим именно подготовку
    svc.refresh = () => {};
    await svc.runPrepare();
    assert.deepStrictEqual(log.start, ['Fresh'], 'устаревшая не пересобрана подготовкой — только та, у которой оглавления нет');
});

test('B1: человек открыл игру, чья фоновая сборка уже ждёт в очереди, — она идёт следующей, раньше другого фона', async (t) => {
    const root = await tmp(t, 'speed-b1e-');
    const { svc, log } = rig(t, root);
    let open;
    log.gate = { Busy: new Promise((r) => { open = r; }) };
    const busy = svc.build('Busy');
    await until(() => log.start.includes('Busy'), 500, 'первая сборка пошла');
    const first = svc.build('B', { background: true });   // фон: стоит первым
    const second = svc.build('C', { background: true });  // фон: стоит вторым — его-то человек и откроет
    await sleep(10);
    svc.build('C');                                       // человек открыл C
    open();
    await Promise.all([busy.promise, first.promise, second.promise]);
    assert.deepStrictEqual(log.start, ['Busy', 'C', 'B']);
});

test('B1: игра без изменений (свежее оглавление) — ни пересборки, ни очереди', async (t) => {
    const root = await tmp(t, 'speed-b1f-');
    const { svc, log } = rig(t, root);
    await staleGame(svc, 'Fine', { retryAt: Date.now() + 3600e3 });
    assert.ok(await svc.cached('Fine'));
    assert.strictEqual(await svc.isStale('Fine'), false);
    assert.deepStrictEqual(svc.refreshQueue.concat(svc.refreshCurrent || []), []);
    await sleep(30);
    assert.deepStrictEqual(log.start, []);
});

test('B1: опросы окон и чужие без входа не отодвигают фон (humanAsk.isPoll)', () => {
    const { isPoll } = require('../utils/humanAsk.js');
    for (const u of ['/api/pictures/queue', '/api/handoff/now', '/api/settings/relay', '/api/settings/jobs?x=1', '/api/settings/journal', '/api/helper']) assert.strictEqual(isPoll('GET', u), true, u);
    for (const u of ['/api/games', '/api/gallery/G/state', '/api/settings']) assert.strictEqual(isPoll('GET', u), false, u);
    assert.strictEqual(isPoll('POST', '/api/handoff/now'), false);
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');
    assert.ok(/app\.use\('\/api\/', loadPerson\);\s*[^]*?req\.person && !isPoll\(req\.method, req\.originalUrl\)\) galleryService\.noteHuman/.test(src), 'после loadPerson, только вошедшие');
});
