import test from 'node:test';
import assert from 'node:assert/strict';
import { undoAdd, undoRemove } from '../../src/blockedUndo.js';

test('запретные темы: отмена добавления «A» не трогает «B», добавленное позже', () => {
  assert.deepEqual(undoAdd(['spiders', 'A', 'B'], ['A']), ['spiders', 'B']);
  assert.deepEqual(undoAdd(['spiders', 'Gore', 'clowns'], ['gore', 'clowns']), ['spiders']);
  assert.deepEqual(undoAdd(['spiders'], ['A']), ['spiders']);
});

test('запретные темы: отмена удаления возвращает только убранное и не дублирует', () => {
  assert.deepEqual(undoRemove(['B', 'C'], 'A'), ['B', 'C', 'A']);
  assert.deepEqual(undoRemove(['a', 'B'], 'A'), ['a', 'B']);
  assert.deepEqual(undoRemove([], 'A'), ['A']);
});
