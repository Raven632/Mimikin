import test from 'node:test';
import assert from 'node:assert/strict';
import { shakeAt } from '../../src/sceneShake.js';

// Тряска сцены: направление — угол из сценария (плагин игры трясёт вверх-вниз), без угла — вбок, как раньше

test('без угла — вбок, теми же строками, что и раньше', () => {
  assert.deepEqual(shakeAt(12, 0, true), { translate: '12px 0' });
  assert.deepEqual(shakeAt(-12, undefined, false), { transform: 'translateX(-12px)' });
});

test('90° — вверх-вниз: сдвиг только по y, вниз первым ходом', () => {
  assert.deepEqual(shakeAt(12, 90, true), { translate: '0px 12px' });
  assert.deepEqual(shakeAt(-12, 90, false), { transform: 'translate(0px, -12px)' });
});

test('под углом (DirectivityShake 45°) — по диагонали', () => {
  assert.deepEqual(shakeAt(10, 45, true), { translate: '7.07px 7.07px' });
});
