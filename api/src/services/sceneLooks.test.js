// Журнал приложения — в stderr: строка с кириллицей в stdout ломает запускатель тестов (http.test.js, начало)
console.log = console.info = console.debug = console.error;
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const http = require('http');

// «Внешность» героини (sceneLooks.js): что считать настройкой внешности, сцена в каждом виде, выбор человека. Все игры выдуманы.
// Всё это — до подключения server.js: настройки читаются при загрузке модулей
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-looks-'));
process.env.GAMES_DIR = root;
delete process.env.SESSION_SECRET;
process.env.GALLERY_VISION = '0';
process.env.API_RATE_LIMIT = '2000';
const redisUrl = new URL(process.env.REDIS_URL || 'redis://redis:6379');
redisUrl.pathname = '/15';
process.env.REDIS_URL = redisUrl.toString();
const { app, io } = require('../../server.js');
const dbService = require('../db/database.js');
const { redisClient } = require('../utils/cache.js');
const gallery = require('./gallery.js');
const looks = require('./sceneLooks.js');
const lookPick = require('./lookPick.js');
const libraryScenes = require('./libraryScenes.js');

// --- Команды событий
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, d = 0, x = 0) => c(231, [n, name, 0, 0, x, 0, 100, 100, 255, 0], d);
const say = (text, d = 0) => [c(101, ['', 0, 0, 2, ''], d), c(401, [text], d)];
const setVar = (v, x, d = 0) => c(122, [v, v, 0, 0, x], d);
const setSw = (s, on, d = 0) => c(121, [s, s, on ? 0 : 1], d);
const ifVar = (v, x, body, op = 0) => [c(111, [1, v, 0, x, op]), ...body(1), c(0, [], 1), c(412)];
const ifSw = (s, yes, no) => [c(111, [0, s, 0]), ...yes(1), c(0, [], 1), ...(no ? [c(411), ...no(1), c(0, [], 1)] : []), c(412)];
const choice = (options, bodies) => [c(102, [options, 1, 0, 2, 0]), ...options.flatMap((o, i) => [c(402, [i, o]), ...bodies[i](1), c(0, [], 1)]), c(404)];
const goTo = (map, d = 0) => c(201, [0, map, 1, 1, 0, 0], d);
const once = c(123, ['A', 0]);
// Вопрос, где ответ n ставит переменную 5 в vals[n]; и то же с переключателем 7
const pickVar = (options, vals) => choice(options, vals.map((x) => (d) => [setVar(5, x, d)]));
const pickSw = (options, vals = [true, false]) => choice(options, vals.map((x) => (d) => [setSw(7, x, d)]));

// --- Правило. Игра: пять сцен (общие события 101–105), что читают настройку, и события, которые её ставят
const NO = { switch1Valid: false, switch2Valid: false, variableValid: false, selfSwitchValid: false, itemValid: false, actorValid: false };
function game({ vars = {}, sws = {} } = {}) {
    const lists = [];
    const scenes = [];
    const g = {
        lists, items: [], code: new Set(), maps: new Map([[1, { name: 'Start' }], [2, { name: 'Town' }], [3, { name: 'Field' }]]),
        on: (map, ev, list, { page = 0, trigger = 0, cond = {}, name = 'EV' } = {}) => { lists.push({ id: `m${map}e${ev}p${page}`, kind: 'map', map, ev, page, trigger, cond: { ...NO, ...cond }, name, list: [...list, c(0)] }); return g; },
        ce: (id, list, scene = false) => { lists.push({ id: `ce${id}`, kind: 'ce', ceId: id, name: '', list: [...list, c(0)] }); if (scene) scenes.push(`ce${id}`); return g; },
        // Сцены: картинка по значению переменной 5 одинаковыми ветками; или слой поверх по переключателю 7
        byVar: (vals, { n = 5, words = false, op = 0, tail = [] } = {}) => { for (let i = 1; i <= n; i++) g.ce(100 + i, [...say(`start ${i}`), ...vals.flatMap((x) => ifVar(5, x, (d) => [show(1, `cg${i}_${x}`, d), ...(words ? say(`line ${i} ${x}`, d) : [])], op)), ...say(`end ${i}`), ...tail], true); return g; },
        bySw: (pic = 'layer') => { for (let i = 1; i <= 5; i++) g.ce(100 + i, [show(1, `cg${i}`), ...ifSw(7, (d) => [show(2, `${pic}${i}`, d)]), ...say(`x${i}`)], true); return g; },
        found: () => looks.detect(looks.gameOf({ lists, items: g.items, maps: g.maps, startMap: 1, code: g.code, variables: Object.assign([], vars), switches: Object.assign([], sws) }), new Set(scenes)).filter((x) => !x.why.length),
    };
    return g;
}
const START = { trigger: 3 };
const LOOKS = {
    'парикмахер: выбор из трёх, сколько угодно раз': () => game({ vars: { 5: 'Hair' } }).byVar([0, 1, 2]).on(2, 1, [...say('Which colour?'), ...pickVar(['Black', 'Red', 'Blue'], [0, 1, 2])]),
    'спрашивают один раз, на старте игры': () => game({ vars: { 5: 'Look' } }).byVar([1, 2, 3]).on(1, 1, [...say('Choose appearance'), ...pickVar(['A', 'B', 'C'], [1, 2, 3]), goTo(2), once], START),
    'предметы ставят и снимают': () => { const g = game().bySw().ce(1, [setSw(7, true)]).ce(2, [setSw(7, false)]); g.items.push(null, ...['Cream', 'Remover'].map((name, i) => ({ id: i + 1, name, effects: [{ code: 44, dataId: i + 1 }] }))); return g; },
    'выключатель на двух страницах события': () => game({ sws: { 7: 'variant' } }).bySw().on(2, 1, choice(['Change', 'Leave'], [(d) => [setSw(7, true, d)], () => []])).on(2, 1, choice(['Change back', 'Leave'], [(d) => [setSw(7, false, d)], () => []]), { page: 1, cond: { switch1Valid: true, switch1Id: 7 } }),
    'номер вида прямо в имени картинки': () => { const g = game({ vars: { 5: 'Hair' } }); for (let i = 1; i <= 4; i++) g.ce(100 + i, [show(1, `cg${i}`), show(2, `cg${i}_hair_\\v[5]`), ...say('x')], true); return g.on(2, 1, pickVar(['Red', 'Blue'], [0, 1])); },
};
const TRAPS = {
    'ступень сюжета: события ставят 1, 2, 3 по очереди': () => { const g = game({ vars: { 5: 'Stage' } }).byVar([0, 1, 2, 3]); for (const i of [1, 2, 3]) g.on(3, i, [...say(`story ${i}`), setVar(5, i), once], { trigger: 1 }); return g; },
    'ступень сюжета без слов: клетки на полу': () => { const g = game().byVar([0, 1, 2, 3]); for (const i of [1, 2, 3]) g.on(3, i, [setVar(5, i)], { trigger: 1 }); return g; },
    'ступень сюжета, а в комнате воспоминаний её выбирают из списка': () => { const g = game().byVar([0, 1, 2]); g.maps.set(4, { name: 'Recollection' }); return g.on(4, 1, pickVar(['0', '1', '2'], [0, 1, 2])).on(3, 1, [...say('night'), setVar(5, 1), goTo(2)], START).on(3, 2, [...say('day'), setVar(5, 2)], START); },
    'счётчик: +1 после сцены': () => game().byVar([0, 1, 2]).on(3, 1, [...say('x'), c(122, [5, 5, 1, 0, 1])], { trigger: 1 }),
    'уровень порогом, в отладке его ставят числом': () => game().byVar([0, 10, 20], { op: 1 }).on(2, 1, pickVar(['0', '10', '20'], [0, 10, 20])),
    'развилка сюжета: ответ один раз': () => game({ vars: { 5: 'Route' } }).byVar([1, 2]).on(3, 1, [...say('Help him?'), ...pickVar(['Help', 'Refuse'], [1, 2]), once]),
    'развилка сюжета: ветка уносит на другую карту': () => game().byVar([1, 2]).on(3, 1, choice(['Left', 'Right'], [(d) => [setVar(5, 1, d), goTo(2, d)], (d) => [setVar(5, 2, d), goTo(3, d)]])),
    'развилка, что открывает другую страницу события': () => game().byVar([1, 2]).on(3, 1, [...pickVar(['A', 'B'], [1, 2]), setSw(9, true)]).on(3, 1, say('thanks'), { page: 1, cond: { switch1Valid: true, switch1Id: 9 } }),
    'глава на старте': () => game({ vars: { 5: 'Chapter' } }).byVar([1, 2, 3]).on(1, 1, choice(['1', '2', '3'], [1, 2, 3].map((n) => (d) => [setVar(5, n, d), goTo(n, d)])), START).on(3, 1, [...say('end of chapter'), setVar(5, 2)], { trigger: 1 }),
    'выбор внутри самой сцены': () => game().bySw().ce(110, [show(1, 'z'), ...Array.from({ length: 8 }, (_, i) => say(`talk ${i}`)).flat(), ...choice(['Yes', 'No'], [(d) => [setSw(7, true, d), ...say('ok', d)], (d) => [setSw(7, false, d), ...say('no', d)]]), ...ifSw(7, (d) => [show(2, 'layer', d)]), ...say('bye')], true),
    'временный флаг: сцена сама ставит шаг анимации': () => game().byVar([0, 1, 2], { tail: [setVar(5, 1), setVar(5, 2), setVar(5, 0)] }),
    'бросок кубика': () => game().byVar([1, 2, 3]).on(3, 1, [c(122, [5, 5, 0, 2, 1, 3])]),
    'рваная одежда: рвёт бой, чинит гостиница': () => { const g = game().bySw().on(2, 1, pickSw(['Repair', 'Leave torn'], [false, true])); g.lists.push({ id: 't1p0', kind: 'troop', name: 'Slime', list: [setSw(7, true), c(0)] }); return g; },
    'язык игры: реплики в ветках разные': () => game({ vars: { 5: 'Language' } }).byVar([0, 1, 2], { words: true }).on(1, 1, pickVar(['日本語', 'English', '中文'], [0, 1, 2]), START),
    'язык картинок с текстом: ветки чистые, говорит имя переменной': () => game({ vars: { 5: 'lang' } }).byVar([0, 1]).on(1, 1, pickVar(['JP', 'EN'], [0, 1]), START),
    'закрытое: размытие на старте': () => game({ sws: { 7: 'Blur' } }).bySw().on(1, 1, pickSw(['On', 'Off']), START),
    'закрытое: слово только в вопросе': () => game().bySw().on(1, 1, [...say('Blur the pictures?'), ...pickSw(['Yes', 'No'])], START),
    'закрытое: слово только в именах картинок': () => game().bySw('blur_').on(1, 1, pickSw(['Yes', 'No']), START),
    'надписи звуков': () => game({ sws: { 7: '擬音' } }).bySw().on(2, 1, pickSw(['On', 'Off'])),
    'время суток: кровать спрашивает и лечит': () => game({ vars: { 5: 'time' } }).byVar([0, 1]).on(2, 1, choice(['Morning', 'Night'], [0, 1].map((n) => (d) => [c(314, [0, 0], d), setVar(5, n, d)]))),
    'оба ответа ставят одно и то же': () => game().bySw().on(1, 1, pickSw(['From start', 'Skip'], [true, true]), START),
    'спутник: выбор меняет отряд': () => game().byVar([1, 2]).on(2, 1, choice(['Ann', 'Bea'], [1, 2].map((n) => (d) => [c(129, [n, 0, 0], d), setVar(5, n, d)]))),
    'ещё и скрипт с выражением': () => game().byVar([0, 1]).on(2, 1, pickVar(['0', '1'], [0, 1])).on(3, 1, [c(355, ['$gameVariables.setValue(5, Math.randomInt(2));'])]),
    'пишет плагин': () => { const g = game().byVar([0, 1]).on(2, 1, pickVar(['0', '1'], [0, 1])); g.code.add('v5'); return g; },
    'ветки — разные сцены': () => game().byVar([0, 1], { words: true }).on(2, 1, pickVar(['0', '1'], [0, 1])),
    'зависят только две сцены': () => game({ vars: { 5: 'Hair' } }).byVar([0, 1], { n: 2 }).on(2, 1, pickVar(['0', '1'], [0, 1])),
    'форму открывает сюжет, потом её переключают в гардеробе': () => game().bySw().on(3, 1, [show(1, 'cgX'), ...say('fall'), setSw(7, true)], START).on(2, 1, pickSw(['Human', 'Demon'], [false, true])),
    'поза: ответ тут же запускает сцену': () => { const g = game().byVar([1, 2]); for (let i = 1; i <= 5; i++) g.on(2, i, [...pickVar(['Front', 'Back'], [1, 2]), c(117, [100 + i])]); return g; },
    'одна переменная под разные вопросы': () => game().byVar([0, 1]).on(2, 1, pickVar(['Tea', 'Coffee'], [0, 1])).on(2, 2, pickVar(['Yes', 'No'], [0, 1])),
    'принятое задание': () => game().bySw().on(2, 1, pickSw(['Accept', 'Later'])).on(2, 1, say('Hurry up!'), { page: 1, cond: { switch1Valid: true, switch1Id: 7 } }),
};

