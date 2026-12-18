const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { monitorEventLoopDelay } = require('perf_hooks');
const { GalleryService } = require('./gallery.js');
const { BuildError } = require('./galleryBuildProc.js');

// Пачка «Скорость 2», часть 2d: оглавление строится в своём процессе (galleryBuildProc.js, galleryBuildChild.js). Игра — синтетическая,
// как в galleryClips.test.js. Медленный разбор — через preload galleryBuildProc.slow.js (крючков в рабочем коде нет)
const SLOW = path.join(__dirname, 'galleryBuildProc.slow.js');
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
const say = (text) => [c(101, ['', 0, 0, 2]), c(401, [text])];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = (t) => { t.mock.method(console, 'log', () => {}); t.mock.method(console, 'warn', () => {}); };
// Отметка мягкой пересборки сцен — как в gallery.js: её поднимают, когда меняется разбор сцен
const SCENES = Number(fs.readFileSync(path.join(__dirname, 'gallery.js'), 'utf8').match(/const SCENES_BUILD = (\d+)/)[1]);
// Отметка альбомов спрайтов у игр без сцен (SHEETS_BUILD) отстаёт от SCENES_BUILD, когда поднимают только разбор сцен
const SHEETS = Number(fs.readFileSync(path.join(__dirname, 'gallery.js'), 'utf8').match(/const SHEETS_BUILD = (\d+)/)[1]);

