import test from 'node:test';
import assert from 'node:assert/strict';
import { routeOf, stopOrder, picksTo, shapeOf, isReal, isQuiet, playable, pickOf, allSteps, endsAfter, firstPicOf, isLocked, seedPicks, openAtLock, cutAtShut, partAt, partsFor, partsIn, putPart, PART_STOP, keyOf, everyTime } from '../../src/sceneRoute.js';

const say = (text) => ({ k: 'say', who: '', text });
const pic = (i) => ({ k: 'pic', i });
const texts = (steps) => steps.filter((s) => s.k === 'say').map((s) => s.text);

// Сцена как «Haruki 2»: реплика, выбор из двух (главный — 0), продолжение. В ветке 1 — свой выбор с пустым «Нет»
const scene = () => {
  const inner = { k: 'choice', o: ['Ещё', 'Нет'], i: 0, c: 'm1:40', b: [null, []] };
  return [
    pic(0), say('A'),
    { k: 'choice', o: ['Only Cake ?', 'Cake + Tea ?'], i: 0, c: 'm1:10', b: [null, [pic(2), say('P1'), inner, say('P2'), { k: 'join', c: 'm1:40' }, say('P3')]] },
    pic(1), say('C1'), say('C2'),
    { k: 'join', c: 'm1:10' },
    say('D'),
  ];
};

test('routeOf: без выборов человека — главный путь, как старый сценарий, без меток join', () => {
  const steps = scene();
  const route = routeOf(steps, new Map());
  assert.deepEqual(texts(route), ['A', 'C1', 'C2', 'D']);
  assert.equal(route.some((s) => s.k === 'join'), false);
  // Те же объекты шагов: плеер находит в маршруте шаг из ответа сервера
  assert.equal(route[0], steps[0]);
});

test('routeOf: другой вариант — его шаги, потом продолжение после join; главный вариант пропущен', () => {
  const steps = scene();
  assert.deepEqual(texts(routeOf(steps, new Map([['m1:10', 1]]))), ['A', 'P1', 'P2', 'P3', 'D']);
  // Вложенный выбор: пустой вариант «Нет» сразу ведёт к продолжению ветки
  assert.deepEqual(texts(routeOf(steps, new Map([['m1:10', 1], ['m1:40', 1]]))), ['A', 'P1', 'P3', 'D']);
  // Выбор недоступного варианта не ломает маршрут: идёт главный
  assert.deepEqual(texts(routeOf(steps, new Map([['m1:10', 7]]))), ['A', 'C1', 'C2', 'D']);
});

test('routeOf: join без своего choice пропускается; choice без join — продолжения у другого варианта нет', () => {
  const stray = [say('A'), { k: 'join', c: 'x:1' }, say('B')];
  assert.deepEqual(routeOf(stray, new Map()).map((s) => s.k), ['say', 'say']);
  const cut = [say('A'), { k: 'choice', o: ['a', 'b'], i: 0, c: 'm2:5', b: [null, [say('B1')]] }, say('M1'), say('M2')];
  assert.deepEqual(texts(routeOf(cut, new Map())), ['A', 'M1', 'M2']);
  assert.deepEqual(texts(routeOf(cut, new Map([['m2:5', 1]]))), ['A', 'B1']);
});

test('stopOrder: сначала верхний список (прежние номера), потом ветки — выборы, варианты, вглубь', () => {
  const steps = scene();
  const order = stopOrder(steps).map(({ step }) => (step.k === 'say' ? step.text : step.c));
  assert.deepEqual(order, ['A', 'm1:10', 'C1', 'C2', 'D', 'P1', 'm1:40', 'P2', 'P3']);
  // Старый сценарий: номера — просто остановки по порядку
  const old = [pic(0), say('A'), { k: 'choice', o: ['a', 'b'], i: 0 }, say('B')];
  assert.deepEqual(stopOrder(old).map(({ step }) => step.k), ['say', 'choice', 'say']);
});

