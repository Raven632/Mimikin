const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runList, composeFrames, analyze, floorBans, levelFloors } = require('./galleryScenes.js');

// Чистые функции разбора сцен для работы «CG поверх карты» (runList, composeFrames, analyze): маленькие списки команд
// без игры на диске
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, ind = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], ind);
const say = (text, ind = 0) => [c(101, ['', 0, 0, 2, ''], ind), c(401, [text], ind)];
const names = (f) => f.pics.map((p) => p.name).join('+');

// --- «стереть картинки с…по» плагином ---
// Glass Gates: страница сайта (картинки 1–3), «купить» → DarkPlasma_ErasePictures 1…100 и CG
const site = [show(1, 'site/page'), show(2, 'site/buy'), show(3, 'site/seller')];
const ces = [null, null, null, null, null, { id: 5, list: [...site, c(0)] }];
const erase = (args) => c(357, ['DarkPlasma_ErasePictures', 'erasePictures', 'ピクチャの消去', args]);

test('стереть картинки с…по: каждый номер диапазона, пустой край — 1 и 100, без диапазона — не стирает', () => {
  const run = (args) => runList([...site, show(150, 'hud'), erase(args), show(4, 'cg/a'), ...say('…'), c(0)], ces).frames.map(names);
  assert.deepStrictEqual(run({ start: '1', end: '100' }), ['cg/a+hud']);
  assert.deepStrictEqual(run({ start: '2', end: '3' }), ['site/page+cg/a+hud']);
  assert.deepStrictEqual(run({ start: '', end: '' }), ['cg/a+hud']);
  // «clearPictures» у PictureMessage — портреты окна, номеров нет: экран тот же
  const msg = runList([...site, c(357, ['PictureMessage', 'clearPictures', '', { targetPosition: '-1' }]), ...say('…'), c(0)], ces).frames.map(names);
  assert.deepStrictEqual(msg, ['site/page+site/buy+site/seller']);
});

// Ветку, что кончается «Прервать событие» (115), пробовали считать тупиком (после неё — экран до развилки): в других играх
// так терялись сцены и всплывали кадры боя, правило убрано — обход прежний
test('ветка с выходом (115) — обход как раньше: дальше сцена идёт с тем, что положила ветка', () => {
  const frames = runList([show(1, 'cg/a'), c(111, [7, 2000, 2]), show(2, 'site/page', 1), ...say('No money', 1), c(117, [5], 1), c(115, [], 1), c(0, [], 1), c(412), show(3, 'cg/b'), ...say('Bought', 0), c(0)], ces).frames.map(names);
  // Сайт (общее событие 5) из ветки остался на экране, CG «b» легла на его третий номер — как и без правила тупика
  assert.deepStrictEqual(frames, ['cg/a+site/page', 'site/page+site/buy+cg/b']);
});

// --- Пол из карты в analyze: кадрировка, врезки, говорящие, одна камера — пол у всех кадров или ни у одного ---
// Источники с камерой (at), кадры — прозрачные CG (partial) на экране 1000×600; файл по умолчанию во весь экран
const floorRun = (events, { size = () => ({ w: 1000, h: 600 }), box = () => null, figure = () => 'ok' } = {}) => {
  const kinds = {};
  const sources = events.map((ev, i) => {
    const list = [];
    for (const [name, x = 0, y = 0, zx = 100] of ev) { kinds[name] = 'cg'; list.push(c(231, [1, name, 0, 0, x, y, zx, zx, 255, 0]), ...say(name)); }
    list.push(c(0));
    return { id: `m1e${i + 1}p0`, name: `m1e${i + 1}p0`, where: '', at: { map: 3, x: 5, y: 6, how: 'A' }, list };
  });
  const out = analyze(sources, [], (n) => kinds[n] || null, () => true, Object.keys(kinds), [], () => false, null,
    { screen: { w: 1000, h: 600 }, sizeOf: size, figure: Object.assign(figure, { box }), floorOf: (cam) => ({ key: `k${cam.map}`, map: { id: cam.map } }) });
  return out.groups.map((g) => g.finished.map((x) => (x.layers ? x.layers.map((l) => l.name).join('+') : x.name) + (x.floor ? '@floor' : '')));
};

test('analyze: картинка с полом, которую экран режет, — прежний целый файл без пола; пол либо у всех кадров камеры, либо ни у одного', () => {
  // Обе на экране — оба кадра с полом
  assert.deepStrictEqual(floorRun([[['a1'], ['a2']]]), [['a1@floor', 'a2@floor']]);
  // Вторую сдвинули так, что видно 40 %: ей пола нет, а за ней и первой (одна камера в событии) — кадры как раньше, целые файлы
  assert.deepStrictEqual(floorRun([[['b1'], ['b2', -600]]]), [['b1', 'b2']]);
  // Непрозрачная рамка (по замеру) осталась на экране, срезан пустой край холста — пол есть
  assert.deepStrictEqual(floorRun([[['c1'], ['c2', -600]]], { box: (n) => (n === 'c2' ? [0.7, 0, 1, 1] : null) }), [['c1@floor', 'c2@floor']]);
  // Фигура больше экрана вдвое при 100 % (файл 2000 точек): видно 25 % — без пола; при 50 % ложится ровно — с полом
  const big = { size: () => ({ w: 2000, h: 1200 }) };
  assert.deepStrictEqual(floorRun([[['d1'], ['d2']]], big), [['d1', 'd2']]);
  assert.deepStrictEqual(floorRun([[['d1', 0, 0, 50], ['d2', 0, 0, 50]]], big), [['d1@floor', 'd2@floor']]);
  // Другая камера — другое событие: пол в нём не зависит от соседнего
  assert.deepStrictEqual(floorRun([[['e1'], ['e2', -600]], [['f1'], ['f2']]]), [['e1', 'e2'], ['f1@floor', 'f2@floor']]);
});

test('analyze: врезка по имени, бюст и стоячая поза по имени, замер «panel» — без пола', () => {
  assert.deepStrictEqual(floorRun([[['g1'], ['scene/Cut-in_hand2']]]), [['g1', 'scene/Cut-in_hand2']]);
  // Бюст и стоячая поза по имени («countess_bu03», «countess_st04») — портрет героя: пола нет; «study» и «stage» — не они
  assert.deepStrictEqual(floorRun([[['countess_bu03'], ['countess_st04']]]), [['countess_bu03', 'countess_st04']]);
  assert.deepStrictEqual(floorRun([[['hero_study'], ['hero_stage']]]), [['hero_study@floor', 'hero_stage@floor']]);
  // Замер сказал: фигура — врезка или экран (panel) — без пола
  assert.deepStrictEqual(floorRun([[['h1'], ['h2']]], { figure: (n) => (n === 'h2' ? 'panel' : 'ok') }), [['h1', 'h2']]);
});

