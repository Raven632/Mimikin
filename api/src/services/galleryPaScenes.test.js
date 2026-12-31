const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runList, analyze, clipsOf } = require('./galleryScenes.js');
const { ruleOf, cellFile, prefixOf, DEFAULT } = require('./galleryPaCells.js');
const { playOf, playIndex } = require('./galleryPlay.js');

// Разбор сцен с PictureAnimation и порядок показа анимаций: правило кадров плагина игры, анимация под сплошной CG, темп и
// порядок каждой петли, смена двух картинок, предзагрузка с непрозрачностью 0, событие-диспетчер. Маленькие списки команд
// без игры на диске
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, op = 255, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0], indent);
const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
const wait = (n, indent = 0) => c(230, [n], indent);
const ctxOf = (names, kinds = {}, extra = {}) => {
  const set = new Set(names.map((n) => n.toLowerCase()));
  return { names: [...set], has: (n) => set.has(n), kind: (n) => kinds[n] || null, partial: () => false, movies: [], movieSet: new Set(), audio: null, texts: {}, spines: [], l2d: [], ...extra };
};

// --- Правило кадров «連番» из кода плагина ---
const STANDARD = `Sprite_Picture.prototype.loadAnimationBitmap = function() {
    var cellNumber = this.picture().cellNumber();
    var cellDigit  = cellNumber.toString().length;
    this._bitmaps  = [this.bitmap];
    for (var i = 1; i < cellNumber; i++) {
        var filename     = this._pictureName.substr(0, this._pictureName.length - cellDigit) + i.padZero(cellDigit);
        this._bitmaps[i] = ImageManager.loadPicture(filename);
    }
};`;
const FOLDER = `Sprite_Picture.prototype.loadAnimationBitmap = function() {
    var match = pictureName.match(/^(.*?)(\\d+)$/);
    if (match) { prefix = match[1]; startNumber = parseInt(match[2], 10); digit = match[2].length; }
    this._bitmaps = [];
    for (var i = 0; i < cellNumber; i++) {
        var nextNumber = startNumber + i; // номер от числа в имени
        this._bitmaps[i] = ImageManager.loadBitmap('img/pictureAnimations/', prefix + nextNumber.padZero(digit), 0, true);
    }
};`;
const SUFFIX = `Sprite_Picture.prototype._loadAnimationBitmap = function () {
    const trailMatch = baseName.match(/^(.*?)(\\d+)$/);
    const cellDigit  = trailMatch ? trailMatch[2].length : String(cellNumber - 1).length;
    this._bitmaps    = [this.bitmap];
    for (let i = 1; i < cellNumber; i++) this._bitmaps[i] = ImageManager.loadPicture(base + String(i).padStart(cellDigit, '0'));
};`;

test('кадры PictureAnimation: правило читается из кода плагина — папка, первый кадр, отсчёт номера', () => {
  assert.deepStrictEqual(ruleOf(STANDARD), { dir: 'img/pictures/', rule: 'tail', all: false });
  assert.deepStrictEqual(ruleOf(FOLDER), { dir: 'img/pictureAnimations/', rule: 'count', all: true });
  assert.deepStrictEqual(ruleOf(SUFFIX), { dir: 'img/pictures/', rule: 'suffix', all: false });
  assert.strictEqual(ruleOf(null), null);
  // Стандарт: кадр 0 — сама картинка, дальше имя без цифр числа кадров + номер
  assert.deepStrictEqual([0, 1, 29].map((i) => cellFile(DEFAULT, 'glow01', 30, i)), [null, 'glow01', 'glow29']);
  // Переделка: все кадры из своей папки, от номера в имени (glow30 тоже есть, первый не повторяется); rain000 — с нуля
  const folder = ruleOf(FOLDER);
  assert.strictEqual(prefixOf(folder), '../pictureAnimations/');
  assert.deepStrictEqual([0, 1, 29].map((i) => cellFile(folder, 'glow01', 30, i)), ['../pictureAnimations/glow01', '../pictureAnimations/glow02', '../pictureAnimations/glow30']);
  assert.deepStrictEqual([0, 120].map((i) => cellFile(folder, 'rain000', 121, i)), ['../pictureAnimations/rain000', '../pictureAnimations/rain120']);
  // Ширина номера по хвосту имени: «t1_0006» на 30 кадров — t1_0001…, а не по двум цифрам числа кадров
  assert.deepStrictEqual([1, 12].map((i) => cellFile(ruleOf(SUFFIX), 't1_0106', 30, i)), ['t1_0001', 't1_0012']);
  assert.deepStrictEqual([1, 12].map((i) => cellFile(DEFAULT, 't1_0106', 30, i)), ['t1_0101', 't1_0112']);
});

