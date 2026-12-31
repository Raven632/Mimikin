import test from 'node:test';
import assert from 'node:assert/strict';
import { createWork, bmpOf, bmpFits, NET_MAX, COMPOSE_MAX } from '../../src/galleryWork/work.js';
import { createStore } from '../../src/galleryWork/store.js';
import { PNG_HEAD } from '../../src/galleryWork/decrypt.js';
import { DRAW_RULES, thumbSize } from '../../src/galleryWork/compose.js';

// Работа на устройстве целиком (galleryWork/work.js): сеть → хранилище → расшифровка → разбор → склейка. Браузера в node нет:
// fetch, createImageBitmap и OffscreenCanvas — подделки, холст записывает, что и куда на нём нарисовали. Картинки синтетические:
// «PNG» — подпись, IHDR с размером и метка

const enc = new TextEncoder();
const dec = new TextDecoder();
// Синтетический PNG: 16 байт PNG_HEAD, ширина и высота (IHDR), метка
function png(w, h, tag) {
  const u = new Uint8Array(24 + tag.length);
  u.set(PNG_HEAD);
  const dv = new DataView(u.buffer);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  u.set(enc.encode(tag), 24);
  return u;
}
// Зашифрованный RPG Maker MV: заголовок RPGM и XOR первых 16 байт с ключом игры
const KEY = '00112233445566778899aabbccddeeff';
function rpgmv(u) {
  const out = new Uint8Array(16 + u.length);
  out.set([0x52, 0x50, 0x47, 0x4d, 0x56, 0, 0, 0, 0, 3, 1]);
  out.set(u, 16);
  const k = KEY.match(/../g).map((x) => parseInt(x, 16));
  for (let i = 0; i < 16; i++) out[16 + i] ^= k[i];
  return out;
}

class FakeBitmap {
  constructor(w, h, tag, from = null) { Object.assign(this, { width: w, height: h, tag, from, closed: false }); }
  close() { this.closed = true; }
}
const decodes = [];
globalThis.createImageBitmap = async (src, ...rest) => {
  if (src instanceof Blob) {
    const u = new Uint8Array(await src.arrayBuffer());
    const dv = new DataView(u.buffer);
    const opts = rest[0] || {};
    decodes.push({ type: src.type, opts });
    if (u[0] !== 0x89) throw new Error('не картинка');
    const w = opts.resizeWidth || dv.getUint32(16), h = opts.resizeHeight || dv.getUint32(20);
    return new FakeBitmap(w, h, dec.decode(u.subarray(24)));
  }
  if (src instanceof FakeBitmap) { const [sx, sy, sw, sh] = rest; return new FakeBitmap(sw, sh, src.tag, { crop: [sx, sy, sw, sh] }); }
  if (src instanceof FakeCanvas) return new FakeBitmap(src.width, src.height, 'canvas', { ops: src.ops });
  throw new Error('чужой источник');
};
const encodes = [];
// Чтения точек холста (склейка целиком → BMP): размер и что на холсте нарисовали
const reads = [];
class FakeCanvas {
  constructor(w, h) { this.width = w; this.height = h; this.ops = []; this.tag = 'canvas'; this.from = { ops: this.ops }; }
  getContext() {
    const c = this;
    const ctx = {
      globalAlpha: 1, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', fillStyle: '',
      fillRect: (...a) => c.ops.push(['fill', ctx.fillStyle, ...a]),
      translate: (...a) => c.ops.push(['translate', ...a]),
      setTransform: () => {},
      set globalCompositeOperation(v) { ctx.op = v; },
      drawImage: (img, ...a) => c.ops.push(['draw', img.tag, img.from?.crop || img.from?.ops || null, ...a, ctx.globalAlpha, ctx.imageSmoothingEnabled, ...(ctx.op && ctx.op !== 'source-over' ? [ctx.op] : [])]),
      getImageData: (x, y, w, h) => { reads.push({ w, h, ops: c.ops }); return { data: new Uint8ClampedArray(w * h * 4).fill(7) }; },
    };
    return ctx;
  }
  async convertToBlob({ type }) { encodes.push(type); return new Blob([JSON.stringify({ w: this.width, h: this.height, ops: this.ops })], { type }); }
  transferToImageBitmap() { return new FakeBitmap(this.width, this.height, 'frame', { ops: this.ops }); }
}
globalThis.OffscreenCanvas = FakeCanvas;