// --- Копии одной сцены отдельно не считаем: правило «копии по картинкам и репликам» убрано — оно делало CG-сценами
// разговоры со стоячими картинками и экраны мини-игр в других играх ---
test('analyze: копии одной последовательности CG считаются по отдельности: больше CG_REUSE — картинки общие, как и было', () => {
  const cgs = ['car/1', 'car/2', 'car/3', 'car/4', 'car/5', 'car/6'];
  const kinds = Object.fromEntries(cgs.map((n) => [n, 'cg']));
  const picKind = (n) => kinds[n] || null;
  const ev = (id) => ({ id, name: id, where: '', list: [...cgs.flatMap((n) => [show(1, n), ...say(n)]), c(0)] });
  const run = (ids) => analyze(ids.map(ev), [], picKind, () => false, Object.keys(kinds), [], () => false, null, {});
  const three = run(['ce48', 'ce49', 'm30e1p0']);
  assert.deepStrictEqual([three.uses.get('car/1'), three.groups.length], [3, 3]);
  const four = run(['ce48', 'ce49', 'm30e1p0', 'm31e2p0']);
  assert.deepStrictEqual([four.uses.get('car/1'), four.groups.length], [4, 0]);
});

// --- Камера бумажного прогона — карта, клетка игрока, прокрутка, тон, затемнение в каждом кадре ---
const { scanList, placeSources, scriptOf, floorCam } = require('./galleryScenes.js');
const tr = (map, x, y, ind = 0) => c(201, [0, map, x, y, 2, 0], ind);
const camOf = (f) => (f.cam ? [f.cam.map, f.cam.x, f.cam.y, f.cam.how] : null);

test('камера прогона: перенос, затемнение, тон, прокрутка, маршрут игрока; кадры делятся по карте, а не по клетке', () => {
  const one = runList([tr(4, 9, 11), c(221), c(222), show(1, 'fig'), ...say('…'), c(0)], []);
  assert.deepStrictEqual([camOf(one.frames[0]), !!one.frames[0].cam.dark], [[4, 9, 11, 'A'], false]);
  // Место от сборки (env.at) — начальная камера
  assert.deepStrictEqual(camOf(runList([show(1, 'fig'), ...say('…'), c(0)], [], null, { at: { map: 3, x: 5, y: 6, how: 'A-' } }).frames[0]), [3, 5, 6, 'A-']);
  // Прокрутка вниз на 3, тон, шаги игрока (вниз, вниз, вправо)
  const moved = runList([tr(4, 9, 11), c(204, [2, 3, 4, false]), c(223, [[-68, -68, 0, 68], 60, false]), c(205, [-1, { list: [{ code: 1 }, { code: 1 }, { code: 3 }, { code: 0 }], repeat: false, skippable: false, wait: true }]),
    show(1, 'fig'), ...say('…'), c(0)], []).frames[0].cam;
  assert.deepStrictEqual([moved.sy, moved.tone, moved.x, moved.y], [[3], [-68, -68, 0, 68], 10, 13]);
  // Случайный шаг и зум плагином — место неточное (B2); 203 для игрока — снова точное
  const rnd = (cmd) => runList([tr(4, 9, 11), cmd, show(1, 'fig'), ...say('…'), c(0)], []).frames[0].cam.how;
  assert.strictEqual(rnd(c(205, [-1, { list: [{ code: 9 }, { code: 0 }] }])), 'B2');
  assert.strictEqual(rnd(c(357, ['DP_MapZoom', 'startZoom', '', {}])), 'B2');
  assert.deepStrictEqual(camOf(runList([tr(4, 9, 11), c(205, [-1, { list: [{ code: 9 }, { code: 0 }] }]), c(203, [-1, 0, 2, 3, 2]), show(1, 'fig'), ...say('…'), c(0)], []).frames[0]), [4, 2, 3, 'A']);
  // Перенос по переменной, которой не знаем, — карты нет
  assert.strictEqual(runList([c(201, [1, 1, 2, 3, 2, 0]), show(1, 'fig'), ...say('…'), c(0)], []).frames[0].cam.map, null);
  // Камера кадры не делит (число кадров решает, разговор это или сцена): та же фигура после переноса — тот же кадр со своей
  // первой камерой. Картинка, оставшаяся с прежней карты после переноса (carry), пол не получает, пока сцена не покажет новую
  const split = runList([tr(4, 9, 11), show(1, 'fig'), ...say('a'), tr(5, 0, 0), ...say('b'), c(0)], []).frames;
  assert.deepStrictEqual(split.map((f) => [names(f), f.cam.map]), [['fig', 4]]);
  const carried = runList([show(1, 'fig'), ...say('a'), c(235, [1]), tr(5, 0, 0), show(2, 'fig2'), ...say('b'), tr(6, 1, 1), ...say('c'), c(0)], []).frames;
  assert.deepStrictEqual(carried.map((f) => [names(f), f.cam && f.cam.map, floorCam(f.cam)]), [['fig', undefined, false], ['fig2', 5, true]]);
  const left = runList([show(1, 'fig'), ...say('a'), tr(6, 1, 1), ...say('b'), c(0)], [], null, { at: { map: 3, x: 1, y: 1, how: 'A' } }).frames;
  assert.deepStrictEqual(left.map((f) => [f.cam.map, floorCam(f.cam)]), [[3, true]]);
  // В темноте снятый кадр с появлением экрана берёт его камеру
  const dark = runList([tr(4, 9, 11), c(221), show(1, 'fig'), c(230, [30]), c(222), ...say('…'), c(0)], []).frames;
  assert.deepStrictEqual([dark.length, !!dark[0].cam.dark], [1, false]);
  // Без карты тон кадры не делит: прежние кадры
  assert.strictEqual(runList([show(1, 'fig'), ...say('a'), c(223, [[-68, -68, 0, 0], 0, false]), ...say('b'), c(0)], []).frames.length, 1);
});