test('кадры PictureAnimation из папки плагина: сцена берёт все кадры оттуда, без повтора первого и потери последнего', () => {
  const rule = ruleOf(FOLDER);
  const names = ['glow01', ...[1, 2, 3].map((i) => `../pictureanimations/glow0${i}`)];
  const ctx = ctxOf(names, {}, { paCells: rule });
  const list = [c(356, ['PA_INIT 3 2 連番 0']), show(1, 'glow01'), c(356, ['PA_START_LOOP 1 1']), ...say('a'), c(0)];
  const r = runList(list, [], ctx);
  assert.deepStrictEqual(r.frames.filter((f) => f.anim).map((f) => f.pics[0].name), ['../pictureAnimations/glow01', '../pictureAnimations/glow02', '../pictureAnimations/glow03']);
  const step = r.scenario.find((x) => x.k === 'anim');
  assert.deepStrictEqual(step.cells.map((cell) => cell[0].name), ['../pictureAnimations/glow01', '../pictureAnimations/glow02', '../pictureAnimations/glow03']);
  // Без правила игры — как было: кадр 0 — картинка из img/pictures, кадры папки плагина разбор не видит
  const old = runList(list, [], ctxOf(names));
  assert.deepStrictEqual(old.frames.filter((f) => f.anim).map((f) => f.pics[0].name), ['glow01', 'glow01']);
});

test('петля под сплошной CG во весь экран: ни шага сценария на каждую смену CG, ни кадров альбома; открыли — кадры есть', () => {
  const names = ['d_00', 'd_01', 'd_02', 'd_03', 'cg_1', 'cg_2', 'veil'];
  const kinds = { cg_1: 'cg', cg_2: 'cg', veil: 'cg' };
  const loop = [c(356, ['PA_INIT 4 2 連番']), show(1, 'd_00'), c(356, ['PA_START_LOOP 1 1'])];
  const r = runList([...loop, show(2, 'cg_1'), ...say('a'), show(2, 'cg_2'), ...say('b'), c(235, [2]), wait(30), c(0)], [], ctxOf(names, kinds));
  const anims = r.scenario.filter((x) => x.k === 'anim');
  assert.strictEqual(anims.length, 1, 'одна анимация — когда CG убрали');
  assert.ok(anims[0].cells.every((cell) => cell.length === 1), 'в шаге только петля, без CG');
  assert.deepStrictEqual(r.frames.filter((f) => f.anim).map((f) => f.pics.map((p) => p.name).join('+')), ['d_00', 'd_01', 'd_02', 'd_03']);
  // Полупрозрачная CG петлю не закрывает: шаг на каждую смену, как раньше
  const half = runList([...loop, c(231, [2, 'cg_1', 0, 0, 0, 0, 100, 100, 128, 0]), ...say('a'), c(0)], [], ctxOf(names, kinds));
  assert.ok(half.scenario.find((x) => x.k === 'anim').cells.every((cell) => cell.length === 2));
  // Сборка знает плотность (solid): CG, чья плотность не известна (рамка с окном без замера), петлю не прячет
  const unknown = runList([...loop, show(2, 'cg_1'), ...say('a'), c(0)], [], ctxOf(names, kinds, { solid: (n) => n !== 'cg_1' }));
  assert.ok(unknown.scenario.find((x) => x.k === 'anim').cells.every((cell) => cell.length === 2));
  assert.strictEqual(unknown.frames.filter((f) => f.anim).length, 4);
});

