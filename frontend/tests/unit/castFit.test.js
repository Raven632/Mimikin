import test from 'node:test';
import assert from 'node:assert/strict';
import { fitCount } from '../../src/castFit.js';

// Ряд «Кто в сцене»: «Все» 50, «Ещё N» 60, зазор 10. На компьютере — одна строка, в листе «Фильтры» телефона — две
const row = (W, widths) => ({ W, gap: 10, all: 50, more: 60, widths });
const ten = Array(10).fill(90);

test('все имена влезли — «Ещё» не нужно; одна строка — как раньше', () => {
  assert.equal(fitCount(row(250, [90, 90]), null), 2);
  // Все + одно имя + «Ещё»: 50+10+90+10+60 = 220
  assert.equal(fitCount(row(249, [90, 90]), null), 1);
  assert.equal(fitCount(row(220, ten), null), 1);
  assert.equal(fitCount(row(219, ten), null), 0);
});

test('две строки: перенос по чипам, как у браузера, а не по сумме ширин', () => {
  // 350: «Все» и три имени — ровно 350; во второй строке два имени и «Ещё» — 270, третье уже не войдёт (370)
  assert.equal(fitCount(row(350, ten), null, 2), 5);
  // На точку уже — в первой два имени (250), во второй снова два и «Ещё»
  assert.equal(fitCount(row(349, ten), null, 2), 4);
  assert.equal(fitCount(row(350, ten.slice(0, 6)), null, 2), 6);
});

test('выбранное имя из скрытых занимает место в тех же строках', () => {
  assert.equal(fitCount(row(350, ten), [9], 2), 4);
  assert.equal(fitCount(row(350, ten), [0], 2), 5);
});