async function world(t, ids = ['G']) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-proc-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    let uniq = 0;
    const png = () => { const b = Buffer.alloc(200000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(816, 16); b.writeUInt32BE(624, 20); b.writeUInt32BE(++uniq, 100); return b; };
    const pa = (n) => [c(357, ['PictureAnimation', 'INIT', '', { cellNumber: '3', frameNumber: '6', direction: 'number', fade: '0' }]), show(1, `l${n}_00`),
        c(357, ['PictureAnimation', 'START', '', { pictureNumber: '1', loop: 'true', animationType: '0' }]), ...say(`${n}`), c(235, [1])];
    for (const id of ids) {
        const dir = path.join(root, id);
        await fsp.mkdir(path.join(dir, 'img', 'pictures'), { recursive: true });
        await fsp.mkdir(path.join(dir, 'data'), { recursive: true });
        await fsp.mkdir(path.join(dir, 'js'), { recursive: true });
        for (const n of ['l1_00', 'l1_01', 'l1_02', 'l2_00', 'l2_01', 'l2_02']) await fsp.writeFile(path.join(dir, 'img', 'pictures', `${n}.png`), png());
        await fsp.writeFile(path.join(dir, 'js', 'plugins.js'), 'var $plugins = [{"name":"PictureAnimation","status":true,"description":"","parameters":{}}];\n');
        await fsp.writeFile(path.join(dir, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Дом' }]));
        await fsp.writeFile(path.join(dir, 'data', 'Map001.json'), JSON.stringify({ events: [null, { id: 1, name: 'Ночь', pages: [{ list: [...pa(1), ...pa(2), c(0)] }] }] }));
    }
    return root;
}

// Сервис со своим процессом сборки; env — что скажет preload; media — отдельная папка (для сравнения двух путей)
function host(root, { env = {}, media = path.join(root, '_media'), ...opts } = {}) {
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: media });
    svc.useBuildProcess({ execArgv: ['--require', SLOW], env, ...opts });
    svc.prewarm = () => null;
    return svc;
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const leftovers = async (dir) => (await fsp.readdir(dir, { recursive: true }).catch(() => [])).filter((f) => /\.next$/.test(f));

test('Т1: пока строится оглавление, главный поток свободен (< 100 мс), а считает другой процесс', async (t) => {
    quiet(t);
    const root = await world(t);
    const pidFile = path.join(root, 'pids');
    const svc = host(root, { env: { MIMIKIN_TEST_ANALYZE: 'spin:1500', MIMIKIN_TEST_PIDFILE: pidFile } });
    t.after(() => svc.stopBuilds());
    const mon = monitorEventLoopDelay({ resolution: 10 });
    mon.enable();
    const from = Date.now();
    await svc.build('G').promise;
    mon.disable();
    assert.ok(Date.now() - from >= 1500, 'разбор действительно шёл 1,5 с');
    assert.ok(mon.max / 1e6 < 100, `поток стоял ${Math.round(mon.max / 1e6)} мс`);
    const pids = (await fsp.readFile(pidFile, 'utf8')).trim().split('\n').map(Number);
    assert.strictEqual(pids.length, 1);
    assert.notStrictEqual(pids[0], process.pid);
    assert.ok(fs.existsSync(svc.indexPath('G')));
    const index = await svc.cached('G');
    assert.ok(index && index.albums.length > 0);
    assert.strictEqual(index.scenesBuild, SCENES, 'оглавление несёт отметку мягкой пересборки');
});

test('Т2: через процесс — то же, что в процессе API: оглавление и склейки равны, `.next` не остаётся', async (t) => {
    quiet(t);
    const root = await world(t);
    const mediaA = path.join(root, '_a');
    const mediaB = path.join(root, '_b');
    const inProc = new GalleryService();
    inProc.setDependencies({ gamesDir: root, mediaDir: mediaA });
    await inProc.runBuild('G', { done: 0, total: 0 });
    const svc = host(root, { media: mediaB });
    t.after(() => svc.stopBuilds());
    await svc.build('G').promise;
    const read = async (dir, file) => JSON.parse(await fsp.readFile(path.join(dir, 'G', file), 'utf8'));
    const norm = (ix) => { const { builtAt, filesAt, scripts, ...rest } = ix; return JSON.parse(JSON.stringify(rest).replaceAll(/scripts-\d+/g, 'scripts-N')); };
    const a = await read(mediaA, 'gallery.json');
    const b = await read(mediaB, 'gallery.json');
    assert.ok(a.albums.length > 0);
    assert.deepStrictEqual(norm(b), norm(a));
    assert.deepStrictEqual(await read(mediaB, 'gallery-scenes.json').catch(() => null), await read(mediaA, 'gallery-scenes.json').catch(() => null));
    // Карта миниатюр (2e) — у обоих путей, имена те же (отметки разные: файлы записаны в разное время)
    const thumbs = async (dir) => (await read(dir, 'gallery-thumbs.json').catch(() => null))?.t || null;
    assert.strictEqual(!!(await thumbs(mediaA)), fs.existsSync(path.join(mediaA, 'G', 'gallery-scenes.json')));
    assert.deepStrictEqual(await thumbs(mediaB), await thumbs(mediaA));
    assert.deepStrictEqual(await leftovers(mediaB), []);
    // Версия файлов (2g): у новой игры — эта сборка; пометку набора файлов пишет API и по сообщению процесса, отпечаток тот же.
    // Вторая сборка через процесс читает пометку — версия файлов прежняя
    assert.deepStrictEqual([a.filesAt, b.filesAt], [a.builtAt, b.builtAt]);
    const mark = (dir) => read(dir, 'gallery-files.json');
    assert.deepStrictEqual(await mark(mediaB), { at: b.builtAt, print: (await mark(mediaA)).print });
    await sleep(5);
    await svc.build('G').promise;
    const again = await read(mediaB, 'gallery.json');
    assert.notStrictEqual(again.builtAt, b.builtAt);
    assert.strictEqual(again.filesAt, b.builtAt);
});

test('Т3: сборка упала (abort) — null, сервер жив, пауза: новый опрос не запускает процесс; после паузы и по «Повторить» — строит снова', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = host(root, { env: { MIMIKIN_TEST_ANALYZE: 'abort' } });
    t.after(() => svc.stopBuilds());
    assert.strictEqual(await svc.build('G').promise, null);
    assert.strictEqual(svc.buildFails.get('G').kind, 'oom');
    assert.strictEqual(svc.buildHost.started, 1);
    // Окно спрашивает раз в секунду: второй опрос — ошибка с кодом, процесса нет
    await assert.rejects(() => svc.state('G'), (e) => e.status === 503 && e.reason === 'gallery-build-failed');
    assert.strictEqual(svc.buildHost.started, 1);
    // «Повторить» сразу после сбоя паузу не снимает (сбой был только что)
    await assert.rejects(() => svc.state('G', { retry: true }), (e) => e.reason === 'gallery-build-failed');
    assert.strictEqual(svc.buildHost.started, 1);
    // Через 30 с «Повторить» снимает паузу — одна новая попытка
    const now = Date.now();
    t.mock.method(Date, 'now', () => now + 31e3);
    const st = await svc.state('G', { retry: true });
    assert.strictEqual(st.state, 'building');
    assert.strictEqual(svc.buildHost.started, 2);
    await svc.building.get('G')?.promise;
    t.mock.restoreAll();
    quiet(t);
    // Пауза вышла сама
    svc.failBackoff = [50];
    svc.buildFails.get('G').at = Date.now() - 60;   // отметку сбоя ставили под подменой часов — переставим на настоящее время
    svc.buildHost.extraEnv = {};
    const again = await svc.state('G');
    assert.strictEqual(again.state, 'building');
    assert.strictEqual(svc.buildHost.started, 3);
    assert.ok(await svc.build('G').promise);
    assert.strictEqual(svc.buildFails.has('G'), false, 'удача сбрасывает паузу');
});