test('смена двух картинок без реплик: A B A B — анимация, A B A и смена под репликами — нет', () => {
  const frames = (list) => runList(list, []).frames;
  const swap = (n, w) => Array.from({ length: n }, (_, i) => [show(1, i % 2 ? 'p_b' : 'p_a'), wait(w)]).flat();
  const names = (cl) => cl.map((f) => f.pics[0].name);
  assert.deepStrictEqual(clipsOf(frames([...say('x'), ...swap(5, 15), show(1, 'p_b'), wait(60), c(0)])).map(names), [['p_a', 'p_b', 'p_a', 'p_b', 'p_a']]);
  assert.deepStrictEqual(clipsOf(frames([...swap(3, 15), ...say('x'), c(0)])), [], 'A B A — моргнула и вернулась');
  assert.deepStrictEqual(clipsOf(frames([...swap(6, 40), c(0)])), [], 'паузы длиннее SWAP_WAIT — смена позы');
  const talk = [show(1, 'p_a'), ...say('1'), show(1, 'p_b'), ...say('2'), show(1, 'p_a'), ...say('3'), show(1, 'p_b'), ...say('4'), c(0)];
  assert.deepStrictEqual(clipsOf(frames(talk)), [], 'смена выражения под репликами');
  // Третья картинка рвёт чередование: A B A B C — один клип из четырёх
  assert.deepStrictEqual(clipsOf(frames([...swap(4, 10), show(1, 'p_c'), wait(10), ...say('x'), c(0)])).map(names), [['p_a', 'p_b', 'p_a', 'p_b', 'p_c']]);
});

test('клип анимации: свой порядок кадров с повторами и паузы каждого показа; та же петля в другом темпе — стадия', () => {
  const kinds = { pa_00: 'cg', pa_01: 'cg', pa_02: 'cg' };
  const names = Object.keys(kinds);
  const own = [c(356, ['PA_INIT 3 6 連番']), show(1, 'pa_00'), c(356, ['PA_START_LOOP 1 3 [3,2,3,2,1]']), ...say('a'), c(0)];
  const one = analyze([{ id: 'm1e1p0', name: 'A', where: '', list: own }], [], (n) => kinds[n] || null, () => false, names);
  assert.deepStrictEqual(one.clips.map((x) => [x.finished.map((f) => f.name), x.seq, x.delays]), [[['pa_02', 'pa_01', 'pa_00'], [0, 1, 0, 1, 2], [6, 6, 6, 6, 6]]]);
  const stages = [c(356, ['PA_INIT 3 6 連番']), show(1, 'pa_00'), c(356, ['PA_START_LOOP 1 1']), ...say('a'), c(235, [1]),
    c(356, ['PA_INIT 3 3 連番']), show(1, 'pa_00'), c(356, ['PA_START_LOOP 1 1']), ...say('b'), c(0)];
  const two = analyze([{ id: 'm1e1p0', name: 'A', where: '', list: stages }, { id: 'm2e1p0', name: 'Повтор', where: '', list: stages }], [], (n) => kinds[n] || null, () => false, names);
  assert.deepStrictEqual(two.clips.map((x) => [x.id, Math.round(x.wait)]), [['m1e1p0', 6], ['m1e1p0', 3]], 'повтор в другом событии — один раз');
});