test('правило: настройка внешности находится, что бы её ни меняло — парикмахер, вопрос на старте, предмет', () => {
    for (const [name, make] of Object.entries(LOOKS)) assert.deepStrictEqual(make().found().map((x) => x.key), [name.startsWith('предметы') || name.startsWith('выключатель') ? 's7' : 'v5'], name);
    const [hair] = LOOKS['парикмахер: выбор из трёх, сколько угодно раз']().found();
    assert.deepStrictEqual([hair.start, hair.values, hair.values.map((v) => hair.names.get(v))], [0, [0, 1, 2], ['Black', 'Red', 'Blue']]);
    assert.deepStrictEqual(LOOKS['спрашивают один раз, на старте игры']().found().map((x) => [x.start, x.values]), [[1, [1, 2, 3]]], 'начало — первый ответ, а не ноль, которого игра не знает');
    const both = game({ vars: { 5: 'Hair' }, sws: { 7: 'Glasses' } });
    for (let i = 1; i <= 4; i++) both.ce(100 + i, [...ifVar(5, 0, (d) => [show(1, `a${i}`, d)]), ...ifVar(5, 1, (d) => [show(1, `b${i}`, d)]), ...ifSw(7, (d) => [show(2, `g${i}`, d)]), ...say('x')], true);
    assert.deepStrictEqual(both.on(2, 1, pickVar(['0', '1'], [0, 1])).on(2, 2, pickSw(['On', 'Off'])).found().map((x) => x.key).sort(), ['s7', 'v5'], 'две настройки сразу');
});

test('правило: модель Live2D, у которой настройка меняет одно выражение, — тоже читает её; то же самое выражение в каждой ветке — нет', () => {
    const model = "$gameScreen.live2d(5).setModel('doll');";
    const face = (name, d, code = 355) => c(code, [`$gameScreen.live2d(5).setExpression('${name}');`], d);
    const scenesOf = (body) => {
        const g = game({ vars: { 5: 'Hair' } }).byVar([0, 1]);
        g.ce(110, [...body, ...say('x')], true);
        return g.on(2, 1, pickVar(['Red', 'Blue'], [0, 1])).found().map((x) => [x.key, x.scenes.includes('ce110')]);
    };
    assert.deepStrictEqual(scenesOf([c(355, [model]), ...[0, 1].flatMap((v) => ifVar(5, v, (d) => [face(`hair_${v}`, d)]))]), [['v5', true]]);
    assert.deepStrictEqual(scenesOf([0, 1].flatMap((v) => ifVar(5, v, (d) => [c(355, [model], d), face(`hair_${v}`, d, 655)]))), [['v5', true]], 'выражение — второй строкой того же скрипта');
    // Одно выражение на всех, и настройки, что меняют только его, — не внешность
    const same = game().on(2, 1, pickVar(['0', '1'], [0, 1]));
    for (let i = 1; i <= 5; i++) same.ce(100 + i, [...[0, 1].flatMap((v) => ifVar(5, v, (d) => [face('smile', d)])), ...say('x')], true);
    assert.deepStrictEqual(same.found(), []);
});

test('правило: похожее, но не внешность — сюжет, счётчик, флаг сцены, язык, закрытые места — не трогаем', () => {
    for (const [name, make] of Object.entries(TRAPS)) assert.deepStrictEqual(make().found().map((x) => x.key), [], name);
});

