import test from 'node:test';
import assert from 'node:assert/strict';
import { akaShown, byAlbum, castGroups, costarsOf, factsShown, firstShown, guessAt, keyFrameOf, lockOf, mannerShown, matches, momentsWith, needMet, nextList, nextOf, numsOf, pickedOf, railOf, rowOf, genderKey, spoiled, switchOf, tlName, whereOf } from '../../src/peopleView.js';

test('замок: не начатая игра открыта, начатая и включённая руками — закрыта, без started — закрыта', () => {
  assert.equal(lockOf({ noSpoil: true, started: false, byHand: false }), false);
  assert.equal(lockOf({ noSpoil: true, started: false, byHand: true }), true);
  assert.equal(lockOf({ noSpoil: true, started: true, byHand: false }), true);
  assert.equal(lockOf({ noSpoil: true, byHand: false }), true);
  assert.equal(lockOf({ noSpoil: false, started: true, byHand: false }), false);
  // Замок этой игры, включённый руками, закрывает и при выключенном общем выборе: переключатель стоит «вкл» — значит, спрятано
  assert.equal(lockOf({ noSpoil: false, started: false, byHand: true }), true);
  assert.equal(lockOf({ noSpoil: false, started: true, byHand: true }), true);
});

test('переключатель: всегда про эту игру; «открыта только эта игра» (open) общий выбор не слушает', () => {
  assert.deepEqual(switchOf({ noSpoil: true, started: true, byHand: false }), { checked: true, game: true });
  assert.deepEqual(switchOf({ noSpoil: true, started: false, byHand: false }), { checked: false, game: true });
  assert.deepEqual(switchOf({ noSpoil: false, started: false, byHand: true }), { checked: true, game: true });
  assert.deepEqual(switchOf({ noSpoil: true, started: true, byHand: false, open: true }), { checked: false, game: true });
});

test('переключатель показывает то, что делает замок: «вкл» — спрятано, «выкл» — открыто, при любом сочетании', () => {
  for (const noSpoil of [false, true]) {
    for (const started of [false, true, undefined]) {
      for (const byHand of [false, true]) {
        const x = { noSpoil, started, byHand };
        assert.equal(switchOf(x).checked, lockOf(x), JSON.stringify(x));
      }
    }
  }
});

test('«Дальше по сюжету»: без замка всё, с замком — только увиденное, остальное считаем', () => {
  const list = [{ t: 'a', r: [0], s: 1 }, { t: 'b', r: [1] }, { t: 'c', r: [] }];
  assert.deepEqual(factsShown(list, false), { shown: list, hidden: 0 });
  assert.deepEqual(factsShown(list, true), { shown: [list[0]], hidden: 2 });
  assert.deepEqual(factsShown(undefined, true), { shown: [], hidden: 0 });
});

