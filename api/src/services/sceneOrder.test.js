const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pluginList, roomList, orderRows, arrange, nameAlbums, isEnding } = require('./sceneOrder.js');

// Порядок и названия сцен из самой игры: список плагина, комната воспоминаний, номера, концовки. Игра здесь — только данные

// Карта: события — [номер, x, y, кого зовёт]
const room = (name, events, up = 0, order = 1) => ({ name, up, order, w: 9, h: 9, events: new Map(events.map(([id, x, y, ...ces]) => [id, { x, y, pages: [{ scan: { calls: ces.map((ce) => ({ ce })), trans: [] } }] }])) });
const world = (maps, ces = {}) => ({ maps: new Map(Object.entries(maps).map(([id, m]) => [Number(id), m])), ces: new Map(Object.entries(ces).map(([id, calls]) => [Number(id), { scan: { calls: calls.map((ce) => ({ ce })), trans: [] } }])) });
const row = (id, name, file = '', album = name) => ({ id, name, title: name, file, album });
const names = (rows) => rows.map((r) => r.name);

test('список сцен плагина: данные в коде плагина (MV), в файле (MZ) и в параметрах; выключенный плагин и чужой путь — без списка', async () => {
    const read = (files) => async (rel) => files[rel] || '';
    const on = (name, parameters = {}, status = true) => [{ name, status, parameters }];
    const code = `var settings = {\n  // комментарий с { скобкой\n  "rec_cg_max": 2,\n  "rec_cg_set": {\n    "1": { "title": "\\\\C[2]Озеро {1}", "common_event_id": 70, "switch_id": 1 }, /* второй */\n    "2": { "title": "Баня", "common_event_id": 71, },\n  }\n};\nalert(1);`;
    assert.deepStrictEqual(await pluginList(on('RecollectionMode'), read({ 'js/plugins/RecollectionMode.js': code })), [{ id: 'ce70', title: 'Озеро {1}' }, { id: 'ce71', title: 'Баня' }]);
    const mz = { 'img/system/List.json': '﻿[{"title":"A","common_event_id":"5"},{"title":"пусто"}]' };
    assert.deepStrictEqual(await pluginList(on('RecollectionModeMZ', { recoCgSettingList: 'List.json' }), read(mz)), [{ id: 'ce5', title: 'A' }]);
    assert.deepStrictEqual(await pluginList(on('RecollectionModeMZ', { recoCgSettingList: '../List.json' }), read({ 'img/system/../List.json': mz['img/system/List.json'] })), []);
    assert.deepStrictEqual(await pluginList(on('RecollectionMode', {}, false), read({ 'js/plugins/RecollectionMode.js': code })), []);
    assert.deepStrictEqual(await pluginList(on('RecollectionMode'), read({ 'js/plugins/RecollectionMode.js': '"rec_cg_set": { "1": oops }' })), []);
});

test('комната воспоминаний: порядок — по рядам или по номерам событий, какой ближе к номерам сцен; комната на пару сцен — не список', () => {
    const ids = new Set(['ce11', 'ce12', 'ce13', 'ce14', 'ce15', 'm2e9p0']);
    const list = (maps, ces) => roomList(world(maps, ces), ids).map((x) => x.id);
    // По номерам событий 14, 12, 13, 11 — вразброс, по рядам — подряд; обёртка ce50 зовёт сцену 13
    assert.deepStrictEqual(list({ 1: room('回想部屋', [[1, 5, 2, 14], [2, 5, 1, 12], [3, 1, 2, 50], [4, 1, 1, 11]]) }, { 50: [13] }), ['ce11', 'ce12', 'ce13', 'ce14']);
    // Здесь наоборот: события заведены по порядку, а стоят где придётся
    assert.deepStrictEqual(list({ 1: room('Memory Room', [[1, 5, 9, 11], [2, 1, 1, 12], [3, 3, 5, 13], [4, 2, 0, 14]]) }), ['ce11', 'ce12', 'ce13', 'ce14']);
    assert.deepStrictEqual(list({ 1: room('Галерея', [[1, 0, 0, 11, 12]]), 2: room('Город', [[1, 0, 0, 11, 12, 13, 14, 15]]), 3: room('回想用', [[1, 0, 0, 11, 12, 13, 14, 15]]) }), []);
});