test('picksTo: номер остановки в ветке — варианты, что к ней ведут, и место на маршруте', () => {
  const steps = scene();
  // Главная реплика: выбирать ничего не нужно
  assert.deepEqual(picksTo(steps, 3), { picks: new Map(), stop: 3 });
  // P2 (номер 7) — в ветке 1: маршрут A, выбор, P1, вложенный выбор, P2
  const p2 = picksTo(steps, 7);
  assert.deepEqual([...p2.picks], [['m1:10', 1]]);
  assert.equal(p2.stop, 4);
  // Номер больше остановок — последняя по порядку (P3)
  const last = picksTo(steps, 99);
  assert.deepEqual([...last.picks], [['m1:10', 1]]);
  assert.equal(last.stop, 5);
});

test('picksTo: кадр — первая остановка, на которой он виден; сначала верхний список, потом ветки; нет кадра — с начала', () => {
  const steps = scene();
  const files = ['a.png', 'b.png', 'c.png'];
  assert.deepEqual(picksTo(steps, 'b.png', files), { picks: new Map(), stop: 2 });
  const branch = picksTo(steps, 'c.png', files);
  assert.deepEqual([...branch.picks], [['m1:10', 1]]);
  assert.equal(branch.stop, 2);
  assert.deepEqual(picksTo(steps, 'none.png', files), { picks: new Map(), stop: 0 });
});

test('shapeOf: другой язык — тот же скелет; другая ветка — другой', () => {
  const a = scene();
  const b = scene();
  b[1].text = 'А';
  b[2].o = ['Только', 'Ещё'];
  b[2].b[1][1].text = 'П1';
  assert.equal(shapeOf(a), shapeOf(b));
  b[2].b[1].push(say('extra'));
  assert.notEqual(shapeOf(a), shapeOf(b));
  // Старый сценарий: только виды шагов, как раньше
  assert.equal(shapeOf([say('a'), pic(1)]), JSON.stringify(['say', 'pic']));
});

// До шага gone те же места писались иначе: под остановленной анимацией — «картинки нет» (pic −1), под убранной картинкой — ничего.
// Скелет прежний — место, где сцену закрыли до обновления (viewResume), остаётся
test('shapeOf: шаг gone не сдвигает скелет старого сценария, и в ветках тоже', () => {
  const gone = { k: 'gone' };
  const anim = { k: 'anim', f: [1, 2], d: [3, 3], loop: true };
  const ask = (branch) => ({ k: 'choice', o: ['a', 'b'], i: 0, c: 'q', b: [null, branch] });
  const join = { k: 'join', c: 'q' };
  // Убрали и вернули ту же картинку (again); убрали, потом другая
  assert.equal(shapeOf([pic(1), say('a'), gone, say('b'), { ...pic(1), again: true }, say('c'), gone, say('d'), pic(2)]), shapeOf([pic(1), say('a'), say('b'), say('c'), say('d'), pic(2)]));
  assert.equal(shapeOf([pic(1), anim, say('a'), gone, say('b'), pic(1), say('c')]), shapeOf([pic(1), anim, say('a'), pic(-1), say('b'), pic(1), say('c')]));
  // Та же картинка без again стояла шагом и раньше
  assert.equal(shapeOf([pic(1), gone, say('b'), pic(1), say('c')]), shapeOf([pic(1), say('b'), pic(1), say('c')]));
  // Ветка начинается с экрана до выбора, а не с того, чем кончилась соседняя
  assert.equal(shapeOf([pic(1), ask([gone, say('x')]), anim, say('m'), join, gone, say('t')]), shapeOf([pic(1), ask([say('x')]), anim, say('m'), join, pic(-1), say('t')]));
  assert.equal(shapeOf([pic(1), anim, ask([pic(2), gone, say('x')]), say('m'), join, gone, say('t')]), shapeOf([pic(1), anim, ask([pic(2), say('x')]), say('m'), join, pic(-1), say('t')]));
});

test('isReal и playable: копии и длинные ветки не играются; выбор с одним играбельным вариантом — старый', () => {
  const s = { k: 'choice', o: ['a', 'b', 'c', 'd'], i: 0, c: 'x:1', b: [null, [], 'copy', 'big'] };
  assert.equal(isReal(s), true);
  assert.deepEqual([0, 1, 2, 3, 4].map((k) => playable(s, k)), [true, true, false, false, false]);
  assert.equal(isReal({ ...s, b: [null, 'copy', 'big', 'copy'] }), false);
  assert.equal(isReal({ k: 'choice', o: ['a', 'b'], i: 0 }), false);
  assert.equal(pickOf(s, new Map([['x:1', 2]])), 0);
  assert.equal(pickOf(s, new Map([['x:1', 1]])), 1);
});

