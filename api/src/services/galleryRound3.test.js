const { test } = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

// Третья проверка Drill_up: сценарий альбома анимации — только со страницы события, чей клип в альбоме. Маленькая игра на диске
// (сборка читает только заголовки PNG) и сборка галереи целиком

const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, op = 255) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0]);
const say = (text) => [c(101, ['', 0, 0, 2]), c(401, [text])];
const wait = (n) => c(230, [n]);
const swap = (a, b, n, w) => Array.from({ length: n }, (_, i) => [show(1, i % 2 ? b : a), wait(w)]).flat();
const lines = (tag, n, from = 1) => Array.from({ length: n }, (_, i) => say(`${tag} ${from + i}`)).flat();

let uniq = 0;
const png = (w, h, type = 2, bytesPerPx = 0.3) => {
    const b = Buffer.alloc(Math.max(64, Math.round(w * h * bytesPerPx)));
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
    b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = type;
    b.writeUInt32BE(++uniq, b.length - 4);
    return b;
};
const W = 816, H = 624;
const page = (list) => ({ conditions: {}, image: { characterName: '', characterIndex: 0, direction: 2, pattern: 0, tileId: 0 }, list: [...list, c(0)], trigger: 0, moveType: 0 });

// Игра: картинки (имя → [ширина, высота, тип цвета, байт на точку]), события карты 1 (имя → списки страниц), общие события
async function buildGame(t, { pics, events = {}, ces = [] }, measure = () => null) {
    const { GalleryService } = require('./gallery.js');
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-r3-'));
    // Сборка дописывает кэши в _media уже после ответа — каталог убираем с повторами
    t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const game = path.join(root, 'G');
    for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
    for (const [n, [w, h, type, bpp]] of Object.entries(pics)) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(w, h, type, bpp));
    const evs = [null, ...Object.entries(events).map(([name, pages], i) => ({ id: i + 1, name, x: i, y: 0, pages: pages.map(page) }))];
    await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify({ width: 10, height: 10, tilesetId: 1, data: [], events: evs }));
    await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Room', order: 1, parentId: 0 }]));
    await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, ...ces.map((list, i) => ({ id: i + 1, name: `ce${i + 1}`, trigger: 0, switchId: 1, list: [...list, c(0)] }))]));
    await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ gameTitle: 'R3', screenWidth: W, screenHeight: H }));
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.thumb = async (id, rel) => rel;
    svc.vision = { available: false, version: 'v', score: async () => 0.9 };
    const dense = { share: 1, cols: 1, box: [0, 0, 1, 1], visible: 1, tones: [120, 60] };
    svc.opaqueShare = async (file) => measure(path.basename(file).replace(/\.png$/, '')) || dense;
    svc.tonesOf = async (file) => (measure(path.basename(file).replace(/\.png$/, '')) || dense).tones;
    const quiet = [t.mock.method(console, 'log', () => {}), t.mock.method(console, 'warn', () => {})];
    const index = await svc.runBuild('G', { done: 0, total: 0 });
    quiet.forEach((m) => m.mock.restore());
    const script = async (key) => JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, key), 'utf8')).steps;
    return { index, script, dump: () => JSON.stringify(index.albums.map((a) => [a.key, a.kind, a.anim || false, a.script || false, a.files.map((f) => path.posix.basename(f))])) };
}
const said = (steps) => steps.filter((x) => x.k === 'say').map((x) => x.l.join(' '));

test('сценарий альбома анимации — со страницы события, чей клип в альбоме, а не разговор с другой страницы того же события', async (t) => {
    const cg = [W, H, 2, 0.3];
    // Страница 0 — разговор под теми же двумя CG, что потом крутит поршень; страница 1 — поршень: CG, реплика, смена двух картинок
    // без реплик, реплики после. Анимация забирает обе CG, своего альбома нет ни у одной страницы
    const { index, script, dump } = await buildGame(t, {
        pics: { p_c: cg, p_d: cg },
        events: { Bath: [
            [show(1, 'p_c'), ...lines('talk', 3), show(1, 'p_d'), ...lines('talk', 3, 4)],
            [show(1, 'p_c'), ...say('start'), ...swap('p_c', 'p_d', 8, 15), ...lines('after', 5)],
        ] },
    });
    const anim = index.albums.find((a) => a.key.startsWith('scenes/m1e1/') && a.anim);
    assert.ok(anim, dump());
    assert.ok(anim.script, `сценарий у альбома анимации: ${dump()}`);
    const text = said(await script(anim.key));
    assert.ok(text.includes('after 1') && text.includes('start'), text.join(' | '));
    assert.ok(!text.some((l) => l.startsWith('talk')), `разговор другой страницы — не сценарий анимации: ${text.join(' | ')}`);
});