test('порядок сцен: список игры, сцена не из него — за своим альбомом или в конце; ряд с номерами — по номерам', () => {
    const rows = [row('ce5', 'Пятая'), row('ce1', 'Первая'), row('', 'Гость первой', '', 'Первая'), row('m1e1p0', 'Чужая'), row('ce3', 'Третья'), row('ce2', 'Letter 2'), row('ce4', 'Letter 1'), row('ce6', 'Letter 3'), row('m1e2p0', 'Bad End')];
    const list = ['ce1', 'ce2', 'ce4', 'ce3', 'ce6', 'ce5'].map((id) => ({ id, title: '' }));
    assert.deepStrictEqual(names(orderRows(rows, list, world({}))), ['Первая', 'Гость первой', 'Letter 1', 'Letter 2', 'Третья', 'Letter 3', 'Пятая', 'Чужая', 'Bad End']);
    // Две сцены в списке — это меню, а не порядок
    assert.strictEqual(names(orderRows(rows, list.slice(0, 2), world({}))).at(-1), 'Bad End');
});

test('поздний гость альбома не сбивает порядок остальных: список игры в силе, гость — за сценой своего события, альбома или за соседом', () => {
    const album = (key, ...scenes) => ({ key: `img/pictures/${key}`, kind: 'cg', files: [`${key}.png`], script: true, scenes: scenes.map(([id, t, late]) => ({ id, t, f: [0], ...(late ? { late } : {}) })) });
    const plugin = ['ce4', 'ce3', 'ce2', 'ce1'].map((id) => ({ id, title: '' }));
    const story = [album('a', ['ce1', 'A']), album('b', ['ce2', 'B']), album('c', ['ce3', 'C']), album('d', ['ce4', 'D'])];
    const order = (albums) => { arrange({ albums }, { idOf: (a, n) => a.scenes[n].id, fileOf: (a) => a.files[0], plugin, world: world({}) }); return albums.flatMap((a) => a.scenes).sort((x, y) => x.o - y.o).map((s) => s.t); };
    assert.deepStrictEqual(order(story), ['D', 'C', 'B', 'A']);
    const guests = Array.from({ length: 14 }, (_, i) => `A${i + 10}`);
    story[0].scenes.push(...guests.map((t, i) => ({ id: `m${i + 10}e1p0`, t, f: [0], late: true })), { id: 'ce3', t: 'C2', f: [0], late: true });
    story.splice(2, 0, album('new', ['m9e1p0', 'N', true]));
    assert.deepStrictEqual(order(story), ['D', 'C', 'C2', 'B', 'N', 'A', ...guests]);
});

test('порядок сцен без списка: пронумерованные картинки — как в оглавлении, иначе — по событиям игры; у каждого имени свой счёт; концовки в конце', () => {
    const cg = (n) => `img/pictures/cg${String(n).padStart(2, '0')}`;
    const numbered = [row('m9e1p0', 'ED1 - Финал', cg(1)), row('m3e1p0', 'Озеро', cg(2)), row('m1e1p0', 'Лес', cg(3)), row('m1e2p0', 'Баня', cg(4))];
    assert.deepStrictEqual(names(orderRows(numbered, [], world({}))), ['Озеро', 'Лес', 'Баня', 'ED1 - Финал']);
    const plain = [row('m9e1p0', 'finale', 'img/pictures/a'), row('m2e1p1', 'Озеро — вечер', 'img/pictures/b'), row('ce7', 'Сон', 'img/pictures/c'), row('m2e1p0', 'Озеро', 'img/pictures/d')];
    assert.deepStrictEqual(names(orderRows(plain, [], world({}))), ['Сон', 'Озеро', 'Озеро — вечер', 'finale']);
    const own = ['1_Лили', '1_Мира', '2_Лили', '2_Мира', '3_Лили', '3_Мира'].map((n, i) => row(`ce${i + 1}`, n, `img/pictures/${n}`));
    assert.deepStrictEqual(names(orderRows(own, [], world({}))), ['1_Лили', '2_Лили', '3_Лили', '1_Мира', '2_Мира', '3_Мира']);
    assert.deepStrictEqual(['ED2', 'BAD END', 'エンディング', 'Концовка 3', 'Bed', 'red 5', 'フレンド', 'Weekend'].map(isEnding), [true, true, true, true, false, false, false, false]);
});