test('allSteps, endsAfter и firstPicOf: ветки видны; пустой вариант в конце — конец сцены; первая картинка варианта', () => {
  const steps = scene();
  assert.equal(allSteps(steps).filter((s) => s.k === 'say').length, 7);
  const top = steps[2];
  assert.equal(firstPicOf(steps, new Map(), top, 1), 2);
  assert.equal(firstPicOf(steps, new Map(), top, 0), 1);
  assert.equal(endsAfter(steps, new Map(), top, 1), false);
  const tail = [say('A'), { k: 'choice', o: ['a', 'b'], i: 0, c: 'e:1', b: [null, []] }, say('M'), { k: 'join', c: 'e:1' }];
  assert.equal(endsAfter(tail, new Map(), tail[1], 1), true);
  assert.equal(endsAfter(tail, new Map(), tail[1], 0), false);
});

test('«Без спойлеров»: isLocked — по lk, открытый в этом показе не закрывается; seedPicks — первый открытый, если главный закрыт', () => {
  const steps = scene();
  const top = steps[2];
  assert.equal(isLocked(top, 1, new Set()), false);
  steps[2] = { ...top, lk: [0] };
  assert.equal(isLocked(steps[2], 0, new Set()), true);
  assert.equal(isLocked(steps[2], 0, new Set([0])), false);
  // Главный (0) закрыт — по умолчанию вариант 1; маршрут идёт его веткой, а не закрытой главной
  const seeded = seedPicks(steps, new Map());
  assert.equal(seeded.get('m1:10'), 1);
  assert.deepEqual(texts(routeOf(steps, seeded)).slice(0, 2), ['A', 'P1']);
  // Выбранное человеком не трогаем; закрыты все — остаётся главный
  assert.equal(seedPicks(steps, new Map([['m1:10', 0]])).get('m1:10'), 0);
  steps[2] = { ...top, lk: [0, 1] };
  assert.equal(seedPicks(steps, new Map()).has('m1:10'), false);
  // Закрыто всё — маршрут кончается на выборе; открыли вариант — идёт дальше
  const full = routeOf(steps, new Map());
  const cut = cutAtShut(full, new Map());
  assert.equal(cut[cut.length - 1], steps[2]);
  assert.ok(cut.length < full.length);
  assert.equal(cutAtShut(full, new Map([['m1:10', new Set([1])]])), full);
  assert.equal(cutAtShut(routeOf(scene(), new Map()), new Map()).length, routeOf(scene(), new Map()).length);
});

test('«Без спойлеров»: openAtLock — находка в закрытой ветке открывается на самом выборе; в открытой — как была', () => {
  const steps = scene();
  const at = (text) => stopOrder(steps).findIndex((x) => x.step.text === text);
  const deep = picksTo(steps, at('P2'));
  assert.deepEqual([...deep.picks], [['m1:10', 1]]);
  assert.deepEqual(openAtLock(steps, at('P2')), deep);
  assert.equal(openAtLock(steps, undefined), null);
  steps[2] = { ...steps[2], lk: [1] };
  const shut = openAtLock(steps, at('P2'));
  assert.equal(shut.picks.size, 0);
  assert.equal(shut.stop, 1);  // «A» — 0, сам выбор — 1
  assert.deepEqual(openAtLock(steps, 0), picksTo(steps, 0));
  // Закрыт главный вариант, находка в нём (между выбором и join): тоже на самом выборе, а не на строке чужой ветки
  steps[2] = { ...steps[2], lk: [0] };
  assert.deepEqual(openAtLock(steps, at('C1')), { picks: new Map(), stop: 1 });
  assert.deepEqual(openAtLock(steps, at('C2')), { picks: new Map(), stop: 1 });
  // Продолжение после join — не в главной ветке: на самой реплике, а маршрут к ней — по открытому варианту, он длиннее главного
  assert.deepEqual(openAtLock(steps, at('D')), { picks: new Map(), stop: 6 });
  assert.equal(routeOf(steps, seedPicks(steps, new Map())).filter((x) => x.k !== 'pic')[6].text, 'D');
  // Находка по картинке: кадр 1 лежит в главной ветке
  assert.deepEqual(openAtLock(steps, 'b.png', ['a.png', 'b.png', 'c.png']), { picks: new Map(), stop: 1 });
  // Вложенный закрытый выбор: внешний открыт — путь до него остаётся
  steps[2] = { ...steps[2], lk: [] };
  steps[2].b[1][2] = { ...steps[2].b[1][2], lk: [0] };
  const inner = openAtLock(steps, at('P2'));
  assert.deepEqual([...inner.picks], [['m1:10', 1]]);
  // Главный вариант вложенного выбора закрыт, находка в нём (P2 лежит после join вложенного — не в нём; Ещё — пусто)
  assert.deepEqual(openAtLock(steps, at('P2')), inner);
});

