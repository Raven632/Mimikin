import test from 'node:test';
import assert from 'node:assert/strict';
import { etaText } from '../../src/pictureQueue.js';

const S = { eta_min: (n) => `${n} мин`, eta_hours: (h, m) => `${h} ч ${m}`, eta_days: (d) => `${d} дн` };

test('etaText: минуты, часы с округлением до пяти минут, дни; нет скорости — пусто', () => {
  assert.equal(etaText(S, null), '');
  assert.equal(etaText(S, 0), '');
  assert.equal(etaText(S, 1), '1 мин');
  assert.equal(etaText(S, 89), '89 мин');
  assert.equal(etaText(S, 90), '1 ч 30');
  assert.equal(etaText(S, 131), '2 ч 10');
  assert.equal(etaText(S, 119 + 60 - 4), '2 ч 55');
  assert.equal(etaText(S, 179), '3 ч 0');
  assert.equal(etaText(S, 48 * 60), '2 дн');
  assert.equal(etaText(S, 1440 * 3 + 100), '3 дн');
});