// Сервер: /raw — файлы как на диске, /frames — рецепты. Считаем запросы и сколько их идёт сразу
const disk = new Map();
const recipes = {};
const net = { log: [], now: 0, max: 0 };
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url, 'http://lan');
  net.log.push(`${init.method || 'GET'} ${u.pathname}${u.search}`);
  net.now++;
  net.max = Math.max(net.max, net.now);
  try {
    await new Promise((r) => setTimeout(r, 3));
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (u.pathname.endsWith('/raw')) {
      const f = disk.get(u.searchParams.get('f'));
      return f ? new Response(f, { headers: { 'content-type': 'application/octet-stream' } }) : new Response('нет', { status: 404 });
    }
    if (u.pathname.endsWith('/frames')) {
      const { files } = JSON.parse(init.body);
      return new Response(JSON.stringify({ frames: Object.fromEntries(files.map((r) => [r, recipes[r] ?? null])) }), { headers: { 'content-type': 'application/json' } });
    }
    return new Response('?', { status: 500 });
  } finally {
    net.now--;
  }
};

// База в памяти; metas отдаёт учёт — так её можно открыть заново, как IndexedDB после перезагрузки страницы
function memoryBackend() {
  const files = new Map(), meta = new Map();
  return {
    files, meta,
    async open() {}, async metas() { return [...meta].map(([key, m]) => ({ ...m, key })); },
    async get(k) { return files.get(k); },
    async put(k, v, m) { files.set(k, structuredClone(v)); meta.set(k, m); },
    async del(keys) { for (const k of keys) { files.delete(k); meta.delete(k); } },
    async touch() {},
  };
}
const memoryStore = (backend = memoryBackend()) => createStore({ budget: 50 * 1024 * 1024, backend });
// Записи и уборка хранилища идут по одной: пустая уборка встаёт за всеми и решается, когда они дошли до базы
const settled = (st) => st.dropOther('\u0000', '');

disk.set('img/pictures/bg.png', png(816, 624, 'bg'));
disk.set('img/pictures/fig.rpgmvp', rpgmv(png(301, 403, 'fig')));
disk.set('img/pictures/sheet.png', png(404, 120, 'sheet'));
disk.set('img/characters/sprite.png', png(288, 256, 'sprite'));
const SCREEN = { w: 816, h: 624 };
recipes['@cg/r1'] = { screen: SCREEN, layers: [
  { rel: 'img/pictures/bg.png', x: 0, y: 0 },
  { rel: 'img/pictures/fig.rpgmvp', o: 1, x: 408, y: 312, zx: -150, zy: 50, op: 128 },
  { rel: 'img/pictures/gone.png', x: 5, y: 5 },
  { rel: 'img/pictures/sheet.png', cell: { n: 4, i: 2, dir: 'h' }, x: 50, y: 60 },
] };
recipes['@cg/sprite'] = { screen: SCREEN, layers: [{ rel: 'img/characters/sprite.png', cell: { n: 96, i: 13, dir: 'g12x8k3' }, crop: [0, 0, 72, 96] }] };
recipes['@cg/nofloor'] = { screen: SCREEN, layers: [{ rel: '@floor/room.png', zx: 100, zy: 100 }, { rel: 'img/pictures/bg.png' }] };
recipes['@cg/empty'] = { screen: SCREEN, layers: [{ rel: 'img/pictures/gone.png' }, { rel: 'img/movies/a.webm' }] };
recipes['@cg/huge'] = { screen: { w: 4100, h: 4100 }, layers: [{ rel: 'img/pictures/bg.png' }] };
recipes['@cg/many'] = { screen: SCREEN, layers: Array.from({ length: 14 }, (_, i) => ({ rel: `img/pictures/m${i}.png`, x: i })) };
for (let i = 0; i < 14; i++) disk.set(`img/pictures/m${i}.png`, png(10 + i, 10, `m${i}`));

const job = (rel, more = {}) => ({ game: 'Game', v: '1733800000000', crypt: KEY, rel, ...more });
const opsOf = (buf) => JSON.parse(dec.decode(buf));

