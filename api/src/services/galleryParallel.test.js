const { test } = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { runList, analyze, animScene, clipsOf, composeFrames, cycleFrom, movedOnly } = require('./galleryScenes.js');

// Параллельная страница, которая сама картинок не показывает, а крутит те, что положила сцена: кадры лежат заранее невидимыми,
// страница по очереди гасит и зажигает их («Переместить картинку», 232). Данные выдуманы, маленькие списки команд
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, op = 255, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0], indent);
const op = (n, v, indent = 0, wait = false) => c(232, [n, 0, 0, 0, 0, 0, 100, 100, v, 0, 1, wait], indent);
const erase = (n, indent = 0) => c(235, [n], indent);
const wait = (n, indent = 0) => c(230, [n], indent);
const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
const sw = (s, on, indent = 0) => c(121, [s, s, on ? 0 : 1], indent);
const setVar = (v, x, indent = 0) => c(122, [v, v, 0, 0, x], indent);
const end = [c(0, [], 1), c(413)];
const names = ['cg', 'a1', 'a2', 'a3', 'b1', 'b2', 'fog', 'last'];
const ctx = (kinds = {}, more = {}) => ({ names, has: (n) => names.includes(n), movies: [], audio: () => null, partial: () => true, kind: (n) => kinds[n] || (names.includes(n) ? 'cg' : null), ...more });
const seen = (pics) => pics.filter((p) => Number(p.op ?? 255) > 0).map((p) => `${p.n}:${p.name}${p.par ? '*' : ''}`).join(' ');
const go = (list, page, x = ctx()) => runList(list, [null, { id: 1, trigger: 2, switchId: 7, list: page }], x, { pars: { ce: [{ id: 1, sw: 7, list: page }], maps: new Map(), battle: null }, self: 'm1e1p0' });
// Что стоит под каждой репликой: кадры петли (с паузами) или один экран
const under = (r) => {
  let now = null;
  const out = [];
  for (const x of r.scenario) {
    if (x.k === 'anim') now = x.cells.map((cell, i) => `${seen(cell)} ${x.d[i]}`);
    if (x.k === 'pics') now = seen(x.pics);
    if (x.k === 'say') out.push(now);
  }
  return out;
};
const frames = [show(1, 'a1', 0), show(2, 'a2', 0), show(3, 'a3', 0)];
const ring = (list, d, indent = 1) => list.flatMap((n, i) => [op(list[(i + list.length - 1) % list.length], 0, indent), op(n, 255, indent), wait(d, indent)]);
const loop = [c(112), ...ring([1, 2, 3], 6), ...end];

test('страница крутит картинки сцены: под репликами — петля из них, и они остаются картинками сцены (не заёмными)', () => {
  const r = go([...frames, sw(7, true), ...line('раз'), ...line('два')], loop);
  const cells = ['1:a1 6', '2:a2 6', '3:a3 6'];
  assert.deepStrictEqual(under(r), [cells, cells]);
  assert.deepStrictEqual(r.parClips.map((k) => k.map((f) => seen(f.pics))), [['1:a1', '2:a2', '3:a3']], 'и клип для альбома');
  // Переключатель включили раньше, чем положили картинки: петля появляется вместе с ними
  assert.deepStrictEqual(under(go([sw(7, true), ...line('пусто'), ...frames, ...line('раз')], loop)), [null, cells]);
  // Сцена сменила рисунки под теми же номерами — петля уже из новых
  assert.deepStrictEqual(under(go([...frames, sw(7, true), ...line('раз'), show(1, 'b1', 0), show(2, 'b2', 0), show(3, 'last', 0), ...line('два')], loop))[1], ['1:b1 6', '2:b2 6', '3:last 6']);
});

