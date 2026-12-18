import test from 'node:test';
import assert from 'node:assert/strict';
import { dragStarts } from '../../src/sheetDrag.js';

test('жест вниз: вбок и вверх не считается; у окна во весь экран диагональ тоже', () => {
  assert.equal(dragStarts(2, 20), true);
  assert.equal(dragStarts(0, -20), false, 'вверх');
  assert.equal(dragStarts(30, 20), false, 'вбок');
  assert.equal(dragStarts(15, 20), true, 'у листа диагональ допустима');
  assert.equal(dragStarts(15, 20, true), false, 'у окна игры диагональ — не закрытие');
  assert.equal(dragStarts(8, 20, true), true);
});
