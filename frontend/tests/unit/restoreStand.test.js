import test from 'node:test';
import assert from 'node:assert/strict';
import { standPlan } from '../../src/restoreStand.js';

const games = (n) => Array.from({ length: n }, (_, i) => i % 3 !== 0);

test('standPlan: время не растёт с размером копии — 30, 114 и 300 игр укладываются в 5 секунд', () => {
  for (const n of [1, 30, 114, 300, 1500]) {
    for (const [cols, rows] of [[9, 6], [4, 6]]) {
      const plan = standPlan({ present: games(n), cols, rows });
      assert.ok(plan.end <= 5000, `${n} игр, ${cols}x${rows}: ${plan.end} мс`);
      assert.equal(plan.vis, Math.min(n, cols * rows));
    }
  }
});

test('standPlan: счёт идёт только вверх и в конце равен числу игр, а «на месте» — числу игр с файлами', () => {
  for (const n of [30, 300]) {
    const present = games(n);
    const plan = standPlan({ present, cols: 9, rows: 6 });
    let prev = 0;
    for (let t = 0; t <= plan.end; t += 16) {
      const { n: got, on } = plan.countAt(t);
      assert.ok(got >= prev && got <= n && on <= got);
      prev = got;
    }
    assert.deepEqual(plan.countAt(plan.end), { n, on: present.filter(Boolean).length });
  }
});

test('standPlan: играют только видимые ряды, остальные — одним проявлением после них', () => {
  const plan = standPlan({ present: games(300), cols: 9, rows: 6 });
  assert.equal(plan.slots.length, 54);
  assert.equal(plan.rest, 246);
  assert.ok(plan.restAt >= Math.max(...plan.slots.map((s) => s.seat)));
  // Первый ряд — по одной, по порядку
  for (let i = 1; i < 9; i++) assert.ok(plan.slots[i].at > plan.slots[i - 1].at);
  // Всё влезло в стойку — проявлять нечего
  assert.equal(standPlan({ present: games(30), cols: 9, rows: 6 }).rest, 0);
});

test('standPlan: уменьшенное движение — только проявление и около секунды', () => {
  const plan = standPlan({ present: games(300), cols: 9, rows: 6, reduced: true });
  assert.ok(plan.end < 1800);
  assert.ok(plan.slots.every((s) => s.dur === 200));
});