test('Т4: процесс молчит дольше quietMs — убит (kind timeout), место свободно: следующая сборка проходит', async (t) => {
    quiet(t);
    const root = await world(t, ['G', 'H']);
    const pidFile = path.join(root, 'pids');
    const svc = host(root, { quietMs: 400, env: { MIMIKIN_TEST_ANALYZE: 'forever', MIMIKIN_TEST_PIDFILE: pidFile } });
    t.after(() => svc.stopBuilds());
    assert.strictEqual(await svc.build('G').promise, null);
    assert.strictEqual(svc.buildFails.get('G').kind, 'timeout');
    const [pid] = (await fsp.readFile(pidFile, 'utf8')).trim().split('\n').map(Number);
    assert.strictEqual(alive(pid), false);
    svc.buildHost.extraEnv = {};
    assert.ok(await svc.build('H').promise);
});

test('Т5: stopBuilds убивает процесс за секунду без паузы; под --watch процесс не шлёт watch:require', async (t) => {
    quiet(t);
    const root = await world(t);
    const pidFile = path.join(root, 'pids');
    const was = process.env.WATCH_REPORT_DEPENDENCIES;
    process.env.WATCH_REPORT_DEPENDENCIES = '1';
    t.after(() => { if (was === undefined) delete process.env.WATCH_REPORT_DEPENDENCIES; else process.env.WATCH_REPORT_DEPENDENCIES = was; });
    const svc = host(root, { env: { MIMIKIN_TEST_ANALYZE: 'spin:5000', MIMIKIN_TEST_PIDFILE: pidFile } });
    const job = svc.build('G');
    await sleep(500);
    const [pid] = (await fsp.readFile(pidFile, 'utf8')).trim().split('\n').map(Number);
    assert.ok(alive(pid));
    const stopAt = Date.now();
    svc.stopBuilds();
    assert.strictEqual(await job.promise, null);
    assert.ok(Date.now() - stopAt < 1000);
    assert.strictEqual(alive(pid), false);
    assert.strictEqual(svc.buildFails.size, 0, 'остановка — не сбой');
    assert.strictEqual(svc.buildHost.watchMessages, 0);
    // Дорожка проверки: без вычистки env такой процесс сообщал бы о каждом require
    const { fork } = require('child_process');
    const probe = fork(path.join(__dirname, 'galleryBuildProc.slow.js'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: process.env });
    let heard = 0;
    probe.on('message', (m) => { if (m && 'watch:require' in m) heard++; });
    await new Promise((r) => probe.once('exit', r));
    assert.ok(heard > 0, 'в этом окружении watch:require действительно приходит, если env не вычистить');
});

test('Т6: build и сразу forget — null, оглавления и `.next` нет, процесс отменён', async (t) => {
    quiet(t);
    const root = await world(t);
    const svc = host(root, { env: { MIMIKIN_TEST_ANALYZE: 'spin:800' } });
    t.after(() => svc.stopBuilds());
    const job = svc.build('G');
    svc.forget('G');
    assert.strictEqual(await job.promise, null);
    assert.strictEqual(svc.buildHost.started, 1);
    assert.strictEqual(svc.buildHost.current, null);
    assert.strictEqual(fs.existsSync(svc.indexPath('G')), false);
    assert.deepStrictEqual(await leftovers(path.join(root, '_media')), []);
    assert.strictEqual(svc.buildFails.size, 0);
});

