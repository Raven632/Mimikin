import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  clean, cellOf, srcKey, cellRect, cropOf, frameSize, thumbSize, placeOf, planOf, scaledSize, alphaOf, COMPOSITE,
} from '../../src/galleryWork/compose.js';

// Склейка на устройстве (galleryWork/compose.js) — те же числа, что строит сервер для ffmpeg (api/src/services/sceneCompose.js):
// clean, кадр листа, врезка, размер слоя после масштаба, центр, непрозрачность. Сервер читаем как есть, но без его зависимостей:
// sceneCompose просит galleryModels.js только ради флагов ffmpeg — подставляем их, чтобы тест шёл и без node_modules сервера
const serverFile = new URL('../../../api/src/services/sceneCompose.js', import.meta.url);
function loadServer() {
  if (!existsSync(serverFile)) return null;
  const req = createRequire(import.meta.url);
  const module = { exports: {} };
  const stub = (name) => (name === './galleryModels.js' ? { FFMPEG_ONE: ['-threads', '1'] } : req(name));
  vm.runInThisContext(`(function (require, module, exports) {${readFileSync(serverFile, 'utf8')}\n})`)(stub, module, module.exports);
  return module.exports;
}
const sc = loadServer();
const skip = !sc && 'api/src рядом нет';

// Случайные числа без Math.random: прогон повторяется
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const R = rng(20261210);
const int = (lo, hi) => lo + Math.floor(R() * (hi - lo + 1));
const pick = (list) => list[Math.floor(R() * list.length)];
// Числа слоя: обычные и всё, что встречается в данных игр и мусоре (строки, null, бесконечность, дроби, за пределами)
const wild = () => pick([
  undefined, null, '', 'abc', '12', '-40.5', NaN, Infinity, -Infinity, true, [], 0, 1, -1, 0.5, 255, 256, 300, -5,
  1e6, -1e6, 20000.4, -20000.6, 4, 5, 1000, 1001,
  () => R() * 400 - 100, () => Math.round(R() * 2000 - 1000), () => R() * 1200, () => int(-30000, 30000) + 0.5,
]);
const val = () => { const v = wild(); return typeof v === 'function' ? v() : v; };
const ORIGIN = [undefined, 0, 1, '1', true, 2];
const DIRS = ['h', 'v', undefined, 'g12x8k3', 'g3x4k4', 'g4x2k1', 'g12x8k9', 'g2x3', 'gx', 'q', 'g99x1k2'];

function layer(rel) {
  const p = { rel };
  for (const k of ['x', 'y', 'zx', 'zy', 'op']) if (R() < 0.85) p[k] = val();
  if (R() < 0.5) p.o = pick(ORIGIN);
  if (R() < 0.3) p.b = pick([0, 1, 2, 3, '2', 30, 1.5, null]);
  if (R() < 0.25) {
    const dir = pick(DIRS);
    const g = /^g(\d+)x(\d+)/.exec(String(dir));
    const n = R() < 0.1 ? pick([1, 0, '4', 2.5]) : g ? Number(g[1]) * Number(g[2]) : int(2, 30);
    p.cell = { n, i: R() < 0.1 ? pick([-3, 1.5, '2', null, 999]) : int(0, Math.max(0, Number(n) - 1)), dir };
  }
  if (R() < 0.3) p.crop = R() < 0.1 ? pick(['0,0,10,10', null, [1, 2]]) : [val(), val(), int(-10, 3000), int(-10, 3000)];
  return p;
}

// Режим ffmpeg blend и цвет экрана под слоем → операция холста
const MODES = { addition: 'lighter', multiply: 'multiply', screen: 'screen' };
// Разбор графа ffmpeg сервера на один кадр: по слою — вход (ключ источника), масштаб, непрозрачность, положение, центр, режим
// наложения; и врезка
function parseGraph(g) {
  const parts = g.filter.split(';');
  const label = new Map();   // метка split → номер входа
  for (const f of parts) {
    const m = /^\[(\d+):v\]split=\d+((?:\[[^\]]+\])+)$/.exec(f);
    if (m) for (const l of m[2].match(/[^[\]]+/g)) label.set(l, Number(m[1]));
  }
  const layers = [];
  const under = [];
  let crop = null;
  for (const f of parts) {
    let m = /^\[([^\]]+)\]format=rgba,scale=max\(2\\,trunc\(iw\*([^/]+)\/200\)\*2\):max\(2\\,trunc\(ih\*([^/]+)\/200\)\*2\),colorchannelmixer=aa=([0-9.]+)\[f0l(\d+)\]$/.exec(f);
    if (m) {
      const input = /^(\d+):v$/.test(m[1]) ? Number(m[1].split(':')[0]) : label.get(m[1]);
      layers[Number(m[5])] = { key: g.keys[input], zx: m[2], zy: m[3], aa: m[4] };
      continue;
    }
    m = /^\[f0[bc](\d+)\]\[f0l(\d+)\]overlay=x=(-?\d+)-(w\/2|0):y=(-?\d+)-(h\/2|0):format=auto(?:\[f0b\d+\]|,format=gbrp\[f0m\d+\])$/.exec(f);
    if (m) { Object.assign(layers[Number(m[2])], { x: Number(m[3]), cx: m[4] === 'w/2', y: Number(m[5]), cy: m[6] === 'h/2' }); continue; }
    m = /^\[f0b\d+\]crop=(\d+):(\d+):(\d+):(\d+)\[f0b\d+\]$/.exec(f);
    if (m) crop = { w: Number(m[1]), h: Number(m[2]), x: Number(m[3]), y: Number(m[4]) };
    m = /^color=c=(white|black):.*\[f0c(\d+)\]$/.exec(f);
    if (m) under[Number(m[2])] = m[1];
    m = /^\[f0d(\d+)\]\[f0m\1\]blend=all_mode=(\w+),format=bgra\[f0b\d+\]$/.exec(f);
    if (m) {
      assert.equal(under[Number(m[1])], m[2] === 'multiply' ? 'white' : 'black', 'прозрачное не трогает фон');
      layers[Number(m[1])].mode = MODES[m[2]];
    }
  }
  return { layers, crop };
}