test('BMP склейки: заголовок, строки снизу вверх с выравниванием до 4 байт, порядок синий-зелёный-красный', () => {
  // 3×2: верхняя строка — красный, зелёный, синий; нижняя — белый, чёрный, серый (альфа любая — не пишется)
  const rgba = new Uint8Array([255, 0, 0, 9, 0, 255, 0, 9, 0, 0, 255, 9, 255, 255, 255, 0, 0, 0, 0, 0, 128, 128, 128, 0]);
  const b = bmpOf(rgba, 3, 2);
  const dv = new DataView(b.buffer);
  assert.equal(dec.decode(b.subarray(0, 2)), 'BM');
  assert.equal(b.length, 54 + 12 * 2);
  assert.deepEqual([dv.getUint32(2, true), dv.getUint32(10, true), dv.getUint32(14, true)], [78, 54, 40]);
  assert.deepEqual([dv.getInt32(18, true), dv.getInt32(22, true), dv.getUint16(26, true), dv.getUint16(28, true), dv.getUint32(30, true), dv.getUint32(34, true)], [3, 2, 1, 24, 0, 24]);
  // Первая в файле — нижняя строка, в конце строки 3 байта выравнивания
  assert.deepEqual([...b.subarray(54, 66)], [255, 255, 255, 0, 0, 0, 128, 128, 128, 0, 0, 0]);
  assert.deepEqual([...b.subarray(66, 78)], [0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0, 0]);
});

test('склейка: чёрный экран, слои по порядку с размером, центром и непрозрачностью, как у сервера; слоя нет у сервера — пропущен', async () => {
  const work = createWork({ store: memoryStore() });
  const e0 = encodes.length;
  const out = await work.still(job('@cg/r1'));
  // Склейка — BMP без сжатия из точек холста, а не PNG от холста
  assert.equal(out.type, 'image/bmp');
  const dv = new DataView(out.buf.buffer, out.buf.byteOffset);
  assert.deepEqual([dv.getInt32(18, true), dv.getInt32(22, true)], [816, 624]);
  assert.equal(out.buf.length, 54 + 816 * 3 * 624);
  assert.equal(encodes.length, e0, 'холст не кодировался');
  const { w, h, ops } = reads.at(-1);
  assert.deepEqual([w, h], [816, 624]);
  assert.deepEqual(ops[0], ['fill', '#000', 0, 0, 816, 624]);
  const draws = ops.filter((o) => o[0] === 'draw');
  // Фон 816×624 — без масштаба; фигура 301×403: 150 % и 50 % → 450×200 (чётные стороны), центр в 408,312, op 128 → 0.502;
  // кадр листа 4 в ряд: третий кусок 101×120 из 404×120, при 100 % — 100×120 (нечётная сторона сжата на точку)
  assert.deepEqual(draws, [
    ['draw', 'bg', null, 0, 0, 816, 624, 1, true],
    ['draw', 'fig', null, 183, 212, 450, 200, 0.502, true],
    ['draw', 'sheet', [202, 0, 101, 120], 50, 60, 100, 120, 1, true],
  ]);
  assert.ok(net.log.some((l) => l.includes('gone.png')), 'пропущенный слой просили у сервера');
  // Файла нет — второй раз его не просим (кадры анимации с тем же пропавшим слоем)
  const asked = net.log.filter((l) => l.includes('gone.png')).length;
  recipes['@cg/r1b'] = { ...recipes['@cg/r1'], layers: [...recipes['@cg/r1'].layers, { rel: 'img/pictures/bg.png', x: 1 }] };
  await work.frame(job('@cg/r1b'));
  assert.equal(net.log.filter((l) => l.includes('gone.png')).length, asked);
});

test('склейка: слой с режимом наложения — своей операцией холста, слой после него и чужое число — обычные', async () => {
  const at = (rel, extra) => ({ rel: `img/pictures/${rel}.png`, ...extra });
  recipes['@cg/blend'] = { screen: SCREEN, layers: [at('bg'), at('m0', { b: 2, op: 128 }), at('m1', { b: 1 }), at('m2', { b: 3 }), at('m3'), at('m4', { b: 30 })] };
  await createWork({ store: null }).still(job('@cg/blend'));
  assert.deepEqual(reads.at(-1).ops.filter((o) => o[0] === 'draw').map((o) => [o[1], o[9]]), [['bg', undefined], ['m0', 'multiply'], ['m1', 'lighter'], ['m2', 'screen'], ['m3', undefined], ['m4', undefined]]);
});

