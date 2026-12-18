// Поиск проигрывателя Spine в папке игры (spineRuntime.js). Файлы — короткие тексты-заглушки с приметами pixi-spine трёх видов,
// какие бывают у игр: сборка на все версии (3.x UMD), ветка 1.x/2.x одной версии отдельным файлом и та же ветка внутри плагина.
// Самого рантайма Spine в тестах нет
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sr = require('./spineRuntime.js');

const UMD = 'var pixi_spine; function detectSpineVersion(v) {} var VER37 = 37, VER38 = 38, VER40 = 40, VER41 = 41;\nfunction SkeletonJson() {} function SkeletonBinary() {}\nif (typeof pixi_spine !== "undefined") { Object.assign(this.PIXI.spine, pixi_spine); }';
const ONE38 = 'var pixi_spine; (function (pixi_spine) { function SkeletonJson() {} if (root.skins.length) {} })(pixi_spine || (pixi_spine = {}));\nPIXI.spine = pixi_spine;';
const ONE37 = 'var pixi_spine; function SkeletonJson() {} for (var skinName in root.skins) {}\nPIXI.spine = pixi_spine;';
// Плагин со встроенным рантаймом весит сотни килобайт: маленькие плагины поиск не читает
const EMBED = `/*: @plugindesc Spine player */\n${ONE38}\n/*${'x'.repeat(120 * 1024)}*/`;