test('какие номера страница только двигает: без паузы, со своим «Показать» и из одного движения — не петля', () => {
  assert.deepStrictEqual([...movedOnly(loop, null).moves].sort(), [1, 2, 3]);
  assert.strictEqual(movedOnly([op(1, 0), op(2, 255)], null).moves.size, 0, 'без пауз кадры не сменяются');
  assert.deepStrictEqual([...movedOnly([show(1, 'a1'), op(1, 0), op(2, 255), wait(5)], null).moves], [2], 'свою картинку страница показывает сама');
  assert.deepStrictEqual([...movedOnly([c(117, [2])], [null, null, { list: [op(4, 0), op(5, 255), wait(3)] }]).moves].sort(), [4, 5], 'и через вызванное событие');
  const w = movedOnly([erase(9), op(1, 0), op(2, 255), wait(5)], null);
  assert.deepStrictEqual([...w.wipes], [9]);
});

test('вступление страницы — один раз: картинка, которую сцена положила уже под петлёй, остаётся на экране', () => {
  // Страница в начале гасит 9 и дальше его не трогает
  const page = [op(9, 0), wait(2), ...loop];
  const r = go([...frames, show(9, 'cg'), sw(7, true), ...line('раз'), show(9, 'fog'), ...line('два'), show(4, 'last'), ...line('три')], page, ctx({ fog: 'layer', last: 'layer' }));
  const [one, two, three] = under(r);
  assert.deepStrictEqual(one, ['1:a1 6', '2:a2 6', '3:a3 6'], 'прежнюю картинку страница погасила');
  assert.deepStrictEqual(two, ['1:a1 9:fog 6', '2:a2 9:fog 6', '3:a3 9:fog 6']);
  assert.deepStrictEqual(three, ['1:a1 4:last 9:fog 6', '2:a2 4:last 9:fog 6', '3:a3 4:last 9:fog 6'], 'и после следующей картинки тоже');
});

test('страница стёрла картинку сцены — под петлёй её нет; новая под тем же номером остаётся', () => {
  const page = [erase(9), op(3, 0), wait(2), ...loop];
  const r = go([...frames, show(9, 'cg'), sw(7, true), ...line('раз'), show(9, 'fog'), ...line('два')], page, ctx({ fog: 'layer' }));
  assert.deepStrictEqual(under(r).map((x) => x[0]), ['1:a1 6', '1:a1 9:fog 6']);
});

test('цикл с выходом, который не наступил, — петля: стадию меняет сцена, и тогда идёт следующий цикл', () => {
  const page = [c(112), ...ring([1, 2], 6), c(111, [1, 5, 0, 1, 0], 1), c(113, [], 2), c(0, [], 2), c(412, [], 1), ...end,
    c(112), ...ring([3, 4], 4), op(2, 0, 1), ...end];
  const r = go([...frames, show(4, 'b1', 0), setVar(5, 0), sw(7, true), ...line('раз'), setVar(5, 1), ...line('два')], page);
  assert.deepStrictEqual(under(r), [['1:a1 6', '2:a2 6'], ['3:a3 4', '4:b1 4']]);
});

test('счётчик, который страница сама проверяет и пишет, сцене неизвестен: круг — от нуля, обе его половины', () => {
  const half = (n, next) => [op(1, 0, 2), op(n, 255, 2), wait(6, 2), op(n, 0, 2), setVar(8, next, 2), c(0, [], 2)];
  const page = [c(112), op(1, 255, 1), wait(6, 1), c(111, [1, 8, 0, 0, 0], 1), ...half(2, 1), c(411, [], 1), ...half(3, 0), c(412, [], 1), ...end];
  assert.deepStrictEqual(under(go([...frames, sw(7, true), ...line('раз')], page)), [['1:a1 6', '2:a2 6', '1:a1 6', '3:a3 6']]);
  // Чужая неизвестная переменная (её страница не пишет) — от чего зависят кадры, не знаем: петли нет
  const foreign = page.filter((x) => x.code !== 122);
  assert.strictEqual(go([...frames, sw(7, true), ...line('раз')], foreign).scenario.some((x) => x.k === 'anim'), false);
});