test('камера прогона: ветка-вариант с переносом камеру после себя не меняет', () => {
  // «Если» по неизвестному переключателю: главная ветка — первая с картинкой, другая (перенос на карту 9) — вариант
  const list = [tr(4, 9, 11), c(111, [0, 5, 0]), show(1, 'cg/a', 1), ...say('a', 1), c(0, [], 1), c(411), tr(9, 1, 1, 1), show(1, 'cg/b', 1), ...say('b', 1), c(0, [], 1), c(412),
    show(2, 'cg/c'), ...say('c'), c(0)];
  const frames = runList(list, []).frames;
  assert.ok(frames.some((f) => f.alt && f.cam.map === 9), JSON.stringify(frames.map((f) => [names(f), f.cam.map, !!f.alt])));
  assert.strictEqual(frames[frames.length - 1].cam.map, 4);
});

test('камера прогона: комнату после развилки по неизвестному решила ветка — место сомнительное (doubt); перенос после показа — нет', () => {
  const last = (list, ces = []) => { const f = runList(list, ces).frames; return f[f.length - 1]; };
  const where = (f) => [f.cam.map, !!f.cam.doubt];
  const cg = [show(1, 'cg/a'), ...say('a')];
  // «Если» по неизвестному переключателю: «иначе» с переносом на карту 9 не взято, а CG после развилки игра показывает при любой ветке
  assert.deepStrictEqual(where(last([tr(4, 9, 11), c(111, [0, 5, 0]), ...say('replay', 1), c(0, [], 1), c(411), tr(9, 1, 1, 1), c(0, [], 1), c(412), ...cg, c(0)])), [4, true]);
  // Тот же перенос после показа (проснулся дома) — комната кадра известна
  assert.deepStrictEqual(where(last([tr(4, 9, 11), ...cg, c(111, [0, 5, 0]), ...say('replay', 1), c(0, [], 1), c(411), tr(9, 1, 1, 1), c(0, [], 1), c(412), c(0)])), [4, false]);
  // Перенос в общем событии из угаданной ветки (Mirror Lake: «マップ設定» зовёт квест, что переносит в коридор) — комната угадана
  const ces = [null, null, null, null, null, null, null, { id: 7, list: [c(111, [0, 6, 0]), tr(21, 29, 14, 1), c(0, [], 1), c(412), c(0)] }];
  assert.deepStrictEqual(where(last([tr(79, 14, 16), c(117, [7]), ...cg, c(0)], ces)), [21, true]);
  // Не взятая ветка зовёт общее событие с переносом — тоже (главная — первая с картинкой, вторая идёт вариантом и камеру не меняет)
  assert.deepStrictEqual(where(last([tr(4, 9, 11), c(111, [0, 5, 0]), show(2, 'bg', 1), ...say('replay', 1), c(0, [], 1), c(411), c(117, [7], 1), c(0, [], 1), c(412), ...cg, c(0)], ces)), [4, true]);
  // Кадр внутри взятой ветки после её переноса бывает только с ним — его комната своя
  const inside = last([tr(4, 9, 11), c(111, [0, 5, 0]), tr(9, 1, 1, 1), show(1, 'cg/b', 1), ...say('b', 1), c(0, [], 1), c(412), c(0)]);
  assert.deepStrictEqual([names(inside), ...where(inside)], ['cg/b', 9, false]);
  // Условие известно (переключатель поставлен) — ветка не угадана; ветка, что кончает событие (115), и перенос на ту же карту — не в счёт
  assert.deepStrictEqual(where(last([tr(4, 9, 11), c(121, [5, 5, 0]), c(111, [0, 5, 0]), tr(9, 1, 1, 1), c(0, [], 1), c(412), ...cg, c(0)])), [9, false]);
  assert.deepStrictEqual(where(last([tr(4, 9, 11), c(111, [0, 5, 0]), ...say('no', 1), c(0, [], 1), c(411), tr(9, 1, 1, 1), c(115, [], 1), c(0, [], 1), c(412), ...cg, c(0)])), [4, false]);
  assert.deepStrictEqual(where(last([tr(4, 9, 11), c(111, [0, 5, 0]), ...say('no', 1), c(0, [], 1), c(411), tr(4, 2, 2, 1), c(0, [], 1), c(412), ...cg, c(0)])), [4, false]);
  // Сомнение держится до переноса вне развилок: дальше комната снова известна
  assert.deepStrictEqual(where(last([tr(4, 9, 11), c(111, [0, 5, 0]), ...say('replay', 1), c(0, [], 1), c(411), tr(9, 1, 1, 1), c(0, [], 1), c(412), tr(6, 3, 3), ...cg, c(0)])), [6, false]);
});

// --- Где стоит игрок, когда сцена не переносит его сама ---
const world = (maps, ces = {}, extra = {}) => {
  const bySw = new Map();
  for (const [id, ce] of Object.entries(ces)) if (ce.trigger && ce.sw) bySw.set(ce.sw, [...(bySw.get(ce.sw) || []), Number(id)]);
  const w = { maps: new Map(), ces: new Map(), troops: (extra.troops || []).map((l) => scanList(l, 0, bySw)), start: extra.start || null, dbCe: extra.dbCe || new Map(), sceneCes: new Set(Object.keys(ces).map(Number)) };
  for (const [id, m] of Object.entries(maps)) {
    w.maps.set(Number(id), { name: m.name || '', w: m.w || 30, h: m.h || 20, cells: m.cells || null,
      events: new Map((m.events || []).map((e) => [e.id, { x: e.x, y: e.y, pages: e.pages.map((p) => ({ trigger: p.trigger ?? 0, cond: p.cond || {}, image: !!p.image, scan: scanList(p.list || [], e.id, bySw) })) }])) });
  }
  for (const [id, ce] of Object.entries(ces)) w.ces.set(Number(id), { trigger: ce.trigger || 0, sw: ce.sw || 0, scan: scanList(ce.list || [], 0, bySw) });
  return w;
};
const place = (w, ids) => placeSources(ids.map((id) => ({ id })), w).map((s) => s.at || null);
const call = (n) => c(117, [n]);