function game(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-rt-'));
    for (const [rel, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    return root;
}
const plugins = (list) => `var $plugins =\n${JSON.stringify(list.map(([name, status]) => ({ name, status, description: '', parameters: { a: '1' } })))};`;
const MZ_MAIN = 'const scriptUrls = [\n "js/libs/pixi.js",\n "js/libs/pako.min.js",\n "js/rmmz_core.js",\n "js/rmmz_managers.js",\n "js/rmmz_windows.js",\n "js/plugins.js"\n];';

test('библиотека в js/libs: та, что подключает включённый плагин, раньше лежащей без дела; версии — по коду', async (t) => {
    const root = game({
        'js/main.js': MZ_MAIN, 'js/libs/pixi.js': '/*!\n * pixi.js - v5.3.12\n */', 'js/libs/a-spine-old.js': ONE37, 'js/libs/pixi-spine.js': UMD,
        'js/plugins.js': plugins([['PictureSpine', true], ['Off', false]]), 'js/plugins/PictureSpine.js': "js.src = 'js/libs/pixi-spine.js';",
        'js/plugins/Off.js': 'a-spine-old.js',
    });
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    assert.deepStrictEqual(await sr.find(root, ['3.7.94']), { scripts: ['js/libs/pixi.js', 'js/libs/pixi-spine.js'], reads: ['3.7', '3.8', '4.0', '4.1'], binary: true, pixi: '5.3.12' });
});

test('рантайм внутри включённого плагина: перед ним движок игры по её списку и plugins.js, имя плагина — для параметров', async (t) => {
    const root = game({
        'js/main.js': MZ_MAIN, 'js/libs/pixi.js': '', 'js/plugins.js': plugins([['PKD_Player', true], ['Big_Off', false]]),
        'js/plugins/PKD_Player.js': EMBED, 'js/plugins/Big_Off.js': EMBED.replace('PIXI.spine = pixi_spine', 'PIXI.spine = pixi_spine /* off */'),
    });
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    assert.deepStrictEqual(await sr.find(root, ['3.8.87']), {
        scripts: ['js/libs/pixi.js', 'js/rmmz_core.js', 'js/rmmz_managers.js', 'js/rmmz_windows.js', 'js/plugins.js', 'js/plugins/PKD_Player.js'],
        plugin: 'PKD_Player', reads: ['3.8'], binary: false, pixi: '',
    });
    // Плагин выключен — его рантайм не берём; другого нет — null
    fs.writeFileSync(path.join(root, 'js', 'plugins.js'), plugins([['PKD_Player', false]]));
    assert.strictEqual(await sr.find(root), null);
});

test('MV: список скриптов из index.html; без main.js движок — по именам файлов; без pixi.js — null', async (t) => {
    const engine = Object.fromEntries(['core', 'managers', 'objects', 'scenes', 'sprites', 'windows'].map((n) => [`js/rpg_${n}.js`, '']));
    const root = game({
        'index.html': '<script type="text/javascript" src="js/libs/pixi.js?v=2"></script><script src="./js/rpg_core.js"></script><script src="https://evil.example/x.js"></script>',
        'js/libs/pixi.js': ' * pixi.js - v4.5.4', 'js/libs/pixi-spine.js': ONE38, 'js/plugins.js': plugins([]),
    });
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    assert.deepStrictEqual(await sr.scriptList(root), ['js/libs/pixi.js', 'js/rpg_core.js']);
    // Библиотеку ничто не подключает — она запасная, но другой нет
    assert.deepStrictEqual(await sr.find(root, ['3.8.99']), { scripts: ['js/libs/pixi.js', 'js/libs/pixi-spine.js'], reads: ['3.8'], binary: false, pixi: '4.5.4' });

    // Плагин со встроенным рантаймом, а списка движка нет (index.html без него): берём файлы движка MV с диска
    const mv = game({ ...engine, 'index.html': '<script src="js/libs/pixi.js"></script>', 'js/libs/pixi.js': '', 'js/plugins.js': plugins([['Embed', true]]), 'js/plugins/Embed.js': EMBED });
    t.after(() => fs.rmSync(mv, { recursive: true, force: true }));
    assert.deepStrictEqual((await sr.find(mv)).scripts, ['js/libs/pixi.js', ...Object.keys(engine), 'js/plugins.js', 'js/plugins/Embed.js']);

    const bare = game({ 'js/libs/pixi-spine.js': UMD, 'js/main.js': 'const scriptUrls = ["js/libs/pako.min.js"];' });
    t.after(() => fs.rmSync(bare, { recursive: true, force: true }));
    assert.strictEqual(await sr.find(bare), null, 'pixi.js нет — рантайму не на чем работать');
});

test('несколько рантаймов: один на рамку — тот, что читает больше наборов игры; при равенстве — по порядку', async (t) => {
    const root = game({
        'js/main.js': MZ_MAIN, 'js/libs/pixi.js': '', 'js/libs/b-spine.js': UMD,
        'js/plugins.js': plugins([['Embed', true]]), 'js/plugins/Embed.js': EMBED,
    });
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    assert.strictEqual((await sr.find(root, ['3.8.87'])).plugin, 'Embed', 'оба читают 3.8 — первым плагин игры');
    assert.deepStrictEqual((await sr.find(root, ['4.1.24', '4.1-from-4.2.43', '3.8.87'])).scripts, ['js/libs/pixi.js', 'js/libs/b-spine.js']);
});

test('приметы: что такое pixi-spine и какие версии он читает; пути из списка игры — только вниз по её папке', () => {
    assert.strictEqual(sr.isRuntime(UMD), true);
    assert.strictEqual(sr.isRuntime(ONE38), true);
    assert.strictEqual(sr.isRuntime('PIXI.spine.Spine; new PIXI.spine.Spine(data)'), false, 'плагин, который рантайм только зовёт');
    assert.strictEqual(sr.isRuntime('function SkeletonJson() {}'), false, 'другой проигрыватель Spine — не наш PIXI.spine');
    assert.deepStrictEqual(sr.readsOf(ONE37), { reads: ['3.7'], binary: false });
    assert.deepStrictEqual(sr.readsOf('PIXI.spine = pixi_spine; SkeletonJson'), { reads: [], binary: false });
    assert.deepStrictEqual(['3.8.99', '4.1-from-4.2.43', '', 'x'].map(sr.minorOf), ['3.8', '4.1', '', '']);
    assert.deepStrictEqual(['./js/a.js?v=1', 'js\\b.js', '../x.js', '/abs.js', 'http://x/y.js', '//x/y.js', 'js/../../a.js', ''].map(sr.cleanRel), ['js/a.js', 'js/b.js', '', '', '', '', '', '']);
});

test('память: по ключу (игра и ревизия папки) рантайм ищется один раз', async (t) => {
    const root = game({ 'js/main.js': MZ_MAIN, 'js/libs/pixi.js': '', 'js/libs/pixi-spine.js': ONE38, 'js/plugins.js': plugins([]) });
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const first = await sr.runtimeFor('G\n1', root, ['3.8.1']);
    fs.rmSync(path.join(root, 'js', 'libs', 'pixi-spine.js'));
    assert.deepStrictEqual(await sr.runtimeFor('G\n1', root, ['3.8.1']), first, 'та же ревизия — из памяти');
    assert.strictEqual(await sr.runtimeFor('G\n2', root, ['3.8.1']), null, 'другая ревизия — заново');
});
