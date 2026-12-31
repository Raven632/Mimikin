// Галерея: разбор папок и сцен игры, обложки, склейки кадров.
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const { API } = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

test('галерея: панель — CG под деталями на том же месте (тело, комната) остаётся основой стопки, а картинка в другом месте и одиночная деталь — нет', () => {
  const { composeFrames } = require('../src/services/galleryScenes.js');
  const pic = (n, name, extra = {}) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
  // body — CG из нескольких событий (uses выше CG_REUSE: isCg ей отказал бы), mouth и brow — детали, logo — значок в углу
  const kinds = { body: { kind: 'cg', uses: 6 }, mouth: { kind: 'layer', uses: 4 }, brow: { kind: 'layer', uses: 4 }, logo: { kind: 'cg', uses: 1 } };
  const shape = (pics) => composeFrames([{ pics }], (n) => kinds[n] || null, true).map((x) => (x.layers ? x.layers.map((l) => l.name) : x.name));
  // Раньше стопка начиналась со рта: лицо без тела на чёрном
  assert.deepStrictEqual(shape([pic(1, 'body'), pic(2, 'mouth'), pic(3, 'brow')]), [['body', 'mouth', 'brow']]);
  // Значок в другом месте экрана под деталью не лежит
  assert.deepStrictEqual(shape([pic(1, 'logo', { x: 400, y: 300 }), pic(2, 'mouth'), pic(3, 'brow')]), [['mouth', 'brow']]);
  // Одна деталь на теле — не новый кадр панели: набор кадров не растёт
  assert.deepStrictEqual(shape([pic(1, 'body'), pic(2, 'mouth')]), []);
  // Прежний вид кадра (без основы) помнится: по нему сборка берёт оценку распознавания, пока у нового хэша своей нет
  const [item] = composeFrames([{ pics: [pic(1, 'body'), pic(2, 'mouth'), pic(3, 'brow')] }], (n) => kinds[n] || null, true);
  assert.deepStrictEqual(item.was.map((st) => st.map((l) => l.name)), [['mouth', 'brow']]);
  // Кадр без добавленной основы прежнего вида не имеет
  const [plain] = composeFrames([{ pics: [pic(2, 'mouth'), pic(3, 'brow')] }], (n) => kinds[n] || null, true);
  assert.strictEqual(plain.was, undefined);
});

test('галерея: кадры развилки получают то, что игра кладёт сразу после неё (лицо, пар), а не остаются «ветка без лица»', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const msg = (t) => [c(101, ['', 0, 0, 2]), c(401, [t])];
  // Переключатель 7 неизвестен: две ветки с разной основой, после «Если» — лицо и пар на новых номерах, дальше реплика
  const list = [c(111, [0, 7, 0]), show(1, 'cg/body_a', 1), c(0, [], 1), c(411), show(1, 'cg/body_b', 1), c(0, [], 1), c(412),
    show(5, 'cg/face'), show(6, 'cg/steam'), ...msg('…'), c(0)];
  const shape = (r) => r.frames.map((f) => `${f.alt ? 'alt ' : ''}${f.pics.map((p) => p.name).join('+')}`);
  // Раньше обе ветки так и оставались кадрами без лица: body_a и body_b отдельно (третий — кадр под самой репликой)
  assert.deepStrictEqual(shape(runList(list, [])), ['cg/body_a+cg/face+cg/steam', 'alt cg/body_b+cg/face+cg/steam', 'cg/body_a+cg/face+cg/steam']);
  // Кадры не дублируются: их столько же, ни одна картинка не лежит в кадре дважды; прежний вид (was) — как до добавки
  const full = runList(list, []);
  assert.strictEqual(full.frames.length, 3);
  for (const f of full.frames) assert.strictEqual(new Set(f.pics.map((p) => p.n)).size, f.pics.length);
  assert.deepStrictEqual(full.frames.filter((f) => f.was).map((f) => f.was.map((p) => p.name)), [['cg/body_a'], ['cg/body_b']]);
  // Картинку развилки стёрли до реплики — это уже другой экран, к кадрам ветки ничего не добавляем
  const erased = [...list.slice(0, 7), show(5, 'cg/face'), c(235, [1]), show(6, 'cg/steam'), ...msg('…'), c(0)];
  assert.deepStrictEqual(shape(runList(erased, [])).filter((x) => x.includes('face') && x.includes('body')), []);
  // С оглавлением (раздел картинки известен): основа — CG, лицо и пар — детали
  const kinds = { 'cg/body_a': 'cg', 'cg/body_b': 'cg', 'cg/scene2': 'cg', 'cg/face': 'layer', 'cg/steam': 'layer', 'cg/h1': 'layer', 'cg/h2': 'layer', 'cg/h3': 'layer' };
  const withKinds = (l) => runList(l, [], { names: Object.keys(kinds), has: (n) => n in kinds, kind: (n) => kinds[n] || null, partial: () => false, movies: [], movieSet: new Set(), audio: null, texts: {}, spines: [], l2d: [] });
  assert.deepStrictEqual(shape(withKinds(list)).slice(0, 2), ['cg/body_a+cg/face+cg/steam', 'alt cg/body_b+cg/face+cg/steam']);
  // Следом показали новую основу (другое CG): ветка без лица осталась бы «деталями» чужой картинки — кадры развилки не трогаем
  const newBase = [...list.slice(0, 7), show(5, 'cg/face'), show(7, 'cg/scene2'), ...msg('…'), c(0)];
  assert.deepStrictEqual(shape(withKinds(newBase)).slice(0, 2), ['cg/body_a', 'alt cg/body_b']);
  // Пар лежит только «если» (переменная 40 неизвестна, «иначе» нет): игра его может не показать — кадрам развилки его не приклеиваем, лицо (без условия) — да
  const cond = [...list.slice(0, 7), show(5, 'cg/face'), c(111, [1, 40, 0, 1, 4]), show(6, 'cg/steam', 1), c(0, [], 1), c(412), ...msg('…'), c(0)];
  assert.deepStrictEqual(shape(runList(cond, [])).slice(0, 2), ['cg/body_a+cg/face', 'alt cg/body_b+cg/face']);
  // Следом легло больше чем вдвое деталей против кадра, — это не лицо и пар, а целая картинка, которую игра собирает дальше
  const many = [...list.slice(0, 7), show(5, 'cg/face'), show(6, 'cg/steam'), show(8, 'cg/h1'), show(9, 'cg/h2'), show(10, 'cg/h3'), ...msg('…'), c(0)];
  assert.deepStrictEqual(shape(withKinds(many)).slice(0, 2), ['cg/body_a', 'alt cg/body_b']);
});

test('галерея: набор наложений по флажкам (6 «Если» на разные номера) не ложится на кадр разом, а выбор на один номер и условие по переменной — как были', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const msg = (t) => [c(101, ['', 0, 0, 2]), c(401, [t])];
  const names = (r) => r.frames.filter((f) => f.msg).map((f) => f.pics.map((p) => p.name).join('+'));
  // Состояния героини (переключатели 11…16) неизвестны; каждый «Если» без «иначе» кладёт свой слой (эффект, жидкость) на свой номер
  const solos = (cond, num) => [0, 1, 2, 3, 4, 5].flatMap((k) => [c(111, cond(k), 0), show(num(k), `cg/fx${k}`, 1), c(0, [], 1), c(412)]);
  const run = (body) => runList([show(1, 'cg/base'), c(117, [2]), ...msg('…'), c(0)], [null, null, { list: [...body, c(0)] }]);
  // Раньше на кадре лежали все шесть слоёв вместе: основа и весь набор. Теперь — основа без наложений
  assert.deepStrictEqual(names(run(solos((k) => [0, 11 + k, 0], (k) => 10 + k))), ['cg/base']);
  // Один из переключателей событие включило само — он известен и берётся по-настоящему
  const known = runList([c(121, [11, 11, 0]), show(1, 'cg/base'), c(117, [2]), ...msg('…'), c(0)], [null, null, { list: [...solos((k) => [0, 11 + k, 0], (k) => 10 + k), c(0)] }]);
  assert.deepStrictEqual(names(known), ['cg/base+cg/fx0']);
  // «Если» с «иначе», что только стирает: набор из них тоже не кладёт слои
  const withElse = [0, 1, 2, 3, 4].flatMap((k) => [c(111, [0, 11 + k, 0]), show(10 + k, `cg/fx${k}`, 1), c(0, [], 1), c(411), c(235, [10 + k], 1), c(0, [], 1), c(412)]);
  assert.deepStrictEqual(names(run(withElse)), ['cg/base']);
  // Те же шесть «Если» кладут картинки на один номер — это выбор одной картинки (позы, кадры), как было: номер занимает последняя
  assert.deepStrictEqual(names(run(solos((k) => [0, 11 + k, 0], () => 20))), ['cg/base+cg/fx5']);
  // Условие по переменной — не флажок: её значение выбирает картинку, а не включает наложение
  assert.deepStrictEqual(names(run(solos((k) => [1, 5, 0, k, 0], (k) => 10 + k))), ['cg/base+cg/fx0+cg/fx1+cg/fx2+cg/fx3+cg/fx4+cg/fx5']);
  // Четыре «Если» — обычный выбор, а не набор
  const four = [0, 1, 2, 3].flatMap((k) => [c(111, [0, 11 + k, 0]), show(10 + k, `cg/fx${k}`, 1), c(0, [], 1), c(412)]);
  assert.deepStrictEqual(names(run(four)), ['cg/base+cg/fx0+cg/fx1+cg/fx2+cg/fx3']);
  // Кожа, волосы, лицо по флажкам — слои самой героини, а не наложения-уровни (нет имён вида glow0/glow1/glow2): набор не трогаем,
  // иначе выключенные флажки оставили бы пустой манекен
  const parts = ['skin', 'hair', 'eyes', 'mouth', 'brows', 'nails'].flatMap((nm, k) => [c(111, [0, 11 + k, 0]), show(10 + k, `cg/${nm}`, 1), c(0, [], 1), c(412)]);
  assert.deepStrictEqual(names(run(parts)), ['cg/base+cg/skin+cg/hair+cg/eyes+cg/mouth+cg/brows+cg/nails']);
  // hair1, hair2, hair3 и dress1, dress2, dress3 по флажкам — наряд и причёска, а не уровни: имена различаются цифрой, но картинки закрывают
  // большую часть холста (замер прошлой сборки, boxOf). Накладки-уровни (замер мал) и картинки без замера — по-прежнему набор
  const wear = ['hair1', 'hair2', 'hair3', 'dress1', 'dress2', 'dress3'].flatMap((nm, k) => [c(111, [0, 11 + k, 0]), show(10 + k, `cg/${nm}`, 1), c(0, [], 1), c(412)]);
  const all = ['cg/base', ...['hair1', 'hair2', 'hair3', 'dress1', 'dress2', 'dress3'].map((x) => `cg/${x}`)];
  const withBox = (area) => ({ names: all, has: (n) => all.includes(n), kind: () => 'layer', partial: () => true, movies: [], movieSet: new Set(), audio: null, texts: {}, spines: [], l2d: [], boxOf: (n) => (n === 'cg/base' ? null : area) });
  const runBox = (body, area) => runList([show(1, 'cg/base'), c(117, [2]), ...msg('…'), c(0)], [null, null, { list: [...body, c(0)] }], withBox(area));
  assert.deepStrictEqual(names(runBox(wear, 0.8)), ['cg/base+cg/hair1+cg/hair2+cg/hair3+cg/dress1+cg/dress2+cg/dress3']);
  assert.deepStrictEqual(names(runBox(wear, 0.1)), ['cg/base']);
  assert.deepStrictEqual(names(run(wear)), ['cg/base']);
  // Уровни с номером в несколько цифр (kts302, kts306) — разные картинки, не уровни
  const wide = [302, 306, 303, 310, 311, 312].flatMap((nm, k) => [c(111, [0, 11 + k, 0]), show(10 + k, `cg/kts${nm}`, 1), c(0, [], 1), c(412)]);
  assert.deepStrictEqual(names(run(wide)), ['cg/base+cg/kts302+cg/kts306+cg/kts303+cg/kts310+cg/kts311+cg/kts312']);
});

test('галерея: buildSceneAlbums берёт замеры рамки из boxes.known — наряд на весь холст не принимается за набор уровней, накладка — по-прежнему уровень', async () => {
  const { GalleryService } = require('../src/services/gallery.js');
  const svc = new GalleryService();
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const nm = ['hair1', 'hair2', 'hair3', 'dress1', 'dress2', 'dress3'];
  const body = nm.flatMap((x, k) => [c(111, [0, 11 + k, 0]), show(10 + k, `cg/${x}`, 1), c(0, [], 1), c(412)]);
  const ev = { id: 'ce1', name: 'Сцена', where: '', list: [show(1, 'cg/base'), c(117, [2]), c(101, ['', 0, 0, 2]), c(401, ['…']), c(0)] };
  // Свежий список команд на каждую сборку: разбор запоминает ответ по списку
  const mkCes = () => [null, null, { list: [...body, c(0)] }];
  const rels = ['base', ...nm].map((x) => `img/pictures/cg/${x}.png`);
  const kindOf = new Map(rels.map((r) => [r, r.endsWith('base.png') ? 'cg' : 'layer']));
  const entries = new Map(rels.map((r) => [r, { size: 1000, w: 816, h: 624, opaque: 1, alpha: true }]));
  // Запись замера: [размер, доля, ширина, x0, y0, x1, y1] — рамка в долях холста
  const rec = (box) => [1000, 1, 1, ...box];
  const run = async (known) => {
    const r = await svc.buildSceneAlbums('/nonexistent', { w: 816, h: 624 }, kindOf, { ces: mkCes(), sources: [{ ...ev, list: [...ev.list] }] }, new Set(rels), entries, null, [], [], { known });
    // Сколько слоёв лежит на кадре сцены (набор «Если» без замера и с накладками — только основа)
    return Math.max(0, ...r.groups.flatMap((g) => g.finished.map((f) => f.layers.length)));
  };
  const full = Object.fromEntries(rels.slice(1).map((r) => [r, rec([0, 0, 1, 1])]));
  const small = Object.fromEntries(rels.slice(1).map((r) => [r, rec([0.4, 0.4, 0.6, 0.6])]));
  const big = await run(full), tiny = await run(small), none = await run({});
  assert.strictEqual(big, 7, 'наряд на весь холст — все слои');
  assert.ok(tiny <= 1, 'накладки-уровни — только основа (или сцены нет)');
  assert.strictEqual(none, tiny, 'без замера — по именам, как было');
});

test('галерея: movedFrames — склейка, у которой убрали набор наложений, переезжает на ту же основу с частью слоёв; на чужую основу — нет', () => {
  const { movedFrames } = require('../src/services/gallery.js');
  const L = (rel) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const before = { smear: [L('body'), L('a'), L('b'), L('c'), L('d'), L('e')], light: [L('glow'), L('a'), L('b'), L('c')] };
  const after = { clean: [L('body'), L('a')], other: [L('glow2'), L('a')], tiny: [L('body')] };
  // Общих слоёв 2 из 6 — меньше половины, но основа общая и новая склейка целиком из прежних слоёв
  assert.deepStrictEqual(movedFrames(before, after, ['clean', 'other', 'tiny']), { smear: 'clean' });
  // Основа другая (свет вместо тела): сердечко не уходит на чужую позу
  assert.deepStrictEqual(movedFrames({ light: before.light }, after, ['clean', 'other']), {});
});

test('галерея: «Если» над переменной со строкой — как в движке; в общем событии идёт нужная ветка, а не первая с картинками', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101, ['', 0, 0, 2]), c(401, [t])];
  // CE2: «если v5 == 0 — убрать картинку, иначе — показать». v5 хранит строку (команда 122 со скриптом), ноль в нём не лежит
  const ces = [null, null, { list: [c(111, [1, 5, 0, 0, 0]), c(235, [21], 1), c(0, [], 1), c(411), c(231, [21, 'cg/shown', 0, 0, 0, 0, 100, 100, 255, 0], 1), c(0, [], 1), c(412), c(0)] }];
  const run = (setV) => runList([c(122, [5, 5, 0, 4, setV]), c(117, [2]), ...msg('…'), c(0)], ces);
  const names = (r) => r.frames.filter((f) => f.msg).map((f) => f.pics.map((p) => p.name));
  assert.deepStrictEqual(names(run("'abc'")), [['cg/shown']]);
  // Число 0 — первая ветка (картинку стирают), показывать нечего
  assert.deepStrictEqual(names(run('0')), []);
});

test('галерея: composeFrames — мягкое слово («Normal», «Face») в папке CG не мешает ей быть основой; в имени файла — по-прежнему портрет', () => {
  const { composeFrames } = require('../src/services/galleryScenes.js');
  const pic = (n, name) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const kinds = { 'S/2-Normal/1-Base-4': { kind: 'cg' }, 'S/5-Face-B/1-Base-2': { kind: 'cg' }, 'S/12-Face-B-1': { kind: 'layer' }, 'Wilma Normal': { kind: 'cg' }, 'S/stand_01': { kind: 'cg' } };
  const info = (n) => kinds[n] || null;
  const shape = (pics) => composeFrames([{ pics }], info).map((x) => (x.layers ? x.layers.map((l) => l.name) : x.name));
  assert.deepStrictEqual(shape([pic(21, 'S/2-Normal/1-Base-4'), pic(22, 'S/12-Face-B-1')]), [['S/2-Normal/1-Base-4', 'S/12-Face-B-1']]);
  assert.deepStrictEqual(shape([pic(21, 'S/5-Face-B/1-Base-2')]), ['S/5-Face-B/1-Base-2']);
  // Контроль: слово в имени самого файла и портрет в рост — не CG, как раньше
  assert.deepStrictEqual(shape([pic(21, 'Wilma Normal')]), []);
  assert.deepStrictEqual(shape([pic(21, 'S/stand_01')]), []);
});

test('галерея: склеенные картинки (DarkPlasma_ComposePicture) — слои с именами из переменных встают над базой, смена лица — новый кадр, стирание убирает слои', () => {
  const { runList, analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101, ['', 0, 0, 2]), c(401, [t])];
  const setS = (v, s) => c(122, [v, v, 0, 4, `'${s}'`]);
  const kid = (v) => JSON.stringify({ name: `pictures/\\v[761]/\\v[${v}]`, offsetX: '0', offsetY: '0', scaleX: '100', scaleY: '100', opacity: '255', blendMode: '0' });
  const compose = (base, vars) => c(357, ['DarkPlasma_ComposePicture', 'composePicture', '', { basePictureId: String(base), additionalImages: JSON.stringify(vars.map(kid)) }]);
  // CE1 показывает базу «<v761>/0» и склеивает слои из v781, v782 (имена не раскрыты — плагин читает их каждый кадр)
  const ce1 = { list: [c(355, ['$gameScreen.showPicture(21, $gameVariables.value(761)+"/0",0,0,0,100,100,255,0)']), compose(21, [781, 782]), c(0)] };
  const ces = [null, ce1];
  const names = (r) => r.frames.filter((f) => f.msg).map((f) => f.pics.map((p) => p.name));
  const list = [setS(761, 'S'), setS(781, '3-Base-7'), setS(782, '2-Face-A-1'), c(117, [1]), ...msg('a'), setS(782, '2-Face-B-1'), ...msg('b'), c(235, [21]), ...msg('c'), c(0)];
  const r = runList(list, ces);
  assert.deepStrictEqual(names(r), [['S/0', 'S/3-Base-7', 'S/2-Face-A-1'], ['S/0', 'S/3-Base-7', 'S/2-Face-B-1']], 'после стирания базы слои уходят вместе с ней');
  // Слои одной картинки не делят её номер: ключ у каждого свой, порядок — над базой и под следующей картинкой
  const ns = r.frames.filter((f) => f.msg)[0].pics.map((p) => p.n);
  assert.strictEqual(new Set(ns).size, 3);
  assert.deepStrictEqual([...ns].sort((a, b) => a - b), ns);
  assert.ok(ns.every((n) => n >= 21 && n < 22));
  // Пустое имя и «папка/» слой не рисуют
  const hole = runList([setS(761, 'S'), setS(781, '3-Base-7'), setS(782, ''), c(117, [1]), ...msg('a'), setS(782, 'dir/'), ...msg('b'), c(0)], ces);
  assert.deepStrictEqual(names(hole), [['S/0', 'S/3-Base-7']], 'тот же экран — тот же кадр');
  // Альбом сцены: два кадра склейки с лицом на теле; основа — CG из папки с мягким словом, база-пустышка в склейку не идёт
  const kinds = { 'S/0': 'other', 'S/2-Normal/1-Base-4': 'cg', 'S/2-Face-A-1': 'layer', 'S/2-Face-B-1': 'layer' };
  const scene = { id: 'ce9', name: 'Сцена', where: '', list: [setS(761, 'S'), setS(781, '2-Normal/1-Base-4'), setS(782, '2-Face-A-1'), c(117, [1]), ...msg('a'), setS(782, '2-Face-B-1'), ...msg('b'), c(0)] };
  const { groups } = analyze([scene, { id: 'ce1', name: 'Показ', where: '', ...ce1 }], ces, (n) => kinds[n] || null);
  const g = groups.find((x) => x.id === 'ce9');
  assert.ok(g, 'сцена со склеенными слоями стала альбомом');
  assert.deepStrictEqual(g.finished.map((x) => x.layers.map((l) => l.name)), [['S/2-Normal/1-Base-4', 'S/2-Face-A-1'], ['S/2-Normal/1-Base-4', 'S/2-Face-B-1']]);
});

test('галерея: ручка картинки в скрипте (screen.pictures[$paneN], $picture.show) и шаблон с известной частью — слои встают в кадр', () => {
  const { runList, tokenize, evaluate } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101, ['', 0, 0, 2]), c(401, [t])];
  const names = ['ev-x-base0', 'ev-x-face1', 'ev-x-hair0'];
  const ctx = { names, has: (n) => names.includes(n), texts: {}, kind: () => 'cg', spines: [], l2d: [] };
  // Шаблон: «${$e}» известна — имя целиком, неизвестна — WILD только на её месте
  const env = { vars: new Map(), sw: new Map(), js: new Map([['$e', 'ev-x']]) };
  assert.strictEqual(evaluate(tokenize('`${$e}-face`'), env), 'ev-x-face');
  assert.strictEqual(evaluate(tokenize('`${$e}-b${$n}`'), env), 'ev-x-b\u0001');
  const sc = (...lines) => [c(355, [lines[0]]), ...lines.slice(1).map((l) => c(655, [l]))];
  const list = [
    ...sc('$e = "ev-x"'),
    ...sc('$picture = screen.pictures[2]', '$picture.show(`${$e}-base0`,0,0,0,50,50,255,0)'),
    // Слот — имя с цифрами на конце (в самой игре его кладёт eval): $pane5 — пятый
    ...sc('$picture = screen.pictures[$pane5]', '$picture.show(`${$e}-face${1}`,0,0,0,50,50,255,0)'),
    ...sc('$picture.x()', '$picture.setOpacity(10)'),
    ...msg('a'),
    // Стереть через ручку и через erasePicture с именованным слотом; безымянный «i» стирает всё
    ...sc('$picture.erase()'),
    ...msg('b'),
    ...sc('$picture = $gameScreen.picture(7)', '$picture.show("ev-x-hair0",0,0,0,50,50,255,0)', '$gameScreen.erasePicture($pane2)'),
    ...msg('c'),
    c(0),
  ];
  const r = runList(list, [], ctx);
  const pics = (k) => r.frames.filter((f) => f.msg)[k].pics.map((p) => [p.n, p.name, p.zx]);
  assert.deepStrictEqual(pics(0), [[2, 'ev-x-base0', 50], [5, 'ev-x-face1', 50]]);
  assert.deepStrictEqual(pics(1), [[2, 'ev-x-base0', 50]], 'erase() по ручке убрал только пятый слой');
  assert.deepStrictEqual(pics(2), [[7, 'ev-x-hair0', 50]], 'erasePicture($pane2) убрал второй слой, а не все по неизвестной переменной');
});

test('галерея: цепочка «Если переменная = k» на неизвестной переменной — каждая основа получает лицо, главной остаётся последняя; готовые CG без слоёв — как были', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101, ['', 0, 0, 2]), c(401, [t])];
  const show = (n, name, indent = 1) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  // Четыре отдельных «Если» на переменной 6: у каждого своя основа в номер 50 (цвет волос в игре)
  const chain = (prefix) => [0, 1, 2, 3].flatMap((k) => [c(111, [1, 6, 0, k, 0]), show(50, `${prefix}${k}`), c(0, [], 1), c(412)]);
  const names = ['cg/base_0', 'cg/base_1', 'cg/base_2', 'cg/base_3', 'cg/face', 'cg/done_0', 'cg/done_1', 'cg/done_2', 'cg/done_3'];
  const ctx = { names, has: (n) => names.includes(n), texts: {}, kind: () => 'cg', spines: [], l2d: [] };
  const run = (list) => runList(list, [], ctx).frames.filter((f) => f.msg).map((f) => f.pics.map((p) => p.name));
  const withFace = run([...chain('cg/base_'), show(52, 'cg/face', 0), ...msg('a'), c(0)]);
  const bases = withFace.map((p) => p[0]);
  for (const k of [0, 1, 2, 3]) assert.ok(withFace.some((p) => p.join() === `cg/base_${k},cg/face`), `основа ${k} с лицом`);
  assert.strictEqual(withFace[withFace.length - 1].join(), 'cg/base_3,cg/face', 'главный кадр — последняя ветка, как и было (хеши избранного)');
  assert.strictEqual(new Set(bases).size, 4);
  // Над выбором ничего нет — цельные CG не размножаются
  const bare = run([...chain('cg/done_'), ...msg('a'), c(0)]);
  assert.deepStrictEqual(bare, [['cg/done_3']]);
});

test('галерея: цепочка «Если» над чужой основой (головной убор на портрете) и гардероб на 20+ значений не размножают кадры и не делают анимацию', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101, ['', 0, 0, 2]), c(401, [t])];
  const show = (n, name, indent = 1) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const chain = (n, prefix, count) => Array.from({ length: count }, (_, k) => [c(111, [1, 6, 0, k, 0]), show(n, `${prefix}${k}`), c(0, [], 1), c(412)]).flat();
  const files = (prefix, count) => Array.from({ length: count }, (_, k) => `${prefix}${k}`);
  const names = ['p/face', 'p/face2', ...files('p/hat_', 12), ...files('cg/cloth_', 24), ...files('cg/base_', 4), 'cg/mouth'];
  const ctx = { names, has: (n) => names.includes(n), texts: {}, kind: () => 'cg', spines: [], l2d: [] };
  const go = (list) => runList(list, [], ctx).frames;
  // Головной убор по цепочке (номер 3) лежит над лицом (номер 1), а над ним ещё слой (номер 5): основа — лицо,
  // вариантов убора нет, кадр один
  const hat = go([show(1, 'p/face', 0), ...chain(3, 'p/hat_', 4), show(5, 'p/face2', 0), ...msg('a'), c(0)]);
  assert.deepStrictEqual(hat.map((f) => f.pics.map((p) => p.name)), [['p/face', 'p/hat_3', 'p/face2']]);
  // Гардероб в 24 значения на нижней картинке с лицом сверху: больше 12 вариантов — слой, а не сцена, главный кадр один
  const wardrobe = go([...chain(1, 'cg/cloth_', 24), show(2, 'cg/mouth', 0), ...msg('a'), ...msg('b'), c(0)]);
  assert.deepStrictEqual(wardrobe.map((f) => f.pics.map((p) => p.name)), [['cg/cloth_23', 'cg/mouth']]);
  assert.ok(wardrobe.every((f) => !f.wait && !f.anim));
  // Цвет волос (4 значения) на нижней основе — варианты есть, но один раз за сцену: вторая реплика с другим лицом не повторяет их.
  // Варианты идут без пауз (раскадровкой не считаются)
  const colours = go([...chain(1, 'cg/base_', 4), show(2, 'cg/mouth', 0), ...msg('a'), show(3, 'p/face2', 0), ...msg('b'), c(0)]);
  assert.deepStrictEqual(colours.map((f) => f.pics.map((p) => p.name).join()), ['cg/base_0,cg/mouth', 'cg/base_1,cg/mouth', 'cg/base_2,cg/mouth', 'cg/base_3,cg/mouth', 'cg/base_3,cg/mouth,p/face2']);
  assert.ok(colours.every((f) => !f.wait && !f.anim));
  // Те же четыре значения, но картинки — прозрачные слои (одежда, голова, фигура в рост), а не плотная основа: варианты не нужны,
  // кадр один; прозрачная по замеру (partial) — так же
  const asLayers = (extra) => runList([...chain(1, 'cg/base_', 4), show(2, 'cg/mouth', 0), ...msg('a'), c(0)], [], { ...ctx, ...extra }).frames.map((f) => f.pics.map((p) => p.name).join());
  assert.deepStrictEqual(asLayers({ kind: () => 'layer' }), ['cg/base_3,cg/mouth']);
  assert.deepStrictEqual(asLayers({ kind: () => 'portrait' }), ['cg/base_3,cg/mouth']);
  assert.deepStrictEqual(asLayers({ partial: () => true }), ['cg/base_3,cg/mouth']);
  assert.strictEqual(asLayers({ partial: () => false }).length, 4, 'плотная основа — варианты по-прежнему есть');
});

test('галерея: переменная, в которую клали число, а потом строку, в «Если» неизвестна — ветки с картинками не пропадают', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  // CE2 — как «характеристика» в общем событии: v3 = число, потом название; «если v3 == 2 — показать»
  const ces = [null, null, { list: [c(122, [3, 3, 0, 4, "'Strength'"]), c(111, [1, 3, 0, 2, 0]), c(231, [21, 'cg/shown', 0, 0, 0, 0, 100, 100, 255, 0], 1), c(0, [], 1), c(412), c(0)] }];
  const names = (r) => r.frames.flatMap((f) => f.pics.map((p) => p.name));
  const msg = [c(101, ['', 0, 0, 2]), c(401, ['…'])];
  // Число лежало в v3 раньше — сравнение с названием не решает, идём в ветку
  assert.ok(names(runList([c(122, [3, 3, 0, 0, 3]), c(117, [2]), ...msg, c(0)], ces)).includes('cg/shown'));
});

test('галерея: строка, которую скрипт положил в переменную после числа, в «Если v == 0» известна — идёт нужная ветка; с ненулевым числом — по-прежнему неизвестна', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const names = (r) => r.frames.flatMap((f) => f.pics.map((p) => p.name));
  const msg = [c(101, ['', 0, 0, 2]), c(401, ['…'])];
  // v3 был 0 («ничего не выбрано»), скрипт положил название сцены: «если v3 == 0» — ложь, идём в «иначе» (так в Wren: переменная с папкой CG)
  const ce = (n) => ({ list: [c(111, [1, 3, 0, n, 0]), show(21, 'cg/zero', 1), c(0, [], 1), c(411), show(21, 'cg/other', 1), c(0, [], 1), c(412), c(0)] });
  const setName = [c(122, [3, 3, 0, 0, 0]), c(122, [3, 3, 0, 4, "'SceneCG_Felix'"])];
  const withZero = names(runList([...setName, c(117, [2]), ...msg, c(0)], [null, null, ce(0)]));
  assert.ok(withZero.includes('cg/other') && !withZero.includes('cg/zero'), withZero.join());
  // С числом, не нулём, сравнение остаётся неизвестным: первая ветка с картинками
  const withTwo = names(runList([...setName, c(117, [2]), ...msg, c(0)], [null, null, ce(2)]));
  assert.ok(withTwo.includes('cg/zero'), withTwo.join());
});

test('галерея: размер экрана — CG 2560×1920 в 50 % на экране 1280×960 не растягивают экран, фоны в 100 % не перебивают их', async () => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'screen-zoom-'));
  fs.mkdirSync(path.join(root, 'js'));
  fs.writeFileSync(path.join(root, 'js', 'plugins.js'), 'var $plugins = [{"name":"Community_Basic","status":true,"description":"","parameters":{"screenWidth":"1280","screenHeight":"960"}}];');
  try {
    const entries = new Map();
    for (let i = 0; i < 40; i++) entries.set(`img/pictures/cg${i}.png`, { w: 2560, h: 1920 });
    for (let i = 0; i < 10; i++) entries.set(`img/pictures/bg${i}.png`, { w: 1280, h: 960 });
    const show = (name, z) => ({ code: 231, indent: 0, parameters: [1, name, 0, 0, 0, 0, z, z, 255, 0] });
    const list = [];
    for (let i = 0; i < 20; i++) list.push(show(`cg${i}`, 50));
    for (let i = 0; i < 30; i++) list.push(show(`bg${i % 10}`, 100));
    assert.deepStrictEqual(await new GalleryService().screenFor(root, entries, [{ list }]), { w: 1280, h: 960 });
    // Те же CG в 100 % — экран растянут, как и раньше
    const full = [];
    for (let i = 0; i < 20; i++) full.push(show(`cg${i}`, 100));
    assert.deepStrictEqual(await new GalleryService().screenFor(root, entries, [{ list: full }]), { w: 2560, h: 1920 });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('галерея: $gameTemp.reserveCommonEvent(n) с известным номером — как команда «Общее событие»; формула «K + переменная» привязывает переменную', () => {
  const { runList, analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101, ['', 0, 0, 2]), c(401, [t])];
  const ce5 = { id: 5, name: 'Не ушёл', list: [c(355, ['var id = 40 + $gameVariables.value(2);']), c(655, ['$gameTemp.reserveCommonEvent(id);']), c(0)] };
  const ce46 = { id: 46, name: 'Поражение 6', list: [c(231, [1, 'cg46', 0, 0, 0, 0, 100, 100, 255, 0]), ...msg('раз'), ...msg('два'), ...msg('три'), c(0)] };
  const ces = []; ces[5] = ce5; ces[46] = ce46;
  const names = ['cg46'];
  const ctx = { names, has: (n) => names.includes(n), texts: {}, kind: () => 'cg', spines: [], l2d: [] };
  // Страница карты: V2=6 → общее событие 5 → скрипт зовёт 46
  const page = [c(122, [2, 2, 0, 0, 6]), c(117, [5]), c(0)];
  const r = runList(page, ces, ctx);
  assert.ok(r.frames.some((f) => f.pics.some((p) => p.name === 'cg46')), 'через скрипт дошли до события 46');
  // Переменная неизвестна — никуда не идём, ничего не выдумываем
  assert.ok(!runList([c(117, [5]), c(0)], ces, ctx).frames.some((f) => f.pics.length));
  // Событие 41 и 46 как свои источники: «cg\v[2]» без привязки совпало бы с обеими картинками. Формула «40 + value(2)» и
  // константы 1 и 6 в V2 дают им V2=1 и V2=6
  const shot = (id) => ({ id, name: `s${id}`, list: [c(231, [1, 'cg\\v[2]', 0, 0, 0, 0, 100, 100, 255, 0]), c(231, [2, 'x\\v[2]', 0, 0, 0, 0, 100, 100, 255, 0]), ...msg('раз'), ...msg('два'), ...msg('три'), c(0)] });
  const dces = []; dces[5] = ce5; dces[41] = shot(41); dces[46] = shot(46);
  const pic = ['cg1', 'cg6', 'x1', 'x6'];
  const srcs = [{ id: 'm1e1p0', where: '', name: 'комната', list: [c(122, [2, 2, 0, 0, 1]), c(122, [2, 2, 0, 0, 6]), c(117, [5]), c(0)] }, { id: 'ce41', where: '', name: 's41', list: dces[41].list }, { id: 'ce46', where: '', name: 's46', list: dces[46].list }];
  const { groups } = analyze(srcs, dces, () => 'cg', () => false, pic);
  const of = (id) => (groups.find((g) => g.id === id) || { names: [] }).names;
  assert.deepStrictEqual(of('ce41'), ['cg1', 'x1']);
  assert.deepStrictEqual(of('ce46'), ['cg6', 'x6']);
});

test('галерея: composeFrames — под частичной CG основа тянет вниз картинки во весь экран подряд (пар под фигурой), остановка на первой другой', () => {
  const { composeFrames } = require('../src/services/galleryScenes.js');
  const pic = (n, name, extra = {}) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
  const kinds = { yuge: { kind: 'layer', uses: 1 }, steam: { kind: 'layer', uses: 1 }, body: { kind: 'cg', partial: true, uses: 1 }, stand: { kind: 'portrait', uses: 1 }, face: { kind: 'layer', uses: 1 }, crowd: { kind: 'layer', uses: 20 } };
  const shape = (pics) => composeFrames([{ pics }], (n) => kinds[n] || null).map((x) => (x.layers ? x.layers.map((l) => l.name) : x.name));
  // Пар лежит под фигурой номером ниже — раньше срезался (основа — частичная CG), теперь в кадре
  assert.deepStrictEqual(shape([pic(1, 'yuge'), pic(2, 'body')]), [['yuge', 'body']]);
  assert.deepStrictEqual(shape([pic(1, 'steam'), pic(2, 'yuge'), pic(3, 'body'), pic(4, 'face', { x: 10 })]), [['steam', 'yuge', 'body', 'face']]);
  // Портрет прямо под ней — не слой: стоп, и всё, что ниже него, остаётся за кадром
  assert.deepStrictEqual(shape([pic(1, 'yuge'), pic(2, 'stand'), pic(3, 'body')]), ['body']);
  // Картинка из многих событий (спрайт разговора), сдвинутая или не на весь экран — тоже стоп
  assert.deepStrictEqual(shape([pic(1, 'crowd'), pic(2, 'body')]), ['body']);
  assert.deepStrictEqual(shape([pic(1, 'yuge', { zx: 50, zy: 50 }), pic(2, 'body')]), ['body']);
  assert.deepStrictEqual(shape([pic(1, 'yuge', { x: 40 }), pic(2, 'body')]), ['body']);
});

test('галерея: ролики-петли — сначала хозяева, назвавшие ролик точно; общий обработчик с переменной берёт только остаток', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101, ['', 0, 0, 2]), c(401, [t])];
  const prep = (name) => c(357, ['MoviePicture', 'PREPARE', '', { fileName: name, loop: 'true' }]);
  const show = c(231, [2, '', 0, 0, 0, 0, 100, 100, 255, 0]);
  const movies = ['dew1', 'dew2', 'dew3'];
  const video = { videoRel: (n) => `movies/${n}.webm`, outerRel: () => null };
  const loops = (srcs, ces = []) => analyze(srcs, ces, () => 'cg', () => false, [], movies, () => false, null, { video }).loops.map((l) => `${l.id}:${l.names.join('+')}`).sort();
  const lines = [...msg('раз'), ...msg('два'), ...msg('три')];
  // Общий обработчик (переменная неизвестна) стоит первым, но ролик dew2 назван точно — он у другого события
  assert.deepStrictEqual(loops([
    { id: 'ce1', where: '', name: 'общий', list: [prep('dew\\v[2]'), show, ...lines, c(0)] },
    { id: 'ce2', where: '', name: 'свой', list: [prep('dew2'), show, ...lines, c(0)] }]), ['ce1:dew1+dew3', 'ce2:dew2']);
  // Привязка общего события к значению переменной (формула «40 + value(2)») делает имя точным: каждому свой ролик
  const ce5 = { id: 5, name: 'Не ушёл', list: [c(355, ['var id = 40 + $gameVariables.value(2);']), c(655, ['$gameTemp.reserveCommonEvent(id);']), c(0)] };
  const own = (id) => ({ id, name: `s${id}`, list: [prep('dew\\v[2]'), show, ...lines, c(0)] });
  const ces = []; ces[5] = ce5; ces[41] = own(41); ces[42] = own(42);
  assert.deepStrictEqual(loops([
    { id: 'm1e1p0', where: '', name: 'комната', list: [c(122, [2, 2, 0, 0, 1]), c(122, [2, 2, 0, 0, 2]), c(0)] },
    { id: 'ce5', where: '', name: 'не ушёл', list: ce5.list },
    { id: 'ce41', where: '', name: 's41', list: ces[41].list }, { id: 'ce42', where: '', name: 's42', list: ces[42].list }], ces), ['ce41:dew1', 'ce42:dew2']);
});

test('галерея: обложка — первый файл раздела, закрывающий экран, а не стоящая фигура; прозрачная заглушка обложкой не бывает; маленькая петля — не анимация', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-cover-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data', 'movies']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  // PNG с прозрачностью (тип 6) на весь экран 200×100, плотный по байтам: CG, а не слой
  const png = () => { const b = Buffer.alloc(6000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(200, 16); b.writeUInt32BE(100, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, 5996); return b; };
  const share = { sc1: 0.25, sc2: 1, gh1: 0, gh2: 0.5 };
  for (const n of Object.keys(share)) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png());
  await fsp.writeFile(path.join(game, 'movies', 'hud.webm'), 'x');
  // Полоска 70×14 в экране 200×100: по сторонам не мельче четверти, но по площади меньше 5 % — тоже интерфейс; 70×16 (5,6 %) — настоящая вставка
  await fsp.writeFile(path.join(game, 'movies', 'strip.webm'), 'y');
  await fsp.writeFile(path.join(game, 'movies', 'insert.webm'), 'z');
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 200, screenHeight: 100 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), '[null]');
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  svc.vision = { available: true, version: 'v', score: async () => 0.9 };
  svc.opaqueShare = async (file) => ({ share: share[path.basename(file, '.png')], cols: 0.6, box: [0, 0, 1, 1] });
  // Распознавание после сборки пересобирает игру фоном (visionPass → build): та сборка шла бы рядом со следующей сборкой
  // теста, спрашивала бы ffprobe и переписывала его кэш, пока тест этот кэш читает
  t.mock.method(svc, 'visionPass', async () => {});
  // Ролик 30×20 в петле: полоска интерфейса; ответ ffprobe — с размером кадра
  const sizes = { 'hud.webm': [30, 20], 'strip.webm': [70, 14], 'insert.webm': [70, 16] };
  t.mock.method(svc, 'probe', async (file) => { const [w, h] = sizes[path.basename(String(file))] || [30, 20]; return { duration: 1, audio: false, w, h }; });
  const quiet = [t.mock.method(console, 'log', () => {}), t.mock.method(console, 'warn', () => {})];
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.forEach((m) => m.mock.restore());
  const album = (n) => index.albums.find((a) => a.files.some((f) => f.endsWith(`${n}.png`)));
  assert.ok(album('sc1') && album('gh1'), JSON.stringify(index.albums.map((a) => [a.key, a.files])));
  assert.ok(album('sc1').cover.endsWith('sc2.png'), `обложка — полный CG, а не фигура: ${album('sc1').cover}`);
  assert.ok(album('gh1').cover.endsWith('gh2.png'), `заглушка (0 % непрозрачного) — не обложка: ${album('gh1').cover}`);
  assert.ok(!index.albums.some((a) => a.files.some((f) => f.endsWith('hud.webm') && a.kind === 'animation')), 'маленькая петля — не альбом анимаций');
  assert.ok(!index.albums.some((a) => a.files.some((f) => f.endsWith('strip.webm') && a.kind === 'animation')), 'узкая полоска меньше 5 % экрана — интерфейс, не анимация');
  assert.ok(index.albums.some((a) => a.files.some((f) => f.endsWith('insert.webm') && a.kind === 'animation')), 'вставка в 5,6 % экрана — анимация');
  // Запись ролика в кэше: размер кадра сохранён; старая запись из трёх полей считается отсутствующей — ffprobe спросят снова
  const cache = path.join(path.dirname(svc.indexPath('G')), 'gallery-probe.json');
  assert.deepStrictEqual(Object.values(JSON.parse(await fsp.readFile(cache, 'utf8'))).map((v) => v.slice(3).join('x')).sort(), ['30x20', '70x14', '70x16']);
  const asked = svc.probe.mock.callCount();
  await svc.runBuild('G', { done: 0, total: 0 });
  assert.strictEqual(svc.probe.mock.callCount(), asked, 'запись с размером берётся из кэша');
  const old = JSON.parse(await fsp.readFile(cache, 'utf8'));
  for (const k of Object.keys(old)) old[k] = old[k].slice(0, 3);
  await fsp.writeFile(cache, JSON.stringify(old));
  await svc.runBuild('G', { done: 0, total: 0 });
  assert.strictEqual(svc.probe.mock.callCount(), asked + 3, 'старые записи без размера — пробуем заново');
});

test('галерея: врезка в рамке, которую показывает событие, — CG, а не слой; окно интерфейса и фигура без рамки — слои; рабочий .png вытесняет зашифрованного двойника', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-cutin-'));
  // Сборка дописывает кэши в _media уже после ответа — каталог убираем с повторами
  t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = () => { const b = Buffer.alloc(6000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(200, 16); b.writeUInt32BE(100, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, 5996); return b; };
  // Замер: врезка — 20 % экрана и почти весь свой прямоугольник; окно интерфейса замеряется так же, но события его не показывают;
  // фигура без рамки (те же 20 %) в прямоугольнике занимает меньше его половины
  const measure = { patch_1: { share: 1, box: [0, 0, 1, 1] }, patch_2: { share: 0.2, box: [0.3, 0, 0.7, 0.6] }, cutin: { share: 0.2, box: [0.3, 0, 0.7, 0.6] }, window: { share: 0.2, box: [0.3, 0, 0.7, 0.6] }, statue: { share: 0.2, box: [0.2, 0, 0.8, 1] }, sidebar: { share: 0.32, box: [0.65, 0, 1, 1] } };
  for (const n of Object.keys(measure)) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png());
  // Двойники: .rpgmvp рядом с рабочим .png того же имени — лишний; .rpgmvp без своего .png остаётся
  const enc = () => Buffer.concat([Buffer.from('RPGMV\0\0\0\x03\x01\0\0\0\0\0'), png()]);
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'twin.png'), png());
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'twin.rpgmvp'), enc());
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'lone.rpgmvp'), enc());
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 200, screenHeight: 100 } }));
  const show = (name) => ({ code: 231, indent: 0, parameters: [1, name, 0, 0, 0, 0, 100, 100, 255, 0] });
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'сцена', list: [show('cutin'), show('patch_1'), show('patch_2'), show('statue'), show('sidebar'), { code: 0, indent: 0, parameters: [] }] }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  svc.vision = { available: true, version: 'v', score: async () => 0.9 };
  svc.opaqueShare = async (file) => ({ ...(measure[path.basename(file, '.png')] || { share: 1, box: [0, 0, 1, 1] }), cols: 0.3 });
  const quiet = [t.mock.method(console, 'log', () => {}), t.mock.method(console, 'warn', () => {})];
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.forEach((m) => m.mock.restore());
  const kindOf = (n) => index.albums.find((a) => a.files.some((f) => f.endsWith(n)))?.kind;
  assert.strictEqual(kindOf('cutin.png'), 'cg', 'врезка в рамке, показанная событием, — CG');
  assert.strictEqual(kindOf('patch_2.png'), 'layer', 'заплатка с тем же замером, но в альбоме с полной CG, — слой, а не кадр сама по себе');
  assert.strictEqual(kindOf('window.png'), 'layer', 'то же по замеру, но событие её не показывает — слой (окно интерфейса)');
  assert.strictEqual(kindOf('statue.png'), 'layer', 'фигура без рамки: непрозрачное не заполняет свой прямоугольник — слой');
  assert.strictEqual(kindOf('sidebar.png'), 'layer', 'сплошная колонка во всю высоту, которую показывает событие (боковая панель), — слой');
  const files = index.albums.flatMap((a) => a.files);
  assert.ok(files.some((f) => f.endsWith('twin.png')) && !files.some((f) => f.endsWith('twin.rpgmvp')), 'двойник .rpgmvp рядом с .png не нужен');
  assert.ok(files.some((f) => f.endsWith('lone.rpgmvp')), '.rpgmvp без своего .png остаётся');
});

test('галерея: неудачный замер фигуры под полом помним — следующая сборка тот же файл ffmpeg не гоняет, новый файл меряется заново', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-figfail-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (size = 6000) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(200, 16); b.writeUInt32BE(100, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, size - 4); return b; };
  const pic = path.join(game, 'img', 'pictures', 'fig.png');
  await fsp.writeFile(pic, png());
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 200, screenHeight: 100 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'сцена', list: [c(201, [0, 1, 5, 5, 2, 0]), c(231, [1, 'fig', 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, ['…']), c(0)] }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  svc.vision = { available: true, version: 'v', score: async () => 0.9 };
  // Фоновое распознавание после первой сборки пересобирало бы игру рядом со сборками теста: они зовут runBuild в обход очереди (build)
  svc.visionPass = async () => {};
  svc.floorMaker = async () => (cam) => ({ key: `k${cam.map}`, map: { id: cam.map } });
  svc.tonesOf = async () => [120, 60];
  const asked = [];
  svc.opaqueShare = async (file) => { asked.push(path.basename(file)); return { share: 0.3, cols: 0.5, box: [0, 0, 1, 1] }; };
  const quiet = [t.mock.method(console, 'log', () => {}), t.mock.method(console, 'warn', () => {})];
  await svc.runBuild('G', { done: 0, total: 0 });
  const first = asked.filter((n) => n === 'fig.png').length;
  assert.ok(first >= 1, 'сборка замеряла файл');
  const saved = JSON.parse(await fsp.readFile(path.join(root, '_media', 'G', 'gallery-opaque.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(saved).filter((k) => k.startsWith('figx:')), ['figx:img/pictures/fig.png'], 'неудача записана');
  asked.length = 0;
  await svc.runBuild('G', { done: 0, total: 0 });
  assert.strictEqual(asked.filter((n) => n === 'fig.png').length, 0, 'тот же файл после неудачи не меряется');
  // Файл заменили (другой размер) — меряется заново
  await fsp.writeFile(pic, png(7000));
  await svc.runBuild('G', { done: 0, total: 0 });
  quiet.forEach((m) => m.mock.restore());
  assert.ok(asked.filter((n) => n === 'fig.png').length >= 1, 'новый файл меряется заново');
});

test('галерея: composeFrames — врезка в рамке одна в кадре даёт кадр, рядом с другими картинками сцены остаётся слоем', () => {
  const { composeFrames } = require('../src/services/galleryScenes.js');
  const pic = (n, name) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const kinds = { cutin: { kind: 'cg', framed: true, partial: true, uses: 1 }, back: { kind: 'layer', uses: 1 }, body: { kind: 'cg', partial: true, uses: 1 } };
  const shape = (pics) => composeFrames([{ pics }], (n) => kinds[n] || null).map((x) => (x.layers ? x.layers.map((l) => l.name) : x.name));
  assert.deepStrictEqual(shape([pic(1, 'cutin')]), ['cutin'], 'одна врезка — кадр');
  assert.deepStrictEqual(shape([pic(1, 'back'), pic(2, 'cutin')]), [], 'рядом со слоем сцены врезка — слой, основы нет, кадра нет (как было)');
  assert.deepStrictEqual(shape([pic(1, 'body'), pic(2, 'cutin')]), [['body', 'cutin']], 'рядом с настоящей CG основа — она');
});

test('галерея: сборка читает CSV реплик (регистр имени как на Windows), альбомы те же с таблицей и без, рамка окна — своя картинка', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-csv-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const pics = path.join(root, 'G', 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  await fsp.mkdir(path.join(root, 'G', 'data'), { recursive: true });
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=816x624', '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(pics, 'base.png')]);
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue@0.0:s=816x624,format=rgba', '-frames:v', '1', path.join(pics, 'layer.png')]);
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black@0.5:s=816x180,format=rgba', '-frames:v', '1', path.join(pics, '!Dialog.png')]);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const csv = (id) => c(357, ['DialogFromCSVwithPic', 'showDialogById', '', { dialogId: id, csvFile: 'Talk.csv', position: 'Bottom', pictureName: '!Dialog', pictureId: '95' }]);
  const galge = c(357, ['LL_GalgeChoiceWindow', 'showChoice', '', { messageText: 'Which one?', choices: JSON.stringify([JSON.stringify({ label: 'Left', switchId: '' }), JSON.stringify({ label: 'Right', switchId: '' })]), variableNumber: '3' }]);
  const events = [c(231, [1, 'base', 0, 0, 0, 0, 100, 100, 255, 0]), csv('1'), c(657, ['x']), c(231, [2, 'layer', 0, 0, 0, 0, 100, 100, 255, 0]), csv('2'), galge, c(0)];
  await fsp.writeFile(path.join(root, 'G', 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Scene', list: events }]));
  await fsp.writeFile(path.join(root, 'G', 'data', 'MapInfos.json'), '[null]');
  const table = path.join(root, 'G', 'data', 'talk.csv');
  await fsp.writeFile(table, '﻿1,\\px[114]Bob,Hello.\r\n,,Second line.\r\n,,\r\n,,\r\n2,,Narration.\r\n,,\r\n,,\r\n,,\r\n');
  const build = async (tag) => {
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, `_media_${tag}`) });
    const index = await svc.runBuild('G', { done: 0, total: 0 });
    const album = index.albums.find((a) => a.key.startsWith('events/'));
    const scene = album && album.script ? await svc.scene('G', album.key) : null;
    const comps = JSON.parse(await fsp.readFile(path.join(root, `_media_${tag}`, 'G', 'gallery-scenes.json'), 'utf8').catch(() => '{}'));
    return { index, album, scene, comps };
  };
  const A = await build('with');
  await fsp.rename(table, `${table}.off`);
  const B = await build('without');
  const short = (x) => (x.k === 'pic' ? `pic:${x.i}` : x.k === 'say' ? `say:${x.who}|${x.text}` : x.k === 'choice' ? `choice:${x.o.join(',')}:${x.i}` : x.k);
  // Сводка сцены (sum) — по сценарию, а с таблицей реплик у сцены текст есть: альбомы сравниваем без неё
  const strip = (idx) => JSON.stringify(idx.albums.map(({ script, sum, ...a }) => a));
  assert.strictEqual(strip(A.index), strip(B.index), 'альбомы с таблицей и без неё одни и те же');
  for (const f of A.index.albums.flatMap((a) => a.files).filter((f) => f.startsWith('@cg/'))) assert.deepStrictEqual(A.comps[f.slice(4)], B.comps[f.slice(4)], 'склейки альбомов (слои, обрезка) те же');
  assert.ok(A.index.albums.some((a) => a.key.endsWith('!Dialog')), 'рамка окна остаётся картинкой в своём альбоме');
  assert.ok(A.album.script);
  assert.deepStrictEqual(A.scene.steps.map(short), ['pic:0', 'say:Bob|Hello.\nSecond line.', 'pic:1', 'say:|Narration.', 'say:|Which one?', 'choice:Left,Right:-1']);
  // Без таблицы остаётся окно выбора: вопрос и варианты
  assert.deepStrictEqual(B.scene.steps.map(short).filter((x) => x.startsWith('say') || x.startsWith('choice')), ['say:|Which one?', 'choice:Left,Right:-1']);
});

test('галерея: таблицы реплик — только файлы из data/, пределы и мусор не роняют сборку', async () => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-csvlim-'));
  const data = path.join(root, 'data');
  await fsp.mkdir(path.join(data, 'sub'), { recursive: true });
  await fsp.writeFile(path.join(data, 'ok.csv'), '1,Bob,Hello.\n,,\n,,\n,,\n');
  await fsp.writeFile(path.join(data, 'sub', 'a.csv'), '1,Bob,Hidden.\n,,\n,,\n,,\n');
  await fsp.writeFile(path.join(root, 'x.csv'), '1,Bob,Outside.\n,,\n,,\n,,\n');
  await fsp.writeFile(path.join(data, 'empty.csv'), '');
  await fsp.writeFile(path.join(data, 'junk.csv'), '\u0000\u0001\n"x\n,,,,\n');
  const cmd = (file) => ({ code: 357, indent: 0, parameters: ['DialogFromCSVwithPic', 'showDialogById', '', { dialogId: '1', csvFile: file }] });
  const svc = new GalleryService();
  try {
    const lists = [['ok.csv', 'OK.CSV', '../x.csv', 'sub/a.csv', 'sub\\a.csv', 'empty.csv', 'junk.csv', 'missing.csv'].map(cmd)];
    const look = await svc.dialogTables(root, lists);
    assert.strictEqual(look('ok.csv', '1').lines[0], 'Hello.', 'файл из data/ читается');
    assert.ok(look('OK.CSV', '1'), 'регистр имени не важен');
    for (const f of ['../x.csv', 'sub/a.csv', 'sub\\a.csv', 'empty.csv', 'missing.csv']) assert.strictEqual(look(f, '1'), null, `${f}: реплик нет`);
    assert.strictEqual(look('junk.csv', '1'), null, 'битый CSV: реплик нет');
    // Ни одного допустимого файла — таблиц нет, и это не ошибка
    assert.strictEqual(await svc.dialogTables(root, [['../x.csv', 'sub/a.csv', 'nope.csv'].map(cmd)]), null);
    assert.strictEqual(await svc.dialogTables(path.join(root, 'нет-игры'), lists), null, 'нет data/ — null');
    // Файл больше предела пропускается
    await fsp.writeFile(path.join(data, 'big.csv'), Buffer.alloc(4 * 1024 * 1024 + 1, 0x41));
    assert.strictEqual((await svc.dialogTables(root, [['big.csv', 'ok.csv'].map(cmd)]))('big.csv', '1'), null, 'больше предела — пропущен');
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('галерея: события «прокручиваются» на бумаге — слои, перемещение, стирание, общие события, все ветки, кадры по репликам', () => {
  const { runList, analyze, clipsOf } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, x = 0, y = 0, o = 0, op = 255, indent = 0) => c(231, [n, name, o, 0, x, y, 100, 100, op, 0], indent);
  const msg = (t) => [c(101), c(401, [t])];
  const ces = [null, { id: 1, list: [show(3, 'overlay'), ...msg('Из общего'), c(0)] }];
  const list = [show(1, 'base'), show(2, 'body', 10, 20, 1), ...msg('Привет'), c(117, [1]), c(235, [2]), c(230, [20]),
    // «Если» с переключателем, которого событие не ставит: обе ветки — варианты сцены, каждая от того, что было до развилки;
    // выбор — тоже все варианты
    c(111, [0, 5, 0]), show(4, 'then', 0, 0, 0, 255, 1), c(0, [], 1), c(411), show(4, 'else', 0, 0, 0, 255, 1), c(0, [], 1), c(412),
    c(102, [['A', 'B']]), c(402, [0, 'A']), show(5, 'choiceA', 0, 0, 0, 255, 1), c(0, [], 1), c(402, [1, 'B']), show(5, 'choiceB', 0, 0, 0, 255, 1), c(0, [], 1), c(404),
    ...msg('конец'), c(0)];
  const r = runList(list, ces);
  assert.deepStrictEqual(r.frames.map((f) => [f.pics.map((p) => p.name).join('+'), !!f.alt]), [
    ['base+body', false],
    ['base+body+overlay', false],          // общее событие внутри — в тот же кадр
    ['base+overlay', false],               // тело стёрто, потом пауза
    ['base+overlay+then', false],
    ['base+overlay+else', true],           // вариант из другой ветки
    ['base+overlay+then+choiceA', false],  // дальше — от своей ветки; реплика «конец» этот кадр не повторяет
    ['base+overlay+then+choiceB', true],
  ]);
  assert.deepStrictEqual([r.frames[0].pics[1].x, r.frames[0].pics[1].y, r.frames[0].pics[1].o], [10, 20, 1]);
  assert.strictEqual(r.frames[2].wait, 20);

  // Анимация — кадры без реплик с короткими паузами: три разных и больше, или два в цикле; реплика рвёт клип
  const talk = (who) => [show(1, `${who}_normal`), ...msg('…'), show(1, `${who}_smile`), ...msg('…'), c(0)];
  const sources = [
    { id: 'ce1', name: 'Сцена', where: '', list: [show(1, 'cg_a1'), ...msg('x'), show(2, 'cg_a2'), ...msg('y'), c(0)] },
    { id: 'ce2', name: 'Кадры', where: '', list: [show(1, 'fr_1'), c(230, [4]), show(1, 'fr_2'), c(230, [4]), show(1, 'fr_3'), c(230, [4]), c(0)] },
    ...[3, 4, 5, 6, 7].map((i) => ({ id: `ce${i}`, name: 'EV', where: '', list: talk('Maren') })),
  ];
  const kinds = { cg_a1: 'cg', cg_a2: 'layer', fr_1: 'cg', fr_2: 'cg', fr_3: 'cg', maren_normal: 'cg', maren_smile: 'cg' };
  const found = analyze(sources, [], (n) => kinds[n] || null);
  assert.deepStrictEqual(found.clips.map((x) => [x.id, x.title, x.finished.map((f) => f.name), x.wait]), [['ce2', 'Кадры', ['fr_1', 'fr_2', 'fr_3'], 4]]);
  // Кадры анимации — не в альбом события; портрет разговора — не CG
  assert.deepStrictEqual(found.groups.map((g) => [g.id, g.finished.length]), [['ce1', 2]]);
  assert.ok(found.shown.has('Maren_smile'), 'показанные событиями картинки — для правила раскадровки по именам');
  const frames = (l) => runList(l, []).frames;
  const loop = [show(1, 'p_1'), ...msg('Начали'), c(112), show(1, 'p_1'), c(230, [6]), show(1, 'p_2'), c(230, [6]), c(413), ...msg('Ах'), c(0)];
  assert.deepStrictEqual(clipsOf(frames(loop)).map((cl) => cl.map((f) => f.pics[0].name)), [['p_1', 'p_2']], 'два кадра в цикле — анимация');
  // Две разные анимации на одной основе — обе; повтор первой в комнате (поверх рамка «REC», она во многих событиях) — один раз
  const anim = (layers, extra = []) => [show(1, 'b'), ...msg('…'), ...layers.flatMap((l) => [show(2, l), ...extra.map((x, i) => show(3 + i, x)), c(230, [5])]), ...msg('…'), c(0)];
  const dup = analyze([
    { id: 'ce10', name: 'A', where: '', list: anim(['x1', 'x2', 'x3']) },
    { id: 'ce11', name: 'B', where: '', list: anim(['y1', 'y2', 'y3']) },
    { id: 'm9e1p0', name: 'Повтор A', where: 'Комната', list: anim(['x1', 'x2', 'x3'], ['rec']) },
    ...[12, 13, 14].map((id) => ({ id: `ce${id}`, name: 'R', where: '', list: [show(1, 'rec'), ...msg('…'), c(0)] })),
  ], [], (n) => (n === 'b' ? 'cg' : 'layer'));
  assert.deepStrictEqual(dup.clips.map((x) => [x.id, x.finished.length]), [['ce10', 3], ['ce11', 3]]);
  const pages = [show(1, 'v_1'), c(230, [10]), show(1, 'v_2'), ...msg('…'), show(1, 'v_3'), c(230, [60]), show(1, 'v_4'), c(230, [10]), c(0)];
  assert.deepStrictEqual(clipsOf(frames(pages)), [], 'страницы с репликами и долгими паузами — не анимация');
});

test('галерея: на бумаге — переменные и счётчик в цикле, скрипт showPicture, PictureAnimation, имя с переменной, ролики-петли', () => {
  const { runList, clipsOf, evaluate, tokenize } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101), c(401, [t])];
  const names = ['fr_1', 'fr_2', 'fr_3', 'fr_4', 'fr_5', 'sheet', 'pa_00', 'pa_01', 'pa_02', 'pa_03', 'cg/bath/ani_1', 'cg/bath/ani_2', 'cg/bath/ani_3', 'scene_body', 'ev_nell'];
  const ctx = { names, has: (n) => names.includes(n), movies: ['loop_a', 'loop_b', 'intro'] };
  const pics = (r) => r.frames.map((f) => f.pics.map((p) => p.name + (p.cell ? `#${p.cell.i}/${p.cell.n}${p.cell.dir}` : '')).join('+'));
  // Счётчик кадров: переменная 5 от 1, «Если 5 > 4 — выйти из цикла»: условие знаем — цикл крутится до конца
  const counter = [c(122, [5, 5, 0, 0, 1]), c(112),
    c(355, ['$gameScreen.showPicture(1, "fr_" + $gameVariables.value(5),'], 1), c(655, ['0, 0, 0, 100, 100, 255, 0);'], 1), c(230, [4], 1),
    c(122, [5, 5, 1, 0, 1], 1), c(111, [1, 5, 0, 4, 3], 1), c(113, [], 2), c(0, [], 2), c(412, [], 1), c(0, [], 1), c(413), ...msg('Всё'), c(0)];
  const r1 = runList(counter, [], ctx);
  assert.deepStrictEqual(pics(r1), ['fr_1', 'fr_2', 'fr_3', 'fr_4']);
  assert.deepStrictEqual(clipsOf(r1.frames).map((cl) => cl.length), [4]);
  // Свои переменные скрипта: «name = …», потом «showPicture(num, name, …)»; номер по неизвестной переменной + 23 — 23
  const vars = [c(355, ['name = "scene_body"; num = 3']), c(655, ['$gameScreen.showPicture(num,name,0,0,0,100,100,255,0)']),
    c(355, ['$gameScreen.showPicture($gameVariables.value(106)+23,"ev_nell",0,$gameVariables.value(105),0,100,100,255,0)']), ...msg('…'),
    c(355, ['for(var i = 0; i <= 100; i++){$gameScreen.erasePicture(i)}']), c(355, ['$gameScreen.showPicture(1,"fr_5",0,0,0,100,100,255,0)']), ...msg('…'), c(0)];
  assert.deepStrictEqual(runList(vars, [], ctx).frames.map((f) => f.pics.map((p) => `${p.n}:${p.name}`)), [['3:scene_body', '23:ev_nell'], ['1:fr_5']]);
  // PictureAnimation: лист из 4 кадров по горизонтали — кадры склейкой с обрезкой; кадры-файлы «pa_00…pa_03» туда и обратно
  const pa = [c(356, ['PA_INIT 4 6 横']), c(231, [1, 'sheet', 0, 0, 0, 0, 100, 100, 255, 0]), c(356, ['PA_START_LOOP 1 1']), ...msg('a'),
    c(235, [1]), c(357, ['PictureAnimation', 'INIT', '', { cellNumber: '4', frameNumber: '3', direction: 'number', fade: '0' }]),
    c(231, [2, 'pa_00', 0, 0, 0, 0, 100, 100, 255, 0]), c(357, ['PictureAnimation', 'START', '', { pictureNumber: '2', loop: 'false', animationType: '2' }]), ...msg('b'), c(0)];
  const r3 = runList(pa, [], ctx);
  assert.deepStrictEqual(pics(r3), ['sheet#0/4h', 'sheet#1/4h', 'sheet#2/4h', 'sheet#3/4h', 'sheet#0/4h', 'pa_00', 'pa_01', 'pa_02', 'pa_03', 'pa_02', 'pa_01', 'pa_00']);
  assert.deepStrictEqual(clipsOf(r3.frames).map((cl) => [cl.length, cl[0].wait]), [[4, 6], [6, 3]], 'кадры плагина — анимация и под репликами');
  // Имя с переменной, которой событие не ставит: кадр на каждый подходящий файл (в цикле с паузами — анимация)
  const wild = [c(112), c(355, ['$gameScreen.showPicture(1, "CG/Bath/ani_" + $gameVariables.value(149), 0, 0, 0, 100, 100, 255, 0);'], 1), c(230, [5], 1), c(0, [], 1), c(413), ...msg('!'), c(0)];
  // (под репликой после цикла — первый из них)
  assert.deepStrictEqual(pics(runList(wild, [], ctx)), ['cg/bath/ani_1', 'cg/bath/ani_2', 'cg/bath/ani_3', 'cg/bath/ani_1']);
  // Слишком общее имя («tachie/» + кто) — не гадаем
  assert.deepStrictEqual(runList([c(231, [1, '\\V[3]', 0, 0, 0, 0, 100, 100, 255, 0]), ...msg('?'), c(0)], [], ctx).frames, []);
  // Ролики: «loop: true» — петля сцены; имена в аргументах плагинов — картинки сцены; предзагрузка — не сцена
  const mv = [c(357, ['MoviePicture', 'PREPARE', '', { fileName: 'loop_a', loop: 'true' }]), c(356, ['MP_SET_MOVIE loop_b on']), c(231, [9, '', 0, 0, 0, 0, 100, 100, 255, 0]),
    c(356, ['MP_SET_LOOP 9 on']), c(357, ['MoviePicture', 'PREPARE', '', { fileName: 'intro', loop: 'false' }]), c(356, ['ShowCg ev_nell']),
    c(355, ['ImageManager.loadPicture("fr_1")']), c(0)];
  const r5 = runList(mv, [], ctx);
  assert.deepStrictEqual([...r5.movies], [['loop_a', true], ['loop_b', true], ['intro', false]]);
  assert.deepStrictEqual(r5.mentions, ['ev_nell']);
  // Выражения: неизвестное — дыра в имени, числа и строки — как в JS
  const env = { vars: new Map([[3, 7]]), sw: new Map(), js: new Map() };
  assert.strictEqual(evaluate(tokenize('"CG/a/" + $gameVariables.value(3).padZero(2)'), env), 'CG/a/07');
  assert.strictEqual(evaluate(tokenize('"x_" + $gameVariables.value(4)'), env), 'x_\u0001');
  assert.strictEqual(evaluate(tokenize('($gameVariables.value(3) + 1) * 2'), env), 16);
  // «и»/«или» слабее сравнений: 7 == 1 && 3 == 0 — ложь, 7 == 7 || … — истина; неизвестное с ложью через «и» — ложь
  const two = { vars: new Map([[1, 7], [2, 3]]), sw: new Map(), js: new Map() };
  assert.strictEqual(evaluate(tokenize('$gameVariables.value(1) == 1 && $gameVariables.value(2) == 0'), two), false);
  assert.strictEqual(evaluate(tokenize('$gameVariables.value(1) == 2 || $gameVariables.value(2) == 3'), two), true);
  assert.strictEqual(evaluate(tokenize('$gameVariables.value(9) == 1 && $gameVariables.value(2) == 0'), two), false);
  assert.strictEqual(evaluate(tokenize('$gameVariables.value(9) == 1 || $gameVariables.value(2) == 0'), two).toString(), 'Symbol(unknown)');
  // «variable = …» — переменная «variable», а не «var iable»
  const word = [c(355, ['variable = "scene_body"']), c(355, ['$gameScreen.showPicture(1, variable, 0, 0, 0, 100, 100, 255, 0)']), ...msg('…'), c(0)];
  assert.deepStrictEqual(pics(runList(word, [], ctx)), ['scene_body']);
  // Стереть по номеру, которого не знаем (не переменная цикла), — ничего не стирает
  const keep = [c(231, [1, 'fr_1', 0, 0, 0, 0, 100, 100, 255, 0]), c(355, ['$gameScreen.erasePicture($gameVariables.value(106) + 3)']), ...msg('…'), c(0)];
  assert.deepStrictEqual(pics(runList(keep, [], ctx)), ['fr_1']);
  // Кадр главной ветки, совпавший с последним вариантом, остаётся кадром главной ветки
  const fork = [c(111, [0, 9, 0]), c(231, [1, 'fr_1', 0, 0, 0, 0, 100, 100, 255, 0], 1), c(0, [], 1), c(411), c(231, [1, 'fr_2', 0, 0, 0, 0, 100, 100, 255, 0], 1), c(0, [], 1), c(412),
    c(231, [1, 'fr_2', 0, 0, 0, 0, 100, 100, 255, 0]), ...msg('…'), c(0)];
  assert.deepStrictEqual(runList(fork, [], ctx).frames.map((f) => `${f.pics[0].name}${f.alt ? ' alt' : ''}${f.msg ? ' m' : ''}`), ['fr_1', 'fr_2 alt', 'fr_2 m']);
  // Кадр конца ветки снят без реплики; реплика сразу после развилки — его пометка, а не новый кадр
  const fork2 = [...fork.slice(0, 7), ...msg('…'), c(0)];
  assert.deepStrictEqual(runList(fork2, [], ctx).frames.map((f) => `${f.pics[0].name}${f.alt ? ' alt' : ''}${f.msg ? ' m' : ''}`), ['fr_1 m', 'fr_2 alt']);
  // «Стереть все» скриптом; смена старой картинки на новую, «разбить» и привязанные к родителю (advanced_pictures,
  // NGT_Shatter у Seven Keys) — прошлая сцена не остаётся под новой
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const clear = [show(1, 'fr_1'), show(2, 'fr_2'), ...msg('…'), c(355, ['$gameScreen.clearPictures();']), show(3, 'fr_3'), ...msg('…'),
    show(4, 'fr_4'), c(357, ['auramz/advanced_pictures', 'attachChildren', '', { parentId: '3', childrenIds: '["4"]' }]), ...msg('…'),
    c(357, ['auramz/advanced_pictures', 'transition', '', { oldPictureId: '3', newPictureId: '5' }]), show(5, 'fr_5'), show(6, 'fr_1'), ...msg('…'),
    c(357, ['thirdparty/NGT_Shatter', 'shatterPicture', '', { method: 'simple_crash', pictureId: '6' }]), ...msg('…'), c(0)];
  // Переход гасит старую (прозрачность 0, на своём номере) — видно уже не её и не привязанную к ней
  const seen = (r) => r.frames.map((f) => f.pics.filter((p) => Number(p.op ?? 255) > 0).map((p) => p.name).join('+'));
  assert.deepStrictEqual(seen(runList(clear, [], ctx)), ['fr_1+fr_2', 'fr_3', 'fr_3+fr_4', 'fr_5+fr_1', 'fr_5']);
  const keep2 = [show(1, 'fr_1'), show(2, 'fr_2'), c(357, ['auramz/advanced_pictures', 'attachChildren', '', { parentId: '1', childrenIds: '["2"]' }]),
    show(2, 'fr_3'), c(357, ['FilterControllerMZ', 'clearEffect', '', { pictureId: '2' }]), c(235, [1]), ...msg('…'), c(0)];
  // Как в плагине: показ на занятый номер привязку сохраняет (лицо меняют показом) — стёрли родителя, ушла и она; clearEffect — не стирание
  assert.deepStrictEqual(pics(runList(keep2, [], ctx)), [], 'clearEffect — не стирание; новая картинка на номере ребёнка уходит с родителем');
  // Номер ребёнка стёрли сам по себе — новая картинка на нём уже ничья
  const keep3 = [show(1, 'fr_1'), show(2, 'fr_2'), c(357, ['auramz/advanced_pictures', 'attachChildren', '', { parentId: '1', childrenIds: '["2"]' }]),
    c(235, [2]), show(2, 'fr_3'), c(235, [1]), ...msg('…'), c(0)];
  assert.deepStrictEqual(pics(runList(keep3, [], ctx)), ['fr_3']);
  // Несколько неизвестных частей подряд — шаблон всё равно быстрый
  const many = { names: Array.from({ length: 20000 }, (_, i) => `pic_${i}_x`), has: () => true };
  const t0 = Date.now();
  runList([c(231, [1, 'zzz\\V[1]\\V[2]\\V[3]\\V[4]\\V[5]q', 0, 0, 0, 0, 100, 100, 255, 0]), ...msg('…'), c(0)], [], many);
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} мс`);
});

test('галерея: общее событие, которое не открыли из-за глубины, забывает только то, что пишет; JS «if … else» — одна ветка', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101), c(401, [t])];
  const js = (src) => c(355, [src]);
  const show = (n, expr) => js(`$gameScreen.showPicture(${n}, ${expr}, 0, 0, 0, 100, 100, 255, 0);`);
  const names = ['pose/7/body_1', 'pose/8/body_1', 'pose/7/eyes_3', 'pose/7/eyes_3_r', 'pic_a', 'pic_b', 'pic_c', 'pic_x'];
  const ctx = { names, has: (n) => names.includes(n), movies: [] };
  const pics = (r) => r.frames.map((f) => f.pics.map((p) => p.name).join('+'));
  // Сцена ставит позу (переменная 1) и номер 2, зовёт цепочку в три яруса, а четвёртое событие (его не открывают) — из третьего;
  // картинки показывает сцена после возврата. Раньше четвёртое событие стирало все переменные, и имя «pose/…/body_1»
  // подходило всем позам. tail — что пишет это неоткрытое событие
  const chain = (tail) => [null, { list: [c(117, [2]), c(0)] }, { list: [c(117, [3]), c(0)] }, { list: [c(117, [4]), c(0)] }, { list: [...tail, c(0)] }, { list: [c(122, [2, 2, 0, 0, 0]), c(0)] }];
  const scene = [c(122, [1, 1, 0, 0, 7]), c(122, [2, 2, 0, 0, 8]), c(117, [1]), show(1, '"pose/" + $gameVariables.value(1) + "/body_1"'), show(2, '"zz/" + $gameVariables.value(2)'), ...msg('…'), c(0)];
  assert.deepStrictEqual(pics(runList(scene, chain([]), ctx)), ['pose/7/body_1+zz/8'], 'неоткрытое событие ничего не пишет — известно всё');
  assert.deepStrictEqual(pics(runList(scene, chain([c(122, [2, 2, 0, 0, 0])]), ctx)), ['pose/7/body_1'], 'переменная 1 цела, 2 забыта (её картинка без имени не показана)');
  assert.deepStrictEqual(pics(runList(scene, chain([js('$gameVariables.setValue(2, 1);')]), ctx)), ['pose/7/body_1'], 'запись скриптом — тоже запись');
  assert.deepStrictEqual(pics(runList(scene, chain([c(117, [5])]), ctx)), ['pose/7/body_1'], 'то, что пишет вложенное событие, — тоже');
  assert.ok(!pics(runList(scene, chain([js('$gameVariables.setValue($gameVariables.value(9), 1);')]), ctx)).some((x) => x.includes('zz/8')), 'номер из выражения — что записано, не знаем: забываем всё');
  // Ввод числа, выбор предмета, данные места: переменную ставит игра — тоже запись
  for (const code of [103, 104, 285]) assert.deepStrictEqual(pics(runList(scene, chain([c(code, [2, 1])]), ctx)), ['pose/7/body_1'], `команда ${code} пишет переменную`);
  // Диапазон переключателей (121): сцена знает «выключен» (else), неоткрытое событие мог включить — условие неизвестно, первая ветка
  const swScene = [c(121, [5, 5, 1]), c(117, [1]), c(355, ['if ($gameSwitches.value(5)) {']), c(655, ['$gameVariables.setValue(3, "pic_a");']), c(655, ['} else {']), c(655, ['$gameVariables.setValue(3, "pic_b");']), c(655, ['}']), show(1, '$gameVariables.value(3)'), ...msg('…'), c(0)];
  assert.deepStrictEqual(pics(runList(swScene, chain([]), ctx)), ['pic_b'], 'неоткрытое событие переключатель не трогает — выключен');
  assert.deepStrictEqual(pics(runList(swScene, chain([c(121, [4, 6, 0])]), ctx)), ['pic_a'], 'диапазон переключателей забыт');
  // JS «if … else»: условие знаем — одна ветка; не знаем — первая; цепочка else-if; без скобок — как прежде
  const jsl = (...lines) => lines.map((l, i) => c(i ? 655 : 355, [l]));
  const branch = (cond, extra = []) => runList([...extra, ...jsl(`if (${cond}) {`, '$gameVariables.setValue(3, "pic_a");', '} else if ($gameVariables.value(9) == 2) {', '$gameVariables.setValue(3, "pic_b");',
    '} else {', '$gameVariables.setValue(3, "pic_c");', '}'), show(1, '$gameVariables.value(3)'), ...msg('…'), c(0)], [], ctx);
  assert.deepStrictEqual(pics(branch('$gameSwitches.value(4)', [c(121, [4, 4, 0])])), ['pic_a'], 'условие истинно — первая ветка');
  assert.deepStrictEqual(pics(branch('$gameSwitches.value(4)', [c(121, [4, 4, 1]), c(122, [9, 9, 0, 0, 2])])), ['pic_b'], 'ложно, else-if истинно — вторая');
  assert.deepStrictEqual(pics(branch('$gameSwitches.value(4)', [c(121, [4, 4, 1]), c(122, [9, 9, 0, 0, 5])])), ['pic_c'], 'всё ложно — else');
  assert.deepStrictEqual(pics(branch('$gameSwitches.value(4)')), ['pic_a'], 'условие неизвестно — первая ветка, а не последняя');
  // Имя из самой переменной («setValue(94, "pose/" + … + value(94))») в двух ветках: приставка одна, а не обе подряд
  const eyes = (sw) => runList([c(122, [1, 1, 0, 0, 7]), c(122, [94, 94, 0, 0, 3]), ...(sw === undefined ? [] : [c(121, [8, 8, sw])]),
    ...jsl('if(!$gameSwitches.value(8)){', ' $gameVariables.setValue(94, "pose/" + $gameVariables.value(1).toString() + "/eyes_" + $gameVariables.value(94).toString());',
      '}else{', ' $gameVariables.setValue(94, "pose/" + $gameVariables.value(1).toString() + "/eyes_" + $gameVariables.value(94).toString() + "_r");', '}'),
    show(1, '$gameVariables.value(94)'), ...msg('…'), c(0)], [], ctx);
  assert.deepStrictEqual(pics(eyes(1)), ['pose/7/eyes_3'], 'переключатель выключен');
  assert.deepStrictEqual(pics(eyes(0)), ['pose/7/eyes_3_r'], 'включён — вторая ветка');
  assert.deepStrictEqual(pics(eyes()), ['pose/7/eyes_3'], 'неизвестен — первая');
  // Вложенное «if» в теле цикла и «if» с действием без скобок идут как прежде
  assert.deepStrictEqual(pics(runList([c(121, [4, 4, 1]), js('if ($gameSwitches.value(4)) $gameVariables.setValue(3, "pic_x");'), show(1, '$gameVariables.value(3)'), ...msg('…'), c(0)], [], ctx)), ['pic_x']);
  // Известное ложное значение не-булева типа (0, пустая строка) — тоже ложь: идём во вторую ветку
  const falsy = (init) => runList([c(122, [5, 5, 0, 0, init]), ...jsl('if ($gameVariables.value(5)) {', '$gameVariables.setValue(3, "pic_a");', '} else {', '$gameVariables.setValue(3, "pic_b");', '}'), show(1, '$gameVariables.value(3)'), ...msg('…'), c(0)], [], ctx);
  assert.deepStrictEqual(pics(falsy(0)), ['pic_b'], 'переменная равна 0 — else');
  assert.deepStrictEqual(pics(falsy(2)), ['pic_a'], 'не ноль — первая ветка');
  // Блочный комментарий: апостроф и скобки в нём не открывают строку и блок; «else if» без скобок не ломает разбор
  const cmt = (sw) => runList([c(121, [4, 4, sw]), ...jsl("/* it's { a trap */ if ($gameSwitches.value(4)) { // {", '$gameVariables.setValue(3, "pic_a"); /* } else { */', '} else {', '$gameVariables.setValue(3, "pic_b");', '}'), show(1, '$gameVariables.value(3)'), ...msg('…'), c(0)], [], ctx);
  assert.deepStrictEqual(pics(cmt(0)), ['pic_a'], 'комментарии со скобками не сдвигают блок: истинно — первая ветка');
  assert.deepStrictEqual(pics(cmt(1)), ['pic_b'], 'ложно — вторая');
  assert.deepStrictEqual(pics(runList([c(121, [4, 4, 0]), ...jsl('if ($gameSwitches.value(4)) {', '$gameVariables.setValue(3, "pic_a");', '} else if ($gameVariables.value(9) == 2) $gameVariables.setValue(3, "pic_b");'), show(1, '$gameVariables.value(3)'), ...msg('…'), c(0)], [], ctx)), ['pic_a'], 'else if без скобок — не ломает, истинная первая ветка идёт');
  // Общие события зовут друг друга по кругу (4 зовёт 6, 6 зовёт 4): не зацикливается; повторный вызов даёт то же самое. Вложенный
  // подсчёт не отравляет кэш: 6 посчитали внутри 4 (там 4 уже в обходе), а потом зовут 6 сами — запись переменной 2 из 4 должна быть
  const loop = [null, { list: [c(117, [2]), c(0)] }, { list: [c(117, [3]), c(0)] }, { list: [c(117, [4]), c(122, [2, 2, 0, 0, 8]), c(117, [6]), c(0)] },
    { list: [c(117, [6]), c(122, [2, 2, 0, 0, 0]), c(0)] }, null, { list: [c(117, [4]), c(0)] }];
  assert.deepStrictEqual(pics(runList(scene, loop, ctx)), ['pose/7/body_1'], 'цикл событий: запись переменной 2 забыта и после второго вызова');
  assert.deepStrictEqual(pics(runList(scene, loop, ctx)), ['pose/7/body_1'], 'повторный прогон — тот же набор записей');
  // Ветка без скобок идёт, только если условия до неё ложны
  assert.deepStrictEqual(pics(runList([c(121, [4, 4, 1]), c(122, [9, 9, 0, 0, 2]), ...jsl('if ($gameSwitches.value(4)) {', '$gameVariables.setValue(3, "pic_a");', '} else if ($gameVariables.value(9) == 2) $gameVariables.setValue(3, "pic_b");'), show(1, '$gameVariables.value(3)'), ...msg('…'), c(0)], [], ctx)), ['pic_b'], 'else if без скобок: условие ложно, else-if истинно');
});

// Аргументы ffmpeg: шумная картинка 400×300 (~415 КБ) — крупнее порога лёгкой копии в 256 КБ и всегда одна и та же. Цвета и концы
// градиента задаём сами: без них gradients берёт случайные цвета и прозрачность при каждом запуске (seed их не держит), и PNG 320×240
// выходил 255–301 КБ — около 1 % меньше порога, view() отвечал null раньше проверок. seed — шум: разные кадры анимации
const noisyPng = (file, seed = 0) => ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=400x300:c0=0x2050a0:c1=0xd09040:x0=0:y0=0:x1=399:y1=299:nb_colors=2:d=1',
  '-vf', `noise=alls=25:allf=t:all_seed=${seed}`, '-frames:v', '1', file];

test('галерея: лёгкая копия для просмотра — анимация держит повтор и задержку последнего кадра, мало места — оригинал, forget стирает view/', async (t) => {
  const { GalleryService, apngInfo } = require('../src/services/gallery.js');
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-view-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const pics = path.join(root, 'G', 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  // Три шумных кадра покрупнее порога в 256 КБ; задержки разные, последняя — своя
  const work = path.join(root, 'work');
  await fsp.mkdir(work);
  for (let i = 1; i <= 3; i++) spawnSync('ffmpeg', noisyPng(path.join(work, `f${i}.png`), i));
  await fsp.writeFile(path.join(work, 'l.txt'), 'file f1.png\nduration 0.1\nfile f2.png\nduration 0.1\nfile f3.png\nduration 0.5\nfile f3.png\n');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', path.join(work, 'l.txt'), '-plays', '3', '-f', 'apng', path.join(pics, 'anim.png')]);
  await fsp.copyFile(path.join(work, 'f1.png'), path.join(pics, 'still.png'));
  await fsp.writeFile(path.join(pics, 'tiny.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  // Копию здесь ждём до конца (по умолчанию человек её не ждёт вовсе): так первый же ответ — копия. Как бывает без ожидания — ниже
  svc.viewWaitMs = 60 * 1000;
  // Запас диска (5 ГБ) не в счёт: временная папка CI бывает в памяти, и свободного места в ней бывает меньше — копий не было бы вовсе. «Мало места» — ниже
  svc.viewMinFree = 0;
  await svc.runBuild('G', { done: 0, total: 0 });

  const orig = await fsp.readFile(path.join(pics, 'anim.png'));
  const info = apngInfo(orig);
  assert.deepStrictEqual(info && info.plays, 3, 'число проигрываний прочитано из acTL');
  const copy = await svc.view('G', 'img/pictures/anim.png');
  assert.ok(copy && copy.startsWith(path.join(root, '_media', 'G', 'view')), 'копия лежит в _media/<игра>/view/');
  const webp = await fsp.readFile(copy);
  assert.ok(webp.length <= orig.length * 0.8, 'копия не больше 80 % оригинала');
  const chunks = [];
  for (let at = 12; at + 8 <= webp.length;) {
    const len = webp.readUInt32LE(at + 4);
    chunks.push([webp.toString('latin1', at, at + 4), webp.subarray(at + 8, at + 8 + len)]);
    at += 8 + len + (len & 1);
  }
  assert.strictEqual(chunks.find(([n]) => n === 'ANIM')[1].readUInt16LE(4), 3, 'повтор из оригинала, а не один раз');
  const frames = chunks.filter(([n]) => n === 'ANMF');
  assert.ok(frames.length >= 3, 'кадры на месте');
  assert.strictEqual(frames[frames.length - 1][1].readUIntLE(12, 3), info.delay, 'задержка последнего кадра — из fcTL');
  assert.strictEqual(await svc.view('G', 'img/pictures/anim.png'), copy, 'второй раз — та же копия, без ffmpeg');

  // Неподвижная картинка — один кадр без ANMF; крошечная — оригинал; GIF, JPEG и склейки не трогаем
  const still = await svc.view('G', 'img/pictures/still.png');
  assert.ok(still && (await fsp.readFile(still)).subarray(8, 12).toString() === 'WEBP');
  assert.strictEqual(await svc.view('G', 'img/pictures/tiny.png'), null);
  assert.strictEqual(await svc.view('G', 'img/pictures/none.png'), null);
  assert.strictEqual(await svc.view('G', '@cg/0123456789abcdef0123'), null);

  // Крупный оригинал: сейчас отдаём его, копия делается фоном и к следующему разу готова
  await fsp.rm(path.join(root, '_media', 'G', 'view'), { recursive: true, force: true });
  svc.viewWaitMax = 0;
  assert.strictEqual(await svc.view('G', 'img/pictures/still.png'), '', 'человек копию не ждёт: оригинал сейчас, копия делается');
  for (let i = 0; i < 100 && svc.viewJobs.size; i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(await svc.view('G', 'img/pictures/still.png'), 'фон сделал копию');
  svc.viewWaitMax = 3 * 1024 * 1024;

  // Копия не успела за время ожидания (тихий режим, очередь за соседними картинками): оригинал сейчас, копия — следующему разу.
  // Обход вперёд (ahead) ждёт до конца
  await fsp.rm(path.join(root, '_media', 'G', 'view'), { recursive: true, force: true });
  svc.viewWaitMs = 0;
  assert.strictEqual(await svc.view('G', 'img/pictures/still.png'), '', 'человек получил оригинал, не дожидаясь');
  assert.strictEqual(svc.viewJobs.size, 1, 'копия делается');
  for (let i = 0; i < 100 && svc.viewJobs.size; i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(await svc.view('G', 'img/pictures/still.png'), 'в следующий раз — копия');
  await fsp.rm(path.join(root, '_media', 'G', 'view'), { recursive: true, force: true });
  assert.ok(await svc.view('G', 'img/pictures/still.png', true), 'обход вперёд дождался копии');
  svc.viewWaitMs = 60 * 1000;

  // Мало места: копию не пишем, отдаём оригинал; освободилось — получится
  await fsp.rm(path.join(root, '_media', 'G', 'view'), { recursive: true, force: true });
  svc.viewMinFree = Infinity;
  assert.strictEqual(await svc.view('G', 'img/pictures/still.png'), null);
  assert.deepStrictEqual((await fsp.readdir(path.join(root, '_media', 'G', 'view')).catch(() => [])), [], 'ни копии, ни пустого маркера');
  svc.viewMinFree = 0;
  assert.ok(await svc.view('G', 'img/pictures/still.png'));

  await svc.forget('G');
  assert.strictEqual(fs.existsSync(path.join(root, '_media', 'G', 'view')), false, 'forget стирает копии');
});

test('галерея: лёгкая копия — временный сбой ffmpeg маркером не отмечается, замена файла того же размера даёт новую копию, потолок view/, обход вперёд только для больших', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-view2-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const pics = path.join(root, 'G', 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  for (const n of ['a', 'b']) spawnSync('ffmpeg', noisyPng(path.join(pics, `${n}.png`)));
  // Меньше порога view() вернул бы null сразу, и шаг «ffmpeg не запустился» прошёл бы впустую
  assert.ok(fs.statSync(path.join(pics, 'a.png')).size > 256 * 1024, 'картинка крупнее порога копии');
  await fsp.writeFile(path.join(pics, 'tiny.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.viewWaitMs = 60 * 1000;
  // Запас диска (5 ГБ) не в счёт, как в тесте выше: иначе копия не выходит и после сбоя
  svc.viewMinFree = 0;
  await svc.runBuild('G', { done: 0, total: 0 });
  const viewDir = path.join(root, '_media', 'G', 'view');

  // ffmpeg не запустился (как таймаут или kill под нагрузкой): ни копии, ни пустого маркера; позже — получится
  const oldPath = process.env.PATH;
  process.env.PATH = path.join(root, 'nothing');
  // Обход вперёд (viewAhead) в этом шаге не нужен: его фоновая копия соседа берёт то же единственное фоновое место и пишет
  // в view/ свои временные файлы, пока тест читает папку, — проверка «маркера нет» тогда зависит от того, кто успел раньше
  svc.viewAhead = () => {};
  try { assert.strictEqual(await svc.view('G', 'img/pictures/a.png'), null); } finally { process.env.PATH = oldPath; delete svc.viewAhead; }
  for (let i = 0; i < 100 && svc.viewJobs.size; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepStrictEqual(await fsp.readdir(viewDir).catch(() => []), [], 'маркера нет');
  svc.viewFail.clear();
  const first = await svc.view('G', 'img/pictures/a.png');
  assert.ok(first, 'после сбоя копия получилась');

  // Файл заменили на такой же по размеру, но другой по времени: копия не старая
  const file = path.join(pics, 'a.png');
  const when = new Date(Date.now() + 60000);
  await fsp.utimes(file, when, when);
  const second = await svc.view('G', 'img/pictures/a.png');
  assert.ok(second && second !== first, 'ключ копии зависит от mtime');

  // Маленький файл обход вперёд не запускает; большой — один раз
  await svc.view('G', 'img/pictures/tiny.png');
  assert.ok(![...svc.aheaded].some((k) => k.includes('tiny.png')));
  assert.ok([...svc.aheaded].some((k) => k.endsWith('a.png')));
  const n = svc.aheaded.size;
  await svc.view('G', 'img/pictures/a.png');
  assert.strictEqual(svc.aheaded.size, n, 'повторный запрос обход не множит');

  // Потолок view/ на игру: сверх него оригинал
  for (let i = 0; i < 100 && svc.viewJobs.size; i++) await new Promise((r) => setTimeout(r, 50));
  svc.viewDirMax = 1;
  await fsp.utimes(path.join(pics, 'b.png'), when, when);
  assert.strictEqual(await svc.view('G', 'img/pictures/b.png'), null);
});

test('галерея: размер экрана — у последнего из включённых плагинов, выключенный не считается', async () => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'screen-'));
  fs.mkdirSync(path.join(root, 'js'));
  const plugin = (name, status, w, h) => `{"name":"${name}","status":${status},"description":"","parameters":{"Screen Width":"${w}","Screen Height":"${h}"}}`;
  const screen = async (...list) => {
    fs.writeFileSync(path.join(root, 'js', 'plugins.js'), `var $plugins = [${list.join(',')}];`);
    return new GalleryService().screenFor(root, new Map());
  };
  try {
    // Плагины грузятся по порядку, каждый перезаписывает размер: побеждает последний
    assert.deepStrictEqual(await screen(plugin('YEP_CoreEngine', true, 816, 624), plugin('Community_Basic', true, 1280, 720)), { w: 1280, h: 720 });
    assert.deepStrictEqual(await screen(plugin('Community_Basic', true, 1280, 720), plugin('YEP_CoreEngine', true, 816, 624)), { w: 816, h: 624 });
    // Выключенный плагин размер не меняет, где бы он ни стоял
    assert.deepStrictEqual(await screen(plugin('YEP_CoreEngine', true, 1280, 720), plugin('Other', false, 816, 624)), { w: 1280, h: 720 });
    assert.deepStrictEqual(await screen(plugin('Other', false, 1280, 720), plugin('YEP_CoreEngine', true, 960, 540)), { w: 960, h: 540 });
    // Три и больше плагинов: последний включённый, выключенные в конце и в середине не мешают
    assert.deepStrictEqual(await screen(plugin('A', true, 816, 624), plugin('B', true, 1280, 720), plugin('C', true, 960, 540)), { w: 960, h: 540 });
    assert.deepStrictEqual(await screen(plugin('A', true, 816, 624), plugin('B', true, 1280, 720), plugin('C', false, 960, 540)), { w: 1280, h: 720 });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('галерея: стандартные ресурсы движка и папки плагинов — «Системные»; сцена из событий: кадр склеивается ffmpeg', async (t) => {
  const { GalleryService, classify, isRtp } = require('../src/services/gallery.js');
  const screen = { w: 816, h: 624 };
  assert.strictEqual(isRtp('img/titles1/Castle.png', 1049553), true);
  assert.strictEqual(isRtp('img/titles1/Castle.rpgmvp', 1049553 + 16), true);
  assert.strictEqual(isRtp('img/titles1/Castle.png', 1000), false, 'тот же имя, но свой файл');
  assert.strictEqual(isRtp('img/pictures/Castle.png', 1049553), false);
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000 }, screen, 'img/Map__ui/fog.png'), 'engine');
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000 }, screen, 'img/CG_Layer/a.png'), 'cg', 'папка CG со словом layer — не интерфейс');
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000 }, screen, 'img/Menu_bg/a.png') === 'engine', false);
  // «actionSeq» — не интерфейс: Drill_up держит там покадровые анимации сцен (Ashen Crown — 285 серий H-кадров)
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000 }, screen, 'img/Special__actionSeq/1.png'), 'cg');
  // Фон по имени — только плотный: прозрачная «battle_…» (героиня в рост) и дымка «Effect_…» — слои; без замера — как раньше
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000 }, screen, 'img/pictures/battle_hero.png'), 'backdrop');
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000, opaque: 0.2, cols: 0.5 }, screen, 'img/pictures/battle_hero.png'), 'layer');
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000, opaque: 0.02, cols: 0.9 }, screen, 'img/pictures/ev/1/Effect_haze.png'), 'layer');
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000, opaque: 1, cols: 1 }, screen, 'img/pictures/Back_street.png'), 'backdrop');
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000 }, screen, 'img/pictures/cg1.png'), 'cg');
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000 }, screen, 'img/CG/scene1.png'), 'cg');
  // Почти пустой холст во весь экран (персонаж в рост) — слой; CG без фона (непрозрачно 75 %) — CG
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000, opaque: 0.15, cols: 0.28 }, screen, 'img/pictures/Heroine_Base.png'), 'layer');
  // Поза во всю ширину без фона (нижний слой сцены Seven Keys) — CG
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000, opaque: 0.2, cols: 0.55 }, screen, 'img/pictures/ev/1/Pose.png'), 'cg');
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000, opaque: 0.75, cols: 1 }, screen, 'img/pictures/ada_c006.png'), 'cg');
  // Основа склейки — верхняя CG, закрывающая весь экран (под ней ничего не видно); плотная по байтам, но прозрачная деталь
  // сверху (тоже «CG») — слой, а не основа; сдвинутая или полупрозрачная CG экран не закрывает
  const { composeFrames } = require('../src/services/galleryScenes.js');
  // ghost — показана с прозрачностью 0 (игра потом проявит её плавно): в склейку не идёт
  const p = (name) => ({ name, x: name === 'moved' ? 40 : 0, y: 0, o: 0, zx: 100, zy: 100, op: name === 'ghost' ? 0 : 255 });
  const kinds = { ev: { kind: 'cg' }, ev2: { kind: 'cg' }, moved: { kind: 'cg' }, ghost: { kind: 'cg' }, skin: { kind: 'cg', partial: true }, diff: { kind: 'cg', partial: true }, mouth: { kind: 'layer' }, alice: { kind: 'portrait' } };
  const names = (frames) => composeFrames(frames.map((pics) => ({ pics: pics.map(p) })), (n) => kinds[n] || null)
    .map((x) => (x.layers ? x.layers.map((l) => l.name) : x.name));
  assert.deepStrictEqual(names([['alice', 'ev', 'diff', 'mouth'], ['skin', 'ev', 'mouth'], ['skin', 'mouth'], ['ev'], ['ev', 'ev2', 'mouth'], ['ev', 'moved'], ['ev2', 'ghost']]),
    [['ev', 'diff', 'mouth'], ['ev', 'mouth'], ['skin', 'mouth'], 'ev', ['ev2', 'mouth'], ['ev', 'moved'], 'ev2']);
  // Кадры подряд — покадровая анимация; варианты позы и неровные номера — нет
  const { isFrameSequence } = require('../src/services/gallery.js');
  const seq = (n, base = 'img/pictures/fire_') => Array.from({ length: n }, (_, i) => `${base}${String(i).padStart(4, '0')}.png_`);
  assert.deepStrictEqual([isFrameSequence(seq(8), () => '1x1'), isFrameSequence(seq(3), () => '1x1'),
    isFrameSequence(['img/a_1.png', 'img/a_2.png', 'img/a_9.png', 'img/a_20.png'], () => '1x1'),
    isFrameSequence(seq(7), (f) => (f.includes('0001') ? '2x2' : '1x1'))], [true, false, false, false]);
  // Страницы одной сцены «CG31_1…CG31_5» и короткая серия — не анимация; двенадцать и больше без нулей — она
  const pages = (n) => Array.from({ length: n }, (_, i) => `img/pictures/CG31_${i + 1}.png`);
  assert.deepStrictEqual([isFrameSequence(pages(5), () => '1x1'), isFrameSequence(pages(8), () => '1x1'), isFrameSequence(pages(12), () => '1x1'), isFrameSequence(seq(5), () => '1x1')], [false, false, true, false]);

  // Кадр: два слоя на чёрном экране — ffmpeg есть не везде, без него пропускаем
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-scene-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const pics = path.join(root, 'G', 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  await fsp.mkdir(path.join(root, 'G', 'data'), { recursive: true });
  // Шум: плотная картинка — основа сцены (раздел CG), а не прозрачный слой
  const png = (file, color, size) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${size}`, '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', file]);
  png(path.join(pics, 'base.png'), 'red', '816x624');
  // Слой — во весь экран и почти пустой (прозрачный): сцена собрана из двух картинок
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue@0.0:s=816x624,format=rgba', '-frames:v', '1', path.join(pics, 'layer.png')]);
  // Доля непрозрачного: левая половина закрашена — половина
  const half = path.join(root, 'half.png');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=408x624', '-vf', 'format=rgba,pad=816:624:0:0:color=black@0', '-frames:v', '1', half]);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const list = [c(231, [1, 'base', 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, ['one']),
    c(231, [2, 'layer', 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, ['two']), c(0)];
  await fsp.writeFile(path.join(root, 'G', 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Сцена', list }]));
  await fsp.writeFile(path.join(root, 'G', 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  // Размеры для разделов берём из заголовка: base — на весь экран и плотная (красный PNG сжимается сильно — слой), поэтому
  // подставим разделы вручную через оглавление
  const halfShare = await svc.opaqueShare(half, path.join(root, 'G'));
  assert.ok(Math.abs(halfShare.share - 0.5) < 0.05 && Math.abs(halfShare.cols - 0.5) < 0.05, JSON.stringify(halfShare));
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  // Кадр из слоёв — склейкой «@cg/…» в альбоме события (CG); первый кадр — одна основа, она и так файл
  const scene = index.albums.find((a) => a.key.startsWith('events/'));
  assert.ok(scene, 'альбом события найден');
  assert.strictEqual(scene.kind, 'cg');
  const cg = scene.files.filter((f) => f.startsWith('@cg/'));
  assert.strictEqual(cg.length, 1);
  assert.match(cg[0], /^@cg\/[0-9a-f]{20}$/);
  assert.strictEqual(index.albums.find((a) => a.key === 'img/pictures/layer').kind, 'layer', 'деталь склейки — в «Слои»');
  {
    const f1 = await svc.image('G', cg[0]);
    assert.strictEqual(f1.type, 'image/webp');
    // Тот же кадр второй раз берётся из кэша, без ffmpeg
    const again = await svc.image('G', cg[0]);
    assert.ok(again.data.equals(f1.data));
  }
  // Адрес склейки — по составу: пересборка даёт тот же (избранное не теряется)
  svc.sceneMemo = new Map();
  assert.deepStrictEqual((await svc.runBuild('G', { done: 0, total: 0 })).albums.find((a) => a.key.startsWith('events/')).files, scene.files);
  // Чужие кадры закрыты
  assert.strictEqual(await svc.image('G', '@cg/0123456789abcdef0123'), null);
  assert.strictEqual(await svc.image('G', '@cg/../../etc'), null);
  // Числа из данных игры: не число, огромный масштаб, минус, слой без файла — кадр всё равно собирается; два запроса сразу — одна склейка
  const frames = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8'));
  frames[cg[0].slice(4)] = [{ name: 'base', rel: 'img/pictures/base.png', x: 'abc', y: null, o: 0, zx: 'big', zy: -50, op: 'x' },
    { name: 'layer', rel: 'img/pictures/layer.png', x: 1e9, y: 0, o: 1, zx: 100000, zy: 1, op: 999 }, { name: 'gone', rel: '' }];
  await fsp.writeFile(svc.scenesPath('G'), JSON.stringify(frames));
  await fsp.rm(path.join(root, '_media', 'G', 'scenes'), { recursive: true, force: true });
  svc.sceneMemo = new Map();
  const [a1, a2] = await Promise.all([svc.image('G', cg[0]), svc.image('G', cg[0])]);
  assert.ok(a1.data.length > 20 && a1.data.equals(a2.data));
  assert.deepStrictEqual((await fsp.readdir(path.join(root, '_media', 'G', 'scenes'))).filter((f) => !f.endsWith('.webp')), [], 'без временных файлов');
  // Пересборка забывает кадры
  await svc.forget('G');
  assert.strictEqual(svc.sceneMemo.has('G'), false);
  await assert.rejects(fsp.access(svc.scenesPath('G')));
});

test('галерея: картинки с номерами вместо имён — альбомами событий; размер экрана по картинкам; названия без «测试» и номеров', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { sceneTitle, cleanLine } = require('../src/services/galleryScenes.js');
  // Названия: имя события, если человеческое; иначе реплика без окна имени; тестовая карта — не название
  assert.strictEqual(sceneTitle({ name: '测试2', where: '测试', list: [{ code: 401, parameters: ['\\n<健二>你好'] }] }, 0), '你好');
  assert.strictEqual(sceneTitle({ name: 'EV012', where: 'Mom room', list: [] }, 0), 'Mom room');
  assert.strictEqual(sceneTitle({ name: '1212', where: 'test map', list: [] }, 4), '#5');
  assert.strictEqual(cleanLine('「\\C[2]はい」'), 'はい');

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-events-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  // PNG-заголовок нужного размера и «плотный» файл (CG)
  // Каждый файл — со своим «содержимым»: одинаковые по байтам галерея показывает один раз
  let uniq = 0;
  const png = (w, h, size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, size - 4); return b; };
  // Игра пишет экран 816×624, а все CG — 1020×778 и показываются в 100 %: экран — 1020×778
  for (let i = 1; i <= 12; i++) await fsp.writeFile(path.join(game, 'img', 'pictures', `${String(i).padStart(2, '0')}.png`), png(1020, 778, 200000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name, line = '…') => [c(231, [1, name, 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, [line])];
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Вечер в номере', list: [...show('03', 'Ура♪'), ...show('01', '♪♪'), ...show('02'), c(0)] },
    { id: 2, name: 'EV002', list: [c(101), c(401, ['\\n<Мама>Ты вернулся?']), ...show('04'), ...show('05'), c(0)] },
    { id: 3, name: 'ステータス表示', list: [...show('09'), ...show('10'), c(0)] },
  ]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: '测试' }]));
  // Копия той же сцены на тестовой карте — картинки не забирает
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify({ events: [null, { id: 1, name: 'EV001', pages: [{ trigger: 0, conditions: {}, list: [...show('01'), ...show('02'), ...show('06'), c(0)] }] }] }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual(index.screen, { w: 1020, h: 778 });
  const ev = index.albums.filter((a) => a.key.startsWith('events/'));
  assert.deepStrictEqual(ev.map((a) => [a.key.split('/').pop(), a.files.map((f) => path.basename(f, '.png')), a.kind]), [
    ['Вечер в номере', ['03', '01', '02'], 'cg'],     // в порядке показа в игре
    ['Ты вернулся?', ['04', '05'], 'cg'],
    // 08, 11, 12 не показывает ни одно событие (вырезанные варианты) — рядом с соседними номерами
    ['ステータス表示', ['08', '09', '10', '11', '12'], 'cg'],
  ]);
  // Что не сложилось — по-прежнему по одной; картинки не дублируются
  const all = index.albums.flatMap((a) => a.files);
  assert.strictEqual(new Set(all).size, all.length);
  assert.strictEqual(all.length, 12);
  // Целые картинки по одной на кадр — не «сцена» (она и так альбомом в CG)
  assert.deepStrictEqual(index.albums.filter((a) => a.key.startsWith('scenes/')), []);

  // Общий фон, который показывают многие события, остаётся своим альбомом, а не уходит в первое событие
  const many = [null, ...[1, 2, 3, 4].map((id) => ({ id, name: `Сцена ${id}`, list: [...show('07', id === 1 ? '★'.repeat(10) : '…'), ...show(String(7 + id).padStart(2, '0')), c(0)] }))];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify(many));
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), '{"events": {"not": "an array"}}');
  // Выключенный плагин с размером экрана не действует; масштаб 30 % — экран не подменяем картинками
  await fsp.mkdir(path.join(game, 'js'), { recursive: true });
  await fsp.writeFile(path.join(game, 'js', 'plugins.js'), 'var $plugins = [{"name":"Old","status":false,"description":"","parameters":{"screenWidth":"1920","screenHeight":"1080"}}];');
  const again = await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual(again.screen, { w: 1020, h: 778 });
  // Общий фон 07 — не в первое событие: он среди картинок «Без сцены» (их три и больше — одним альбомом в конце)
  assert.ok(!again.albums.some((a) => a.key.startsWith('events/') && a.files.some((f) => f.endsWith('/07.png'))));
  const loose = again.albums.find((a) => a.loose);
  assert.ok(loose && loose.files.includes('img/pictures/07.png') && again.albums[again.albums.length - 1] === loose, 'фон 07 — в «Без сцены», в конце');
  const zoomed = [null, { id: 1, name: 'Мелко', list: [c(231, [1, '01', 0, 0, 0, 0, 30, 30, 255, 0]), c(101), c(0)] }];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify(zoomed));
  assert.deepStrictEqual((await svc.runBuild('G', { done: 0, total: 0 })).screen, { w: 816, h: 624 });
  // Битый JSON событий — оглавление всё равно собирается (первое: прежнее, будь оно, осталось бы на месте, galleryHealth.js)
  await fsp.rm(svc.indexPath('G'));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), '{oops');
  assert.strictEqual((await svc.runBuild('G', { done: 0, total: 0 })).albums.length > 0, true);
});

test('галерея заранее: новая игра собирается следующей, готовая пропускается, только с PICTURE_PASS=1, сбой не останавливает очередь', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const svc = new GalleryService();
  const built = [];
  const warm = [];
  const ready = new Set(['Готовая']);
  svc.cached = async (id) => (ready.has(id) ? { albums: [] } : null);
  svc.contentRoot = async (id) => (id === 'Без папки' ? null : '/x');
  svc.build = (id) => ({ promise: (async () => { built.push(id); if (id === 'Сбой') throw new Error('нет'); ready.add(id); })() });
  svc.prewarm = (id) => warm.push(id);
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  delete process.env.PICTURE_PASS;
  svc.prepare(['A']);
  assert.deepStrictEqual(built, [], 'без PICTURE_PASS=1 — как раньше, по открытию');
  process.env.PICTURE_PASS = '1';
  t.mock.method(console, 'warn', () => {});
  svc.prepare(['Готовая', 'A', 'Без папки', 'Сбой', 'B']);
  svc.prepare(['Новая'], { first: true });
  while (svc.preparing) await new Promise((r) => setTimeout(r, 2));
  assert.deepStrictEqual(built.slice().sort(), ['A', 'B', 'Новая', 'Сбой'].sort(), 'готовая не собирается заново, после сбоя очередь идёт дальше');
  assert.ok(built.indexOf('Новая') < built.indexOf('B'), built.join());
  assert.ok(!warm.includes('Готовая') && warm.includes('Новая') && !warm.includes('Сбой'), warm.join());
  // Сборка, начатая раньше, — сперва дождаться её
  const order = [];
  let done;
  svc.building.set('Идёт', { promise: new Promise((r) => { done = () => { order.push('старая'); svc.building.delete('Идёт'); r(); }; }) });
  svc.build = (id) => ({ promise: (async () => { order.push(`новая ${id}`); ready.add(id); })() });
  svc.prepare(['Идёт']);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepStrictEqual(order, []);
  done();
  while (svc.preparing) await new Promise((r) => setTimeout(r, 2));
  assert.deepStrictEqual(order, ['старая', 'новая Идёт']);
});

test('галерея заранее: папку ещё копируют — ждём, пока перестанет меняться; индекс сборки, начатой до обновления игры, не пишется', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-quiet-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  process.env.PICTURE_PASS = '1';
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.quietMs = 5;
  const asked = [];
  svc.prepare = (ids) => asked.push(...ids);
  const game = path.join(root, 'G');
  const run = svc.prepareWhenQuiet('G');
  await new Promise((r) => setTimeout(r, 15));
  assert.deepStrictEqual(asked, [], 'папки ещё нет');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'a.png'), 'x');
  await run;
  assert.deepStrictEqual(asked, ['G']);
  assert.match(await svc.folderPrint('G'), /^1:1$/);
  // forget во время сборки: старое оглавление на диск не ложится
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  const job = svc.build('G');
  await svc.forget('G');
  await job.promise;
  assert.ok(!require('fs').existsSync(svc.indexPath('G')));
});

test('галерея: бюсты из параметров плагина стоячих картинок — портреты, если события сами их не показывают; плагин галереи — не он', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-bust-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures/拓郎', 'img/pictures/cg', 'data', 'js']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  // b[25] — тип цвета PNG: 6 — с прозрачностью, 2 — без
  const png = (size, alpha) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(816, 16); b.writeUInt32BE(624, 20); b[24] = 8; b[25] = alpha ? 6 : 2; b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, size - 4); return b; };
  // Glass Gates: бюсты 拓郎 на холсте во весь экран — плотный («CG») и почти пустой («слой»); «焦り» событие
  // показывает само, «cg/gal» — миниатюра плагина галереи
  const files = { '拓郎/早川拓郎 通常': png(200000, false), '拓郎/早川拓郎 笑顔': png(20000, true), '拓郎/早川拓郎 焦り': png(200000, false), 'cg/gal': png(200000, false), 'cg/scene': png(200000, false) };
  for (const [n, b] of Object.entries(files)) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), b);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name) => [c(231, [1, name, 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, ['…'])];
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Ночь', list: [...show('cg/scene'), ...show('拓郎/早川拓郎 焦り'), c(0)] }]));
  const sp = (o) => JSON.stringify(o);
  const plugins = (on) => [
    { name: 'LL_StandingPicture', status: on, description: '', parameters: { sPictures: sp([sp({ id: 'r1', imageName: '拓郎/早川拓郎 通常' }), sp({ id: 'r2', imageName: '拓郎/早川拓郎 笑顔' }), sp({ id: 'r3', imageName: '拓郎/早川拓郎 焦り' })]) } },
    { name: 'GalleryManager', status: true, description: '', parameters: { galleryItems: sp([sp({ id: '1', thumbnail: 'cg/gal' })]) } },
  ];
  const kinds = async (on) => {
    await fsp.writeFile(path.join(game, 'js', 'plugins.js'), `var $plugins =\n${JSON.stringify(plugins(on))};\n`);
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.vision = { available: false };
    const index = await svc.runBuild('G', { done: 0, total: 0 });
    return Object.fromEntries(index.albums.map((a) => [a.key.split('/').pop(), a.kind]));
  };
  assert.deepStrictEqual(await kinds(true), { gal: 'cg', 'Ночь': 'cg', '早川拓郎 笑顔': 'portrait', '早川拓郎 通常': 'portrait' });
  // Плагин выключен — вид по замеру, как раньше
  assert.deepStrictEqual(await kinds(false), { gal: 'cg', 'Ночь': 'cg', '早川拓郎 笑顔': 'layer', '早川拓郎 通常': 'cg' });
});

test('галерея: бюст из параметров плагина — портрет, только если по замеру это фигура; заплатка лица на пустом холсте остаётся слоем', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-patch-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures/st', 'data', 'js']) await fsp.mkdir(path.join(game, d), { recursive: true });
  // Прозрачный холст 816×624: фигура в рост посередине и заплатка (глаза: полоска в тридцать точек) — плагин перечисляет обе
  const patch = (file, w, h, x, y) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black@0.0:s=816x624,format=rgba', '-f', 'lavfi', '-i', `color=c=0xd08060:s=${w}x${h}`,
    '-filter_complex', `[1]format=rgba[f];[0][f]overlay=${x}:${y}`, '-frames:v', '1', path.join(game, 'img', 'pictures', file)]);
  patch('st/body.png', 220, 560, 300, 64); patch('st/eyes.png', 60, 30, 380, 120);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Пусто', list: [{ code: 0, parameters: [], indent: 0 }] }]));
  const sp = (o) => JSON.stringify(o);
  await fsp.writeFile(path.join(game, 'js', 'plugins.js'), `var $plugins =\n${JSON.stringify([{ name: 'LL_StandingPicture', status: true, description: '', parameters: { sPictures: sp([sp({ id: 'a', imageName: 'st/body' }), sp({ id: 'b', imageName: 'st/eyes' })]) } }])};\n`);
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: false };
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual(Object.fromEntries(index.albums.map((a) => [a.key.split('/').pop(), a.kind])), { body: 'portrait', eyes: 'layer' });
});

test('галерея: комната из карты под прозрачной фигурой — пол рядом со слоями, склейка с тайлами по краям и фигурой посередине', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-floor-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures/scene', 'img/tilesets', 'data', 'js']) await fsp.mkdir(path.join(game, d), { recursive: true });
  const ff = (args) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  // Лист B — сплошной зелёный: любой тайл карты зелёный. Фигуры — тело и голова поуже на прозрачном холсте во весь экран, стоят
  // на нижнем крае (как H-фигура поверх карты; сплошной прямоугольник был бы врезкой в рамке — под ней пола нет). С шумом: по
  // байтам это настоящая CG с прозрачными местами (слой без CG сценой не становится)
  ff(['-f', 'lavfi', '-i', 'color=c=0x20c040:s=768x768', '-frames:v', '1', path.join(game, 'img', 'tilesets', 'Floor.png')]);
  const fig = (file, color) => ff(['-f', 'lavfi', '-i', 'color=c=black@0.0:s=816x624,format=rgba', '-f', 'lavfi', '-i', `color=c=${color}:s=380x252`, '-f', 'lavfi', '-i', `color=c=${color}:s=114x168`,
    '-filter_complex', '[1]format=rgb24,noise=alls=60:allf=t,format=rgba[b];[2]format=rgb24,noise=alls=60:allf=t,format=rgba[h];[0][b]overlay=218:372[t];[t][h]overlay=351:204', '-frames:v', '1', path.join(game, 'img', 'pictures', file)]);
  fig('scene/fig1.png', '0xd08060'); fig('scene/fig2.png', '0xc07050'); fig('scene/fig3.png', '0xb06040');
  await fsp.writeFile(path.join(game, 'js', 'rmmz_core.js'), '// MZ');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name) => [c(231, [1, name, 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2]), c(401, ['…'])];
  const room = { width: 20, height: 15, tilesetId: 1, scrollType: 0, parallaxName: '', note: '', events: [null], data: [...new Array(300).fill(1), ...new Array(1500).fill(0)] };
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 }, tileSize: 48, startMapId: 2, startX: 1, startY: 2 }));
  await fsp.writeFile(path.join(game, 'data', 'Tilesets.json'), JSON.stringify([null, { id: 1, tilesetNames: ['', '', '', '', '', 'Floor', '', '', ''], flags: new Array(1024).fill(0) }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Room' }, { id: 2, name: 'Hall' }]));
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify(room));
  // Сцена: событие по кнопке в коридоре переносит в комнату и показывает фигуры под репликами
  await fsp.writeFile(path.join(game, 'data', 'Map002.json'), JSON.stringify({ ...room, data: new Array(1800).fill(0), events: [null,
    { id: 1, name: 'Баня', x: 1, y: 1, pages: [{ trigger: 0, conditions: {}, image: { characterName: 'npc', tileId: 0 }, list: [c(201, [0, 1, 10, 7, 2, 0]), ...show('scene/fig1'), ...show('scene/fig2'), ...show('scene/fig3'), c(0)] }] }] }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: false };
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  // Сцена — альбом по имени со своим сценарием, файлы целые (как без пола); комната — у кадров сценария: склейка фигуры и пола
  const scene = index.albums.find((a) => a.key === 'img/pictures/scene/fig');
  assert.ok(scene && scene.kind === 'cg' && scene.script && scene.files.length === 3, JSON.stringify(index.albums.map((a) => [a.key, a.kind, a.files])));
  // Пол — рядом со слоями: слой у кадра один (фигура), камера — карта 1 после упора
  const all = JSON.parse(await fsp.readFile(path.join(root, '_media', 'G', 'gallery-scenes.json'), 'utf8'));
  const floorOf = (n) => Object.keys(all['~floors'] || {}).find((x) => all[x] && all[x].length === 1 && all[x][0].rel === `img/pictures/scene/${n}.png`);
  const h = floorOf('fig1');
  assert.ok(h, JSON.stringify(Object.keys(all)));
  const f1 = `@cg/${h}`;
  const scripts = (await fsp.readdir(path.join(root, '_media', 'G'))).find((n) => n.startsWith('scripts-'));
  const steps = await Promise.all((await fsp.readdir(path.join(root, '_media', 'G', scripts))).map((n) => fsp.readFile(path.join(root, '_media', 'G', scripts, n), 'utf8')));
  assert.ok(steps.some((x) => x.includes(h)), 'кадр с полом — в сценарии сцены');
  assert.deepStrictEqual([all['~floors'][h].map.id, all['~floors'][h].map.dx, all['~floors'][h].map.dy], [1, 2, 1]);
  // Склейка: по краям — тайлы комнаты (зелёный), посередине — фигура
  const img = await svc.image('G', f1);
  const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: img.data }).stdout;
  const px = (x, y) => [...raw.subarray((y * 816 + x) * 3, (y * 816 + x) * 3 + 3)];
  const [r, g, b] = px(8, 8);
  assert.ok(g > 150 && r < 90 && b < 120, `угол — тайл комнаты: ${[r, g, b]}`);
  assert.ok(px(408, 270)[0] > 160, `середина — фигура: ${px(408, 270)}`);
  // Помощник получает тот же рецепт: пол — первым слоем склейки, слои кадра (ключ распознавания) — прежние, размер — экран
  const plan = await svc.framePlan('G', f1);
  assert.deepStrictEqual([plan.draw.length, plan.draw[0].rel.startsWith('@floor/'), plan.layers.length, plan.w, plan.h], [2, true, 1, 816, 624]);
  const src = await svc.frameSources('G', plan);
  assert.strictEqual(src.layers.length, 2);
  // Пол лежит рядом с кадрами игры, в её папку не пишется ничего
  assert.ok((await fsp.readdir(path.join(root, '_media', 'G', 'maps'))).some((f) => f.endsWith('.png')));
  assert.ok(!(await fsp.readdir(game)).includes('maps'));
  // Пол не нарисовался (ffmpeg убит по таймауту): миниатюра — на пути без пола, а не на месте настоящей; починилось — настоящая
  const mapFloorMod = require('../src/services/mapFloor.js');
  const realRender = mapFloorMod.renderFloor;
  const f2 = `@cg/${floorOf('fig2')}`;
  mapFloorMod.renderFloor = async () => { throw new Error('ffmpeg: убит по таймауту'); };
  let bad;
  try { bad = await svc.thumb('G', f2); } finally { mapFloorMod.renderFloor = realRender; }
  assert.strictEqual(bad, svc.thumbPath('G', f2, all[f2.slice(4)]), 'без пола — путь без ключа пола');
  const good = await svc.thumb('G', f2);
  assert.ok(good && good !== bad, `${good} ${bad}`);
  assert.strictEqual(good, svc.thumbPath('G', f2, all[f2.slice(4)], all['~floors'][f2.slice(4)].key));
  // Пересборка: файлы полов, на которые не ссылается ни один кадр, уходят; нужные остаются
  const mapsDir = path.join(root, '_media', 'G', 'maps');
  const keep = (await fsp.readdir(mapsDir)).sort();
  await fsp.writeFile(path.join(mapsDir, `${'a'.repeat(20)}.png`), 'x');
  await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual((await fsp.readdir(mapsDir)).sort(), keep);
});

test('галерея: папка позы — заготовка в альбоме CG «папка#pose» по порядку слоёв из кода игры; копия-двойник «_cen» уходит в parts; doodads — не картинки', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { poseFrames } = require('../src/services/galleryPose.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-pose-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/hero/pose_a', 'img/hero/pose_b', 'img/pictures', 'img/doodads', 'js/plugins', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w, h, size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, size - 4); return b; };
  // Поза A: прозрачные детали на весь экран, копия-двойник, пятно и лишние номера
  const partsA = ['body_1', 'body_2', 'eyes_a1', 'eyes_a2', 'eyes_b1', 'eyes_a1_cen', 'mouth_a1', 'mouth_a2', 'hair_x_1', 'hair_x_2', 'leftarm_1', 'zee_face_1', 'zee_face_2'];
  for (let i = 0; i < 30; i++) partsA.push(`pad_${i}`);
  for (const n of partsA) await fsp.writeFile(path.join(game, 'img', 'hero', 'pose_a', `${n}.png`), png(816, 624, 20000));
  // Поза B — того же вида, но игра её слои не объявляет, а имён «тело, лицо, …» в ней нет: заготовки нет
  for (let i = 0; i < 45; i++) await fsp.writeFile(path.join(game, 'img', 'hero', 'pose_b', `part_${['arm', 'leg', 'hair'][i % 3]}${i}.png`), png(816, 624, 20000));
  await fsp.writeFile(path.join(game, 'js', 'plugins', 'Layers.js'), [
    'const LAYER_TYPE_EYES = 5; //eyes_', 'const LAYER_TYPE_MOUTH = 4; //mouth_', 'const LAYER_TYPE_HAIR = 8; //hair_', 'const LAYER_TYPE_BODY = 20; //body_',
    'const LAYER_TYPE_LEFT_ARM = 21; //leftarm_', 'const LAYER_TYPE_SWEAT_FACE = 30; //zee_face_', "const POSE_A_FOLDERNAME = 'pose_a';",
    'Game_Actor.prototype.layers = function() { switch (this.poseName) {', 'case POSE_A: return this.getLayerLoadout_A();', '} };',
    'Game_Actor.prototype.getLayerLoadout_A = function() { let a = [];', 'a = [LAYER_TYPE_SWEAT_FACE, LAYER_TYPE_EYES, LAYER_TYPE_MOUTH, LAYER_TYPE_HAIR, LAYER_TYPE_BODY, LAYER_TYPE_LEFT_ARM];', 'return a; };', ''].join('\n'));
  // Картинки сцен: «scene_a» с копией-двойником, «scene_b_cen» без оригинала; doodads — украшение карты
  for (const n of ['scene_a', 'scene_a_cen', 'scene_b_cen']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(816, 624, 300000));
  await fsp.writeFile(path.join(game, 'img', 'doodads', 'tree.png'), png(816, 624, 300000));
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: false, version: 'v' };
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const base = (rel) => path.basename(rel).replace(/\.png$/, '');
  const cg = index.albums.find((a) => a.key === 'img/hero/pose_a#pose');
  assert.ok(cg, 'альбом заготовок есть');
  assert.strictEqual(cg.kind, 'cg');
  const frames = await svc.scenesOf('G');
  const stacks = cg.files.map((f) => { assert.ok(f.startsWith('@cg/')); return frames[f.slice(4)].map((l) => base(l.rel)); });
  // Сверху вниз по коду игры: глаза, рот, волосы, тело, рука; пятно «zaa_» пропущено, номер наименьший, копия «_cen» не берётся
  assert.deepStrictEqual(stacks[0], ['leftarm_1', 'body_1', 'hair_x_1', 'mouth_a1', 'eyes_a1']);
  // Заготовка одна: вариантов деталей в позе нет
  assert.strictEqual(stacks.length, 1);
  assert.strictEqual(cg.cover, cg.files[0]);
  // Детали остались альбомом «Слои»; у позы без объявлений заготовок нет
  assert.deepStrictEqual(index.albums.filter((a) => a.pose).map((a) => [a.key, a.kind, a.files.length]), [['img/hero/pose_a', 'layer', partsA.length], ['img/hero/pose_b', 'layer', 45]]);
  assert.ok(!index.albums.some((a) => a.key.startsWith('img/hero/pose_b#')));
  // Копия-двойник при оригинале — в parts; без оригинала — остаётся. Украшение карты — не картинка галереи
  const shown = new Set(index.albums.flatMap((a) => a.files));
  assert.ok(shown.has('img/pictures/scene_a.png') && !shown.has('img/pictures/scene_a_cen.png'));
  assert.ok(index.parts.includes('img/pictures/scene_a_cen.png'));
  assert.ok(shown.has('img/pictures/scene_b_cen.png'));
  assert.ok(![...shown, ...(index.parts || [])].some((f) => f.includes('doodads')));

  // Без объявлений: порядок по имени слоя (задник, тело, … лицо, волосы, шапка, передний план), добавки пропущены, меньше трёх слоёв — нет
  const name = (n) => ({ rel: `p/${n}.png`, name: n });
  const order = (names) => poseFrames('p', names.map(name), '').map((f) => f.layers.map((l) => base(l.rel)));
  assert.deepStrictEqual(order(['hair_2', 'eyes_1', 'mouth_1', 'frontA_1', 'body_1', 'backA_1', 'sweat_1', 'hat_1']), [['backA_1', 'body_1', 'eyes_1', 'mouth_1', 'hair_2', 'hat_1', 'frontA_1']]);
  assert.deepStrictEqual(order(['body_1', 'hair_1']), []);
  assert.deepStrictEqual(order(['eyes_1', 'mouth_1', 'hair_1']), [], 'без тела — не поза');
});

test('галерея: общие правила — номер «сцена+кадр», вспышка не кадр, лицо с эмоцией на холсте — часть сцены, прозрачные детали не в CG, повтор сцены из меню — в её альбоме', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-rules-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w, h, size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, size - 4); return b; };
  const pic = (n, size = 200000) => fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(816, 624, size));
  // Сцены 01 и 02 по 13 кадров (r0101…r0213): разные сцены, не один альбом «r»
  for (const sc of ['01', '02']) for (let k = 1; k <= 13; k++) await pic(`r${sc}${String(k * 3).padStart(2, '0')}`);
  await pic('ev_01'); await pic('ev_02'); await pic('ev_03');
  await pic('white', 3000);                    // вспышка: почти пустой файл на весь экран
  await pic('black', 3000);
  await pic('ev_04'); await pic('ev_04_b', 20000);
  await pic('ev_02_face_angry', 20000);        // лицо — прозрачный слой во весь экран
  await pic('ev_03_blush', 20000);
  await pic('mix_01'); await pic('mix_02', 20000);   // в одном имени CG и прозрачная деталь
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const line = [c(101), c(401, ['…'])];
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Вспышка', list: [show(1, 'ev_01'), show(2, 'white'), ...line, c(235, [2]), show(3, 'ev_02'), ...line, c(0)] },
    { id: 2, name: 'Злится', list: [show(1, 'ev_02'), show(2, 'ev_02_face_angry'), ...line, show(1, 'ev_01'), ...line, c(0)] },
    { id: 3, name: 'Сцена', list: [show(1, 'ev_03'), ...line, show(2, 'ev_03_blush'), ...line, c(0)] },
    { id: 4, name: '---Watch', list: [show(1, 'ev_03'), show(2, 'ev_03_blush'), ...line, c(0)] },
    // Чёрная подложка под CG — не вспышка: кадры остаются
    { id: 5, name: 'Подложка', list: [show(1, 'black'), show(2, 'ev_04'), ...line, show(3, 'ev_04_b'), ...line, c(0)] },
  ]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: false, version: 'off' };
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const scenesNow = await svc.scenesOf('G');
  const names = (f) => (f.startsWith('@cg/') ? scenesNow[f.slice(4)].map((l) => path.basename(l.rel, '.png')).join('+') : path.basename(f, '.png'));
  const byKey = (re) => index.albums.filter((a) => re.test(a.key));
  assert.deepStrictEqual(byKey(/\/r0\d$/).map((a) => [path.basename(a.key), a.files.length]), [['r01', 13], ['r02', 13]]);
  const ev = Object.fromEntries(byKey(/^events\//).map((a) => [a.key.split('/').pop(), a.files.map(names)]));
  // Кадр под вспышкой — не кадр; лицо с эмоцией — в склейке; меню повтора — не отдельный альбом
  assert.ok(!Object.values(ev).flat().some((n) => n.includes('white')), JSON.stringify(ev));
  assert.ok(Object.values(ev).flat().includes('ev_02+ev_02_face_angry'), JSON.stringify(ev));
  assert.strictEqual(ev['---Watch'], undefined);
  assert.deepStrictEqual(ev['Подложка'], ['ev_04', 'ev_04+ev_04_b']);
  // Прозрачная деталь из альбома CG по имени — в «Слоях»
  const mix = byKey(/\/mix/).map((a) => [a.key.split('/').pop(), a.kind, a.files.map(names)]);
  assert.deepStrictEqual(mix, [['mix', 'cg', ['mix_01']], ['mix#parts', 'layer', ['mix_02']]]);
});

test('галерея: анимации — по циклам событий, страницы события одним альбомом; каждая картинка — в одном месте', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-anim-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  let uniq = 0;
  const png = (w, h, size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.writeUInt32BE(++uniq, size - 4); return b; };
  const names = ['anim_1', 'anim_2', 'anim_3', 'anim_4', ...Array.from({ length: 12 }, (_, i) => `KD${i}`), 'ev_base'];
  for (const n of names) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(816, 624, 200000));
  // Одежда поверх основы — прозрачный слой (по байтам редкий)
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'ev_cloth.png'), png(816, 624, 1000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name, n = 1) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const msg = (text) => [c(101), c(401, [text])];
  // Две страницы события — медленно и быстро, каждая крутит свои кадры в цикле
  const loop = (a, b) => [show(a), ...msg('…'), c(112), show(a), c(230, [6]), show(b), c(230, [6]), c(413), ...msg('Ах'), c(0)];
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Дом' }]));
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify({ events: [null, { id: 1, name: 'Ночь', pages: [{ list: loop('anim_1', 'anim_2') }, { list: loop('anim_3', 'anim_4') }] }] }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    // Варианты одежды с репликами между ними — не анимация, хотя номера подряд
    { id: 1, name: 'Гардероб', list: [...Array.from({ length: 12 }, (_, i) => [show(`KD${i}`), ...msg('Так?')]).flat(), c(0)] },
    { id: 2, name: 'Сцена', list: [show('ev_base'), ...msg('…'), show('ev_cloth', 2), ...msg('!'), c(0)] },
  ]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const anims = index.albums.filter((a) => a.kind === 'animation');
  assert.deepStrictEqual(anims.map((a) => [a.key, a.files.map((f) => path.basename(f, '.png')), a.fps]), [['scenes/m1e1/Ночь', ['anim_1', 'anim_2', 'anim_3', 'anim_4'], 10]]);
  // Две страницы — два клипа: плеер крутит по одному, как игра; каждый файл по разу и с одним темпом, но границы остаются (clips)
  assert.deepStrictEqual([anims[0].clips, anims[0].once], [[0, 2], undefined]);
  const where = (n) => index.albums.filter((a) => a.files.includes(`img/pictures/${n}.png`)).map((a) => a.kind);
  assert.deepStrictEqual(where('anim_2'), ['animation'], 'кадр анимации — не ещё раз в CG');
  const lh = index.albums.find((a) => a.files.includes('img/pictures/KD0.png'));
  assert.ok(lh && !lh.anim && lh.kind === 'cg', 'смена одежды с репликами — не анимация');
  // Основа склейки — только в альбоме события (там она и сама по себе, и с одеждой)
  const ev = index.albums.find((a) => a.key.startsWith('events/'));
  assert.deepStrictEqual(ev.files.map((f) => (f.startsWith('@cg/') ? '@cg' : path.basename(f, '.png'))), ['ev_base', '@cg']);
  assert.deepStrictEqual(where('ev_base'), ['cg']);
  assert.deepStrictEqual(where('ev_cloth'), ['layer']);
});

test('галерея: лист кадров PictureAnimation — анимация из кадров листа, каждый вырезан из своего места', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-sheet-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  // Лист из двух кадров по горизонтали: левый красный, правый синий
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=816x624', '-f', 'lavfi', '-i', 'color=c=blue:s=816x624',
    '-filter_complex', 'hstack', '-frames:v', '1', path.join(game, 'img', 'pictures', 'sheet.png')]);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Волны', list: [
    c(356, ['PA_INIT 2 6 横']), c(231, [1, 'sheet', 0, 0, 0, 0, 100, 100, 255, 0]), c(356, ['PA_START_LOOP 1 1']), c(101), c(401, ['…']), c(0)] }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const anim = index.albums.find((a) => a.kind === 'animation');
  assert.ok(anim && anim.anim && anim.files.length === 2 && anim.fps === 10, JSON.stringify(index.albums));
  // Цвет кадра: первый кадр — из левой половины листа, второй — из правой
  const color = async (rel) => {
    const img = await svc.image('G', rel);
    const file = path.join(root, 'frame.webp');
    await fsp.writeFile(file, img.data);
    // Средний цвет кадра (обрезку по пикселю декодер WebP в ffmpeg не любит)
    const px = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'scale=1:1,format=rgb24', '-f', 'rawvideo', 'pipe:1']).stdout;
    assert.strictEqual(px.length, 3);
    // Кадр — весь цвет своей половины листа, а не точка на чёрном
    return px[2] > 150 && px[0] < 100 ? 'blue' : px[0] > 150 && px[2] < 100 ? 'red' : `?${[...px]}`;
  };
  // Кадр смотрят (ahead) — следующий кадр альбома склеивается тем же ffmpeg, заодно
  await svc.image('G', anim.files[0], true);
  assert.strictEqual((await fsp.readdir(path.join(root, '_media', 'G', 'scenes'))).filter((f) => f.endsWith('.webp')).length, 2);
  // Миниатюры склеек — тем же ffmpeg, что и кадры; лист нарезан на кадры один раз
  assert.strictEqual((await fsp.readdir(path.join(root, '_media', 'G', 'gallery'))).filter((f) => f.endsWith('.webp')).length, 2);
  assert.ok(await svc.thumb('G', anim.files[1]));
  assert.deepStrictEqual((await fsp.readdir(path.join(root, '_media', 'G', 'cells'))).length, 2);
  // Плеер просит кадры разом: сосед из той же пачки не заводит второй ffmpeg, очередь потом пуста
  await fsp.rm(path.join(root, '_media', 'G', 'scenes'), { recursive: true, force: true });
  let runs = 0;
  const render = svc.renderFrames.bind(svc);
  svc.renderFrames = (...args) => { runs++; return render(...args); };
  await Promise.all([svc.image('G', anim.files[0], true), svc.image('G', anim.files[1], true)]);
  assert.deepStrictEqual([runs, svc.frameJobs.size], [1, 0]);
  assert.deepStrictEqual([await color(anim.files[0]), await color(anim.files[1])], ['red', 'blue']);
});

test('галерея: прозрачность меряется по краям альбома и запоминается; экран без явного размера — по картинкам', async (t) => {
  const { GalleryService, classify } = require('../src/services/gallery.js');
  // Вертикальный экран (мобильная игра): CG выше, чем шире, — всё равно CG, а не персонаж
  assert.strictEqual(classify({ w: 624, h: 816, size: 700000 }, { w: 624, h: 816 }, 'img/pictures/ev1.png'), 'cg');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-opaque-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const pics = path.join(root, 'G', 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  await fsp.mkdir(path.join(root, 'G', 'data'), { recursive: true });
  // PNG с прозрачностью (тип цвета 6), плотный по байтам; 1440×900, а экран нигде не записан (816×624 по умолчанию)
  let uniq = 0;
  const png = (w, h, size, type = 6) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = type; b.writeUInt32BE(++uniq, size - 4); return b; };
  // Доля непрозрачного и ширина рисунка: odile1 и st_b1 — фигура узкой полосой (персонаж в рост)
  const opaque = { ev_a1: [0.95, 1], ev_a2: [0.1, 0.3], ev_a3: [0.97, 1], st_b1: [0.2, 0.28], st_b2: [0.5, 0.9], st_b3: [0.95, 1], odile1: [0.15, 0.28] };
  for (const name of Object.keys(opaque)) await fsp.writeFile(path.join(pics, `${name}.png`), png(1440, 900, 300000));
  // Ещё картинки того же размера без прозрачности (тип 2) — их не меряем; размер экрана — по десятку картинок
  for (let i = 0; i < 6; i++) await fsp.writeFile(path.join(pics, `bg${i}.png`), png(1440, 900, 300000, 2));
  await fsp.writeFile(path.join(root, 'G', 'data', 'System.json'), '{}');
  await fsp.writeFile(path.join(root, 'G', 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Ночь', list: [c(231, [1, 'ev_a1', 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, ['…']), c(0)] }]));
  await fsp.writeFile(path.join(root, 'G', 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const asked = [];
  svc.opaqueShare = async (file) => { const n = path.basename(file, '.png'); asked.push(n); return { share: opaque[n][0], cols: opaque[n][1] }; };
  const job = { done: 0, total: 0 };
  const index = await svc.runBuild('G', job);
  assert.deepStrictEqual(index.screen, { w: 1440, h: 900 });
  // ev_a: края по одну сторону — середину не меряем (остаётся CG); st_b: края разошлись — меряем каждую
  assert.deepStrictEqual(asked.sort(), ['ev_a1', 'ev_a3', 'odile1', 'st_b1', 'st_b2', 'st_b3']);
  assert.strictEqual(job.done, job.total, 'замеры — в счётчике сборки');
  const kind = (n) => index.albums.find((a) => a.files.includes(`img/pictures/${n}.png`))?.kind;
  assert.strictEqual(kind('ev_a2'), 'cg');
  assert.strictEqual(kind('odile1'), 'layer', 'почти пустой холст — слой');
  assert.strictEqual(kind('st_b3'), 'cg');
  // Пересборка берёт прежние замеры; файл другого размера меряется заново
  asked.length = 0;
  await fsp.writeFile(path.join(pics, 'st_b2.png'), png(1440, 900, 300001));
  await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual(asked, ['st_b2']);
  // ffmpeg не справился — картинка непрозрачная, сборка не падает
  svc.opaqueShare = async () => { throw new Error('нет ffmpeg'); };
  await fsp.rm(path.join(root, '_media', 'G', 'gallery-opaque.json'));
  assert.ok((await svc.runBuild('G', { done: 0, total: 0 })).albums.every((a) => a.kind !== 'layer'));
});

test('сценарий «плоская CG в галерее»: рисунок без теней во весь экран легче DENSE — CG и основа сцены; пустой холст, затемнение, чёрное поле, узкая фигура и то, чего не показывает событие (рамка меню, дым из кода игры), — слои', async (t) => {
  const { GalleryService, classify } = require('../src/services/gallery.js');
  // Без замера плоский PNG по байтам — слой; замер видит закрытый экран — CG (и на полупрозрачном фоне); узкая фигура — слой
  const screen = { w: 1280, h: 720 };
  const flat = { w: 1280, h: 720, size: 80000, alpha: true };
  assert.strictEqual(classify(flat, screen, 'img/pictures/Cg 2.png'), 'layer');
  assert.strictEqual(classify({ ...flat, opaque: 1, cols: 1, visible: 1 }, screen, 'img/pictures/Cg 2.png'), 'cg');
  assert.strictEqual(classify({ ...flat, opaque: 0.15, cols: 0.75, visible: 1 }, screen, 'img/pictures/Fcg 9.png'), 'cg');
  assert.strictEqual(classify({ ...flat, opaque: 0.2, cols: 0.3, visible: 0.95 }, screen, 'img/pictures/st.png'), 'layer');
  assert.strictEqual(classify({ ...flat, opaque: 0.3, cols: 0.5, visible: 0.4 }, screen, 'img/pictures/face.png'), 'layer');

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-flat-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const pics = path.join(root, 'G', 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  await fsp.mkdir(path.join(root, 'G', 'data'), { recursive: true });
  let uniq = 0;
  const png = (size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(1280, 16); b.writeUInt32BE(720, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, size - 4); return b; };
  // Экран 1280×720: DENSE — 110 592 байта, FLAT_BYTES — 18 432. Замер: [сплошного, ширина, видимого, тона]; веки поверх
  // экрана (falling_lid) закрывают его, но по тонам — почти чёрное поле
  // Дым ловушки и рамка меню закрывают экран, как CG (Pinemoor, Ashgrove), но их кладёт код игры, а не событие
  const share = { 'Cg 2': [1, 1, 1], 'Ev 3': [1, 1, 1], 'Fcg 9': [0.15, 0.75, 1], dim: [0, 0, 1], falling_lid: [0.6, 1, 0.86, [2, 3]], 'Haruki Robe 1': [0.19, 0.31, 0.24], 'Haruki Robe 3': [0.19, 0.31, 0.24],
    smoke: [1, 1, 1, [170, 42]], frame: [0.46, 0.62, 0.57, [82, 90]] };
  const sizes = { 'Cg 2': 100000, 'Ev 3': 101000, 'Fcg 9': 45000, dim: 30000, falling_lid: 50000, black: 12000, empty: 9000, 'Haruki Robe 1': 60000, 'Haruki Robe 2': 61000, 'Haruki Robe 3': 62000, smoke: 100000 };
  for (const [n, size] of Object.entries(sizes)) await fsp.writeFile(path.join(pics, `${n}.png`), png(size));
  await fsp.mkdir(path.join(root, 'G', 'img', 'Menu__layer'), { recursive: true });
  await fsp.writeFile(path.join(root, 'G', 'img', 'Menu__layer', 'frame.png'), png(50000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => [c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, ['…'])];
  await fsp.writeFile(path.join(root, 'G', 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 1280, screenHeight: 720 } }));
  // Остальные показывает событие по одной (сцен из них нет); «Ev 3» — showPicture в скрипте, дым — скрипт с именем в переменной
  const alone = ['Fcg 9', 'dim', 'falling_lid', 'Haruki Robe 2', 'Haruki Robe 3'].map((n, i) => ({ id: i + 2, name: `Показ ${i}`, list: [c(231, [1, n, 0, 0, 0, 0, 100, 100, 255, 0]), c(0)] }));
  await fsp.writeFile(path.join(root, 'G', 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Ночь', list: [...show(1, 'Cg 2'), ...show(2, 'Haruki Robe 1'), c(0)] }, ...alone,
    { id: 7, name: 'Врезка', list: [c(355, ["$gameScreen.showPicture(3, 'Ev 3', 0, 0, 0, 100, 100, 255, 0)"]), c(0)] },
    { id: 8, name: 'Дым', list: [c(355, ['$no = "smoke"']), c(655, ['$picture = $gameScreen.picture(20)']), c(655, ['$picture.show($no, 0, 0, 0, 100, 100, 255, 0)']), c(0)] }]));
  await fsp.writeFile(path.join(root, 'G', 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const asked = [];
  svc.opaqueShare = async (file) => { const n = path.basename(file, '.png'); asked.push(n); const [s, cols, visible, tones = [120, 60]] = share[n]; return { share: s, cols, visible, tones, box: [0, 0, 1, 1] }; };
  svc.tonesOf = async () => [120, 60];
  let index = await svc.runBuild('G', { done: 0, total: 0 });
  // Пустой холст и затемнение легче FLAT_BYTES — не меряем; у «Haruki Robe» края остались слоями — середину не меряем; дым и
  // рамку меню событие не показывает — тоже не меряем
  assert.deepStrictEqual(asked.sort(), ['Cg 2', 'Ev 3', 'Fcg 9', 'Haruki Robe 1', 'Haruki Robe 3', 'dim', 'falling_lid']);
  const kind = (n) => index.albums.find((a) => a.files.includes(n.includes('/') ? n : `img/pictures/${n}.png`))?.kind;
  assert.deepStrictEqual(['Cg 2', 'Ev 3', 'Fcg 9'].map(kind), ['cg', 'cg', 'cg']);
  assert.deepStrictEqual(['dim', 'falling_lid', 'black', 'empty', 'Haruki Robe 1', 'Haruki Robe 2', 'smoke', 'img/Menu__layer/frame.png'].map(kind), ['layer', 'layer', 'layer', 'layer', 'layer', 'layer', 'layer', 'layer']);
  const night = index.albums.find((a) => a.key.startsWith('events/') && a.key.endsWith('Ночь'));
  assert.ok(night && night.kind === 'cg' && night.files.some((f) => f.includes('Cg 2')), 'плоская CG — основа сцены события');
  // Пересборка берёт замеры из файла (долю видимого — тоже); ffmpeg не справился — плоский PNG остаётся слоем
  asked.length = 0;
  index = await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual(asked, []);
  assert.strictEqual(kind('Cg 2'), 'cg');
  // (сборка первая: у собранной галереи сцена не пропала бы, осталось бы прежнее оглавление, galleryHealth.js)
  svc.opaqueShare = async () => { throw new Error('нет ffmpeg'); };
  await fsp.rm(path.join(root, '_media', 'G', 'gallery-opaque.json'));
  await fsp.rm(svc.indexPath('G'));
  index = await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual(['Cg 2', 'Fcg 9'].map(kind), ['layer', 'layer']);
});

test('галерея: прозрачный «фон по имени» — слой; копии на разных языках — одна; mp4 и webm — один ролик; звук ролика — в оглавлении', async (t) => {
  const { GalleryService, albumKey } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-rules-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'movies', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (size, type = 2) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(1440, 16); b.writeUInt32BE(900, 20); b[24] = 8; b[25] = type; b.writeUInt32BE(++uniq, size - 4); return b; };
  const put = (name, data) => fsp.writeFile(path.join(game, 'img', 'pictures', name), data);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 1440, screenHeight: 900 } }));
  // Фон по имени с прозрачностью: героиня в рост («battle_…»), дымка («Effect_…») — слои; настоящий фон («Back_…») — фон
  const share = { Back_street: [1, 1], battle_hero: [0.2, 0.5], Effect_haze: [0.01, 0.05] };
  for (const n of Object.keys(share)) await put(`${n}.png`, png(300000, 6));
  // Одна карточка на трёх языках: распознавание судило бы каждую отдельно — остаётся английская
  for (const l of ['ja-JP', 'zh-CN', 'en-US']) await put(`card_1-${l}.png`, png(300000));
  // Одиночное «_es» — не наверняка язык: «photo» и «photo_es» одного размера остаются обе
  await put('photo.png', png(300000));
  await put('photo_es.png', png(300000));
  // Копия с языком в имени — и другого размера (корейская выше); без языка и другого размера — другая картинка
  const tall = (b, h) => { b.writeUInt32BE(h, 20); return b; };
  for (const l of ['', '_cn', '_en', '_tc']) await put(`scene_1${l}.png`, png(300000));
  await put('scene_1_ko.png', tall(png(300000), 840));
  await put('title.png', tall(png(300000), 600));
  for (const l of ['_en', '_jp']) await put(`title${l}.png`, png(300000));
  // Два коротких языка и другой размер — скорее позы: остаётся
  await put('face.png', png(300000));
  await put('face_it.png', tall(png(300000), 840));
  await put('face_de.png', png(300000));
  // «2207» и «2207_zh-CN» одинаковы по байтам, обе в событии; две картинки с разными именами и тем же содержимым — тоже
  const same = png(300000);
  await put('2207.png', same);
  await put('2207_zh-CN.png', same);
  const twin = png(300000);
  await put('kiss_a.png', twin);
  await put('hug_b.png', twin);
  await put('third_c.png', png(300000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => [c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, ['…'])];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Карточка', list: [...show(1, '2207'), ...show(2, '2207_zh-CN'), ...show(3, 'third_c'), c(0)] },
    { id: 2, name: 'Двойник', list: [...show(1, 'kiss_a'), ...show(2, 'hug_b'), ...show(3, 'third_c'), c(0)] }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  // Ролики: каждый в двух форматах; «fog» длинный и со звуком, «green» короткий и без звука (петля)
  for (const n of ['fog.mp4', 'fog.webm', 'green.mp4', 'green.webm']) await fsp.writeFile(path.join(game, 'movies', n), 'x');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.opaqueShare = async (file) => { const [s, cols] = share[path.basename(file, '.png')] || [1, 1]; return { share: s, cols }; };
  svc.probe = async (file) => (/green/.test(file) ? { duration: 1, audio: false } : { duration: 30, audio: true });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const kindOf = (rel) => index.albums.find((a) => a.files.includes(rel))?.kind;
  assert.deepStrictEqual(['Back_street', 'battle_hero', 'Effect_haze'].map((n) => kindOf(`img/pictures/${n}.png`)), ['backdrop', 'layer', 'layer']);
  const listed = index.albums.flatMap((a) => a.files);
  assert.deepStrictEqual(listed.filter((f) => /card_1/.test(f)), ['img/pictures/card_1-en-US.png']);
  assert.ok(index.parts.includes('img/pictures/card_1-ja-JP.png') && index.parts.includes('img/pictures/card_1-zh-CN.png'), 'убранные копии открываются (избранное)');
  assert.deepStrictEqual(listed.filter((f) => /photo/.test(f)).sort(), ['img/pictures/photo.png', 'img/pictures/photo_es.png']);
  assert.deepStrictEqual(listed.filter((f) => /scene_1/.test(f)), ['img/pictures/scene_1_en.png']);
  assert.deepStrictEqual(listed.filter((f) => /title/.test(f)).sort(), ['img/pictures/title.png', 'img/pictures/title_en.png']);
  assert.deepStrictEqual(listed.filter((f) => /face/.test(f)).sort(), ['img/pictures/face.png', 'img/pictures/face_it.png']);
  const event = (title) => index.albums.find((a) => a.key.startsWith('events/') && a.key.endsWith(title));
  assert.deepStrictEqual(event('Карточка').files, ['img/pictures/2207.png', 'img/pictures/third_c.png']);
  assert.strictEqual(event('Двойник').files.filter((f) => /kiss_a|hug_b/.test(f)).length, 1, 'копия по байтам в альбоме события — одна');
  assert.deepStrictEqual(listed.filter((f) => f.startsWith('movies/')).sort(), ['movies/fog.mp4', 'movies/green.mp4']);
  assert.ok(index.parts.includes('movies/fog.webm') && index.parts.includes('movies/green.webm'));
  const fog = index.albums.find((a) => a.files.includes('movies/fog.mp4'));
  const green = index.albums.find((a) => a.files.includes('movies/green.mp4'));
  assert.deepStrictEqual([fog.kind, fog.audio, green.kind, green.audio], ['video', true, 'animation', undefined]);

  // Номер кадра и одна буква через пробел («Poppy Picnic 8 D») — кадры одной сцены; «8D» и номер в конце — как были
  assert.strictEqual(albumKey('img/pictures/Poppy Picnic 8 D.png'), 'img/pictures/Poppy Picnic');
  assert.strictEqual(albumKey('img/pictures/Poppy Picnic 17 S.png'), 'img/pictures/Poppy Picnic');
  assert.strictEqual(albumKey('img/pictures/kt_02b.png'), 'img/pictures/kt');
  assert.strictEqual(albumKey('img/pictures/Scene 3 12.png'), 'img/pictures/Scene 3');
  assert.strictEqual(albumKey('img/pictures/2 D.png'), 'img/pictures/D');
});

test('галерея: набор Spine — один альбом-анимация, кадр на каждую анимацию, листы текстур не в других альбомах', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-spine-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  const dir = path.join(game, 'img', 'spines', 'hero');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.writeFile(path.join(game, 'data', 'System.json'), '{}');
  const png = Buffer.alloc(300000);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(13, 8); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(1024, 16); png.writeUInt32BE(1024, 20); png[24] = 8; png[25] = 6;
  await fsp.writeFile(path.join(dir, 'hero.png'), png);
  await fsp.writeFile(path.join(dir, 'hero2.png'), png);
  await fsp.writeFile(path.join(dir, 'hero.atlas'), '\nhero.png\nsize: 1024,1024\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\narm\n  rotate: false\n  xy: 0, 0\n  size: 8, 8\n\nhero2.png\nsize: 1024,1024\nformat: RGBA8888\n');
  await fsp.writeFile(path.join(dir, 'hero.json'), JSON.stringify({ skeleton: { spine: '3.8.87' }, bones: [{ name: 'root' }], slots: [{ name: 'arm', bone: 'root', attachment: 'arm' }], skins: [{ name: 'default', attachments: { arm: { arm: {} } } }], animations: { idle: {}, 'dance loop': {} } }));
  // Рядом чужой атлас без скелета нужной версии (Spine 4.2 плеер не читает) — остаётся как было
  await fsp.writeFile(path.join(dir, 'new.atlas'), 'new.png\nsize: 8,8\n');
  await fsp.writeFile(path.join(dir, 'new.json'), JSON.stringify({ skeleton: { spine: '4.2.1' }, animations: { a: {} } }));
  // Кукла (портрет): картинки слотов — в скинах, а скин по умолчанию пуст — как набор не годится
  await fsp.writeFile(path.join(dir, 'doll.png'), png);
  await fsp.writeFile(path.join(dir, 'doll.atlas'), '\ndoll.png\nsize: 1024,1024\n');
  await fsp.writeFile(path.join(dir, 'doll.json'), JSON.stringify({ skeleton: { spine: '3.8.75' }, slots: [{ name: 'a', bone: 'root', attachment: 'face' }], skins: [{ name: 'default', attachments: {} }, { name: 'face/1', attachments: { a: { face: {} } } }], animations: { idle: {} } }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const spine = index.albums.filter((a) => a.spine);
  assert.equal(spine.length, 1);
  assert.equal(spine[0].kind, 'animation');
  assert.equal(spine[0].key, 'img/spines/hero/hero');
  assert.deepEqual(spine[0].files, ['img/spines/hero/hero.json#idle', 'img/spines/hero/hero.json#dance loop']);
  assert.deepEqual(spine[0].spine.pages, ['img/spines/hero/hero.png', 'img/spines/hero/hero2.png']);
  assert.equal(spine[0].cover, 'img/spines/hero/hero.png');
  // Листы текстур — не отдельные картинки в других альбомах
  assert.deepEqual(index.albums.filter((a) => !a.spine).flatMap((a) => a.files).filter((f) => /\/hero2?\.png$/.test(f)), []);
  // Кукла как набор не взята: её лист остаётся картинкой, как был
  assert.equal(spine.length, 1);
  // Плеер получает только файлы набора
  assert.equal((await svc.spineFile('G', 'img/spines/hero/hero.atlas')).type, 'text/plain; charset=utf-8');
  assert.equal((await svc.spineFile('G', 'img/spines/hero/hero2.png')).type, 'image/png');
  assert.equal(await svc.spineFile('G', 'data/System.json'), null);
  assert.equal(await svc.spineFile('G', 'img/spines/hero/../../../data/System.json'), null);
});

test('галерея: модели Live2D — альбом на модель из списка плагина, движения и выражения, ядро с новейшим moc, листы текстур не в других альбомах', async (t) => {
  const { GalleryService, mocVersion, live2dCore } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-live2d-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  const put = async (rel, data) => { await fsp.mkdir(path.dirname(path.join(game, rel)), { recursive: true }); await fsp.writeFile(path.join(game, rel), data); };
  const png = Buffer.alloc(300000);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(13, 8); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(2048, 16); png.writeUInt32BE(2048, 20); png[24] = 8; png[25] = 6;
  const moc = (v) => Buffer.concat([Buffer.from('MOC3', 'latin1'), Buffer.from([v]), Buffer.alloc(64)]);
  await put('data/System.json', '{}');
  // Плагины: PictureLive2D (список «папка/имя») и Live2DInterfaceMZ (Modelname + folderpath, строка в строке, ключи без кавычек).
  // В списке чужого плагина «stray/stray» не считается
  await put('js/plugins.js', `var $plugins = [
  { name: "PictureLive2D", status: true, parameters: { "json file": '["hero/hero","none/none","broken/broken","bad/bad"]' } },
  { name: "Live2DInterfaceMZ", status: true, parameters: { Modelcondition: '["{\\\\"Modelname\\\\":\\\\"マリオン\\\\",\\\\"folderpath\\\\":\\\\"./assets/Marion/\\\\",\\\\"motiongroupnames\\\\":\\\\"\\\\"}"]' } },
  { name: "SomethingElse", status: true, parameters: { "json file": '["stray/stray"]' } },
];`);
  const model = (extra = {}) => JSON.stringify({ Version: 3, FileReferences: { Moc: 'm.moc3', Textures: ['m.2048/texture_00.png'], Physics: 'm.physics3.json', ...extra } });
  // Герой: две группы движений с одинаковым именем файла, третье движение — файла нет, два выражения
  await put('img/live2d/hero/hero.model3.json', JSON.stringify({ Version: 3, FileReferences: {
    Moc: 'hero.moc3', Textures: ['hero.2048/texture_00.png'], Physics: 'hero.physics3.json',
    Expressions: [{ Name: 'smile', File: 'exp/smile.exp3.json' }, { Name: 'sad', File: 'exp/sad.exp3.json' }, { Name: 'gone', File: 'exp/gone.exp3.json' }],
    Motions: { Idle: [{ File: 'm/idle.motion3.json' }, { File: 'm/absent.motion3.json' }], Tap: [{ File: 'm2/idle.motion3.json' }] },
  } }));
  await put('img/live2d/hero/hero.moc3', moc(3));
  await put('img/live2d/hero/hero.2048/texture_00.png', png);
  await put('img/live2d/hero/hero.physics3.json', '{}');
  for (const f of ['m/idle', 'm2/idle']) await put(`img/live2d/hero/${f}.motion3.json`, '{}');
  for (const f of ['smile', 'sad']) await put(`img/live2d/hero/exp/${f}.exp3.json`, '{}');
  // Interface-стиль: файл — «папка/последняя часть папки.model3.json», движений нет — одна поза с выражением
  await put('assets/Marion/Marion.model3.json', JSON.stringify({ Version: 3, FileReferences: { Moc: 'Marion.moc3', Textures: ['Marion.2048/texture_00.png'], Expressions: [{ Name: 'wink', File: 'wink.exp3.json' }] } }));
  await put('assets/Marion/Marion.moc3', moc(5));
  await put('assets/Marion/Marion.2048/texture_00.png', png);
  await put('assets/Marion/wink.exp3.json', '{}');
  // Не берём: нет текстуры; не moc3; нет в списке плагина Live2D
  await put('img/live2d/broken/broken.model3.json', model());
  await put('img/live2d/broken/m.moc3', moc(3));
  await put('img/live2d/bad/bad.model3.json', model());
  await put('img/live2d/bad/m.moc3', 'not a moc');
  await put('img/live2d/bad/m.2048/texture_00.png', png);
  await put('img/live2d/bad/m.physics3.json', '{}');
  await put('img/live2d/stray/stray.model3.json', model({ Motions: { Idle: [{ File: 's.motion3.json' }] } }));
  await put('img/live2d/stray/m.moc3', moc(3));
  await put('img/live2d/stray/m.2048/texture_00.png', png);
  await put('img/live2d/stray/m.physics3.json', '{}');
  await put('img/live2d/stray/s.motion3.json', '{}');
  // Два ядра: старое в js/libs (до 4.2), новее — в js/plugins (до 5.0)
  await put('js/libs/live2dcubismcore.min.js', '/* MocVersion_30 MocVersion_33 MocVersion_40 MocVersion_42 */');
  await put('js/plugins/live2dcubismcore.min.js', '/* MocVersion_30 MocVersion_33 MocVersion_40 MocVersion_42 MocVersion_50 */');
  // Версия moc: «MOC3» и номер; всё остальное — не moc
  assert.equal(mocVersion(moc(3)), 3);
  assert.equal(mocVersion(Buffer.from('MOC2\u0001')), 0);
  assert.equal(mocVersion(Buffer.from('MOC3')), 0);
  assert.deepEqual(await live2dCore(game), { rel: 'js/plugins/live2dcubismcore.min.js', moc: 5 });
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const rigs = index.albums.filter((a) => a.live2d).sort((a, b) => (a.key < b.key ? -1 : 1));
  assert.deepEqual(rigs.map((a) => a.key), ['assets/Marion/Marion', 'img/live2d/hero/hero']);
  const [marion, hero] = rigs;
  assert.equal(hero.kind, 'animation');
  assert.deepEqual(hero.files, ['img/live2d/hero/hero.model3.json#idle', 'img/live2d/hero/hero.model3.json#Tap/idle']);
  assert.deepEqual(hero.live2d, { model: 'img/live2d/hero/hero.model3.json', moc: 3, core: 'js/plugins/live2dcubismcore.min.js', coreMoc: 5, motions: [['idle', 'Idle', 0], ['Tap/idle', 'Tap', 0]], exps: ['smile', 'sad'] });
  assert.equal(hero.cover, 'img/live2d/hero/hero.2048/texture_00.png');
  // Модель без движений — один кадр-поза (номер -1), название — из плагина
  assert.deepEqual(marion.files, ['assets/Marion/Marion.model3.json#Marion']);
  assert.deepEqual(marion.live2d.motions, [['Marion', '', -1]]);
  assert.equal(marion.live2d.name, 'マリオン');
  assert.deepEqual(marion.live2d.exps, ['wink']);
  // Листы текстур отданных моделей — не картинки в других альбомах; чужая модель остаётся как была
  const others = index.albums.filter((a) => !a.live2d).flatMap((a) => a.files);
  assert.deepEqual(others.filter((f) => /hero\.2048|Marion\.2048/.test(f)), []);
  assert.ok(others.includes('img/live2d/stray/m.2048/texture_00.png'), 'модель вне списка плагина — текстура на месте');
  // Перечень для плеера: файлы моделей и ядро, больше ничего
  assert.ok(index.live2dFiles.includes('img/live2d/hero/hero.moc3') && index.live2dFiles.includes('js/plugins/live2dcubismcore.min.js'));
  assert.ok(!index.live2dFiles.some((f) => /stray|broken|bad|System|libs/.test(f)));
  assert.equal((await svc.live2dFile('G', 'img/live2d/hero/hero.moc3')).type, 'application/octet-stream');
  assert.equal((await svc.live2dFile('G', 'IMG/live2d/Hero/HERO.model3.JSON')).type, 'application/json', 'регистр букв не важен');
  // Ядро в перечне есть, но скрипт не отдаётся никогда: его грузит рамка проигрывателя на адресе игр (routes/rigFrame.js)
  assert.equal(await svc.live2dFile('G', 'js/plugins/live2dcubismcore.min.js'), null);
  for (const bad of ['data/System.json', 'img/live2d/stray/stray.model3.json', 'js/libs/live2dcubismcore.min.js', 'img/live2d/hero/../../../data/System.json', 'img/live2d/hero/m/absent.motion3.json', '', null]) {
    assert.equal(await svc.live2dFile('G', bad), null, String(bad));
  }
});

test('галерея: кадры PictureAnimation по номерам — анимация, а не портреты; «X#parts» после облака — в альбом «X»', async (t) => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  // «連番»: кадры — отдельные файлы «портретного» размера, листа нет
  const names = ['pa_00', 'pa_01', 'pa_02', 'pa_03'];
  const list = [c(356, ['PA_INIT 4 2 連番']), c(231, [1, 'pa_00', 0, 0, 0, 0, 100, 100, 255, 0]), c(356, ['PA_START_LOOP 1 1']), c(101), c(401, ['…']), c(0)];
  const { clips } = analyze([{ id: 'ce1', name: 'Анимация', where: '', list }], [], () => 'portrait', () => false, names, [], () => false);
  assert.deepStrictEqual(clips.map((cl) => cl.finished.map((f) => f.name)), [names]);
  assert.strictEqual(clips[0].wait, 2, 'темп — как в игре');

  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-parts-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'G', 'img', 'pictures'), { recursive: true });
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const built = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  // Облако признало детали сцены CG: они — часть альбома «sc» (и «sc 4#parts» — тоже «sc», номер не в счёт), а не вторая плитка «sc#parts»
  const albums = [{ key: 'img/pictures/sc', kind: 'cg', w: 1, h: 1, files: ['img/pictures/sc_1.png', 'img/pictures/sc_10.png'] },
    { key: 'img/pictures/sc#parts', kind: 'layer', w: 1, h: 1, files: ['img/pictures/sc_2.png'] },
    { key: 'img/pictures/solo#parts', kind: 'layer', w: 1, h: 1, files: ['img/pictures/solo_1.png'] },
    { key: 'img/pictures/sc 4#parts', kind: 'layer', w: 1, h: 1, files: ['img/pictures/sc_11.png'] },
    // «ev10#parts» — к «ev10», хотя «ev» (тот же ключ без номера) стоит в списке раньше
    { key: 'img/pictures/ev', kind: 'cg', w: 1, h: 1, files: ['img/pictures/ev_1.png'] },
    { key: 'img/pictures/ev10', kind: 'cg', w: 1, h: 1, files: ['img/pictures/ev10_1.png'] },
    { key: 'img/pictures/ev10#parts', kind: 'layer', w: 1, h: 1, files: ['img/pictures/ev10_2.png'] }];
  await fsp.writeFile(svc.indexPath('G'), JSON.stringify({ ...built, albums, counts: { cg: 4, layer: 4 } }));
  await fsp.writeFile(svc.cloudPath('G'), JSON.stringify({ built: built.builtAt, promote: ['img/pictures/sc#parts', 'img/pictures/solo#parts', 'img/pictures/sc 4#parts', 'img/pictures/ev10#parts'] }));
  svc.memo.clear();
  const index = await svc.cached('G');
  assert.deepStrictEqual(index.albums.map((a) => [a.key, a.kind, a.files.length]),
    [['img/pictures/sc', 'cg', 4], ['img/pictures/solo#parts', 'cg', 1], ['img/pictures/ev', 'cg', 1], ['img/pictures/ev10', 'cg', 2]]);
  // Детали — в конец альбома: его порядок (у альбома события — порядок события) не переставляется
  assert.deepStrictEqual(index.albums[0].files, ['img/pictures/sc_1.png', 'img/pictures/sc_10.png', 'img/pictures/sc_2.png', 'img/pictures/sc_11.png']);
  assert.deepStrictEqual(index.counts, { cg: 8 });
  assert.ok(await svc.knows('G', 'img/pictures/sc_2.png'));
});

test('галерея: панель на холсте во весь экран с окном посередине — склейка обрезана по рамке основы и деталей', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-window-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  // Прозрачный PNG (тип 6) на весь экран 1440×900, лёгкий по байтам: «слой» — основа и детали панели
  const png = () => { const b = Buffer.alloc(20000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(1440, 16); b.writeUInt32BE(900, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, 19996); return b; };
  for (const n of ['SW-1', 'SW-face1', 'SW-face2', 'SW-fx']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png());
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const log = (text) => c(357, ['BattleLogOutput', 'OUTPUT_LOG', '', { message: text }]);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 1440, screenHeight: 900 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Окно', list: [show(1, 'SW-1'), show(2, 'SW-face1'), show(3, 'SW-fx'), log('a'), show(2, 'SW-face2'), log('b'), c(0)] }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  svc.vision = { available: true, version: 'v', score: async () => 0.9 };
  // Замера прозрачности у этих файлов не было (слои не меряют): рамку основы и деталей меряет сама сборка панели
  const box = { 'SW-1': [0.3, 0.2, 0.7, 0.8], 'SW-face1': [0.35, 0.3, 0.6, 0.7], 'SW-face2': [0.35, 0.3, 0.6, 0.7], 'SW-fx': [0, 0, 1, 1] };
  svc.opaqueShare = async (file) => ({ share: 0.1, cols: 0.2, box: box[path.basename(file, '.png')] });
  const quiet = t.mock.method(console, 'log', () => {});
  await svc.runBuild('G', { done: 0, total: 0 });
  await svc.visionPass('G');
  quiet.mock.restore();
  const index = await svc.cached('G');
  const ev = index.albums.find((a) => a.key.startsWith('events/'));
  assert.ok(ev && ev.panel, JSON.stringify(index.albums.map((a) => a.key)));
  const frames = await svc.scenesOf('G');
  assert.deepStrictEqual(frames[ev.files[0].slice(4)][0].crop, [432, 180, 576, 540], 'окно, а не плитка 1440×900 с чёрным вокруг; эффект на весь экран окна не задаёт');
});

test('галерея: короткая покадровая анимация — если игра сама перечисляет кадры в параметрах плагина', async (t) => {
  const { GalleryService, isFrameSequence } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-listed-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'G', 'js'), { recursive: true });
  // Параметры плагина — JSON внутри JSON (так у Drill_up): список кадров лежит на два уровня глубже
  const param = (names) => JSON.stringify({ 动作元: JSON.stringify({ 资源: JSON.stringify(names), 帧间隔: 4 }) });
  const long = Array.from({ length: 70 }, (_, i) => `Seq-${String(i).padStart(3, '0')}`);
  const plugins = [
    { name: 'Gif', status: true, parameters: { a: param(['Raft-001', 'Raft-002', 'Raft-003']), b: param(['Page_1', 'Face_1']), c: param(long) } },
    { name: 'Off', status: false, parameters: { a: param(['Lean_1', 'Lean_2']) } }];
  await fsp.writeFile(path.join(root, 'G', 'js', 'plugins.js'), `// Generated\nvar $plugins =\n${JSON.stringify(plugins)};\n`);
  const dir = 'img/Special__actionSeq/';
  const rels = ['Raft-001', 'Raft-002', 'Raft-003', 'Lean_1', 'Lean_2', ...long].map((n) => `${dir}${n}.rpgmvp`);
  const entries = new Map([...rels, 'img/pictures/Page_1.rpgmvp', 'img/faces/Face_1.rpgmvp'].map((r) => [r, {}]));
  const svc = new GalleryService();
  const listed = await svc.listedFrames(path.join(root, 'G'), entries);
  // Только включённый плагин, только кадры одной папки, и не список на сотни имён (предзагрузка)
  assert.deepStrictEqual(listed.map((set) => [...set]), [rels.slice(0, 3)]);
  const boat = rels.slice(0, 3);
  assert.deepStrictEqual([isFrameSequence(boat, () => '1x1'), isFrameSequence(boat, () => '1x1', true)], [false, true], 'три кадра без нулей — страницы, пока игра не назвала их списком');
  // Список не лечит неровные номера, разные размеры и одиночку
  assert.deepStrictEqual([isFrameSequence([boat[0], boat[1], `${dir}Raft-009.rpgmvp`], () => '1x1', true), isFrameSequence(boat, (f) => (f === boat[2] ? '2x2' : '1x1'), true), isFrameSequence([boat[0]], () => '1x1', true)], [false, false, false]);
});

test('галерея: портреты разговора (узкая фигура в рост у нижнего края, основа в десятках событий) не становятся CG-панелями', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-talk-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = () => { const b = Buffer.alloc(20000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(1440, 16); b.writeUInt32BE(900, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, 19996); return b; };
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const log = (text) => c(357, ['BattleLogOutput', 'OUTPUT_LOG', '', { message: text }]);
  // talk — говорящая: фигура 405×600 справа внизу, её показывают десять событий; hero — такая же узкая, но в двух
  // событиях (сцена); wide — широкая сцена посередине
  const names = ['talk-base', 'hero-base', 'wide-base', 'hero2-base'];
  const events = [];
  for (let i = 0; i < 10; i++) { names.push(`talk-f${i}a`, `talk-f${i}b`); events.push({ id: events.length + 1, name: `Talk${i}`, list: [show(1, 'talk-base'), show(2, `talk-f${i}a`), log('a'), show(2, `talk-f${i}b`), log('b'), c(0)] }); }
  for (let i = 0; i < 2; i++) {
    names.push(`hero-f${i}a`, `hero-f${i}b`, `wide-f${i}a`, `wide-f${i}b`);
    events.push({ id: events.length + 1, name: `Hero${i}`, list: [show(1, 'hero-base'), show(2, `hero-f${i}a`), log('a'), show(2, `hero-f${i}b`), log('b'), c(0)] });
    events.push({ id: events.length + 1, name: `Wide${i}`, list: [show(1, 'wide-base'), show(2, `wide-f${i}a`), log('a'), show(2, `wide-f${i}b`), log('b'), c(0)] });
  }
  // side — спрайт шире TALK_W (576 из 1440), но вместе с лицами 576×810 (0,71 — уже TALK_RATIO): портрет по фигуре, у основы с
  // номером («side-base0…9») одна семья в десяти событиях. hero2 — тот же спрайт в двух событиях: сцена. solo — цифра перед
  // основой («solo0-base»): у каждого события своя семья, тоже сцена
  for (let i = 0; i < 10; i++) {
    names.push(`side-base${i}`, `side-f${i}a`, `side-f${i}b`, `solo${i}-base`, `sf${i}a`, `sf${i}b`);
    events.push({ id: events.length + 1, name: `Side${i}`, list: [show(1, `side-base${i}`), show(2, `side-f${i}a`), log('a'), show(2, `side-f${i}b`), log('b'), c(0)] });
    events.push({ id: events.length + 1, name: `Solo${i}`, list: [show(1, `solo${i}-base`), show(2, `sf${i}a`), log('a'), show(2, `sf${i}b`), log('b'), c(0)] });
  }
  for (let i = 0; i < 2; i++) {
    names.push(`h2-f${i}a`, `h2-f${i}b`);
    events.push({ id: events.length + 1, name: `Hero2-${i}`, list: [show(1, 'hero2-base'), show(2, `h2-f${i}a`), log('a'), show(2, `h2-f${i}b`), log('b'), c(0)] });
  }
  for (const n of [...new Set(names)]) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png());
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 1440, screenHeight: 900 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, ...events]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  svc.vision = { available: true, version: 'v', score: async () => 0.9 };
  const box = (n) => (/^(side-base|hero2-base|solo\d+-base)/.test(n) ? [0.55, 0.33, 0.95, 1] : /^(side-f|h2-f|sf\d)/.test(n) ? [0.65, 0.1, 0.85, 0.4]
    : /^wide/.test(n) ? [0.3, 0.2, 0.7, 0.8] : /f\d/.test(n) ? [0.75, 0.4, 0.95, 0.6] : [0.72, 0.33, 1, 1]);
  svc.opaqueShare = async (file) => ({ share: 0.1, cols: 0.2, box: box(path.basename(file, '.png')) });
  const quiet = t.mock.method(console, 'log', () => {});
  await svc.runBuild('G', { done: 0, total: 0 });
  await svc.visionPass('G');
  quiet.mock.restore();
  const index = await svc.cached('G');
  const frames = await svc.scenesOf('G');
  const bases = index.albums.filter((a) => a.panel).flatMap((a) => a.files.map((f) => frames[f.slice(4)][0].name));
  // Распознавание признало бы все кадры сценой (0.9): отсеивает портреты именно рамка и число событий
  // Узкая «side» по фигуре (с лицами) — портрет и без этого, как и «talk»; «hero2» и «solo*» — сцены
  assert.deepStrictEqual([...new Set(bases)].sort(), ['hero-base', 'hero2-base', ...Array.from({ length: 10 }, (_, i) => `solo${i}-base`), 'wide-base']);
  assert.strictEqual(bases.length, 32);
});

test('галерея: диалоги — разговоры с портретами, убранные из CG, становятся альбомами «dialogue» со сценарием; остальные альбомы, ключи и счёт те же; сводка сцены; старое оглавление без сводки', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-dialogue-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w = 1440, h = 900) => { const b = Buffer.alloc(20000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, 19996); return b; };
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, x = 0, y = 0) => c(231, [n, name, 0, 0, x, y, 100, 100, 255, 0]);
  const say = (text) => [c(101), c(401, [text])];
  // talk — говорящая: основа и лица 405×900 справа, в десяти событиях (портрет; у склейки с основой такого размера есть обрезка по основе); wide — широкая сцена посередине в двух событиях
  const names = ['talk-base', 'wide-base'];
  const events = [];
  for (let i = 0; i < 10; i++) { names.push(`talk-f${i}a`, `talk-f${i}b`); events.push({ id: events.length + 1, name: `Talk${i}`, list: [show(1, 'talk-base', 1035), show(2, `talk-f${i}a`, 1035), ...say('a'), show(2, `talk-f${i}b`, 1035), ...say('b'), c(0)] }); }
  // Стоячий портрет по имени события — не CG, что бы ни ответило распознавание: тоже диалог. Немое окно (одни коды без текста) — нет
  names.push('wide-fs', 'wide-ft');
  events.push({ id: events.length + 1, name: 'Standing 1', list: [show(1, 'wide-base'), show(2, 'wide-fs'), ...say('s1'), show(2, 'wide-ft'), c(0)] });
  names.push('talk-s0a', 'talk-s0b');
  events.push({ id: events.length + 1, name: 'Silent', list: [show(1, 'talk-base', 1035), show(2, 'talk-s0a', 1035), ...say('\\.'), show(2, 'talk-s0b', 1035), ...say('\\.'), c(0)] });
  for (let i = 0; i < 2; i++) { names.push(`wide-f${i}a`, `wide-f${i}b`); events.push({ id: events.length + 1, name: `Wide${i}`, list: [show(1, 'wide-base'), show(2, `wide-f${i}a`), ...say('a'), show(2, `wide-f${i}b`), ...say('b'), c(0)] }); }
  // Смесь: два кадра-портрета и один широкий, что уже показан событием выше (кадр достался ему): своего альбома у смеси нет, но портреты ушли новым правилом — это диалог
  events.push({ id: events.length + 1, name: 'Mixed', list: [show(1, 'talk-base', 1035), show(2, 'talk-f1a', 1035), ...say('m1'), show(2, 'talk-f1b', 1035), ...say('m2'), show(1, 'wide-base'), show(2, 'wide-f0a'), ...say('m3'), c(0)] });
  // Копия разговора «Talk0» (то же событие на другой карте) — тот же сценарий: диалог один
  events.push({ id: events.length + 1, name: 'Talk0', list: events[0].list });
  for (const n of [...new Set(names)]) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), /^talk/.test(n) ? png(405, 900) : png());
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 1440, screenHeight: 900 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, ...events]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  svc.vision = { available: true, version: 'v', score: async () => 0.9 };
  svc.opaqueShare = async (file) => { const n = path.basename(file, '.png'); return { share: 0.1, cols: 0.2, box: /^wide/.test(n) ? [0.3, 0.2, 0.7, 0.8] : /f\d/.test(n) ? [0.75, 0.4, 0.95, 0.6] : [0.72, 0.33, 1, 1] }; };
  const quiet = t.mock.method(console, 'log', () => {});
  t.after(() => quiet.mock.restore());
  await svc.runBuild('G', { done: 0, total: 0 });
  // Распознавание признало «Wide» сценой (0,9): альбомы событий появляются после его прохода; диалоги были и до него
  await svc.visionPass('G');
  const index = await svc.cached('G');
  const dialogues = index.albums.filter((a) => a.kind === 'dialogue');
  const others = index.albums.filter((a) => a.kind !== 'dialogue');
  // Десять разговоров (копия «Talk0» — тот же), стоячий портрет и смесь — двенадцать альбомов в конце оглавления, без своих файлов; обложка — первая картинка сценария, не обрезанная
  assert.strictEqual(dialogues.length, 12, JSON.stringify(index.albums.map((a) => [a.key, a.kind])));
  assert.deepStrictEqual(index.albums.slice(-12).map((a) => a.kind), Array(12).fill('dialogue'));
  assert.ok(dialogues.every((a) => a.script === true && a.files.length === 0 && /^dialogue\/\d{5}\/(Talk\d|Standing 1|Mixed)$/.test(a.key) && a.cover));
  assert.ok(dialogues.every((a) => a.sum.l === (/Standing/.test(a.key) ? 1 : /Mixed/.test(a.key) ? 3 : 2) && a.sum.p >= 1), JSON.stringify(dialogues.map((a) => a.sum)));
  assert.ok(!dialogues.some((a) => /Silent/.test(a.key)), 'без единой реплики с текстом диалога нет');
  const frames = await svc.scenesOf('G');
  for (const a of dialogues) {
    const h = a.cover.startsWith('@cg/') && frames[a.cover.slice(4)];
    assert.ok(h && !h[0].crop, 'обложка диалога без обрезки');
    // …а тот же портрет в сценарии обрезан по основе (двойник без обрезки — только обложка)
    assert.ok(Object.values(frames).some((ls) => ls[0].name === 'talk-base' && Array.isArray(ls[0].crop)), 'у портрета в сценарии обрезка по основе');
    assert.ok(await svc.knows('G', a.cover), 'обложку можно читать');
  }
  // Обложка без обрезки у отфильтрованного («Silent») в parts не остаётся: двойники там только у живых диалогов
  const twinOf = (h) => `@cg/${require('crypto').createHash('sha1').update(`${h}:full`).digest('hex').slice(0, 20)}`;
  const twins = new Set(Object.keys(frames).map(twinOf));
  assert.deepStrictEqual((index.parts || []).filter((f) => twins.has(f)).sort(), [...new Set(dialogues.map((a) => a.cover))].filter((f) => twins.has(f)).sort());
  // Не в «Всё» и не в счёте картинок; остальные альбомы — по-прежнему «events/00000/…» подряд, как без диалогов
  assert.ok(!('dialogue' in index.counts));
  assert.deepStrictEqual(others.filter((a) => a.key.startsWith('events/')).map((a) => a.key), ['events/00000/Wide0', 'events/00001/Wide1']);
  assert.ok(others.every((a) => !a.cover || svc.memo.get('G').files.has(a.cover)));
  // scene() играет диалог: картинки сценария, обе реплики
  const sc = await svc.scene('G', dialogues[0].key, null, { n: 0 });
  assert.deepStrictEqual(sc.steps.filter((x) => x.k === 'say').map((x) => x.text), ['a', 'b']);
  assert.ok(sc.files.length >= 1 && sc.steps.some((x) => x.k === 'pic'));
  // Сводка у обычной сцены
  const wide = others.find((a) => a.key === 'events/00000/Wide0');
  assert.strictEqual(wide.script, true);
  assert.strictEqual(wide.sum.l, 2);
  // Старое оглавление (без sum, title и диалогов) читается и играет, как раньше
  const file = svc.indexPath('G');
  const old = JSON.parse(await fsp.readFile(file, 'utf8'));
  old.albums = old.albums.filter((a) => a.kind !== 'dialogue').map(({ sum, title, ...a }) => a);
  await fsp.writeFile(file, JSON.stringify(old));
  svc.memo.delete('G');
  const back = await svc.cached('G');
  assert.ok(back.albums.every((a) => a.kind !== 'dialogue' && !('sum' in a)));
  assert.deepStrictEqual((await svc.scene('G', 'events/00000/Wide0', null, { n: 0 })).steps.filter((x) => x.k === 'say').map((x) => x.text), ['a', 'b']);
});

test('галерея: фигуры кадра панели — группа, рука, зеркало, сплошной слой (talkFigures, talkFigure)', () => {
  const { talkFigures, talkFigure } = require('../src/services/gallery.js');
  const screen = { w: 1440, h: 900 };
  const E = (box, extra = {}) => ({ w: 1440, h: 900, alpha: true, opaque: 0.1, box, ...extra });
  const L = (rel, extra = {}) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, ...extra });
  const entries = new Map(Object.entries({
    a: E([0.2, 0.1, 0.45, 1]), b: E([0.42, 0.12, 0.7, 1]), wide: E([0.1, 0.5, 0.9, 1]), arm: E([0.28, 0.38, 0.38, 0.83]), body: E([0, 0.04, 0.44, 1]),
    face: E([0, 0, 1, 1]), solid: E([0, 0, 1, 1], { alpha: false }), mir: E([0.05, 0.1, 0.45, 1]), mirTop: E([0.05, 0, 0.45, 1]),
  }));
  const round = (figs) => figs.map((f) => f.box.map(Math.round));
  // Двое в разговоре: рамки спрайтов на холстах во весь экран накладываются по x (288–648 и 605–1008), но центр каждого вне
  // другого — две фигуры, обе портреты
  const two = talkFigures([L('a'), L('b')], entries, screen);
  assert.deepStrictEqual([round(two), two.every((f) => talkFigure(f, screen))], [[[288, 90, 648, 900], [605, 108, 1008, 900]], true]);
  // Широкое тело в рост не вдвое — третья фигура, не портрет: сцена, а не пара собеседников
  const three = talkFigures([L('a'), L('b'), L('wide')], entries, screen);
  assert.deepStrictEqual([three.length, three.map((f) => talkFigure(f, screen))], [3, [true, true, false]]);
  // Рука, стоящая в списке раньше тела, — часть тела (порядок по высоте); прозрачная дымка с рамкой на всё изображение — не фигура
  const withArm = talkFigures([L('arm'), L('body'), L('face')], entries, screen);
  assert.deepStrictEqual([withArm.length, round(withArm)], [1, [[0, 36, 634, 900]]]);
  // Плотный слой на весь холст поверх — сам фигура во весь экран: не портрет
  const full = talkFigures([L('body'), L('solid')], entries, screen);
  assert.deepStrictEqual([full.length, talkFigure(full[0], screen)], [1, false]);
  // Зеркало (минус у масштаба): рамка отражена — 792..1368 по x; верх рамки у края экрана — фигура вплотную, не портрет
  const mirror = talkFigures([L('mir', { zx: -100, x: 1440 })], entries, screen);
  assert.deepStrictEqual([round(mirror), talkFigure(mirror[0], screen)], [[[792, 90, 1368, 900]], true]);
  assert.strictEqual(talkFigure(talkFigures([L('mirTop', { zx: -100, x: 1440 })], entries, screen)[0], screen), false);
  // Масштаб ноль, кадр листа, неизмеренный прозрачный слой — не знаем: null
  assert.strictEqual(talkFigures([L('mir', { zx: 0 })], entries, screen), null);
  assert.strictEqual(talkFigures([L('mir', { cell: { i: 0, n: 2, dir: 'h' } })], entries, screen), null);
  assert.strictEqual(talkFigures([L('mir'), L('nobox')], new Map([...entries, ['nobox', E(null)]]), screen), null);
});

test('галерея: обрезка по плану — большинство и меньшинство, два плана, окно и целая CG, общий кадр, кадры из сценариев (cropShots)', () => {
  const { cropShots } = require('../src/services/gallery.js');
  const screen = { w: 1440, h: 900 };
  const entries = new Map();
  const base = (rel, box) => { entries.set(rel, { w: 1440, h: 900, alpha: true, opaque: 0.1, box }); return rel; };
  const frames = {};
  const frame = (h, rel, crop) => { frames[h] = [{ name: rel, rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, ...(crop ? { crop } : {}) }, { name: 'd', rel: 'd', x: 0, y: 0, o: 0, zx: 100, zy: 100 }]; return `@cg/${h}`; };
  const album = (key, ...files) => ({ key, kind: 'cg', files });
  const cropsOf = (...hs) => hs.map((h) => frames[h][0].crop);
  // План: одна основа, окна двух кадров разные — оба получают объединение; широкий кадр без обрезки остаётся без неё
  base('b1', [0.2, 0.2, 0.4, 0.4]);
  const A = album('events/1', frame('p1', 'b1', [144, 180, 432, 180]), frame('p2', 'b1', [288, 180, 432, 270]), frame('p3', 'b1'));
  // Один с обрезкой из трёх — обрезка не у большинства: ни у кого
  base('b2', [0.2, 0.2, 0.4, 0.4]);
  const B = album('events/2', frame('q1', 'b2', [144, 180, 432, 180]), frame('q2', 'b2'), frame('q3', 'b2'));
  // Рамки основ слева и справа не пересекаются — два плана, у каждого своё окно
  base('left', [0, 0.3, 0.3, 0.7]); base('right', [0.7, 0.3, 1, 0.7]);
  const C = album('events/3', frame('l1', 'left', [0, 270, 432, 360]), frame('l2', 'left', [100, 270, 400, 360]), frame('r1', 'right', [1000, 270, 440, 360]), frame('r2', 'right', [1008, 270, 432, 360]));
  // Малое окно рядом с целой CG: рамки почти не пересекаются (IoU < 0,5) — разные планы, окно остаётся
  base('small', [0.05, 0.05, 0.35, 0.45]); base('whole', [0, 0, 1, 1]);
  const D = album('events/4', frame('w1', 'small', [72, 45, 432, 360]), frame('w2', 'small', [72, 45, 432, 360]), frame('f1', 'whole'), frame('f2', 'whole'));
  // Кадр, что стоит в двух альбомах: решение одно на все три кадра (объединение трёх окон)
  base('sh', [0.3, 0.3, 0.5, 0.5]);
  const E1 = album('events/5', frame('x1', 'sh', [432, 270, 100, 100]), frame('x2', 'sh', [440, 270, 100, 100]));
  const E2 = album('events/6', frame('x2', 'sh', [440, 270, 100, 100]), frame('x3', 'sh', [450, 280, 100, 100]));
  const before = JSON.parse(JSON.stringify(frames));
  const panelSet = new Set();
  const scripts = new Map();
  cropShots({ frames, entries, albums: [A, B, C, D, E1, E2], scripts, panelSet, screen });
  assert.deepStrictEqual(cropsOf('p1', 'p2', 'p3'), [[144, 180, 576, 270], [144, 180, 576, 270], undefined]);
  assert.deepStrictEqual(cropsOf('q1', 'q2', 'q3'), [undefined, undefined, undefined]);
  assert.deepStrictEqual(cropsOf('l1', 'l2', 'r1', 'r2'), [[0, 270, 500, 360], [0, 270, 500, 360], [1000, 270, 440, 360], [1000, 270, 440, 360]]);
  assert.deepStrictEqual(cropsOf('w1', 'w2', 'f1', 'f2'), [[72, 45, 432, 360], [72, 45, 432, 360], undefined, undefined]);
  assert.deepStrictEqual(cropsOf('x1', 'x2', 'x3'), [[432, 270, 118, 110], [432, 270, 118, 110], [432, 270, 118, 110]]);
  // Обрезка не добавляется, а оставленная содержит прежнюю
  for (const [h, ls] of Object.entries(frames)) {
    const was = before[h][0].crop, now = ls[0].crop;
    if (!was) assert.strictEqual(now, undefined, `обрезка добавлена: ${h}`);
    else if (now) assert.ok(now[0] <= was[0] && now[1] <= was[1] && now[0] + now[2] >= was[0] + was[2] && now[1] + now[3] >= was[1] + was[3], `обрезка сузилась: ${h}`);
  }

  // Кадры, что есть только в сценариях: идут за кадрами альбома своего плана
  base('sc', [0.2, 0.2, 0.4, 0.4]);
  const S = album('events/7', frame('a1', 'sc', [144, 180, 432, 180]), frame('a2', 'sc', [144, 180, 432, 180]));
  frame('s_in', 'sc', [200, 200, 300, 100]);       // внутри окна альбома — берёт его
  frame('s_out', 'sc', [100, 100, 600, 600]);      // выходит за окно — теряет обрезку
  frame('s_none', 'sc');                           // своей обрезки нет — остаётся без неё
  const pics = (...hs) => hs.map((h) => ({ k: 'pic', f: `@cg/${h}` }));
  cropShots({ frames, entries, albums: [S], scripts: new Map([['events/7', pics('a1', 's_in', 's_out', 's_none')]]), panelSet, screen });
  assert.deepStrictEqual(cropsOf('s_in', 's_out', 's_none'), [[144, 180, 432, 180], undefined, undefined]);
  // Кадры альбома без обрезки: кадр сценария тоже теряет свою
  base('sd', [0.6, 0.6, 0.8, 0.8]);
  const S2 = album('events/8', frame('d1', 'sd'), frame('d2', 'sd'));
  frame('d_s', 'sd', [864, 540, 288, 180]);
  cropShots({ frames, entries, albums: [S2], scripts: new Map([['events/8', pics('d1', 'd_s')]]), panelSet, screen });
  assert.strictEqual(frames.d_s[0].crop, undefined);
  // Кадры сценариев без кадров альбома: решает большинство среди них
  base('so', [0.1, 0.6, 0.3, 0.9]);
  frame('o1', 'so', [144, 540, 288, 270]); frame('o2', 'so', [150, 540, 300, 270]); frame('o3', 'so');
  cropShots({ frames, entries, albums: [], scripts: new Map([['events/9', pics('o1', 'o2', 'o3')]]), panelSet, screen });
  assert.deepStrictEqual(cropsOf('o1', 'o2', 'o3'), [[144, 540, 306, 270], [144, 540, 306, 270], undefined]);
});

test('галерея: бледная картинка шага сценария — кадр с тем, что под ней (A2/A3); альбом получает прежний файл; composeFrames без флага как раньше', async (t) => {
  const { analyze, composeFrames } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, op = 255, zoom = 100) => c(231, [n, name, 0, 0, 0, 0, zoom, zoom, op, 0]);
  const msg = (text) => [c(101), c(401, [text])];
  const kinds = { bg: 'cg', cg1: 'cg', cg2: 'cg', part: 'cg' };
  const run = (list, partial = []) => analyze([{ id: 'ce1', name: 'Сцена', where: '', list }], [], (n) => kinds[n] || null, (n) => partial.includes(n)).groups[0];
  const faintOf = (g) => g.script.filter((x) => x.k === 'pic').map((x) => x.item.faint && x.item.faint.map((l) => `${l.name}@${l.op}`));
  // Бледная картинка одна на месте прежней: сама над чёрным; целый файл альбома не меняется
  const g1 = run([show(1, 'cg2'), ...msg('a'), show(1, 'cg1', 175), ...msg('b'), c(0)]);
  assert.deepStrictEqual(faintOf(g1), [undefined, ['cg1@175']]);
  assert.deepStrictEqual(g1.finished.map((x) => x.name), ['cg2', 'cg1']);
  // Над неполной CG (прозрачные края) — склейка из двух: так альбом сложил бы, что под ней
  const g2 = run([show(1, 'part'), ...msg('a'), show(2, 'cg1', 175), ...msg('b'), c(0)], ['part']);
  assert.deepStrictEqual(faintOf(g2).slice(-1), [['part@255', 'cg1@175']]);
  // 251 и выше — не бледная; 255 — обычная; не картинка из CG под ней — на вид не влияет
  assert.deepStrictEqual(faintOf(run([show(1, 'cg2'), ...msg('a'), show(1, 'cg1', 251), ...msg('b'), c(0)])), [undefined, undefined]);
  assert.deepStrictEqual(faintOf(run([show(1, 'cg2'), ...msg('a'), show(1, 'cg1', 240), ...msg('b'), c(0)])), [undefined, ['cg1@240']]);
  // Портрет под бледной картинкой в склейку не идёт
  kinds.alice = 'portrait';
  assert.deepStrictEqual(faintOf(run([show(1, 'cg2'), ...msg('a'), show(2, 'alice'), show(1, 'cg1', 175), ...msg('b'), c(0)]))[1], ['cg1@175']);
  // Без флага (альбом) — прежний ответ: целая картинка
  const pic = (name, op) => ({ name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op });
  const info = (n) => ({ kind: 'cg', uses: 0, partial: false, flat: false });
  assert.deepStrictEqual(composeFrames([{ pics: [pic('cg1', 175)] }], info), [{ name: 'cg1' }]);
  assert.deepStrictEqual(composeFrames([{ pics: [pic('cg1', 175)] }], info, false, true)[0].faint.map((l) => l.op), [175]);
  // Кадр анимации (клетки листа) бледным не бывает
  assert.strictEqual(composeFrames([{ pics: [{ ...pic('cg1', 175), cell: { i: 0, n: 2, dir: 'h' } }] }], info, false, true)[0].faint, undefined);
});

test('галерея: бледная картинка в сборке — склейка в сценарии только если ложится на экран; файл альбома прежний; обрезки у неё нет', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-faint-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (alpha = false) => { const b = Buffer.alloc(200000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(1440, 16); b.writeUInt32BE(900, 20); b[24] = 8; b[25] = alpha ? 6 : 2; b.writeUInt32BE(++uniq, 199996); return b; };
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name, op = 255, zoom = 100) => c(231, [1, name, 0, 0, 0, 0, zoom, zoom, op, 0]);
  const msg = (text) => [c(101), c(401, [text])];
  for (const n of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'f1', 'f2', 'f3', 'f4']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(n === 'f1'));
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 1440, screenHeight: 900 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Затемнение', list: [show('a1'), ...msg('a'), show('f1', 175), ...msg('b'), c(0)] },
    { id: 2, name: 'Крупно', list: [show('a2'), ...msg('a'), show('f2', 175, 300), ...msg('b'), c(0)] },
    { id: 3, name: 'Почти целая', list: [show('a3'), ...msg('a'), show('f3', 251), ...msg('b'), c(0)] },
    { id: 4, name: 'Переход', list: [show('a4'), ...msg('a'), show('f4', 200), ...msg('b'), c(0)] }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: false };
  // f1 — картинка с прозрачными краями и рамкой: склейка из одного слоя её рамкой не обрезается
  svc.opaqueShare = async () => ({ share: 0.5, cols: 0.5, box: [0.25, 0.125, 0.75, 0.625] });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const frames = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8'));
  const stepsOf = async (title) => {
    const a = index.albums.find((x) => x.key.endsWith(`/${title}`));
    assert.ok(a && a.script, `нет сценария: ${title}`);
    const data = JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, a.key), 'utf8'));
    return { a, files: data.steps.filter((x) => x.k === 'pic').map((x) => data.files[x.i]) };
  };
  // Бледная картинка на экран — склейка из одного слоя с прозрачностью, без обрезки; в альбоме — целый файл, как раньше
  const fade = await stepsOf('Затемнение');
  assert.deepStrictEqual(fade.a.files, ['img/pictures/a1.png', 'img/pictures/f1.png']);
  assert.strictEqual(fade.files[0], 'img/pictures/a1.png');
  assert.match(fade.files[1], /^@cg\//);
  const layers = frames[fade.files[1].slice(4)];
  assert.deepStrictEqual(layers.map((l) => [l.name, l.op, l.crop]), [['f1', 175, undefined]]);
  // Слой увеличен втрое — на экран не ложится, остаётся целый файл (затемнение не прыгает между рамками); 251 — обычная
  assert.deepStrictEqual((await stepsOf('Крупно')).files, ['img/pictures/a2.png', 'img/pictures/f2.png']);
  assert.deepStrictEqual((await stepsOf('Почти целая')).files, ['img/pictures/a3.png', 'img/pictures/f3.png']);
  assert.match((await stepsOf('Переход')).files[1], /^@cg\//);
});

test('галерея: бледная картинка под роликом — по правилам бледной картинки: на экран — склейка с прозрачностью, увеличенная — целый файл', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-faintvid-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data', 'movies']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = () => { const b = Buffer.alloc(200000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(1440, 16); b.writeUInt32BE(900, 20); b[24] = 8; b[25] = 2; b.writeUInt32BE(++uniq, 199996); return b; };
  for (const n of ['a1', 'a2', 'f1', 'f2']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png());
  assert.strictEqual(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=64x64:d=1:r=10', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', path.join(game, 'movies', 'clipa.webm')]).status, 0);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name, op = 255, zoom = 100) => c(231, [1, name, 0, 0, 0, 0, zoom, zoom, op, 0]);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const prep = c(357, ['MoviePicture', 'PREPARE', '', { fileName: 'clipa', loop: 'true', volume: '100', autoplay: 'true' }]);
  // Бледная картинка (затемнение), потом ролик: ролик не должен отнять у неё склейку с прозрачностью.
  // Без правила картинка под роликом шла бы склейкой даже увеличенная — вопреки «увеличенную оставляем целым файлом»
  const scene = (id, name, base, fade, zoom) => ({ id, name, list: [show(base), ...line('a'), show(fade, 175, zoom), prep, c(231, [4, '', 0, 0, 0, 0, 100, 100, 255, 0]), ...line('b'), c(235, [4]), ...line('c'), c(0)] });
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 1440, screenHeight: 900 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, scene(1, 'Затемнение', 'a1', 'f1', 100), scene(2, 'Крупно', 'a2', 'f2', 300)]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: false };
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const frames = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8'));
  const filesOf = async (title) => {
    const a = index.albums.find((x) => x.script && x.key.endsWith(`/${title}`));
    assert.ok(a, `нет сценария: ${title}`);
    const sc = await svc.scene('G', a.key);
    assert.ok(sc.steps.some((x) => x.k === 'vid' && x.v.length), 'ролик в сценарии');
    return sc.steps.filter((x) => x.k === 'pic' && sc.files[x.i]).map((x) => sc.files[x.i]);
  };
  const fade = await filesOf('Затемнение');
  assert.strictEqual(fade[0], 'img/pictures/a1.png');
  assert.match(fade[1], /^@cg\//);
  assert.deepStrictEqual(frames[fade[1].slice(4)].map((l) => [l.name, l.op]), [['f1', 175]]);
  assert.deepStrictEqual(await filesOf('Крупно'), ['img/pictures/a2.png', 'img/pictures/f2.png']);
});

test('галерея: портрет по фигурам — поручительство за группу, основа «tachie» у новых портретов, тела портретов — в «#parts»', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const crypto = require('crypto');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-vouch-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w = 1440, h = 900, size = 20000) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, size - 4); return b; };
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, x = 0, y = 0) => c(231, [n, name, 0, 0, x, y, 100, 100, 255, 0]);
  const log = (text) => c(357, ['BattleLogOutput', 'OUTPUT_LOG', '', { message: text }]);
  const names = [];
  const events = [];
  const ev = (name, ...list) => events.push({ id: events.length + 1, name, list: [...list, c(0)] });
  // Три семьи портретов в десяти событиях: «side» (по фигуре), «tachie» (с «tachie» в имени основы), «talk» (по прежнему правилу)
  for (let i = 0; i < 10; i++) {
    names.push(`side-base${i}`, `side-f${i}a`, `side-f${i}b`, `tachie-base${i}`, `tachie-f${i}a`, `tachie-f${i}b`, 'talk-base0', `talk-f${i}a`, `talk-f${i}b`);
    ev(`Side${i}`, show(1, `side-base${i}`), show(2, `side-f${i}a`), log('a'), show(2, `side-f${i}b`), log('b'));
    ev(`Tach${i}`, show(1, `tachie-base${i}`), show(2, `tachie-f${i}a`), log('a'), show(2, `tachie-f${i}b`), log('b'));
    ev(`Talk${i}`, show(1, 'talk-base0'), show(2, `talk-f${i}a`), log('a'), show(2, `talk-f${i}b`), log('b'));
  }
  // Группы, где портрет стоит рядом с кадрами сцены. Vouch: за группу ручается кадр, который теперь портрет (оценка 0,9 у него
  // уже есть), кадры сцены ещё не оценены. OldVouch — то же, но ручается кадр, что был портретом и раньше. TachVouch: портрет с
  // «tachie» в основе и кадр сцены с оценкой 0,9 — группу закрывает имя, как закрывало сегодня
  names.push('nv-base', 'nv-fa', 'nv-fb', 'ov-base', 'ov-fa', 'ov-fb', 'n3-base', 'n3-fa', 'n3-fb');
  const say = (text) => [c(101), c(401, [text])];
  ev('Vouch', show(1, 'side-base0'), show(2, 'side-f0a'), ...say('t'), show(1, 'nv-base'), show(2, 'nv-fa'), ...say('a'), show(2, 'nv-fb'), ...say('b'),
    show(1, 'bt-base001', 360, 90), show(2, 'bt-f1a', 360, 90), ...say('t2'));
  ev('OldVouch', show(1, 'talk-base0'), show(2, 'talk-f0a'), log('t'), show(1, 'ov-base'), show(2, 'ov-fa'), log('a'), show(2, 'ov-fb'), log('b'));
  ev('TachVouch', show(1, 'tachie-base0'), show(2, 'tachie-f0a'), log('t'), show(1, 'n3-base'), show(2, 'n3-fa'), log('a'), show(2, 'n3-fb'), log('b'));
  // TachCover: та же кукла «tachie», но поверх неё — вставка во весь холст из другой папки («cov/…»): имя основы группу не закрывает,
  // её судит распознавание. TachSmall: поверх куклы лишь мелкая деталь из другой папки — группу по-прежнему закрывает имя
  names.push('cov/c4-fa', 'cov/c4-fb', 'cov/c5-fa', 'cov/c5-fb');
  ev('TachCover', show(1, 'tachie-base0'), show(2, 'tachie-f0a'), log('t'), show(2, 'cov/c4-fa'), log('a'), show(2, 'cov/c4-fb'), log('b'));
  ev('TachSmall', show(1, 'tachie-base0'), show(2, 'tachie-f0a'), log('t'), show(2, 'cov/c5-fa'), log('a'), show(2, 'cov/c5-fb'), log('b'));
  // TachNo: то же, но распознавание ответило «не сцена»: основа «tachie» называла бы группу портретом, значит, это разговор — сценарий
  // остаётся диалогом, а не пропадает вместе с группой
  names.push('cov/c6-fa', 'cov/c6-fb');
  ev('TachNo', show(1, 'tachie-base0'), show(2, 'cov/c6-fa'), ...say('a'), show(2, 'cov/c6-fb'), ...say('b'));
  // Тела портрета — «портретные» картинки 720×810 одного имени с номерами, и CG с тем же именем: альбом по имени — CG, а тела
  // в нём — не сцена. «bt-base100» — настоящая CG
  for (let i = 0; i < 10; i++) {
    names.push(`bt-base${String(i).padStart(3, '0')}`, `bt-f${i}a`, `bt-f${i}b`);
    ev(`Bt${i}`, show(1, `bt-base${String(i).padStart(3, '0')}`, 360, 90), show(2, `bt-f${i}a`, 360, 90), log('a'), show(2, `bt-f${i}b`, 360, 90), log('b'));
  }
  const small = (n) => /^bt-(base\d\d\d|f)/.test(n) && n !== 'bt-base100';
  await fsp.mkdir(path.join(game, 'img', 'pictures', 'cov'), { recursive: true });
  // c5 — мелкая деталь (меньше четверти экрана), c4 — холст во весь экран
  for (const n of [...new Set(names)]) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), small(n) ? png(720, 810) : /^cov\/c5/.test(n) ? png(300, 200) : png());
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'bt-base100.png'), png(1440, 900, 200000));
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 1440, screenHeight: 900 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, ...events]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.junkAlbums = async () => {}; // заливки с шумом в этом тесте — условные CG, а не мусор
  svc.thumb = async (id, rel) => rel;
  let current = {};
  svc.vision = { available: true, version: 'v', score: async (thumb) => ((current[thumb.slice(4)] || []).some((l) => /^(nv|ov)-base$|^cov\/c6-/.test(l.name)) ? 0.2 : 0.9) };
  const box = (n) => (/^(side-base|tachie-base)/.test(n) ? [0.55, 0.33, 0.95, 1] : /^(side-f|tachie-f)/.test(n) ? [0.65, 0.1, 0.85, 0.4] : /^bt-base1/.test(n) ? [0, 0, 1, 1]
    : /^bt-base/.test(n) ? [0.2, 0, 0.8, 1] : /^bt-f/.test(n) ? [0.35, 0.1, 0.65, 0.3] : /^(nv|ov|n3)-base/.test(n) ? [0.3, 0.2, 0.7, 0.8] : /^(nv|ov|n3)-f/.test(n) ? [0.4, 0.3, 0.6, 0.5]
    : /^talk-f/.test(n) ? [0.75, 0.4, 0.95, 0.6] : [0.72, 0.33, 1, 1]);
  svc.opaqueShare = async (file) => { const n = path.basename(file, '.png'); return { share: n === 'bt-base100' ? 0.95 : 0.1, cols: n === 'bt-base100' ? 1 : 0.2, box: box(n) }; };
  const quiet = t.mock.method(console, 'log', () => {});
  t.after(() => quiet.mock.restore());
  // Проход распознавания сам не стартует после сборки: ответы кладём руками
  svc.visionPass = async () => {};
  await svc.runBuild('G', { done: 0, total: 0 });
  current = await svc.scenesOf('G');
  const layersOf = (...ns) => { const sample = Object.values(current).find((ls) => ls[0].name === 'nv-base'); assert.ok(sample, 'нет пробного кадра Vouch'); return ns.map((n) => ({ ...sample[0], name: n, rel: `img/pictures/${n}.png`, crop: undefined })).map(({ crop, ...l }) => l); };
  const cgHash = (ls) => crypto.createHash('sha1').update(JSON.stringify(ls.map((l) => [l.rel, l.x, l.y, l.o, l.zx, l.zy, l.op]))).digest('hex').slice(0, 20);
  // Оценки 0,9 заранее: у портрета Vouch, у портрета OldVouch (был портретом и раньше) и у кадра сцены в TachVouch
  const seed = {};
  for (const ls of [layersOf('side-base0', 'side-f0a'), layersOf('talk-base0', 'talk-f0a'), layersOf('n3-base', 'n3-fa'),
    layersOf('tachie-base0', 'cov/c4-fa'), layersOf('tachie-base0', 'cov/c4-fb'), layersOf('tachie-base0', 'cov/c5-fa'), layersOf('tachie-base0', 'cov/c5-fb')]) seed[svc.visionKey(`@cg/${cgHash(ls)}`, 0, ls)] = 0.9;
  await fsp.writeFile(svc.visionPath('G'), JSON.stringify({ version: svc.vision.version, scores: seed, embeds: {} }));
  const build = async () => { const index = await svc.runBuild('G', { done: 0, total: 0 }); current = await svc.scenesOf('G'); return index; };
  const panelOf = (index, base) => index.albums.filter((a) => a.panel && a.files.some((f) => current[f.slice(4)]?.[0].name === base));
  let index = await build();
  // Vouch: остаются кадры сцены (портрет ушёл), пока распознавание не ответит про них; пробы стоят в очереди
  const vouch = panelOf(index, 'nv-base');
  assert.deepStrictEqual(vouch.map((a) => a.files.length), [2]);
  assert.ok(vouch[0].files.every((f) => !current[f.slice(4)].some((l) => l.name.startsWith('side-'))));
  assert.ok((index.visionProbe || []).some((files) => files.some((f) => current[f.slice(4)]?.[0].name === 'nv-base')));
  // Портрет уцелевшей группы, ушедший из альбома, остался в сценарии с прежней обрезкой по основе (иначе кадр прыгал бы)
  const left = Object.values(current).find((ls) => ls[0].name === 'bt-base001' && ls[1]?.name === 'bt-f1a');
  assert.deepStrictEqual(left && left[0].crop, [360, 90, 720, 810]);
  // Ручается кадр, что и раньше был портретом, — не в счёт; «tachie» у нового портрета закрывает группу, как закрывала
  assert.deepStrictEqual([panelOf(index, 'ov-base').length, panelOf(index, 'n3-base').length], [0, 0]);
  // Вставка во весь холст поверх куклы «tachie» — альбом (оценка 0,9), мелкая деталь поверх куклы — группу закрывает имя
  const cover = panelOf(index, 'tachie-base0');
  assert.deepStrictEqual(cover.map((a) => a.files.length), [2]);
  assert.ok(cover[0].files.every((f) => current[f.slice(4)].some((l) => /^cov\/c4-/.test(l.name))));
  // Распознавать нечем: группа остаётся
  svc.vision.available = false;
  index = await build();
  assert.deepStrictEqual(panelOf(index, 'nv-base').length, 1);
  // Распознавание ответило «не сцена» (0,2) — группы нет
  svc.vision.available = true;
  await build();
  delete svc.visionPass;
  await svc.visionPass('G');
  index = await svc.cached('G');
  current = await svc.scenesOf('G');
  assert.deepStrictEqual([panelOf(index, 'nv-base').length, (index.visionProbe || []).length], [0, 0]);
  assert.deepStrictEqual(index.albums.filter((x) => x.script && x.key.endsWith('/Tach No')).map((x) => x.kind), ['dialogue'], 'вставка над куклой «tachie», признанная «не сценой», — диалог, а не потеря сценария');

  // Тела портретов («bt-base000…009») в альбоме CG по имени не остаются: они в «#parts»; в CG — настоящая картинка
  const cgAlbum = index.albums.find((a) => a.key === 'img/pictures/bt-base');
  const partsAlbum = index.albums.find((a) => a.key === 'img/pictures/bt-base#parts');
  assert.deepStrictEqual([cgAlbum && cgAlbum.files, partsAlbum && [partsAlbum.kind, partsAlbum.files.length]], [['img/pictures/bt-base100.png'], ['layer', 10]]);
});

// --- Галерея из файлов игры (services/gallery.js) ---
test('галерея: размеры из заголовка PNG и у зашифрованных, разделы по размеру, альбомы по имени, чужие пути закрыты', async (t) => {
  const { GalleryService, classify, albumKey, pngSize, decrypt } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  // PNG нужного размера: подпись, IHDR с шириной и высотой, «тело» заданной длины
  // Каждый файл — со своим «содержимым»: одинаковые по байтам галерея показывает один раз
  let uniq = 0;
  const png = (w, h, body = 0) => {
    const b = Buffer.alloc(33 + body);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b);
    b.write('IHDR', 12, 'latin1');
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    if (b.length >= 64) b.writeUInt32BE(++uniq, b.length - 4);
    return b;
  };
  const key = '0123456789abcdef0123456789abcdef';
  const encrypt = (data) => {
    const out = Buffer.concat([Buffer.from('RPGMV\0\0\0\0\x03\x01\0\0\0\0\0', 'latin1'), data]);
    const k = key.match(/../g).map((x) => parseInt(x, 16));
    for (let i = 0; i < 16; i++) out[16 + i] ^= k[i];
    return out;
  };
  const game = path.join(root, 'G', 'www');
  for (const d of ['data', 'img/pictures', 'img/faces', 'img/parallaxes', 'img/cg_custom']) await fsp.mkdir(path.join(game, d), { recursive: true });
  await fsp.writeFile(path.join(game, 'data', 'System.json'), '﻿' + JSON.stringify({ encryptionKey: key, advanced: { screenWidth: 1280, screenHeight: 720 } }));
  const cg = png(1280, 720, 400000);
  await fsp.writeFile(path.join(game, 'img/pictures/ev01_1.rpgmvp'), encrypt(cg));
  await fsp.writeFile(path.join(game, 'img/pictures/ev01_2.rpgmvp'), encrypt(png(1280, 720, 400000)));
  await fsp.writeFile(path.join(game, 'img/pictures/layer_face.png'), png(1280, 720, 1000));
  await fsp.writeFile(path.join(game, 'img/pictures/stand_alice.png'), png(500, 720, 100000));
  await fsp.writeFile(path.join(game, 'img/pictures/icon.png'), png(64, 64, 10));
  await fsp.writeFile(path.join(game, 'img/cg_custom/074 (1).png'), png(1280, 720, 400000));
  await fsp.writeFile(path.join(game, 'img/faces/Actor1.png'), png(576, 288, 10));
  await fsp.writeFile(path.join(game, 'img/parallaxes/Sky.png'), png(1280, 1440, 900000));

  assert.deepStrictEqual(pngSize(encrypt(png(816, 624)).subarray(0, 40)), { w: 816, h: 624 });
  assert.strictEqual(albumKey('img/pictures/074 (3).png_'), 'img/pictures/074');
  assert.strictEqual(albumKey('img/pictures/SceneB_05-11.rpgmvp'), 'img/pictures/SceneB_05');
  // Номер CG — первая часть с цифрой; номер кадра в конце — не в имени альбома; порядковый номер в начале пропускаем
  assert.strictEqual(albumKey('img/pictures/ada_c118_0_1_0507021_200000_0020_0.png_'), 'img/pictures/ada_c118');
  assert.strictEqual(albumKey('img/pictures/CG_dusk_14.rpgmvp'), 'img/pictures/CG_dusk');
  assert.strictEqual(albumKey('img/pictures/1_門番_普.png_'), 'img/pictures/門番_普');
  assert.strictEqual(classify({ w: 1280, h: 720, size: 900000 }, { w: 1280, h: 720 }, 'img/pictures/Bg_Alleyway.png_'), 'backdrop');
  assert.strictEqual(classify({ w: 1280, h: 720, size: 1000 }, { w: 1280, h: 720 }), 'layer');
  assert.deepStrictEqual(decrypt(encrypt(cg), key), cg);

  const g = new GalleryService();
  g.setDependencies({ gamesDir: root });
  const t0 = t.mock.method(console, 'log', () => {});
  const index = await g.build('G').promise;
  t0.mock.restore();
  const byKey = Object.fromEntries(index.albums.map((a) => [a.key, [a.kind, a.files.length]]));
  assert.deepStrictEqual(byKey, {
    'img/pictures/ev01': ['cg', 2],
    'img/pictures/layer_face': ['layer', 1],
    'img/pictures/stand_alice': ['portrait', 1],
    'img/pictures/icon': ['other', 1],
    'img/cg_custom/074': ['cg', 1],
    'img/parallaxes/Sky': ['backdrop', 1],
  });
  assert.strictEqual(index.albums[0].key.startsWith('img/pictures/'), true);
  // Картинка целиком — расшифрованная; путь не из оглавления — нет
  const img = await g.image('G', 'img/pictures/ev01_1.rpgmvp');
  assert.deepStrictEqual([img.type, img.data.equals(cg)], ['image/png', true]);
  assert.strictEqual(await g.image('G', 'data/System.json'), null);
  assert.strictEqual(await g.image('G', '../../etc/passwd'), null);
  // Оглавление — в _media, не в папке игры
  await fsp.access(path.join(root, '_media', 'G', 'gallery.json'));
  assert.deepStrictEqual((await fsp.readdir(path.join(root, 'G', 'www'))).sort(), ['data', 'img']);
});

test('галерея: WebP под именем .png (репаки «Compressed») — размеры из заголовка WebP', () => {
  const { pngSize } = require('../src/services/gallery.js');
  const b = Buffer.alloc(40);
  b.write('RIFF', 0, 'latin1'); b.write('WEBP', 8, 'latin1'); b.write('VP8X', 12, 'latin1');
  b.writeUIntLE(1279, 24, 3); b.writeUIntLE(719, 27, 3);
  assert.deepStrictEqual(pngSize(b), { w: 1280, h: 720, webp: true });
  const { albumKey } = require('../src/services/gallery.js');
  // Сцена — папка, кадры в ней — номера
  assert.strictEqual(albumKey('img/pictures/CG/Finn x Alice Picnic/1.png'), 'img/pictures/CG/Finn x Alice Picnic');
});

test('галерея: анимации (GIF, APNG — и зашифрованный, анимированный WebP) и видео из movies/ и img/', async (t) => {
  const { GalleryService, isAnimated, pngSize } = require('../src/services/gallery.js');
  const { execFileSync } = require('child_process');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-anim-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  // PNG: подпись, IHDR, при желании — блоки перед данными (профиль цвета, acTL), потом IDAT
  const chunk = (type, len) => { const b = Buffer.alloc(12 + len); b.writeUInt32BE(len, 0); b.write(type, 4, 'latin1'); return b; };
  const png = (w, h, before = []) => {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = chunk('IHDR', 13); ihdr.writeUInt32BE(w, 8); ihdr.writeUInt32BE(h, 12);
    return Buffer.concat([sig, ihdr, ...before, chunk('IDAT', 50000)]);
  };
  const apng = png(400, 300, [chunk('iCCP', 2000), chunk('acTL', 8)]);
  const key = '0123456789abcdef0123456789abcdef';
  const encrypt = (data) => {
    const out = Buffer.concat([Buffer.from('RPGMV\0\0\0\0\x03\x01\0\0\0\0\0', 'latin1'), data]);
    const k = key.match(/../g).map((x) => parseInt(x, 16));
    for (let i = 0; i < 16; i++) out[16 + i] ^= k[i];
    return out;
  };
  const gif = Buffer.alloc(800); gif.write('GIF89a', 0, 'latin1'); gif.writeUInt16LE(320, 6); gif.writeUInt16LE(240, 8);
  const webp = (animated) => { const b = Buffer.alloc(800); b.write('RIFF', 0, 'latin1'); b.write('WEBPVP8X', 8, 'latin1'); b[20] = animated ? 0x12 : 0x10; b.writeUIntLE(199, 24, 3); b.writeUIntLE(99, 27, 3); return b; };

  assert.ok(isAnimated(apng), 'acTL после профиля цвета');
  assert.ok(isAnimated(encrypt(apng)), 'у зашифрованного блоки после первых 16 байт видны');
  assert.ok(!isAnimated(png(400, 300)), 'обычный PNG');
  assert.ok(isAnimated(gif) && isAnimated(webp(true)) && !isAnimated(webp(false)));
  assert.deepStrictEqual(pngSize(gif), { w: 320, h: 240 });

  const game = path.join(root, 'G', 'www');
  for (const d of ['data', 'img/pictures', 'movies']) await fsp.mkdir(path.join(game, d), { recursive: true });
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ encryptionKey: key }));
  await fsp.writeFile(path.join(game, 'img/pictures/fx_anim_1.rpgmvp'), encrypt(apng));
  await fsp.writeFile(path.join(game, 'img/pictures/sparkle.gif'), gif);
  await fsp.writeFile(path.join(game, 'img/pictures/wave.webp'), webp(true));
  // Настоящие ролики — ffmpeg их и нарежет на обложки. Длиннее и короче секунды
  // Короткий и без звука — петля (анимация), длинный или со звуком — ролик
  const clip = (file, seconds, sound = false) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=red:s=320x240:d=${seconds}`,
    ...(sound ? ['-f', 'lavfi', '-i', `sine=d=${seconds}`, '-c:a', 'libvorbis'] : []), '-c:v', 'libvpx', '-shortest', file]);
  clip(path.join(game, 'movies', 'opening.webm'), 3);
  clip(path.join(game, 'img/pictures', 'scene_short.webm'), 0.4);
  // Ровно секунда: «кадр на первой секунде» уже за концом (так у Orla's Errand — k_cg07.webm)
  clip(path.join(game, 'movies', 'exact.webm'), 1);
  clip(path.join(game, 'movies', 'voice.webm'), 1.5, true);
  // Ролики с номерами вместо имён — один альбом по имени папки; петли из него — отдельным альбомом
  await fsp.mkdir(path.join(game, 'movies', 'h'), { recursive: true });
  clip(path.join(game, 'movies', 'h', '1.webm'), 0.5);
  clip(path.join(game, 'movies', 'h', '2.webm'), 3);

  const g = new GalleryService();
  g.setDependencies({ gamesDir: root });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await g.build('G').promise;
  quiet.mock.restore();
  const byKey = Object.fromEntries(index.albums.map((a) => [a.key, a.kind]));
  assert.deepStrictEqual(byKey, {
    'img/pictures/fx_anim': 'animation', 'img/pictures/sparkle': 'animation', 'img/pictures/wave': 'other', // 200×100 движется, но мелкая — значок, не анимация сцены
    'img/pictures/scene_short#loop': 'animation', 'movies/opening': 'video', 'movies/exact#loop': 'animation', 'movies/voice': 'video',
    'movies/h#loop': 'animation', 'movies/h': 'video',
  });
  assert.deepStrictEqual([index.counts.animation, index.counts.video], [5, 3], 'петли — к анимациям; длинный и со звуком — ролики');
  // Ролик — файлом и с типом; картинкой его не отдать; GIF — с типом GIF
  const v = await g.video('G', 'movies/opening.webm');
  assert.deepStrictEqual([v.type, v.file.endsWith(path.join('movies', 'opening.webm'))], ['video/webm', true]);
  assert.strictEqual(await g.image('G', 'movies/opening.webm'), null);
  assert.strictEqual(await g.video('G', 'img/pictures/sparkle.gif'), null);
  assert.strictEqual(await g.video('G', 'movies/../data/System.json'), null);
  assert.strictEqual((await g.image('G', 'img/pictures/sparkle.gif')).type, 'image/gif');
  // Обложки роликов: и с первой секунды, и у ролика короче секунды
  for (const rel of ['movies/opening.webm', 'img/pictures/scene_short.webm', 'movies/exact.webm']) {
    const thumb = await g.thumb('G', rel);
    assert.ok((await fsp.stat(thumb)).size > 20, rel);
  }

  // Настоящие анимации — и миниатюры к ним: APNG ffmpeg читает только из файла, анимированный WebP
  // не читает вовсе — тогда миниатюра он сам. APNG ещё и зашифрован, как в игре
  const real = (args, file) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=400x300:d=1:r=5', ...args, file]);
  real(['-plays', '0', '-f', 'apng'], path.join(root, 'a.png'));
  await fsp.writeFile(path.join(game, 'img/pictures/real_apng.rpgmvp'), encrypt(await fsp.readFile(path.join(root, 'a.png'))));
  real([], path.join(game, 'img/pictures/real_gif.gif'));
  real(['-c:v', 'libwebp_anim', '-loop', '0'], path.join(game, 'img/pictures/real_webp.webp'));
  await g.forget('G');
  const quiet2 = t.mock.method(console, 'log', () => {});
  const again = await g.build('G').promise;
  quiet2.mock.restore();
  for (const key of ['img/pictures/real_apng', 'img/pictures/real_gif', 'img/pictures/real_webp']) {
    const album = again.albums.find((a) => a.key === key);
    assert.strictEqual(album?.kind, 'animation', key);
    const thumb = await g.thumb('G', album.files[0]);
    assert.ok(thumb && (await fsp.stat(thumb)).size > 20, `миниатюра ${key}`);
  }
  // Не картинка вовсе — миниатюры нет, и очередь миниатюр не встала
  await fsp.writeFile(path.join(game, 'img/pictures/broken.png'), Buffer.from('not a picture at all, but long enough to be read'));
  await g.forget('G');
  const quiet3 = t.mock.method(console, 'log', () => {});
  await g.build('G').promise;
  quiet3.mock.restore();
  await assert.rejects(g.thumb('G', 'img/pictures/broken.png'));
  assert.strictEqual(g.thumbLane.jobs, 0, 'слот освободился');
});

test('галерея: APNG рядом с неподвижными картинками — свой альбом «#loop», а не «Анимации» на весь альбом', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-mix-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const chunk = (type, len) => { const b = Buffer.alloc(12 + len); b.writeUInt32BE(len, 0); b.write(type, 4, 'latin1'); return b; };
  const png = (w, h, moving) => {
    const ihdr = chunk('IHDR', 13); ihdr.writeUInt32BE(w, 8); ihdr.writeUInt32BE(h, 12);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, ...(moving ? [chunk('acTL', 8)] : []), chunk('IDAT', 50000)]);
  };
  const dir = path.join(root, 'G', 'www', 'img', 'pictures');
  await fsp.mkdir(dir, { recursive: true });
  // mix: две неподвижные и одна APNG; pure: только APNG
  for (const n of ['mix_1', 'mix_2']) await fsp.writeFile(path.join(dir, `${n}.png`), png(816, 624, false));
  await fsp.writeFile(path.join(dir, 'mix_3.png'), png(816, 624, true));
  for (const n of ['pure_1', 'pure_2']) await fsp.writeFile(path.join(dir, `${n}.png`), png(816, 624, true));
  const g = new GalleryService();
  g.setDependencies({ gamesDir: root });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await g.build('G').promise;
  quiet.mock.restore();
  const by = Object.fromEntries(index.albums.map((a) => [a.key, a]));
  assert.notStrictEqual(by['img/pictures/mix']?.kind, 'animation', 'неподвижные остались своим альбомом');
  assert.deepStrictEqual(by['img/pictures/mix'].files.map((f) => path.basename(f)).sort(), ['mix_1.png', 'mix_2.png']);
  assert.strictEqual(by['img/pictures/mix#loop']?.kind, 'animation');
  assert.deepStrictEqual(by['img/pictures/mix#loop'].files.map((f) => path.basename(f)), ['mix_3.png']);
  assert.strictEqual(by['img/pictures/pure']?.kind, 'animation', 'альбом из одних APNG не делится');
  assert.ok(!by['img/pictures/pure#loop']);
});

test('галерея: видеопетля и APNG с одним именем — разные альбомы, плеер не получает видео вместе с картинкой', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { execFileSync, spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-vmix-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const chunk = (type, len) => { const b = Buffer.alloc(12 + len); b.writeUInt32BE(len, 0); b.write(type, 4, 'latin1'); return b; };
  const png = (moving) => {
    const ihdr = chunk('IHDR', 13); ihdr.writeUInt32BE(816, 8); ihdr.writeUInt32BE(624, 12);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, ...(moving ? [chunk('acTL', 8)] : []), chunk('IDAT', 50000)]);
  };
  const dir = path.join(root, 'G', 'www', 'img', 'pictures');
  await fsp.mkdir(dir, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x240:d=0.4', '-c:v', 'libvpx', path.join(dir, 'ending_1.webm')]);
  for (const n of ['ending_2', 'ending_3']) await fsp.writeFile(path.join(dir, `${n}.png`), png(false));
  await fsp.writeFile(path.join(dir, 'ending_4.png'), png(true));
  const g = new GalleryService();
  g.setDependencies({ gamesDir: root });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await g.build('G').promise;
  quiet.mock.restore();
  const by = Object.fromEntries(index.albums.map((a) => [a.key, a.files.map((f) => path.basename(f))]));
  assert.deepStrictEqual(by['img/pictures/ending#loop'], ['ending_1.webm'], 'петля-ролик одна в своём ключе');
  assert.deepStrictEqual(by['img/pictures/ending#img#loop'], ['ending_4.png'], 'APNG — под другим ключом, тоже в конце «#loop»');
  assert.deepStrictEqual(by['img/pictures/ending'].sort(), ['ending_2.png', 'ending_3.png']);
});

test('галерея: очередь ffmpeg — сначала то, что смотрит человек; фон (обложки заранее, распознавание) — одно место и после', async () => {
  const { GalleryService, inBackground } = require('../src/services/gallery.js');
  const g = new GalleryService();
  g.thumbLane.size = 2;
  const order = [];
  // Фон занял одно место; второй фоновый ждёт, хотя место есть: фону — не больше одного
  const bg1 = await inBackground(() => g.slot());
  let bg2Got = false;
  const bg2 = inBackground(() => g.slot()).then((x) => { bg2Got = true; order.push('фон'); return x; });
  const user1 = await g.slot();
  assert.strictEqual(bg2Got, false);
  // Место кончилось: человек встаёт в очередь раньше фона и получает место первым
  const user2 = g.slot().then((x) => { order.push('человек'); return x; });
  g.release(bg1);
  await user2;
  g.release(user1);
  await bg2;
  assert.deepStrictEqual(order, ['человек', 'фон']);
  g.release(await user2);
  g.release(await bg2);
  assert.deepStrictEqual([g.thumbLane.jobs, g.thumbLane.bgJobs], [0, 0]);
});

test('галерея: петля — не длиннее двух секунд и без звука; ffprobe не ответил — оглавление временное', async (t) => {
  const { GalleryService, isLoop } = require('../src/services/gallery.js');
  assert.ok(isLoop({ duration: 2, audio: false }) && isLoop({ duration: 2.05, audio: false }));
  assert.ok(!isLoop({ duration: 2.06, audio: false }), 'длиннее — ролик');
  assert.ok(!isLoop({ duration: 1, audio: true }), 'со звуком (хоть и тихим) — ролик');
  assert.ok(!isLoop({ duration: 0, audio: false }) && !isLoop(null), 'длина не узнана — ролик');

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-probe-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'G', 'www', 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(root, 'G', 'www', 'movies'), { recursive: true });
  await fsp.writeFile(path.join(root, 'G', 'www', 'movies', 'loop.webm'), 'x');
  const g = new GalleryService();
  g.setDependencies({ gamesDir: root });
  let answer = null;
  t.mock.method(g, 'probe', async () => answer);
  const quiet = [t.mock.method(console, 'log', () => {}), t.mock.method(console, 'warn', () => {})];
  const first = await g.build('G').promise;
  assert.deepStrictEqual([first.albums[0].kind, first.retryAt > Date.now()], ['video', true], 'не узнали — пока ролик, и оглавление временное');
  assert.ok(await g.cached('G'), 'в течение часа — то же');
  g.memo.clear();
  const json = JSON.parse(await fsp.readFile(g.indexPath('G'), 'utf8'));
  await fsp.writeFile(g.indexPath('G'), JSON.stringify({ ...json, retryAt: Date.now() - 1 }));
  // Час прошёл: прежнее оглавление отдаётся сразу, пересборка — фоном (её и дожидаемся ниже через build)
  answer = { duration: 1, audio: false };
  assert.strictEqual((await g.cached('G')).albums[0].kind, 'video', 'час прошёл — прежнее, пока собирается новое');
  const second = await g.build('G').promise;
  assert.deepStrictEqual([second.albums[0].kind, second.retryAt], ['animation', undefined]);
  // Ответ ffprobe запомнен: пересборка его не спрашивает; ролик заменили (другой размер) — спрашивает снова
  const asked = g.probe.mock.callCount();
  await g.runBuild('G', { done: 0, total: 0 });
  assert.strictEqual(g.probe.mock.callCount(), asked);
  await fsp.writeFile(path.join(root, 'G', 'www', 'movies', 'loop.webm'), 'xy');
  answer = { duration: 30, audio: true };
  assert.strictEqual((await g.runBuild('G', { done: 0, total: 0 })).albums[0].kind, 'video');
  assert.strictEqual(g.probe.mock.callCount(), asked + 1);
  quiet.forEach((m) => m.mock.restore());
});

test('галерея: языки сцен — выбор при показе: цепочка, по строке, говорящий, одни и те же шаги на любом языке', () => {
  const SL = require('../src/services/sceneLangs.js');
  const { speech } = require('../src/services/galleryScenes.js');
  const data = { files: ['a.png'], actors: [null, 'Ann'], steps: [
    { k: 'pic', i: 0 },
    { k: 'say', l: ['原一', '原二'], n: '伊薇娜<e19>' },
    { k: 'say', l: ['\\.\\|'] },                              // один код, текста нет: шага нет ни на каком языке
    { k: 'say', l: ['Mimikin-only'] },
    { k: 'say', l: ['原三'] },
    { k: 'say', l: ['原四'] },
    { k: 'choice', o: ['是', '否'], i: 1 },
    { k: 'say', l: ['只有机翻'] },
    { k: 'say', l: ['\\N[1]'], a: { 1: '伊薇娜' } },
    { k: 'say', l: ['Time: 5'] }] };
  const T = { v: 1, orig: 'zh', langs: [{ code: 'en', n: 4, of: 6 }, { code: 'ja', n: 2, of: 6 }, { code: 'ru', n: 1, of: 6 }],
    text: { en: { '原一\n原二': 'One\nTwo', 原三: 'Three', 伊薇娜: 'Ivena', 是: 'Yes', 否: 'No', 原四: 'Seiber: Four' }, ja: { '原一\n原二': '一\n二', 原三: '三' }, ru: { 原三: 'Три' } } };
  const run = (opts, tr = null, TT = T, d = data) => SL.serve(d, TT, { client: true, ...opts, tr }, speech);
  const says = (r) => r.steps.filter((x) => x.k === 'say');
  const texts = (r) => says(r).map((x) => x.text);

  // Цепочка: выбранный → Mimikin → язык интерфейса → знакомые → английский; «orig» и код оригинала — оригинал
  assert.strictEqual(run({ want: ['ja'], mt: 'ru', ui: 'en' }).lang, 'ja');
  assert.strictEqual(run({ mt: 'ru', ui: 'ja' }).lang, 'ru', 'Mimikin раньше языка интерфейса');
  assert.strictEqual(run({ ui: 'ja', known: ['en'] }).lang, 'ja');
  assert.strictEqual(run({ ui: 'de', known: ['ru', 'ja'] }).lang, 'ru', 'знакомые — по порядку');
  assert.strictEqual(run({ ui: 'de' }).lang, 'en', 'английский — последний');
  assert.strictEqual(run({ want: ['orig'], ui: 'en' }).lang, 'zh');
  assert.strictEqual(run({ want: ['zh'], ui: 'en' }).lang, 'zh');
  assert.strictEqual(run({ want: ['fr'], ui: 'en' }).lang, 'en', 'такого языка нет — дальше по цепочке');
  const langs = run({ ui: 'en' }).langs;
  assert.deepStrictEqual(langs.map((o) => [o.code, !!o.orig, o.n]), [['zh', true, undefined], ['en', false, 4], ['ja', false, 2], ['ru', false, 1]], 'n — реплики и выборы этой сцены, где язык есть');
  // Старый клиент (ни ui, ни lang): как раньше, без перевода Mimikin — оригинал
  assert.deepStrictEqual(run({ client: false }).steps, run({ want: ['orig'] }).steps);

  // Строка за строкой: чего нет на выбранном языке — дальше по цепочке, но не дальше оригинала
  const ja = run({ want: ['ja'], mt: 'en', ui: 'ru' }, new Map([['只有机翻', 'Only Mimikin']]));
  assert.deepStrictEqual(texts(ja), ['一\n二', 'Mimikin-only', '三', 'Seiber: Four', 'Only Mimikin', 'Ivena', 'Time: 5']);
  assert.strictEqual(ja.steps.length, run({ want: ['orig'] }).steps.length);
  // Mimikin en + частичная таблица ru: по умолчанию en; явный ru — пробелы заполняет Mimikin
  const part = { ...T, langs: [{ code: 'ru', n: 1, of: 6 }], text: { ru: { 原三: 'Три' } } };
  const mtMap = new Map([['原一', 'Mt one'], ['原二', 'Mt two'], ['原四', 'Mt four']]);
  assert.strictEqual(run({ mt: 'en', ui: 'ru' }, mtMap, part).lang, 'en');
  const ru = run({ want: ['ru'], mt: 'en', ui: 'ru' }, mtMap, part);
  assert.strictEqual(ru.lang, 'ru');
  assert.deepStrictEqual(texts(ru).slice(0, 4), ['Mt one Mt two', 'Mimikin-only', 'Три', 'Mt four']);
  // Язык, которого в этой сцене нет совсем, не предлагается; один вариант — ни lang, ни langs
  assert.deepStrictEqual(run({ ui: 'en' }, null, T, { ...data, steps: [{ k: 'say', l: ['原三'] }] }).langs.map((o) => o.code), ['zh', 'en', 'ja', 'ru']);
  assert.deepStrictEqual(run({ ui: 'en' }, null, T, { ...data, steps: [{ k: 'say', l: ['原一', '原二'] }] }).langs.map((o) => o.code), ['zh', 'en', 'ja']);
  const none = run({ want: ['ja'], ui: 'en' }, null, T, { ...data, steps: [{ k: 'pic', i: 0 }, { k: 'say', l: ['没有'] }] });
  assert.ok(!('lang' in none) && !('langs' in none));

  // Шаги: число и виды одни и те же на каждом языке
  const kinds = (o) => run(o).steps.map((x) => x.k).join();
  assert.strictEqual(kinds({ want: ['en'] }), kinds({ want: ['ja'] }));
  assert.strictEqual(kinds({ want: ['orig'] }), kinds({ want: ['ru'] }));
  assert.ok(!kinds({ want: ['orig'] }).includes('say,say,say,say,say,say,say,say'), 'пустая реплика пропадает');
  // Имя: теги плагина не показываются, перевод берётся из таблицы; имя героя от сцены (a) — по той же цепочке
  assert.strictEqual(says(run({ want: ['en'] }))[0].who, 'Ivena');
  assert.strictEqual(says(run({ want: ['orig'] }))[0].who, '伊薇娜', 'без <e19>');
  assert.ok(texts(run({ want: ['en'] })).includes('Ivena') && texts(run({ want: ['orig'] })).includes('伊薇娜'));

  // Имя, склеенное с репликой в переводе («Seiber: Four»): в рамку, если у оригинала говорящий был; иначе — не режем
  // «【Имя】текст» одной строкой — подпись только по словарю игры (utils/speaker.js), поэтому у оригинала — «【Имя】» строкой над текстом
  const e2 = { ...T, text: { ...T.text, en: { ...T.text.en, '【伊薇娜】\n原四': 'Seiber: Four' } } };
  const one = (l, n) => run({ want: ['en'] }, null, e2, { ...data, steps: [{ k: 'say', l, ...(n ? { n } : {}) }] }).steps[0];
  assert.deepStrictEqual([one(['【伊薇娜】', '原四']).who, one(['【伊薇娜】', '原四']).text], ['Seiber', 'Four'], 'у оригинала говорящий был, у перевода нет');
  assert.deepStrictEqual([one(['原四']).who, one(['原四']).text], ['', 'Seiber: Four'], 'у оригинала не было — не режем');
  assert.deepStrictEqual([one(['原四'], '伊薇娜').who, one(['原四'], '伊薇娜').text], ['Ivena', 'Seiber: Four'], 'имя в рамке уже есть');
  assert.deepStrictEqual([one(['Time: 5']).who, one(['Time: 5']).text], ['', 'Time: 5']);
  // Выбор: варианты в переводе, взятый номер остаётся
  const ch = run({ want: ['en'] }).steps.find((x) => x.k === 'choice');
  assert.deepStrictEqual([ch.o, ch.i], [['Yes', 'No'], 1]);
  // Коды из запроса: только по шаблону, до восьми
  assert.deepStrictEqual(SL.codes('EN, zh-TW,../../x,ZZZZZZZZZ,orig'), ['en', 'zh-tw', 'orig']);
  assert.deepStrictEqual(SL.codes(['en', 'ja']), ['en', 'ja']);
  assert.deepStrictEqual(SL.codes({ x: 1 }), []);
  assert.deepStrictEqual(SL.codes(undefined), []);
  assert.strictEqual(SL.codes('aa,bb,cc,dd,ee,ff,gg,hh,ii,jj').length, 8);
});

test('галерея: кто в сценах — таблица рядом со сценариями, кэш, гости, одна сборка на запросы разом', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const SC = require('../src/services/sceneCast.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-cast-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  for (const d of ['img', 'data']) await fsp.mkdir(path.join(root, 'C', d), { recursive: true });
  await fsp.writeFile(path.join(root, 'C', 'data', 'System.json'), JSON.stringify({ partyMembers: [1] }));
  await fsp.writeFile(path.join(root, 'C', 'data', 'Actors.json'), JSON.stringify([null, { name: 'Hero' }, { name: 'Anna' }]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const say = (who, k = 3) => Array(k).fill(0).map(() => (who === 'Hero' ? { k: 'say', l: ['\\N[1]', '"Hi"'] } : { k: 'say', l: ['Hi'], n: who }));
  const albums = [
    { key: 'e/1', kind: 'cg', files: ['a.png'], script: true },
    { key: 'e/2', kind: 'cg', files: ['a.png'], script: true },
    { key: 'e/3', kind: 'cg', files: ['a.png'], script: true, scenes: [{ t: 'g0', f: [0] }, { t: 'g1', f: [0] }] },
    { key: 'd/1', kind: 'dialogue', files: ['a.png'], script: true },
    { key: 'p/1', kind: 'cg', files: ['a.png'] },
  ];
  const scripts = {
    'e/1': [...say('Hero'), ...say('Anna')], 'e/2': [...say('Hero'), ...say('Anna'), ...say('Boris')],
    'e/3': [...say('Hero'), ...say('Boris')], 'e/3\n1': [...say('Anna'), ...say('Boris', 1)], 'd/1': say('Nami & Honey'),
  };
  const put = async (dir) => {
    await fsp.mkdir(path.join(root, '_media', 'C', dir), { recursive: true });
    await fsp.writeFile(svc.indexPath('C'), JSON.stringify({ v: V, builtAt: 1, scripts: dir, screen: { w: 816, h: 624 }, counts: { cg: 3 }, albums }));
    for (const [k, steps] of Object.entries(scripts)) await fsp.writeFile(svc.scriptPath('C', dir, k), JSON.stringify({ steps, sounds: [], actors: ['', 'Hero', 'Anna'] }));
    svc.memo.delete('C');
  };
  await put('scripts-1');
  const first = await svc.cast('C');
  // Hero — первый в отряде и в 3 из 4 сцен с именами: его нет; у гостя альбома — свой ключ «ключ\n1»; Boris с одной репликой во втором госте — не в нём
  assert.deepStrictEqual(first.scenes.names, [['Anna', 3], ['Boris', 2]]);
  assert.deepStrictEqual(first.scenes.rows, { 'e/1\n0': [0], 'e/2\n0': [0, 1], 'e/3\n0': [1], 'e/3\n1': [0] });
  assert.deepStrictEqual(first.scenes.w['e/3\n0'], ['Hero', 'Boris']);
  assert.deepStrictEqual([first.dialogue.names, first.dialogue.w], [[], { 'd/1\n0': ['Nami', 'Honey'] }]);
  const file = path.join(root, '_media', 'C', 'scripts-1', 'cast.json');
  assert.strictEqual(JSON.parse(await fsp.readFile(file, 'utf8')).v, SC.CAST_VERSION);

  // Кэш: файл читается, а не считается; другая версия — заново; второй раз — из памяти; новая папка — новая таблица
  let builds = 0;
  const build = SC.build;
  t.after(() => { SC.build = build; });
  SC.build = (...a) => { builds++; return build(...a); };
  svc.castMemo.clear();
  assert.deepStrictEqual(await svc.cast('C'), first);
  assert.strictEqual(builds, 0, 'cast.json прочитан с диска');
  await fsp.writeFile(file, JSON.stringify({ v: 0 }));
  svc.castMemo.clear();
  assert.deepStrictEqual((await svc.cast('C')).scenes, first.scenes);
  assert.strictEqual(builds, 1, 'другая версия — заново');
  await fsp.writeFile(file, JSON.stringify({ v: 0 }));
  await svc.cast('C');
  assert.strictEqual(builds, 1, 'из памяти');
  await put('scripts-2');
  await svc.cast('C');
  assert.strictEqual(builds, 2, 'новая папка сценариев — новая таблица');
  assert.ok(fs.existsSync(path.join(root, '_media', 'C', 'scripts-2', 'cast.json')));
  await svc.forget('C');
  assert.ok(!svc.castMemo.has('C'), 'forget сбрасывает память');

  // Три запроса разом — один расчёт; папку тем временем удалили — cast.json её не воскрешает
  await put('scripts-3');
  builds = 0;
  SC.build = (...a) => {
    builds++;
    fs.rmSync(path.join(root, '_media', 'C', 'scripts-3'), { recursive: true, force: true });
    return build(...a);
  };
  const three = await Promise.all([1, 2, 3].map(() => svc.cast('C')));
  assert.strictEqual(builds, 1);
  assert.ok(three.every((x) => x === three[0]) && three[0].scenes.names.length === 2);
  assert.ok(!fs.existsSync(path.join(root, '_media', 'C', 'scripts-3')));
  SC.build = build;

  // Без сценариев — null
  await fsp.writeFile(svc.indexPath('C'), JSON.stringify({ v: V, builtAt: 1, screen: { w: 816, h: 624 }, counts: {}, albums: [] }));
  svc.memo.delete('C');
  svc.castMemo.clear();
  assert.strictEqual(await svc.cast('C'), null);
});

test('галерея: в сценарии сцены — и кадры анимации, которых нет в альбоме сцены', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-anim-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  const pic = (name, color) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=816x624`, '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', `${name}.png`)]);
  pic('alpha', 'red');
  pic('omega', 'purple');
  for (const [n, color] of [['a1', 'green'], ['a2', 'blue'], ['a3', 'yellow'], ['a4', 'white']]) pic(n, color);
  const c = (code, parameters = []) => ({ code, parameters, indent: 0 });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  // CG под репликой, потом кадры анимации с короткими паузами — они уходят в «Анимации», а сцена в плеере их показывает
  const events = [show(1, 'alpha'), c(101, ['', 0, 0, 2]), c(401, ['one']),
    show(1, 'a1'), c(230, [4]), show(1, 'a2'), c(230, [4]), show(1, 'a3'), c(230, [4]), show(1, 'a4'), c(230, [4]),
    show(1, 'omega'), c(101, ['', 0, 0, 2]), c(401, ['two']), c(0)];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Сцена', list: events }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  // Сценарии прежней сборки — уходят, когда новое оглавление записано
  await fsp.mkdir(path.join(root, '_media', 'G', 'scripts'), { recursive: true });
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  assert.ok(!fs.existsSync(path.join(root, '_media', 'G', 'scripts')), 'старая папка сценариев удалена');
  const album = index.albums.find((a) => a.script);
  assert.ok(album, 'сцена со сценарием');
  const scene = await svc.scene('G', album.key);
  const shown = scene.steps.filter((x) => x.k === 'pic').map((x) => scene.files[x.i]);
  for (const n of ['a1', 'a2', 'a3', 'a4']) assert.ok(shown.includes(`img/pictures/${n}.png`), `кадр ${n} в сценарии: ${JSON.stringify(shown)}`);
  assert.deepStrictEqual(scene.steps.filter((x) => x.k === 'wait').map((x) => x.n), [4, 4, 4, 4]);
  // Кадр не из альбома сцены можно открыть
  assert.ok(await svc.image('G', 'img/pictures/a2.png'), 'кадр читается');
  // Пересборка: сценарии — в новой папке, прежняя убрана, кадры в index.parts не задваиваются
  await new Promise((r) => setTimeout(r, 5));
  const again = await svc.runBuild('G', { done: 0, total: 0 });
  assert.notStrictEqual(again.scripts, index.scripts);
  assert.deepStrictEqual(fs.readdirSync(path.join(root, '_media', 'G')).filter((n) => n.startsWith('scripts')), [again.scripts]);
  assert.strictEqual(new Set(again.parts || []).size, (again.parts || []).length);
  assert.ok((await svc.scene('G', album.key)).steps.length, 'сцена открывается после пересборки');
});

test('галерея: ролики — плагины игры читаются по коду (имя в списке не важно), прозрачность WebM по заголовку, тип по первым байтам', async (t) => {
  const { spawnSync } = require('child_process');
  const { videoFlags, videoAlpha, videoType } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-vflags-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'js', 'plugins'), { recursive: true });
  // plugins.js «красиво» (ключи без кавычек): MoviePicture под чужим именем, «удалять по окончании» выключено; MovieManager без command261; чужой плагин с command261
  await fsp.writeFile(path.join(root, 'js', 'plugins.js'), 'var $plugins = [\n  { name: "MovieManager", status: true, description: "", parameters: { 終了時自動削除: "false" } },\n'
    + '  { name: "MyVideo", status: true, description: "動画", parameters: {} },\n  { name: "Off", status: false, description: "movie", parameters: {} },\n];\n');
  await fsp.writeFile(path.join(root, 'js', 'plugins', 'MovieManager.js'), 'Game_Interpreter.prototype.pluginCommand = function () { /* MP_SET_MOVIE */ };');
  assert.deepStrictEqual(await videoFlags(root), { movieManager: false, keepEnd: true }, 'MoviePicture под именем MovieManager: ролик остаётся, 261 ждёт');
  await fsp.writeFile(path.join(root, 'js', 'plugins', 'MyVideo.js'), 'Game_Interpreter.prototype.command261 = function () { return true; };');
  assert.strictEqual((await videoFlags(root)).movieManager, true);
  assert.deepStrictEqual(await videoFlags(path.join(root, 'нет')), { movieManager: false, keepEnd: false });
  // Заголовок: EBML + AlphaMode 1 — прозрачный; без — нет; MP4 под именем .webm — «video/mp4»
  const ebml = [0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0];
  await fsp.writeFile(path.join(root, 'a.webm'), Buffer.from([...ebml, 0x53, 0xc0, 0x81, 0x01, 0, 0]));
  await fsp.writeFile(path.join(root, 'b.webm'), Buffer.from([...ebml, 0x53, 0xc0, 0x81, 0x00, 0, 0]));
  await fsp.writeFile(path.join(root, 'c.webm'), Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(16)]));
  await fsp.writeFile(path.join(root, 'd.webm'), Buffer.concat([Buffer.from('OggS'), Buffer.alloc(16)]));
  assert.deepStrictEqual([await videoAlpha(path.join(root, 'a.webm')), await videoAlpha(path.join(root, 'b.webm')), await videoAlpha(path.join(root, 'c.webm')), await videoAlpha(path.join(root, 'нет'))], [true, false, false, false]);
  assert.deepStrictEqual([await videoType(path.join(root, 'a.webm')), await videoType(path.join(root, 'c.webm')), await videoType(path.join(root, 'd.webm')), await videoType(path.join(root, 'нет'))], ['video/webm', 'video/mp4', 'video/ogg', null]);
  // Настоящий ffmpeg: прозрачный VP9 — true, обычный — false
  if (spawnSync('ffmpeg', ['-version']).status === 0) {
    const mk = (name, pix) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red@0.5:s=32x32:d=0.2,format=yuva420p', '-c:v', 'libvpx-vp9', '-pix_fmt', pix, '-auto-alt-ref', '0', path.join(root, name)]);
    if (mk('alpha.webm', 'yuva420p').status === 0 && mk('solid.webm', 'yuv420p').status === 0) {
      assert.strictEqual(await videoAlpha(path.join(root, 'alpha.webm')), true);
      assert.strictEqual(await videoAlpha(path.join(root, 'solid.webm')), false);
    }
  }
});

test('галерея: сводка сцены в оглавлении — реплики с текстом, картинки, голос, выбор, ролик, анимация и двое говорящих больше всех', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-sum-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G', 'movies'), { recursive: true });
  const albums = [{ key: 'events/00000/Полная', kind: 'cg', files: ['a.png', 'b.png', 'c.png'] }, { key: 'events/00001/Тихая', kind: 'cg', files: ['a.png'] }];
  const index = { builtAt: 9, albums, parts: [] };
  const say = (text, who = '') => ({ k: 'say', l: [text], ...(who ? { n: who } : {}) });
  const pending = new Map([
    // Три говорящих: Аня — три реплики, Боря — две, Вика — одна; пустое окно в счёт не идёт; a.png показана дважды — одна картинка
    ['events/00000/Полная', [{ k: 'pic', f: 'a.png' }, say('1', 'Аня'), say('2', 'Боря'), say('', 'Аня'), say('3', 'Аня'), { k: 'pic', f: 'b.png' }, say('4', 'Боря'), say('5', 'Вика'), say('6', 'Аня'),
      { k: 'pic', f: 'a.png' }, { k: 'choice', o: ['да', 'нет'], i: 0 }, { k: 'snd', kind: 'voice', f: 'v.ogg', vol: 90, pitch: 100, pan: 0 },
      { k: 'anim', f: ['b.png', 'c.png'], d: [4, 4], loop: true, r: 0 }]],
    // Одна реплика без имени, музыка без голоса: ни голоса, ни выбора, ни анимации
    ['events/00001/Тихая', [{ k: 'pic', f: 'a.png' }, { k: 'snd', kind: 'bgm', f: 'm.ogg', vol: 90, pitch: 100, pan: 0 }, say('Первая\nстрока ' + '😀'.repeat(100))]]]);
  await svc.writeScripts('G', path.join(root, 'G'), index, pending);
  // f — первая реплика с текстом (пустое окно перед ней не в счёт); у длинной — одной строкой и ровно 80 символов, эмодзи не рвутся
  assert.deepStrictEqual(albums[0].sum, { l: 6, p: 3, f: '1', w: ['Аня', 'Боря'], v: 1, c: 1, a: 1 });
  assert.deepStrictEqual(albums[1].sum, { l: 1, p: 1, f: 'Первая строка ' + '😀'.repeat(66) });
  assert.strictEqual(Array.from(albums[1].sum.f).length, 80);
});

test('галерея: запись сценариев-гостей — первая сцена по ключу, n-я по «ключ\\nn», сцена без картинки и ролика выпадает без дыры в номерах; альбом получает scenes', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-wguest-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G', 'movies'), { recursive: true });
  const index = { builtAt: 9, albums: [{ key: 'scenes/ce1/А#loop', kind: 'animation', files: ['movies/a.webm', 'movies/b.webm'] }], parts: [] };
  const say = (s) => ({ k: 'say', l: [s] });
  const vid = (f) => ({ k: 'vid', v: [{ s: 'v1', f, loop: true, x: 0, y: 0 }] });
  const hosted = new Map([['scenes/ce1/А#loop', [
    { t: 'Первая', f: [0], steps: [vid('movies/a.webm'), say('one')] },
    { t: 'Пустая', f: [0], steps: [say('no video')] },
    { t: 'Вторая', f: [0, 1], steps: [vid('movies/b.webm'), say('two')] }]]]);
  await svc.writeScripts('G', path.join(root, 'G'), index, new Map(), { hosted });
  const read = async (key) => JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, key), 'utf8'));
  assert.deepStrictEqual(index.albums[0].scenes, [{ t: 'Первая', f: [0], sum: { l: 1, p: 0, f: 'one', m: 1 } }, { t: 'Вторая', f: [0, 1], sum: { l: 1, p: 0, f: 'two', m: 1 } }]);
  assert.strictEqual(index.albums[0].script, true);
  assert.deepStrictEqual((await read('scenes/ce1/А#loop')).videos, ['movies/a.webm']);
  assert.deepStrictEqual((await read('scenes/ce1/А#loop\n1')).videos, ['movies/b.webm']);
  assert.ok(!fs.existsSync(svc.scriptPath('G', index.scripts, 'scenes/ce1/А#loop\n2')), 'третьего файла нет');
  // Ошибка в сборке сценариев в runBuild не оставляет флагов: проверено в тесте сцен-гостей выше
});

test('галерея: пересборка заново греет игру, которую уже открывали, — склейки с новыми именами не склеиваются на лету', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-rewarm-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=816x624', '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', 'cg_1.png')]);
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), '[null]');
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const warmed = [];
  svc.prewarm = (id, index) => { warmed.push([id, index.albums.length]); };
  const quiet = t.mock.method(console, 'log', () => {});
  // Игру не открывали (прогрева не было) — сборка её не греет
  await svc.runBuild('G', { done: 0, total: 0 });
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(warmed, []);
  // Открывали (прогрев сделан) — после пересборки греем снова, уже по новому оглавлению
  svc.warmed = new Set(['G']);
  await svc.runBuild('G', { done: 0, total: 0 });
  await new Promise((r) => setImmediate(r));
  quiet.mock.restore();
  assert.deepStrictEqual(warmed.map((x) => x[0]), ['G']);
  assert.ok(warmed[0][1] >= 1, 'прогрев получил новое оглавление');
  assert.ok(!svc.warmed.has('G'), 'метка прогрева сброшена: прогрев (настоящий) поставит её сам');
});

test('галерея: склейка сменила адрес после пересборки — новый по составу слоёв (подложили фон, убрали эффект); по одному общему слою, из одного слоя, другому месту и распавшуюся на файлы — нет; прежние переезды — по цепочке', async (t) => {
  const { movedFrames, GalleryService } = require('../src/services/gallery.js');
  const L = (rel, x = 0, y = 0) => ({ rel, x, y, o: 0, zx: 100, zy: 100, op: 255 });
  const before = {
    kiss: [L('kiss'), L('light')],
    rain: [L('rain'), L('light')],
    fx: [L('fx'), L('body'), L('gauge1'), L('gauge2')],
    twin: [L('twin'), L('veil')],
    solo: [L('light')],
    pose: [L('genderD'), L('light')],
    split: [L('man'), L('girl')],
    shift: [L('kiss', 10, 0), L('light')],
    same: [L('same')],
  };
  const after = {
    k2: [{ ...L('bg'), crop: [0, 0, 10, 10] }, L('kiss'), L('light')],
    r3: [L('bg'), L('rain'), L('light'), L('blush')],
    r2: [L('bg'), L('rain'), L('light')],
    b3: [L('body'), L('gauge1'), L('gauge2')],
    g2: [L('gauge1'), L('gauge2')],
    t1: [L('bgA'), L('twin'), L('veil')],
    t2: [L('bgB'), L('twin'), L('veil')],
    other: [L('bg'), L('bird'), L('light')],
    same: [L('same')],
    hidden: [L('bg'), L('man'), L('girl')],
  };
  // hidden — склейка не из оглавления (только в сценарии): на неё сердечко не переводим
  const shown = ['k2', 'r3', 'r2', 'b3', 'g2', 't2', 't1', 'other', 'same'];
  // kiss — подложили фон (обрезка не в счёт); rain — из двух с фоном та, где своих слоёв меньше; fx — убрали эффект: больше общих,
  // чем у одних шкал; twin — поровну, первая в альбомах; pose — общий только свет; shift — те же файлы на другом месте; split — распалась;
  // solo — склейка из одного слоя: свет «весь на месте» в четырёх склейках, но это не тот же кадр
  const one = { kiss: 'k2', rain: 'r2', fx: 'b3', twin: 't2' };
  assert.deepStrictEqual(movedFrames(before, after, shown), one);
  // Прежние переезды: цель снова переехала — к новой, цель жива — как была, цели нет — забыт; вернувшаяся склейка переезда не держит
  const was = { old1: 'kiss', old2: 'gone', old3: 'k2', kiss: 'zzz', same: 'r2' };
  assert.deepStrictEqual(movedFrames(before, after, shown, was), { ...one, old1: 'k2', old3: 'k2' });
  assert.deepStrictEqual(movedFrames(null, after, shown, null), {}, 'первая сборка — переездов нет');

  // Сборка пишет gallery-moved.json до нового gallery-scenes.json; адрес — только если цель в оглавлении; обратно — для снятия сердечка
  const media = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-moved-'));
  t.after(() => fsp.rm(media, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: media, mediaDir: media });
  await fsp.mkdir(path.join(media, 'G'), { recursive: true });
  await fsp.writeFile(svc.scenesPath('G'), JSON.stringify(before));
  await fsp.writeFile(svc.movedPath('G'), JSON.stringify({ old1: 'kiss' }));
  await svc.writeMoved('G', after, [...shown.map((h) => `@cg/${h}`), 'img/pictures/x.png']);
  assert.deepStrictEqual(JSON.parse(await fsp.readFile(svc.movedPath('G'), 'utf8')), { ...one, old1: 'k2' });
  const inIndex = new Set(['@cg/k2', '@cg/b3', '@cg/t2']);
  svc.knows = async (id, rel) => inIndex.has(rel);
  assert.strictEqual(await svc.moved('G', '@cg/kiss'), '@cg/k2');
  assert.strictEqual(await svc.moved('G', '@cg/rub'), null, 'цели в оглавлении нет');
  assert.strictEqual(await svc.moved('G', '@cg/pose'), null);
  assert.strictEqual(await svc.moved('G', 'img/pictures/kiss.png'), null);
  assert.deepStrictEqual((await svc.movedFrom('G', '@cg/k2')).sort(), ['@cg/kiss', '@cg/old1']);
  assert.deepStrictEqual(await svc.movedFrom('G', 'img/pictures/x.png'), []);
  // Прежний адрес сам ещё открывается (кадр сцены вне альбомов): его сердечко — отдельное, вместе с похожим кадром не снимается
  inIndex.add('@cg/kiss');
  assert.deepStrictEqual(await svc.movedFrom('G', '@cg/k2'), ['@cg/old1']);
  // Пересборка тем же кодом: склейки на месте — файл переездов не нужен (цели прежних живы — они бы остались)
  await svc.writeMoved('G', before, Object.keys(before).map((h) => `@cg/${h}`));
  assert.strictEqual(await fsp.access(svc.movedPath('G')).then(() => true, () => false), false);
});

test('галерея: переезды склеек живут через пересборки без изменений и через сборку без склеек (gallery-moved.json не стирается)', async (t) => {
  const { svc, png, put, c, build, game } = await gallerySandbox(t);
  // Как в «прозрачной CG над фоном»: героиня на прозрачном холсте, мужчина-слой, фон во весь экран — сначала событие без фона
  const alpha = (size) => { const b = png(816, 624, size); b[25] = 6; return b; };
  await put('img/pictures/3-0y bg.png', alpha(200000));
  await put('img/pictures/1-0p 1.png', alpha(8000));
  for (const n of ['1-0a 1', '1-0a 2']) await put(`img/pictures/${n}.png`, alpha(200000));
  await put('img/pictures/3-0y smile.png', alpha(8000));
  const box = { '3-0y bg': [1, 1, 0, 0, 1, 1], '1-0a 1': [0.3, 0.5, 0.375, 0.04, 0.94, 1], '1-0a 2': [0.3, 0.5, 0.375, 0.04, 0.94, 1] };
  svc.opaqueShare = async (file) => { const m = box[path.basename(file, '.png')] || [0.1, 0.2, 0.4, 0.4, 0.6, 0.6]; return { share: m[0], cols: m[1], box: m.slice(2) }; };
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const msg = [c(101), c(401, ['…'])];
  const scene = (floor) => fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify(floor === null ? [null] : [null, { id: 1, name: 'Поцелуй', list: [
    ...(floor ? [show(1, '3-0y bg')] : []), show(2, '1-0p 1'), show(3, '1-0a 1'), ...msg, show(3, '1-0a 2'), show(4, '3-0y smile'), ...msg, c(0)] }]));
  const cgs = (index) => index.albums.flatMap((a) => a.files).filter((f) => f.startsWith('@cg/'));
  const moves = () => fsp.readFile(svc.movedPath('G'), 'utf8').then(JSON.parse, () => null);
  await scene(false);
  // Слой-мужчина лежит под героиней: основа частичная, то, что под ней во весь экран подряд, — в кадре (оба кадра — склейки)
  const before = cgs(await build());
  const [old] = before;
  assert.ok(old, 'без фона склейка — героиня с деталью');
  // Подложили фон: склейка с новым адресом, прежний — к ней
  await scene(true);
  const now = cgs(await build());
  assert.ok(!now.includes(old) && now.length === 2, JSON.stringify(now));
  const chain = await moves();
  assert.deepStrictEqual(Object.keys(chain).sort(), before.map((x) => x.slice(4)).sort());
  assert.ok(now.includes(`@cg/${chain[old.slice(4)]}`));
  // Две пересборки подряд без изменений: новых переездов нет, прежний — на месте (его цель жива)
  for (let i = 0; i < 2; i++) {
    await build();
    assert.deepStrictEqual(await moves(), chain, `пересборка ${i + 1}`);
  }
  assert.strictEqual(await svc.moved('G', old), `@cg/${chain[old.slice(4)]}`);
  // Сборка без склеек (разбор сцен сорвался) файл не трогает; следующая — с теми же склейками — ведёт цепочку дальше
  await scene(null);
  assert.deepStrictEqual(cgs(await build()), []);
  assert.deepStrictEqual(await moves(), chain, 'пустая сборка цепочку не стёрла');
  await scene(true);
  await build();
  assert.deepStrictEqual(await moves(), chain);
  assert.strictEqual(await svc.moved('G', old), `@cg/${chain[old.slice(4)]}`);
});

test('галерея: параллельные страницы, которые включает сцена — по переменной (старшая из выполненных), «один раз», счётчик в 99 кадров, звук петли и ожидание движения; кадры сцены те же', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const wait = (n) => c(230, [n]);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const setVar = (v, x) => c(122, [v, v, 0, 0, x]);
  const sw = (s, on) => c(121, [s, s, on ? 0 : 1]);
  const move = (n, op, d, w) => c(232, [n, 0, 0, 0, 0, 0, 100, 100, op, 0, d, w]);
  const se = (name) => c(250, [{ name, volume: 90, pitch: 100, pan: 0 }]);
  const ctxOf = (names, kinds = {}) => ({ names, has: (n) => names.includes(n), movies: [], audio: (k, n) => ({ rel: `audio/${k}/${n}.ogg` }), kind: (n) => kinds[n] || (names.includes(n) ? 'cg' : null) });
  const varC = (id, v) => ({ variableValid: true, variableId: id, variableValue: v });
  const pn = (pics) => pics.map((p) => `${p.n}:${p.name}${p.par ? '*' : ''}`).join(' ');

  // Страница карты по переменной (Clockwork Vale 2: врезка и петля над ней): идёт самая старшая страница из выполненных.
  // Кадры сцены от неё не меняются; под репликами — снимки «врезка + кадр петли», у каждой страницы — клип; в сценарии петля
  // одним шагом anim, а когда сцена кладёт свою картинку на тот же номер, экран — её
  const layers = ['l1', 'l2', 'l3', 'm1', 'm2', 'm3'];
  const ctx = ctxOf(['inset', ...layers, 'end'], Object.fromEntries(layers.map((n) => [n, 'layer'])));
  const loop = (a) => [show(2, `${a}1`), wait(7), show(2, `${a}2`), wait(7), show(2, `${a}3`), wait(7)];
  const pars = { ce: [], maps: new Map([[1, [{ id: 2, pages: [{ c: varC(36, 1), list: loop('l') }, { c: varC(36, 2), list: loop('m') }], ids: ['v36'] }]]]), battle: null };
  const list = [show(1, 'inset'), c(235, [2]), setVar(36, 1), ...line('a'), setVar(36, 2), ...line('b'), setVar(36, 0), show(2, 'end'), ...line('c')];
  const env = { pars, map: 1, ev: 1, self: 'm1e1p0' };
  const a = runList(list, [], ctx);
  const b = runList(list, [], ctx, env);
  assert.deepStrictEqual(b.frames, a.frames, 'кадры сцены — как без страниц');
  assert.deepStrictEqual(runList(list, [], ctx), a, 'без env разбор не меняется');
  assert.deepStrictEqual(b.frames.map((f) => (b.parOf.get(f) || { o: [] }).o.map(pn)), [['1:inset 2:l1*', '1:inset 2:m1*'], []], 'две реплики над одной картинкой — один кадр альбома, снимков у него два');
  assert.deepStrictEqual(b.parClips.map((x) => x.length), [3, 3]);
  assert.deepStrictEqual(b.scenario.filter((x) => x.k === 'anim').map((x) => [x.loop, x.par, x.cells.length, x.d]), [[true, true, 3, [7, 7, 7]], [true, true, 3, [7, 7, 7]]]);
  assert.strictEqual(pn(b.scenario.filter((x) => x.k === 'pics').pop().pics), '1:inset 2:end', 'сцена положила свою картинку на номер страницы — экран её');

  // Перенос на другую карту (201 прямо): идут страницы той карты, а не прежней
  const other = { pars: { ce: [], maps: new Map([[2, [{ id: 5, pages: [{ c: varC(36, 1), list: loop('l') }], ids: ['v36'] }]]]), battle: null }, map: 1, ev: 1, self: 'm1e1p0' };
  const moved = [show(1, 'inset'), setVar(36, 1), ...line('a'), c(201, [0, 2, 0, 0, 0, 0]), ...line('b')];
  assert.strictEqual((runList(moved, [], ctx, other).parClips || []).length, 1, 'страница новой карты идёт');
  assert.strictEqual(runList(moved.filter((x) => x.code !== 201), [], ctx, other).parClips, undefined, 'без переноса — нет');

  // Общее событие «один раз» (выключает свой переключатель, Tidewater Quest): шаг без круга, потом стоит последний кадр; сцена снова
  // включает — снова один раз; стёрла номер — картинка уходит
  const bg = ctxOf(['bg', 'a1', 'a2', 'a3']);
  const once = [show(3, 'a1'), wait(3), show(3, 'a2'), wait(3), show(3, 'a3'), sw(5, false), wait(3)];
  const ces = [null, null, null, { id: 3, trigger: 2, switchId: 5, list: once }];
  const r1 = runList([show(1, 'bg'), sw(5, true), wait(160), ...line('x'), sw(5, true), ...line('y'), c(235, [3]), ...line('z')], ces, bg, { pars: { ce: [{ id: 3, sw: 5, list: once }], maps: new Map(), battle: null }, self: 'ce1' });
  assert.deepStrictEqual(r1.scenario.filter((x) => x.k === 'anim' || x.k === 'pics').map((x) => (x.k === 'anim' ? `anim ${x.loop} ${x.cells.length} ${pn(x.cells[x.cells.length - 1])}` : `pics ${pn(x.pics)}`)),
    ['anim false 3 1:bg 3:a3*', 'anim false 3 1:bg 3:a3*', 'pics 1:bg']);

  // Широкий диапазон («включить переключатели 1–9999») включает страницу так же, как один переключатель
  const wide = runList([show(1, 'bg'), c(121, [1, 9999, 0]), wait(160), ...line('x'), ...line('y')], ces, bg, { pars: { ce: [{ id: 3, sw: 5, list: once }], maps: new Map(), battle: null }, self: 'ce1' });
  assert.strictEqual((wide.parClips || []).length, 1);

  // Сцена гасит картинку, что осталась от выключенной страницы, — она уходит с экрана вместе с командой сцены
  const fade = runList([show(1, 'bg'), sw(5, true), wait(160), ...line('x'), move(3, 0, 10, true), ...line('y')], ces, bg, { pars: { ce: [{ id: 3, sw: 5, list: once }], maps: new Map(), battle: null }, self: 'ce1' });
  assert.strictEqual(fade.scenario.filter((x) => x.k === 'pics').pop().pics.find((p) => p.n === 3).op, 0);

  // Включают страницу и свой переключатель события (только у его же карты и события), и скрипт «$gameSwitches.setValue»
  const selfPage = { c: { selfSwitchValid: true, selfSwitchCh: 'A' }, list: loop('l') };
  const selfEv = { pars: { ce: [], maps: new Map([[1, [{ id: 1, pages: [{ c: null }, selfPage], ids: ['self'] }]]]), battle: null }, map: 1, ev: 1, self: 'm1e1p0' };
  const selfList = [show(1, 'inset'), c(123, ['A', 0]), ...line('a'), ...line('b')];
  assert.strictEqual((runList(selfList, [], ctx, selfEv).parClips || []).length, 1);
  assert.strictEqual(runList(selfList, [], ctx, { ...selfEv, ev: 9, self: 'm1e9p0' }).parClips, undefined, 'чужой личный переключатель страницу не включает');
  const viaScript = runList([show(1, 'inset'), c(355, ['$gameSwitches.setValue(5, true);']), ...line('a'), ...line('b')], ces, ctxOf(['inset', 'a1', 'a2', 'a3']), { pars: { ce: [{ id: 3, sw: 5, list: once }], maps: new Map(), battle: null }, self: 'ce1' });
  assert.strictEqual((viaScript.parClips || []).length, 1);

  // Счётчик кадров длиннее 64 (Ember & Frost: до 137): страница считает до конца и выключает себя — все кадры, один раз
  const names = ['bg', ...Array.from({ length: 99 }, (_, k) => `f/${k + 1}`)];
  const page = [c(355, ['$gameScreen.showPicture(2, "f/" + $gameVariables.value(9), 0, 0, 0, 100, 100, 255, 0);']), wait(5), c(122, [9, 9, 1, 0, 1]),
    c(111, [1, 9, 0, 100, 0]), sw(7, false), c(0, [], 1), c(412)];
  page[4].indent = 1;
  const r2 = runList([show(1, 'bg'), setVar(9, 1), sw(7, true), ...line('x')], [null, { id: 1, trigger: 2, switchId: 7, list: page }], ctxOf(names), { pars: { ce: [{ id: 1, sw: 7, list: page }], maps: new Map(), battle: null }, self: 'ce2' });
  const long = r2.scenario.find((x) => x.k === 'anim');
  assert.deepStrictEqual([long.loop, long.cells.length, pn(long.cells[98])], [false, 99, '1:bg 2:f/99*']);
  // Сцена меняет переменную, от которой зависит страница, — страница считается заново: теперь с 90-го кадра
  const r2b = runList([show(1, 'bg'), setVar(9, 1), sw(7, true), ...line('x'), setVar(9, 90), ...line('y')], [null, { id: 1, trigger: 2, switchId: 7, list: page }], ctxOf(names), { pars: { ce: [{ id: 1, sw: 7, list: page }], maps: new Map(), battle: null }, self: 'ce2' });
  assert.deepStrictEqual(r2b.scenario.filter((x) => x.k === 'anim').map((x) => x.cells.length), [99, 10]);

  // Звук каждого прохода и ожидание движения (WILLOW GLEN): кадр стоит и паузу, и «ждать завершения»; звук — от первого кадра
  const snd = [show(2, 'p1'), se('hit'), wait(10), show(2, 'p2'), move(2, 255, 6, true), wait(10)];
  const r3 = runList([show(1, 'bg'), sw(3, true), ...line('x')], [null, { id: 1, trigger: 2, switchId: 3, list: snd }], ctxOf(['bg', 'p1', 'p2']), { pars: { ce: [{ id: 1, sw: 3, list: snd }], maps: new Map(), battle: null }, self: 'ce9' });
  const loopStep = r3.scenario.find((x) => x.k === 'anim');
  assert.deepStrictEqual(loopStep.d, [10, 16]);
  assert.deepStrictEqual(loopStep.s, [[0, { f: 'audio/se/hit.ogg', vol: 90, pitch: 100, pan: 0 }]]);
});

test('галерея: параллельные страницы — что не анимация сцены (интерфейс, медленный таймер, движение, ветка по неизвестному, реплика, бой без плагина, включение в конце) не включается; картинка сцены — кадр петли или закрыта ею', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const wait = (n) => c(230, [n]);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const sw = (s, on) => c(121, [s, s, on ? 0 : 1]);
  const move = (n, op, d, w) => c(232, [n, 0, 0, 0, 0, 0, 100, 100, op, 0, d, w]);
  const ctxOf = (names, kinds = {}) => ({ names, has: (n) => names.includes(n), movies: [], audio: () => null, kind: (n) => kinds[n] || (names.includes(n) ? 'cg' : null) });
  const pn = (pics) => pics.map((p) => `${p.n}:${p.name}${p.par ? '*' : ''}`).join(' ');

  const run = (page, list, opt = {}) => {
    const ctx = ctxOf(['bg', 'p1', 'p2', 'ui_gauge1', 'ui_gauge2'], { ui_gauge1: 'other', ui_gauge2: 'other' });
    const pars = { ce: [{ id: 1, sw: 3, list: page }], maps: new Map(), battle: opt.battle || null };
    const r = runList(list || [show(1, 'bg'), sw(3, true), ...line('x')], [null, { id: 1, trigger: 2, switchId: 3, list: page }], ctx, { pars, self: 'ce9', battle: !!opt.inBattle });
    return { parOf: r.parOf || null, clips: r.parClips || null, anim: r.scenario.some((x) => x.k === 'anim') };
  };
  const none = { parOf: null, clips: null, anim: false };
  const loop = [show(2, 'p1'), wait(5), show(2, 'p2'), wait(5)];
  assert.notDeepStrictEqual(run(loop), none, 'петля из двух картинок сцены — включается');
  assert.deepStrictEqual(run([show(2, 'ui_gauge1'), wait(5), show(2, 'ui_gauge2'), wait(5)]), none, 'интерфейс — не картинка сцены');
  assert.deepStrictEqual(run([show(2, 'p1'), wait(60), show(2, 'p2'), wait(60)]), none, 'кадр дольше PAR_WAIT — таймер, слайд-шоу');
  assert.deepStrictEqual(run([show(2, 'p1'), move(2, 0, 5, true), move(2, 255, 5, true)]), none, 'одна картинка, меняется только прозрачность');
  assert.deepStrictEqual(run([show(2, 'p1'), wait(5), c(111, [1, 50, 0, 1, 0]), show(2, 'p2', 1), c(0, [], 1), c(412), wait(5)]), none, 'ветка по тому, чего не знаем, с картинками: вторая картинка — как повезёт');
  assert.deepStrictEqual(run([show(2, 'p1'), ...line('page talks'), show(2, 'p2'), wait(5)]), none, 'страница с репликой');
  assert.deepStrictEqual(run(loop, null, { inBattle: true }), none, 'в бою общие события «параллельно» не идут без плагина');
  assert.notDeepStrictEqual(run(loop, null, { inBattle: true, battle: { all: false, ids: new Set([1]), mapOff: new Set() } }), none, 'а с плагином, где оно в списке, — идут');
  assert.deepStrictEqual(run(loop, null, { battle: { all: false, ids: new Set([1]), mapOff: new Set([1]) } }), none, 'плагин держит его только в бою — на карте не идёт');
  assert.deepStrictEqual(run(loop, [show(1, 'bg'), sw(3, true)]), none, 'включено в самом конце — экрана сцены с ним уже нет');

  // Картинка сцены — кадр петли (сцена сама показала первый кадр): снимок альбома — с ней, своего кадра из-за страницы не прибавляется;
  // петля закрыла картинку сцены — снимок и сам кадр сцены (plain)
  const ctx = ctxOf(['bg', 'p1', 'p2', 'x']);
  const page = [show(2, 'p1'), wait(5), show(2, 'p2'), wait(5)];
  const go = (list) => runList(list, [null, { id: 1, trigger: 2, switchId: 3, list: page }], ctx, { pars: { ce: [{ id: 1, sw: 3, list: page }], maps: new Map(), battle: null }, self: 'ce9' });
  assert.strictEqual(go([show(1, 'bg'), show(2, 'p1'), sw(3, true), ...line('x')]).parOf, undefined);
  const hidden = go([show(1, 'bg'), show(2, 'x'), sw(3, true), ...line('x')]);
  const p = hidden.parOf.get(hidden.frames[0]);
  assert.deepStrictEqual([p.o.map(pn), p.plain], [['1:bg 2:p1*'], true]);
});

test('галерея: параллельные страницы — анимация плагина и петля страницы на одном экране дают один шаг anim; analyze не меняет группы, клипы и счёт картинок, снимки — в shots, клип страницы — par', () => {
  const { runList, analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const wait = (n) => c(230, [n]);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const sw = (s, on) => c(121, [s, s, on ? 0 : 1]);
  const ctxOf = (names, kinds = {}) => ({ names, has: (n) => names.includes(n), movies: [], audio: () => null, kind: (n) => kinds[n] || (names.includes(n) ? 'cg' : null) });

  // Лист PictureAnimation из 4 кадров и петля страницы из двух по 10 кадров игры: общий круг — 20 кадров, 4 ячейки
  const page = [show(2, 'p1'), wait(10), show(2, 'p2'), wait(10)];
  const ces = [null, { id: 1, trigger: 2, switchId: 3, list: page }];
  const mix = [c(356, ['PA_INIT 4 5 横']), show(1, 'sheet'), c(356, ['PA_START_LOOP 1']), sw(3, true), ...line('x')];
  const r = runList(mix, ces, ctxOf(['sheet', 'p1', 'p2'], { sheet: 'cg' }), { pars: { ce: [{ id: 1, sw: 3, list: page }], maps: new Map(), battle: null }, self: 'ce9' });
  const anims = r.scenario.filter((x) => x.k === 'anim');
  assert.strictEqual(anims.length, 1);
  assert.deepStrictEqual([anims[0].loop, anims[0].d.reduce((x, y) => x + y, 0), anims[0].cells.length, anims[0].par], [true, 20, 4, true]);

  // analyze: страница карты, включённая сценой, — группа и клипы своих сцен, uses/stills/shown как без неё
  const kinds = { inset: 'cg', end: 'cg', other1: 'cg', l1: 'layer', l2: 'layer', l3: 'layer' };
  const names = Object.keys(kinds);
  const cond = { variableValid: true, variableId: 36, variableValue: 1 };
  const loop = [show(2, 'l1'), wait(7), show(2, 'l2'), wait(7), show(2, 'l3'), wait(7)];
  const pars = { ce: [], maps: new Map([[1, [{ id: 2, pages: [{ c: cond, list: loop }], ids: ['v36'] }]]]), battle: null };
  const sources = [{ id: 'm1e1p0', map: 1, ev: 1, name: 'scene', where: 'Map', list: [show(1, 'inset'), c(122, [36, 36, 0, 0, 1]), ...line('a'), c(122, [36, 36, 0, 0, 0]), c(235, [2]), show(1, 'end'), ...line('b'), show(1, 'other1'), ...line('c')] }];
  const kind = (n) => kinds[n] || null;
  const a = analyze(sources, [], kind, () => false, names, [], () => false, null, {});
  const b = analyze(sources, [], kind, () => false, names, [], () => false, null, { pars });
  const strip = ({ shots, script, ...g }) => g;
  assert.deepStrictEqual(b.groups.map(strip), a.groups.map(strip));
  assert.deepStrictEqual([...b.uses], [...a.uses]);
  assert.deepStrictEqual([...b.stills], [...a.stills]);
  assert.deepStrictEqual([...b.shown], [...a.shown]);
  assert.deepStrictEqual(b.clips.filter((x) => !x.par), a.clips);
  assert.deepStrictEqual(b.groups[0].shots.map(([k, items, plain]) => [k, items.map((x) => x.layers.map((l) => l.name).join('+')), plain]), [[0, ['inset+l1'], false]]);
  assert.strictEqual(b.clips.filter((x) => x.par).length, 1, 'клип страницы поверх сцены — свой, с пометкой par');
  assert.ok(b.groups[0].script.some((x) => x.k === 'anim' && x.par), 'шаг со страницей помечен: сценарий по имени альбома его не считает показом');

  // Страница рисует на номере, где у сцены своя картинка: на кадре видна одна страница — это не врезка поверх сцены, снимка и клипа нет
  const kinds2 = { ...kinds, m1: 'cg', m2: 'cg', m3: 'cg' };
  const loop2 = [show(1, 'm1'), wait(7), show(1, 'm2'), wait(7), show(1, 'm3'), wait(7)];
  const pars2 = { ce: [], maps: new Map([[1, [{ id: 2, pages: [{ c: cond, list: loop2 }], ids: ['v36'] }]]]), battle: null };
  const src2 = [{ ...sources[0], list: [show(1, 'inset'), c(122, [36, 36, 0, 0, 1]), ...line('a'), c(122, [36, 36, 0, 0, 0]), show(1, 'end'), ...line('b'), show(1, 'other1'), ...line('c')] }];
  const d = analyze(src2, [], (n) => kinds2[n] || null, () => false, [...names, 'm1', 'm2', 'm3'], [], () => false, null, { pars: pars2 });
  assert.deepStrictEqual([d.clips.filter((x) => x.par).length, d.groups[0].shots], [0, undefined]);
});

test('галерея: параллельные страницы и ветки-варианты — перенос (201) в чужой ветке не сбивает карту и страницы остальной сцены; перенос по переменным гасит страницу прежней карты', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const wait = (n) => c(230, [n]);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const setVar = (v, x) => c(122, [v, v, 0, 0, x]);
  const ctx = { names: ['inset', 'l1', 'l2', 'l3', 'alt'], has: () => true, movies: [], audio: () => null, kind: (n) => (/^l/.test(n) ? 'layer' : 'cg') };
  const loop = [show(2, 'l1'), wait(7), show(2, 'l2'), wait(7), show(2, 'l3'), wait(7)];
  const pars = { ce: [], maps: new Map([[1, [{ id: 2, pages: [{ c: { variableValid: true, variableId: 36, variableValue: 1 }, list: loop }], ids: ['v36'] }]]]), battle: null };
  const env = { pars, map: 1, ev: 1, self: 'm1e1p0' };
  const choice = (inB) => [show(1, 'inset'), c(102, [['A', 'B']]), c(402, [0, 'A']), show(3, 'alt', 1), c(0, [], 1), c(402, [1, 'B']), show(3, 'alt', 1), ...inB.map((x) => ({ ...x, indent: 1 })), c(0, [], 1), c(404), setVar(36, 1), ...line('a'), ...line('b')];
  const plain = runList(choice([]), [], ctx, env);
  const moved = runList(choice([c(201, [0, 2, 0, 0, 0, 0])]), [], ctx, env);
  assert.strictEqual((plain.parClips || []).length, 1, 'страница главной карты идёт');
  assert.strictEqual((moved.parClips || []).length, 1, 'перенос в другой ветке карту сцены не меняет');
  assert.strictEqual(runList(choice([c(201, [1, 5, 6, 7, 0, 0])]), [], ctx, env).parClips.length, 1, 'перенос по переменным в чужой ветке — тоже');

  // Перенос по переменным в самой сцене: карту не знаем — петля прежней карты под следующим кадром уже не идёт
  const away = (to) => [show(1, 'inset'), setVar(36, 1), ...line('a'), ...(to ? [c(201, [1, 5, 6, 7, 0, 0])] : []), show(1, 'alt'), ...line('b')];
  const steps = (r) => r.scenario.filter((x) => x.k === 'anim' || x.k === 'pics' || x.k === 'say').map((x) => x.k).join();
  assert.strictEqual(steps(runList(away(false), [], ctx, env)), 'anim,say,anim,say', 'без переноса петля идёт и под новой картинкой');
  assert.strictEqual(steps(runList(away(true), [], ctx, env)), 'anim,say,pics,say', 'после ухода по переменным петля прежней карты стоит');
});

test('галерея: параллельные страницы и ExternMessage — переключатели из «:event[n]» в песочнице страницу не включают и места на сцену не тратят; обычное включение после них работает', () => {
  const { expandList } = require('../src/services/galleryExtern.js');
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], extra = {}) => ({ code, indent: 0, parameters, ...extra });
  const names = ['cg2', 'scene_cg1', 'loopa', 'loopb'];
  const kinds = { cg2: 'cg', scene_cg1: 'cg', loopa: 'layer', loopb: 'layer' };
  const ctx = { names, has: (n) => names.includes(n), movies: [], kind: (n) => kinds[String(n).toLowerCase()] || null, audio: (k, n) => (k === 'voice' && n === 'hum' ? { rel: 'audio/voice/hum.ogg', voice: true } : null) };
  const ces = [];
  ces[30] = { id: 30, trigger: 2, switchId: 50, list: [c(231, [5, 'loopA', 0, 0, 0, 0, 100, 100, 255, 0]), c(230, [10]), c(231, [5, 'loopB', 0, 0, 0, 0, 100, 100, 255, 0]), c(230, [10])] };
  // Событие из CSV включает и выключает переключатель страницы 31 раз — дважды: больше PAR_MAX, если считать эти включения
  ces[40] = { id: 40, list: [...Array.from({ length: 31 }, () => [c(121, [50, 50, 0]), c(121, [50, 50, 1])]).flat(), c(356, ['SV_PLAY_VOICE hum'])] };
  const pars = { ce: [{ id: 30, sw: 50, list: ces[30].list }], maps: new Map(), battle: null };
  const em = { get: (k) => ({ a: ':name[Anna,Actor1]\n:event[40]\nhello\n:event[40]\nagain' })[k], lineMax: 4, nameTag: true, mv: true };
  const list = [c(231, [1, 'cg2', 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2]), c(401, [' \\M[a]']), c(230, [30]), c(121, [50, 50, 0]), c(230, [40]),
    c(231, [1, 'scene_cg1', 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2]), c(401, ['end'])];
  const env = { pars, map: 1, ev: 1, self: 'm1e1p0', battle: false };
  const J = (x) => JSON.stringify(x, (k, v) => (v instanceof Map ? [...v] : v));
  const sum = (r) => ({ frames: r.frames.map((f) => `${f.pics.map((p) => p.name).join('+')} w${f.wait}`).join(' | '), parOf: J(r.parOf || null), clips: (r.parClips || []).length, voice: r.scenario.filter((x) => x.k === 'snd' && x.kind === 'voice').length });
  const raw = sum(runList(list, ces, ctx, env));
  const exp = sum(runList(expandList(list, em, {}), ces.map((x) => (x ? { ...x, list: expandList(x.list, em, {}) } : x)), ctx, env));
  assert.ok(raw.clips === 1 && raw.parOf !== 'null', 'страница после выключателя сцены идёт');
  assert.deepStrictEqual({ ...exp, voice: 0 }, { ...raw, voice: 0 }, 'кадры, снимки и клипы — как без разворота');
  assert.strictEqual(exp.voice, 2, 'голос из песочницы — в сценарии, дважды');
});

test('галерея: параллельные страницы в сборке — снимок «врезка + кадр петли» в альбоме события, альбом «…#par», шаг anim с файлами в сценарии', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-par-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  const pics = path.join(game, 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  const ff = (args) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  // Врезка — плотный шум на весь экран (CG); кадры петли — фигура на прозрачном холсте во весь экран (слои)
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=816x624', '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(pics, 'inset.png')]);
  for (const [k, x] of [['l1', 100], ['l2', 300], ['l3', 500]]) ff(['-f', 'lavfi', '-i', 'color=c=blue:s=200x300', '-vf', `noise=alls=60:allf=t,format=rgba,pad=816:624:${x}:200:color=black@0`, '-frames:v', '1', path.join(pics, `${k}.png`)]);
  ff(['-f', 'lavfi', '-i', 'color=c=green:s=816x624', '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(pics, 'after.png')]);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const say = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const cond = (o) => ({ actorId: 1, actorValid: false, itemId: 1, itemValid: false, selfSwitchCh: 'A', selfSwitchValid: false, switch1Id: 1, switch1Valid: false, switch2Id: 1, switch2Valid: false, variableId: 1, variableValid: false, variableValue: 0, ...o });
  const scene = [show(1, 'inset'), c(122, [7, 7, 0, 0, 1]), ...say('one'), ...say('two'), c(122, [7, 7, 0, 0, 0]), c(235, [2]), show(1, 'after'), ...say('three'), c(0)];
  const loop = [show(2, 'l1'), c(230, [7]), show(2, 'l2'), c(230, [7]), show(2, 'l3'), c(230, [7]), c(0)];
  const ev = (id, name, page) => ({ id, name, x: 0, y: 0, pages: [page] });
  const map = { events: [null, ev(1, 'Сцена', { conditions: cond({}), trigger: 3, list: scene }), ev(2, 'Петля', { conditions: cond({ variableValid: true, variableId: 7, variableValue: 1 }), trigger: 4, list: loop })] };
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify(map));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Дом' }]));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const frames = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8'));
  const names = (f) => (f.startsWith('@cg/') ? frames[f.slice(4)].map((l) => l.name).join('+') : path.basename(f, '.png'));
  const byKey = (re) => index.albums.find((a) => re.test(a.key));
  // Альбом события: кадр под репликами — врезка с кадром петли над ней (снимок), потом кадр самой сцены
  const evAlbum = byKey(/^events\//);
  assert.ok(evAlbum, JSON.stringify(index.albums.map((a) => a.key)));
  assert.deepStrictEqual(evAlbum.files.map(names), ['inset+l1', 'after']);
  // Клип страницы поверх сцены — свой альбом, файлы из других альбомов он не забирает
  const par = byKey(/^scenes\/m1e1\/.*#par$/);
  assert.ok(par && par.kind === 'animation' && par.files.length === 3, JSON.stringify(par));
  assert.deepStrictEqual(par.files.map(names), ['inset+l1', 'inset+l2', 'inset+l3']);
  const own = byKey(/^img\/pictures\/l$/);
  assert.deepStrictEqual(own && own.files.map(names), ['l1', 'l2', 'l3'], 'слои страницы остаются в своём альбоме, как без сцены');
  // Сценарий: картинка, потом анимация по кадрам из files (их можно читать), паузы — кадры игры
  const data = JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, evAlbum.key), 'utf8'));
  const anim = data.steps.find((x) => x.k === 'anim');
  assert.ok(anim, JSON.stringify(data.steps));
  assert.deepStrictEqual([anim.f.map((i) => names(data.files[i])), anim.d, anim.loop], [['inset+l1', 'inset+l2', 'inset+l3'], [7, 7, 7], true]);
  assert.strictEqual(anim.par, undefined, 'метка par — внутренняя, в файл не идёт');
  assert.deepStrictEqual(data.steps[data.steps.indexOf(anim) - 1], { k: 'pic', i: anim.f[0] });
  const readable = new Set([...index.albums.flatMap((a) => a.files), ...(index.parts || [])]);
  for (const i of anim.f) assert.ok(readable.has(data.files[i]), data.files[i]);
  const img = await svc.image('G', data.files[anim.f[1]]);
  assert.strictEqual(img.type, 'image/webp');
  const served = await svc.scene('G', evAlbum.key);
  assert.ok(served.steps.some((x) => x.k === 'anim' && x.f.length === 3 && !('par' in x)));
  // Пересборка: ключи альбомов те же (по ним хранятся избранное и «просмотрено»), «#par» не совпадает с обычным альбомом
  const keys = (ix) => ix.albums.map((x) => x.key).sort();
  const again = await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual(keys(again), keys(index), 'ключи при пересборке те же');
  assert.ok(index.albums.filter((x) => /#par$/.test(x.key)).every((x) => !index.albums.some((y) => y !== x && y.key === x.key)));
});

test('галерея: петля страницы — окошко-врезка поверх готовой CG в альбом CG застывшим кадром не идёт; CG, показанная и без страницы, остаётся; стёрли всё — петля в сценарии останавливается', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const erase = (n) => c(235, [n]);
  const wait = (n) => c(230, [n]);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const sw = (s, on) => c(121, [s, s, on ? 0 : 1]);
  // Окошко поцелуя (Dusk River): общее событие «параллельно» по переключателю 5 — кадры k1…k3 на номерах 60, 61 по очереди
  const page = [show(60, 'k1'), wait(3), show(61, 'k2'), erase(60), wait(3), show(60, 'k3'), erase(61), wait(3)];
  const ces = [null, { id: 1, trigger: 2, switchId: 5, list: page }];
  const pars = { ce: [{ id: 1, sw: 5, list: page }], maps: new Map(), battle: null };
  const kinds = { cg1: 'cg', cg2: 'cg', k1: 'cg', k2: 'cg', k3: 'cg', l1: 'layer', l2: 'layer', l3: 'layer' };
  const names = Object.keys(kinds);
  const kind = (n) => kinds[n] || null;
  const inset = (n) => /^k\d$/.test(n);
  // Кадры окошка — холст во весь экран с окном (прозрачные места)
  const window = (n) => /^k\d$/.test(n);
  const run = (list, opts = {}) => analyze([{ id: 'm1e1p0', map: 1, ev: 1, name: 'scene', where: 'Map', list }], ces, kind, opts.partial || window, names, [], () => false, null, { pars: opts.pars || pars, inset });
  const lay = (it) => (it.layers ? it.layers.map((l) => l.name).join('+') : it.name);

  // CG сцены, над ней окошко-врезка, потом окошко стёрли — CG снова одна. В альбоме — чистая CG, петля — в «#par» и в сценарии
  const scene = [show(1, 'cg1'), ...line('a'), sw(5, true), ...line('b'), ...line('c'), sw(5, false), wait(10), ...[60, 61].map(erase), ...line('d'), show(2, 'cg2'), ...line('e')];
  const r = run(scene);
  assert.deepStrictEqual(r.groups[0].finished.map(lay), ['cg1', 'cg2']);
  assert.strictEqual(r.groups[0].shots, undefined, 'застывшего окошка поверх CG в альбоме нет');
  assert.strictEqual(r.clips.filter((x) => x.par).length, 1, 'клип страницы поверх сцены — свой альбом «#par»');
  assert.ok(r.groups[0].script.some((x) => x.k === 'anim' && x.par), 'в сценарии петля играет');
  // Та же CG — фон с прозрачными местами (окно на холсте, вокруг карта): страница её дополняет — снимок, как раньше
  const holed = run(scene, { partial: (n) => n === 'cg1' || window(n) });
  assert.deepStrictEqual(holed.groups[0].shots.map(([k, items, plain]) => [k, items.map(lay), plain]), [[0, ['cg1+k1'], true]]);

  // Слои поверх CG (не врезки) — снимком, как раньше; CG, которую до включения страницы показали и без неё, остаётся рядом (plain)
  const layerPage = [show(60, 'l1'), wait(3), show(60, 'l2'), wait(3), show(60, 'l3'), wait(3)];
  const lp = { ce: [{ id: 1, sw: 5, list: layerPage }], maps: new Map(), battle: null };
  // Та же CG до страницы — другой кадр сцены (между ними cg2): plain и тогда
  const back = [show(1, 'cg1'), ...line('a'), show(1, 'cg2'), ...line('a2'), show(1, 'cg1'), sw(5, true), ...line('b'), ...line('c'), show(1, 'cg2'), ...line('d')];
  const withLayers = analyze([{ id: 'm1e1p0', map: 1, ev: 1, name: 'scene', where: 'Map', list: back }], [null, { id: 1, trigger: 2, switchId: 5, list: layerPage }], kind, window, names, [], () => false, null, { pars: lp, inset });
  assert.deepStrictEqual(withLayers.groups[0].finished.map(lay), ['cg1', 'cg2']);
  assert.deepStrictEqual(withLayers.groups[0].shots.map(([k, items, plain]) => [k, items.map(lay), plain]), [[0, ['cg1+l1'], true], [1, ['cg2+l1'], true]], 'кадры «a» и «a2» без страницы — plain');

  // Сцена стёрла всё, пока шла петля: в сценарии — шаг gone («картинку убрали») перед следующей репликой, а не петля дальше
  const gone = [show(1, 'cg1'), ...line('a'), sw(5, true), ...line('b'), sw(5, false), wait(10), ...[1, 60, 61].map(erase), ...line('c'), ...line('d'), show(2, 'cg2'), ...line('e')];
  const g = run(gone).groups[0].script;
  const at = g.findIndex((x) => x.k === 'say' && x.l[0] === 'c');
  const SCREEN = ['pic', 'anim', 'gone'];
  assert.deepStrictEqual(g.slice(0, at).filter((x) => SCREEN.includes(x.k)).slice(-2).map((x) => x.k), ['anim', 'gone'], JSON.stringify(g.map((x) => x.k)));
  // Так же, когда картинку перед стиранием гасят до нуля (Move Picture к прозрачности 0 с ожиданием) и когда после стирания
  // остался один портрет (не CG, вне склейки): анимации в игре нет. Портрет поверх петли (CG не стирали) петлю не останавливает
  const stopBefore = (list, s) => { const sc = run(list).groups[0].script; const k = sc.findIndex((x) => x.k === 'say' && x.l[0] === s); return sc.slice(0, k).filter((x) => SCREEN.includes(x.k)).pop().k === 'gone'; };
  const fadeOut = c(232, [1, 0, 0, 0, 0, 0, 100, 100, 0, 0, 30, true, 0]);
  assert.ok(stopBefore([show(1, 'cg1'), ...line('a'), sw(5, true), ...line('b'), sw(5, false), wait(10), ...[60, 61].map(erase), fadeOut, erase(1), ...line('c'), show(2, 'cg2'), ...line('e')], 'c'), 'погасили до нуля и стёрли');
  assert.ok(stopBefore([show(1, 'cg1'), ...line('a'), sw(5, true), ...line('b'), sw(5, false), wait(10), show(10, 'face'), ...[1, 60, 61].map(erase), ...line('c'), show(2, 'cg2'), ...line('e')], 'c'), 'остался портрет');
  assert.ok(!stopBefore([show(1, 'cg1'), ...line('a'), sw(5, true), show(10, 'face'), ...line('b'), ...line('c'), sw(5, false), wait(10), ...[60, 61].map(erase), show(2, 'cg2'), ...line('e')], 'c'), 'портрет поверх петли');
  // Неподвижная картинка во всех кадрах анимации (рамка поверх экрана) — не сама анимация: осталась одна она — петля остановилась
  assert.ok(stopBefore([show(1, 'cg1'), show(20, 'l1'), ...line('a'), sw(5, true), ...line('b'), sw(5, false), wait(10), ...[1, 60, 61].map(erase), ...line('c'), show(2, 'cg2'), ...line('e')], 'c'), 'осталась рамка');
  // Вместо анимации сцена показала другой рисунок, которого склейка одна не сложит (слой без основы): в игре экран не пуст —
  // не останавливаем, как раньше
  assert.ok(!stopBefore([show(1, 'cg1'), ...line('a'), sw(5, true), ...line('b'), sw(5, false), wait(10), ...[1, 60, 61].map(erase), show(3, 'l2'), ...line('c'), show(2, 'cg2'), ...line('e')], 'c'), 'новый слой');
  // Выбор «смотреть / пропустить»: петля только в главной ветке, всё стирают после выбора. У пропуска пустого экрана нет, но сцена
  // после выбора та же — меню, как и раньше, плеер проходит молча (e), а не ветками
  const choice = (opts, branches) => [c(102, [opts, -1, 0, 2, 0]), ...branches.flatMap((b, k) => [c(402, [k, opts[k]]), ...b.map((x) => ({ ...x, indent: 1 })), c(0, [], 1)]), c(404)];
  const menu = run([show(1, 'cg1'), ...line('a'), show(2, 'cg2'), ...line('a2'), ...choice(['View', 'Skip'], [[sw(5, true), ...line('kiss'), sw(5, false), wait(10)], []]), ...[1, 2, 60, 61].map(erase), ...line('bye')]).groups[0].script;
  assert.deepStrictEqual(menu.find((x) => x.k === 'choice'), { k: 'choice', o: ['View', 'Skip'], i: 0, e: 1 });
  assert.deepStrictEqual(menu.filter((x) => x.k === 'gone').length, 1, 'петля остановилась перед «bye»');
  // Стёрли в самом конце — сцена кончается картинкой (петлёй), а не приглушённой
  const tail = run([show(1, 'cg1'), ...line('a'), show(2, 'cg2'), ...line('a2'), sw(5, true), ...line('b'), sw(5, false), wait(10), ...[1, 2, 60, 61].map(erase), wait(30)]).groups[0].script;
  assert.ok(tail.some((x) => x.k === 'anim'));
  assert.ok(!tail.some((x) => x.k === 'gone' || (x.k === 'pic' && !x.item)), JSON.stringify(tail));
});

test('галерея: игра убрала картинку, а разговор идёт — шаг gone; без реплики до следующей картинки его нет; та же картинка вернулась — снова шагом', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, op = 255) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0]);
  const move = (n, op) => c(232, [n, 0, 0, 0, 0, 0, 100, 100, op, 0, 30, true, 0]);
  const erase = (n) => c(235, [n]);
  const wait = (n) => c(230, [n]);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const kinds = { cg1: 'cg', cg2: 'cg', cg3: 'cg', eff: 'layer', face: 'portrait', place: 'backdrop' };
  const names = Object.keys(kinds);
  const run = (list) => analyze([{ id: 'm1e1p0', map: 1, ev: 1, name: 'scene', where: 'Map', list }], [], (n) => kinds[n] || null, () => false, names).groups[0].script;
  const sh = (list) => list.map((x) => (x.k === 'pic' ? `P(${x.item.layers ? x.item.layers.map((l) => l.name).join('+') : x.item.name})` : x.k === 'say' ? x.l[0] : x.k)).filter((x) => x !== 'wait').join(' ');
  const scene = (...mid) => sh(run([show(1, 'cg1'), ...line('a'), ...mid, show(1, 'cg2'), ...line('z')]));

  assert.strictEqual(scene(erase(1), ...line('b'), ...line('c')), 'P(cg1) a gone b c P(cg2) z');
  // Погасили до нуля — тоже убрали
  assert.strictEqual(scene(move(1, 0), ...line('b')), 'P(cg1) a gone b P(cg2) z');
  // Смена картинки через пустой экран, без слов между ними, — не шаг: экран мигнул бы посреди сцены
  assert.strictEqual(scene(erase(1), wait(30)), 'P(cg1) a P(cg2) z');
  // В самом конце — тоже: сцена кончается картинкой
  assert.strictEqual(sh(run([show(1, 'cg1'), ...line('a'), show(1, 'cg2'), ...line('b'), erase(1), wait(30)])), 'P(cg1) a P(cg2) b');
  // Вернулась та же картинка — яркость возвращает шаг pic; вернулась, а под пустым экраном не говорили, — шагов нет
  assert.strictEqual(scene(erase(1), ...line('b'), show(1, 'cg1'), ...line('c')), 'P(cg1) a gone b P(cg1) c P(cg2) z');
  assert.strictEqual(scene(erase(1), wait(30), show(1, 'cg1'), ...line('c')), 'P(cg1) a c P(cg2) z');
  // Остались портрет или фон места: картинки сцены в игре всё равно нет
  assert.strictEqual(scene(show(9, 'face'), erase(1), ...line('b')), 'P(cg1) a gone b P(cg2) z');
  assert.strictEqual(scene(show(9, 'place'), erase(1), ...line('b')), 'P(cg1) a gone b P(cg2) z');
  // Картинка на экране есть, только показать её мы не можем, — это не «убрали»: слой без основы, картинка без файла, имя из
  // переменной, которой мы не знаем
  assert.strictEqual(scene(show(9, 'eff'), erase(1), ...line('b')), 'P(cg1) a b P(cg2+eff) z');
  assert.strictEqual(scene(show(9, 'nofile'), erase(1), ...line('b')), 'P(cg1) a b P(cg2) z');
  assert.strictEqual(scene(show(9, '\\v[7]'), erase(1), ...line('b')), 'P(cg1) a b P(cg2) z');
  // «Если» по неизвестному условию убрало картинку и кончило событие: дальше игра идёт, только если этой ветки не было
  const cut = (...inner) => [c(111, [1, 5, 0, 1, 0]), ...inner.map((x) => ({ ...x, indent: 1 })), c(0, [], 1), c(412)];
  assert.strictEqual(scene(...cut(...line('x'), erase(1), c(115)), ...line('b')), 'P(cg1) a x b P(cg2) z');
  assert.strictEqual(scene(...cut(erase(1), ...line('x'), c(115)), ...line('b')), 'P(cg1) a gone x P(cg1) b P(cg2) z');
  // Команда «Движение картинки» без длительности (битая) картинку в игре не гасит
  assert.strictEqual(scene(c(232, [1, 0, 0, 0, 0, 100, 100, 0, 0, 60, false]), ...line('b')), 'P(cg1) a b P(cg2) z');
});

test('галерея: шаг gone — серая пелена, что лежит под сценами по всей игре, и модель говорящего не считаются картинкой сцены', () => {
  const { analyze, scriptOf } = require('../src/services/galleryScenes.js');
  const P = (n, name) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const say = (s) => ({ k: 'say', l: [s] });
  const str = (script) => script.map((x) => (x.k === 'pic' ? `P(${x.item.layers ? x.item.layers.map((l) => l.name).join('+') : x.item.name})` : x.k === 'say' ? x.l[0] : x.k)).join(' ');
  const under = (uses, verdict) => {
    const info = Object.assign((nm) => (nm === 'cg1' ? { kind: 'cg', uses: 1 } : { kind: 'layer', uses }), { figure: () => verdict, figAsk: new Set() });
    return str(scriptOf([{ k: 'pics', pics: [P(1, 'veil'), P(2, 'cg1')] }, say('a'), { k: 'pics', pics: [P(1, 'veil')] }, say('b')], info, false).script);
  };
  assert.strictEqual(under(40, 'junk'), 'P(cg1) a gone b');
  assert.strictEqual(under(2, 'junk'), 'P(cg1) a b', 'деталь самой сцены: рисунок на экране есть, просто мы его не сложили');
  assert.strictEqual(under(40, 'ok'), 'P(cg1) a b', 'во многих событиях, но это рисунок, а не пелена');
  assert.strictEqual(under(40, null), 'P(cg1) a b', 'замера нет — как раньше');
  // Портрет говорящего и его модель (она в двадцати событиях) остались одни; модель, что бывает лишь в трёх, — сцена, и картинку не гасим
  const { c, say: line, iface, l2d } = l2dHelpers();
  const pic = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const scene = (i) => ({ id: `ce${10 + i}`, name: `С ${i}`, where: '', list: [pic(1, `cg${i}a`), ...line('1'), pic(1, `cg${i}b`), ...line('2'), c(235, [1]), pic(9, 'face'), iface('show', { modelName: 'ピア' }), ...line('3')] });
  const last = (n) => {
    const list = Array.from({ length: n }, (_, i) => scene(i));
    const names = ['face', ...list.flatMap((_, i) => [`cg${i}a`, `cg${i}b`])];
    return new Set(analyze(list, [], (nm) => (nm === 'face' ? 'portrait' : 'cg'), () => false, names, [], () => false, () => null, { spine: { sets: [], l2d, sources: [] } }).groups.map((g) => str(g.script.filter((x) => x.k !== 'l2d')).replace(/cg\d+/g, 'cg')));
  };
  assert.deepStrictEqual([...last(20)], ['P(cga) 1 P(cgb) 2 gone 3']);
  assert.deepStrictEqual([...last(3)], ['P(cga) 1 P(cgb) 2 3']);
});

test('галерея: шаг gone — модель сцены не темнеет вместе с убранной картинкой: вышла на экран — картинка снова в полную силу, ушла — снова gone', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const { c, say, iface, l2d } = l2dHelpers();
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const [erase, on, off] = [c(235, [1]), iface('show', { modelName: 'ピア' }), iface('hide', { modelName: 'ピア' })];
  const others = Array.from({ length: 10 }, (_, i) => ({ id: `ce${50 + i}`, name: `С ${i}`, where: '', list: [show(9, 'veil'), show(1, `o${i}`), ...say('1'), show(1, `p${i}`), ...say('2')] }));
  const scene = (...mid) => analyze([{ id: 'm1e1p0', map: 1, ev: 1, name: 'scene', where: 'Map', list: [show(1, 'cg1'), ...say('a'), show(1, 'cg2'), ...say('b'), ...mid] }, ...others], [], (n) => (n === 'veil' ? 'layer' : 'cg'), () => false,
    ['cg1', 'cg2', 'cg3', 'veil', ...others.flatMap((_, i) => [`o${i}`, `p${i}`])], [], () => false, () => null, { figure: (n) => (n === 'veil' ? 'junk' : 'ok'), spine: { sets: [], l2d, sources: [] } })
    .groups.find((g) => g.id === 'm1e1p0').script.slice(4).map((x) => (x.k === 'pic' ? `P(${x.item.name || x.item.layers.map((l) => l.name).join('+')})${x.again ? '*' : ''}` : x.k === 'say' ? x.l[0] : x.k === 'l2d' ? (x.off ? 'off' : 'on') : x.k)).filter((x) => x !== 'wait').join(' ');
  // Под моделью осталась одна пелена: пустым экран не считаем (на экране модель), и картинку без имени — тоже
  assert.strictEqual(scene(show(9, 'veil'), erase, on, ...say('c')), 'on c');
  assert.strictEqual(scene(show(9, 'veil'), show(3, '\\v[7]'), erase, ...say('c')), 'c');
  // Модель вышла после паузы или реплики
  assert.strictEqual(scene(erase, c(230, [30]), on, ...say('c'), off, show(1, 'cg3'), ...say('d')), 'on c P(cg3) off d');
  assert.strictEqual(scene(erase, ...say('c'), on, ...say('d'), off, ...say('e'), show(1, 'cg3'), ...say('f')), 'gone c P(cg2)* on d off gone e P(cg3) f');
});

test('галерея: шаг gone и ветки выбора — у каждого варианта свой; под роликом — по-прежнему «картинки нет»', () => {
  const { scriptOf } = require('../src/services/galleryScenes.js');
  const info = (nm) => (/^cg/.test(nm) ? { kind: 'cg', uses: 1 } : /^fill/.test(nm) ? { kind: 'layer', uses: 1, flat: [0, 0, 0] } : null);
  const P = (n, name, op = 255) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op });
  const pics = (...list) => ({ k: 'pics', pics: list });
  const say = (s) => ({ k: 'say', l: [s] });
  const gone = { k: 'gone' };
  const back = { k: 'back' };
  const str = (script) => script.map((x) => (x.k === 'pic' ? `P(${x.item ? x.item.name : ''})` : x.k === 'say' ? x.l[0] : x.k === 'vid' ? `V${x.v.length}` : x.k)).join(' ');
  const sh = (steps) => str(scriptOf(steps, info, false).script);
  // Экран залит одним цветом поверх картинки — её не видно
  assert.strictEqual(sh([pics(P(1, 'cg1')), say('a'), pics(P(1, 'cg1'), P(9, 'fill')), say('b')]), 'P(cg1) a gone b');
  // Метки экрана gone и back сами в сценарий не идут: до первой картинки приглушать нечего
  assert.strictEqual(sh([gone, say('a'), pics(P(1, 'cg1')), say('b'), gone, gone, say('c'), back, back, say('d')]), 'a P(cg1) b gone c P(cg1) d');
  // Ветка: картинку убрал только второй вариант
  const opt = { k: 'opt', c: 'q', n: 1 };
  const join = { k: 'join', c: 'q' };
  const route = (...tail) => str(scriptOf([pics(P(1, 'cg1')), say('a'), { k: 'choice', o: ['1', '2'], i: 0, c: 'q', alts: [{ n: 1, scenario: [pics(P(1, 'cg1')), say('a'), opt, say('x'), gone, say('y'), join, ...tail] }] }, say('m'), join, ...tail.filter((x) => x !== back)], info, false).script.find((x) => x.k === 'choice').routes[0].script);
  assert.strictEqual(route(say('t')), 'P(cg1) a opt x gone y join t');
  // Ветка убрала, а вернула уже сцена после выбора: в общем хвосте шага «вернулась» нет, и ветку не приглушаем вовсе
  assert.strictEqual(route(back, say('t')), 'P(cg1) a opt x y join t');
  // Под роликом на пустом экране картинки нет совсем, а когда ролик ушёл, прежняя картинка встаёт приглушённой: её игра убрала
  const v = { k: 'vid', v: [{ s: 'p3', f: 'movies/a.webm', loop: true }] };
  assert.strictEqual(sh([pics(P(1, 'cg1')), v, say('a'), pics(), say('b'), { k: 'vid', v: [] }, say('c')]), 'P(cg1) V1 a P() b V0 P(cg1) gone c');
});

test('галерея: движение картинки (232 с длительностью) — поле mv у готового кадра: откуда, за сколько и с какой плавностью; показываем только то, что плеер держит целиком', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, { x = 0, y = 0, z = 100, op = 255 } = {}) => c(231, [n, name, 0, 0, x, y, z, z, op, 0]);
  const move = (n, d, { x = 0, y = 0, z = 100, op = 255, wait = true, e = 0 } = {}) => c(232, [n, 0, 0, 0, x, y, z, z, op, 0, d, wait, e]);
  const wait = (n) => c(230, [n]);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const kinds = { cg1: 'cg', cg2: 'cg', end: 'cg', wide: 'cg', near: 'cg', eff: 'layer', face: 'portrait', black: 'layer' };
  const sizes = { cg1: [800, 600], black: [800, 600], cg2: [800, 600], end: [800, 600], wide: [1600, 600], near: [808, 606], eff: [200, 200], face: [200, 200] };
  const names = Object.keys(kinds);
  const opts = { screen: { w: 800, h: 600 }, sizeOf: (n) => (sizes[n] ? { w: sizes[n][0], h: sizes[n][1] } : null) };
  // Конец у всех сцен общий (вторая картинка и реплика), его шаги не смотрим
  const tail = [...[1, 2, 9].map((n) => c(235, [n])), show(50, 'end'), ...line('z')];
  const run = (list) => {
    const { script } = analyze([{ id: 'm1e1p0', map: 1, ev: 1, name: 'scene', where: 'Map', list: [...list, ...tail] }], [], (n) => kinds[n] || null, () => false, names, null, (n) => (n === 'black' ? [0, 0, 0] : false), null, opts).groups[0];
    return script.slice(0, script.findIndex((x) => x.k === 'pic' && x.item.name === 'end'));
  };
  // Шаги с движением: какая картинка и mv
  const mv = (...list) => run(list).flatMap((x) => (x.k === 'pic' ? [[x.item.layers ? x.item.layers.map((l) => l.name).join('+') : x.item.name, x.mv]] : x.k === 'gone' ? [['gone', x.d]] : []));

  // Проявление и уход: прежний кадр растворяется в новом столько же кадров игры; пустой экран до первой картинки — то же
  assert.deepStrictEqual(mv(show(1, 'cg1', { op: 0 }), move(1, 40), ...line('a')), [['cg1', { d: 40 }]]);
  assert.deepStrictEqual(mv(show(1, 'cg1'), ...line('a'), show(2, 'cg2', { op: 0 }), move(2, 30, { e: 2 }), ...line('b')), [['cg1', undefined], ['cg2', { d: 30, e: 2 }]]);
  assert.deepStrictEqual(mv(show(1, 'cg1'), show(2, 'cg2'), ...line('a'), move(2, 30, { op: 0 }), ...line('b')), [['cg2', undefined], ['cg1', { d: 30 }]]);
  // Без ожидания движение идёт под репликой — поле то же, паузы нет
  assert.deepStrictEqual(run([show(1, 'cg1', { op: 0 }), move(1, 40, { wait: false }), ...line('a')]).map((x) => x.k), ['pic', 'say']);
  // Погасла совсем — готового кадра нет, прежняя темнеет за то же время
  assert.deepStrictEqual(mv(show(1, 'cg1'), ...line('a'), move(1, 50, { op: 0 }), ...line('b')), [['cg1', undefined], ['gone', 50]]);
  // Одноцветный лист поверх сцены: накрыл — темнеет столько же, открыл — кадр проявляется
  assert.deepStrictEqual(mv(show(1, 'cg1'), show(9, 'black', { op: 0 }), ...line('a'), move(9, 45), ...line('b'), move(9, 35, { op: 0 }), ...line('c')), [['cg1', undefined], ['gone', 45], ['cg1', { d: 35 }]]);
  // Готовый кадр от движения не зависит: шаги без mv — те же, что у мгновенной смены
  const bare = (list) => JSON.stringify(run(list).filter((x) => x.k !== 'wait').map(({ mv: _, ...x }) => x));
  assert.strictEqual(bare([show(1, 'cg1', { x: 80 }), move(1, 60), ...line('a')]), bare([show(1, 'cg1'), ...line('a')]));

  // Едет целая картинка, и кончает на месте: at — доли готового кадра
  assert.deepStrictEqual(mv(show(1, 'cg1', { x: 80, y: -60 }), move(1, 60, { e: 1 }), ...line('a')), [['cg1', { d: 60, e: 1, at: [0.1, -0.1, 1, 1] }]]);
  assert.deepStrictEqual(mv(show(1, 'cg1', { x: 80, op: 0 }), move(1, 60), ...line('a')), [['cg1', { d: 60, at: [0.1, 0, 1, 1], o: 0 }]]);
  // Файл чуть больше экрана плеер вписывает целиком: место — от его собственного размера
  assert.deepStrictEqual(mv(show(1, 'near', { y: -60.6 }), move(1, 10), ...line('a')), [['near', { d: 10, at: [0, -0.1, 1, 1] }]]);
  // Туда и обратно до реплики — оба хода, у первого есть конец (to); под репликой картинка — готовый кадр, поэтому наезд, что так и
  // остался, не показываем: она скакнула бы назад
  const there = [show(1, 'cg1'), ...line('a'), move(1, 20, { x: -400, y: -300, z: 200 })];
  assert.deepStrictEqual(mv(...there, wait(10), move(1, 30), ...line('b')).slice(1), [['cg1', { d: 20, at: [0, 0, 1, 1], to: [-0.5, -0.5, 2, 2] }], ['cg1', { d: 30, at: [-0.5, -0.5, 2, 2] }]]);
  assert.deepStrictEqual(mv(...there, ...line('b'), move(1, 30), ...line('c')).map(([, m]) => m), [undefined, undefined, undefined]);
  // Широкая картинка в плеере стоит целиком, а в игре видна часть — ход по ней не показать
  assert.deepStrictEqual(mv(show(1, 'wide'), move(1, 60, { x: -800 }), ...line('a')), [['wide', undefined]]);

  // Слои: едет один из двух — готовый кадр сразу; едут все одинаково — весь кадр, под ним прежний
  const two = [show(1, 'cg1'), show(2, 'eff', { x: 100, y: 100 }), ...line('a')];
  assert.deepStrictEqual(mv(...two, move(2, 60, { x: 200, y: 100 }), ...line('b'))[1], ['cg1+eff', undefined]);
  assert.deepStrictEqual(mv(...two, move(1, 60, { x: -40, wait: false }), move(2, 60, { x: 60, y: 100 }), ...line('b'))[1], ['cg1+eff', { d: 60, at: [0.05, 0, 1, 1], u: true }]);
  // Проявляется слой поверх картинки — растворение; сдвинулось то, чего в кадре нет (собеседник), — ничего
  assert.deepStrictEqual(mv(show(1, 'cg1'), show(2, 'eff', { op: 0 }), ...line('a'), move(2, 25), ...line('b'))[1], ['cg1+eff', { d: 25 }]);
  assert.ok(mv(show(1, 'cg1'), show(9, 'face'), ...line('a'), move(9, 25, { x: 50 }), ...line('b')).every(([, m]) => m === undefined));

  // Прежнее движение не кончилось — новое начинается с полпути, как в движке; к реплике движения кончились
  assert.deepStrictEqual(mv(show(1, 'cg1', { x: 80 }), move(1, 40, { x: -80, wait: false }), wait(10), move(1, 10), ...line('a')), [['cg1', { d: 40, at: [0.1, 0, 1, 1], to: [-0.1, 0, 1, 1] }], ['cg1', { d: 10, at: [0.05, 0, 1, 1] }]]);
  assert.deepStrictEqual(mv(show(1, 'cg1', { x: 80 }), move(1, 600, { wait: false }), ...line('a'), show(2, 'eff'), ...line('b')).map(([, m]) => m), [{ d: 600, at: [0.1, 0, 1, 1] }, undefined]);

  // Ход начался в главной ветке выбора, а кончился после него: у другого варианта его начала нет — хода нет, а ветки на месте
  const deep = (list) => list.map((x) => ({ ...x, indent: 1 }));
  const fork = run([show(1, 'cg1'), ...line('a'), c(102, [['1', '2'], 1, 0, 2, 0]), c(402, [0, '1']), ...deep([...line('b'), move(1, 20, { x: -400, z: 200 })]),
    c(402, [1, '2']), ...deep([show(1, 'cg2'), ...line('c'), show(1, 'cg1')]), c(404), move(1, 30), ...line('d')]);
  assert.deepStrictEqual(fork.find((x) => x.k === 'choice').routes?.map((r) => r.n), [1]);
  assert.ok(fork.every((x) => !x.mv));
});

test('галерея: движение картинки в файле сценария — полем у шага pic; та же картинка поехала сразу — у него же, лишнего шага нет', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-move-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, 'media') });
  const index = { builtAt: 9, albums: [{ key: 'events/0/Сцена', kind: 'cg', files: ['a.png', 'b.png'] }], parts: [] };
  const say = { k: 'say', l: ['hi'] };
  await svc.writeScripts('G', path.join(root, 'G'), index, new Map([['events/0/Сцена', [{ k: 'pic', f: 'a.png' }, { k: 'pic', f: 'a.png', mv: { d: 9 } }, say, { k: 'pic', f: 'b.png', mv: { d: 5 } }, say]]]));
  const { steps } = JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, 'events/0/Сцена'), 'utf8'));
  assert.deepStrictEqual(steps.filter((x) => x.k !== 'say'), [{ k: 'pic', i: 0, mv: { d: 9 } }, { k: 'pic', i: 1, mv: { d: 5 } }]);
});

test('галерея: шаг gone в файле сценария — только когда есть что приглушить; после него та же картинка снова шагом', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-gone-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, 'media') });
  const index = { builtAt: 9, albums: [{ key: 'events/0/Сцена', kind: 'cg', files: ['a.png', 'b.png'] }], parts: [] };
  const say = { k: 'say', l: ['hi'] };
  const gone = { k: 'gone' };
  const a = { k: 'pic', f: 'a.png', again: true };
  const anim = { k: 'anim', f: ['a.png', 'b.png'], d: [3, 3], loop: true };
  await svc.writeScripts('G', path.join(root, 'G'), index, new Map([['events/0/Сцена', [gone, say, a, say, gone, gone, say, a, say, anim, say, gone, say, anim, say, { k: 'pic', none: true }, gone, say]]]));
  const { steps } = JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, 'events/0/Сцена'), 'utf8'));
  assert.deepStrictEqual(steps.filter((x) => x.k !== 'say').map((x) => (x.k === 'pic' ? `pic${x.i}${x.again ? '+' : ''}` : x.k)), ['pic0+', 'gone', 'pic0+', 'anim', 'gone', 'pic0', 'anim', 'pic-1']);
});

test('галерея: окошко-петля общего события в сборке — CG сцены чистая, петля в «#par» и в сценарии; альбом-кадр петли без реплик сценой не становится', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-kiss-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const game = path.join(root, 'G');
  const pics = path.join(game, 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.mkdir(path.join(game, 'audio', 'bgs'), { recursive: true });
  const ff = (args) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  for (const [n, c] of [['room', 'red'], ['bath', 'green']]) ff(['-f', 'lavfi', '-i', `color=c=${c}:s=816x624`, '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(pics, `${n}.png`)]);
  // Окошко поцелуя: сплошное окно 480×240 вверху посередине на прозрачном холсте во весь экран, кадры k1…k4
  for (let k = 1; k <= 12; k++) ff(['-f', 'lavfi', '-i', 'color=c=blue:s=480x240', '-vf', `noise=alls=${8 * k}:allf=t,format=rgba,pad=816:624:168:0:color=black@0`, '-frames:v', '1', path.join(pics, `k${k}.png`)]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', path.join(game, 'audio', 'bgs', 'kiss.ogg')]);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, op = 255, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0], indent);
  const erase = (n, indent = 0) => c(235, [n], indent);
  const wait = (n, indent = 0) => c(230, [n], indent);
  const say = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const sw = (s, on) => c(121, [s, s, on ? 0 : 1]);
  // Как у Dusk River: окно проявляется на 82, кадры заранее на 61…64 прозрачными, первый кадр — на 60, дальше по кругу
  // «показать следующий номер, стереть прошлый»
  // Окошко поцелуя (общее событие ■キス у Dusk River): проявление на 82, кадры 1…12…2 заранее прозрачными на 61…82, первый кадр
  // на 60, дальше по кругу «показать следующий номер, стереть прошлый» по 3 кадра игры (паузу зовёт общее событие); после
  // последнего кадра паузы нет — он остаётся кадром события вне петли (альбом CG события из одного кадра петли)
  const order = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
  const loop = [c(112), ...order.flatMap((k, i) => [show(61 + i, `k${k}`, 255, 1), erase(i ? 60 + i : 82, 1), ...(i < order.length - 1 ? [c(117, [3], 1)] : [])]), c(0, [], 1), c(413)];
  const kiss = [show(82, 'k1', 0), c(232, [82, 0, 0, 0, 0, 0, 100, 100, 255, 0, 30, true]), c(245, [{ name: 'kiss', volume: 80, pitch: 100, pan: 0 }]), wait(2),
    ...order.map((k, i) => show(61 + i, `k${k}`, 0)), show(60, 'k1'), ...loop, c(0)];
  const clear = [...Array.from({ length: 24 }, (_, i) => erase(60 + i)), c(0)];
  const scene = [show(1, 'room'), ...say('one'), sw(5, true), ...say('two'), ...say('three'), sw(5, false), wait(10), c(117, [2]), show(2, 'bath'), ...say('four'),
    sw(5, true), ...say('five'), sw(5, false), wait(10), c(117, [2]), erase(1), erase(2), ...say('six'), ...say('seven'), c(0)];
  const cond = { actorId: 1, actorValid: false, itemId: 1, itemValid: false, selfSwitchCh: 'A', selfSwitchValid: false, switch1Id: 1, switch1Valid: false, switch2Id: 1, switch2Valid: false, variableId: 1, variableValid: false, variableValue: 0 };
  const map = { events: [null, { id: 1, name: 'Сцена', x: 0, y: 0, pages: [{ conditions: cond, trigger: 3, list: scene }] }] };
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify(map));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Дом' }]));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: '■キス', trigger: 2, switchId: 5, list: kiss }, { id: 2, name: '■消去', trigger: 0, switchId: 1, list: clear }, { id: 3, name: '■待ち時間', trigger: 0, switchId: 1, list: [wait(3), c(0)] }]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const frames = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8'));
  const names = (f) => (f.startsWith('@cg/') ? frames[f.slice(4)].map((l) => l.name).join('+') : path.basename(f, '.png'));
  const byKey = (re) => index.albums.find((a) => re.test(a.key));
  // Альбом сцены: чистые CG, без застывшего окошка поверх
  const evAlbum = byKey(/^events\/.*Сцена$/);
  assert.ok(evAlbum, JSON.stringify(index.albums.map((a) => a.key)));
  assert.deepStrictEqual(evAlbum.files.map(names), ['room', 'bath']);
  // Петля поверх сцены — в своём альбоме, с первого кадра окошка, без сырого холста
  const par = byKey(/^scenes\/m1e1\/.*#par$/);
  assert.ok(par && par.anim, JSON.stringify(index.albums.map((a) => a.key)));
  assert.deepStrictEqual([par.files.length, names(par.files[0]), names(par.files[12])], [24, 'room+k1+k1', 'bath+k1+k1']);
  // Само общее событие: его альбом CG — один кадр петли, реплик нет — не сцена (строки в «Сценах» и сценария нет)
  const own = index.albums.find((a) => a.ev === 'ce1' && a.kind === 'cg');
  assert.ok(own, JSON.stringify(index.albums.map((a) => [a.key, a.ev])));
  assert.deepStrictEqual([own.files.map(names), !!own.script], [['k1+k2'], false]);
  assert.ok(!index.albums.some((a) => a.script && a.sum && !a.sum.l), 'сцен без реплик нет');
  // Сценарий сцены: петля играет поверх каждой CG (22 кадра по 3), а когда сцена стёрла всё — шаг gone до следующей реплики
  const data = JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, evAlbum.key), 'utf8'));
  const seen = data.steps.filter((x) => ['pic', 'anim', 'gone', 'say'].includes(x.k)).map((x) => (x.k === 'pic' ? `pic ${x.i >= 0 ? names(data.files[x.i]) : -1}` : x.k === 'anim' ? `anim ${x.f.length} ${x.loop}` : x.k === 'gone' ? 'gone' : x.l[0]));
  assert.deepStrictEqual(seen, ['pic room', 'one', 'pic room+k1+k1', 'anim 22 true', 'two', 'three', 'pic bath', 'four', 'pic bath+k1+k1', 'anim 22 true', 'five', 'gone', 'six', 'seven']);
  // Кадр за кадром по 3 кадра игры; последний (номер 82 перед новым кругом) игра стирает в тот же миг — у нас кадр игры
  assert.ok(data.steps.filter((x) => x.k === 'anim').every((x) => x.d.slice(0, -1).every((d) => d === 3) && x.d[x.d.length - 1] === 1));

  // То же общее событие, но под окошком ещё и голос без текста (audio/se/voice): голос есть только в сценарии — альбом-кадр
  // петли сценарий сохраняет
  await fsp.mkdir(path.join(game, 'audio', 'se', 'voice'), { recursive: true });
  ff(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', path.join(game, 'audio', 'se', 'voice', 'sigh.ogg')]);
  const ceFile = path.join(game, 'data', 'CommonEvents.json');
  const ce = JSON.parse(await fsp.readFile(ceFile, 'utf8'));
  ce[1].list = [...kiss.slice(0, 3), c(250, [{ name: 'voice/sigh', volume: 90, pitch: 100, pan: 0 }]), ...kiss.slice(3)];
  await fsp.writeFile(ceFile, JSON.stringify(ce));
  const quiet2 = t.mock.method(console, 'log', () => {});
  const voiced = await svc.runBuild('G', { done: 0, total: 0 });
  quiet2.mock.restore();
  const own2 = voiced.albums.find((a) => a.ev === 'ce1' && a.kind === 'cg');
  assert.ok(own2 && own2.script && own2.sum && own2.sum.v === 1 && !own2.sum.l, JSON.stringify(own2));
});

test('галерея: параллельные страницы — картинки страницы, что одни на экране сцены, сцена «от себя» не показывает: альбом страницы по имени она не занимает', () => {
  const { analyze, shownItems } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const names = ['inset', 'end', 'm1', 'm2', 'm3'];
  const loop = [show(2, 'm1'), c(230, [7]), show(2, 'm2'), c(230, [7]), show(2, 'm3'), c(230, [7])];
  const pars = { ce: [], maps: new Map([[1, [{ id: 2, pages: [{ c: { variableValid: true, variableId: 36, variableValue: 1 }, list: loop }], ids: ['v36'] }]]]), battle: null };
  // Сцена показывает свою картинку, стирает её и включает страницу: на экране — только кадры страницы (сплошные CG, целые файлы)
  const sources = [{ id: 'm1e1p0', map: 1, ev: 1, name: 'scene', where: 'Map', list: [show(1, 'inset'), ...line('a'), c(235, [1]), c(122, [36, 36, 0, 0, 1]), ...line('b'), c(122, [36, 36, 0, 0, 0]), c(235, [2]), show(1, 'end'), ...line('c')] }];
  const { groups } = analyze(sources, [], (n) => (names.includes(n) ? 'cg' : null), () => false, names, [], () => false, null, { pars });
  const script = groups[0].script;
  const step = script.find((x) => x.k === 'anim');
  assert.ok(step && step.par && step.items.every((it) => /^m\d$/.test(it.name)), JSON.stringify(step));
  assert.deepStrictEqual(script.flatMap(shownItems).map((it) => it.name), ['inset', 'end'], 'показывает сама сцена; кадры страницы — нет');
  assert.deepStrictEqual(shownItems({ k: 'anim', items: [{ name: 'x' }] }), [{ name: 'x' }], 'анимация без страницы — показ, как раньше');
});

// --- Spine в сценах (шаги spine): PictureSpine и PKD Spine2DPlayer ---
const spineHelpers = () => {
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const say = (t, indent = 0) => [c(101, ['', 0, 0, 2, ''], indent), c(401, [t], indent)];
  const sets = ['img/spines/dance03/dance03.json', 'img/pSpineAssets/act7_scene9/act7_scene9.json', 'img/pSpineAssets/mirta_trap/mirta_trap.json'];
  const ctx = { names: ['cg1'], has: (n) => n === 'cg1', movies: [], audio: null, spines: sets };
  const sp = (r) => r.scenario.filter((x) => x.k === 'spine');
  const strip = (sc) => sc.filter((x) => x.k !== 'spine');
  const brief = (r) => r.scenario.map((x) => (x.k === 'say' ? x.l[0] : x.k === 'spine' ? (x.off ? 'off' : x.a.join('+')) : x.k));
  return { c, say, sets, ctx, sp, strip, brief };
};

test('галерея: Spine в сценах — runList: PictureSpine на картинке, потерянная переменная, ветки, очередь и бюджет; кадры и сценарий без Spine те же', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const { c, say, ctx, sp, strip, brief } = spineHelpers();
  const ctx0 = { ...ctx, spines: null };
  const same = (list, ces = []) => {
    const r = runList(list, ces, ctx);
    const o = runList(list, ces, ctx0);
    assert.deepStrictEqual(r.frames, o.frames, 'кадры альбомов от Spine не зависят');
    assert.deepStrictEqual(r.mentions, o.mentions);
    assert.deepStrictEqual(strip(r.scenario), o.scenario, 'сценарий без шагов spine прежний');
    return r;
  };
  // PictureSpine: номер картинки — переменная; цепочка в двух строках 355 + 655; список анимаций в очереди
  let r = same([c(231, [1, 'cg1', 0, 0, 0, 0, 100, 100, 255, 0]), c(122, [133, 133, 0, 0, 64]),
    c(355, ['$gameScreen.showPicture($gameVariables.value(133),"",0,480,40,70,70,255,0)']),
    c(355, ["$gameScreen.spine($gameVariables.value(133)).setSkeleton('dance03')"]), c(655, [".setAnimation(0, 'intro', 'none').setSkin('human');"]), ...say('a'),
    c(355, ["$gameScreen.spine($gameVariables.value(133)).setAnimation(0, ['finale','encore'], 'continue', false)"]), ...say('b'),
    c(355, ['$gameScreen.erasePicture($gameVariables.value(133))']), ...say('c')]);
  const base = { k: 'spine', id: 'p64', s: 'img/spines/dance03/dance03.json', q: true, skin: ['human'], at: [480, 40, 0.7, 0.7] };
  assert.deepStrictEqual(sp(r), [{ ...base, a: ['intro'], loop: false, t: 1 }, { ...base, a: ['finale', 'encore'], loop: true, t: 2 }, { k: 'spine', id: 'p64', off: true }]);
  // Номер потерян (общее событие, что зовёт само себя, переменные стёрло): то же выражение — тот же слой, стирание тоже
  r = same([c(231, [1, 'cg1', 0, 0, 0, 0, 100, 100, 255, 0]), c(122, [133, 133, 0, 0, 64]),
    c(355, ['$gameScreen.showPicture($gameVariables.value(133),"",0,480,40,70,70,255,0)']),
    c(355, ["$gameScreen.spine($gameVariables.value(133)).setSkeleton('dance03').setAnimation(0,'dance01')"]), ...say('a'), c(117, [5]),
    c(355, ["$gameScreen.spine($gameVariables.value(133)).setAnimation(0,'dance01/timeScale=2')"]), ...say('b'),
    c(355, ['$gameScreen.erasePicture($gameVariables.value(133))']), ...say('c')], [null, null, null, null, null, { id: 5, list: [c(117, [5])] }]);
  assert.deepStrictEqual(sp(r).map((x) => [x.id, x.ats, !!x.off]), [['p64', undefined, false], ['p64', [2], false], ['p64', undefined, true]], 'слой найден по выражению, стирание его убрало');
  // Два живых слоя с разными выражениями, потом переменные потеряли: вызов с тем же выражением трогает свой слой, с чужим — ничего
  r = same([c(231, [1, 'cg1', 0, 0, 0, 0, 100, 100, 255, 0]), c(122, [1, 1, 0, 0, 64]), c(122, [2, 2, 0, 0, 65]),
    c(355, ['$gameScreen.showPicture($gameVariables.value(1),"",0,10,10,100,100,255,0)']), c(355, ['$gameScreen.showPicture($gameVariables.value(2),"",0,20,20,100,100,255,0)']),
    c(355, ["$gameScreen.spine($gameVariables.value(1)).setSkeleton('dance03').setAnimation(0,'a')"]), c(355, ["$gameScreen.spine($gameVariables.value(2)).setSkeleton('dance03').setAnimation(0,'b')"]), ...say('x'), c(117, [5]),
    c(355, ["$gameScreen.spine($gameVariables.value(3)).setAnimation(0,'zzz')"]), c(355, ["$gameScreen.spine($gameVariables.value(2)).setAnimation(0,'c')"]), ...say('y')], [null, null, null, null, null, { id: 5, list: [c(117, [5])] }]);
  assert.deepStrictEqual(sp(r).map((x) => [x.id, x.a[0]]), [['p64', 'a'], ['p65', 'b'], ['p65', 'c']]);

  // PKD Spine2DPlayer: set / add сразу друг за другом — один список; «убрать» и снова «поставить» подряд (без развилки) — слой не возвращается
  r = same([c(355, ['CreateSAnim("r","act7_scene9",0,0).setScale(1)']), c(355, ['SAnim("r").setPosition(960,540).setAnimation("move_1", true)']), ...say('a'),
    c(355, ['SAnim("r").setAnimation("move_4", false)']), c(355, ['SAnim("r").addAnimation("move_5", true)']), ...say('b'), c(355, ['RemoveSAnim("r")']), ...say('c')]);
  assert.deepStrictEqual(sp(r).map((x) => [x.a, x.loop, x.t, x.at, x.off]), [[['move_1'], true, 1, [960, 540, 1, 1], undefined], [['move_4', 'move_5'], true, 3, [960, 540, 1, 1], undefined], [undefined, undefined, undefined, undefined, true]]);
  assert.strictEqual(sp(r)[1].q, undefined, 'set + add подряд — не очередь');
  const lin = same([c(355, ['CreateSAnim("t","mirta_trap",0,0)']), c(355, ['SAnim("t").setAnimation("idle", true)']), ...say('a'), c(355, ['RemoveSAnim("t")']), ...say('b'), c(355, ['SAnim("t").setAnimation("idle3", true)']), ...say('c')]);
  assert.deepStrictEqual(brief(lin), ['idle', 'a', 'off', 'b', 'c'], 'убрали на верхнем уровне — не возвращается');
  // Взаимоисключающие ветки с неизвестным условием: убрали в закрытой ветке — следующий вызов слоя его возвращает, лишний off уходит
  const trap = [c(355, ['CreateSAnim("t","mirta_trap",0,0)']), c(355, ['SAnim("t").setAnimation("idle", true)']), ...say('start'), c(122, [31, 31, 0, 2, 1, 3]),
    c(111, [1, 31, 0, 1, 0]), ...say('ok', 1), c(355, ['RemoveSAnim("t")'], 1), c(0, [], 1), c(412),
    c(111, [1, 31, 0, 2, 0]), ...say('fail1', 1), c(355, ['SAnim("t").setAnimation("idle3", true)'], 1), ...say('fail2', 1), c(355, ['RemoveSAnim("t")'], 1), c(0, [], 1), c(412), ...say('end')];
  assert.deepStrictEqual(brief(same(trap)), ['idle', 'start', 'ok', 'fail1', 'idle3', 'fail2', 'off', 'end'], 'между «ok» и «fail1» off нет');
  // Картинка-носитель уходит из-под скелета: новая «Показать картинку» на тот же номер, «Стереть» (235) и «Стереть все» — слой убран
  const host = (end) => [c(231, [1, 'cg1', 0, 0, 0, 0, 100, 100, 255, 0]), c(231, [64, 'cg1', 0, 0, 5, 5, 100, 100, 255, 0]), c(355, ["$gameScreen.spine(64).setSkeleton('dance03').setAnimation(0,'go')"]), ...say('a'), ...end, ...say('b')];
  for (const end of [[c(231, [64, 'cg1', 0, 0, 5, 5, 100, 100, 255, 0])], [c(235, [64])], [c(355, ['$gameScreen.clearPictures()'])]]) {
    assert.deepStrictEqual(brief(same(host(end))).filter((x) => x !== 'pics' && x !== 'gone'), ['go', 'a', 'off', 'b']);
  }
  // Одно имя у двух наборов — не гадаем, шагов нет
  assert.deepStrictEqual(sp(runList([c(355, ["CreateSAnim('k','x')"]), c(355, ["SAnim('k').setAnimation('go', true)"]), ...say('a')], [], { ...ctx, spines: ['img/a/x/x.json', 'img/b/x/x.json'] })), []);
  // Выбор по имени героя, которое игра пропустила бы: звук и реплики ветки из сценария уходят, а врезку (состояние экрана) не режем
  const named = runList([c(320, [1, 'Bob']), c(111, [4, 1, 1, 'Alice']), c(355, ["CreateSAnim('k','act7_scene9',0,0)"], 1), c(355, ["SAnim('k').setAnimation('go', true)"], 1), ...say('в ветке', 1), c(0, [], 1), c(412), ...say('потом')], [], ctx);
  assert.deepStrictEqual(brief(named).filter((x) => x !== 'pics'), ['go', 'потом']);
  // Набор, которого findSpines не нашёл, и обрыв строки: шагов нет, кадры целы
  r = same([c(231, [1, 'cg1', 0, 0, 0, 0, 100, 100, 255, 0]), c(355, ["$gameScreen.spine(64).setSkeleton('nope')"]), c(355, ["$gameScreen.spine(64).setSkeleton("]), ...say('a')]);
  assert.deepStrictEqual(sp(r), []);
  // Сбой в разборе Spine (ctx.spines бросает) выключает Spine только в этом событии
  const bad = { length: 1, filter() { throw new Error('boom'); } };
  const list = [c(231, [1, 'cg1', 0, 0, 0, 0, 100, 100, 255, 0]), c(355, ["$gameScreen.spine(64).setSkeleton('dance03').setAnimation(0,'a')"]), ...say('a')];
  const guarded = runList(list, [], { ...ctx, spines: bad });
  assert.deepStrictEqual(guarded.frames, runList(list, [], ctx0).frames);
  assert.deepStrictEqual(strip(guarded.scenario), runList(list, [], ctx0).scenario);
  // Бюджет: 1600 реплик, перед каждой смена анимации — все 1500 шагов сценария на месте, шагов spine не больше 300
  const long = [c(355, ['CreateSAnim("r","act7_scene9",0,0)'])];
  for (let i = 0; i < 1600; i++) long.push(c(355, [`SAnim("r").setAnimation("s${i % 3}", true)`]), ...say(`x${i}`));
  r = runList(long, [], ctx);
  assert.strictEqual(strip(r.scenario).length, runList(long.filter((x) => x.code !== 355), [], ctx0).scenario.length);
  assert.strictEqual(sp(r).length, 300);
  // Откат прохода цикла (проход без новых картинок) возвращает и счёт шагов spine, и «что записали в последний раз»:
  // в откаченном проходе 300 смен анимации (весь бюджет), после цикла они обязаны записаться снова, а не считаться уже сделанными
  const two = { ...ctx, names: ['cg1', 'cg2'], has: (n) => ['cg1', 'cg2'].includes(n) };
  const pic = (n, indent) => c(231, [1, n, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const anim = (i, indent) => [c(355, [`SAnim("r").setAnimation("s${i}", true)`], indent), ...say(`t${i}`, indent)];
  const rolled = [c(355, ['CreateSAnim("r","act7_scene9",0,0)']), c(122, [1, 1, 0, 0, 0]), c(112),
    c(111, [1, 1, 0, 0, 0], 1), pic('cg1', 2), c(230, [10], 2), pic('cg2', 2), c(230, [10], 2), c(0, [], 2), c(412, [], 1),
    c(111, [1, 1, 0, 1, 0], 1), ...Array.from({ length: 300 }, (_, i) => anim(i, 2)).flat(), c(0, [], 2), c(412, [], 1),
    c(122, [1, 1, 1, 0, 1], 1), c(111, [1, 1, 0, 3, 0], 1), c(113, [], 2), c(0, [], 2), c(412, [], 1), c(0, [], 1), c(413),
    ...say('end'), ...[1, 2, 3, 4].flatMap((i) => anim(i, 0))];
  r = runList(rolled, [], two);
  assert.deepStrictEqual(sp(r).map((x) => x.a[0]), [undefined, 's299', 's1', 's2', 's3', 's4'], 'первый шаг — создание скелета; шаги откаченного прохода не остались, бюджет и «последнее» вернулись (состояние слоя после цикла записывается одним шагом)');
});

test('галерея: Spine в сценах — analyze: сцена альбома Spine, интерфейсный набор, лишние наборы, сбой блока; место картинки в сценарии', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const { c, say } = spineHelpers();
  const hero = 'img/spines/hero/hero.json';
  const names = ['cg1', 'cg2'];
  const kind = () => 'cg';
  const audioOf = (k, n) => ({ rel: `audio/${k}/${n}.ogg`, voice: false });
  const run = (sources, spine, ces = [], nm = names) => analyze(sources, ces, kind, () => false, nm, [], () => false, audioOf, spine ? { spine } : {});
  const setup = { id: 1, name: 'Setup', list: [c(355, ["CreateSAnim('h','hero',0,0)"]), c(355, ["SAnim('h').setAnimation('go', true)"])] };
  // (а) событие только со Spine: до скелета остаётся только музыка, конец — на последнем «убрать», награда после него не сцена
  const only = { id: 'ce2', name: 'Сцена', where: '', list: [c(241, [{ name: 'bgm1', volume: 90, pitch: 100, pan: 0 }]), ...say('до'), c(117, [1]), ...say('один'), ...say('два'), ...say('три'), c(355, ["RemoveSAnim('h')"]), ...say('награда')] };
  const a = run([], { sets: [hero], sources: [only] }, [null, setup]);
  assert.strictEqual(a.spineScenes.length, 1);
  const sc = a.spineScenes[0];
  assert.deepStrictEqual([sc.set, sc.id, sc.under], [hero, 'ce2', 3]);
  assert.deepStrictEqual(sc.script.map((x) => (x.k === 'say' ? x.l[0] : x.k === 'spine' ? (x.off ? 'off' : 'on') : x.k === 'snd' ? x.kind : x.k)), ['bgm', 'on', 'один', 'два', 'три', 'off']);
  // Двух реплик под скелетом мало?  Нужно SPINE_SAYS = 2: одна реплика — не сцена
  assert.strictEqual(run([], { sets: [hero], sources: [{ ...only, list: [c(117, [1]), ...say('одна'), c(355, ["RemoveSAnim('h')"])] }] }, [null, setup]).spineScenes.length, 0);
  // (б) пять наборов в одном событии — комната воспоминаний, а не сцена
  const five = ['a', 'b', 'c', 'd', 'e'].map((n) => `img/spines/${n}/${n}.json`);
  const room = { id: 'ce3', name: 'Комната', where: '', list: five.flatMap((s, i) => [c(355, [`CreateSAnim('k${i}','${s.split('/')[2]}',0,0)`]), c(355, [`SAnim('k${i}').setAnimation('go', true)`])]).concat(say('1'), say('2'), say('3')) };
  assert.strictEqual(run([], { sets: five, sources: [room] }).spineScenes.length, 0);
  // (г) из двух событий с тем же числом реплик сцену набору отдаёт то, что само его создаёт, а не обёртка
  const wrapper = { id: 'ce4', name: 'Обёртка', where: '', list: [c(117, [1]), ...say('1'), ...say('2'), ...say('3')] };
  const maker = { id: 'ce5', name: 'Создаёт', where: '', list: [c(355, ["CreateSAnim('h','hero',0,0)"]), c(355, ["SAnim('h').setAnimation('go', true)"]), ...say('1'), ...say('2'), ...say('3')] };
  assert.deepStrictEqual(run([], { sets: [hero], sources: [wrapper, maker] }, [null, setup]).spineScenes.map((x) => x.id), ['ce5']);
  // Событие с CG — сцена группы, а не альбома Spine (кадр с CG исключает кандидата)
  const withCg = { id: 'ce6', name: 'С картинками', where: '', list: [c(231, [1, 'cg1', 0, 0, 0, 0, 100, 100, 255, 0]), c(231, [2, 'cg2', 0, 0, 0, 0, 100, 100, 255, 0]), c(117, [1]), ...say('1'), ...say('2'), ...say('3')] };
  const g = run([withCg], { sets: [hero], sources: [] }, [null, setup]);
  assert.deepStrictEqual([g.spineScenes.length, g.groups.length], [0, 1]);
  assert.ok(g.groups[0].script.some((x) => x.k === 'spine' && !x.off), 'врезка осталась в сценарии группы');
  // (в) набор, который двенадцать событий показывают чужим общим событием, — интерфейс: из сценариев групп уходит вместе с off
  const ui = { id: 2, name: 'UI', list: [c(355, ["CreateSAnim('ui','hero',0,0)"]), c(355, ["SAnim('ui').setAnimation('go', false)"]), ...say('баннер'), c(355, ["RemoveSAnim('ui')"])] };
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `ce${10 + i}`, name: `Сцена ${i}`, where: '', list: [c(231, [1, `a${i}`, 0, 0, 0, 0, 100, 100, 255, 0]), ...say('1'), c(231, [2, `b${i}`, 0, 0, 0, 0, 100, 100, 255, 0]), c(117, [2]), ...say('2')] }));
  const nm = many.flatMap((_, i) => [`a${i}`, `b${i}`]);
  const shared = run(many, { sets: [hero], sources: [] }, [null, null, ui], nm);
  assert.strictEqual(shared.groups.length, 12);
  assert.ok(shared.groups.every((x) => !x.script.some((s) => s.k === 'spine')), 'интерфейсный набор из сценариев убран');
  const few = run(many.slice(0, 3), { sets: [hero], sources: [] }, [null, null, ui], nm);
  assert.ok(few.groups.every((x) => x.script.some((s) => s.k === 'spine')), 'у набора в трёх событиях врезка остаётся');
  // Блок Spine упал (событие отдаёт список один раз): сценарии групп — как без Spine, сцен Spine нет, ошибка записана
  let n = 0;
  const evil = { id: 'ce9', name: 'x', where: '', get list() { if (++n > 1) throw new Error('boom'); return [c(355, ["CreateSAnim('h','hero')"]), ...say('x'), ...say('y')]; } };
  const spine = { sets: [hero], sources: [evil] };
  const broken = run([withCg], spine, [null, setup]);
  const plain = run([withCg], null, [null, setup]);
  assert.strictEqual(spine.error, 'boom');
  assert.deepStrictEqual(broken.spineScenes, []);
  assert.deepStrictEqual(broken.groups, plain.groups, 'группы те же, что у игры без Spine');
  // Место картинки в сценарии: у сцены со Spine целая картинка получает geo, у сцены без Spine — нет
  const geoOf = (res) => res.groups[0].script.filter((x) => x.k === 'pic').map((x) => x.item.geo);
  const shows = (extra) => ({ id: 'ce7', name: 'Сцена', where: '', list: [c(231, [1, 'cg1', 0, 0, 100, 20, 50, 50, 255, 0]), ...extra, ...say('1'), c(231, [1, 'cg2', 0, 0, 0, 0, 100, 100, 255, 0]), ...say('2')] });
  const spun = geoOf(run([shows([c(117, [1])])], { sets: [hero], sources: [] }, [null, setup]));
  assert.deepStrictEqual(spun[0], [100, 20, 0, 50, 50], 'место и масштаб на экране игры');
  assert.ok(geoOf(run([shows([])], { sets: [hero], sources: [] }, [null, setup])).every((x) => x === undefined), 'без врезки места нет');
  assert.ok(geoOf(run([shows([])], null)).every((x) => x === undefined), 'и без наборов Spine вовсе');
});

test('галерея: Spine в сценах — запись сценария: набор номером в spines, чужой набор и его off вон, box у картинок, пустой сценарий только у альбома Spine; fades считает врезку сменой', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { fades } = require('../src/services/galleryScenes.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-wspine-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const set = { atlas: 'img/spines/h/h.atlas', skeleton: 'img/spines/h/h.json', pages: ['img/spines/h/h.png'], version: '3.8.87' };
  const on = (id, s, extra = {}) => ({ k: 'spine', id, s, a: ['go'], loop: true, t: 1, ...extra });
  const say = { k: 'say', l: ['hi'] };
  const write = async (key, raw, albumExtra = {}) => {
    const index = { builtAt: 9, albums: [{ key, kind: 'cg', files: ['a.png', 'b.png'], ...albumExtra }, { key: 'img/spines/h/h', kind: 'animation', files: ['img/spines/h/h.json#go'], spine: set }], parts: [] };
    await svc.writeScripts('G', path.join(root, 'G'), index, new Map([[key, raw]]));
    const out = index.scripts ? JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, key), 'utf8')) : null;
    return { index, out, album: index.albums[0] };
  };
  // Врезка в сцене с картинкой: s — номер в spines, box у картинок; чужой набор и его off уходят; та же картинка с другим box — отдельный шаг
  const a = await write('events/0/С', [{ k: 'pic', f: 'a.png', box: [0, 0, 816, 624] }, { k: 'pic', f: 'a.png', box: [0, 0, 816, 624] }, { k: 'pic', f: 'a.png', box: [5, 5, 800, 600] }, on('p64', set.skeleton, { at: [500, 30, 0.6, 0.6] }), say, { k: 'pic', f: 'a.png', box: [10, 0, 800, 624] },
    on('p9', 'img/spines/none/none.json'), say, { k: 'spine', id: 'p9', off: true }, { k: 'spine', id: 'p64', off: true }, say]);
  assert.deepStrictEqual(a.out.spines, [set]);
  assert.deepStrictEqual(a.out.steps.map((x) => x.k === 'pic' ? [x.i, x.box] : x.k === 'spine' ? [x.id, x.off ? 'off' : x.s] : x.k),
    [[0, [0, 0, 816, 624]], [0, [5, 5, 800, 600]], ['p64', 0], 'say', [0, [10, 0, 800, 624]], 'say', ['p64', 'off'], 'say']);
  assert.deepStrictEqual(a.album.sum.a, 1, 'врезка — тоже анимация для плитки сцены');
  // Файл сцены отдаётся с spines и экраном; вторая запись без Spine — без ключа spines
  const plain = await write('events/1/Т', [{ k: 'pic', f: 'a.png' }, say]);
  assert.strictEqual(plain.out.spines, undefined);
  assert.ok(!plain.out.steps.some((x) => x.box));
  // Картинки нет: у события сценария нет, у альбома Spine — есть (скелет на чёрном и реплики)
  const bare = [on('kd:h', set.skeleton), say, say];
  assert.strictEqual((await write('events/2/Н', bare)).out, null);
  const index = { builtAt: 9, albums: [{ key: 'img/spines/h/h', kind: 'animation', files: ['img/spines/h/h.json#go'], spine: set }], parts: [] };
  await svc.writeScripts('G', path.join(root, 'G'), index, new Map([['img/spines/h/h', bare]]));
  assert.strictEqual(index.albums[0].script, true);
  assert.strictEqual(index.albums[0].sum.l, 2);
  // Только off и чужой набор — для альбома Spine это не сцена
  const idx2 = { builtAt: 9, albums: [{ ...index.albums[0], script: undefined }], parts: [] };
  await svc.writeScripts('G', path.join(root, 'G'), idx2, new Map([['img/spines/h/h', [on('p1', 'img/spines/none/none.json'), say, say]]]));
  assert.ok(!idx2.albums[0].script);
  // fades: врезка под чёрным — смена картинки, пара остаётся; без неё пустая пара убирается
  const fx = (o) => ({ k: 'fx', t: 'fade', o, n: 24 });
  assert.deepStrictEqual(fades([fx(1), { k: 'wait', n: 24 }, fx(0)]).filter((x) => x.k === 'fx').length, 0);
  assert.strictEqual(fades([fx(1), on('p1', 'x'), fx(0)]).filter((x) => x.k === 'fx').length, 2);
});

test('галерея: Spine в сценах — сборка: скелет и реплики без картинок — сцена альбома Spine (script, «Смотреть сцену»), врезка в CG-сцене с box, остальные альбомы прежние', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-sscene-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  const dir = path.join(game, 'img', 'spines', 'hero');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.writeFile(path.join(game, 'data', 'System.json'), '{}');
  const png = Buffer.alloc(300000);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(13, 8); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(1024, 16); png.writeUInt32BE(1024, 20); png[24] = 8; png[25] = 6;
  await fsp.writeFile(path.join(dir, 'hero.png'), png);
  await fsp.writeFile(path.join(dir, 'hero.atlas'), '\nhero.png\nsize: 1024,1024\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\narm\n  rotate: false\n  xy: 0, 0\n  size: 8, 8\n');
  await fsp.writeFile(path.join(dir, 'hero.json'), JSON.stringify({ skeleton: { spine: '3.8.87' }, bones: [{ name: 'root' }], slots: [{ name: 'arm', bone: 'root', attachment: 'arm' }], skins: [{ name: 'default', attachments: { arm: { arm: {} } } }], animations: { idle: {}, go: {} } }));
  const pic = (name, size) => {
    fs.mkdirSync(path.dirname(path.join(game, 'img', 'pictures', `${name}.png`)), { recursive: true });
    return spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=${size}`, '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', `${name}.png`)]);
  };
  pic('s1/cg1', '816x624'); pic('s2/cg2', '816x624'); pic('s3/cg3', '816x624'); pic('s4/cg4', '816x624');
  // Слой с прозрачностью: сцена из основы и слоя — склейка «@cg/…» (обрезка по окну слоя), а не целая картинка
  fs.mkdirSync(path.join(game, 'img', 'pictures', 's5'), { recursive: true });
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black@0:s=816x624,format=rgba,drawbox=x=300:y=200:w=120:h=120:color=red@1:t=fill', '-frames:v', '1', path.join(game, 'img', 'pictures', 's5', 'cg5.png')]);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, x = 0, y = 0, z = 100) => c(231, [n, name, 0, 0, x, y, z, z, 255, 0]);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const spineOn = [c(355, ["CreateSAnim('h','hero',0,0)"]), c(355, ["SAnim('h').setAnimation('go', true)"])];
  const ces = [null,
    // 1: скелет и реплики без единой картинки — сцена альбома Spine
    { id: 1, name: 'Только скелет', list: [c(117, [4]), ...line('раз'), ...line('два'), ...line('три'), c(117, [5]), ...line('после')] },
    // 2: CG-сцена: целая картинка 816×624 в масштабе 50 на (100, 0) и врезка поверх; другая CG рядом
    { id: 2, name: 'CG и врезка', list: [show(1, 's1/cg1'), ...line('а'), show(1, 's2/cg2', 100, 0, 50), ...spineOn, ...line('б'), c(355, ["RemoveSAnim('h')"]), show(1, 's3/cg3'), ...line('в')] },
    // 3: CG-сцена без Spine
    { id: 3, name: 'Просто CG', list: [show(1, 's4/cg4'), ...line('г'), show(2, 's5/cg5'), ...line('д')] },
    // 4: сам запускает скелет, реплик нет; событие 1 его зовёт — так находят события без картинок (вызовы до трёх уровней)
    { id: 4, name: 'Скелет', list: spineOn },
    { id: 5, name: 'Убрать скелет', list: [c(355, ["RemoveSAnim('h')"])] }];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify(ces));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const build = async () => { const quiet = t.mock.method(console, 'log', () => {}); const ix = await svc.runBuild('G', { done: 0, total: 0 }); quiet.mock.restore(); return ix; };
  const index = await build();
  const hero = index.albums.find((a) => a.spine);
  assert.ok(hero.script, JSON.stringify(index.albums.map((a) => [a.key, a.script])));
  const scene = await svc.scene('G', hero.key);
  assert.strictEqual(scene.spines.length, 1);
  assert.strictEqual(scene.spines[0].skeleton, 'img/spines/hero/hero.json');
  assert.deepStrictEqual(scene.screen, index.screen);
  // С выбором языка (opts) ответ несёт те же spines
  assert.deepStrictEqual((await svc.scene('G', hero.key, null, { ui: 'en', known: [], want: [] })).spines, scene.spines);
  assert.deepStrictEqual(scene.steps.map((x) => (x.k === 'spine' ? (x.off ? 'off' : `on:${x.s}`) : x.k)), ['on:0', 'say', 'say', 'say', 'off'], 'после последнего off — награда уже не сцена');
  assert.strictEqual(hero.sum.l, 3);
  assert.strictEqual(hero.sum.a, 1);
  // Альбом Spine остался прежним: файлы и обложка
  assert.deepStrictEqual(hero.files, ['img/spines/hero/hero.json#idle', 'img/spines/hero/hero.json#go']);
  assert.strictEqual(hero.cover, 'img/spines/hero/hero.png');
  // CG-сцена со врезкой: у картинки box из места на экране, у шага spine — место; CG-сцена без Spine — без box
  const ev = index.albums.filter((a) => a.key.startsWith('events/') && a.script);
  const scenes = await Promise.all(ev.map((a) => svc.scene('G', a.key)));
  const withSpine = scenes.find((s) => s.steps.some((x) => x.k === 'spine'));
  assert.ok(withSpine, JSON.stringify(ev.map((a) => a.key)));
  assert.deepStrictEqual(withSpine.steps.filter((x) => x.k === 'pic').map((x) => [withSpine.files[x.i].split('/').pop(), x.box]), [['cg1.png', [0, 0, 816, 624]], ['cg2.png', [100, 0, 408, 312]], ['cg3.png', [0, 0, 816, 624]]]);
  const without = scenes.find((s) => !s.steps.some((x) => x.k === 'spine'));
  assert.ok(without && !without.steps.some((x) => x.box) && !without.spines, 'сцена без Spine — без box и spines');
  // Остальные альбомы те же, что без событий Spine: убираем скелетные события — ключи и файлы альбомов не меняются
  const shape = (ix) => ix.albums.filter((a) => !a.spine).map((a) => [a.key, a.files, a.cover]);
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, null, { id: 2, name: 'CG и врезка', list: ces[2].list.filter((x) => x.code !== 355) }, ces[3]]));
  svc.forget('G');
  const plain = await build();
  assert.deepStrictEqual(shape(index), shape(plain), 'врезка в сценарии альбомов не меняет');
  assert.ok(!plain.albums.find((a) => a.spine).script, 'без скелетных событий у альбома Spine сценария нет');
});

// --- Live2D в сценах (шаги l2d): PictureLive2D и Live2DInterfaceMZ ---
const l2dHelpers = () => {
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const say = (t, indent = 0) => [c(101, ['', 0, 0, 2, ''], indent), c(401, [t], indent)];
  const hero = 'img/live2d/hero/hero.model3.json';
  const pia = 'assets/Pia/Pia.model3.json';
  const motion = (name, group, i, extra = {}) => ({ name, group, i, base: name, ...extra });
  const l2d = [
    { model: hero, via: 'pic', name: '', motions: [motion('idle', 'Idle', 0), motion('smile', 'Idle', 1, { mname: 'Happy' }), motion('Tap/idle', 'Tap', 0, { base: 'idle' }), motion('still', '', -1)], exps: ['sad', 'wink'] },
    { model: pia, via: 'if', name: 'ピア', tags: { 'm-01': 'Idle_1', 'm-02': 'Idle_2, Idle_3' }, def: { x: 408, y: 320, k: 1, left: 100, middle: 408, right: 716 },
      motions: [motion('m-01', 'Idle', 0), motion('m-02', 'Idle', 1), motion('m-03', 'Idle', 2)], exps: [] },
  ];
  const audio = (k, n) => (n === 'v1' ? { rel: 'audio/voice/v1.ogg', voice: true } : null);
  const ctx = { names: ['cg1'], has: (n) => n === 'cg1', movies: [], audio, spines: null, l2d };
  const rigs = (r) => r.scenario.filter((x) => x.k === 'l2d');
  const strip = (sc) => sc.filter((x) => x.k !== 'l2d');
  const iface = (cmd, args) => c(357, ['Live2DInterfaceMZ', cmd, '', args]);
  const host = (n = 5, x = 10, y = 20, z = 50) => c(231, [n, '', 0, 0, x, y, z, z, 255, 0]);
  return { c, say, hero, pia, l2d, ctx, rigs, strip, iface, host };
};

test('галерея: Live2D в сценах — runList: PictureLive2D (каждый метод цепочки) и Live2DInterfaceMZ (каждая команда); кадры и сценарий без Live2D те же', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const { c, say, hero, pia, ctx, rigs, strip, iface, host } = l2dHelpers();
  const ctx0 = { ...ctx, l2d: null };
  const same = (list, ces = []) => {
    const r = runList(list, ces, ctx);
    const o = runList(list, ces, ctx0);
    assert.deepStrictEqual(r.frames, o.frames, 'кадры альбомов от Live2D не зависят');
    assert.deepStrictEqual(r.mentions, o.mentions);
    assert.deepStrictEqual(strip(r.scenario), o.scenario, 'сценарий без шагов l2d прежний');
    return r;
  };
  const js = (src, indent = 0) => c(355, [src], indent);
  // Носитель: картинка без имени (x, y — левый верхний угол холста, 50 % от игры); цепочка в двух строках 355 + 655 (setModel сбрасывает всё)
  let r = same([c(231, [1, 'cg1', 0, 0, 0, 0, 100, 100, 255, 0]), host(5, 10, 20, 50), js("$gameScreen.live2d(5).setModel('hero')"), c(655, [".setAnimation(0, 'Idle01').setExpression('sad');"]), ...say('a'),
    js("$gameScreen.live2d(5).setScale(0.2, 0.4).setOffset(100, 50)"), ...say('b'), js('$gameScreen.erasePicture(5)'), ...say('c')]);
  const base = { k: 'l2d', id: 'p5', s: hero, a: ['idle'], loop: true, t: 1, q: true, e: 'sad' };
  assert.deepStrictEqual(rigs(r), [{ ...base, at: [10, 20, 0.5, 0.5] }, { ...base, at: [60, 45, 0.1, 0.2] }, { k: 'l2d', id: 'p5', off: true }]);
  // Имя движения: Name из model3.json, «Группа + номер из двух цифр», имя файла (если оно не двусмысленно); чужое имя в списке пропускается
  r = same([host(), js("$gameScreen.live2d(5).setModel('hero/hero')"), js("$gameScreen.live2d(5).setAnimation(0, ['Happy', 'Nope', 'Idle01/times=2,timeScale=1.5'], 'sequential', 'continue', true)"), ...say('a'),
    js("$gameScreen.live2d(5).setAnimation(0, 'Tap01', 'none', true)"), ...say('b'), js("$gameScreen.live2d(5).setAnimation(0, 'Nope')"), ...say('c'), js("$gameScreen.live2d(5).setAnimation(1, 'Idle01')"), ...say('d')]);
  assert.deepStrictEqual(rigs(r).map((x) => [x.a, x.loop, x.q, x.ats, x.t]), [
    [['smile', 'idle', 'idle'], true, undefined, [1, 1.5, 1.5], 1], [['Tap/idle'], false, undefined, undefined, 2]], 'неизвестные имена и чужая дорожка не меняют ничего');
  // clearAnimation (дорожка 0) останавливает; setExpression/clearExpression; setVisible(false) и цвет с нулевой прозрачностью прячут/гасят; setTimeScale
  r = same([host(), js("$gameScreen.live2d(5).setModel('hero').setAnimation(0, 'Idle01')"), ...say('a'), js("$gameScreen.live2d(5).clearAnimation(0, 0.5).setExpression('wink').setTimeScale(2)"), ...say('b'),
    js("$gameScreen.live2d(5).clearExpression().setVisible(false).setColor(1, 1, 1, 0)"), ...say('c'), js("$gameScreen.live2d(5).setVisible(true).setColor(1, 1, 1, 0.5)"), ...say('d')]);
  assert.deepStrictEqual(rigs(r).map((x) => [x.a, x.e, x.ts, x.hide, x.op]), [
    [['idle'], undefined, undefined, undefined, undefined], [[], 'wink', 2, undefined, undefined], [[], undefined, 2, true, 0], [[], undefined, 2, undefined, 128]]);
  // Новая «Показать картинку» на тот же номер — модели на ней больше нет; setModel другой модели начинает с чистого слоя
  r = same([host(), js("$gameScreen.live2d(5).setModel('hero').setAnimation(0, 'Idle01')"), ...say('a'), host(), ...say('b')]);
  assert.deepStrictEqual(rigs(r).map((x) => !!x.off), [false, true]);
  r = same([host(), js("$gameScreen.live2d(5).setModel('hero').setScale(2, 2).setAnimation(0, 'Idle01')"), ...say('a'), js("$gameScreen.live2d(5).setModel('hero')"), ...say('b')]);
  assert.deepStrictEqual(rigs(r).map((x) => [x.a, x.at[2]]), [[['idle'], 1], [[], 0.5]], 'масштаб и движения после setModel сброшены; картинка 50 %');
  // Голос: файл среди звуков игры → шаг voice; неизвестный — ничего
  r = runList([host(), js("$gameScreen.live2d(5).setModel('hero').playVoice('audio/voice/v1.ogg', { volume: 80 })"), ...say('a'), js("$gameScreen.live2d(5).playVoice('absent')"), ...say('b')], [], ctx);
  assert.deepStrictEqual(r.scenario.filter((x) => x.k === 'snd').map((x) => [x.kind, x.f]), [['voice', 'audio/voice/v1.ogg']]);
  // Номер потерян (переменная): то же выражение — тот же слой. Модели, которой нет среди найденных, — шагов нет, кадры целы
  r = same([c(122, [7, 7, 0, 0, 12]), js('$gameScreen.showPicture($gameVariables.value(7),"",0,0,0,100,100,255,0)'), js("$gameScreen.live2d($gameVariables.value(7)).setModel('hero').setAnimation(0, 'Idle01')"), ...say('a'), c(117, [5]),
    js("$gameScreen.live2d($gameVariables.value(7)).setAnimation(0, 'Happy')"), ...say('b')], [null, null, null, null, null, { id: 5, list: [c(117, [5])] }]);
  assert.deepStrictEqual(rigs(r).map((x) => [x.id, x.a]), [['p12', ['idle']], ['p12', ['smile']]]);
  assert.deepStrictEqual(rigs(runList([host(), js("$gameScreen.live2d(5).setModel('nope').setAnimation(0, 'Idle01')"), js("$gameScreen.live2d(5).setModel("), ...say('a')], [], ctx)), []);

  // Live2DInterfaceMZ: модель по имени, движение по метке из параметров плагина; петля — если не «false»; список меток — очередь
  const at = (x, y, k = 0.2) => [x, y, k, k];
  r = same([iface('show', { modelName: 'ピア' }), ...say('до движения'), iface('motion', { modelName: 'ピア', motionName: 'm-01', loop: 'false' }), ...say('a'),
    iface('motion', { modelName: 'ピア', motionName: 'm-02', loop: 'true' }), iface('scale', { modelName: 'ピア', scale: '2.5' }), iface('pos', { modelName: 'ピア', x: '650', y: '390', dur: '1', wait: 'false' }), ...say('b'),
    iface('left', { modelName: 'ピア' }), iface('pos', { modelName: 'ピア', x: '300', y: '300', dur: '30', wait: 'true' }), iface('expression', { modelName: 'ピア', expressionName: 'sad' }), ...say('c'),
    iface('middle', { modelName: 'ピア' }), iface('right', { modelName: 'ピア' }), iface('hide', { modelName: 'ピア' }), ...say('d'), iface('show', { modelName: 'ピア' }), ...say('e')]);
  assert.deepStrictEqual(rigs(r).map((x) => [x.a, x.loop, x.at, x.c, x.d, x.e, !!x.off]), [
    [[], true, at(408, 320), 1, undefined, undefined, false],
    [['m-01'], false, at(408, 320), 1, undefined, undefined, false],
    [['m-02', 'm-03'], true, at(650, 390, 0.5), 1, undefined, undefined, false],
    [['m-02', 'm-03'], true, at(300, 300, 0.5), 1, 30, 'sad', false],
    [undefined, undefined, undefined, undefined, undefined, undefined, true],
    [['m-02', 'm-03'], true, at(716, 300, 0.5), 1, undefined, 'sad', false]], 'show, motion, scale+pos, left/pos с переездом и expression одним шагом, hide (right и middle под ним не видны) и снова show');
  // Модель без показа в сценарий не попадает; чужое имя и метка без движения — ничего
  assert.deepStrictEqual(rigs(runList([iface('motion', { modelName: 'ピア', motionName: 'm-01', loop: 'true' }), ...say('a')], [], ctx)), []);
  assert.deepStrictEqual(rigs(runList([iface('show', { modelName: 'Нет такой' }), iface('motion', { modelName: 'Нет такой', motionName: 'm-01' }), ...say('a')], [], ctx)), []);
  r = runList([iface('show', { modelName: 'ピア' }), iface('motion', { modelName: 'ピア', motionName: 'm-99' }), ...say('a')], [], ctx);
  assert.deepStrictEqual(rigs(r).map((x) => x.a), [[]], 'метки m-99 нет — движение не меняется');
  // «Общие события-кирпичи» (117) и отступы веток: модель показывает кирпич, ветка неизвестного условия идёт по первой
  r = runList([c(117, [1]), ...say('a'), c(117, [2]), ...say('b')], [null, { id: 1, list: [iface('show', { modelName: 'ピア' }), iface('motion', { modelName: 'ピア', motionName: 'm-01', loop: 'false' })] }, { id: 2, list: [iface('hide', { modelName: 'ピア' })] }], ctx);
  assert.deepStrictEqual(rigs(r).map((x) => [!!x.off, x.a]), [[false, ['m-01']], [true, undefined]]);
  // Сбой разбора (ctx.l2d бросает) выключает Live2D только в этом событии
  const bad = { length: 1, filter() { throw new Error('boom'); }, find() { throw new Error('boom'); } };
  const list = [host(), js("$gameScreen.live2d(5).setModel('hero')"), iface('show', { modelName: 'ピア' }), ...say('a')];
  const guarded = runList(list, [], { ...ctx, l2d: bad });
  assert.deepStrictEqual(guarded.frames, runList(list, [], ctx0).frames);
  assert.deepStrictEqual(strip(guarded.scenario), runList(list, [], ctx0).scenario);
  // Spine и Live2D рядом: у игры с обоими в одном событии слои не путаются
  const both = runList([js("CreateSAnim('h','hero',0,0)"), js("SAnim('h').setAnimation('go', true)"), iface('show', { modelName: 'ピア' }), ...say('a')], [], { ...ctx, spines: ['img/spines/hero/hero.json'] });
  assert.deepStrictEqual(both.scenario.filter((x) => x.k === 'spine' || x.k === 'l2d').map((x) => [x.k, x.id]), [['spine', 'kd:h'], ['l2d', 'i:ピア']]);
});

test('галерея: Live2D в сценах — analyze: сцена модели (по нескольку на модель), портрет говорящего — интерфейс, группа с CG держит модель; без моделей блок не нужен', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const { c, say, pia, hero, l2d, iface } = l2dHelpers();
  const kind = () => 'cg';
  const audioOf = () => null;
  const run = (sources, ces = [], nm = ['cg1', 'cg2'], models = l2d, extra = []) => analyze(sources, ces, kind, () => false, nm, [], () => false, audioOf, { spine: { sets: [], l2d: models, sources: extra } });
  const brick = (n, cmd, args) => ({ id: n, name: `к${n}`, list: [iface(cmd, { modelName: 'ピア', ...args })] });
  const ces = [null, brick(1, 'show', {}), brick(2, 'motion', { motionName: 'm-01', loop: 'true' }), brick(3, 'motion', { motionName: 'm-02', loop: 'true' }), brick(4, 'hide', {})];
  const ev = (id, lines, steps = [1, 2]) => ({ id, name: `Сцена ${id}`, where: '', list: [...steps.map((n) => c(117, [n])), ...lines.flatMap((t) => say(t)), c(117, [4]), ...say('награда')] });
  // Три события: оригинал, копия с другим текстом (то же число реплик) и другая сцена с другим движением
  const a = ev('m1e1p0', ['1', '2', '3']);
  const copy = ev('m2e1p0', ['x', 'y', 'z']);
  const other = ev('m1e2p0', ['1', '2', '3'], [1, 3]);
  const out = run([], ces, undefined, undefined, [a, copy, other]);
  assert.strictEqual(out.l2dScenes.length, 3, 'сцены модели отдаются все: копии отсеивает галерея по отпечатку');
  assert.deepStrictEqual(out.l2dScenes.map((x) => [x.id, x.set, x.under, x.says]), [['m1e1p0', pia, 3, 3], ['m2e1p0', pia, 3, 3], ['m1e2p0', pia, 3, 3]]);
  assert.strictEqual(out.l2dScenes[0].sig, out.l2dScenes[1].sig);
  assert.notStrictEqual(out.l2dScenes[0].sig, out.l2dScenes[2].sig, 'другое движение — другой отпечаток');
  assert.deepStrictEqual(out.spineScenes, [], 'у Spine сцен нет');
  // Одна реплика под моделью — не сцена
  assert.deepStrictEqual(run([], ces, undefined, undefined, [ev('m3e1p0', ['1'])]).l2dScenes, []);
  // Модель в двадцати событиях — портрет говорящего: из сценариев уходит вместе с off, сцен у неё нет; у модели в трёх — остаётся
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `ce${10 + i}`, name: `С ${i}`, where: '', list: [c(231, [1, `a${i}`, 0, 0, 0, 0, 100, 100, 255, 0]), c(117, [1]), ...say('1'), c(231, [2, `b${i}`, 0, 0, 0, 0, 100, 100, 255, 0]), ...say('2'), ...say('3')] }));
  const nm = many.flatMap((_, i) => [`a${i}`, `b${i}`]);
  const shared = run(many, ces, nm, undefined, []);
  assert.strictEqual(shared.groups.length, 20);
  assert.ok(shared.groups.every((g) => !g.script.some((s) => s.k === 'l2d')), 'портрет из сценариев убран');
  const few = run(many.slice(0, 3), ces, nm, undefined, []);
  assert.ok(few.groups.every((g) => g.script.some((s) => s.k === 'l2d' && !s.off)), 'у модели в трёх событиях остаётся в группе с CG');
  assert.deepStrictEqual(few.l2dScenes, [], 'событие с CG — сцена группы, а не альбома модели');
  // Модель PictureLive2D на картинке без имени: домой — модель, не интерфейс
  const pic = { id: 'm1e5p0', name: 'Н', where: '', list: [c(231, [5, '', 0, 0, 0, 0, 100, 100, 255, 0]), c(355, ["$gameScreen.live2d(5).setModel('hero').setAnimation(0, 'Idle01')"]), ...say('1'), ...say('2'), c(235, [5])] };
  assert.deepStrictEqual(run([], ces, undefined, undefined, [pic]).l2dScenes.map((x) => [x.set, x.under]), [[hero, 2]]);
  // Без моделей Live2D блок не нужен и ничего не добавляет
  assert.deepStrictEqual(run([], ces, undefined, [], [a]).l2dScenes, []);
});

test('галерея: Live2D в сценах — сборка: сцены-гости альбома модели, копии один раз, сценарий с l2ds, файлы модели отдаются, ядро — нет; остальные альбомы прежние', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-l2scene-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  const put = async (rel, data) => { await fsp.mkdir(path.dirname(path.join(game, rel)), { recursive: true }); await fsp.writeFile(path.join(game, rel), data); };
  const png = Buffer.alloc(300000);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(13, 8); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(2048, 16); png.writeUInt32BE(2048, 20); png[24] = 8; png[25] = 6;
  const moc = Buffer.concat([Buffer.from('MOC3', 'latin1'), Buffer.from([5]), Buffer.alloc(64)]);
  await put('data/System.json', '{}');
  await put('js/plugins.js', `var $plugins = [
  { name: "PictureLive2D", status: true, parameters: { "json file": '["hero/hero"]' } },
  { name: "Live2DInterfaceMZ", status: true, parameters: { Modelcondition: '["{\\\\"Modelname\\\\":\\\\"ピア\\\\",\\\\"folderpath\\\\":\\\\"./assets/Pia/\\\\",\\\\"motiongroupnames\\\\":\\\\"\\\\\\\\"<m-01:Idle_1>\\\\\\\\\\\\\\\\n<m-02:Idle_2>\\\\\\\\\\\\\\\\n<m-03:Idle_3>\\\\\\\\"\\\\"}"]', vertical: "320", left: "100", middle: "408", right: "716", DefaultScale: "1.0" } },
];`);
  await put('js/plugins/live2dcubismcore.min.js', '/* MocVersion_50 */');
  const files = (dir, stem, n) => Promise.all([
    put(`${dir}/${stem}.moc3`, moc), put(`${dir}/${stem}.${n}/texture_00.png`, png), put(`${dir}/${stem}.physics3.json`, '{}'),
    ...['m-01', 'm-02', 'm-03'].map((m) => put(`${dir}/Motion/${m}.motion3.json`, '{}'))]);
  await put('assets/Pia/Pia.model3.json', JSON.stringify({ Version: 3, FileReferences: { Moc: 'Pia.moc3', Textures: ['Pia.1024/texture_00.png'], Physics: 'Pia.physics3.json', Motions: { Idle: ['m-01', 'm-02', 'm-03'].map((m) => ({ File: `Motion/${m}.motion3.json` })) } } }));
  await files('assets/Pia', 'Pia', 1024);
  await put('img/live2d/hero/hero.model3.json', JSON.stringify({ Version: 3, FileReferences: { Moc: 'hero.moc3', Textures: ['hero.2048/texture_00.png'], Physics: 'hero.physics3.json',
    Expressions: [{ Name: 'sad', File: 'sad.exp3.json' }], Motions: { Idle: [{ File: 'Motion/m-01.motion3.json' }, { File: 'Motion/m-02.motion3.json' }] } } }));
  await files('img/live2d/hero', 'hero', 2048);
  await put('img/live2d/hero/sad.exp3.json', '{}');
  // Фон: любая картинка — без неё сборка сцен не нужна
  fs.mkdirSync(path.join(game, 'img', 'pictures'), { recursive: true });
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=816x624', '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', 'bg.png')]);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const face = (cmd, args) => c(357, ['Live2DInterfaceMZ', cmd, '', { modelName: 'ピア', ...args }]);
  const ces = [null,
    { id: 1, name: 'показать', list: [face('show'), face('scale', { scale: '2.6' }), face('pos', { x: '650', y: '350', dur: '1', wait: 'false' }), face('motion', { motionName: 'm-01', loop: 'false' })] },
    { id: 2, name: 'движение 2', list: [face('motion', { motionName: 'm-02', loop: 'true' })] },
    { id: 3, name: 'движение 3', list: [face('motion', { motionName: 'm-03', loop: 'true' })] },
    { id: 4, name: 'убрать', list: [face('hide')] }];
  const page = (list) => ({ conditions: {}, list, trigger: 0 });
  const scene = (ids, words) => page([c(231, [1, 'bg', 0, 0, 0, 0, 100, 100, 255, 0]), c(117, [ids[0]]), ...words.slice(0, 2).flatMap(line), c(117, [ids[1]]), ...words.slice(2).flatMap(line), c(117, [4]), ...line('после')]);
  const hero = page([c(231, [1, 'bg', 0, 0, 0, 0, 100, 100, 255, 0]), c(231, [5, '', 0, 0, 30, 40, 50, 50, 255, 0]), c(355, ["$gameScreen.live2d(5).setModel('hero')"]), c(655, [".setAnimation(0, 'Idle02').setExpression('sad');"]), ...['я', 'ты', 'он'].flatMap(line), c(235, [5]), ...line('после')]);
  await put('data/CommonEvents.json', JSON.stringify(ces));
  await put('data/MapInfos.json', JSON.stringify([null, { id: 1, name: 'Карта', parentId: 0, order: 1 }]));
  // Оригинал, копия в «комнате воспоминаний» (те же модели и движения, другой текст и порядок страниц), другая сцена и сцена героя
  await put('data/Map001.json', JSON.stringify({ events: [null,
    { id: 1, name: 'Сцена А', pages: [scene([1, 2], ['один', 'два', 'три', 'четыре'])] },
    { id: 2, name: 'Сцена А', pages: [scene([1, 2], ['uno', 'dos', 'tres', 'cuatro'])] },
    { id: 3, name: 'Сцена Б', pages: [scene([1, 3], ['пять', 'шесть', 'семь', 'восемь'])] },
    { id: 4, name: 'Герой', pages: [hero] }] }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const pia = index.albums.find((a) => a.live2d && a.live2d.model === 'assets/Pia/Pia.model3.json');
  const her = index.albums.find((a) => a.live2d && a.live2d.model === 'img/live2d/hero/hero.model3.json');
  // Модель Interface: две сцены (копия — один раз), с названиями по первой реплике; к ним — плитка «движение» в сводке
  assert.ok(pia.script, JSON.stringify(pia));
  assert.deepStrictEqual(pia.scenes.map((x) => x.t), ['Сцена А', 'Сцена Б']);
  assert.deepStrictEqual(pia.scenes.map((x) => x.f), [[0, 1], [0, 2]], 'файлы альбома — движения, что сцена играет');
  assert.ok(pia.scenes.every((x) => x.sum.a === 1 && x.sum.l === 4), JSON.stringify(pia.scenes));
  const s0 = await svc.scene('G', pia.key, null, { n: 0 });
  assert.strictEqual(s0.l2ds.length, 1);
  assert.deepStrictEqual(s0.l2ds[0].motions, [['m-01', 'Idle', 0], ['m-02', 'Idle', 1], ['m-03', 'Idle', 2]]);
  assert.deepStrictEqual(s0.steps.filter((x) => x.k === 'l2d').map((x) => [x.id, x.s, x.a, x.loop, !!x.off, x.at, x.c]), [
    ['i:ピア', 0, ['m-01'], false, false, [650, 350, 0.52, 0.52], 1], ['i:ピア', 0, ['m-02'], true, false, [650, 350, 0.52, 0.52], 1], ['i:ピア', undefined, undefined, undefined, true, undefined, undefined]]);
  assert.deepStrictEqual((await svc.scene('G', pia.key, null, { n: 1 })).steps.filter((x) => x.k === 'l2d' && !x.off).map((x) => x.a), [['m-01'], ['m-03']]);
  assert.strictEqual(await svc.scene('G', pia.key, null, { n: 2 }), null, 'третьей сцены нет: копия отсеяна');
  // Герой PictureLive2D: носитель — картинка без имени; файлы модели отдаются, ядро — нет: его грузит рамка проигрывателя на адресе игр
  assert.ok(her.script);
  const sh = await svc.scene('G', her.key);
  assert.deepStrictEqual(sh.steps.filter((x) => x.k === 'l2d').map((x) => [x.id, x.a, x.e, x.at]), [['p5', ['m-02'], 'sad', [30, 40, 0.5, 0.5]], ['p5', undefined, undefined, undefined]]);
  assert.strictEqual(sh.l2ds[0].core, 'js/plugins/live2dcubismcore.min.js');
  assert.equal(await svc.live2dFile('G', sh.l2ds[0].core), null);
  assert.equal((await svc.live2dFile('G', 'assets/Pia/Motion/m-01.motion3.json')).type, 'application/json');
  // Остальные альбомы без изменений: ни у одного нет сценария, кроме моделей
  assert.deepStrictEqual(index.albums.filter((a) => a.script).map((a) => a.key).sort(), [pia.key, her.key].sort());
});

test('галерея: Live2D в сценах — метки движений и места по умолчанию из параметров Live2DInterfaceMZ, имя движения (Name) из model3.json', async (t) => {
  const { findLive2D } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-l2tags-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const put = async (rel, data) => { await fsp.mkdir(path.dirname(path.join(root, rel)), { recursive: true }); await fsp.writeFile(path.join(root, rel), data); };
  const moc = Buffer.concat([Buffer.from('MOC3', 'latin1'), Buffer.from([4]), Buffer.alloc(64)]);
  await put('js/plugins.js', `var $plugins = [
  { name: "Live2DInterfaceMZ", status: true, parameters: { Modelcondition: '["{\\\\"Modelname\\\\":\\\\"ドール\\\\",\\\\"folderpath\\\\":\\\\"./assets/doll2/\\\\",\\\\"motiongroupnames\\\\":\\\\"\\\\\\\\"<m-01:Idle_1>\\\\\\\\\\\\\\\\n<m-02:Idle_2, Idle_3>\\\\\\\\"\\\\"}"]', vertical: "300", left: "90", middle: "400", right: "700", DefaultScale: "1.5" } },
  { name: "PictureLive2D", status: true, parameters: { "json file": '["h/h"]' } },
];`);
  await put('js/libs/live2dcubismcore.min.js', '/* MocVersion_42 */');
  await put('assets/doll2/doll2.model3.json', JSON.stringify({ Version: 3, FileReferences: { Moc: 'a.moc3', Textures: ['t.png'], Motions: { Idle: [{ File: 'a.motion3.json' }] } } }));
  await put('assets/doll2/a.moc3', moc); await put('assets/doll2/t.png', 'x'); await put('assets/doll2/a.motion3.json', '{}');
  await put('img/live2d/h/h.model3.json', JSON.stringify({ Version: 3, FileReferences: { Moc: 'a.moc3', Textures: ['t.png'], Motions: { Idle: [{ File: 'dir/a.motion3.json', Name: 'Happy' }] } } }));
  await put('img/live2d/h/a.moc3', moc); await put('img/live2d/h/t.png', 'x'); await put('img/live2d/h/dir/a.motion3.json', '{}');
  const found = await findLive2D(root);
  const iface = found.find((x) => x.via === 'if');
  assert.deepStrictEqual([iface.name, iface.tags, iface.def], ['ドール', { 'm-01': 'Idle_1', 'm-02': 'Idle_2, Idle_3' }, { x: 400, y: 300, k: 1.5, left: 90, middle: 400, right: 700 }]);
  const pic = found.find((x) => x.via === 'pic');
  assert.deepStrictEqual(pic.motions.map((m) => [m.name, m.base, m.mname]), [['a', 'a', 'Happy']]);
  assert.strictEqual(pic.tags, undefined);
});

// --- Галерея: правильность сборки ---
// Общая заготовка: игра во временной папке; png — заголовок нужного размера, у каждого файла своё «содержимое»
async function gallerySandbox(t, name = 'G') {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-g1-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, name);
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w, h, size = 200000) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = 2; b.writeUInt32BE(++uniq, size - 4); return b; };
  const put = (rel, data) => fsp.mkdir(path.dirname(path.join(game, rel)), { recursive: true }).then(() => fsp.writeFile(path.join(game, rel), data));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  svc.vision = { available: false, version: 'v', score: async () => 0 };
  const quiet = t.mock.method(console, 'log', () => {});
  t.after(() => quiet.mock.restore());
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  return { svc, game, png, put, c, build: async () => { await svc.runBuild(name, { done: 0, total: 0 }); return svc.cached(name); } };
}

test('сценарий «сцену зовут из пяти мест»: общее событие с CG, которое вызывают с пяти карт, остаётся сценой; вспомогательное (от тринадцати мест) — нет', async (t) => {
  const { png, put, c, build, game } = await gallerySandbox(t);
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const scene = (name, a, b) => ({ id: 0, name, list: [show(1, a), c(101), c(401, ['…']), show(1, b), c(101), c(401, ['…']), c(0)] });
  for (const n of ['n1', 'n2', 'h1', 'h2']) await put(`img/pictures/${n}.png`, png(816, 624));
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  // Сцена «Ночь» зовётся из пяти событий, «Помощник» — из четырнадцати (так зовут «показать портрет»)
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { ...scene('Ночь', 'n1', 'n2'), id: 1 }, { ...scene('Помощник', 'h1', 'h2'), id: 2 }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Город' }]));
  const call = (id) => [c(117, [id]), c(0)];
  const events = [null];
  for (let i = 0; i < 14; i++) events.push({ id: i + 1, name: `Дверь${i}`, pages: [{ list: call(i < 5 ? 1 : 2) }] });
  for (let i = 0; i < 9; i++) events.push({ id: 15 + i, name: `Дверь${i}b`, pages: [{ list: call(2) }] });
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify({ events }));
  const index = await build();
  const sceneAlbums = index.albums.filter((a) => a.key.startsWith('events/'));
  assert.ok(sceneAlbums.some((a) => /Ночь/.test(a.key) && a.files.length >= 2), JSON.stringify(index.albums.map((a) => [a.key, a.kind, a.files.length])));
  assert.ok(!sceneAlbums.some((a) => /Помощник/.test(a.key)), 'вспомогательное событие с картинками портретов сценой не стало');
});

test('галерея: «экран» — ещё и записанный размер и область интерфейса; полноэкранные CG не падают в «Прочее»', () => {
  const { classify, altScreens } = require('../src/services/gallery.js');
  // Pine Crest: окно 1110×624, область интерфейса 816×624, а картинки по размеру найдены 2220×1248 (двойной размер)
  const alt = altScreens({ w: 2220, h: 1248 }, { base: { w: 1110, h: 624 }, ui: { w: 816, h: 624 } });
  assert.deepStrictEqual(alt, [{ w: 1110, h: 624 }, { w: 816, h: 624 }]);
  const cg = { w: 816, h: 624, size: 300000 };
  assert.notStrictEqual(classify(cg, { w: 2220, h: 1248 }, 'img/pictures/ep-3/01.png'), 'cg');
  assert.strictEqual(classify(cg, { w: 2220, h: 1248, alt }, 'img/pictures/ep-3/01.png'), 'cg');
  // Растянутый другим плагином экран (×1,25, Clockwork Vale 2) своих размеров не добавляет, а область интерфейса не уже окна — тоже
  assert.deepStrictEqual(altScreens({ w: 1020, h: 778 }, { base: { w: 816, h: 624 } }), []);
  assert.deepStrictEqual(altScreens({ w: 1280, h: 720 }, { base: { w: 1280, h: 720 }, ui: { w: 1280, h: 720 } }), []);
});

test('сценарий «прозрачная CG над фоном»: склейка — фон во весь экран, фигура-слой между ними и CG сверху, без обрезки по рамке CG', async (t) => {
  const { svc, png, put, c, build, game } = await gallerySandbox(t);
  // Как в Thistle Tower: «3-0y bg» — плотный фон во весь экран, «1-0p 1» — мужчина (лёгкий слой), «1-0a N» — героиня на
  // прозрачном холсте (CG с прозрачными местами), сверху деталь. Прозрачный PNG — тип 6; рамки рисунка отдаёт замер
  const alpha = (size) => { const b = png(816, 624, size); b[25] = 6; return b; };
  await put('img/pictures/3-0y bg.png', alpha(200000));
  await put('img/pictures/1-0p 1.png', alpha(8000));
  for (const n of ['1-0a 1', '1-0a 2']) await put(`img/pictures/${n}.png`, alpha(200000));
  await put('img/pictures/3-0y smile.png', alpha(8000));
  const box = { '3-0y bg': [1, 1, 0, 0, 1, 1], '1-0a 1': [0.3, 0.5, 0.375, 0.04, 0.94, 1], '1-0a 2': [0.3, 0.5, 0.375, 0.04, 0.94, 1] };
  svc.opaqueShare = async (file) => { const m = box[path.basename(file, '.png')] || [0.1, 0.2, 0.4, 0.4, 0.6, 0.6]; return { share: m[0], cols: m[1], box: m.slice(2) }; };
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const msg = (text) => [c(101), c(401, [text])];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Поцелуй', list: [
    show(1, '3-0y bg'), show(2, '1-0p 1'), show(3, '1-0a 1'), ...msg('…'), show(3, '1-0a 2'), show(4, '3-0y smile'), ...msg('…'), c(0)] }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const index = await build();
  const ev = index.albums.find((a) => a.key.startsWith('events/'));
  assert.ok(ev, JSON.stringify(index.albums.map((a) => [a.key, a.kind, a.files.length])));
  const frames = await svc.scenesOf('G');
  const layers = ev.files.map((f) => frames[f.slice(4)] || []);
  assert.deepStrictEqual(layers.map((ls) => ls.map((l) => l.name)), [['3-0y bg', '1-0p 1', '1-0a 1'], ['3-0y bg', '1-0p 1', '1-0a 2', '3-0y smile']],
    'то, что видел игрок: фон, мужчина и героиня, а не одна героиня на чёрном');
  assert.ok(layers.every((ls) => !ls[0].crop), 'весь экран: фон закрывает его, обрезать по рамке героини нечего');
});

test('сценарий «фон в имени интерфейса»: «menu_bg», «Status_bg», «ステータス背景», полупрозрачный и сдвинутый фон полом под CG не становятся; фон с портретом без CG и под спрайтом из многих событий — не склейка', () => {
  const { composeFrames } = require('../src/services/galleryScenes.js');
  const kinds = { 'room bg': { kind: 'cg' }, 'BG_7-4': { kind: 'backdrop' }, 部屋背景: { kind: 'cg' }, menu_bg: { kind: 'backdrop' }, Status_bg: { kind: 'cg' }, ステータス背景: { kind: 'cg' },
    window_bg: { kind: 'cg' }, 'haze bg': { kind: 'cg', partial: true }, girl: { kind: 'cg', partial: true, uses: 5 }, man: { kind: 'layer' }, alice: { kind: 'portrait' },
    sprite: { kind: 'cg', partial: true, uses: 16 } };
  const p = (name, x = 0) => ({ name, x, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const names = (pics) => composeFrames([{ pics: pics.map((n) => (typeof n === 'string' ? p(n) : n)) }], (n) => kinds[n] || null)
    .map((x) => (x.layers ? x.layers.map((l) => l.name) : x.name));
  // Пол — плотный фон во весь экран под нижней CG; слой между ними — в склейке, портрет разговора — нет
  assert.deepStrictEqual(names(['room bg', 'alice', 'man', 'girl']), [['room bg', 'man', 'girl']]);
  assert.deepStrictEqual([names(['BG_7-4', 'girl']), names(['部屋背景', 'girl'])], [[['BG_7-4', 'girl']], [['部屋背景', 'girl']]]);
  // Интерфейс с фоном в имени, полупрозрачный и сдвинутый фон — не пол: CG, как раньше, целой картинкой
  for (const floor of ['menu_bg', 'Status_bg', 'ステータス背景', 'window_bg', p('room bg', 40)]) assert.deepStrictEqual(names([floor, 'girl']), ['girl'], JSON.stringify(floor));
  // Фон с прозрачными местами («haze bg») полом не бывает, но лежит во весь экран прямо под частичной CG — как пар под фигурой, он в кадре
  assert.deepStrictEqual(names(['haze bg', 'girl']), [['haze bg', 'girl']]);
  // Фон поверх CG — не пол под ней; фон и портрет без CG — не кадр сцены
  assert.deepStrictEqual(names(['girl', 'room bg']), ['girl']);
  assert.deepStrictEqual(names(['room bg', 'alice']), []);
  // CG из шестнадцати событий — спрайт разговора: пола под ней нет, как раньше (иначе каждый разговор в новой комнате — «сцена»)
  assert.deepStrictEqual(names(['room bg', 'sprite']), ['sprite']);
});

test('сценарий «спрайт разговора в новой комнате»: на полной сборке CG из многих событий (больше CG_REUSE·2) фон полом не берёт — ни склейки, ни сцены; CG одной сцены — берёт', async (t) => {
  const { svc, png, put, c, build, game } = await gallerySandbox(t);
  // «rage» — фигура на прозрачном холсте во весь экран, её показывают девять событий (разговоры в разных комнатах, как
  // «014Harbor_Stand_rage» у oaken quay), «girl» — такая же фигура одной сцены; bg_room… — плотные фоны по имени, h1, h2 — CG сцены
  const alpha = (size) => { const b = png(816, 624, size); b[25] = 6; return b; };
  for (const n of ['rage', 'girl']) await put(`img/pictures/${n}.png`, alpha(200000));
  for (let i = 1; i <= 8; i++) await put(`img/pictures/bg_room${i}.png`, png(816, 624));
  for (const n of ['h1', 'h2']) await put(`img/pictures/${n}.png`, png(816, 624));
  svc.opaqueShare = async (file) => (['rage', 'girl'].includes(path.basename(file, '.png')) ? { share: 0.5, cols: 0.6, box: [0.2, 0, 0.8, 1] } : { share: 1, cols: 1, box: [0, 0, 1, 1] });
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const msg = [c(101), c(401, ['…'])];
  const talks = Array.from({ length: 8 }, (_, i) => ({ id: i + 2, name: `Разговор ${i + 1}`, list: [show(1, `bg_room${i + 1}`), show(2, 'rage'), ...msg, c(0)] }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Ночь', list: [
    show(1, 'bg_room1'), show(2, 'rage'), ...msg, show(2, 'girl'), ...msg, show(3, 'h1'), ...msg, show(3, 'h2'), ...msg, c(0)] }, ...talks]));
  const index = await build();
  const kind = (n) => index.albums.find((a) => a.files.includes(`img/pictures/${n}.png`))?.kind;
  // Спрайт разговора — целой картинкой в своём альбоме CG, как раньше; фоны — в «Фонах»
  assert.deepStrictEqual([kind('rage'), kind('bg_room1')], ['cg', 'backdrop'], JSON.stringify(index.albums.map((a) => [a.key, a.kind, a.files])));
  const scenes = index.albums.filter((a) => a.key.startsWith('events/'));
  assert.ok(scenes.length === 1 && /Ночь/.test(scenes[0].key), `разговоры сценами не стали: ${scenes.map((a) => a.key)}`);
  const frames = await svc.scenesOf('G');
  const names = scenes[0].files.map((f) => (f.startsWith('@cg/') ? (frames[f.slice(4)] || []).map((l) => l.name) : path.basename(f, '.png')));
  assert.deepStrictEqual(names, [['bg_room1', 'girl']], 'фигура сцены — на своём фоне');
  assert.ok(Object.values(frames).every((ls) => !ls.some((l) => l.name === 'rage')), 'склейки со спрайтом разговора нет нигде');
});

test('сценарий «мусор среди CG»: чёрный кадр с шумом (затемнение, «END») — «Прочее», настоящая картинка — CG', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { svc, game, put, c, build } = await gallerySandbox(t);
  // Настоящие PNG: ffmpeg рисует чёрное поле с лёгким шумом (плотный файл, но разброса яркости почти нет) и яркую картинку
  const make = (file, src, vf) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', src, '-vf', vf, '-frames:v', '1', file]);
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  make(path.join(game, 'img', 'pictures', 'end.png'), 'color=c=black:s=816x624', 'noise=alls=3:allf=t');
  make(path.join(game, 'img', 'pictures', 'scene.png'), 'testsrc=s=816x624', 'noise=alls=40:allf=t');
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  const index = await build();
  const kind = (n) => index.albums.find((a) => a.key.endsWith(`/${n}`))?.kind;
  assert.strictEqual(kind('scene'), 'cg', JSON.stringify(index.albums.map((a) => [a.key, a.kind])));
  assert.strictEqual(kind('end'), 'other');
  // Замеры остаются рядом: следующая сборка не мерит заново
  assert.ok(fs.existsSync(path.join(svc.mediaDir, 'G', 'gallery-tones.json')));
  void c;
});

test('сценарий «портреты по эмоциям и слои сцены»: папка из трёх портретов одного размера — один альбом, папка слоёв сцены — альбом картинок и альбом слоёв', async (t) => {
  const { png, put, build, game } = await gallerySandbox(t);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  // Три эмоции одного размера — один альбом «noriko»; две — остаются как есть; корень «busts» не папка набора
  for (const n of ['ega', 'emi', 'ika']) await put(`img/pictures/busts/noriko/${n}.png`, png(400, 600, 20000));
  for (const n of ['a', 'b']) await put(`img/pictures/busts/pair/${n}.png`, png(400, 600, 20000));
  await put('img/pictures/lone.png', png(400, 600, 20000));
  // Папка слоёв: номера слоёв в начале имён; целые картинки (основа, варианты) и слои без лица
  for (const n of ['3-Base-7', '1-Base-2']) await put(`img/pictures/Sc1/${n}.png`, png(816, 624));
  for (const n of ['2-Face-1', '3-Eye-1', '4-Mouth-1']) await put(`img/pictures/Sc1/${n}.png`, png(816, 624, 20000));
  const index = await build();
  const by = (key) => index.albums.find((a) => a.key === key);
  assert.strictEqual(by('img/pictures/busts/noriko')?.files.length, 3, JSON.stringify(index.albums.map((a) => [a.key, a.kind, a.files.length])));
  assert.strictEqual(by('img/pictures/busts/noriko').kind, 'portrait');
  assert.ok(by('img/pictures/busts/pair/a') && by('img/pictures/busts/pair/b'), 'двух портретов мало');
  assert.strictEqual(by('img/pictures/Sc1')?.kind, 'cg');
  assert.strictEqual(by('img/pictures/Sc1').files.length, 2);
  assert.strictEqual(by('img/pictures/Sc1#layers')?.kind, 'layer');
  assert.strictEqual(by('img/pictures/Sc1#layers').files.length, 3);
  assert.ok(!index.albums.some((a) => /Sc1\/(Face|Eye|Mouth)$/.test(a.key)), 'слои одной сцены — не по альбому на слой');
});

test('сценарий «EPDS_Swap»: плагин-замена картинки ставит CG на второй номер, «EPDS_Clear» убирает', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const names = ['cg/a_1', 'cg/a_2'];
  const ctx = { names, has: (n) => names.includes(n), texts: {} };
  const list = [c(356, ['EPDS_Swap 0 0 cg\\\\a_1']), c(101), c(401, ['раз']), c(356, ['EPDS_Swap 0 0 cg\\a_2']), c(101), c(401, ['два']), c(356, ['EPDS_Clear']), c(0)];
  const r = runList(list, [], ctx);
  assert.deepStrictEqual(r.frames.filter((f) => f.msg).map((f) => f.pics.map((p) => p.name)), [['cg/a_1'], ['cg/a_2']]);
});

// Игра с системой CG из кода (Micoomer CG_System) и данными под другим расширением: тело и лицо встают на сцену
// Знак § — обратная кавычка, @{ — «${» (чтобы не мешали шаблонам самого теста)
const CODE_CG_FIXTURE = `
let $CG1=new CG_1;const CG_LAYER=[];
CG_LAYER[1]={body:{id:110,layer:1},face:{id:111,layer:2},move:{id:112,layer:3}};
function CG_1(){}
CG_1.prototype.setup=function(t,e){this._layerDB=CG_LAYER[1];this._actor=t;this._path=e;this._head=1;this._face=1;this._sw={move:0};this._size=t.bellysize||0;this.preload(e)};
CG_1.prototype.preload=async function(e){await Promise.all([]);this.initCG(e)};
CG_1.prototype.initCG=function(t){setCG(this._layerDB.body.id,§@{t}@{this._layerDB.body.layer}_@{this._head}_@{this._size}§,255);setCG(this._layerDB.face.id,§@{t}@{this._layerDB.face.layer}_@{this._face}§);$CGi._currentActiveCGid=1};
CG_1.prototype.changePart=function(t,e,i){var a;switch(e){case this._layerDB.face.layer:if(i)this._face=i;a=§@{this._path}@{e}_@{this._face}§;break}if(a)setCG(t,a,255)};
function setCG(t,e,i=255,a=false,r=0){const s=$gameScreen.picture(t);if(s){s._name=e;s._opacity=i}else{const n=a?-100:100;$gameScreen.showPicture(t,e,1,640,360,n,100,i,r)}}
function CG_System(){}
CG_System.prototype.reset=function(){this._currentActiveCGid=0};
let $CGi=new CG_System;
Micoomer.CGpluginCommand=Game_Interpreter.prototype.pluginCommand;
Game_Interpreter.prototype.pluginCommand=function(t,e){Micoomer.CGpluginCommand.call(this,t,e);if(t==="loadCG"){this.setCGPath(e[0],e[1]);return}var r=Number(e[0]);const s=CG_LAYER[$CGi._currentActiveCGid];switch($CGi._currentActiveCGid){case 1:switch(t){case"face":$CG1.changePart(s.face.id,s.face.layer,r);break}break}};
Game_Interpreter.prototype.setCGPath=function(t,e){$gameTemp._CGpath=§CG/@{t}/@{e}/§;this.identifyCG(t,e)};
Game_Interpreter.prototype.identifyCG=function(t,e){const i=t;if(!i)return;const a=$gameActors.actor(i);const r=CG_POSES[i]?.[e];if(!r)return;$CGi.reset();r.cg.setup(a,$gameTemp._CGpath)};
const CG_POSES=[];CG_POSES[1]={Garden:{cg:$CG1}};
$plugins=[{name:"Gimmer_FolderPictures",status:true,description:"",parameters:{}}];
`.replace(/§/g, '`').replace(/@\{/g, '${');

test('сценарий «система CG из кода»: сборка игры с упакованными данными без MapInfos — у сцены тело и лицо слоями по номерам картинок, альбом — CG, текст есть; оглавление без отметки packed собирается заново, обычной игры — нет', async (t) => {
  const LZ = require('lz-string');
  const { png, put, c, build, game, svc } = await gallerySandbox(t);
  const alpha = (size) => { const b = png(1280, 720, size); b[25] = 6; return b; };
  await put('img/pictures/CG/1/Garden/1_1_0.png', png(1280, 720));
  await put('img/pictures/CG/1/Garden/2_1.png', alpha(9000));
  await put('img/pictures/CG/1/Garden/2_3.png', alpha(9000));
  await put('js/game.js', CODE_CG_FIXTURE);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 1280, screenHeight: 720 } }));
  const say = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const ce = { id: 1, name: 'Garden', list: [c(356, ['loadCG 1 Garden']), ...say('раз'), c(356, ['face 3']), ...say('два'), c(0)] };
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.lzpack'), LZ.compressToBase64(JSON.stringify([null, ce])));
  // Расширение определяется по трём и больше стандартным именам
  for (const n of ['Actors', 'Items', 'Troops']) await fsp.writeFile(path.join(game, 'data', `${n}.lzpack`), LZ.compressToBase64('[null]'));
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify({ displayName: 'Дом', events: [null, { id: 1, name: 'Дверь', pages: [{ list: [c(117, [1]), c(0)] }] }] }));
  const index = await build();
  assert.strictEqual(index.packed, 'lzpack');
  assert.ok(index.codeCg >= 1);
  const album = index.albums.find((a) => a.key.startsWith('events/'));
  assert.ok(album, JSON.stringify(index.albums.map((a) => [a.key, a.kind, a.files.length])));
  assert.strictEqual(album.kind, 'cg');
  assert.ok(album.files.length >= 2 && album.files.every((f) => f.startsWith('@cg/')), JSON.stringify(album.files));
  assert.ok(album.script, 'у сцены есть сценарий с репликами');
  const frames = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8'));
  const stacks = album.files.map((f) => (frames[f.slice(4)] || []).map((l) => l.rel.split('/').pop()));
  assert.deepStrictEqual(stacks.slice(0, 2), [['1_1_0.png', '2_1.png'], ['1_1_0.png', '2_3.png']]);
  // Отметка packed пропала — оглавление собирается заново (память и замеры остаются), с отметкой — как есть
  svc.memo.delete('G');
  assert.ok(await svc.cached('G'));
  const file = svc.indexPath('G');
  const raw = JSON.parse(await fsp.readFile(file, 'utf8'));
  delete raw.packed;
  await fsp.writeFile(file, JSON.stringify(raw));
  // Прежнее оглавление отдаётся сразу, а пересборка уходит в фоновую очередь; человек «только что был» — фон её не начнёт, пока тест идёт
  svc.noteHuman();
  svc.memo.delete('G');
  assert.ok(await svc.cached('G'), 'прежнее оглавление открывается, пока собирается новое');
  assert.strictEqual(await svc.isStale('G'), true);
  raw.packed = 'lzpack';
  raw.codeCg = 999;
  await fsp.writeFile(file, JSON.stringify(raw));
  svc.memo.delete('G');
  assert.ok(await svc.cached('G'));
  assert.strictEqual(await svc.isStale('G'), true, 'другая версия правил CG из кода');
  // Обычная игра: ни упакованных данных, ни отметки — индекс годен
  const plain = await gallerySandbox(t, 'P');
  await fsp.writeFile(path.join(plain.game, 'data', 'System.json'), '{}');
  await plain.put('img/pictures/a.png', plain.png(816, 624));
  const pi = await plain.build();
  assert.ok(pi && !pi.packed && !pi.codeCg);
  plain.svc.memo.delete('P');
  assert.ok(await plain.svc.cached('P'));
});

test('сценарий «CG из кода, Gimmer»: «ShowPicture» плагина Gimmer_FolderPictures читаем только у игры с объявленным плагином', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const cgm = require('../src/services/galleryCodeCg.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const spec = cgm.detect(CODE_CG_FIXTURE);
  assert.ok(spec);
  const names = ['tut/a'];
  const list = [c(356, ['ShowPicture 120 tut\\a CENTER 640 360 100 100 255 0']), c(101), c(401, ['раз']), c(0)];
  const run = (codeCg) => runList(list, [], { names, has: (n) => names.includes(n), texts: {}, ...(codeCg ? { codeCg, codeNames: new Set() } : {}) });
  const names1 = (r) => r.frames.filter((f) => f.msg).map((f) => f.pics.map((p) => [p.name, p.o, p.x]));
  assert.deepStrictEqual(names1(run(null)), [], 'без системы CG команда неизвестна');
  assert.deepStrictEqual(names1(run({ ...spec, plugins: { gimmer: false, tddp: false } })), [], 'плагин не объявлен');
  assert.deepStrictEqual(names1(run({ ...spec, plugins: { gimmer: true, tddp: false } })), [[['tut/a', 1, 640]]]);
});

test('сценарий «служебные названия сцен»: «EV014s» и «Common Event 3» — не имя; «Имя:» и «【Имя】» — не название; одно имя у многих сцен — «имя — карта»; значки √ ○ △ и слитные слова', () => {
  const { sceneTitle, firstText, plainTitle, retitle } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = []) => ({ code, parameters, indent: 0 });
  assert.strictEqual(sceneTitle({ name: 'EV014s', where: 'Подвал', list: [c(401, ['Привет, герой'])] }, 0), 'Привет, герой');
  assert.strictEqual(sceneTitle({ name: 'Common Event 3', where: 'Подвал', list: [] }, 0), 'Подвал');
  // Подпись говорящего — не название: берём строку с текстом
  assert.strictEqual(firstText([c(401, ['Kohana:']), c(401, ['Хорошая погода'])]), 'Хорошая погода');
  assert.strictEqual(firstText([c(401, ['【Kohana】']), c(401, ['Хорошая погода'])]), 'Хорошая погода');
  assert.strictEqual(firstText([c(401, ['【Kohana】Хорошая погода'])]), 'Хорошая погода');
  assert.strictEqual(plainTitle('√ Сцена ○'), 'Сцена');
  assert.strictEqual(plainTitle('SceneKohanaGarden'), 'Scene Kohana Garden');
  assert.strictEqual(plainTitle('Thistle Tower'), 'Thistle Tower');
  // Имя события совпало с говорящим у трёх сцен: «имя — карта», и совпавшие дальше — с номером
  const say = (who) => [{ k: 'say', n: who, l: ['…'] }];
  const groups = [{ id: 'a', title: 'Kohana', script: say('Kohana') }, { id: 'b', title: 'Kohana', script: say('Kohana') }, { id: 'c', title: 'Kohana', script: say('Kohana') }, { id: 'd', title: 'Мария', script: say('Мария') }, { id: 'e', title: 'Баня', script: say('Мария') }];
  retitle(groups, [{ id: 'a', where: 'Подвал' }, { id: 'b', where: 'Подвал' }, { id: 'c', where: 'Лес' }, { id: 'd', where: 'Лес' }, { id: 'e', where: 'Лес' }]);
  assert.deepStrictEqual(groups.map((g) => g.title), ['Kohana — Подвал', 'Kohana — Подвал (2)', 'Kohana — Лес', 'Мария — Лес', 'Баня']);
});

test('сценарий «короткая версия сцены»: картинки позднего события разошлись по двум хозяевам — гость того, у кого больше половины', async (t) => {
  const { png, put, c, build, game } = await gallerySandbox(t);
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const say = (n) => Array.from({ length: n }, (_, i) => [c(101), c(401, [`Строка ${i} с текстом`])]).flat();
  for (const n of ['a1', 'a2', 'a3', 'a4', 'x1', 'x2']) await put(`img/pictures/${n}.png`, png(816, 624));
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  // «Полная» берёт a1…a4, «Другая» — x1, x2, а «Короткая» повторяет a1, a2, a3 и x1: три из четырёх у «Полной»
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Полная', list: [show(1, 'a1'), ...say(3), show(1, 'a2'), ...say(3), show(1, 'a3'), ...say(3), show(1, 'a4'), ...say(3), c(0)] },
    { id: 2, name: 'Другая', list: [show(1, 'x1'), ...say(3), show(1, 'x2'), ...say(3), c(0)] },
    { id: 3, name: 'Короткая', list: [show(1, 'a1'), ...say(4), show(1, 'a2'), ...say(4), show(1, 'a3'), ...say(4), show(1, 'x1'), ...say(4), c(0)] },
  ]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const index = await build();
  const host = index.albums.find((a) => /Полная/.test(a.key));
  assert.ok(host, JSON.stringify(index.albums.map((a) => [a.key, a.kind])));
  assert.ok((host.scenes || []).some((s) => /Короткая/.test(s.t)), 'короткая версия — гость «Полной»: ' + JSON.stringify(host.scenes));
});

test('галерея: общее событие со сценой — сценой остаётся при 12 вызовах и перестаёт быть ею при 13 (CE_CALLERS)', async (t) => {
  const { png, put, c, build, game } = await gallerySandbox(t);
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const scene = (id, name, a, b) => ({ id, name, list: [show(1, a), c(101), c(401, ['…']), show(1, b), c(101), c(401, ['…']), c(0)] });
  for (const n of ['p1', 'p2', 'q1', 'q2']) await put(`img/pictures/${n}.png`, png(816, 624));
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, scene(1, 'Двенадцать', 'p1', 'p2'), scene(2, 'Тринадцать', 'q1', 'q2')]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Город' }]));
  const events = [null];
  for (let i = 0; i < 25; i++) events.push({ id: i + 1, name: `Дверь${i}`, pages: [{ list: [c(117, [i < 12 ? 1 : 2]), c(0)] }] });
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify({ events }));
  const index = await build();
  const keys = index.albums.filter((a) => a.key.startsWith('events/')).map((a) => a.key);
  assert.ok(keys.some((k) => /Двенадцать/.test(k)), JSON.stringify(keys));
  assert.ok(!keys.some((k) => /Тринадцать/.test(k)), 'зовут из 13 мест — вспомогательное');
});

test('галерея: замеры яркости (gallery-tones.json) второй сборкой не повторяются, изменённый размер файла — меряется заново', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { svc, game, build } = await gallerySandbox(t);
  const make = (name, noise) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=816x624', '-vf', `noise=alls=${noise}:allf=t`, '-frames:v', '1', path.join(game, 'img', 'pictures', `${name}.png`)]);
  make('one', 40); make('two', 60);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  let calls = 0;
  const real = svc.tonesOf.bind(svc);
  svc.tonesOf = (...a) => { calls++; return real(...a); };
  await build();
  assert.strictEqual(calls, 2, 'первая сборка меряет оба файла');
  calls = 0;
  await build();
  assert.strictEqual(calls, 0, 'вторая берёт замеры из gallery-tones.json');
  make('two', 100);
  await build();
  assert.strictEqual(calls, 1, 'у изменённого файла другой размер — меряется заново, у второго нет');
});

test('галерея: обложка сцены со склейками — первая склейка, чья основа закрывает экран; нет такой — первый непустой кадр; ролики: петля 50×28 на экране 200×100 остаётся петлёй, без размера кадра и при сбое ffprobe — не деталь интерфейса', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-cover2-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data', 'movies']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (size = 6000) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(200, 16); b.writeUInt32BE(100, 20); b[24] = 8; b[25] = 6; b.writeUInt32BE(++uniq, size - 4); return b; };
  // Доли непрозрачного: стоящая фигура закрывает 60 % (плотная, но экран не закрывает), полный CG — всё, лицо — вставка
  const share = { aa_pose: 0.6, ab_full: 1, ac_lips: 0.1, ba_pose: 0.6, bb_lips: 0.1 };
  for (const n of Object.keys(share)) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(/lips/.test(n) ? 1000 : 6000));
  for (const n of ['small', 'nosize', 'fail', 'hud']) await fsp.writeFile(path.join(game, 'movies', `${n}.webm`), 'x');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const line = [c(101), c(401, ['…'])];
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 200, screenHeight: 100 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    // Сцена открывается фигурой, дальше — полный CG с лицом поверх: обложка — склейка, а не фигура
    { id: 1, name: 'С закрытием', list: [show(1, 'aa_pose'), ...line, show(2, 'ab_full'), show(3, 'ac_lips'), ...line, c(0)] },
    // Закрывающего экран нет ни среди файлов, ни среди склеек: обложка — первый непустой кадр
    { id: 2, name: 'Без закрытия', list: [show(1, 'ba_pose'), ...line, show(2, 'bb_lips'), ...line, c(0)] },
  ]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  svc.vision = { available: false, version: 'off' };
  svc.opaqueShare = async (file) => { const n = share[path.basename(file, '.png')]; return { share: n, cols: n < 0.3 ? 0.2 : 0.6, box: [0, 0, 1, 1] }; };
  // hud 30×20 — полоска интерфейса; small 50×28 — настоящая маленькая петля (1/4 экрана по ширине, площадь больше 5 %);
  // у nosize ffprobe не назвал размер кадра; у fail — не ответил совсем
  const answer = { hud: { duration: 1, audio: false, w: 30, h: 20 }, small: { duration: 1, audio: false, w: 50, h: 28 }, nosize: { duration: 1, audio: false }, fail: null };
  t.mock.method(svc, 'probe', async (file) => answer[path.basename(file, '.webm')]);
  const quiet = [t.mock.method(console, 'log', () => {}), t.mock.method(console, 'warn', () => {})];
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.forEach((m) => m.mock.restore());
  const scene = (n) => index.albums.find((a) => a.key.endsWith(`/${n}`));
  const withClose = scene('С закрытием'), without = scene('Без закрытия');
  assert.ok(withClose && without, JSON.stringify(index.albums.map((a) => [a.key, a.files])));
  assert.ok(withClose.files.some((f) => f.startsWith('@cg/')), 'в сцене есть склейка');
  assert.ok(withClose.cover.startsWith('@cg/'), `обложка — склейка с закрывающей основой: ${withClose.cover}`);
  assert.ok(!/aa_pose/.test(withClose.cover));
  assert.ok(without.cover.startsWith('@cg/') || without.cover.endsWith('ba_pose.png'), `обложка есть и не пустая заглушка: ${without.cover}`);
  assert.ok(without.files.includes(without.cover));
  const anim = (n) => index.albums.some((a) => a.kind === 'animation' && a.files.some((f) => f.endsWith(`${n}.webm`)));
  assert.deepStrictEqual(['hud', 'small', 'nosize'].map(anim), [false, true, true], 'полоска — не анимация, петля 50×28 и петля без размера — анимации');
  // Запись в кэше: у сбоя её нет (спросим снова, но не навсегда «деталь»), у ролика без размера — нули
  const cache = JSON.parse(await fsp.readFile(path.join(path.dirname(svc.indexPath('G')), 'gallery-probe.json'), 'utf8'));
  const rec = (n) => Object.entries(cache).find(([k]) => k.endsWith(`${n}.webm`))?.[1];
  assert.strictEqual(rec('fail'), undefined, 'сбой ffprobe в кэш не пишется');
  assert.deepStrictEqual(rec('nosize').slice(3), [0, 0]);
  assert.ok(!anim('fail'), 'ролик без ответа — обычное видео, не петля и не интерфейс');
});

test('галерея: размер экрана — показов картинок большого размера командой нет (имя с \\v[n], скрипт) — масштаб берётся по всем показам, экран не растягивается', async () => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'screen-zoom2-'));
  fs.mkdirSync(path.join(root, 'js'));
  fs.writeFileSync(path.join(root, 'js', 'plugins.js'), 'var $plugins = [{"name":"Community_Basic","status":true,"description":"","parameters":{"screenWidth":"1280","screenHeight":"960"}}];');
  try {
    const entries = new Map();
    for (let i = 0; i < 40; i++) entries.set(`img/pictures/cg${i}.png`, { w: 2560, h: 1920 });
    const show = (name, z) => ({ code: 231, indent: 0, parameters: [1, name, 0, 0, 0, 0, z, z, 255, 0] });
    const list = [];
    for (let i = 0; i < 20; i++) list.push(show('cg\\v[1]', 50));
    assert.deepStrictEqual(await new GalleryService().screenFor(root, entries, [{ list }]), { w: 1280, h: 960 });
    // Те же показы в 100 % — растянут, как и раньше
    assert.deepStrictEqual(await new GalleryService().screenFor(root, entries, [{ list: list.map((c) => show('cg\\v[1]', 100)) }]), { w: 2560, h: 1920 });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('галерея: заготовки поз — слова считаются в коде один раз на игру, а не на каждую папку; код плагинов в сумме ограничен; результат тот же', async (t) => {
  const { poseFrames, readDeclared, pluginCode } = require('../src/services/galleryPose.js');
  const files = ['body_a', 'body_b', 'eyes_a1', 'eyes_b1', 'mouth_a', 'mouth_b', 'hair_a', 'hair_b'].map((n) => ({ rel: `p/${n}.png`, name: n }));
  // Три мегабайта кода с редкими и частыми словами в кавычках
  const code = `${"'a' \"a\" 'b' ".repeat(100)}${'x = 1;\n'.repeat(400000)}`;
  const own = poseFrames('p', files, code);
  const freq = new Map(), declared = readDeclared(code);
  const shared = Array.from({ length: 40 }, () => poseFrames('p', files, code, declared, freq));
  assert.deepStrictEqual(shared[39], own, 'общий счёт слов даёт те же слои');
  assert.ok(freq.size > 0 && freq.size <= 10, `слов посчитано один раз: ${freq.size}`);
  assert.strictEqual(freq.get('a'), 200, 'слово в одинарных и двойных кавычках — обе записи');
  // Плагины больше общего предела не читаем целиком: остаток пропускается
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'pose-code-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'js', 'plugins'), { recursive: true });
  const big = Buffer.alloc(5 * 1024 * 1024, 97);
  for (const n of ['a', 'b', 'c', 'd', 'e']) await fsp.writeFile(path.join(root, 'js', 'plugins', `${n}.js`), big);
  const read = await pluginCode(root);
  assert.ok(read.length <= 16 * 1024 * 1024 + 8, `прочитано ${read.length}`);
  assert.ok(read.length >= 15 * 1024 * 1024, 'но три файла из пяти прочитаны');
});

test('галерея: склейка, которую убрали как «заготовку внутри большой сцены» (bigByBase), — сердечко уходит на кадр большой сцены, где все её слои на месте', () => {
  const { movedFrames } = require('../src/services/gallery.js');
  const layer = (rel) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  // Прежняя сборка: заготовка «основа + волосы» была кадром альбома; новая её не показывает, а в большой сцене те же слои с лицом
  const before = { small: [layer('base'), layer('hair')], single: [layer('base')] };
  const after = { small: [layer('base'), layer('hair')], big1: [layer('base'), layer('hair'), layer('face1')], big2: [layer('base'), layer('hair'), layer('face1'), layer('arms')], other: [layer('base'), layer('cloth')] };
  assert.deepStrictEqual(movedFrames(before, after, ['big1', 'big2', 'other']), { small: 'big1' }, 'к кадру с наименьшим числом чужих слоёв; кадр из одного слоя не переезжает');
  // Если заготовка в оглавлении осталась — переезда нет
  assert.deepStrictEqual(movedFrames(before, after, ['small', 'big1']), {});
});

test('галерея: composeFrames — слои стоячей фигуры (тело и лицо — портрет) не торчат из угла кадра; фон-слой («bg» в имени) под частичной CG — пол, а не тень над ним', () => {
  const { composeFrames } = require('../src/services/galleryScenes.js');
  const pic = (n, name, extra = {}) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
  const kinds = {
    'ev-down-skin': { kind: 'cg', partial: true, uses: 1 }, 'ev-down-shadow': { kind: 'layer', uses: 1 },
    'stand-hero-esc-body': { kind: 'portrait', uses: 1 }, 'stand-hero-esc-hair': { kind: 'layer', uses: 1 }, 'stand-hero-esc-ah': { kind: 'layer', uses: 1 },
    'stand-other-hair': { kind: 'layer', uses: 1 }, 'a bg': { kind: 'layer', uses: 1 }, 'a kage': { kind: 'layer', uses: 1 }, 'a fig': { kind: 'cg', partial: true, uses: 1 },
  };
  const shape = (pics) => composeFrames([{ pics }], (n) => kinds[n] || null).map((x) => (x.layers ? x.layers.map((l) => l.name) : x.name));
  // Тело стоячей фигуры отсеялось как портрет — её волосы и пятно уходят вместе с ним
  assert.deepStrictEqual(shape([pic(1, 'ev-down-skin'), pic(2, 'ev-down-shadow'), pic(5, 'stand-hero-esc-body'), pic(6, 'stand-hero-esc-hair'), pic(7, 'stand-hero-esc-ah')]), [['ev-down-skin', 'ev-down-shadow']]);
  // Слои семьи, где портрета в кадре нет, остаются
  assert.deepStrictEqual(shape([pic(1, 'ev-down-skin'), pic(2, 'ev-down-shadow'), pic(6, 'stand-other-hair')]), [['ev-down-skin', 'ev-down-shadow', 'stand-other-hair']]);
  // Фон-слой под тенью и фигурой — основа кадра; без «bg» в имени тень осталась бы основой
  assert.deepStrictEqual(shape([pic(1, 'a bg'), pic(2, 'a kage', { x: 10 }), pic(3, 'a fig')]), [['a bg', 'a kage', 'a fig']]);
});

// --- Обложки, подложка, флаг «первый вызов», заготовки из одного слоя (fix-g3) ---
test('галерея: обложка (coverPicker) — затемнение поверх основы, врезка-полоска и выезд с края экрана обложкой не бывают; целый файл раздела идёт раньше склеек; выбор следует за обрезкой', () => {
  const { coverPicker } = require('../src/services/gallery.js');
  const screen = { w: 200, h: 100 };
  const lay = (rel, extra = {}) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
  const entries = new Map([
    ['base.png', { w: 200, h: 100, alpha: true, opaque: 1, size: 50000 }],
    ['face.png', { w: 200, h: 100, alpha: true, opaque: 0.2, size: 4000 }],
    ['veil.png', { w: 200, h: 100, alpha: true, opaque: 1, size: 100 }],           // одноцветное затемнение: мелкое по весу
    ['raw.png', { w: 200, h: 100, alpha: true, opaque: 1, size: 60000 }],
  ]);
  const frames = {
    aaa: [lay('base.png'), lay('veil.png')],                                       // затемнение поверх основы
    bbb: [lay('base.png', { crop: [0, 0, 50, 20] }), lay('face.png')],             // врезка-полоска
    ccc: [lay('base.png', { y: 80 }), lay('face.png')],                            // начало выезда: видна пятая часть
    ddd: [lay('base.png'), lay('face.png')],
  };
  const kindOf = new Map([['raw.png', 'cg']]);
  const pick = (sorted) => coverPicker({ sorted, kind: 'cg', frames, entries, kindOf, screen })();
  assert.strictEqual(pick(['@cg/aaa', '@cg/bbb', '@cg/ccc', '@cg/ddd']), '@cg/ddd', 'затемнение, полоска и выезд — не обложка');
  // Целый файл раздела, что не слой склейки альбома, — раньше склеек; файл-основа склейки — нет
  assert.strictEqual(pick(['@cg/ddd', 'raw.png']), 'raw.png');
  kindOf.set('base.png', 'cg');
  assert.strictEqual(pick(['@cg/ddd', 'base.png']), '@cg/ddd', 'основа склейки — голая основа, не готовый CG');
  // Обрезка считается после выбора: тот же выбор, вызванный снова, видит полоску
  const late = coverPicker({ sorted: ['@cg/eee', '@cg/ddd'], kind: 'cg', frames: { ...frames, eee: [lay('base.png'), lay('face.png')] }, entries, kindOf, screen });
  assert.strictEqual(late(), '@cg/eee');
  frames.eee = [lay('base.png', { crop: [0, 0, 50, 20] }), lay('face.png')];
  const late2 = coverPicker({ sorted: ['@cg/eee', '@cg/ddd'], kind: 'cg', frames, entries, kindOf, screen });
  assert.strictEqual(late2(), '@cg/ddd');
});

test('галерея: прежняя обложка (head) остаётся, если она плотная картинка на весь экран — даже когда файл ушёл в склейки; прозрачную фигуру, затемнение и мелкий кусок заменяют', () => {
  const { coverPicker } = require('../src/services/gallery.js');
  const screen = { w: 200, h: 100 };
  const entries = new Map([
    ['base.png', { w: 200, h: 100, alpha: false, opaque: 1, size: 50000 }],       // плотная основа: прежняя обложка
    ['whole.png', { w: 200, h: 100, alpha: false, opaque: 1, size: 60000 }],
    ['piece.png', { w: 60, h: 40, alpha: true, opaque: 0.5, size: 3000 }],        // кусок тела на прозрачном и мелкий
    ['figure.png', { w: 200, h: 100, alpha: true, opaque: 0.3, size: 9000 }],     // прозрачная фигура на холсте
    ['veil.png', { w: 200, h: 100, alpha: true, opaque: 1, size: 100 }],          // одноцветное затемнение
  ]);
  const kindOf = new Map([['whole.png', 'cg'], ['piece.png', 'cg'], ['figure.png', 'cg'], ['veil.png', 'cg']]);
  const pick = (sorted, head) => coverPicker({ sorted, kind: 'cg', frames: {}, entries, kindOf, screen, head })();
  // Основа ушла из альбома (она под склейками в альбоме события), остался кусок: без head обложкой был бы он
  assert.strictEqual(pick(['piece.png']), 'piece.png');
  assert.strictEqual(pick(['piece.png'], 'base.png'), 'base.png', 'прежняя обложка — плотная основа, как была');
  // Прозрачная фигура в альбоме раньше целого файла: целый файл в альбоме лучше обложки, которой в альбоме уже нет
  assert.strictEqual(pick(['figure.png', 'whole.png'], 'base.png'), 'whole.png');
  // Файла в альбоме нет и ничего плотного не нашлось — тогда прежняя обложка (основа ушла в склейки)
  assert.strictEqual(pick(['figure.png'], 'base.png'), 'base.png');
  // Прозрачная фигура и затемнение — не обложка: прежняя была плоха, выбираем как всегда
  assert.strictEqual(pick(['figure.png', 'whole.png'], 'figure.png'), 'whole.png');
  assert.strictEqual(pick(['whole.png', 'veil.png'], 'veil.png'), 'whole.png');
  // Мелкий кусок — не плотная картинка на весь экран
  assert.strictEqual(pick(['whole.png', 'piece.png'], 'piece.png'), 'whole.png');
});

test('галерея: прежняя обложка — первый файл раздела — остаётся, если он плотный и не голая основа склейки; менять стоит только сломанное', () => {
  const { coverPicker } = require('../src/services/gallery.js');
  const screen = { w: 200, h: 100 };
  const entries = new Map([
    ['a.png', { w: 200, h: 100, alpha: false, opaque: 1, size: 50000 }],
    ['b.png', { w: 200, h: 100, alpha: false, opaque: 1, size: 60000 }],
    ['figure.png', { w: 200, h: 100, alpha: true, opaque: 0.3, size: 9000 }],
    ['base.png', { w: 200, h: 100, alpha: false, opaque: 1, size: 70000 }],
    ['face.png', { w: 40, h: 40, alpha: true, opaque: 0.5, size: 2000 }],
  ]);
  const kindOf = new Map([['a.png', 'cg'], ['b.png', 'cg'], ['figure.png', 'cg'], ['base.png', 'cg'], ['face.png', 'cg']]);
  const frames = { fff: [{ rel: 'base.png' }, { rel: 'face.png' }] };
  const pick = (sorted) => coverPicker({ sorted, kind: 'cg', frames, entries, kindOf, screen })();
  // Первый файл плотный — обложка как раньше, даже если склейка в альбоме стоит раньше и тоже годилась бы
  assert.strictEqual(pick(['a.png', 'b.png']), 'a.png');
  assert.strictEqual(pick(['@cg/fff', 'a.png']), 'a.png');
  // Первый файл — основа склейки (раньше он был целой картинкой, теперь без лица): обложка — склейка с лицом
  assert.strictEqual(pick(['@cg/fff', 'base.png']), '@cg/fff');
  // Первый файл — прозрачная фигура: сломано, берём другой
  assert.strictEqual(pick(['figure.png', 'b.png']), 'b.png');
});

test('галерея: цикл-счётчик порта «while (i < 90) { eval(`$pane${n} = i`) … }» даёт слоям свои номера: подложка с номером 71 лежит под слоями выше', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const script = (src) => src.split('\n').map((l, i) => c(i ? 655 : 355, [l]));
  const ctx = { names: ['cut/under', 'cut/skin'], has: (n) => ['cut/under', 'cut/skin'].includes(n), texts: {}, kind: () => 'cg', spines: [], l2d: [] };
  const loop = (limit) => `n = 1\ni = 71\nwhile (i < ${limit}) {\neval(\`$pane\${n} = i\`)\ni += 1\nn += 1\n}`;
  const show = (slot, name) => `$picture = screen.pictures[${slot}]\n$picture.show('${name}', 0, 0, 0, 100, 100, 255, 0)`;
  const names = (src) => runList([...script(`${src}`), c(101), c(401, ['…']), c(0)], [], ctx).frames.filter((f) => f.msg).map((f) => f.pics.map((p) => p.name).join());
  // $pane5 — это 75, а не 5: слой с кожей над подложкой 71, хотя показан раньше
  assert.deepStrictEqual(names(`${loop(90)}\n${show('$pane5', 'cut/skin')}\n${show(71, 'cut/under')}`), ['cut/under,cut/skin']);
  // Счётчик не известен числом — цикл не трогаем, как раньше (цифры в конце имени)
  assert.deepStrictEqual(names(`n = 1\nwhile (i < 90) {\neval(\`$pane\${n} = i\`)\ni += 1\nn += 1\n}\n${show('$pane5', 'cut/skin')}\n${show(71, 'cut/under')}`), ['cut/skin,cut/under']);
});

test('галерея: «Если переключатель включён» над двумя ветками с картинками, который событие само выключает дальше, — флаг «первый вызов»: неизвестный идёт по «иначе»', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (zoom) => c(231, [1, 'plate', 0, 0, 0, 0, zoom, zoom, 255, 0], 1);
  const body = (reset) => [c(111, [0, 99, 0]), show(30), c(0, [], 1), c(411), show(50), c(0, [], 1), c(412),
    ...(reset ? [c(121, [99, 99, 1])] : []), c(101), c(401, ['…']), c(0)];
  const main = (list) => runList(list, []).frames.filter((f) => f.msg && !f.alt).map((f) => f.pics.map((p) => p.zx).join('+'));
  assert.deepStrictEqual(main(body(true)), ['50'], 'переключатель неизвестен, и событие его же выключает — повторный вызов');
  assert.deepStrictEqual(main(body(false)), ['30'], 'без выключения — прежний порядок: первая ветка с картинками');
  assert.deepStrictEqual(main([c(121, [99, 99, 0]), ...body(true)]), ['30'], 'вызывающий включил — известное значение, первая ветка');
  // Ветки с разными картинками — это разные сцены, а не повтор: первая с картинками, как прежде
  const other = body(true); other[4] = c(231, [1, 'other', 0, 0, 0, 0, 50, 50, 255, 0], 1);
  assert.deepStrictEqual(runList(other, []).frames.filter((f) => f.msg && !f.alt).map((f) => f.pics.map((p) => p.name).join('+')), ['plate']);
});

test('галерея: заготовка из двух слоёв внутри большой сцены убирается из альбомов, и сердечко на её хэш находит новый адрес после пересборки (сквозной)', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-prep-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(816, 16); b.writeUInt32BE(624, 20); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, 41); return b; };
  for (const n of ['b1']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(200000));
  for (const n of ['b1_hair', 'b1_face', 'b1_face2']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(20000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const line = [c(101), c(401, ['…'])];
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const write = (list) => fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, ...list.map((l, i) => ({ id: i + 1, ...l }))]));
  const prepTwo = { name: 'Заготовка', list: [show(1, 'b1'), show(2, 'b1_hair'), c(0)] };
  const big = { name: 'Сцена', list: [show(1, 'b1'), show(2, 'b1_hair'), show(3, 'b1_face'), ...line, c(235, [3]), show(3, 'b1_face2'), ...line, c(0)] };
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: false, version: 'off' };
  const quiet = t.mock.method(console, 'log', () => {});
  t.after(() => quiet.mock.restore());
  // Первая сборка: заготовка «b1 + волосы» стоит одна — её кадр есть в оглавлении
  await write([prepTwo]);
  await svc.runBuild('G', { done: 0, total: 0 });
  const before = await svc.scenesOf('G');
  const small = Object.keys(before).find((h) => before[h].length === 2 && before[h][0].rel.endsWith('b1.png'));
  assert.ok(small, JSON.stringify(before));
  // Вторая: появилась большая сцена с теми же слоями — заготовка уходит в неё, сердечко на её хэш находит новый адрес
  await write([prepTwo, big]);
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const shown = new Set(index.albums.flatMap((a) => a.files));
  assert.ok(!shown.has(`@cg/${small}`), 'кадр заготовки убран из альбомов');
  const moved = JSON.parse(await fsp.readFile(svc.movedPath('G'), 'utf8'));
  const now = await svc.scenesOf('G');
  assert.ok(moved[small] && shown.has(`@cg/${moved[small]}`) && now[moved[small]].length > 2, `новый адрес: ${JSON.stringify(moved)}`);
});

test('галерея: composeFrames — фон с прозрачными местами и фон в папке «UI …» под частичной CG остаются в кадре; интерфейс («menu_bg», «window/…» из многих событий) — нет', () => {
  const { composeFrames } = require('../src/services/galleryScenes.js');
  const pic = (n, name, extra = {}) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
  const kinds = {
    'a fig': { kind: 'cg', partial: true, uses: 1 },
    '5-11y bg': { kind: 'cg', partial: true, uses: 1 },         // комната с вырезом под тело: сама частичная
    'menu_bg': { kind: 'cg', partial: true, uses: 1 },
    'UI parts/backimage-blue': { kind: 'backdrop', uses: 6 },    // плотный фон из папки «материалы интерфейса», 6 событий
    'window/panel': { kind: 'backdrop', uses: 40 },             // та же папка, но показывают многие события — интерфейс
  };
  const shape = (pics) => composeFrames([{ pics }], (n) => kinds[n] || null).map((x) => (x.layers ? x.layers.map((l) => l.name) : x.name));
  // Частичный фон под частичной CG: слово «bg» в имени не мешает быть слоем под ней
  assert.deepStrictEqual(shape([pic(1, '5-11y bg'), pic(2, 'a fig')]), [['5-11y bg', 'a fig']]);
  // Интерфейс по имени файла — по-прежнему не слой
  assert.deepStrictEqual(shape([pic(1, 'menu_bg'), pic(2, 'a fig')]), ['a fig']);
  // Слово папки не мешает фону, который показывают считанные сцены: он — пол под CG
  assert.deepStrictEqual(shape([pic(1, 'UI parts/backimage-blue'), pic(2, 'a fig')]), [['UI parts/backimage-blue', 'a fig']]);
  // Из многих событий — интерфейс, пола из него нет
  assert.deepStrictEqual(shape([pic(1, 'window/panel'), pic(2, 'a fig')]), ['a fig']);
});

// --- Вырезки без фона, у которых в склейках всегда есть пол ---
test('галерея: вырезка без фона, чья семья в склейках всегда лежит над полом, уходит в «Слои»; семья с вырезкой без пола или без склеек — остаётся в CG', () => {
  const { floorCutOf } = require('../src/services/gallery.js');
  const part = { alpha: true, opaque: 0.5 };
  const full = { alpha: false, opaque: 1 };
  const light = { alpha: true, opaque: 0.2 };
  const entries = new Map([
    ['pic/l1_floor.png', full], ['pic/l1_base1.png', part], ['pic/l1_cloth1.png', light], ['pic/l1_cloth2.png', light],
    ['pic/h_a_base.png', part], ['pic/h_a_cloth1.png', part], ['pic/h_a_cloth2.png', part],
    ['pic/z_pose1.png', part], ['pic/z_pose2.png', part],
  ]);
  const L = (...rels) => rels.map((rel) => ({ rel }));
  const frames = {
    one: L('pic/l1_floor.png', 'pic/l1_base1.png', 'pic/l1_cloth1.png'),
    // у семьи «h_a» одна склейка начинается с самой вырезки: пола под ней нет
    two: L('pic/h_a_base.png', 'pic/h_a_cloth1.png'),
    solo: L('pic/z_pose1.png'),
  };
  const cut = floorCutOf(frames, entries);
  assert.ok(cut('pic/l1_cloth2.png'), 'нетронутая сестра по имени над полом — вырезка');
  assert.ok(!cut('pic/h_a_cloth2.png'), 'семья без пола под одной из склеек остаётся в CG');
  assert.ok(!cut('pic/z_pose2.png'), 'семья без склеек из двух слоёв остаётся в CG');
  assert.ok(!cut('pic/l1_floor.png'), 'плотная картинка — не вырезка');
  // Семья, чьи вырезки в склейках лежат прямо на полу (фон + целая фигура), деталей не знает: сёстры — такие же целые кадры.
  // Сестра плотнее самой плотной детали семьи — тоже целый кадр. Не замеренная вырезка пол не заменяет и сама не вырезка
  const more = new Map([...entries, ['pic/k_a1.png', part], ['pic/k_a2.png', part],
    ['pic/m_body1.png', { alpha: true, opaque: 0.4 }], ['pic/m_hand1.png', { alpha: true, opaque: 0.1 }], ['pic/m_hand2.png', { alpha: true, opaque: 0.1 }], ['pic/m_hand3.png', { alpha: true, opaque: 0.8 }],
    ['pic/u_x1.png', { alpha: true }], ['pic/u_y1.png', part], ['pic/u_y2.png', part], ['pic/u_y3.png', part]]);
  const frames2 = { ...frames, a: L('pic/l1_floor.png', 'pic/k_a1.png'), b: L('pic/l1_floor.png', 'pic/m_body1.png', 'pic/m_hand1.png'),
    c: L('pic/u_x1.png', 'pic/u_y1.png', 'pic/u_y2.png') };
  const cut2 = floorCutOf(frames2, more);
  assert.ok(!cut2('pic/k_a2.png'), 'вырезка на полу без деталей поверх — целый кадр, сестра остаётся в CG');
  assert.ok(cut2('pic/m_hand2.png'), 'деталь на теле над полом — вырезка');
  assert.ok(!cut2('pic/m_hand3.png'), 'сестра плотнее деталей семьи — целый кадр');
  assert.ok(!cut2('pic/u_y3.png'), 'не замеренный файл пола не заменяет');
  // Вариант тела на другом варианте (почти та же плотность) — не деталь: семья остаётся целыми кадрами
  const stack = new Map([...more, ['pic/v_a1.png', part], ['pic/v_a2.png', part], ['pic/v_a3.png', part]]);
  assert.ok(!floorCutOf({ ...frames2, d: L('pic/l1_floor.png', 'pic/v_a1.png', 'pic/v_a2.png') }, stack)('pic/v_a3.png'), 'вариант на варианте — не деталь');
});

test('галерея: обложка — когда ничего не закрывает экран и альбом собран из одиночек, голую ступню на прозрачном заменяет вдвое более плотный файл; разница в сотые обложку не меняет', () => {
  const { coverPicker } = require('../src/services/gallery.js');
  const screen = { w: 200, h: 100 };
  const part = (opaque) => ({ w: 200, h: 100, alpha: true, opaque, size: 9000 });
  const entries = new Map([['foot.png', part(0.28)], ['tavern.png', part(0.61)], ['a.png', part(0.4)], ['b.png', part(0.45)]]);
  const kindOf = new Map([...entries.keys()].map((k) => [k, 'cg']));
  const pick = (sorted, gathered) => coverPicker({ sorted, kind: 'cg', frames: {}, entries, kindOf, screen, gathered })();
  assert.strictEqual(pick(['foot.png', 'tavern.png'], true), 'tavern.png');
  assert.strictEqual(pick(['a.png', 'b.png'], true), 'a.png');
  assert.strictEqual(pick(['foot.png', 'tavern.png']), 'foot.png', 'альбом не из одиночек — обложка как была');
});

test('галерея: имя картинки из функции, которой не знаем, — аргумент и хвост (варианты хвоста — файлы по началу), слишком общее имя по-прежнему не гадаем', () => {
  const { runList, evaluate, tokenize } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const msg = (t) => [c(101), c(401, [t])];
  const face = Array.from({ length: 60 }, (_, i) => `face_${String(i).padStart(4, '0')}`);
  const names = ['bg_forest', 'cg_a_0', 'cg_a_1', 'cg_b_1', 'body_x', ...face];
  const ctx = { names, has: (n) => names.includes(n) };
  const pics = (r) => r.frames.map((f) => f.pics.map((p) => p.name).join('+'));
  // Сборщик имени из плагина («SDN_GetEvFileName("имя", одежда)») дописывает хвост: не знаем какой, но начало — аргумент
  const env = { vars: new Map(), sw: new Map(), js: new Map() };
  assert.strictEqual(evaluate(tokenize('SDN_Name("cg_a", true)'), env), 'cg_a\u0001');
  assert.strictEqual(evaluate(tokenize('SDN_Name(1, 2)'), env).toString(), 'Symbol(unknown)', 'без строки в начале аргументов хвоста не угадать');
  assert.strictEqual(evaluate(tokenize('"x" + SDN_Name(a)'), env).toString(), 'x\u0001');
  // Без этого картинка выпадала: сцена оставалась с одним фоном, а вырезка без фона шла в альбом отдельно
  const call = [c(355, ['$gameScreen.showPicture(1,"bg_forest",0,0,0,100,100,255,0)']),
    c(355, ['$gameScreen.showPicture(10,SDN_Name("cg_a",true),0,0,0,100,100,255,0)']), ...msg('…'), c(0)];
  const r1 = runList(call, [], ctx);
  assert.deepStrictEqual(r1.frames.map((f) => f.pics.map((p) => p.n + ':' + p.name).join('+')), ['1:bg_forest+10:cg_a_0', '1:bg_forest+10:cg_a_1', '1:bg_forest+10:cg_a_0'], 'варианты хвоста — файлы по имени-началу (под репликой — первый), фон на месте');
  // Слишком общее имя (60 лиц на «face_» + номер) — по-прежнему не гадаем: первая по номеру была бы чужой чаще, чем нужной
  const wide = [c(355, ['$gameScreen.showPicture(1,"body_x",0,0,0,100,100,255,0)']),
    c(355, ['$gameScreen.showPicture(2,"face_" + ("000"+$gameVariables.value(9)).slice(-4),0,0,0,100,100,255,0)']), ...msg('…'), c(0)];
  assert.deepStrictEqual(pics(runList(wide, [], ctx)), ['body_x'], 'слишком общее имя — без картинки, а не сотни кадров');
  // Общего имени без знакомой части («\V[3]») по-прежнему нет, как и имени, под которое не подошёл ни один файл
  assert.deepStrictEqual(runList([c(231, [1, '\\V[3]', 0, 0, 0, 0, 100, 100, 255, 0]), ...msg('?'), c(0)], [], ctx).frames, []);
  assert.deepStrictEqual(runList([c(355, ['$gameScreen.showPicture(1,"zz_" + $gameVariables.value(9),0,0,0,100,100,255,0)']), ...msg('?'), c(0)], [], ctx).frames, []);
});

test('галерея: обложка (coverPicker) — склейка с основой, нарисованной почти прозрачной (op 1 — предзагрузка, op 50 — начало проявления), обложкой не бывает, если есть настоящий кадр', () => {
  const { coverPicker } = require('../src/services/gallery.js');
  const screen = { w: 200, h: 100 };
  const lay = (rel, extra = {}) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...extra });
  const entries = new Map([
    ['base.png', { w: 200, h: 100, alpha: true, opaque: 1, size: 50000 }],
    ['face.png', { w: 200, h: 100, alpha: true, opaque: 0.2, size: 4000 }],
  ]);
  const frames = {
    aaa: [lay('base.png', { op: 1 }), lay('face.png')],
    bbb: [lay('base.png', { op: 50 }), lay('face.png')],
    ccc: [lay('base.png', { op: 128 }), lay('face.png')],
    ddd: [lay('base.png'), lay('face.png')],
  };
  const pick = (sorted) => coverPicker({ sorted, kind: 'cg', frames, entries, kindOf: new Map(), screen })();
  assert.strictEqual(pick(['@cg/aaa', '@cg/bbb', '@cg/ddd']), '@cg/ddd', 'op 1 и op 50 — чёрный экран');
  assert.strictEqual(pick(['@cg/aaa', '@cg/ccc']), '@cg/ccc', 'op 128 — настоящее затемнение сцены, остаётся');
  assert.strictEqual(pick(['@cg/aaa', '@cg/bbb']), '@cg/aaa', 'других кадров нет — первый');
});

test('галерея: параллельная страница со вступлением и вечным циклом «показать следующий номер, стереть прошлый» (Dusk River) — шаг anim в сценарии, в кадре основа и один кадр петли', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, op = 255, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0], indent);
  const erase = (n, indent = 0) => c(235, [n], indent);
  const wait = (n, indent = 0) => c(230, [n], indent);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const sw = (s, on) => c(121, [s, s, on ? 0 : 1]);
  const names = ['cg', 'k1', 'k2', 'k3'];
  const ctx = { names, has: (n) => names.includes(n), movies: [], audio: () => null, kind: (n) => (names.includes(n) ? 'cg' : null) };
  const pn = (pics) => pics.filter((p) => Number(p.op ?? 255) > 0).map((p) => `${p.n}:${p.name}${p.par ? '*' : ''}`).join(' ');
  // Вступление: первый кадр проявляется за 30 кадров игры (дольше PAR_WAIT), предзагрузка номеров прозрачными, основа петли на 5.
  // Цикл без выхода: следующий номер — видимым, прошлый — стереть, три кадра игры
  const page = [show(9, 'k1', 0), c(232, [9, 0, 0, 0, 0, 0, 100, 100, 255, 0, 30, true]), wait(2),
    show(2, 'k1', 0), show(3, 'k2', 0), show(4, 'k3', 0), show(9, 'k2', 0), show(5, 'k1'),
    c(112), show(2, 'k1', 255, 1), erase(9, 1), wait(3, 1), show(3, 'k2', 255, 1), erase(2, 1), wait(3, 1),
    show(4, 'k3', 255, 1), erase(3, 1), wait(3, 1), show(9, 'k2', 255, 1), erase(4, 1), wait(3, 1), c(0, [], 1), c(413)];
  const ces = [null, { id: 1, trigger: 2, switchId: 7, list: page }];
  const r = runList([show(1, 'cg'), sw(7, true), ...line('a'), ...line('b')], ces, ctx, { pars: { ce: [{ id: 1, sw: 7, list: page }], maps: new Map(), battle: null }, self: 'm1e1p0' });
  const anim = r.scenario.find((x) => x.k === 'anim');
  assert.ok(anim, 'петля идёт в сцене');
  assert.deepStrictEqual([anim.loop, anim.par, anim.d], [true, true, [3, 3, 3, 3]], 'круг — только цикл, без вступления');
  assert.deepStrictEqual(anim.cells.map(pn), ['1:cg 2:k1* 5:k1*', '1:cg 3:k2* 5:k1*', '1:cg 4:k3* 5:k1*', '1:cg 5:k1* 9:k2*'],
    'номер, стёртый в начале круга, в начало круга не переносится');
  // Номер, которого не было до цикла, а в конце круга он есть, — в начале следующего круга стоит, как раньше
  const pile = [c(112), show(2, 'k1', 255, 1), wait(3, 1), show(2, 'k2', 255, 1), show(3, 'k3', 255, 1), wait(3, 1), c(0, [], 1), c(413)];
  const r2 = runList([show(1, 'cg'), sw(7, true), ...line('a')], [null, { id: 1, trigger: 2, switchId: 7, list: pile }], { ...ctx, parCycles: undefined }, { pars: { ce: [{ id: 1, sw: 7, list: pile }], maps: new Map(), battle: null }, self: 'm1e1p0' });
  assert.deepStrictEqual(r2.scenario.find((x) => x.k === 'anim').cells.map(pn), ['1:cg 2:k1* 3:k3*', '1:cg 2:k2* 3:k3*']);
});

test('галерея: вложенный цикл без выхода — круг внутреннего, за него песочница не идёт; «Прервать цикл» вложенного цикла внешний конечным не делает', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, op = 255, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0], indent);
  const erase = (n, indent = 0) => c(235, [n], indent);
  const wait = (n, indent = 0) => c(230, [n], indent);
  const line = (s) => [c(101, ['', 0, 0, 2, '']), c(401, [s])];
  const sw = (s, on) => c(121, [s, s, on ? 0 : 1]);
  const names = ['cg', 'k1', 'k2', 'k3'];
  const ctx = { names, has: (n) => names.includes(n), movies: [], audio: () => null, kind: (n) => (names.includes(n) ? 'cg' : null) };
  const pn = (pics) => pics.filter((p) => Number(p.op ?? 255) > 0).map((p) => `${p.n}:${p.name}${p.par ? '*' : ''}`).join(' ');
  const cells = (page) => {
    const r = runList([show(1, 'cg'), sw(7, true), ...line('a'), ...line('b')], [null, { id: 1, trigger: 2, switchId: 7, list: page }], { ...ctx },
      { pars: { ce: [{ id: 1, sw: 7, list: page }], maps: new Map(), battle: null }, self: 'm1e1p0' });
    const anim = r.scenario.find((x) => x.k === 'anim');
    return anim ? [anim.cells.map(pn), anim.d] : null;
  };
  // Внешний цикл без выхода: k1 один раз, потом внутренний без выхода (k2 ↔ k3 по соседним номерам) — игра крутит его; k1 после
  // внутреннего (номер 4) игра не покажет никогда
  const nested = [c(112), show(2, 'k1', 255, 1), wait(3, 1),
    c(112, [], 1), show(3, 'k2', 255, 2), erase(2, 2), wait(3, 2), show(2, 'k3', 255, 2), erase(3, 2), wait(3, 2), c(0, [], 2), c(413, [], 1),
    show(4, 'k1', 255, 1), erase(2, 1), wait(3, 1), c(0, [], 1), c(413)];
  assert.deepStrictEqual(cells(nested), [['1:cg 3:k2*', '1:cg 2:k3*'], [3, 3]], 'круг — внутренний цикл, без вступления и без того, что за ним');
  // Внешний цикл без выхода, внутри — конечный цикл с «Прервать цикл»: внешний — вечный, вступление (проявление за 30 кадров,
  // дольше PAR_WAIT) в круг не входит
  const outer = [show(9, 'k1', 0), c(232, [9, 0, 0, 0, 0, 0, 100, 100, 255, 0, 30, true]), wait(2),
    c(112), show(2, 'k2', 255, 1), erase(9, 1), wait(3, 1),
    c(112, [], 1), show(3, 'k3', 255, 2), erase(2, 2), wait(3, 2), c(113, [], 2), c(0, [], 2), c(413, [], 1),
    show(9, 'k1', 255, 1), erase(3, 1), wait(3, 1), c(0, [], 1), c(413)];
  assert.deepStrictEqual(cells(outer), [['1:cg 2:k2*', '1:cg 3:k3*', '1:cg 9:k1*'], [3, 3, 3]]);
  // «Прервать цикл» своего уровня или «Перейти к метке» — выход есть: вступление дольше PAR_WAIT, и петли нет, как до правки
  const exit = (cmd) => [show(9, 'k1', 0), c(232, [9, 0, 0, 0, 0, 0, 100, 100, 255, 0, 30, true]), wait(2),
    c(112), show(2, 'k2', 255, 1), erase(9, 1), wait(3, 1), show(9, 'k1', 255, 1), erase(2, 1), wait(3, 1), cmd, c(0, [], 1), c(413), c(118, ['end'])];
  assert.strictEqual(cells(exit(c(113, [], 1))), null);
  assert.strictEqual(cells(exit(c(119, ['end'], 1))), null);
  // «Прервать цикл» внешнего уровня, стоящий после конечного внутреннего цикла, — выход внешнего (внутренний цикл уже закрыт):
  // петли нет. «Перейти к метке» во внутреннем цикле уводит за оба: ни один не вечный
  const intro = [show(9, 'k1', 0), c(232, [9, 0, 0, 0, 0, 0, 100, 100, 255, 0, 30, true]), wait(2)];
  const after = [...intro, c(112), show(2, 'k2', 255, 1), erase(9, 1), wait(3, 1),
    c(112, [], 1), show(3, 'k3', 255, 2), erase(2, 2), wait(3, 2), c(113, [], 2), c(0, [], 2), c(413, [], 1),
    show(9, 'k1', 255, 1), erase(3, 1), wait(3, 1), c(113, [], 1), c(0, [], 1), c(413)];
  assert.strictEqual(cells(after), null);
  const jump = [...intro, c(112), show(2, 'k2', 255, 1), erase(9, 1), wait(3, 1),
    c(112, [], 1), show(3, 'k3', 255, 2), erase(2, 2), wait(3, 2), c(119, ['end'], 2), c(0, [], 2), c(413, [], 1),
    show(9, 'k1', 255, 1), erase(3, 1), wait(3, 1), c(0, [], 1), c(413), c(118, ['end'])];
  assert.strictEqual(cells(jump), null);
  // Внешний цикл выходит своим «Прервать цикл» только после внутреннего без выхода: до выхода игра не дойдёт — круг внутреннего
  const stuck = [c(112), show(2, 'k1', 255, 1), wait(3, 1),
    c(112, [], 1), show(3, 'k2', 255, 2), erase(2, 2), wait(3, 2), show(2, 'k3', 255, 2), erase(3, 2), wait(3, 2), c(0, [], 2), c(413, [], 1),
    c(113, [], 1), c(0, [], 1), c(413)];
  assert.deepStrictEqual(cells(stuck), [['1:cg 3:k2*', '1:cg 2:k3*'], [3, 3]]);
});

test('галерея: тряска экрана — направление: плагин игры трясёт вверх-вниз (код плагина, не имя), DirectivityShake — угол ближайшей тряски', async () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const shake = () => c(225, [1, 9, 20, false]);
  const ctx = { names: ['cg'], has: (n) => n === 'cg', movies: [], audio: () => null, kind: () => 'cg' };
  const list = [c(231, [1, 'cg', 0, 0, 0, 0, 100, 100, 255, 0]), shake(), c(357, ['DirectivityShake', 'SHAKE_SETTING', 'シェイク指向設定', { rotation: '45', sinWave: 'false' }]), shake(), shake()];
  const angles = (r) => r.scenario.filter((x) => x.k === 'fx' && x.t === 'shake').map((x) => x.a ?? 0);
  assert.deepStrictEqual(angles(runList(list, [], ctx)), [0, 45, 0], 'вбок; угол плагина — на одну тряску');
  assert.deepStrictEqual(angles(runList(list, [], { ...ctx, shake: 90 })), [90, 45, 90], 'игра трясёт вверх-вниз');
  // Плагин узнаём по коду Spriteset_Base.updatePosition: shake() прибавляется к y, а не к x; выключенный и вернувший x — не в счёт
  const fs = require('fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shake-'));
  try {
    fs.mkdirSync(path.join(dir, 'js', 'plugins'), { recursive: true });
    const code = (axis) => `Spriteset_Base.prototype.updatePosition = function() {\n    var screen = $gameScreen;\n    this.x = 0;\n    this.y = 0;\n    this.${axis} += Math.round(screen.shake());\n};\n`;
    fs.writeFileSync(path.join(dir, 'js', 'plugins', 'Yure.js'), code('y'));
    fs.writeFileSync(path.join(dir, 'js', 'plugins', 'Back.js'), code('x'));
    const write = (list) => fs.writeFileSync(path.join(dir, 'js', 'plugins.js'), `var $plugins =\n${JSON.stringify(list.map(([name, status]) => ({ name, status, description: '', parameters: {} })))};\n`);
    const { shakeAngle } = require('../src/services/gallery.js');
    write([['Yure', true]]);
    assert.strictEqual(await shakeAngle(dir), 90);
    write([['Yure', false]]);
    assert.strictEqual(await shakeAngle(dir), 0);
    write([['Yure', true], ['Back', true]]);
    assert.strictEqual(await shakeAngle(dir), 0, 'последний переписавший — вбок');
    write([['../Yure', true]]);
    assert.strictEqual(await shakeAngle(dir), 0, 'имя с путём не читаем');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('галерея: тряска — тело updatePosition до парной скобки (объект внутри не обрезает), DirectivityShake ждёт ближайшую тряску, угол 0 — как у игры', async () => {
  const fs = require('fs');
  const { shakeAngle } = require('../src/services/gallery.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shake2-'));
  try {
    fs.mkdirSync(path.join(dir, 'js', 'plugins'), { recursive: true });
    // Объектный литерал с «};» на своей строке до shake(): по первой «};» тело кончилось бы раньше
    fs.writeFileSync(path.join(dir, 'js', 'plugins', 'Yure2.js'), 'Spriteset_Base.prototype.updatePosition = function() {\n    var o = {\n        a: "}"\n    };\n    // }\n    this.x = 0;\n    this.y = 0;\n    this.y += Math.round($gameScreen.shake());\n};\nSpriteset_Base.prototype.other = function() {\n    this.x += $gameScreen.shake();\n};\n');
    fs.writeFileSync(path.join(dir, 'js', 'plugins.js'), `var $plugins =\n${JSON.stringify([{ name: 'Yure2', status: true, description: '', parameters: {} }])};\n`);
    assert.strictEqual(await shakeAngle(dir), 90, 'вторая функция ниже — не тело updatePosition');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = []) => ({ code, parameters, indent: 0 });
  const ctx = { names: ['cg'], has: (n) => n === 'cg', movies: [], audio: () => null, kind: () => 'cg' };
  const angles = (list, cx = ctx) => runList(list, [], cx).scenario.filter((x) => x.k === 'fx' && x.t === 'shake').map((x) => x.a ?? 0);
  const set = (rotation) => c(357, ['DirectivityShake', 'SHAKE_SETTING', 'シェイク指向設定', { rotation: String(rotation), sinWave: 'false' }]);
  const shake = c(225, [1, 9, 20, false]);
  const say = [c(101, ['', 0, 0, 2, '']), c(401, ['a'])];
  // Плагин держит угол до конца следующей тряски, хоть она после реплик; дальше — снова как у игры
  assert.deepStrictEqual(angles([c(231, [1, 'cg', 0, 0, 0, 0, 100, 100, 255, 0]), set(30), ...say, ...say, shake, shake]), [30, 0]);
  // Угол 0 — плагин не вмешивается: у игры, что трясёт вверх-вниз, так и остаётся; новый угол заменяет прежний
  assert.deepStrictEqual(angles([set(45), set(0), shake, set(10), set(-90), shake], { ...ctx, shake: 90 }), [90, -90]);
});

test('галерея: петля параллельной страницы без метки cyc — как до правки: мигание и проявление поверх основы — не анимация, смена картинки под одним номером — анимация', () => {
  const { cycleFrom } = require('../src/services/galleryScenes.js');
  const pic = (n, name, op = 255) => ({ n, name, x: 0, y: 0, zx: 100, zy: 100, op });
  const pics = (...list) => ({ k: 'pics', pics: list });
  const wait = (n) => ({ k: 'wait', n });
  const all = () => true;
  assert.strictEqual(cycleFrom([pics(pic(1, 'cg'), pic(2, 'x')), wait(5), pics(pic(1, 'cg')), wait(5)], all, false), null, 'мигание');
  assert.strictEqual(cycleFrom([pics(pic(1, 'cg'), pic(2, 'x', 0)), wait(3), pics(pic(1, 'cg'), pic(2, 'x', 128)), wait(3)], all, false), null, 'проявление');
  const r = cycleFrom([wait(2), pics(pic(1, 'cg'), pic(2, 'k1')), wait(3), pics(pic(1, 'cg'), pic(2, 'k2')), wait(3), pics(pic(1, 'cg'), pic(2, 'k3')), wait(4)], all, false);
  assert.deepStrictEqual([r.frames.map((f) => f.pics.map((p) => p.name).join(' ')), r.frames.map((f) => f.d), r.at, r.len],
    [['cg k1', 'cg k2', 'cg k3'], [3, 3, 6], [0, 3, 6], 12], 'пауза до первого кадра — хвост последнего');
  // Номер, которого нет в начале круга, переносится из конца прошлого прохода (без метки cyc — всегда)
  const carry = cycleFrom([pics(pic(1, 'cg'), pic(2, 'k1')), wait(3), pics(pic(1, 'cg'), pic(2, 'k2'), pic(3, 'h')), wait(3)], all, false);
  assert.deepStrictEqual(carry.frames.map((f) => f.pics.map((p) => `${p.n}:${p.name}`).join(' ')), ['1:cg 2:k1 3:h', '1:cg 2:k2 3:h']);
  const once = cycleFrom([pics(pic(1, 'cg'), pic(2, 'k1')), wait(3), pics(pic(1, 'cg'), pic(2, 'k2')), wait(3), pics(pic(1, 'cg'), pic(2, 'k3'))], all, true);
  assert.deepStrictEqual([once.frames.length, once.once, once.len], [3, true, 7]);
});
