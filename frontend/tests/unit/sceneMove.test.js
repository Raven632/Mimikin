import test from 'node:test';
import assert from 'node:assert/strict';
import { moveFrames, frameMs } from '../../src/sceneMove.js';
import { fold } from '../../src/sceneFold.js';
import { shapeOf } from '../../src/sceneRoute.js';

test('движение картинки: растворение прежнего кадра, ход к готовому кадру, конец не на месте — только прозрачность и transform', () => {
  assert.deepEqual(moveFrames({ d: 40 }), [{ opacity: 1, easing: 'linear' }, { opacity: 0 }]);
  assert.deepEqual(moveFrames({ d: 40, at: [0.1, -0.1, 2, 2] }), [{ transform: 'translate(10%, -10%) scale(2, 2)', easing: 'linear' }, { transform: 'translate(0%, 0%) scale(1, 1)' }]);
  assert.deepEqual(moveFrames({ d: 40, at: [0, 0, 1, 1], to: [-0.5, -0.5, 2, 2] })[1], { transform: 'translate(-50%, -50%) scale(2, 2)' });
  assert.deepEqual(moveFrames({ d: 40, at: [0.1, 0, 1, 1], o: 0 }).map((x) => x.opacity), [0, 1]);
});

test('движение картинки: плавность MZ — те же квадратичные кривые; разгон с торможением — через середину', () => {
  // Кривая Безье (0, 0) — (x1, y1) — (x2, y2) — (1, 1) в точке x: ищем параметр делением
  const bez = (css, x) => {
    const [x1, y1, x2, y2] = css.match(/[\d.]+/g).map(Number);
    const at = (a, b, u) => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
    let lo = 0, hi = 1;
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (at(x1, x2, mid) < x) lo = mid; else hi = mid; }
    return at(y1, y2, lo);
  };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.001, `${a} ≈ ${b}`);
  for (const x of [0.2, 0.5, 0.8]) {
    near(bez(moveFrames({ d: 9, e: 1 })[0].easing, x), x * x);
    near(bez(moveFrames({ d: 9, e: 2 })[0].easing, x), 1 - (1 - x) ** 2);
  }
  const both = moveFrames({ d: 9, e: 3 });
  assert.deepEqual(both.map((x) => x.opacity), [1, 0.5, 0]);
  assert.deepEqual(both.map((x) => x.easing), [moveFrames({ d: 9, e: 1 })[0].easing, moveFrames({ d: 9, e: 2 })[0].easing, undefined]);
});

test('движение картинки: время — кадры игры, быстрее вместе со скоростью', () => {
  assert.equal(frameMs(60, 1), 1000);
  assert.equal(frameMs(60, 2), 500);
  assert.equal(frameMs(undefined, 1), 0);
});

test('движение картинки: переход на строку — сразу готовый кадр, отпечаток места прежний', () => {
  const say = { k: 'say', text: '1' };
  const steps = (mv) => [{ k: 'pic', i: 0 }, say, { k: 'pic', i: 1, ...(mv ? { mv } : {}) }, { k: 'wait', n: 60 }, say];
  assert.deepEqual(fold(steps({ d: 60 }), 4, 2), fold(steps(null), 4, 2));
  assert.equal(shapeOf(steps({ d: 60 })), shapeOf(steps(null)));
});
