import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, hit, plain } from '../../src/libSearch.js';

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
