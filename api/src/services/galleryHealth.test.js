const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { GalleryService } = require('./gallery.js');
const { judge, uniqueKeys, uniqueFrames, ownCovers, Health, LADDER } = require('./galleryHealth.js');
const { readGameJson } = require('../utils/gameData.js');
const trouble = require('../utils/trouble.js');

// Сборка не портит хорошее: сбой любого шага (файл не прочитался, замер сорвался, диск полон) не заменяет прежнюю галерею неполной.
// Игра — выдуманная: восемь сцен на двух картах и в общих событиях, картинки — PNG нужного размера
const HOUR = 3600e3;
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, x = 0, y = 0) => c(231, [n, name, 0, 0, x, y, 100, 100, 255, 0]);
const lines = (tag, n = 4) => Array.from({ length: n }, (_, i) => [c(101, ['', 0, 0, 2]), c(401, [`${tag} ${i + 1}`])]).flat();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let uniq = 0;
const png = () => { const b = Buffer.alloc(200000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(816, 16); b.writeUInt32BE(624, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, 100); return b; };
const scene = (k) => [show(1, `room${k}`), show(2, `face${k}`, 10 * k), ...lines(`Сцена ${k}`), show(3, `extra${k}`, 5, 5 * k), ...lines(`Дальше ${k}`), c(0)];
const event = (id, k) => ({ id, name: `Сцена ${k}`, x: id, y: 0, pages: [{ conditions: {}, image: { characterName: '' }, list: scene(k), trigger: 0, moveType: 0 }] });

async function world(t) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-health-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    const game = path.join(root, 'G');
    for (const d of ['img/pictures', 'data', 'js']) await fsp.mkdir(path.join(game, d), { recursive: true });
    for (let k = 1; k <= 8; k++) for (const n of ['room', 'face', 'extra']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}${k}.png`), png());
    const data = (n, v) => fsp.writeFile(path.join(game, 'data', n), JSON.stringify(v));
    await data('System.json', { gameTitle: 'G', screenWidth: 816, screenHeight: 624 });
    await data('MapInfos.json', [null, { id: 1, name: 'Дом' }, { id: 2, name: 'Сад' }]);
    await data('Map001.json', { events: [null, event(1, 1), event(2, 2), event(3, 3)] });
    await data('Map002.json', { events: [null, event(1, 4), event(2, 5), event(3, 6)] });
    await data('CommonEvents.json', [null, { id: 1, name: 'Сцена 7', list: scene(7) }, { id: 2, name: 'Сцена 8', list: scene(8) }]);
    await fsp.writeFile(path.join(game, 'js', 'plugins.js'), 'var $plugins = [];\n');
    return root;
}
// Замер — без ffmpeg: картинки нарисованы только в заголовке. «Комната» закрывает экран, остальное — прозрачные слои поверх
const PX = { solid: Buffer.alloc(32 * 24 * 4, 255), clear: Buffer.from(Array.from({ length: 32 * 24 }, (_, i) => (i % 32 > 12 && i % 32 < 20 ? [200, 90, 60, 255] : [0, 0, 0, 0])).flat()) };
function service(t, root) {
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.vision = { available: false, version: 'v' };
    svc.prewarm = () => null;
    svc.humanQuietMs = 0;
    svc.refreshPauseMs = 0;
    svc.shrink = async (data) => ({ px: PX[(data.readUInt32BE(100) - 1) % 3 ? 'clear' : 'solid'] });
    t.after(() => { for (const x of svc.retryTimers?.values() || []) clearTimeout(x); });
    return svc;
}
const quiet = (t) => { const out = []; t.mock.method(console, 'log', () => {}); t.mock.method(console, 'warn', (x) => { out.push(String(x)); }); return out; };
const build = (svc) => svc.runBuild('G', { done: 0, total: 0 });
const disk = async (svc) => JSON.parse(await fsp.readFile(svc.indexPath('G'), 'utf8'));
const scripts = (ix) => ix.albums.filter((a) => a.script).length;
// Всё, что видно людям: оглавление, склейки, сценарии, переезды. Замеры и срок повтора — не в счёт
async function snapshot(svc) {
    const dir = path.join(svc.mediaDir, 'G');
    const out = {};
    for (const f of (await fsp.readdir(dir, { recursive: true })).sort()) {
        if (/^gallery-(?:opaque|tones|probe|hash|print|retry)\.json$/.test(f) || !(await fsp.stat(path.join(dir, f))).isFile()) continue;
        out[f] = await fsp.readFile(path.join(dir, f), 'utf8');
    }
    return out;
}
// Чтения файла с таким именем отвечают ошибкой системы
function breakReads(t, test, code = 'EIO') {
    const real = fsp.readFile;
    let hits = 0;
    const m = t.mock.method(fsp, 'readFile', (f, ...a) => {
        if (!test(path.basename(String(f)))) return real.call(fsp, f, ...a);
        hits++;
        return Promise.reject(Object.assign(new Error(`${code}: проба, open '${f}'`), { code }));
    });
    return { hits: () => hits, stop: () => m.mock.restore() };
}
// Перевести срок повтора в прошлое — «час прошёл»
async function due(svc) {
    const s = JSON.parse(await fsp.readFile(svc.retryPath('G'), 'utf8'));
    await fsp.writeFile(svc.retryPath('G'), JSON.stringify({ ...s, next: Date.now() - 1 }));
    svc.memo.delete('G');
}
const retry = (svc) => svc.readJson(svc.retryPath('G'));

test('чистая сборка: восемь сцен, без паспорта и срока повтора; вторая — то же самое', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    const a = await build(svc);
    assert.equal(scripts(a), 8);
    assert.ok(!('health' in a) && !('retryAt' in a));
    const b = await build(svc);
    const plain = ({ builtAt, scripts: s, ...x }) => x;
    assert.deepEqual(plain(b), plain(a));
    assert.equal(await retry(svc), null);
    assert.ok(!fs.existsSync(svc.wasPath('G')));
});

// Обновление перезапускает сервер: оглавления, собранные до паспорта (без health и без файла срока), не должны разом встать в пересборку
test('оглавление прежней версии сервера, без паспорта и срока повтора: не устарело и в очередь пересборки не встаёт', async (t) => {
    quiet(t);
    const root = await world(t);
    await build(service(t, root));
    const queued = [];
    const restarted = () => { const svc = service(t, root); svc.buildHost = {}; svc.refresh = (id) => queued.push(id); return svc; };
    const svc = restarted();
    assert.equal(await svc.isStale('G'), false);
    assert.deepEqual([queued, svc.retryTimers.size], [[], 0]);
    // Для сравнения: у оглавления без отметки сборки сцен проверка срабатывает
    const { scenesBuild, ...older } = await disk(svc);
    assert.ok(scenesBuild);
    await fsp.writeFile(svc.indexPath('G'), JSON.stringify(older));
    assert.equal(await restarted().isStale('G'), true);
    assert.deepEqual(queued, ['G']);
});

for (const [what, test1, name] of [
    ['одна карта', (n) => n === 'Map002.json', 'data/Map002.json EIO'],
    ['общие события', (n) => n === 'CommonEvents.json', 'data/CommonEvents.json EIO'],
    ['список карт', (n) => n === 'MapInfos.json', 'data/MapInfos.json EIO'],
    ['список плагинов', (n) => n === 'plugins.js', 'js/plugins.js EIO'],
]) test(`не прочиталось: ${what} — прежняя галерея остаётся до байта, повтор через час; прочиталось — новая встаёт`, async (t) => {
    const log = quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    // Сердечко на прежнем адресе склейки ведёт к кадру сцены со второй карты: сборка без неё не должна стереть переезд
    const [to] = Object.entries(await svc.readJson(svc.scenesPath('G'))).find(([, ls]) => Array.isArray(ls) && ls.some((l) => /room4/.test(l.rel)));
    await fsp.writeFile(svc.movedPath('G'), JSON.stringify({ ['a'.repeat(20)]: to }));
    const was = await snapshot(svc);
    const bad = breakReads(t, test1);
    assert.equal(await build(svc), null);
    assert.ok(bad.hits() >= 3, 'чтение пробовали ещё дважды');
    bad.stop();
    assert.deepEqual(await snapshot(svc), was);
    const s = await retry(svc);
    assert.equal(s.n, 1);
    assert.ok(Math.abs(s.next - Date.now() - HOUR) < 60e3);
    assert.ok(log.some((x) => x.includes('остаётся прежняя галерея') && x.includes(name)), log.join('\n'));
    assert.equal(await svc.isStale('G'), false, 'до срока сама не пересобирается');
    const ok = await build(svc);
    assert.equal(scripts(ok), 8);
    assert.equal(await retry(svc), null, 'удачная сборка срок снимает');
    assert.deepEqual(await svc.readJson(svc.movedPath('G')), { ['a'.repeat(20)]: to });
});

test('«файла нет» — не сбой: карту удалил автор', async (t) => {
    quiet(t);
    const root = await world(t);
    await fsp.rm(path.join(root, 'G', 'data', 'Map002.json'));
    const ix = await build(service(t, root));
    assert.equal(scripts(ix), 5);
    assert.ok(!('health' in ix));
});

test('события не прочитались вовсе или разбор сцен упал — прежние сцены на месте', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const was = await snapshot(svc);
    for (const step of ['readSources', 'buildSceneAlbums']) {
        svc[step] = async () => { throw new Error('проба'); };
        assert.equal(await build(svc), null, step);
        delete svc[step];
        assert.deepEqual(await snapshot(svc), was, step);
    }
});

test('первая сборка со сбоем: видно то, что собралось, и срок повтора; повтор собирает целиком', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    const bad = breakReads(t, (n) => n === 'Map001.json');
    const first = await build(svc);
    bad.stop();
    assert.equal(scripts(first), 5);
    assert.deepEqual(first.health.fails, ['data/Map001.json EIO']);
    assert.ok(first.retryAt > Date.now());
    assert.equal((await svc.cached('G')).albums.length, first.albums.length);
    assert.equal(await svc.isStale('G'), false);
    await due(svc);
    assert.equal(await svc.isStale('G'), true, 'срок вышел — встаёт в очередь пересборки');
    const stop = Date.now() + 20000;
    while (svc.refreshRunning && Date.now() < stop) await sleep(20);
    const now = await disk(svc);
    assert.equal(scripts(now), 8);
    assert.ok(!('health' in now) && !('retryAt' in now));
});

test('файл битый у автора: три повтора — 1 ч, 6 ч, сутки, — потом новое принято с паспортом, и дальше без пауз', async (t) => {
    const log = quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const was = await disk(svc);
    // Обновление «поверх» без сброса: одна карта теперь — обрывок JSON
    await fsp.writeFile(path.join(root, 'G', 'data', 'Map002.json'), '{"events":[null,{"id"');
    for (const [k, wait] of LADDER.entries()) {
        assert.equal(await build(svc), null, `попытка ${k + 1}`);
        const s = await retry(svc);
        assert.equal(s.n, k + 1);
        assert.ok(Math.abs(s.next - Date.now() - wait) < 60e3, `пауза ${k + 1}`);
        assert.equal((await disk(svc)).builtAt, was.builtAt);
        // Сборка раньше срока (пришли ответы распознавания) лестницу не двигает
        assert.equal(await build(svc), null);
        assert.deepEqual(await retry(svc), s);
        await due(svc);
    }
    const now = await build(svc);
    assert.equal(scripts(now), 5);
    assert.deepEqual(now.health.fails, ['data/Map002.json не разобран']);
    assert.equal(now.health.tries, 4);
    assert.deepEqual(now.health.less.scenes, [8, 5]);
    assert.ok(!('retryAt' in now));
    assert.equal(await retry(svc), null);
    assert.ok(log.some((x) => /принимаю как есть: сцен 8 → 5/.test(x)));
    const again = await build(svc);
    assert.ok(again && again.builtAt >= now.builtAt, 'тот же битый файл второй раз не держит');
    assert.equal(await retry(svc), null);
});

test('срок повтора переживает перезапуск: новый сервис ждёт его и счёт не начинает заново', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const bad = breakReads(t, (n) => n === 'Map001.json');
    await build(svc);
    const next = service(t, root);
    let built = 0;
    next.build = () => { built++; return { promise: Promise.resolve(null) }; };
    await next.cached('G');
    assert.deepEqual(next.refreshQueue.concat(next.refreshCurrent || []), []);
    assert.equal(next.retryTimers.size, 1);
    await due(svc);
    next.memo.delete('G');
    await next.cached('G');
    await sleep(50);
    assert.equal(built, 1, 'по одной, в общей очереди');
    // Сервер не перезапускали: разбудит таймер
    await fsp.writeFile(svc.retryPath('G'), JSON.stringify({ ...(await retry(svc)), next: Date.now() + 100 }));
    next.memo.delete('G');
    await next.cached('G');
    const stop = Date.now() + 10000;
    while (built < 2 && Date.now() < stop) await sleep(50);
    assert.equal(built, 2, 'срок вышел — сборка пошла сама');
    delete next.build;
    await build(next);
    assert.equal((await retry(svc)).n, 2);
    bad.stop();
});

test('замер сорвал сервер: ещё раз и дольше; снова нет — прежняя галерея, а битая картинка — не сбой', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    const real = svc.shrink;
    await build(svc);
    const was = await snapshot(svc);
    const cold = () => fsp.rm(path.join(svc.mediaDir, 'G', 'gallery-opaque.json'), { force: true });
    const kinds = (ix) => ix.albums.map((a) => [a.key, a.kind]);
    // Первый раз не успел, второй успел: сборка чистая и такая же
    await cold();
    const asked = [];
    svc.shrink = async (data, vf, need, ms) => { asked.push(ms); return ms > 10000 ? real(data) : { failed: true, lost: true }; };
    const slow = await build(svc);
    assert.ok(slow && !('health' in slow) && asked.some((ms) => ms > 10000));
    assert.deepEqual(kinds(slow), kinds(JSON.parse(was['gallery.json'])));
    // Каждая третья картинка не меряется совсем
    await cold();
    svc.shrink = async (data) => (data.readUInt32BE(100) % 3 === 2 ? { failed: true, lost: true } : real(data));
    assert.equal(await build(svc), null);
    assert.equal((await disk(svc)).builtAt, slow.builtAt);
    assert.equal((await retry(svc)).n, 1);
    // Новый процесс не запустился совсем: spawn бросает сразу
    await cold();
    svc.shrink = async () => { throw Object.assign(new Error('spawn ENOMEM'), { code: 'ENOMEM' }); };
    assert.equal(await build(svc), null);
    // ffmpeg ответил «не картинка»: так будет всегда — берём, в паспорте только счёт
    await cold();
    svc.shrink = async (data) => (data.readUInt32BE(100) % 24 === 2 ? { failed: true } : real(data));
    const broken = await build(svc);
    assert.ok(broken && !broken.health.fails && broken.health.odd.broken === 1, JSON.stringify(broken?.health));
});

test('сбой сборки не выбрасывает прежние замеры: повтору не мерить заново', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const file = path.join(svc.mediaDir, 'G', 'gallery-opaque.json');
    // Замер, о котором спрашивают только сцены (рамка портрета разговора): без событий о нём никто не спросит
    const had = { ...(await svc.readJson(file)), 'talk:img/pictures/face1.png': [200000, 0, 0, 1, 1] };
    await fsp.writeFile(file, JSON.stringify(had));
    svc.readSources = async () => { throw new Error('проба'); };
    await build(svc);
    assert.deepEqual(await svc.readJson(file), had);
});

test('диск полон: оглавление не записалось — прежняя галерея цела, обрывков нет; сценарии не записались — тоже прежняя', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const was = await snapshot(svc);
    const real = fsp.writeFile;
    const full = (test1) => t.mock.method(fsp, 'writeFile', async (f, d, ...a) => {
        if (!test1(String(f))) return real.call(fsp, f, d, ...a);
        await real.call(fsp, f, String(d).slice(0, 10));
        throw Object.assign(new Error(`ENOSPC: no space left on device, write '${f}'`), { code: 'ENOSPC' });
    });
    for (const [what, test1] of [['оглавление', (f) => /gallery\.json\.\d+\.next$/.test(f)], ['склейки', (f) => /gallery-scenes\.json\.\d+\.next$/.test(f)], ['сценарии', (f) => /scripts-\d+\/[0-9a-f]+\.json$/.test(f)], ['всё', (f) => f.includes('_media')]]) {
        const m = full(test1);
        assert.equal(await build(svc).catch(() => null), null, what);
        m.mock.restore();
        assert.deepEqual(await snapshot(svc), was, what);
    }
});

test('папка игры отвалилась надолго — галерея остаётся после любого числа попыток, вернулась — собирается', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const was = await snapshot(svc);
    const game = path.join(root, 'G');
    await fsp.rename(game, `${game}-away`);
    for (let k = 0; k <= LADDER.length + 1; k++) {
        await assert.rejects(build(svc), /папка игры/);
        if (fs.existsSync(svc.retryPath('G'))) await due(svc);
    }
    // Точка монтирования на месте, а внутри пусто
    await fsp.mkdir(path.join(game, 'img'), { recursive: true });
    await assert.rejects(build(svc), /папка игры/);
    assert.deepEqual(await snapshot(svc), was);
    await fsp.rm(game, { recursive: true });
    await fsp.rename(`${game}-away`, game);
    assert.equal(scripts(await build(svc)), 8);
});

test('срок повтора дальше суток (часы сервера переводили) — не ждём его годами и не крутим таймер', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const bad = breakReads(t, (n) => n === 'Map001.json');
    await build(svc);
    await fsp.writeFile(svc.retryPath('G'), JSON.stringify({ ...(await retry(svc)), next: Date.now() + 60 * 24 * HOUR }));
    svc.memo.delete('G');
    let reads = 0;
    const real = svc.cached;
    svc.cached = (id) => { reads++; return real.call(svc, id); };
    assert.equal(await svc.isStale('G'), true);
    const stop = Date.now() + 10000;
    while (svc.refreshRunning && Date.now() < stop) await sleep(20);
    await sleep(200);
    bad.stop();
    assert.ok(reads < 10, `оглавление перечитано ${reads} раз`);
    const s = await retry(svc);
    assert.ok(s.n === 2 && s.next - Date.now() < 7 * HOUR, JSON.stringify(s));
});

test('прежнее оглавление прочиталось не с первого раза — неполная сборка его не затёрла', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const was = await snapshot(svc);
    let left = 2;
    const bad = breakReads(t, (n) => n === 'Map001.json' || (n === 'gallery.json' && left-- > 0), 'EMFILE');
    assert.equal(await build(svc), null);
    bad.stop();
    assert.deepEqual(await snapshot(svc), was);
});

test('ролики: размер файла не прочитался или папка movies не открылась — прежнее остаётся, ответы ffprobe целы', async (t) => {
    quiet(t);
    const root = await world(t);
    await fsp.mkdir(path.join(root, 'G', 'movies'));
    await fsp.writeFile(path.join(root, 'G', 'movies', 'end.webm'), 'x');
    const svc = service(t, root);
    svc.probe = async () => ({ duration: 60, audio: true, w: 816, h: 624 });
    await build(svc);
    const was = await snapshot(svc);
    const probes = path.join(svc.mediaDir, 'G', 'gallery-probe.json');
    const known = await fsp.readFile(probes, 'utf8');
    for (const [fn, tail] of [['stat', 'end.webm'], ['readdir', 'movies']]) {
        const real = fsp[fn];
        const m = t.mock.method(fsp, fn, (f, ...a) => (String(f).endsWith(tail) ? Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' })) : real.call(fsp, f, ...a)));
        assert.equal(await build(svc), null, fn);
        m.mock.restore();
        assert.deepEqual(await snapshot(svc), was, fn);
        assert.equal(await fsp.readFile(probes, 'utf8'), known, fn);
    }
    // ffprobe не запустился совсем
    await fsp.rm(probes);
    svc.probe = async () => { throw new TypeError('труб нет'); };
    assert.equal(await build(svc), null);
});

test('враги и лица не прочитались или порядок сцен сорвался — это сбой сборки, а не «их нет»: прежнее остаётся', async (t) => {
    quiet(t);
    const root = await world(t);
    await fsp.mkdir(path.join(root, 'G', 'img', 'enemies'));
    // По три, как в world: по номеру картинки замер решает, комната это или слой
    for (const n of ['Baron', 'Baron_2', 'Baron_3']) await fsp.writeFile(path.join(root, 'G', 'img', 'enemies', `${n}.png`), png());
    const svc = service(t, root);
    assert.ok((await build(svc)).albums.some((a) => a.extra));
    // Папка с именем картинки — не сбой: сборка встаёт сразу
    await fsp.mkdir(path.join(root, 'G', 'img', 'enemies', 'x.png'));
    assert.ok((await build(svc))?.albums.some((a) => a.extra), 'папка x.png');
    const was = await snapshot(svc);
    const eio = () => Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }));
    const arrange = t.mock.method(require('./sceneOrder.js'), 'arrange', () => { throw new Error('проба'); });
    assert.equal(await build(svc), null, 'порядок сцен');
    arrange.mock.restore();
    assert.deepEqual(await snapshot(svc), was);
    // Папку до них читает и общий обход игры — у него своя отметка: сбой начинаем со второго чтения
    for (const [fn, tail, from] of [['readdir', 'enemies', 1], ['open', 'Baron.png', 0]]) {
        const real = fsp[fn];
        let n = 0;
        const m = t.mock.method(fsp, fn, (f, ...a) => (String(f).endsWith(tail) && n++ >= from ? eio() : real.call(fsp, f, ...a)));
        assert.equal(await build(svc), null, fn);
        m.mock.restore();
        assert.deepEqual(await snapshot(svc), was, fn);
    }
});

test('модель Live2D не прочиталась — прежнее остаётся', async (t) => {
    quiet(t);
    const root = await world(t);
    const put = async (rel, body) => { const f = path.join(root, 'G', rel); await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, body); };
    await put('js/plugins.js', `var $plugins = [\n${JSON.stringify({ name: 'PictureLive2D', status: true, description: '', parameters: { 'json file': '["doll/doll"]' } })}\n];\n`);
    await put('js/libs/live2dcubismcore.min.js', 'var a={MocVersion_40:3};');
    await put('img/live2d/doll/doll.model3.json', JSON.stringify({ FileReferences: { Moc: 'doll.moc3', Textures: ['t.png'], Motions: { Idle: [{ File: 'a.motion3.json' }] } } }));
    await put('img/live2d/doll/doll.moc3', Buffer.from('MOC3\x01xxx', 'latin1'));
    await put('img/live2d/doll/t.png', 'x');
    await put('img/live2d/doll/a.motion3.json', '{}');
    const svc = service(t, root);
    const has = (ix) => ix.albums.filter((a) => a.live2d).length;
    assert.equal(has(await build(svc)), 1);
    const was = await snapshot(svc);
    for (const name of ['doll.model3.json', 'live2dcubismcore.min.js']) {
        const bad = breakReads(t, (n) => n === name);
        assert.equal(await build(svc), null, name);
        bad.stop();
        assert.deepEqual(await snapshot(svc), was, name);
    }
});

test('игру обновили, пока убиралась неполная сборка: срока повтора от старых файлов не остаётся', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const bad = breakReads(t, (n) => n === 'Map001.json');
    const real = svc.dropStaged;
    svc.dropStaged = async (...a) => { await real.apply(svc, a); await svc.forget('G'); };
    assert.equal(await build(svc), null);
    bad.stop();
    assert.ok(!fs.existsSync(svc.retryPath('G')) && !svc.retryTimers.size);
});

test('сборка в своём процессе: сбой — прежнее цело, срок повтора на диске, ни обрывков, ни лишних сценариев', async (t) => {
    const log = quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    svc.useBuildProcess();
    t.after(() => svc.stopBuilds());
    const first = await svc.build('G').promise;
    assert.ok(first);
    const was = await snapshot(svc);
    await fsp.writeFile(path.join(root, 'G', 'data', 'Map002.json'), '{"events":[null,{"id"');
    assert.equal(await svc.build('G').promise, null);
    assert.deepEqual(await snapshot(svc), was);
    assert.equal((await retry(svc)).n, 1);
    assert.ok(log.some((x) => x.includes('data/Map002.json не разобран')), log.join('\n'));
    assert.equal(svc.buildFails.size, 0, 'это не «процесс упал»: своя пауза ему не нужна');
});

test('резко меньше сцен при тех же файлах и правилах и без единой ошибки — прежнее остаётся', async (t) => {
    const log = quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    const was = await snapshot(svc);
    const real = svc.readSources;
    svc.readSources = async (...a) => { const x = await real.apply(svc, a); return { ...x, sources: x.sources.slice(0, 2) }; };
    assert.equal(await build(svc), null);
    assert.deepEqual(await snapshot(svc), was);
    assert.ok(log.some((x) => /без видимой причины сцен 8 → 2/.test(x)), log.join('\n'));
    // А когда сами события сменили (карта переписана без сброса галереи) — меньше сцен законно
    svc.readSources = real;
    for (const n of ['Map001', 'Map002']) await fsp.writeFile(path.join(root, 'G', 'data', `${n}.json`), JSON.stringify({ events: [null, event(1, 1)] }));
    const cut = await build(svc);
    assert.ok(cut && scripts(cut) < 5 && !('health' in cut));
});

test('правила сменились: новое принято, падение — одной строкой журнала, прежнее лежит в was/ до следующей удачной сборки', async (t) => {
    const log = quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    // «Прежнее» собрано до общей отметки правил (RULES_BUILD): не попади она в rulesOf, законное падение сочли бы сбоем
    const { rulesBuild, ...old } = await disk(svc);
    assert.ok(rulesBuild);
    await fsp.writeFile(svc.indexPath('G'), JSON.stringify(old));
    const was = await snapshot(svc);
    const real = svc.readSources;
    svc.readSources = async (...a) => { const x = await real.apply(svc, a); return { ...x, sources: x.sources.slice(0, 2) }; };
    const now = await build(svc);
    assert.equal(scripts(now), 2);
    assert.deepEqual(now.health.less.scenes, [8, 2]);
    assert.equal(log.filter((x) => /собрана иначе — сцен 8 → 2/.test(x)).length, 1);
    const kept = {};
    for (const f of await fsp.readdir(svc.wasPath('G'), { recursive: true })) if ((await fsp.stat(path.join(svc.wasPath('G'), f))).isFile()) kept[f] = await fsp.readFile(path.join(svc.wasPath('G'), f), 'utf8');
    for (const f of Object.keys(was).filter((x) => /^(?:gallery|gallery-scenes)\.json$|^scripts-/.test(x))) assert.equal(kept[f], was[f], f);
    // Следующая сборка так же бедна (пришли ответы распознавания) — копия остаётся; вернулось — копия не нужна
    const same = await build(svc);
    assert.deepEqual(same.health.less.scenes, [8, 2]);
    assert.ok(fs.existsSync(path.join(svc.wasPath('G'), 'gallery.json')));
    svc.readSources = real;
    const back = await build(svc);
    assert.ok(scripts(back) === 8 && !('health' in back));
    assert.ok(!fs.existsSync(svc.wasPath('G')));
});

test('правила сменились, диск почти полон — копии прежнего нет, новое встаёт', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = service(t, root);
    await build(svc);
    await fsp.writeFile(svc.indexPath('G'), JSON.stringify({ ...(await disk(svc)), scenesBuild: 1 }));
    svc.viewMinFree = Infinity;
    assert.equal(scripts(await build(svc)), 8);
    assert.ok(!fs.existsSync(svc.wasPath('G')));
});

test('ролик, про который ffprobe не отвечает никогда: повторы кончаются, галерея не пересобирается каждый час вечно', async (t) => {
    quiet(t);
    const root = await world(t);
    await fsp.mkdir(path.join(root, 'G', 'movies'));
    await fsp.writeFile(path.join(root, 'G', 'movies', 'end.webm'), 'x');
    const svc = service(t, root);
    svc.probe = async () => null;
    for (let k = 0; k < 3; k++) {
        const ix = await build(svc);
        assert.ok(ix.retryAt > Date.now(), `попытка ${k + 1}`);
        await due(svc);
    }
    const last = await build(svc);
    assert.ok(!('retryAt' in last));
    assert.equal(await retry(svc), null);
    assert.equal(await svc.isStale('G'), false);
    const more = await build(svc);
    assert.ok(more && !('retryAt' in more));
});

test('распознавание недоступно: прежний ответ «не сцена» оставляет разговор диалогом, как и при живой модели', async (t) => {
    quiet(t);
    const root = await world(t);
    // Разговор: кукла узкой картинкой, лицо поверх — панель, которую судит распознавание
    const talk = [show(1, 'doll', 200, 0), show(2, 'mouth', 210, 20), ...lines('Привет', 6), show(2, 'smile', 210, 20), ...lines('Пока', 6), c(0)];
    const narrow = () => { const b = png(); b.writeUInt32BE(400, 16); b.writeUInt32BE(600, 20); return b; };
    for (const n of ['doll', 'mouth', 'smile']) await fsp.writeFile(path.join(root, 'G', 'img', 'pictures', `${n}.png`), narrow());
    const ce = JSON.parse(await fsp.readFile(path.join(root, 'G', 'data', 'CommonEvents.json'), 'utf8'));
    await fsp.writeFile(path.join(root, 'G', 'data', 'CommonEvents.json'), JSON.stringify([...ce, { id: 3, name: 'Встреча', list: talk }]));
    const svc = service(t, root);
    const real = svc.shrink;
    svc.shrink = async (data) => ({ px: data.readUInt32BE(16) === 400 ? PX.clear : (await real(data)).px });
    const has = (ix) => ix.albums.filter((a) => a.kind === 'dialogue').length;
    const off = await build(svc);
    svc.vision = { available: true, version: 'v' };
    svc.visionPass = async () => {};
    const on = await build(svc);
    assert.equal(has(off), has(on), 'без ответа группа одинаково остаётся диалогом');
    assert.ok(has(off) >= 1);
    // Ответы пришли, модель снова недоступна: разделы те же, что при живой
    const all = await svc.readJson(svc.scenesPath('G'));
    const keys = on.visionProbe.flat().map((f) => svc.visionKey(f, 0, all[f.slice(4)]));
    assert.ok(keys.length);
    for (const score of [0.1, 0.9]) {
        await fsp.writeFile(svc.visionPath('G'), JSON.stringify({ version: 'v', scores: Object.fromEntries(keys.map((k) => [k, score])) }));
        const got = [];
        for (const available of [true, false]) {
            svc.vision = { available, version: 'v' };
            // Каждая — первой: переход «ждала ответа» → «не сцена» сравнивать не с чем
            await fsp.rm(svc.indexPath('G'));
            got.push((await build(svc)).albums.map((a) => [a.key, a.kind, a.files]));
        }
        assert.deepEqual(got[0], got[1], `ответ ${score}`);
    }
});

test('judge: полезные крайности', () => {
    const rulesOf = (x) => x.r;
    const ix = (scenes, files, more = {}) => ({ r: 'a', filesAt: 5, builtAt: 5, albums: [{ key: 'k', kind: 'cg', script: true, scenes: Array(scenes).fill({}), files: Array.from({ length: files }, (_, i) => `f${i}`) }], ...more });
    const go = (prev, index, x = {}) => judge({ prev, index, rules: 'R', rulesOf, now: 1000, ...x });
    assert.equal(go(ix(10, 100), ix(9, 90)).take, true, 'немного меньше — обычное дело');
    assert.equal(go(ix(10, 100), ix(7, 100)).take, false);
    assert.equal(go(ix(3, 30), ix(1, 30)).take, true, 'две сцены маленькой игры — не «резко»');
    assert.equal(go(ix(10, 100), ix(7, 100, { filesAt: 6 })).take, true, 'файлы другие — и сцен законно меньше');
    assert.equal(go(ix(10, 100, { visionProbe: [[]] }), ix(5, 100)).take, true, 'пробные группы: распознавание ответило «не сцена»');
    // Правила другие: прежнее рядом всегда, а «меньше» — только при тех же файлах и событиях
    const next = ix(5, 50, { r: 'b' });
    assert.deepEqual([go(ix(10, 100), next).was, go(ix(10, 100), next).less.scenes, go(ix(10, 100), next, { sameData: false }).was, go(ix(10, 100), next, { sameData: false }).less], ['new', [10, 5], 'new', null]);
    assert.equal(go(null, next).was, 'drop');
    // Прежнее само неполное: не беднее — берём, беднее — нет; лестница та же
    const poor = ix(5, 50, { health: { fails: ['a'] } });
    const state = { n: 1, next: 500, rules: 'R' };
    assert.deepEqual([go(poor, ix(6, 60), { fails: ['a'], state }).take, go(poor, ix(4, 50), { fails: ['a'], state }).take], [true, false]);
    assert.equal(go(poor, ix(6, 60), { fails: ['a'], state }).state.n, 2);
    // Прежнее принято с этим сбоем: он больше не держит, а новый — держит
    assert.deepEqual([go(poor, ix(5, 50), { fails: ['a'] }).state, go(poor, ix(5, 50), { fails: ['a', 'b'] }).state?.n], [null, 1]);
    // Сбоев было больше, чем помним поимённо: такие же прощаем, другого вида — нет
    const many = ix(5, 50, { health: { fails: Array.from({ length: 30 }, (_, i) => `замер img/pictures/a ${i}.png`), more: 5 } });
    assert.deepEqual([go(many, ix(5, 50), { fails: ['замер img/pictures/b 1.png'] }).state, go(many, ix(0, 50), { fails: ['data/CommonEvents.json EIO'] }).take], [null, false]);
    assert.ok(!/undefined|NaN/.test(go(ix(10, 100), ix(0, 0), { fails: ['a', 'b', 'c', 'd'] }).say));
});

test('самопроверка: повтор ключа, повтор кадра, обложка не из альбома', () => {
    const by = new Map([['x/a#loop', 's1'], ['x/b', 's2']]);
    const albums = [{ key: 'x/a#loop', files: ['1'] }, { key: 'x/a#loop', files: ['2'] }, { key: 'x/a#loop', files: ['3'] }, { key: 'x/b', files: ['4'] }, { key: 'x/b#2', files: ['5'] }, { key: 'x/b', files: ['6'] }];
    assert.equal(uniqueKeys(albums, [by]), 3);
    assert.deepEqual(albums.map((a) => a.key), ['x/a#loop', 'x/a#2#loop', 'x/a#3#loop', 'x/b', 'x/b#2', 'x/b#3']);
    assert.equal(by.get('x/a#3#loop'), 's1');
    const list = [{ key: 'a', files: ['1', '2', '1'] }, { key: 'b', anim: true, files: ['1', '2', '1'] }, { key: 'c', files: ['1', '1'] }];
    assert.equal(uniqueFrames(list, new Map([['c', []]])), 1);
    assert.deepEqual(list.map((a) => a.files.length), [2, 3, 2]);
    const cov = [{ key: 'a', kind: 'cg', files: ['1', '2'], cover: '9' }, { key: 'b', kind: 'cg', files: ['1', '2'], cover: '8' }, { key: 'd', kind: 'dialogue', files: [], cover: '9' }];
    assert.equal(ownCovers(cov, (a) => (a.key === 'a' ? '2' : 'нет такого')), 2);
    assert.deepEqual(cov.map((a) => a.cover), ['2', '1', '9']);
});

test('чтение файлов игры: мелочь проходит со второго раза, «файла нет» и чтение вне сборки — без отметки', async (t) => {
    const root = await world(t);
    const file = (n) => path.join(root, 'G', 'data', n);
    const h = new Health();
    const read = (n) => trouble.watch(h, () => readGameJson(path.join(root, 'G'), file(n)));
    const real = fsp.readFile;
    let once = true;
    const m = t.mock.method(fsp, 'readFile', (f, ...a) => {
        if (String(f).endsWith('Map001.json') && once) { once = false; return Promise.reject(Object.assign(new Error('x'), { code: 'EMFILE' })); }
        return real.call(fsp, f, ...a);
    });
    assert.ok((await read('Map001.json')).events);
    m.mock.restore();
    assert.equal(await read('Map777.json'), null);
    assert.deepEqual([...h.fails], []);
    await fsp.writeFile(file('Map003.json'), '{"a');
    assert.equal(await readGameJson(path.join(root, 'G'), file('Map003.json')), null);
    assert.equal(await read('Map003.json'), null);
    assert.deepEqual([...h.fails], ['data/Map003.json не разобран']);
});