test('«она же»: под замком мысли, голос и увиденные формы', () => {
  const aka = [{ name: 'a', how: 'thought' }, { name: 'b', how: 'voice' }, { name: 'c', how: 'form' }, { name: 'd', how: 'form', s: 1 }, { name: 'e', how: 'owner' }];
  assert.deepEqual(akaShown(aka, false).map((x) => x.name), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(akaShown(aka, true).map((x) => x.name), ['a', 'b', 'd']);
});

test('поиск: имя, оригинал, роль и «она же», без регистра и знаков', () => {
  const p = { name: 'Kanon Mizuhara', src: '水原かのん', role: 'главная героиня', aka: [{ name: 'Мысли Канон' }] };
  assert.ok(matches(p, 'kanon-mizuhara'));
  assert.ok(matches(p, 'ГЕРОИНЯ'));
  assert.ok(matches(p, '水原'));
  assert.ok(matches(p, 'мысли'));
  assert.ok(!matches(p, 'lily'));
  assert.ok(matches(p, '  '));
});

const P = [
  { id: 'a', name: 'Ivena', group: 'main', lead: 1, gender: 'f', met: true, scenes: 9 },
  { id: 'b', name: 'Bertram', group: 'main', gender: 'm', met: true, scenes: 5 },
  { id: 'c', name: 'Lise', group: 'scenes', met: true, scenes: 2 },
  { id: 'd', name: 'Sentry', group: 'scenes', nameless: true, met: true, scenes: 1 },
  { id: 'e', name: 'Tom', group: 'minor', met: false, scenes: 0 },
  { id: 'f', name: 'Ann', met: true, scenes: 0 },
];

test('полоса лиц: группы по порядку, безымянные одной записью, не встретивших — числом', () => {
  const open = railOf(P, { lock: false });
  assert.deepEqual(open.groups.map((g) => [g.key, g.list.map((p) => p.id)]), [['main', ['a', 'b']], ['scenes', ['c']], ['minor', ['e', 'f']]]);
  assert.deepEqual(open.roles.map((p) => p.id), ['d']);
  assert.equal(open.unmet.length, 0);
  const shut = railOf(P, { lock: true });
  assert.deepEqual(shut.groups.map((g) => g.key), ['main', 'scenes', 'minor']);
  assert.deepEqual(shut.groups[2].list.map((p) => p.id), ['f']);
  assert.deepEqual(shut.unmet.map((p) => p.id), ['e']);
});

test('полоса лиц: поиск — один плоский список по всем, и выбранный остаётся, пока он на виду', () => {
  const r = railOf(P, { lock: true, query: 'e' });
  assert.equal(r.query, true);
  assert.deepEqual(r.found.map((p) => p.id), ['a', 'b', 'c', 'd']);
  assert.equal(pickedOf(r, 'c').id, 'c');
  assert.equal(pickedOf(r, 'e').id, 'a');
  assert.equal(pickedOf(railOf(P, { lock: false }), 'zzz').id, 'a');
  assert.equal(pickedOf(railOf([], { lock: false }), 'a'), null);
});

const S = (i, f, album = `A${i}`) => ({ k: `${album}\n${i}`, c: `c${i}.png`, f });
const MANY = Array.from({ length: 30 }, (_, i) => S(i, true));

test('ряд во вкладке — одна строка: cols кадров и «ещё N» (все влезли — плитка без числа); под замком только найденные', () => {
  assert.deepEqual(rowOf(MANY, { total: 30, lock: false, cols: 4 }), { shots: MANY.slice(0, 4), rest: 26 });
  assert.deepEqual(rowOf(MANY.slice(0, 3), { total: 3, lock: false, cols: 4 }), { shots: MANY.slice(0, 3), rest: 0 });
  const list = [S(0, false), S(1, true), S(2, false), S(3, true), ...Array.from({ length: 6 }, (_, i) => S(i + 4, false))];
  const shut = rowOf(list, { total: 10, lock: true, cols: 4 });
  assert.deepEqual(shut.shots.map((s) => s.c), ['c1.png', 'c3.png']);
  assert.equal(shut.rest, 8);
  const none = rowOf(list.filter((s) => !s.f), { total: 8, lock: true, cols: 2 });
  assert.deepEqual(none, { shots: [], rest: 8 });
  // Без замка закрытые тоже кадрами: найденность здесь не важна
  assert.deepEqual(rowOf(list, { total: 10, lock: false, cols: 2 }).shots.map((s) => s.c), ['c0.png', 'c1.png']);
  // «ещё N» — в сценах, как числа карточки: плитка события с тремя частями — три сцены (35 сцен = 4 плитки на 7 сцен + ещё 28)
  const parts = byAlbum([{ k: 'e1\n0', c: 'a', f: true }, { k: 'e1\n1', c: 'b', f: true }, { k: 'e1\n2', c: 'c', f: true }, { k: 'e2\n0', c: 'd', f: true },
    { k: 'e3\n0', c: 'e', f: true }, { k: 'e3\n1', c: 'f', f: true }, { k: 'e4\n0', c: 'g', f: true }, { k: 'e5\n0', c: 'h', f: true }]);
  assert.deepEqual(rowOf(parts, { total: 35, lock: false, cols: 4 }), { shots: parts.slice(0, 4), rest: 28 });
  // Лента из ответа списка частей не знает: каждая плитка — одна сцена
  assert.equal(rowOf(MANY.slice(0, 4), { total: 35, lock: false, cols: 4 }).rest, 31);
});

test('числа страницы: без фильтра — ответ сервера, CG под замком — только найденных; с чипом «с кем» — по выбранным строкам', () => {
  const p = { scenes: 9, found: 2, cg: 50, cgFound: 7 };
  const rows = [S(0, true), S(1, true), S(2, false)];
  const scenes = { total: 3, found: 2, cg: [{ f: 'a', k: rows[0].k }, { f: 'b', k: rows[1].k }, { f: 'c', k: rows[2].k }, { f: 'd', k: rows[2].k }] };
  assert.deepEqual(numsOf(p, scenes, rows, { lock: false, filtered: false }), { scenes: 3, found: 2, cg: 50 });
  assert.deepEqual(numsOf(p, scenes, rows, { lock: true, filtered: false }), { scenes: 3, found: 2, cg: 7 });
  assert.deepEqual(numsOf({ scenes: 9, found: 2 }, scenes, rows, { lock: false, filtered: false }).cg, 4);
  assert.deepEqual(numsOf({ scenes: 9, found: 2 }, null, [], { lock: true, filtered: false }), { scenes: 9, found: 2, cg: null });
  assert.deepEqual(numsOf(p, scenes, [rows[1], rows[2]], { lock: false, filtered: true }), { scenes: 2, found: 1, cg: 3 });
  assert.deepEqual(numsOf(p, scenes, [rows[1], rows[2]], { lock: true, filtered: true }), { scenes: 2, found: 1, cg: 1 });
});

test('«Дальше с ней»: первая ненайденная со своим событием; условие выполнено — по сейву', () => {
  const rows = [{ ...S(0, true), ev: 'm1e1p0' }, { ...S(1, false) }, { ...S(2, false), ev: 'm3e7p1' }, { ...S(3, false), ev: 'ce5' }];
  assert.equal(nextOf(rows).ev, 'm3e7p1');
  assert.equal(nextOf([S(0, true)]), null);
  assert.equal(nextOf(undefined), null);
  // Если у первой разбор не уверен, строка берёт следующую: приложению нужны первые несколько, по порядку галереи
  assert.deepEqual(nextList(rows).map((r) => r.ev), ['m3e7p1', 'ce5']);
  assert.deepEqual(nextList(rows, 1).map((r) => r.ev), ['m3e7p1']);
  assert.deepEqual([nextList([S(0, true)]), nextList(undefined)], [[], []]);
  // Повторы события занимают лимит — сервер их убирает, окно тоже
  assert.deepEqual(nextList([...rows, ...rows]).map((r) => r.ev), ['m3e7p1', 'ce5']);
  // Место при «не уверен»: без названия карты строки нет, под замком где не был — «не был», иначе карта (и «или другие»)
  assert.equal(guessAt({ map: '', id: 3 }, false), null);
  assert.equal(guessAt(undefined, false), null);
  assert.deepEqual(guessAt({ map: 'Бар', seen: false }, true), { unseen: true });
  assert.deepEqual(guessAt({ map: 'Бар', seen: false }, false), { map: 'Бар', many: false });
  assert.deepEqual(guessAt({ map: 'Бар', seen: true, many: true }, true), { map: 'Бар', many: true });
  assert.equal(needMet({ kind: 'var', want: 4, now: 3 }), false);
  assert.equal(needMet({ kind: 'var', want: 4, now: 5 }), true);
  assert.equal(needMet({ kind: 'var', want: 4, eq: true, now: 5 }), false);
  assert.equal(needMet({ kind: 'sw', want: true, now: true }), true);
  assert.equal(needMet({ kind: 'item', now: 0 }), false);
  assert.equal(needMet({ kind: 'var', want: 1, now: null }), false, 'сейва нет — не знаем');
});

test('«Где встретить» и «Впервые» под замком: только места, где был, остальное полосой без названий; «Как говорит» — когда видна строка «Дальше»', () => {
  const where = [{ map: 1, name: 'A', seen: true }, { map: 2, name: 'B', seen: false }, { map: 3, name: 'C', seen: true }];
  assert.deepEqual(whereOf(where, false), { list: where, rest: false });
  assert.deepEqual(whereOf(where, true), { list: [where[0], where[2]], rest: true });
  assert.deepEqual(whereOf([where[0]], true), { list: [where[0]], rest: false });
  assert.deepEqual(whereOf(undefined, true), { list: [], rest: false });
  const first = { map: 2, place: 'B', seen: false };
  assert.equal(firstShown(first, true), null);
  assert.equal(firstShown(first, false), first);
  assert.equal(firstShown({ ...first, seen: true }, true).place, 'B');
  const p = { manner: 'Говорит тихо', full: [{ t: 'a', r: [] }] };
  assert.equal(mannerShown(p, false), 'Говорит тихо');
  assert.equal(mannerShown(p, true), '');
  assert.equal(mannerShown({ ...p, full: [{ t: 'a', r: [], s: 1 }] }, true), 'Говорит тихо');
});

test('моменты с ней: свои, по ключу (и прежним ключам склеенных) или по написанию; перемотка, кадры и чужие — нет', () => {
  const list = [
    { id: 1, kind: 'mark', who: 'a5' }, { id: 2, kind: 'mark', who: 's123' }, { id: 3, kind: 'mark', whoSrc: 'Lira' },
    { id: 4, kind: 'auto', who: 'a5' }, { id: 5, kind: 'shot', save: false, who: 'a5' }, { id: 6, kind: 'mark', who: 'a9' }, { id: 7, kind: 'mark' },
  ];
  assert.deepEqual(momentsWith(list, { id: 'a5', src: 'Lira', ids: ['a5', 's123'] }).map((m) => m.id), [1, 2, 3]);
  assert.deepEqual(momentsWith(list, { id: 'a5', src: 'Other' }).map((m) => m.id), [1]);
  assert.deepEqual(momentsWith(null, { id: 'a5' }), []);
  assert.equal(genderKey({ gender: 'f' }), 'f');
  assert.equal(genderKey({ gender: '' }), 'x');
});

test('раскрытый невстреченный — в полосе как встреченный, остальные невстреченные — по ключу, а не по группам', () => {
  const r = railOf(P, { lock: true, shown: new Set(['e']) });
  assert.deepEqual(r.groups.find((g) => g.key === 'minor').list.map((p) => p.id), ['e', 'f']);
  assert.equal(r.unmet.length, 0);
  const many = [{ id: 'z', met: false, group: 'main' }, { id: 'b', met: false, group: 'minor' }, { id: 'm', met: false, group: 'scenes' }];
  assert.deepEqual(railOf(many, { lock: true }).unmet.map((p) => p.id), ['b', 'm', 'z']);
  assert.deepEqual(railOf(many, { lock: false, shown: new Set(['b']) }).unmet, []);
});

test('главный кадр: выбор владельца, иначе самая длинная открытая сцена', () => {
  const rows = [S(0, true), S(1, true), S(2, false)];
  const cg = [{ f: 'a', k: rows[0].k }, { f: 'b', k: rows[1].k }, { f: 'c', k: rows[1].k }, { f: 'd', k: rows[2].k }, { f: 'e', k: rows[2].k }, { f: 'f', k: rows[2].k }];
  assert.deepEqual(keyFrameOf(rows, cg, { lock: true }), { f: 'c1.png', k: rows[1].k });
  assert.deepEqual(keyFrameOf(rows, cg, { lock: false }), { f: 'c2.png', k: rows[2].k });
  assert.deepEqual(keyFrameOf(rows, cg, { lock: true, main: { f: 'a', k: rows[0].k } }), { f: 'a', k: rows[0].k });
  assert.deepEqual(keyFrameOf(rows, cg, { lock: true, main: { f: 'd', k: rows[2].k } }), { f: 'c1.png', k: rows[1].k });
  assert.deepEqual(keyFrameOf(rows, cg, { lock: false, main: { f: 'd', k: rows[2].k } }), { f: 'd', k: rows[2].k });
  assert.equal(keyFrameOf([S(5, false)], [], { lock: true }), null);
});

test('главный кадр и «Не показывать → Размывать»: сцена с v наверх не идёт, выбор владельца с v — тоже; других нет — кадр с v, его закроет «Показать»', () => {
  const rows = [S(0, true), { ...S(1, true), v: 'кровь' }, S(2, true)];
  const cg = [{ f: 'a', k: rows[0].k }, { f: 'b', k: rows[1].k }, { f: 'c', k: rows[1].k }, { f: 'd', k: rows[1].k }, { f: 'e', k: rows[2].k }];
  // Самая длинная — S1, но у неё тег из «размывать»: наверх — следующая по длине открытая
  assert.deepEqual(keyFrameOf(rows, cg, { lock: false }), { f: 'c0.png', k: rows[0].k });
  // Выбор владельца — кадр размываемой сцены (сервер ставит v и строке, и main): берётся другая открытая
  assert.deepEqual(keyFrameOf(rows, cg, { lock: false, main: { f: 'c', k: rows[1].k, v: 'кровь' } }), { f: 'c0.png', k: rows[0].k });
  // Открыта только размываемая — кадр есть, но с v: окно покажет его размытым с «Показать»
  assert.deepEqual(keyFrameOf([rows[1], S(3, false)], cg, { lock: true }), { f: 'c1.png', k: rows[1].k, v: 'кровь' });
});

test('кто выбран заранее: первая героиня со сценами, а не главный герой; главный — если он сам героиня (пол или «гости» в его сценах); поиск — первый найденный', () => {
  const shuun = { id: 'h', name: 'Shuun', group: 'main', lead: 1, gender: '', met: true, scenes: 54 };
  const cast = [shuun, { id: 'g', name: 'Mila', group: 'main', gender: '', met: true, scenes: 35 }, { id: 'f', name: 'Neili', group: 'main', gender: 'f', met: true, scenes: 33 }];
  // Пол главного не известен, а у первой героини больше половины его сцен — он главный герой: выбрана она
  assert.equal(pickedOf(railOf(cast, { lock: false }), '').id, 'g');
  // Главный — мужчина: первая героиня, даже с малой долей сцен
  assert.equal(pickedOf(railOf([{ ...shuun, gender: 'm', scenes: 200 }, ...cast.slice(1)], { lock: false }), '').id, 'g');
  // Ивена: пол не известен, у остальных меньше половины её сцен (Morwen 38 из 139) — она сама героиня; женщина-роль из второй группы не перебивает
  const ivena = [{ id: 'a', name: 'Ivena', group: 'main', lead: 1, gender: '', met: true, scenes: 139 }, { id: 'l', name: 'Morwen', group: 'main', gender: '', met: true, scenes: 38 },
    { id: 'c', name: 'Head Maid Beatrix', group: 'scenes', gender: 'f', met: true, scenes: 2 }];
  assert.equal(pickedOf(railOf(ivena, { lock: false }), '').id, 'a');
  assert.equal(pickedOf(railOf([{ ...ivena[0], gender: 'f', scenes: 10 }, ...ivena.slice(1)], { lock: false }), '').id, 'a', 'главная героиня по полу');
  // Сцен нет ни у кого — первый по порядку; нажатый — он; поиск — первый найденный
  assert.equal(pickedOf(railOf(cast.map((p) => ({ ...p, scenes: 0 })), { lock: false }), '').id, 'h');
  assert.equal(pickedOf(railOf(cast, { lock: false }), 'h').id, 'h');
  assert.equal(pickedOf(railOf(cast, { lock: false, query: 'uu' }), '').id, 'h');
});

test('с кем: по таблице «Кто в сцене», только другие люди, по убыванию', () => {
  const rows = [S(0, true), S(1, true), S(2, false), S(3, true)];
  const table = { names: [['Ivena', 4], ['Bertram', 2], ['Lise', 2], ['Guard', 1]], rows: { [rows[0].k]: [0], [rows[1].k]: [0, 1], [rows[2].k]: [0, 1, 2], [rows[3].k]: [0, 2, 3] } };
  const people = [{ id: 'a', cast: ['Ivena'] }, { id: 'b', cast: ['Bertram'] }, { id: 'c', cast: ['Lise', 'リゼ'] }];
  const r = costarsOf(people[0], people, rows, table);
  assert.deepEqual(r.chips, [{ id: 'b', n: 2 }, { id: 'c', n: 2 }]);
  assert.deepEqual([...r.of.get(rows[2].k)], ['b', 'c']);
  assert.deepEqual([...r.of.get(rows[0].k)], []);
  assert.deepEqual(costarsOf(people[0], people, rows, null).chips, []);
});

test('с кем под замком: закрытые сцены не дают ни чипа, ни числа', () => {
  const rows = [S(0, true), S(1, false), S(2, false)];
  const table = { names: [['Ivena', 3], ['Bertram', 3]], rows: { [rows[0].k]: [0], [rows[1].k]: [0, 1], [rows[2].k]: [0, 1] } };
  const people = [{ id: 'a', cast: ['Ivena'] }, { id: 'b', cast: ['Bertram'] }];
  assert.deepEqual(costarsOf(people[0], people, rows, table, { lock: true }).chips, []);
  const open = costarsOf(people[0], people, rows, table, { lock: false });
  assert.deepEqual(open.chips, [{ id: 'b', n: 2 }]);
  assert.deepEqual([...costarsOf(people[0], people, rows, table, { lock: true }).of.get(rows[1].k)], []);
});

test('части одного события — одна плитка с числом, «ещё N» в сценах; найденная часть открывает плитку', () => {
  const part = (album, n, f) => ({ k: `${album}\n${n}`, c: `${album}${n}.png`, f });
  const list = [part('e1', 0, true), part('e1', 1, true), part('e2', 0, false), part('e2', 1, true), part('e3', 0, false), ...Array.from({ length: 10 }, (_, i) => part(`x${i}`, 0, true))];
  const merged = byAlbum(list);
  assert.deepEqual(merged.map((x) => [x.k.split('\n')[0], x.parts]).slice(0, 3), [['e1', 2], ['e2', 2], ['e3', 1]]);
  assert.equal(merged[1].f, true);
  const t = rowOf(merged, { total: list.length, lock: true, cols: 4 });
  assert.deepEqual(t.shots.slice(0, 2).map((x) => x.parts), [2, 2]);
  assert.equal(t.shots.some((x) => x.f === false), false);
  // 15 сцен; в ряду e1 (2 части), e2 (2), e3 и x0 — 6 сцен, ещё 9
  assert.equal(rowOf(merged, { total: list.length, lock: false, cols: 4 }).rest, 9);
});

test('«Кто в сцене» галереи — именами «Кто есть кто»: «リゼ» и «Lise» — один чип «Лиза» со сценами обеих подписей; без имён — подписи как есть', () => {
  const names = [['リゼ', 9], ['Lise', 7], ['Bernan', 3], ['ベルナン', 3], ['Kain', 3]];
  const rows = { s1: [0], s2: [0, 1], s3: [1], s4: [2], s5: [3], s6: [4] };
  const g = castGroups(names, rows, { リゼ: 'Лиза', Lise: 'Лиза', Bernan: 'Бернан', ベルナン: 'Бернан', Kain: 'Кейн' }, { リゼ: 'a1', Lise: 'a1', Bernan: 'a2', ベルナン: 'a2', Kain: 'a3' });
  assert.deepStrictEqual(g.map((x) => [x.name, x.n, x.idx]), [['Лиза', 3, [0, 1]], ['Бернан', 2, [2, 3]], ['Кейн', 3, [4]]]);
  assert.deepStrictEqual(castGroups(names, rows, undefined).map((x) => [x.name, x.n]), names);
  assert.deepStrictEqual(castGroups(undefined, {}, {}), []);
});

test('«Кто в сцене»: чипы склеиваются по человеку, а не по одинаковому имени — «Мать» двух людей остаются двумя чипами, выбор берёт номера своих подписей', () => {
  const names = [['Mother', 4], ['母', 2], ['Mom', 3]];
  const rows = { s1: [0], s2: [1], s3: [2], s4: [0, 1] };
  // Mother и 母 — один человек (a1), Mom — другая (a2), но имя на экране у обеих «Мать»
  const g = castGroups(names, rows, { Mother: 'Мать', 母: 'Мать', Mom: 'Мать' }, { Mother: 'a1', 母: 'a1', Mom: 'a2' });
  assert.deepStrictEqual(g.map((x) => [x.name, x.n, x.idx]), [['Мать', 3, [0, 1]], ['Мать', 3, [2]]]);
  // Выбор чипа — номера подписей этого чипа (GameGallery.pickWho берёт groups[i].idx)
  assert.deepStrictEqual(g[1].idx, [2]);
  // Без ключей людей (ответ без who) — каждая подпись сама по себе, а не по тексту имени
  assert.deepStrictEqual(castGroups(names, rows, { Mother: 'Мать', 母: 'Мать', Mom: 'Мать' }).map((x) => x.idx), [[0], [1], [2]]);
});

test('имя из перевода «Кто есть кто» под замком: похоже на сцену или в нём невстреченный — как в игре; без замка — переводом', () => {
  const met = (id) => id === 'a1';
  const flag = (spoil) => ({ kind: 'sw', name: 'Юки присоединилась', orig: 'ユキが仲間になった', spoil });
  assert.equal(tlName(flag({ who: ['a2'] }), true, met), 'ユキが仲間になった');
  assert.equal(tlName(flag({ who: ['a1'] }), true, met), 'Юки присоединилась', 'встреченная — не новость');
  assert.equal(tlName(flag({ who: ['a1', 'a2'] }), true, met), 'ユキが仲間になった', 'хоть один не встречен');
  assert.equal(tlName(flag({ scene: true }), true, met), 'ユキが仲間になった');
  assert.equal(tlName(flag({ who: ['a2'], scene: true }), false, met), 'Юки присоединилась', 'без замка — перевод');
  assert.equal(tlName(flag(undefined), true, met), 'Юки присоединилась');
  assert.equal(tlName(flag({ who: [] }), true, met), 'Юки присоединилась');
  // Кто встречен, не знаем (лист открыт из галереи) — не встречен никто
  assert.equal(tlName(flag({ who: ['a1'] }), true, null), 'ユキが仲間になった');
  assert.equal(tlName(flag({ scene: false }), true, null), 'Юки присоединилась');
  // Без orig имя не из перевода — как прислано и под замком
  assert.equal(tlName({ kind: 'var', name: 'Доверие', spoil: { scene: true } }, true, met), 'Доверие');
  assert.equal(tlName(null, true, met), undefined);
  assert.deepEqual([spoiled({ scene: true }, false, met), spoiled(null, true, met), spoiled({ who: ['a2'] }, true, met)], [false, false, true]);
});