test('Т8: одна сборка — один процесс (второй рождается после выхода первого); у всех нитей nice 10', async (t) => {
    quiet(t);
    const root = await world(t, ['A', 'B']);
    const svc = host(root, { env: { MIMIKIN_TEST_ANALYZE: 'spin:1200' } });
    t.after(() => svc.stopBuilds());
    const a = svc.build('A');
    const b = svc.build('B', { background: true });
    await sleep(700);
    if (process.platform === 'linux') {
        const pid = svc.buildHost.current.pid;
        const nices = [];
        for (const tid of fs.readdirSync(`/proc/${pid}/task`)) {
            const stat = fs.readFileSync(`/proc/${pid}/task/${tid}/stat`, 'utf8');
            nices.push(Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[16]));
        }
        assert.ok(nices.length > 0 && nices.every((n) => n === 10), `nice нитей: ${nices}`);
    }
    await Promise.all([a.promise, b.promise]);
    assert.strictEqual(svc.buildHost.started, 2);
    assert.strictEqual(svc.buildHost.peakAlive, 1);
    assert.ok(fs.existsSync(svc.indexPath('A')) && fs.existsSync(svc.indexPath('B')));
});

test('Вытеснение: человек открыл игру без оглавления — фоновая сборка в процессе отменяется и встаёт в очередь снова', async (t) => {
    quiet(t);
    const root = await world(t, ['A', 'B']);
    const svc = host(root, { env: { MIMIKIN_TEST_ANALYZE: 'spin:6000' } });
    t.after(() => svc.stopBuilds());
    svc.humanQuietMs = 0;
    svc.refreshPauseMs = 0;
    const bg = svc.build('A', { background: true });
    await sleep(500);
    assert.strictEqual(svc.buildHost.started, 1);
    // Человеку фон не нужен: B не должна ждать 6 с чужого разбора
    svc.buildHost.extraEnv = {};
    const from = Date.now();
    const human = svc.build('B');
    assert.ok(await human.promise);
    assert.ok(Date.now() - from < 4000, `человек ждал ${Date.now() - from} мс`);
    assert.strictEqual(await bg.promise, null);
    assert.strictEqual(svc.buildFails.size, 0, 'вытеснение — не сбой, пауза не нужна');
    // Фон вернулся в очередь и дособрал (уже без замедления)
    const end = Date.now() + 15000;
    while (!fs.existsSync(svc.indexPath('A')) && Date.now() < end) await sleep(100);
    assert.ok(fs.existsSync(svc.indexPath('A')), 'вытесненная сборка выполнена позже');
    assert.deepStrictEqual(await leftovers(path.join(root, '_media')), []);
});

test('Вытеснение: фон не вытесняет фон, человек не вытесняет человека', async (t) => {
    quiet(t);
    const root = await world(t, ['A', 'B']);
    const svc = host(root, { env: { MIMIKIN_TEST_ANALYZE: 'spin:900' } });
    t.after(() => svc.stopBuilds());
    const first = svc.build('A');
    await sleep(300);
    const second = svc.build('B');
    assert.ok(await first.promise, 'первый человек дособрал');
    assert.ok(await second.promise);
    assert.strictEqual(svc.buildHost.started, 2);
    const bg1 = svc.build('A', { background: true });
    assert.strictEqual(bg1.failed, undefined);
});