test('места сцен: событие по кнопке, автозапуск от кнопки и от переноса, входы на карту, общие события по вызывающим', () => {
  const cells = (v) => Uint32Array.from({ length: 600 }, (_, i) => (i < 590 ? 7 : v));
  // Общее событие зовёт событие карты 3 в (5,6) — у сцены его клетка
  const w1 = world({ 3: { events: [{ id: 7, x: 5, y: 6, pages: [{ trigger: 0, image: true, list: [call(1)] }] }] } }, { 1: {} });
  assert.deepStrictEqual(place(w1, ['ce1']), [{ map: 3, x: 5, y: 6, how: 'A-' }]);
  // Комната воспоминаний (имя) отбрасывается; две разные комнаты — C; копии одной комнаты (≥ 90 % клеток) — одна
  const two = (name2, cells2) => world({ 3: { cells: cells(1), events: [{ id: 7, x: 5, y: 6, pages: [{ trigger: 0, image: true, list: [call(1)] }] }] },
    2: { name: name2, cells: cells2, events: [{ id: 1, x: 1, y: 1, pages: [{ trigger: 0, image: true, list: [call(1)] }] }] } }, { 1: {} });
  assert.deepStrictEqual(place(two('回想部屋', cells(2)), ['ce1']), [{ map: 3, x: 5, y: 6, how: 'A-' }]);
  assert.deepStrictEqual(place(two('Bedroom', Uint32Array.from({ length: 600 }, (_, i) => i)), ['ce1']), [{ how: 'C' }]);
  const copy = place(two('Bedroom (night)', cells(2)), ['ce1'])[0];
  assert.ok(copy.how === 'A-' && [2, 3].includes(copy.map), JSON.stringify(copy));
  // Перенос перед вызовом — точное место; отряд — бой
  const w2 = world({ 6: { events: [{ id: 1, x: 0, y: 0, pages: [{ trigger: 0, image: true, list: [tr(3, 9, 9), call(1)] }] }] }, 3: {} }, { 1: {}, 2: {} }, { troops: [[call(2)]] });
  assert.deepStrictEqual(place(w2, ['ce1', 'ce2']), [{ map: 3, x: 9, y: 9, how: 'A' }, { battle: true }]);
  // Автозапуск, чьё условие включает событие по кнопке на той же карте, — у того события
  const sw = (n) => ({ switch1Valid: true, switch1Id: n });
  const w3 = world({ 3: { events: [{ id: 2, x: 8, y: 4, pages: [{ trigger: 0, image: true, list: [c(121, [10, 10, 0])] }] }, { id: 5, x: 0, y: 0, pages: [{ trigger: 3, cond: sw(10) }] },
    { id: 6, x: 0, y: 0, pages: [{ trigger: 3, cond: sw(11) }] }, { id: 9, x: 0, y: 0, pages: [{ trigger: 0 }] }] } },
  { 1: { list: [c(121, [11, 11, 0]), tr(3, 4, 4)] } }, { start: { map: 3, x: 2, y: 2 } });
  assert.deepStrictEqual(place(w3, ['m3e5p0', 'm3e6p0']), [{ map: 3, x: 8, y: 4, how: 'A-' }, { map: 3, x: 4, y: 4, how: 'A' }]);
  // Событие без картинки в (0,0) — не место игрока: входы на карту (перенос и старт — два разных: B2, поровну — первый найденный)
  assert.deepStrictEqual(place(w3, ['m3e9p0']), [{ map: 3, x: 4, y: 4, how: 'B2' }]);
  const w4 = world({ 3: { events: [{ id: 9, x: 0, y: 0, pages: [{ trigger: 0 }] }] } }, {}, { start: { map: 3, x: 2, y: 2 } });
  assert.deepStrictEqual(place(w4, ['m3e9p0']), [{ map: 3, x: 2, y: 2, how: 'B1' }]);
});

test('места сцен: веер вызывающих с разных карт одного размера — C, а клетки сравниваются только до второй комнаты', () => {
  let reads = 0;
  const size = 1000;
  // Клетки со счётчиком чтений: sameRoom читает их по одной
  const counted = (v) => new Proxy(Uint32Array.from({ length: size }, (_, i) => (i === 0 ? v : 7 + v)), { get: (t, k) => { if (typeof k === 'string' && /^\d+$/.test(k)) reads++; return t[k]; } });
  const maps = {};
  for (let m = 1; m <= 60; m++) maps[m] = { w: 50, h: 20, cells: counted(m * 1000), events: [{ id: 1, x: 5, y: 5, pages: [{ trigger: 0, image: true, list: [call(1)] }] }] };
  const w = world(maps, { 1: {} });
  assert.deepStrictEqual(place(w, ['ce1']), [{ how: 'C' }]);
  assert.ok(reads <= 2 * size, `клеток прочитано ${reads}`);
});

// --- Пол из карты под прозрачной основой — в кадре рядом со слоями, не слоем ---
const at = (p) => ({ n: 1, x: 0, y: 0, zx: 100, zy: 100, op: 255, ...p });
const camA = { map: 3, x: 5, y: 5, how: 'A' };
const floorInfo = () => {
  const kinds = { fig: { kind: 'cg', partial: true, uses: 1 }, face: { kind: 'layer', partial: true, uses: 1 }, car: { kind: 'cg', partial: false, uses: 1 }, room: { kind: 'backdrop', partial: false, uses: 9 },
    black: { kind: 'other', partial: false, uses: 9, flat: true }, talk: { kind: 'cg', partial: true, uses: 12 } };
  const info = (n) => kinds[n] || null;
  info.floorOf = (cam) => ({ key: `k${cam.map}${cam.tone ? 't' : ''}`, map: { id: cam.map } });
  return info;
};

test('composeFrames: пол под прозрачной CG по камере кадра; плотная CG, бой, темнота, чёрный тон, пол-картинка — без пола', () => {
  const info = floorInfo();
  const one = (pics, cam = camA) => composeFrames([{ pics, wait: 0, msg: true, cam }], info)[0];
  assert.deepStrictEqual(one([at({ name: 'fig' })]), { layers: [{ name: 'fig', x: 0, y: 0, o: undefined, zx: 100, zy: 100, op: 255 }], floor: { key: 'k3', map: { id: 3 } } });
  assert.deepStrictEqual(one([at({ name: 'fig' }), at({ n: 2, name: 'face' })]).floor, { key: 'k3', map: { id: 3 } });
  assert.deepStrictEqual(one([at({ name: 'car' })]), { name: 'car' });
  assert.deepStrictEqual(one([at({ name: 'fig' })], { ...camA, tone: [-255, -255, -255, 0] }), { name: 'fig' });
  assert.deepStrictEqual(one([at({ name: 'fig' })], { battle: true }), { name: 'fig' });
  // Погашенный экран (221): пола нет, комната — в dim (её кладёт сцена из одной комнаты, levelFloors)
  assert.deepStrictEqual(one([at({ name: 'fig' })], { ...camA, dark: true }), { name: 'fig', dim: { key: 'k3', map: { id: 3 } } });
  assert.deepStrictEqual(one([at({ name: 'fig' })], { ...camA, how: 'C' }), { name: 'fig' });
  // Сомнительное место (комнату угадали на развилке) — без пола и без комнаты на потом (dim)
  assert.deepStrictEqual(one([at({ name: 'fig' })], { ...camA, doubt: true }), { name: 'fig' });
  assert.deepStrictEqual(one([at({ name: 'fig' })], { ...camA, doubt: true, dark: true }), { name: 'fig' });
  // Комната-картинка или чёрная заливка под фигурой — карты не видно
  assert.ok(!one([at({ name: 'room' }), at({ n: 2, name: 'fig' })]).floor);
  assert.ok(!one([at({ name: 'black' }), at({ n: 2, name: 'fig' })]).floor);
  // Спрайт разговора (CG из многих событий) и сдвинутая фигура — без пола
  assert.deepStrictEqual(one([at({ name: 'talk' })]), { name: 'talk' });
  assert.deepStrictEqual(one([at({ name: 'fig', x: 200 })]), { name: 'fig' });
  // Без floorOf (сборка не дала карт) — кадры прежние
  const plain = (n) => { const k = floorInfo()(n); return k; };
  assert.deepStrictEqual(composeFrames([{ pics: [at({ name: 'fig' })], wait: 0, cam: camA }], plain)[0], { name: 'fig' });
  // Тот же кадр в другой комнате — другой кадр
  assert.strictEqual(composeFrames([{ pics: [at({ name: 'fig' })], wait: 0, cam: camA }, { pics: [at({ name: 'fig' })], wait: 0, cam: { ...camA, map: 4 } }], info).length, 2);
});