test('isQuiet: меню с пустыми другими вариантами (e) плеер проходит молча; список без e и выбор с ветками — нет', () => {
  assert.equal(isQuiet({ k: 'choice', o: ['Смотреть?', 'Нет'], i: 0, e: 1 }), true);
  assert.equal(isQuiet({ k: 'choice', o: ['Go to the bath first', 'Go straight to bed'], i: 0 }), false);
  assert.equal(isQuiet({ k: 'choice', o: ['A', 'B'], i: 0, c: 'm1:1', b: [null, [say('b')]], e: 1 }), false);
  assert.equal(isQuiet(say('e')), false);
  // Номера остановок те же: молчаливый выбор — тоже остановка (номера сервера не сдвигаются)
  assert.equal(stopOrder([say('A'), { k: 'choice', o: ['Y', 'N'], i: 0, e: 1 }, say('B')]).length, 3);
});

// Длинные ветки: у выбора far — номера файлов, шаги плеер ставит на место сам (putPart). Ветка 2 — обычная, 1 и 3 — длинные
const farScene = () => ({
  files: ['a.png', 'b.png', 'c.png', 'd.png'], parts: [[2], [3]],
  steps: [
    pic(0), say('A'),
    { k: 'choice', o: ['main', 'long', 'near', 'gone'], i: 0, c: 'm1:10', b: [null, 'big', [say('N1')], 'big'], far: { 1: 1 } },
    pic(1), say('C1'), { k: 'join', c: 'm1:10' }, say('D'),
    { k: 'choice', o: ['yes', 'no'], i: 0, c: 'm1:30', b: [null, 'big'], far: { 1: 2 } }, { k: 'join', c: 'm1:30' }, say('E'),
  ],
});
const farBranch = () => [pic(2), say('L1'), { k: 'choice', o: ['x', 'y'], i: 0, c: 'm1:20', b: [null, [say('L3')]] }, say('L2'), { k: 'join', c: 'm1:20' }];

test('длинная ветка: играется и без загруженных шагов, но маршрут на ней стоит; загрузили — ветка, потом продолжение', () => {
  const { steps } = farScene();
  const ch = steps[2];
  assert.deepEqual([0, 1, 2, 3].map((k) => playable(ch, k)), [true, true, true, false]);
  assert.deepEqual([0, 1, 2, 3].map((k) => partAt(ch, k)), [0, 1, 0, 0]);
  assert.equal(isReal(steps[7]), true, 'выбор, где кроме главного одни длинные ветки, — с кнопками');
  const picks = new Map([['m1:10', 1]]);
  assert.deepEqual(routeOf(steps, picks).map((s) => s.k), ['pic', 'say', 'choice'], 'что дальше выбора, ещё не знаем');
  assert.equal(endsAfter(steps, new Map(), ch, 1), false, 'и конец сцены не обещаем');
  putPart(steps, 1, farBranch());
  assert.equal(partAt(ch, 1), 0);
  assert.deepEqual(texts(routeOf(steps, picks)), ['A', 'L1', 'L2', 'D', 'E']);
  assert.equal(ch.b[3], 'big');
  assert.deepEqual([partsIn(steps), partsIn(farScene().steps)], [[1], []]);
});

test('длинная ветка внутри обычной: пока её нет, маршрут не перескакивает к продолжению внешнего выбора', () => {
  const inner = { k: 'choice', o: ['x', 'y'], i: 0, c: 'in', b: [null, 'big'], far: { 1: 1 } };
  const steps = [say('A'), { k: 'choice', o: ['a', 'b'], i: 0, c: 'out', b: [null, [say('B1'), inner, { k: 'join', c: 'in' }, say('B2')]] }, { k: 'join', c: 'out' }, say('Z')];
  const picks = new Map([['out', 1], ['in', 1]]);
  assert.deepEqual(routeOf(steps, picks).at(-1), inner);
  putPart(steps, 1, [say('F')]);
  assert.deepEqual(texts(routeOf(steps, picks)), ['A', 'B1', 'F', 'B2', 'Z']);
});