test('склейка больше BLINK_BMP_PX — PNG вне WebKit и на телефоне сверх PHONE_BMP_PX, меньше — BMP везде', async () => {
  recipes['@cg/big'] = { screen: { w: 2560, h: 1440 }, layers: [{ rel: 'img/pictures/bg.png' }] };
  recipes['@cg/uhd'] = { screen: { w: 3840, h: 2160 }, layers: [{ rel: 'img/pictures/bg.png' }] };
  const e0 = encodes.length;
  // Chromium и Firefox (оба не WebKit): большая — PNG, небольшая — BMP
  const big = await createWork({ store: null }).still(job('@cg/big'));
  assert.equal(big.type, 'image/png');
  assert.deepEqual(encodes.slice(e0), ['image/png']);
  assert.equal((await createWork({ store: null }).still(job('@cg/r1'))).type, 'image/bmp');
  // WebKit на компьютере — BMP любого размера; на телефоне — до PHONE_BMP_PX (2560×1440 влезает, 4K — PNG)
  assert.equal((await createWork({ store: null, webkit: true }).still(job('@cg/uhd'))).type, 'image/bmp');
  assert.equal((await createWork({ store: null, webkit: true, phone: true }).still(job('@cg/big'))).type, 'image/bmp');
  assert.equal((await createWork({ store: null, webkit: true, phone: true }).still(job('@cg/uhd'))).type, 'image/png');
  assert.equal(encodes.length, e0 + 2);
});

test('bmpFits: порог по точкам и устройству', () => {
  assert.equal(bmpFits({}, 1920, 1200), true);
  assert.equal(bmpFits({}, 1920, 1201), false);
  assert.equal(bmpFits({ webkit: true }, 3840, 2160), true);
  assert.equal(bmpFits({ webkit: true, phone: true }, 2560, 1600), true);
  assert.equal(bmpFits({ webkit: true, phone: true }, 2560, 1601), false);
});

test('второй раз — из хранилища, без /raw и /frames; файл игры — расшифрованный оригинал', async () => {
  const work = createWork({ store: memoryStore() });
  const first = await work.still(job('@cg/r1'));
  const before = net.log.length;
  const again = await work.still(job('@cg/r1'));
  assert.equal(net.log.length, before);
  assert.deepEqual(again.buf, first.buf);
  const fig = await work.still(job('img/pictures/fig.rpgmvp'));
  assert.equal(fig.type, 'image/png');
  assert.deepEqual([...fig.buf], [...png(301, 403, 'fig')]);
  const n = net.log.length;
  await work.still(job('img/pictures/fig.rpgmvp'));
  assert.equal(net.log.length, n, 'файл — тоже из хранилища');
  // Без версии хранилище не трогаем
  const m = net.log.length;
  await work.still(job('img/pictures/fig.rpgmvp', { v: '' }));
  assert.ok(net.log.length > m);
});

test('сетка листа персонажа: клетка 24×32 по рядам, ×3 ближайшим соседом, окно врезки первого слоя', async () => {
  const work = createWork({ store: null });
  const bmp = await work.frame(job('@cg/sprite'));
  assert.equal(bmp.width, 72);
  assert.equal(bmp.height, 96);
  const ops = bmp.from.ops;
  assert.deepEqual(ops[0], ['fill', '#000', 0, 0, 72, 96]);
  assert.deepEqual(ops[1], ['translate', -0, -0]);
  const [, tag, from, x, y, w, h, alpha] = ops[2];
  assert.equal(tag, 'frame');
  // Увеличение клетки: из листа кусок 13-й клетки (столбец 1, ряд 1), без сглаживания
  const up = from.find((o) => o[0] === 'draw');
  assert.deepEqual(up, ['draw', 'sprite', null, 24, 32, 24, 32, 0, 0, 72, 96, 1, false]);
  assert.deepEqual([x, y, w, h, alpha], [0, 0, 72, 96, 1]);
});

