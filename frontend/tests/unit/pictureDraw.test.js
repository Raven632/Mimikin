import test from 'node:test';
import assert from 'node:assert/strict';
import { fitLabel } from '../../src/pictureDraw.js';

// Предпросмотр «Картинки» подбирает перевод так же, как игра (rpg-fixes, fitLabel)
const m = (t, s) => t.length * s * 0.5;

test('подпись на картинке: влезает — как есть; длиннее — мельче, но не меньше половины', () => {
  assert.deepEqual(fitLabel(m, 'Атака', { width: 163, height: 30, size0: 28 }), { lines: ['Атака'], size: 28 });
  assert.deepEqual(fitLabel(m, 'Истинное Я — Атман —', { width: 163, height: 30, size0: 28 }), { lines: ['Истинное Я — Атман —'], size: 16 });
});

test('подпись на картинке: две строки — в высоту надписи; сжатие не сильнее 80%; иначе не рисуем', () => {
  assert.deepEqual(fitLabel(m, 'Can we meet up right now please', { width: 220, height: 60, size0: 26 }),
    { lines: ['Can we meet up', 'right now please'], size: 26 });
  assert.deepEqual(fitLabel(m, 'abcdefghijk', { width: 40, height: 30, size0: 10 }), { lines: ['abcdefghijk'], size: 8 });
  assert.equal(fitLabel(m, 'abcdefghijklmn', { width: 40, height: 30, size0: 10 }), null);
  // Мелкая надпись (меньше 8 px): крупнее оригинала не рисуем
  assert.deepEqual(fitLabel(m, 'Да', { width: 40, height: 6, size0: 6 }), { lines: ['Да'], size: 6 });
  assert.equal(fitLabel(m, 'abcdefghijklmn', { width: 20, height: 6, size0: 6 }), null);
});
