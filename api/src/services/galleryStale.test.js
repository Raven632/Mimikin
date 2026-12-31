// Уборка ничьих картинок галереи (galleryStale.js): живые файлы кладёт сама галерея теми же ответами, что и людям, и ни один из них в список
// попасть не должен. Игра и картинки — нарисованные ffmpeg, оглавление — настоящей сборки, дополненное склейками
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { GalleryService } = require('./gallery.js');
const mapFloor = require('./mapFloor.js');
const stale = require('./galleryStale.js');

const noFfmpeg = spawnSync('ffmpeg', ['-version']).status !== 0 && 'нет ffmpeg';
const vpx = !noFfmpeg && /libvpx\b/.test(String(spawnSync('ffmpeg', ['-hide_banner', '-encoders']).stdout));
const ff = (...args) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]); assert.equal(r.status, 0, String(r.stderr)); };
const hash = (x) => crypto.createHash('sha1').update(x).digest('hex');
const OLD = Date.now() - stale.OLD_MS - 3600e3;
const CG = ['one', 'crop', 'half', 'twice', 'room', 'bigroom', 'cell0', 'cell1'];

// Имена, которых никто не ждёт: вид настоящий, а слоёв таких нет
const ghost = { scenes: (n) => `${hash(`ghost${n}`).slice(0, 24)}.webp`, gallery: (n) => `${hash(`ghost${n}`).slice(0, 20)}.webp` };