test('floorBans: камера, где пол кому-то отказали (спрайт из многих событий) и кому-то положили, — в запретах; без отказа — нет', () => {
  const info = floorInfo();
  const fr = (name, cam = camA) => ({ pics: [at({ name })], wait: 0, msg: true, cam });
  // «talk» — CG из двенадцати событий: комнаты не получает, а «fig» рядом с ней в той же комнате — получает
  assert.deepStrictEqual(floorBans([fr('fig'), fr('talk')], info), ['[3,null,null]']);
  assert.deepStrictEqual(floorBans([fr('fig'), fr('face')], info), []);
  // Другая камера — другая комната: отказ в одной не трогает другую
  assert.deepStrictEqual(floorBans([fr('fig'), fr('talk', { ...camA, map: 4 })], info), []);
  // Кадр в сомнительном месте пола не получает, но в запретах считается, как без сомнения: соседям той же камеры пол не открывается
  assert.deepStrictEqual(floorBans([fr('fig', { ...camA, doubt: true }), fr('talk')], info), ['[3,null,null]']);
  // Запрет действует на кадры по ссылке на снимок камеры: в запрете — целый файл, как без пола
  const cam = { ...camA };
  info.banned = new WeakSet([cam]);
  assert.deepStrictEqual(composeFrames([fr('fig', cam)], info), [{ name: 'fig' }]);
  assert.ok(composeFrames([fr('fig')], info)[0].floor);
});

test('composeFrames: рядом со стоячим портретом (замер «side» или «talk») пола нет; обычное лицо поверх фигуры — есть', () => {
  const info = floorInfo();
  const base = info;
  const wrap = (n) => (n === 'tall' ? { kind: 'layer', partial: true, uses: 1 } : base(n));
  Object.assign(wrap, base);
  wrap.figure = (n) => (n === 'tall' ? 'side' : 'ok');
  const one = (pics) => composeFrames([{ pics, wait: 0, msg: true, cam: camA }], wrap)[0];
  assert.ok(one([at({ name: 'fig' }), at({ n: 2, name: 'face' })]).floor);
  assert.ok(!one([at({ name: 'fig' }), at({ n: 2, name: 'tall' })]).floor);
});

test('scriptOf: экран сценария — с полом по камере шага; смена карты под той же фигурой — новый шаг, под плотной CG — нет', () => {
  const info = floorInfo();
  const sayStep = { k: 'say', l: ['…'] };
  const out = scriptOf([{ k: 'pics', pics: [at({ name: 'fig' })], cam: camA }, sayStep, { k: 'cam', cam: { ...camA, map: 5 } }, sayStep], info, false).script;
  assert.deepStrictEqual(out.filter((x) => x.k === 'pic').map((x) => x.item.floor.key), ['k3', 'k5']);
  const dense = scriptOf([{ k: 'pics', pics: [at({ name: 'car' })], cam: camA }, sayStep, { k: 'cam', cam: { ...camA, map: 5 } }, sayStep], info, false).script;
  assert.deepStrictEqual(dense.map((x) => x.k), ['pic', 'say', 'say']);
});

