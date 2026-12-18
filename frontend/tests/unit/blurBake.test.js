import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBlur, bakeBox, placeIn, soften, claim, release } from '../../src/blurBake.js';

test('parseBlur: фильтры окон читаются, чужие функции отдаются CSS', () => {
  assert.deepEqual(parseBlur('blur(18px) brightness(0.55) saturate(0.7)'), { r: 18, b: 0.55, s: 0.7 });
  assert.deepEqual(parseBlur('blur(14px) brightness(0.5)'), { r: 14, b: 0.5, s: 1 });
  // grayscale(1) у полки «Отложено» — насыщенность ноль
  assert.deepEqual(parseBlur('blur(18px) brightness(0.45) grayscale(1)'), { r: 18, b: 0.45, s: 0 });
  assert.deepEqual(parseBlur('blur(8px) brightness(55%)'), { r: 8, b: 0.55, s: 1 });
  assert.equal(parseBlur('none'), null);
  assert.equal(parseBlur(''), null);
  // Без размытия печь нечего: только затемнение CSS дешёвое
  assert.equal(parseBlur('brightness(0.85)'), null);
  assert.equal(parseBlur('blur(18px) drop-shadow(rgba(0, 0, 0, 0.5) 0px 2px 4px)'), null);
  assert.equal(parseBlur('blur(18px) contrast(1.2)'), null);
  assert.equal(parseBlur('url("#f") blur(4px)'), null);
});

test('bakeBox: холст в десятки точек, радиус фильтра — 3 точки холста', () => {
  // Кадр во всю ширину телефона: рамка 390×664, blur 18 → 75×128, σ = 3,5 точки холста
  assert.deepEqual(bakeBox(390, 664, 18), { w: 75, h: 128, k: Math.sqrt(12) / 18, box: 3 });
  // Плитка сетки 176×110
  const t = bakeBox(176, 110, 18);
  assert.deepEqual([t.w, t.h, t.box], [34, 21, 3]);
  // Большой экран: длинная сторона не больше 192, «коробка» меньше — размытие на экране почти то же
  const big = bakeBox(1600, 900, 18);
  assert.deepEqual([big.w, big.h, big.box], [192, 108, 2]);
  // Крошечная обложка главы 44×28 и blur 6 — не меньше 2 точек
  const tiny = bakeBox(4, 3, 18);
  assert.ok(tiny.w >= 2 && tiny.h >= 2 && tiny.box >= 1);
});

test('placeIn: картинка в рамке — как у браузера по object-fit и object-position', () => {
  assert.deepEqual(placeIn('fill', '50% 50%', 1280, 720, 390, 219), { x: 0, y: 0, w: 390, h: 219 });
  // contain: кадр 16:9 посередине высокой рамки
  const c = placeIn('contain', '50% 50%', 1280, 720, 390, 664);
  assert.deepEqual([c.x, Math.round(c.y), c.w, Math.round(c.h)], [0, 222, 390, 219]);
  // cover: обрезка по бокам, по середине
  const v = placeIn('cover', '50% 50%', 1280, 720, 176, 176);
  assert.deepEqual([Math.round(v.x), v.y, Math.round(v.w), v.h], [-68, 0, 313, 176]);
  // cover по верху и с отступом в точках
  assert.equal(placeIn('cover', '50% 0%', 720, 1280, 176, 110).y + 0, 0);
  assert.equal(placeIn('none', '10px 20px', 300, 200, 390, 664).x, 10);
  assert.equal(placeIn('contain', 'left top', 1280, 720, 390, 664).y + 0, 0);
  assert.deepEqual(placeIn('scale-down', '50% 50%', 300, 200, 390, 664), { x: 45, y: 232, w: 300, h: 200 });
});

test('soften: ровный цвет остаётся ровным и темнеет по яркости; серый при saturate 0', () => {
  const w = 30, h = 20;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < px.length; i += 4) { px[i] = 200; px[i + 1] = 100; px[i + 2] = 50; px[i + 3] = 255; }
  soften(px, w, h, { b: 0.5, s: 1 });
  // Цвет везде тот же (у краёв он уходит в прозрачное, но не темнеет и не меняет оттенок), в середине — непрозрачно
  for (let i = 0; i < px.length; i += 4) assert.deepEqual([px[i], px[i + 1], px[i + 2]], [100, 50, 25]);
  const mid = ((10 * w) + 15) * 4;
  assert.ok(px[mid + 3] === 255, `середина почти непрозрачна: ${px[mid + 3]}`);
  assert.ok(px[3] < px[mid + 3], 'угол прозрачнее середины');
  const g = new Uint8ClampedArray([200, 100, 50, 255]);
  soften(g, 1, 1, { b: 1, s: 0 });
  assert.ok(Math.abs(g[0] - g[1]) <= 1 && Math.abs(g[1] - g[2]) <= 1, `серый: ${[...g]}`);
});

test('soften: резкая граница расплывается, без каймы на прозрачном', () => {
  const w = 20, h = 4;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const on = x >= 10;
    px[i] = on ? 255 : 0; px[i + 1] = on ? 255 : 0; px[i + 2] = on ? 255 : 0; px[i + 3] = 255;
  }
  soften(px, w, h, { b: 1, s: 1 });
  const row = Array.from({ length: w }, (_, x) => px[x * 4]);
  assert.ok(row[9] > 30 && row[9] < 225 && row[10] > 30 && row[10] < 225, `граница мягкая: ${row}`);
  for (let x = 1; x < w; x++) assert.ok(row[x] >= row[x - 1], 'без провалов');
  assert.equal(row[0], 0);
  assert.equal(row[w - 1], 255);
  // За краем рамки пусто, как у CSS filter: край полупрозрачный
  assert.ok(px[(w - 1) * 4 + 3] < 255 && px[(w - 1) * 4 + 3] > 0);
  // Белая фигура на прозрачном: края фигуры полупрозрачные, но белые, а не серые (чёрный цвет прозрачных точек не затекает)
  const fig = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 10; x < w; x++) { const i = (y * w + x) * 4; fig[i] = fig[i + 1] = fig[i + 2] = fig[i + 3] = 255; }
  soften(fig, w, h, { b: 1, s: 1 });
  const i9 = 9 * 4;
  assert.ok(fig[i9 + 3] > 0 && fig[i9 + 3] < 255, 'край полупрозрачный');
  assert.ok(fig[i9] >= 250, `цвет края белый: ${fig[i9]}`);
});

test('claim: на один ключ задание в работе одно, освободили — можно снова', () => {
  // consider() зовут ResizeObserver, MutationObserver и load, пока копия не готова: без этого один кадр печётся 5–10 раз
  assert.equal(claim('k1'), true);
  assert.equal(claim('k1'), false);
  assert.equal(claim('k1'), false);
  assert.equal(claim('k2'), true);
  release('k1');
  assert.equal(claim('k1'), true);
  release('k1');
  release('k2');
});
