import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, hit, plain, findGames, nameRank, nearGames, otherLayout } from '../../src/libSearch.js';

const T = "Tessa's Quiet Lantern House";
const h = (text, q) => hit(text, prepare(q));

test('апостроф iPhone и обычный — одно и то же', () => {
  assert.equal(plain('Tessa’s'), "tessa's");
  assert.ok(h(T, 'tessa’s'));
  assert.ok(h(T, "tessa's"));
  assert.ok(h("Tessa’s Quiet Lantern House", "tessa's quiet"));
  assert.ok(h(T, 'tessas'));
});

test('слова в любом порядке', () => {
  assert.ok(h(T, 'lantern house tessa'));
  assert.ok(h(T, 'house quiet'));
  assert.ok(!h(T, 'lantern house nobody'));
});

test('прежний поиск «строка внутри строки» работает', () => {
  assert.ok(h(T, 'quiet lantern'));
  assert.ok(h(T, 'ANTER'));
  assert.ok(h('Be-Long (v2)', 'long (v2'));
  assert.ok(!h(T, 'zzz'));
  assert.ok(!h(T, ''));
  assert.ok(!h('', 'job'));
});

test('одно слово не находит через «слова» то, чего нет в строке', () => {
  assert.ok(!h('Elena Prison', 'prison elenas'));
});

test('повторные строки берутся из памяти и дают тот же ответ', () => {
  assert.equal(plain('Tessa’s'), plain('Tessa’s'));
  assert.ok(h(T, 'house quiet') && h(T, 'house quiet'));
  assert.ok(h('x'.repeat(500) + ' needle', 'needle'), 'длинные строки не копятся, но ищутся');
});

// Названия выдуманы; первые — как в большой библиотеке: латиница, русский, длинные
const GAMES = [
  { id: 'Lantern_Keeper', title: 'Lantern Keeper', tags: ['museum'] },
  { id: 'Night_Shift', title: 'Night Shift at the Museum', tags: [] },
  { id: 'Museum_of_Rain', title: 'Museum of Rain', tags: [] },
  { id: 'Clockwork', title: 'Clockwork Harbor', displayTitle: 'Clockwork Harbor: Complete Edition', notes: 'музей у моря' },
  { id: 'Mayak', title: 'Смотритель маяка', tags: ['sea'] },
  { id: 'Karty', title: 'Старые карты', developer: 'Paper Fox' },
  { id: 'Lisa', title: 'Лисица и снег' },
  { id: 'Lantern_Keeper_2', title: 'Lantern Keeper 2' },
  { id: 'Bees', title: 'Всё о пчёлах' },
];
const ids = (list) => list.map((g) => g.id).sort();
const near = (q) => ids(nearGames(GAMES, q).list);

test('насколько игра та самая: название целиком, его начало, название, тег — в этом порядке', () => {
  const q = prepare('museum');
  const found = findGames(GAMES, q);
  assert.deepEqual(ids(found), ['Lantern_Keeper', 'Museum_of_Rain', 'Night_Shift']);
  assert.deepEqual(found.map((g) => [g.id, nameRank(g, q)]), [['Lantern_Keeper', 3], ['Night_Shift', 2], ['Museum_of_Rain', 1]]);
  assert.equal(nameRank(GAMES[0], prepare('keeper lantern')), 2, 'слова в любом порядке — тоже название');
  assert.equal(nameRank(GAMES[2], prepare(' museum ')), 1, 'пробелы по краям не мешают');
  // Набрано название целиком — раньше второй части, у которой оно тоже в начале
  assert.deepEqual([GAMES[0], GAMES.at(-2)].map((g) => nameRank(g, prepare('lantern keeper '))), [0, 1]);
});

test('«ё» и «е» — одна буква', () => {
  assert.deepEqual(ids(findGames(GAMES, prepare('все о пчелах'))), ['Bees']);
  assert.deepEqual(ids(findGames(GAMES, prepare('ВСЁ'))), ['Bees']);
});

test('одна опечатка и забытая раскладка находят игру', () => {
  const keepers = ['Lantern_Keeper', 'Lantern_Keeper_2'];
  assert.deepEqual(near('lantren'), keepers);
  assert.deepEqual(near('lantern keper'), keepers);
  assert.deepEqual(near('clokwork'), ['Clockwork']);
  assert.deepEqual(near('мояк'), ['Mayak']);
  // Пока набирают слово с опечаткой, найденное не мигает
  for (const q of ['lantr', 'lantre', 'lantren', 'lntern']) assert.deepEqual(near(q), keepers, q);
  assert.deepEqual(near('дфтеукт'), keepers);
  assert.deepEqual(near('rfhnf'), ['Karty']);
  assert.equal(otherLayout('дфтеукт'), 'lantern');
  // В другой раскладке — обычный поиск: и по студии, и порядок по той же строке, которой нашли
  const fox = nearGames(GAMES, 'зфзук ащч');
  assert.deepEqual(ids(fox.list), ['Karty']);
  assert.equal(nameRank(GAMES[0], nearGames(GAMES, 'дфтеукт').query), 1);
});

test('похожее — без лишнего: две ошибки, короткое слово, число и чужое слово ничего не находят', () => {
  for (const q of ['жираф', 'космический корабль', 'lbntren', 'mus', 'raim museun night', 'лист', '2024', 'zzzz']) assert.deepEqual(near(q), [], q);
});

test('русское слово, буквы которого на латинских клавишах — знаки, — не чужая раскладка: «жаба» («;f,f») не находит всё, где есть «f»', () => {
  const games = [...GAMES, { id: 'Moss', title: 'Moss and Flame', tags: ['fantasy'] }, { id: 'Pub', title: 'The Old Pub' }];
  for (const q of ['жаба', 'хаха', 'люблю', 'губы', 'рыба', 'дождь']) assert.deepEqual(ids(nearGames(games, q).list), [], q);
});

test('скрытая игра находится только названием целиком, а среди похожих её нет', () => {
  const hidden = new Map([['Museum_of_Rain', {}]]);
  assert.deepEqual(ids(findGames(GAMES, prepare('museum'), hidden)), ['Lantern_Keeper', 'Night_Shift']);
  assert.deepEqual(ids(findGames(GAMES, prepare('museum of rain'), hidden)), ['Museum_of_Rain']);
});
