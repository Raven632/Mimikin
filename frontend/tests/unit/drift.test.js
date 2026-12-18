import test from 'node:test';
import assert from 'node:assert/strict';
import { SEEN_MAX, seenOf, driftBody, remember, carried } from '../../src/drift.js';

const frame = (game, file) => ({ game, file });

test('seenOf: повторы — один раз, порядок прежний, не больше SEEN_MAX последних', () => {
  assert.deepEqual(seenOf([frame('A', '1'), frame('B', '2'), frame('A', '1')]), [['B', '2'], ['A', '1']], 'повтор считается по последнему появлению');
  const long = Array.from({ length: SEEN_MAX + 50 }, (_, i) => frame('A', String(i)));
  const out = seenOf(long);
  assert.equal(out.length, SEEN_MAX);
  assert.deepEqual(out.at(-1), ['A', String(SEEN_MAX + 49)]);
  assert.deepEqual(out[0], ['A', '50'], 'отброшены самые старые');
});

test('driftBody: текущий кадр и показанные до него включительно', () => {
  const chain = [frame('A', '1'), frame('B', '2'), frame('C', '3')];
  assert.deepEqual(driftBody(chain, 1), { game: 'B', f: '2', seen: [['A', '1'], ['B', '2']] }, 'кадров после текущего (если листали назад) в seen нет');
});

test('carried: новая цепочка с кадра, где прежнюю остановили, берёт её показанные; с другого — нет', () => {
  const chain = [frame('A', '1'), frame('B', '2')];
  remember(chain, 1);
  assert.deepEqual(carried('B', '2'), [['A', '1'], ['B', '2']]);
  assert.deepEqual(carried('B', '9'), []);
  assert.deepEqual(carried('A', '2'), []);
});