test('порядок показа альбома: по клипам с их темпом, номерами по окончательным файлам; «каждый по разу» — без seq', () => {
  const a = { name: 'a' }, b = { name: 'b' }, c2 = { name: 'c' };
  const files = ['A', 'B', 'C'];
  const fileOf = new Map([[a, 0], [b, 1], [c2, 2]]);
  // Петля «туда-обратно» и вторая петля быстрее
  const play = playOf([{ finished: [a, b], seq: [0, 1, 0, 1], delays: [6, 6, 6, 6] }, { finished: [c2, b], seq: [0, 1], delays: [3, 3] }], fileOf, files);
  // Два клипа — первый показ каждого несёт метку начала (1 — крутится, 2 — один круг)
  assert.deepStrictEqual(play, [['A', 100, 1], ['B', 100], ['A', 100], ['B', 100], ['C', 50, 1], ['B', 50]]);
  assert.deepStrictEqual(playIndex({ key: 'x', files, play }), { key: 'x', files, seq: [0, 1, 0, 1, 2, 1], delays: [100, 100, 100, 100, 50, 50], clips: [0, 4] });
  // Каждый файл по разу с одним темпом — прежний альбом (только fps)
  assert.strictEqual(playOf([{ finished: [a, b, c2], wait: 4 }], fileOf, files), null);
  // Только темп разный — delays на файл, без seq
  assert.deepStrictEqual(playIndex({ files, play: [['A', 167], ['B', 50], ['C', 50]] }), { files, delays: [167, 50, 50] });
  // Файл убрали после — выпадает из порядка; в альбоме файл, которого в порядке нет, — порядок не про этот альбом
  assert.deepStrictEqual(playIndex({ files: ['A', 'C'], play: [['A', 100], ['B', 100], ['A', 100], ['C', 50]] }), { files: ['A', 'C'], delays: [200, 50] });
  assert.deepStrictEqual(playIndex({ files: ['A', 'B', 'D'], play }), { files: ['A', 'B', 'D'] });
});

test('предзагрузка с непрозрачностью 0 — не показ: сцена, чьи CG заранее грузят другие события, остаётся сценой', () => {
  const kinds = { 'cc-0': 'cg', 'cc-1': 'cg', 'cc-2': 'cg' };
  const names = Object.keys(kinds);
  const preload = (id) => ({ id, name: id, where: '', list: [show(1, 'CC-0', 0), show(2, 'CC-1', 0), show(3, 'CC-2', 0), wait(30), c(201, [0, 28, 6, 8]), c(0)] });
  const scene = { id: 'm28e6p0', name: 'Магазин', where: '', list: [show(1, 'CC-0'), ...say('1'), show(1, 'CC-1'), ...say('2'), show(1, 'CC-2'), ...say('3'), c(0)] };
  const kind = (n) => kinds[String(n).toLowerCase()] || null;
  const out = analyze([preload('m2e98p0'), preload('m71e32p1'), preload('m71e32p2'), scene], [], kind, () => false, ['CC-0', 'CC-1', 'CC-2']);
  assert.deepStrictEqual(out.groups.map((g) => [g.id, g.finished.map((f) => f.name)]), [['m28e6p0', ['CC-0', 'CC-1', 'CC-2']]]);
  assert.strictEqual(out.uses.get('CC-0'), 1);
  // Проявили «Переместить» — это показ, как раньше
  const shown = (id) => ({ id, name: id, where: '', list: [show(1, 'CC-0', 0), c(232, [1, 0, 0, 0, 0, 0, 100, 100, 255, 0, 30, true]), wait(30), c(0)] });
  const out2 = analyze([shown('m2e1p0'), shown('m3e1p0'), shown('m4e1p0'), scene], [], kind, () => false, ['CC-0', 'CC-1', 'CC-2']);
  assert.strictEqual(out2.uses.get('CC-0'), 4);
  assert.ok(names.length === 3);
});

