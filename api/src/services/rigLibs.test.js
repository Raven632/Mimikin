// Свои проигрыватели владельца (rigLibs.js): вид файла по тексту, отказы, список на диске и сборка запасного проигрывателя из
// загруженного. Файлы — короткие тексты-заглушки с приметами PixiJS, pixi-spine, ядра Live2D и pixi-live2d-display; настоящих
// сторонних файлов в тестах нет
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const libs = require('./rigLibs.js');

const PIXI = (v) => `/*!\n * pixi.js - v${v}\n * Compiled\n */\nvar PIXI = (function (exports) { return exports; })({});`;
const SPINE2 = '/* pixi-spine - v2.1.14 */\nvar pixi_spine; function SkeletonJson() {} if (root.skins.length) {} PIXI.Loader.registerPlugin(x);\nPIXI.spine = pixi_spine;';
const SPINE1 = 'var pixi_spine; function SkeletonJson() {} if (root.skins.length) {} new PIXI.loaders.Loader();\nPIXI.spine = pixi_spine;';
const CORE = '/**\n * Live2D Cubism Core\n * (C) 2019 Live2D Inc.\n */\nvar Live2DCubismCore; /* MocVersion_30 MocVersion_33 MocVersion_40 MocVersion_42 MocVersion_50 */';
const PLD = (v) => `(function (root, f) { root["PIXI"]["live2d"] = f(); })(window, function () { var VERSION = "${v}"; class Live2DModel {} class Cubism4ModelSettings {} });`;
const PLUGIN = '/*: @plugindesc Spine */ var p = PluginManager.parameters("PictureSpine"); var pixi_spine; function SkeletonJson() {} PIXI.spine = pixi_spine;';

function place() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-libs-'));
    libs.setDependencies({ mediaDir: path.join(root, '_media') });
    return root;
}
function game(root, id, files) {
    const dir = path.join(root, id);
    for (const [rel, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), text);
    }
    return dir;
}
const reason = (p) => p.then(() => 'ok', (e) => e.reason);

test('вид файла — по тексту: PixiJS, pixi-spine (для какого PIXI и какие версии читает), ядро Live2D, pixi-live2d-display; плагин игры и чужое — отказ', () => {
    assert.deepStrictEqual(libs.kindOf(PIXI('5.3.12')), { kind: 'pixi', version: '5.3.12', pixi: 5 });
    assert.deepStrictEqual(libs.kindOf(SPINE2), { kind: 'spine', version: '2.1.14', pixi: 5, reads: ['3.8'], binary: false });
    assert.deepStrictEqual(libs.kindOf(SPINE1), { kind: 'spine', version: '', pixi: 4, reads: ['3.8'], binary: false });
    assert.deepStrictEqual(libs.kindOf(CORE), { kind: 'core', version: '5.0', moc: 5 });
    assert.deepStrictEqual(libs.kindOf(PLD('0.4.0')), { kind: 'l2d', version: '0.4.0', pixi: 6 });
    assert.deepStrictEqual(libs.kindOf(PLUGIN), { reason: 'plugin' });
    // Сборка или ядро в обёртке плагина RPG Maker — всё равно сборка и ядро: отказ «плагин» тут был бы непонятен
    const wrap = (t) => `${t}\nvar params = PluginManager.parameters("cubism4ForMZ");`;
    assert.deepStrictEqual(libs.kindOf(wrap(PLD('0.3.0'))), { kind: 'l2d', version: '0.3.0', pixi: 5 });
    assert.deepStrictEqual(libs.kindOf(wrap(CORE)), { kind: 'core', version: '5.0', moc: 5 });
    // Обычный плагин, который только зовёт сборку (те же слова, своей версии нет), — плагин, а не запасной проигрыватель
    const caller = wrap('var m = PIXI.live2d.Live2DModel.from(new Cubism4ModelSettings(json));');
    assert.deepStrictEqual(libs.kindOf(caller), { reason: 'plugin' });
    assert.deepStrictEqual(libs.kindOf('console.log(1)'), { reason: 'unknown' });
    assert.strictEqual(libs.cleanName('../../etc/<evil>.js'), 'evil.js');
    assert.strictEqual(libs.cleanName(''), 'file.js');
});

