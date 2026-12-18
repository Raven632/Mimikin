import test from 'node:test';
import assert from 'node:assert/strict';
import { slideKey, slidesOf, swipeOf, tapOf, EDGE } from '../../src/feedOne.js';

test('по одному: слайды — кадры игр подряд с местом в главе, в конце слайд круга; пустая лента — без слайдов', () => {
  const rounds = [[{ id: 'A', pick: 'taste', frames: [{ file: 'a1' }, { file: 'a2' }] }, { id: 'B', frames: [{ file: 'b1' }] }], [{ id: 'C', frames: [{ file: 'c1' }] }]];
  const s = slidesOf(rounds);
  assert.deepEqual(s.map((x) => x.kind), ['frame', 'frame', 'frame', 'frame', 'end']);
  assert.deepEqual(s.slice(0, 3).map((x) => [x.game, x.pos, x.of]), [['A', 1, 2], ['A', 2, 2], ['B', 1, 1]]);
  assert.equal(s[0].pick, 'taste');
  assert.deepEqual(slidesOf([]), []);
  assert.deepEqual(slidesOf([[]]), []);
});

test('по одному: свайп вбок — только заметный, не наклонный и не от края', () => {
  const ok = { dx: -90, dy: 10, x0: 200, vw: 390 };
  assert.equal(swipeOf(ok), 'album');
  assert.equal(swipeOf({ ...ok, dx: -59 }), null, 'короткий');
  assert.equal(swipeOf({ ...ok, dy: 80 }), null, 'наклонный: это листание вверх');
  assert.equal(swipeOf({ ...ok, x0: EDGE - 1 }), null, 'от левого края');
  assert.equal(swipeOf({ ...ok, x0: 390 - EDGE + 1 }), null, 'от правого края');
  assert.equal(swipeOf({ ...ok, x0: EDGE }), 'album');
});

test('по одному: двойной тап — два касания рядом и быстро, палец не двигался', () => {
  const a = { at: 1000, x: 100, y: 100, moved: 2 };
  assert.equal(tapOf(null, a), 'single');
  assert.equal(tapOf(a, { at: 1250, x: 110, y: 105, moved: 3 }), 'double');
  assert.equal(tapOf(a, { at: 1301, x: 100, y: 100, moved: 0 }), 'single', 'долго');
  assert.equal(tapOf(a, { at: 1100, x: 160, y: 100, moved: 0 }), 'single', 'далеко');
  assert.equal(tapOf(a, { at: 1100, x: 100, y: 100, moved: 25 }), 'single', 'это был свайп');
});

test('по одному: один кадр в двух кругах — ключи слайдов разные, ключ конца один', () => {
  const g = { id: 'A', frames: [{ file: 'a.png' }] };
  const keys = slidesOf([[g], [g]]).map(slideKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(keys.length, 3);
});