// --- Склейка в разрешении CG, обложки с полом и переезд закладок: чистые функции сборки (gallery.js) ---
test('склейка в разрешении CG, пол в описании кадра, переезд закладки на кадр с полом, обложка — как без пола', () => {
  const { hiresOf, frameHash, movedFrames, coverPicker, GalleryService } = require('./gallery.js');
  const screen = { w: 1110, h: 624 };
  const entries = new Map([['big', { w: 2220, h: 1248 }], ['small', { w: 1110, h: 624 }], ['icon', { w: 2220, h: 1248 }]]);
  assert.strictEqual(hiresOf([{ rel: 'big', zx: 50, zy: 50 }], entries, screen), 2);
  assert.strictEqual(hiresOf([{ rel: 'small', zx: 100, zy: 100 }], entries, screen), 1);
  assert.strictEqual(hiresOf([{ rel: 'big', zx: 100, zy: 100 }], entries, screen), 1, 'файл крупнее экрана в 100 % — кусок, а не уменьшенный кадр');
  assert.strictEqual(hiresOf([{ rel: 'big', zx: 25, zy: 25 }], entries, screen), 2, 'не больше 2× экрана');
  // drawOf: слои, обрезка и экран — в k раз; без игры (root) пол не рисуется, кадр тот же
  const layers = [{ rel: 'big', x: 10, y: -4, zx: 50, zy: 50, op: 255, crop: [100, 50, 300, 200] }, { rel: 'small', x: 0, y: 0, zx: 100, zy: 100, op: 128 }];
  return GalleryService.prototype.drawOf.call({ floorDir: () => '/nonexistent' }, 'G', 'h', layers, { '~hires': { h: 2 }, '~floors': { h: { key: 'k', map: { id: 1 } } } }, screen, null).then((d) => {
    assert.deepStrictEqual(d.screen, { w: 2220, h: 1248 });
    assert.deepStrictEqual(d.layers.map((l) => [l.x, l.y, l.zx, l.zy, l.crop || null]), [[20, -8, 100, 100, [200, 100, 600, 400]], [0, 0, 200, 200, null]]);
    // Закладка на прежнем кадре [a, b] без пола переезжает на тот же кадр с полом
    const ab = [{ rel: 'a', x: 0, y: 0, zx: 100, zy: 100, op: 255 }, { rel: 'b', x: 0, y: 0, zx: 100, zy: 100, op: 255 }];
    const was = frameHash(ab, null);
    const now = frameHash(ab, { key: 'room' });
    assert.notStrictEqual(was, now);
    assert.deepStrictEqual(movedFrames({ [was]: ab }, { [now]: ab }, [now]), { [was]: now });
    // Обложка выбирается как без пола (та же картинка), а пол — у выбранной: кадр из одной картинки с полом — как сама картинка
    const ent = new Map([['img/pictures/banner.png', { w: 1110, h: 624, size: 9e5 }], ['img/pictures/a.png', { w: 1110, h: 624, size: 9e5 }],
      ['img/pictures/fig.png', { w: 1110, h: 624, size: 9e5, alpha: true, opaque: 0.3 }], ['img/pictures/fig2.png', { w: 1110, h: 624, size: 9e5, alpha: true, opaque: 0.3 }]]);
    const kindOf = new Map([...ent.keys()].map((k) => [k, 'cg']));
    const one = (rel) => ({ rel, x: 0, y: 0, zx: 100, zy: 100, op: 255 });
    const pick = (sorted, extra = {}) => coverPicker({ sorted, kind: 'cg', frames: { h1: [one('img/pictures/fig.png')], h2: [one('img/pictures/fig2.png'), one('img/pictures/fig.png')] }, entries: ent, kindOf, screen, head: null, gathered: false, ...extra })();
    assert.strictEqual(pick(['img/pictures/banner.png', 'img/pictures/a.png']), 'img/pictures/banner.png');
    assert.strictEqual(pick(['@cg/h1', 'img/pictures/fig2.png']), 'img/pictures/fig2.png');
    assert.strictEqual(pick(['@cg/h1', 'img/pictures/fig2.png'], { floors: { h1: { key: 'k' } } }), '@cg/h1');
    assert.strictEqual(pick(['@cg/h1', 'img/pictures/fig2.png', 'img/pictures/a.png'], { floors: { h1: { key: 'k' } } }), 'img/pictures/a.png');
    // Склейка с полом из нескольких слоёв обложку не перебивает (наклейка-поцелуй, врезка, сердце поверх лица): без пола обложкой
    // была первая картинка — она и остаётся, со своим полом
    assert.strictEqual(pick(['img/pictures/fig.png', '@cg/h2']), 'img/pictures/fig.png');
    assert.strictEqual(pick(['@cg/h1', '@cg/h2'], { floors: { h1: { key: 'k' } } }), '@cg/h1');
    assert.strictEqual(pick(['@cg/h1', '@cg/h2'], { floors: { h1: { key: 'k' }, h2: { key: 'k' } } }), '@cg/h1');
    assert.strictEqual(pick(['@cg/h2', '@cg/h1'], { floors: { h1: { key: 'k' }, h2: { key: 'k' } } }), '@cg/h2');
    // Закладка на склейке, с которой ушёл только интерфейс (окно сайта поверх кадра), переезжает на основу целым файлом; со слоем
    // сцены (фигура на фоне) — нет: фон без фигуры — другая картинка
    const shot = [one('img/pictures/a.png'), { ...one('img/pictures/ui.png') }];
    const kinds = new Map([['img/pictures/ui.png', 'other'], ['img/pictures/fig2.png', 'layer'], ['img/pictures/a.png', 'cg'], ['img/pictures/fig.png', 'layer']]);
    const kindFn = (rel) => kinds.get(rel);
    const hs = frameHash(shot, null);
    assert.deepStrictEqual(movedFrames({ [hs]: shot }, { x: ab }, ['x'], {}, new Set(['img/pictures/a.png']), kindFn), { [hs]: 'img/pictures/a.png' });
    const scene = [one('img/pictures/a.png'), one('img/pictures/fig.png')];
    assert.deepStrictEqual(movedFrames({ [frameHash(scene, null)]: scene }, { x: ab }, ['x'], {}, new Set(['img/pictures/a.png']), kindFn), {});
    assert.deepStrictEqual(movedFrames({ [hs]: shot }, { x: ab }, ['x']), {});
    // CG на чёрном листе, которая теперь лежит в альбоме сама, — тот же кадр; фигура (слой) на листе — нет
    const wholes = new Set(['img/pictures/a.png', 'img/pictures/fig.png']);
    const lit = (rel, under = 'img/pictures/fig2.png') => ({ [frameHash([one(under), one(rel)], null)]: [one(under), one(rel)] });
    assert.deepStrictEqual(Object.values(movedFrames(lit('img/pictures/a.png'), { x: ab }, ['x'], {}, wholes, kindFn)), ['img/pictures/a.png']);
    assert.deepStrictEqual(movedFrames(lit('img/pictures/fig.png'), { x: ab }, ['x'], {}, wholes, kindFn), {});
    kinds.set('img/pictures/who.png', 'portrait');
    assert.deepStrictEqual(movedFrames(lit('img/pictures/a.png', 'img/pictures/who.png'), { x: ab }, ['x'], {}, wholes, kindFn), {}, 'под ней персонаж — кадр другой');
    // Под позой сменилась основа: поза (три слоя и больше) вся на месте — тот же кадр; два общих слоя — ещё нет
    const pile = (...rels) => rels.map(one);
    assert.deepStrictEqual(movedFrames({ was: pile('sheet', 'body', 'face', 'hand') }, { z: pile('girl', 'legs', 'body', 'face', 'hand'), y: pile('girl', 'body', 'face') }, ['y', 'z']), { was: 'z' });
    assert.deepStrictEqual(movedFrames({ was: pile('sheet', 'body', 'light') }, { z: pile('girl', 'legs', 'body', 'light') }, ['z']), {});
    assert.deepStrictEqual(movedFrames({ was: pile('sheet', 'fog', 'light', 'frame') }, { z: pile('girl', 'fog', 'light', 'frame') }, ['z'], {}, null, (rel) => (rel === 'sheet' ? 'cg' : 'layer')), {}, 'основой была CG, и её нет — под общими наложениями другая картинка');
  });
});

