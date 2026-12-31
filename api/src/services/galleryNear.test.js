const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// Стопки похожих плиток (galleryNear.js): что складывается, а что нет, и что посчитанное раньше не склеивает чужое после пересборки.
// Картинки рисует сам тест: комната с человеком, у которого меняются лицо, одежда, место и свет
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const near = require('./galleryNear.js');
const V = Number(fs.readFileSync(path.join(__dirname, 'gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
const PW = 360;
const PH = 270;

// Рисунок: стена в доску, окно, стол и человек. Всё в точках 360×270
const DAY = { wall: [120, 84, 52], coat: [52, 110, 80], hair: [90, 50, 40], mouth: 2, x: 180, blush: false, light: 1, shift: 0, window: true, person: true };
function room(o = {}) {
    const d = { ...DAY, ...o };
    const px = Buffer.alloc(PW * PH * 3);
    const inBox = (x, y, l, t, r, b) => x >= l && x < r && y >= t && y < b;
    for (let y = 0; y < PH; y++) {
        for (let x0 = 0; x0 < PW; x0++) {
            const x = x0 - d.shift;
            let c = d.wall.map((v) => v + ((Math.floor(x / 24) % 2) ? 10 : -6));
            if (d.window && inBox(x, y, 40, 40, 110, 110)) c = [24, 44, 96];
            if (d.window && Math.hypot(x - 90, y - 60) < 9) c = [240, 236, 200];
            if (!d.window && inBox(x, y, 220, 20, 340, 190)) c = [(x * 7) % 200, 60, (y * 5) % 160];
            if (d.person) {
                if (inBox(x, y, d.x - 45, 120, d.x + 45, PH)) c = d.coat;
                if (Math.hypot(x - d.x, y - 84) < 40) c = d.hair;
                if (Math.hypot(x - d.x, y - 90) < 30) c = [226, 178, 140];
                if (inBox(x, y, d.x - 14, 82, d.x - 8, 88) || inBox(x, y, d.x + 8, 82, d.x + 14, 88)) c = [40, 30, 30];
                if (inBox(x, y, d.x - 8, 102, d.x + 8, 102 + d.mouth)) c = [150, 50, 50];
                if (d.blush && (Math.hypot(x - d.x + 18, y - 98) < 5 || Math.hypot(x - d.x - 18, y - 98) < 5)) c = [220, 130, 120];
            }
            if (y > 230) c = [96, 62, 38];
            for (let k = 0; k < 3; k++) px[(y * PW + x0) * 3 + k] = Math.max(0, Math.min(255, c[k] * d.light));
        }
    }
    return px;
}
const encode = (px, kind) => {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${PW}x${PH}`, '-i', 'pipe:0', '-frames:v', '1',
        ...(kind === 'png' ? ['-c:v', 'png', '-f', 'image2pipe'] : ['-c:v', 'libwebp', '-quality', '70', '-f', 'webp']), 'pipe:1'], { input: px });
    // В поток ffmpeg не вписывает длину в заголовок RIFF — как у настоящей миниатюры, она должна сойтись
    if (kind !== 'png') r.stdout.writeUInt32LE(r.stdout.length - 8, 4);
    return r.stdout;
};

test('сравнение: другое лицо, капля румянца и пережатая копия — тот же рисунок; одежда, человек, комната, сдвиг, ночь — нет', { skip: !hasFfmpeg && 'нет ffmpeg' }, async () => {
    const same = { 'другое лицо': { mouth: 9 }, 'румянец': { blush: true }, 'чуть темнее': { light: 0.97 }, 'та же': {} };
    const other = { 'другая одежда': { coat: [150, 160, 180] }, 'другие волосы': { hair: [220, 190, 90] }, 'другой человек': { coat: [40, 40, 70], hair: [200, 200, 200] },
        'человека нет': { person: false }, 'другое место': { wall: [60, 70, 90], window: false }, 'сдвинут': { shift: 14 }, 'стоит левее': { x: 150 }, 'ночь': { light: 0.4 } };
    const list = [['', {}], ...Object.entries(same), ...Object.entries(other)];
    const px = await near.pixels(list.map(([, o]) => encode(room(o))));
    const at = (i) => near.pic(px.subarray(i * near.W * near.H * 3, (i + 1) * near.W * near.H * 3), { w: PW, h: PH });
    for (const [i, [name]] of list.entries()) if (i) assert.equal(near.isNear(at(0), at(i)), name in same, `${name}: ${JSON.stringify(near.measure(at(0), at(i)))}`);
    // Тёмные сцены: любая разница мала, но пестроты у них тоже нет — разные не сходятся
    const dark = await near.pixels([encode(room({ light: 0.06 })), encode(room({ light: 0.06, person: false, wall: [20, 90, 120] }))]);
    const n = near.W * near.H * 3;
    assert.equal(near.isNear(near.pic(dark.subarray(0, n), { w: 4, h: 3 }), near.pic(dark.subarray(n), { w: 4, h: 3 })), false, 'тёмные разные сцены');
    // Пёстрая картинка, а поменялся один значок: в среднем разницы почти нет, но место видно — это уже другое
    const mark = (c) => { const px = Buffer.alloc(PW * PH * 3); for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) for (let k = 0; k < 3; k++) px[(y * PW + x) * 3 + k] = x >= 60 && x < 90 && y >= 60 && y < 90 ? c[k] : x < PW / 2 ? 240 : 10; return px; };
    const two = await near.pixels([encode(mark([200, 60, 60])), encode(mark([110, 60, 60]))]);
    const [red, brown] = [near.pic(two.subarray(0, n), { w: 4, h: 3 }), near.pic(two.subarray(n), { w: 4, h: 3 })];
    assert.ok(near.measure(red, brown).rel < 0.02);
    assert.equal(near.isNear(red, brown), false, 'другой значок');
    // Форма другая — не сравниваем вовсе
    assert.equal(near.isNear(at(0), { ...at(0), ar: 1 }), false);
});

// Игра с настоящими файлами картинок и написанным руками оглавлением: albums — { ключ: [что нарисовано, …] | { kind, pics } }
async function rig(t, albums, { thumbs = true } = {}) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'near-'));
    const { GalleryService } = require('./gallery.js');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.sceneLangs = async () => {};
    svc.cast = async () => {};
    // Пересборку этого оглавления тест делает сам
    svc.refresh = () => {};
    const keep = setInterval(() => {}, 1000);
    t.after(async () => { clearInterval(keep); await svc.nearRun?.catch(() => {}); await fsp.rm(root, { recursive: true, force: true }); });
    let built = 0;
    // Записать оглавление (пересборка): прежняя память — прочь, как в commitIndex
    const index = async (list, id = 'G') => {
        const out = [];
        await fsp.mkdir(path.join(root, id, 'data'), { recursive: true });
        await fsp.mkdir(path.join(root, id, 'img/pictures'), { recursive: true });
        await fsp.writeFile(path.join(root, id, 'data/System.json'), '{}');
        for (const [key, v] of Object.entries(list)) {
            const { kind = 'cg', pics = v, ...rest } = Array.isArray(v) ? {} : v;
            const files = [];
            for (const [i, o] of pics.entries()) {
                const rel = `img/pictures/${o.file || `${key}_${i}`}.png`;
                files.push(rel);
                if (!fs.existsSync(path.join(root, id, rel))) await fsp.writeFile(path.join(root, id, rel), encode(room(o), 'png'));
            }
            out.push({ key, kind, w: PW, h: PH, files, cover: files[0], ...rest });
        }
        await fsp.mkdir(path.dirname(svc.indexPath(id)), { recursive: true });
        await fsp.writeFile(svc.indexPath(id), JSON.stringify({ v: V, builtAt: ++built, screen: { w: PW, h: PH }, counts: {}, albums: out }));
        svc.memo.delete(id);
        if (thumbs) for (const a of out) for (const f of a.files) await svc.thumb(id, f);
    };
    await index(albums);
    const calm = async () => { for (let i = 0; i < 20 && (svc.warming.size || svc.nearRun); i++) { await svc.warming.get('G'); await svc.nearRun; } };
    return { root, svc, index, calm, file: svc.nearPath('G') };
}
const faces = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`a${i}`, [{ mouth: 2 + i * 2 }]]));

test('первое открытие — без стопок, следующее — уже с ними; непохожие, пары и альбомы с другими кадрами внутри — отдельно', { skip: !hasFfmpeg && 'нет ffmpeg' }, async (t) => {
    const other = { wall: [60, 70, 90], window: false };
    const { svc, calm } = await rig(t, {
        ...faces(4),
        lone: [{ wall: [30, 90, 110], person: false }],
        // Двух похожих мало
        two1: [{ ...other, mouth: 2 }], two2: [{ ...other, mouth: 8 }],
        gap: [{ wall: [150, 30, 30], person: false }],
        // Обложки похожи, а внутри — разное: это три разные сцены с одним началом
        in1: [{ coat: [180, 60, 60] }, { person: false }], in2: [{ coat: [180, 60, 60], mouth: 6 }, { wall: [10, 60, 140] }], in3: [{ coat: [180, 60, 60], mouth: 9 }, other],
        // Анимации видны все
        an1: { anim: true, pics: [{ mouth: 2 }] }, an2: { anim: true, pics: [{ mouth: 4 }] }, an3: { anim: true, pics: [{ mouth: 6 }] },
        p1: { kind: 'portrait', pics: [{ coat: [90, 20, 90] }] }, p2: { kind: 'portrait', pics: [{ coat: [90, 20, 90], mouth: 5 }] }, p3: { kind: 'portrait', pics: [{ coat: [90, 20, 90], mouth: 8 }] },
        v1: { kind: 'layer', pics: [{ mouth: 2 }] }, v2: { kind: 'layer', pics: [{ mouth: 4 }] }, v3: { kind: 'layer', pics: [{ mouth: 6 }] },
    });
    assert.deepEqual((await svc.state('G')).near, [], 'ещё не посчитано — стена как раньше');
    await calm();
    assert.deepEqual((await svc.state('G')).near, [['a0', 'a1', 'a2', 'a3'], ['p1', 'p2', 'p3']]);
});

test('ряд, что меняется понемногу: в стопке только похожие на её первую плитку, начало и конец вместе не лежат', { skip: !hasFfmpeg && 'нет ffmpeg' }, async (t) => {
    // Свет меняется на 2 %: соседи похожи всегда, а через несколько плиток это уже другая картинка
    const { svc, calm } = await rig(t, Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`d${i}`, [{ light: 1 - i * 0.02 }]])));
    await svc.state('G');
    await calm();
    const groups = (await svc.state('G')).near;
    assert.ok(groups.length >= 2, JSON.stringify(groups));
    const at = (k) => Number(k.slice(1));
    for (const g of groups) assert.ok(at(g.at(-1)) - at(g[0]) <= 6, `в одной стопке ${g[0]} и ${g.at(-1)}`);
});

test('пересборка: прежний файл не склеивает альбом, где теперь другое; считается только новое', { skip: !hasFfmpeg && 'нет ffmpeg' }, async (t) => {
    const { svc, index, calm } = await rig(t, faces(6));
    await svc.state('G');
    await calm();
    assert.deepEqual((await svc.state('G')).near, [['a0', 'a1', 'a2', 'a3', 'a4', 'a5']]);
    // Ключи те же, но у a2 — другая картинка (другой файл)
    const next = { ...faces(6), a2: [{ file: 'new', person: false, wall: [20, 120, 90] }] };
    await index(next);
    const read = [];
    const readFile = fsp.readFile;
    t.mock.method(fsp, 'readFile', (f, ...rest) => { if (String(f).endsWith('.webp')) read.push(path.basename(String(f))); return readFile.call(fsp, f, ...rest); });
    assert.deepEqual((await svc.state('G')).near, [], 'стопка от прежней сборки — про другую картинку');
    await calm();
    assert.deepEqual((await svc.state('G')).near, [['a3', 'a4', 'a5']]);
    // Пара a0–a1 известна с прошлого раза; новые — у соседей a2 и у a3, которая теперь первая в стопке
    assert.ok(read.length > 0 && !read.includes(path.basename(svc.thumbPath('G', 'img/pictures/a0_0.png'))), 'a0 и a1 уже сравнивали');
    // Ничего не сменилось — ни одной миниатюры не читаем
    read.length = 0;
    await index(next);
    await svc.state('G');
    await calm();
    assert.deepEqual((await svc.state('G')).near, [['a3', 'a4', 'a5']]);
    assert.deepEqual(read, []);
});

test('файл стопок пустой, битый или чужой — галерея открывается без стопок, потом они считаются заново', { skip: !hasFfmpeg && 'нет ffmpeg' }, async (t) => {
    const { svc, calm, file } = await rig(t, faces(3));
    const built = (await svc.cached('G')).builtAt;
    for (const text of ['', '{', 'null', '[]', '{"v":1}', '{"v":1,"groups":[null,[],[1,2,3]],"pairs":5}', `{"v":0,"built":${built},"groups":[[{"k":"a0"}]]}`,
        '{"v":1,"groups":[[{"k":"нет"},{"k":"a1"},{"k":"a2"}]]}', '{"v":1,"groups":[[{"k":"a0","s":"x"},{"k":"a1","s":"y"},{"k":"a2","s":"z"}]]}']) {
        await fsp.writeFile(file, text);
        const s = await svc.state('G');
        assert.deepEqual([s.state, s.near], ['ready', []], text);
        await calm();
        assert.deepEqual((await svc.state('G')).near, [['a0', 'a1', 'a2']], `после «${text}»`);
    }
});

test('обновление игры убирает стопки, и расчёт, начатый до него, не записывается', { skip: !hasFfmpeg && 'нет ffmpeg' }, async (t) => {
    const { svc, index, calm, file } = await rig(t, faces(3));
    await svc.state('G');
    await calm();
    assert.ok(fs.existsSync(file));
    await index(faces(4));
    const ix = await svc.cached('G');
    // Один уже считает, второй ждёт очереди с прежним оглавлением: имена миниатюр у новых файлов были бы те же
    const runs = [svc.nearMake('G', ix), svc.nearMake('G', ix)];
    await svc.forget('G');
    assert.deepEqual(await Promise.all(runs), [null, null]);
    assert.ok(!fs.existsSync(file));
});

test('нет миниатюры — не складываем и новую ради этого не делаем; появилась — складываем', { skip: !hasFfmpeg && 'нет ffmpeg' }, async (t) => {
    const { svc, file } = await rig(t, { a0: [{}, { mouth: 5 }], a1: [{ mouth: 4 }, { mouth: 6 }], a2: [{ mouth: 8 }] }, { thumbs: false });
    for (const f of ['a0_0', 'a1_0', 'a2_0', 'a0_1']) await svc.thumb('G', `img/pictures/${f}.png`);
    const count = async () => (await fsp.readdir(path.join(path.dirname(file), 'gallery'))).length;
    const ix = await svc.cached('G');
    const got = await svc.nearMake('G', ix);
    assert.deepEqual(got.groups, []);
    assert.ok(got.miss > 0);
    assert.equal(await count(), 4);
    await svc.thumb('G', 'img/pictures/a1_1.png');
    assert.deepEqual((await svc.nearMake('G', ix)).groups.map((g) => g.map((x) => x.k)), [['a0', 'a1', 'a2']]);
});

test('проход по библиотеке: ждёт, пока человек здесь; посчитанное второй раз не трогает', { skip: !hasFfmpeg && 'нет ffmpeg' }, async (t) => {
    const { svc, index, file } = await rig(t, faces(3));
    await index({ ...faces(3), far: [{ person: false }] }, 'B');
    t.mock.method(os, 'loadavg', () => [0, 0, 0]);
    svc.humanQuietMs = 300;
    svc.viewPrepPauseMs = 20;
    const from = Date.now();
    svc.noteHuman();
    let quiet = 0;
    const made = svc.nearMake.bind(svc);
    svc.nearMake = (...a) => { quiet ||= Date.now() - from; return made(...a); };
    assert.equal(await svc.nearPass(['G', 'B', 'нет такой']), 2);
    assert.ok(quiet >= 300, `начал через ${quiet} мс`);
    assert.ok(fs.existsSync(file));
    svc.nearMake = () => assert.fail('уже посчитано');
    assert.equal(await svc.nearPass(['G', 'B']), 0);
});

test('у одной игры оглавление не прочиталось — остальные в очереди и в проходе считаются', { skip: !hasFfmpeg && 'нет ffmpeg' }, async (t) => {
    const { svc, index, calm, file } = await rig(t, faces(3));
    await index(faces(3), 'B');
    await index(faces(3), 'bad');
    await fsp.writeFile(svc.indexPath('bad'), JSON.stringify({ v: V, builtAt: 1 }));
    svc.memo.delete('bad');
    t.mock.method(os, 'loadavg', () => [0, 0, 0]);
    svc.nearSoon('bad');
    svc.nearSoon('G');
    await calm();
    assert.ok(fs.existsSync(file));
    assert.equal(await svc.nearPass(['bad', 'B']), 1);
});