test('номера остановок у длинной ветки свои: от загрузки остальные не сдвигаются; место в ветке называет, что загрузить', () => {
  const data = farScene();
  const before = stopOrder(data.steps).map((x) => [x.no, x.step.text || x.step.c]);
  assert.deepEqual(before, [[0, 'A'], [1, 'm1:10'], [2, 'C1'], [3, 'D'], [4, 'm1:30'], [5, 'E'], [6, 'N1']]);
  const at = PART_STOP + 2;
  // Ещё не загружена: называем её файл, а встать можно только на выбор
  assert.deepEqual(partsFor(data, { at }), [1]);
  assert.deepEqual(picksTo(data.steps, at), { picks: new Map(), stop: 1 });
  assert.deepEqual(partsFor(data, { at: 'c.png' }), [1]);
  assert.deepEqual(partsFor(data, { at: 'a.png' }), []);
  assert.deepEqual(partsFor(data, { at: 3, picks: new Map([['m1:10', 1], ['m1:30', 1]]) }), [1, 2], 'место, где сцену закрыли, — с её вариантами');
  assert.deepEqual(partsFor(data, { at: 9 * PART_STOP }), [], 'такого файла у сборки нет');
  assert.deepEqual(partsFor({ steps: [say('A')] }, { at: PART_STOP }), [], 'старая сборка');
  putPart(data.steps, 1, farBranch());
  assert.deepEqual(stopOrder(data.steps).filter((x) => !x.p).map((x) => [x.no, x.step.text || x.step.c]), before);
  assert.deepEqual(stopOrder(data.steps).filter((x) => x.p).map((x) => [x.no - PART_STOP, x.step.text || x.step.c]), [[0, 'L1'], [1, 'm1:20'], [2, 'L2'], [3, 'L3']]);
  assert.deepEqual(partsFor(data, { at }), []);
  assert.deepEqual(picksTo(data.steps, at), { picks: new Map([['m1:10', 1]]), stop: 4 });
  assert.deepEqual(picksTo(data.steps, 'c.png', data.files), { picks: new Map([['m1:10', 1]]), stop: 2 });
  assert.equal(picksTo(data.steps, 99).stop, 2, 'номер больше остановок — последняя самой сцены');
});

test('shapeOf: длинные ветки в отпечатке места — как выброшенные прежней сборкой, загружены они или нет; deep их видит', () => {
  const { steps } = farScene();
  // Та же сцена у сборки, которая длинные ветки выбрасывала: второй выбор — простой, без join
  const old = [pic(0), say('A'), { k: 'choice', o: ['main', 'long', 'near', 'gone'], i: 0, c: 'm1:10', b: [null, 'big', [say('N1')], 'big'] }, pic(1), say('C1'), { k: 'join', c: 'm1:10' }, say('D'),
    { k: 'choice', o: ['yes', 'no'], i: 0 }, say('E')];
  assert.equal(shapeOf(steps), shapeOf(old), 'место, где сцену закрыли до пересборки, не пропало');
  const deep = shapeOf(steps, true);
  putPart(steps, 1, farBranch());
  assert.equal(shapeOf(steps), shapeOf(old));
  assert.notEqual(shapeOf(steps, true), deep);
});

test('shapeOf: вариант с far 0 (прежняя сборка его выбрасывала, а он пустой или копия другой сцены) — отпечаток места прежний', () => {
  const scene = (b, far) => [say('A'), { k: 'choice', o: ['m', 'x', 'y', 'n'], i: 0, c: 'm1:1', b, ...(far ? { far } : {}) }, say('C'), { k: 'join', c: 'm1:1' }];
  const steps = scene([null, 'copy', [], [say('N')]], { 1: 0, 2: 0 });
  assert.equal(shapeOf(steps), shapeOf(scene([null, 'big', 'big', [say('N')]])));
  assert.deepEqual([1, 2].map((k) => [partAt(steps[1], k), playable(steps[1], k)]), [[0, false], [0, true]], 'загружать нечего');
});