test('подпись альбома без сцены: сцена, где его показывают, иначе событие; разные или служебное имя — без подписи', () => {
    const uses = { a1: { by: new Set(['ce1']), from: new Set(['m1e1p0']) }, b1: { by: new Set(['ce9']), from: new Set(['ce1']) }, c1: { by: new Set(['ce1', 'ce2']), from: new Set(['ce1', 'ce2']) },
        d1: { by: new Set(['ce5']), from: new Set(['ce5']) }, e1: { by: new Set(['ce6']), from: new Set(['ce6']) } };
    uses.g1 = uses.a1; uses.g2 = { by: new Set(['ce2']), from: new Set(['ce2']) };
    const album = (n, more = {}) => ({ key: `img/pictures/${n}`, kind: 'cg', files: [`${n}1`], ...more });
    const index = { albums: [album('a'), album('b'), album('c'), album('d'), album('e'), album('f'), album('g', { files: ['g1', 'g2'] }), album('a', { script: true }), album('a', { kind: 'portrait' })] };
    nameAlbums(index, { rows: [row('ce1', 'Озеро'), row('ce2', 'Лес')], usesOf: (f) => uses[f], sources: [{ id: 'ce5', name: 'Встреча у моста' }, { id: 'ce6', name: 'evt_part1_p2' }], titleOf: (s) => s.name });
    assert.deepStrictEqual(index.albums.map((a) => a.label), ['Озеро', 'Озеро', undefined, 'Встреча у моста', undefined, undefined, undefined, undefined, undefined]);
});

test('вкладка «Сцены» игры и сцены библиотеки стоят по месту o и одинаково нумеруют одноимённые; без o — порядок альбомов', (t) => {
    const { tabRows } = require('./libraryScenes.js');
    const scene = (key, more) => ({ key, kind: 'cg', files: [`${key}.png`], script: true, ...more });
    const albums = [scene('events/00001/Баня', { o: 3 }), scene('events/00002/Озеро', { scenes: [{ t: 'Баня', f: [0], o: 2 }, { t: 'Озеро', f: [0], o: 0 }] }), scene('events/00003/Лес', { o: 1 }), scene('dialogue/00001/Лавка', { kind: 'dialogue' })];
    const want = [['Озеро', 'events/00002/Озеро'], ['Лес', 'events/00003/Лес'], ['Баня 1', 'events/00002/Озеро'], ['Баня 2', 'events/00001/Баня']];
    assert.deepStrictEqual(tabRows(albums, false).map((r) => [r.title, r.key]), want);
    assert.ok(!tabRows(albums, false).some((r) => 'o' in r));
    // Прежнее оглавление: место есть не у всех — порядок альбомов
    delete albums[2].o;
    const old = ['Баня 1', 'Баня 2', 'Озеро', 'Лес'];
    assert.deepStrictEqual(tabRows(albums, false).map((r) => r.title), old);
    // Галерея игры: galleryView.js тянет React, поэтому берём из него только саму функцию
    const file = path.join(__dirname, '..', '..', '..', 'frontend', 'src', 'galleryView.js');
    if (!fs.existsSync(file)) return t.skip('нет frontend (тесты в контейнере)');
    const [, code] = /(const placeOf = [\s\S]*?\nexport const sceneRows = [\s\S]*?\n\};)\n/.exec(fs.readFileSync(file, 'utf8'));
    const sceneRows = new Function('keyName', 'animLinks', 'sceneHasAnim', 'sceneEvent', `${code.replace('export ', '')} return sceneRows;`)(require('../utils/keyName.js').keyName, () => null, () => false, () => '');
    assert.deepStrictEqual(sceneRows(albums, false).map((r) => r.title), old);
    albums[2].o = 1;
    assert.deepStrictEqual(sceneRows(albums, false).map((r) => [r.title, r.album.key]), want);
});