test('событие-диспетчер: страницы, что зовут его, не считают картинки сцен своими и не склеивают все ветки в одну сцену', () => {
  const kinds = { s6_a: 'cg', s6_b: 'cg', s7_a: 'cg', s7_b: 'cg' };
  const kind = (n) => kinds[n] || null;
  const sceneCe = (id, p) => ({ id, list: [show(1, `${p}_a`), ...say(`${p} 1`), show(1, `${p}_b`), ...say(`${p} 2`), ...say(`${p} 3`), c(0)] });
  // Общее событие 5 — одни «Если … Вызвать общее событие» (картинок нет — не источник)
  const dispatcher = { id: 5, list: [c(111, [0, 11, 0]), c(117, [6], 1), c(115, [], 1), c(0, [], 1), c(412), c(111, [0, 12, 0]), c(117, [7], 1), c(115, [], 1), c(0, [], 1), c(412), ...say('Никого нет'), c(0)] };
  const ces = [null, null, null, null, null, dispatcher, sceneCe(6, 's6'), sceneCe(7, 's7')];
  const sources = [
    { id: 'ce6', name: 'Сцена 6', where: '', list: ces[6].list },
    { id: 'ce7', name: 'Сцена 7', where: '', list: ces[7].list },
    ...[1, 2, 3].map((e) => ({ id: `m9e${e}p0`, name: 'Палатка', where: '', list: [c(117, [5]), c(0)] })),
  ];
  const out = analyze(sources, ces, kind, () => false, Object.keys(kinds));
  assert.deepStrictEqual(out.groups.map((g) => g.id), ['ce6', 'ce7'], 'сцены — у общих событий, страниц-диспетчеров среди них нет');
  assert.strictEqual(out.uses.get('s6_a'), 1);
  // Страница, что зовёт одну сцену напрямую, — как раньше (гость той же сцены)
  const direct = analyze([...sources.slice(0, 2), { id: 'm9e9p0', name: 'Прямо', where: '', list: [c(117, [6]), c(0)] }], ces, kind, () => false, Object.keys(kinds));
  assert.deepStrictEqual(direct.groups.map((g) => g.id), ['ce6', 'ce7', 'm9e9p0']);
  // Зовёт сцены по веткам, но в «иначе» показывает кадры сам (те же, что у вызванных) — сцена, не диспетчер
  const own = { id: 'ce8', name: 'Обработка', where: '', list: [c(111, [0, 11, 0]), c(117, [6], 1), c(0, [], 1), c(411), show(1, 's6_b', 255, 1), ...say('сама', 1), c(0, [], 1), c(412),
    c(111, [0, 12, 0]), c(117, [7], 1), c(0, [], 1), c(412), c(0)] };
  const mixed = analyze([...sources.slice(0, 2), own], ces, kind, () => false, Object.keys(kinds));
  assert.ok(mixed.groups.some((g) => g.id === 'ce8'));
});

