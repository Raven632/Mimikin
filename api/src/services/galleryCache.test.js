// Картинки кэша галереи (_media): битый файл делается заново, а не отдаётся вечно; обложка прозрачного ролика — с прозрачностью;
// временные файлы убираются и у игр, которые не открывают; кадры одного листа, которые просят разом, склеиваются по разу
const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { GalleryService } = require('./gallery.js');
const { isWebp, wholeWebp, settleFile } = require('../utils/wholeWebp.js');

const noFfmpeg = spawnSync('ffmpeg', ['-version']).status !== 0 && 'нет ffmpeg';
const noVpx = noFfmpeg || (!/libvpx\b/.test(String(spawnSync('ffmpeg', ['-hide_banner', '-encoders']).stdout)) && 'нет libvpx');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ff = (...args) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]); assert.strictEqual(r.status, 0, String(r.stderr)); };
const hash = (x) => crypto.createHash('sha1').update(x).digest('hex').slice(0, 20);
const CELLS = 6;

// Игра G: картинка, крупный PNG для лёгкой копии, лист из CELLS клеток и анимация из них — склейки @cg/
async function rig(t) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-cache-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    const pics = path.join(root, 'games', 'G', 'img', 'pictures');
    await fsp.mkdir(pics, { recursive: true });
    ff('-f', 'lavfi', '-i', 'testsrc2=s=160x120:d=1', '-frames:v', '1', path.join(pics, 'a.png'));
    ff('-f', 'lavfi', '-i', `testsrc2=s=${CELLS * 80}x60:d=1`, '-frames:v', '1', path.join(pics, 'sheet.png'));
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: path.join(root, 'games'), mediaDir: path.join(root, '_media') });
    const layer = (name, extra = {}) => ({ rel: `img/pictures/${name}.png`, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
    const scenes = {};
    const rels = Array.from({ length: CELLS }, (_, i) => { const h = hash(`cell${i}`); scenes[h] = [layer('sheet', { cell: { i, n: CELLS, dir: 'h' } })]; return `@cg/${h}`; });
    const plain = `@cg/${hash('plain')}`;
    scenes[hash('plain')] = [layer('a'), layer('a', { x: 20, y: 10, op: 128 })];
    const game = path.join(root, 'games', 'G');
    svc.contentRoot = async () => game;
    svc.resolve = async (id, rel) => ({ root: game, file: path.join(game, rel.replace(/#\.webm$/, '')) });
    svc.scenesOf = async () => scenes;
    svc.cached = async () => ({ screen: { w: 160, h: 120 }, albums: [{ key: 'an', kind: 'cg', files: rels }, { key: 'p', kind: 'cg', files: [plain] }] });
    return { svc, root, game, pics, media: path.join(root, '_media', 'G'), rels, plain, scenes };
}
// Во что питание, пропавшее после rename, превращает файл: нули той же длины, пустой, обрезанный
const SPOIL = [['нули', (b) => Buffer.alloc(b.length)], ['пустой', () => Buffer.alloc(0)], ['обрезан', (b) => b.subarray(0, b.length - 10)]];

test('кэш: WebP целый — по подписи и длине из заголовка; хвост за RIFF не мешает; settleFile ставит файл на место', async (t) => {
    const webp = (n, len = n) => { const b = Buffer.alloc(n, 1); b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(len - 8, 4); b.write('WEBP', 8, 'latin1'); return b; };
    assert.ok(isWebp(webp(40), 40));
    assert.ok(isWebp(webp(44, 40), 44));
    assert.ok(!isWebp(webp(40, 44), 40));
    for (const bad of [Buffer.alloc(0), Buffer.alloc(40), Buffer.from('RIFF')]) assert.ok(!isWebp(bad, bad.length));
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'whole-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    const f = path.join(dir, 'a.webp');
    assert.strictEqual(await wholeWebp(f), false, 'файла нет');
    await fsp.writeFile(`${f}.tmp`, webp(40));
    await settleFile(`${f}.tmp`, f);
    assert.strictEqual(await wholeWebp(f), true);
    assert.deepStrictEqual(await fsp.readdir(dir), ['a.webp']);
});

test('кэш: битая миниатюра, склейка, клетка листа и лёгкая копия делаются заново, а не отдаются', { skip: noFfmpeg }, async (t) => {
    const g = await rig(t);
    const { svc } = g;
    const rel = 'img/pictures/a.png';
    const file = await svc.thumb('G', rel);
    const good = await fsp.readFile(file);
    for (const [name, spoil] of SPOIL) {
        await fsp.writeFile(file, spoil(good));
        assert.strictEqual(await svc.hasThumb('G', rel), false, `миниатюра (${name}): не готова`);
        assert.deepStrictEqual(await fsp.readFile(await svc.thumb('G', rel)), good, `миниатюра (${name})`);
    }
    // «На устройстве»: битую не отдаём, сервер делает новую фоном
    await fsp.writeFile(file, Buffer.alloc(good.length));
    assert.strictEqual(await svc.readyThumb('G', rel), '');
    await svc.thumb('G', rel);
    assert.strictEqual(await svc.readyThumb('G', rel), file);

    const frame = (await svc.image('G', g.plain)).data;
    const out = path.join(g.media, 'scenes', (await fsp.readdir(path.join(g.media, 'scenes')))[0]);
    for (const [name, spoil] of SPOIL) {
        await fsp.writeFile(out, spoil(frame));
        assert.deepStrictEqual((await svc.image('G', g.plain)).data, frame, `склейка (${name})`);
    }

    const cells = await svc.sheetCells('G', 'img/pictures/sheet.png', CELLS, 'h', 1);
    const second = await fsp.readFile(cells[1]);
    await fsp.writeFile(cells[1], Buffer.alloc(second.length));
    await svc.sheetCells('G', 'img/pictures/sheet.png', CELLS, 'h', 1);
    assert.deepStrictEqual(await fsp.readFile(cells[1]), second, 'клетка из середины листа');

    // Лёгкая копия: шум в PNG больше VIEW_MIN, WebP меньше его в разы
    const big = 'img/pictures/big.png';
    ff('-f', 'lavfi', '-i', 'testsrc2=s=900x700:d=1,noise=alls=40:allf=t:all_seed=3', '-frames:v', '1', path.join(g.game, big));
    const copy = await svc.view('G', big, true);
    const light = await fsp.readFile(copy);
    await fsp.writeFile(copy, Buffer.alloc(light.length));
    assert.strictEqual(await svc.viewDone('G', big), false, 'битая копия — не готова');
    assert.strictEqual(await svc.view('G', big, true), copy);
    assert.deepStrictEqual(await fsp.readFile(copy), light, 'лёгкая копия');
    // Пустой файл — маркер «копия не нужна»: его не переделываем
    await fsp.writeFile(copy, '');
    assert.strictEqual(await svc.viewDone('G', big), true);
    assert.strictEqual(await svc.view('G', big, true), null);
});

test('обложка прозрачного WebM — с прозрачностью и под своим именем; у обычного ролика имя прежнее', { skip: noVpx }, async (t) => {
    const g = await rig(t);
    await fsp.mkdir(path.join(g.game, 'movies'), { recursive: true });
    // Красный квадрат слева, правая половина прозрачна
    const clip = (name, codec, pix) => ff('-f', 'lavfi', '-i', 'color=c=red:s=64x64:r=10:d=2', '-f', 'lavfi', '-i', 'color=c=white:s=64x64:r=10:d=2,format=gray,drawbox=x=32:y=0:w=32:h=64:c=black:t=fill',
        '-filter_complex', '[0:v][1:v]alphamerge', '-c:v', codec, '-pix_fmt', pix, '-auto-alt-ref', '0', path.join(g.game, 'movies', name));
    clip('ghost.webm', 'libvpx', 'yuva420p');
    clip('ghost9.webm', 'libvpx-vp9', 'yuva420p');
    clip('solid.webm', 'libvpx', 'yuv420p');
    // Ролик под чужим расширением: WebM узнаётся по содержимому
    await fsp.copyFile(path.join(g.game, 'movies', 'ghost.webm'), path.join(g.game, 'movies', 'ghost.gdat'));
    const alphaAt = (file, x) => spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `format=rgba,crop=1:1:${x}:32`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']).stdout[3];
    for (const name of ['ghost.webm', 'ghost9.webm', 'ghost.gdat#.webm']) {
        const cover = await g.svc.thumb('G', `movies/${name}`);
        assert.deepStrictEqual([alphaAt(cover, 8) > 200, alphaAt(cover, 56) < 5], [true, true], `${name}: слева видно, справа прозрачно`);
        assert.notStrictEqual(cover, g.svc.thumbPath('G', `movies/${name}`), 'обложка прежнего декодера лежала под этим именем');
        assert.strictEqual(await g.svc.readyThumb('G', `movies/${name}`), cover);
        assert.strictEqual(await g.svc.hasThumb('G', `movies/${name}`), true);
    }
    assert.strictEqual(await g.svc.thumb('G', 'movies/solid.webm'), g.svc.thumbPath('G', 'movies/solid.webm'));
});

test('обложка прозрачного WebM: декодера нет — без прозрачности; декодер есть, но не успел — ошибка, а не серая обложка под его именем', { skip: noVpx }, async (t) => {
    const g = await rig(t);
    const rel = 'movies/ghost.webm';
    await fsp.mkdir(path.join(g.game, 'movies'), { recursive: true });
    ff('-f', 'lavfi', '-i', 'color=c=red:s=64x64:r=10:d=2,format=yuva420p', '-c:v', 'libvpx', '-auto-alt-ref', '0', path.join(g.game, rel));
    // Свой ffmpeg впереди настоящего: на просьбу про libvpx падает так, как его снимает таймер, или отвечает «не умею»
    const bin = path.join(g.root, 'bin'), PATH = process.env.PATH;
    const real = String(spawnSync('sh', ['-c', 'command -v ffmpeg']).stdout).trim();
    const fake = async (how) => { await fsp.mkdir(bin, { recursive: true }); await fsp.writeFile(path.join(bin, 'ffmpeg'), `#!/bin/sh\ncase "$*" in *libvpx*) ${how};; esac\nexec ${real} "$@"\n`, { mode: 0o755 }); };
    process.env.PATH = `${bin}:${PATH}`;
    t.after(() => { process.env.PATH = PATH; });
    await fake('kill -9 $$');
    await assert.rejects(g.svc.thumb('G', rel));
    assert.strictEqual(await g.svc.hasThumb('G', rel), false, 'спросят ещё раз — сделаем снова');
    await fake('exit 1');
    assert.ok(await wholeWebp(await g.svc.thumb('G', rel)));
});

test('уборка: старые .src и .tmp уходят из папок кэша и у игры, которую не открывали; свежие и готовые остаются', async (t) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-tidy-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    const old = new Date(Date.now() - 3600 * 1000);
    const left = [];
    for (const dir of ['scenes', 'gallery', 'view', 'cells']) {
        await fsp.mkdir(path.join(root, '_media', 'G', dir), { recursive: true });
        for (const [name, when] of [['1-a.src', old], ['b.webp.1.tmp', old], ['c.webp', old], ['2-d.src', new Date()]]) {
            const f = path.join(root, '_media', 'G', dir, name);
            await fsp.writeFile(f, '');
            await fsp.utimes(f, when, when);
        }
        left.push(`${dir}/2-d.src`, `${dir}/c.webp`);
    }
    svc.humanQuietMs = 0;
    svc.viewPrepPauseMs = 0;
    svc.viewPrepPassMs = 50;
    await svc.prepViews(['G']);
    const now = (await Promise.all(['scenes', 'gallery', 'view', 'cells'].map(async (d) => (await fsp.readdir(path.join(root, '_media', 'G', d))).map((n) => `${d}/${n}`)))).flat();
    assert.deepStrictEqual(now.sort(), left.sort());
});

test('кадры одного листа, которые плеер просит разом, при медленном диске склеиваются по разу и пачками; миниатюра посреди сбора — своя заявка', { skip: noFfmpeg }, async (t) => {
    const g = await rig(t);
    const { svc } = g;
    const slow = (name, ms) => { const real = svc[name].bind(svc); svc[name] = async (...a) => { await sleep(ms()); return real(...a); }; };
    let n = 0;
    slow('drawOf', () => [3, 0, 5, 1, 4, 2][n++ % 6]);
    slow('cgThumb', () => [0, 4, 1, 3][n++ % 4]);
    const made = [];
    const render = svc.renderFrames.bind(svc);
    svc.renderFrames = (id, batch, screen) => { made.push(batch.map((b) => b.out)); return render(id, batch, screen); };
    const got = await Promise.all([...g.rels.map((rel) => svc.image('G', rel, true)), sleep(8).then(() => svc.image('G', g.rels[CELLS - 1]))]);
    assert.ok(got.every((x) => x && isWebp(x.data, x.data.length)));
    assert.strictEqual(made.flat().length, CELLS, `склеек ${made.flat().length}: ${JSON.stringify(made.map((b) => b.length))}`);
    assert.strictEqual(new Set(made.flat()).size, CELLS);
    // Сколько вышло пачек, зависит от того, чей запрос успел первым; по одному кадру — значит, пачек нет вовсе
    assert.ok(made.length < CELLS, `запусков ffmpeg ${made.length}`);
    await sleep(0);
    assert.strictEqual(svc.frameJobs.size, 0, 'заявок не осталось');
    assert.strictEqual(svc.claimTurns.size, 0);
    // Сбор пачки сорвался — кадр не завис: следующий запрос его делает
    await fsp.rm(path.join(g.media, 'scenes'), { recursive: true });
    const draw = svc.drawOf;
    let calls = 0;
    svc.drawOf = async (...a) => { if (++calls === 2) throw new Error('диск'); return draw(...a); };
    await assert.rejects(() => svc.image('G', g.rels[0], true), /диск/);
    assert.ok((await svc.image('G', g.rels[0], true)).data.length);
});
