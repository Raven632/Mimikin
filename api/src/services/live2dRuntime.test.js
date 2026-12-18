// Поиск проигрывателя Live2D в папке игры (live2dRuntime.js). Файлы — короткие тексты-заглушки с приметами двух видов, какие бывают у
// игр: сборка pixi-live2d-display (cubism4ForMZ.js у Live2DInterfaceMZ) и плагин со своим рисовальщиком PIXI.Live2D (PictureLive2D).
// Самого Live2D в тестах нет
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const lr = require('./live2dRuntime.js');

// Сборка весит сотни килобайт, плагины меньше поиск не читает: заглушка добита комментарием
const pad = (text) => `${text}\n/*${'x'.repeat(110 * 1024)}*/`;
const PLD = (v) => pad(`//pixi-live2d-display\n(function (root, factory) { root["PIXI"] = root["PIXI"] || {}, root["PIXI"]["live2d"] = factory(root["PIXI"]); })(window, function () {\nvar VERSION = "${v}"; class Live2DModel {} class Cubism4ModelSettings {} });`);
const PL2D = `/*:\n * @plugindesc Live2D\n * @param json file\n * @type string[]\n * @default []\n *\n * @param disable auto loading\n * @type boolean\n * @default false\n *\n * @param voices\n * @type file[]\n */\n(function () { const p = PluginManager.parameters('PictureLive2D'); class Live2D extends PIXI.Container {}\nPIXI.Live2D = Live2D; function parse(r) { return r.data.FileReferences; } PIXI.Loader.registerPlugin({ use: parse }); })();`;
const CORE50 = '/**\n * Live2D Cubism Core\n */ var Live2DCubismCore; /* MocVersion_30 MocVersion_33 MocVersion_40 MocVersion_42 MocVersion_50 */';
const CORE42 = '/**\n * Live2D Cubism Core\n */ var Live2DCubismCore; /* MocVersion_30 MocVersion_33 MocVersion_40 MocVersion_42 */';
const MZ_MAIN = 'const scriptUrls = [\n "js/libs/pixi.js",\n "js/libs/pako.min.js",\n "js/rmmz_core.js",\n "js/rmmz_managers.js",\n "js/plugins.js"\n];';
const MV_HTML = '<script src="js/libs/pixi.js"></script><script src="js/libs/pixi-tilemap.js"></script><script src="js/libs/pixi-picture.js"></script><script src="js/libs/fpsmeter.js"></script>\n<script src="js/rpg_core.js"></script><script src="js/rpg_managers.js"></script><script src="js/plugins.js"></script><script src="js/main.js"></script>';
const PIXI5 = '/*!\n * pixi.js - v5.3.12\n */\nvar PIXI = {};';
const PIXI4 = '/*!\n * pixi.js - v4.5.4\n */\nvar PIXI = {};';