test('клипы в порядке показа: метки начала, без слияния через границу, простой порядок при двух клипах, пропавший файл, once', () => {
  const [a, b, c2, d] = ['a', 'b', 'c', 'd'].map((name) => ({ name }));
  const files = ['A', 'B', 'C', 'D'];
  const fileOf = new Map([[a, 0], [b, 1], [c2, 2], [d, 3]]);
  // Каждый файл по разу и с одним темпом, но два клипа: порядок возвращается, границы нужны плееру; без seq позиции — номера файлов
  const plain = playOf([{ finished: [a, b], wait: 4 }, { finished: [c2, d], wait: 4, once: true }], fileOf, files);
  assert.deepStrictEqual(plain, [['A', 67, 1], ['B', 67], ['C', 67, 2], ['D', 67]]);
  assert.deepStrictEqual(playIndex({ files, play: plain }), { files, clips: [0, 2], once: [1] });
  // Один клип — прежнее правило, меток нет
  assert.strictEqual(playOf([{ finished: [a, b, c2, d], wait: 4 }], fileOf, files), null);
  // Клип кончился на том же кадре, на каком начался следующий: два показа, не один длинный
  const edge = playOf([{ finished: [a, b], seq: [0, 1, 1], delays: [6, 6, 6] }, { finished: [b, c2, d], wait: 6 }], fileOf, files);
  assert.deepStrictEqual(edge.map(([f, , m]) => [f, m || 0]), [['A', 1], ['B', 0], ['B', 1], ['C', 0], ['D', 0]]);
  // Внутри клипа тот же кадр подряд — один показ подольше (200), через границу — два показа
  assert.deepStrictEqual(playIndex({ files, play: edge }), { files: files, seq: [0, 1, 1, 2, 3], delays: [100, 200, 100, 100, 100], clips: [0, 2] });
  // Файл-начало клипа пропал при сборке — метка переходит на следующий оставшийся показ; клип без единого файла пропадает
  assert.deepStrictEqual(playIndex({ files: ['A', 'C', 'D'], play: [['A', 100, 1], ['B', 100, 1], ['C', 100, 2], ['D', 100]] }), { files: ['A', 'C', 'D'], clips: [0, 1], once: [1] });
  assert.deepStrictEqual(playIndex({ files: ['A', 'B', 'D'], play: [['A', 100, 1], ['B', 100], ['C', 100, 1], ['D', 100]] }), { files: ['A', 'B', 'D'], clips: [0, 2] });
  // Остался один клип — поля нет; порядок не про этот альбом (в нём лишний файл) — прежний показ, и clips с once тоже
  assert.deepStrictEqual(playIndex({ files: ['A', 'B'], play: [['A', 100, 1], ['B', 100], ['C', 100, 1]] }), { files: ['A', 'B'] });
  assert.deepStrictEqual(playIndex({ files: ['A', 'B', 'D'], play: [['A', 100, 1], ['B', 100, 2]] }), { files: ['A', 'B', 'D'] });
  // Свой темп и повторы внутри клипа: позиции считаются по seq
  const timed = playIndex({ files: ['A', 'B', 'C'], play: [['A', 100, 1], ['B', 100], ['A', 100], ['C', 50, 1], ['B', 50]] });
  assert.deepStrictEqual(timed, { files: ['A', 'B', 'C'], seq: [0, 1, 0, 2, 1], delays: [100, 100, 100, 50, 50], clips: [0, 3] });
});

test('playOf: клип, совпавший с прежним кадр в кадр после зажима темпа (MIN_MS), не считается вторым', () => {
  const a = { name: 'a' }; const b = { name: 'b' }; const c2 = { name: 'c' };
  const files = ['a', 'b', 'c'];
  const fileOf = new Map([[a, 0], [b, 1], [c2, 2]]);
  // Стадии: 1 и 2 кадра игры на показ — оба короче MIN_MS (33 мс), значит одно и то же
  const play = playOf([{ finished: [a, b], wait: 1 }, { finished: [a, b], wait: 2 }, { finished: [b, c2], wait: 1 }], fileOf, files);
  assert.deepStrictEqual(play.filter((x) => x[2]).length, 2);
  assert.deepStrictEqual(play.map((x) => x[0]), ['a', 'b', 'b', 'c']);
  // Тот же порядок, но другой темп после зажима, или «один круг» — свой клип
  assert.strictEqual(playOf([{ finished: [a, b], wait: 1 }, { finished: [a, b], wait: 6 }], fileOf, files.slice(0, 2)).filter((x) => x[2]).length, 2);
  assert.strictEqual(playOf([{ finished: [a, b], wait: 1 }, { finished: [a, b], wait: 1, once: true }], fileOf, files.slice(0, 2)).filter((x) => x[2]).length, 2);
});

test('playIndex: уцелел единственный клип «один круг» — clips и once пропадают вместе, альбом играет как прежде', () => {
  const play = [['a', 100, 1], ['b', 100], ['c', 100, 2], ['d', 100]];
  const out = playIndex({ key: 'k', files: ['c', 'd'], play });
  assert.strictEqual(out.clips, undefined);
  assert.strictEqual(out.once, undefined);
});
