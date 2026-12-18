import test from 'node:test';
import assert from 'node:assert/strict';
import { planPlacement } from '../../src/placePlan.js';

// Окно 1000×800, шапка занимает верх до 60; край 8, зазор 6 — как в placement.js
const view = { width: 1000, height: 800, top: 60, bottom: 800 };
const at = (top, bottom, extra = {}) => planPlacement({ anchor: { top, bottom }, box: { width: 200, height: 300, left: 100, ...extra }, view, gap: 6 });

test('места внизу хватает — вниз, без потолка и сдвига', () => {
  assert.deepEqual(at(100, 140), { side: 'down', room: 800 - 140 - 6 - 8, cap: null, dx: 0 });
});

test('внизу тесно, вверху помещается — вверх', () => {
  const p = at(600, 640);
  assert.equal(p.side, 'up');
  assert.equal(p.cap, null);
});

test('вверху места считаем от низа шапки, а не от края окна', () => {
  // Над кнопкой 100 - 60 = 40 точек: список в 300 не влезает вверх, а внизу место есть
  assert.equal(at(100, 140).side, 'down');
});

test('нигде не помещается — туда, где места больше, потолок высоты равен месту', () => {
  const tall = (top, bottom) => planPlacement({ anchor: { top, bottom }, box: { width: 200, height: 700, left: 100 }, view, gap: 6 });
  const lowerHalf = tall(500, 540);
  assert.equal(lowerHalf.side, 'up');
  assert.equal(lowerHalf.cap, 500 - 60 - 6 - 8);
  const upperHalf = tall(200, 240);
  assert.equal(upperHalf.side, 'down');
  assert.equal(upperHalf.cap, 800 - 240 - 6 - 8);
});

test('окошко у правого края сдвигается внутрь экрана, у левого — тоже', () => {
  assert.equal(at(100, 140, { left: 900 }).dx, 1000 - 200 - 8 - 900);
  assert.equal(at(100, 140, { left: -30 }).dx, 8 + 30);
  assert.equal(at(100, 140, { left: 300 }).dx, 0);
});
