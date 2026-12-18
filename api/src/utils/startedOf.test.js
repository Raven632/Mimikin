// «Начата ли игра» (runs.startedOf): короткий запуск «проверить, работает ли» игрой не считается
const test = require('node:test');
const assert = require('node:assert');
const { startedOf } = require('./runs.js');

test('startedOf: пусто и короткий запуск (старт и пара карт) — не начата; сцена, концовка, выбор или три карты — начата', () => {
  assert.strictEqual(startedOf([]), false);
  assert.strictEqual(startedOf(null), false);
  assert.strictEqual(startedOf([{ kind: 'start' }, { kind: 'map', mapId: 1 }, { kind: 'map', mapId: 2 }]), false);
  assert.strictEqual(startedOf([{ kind: 'start' }, { kind: 'map', mapId: 1 }, { kind: 'map', mapId: 2 }, { kind: 'map', mapId: 3 }]), true);
  assert.strictEqual(startedOf([{ kind: 'scene', key: '1:2:3' }]), true);
  assert.strictEqual(startedOf([{ kind: 'ending', key: 'a' }]), true);
  assert.strictEqual(startedOf([{ kind: 'choice', label: 'x', answer: 'y' }]), true);
});