test('названия видов: цифра, «Да», имя файла — не название; имя переменной показываем, только если это слова', () => {
    assert.deepStrictEqual(['Black', '\\C[27]Red', '2', 'Yes', 'Выкл', 'btn_hair01', '黒髪'].map(looks.nameOf), ['Black', 'Red', '', '', '', '', '黒髪']);
    assert.deepStrictEqual(['Hair color', 'Причёска', '髪の色', 'v05', 'x'].map(looks.titleOf), ['Hair color', 'Причёска', '', '', '']);
});

test('отличия вида: сценарий возвращается шаг в шаг, и в ветках выбора тоже; место кадра у видов общее', () => {
    const s = (t) => ({ k: 'say', l: [t] });
    const p = (i) => ({ k: 'pic', i });
    const base = [p(0), s('a'), p(1), s('b'), { k: 'choice', o: ['x', 'y'], i: 0, c: 'q', b: [null, [p(2), s('c')]] }, s('d')];
    const other = [p(5), s('a'), s('b'), { k: 'choice', o: ['x', 'y'], i: 0, c: 'q', b: [null, [p(6), p(7), s('c')]] }, p(8), s('d')];
    assert.strictEqual(looks.wordsOf(base), looks.wordsOf(other));
    const ops = looks.diff(base, other);
    assert.deepStrictEqual(looks.wear(base, ops), other);
    assert.deepStrictEqual(looks.wear(base, looks.diff(base, base)), base);
    // Последняя картинка перед репликой — та же позиция, сколько бы слоёв вид ни положил до неё
    const at = (steps, i) => [...looks.spotsOf(steps)].find(([, x]) => x.i === i);
    assert.strictEqual(at(base, 2)[0], at(other, 7)[0]);
    assert.strictEqual(at(base, 2)[1].at, at(other, 7)[1].at, 'и та же реплика');
    // У вида в этом куске картинок меньше — двойник последняя из них, а куска без картинок — та, что держалась до него
    assert.deepStrictEqual([looks.atSpot(looks.spotsOf(base), '0.3'), looks.atSpot(looks.spotsOf(base), '2.end')], [0, 1]);
    assert.notStrictEqual(looks.wordsOf(base), looks.wordsOf([...base, s('e')]));
});

test('вид с другими словами сцене не даём — и его склейки не описываем: до сборки кадров', () => {
    const line = (l) => ({ k: 'say', l: [l] });
    const settings = [{ key: 'v5', scenes: ['ce1'], options: [{ value: 0 }, { value: 1 }] }];
    const raw = [{ k: 'pic', n: 'a' }, line('one')];
    const of = (other) => looks.everyLook('ce1', raw, settings, (values) => (values.length && values[0][1] ? other : raw));
    assert.deepStrictEqual(of([{ k: 'pic', n: 'b' }, line('one')]).by, { 0: 0, 1: 1 });
    assert.strictEqual(of([{ k: 'pic', n: 'b' }, line('two')]), null);
});

test('одна настройка меняет реплику — она держится на прежних словах, а остальные работают', () => {
    const line = (l) => ({ k: 'say', l: [l] });
    const set = (key, values, start = values[0]) => ({ key, start, scenes: ['ce1'], options: values.map((value) => ({ value })) });
    const settings = [set('v5', [0, 1, 2], 2), set('s6', [0, 1]), set('s7', [0, 1])];
    const scene = ({ v5 = 2, s6 = 1, s7 = 1 }, words) => [{ k: 'pic', n: `cg${v5}${s6 ? '+hat' : ''}${s7 ? '+rain' : ''}` }, line(words({ v5, s6, s7 }))];
    let runs = 0;
    const every = (words) => { runs = 0; return looks.everyLook('ce1', scene({}, words), settings, (values) => { runs++; return scene(Object.fromEntries(values), words); }); };
    const pics = (x) => Object.fromEntries(Object.entries(x.by).map(([k, n]) => [k, x.list[n][0].n]));
    // Без шляпы — другая фраза: вид у сцены со шляпой, а волосы и дождь — какие выбраны
    const one = every(({ s6 }) => (s6 ? 'nice hat' : 'hello'));
    assert.deepStrictEqual([one.sets, runs], [['v5', 's7'], 13]);
    assert.deepStrictEqual(pics(one), { '0,0': 'cg0+hat', '0,1': 'cg0+hat+rain', '1,0': 'cg1+hat', '1,1': 'cg1+hat+rain', '2,0': 'cg2+hat', '2,1': 'cg2+hat+rain' });
    // Слова держатся на двух настройках сразу — остаётся третья; фразу меняет только пара значений — уходит одна настройка из двух
    const two = every(({ s6, s7 }) => `${s6} ${s7}`);
    assert.deepStrictEqual([two.sets, pics(two)], [['v5'], { 0: 'cg0+hat+rain', 1: 'cg1+hat+rain', 2: 'cg2+hat+rain' }]);
    assert.deepStrictEqual(every(({ s6, s7 }) => (s6 || s7 ? 'x' : 'y')).sets, ['v5', 's7']);
    // Поровну: уходит та, где вариантов меньше; из подходящих значений держим то, с которого начинается игра
    assert.deepStrictEqual(every(({ v5, s6 }) => (v5 || s6 ? 'x' : 'y')).sets, ['v5', 's7']);
    assert.deepStrictEqual(pics(every(({ v5 }) => (v5 ? 'x' : 'y'))), { '0,0': 'cg2', '0,1': 'cg2+rain', '1,0': 'cg2+hat', '1,1': 'cg2+hat+rain' });
    // Слова меняют все — видов нет
    assert.strictEqual(every((x) => JSON.stringify(x)), null);
    // Прогон не вышел (кончилось время) — тоже нет, а не половина видов
    assert.strictEqual(looks.everyLook('ce1', scene({}, () => 'x'), settings, (values) => (values.length && ++runs > 20 ? null : scene(Object.fromEntries(values), () => 'x'))), null);
});

test('место кадра — реплика, а не файл: в этом виде тот же файл стоит и раньше', () => {
    const s = (t) => ({ k: 'say', l: [t] });
    const p = (i) => ({ k: 'pic', i });
    const base = { files: ['a', 'b', 'c'], steps: [p(0), s('1'), p(1), s('2'), p(2), s('3')], sounds: [] };
    const data = { ...base, looks: { sets: ['s7'], by: { 0: 0, 1: 1 }, ...looks.pack(base, [base, { files: ['x', 'c'], steps: [p(0), s('1'), s('2'), p(1), s('3')], sounds: [] }]) } };
    const on = new Map([['s7', '1']]);
    assert.deepStrictEqual(looks.whereIs(data, on, 'b'), { frame: 'x', stop: 1 }, 'x виден с первой реплики, а кадр b был под второй');
    assert.deepStrictEqual(looks.whereIs(data, new Map([['s7', '0']]), 'x'), { frame: 'a', stop: 0 });
    assert.deepStrictEqual([looks.whereIs(data, on, 'c'), looks.whereIs(data, on, 'нет')], [{ frame: 'c', stop: 2 }, null]);
});

test('прогон в известном виде: значение держится до конца сцены, даже когда неоткрытое общее событие стёрло остальные', () => {
    const { runList } = require('./galleryScenes.js');
    const names = ['cg_a', 'cg_b', 'red_a', 'blue_a', 'red_b', 'blue_b', 'hat_b'];
    const ctx = { names, has: (n) => names.includes(n), movies: [], audio: () => null, partial: () => true, kind: () => 'cg' };
    // Общее событие 1 зовёт само себя: второй раз его не открывают, и всё, что было известно о переменных, забыто
    const list = [show(1, 'cg_a'), ...ifVar(5, 0, (d) => [show(2, 'red_a', d)]), ...ifVar(5, 1, (d) => [show(2, 'blue_a', d)]), ...say('one'), c(117, [1]),
        show(1, 'cg_b'), ...ifVar(5, 0, (d) => [show(2, 'red_b', d)]), ...ifVar(5, 1, (d) => [show(2, 'blue_b', d)]), ...ifSw(7, (d) => [show(3, 'hat_b', d)]), ...say('two'), c(0)];
    const under = (look) => { let now = ''; return runList(list, [null, { id: 1, list: [c(117, [1]), c(0)] }], ctx, { look }).scenario.flatMap((x) => { if (x.k === 'pics') now = x.pics.map((p) => p.name).join('+'); return x.k === 'say' ? [now] : []; }); };
    assert.deepStrictEqual(under([['v5', 0], ['s7', 1]]), ['cg_a+red_a', 'cg_b+red_b+hat_b']);
    assert.deepStrictEqual(under([['v5', 1], ['s7', 0]]), ['cg_a+blue_a', 'cg_b+blue_b']);
});