test('Мягкая пересборка: оглавление со сценами без отметки устарело, только когда включена сборка в процессе', async (t) => {
    const root = await world(t);
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    const old = { v: 42, builtAt: 1, clipCuts: 1, scripts: 'scripts-1', albums: [] };
    // В процессе API (откат GALLERY_BUILD_CHILD=0) такая пересборка держала бы сервер десятки секунд — отметки нет
    assert.strictEqual(await svc.kindStale('G', old), false);
    svc.buildHost = {};
    assert.strictEqual(await svc.kindStale('G', old), true);
    assert.strictEqual(await svc.kindStale('G', { ...old, scenesBuild: SCENES }), false);
    assert.strictEqual(await svc.kindStale('G', { ...old, scenesBuild: SCENES - 1 }), true, 'собрано до прошлой правки разбора сцен');
    assert.strictEqual(await svc.kindStale('G', { ...old, scripts: undefined }), false, 'без сцен пересобирать нечего');
    // Без сцен, но с плагином кадров листа: альбомы спрайтов на его листах появились с отметкой SHEETS_BUILD — раз заново
    const pj = path.join(root, 'G', 'js', 'plugins.js');
    await fsp.writeFile(pj, 'var $plugins = [{"name":"MoreCharacterFrames","status":true,"description":"","parameters":{}}];\n');
    await fsp.utimes(pj, 1e6, 1e6);
    assert.strictEqual(await svc.kindStale('G', { ...old, scripts: undefined }), true, 'плагин кадров, собрано до альбомов на его листах');
    assert.strictEqual(await svc.kindStale('G', { ...old, scripts: undefined, scenesBuild: SHEETS - 1 }), true, 'собрано с прошлой отметкой');
    assert.strictEqual(await svc.kindStale('G', { ...old, scripts: undefined, scenesBuild: SHEETS }), false);
    assert.strictEqual(await svc.kindStale('G', { ...old, scripts: undefined, scenesBuild: SCENES }), false, 'новая отметка разбора сцен игре без сцен не нужна');
    // Ответ о плагине — из памяти, пока plugins.js тот же по времени и размеру: игра без плагина отметку не получает, и её файл
    // иначе разбирался бы при каждом чтении оглавления
    await fsp.writeFile(pj, (await fsp.readFile(pj, 'utf8')).replace('MoreCharacterFrames', 'MoreCharacterFramez'));
    await fsp.utimes(pj, 1e6, 1e6);
    assert.strictEqual(await svc.kindStale('G', { ...old, scripts: undefined }), true, 'тот же plugins.js второй раз не читается');
    await fsp.writeFile(pj, 'var $plugins = [{"name":"MoreCharacterFrames","status":false,"description":"","parameters":{}}];\n');
    assert.strictEqual(await svc.kindStale('G', { ...old, scripts: undefined }), false, 'выключенный плагин — не в счёт (файл сменился — прочитан заново)');
    svc.buildHost = null;
    await fsp.writeFile(path.join(root, 'G', 'js', 'plugins.js'), 'var $plugins = [{"name":"GALV_CharacterFrames","status":true,"description":"","parameters":{}}];\n');
    assert.strictEqual(await svc.kindStale('G', { ...old, scripts: undefined }), false, 'в процессе API — без мягкой пересборки');
});