// Что ffmpeg сделает со слоем источника iw×ih по строке фильтра: те же выражения, вычисленные над числами из строки
function ffmpegPlace(p, iw, ih) {
  const w = Math.max(2, Math.trunc(iw * Number(p.zx) / 200) * 2), h = Math.max(2, Math.trunc(ih * Number(p.zy) / 200) * 2);
  return { x: p.x - (p.cx ? w / 2 : 0), y: p.y - (p.cy ? h / 2 : 0), w, h, alpha: Number(p.aa) };
}

// −0 и 0 для холста одно и то же, а строка фильтра минуса у нуля не пишет
const zero = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === 0 ? 0 : v]));

// Кадр листа по строке нарезки сервера (cellFilter): размер клетки и её место; клетки untile идут по рядам слева направо
function ffmpegCell(filter, n, i, iw, ih) {
  let m = /^crop=trunc\(iw\/(\d+)\)\*\1:ih:0:0,untile=(\d+)x1$/.exec(filter);
  if (m) { const sw = Math.trunc(iw / Number(m[1])); return { sx: i * sw, sy: 0, sw, sh: ih, k: 1 }; }
  m = /^crop=iw:trunc\(ih\/(\d+)\)\*\1:0:0,untile=1x(\d+)$/.exec(filter);
  if (m) { const sh = Math.trunc(ih / Number(m[1])); return { sx: 0, sy: i * sh, sw: iw, sh, k: 1 }; }
  m = /^crop=trunc\(iw\/(\d+)\)\*\1:trunc\(ih\/(\d+)\)\*\2:0:0,untile=(\d+)x(\d+),scale=iw\*(\d+):ih\*\5:flags=neighbor$/.exec(filter);
  assert.ok(m, `незнакомая нарезка ${filter}`);
  const cols = Number(m[1]), rows = Number(m[2]);
  const sw = Math.trunc(iw / cols), sh = Math.trunc(ih / rows);
  return { sx: (i % cols) * sw, sy: Math.floor(i / cols) * sh, sw, sh, k: Number(m[5]) };
}

test('clean, cellOf, srcKey — как у сервера на 20 000 случайных слоях с мусором', { skip }, () => {
  for (let t = 0; t < 20000; t++) {
    const p = layer(pick(['img/pictures/a.png', 'img/pictures/b.rpgmvp', '@floor/m1.png']));
    assert.deepEqual(clean(p), sc.clean(p), JSON.stringify(p));
    assert.equal(cellOf(p), sc.cellOf(p));
    assert.equal(srcKey(p), sc.srcKey(p));
  }
});

test('кадр листа: тот же кусок, что режет сервер (в ряд, в столбец, сетка ×K); не режет сервер — не режем и мы', { skip }, () => {
  let cut = 0;
  for (let t = 0; t < 20000; t++) {
    const dir = pick(DIRS);
    const g = /^g(\d+)x(\d+)/.exec(String(dir));
    const n = g && R() < 0.8 ? Number(g[1]) * Number(g[2]) : int(2, 40);
    const i = int(0, n - 1);
    const iw = int(n * 2, 6000), ih = int(n * 2, 6000);
    const filter = sc.cellFilter(n, dir);
    const mine = cellRect({ n, i, dir }, iw, ih);
    if (filter === null) { assert.equal(mine, null, `${n} ${dir}`); continue; }
    assert.deepEqual(mine, ffmpegCell(filter, n, i, iw, ih), `${n} ${dir} ${iw}x${ih} #${i}`);
    cut++;
  }
  assert.ok(cut > 10000);
  // Дробный номер кадра: у сервера такого файла кадра нет — кадр не склеивается
  assert.equal(cellRect({ n: 4, i: 1.5, dir: 'h' }, 400, 100), null);
  // Лист уже числа кадров — ffmpeg не режет (ширина клетки 0)
  assert.equal(cellRect({ n: 8, i: 0, dir: 'h' }, 7, 100), null);
});