test('какой вид показать: выбор человека, иначе последнее сохранение, иначе начало игры; незнакомое — тихо мимо', () => {
    const sets = [{ id: 'v5', name: 'Hair', start: '1', options: ['1', '2', '3'].map((id) => ({ id, name: '', file: '' })) }, { id: 's7', name: '', start: '0', options: ['0', '1'].map((id) => ({ id, name: '', file: '' })) }];
    const now = (v, s) => ({ vr: () => v, sw: () => s });
    const of = (...a) => looks.current(sets, ...a).map((x) => `${x.id}:${x.value} ${x.from}`);
    assert.deepStrictEqual(of(), ['v5:1 start', 's7:0 start']);
    assert.deepStrictEqual(of('', now(3, true)), ['v5:3 save', 's7:1 save']);
    assert.deepStrictEqual(of('', now(0, false)), ['v5:1 start', 's7:0 save'], 'в сохранении ещё не выбрано — начало игры');
    assert.deepStrictEqual(of('v5:2', now(3, true)), ['v5:2 pick', 's7:1 save']);
    assert.deepStrictEqual(of('v5:9,v88:1,мусор,s7:1', null), ['v5:1 start', 's7:1 pick']);
});

// --- Игра на диске: сборка, маршруты, выбор
const GAME = 'Look_Game';
const W = 816, H = 624;
let uniq = 0;
const png = (type, size) => {
    const b = Buffer.alloc(size);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
    b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(W, 16); b.writeUInt32BE(H, 20); b[24] = 8; b[25] = type;
    b.writeUInt32BE(++uniq, b.length - 4);
    return b;
};
const COLOURS = [0, 1, 2];
// Поза: фон-CG и волосы поверх — по переменной 5
const pose = (n, k) => [show(1, `cg${n}_${k}`), ...COLOURS.flatMap((v) => ifVar(5, v, (d) => [show(2, `hair${n}_${k}_${v}`, d)]))];
const SCENES = [1, 2, 3, 4];
// Длинная ветка (Far_Game): другая поза, картинку убрали, вернули ту же, потом прежняя поза проявляется за полсекунды
const deeper = (list, d) => list.map((x) => ({ ...x, indent: x.indent + d }));
const deep = (n, d) => [...deeper(pose(n, 'c'), d), ...say(`${n} goes`, d), c(235, [1], d), c(235, [2], d), ...say(`${n} bare`, d), ...deeper(pose(n, 'c'), d), ...say(`${n} back`, d),
    ...deeper(pose(n, 'a'), d).map((x) => (x.code === 231 ? { ...x, parameters: x.parameters.with(8, 0) } : x)), ...[1, 2].map((p) => c(232, [p, 0, 0, 0, 0, 0, 100, 100, 255, 0, 30, p === 2], d)), ...say(`${n} fades in`, d)];
async function writeGame(id, { story = false, far = false } = {}) {
    const dir = path.join(root, id);
    for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(dir, d), { recursive: true });
    await fsp.writeFile(path.join(dir, 'index.html'), '<!doctype html>');
    for (const n of [...SCENES, 9]) for (const k of ['a', 'b', 'c']) {
        await fsp.writeFile(path.join(dir, 'img/pictures', `cg${n}_${k}.png`), png(2, 150000));
        for (const v of COLOURS) await fsp.writeFile(path.join(dir, 'img/pictures', `hair${n}_${k}_${v}.png`), png(6, 20000));
    }
    const page = (list, trigger = 0) => ({ conditions: NO, image: { characterName: '', characterIndex: 0, direction: 2, pattern: 0, tileId: 0 }, list: [...list, c(0)], trigger, moveType: 0 });
    const scenes = SCENES.map((n) => ({ id: n, name: `Scene ${n}`, x: n, y: 0, pages: [page([...pose(n, 'a'), ...say(`${n} first`), ...say('\\!'), ...pose(n, 'b'), ...say(`${n} second`),
        ...choice(['Stay', 'Go'], [(d) => [...(far ? deeper(pose(n, 'a'), d) : []), ...say(`${n} stays`, d)], (d) => far ? deep(n, d) : [...pose(n, 'c').map((x) => ({ ...x, indent: x.indent + d })), ...say(`${n} goes`, d)]]), ...say(`${n} end`)])] }));
    // Ветка, где есть что показать только в одном виде: остальным видам она пустая, но файл у неё — тот же
    if (far) scenes.push({ id: 5, name: 'Peek', x: 5, y: 0, pages: [page([...pose(1, 'a'), ...say('5 first'), ...pose(1, 'b'), ...say('5 second'),
        ...choice(['Stay', 'Peek', 'Leave'], [(d) => [...deeper(pose(1, 'c'), d), ...say('5 stays', d)], (d) => deeper(ifVar(5, 2, (x) => [show(1, 'cg9_c', x), c(230, [60], x)]), d), (d) => [...deeper(pose(1, 'a'), d), ...say('5 leaves', d)]]), ...pose(2, 'a'), ...say('5 end')])] });
    // Сцена без настройки: волосы всегда одни
    scenes.push({ id: 9, name: 'Plain', x: 9, y: 0, pages: [page([show(1, 'cg9_a'), show(2, 'hair9_a_0'), ...say('9 first'), show(1, 'cg9_b'), show(2, 'hair9_b_0'), ...say('9 second'), ...say('9 end')])] });
    const setter = story ? COLOURS.map((v) => ({ id: v + 1, name: `Day ${v}`, x: v, y: 0, pages: [page([...say(`day ${v}`), setVar(5, v), once], 1)] }))
        : [{ id: 1, name: 'Mirror', x: 0, y: 0, pages: [page([...say('Which colour?'), ...pickVar(['Black', 'Red', 'Blue'], [0, 1, 2])])] }];
    const map = (events) => JSON.stringify({ width: 10, height: 10, tilesetId: 1, data: [], events: [null, ...events] });
    await fsp.writeFile(path.join(dir, 'data/Map001.json'), map(scenes));
    await fsp.writeFile(path.join(dir, 'data/Map002.json'), map(setter));
    await fsp.writeFile(path.join(dir, 'data/MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Room', order: 1, parentId: 0 }, { id: 2, name: 'Town', order: 2, parentId: 0 }]));
    await fsp.writeFile(path.join(dir, 'data/CommonEvents.json'), JSON.stringify([null]));
    await fsp.writeFile(path.join(dir, 'data/System.json'), JSON.stringify({ gameTitle: id, screenWidth: W, screenHeight: H, startMapId: 2, variables: ['', '', '', '', '', 'Hair color'], switches: [''] }));
    await dbService.get().run("INSERT INTO games (id, title, cover, tags, description, rating, lastPlayed, addedAt, scraped, ready, size, meta_status) VALUES (?, ?, '', '[]', '', 0, 0, ?, 1, 1, 1024, 'ok')", [id, id, Date.now()]);
}
// Кадр → что на нём: имена картинок без расширения
const recipes = async (id) => { const all = JSON.parse(await fsp.readFile(gallery.scenesPath(id), 'utf8')); return (f) => (f.startsWith('@cg/') ? all[f.slice(4)].map((l) => l.rel) : [f]).map((r) => path.basename(r, '.png')).join('+'); };
// Что под каждой репликой сцены
const under = (scene, name) => { let now = ''; const out = {}; const go = (steps) => { for (const x of steps) { if (x.k === 'pic') now = x.i < 0 ? '' : name(scene.files[x.i]); if (x.k === 'say') out[x.text] = now; if (x.k === 'choice') { const was = now; for (const b of x.b || []) if (Array.isArray(b)) { now = was; go(b); } now = was; } } }; go(scene.steps); return out; };

let server, port, cookie = '';
const call = (method, url, json) => new Promise((resolve, reject) => {
    const body = json === undefined ? '' : JSON.stringify(json);
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}), ...(cookie ? { cookie } : {}) } }, (res) => {
        const chunks = [];
        res.on('data', (x) => chunks.push(x));
        res.on('end', () => { let data = null; try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* не JSON */ } resolve({ status: res.statusCode, headers: res.headers, data }); });
    });
    req.on('error', reject);
    req.end(body);
});
let index, name;
const sceneUrl = (key, more = '') => `/api/gallery/${GAME}/scene?key=${encodeURIComponent(key)}${more}`;
const albumOf = (list, n) => list.find((a) => a.ev === `m1e${n}p0`);