test('счётчик, который страница прибавляет без конца, петлю не растягивает: круг — два кадра, а не сотня повторов', () => {
  const add = c(122, [9, 9, 1, 0, 1], 1);
  const own = (more = []) => [c(112), show(2, 'a1', 255, 1), wait(5, 1), show(2, 'a2', 255, 1), wait(5, 1), ...more, ...end];
  const list = [show(1, 'cg'), setVar(9, 0), sw(7, true), ...line('раз')];
  const cells = ['1:cg 2:a1* 5', '1:cg 2:a2* 5'];
  assert.deepStrictEqual(under(go(list, own())), [cells], 'без счётчика');
  assert.deepStrictEqual(under(go(list, own([add]))), [cells], 'сцена обнулила счётчик, страница его только прибавляет');
  // Двигает картинки сцены — то же самое
  assert.deepStrictEqual(under(go([show(1, 'a1', 0), show(2, 'a2', 0), setVar(9, 0), sw(7, true), ...line('раз')], [c(112), ...ring([1, 2], 5), add, ...end])), [['1:a1 5', '2:a2 5']]);
});

test('круг короче прохода: повтор до самого конца (последний бывает неполным), а звук не на каждом круге — круги разные', () => {
  const p = (nm) => [{ n: 1, name: nm, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 }];
  const steps = (list) => list.flatMap(([nm, d, se]) => [{ k: 'pics', pics: p(nm) }, ...(se ? [{ k: 'snd', kind: 'se', f: se }] : []), { k: 'wait', n: d }]);
  const len = (list) => cycleFrom(steps(list), () => true, false).frames.length;
  assert.strictEqual(len([['a1', 5], ['a2', 6], ['a1', 5], ['a2', 6], ['a1', 3]]), 2, 'предел оборвал последний кадр');
  assert.strictEqual(len([['a1', 5], ['a2', 6], ['a1', 5], ['a2', 9]]), 4, 'последний кадр длиннее — это не повтор');
  assert.strictEqual(len([['a1', 5], ['a2', 6], ['a1', 5], ['a3', 6]]), 4);
  assert.strictEqual(len([['a1', 5, 'стук'], ['a2', 6], ['a1', 5, 'стук'], ['a2', 6]]), 2);
  assert.strictEqual(len([['a1', 5, 'стук'], ['a2', 6], ['a1', 5], ['a2', 6]]), 4, 'стук через круг');
  assert.strictEqual(len([['a1', 5], ['a2', 6], ['a1', 5, 'стук'], ['a2', 6]]), 4, 'и если его нет в первом');
});

test('ветка по неизвестному, где страница выключает сама себя, петлю не обрывает', () => {
  const page = [c(112), ...ring([1, 2, 3], 6), c(111, [1, 3, 0, 50, 3], 1), sw(8, true, 2), sw(7, false, 2), c(0, [], 2), c(412, [], 1), ...end];
  const anim = go([...frames, sw(7, true), ...line('раз')], page).scenario.find((x) => x.k === 'anim');
  assert.ok(anim && anim.loop, 'петля, а не «один раз»');
  assert.deepStrictEqual(anim.cells.map(seen), ['1:a1', '2:a2', '3:a3']);
  // Сцена гасит переключатель, который включает только ветка выхода: страница уже вышла, и дальше экран — сцены
  const after = go([...frames, sw(7, true), ...line('раз'), sw(8, false), ...[1, 2, 3].map((n) => op(n, 0)), show(4, 'last'), ...line('два')], page);
  assert.deepStrictEqual(under(after)[1], '4:last');
  // Включила его сама сцена — он ни о чём не говорит: петля идёт
  const own = go([...frames, sw(8, true), sw(7, true), ...line('раз'), sw(8, false), ...line('два')], page);
  assert.ok(Array.isArray(under(own)[1]), 'петля под второй репликой');
});

