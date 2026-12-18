// «Без спойлеров» в окнах библиотеки (services/sceneSpoil.js): та же «начата», что у галереи, и игры, открытые по одной
const test = require('node:test');
const assert = require('node:assert');
const { shutOf, fromQuery } = require('./src/services/sceneSpoil.js');

const trial = [{ kind: 'map' }, { kind: 'map' }];
const played = [{ kind: 'choice' }];
const entriesOf = (id) => ({ A: trial, B: played, C: played }[id] || []);

test('короткий пробный запуск игру не закрывает, а начатая закрыта', async () => {
  const r = await shutOf(['A', 'B', 'N'], { noSpoil: true }, async (id) => entriesOf(id));
  assert.deepStrictEqual([...r.locked], ['B']);
});

test('игра, открытая по одной (open), при общем выборе не закрывается; замок руками сильнее', async () => {
  const r = await shutOf(['B', 'C'], { noSpoil: true, open: ['B', 'C'], hand: ['C'] }, async (id) => entriesOf(id));
  assert.deepStrictEqual([...r.locked], ['C']);
});

test('fromQuery читает open, лишнее выкидывает', () => {
  const ok = (x) => /^[\w.-]+$/.test(x);
  assert.deepStrictEqual(fromQuery({ nospoil: '1', open: 'A,..,b/c,D' }, (x) => ok(x) && x !== '..').open, ['A', 'D']);
  assert.deepStrictEqual(fromQuery({ open: ['x'] }, ok).open, []);
});