test('Отметка сцен поднята: прежние оглавление и склейки отдаются сразу, пересборка — по одной, в своём процессе и только в тишине', async (t) => {
    quiet(t);
    const root = await world(t, ['A', 'B']);
    const media = path.join(root, '_media');
    // Галереи, собранные прежним разбором сцен: оглавление, склейки и сценарии на диске, отметка — прошлая. Сценарии — подложенные:
    // для очереди важно только, что они есть (index.scripts)
    const before = host(root);
    await before.build('A').promise;
    await before.build('B').promise;
    before.stopBuilds();
    const old = {};
    for (const id of ['A', 'B']) {
        const ix = JSON.parse(await fsp.readFile(before.indexPath(id), 'utf8'));
        assert.ok(ix.albums.length > 0);
        ix.scripts = 'scripts-1';
        ix.scenesBuild = SCENES - 1;
        await fsp.mkdir(path.join(media, id, ix.scripts), { recursive: true });
        await fsp.writeFile(path.join(media, id, ix.scripts, 'scene.json'), '{"steps":[]}');
        await fsp.writeFile(before.indexPath(id), JSON.stringify(ix));
        old[id] = { builtAt: ix.builtAt, albums: ix.albums.length, scenes: await fsp.readFile(before.scenesPath(id), 'utf8').catch(() => null) };
    }
    const oldScripts = (id) => fs.existsSync(path.join(media, id, 'scripts-1', 'scene.json'));
    // Откат (GALLERY_BUILD_CHILD=0): отметку не видно и сборок нет — массовая пересборка в процессе API держала бы сервер
    const inProc = new GalleryService();
    inProc.setDependencies({ gamesDir: root, mediaDir: media });
    let inProcBuilds = 0;
    inProc.runBuild = async () => { inProcBuilds++; return null; };
    assert.strictEqual(await inProc.isStale('A'), false);
    assert.deepStrictEqual(inProc.refreshQueue, []);

    // Сервер с процессом сборки (разбор сцен занимает поток процесса на 1 с); люди рядом
    const svc = host(root, { env: { MIMIKIN_TEST_ANALYZE: 'spin:1000' } });
    t.after(() => svc.stopBuilds());
    svc.cast = async () => null;
    svc.sceneLangs = async () => null;
    svc.humanQuietMs = 300;
    svc.refreshPauseMs = 20;
    svc.noteHuman();
    const st = await svc.state('A');
    assert.strictEqual(st.state, 'ready', 'человек получает прежнюю галерею сразу, без «собирается»');
    assert.strictEqual(st.albums.length, old.A.albums);
    assert.strictEqual(svc.buildHost.started, 0, 'ответ не ждал сборки');
    assert.ok(await svc.builtAtOf('A'), 'лента видит галерею (версия оглавления та же)');
    await svc.cached('B');   // как подготовка после старта: читает оглавления всех игр
    assert.deepStrictEqual(svc.refreshQueue.concat(svc.refreshCurrent || []).sort(), ['A', 'B']);
    // Пока люди спрашивают сервер — ни одного процесса, склейки прежние
    const busyTill = Date.now() + 800;
    while (Date.now() < busyTill) { svc.noteHuman(); await sleep(50); }
    assert.strictEqual(svc.buildHost.started, 0, 'пока люди рядом, фон не строит');
    assert.strictEqual(await fsp.readFile(svc.scenesPath('A'), 'utf8').catch(() => null), old.A.scenes);
    assert.ok(oldScripts('A') && oldScripts('B'), 'прежние сценарии на месте, пока новые не готовы');
    // Тишина: обе пересобраны, по одной, в своём процессе; главный поток свободен
    const mon = monitorEventLoopDelay({ resolution: 10 });
    mon.enable();
    const fresh = async (id) => JSON.parse(await fsp.readFile(svc.indexPath(id), 'utf8')).scenesBuild === SCENES;
    const stop = Date.now() + 30000;
    while (!((await fresh('A')) && (await fresh('B'))) && Date.now() < stop) await sleep(100);
    mon.disable();
    assert.ok((await fresh('A')) && (await fresh('B')), 'обе галереи пересобраны с новой отметкой');
    assert.strictEqual(svc.buildHost.started, 2);
    assert.strictEqual(svc.buildHost.peakAlive, 1, 'не больше одной сборки разом');
    assert.ok(mon.max / 1e6 < 100, `поток стоял ${Math.round(mon.max / 1e6)} мс`);
    for (const id of ['A', 'B']) {
        assert.notStrictEqual((await svc.cached(id)).builtAt, old[id].builtAt);
        assert.strictEqual(await svc.isStale(id), false);
        assert.strictEqual(oldScripts(id), false, 'прежние сценарии убраны после записи нового оглавления');
    }
    assert.deepStrictEqual(svc.refreshQueue, []);
    assert.deepStrictEqual(await leftovers(media), []);
    assert.strictEqual(inProcBuilds, 0);
});