async function rig(t, { id = 'G' } = {}) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-stale-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const said = [];
    t.mock.method(console, 'log', (m) => said.push(String(m)));
    t.mock.method(console, 'warn', () => {});
    const games = path.join(root, 'games'), game = path.join(games, id), media = path.join(root, '_media', id);
    for (const d of ['img/pictures', 'img/spine', 'live2d/m', 'movies', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
    const at = (rel) => path.join(game, rel);
    for (const [rel, s] of [['img/pictures/a.png', '160x120'], ['img/pictures/b.png', '80x60'], ['img/pictures/look.png', '100x60'], ['img/pictures/sheet.png', '120x40'], ['img/spine/girl.png', '64x64'], ['live2d/m/tex.png', '64x48']]) {
        ff('-f', 'lavfi', '-i', `testsrc2=s=${s}:d=1`, '-frames:v', '1', at(rel));
    }
    if (vpx) ff('-f', 'lavfi', '-i', 'color=c=red@0.5:s=64x48:d=0.2:r=10,format=yuva420p', '-c:v', 'libvpx', '-auto-alt-ref', '0', at('movies/clip.webm'));
    await fsp.writeFile(at('data/System.json'), JSON.stringify({ advanced: { screenWidth: 160, screenHeight: 120 } }));
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: games, mediaDir: path.join(root, '_media') });
    svc.vision = { available: false, version: 'v', score: async () => 0.9 };
    svc.prewarm = () => null;
    await svc.runBuild(id, { done: 0, total: 0 });
    const built = JSON.parse(await fsp.readFile(svc.indexPath(id), 'utf8'));

    // Склейки: обычная, врезка, в полтора и два раза крупнее экрана, с полом из карты (обычным и двойным), кадры листа
    const L = (name, extra = {}) => ({ rel: `img/pictures/${name}.png`, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
    const h = Object.fromEntries(CG.map((n) => [n, hash(n).slice(0, 20)]));
    const floor = { room: hash('floor1').slice(0, 20), bigroom: hash('floor2').slice(0, 20) };
    const all = {
        [h.one]: [L('a'), L('b', { x: 20, y: 10, op: 128 })],
        [h.crop]: [L('a', { crop: [10, 10, 60, 40] })],
        [h.half]: [L('a', { x: 7 }), L('b', { x: 3.3, y: 1 })],
        [h.twice]: [L('a', { x: 5 }), L('b')],
        [h.room]: [L('b', { x: 1 })],
        [h.bigroom]: [L('b', { x: 2 })],
        [h.cell0]: [L('sheet', { cell: { i: 0, n: 3, dir: 'h' } })],
        [h.cell1]: [L('sheet', { cell: { i: 1, n: 3, dir: 'h' } })],
        '~hires': { [h.half]: 1.5, [h.twice]: 2, [h.bigroom]: 1.5 },
        '~floors': Object.fromEntries(Object.entries(floor).map(([n, key], i) => [h[n], { key, map: { id: i + 1 } }])),
    };
    const files = CG.map((n) => `@cg/${h[n]}`);
    const index = {
        ...built, screen: { w: 160, h: 120 }, scenesPrint: 'x', health: undefined, retryAt: undefined,
        albums: [{ key: 'scenes/s', kind: 'cg', files: files.slice(0, 6) }, { key: 'pics', kind: 'cg', files: ['img/pictures/a.png'] }, ...(vpx ? [{ key: 'clips', kind: 'video', files: ['movies/clip.webm'] }] : [])],
        parts: ['img/pictures/b.png', 'img/pictures/sheet.png', ...files.slice(6)], spineFiles: ['img/spine/girl.png'], live2dFiles: ['live2d/m/tex.png'], looks: { files: ['img/pictures/look.png'] },
    };
    const write = async (dir, ix, sc) => {
        // Отпечаток — от этих описаний, как у сборки; строкой передают нарочно чужие и битые
        if (sc && typeof sc !== 'string' && ix.scenesPrint) ix = { ...ix, scenesPrint: stale.printOf(JSON.stringify(sc), ix.screen) };
        await fsp.mkdir(dir, { recursive: true });
        await fsp.writeFile(path.join(dir, 'gallery.json'), typeof ix === 'string' ? ix : JSON.stringify(ix));
        if (sc) await fsp.writeFile(path.join(dir, 'gallery-scenes.json'), typeof sc === 'string' ? sc : JSON.stringify(sc));
        else await fsp.rm(path.join(dir, 'gallery-scenes.json'), { force: true });
        svc.memo.delete(id); svc.sceneMemo?.delete(id); svc.thumbMemo?.delete(id);
    };
    await write(media, index, all);
    // Карт у игры нет: пол «рисует» подмена — под тем именем, какое даёт mapFloor
    await fsp.mkdir(path.join(media, 'maps'), { recursive: true });
    const keyOf = (n) => [floor.room, floor.bigroom][n - 1];
    t.mock.method(mapFloor, 'openGame', async () => ({}));
    t.mock.method(mapFloor, 'renderFloor', async (g, spec, screen, dir, { scale = 1 } = {}) => {
        const file = mapFloor.floorFile(dir, keyOf(spec.id), scale);
        if (!fs.existsSync(file)) ff('-f', 'lavfi', '-i', `color=c=green:s=${160 * scale}x${120 * scale}`, '-frames:v', '1', file);
        return { file, key: keyOf(spec.id), cached: true };
    });
    const names = (kind) => fsp.readdir(path.join(media, kind)).catch(() => []);
    // Файл в кэше: старый (дольше срока) или нет
    const put = async (kind, name, when = OLD) => {
        const f = path.join(media, kind, name);
        await fsp.mkdir(path.dirname(f), { recursive: true });
        await fsp.writeFile(f, 'x');
        await fsp.utimes(f, when / 1000, when / 1000);
        return name;
    };
    const age = async (when = OLD) => { for (const k of ['scenes', 'gallery']) for (const n of await names(k)) await fsp.utimes(path.join(media, k, n), when / 1000, when / 1000); };
    // Спросить всё, что есть в оглавлении, как спрашивают люди: миниатюра каждого файла и картинка каждой склейки
    const serve = async (ix = index) => {
        svc.memo.delete(id);
        for (const rel of [...ix.albums.flatMap((a) => a.files), ...ix.parts, ...ix.spineFiles, ...ix.live2dFiles, ...ix.looks.files]) {
            assert.ok(await svc.thumb(id, rel), `миниатюра ${rel}`);
            if (rel.startsWith('@cg/')) assert.ok(await svc.image(id, rel), `склейка ${rel}`);
        }
    };
    const find = () => stale.find(svc, id);
    return { root, games, game, media, svc, index, all, h, files, write, names, put, age, serve, find, said, id };
}

const none = (r) => assert.deepEqual([r.why, r.scenes, r.gallery, r.was], [undefined, [], [], false]);

test('ничьи картинки: всё, что галерея отдаёт по адресам, — живое; ничьи — только лишние старые файлы галереи', { skip: noFfmpeg, timeout: 120e3 }, async (t) => {
    const r = await rig(t);
    await r.serve();
    // Тот же кадр в другой раз остаётся без пола (карту не нарисовать) — у него и файл, и миниатюра свои
    const before = [(await r.names('scenes')).length, (await r.names('gallery')).length];
    mapFloor.renderFloor.mock.mockImplementation(async () => { throw new Error('лист битый'); });
    for (const n of ['room', 'bigroom']) { await r.svc.image(r.id, `@cg/${r.h[n]}`); await r.svc.thumb(r.id, `@cg/${r.h[n]}`); }
    const made = { scenes: await r.names('scenes'), gallery: await r.names('gallery') };
    assert.equal(before[0], CG.length, 'склейка на кадр');
    assert.equal(made.scenes.length, CG.length + 2, 'и две без пола');
    assert.ok(made.gallery.length > before[1], 'миниатюры без пола — тоже отдельные');
    await r.age();
    none(await r.find());
    const extra = { scenes: [], gallery: [] };
    for (const kind of ['scenes', 'gallery']) for (const n of [1, 2]) extra[kind].push(await r.put(kind, ghost[kind](n)));
    // Чужое и недописанное — не наше дело
    for (const kind of ['scenes', 'gallery']) for (const n of ['readme.txt', '1-a.src', `${ghost[kind](3)}.1.tmp`]) await r.put(kind, n);
    const got = await r.find();
    assert.deepEqual([got.scenes.sort(), got.gallery.sort()], [extra.scenes.sort(), extra.gallery.sort()]);
    assert.deepEqual(got.bytes, { scenes: 2, gallery: 2, was: 0 });
});

test('ничьи картинки: каждый вид ссылки держит свой файл — убрали ссылку, файл стал ничьим', { skip: noFfmpeg, timeout: 120e3 }, async (t) => {
    const r = await rig(t);
    await r.serve();
    await r.age();
    const thumb = async (rel) => { await r.write(r.media, r.index, r.all); return path.basename(await r.svc.thumbOf(r.id, rel)); };
    if (vpx) assert.notEqual(await thumb('movies/clip.webm'), path.basename(r.svc.thumbPath(r.id, 'movies/clip.webm')), 'у прозрачного ролика имя своё');
    const without = async (change) => { const ix = structuredClone(r.index); change(ix); await r.write(r.media, ix, r.all); return (await r.find()).gallery; };
    for (const [what, rel, change] of [
        ['альбом', 'img/pictures/a.png', (ix) => ix.albums.splice(1, 1)],
        ['слой склейки вне альбомов', 'img/pictures/b.png', (ix) => ix.parts.shift()],
        ['текстура Spine', 'img/spine/girl.png', (ix) => { ix.spineFiles = []; }],
        ['текстура Live2D', 'live2d/m/tex.png', (ix) => { ix.live2dFiles = []; }],
        ['лист облика', 'img/pictures/look.png', (ix) => { ix.looks = null; }],
        ...(vpx ? [['ролик с прозрачностью', 'movies/clip.webm', (ix) => ix.albums.pop()]] : []),
    ]) {
        const own = await thumb(rel);
        assert.deepEqual(await without(change), [own], what);
    }
    // Склейка держится за описание кадра, и пока оно есть — неважно, в альбоме она, в сценарии или только в частях
    for (const n of CG) {
        const all = structuredClone(r.all);
        delete all[r.h[n]];
        await r.write(r.media, r.index, all);
        const got = await r.find();
        assert.deepEqual([got.scenes.length, got.gallery.length], [1, 1], `кадр ${n}`);
    }
});

test('ничьи картинки: моложе 14 дней остаются, даже если на них никто не указывает', { skip: noFfmpeg }, async (t) => {
    const r = await rig(t);
    const old = await r.put('scenes', ghost.scenes(1), OLD);
    await r.put('scenes', ghost.scenes(2), Date.now() - stale.OLD_MS + 3600e3);
    await r.put('gallery', ghost.gallery(2), Date.now());
    const got = await r.find();
    assert.deepEqual([got.scenes, got.gallery], [[old], []]);
});

test('ничьи картинки: прежнее оглавление (was) держит свои кадры, пока лежит; старше 14 дней — ничьё вместе с ними, у обедневшей галереи — нет', { skip: noFfmpeg, timeout: 120e3 }, async (t) => {
    const r = await rig(t);
    await r.serve();
    await r.age();
    const was = r.svc.wasPath(r.id);
    await r.write(was, r.index, r.all);
    // Нынешнее оглавление про кадр «one» и картинку a.png уже не знает
    const all = structuredClone(r.all);
    delete all[r.h.one];
    const now = structuredClone(r.index);
    now.albums = [{ key: 'scenes/s', kind: 'cg', files: r.files.slice(1, 6) }, ...now.albums.slice(2)];
    await r.write(r.media, now, all);
    none(await r.find());
    await fsp.utimes(was, OLD / 1000, OLD / 1000);
    const got = await r.find();
    assert.deepEqual([got.scenes.length, got.gallery.length, got.was], [1, 2, true]);
    assert.ok(got.bytes.was > 0);
    await r.write(r.media, { ...now, health: { less: { scenes: 3 } } }, all);
    none(await r.find());
    // Свежая копия не читается — что она держит, неизвестно
    await fsp.writeFile(path.join(was, 'gallery.json'), '{');
    await fsp.utimes(was, new Date(), new Date());
    assert.deepEqual(await r.find(), { why: 'не читается' });
});

test('ничьи картинки: оглавления нет, оно битое, старыми правилами, ждёт повтора или без описаний склеек — игру не трогаем', { skip: noFfmpeg }, async (t) => {
    const r = await rig(t);
    await r.put('scenes', ghost.scenes(1));
    const why = async () => (await r.find()).why;
    assert.equal(await why(), undefined);
    for (const mark of ['v', 'clipCuts', 'scenesBuild', 'rulesBuild']) {
        await r.write(r.media, { ...r.index, [mark]: r.index[mark] - 1 }, r.all);
        assert.equal(await why(), 'собрана старыми правилами', mark);
    }
    await r.write(r.media, { ...r.index, codeCg: -1 }, r.all);
    assert.equal(await why(), 'собрана старыми правилами', 'codeCg');
    await r.write(r.media, r.index, null);
    assert.equal(await why(), 'не читается', 'описаний склеек нет');
    await r.write(r.media, { ...r.index, scenesPrint: '' }, '{"a":');
    assert.equal(await why(), 'не читается', 'описания битые');
    await r.write(r.media, r.index, '{}');
    assert.equal(await why(), 'не читается', 'описания целые, но от другой сборки');
    await r.write(r.media, { ...r.index, retryAt: Date.now() + 1e6 }, r.all);
    assert.equal(await why(), 'ждёт повтора сборки');
    await r.write(r.media, r.index, r.all);
    await fsp.writeFile(r.svc.retryPath(r.id), '{}');
    assert.equal(await why(), 'ждёт повтора сборки', 'срок повтора — файлом');
    await fsp.rm(r.svc.retryPath(r.id));
    await r.write(r.media, '{"albums":[', r.all);
    assert.equal(await why(), 'нет оглавления', 'битое');
    await fsp.rm(r.svc.indexPath(r.id));
    assert.equal(await why(), 'нет оглавления');
});

test('ничьи картинки, проход: по умолчанию стирает ничьё, живое на месте, в журнал — одна строка; on: false — только считает; строящиеся, ждущие пересборки и игры без папки пропускает', { skip: noFfmpeg, timeout: 120e3 }, async (t) => {
    const r = await rig(t);
    const { svc, id } = r;
    svc.quietTurn = async () => true;
    await r.serve();
    await r.age();
    const left = async () => [...(await r.names('scenes')).sort(), ...(await r.names('gallery')).sort()];
    const live = await left();
    const lost = async () => { await r.put('scenes', ghost.scenes(1)); await r.put('gallery', ghost.gallery(1)); return left(); };
    await lost();
    r.said.length = 0;
    // Второй вызов, пока идёт первый, — тот же проход
    const [a, b] = await Promise.all([svc.sweepStale([id]), svc.sweepStale([id])]);
    assert.equal(a, b);
    assert.deepEqual([a.games, a.scenes, a.gallery, a.removed], [1, 1, 1, 2]);
    assert.deepEqual(await left(), live, 'ушло только ничьё');
    assert.equal(r.said.filter((x) => x.includes('ничьи картинки')).length, 1);
    assert.match(r.said.join('\n'), /склеек 1 \(0 МБ\), миниатюр 1 .*игр 1 из 1; стёрто 2$/);
    // Стирать больше нечего: и второй проход живое не трогает
    assert.deepEqual([(await svc.sweepStale([id])).removed, await left()], [0, live]);
    const files = await lost();
    const dry = await svc.sweepStale([id], { on: false });
    assert.deepEqual([dry.scenes, dry.gallery, dry.removed], [1, 1, 0]);
    assert.deepEqual(await left(), files, 'только подсчёт');
    assert.match(r.said.at(-1), /только подсчёт, ничего не стёрто/);
    const skipped = async (ids = [id]) => { const x = await svc.sweepStale(ids); assert.deepEqual(await left(), files); return [x.games, r.said.at(-1).match(/пропущены: (.*)$/)?.[1]]; };
    svc.building.set(id, {});
    assert.deepEqual(await skipped(), [0, 'галерея строится — 1']);
    svc.building.delete(id);
    svc.refreshQueue.push(id);
    assert.deepEqual(await skipped(), [0, 'галерея строится — 1']);
    svc.refreshQueue.pop();
    // Удалили, пока шёл проход: папки игры нет, а _media осталась
    await fsp.rename(r.game, `${r.game}_gone`);
    assert.deepEqual(await skipped(), [0, 'нет папки с картинками — 1']);
    await fsp.rename(`${r.game}_gone`, r.game);
    svc.quietTurn = async () => false;
    assert.equal((await svc.sweepStale([id])).left, 1, 'тишины не дождались');
    assert.deepEqual(await left(), files);
});

test('ничьи картинки, удаление: стирает только найденное; сборка началась или оглавление сменилось — останавливается', { skip: noFfmpeg, timeout: 120e3 }, async (t) => {
    const r = await rig(t);
    const { svc, id } = r;
    svc.quietTurn = async () => true;
    await r.serve();
    await r.age();
    const live = { scenes: (await r.names('scenes')).sort(), gallery: (await r.names('gallery')).sort() };
    const same = async () => assert.deepEqual({ scenes: (await r.names('scenes')).sort(), gallery: (await r.names('gallery')).sort() }, live);
    // Прежнее оглавление старше срока: уходит папкой, нынешнее на месте
    await r.write(svc.wasPath(id), r.index, r.all);
    await r.write(r.media, r.index, r.all);
    await fsp.utimes(svc.wasPath(id), OLD / 1000, OLD / 1000);
    for (const n of [1, 2, 3]) for (const kind of ['scenes', 'gallery']) await r.put(kind, ghost[kind](n));
    const x = await svc.sweepStale([id]);
    assert.equal(x.removed, 7);
    await same();
    assert.equal(fs.existsSync(svc.wasPath(id)), false);
    assert.ok(fs.existsSync(svc.indexPath(id)) && fs.existsSync(svc.scenesPath(id)));
    // Посчитали — и тут игру открыли, началась пересборка
    for (const n of [1, 2]) await r.put('scenes', ghost.scenes(n));
    await r.write(svc.wasPath(id), r.index, r.all);
    await fsp.utimes(svc.wasPath(id), OLD / 1000, OLD / 1000);
    const found = await r.find();
    assert.deepEqual([found.scenes.length, found.was], [2, true]);
    svc.building.set(id, {});
    assert.equal(await stale.erase(svc, id, found), 0);
    assert.equal(await stale.erase(svc, id, { ...found, scenes: [] }), 0, 'и копию прежнего оглавления — тоже');
    svc.building.delete(id);
    // …или она уже кончилась: оглавление новое, список — про прежнее
    await r.write(r.media, { ...r.index, builtAt: r.index.builtAt + 1000 }, r.all);
    assert.equal(await stale.erase(svc, id, found), 0);
    assert.equal((await r.names('scenes')).length, live.scenes.length + 2);
    // …или началась посреди порции: дальше первого файла не идём
    let asked = 0;
    svc.building.has = () => ++asked > 2;
    assert.equal(await stale.erase(svc, id, await r.find()), 1);
    delete svc.building.has;
    // Имя не нашего вида не сотрётся, даже окажись оно в списке
    const again = await r.find();
    assert.equal(await stale.erase(svc, id, { ...again, scenes: ['../gallery.json', ...again.scenes] }), 2);
    assert.ok(fs.existsSync(svc.indexPath(id)));
    await same();
});

test('ничьи картинки: считает отдельный процесс тем же кодом и отвечает то же', { skip: noFfmpeg, timeout: 120e3 }, async (t) => {
    const r = await rig(t);
    await r.serve();
    await r.age();
    for (const n of [1, 2]) await r.put('scenes', ghost.scenes(n));
    const here = await r.find();
    r.svc.useBuildProcess();
    t.after(() => r.svc.stopBuilds());
    const { mark, scenes, gallery, was, bytes, pid } = await r.svc.staleOf(r.id);
    assert.deepEqual({ mark, scenes, gallery, was, bytes }, here);
    assert.notEqual(pid, process.pid);
    assert.deepEqual([r.svc.staleHost.started, r.svc.buildHost.started], [1, 0], 'сборка галерей этого не ждёт');
    await fsp.rm(r.svc.indexPath(r.id));
    assert.equal((await r.svc.staleOf(r.id)).why, 'нет оглавления');
});