test('кадр анимации — ImageBitmap без перекодирования; лист разбирается один раз на все кадры', async () => {
  const work = createWork({ store: null });
  const n0 = encodes.length;
  const d0 = decodes.length;
  for (let i = 0; i < 4; i++) {
    recipes[`@cg/sheet${i}`] = { screen: SCREEN, layers: [{ rel: 'img/pictures/bg.png' }, { rel: 'img/pictures/sheet.png', cell: { n: 4, i, dir: 'h' } }] };
    const bmp = await work.frame(job(`@cg/sheet${i}`));
    assert.equal(bmp.tag, 'frame');
    assert.deepEqual(bmp.from.ops.at(-1).slice(1, 3), ['sheet', [i * 101, 0, 101, 120]]);
  }
  assert.equal(encodes.length, n0, 'кадры не кодируются в файл');
  assert.equal(decodes.length - d0, 2, 'фон и лист — по одному разбору');
});

test('нет пола или ни одного слоя — отказ (покажет сервер); 404 у файла — отказ с missing', async () => {
  const work = createWork({ store: null });
  await assert.rejects(work.still(job('@cg/nofloor')), (e) => e.missing === true);
  await assert.rejects(work.still(job('@cg/empty')), /ни одного слоя/);
  await assert.rejects(work.still(job('@cg/unknown')), /нет рецепта/);
  await assert.rejects(work.still(job('img/pictures/gone.png')), (e) => e.missing === true);
  // Не расшифровалось (чужой ключ ART, мусор) — не картинка
  disk.set('img/pictures/junk.png', new Uint8Array([1, 2, 3, 4, 5, 6]));
  await assert.rejects(work.still(job('img/pictures/junk.png')), /не картинка/);
});

test('iPhone: холст больше 16 777 216 точек — отказ; на компьютере тот же кадр склеивается', async () => {
  await assert.rejects(createWork({ store: null, appleTouch: true, phone: true }).frame(job('@cg/huge')), /больше холста/);
  const bmp = await createWork({ store: null }).frame(job('@cg/huge'));
  assert.equal(bmp.width, 4100);
});

test('сеть: не больше 6 запросов сразу; отмена — AbortError', async () => {
  const work = createWork({ store: null });
  net.max = 0;
  await work.still(job('@cg/many'));
  assert.ok(net.max <= NET_MAX, `сразу ${net.max}`);
  assert.ok(net.max >= 2);
  const ctl = new AbortController();
  recipes['@cg/many2'] = { screen: SCREEN, layers: Array.from({ length: 14 }, (_, i) => ({ rel: `img/pictures/m${i}.png`, x: i + 1, y: 3 })) };
  const p = createWork({ store: null }).still(job('@cg/many2'), ctl.signal);
  setTimeout(() => ctl.abort(), 5);
  await assert.rejects(p, (e) => e.name === 'AbortError');
});

test('миниатюра: не шире 360, высота чётная, как у сервера; PNG разбирается сразу уменьшенным', async () => {
  const work = createWork({ store: memoryStore() });
  const out = await work.tile(job('img/pictures/bg.png'));
  assert.equal(out.type, 'image/webp');
  const t = thumbSize(816, 624);
  const { w, h, ops } = opsOf(out.buf);
  assert.deepEqual([w, h], [t.w, t.h]);
  assert.deepEqual(ops.at(-1).slice(3, 7), [0, 0, t.w, t.h]);
  assert.equal(decodes.at(-1).opts.resizeWidth, t.w);
  const cg = await work.tile(job('@cg/r1'));
  assert.deepEqual(opsOf(cg.buf).ops.at(-1).slice(1, 2), ['canvas']);
});

test('рецепты: кадры одного мгновения — одним запросом', async () => {
  const work = createWork({ store: null });
  for (let i = 0; i < 30; i++) recipes[`@cg/b${i}`] = { screen: SCREEN, layers: [{ rel: 'img/pictures/bg.png' }] };
  const n = net.log.filter((l) => l.startsWith('POST')).length;
  const got = await work.recipes({ game: 'Game', v: '2', files: [...Array.from({ length: 30 }, (_, i) => `@cg/b${i}`), 'img/pictures/bg.png'] });
  assert.equal(got, 30);
  assert.equal(net.log.filter((l) => l.startsWith('POST')).length - n, 1);
});

