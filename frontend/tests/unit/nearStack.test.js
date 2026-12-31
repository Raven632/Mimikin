import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearMap, stackTiles, wallAt } from '../../src/nearStack.js';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';

// Стопки похожих картинок в сетке: из плиток — стена. Что похоже, решил сервер (near)
const album = (key, more = {}) => ({ key, kind: 'cg', files: [`${key}.png`], cover: `${key}.png`, ...more });
const tilesOf = (list) => list.map((a, i) => ({ a, i, id: a.key }));
const say = (wall) => wall.map((x) => (x.stack ? `${x.a.key}[${x.stack.map((s) => s.a.key).join('')}]` : x.pile ? `${x.a.key}${x.pile.at + 1}/${x.pile.n}` : x.a.key)).join(' ');
const list = 'abcdefgh'.split('').map((k) => album(k));
const NEAR = [['b', 'c', 'd', 'e']];

test('подряд от трёх — одна плитка на месте первой; раскрытая — те же плитки на своих местах', () => {
  const tiles = tilesOf(list);
  const of = nearMap(NEAR, list);
  assert.equal(say(stackTiles(tiles, of, new Set())), 'a b[bcde] f g h');
  assert.equal(say(stackTiles(tiles, of, new Set(['b']))), 'a b1/4 c2/4 d3/4 e4/4 f g h');
  // Номера альбомов — прежние: по ним открывается просмотр
  assert.deepEqual(stackTiles(tiles, of, new Set(['b'])).map((x) => x.i), [0, 1, 2, 3, 4, 5, 6, 7]);
  // Плитка стопки — та же самая (id): раскрыли — картинка не грузится заново
  assert.equal(stackTiles(tiles, of, new Set())[1].id, 'b');
});

test('сходства нет, оно чужое или пустое — стена та же, что была', () => {
  const tiles = tilesOf(list);
  for (const near of [undefined, null, [], [null], [['x', 'y', 'z']], [['a', 'c', 'e']], [['a', 'b']]]) assert.equal(stackTiles(tiles, nearMap(near, list), new Set()), tiles, JSON.stringify(near));
});

test('отбор по тегам: осталось меньше трёх подряд или у альбома другая обложка — не складываем', () => {
  const of = nearMap(NEAR, list);
  const only = (keys, change = {}) => tilesOf(list.filter((a) => keys.includes(a.key)).map((a) => ({ ...a, ...change[a.key] })));
  assert.equal(say(stackTiles(only('acdeh'), of, new Set())), 'a c[cde] h');
  assert.equal(say(stackTiles(only('acdh'), of, new Set())), 'a c d h');
  // У d в отборе остался другой кадр: на плитке теперь не та картинка, что сравнивал сервер
  assert.equal(say(stackTiles(only('abcdef', { d: { cover: 'd2.png' } }), of, new Set())), 'a b c d e f');
  // Раскрытая остаётся раскрытой, когда отбор убрал её первую картинку
  assert.equal(say(stackTiles(only('acdeh'), of, new Set(['b']))), 'a c1/3 d2/3 e3/3 h');
});

test('анимация и круги в стопку не идут: они разрывают ряд', () => {
  const mixed = list.map((a) => (a.key === 'd' ? { ...a, anim: true } : a));
  assert.equal(say(stackTiles(tilesOf(mixed), nearMap(NEAR, mixed), new Set())), 'a b c d e f g h');
  const clips = tilesOf(list).map((x) => (x.a.key === 'd' ? { ...x, k: 0 } : x));
  assert.equal(say(stackTiles(clips, nearMap(NEAR, list), new Set())), 'a b c d e f g h');
});

test('стопку сервера разорвала анимация — на стене две стопки: раскрывается и находится каждая своя', () => {
  const mixed = list.map((a) => (a.key === 'd' ? { ...a, anim: true } : a));
  const of = nearMap([['a', 'b', 'c', 'd', 'e', 'f', 'g']], mixed);
  const shut = stackTiles(tilesOf(mixed), of, new Set());
  assert.equal(say(shut), 'a[abc] d e[efg] h');
  const second = shut[wallAt(shut, 5)].stackId;
  assert.notEqual(second, shut[0].stackId);
  assert.equal(say(stackTiles(tilesOf(mixed), of, new Set([second]))), 'a[abc] d e1/3 f2/3 g3/3 h');
  assert.equal(say(stackTiles(tilesOf(mixed), of, new Set([shut[0].stackId]))), 'a1/3 b2/3 c3/3 d e[efg] h');
});

test('«Не показывать»: на стопке — первая незакрытая картинка; закрыты все — первая', () => {
  const of = nearMap(NEAR, list);
  const shut = (keys) => (x) => keys.includes(x.a.key);
  assert.equal(say(stackTiles(tilesOf(list), of, new Set(), shut('bc'))), 'a d[bcde] f g h');
  assert.equal(say(stackTiles(tilesOf(list), of, new Set(), shut('bcde'))), 'a b[bcde] f g h');
});

test('возврат из просмотра: место плитки на стене, закрытая стопка — целиком', () => {
  const of = nearMap(NEAR, list);
  const shut = stackTiles(tilesOf(list), of, new Set());
  assert.deepEqual([0, 3, 5, 7].map((i) => wallAt(shut, i)), [0, 1, 2, 4]);
  assert.equal(wallAt(stackTiles(tilesOf(list), of, new Set(['b'])), 3), 3);
  assert.equal(wallAt(shut, 99), -1);
  // Альбом из кругов: плитка своего круга
  const clips = [{ a: album('m'), i: 0, k: 0, id: 'm0' }, { a: album('m'), i: 0, k: 1, id: 'm1' }];
  assert.deepEqual([wallAt(clips, 0, 1), wallAt(clips, 0)], [1, 0]);
});

test('«9 похожих» — правильные формы слов', () => {
  assert.deepEqual([3, 4, 5, 9, 11, 12, 21, 22, 25, 111].map(ru.near_count), ['3 похожие', '4 похожие', '5 похожих', '9 похожих', '11 похожих', '12 похожих', '21 похожая', '22 похожие', '25 похожих', '111 похожих']);
  assert.deepEqual([en.near_count(9), de.near_count(9)], ['9 similar', '9 ähnliche']);
});
