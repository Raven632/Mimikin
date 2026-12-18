import test from 'node:test';
import assert from 'node:assert/strict';
import { sortTags } from '../../src/tagOrder.js';

// Владелец, 11.12.2026: теги игры — по алфавиту и сначала цифры, а не как пришли с сайта

test('цифры раньше букв, числа сравниваются как числа', () => {
  assert.deepEqual(sortTags(['visual novel', '10 heroes', 'adventure', '2dcg', '3dcg', '2d game']),
    ['2d game', '2dcg', '3dcg', '10 heroes', 'adventure', 'visual novel']);
  assert.deepEqual(sortTags(['tag 10', 'tag 2', 'tag 1']), ['tag 1', 'tag 2', 'tag 10']);
});

test('регистр не важен; одинаковые без регистра остаются в своём порядке', () => {
  assert.deepEqual(sortTags(['Female Protagonist', 'action', 'RPG Maker', 'big world']), ['action', 'big world', 'Female Protagonist', 'RPG Maker']);
  assert.deepEqual(sortTags(['Big World', 'big world', 'Action']), ['Action', 'Big World', 'big world']);
});

test('другие алфавиты — после латиницы', () => {
  assert.deepEqual(sortTags(['Приключения', 'ファンタジー', 'tag 1', 'fantasy']), ['fantasy', 'tag 1', 'Приключения', 'ファンタジー']);
});

test('любимые — группой первыми, обе группы по алфавиту', () => {
  const fav = ['monster', 'cooking'];
  assert.deepEqual(sortTags(['rpg', 'monster', '2dcg', 'cooking', 'fantasy'], { first: (x) => fav.includes(x) }),
    ['cooking', 'monster', '2dcg', 'fantasy', 'rpg']);
});

test('теги объектами { name } и своё имя на экране', () => {
  assert.deepEqual(sortTags([{ id: 2, name: 'Village' }, { id: 1, name: 'Anime' }]).map((x) => x.id), [1, 2]);
  const shown = { 'меч': 'sword', 'замок': 'castle' };
  assert.deepEqual(sortTags(['меч', 'замок'], { nameOf: (x) => shown[x] }), ['замок', 'меч']);
});

test('исходный список не меняется, пустой — пустой', () => {
  const list = ['b', 'a'];
  assert.deepEqual(sortTags(list), ['a', 'b']);
  assert.deepEqual(list, ['b', 'a']);
  assert.deepEqual(sortTags(undefined), []);
  assert.deepEqual(sortTags([{ id: 1 }, { name: 'a' }]).map((x) => x.name || ''), ['', 'a']);
});

test('порядок по имени на экране: нелатинские теги идут по английскому имени, не в хвост; без имени (словарь молчит) — в начало', () => {
  const dict = { 'ファンタジー': 'fantasy', 'меч': 'sword', 'замок': 'castle', 'ядро': undefined };
  const shown = (x) => (x in dict ? dict[x] : x);
  assert.deepEqual(sortTags(['rpg', 'меч', 'ファンタジー', 'ядро', 'замок', '2dcg'], { nameOf: shown }),
    ['ядро', '2dcg', 'замок', 'ファンタジー', 'rpg', 'меч']);
  // Без nameOf тот же список ушёл бы по сырым буквам — вразнобой относительно того, что на экране
  assert.notDeepEqual(sortTags(['rpg', 'меч', 'ファンタジー', 'замок']), sortTags(['rpg', 'меч', 'ファンタジー', 'замок'], { nameOf: shown }));
});