// Рамка врезки или прямоугольника во всю ширину по замеру (доля сплошного, рамка в долях холста): комнаты из карты под ней нет
test('drawOf: сбой отрисовки пола — missed: true и слои без пола; удача — пол первым слоем', async (t) => {
  const { GalleryService } = require('./gallery.js');
  const mapFloor = require('./mapFloor.js');
  const screen = { w: 100, h: 50 };
  const layers = [{ rel: 'fig', x: 0, y: 0, zx: 100, zy: 100, op: 255 }];
  const all = { '~floors': { h: { key: 'k', map: { id: 1 } } } };
  const svc = { floorDir: () => '/nonexistent', floorMissed: new Set() };
  t.mock.method(console, 'warn', () => {});
  t.mock.method(mapFloor, 'openGame', async () => ({}));
  const render = t.mock.method(mapFloor, 'renderFloor', async () => { throw new Error('ffmpeg упал'); });
  const bad = await GalleryService.prototype.drawOf.call(svc, 'G', 'h', layers, all, screen, '/root');
  assert.strictEqual(bad.missed, true);
  assert.deepStrictEqual(bad.layers.map((l) => l.rel), ['fig'], 'слоя пола нет');
  assert.ok(svc.floorMissed.has('G\nh'));
  render.mock.mockImplementation(async () => ({ file: '/x/maps/k.png', key: 'k' }));
  const good = await GalleryService.prototype.drawOf.call(svc, 'G', 'h', layers, all, screen, '/root');
  assert.strictEqual(good.missed, undefined);
  assert.strictEqual(good.layers.length, 2);
  assert.ok(!svc.floorMissed.has('G\nh'));
});

test('rectNoFloor: врезка с мягким краем и CG-прямоугольник во всю ширину — без пола; фигура и бюст — с полом', () => {
  const { rectNoFloor } = require('./gallery.js');
  assert.ok(rectNoFloor(0.247, [0, 0, 0.594, 0.625]), 'врезка: заполняет рамку на 0,67');
  assert.ok(rectNoFloor(0.221, [0, 0.29, 0.594, 0.79]), 'врезка: 0,74');
  assert.ok(rectNoFloor(0.625, [0, 0, 1, 0.708]), 'CG с чёрными полосами сверху и снизу');
  assert.ok(rectNoFloor(0.2, [0, 0.4, 1, 0.6]), 'полоса-врезка поперёк экрана');
  assert.ok(!rectNoFloor(0.25, [0.2, 0, 0.8, 1]), 'фигура: около половины рамки');
  assert.ok(!rectNoFloor(0.07, [0.59, 0.21, 0.81, 1]), 'бюст у края');
  assert.ok(!rectNoFloor(0.4, [0, 0, 1, 1]), 'лежащая фигура во весь холст: заполнение 0,4');
  assert.ok(!rectNoFloor(0.66, [0, 0.12, 1, 1]), 'Фигура Amber Lane во всю ширину: заполнение 0,75 — с полом');
  assert.ok(!rectNoFloor(0.1, [0, 0, 0.5, 0.5]), 'мелочь меньше CUTIN_MIN — не врезка (её отсеивает сама фигура)');
});

test('composeFrames: врезка в рамке среди слоёв и тёмный лист над фигурой — без пола; тёмная подложка под фигурой и обычный слой — с полом', () => {
  const kinds = { fig: { kind: 'cg', partial: true, uses: 1 }, cut: { kind: 'layer', partial: true, uses: 1 }, sheet: { kind: 'layer', partial: true, uses: 1 } };
  const make = (figure) => { const info = (n) => kinds[n] || null; info.floorOf = (cam) => ({ key: `k${cam.map}`, map: { id: cam.map } }); info.figure = Object.assign((n) => (n === 'fig' ? 'ok' : null), figure); return info; };
  const over = (info, extra) => composeFrames([{ pics: [at({ name: 'fig' }), at({ n: 2, name: extra })], wait: 0, msg: true, cam: camA }], info)[0];
  const under = (info, extra) => composeFrames([{ pics: [at({ name: extra }), at({ n: 2, name: 'fig' })], wait: 0, msg: true, cam: camA }], info)[0];
  // Врезка (замер «inset»): без пола; обычный слой — с полом
  assert.ok(!over(make({ inset: (n) => n === 'cut' }), 'cut').floor);
  assert.ok(over(make({ inset: () => false }), 'cut').floor);
  // Тёмный лист («dark») над фигурой гасит картинку — без пола; под фигурой комнату оставляет (она темнее) — с полом
  assert.ok(!over(make({ dark: (n) => n === 'sheet' }), 'sheet').floor);
  assert.ok(under(make({ dark: (n) => n === 'sheet' }), 'sheet').floor);
  // Замера рамки нет — просим его у сборки
  const ask = new Set();
  const info = make({ box: () => null });
  info.figAsk = ask;
  over(info, 'cut');
  assert.ok(ask.has('cut'));
});

test('insetBox: компактный прямоугольник-врезка (Zoom, 拡大図, Thornfield h1_15_099) — врезка; лицо, рука и фигура — нет', () => {
  const { insetBox } = require('./gallery.js');
  assert.ok(insetBox(0.11, [0, 0, 0.34, 0.42]), 'Zoom: 0,74 рамки');
  assert.ok(insetBox(0.18, [0, 0, 0.44, 0.54]), '拡大図: 0,77');
  assert.ok(insetBox(0.12, [0, 0, 0.5, 0.46]), 'h1_15_099: 0,54');
  assert.ok(!insetBox(0.03, [0.4, 0.1, 0.55, 0.3]), 'лицо поверх фигуры: мелочь');
  assert.ok(!insetBox(0.3, [0.1, 0, 0.9, 1]), 'фигура во весь рост');
  assert.ok(!insetBox(0.25, [0, 0, 1, 0.5]), 'во всю ширину — полоса, это rectNoFloor');
  assert.ok(!insetBox(0.1, [0, 0, 0.9, 0.9]), 'рамка почти во весь экран при малой доле — разбросанная картинка');
});