test('Пересборка по отметке: нехватка памяти три раза подряд — сама больше не пробует до перезапуска; после перезапуска игра снова в очереди и пересобирается', async (t) => {
    quiet(t);
    const root = await world(t);
    // Галерея, собранная прежним разбором сцен (как в тесте выше): отметка прошлая, сценарии на диске
    const before = host(root);
    await before.build('G').promise;
    before.stopBuilds();
    const ix = JSON.parse(await fsp.readFile(before.indexPath('G'), 'utf8'));
    ix.scripts = 'scripts-1';
    ix.scenesBuild = SCENES - 1;
    await fsp.mkdir(path.join(root, '_media', 'G', ix.scripts), { recursive: true });
    await fsp.writeFile(path.join(root, '_media', 'G', ix.scripts, 'scene.json'), '{"steps":[]}');
    await fsp.writeFile(before.indexPath('G'), JSON.stringify(ix));
    const calm = (svc) => { svc.humanQuietMs = 0; svc.refreshPauseMs = 0; svc.cast = async () => null; svc.sceneLangs = async () => null; return svc; };
    // Процесс сборки падает, как при нехватке кучи; пауза после сбоя — 1 мс, чтобы попытки шли сразу
    const svc = calm(host(root, { env: { MIMIKIN_TEST_ANALYZE: 'abort' } }));
    t.after(() => svc.stopBuilds());
    svc.failBackoff = [1];
    assert.strictEqual(await svc.isStale('G'), true);
    const settle = async () => { const stop = Date.now() + 20000; while (svc.refreshRunning && Date.now() < stop) await sleep(20); };
    await settle();
    for (let i = 0; i < 4; i++) { await sleep(5); svc.refresh('G'); await settle(); }
    assert.strictEqual(svc.buildHost.started, 3, 'после третьей нехватки памяти процесс больше не запускается');
    assert.strictEqual(svc.buildFails.get('G').oom, 3);
    assert.strictEqual(svc.failWait('G'), Infinity);
    assert.ok(console.warn.mock.calls.some((c) => /3 раза подряд — сама больше не пробует до перезапуска/.test(c.arguments[0])));
    // Прежняя галерея работает всё это время
    assert.strictEqual((await svc.state('G')).state, 'ready');
    // Другой сбой между нехватками счёт подряд обнуляет
    svc.buildFailed('X', new BuildError('oom', 'heap'));
    svc.buildFailed('X', new BuildError('timeout', ''));
    svc.buildFailed('X', new BuildError('oom', 'heap'));
    assert.strictEqual(svc.buildFails.get('X').oom, 1);
    assert.notStrictEqual(svc.failWait('X'), Infinity);
    // Перезапуск: памяти о сбоях нет — игра снова в очереди (подготовка читает оглавления) и пересобирается
    svc.stopBuilds();
    const next = calm(host(root));
    t.after(() => next.stopBuilds());
    await next.cached('G');
    assert.ok(next.refreshQueue.concat(next.refreshCurrent || []).includes('G'));
    const stop = Date.now() + 30000;
    while (JSON.parse(await fsp.readFile(next.indexPath('G'), 'utf8')).scenesBuild !== SCENES && Date.now() < stop) await sleep(100);
    assert.strictEqual(JSON.parse(await fsp.readFile(next.indexPath('G'), 'utf8')).scenesBuild, SCENES);
});

test('Хозяин: пути из сообщений процесса не принимаются, неизвестные сообщения пропускаются', async (t) => {
    quiet(t);
    const root = await world(t);
    const stub = path.join(root, 'stub.js');
    // Процесс-подделка: шлёт чужое сообщение и «done» с путём, потом выходит чисто
    await fsp.writeFile(stub, `process.on('message', () => { process.send({ type: 'strange', x: 1 }); process.send({ type: 'done', scenes: 'none', floorKeys: null, builtAt: 1, counts: {}, albums: 0, scripts: '', path: '/etc/passwd' }, () => process.exit(0)); }); process.send({ type: 'ready' });`);
    const { BuildProcess } = require('./galleryBuildProc.js');
    const host1 = new BuildProcess({ dirs: () => ({ gamesDir: root, mediaDir: root }), file: stub });
    const r = await host1.build('G', {});
    assert.strictEqual(r.type, 'done');
    assert.ok(Number.isInteger(r.pid) && r.pid !== process.pid);
    // commitIndex берёт имя файла из pid хозяина
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: root });
    assert.ok(svc.indexNext('G', r.pid).endsWith(`.${r.pid}.next`));
});

test('fork не удался (нет pid, только error): build() решается ошибкой start, место не занято', async (t) => {
    const cp = require('child_process');
    const { EventEmitter } = require('events');
    const real = cp.fork;
    const key = require.resolve('./galleryBuildProc.js');
    cp.fork = () => { const e = new EventEmitter(); setImmediate(() => e.emit('error', new Error('spawn EAGAIN'))); return e; };
    delete require.cache[key];
    t.after(() => { cp.fork = real; delete require.cache[key]; });
    const { BuildProcess } = require('./galleryBuildProc.js');
    const bp = new BuildProcess({ dirs: () => ({ gamesDir: '/x', mediaDir: '/x' }), log: () => {} });
    await assert.rejects(bp.build('G'), (e) => e.kind === 'start');
    assert.equal(bp.alive, 0);
    assert.equal(bp.current, null);
});

test('Вытеснение: requeue повторяет сборку с условием исходного вызова (распознавание строит и при свежем оглавлении)', async (t) => {
    quiet(t);
    const svc = new GalleryService();
    const got = [];
    svc.buildQuiet = async (id, needed) => { got.push(needed); };
    const own = async () => true;
    svc.requeue('G', own);
    svc.requeue('G');
    assert.equal(got[0], own);
    assert.notEqual(got[1], own);
});
