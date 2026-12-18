import test from 'node:test';
import assert from 'node:assert/strict';
import { routeOf, stopOrder, picksTo, shapeOf, isReal, isQuiet, playable, pickOf, allSteps, endsAfter, firstPicOf, isLocked, seedPicks, openAtLock, cutAtShut } from '../../src/sceneRoute.js';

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
  // Продолжение после join — не в главной ветке: как было
  assert.deepEqual(openAtLock(steps, at('D')), picksTo(steps, at('D')));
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