test('загрузка: файл по хешу и строка в списке; повтор, не текст, чужое, больше 8 МБ и больше 24 файлов — отказ; удаление', async (t) => {
    const root = place();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const a = await libs.add('pixi.min.js', Buffer.from(PIXI('5.3.12')));
    assert.match(a.sha256, /^[0-9a-f]{64}$/);
    assert.strictEqual(fs.readFileSync(path.join(root, '_media', '.rig-libs', `${a.sha256}.js`), 'utf8'), PIXI('5.3.12'));
    assert.strictEqual(await libs.file(a.sha256), path.join(root, '_media', '.rig-libs', `${a.sha256}.js`));
    assert.strictEqual(await reason(libs.add('again.js', Buffer.from(PIXI('5.3.12')))), 'same');
    assert.strictEqual(await reason(libs.add('bin.js', Buffer.from([0x50, 0x00, 0x51]))), 'not-js');
    assert.strictEqual(await reason(libs.add('bad.js', Buffer.from([0xff, 0xfe, 0x41]))), 'not-js', 'не UTF-8');
    assert.strictEqual(await reason(libs.add('x.js', Buffer.from('alert(1)'))), 'unknown');
    assert.strictEqual(await reason(libs.add('PictureSpine.js', Buffer.from(PLUGIN))), 'plugin');
    assert.strictEqual(await reason(libs.add('big.js', Buffer.alloc(libs.SIZE_MAX + 1, 0x20))), 'too-big');
    // Список переживает перезапуск: читается с диска
    libs.setDependencies({ mediaDir: path.join(root, '_media') });
    assert.deepStrictEqual((await libs.list()).map((x) => [x.name, x.kind, x.version]), [['pixi.min.js', 'pixi', '5.3.12']]);
    for (let i = 1; i < libs.COUNT_MAX; i++) await libs.add(`p${i}.js`, Buffer.from(PIXI(`5.3.${100 + i}`)));
    assert.strictEqual(await reason(libs.add('one-more.js', Buffer.from(PIXI('5.4.0')))), 'too-many');
    assert.strictEqual(await libs.remove(a.sha256), true);
    assert.strictEqual(await libs.remove(a.sha256), false);
    assert.strictEqual(await libs.file(a.sha256), null);
    assert.strictEqual(fs.existsSync(path.join(root, '_media', '.rig-libs', `${a.sha256}.js`)), false);
    assert.strictEqual(await libs.file('../index.json'), null);
});

test('запасной Spine: pixi-spine, читающий версии наборов игры, с PIXI игры той же версии, иначе с загруженным PixiJS', async (t) => {
    const root = place();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const mz = game(root, 'MZ', { 'js/main.js': 'const scriptUrls = ["js/libs/pixi.js"];', 'js/libs/pixi.js': PIXI('5.3.12') });
    const mv = game(root, 'MV', { 'index.html': '<script src="js/libs/pixi.js"></script>', 'js/libs/pixi.js': PIXI('4.5.4') });
    assert.strictEqual(await libs.spareSpine(mz, ['3.8.99']), null, 'ничего не загружено');
    const sp = await libs.add('pixi-spine.js', Buffer.from(SPINE2));
    assert.deepStrictEqual(await libs.spareSpine(mz, ['3.8.99']), { scripts: ['js/libs/pixi.js', { lib: sp.sha256 }], reads: ['3.8'], binary: false, pixi: '5.3.12', spare: true });
    assert.strictEqual(await libs.spareSpine(mv, ['3.8.99']), null, 'MV с PIXI 4: pixi-spine 2.x ему не подходит, PixiJS 5 нет');
    const px = await libs.add('pixi.js', Buffer.from(PIXI('5.3.12')));
    assert.deepStrictEqual((await libs.spareSpine(mv, ['3.8.99'])).scripts, [{ lib: px.sha256 }, { lib: sp.sha256 }]);
});

test('запасной Live2D: сборка pixi-live2d-display, ядро игры (если читает модели, иначе загруженное) и PIXI для сборки', async (t) => {
    const root = place();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const mz = game(root, 'MZ', {
        'js/main.js': 'const scriptUrls = ["js/libs/pixi.js"];', 'js/libs/pixi.js': PIXI('5.3.12'),
        'js/libs/live2dcubismcore.min.js': '/* MocVersion_30 MocVersion_33 MocVersion_40 MocVersion_42 */',
    });
    const build = await libs.add('cubism4.min.js', Buffer.from(PLD('0.3.0')));
    assert.deepStrictEqual(await libs.spareLive2D(mz, 4), { driver: 'pld', scripts: ['js/libs/pixi.js', 'js/libs/live2dcubismcore.min.js', { lib: build.sha256 }], pixi: '5.3.12', lib: '0.3.0', moc: 4, spare: true });
    assert.strictEqual(await libs.spareLive2D(mz, 5), null, 'ядро игры не читает Cubism 5, своего ядра нет');
    const core = await libs.add('live2dcubismcore.min.js', Buffer.from(CORE));
    assert.deepStrictEqual((await libs.spareLive2D(mz, 5)).scripts, ['js/libs/pixi.js', { lib: core.sha256 }, { lib: build.sha256 }]);
    // Сборка для PIXI 7 при PIXI игры 5 — нужен загруженный PixiJS 7
    await libs.remove(build.sha256);
    const b7 = await libs.add('cubism4-05.min.js', Buffer.from(PLD('0.5.0-beta')));
    assert.strictEqual(await libs.spareLive2D(mz, 5), null);
    const p7 = await libs.add('pixi7.min.js', Buffer.from(PIXI('7.4.3')));
    assert.deepStrictEqual((await libs.spareLive2D(mz, 5)).scripts, [{ lib: p7.sha256 }, { lib: core.sha256 }, { lib: b7.sha256 }]);
});
