// Эталонные склейки (utils/composeFixture.js): граф ffmpeg сервера (sceneCompose.js) против кадра, посчитанного по формулам движка.
// Точки берём с выхода графа, до сжатия в WebP: потери кодека к склейке не относятся
const { test } = require('node:test');
const assert = require('node:assert');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const compose = require('./sceneCompose.js');
const { GalleryService, movedFrames, frameHash } = require('./gallery.js');
const fx = require('../utils/composeFixture.js');

const noFfmpeg = spawnSync('ffmpeg', ['-version']).status !== 0 && 'нет ffmpeg';

// Кадр рецепта точками RGB — тем же графом, что у сервера, только на выходе точки, а не WebP
async function render(dir, layers, screen = fx.SCREEN) {
    const g = compose.graph([{ layers, thumb: false }], screen);
    const inputs = [];
    for (const rel of g.keys) {
        const file = path.join(dir, path.basename(rel));
        await fsp.writeFile(file, fx.png(fx.PICS[rel]));
        inputs.push('-i', file);
    }
    const r = spawnSync('ffmpeg', ['-v', 'error', ...inputs, '-filter_complex', g.filter, '-map', `[${g.outs[0].label}]`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 1 << 28 });
    assert.strictEqual(r.status, 0, String(r.stderr));
    return r.stdout;
}

test('эталон склейки: кадр сервера (ffmpeg) — как по формулам движка', { skip: noFfmpeg }, async (t) => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'golden-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    // Единица — округление до целого после каждого слоя, две — ещё и холст слоя с режимом
    for (const [name, layers] of fx.FRAMES) {
        const d = fx.differ(await render(dir, layers), fx.golden(layers).px);
        assert.ok(d.max <= 2 && d.mean < 0.5, `${name}: наибольшая разница ${d.max}, средняя ${d.mean.toFixed(2)}`);
    }
});

