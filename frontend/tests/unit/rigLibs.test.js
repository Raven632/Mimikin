import test from 'node:test';
import assert from 'node:assert/strict';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import { libKind, libFits } from '../../src/rigLibs.js';

// Строка своего проигрывателя в «Разборе» (RigLibs.jsx): вид с версией и что он умеет — по сведениям сервера, без исполнения файла
test('libKind и libFits: вид с версией и для чего годится — у каждого из четырёх видов; чужое — пусто', () => {
  const L = ru.rig_libs;
  assert.equal(libKind(L, { kind: 'pixi', version: '5.3.12' }), 'PixiJS 5.3.12');
  assert.equal(libKind(L, { kind: 'spine', version: '2.1.14' }), 'pixi-spine 2.1.14');
  assert.equal(libKind(L, { kind: 'spine', version: '' }), 'pixi-spine');
  assert.equal(libKind(L, { kind: 'core', version: '5.0' }), 'Ядро Live2D');
  assert.equal(libKind(en.rig_libs, { kind: 'l2d', version: '0.3.0' }), 'Live2D for PIXI 0.3.0');
  assert.equal(libFits(L, { kind: 'spine', pixi: 5, reads: ['3.8', '4.1'] }), 'Для PIXI 5. Читает Spine 3.8, 4.1');
  assert.equal(libFits(L, { kind: 'core', version: '5.0' }), 'Модели до Cubism 5.0');
  assert.equal(libFits(L, { kind: 'l2d', pixi: 0 }), '');
  assert.equal(libFits(L, { kind: 'pixi', pixi: 5 }), '');
  assert.equal(libKind(L, { kind: 'evil' }), '');
});