test('levelFloors: есть кадр с полом и кадр-разрыв (прозрачная основа без пола) — пол снят у всех, повтор склеен, номера снимков переехали', () => {
  const info = floorInfo();
  const fl = { key: 'k3', map: { id: 3 } };
  const lay = (name) => [{ name, x: 0, y: 0, zx: 100, zy: 100, op: 255 }];
  const make = () => ({ finished: [{ layers: lay('fig'), floor: fl }, { name: 'fig' }, { layers: [...lay('fig'), ...lay('face')], floor: fl }, { name: 'car' }], shots: [[0, [{ layers: lay('face'), floor: fl }], false], [1, [], true], [2, [], false]],
    script: [{ k: 'pic', item: { layers: lay('fig'), floor: fl } }, { k: 'say', l: ['…'] }, { k: 'anim', items: [{ name: 'fig' }, { layers: lay('face'), floor: fl }] }] });
  const g = make();
  assert.strictEqual(levelFloors(g, info), true);
  assert.deepStrictEqual(g.finished, [{ name: 'fig' }, { layers: [...lay('fig'), ...lay('face')] }, { name: 'car' }]);
  // Снимки 0 и 1 сошлись на кадре 0: список снимков объединён, «plain» — если был у любого
  assert.deepStrictEqual(g.shots, [[0, [{ name: 'face' }], true], [1, [], false]]);
  assert.deepStrictEqual(g.script[0].item, { name: 'fig' });
  assert.deepStrictEqual(g.script[2].items, [{ name: 'fig' }, { name: 'face' }]);
  // Разрыва нет (все кадры с полом; сплошная CG без пола и затемнение — не разрыв) — сцена как была
  const ok = { finished: [{ layers: lay('fig'), floor: fl }, { name: 'car' }, { faint: lay('fig'), name: 'fig' }] };
  assert.strictEqual(levelFloors(ok, info), false);
  assert.ok(ok.finished[0].floor);
  // Пола нет ни у кого — ничего не меняем
  const none = { finished: [{ name: 'fig' }, { name: 'face' }] };
  assert.strictEqual(levelFloors(none, info), false);
});

test('levelFloors: упомянутая, но не показанная картинка получает комнату сцены, если комната одна; врезка по имени или спрайт — разрыв', () => {
  const kinds = { fig: { kind: 'cg', partial: true, uses: 1 }, mentioned: { kind: 'cg', partial: true, uses: 1 }, 'x/cut-in': { kind: 'cg', partial: true, uses: 1 }, talk: { kind: 'cg', partial: true, uses: 12 } };
  const info = (n) => kinds[n] || null;
  const fl = { key: 'k3', map: { id: 3 } };
  const lay = (name) => [{ name, x: 0, y: 0, zx: 100, zy: 100, op: 255 }];
  const g = { finished: [{ layers: lay('fig'), floor: fl }, { name: 'mentioned', mention: true }] };
  assert.strictEqual(levelFloors(g, info), false);
  assert.deepStrictEqual(g.finished[1], { layers: [{ name: 'mentioned', x: 0, y: 0, o: undefined, zx: 100, zy: 100, op: 255 }], floor: fl });
  // Спрайт из многих событий пола не получает никогда — и разрывом не считается: пол остаётся
  const sprite = { finished: [{ layers: lay('fig'), floor: fl }, { name: 'talk', mention: true }] };
  assert.strictEqual(levelFloors(sprite, info), false);
  assert.ok(sprite.finished[0].floor && !sprite.finished[1].floor);
  // Врезка по имени — разрыв: пол снят со всей сцены
  const cut = { finished: [{ layers: lay('fig'), floor: fl }, { name: 'x/cut-in', mention: true }] };
  assert.strictEqual(levelFloors(cut, info), true);
  assert.deepStrictEqual(cut.finished, [{ name: 'fig' }, { name: 'x/cut-in', mention: true }]);
  // Две комнаты в сцене — упомянутой картинке комнаты не угадать: разрыв
  const two = { finished: [{ layers: lay('fig'), floor: fl }, { layers: lay('fig'), floor: { key: 'k4', map: { id: 4 } } }, { name: 'mentioned', mention: true }] };
  assert.strictEqual(levelFloors(two, info), true);
});

test('composeFrames: кадр в погашенном экране — без пола, но с комнатой (dim); сцена из одной комнаты кладёт её такому кадру, чтобы фон не прыгал', () => {
  const info = floorInfo();
  const fr = (name, cam, extra = []) => ({ pics: [at({ name }), ...extra], wait: 0, msg: true, cam });
  const out = composeFrames([fr('fig', { ...camA, dark: true }), fr('fig', camA, [at({ n: 2, name: 'face' })])], info);
  assert.deepStrictEqual(out[0], { name: 'fig', dim: { key: 'k3', map: { id: 3 } } });
  assert.ok(!out[0].floor && out[1].floor);
  const g = { finished: out };
  assert.strictEqual(levelFloors(g, info), false);
  assert.deepStrictEqual(g.finished[0].floor, { key: 'k3', map: { id: 3 } });
  assert.deepStrictEqual(g.finished[0].layers.map((l) => l.name), ['fig']);
  // Комната затемнённого кадра другая — разрыв: пол снят у всех
  const other = { finished: [{ name: 'fig', dim: { key: 'k4', map: { id: 4 } } }, out[1]] };
  assert.strictEqual(levelFloors(other, info), true);
  assert.ok(!other.finished[1].floor);
  // Темнота не вредит отказу по другой причине: плотная CG в погашенном экране остаётся без комнаты
  assert.deepStrictEqual(composeFrames([fr('car', { ...camA, dark: true })], info)[0], { name: 'car' });
});

test('analyze: врезка лишила кадр пола, а соседние кадры пол имели, — пол снят со всей сцены', () => {
  const kinds = { p1: 'cg', p2: 'cg', ov: 'layer' };
  const list = [c(231, [1, 'p1', 0, 0, 0, 0, 100, 100, 255, 0]), ...say('a'), c(231, [1, 'p2', 0, 0, 0, 0, 100, 100, 255, 0]), ...say('b'), c(231, [2, 'ov', 0, 0, 0, 0, 100, 100, 255, 0]), ...say('c'), c(0)];
  const run = (inset) => analyze([{ id: 'm1e1p0', name: 'm1e1p0', where: '', at: { map: 3, x: 5, y: 6, how: 'A' }, list }], [], (n) => kinds[n] || null, () => true, Object.keys(kinds), [], () => false, null,
    { screen: { w: 1000, h: 600 }, sizeOf: () => ({ w: 1000, h: 600 }), figure: Object.assign(() => 'ok', { box: () => [0, 0, 1, 1], inset: (n) => n === 'ov' && inset }), floorOf: (cam) => ({ key: `k${cam.map}`, map: { id: cam.map } }) })
    .groups.map((g) => g.finished.map((x) => (x.layers ? x.layers.map((l) => l.name).join('+') : x.name) + (x.floor ? '@floor' : '')));
  // «ov» — обычный слой: все три кадра с полом
  assert.deepStrictEqual(run(false), [['p1@floor', 'p2@floor', 'p2+ov@floor']]);
  // «ov» — врезка: кадр без пола — разрыв, комната у соседних кадров не нужна (одиночные снова целым файлом)
  assert.deepStrictEqual(run(true), [['p1', 'p2', 'p2+ov']]);
});