test('кадры стопкой: верхняя сплошная CG закрывает нижние — это смена кадра; полупрозрачная деталь поверх — нет', () => {
  // Кадры растут вверх: {1}, {1,2}, {1,2,3}. Нижний виден всё время, но под сплошным во весь экран его не видно
  const pile = [c(112), op(2, 0, 1), op(3, 0, 1), wait(6, 1), op(2, 255, 1), wait(6, 1), op(3, 255, 1), wait(6, 1), ...end];
  const list = [show(1, 'a1'), show(2, 'a2', 0), show(3, 'a3', 0), sw(7, true), ...line('раз')];
  assert.deepStrictEqual(under(go(list, pile, ctx({}, { solid: () => true })))[0], ['1:a1 6', '1:a1 2:a2 6', '1:a1 2:a2 3:a3 6']);
  const other = [show(1, 'cg'), show(2, 'fog', 0), show(3, 'last', 0), sw(7, true), ...line('раз')];
  assert.strictEqual(under(go(other, pile, ctx({ fog: 'layer', last: 'layer' })))[0], '1:cg', 'детали поверх основы — мигание, не анимация');
});

test('две картинки одной серии на одном месте, верхняя гаснет и загорается, — два кадра; разные рисунки — мигание', () => {
  const p = (n, name, o = 255, x = 0) => ({ n, name, x, y: 0, o: 0, zx: 100, zy: 100, op: o });
  const two = (low, top) => cycleFrom([{ k: 'pics', pics: [low, { ...top, op: 0 }] }, { k: 'wait', n: 20 }, { k: 'pics', pics: [low, top] }, { k: 'wait', n: 20 }], () => true, false);
  assert.deepStrictEqual(two(p(4, 'поза-3 рука'), p(5, 'поза-4 рука')).frames.map((f) => seen(f.pics)), ['4:поза-3 рука', '4:поза-3 рука 5:поза-4 рука']);
  assert.strictEqual(two(p(4, 'поза-3 рука'), p(5, 'поза-4 рука', 255, 40)), null, 'на другом месте — рядом, а не поверх');
  assert.strictEqual(two(p(4, 'поза-3 рука'), p(5, 'искры-4')), null);
});

test('медленные кадры: у страницы с картинками сцены — петля, у своей страницы — таймер, как раньше', () => {
  const slow = [c(112), ...ring([1, 2], 150), ...end];
  assert.deepStrictEqual(under(go([...frames, sw(7, true), ...line('раз')], slow)), [['1:a1 150', '2:a2 150']]);
  const own = [c(112), show(1, 'a1', 255, 1), wait(150, 1), show(1, 'a2', 255, 1), wait(150, 1), ...end];
  assert.strictEqual(go([show(9, 'cg'), sw(7, true), ...line('раз')], own).scenario.some((x) => x.k === 'anim'), false);
});

test('ровная петля страницы: 45 кадров игры на кадр — анимация; вступление и неровный ход — по прежнему пределу', () => {
  const own = (list) => under(go([show(9, 'cg'), sw(7, true), ...line('раз')], [c(112), ...list.flatMap(([n, d]) => [show(1, n, 255, 1), wait(d, 1)]), ...end]))[0];
  assert.deepStrictEqual(own([['a1', 45], ['a2', 45]]), ['1:a1* 9:cg 45', '1:a2* 9:cg 45']);
  assert.strictEqual(own([['a1', 45], ['a2', 6]]), '9:cg', 'один кадр висит дольше остальных');
  assert.strictEqual(own([['a1', 60], ['a2', 60]]), '9:cg', 'раз в секунду — уже слайд-шоу');
});