test('«Без спойлеров» с длинной веткой: главный закрыт — по умолчанию идёт первая открытая, и маршрут ждёт её на выборе', () => {
  const { steps } = farScene();
  steps[2].lk = [0];
  const picks = seedPicks(steps, new Map());
  assert.deepEqual([...picks], [['m1:10', 1]]);
  assert.equal(routeOf(steps, picks).at(-1), steps[2]);
});

// Одно и то же меню («куда идти») в ветке и снова после неё: c один. next — номер следующей реплики в тексте, чтобы ветки не путались
const lift = () => {
  const menu = (b) => ({ k: 'choice', o: ['Этаж 1', 'Этаж 7', 'Этаж 8'], i: 0, c: 'm1:41#1', b: [null, ...b] });
  const join = { k: 'join', c: 'm1:41#1' };
  return [
    say('A'), menu([[say('7a'), menu([[say('77')], []]), say('71'), join, say('7b')], [say('8a')]]), say('1a'), join,
    say('B'), menu([[say('B7')], [say('B8')]]), say('B1'), join, say('Z'),
  ];
};
// Как играет плеер (SceneView, choose): на каждом выборе с кнопками — ответ из answers, потом шаги дальше по новому маршруту
const walk = (steps, answers, picks = new Map()) => {
  const out = [];
  let route = routeOf(steps, picks);
  for (let at = 0; at < route.length; at++) {
    const s = route[at];
    if (s.k === 'say') out.push(s.text);
    if (!isReal(s) || !answers.length) continue;
    picks.set(keyOf(route, s), answers.shift());
    route = routeOf(steps, picks);
    assert.equal(route[at], s, 'до выбора маршрут тот же');
  }
  return out;
};

test('одно меню два и три раза по дороге: у каждого раза свой вариант, следующая реплика — из его ветки', () => {
  assert.deepEqual(walk(lift(), [2, 1]), ['A', '8a', 'B', 'B7', 'Z']);
  assert.deepEqual(walk(lift(), [2, 0]), ['A', '8a', 'B', 'B1', 'Z']);
  assert.deepEqual(walk(lift(), [0, 2]), ['A', '1a', 'B', 'B8', 'Z']);
  // В ветке — второй раз, после неё — третий; пустой вариант — сразу продолжение
  assert.deepEqual(walk(lift(), [1, 1, 2]), ['A', '7a', '77', '7b', 'B', 'B8', 'Z']);
  assert.deepEqual(walk(lift(), [1, 2, 0]), ['A', '7a', '7b', 'B', 'B1', 'Z']);
  // Первый раз — просто номер меню, как в местах, что запомнены раньше
  const picks = new Map();
  walk(lift(), [1, 2, 1], picks);
  assert.deepEqual([...picks], [['m1:41#1', 1], ['m1:41#1@2', 2], ['m1:41#1@3', 1]]);
});

test('сохранённое место: прежнее (одно c) — первый раз, новое — у каждого раза своё; длинные ветки называем все нужные', () => {
  assert.deepEqual(texts(routeOf(lift(), new Map([['m1:41#1', 2]]))), ['A', '8a', 'B', 'B1', 'Z']);
  assert.deepEqual(texts(routeOf(lift(), new Map([['m1:41#1', 2], ['m1:41#1@2', 1]]))), ['A', '8a', 'B', 'B7', 'Z']);
  assert.deepEqual(texts(routeOf(scene(), new Map([['m1:10', 1], ['m1:40', 1]]))), ['A', 'P1', 'P3', 'D']);
  const steps = lift();
  Object.assign(steps[5], { b: [null, 'big', 'big'], far: { 1: 1, 2: 2 } });
  assert.deepEqual(partsFor({ steps }, { at: 0, picks: new Map([['m1:41#1', 0], ['m1:41#1@2', 2]]) }), [2]);
});

test('место из прежней записи: ответ меню шёл на все его разы — маршрут тот же, что был при записи', () => {
  assert.deepEqual(texts(routeOf(lift(), everyTime(lift(), new Map([['m1:41#1', 2]])))), ['A', '8a', 'B', 'B8', 'Z']);
  assert.deepEqual([...everyTime(lift(), new Map([['m1:41#1', 1], ['x', 3]]))], [['m1:41#1', 1], ['x', 3], ['m1:41#1@2', 1], ['m1:41#1@3', 1]]);
  assert.deepEqual([...everyTime(scene(), new Map([['m1:10', 1]]))], [['m1:10', 1]]);
});

