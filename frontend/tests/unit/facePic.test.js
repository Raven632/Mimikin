import test from 'node:test';
import assert from 'node:assert/strict';
import { facePic } from '../../src/facePic.js';

test('лицо: голова из её сцен — гладкая и с меткой cg; «Без спойлеров» — лицо найденной сцены, иначе спрайт крупными пикселями (px0)', () => {
  // Голова из CG, сцена с ней уже найдена: при «Без спойлеров» — голова из той сцены, тоже cg
  const found = { u: 'h1', u0: 'h0', spoil: 1, cg: 1, sp: 's1' };
  assert.deepEqual(facePic(found, false), { src: 'h1', px: false, cg: true, v: '' });
  assert.deepEqual(facePic(found, true), { src: 'h0', px: false, cg: true, v: '' });
  // Ни одной её сцены не нашли: «Без спойлеров» — спрайт карты, рисуем пикселями и не размываем по H, это не кадр сцены
  const sprite = { u: 'h1', u0: 's1', px0: 1, spoil: 1, cg: 1, sp: 's1' };
  assert.deepEqual(facePic(sprite, true), { src: 's1', px: true, cg: false, v: '' });
  assert.deepEqual(facePic(sprite, false), { src: 'h1', px: false, cg: true, v: '' }, 'без «Без спойлеров» px0 не в счёт');
  // Ни сцены, ни спрайта — значок
  assert.equal(facePic({ u: 'h1', spoil: 1, cg: 1 }, true), null);
});

test('лицо: спрайт карты и картинка в рост — как раньше; скрытый тег при «Размывать» — v у показанного вида', () => {
  assert.deepEqual(facePic({ u: 's', px: 1 }, true), { src: 's', px: true, cg: false, v: '' }, 'у спрайта раннего вида нет — сам спрайт');
  assert.deepEqual(facePic({ u: 'a', u0: 'b' }, true), { src: 'b', px: false, cg: false, v: '' });
  assert.equal(facePic({ u: 'a', spoil: 1 }, true), null);
  assert.equal(facePic(undefined, false), null);
  // «Убирать» заменил голову спрайтом (px), ранний вид — из открытой сцены
  assert.deepEqual(facePic({ u: 's1', px: 1, u0: 'h2', cg: 1 }, false), { src: 's1', px: true, cg: false, v: '' });
  const veiled = { u: 'h1', v: 'spider', u0: 'h2', v0: '', cg: 1, spoil: 1 };
  assert.equal(facePic(veiled, false).v, 'spider');
  assert.equal(facePic(veiled, true).v, '');
});