test('сцены человека, лицо из ранней сцены и номера одинаковых названий — по порядку вкладки «Сцены»; без мест — по альбомам', async (t) => {
    const { tabRows } = require('./libraryScenes.js');
    const people = require('./people.js');
    const titles = require('./sceneTitles.js');
    const gallery = require('./gallery.js');
    const scene = (key, more) => ({ key, kind: 'cg', files: [`${key}.png`], script: true, ...more });
    const albums = [scene('events/00001/Баня', { o: 3 }), scene('events/00002/Озеро', { scenes: [{ t: 'Берег', f: [0], o: 2 }, { t: 'Озеро', f: [0], o: 0 }] }), scene('events/00003/Лес', { o: 1 }), scene('dialogue/00001/Лавка', { kind: 'dialogue' })];
    const index = () => ({ scripts: 's1', albums: structuredClone(albums) });
    const tab = (x) => tabRows(x.albums, false).map((r) => `${r.key}\n${r.n}`);
    const w = { party: [], people: [{ id: 'a1', src: 'Аня', actors: [] }], variants: { Аня: 'a1' } };
    const cast = () => ({ scenes: { names: [['Аня', 4]], rows: Object.fromEntries(tab(index()).map((k) => [k, [0]])), lead: [], leadRows: {} } });
    const hers = (x) => people.scenesOf(w, x, cast()).of.get('a1').map((r) => r.row);
    // Лица сцен: важен только порядок альбомов, поэтому кадров нет
    t.mock.method(require('./galleryModels.js'), 'analysisOn', () => true);
    delete require.cache[require.resolve('./peopleCg.js')];
    t.after(() => delete require.cache[require.resolve('./peopleCg.js')]);
    const gal = { faces: { available: true, version: 'f' }, tags: { version: 't', list: async () => [], blocked: () => false }, facesPath: () => '', passLoad: async () => ({ items: { 'a.png\n1': [] } }), faceFrames: () => [] };
    const early = async (x) => [...(await require('./peopleCg.js').load(gal, 'G', x, null, people.scenesOf(w, x, cast()))).order].sort((a, b) => a[1] - b[1]).map(([k]) => k);
    // Купленные названия: все сцены названы одинаково
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'scene-order-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const say = (key) => ({ steps: [{ k: 'say', l: [`реплика ${key}`] }], actors: [] });
    const was = gallery.mediaDir;
    gallery.mediaDir = dir;
    t.after(() => { gallery.mediaDir = was; });
    t.mock.method(gallery, 'scriptPath', (id, scripts, key) => key);
    t.mock.method(gallery, 'readJson', async (key) => say(key));
    t.mock.method(require('./speakers.js'), 'dictWait', async () => null);
    const items = Object.fromEntries(['events/00001/Баня', 'events/00002/Озеро', 'events/00002/Озеро\n1', 'events/00003/Лес'].map((k) => [titles.inputOf(say(k)).hash, { ru: { t: 'Ночь', g: '' } }]));
    const v = Number(/const VERSION = (\d+)/.exec(fs.readFileSync(path.join(__dirname, 'sceneTitles.js'), 'utf8'))[1]);
    fs.mkdirSync(path.join(dir, 'G'));
    fs.writeFileSync(path.join(dir, 'G', 'scene-titles.json'), JSON.stringify({ v, items }));
    const named = async (x) => { t.mock.method(gallery, 'cached', async () => x); const { rows } = await titles.state('G', 'ru'); return tab(x).map((k) => rows[k].t); };
    const numbered = ['Ночь', 'Ночь (2)', 'Ночь (3)', 'Ночь (4)'];

    const now = index();
    assert.deepStrictEqual(tab(now), ['events/00002/Озеро\n1', 'events/00003/Лес\n0', 'events/00002/Озеро\n0', 'events/00001/Баня\n0']);
    assert.deepStrictEqual(hers(now), tab(now));
    assert.deepStrictEqual(await early(now), ['events/00002/Озеро', 'events/00003/Лес', 'events/00001/Баня']);
    assert.deepStrictEqual(await named(now), numbered);
    // Прежнее оглавление: место есть не у всех
    const old = index();
    delete old.albums[2].o;
    assert.deepStrictEqual(tab(old), ['events/00001/Баня\n0', 'events/00002/Озеро\n0', 'events/00002/Озеро\n1', 'events/00003/Лес\n0']);
    assert.deepStrictEqual(hers(old), tab(old));
    assert.deepStrictEqual(await early(old), ['events/00001/Баня', 'events/00002/Озеро', 'events/00003/Лес']);
    assert.deepStrictEqual(await named(old), numbered);
});