test('выход из цикла страницы по метке — не вечный цикл: повторившееся состояние кругом не считаем', () => {
  const page = (cmd) => [show(9, 'last'), wait(32), c(112), show(9, 'a1', 255, 1), wait(3, 1), show(9, 'a2', 255, 1), wait(3, 1), cmd, ...end, c(118, ['конец'])];
  const run = (cmd) => go([show(1, 'cg'), sw(7, true), ...line('раз')], page(cmd)).scenario.some((x) => x.k === 'anim');
  assert.strictEqual(run(c(119, ['конец'], 1)), false);
  assert.strictEqual(run(c(108, ['просто комментарий'], 1)), true);
});

// Страница-«просмотр анимаций»: на каждое значение переменной 5 — своя папка кадров, номер кадра — общая переменная 9, которую
// прибавляет каждая ветка («после последнего — снова первый»)
const files = ['x', 'y', 'z'].flatMap((d) => [1, 2, 3, 4].map((k) => `петли/${d}/${k}`));
const branch = (v, d, more = []) => [c(111, [1, 5, 0, v, 0]), c(355, [`$gameScreen.showPicture(1, "петли/${d}/" + $gameVariables.value(9), 0, 0, 0, 100, 100, 255, 0);`], 1), wait(5, 1), c(122, [9, 9, 1, 0, 1], 1), c(111, [1, 9, 0, 5, 0], 1), setVar(9, 1, 2), c(0, [], 2), c(412, [], 1), ...more, c(0, [], 1), c(412)];
const byFolder = (list) => {
  const x = { names: files, has: (n) => files.includes(n), movies: [], audio: () => null, partial: () => false, kind: (n) => (files.includes(n) ? 'cg' : null) };
  const out = {};
  for (const f of runList(list, [], x).frames) for (const p of f.pics) (out[p.name.slice(6, 7)] = out[p.name.slice(6, 7)] || new Set()).add(p.name);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.size]));
};

test('петли на выбор с общим счётчиком кадра: у каждой ветки — вся её папка, а не один кадр с номером, на котором встала прошлая', () => {
  assert.deepStrictEqual(byFolder([...branch(1, 'x'), ...branch(2, 'y'), ...branch(3, 'z')]), { x: 4, y: 4, z: 4 });
  // Ветки сами двигают переменную выбора — это шаги одной анимации, счётчик у них сквозной
  const steps = [setVar(9, 1), ...branch(1, 'x', [setVar(5, 2, 1)]), ...branch(2, 'x', [setVar(5, 3, 1)]), ...branch(3, 'x', [setVar(5, 1, 1)])];
  assert.deepStrictEqual(byFolder(steps), { x: 3 });
});

test('петли на выбор из длинных веток: конец ветки ищется один раз, а не на каждой её команде', () => {
  let reads = 0;
  const last = Object.defineProperty(c(412), 'code', { get() { reads++; return 412; } });
  const long = (v) => [...branch(v, 'x', Array.from({ length: 2000 }, () => wait(1, 1))).slice(0, -1), v === 1 ? last : c(412)];
  assert.deepStrictEqual(byFolder([...long(1), ...long(2), ...long(3)]), { x: 4 });
  assert.ok(reads < 200, `команду «конец» прочли ${reads} раз`);
});

test('общее событие идёт на карте, что его зовёт: параллельная страница этой карты играет под его репликами', () => {
  const page = { id: 4, pages: [{ c: { switch1Valid: true, switch1Id: 7 }, list: [show(1, 'a1'), wait(6), show(1, 'a2'), wait(6), show(1, 'a3'), wait(6)] }], ids: ['s7'] };
  const pars = { ce: [], maps: new Map([[2, [page]]]), battle: null };
  const list = [show(1, 'cg'), ...line('Раз.'), show(1, 'last'), sw(7, true), ...line('Два.'), ...line('Три.'), sw(7, false), show(1, 'b1'), ...line('Четыре.')];
  const run = (maps) => analyze([{ id: 'ce3', name: 'сцена', list, where: '', maps }], [], (n) => (names.includes(n) ? 'cg' : null), () => false, names, [], () => false, null, { pars }).groups[0].script.find((x) => x.k === 'anim');
  assert.deepStrictEqual(run([1, 2]).items.map((x) => x.name), ['a1', 'a2', 'a3']);
  assert.strictEqual(run([1]), undefined, 'на этой карте такой страницы нет');
});