test('склеек сразу — не больше COMPOSE_MAX: плитки сетки не закрепляют слои всех кадров разом (телефон — 2)', async () => {
  for (let i = 0; i < 8; i++) {
    disk.set(`img/pictures/t${i}.png`, png(64, 48, `t${i}`));
    recipes[`@cg/t${i}`] = { screen: SCREEN, layers: [{ rel: `img/pictures/t${i}.png` }] };
  }
  const files = Array.from({ length: 8 }, (_, i) => `@cg/t${i}`);
  for (const [phone, max] of [[true, COMPOSE_MAX.phone], [false, COMPOSE_MAX.desktop]]) {
    const work = createWork({ store: null, phone });
    await work.recipes({ ...job(''), files });
    net.max = 0;
    const tiles = await Promise.all(files.map((f) => work.tile(job(f))));
    assert.equal(tiles.length, 8);
    // Слой у каждой склейки один, свой: запросов к /raw сразу — столько же, сколько склеек
    assert.equal(net.max, max, `телефон: ${phone}`);
  }
  // Ждущая в очереди склейка уходит по отмене, не начавшись
  const work = createWork({ store: null, phone: true });
  const ctl = new AbortController();
  const busy = files.slice(0, 2).map((f) => work.still(job(f, { v: '3' })));
  const queued = work.still(job('@cg/t7', { v: '3' }), ctl.signal);
  ctl.abort();
  await assert.rejects(queued, (e) => e.name === 'AbortError');
  await Promise.all(busy);
});

// --- Версия «<файлы>~<склейки>»: пересборка без смены файлов не стирает их из хранилища ---

test('новая версия склеек при тех же файлах — /raw ноль, склейка заново по рецепту; новые файлы — /raw снова', async () => {
  recipes['@cg/keep'] = { screen: SCREEN, layers: [{ rel: 'img/pictures/bg.png' }, { rel: 'img/pictures/fig.rpgmvp', x: 400, y: 300, o: 1 }] };
  const be = memoryBackend();
  const of = (v, rel) => ({ game: 'Keep', v, crypt: KEY, rel });
  const asked = (from) => {
    const log = net.log.slice(from);
    return { raw: log.filter((l) => l.startsWith('GET /api/gallery/Keep/raw')), frames: log.filter((l) => l.startsWith('POST /api/gallery/Keep/frames')).length };
  };
  // Первая страница: версия B~p1 — склейка и файл целиком
  const st1 = memoryStore(be);
  const w1 = createWork({ store: st1 });
  let from = net.log.length;
  await w1.still(of('B~p1', '@cg/keep'));
  await w1.still(of('B~p1', 'img/pictures/fig.rpgmvp'));
  await settled(st1);
  const first = asked(from);
  assert.ok(first.raw.length >= 2 && first.frames === 1);
  // Адрес /raw — с версией файлов, не с версией целиком: у сервера он тот же и после пересборки (год в кэше)
  assert.ok(first.raw.every((l) => l.endsWith('&v=B')), first.raw.join('\n'));
  assert.ok(be.files.has('raw:Keep:B:img/pictures/fig.rpgmvp') && be.files.has(`cg:Keep:B~p1~${DRAW_RULES}:@cg/keep`));
  // Перезагрузка, пересборка без смены файлов (B~p2): файлы — из хранилища, склейка — по новому рецепту, прежняя склейка ушла
  const st2 = memoryStore(be);
  const w2 = createWork({ store: st2 });
  from = net.log.length;
  const again = await w2.still(of('B~p2', '@cg/keep'));
  assert.equal(again.type, 'image/bmp');
  await w2.still(of('B~p2', 'img/pictures/fig.rpgmvp'));
  await settled(st2);
  assert.deepEqual(asked(from), { raw: [], frames: 1 });
  assert.ok(be.files.has('raw:Keep:B:img/pictures/fig.rpgmvp'));
  assert.equal(be.files.has(`cg:Keep:B~p1~${DRAW_RULES}:@cg/keep`), false);
  assert.ok(be.files.has(`cg:Keep:B~p2~${DRAW_RULES}:@cg/keep`));
  // Игру обновили (C~p2): файлы — заново, прежние ушли
  const st3 = memoryStore(be);
  const w3 = createWork({ store: st3 });
  from = net.log.length;
  await w3.still(of('C~p2', '@cg/keep'));
  await settled(st3);
  assert.ok(asked(from).raw.length >= 2);
  assert.equal([...be.files.keys()].some((k) => k.includes(':B:') || k.includes(':B~')), false);
});