test.before(async () => {
    globalThis.fetch = async () => { throw new Error('сеть в тестах не используется'); };
    await redisClient.flushDb().catch(() => {});
    await dbService.init(root);
    // Замеры картинок: ffmpeg здесь ни при чём, важны только имена
    gallery.opaqueShare = async (file) => (/hair/.test(file) ? { share: 0.2, cols: 0.4, box: [0.3, 0.1, 0.7, 0.6], visible: 0.2, tones: [120, 60] } : { share: 1, cols: 1, box: [0, 0, 1, 1], visible: 1, tones: [120, 60] });
    gallery.tonesOf = async () => [120, 60];
    gallery.thumb = async (id, rel) => rel;
    gallery.pixels = async (file) => ({ px: Buffer.alloc(32 * 24 * 4, 40 + 60 * Number(/_(\d)\.png$/.exec(file)?.[1] || 0)) });
    await writeGame(GAME);
    await writeGame('Story_Game', { story: true });
    await writeGame(FAR, { far: true });
    for (const id of [GAME, 'Story_Game']) await gallery.runBuild(id, { done: 0, total: 0 });
    // Сценарий больше крошечного предела — длинная ветка уходит своим файлом
    const bytes = gallery.scriptBytes;
    gallery.scriptBytes = 60;
    await gallery.runBuild(FAR, { done: 0, total: 0 });
    gallery.scriptBytes = bytes;
    index = await gallery.cached(GAME);
    name = await recipes(GAME);
    server = app.listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    port = server.address().port;
    const init = await call('POST', '/api/setup/init', { username: 'owner', password: 'correct horse battery staple' });
    assert.strictEqual(init.status, 200);
    const login = await call('POST', '/api/login', { username: 'owner', password: 'correct horse battery staple' });
    cookie = (login.headers['set-cookie'] || []).map((x) => x.split(';')[0]).join('; ');
});
test.after(async () => {
    server?.close();
    io.close();
    await redisClient.flushDb().catch(() => {});
    await dbService.get().close().catch(() => {});
    await fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('сборка: основное оглавление от видов не меняется — альбомы, ключи кадров, сценарии; кадры видов в альбомах и parts не лежат', async (t) => {
    const bare = JSON.parse(await fsp.readFile(gallery.indexPath(GAME), 'utf8'));
    const files = (await fsp.readdir(path.join(root, '_media', GAME, bare.scripts))).filter((f) => f !== 'langs.json' && f !== 'cast.json');
    const scripts = async (idx) => Object.fromEntries(await Promise.all(files.map(async (f) => { const { looks: _, ...x } = JSON.parse(await fsp.readFile(path.join(root, '_media', GAME, idx.scripts, f), 'utf8')); return [f, x]; })));
    const main = await scripts(bare);
    const { GalleryService } = require('./gallery.js');
    const svc = new GalleryService();
    const media = path.join(root, '_plain');
    svc.setDependencies({ gamesDir: root, mediaDir: media });
    for (const k of ['opaqueShare', 'tonesOf', 'thumb', 'pixels']) svc[k] = gallery[k];
    svc.vision = { available: false };
    t.mock.method(looks, 'find', async () => []);
    const plain = await svc.runBuild(GAME, { done: 0, total: 0 });
    const without = Object.fromEntries(await Promise.all(files.map(async (f) => [f, JSON.parse(await fsp.readFile(path.join(media, GAME, plain.scripts, f), 'utf8'))])));
    const strip = ({ looks: _, builtAt, filesAt, scripts: s, scenesPrint, ...x }) => ({ ...x, albums: x.albums.map(({ looks: q, ...a }) => a) });
    assert.deepStrictEqual(strip(bare), strip(JSON.parse(JSON.stringify(plain))));
    assert.deepStrictEqual(main, without);
    assert.ok(!plain.looks && bare.looks);
    const listed = new Set([...bare.albums.flatMap((a) => a.files), ...(bare.parts || [])]);
    const own = bare.looks.files.filter((f) => !listed.has(f));
    assert.ok(own.length, 'у видов есть свои кадры');
    for (const f of own) assert.strictEqual(await gallery.knows(GAME, f), true, 'их можно открыть и отметить');
});

test('сборка: виды — у сцен, что читают настройку, и только у них; игру со ступенью сюжета вместо зеркала это не касается', async () => {
    assert.deepStrictEqual(index.looks.sets.map((s) => [s.id, s.name, s.start, s.options.map((o) => [o.id, o.name])]), [['v5', 'Hair color', '0', [['0', 'Black'], ['1', 'Red'], ['2', 'Blue']]]]);
    // Образец — одно место одной сцены: картинка та же, волосы свои у каждого вида
    const pics = index.looks.sets[0].options.map((o) => name(o.file));
    assert.strictEqual(new Set(pics.map((x) => x.split('+')[0])).size, 1, pics.join(' '));
    assert.deepStrictEqual(pics.map((x) => x.slice(-1)), ['0', '1', '2']);
    for (const n of SCENES) assert.ok(albumOf(index.albums, n).looks, `сцена ${n}`);
    const plain = albumOf(index.albums, 9);
    assert.ok(plain.script && !plain.looks);
    assert.ok(!JSON.parse(await fsp.readFile(gallery.scriptPath(GAME, index.scripts, plain.key), 'utf8')).looks);
    const story = await gallery.cached('Story_Game');
    assert.ok(albumOf(story.albums, 1).script);
    assert.ok(!story.looks && !story.albums.some((a) => a.looks));
});

test('сцена в виде: те же реплики и выборы, волосы — нужного цвета и в ветке; незнакомый вид и старая вкладка — вид по умолчанию', async () => {
    const { key } = albumOf(index.albums, 1);
    const of = async (more) => (await call('GET', sceneUrl(key, more))).data;
    // Главный путь — ответ с картинками («Go»), «Stay» — ветка
    const hair = (v) => ({ '1 first': `cg1_a+hair1_a_${v}`, '1 second': `cg1_b+hair1_b_${v}`, '1 goes': `cg1_c+hair1_c_${v}`, '1 stays': `cg1_b+hair1_b_${v}`, '1 end': `cg1_c+hair1_c_${v}` });
    const old = await of('');
    assert.deepStrictEqual(under(old, name), hair(0), 'без параметра — начало игры');
    assert.deepStrictEqual(old.look, { v5: '0' });
    for (const v of [1, 2]) {
        const d = await of(`&look=v5:${v}`);
        assert.deepStrictEqual(under(d, name), hair(v));
        assert.deepStrictEqual(d.steps.filter((x) => x.k !== 'pic').map((x) => x.text || x.k), old.steps.filter((x) => x.k !== 'pic').map((x) => x.text || x.k));
        assert.strictEqual(d.sig, old.sig, 'место «продолжить» общее у видов');
    }
    for (const bad of ['v5:77', 'v99:1', '%00', 'v5:1&look=v5:2']) assert.deepStrictEqual(under(await of(`&look=${bad}`), name), hair(0), bad);
    const plain = (await call('GET', sceneUrl(albumOf(index.albums, 9).key, '&look=v5:2'))).data;
    assert.ok(!('look' in plain) && !('sig' in plain), 'сцена без настройки отвечает как раньше');
});

test('сцена в виде, а таблица языков ещё строится: ждём её один раз, а не за отпечаток и за сцену по очереди', async (t) => {
    const { key } = albumOf(index.albums, 1);
    const { sceneLangs, scene, langWait } = gallery;
    t.after(() => Object.assign(gallery, { sceneLangs, scene, langWait }));
    let done = false;           // запрос за отпечатком (вида не просит) уже кончился
    let asked = 0;
    const order = [];
    gallery.scene = async (...a) => { const r = await scene.apply(gallery, a); if (a[3]?.look === null) done = true; return r; };
    gallery.sceneLangs = () => { asked++; order.push(done); return new Promise(() => {}); };
    gallery.langWait = 200;
    const d = await gallery.scene(GAME, key, null, { want: [], ui: 'ru', known: [], n: 0, look: 'v5:1' });
    assert.deepStrictEqual([asked, order], [2, [false, false]]);
    assert.ok(Number.isInteger(d.sig) && d.look.v5 === '1');
});

// Плеер (frontend) — сам, а не его копия: сервер и он обязаны считать одно
const PLAYER = path.join(__dirname, '../../../frontend/src/sceneRoute.js');
const player = async (t) => {
    if (!fs.existsSync(PLAYER)) return t.skip('нет frontend (тесты в контейнере)');
    const { shapeOf, putPart, stopOrder } = await import(require('url').pathToFileURL(PLAYER));
    const sigOf = (v) => { let h = 0; for (let i = 0; i < v.length; i++) h = (Math.imul(h, 31) + v.charCodeAt(i)) | 0; return h; };   // viewResume.js, sigOf
    return { shapeOf, putPart, stopOrder, sig: (steps) => sigOf(shapeOf(steps)) };
};

test('отпечаток места: сервер и плеер считают одно и то же, у шагов без новинок — прежнее', async (t) => {
    const front = await player(t);
    if (!front) return;
    const { key } = albumOf(index.albums, 2);
    const base = await gallery.scene(GAME, key);
    assert.strictEqual((await call('GET', sceneUrl(key, '&look=v5:1'))).data.sig, front.sig(base.steps));
    const say = { k: 'say', l: ['x'] };
    const p = { k: 'pic', i: 0 }, gone = { k: 'gone' }, back = { k: 'pic', i: 0, again: 1 }, anim = { k: 'anim', f: [0], s: [] };
    const fork = (b, far, i = 0) => ({ k: 'choice', o: b.map(String), i, c: 'q', b, ...(far ? { far } : {}) });
    const join = { k: 'join', c: 'q' };
    const ALL = {
        'без новинок': [p, say, fork([null, [p, say], 'copy', 'big']), anim, say, join, { k: 'pic', i: -1 }, say],
        'убрали картинку и вернули': [p, say, gone, say, back, say],
        'убрали анимацию': [anim, say, gone, say, gone, p, gone, say],
        'ветка начинается с анимации до выбора': [anim, fork([null, [gone, say], [p, gone, say]]), p, join, gone, say],
        'длинная ветка и обычная': [p, fork([null, 'big', [p, say]], { 1: 1 }), say, join, say],
        'длинная и пустая, играть больше нечего': [p, fork([null, 'big', []], { 1: 1, 2: 0 }), anim, join, gone, say],
        'длинная внутри ветки': [fork([null, [say, { ...fork(['big', null], { 0: 1 }, 1), c: 'z' }, { k: 'join', c: 'z' }]]), say, join],
        'движение и проявление': [{ ...p, mv: [[0, 1]], d: 300 }, say, { k: 'fx', t: 'fade', o: 1 }, say],
    };
    for (const [what, steps] of Object.entries(ALL)) assert.strictEqual(looks.sigOf(steps), front.sig(steps), what);
    // Как писали отпечаток прежние версии: виды шагов по порядку и устройство веток
    const oldShape = (steps) => JSON.stringify(steps.map(function f(x) { return x.k === 'choice' && x.b ? [x.k, x.c, x.b.map((v) => (Array.isArray(v) ? v.map(f) : v))] : x.k === 'join' ? [x.k, x.c] : x.k; }));
    const was = (steps) => { let h = 0; for (const c of oldShape(steps)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; return h; };
    assert.strictEqual(looks.sigOf(ALL['без новинок']), was(ALL['без новинок']));
    assert.strictEqual(looks.sigOf(ALL['убрали картинку и вернули']), was([p, say, say, say]), 'убранной картинки прежняя сборка не писала');
    assert.strictEqual(looks.sigOf(ALL['длинная ветка и обычная']), was([p, fork([null, 'big', [p, say]]), say, join, say]));
    assert.strictEqual(looks.sigOf(ALL['длинная и пустая, играть больше нечего']), was([p, { k: 'choice' }, anim, { k: 'pic' }, say]), 'выбор без других веток был простым');
});

// Та же игра, но вариант «Go» — длинная ветка: в ней картинку убирают и возвращают, другая проявляется, и волосы — тоже по настройке. Предел размера
// сценария крошечный, и ветка уходит своим файлом
const FAR = 'Far_Game';
const farOf = async (key, more = {}) => gallery.scene(FAR, key, null, more);
test('длинная ветка и внешность: вид действует и внутри файла ветки, и место, отпечаток и картинки — общие', async (t) => {
    const front = await player(t);
    const far = await gallery.cached(FAR);
    const see = await recipes(FAR);
    for (const n of SCENES) {
        const { key, looks: own } = albumOf(far.albums, n);
        assert.ok(own, `у сцены ${n} есть виды`);
        const base = await farOf(key, { look: 'v5:0' });
        const file = JSON.parse(await fsp.readFile(gallery.scriptPath(FAR, far.scripts, key), 'utf8'));
        const kinds = new Set();
        require('./galleryScenes.js').eachStep(JSON.parse(await fsp.readFile(gallery.scriptPath(FAR, far.scripts, key, 1), 'utf8')).steps, (x) => { kinds.add(x.k); if (x.again) kinds.add('again'); if (x.mv) kinds.add('mv'); if (x.d) kinds.add('d'); });
        assert.ok(['pic', 'gone', 'again', 'mv'].every((k) => kinds.has(k)), `в ветке есть всё новое: ${[...kinds].join(' ')}`);
        assert.deepStrictEqual([base.parts.length, base.steps.find((x) => x.k === 'choice').b], [1, [null, 'big']]);
        if (front) assert.strictEqual(base.sig, front.sig((await farOf(key)).steps));
        for (const v of COLOURS) {
            const d = await farOf(key, { look: `v5:${v}` });
            const tail = await farOf(key, { look: `v5:${v}`, part: 1, build: far.scripts });
            assert.deepStrictEqual(Object.keys(tail), ['steps']);
            const fork = d.steps.find((x) => x.k === 'choice');
            fork.b[1] = tail.steps;
            const hair = Object.fromEntries(Object.entries(under(d, see)).filter(([, x]) => x));
            assert.deepStrictEqual(hair, { [`${n} first`]: `cg${n}_a+hair${n}_a_${v}`, [`${n} second`]: `cg${n}_b+hair${n}_b_${v}`, [`${n} stays`]: `cg${n}_a+hair${n}_a_${v}`, [`${n} goes`]: `cg${n}_c+hair${n}_c_${v}`, [`${n} bare`]: `cg${n}_c+hair${n}_c_${v}`,
                [`${n} back`]: `cg${n}_c+hair${n}_c_${v}`, [`${n} fades in`]: `cg${n}_a+hair${n}_a_${v}`, [`${n} end`]: `cg${n}_a+hair${n}_a_${v}` });
            assert.deepStrictEqual(d.parts[0].map((i) => see(d.files[i])), [`cg${n}_c+hair${n}_c_${v}`], 'картинки только этой ветки — в этом виде');
            assert.deepStrictEqual([d.sig, d.look], [base.sig, { v5: String(v) }]);
            for (const i of d.parts[0]) assert.ok(await gallery.knows(FAR, d.files[i]), 'кадр ветки можно открыть и отметить');
        }
        assert.deepStrictEqual(file.looks.parts.length, Object.keys(file.looks.by).length);
        // Сердечко на рыжей из ветки, а выбрана чёрная: at ведёт в файл ветки, frame — кадр этого вида
        const red = await farOf(key, { look: 'v5:1' });
        const heart = red.files[red.parts[0][0]];
        const d = await farOf(key, { look: 'v5:0', frame: heart });
        assert.strictEqual(see(d.frame), `cg${n}_c+hair${n}_c_0`);
        assert.strictEqual(d.at, 100000, 'первая реплика первой длинной ветки');
        assert.strictEqual(see(await gallery.plainFrame(FAR, heart)), `cg${n}_c+hair${n}_c_2`, 'у кадра ветки есть двойник — кадр основного сценария: лицо, теги и сцена — по нему');
        // «Без спойлеров»: ветку в игре не выбирали — сцена встаёт на самом выборе, и номер её остановки наружу не уходит
        const { c: q } = file.steps.find((x) => x.k === 'choice');
        const shut = async (picked) => (await farOf(key, { look: 'v5:0', frame: heart, asked: [{ key: q, options: [{ picked: 1 }, { picked }] }] })).at;
        assert.strictEqual(d.steps.filter((x) => x.k === 'say' || x.k === 'choice')[await shut(0)].k, 'choice');
        assert.strictEqual(await shut(1), 100000);
        const line = await farOf(key, { look: 'v5:2', line: `${n} fades in` });
        assert.strictEqual(line.at, 100003, 'и реплика ветки находится, какой бы вид ни стоял');
    }
    // Ветка, что пуста во всех видах, кроме основного: виды у сцены остаются, номер файла у ветки общий
    const peek = albumOf(far.albums, 5);
    assert.ok(peek.looks, 'пустая в другом виде ветка видов не отнимает');
    const tails = await Promise.all(COLOURS.map((v) => farOf(peek.key, { look: `v5:${v}`, part: 1, build: far.scripts })));
    assert.deepStrictEqual(tails.map((x) => x.steps.filter((y) => y.k === 'pic').length), [0, 0, 1]);
    // Ветки другой сборки или номера, которого нет, не бывает
    const { key } = albumOf(far.albums, 1);
    for (const x of [{ part: 2, build: far.scripts }, { part: 1, build: 'scripts-0' }, { part: 1 }]) assert.strictEqual(await farOf(key, { look: 'v5:1', ...x }), null);
});

test('длинная ветка с другими словами в другом виде: видов у сцены нет, а не половина', () => {
    const s = (t) => ({ k: 'say', l: [t] });
    const p = (i) => ({ k: 'pic', i });
    const of = (files, word, i) => ({ files, sounds: [], steps: [p(0), s('a'), { k: 'choice', o: ['x', 'y'], i: 0, c: 'q', b: [null, 'big'], far: { 1: 1 } }, s('b')], tail: [p(i), s(word)], parts: [[i]] });
    const base = of(['a', 'b'], 'c', 1);
    const tails = (x) => [x.tail];
    assert.strictEqual(looks.pack(base, [of(['a', 'z'], 'd', 1)], tails), null);
    assert.strictEqual(looks.pack(base, [of(['a', 'b'], 'c', 1)], tails), null, 'отличий нет нигде');
    // Отличие только в ветке: номер файла — в хвост основных
    const got = looks.pack(base, [of(['z', 'a'], 'c', 0), base].map((x) => (x === base ? x : { ...x, steps: base.steps.map((y) => (y.k === 'pic' ? p(1) : y)) })), tails);
    assert.deepStrictEqual([got.files, got.ops, got.parts], [['z'], [[], []], [[[2]], [[1]]]]);
    assert.deepStrictEqual(looks.wear(base.tail, got.tails[0][0]), [p(2), s('c')]);
});

test('открыли галерею: заранее готовятся обложки сцен нынешнего вида, остальных видов — нет', async () => {
    const was = gallery.thumb;
    const got = [];
    gallery.thumb = async (id, rel) => { got.push(rel); return rel; };
    try {
        for (const [look, mine, other] of [[null, 0, 1], ['v5:1', 1, 0]]) {
            await lookPick.pick(GAME, null, look);
            gallery.warmed?.delete(GAME);
            got.length = 0;
            await gallery.prewarm(GAME, await gallery.cached(GAME));
            // Обложки самих альбомов (вкладка CG) — с основного сценария, у него вид 2: они в списке всегда
            for (const n of SCENES) assert.ok(got.map(name).some((x) => x.startsWith(`cg${n}_`) && x.endsWith(`_${mine}`)), `${look}: обложка сцены ${n}`);
            assert.ok(!got.map(name).some((x) => x.includes('+') && x.endsWith(`_${other}`)), `вид ${other} никто не выбирал`);
        }
    } finally { gallery.thumb = was; await lookPick.pick(GAME, null, null); }
});

test('времени на виды не хватило: сцены без видов, а галерея та же', async (t) => {
    const { GalleryService } = require('./gallery.js');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_late') });
    for (const k of ['opaqueShare', 'tonesOf', 'thumb', 'pixels']) svc[k] = gallery[k];
    svc.vision = { available: false };
    svc.looksMs = -1;
    const job = { done: 0, total: 0 };
    const late = await svc.runBuild(GAME, job);
    assert.ok(!late.albums.some((a) => a.looks || a.scenes?.some((x) => x.looks)));
    assert.deepStrictEqual(late.albums.map((a) => [a.key, a.files]), index.albums.map((a) => [a.key, a.files]));
    assert.ok(job.step >= 3, 'долгие этапы отмечены: процесс сборки не сочтут зависшим');
});

test('кадр другого вида: сцена открывается на том же месте в своём виде, в списке она одна, теги — у двойника', async () => {
    const { key, files } = albumOf(index.albums, 3);
    const at = async (v, text) => { const d = (await call('GET', sceneUrl(key, `&look=v5:${v}`))).data; let now = ''; for (const x of d.steps) { if (x.k === 'pic') now = d.files[x.i]; if (x.text === text) return now; } return ''; };
    const [black, red] = [await at(0, '3 second'), await at(1, '3 second')];
    assert.notStrictEqual(black, red);
    // Сердечко на рыжей, а выбрана чёрная: сцена встаёт на чёрном кадре под той же репликой
    const back = (await call('GET', sceneUrl(key, `&look=v5:0&f=${encodeURIComponent(red)}`))).data;
    assert.strictEqual(back.frame, black);
    // at — номер остановки у плеера: немой реплики («\\!») между первой и второй он не получает
    assert.strictEqual(back.steps.filter((x) => x.k === 'say' || x.k === 'choice')[back.at].text, '3 second');
    assert.strictEqual((await call('GET', sceneUrl(key, `&look=v5:1&f=${encodeURIComponent(red)}`))).data.frame, red);
    assert.ok(!('frame' in (await call('GET', sceneUrl(key, '&look=v5:1&f=img%2Fnone.png'))).data));
    const base = files.find((f) => name(f).startsWith('cg3_b'));
    // Показ по кадрам альбома ищет звук по файлу: ему — сценарий без вида
    const bare = (await call('GET', sceneUrl(key, '&look=plain'))).data;
    assert.ok(bare.steps.some((x) => x.k === 'pic' && bare.files[x.i] === base) && !('look' in bare) && !('sig' in bare));
    // «Заполнить»: лицо разбор нашёл только на кадре альбома, а стоит оно у всех видов там же
    const load = gallery.passLoad;
    gallery.passLoad = async function (file, ...rest) { return file === gallery.facesPath(GAME) ? { items: { [`${base}\nслои`]: [[10, 20, 30, 40, 0.9, 'x']] } } : load.call(this, file, ...rest); };
    try {
        const d = (await call('GET', sceneUrl(key, '&look=v5:1'))).data;
        assert.deepStrictEqual(d.faces[d.files.indexOf(red)], [[10, 20, 30, 40]]);
    } finally { gallery.passLoad = load; }
    for (const f of [black, red]) assert.strictEqual((await libraryScenes.sceneOf(GAME, f)).key, key, name(f));
    const rows = (await libraryScenes.rowsOf(GAME)).filter((r) => r.kind !== 'dialogue');
    assert.strictEqual(rows.length, new Set(rows.map((r) => r.key)).size, 'сцена в списке одна');
    assert.strictEqual(rows.length, SCENES.length + 1);
    // Теги: разметчик видел только кадр альбома
    const kept = [gallery.tags.list, gallery.searchData, gallery.tags.shown];
    gallery.tags.list = async () => ['smile'];
    gallery.tags.shown = () => true;
    gallery.searchData = async () => ({ names: [base], byTag: new Map([[0, { rows: [0], ps: [255] }]]) });
    try {
        const alien = [black, red].filter((f) => f !== base);
        assert.ok(alien.length);
        for (const f of alien) assert.deepStrictEqual((await gallery.frameTags(GAME, f)).map((x) => x.tag), ['smile'], name(f));
    } finally { [gallery.tags.list, gallery.searchData, gallery.tags.shown] = kept; }
});

test('«Без спойлеров»: кадр из ветки, которую человек не выбирал, — встаём на самом выборе, как у строки «Кто есть кто»', async () => {
    const { key, files } = albumOf(index.albums, 1);
    const pic = (i) => ({ k: 'pic', i });
    const line = (t) => ({ k: 'say', l: [t] });
    const steps = [pic(0), line('one'), { k: 'choice', c: 'q', i: 0, o: ['A', 'B'], b: [[line('a')], [pic(1), line('b'), line('c')]] }, { k: 'join', c: 'q' }, line('end')];
    const base = { files: [files[0], files[1]], steps, sounds: [] };
    const other = { ...base, files: [files[0], files[2]] };
    const data = { ...base, looks: { sets: ['v5'], by: { 0: 0, 1: 1 }, ...looks.pack(base, [base, other]) } };
    const read = gallery.readJson;
    gallery.readJson = async function (file) { return file.includes('scripts-') ? structuredClone(data) : read.call(this, file); };
    try {
        const at = async (picked) => { const d = await gallery.scene(GAME, key, null, { n: 0, look: 'v5:1', frame: files[1], asked: [{ key: 'q', options: [{ picked: 1 }, { picked }] }] }); return [d.frame, d.at]; };
        assert.deepStrictEqual(await at(0), [files[2], 1]);
        assert.deepStrictEqual(await at(1), [files[2], 4], 'ветку уже видел — на саму реплику');
    } finally { gallery.readJson = read; }
});

test('сердечко на кадре другого вида в «Избранном»: рамка, сцена и звук — по двойнику, снятое с альбомного кадра его не трогает', async (t) => {
    const { key, files } = albumOf(index.albums, 2);
    const d = (await call('GET', sceneUrl(key, '&look=v5:1'))).data;
    const red = d.files.find((f) => name(f) === 'cg2_b+hair2_b_1');
    const plain = await gallery.plainFrame(GAME, red);
    assert.ok(files.includes(plain));
    t.mock.method(require('./strictFrames.js'), 'of', async () => new Map([[plain, { a: key, face: Int16Array.from([1, 2, 3, 4]) }]]));
    for (const file of [red, plain]) assert.strictEqual((await call('PUT', '/api/favorites', { game: GAME, file, kind: 'cg' })).status, 200);
    const row = (await call('GET', '/api/favorites?film=1')).data.find((r) => r.file === red);
    assert.deepStrictEqual([row.film, row.scene.key, row.scene.file], [[1, 2, 3, 4], key, plain]);
    assert.strictEqual((await call('DELETE', `/api/favorites?game=${GAME}&f=${encodeURIComponent(plain)}`)).status, 200);
    assert.deepStrictEqual((await call('GET', '/api/favorites')).data.map((r) => r.file), [red]);
    await call('DELETE', `/api/favorites?game=${GAME}&f=${encodeURIComponent(red)}`);
});

test('пересборка: живой кадр вида никуда не переезжает, пропавший ведёт к похожему или к двойнику и описанием не остаётся', async () => {
    const { GalleryService } = require('./gallery.js');
    const svc = new GalleryService();
    const media = path.join(root, '_moves');
    svc.setDependencies({ gamesDir: root, mediaDir: media });
    await fsp.mkdir(path.join(media, 'M'), { recursive: true });
    const L = (...names) => names.map((rel) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 }));
    const cg = (h) => `@cg/${h}`;
    const main = { base: L('cg', 'hair'), lost: L('cg2', 'z1', 'z2') };
    // glass — тот же кадр и слой поверх: по слоям это «он же», и раньше он числился переехавшим в base
    const was = { ...main, glass: L('cg', 'hair', 'glass'), wide: L('cg', 'hair', 'wide'), odd: L('q1', 'q2') };
    await fsp.writeFile(svc.scenesPath('M'), JSON.stringify(was));
    await fsp.writeFile(svc.indexPath('M'), JSON.stringify({ albums: [{ key: 'a', files: [cg('base'), cg('lost')] }], looks: { sets: [], files: ['base', 'glass', 'wide', 'odd'].map(cg), of: [-1, 0, 0, 0] } }));
    const now = { base: main.base, glass: was.glass, wide2: L('cg', 'hair', 'wide', 'lamp') };
    const { moved, left } = await svc.writeMoved('M', now, [cg('base')], null, [cg('base')], '', [], ['glass', 'wide2']);
    assert.deepStrictEqual(moved, { wide: 'wide2', odd: 'base' });
    assert.deepStrictEqual(Object.keys(left), ['lost'], 'кадр альбома держим, кадры видов — нет');
});

test('выбор: по человеку и игре на сервере; обложки сцен — в этом виде; внутренняя таблица видов наружу не идёт', async () => {
    const get = async () => (await call('GET', `/api/gallery/${GAME}`)).data;
    const first = await get();
    assert.deepStrictEqual(first.looks.map((s) => [s.id, s.value, s.from, s.options.length]), [['v5', '0', 'start', 3]]);
    // Образцы сняты с кадра альбома: по нему интерфейс узнаёт теги и сцену, даже когда самих образцов в альбомах нет ни одного
    const [set] = first.looks;
    assert.ok(first.albums.some((a) => a.files.includes(set.like)), name(set.like));
    assert.deepStrictEqual(await Promise.all(set.options.map((o) => gallery.plainFrame(GAME, o.file))), [set.like, set.like, set.like]);
    assert.ok(first.albums.every((a) => !a.looks));
    assert.deepStrictEqual(first.albums.map(({ look, ...a }) => a.files), index.albums.map((a) => a.files));
    assert.ok(name(albumOf(first.albums, 1).look.cover).endsWith('_0'));
    const put = await call('PUT', `/api/gallery/${GAME}/look`, { look: 'v5:2' });
    assert.deepStrictEqual([put.status, put.data.looks[0].value, put.data.looks[0].from], [200, '2', 'pick']);
    const mine = albumOf((await get()).albums, 1);
    assert.ok([mine.look.cover, ...mine.look.peek].every((f) => name(f).endsWith('_2')), [mine.look.cover, ...mine.look.peek].map(name).join(' '));
    assert.ok(!('look' in albumOf((await get()).albums, 9)));
    assert.ok(Object.values(under((await call('GET', sceneUrl(mine.key))).data, name)).every((x) => x.endsWith('_2')), 'и сцена без параметра');
    const row = (await call('GET', `/api/scenes?game=${GAME}`)).data.games[0].rows.find((r) => r.key === mine.key);
    assert.deepStrictEqual([row.look, 'looks' in row], [mine.look, false], 'окно «Сцены» — так же');
    // Другой человек — со своим видом; прав на это хватает обычных
    const anna = { id: 'anna', isOwner: false };
    assert.strictEqual((await lookPick.current(GAME, anna))[0].value, '0');
    await lookPick.pick(GAME, anna, 'v5:1');
    assert.deepStrictEqual([(await lookPick.current(GAME, anna))[0].value, (await get()).looks[0].value], ['1', '2']);
    assert.ok(require('../utils/access.js').userMay('PUT', `/gallery/${GAME}/look`, anna));
    // Слияние копий игры уносит выбор с собой, у оставшейся свой — главнее
    await dbService.get().run("INSERT INTO gallery_looks (user_id, game_id, setting, value, at) VALUES ('owner', 'Old_Copy', 'v5', '0', 1), ('ben', 'Old_Copy', 'v5', '1', 1)");
    await require('./personal.js').carry('Old_Copy', GAME);
    assert.deepStrictEqual([(await get()).looks[0].value, (await lookPick.current(GAME, { id: 'ben', isOwner: false }))[0].value], ['2', '1']);
    // Незнакомое не портит выбор, null — забыть
    assert.strictEqual((await call('PUT', `/api/gallery/${GAME}/look`, { look: 'v5:9,x' })).data.looks[0].value, '2');
    for (const look of [5, 'x'.repeat(201)]) assert.strictEqual((await call('PUT', `/api/gallery/${GAME}/look`, { look })).status, 400);
    assert.strictEqual((await call('PUT', `/api/gallery/${GAME}/look`, { look: null })).data.looks[0].from, 'start');
    assert.deepStrictEqual((await call('PUT', '/api/gallery/Story_Game/look', { look: 'v5:1' })).data.looks, [], 'настройки у игры нет');
    assert.ok(!('looks' in (await call('GET', '/api/gallery/Story_Game')).data));
});

test('вид из последнего сохранения: человек ещё не выбирал — как в его игре', async (t) => {
    const saves = require('./sceneUnlock.js');
    const now = t.mock.method(saves, 'nowOf', async (id, person) => (person?.id === 'cleo' ? { vr: (n) => (n === 5 ? 1 : 0), sw: () => false } : null));
    const cleo = { id: 'cleo', isOwner: false };
    assert.deepStrictEqual((await lookPick.current(GAME, cleo)).map((s) => [s.value, s.from]), [['1', 'save']]);
    assert.strictEqual(await lookPick.forScene(GAME, cleo, undefined), 'v5:1');
    assert.strictEqual(await lookPick.forScene(GAME, cleo, 'v5:2'), 'v5:2', 'вид из адреса — на один показ');
    await lookPick.pick(GAME, cleo, 'v5:0');
    assert.deepStrictEqual((await lookPick.current(GAME, cleo)).map((s) => [s.value, s.from]), [['0', 'pick']]);
    assert.ok(now.mock.callCount() > 0);
});
