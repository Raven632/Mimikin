import test from 'node:test';
import assert from 'node:assert/strict';
import { personStats, savedStats, statsOfPeople } from '../../src/heroineStats.js';

// «Числа персонажа» (frontend/src/heroineStats.js): числа, что сервер привязал к человеку (p.stats), — на его странице со значением из сейва;
// «Моя игра» их пропускает (skip) и показывает только общие
const game = { progress: { savedAt: 1, stats: [
  { id: 25, name: 'Trust (Sumire)', value: 45, first: 38, tr: { ru: 'Доверие (Сумирэ)' } },
  { id: 30, name: 'Gold', value: 12, first: 2 },
  { id: 31, name: 'Sumire Love', value: 3, first: 3 },
] } };

test('«Моя игра» без чисел, привязанных к людям; без skip — как раньше', () => {
  assert.deepEqual(savedStats(game, 'ru').map((x) => x.orig), ['Gold', 'Trust (Sumire)']);
  const skip = statsOfPeople([{ id: 'a1', stats: [{ v: 25, name: 'Trust (Sumire)' }, { v: 31, name: 'Sumire Love' }] }, { id: 'a2' }]);
  assert.deepEqual([...skip], ['Trust (Sumire)', 'Sumire Love']);
  assert.deepEqual(savedStats(game, 'ru', { skip }).map((x) => x.orig), ['Gold']);
  assert.deepEqual(statsOfPeople(undefined), new Set());
});

test('«Моя игра» не берёт симпатию и дружбу (love): они только на странице человека', () => {
  const g = { progress: { stats: [{ id: 1, name: 'Gold', value: 5, first: 1 }, { id: 2, name: 'Doran Affection', value: 9, first: 1, love: true }] } };
  assert.deepEqual(savedStats(g, 'ru').map((x) => x.orig), ['Gold']);
  assert.equal(personStats(g, { stats: [{ v: 2, name: 'Doran Affection' }] }, 'ru')[0].value, 9);
});

test('«Числа персонажа»: значение и изменение из сейва, подпись — чит-меню, потом перевод, потом как в игре; нет в сейве — строки нет', () => {
  const p = { stats: [{ v: 25, name: 'Trust (Sumire)', label: 'Доверие Сумирэ' }, { v: 31, name: 'Sumire Love', tr: { en: 'Sumire love' } }, { v: 99, name: 'Sumire Mood' }] };
  assert.deepEqual(personStats(game, p, 'ru'), [
    { name: 'Доверие Сумирэ', orig: 'Trust (Sumire)', value: 45, delta: 7 },
    { name: 'Sumire Love', orig: 'Sumire Love', value: 3, delta: 0 },
  ]);
  assert.equal(personStats(game, p, 'en')[1].name, 'Sumire love');
  // Подписи нет — перевод названия из сейва
  assert.equal(personStats(game, { stats: [{ v: 25, name: 'Trust (Sumire)' }] }, 'ru')[0].name, 'Доверие (Сумирэ)');
  // Номер переменной сменился (старый ответ сервера без v) — по названию
  assert.equal(personStats(game, { stats: [{ name: 'Gold' }] }, 'ru')[0].value, 12);
  assert.deepEqual(personStats({}, p, 'ru'), []);
  assert.deepEqual(personStats(game, {}, 'ru'), []);
});