test('склейка: огромный слой — видимая часть вырезается до масштаба, и точки те же, что у слоя целиком', { skip: noFfmpeg }, async (t) => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cut-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    const screen = { w: 640, h: 360 };
    const draw = (file, layers) => {
        const g = compose.graph([{ layers, thumb: false }], screen);
        const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-filter_complex', g.filter, '-map', `[${g.outs[0].label}]`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 1 << 28 });
        assert.strictEqual(r.status, 0, String(r.stderr));
        return r.stdout;
    };
    // [размер источника, место, сколько точек слоя осталось считать — доля от целого, не больше]. 200 % — вырезка с двух сторон,
    // 150 и 122 % — шаг масштаба не точный, с одной; с режимом наложения и от центра — как у обычного слоя
    for (const [iw, ih, l, left] of [
        [1700, 1300, { zx: 200, zy: 200, x: -1501, y: -1000 }, 0.05],
        [2000, 2600, { zx: 122, zy: 150, o: 1, x: 900, y: 1500, op: 160, b: 3 }, 0.6],
    ]) {
        const file = path.join(dir, `${iw}.png`);
        assert.strictEqual(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${iw}x${ih}:d=1,format=rgba,noise=alls=60:allf=t:all_seed=7`, '-frames:v', '1', file]).status, 0);
        const layer = { rel: 'a.png', ...l };
        const cut = compose.cutOf({ ...layer, iw, ih }, screen);
        const whole = compose.pointsOf([{ layers: [{ ...layer, iw, ih }] }], { w: 1e5, h: 1e5 }) - iw * ih;
        assert.ok(cut && cut.w * cut.h <= whole * left, `${iw}×${ih}: вырезка ${JSON.stringify(cut)} из ${whole} точек`);
        assert.ok(draw(file, [layer]).equals(draw(file, [{ ...layer, iw, ih }])), `${iw}×${ih}: точки те же`);
    }
    // Нечётный источник, кадр листа, неизвестный размер и малый выигрыш — слой целиком, прежней строкой
    const far = { rel: 'a.png', zx: 400, zy: 400, x: -900, y: -900 };
    assert.strictEqual(compose.cutOf({ ...far, iw: 1701, ih: 1301 }, screen), null);
    assert.strictEqual(compose.cutOf({ ...far, iw: 1700, ih: 1300, cell: { i: 0, n: 4, dir: 'h' } }, screen), null);
    assert.strictEqual(compose.cutOf(far, screen), null);
    assert.strictEqual(compose.cutOf({ rel: 'a.png', iw: 816, ih: 624, zx: 200, zy: 200 }, screen), null);
});

test('склейка: режим наложения — в адресе кадра только у слоя 1–3, адреса прочих прежние; сердечко переезжает; браузеру и помощнику режим доходит', async () => {
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: '/nowhere', mediaDir: '/nowhere/_media' });
    const L = (rel, extra = {}) => ({ rel: `img/pictures/${rel}.png`, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
    const plain = [L('bg'), L('light')], lit = [L('bg'), L('light', { b: 1 })];
    // Хэш снят с кода до режимов: другой осиротил бы все кадры и сердечки, что уже есть
    assert.strictEqual(frameHash(plain), 'a15f22720c854f672003');
    assert.strictEqual(frameHash([L('bg'), L('light', { b: 0 })]), 'a15f22720c854f672003');
    assert.strictEqual(frameHash([L('bg'), L('light', { b: 30 })]), 'a15f22720c854f672003', 'движок рисует такой слой обычным');
    assert.strictEqual(frameHash([L('bg'), L('light', { b: '2' })]), 'a15f22720c854f672003');
    assert.strictEqual(new Set([plain, lit, [L('bg'), L('light', { b: 2 })], [L('bg'), L('light', { b: 3 })]].map((l) => frameHash(l))).size, 4);
    // Прежняя сборка режима не знала: тот же кадр, у которого он появился, — тот же
    assert.deepStrictEqual(movedFrames({ was: plain }, { now: lit }, ['now']), { was: 'now' });
    // Рецепт браузеру — с режимом; слой помощнику — с ним же и только с настоящим
    const h = frameHash(lit);
    svc.scenesOf = async () => ({ [h]: lit });
    svc.cached = async () => ({ screen: { w: 816, h: 624 }, albums: [] });
    svc.resolve = async () => ({ root: '/nowhere/G' });
    const got = await svc.recipes('G', [`@cg/${h}`]);
    assert.strictEqual(got[`@cg/${h}`].layers[1].b, 1);
    assert.deepStrictEqual(lit.map((l) => compose.wireLayer(l).b), [undefined, 1]);
    assert.ok(!('b' in compose.wireLayer(L('light', { b: 30 }))));
    assert.deepStrictEqual(compose.unwire({ s: 'abc', ...compose.wireLayer(lit[1]) }), { rel: 'abc', x: 0, y: 0, zx: 100, zy: 100, op: 255, o: 0, b: 1 });
});

test('склейка: предел времени ffmpeg — по числу точек: обычному кадру прежние 30 с, восьми слоям 4000×3056 — полторы минуты, не больше пяти минут', { skip: noFfmpeg }, async (t) => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'limit-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'a.png');
    await fsp.writeFile(file, fx.png(Object.values(fx.PICS)[0]));
    const svc = new GalleryService();
    const waits = [];
    const real = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', (fn, ms, ...rest) => { if (ms >= 10000) waits.push(ms / 1000); return real(fn, ms, ...rest); });
    // Размер источника — заявленный: сам файл мал, чтобы тест не ждал настоящей тяжёлой склейки
    const run = (layers) => svc.renderInto([{ out: path.join(dir, 'f.webp'), thumb: path.join(dir, 't.webp'), layers }], fx.SCREEN, { inputs: ['-i', file], inputOf: new Map(layers.map((l) => [compose.srcKey(l), 0])), place: false });
    const heavy = (n, iw, ih, z = 42) => Array.from({ length: n }, (_, i) => ({ rel: `${i}.png`, iw, ih, zx: z, zy: z }));
    await run(heavy(3, 816, 624));
    await run(heavy(8, 4000, 3056));
    await run(heavy(8, 30000, 30000, 5));
    await run([{ rel: 'a.png' }]);
    assert.deepStrictEqual(waits, [30, 90, 300, 30]);
});
