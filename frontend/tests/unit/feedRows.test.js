import test from 'node:test';
import assert from 'node:assert/strict';
import { justify, aspectOf } from '../../src/feedRows.js';

const f = (w, h) => ({ file: `${w}x${h}`, w, h });
const sum = (row) => row.items.reduce((s, x) => s + x.w, 0) + 2 * (row.items.length - 1);

test('justify: ряды без дыр — ширины с зазорами дают ширину колонки, высота у ряда одна', () => {
  const rows = justify([f(1280, 720), f(800, 600), f(600, 800), f(1920, 1080), f(1024, 768), f(640, 480)], 1200, 520);
  for (const row of rows.slice(0, -1)) assert.ok(Math.abs(sum(row) - 1200) < 0.01, `ряд ${row.items.length}: ${sum(row)}`);
  assert.equal(rows.reduce((n, r) => n + r.items.length, 0), 6);
});

test('justify: последний ряд не растягивается; очень широкий кадр один в ряду', () => {
  const rows = justify([f(800, 1200)], 1200, 520);
  assert.equal(rows[0].fill, false);
  assert.ok(rows[0].h <= 520 * 1.25 + 0.01);
  const wide = justify([f(3000, 600), f(1280, 720), f(1280, 720)], 1200, 520);
  assert.equal(wide[0].items.length, 1);
});

test('aspectOf: размеров нет — 16:9; полосы зажаты', () => {
  assert.ok(Math.abs(aspectOf({ w: 0, h: 0 }) - 16 / 9) < 1e-9);
  assert.equal(aspectOf(f(10000, 100)), 2.6);
  assert.equal(aspectOf(f(100, 10000)), 0.5);
});

test('justify: одинокий высокий кадр в середине (перед сверхшироким) не выше предела', () => {
  const rows = justify([f(600, 900), f(3000, 600), f(1280, 720)], 1200, 520);
  for (const r of rows) assert.ok(r.h <= 520 * 1.25 + 0.01, `высота ${r.h}`);
  assert.equal(rows[0].fill, false);
});