test('сцена с анимацией: петля страницы — весь экран сцены, под ней реплики; петля поверх картинки сцены — нет', () => {
  const say = (n) => Array.from({ length: n }, (_, i) => ({ k: 'say', l: [`Реплика ${i}`], n: '' }));
  const anim = (more) => ({ k: 'anim', items: [{ name: 'a1' }, { name: 'a2' }], d: [5, 5], loop: true, par: true, ...more });
  assert.ok(animScene([anim({ sole: true }), ...say(6)]));
  assert.strictEqual(animScene([anim(), ...say(6)]), null);
  const list = (own) => [...own, sw(7, true), ...line('раз')];
  const page = [c(112), show(2, 'a1', 255, 1), wait(5, 1), show(2, 'a2', 255, 1), wait(5, 1), ...end];
  const step = (own) => go(list(own), page).scenario.find((x) => x.k === 'anim');
  assert.deepStrictEqual([step([]).sole, step([show(1, 'cg')]).sole], [true, undefined]);
});

test('кадры по 18 — раскадровка, по 25 — уже смена кадров сцены', () => {
  const clip = (d) => clipsOf(['a1', 'a2', 'a3'].map((name) => ({ pics: [{ n: 1, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 }], wait: d }))).length;
  assert.deepStrictEqual([clip(6), clip(18), clip(25)], [1, 1, 0]);
});

test('сцена, чья анимация — повтор чужой: реплики не пропадают, их сценарий отдан клипу той анимации', () => {
  const say = (t) => Array.from({ length: 6 }, (_, i) => line(`${t} номер ${i}.`)).flat();
  const run = (list) => list.flatMap((n) => [show(1, n), wait(5)]);
  const src = (id, name, list) => ({ id, name, list, where: 'Дом', map: 1, ev: 1 });
  const all = ['a1', 'a2', 'a3', 'b1'];
  const { clips } = analyze([
    src('ce1', 'полная', [...run(all), erase(1), ...say('Первая')]),
    src('ce2', 'повтор', [...run(all.slice(0, 3)), erase(1), ...say('Вторая')]),
  ], [], (n) => (names.includes(n) ? 'cg' : null), () => false, names, []);
  assert.deepStrictEqual(clips.map((k) => k.id), ['ce1'], 'альбом анимации один');
  assert.ok(clips[0].script, 'у него своя сцена');
  const [twin] = clips[0].twins;
  assert.strictEqual(twin.id, 'ce2');
  assert.strictEqual(twin.script.filter((x) => x.k === 'say').length, 6);
});

test('петля закрыла кадр сцены целиком: снимок с ней встаёт рядом с кадром, а не вместо него; деталь поверх — вместо', () => {
  const page = [c(112), ...ring([2, 3], 6), ...end];
  const shots = (partial) => {
    const list = [show(1, 'cg'), show(2, 'a1', 0), show(3, 'a2', 0), sw(7, true), ...line('раз'), sw(7, false), op(2, 0), op(3, 0), show(1, 'last'), ...line('два'), c(0)];
    const { groups } = analyze([{ id: 'm1e1p0', name: 'Сцена', where: '', list }], [null, { id: 1, trigger: 2, switchId: 7, list: page }],
      (n) => (/^(cg|last)$/.test(n) || !partial ? 'cg' : 'layer'), (n) => partial && /^a/.test(n), names, [], () => false, null,
      { pars: { ce: [{ id: 1, sw: 7, list: page }], maps: new Map(), battle: null } });
    const [g] = groups;
    assert.strictEqual(g.finished[0].name, 'cg');
    return (g.shots || []).map(([at, items, plain]) => [at, items.map((x) => (x.layers || [x]).map((l) => l.name).join('+')), plain]);
  };
  assert.deepStrictEqual(shots(false), [[0, ['a1'], true]]);
  assert.deepStrictEqual(shots(true), [[0, ['cg+a1'], false]]);
});