test('врезка, размер кадра и миниатюры — как у сервера', { skip }, () => {
  for (let t = 0; t < 20000; t++) {
    const screen = { w: int(16, 4000), h: int(16, 4000) };
    const layers = [layer('a.png'), layer('b.png')];
    assert.deepEqual(frameSize(layers, screen), sc.frameSize(layers, screen));
    const w = int(1, 9000), h = int(1, 9000);
    assert.deepEqual(thumbSize(w, h), sc.thumbSize(w, h));
  }
  // cropOf у сервера не наружу — её окно видно в графе (crop=…) и в frameSize
  const g = sc.graph([{ layers: [{ rel: 'a', crop: [100, 50, 301, 203] }], thumb: false }], { w: 816, h: 624 });
  assert.match(g.filter, /crop=300:202:100:50/);
  assert.deepEqual(cropOf([{ rel: 'a', crop: [100, 50, 301, 203] }], { w: 816, h: 624 }), { x: 100, y: 50, w: 300, h: 202 });
});

test('план склейки — те же слои, порядок, размер после масштаба, положение, центр, непрозрачность и окно, что в графе сервера', { skip }, () => {
  let layersChecked = 0;
  for (let t = 0; t < 4000; t++) {
    const screen = { w: int(64, 2600), h: int(64, 2000) };
    const rels = ['img/pictures/bg.png', 'img/pictures/fig.rpgmvp', 'img/pictures/fig.rpgmvp', 'img/pictures/sheet.png', '@floor/room.png', '', undefined];
    const layers = Array.from({ length: int(1, 6) }, () => layer(pick(rels)));
    // Размер каждой картинки и листа — свой, случайный
    const dims = new Map();
    const dimOf = (rel) => { if (!dims.has(rel)) dims.set(rel, { w: int(8, 3000), h: int(8, 3000) }); return dims.get(rel); };
    // Сервер не склеивает кадр, если кадр листа не режется (broken) — такой рецепт для сверки пропускаем
    const cut = (p) => { const c = sc.cellOf(p); if (!c) return true; const d = dimOf(p.rel); return !!sc.cellFilter(c.n, c.dir) && cellRect(c, d.w, d.h); };
    if (!layers.every((p) => !p.rel || cut(p))) continue;
    const g = parseGraph(sc.graph([{ layers, thumb: false }], screen));
    const plan = planOf({ screen, layers });
    assert.deepEqual(plan.crop, g.crop, 'окно врезки');
    assert.deepEqual({ w: plan.w, h: plan.h }, sc.frameSize(layers, screen));
    assert.equal(plan.layers.length, g.layers.length, 'число слоёв');
    plan.layers.forEach((l, k) => {
      const s = g.layers[k];
      assert.equal(l.key, s.key, 'источник слоя');
      assert.equal(COMPOSITE[l.b], s.mode, 'режим наложения');
      // Источник слоя: картинка целиком или кадр листа (увеличенный ×K у сетки)
      const d = dimOf(l.rel);
      const c = l.cell ? cellRect(l.cell, d.w, d.h) : null;
      const iw = c ? c.sw * c.k : d.w, ih = c ? c.sh * c.k : d.h;
      if (c) assert.deepEqual(c, ffmpegCell(sc.cellFilter(l.cell.n, l.cell.dir), l.cell.n, Math.max(0, Math.min(l.cell.n - 1, Number(l.cell.i) || 0)), d.w, d.h));
      assert.deepEqual(zero(placeOf(l, iw, ih)), zero(ffmpegPlace(s, iw, ih)), JSON.stringify({ l, s, iw, ih }));
      layersChecked++;
    });
  }
  assert.ok(layersChecked > 5000, `слоёв сверено ${layersChecked}`);
});

test('план без сервера: чётные стороны, центр, ролик и слой без файла пропущены, окно у первого слоя даже без файла', () => {
  assert.deepEqual(scaledSize(301, 403, 100, 100), { w: 300, h: 402 });
  assert.deepEqual(scaledSize(1, 1, 5, 5), { w: 2, h: 2 });
  assert.equal(alphaOf(128 / 255), 0.502);
  const plan = planOf({
    screen: { w: 816, h: 624 },
    layers: [
      { crop: [10, 20, 301, 203] },
      { rel: 'img/movies/loop.webm' },
      { rel: 'img/pictures/fig.png', o: 1, x: 408, y: 312, zx: -150, zy: 50, op: 128 },
      null,
    ],
  });
  assert.deepEqual(plan.crop, { x: 10, y: 20, w: 300, h: 202 });
  assert.equal(plan.layers.length, 1);
  assert.deepEqual(placeOf(plan.layers[0], 301, 403), { x: 408 - 225, y: 312 - 100, w: 450, h: 200, alpha: 0.502 });
  assert.throws(() => planOf({ screen: { w: 0, h: 10 }, layers: [] }));
  assert.throws(() => planOf({ screen: { w: 10, h: 10 } }));
});