function game(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l2d-rt-'));
    for (const [rel, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    return root;
}
const plugins = (list) => `var $plugins =\n${JSON.stringify(list.map(([name, status]) => ({ name, status, description: '', parameters: { 'json file': '["a/a"]' } })))};`;

test('pld: сборка pixi-live2d-display в js/plugins, которую подключает включённый плагин, — pixi → ядро → сборка, без движка', async (t) => {
    const root = game({
        'js/main.js': MZ_MAIN, 'js/libs/pixi.js': PIXI5,
        'js/plugins.js': plugins([['live2dcubismcore.min', true], ['cubism4ForMZ', true], ['Live2DInterfaceMZ', true]]),
        'js/plugins/live2dcubismcore.min.js': CORE50, 'js/plugins/cubism4ForMZ.js': PLD('0.3.0'), 'js/plugins/Live2DInterfaceMZ.js': 'PIXI.live2d.Live2DModel.from(x);',
    });
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    assert.deepStrictEqual(await lr.find(root, 5), {
        driver: 'pld', scripts: ['js/libs/pixi.js', 'js/plugins/live2dcubismcore.min.js', 'js/plugins/cubism4ForMZ.js'], lib: '0.3.0', pixi: '5.3.12', moc: 5,
    });
});

test('pld в js/libs; сборка не для этого PIXI (0.4 — PIXI 6, у игры 5) — не берём; ядро старее моделей — проигрывателя нет', async (t) => {
    const root = game({ 'js/main.js': MZ_MAIN, 'js/libs/pixi.js': PIXI5, 'js/plugins.js': plugins([]), 'js/libs/live2dcubismcore.min.js': CORE50, 'js/libs/cubism4.min.js': PLD('0.3.1') });
    const old = game({ 'js/main.js': MZ_MAIN, 'js/libs/pixi.js': PIXI5, 'js/plugins.js': plugins([]), 'js/libs/live2dcubismcore.min.js': CORE50, 'js/libs/cubism4.min.js': PLD('0.4.0') });
    t.after(() => { for (const r of [root, old]) fs.rmSync(r, { recursive: true, force: true }); });
    assert.deepStrictEqual((await lr.find(root, 5)).scripts, ['js/libs/pixi.js', 'js/libs/live2dcubismcore.min.js', 'js/libs/cubism4.min.js'], 'не подключённая — тоже годится');
    assert.strictEqual(await lr.find(old, 5), null, 'сборка для PIXI 6 при PIXI 5');
    fs.writeFileSync(path.join(root, 'js', 'libs', 'live2dcubismcore.min.js'), CORE42);
    assert.strictEqual(await lr.find(root, 5), null, 'ядро 4.2 не читает модели Cubism 5');
    assert.ok(await lr.find(root, 4), 'модели 4.2 — читает');
});

test('pl2d: включённый плагин с PIXI.Live2D — движок игры, plugins.js, ядро, плагин; списки из шапки плагина — пустыми; MV — с pixi-tilemap', async (t) => {
    const mz = game({
        'js/main.js': MZ_MAIN, 'js/libs/pixi.js': PIXI5, 'js/libs/live2dcubismcore.min.js': CORE50, 'js/plugins/PictureLive2D.js': PL2D,
        'js/plugins.js': plugins([['PictureLive2D', true]]),
    });
    const mv = game({
        'index.html': MV_HTML, 'js/libs/pixi.js': PIXI4, 'js/libs/pixi-tilemap.js': '', 'js/libs/pixi-picture.js': '', 'js/libs/live2dcubismcore.min.js': CORE50,
        'js/plugins/PictureLive2D.js': PL2D, 'js/plugins.js': plugins([['PictureLive2D', true]]),
    });
    const off = game({ 'js/main.js': MZ_MAIN, 'js/libs/pixi.js': PIXI5, 'js/libs/live2dcubismcore.min.js': CORE50, 'js/plugins/PictureLive2D.js': PL2D, 'js/plugins.js': plugins([['PictureLive2D', false]]) });
    t.after(() => { for (const r of [mz, mv, off]) fs.rmSync(r, { recursive: true, force: true }); });
    assert.deepStrictEqual(await lr.find(mz, 5), {
        driver: 'pl2d', scripts: ['js/libs/pixi.js', 'js/rmmz_core.js', 'js/rmmz_managers.js', 'js/plugins.js', 'js/libs/live2dcubismcore.min.js', 'js/plugins/PictureLive2D.js'],
        plugin: 'PictureLive2D', empty: ['json file', 'voices'], pixi: '5.3.12', moc: 5,
    });
    assert.deepStrictEqual((await lr.find(mv, 3)).scripts, ['js/libs/pixi.js', 'js/libs/pixi-tilemap.js', 'js/libs/pixi-picture.js', 'js/rpg_core.js', 'js/rpg_managers.js', 'js/plugins.js', 'js/libs/live2dcubismcore.min.js', 'js/plugins/PictureLive2D.js']);
    assert.strictEqual(await lr.find(off, 5), null, 'выключенный плагин не берём');
});

test('несколько кандидатов: подключённая сборка — первой, потом плагин pl2d, потом сборка, которую ничто не зовёт; без ядра или pixi — ничего', async (t) => {
    const both = game({
        'js/main.js': MZ_MAIN, 'js/libs/pixi.js': PIXI5, 'js/libs/live2dcubismcore.min.js': CORE50, 'js/plugins/PictureLive2D.js': PL2D, 'js/libs/stray-cubism4.js': PLD('0.3.0'),
        'js/plugins.js': plugins([['PictureLive2D', true]]),
    });
    t.after(() => fs.rmSync(both, { recursive: true, force: true }));
    assert.strictEqual((await lr.find(both, 5)).driver, 'pl2d');
    fs.writeFileSync(path.join(both, 'js', 'plugins.js'), plugins([['PictureLive2D', true], ['Loader', true]]));
    fs.writeFileSync(path.join(both, 'js', 'plugins', 'Loader.js'), 'load("js/libs/stray-cubism4.js");');
    assert.strictEqual((await lr.find(both, 5)).driver, 'pld', 'сборку зовёт включённый плагин');
    fs.rmSync(path.join(both, 'js', 'libs', 'live2dcubismcore.min.js'));
    assert.strictEqual(await lr.find(both, 5), null, 'без ядра');
});

test('приметы и разбор шапок: ядро → версия moc, сборка → версия и нужный PIXI, плагин не путается со сборкой', () => {
    assert.strictEqual(lr.mocOfText(CORE50), 5);
    assert.strictEqual(lr.mocOfText(CORE42), 4);
    assert.strictEqual(lr.cubismOfText(CORE50), '5.0');
    assert.strictEqual(lr.pldVersion(PLD('0.5.0-beta')), '0.5.0-beta');
    // Сборка с GitHub (dist/cubism4.min.js): версия с «v» в конце файла, шапки нет
    assert.strictEqual(lr.pldVersion('!function(t,e){t.PIXI.live2d=t.PIXI.live2d||{}}(this,(function(t){t.VERSION="v0.5.0-beta",t.XHRLoader=Te}));'), '0.5.0-beta');
    assert.deepStrictEqual(['0.3.0', '0.4.0', '0.5.0-beta', ''].map(lr.pldPixi), [5, 6, 7, 0]);
    assert.ok(lr.isPld(PLD('0.3.0')) && !lr.isPld(PL2D));
    assert.ok(lr.isPl2d(PL2D) && !lr.isPl2d(PLD('0.3.0')));
    assert.deepStrictEqual(lr.listParams(PL2D), ['json file', 'voices']);
});