test('без смены двух картинок: сценарий по длине реплик — тоже только со страницы, чей клип в альбоме', async (t) => {
    const cg = [W, H, 2, 0.3];
    // Петля из трёх CG (не смена двух картинок) на странице 1; длинный разговор под теми же CG — на странице 0
    const loop = (n) => Array.from({ length: n }, (_, i) => [show(1, ['p_a', 'p_b', 'p_c'][i % 3]), wait(8)]).flat();
    const talk = [show(1, 'p_a'), ...lines('talk', 4), show(1, 'p_b'), ...lines('talk', 4, 5)];
    // Реплик под петлёй мало — своего сценария у клипа нет: разговор страницы 0 альбому не достаётся, хоть он и длинный
    const short = await buildGame(t, { pics: { p_a: cg, p_b: cg, p_c: cg }, events: { Room: [talk, [show(1, 'p_a'), ...say('start'), ...loop(12)]] } });
    const a1 = short.index.albums.find((a) => a.key.startsWith('scenes/m1e1/') && a.anim);
    assert.ok(a1, short.dump());
    if (a1.script) assert.ok(!said(await short.script(a1.key)).some((l) => l.startsWith('talk')), `разговор страницы 0 у альбома: ${short.dump()}`);
    // Реплик под петлёй хватает на сцену — сценарий альбома с её страницы, без разговора страницы 0
    const long = await buildGame(t, { pics: { p_a: cg, p_b: cg, p_c: cg }, events: { Room: [talk, [show(1, 'p_a'), ...say('start'), ...loop(12), ...lines('own', 5)]] } });
    const a2 = long.index.albums.find((a) => a.key.startsWith('scenes/m1e1/') && a.anim);
    assert.ok(a2 && a2.script, long.dump());
    const text = said(await long.script(a2.key));
    assert.ok(text.includes('own 1') && !text.some((l) => l.startsWith('talk')), text.join(' | '));
});

test('название строки сцены не пустое: имя события «#693» — не пометка сервера, пометки из букв срезаются', () => {
    const { keyName } = require('../utils/keyName.js');
    assert.equal(keyName('scenes/m1e33/#693'), '#693');
    assert.equal(keyName('events/00012/#12#par'), '#12');
    assert.equal(keyName('scenes/ce1/Bath#par'), 'Bath');
    assert.equal(keyName('scenes/m106e66/Ada-Walk#sprite2'), 'Ada-Walk');
    assert.equal(keyName('img/pictures/hm01#parts'), 'hm01');
    assert.equal(keyName('scenes/ce3/Сцена#2'), 'Сцена');
    // Строки окна «Сцены» библиотеки — как у вкладки галереи игры: два события «#693» и «#694» — две строки со своими названиями
    const { tabRows } = require('./libraryScenes.js');
    const rows = tabRows([{ key: 'scenes/m1e33/#693', script: true, files: ['a'] }, { key: 'scenes/m1e34/#694', script: true, files: ['b'] },
        { key: 'scenes/ce1/Bath#par', script: true, files: ['c'] }], false);
    assert.deepEqual(rows.map((r) => r.title), ['#693', '#694', 'Bath']);
});

test('помехи поверх той же CG (меняются только листы-эффекты во весь холст) — не анимация; часть тела поверх CG — анимация', () => {
    const { analyze } = require('./galleryScenes.js');
    const kinds = { op: 'cg', noise: 'layer', noise2: 'layer', hip1: 'layer', hip2: 'layer', dark1: 'cg', dark2: 'cg' };
    const kind = (n) => kinds[n] || null;
    // Как общее событие «ノイズ»: поверх картинки вступления картинка 62 — Noise и Noise2 по очереди, по 5 кадров игры
    const shake = (a, b) => [show(1, 'op'), ...say('start'), ...Array.from({ length: 7 }, (_, i) => [show(2, i % 2 ? b : a), wait(5)]).flat(), ...say('end')];
    const full = [0, 0, 1, 1];
    const run = (list, boxes) => {
        const figure = (n) => (boxes[n] ? 'junk' : null);
        figure.box = (n) => boxes[n] || null;
        figure.tone = (n) => (boxes[n] ? 3 : null);
        return analyze([{ id: 'ce20', name: 'Сцена', where: '', list: [...list, c(0)] }], [], kind, () => false, Object.keys(kinds), null, () => false, null, { figure });
    };
    // Яркость листов одна и та же: правило затемнения их не ловит
    assert.deepEqual(run(shake('noise', 'noise2'), { noise: full, noise2: full }).clips, []);
    // Поршень поверх той же CG: рисунок картинок — часть холста (как слои CG у Saltmarsh) — по-прежнему анимация
    const hip = [0.65, 0.45, 0.85, 0.75];
    const real = run(shake('hip1', 'hip2'), { hip1: hip, hip2: hip });
    assert.deepEqual(real.clips.map((k) => !!k.swap), [true]);
    // Тёмная CG во весь экран (по замеру тоже «не фигура») — не слой-эффект: смена двух таких CG — поршень (Tidecaller)
    assert.deepEqual(run(shake('dark1', 'dark2'), { dark1: full, dark2: full }).clips.map((k) => !!k.swap), [true]);
    // Замера нет — в этом проходе анимация, листы просятся в замер
    const unknown = run(shake('noise', 'noise2'), {});
    assert.equal(unknown.clips.length, 1);
    assert.deepEqual([...unknown.figAsk].sort(), ['noise', 'noise2']);
});