test('кадр и плитка от вкладки с прежними правилами рисования: новый код их не берёт и убирает, файлы игры остаются', async () => {
  recipes['@cg/old'] = { screen: SCREEN, layers: [{ rel: 'img/pictures/bg.png' }, { rel: 'img/pictures/fig.rpgmvp', b: 2 }] };
  const be = memoryBackend();
  const st1 = memoryStore(be);
  const before = createWork({ store: st1 });
  for (const f of ['bg.png', 'fig.rpgmvp']) await before.still(job(`img/pictures/${f}`, { v: 'B~p1' }));
  // Старая вкладка кладёт под ту же версию сервера, без номера правил; прошлый номер правил — то же самое
  const buf = () => new Uint8Array([1, 2, 3]).buffer;
  for (const v of ['B~p1', `B~p1~${DRAW_RULES - 1}`]) for (const kind of ['cg', 'tile']) await st1.put(`${kind}:Game:${v}:@cg/old`, { buf: buf(), type: 'image/png' }, { game: 'Game', v });
  const st2 = memoryStore(be);
  const work = createWork({ store: st2 });
  const from = net.log.length;
  assert.equal((await work.still(job('@cg/old', { v: 'B~p1' }))).type, 'image/bmp', 'склеен заново');
  assert.equal((await work.tile(job('@cg/old', { v: 'B~p1' }))).type, 'image/webp');
  await settled(st2);
  assert.equal(net.log.slice(from).some((l) => l.includes('/raw')), false, 'файлы игры — из хранилища');
  assert.deepEqual([...be.files.keys()].filter((k) => k.includes('@cg/old')).sort(), ['cg', 'tile'].map((kind) => `${kind}:Game:B~p1~${DRAW_RULES}:@cg/old`));
});

test('рецепт без пола (partial) — кадр не в хранилище и рецепт не в памяти: второй раз — склейка заново', async () => {
  recipes['@cg/part'] = { screen: SCREEN, partial: true, layers: [{ rel: 'img/pictures/bg.png' }] };
  const be = memoryBackend();
  const st = memoryStore(be);
  const work = createWork({ store: st });
  const posts = () => net.log.filter((l) => l.startsWith('POST')).length;
  const p0 = posts(), r0 = reads.length;
  await work.still(job('@cg/part'));
  await work.tile(job('@cg/part'));
  await settled(st);
  assert.equal([...be.files.keys()].some((k) => k.includes('@cg/part')), false, 'ни кадра, ни плитки');
  assert.ok(be.files.has('raw:Game:1733800000000:img/pictures/bg.png'), 'слой — файл игры — лежит');
  await work.still(job('@cg/part'));
  assert.equal(reads.length - r0, 2, 'склеен дважды');
  assert.equal(posts() - p0, 3, 'рецепт спрошен заново');
});

test('сбой сети и отказ картинки — разное: обрыв и 5xx помечены net (их повторяют), 404 и «не картинка» — нет', async () => {
  const real = globalThis.fetch;
  const work = createWork({ store: null });
  const why = async (reply, rel) => {
    globalThis.fetch = async () => reply();
    return work.still(job(rel)).then(() => 'вышло', (e) => `${e.net ? 'net' : ''}${e.missing ? 'missing' : ''}`);
  };
  try {
    assert.equal(await why(() => { throw new TypeError('Failed to fetch'); }, 'img/net1.png'), 'net');
    assert.equal(await why(() => new Response('', { status: 503 }), 'img/net2.png'), 'net');
    assert.equal(await why(() => new Response(new ReadableStream({ start(c) { c.error(new TypeError('обрыв')); } })), 'img/net3.png'), 'net');
    assert.equal(await why(() => new Response('', { status: 404 }), 'img/net4.png'), 'missing');
    assert.equal(await why(() => new Response('', { status: 403 }), 'img/net5.png'), '');
    assert.equal(await why(() => new Response('не картинка'), 'img/net6.png'), '');
    // Рецепт склейки не пришёл — тоже сеть
    assert.equal(await why(() => { throw new TypeError('Failed to fetch'); }, '@cg/net'), 'net');
  } finally {
    globalThis.fetch = real;
  }
});