test('режим наложения (231 и 232): до слоя доходят 1, 2 и 3, остальное — обычная картинка', () => {
  const put = (n, name, b) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, b]);
  const shift = (n, b) => c(232, [n, 0, 0, 0, 0, 0, 100, 100, 255, b, 1, false]);
  const last = (list) => runList([show(1, 'cg'), ...list, ...line('раз')], [], ctx()).frames.at(-1).pics.at(-1);
  assert.deepStrictEqual([1, 2, 3, 0, 30, 60].map((b) => last([put(2, 'fog', b)]).b), [1, 2, 3, undefined, undefined, undefined]);
  assert.deepStrictEqual([2, 0, 60].map((b) => last([put(2, 'fog', 1), shift(2, b)]).b), [2, undefined, undefined], 'движение ставит свой режим');
  assert.strictEqual('b' in last([put(2, 'fog', 0)]), false, 'у обычной картинки поля нет: ключи склеек прежние');
});

test('картинка с режимом наложения — слой: не основа и нижнее не закрывает; одна на экране — кадр, как раньше', () => {
  const info = () => ({ kind: 'cg', uses: 1, partial: false, flat: false });
  const p = (n, name, b) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...(b ? { b } : {}) });
  const of = (...pics) => composeFrames([{ pics, wait: 0 }], info).map((x) => (x.layers ? x.layers.map((l) => [l.name, l.b]) : x.name));
  assert.deepStrictEqual(of(p(1, 'cg'), p(2, 'fog', 2)), [[['cg', undefined], ['fog', 2]]]);
  assert.deepStrictEqual(of(p(1, 'fog', 1), p(2, 'cg')), ['cg'], 'под сплошной CG её не видно');
  assert.deepStrictEqual(of(p(1, 'cg'), p(2, 'a1')), ['a1'], 'сплошная CG без режима закрывает нижнюю');
  assert.deepStrictEqual(of(p(1, 'fog', 3)), ['fog']);
  // Сцена-панель помнит и вид без режима: по нему прежняя оценка распознавания находится, и сцена не пропадает до новой
  const [panel] = composeFrames([{ pics: [p(1, 'a1'), p(2, 'a2', 2)], wait: 0 }], () => ({ kind: 'layer', uses: 1, partial: true, flat: false }), true);
  assert.deepStrictEqual([panel.layers.map((l) => l.b), panel.was.map((ls) => ls.map((l) => l.b))], [[undefined, 2], [[undefined, undefined]]]);
});