test('одно меню два раза: поиск открывает нужную ветку, подпись «конец сцены» и первая картинка — по нему, а не по первому разу', () => {
  const steps = lift();
  const at = (text) => stopOrder(steps).findIndex((x) => x.step.text === text);
  assert.deepEqual(picksTo(steps, at('B8')), { picks: new Map([['m1:41#1@2', 2]]), stop: 5 });
  assert.deepEqual(picksTo(steps, at('77')), { picks: new Map([['m1:41#1', 1], ['m1:41#1@2', 1]]), stop: 4 });
  // Закрыт вариант второго раза — встаём на нём, а не на первом меню
  steps[5].lk = [2];
  assert.deepEqual(openAtLock(steps, at('B8')), { picks: new Map(), stop: 4 });
  const tail = [say('A'), { k: 'choice', o: ['a', 'b'], i: 0, c: 'q', b: [null, [pic(1), say('B')]] }, { k: 'join', c: 'q' }, { k: 'choice', o: ['a', 'b'], i: 0, c: 'q', b: [null, []] }, pic(2), say('M'), { k: 'join', c: 'q' }];
  assert.equal(endsAfter(tail, new Map(), tail[3], 1), true);
  assert.equal(firstPicOf(tail, new Map(), tail[3], 0), 2);
  assert.equal(firstPicOf(tail, new Map(), tail[1], 1), 1);
});

test('«Без спойлеров» у меню второй раз: закрытый главный по умолчанию не идёт; что открыли в первый раз, открыто и во второй', () => {
  const steps = lift();
  for (const s of allSteps(steps)) if (s.k === 'choice') s.lk = [0, 1, 2];
  // Всё закрыто: по умолчанию ничего не ставим, маршрут кончается на первом меню
  assert.equal(seedPicks(steps, new Map(), new Map()).size, 0);
  // Открыли «Этаж 8» — он и идёт дальше по дороге, а не закрытый главный
  const picks = seedPicks(steps, new Map([['m1:41#1', 2]]), new Map([['m1:41#1', new Set([2])]]));
  assert.deepEqual(texts(routeOf(steps, picks)), ['A', '8a', 'B', 'B8', 'Z']);
});

test('«Без спойлеров»: место находки — на маршруте, что сыграет плеер, где раньше по дороге закрыт главный вариант', () => {
  // Первое меню отвечено «Этаж 7» (остальное закрыто), и в его ветке — то же меню: у меню после веток это уже третий раз
  const steps = lift();
  const at = (text) => stopOrder(steps).findIndex((x) => x.step.text === text);
  steps[1].lk = [0];
  const lands = (text) => {
    const to = openAtLock(steps, at(text));
    return routeOf(steps, seedPicks(steps, to.picks)).filter((x) => x.k === 'say' || x.k === 'choice')[to.stop];
  };
  for (const text of ['B', 'B7', 'B8', 'B1', 'Z', '8a', '77']) assert.equal(lands(text).text, text);
  steps[5].lk = [2];
  assert.equal(lands('B8'), steps[5]);
  // Открытый вариант — длинная ветка, её ещё нет: дальше неё маршрута не знаем, встаём на этом меню
  Object.assign(steps[1], { b: [null, 'big', 'big'], far: { 1: 1, 2: 2 } });
  assert.equal(lands('Z'), steps[1]);
});

test('меню по кругу: ветка ведёт в него же — маршрут кончается, и с вариантом по умолчанию тоже', () => {
  const loop = { k: 'choice', o: ['Хватит', 'Ещё'], i: 0, c: 'm1:7', lk: [0], b: [null, null] };
  loop.b[1] = [say('Ещё'), loop, { k: 'join', c: 'm1:7' }];
  const steps = [say('A'), loop, say('Z'), { k: 'join', c: 'm1:7' }];
  assert.deepEqual(texts(routeOf(steps, new Map([['m1:7', 1], ['m1:7@2', 1]]))), ['A', 'Ещё', 'Ещё']);
  assert.ok(routeOf(steps, seedPicks(steps, new Map())).length < 5000);
});