// Полная сборка галереи выдуманной игры: картинки, события карты (списки команд) и общие события.
async function build(t, pics, events, common = []) {
  const { GalleryService } = require('./gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-parallel-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const dir = path.join(root, 'G');
  for (const d of ['img/pictures', 'data', 'js']) await fsp.mkdir(path.join(dir, d), { recursive: true });
  let uniq = 0;
  const png = (w = 816, h = 624) => { const b = Buffer.alloc(200000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.writeUInt32BE(++uniq, 100); return b; };
  for (const n of pics) await fsp.writeFile(path.join(dir, 'img', 'pictures', `${n}.png`), /^part/.test(n) ? png(300, 200) : png());
  await fsp.writeFile(path.join(dir, 'js', 'plugins.js'), 'var $plugins = [];\n');
  await fsp.writeFile(path.join(dir, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Дом' }]));
  await fsp.writeFile(path.join(dir, 'data', 'Map001.json'), JSON.stringify({ events: [null, ...events.map((list, k) => ({ id: k + 1, name: `Ночь ${k + 1}`, pages: [{ list }] }))] }));
  await fsp.writeFile(path.join(dir, 'data', 'CommonEvents.json'), JSON.stringify([null, ...common]));
  const svc = new GalleryService();
  const media = path.join(root, '_media');
  svc.setDependencies({ gamesDir: root, mediaDir: media });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  return { index, media };
}

test('сборка: общее событие «параллельно», что только зажигает картинки сцены, даёт сцене анимацию и альбом «#par»', async (t) => {
  const list = [show(9, 'day'), ...line('Раз.'), erase(9), show(1, 'night_1', 0), show(2, 'night_2', 0), show(3, 'night_3', 0), sw(7, true),
    ...line('Два.'), ...line('Три.'), ...line('Четыре.'), sw(7, false), erase(1), erase(2), erase(3), c(0)];
  const { index } = await build(t, ['night_1', 'night_2', 'night_3', 'day'], [list], [{ id: 1, name: 'loop', trigger: 2, switchId: 7, list: [...loop, c(0)] }]);
  const par = index.albums.find((a) => a.key.endsWith('#par'));
  assert.ok(par, JSON.stringify(index.albums.map((a) => a.key)));
  assert.deepStrictEqual(par.files.map((f) => path.basename(f)), ['night_1.png', 'night_2.png', 'night_3.png']);
});

test('сборка: сцена, у которой есть только та же анимация, что у другой, — её реплики при альбоме этой анимации', async (t) => {
  const film = [1, 2, 3, 1, 2, 3].flatMap((n) => [show(1, `night_${n}`), wait(6)]);
  // У первой сцены есть и свои картинки — её альбом события; у второй — одна анимация, повтор первой
  const scene = (who, stills = []) => [...stills.flatMap((n) => [show(1, n), ...line(`${who} начало.`)]), ...film, ...Array.from({ length: 12 }, (_, k) => line(`${who} реплика ${k}.`)).flat(), erase(1), c(0)];
  const { index, media } = await build(t, ['night_1', 'night_2', 'night_3', 'day', 'dawn'], [scene('Первая', ['day', 'dawn']), scene('Вторая')]);
  const dir = path.join(media, 'G', index.scripts);
  const said = (await Promise.all((await fsp.readdir(dir)).map((f) => fsp.readFile(path.join(dir, f), 'utf8')))).join('\n');
  for (const w of ['Первая', 'Вторая']) assert.ok(said.includes(w), `${w}: ${JSON.stringify(index.albums.map((a) => [a.key, a.files.length, !!a.script]))}`);
});

test('сборка: единственный кадр сцены ушёл в большой альбом с той же основой — её реплики при альбоме её анимации', async (t) => {
  const talk = (who) => Array.from({ length: 12 }, (_, k) => line(`${who} реплика ${k}.`)).flat();
  const film = [1, 2, 3, 1, 2, 3].flatMap((n) => [show(1, `night_${n}`), wait(6)]);
  const big = [show(1, 'day'), show(2, 'part_1'), ...talk('Первая'), show(2, 'part_2'), ...line('Ещё.'), erase(2), erase(1), c(0)];
  const small = [...film, erase(1), show(1, 'day'), show(2, 'part_3'), ...talk('Вторая'), erase(2), erase(1), c(0)];
  const { index, media } = await build(t, ['night_1', 'night_2', 'night_3', 'day', 'part_1', 'part_2', 'part_3'], [big, small]);
  const dir = path.join(media, 'G', index.scripts);
  const said = (await Promise.all((await fsp.readdir(dir)).map((f) => fsp.readFile(path.join(dir, f), 'utf8')))).join('\n');
  const albums = JSON.stringify(index.albums.map((a) => [a.key, a.kind, a.files.length, !!a.script]));
  assert.ok(!index.albums.some((a) => a.key.startsWith('events/') && a.key.endsWith('Ночь 2')), `пример верен — своего альбома у второй нет: ${albums}`);
  for (const w of ['Первая', 'Вторая']) assert.ok(said.includes(w), `${w}: ${albums}`);
});
