// Сцены: сценарии и реплики, «Как открыть», прохождения игрока, подписи и названия, строгий отбор кадров и поиск похожих.
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const { API, nativeFetch, dbService, llm, fakeLLM, makeGame, b2Db, b2Key, b2Translate, titlesRig, hiddenDb } = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

test('сцены-гости альбома: у каждой своё событие — в счёте «Ещё не видели», на картах невиденных сцен и в строках библиотеки; прежняя сборка — гость без события', async (t) => {
  const gallery = require('../src/services/gallery.js');
  const { sceneCounts, sceneMaps, eventOfScene } = require('../src/services/sceneUnlock.js');
  const { tabRows } = require('../src/services/libraryScenes.js');
  const albums = [
    { key: 'events/1/A', ev: 'm5e1p0', files: ['a'], script: true, scenes: [{ t: 'A', f: [0] }, { t: 'Б', f: [0], ev: 'm6e2p1' }, { t: 'В', f: [0], ev: 'ce3' }, { t: 'Г', f: [0] }] },
    { key: 'pictures/p', files: ['b'], script: true, scenes: [{ t: 'Д', f: [0], ev: 'm7e1p0' }] },    // своей сцены нет — первая тоже гость
  ];
  t.mock.method(gallery, 'cached', async () => ({ albums }));
  assert.deepStrictEqual(await sceneCounts('G', [{ kind: 'scene', key: '6:2:1' }]), { total: 4, found: 1 });
  const maps = await sceneMaps('G', [{ kind: 'scene', key: '5:1:0' }]);
  assert.deepStrictEqual([maps.sceneCes, maps.unseenMaps], [[3], [6, 7]], 'сцена альбома найдена, а его гости — нет');
  assert.deepStrictEqual(tabRows(albums, false).map((r) => [r.title, r.ev || '']), [['A', 'm5e1'], ['Б', 'm6e2'], ['В', 'ce3'], ['Г', ''], ['Д', 'm7e1']]);
  assert.deepStrictEqual([0, 1, 2, 3].map((n) => eventOfScene(albums[0], n)), ['m5e1', 'm6e2', 'ce3', '']);
  // Своей сцены у альбома нет, но событие у него есть: первая строка — гость, и событие у неё своё, а не альбома
  const guest = { key: 'events/3/C', ev: 'm8e1p0', files: ['c'], script: true, scenes: [{ t: 'Е', f: [0], ev: 'm9e2p0' }, { t: 'Ж', f: [0], ev: 'ce4' }] };
  assert.deepStrictEqual(tabRows([guest], false).map((r) => r.ev), ['m9e2', 'ce4']);
});

// --- Сцены из событий (services/galleryScenes.js): кадры из слоёв, которых нет файлами ---
test('галерея: сцена-панель — реплики плагином (лог боя), стопка деталей на одном месте без CG; интерфейс и чужое место — не в ней', () => {
  const { runList, analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, x = 0) => c(231, [n, name, 0, 0, x, 0, 100, 100, 255, 0]);
  // Бой Wren and Lumi: реплики — только командой BattleLogOutput, окна сообщения нет
  const log = (t) => c(357, ['BattleLogOutput', 'OUTPUT_LOG', 'バトルログ出力', { message: t, pushBaseLine: 'false', waitCount: '0' }]);
  const list = [show(99, 'HUD_battle/battle_k02'), show(21, 'battle/base', 648), show(22, 'battle/phair', 640), log('Ora!'),
    show(28, 'battle/glint', 640), show(29, 'battle/face_21', 648), log('Nooo!'), show(29, 'battle/face_22', 648), log('…'), c(0)];
  const r = runList(list, []);
  assert.deepStrictEqual(r.frames.filter((f) => f.msg).map((f) => f.pics.map((p) => p.name).join('+')), [
    'battle/base+battle/phair+HUD_battle/battle_k02',
    'battle/base+battle/phair+battle/glint+battle/face_21+HUD_battle/battle_k02',
    'battle/base+battle/phair+battle/glint+battle/face_22+HUD_battle/battle_k02',
  ]);
  // CG нет: детали — «персонажи» и слои, интерфейс — «прочее». Сцена — стопка с основы, интерфейс боя (x=0) — не её часть
  const kinds = { 'battle/base': 'portrait', 'battle/phair': 'layer', 'battle/glint': 'layer', 'battle/face_21': 'portrait', 'battle/face_22': 'portrait', 'HUD_battle/battle_k02': 'other' };
  const { groups } = analyze([{ id: 'ce1', name: '追いはぎ戦闘', where: '', list }], [], (n) => kinds[n] || null);
  assert.strictEqual(groups.length, 1);
  assert.strictEqual(groups[0].panel, true);
  assert.deepStrictEqual(groups[0].finished.map((x) => x.layers.map((l) => l.name.split('/')[1]).join('+')), ['base+phair', 'base+phair+glint+face_21', 'base+phair+glint+face_22']);
  // Портрет разговора на одном месте с лицом — тоже кандидат: сцена ли это, решает распознавание, а не правила
  const talk = [show(1, 'stand/body', 100), show(2, 'stand/face_smile', 100), ...[c(101), c(401, ['Привет'])], show(2, 'stand/face_sad', 100), c(101), c(401, ['Пока']), c(0)];
  const t2 = analyze([{ id: 'ce2', name: 'Разговор', where: '', list: talk }], [], () => 'portrait');
  assert.deepStrictEqual(t2.groups.map((g) => [g.panel, g.finished.length]), [[true, 2]]);
  // Карточка (CG), мелькнувшая в одной реплике разговора, не делает его сценой из одной голой картинки: группа — панель из кадров портретов
  const withCard = [show(1, 'sp/ann', 100), show(2, 'sp/mood_a', 100), c(101), c(401, ['Привет']), show(2, 'sp/mood_b', 100), c(101), c(401, ['Пока']),
    show(3, 'sp/card', 0), c(101), c(401, ['Вот']), c(0)];
  const t3 = analyze([{ id: 'ce4', name: 'Разговор с карточкой', where: '', list: withCard }], [], (n) => (n === 'sp/card' ? 'cg' : n === 'sp/ann' ? 'portrait' : 'layer'));
  assert.deepStrictEqual(t3.groups.map((g) => [g.panel, g.finished.length >= 2]), [[true, true]]);
  // Одна картинка без деталей поверх — не панель
  assert.deepStrictEqual(analyze([{ id: 'ce3', name: 'Один', where: '', list: [show(1, 'a'), c(101), c(401, ['…']), show(1, 'b'), c(101), c(401, ['…']), show(1, 'c'), c(101), c(401, ['…']), c(0)] }], [], () => 'portrait').groups, []);
});

test('галерея: сцена, которую показывают пять событий (комната воспоминаний, повторы), — по-прежнему общая картинка, не CG: копии одной сцены не считаются отдельно', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const ev = (id, map, ...names) => ({ id, name: id, where: '', map, ev: 1, list: [...names.map((nm, i) => show(i + 1, nm)), c(101), c(401, ['…']), c(0)] });
  const kinds = { a: 'cg', b: 'cg', c: 'cg' };
  const run = (k) => analyze(Array.from({ length: k }, (_, i) => ev(`m${i + 1}e1p0`, i + 1, 'a', 'b', 'c')), [], (n) => kinds[n] || null).groups.length;
  assert.strictEqual(run(2), 2, 'два события с теми же картинками — CG, у каждого своя группа');
  assert.strictEqual(run(5), 0, 'пять событий с теми же картинками (больше CG_REUSE) — картинки общие, как и было: копии не склеиваются в одну сцену');
});

test('галерея: реплики плагинов — DialogFromCSVwithPic (текст из CSV) и окно выбора LL_GalgeChoiceWindow; альбомы те же', () => {
  const { runList, analyze, dialogCsv, csvDialog, galgeChoice } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const short = (x) => (x.k === 'pics' ? `pics:${x.pics.map((p) => p.name).join('+')}` : x.k === 'say' ? `say:${x.n || ''}|${x.l.join('/')}` : x.k === 'choice' ? `choice:${x.o.join(',')}:${x.i}` : `${x.k}`);
  // Таблица, как её читает плагин: блоки по 4 строки, без кавычек, BOM и CRLF, повтор id — побеждает последний
  const t = dialogCsv('﻿1,\\px[114]Bob,Hello.\r\n,,Second line.\r\n,,\r\n,,\r\n' + '\n,,\n,,\n,,\n' + '2,Ann,"a, b",x\n,,c\n,,\n,,\n' + '21.8,Cid,first\n,,\n,,\n,,\n' + '21.8,Dan,last\n,,\n,,\n,,\n' + ',Nobody,skipped\n,,\n,,\n,,\n' + '9, Eve , end ');
  assert.deepStrictEqual(t.get('1'), { name: '\\px[114]Bob', lines: ['Hello.', 'Second line.', '', ''] });
  assert.deepStrictEqual(t.get('2'), { name: 'Ann', lines: ['"a', 'c', '', ''] }, 'кавычки не разбираем, лишние столбцы — мимо');
  assert.strictEqual(t.get('21.8').name, 'Dan');
  assert.ok(!t.has(''), 'пустой id пропущен');
  assert.deepStrictEqual(t.get('9'), { name: 'Eve', lines: ['end', '', '', ''] }, 'строк в конце файла нет — пустые');
  assert.strictEqual(t.size, 4);
  assert.deepStrictEqual([...dialogCsv('\n,,x\n,,y\n,,z\n5,A,ok\n').keys()], ['5'], 'пустая первая строка пропускает блок целиком');
  const csvCmd = (id, file = 'Talk.csv', extra = {}) => c(357, ['DialogFromCSVwithPic', 'showDialogById', '', { dialogId: id, csvFile: file, position: 'Bottom', pictureName: '!Dialog', pictureId: '95', ...extra }]);
  assert.ok(csvDialog(csvCmd('1')));
  assert.ok(csvDialog(c(357, ['sub/DialogFromCSVwithPic', 'showDialogById', '', { dialogId: '1', csvFile: 'a.csv' }])), 'плагин в подпапке');
  assert.strictEqual(csvDialog(csvCmd('')), null);
  assert.strictEqual(csvDialog(c(357, ['DialogFromCSVwithPic', 'showDialogById', '', { dialogId: 1, csvFile: 'a.csv' }])), null, 'число вместо строки: плагин такой id не находит');
  assert.strictEqual(csvDialog(c(356, ['DialogFromCSVwithPic showDialogById 1'])), null);
  const names = ['cg/body', 'cg/over', '!dialog', 'cg/x'];
  const table = new Map([['talk.csv', dialogCsv('1,\\px[114]Bob,Hello.\n,,Second line.\n,,\n,,\n3,,\n,,\n,,\n,,\n')]]);
  const dialog = (f, id) => table.get(f.toLowerCase())?.get(id) || null;
  const ctxOf = (d) => ({ names, has: (n) => names.includes(n), texts: d ? { dialog: d } : {} });
  const list = [show(1, 'cg/body'), csvCmd('1'), c(657, ['dialogId = 1']), show(2, 'cg/over'), csvCmd('2'), csvCmd('3'), c(0)];
  const r = runList(list, [], ctxOf(dialog));
  assert.deepStrictEqual(r.scenario.map(short), ['pics:cg/body', 'say:\\px[114]Bob|Hello./Second line.', 'pics:cg/body+cg/over'], 'нет id и пустая реплика — без шага');
  // Кадр под репликой плагина — как под «Показать текст»: спрайты между репликами без него остались бы голыми файлами в альбоме.
  // Тот же экран, что в прошлом кадре, — не новый кадр
  const fr = runList([show(1, 'cg/body'), csvCmd('1'), csvCmd('1'), show(2, 'cg/over'), csvCmd('2'), c(235, [2]), show(3, 'cg/x'), csvCmd('1'), c(0)], [], ctxOf(dialog));
  assert.deepStrictEqual(fr.frames.map((f) => f.pics.map((p) => p.name).join('+')), ['cg/body', 'cg/body+cg/over', 'cg/body+cg/x'], 'по кадру на каждый новый экран, повтор экрана — тот же кадр');
  assert.ok(fr.frames.every((f) => f.msg), 'кадры помечены репликой');
  // Рамка окна не попадает в кадры, а без таблицы кадры те же
  assert.deepStrictEqual(runList([show(1, 'cg/body'), csvCmd('1'), show(2, 'cg/over'), csvCmd('2'), c(0)], [], ctxOf(null)).frames.map((f) => f.pics.length), [1, 2]);
  // Альбомы не зависят от таблицы: рамка окна — упоминание, не картинка
  const r0 = runList(list, [], ctxOf(null));
  assert.deepStrictEqual(r.frames, r0.frames);
  assert.deepStrictEqual(r.mentions, r0.mentions);
  assert.ok(r.mentions.includes('!dialog'));
  assert.ok(!r.frames.some((f) => f.pics.some((p) => p.name === '!dialog')));
  // Рамка стоит на pictureId ещё до реплики: прежняя картинка этого номера на экране уже не видна
  const sl = runList([show(95, 'cg/x'), show(1, 'cg/body'), csvCmd('1'), c(0)], [], ctxOf(dialog));
  assert.deepStrictEqual(sl.scenario.map(short), ['pics:cg/body', 'say:\\px[114]Bob|Hello./Second line.']);
  const keep = runList([show(95, 'cg/x'), show(1, 'cg/body'), csvCmd('1', 'Talk.csv', { pictureName: '' }), c(0)], [], ctxOf(dialog));
  assert.deepStrictEqual(keep.scenario.map(short), ['pics:cg/body+cg/x', 'say:\\px[114]Bob|Hello./Second line.'], 'без pictureName рамки нет, номер не трогаем');
  // Окно выбора Galge: вопрос и варианты, скрытые выключенным переключателем, не показываются; взятого варианта нет
  const galge = (text, choices) => c(357, ['LL_GalgeChoiceWindow', 'showChoice', '選択肢の表示', { messageText: text, choices: JSON.stringify(choices.map((x) => JSON.stringify(x))), variableNumber: '7' }]);
  const g1 = runList([show(1, 'cg/body'), c(121, [10, 10, 1]), galge('Wren is...\nWhat now?', [{ label: 'Stay', switchId: '' }, { label: 'Run', switchId: '10' }, { label: 'Wait', switchId: '11' }]), c(0)], [], ctxOf(null));
  assert.deepStrictEqual(g1.scenario.map(short), ['pics:cg/body', 'say:|Wren is.../What now?', 'choice:Stay,Wait:-1']);
  assert.deepStrictEqual(runList([show(1, 'cg/body'), galge('', [{ label: 'Yes', switchId: '' }]), c(0)], [], ctxOf(null)).scenario.map(short), ['pics:cg/body', 'choice:Yes:-1'], 'без вопроса — только варианты');
  assert.deepStrictEqual(runList([show(1, 'cg/body'), c(121, [10, 10, 1]), galge('Q', [{ label: 'Hidden', switchId: '10' }]), c(0)], [], ctxOf(null)).scenario.map(short), ['pics:cg/body'], 'все варианты скрыты — плагин команду пропускает');
  assert.strictEqual(galgeChoice(c(357, ['LL_GalgeChoiceWindow', 'showChoice', '', { messageText: 'Q', choices: 'oops' }])), null);
  assert.ok(galgeChoice(c(357, ['plugins/LL_GalgeChoiceWindow', 'showChoice', '', { messageText: 'Q', choices: '[]' }])));
  // Кадров альбома окно выбора не даёт: те же кадры, что и без него
  const gl = [show(1, 'cg/body'), galge('Q', [{ label: 'A', switchId: '' }]), show(2, 'cg/over'), c(0)];
  assert.deepStrictEqual(runList(gl, [], ctxOf(null)).frames, runList([show(1, 'cg/body'), show(2, 'cg/over'), c(0)], [], ctxOf(null)).frames);
  // analyze: таблица приходит через opts.texts; без неё сцены те же, только без реплик и сценария
  const kinds = { 'cg/body': 'cg', 'cg/over': 'layer', '!dialog': 'other', 'cg/x': 'cg' };
  const src = [{ id: 'ce1', name: 'Scene', where: '', list }];
  const A = analyze(src, [], (n) => kinds[n] || null, () => false, names, [], () => false, null, { texts: { dialog } });
  const B = analyze(src, [], (n) => kinds[n] || null, () => false, names, [], () => false, null, {});
  const strip = (x) => JSON.stringify({ g: x.groups.map(({ script, ...g }) => g), clips: x.clips, uses: [...x.uses], shown: [...x.shown], stills: [...x.stills] });
  assert.strictEqual(strip(A), strip(B));
  assert.ok(A.groups[0].script.some((x) => x.k === 'say'));
  assert.ok(!B.groups[0].script, 'без таблицы говорить нечему — сценария нет');
});

test('сценарий «окно выбора LL_GalgeChoiceWindow»: у выбора номер, ответ — переменная в прогоне варианта, ветка — весь остаток сцены; главный вариант — тот, чей остаток совпал с главным путём; альбомы прежние', () => {
  const { analyze, stripBranches } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const ifVar = (v, val, yes, no, indent = 0) => [c(111, [1, v, 0, val, 0], indent), ...yes, c(0, [], indent + 1), c(411, [], indent), ...no, c(0, [], indent + 1), c(412, [], indent)];
  const galge = (choices) => c(357, ['LL_GalgeChoiceWindow', 'showChoice', '', { messageText: 'Which one?', choices: JSON.stringify(choices.map((x) => JSON.stringify(x))), variableNumber: '7' }]);
  // Ответ: «Left» — 1 (номер с 1), «Right» — 2 (resultNumber 2). Главный путь идёт мимо ответа (переменной не знаем) — по ветке с CG,
  // то есть как «Right»; «Left» — ветка «до конца» со своим текстом
  const list = [show(1, 'g/base'), ...say('start'), galge([{ label: 'Left', switchId: '' }, { label: 'Right', switchId: '', resultNumber: '2' }]),
    ...ifVar(7, 2, [show(1, 'g/right', 1), ...say('right', 1)], [...say('left', 1)]), ...say('end'), c(0)];
  const names = ['g/base', 'g/right'];
  const run = (id) => analyze([{ id, name: 'Galge', where: '', list }], [], () => 'cg', () => false, names, [], () => false, null);
  const withB = run('m4e1p0');
  const without = run('x4e1p0');
  const rest = ({ id, script, ...g }) => g;
  assert.deepStrictEqual(withB.groups.map(rest), without.groups.map(rest), 'альбомы, кадры и группы — прежние');
  const g = withB.groups[0];
  assert.deepStrictEqual(stripBranches(g.script).map((x) => (x.k === 'choice' ? { ...x, i: -1 } : x)), without.groups[0].script, 'главный путь — прежний');
  const ch = g.script.find((x) => x.k === 'choice');
  assert.deepStrictEqual([ch.o, ch.i, ch.routes.map((r) => r.n)], [['Left', 'Right'], 1, [0]]);
  const piece = (script, ck) => { const a = script.findIndex((x) => x.k === 'opt' && x.c === ck); return script.slice(a + 1, script.findIndex((x, j) => j > a && x.k === 'join' && x.c === ck)); };
  const view = (x) => (x.k === 'pic' ? `pic:${x.item.name}` : x.k === 'say' ? `say:${x.l[0]}` : x.k);
  assert.deepStrictEqual(piece(ch.routes[0].script, ch.c).map(view), ['say:left', 'say:end']);
  assert.deepStrictEqual([g.script.at(-1).k, g.script.at(-1).c], ['join', ch.c]);
});

test('живые плитки: у сцены до пяти кадров равномерно, у диалогов, наборов и сцен из одного кадра — нет', async (t) => {
  const { LibraryScenes } = require('../src/services/libraryScenes.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'scene-peek-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const index = path.join(root, 'index.json');
  await fsp.writeFile(index, '{}');
  const many = Array.from({ length: 20 }, (_, i) => `f${i}.png`);
  const albums = [
    { key: 'e/Long', script: 's', kind: 'cg', files: many },
    { key: 'e/Two', script: 's', kind: 'cg', files: ['a.png', 'b.png'] },
    { key: 'e/One', script: 's', kind: 'cg', files: ['c.png'] },
    { key: 'e/Talk', script: 's', kind: 'dialogue', files: ['d.png', 'e.png'] },
    { key: 'e/Rig', script: 's', kind: 'cg', spine: true, files: ['g.png', 'h.png'] },
    { key: 'e/Guests', script: 's', kind: 'cg', files: ['x.png', 'y.png', 'z.png'], scenes: [{ t: 'Гость', f: [1, 2] }] },
  ];
  const lib = new LibraryScenes();
  lib.setDependencies({ gallery: { indexPath: () => index, cached: async () => ({ albums }) } });
  const rows = await lib.rowsOf('G');
  const peek = Object.fromEntries(rows.map((r) => [r.title, r.peek]));
  assert.deepStrictEqual(peek.Long, ['f0.png', 'f4.png', 'f8.png', 'f12.png', 'f16.png']);
  assert.deepStrictEqual(peek.Two, ['a.png', 'b.png']);
  assert.strictEqual(peek.One, undefined);
  assert.strictEqual(peek.Talk, undefined);
  assert.strictEqual(peek.Rig, undefined);
  assert.deepStrictEqual(peek['Гость'], ['y.png', 'z.png'], 'только кадры этой сцены');
  const { queue } = await lib.queue(['G'], {});
  assert.ok(queue.every((x) => !('peek' in x)), 'очереди плеера кадры плитки не нужны');
});

test('галерея: сцена-панель становится альбомом CG только после распознавания; папка позы — один альбом «Слои»', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-panel-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures/battle', 'img/pictures/stand', 'img/pictures/doll', 'img/elena/pose1', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w, h, size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, size - 4); return b; };
  // Детали боя: тело и лица — «персонажи» (408×600), «искры» — лёгкий слой во весь экран; портрет разговора — так же
  for (const n of ['battle/base', 'battle/face1', 'battle/face2', 'stand/body', 'stand/smile', 'stand/sad']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(408, 600, 60000));
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'battle', 'glint.png'), png(816, 624, 20000));
  // Такая же стопка, но событие называет её стоячим портретом («立绘»): сцена-панель, которую распознавание признало бы, — нет
  for (const n of ['doll/base', 'doll/face1', 'doll/face2']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(408, 600, 60000));
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'doll', 'glint.png'), png(816, 624, 20000));
  // Поза Elena: полсотни прозрачных деталей на весь экран и плотное тело среди них
  for (let i = 0; i < 45; i++) await fsp.writeFile(path.join(game, 'img', 'elena', 'pose1', `part_${['arm', 'leg', 'hair'][i % 3]}${i}.png`), png(816, 624, 20000));
  await fsp.writeFile(path.join(game, 'img', 'elena', 'pose1', 'body_1.png'), png(816, 624, 300000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, x) => c(231, [n, name, 0, 0, x, 0, 100, 100, 255, 0]);
  const log = (text) => c(357, ['BattleLogOutput', 'OUTPUT_LOG', '', { message: text }]);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Бой', list: [show(21, 'battle/base', 408), show(22, 'battle/face1', 408), log('Ah'), show(28, 'battle/glint', 400), show(22, 'battle/face2', 408), log('Ahh'), c(0)] },
    { id: 3, name: '诺薇拉立绘+表情', list: [show(21, 'doll/base', 408), show(22, 'doll/face1', 408), log('Ah'), show(28, 'doll/glint', 400), show(22, 'doll/face2', 408), log('Ahh'), c(0)] },
    { id: 2, name: 'Разговор', list: [show(1, 'stand/body', 0), show(2, 'stand/smile', 0), c(101), c(401, ['Привет']), show(2, 'stand/sad', 0), c(101), c(401, ['Пока']), c(0)] },
  ]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  // Миниатюра склейки — имена её слоёв; «модель» видит сцену там, где есть «искры»
  svc.thumb = async (id, rel) => (rel.startsWith('@cg/') ? (await svc.scenesOf(id))[rel.slice(4)].map((l) => l.name).join('+') : rel);
  const asked = [];
  svc.vision = { available: true, version: 'v', score: async (what) => { asked.push(what); return /glint/.test(what) ? 0.9 : 0.2; } };
  const first = await svc.runBuild('G', { done: 0, total: 0 });
  // До ответа галерея как без панелей: событий-альбомов нет, пробы отложены
  assert.deepStrictEqual(first.albums.filter((a) => a.key.startsWith('events/')), []);
  assert.strictEqual(first.visionProbe.length, 2);
  // Поза — одним альбомом «Слои», плотное тело — тоже деталь, не CG
  const pose = first.albums.filter((a) => a.key.startsWith('img/elena/'));
  assert.deepStrictEqual(pose.map((a) => [a.key, a.kind, a.files.length]), [['img/elena/pose1', 'layer', 46]]);
  await svc.visionPass('G');
  const index = await svc.cached('G');
  const ev = index.albums.filter((a) => a.key.startsWith('events/'));
  assert.deepStrictEqual(ev.map((a) => [a.key.split('/').pop(), a.kind, a.files.length]), [['Бой', 'cg', 2]]);
  assert.ok(!index.visionProbe, 'ответы есть на все пробы');
  // Склейка панели обрезана по основе (408×600 справа), иначе — полоска на чёрном экране
  const scenesNow = await svc.scenesOf('G');
  assert.deepStrictEqual(scenesNow[ev[0].files[0].slice(4)][0].crop, [408, 0, 408, 600]);
  // Портрет разговора так и остался персонажем
  assert.ok(index.albums.some((a) => a.kind === 'portrait' && a.files.includes('img/pictures/stand/body.png')));
  // Второй проход ничего не спрашивает
  asked.length = 0;
  await svc.visionPass('G');
  assert.deepStrictEqual(asked, []);

  // Распознавать нечем — пробы не откладываются, галерея как без панелей
  const off = new GalleryService();
  off.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media_off') });
  off.vision = { available: false, version: 'v' };
  const plain = await off.runBuild('G', { done: 0, total: 0 });
  assert.strictEqual(plain.visionProbe, undefined);
  assert.deepStrictEqual(plain.albums.filter((a) => a.key.startsWith('events/')), []);
});

test('галерея: сцена-панель, которой добавилась основа (CG под деталями), остаётся альбомом по оценке прежнего вида кадра, а не пропадает до пересчёта', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-panel-was-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures/battle', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w, h, size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, size - 4); return b; };
  for (const n of ['battle/base', 'battle/face1', 'battle/face2']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(408, 600, 60000));
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'filler.png'), png(300, 200, 30000));
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'figure.png'), png(816, 624, 300000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, x) => c(231, [n, name, 0, 0, x, 0, 100, 100, 255, 0]);
  const log = (text) => c(357, ['BattleLogOutput', 'OUTPUT_LOG', '', { message: text }]);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  const fight = (lead) => fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Бой', list: [...lead, show(21, 'battle/base', 0), show(22, 'battle/face1', 0), log('Ah'), show(22, 'battle/face2', 0), log('Ahh'), c(0)] },
    // Фигуру показывают многие события (больше CG_REUSE): сама она не «CG сцены», но на ней рисуют бой — основа кадров панели
    ...[2, 3, 4, 5, 6].map((id) => ({ id, name: `Поза ${id}`, list: [show(1, 'figure', 0), show(2, 'filler', 0), c(101), c(401, ['…']), c(0)] })),
  ]));
  await fight([]);
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => (rel.startsWith('@cg/') ? (await svc.scenesOf(id))[rel.slice(4)].map((l) => l.name).join('+') : rel);
  svc.vision = { available: true, version: 'v', score: async (what) => (/face2/.test(what) ? 0.9 : 0.2) };
  await svc.runBuild('G', { done: 0, total: 0 });
  await svc.visionPass('G');
  const events = (index) => index.albums.filter((a) => a.key.startsWith('events/'));
  assert.strictEqual(events(await svc.cached('G')).length, 1, 'группа подтверждена распознаванием');
  // Игра теперь кладёт под детали на том же месте фигуру: кадры панели — с ней, хэши новые, оценок у них нет
  await fight([c(231, [19, 'figure', 0, 0, 0, 12, 100, 100, 255, 0])]);
  const again = await svc.runBuild('G', { done: 0, total: 0 });
  assert.ok((await svc.scenesOf('G')) && Object.values(await svc.scenesOf('G')).some((ls) => ls.some((l) => /figure/.test(l.rel))), 'фигура вошла в кадры панели');
  // Группа остаётся: оценка берётся у прежнего вида кадра, ждать пересчёта на новых хэшах не нужно
  assert.deepStrictEqual(events(again).map((a) => a.key.split('/').pop()), ['Бой']);
  assert.ok(!again.visionProbe, 'пробы не нужны: оценка прежнего вида есть');
});

test('галерея: сцена-панель, у которой первые три пробы ответили «нет», решается по остальным кадрам', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-panel-rest-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures/battle', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w, h, size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, 41); return b; };
  for (const n of ['base', 'f1', 'f2', 'f3', 'f4']) await fsp.writeFile(path.join(game, 'img', 'pictures', 'battle', `${n}.png`), png(408, 600, 60000));
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'battle', 'glint.png'), png(816, 624, 20000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, x) => c(231, [n, name, 0, 0, x, 0, 100, 100, 255, 0]);
  const log = (text) => c(357, ['BattleLogOutput', 'OUTPUT_LOG', '', { message: text }]);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  // Пять кадров; «искры» видит модель только во втором — а пробы берут первый, средний и последний
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Бой', list: [show(21, 'battle/base', 408), show(22, 'battle/f1', 408), log('1'), show(28, 'battle/glint', 400), log('2'), c(235, [28]), show(22, 'battle/f2', 408), log('3'),
      show(22, 'battle/f3', 408), log('4'), show(22, 'battle/f4', 408), log('5'), c(0)] },
  ]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => (rel.startsWith('@cg/') ? (await svc.scenesOf(id))[rel.slice(4)].map((l) => l.name).join('+') : rel);
  svc.vision = { available: true, version: 'v', score: async (what) => (/glint/.test(what) ? 0.9 : 0.2) };
  const first = await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual(first.albums.filter((a) => a.key.startsWith('events/')), []);
  // Первый проход отвечает на первые три кадра и пересобирает; вторая сборка ставит остальные, второй проход отвечает на них
  await svc.visionPass('G');
  assert.strictEqual((await svc.cached('G')).visionProbe.length, 1, 'остальные кадры поставлены в пробы');
  await svc.visionPass('G');
  const index = await svc.cached('G');
  assert.deepStrictEqual(index.albums.filter((a) => a.key.startsWith('events/')).map((a) => [a.key.split('/').pop(), a.kind]), [['Бой', 'cg']], 'кадр с «искрами» — не из первых проб, но группа сцена');
});

test('галерея: сцены из боёв и скриптов, меню сцен не отнимает картинки; одиночки — к соседям, папке, общему имени; дубли — один раз', async (t) => {
  const { GalleryService, albumKey, classify } = require('../src/services/gallery.js');
  // Имена: сцена и страница в начале, «@» — разделитель, номер, слитый с иероглифами, — порядковый
  assert.strictEqual(albumKey('img/pictures/2_10_SideView_Calm_Normal_Front_Smile.png'), 'img/pictures/2');
  assert.strictEqual(albumKey('img/pictures/2_1側面_笑顔.png'), 'img/pictures/2');
  assert.strictEqual(albumKey('img/pictures/cutin03@00.rpgmvp'), 'img/pictures/cutin03');
  assert.strictEqual(albumKey('img/pictures/3路牌.rpgmvp'), 'img/pictures/路牌');
  // Папка фонов внутри pictures — «Фоны»
  assert.strictEqual(classify({ w: 816, h: 624, size: 700000 }, { w: 816, h: 624 }, 'img/pictures/Background/Night_street2.png_'), 'backdrop');
  // PNG с палитрой сжимается втрое сильнее: 0,11 байта на пиксель — уже плотная CG, а полноцветный такой — прозрачный слой
  assert.strictEqual(classify({ w: 1280, h: 720, size: 101376, palette: true }, { w: 1280, h: 720 }, 'img/pictures/fr_000.rpgmvp'), 'cg');
  assert.strictEqual(classify({ w: 1280, h: 720, size: 101376 }, { w: 1280, h: 720 }, 'img/pictures/fr_000.rpgmvp'), 'layer');
  // Палитра с прозрачностью (блок tRNS до данных) — прозрачная картинка: её меряют, как PNG с альфа-каналом
  const { pngSize } = require('../src/services/gallery.js');
  const pal = (trns) => { const b = Buffer.alloc(200); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1');
    b.writeUInt32BE(1280, 16); b.writeUInt32BE(720, 20); b[24] = 8; b[25] = 3; b.writeUInt32BE(6, 33); b.write('PLTE', 37, 'latin1'); b.writeUInt32BE(2, 51); b.write(trns ? 'tRNS' : 'IDAT', 55, 'latin1'); return b; };
  assert.deepStrictEqual([pngSize(pal(true)), pngSize(pal(false))], [{ w: 1280, h: 720, alpha: true, palette: true }, { w: 1280, h: 720, palette: true }]);
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-gather-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  const pics = path.join(game, 'img', 'pictures');
  for (const d of ['img/pictures/14 dance', 'img/spines/wind01', 'data', 'movies']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w = 816, h = 624, size = 200000) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.writeUInt32BE(++uniq, size - 4); return b; };
  const names = ['beach_1', 'beach_2', 'beach_3', 'lose_a', 'lose_b', 'scr_1', 'scr_2', 'Bertin_bebado', 'Bertin_Feliz', 'Bertin_triste',
    '14 dance/amina_dance4', '14 dance/amina_dance5_spin', 'hall_1', 'hall_2'];
  for (const n of names) await fsp.writeFile(path.join(pics, `${n}.png`), png());
  // Брызги поверх — прозрачный слой (по байтам редкий)
  await fsp.writeFile(path.join(pics, 'beach_fx.png'), png(816, 624, 2000));
  // Та же картинка под другим именем (английская копия японской) — один раз
  await fsp.writeFile(path.join(pics, 'beach_copy.png'), await fsp.readFile(path.join(pics, 'beach_3.png')));
  // А у этих совпадают начало и конец, разная только середина — разные картинки
  const twin = (k) => { const b = png(816, 624, 300000); b.writeUInt32BE(0, 300000 - 4); b[150000] = k; return b; };
  await fsp.writeFile(path.join(pics, 'mid_a.png'), twin(1));
  await fsp.writeFile(path.join(pics, 'mid_b.png'), twin(2));
  // Кадр, повторённый в своей анимации (loop_3 = loop_1), — не повтор; врезка другой героини целиком (dupB = dupA) — один
  // раз; совпал один кадр из чужого альбома (cutB_1 = cutA_1) — в анимации cutB дыры нет
  const same = async (to, from) => fsp.writeFile(path.join(pics, `${to}.png`), await fsp.readFile(path.join(pics, `${from}.png`)));
  for (const n of ['loop_1', 'loop_2', 'dupA_1', 'dupA_2', 'cutA_1', 'cutA_2', 'cutB_2']) await fsp.writeFile(path.join(pics, `${n}.png`), png());
  await same('loop_3', 'loop_1'); await same('dupB_1', 'dupA_1'); await same('dupB_2', 'dupA_2'); await same('cutB_1', 'cutA_1');
  // Текстура модели Spine — «Системные», не CG
  await fsp.writeFile(path.join(game, 'img', 'spines', 'wind01', 'wind01.png'), png());
  await fsp.writeFile(path.join(game, 'img', 'spines', 'wind01', 'wind01.atlas'), 'wind01.png');
  await fsp.writeFile(path.join(game, 'movies', 'fountain.webm'), Buffer.alloc(5000, 1));
  // Ролик под чужим расширением — WebM по заголовку; прочее непонятное в movies/ — не ролик
  await fsp.writeFile(path.join(game, 'movies', 'scene0.pprn'), Buffer.concat([Buffer.from('1a45dfa39f4286810142f7810142f28104', 'hex'), Buffer.alloc(5000, 2)]));
  await fsp.writeFile(path.join(game, 'movies', 'notes.dat'), Buffer.alloc(5000, 3));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name, n = 1, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const msg = (text, indent = 0) => [c(101, [], indent), c(401, [text], indent)];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    // Меню сцен: в ветках перебирает чужие картинки — у своей сцены они и остаются
    { id: 1, name: 'Выбор сцены', list: [c(102, [['1', '2']]), c(402, [0, '1']), show('hall_1', 1, 1), ...msg('…', 1), c(0, [], 1),
      c(402, [1, '2']), show('beach_1', 1, 1), show('beach_fx', 2, 1), ...msg('…', 1), c(0, [], 1), c(404), c(0)] },
    // Сцена из слоёв; beach_3 игра не показывает (запасной вариант)
    { id: 2, name: 'Пляж', list: [show('beach_1'), show('beach_fx', 2), ...msg('Море'), show('beach_2'), ...msg('…'), c(0)] },
    // Картинки показывает скрипт
    { id: 3, name: 'Ночь', list: [c(355, ['$gameScreen.showPicture(1,"scr_1",0,0,0,100,100,255,0)']), ...msg('…'), c(355, ['$gameScreen.showPicture(1,"scr_2",0,0,0,100,100,255,0)']), ...msg('…'), c(0)] },
    // Ролик по кругу — анимация этой сцены
    { id: 4, name: 'Фонтан', list: [c(357, ['MoviePicture', 'PREPARE', '', { fileName: 'fountain', loop: 'true' }]), c(231, [5, '', 0, 0, 0, 0, 100, 100, 255, 0]), ...msg('…'), c(0)] },
  ]));
  // Сцена поражения — в бою (отряд врагов)
  await fsp.writeFile(path.join(game, 'data', 'Troops.json'), JSON.stringify([null, { id: 1, name: 'Гоблины', pages: [{ list: [show('lose_a'), ...msg('Нет!'), show('lose_b'), ...msg('…'), c(0)] }] }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.probe = async () => ({ duration: 6, audio: true });
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const base = (f) => path.basename(f).replace(/\.[^.]+$/, '');
  const albumOf = (n) => index.albums.find((a) => a.files.some((f) => base(f) === n));
  // Картинка, которой нет ни в одном событии (beach_3), — к вариантам той же CG в альбоме события; меню выбора сцен его
  // не отнимает, хоть и раньше по порядку
  const beach = index.albums.find((a) => a.key.startsWith('events/') && a.files.some((f) => base(f) === 'beach_3'));
  assert.deepStrictEqual([beach.key, beach.files.map((f) => (f.startsWith('@cg/') ? '@cg' : base(f)))], ['events/00001/Пляж', ['@cg', '@cg', 'beach_3']]);
  assert.match(beach.ev, /^(?:m\d+e\d+p\d+|ce\d+)$/, 'альбом помнит событие, что показывает сцену (окно игры: «Найдено в игре»)');
  assert.strictEqual(albumOf('beach_copy'), undefined, 'одинаковая по байтам копия — один раз');
  assert.ok(await svc.image('G', 'img/pictures/beach_copy.png'), 'а открыть её можно — сердечко на ней в «Избранном» не ломается');
  assert.ok(albumOf('mid_a') && albumOf('mid_b'), 'одинаковые края при разной середине — не повтор');
  assert.deepStrictEqual(albumOf('loop_1').files.map(base), ['loop_1', 'loop_2', 'loop_3']);
  assert.deepStrictEqual([albumOf('dupA_1')?.files.length, albumOf('dupB_1')], [2, undefined]);
  assert.deepStrictEqual(albumOf('cutB_2').files.map(base), ['cutB_1', 'cutB_2']);
  assert.ok(albumOf('hall_1').key.startsWith('img/pictures/hall'), 'меню выбора сцен — не сцена');
  assert.deepStrictEqual(albumOf('lose_a').files.map(base), ['lose_a', 'lose_b']);
  assert.match(albumOf('lose_a').key, /^events\/\d+\/Нет!$/);
  assert.deepStrictEqual(albumOf('scr_1').files.map(base), ['scr_1', 'scr_2']);
  // Эмоции одного персонажа — одним альбомом; одиночки папки сцены — вместе
  assert.deepStrictEqual(albumOf('Bertin_Feliz').files.map(base), ['Bertin_bebado', 'Bertin_Feliz', 'Bertin_triste']);
  assert.deepStrictEqual(albumOf('amina_dance4').files.map(base), ['amina_dance4', 'amina_dance5_spin']);
  assert.strictEqual(albumOf('wind01').kind, 'engine');
  const loop = albumOf('fountain');
  assert.deepStrictEqual([loop.kind, loop.key], ['animation', 'scenes/ce4/Фонтан#loop']);
  const files = index.albums.flatMap((a) => a.files);
  assert.ok(files.includes('movies/scene0.pprn#.webm') && !files.some((f) => f.includes('notes.dat')), files.filter((f) => f.startsWith('movies/')).join(', '));
  const movie = await svc.video('G', 'movies/scene0.pprn#.webm');
  assert.deepStrictEqual([path.basename(movie.file), movie.type], ['scene0.pprn', 'video/webm'], 'отдаётся сам файл, как WebM');
});

test('галерея: сцены на общей основе — в порядке событий; огромный альбом по имени делится; сцена «набор_сцена_страница»', async (t) => {
  const { GalleryService, albumKey } = require('../src/services/gallery.js');
  assert.strictEqual(albumKey('img/pictures/k07_003_006.png_'), 'img/pictures/k07_003');
  assert.strictEqual(albumKey('img/pictures/x01 (1) (2).png'), 'img/pictures/x01');
  assert.strictEqual(albumKey('img/pictures/ada_c118_0_1_0507021_200000_0020_0.png_'), 'img/pictures/ada_c118');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-order-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  const pics = path.join(game, 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  let uniq = 0;
  const png = (size = 200000) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(816, 16); b.writeUInt32BE(624, 20); b.writeUInt32BE(++uniq, size - 4); return b; };
  // Основа врезки и прозрачные части — общие для всех сцен; имена частей идут против порядка сцен
  await fsp.writeFile(path.join(pics, 'cut_base.png'), png());
  for (const n of ['common', 'z1', 'z2', 'y1', 'y2', 'x1', 'x2', 'w1', 'w2', 'v1', 'v2']) await fsp.writeFile(path.join(pics, `part_${n}.png`), png(2000));
  // Набор из 130 картинок одного имени с разными позами — делится по позе
  for (let i = 0; i < 130; i++) await fsp.writeFile(path.join(pics, `hr_01_pose${i % 5}_${String(i).padStart(3, '0')}.png`), png());
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name, n) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const msg = (text) => [c(101), c(401, [text])];
  const scene = (id, a, b) => ({ id, name: `Сцена ${id}`, list: [show('cut_base', 1), show('part_common', 2), show(`part_${a}`, 3), ...msg('…'), show(`part_${b}`, 3), ...msg('…'), c(0)] });
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, scene(1, 'z1', 'z2'), scene(2, 'y1', 'y2'), scene(3, 'x1', 'x2'), scene(4, 'w1', 'w2'), scene(5, 'v1', 'v2')]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  assert.deepStrictEqual(index.albums.filter((a) => a.key.startsWith('events/')).map((a) => a.key.split('/').pop()), ['Сцена 1', 'Сцена 2', 'Сцена 3', 'Сцена 4', 'Сцена 5']);
  const sets = index.albums.filter((a) => a.key.includes('hr_01')).map((a) => [a.key.split('/').pop(), a.files.length]);
  assert.deepStrictEqual(sets, [0, 1, 2, 3, 4].map((k) => [`hr_01_pose${k}`, 26]));

  // Врезка: окно на пустом холсте (рамка рисунка — из замера) — кадр обрезается по окну; если слой поверх увеличен (где он
  // окажется, не знаем) — не обрезается
  const alpha = (size = 200000) => { const b = png(size); b[24] = 8; b[25] = 6; return b; };
  await fsp.writeFile(path.join(pics, 'win_base.png'), alpha());
  await fsp.writeFile(path.join(pics, 'win_part.png'), alpha(2000));
  await fsp.writeFile(path.join(pics, 'win_big.png'), png(2000));
  // Слои на холсте во весь экран без рамки (кадры анимации поверх окна): рамку им меряем, и обрезка их не срезает; нет рамки
  // (замер не вышел) или слой во весь экран — обрезки нет. Сплошной холст без рамки (win_solid) её тоже не даёт
  for (const n of ['cut_anim', 'cut_fail', 'cut_full']) await fsp.writeFile(path.join(pics, `${n}.png`), alpha(2000));
  await fsp.writeFile(path.join(pics, 'win_solid.png'), png(2000));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Окно', list: [show('win_base', 1), show('win_part', 2), ...msg('…'), c(0)] },
    { id: 2, name: 'Крупно', list: [show('win_base', 1), c(231, [2, 'win_big', 0, 0, 0, 0, 150, 150, 255, 0]), ...msg('…'), c(0)] },
    { id: 3, name: 'Анимация', list: [show('win_base', 1), show('cut_anim', 2), ...msg('…'), c(0)] },
    { id: 4, name: 'Сбой замера', list: [show('win_base', 1), show('cut_fail', 2), ...msg('…'), c(0)] },
    { id: 5, name: 'Полный слой', list: [show('win_base', 1), show('cut_full', 2), ...msg('…'), c(0)] },
    { id: 6, name: 'Сплошной', list: [show('win_base', 1), show('win_solid', 2), ...msg('…'), c(0)] }]));
  const boxes = { 'cut_anim.png': [0, 0, 0.2, 0.3], 'cut_full.png': [0, 0, 1, 1] };
  svc.opaqueShare = async (file) => {
    if (path.basename(file) === 'cut_fail.png') throw new Error('ffmpeg не ответил');
    return { share: 0.3, cols: 0.5, box: boxes[path.basename(file)] || [0.25, 0.125, 0.75, 0.625] };
  };
  await svc.runBuild('G', { done: 0, total: 0 });
  const frames = Object.values(JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8')));
  const cropOf = (top) => frames.find((ls) => ls.some((l) => l.name === top))[0].crop;
  assert.deepStrictEqual([cropOf('win_part'), cropOf('win_big')], [[204, 78, 408, 312], undefined]);
  // Окно и слой в углу — вместе: [0, 0, 612, 390]; слой не вышел за обрезку
  assert.deepStrictEqual(cropOf('cut_anim'), [0, 0, 612, 390]);
  assert.deepStrictEqual([cropOf('cut_fail'), cropOf('cut_full'), cropOf('win_solid')], [undefined, undefined, undefined]);
});

test('галерея: сценарий сцены — картинки, реплики с именем, звук и паузы по порядку; без места события (where) другие ветки и повторы цикла не пишутся', async (t) => {
  const { runList, analyze, speech } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const snd = (code, name, volume = 90, pitch = 100) => c(code, [{ name, volume, pitch, pan: 0 }]);
  const files = { bgm: { theme: 'audio/bgm/Theme.ogg' }, se: { door: 'audio/se/Door.ogg', hey: 'audio/se/voice_hey.ogg' } };
  const audioOf = (kind, name) => { const rel = files[kind]?.[name.toLowerCase()]; return rel ? { rel, voice: /voice_/.test(rel) } : null; };
  const names = ['cg/body', 'cg/over', 'cg/yes'];
  const ctx = { names, has: (n) => names.includes(n), audio: audioOf };
  const list = [
    snd(241, 'Theme', 80), show(1, 'cg/body'),
    c(101, ['', 0, 0, 2, 'Anna']), c(401, ['\\C[2]Hello,']), c(401, ['second line.']),
    snd(250, 'Door'), snd(250, 'Hey', 70, 120), snd(250, 'Нет такого'),
    c(230, [60]),
    c(122, [5, 5, 0, 0, 7]),
    show(2, 'cg/over'), c(101, ['', 0, 0, 2]), c(401, ['\\n<Bob>Hi \\V[5]!']),
    c(242, [2]),
    // Выбор: идём по первой ветке с картинками; вторая — вариант: у runList без where в сценарий не попадает (ветки
    // выбора пишет analyze отдельными прогонами — тесты «сценарий «выбор в сцене»» и дальше)
    c(102, [['Yes', 'No'], 1, 0, 2, 0]),
    c(402, [0, 'Yes']), show(3, 'cg/yes', 1), c(101, ['', 0, 0, 2], 1), c(401, ['You said yes'], 1), c(0, [], 1),
    c(402, [1, 'No'], 0), c(101, ['', 0, 0, 2], 1), c(401, ['You said no'], 1), c(0, [], 1),
    c(404, []),
    // Цикл идёт три раза, а реплика в сценарии одна
    c(122, [9, 9, 0, 0, 0]), c(112),
    c(122, [9, 9, 1, 0, 1], 1), c(101, ['', 0, 0, 2], 1), c(401, ['tick'], 1), c(111, [1, 9, 0, 3, 0], 1), c(113, [], 2), c(412, [], 1), c(413),
    c(0)];
  const r = runList(list, [], ctx);
  const short = (x) => (x.k === 'pics' ? `pics:${x.pics.map((p) => p.name).join('+')}` : x.k === 'say' ? `say:${x.n || ''}|${x.l.join('/')}` : x.k === 'snd' ? `snd:${x.kind}:${x.f}:${x.vol}:${x.pitch}`
    : x.k === 'choice' ? `choice:${x.o.join(',')}:${x.i}` : x.k === 'stop' ? `stop:${x.kind}:${x.fade}` : `${x.k}:${x.n}`);
  assert.deepStrictEqual(r.scenario.map(short), [
    'snd:bgm:audio/bgm/Theme.ogg:80:100', 'pics:cg/body', 'say:Anna|\\C[2]Hello,/second line.',
    'snd:se:audio/se/Door.ogg:90:100', 'snd:voice:audio/se/voice_hey.ogg:70:120', 'wait:60',
    'pics:cg/body+cg/over', 'say:|\\n<Bob>Hi \\V[5]!', 'stop:bgm:2',
    'choice:Yes,No:0', 'pics:cg/body+cg/over+cg/yes', 'say:|You said yes', 'say:|tick']);
  assert.deepStrictEqual(r.scenario.find((x) => x.k === 'say' && x.l[0].includes('Bob')).v, { 5: 7 }, 'значение переменной, пока событие её не сменило');

  // Группа сцены: шаг-картинка — готовая картинка альбома; без реплик и звука сценария нет
  const kinds = { 'cg/body': 'cg', 'cg/over': 'layer', 'cg/yes': 'layer' };
  const { groups } = analyze([{ id: 'ce1', name: 'Сцена', where: '', list }], [], (n) => kinds[n] || null, () => false, names, [], () => false, audioOf);
  assert.strictEqual(groups.length, 1);
  const pics = groups[0].script.filter((x) => x.k === 'pic');
  assert.deepStrictEqual(pics.map((x) => x.item.name || x.item.layers.map((l) => l.name)), ['cg/body', ['cg/body', 'cg/over'], ['cg/body', 'cg/over', 'cg/yes']]);
  const quiet = analyze([{ id: 'ce2', name: 'Тихо', where: '', list: [show(1, 'cg/body'), c(231, [2, 'cg/over', 0, 0, 0, 0, 100, 100, 255, 0]), c(230, [30]), c(0)] }], [], (n) => kinds[n] || null, () => false, names, [], () => false, audioOf);
  assert.ok(quiet.groups.every((g) => !g.script), 'ни реплик, ни звука — смотреть нечего');

  // Строки окна сообщения → говорящий и текст: окно имени, «\n<Имя>», «【Имя】», «Имя:» над текстом; коды убираются, слова остаются
  assert.deepStrictEqual(speech(['\\C[4]【Maren】\\C[0]', '"Hey \\V[3] there"'], '', { 3: 5 }), { who: 'Maren', text: '"Hey 5 there"' });
  assert.deepStrictEqual(speech(['\\n<\\N[1]>Hello \\N[2]!'], '', {}, [null, 'Ann', 'Bob']), { who: 'Ann', text: 'Hello Bob!' });
  assert.deepStrictEqual(speech(['Torvin:', '　Edge of the Sea'], ''), { who: 'Torvin', text: 'Edge of the Sea' });
  assert.deepStrictEqual(speech(['\\C[17]【King】', '\\C[0]Hm?'], ''), { who: 'King', text: 'Hm?' });
  assert.deepStrictEqual(speech(['hi \\{big\\} \\! \\.'], '\\C[2]Bob\\C[0]'), { who: 'Bob', text: 'hi big' });
  assert.deepStrictEqual(speech(['Time: 5'], ''), { who: '', text: 'Time: 5' }, 'не имя, если в строке есть что-то после двоеточия');
  assert.strictEqual(speech(['the sleeping potion, but', 'she fell asleep.', 'Next.'], '').text, 'the sleeping potion, but she fell asleep.\nNext.', 'строки окна одной фразы склеиваются');
  assert.strictEqual(speech(['こんにちは', '元気ですか'], '').text, 'こんにちは\n元気ですか');
  assert.strictEqual(speech(['Value \\V[9]'], '').text, 'Value ?', 'переменной не знаем — вопрос, а не пусто');
  // Коды из чужих плагинов («\-» в «\-finish.\-») и любые односимвольные не показываем
  assert.deepStrictEqual(speech(['\\-finish.\\-'], ''), { who: '', text: 'finish.' });
  assert.strictEqual(speech(['a\\~b\\_c'], '').text, 'abc');
  // Переменная сама несёт код («\x1bN[14]» с ESC вместо косой — её кладёт скрипт события): разбираем вложенно, как игра
  assert.deepStrictEqual(speech(['\\N<\\V[631]>Wow'], '', { 631: '\x1bN[14]' }, Object.assign([], { 14: 'Kain' })), { who: 'Kain', text: 'Wow' });
  assert.strictEqual(speech(['\\V[1]!'], '', { 1: '\\V[2]', 2: 'deep' }).text, 'deep!', 'переменная в переменной');
  assert.strictEqual(speech(['\\V[5]'], '', { 5: '\\V[5]' }).text, '', 'самоссылка не вешает разбор');
  // Перед окном имени — любые коды с номером («\OC[31]», «\CE[83]»), не только «\C»
  assert.deepStrictEqual(speech(['\\CE[83]\\C[13]\\OC[31]\\N<\\N[1]>Ah'], '', {}, [null, 'Ann']), { who: 'Ann', text: 'Ah' });
  // Окно имени по центру и справа (YEP «\nc<…>», «\nr<…>») и пустое окно: имя — говорящий, в тексте ни «c<>», ни имени
  assert.deepStrictEqual(speech(['\\nc<Студентка>Привет'], ''), { who: 'Студентка', text: 'Привет' });
  assert.deepStrictEqual(speech(['\\nc<>Текст'], ''), { who: '', text: 'Текст' });
  assert.deepStrictEqual(speech(['\\C[2]\\nr<Bob>Hi', 'there'], ''), { who: 'Bob', text: 'Hi there' });
  assert.deepStrictEqual(speech(['\\nc<>Текст'], 'Анна'), { who: 'Анна', text: 'Текст' }, 'имя из MZ, а окно в тексте пустое');
  // Имя одно в первой строке, реплика в кавычках — во второй: имя не приклеивается к реплике
  assert.deepStrictEqual(speech(['Ilse Hart', '"Ah..."'], ''), { who: 'Ilse Hart', text: '"Ah..."' });
  assert.deepStrictEqual(speech(['\\C[3]Marta\\C[0]', '「はい」'], ''), { who: 'Marta', text: '「はい」' });
  assert.deepStrictEqual(speech(['◆Rina', '(Hm...)'], ''), { who: 'Rina', text: '(Hm...)' });
  // Не имя: знаки предложения, слова со строчной, одна строка, ♡ в первой строке, вторая не в кавычках, одна цифра
  assert.deepStrictEqual(speech(['Suddenly, a bell.', '"Hey"'], ''), { who: '', text: 'Suddenly, a bell.\n"Hey"' });
  assert.strictEqual(speech(['Recall the days of', '"the past"'], '').who, '');
  assert.deepStrictEqual(speech(['Marta'], ''), { who: '', text: 'Marta' });
  assert.strictEqual(speech(['Marta♡', '"Hi"'], '').who, '');
  assert.deepStrictEqual(speech(['Marta', 'smiles.'], ''), { who: '', text: 'Marta smiles.' });
  assert.strictEqual(speech(['2', '「…」'], '').who, '');
  // Концовка и заголовок игры над репликой — не говорящий, строка остаётся в тексте
  assert.deepStrictEqual(speech(['\\C[27]Lantern End\\C[0]', '『Too Late』'], ''), { who: '', text: 'Lantern End\n『Too Late』' });
  assert.strictEqual(speech(['BAD END 4', '"No…"'], '').who, '');
  assert.strictEqual(speech(['【TIPS】Нажмите Shift'], '').who, '');
  assert.strictEqual(speech(['Legend', '"x"'], '').who, 'Legend');
  assert.strictEqual(speech(['Torvin:', '"Sea"'], '').who, 'Torvin', '«Имя:» — как раньше');
  // Строка в скрипте события: «\x1b» — настоящий знак, а не «x1b»
  assert.strictEqual(require('../src/services/galleryScenes.js').tokenize("'\\x1bN[14]'")[0].v, '\x1bN[14]');

  // Сборка альбома: сценарий пишется рядом с оглавлением, плеер получает файлы альбома и готовый текст (с переводом, если он есть)
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-script-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  for (const d of ['bgm', 'se']) await fsp.mkdir(path.join(game, 'audio', d), { recursive: true });
  await fsp.writeFile(path.join(game, 'audio', 'bgm', 'Theme.ogg'), 'OggS....');
  await fsp.writeFile(path.join(game, 'audio', 'se', 'Door.ogg'), 'OggS....');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=816x624', '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', 'base.png')]);
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue@0.0:s=816x624,format=rgba', '-frames:v', '1', path.join(game, 'img', 'pictures', 'layer.png')]);
  const events = [snd(241, 'Theme'), c(231, [1, 'base', 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2, 'Anna']), c(401, ['one']),
    snd(250, 'Door'), c(231, [2, 'layer', 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2]), c(401, ['two']), c(320, [1, 'Boris']), c(101, ['', 0, 0, 2]), c(401, ['\\n<\\N[1]>three']), c(0)];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Сцена', list: events }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const album = index.albums.find((a) => a.key.startsWith('events/'));
  assert.ok(album && album.script === true, 'альбом со сценарием помечен');
  const scene = await svc.scene('G', album.key);
  assert.deepStrictEqual(scene.files, album.files);
  assert.deepStrictEqual(scene.steps.map((x) => (x.k === 'pic' ? `pic:${x.i}` : x.k === 'say' ? `say:${x.who}|${x.text}` : `${x.k}:${x.kind}:${x.f}`)),
    ['snd:bgm:audio/bgm/Theme.ogg', 'pic:0', 'say:Anna|one', 'snd:se:audio/se/Door.ogg', 'pic:1', 'say:|two', 'say:Boris|three']);
  // Выше (без Actors.json и без переводчика) имя от сцены (a) уже дошло до реплики: «Boris»
  // Перевод: строки идут в переводчик как в игре (по одной строке окна), показывается ответ; имя, которое сцена задала сама, — тоже
  const tr = await svc.scene('G', album.key, async (strings) => new Map(strings.filter((s) => s === 'one' || s === 'Boris').map((s) => [s, s === 'one' ? 'раз' : 'Борис'])));
  assert.deepStrictEqual(tr.steps.filter((x) => x.k === 'say').map((x) => `${x.who}|${x.text}`), ['Anna|раз', '|two', 'Борис|three']);
  assert.strictEqual(await svc.scene('G', 'img/pictures/base'), null, 'не альбом со сценарием');
  assert.strictEqual(await svc.scene('G', 'events/nope'), null);
  assert.strictEqual(await svc.scene('G', ['events']), null);
  assert.match(index.scripts, /^scripts-\d+$/, 'сценарии — в папке своей сборки');
});

test('галерея: сцена, чьи картинки — свой альбом по имени, смотрится из этого альбома', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name, n = 1) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const say = (text) => [c(101, ['', 0, 0, 2]), c(401, [text])];
  const sw = (on, off) => [c(111, [0, 1, 0]), { ...on, indent: 1 }, c(0, [], 1), c(411), { ...off, indent: 1 }, c(0, [], 1), c(412)];
  const thumb = (name) => c(231, [1, name, 1, 0, 408, 312, 50, 50, 255, 0]);
  const colors = ['red', 'blue', 'green', 'yellow', 'purple', 'white', 'orange', 'pink', 'cyan', 'gray'];
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-byname-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  // Одна игра на случай: картинки — шум 816x624, «face…» — прозрачные (слои); события — только общие
  const build = async (label, pics, ces) => {
    const game = path.join(root, label);
    await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
    await fsp.mkdir(path.join(game, 'data'), { recursive: true });
    pics.forEach((n, i) => {
      const [name, ext] = n.includes('.') ? n.split('.') : [n, 'png'];
      const alpha = name.startsWith('face');
      // «win…» — холст во весь экран, прозрачный, с непрозрачным окном (у каждой картинки своё): основа врезки
      const win = name.startsWith('win');
      const out = path.join(game, 'img', 'pictures', `${name}.${ext}`);
      if (win) spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue@0.0:s=816x624,format=rgba', '-f', 'lavfi', '-i', 'color=c=red:s=500x380,noise=alls=100:allf=t,format=rgba',
        '-filter_complex', `overlay=x=${100 * Number(name.replace(/\D/g, ''))}:y=30:format=auto`, '-frames:v', '1', out]);
      else spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', alpha ? 'color=c=blue@0.0:s=816x624,format=rgba' : `color=c=${colors[i % colors.length]}:s=816x624`,
        ...(alpha ? [] : ['-vf', 'noise=alls=100:allf=t']), '-frames:v', '1', out]);
    });
    await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, ...ces.map((list, i) => ({ id: i + 1, name: `Сцена ${i + 1}`, list: [...list, c(0)] }))]));
    await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.junkAlbums = async () => {}; // заливки с шумом в этом тесте — условные CG, а не мусор
    svc.vision = { available: false, version: 'test' };
    svc.visionPass = async () => {};
    const index = await svc.runBuild(label, { done: 0, total: 0 });
    const albums = index.albums.map((a) => [a.key.replace(/^events\/\d+\//, 'ev:'), a.kind, a.files.length, !!a.script]);
    const steps = async (key) => {
      const s = await svc.scene(label, key);
      return s && s.steps.map((x) => (x.k === 'pic' ? `pic:${s.files[x.i].startsWith('@cg/') ? '@cg' : s.files[x.i].split('/').pop()}` : x.k === 'say' ? `say:${x.text}` : x.k)).join(' ');
    };
    return { index, albums, steps, svc };
  };
  const two = [show('base'), ...say('one'), show('base2'), ...say('two')];
  const alone = (name) => [show(name), c(230, [60])];

  // Сцена показывает весь альбом по имени и больше никто — «Смотреть сцену» у альбома; сам альбом не меняется
  let r = await build('own', ['base', 'base2'], [two]);
  assert.deepStrictEqual(r.albums, [['img/pictures/base', 'cg', 2, true]]);
  assert.strictEqual(await r.steps('img/pictures/base'), 'pic:base.png say:one pic:base2.png say:two');
  const own = await r.svc.scene('own', 'img/pictures/base');
  assert.deepStrictEqual(own.files, r.index.albums[0].files, 'плеер получает файлы альбома');

  // Одна сцена — два альбома по имени: оба получают сцену целиком
  r = await build('two', ['base', 'base2', 'date1', 'date2'], [[...two, show('date1'), ...say('three'), show('date2'), ...say('four')]]);
  assert.deepStrictEqual(r.albums.map((a) => a[3]), [true, true]);
  assert.strictEqual(await r.steps('img/pictures/base'), await r.steps('img/pictures/date'));

  // Её картинок больше, чем чужих: большинство — хозяйка. Поровну или меньше — альбом общий, кнопки нет
  r = await build('majority', ['base', 'base2', 'base3'], [two, alone('base3')]);
  assert.strictEqual(r.albums.find((a) => a[0] === 'img/pictures/base')[3], true, 'две из трёх — сцене');
  r = await build('tie', ['base', 'base2', 'base3', 'base4'], [two, alone('base3'), alone('base4')]);
  assert.strictEqual(r.albums.find((a) => a[0] === 'img/pictures/base')[3], false, 'поровну — ничья');
  assert.strictEqual(await r.svc.scene('tie', 'img/pictures/base'), null);
  r = await build('minority', ['base', 'base2', 'base3', 'base4', 'base5'], [two, alone('base3'), alone('base4'), alone('base5')]);
  assert.strictEqual(r.albums.find((a) => a[0] === 'img/pictures/base')[3], false, 'меньше — не её альбом');

  // Варианты из ветки самой сцены — её; но если их на главной ветке показывает другое событие, оно главнее
  const v = (a, b) => sw(show(a), show(b));
  r = await build('variants', ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'], [[...v('v1', 'v2'), ...say('one'), ...v('v1', 'v3'), ...v('v1', 'v4'), ...v('v1', 'v5'), ...say('two')], alone('v6')]);
  assert.strictEqual(r.albums.find((a) => a[0] === 'img/pictures/v')[3], true);
  assert.strictEqual(await r.steps('img/pictures/v'), 'pic:v1.png say:one say:two');
  r = await build('variantTaken', ['v1', 'v2'], [[...v('v1', 'v2'), ...say('one'), show('v1'), ...say('two')], alone('v2')]);
  assert.strictEqual(r.albums.find((a) => a[0] === 'img/pictures/v')[3], false, 'v2 на главной ветке другого события');

  // «x.png» и «x.jpg» — одна картинка для команды показа
  r = await build('twin', ['base', 'base2', 'base2.jpg', 'base3', 'base4'], [two, alone('base3'), alone('base4')]);
  assert.strictEqual(r.albums.find((a) => a[0] === 'img/pictures/base')[3], true);

  // Плееру нечего показать — без кнопки: ни реплик, или одни пустые окна
  r = await build('quiet', ['base', 'base2'], [[show('base'), c(230, [60]), show('base2'), c(230, [60])]]);
  assert.ok(r.albums.every((a) => !a[3]));
  r = await build('emptyLines', ['page1', 'page2', 'page3'], [[show('page1'), ...say(''), show('page2'), ...say(''), show('page3'), ...say('')]]);
  assert.ok(r.albums.every((a) => !a[3]));

  // Комната воспоминаний показывает миниатюру альбома на главной ветке, а настоящая сцена — только в ветках: альбом общий
  r = await build('replay', ['barA1', 'barA2', 'barB1', 'barB2'], [
    [...v('barB1', 'barA1'), ...say('one'), ...v('barB2', 'barA2'), ...say('two')],
    [thumb('barA1'), ...say('I should not remember this'), c(117, [1])]]);
  assert.strictEqual(r.albums.find((a) => a[0] === 'img/pictures/barA')[3], false);
  assert.strictEqual(await r.steps(r.index.albums.find((a) => a.key.startsWith('events/')).key), 'pic:barB1.png say:one pic:barB2.png say:two');

  // События со склейкой остаются как были, рядом — сцена по имени
  r = await build('combined', ['room', 'face1', 'face2', 'date1', 'date2'], [
    [show('room'), show('face1', 2), ...say('hello'), show('face2', 2), ...say('bye')],
    [show('date1'), ...say('three'), show('date2'), ...say('four')]]);
  assert.deepStrictEqual(r.albums.map((a) => [a[0], a[1], a[2], a[3]]).sort(),
    [['ev:Сцена 1', 'cg', 2, true], ['img/pictures/date', 'cg', 2, true], ['img/pictures/face', 'layer', 2, false]].sort());
  assert.strictEqual(await r.steps(r.index.albums.find((a) => a.key.startsWith('events/')).key), 'pic:@cg say:hello pic:@cg say:bye');

  // Склейка сценария по имени (основа — окно на холсте во весь экран) не меняет обрезку склейки альбома события,
  // у которой та же картинка — слой. Рамки у картинки нет в замерах прошлой сборки (как у игр до рамок): её домеривают
  // только основе. Сравниваем с игрой без этой сцены. Шаг сцены «окно + лицо» не попадает в кадры альбомов (за ним ждут
  // вспышку), поэтому склейка для него — новая, от блока раздачи
  const crops = async (x) => Object.values(JSON.parse(await fsp.readFile(x.svc.scenesPath(x.label), 'utf8'))).map((l) => JSON.stringify(l[0].crop || null)).sort();
  const noBox = async (x) => {
    const file = path.join(path.dirname(x.svc.indexPath(x.label)), 'gallery-opaque.json');
    const known = JSON.parse(await fsp.readFile(file, 'utf8'));
    for (const rel of Object.keys(known)) if (/win2\./.test(rel)) known[rel] = known[rel].slice(0, 3);
    await fsp.writeFile(file, JSON.stringify(known));
    x.index = await x.svc.runBuild(x.label, { done: 0, total: 0 });
  };
  const event1 = [show('win1'), show('win2', 2), ...say('hello'), show('win2', 3), ...say('bye')];
  const scene2 = [show('date1'), ...say('three'), show('date2'), ...say('four'), show('win2'), show('face1', 2), c(224, [[255, 255, 255, 255], 10, true]), c(235, [2])];
  const withLabel = (x, label) => Object.assign(x, { label });
  const control = withLabel(await build('cropControl', ['win1', 'win2', 'date1', 'date2', 'face1'], [event1]), 'cropControl');
  r = withLabel(await build('cropHosted', ['win1', 'win2', 'date1', 'date2', 'face1'], [event1, scene2]), 'cropHosted');
  await noBox(control);
  await noBox(r);
  const base = await crops(control);
  assert.ok(base.some((x) => x !== 'null'), 'у склейки события есть обрезка по окну');
  assert.ok(r.index.albums.some((a) => a.key === 'img/pictures/date' && a.script), 'сцена по имени получила сценарий');
  assert.ok(Object.values(JSON.parse(await fsp.readFile(r.svc.scenesPath('cropHosted'), 'utf8'))).some((l) => l[0].rel.endsWith('win2.png') && l[1]?.rel.endsWith('face1.png')), 'склейка блока раздачи есть');
  const got = await crops(r);
  for (const x of base) assert.ok(got.includes(x), `обрезка склейки события та же: ${x} (${got})`);

  // Блок раздачи с ошибкой: сборка как без него — альбомы те же, сценария по имени нет
  const speech = require('../src/services/galleryScenes.js').speech;
  require('../src/services/galleryScenes.js').speech = () => { throw new Error('сбой раздачи'); };
  try { r = await build('boom', ['base', 'base2'], [two]); } finally { require('../src/services/galleryScenes.js').speech = speech; }
  assert.deepStrictEqual(r.albums, [['img/pictures/base', 'cg', 2, false]]);
  assert.strictEqual(await r.svc.scene('boom', 'img/pictures/base'), null);
});

// Ветки выбора в сценарии сцены: выбор кнопками в плеере. Помощники — в каждом тесте свои, как у соседей
test('сценарий «выбор в сцене»: у выбора номер и метки главной ветки, маршрут другого варианта до выбора — как главный; альбомы, кадры и главный путь — прежние', () => {
  const { runList, analyze, stripBranches } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  // Как «Haruki 2» у Marrow Fen: два выбора подряд, у каждого обе ветки с CG
  const list = [show(1, 'h/base'), ...say('start'),
    ...choice(['Only Cup ?', 'Cup + Pea ?'], [[show(1, 'h/cup', 1), ...say('cup', 1)], [show(1, 'h/pea1', 1), ...say('pea one', 1), show(1, 'h/pea2', 1), ...say('pea two', 1)]]),
    show(1, 'h/mid'), ...say('middle'),
    ...choice(['Only Cup ?', 'Only Pool ?'], [[show(1, 'h/cup2', 1), ...say('cup again', 1)], [show(1, 'h/pool', 1), ...say('pool', 1)]]),
    ...say('end'), c(0)];
  const short = (x) => (x.k === 'pics' ? `pics:${x.pics.map((p) => p.name).join('+')}` : x.k === 'say' ? `say:${x.l.join('/')}` : x.k === 'choice' ? `choice:${x.i}:${x.c || ''}`
    : x.k === 'opt' ? `opt:${x.c}/${x.n}` : x.k === 'join' ? `join:${x.c}` : x.k);
  const env = { where: 'm25e4p0', ceOf: new Map() };
  const main = runList(list, [], null, env);
  assert.deepStrictEqual(main.scenario.map(short), [
    'pics:h/base', 'say:start', 'choice:0:m25e4p0:3', 'opt:m25e4p0:3/0', 'pics:h/cup', 'say:cup', 'join:m25e4p0:3',
    'pics:h/mid', 'say:middle', 'choice:0:m25e4p0:21', 'opt:m25e4p0:21/0', 'pics:h/cup2', 'say:cup again', 'join:m25e4p0:21', 'say:end']);
  // Без where — прежний сценарий без меток и номеров; с where — он же, если их убрать. Кадры одни и те же
  const plain = runList(list, [], null);
  assert.ok(!plain.scenario.some((x) => x.c || x.k === 'opt' || x.k === 'join'));
  assert.deepStrictEqual(stripBranches(main.scenario), plain.scenario);
  assert.deepStrictEqual(main.frames, plain.frames);
  // Маршрут через «Cup + Pea ?»: до выбора шаг в шаг как главный (у выбора другой только i), между метками — своя ветка
  const alt = runList(list, [], null, { ...env, force: new Map([['m25e4p0:3', 1]]) });
  const at = alt.scenario.findIndex((x) => x.k === 'opt');
  assert.deepStrictEqual(alt.scenario.slice(0, at - 1), main.scenario.slice(0, 2));
  assert.deepStrictEqual({ ...alt.scenario[at - 1], i: 0 }, main.scenario[2]);
  assert.deepStrictEqual(alt.scenario.slice(at + 1, alt.scenario.findIndex((x) => x.k === 'join')).map(short), ['pics:h/pea1', 'say:pea one', 'pics:h/pea2', 'say:pea two']);
  assert.strictEqual(alt.scenario[at].n, 1);

  // analyze: событие игры (m…e…p…) — с ветками, источник без места — без них. Группы, кадры, клипы и счёт картинок те же
  const names = ['h/base', 'h/cup', 'h/pea1', 'h/pea2', 'h/mid', 'h/cup2', 'h/pool'];
  const run = (id) => analyze([{ id, name: 'Haruki 2', where: '', list }], [], () => 'cg', () => false, names, [], () => false, null);
  const withB = run('m25e4p0');
  const without = run('x25');
  const rest = ({ id, script, ...g }) => g;
  assert.deepStrictEqual(withB.groups.map(rest), without.groups.map(rest));
  assert.deepStrictEqual(withB.clips, without.clips);
  assert.deepStrictEqual(withB.uses, without.uses);
  const g = withB.groups[0];
  assert.ok(!without.groups[0].script.some((x) => x.c || x.routes || x.k === 'join'), 'без места — прежний сценарий');
  assert.deepStrictEqual(stripBranches(g.script), without.groups[0].script, 'главный путь — прежний');
  const ch = g.script.filter((x) => x.k === 'choice');
  assert.deepStrictEqual(ch.map((x) => [x.c, x.routes.map((r) => r.n)]), [['m25e4p0:3', [1]], ['m25e4p0:21', [1]]]);
  assert.ok(g.script.some((x) => x.k === 'join' && x.c === 'm25e4p0:3') && !g.script.some((x) => x.alts));
  const piece = (script, ck) => { const a = script.findIndex((x) => x.k === 'opt' && x.c === ck); return script.slice(a + 1, script.findIndex((x, j) => j > a && x.k === 'join' && x.c === ck)); };
  const view = (x) => (x.k === 'pic' ? `pic:${x.item.name}` : x.k === 'say' ? `say:${x.l[0]}` : x.k);
  assert.deepStrictEqual(piece(ch[0].routes[0].script, 'm25e4p0:3').map(view), ['pic:h/pea1', 'say:pea one', 'pic:h/pea2', 'say:pea two']);
  assert.deepStrictEqual(piece(ch[1].routes[0].script, 'm25e4p0:21').map(view), ['pic:h/pool', 'say:pool']);
});

test('сценарий «пустой вариант»: «Yes/No» с пустым «No» (или с одной вспышкой) — прежний выбор без веток с отметкой e (плеер проходит молча); у «Сцена / Только CG / Отмена» «Отмена» — пустая ветка', () => {
  const { analyze, stripBranches } = require('../src/services/galleryScenes.js');
  const { choiceStep } = require('../src/services/sceneLangs.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const yesNo = [show(1, 'e/a'), ...say('hi'), ...choice(['View Event?', 'No'], [[show(1, 'e/b', 1), ...say('yes', 1)], []]), ...say('bye'), c(0)];
  const three = [show(1, 'f/a'), ...say('hi'), ...choice(['Scene', 'CG only', 'Cancel'], [[show(1, 'f/b', 1), ...say('scene', 1)], [show(1, 'f/c', 1), c(230, [60], 1)], []]), ...say('bye'), c(0)];
  // Меню комнаты: у закрытой сцены в ветке только вспышка — своего содержания нет, выбор прежний
  const flash = [show(1, 'g/a'), ...say('hi'), ...choice(['Open', 'Locked'], [[show(1, 'g/b', 1), ...say('open', 1)], [c(224, [[255, 255, 255, 255], 10, false], 1)]]), ...say('bye'), c(0)];
  const names = ['e/a', 'e/b', 'f/a', 'f/b', 'f/c', 'g/a', 'g/b'];
  const { groups } = analyze([{ id: 'm1e1p0', name: 'Yes', where: '', list: yesNo }, { id: 'm1e2p0', name: 'Three', where: '', list: three }, { id: 'm1e3p0', name: 'Flash', where: '', list: flash }],
    [], () => 'cg', () => false, names, [], () => false, null);
  const [a, b, g] = groups;
  assert.ok(!g.script.some((x) => x.c || x.routes || x.k === 'join'), 'одна вспышка — не содержание');
  assert.ok(!a.script.some((x) => x.c || x.routes || x.k === 'join'), 'у «No» своих шагов нет — выбор прежний');
  // Другие варианты прогнаны и пусты, сцена после них та же — меню плеер проходит молча
  assert.deepStrictEqual(a.script.find((x) => x.k === 'choice'), { k: 'choice', o: ['View Event?', 'No'], i: 0, e: 1 });
  assert.strictEqual(g.script.find((x) => x.k === 'choice').e, 1, 'вспышка — тоже пусто');
  // Отметка доходит до плеера: шаг выбора ответа сцены её держит
  assert.deepStrictEqual(choiceStep(a.script.find((x) => x.k === 'choice'), (v) => v, (v) => v), { k: 'choice', o: ['View Event?', 'No'], i: 0, e: 1 });
  const ch = b.script.find((x) => x.k === 'choice');
  assert.ok(!('e' in ch), 'выбор с ветками — кнопки, не молчаливый');
  assert.deepStrictEqual(ch.routes.map((r) => r.n), [1, 2]);
  const piece = (script, ck) => { const s = script.findIndex((x) => x.k === 'opt' && x.c === ck); return script.slice(s + 1, script.findIndex((x, j) => j > s && x.k === 'join' && x.c === ck)); };
  assert.deepStrictEqual(piece(ch.routes[1].script, ch.c), [], '«Отмена» сразу ведёт к продолжению');
  assert.deepStrictEqual(piece(ch.routes[0].script, ch.c).map((x) => x.k), ['pic', 'wait']);
  assert.deepStrictEqual(stripBranches(b.script).map((x) => x.k), ['pic', 'say', 'choice', 'pic', 'say', 'say']);
});

test('сценарий «пустой вариант»: отметки e нет, если хоть один другой вариант не прогнан — десятый вариант (CHOICE_OPTS), предел прогонов игры', () => {
  // Что в непрогнанном варианте, не знаем — молча мимо такого меню плеер не идёт, показывает прежний список
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const ten = ['View', ...Array.from({ length: 9 }, (_, k) => `No ${k + 1}`)];
  const big = [show(1, 'e/a'), ...say('hi'), ...choice(ten, [[show(1, 'e/b', 1), ...say('yes', 1)], ...ten.slice(1).map(() => [])]), ...say('bye'), c(0)];
  const yesNo = [show(1, 'f/a'), ...say('hi'), ...choice(['View Event?', 'No'], [[show(1, 'f/b', 1), ...say('yes', 1)], []]), ...say('bye'), c(0)];
  const names = ['e/a', 'e/b', 'f/a', 'f/b'];
  const menuOf = (g) => g.script.find((x) => x.k === 'choice');
  const { groups } = analyze([{ id: 'm1e1p0', name: 'Ten', where: '', list: big }, { id: 'm1e2p0', name: 'Yes', where: '', list: yesNo }],
    [], () => 'cg', () => false, names, [], () => false, null);
  assert.strictEqual(menuOf(groups[0]).o.length, 10);
  assert.ok(!('e' in menuOf(groups[0])), 'десятый вариант не прогнан — меню прежнее');
  // То же меню на девять вариантов прогнано целиком — молчаливое
  const nine = ten.slice(0, 9);
  const small = analyze([{ id: 'm1e1p0', name: 'Nine', where: '', list: [show(1, 'e/a'), ...say('hi'), ...choice(nine, [[show(1, 'e/b', 1), ...say('yes', 1)], ...nine.slice(1).map(() => [])]), ...say('bye'), c(0)] }],
    [], () => 'cg', () => false, names, [], () => false, null);
  assert.strictEqual(menuOf(small.groups[0]).e, 1);
  assert.strictEqual(menuOf(groups[1]).e, 1, 'в той же игре меню на два варианта — молчаливое');
  // Прогонов на игру не осталось — меню не прогнано совсем
  const cut = analyze([{ id: 'm1e2p0', name: 'Yes', where: '', list: yesNo }], [], () => 'cg', () => false, names, [], () => false, null, { gameRoutes: 0 });
  assert.ok(!('e' in menuOf(cut.groups[0])), 'предел прогонов игры — меню прежнее');
});

test('сценарий «меню комнаты воспоминаний»: ветки меню, что повторяют чужие сцены, — «copy»; выбор внутри сюжетной сцены остаётся, даже если её вариант — главный путь копии (Sir Edmund)', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const two = (a, b, indent) => [show(1, a, indent), ...say(`${a} line`, indent), show(1, b, indent), ...say(`${b} line`, indent)];
  // Сюжетная сцена: CG, потом выбор «отдохнуть» или «Sir Edmund» (у второго свои CG)
  const story = [...two('s/s1', 's/s2', 0), ...choice(['Rest', 'Sir Edmund'], [[show(1, 's/r1', 1), ...say('rest', 1)], two('s/k1', 's/k2', 1)]), ...say('story end'), c(0)];
  // Копия ветки «Sir Edmund» — главный путь других событий, их пять: для isCg это уже повтор, а не CG, но копия — та же
  const replay = [...two('s/k1', 's/k2', 0), c(0)];
  // Комната воспоминаний: до выбора CG нет — это меню (и ни одной реплики до него). Сюжет и Sir Edmund — копии, через общее
  // событие — тоже, «Extra» — своё, «Cancel» — пусто
  const room = [...choice(['Story', 'Edmund', 'Via CE', 'Extra', 'Cancel'],
    [two('s/s1', 's/s2', 1), two('s/k1', 's/k2', 1), [c(117, [1], 1)], two('s/x1', 's/x2', 1), []]), c(0)];
  // Та же комната без своего варианта: выбор прежний, сценарий комнаты — как раньше
  const room2 = [...say('Again?'), ...choice(['Story', 'Edmund', 'Cancel'], [[...two('s/s1', 's/s2', 1), show(1, 's/y1', 1), ...say('y', 1)], two('s/k1', 's/k2', 1), []]), c(0)];
  const ces = [null, { id: 1, name: 'Story', list: story }];
  const names = ['s/s1', 's/s2', 's/r1', 's/k1', 's/k2', 's/x1', 's/x2', 's/y1'];
  const { groups } = analyze([{ id: 'ce1', name: 'Story', where: '', list: story }, { id: 'm5e1p0', name: 'Room', where: 'Room', list: room },
    { id: 'm5e2p0', name: 'Replay', where: 'Room', list: replay }, { id: 'm5e3p0', name: 'Room 2', where: 'Room', list: room2 },
    ...[4, 5, 6, 7].map((e) => ({ id: `m5e${e}p0`, name: `Replay ${e}`, where: 'Room', list: replay })),
    // CG сюжета до выбора тоже повторяют четыре события («Evento Faro»: Poppy до Sir Edmund) — сцена от этого не меню
    ...[8, 9, 10, 11].map((e) => ({ id: `m5e${e}p0`, name: `Story copy ${e}`, where: 'Room', list: [...two('s/s1', 's/s2', 0), c(0)] }))], ces, () => 'cg', () => false, names, [], () => false, null);
  const by = (id) => groups.find((g) => g.id === id);
  const sc = by('ce1').script.find((x) => x.k === 'choice');
  assert.deepStrictEqual([sc.routes.map((r) => r.n), sc.skip], [[1], {}], 'выбор внутри сцены остаётся');
  const menu = by('m5e1p0').script.find((x) => x.k === 'choice');
  assert.deepStrictEqual([menu.routes.map((r) => r.n), menu.skip], [[3, 4], { 1: 'copy', 2: 'copy' }]);
  const piece = (script, ck) => { const a = script.findIndex((x) => x.k === 'opt' && x.c === ck); return a < 0 ? null : script.slice(a + 1, script.findIndex((x, j) => j > a && x.k === 'join' && x.c === ck)); };
  assert.deepStrictEqual(piece(menu.routes.find((r) => r.n === 4).script, menu.c), [], '«Cancel» — пустая ветка, хоть в его маршруте нет ни одной реплики');
  assert.ok(!by('m5e3p0').script.some((x) => x.c || x.routes || x.k === 'join'), 'меню из одних копий — прежний выбор');
  // Вариант-копия не прогнан (а «Cancel» пуст) — меню не молчаливое: плеер показывает список, как раньше
  assert.ok(!('e' in by('m5e3p0').script.find((x) => x.k === 'choice')), 'копия — не «пусто»');
});

test('сценарий «выбор в выборе»: вложенный выбор в главной и в другой ветке, предел глубины CHOICE_DEPTH, общее событие с выбором дважды — «#1»', () => {
  const { analyze, CHOICE_DEPTH } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const opt = (name, d, more = []) => [show(1, name, d), ...say(name, d), ...more];
  assert.strictEqual(CHOICE_DEPTH, 3);
  // A: в главной ветке — B; в другой — C, в нём E, в нём F (четвёртый уровень на маршруте)
  const deep = (d) => choice(['f0', 'f1'], [opt('n/t0', d + 1), opt('n/t1', d + 1)], d);
  const list = [...opt('n/base', 0),
    ...choice(['a0', 'a1'], [
      opt('n/p0', 1, choice(['b0', 'b1'], [opt('n/q0', 2), opt('n/q1', 2)], 1)),
      opt('n/p1', 1, choice(['c0', 'c1'], [opt('n/r0', 2), opt('n/r1', 2, choice(['e0', 'e1'], [opt('n/s0', 3), opt('n/s1', 3, deep(3))], 2))], 1))]),
    c(117, [5]), c(117, [5]), ...say('end'), c(0)];
  const ce5 = [...choice(['d0', 'd1'], [opt('n/d0', 1), opt('n/d1', 1)]), c(0)];
  const ces = [null, null, null, null, null, { id: 5, name: 'D', list: ce5 }];
  const key = (label) => `m2e1p0:${list.findIndex((x) => x.code === 102 && x.parameters[0][0] === label)}`;
  const names = [...'base p0 p1 q0 q1 r0 r1 s0 s1 t0 t1 d0 d1'.split(' ').map((n) => `n/${n}`)];
  const { groups } = analyze([{ id: 'm2e1p0', name: 'Nested', where: '', list }], ces, () => 'cg', () => false, names, [], () => false, null);
  const script = groups[0].script;
  // Верхний список: A, B (в главной ветке A), D дважды — «ce5:0» и «ce5:0#1»
  assert.deepStrictEqual(script.filter((x) => x.k === 'choice').map((x) => [x.c, x.routes.map((r) => r.n)]), [[key('a0'), [1]], [key('b0'), [1]], ['ce5:0', [1]], ['ce5:0#1', [1]]]);
  const piece = (s, ck) => { const a = s.findIndex((x) => x.k === 'opt' && x.c === ck); return s.slice(a + 1, s.findIndex((x, j) => j > a && x.k === 'join' && x.c === ck)); };
  // Маршрут A=1: в его куске C с ветками; в маршруте C=1 — E с ветками; в маршруте E=1 — F уже прежний
  const a1 = piece(script[script.findIndex((x) => x.c === key('a0'))].routes[0].script, key('a0'));
  const cc = a1.find((x) => x.k === 'choice');
  assert.deepStrictEqual([cc.c, cc.routes.map((r) => r.n)], [key('c0'), [1]]);
  const c1 = piece(cc.routes[0].script, key('c0'));
  const e = c1.find((x) => x.k === 'choice');
  assert.deepStrictEqual([e.c, e.routes.map((r) => r.n)], [key('e0'), [1]]);
  const e1 = piece(e.routes[0].script, key('e0'));
  assert.deepStrictEqual(e1.find((x) => x.k === 'choice'), { k: 'choice', o: ['f0', 'f1'], i: 0 }, 'глубже CHOICE_DEPTH — прежний выбор');
  assert.deepStrictEqual(e1.filter((x) => x.k === 'say').map((x) => x.l[0]), ['n/s1', 'n/t0']);
});

test('сценарий «длинная ветка»: отказ в шагах внутри ветки и сверх ROUTES_MAX прогонов — far (свой файл), главный путь цел; не хватило и большого запаса или вариантов больше CHOICE_OPTS — «big»', () => {
  const { analyze, stripBranches, ROUTES_MAX, CHOICE_OPTS, DEEP } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const opt = (name, d = 1, lines = 1) => [show(1, name, d), ...Array.from({ length: lines }, (_, j) => say(`${name} ${j}`, d)).flat()];
  const names = [];
  const pic = (n) => { names.push(n); return n; };
  // 1400 реплик до выбора: ветке на 200 реплик места в сценарии уже нет, главной на одну — есть. Ветка endless — больше и большого запаса
  const long = [show(1, pic('l/base')), ...Array.from({ length: 1400 }, (_, j) => say(`line ${j}`)).flat(),
    ...choice(['short', 'long', 'mid', 'endless'], [opt(pic('l/s')), opt(pic('l/l'), 1, 200), opt(pic('l/m')), opt(pic('l/e'), 1, 1500 * DEEP)]), ...say('after'), c(0)];
  // Четыре выбора по 8 вариантов: прогонов 4 × 7, больше ROUTES_MAX — у последнего часть вариантов со своими файлами
  const many = [show(1, pic('r/base')), ...say('start'), ...[0, 1, 2, 3].flatMap((q) => choice(Array.from({ length: 8 }, (_, k) => `q${q}o${k}`), Array.from({ length: 8 }, (_, k) => opt(pic(`r/${q}_${k}`)))))
    , ...say('end'), c(0)];
  // 11 вариантов: клавиш 1–9 хватает на CHOICE_OPTS, дальше «big»
  const wide = [show(1, pic('w/base')), ...say('start'), ...choice(Array.from({ length: 11 }, (_, k) => `o${k}`), Array.from({ length: 11 }, (_, k) => opt(pic(`w/${k}`)))), ...say('end'), c(0)];
  const sources = [{ id: 'm3e1p0', name: 'Long', where: '', list: long }, { id: 'm3e2p0', name: 'Many', where: '', list: many }, { id: 'm3e3p0', name: 'Wide', where: '', list: wide }];
  const withB = analyze(sources, [], () => 'cg', () => false, names, [], () => false, null);
  const without = analyze(sources.map((s) => ({ ...s, id: s.id.replace('m', 'x') })), [], () => 'cg', () => false, names, [], () => false, null);
  const by = (id) => withB.groups.find((g) => g.id === id);
  const lc = by('m3e1p0').script.find((x) => x.k === 'choice');
  assert.deepStrictEqual([lc.routes.map((r) => r.n), lc.far, lc.skip], [[1, 2], [1], { 3: 'big' }]);
  const piece = (script, ck) => { const a = script.findIndex((x) => x.k === 'opt' && x.c === ck); return script.slice(a + 1, script.findIndex((x, j) => j > a && x.k === 'join' && x.c === ck)); };
  assert.deepStrictEqual(piece(lc.routes[0].script, lc.c).filter((x) => x.k === 'say').map((x) => x.l[0]), Array.from({ length: 200 }, (_, j) => `l/l ${j}`), 'длинная ветка — целиком, до продолжения');
  assert.deepStrictEqual(stripBranches(by('m3e1p0').script), without.groups[0].script, 'главный путь цел');
  assert.strictEqual(ROUTES_MAX, 24);
  const mc = by('m3e2p0').script.filter((x) => x.k === 'choice');
  assert.deepStrictEqual(mc.map((x) => x.routes.length), [7, 7, 7, 7]);
  assert.deepStrictEqual(mc.map((x) => x.far), [undefined, undefined, undefined, [4, 5, 6, 7]], 'в самом сценарии — столько же веток, сколько и раньше: ROUTES_MAX');
  assert.deepStrictEqual(mc[3].skip, {});
  const wc = by('m3e3p0').script.find((x) => x.k === 'choice');
  assert.strictEqual(CHOICE_OPTS, 9);
  assert.deepStrictEqual([wc.routes.map((r) => r.n), wc.skip], [[1, 2, 3, 4, 5, 6, 7, 8], { 9: 'big', 10: 'big' }]);
});

test('сценарий «выбор решает дальше»: вариант ставит только переменную, а «Если» дальше кладёт другую CG, — кнопки и ветка до конца сцены; прыжок к метке в ветку соседа — ветка не пустая', () => {
  const { analyze, stripBranches } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const setVar = (v, val, indent) => c(122, [v, v, 0, 0, val], indent);
  const ifVar = (v, val, yes, no, indent = 0) => [c(111, [1, v, 0, val, 0], indent), ...yes, c(0, [], indent + 1), c(411, [], indent), ...no, c(0, [], indent + 1), c(412, [], indent)];
  // Mirror Lake «青木澪 (2)»: «в форме» или «в пальто» ставит переменную, а картинки различаются дальше по сцене
  const dress = [show(1, 'a/base'), ...say('start'), ...choice(['Keep the grey apron', 'Give her a coat'], [[setVar(5, 0, 1)], [setVar(5, 1, 1)]]),
    ...say('mid'), ...ifVar(5, 0, [show(1, 'a/apron', 1), ...say('u', 1)], [show(1, 'a/coat', 1), ...say('n', 1)]), ...say('end'), c(0)];
  // Стеклянный сад «港モブ６»: второй вариант ставит переменную и прыгает к метке внутри ветки первого
  const jump = [show(1, 'k/base'), ...say('hi'), ...choice(['Sing', 'Dance', 'No'], [
    [setVar(7, 0, 1), c(118, ['play'], 1), show(1, 'k/act', 1), ...say('act', 1), ...ifVar(7, 0, [show(1, 'k/sing', 2), ...say('sing', 2)], [show(1, 'k/dance', 2), ...say('dance', 2)], 1)],
    [setVar(7, 1, 1), c(119, ['play'], 1)],
    [...say('no', 1)]]), c(0)];
  const names = ['a/base', 'a/apron', 'a/coat', 'k/base', 'k/act', 'k/sing', 'k/dance'];
  const sources = [{ id: 'm1e1p0', name: 'Dress', where: '', list: dress }, { id: 'm1e2p0', name: 'Coast', where: '', list: jump }];
  const run = (list) => analyze(list, [], () => 'cg', () => false, names, [], () => false, null);
  const { groups } = run(sources);
  const plain = run(sources.map((x) => ({ ...x, id: x.id.replace('m', 'x') }))).groups;
  const view = (x) => (x.k === 'pic' ? `pic:${x.item.name}` : x.k === 'say' ? `say:${x.l[0]}` : x.k);
  const piece = (script, ck) => { const a = script.findIndex((x) => x.k === 'opt' && x.c === ck); return script.slice(a + 1, script.findIndex((x, j) => j > a && x.k === 'join' && x.c === ck)); };
  const d = groups.find((g) => g.id === 'm1e1p0');
  const dc = d.script.find((x) => x.k === 'choice');
  assert.deepStrictEqual(dc.routes.map((r) => r.n), [1], 'вариант с одной переменной — кнопка');
  assert.deepStrictEqual(piece(dc.routes[0].script, dc.c).map(view), ['say:mid', 'pic:a/coat', 'say:n', 'say:end'], 'ветка — весь остаток сцены');
  assert.deepStrictEqual([d.script.at(-1).k, d.script.at(-1).c], ['join', dc.c], 'join главного — в конце');
  assert.deepStrictEqual(stripBranches(d.script), plain.find((g) => g.id === 'x1e1p0').script, 'главный путь — прежний');
  const k = groups.find((g) => g.id === 'm1e2p0');
  const kc = k.script.find((x) => x.k === 'choice');
  assert.deepStrictEqual(kc.routes.map((r) => r.n), [1, 2]);
  assert.deepStrictEqual(piece(kc.routes[0].script, kc.c).map(view), ['pic:k/act', 'say:act', 'pic:k/dance', 'say:dance'], 'прыжок к метке — её блок с переменной варианта');
  assert.deepStrictEqual(piece(kc.routes[1].script, kc.c).map(view), ['say:no']);
  assert.deepStrictEqual(stripBranches(k.script), plain.find((g) => g.id === 'x1e2p0').script);
});

test('сценарий «длинная ветка до конца сцены»: сцена длиннее предела прогона — вариант сходится с главным путём, хоть с большим запасом и видно дальше него', () => {
  const { analyze, stripBranches } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  // Пустые команды: шагов в сценарии не дают, а запас прогона (8000 команд) тратят
  const idle = (n, indent = 0) => Array.from({ length: n }, () => c(121, [1, 1, 0], indent));
  // Ветка в 9000 команд; главный путь после выбора сам не доходит до конца сцены
  const list = [show(1, 'z/a'), ...say('start'), ...choice(['one', 'two'], [[show(1, 'z/b', 1), ...say('one', 1)], [show(1, 'z/c', 1), ...say('two', 1), ...idle(9000, 1), ...say('two end', 1)]]),
    ...say('after'), ...idle(9000), show(1, 'z/d'), ...say('far end'), c(0)];
  const names = ['z/a', 'z/b', 'z/c', 'z/d'];
  const run = (id) => analyze([{ id, name: 'Far', where: '', list }], [], () => 'cg', () => false, names, [], () => false, null).groups[0].script;
  const script = run('m1e1p0');
  const ch = script.find((x) => x.k === 'choice');
  assert.deepStrictEqual([ch.routes?.map((r) => r.n), ch.far], [[1], [1]]);
  const alt = ch.routes[0].script;
  const from = alt.findIndex((x) => x.k === 'opt');
  assert.deepStrictEqual(alt.slice(from + 1, alt.findIndex((x) => x.k === 'join')).filter((x) => x.k === 'say').map((x) => x.l[0]), ['two', 'two end'], 'ветка — до продолжения, а не до конца сцены: дальше путь общий');
  assert.deepStrictEqual(stripBranches(script), run('x1'), 'главный путь — прежний');
});

test('сценарий «длинная ветка и место в сцене»: вариант, что прежняя сборка выбрасывала, а теперь оказался копией другой сцены или пустым, помечен (far 0); длинные ничего не добавили — join на месте', async (t) => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const { GalleryService } = require('../src/services/gallery.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const idle = (n, indent) => Array.from({ length: n }, () => c(121, [1, 1, 0], indent));
  const set = (v) => c(122, [5, 5, 0, 0, v], 1);
  // Меню: второй вариант длиннее прогона, а дальше по переменной показывает картинки соседней сцены
  const list = [...say('start'), ...choice(['one', 'two', 'three'], [[set(0), show(1, 'z/m', 1), ...say('one', 1), show(1, 'z/n', 1), ...say('one 2', 1)],
    [set(1), ...idle(9000, 1)], [set(0), show(1, 'z/c', 1), ...say('three', 1)]]),
    ...say('after'), c(111, [1, 5, 0, 1, 0]), show(1, 'y/1', 1), ...say('copy', 1), show(1, 'y/2', 1), ...say('copy 2', 1), c(0, [], 1), c(412), ...say('end'), c(0)];
  const other = [show(1, 'y/1'), ...say('other'), show(1, 'y/2'), ...say('other 2'), c(0)];
  const { groups } = analyze([{ id: 'm1e1p0', name: 'Menu', where: '', list }, { id: 'm1e2p0', name: 'Other', where: '', list: other }],
    [], () => 'cg', () => false, ['z/m', 'z/n', 'z/c', 'y/1', 'y/2'], [], () => false, null);
  const script = groups.find((g) => g.id === 'm1e1p0').script;
  const at = script.findIndex((x) => x.k === 'choice');
  const ch = script[at];
  assert.deepStrictEqual([ch.routes?.map((r) => r.n), ch.skip, ch.far], [[2], { 1: 'copy' }, [1]]);
  const jm = script.findIndex((x) => x.k === 'join' && x.c === ch.c);
  assert.deepStrictEqual(script.slice(jm + 1).filter((x) => x.k === 'say').map((x) => x.l[0]), ['after', 'end'], 'join — где был: сразу за вариантом, и место в сцене (sceneRoute.shapeOf) не теряется');
  // Запись сценария: копия и пустая ветка файлов не получают, но помечены
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-far0-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G'), { recursive: true });
  const index = { builtAt: 9, albums: [{ key: 'events/0/Сцена', kind: 'cg', files: ['a.png', 'b.png'] }], parts: [] };
  const line = (s) => ({ k: 'say', l: [s] });
  const pick = { k: 'choice', o: ['a', 'b', 'c', 'd', 'e'], i: 0, c: 'ce1:1', skip: { 1: 'copy', 4: 'big' }, far: [1, 2, 3] };
  const way = (n, body) => ({ n, script: [{ k: 'pic', f: 'a.png' }, { k: 'choice', o: pick.o, i: 0, c: pick.c }, { k: 'opt', c: pick.c, n }, ...body, { k: 'join', c: pick.c }] });
  await svc.writeScripts('G', path.join(root, 'G'), index, new Map([['events/0/Сцена', [{ k: 'pic', f: 'a.png' }, line('hi'), { ...pick, routes: [way(2, []), way(3, [{ k: 'pic', f: 'b.png' }, line('long')])] }, line('main'), { k: 'join', c: pick.c }]]]));
  const file = JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, 'events/0/Сцена'), 'utf8'));
  const wrote = file.steps.find((x) => x.k === 'choice');
  assert.deepStrictEqual([wrote.b, wrote.far, file.parts], [[null, 'copy', [], 'big', 'big'], { 1: 0, 2: 0, 3: 1 }, [[1]]]);
});

test('сценарий «длинная ветка не вытесняет прежнюю»: «до конца сцены» вышло только с большим запасом, а у другого варианта остаток — копия чужой сцены: обе ветки — до продолжения, как раньше', () => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const set = (v) => c(122, [5, 5, 0, 0, v], 1);
  const when = (v, body) => [c(111, [1, 5, 0, v, 0]), ...body, c(0, [], 1), c(412)];
  const idle = (n, indent) => Array.from({ length: n }, () => c(121, [1, 1, 0], indent));
  // Меню: ответ ставит переменную, дальше по ней — своё. Обычного запаса ни второму, ни третьему до конца не хватает
  const list = [...choice(['one', 'two', 'three'], [[set(0), show(1, 'z/m', 1), ...say('one', 1), show(1, 'z/n', 1), ...say('one 2', 1)], [set(1), show(1, 'z/b', 1), ...say('two', 1)], [set(2), show(1, 'z/c', 1), ...say('three', 1)]]),
    ...when(0, [show(1, 'z/a', 1), ...say('main', 1), show(1, 'z/a2', 1), ...say('main 2', 1)]),
    ...when(1, [show(1, 'y/1', 1), ...say('copy', 1), show(1, 'y/2', 1), ...say('copy 2', 1), ...idle(9000, 1)]),
    ...when(2, [show(1, 'z/e', 1), ...say('own', 1), ...idle(9000, 1)]), c(0)];
  const other = [show(1, 'y/1'), ...say('other'), show(1, 'y/2'), ...say('other 2'), c(0)];
  const { groups } = analyze([{ id: 'm1e1p0', name: 'Menu', where: '', list }, { id: 'm1e2p0', name: 'Other', where: '', list: other }],
    [], () => 'cg', () => false, ['z/a', 'z/a2', 'z/b', 'z/c', 'z/e', 'z/m', 'z/n', 'y/1', 'y/2'], [], () => false, null);
  const ch = groups.find((g) => g.id === 'm1e1p0').script.find((x) => x.k === 'choice');
  const said = (r) => { const from = r.script.findIndex((x) => x.k === 'opt'); return r.script.slice(from + 1, r.script.findIndex((x) => x.k === 'join' && x.c === ch.c)).filter((x) => x.k === 'say').map((x) => x.l[0]); };
  assert.deepStrictEqual(ch.routes?.map((r) => [r.n, said(r)]), [[1, ['two']], [2, ['three']]], JSON.stringify(ch.skip));
});

test('сценарий «предел веток»: на игру — по счёту прогонов (тот же набор веток на любой машине), на сцену — аварийный потолок времени: у второй сцены ветки есть, хоть первая его исчерпала; оставшиеся без веток выборы посчитаны', (t) => {
  const { analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const names = [];
  const pic = (n) => { names.push(n); return n; };
  const scene = (p) => [show(1, pic(`${p}/base`)), ...say('start'), ...[0, 1].flatMap((q) => choice([`a${q}`, `b${q}`], [[show(1, pic(`${p}/a${q}`), 1), ...say('a', 1)], [show(1, pic(`${p}/b${q}`), 1), ...say('b', 1)]])), ...say('end'), c(0)];
  // Часы: каждый вызов Date.now — 10 мс; прогон одной ветки — 20 мс «своего» времени
  const now = Date.now;
  let clock = 0;
  Date.now = () => (clock += 10);
  t.after(() => { Date.now = now; });
  const choices = {};
  const { groups } = analyze([{ id: 'm1e1p0', name: 'One', where: '', list: scene('p') }, { id: 'm1e2p0', name: 'Two', where: '', list: scene('q') }],
    [], () => 'cg', () => false, names, [], () => false, null, { sceneRoutesMs: 15, choices });
  Date.now = now;
  for (const g of groups) {
    const ch = g.script.filter((x) => x.k === 'choice');
    assert.deepStrictEqual(ch.map((x) => (x.routes ? x.routes.map((r) => r.n) : null)), [[1], null], g.id);
  }
  assert.strictEqual(choices.left, 2);
  assert.ok(!choices.cut);
  assert.ok(choices.slow, 'сработал потолок времени — в журнале сборки это видно');
  // Предел игры — счёт прогонов: один прогон — ветка у первого выбора первой сцены, дальше выборы без веток, время не в счёт
  const counted = {};
  const second = analyze([{ id: 'm1e1p0', name: 'One', where: '', list: scene('p') }, { id: 'm1e2p0', name: 'Two', where: '', list: scene('q') }],
    [], () => 'cg', () => false, names, [], () => false, null, { gameRoutes: 1, choices: counted });
  const routes = ['m1e1p0', 'm1e2p0'].map((id) => second.groups.find((g) => g.id === id).script.filter((x) => x.k === 'choice').map((x) => (x.routes ? x.routes.map((r) => r.n) : null)));
  assert.deepStrictEqual(routes, [[[1], null], [null, null]]);
  assert.deepStrictEqual([counted.runs, counted.cut, counted.left, counted.slow], [1, true, 3, false]);
  // Вышел срок всего разбора (самая ветвистая игра на медленной машине): веток больше не считаем, а сцены целы — те же
  // группы, реплики и картинки, что без веток
  const late = {};
  const run = (opts) => analyze([{ id: 'm1e1p0', name: 'One', where: '', list: scene('p') }, { id: 'm1e2p0', name: 'Two', where: '', list: scene('q') }],
    [], () => 'cg', () => false, names, [], () => false, null, opts).groups;
  const bare = (list) => list.map((g) => [g.id, g.script.filter((x) => x.k !== 'join' && x.k !== 'opt').map((x) => [x.k, x.l, x.o, x.item])]);
  const tired = run({ analyzeMs: -1, choices: late });
  assert.ok(tired.length === 2 && tired.every((g) => g.script.every((x) => !x.routes)));
  assert.deepStrictEqual(bare(tired), bare(run({})));
  assert.deepStrictEqual([late.runs, late.slow], [0, true], 'в журнале сборки это видно');
});

test('сценарий «ветки в файле сценария»: b с номерами файлов и звуков, join после главной ветки, файлы веток читаются, затемнение в ветке парой, «Отмена» пустая, сверх SCRIPT_BYTES — ветка своим файлом', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const { stripBranches, eachStep } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const snd = (code, name, indent = 0) => c(code, [{ name, volume: 90, pitch: 100, pan: 0 }], indent);
  const choice = (opts, branches, indent = 0) => [c(102, [opts, -1, 0, 2, 0], indent), ...branches.flatMap((b, k) => [c(402, [k, opts[k]], indent), ...b, c(0, [], indent + 1)]), c(404, [], indent)];
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-choice-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'K');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  for (const d of ['bgm', 'se']) await fsp.mkdir(path.join(game, 'audio', d), { recursive: true });
  await fsp.writeFile(path.join(game, 'audio', 'bgm', 'Theme.ogg'), 'OggS....');
  await fsp.writeFile(path.join(game, 'audio', 'se', 'Splash.ogg'), 'OggS....');
  const colors = ['red', 'blue', 'green', 'yellow', 'purple', 'white', 'orange'];
  ['k_base', 'k_cup', 'k_pea', 'l_a', 'l_b', 'l_c', 'l_d'].forEach((n, i) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colors[i]}:s=816x624`, '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', `${n}.png`)]));
  // Капли — прозрачный слой с пятном: склейка «k_pea + капли» есть только в ветке (общее событие ветки, его обход вариантов не открывает)
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue@0.0:s=816x624,format=rgba', '-f', 'lavfi', '-i', 'color=c=white:s=200x200,noise=alls=100:allf=t,format=rgba',
    '-filter_complex', 'overlay=x=300:y=200:format=auto', '-frames:v', '1', path.join(game, 'img', 'pictures', 'k_drops.png')]);
  const haruki = [snd(241, 'Theme'), show(1, 'k_base'), ...say('start'),
    ...choice(['Only Cup', 'Cup + Pea', 'Cancel'], [
      [show(1, 'k_cup', 1), ...say('cup', 1)],
      // Первая картинка ветки — та же, что у главной ветки в конце: в ветке она остаётся
      [show(1, 'k_cup', 1), ...say('pea start', 1), c(221, [], 1), show(1, 'k_pea', 1), ...say('under dark', 1), c(222, [], 1), snd(250, 'Splash', 1), ...say('splash', 1), c(117, [3], 1)],
      []]),
    ...say('after'), c(0)];
  const drops = [show(2, 'k_drops'), ...say('drops'), c(0)];
  // Ветка на 700 длинных реплик — больше SCRIPT_BYTES: своим файлом, остальное как было. Героя зовёт только она
  const text = 'x'.repeat(400);
  const big = [show(1, 'l_a'), ...say('long start'),
    ...choice(['short', 'long', 'other'], [[show(1, 'l_b', 1), ...say('short', 1)], [show(1, 'l_c', 1), ...Array.from({ length: 700 }, (_, j) => say(`${j} ${text}`, 1)).flat(), ...say('\\N[1] left', 1)], [show(1, 'l_d', 1), ...say('other', 1)]]),
    ...say('long end'), c(0)];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Haruki', list: haruki }, { id: 2, name: 'Long', list: big }, { id: 3, name: 'Drops', list: drops }]));
  await fsp.writeFile(path.join(game, 'data', 'Actors.json'), JSON.stringify([null, { id: 1, name: 'Hero' }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.junkAlbums = async () => {};
  svc.vision = { available: false, version: 'test' };
  svc.visionPass = async () => {};
  const index = await svc.runBuild('K', { done: 0, total: 0 });
  const album = (title) => index.albums.find((a) => a.key.startsWith('events/') && a.key.endsWith(title));
  const fileOf = async (a) => JSON.parse(await fsp.readFile(svc.scriptPath('K', index.scripts, a.key), 'utf8'));
  const k = await fileOf(album('Haruki'));
  const ch = k.steps.find((x) => x.k === 'choice');
  assert.deepStrictEqual(Object.keys(ch), ['k', 'o', 'i', 'c', 'b']);
  assert.strictEqual(ch.c, 'ce1:4');
  assert.strictEqual(ch.b[0], null);
  assert.deepStrictEqual(ch.b[2], [], '«Отмена» — сразу продолжение');
  const name = (i) => k.files[i].split('/').pop();
  // Главный путь: выбор, главная ветка, join, продолжение; без меток — прежний вид шагов
  assert.deepStrictEqual(k.steps.map((x) => (x.k === 'pic' ? `pic:${name(x.i)}` : x.k === 'say' ? `say:${x.l[0]}` : x.k)), ['snd', 'pic:k_base.png', 'say:start', 'choice', 'pic:k_cup.png', 'say:cup', 'join', 'say:after']);
  assert.deepStrictEqual(k.steps[6], { k: 'join', c: 'ce1:4' });
  assert.ok(!JSON.stringify(k).includes('"opt"'), 'меток opt в файле нет');
  const b1 = ch.b[1];
  assert.deepStrictEqual(b1.filter((x) => x.k === 'pic' || x.k === 'say').map((x) => (x.k === 'pic' ? `pic:${k.files[x.i].startsWith('@cg/') ? '@cg' : name(x.i)}` : `say:${x.l[0]}`)),
    ['pic:k_cup.png', 'say:pea start', 'pic:k_pea.png', 'say:under dark', 'say:splash', 'pic:@cg', 'say:drops']);
  assert.deepStrictEqual(b1.filter((x) => x.k === 'fx' && x.t === 'fade').map((x) => x.o), [1, 0], 'затемнение в ветке — парой');
  const splash = b1.find((x) => x.k === 'snd');
  assert.deepStrictEqual([k.sounds[0], k.sounds[splash.f]], ['audio/bgm/Theme.ogg', 'audio/se/Splash.ogg'], 'звуки ветки — номерами в общем списке');
  // Склейка ветки — в files сценария и в parts оглавления: её можно читать, альбомы её не получили
  const cg = k.files[b1.find((x) => x.k === 'pic' && k.files[x.i].startsWith('@cg/')).i];
  assert.ok(index.parts.includes(cg) && !index.albums.some((a) => a.files.includes(cg)));
  assert.ok(Object.keys(JSON.parse(await fsp.readFile(svc.scenesPath('K'), 'utf8'))).includes(cg.slice('@cg/'.length)), 'склейка ветки описана');
  assert.strictEqual(album('Haruki').sum.b, 1, 'сводка: выборов с ветками');
  // Сверх SCRIPT_BYTES: длинная ветка — своим файлом рядом (в самом сценарии — «big», как её видел плеер до этого), другая — на месте
  const l = await fileOf(album('Long'));
  const lc = l.steps.find((x) => x.k === 'choice');
  assert.deepStrictEqual([lc.b[0], lc.b[1]], [null, 'big']);
  assert.ok(Array.isArray(lc.b[2]) && lc.b[2].some((x) => x.k === 'say' && x.l[0] === 'other'));
  assert.ok(JSON.stringify(l).length < 256 * 1024);
  assert.deepStrictEqual(lc.far, { 1: 1 });
  assert.deepStrictEqual(l.parts.map((p) => p.map((i) => l.files[i].split('/').pop())), [['l_c.png']], 'картинка только этой ветки названа в сценарии');
  assert.ok(!k.parts && !('far' in ch), 'сценарий в пределе — прежнего вида');
  const names = await fsp.readdir(path.dirname(svc.scriptPath('K', index.scripts, album('Long').key)));
  assert.deepStrictEqual(names.filter((x) => /-\d+\.json$/.test(x)), [path.basename(svc.scriptPath('K', index.scripts, album('Long').key, 1))]);
  const base = await svc.scene('K', album('Long').key);
  assert.deepStrictEqual([base.parts, base.build, base.steps.find((x) => x.k === 'choice').b[1]], [l.parts, index.scripts, 'big']);
  const tail = await svc.scene('K', album('Long').key, null, { part: 1, build: index.scripts });
  assert.deepStrictEqual(Object.keys(tail), ['steps']);
  const said = tail.steps.filter((x) => x.k === 'say');
  assert.strictEqual(said.length, 701, 'ветка целиком');
  assert.strictEqual(said.at(-1).text, 'Hero left', 'имя героя, которого зовёт только эта ветка');
  assert.strictEqual(base.files[tail.steps.find((x) => x.k === 'pic').i], 'img/pictures/l_c.png', 'номера картинок — из самого сценария');
  // Плеер: ветки — тем же видом шагов (say с who и text, snd с файлом), главный путь без веток — прежний
  const scene = await svc.scene('K', album('Haruki').key);
  const sch = scene.steps.find((x) => x.k === 'choice');
  assert.deepStrictEqual([sch.c, sch.b[0], sch.b[2]], ['ce1:4', null, []]);
  assert.ok(sch.b[1].some((x) => x.k === 'say' && x.text === 'drops') && sch.b[1].some((x) => x.k === 'snd' && x.f === 'audio/se/Splash.ogg'));
  assert.deepStrictEqual(stripBranches(scene.steps).map((x) => x.k), ['snd', 'pic', 'say', 'choice', 'pic', 'say', 'say']);
  const all = [];
  eachStep(scene.steps, (x) => all.push(x.k));
  assert.strictEqual(all.filter((x) => x === 'say').length, 3 + 4, 'реплики главного пути и ветки «Cup + Pea»');
  // Новая сборка убирает папку прежней вместе с файлами веток
  const old = index.scripts;
  svc.scriptBytes = 60;
  const again = await svc.runBuild('K', { done: 0, total: 0 });
  assert.ok(again.scripts !== old && !fs.existsSync(path.join(root, '_media', 'K', old)));
  // Крошечный предел: своими файлами уходят все ветки с содержанием, вместе с вложенным — ни одна не пропала
  const tiny = JSON.parse(await fsp.readFile(svc.scriptPath('K', again.scripts, album('Haruki').key), 'utf8'));
  const tc = tiny.steps.find((x) => x.k === 'choice');
  assert.deepStrictEqual([tc.b, tc.far, tiny.parts.length], [[null, 'big', []], { 1: 1 }, 1]);
  assert.deepStrictEqual((await svc.readScript('K', again.scripts, album('Haruki').key)).steps.find((x) => x.k === 'choice').b[1], b1, 'ветка из своего файла — та же, что была внутри сценария');
});

test('сценарий «языки и поиск по репликам в ветках»: serve на любом языке даёт ту же форму; номера главных реплик прежние, реплики веток — после них, картинка — от выбора', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { SceneLines } = require('../src/services/sceneLines.js');
  const { stopOrder } = require('../src/services/galleryScenes.js');
  const SL = require('../src/services/sceneLangs.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-choice-lines-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const media = path.join(root, '_media');
  const gal = new GalleryService();
  gal.setDependencies({ gamesDir: root, mediaDir: media });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const KEY = 'events/00001/Choice';
  // Общий пример с юнит-тестом плеера (frontend/tests/unit/sceneRoute.test.js): номера остановок 0–7
  const steps = [
    { k: 'pic', i: 0 }, { k: 'say', l: ['Начало'] },
    { k: 'choice', o: ['Остаться', 'Уйти'], i: 0, c: 'ce1:3', b: [null, [
      { k: 'pic', i: 1 }, { k: 'say', l: ['Ветка ушла'] },
      { k: 'choice', o: ['Да', 'Нет'], i: 0, c: 'ce1:9', b: [null, [{ k: 'say', l: ['Вложенная нет'] }]] },
      { k: 'say', l: ['Вложенная да'] }, { k: 'join', c: 'ce1:9' }]] },
    { k: 'say', l: ['Осталась'] }, { k: 'join', c: 'ce1:3' }, { k: 'say', l: ['Конец'] }];
  assert.deepStrictEqual(stopOrder(steps).map(({ x }) => (x.k === 'say' ? x.l[0] : x.o.join('/'))), ['Начало', 'Остаться/Уйти', 'Осталась', 'Конец', 'Ветка ушла', 'Да/Нет', 'Вложенная да', 'Вложенная нет']);
  await fsp.mkdir(path.join(media, 'A', 'scripts-1'), { recursive: true });
  await fsp.writeFile(gal.indexPath('A'), JSON.stringify({ v: V, builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: {}, albums: [{ key: KEY, kind: 'cg', files: ['img/pictures/a.png', 'img/pictures/b.png'], script: true, title: 'Выбор' }] }));
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY), JSON.stringify({ files: ['img/pictures/a.png', 'img/pictures/b.png'], steps, sounds: [] }));
  gal.sceneLangs = async () => ({ v: SL.VERSION, orig: '', langs: [{ code: 'en', n: 2 }], text: { en: { 'Начало': 'Start', 'Ветка ушла': 'She left', 'Да': 'Yes' } } });
  // Одна и та же форма шагов (вместе с ветками) на любом языке; переведены и реплики веток
  const shape = (list) => list.map((x) => (x.k === 'choice' ? [x.k, x.c, x.b && x.b.map((v) => (Array.isArray(v) ? shape(v) : v))] : x.k));
  const orig = await gal.scene('A', KEY, null, { want: ['orig'], client: true });
  const en = await gal.scene('A', KEY, null, { want: ['en'], client: true });
  assert.deepStrictEqual(shape(en.steps), shape(orig.steps));
  assert.deepStrictEqual(en.steps[2].b[1][1], { k: 'say', who: '', text: 'She left' });
  assert.deepStrictEqual(en.steps[2].b[1][2].o, ['Yes', 'Нет']);
  assert.deepStrictEqual(en.steps.find((x) => x.k === 'join'), { k: 'join', c: 'ce1:3' });
  const lines = new SceneLines();
  lines.setDependencies({ gallery: gal, translate: null, mediaDir: media });
  t.after(() => lines.close());
  assert.strictEqual(await lines.indexGame('A'), true);
  const db = await lines.open();
  const rows = await db.all("SELECT stop, text, pic FROM line WHERE lang = 'orig' ORDER BY stop");
  const scene = await db.get('SELECT pics FROM scene');
  const pics = JSON.parse(scene.pics);
  assert.deepStrictEqual(rows.map((r) => [r.stop, r.text, pics[r.pic]]), [
    [0, 'Начало', 'img/pictures/a.png'], [1, 'Остаться\nУйти', 'img/pictures/a.png'], [2, 'Осталась', 'img/pictures/a.png'], [3, 'Конец', 'img/pictures/a.png'],
    [4, 'Ветка ушла', 'img/pictures/b.png'], [5, 'Да\nНет', 'img/pictures/b.png'], [6, 'Вложенная да', 'img/pictures/b.png'], [7, 'Вложенная нет', 'img/pictures/b.png']]);
  const hit = (await lines.search('Ветка', { ids: ['A'], limit: 5 })).scenes[0].lines[0];
  assert.deepStrictEqual([hit.stop, hit.pic], [4, 'img/pictures/b.png']);
});

test('сценарий «длинная ветка своим файлом»: отдаётся только своей сборке и по номеру; замки, скрытые варианты, язык, поиск и «Открыть сцену» работают внутри неё; номера остальных остановок не сдвигаются', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { SceneLines } = require('../src/services/sceneLines.js');
  const { PART_STOP } = require('../src/services/galleryScenes.js');
  const SL = require('../src/services/sceneLangs.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-choice-far-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const media = path.join(root, '_media');
  const gal = new GalleryService();
  gal.setDependencies({ gamesDir: root, mediaDir: media });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const KEY = 'events/00001/Far';
  const files = ['img/pictures/a.png', 'img/pictures/b.png', 'img/pictures/c.png'];
  // Вариант 0 спрятан условием плагина: номера вариантов у плеера сдвигаются, и далёкая ветка едет за своим
  const main = { files, sounds: ['audio/se/a.ogg'], parts: [[1], [2]], steps: [
    { k: 'pic', i: 0 }, { k: 'say', l: ['Начало'] },
    { k: 'choice', o: ['if(false)Нет', 'Остаться', 'Уйти', 'Бежать'], i: 1, c: 'ce1:3', b: [[], null, 'big', [{ k: 'say', l: ['Рядом'] }]], far: { 2: 1 } },
    { k: 'say', l: ['Осталась'] }, { k: 'join', c: 'ce1:3' },
    { k: 'choice', o: ['Да', 'Нет'], i: 0, c: 'ce1:9', b: [null, 'big'], far: { 1: 2 } }, { k: 'join', c: 'ce1:9' }, { k: 'say', l: ['Конец'] }] };
  const first = [{ k: 'pic', i: 1 }, { k: 'say', l: ['Дорога'] }, { k: 'choice', o: ['Лес', 'Поле'], i: 0, c: 'ce1:5', b: [null, [{ k: 'say', l: ['Трава'] }]] }, { k: 'snd', kind: 'se', f: 0, vol: 90, pitch: 100, pan: 0 }, { k: 'say', l: ['Деревья'] }, { k: 'join', c: 'ce1:5' }];
  const dir = path.join(media, 'A', 'scripts-1');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(gal.indexPath('A'), JSON.stringify({ v: V, builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: {}, albums: [{ key: KEY, kind: 'cg', files, script: true, title: 'Далеко' }] }));
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY), JSON.stringify(main));
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY, 1), JSON.stringify({ steps: first }));
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY, 2), JSON.stringify({ steps: [{ k: 'pic', i: 2 }, { k: 'say', l: ['Дорога'] }] }));
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY, 3), JSON.stringify({ steps: [{ k: 'say', l: ['Чужой файл'] }] }));
  gal.sceneLangs = async () => ({ v: SL.VERSION, orig: '', langs: [{ code: 'en', n: 2 }], text: { en: { 'Начало': 'Start', 'Дорога': 'Road', 'Лес': 'Wood' } } });
  const ask = (part, build = 'scripts-1', more = {}) => gal.scene('A', KEY, null, { want: ['en'], client: true, part, build, ...more });
  // Сам ответ сцены: веток в нём нет, но видно, что они есть
  const base = await ask(0, undefined);
  assert.deepStrictEqual([base.parts, base.build], [[[1], [2]], 'scripts-1']);
  const ch = base.steps.find((x) => x.k === 'choice');
  assert.deepStrictEqual([ch.o, ch.i, ch.b.map((x) => (Array.isArray(x) ? x.length : x)), ch.far], [['Остаться', 'Уйти', 'Бежать'], 0, [null, 'big', 1], { 1: 1 }]);
  // Ветка: язык тот же, звук — файлом, замки — на её выборах
  const part = await ask(1, 'scripts-1', { asked: [{ key: 'ce1:5', options: [{ text: 'Лес', picked: 0 }, { text: 'Поле', picked: 1 }] }] });
  assert.deepStrictEqual(part, { steps: [{ k: 'pic', i: 1 }, { k: 'say', who: '', text: 'Road' }, { k: 'choice', o: ['Wood', 'Поле'], i: 0, c: 'ce1:5', b: [null, [{ k: 'say', who: '', text: 'Трава' }]], lk: [0] },
    { k: 'snd', kind: 'se', f: 'audio/se/a.ogg', vol: 90, pitch: 100, pan: 0 }, { k: 'say', who: '', text: 'Деревья' }, { k: 'join', c: 'ce1:5' }] });
  // Чужая сборка, лишний файл рядом (в сценарии его нет) и не число — ветки нет
  for (const [p, build] of [[1, 'scripts-2'], [1, null], [1, '../scripts-1'], [3, 'scripts-1'], [-1, 'scripts-1'], [1.5, 'scripts-1'], ['1', 'scripts-1'], ['../x', 'scripts-1']]) assert.strictEqual(await ask(p, build), null, `${p} ${build}`);
  // «Открыть сцену» у строки, которая есть только в длинной ветке: номер — по её файлу; строка в закрытом варианте — сам выбор
  assert.strictEqual((await gal.scene('A', KEY, null, { line: 'Трава' })).at, PART_STOP + 3);
  assert.strictEqual((await gal.scene('A', KEY, null, { line: 'Трава', asked: [{ key: 'ce1:3', options: [{ text: '', picked: 0 }, { text: '', picked: 1 }, { text: '', picked: 0 }, { text: '', picked: 1 }] }] })).at, 1);
  assert.strictEqual((await gal.scene('A', KEY, null, { line: 'Конец' })).at, 4, 'номера самой сцены — прежние');
  // Поиск по репликам: ветки в нём есть, картинка — своя
  const lines = new SceneLines();
  lines.setDependencies({ gallery: gal, translate: null, mediaDir: media });
  t.after(() => lines.close());
  assert.strictEqual(await lines.indexGame('A'), true);
  const db = await lines.open();
  const pics = JSON.parse((await db.get('SELECT pics FROM scene')).pics);
  assert.deepStrictEqual((await db.all("SELECT stop, text, pic FROM line WHERE lang = 'orig' ORDER BY stop")).map((r) => [r.stop, r.text, pics[r.pic]]), [
    [0, 'Начало', files[0]], [1, 'Остаться\nУйти\nБежать', files[0]], [2, 'Осталась', files[0]], [3, 'Да\nНет', files[0]], [4, 'Конец', files[0]], [5, 'Рядом', files[0]],
    [PART_STOP, 'Дорога', files[1]], [PART_STOP + 1, 'Лес\nПоле', files[1]], [PART_STOP + 2, 'Деревья', files[1]], [PART_STOP + 3, 'Трава', files[1]], [2 * PART_STOP, 'Дорога', files[2]]]);
  // Файл ветки пропал с диска — сцена открывается, ветки нет
  await fsp.rm(gal.scriptPath('A', 'scripts-1', KEY, 1));
  assert.strictEqual(await ask(1), null);
  assert.strictEqual((await gal.readScript('A', 'scripts-1', KEY)).steps[2].b[2], 'big');
  assert.strictEqual((await ask(0)).steps.length, base.steps.length);
});

test('сценарий «старый сценарий с выбором»: файл без веток — ответ scene() байт в байт прежний, с языками и без', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const SL = require('../src/services/sceneLangs.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-choice-old-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const media = path.join(root, '_media');
  const gal = new GalleryService();
  gal.setDependencies({ gamesDir: root, mediaDir: media });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const KEY = 'events/00001/Old';
  await fsp.mkdir(path.join(media, 'A', 'scripts-1'), { recursive: true });
  await fsp.writeFile(gal.indexPath('A'), JSON.stringify({ v: V, builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: {}, albums: [{ key: KEY, kind: 'cg', files: ['img/pictures/a.png'], script: true }] }));
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY), JSON.stringify({ files: ['img/pictures/a.png'], sounds: ['audio/se/a.ogg'], steps: [
    { k: 'pic', i: 0 }, { k: 'say', l: ['Hi'] }, { k: 'snd', kind: 'se', f: 0, vol: 90, pitch: 100, pan: 0 }, { k: 'choice', o: ['Yes', 'No'], i: 0 },
    { k: 'anim', f: [0, 0], d: [5, 5], loop: true, s: [[0, 0, 90, 100, 0]] }, { k: 'say', l: ['Bye'] }] }));
  const want = '{"files":["img/pictures/a.png"],"steps":[{"k":"pic","i":0},{"k":"say","who":"","text":"Hi"},{"k":"snd","kind":"se","f":"audio/se/a.ogg","vol":90,"pitch":100,"pan":0},'
    + '{"k":"choice","o":["Yes","No"],"i":0},{"k":"anim","f":[0,0],"d":[5,5],"loop":true,"s":[{"t":0,"f":"audio/se/a.ogg","vol":90,"pitch":100,"pan":0}]},{"k":"say","who":"","text":"Bye"}],"screen":{"w":816,"h":624}}';
  assert.strictEqual(JSON.stringify(await gal.scene('A', KEY)), want);
  gal.sceneLangs = async () => null;
  const served = await gal.scene('A', KEY, null, { want: ['orig'], client: true });
  assert.strictEqual(JSON.stringify(served), want.replace(/,"screen":\{[^}]*\}\}$/, '}').replace('{"files":["img/pictures/a.png"],', '{"files":["img/pictures/a.png"],"screen":{"w":816,"h":624},'));
});

test('сценарий «условие плагина в подписи варианта»: «en(…)», «if(…)» и пары скобок срезаются на отдаче, вариант «if(false)» спрятан, номера i, b и lk — по оставшимся', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const SL = require('../src/services/sceneLangs.js');
  assert.deepStrictEqual(SL.choiceLabel('en(v[120]>=1)Errand 1'), { text: 'Errand 1', hidden: false });
  assert.deepStrictEqual(SL.choiceLabel('if(!s[40])Pretend to sleep'), { text: 'Pretend to sleep', hidden: false });
  assert.deepStrictEqual(SL.choiceLabel('en(a(b)>1)if(s[1])Two'), { text: 'Two', hidden: false }, 'вложенные скобки и два условия подряд');
  assert.deepStrictEqual(SL.choiceLabel('Plain (x)'), { text: 'Plain (x)', hidden: false });
  assert.deepStrictEqual(SL.choiceLabel('if(broken'), { text: 'if(broken', hidden: false }, 'без пары — как есть');
  assert.strictEqual(SL.choiceLabel('if(false)Never').hidden, true);
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-choice-cond-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const media = path.join(root, '_media');
  const gal = new GalleryService();
  gal.setDependencies({ gamesDir: root, mediaDir: media });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const KEY = 'events/00001/Quests';
  await fsp.mkdir(path.join(media, 'A', 'scripts-1'), { recursive: true });
  await fsp.writeFile(gal.indexPath('A'), JSON.stringify({ v: V, builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: {}, albums: [{ key: KEY, kind: 'cg', files: ['img/pictures/a.png'], script: true }] }));
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY), JSON.stringify({ files: ['img/pictures/a.png'], sounds: [], steps: [
    { k: 'pic', i: 0 }, { k: 'say', l: ['Which quest?'] },
    { k: 'choice', o: ['en(v[120]>=1)Errand 1', 'if(false)Never shown', 'if(!s[40])Pretend to sleep'], i: 0, c: 'm1e1p0:2', b: [null, [{ k: 'say', l: ['never'] }], [{ k: 'say', l: ['lost'] }]], lk: [1, 2] },
    { k: 'say', l: ['quest'] }, { k: 'join', c: 'm1e1p0:2' }, { k: 'say', l: ['end'] }] }));
  const want = { k: 'choice', o: ['Errand 1', 'Pretend to sleep'], i: 0, c: 'm1e1p0:2', b: [null, [{ k: 'say', who: '', text: 'lost' }]], lk: [1] };
  assert.deepStrictEqual((await gal.scene('A', KEY)).steps[2], want);
  gal.sceneLangs = async () => null;
  assert.deepStrictEqual((await gal.scene('A', KEY, null, { want: ['orig'], client: true })).steps[2], want);
});

test('сценарий «музыка карты»: autoplayBgm/Bgs карты — в начало сцены, если событие до первой реплики свою не ставит; общему событию — только от одной карты', async (t) => {
  const { runList } = require('../src/services/galleryScenes.js');
  const { GalleryService } = require('../src/services/gallery.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const say = (text) => [c(101, ['', 0, 0, 2]), c(401, [text])];
  const files = { bgm: { town2: 'audio/bgm/Town2.ogg', battle: 'audio/bgm/Battle.ogg' }, bgs: { rain: 'audio/bgs/Rain.ogg' } };
  const names = ['h/a', 'h/b'];
  const ctx = { names, has: (n) => names.includes(n), audio: (kind, name) => { const rel = files[kind]?.[name.toLowerCase()]; return rel ? { rel, voice: false } : null; } };
  const lead = { bgm: { name: 'Town2', volume: 70, pitch: 100, pan: 0 }, bgs: { name: 'Rain', volume: 50, pitch: 100, pan: 0 } };
  const snd = (sc) => sc.filter((x) => x.k === 'snd' || x.k === 'stop').map((x) => `${x.k}:${x.kind}:${x.f || ''}`);
  // Карта с музыкой и фоном: оба — первыми шагами, до картинки
  const plain = [show(1, 'h/a'), ...say('one'), show(1, 'h/b'), ...say('two'), c(0)];
  const a = runList(plain, [], ctx, { where: 'm1e1p0', lead }).scenario;
  assert.deepStrictEqual(a.slice(0, 2), [{ k: 'snd', kind: 'bgm', f: 'audio/bgm/Town2.ogg', vol: 70, pitch: 100, pan: 0 }, { k: 'snd', kind: 'bgs', f: 'audio/bgs/Rain.ogg', vol: 50, pitch: 100, pan: 0 }]);
  // Событие само ставит музыку до первой реплики — музыки карты нет, фон карты остаётся; остановка фона — фона карты тоже нет
  const own = [c(241, [{ name: 'Battle', volume: 90, pitch: 100, pan: 0 }]), c(246, [2]), show(1, 'h/a'), ...say('one'), c(0)];
  assert.deepStrictEqual(snd(runList(own, [], ctx, { where: 'm1e1p0', lead }).scenario), ['snd:bgm:audio/bgm/Battle.ogg', 'stop:bgs:']);
  // Своя музыка только после первой реплики — сначала играет музыка карты
  const late = [show(1, 'h/a'), ...say('one'), c(241, [{ name: 'Battle', volume: 90, pitch: 100, pan: 0 }]), ...say('two'), c(0)];
  assert.deepStrictEqual(snd(runList(late, [], ctx, { where: 'm1e1p0', lead: { bgm: lead.bgm } }).scenario), ['snd:bgm:audio/bgm/Town2.ogg', 'snd:bgm:audio/bgm/Battle.ogg']);
  // Автовключения нет — ничего; файла нет в игре — ничего
  assert.deepStrictEqual(snd(runList(plain, [], ctx, { where: 'm1e1p0' }).scenario), []);
  assert.deepStrictEqual(snd(runList(plain, [], ctx, { where: 'm1e1p0', lead: { bgm: { name: 'Nope' } } }).scenario), []);

  // Сборка: lead — у события карты с autoplayBgm и у общего события, которое зовёт только она; общее событие двух карт — без него
  const ev = (list) => ({ id: 1, name: 'Scene', x: 0, y: 0, pages: [{ conditions: {}, trigger: 0, list }] });
  const root = await makeGame(t, {
    'data/MapInfos.json': [null, { id: 1, name: 'Town' }, { id: 2, name: 'Inn' }, { id: 3, name: 'Shop' }],
    'data/Map001.json': { width: 5, height: 5, data: [], autoplayBgm: true, bgm: lead.bgm, autoplayBgs: false, bgs: lead.bgs, events: [null, ev([show(1, 'h/a'), ...say('town'), c(117, [1]), c(117, [2]), c(0)])] },
    'data/Map002.json': { width: 5, height: 5, data: [], autoplayBgm: false, bgm: { name: 'Battle' }, events: [null, ev([c(117, [2]), c(0)])] },
    'data/Map003.json': { width: 5, height: 5, data: [], autoplayBgm: true, bgm: { name: 'Battle' }, events: [null] },
    'data/CommonEvents.json': [null, { id: 1, name: 'Only town', trigger: 0, list: [show(1, 'h/b'), ...say('ce one'), c(0)] }, { id: 2, name: 'Two maps', trigger: 0, list: [show(1, 'h/b'), ...say('ce two'), c(0)] }],
  });
  const gal = new GalleryService();
  const { sources } = await gal.readSources(root);
  const by = (id) => sources.find((x) => x.id === id);
  assert.deepStrictEqual(by('m1e1p0').lead, { bgm: lead.bgm });
  assert.deepStrictEqual(by('ce1').lead, { bgm: lead.bgm });
  assert.strictEqual(by('ce2').lead, undefined);
});

test('сценарий «плавная смена поз» (advanced_pictures): transition гасит старую основу и проявляет новую, привязанные лицо и волосы видны только с родителем', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, op = 255) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0]);
  const say = (text) => [c(101, ['', 0, 0, 2]), c(401, [text])];
  const adv = (cmd, args) => c(357, ['auramz/advanced_pictures', cmd, '', args]);
  // Как Seven Keys «passing Hand ToHand»: две основы прозрачными, у каждой своё лицо; первая проявляется, дальше переходы туда и обратно
  const list = [show(1, 'h/Base_0', 0), show(2, 'h/Base_1', 0), show(3, 'h/Face_0'), show(4, 'h/Face_1'),
    adv('attachChildren', { parentId: '1', childrenIds: '["3"]' }), adv('attachChildren', { parentId: '2', childrenIds: '["4"]' }),
    c(232, [1, 0, 0, 0, 0, 0, 100, 100, 255, 0, 60, true, 0]), ...say('one'),
    adv('transition', { oldPictureId: '1', newPictureId: '2', duration: '90', waitForCompletion: 'true' }), ...say('two'),
    adv('transition', { oldPictureId: '2', newPictureId: '1', duration: '90', waitForCompletion: 'true' }), show(3, 'h/Face_0b'), ...say('three'), c(0)];
  const names = ['h/Base_0', 'h/Base_1', 'h/Face_0', 'h/Face_1', 'h/Face_0b'];
  const r = runList(list, [], { names, has: (n) => names.includes(n) });
  const seen = (pics) => pics.filter((p) => Number(p.op ?? 255) > 0).map((p) => p.name).join('+');
  const shots = [...new Set(r.frames.map((f) => seen(f.pics)).filter(Boolean))];
  assert.deepStrictEqual(shots, ['h/Base_0+h/Face_0', 'h/Base_1+h/Face_1', 'h/Base_0+h/Face_0b']);
  // Сценарий плеера: экран меняется на каждом переходе, двух основ и чужого лица на одном экране нет
  const screens = r.scenario.filter((x) => x.k === 'pics').map((x) => seen(x.pics));
  assert.deepStrictEqual(screens.filter(Boolean), ['h/Base_0+h/Face_0', 'h/Base_1+h/Face_1', 'h/Base_0+h/Face_0', 'h/Base_0+h/Face_0b']);
  assert.ok(r.scenario.some((x) => x.k === 'wait' && x.n === 90), 'переход с «ждать» — пауза');
});

test('сценарий «голоса и музыка плагинов»: «\\m[папка]\\z[номер]», фоновый голос KCH, BasicMapVoice, playSe(папка, файл), музыка по ID из таблицы, «Запомнить/Вернуть BGM»; неузнанное — счётом', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const say = (text) => [c(101, ['', 0, 0, 2]), c(401, [text])];
  const rels = ['audio/se/voice/K2_S/0001.ogg_', 'audio/bgv/harbor/A01.ogg', 'audio/voice/001/0061.ogg', 'audio/se/SoEff/Door.ogg', 'audio/bgm/K02file.ogg', 'audio/bgm/Town.ogg', 'audio/bgs/Rain.ogg'];
  const byName = new Map(rels.map((rel) => { const m = /^[^/]+\/([^/]+)\/(.+)\.[^./]+$/.exec(rel); return [`${m[1]}/${m[2].toLowerCase()}`, { rel, voice: /\/voice\//i.test(rel) }]; }));
  const names = ['cg/a'];
  const soundMiss = new Map();
  const ctx = { names, has: (n) => names.includes(n), audio: (kind, name) => byName.get(`${kind}/${String(name).toLowerCase()}`) || null,
    soundIds: { bgm: new Map([['K02', { file: 'K02file', vol: 70 }]]), bgs: new Map([['Rain01', { file: 'Rain' }]]) },
    mapVoice: { kind: 'voice', base: '', names: Array.from({ length: 62 }, (_, k) => ({ name: String(k + 1).padStart(4, '0'), volume: 80 })) }, soundMiss };
  const list = [show(1, 'cg/a'),
    c(355, ['\\m[K2_S]\\z[0001]']), ...say('one'),
    ...say('\\m[K2_S]\\z[0009]missing file'),
    c(357, ['KCH_BackgroundVoice_AudioVoice', 'PlayBGV', '', { name: 'harbor/A01', volume: '100', pitch: '100', pan: '0', loop: 'true' }]), ...say('two'),
    c(357, ['BasicMapVoice_MZ', 'PlayByIndex', '', { Index: '60', FolderNumber: '1' }]), ...say('three'),
    c(355, ["playSe('SoEff','Door',80,100)"]), ...say('four'),
    c(356, ['PlayBGMId K02']), c(356, ['PlayBGSId Rain01 60']), ...say('five'),
    c(243), c(241, [{ name: 'Town', volume: 90, pitch: 100, pan: 0 }]), ...say('six'), c(244), ...say('seven'),
    c(356, ['PlayFancyVoice 12']), c(357, ['Other_VoicePlugin', 'PlayVoice', '', { file: 'x' }]), c(0)];
  const sc = runList(list, [], ctx, { where: 'm1e1p0' }).scenario;
  const snd = sc.filter((x) => x.k === 'snd').map((x) => `${x.kind}:${x.f}:${x.vol}`);
  assert.deepStrictEqual(snd, [
    'voice:audio/se/voice/K2_S/0001.ogg_:90',
    'vloop:audio/bgv/harbor/A01.ogg:100',
    'voice:audio/voice/001/0061.ogg:80',
    'se:audio/se/SoEff/Door.ogg:80',
    'bgm:audio/bgm/K02file.ogg:70',
    'bgs:audio/bgs/Rain.ogg:60',
    'bgm:audio/bgm/Town.ogg:90',
    'bgm:audio/bgm/K02file.ogg:70']);
  // Голос — перед своей репликой, после прежней
  const one = sc.findIndex((x) => x.k === 'say' && x.l[0] === 'one');
  const v1 = sc.findIndex((x) => x.k === 'snd' && x.f === 'audio/se/voice/K2_S/0001.ogg_');
  assert.ok(v1 >= 0 && v1 < one && !sc.slice(v1, one).some((x) => x.k === 'say'));
  assert.deepStrictEqual([...soundMiss].sort(), [['Other_VoicePlugin PlayVoice', 1], ['PlayFancyVoice', 1]]);
  // Без таблиц и списка голосов — как раньше: ни музыки по ID, ни голосов BasicMapVoice
  const bare = runList(list, [], { ...ctx, soundIds: undefined, mapVoice: undefined, soundMiss: undefined }, { where: 'm1e1p0' }).scenario;
  assert.ok(!bare.some((x) => x.k === 'snd' && /K02file|0061/.test(x.f)));
});

// Что слышно на каждой реплике: шаги сборки — той же свёрткой, что в плеере (frontend/src/sceneFold.js). Репликами в сцене — сами ожидания:
// «a+b» — какие фоны играют, «♪» перед ними — какая музыка
async function heardOnLines(t, scenario) {
  const file = path.join(API, '../frontend/src/sceneFold.js');
  if (!fs.existsSync(file)) { t.skip('нет frontend (тесты в контейнере)'); return null; }
  const { fold } = await import(require('url').pathToFileURL(file));
  const name = (x) => /([^/]+)\.ogg$/.exec(x.f)[1];
  return scenario.flatMap((x, i) => {
    if (x.k !== 'say') return [];
    const on = Object.values(fold(scenario, i, 0).want).filter(Boolean);
    return [[x.l[0], [...on.filter((y) => y.kind === 'bgm').map((y) => `♪${name(y)}`), on.filter((y) => y.kind === 'bgs').map((y) => name(y) + (y.vol === 90 ? '' : y.vol)).sort().join('+')].join(' ').trim() || '-']];
  });
}
const soundCtx = (bgs, more = {}) => {
  const files = ['bgs/rain', 'bgs/wind', 'bgs/fire', 'bgs/sea', 'bgm/town', 'bgm/night', 'se/door'];
  return { names: ['h/a'], has: (n) => n === 'h/a', audio: (kind, name) => (files.includes(`${kind}/${String(name).toLowerCase()}`) ? { rel: `audio/${kind}/${String(name).toLowerCase()}.ogg`, voice: false } : null), ...(bgs ? { bgs } : {}), ...more };
};
const cmd = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const SCENE_PIC = cmd(231, [1, 'h/a', 0, 0, 0, 0, 100, 100, 255, 0]);
const lineOf = (text) => [cmd(101, ['', 0, 0, 2]), cmd(401, [text])];
const bgsOf = (name, volume = 90) => cmd(245, [{ name, volume, pitch: 100, pan: 0 }]);
const bgmOf = (name) => cmd(241, [{ name, volume: 90, pitch: 100, pan: 0 }]);

test('сценарий «фон в несколько слоёв», ParallelBgs: у линии свой фон; 245 и 246 — про текущую линию, «стоп всех» и скрипт гасят все; у прежних версий и 246 — все', async (t) => {
  const { runList } = require('../src/services/galleryScenes.js');
  const mz = (word, args = {}) => cmd(357, ['ParallelBgs', word, '', args]);
  const mv = (text) => cmd(356, [text]);
  const go = (list, bgs, more) => runList([SCENE_PIC, ...list, cmd(0)], [], soundCtx(bgs, more), { where: 'm1e1p0' }).scenario;
  const same = async (scenario) => { const got = await heardOnLines(t, scenario); if (got) for (const [want, is] of got) assert.strictEqual(is, want); };
  const list = [bgsOf('Rain'), ...lineOf('rain'), mz('CHANGE_LINE', { line: '2' }), bgsOf('Wind'), ...lineOf('rain+wind'),
    bgsOf('Fire'), ...lineOf('fire+rain'), cmd(122, [5, 5, 0, 0, 3]), mz('CHANGE_LINE', { line: '\\v[5]' }), bgsOf('Sea', 40), ...lineOf('fire+rain+sea40'),
    bgsOf('Sea', 70), ...lineOf('fire+rain+sea70'), cmd(246, [2]), ...lineOf('fire+rain'),
    mz('CHANGE_LINE', { line: '1' }), bgsOf(''), ...lineOf('fire'), mz('ALL_STOP'), ...lineOf('-'),
    // Линия после «стоп всех» прежняя; скрипт гасит все линии сразу
    bgsOf('Rain'), mz('CHANGE_LINE', { line: '2' }), bgsOf('Wind'), ...lineOf('rain+wind'), cmd(355, ['AudioManager.fadeOutBgs(3);']), ...lineOf('-')];
  const sc = go(list, { lines: 'line' });
  await same(sc);
  assert.deepStrictEqual(sc.filter((x) => x.k === 'stop'), [{ k: 'stop', kind: 'bgs', ch: 3, fade: 2 }, { k: 'stop', kind: 'bgs', fade: 0 }, { k: 'stop', kind: 'bgs', all: true, fade: 0 }, { k: 'stop', kind: 'bgs', all: true, fade: 3 }]);
  assert.deepStrictEqual(sc.filter((x) => x.k === 'snd').map((x) => x.ch), [undefined, 2, 2, 3, 3, undefined, 2], 'первая линия — без канала, как обычный фон');
  // MV: те же команды словами, по-английски и по-японски; «Затухание BGS» там гасит все линии
  await same(go([bgsOf('Rain'), mv('PB_BGS_CHANGE_LINE 2'), bgsOf('Wind'), ...lineOf('rain+wind'), mv('PB_BGS_ライン変更 3'), bgsOf('Fire'), ...lineOf('fire+rain+wind'),
    mv('PB_BGS_全停止'), ...lineOf('-'), bgsOf('Sea'), mv('PB_BGS_CHANGE_LINE 1'), bgsOf('Rain'), ...lineOf('rain+sea'), cmd(246, [1]), ...lineOf('-'), bgsOf('Rain'), mv('PB_BGS_ALL_STOP'), ...lineOf('-')], { lines: 'all' }));
  // Плагина нет — фон один, как в самом движке, и команды остаются в счёте непонятых
  const soundMiss = new Map();
  const bare = go(list, null, { soundMiss });
  assert.ok(bare.every((x) => x.ch === undefined && !x.all));
  assert.deepStrictEqual([...soundMiss.keys()], ['ParallelBgs CHANGE_LINE', 'ParallelBgs ALL_STOP']);
  const known = new Map();
  go([mv('PB_BGS_FADEOUT_TIME 0.5'), mv('PB_BGS_CHANGE_LINE 2'), mv('PB_BGS_FADEOUT_FOR_SE 1'), ...lineOf('-')], { lines: 'all' }, { soundMiss: known });
  assert.deepStrictEqual([...known.keys()], ['PB_BGS_FADEOUT_FOR_SE']);
});

test('сценарий «фон в несколько слоёв», Art_MultiBgs и GOG: добавленные слои играют рядом с обычным фоном, каждый гаснет сам', async (t) => {
  const { runList } = require('../src/services/galleryScenes.js');
  const go = (list, bgs, more, env = {}) => runList([SCENE_PIC, ...list, cmd(0)], [], soundCtx(bgs, more), { where: 'm1e1p0', ...env }).scenario;
  const same = async (scenario) => { const got = await heardOnLines(t, scenario); if (got) for (const [want, is] of got) assert.strictEqual(is, want); };
  const art = (word, args = {}) => cmd(357, ['Art_MultiBgs', word, '', args]);
  // Обычная команда с другим звуком гасит и добавленные, с тем же — нет; «Затухание BGS» — только обычный
  await same(go([bgsOf('Rain'), art('play', { name: 'Wind', volume: '90' }), art('play', { name: 'Fire', volume: '50' }), ...lineOf('fire50+rain+wind'),
    art('play', { name: 'Fire', volume: '80' }), bgsOf('Rain', 60), ...lineOf('fire80+rain60+wind'), cmd(246, [1]), ...lineOf('fire80+wind'),
    art('stop'), ...lineOf('-'), bgsOf('Rain'), art('play', { name: 'Wind' }), bgsOf('Sea'), ...lineOf('sea'), art('play', { name: 'Wind' }), bgsOf(''), ...lineOf('-'),
    art('play', { name: 'Wind' }), ...lineOf('wind'), bgsOf('Sea'), ...lineOf('sea')], { art: true }));
  const gog = (word, args = {}) => cmd(357, ['GOG_MultiBgsLayer', word, '', args]);
  const after = (word, args = {}) => cmd(357, ['GOG_SeFollowAudio', word, '', args]);
  const both = { slot: 'layer1', seSlot: 'layer1' };
  const sc = go([bgsOf('Rain'), gog('playExtraBgs', { slotId: '', bgsFile: 'audio/bgs/Wind.ogg', volume: '', fadeIn: '2' }), gog('playExtraBgs', { slotId: '2', bgsFile: 'Fire', volume: '70' }), ...lineOf('fire70+rain+wind'),
    gog('setExtraBgsParams', { slotId: '2', volume: '30', pitch: '' }), gog('setExtraBgsParams', { slotId: '9', volume: '30' }), ...lineOf('fire30+rain+wind'),
    gog('playExtraBgs', { slotId: 'layer1', bgsFile: 'Sea' }), ...lineOf('fire30+rain+sea'), gog('fadeOutExtraBgs', { slotId: 'layer1', duration: '3' }), ...lineOf('fire30+rain'),
    bgsOf('Wind'), ...lineOf('fire30+wind'), gog('playExtraBgs', { slotId: '3', bgsFile: 'Sea' }), gog('fadeOutAllExtraBgs', { duration: '2' }), ...lineOf('wind'),
    after('playSeThenExtraBgs', { seFile: 'Door', slotId: '2', bgsFile: 'Fire', bgsVolume: '80' }), after('playSeThenBgs', { seFile: 'Door', bgsFile: 'Rain' }), ...lineOf('fire80+rain'),
    gog('stopExtraBgs', { slotId: '2' }), ...lineOf('rain')], both);
  await same(sc);
  assert.strictEqual(sc.filter((x) => x.k === 'snd' && x.kind === 'se').length, 2, 'сам звук тоже слышен');
  assert.deepStrictEqual(sc.filter((x) => x.k === 'stop'), [{ k: 'stop', kind: 'bgs', ch: '+layer1', fade: 3 }, { k: 'stop', kind: 'bgs', ch: '+', all: true, fade: 2 }, { k: 'stop', kind: 'bgs', ch: '+2', fade: 0 }]);
  // Фон карты стоит в начале и тогда, когда сцена до первой реплики включила только добавленный слой
  await same(go([gog('playExtraBgs', { bgsFile: 'Wind' }), ...lineOf('rain+wind')], both, {}, { lead: { bgs: { name: 'Rain', volume: 90 } } }));
  // Команды слоёв реплик не вытесняют: их много, а последняя реплика на месте
  const many = go([...lineOf('first'), ...Array.from({ length: 2000 }, (_, k) => gog(k % 2 ? 'stopExtraBgs' : 'playExtraBgs', { bgsFile: 'Wind' })), ...lineOf('last')], both);
  assert.strictEqual(many.filter((x) => x.k === 'say').at(-1).l[0], 'last');
});

test('сценарий «громкость из настроек NRP_AudioManager»: поправка на файл — у музыки и фона, и у музыки карты; «сменить настройки текущей музыки»', async (t) => {
  const { runList } = require('../src/services/galleryScenes.js');
  const { soundTables } = require('../src/services/gallery.js');
  const set = (cmdArgs) => cmd(357, ['NRP_AudioManager', 'ChangeCurrentBgmSetting', '', cmdArgs]);
  const soundGain = new Map([['audio/bgm/town.ogg', { vol: 50 }], ['audio/bgs/rain.ogg', { vol: 150, pitch: 80, pan: -20 }], ['audio/bgs/sea.ogg', { vol: 0 }]]);
  const list = [SCENE_PIC, ...lineOf('one'), set({ Volume: '20', Pitch: '', Pan: '' }), ...lineOf('two'), bgmOf('Night'), bgsOf('Rain', 40), bgsOf('Wind', 40), set({ Volume: '', Pitch: '80' }), ...lineOf('three'), bgsOf('Sea'), ...lineOf('four'), cmd(0)];
  const sc = runList(list, [], soundCtx(null, { soundGain }), { where: 'm1e1p0', lead: { bgm: { name: 'Town', volume: 90 } } }).scenario;
  assert.deepStrictEqual(sc.filter((x) => x.k === 'snd').map((x) => `${x.f.slice(6)} ${x.vol} ${x.pitch} ${x.pan}`),
    ['bgm/town.ogg 45 100 0', 'bgm/town.ogg 10 100 0', 'bgm/night.ogg 90 100 0', 'bgs/rain.ogg 60 80 -20', 'bgs/wind.ogg 40 100 0', 'bgm/night.ogg 90 80 0', 'bgs/sea.ogg 0 100 0']);
  const row = (Name, Volume, Pitch = '', Pan = '') => JSON.stringify({ Name, Volume, Pitch, Pan });
  const root = await makeGame(t, { 'js/plugins.js': `var $plugins = ${JSON.stringify([{ name: 'NRP_AudioManager', status: true, description: '', parameters: { BgmSettings: JSON.stringify([row('Town', '50'), row('Town', '70'), row('Night', '')]), BgsSettings: JSON.stringify([row('Rain', '', '80', '-20'), row('Sea', '0')]), SeSettings: 'broken' } }])};` });
  // Поле пусто — без поправки, «0» — поправка; имя дважды — у плагина в силе первая запись
  const gains = new Map((await soundTables(root)).gains.map(([kind, name, by]) => [`${kind}/${name}`, by]));
  assert.deepStrictEqual(Object.fromEntries(gains), { 'bgm/Town': { vol: 50 }, 'bgm/Night': {}, 'bgs/Rain': { pitch: 80, pan: -20 }, 'bgs/Sea': { vol: 0 } });
});

test('сценарий «запомнить и вернуть музыку» дважды: второй раз запоминается та, что вернули, а не музыка между ними', async () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const fight = [cmd(243), bgmOf('Night'), ...lineOf('fight'), cmd(244), ...lineOf('calm')];
  const sc = runList([SCENE_PIC, bgmOf('Town'), ...lineOf('one'), ...fight, ...fight, cmd(357, ['NRP_AudioManager', 'ChangeCurrentBgmSetting', '', { Volume: '30' }]), ...lineOf('quiet'), cmd(0)], [], soundCtx(null, {}), { where: 'm1e1p0' }).scenario;
  assert.deepStrictEqual(sc.filter((x) => x.k === 'snd').map((x) => `${x.f.slice(10)} ${x.vol}`), ['town.ogg 90', 'night.ogg 90', 'town.ogg 90', 'night.ogg 90', 'town.ogg 90', 'town.ogg 30']);
});

test('сценарий «звук новой карты»: перенос внутри сцены включает её музыку и фон, пустое имя — тишина; после последнего кадра и без реплик — ничего', async (t) => {
  const { runList } = require('../src/services/galleryScenes.js');
  const leads = new Map([[2, { bgm: { name: 'Night', volume: 90 }, bgs: { name: 'Sea', volume: 90 } }], [3, { bgm: { name: '' }, bgs: { name: '' } }]]);
  const pars = { ce: [], maps: new Map(), battle: null, leads };
  const go = (list, bgs = null) => runList([SCENE_PIC, ...list, cmd(0)], [], soundCtx(bgs), { where: 'm1e1p0', map: 1, pars, self: 'm1e1p0' }).scenario;
  const to = (map, by = 0) => cmd(201, [by, map, 3, 3, 0, 0]);
  const list = [bgmOf('Town'), bgsOf('Rain'), ...lineOf('♪town rain'), to(2), ...lineOf('♪night sea'), to(9), ...lineOf('♪night sea'),
    // «Запомнить BGM» помнит музыку карты; карта по переменной; карта с пустым звуком
    cmd(243), bgmOf('Town'), ...lineOf('♪town sea'), cmd(244), ...lineOf('♪night sea'), to(3), ...lineOf('-'), cmd(122, [7, 7, 0, 0, 2]), to(7, 1), ...lineOf('♪night sea')];
  const got = await heardOnLines(t, go(list));
  if (got) for (const [want, is] of got) assert.strictEqual(is, want);
  // Фон карты — первая линия, какая бы ни стояла; остальные линии играют дальше
  const lines = await heardOnLines(t, go([bgsOf('Rain'), cmd(357, ['ParallelBgs', 'CHANGE_LINE', '', { line: '2' }]), bgsOf('Wind'), ...lineOf('rain+wind'), to(2), ...lineOf('♪night sea+wind'), bgsOf('Fire'), ...lineOf('♪night fire+sea')], { lines: 'line' }));
  if (lines) for (const [want, is] of lines) assert.strictEqual(is, want);
  const tail = go([...lineOf('one'), to(2)]);
  assert.ok(!tail.some((x) => x.k === 'snd'), 'перенос в конце — уже не сцена');
  assert.ok(!go([to(2), cmd(231, [2, 'h/a', 0, 0, 0, 0, 100, 100, 255, 0]), cmd(230, [60])]).some((x) => x.k === 'snd'), 'одни картинки — как были');
});

test('фон в несколько слоёв: какие плагины включены (plugins.js и код), и канал фона доходит до плеера обоими путями отдачи', async (t) => {
  const { GalleryService, soundTables } = require('../src/services/gallery.js');
  const game = async (list, code = {}) => makeGame(t, { 'js/plugins.js': `var $plugins = ${JSON.stringify(list)};`, ...Object.fromEntries(Object.entries(code).map(([n, v]) => [`js/plugins/${n}.js`, v])) });
  const p = (name, status = true, parameters = {}) => ({ name, status, description: '', parameters });
  assert.deepStrictEqual((await soundTables(await game([p('ParallelBgs')], { ParallelBgs: 'AudioManager._bgsFadeOutByLine = true;' }))).bgs, { lines: 'line' });
  assert.deepStrictEqual((await soundTables(await game([p('sub/ParallelBgs')], { 'sub/ParallelBgs': '// 1.0.2' }))).bgs, { lines: 'all' });
  assert.deepStrictEqual((await soundTables(await game([p('Art_MultiBgs'), p('GOG_MultiBgsLayer', true, { defaultSlot: 'a' }), p('GOG_SeFollowAudio')]))).bgs, { art: true, slot: 'a', seSlot: 'layer1' });
  assert.strictEqual((await soundTables(await game([p('ParallelBgs', false), p('../ParallelBgs'), p('Art_MultiBgs', false)], { ParallelBgs: '' }))).bgs, undefined, 'выключенный плагин и чужой путь — нет');

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-layers-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const gal = new GalleryService();
  gal.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const KEY = 'events/00001/Old';
  await fsp.mkdir(path.join(root, '_media', 'A', 'scripts-1'), { recursive: true });
  await fsp.writeFile(gal.indexPath('A'), JSON.stringify({ v: V, builtAt: 1, scripts: 'scripts-1', counts: {}, albums: [{ key: KEY, kind: 'cg', files: ['img/pictures/a.png'], script: true }] }));
  const steps = [{ k: 'pic', i: 0 }, { k: 'snd', kind: 'bgs', f: 0, vol: 90, pitch: 100, pan: 0, ch: 2 }, { k: 'snd', kind: 'vloop', f: 0, vol: 90, pitch: 100, pan: 0, ch: 1 }, { k: 'stop', kind: 'bgs', all: true, fade: 1 }, { k: 'say', l: ['Hi'] }];
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY), JSON.stringify({ files: ['img/pictures/a.png'], sounds: ['audio/bgs/a.ogg'], steps }));
  const want = steps.slice(1, 4).map((x) => (x.k === 'snd' ? { ...x, f: 'audio/bgs/a.ogg' } : x));
  assert.deepStrictEqual((await gal.scene('A', KEY)).steps.slice(1, 4), want);
  assert.deepStrictEqual((await gal.scene('A', KEY, null, { want: [] })).steps.slice(1, 4), want);
});

test('галерея: сценарий сцены — эффекты экрана, паузы «ждать завершения», голоса SimpleVoice и звук из скриптов', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const files = { se: { door: 'audio/se/Door.ogg' }, bgm: { theme: 'audio/bgm/Theme.ogg' }, voice: { hum: 'audio/voice/hum.ogg', breath: 'audio/voice/breath.ogg', 'ナオ　おはよう': 'audio/voice/nao.ogg' } };
  const names = ['cg/body'];
  const ctx = { names, has: (n) => names.includes(n), audio: (kind, name) => { const rel = files[kind]?.[name.toLowerCase()]; return rel ? { rel, voice: false } : null; } };
  const r = runList([
    // Вспышка сразу после показа картинки — уже по ней
    c(231, [1, 'cg/body', 0, 0, 0, 0, 100, 100, 255, 0]), c(224, [[255, 0, 0, 255], 5, false]),
    c(231, [1, 'cg/body', 0, 0, 0, 0, 100, 100, 0, 0]),
    // Проявление за 30 кадров с ожиданием: плеер показывает конечный вид и ждёт
    c(232, [1, 0, 0, 0, 0, 0, 100, 100, 255, 0, 30, true]),
    c(224, [[255, 255, 255, 170], 20, true]), c(225, [5, 9, 40, false]), c(223, [[-68, -68, -68, 0], 60, false]),
    c(356, ['SV_PLAY_VOICE hum 80']), c(356, ['SV_ボイスのループ演奏 breath 90 100 0 2']),
    c(357, ['SimpleVoice', 'PLAY_VOICE', 'ボイスの演奏', { name: 'hum', volume: '50', pitch: '100', pan: '0', channel: '1', loop: 'false' }]),
    c(356, ['SV_STOP_VOICE']),
    c(355, ['AudioManager.playSe({name: "Door", volume: 60, pitch: 100});']),
    c(355, ['AudioManager.playBgm({"name":bgmName,"volume":90});']), c(655, ['AudioManager.fadeOutBgm(2);']),
    c(355, ["if ($gameSwitches.value(3)) AudioManager.playBgm({name: 'Theme', volume: 70});"]), c(655, ['AudioManager.stopBgm();']),
    c(355, ['AudioManager.playVoice({"name":"breath","volume":40})']),
    // Имя файла с «　» внутри: SimpleVoice в MV делит команду только по ASCII-пробелу
    c(356, ['SV_ボイスの演奏 ナオ　おはよう 90 100 0 1']),
    c(101, ['', 0, 0, 2]), c(401, ['hi']), c(0)], [], ctx);
  const short = (x) => (x.k === 'pics' ? `pics:${x.pics.map((p) => `${p.name}@${p.op}`).join('+')}` : x.k === 'snd' ? `snd:${x.kind}:${x.f}:${x.vol}${x.ch ? `:ch${x.ch}` : ''}`
    : x.k === 'fx' ? `fx:${x.t}:${x.n}` : x.k === 'stop' ? `stop:${x.kind}:${x.fade}` : x.k === 'say' ? `say:${x.l.join('/')}` : `${x.k}:${x.n}`);
  assert.deepStrictEqual(r.scenario.map(short), [
    'pics:cg/body@255', 'fx:flash:5', 'wait:30', 'fx:flash:20', 'wait:20', 'fx:shake:40', 'fx:tint:60',
    'snd:voice:audio/voice/hum.ogg:80', 'snd:vloop:audio/voice/breath.ogg:90:ch2', 'snd:voice:audio/voice/hum.ogg:50', 'stop:voice:0',
    'snd:se:audio/se/Door.ogg:60', 'stop:bgm:2', 'snd:bgm:audio/bgm/Theme.ogg:70', 'stop:bgm:0', 'snd:voice:audio/voice/breath.ogg:40', 'snd:voice:audio/voice/nao.ogg:90', 'say:hi']);
  assert.ok(!r.frames.some((f) => f.wait >= 20), 'паузы эффектов — только в сценарии: кадры альбома от них не меняются');
});

test('галерея: сценарий сцены — реплики ExternMessage (\\M[id] из CSV): разбор файла, разворот строк и обход события', () => {
  const { parseExternCsv, decodeCsv, expandLine, expandList } = require('../src/services/galleryExtern.js');
  const { runList, analyze } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });

  // Разбор CSV: кавычки с переносом строки и запятой, CRLF, «""» → «"», «\"» кавычку не закрывает, ключ без значения
  assert.deepStrictEqual(parseExternCsv('a,"x,\ny",c\r\nb,"q""r",d\r\ne,"p\\"q",f\nk'),
    [['a', 'x,\ny', 'c'], ['b', 'q"r', 'd'], ['e', 'p\\"q', 'f'], ['k']]);
  // Кодировка: BOM главнее параметра (у Juniper Hollow BOM UTF-8, а в плагине стоит shift_jis)
  assert.strictEqual(decodeCsv(Buffer.from([0xef, 0xbb, 0xbf, 0x61]), 'shift_jis'), 'a');
  assert.strictEqual(decodeCsv(Buffer.from([0x82, 0xa0]), 'Shift_JIS'), 'あ');
  assert.strictEqual(decodeCsv(Buffer.from([0xff, 0xfe, 0x41, 0x00]), 'utf-8'), 'A');
  assert.strictEqual(decodeCsv(Buffer.from('é'), 'нет такой кодировки'), 'é', 'неизвестная метка — UTF-8');

  const table = new Map();
  const em = (over = {}) => ({ get: (k) => table.get(k), lineMax: 4, nameTag: true, mv: true, ...over });
  const dump = (r) => r.dest.map((x) => `${x.code}:${JSON.stringify(x.parameters)}`);
  const line = (text, e = em()) => expandLine(c(401, [text], 2), e, { left: 20000 });

  // MV: имя — тег «\n<имя>» в начале окна, новая страница каждые четыре строки (и тег повторяется), «:page» — по требованию
  table.set('a', ':name[Anna,Actor1]\nhello\nworld\n:page\nagain');
  assert.deepStrictEqual(dump(line('\\M[a]')), ['101:["Actor1",0,0,2]', '401:["\\\\n<Anna>hello"]', '401:["world"]', '101:["Actor1",0,0,2]', '401:["\\\\n<Anna>again"]']);
  assert.ok(line('\\M[a]').dest.every((x) => x.ext && x.indent === 2), 'созданные команды помечены, отступ как у строки');
  table.set('five', ':name[Anna,Actor1]\n1\n2\n3\n4\n5');
  assert.deepStrictEqual(dump(line('\\M[five]')).filter((x) => x.startsWith('101')).length, 2, 'пятая строка — на новой странице');
  assert.deepStrictEqual(dump(line('\\M[five]')).slice(-2), ['101:["Actor1",0,0,2]', '401:["\\\\n<Anna>5"]']);
  // Рассказчик: «:name[\,…]» — имя без букв, тега нет (на MZ — пустое имя)
  table.set('narr', ':name[\\,Actor1]Text');
  assert.deepStrictEqual(dump(line('\\M[narr]')), ['101:["Actor1",0,0,2]', '401:["Text"]']);
  assert.deepStrictEqual(dump(line('\\M[a]', em({ mv: false }))), ['101:["Actor1",0,0,2,"Anna"]', '401:["hello"]', '401:["world"]', '101:["Actor1",0,0,2,"Anna"]', '401:["again"]']);
  assert.deepStrictEqual(dump(line('\\M[narr]', em({ mv: false }))), ['101:["Actor1",0,0,2,""]', '401:["Text"]']);

  // \V, \C — по таблице, \M — цепочкой; ключ из переменной, неизвестный простой ключ — пусто; опечатка — текстом, как у плагина
  table.set('K', '12'); table.set('CK', '2');
  table.set('v', 'x\\V[K]y\\C[CK]z');
  assert.deepStrictEqual(dump(line('\\M[v]')), ['401:["x\\\\V[12]y\\\\C[2]z"]']);
  table.set('chain', '\\M[v]');
  assert.deepStrictEqual(dump(line('\\M[chain]')), ['401:["x\\\\V[12]y\\\\C[2]z"]']);
  assert.deepStrictEqual(line('\\M[\\V[3]]').dest, []);
  assert.strictEqual(line('\\M[\\V[3]]').dynamic, true);
  assert.deepStrictEqual(line('\\M[nope]').dest, []);
  table.set('b', 'B');
  assert.deepStrictEqual(line('\\M[a\\M[b]').dest.map((x) => x.parameters[0]), ['aB'], 'опечатка: остаток строки разобран');
  table.set('loop', '\\M[loop]');
  assert.deepStrictEqual(line('\\M[loop]').dest, [], 'ссылка на себя кончается');
  // :script … :end (только внутри значения), :script[immediate] в сцене не нужен
  table.set('s', 'hi\n:script\n$gameVariables.setValue(1,2)\n:end\nthere\n:script[immediate]\nx=1\n:end');
  assert.deepStrictEqual(dump(line('\\M[s]')), ['401:["hi"]', '355:["$gameVariables.setValue(1,2)\\n"]', '401:["there"]']);
  // :event, :fadeout, :fadein — команды, не текст
  table.set('ev', ':event[7]\n:fadeout\nbye');
  assert.deepStrictEqual(dump(line('\\M[ev]')).map((x) => x.split(':')[0]), ['117', '101', '221', '101', '401'], 'пустые окна перед командами игра тоже строит');

  // Список: без «\M[» — тот же массив; пустой разворот оставляет строку; строка не после 101/401 не трогается; голова — ext:'head'
  const plain = [c(101), c(401, ['hi']), c(0)];
  assert.strictEqual(expandList(plain, em()), plain);
  const mixed = [c(401, ['\\M[a]']), c(101), c(401, ['\\M[nope]']), c(401, ['\\M[a]']), c(0)];
  const done = expandList(mixed, em());
  assert.strictEqual(done[0], mixed[0], '401 без 101 перед ней — как есть');
  assert.strictEqual(done[2], mixed[2], 'пустой разворот — строка остаётся');
  assert.deepStrictEqual(done.slice(3).map((x) => x.ext), ['head', true, true, true, true, undefined]);

  // Обход. ctx: картинки и голос с «　» в имени
  const names = ['scene_cg1', 'scene_cg2', 'scene_cg3', 'cg2', 'base', 'late', 'p70', 'x'];
  const voiceRel = 'audio/voice/miku.ogg';
  const ctx = { names, has: (n) => names.includes(n), audio: (kind, name) => (kind === 'voice' && name === 'ナオ　おはよう' ? { rel: voiceRel, voice: true } : kind === 'se' && name === 'gong2' ? { rel: 'audio/se/gong2.ogg', voice: false } : null) };
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const frames = (r) => JSON.stringify(r.frames);
  const same = (raw, all = []) => {
    // Набор общих событий, какими они стали к этой проверке: свежий массив, так как список «говорящих» событий помнится по нему
    const ces = [...all];
    const e = expandList(raw, em());
    const a = runList(raw, ces, ctx);
    const b = runList(e, ces, ctx);
    assert.strictEqual(frames(b), frames(a), 'кадры альбомов те же, что у исходного списка');
    assert.deepStrictEqual([...b.mentions], [...a.mentions]);
    return b;
  };
  // Имя картинки с неизвестной переменной: варианты, а реплика из CSV кадра не снимает
  table.set('talk', ':name[Nana,Actor1]\nhi');
  const alts = same([show(1, 'scene_cg\\V[5]'), c(101, ['', 0, 0, 2]), c(401, [' \\M[talk]']), c(230, [60]), show(1, 'cg2'), c(101, ['', 0, 0, 2]), c(401, ['x']), c(0)]);
  assert.ok(alts.frames.length >= 4, 'варианты имени дали кадры');
  assert.ok(alts.scenario.some((x) => x.k === 'say' && x.l.join('\n') === '\\n<Nana> \nhi'), 'реплика CSV в сценарии, имя — в теге');

  // Голос из общего события, имя файла с «　»: SV_ делится по ASCII-пробелу
  const ces = [];
  ces[233] = { id: 233, list: [c(356, ['SV_ボイスの演奏 ナオ　おはよう 90 100 0 1'])] };
  table.set('voiced', ':name[Nana,Actor1]\n:event[233]\nAhh');
  const voiced = same([show(1, 'base'), c(101, ['', 0, 0, 2]), c(401, ['\\M[voiced]']), c(0)], ces);
  assert.deepStrictEqual(voiced.scenario.filter((x) => x.k === 'snd').map((x) => `${x.kind}:${x.f}`), [`voice:${voiceRel}`]);
  assert.strictEqual(runList([c(356, ['SV_ボイスの演奏 ナオ　おはよう 90 100 0 1']), c(0)], [], ctx).scenario.length, 1, 'то же в самой сцене');

  // Песочница: звуки, вспышки и паузы события — в сценарий; картинка события — нет; переменные событие не меняет
  ces[413] = { id: 413, list: [c(250, [{ name: 'gong2', volume: 90, pitch: 100, pan: 0 }]), c(224, [[255, 255, 255, 170], 8, false]), c(230, [20]), show(60, 'p70'), c(230, [10]),
    c(122, [4, 4, 0, 0, 9]), c(250, [{ name: 'gong2', volume: 90, pitch: 100, pan: 0 }])] };
  table.set('out', ':event[413]\nOut!');
  const sb = same([show(1, 'base'), c(122, [4, 4, 0, 0, 1]), c(101, ['', 0, 0, 2]), c(401, ['\\M[out]']), c(230, [30]), c(0)], ces);
  assert.deepStrictEqual(sb.scenario.map((x) => (x.k === 'pics' ? 'pics' : x.k === 'snd' ? 'snd' : x.k === 'say' ? 'say' : x.k === 'fx' ? 'fx' : `${x.k}${x.n}`)),
    ['pics', 'snd', 'fx', 'wait20', 'wait10', 'snd', 'say', 'wait30']);
  const probe = runList(expandList([show(1, 'base'), c(122, [4, 4, 0, 0, 1]), c(101, ['', 0, 0, 2]), c(401, ['\\M[out]']), c(111, [1, 4, 0, 1, 0]), show(2, 'x'), c(412), c(0)], em()), [...ces], ctx);
  assert.ok(probe.frames.some((f) => f.pics.some((p) => p.name === 'x')), 'переменная 4 осталась 1: условие «= 1» сработало');

  // Общее событие, где только картинки (портрет), не открываем; цепочка до звука — с циклом — открываем
  ces[10] = { id: 10, list: [c(117, [11])] };
  ces[11] = { id: 11, list: [c(117, [12]), c(117, [10])] };
  ces[12] = { id: 12, list: [c(117, [13])] };
  ces[13] = { id: 13, list: [c(117, [14])] };
  ces[14] = { id: 14, list: [c(356, ['SV_PLAY_VOICE ナオ　おはよう'])] };
  ces[20] = { id: 20, list: [show(70, 'p70'), c(230, [90])] };
  table.set('chain2', ':event[13]\n:event[20]\nhi');
  const ch = same([show(1, 'base'), c(101, ['', 0, 0, 2]), c(401, ['\\M[chain2]']), c(0)], ces);
  assert.strictEqual(ch.scenario.filter((x) => x.k === 'snd').length, 1, 'голос в конце цепочки событий найден');
  assert.ok(!ch.scenario.some((x) => x.k === 'wait' && x.n === 90), 'событие без звука и слов пропущено вместе с паузами');

  // Свой счёт шагов сценария: длинный разговор из CSV не вытесняет картинку сцены после него
  table.set('long', `:name[A,Actor1]\n${Array.from({ length: 800 }, (_, i) => `ln${i}`).join('\n')}`);
  const own = [];
  for (let i = 0; i < 1400; i++) own.push(c(101, ['', 0, 0, 2]), c(401, [`l${i}`]));
  const bud = runList(expandList([...own, c(101, ['', 0, 0, 2]), c(401, ['\\M[long]']), show(1, 'scene_cg1'), c(230, [60]), c(0)], em()), [], ctx);
  assert.strictEqual(bud.scenario.filter((x) => x.k === 'say').length, 1400 + 200, 'свои реплики и 200 страниц разговора: вместе больше лимита сценария (1500), но счёт у них раздельный');
  assert.strictEqual(bud.scenario.filter((x) => x.k === 'pics').pop().pics[0].name, 'scene_cg1', 'последняя картинка сцены не потеряна');
  // Счёт обхода: голова считается как строка, которую заменила; остальное — отдельно
  const filler = Array.from({ length: 5000 }, () => c(121, [1, 1, 0]));
  table.set('big', `:name[A,Actor1]\n${Array.from({ length: 3000 }, (_, i) => `ln${i}`).join('\n')}`);
  const tail = same([...filler, c(101, ['', 0, 0, 2]), c(401, ['\\M[big]']), show(1, 'late'), c(0)]);
  assert.ok(tail.frames.some((f) => f.pics.some((p) => p.name === 'late')), 'три тысячи реплик из CSV не съедают лимит обхода');
  const cut = same([...Array.from({ length: 7999 }, () => c(121, [1, 1, 0])), c(101, ['', 0, 0, 2]), c(401, ['\\M[big]']), show(1, 'late'), c(0)]);
  assert.ok(!cut.frames.some((f) => f.pics.some((p) => p.name === 'late')), 'лимит на своём месте, как у исходной строки');
  // Развилка: ветка с ext-117 не «про картинки» — идём по той же ветке, что и без разворота
  table.set('ev2', ':event[413]\nOut');
  same([c(111, [0, 9, 0]), c(101, ['', 0, 0, 2], 1), c(401, ['\\M[ev2]'], 1), c(411), show(1, 'x', 1), c(412), c(0)], ces);

  // Группы и клипы анализа те же; название сцены — по исходной строке
  const kinds = { base: 'cg', x: 'layer' };
  const raw = [show(1, 'base'), c(101, ['', 0, 0, 2]), c(401, ['\\M[talk]']), show(2, 'x'), c(101, ['', 0, 0, 2]), c(401, ['\\M[voiced]']), c(0)];
  const ex = expandList(raw, em());
  const pic = (n) => kinds[n] || null;
  const strip = (r) => JSON.stringify({ groups: r.groups.map(({ script, ...g }) => g), clips: r.clips, shown: [...r.shown].sort(), stills: [...r.stills].sort(), uses: [...r.uses].sort(), loops: r.loops });
  const a1 = analyze([{ id: 'ce1', name: '', where: '', list: raw }], ces, pic, () => false, names, [], () => false, ctx.audio);
  const a2 = analyze([{ id: 'ce1', name: '', where: '', list: ex, raw }], ces, pic, () => false, names, [], () => false, ctx.audio);
  assert.strictEqual(strip(a2), strip(a1));
  assert.ok(a1.groups.length === 1 && !a1.groups[0].script.some((x) => x.k === 'snd'), 'без разворота в сценарии только «\\M[…]» и ни одного голоса');
  assert.ok(a2.groups[0].script.some((x) => x.k === 'snd' && x.kind === 'voice') && !a2.groups[0].script.some((x) => x.k === 'say' && x.l.join('').includes('\\M[')), 'с разворотом — голос и настоящий текст');
});

test('галерея: реплики ExternMessage — плагин, файл и охрана в readSources; сцена из CSV в сборке', async (t) => {
  const { spawnSync } = require('child_process');
  const { loadExternMessage } = require('../src/services/galleryExtern.js');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-extern-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const plugins = (list) => `// Generated\nvar $plugins =\n${JSON.stringify(list)};\n`;
  const csv = '"talk",":name[Anna,Actor1]\n:event[2]\nHello there\nsecond"\nend,Bye\n';
  // Игра на случай: plugins — записи js/plugins.js, files — data/<имя> → содержимое
  const make = async (label, list, files = {}) => {
    const game = path.join(root, label);
    await fsp.mkdir(path.join(game, 'js'), { recursive: true });
    await fsp.mkdir(path.join(game, 'data'), { recursive: true });
    await fsp.writeFile(path.join(game, 'js', 'plugins.js'), plugins(list));
    for (const [n, body] of Object.entries(files)) await fsp.writeFile(path.join(game, 'data', n), body);
    return game;
  };
  const on = [{ name: 'ExternMessage', status: true, parameters: {} }];
  // Плагин выключен, файла нет, путь уходит из data/, ключей меньше двух — разворота нет
  assert.strictEqual(await loadExternMessage(await make('off', [{ ...on[0], status: false }], { 'ExternMessage.csv': csv })), null);
  assert.strictEqual(await loadExternMessage(await make('nofile', on)), null);
  // Путь наружу: файл за пределами data/ существует и годится — без охраны он бы прочитался
  const escGame = await make('escape', [{ ...on[0], parameters: { 'Csv File Path': '../x.csv' } }], { 'ExternMessage.csv': csv });
  await fsp.writeFile(path.join(escGame, 'x.csv'), csv);
  assert.strictEqual(await loadExternMessage(escGame), null);
  assert.strictEqual(await loadExternMessage(await make('one', on, { 'ExternMessage.csv': 'a,b\n' })), null);
  assert.strictEqual(await loadExternMessage(await make('empty', on, { 'ExternMessage.csv': '' })), null);
  // Повтор ключа: последняя строка, как у плагина
  assert.strictEqual((await loadExternMessage(await make('dup', on, { 'ExternMessage.csv': 'k,first\nk,last\nz,c\n' }))).get('k'), 'last');
  // Работает; значение берётся как у плагина: два столбца значений и номер 2 — первый, три и номер 2 — второй
  let em = await loadExternMessage(await make('ok', on, { 'ExternMessage.csv': Buffer.concat([bom, Buffer.from(csv)]) }));
  assert.strictEqual(em.get('end'), 'Bye');
  assert.strictEqual(em.mv, true);
  assert.strictEqual(em.lineMax, 4);
  const two = [{ ...on[0], parameters: { 'Default Reference Column Index': '2', 'Line Max': '3' } }];
  em = await loadExternMessage(await make('cols2', two, { 'ExternMessage.csv': 'k,a,b\nz,c,d\n' }));
  assert.deepStrictEqual([em.get('k'), em.get('z'), em.lineMax], ['a', 'c', 3]);
  em = await loadExternMessage(await make('cols3', two, { 'ExternMessage.csv': 'k,a,b,e\nz,c,d,f\n' }));
  assert.deepStrictEqual([em.get('k'), em.get('z')], ['b', 'd']);
  // Копия плагина под другим именем читает умолчания, не свои параметры
  // Другой плагин с тем же началом имени — не ExternMessage; пустой ключ (пустая строка в файле) записью не считается
  assert.strictEqual(await loadExternMessage(await make('other', [{ name: 'ExternMessageEx', status: true, parameters: {} }], { 'ExternMessage.csv': 'k,a\nz,c\n' })), null);
  em = await loadExternMessage(await make('blank', on, { 'ExternMessage.csv': 'k,a\n,lost\nz,c\n' }));
  assert.deepStrictEqual([em.get(''), em.get('k'), em.get('z')], [undefined, 'a', 'c']);
  em = await loadExternMessage(await make('copy', [{ name: 'ExternMessage_Copy', status: true, parameters: { 'Csv File Path': 'other.csv' } }], { 'ExternMessage.csv': 'k,a\nz,c\n', 'other.csv': 'q,1\nw,2\n' }));
  assert.strictEqual(em.get('k'), 'a');

  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  // Сборка: события те же, что с выключенным плагином; плеер получает реплики из CSV, имя и голос
  const build = async (label, list, table, unknown = 0) => {
    const game = await make(label, list, table ? { 'ExternMessage.csv': Buffer.concat([bom, Buffer.from(table)]) } : {});
    await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
    await fsp.mkdir(path.join(game, 'audio', 'voice'), { recursive: true });
    await fsp.writeFile(path.join(game, 'audio', 'voice', 'ナオ　おはよう.ogg'), 'OggS....');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=816x624', '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', 'base.png')]);
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue@0.0:s=816x624,format=rgba', '-frames:v', '1', path.join(game, 'img', 'pictures', 'layer.png')]);
    const events = [c(231, [1, 'base', 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2]), c(401, ['\\M[talk]']),
      c(231, [2, 'layer', 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2]), c(401, ['\\M[end]']),
      ...Array.from({ length: unknown }, (_, i) => c(401, [`\\M[nokey${i}]`])), c(0)];
    await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Сцена', list: events }, { id: 2, name: 'Голос', list: [c(356, ['SV_ボイスの演奏 ナオ　おはよう 90 100 0 1']), c(0)] }]));
    await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.vision = { available: false, version: 'test' };
    svc.visionPass = async () => {};
    const index = await svc.runBuild(label, { done: 0, total: 0 });
    const album = index.albums.find((a) => a.key.startsWith('events/'));
    const scene = album && album.script ? await svc.scene(label, album.key) : null;
    return { index, album, scene };
  };
  const text = (s) => s.steps.map((x) => (x.k === 'say' ? `say:${x.who}|${x.text}` : x.k === 'snd' ? `${x.k}:${x.kind}` : x.k === 'pic' ? 'pic' : x.k)).join(' ');
  const withIt = await build('with', on, csv);
  const without = await build('without', [{ ...on[0], status: false }], csv);
  assert.ok(withIt.album && without.album);
  assert.deepStrictEqual(withIt.index.albums.map((a) => [a.key, a.kind, a.files]), without.index.albums.map((a) => [a.key, a.kind, a.files]), 'альбомы те же, что без разворота');
  assert.strictEqual(text(withIt.scene), 'pic snd:voice say:Anna|Hello there second pic say:|Bye');
  assert.ok(!/Hello|snd:voice/.test(text(without.scene)), 'плагин выключен — реплик из CSV нет');
  // Больше половины «\M» верхнего уровня с неизвестным ключом (не тот файл или столбец): события остаются как в данных,
  // хотя известные ключи (talk, end) есть и без охраны дали бы реплики
  const wrong = await build('wrong', on, csv, 3);
  assert.ok(wrong.scene, 'сцена есть');
  assert.ok(!/Anna|Hello|snd:voice/.test(text(wrong.scene)), 'охрана: разворот выключен');
  // Те же ключи, неизвестных не больше половины — разворот работает
  const fine = await build('fine', on, csv, 1);
  assert.ok(/say:Anna\|Hello there second/.test(text(fine.scene)), 'ниже порога охраны разворот работает');
});

test('галерея: сценарий сцены — выбор по имени и броску: игра играет одну ветку, остальные из сценария уходят; имена героев от сцены', () => {
  const { runList, speech } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const se = (name, indent = 0) => c(250, [{ name, volume: 90, pitch: 100, pan: 0 }], indent);
  const bgm = (name, indent = 0) => c(241, [{ name, volume: 90, pitch: 100, pan: 0 }], indent);
  const say = (text, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [text], indent)];
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  // «Если» с телом на отступе глубже; внутри команды тела уже на нужном отступе
  const iff = (cond, body, indent = 0) => [c(111, cond, indent), ...body, c(0, [], indent + 1), c(412, [], indent)];
  const named = (v) => [4, 155, 1, v];
  const roll = (v, lo, hi) => c(122, [v, v, 0, 2, lo, hi]);
  const nm = (rel) => rel.replace(/^audio\/\w+\//, '').replace(/\.ogg$/, '');
  const names = ['a', 'b'];
  const ctx = { names, has: (n) => names.includes(n), audio: (kind, name) => ({ rel: `audio/${kind}/${name}.ogg`, voice: false }) };
  const run = (list, ces = []) => runList(list, ces, ctx);
  const snds = (r, kind) => r.scenario.filter((x) => x.k === 'snd' && (!kind || x.kind === kind)).map((x) => nm(x.f));
  const says = (r) => r.scenario.filter((x) => x.k === 'say').map((x) => x.l.join('/'));
  const ce = (list) => [null, { id: 1, list }];
  const dogs = ['Dog', 'Cat', 'Cow'];
  const members = (body) => dogs.flatMap((v) => iff(named(v), body(v), 0));

  // 1–3: имя известно — играет ветка с этим именем; не знаем — ни одной, если звуки разные, и один, если во всех один
  const chain = (v) => [c(117, [1]), ...say('end')];
  const pre = [show(1, 'a'), c(320, [155, 'Cat'])];
  const withName = run([...pre, ...chain()], ce(members((v) => [se(v, 1)])));
  assert.deepStrictEqual(snds(withName), ['Cat'], 'играет ветка «Cat»');
  const noName = run([show(1, 'a'), ...chain()], ce(members((v) => [se(v, 1)])));
  assert.deepStrictEqual(snds(noName), [], 'имени не знаем, звуки разные — ни одного');
  assert.deepStrictEqual(withName.frames, noName.frames, 'кадры альбома от имени не зависят');
  assert.deepStrictEqual(snds(run([show(1, 'a'), ...chain()], ce(members(() => [se('Door', 1)])))), ['Door'], 'во всех ветках один звук — он и играет');

  // 4–5: бросок — одно значение на бросок; следующий вызов — следующее; два выбора по одному броску сходятся; после
  // записи в переменную значение уже не знаем
  const byRoll = (v, tag, indent = 0) => [0, 1, 2].flatMap((k) => iff([1, v, 0, k, 0], [se(`${tag}${k}`, indent + 1)], indent));
  const thrice = [c(117, [1]), ...say('1'), c(117, [1]), ...say('2'), c(117, [1]), ...say('3')];
  assert.deepStrictEqual(snds(run(thrice, ce([roll(7, 0, 2), ...byRoll(7, 'r')]))), ['r0', 'r1', 'r2']);
  assert.deepStrictEqual(snds(run(thrice, ce([roll(7, 0, 2), c(122, [7, 7, 1, 0, 1]), ...byRoll(7, 'r')]))), [], 'переменную сдвинули — значение неизвестно');
  const two = [roll(7, 1, 3), ...[1, 2, 3].flatMap((k) => iff([1, 7, 0, k, 0], [se(`x${k}`, 1)])), ...[1, 2, 3].flatMap((k) => iff([1, 7, 0, k, 0], [se(`y${k}`, 1)]))];
  assert.deepStrictEqual(snds(run(thrice, ce(two))), ['x1', 'y1', 'x2', 'y2', 'x3', 'y3'], 'один бросок читают два выбора');

  // 5а: повтор цикла (тихий проход) счётчик броска не двигает: после цикла значение — как от первого броска
  const looped = [c(122, [8, 8, 0, 0, 0]), c(112), roll(7, 0, 1), c(122, [8, 8, 1, 0, 1]), c(0, [], 1), c(413), ...byRoll(7, 'z')];
  assert.deepStrictEqual(snds(run(looped)), ['z0'], 'повтор цикла бросок не съедает');

  // 5б: бросок в ветке-варианте («иначе» при неизвестном условии) счётчик не двигает: одна и та же команда на главном пути
  // получает второе значение при втором показе, а не третье
  const R = { ...roll(7, 0, 2), indent: 1 };
  const fork = () => [c(111, [12, 'Math.random() < 0.5']), { ...show(1, 'a'), indent: 1 }, R, c(0, [], 1), c(411), { ...show(1, 'b'), indent: 1 }, R, c(0, [], 1), c(412)];
  assert.deepStrictEqual(snds(run([...fork(), ...fork(), ...byRoll(7, 'w')])), ['w1'], 'бросок в ветке-варианте бросок главного пути не съедает');

  // 6–7: музыка не режется (в плеере играет одна); общее событие, которое не открыли, — выбор «слепой» и остаётся как был
  assert.deepStrictEqual(snds(run([show(1, 'a'), ...chain()], ce(members((v) => [bgm(v, 1)]))), 'bgm'), dogs);
  const deep = [null, { id: 1, list: members((v) => [se(v, 1), c(117, [2], 1)]) }, { id: 2, list: [c(117, [3])] }, { id: 3, list: [c(117, [4])] }, { id: 4, list: [c(0)] }];
  assert.deepStrictEqual(snds(run([show(1, 'a'), ...chain()], deep)), dogs, 'в ветках неоткрытое общее событие — ничего не режем');

  // 8: ветки с репликами — остаётся ветка с этим именем; обрыв (113) в подходящей ветке — сценарий как был; одиночное «Если»
  // с другим именем теряет и реплику; бросок с репликами в ветках не режем
  const talking = members((v) => [se(v, 1), ...say(`${v} line`, 1)]);
  const talk = run([...pre, ...chain()], ce(talking));
  assert.deepStrictEqual([snds(talk), says(talk).filter((x) => x !== 'end')], [['Cat'], ['Cat line']]);
  const broken = run([...pre, ...chain()], ce(members((v) => [se(v, 1), ...say(`${v} line`, 1), ...(v === 'Cat' ? [c(113, [], 1)] : [])])));
  assert.deepStrictEqual([snds(broken), says(broken)], [['Dog', 'Cat'], ['Dog line', 'Cat line', 'end']], 'обход оборвался до конца выбора — ничего не режем');
  assert.deepStrictEqual(says(run([...pre, ...iff(named('Dog'), say('dog line', 1)), ...say('end')])), ['end']);
  const byRollTalk = run([roll(7, 0, 2), ...[0, 1, 2].flatMap((k) => iff([1, 7, 0, k, 0], say(`l${k}`, 1)))]);
  assert.deepStrictEqual(says(byRollTalk), ['l0', 'l1', 'l2'], 'бросок с репликами — как прежде');

  // 9–10: не выбор — не трогаем (одно значение трижды, пороги, два значения, ряд разорван); ветка с «иначе» тоже
  const sameVal = [1, 2, 3].flatMap((k) => iff(named('Dog'), [se(`s${k}`, 1)]));
  assert.deepStrictEqual(snds(run(sameVal)), ['s1', 's2', 's3']);
  const gte = [1, 2, 3].flatMap((k) => iff([1, 7, 0, k, 1], [se(`g${k}`, 1)]));
  assert.deepStrictEqual(snds(run(gte)), ['g1', 'g2', 'g3']);
  const pair = ['Dog', 'Cat'].flatMap((v) => iff(named(v), [se(v, 1)]));
  assert.deepStrictEqual(snds(run(pair)), ['Dog', 'Cat']);
  const split = [...iff(named('Dog'), [se('Dog', 1)]), ...iff(named('Cat'), [se('Cat', 1)]), c(121, [1, 1, 0]), ...iff(named('Cow'), [se('Cow', 1)])];
  assert.deepStrictEqual(snds(run(split)), ['Dog', 'Cat', 'Cow']);
  const withElse = dogs.flatMap((v) => [c(111, named(v)), se(`${v}1`, 1), c(0, [], 1), c(411), se(`${v}2`, 1), c(0, [], 1), c(412)]);
  assert.deepStrictEqual(snds(run([...pre, ...withElse])), ['Dog1', 'Cat1', 'Cow1']);

  // 11: выбор в выборе — по броску на каждом уровне
  const inner = (o) => [0, 1, 2].flatMap((k) => iff([1, 17, 0, k, 0], [se(`m${o}${k}`, 2)], 1));
  const nested = [roll(16, 0, 2), roll(17, 0, 2), ...[0, 1, 2].flatMap((o) => iff([1, 16, 0, o, 0], inner(o)))];
  assert.deepStrictEqual(snds(run([c(117, [1]), ...say('1'), c(117, [1]), ...say('2'), c(117, [1]), ...say('3')], ce(nested))), ['m00', 'm11', 'm22']);

  // 12: сцена с картинкой, но без реплик: «Смотреть сцену» нужен звук — первый из вырезанных возвращается
  assert.deepStrictEqual(snds(run([show(1, 'a'), c(117, [1])], ce(members((v) => [se(v, 1)])))), ['Dog']);

  // 13: имя скриптом; номер героя из переменной, 303 («ввод имени») и любое другое прикосновение к имени — имя забыто
  const setName = (code) => [show(1, 'a'), c(355, [code]), ...chain()];
  assert.deepStrictEqual(snds(run(setName('$gameActors.actor(155).setName("Cow");'), ce(members((v) => [se(v, 1)])))), ['Cow']);
  assert.deepStrictEqual(snds(run([c(320, [155, 'Dog']), ...setName('$gameActors.actor($gameVariables.value(3)).setName("Cow")')], ce(members((v) => [se(v, 1)])))), []);
  assert.deepStrictEqual(snds(run([c(320, [155, 'Dog']), ...setName('$gameActors.actor(155)._name = "x"')], ce(members((v) => [se(v, 1)])))), []);
  assert.deepStrictEqual(snds(run([c(320, [155, 'Dog']), c(303, [155, 8]), show(1, 'a'), ...chain()], ce(members((v) => [se(v, 1)])))), []);
  assert.deepStrictEqual(run(setName('$gameActors.actor(155).setName("b")'), ce(members((v) => [se(v, 1)]))).mentions, ['b'], 'строка идёт дальше обычным путём: картинка названа');

  // 14: имя, которое сцена задала сама, — в реплике и варианте выбора; speech() с ним даёт говорящего
  const spoken = run([c(320, [50, 'Прихожанин']), ...say('\\n<\\N[50]>Хм…'), c(102, [['\\N[50] да', 'нет'], 1, 0, 2, 0]), c(402, [0, 'да']), c(0, [], 1), c(402, [1, 'нет']), c(0, [], 1), c(404)]);
  const first = spoken.scenario.find((x) => x.k === 'say');
  assert.deepStrictEqual(first.a, { 50: 'Прихожанин' });
  assert.deepStrictEqual(spoken.scenario.find((x) => x.k === 'choice').a, { 50: 'Прихожанин' });
  assert.strictEqual(speech(first.l, '', {}, Object.assign([null], first.a)).who, 'Прихожанин');
  assert.ok(!('a' in run([...say('\\n<\\N[50]>Хм…')]).scenario[0]), 'имени сцена не задавала — поля нет');

  // 15: 320 внутри пропущенной ветки имя не меняет
  const rename = dogs.flatMap((v) => iff(named(v), [...(v === 'Dog' ? [c(320, [155, 'Cow'], 1)] : []), se(v, 1)]));
  assert.deepStrictEqual(snds(run([...pre, c(117, [1]), ...say('end')], ce(rename))), ['Cat']);

  // 16: экран, который записала пропущенная ветка, остаётся: вспышка уходит, картинка нет
  const flashes = [...iff(named('bikun'), [c(224, [[255, 255, 255, 170], 5, false], 1)]), ...iff(named('pusha'), [se('splash', 1)]), ...iff(named('kuchu'), [c(224, [[255, 255, 255, 170], 5, false], 1)])];
  const screen = run([show(1, 'a'), c(320, [155, 'pusha']), c(117, [1]), show(1, 'b'), ...say('end')], ce(flashes));
  assert.deepStrictEqual(screen.scenario.map((x) => (x.k === 'pics' ? `pics:${x.pics.map((p) => p.name)}` : x.k === 'snd' ? `snd:${nm(x.f)}` : x.k)), ['pics:a', 'snd:splash', 'pics:b', 'say']);
});

// ---- i04: языки сцен. Игра-образец: оригинал по-китайски, N реплик; ja/en/ru — переводы той же длины
const langFix = () => {
  const N = 14;
  const zh = Array.from({ length: N }, (_, i) => `这是第${i}号测试句子，今天天气非常好`);
  const ja = Array.from({ length: N }, (_, i) => `これは${i}番目のテスト文章です、今日は天気がいい`);
  const en = Array.from({ length: N }, (_, i) => `This is test sentence number ${i} and the weather is fine today`);
  const ru = Array.from({ length: N }, (_, i) => `Это тестовое предложение номер ${i}, сегодня хорошая погода`);
  const wanted = (extra = {}) => ({ msgs: new Map(zh.map((l) => [l, [l]])), optSets: new Set(), opts: new Set(), names: new Set(), ...extra });
  return { N, zh, ja, en, ru, wanted };
};
// Игра во временной папке: files — путь → содержимое (строка или объект в JSON), plugins — имена включённых плагинов или их записи
const langGame = async (t, files, plugins = []) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'scene-langs-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'js'), { recursive: true });
  await fsp.mkdir(path.join(root, 'data'), { recursive: true });
  await fsp.writeFile(path.join(root, 'js', 'plugins.js'), `var $plugins =\n${JSON.stringify(plugins.map((p) => (typeof p === 'string' ? { name: p, status: true, parameters: {} } : p)))};\n`);
  for (const [n, body] of Object.entries(files)) {
    await fsp.mkdir(path.dirname(path.join(root, n)), { recursive: true });
    await fsp.writeFile(path.join(root, n), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return root;
};

test('галерея: языки сцен — таблицы игры: Hendrix, ROC, Hakubox, DKTools; язык по тексту, а не по названию', async (t) => {
  const SL = require('../src/services/sceneLangs.js');
  const { zh, ja, en, ru, N, wanted } = langFix();
  const q = (s) => `"${s.replace(/"/g, '""')}"`;
  // Hendrix: BOM, заголовок с пустым столбцом zh (язык оригинала), jp (это японский), en; ячейка в две строки; запасной файл с чужим текстом
  const two = `${zh[0]}\n${zh[1]}`;
  const rows = zh.map((l, i) => `,,${q(l)},,${q(ja[i])},${q(en[i])},`);
  rows[0] = `,,${q(two)},,${q(`${ja[0]}\n${ja[1]}`)},${q(`${en[0]}\n${en[1]}`)},`;
  const csv = `﻿Change,Excluded,Original,zh,jp,en,\n${rows.join('\n')}\n`;
  const hendrix = await langGame(t, { 'game_messages.csv': csv, 'game_messages_backup_x.csv': csv.replace(/This is/g, 'BACKUP') }, ['Hendrix_Localization']);
  let asked = 0;
  const hw = async () => { asked++; return wanted({ msgs: new Map([[two, [zh[0], zh[1]]], ...zh.slice(2).map((l) => [l, [l]])]) }); };
  const T = await SL.build(hendrix, hw);
  assert.strictEqual(asked, 1);
  assert.strictEqual(T.orig, 'zh');
  assert.deepStrictEqual(T.langs.map((l) => l.code).sort(), ['en', 'ja'], 'jp — японский по тексту; пустой zh пропал');
  assert.strictEqual(T.text.en[zh[5]], en[5]);
  assert.strictEqual(T.text.en[two], `${en[0]}\n${en[1]}`, 'ячейка в две строки целиком');
  assert.ok(!JSON.stringify(T).includes('BACKUP'), '*_backup_*.csv не читается');
  assert.ok(T.langs.every((l) => l.n > 0 && l.n <= l.of));
  // Те же столбцы с «;» вместо запятой — та же таблица
  const semi = await langGame(t, { 'game_messages.csv': csv.replace(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g, ';') }, ['Hendrix_Localization']);
  assert.strictEqual((await SL.build(semi, hw)).text.en[zh[5]], en[5]);

  // ROC: «<br>» вместо перевода строки, выбор — из othertexts, имя файла с «..» пропускается
  const talk = (tr) => ({ talks: Object.fromEntries(zh.map((l, i) => [i === 0 ? `${zh[0]}<br>${zh[1]}` : l, i === 0 ? `${tr[0]}<br>${tr[1]}` : tr[i]])), othertexts: { 选择: 'Choice' } });
  const roc = await langGame(t, {
    'languages/languages.list': [{ name: 'English', filename: 'en.json' }, { name: 'Japanese', filename: 'ja.json' }, { name: 'Evil', filename: '../x.json' }],
    'languages/en.json': talk(en), 'languages/ja.json': talk(ja), 'x.json': talk(en),
  }, ['ROC_MultiLanguage']);
  const R = await SL.build(roc, async () => wanted({ msgs: new Map([[two, [zh[0], zh[1]]], ...zh.slice(2).map((l) => [l, [l]])]), opts: new Set(['选择']) }));
  assert.deepStrictEqual(R.langs.map((l) => l.code).sort(), ['en', 'ja']);
  assert.strictEqual(R.text.en[two], `${en[0]}\n${en[1]}`);
  assert.strictEqual(R.text.en['选择'], 'Choice');

  // Hakubox: имя внутри «\n<…>» берётся из таблицы, пробел после «>» остаётся в ключе; «Basic» и файл из одной записи не в счёт
  const nm = '\\n<\\C[27]名>';
  const hk = Object.fromEntries(zh.map((l, i) => [i === 0 ? ` ${l}` : l, en[i]]));
  Object.assign(hk, { 名: 'Name', 伊薇娜: 'Ivena' });
  const hakubox = await langGame(t, {
    'data/Hakubox-Translate-en-US.json': hk, 'data/Hakubox-Translate-zh-CN.json': { 单: 'x' }, 'data/Hakubox-Translate-Basic-en-US.json': { 名: 'Wrong' },
  }, ['Hakubox_Translate']);
  const key0 = `${nm} ${zh[0]}`;
  const H = await SL.build(hakubox, async () => wanted({ msgs: new Map([[key0, [key0]], ...zh.slice(1).map((l) => [l, [l]])]), names: new Set(['伊薇娜', '<???>']) }));
  assert.deepStrictEqual(H.langs.map((l) => l.code), ['en'], 'zh-CN из одной записи отброшен, Basic не читается');
  assert.strictEqual(H.text.en[key0], `\\n<\\C[27]Name>${en[0]}`, 'имя заменено внутри префикса');
  assert.strictEqual(H.text.en['伊薇娜'], 'Ivena');
  assert.ok(!('<???>' in H.text.en), 'имя без перевода остаётся как есть');
  assert.strictEqual(SL.stripTags('伊薇娜<e19>'), '伊薇娜');
  assert.strictEqual(SL.stripTags('<???>'), '<???>', 'если от имени ничего не осталось — оно само');

  // DKTools: «{a}» → «{b}» → текст (Parse Depth 2); оригинал — как игра показывает без перевода, ключ без скобок;
  // xx.json с русским текстом — русский
  const keys = zh.map((l) => `{${l}}`);
  const loc = { a: '{b}', b: 'Hello world, this is the final text of the key', ...Object.fromEntries(zh.map((l, i) => [l, en[i]])) };
  const files = { 'locales/en.json': loc, 'locales/xx.json': Object.fromEntries(zh.map((l, i) => [l, ru[i]])) };
  const dkw = async () => wanted({ msgs: new Map([...keys.map((k) => [k, [k]]), ['{a}', ['{a}']]]) });
  const D = await SL.build(await langGame(t, files, [{ name: 'DKTools_Localization', status: true, parameters: { 'Parse Depth': '2' } }]), dkw);
  assert.deepStrictEqual(D.langs.map((l) => l.code).sort(), ['en', 'ru']);
  assert.strictEqual(D.text.en['{a}'], loc.b, '{a} → {b} → текст за два шага');
  assert.strictEqual(D.text.en[keys[3]], en[3]);
  assert.strictEqual(D.base[keys[3]], zh[3], 'оригинал без перевода — ключ без скобок');
  assert.strictEqual(D.orig, 'zh');
  const deep1 = await SL.build(await langGame(t, files, [{ name: 'DKTools_Localization', status: true, parameters: { 'Parse Depth': '1' } }]), dkw);
  assert.strictEqual(deep1.text.en['{a}'], '{b}', 'Parse Depth 1: один шаг');
  assert.deepStrictEqual(await SL.build(await langGame(t, files, []), async () => { throw new Error('не должен читать'); }), { v: SL.VERSION, orig: '', langs: [], text: {} }, 'плагин выключен — ничего, сценарии не читаются');
  assert.ok(N > 0 && ru.length === N && ja.length === N);
});

test('галерея: языки сцен — папки data_xx и охрана: списки сверяются по 101 и лицу, испорченное чужой письменностью — не перевод', async (t) => {
  const SL = require('../src/services/sceneLangs.js');
  const { zh, ja, en, ru, wanted } = langFix();
  const c = (code, parameters = []) => ({ code, parameters, indent: 0 });
  // Окно сообщения: лицо, имя, строки
  const msg = (face, name, ...lines) => [c(101, [face, 0, 0, 2, name]), ...lines.map((l) => c(401, [l]))];
  const map = (...lists) => ({ events: [null, ...lists.map((list, i) => ({ id: i + 1, pages: [{ list }] }))] });
  const lists = (l, o = { all: true }) => [
    [...msg('a', o.name || '伊薇娜', l[0]), ...msg('', '', l[1]), ...msg('', '', l[2]), c(102, [o.opts || ['是', '否']]), ...msg('b', '', l[3])],
    o.insert ? [...msg('', '', l[4]), ...msg('', '', 'вставлено'), ...msg('', '', l[5])] : [...msg('', '', l[4]), ...msg('', '', l[5])],
    [...msg(o.face || 'a', '', l[6])],
    l.slice(7).flatMap((x) => msg('', '', x)),
  ];
  const orig = map(...lists(zh));
  const tr = (l, o) => map(...lists(l, { name: 'Ivena', opts: ['Yes', 'No'], insert: true, face: 'c', ...o }));
  const game = await langGame(t, {
    'data/MapInfos.json': [null, { id: 1 }], 'data/Map001.json': orig,
    'data/Map001_en.json': tr(en), 'data/Map002_en.json': { events: 'не карта' },
    'data_ru/Map001.json': tr(ru), 'data_bak/Map001.json': tr(zh.map((x) => `${x}！`)),
  });
  const stats = {};
  const w = () => wanted({ optSets: new Set(['是\u0000否']), opts: new Set(['是', '否']), names: new Set(['伊薇娜']) });
  const T = await SL.build(game, async () => w(), stats);
  assert.deepStrictEqual(T.langs.map((l) => l.code).sort(), ['en', 'ru'], 'data_bak — тот же язык, что оригинал, отброшен');
  assert.strictEqual(T.text.en[zh[0]], en[0]);
  assert.strictEqual(T.text.en[zh[2]], en[2]);
  assert.strictEqual(T.text.en['伊薇娜'], 'Ivena', 'имя — по 101 и лицу');
  assert.strictEqual(T.text.en['是'], 'Yes', 'выбор — когда число вариантов то же');
  assert.ok(!(zh[4] in T.text.en) && !(zh[5] in T.text.en), 'вставленное окно: список не сопоставляется вовсе');
  assert.ok(!(zh[6] in T.text.en), 'лицо другое: список пропущен');
  assert.strictEqual(T.text.en[zh[7]], en[7], 'остальные списки целы');
  assert.ok(stats.skipped >= 2 && !stats.errors);
  // Выбор другой длины не сопоставляется, а сообщения того же списка остаются
  const odd = await langGame(t, { 'data/MapInfos.json': [null, { id: 1 }], 'data/Map001.json': orig, 'data_en/Map001.json': tr(en, { opts: ['Yes', 'No', 'Maybe'], insert: false, face: 'a' }) });
  const O = await SL.build(odd, async () => w());
  assert.ok(!('是' in O.text.en) && O.text.en[zh[1]] === en[1]);

  // Испорченное data_ru: японский в китайской игре и строка, совпавшая с оригиналом, не показываются как перевод
  const bad = tr(ru, { insert: false, face: 'a' });
  bad.events[1].pages[0].list[1].parameters = ['これはテストです、今日はいい天気'];
  bad.events[4].pages[0].list[1].parameters = [zh[7]];
  const T2 = await SL.build(await langGame(t, { 'data/MapInfos.json': [null, { id: 1 }], 'data/Map001.json': orig, 'data_ru/Map001.json': bad }), async () => w());
  assert.deepStrictEqual(T2.langs.map((l) => l.code), ['ru']);
  assert.ok(!(zh[0] in T2.text.ru) && !(zh[7] in T2.text.ru), 'подмена не стала переводом');
  assert.strictEqual(T2.text.ru[zh[1]], ru[1]);

  // Одна метка — одна таблица, с большим n; доля меньше 10 % — не язык; без механизма сценарии не читаются
  const more = { 'data/MapInfos.json': [null, { id: 1 }], 'data/Map001.json': orig, 'data_en/Map001.json': tr(en, { insert: false, face: 'a' }), 'data_us/Map001.json': tr(en.map((x, i) => (i > 6 ? zh[i] : x)), { insert: false, face: 'a' }) };
  const T3 = await SL.build(await langGame(t, more), async () => w());
  assert.deepStrictEqual(T3.langs.map((l) => [l.code, l.n]), [['en', 14]]);
  const extra = Array.from({ length: 200 }, (_, i) => `这是别的句子编号${i}号`);
  assert.deepStrictEqual((await SL.build(await langGame(t, more), async () => wanted({ msgs: new Map([...zh, ...extra].map((l) => [l, [l]])) }))).langs, [], 'доля меньше 10 %');
  let called = 0;
  assert.deepStrictEqual((await SL.build(await langGame(t, {}), async () => { called++; return wanted(); })).langs, []);
  assert.strictEqual(called, 0);

  // plugins.js не JSON: лишняя запятая, ключи без кавычек — плагин находится по имени
  const sloppy = await langGame(t, { 'game_messages.csv': 'Original,en\n' });
  await fsp.writeFile(path.join(sloppy, 'js', 'plugins.js'), 'var $plugins = [\n{name:"Hendrix_Localization", status:true, description:"x", parameters:{}},\n{"name":"Off","status":false,"parameters":{}},\n];\n');
  assert.deepStrictEqual([...(await SL.enabledPlugins(sloppy)).keys()], ['Hendrix_Localization']);
  await fsp.writeFile(path.join(sloppy, 'js', 'plugins.js'), 'var $plugins = [{"name":"Hendrix_Localization","status":true,"parameters":{},},];');
  assert.deepStrictEqual((await SL.detect(sloppy)).map((x) => x[0]), ['hendrix']);
  // Кавычка в CSV не закрыта, файл локали не JSON — сборка не падает
  const broken = await langGame(t, { 'game_messages.csv': 'Original,en\n"unterminated,x', 'locales/bad.json': 'не json' }, ['Hendrix_Localization', 'DKTools_Localization']);
  assert.deepStrictEqual((await SL.build(broken, async () => wanted())).langs, []);
  assert.ok(ja.length);
});

test('галерея: сцена с выбором языка — таблица рядом со сценариями, кэш, охрана от сбоя и зависания; старый вызов как был', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const SL = require('../src/services/sceneLangs.js');
  const { zh, ja, en } = langFix();
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-langs-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const make = async (id, files, plugins) => {
    const game = path.join(root, id);
    for (const d of ['img', 'js', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
    await fsp.writeFile(path.join(game, 'js', 'plugins.js'), `var $plugins = ${JSON.stringify(plugins)};`);
    for (const [n, body] of Object.entries(files)) { await fsp.mkdir(path.dirname(path.join(game, n)), { recursive: true }); await fsp.writeFile(path.join(game, n), JSON.stringify(body)); }
  };
  const keys = zh.map((l) => `{${l}}`);
  await make('D', { 'locales/en.json': Object.fromEntries(zh.map((l, i) => [l, en[i]])), 'locales/ja.json': Object.fromEntries(zh.map((l, i) => [l, ja[i]])) }, [{ name: 'DKTools_Localization', status: true, parameters: {} }]);
  await make('P', {}, []);
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const KEY = 'events/00001/Сцена';
  const put = async (id, dir, steps) => {
    await fsp.mkdir(path.join(root, '_media', id, dir), { recursive: true });
    await fsp.writeFile(svc.indexPath(id), JSON.stringify({ v: Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]), builtAt: 1, scripts: dir, screen: { w: 816, h: 624 }, counts: { cg: 1 }, albums: [{ key: KEY, kind: 'cg', w: 1, h: 1, files: ['img/pictures/cg.png'], script: true }] }));
    await fsp.writeFile(svc.scriptPath(id, dir, KEY), JSON.stringify({ steps, sounds: [] }));
    svc.memo.delete(id);
  };
  const dSteps = [{ k: 'pic', i: 0 }, ...keys.slice(0, 4).map((k) => ({ k: 'say', l: [k] })), { k: 'choice', o: ['{是}', '{否}'], i: 0 }];
  await put('D', 'scripts-1', dSteps);
  await put('P', 'scripts-1', [{ k: 'pic', i: 0 }, { k: 'say', l: ['你好'], n: 'Bob<e1>' }]);
  const text = (r) => r.steps.filter((x) => x.k === 'say').map((x) => x.text);
  const ask = (opts, id = 'D', translate = null) => svc.scene(id, KEY, translate, opts);

  // Старый вызов, три аргумента: скобки DKTools не трогаются, ни lang, ни langs
  const legacy = await svc.scene('D', KEY, null);
  assert.deepStrictEqual(text(legacy), keys.slice(0, 4));
  assert.ok(!('lang' in legacy) && !('langs' in legacy));
  // Новый вызов: язык интерфейса; оригинал — без скобок; таблица записана рядом со сценариями
  const en1 = await ask({ ui: 'en', client: true });
  assert.strictEqual(en1.lang, 'en');
  assert.deepStrictEqual(text(en1), en.slice(0, 4));
  assert.deepStrictEqual(en1.langs.map((o) => o.code), ['zh', 'en', 'ja']);
  const file = path.join(root, '_media', 'D', 'scripts-1', 'langs.json');
  assert.strictEqual(JSON.parse(await fsp.readFile(file, 'utf8')).v, SL.VERSION);
  assert.deepStrictEqual(text(await ask({ want: ['orig'], ui: 'en', client: true })), zh.slice(0, 4), 'оригинал DKTools — ключ без скобок');
  assert.strictEqual(text(await ask({ want: ['ja'], ui: 'en', client: true }))[0], ja[0]);
  // Игра без таблиц: тело одно и то же с ui и без; теги в имени не показываются
  const P0 = await ask({ client: false }, 'P');
  assert.deepStrictEqual(await ask({ ui: 'ru', client: true }, 'P'), P0);
  assert.strictEqual(P0.steps[1].who, 'Bob');
  assert.ok(!('lang' in P0));

  // Кэш: файл читается, а не строится; другая версия — строится заново; новая папка сценариев — тоже; forget сбрасывает память
  let builds = 0;
  const build = SL.build;
  t.after(() => { SL.build = build; });
  SL.build = async (...a) => { builds++; return build(...a); };
  svc.langMemo.clear();
  await ask({ ui: 'en', client: true });
  assert.strictEqual(builds, 0, 'langs.json прочитан с диска');
  await fsp.writeFile(file, JSON.stringify({ v: 0, orig: '', langs: [], text: {} }));
  svc.langMemo.clear();
  assert.strictEqual((await ask({ ui: 'en', client: true })).lang, 'en');
  assert.strictEqual(builds, 1, 'другая версия — таблица строится заново');
  await fsp.writeFile(file, JSON.stringify({ v: 0, orig: '', langs: [], text: {} }));
  await ask({ ui: 'en', client: true });
  assert.strictEqual(builds, 1, 'второй раз — из памяти, файл не читается');
  await put('D', 'scripts-2', dSteps);
  await ask({ ui: 'en', client: true });
  assert.strictEqual(builds, 2, 'новая папка сценариев — новая таблица');
  assert.ok(svc.langMemo.has('D'));
  await svc.forget('D');
  assert.ok(!svc.langMemo.has('D'), 'forget сбрасывает память');
  // В памяти не больше восьми игр: новая вытесняет самую давнюю
  svc.langMemo.clear();
  for (let i = 0; i < 8; i++) svc.langMemo.set(`G${i}`, { dir: 'x', table: null });
  await put('D', 'scripts-3', dSteps);
  await svc.sceneLangs('D');
  assert.deepStrictEqual([svc.langMemo.size, svc.langMemo.has('G0'), svc.langMemo.has('D')], [8, false, true]);
  await fsp.rm(path.join(root, '_media', 'D', 'scripts-3', 'langs.json'));
  // Три запроса разом — одна сборка; папку сценариев тем временем удалили — langs.json её не воскрешает
  svc.langMemo.clear();
  builds = 0;
  SL.build = async (...a) => {
    builds++;
    await new Promise((done) => setTimeout(done, 30));
    const table = await build(...a);
    await fsp.rm(path.join(root, '_media', 'D', 'scripts-3'), { recursive: true, force: true });
    return table;
  };
  const three = await Promise.all([1, 2, 3].map(() => svc.sceneLangs('D')));
  assert.strictEqual(builds, 1);
  assert.ok(three.every((x) => x === three[0]) && three[0].langs.length === 2);
  assert.ok(!fs.existsSync(path.join(root, '_media', 'D', 'scripts-3')));
  SL.build = build;

  // Сбой таблицы и зависание: сцена всё равно открывается
  await put('D', 'scripts-4', dSteps);
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => { console.warn = warn; });
  svc.sceneLangs = async () => { throw new Error('boom'); };
  const failed = await ask({ ui: 'en', client: true });
  assert.ok(failed.steps.length && !('lang' in failed));
  svc.langWait = 40;
  svc.sceneLangs = () => new Promise(() => {});
  const t0 = Date.now();
  const hung = await ask({ ui: 'en', client: true });
  assert.ok(Date.now() - t0 >= 35 && Date.now() - t0 < 2000 && hung.steps.length && !('lang' in hung), 'зависло — ответ через срок, без языков');
  delete svc.sceneLangs;
  // Новый путь упал на показе — запасной путь отдаёт то же, что старый вызов
  const serve = SL.serve;
  SL.serve = () => { throw new Error('serve'); };
  const back = await ask({ ui: 'en', client: true });
  SL.serve = serve;
  assert.deepStrictEqual(back, await svc.scene('D', KEY, null));
  // Перевод Mimikin без таблицы игры: вариант «Mimikin» рядом с оригиналом, по умолчанию он
  const hello = async () => new Map([['你好', 'Hello']]);
  const mt = await ask({ ui: 'ru', client: true, mt: 'en' }, 'P', hello);
  assert.strictEqual(mt.lang, 'en');
  assert.deepStrictEqual(mt.langs, [{ code: 'orig', orig: true }, { code: 'en', mt: true, n: 1 }]);
  assert.strictEqual(mt.steps[1].text, 'Hello');
  assert.strictEqual((await ask({ want: ['orig'], ui: 'ru', client: true, mt: 'en' }, 'P', hello)).steps[1].text, '你好');
  // Перевод Mimikin упал — сцена открывается с оригиналом
  const broke = await ask({ ui: 'ru', client: true, mt: 'en' }, 'P', async () => { throw new Error('mt'); });
  assert.strictEqual(broke.steps[1].text, '你好');
});

test('сцены: кто в сцене — имена, роли, пороги реплик, главный герой скрыт', () => {
  const SC = require('../src/services/sceneCast.js');
  // Имя: теги, хвосты, вопросы, обёртки, буква или номер роли — к основе; мусор — не имя
  assert.deepStrictEqual(['Man A', 'Mila (lv.?)', '雪梅？？？', 'Greta (Young Girl', '【Maren】', 'Студент 2', 'Guard①', '村人A', 'Bob<e1>', 'Heroｔ', 'Lower Quarter Resident Tomlin'].map(SC.norm),
    ['Man', 'Mila', '雪梅', 'Greta', 'Maren', 'Студент', 'Guard', '村人', 'Bob', 'Hero', 'Lower Quarter Resident Tomlin']);
  assert.deepStrictEqual(['???', '\\V[201', '…', '・', '', null, '<???>', '0', '12'].map(SC.norm), ['', '', '', '', '', '', '', '', '']);
  // Заголовки игры в окне имени — концовки, достижения, подсказки — тоже не имена; похожие имена остаются
  assert.deepStrictEqual(['BAD END 4', 'HAPPY END', 'Tomas End', 'Достижение 41', 'TIPS', 'Difficulty', 'About Starfall', 'Legend', 'Wendy', 'Endo'].map(SC.norm),
    ['', '', '', '', '', '', '', 'Legend', 'Wendy', 'Endo']);
  // Реплика на двоих — обеим
  assert.deepStrictEqual(SC.split('Nami & Honey'), ['Nami', 'Honey']);
  assert.deepStrictEqual(SC.split('Аня и Боря'), ['Аня', 'Боря']);
  assert.deepStrictEqual(SC.split('ナミ、ハニー'), ['ナミ', 'ハニー']);
  const n = (name, k) => Array(k).fill(name);
  // Пороги: не меньше трёх реплик и 15 % реплик с именем; реплики без имени не в счёт; не больше трёх на сцену
  assert.deepStrictEqual(SC.sceneCast([...n('A', 3), ...n('', 40), ...n('B', 2)]).present, ['A'], 'две реплики — эпизод');
  assert.deepStrictEqual(SC.sceneCast([...n('A', 20), ...n('B', 3)]).present, ['A'], '3 из 23 — меньше 15 %');
  assert.deepStrictEqual(SC.sceneCast([...n('A', 17), ...n('B', 3)]).present, ['A', 'B'], '3 из 20 — ровно 15 %');
  assert.deepStrictEqual(SC.sceneCast([...n('D', 3), ...n('C', 4), ...n('B', 4), ...n('A', 5)]).present, ['A', 'C', 'B']);
  assert.deepStrictEqual(SC.sceneCast([...n('Nami & Honey', 3), 'Man A']).present, ['Nami', 'Honey']);
  assert.deepStrictEqual(SC.sceneCast(['Man A', ...n('Nami', 3), 'Man B', 'Bob']).top, ['Nami', 'Man'], 'подпись плитки — двое главных, по тем же именам');
  // Вкладка: кто в 90 % сцен с именами — главный, его нет; лидер отряда — уже с 50 %; лидер в 40 % остаётся
  const row = (key, ...who) => ({ key, says: who.flatMap((w) => n(w, 3)) });
  const ten = (lead) => [...Array(10)].map((_, i) => row(`s${i}\n0`, ...(i < 9 ? ['Hero'] : []), ...(i < lead ? ['Lead'] : []), i % 2 ? 'Anna' : 'Bea'));
  // При равенстве — кто появился раньше
  assert.deepStrictEqual(SC.tabCast(ten(5), 'Lead').names, [['Bea', 5], ['Anna', 5]], 'Hero в 9 из 10, лидер в 5 из 10 — скрыты');
  assert.deepStrictEqual(SC.tabCast(ten(4), 'Lead (Young Girl)').names.map(([x]) => x), ['Bea', 'Anna', 'Lead'], 'лидер в 4 из 10 — в ряду');
  assert.deepStrictEqual(SC.tabCast(ten(5), '').names.map(([x]) => x), ['Lead', 'Bea', 'Anna'], 'не лидер в 5 из 10 — в ряду');
  // Только имена из двух сцен и больше, по числу сцен; сцены без имён — без строки; номера — в ряду этой вкладки
  const tab = SC.tabCast([row('a\n0', 'Zed'), row('b\n0', 'Ann', 'Zed'), row('c\n0', 'Ann'), row('d\n0', 'Ann', 'Solo'), { key: 'e\n0', says: ['', ''] }, row('f\n0', 'Bob'), row('g\n0', 'Bob')]);
  assert.deepStrictEqual(tab.names, [['Ann', 3], ['Zed', 2], ['Bob', 2]]);
  assert.deepStrictEqual(tab.rows, { 'a\n0': [1], 'b\n0': [0, 1], 'c\n0': [0], 'd\n0': [0], 'f\n0': [2], 'g\n0': [2] });
  assert.deepStrictEqual(tab.w['d\n0'], ['Ann', 'Solo']);
  assert.ok(!('e\n0' in tab.w));
  // Вкладки считаются отдельно
  const all = SC.build({ scenes: [row('a\n0', 'Ann'), row('b\n0', 'Ann')], dialogue: [row('d\n0', 'Bob'), row('e\n0', 'Bob'), row('f\n0', 'Bob', 'Cid'), row('g\n0', 'Cid')] });
  assert.strictEqual(all.v, SC.CAST_VERSION);
  assert.deepStrictEqual([all.scenes.names, all.dialogue.names], [[], [['Bob', 3], ['Cid', 2]]], 'Ann — в каждой сцене; у диалогов свой счёт: Bob в 3 из 4');
});

test('галерея: сценарий сцены — анимации PictureAnimation: цикл под репликами, остановка, звуки кадров, плавная смена, доигрывание', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const names = ['pa_00', 'pa_01', 'pa_02', 'pa_03', 'zz_00', 'zz_02', 'a_00', 'b_00'];
  for (let i = 1; i < 9; i++) names.push(`a_0${i}`, `b_0${i}`);
  const ctx = (extra = {}) => ({ names, has: (n) => names.includes(n), audio: (kind, name) => ({ rel: `audio/${kind}/${name}.ogg`, voice: false }), ...extra });
  const short = (x) => (x.k === 'pics' ? `pics:${x.pics.map((p) => p.name).join('+')}` : x.k === 'anim' ? `anim:${x.loop ? 'loop' : 'once'}:${x.cells.length}:${x.d.join(',')}${x.r ? `:r${x.r}` : ''}${x.x ? `:x${x.x.join(',')}` : ''}${x.s ? `:s${x.s.map(([t, se]) => `${t}@${se.f}`).join(',')}` : ''}`
    : x.k === 'say' ? `say:${x.l.join('/')}` : x.k === 'snd' ? `snd:${x.f}` : `${x.k}:${x.n}`);
  const run = (list, extra) => runList(list, [], ctx(extra)).scenario.map(short);

  // Цикл под двумя репликами одним шагом; «остановить» доигрывает круг (с кадра 0 и на него же при «вернуться к первому»),
  // «остановить сразу» — картинка. Кадры альбома от анимации не меняются
  const pa = [c(356, ['PA_INIT 4 6 連番']), show(1, 'pa_00'), c(356, ['PA_START_LOOP 1 1']), ...line('one'), ...line('two'), c(356, ['PA_STOP 1']), ...line('three'), ...line('four'), c(0)];
  assert.deepStrictEqual(run(pa, { paFirst: true }), ['anim:loop:4:6,6,6,6', 'say:one', 'say:two', 'anim:once:5:6,6,6,6,6', 'say:three', 'say:four']);
  assert.deepStrictEqual(run(pa)[3], 'anim:once:4:6,6,6,6', 'без «вернуться к первому» — на последнем кадре');
  assert.deepStrictEqual(run(pa.map((x) => (x.parameters[0] === 'PA_STOP 1' ? c(356, ['PA_STOP_FORCE 1']) : x)), { paFirst: true }),
    ['anim:loop:4:6,6,6,6', 'say:one', 'say:two', 'pics:pa_00', 'say:three', 'say:four']);

  // Звук кадра, заказанный до «подготовить»: уходит анимации, отдельным звуком не играет; следующий — обычный
  assert.deepStrictEqual(run([c(356, ['PA_SOUND 3']), c(250, [{ name: 'hit', volume: 80, pitch: 100, pan: 0 }]), c(356, ['PA_INIT 4 6 連番']), show(1, 'pa_00'), c(356, ['PA_START_LOOP 1 1']),
    ...line('x'), c(250, [{ name: 'slap', volume: 80, pitch: 100, pan: 0 }]), ...line('y'), c(0)]),
  ['anim:loop:4:6,6,6,6:s12@audio/se/hit.ogg', 'say:x', 'snd:audio/se/slap.ogg', 'say:y']);

  // MZ: плавная смена (fade) входит в длину кадра и в «x»; «ждать» — пауза на всю анимацию; звук ячейки — LINK_SOUND
  const mz = [c(357, ['PictureAnimation', 'INIT', '', { cellNumber: '4', frameNumber: '5', direction: '連番', fade: '10' }]),
    c(357, ['PictureAnimation', 'LINK_SOUND', '', { cellNumber: '2', se: JSON.stringify({ name: 'hit', volume: 90, pitch: 100, pan: 0 }) }]), show(2, 'pa_00'),
    c(357, ['PictureAnimation', 'START', '', { pictureNumber: '2', loop: 'false', animationType: '1', wait: 'true' }]), ...line('z'), c(0)];
  assert.deepStrictEqual(run(mz, { paFirst: true }), ['anim:once:5:15,15,15,15,15:x0,10,10,10,10:s15@audio/se/hit.ogg', 'wait:75', 'say:z']);
  assert.deepStrictEqual(run(mz), ['anim:once:4:15,15,15,15:x0,10,10,10:s15@audio/se/hit.ogg', 'wait:60', 'say:z']);

  // Два цикла разного темпа — один круг (по длинному), оба двигаются; нет файла основы — картинка не в анимации
  const two = [c(356, ['PA_INIT 9 5 連番 20']), show(50, 'a_00'), c(356, ['PA_START_LOOP 50 3 [4,4,4,5,4,4,4,4,4,4,4]']),
    c(356, ['PA_INIT 6 10 連番 1']), show(51, 'b_00'), c(356, ['PA_START_LOOP 51 3 [5,4,3,2,1,1,2,3,4,5,6]']), ...line('1'), ...line('2'), c(0)];
  const r2 = runList(two, [], ctx());
  const an = r2.scenario.filter((x) => x.k === 'anim');
  assert.strictEqual(an.length, 1, 'одна анимация на две картинки и две реплики');
  assert.strictEqual(an[0].d.reduce((a, b) => a + b, 0), 275, 'круг — длинный цикл: 9 кадров × 25');
  assert.ok(an[0].cells.some((cell) => cell.find((p) => p.n === 51).name !== cell.find((p) => p.n === 51).name.slice(0, 2) + '00'), 'короткий цикл тоже двигается');
  // Нет файла кадра — картинка стоит на последнем существующем: zz_01 и zz_03 нет, кадры 0 0 2 2 сливаются в два
  const gap = [c(356, ['PA_INIT 4 6 連番']), show(1, 'zz_00'), c(356, ['PA_START_LOOP 1 1']), ...line('a'), c(0)];
  assert.deepStrictEqual(run(gap), ['anim:loop:2:12,12', 'say:a']);
  assert.deepStrictEqual(run(gap, { has: (n) => n === 'zz_00' }), ['pics:zz_00', 'say:a'], 'остальных кадров в игре нет — двигаться нечему');
});

test('галерея: сценарий сцены — повторы цикла «показать, подождать» между rep, затемнения парами в цвете игры; реплики из-за них не пропадают', () => {
  const { runList } = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const names = ['a', 'b'];
  const ctx = { names, has: (n) => names.includes(n), audio: (kind, name) => ({ rel: `audio/${kind}/${name}.ogg`, voice: false }) };
  const short = (x) => (x.k === 'pics' ? `pics:${x.pics.map((p) => p.name).join('+')}` : x.k === 'say' ? `say:${x.l.join('/')}` : x.k === 'snd' ? `snd:${x.f}` : x.k === 'fx' ? `fx:${x.t}:${x.o}${x.c ? `:${x.c}` : ''}` : `${x.k}:${x.n ?? x.o}`);
  const run = (list) => { const r = runList(list, [], ctx); return { steps: r.scenario.map(short), frames: r.frames }; };
  const counter = (body) => [c(122, [1, 1, 0, 0, 0]), c(112), ...body, c(122, [1, 1, 1, 0, 1], 1), c(111, [1, 1, 0, 3, 0], 1), c(113, [], 2), c(0, [], 2), c(412, [], 1), c(0, [], 1), c(413), ...line('done'), c(0)];

  // Три прохода: первый — как обычно, два следующих — между метками, одним нажатием пропускаются
  const loop = run(counter([show(1, 'a', 1), c(230, [10], 1), show(1, 'b', 1), c(230, [10], 1)]));
  assert.deepStrictEqual(loop.steps, ['pics:a', 'wait:10', 'pics:b', 'wait:10', 'rep:1', 'pics:a', 'wait:10', 'pics:b', 'wait:10', 'pics:a', 'wait:10', 'pics:b', 'wait:10', 'rep:0', 'say:done']);
  // Проходы, где картинки не меняются (только звук и пауза), откатываются: остаётся один, как раньше
  const quiet = run([c(122, [1, 1, 0, 0, 0]), c(112), c(111, [1, 1, 0, 0, 0], 1), show(1, 'a', 2), c(230, [10], 2), show(1, 'b', 2), c(230, [10], 2), c(0, [], 2), c(412, [], 1),
    c(250, [{ name: 'hit', volume: 90, pitch: 100, pan: 0 }], 1), c(230, [30], 1), c(122, [1, 1, 1, 0, 1], 1), c(111, [1, 1, 0, 3, 0], 1), c(113, [], 2), c(0, [], 2), c(412, [], 1), c(0, [], 1), c(413), ...line('done'), c(0)]);
  assert.deepStrictEqual(quiet.steps, ['pics:a', 'wait:10', 'pics:b', 'wait:10', 'snd:audio/se/hit.ogg', 'wait:30', 'say:done']);
  // Реплика в проходе — это не анимация: повторов нет
  assert.ok(!run(counter([show(1, 'a', 1), c(230, [10], 1), ...line('talk').map((x) => ({ ...x, indent: 1 })), show(1, 'b', 1), c(230, [10], 1)])).steps.includes('rep:1'));

  // Затемнение: шаг и пауза в 24 кадра, цвет — из «_fadeSprite.setColor», новая карта (201) цвет сбрасывает; скриптом — без паузы
  const fades = run([show(1, 'a'), ...line('one'), c(221), show(1, 'b'), c(222), ...line('two'), c(355, ['_fadeSprite.setColor(162,218,246)']), c(221), show(1, 'a'), c(222), ...line('three'),
    c(201, [0, 1, 1, 1, 0, 0]), c(221), show(1, 'b'), c(222), ...line('four'), c(355, ['$gameScreen.startFadeOut(30)']), c(0)]);
  assert.deepStrictEqual(fades.steps, ['pics:a', 'say:one', 'fx:fade:1', 'wait:24', 'pics:b', 'fx:fade:0', 'wait:24', 'say:two', 'fx:fade:1:162,218,246', 'wait:24', 'pics:a', 'fx:fade:0:162,218,246', 'wait:24', 'say:three',
    'fx:fade:1', 'wait:24', 'pics:b', 'fx:fade:0', 'wait:24', 'say:four', 'fx:fade:1']);
  assert.deepStrictEqual(fades.frames.map((f) => f.pics[0].name), ['a', 'b', 'a', 'b'], 'кадры альбома от затемнений не меняются');

  // Бюджет: затемнения считаются отдельно (600), реплики — до 1500 и затемнениями не вытесняются
  const talk = [];
  for (let i = 0; i < 1400; i++) talk.push(...line(`l${i}`));
  const heavy = [show(1, 'a')];
  for (let i = 0; i < 140; i++) heavy.push(c(221), c(222));
  const full = runList([...heavy, ...talk, c(0)], [], ctx).scenario;
  assert.strictEqual(full.filter((x) => x.k === 'say').length, 1400, 'все реплики на месте');
  assert.ok(full.filter((x) => x.k === 'fx').length <= 600);
});

test('галерея: сценарий сцены — fades() оставляет только пары с переменой под чёрным, squash() сводит кадры, paFirstCell читает plugins.js', async (t) => {
  const { fades, squash, analyze } = require('../src/services/galleryScenes.js');
  const { paFirstCell } = require('../src/services/gallery.js');
  const P = (i) => ({ k: 'pic', i });
  const SAY = { k: 'say', l: ['x'] };
  const OUT = { k: 'fx', t: 'fade', o: 1, n: 24 };
  const IN = { k: 'fx', t: 'fade', o: 0, n: 24 };
  const W = { k: 'wait', n: 24 };
  const word = (steps) => steps.map((x) => (x.k === 'pic' ? `p${x.i}` : x.k === 'fx' ? (x.o ? 'out' : 'in') : x.k === 'say' ? 's' : x.k === 'anim' ? 'a' : `w${x.n}`)).join(' ');
  assert.strictEqual(word(fades([P(0), SAY, OUT, W, P(1), IN, W, SAY])), 'p0 s out w24 p1 in w24 s', 'пара с новой картинкой остаётся');
  assert.strictEqual(word(fades([P(0), SAY, OUT, W, IN, W, SAY])), 'p0 s s', 'моргание без перемен — убрано вместе с паузами');
  assert.strictEqual(word(fades([P(0), OUT, W, SAY, SAY, SAY, SAY, SAY, SAY, IN, W, SAY])), 'p0 s s s s s s s', 'шесть реплик под чёрным — не затемнение');
  assert.strictEqual(word(fades([P(0), SAY, OUT, W])), 'p0 s', 'незакрытое в конце — убрано: сцена кончается картинкой');
  assert.strictEqual(word(fades([P(0), IN, W, SAY])), 'p0 s', 'появление без затемнения — убрано');
  assert.strictEqual(word(fades([P(0), OUT, W, OUT, W, P(1), IN, W, SAY])), 'p0 out w24 p1 in w24 s', 'второе затемнение подряд — убрано');
  assert.strictEqual(word(fades([P(0), OUT, W, P(1), { k: 'anim', f: [1, 2], d: [3, 3], loop: true }, IN, W, SAY])), 'p0 out w24 p1 a in w24 s', 'картинка и сразу её анимация — одна смена');
  const keep = [P(0), SAY];
  assert.strictEqual(fades(keep), keep, 'убирать нечего — тот же массив');

  // squash: пустой кадр отдаёт время соседу той же части (разгон — до r, круг — после), одинаковые подряд сливаются
  const q = squash([1, null, 1, 2, null, 3], [5, 5, 5, 5, 5, 5], 3);
  assert.deepStrictEqual([q.items, q.d, q.r, q.ring], [[1, 2, 3], [15, 10, 5], 1, true]);
  assert.strictEqual(squash([1, 1, null], [5, 5, 5], 0), null, 'один кадр — анимации нет');
  const gone = squash([null, null, 1, 2], [5, 5, 5, 5], 2, null, [[0, 'a'], [12, 'c']]);
  assert.deepStrictEqual([gone.r, gone.s], [0, [[0, 'a'], [2, 'c']]], 'разгон исчез целиком — звуки круга сдвинулись на его длину');

  // Сценарий группы: анимация — готовые кадры (4 разных), цикл; «finished» (кадры альбома) от неё не растут. Анимация — над
  // фоном: сплошная CG номером выше закрыла бы её (такой петли на экране не видно)
  const c = (code, parameters = []) => ({ code, parameters, indent: 0 });
  const names = ['bg', 'sc_00', 'sc_01', 'sc_02', 'sc_03'];
  const list = [c(231, [2, 'bg', 0, 0, 0, 0, 100, 100, 255, 0]), c(101, ['', 0, 0, 2]), c(401, ['one']), c(356, ['PA_INIT 4 6 連番']), c(231, [3, 'sc_00', 0, 0, 0, 0, 100, 100, 255, 0]),
    c(356, ['PA_START_LOOP 3 1']), c(101, ['', 0, 0, 2]), c(401, ['two']), c(0)];
  const out = analyze([{ id: 'ce1', name: 'S', where: '', list }], [], () => 'cg', () => false, names, [], () => false, null, {});
  assert.strictEqual(out.groups.length, 1);
  const anim = out.groups[0].script.find((x) => x.k === 'anim');
  assert.ok(anim && anim.loop && anim.items.length === 4 && anim.d.join() === '6,6,6,6', JSON.stringify(anim));

  // plugins.js: ключи без кавычек, «вернуться к первому» включено только значением true/on; выключенный плагин и чужой параметр не в счёт
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-plug-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  await fsp.mkdir(path.join(dir, 'js'));
  const plug = async (text) => { await fsp.writeFile(path.join(dir, 'js', 'plugins.js'), text); return paFirstCell(dir); };
  assert.strictEqual(await plug('var $plugins = [\n  {\n    name: "PictureAnimation",\n    status: true,\n    description: "",\n    parameters: { 最初のセルに戻る: "true" },\n  },\n];\n'), true);
  assert.strictEqual(await plug('var $plugins = [{"name":"folder/PictureAnimation","status":true,"description":"","parameters":{"ReturnToFirstCell":"on"}}];'), true);
  assert.strictEqual(await plug('var $plugins = [{"name":"PictureAnimation","status":true,"description":"","parameters":{"ReturnToFirstCell":"false"}}];'), false);
  assert.strictEqual(await plug('var $plugins = [{"name":"PictureAnimation","status":true,"description":"","parameters":{}}];'), false, 'параметра нет');
  assert.strictEqual(await plug('var $plugins = [{"name":"PictureAnimation","status":false,"description":"","parameters":{"ReturnToFirstCell":"true"}}];'), false, 'плагин выключен');
  assert.strictEqual(await paFirstCell(path.join(dir, 'нет такой папки')), false);
});

test('галерея: сценарий сцены — анимация PictureAnimation под репликами, затемнение парой, повторы цикла', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-pa-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.mkdir(path.join(game, 'js'), { recursive: true });
  await fsp.mkdir(path.join(game, 'audio', 'se'), { recursive: true });
  await fsp.writeFile(path.join(game, 'audio', 'se', 'hit.ogg'), 'x');
  // plugins.js «красиво»: ключи без кавычек — «вернуться к первому кадру» всё равно читается
  await fsp.writeFile(path.join(game, 'js', 'plugins.js'), 'var $plugins = [\n  {\n    name: "PictureAnimation",\n    status: true,\n    description: "",\n    parameters: { 最初のセルに戻る: "true" },\n  },\n];\n');
  const pic = (name, color) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=816x624`, '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', `${name}.png`)]);
  pic('cg1', 'red'); pic('cg2', 'purple'); pic('ga', 'gray'); pic('gb', 'olive');
  for (const [n, color] of [['pa_00', 'green'], ['pa_01', 'blue'], ['pa_02', 'yellow'], ['pa_03', 'white']]) pic(n, color);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, ind = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], ind);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const events = [show(1, 'cg1'), ...line('one'),
    c(221), show(1, 'cg2'), c(222), ...line('two'),
    c(356, ['PA_SOUND 2']), c(250, [{ name: 'hit', volume: 80, pitch: 100, pan: 0 }]),
    c(356, ['PA_INIT 4 6 連番 2']), show(2, 'pa_00'), c(356, ['PA_START_LOOP 2 1']), ...line('three'), ...line('four'),
    c(235, [2]),
    c(122, [1, 1, 0, 0, 0]), c(112), show(1, 'ga', 1), c(230, [10], 1), show(1, 'gb', 1), c(230, [10], 1), c(122, [1, 1, 1, 0, 1], 1), c(111, [1, 1, 0, 3, 0], 1), c(113, [], 2), c(0, [], 2), c(412, [], 1), c(0, [], 1), c(413),
    ...line('five'), c(221), c(0)];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Сцена', list: events }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const album = index.albums.find((a) => a.script);
  assert.ok(album, JSON.stringify(index.albums.map((a) => [a.key, a.files])));
  const scene = await svc.scene('G', album.key);
  const name = (i) => scene.files[i].replace(/^img\/pictures\//, '').replace(/\.png$/, '');
  const sh = (x) => (x.k === 'pic' ? `pic:${scene.files[x.i].startsWith('@cg/') ? 'cg+' : name(x.i)}` : x.k === 'anim' ? `anim:${x.loop}:${x.f.length}:${x.d.join(',')}:${(x.s || []).map((y) => `${y.t}@${y.f}`).join(',')}:${(x.x || []).join(',')}` : x.k === 'fx' ? `fx:${x.t}:${x.o}` : x.k === 'say' ? `say:${x.text}` : x.k === 'wait' ? `w${x.n}` : x.k === 'rep' ? `rep${x.o}` : x.k);
  assert.strictEqual(scene.steps.map(sh).join(' | '), [
    'pic:cg1', 'say:one', 'fx:fade:1', 'w24', 'pic:cg2', 'fx:fade:0', 'w24', 'say:two', 'pic:pa_00', 'anim:true:4:8,8,8,8:8@audio/se/hit.ogg:2,2,2,2', 'say:three', 'say:four',
    'pic:ga', 'w10', 'pic:gb', 'w10', 'rep1', 'pic:ga', 'w10', 'pic:gb', 'w10', 'pic:ga', 'w10', 'pic:gb', 'w10', 'rep0', 'say:five'].join(' | '));
  const anim = scene.steps.find((x) => x.k === 'anim');
  assert.ok(anim && anim.loop && anim.f.length === 4, 'анимация 4 кадра по кругу');
  for (const i of anim.f) assert.ok(await svc.image('G', scene.files[i]), `кадр ${scene.files[i]} читается`);
  assert.deepStrictEqual(anim.d, [8, 8, 8, 8], 'кадр = frameNumber + плавная смена');
  assert.deepStrictEqual(anim.s.map((y) => [y.t, y.f]), [[8, 'audio/se/hit.ogg']], 'звук кадра 2 — на его смене, «Звук SE» сам не играет');
  assert.ok(!scene.steps.some((x) => x.k === 'snd'), 'заказанный звук — не отдельный шаг');
  assert.deepStrictEqual(scene.steps.filter((x) => x.k === 'fx' && x.t === 'fade').map((x) => x.o), [1, 0], 'пара затемнения; в конце — нет');
  assert.strictEqual(scene.steps.filter((x) => x.k === 'anim').length, 1, 'одна анимация на две реплики');
  assert.deepStrictEqual(scene.steps.filter((x) => x.k === 'rep').map((x) => x.o), [1, 0], 'повторы цикла отмечены');
});

test('галерея: сценарий сцены — картинка альбома по имени, под которой крутится анимация с чужими кадрами, не теряет сценарий', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-pacover-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.mkdir(path.join(game, 'js'), { recursive: true });
  await fsp.writeFile(path.join(game, 'js', 'plugins.js'), 'var $plugins = [{"name":"PictureAnimation","status":true,"description":"","parameters":{}}];\n');
  const pic = (name, color) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=816x624`, '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', `${name}.png`)]);
  // Картинка «evh01» — основа PictureAnimation с кадрами из файлов «evh05» и «evh07» (список кадров в команде): сама основа
  // в шаге сценария не показана. «evh05» и «evh07» уходят в «Анимации»; в альбоме по имени остальные
  for (const [i, color] of ['red', 'purple', 'gray', 'green', 'blue', 'yellow', 'white', 'olive'].entries()) pic(`evh0${i + 1}`, color);
  const c = (code, parameters = []) => ({ code, parameters, indent: 0 });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const events = [c(356, ['PA_INIT 8 6 連番 0']), show(1, 'evh01'), c(356, ['PA_START_LOOP 1 3 [6,8]']), ...line('one'), ...line('two'), c(0)];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Сцена', list: events }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  // Основу «evh01» шаг сценария не называет — показ это анимация; кнопка «Смотреть сцену» у альбома остаётся
  const album = index.albums.find((a) => a.key === 'img/pictures/evh');
  assert.ok(album && album.script, JSON.stringify(index.albums.map((a) => [a.key, a.script, a.files])));
  // Альбом по имени файла зовётся по сцене из игры — вкладка «Сцены» показывает это название
  assert.strictEqual(album.title, 'Сцена');
  assert.ok(!album.files.includes('img/pictures/evh05.png'), 'кадры анимации — в «Анимациях», не в альбоме по имени');
  const scene = await svc.scene('G', album.key);
  assert.deepStrictEqual(scene.steps.filter((x) => x.k !== 'say').map((x) => x.k), ['pic', 'anim']);
  assert.strictEqual(scene.steps.filter((x) => x.k === 'say').length, 2);
});

test('галерея: сценарий сцены — правило «анимация закрывает основу» узкое: закрывает только картинки главной ветки сцены, чужие показы альбома остаются чужими', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-pacover2-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.mkdir(path.join(game, 'js'), { recursive: true });
  await fsp.writeFile(path.join(game, 'js', 'plugins.js'), 'var $plugins = [{"name":"PictureAnimation","status":true,"description":"","parameters":{}}];\n');
  const pic = (name, color) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=816x624`, '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', `${name}.png`)]);
  for (const [i, color] of ['red', 'purple', 'gray', 'green', 'blue', 'yellow', 'white', 'olive'].entries()) pic(`evh0${i + 1}`, color);
  const c = (code, parameters = []) => ({ code, parameters, indent: 0 });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  // Первая сцена — как в соседнем тесте: основа «evh01» под анимацией с чужими кадрами (закрыта правилом). Остальные три картинки
  // альбома показывают по одной три другие сцены (одна картинка — своего альбома у события нет, она остаётся в альбоме по
  // имени): картинок, что показывают другие, больше, чем у первой, и сценарий у альбома не появляется
  const first = [c(356, ['PA_INIT 8 6 連番 0']), show(1, 'evh01'), c(356, ['PA_START_LOOP 1 3 [6,8]']), ...line('one'), ...line('two'), c(0)];
  const other = (k) => [show(1, `evh0${k}`), ...line(`x${k}`), ...line(`y${k}`), c(0)];
  const events = [null, { id: 1, name: 'Первая', list: first }, ...[2, 3, 4].map((k) => ({ id: k, name: `Сцена${k}`, list: other(k) }))];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify(events));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const album = index.albums.find((a) => a.key === 'img/pictures/evh');
  assert.ok(album && !album.script, JSON.stringify(index.albums.map((a) => [a.key, a.script, a.files])));
});

test('галерея: сценарий сцены — запись анимации: кадры с разной обрезкой — картинкой, пустые кадры сливаются, звуки — номерами; пустые повторы и лишние затемнения убираются', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-write-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G', 'data'), { recursive: true });
  const write = async (raw, cropOf = null) => {
    const index = { builtAt: 7, albums: [{ key: 'events/0/Сцена', kind: 'cg', files: ['a.png', 'b.png'] }], parts: [] };
    await svc.writeScripts('G', path.join(root, 'G'), index, new Map([['events/0/Сцена', raw]]), { cropOf });
    if (!index.scripts) return null;
    return JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, 'events/0/Сцена'), 'utf8'));
  };
  const say = { k: 'say', l: ['hi'] };
  const frames = ['a.png', 'b.png', '@cg/0123456789abcdef0123'];
  const anim = { k: 'anim', f: frames, d: [5, 5, 5], loop: true, s: [[5, { f: 'audio/se/hit.ogg', vol: 80, pitch: 100, pan: 0 }]] };
  // Обычная анимация: сначала её первый кадр картинкой, кадры вне альбома дописаны в files, звук — номер в sounds
  const plain = await write([{ k: 'pic', f: 'a.png' }, anim, say]);
  assert.deepStrictEqual(plain.steps.map((x) => x.k), ['pic', 'anim', 'say']);
  assert.deepStrictEqual(plain.steps[1], { k: 'anim', f: [0, 1, 2], d: [5, 5, 5], loop: true, s: [[5, 0, 80, 100, 0]] });
  assert.deepStrictEqual(plain.files, ['a.png', 'b.png', '@cg/0123456789abcdef0123']);
  assert.deepStrictEqual(plain.sounds, ['audio/se/hit.ogg']);
  // У кадров разная обрезка: окно плеера одно на все кадры — остаётся последний кадр картинкой
  const mixed = await write([{ k: 'pic', f: 'a.png' }, anim, say], (f) => (f.startsWith('@cg/') ? '[1,2,3,4]' : ''));
  assert.deepStrictEqual(mixed.steps.map((x) => x.k), ['pic', 'pic', 'say']);
  assert.strictEqual(mixed.files[mixed.steps[1].i], '@cg/0123456789abcdef0123');
  // Кадры без файла (null) отдают время соседу; тот же цикл подряд не перезапускается; чужой вид шага не роняет запись
  const gappy = await write([{ k: 'pic', f: 'a.png' }, { k: 'anim', f: ['a.png', undefined, 'b.png'], d: [5, 5, 5], loop: true }, { k: 'anim', f: ['a.png', undefined, 'b.png'], d: [5, 5, 5], loop: true },
    { k: 'anim', frames: [1, 2] }, say]);
  assert.deepStrictEqual(gappy.steps.map((x) => x.k), ['pic', 'anim', 'say']);
  assert.deepStrictEqual([gappy.steps[1].f, gappy.steps[1].d], [[0, 1], [10, 5]]);
  // Пустые границы повторов и затемнение, под которым ничего не менялось, убираются вместе с его паузой
  const tidy = await write([{ k: 'pic', f: 'a.png' }, { k: 'rep', o: 1 }, { k: 'rep', o: 0 }, say, { k: 'fx', t: 'fade', o: 1, n: 24 }, { k: 'wait', n: 24 }, { k: 'fx', t: 'fade', o: 0, n: 24 }, { k: 'wait', n: 24 }, say]);
  assert.deepStrictEqual(tidy.steps.map((x) => x.k), ['pic', 'say', 'say']);
});

test('галерея: сценарий сцены — ролики: MoviePicture MZ и MV, «Показать видео», PKD_VPlayer, ожидание конца, подгрузка; альбомы и группы как раньше', () => {
  const S = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name, x = 0, y = 0, op = 255, blend = 0) => c(231, [n, name, 0, 0, x, y, 100, 100, op, blend]);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const names = ['cg', 'cg2', 'ui_gauge', 'bg'];
  const movies = ['loop_a', 'mov_b', 'v1', 'v2'];
  const ctx = (extra = {}) => ({ names, has: (n) => names.includes(n), movies, movieSet: new Set(movies), audio: null, videoRel: (n) => `movies/${n}.webm`,
    outerRel: (p) => (p === 'img/pictures/o.webm' ? 'img/pictures/o.webm' : null), ...extra });
  const vids = (sc) => sc.filter((x) => x.k === 'vid').map((x) => x.v.map((v) => `${v.s}:${v.f.split('/').pop()}${v.loop ? 'L' : ''}`).join(','));

  // MZ: «подготовить» + картинка без имени — ролик, а не картинка; кадров с пустым именем нет, петля в альбомы идёт как раньше
  const mz = S.runList([c(357, ['MoviePicture', 'PREPARE', '', { fileName: 'loop_a', loop: 'true', volume: '60' }]), show(5, ''), ...line('a')], [], ctx());
  assert.deepStrictEqual(vids(mz.scenario), ['p5:loop_a.webmL']);
  assert.strictEqual(mz.scenario.find((x) => x.k === 'vid').v[0].vol, 60);
  assert.ok(mz.frames.every((f) => f.pics.every((p) => p.name !== '')), 'пустого имени в кадрах нет');
  assert.deepStrictEqual([...mz.movies], [['loop_a', true]]);
  // Без файла (имени нет в movies/) слоя нет
  assert.deepStrictEqual(vids(S.runList([c(357, ['MoviePicture', 'PREPARE', '', { fileName: 'nope', loop: 'false' }]), show(5, ''), ...line('a')], [], ctx()).scenario), []);

  // MV: картинка с именем ролик не берёт (он ждёт картинку без имени); петля, ожидание, стереть. Имя для альбомов-петель
  // берёт картинка «cg», как раньше; такая картинка «» по-прежнему делает событие группой
  const mv = S.runList([c(356, ['MP_SET_MOVIE loop_a on']), show(9, 'cg'), show(3, ''), c(356, ['MP_SET_LOOP 3 on']), ...line('a'), c(356, ['MP_SET_WAIT 3']), c(235, [3]), ...line('b')], [], ctx());
  assert.deepStrictEqual(vids(mv.scenario), ['p3:loop_a.webmL', '']);
  assert.ok(mv.scenario.some((x) => x.k === 'vwait' && x.s === 'p3'));
  assert.deepStrictEqual([...mv.movies], [['loop_a', false]]);
  // Петлю включают после реплики и движения картинки — имя ролика у неё всё ещё есть
  const late = S.runList([c(356, ['MP_SET_MOVIE loop_a on']), show(3, ''), ...line('a'), c(232, [3, 0, 0, 0, 0, 0, 100, 100, 255, 0, 20, true]), c(356, ['MP_SET_LOOP 3 on']), ...line('b')], [], ctx());
  assert.deepStrictEqual([...late.movies], [['loop_a', true]]);
  // Картинка «» под ролик, на которую встало имя из MP_SET_MOVIE, — blank: событие остаётся группой, как с картинкой «»
  const blank = S.runList([show(1, 'cg'), c(356, ['MP_SET_MOVIE loop_a']), show(3, ''), ...line('y')], [], ctx());
  assert.strictEqual(blank.blank, true);
  assert.ok(blank.frames.every((f) => f.pics.every((p) => p.name !== '')));
  const src = [{ id: 'ce1', name: 'A', where: '', list: [show(1, 'cg'), ...line('x'), c(356, ['MP_SET_MOVIE loop_a']), show(3, ''), ...line('y')] }];
  const g = S.analyze(src, [], (n) => (n === 'cg' ? 'cg' : null), () => false, names, movies, () => false, null, { video: { videoRel: (m) => `movies/${m}.webm` } });
  assert.strictEqual(g.groups.length, 1, 'группа — как с картинкой «»');

  // «Показать видео» (261): на весь экран и ждём; с MovieManager (свой command261) ничего не пишем
  const p261 = S.runList([...line('a'), c(261, ['mov_b']), ...line('b')], [], ctx());
  assert.deepStrictEqual(vids(p261.scenario), ['m:mov_b.webm', '']);
  assert.ok(p261.scenario.some((x) => x.k === 'vwait' && x.s === 'm'));
  assert.deepStrictEqual(p261.scenario.find((x) => x.k === 'vid').v[0], { s: 'm', f: 'movies/mov_b.webm', loop: false, fit: true, top: true, own: true });
  assert.ok(!S.runList([...line('a'), c(261, ['mov_b']), ...line('b')], [], ctx({ movieManager: true })).scenario.some((x) => x.k === 'vid' || x.k === 'vwait'));

  // PKD_VPlayer: скрипт и команда MZ, на карте — нет, цепочка конца, удаление в обеих формах
  const pkd = S.runList([c(355, ['ShowVAnimOnSpriteset(5,"v1",60,90,false)']), c(355, ['SetEndScriptToVAnim(5, "ShowVAnimOnSpriteset(5, \'v2\', 60, 90, true)", false)']), ...line('a'),
    c(357, ['PKD_VPlayer', 'ShowVAnim', '', { id: 'loop_a', order: 'Screen, below windows', x: '0', y: '0', isLoop: 'true' }]),
    c(357, ['PKD_VPlayer', 'ShowVAnim', '', { id: 'mov_b', order: 'Map, below Events', x: '3', y: '4', isLoop: 'true' }]), ...line('b'),
    c(355, ['DeleteVAnim(5)']), c(357, ['PKD_VPlayer', 'DeleteVAnim', '', { id: 'loop_a' }]), ...line('c')], [], ctx());
  assert.deepStrictEqual(vids(pkd.scenario), ['v5:v1.webm', 'v5:v1.webm,vloop_a:loop_a.webmL', '']);
  const v5 = pkd.scenario.find((x) => x.k === 'vid').v[0];
  assert.deepStrictEqual([v5.x, v5.y, v5.keep, v5.nx && v5.nx.f], [60, 90, true, 'movies/v2.webm']);

  // Петля, заданная непонятным значением, — петля (как без аргумента); только явное false — один раз
  const lp = (arg) => S.runList([c(355, [`ShowVAnimOnSpriteset(5,"v1",0,0${arg})`]), ...line('a')], [], ctx()).scenario.find((x) => x.k === 'vid').v[0];
  assert.deepStrictEqual([lp(',$gameVariables.value(9)').loop, lp(',false').loop, lp('').loop], [true, false, true]);
  // Подгрузка (MP_SET_LIMIT ≤ 10) — не показ и не ожидание; без неё — ролик и ожидание его конца
  const pre = S.runList([c(356, ['MP_SET_OUTER_MOVIE img/pictures/o.webm']), show(11, ''), c(356, ['MP_SET_LIMIT 11 3']), c(111, [12, '$gameScreen.picture(11).isVideoEnd();']), c(235, [11], 1), c(0, [], 1), c(412),
    c(356, ['MP_SET_OUTER_MOVIE img/pictures/o.webm']), show(21, ''), ...line('a'), c(111, [12, '$gameScreen.picture(21).isVideoEnd();']), c(0, [], 1), c(412), ...line('b')], [], ctx());
  assert.deepStrictEqual(vids(pre.scenario), ['p21:o.webm']);
  assert.deepStrictEqual(pre.scenario.filter((x) => x.k === 'vwait').map((x) => x.s), ['p21']);
  // Прозрачность ноль — не рисуется; смешивание берётся из 231 (p[9])
  const blend = S.runList([c(357, ['MoviePicture', 'PREPARE', '', { fileName: 'loop_a', loop: 'true' }]), show(5, '', 0, 0, 0), c(230, [5]), ...line('a')], [], ctx());
  assert.deepStrictEqual(vids(blend.scenario), []);
  const add = S.runList([c(357, ['MoviePicture', 'PREPARE', '', { fileName: 'loop_a', loop: 'true' }]), show(5, '', 0, 0, 255, 1), ...line('a')], [], ctx());
  assert.strictEqual(add.scenario.find((x) => x.k === 'vid').v[0].b, 1);

  // Шаги роликов на своём счёте: реплики не вытесняются
  const many = [];
  for (let i = 0; i < 500; i++) many.push(c(355, [`ShowVAnim(${i % 3},"${i % 2 ? 'v1' : 'v2'}",0,0,true)`]), ...line(`l${i}`));
  const heavy = S.runList(many, [], ctx());
  assert.strictEqual(heavy.scenario.filter((x) => x.k === 'say').length, 500, 'все реплики на месте');
  assert.ok(heavy.scenario.filter((x) => x.k === 'vid').length <= 400);
});

test('галерея: сценарий сцены — видимость роликов (scriptOf): CG выше прячет, интерфейс не прячет, картинку под роликом убирают и возвращают; без роликов — как раньше', () => {
  const { scriptOf, fades, blinks } = require('../src/services/galleryScenes.js');
  const info = (nm) => (nm === 'cg' || nm === 'cg2' ? { kind: 'cg', uses: 1 } : nm === 'ui_gauge' ? { kind: 'other', uses: 9 } : nm === 'eff' ? { kind: 'layer', uses: 1 } : null);
  const P = (n, name, x = 0) => ({ n, name, x, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const V = (s) => ({ s, f: 'movies/loop_a.webm', loop: true });
  const sh = (out) => out.script.map((x) => (x.k === 'pic' ? (x.item ? `P(${x.item.name || x.item.layers.map((l) => l.name).join('+')})${x.at ? '@' : ''}` : 'P-') : x.k === 'vid' ? `V[${x.v.map((v) => v.s).join(',')}]` : x.k[0])).join(' ');
  // Ролик 3 над CG 2: виден; CG 4 поверх прячет его; интерфейс 9 (не в склейке) не прячет; CG стёрли — убрать картинку; ролик ушёл — прежняя CG
  const steps = [{ k: 'pics', pics: [P(2, 'cg')] }, { k: 'vid', v: [V('p3')] }, { k: 'say', l: ['a'] },
    { k: 'pics', pics: [P(2, 'cg'), P(4, 'cg2')] }, { k: 'say', l: ['b'] },
    { k: 'pics', pics: [P(2, 'cg'), P(9, 'ui_gauge')] }, { k: 'say', l: ['c'] },
    { k: 'pics', pics: [] }, { k: 'say', l: ['d'] }, { k: 'vid', v: [] }, { k: 'say', l: ['e'] }];
  assert.strictEqual(sh(scriptOf(steps, info, false)), 'P(cg)@ V[p3] s P(cg2) V[] s P(cg)@ V[p3] s P- s V[] P(cg) g s');
  // Слой эффекта 5 над роликом 3 — часть склейки: ролик в игре под ним, не виден
  const eff = scriptOf([{ k: 'pics', pics: [P(2, 'cg'), P(5, 'eff')] }, { k: 'vid', v: [V('p3')] }, { k: 'say', l: ['a'] }], info, false);
  assert.ok(!eff.script.some((x) => x.k === 'vid' && x.v.length));
  // Картинка показана раньше (реплика между), ролик включился позже: целая картинка получает место вторым шагом
  assert.strictEqual(sh(scriptOf([{ k: 'pics', pics: [P(2, 'cg')] }, { k: 'say', l: ['a'] }, { k: 'vid', v: [V('p3')] }, { k: 'say', l: ['b'] }], info, false)), 'P(cg) s P(cg)@ V[p3] s');
  // Ролик появился и ушёл без реплики, звука и ожидания между — мелькания нет; с ожиданием — остаётся
  const kinds = (st) => st.map((x) => x.k + (x.k === 'vid' ? x.v.length : '')).join(' ');
  assert.strictEqual(kinds(blinks([{ k: 'pic', i: -1 }, { k: 'vid', v: [{ s: 'p3' }] }, { k: 'vid', v: [] }, { k: 'pic', i: 0 }, { k: 'say' }])), 'pic vid0 pic say');
  assert.strictEqual(kinds(blinks([{ k: 'vid', v: [{ s: 'p3' }] }, { k: 'vwait', s: 'p3' }, { k: 'vid', v: [] }, { k: 'say' }])), 'vid1 vwait vid0 say');
  // Только ролик и реплики: сценарий есть, пустой экран — «убрать картинку» не нужна, пока ничего не было показано
  assert.strictEqual(sh(scriptOf([{ k: 'vid', v: [V('v1')] }, { k: 'say', l: ['a'] }], info, false)), 'V[v1] s');
  assert.deepStrictEqual(scriptOf([{ k: 'say', l: ['a'] }], info, false), {});
  // Без шагов vid — слово в слово как раньше
  const plain = [{ k: 'pics', pics: [P(2, 'cg')] }, { k: 'say', l: ['a'] }, { k: 'pics', pics: [P(2, 'cg'), P(4, 'cg2')] }, { k: 'say', l: ['b'] }];
  assert.deepStrictEqual(scriptOf(plain, info, false), { script: [{ k: 'pic', item: { name: 'cg' } }, { k: 'say', l: ['a'] }, { k: 'pic', item: { name: 'cg2' } }, { k: 'say', l: ['b'] }] });
  // Смена роликов под чёрным — смена картинки: пара затемнения с репликами и сменой ролика остаётся
  const under = fades([{ k: 'pic', i: 0 }, { k: 'fx', t: 'fade', o: 1, n: 24 }, { k: 'vid', v: [{ s: 'p3', i: 0 }] }, { k: 'say' }, { k: 'fx', t: 'fade', o: 0, n: 24 }, { k: 'say' }]);
  assert.strictEqual(under.filter((x) => x.k === 'fx').length, 2);
});

test('галерея: сценарий сцены — ролик в сборке: слой в сценарии, картинка не по размеру экрана — склейкой, запись пишет videos и parts; тип MP4 под именем .webm', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-video-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.mkdir(path.join(game, 'movies'), { recursive: true });
  // Три картинки в трёх папках — три альбома по имени, а сцену из событий собирает событие
  const pic = (name, color, size = '816x624') => {
    fs.mkdirSync(path.dirname(path.join(game, 'img', 'pictures', `${name}.png`)), { recursive: true });
    return spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${size}`, '-vf', 'noise=alls=100:allf=t', '-frames:v', '1', path.join(game, 'img', 'pictures', `${name}.png`)]);
  };
  pic('s1/cg1', 'red'); pic('s2/cg2', 'purple'); pic('s3/wide', 'gray', '1500x900');
  // Ролик: 2-секундный WebM (петля не короче 2 секунд — «Видео», не анимация сцены не важно), второй — MP4 под именем .webm
  const clip = (name, args) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=64x64:d=1:r=10', ...args, path.join(game, 'movies', name)]);
  assert.strictEqual(clip('clipa.webm', ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p']).status, 0);
  assert.strictEqual(clip('clipb.mp4', ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']).status, 0);
  await fsp.copyFile(path.join(game, 'movies', 'clipb.mp4'), path.join(game, 'movies', 'clipc.webm'));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const prep = (f) => c(357, ['MoviePicture', 'PREPARE', '', { fileName: f, loop: 'true', volume: '100', autoplay: 'true' }]);
  // Две CG; на второй играет ролик (картинка 1500×900 — не по размеру экрана: склейка из одного слоя); потом ролик ушёл
  const events = [show(1, 's1/cg1'), ...line('one'), show(1, 's3/wide'), ...line('two'), prep('clipa'), show(4, ''), ...line('three'), c(235, [4]), ...line('four'), show(1, 's2/cg2'), ...line('five'), c(0)];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Сцена', list: events }]));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const album = index.albums.find((a) => a.script && a.key.startsWith('events/'));
  assert.ok(album, JSON.stringify(index.albums.map((a) => [a.key, a.script, a.files])));
  const scene = await svc.scene('G', album.key);
  assert.deepStrictEqual(scene.screen, index.screen);
  const kinds = scene.steps.map((x) => (x.k === 'vid' ? `vid:${x.v.map((v) => v.f).join(',')}` : x.k === 'pic' ? `pic:${scene.files[x.i]?.startsWith('@cg/') ? 'cg+' : scene.files[x.i]}` : x.k));
  assert.deepStrictEqual(kinds, ['pic:img/pictures/s1/cg1.png', 'say', 'pic:img/pictures/s3/wide.png', 'say', 'pic:cg+', 'vid:movies/clipa.webm', 'say', 'vid:', 'say', 'pic:img/pictures/s2/cg2.png', 'say']);
  const vid = scene.steps.find((x) => x.k === 'vid' && x.v.length).v[0];
  assert.deepStrictEqual([vid.s, vid.loop, vid.x, vid.y], ['p4', true, 0, 0]);
  assert.ok(!vid.a, 'без прозрачности');
  // Ролик читается из оглавления, тип — по содержимому
  assert.strictEqual((await svc.video('G', 'movies/clipa.webm')).type, 'video/webm');
  const mp4 = index.albums.flatMap((a) => a.files).find((f) => f.startsWith('movies/clipc'));
  if (mp4) assert.strictEqual((await svc.video('G', mp4)).type, 'video/mp4');
  // Альбомы те же, что без ролика: тот же набор ключей и файлов
  const plain = events.filter((x) => !(x.code === 357 || (x.code === 231 && x.parameters[1] === '') || x.code === 235));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Сцена', list: plain }]));
  svc.forget('G');
  const quiet2 = t.mock.method(console, 'log', () => {});
  const again = await svc.runBuild('G', { done: 0, total: 0 });
  quiet2.mock.restore();
  const shape = (ix) => ix.albums.filter((a) => a.kind === 'cg').map((a) => [a.key, a.files.filter((f) => !f.startsWith('@cg/'))]);
  assert.deepStrictEqual(shape(index), shape(again), 'ролик в сценарии альбомов не меняет');
});

test('галерея: сценарий сцены — запись: убрать картинку (−1), ролики номерами с вложенным следующим, прозрачный a, файлы вне альбомов — в parts; сцена из одного ролика и реплик пишется', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-wvid-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G', 'movies'), { recursive: true });
  await fsp.writeFile(path.join(root, 'G', 'movies', 'al.webm'), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0x53, 0xc0, 0x81, 0x01, 0, 0]));
  await fsp.writeFile(path.join(root, 'G', 'movies', 'plain.webm'), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0]));
  const write = async (raw) => {
    const index = { builtAt: 9, albums: [{ key: 'events/0/Сцена', kind: 'cg', files: ['a.png', 'b.png'] }], parts: [] };
    await svc.writeScripts('G', path.join(root, 'G'), index, new Map([['events/0/Сцена', raw]]));
    if (!index.scripts) return { index, out: null };
    return { index, out: JSON.parse(await fsp.readFile(svc.scriptPath('G', index.scripts, 'events/0/Сцена'), 'utf8')) };
  };
  const say = { k: 'say', l: ['hi'] };
  const { index, out } = await write([{ k: 'pic', f: 'a.png' }, { k: 'pic', none: true }, { k: 'pic', none: true }, { k: 'vid', v: [{ s: 'p3', f: 'movies/al.webm', loop: true, x: 0, y: 0 }, { s: 'v1', f: 'movies/plain.webm', loop: false, x: 5, y: 6, keep: true, nx: { f: 'movies/al.webm', loop: true, x: 5, y: 6 } }] }, say, { k: 'vwait', s: 'p3' }, { k: 'vid', v: [] }, say]);
  assert.deepStrictEqual(out.videos, ['movies/al.webm', 'movies/plain.webm']);
  assert.deepStrictEqual(out.steps.map((x) => x.k === 'pic' ? `pic${x.i}` : x.k), ['pic0', 'pic-1', 'vid', 'say', 'vwait', 'vid', 'say'], 'убрать картинку — один раз подряд');
  assert.deepStrictEqual(out.steps[2].v, [{ s: 'p3', loop: true, x: 0, y: 0, i: 0, a: true }, { s: 'v1', loop: false, x: 5, y: 6, keep: true, i: 1, nx: { loop: true, x: 5, y: 6, i: 0 } }]);
  assert.deepStrictEqual(index.parts.sort(), ['movies/al.webm', 'movies/plain.webm'], 'ролики вне альбомов читаются через parts');
  assert.strictEqual(index.albums[0].script, true);
  // Только ролик и реплики (картинки нет совсем) — сценарий пишется; без ролика и картинки — нет
  assert.ok((await write([{ k: 'vid', v: [{ s: 'v1', f: 'movies/plain.webm', loop: true, x: 0, y: 0 }] }, say])).out);
  assert.strictEqual((await write([{ k: 'pic', none: true }, say])).out, null);
});

test('галерея: сцены из одних роликов (analyze.vscenes) — три реплики под своим роликом; «стоит персонаж», тестовая карта, чужой ролик и две реплики — не сцены; источники только с роликами групп не меняют', () => {
  const S = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const prep = (f) => c(357, ['MoviePicture', 'PREPARE', '', { fileName: f, loop: 'true' }]);
  const names = ['cg'];
  const movies = ['loop_a', 'loop_b', 'npc_idle'];
  const opts = { video: { videoRel: (m) => `movies/${m}.webm` } };
  const run = (sources, ces = []) => S.analyze(sources, ces, (n) => (n === 'cg' ? 'cg' : null), () => false, names, movies, () => false, null, opts);
  const ev = (id, f, lines, extra = {}) => ({ id, name: `Сцена ${id}`, where: 'Город', list: [prep(f), c(231, [5, '', 0, 0, 0, 0, 100, 100, 255, 0]), ...lines.flatMap(line)], ...extra });
  const three = ['а', 'б', 'в'];

  // Свой ролик и три реплики под ним — сцена; название — из имени события, первая страница событий карты
  const ok = run([ev('m1e5p0', 'loop_a', three)]);
  assert.strictEqual(ok.vscenes.length, 1);
  assert.deepStrictEqual([ok.vscenes[0].id, ok.vscenes[0].title, ok.vscenes[0].own, ok.vscenes[0].lines, ok.vscenes[0].core.length, ok.vscenes[0].named], ['m1e5p0', 'Сцена m1e5p0', ['movies/loop_a.webm'], 3, 3, true]);
  assert.ok(ok.vscenes[0].script.some((x) => x.k === 'vid' && x.v[0].own), 'в сценарии ролик помечен «свой»');
  // Две реплики — мало; «стоит персонаж» (имя) — не сцена; тестовая карта — не сцена
  assert.strictEqual(run([ev('m1e5p0', 'loop_a', ['а', 'б'])]).vscenes.length, 0);
  assert.strictEqual(run([ev('m1e5p0', 'npc_idle', three)]).vscenes.length, 0);
  assert.strictEqual(run([ev('m1e5p0', 'loop_a', three, { where: 'テスト' })]).vscenes.length, 0);
  // Тот же ролик на трёх страницах одного события карты — персонаж стоит; на двух — ещё сцена
  assert.strictEqual(run([0, 1, 2].map((i) => ev(`m1e5p${i}`, 'loop_a', three))).vscenes.length, 0);
  assert.strictEqual(run([0, 1].map((i) => ev(`m1e5p${i}`, 'loop_a', three))).vscenes.length, 2);
  // Ролик, который включило общее событие, — не «свой»: сцены нет; само общее событие — сцена
  const ces = [null, { id: 1, name: 'Ролик', list: [prep('loop_b'), c(231, [5, '', 0, 0, 0, 0, 100, 100, 255, 0]), ...three.flatMap(line)] }];
  assert.strictEqual(run([{ id: 'm1e6p0', name: 'Вызов', where: 'Город', list: [c(117, [1]), ...three.flatMap(line)] }], ces).vscenes.length, 0);
  assert.deepStrictEqual(run([{ id: 'ce1', name: 'Ролик', where: '', list: ces[1].list }], ces).vscenes.map((x) => x.id), ['ce1']);

  // Источник только с роликами (PKD, без картинок и 231) — гость, но группы, клипы, «общие» картинки и петли те же, что без него
  const pkd = { id: 'ce9', name: 'Только ролик', where: '', vonly: true, list: [c(355, ['ShowVAnim(5,"loop_a",0,0,true)']), ...three.flatMap(line)] };
  const base = [{ id: 'ce2', name: 'Картинки', where: '', list: [c(231, [1, 'cg', 0, 0, 0, 0, 100, 100, 255, 0]), ...line('x'), c(231, [2, 'cg', 0, 0, 0, 0, 100, 100, 255, 0]), ...line('y')] }];
  const without = run(base);
  const withPkd = run([...base, pkd]);
  assert.deepStrictEqual(withPkd.vscenes.map((x) => [x.id, x.own]), [['ce9', ['movies/loop_a.webm']]]);
  const same = (r) => JSON.stringify([r.groups.map((g) => [g.id, g.title, g.names]), r.clips, [...r.uses], r.loops, [...r.shown], [...r.stills]]);
  assert.strictEqual(same(withPkd), same(without), 'группы, клипы и счёт картинок как без источника с одними роликами');
  assert.deepStrictEqual(without.vscenes, []);

  // videoScene сама: три реплики под своими роликами, чужой ролик и «не сцена» не считаются
  const vs = S.videoScene([{ k: 'vid', v: [{ f: 'movies/x.webm', own: true }, { f: 'movies/npc_idle.webm', own: true }] }, { k: 'say', l: ['1'] }, { k: 'say', l: ['2'] }, { k: 'vid', v: [{ f: 'movies/x.webm' }] }, { k: 'say', l: ['3'] }], (f) => !/npc/.test(f));
  assert.strictEqual(vs, null, 'после ухода «своего» ролика реплики не считаются: две');
  assert.deepStrictEqual(S.videoScene([{ k: 'vid', v: [{ f: 'movies/x.webm', own: true }] }, { k: 'say', l: ['1'] }, { k: 'say', l: ['2'] }, { k: 'say', l: ['3'] }], () => true).own, ['movies/x.webm']);
  // Игра со Spine: видео-сцена не проходит фильтр общих наборов и не получает box, поэтому шагов spine в ней нет
  const hero = 'img/spines/hero/hero.json';
  const spiny = { ...ev('m1e5p0', 'loop_a', three) };
  spiny.list = [c(355, ["CreateSAnim('h','hero',0,0)"]), c(355, ["SAnim('h').setAnimation('go', true)"]), ...spiny.list];
  const sa = S.analyze([spiny], [], (n) => (n === 'cg' ? 'cg' : null), () => false, names, movies, () => false, null, { ...opts, spine: { sets: [hero], sources: [] } });
  assert.strictEqual(sa.vscenes.length, 1);
  assert.ok(!sa.vscenes[0].script.some((x) => x.k === 'spine'), 'шагов spine в видео-сцене нет');
  assert.ok(sa.vscenes[0].script.some((x) => x.k === 'vid'), 'ролики на месте');
});

test('галерея: сцены-гости — одни ролики и реплики: гость альбома своего ролика, scene(n), копия из комнаты воспоминаний, сбой прохода и сборки сцен — альбомы те же', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-guests-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.mkdir(path.join(game, 'movies'), { recursive: true });
  // Картинок в игре нет — только ролики-петли (у игры с роликами и без картинок сцены строятся тоже); папка img нужна, чтобы игру нашли
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  const clip = (name) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:d=1:r=10', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', path.join(game, 'movies', name)]);
  assert.strictEqual(clip('loopa.webm').status, 0);
  assert.strictEqual(clip('loopb.webm').status, 0);
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const prep = (f, n) => [c(357, ['MoviePicture', 'PREPARE', '', { fileName: f, loop: 'true', volume: '100', autoplay: 'true' }]), c(231, [n, '', 0, 0, 0, 0, 100, 100, 255, 0])];
  const mk = (withLines) => {
    const L = (...xs) => (withLines ? xs.flatMap(line) : []);
    return [null,
      // Сцена А показывает оба ролика (альбом петель — по первому событию, где они встретились)
      { id: 1, name: 'Сцена А', list: [...prep('loopa', 4), ...L('a1', 'a2', 'a3'), c(235, [4]), ...prep('loopb', 5), ...L('a4', 'a5', 'a6'), c(0)] },
      // Сцена Б — только второй ролик
      { id: 2, name: 'Сцена Б', list: [...prep('loopb', 4), ...L('b1', 'b2', 'b3'), c(0)] },
      // Копия Б в комнате воспоминаний: вопрос перед теми же репликами, имя событие «EV003» — название у оригинала
      { id: 3, name: 'EV003', list: [...L('Посмотреть сцену?'), ...prep('loopb', 4), ...L('b1', 'b2', 'b3'), c(0)] }];
  };
  const write = async (withLines) => fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify(mk(withLines)));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const build = async () => {
    svc.forget('G');
    const q = t.mock.method(console, 'log', () => {});
    try { return await svc.runBuild('G', { done: 0, total: 0 }); } finally { q.mock.restore(); }
  };
  const shape = (ix) => JSON.stringify([ix.albums.map((a) => [a.key, a.kind, a.files, a.cover]), ix.counts]);

  // Без реплик гостей нет: это и есть основа для сравнения альбомов
  await write(false);
  const bare = await build();
  assert.ok(!bare.albums.some((a) => a.script || a.scenes));
  await write(true);
  const index = await build();
  assert.strictEqual(shape(index), shape(bare), 'альбомы, файлы, обложки и счёт — как без реплик');
  const host = index.albums.filter((a) => a.scenes);
  assert.strictEqual(host.length, 1, JSON.stringify(index.albums.map((a) => [a.key, a.script, a.scenes])));
  assert.ok(!index.albums.some((a) => a.kind === 'dialogue'), 'сцена из роликов — гость альбома, а не диалог');
  const a = host[0];
  assert.strictEqual(a.script, true);
  assert.ok(a.files.length >= 2 && a.files.every((f) => /loop[ab]/.test(f)), JSON.stringify(a.files));
  // Копия «EV003» слилась с оригиналом «Сцена Б»; порядок — как в игре; ролики сцены — номера файлов альбома
  assert.deepStrictEqual(a.scenes.map((x) => x.t), ['Сцена А', 'Сцена Б']);
  // Сводка у каждого гостя: реплики с текстом (шесть и три), ролик; картинок у сцен из одних роликов нет
  assert.deepStrictEqual(a.scenes.map((x) => x.sum), [{ l: 6, p: 0, f: 'a1', m: 1 }, { l: 3, p: 0, f: 'b1', m: 1 }]);
  const at = (rel) => a.files.findIndex((f) => f.includes(rel));
  assert.deepStrictEqual(a.scenes.map((x) => x.f), [[at('loopa'), at('loopb')], [at('loopb')]]);
  // scene(n): первая — по ключу, вторая — гость; чужие номера — нет сцены
  const s0 = await svc.scene('G', a.key);
  const s1 = await svc.scene('G', a.key, null, { n: 1 });
  assert.deepStrictEqual(s1.steps.filter((x) => x.k === 'say').map((x) => x.text), ['b1', 'b2', 'b3']);
  assert.deepStrictEqual(s0.steps.filter((x) => x.k === 'say').map((x) => x.text), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
  const v1 = s1.steps.find((x) => x.k === 'vid' && x.v.length).v[0];
  assert.ok(/loopb/.test(v1.f) && v1.loop && !('own' in v1), JSON.stringify(v1));
  assert.deepStrictEqual(s1.screen, index.screen);
  for (const n of [2, -1, 0.5, NaN, '1']) assert.strictEqual(await svc.scene('G', a.key, null, { n }), null, `n=${n}`);
  assert.deepStrictEqual((await svc.scene('G', a.key, null, null)).steps, s0.steps, 'старый вызов — сцена 0');
  // Языки сцен читают и гостей: слова гостя в списке «что перевести»
  const wanted = await svc.wantedLines('G', index);
  assert.ok(wanted.msgs.has('b1') && wanted.msgs.has('a1'));
  // У альбома без гостей сцена только одна
  assert.strictEqual(await svc.scene('G', 'нет такого', null, { n: 0 }), null);

  // Проход раздачи с ошибкой: гостей нет, альбомы те же
  const orig = svc.buildSceneAlbums.bind(svc);
  svc.buildSceneAlbums = async (...x) => { const r = await orig(...x); r.vscenes = [{ id: 'x', at: 0, core: [], own: ['movies/loopa.webm'] }]; return r; };
  const warn = t.mock.method(console, 'warn', () => {});
  const broken = await build();
  assert.ok(warn.mock.calls.some((x) => /сцены-гости не собрались/.test(String(x.arguments[0]))));
  warn.mock.restore();
  assert.strictEqual(shape(broken), shape(index));
  assert.ok(!broken.albums.some((x) => x.scenes), 'гостей нет');
  // Сбой посреди раздачи, когда настоящие гости уже посчитаны: не раздаём никого, ни одна сцена не числится розданной
  svc.buildSceneAlbums = async (...x) => { const r = await orig(...x); r.vscenes = [...r.vscenes, { id: 'z', at: 99999, core: [], own: ['movies/loopa.webm'], script: [], get title() { throw new Error('сбой посреди раздачи'); } }]; return r; };
  const warn3 = t.mock.method(console, 'warn', () => {});
  const middle = await build();
  assert.ok(warn3.mock.calls.some((x) => /сцены-гости не собрались: сбой посреди раздачи/.test(String(x.arguments[0]))));
  warn3.mock.restore();
  assert.strictEqual(shape(middle), shape(index));
  assert.ok(!middle.albums.some((x) => x.scenes), 'гостей нет, хотя часть уже была посчитана');
  // Сборка сцен из событий упала целиком: оглавление пишется, гостей нет
  svc.buildSceneAlbums = async () => { throw new Error('сбой'); };
  const warn2 = t.mock.method(console, 'warn', () => {});
  const down = await build();
  warn2.mock.restore();
  assert.ok(down.albums.length && !down.albums.some((x) => x.scenes));
  assert.ok(fs.existsSync(svc.indexPath('G')));
});

test('галерея: сцены с анимацией (analyze.ascenes) — анимация и пять реплик; четыре реплики, боевая анимация без реплик, тестовая карта и текст без анимации — не сцены; у группы — g.ascene', () => {
  const S = require('../src/services/galleryScenes.js');
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  const names = ['pa_00', 'pa_01', 'pa_02', 'pa_03'];
  const anim = (...ls) => [c(356, ['PA_INIT 4 6 連番 2']), c(231, [2, 'pa_00', 0, 0, 0, 0, 100, 100, 255, 0]), c(356, ['PA_START_LOOP 2 1']), ...ls.flatMap(line), c(235, [2])];
  // Кадры — не CG и не слои (картинок для группы нет): событие — одни кадры анимации
  const run = (sources, kind = 'portrait') => S.analyze(sources, [], () => kind, () => false, names, [], () => false, null, {});
  const ev = (id, list, extra = {}) => ({ id, name: `Сцена ${id}`, where: 'Город', list, ...extra });

  const ok = run([ev('ce1', anim('а', 'б', 'в', 'г', 'д'))]);
  assert.deepStrictEqual(ok.ascenes.map((x) => [x.id, x.title, x.lines, x.core.length, x.named]), [['ce1', 'Сцена ce1', 5, 5, true]]);
  assert.ok(ok.ascenes[0].script.some((x) => x.k === 'anim') && !ok.groups.length, 'сценарий с анимацией, группы нет');
  assert.strictEqual(S.ASCENE_LINES, 5);
  // Название гостя: вопрос «Продолжить?» и карта с этажом — не названия, берётся первая содержательная реплика
  const say = (t) => ({ k: 'say', l: [t] });
  assert.strictEqual(S.guestTitle('Мост через реку сейчас закрыт. Подождать？', [say('Мост через реку сейчас закрыт. Подождать？'), say('Старый форт')]), 'Старый форт');
  assert.strictEqual(S.guestTitle('Old Fortress - B1', [say('Old Fortress - B1'), say('Hello there')]), 'Hello there');
  assert.strictEqual(S.guestTitle('Старый форт', [say('другое')]), 'Старый форт', 'нормальное название не трогаем');
  assert.strictEqual(S.guestTitle('Что дальше?', [say('Что дальше?')]), 'Что дальше?', 'нет замены — остаётся как было');
  // Четыре реплики, боевая анимация без реплик, тестовая карта, реплики без анимации — не сцены
  assert.deepStrictEqual(run([ev('ce1', anim('а', 'б', 'в', 'г'))]).ascenes, []);
  assert.deepStrictEqual(run([ev('ce1', anim())]).ascenes, []);
  assert.deepStrictEqual(run([ev('m1e1p0', anim('а', 'б', 'в', 'г', 'д'), { where: 'テスト' })]).ascenes, []);
  assert.deepStrictEqual(run([ev('ce1', ['а', 'б', 'в', 'г', 'д'].flatMap(line))]).ascenes, []);
  // Пустые окна не в счёт: «\M[…]» без текста плеер пропускает
  assert.deepStrictEqual(run([ev('ce1', anim('\\M[1]', '\\M[2]', 'в', 'г', 'д'))]).ascenes, []);
  // Есть группа (картинки — CG): сцену несёт она, ascenes пуст
  const grouped = run([ev('ce1', anim('а', 'б', 'в', 'г', 'д'))], 'cg');
  assert.deepStrictEqual(grouped.ascenes, []);
  assert.deepStrictEqual(grouped.groups.map((g) => [g.id, g.ascene && g.ascene.lines]), [['ce1', 5]]);
  // Сцена из роликов — не сцена с анимацией: её ведёт свой проход (vscenes)
  assert.strictEqual(S.animScene([{ k: 'vid', v: [] }, ...['а', 'б', 'в', 'г', 'д'].map((s) => ({ k: 'say', l: [s] }))]), null);
  assert.strictEqual(S.animScene([{ k: 'anim', items: [{}, {}], par: true }, ...['а', 'б', 'в', 'г', 'д'].map((s) => ({ k: 'say', l: [s] }))]), null, 'петли страниц — не анимация сцены');
});

test('галерея: сцены с анимацией и позднее событие — гости альбома: анимация без своей сцены, клип без картинок, копия один раз, позднее событие у альбома раннего, по имени не дублируется', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-ascene-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.mkdir(path.join(game, 'js'), { recursive: true });
  await fsp.writeFile(path.join(game, 'js', 'plugins.js'), 'var $plugins = [{"name":"PictureAnimation","status":true,"description":"","parameters":{}}];\n');
  let uniq = 0;
  const png = (w = 816, h = 624, size = 200000) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.writeUInt32BE(++uniq, size - 4); return b; };
  const names = [...['pa', 'pb', 'pc', 'pd'].flatMap((p) => [0, 1, 2, 3].map((i) => `${p}_0${i}`)), 'cgA_1', 'cgA_2', 'cgA_3', 'cgB_1', 'cgB_2', 'cgB_3', 'cgC_1', 'cgC_2', 'cgC_3', 'byn_1', 'byn_2', 'byn_3'];
  // Кадры pa и pb — не на весь экран (не CG): у их событий нет группы, это события из одних кадров анимации
  for (const n of names) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), /^p[ab]_/.test(n) ? png(400, 600) : png());
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'lay_base.png'), png());
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'lay_cloth.png'), png(816, 624, 1000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (n, name) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const line = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
  // Анимация листа PictureAnimation: кадры pa_00…pa_03 крутятся под репликами
  const anim = (p, ...ls) => [c(356, ['PA_INIT 4 6 連番 2']), show(2, `${p}_00`), c(356, ['PA_START_LOOP 2 1']), ...ls.flatMap(line), c(235, [2])];
  const still = (...pairs) => pairs.flatMap(([n, s]) => [show(1, n), ...line(s)]);
  const ces = [null,
    // 1 — клип из одних кадров с четырьмя репликами; 2 — две реплики; 3 — боевая анимация без реплик
    { id: 1, name: 'АнимА', list: [...anim('pa', 'a1', 'a2', 'a3', 'a4', 'a5'), c(0)] },
    { id: 2, name: 'Короткая', list: [...anim('pb', 'b1', 'b2', 'b3', 'b4'), c(0)] },
    { id: 3, name: 'Бой', list: [...anim('pd'), c(0)] },
    // 4 — копия первой в комнате воспоминаний (вопрос перед теми же репликами); 5 — продолжение на тех же кадрах
    { id: 4, name: 'Копия', list: [...line('Посмотреть сцену?'), ...anim('pa', 'a1', 'a2', 'a3', 'a4', 'a5'), c(0)] },
    { id: 5, name: 'Продолжение', list: [...anim('pa', 'c1', 'c2', 'c3', 'c4', 'c5'), c(0)] },
    // 6 и 7 — одни и те же картинки, у позднего свои реплики: картинки достаются раннему
    { id: 6, name: 'Ранняя', list: [...still(['cgA_1', 'e1'], ['cgA_2', 'e2'], ['cgA_3', 'e3']), ...line('e4'), ...line('e5'), c(0)] },
    // ровно десять реплик — вторая сцена; у раннего альбома своя сцена есть
    { id: 7, name: 'Поздняя', list: [...still(['cgA_1', 'l1'], ['cgA_2', 'l2'], ['cgA_3', 'l3']), ...['l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10'].flatMap(line), c(0)] },
    // 11 и 12: у раннего события картинки есть, реплик нет — своей сцены у альбома нет, и позднее с десятью репликами гостем
    // не становится (иначе оно было бы единственной «сценой» альбома под чужим названием)
    { id: 11, name: 'РанняяТихая', list: [show(1, 'cgB_1'), c(230, [20]), show(1, 'cgB_2'), c(230, [20]), show(1, 'cgB_3'), c(230, [20]), c(0)] },
    { id: 12, name: 'ОпоздавшаяТихая', list: [...still(['cgB_1', 'q1'], ['cgB_2', 'q2'], ['cgB_3', 'q3']), ...['q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10'].flatMap(line), c(0)] },
    // 13 и 14: у раннего своя сцена, но в позднем девять реплик — на одну меньше предела, не вторая сцена
    { id: 13, name: 'РанняяС', list: [...still(['cgC_1', 'r1'], ['cgC_2', 'r2'], ['cgC_3', 'r3']), ...line('r4'), ...line('r5'), c(0)] },
    { id: 14, name: 'ОпоздавшаяКороткая', list: [...still(['cgC_1', 'w1'], ['cgC_2', 'w2'], ['cgC_3', 'w3']), ...['w4', 'w5', 'w6', 'w7', 'w8', 'w9'].flatMap(line), c(0)] },
    // 8 — картинки остаются в альбоме по имени, он и получает сценарий: гостем анимации сцена не становится
    { id: 8, name: 'ПоИмени', list: [...still(['byn_1', 'n1'], ['byn_2', 'n2'], ['byn_3', 'n3']), ...anim('pc', 'n4', 'n5', 'n6'), c(0)] },
    // 9 и 10 — у обоих одна и та же склейка (основа и прозрачный слой) и разные реплики: альбом из одной склейки — не повод
    // вешать на него второе событие, оно остаётся как было
    { id: 9, name: 'Склейка', list: [show(1, 'lay_base'), show(2, 'lay_cloth'), ...['s1', 's2', 's3', 's4', 's5'].flatMap(line), c(0)] },
    { id: 10, name: 'СклейкаДва', list: [show(1, 'lay_base'), show(2, 'lay_cloth'), ...['t1', 't2', 't3', 't4', 't5'].flatMap(line), c(0)] }];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify(ces));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const q = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  q.mock.restore();
  const by = (re) => index.albums.filter((a) => re.test(a.key));
  const says = async (key, n) => (await svc.scene('G', key, null, n === undefined ? null : { n })).steps.filter((x) => x.k === 'say').map((x) => x.text);

  // Клип из одних кадров + пять реплик: гость альбома анимации (картинок у события нет — своего сценария не было);
  // копия из комнаты воспоминаний слилась с оригиналом, продолжение на тех же кадрах — вторая сцена
  const [host] = by(/^scenes\/ce1\//);
  assert.ok(host && host.script && host.kind === 'animation', JSON.stringify(index.albums.map((a) => [a.key, a.script])));
  assert.deepStrictEqual(host.scenes.map((x) => [x.t, x.f, x.sum.l]), [['АнимА', [0, 1, 2, 3], 5], ['Продолжение', [0, 1, 2, 3], 5]]);
  assert.deepStrictEqual(await says(host.key), ['a1', 'a2', 'a3', 'a4', 'a5']);
  assert.deepStrictEqual(await says(host.key, 1), ['c1', 'c2', 'c3', 'c4', 'c5']);
  assert.strictEqual(await svc.scene('G', host.key, null, { n: 2 }), null);
  // Четыре реплики и боевая анимация без реплик остаются просто анимациями
  assert.ok(by(/^scenes\/ce2\//).every((a) => !a.script && !a.scenes), 'четыре реплики — не сцена');
  assert.ok(!index.albums.some((a) => a.files.some((f) => /pd_0/.test(f)) && (a.script || a.scenes)), 'боевая анимация без реплик — без сцены');
  // Позднее событие — вторая сцена альбома раннего; у него своя сцена первая, на любом файле
  const early = by(/^events\/\d+\/Ранняя$/);
  assert.strictEqual(early.length, 1);
  assert.deepStrictEqual(early[0].scenes.map((x) => [x.t, x.f, x.sum.l]), [['Ранняя', [0, 1, 2], 5], ['Поздняя', [0, 1, 2], 10]]);
  assert.deepStrictEqual(await says(early[0].key), ['e1', 'e2', 'e3', 'e4', 'e5']);
  assert.deepStrictEqual(await says(early[0].key, 1), ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10']);
  assert.ok(!index.albums.some((a) => a.kind === 'dialogue') && !by(/Поздняя/).length, 'позднее событие — гость, а не диалог и не потерянное');
  // Девять реплик или альбом-хозяин без своей сцены — не гость: ни сцены у хозяина, ни нового альбома
  const withC = by(/^events\/\d+\/РанняяС/);
  assert.ok(withC.length === 1 && withC[0].script && !withC[0].scenes, JSON.stringify(withC.map((a) => [a.key, a.scenes])));
  assert.ok(!index.albums.some((a) => a.scenes && a.scenes.some((x) => /Опоздавшая/.test(x.t))), 'девять реплик или хозяин без сцены — не гость');
  assert.ok(by(/РанняяТихая/).every((a) => !a.script && !a.scenes), 'у тихого хозяина своей сцены нет');
  const lay = by(/^events\/\d+\/Склейка/);
  assert.ok(lay.length === 1 && lay[0].script && !lay[0].scenes, JSON.stringify(lay.map((a) => [a.key, a.files.length, a.scenes])));
  assert.ok(!by(/СклейкаДва/).length && !index.albums.some((a) => a.scenes && a.scenes.some((x) => x.t === 'СклейкаДва')), 'второе событие с той же склейкой — не гость');
  // Сценарий отдал альбому по имени — второй раз гостем анимации он не становится
  const byName = by(/^img\/pictures\/byn/);
  assert.ok(byName.length === 1 && byName[0].script && !byName[0].scenes, JSON.stringify(byName));
  assert.deepStrictEqual(await says(byName[0].key), ['n1', 'n2', 'n3', 'n4', 'n5', 'n6']);
  assert.ok(by(/^scenes\/ce8\//).every((a) => !a.script && !a.scenes), 'по имени и гостем — дубль');
  // Языки и «что перевести» читают гостей с анимацией и позднего события
  const wanted = await svc.wantedLines('G', index);
  assert.ok(wanted.msgs.has('c1') && wanted.msgs.has('l1') && wanted.msgs.has('e1'));
});

test('галерея: сцены TS_ADVsystem — макросы сценария в команды RPG Maker (toCommands)', () => {
  const adv = require('../src/services/galleryAdv.js');
  const screen = { w: 1024, h: 768 };
  const codes = (l) => l.map((c) => `${c.code}:${JSON.stringify(c.parameters)}`);
  const full = { ev01: [1024, 768], ev01a: [1024, 768] };
  const size = (n) => (full[n] ? { w: full[n][0], h: full[n][1] } : null);
  // Реплика с голосом и строкой «\n», рассказ с \CL, звук, вспышка, тряска, дыхание BGV (буфер BGS и 50 кадров), пауза,
  // CG и «стереть», затемнение парой; стоячие портреты, комментарии, метки и всё после @end — ничего
  const text = ['@bgm f=m_002', '@bgf bg=ev01 t=300', '[Dragon:/lin0003]  Hmm.\\nSecond row', ' \\CL Narration', '@se f=chime4 pitch=60',
    '@flash col=215,126,171,150 t=1000 wt=0', '@qk wt=0', '@bgv f=Handwork', '@bgv', '@wait t=500', '@ev f=ev01a', '@ev', '@bs', '@bs f=Est@Normal',
    '@move f=Run x=1', ';c', '*label', '@fade type=out t=500', '[Lan] dark', '@fade type=in t=500 wt=0', '@end', 'after end'].join('\n');
  assert.deepStrictEqual(codes(adv.toCommands(text, screen, size)), [
    '241:[{"name":"m_002","volume":90,"pitch":100,"pan":0}]',
    '224:[[255,255,255,255],18,false]',
    '231:[15,"ev01",0,0,0,0,100,100,255,0]',
    '355:["AudioManager.playVoice({\\"name\\":\\"lin0003\\",\\"volume\\":90,\\"pitch\\":100,\\"pan\\":0})"]',
    '101:["",0,0,2,"Dragon"]', '401:["Hmm."]', '401:["Second row"]',
    '101:["",0,0,2,""]', '401:["Narration"]',
    '250:[{"name":"chime4","volume":90,"pitch":60,"pan":0}]',
    '224:[[215,126,171,150],60,false]',
    '225:[5,5,9,false]',
    '245:[{"name":"Handwork","volume":90,"pitch":100,"pan":0}]', '230:[50]',
    '246:[1]',
    '230:[30]',
    '231:[15,"ev01a",0,0,0,0,100,100,255,0]',
    '235:[15]',
    '355:["$gameScreen.startFadeOut(30)"]', '230:[30]',
    '101:["",0,0,2,"Lan"]', '401:["dark"]',
    '355:["$gameScreen.startFadeIn(30)"]',
  ]);
  // Картинки: размер известен — левым верхним углом (CG на весь экран — целая), неизвестен — серединой (origin 1);
  // вариант «_v»; «@bs» стирает всё, кроме врезки 75; лист-анимация с выключенной анимацией — CG без «a_»
  const sizes = { ev01: [1024, 768], ev12: [1024, 764], cut: [400, 300], ev05: [1024, 768], ev07: [1024, 768] };
  const size2 = (n) => (sizes[n] ? { w: sizes[n][0], h: sizes[n][1] } : null);
  const exists = (n) => !!sizes[n] || n === 'x_v';
  assert.deepStrictEqual(codes(adv.toCommands(['@ev f=ev12', '@ev f=cut x=-100', '@ev f=nosuch', '@ev f=x v=1', '@ev2 f=ev07', '@bs', '@ev2',
    '@ev_anime f=a_ev05 sx=4 sy=1', '@ev_anime f=a_zz sx=4 sy=1', '@ev del=1 f=ev0', '@bg f=ev01', '@ev f=x'].join('\n'), screen, size2, exists)), [
    '231:[15,"ev12",0,0,0,2,100,100,255,0]',
    '231:[15,"cut",0,0,212,234,100,100,255,0]',
    '231:[15,"nosuch",1,0,512,384,100,100,255,0]',
    '231:[15,"x_v",1,0,512,384,100,100,255,0]',
    '231:[75,"ev07",0,0,0,0,100,100,255,0]',
    '235:[15]',
    '235:[75]',
    '231:[15,"ev05",0,0,0,0,100,100,255,0]',
    '235:[15]',
    '231:[1,"ev01",0,0,0,0,100,100,255,0]',
    '231:[15,"x",1,0,512,384,100,100,255,0]',
  ]);
  // Макросы, которые плагин разворачивает сам (macroChange): @fin и @rps_ex
  assert.deepStrictEqual(codes(adv.toCommands('@ev f=ev01\n@fin bg=ev05 se=pon\n@rps_ex', screen, size2, exists)), [
    '231:[15,"ev01",0,0,0,0,100,100,255,0]',
    '246:[1]', '224:[[255,255,255,255],18,true]', '224:[[255,255,255,255],18,true]', '224:[[255,255,255,255],60,false]',
    '231:[15,"ev05",0,0,0,0,100,100,255,0]', '250:[{"name":"pon","volume":90,"pitch":100,"pan":0}]',
    '355:["$gameScreen.startFadeOut(60)"]', '230:[60]', '246:[1]', '242:[1]', '235:[15]', '230:[60]', '355:["$gameScreen.startFadeIn(60)"]', '230:[60]',
  ]);
});

test('галерея: сцены TS_ADVsystem — файл читается по содержимому, ссылки AdvLoad, id с расширением, файл сценария не делает CG события общей', async (t) => {
  const adv = require('../src/services/galleryAdv.js');
  const scenes = require('../src/services/galleryScenes.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-adv-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'js'));
  // Папка с большой буквы — тоже она
  await fsp.mkdir(path.join(root, 'Scenario'));
  const plug = (on, decode) => fsp.writeFile(path.join(root, 'js', 'plugins.js'),
    `var $plugins =\n${JSON.stringify([{ name: 'TS_ADVsystem', status: on, parameters: {} }, { name: 'TS_Decode', status: true, parameters: { Decode: decode, Key: '255' } }])};\n`);
  // Шифр — по знаку UTF-16: эмодзи (два знака) переживает его целым
  const text = '@ev f=ev01\n[Нэми:/v1] 日本語 😀 text\n';
  await fsp.writeFile(path.join(root, 'Scenario', 'kp01.sl'), adv.xor(text, 255), 'utf8');
  await fsp.writeFile(path.join(root, 'Scenario', 'plain.txt'), text, 'utf8');
  await fsp.writeFile(path.join(root, 'Scenario', 'both.txt'), '@ev f=from_txt\n', 'utf8');
  await fsp.writeFile(path.join(root, 'Scenario', 'both.sl'), adv.xor('@ev f=from_sl\n', 255), 'utf8');
  await fsp.writeFile(path.join(root, 'Scenario', 'junk.txt'), 'just text\nno macros\n', 'utf8');
  await plug(true, 'true');
  let cfg = await adv.config(root);
  assert.strictEqual((await cfg.read('KP01')).text, text, 'зашифрованный .sl при Decode: true; имя без учёта регистра');
  assert.strictEqual((await cfg.read('plain')).text, text, 'обычный .txt при Decode: true (Clockwork Vale) — как есть');
  assert.deepStrictEqual(await cfg.read('both'), { file: 'both.txt', text: '@ev f=from_txt\n' }, '.txt раньше .sl, как в rpg-fixes');
  assert.strictEqual(await cfg.read('junk'), null, 'ни одной строки-макроса ни так, ни после шифра — не сценарий');
  assert.strictEqual(await cfg.read('missing'), null);
  await plug(true, 'false');
  cfg = await adv.config(root);
  assert.strictEqual((await cfg.read('kp01')).text, text, 'Decode: false, а файл зашифрован — читается');
  await plug(false, 'true');
  assert.strictEqual(await adv.config(root), null, 'плагин выключен — ничего не читаем');
  // Ссылки: только «AdvLoad имя»; одна строка-макрос, имя из переменной и другие команды плагина — не сцена
  const refs = adv.refs([{ code: 356, parameters: ['AdvLoad kp01'] }, { code: 356, parameters: ['AdvLoad macro @se f=a'] }, { code: 356, parameters: ['AdvLoad \\V[3]'] },
    { code: 356, parameters: ['AutMessageLoad x'] }, null], 'Комната', true, 'm1e1p0');
  assert.deepStrictEqual(refs, [{ file: 'kp01', where: 'Комната', map: true, id: 'm1e1p0' }]);
  // Файлы kp08 и kp13 с анимацией: id кончается расширением — «p08»/«p13» не принимаются за страницы события «adv:k»
  const screen = { w: 1024, h: 768 };
  const full = () => ({ w: 1024, h: 768 });
  const scen = (p) => [`@ev f=${p}`, '[A] start', ...[1, 2, 3].flatMap(() => [`@ev f=${p}a`, '@wait t=100', `@ev f=${p}b`, '@wait t=100', `@ev f=${p}c`, '@wait t=100']), '[A] end', `@ev f=${p}d`, '[A] after'].join('\n');
  const names = ['ev08', 'ev13'].flatMap((p) => ['', 'a', 'b', 'c', 'd'].map((s) => p + s));
  const two = [['kp08.txt', 'ev08'], ['kp13.sl', 'ev13']].map(([f, p]) => ({ id: `${adv.ADV_ID}${f}`, name: '', where: '', adv: true, list: adv.toCommands(scen(p), screen, full) }));
  const an = scenes.analyze(two, [], () => 'cg', () => false, names, [], () => false, null);
  assert.strictEqual(an.clips.length, 2);
  assert.strictEqual(new Set(an.clips.map((c) => c.id.replace(/p\d+$/, ''))).size, 2, 'две анимации — два альбома');
  // Событие показывает ev07, четыре файла сценария — ev07 и ev07a: ev07 не становится «общей» (CG_REUSE) из-за файлов
  const show = (n, name) => ({ code: 231, indent: 0, parameters: [n, name, 0, 0, 0, 0, 100, 100, 255, 0] });
  const ev = { id: 'm1e1p0', name: 'EV', where: 'Map', list: [show(1, 'ev08'), show(2, 'ev13'), { code: 0, indent: 0, parameters: [] }] };
  const many = [1, 2, 3, 4].map((i) => ({ id: `adv:f${i}.txt`, name: '', where: '', adv: true, list: adv.toCommands('@ev f=ev07\n[A] x\n@ev f=ev07a\n[A] y', screen, full) }));
  const u = scenes.analyze([ev, ...many], [], () => 'cg', () => false, names, [], () => false, null);
  assert.deepStrictEqual([u.uses.get('ev08'), u.uses.get('ev07a')], [1, 4]);
  // Без файлов сценария — тот же счёт, что был
  assert.deepStrictEqual([...scenes.analyze([ev], [], () => 'cg', () => false, names, [], () => false, null).uses], [['ev08', 1], ['ev13', 1]]);
});

// Игра с TS_ADVsystem для тестов сборки: сценарий kp01.sl (XOR 255) зовут общее событие, карта и тестовая карта;
// img/K_pictures — копия img/pictures байт в байт. shown — какие CG показывает сценарий; lines — свой текст сценария
async function advGame(root, { on = true, folder = true, shown = ['ev01', 'ev01a'], lines = null, extra = [] } = {}) {
  const game = path.join(root, 'G');
  await fsp.rm(game, { recursive: true, force: true });
  for (const d of ['data', 'js', 'img/pictures', 'img/K_pictures', 'audio/voice', 'audio/bgm']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w, h, size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, size - 4); return b; };
  for (const n of ['ev01', 'ev01a', 'ev01b']) {
    const b = png(816, 624, 200000);
    await fsp.writeFile(path.join(game, 'img/pictures', `${n}.png`), b);
    await fsp.writeFile(path.join(game, 'img/K_pictures', `${n}.png`), b);
  }
  for (const n of extra) await fsp.writeFile(path.join(game, 'img/pictures', `${n}.png`), png(816, 624, 200000));
  await fsp.writeFile(path.join(game, 'audio/voice/lin0003.ogg'), Buffer.alloc(2000, 1));
  await fsp.writeFile(path.join(game, 'audio/bgm/m_002.ogg'), Buffer.alloc(2000, 2));
  await fsp.writeFile(path.join(game, 'js/plugins.js'), `var $plugins =\n${JSON.stringify([{ name: 'TS_ADVsystem', status: on, parameters: {} }, { name: 'TS_Decode', status: true, parameters: { Decode: 'true', Key: '255' } }])};\n`);
  await fsp.writeFile(path.join(game, 'data/System.json'), JSON.stringify({ gameTitle: 'Fake', advanced: { screenWidth: 816, screenHeight: 624 } }));
  const call = { code: 356, indent: 0, parameters: ['AdvLoad kp01'] };
  const end = { code: 0, indent: 0, parameters: [] };
  await fsp.writeFile(path.join(game, 'data/CommonEvents.json'), JSON.stringify([null, { id: 1, name: '◇KP01', list: [call, end] }]));
  await fsp.writeFile(path.join(game, 'data/MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Room' }, { id: 2, name: 'TEST room' }]));
  const map = JSON.stringify({ events: [null, { id: 1, name: 'EV001', pages: [{ list: [call, end] }] }] });
  await fsp.writeFile(path.join(game, 'data/Map001.json'), map);
  await fsp.writeFile(path.join(game, 'data/Map002.json'), map);
  await fsp.writeFile(path.join(game, 'data/Troops.json'), '[null]');
  if (folder) {
    await fsp.mkdir(path.join(game, 'scenario'));
    const text = lines || ['@bgm f=m_002', `@bgf bg=${shown[0]} t=300`, '[Dragon:/lin0003]  Hmm.\\nSecond row', 'Narration one',
      ...shown.slice(1).flatMap((n, i) => [`@ev f=${n}`, `[Lan] Hyah ${i}`]), '[Lan] more', '@fade type=out t=500', 'In the dark', '@fade type=in t=500', '@end'];
    await fsp.writeFile(path.join(game, 'scenario', 'kp01.sl'), require('../src/services/galleryAdv.js').xor(text.join('\n'), 255), 'utf8');
  }
  return game;
}

test('галерея: сцены TS_ADVsystem — альбом сцены со сценарием, папка-копия уходит; без плагина и без папки — как раньше', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-adv-build-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const build = async (opts) => {
    await advGame(root, opts);
    await fsp.rm(path.join(root, '_media'), { recursive: true, force: true });
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    const quiet = t.mock.method(console, 'log', () => {});
    try { return { svc, index: await svc.runBuild('G', { done: 0, total: 0 }) }; } finally { quiet.mock.restore(); }
  };
  const shape = (ix) => ix.albums.map((a) => ({ key: a.key, kind: a.kind, files: a.files, script: !!a.script }));
  // Сценарий показывает 2 CG из 3: третья — его же (одна сцена), копии из img/K_pictures — только в parts. Без
  // правила папки-копии ev01b осталась бы в «img/K_pictures/ev»: CG 5 и два повтора
  const { svc, index } = await build();
  assert.deepStrictEqual(shape(index), [{ key: 'events/00000/Hmm.', kind: 'cg', files: ['img/pictures/ev01.png', 'img/pictures/ev01a.png', 'img/pictures/ev01b.png'], script: true }]);
  assert.strictEqual(index.counts.cg, 3);
  for (const n of ['ev01', 'ev01a', 'ev01b']) assert.ok(index.parts.includes(`img/K_pictures/${n}.png`), n);
  const scene = await svc.scene('G', 'events/00000/Hmm.');
  const brief = scene.steps.slice(0, 7).map((x) => (x.k === 'snd' ? `snd ${x.kind} ${x.f}` : x.k === 'fx' ? `fx ${x.t} ${x.n}` : x.k === 'pic' ? `pic ${x.i}` : x.k === 'say' ? `say ${x.who}|${x.text}` : x.k));
  assert.deepStrictEqual(brief, ['snd bgm audio/bgm/m_002.ogg', 'fx flash 18', 'snd voice audio/voice/lin0003.ogg', 'pic 0', 'say Dragon|Hmm.\nSecond row', 'say |Narration one', 'pic 1']);
  // Затемнение парой — шаги fx fade, реплика под ним есть
  assert.deepStrictEqual(scene.steps.filter((x) => x.k === 'fx' && x.t === 'fade').map((x) => x.o), [1, 0]);
  assert.ok(scene.steps.some((x) => x.k === 'say' && x.text === 'In the dark'));
  // Плагин выключен или папки нет — ничего нового: копия — по имени, как раньше
  const before = [{ key: 'img/K_pictures/ev', kind: 'cg', files: ['img/K_pictures/ev01.png', 'img/K_pictures/ev01a.png', 'img/K_pictures/ev01b.png'], script: false }];
  for (const opts of [{ on: false }, { folder: false }]) {
    const { index: plain } = await build(opts);
    assert.deepStrictEqual(shape(plain), before, JSON.stringify(opts));
    for (const n of ['ev01', 'ev01a', 'ev01b']) assert.ok(plain.parts.includes(`img/pictures/${n}.png`));
  }
});

test('галерея: сцены TS_ADVsystem — файл с выбором (@select) не забирает альбом по имени целиком; папка-копия без сцен и частичная копия — как раньше', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const adv = require('../src/services/galleryAdv.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-adv-rules-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const build = async (opts, more = async () => {}) => {
    const game = await advGame(root, opts);
    await more(game);
    await fsp.rm(path.join(root, '_media'), { recursive: true, force: true });
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    const quiet = t.mock.method(console, 'log', () => {});
    try { return await svc.runBuild('G', { done: 0, total: 0 }); } finally { quiet.mock.restore(); }
  };
  const shape = (ix) => ix.albums.filter((a) => a.kind === 'cg').map((a) => [a.key, a.files.map((f) => path.basename(f, '.png')), !!a.script]);
  // Линейный файл (реплик не меньше картинок) — одна сцена: и одиночки room/beach, и альбом по имени h01 — ей
  const scene = ['@bgf bg=room', '[A] one', '@ev f=beach', '[A] two', '@ev f=h01_1', '[A] three', '@ev f=h01_2', '[A] four', '@ev f=h01_3', '[A] five', '[A] six'];
  const linear = await build({ lines: scene, extra: ['room', 'beach', 'h01_1', 'h01_2', 'h01_3'] });
  assert.deepStrictEqual(shape(linear).filter(([k]) => !k.includes('K_pictures')), [['events/00000/one', ['room', 'beach', 'h01_1', 'h01_2', 'h01_3'], true]]);
  // Тот же файл с меню выбора — не linear: обычный фильтр, альбом по имени h01 остаётся сам по себе
  const branchy = await build({ lines: [...scene.slice(0, 2), '@select s1=a s2=b', ...scene.slice(2)], extra: ['room', 'beach', 'h01_1', 'h01_2', 'h01_3'] });
  assert.deepStrictEqual(shape(branchy).filter(([k]) => !k.includes('K_pictures')).map(([k, f]) => [k, f]), [['events/00000/one', ['room', 'beach']], ['img/pictures/h01', ['h01_1', 'h01_2', 'h01_3']]]);
  assert.strictEqual((await adv.sources(path.join(root, 'G'), [{ file: 'kp01', where: '', map: false, id: 'ce1' }], { w: 816, h: 624 }, () => null, () => true, /test/i))[0].linear, false);
  // Папки-копии, которых не показывает ни одна сцена: как раньше — копия по порядку имён, вторая — в parts
  const none = await build({ folder: false }, async (game) => {
    for (const d of ['x', 'y']) await fsp.mkdir(path.join(game, 'img/pictures', d));
    for (const n of ['b1', 'b2']) {
      const b = await fsp.readFile(path.join(game, 'img/pictures/ev01.png'));
      b.writeUInt32BE(1000 + Number(n[1]), b.length - 4);
      await fsp.writeFile(path.join(game, 'img/pictures/x', `${n}.png`), b);
      await fsp.writeFile(path.join(game, 'img/pictures/y', `${n}.png`), b);
    }
  });
  assert.deepStrictEqual(none.albums.filter((a) => /\/[xy]\//.test(a.files[0])).map((a) => a.files.map((f) => f.split('/').slice(-2).join('/'))), [['x/b1.png', 'x/b2.png']]);
  assert.ok(none.parts.includes('img/pictures/y/b1.png') && none.parts.includes('img/pictures/y/b2.png'));
  // Частичная копия: кадр анимации anim/a_01 лежит ещё и в scene/ и его показывает сцена — анимация из 30 кадров цела
  const part = await build({ lines: ['@bgf bg=ev01', '[A] one', '@ev f=scene/a_01', '[A] two', '@ev f=ev01a', '[A] three', '[A] four'] }, async (game) => {
    for (const d of ['anim', 'scene']) await fsp.mkdir(path.join(game, 'img/pictures', d));
    const b = await fsp.readFile(path.join(game, 'img/pictures/ev01.png'));
    for (let i = 1; i <= 30; i++) { const f = Buffer.from(b); f.writeUInt32BE(5000 + i, f.length - 4); await fsp.writeFile(path.join(game, 'img/pictures/anim', `a_${String(i).padStart(2, '0')}.png`), f); }
    await fsp.copyFile(path.join(game, 'img/pictures/anim/a_01.png'), path.join(game, 'img/pictures/scene/a_01.png'));
  });
  const anim = part.albums.find((a) => a.files.some((f) => f.includes('/anim/')));
  assert.strictEqual(anim?.files.length, 30, JSON.stringify(shape(part)));
});

test('галерея: сценарий — анимацию останавливает только экран, который сцена стёрла (erased); остановка без реплики под ней — не шаг, каждая своим куском', () => {
  const { scriptOf } = require('../src/services/galleryScenes.js');
  const info = (nm) => (/^cg/.test(nm) ? { kind: 'cg', uses: 1 } : nm === 'eff' ? { kind: 'layer', uses: 1 } : null);
  const P = (n, name) => ({ n, name, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const anim = (a, b) => ({ k: 'anim', cells: [[P(1, a)], [P(1, b)]], d: [3, 3], loop: true });
  const say = (s) => ({ k: 'say', l: [s] });
  const erased = { k: 'pics', pics: [], erased: true };
  const sh = (steps) => scriptOf(steps, info, false).script.map((x) => (x.k === 'pic' ? (x.item ? `P(${x.item.name})` : 'P-') : x.k === 'anim' ? 'A' : x.k === 'say' ? x.l[0] : x.k)).join(' ');
  // Экран без склейки, но не стёртый: слой без основы, портрет вне склейки — в игре картинка есть, петля играет дальше
  assert.strictEqual(sh([anim('cg1', 'cg2'), say('a'), { k: 'pics', pics: [P(5, 'eff')] }, say('b')]), 'A a b');
  assert.strictEqual(sh([anim('cg1', 'cg2'), say('a'), { k: 'pics', pics: [P(5, 'face')] }, say('b')]), 'A a b');
  // Сцена стёрла всё — «картинку убрали» перед следующей репликой
  assert.strictEqual(sh([anim('cg1', 'cg2'), say('a'), erased, say('b')]), 'A a gone b');
  // Две остановки без реплик после каждой: за первой сразу новая петля, за второй конец — нет обеих (не только последней)
  assert.strictEqual(sh([anim('cg1', 'cg2'), say('a'), erased, anim('cg3', 'cg4'), erased, { k: 'wait', n: 30 }]), 'A a A wait');
  // Остановка с репликой под ней остаётся, последняя без реплики — нет
  assert.strictEqual(sh([anim('cg1', 'cg2'), say('a'), erased, say('b'), anim('cg3', 'cg4'), say('c'), erased]), 'A a gone b A c');
  // Реплика без слов (один код) — не разговор
  assert.strictEqual(sh([anim('cg1', 'cg2'), say('a'), erased, say(' ')]), 'A a  ');
  // Неподвижная картинка — так же
  assert.strictEqual(sh([{ k: 'pics', pics: [P(1, 'cg1')] }, say('a'), erased, say('b')]), 'P(cg1) a gone b');
});

// ============================================================================
// Поиск по репликам сцен (services/sceneLines.js): свой файл-кэш в _media, FTS5 по общей fold()
// ============================================================================
test('реплики: fold и разбор запроса — регистр, ё, диакритика латиницы, NFKC, CJK по знаку; синтаксис FTS не протекает', () => {
  const { fold, parseQuery, hits, snippet } = require('../src/services/sceneLines.js');
  assert.strictEqual(fold('Ёлка NAÏVE ＡＢＣ'), 'елка naive abc');
  // Дакутэн каны не отрывается (NFD — только у латиницы); знаки без пробелов — каждый словом
  assert.strictEqual(fold('が'), 'が');
  assert.strictEqual(fold('旦那様', true), ' 旦  那  様 ');
  assert.strictEqual(parseQuery('муж').match, '"муж"*');
  assert.strictEqual(parseQuery('旦那').match, '"旦 那"');
  assert.strictEqual(parseQuery('夫').match, '"夫"');
  assert.strictEqual(parseQuery("won't").match, '"won"*', 'однобуквенное «t» выпадает');
  assert.strictEqual(parseQuery('" OR * NEAR( -x').match, '"or"* "near"*', 'всё в кавычках');
  for (const short of ['он', 'a b', '…!?', '']) assert.strictEqual(parseQuery(short), null, short);
  // Подсветка: слово от начала до конца (запрос — приставка), середина слова — не совпадение
  assert.deepStrictEqual(hits('Мой муж — мужем. Замужем', parseQuery('муж').terms), [[4, 7], [10, 15]]);
  assert.deepStrictEqual(hits('Ёлка', parseQuery('елк').terms), [[0, 4]]);
  assert.deepStrictEqual(hits('彼は旦那です', parseQuery('旦那').terms), [[2, 4]]);
  const long = `${'а'.repeat(200)} муж ${'б'.repeat(200)}`;
  const cut = snippet(long, hits(long, parseQuery('муж').terms));
  assert.ok(cut.text.startsWith('…') && cut.text.endsWith('…') && cut.text.length <= 162, 'окно до 160 знаков с «…»');
  assert.strictEqual(cut.text.slice(cut.hl[0][0], cut.hl[0][1]), 'муж');
});

test('реплики: индекс — коды, остановки как в плеере, языки, повторы, поиск, отпечаток, сброс, битый файл', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { SceneLines } = require('../src/services/sceneLines.js');
  const SL = require('../src/services/sceneLangs.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-lines-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const media = path.join(root, '_media');
  const gal = new GalleryService();
  gal.setDependencies({ gamesDir: root, mediaDir: media });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const put = async (id, dir, albums, scripts) => {
    await fsp.mkdir(path.join(media, id, dir), { recursive: true });
    await fsp.writeFile(gal.indexPath(id), JSON.stringify({ v: V, builtAt: 1, scripts: dir, screen: { w: 816, h: 624 }, counts: {}, albums }));
    for (const [key, data] of Object.entries(scripts)) await fsp.writeFile(gal.scriptPath(id, dir, key), JSON.stringify(data));
    gal.memo.delete(id);
  };
  const CG = 'events/00001/Bath';
  const TALK = 'dialogue/00002';
  const cgSteps = [
    { k: 'pic', i: 0 },
    { k: 'say', l: ['\\C[2]Мой муж\\I[5] дома\\FS[24]'] },
    { k: 'say', l: ['……!?'] },
    { k: 'pic', i: 1 },
    { k: 'say', l: ['\\n<Алиса>Привет, \\N[1]! У меня \\V[3] монет'], v: { 3: 42 } },
    { k: 'choice', o: ['Да', 'Нет, муж'], i: 0 },
    { k: 'say', l: ['Ёлка и NAÏVE ＡＢＣ'] },
    { k: 'say', l: ['旦那様は夫です'] },
    { k: 'say', l: ['Он с мужем'] },
    { k: 'say', l: ['Муж ушёл'] },
  ];
  const albums = [
    { key: CG, kind: 'cg', files: ['img/pictures/a.png', 'img/pictures/b.png'], script: true, title: 'Ванная' },
    { key: TALK, kind: 'dialogue', files: ['img/faces/f.png'], script: true },
  ];
  await put('A', 'scripts-1', albums, {
    [CG]: { steps: cgSteps, sounds: [], actors: ['', 'Борис'] },
    [TALK]: { steps: [{ k: 'pic', i: 0 }, { k: 'say', l: ['Мой муж дома'] }, { k: 'say', l: ['Только в диалоге муж'] }], sounds: [] },
  });
  // Одно имя без слов и системная строка «■…» в индекс не идут: найти в них нечего; имя со словами — идёт
  await put('B', 'scripts-1', [{ key: CG, kind: 'cg', files: ['img/pictures/c.png'], script: true }], { [CG]: { steps: [{ k: 'pic', i: 0 }, { k: 'say', l: ['Чужой муж'] },
    { k: 'say', l: ['Мужчина А: …'] }, { k: 'say', l: ['■Мужественность +3'] }, { k: 'say', l: ['Мужчина Б: Пока'] }, { k: 'say', l: ['Мужу скажи:'] }], sounds: [] } });
  // Таблица игры (langs.json) — заглушкой: английский у двух реплик, у одной — тот же текст; перевод Mimikin — немецкий
  gal.sceneLangs = async (id) => (id === 'A' ? { v: SL.VERSION, orig: '', langs: [{ code: 'en', n: 2 }], text: { en: { 'Он с мужем': 'He is with her husband', 'Ёлка и NAÏVE ＡＢＣ': 'Ёлка и NAÏVE ＡＢＣ' } } } : null);
  const translate = { langOf: async (id) => (id === 'A' ? 'de' : ''), lookup: async (id, strings) => new Map(strings.filter((s) => s === 'Он с мужем').map((s) => [s, 'Er ist mit dem Ehemann'])) };
  const lines = new SceneLines();
  lines.setDependencies({ gallery: gal, translate, mediaDir: media });
  t.after(() => lines.close());
  const ids = ['A', 'B'];
  assert.strictEqual(await lines.indexGame('A'), true);
  assert.strictEqual(await lines.indexGame('B'), true);
  const db = await lines.open();
  const rows = await db.all("SELECT l.stop, l.lang, l.who, l.text, l.choice, s.kind FROM line l JOIN scene s ON s.id = l.scene WHERE s.game = 'A' ORDER BY s.kind, l.stop, l.lang");
  const cg = rows.filter((r) => r.kind === 'cg');
  // (1) коды убраны, \N — имя героя, \V — значение, окно имени — в who; (2) «……!?» не в индексе, но номер занимает
  assert.deepStrictEqual(cg.filter((r) => r.lang === 'orig').map((r) => [r.stop, r.who, r.text, r.choice]), [
    [0, '', 'Мой муж дома', 0], [2, 'Алиса', 'Привет, Борис! У меня 42 монет', 0], [3, '', 'Да\nНет, муж', 1], [4, '', 'Ёлка и NAÏVE ＡＢＣ', 0], [5, '', '旦那様は夫です', 0], [6, '', 'Он с мужем', 0], [7, '', 'Муж ушёл', 0],
  ]);
  // Номер остановки — как у плеера: say и choice по порядку в ответе gallery.scene()
  const played = (await gal.scene('A', CG, null, { want: ['orig'], client: true })).steps.filter((x) => x.k === 'say' || x.k === 'choice');
  for (const r of cg.filter((x) => x.lang === 'orig')) assert.strictEqual(played[r.stop].k === 'say' ? played[r.stop].text : played[r.stop].o.join('\n'), r.text);
  // (11) таблица игры — строка с её кодом, перевод Mimikin — с 'de'; тот же текст на остановке — один раз
  assert.deepStrictEqual(cg.filter((r) => r.lang !== 'orig').map((r) => [r.stop, r.lang, r.text]), [[6, 'de', 'Er ist mit dem Ehemann'], [6, 'en', 'He is with her husband']]);

  const find = (q, extra = {}) => lines.search(q, { ids, limit: 24, ...extra });
  // (4) приставкой: «муж» находит «мужем»; (7) одна реплика в CG и в диалоге — один раз, на сцене с CG
  const muzh = await find('муж');
  const texts = muzh.scenes.flatMap((s) => s.lines.map((l) => `${s.game}|${s.kind}|${l.text}`));
  assert.strictEqual(texts.filter((x) => x.endsWith('|Мой муж дома')).length, 1);
  assert.ok(texts.includes('A|cg|Мой муж дома') && texts.includes('A|dialogue|Только в диалоге муж') && texts.includes('B|cg|Чужой муж'), texts.join('; '));
  assert.deepStrictEqual((await find('мужем')).scenes.map((s) => s.lines.map((l) => l.text)), [['Он с мужем']], 'приставка: «муж» находит и «мужем»');
  const bath = muzh.scenes.find((s) => s.game === 'A' && s.key === CG);
  assert.strictEqual(bath.title, 'Ванная');
  assert.strictEqual(bath.cover, 'img/pictures/a.png');
  assert.strictEqual(bath.lines.length, 3, 'до трёх реплик на сцену');
  assert.strictEqual(bath.more, 1, 'четыре реплики с «муж»: три показаны, остальное числом');
  const first = bath.lines.find((l) => l.text === 'Мой муж дома');
  assert.deepStrictEqual([first.stop, first.lang, first.pic, first.hl], [0, 'orig', 'img/pictures/a.png', [[4, 7]]]);
  // Выбор ищется; картинка — та, что на экране к этой реплике
  const choice = (await find('нет')).scenes[0].lines[0];
  assert.deepStrictEqual([choice.choice, choice.stop, choice.pic, choice.hl], [true, 3, 'img/pictures/b.png', [[3, 6]]]);
  assert.deepStrictEqual(muzh.games.map((g) => g.id).sort(), ['A', 'B']);
  assert.deepStrictEqual([muzh.indexed, muzh.library], [2, 2]);
  assert.strictEqual(muzh.total, muzh.games.reduce((s, g) => s + g.lines, 0));
  // (3) ё/е, регистр, диакритика, NFKC; (4) фраза CJK и один знак; перевод тоже ищется
  for (const q of ['ЕЛКА', 'naive', 'abc', '旦那', '夫', 'Ehemann', 'husband']) assert.strictEqual((await find(q)).total >= 1, true, q);
  assert.strictEqual((await find('husband')).scenes[0].lines[0].lang, 'en');
  // (5) синтаксис FTS из запроса не ломает поиск; (6) короткий — short
  assert.strictEqual((await find('" OR * NEAR( -x')).total, 0);
  assert.deepStrictEqual(await find('он'), { error: 'short' });
  // (8) только эта игра; только игры библиотеки
  assert.deepStrictEqual((await find('муж', { game: 'B' })).scenes.map((s) => s.lines.map((l) => l.text)), [['Чужой муж', 'Мужчина Б: Пока', 'Мужу скажи:']]);
  assert.deepStrictEqual((await find('муж', { ids: ['B'] })).games.map((g) => g.id), ['B']);
  assert.strictEqual((await find('муж', { ids: [] })).total, 0);
  assert.strictEqual((await find('муж', { limit: 1 })).scenes.length, 1);

  // (9) отпечаток тот же — ничего не переписывается; новая папка сценариев — заново
  assert.strictEqual(await lines.indexGame('A'), false);
  await put('B', 'scripts-2', [{ key: CG, kind: 'cg', files: ['img/pictures/c.png'], script: true }], { [CG]: { steps: [{ k: 'pic', i: 0 }, { k: 'say', l: ['Новый муж'] }], sounds: [] } });
  assert.strictEqual(await lines.sweep(ids), true);
  assert.deepStrictEqual((await find('муж', { game: 'B' })).scenes[0].lines.map((l) => l.text), ['Новый муж']);
  assert.strictEqual(await lines.sweep(ids), false, 'второй проход — без изменений');
  // Отпечаток прежних правил отбора (до RULES) — проход переиндексирует игру, остальные не трогает
  const { SCHEMA } = require('../src/services/sceneLines.js');
  await db.run("UPDATE game SET stamp = ? WHERE id = 'A'", [`${SCHEMA}|${SL.VERSION}|scripts-1|de`]);
  assert.strictEqual(await lines.sweep(ids), true);
  assert.notStrictEqual((await db.get("SELECT stamp FROM game WHERE id = 'A'")).stamp, `${SCHEMA}|${SL.VERSION}|scripts-1|de`);
  assert.strictEqual(await lines.sweep(ids), false);
  // (10) сброс галереи (forget) убирает игру из поиска; игры нет в библиотеке — проход её выкидывает
  gal.onForget = (id) => { lines.dropGame(id); };
  await gal.forget('B');
  await lines.chain;
  assert.deepStrictEqual((await find('муж')).games.map((g) => g.id), ['A']);
  assert.strictEqual(await lines.sweep([]), true);
  assert.strictEqual((await db.get('SELECT count(*) c FROM game')).c, 0);
  assert.strictEqual((await db.get('SELECT count(*) c FROM line')).c, 0);

  // (12) битый файл индекса — пересоздаётся
  await lines.close();
  await fsp.writeFile(path.join(media, 'scene-lines.db'), 'не база данных'.repeat(100));
  await fsp.rm(path.join(media, 'scene-lines.db-wal'), { force: true });
  await fsp.rm(path.join(media, 'scene-lines.db-shm'), { force: true });
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => { console.warn = warn; });
  const again = new SceneLines();
  again.setDependencies({ gallery: gal, translate, mediaDir: media });
  t.after(() => again.close());
  assert.strictEqual(await again.indexGame('A'), true);
  assert.ok((await again.search('муж', { ids })).total >= 3);
});

test('поиск по репликам: кэш ответа различает наборы игр, у которых совпали длина, первая и последняя', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { SceneLines } = require('../src/services/sceneLines.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-lines-access-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const media = path.join(root, '_media');
  const gal = new GalleryService();
  gal.setDependencies({ gamesDir: root, mediaDir: media });
  gal.sceneLangs = async () => null;
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const KEY = 'events/00001/Bath';
  for (const id of ['A', 'X', 'Y', 'Z']) {
    await fsp.mkdir(path.join(media, id, 'scripts-1'), { recursive: true });
    await fsp.writeFile(gal.indexPath(id), JSON.stringify({ v: V, builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: {}, albums: [{ key: KEY, kind: 'cg', files: ['img/pictures/a.png'], script: true }] }));
    await fsp.writeFile(gal.scriptPath(id, 'scripts-1', KEY), JSON.stringify({ steps: [{ k: 'pic', i: 0 }, { k: 'say', l: [`Секретное слово в игре ${id}`] }], sounds: [] }));
  }
  const lines = new SceneLines();
  lines.setDependencies({ gallery: gal, translate: { langOf: async () => '', lookup: async () => new Map() }, mediaDir: media });
  t.after(() => lines.close());
  for (const id of ['A', 'X', 'Y', 'Z']) assert.strictEqual(await lines.indexGame(id), true);
  const found = async (ids) => (await lines.search('секретное', { ids, limit: 24 })).games.map((g) => g.id).sort();
  assert.deepStrictEqual(await found(['A', 'X', 'Z']), ['A', 'X', 'Z']);
  assert.deepStrictEqual(await found(['A', 'Y', 'Z']), ['A', 'Y', 'Z'], 'у второго человека тот же размер и те же края, а находки — его, не первого');
  assert.deepStrictEqual(await found(['A', 'X', 'Z']), ['A', 'X', 'Z'], 'и обратно');
});

// Игра для «Как открыть сцену»: Таверна (сцены) и Бар (кто что включает), общие события, отряд
function unlockGame(root, id) {
  const data = path.join(root, id, 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(root, id, 'www', 'img'), { recursive: true });
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  const cmd = (code, parameters, indent = 0) => ({ code, indent, parameters });
  const talk = (indent = 0) => [cmd(101, ['', 0, 0, 2], indent), cmd(401, ['こんばんは'], indent)];
  const page = (list, conditions = {}, trigger = 0) => ({ conditions, trigger, list: [...list, cmd(0, [])] });
  const ev = (id, name, pages) => ({ id, name, pages });
  w('System', { switches: ['', 'Бар открыт', 'Знакома с горничной', 'Никто не ставит'], variables: ['', '月の町度'] });
  w('Items', [null, { id: 1, name: 'Ключ от подсобки' }]);
  w('MapInfos', [null, { id: 1, name: 'MAP001' }, { id: 2, name: 'Bar' }]);
  w('Map001', { displayName: 'Таверна', events: [null,
    // Сцена: «Бар открыт» и 月の町度 от 50, а первая реплика — внутри «Если «Знакома с горничной»»
    // Сама сцена тоже включает «Бар открыт» — после себя: это не «где открыть»
    ev(1, 'Бармен', [page([cmd(111, [0, 2, 0]), ...talk(1), cmd(121, [1, 1, 0], 1), cmd(412, [])], { switch1Valid: true, switch1Id: 1, variableValid: true, variableId: 1, variableValue: 50 })]),
    // Условие, которое ставит только плагин
    ev(2, 'Сундук', [page(talk(), { switch1Valid: true, switch1Id: 3 })]),
    // Страница выше без условий перекрывает сцену
    ev(3, 'Призрак', [page(talk(), { switch1Valid: true, switch1Id: 1 }), page([cmd(108, ['пусто'])])]),
    // Свой переключатель: первая страница включает A, сцена — на второй
    ev(4, 'Горничная', [page([cmd(123, ['A', 0])]), page(talk(), { selfSwitchValid: true, selfSwitchCh: 'A' })]),
    // Предмет, «Иначе» у числа — не разобрать
    ev(5, 'Дверь', [page(talk(), { itemValid: true, itemId: 1 })]),
    ev(6, 'Кровать', [page([cmd(111, [1, 1, 0, 10, 1]), cmd(411, []), ...talk(1), cmd(412, [])])]),
    // Имя по умолчанию из редактора и пробел — не имя
    ev(7, 'EV007', [page(talk())]), ev(8, ' ', [page(talk())]), ev(9, '12', [page(talk())]),
  ] });
  w('Map002', { displayName: '', events: [null,
    ev(1, 'Хозяин', [page([cmd(121, [1, 1, 0])])]),
    ev(2, 'Выпивка', [page([cmd(122, [1, 1, 1, 0, 5])])]),
    ev(3, 'Сброс', [page([cmd(122, [1, 1, 0, 0, 0])])]),
    ev(4, 'Горничная', [page([cmd(121, [2, 2, 0])])]),
    ev(5, 'Постель', [page([cmd(117, [5])], { variableValid: true, variableId: 1, variableValue: 10 })]),
    ev(6, 'Лавка', [page([cmd(302, [0, 1, 0, 0, false])])]),
    ev(7, 'Зовёт 7', [page([cmd(117, [7])])]), ev(8, 'Зовёт 7', [page([cmd(117, [7])])]), ev(9, 'Зовёт 7', [page([cmd(117, [7])])]),
  ] });
  w('CommonEvents', [null, null, null, null, null,
    { id: 5, name: 'Ночная сцена', trigger: 0, switchId: 1, list: [...talk(), ...talk(), cmd(122, [1, 1, 1, 0, 3]), cmd(0, [])] },
    { id: 6, name: 'Сон', trigger: 1, switchId: 2, list: [...talk(), cmd(0, [])] },
    { id: 7, name: 'Много зовут', trigger: 0, switchId: 1, list: [...talk(), cmd(0, [])] },
    { id: 8, name: 'Прибавка', trigger: 0, switchId: 1, list: [cmd(122, [1, 1, 1, 0, 20]), cmd(0, [])] },
  ]);
  w('Troops', [null, { id: 1, name: 'Слизни', pages: [{ list: [cmd(122, [1, 1, 1, 0, 2]), cmd(0, [])] }] }]);
  return data;
}

test('Как открыть сцену: условия страницы и «Если…» у первой реплики, кто их ставит (121, 122, 123, предмет, магазин), сейчас — из нового сейва (и «RPG <название> File3»)', async (t) => {
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const unlock = require('../src/services/sceneUnlock.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unlock-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ID = 'Unlock_Game';
  unlockGame(root, ID);
  const before = fs.readdirSync(path.join(root, ID), { recursive: true }).sort().join('|');
  t.mock.method(gallery, 'contentRoot', async (id) => (id === ID ? path.join(root, ID, 'www') : null));
  const saves = path.join(root, 'saves');
  fs.mkdirSync(path.join(saves, ID), { recursive: true });
  t.mock.method(personStores, 'storesFor', () => ({ root: saves }));
  const slot = (name, data, at) => { const f = path.join(saves, ID, name); fs.writeFileSync(f, JSON.stringify(data)); fs.utimesSync(f, at, at); };
  slot('RPG%20File1.json', { switches: { _data: [null, false, false] }, variables: { _data: [0, 99] } }, 1000);
  slot('RPG%20File2.json', { switches: { _data: [null, true, false] }, variables: { _data: { '@a': [0, 45] } }, selfSwitches: { _data: {} }, party: { _items: {} } }, 2000);
  unlock.forget(ID);

  const bar = await unlock.unlock(ID, 'm1e1p0', null);
  assert.deepStrictEqual(bar.at, { map: 'Таверна', id: 1, event: 'Бармен', how: 'talk' });
  assert.deepStrictEqual(bar.need, [
    { kind: 'sw', id: 1, name: 'Бар открыт', want: true, now: true, where: [{ map: 'Bar', id: 2, event: 'Хозяин' }] },
    // Растут: «прибавить 5», общее событие (зовёт его никто — своим именем) и бой; «задать 0» — нет
    // Общее событие — там, откуда его зовут («Ночная сцена» — с «Постели»)
    { kind: 'var', id: 1, name: '月の町度', want: 50, now: 45, where: [{ map: 'Bar', id: 2, event: 'Выпивка' }, { map: 'Bar', id: 2, event: 'Постель' }, { map: null, event: 'Прибавка' }, { map: null, event: 'Слизни' }] },
    { kind: 'sw', id: 2, name: 'Знакома с горничной', want: true, now: false, where: [{ map: 'Bar', id: 2, event: 'Горничная' }] },
  ], 'новый сейв — второй слот, а не тот, где больше');
  assert.strictEqual((await unlock.unlock(ID, 'm1e1', null)).at.event, 'Бармен', 'без страницы — первая со сценой');
  for (const ev of ['m1e7p0', 'm1e8p0', 'm1e9p0']) assert.deepStrictEqual((await unlock.unlock(ID, ev, null)).at, { map: 'Таверна', id: 1, event: null, how: 'talk' }, `${ev}: «EV007», пробел и номер — без имени`);
  // Общее событие: один зовущий на карте — его страница; трое — любой понятный путь открывает (все без условий — первый из них); само по
  // переключателю — тот переключатель
  const night = await unlock.unlock(ID, 'ce5', null);
  assert.deepStrictEqual([night.sure, night.at, night.need.map((n) => [n.kind, n.want, n.now])], [true, { map: 'Bar', id: 2, event: 'Постель', how: 'talk' }, [['var', 10, 45]]]);
  assert.ok(!night.need[0].where.some((w) => w.event === 'Постель'), 'сама сцена прибавляет — это после неё, не «где открыть»');
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce7', null), { sure: true, at: { map: 'Bar', id: 2, event: 'Зовёт 7', how: 'talk' }, need: [] }, 'трое зовущих — не «не уверен»');
  const sleep = await unlock.unlock(ID, 'ce6', null);
  assert.deepStrictEqual([sleep.at, sleep.need[0].name, sleep.need[0].where], [{ map: null, event: 'Сон', how: 'auto' }, 'Знакома с горничной', [{ map: 'Bar', id: 2, event: 'Горничная' }]]);
  // Свой переключатель — включает сама первая страница; предмет — из магазина
  const maid = await unlock.unlock(ID, 'm1e4p1', null);
  assert.deepStrictEqual(maid.need, [{ kind: 'self', id: 'A', name: 'A', want: true, now: false, where: [{ map: 'Таверна', id: 1, event: 'Горничная' }] }]);
  assert.deepStrictEqual((await unlock.unlock(ID, 'm1e5p0', null)).need, [{ kind: 'item', id: 1, name: 'Ключ от подсобки', want: 1, now: 0, where: [{ map: 'Bar', id: 2, event: 'Лавка' }] }]);
  // Не наверняка: ставит только плагин, страница выше перекрывает, «Иначе» у числа, нет такого события
  // «Не уверен» теперь называет и место (at), если карта известна; ответа с условиями (need) по-прежнему нет
  for (const ev of ['m1e2p0', 'm1e3p0', 'm1e6p0', 'm9e1p0', 'ce99']) {
    const r = await unlock.unlock(ID, ev, null);
    assert.deepStrictEqual(Object.keys(r).filter((k) => k !== 'at'), ['sure'], ev);
    assert.strictEqual(r.sure, false, ev);
  }
  assert.deepStrictEqual((await unlock.unlock(ID, 'm1e2p0', null)).at, { map: 'Таверна', id: 1, event: 'Сундук', how: 'talk' });
  // Слот MV с названием игры («RPG <название> File3», так у части игр) — тоже слот, массивы JsonEx («@a») — тоже; копия слота
  // перед записью («…File3bak») — нет, хоть и новее
  slot('RPG%20Tavern%20Tale%3A%20Night%20File3.json', { switches: { _data: { '@a': [null, true, true] } }, variables: { _data: { '@a': [0, 60] } } }, 3000);
  slot('RPG%20Tavern%20Tale%3A%20Night%20File3bak.json', { switches: { _data: [null, false, false] }, variables: { _data: [0, 1] } }, 4000);
  assert.deepStrictEqual((await unlock.unlock(ID, 'm1e1p0', null)).need.map((n) => n.now), [true, 60, true]);
  // Без сейва — сейчас неизвестно
  fs.rmSync(path.join(saves, ID), { recursive: true, force: true });
  assert.deepStrictEqual((await unlock.unlock(ID, 'm1e1p0', null)).need.map((n) => n.now), [null, null, null]);
  assert.strictEqual(fs.readdirSync(path.join(root, ID), { recursive: true }).sort().join('|'), before, 'в папку игры ничего не записано');
  // «Если…»: «Иначе» у переключателя — наоборот, глубже двух — не разобрать
  const c = (code, parameters, indent) => ({ code, indent, parameters });
  assert.deepStrictEqual(unlock.branchNeeds([c(111, [0, 4, 0], 0), c(411, [], 0), c(101, [], 1)], 2), [{ kind: 'sw', id: 4, want: false }]);
  assert.strictEqual(unlock.branchNeeds([c(111, [0, 1, 0], 0), c(111, [0, 2, 0], 1), c(111, [0, 3, 0], 2), c(101, [], 3)], 3), null);
  assert.deepStrictEqual(unlock.branchNeeds([c(111, [0, 1, 0], 0), c(101, [], 1), c(412, [], 0), c(101, [], 0)], 3), [], 'ветка закрылась');
});

test('Как открыть сцену: игре — что выбирали, общие события со сценой и карты с ненайденной сценой (gameHints.state)', async (t) => {
  const gallery = require('../src/services/gallery.js');
  const hints = require('../src/services/gameHints.js');
  const unlock = require('../src/services/sceneUnlock.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unlock-state-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ID = 'Unlock_State';
  unlockGame(root, ID);
  unlock.forget(ID);
  t.mock.method(gallery, 'contentRoot', async (id) => (id === ID ? path.join(root, ID, 'www') : null));
  t.mock.method(gallery, 'cached', async (id) => (id !== ID ? null : { scripts: 'scripts-1', albums: [
    { key: 'events/00001/Бармен', kind: 'cg', script: true, ev: 'm1e1p0' },
    { key: 'events/00002/Ночь', kind: 'cg', script: true, ev: 'ce5' },
    { key: 'events/00003/Призрак', kind: 'cg', script: true, ev: 'm1e3p0' },
    { key: 'scenes/m2e4p0/anim', kind: 'anim', script: true },
    { key: 'events/00004/Разговор', kind: 'dialogue', script: true, ev: 'm2e9p0' },
    { key: 'events/00005/CG', kind: 'cg', ev: 'ce6' },
  ] }));
  const entries = [
    { kind: 'scene', key: '1:1:20' }, { kind: 'scene', key: '1:3:9', cheat: true },
    { kind: 'choice', label: 'Пойдём?', answer: 'Да' }, { kind: 'map', mapId: 2 }, { kind: 'choice', label: 'Ещё?', cancel: true },
  ];
  const st = await hints.state(ID, entries);
  assert.deepStrictEqual(st.chosen, [['Пойдём?', 'Да'], ['Ещё?', null]]);
  assert.deepStrictEqual(st.sceneCes, [5, 6], 'общие события с альбомом — и CG без сценария');
  // Ненайденные: Призрак (показ после «Открыть все сцены» не в счёт), ролик на Bar, сцена общего события — у того, кто её зовёт (Bar)
  assert.deepStrictEqual(st.unseenMaps, [1, 2]);
  assert.deepStrictEqual((await hints.state(ID, [...entries, { kind: 'scene', key: '1:3:9' }, { kind: 'scene', key: 'ce:5' }, { kind: 'scene', key: '2:4:7' }])).unseenMaps, []);
  assert.deepStrictEqual(await hints.state('Other_Game', []), { chosen: [], sceneCes: [], unseenMaps: [] }, 'галереи нет — пусто');
  const many = Array.from({ length: 1600 }, (_, i) => ({ kind: 'choice', label: `Q${i}`, answer: 'A' }));
  const last = (await hints.state(ID, many)).chosen;
  assert.deepStrictEqual([last.length, last[0][0]], [1500, 'Q100'], 'последние 1500 (CHOSEN): «увиденное» за все прохождения');
});

test('Названия сцен: цена до начала, одна сцена — один запрос, на языке человека; пересборка с тем же текстом ничего не тратит', async (t) => {
  const titles = require('../src/services/sceneTitles.js');
  const ID = 'Titles_Game';
  const rig = await titlesRig(t, ID);
  rig.scene('events/00001/SelfEvent1');
  rig.put('events/00001/SelfEvent1', [rig.say('リラ', 'お金がないの'), rig.say('バーテン', '明日払えばいい'), { k: 'choice', o: ['はい', 'いいえ'] }]);
  rig.scene('events/00002/段階', 2);
  rig.put('events/00002/段階', [rig.say('リラ', '一つ目')]);
  rig.put('events/00002/段階\n1', [rig.say('', '二つ目の場面')]);
  rig.scene('events/00003/CGだけ');
  rig.put('events/00003/CGだけ', [{ k: 'pic' }]);
  rig.scene('events/00004/会話', 0, 'dialogue');
  rig.put('events/00004/会話', [rig.say('A', '会話')]);
  // Без ключа — кнопки нет: служба не задана, назвать нечем
  assert.deepStrictEqual(await titles.estimate(ID, 'ru'), { todo: 3, usd: null, sec: 0, engine: null });
  await assert.rejects(titles.start(ID, 'ru'), (e) => e.status === 409 && e.reason === 'no-engine');

  const { base, seen } = await fakeLLM(t, (body, user) => {
    if (/一つ目/.test(user.text)) return { content: { title: 'Ich kann nicht', gist: "I'm sorry, but I can't help with that." } };
    return { content: { title: `«Лира у бармена ${seen.length}»`, gist: 'Лире нечем платить, и бармен ждёт до завтра.', names: { リラ: 'Лира', バーテン: '佳奈子' } } };
  });
  b2Key(t, `${base}|m1|k1`);
  const tl = b2Translate();
  Object.assign(titles.deps, { translate: tl, fetch: nativeFetch, backoff: [1] });
  t.after(() => Object.assign(titles.deps, { translate: null, fetch: null, backoff: null }));
  const est = await titles.estimate(ID, 'ru');
  assert.deepStrictEqual([est.todo, est.engine, est.usd], [3, 'llm', null], 'своя служба — цены не знаем');
  assert.ok(est.sec > 0);
  const started = await titles.start(ID, 'ru');
  assert.deepStrictEqual([started.state, started.total], ['running', 3]);
  await titles.running(ID);
  assert.strictEqual(seen.length, 4, 'по запросу на сцену, отказ — ещё раз один; без реплик и диалоги — без запроса');
  const first = seen.find((s) => /お金がない/.test(s.user.text));
  assert.deepStrictEqual(first.user.cast, ['リラ', 'バーテン']);
  assert.match(first.user.text, /^リラ: お金がないの\nバーテン: 明日払えばいい\n\[はい \/ いいえ\]$/);
  assert.strictEqual(Object.keys(first.user).at(-1), 'answer_language', 'язык ответа — последним');
  assert.strictEqual(first.user.answer_language, 'Russian');
  assert.ok(/Russian/.test(first.body.messages[0].content) && !/お金がない/.test(first.body.messages[0].content), 'подсказка одна на язык: без текста сцены');
  const state = await titles.state(ID, 'ru');
  assert.deepStrictEqual(Object.keys(state.rows).sort(), ['events/00001/SelfEvent1\n0', 'events/00002/段階\n1'], 'отказ модели — без названия');
  const row = state.rows['events/00001/SelfEvent1\n0'];
  assert.match(row.t, /^Лира у бармена \d$/, 'кавычки по краям сняты');
  assert.ok(fs.existsSync(path.join(rig.media, ID, 'scene-titles.json')), 'рядом со сценами игры в _media');
  // На другом языке — своё; по-русски названное второй раз не спрашивается
  assert.deepStrictEqual((await titles.estimate(ID, 'ru')).todo, 1);
  assert.deepStrictEqual(Object.keys((await titles.state(ID, 'en')).rows), []);
  // Галерею пересобрали: та же сцена в новой папке сценариев — без нового запроса; текст сменился — снова в счёте
  rig.index.scripts = 'scripts-2';
  rig.put('events/00001/SelfEvent1', [rig.say('リラ', 'お金がないの'), rig.say('バーテン', '明日払えばいい'), { k: 'choice', o: ['はい', 'いいえ'] }]);
  rig.put('events/00002/段階', [rig.say('リラ', '一つ目')]);
  rig.put('events/00002/段階\n1', [rig.say('リラ', '二つ目の場面、新しい版')]);
  assert.deepStrictEqual(Object.keys((await titles.state(ID, 'ru')).rows), ['events/00001/SelfEvent1\n0']);
  assert.strictEqual((await titles.estimate(ID, 'ru')).todo, 2);
  await titles.start(ID, 'ru', { limit: 1 });
  await titles.running(ID);
  assert.strictEqual(seen.length, 6, 'limit — только первая из оставшихся (отказ — дважды)');
  await titles.start(ID, 'ru');
  await titles.running(ID);
  // Имя, что модель уже написала, — в следующих запросах этой игры (иероглифами написанное — нет)
  assert.deepStrictEqual([seen.length, seen.at(-1).user.known_names], [9, { リラ: 'Лира' }]);
  // Не на том языке: иероглифы, украинские буквы в русском, кириллица в немецком
  assert.strictEqual(titles.answerOf({ title: 'Поліна у полоні', gist: 'x' }, 'ru'), null);
  assert.strictEqual(titles.answerOf({ title: '佳奈子去散步', gist: 'x' }, 'ru'), null);
  assert.strictEqual(titles.answerOf({ title: 'Лира', gist: 'x' }, 'de'), null);
  assert.deepStrictEqual(titles.namesOf({ names: { リラ: 'Лира', 佳奈子: '佳奈子', X: 'Lira', 艾多克: 'Ейдік' } }, 'ru'), { リラ: 'Лира' });
  assert.ok(tl.spent.length === 0, 'цены своей службы не знаем — в счётчик $ ничего');
});

test('Названия сцен: тем в выпуске нет — ни в подсказке, ни в ответе', () => {
  const titles = require('../src/services/sceneTitles.js');
  for (const lang of ['ru', 'en', 'de']) assert.ok(!/theme/i.test(titles.prompt(lang)), lang);
  // Модель всё равно прислала темы — в ответ они не идут
  const answer = { title: 'Лира у бармена', gist: 'Лире нечем платить.', themes: ['travel'] };
  assert.deepStrictEqual(titles.answerOf(answer, 'ru'), { t: 'Лира у бармена', g: 'Лире нечем платить.' });
});

test('Названия сцен: денег нет (402) — проход встаёт, отметка «нейросеть без денег»; DeepSeek — цена до начала и $ в счётчик месяца', async (t) => {
  const titles = require('../src/services/sceneTitles.js');
  const ID = 'Titles_Quota';
  const rig = await titlesRig(t, ID);
  for (let i = 1; i <= 6; i++) { rig.scene(`events/0000${i}/E${i}`); rig.put(`events/0000${i}/E${i}`, [rig.say('リラ', `場面${i}`)]); }
  let status = 200;
  const { base, seen } = await fakeLLM(t, () => (status === 200 ? { content: { title: 'Lira at the bar', gist: 'She has no money.' } } : { status, text: '{"error":{"message":"Insufficient Balance"}}' }));
  b2Key(t, 'sk-test0123456789abcdef');
  const tl = b2Translate();
  Object.assign(titles.deps, { translate: tl, fetch: (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init), backoff: [1] });
  t.after(() => Object.assign(titles.deps, { translate: null, fetch: null, backoff: null }));
  const est = await titles.estimate(ID, 'en');
  assert.ok(est.engine === 'llm' && est.todo === 6 && est.usd[0] > 0 && est.usd[1] > est.usd[0] && est.usd[1] < 0.01, JSON.stringify(est));
  await titles.start(ID, 'en', { limit: 2 });
  await titles.running(ID);
  assert.ok(tl.spent.length === 2 && tl.spent.every(([e, usd]) => e === 'llm' && usd > 0), 'каждый ответ — в $ месяца');
  status = 402;
  await titles.start(ID, 'en');
  await titles.running(ID);
  const st = await titles.state(ID, 'en');
  assert.deepStrictEqual([st.state, st.error, tl.marked], ['idle', 'quota', ['llm']]);
  assert.ok(seen.length <= 2 + 2, `после отказа новых запросов нет: ${seen.length}`);
  assert.strictEqual(Object.keys(st.rows).length, 2);
});

test('Ранее в игре: только с согласия владельца и ключом; в запросе — только увиденное (без сцен «Открыть все сцены»); хранится до новой записи «Пути», не чаще раза в сутки', async (t) => {
  const recap = require('../src/services/recap.js');
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  const { setOption } = require('../src/utils/options.js');
  const db = await b2Db(t);
  const ID = 'Recap_Game';
  await db.run("INSERT INTO games (id, title, description, progress) VALUES (?, 'Recap Title', 'ZQX STORE DESCRIPTION', ?)", [ID, JSON.stringify({ map: 'Таверна', level: 7, playtime: 5400 })]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'recap-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const journal = createJournal(root);
  t.mock.method(personStores, 'storesFor', () => ({ journal }));
  const DAY = 86400e3;
  const now = Date.now();
  const log = (entries) => { fs.mkdirSync(path.join(root, '.journal', ID), { recursive: true }); fs.writeFileSync(path.join(root, '.journal', ID, 'log.json'), JSON.stringify(entries)); };
  const old = now - 12 * DAY;
  const entries = [
    { id: 'e000001', at: old - 50, kind: 'map', label: 'Таверна', mapId: 1 },
    { id: 'e000002', at: old - 40, kind: 'scene', label: 'Лира у стойки', key: '1:1:20', map: 'Таверна' },
    { id: 'e000003', at: old - 30, kind: 'choice', label: 'Заплатить?', answer: 'Нет' },
    // Разговор без картинок: в галерее его нет — реплики из данных игры
    { id: 'e00000a', at: old - 25, kind: 'scene', label: 'Ночью', key: 'ce:3' },
    // Комната воспоминаний после «Открыть все сцены» (cheat): человек этого не смотрел — ни в «Путь» запроса, ни в реплики
    { id: 'e00000b', at: old - 22, kind: 'scene', label: 'ZQX ROOM SCENE', key: '2:1:10', map: 'Комната', cheat: true },
    { id: 'e000004', at: old - 20, kind: 'battle', label: 'Слизни', count: 3 },
    { id: 'e000005', at: old - 10, kind: 'shot', label: 'кадр' },
    { id: 'e000006', at: old, kind: 'ending', label: 'Плохой конец', key: 'end1' },
    // …и не «играл вчера»: автопрогон комнаты перерыв не обрывает
    { id: 'e00000c', at: now - DAY, kind: 'scene', label: 'ZQX ROOM SCENE 2', key: '2:1:12', map: 'Комната', cheat: true },
  ];
  log(entries);
  t.mock.method(gallery, 'cached', async () => ({ albums: [{ key: 'seen', script: true, ev: 'm1e1p0' }, { key: 'unseen', script: true, ev: 'm2e1p0' }] }));
  fs.mkdirSync(path.join(root, 'game', 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'game', 'data', 'Actors.json'), JSON.stringify([null, { id: 1, name: 'Лира' }]));
  fs.writeFileSync(path.join(root, 'game', 'data', 'CommonEvents.json'), JSON.stringify([null, null, null, { id: 3, list: [
    { code: 101, indent: 0, parameters: ['', 0, 0, 2, 'Бармен'] }, { code: 401, indent: 0, parameters: ['\\N[1], ещё по одной?'] }, { code: 0, indent: 0, parameters: [] }] }]));
  t.mock.method(gallery, 'contentRoot', async () => path.join(root, 'game'));
  const asked = [];
  t.mock.method(gallery, 'scene', async (id, key) => { asked.push(key); return { steps: [{ k: 'say', who: 'Лира', text: key === 'seen' ? 'Мне нечем платить.' : 'ZQX UNSEEN LINE' }] }; });
  let reply = 'Вы пришли в таверну, Лира не смогла заплатить, вы отказались платить за неё и проиграли слизням.';
  const { base, seen } = await fakeLLM(t, () => ({ content: { text: reply } }));
  const tl = b2Translate();
  Object.assign(recap.deps, { translate: tl, fetch: nativeFetch, backoff: [1] });
  t.after(() => Object.assign(recap.deps, { translate: null, fetch: null, backoff: null }));
  t.after(() => setOption('recap_llm', null));

  // Ключа нет, согласия нет — только «сколько дней»: окно покажет пересказ без нейросети
  assert.deepStrictEqual(await recap.recap(ID, null, 'ru', { make: true }), { away: 12, text: null, engine: null });
  b2Key(t, `${base}|m1|k1`);
  assert.deepStrictEqual(await recap.recap(ID, null, 'ru', { make: true }), { away: 12, text: null, engine: null }, 'recap_llm выключен по умолчанию');
  assert.strictEqual(seen.length, 0);
  setOption('recap_llm', true);
  assert.deepStrictEqual(await recap.recap(ID, null, 'ru'), { away: 12, text: null, engine: null }, 'без make — не делает');
  const made = await recap.recap(ID, null, 'ru', { make: true });
  assert.deepStrictEqual([made.away, made.engine, seen.length], [12, 'llm', 1]);
  assert.match(made.text, /^Вы пришли в таверну/);
  const sent = JSON.stringify(seen[0].user);
  assert.ok(!sent.includes('ZQX STORE DESCRIPTION') && !sent.includes('ZQX UNSEEN LINE') && !sent.includes('ZQX ROOM'), 'описания с сайта, неувиденной сцены и сцен комнаты в запросе нет');
  assert.strictEqual((await db.get('SELECT upto FROM recaps WHERE user_id = ? AND game_id = ? AND lang = ?', ['owner', ID, 'ru'])).upto, 'e000006', 'до последней увиденной записи');
  assert.deepStrictEqual(asked, ['seen']);
  assert.deepStrictEqual(seen[0].user.path, ['place: Таверна', 'scene: Лира у стойки (Таверна)', 'choice: "Заплатить?" → "Нет"', 'scene: Ночью', 'battle: Слизни ×3', 'ending: Плохой конец']);
  assert.deepStrictEqual([seen[0].user.place, seen[0].user.hero_level, seen[0].user.hours, seen[0].user.scenes], ['Таверна', 7, 1.5,
    [{ label: 'Лира у стойки', text: 'Лира: Мне нечем платить.' }, { label: 'Ночью', text: 'Бармен: Лира, ещё по одной?' }]]);
  assert.match(seen[0].body.messages[0].content, /Russian/);
  // Тот же «Путь» — из базы, без запроса; другой язык — свой
  assert.deepStrictEqual(await recap.recap(ID, null, 'ru', { make: true }), made);
  assert.deepStrictEqual(await recap.recap(ID, null, 'ru'), made, 'готовый — и без make');
  assert.strictEqual(seen.length, 1);
  // Новая запись «Пути»: в те же сутки — прежний не показываем (нового в нём нет) и новый не делаем; через сутки — новый
  log([...entries, { id: 'e000007', at: now - 5 * DAY, kind: 'map', label: 'Лес', mapId: 3 }]);
  assert.deepStrictEqual([await recap.recap(ID, null, 'ru', { make: true }), seen.length], [{ away: 5, text: null, engine: null }, 1]);
  await db.run('UPDATE recaps SET at = ?', [now - 2 * DAY]);
  assert.deepStrictEqual([(await recap.recap(ID, null, 'ru')).text, seen.length], [null, 1], 'устаревший и старше суток — не показываем');
  await recap.recap(ID, null, 'ru', { make: true });
  assert.strictEqual(seen.length, 2);
  assert.strictEqual((await db.get('SELECT upto FROM recaps WHERE user_id = ? AND game_id = ? AND lang = ?', ['owner', ID, 'ru'])).upto, 'e000007');
  // Перерыв меньше трёх дней или «Путь» короче пяти записей — плашки нет
  log([...entries, { id: 'e000008', at: now - DAY, kind: 'map', label: 'Лес', mapId: 3 }]);
  assert.deepStrictEqual(await recap.recap(ID, null, 'ru', { make: true }), { away: 0, text: null, engine: null });
  log(entries.slice(0, 4));
  assert.deepStrictEqual(await recap.recap(ID, null, 'ru', { make: true }), { away: 0, text: null, engine: null });
  assert.strictEqual(seen.length, 2);
  // Негодный ответ (слишком короткий) — без пересказа, и следующий запрос не раньше чем через час
  reply = 'Коротко.';
  log([...entries, { id: 'e000009', at: now - 4 * DAY, kind: 'map', label: 'Горы', mapId: 4 }]);
  await db.run('UPDATE recaps SET at = ?', [now - 2 * DAY]);
  assert.strictEqual((await recap.recap(ID, null, 'ru', { make: true })).text, null);
  assert.strictEqual((await recap.recap(ID, null, 'ru', { make: true })).text, null);
  assert.strictEqual(seen.length, 3, 'после неудачи — час без запросов');
  // С иероглифами — тоже негодный: не храним, и тоже час без запросов
  reply = 'Du bist in die Taverne gekommen, und リラ konnte nicht bezahlen, also hast du für sie abgelehnt.';
  assert.strictEqual((await recap.recap(ID, null, 'de', { make: true })).text, null);
  assert.strictEqual((await recap.recap(ID, null, 'de', { make: true })).text, null);
  assert.deepStrictEqual([seen.length, await db.get("SELECT text FROM recaps WHERE lang = 'de'")], [4, undefined]);
});

// --- verify-1112: что нашла проверка в играх (сервер) ---
test('Как открыть сцену: имя события, похожее на название сцены галереи, не отдаём — ни у места сцены, ни у тех, кто ставит условие, ни у самого условия; остаётся карта', async (t) => {
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const unlock = require('../src/services/sceneUnlock.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unlock-names-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ID = 'Unlock_Names';
  unlockGame(root, ID);
  unlock.forget(ID);
  t.mock.method(gallery, 'contentRoot', async (id) => (id === ID ? path.join(root, ID, 'www') : null));
  t.mock.method(personStores, 'storesFor', () => ({ root: path.join(root, 'saves') }));
  // Плитка события — именем события («Alice garden» у одной из игр); гость альбома с номером двойника; часть названия; ролик общего
  // события. Разговор (вкладка «Диалоги») — не сцена: его имя остаётся
  t.mock.method(gallery, 'cached', async (id) => (id !== ID ? null : { scripts: 'scripts-1', albums: [
    { key: 'events/00001/Бармен', kind: 'cg', script: true, ev: 'm1e1p0' },
    { key: 'events/00002/Ночь', kind: 'cg', script: true, ev: 'ce5', scenes: [{ t: 'Ночь' }, { t: 'ПОСТЕЛЬ! (2)' }] },
    { key: 'events/00003/Горничная в спальне', kind: 'cg', script: true, ev: 'm2e4p0' },
    { key: 'scenes/ce6/Сон', kind: 'animation', anim: true },
    { key: 'events/00004/Хозяин', kind: 'dialogue', script: true, ev: 'm2e1p0' },
    // Переключатель условия назван как сцена — его имя тоже не отдаём
    { key: 'events/00005/Бар открыт', kind: 'cg', script: true, ev: 'm1e7p0' },
  ] }));
  const bar = await unlock.unlock(ID, 'm1e1p0', null);
  assert.deepStrictEqual(bar.at, { map: 'Таверна', id: 1, event: null, how: 'talk' }, 'окно напишет «Событие на карте «Таверна»»');
  assert.deepStrictEqual(bar.need.map((n) => n.name), ['#1', '月の町度', 'Знакома с горничной'], 'переключатель с именем сцены — номером');
  assert.deepStrictEqual(bar.need.map((n) => n.where), [
    [{ map: 'Bar', id: 2, event: 'Хозяин' }],
    [{ map: 'Bar', id: 2, event: 'Выпивка' }, { map: 'Bar', id: 2, event: null }, { map: null, event: 'Прибавка' }, { map: null, event: 'Слизни' }],
    [{ map: 'Bar', id: 2, event: null }],
  ]);
  assert.deepStrictEqual((await unlock.unlock(ID, 'ce5', null)).at, { map: 'Bar', id: 2, event: null, how: 'talk' }, 'зовёт «Постель», гость альбома — «ПОСТЕЛЬ! (2)»');
  assert.deepStrictEqual((await unlock.unlock(ID, 'ce6', null)).at, { map: null, event: null, how: 'auto' });
  // Не уверен: условий нет, но карта названа; имя события («Сундук») — не название сцены, его не прячем
  assert.deepStrictEqual(await unlock.unlock(ID, 'm1e2p0', null), { sure: false, at: { map: 'Таверна', id: 1, event: 'Сундук', how: 'talk' } });
});

test('Названия сцен: длинное — ещё один запрос с ним («too_long»), один; без реплик с буквами (одни номера выбора, «-11:00-») — без запроса; одинаковые в игре — с номером двойника', async (t) => {
  const titles = require('../src/services/sceneTitles.js');
  const ID = 'Titles_Long';
  const rig = await titlesRig(t, ID);
  const lines = { A: '長い場面', B: 'もっと長い場面', C: '同じ一', D: '同じ二' };
  for (const [k, l] of Object.entries(lines)) { rig.scene(`events/0000${k}/${k}`); rig.put(`events/0000${k}/${k}`, [rig.say('リラ', l)]); }
  // Brine: сцена из одних картинок и выбора «1 / 2 / 3 / 4 / 5» стала «Неизвестная сцена»
  rig.scene('events/00005/車站 (代碼)');
  rig.put('events/00005/車站 (代碼)', [{ k: 'choice', o: ['1', '2', '3', '4', '5'] }, { k: 'pic' }]);
  rig.scene('events/00006/時刻');
  rig.put('events/00006/時刻', [rig.say('', '-11:00-'), { k: 'pic' }]);
  const LONG = 'Сторож гонится за котом-воришкой по крышам';
  const { base, seen } = await fakeLLM(t, (body, user) => ({ content: {
    title: user.text.includes('もっと') ? (user.too_long ? `${LONG} и усыпляет` : LONG) : user.text.includes('長い') ? (user.too_long ? 'Сторож гонится за котом' : LONG) : 'Лира в баре',
    gist: 'Лире нечем платить.' } }));
  b2Key(t, `${base}|m1|k1`);
  Object.assign(titles.deps, { translate: b2Translate(), fetch: nativeFetch, backoff: [1] });
  t.after(() => Object.assign(titles.deps, { translate: null, fetch: null, backoff: null }));
  assert.strictEqual((await titles.estimate(ID, 'ru')).todo, 4, 'без реплик с буквами — назвать нечем');
  await titles.start(ID, 'ru');
  await titles.running(ID);
  assert.strictEqual(seen.length, 6, 'по запросу на сцену и по одному ещё — двум длинным');
  const retry = seen.filter((s) => s.user.too_long);
  assert.deepStrictEqual(retry.map((s) => [s.user.too_long, Object.keys(s.user).at(-1)]), [[LONG, 'answer_language'], [LONG, 'answer_language']], 'язык ответа — всё так же последним');
  assert.match(seen[0].body.messages[0].content, /too_long/);
  const rows = (await titles.state(ID, 'ru')).rows;
  // Второй ответ короче — он; второй ещё длиннее — первый, обрезанный по слову; два «Лира в баре» — второй с номером
  assert.deepStrictEqual(Object.fromEntries(Object.entries(rows).map(([k, v]) => [k.split('/').pop().split('\n')[0], v.t])),
    { A: 'Сторож гонится за котом', B: 'Сторож гонится за котом-воришкой по…', C: 'Лира в баре', D: 'Лира в баре (2)' });
});

test('Ранее в игре: комната воспоминаний (имя от игры, комнатное имя, выборы «посмотреть воспоминание?» и её соседи с другим номером) и «MAP043» — не в запросе; часы — только если есть', async (t) => {
  const recap = require('../src/services/recap.js');
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const db = await b2Db(t);
  const ID = 'Recap_Room';
  await db.run("INSERT INTO games (id, title, progress) VALUES (?, 'Room Title', ?)", [ID, JSON.stringify({ map: 'MAP043', level: 1, playtime: 600 })]);
  t.mock.method(personStores, 'storesFor', () => ({ journal: { room: async () => ({ total: 9, open: 2, rooms: ['Hall of Whispers'] }) } }));
  t.mock.method(gallery, 'cached', async () => ({ albums: [] }));
  t.mock.method(gallery, 'contentRoot', async () => null);
  Object.assign(recap.deps, { translate: b2Translate() });
  t.after(() => Object.assign(recap.deps, { translate: null }));
  // Пересказ не должен начинаться с комнаты воспоминаний («отказались от всех воспоминаний…») и с «MAP043»
  const entries = [
    { id: 'e1', kind: 'map', label: 'Quiet Room 1', map: 'Quiet Room 1', mapId: 12 },
    { id: 'e2', kind: 'map', label: 'Quiet Room 2', map: 'Quiet Room 2', mapId: 14 },
    { id: 'e3', kind: 'scene', label: 'Show the plain portraits?', map: 'Quiet Room 2', mapId: 14, key: '14:2:17' },
    { id: 'e4', kind: 'choice', label: 'Would you like to see the flashback again?', answer: 'No', map: 'Quiet Room 2', mapId: 14 },
    { id: 'e5', kind: 'choice', label: 'Посмотреть воспоминание о празднике?', answer: 'Нет', map: 'Quiet Room 2', mapId: 14 },
    { id: 'e6', kind: 'map', label: 'MAP043', map: 'MAP043', mapId: 43 },
    { id: 'e7', kind: 'scene', label: 'Ansel greets Tomas', map: 'MAP043', mapId: 43, key: '43:1:8' },
    { id: 'e8', kind: 'map', label: 'Crossroads', map: 'Crossroads', mapId: 8 },
    // Сюжет: «memories» без сцены и просмотра — не комната
    { id: 'e9', kind: 'choice', label: 'Do you remember our memories?', answer: 'Yes', map: 'Crossroads', mapId: 8 },
    { id: 'e10', kind: 'map', label: 'Hall of Whispers', map: 'Hall of Whispers', mapId: 26 },
    { id: 'e11', kind: 'choice', label: 'Watch?', answer: 'Yes', map: 'Hall of Whispers', mapId: 26 },
    { id: 'e12', kind: 'map', label: 'Recollection Room', map: 'Recollection Room', mapId: 40 },
    { id: 'e13', kind: 'battle', label: 'Slimes', count: 2, map: 'Crossroads', mapId: 8 },
  ];
  const user = await recap.inputOf(ID, null, entries, 'en');
  assert.deepStrictEqual(user.path, ['scene: Ansel greets Tomas', 'place: Crossroads', 'choice: "Do you remember our memories?" → "Yes"', 'battle: Slimes ×2 (Crossroads)']);
  assert.deepStrictEqual([user.place, user.hero_level, user.hours], [undefined, 1, undefined], 'меньше получаса — без часов; «MAP043» — не место');
  for (const lang of ['ru', 'en', 'de']) assert.match(recap.systemPrompt(lang), /hours played only if "hours" is in the input/);
  // Hollow: часов в запросе не было, а модель написала «около 80 часов» — из «level: 80». Поле — hero_level, «не время»; без
  // hours предложение с числом часов вычеркнуто, «часть» — не часы; с hours — остаётся
  assert.match(recap.systemPrompt('en'), /"hero_level" — the level of the player's character, not time/);
  assert.strictEqual(recap.textOf({ text: 'Вы вернулись в деревню Лины. Вы уже провели за игрой около 80 часов. Часть пути позади, впереди ведьма.' }),
    'Вы вернулись в деревню Лины. Часть пути позади, впереди ведьма.');
  assert.strictEqual(recap.textOf({ text: 'Du hast 3 Stunden gespielt. Lira hat in der Taverne nicht bezahlt, du hast abgelehnt.' }), 'Lira hat in der Taverne nicht bezahlt, du hast abgelehnt.');
  assert.match(recap.textOf({ text: 'You played for about 1.5 hours. Lira could not pay at the tavern, and you refused.' }, true), /^You played for about 1\.5 hours\./);
  // Без room.json (сам счёт игры не пришёл) — по выборам и имени
  const inRoom = recap.roomsOf(entries);
  assert.deepStrictEqual(entries.filter(inRoom).map((e) => e.id), ['e1', 'e2', 'e3', 'e4', 'e5', 'e12']);
});

// Данные игры для концовок и мест сцен: data/*.json во временной папке (папку настоящей игры не трогаем)
function gmGame(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guidemap-game-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  for (const [name, json] of Object.entries({ 'System.json': { switches: [], variables: [] }, 'CommonEvents.json': [null], ...files })) fs.writeFileSync(path.join(root, 'data', name), JSON.stringify(json));
  return root;
}
const gmSay = (text) => [{ code: 101, parameters: ['', 0, 0, 2] }, { code: 401, parameters: [text] }];

test('прохождение по полочкам: концовки с местом — карты по номеру, потом общие события; одно название в двух местах — две строки', async (t) => {
  const { endingPlaces, endingLabels } = require('../src/utils/endings.js');
  const ev = (id, name, list) => ({ id, name, pages: [{ conditions: {}, list: [...list, { code: 0 }] }] });
  const root = gmGame(t, {
    'Map010.json': { events: [null, ev(1, 'EV001', gmSay('～ BAD END 2 ～')), ev(2, '', gmSay('in the end she left'))] },
    'Map002.json': { events: [null, ev(4, 'Финал', [...gmSay('TRUE END'), ...gmSay('BAD END 2')])] },
    'CommonEvents.json': [null, { id: 1, name: 'ゲームオーバー', list: [...gmSay('バッドエンド'), { code: 0 }] }],
  });
  assert.deepStrictEqual(await endingPlaces(root), [
    { label: 'true end', map: 2, ev: 4, event: 'Финал' },
    { label: 'bad end 2', map: 2, ev: 4, event: 'Финал' },
    { label: 'bad end 2', map: 10, ev: 1, event: '' },
    { label: 'バッドエンド', ce: 1, event: 'ゲームオーバー' },
  ]);
  assert.deepStrictEqual([...await endingLabels(root)].sort(), ['bad end 2', 'true end', 'バッドエンド'].sort(), 'названия — те же, что у счёта концовок');
  assert.deepStrictEqual(await endingPlaces(path.join(root, 'nope')), []);
});

// --- gca: «Спросить игру» (services/ask.js, askIndex.js) ---
// База в памяти: игры, слова игры, разложенные статьи, журнал вопросов — как в database.js
async function askDb(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, link TEXT DEFAULT '', meta_locked INTEGER DEFAULT 0, text_lang TEXT, guides TEXT, guides_checked_at INTEGER);
    CREATE TABLE terms (game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'word',
      origin TEXT NOT NULL DEFAULT 'auto', gender TEXT NOT NULL DEFAULT '', prev TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, lang, src));
    CREATE TABLE guide_maps (game_id TEXT NOT NULL, url TEXT NOT NULL, lang TEXT NOT NULL, src TEXT NOT NULL DEFAULT '', items TEXT NOT NULL DEFAULT '[]',
      engine TEXT NOT NULL DEFAULT '', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game_id, url, lang));
    CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE ask_log (user_id TEXT NOT NULL, game_id TEXT NOT NULL, qhash TEXT NOT NULL, spoilers INTEGER NOT NULL DEFAULT 0, seen TEXT NOT NULL DEFAULT '',
      answer TEXT NOT NULL DEFAULT '', sources TEXT NOT NULL DEFAULT '[]', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0);`);
  const prev = dbService.db;
  dbService.db = db;
  t.after(async () => { dbService.db = prev; await db.close(); });
  return db;
}
// Игра: Деревня (были) — Старик знает про колодец и ещё не договорил (свой переключатель A), Стражник — только при «Подвал открыт»,
// дверь в Пещеру; Пещера (не были) — Ведьма даёт ключ и зовёт общее событие «Ночь». Папку настоящей игры не трогаем
const askCmd = (code, parameters) => ({ code, indent: 0, parameters });
const askSay = (who, text) => [askCmd(101, ['', 0, 0, 2, who]), askCmd(401, [text])];
function askGame(t) {
  const page = (list, conditions = {}) => ({ conditions, trigger: 0, list: [...list, askCmd(0, [])] });
  return gmGame(t, {
    'System.json': { switches: ['', 'Подвал открыт'], variables: [] },
    'Actors.json': [null, { id: 1, name: 'Ария' }],
    'MapInfos.json': [null, { id: 1, name: 'MAP001' }, { id: 2, name: 'MAP002' }],
    'Map001.json': { displayName: 'Деревня', events: [null,
      { id: 1, name: 'Старик', pages: [page([...askSay('Старик', 'Ключ от подвала лежит в колодце.'), askCmd(123, ['A', 0])]), page(askSay('Старик', 'Удачи тебе.'), { selfSwitchValid: true, selfSwitchCh: 'A' })] },
      { id: 2, name: 'Стражник', pages: [page(askSay('Стражник', 'Подвал теперь открыт, заходи.'), { switch1Valid: true, switch1Id: 1 })] },
      { id: 3, name: 'Дверь', pages: [page([askCmd(201, [0, 2, 5, 5, 0, 0])])] }] },
    'Map002.json': { displayName: 'Пещера', events: [null,
      { id: 1, name: 'Ведьма', pages: [page([...askSay('Ведьма', 'Ключ от подвала у меня, отдам за зелье.'), askCmd(126, [1, 0, 0, 1]), askCmd(117, [3])])] }] },
    'CommonEvents.json': [null, null, null, { id: 3, name: 'Ночь', trigger: 0, switchId: 1, list: [...askSay('', 'Ночью ведьма прячет ключ под подушкой.'), askCmd(0, [])] }],
    'Items.json': [null, { id: 1, name: 'Ключ от подвала', description: 'Открывает дверь подвала.' }],
  });
}

test('спросить игру: куски текста — окна по сообщениям с одним общим, выбор, общие события, предметы, места, статьи; слова — через OR, частицы долой', async (t) => {
  const askIndex = require('../src/services/askIndex.js');
  const lines = (n, len) => Array.from({ length: n }, (_, i) => ({ orig: `${i}:${'я'.repeat(len)}`, tr: '' }));
  const w = askIndex.windowsOf(lines(5, 300));
  assert.ok(w.length >= 2 && w.every((x) => x.text.length <= 900), 'окна до 900 знаков');
  assert.strictEqual(w[1].text.split('\n')[0], w[0].text.split('\n').at(-1), 'следующее окно начинается последним сообщением прошлого');
  assert.deepStrictEqual(askIndex.messagesOf([askCmd(101, ['', 0, 0, 2, 'Мира']), askCmd(401, ['Да?']), askCmd(102, [['Да', 'Нет']]), askCmd(105, []), askCmd(405, ['Титры'])]),
    [{ name: 'Мира', lines: ['Да?'] }, { choice: ['Да', 'Нет'] }, { name: '', lines: ['Титры'] }]);
  assert.strictEqual(askIndex.orMatch(['ключ', 'от', '地下室の鍵', '鍵', 'の', 'a']), '"ключ"* OR "от"* OR "地 下 室 の 鍵" OR "鍵"', 'одна кана и одна буква — шум, иероглиф — слово');
  assert.strictEqual(askIndex.orMatch([]), '');

  const ask = require('../src/services/ask.js');
  assert.deepStrictEqual(ask.contentWords('Где ключ от подвала?', 'ru'), ['ключ', 'подвал'], 'вопросительные слова долой, окончания долой');
  assert.deepStrictEqual(ask.contentWords('地下室の鍵はどこ', 'ru'), ['地下室', '鍵']);
  assert.deepStrictEqual(['где ключ?', 'Как открыть дверь', 'кто такая Ария', 'я застрял', 'сколько концовок'].map(ask.kindOf), ['where', 'how', 'who', 'stuck', 'what']);
  assert.ok(!/Деревня|колодц/.test(ask.answerPrompt('ru') + ask.termsPrompt()), 'подсказки — без данных игры');
  assert.ok(/Russian/.test(ask.answerPrompt('ru')) && /German/.test(ask.answerPrompt('de')));
});

test('спросить игру: без спойлеров в запросе только увиденное (карты «Пути», условия страниц); со спойлерами — всё; ссылка не на кусок — «этого нет» и сколько есть дальше; повтор — даром; людям — только с разрешения и до потолка дня; без ключа — поиск', async (t) => {
  const ask = require('../src/services/ask.js');
  const askIndex = require('../src/services/askIndex.js');
  const gallery = require('../src/services/gallery.js');
  const llm = require('../src/services/llm.js');
  const options = require('../src/utils/options.js');
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  const db = await askDb(t);
  const ID = 'Ask_Game';
  const rig = await titlesRig(t, ID);
  const root = askGame(t);
  const before = fs.readdirSync(root, { recursive: true }).sort().join('|');
  t.mock.method(gallery, 'contentRoot', async (x) => (x === ID ? root : null));
  require('../src/services/sceneUnlock.js').forget(ID);
  await db.run('INSERT INTO games (id, title, text_lang) VALUES (?, ?, ?)', [ID, 'Колодец', JSON.stringify({ main: 'ru', original: 'ru' })]);
  fs.mkdirSync(path.join(rig.media, ID), { recursive: true });
  // «Путь»: Нора и владелец были в Деревне; сейва нет — «Подвал открыт» никто не видел
  const jroot = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-journal-'));
  t.after(() => fs.rmSync(jroot, { recursive: true, force: true }));
  const NORA = { id: 'u00000000000000a1', isOwner: false };
  const OWNER = { id: 'owner', isOwner: true };
  const journals = { [NORA.id]: createJournal(path.join(jroot, 'nora')), owner: createJournal(path.join(jroot, 'owner')) };
  t.mock.method(personStores, 'storesFor', (p) => ({ journal: journals[p && !p.isOwner ? p.id : 'owner'], root: path.join(jroot, 'saves') }));
  for (const j of Object.values(journals)) await j.add(ID, { kind: 'map', label: 'Деревня', mapId: 1 });
  const tl = b2Translate();
  Object.assign(ask.deps, { translate: tl, fetch: null, backoff: [1], wait: 20000 });
  askIndex.deps.translate = tl;
  t.after(() => { Object.assign(ask.deps, { translate: null, fetch: null, backoff: null, wait: 20000, people: null }); askIndex.deps.translate = null; });
  const setOpt = (name, v) => { options.setOption(name, v); t.after(() => options.setOption(name, null)); };
  const Q = 'Где ключ от подвала?';

  // Без ключа: поиск по тексту игры, без единого запроса к нейросети; только увиденное
  const free = await ask.handle(ID, NORA, { q: Q, lang: 'ru' });
  assert.strictEqual(free.status, 200);
  assert.strictEqual(free.json.reason, 'no-engine');
  assert.deepStrictEqual(free.json.search.map((s) => [s.kind, s.place || '', s.event || '']), [['event', 'Деревня', 'Старик']], 'Пещеры, Ведьмы и ночи нет');
  // «Показать путь»: у реплики события — где оно стоит, чтобы игра поставила метку (карта и номер события)
  assert.deepStrictEqual(free.json.search[0].at, { map: 1, ev: 1 });
  assert.ok(free.json.more.game >= 3, `дальше по игре есть ещё: ${JSON.stringify(free.json.more)}`);
  assert.deepStrictEqual(await ask.price(ID, NORA), { allowed: false, reason: 'no-engine', usd: null });
  const st0 = await ask.handle(ID, OWNER, { stuck: {}, lang: 'ru' });
  assert.deepStrictEqual(st0.json.reason, 'no-place', 'где человек — не знаем: сейва нет, карты из игры нет');
  const st1 = await ask.handle(ID, OWNER, { stuck: { mapId: 1, self: [] }, lang: 'ru' });
  assert.deepStrictEqual(st1.json.stuck, { place: 'Деревня', exits: [{ name: 'Пещера', visited: false, ev: 3 }], todo: [{ event: 'Старик', line: 'Старик: Ключ от подвала лежит в колодце.', ev: 1 }], scenes: 0 }, '«Застрял» без нейросети — списком; у строк — событие, на которое можно поставить метку');
  // Кто говорит в «не договорили» — ключ человека (people.speakersAt отдаёт только встреченных): имя в игре открывает его карточку
  ask.deps.people = { view: async () => null, speakersAt: async (gid, person, places) => new Map(gid === ID && places.includes('m1e1') ? [['m1e1', 's0123456789']] : []) };
  const st2 = await ask.handle(ID, OWNER, { stuck: { mapId: 1, self: [] }, lang: 'ru' });
  assert.deepStrictEqual(st2.json.stuck.todo.map((x) => [x.event, x.pid]), [['Старик', 's0123456789']]);
  // Зависший разбор людей не держит бесплатный ответ: ссылки на имена подождут недолго, сам ответ уходит без них
  ask.deps.people = { view: async () => null, speakersAt: () => new Promise(() => {}) };
  const t0 = Date.now();
  const st3 = await ask.handle(ID, OWNER, { stuck: { mapId: 1, self: [] }, lang: 'ru' });
  assert.ok(Date.now() - t0 < 4000, `ответ не ждёт 8 с: ${Date.now() - t0} мс`);
  assert.deepStrictEqual(st3.json.stuck.todo.map((x) => [x.event, x.pid]), [['Старик', undefined]]);
  ask.deps.people = null;

  // Ключ DeepSeek — запросы на поддельный сервер
  let reply = null;
  const { base, seen } = await fakeLLM(t, (body, user) => {
    if (/^You turn/.test(body.messages[0].content)) return { content: { terms: ['ключ', '鍵', 'ведьма'], kind: 'where' } };
    return { content: reply(user) };
  });
  b2Key(t, 'sk-test0123456789abcdef');
  ask.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const cite = (user, re) => user.pieces.findIndex((p) => re.test(p)) + 1;
  reply = (user) => ({ found: true, answer: 'Ключ от подвала лежит в колодце в Деревне — так говорит Старик.', cite: [cite(user, /колодце/)] });
  const price = await ask.price(ID, OWNER);
  assert.ok(price.allowed && price.owner && price.usd[1] > price.usd[0] && price.usd[1] < 0.01, `цена вопроса меньше цента: ${price.usd}`);

  const a1 = await ask.handle(ID, OWNER, { q: Q, lang: 'ru' });
  assert.strictEqual(seen.length, 1, 'игра на языке человека, без спойлеров — вопрос не переписываем: один запрос');
  const pieces = seen[0].user.pieces.join('\n');
  assert.match(pieces, /\[1\] Place «Деревня», event «Старик»: Старик: Ключ от подвала лежит в колодце\./);
  for (const hidden of [/Пещера/, /Ведьма/, /подушкой/, /Подвал теперь открыт/]) assert.doesNotMatch(pieces, hidden, `без спойлеров: ${hidden}`);
  assert.deepStrictEqual([seen[0].body.max_tokens, seen[0].user.answer_language, seen[0].user.question, Object.keys(seen[0].user)], [400, 'Russian', Q, ['game', 'question', 'kind', 'pieces', 'answer_language']]);
  assert.deepStrictEqual([a1.status, a1.json.found, a1.json.answer], [200, true, 'Ключ от подвала лежит в колодце в Деревне — так говорит Старик.']);
  assert.deepStrictEqual(a1.json.sources.map((s) => [s.n, s.kind, s.place, s.event]), [[1, 'event', 'Деревня', 'Старик']]);
  assert.ok(a1.json.usd > 0 && tl.spent.length === 1, 'DeepSeek — $ в счётчик');
  assert.ok(seen[0].user.pieces.join('').length <= ask.PIECES_CHARS + 200, 'куски — в пределах');

  // Тот же вопрос, то же увиденное — из журнала, без запроса
  const again = await ask.handle(ID, OWNER, { q: ' где ключ  от подвала? ', lang: 'ru' });
  assert.deepStrictEqual([seen.length, again.json.cached, again.json.usd, again.json.answer], [1, true, 0, a1.json.answer]);

  // Со спойлерами: в кусках — Пещера, Ведьма (и где дают ключ), ночь
  reply = (user) => ({ found: true, answer: 'Ключ у Ведьмы в Пещере: она отдаст его за зелье.', cite: [cite(user, /Ведьма:/)] });
  const a2 = await ask.handle(ID, OWNER, { q: Q, lang: 'ru', spoilers: true });
  assert.strictEqual(seen.length, 3, 'со спойлерами — сначала слова поиска, потом ответ');
  assert.deepStrictEqual(seen[1].user, { question: Q, game_language: 'Russian', names: [] });
  const all = seen[2].user.pieces.join('\n');
  for (const shown of [/Place «Пещера», event «Ведьма»/, /Item «Ключ от подвала»: Ключ от подвала: Открывает дверь подвала\. \(given at: Пещера, Ведьма\)/, /подушкой/]) assert.match(all, shown);
  assert.deepStrictEqual(a2.json.sources.map((s) => [s.kind, s.spoiler || false]), [['event', true]]);
  assert.ok(!all.includes('given at') || !JSON.stringify(a2.json.sources).includes('given at'), '«где дают» — только в запросе');

  // Ссылка не на кусок (или ответ без ссылок) — «этого нет», и сколько есть дальше по игре
  reply = () => ({ found: true, answer: 'Где-то в замке.', cite: [99] });
  const a3 = await ask.handle(ID, OWNER, { q: 'ключ 鍵 замок', lang: 'ru' });
  assert.deepStrictEqual([a3.json.found, a3.json.answer, a3.json.sources], [false, '', []]);
  assert.deepStrictEqual(Object.keys(a3.json.more), ['game'], `дальше: ${JSON.stringify(a3.json.more)}`);
  assert.ok(a3.json.more.game > 0);
  reply = () => ({ found: true, answer: "I'm sorry, but I can't help with that.", cite: [1] });
  assert.strictEqual((await ask.handle(ID, OWNER, { q: 'колодец старик', lang: 'ru' })).json.found, false, 'отказ — не ответ');

  // «Застрял»: где он сейчас (из игры), куда отсюда, с кем ещё не говорил, «Путь»
  reply = (user) => ({ found: true, answer: 'Сходите в Пещеру — вы там ещё не были.', cite: [cite(user, /^\[\d+\] Exits/)] });
  const s1 = await ask.handle(ID, NORA, { stuck: { mapId: 1, self: [] }, lang: 'ru' }).catch((e) => e);
  assert.deepStrictEqual([s1.status, s1.json.reason], [403, 'ask-off'], 'людям — только если владелец разрешил');
  const s2 = await ask.handle(ID, OWNER, { stuck: { mapId: 1, self: [] }, lang: 'ru' });
  const stuckIn = seen.at(-1).user;
  assert.deepStrictEqual([seen.at(-1).body.messages[0].content === ask.nextPrompt('ru'), stuckIn.spoilers, stuckIn.place], [true, false, 'Деревня'], 'кнопка без слов — «Что делать дальше?»');
  assert.ok(stuckIn.pieces.some((p) => /Exits from «Деревня»: «Пещера» — not visited yet/.test(p)));
  assert.ok(stuckIn.pieces.some((p) => /Not done yet at «Деревня»: «Старик»: Старик: Ключ от подвала лежит в колодце\./.test(p)));
  assert.ok(stuckIn.pieces.some((p) => /Recent path of the player: place: Деревня/.test(p)));
  assert.ok(!stuckIn.pieces.some((p) => /Ведьма|подушкой/.test(p)));
  assert.deepStrictEqual([s2.json.found, s2.json.sources[0].kind, s2.json.sources[0].text], [true, 'exits', 'Пещера'], 'человеку — названия, не текст запроса');
  const n0 = seen.length;
  await ask.handle(ID, OWNER, { stuck: { mapId: 1, self: ['1,1,A'] }, lang: 'ru' });
  assert.ok(!seen.at(-1).user.pieces.some((p) => /^\[\d+\] Not done yet/.test(p)) && seen.length === n0 + 1, 'Старик уже договорил (свой переключатель из игры)');

  // Люди: выключено — 403 и ни запроса; включено — до потолка дня на всех и PER_PERSON вопросов на человека
  const n1 = seen.length;
  assert.deepStrictEqual((await ask.handle(ID, NORA, { q: Q, lang: 'ru' })).status, 403);
  assert.deepStrictEqual(await ask.price(ID, NORA), { allowed: false, reason: 'ask-off', usd: null });
  setOpt('ask_people', true);
  setOpt('ask_daily_cents', 20);
  reply = (user) => ({ found: true, answer: 'В колодце в Деревне.', cite: [cite(user, /колодце/)] });
  const p1 = await ask.handle(ID, NORA, { q: 'колодец где ключ', lang: 'ru' });
  assert.deepStrictEqual([p1.status, p1.json.found, seen.length], [200, true, n1 + 1]);
  const row = await db.get('SELECT user_id, qhash, answer, usd FROM ask_log WHERE user_id = ?', [NORA.id]);
  assert.ok(row && row.usd > 0 && !/колодец где ключ/.test(JSON.stringify(row)), 'в журнале — отпечаток вопроса, не текст');
  const pr = await ask.price(ID, NORA);
  assert.ok(pr.allowed && pr.capLeft <= 20 && pr.capLeft > 19, `осталось на сегодня: ${pr.capLeft}`);
  await db.run("INSERT INTO ask_log (user_id, game_id, qhash, usd, at) VALUES ('u00000000000000b2', ?, 'x', 0.25, ?)", [ID, Date.now()]);
  const capped = await ask.handle(ID, NORA, { q: 'другой вопрос про ключ', lang: 'ru' });
  assert.deepStrictEqual([capped.status, capped.json.reason, seen.length], [429, 'ask-cap', n1 + 1], 'потолок дня — ни запроса');
  assert.deepStrictEqual(await ask.price(ID, NORA), { allowed: false, reason: 'ask-cap', usd: null, capLeft: 0 });
  assert.strictEqual((await ask.handle(ID, OWNER, { q: 'ещё вопрос про ключ', lang: 'ru' })).status, 200, 'владелец спрашивает без потолка');
  const td = await ask.today();
  assert.ok(td.people.usd > 0.25 && td.people.asked === 2 && td.owner.asked >= 4 && td.cap === 20 && td.on === true, JSON.stringify(td));
  // Модели нет в таблице цен, и служба цену не назвала: человеку в счёт дня — худший случай (цент), иначе потолок не наполнялся бы
  // никогда; владельцу — как есть
  {
    const noPrice = t.mock.method(llm, 'llmConfig', () => ({ base: llm.DEEPSEEK.base, model: 'no-price-model', key: 'k' }));
    options.setOption('ask_daily_cents', 1000);
    const was = await ask.spentToday();
    const unpriced = await ask.handle(ID, NORA, { q: 'колодец чей ключ', lang: 'ru' });
    assert.deepStrictEqual([unpriced.status, unpriced.json.found, unpriced.json.usd], [200, true, 0]);
    assert.ok(Math.abs((await ask.spentToday()) - was - 0.01) < 1e-9, 'в счёте дня — цент');
    const ownerWas = (await ask.today()).owner.usd;
    assert.strictEqual((await ask.handle(ID, OWNER, { q: 'колодец чей это ключ', lang: 'ru' })).status, 200);
    assert.strictEqual((await ask.today()).owner.usd, ownerWas, 'владельцу без потолка лишнего не пишем');
    // Своя модель на этой машине или в домашней сети цену не называет, и платить за неё некому: в счёт дня — ничего
    const local = async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"a":1}' } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    for (const b of ['http://localhost:11434/v1', 'http://127.0.0.1:8080/v1', 'http://ollama:11434/v1', 'http://192.168.1.20:1234/v1', 'http://host.docker.internal:11434/v1', 'http://[::1]:11434/v1']) {
      assert.strictEqual((await llm.askJSON({ system: 's', user: 'u' }, { base: b, model: 'gemma', key: '' }, { fetch: local })).cost, 0, b);
    }
    for (const b of ['https://openrouter.ai/api/v1', 'https://api.example.com/v1', 'http://8.8.8.8/v1', 'http://172.32.0.1/v1']) {
      assert.strictEqual((await llm.askJSON({ system: 's', user: 'u' }, { base: b, model: 'gemma', key: 'k' }, { fetch: local })).cost, null, b);
    }
    assert.strictEqual(ask.billed(NORA, 0, false), 0);
    options.setOption('ask_daily_cents', 20);
    noPrice.mock.restore();
  }
  // Поиск без нейросети — и людям, и при потолке
  assert.strictEqual((await ask.handle(ID, NORA, { q: Q, lang: 'ru', search: true })).json.search.length, 1);

  // «Кто это» — люди игры («Кто есть кто»): встреченные, без спойлеров — только «с начала»
  ask.deps.people = { view: async () => ({ people: [
    { id: 'a1', name: 'Ария', met: true, role: 'дочь Старика', start: [{ t: 'Живёт в Деревне.' }], full: [{ t: 'Потом уходит с Ведьмой.' }] },
    { id: 'a2', name: 'Ведьма', met: false, role: 'колдунья', start: [{ t: 'Живёт в Пещере.' }], full: [] }] }) };
  reply = (user) => ({ found: true, answer: 'Ария — дочь Старика, живёт в Деревне.', cite: [cite(user, /Character «Ария»/)] });
  const whoAnswer = await ask.handle(ID, OWNER, { q: 'Кто такая Ария?', lang: 'ru' });
  const who = seen.at(-1).user.pieces.join('\n');
  assert.match(who, /Character «Ария»: дочь Старика Живёт в Деревне\./);
  assert.doesNotMatch(who, /уходит с Ведьмой|колдунья/);
  // Имя встреченного в источниках — ссылка на него (pid); у невстреченного ссылки нет (sourceOf: только при seen)
  assert.deepStrictEqual(whoAnswer.json.sources.filter((s) => s.kind === 'person').map((s) => [s.event, s.pid]), [['Ария', 'a1']]);

  // Ни ошибок с длиной, ни записи в папку игры
  assert.strictEqual((await ask.handle(ID, OWNER, { q: 'x'.repeat(301), lang: 'ru' })).status, 400);
  assert.strictEqual((await ask.handle(ID, OWNER, { lang: 'ru' })).status, 400);
  assert.strictEqual(fs.readdirSync(root, { recursive: true }).sort().join('|'), before, 'в папку игры ничего не записано');

  // Денег нет (402): ответа нет — те же куски поиском, отметка «нейросеть без денег»
  const { base: base2 } = await fakeLLM(t, () => ({ status: 402, text: '{"error":{"message":"Insufficient Balance"}}' }));
  ask.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base2), init);
  const broke = await ask.handle(ID, OWNER, { q: 'ключ старик', lang: 'ru' });
  assert.deepStrictEqual([broke.status, broke.json.reason, broke.json.search.length > 0, tl.marked], [200, 'quota', true, ['llm']]);
});

// «Что делать дальше?» (ask.js, stuck без слов): Деревня — Старик (5,5) и Стражник (8,6, только при «Подвал открыт»), Сад (12,3) —
// сцена галереи, которую никто не видел, ждёт «Подвал открыт»; его включает Ведьма в Пещере (там не были)
function askNextGame(t) {
  const SPRITE = { characterName: 'People1', characterIndex: 0, tileId: 0 };
  const page = (list, conditions = {}, image = SPRITE) => ({ conditions, trigger: 0, image, list: [...list, askCmd(0, [])] });
  return gmGame(t, {
    'System.json': { switches: ['', 'Подвал открыт'], variables: [] },
    'Actors.json': [null, { id: 1, name: 'Ария' }],
    'MapInfos.json': [null, { id: 1, name: 'MAP001' }, { id: 2, name: 'MAP002' }],
    'Map001.json': { displayName: 'Деревня', events: [null,
      { id: 1, name: 'Старик', x: 5, y: 5, pages: [page([...askSay('Старик', 'Ключ от подвала лежит в колодце.'), askCmd(123, ['A', 0])]), page(askSay('Старик', 'Удачи тебе.'), { selfSwitchValid: true, selfSwitchCh: 'A' })] },
      { id: 2, name: 'Стражник', x: 8, y: 6, pages: [page(askSay('Стражник', 'Подвал теперь открыт, заходи.'), { switch1Valid: true, switch1Id: 1 })] },
      { id: 3, name: 'Дверь', x: 0, y: 0, pages: [page([askCmd(201, [0, 2, 5, 5, 0, 0])])] },
      { id: 4, name: 'Сад', x: 12, y: 3, pages: [page([askCmd(231, [1, 'garden', 0, 0, 0, 0, 100, 100, 255, 0]), ...askSay('Ария', 'Цветы уже распустились…')], { switch1Valid: true, switch1Id: 1 })] },
      // Hollow: невидимый триггер без картинки и босс с картинкой рядом с героем — игроку их имена ничего не дают или говорят наперёд
      { id: 5, name: '最初の入室', x: 6, y: 6, pages: [page([], {}, { characterName: '', characterIndex: 0, tileId: 0 })] },
      { id: 6, name: 'ボス5', x: 4, y: 6, pages: [page([])] }] },
    'Map002.json': { displayName: 'Пещера', events: [null,
      { id: 1, name: 'Ведьма', x: 3, y: 3, pages: [page([...askSay('Ведьма', 'Ключ от подвала у меня, отдам за зелье.'), askCmd(121, [1, 1, 0])])] }] },
  });
}

test('что делать дальше: кнопкой без слов — где он, кто рядом, отряд, последние реплики, невиденное впереди без названия; живое из игры главнее сейва; название невиденного из ответа долой; цена на кнопке, потолок людей — как у вопросов', async (t) => {
  const ask = require('../src/services/ask.js');
  const askIndex = require('../src/services/askIndex.js');
  const gallery = require('../src/services/gallery.js');
  const llm = require('../src/services/llm.js');
  const options = require('../src/utils/options.js');
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  const db = await askDb(t);
  await db.exec('CREATE TABLE recaps (user_id TEXT NOT NULL, game_id TEXT NOT NULL, lang TEXT NOT NULL, upto TEXT, text TEXT, usd REAL, at INTEGER, PRIMARY KEY (user_id, game_id, lang))');
  const ID = 'Ask_Next';
  const rig = await titlesRig(t, ID);
  const root = askNextGame(t);
  const before = fs.readdirSync(root, { recursive: true }).sort().join('|');
  rig.index.albums.push({ key: 'scenes/m1e4/s', kind: 'cg', script: true, files: ['a.png'], ev: 'm1e4', title: 'Ночной праздник с Арией' });
  t.mock.method(gallery, 'contentRoot', async (x) => (x === ID ? root : null));
  require('../src/services/sceneUnlock.js').forget(ID);
  await db.run('INSERT INTO games (id, title, text_lang) VALUES (?, ?, ?)', [ID, 'Колодец', JSON.stringify({ main: 'ru', original: 'ru' })]);
  await db.run("INSERT INTO recaps (user_id, game_id, lang, upto, text, usd, at) VALUES ('owner', ?, 'ru', 'x', 'Вы пришли в Деревню и узнали от Старика про колодец.', 0, ?)", [ID, Date.now()]);
  const jroot = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-next-'));
  t.after(() => fs.rmSync(jroot, { recursive: true, force: true }));
  const NORA = { id: 'u00000000000000a1', isOwner: false };
  const OWNER = { id: 'owner', isOwner: true };
  const who = (p) => (p && !p.isOwner ? p.id : 'owner');
  const journals = Object.fromEntries([NORA, OWNER].map((p) => [who(p), createJournal(path.join(jroot, who(p)))]));
  t.mock.method(personStores, 'storesFor', (p) => ({ journal: journals[who(p)], root: path.join(jroot, 'saves', who(p)) }));
  // Сейв владельца: Деревня, герой у Старика (5,6), Ария 3 уровня, 50 золотых, «Подвал открыт» выключен; в «Пути» — разговор со Стариком
  fs.mkdirSync(path.join(jroot, 'saves', 'owner', ID), { recursive: true });
  fs.writeFileSync(path.join(jroot, 'saves', 'owner', ID, 'file1.json'), JSON.stringify({ switches: { _data: [null, false] }, variables: { _data: [] }, selfSwitches: { _data: {} },
    party: { _items: {}, _actors: [1], _gold: 50 }, actors: { _data: [null, { _name: 'Ария', _level: 3 }] }, map: { _mapId: 1 }, player: { _x: 5, _y: 6 } }));
  for (const j of Object.values(journals)) await j.add(ID, { kind: 'map', label: 'Деревня', mapId: 1 });
  await journals.owner.add(ID, { kind: 'scene', label: 'Старик', key: '1:1:4', mapId: 1 });
  // Пересказ кончается записью текущего прохождения — только такой «Что делать дальше?» берёт в куски
  await db.run("UPDATE recaps SET upto = ? WHERE user_id = 'owner'", [(await journals.owner.list(ID, { line: 'now' })).at(-1).id]);
  const tl = b2Translate();
  const recap = require('../src/services/recap.js');
  Object.assign(ask.deps, { translate: tl, fetch: null, backoff: [1], wait: 20000 });
  askIndex.deps.translate = tl;
  recap.deps.translate = tl;
  t.after(() => { Object.assign(ask.deps, { translate: null, fetch: null, backoff: null, wait: 20000, people: null }); askIndex.deps.translate = null; recap.deps.translate = null; });
  const setOpt = (name, v) => { options.setOption(name, v); t.after(() => options.setOption(name, null)); };

  let reply = null;
  const { base, seen } = await fakeLLM(t, (body, user) => ({ content: reply(user) }));
  b2Key(t, 'sk-test0123456789abcdef');
  ask.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const cite = (user, re) => user.pieces.findIndex((p) => re.test(p)) + 1;

  // Цена — на кнопке: дешевле вопроса (без переписывания, кусков меньше)
  const price = await ask.price(ID, OWNER);
  assert.ok(price.next[1] > price.next[0] && price.next[1] < price.usd[1], `цена «дальше»: ${price.next} при вопросе ${price.usd}`);

  // Окно игры, без спойлеров: место и отряд — из сейва, реплики — разговора из «Пути»; невиденное — без названия, и где ставится
  // условие — только картой (в Пещере он не был)
  reply = (user) => ({ found: true, answer: 'Загляните на «Ночной праздник с Арией». Сходите в Пещеру — вы там ещё не были.', cite: [cite(user, /^\[\d+\] Exits/), cite(user, /^\[\d+\] Not seen yet/)] });
  const a1 = await ask.handle(ID, OWNER, { stuck: {}, lang: 'ru' });
  const q1 = seen.at(-1);
  assert.strictEqual(q1.body.messages[0].content, ask.nextPrompt('ru'));
  assert.deepStrictEqual([Object.keys(q1.user), q1.user.place, q1.user.spoilers, q1.body.max_tokens], [['game', 'place', 'spoilers', 'pieces', 'answer_language'], 'Деревня', false, 250]);
  const p1 = q1.user.pieces.join('\n');
  for (const shown of [/Exits from «Деревня»: «Пещера» — not visited yet/, /Near the player at «Деревня»: «Старик» \(1 step away\)/, /Party: Ария \(level 3\); gold 50/,
    /Last lines the player saw: Старик: Ключ от подвала лежит в колодце\./, /Previously in the game \(summary of what the player saw\): Вы пришли в Деревню/,
    /Not seen yet: Something the player has not seen yet \(never name or describe it\) starts at «Деревня» \(talk to it\); needs: something has to happen first, at «Пещера»(\n|$)/]) assert.match(p1, shown);
  for (const hidden of [/Ночной праздник|«Сад»|Подвал открыт|Пещера — Ведьма|Ведьма:|Подвал теперь открыт|Стражник/, /最初の入室|ボス5/, /switch|variable|a value/]) assert.doesNotMatch(p1, hidden, `без спойлеров: ${hidden}`);
  // Hollow: ответ «нужно установить переключатель» — слова движка игроку не говорят ничего
  assert.match(q1.body.messages[0].content, /Never mention switches, variables, values, self switches or events/);
  assert.ok(p1.length <= ask.NEXT_CHARS + 200, 'кусков — меньше, чем у вопроса');
  assert.deepStrictEqual([a1.json.found, a1.json.answer], [true, 'Сходите в Пещеру — вы там ещё не были.'], 'предложение с названием невиденной сцены вычеркнуто');
  assert.deepStrictEqual(a1.json.sources.map((s) => [s.kind, s.text, s.spoiler || false]), [['exits', 'Пещера', false], ['ahead', '', true]]);
  // «Показать путь»: у «Куда можно пройти» — событие-переход на этой карте; у невиденного («ahead») — ничего: метка раскрыла бы место
  assert.deepStrictEqual([a1.json.sources[0].go, a1.json.sources[1].go, a1.json.sources[1].at], [[{ name: 'Пещера', ev: 3 }], undefined, undefined]);
  assert.deepStrictEqual([a1.json.sources[1].place, a1.json.sources[1].event, a1.json.sources[1].title], ['Деревня', undefined, undefined], 'человеку — только место: ни названия, ни события');
  assert.ok(a1.json.usd > 0 && tl.spent.length === 1, 'расход — в счётчик нейросети');
  // Тот же сейв, тот же «Путь» — даром
  const again = await ask.handle(ID, OWNER, { stuck: {}, lang: 'ru' });
  assert.deepStrictEqual([again.json.cached, again.json.answer, seen.length], [true, a1.json.answer, 1]);

  // Со спойлерами: название и кто ставит условие — в запросе
  reply = (user) => ({ found: true, answer: 'Сходите к Ведьме в Пещеру: после неё откроется «Ночной праздник с Арией».', cite: [cite(user, /^\[\d+\] Not seen yet/)] });
  const a2 = await ask.handle(ID, OWNER, { stuck: {}, lang: 'ru', spoilers: true });
  const p2 = seen.at(-1).user.pieces.join('\n');
  assert.match(p2, /Near the player at «Деревня»: «Старик» \(1 step away\); «ボス5» \(1 step away\)(\n|$)/, 'со спойлерами босс назван; невидимый триггер — никогда');
  for (const shown of [/Not seen yet: Scene «Ночной праздник с Арией», not seen yet, starts at «Деревня», «Сад» \(talk to it\); needs: «Подвал открыт» — not yet, at «Пещера — Ведьма»/]) assert.match(p2, shown);
  assert.match(a2.json.answer, /Ночной праздник с Арией/, 'со спойлерами название остаётся');

  // Из самой игры: живые переключатели главнее сейва («Подвал открыт» уже включён), герой у Стражника, свои реплики и отряд
  const live = { sw: [1], vars: [[5, 2]], items: [], x: 7, y: 6, party: [{ name: 'Ария', level: 5 }, { name: '', level: 1 }], gold: 120, lines: ['Стражник: Подвал теперь открыт, заходи.'] };
  reply = (user) => ({ found: true, answer: 'Поговорите со Стражником — подвал открыт.', cite: [cite(user, /^\[\d+\] Near/)] });
  // Имена — как их пишет «Кто есть кто» (people.shownNames): модели — парами, где написание другое
  ask.deps.people = { view: async () => null, shownNames: async (gid, l) => new Map(gid === ID && l === 'ru' ? [['Стражник', 'Страж Ханс'], ['Ария', 'Ария']] : []) };
  const a3 = await ask.handle(ID, OWNER, { stuck: { mapId: 1, self: ['1,1,A'], live }, lang: 'ru' });
  assert.deepStrictEqual([seen.at(-1).user.names, Object.keys(seen.at(-1).user).at(-1)], [[{ name: 'Стражник', as: 'Страж Ханс' }], 'answer_language']);
  assert.match(seen.at(-1).body.messages[0].content, /a name listed in "names" — exactly as its "as"/);
  const p3 = seen.at(-1).user.pieces.join('\n');
  for (const shown of [/Near the player at «Деревня»: «Стражник» \(1 step away\); «Старик» \(3 steps away\)/, /Party: Ария \(level 5\); gold 120/,
    /Last lines the player saw: Стражник: Подвал теперь открыт, заходи\./, /Place «Деревня», event «Стражник»: Стражник: Подвал теперь открыт/,
    /Not seen yet: Something the player has not seen yet \(never name or describe it\) starts at «Деревня» \(talk to it\); all it needs is done/]) assert.match(p3, shown);
  assert.strictEqual((p3.match(/event «Старик»/g) || []).length, 1, 'реплики этой карты — только страницы, что сейчас в силе');
  assert.doesNotMatch(p3, /Not done yet at «Деревня»: «Старик»/, 'Старик уже договорил (свой переключатель из игры)');
  assert.strictEqual(a3.json.found, true);
  // Тот же миг — даром; отошёл — заново
  const n3 = seen.length;
  assert.strictEqual((await ask.handle(ID, OWNER, { stuck: { mapId: 1, self: ['1,1,A'], live }, lang: 'ru' })).json.cached, true);
  // «Куда можно пройти»: тот же запрос с search: true — даром и без нейросети, выходы приходят и когда ключ есть и модель уже отвечала
  const nWhere = seen.length;
  const where = await ask.handle(ID, OWNER, { stuck: { mapId: 1, self: ['1,1,A'], live }, lang: 'ru', search: true });
  assert.deepStrictEqual([where.json.usd, where.json.stuck.place, where.json.stuck.exits.map((x) => [x.name, x.ev]), seen.length], [0, 'Деревня', [['Пещера', 3]], nWhere]);
  // Ответ — только название невиденного: вычеркнуть — ничего не остаётся; это сбой, а не «нет»: повтор снова спросит
  reply = (user) => ({ found: true, answer: 'Ночной праздник с Арией ждёт.', cite: [cite(user, /^\[\d+\] Not seen yet/)] });
  const away = { stuck: { mapId: 1, self: ['1,1,A'], live: { ...live, x: 12, y: 4 } }, lang: 'ru' };
  const a4 = await ask.handle(ID, OWNER, away);
  assert.match(seen.at(-1).user.pieces.join('\n'), /Near the player at «Деревня»: «Стражник» \(6 steps away\)(\n|$)/);
  assert.deepStrictEqual([a4.json.found, a4.json.answer, a4.json.stuck.place, seen.length], [false, '', 'Деревня', n3 + 1]);
  await ask.handle(ID, OWNER, away);
  assert.strictEqual(seen.length, n3 + 2, 'вычеркнутый ответ не запомнен');

  // Сцена-гость найденного альбома: событие у неё своё и ещё не встречено — её название тоже долой, а название альбома остаётся, даже если
  // так же зовётся ещё один невстреченный гость
  rig.index.albums.push({ key: 'scenes/m1e1/t', kind: 'cg', script: true, files: ['b.png'], ev: 'm1e1', title: 'Разговор у колодца', scenes: [{ t: 'Разговор у колодца', f: [0] }, { t: 'Тайная встреча', f: [0], ev: 'm2e1p0' }, { t: 'Разговор у колодца (2)', f: [0], ev: 'm2e1p0' }] });
  reply = (user) => ({ found: true, answer: 'Вспомните разговор у колодца. Впереди тайная встреча. Сходите в Пещеру.', cite: [cite(user, /^\[\d+\] Exits/)] });
  const a5 = await ask.handle(ID, OWNER, { stuck: { mapId: 1, self: ['1,1,A'], live: { ...live, x: 11, y: 4 } }, lang: 'ru' });
  assert.strictEqual(a5.json.answer, 'Вспомните разговор у колодца. Сходите в Пещеру.');

  // Люди — как вопросы: выключено — 403; потолок дня — 429, без запроса к нейросети
  const n4 = seen.length;
  assert.strictEqual((await ask.handle(ID, NORA, { stuck: {}, lang: 'ru' })).json.reason, 'ask-off');
  setOpt('ask_people', true);
  setOpt('ask_daily_cents', 1);
  await db.run("INSERT INTO ask_log (user_id, game_id, qhash, usd, at) VALUES ('u00000000000000b2', ?, 'x', 0.05, ?)", [ID, Date.now()]);
  const capped = await ask.handle(ID, NORA, { stuck: { mapId: 1, self: [], live }, lang: 'ru' });
  assert.deepStrictEqual([capped.status, capped.json.reason, seen.length], [429, 'ask-cap', n4]);
  assert.strictEqual(fs.readdirSync(root, { recursive: true }).sort().join('|'), before, 'в папку игры ничего не записано');
});

test('спросить игру: потолок дня и вопросы человека держатся и при вопросах разом; сбой ответа нейросети не запоминается как «нет»; без спойлеров — виденная сцена за дюжиной невиденных, «Застрял» — только на своей карте; кеш — по сейву; ключа нет в выводе', async (t) => {
  const ask = require('../src/services/ask.js');
  const askIndex = require('../src/services/askIndex.js');
  const gallery = require('../src/services/gallery.js');
  const sceneLines = require('../src/services/sceneLines.js');
  const llm = require('../src/services/llm.js');
  const options = require('../src/utils/options.js');
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  const db = await askDb(t);
  const ID = 'Ask_Race';
  const rig = await titlesRig(t, ID);
  const root = askGame(t);
  t.mock.method(gallery, 'contentRoot', async (x) => (x === ID ? root : null));
  require('../src/services/sceneUnlock.js').forget(ID);
  await db.run('INSERT INTO games (id, title, text_lang) VALUES (?, ?, ?)', [ID, 'Колодец', JSON.stringify({ main: 'ru', original: 'ru' })]);
  const jroot = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-race-'));
  t.after(() => fs.rmSync(jroot, { recursive: true, force: true }));
  const NORA = { id: 'u00000000000000a1', isOwner: false };
  const LENA = { id: 'u00000000000000c3', isOwner: false };
  const OWNER = { id: 'owner', isOwner: true };
  const who = (p) => (p && !p.isOwner ? p.id : 'owner');
  const journals = Object.fromEntries([NORA, LENA, OWNER].map((p) => [who(p), createJournal(path.join(jroot, who(p)))]));
  // Сейвы — у каждого свои: <saves>/<человек>/<игра>/file1.json
  t.mock.method(personStores, 'storesFor', (p) => ({ journal: journals[who(p)], root: path.join(jroot, 'saves', who(p)) }));
  const save = (p, sw) => {
    fs.mkdirSync(path.join(jroot, 'saves', who(p), ID), { recursive: true });
    fs.writeFileSync(path.join(jroot, 'saves', who(p), ID, 'file1.json'), JSON.stringify({ switches: { _data: sw }, variables: { _data: [] }, selfSwitches: { _data: {} }, party: { _items: {} }, map: { _mapId: 1 } }));
  };
  for (const j of Object.values(journals)) await j.add(ID, { kind: 'map', label: 'Деревня', mapId: 1 });
  const tl = b2Translate();
  Object.assign(ask.deps, { translate: tl, fetch: null, backoff: [1], wait: 20000 });
  askIndex.deps.translate = tl;
  t.after(() => { Object.assign(ask.deps, { translate: null, fetch: null, backoff: null, wait: 20000, people: null }); askIndex.deps.translate = null; });
  const setOpt = (name, v) => { options.setOption(name, v); t.after(() => options.setOption(name, null)); };
  const KEY = 'sk-test0123456789abcdef';
  let reply = null;
  const { base, seen } = await fakeLLM(t, (body, user) => (reply === 'deny' ? { status: 401, text: JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }) } : { content: reply(user) }));
  b2Key(t, KEY);
  // Ответ нейросети — не сразу: вопросы разом успевают встретиться
  ask.deps.fetch = async (url, init) => { await new Promise((r) => setTimeout(r, 150)); return nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init); };
  const cite = (user, re) => user.pieces.findIndex((p) => re.test(p)) + 1;
  const good = (user) => ({ found: true, answer: 'Ключ от подвала лежит в колодце.', cite: [cite(user, /колодце/)] });
  reply = good;
  const QS = ['колодец ключ', 'старик ключ', 'ключ подвал', 'колодец старик ключ', 'подвал ключ колодец'];

  // Потолок дня — один вопрос: из пяти разом к нейросети уходит один, остальным — «деньги кончились»
  setOpt('ask_people', true);
  setOpt('ask_daily_cents', 1);
  let n0 = seen.length;
  const race = await Promise.all(QS.map((q) => ask.handle(ID, NORA, { q, lang: 'ru' })));
  assert.strictEqual(seen.length - n0, 1, 'потолок в один вопрос — одно обращение к нейросети');
  assert.deepStrictEqual(race.map((r) => r.status).sort(), [200, 429, 429, 429, 429]);
  assert.ok(race.filter((r) => r.status === 429).every((r) => r.json.reason === 'ask-cap'));
  // Вопрос долетел — место освободилось: потрачено меньше цента, следующий проходит
  assert.strictEqual((await ask.handle(ID, NORA, { q: 'ключ в колодце', lang: 'ru' })).status, 200);

  // Вопросов на человека — PER_PERSON: у Лены их уже на один меньше, из пяти разом проходит один
  setOpt('ask_daily_cents', 1000);
  for (let i = 0; i < ask.PER_PERSON - 1; i++) await db.run('INSERT INTO ask_log (user_id, game_id, qhash, usd, at) VALUES (?, ?, ?, 0, ?)', [LENA.id, ID, `x${i}`, Date.now()]);
  n0 = seen.length;
  // Вопросы — другие: ответы на Норины при том же увиденном взялись бы из кеша даром
  const many = await Promise.all(QS.map((q) => ask.handle(ID, LENA, { q: `${q} снова`, lang: 'ru' })));
  assert.deepStrictEqual([seen.length - n0, many.map((r) => r.json.reason || r.status).sort()], [1, [200, 'ask-limit', 'ask-limit', 'ask-limit', 'ask-limit']]);

  // Сбой ответа: не JSON, «нашёл» без ссылки — повтор снова спрашивает нейросеть, в кеш «этого нет» не пишется, расход — в счёт
  const Q = 'где ключ от подвала в колодце';
  for (const bad of [() => 'просто слова', () => ({ found: true, answer: 'Где-то в замке.', cite: [] })]) {
    reply = bad;
    n0 = seen.length;
    const r1 = await ask.handle(ID, OWNER, { q: Q, lang: 'ru' });
    const r2 = await ask.handle(ID, OWNER, { q: Q, lang: 'ru' });
    assert.deepStrictEqual([r1.json.found, r2.json.found, r2.json.cached, seen.length - n0], [false, false, undefined, 2], 'сбой — не ответ «нет»: повтор идёт в нейросеть');
  }
  const kept = await db.all("SELECT seen FROM ask_log WHERE user_id = 'owner'");
  assert.ok(kept.length === 4 && kept.every((r) => r.seen.startsWith('fail:')), `сбой — строкой расхода: ${JSON.stringify(kept)}`);
  // Честное «нет» (found: false) — в кеш: повтор даром
  reply = () => ({ found: false, answer: '', cite: [] });
  n0 = seen.length;
  await ask.handle(ID, OWNER, { q: Q, lang: 'ru' });
  const hon = await ask.handle(ID, OWNER, { q: Q, lang: 'ru' });
  assert.deepStrictEqual([hon.json.found, hon.json.cached, seen.length - n0], [false, true, 1]);

  // Кеш — по сейву: те же карты, сцены и концовки, но в новом сейве «Подвал открыт» — ответ заново, со Стражником
  reply = good;
  save(OWNER, [null, false]);
  const QK = 'ключ подвал колодец';
  await ask.handle(ID, OWNER, { q: QK, lang: 'ru' });
  n0 = seen.length;
  assert.strictEqual((await ask.handle(ID, OWNER, { q: QK, lang: 'ru' })).json.cached, true, 'тот же сейв — даром');
  assert.ok(!seen.at(-1).user.pieces.some((p) => /Подвал теперь открыт/.test(p)));
  save(OWNER, [null, true]);
  const after = await ask.handle(ID, OWNER, { q: QK, lang: 'ru' });
  assert.deepStrictEqual([after.json.cached, seen.length - n0], [undefined, 1], 'другой сейв — другой ответ');
  assert.ok(seen.at(-1).user.pieces.some((p) => /Подвал теперь открыт/.test(p)), 'Стражник виден по новому сейву');

  // Без спойлеров виденная сцена не теряется за дюжиной лучших совпадений, которых человек не видел
  for (let i = 1; i <= 13; i++) rig.index.albums.push({ key: `scenes/m1e${10 + i}/s`, kind: 'cg', script: true, files: ['a.png'], ev: `m1e${10 + i}` });
  await journals[NORA.id].add(ID, { kind: 'scene', label: 'x', key: '1:23:0' });
  t.mock.method(sceneLines, 'gameLines', async (g, match, { limit }) => Array.from({ length: 13 }, (_, i) => ({ key: `scenes/m1e${11 + i}/s`, n: 0, kind: 'cg', title: `Сцена ${i + 1}`, stop: 1, hits: 1,
    rank: -50 + i, lines: [{ stop: 1, who: 'Лира', text: `Ключ от подвала, сцена номер ${i + 1}.`, lang: 'orig' }] })).slice(0, limit));
  reply = (user) => ({ found: true, answer: 'Ключ от подвала — в сцене тринадцать.', cite: [cite(user, /сцена номер 13/)] });
  const deep = await ask.handle(ID, NORA, { q: 'ключ подвал сцена', lang: 'ru' });
  const scenesIn = seen.at(-1).user.pieces.filter((p) => /^\[\d+\] Scene/.test(p));
  assert.deepStrictEqual([deep.json.found, scenesIn.length, /сцена номер 13\./.test(scenesIn[0] || '')], [true, 1, true], 'виденная — в запросе, невиденных нет');

  // «Застрял» с картой, где человек не был: без спойлеров — ни выходов, ни реплик Пещеры; со спойлерами — она
  const lost = await ask.handle(ID, NORA, { stuck: { mapId: 2, self: [] }, lang: 'ru', search: true });
  assert.deepStrictEqual([lost.json.reason, /Ведьма|Деревня|Пещера/.test(JSON.stringify(lost.json))], ['no-place', false], JSON.stringify(lost.json));
  const peek = await ask.handle(ID, NORA, { stuck: { mapId: 2, self: [] }, lang: 'ru', search: true, spoilers: true });
  assert.strictEqual(peek.json.stuck.place, 'Пещера');

  // Ключ не приняли (401), служба повторила его в ответе: ключа нет ни в ответе, ни в журнале сервера
  reply = 'deny';
  const logged = [];
  for (const m of ['error', 'warn', 'log']) t.mock.method(console, m, (...a) => { logged.push(a.map(String).join(' ')); });
  const denied = await ask.handle(ID, OWNER, { q: 'старик колодец удача', lang: 'ru', spoilers: true });
  assert.strictEqual(denied.json.reason, 'key');
  assert.ok(!JSON.stringify(denied).includes(KEY) && !logged.join('\n').includes(KEY), `ключ не выводится: ${logged.join(' | ')}`);
});

test('спросить игру и кто есть кто: игру забыли (новая версия, патч только карт) — куски игры и проход людей с диска долой; файла индекса не было — его и не заводим', async (t) => {
  const askIndex = require('../src/services/askIndex.js');
  const people = require('../src/services/people.js');
  const gallery = require('../src/services/gallery.js');
  const media = fs.mkdtempSync(path.join(os.tmpdir(), 'forget-media-'));
  const prev = gallery.mediaDir;
  await askIndex.close();
  gallery.mediaDir = media;
  t.after(async () => { await askIndex.close(); gallery.mediaDir = prev; fs.rmSync(media, { recursive: true, force: true }); });
  assert.strictEqual(await askIndex.dropGame('Forget_Me'), false);
  assert.strictEqual(fs.existsSync(path.join(media, 'ask-index.db')), false, 'никто не спрашивал — файла нет');
  const db = await askIndex.open();
  for (const g of ['Forget_Me', 'Keep_Me']) {
    await db.run('INSERT INTO game (id, stamp, tl, at) VALUES (?, ?, ?, ?)', [g, 's', '', 1]);
    await db.run('INSERT INTO chunk (game, kind, ref, text) VALUES (?, ?, ?, ?)', [g, 'map', 'm1', 'x']);
  }
  assert.strictEqual(await askIndex.dropGame('Forget_Me'), true);
  assert.deepStrictEqual((await db.all('SELECT game FROM chunk UNION SELECT id FROM game')).map((r) => r.game), ['Keep_Me']);
  fs.mkdirSync(path.join(media, 'Forget_Me'));
  fs.writeFileSync(path.join(media, 'Forget_Me', 'people.json'), '{}');
  await people.dropGame('Forget_Me');
  assert.strictEqual(fs.existsSync(path.join(media, 'Forget_Me', 'people.json')), false);
  const server = fs.readFileSync(path.join(API, 'server.js'), 'utf8');
  assert.match(server, /galleryService\.onForget = \(id\) => \{[\s\S]*?askIndex\.dropGame\(id\)[\s\S]*?peopleService\.dropGame\(id\)/);
});

test('сцена: лица кадров для «Заполнить» — из разбора лиц по пути кадра, до трёх, только рамки; другой модели, пустых и нечитаемых нет', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'scene-faces-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.faces = { version: 'fv' };
  svc.tags = { version: 'wd' };
  const files = ['a.png', '@cg/x', 'b.png', 'c.png'];
  svc.cached = async () => ({ scripts: 's', screen: { w: 816, h: 624 }, albums: [{ key: 'k', kind: 'cg', script: true, files }] });
  svc.readJson = async () => ({ steps: [{ k: 'pic', i: 0 }, { k: 'say', l: ['hi'], v: {} }] });
  // Без файла лиц — ответ как раньше, без поля
  assert.ok(!('faces' in (await svc.scene('G', 'k'))));
  const box = (x) => [x, 10, 50, 60, 0.9, 'T', [1, 0, 0, 0], 0, 0, 84, 0];
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  await fsp.writeFile(svc.facesPath('G'), JSON.stringify({ model: 'fv.wd', items: {
    'a.png\n1234': [box(100), box(300), box(500), box(700)],
    '@cg/x\n0123456789abcdef': [box(40)],
    'b.png\n99': [],
    'c.png\n5': '',
    'zzz.png\n1': [box(1)],
  } }));
  const want = { 0: [[100, 10, 50, 60], [300, 10, 50, 60], [500, 10, 50, 60]], 1: [[40, 10, 50, 60]] };
  assert.deepStrictEqual((await svc.scene('G', 'k')).faces, want);
  assert.deepStrictEqual((await svc.scene('G', 'k', null, { want: [], ui: '', known: [], mt: '', client: false, n: 0 })).faces, want, 'и с выбором языка');
  // Лица от другой модели — не наши
  svc.faces = { version: 'other' };
  assert.ok(!('faces' in (await svc.scene('G', 'k'))));
});

test('сценарий «замки без спойлеров»: lockChoices — одинаковые тексты по ИЛИ, ключ #n без базового; замки по оригинальным текстам на любом языке сцены', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const SL = require('../src/services/sceneLangs.js');
  const ch = (o, c) => ({ k: 'choice', o, i: 0, c, b: [null, ...o.slice(1).map(() => [])] });
  // Два одинаковых «...» при другом числе вариантов в «Пути»: выбран хоть один — оба открыты; порядок вопросов не важен
  const a = SL.lockChoices([ch(['...', '...', 'Да'], 'k:1')], [{ key: 'k:1', options: [{ text: '...', picked: 0 }, { text: '...', picked: 2 }] }]);
  assert.deepStrictEqual(a[0].lk, [2], 'Да не выбирали; оба «...» открыты');
  const a2 = SL.lockChoices([ch(['...', '...', 'Да'], 'k:1')], [{ key: 'k:1', options: [{ text: '...', picked: 1 }, { text: '...', picked: 0 }] }]);
  assert.deepStrictEqual(a2[0].lk, [2], 'порядок «выбран / не выбран» не важен');
  // Ключ с #n без базового в «Пути» — вопроса не знаем, замков нет; с базовым — по нему
  assert.strictEqual(SL.lockChoices([ch(['a', 'b'], 'k:5#2')], [{ key: 'k:6', options: [{ text: 'a', picked: 1 }, { text: 'b', picked: 0 }] }])[0].lk, undefined);
  assert.deepStrictEqual(SL.lockChoices([ch(['a', 'b'], 'k:5#2')], [{ key: 'k:5', options: [{ text: 'a', picked: 1 }, { text: 'b', picked: 0 }] }])[0].lk, [1]);
  // Коды плагинов из одного знака игра из «Пути» убирает (rpg-fixes plainText) — здесь так же
  assert.deepStrictEqual(SL.lockChoices([ch(['\\_Да\\_', '\\-Нет', '\\#Уйти'], 'k:1')], [{ key: 'k:1', options: [{ text: 'Да', picked: 1 }, { text: 'Нет', picked: 0 }] }])[0].lk, [1, 2]);
  // Ни один текст не нашёлся — замков нет
  assert.strictEqual(SL.lockChoices([ch(['x', 'y', 'z'], 'k:1')], [{ key: 'k:1', options: [{ text: 'a', picked: 1 }, { text: 'b', picked: 0 }] }])[0].lk, undefined);

  // Сцена на английском: число вариантов в «Пути» другое, тексты там русские — замки по оригиналу, а не по переводу
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-lock-lang-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const media = path.join(root, '_media');
  const gal = new GalleryService();
  gal.setDependencies({ gamesDir: root, mediaDir: media });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const KEY = 'events/00001/Lock';
  await fsp.mkdir(path.join(media, 'A', 'scripts-1'), { recursive: true });
  await fsp.writeFile(gal.indexPath('A'), JSON.stringify({ v: V, builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: {}, albums: [{ key: KEY, kind: 'cg', files: ['img/pictures/a.png'], script: true, title: 'Замок' }] }));
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY), JSON.stringify({ files: ['img/pictures/a.png'], sounds: [], steps: [{ k: 'pic', i: 0 }, { k: 'say', l: ['Вопрос'] },
    { k: 'choice', o: ['Остаться', 'Уйти', 'Ждать'], i: 0, c: 'lk1:3', b: [null, [{ k: 'say', l: ['Ушла'] }], []] }, { k: 'say', l: ['Осталась'] }, { k: 'join', c: 'lk1:3' }] }));
  gal.sceneLangs = async () => ({ v: SL.VERSION, orig: '', langs: [{ code: 'en', n: 2 }], text: { en: { 'Остаться': 'Stay', 'Уйти': 'Leave', 'Ждать': 'Wait', 'Вопрос': 'Question' } } });
  const asked = [{ key: 'lk1:3', options: [{ text: 'Остаться', picked: 1 }, { text: 'Уйти', picked: 0 }] }];
  for (const want of ['orig', 'en']) {
    const s = await gal.scene('A', KEY, null, { want: [want], client: true, asked });
    assert.deepStrictEqual(s.steps.find((x) => x.k === 'choice').lk, [1, 2], want);
  }
  assert.strictEqual((await gal.scene('A', KEY, null, { want: ['en'], client: true })).steps.find((x) => x.k === 'choice').lk, undefined, 'без asked замков нет');
  // Без языков (прежний путь) замки тоже ставятся
  assert.deepStrictEqual((await gal.scene('A', KEY, null, { asked })).steps.find((x) => x.k === 'choice').lk, [1, 2]);
});

// --- Прохождения ---
// Правила записи — в шапке api/src/utils/journal.js (П1–П13); у каждого теста своё начало «Прохождения игрока: …»
const ptJournal = (t, opts) => {
  const { createJournal } = require('../src/utils/journal.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, j: createJournal(root, opts) };
};
const ptLogOf = (root, game = 'G') => JSON.parse(fs.readFileSync(path.join(root, '.journal', game, 'log.json'), 'utf8'));
const ptWrite = (root, name, data, game = 'G') => {
  fs.mkdirSync(path.join(root, '.journal', game), { recursive: true });
  fs.writeFileSync(path.join(root, '.journal', game, name), typeof data === 'string' ? data : JSON.stringify(data));
};
const ptPoint = (root, id, meta, game = 'G') => {
  fs.mkdirSync(path.join(root, '.marks', game), { recursive: true });
  fs.writeFileSync(path.join(root, '.marks', game, `${id}.json`), JSON.stringify({ kind: 'auto', at: 1, ...meta }));
};

test('Прохождения игрока: второе прохождение — те же места и сцены снова, с again; внутри прохождения по разу; номер 2 (П2–П4)', async (t) => {
  const { j } = ptJournal(t);
  const A = 'runaaaa1';
  const B = 'runbbbb2';
  assert.ok((await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 4, line: A })).id);
  assert.ok((await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 6, line: A })).id);
  assert.deepStrictEqual(await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 7, line: A }), { skipped: true }, 'внутри прохождения карта раз');
  const s1 = await j.add('G', { kind: 'scene', label: 'Сцена', key: '3:5:40', playtime: 60, line: A });
  assert.ok(s1.id && !s1.again);
  assert.deepStrictEqual(await j.add('G', { kind: 'scene', label: 'Сцена', key: '3:5:40', playtime: 70, line: A }), { skipped: true });
  // Второе прохождение: «Новая игра», те же карта, сцена и концовка — с again; число прохождений 2
  assert.deepStrictEqual((await j.lines('G')).lines.map((l) => [l.n, l.count]), [[1, 2]]);
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 3, line: B });
  assert.deepStrictEqual((await j.lines('G')).lines.map((l) => l.n), [1], 'прохождение без настоящей записи номера не получает и не видно');
  const m2 = await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 5, line: B });
  assert.strictEqual(m2.again, true);
  const s2 = await j.add('G', { kind: 'scene', label: 'Сцена', key: '3:5:40', playtime: 90, line: B });
  assert.strictEqual(s2.again, true);
  await j.add('G', { kind: 'ending', label: 'Конец', key: 'text:end', playtime: 99, line: A });
  assert.strictEqual((await j.add('G', { kind: 'ending', label: 'Конец', key: 'text:end', playtime: 99, line: B })).again, true);
  const log = await j.list('G');
  assert.deepStrictEqual(log.filter((e) => e.line === B && e.kind !== 'start').map((e) => !!e.again), [true, true, true]);
  const { now, lines } = await j.lines('G');
  assert.strictEqual(now, B);
  assert.deepStrictEqual(lines.map((l) => [l.id, l.n]), [[B, 2], [A, 1]], 'новые первыми');
  // Находки не дублируются: одна карта, одна сцена, одна концовка
  const seen = await j.seen('G');
  assert.deepStrictEqual([seen.maps.size, seen.scenes.size, seen.endings.size, seen.started], [1, 1, 1, true]);
});

test('Прохождения игрока: загрузил сейв первого прохождения — start/load, записи идут в прохождение 1, текущее — 1, ?line=now (П3, П9)', async (t) => {
  const { j } = ptJournal(t);
  const A = 'runaaaa1';
  const B = 'runbbbb2';
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 2, line: A });
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 600, line: A });
  await j.add('G', { kind: 'map', label: 'Город', mapId: 4, playtime: 1200, line: A });
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 2, line: B });
  await j.add('G', { kind: 'scene', label: 'Раз', key: '3:1:1', playtime: 30, line: B });
  assert.strictEqual(await j.current('G'), B);
  const back = await j.add('G', { kind: 'start', how: 'load', label: 'Город', mapId: 4, playtime: 1200, line: A });
  assert.ok(back.id, 'загрузка другого прохождения — разрыв');
  // Запись без line (вкладка не знает) идёт в прохождение загруженного сейва: текущее — A
  assert.strictEqual(await j.current('G'), A);
  const e = await j.add('G', { kind: 'scene', label: 'Два', key: '4:1:1', playtime: 1300 });
  assert.strictEqual((await j.list('G')).find((x) => x.id === e.id).line, A);
  assert.deepStrictEqual((await j.list('G', { line: 'now' })).filter((x) => x.kind !== 'start').map((x) => x.label), ['Лес', 'Город', 'Два']);
  assert.strictEqual((await j.list('G', { line: 'now' }))[0].how, 'new');
  assert.deepStrictEqual((await j.list('G', { line: B })).filter((x) => x.kind === 'scene').map((x) => x.label), ['Раз']);
  assert.deepStrictEqual((await j.lines('G')).lines.find((l) => l.id === B).n, 2);
});

test('Прохождения игрока: «Продолжить» при каждом заходе — start/load текущего с теми же часами отброшен; сейв на час раньше — разрыв; другое прохождение — разрыв всегда (П3)', async (t) => {
  const { j } = ptJournal(t);
  const A = 'runaaaa1';
  const B = 'runbbbb2';
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: A });
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 7200, line: A });
  assert.deepStrictEqual(await j.add('G', { kind: 'start', how: 'load', label: 'Лес', mapId: 3, playtime: 7200, line: A }), { skipped: true });
  assert.deepStrictEqual(await j.add('G', { kind: 'start', how: 'load', label: 'Лес', mapId: 3, playtime: 7200 - 14 * 60, line: A }), { skipped: true }, 'меньше 15 минут назад — не возвращался');
  const back = await j.add('G', { kind: 'start', how: 'load', label: 'Лес', mapId: 3, playtime: 7200 - 3600, line: A });
  assert.ok(back.id, 'на час раньше — человек вернулся назад');
  assert.deepStrictEqual(await j.add('G', { kind: 'start', how: 'load', label: 'Лес', mapId: 3, playtime: 7200 - 3600, line: A }), { skipped: true }, 'тот же разрыв чаще раза в 10 с — один');
  await j.add('G', { kind: 'start', how: 'new', label: 'Город', mapId: 4, playtime: 1, line: B });
  await j.add('G', { kind: 'map', label: 'Город', mapId: 4, playtime: 100, line: B });
  assert.ok((await j.add('G', { kind: 'start', how: 'load', label: 'Лес', mapId: 3, playtime: 7200, line: A })).id, 'другое прохождение — всегда');
  assert.deepStrictEqual((await j.list('G')).filter((e) => e.kind === 'start').map((e) => [e.how, e.line]), [['new', A], ['load', A], ['new', B], ['load', A]]);
});

test('Прохождения игрока: сейв без номера — две загрузки с legacy дают одно «Раньше» с номером 0 (П1, П2)', async (t) => {
  const { j } = ptJournal(t);
  await j.add('G', { kind: 'start', how: 'load', label: 'Город', mapId: 4, playtime: 50400, line: 'legacy' });
  await j.add('G', { kind: 'map', label: 'Город', mapId: 4, playtime: 50400, line: 'legacy' });
  await j.add('G', { kind: 'start', how: 'load', label: 'Лес', mapId: 3, playtime: 40000, line: 'legacy' });
  await j.add('G', { kind: 'scene', label: 'Раз', key: '3:1:1', playtime: 40010, line: 'legacy' });
  const { lines, now } = await j.lines('G');
  assert.deepStrictEqual(lines.map((l) => [l.id, l.n]), [['legacy', 0]]);
  assert.strictEqual(now, 'legacy');
  assert.strictEqual((await j.runs('G')).get('legacy'), 0);
});

test('Прохождения игрока: незнакомый номер — start/load на 14 ч уходит в «Раньше» (same: legacy); на 30 с и со start/new — своё прохождение (П12)', async (t) => {
  const { j, root } = ptJournal(t);
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: 'runaaaa1' });
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 3, line: 'runaaaa1' });
  // Сейв со старым случайным номером: 14 часов игры — это не новое прохождение
  const old = await j.add('G', { kind: 'start', how: 'load', label: 'Город', mapId: 4, playtime: 14 * 3600, line: 'oldrand01' });
  assert.ok(old.id);
  await j.add('G', { kind: 'map', label: 'Город', mapId: 4, playtime: 14 * 3600 + 5, line: 'oldrand01' });
  const table = JSON.parse(fs.readFileSync(path.join(root, '.journal', 'G', 'seen.json'), 'utf8')).lines;
  assert.deepStrictEqual(table.oldrand01, { same: 'legacy' });
  assert.deepStrictEqual((await j.lines('G')).lines.map((l) => [l.n, l.count]), [[1, 1], [0, 1]]);
  assert.strictEqual((await j.runs('G')).get('oldrand01'), 0, 'двойник — номером «Раньше»');
  // Первая запись на 30 с игры — своё прохождение; со «Новой игры» — тоже, даже если часы большие
  await j.add('G', { kind: 'map', label: 'Лес 2', mapId: 5, playtime: 30, line: 'newrand02' });
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 4000, line: 'newrand03' });
  await j.add('G', { kind: 'scene', label: 'Раз', key: '3:1:1', playtime: 4001, line: 'newrand03' });
  assert.deepStrictEqual((await j.lines('G')).lines.map((l) => l.n), [3, 2, 1, 0]);
});

test('Прохождения игрока: запуск без «Новой игры» — boot с картой титула номера не получает, текущее не меняется, в list и lines его нет, seenEntries пуст; запись на второй карте или после 5 минут — номер и разрыв «Новая игра» (П2, П9, П13)', async (t) => {
  const { j } = ptJournal(t);
  const T = 'bootaaa1';
  assert.ok((await j.add('G', { kind: 'start', how: 'boot', label: 'Title', mapId: 1, playtime: 0, line: T })).id);
  await j.add('G', { kind: 'map', label: 'Title', mapId: 1, playtime: 1, line: T });
  assert.deepStrictEqual([await j.list('G'), (await j.lines('G')).lines, await j.seenEntries('G'), await j.current('G')], [[], [], [], '']);
  assert.strictEqual((await j.seen('G')).started, false, 'запуск до титула игру начатой не делает');
  // Игра уже идёт: человек закрыл её на титуле — текущее остаётся прежним
  const A = 'runaaaa1';
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 2, line: A });
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 600, line: A });
  await j.add('G', { kind: 'start', how: 'boot', label: 'Title', mapId: 1, playtime: 0, line: 'bootaaa2' });
  await j.add('G', { kind: 'map', label: 'Title', mapId: 1, playtime: 1, line: 'bootaaa2' });
  assert.strictEqual(await j.current('G'), A);
  assert.deepStrictEqual((await j.list('G')).map((e) => [e.kind, e.label]), [['start', 'Лес'], ['map', 'Лес']]);
  // Вторая карта — прохождение получает номер, его записи и разрыв «Новая игра» видны
  await j.add('G', { kind: 'map', label: 'Деревня', mapId: 2, playtime: 40, line: 'bootaaa2' });
  const { now, lines } = await j.lines('G');
  assert.strictEqual(now, 'bootaaa2');
  assert.deepStrictEqual(lines.map((l) => l.n), [2, 1]);
  assert.deepStrictEqual((await j.list('G', { line: 'now' })).map((e) => [e.kind, e.how || e.label]), [['start', 'boot'], ['map', 'Title'], ['map', 'Деревня']]);
  // Или пять минут игры на той же карте
  await j.add('G', { kind: 'start', how: 'boot', label: 'Title', mapId: 1, playtime: 0, line: 'bootaaa3' });
  await j.add('G', { kind: 'map', label: 'Title', mapId: 1, playtime: 299, line: 'bootaaa3' });
  assert.strictEqual((await j.lines('G')).lines.length, 2);
  await j.add('G', { kind: 'scene', label: 'Раз', key: '1:1:1', playtime: 301, line: 'bootaaa3' });
  assert.strictEqual((await j.lines('G')).lines.length, 3);
});

test('Прохождения игрока: старая вкладка — запись без line берёт прохождение точки, иначе текущее, иначе «Раньше» (П1)', async (t) => {
  const { j, root } = ptJournal(t);
  // Нет ни точки, ни текущего — «Раньше»
  const first = await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 100 });
  assert.strictEqual((await j.list('G')).find((e) => e.id === first.id).line, 'legacy');
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: 'runaaaa1' });
  await j.add('G', { kind: 'map', label: 'Город', mapId: 4, playtime: 5, line: 'runaaaa1' });
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: 'runbbbb2' });
  await j.add('G', { kind: 'map', label: 'Порт', mapId: 6, playtime: 5, line: 'runbbbb2' });
  // Точка перемотки помнит прохождение — запись без line идёт туда, а не в текущее
  ptPoint(root, 'pointaaa1', { line: 'runaaaa1', playtime: 5 });
  const byPoint = await j.add('G', { kind: 'scene', label: 'Сцена', key: '4:1:1', point: 'pointaaa1', playtime: 6 });
  assert.strictEqual((await j.list('G')).find((e) => e.id === byPoint.id).line, 'runaaaa1');
  // Точка не помогла (стёрта) — текущее прохождение: прохождение последней записи (П9), то есть A
  const byNow = await j.add('G', { kind: 'scene', label: 'Сцена 2', key: '6:1:1', point: 'gonepoint', playtime: 7 });
  assert.strictEqual((await j.list('G')).find((e) => e.id === byNow.id).line, 'runaaaa1');
  await j.add('G', { kind: 'map', label: 'Порт 2', mapId: 7, playtime: 8, line: 'runbbbb2' });
  const byLast = await j.add('G', { kind: 'scene', label: 'Сцена 3', key: '7:1:1', playtime: 9 });
  assert.strictEqual((await j.list('G')).find((e) => e.id === byLast.id).line, 'runbbbb2');
});

test('Прохождения игрока: новая игра и сразу титул — start без записей номера не получает и в lines не виден (П2)', async (t) => {
  const { j } = ptJournal(t);
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: 'runaaaa1' });
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 600, line: 'runaaaa1' });
  await j.add('G', { kind: 'start', how: 'new', label: 'Title', mapId: 1, playtime: 0, line: 'runbbbb2' });
  assert.deepStrictEqual((await j.lines('G')).lines.map((l) => l.id), ['runaaaa1']);
  assert.strictEqual(await j.current('G'), 'runbbbb2', 'начатое «Новой игрой» — текущее и без записей');
  assert.deepStrictEqual((await j.list('G', { line: 'now' })), [], 'в нём пока ничего');
  assert.deepStrictEqual((await j.list('G')).map((e) => e.kind), ['start', 'map'], 'разрыв без номера не виден');
});

test('Прохождения игрока: раскладка старого «Пути» — точка (живая, предок, потомок), соседи, остальное в «Раньше»; первая точка без предка позже 60 с и короткий заход срастаются с «Раньше»; номера по первой записи; копии *.before-runs.json один раз (wx); unlocked.json старого вида; choices.json получает lines (П10)', async (t) => {
  const { j, root } = ptJournal(t);
  const E = (id, at, o) => ({ id, at, kind: 'scene', label: id, map: 'M', ...o });
  ptWrite(root, 'log.json', [
    E('e1', 1000, { key: '1:1:1', point: 'point1' }),                      // живая точка прохождения A
    E('e2', 2000, { key: '1:1:2', point: 'gonep1' }),                   // точка стёрта: предок p1
    E('e3', 3000, { key: '1:1:3' }),                                   // сосед: слева и справа A
    E('e5', 5000, { key: '1:1:5', point: 'point1' }),
    E('e4', 5500, { key: '1:1:4', point: 'gonep2' }),                   // точка стёрта: потомок point3 (B)
    E('e6', 6000, { key: '1:1:6' }),                                   // слева A, справа ничего → «Раньше»
    E('e7', 7000, { kind: 'choice', label: 'Помочь ей?', answer: 'Да', key: 'm1e1p0:1' }),
  ]);
  ptPoint(root, 'point1', { line: 'runaaaa1', at: 1000, playtime: 5, parent: '' });
  ptPoint(root, 'point3', { line: 'runbbbb2', at: 4500, playtime: 4, parent: '' });
  ptPoint(root, 'point9', { line: 'runcccc3', at: 9000, playtime: 20000, parent: '' });      // загрузка сейва без номера: позже 60 с без предка
  ptPoint(root, 'point10', { line: 'rundddd4', at: 9500, playtime: 900, parent: 'erased' }); // короткий заход: меньше 3 записей, не самый новый
  ptPoint(root, 'point11', { line: 'runeeee5', at: 9900, playtime: 3, parent: '' });         // самая новая точка, живая
  fs.mkdirSync(path.join(root, '.marks', 'G'), { recursive: true });
  fs.writeFileSync(path.join(root, '.marks', 'G', '_tree.json'), JSON.stringify({ gonep1: 'point1', gonep2: '', point3: 'gonep2' }));
  ptWrite(root, 'choices.json', [{ key: 'm1e1p0:1', label: 'Помочь ей?', map: 'M', first: 7000, last: 7000, asked: 1, n: 2, options: [{ text: 'Да', picked: 1, at: 7000 }, { text: 'Нет', picked: 0, at: 0 }] }]);
  ptWrite(root, 'unlocked.json', { at: 3500 });
  const before = fs.readFileSync(path.join(root, '.journal', 'G', 'log.json'), 'utf8');
  const log = await j.list('G');
  const by = Object.fromEntries(log.map((e) => [e.id, e.line]));
  assert.deepStrictEqual(by, { e1: 'runaaaa1', e2: 'runaaaa1', e3: 'runaaaa1', e4: 'runbbbb2', e5: 'runaaaa1', e6: 'legacy', e7: 'legacy' });
  const table = JSON.parse(fs.readFileSync(path.join(root, '.journal', 'G', 'seen.json'), 'utf8')).lines;
  assert.deepStrictEqual([table.runcccc3, table.rundddd4], [{ same: 'legacy' }, { same: 'legacy' }]);
  assert.strictEqual(table.runeeee5.how, 'point', 'живой точкой, без записей: номера пока нет');
  assert.deepStrictEqual([table.legacy.n, table.runaaaa1.n, table.runbbbb2.n], [0, 1, 2], 'номера по первой записи');
  // Копии до раскладки — один раз; повтор их не перезаписывает
  assert.strictEqual(fs.readFileSync(path.join(root, '.journal', 'G', 'log.before-runs.json'), 'utf8'), before);
  assert.ok(fs.existsSync(path.join(root, '.journal', 'G', 'choices.before-runs.json')) && fs.existsSync(path.join(root, '.journal', 'G', 'unlocked.before-runs.json')));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, '.journal', 'G', 'unlocked.json'), 'utf8')), { at: 3500, lines: { runaaaa1: 3500 } }, 'метка — прохождению последней записи до неё');
  const ch = JSON.parse(fs.readFileSync(path.join(root, '.journal', 'G', 'choices.json'), 'utf8'));
  assert.deepStrictEqual(ch[0].options[0].lines, { legacy: 7000 });
  fs.writeFileSync(path.join(root, '.journal', 'G', 'log.before-runs.json'), 'ЦЕЛО');
  ptWrite(root, 'log.json', [...ptLogOf(root), E('e8', 8000, { key: '1:1:8' })]);
  await j.list('G');
  assert.strictEqual(fs.readFileSync(path.join(root, '.journal', 'G', 'log.before-runs.json'), 'utf8'), 'ЦЕЛО');
  assert.strictEqual(ptLogOf(root).find((e) => e.id === 'e8').line, 'legacy');
});

test('Прохождения игрока: первое событие после выкатки — add по старому log.json без seen.json сперва раскладывает и собирает увиденное, старые сцены найдены (П10)', async (t) => {
  const { j, root } = ptJournal(t);
  ptWrite(root, 'log.json', [
    { id: 'o1', at: 1000, kind: 'map', label: 'Лес', map: 'Лес', mapId: 3 },
    { id: 'o2', at: 2000, kind: 'scene', label: 'Раз', key: '3:1:1', map: 'Лес' },
    { id: 'o3', at: 3000, kind: 'ending', label: 'Конец', key: 'text:end' },
    { id: 'o4', at: 4000, kind: 'choice', label: 'Сдаться?', answer: 'Нет' },
  ]);
  await j.add('G', { kind: 'map', label: 'Город', mapId: 4, playtime: 100, line: 'runaaaa1' });
  const seen = await j.seen('G');
  assert.deepStrictEqual([[...seen.maps].sort(), [...seen.scenes], [...seen.endings], [...seen.pairs.keys()]], [[3, 4], ['3:1:1'], ['text:end'], ['Сдаться?\nНет']]);
  assert.ok((await j.seenEntries('G')).some((e) => e.kind === 'scene' && e.key === '3:1:1'));
});

test('Прохождения игрока: откат и копии — записи без line при живом seen.json раскладываются; seen.json из старой копии докатывается по upto; битый seen.json отложен в seen.bad-…, собран заново; seen.json не читается — ничего не пишем, list по log.json (П6, П10)', async (t) => {
  const { j, root } = ptJournal(t);
  const dir = path.join(root, '.journal', 'G');
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 5, line: 'runaaaa1' });
  await j.add('G', { kind: 'scene', label: 'Раз', key: '3:1:1', playtime: 9, line: 'runaaaa1' });
  const seenText = fs.readFileSync(path.join(dir, 'seen.json'), 'utf8');
  // Откат версии: старый сервер дописал запись без line рядом с живым seen.json
  ptWrite(root, 'log.json', [...ptLogOf(root), { id: 'old1', at: Date.now() + 10, kind: 'scene', label: 'Два', key: '3:1:2' }]);
  assert.ok((await j.list('G')).find((e) => e.id === 'old1').line, 'получила прохождение');
  assert.ok((await j.seen('G')).scenes.has('3:1:2'), 'и попала в увиденное');
  // Копия принесла seen.json старше местных записей: докатка по upto — при записи (в очереди)
  fs.writeFileSync(path.join(dir, 'seen.json'), seenText);
  await j.add('G', { kind: 'map', label: 'Город', mapId: 4, playtime: 20, line: 'runaaaa1' });
  assert.ok((await j.seen('G')).scenes.has('3:1:2'), 'местная запись докатана');
  // Битый seen.json: в сторону и заново из log.json
  fs.writeFileSync(path.join(dir, 'seen.json'), '{ не json');
  assert.ok((await j.seen('G')).scenes.has('3:1:1'));
  await j.add('G', { kind: 'map', label: 'Порт', mapId: 5, playtime: 30, line: 'runaaaa1' });
  assert.ok(fs.readdirSync(dir).some((f) => /^seen\.bad-\d+\.json$/.test(f)));
  assert.ok((await j.seen('G')).maps.has(3), 'собрано заново');
  // Не читается (на месте папка → EISDIR): запись — ошибка и ничего не затёрто; чтение отдаёт прежний вид по log.json
  fs.rmSync(path.join(dir, 'seen.json'));
  fs.mkdirSync(path.join(dir, 'seen.json'));
  const logBefore = fs.readFileSync(path.join(dir, 'log.json'), 'utf8');
  assert.deepStrictEqual(await j.add('G', { kind: 'map', label: 'Лес 2', mapId: 9, playtime: 40, line: 'runaaaa1' }), { error: 'unreadable' });
  assert.strictEqual(fs.readFileSync(path.join(dir, 'log.json'), 'utf8'), logBefore);
  assert.ok((await j.list('G')).length > 0);
  assert.ok(fs.statSync(path.join(dir, 'seen.json')).isDirectory());
});

test('Прохождения игрока: seen.json не переписывается на каждой записи — бой и повтор двигают upto только в памяти; после перезапуска докатка ничего не ломает и не пишет (П6, П10)', async (t) => {
  const { j, root } = ptJournal(t);
  const file = path.join(root, '.journal', 'G', 'seen.json');
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: 'runaaaa1' });
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 3, line: 'runaaaa1' });
  const before = fs.readFileSync(file, 'utf8');
  const ino = fs.statSync(file).ino;
  await j.add('G', { kind: 'battle', label: 'Волк', playtime: 10, line: 'runaaaa1' });
  await new Promise((r) => setTimeout(r, 5));
  await j.add('G', { kind: 'battle', label: 'Волк', playtime: 12, line: 'runaaaa1' });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'бой seen.json не меняет (новая пара выбора — другое дело)');
  assert.strictEqual(fs.statSync(file).ino, ino, 'и не пересоздают');
  // Перезапуск: новое что-то — пишется, и «раскладка сделана» верна (записи с line, seen.json на месте)
  const { createJournal } = require('../src/utils/journal.js');
  const j2 = createJournal(root);
  assert.strictEqual((await j2.list('G')).length, 3);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'чтение после перезапуска ничего не пишет');
  await j2.add('G', { kind: 'scene', label: 'Раз', key: '3:1:1', playtime: 20, line: 'runaaaa1' });
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(after.scenes['3:1:1'] && after.upto > 0, 'новая сцена записана вместе с upto');
  assert.ok(ptLogOf(root).every((e) => e.line));
});

test('Прохождения игрока: битый seen.json — строка в журнале сервера с игрой и путём, без содержимого; новое прохождение без start/new и с отказом записи не теряет таблицу (П10, П12)', async (t) => {
  const { j, root } = ptJournal(t);
  const dir = path.join(root, '.journal', 'G');
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: 'runaaaa1' });
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 3, line: 'runaaaa1' });
  const logs = [];
  t.mock.method(console, 'error', (...a) => { logs.push(a.join(' ')); });
  fs.writeFileSync(path.join(dir, 'seen.json'), '{ СЕКРЕТНОЕ не json');
  await j.add('G', { kind: 'map', label: 'Порт', mapId: 5, playtime: 30, line: 'runaaaa1' });
  const bad = logs.find((l) => l.includes('seen.json испорчен'));
  assert.ok(bad && bad.includes('G') && /seen\.bad-\d+\.json/.test(bad) && !bad.includes('СЕКРЕТНОЕ'), bad);
  // Нет start/new, первая запись пришла на 2-м часу игры и отброшена (карта без mapId): двойник «Раньше» всё равно записан
  assert.deepStrictEqual(await j.add('G', { kind: 'map', label: 'Дом', playtime: 7200, line: 'lateaaa01' }), { skipped: true });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'seen.json'), 'utf8')).lines.lateaaa01, { same: 'legacy' });
});

test('Прохождения игрока: тёмная карта — сцена с mapId без записи map: карта в увиденном; запись map в этом прохождении потом всё равно пишется (П4, П6)', async (t) => {
  const { j } = ptJournal(t);
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: 'runaaaa1' });
  await j.add('G', { kind: 'scene', label: 'Темно', key: '7:1:1', mapId: 7, playtime: 5, line: 'runaaaa1' });
  assert.ok((await j.seen('G')).maps.has(7), 'карта известна по сцене');
  const m = await j.add('G', { kind: 'map', label: 'Подвал', mapId: 7, playtime: 9, line: 'runaaaa1' });
  assert.ok(m.id && !m.again && !m.skipped, 'строка о карте не потеряна');
  assert.deepStrictEqual(await j.add('G', { kind: 'map', label: 'Подвал', mapId: 7, playtime: 10, line: 'runaaaa1' }), { skipped: true });
});

test('Прохождения игрока: лимит — старые сцены ушли из log.json, а найдены по-прежнему; boot без номера, потом again нетекущих уходят раньше старых записей; прохождение без записей в lines не отдаётся (П6, П11)', async (t) => {
  const { j } = ptJournal(t, { max: 8 });
  const A = 'runaaaa1';
  const B = 'runbbbb2';
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: A });
  for (let i = 1; i <= 4; i++) await j.add('G', { kind: 'scene', label: `A${i}`, key: `3:1:${i}`, playtime: 10 * i, line: A });
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: B });
  for (let i = 1; i <= 2; i++) await j.add('G', { kind: 'scene', label: `B${i}`, key: `3:1:${i}`, playtime: 10 * i, line: B });   // again
  await j.add('G', { kind: 'start', how: 'boot', label: 'Title', mapId: 1, playtime: 0, line: 'bootaaa1' });
  await j.add('G', { kind: 'map', label: 'Title', mapId: 1, playtime: 1, line: 'bootaaa1' });
  // 9 записей на лимите 8: сначала ушла запись boot без номера
  let log = await j.list('G');
  assert.ok(log.length <= 8);
  assert.ok(!log.some((e) => e.line === 'bootaaa1' && e.kind === 'map'), 'boot без номера — первым');
  await j.add('G', { kind: 'scene', label: 'B3', key: '3:1:9', playtime: 90, line: B });
  await j.add('G', { kind: 'scene', label: 'B4', key: '3:1:10', playtime: 95, line: B });
  await j.add('G', { kind: 'scene', label: 'B5', key: '3:1:11', playtime: 99, line: B });
  log = await j.list('G');
  assert.ok(log.length <= 8);
  assert.ok(!log.some((e) => e.again && e.line === A) && log.filter((e) => e.again).length >= 0);
  const seen = await j.seen('G');
  assert.ok(['3:1:1', '3:1:2', '3:1:3', '3:1:4'].every((k) => seen.scenes.has(k)), 'найденное не пропало вместе с записями');
  // Прохождение, чьи записи все ушли, в lines нет
  for (let i = 0; i < 9; i++) await j.add('G', { kind: 'scene', label: `B${i + 6}`, key: `3:2:${i}`, playtime: 100 + i, line: B });
  const { lines } = await j.lines('G');
  assert.ok(lines.every((l) => l.count > 0));
});

test('Прохождения игрока: «Открыть все сцены» в прохождении 1 — в прохождении 2 сцены честные, в 1 — cheat; сцена на карте комнаты воспоминаний после метки — cheat в любом прохождении; честный показ переносит из cheat в scenes (П7)', async (t) => {
  const { j } = ptJournal(t);
  const A = 'runaaaa1';
  const B = 'runbbbb2';
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 5, line: A });
  assert.strictEqual(await j.setUnlocked('G'), true, 'без тела — текущее прохождение');
  const c1 = await j.add('G', { kind: 'scene', label: 'Показ', key: '3:1:1', playtime: 9, line: A });
  assert.strictEqual((await j.list('G')).find((e) => e.id === c1.id).cheat, true);
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: B });
  const h2 = await j.add('G', { kind: 'scene', label: 'Честно', key: '3:1:2', playtime: 20, line: B });
  assert.ok(!(await j.list('G')).find((e) => e.id === h2.id).cheat, 'в другом прохождении метки нет');
  // Та же сцена честно во втором прохождении: переходит из cheat в найденные
  assert.deepStrictEqual([...(await j.seen('G')).cheat], ['3:1:1']);
  await j.add('G', { kind: 'scene', label: 'Показ', key: '3:1:1', playtime: 30, line: B });
  const seen = await j.seen('G');
  assert.deepStrictEqual([[...seen.cheat], [...seen.scenes].sort()], [[], ['3:1:1', '3:1:2']]);
  // Комната воспоминаний: метка стоит в A, сцена показана в B — всё равно cheat
  await j.add('G', { kind: 'map', label: 'Комната воспоминаний', mapId: 8, playtime: 40, line: B });
  const room = await j.add('G', { kind: 'scene', label: 'Из комнаты', key: '8:1:1', mapId: 8, map: 'Комната воспоминаний', playtime: 41, line: B });
  assert.strictEqual((await j.list('G')).find((e) => e.id === room.id).cheat, true);
  assert.ok(!(await j.seen('G')).scenes.has('8:1:1'));
});

test('Прохождения игрока: А в первом, Б во втором — choices: runs [1] и [2], now у Б, picked общий; замки плеера (sceneLangs.lockChoices) открыты оба (П8)', async (t) => {
  const SL = require('../src/services/sceneLangs.js');
  const { j } = ptJournal(t);
  const A = 'runaaaa1';
  const B = 'runbbbb2';
  const ask = { key: 'm1e1p0:1', label: 'Помочь ей?', options: ['Да', 'Нет'], map: 'Лес', mapId: 3 };
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: A });
  await j.askChoice('G', ask);
  await j.add('G', { kind: 'choice', label: 'Помочь ей?', answer: 'Да', key: 'm1e1p0:1', i: 0, playtime: 10, line: A });
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: B });
  await j.add('G', { kind: 'map', label: 'Лес', mapId: 3, playtime: 2, line: B });
  await j.askChoice('G', ask);
  await j.add('G', { kind: 'choice', label: 'Помочь ей?', answer: 'Нет', key: 'm1e1p0:1', i: 1, playtime: 12, line: B });
  const [q] = await j.choices('G');
  assert.deepStrictEqual(q.options.map((o) => [o.text, o.picked, o.runs, !!o.now]), [['Да', 1, [1], false], ['Нет', 1, [2], true]]);
  assert.strictEqual(q.asked, 2);
  const ch = (opts, key) => ({ k: 'choice', o: opts, i: 0, c: key, b: opts.map(() => []) });
  assert.deepStrictEqual(SL.lockChoices([ch(['Да', 'Нет'], 'm1e1p0:1')], await j.choices('G'))[0].lk, undefined, 'выбирали оба — замков нет');
  // Старые данные без ключа: вопрос из записей «Пути» несёт те же runs
  const old = ptJournal(t);
  await old.j.add('G', { kind: 'choice', label: 'Сдаться?', answer: 'Нет', playtime: 5, line: A });
  const [p] = await old.j.choices('G');
  assert.deepStrictEqual([p.partial, p.options[0].runs, p.options[0].now], [true, [1], true]);
});

test('Прохождения игрока: концовка снова — в другом прохождении запись с again, число концовок не растёт (П4)', async (t) => {
  const { j } = ptJournal(t);
  const e1 = await j.add('G', { kind: 'ending', label: 'Плохой', key: 'text:bad', playtime: 100, line: 'runaaaa1' });
  assert.ok(e1.id && !e1.again);
  assert.deepStrictEqual(await j.add('G', { kind: 'ending', label: 'Плохой', key: 'text:bad', playtime: 101, line: 'runaaaa1' }), { skipped: true });
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: 'runbbbb2' });
  const e2 = await j.add('G', { kind: 'ending', label: 'Плохой', key: 'text:bad', playtime: 100, line: 'runbbbb2' });
  assert.strictEqual(e2.again, true);
  assert.strictEqual((await j.seen('G')).endings.size, 1);
  assert.deepStrictEqual((await j.add('G', { kind: 'ending', label: 'Без ключа', playtime: 1, line: 'runbbbb2' })), { error: 'bad-entry' });
});

test('Прохождения игрока: где остановился — место, уровень, золото и line у самого свежего файла; playtime наибольший; nowPlaytime; числа персонажа — сейчас из свежего слота, «с чего начали» из раннего слота того же line, прежний first другого line не берётся', async (t) => {
  const { readProgress } = require('../src/utils/saveprogress.js');
  const heroine = require('../src/utils/heroineStats.js');
  const games = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-games-'));
  const saves = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-saves-'));
  t.after(() => { fs.rmSync(games, { recursive: true, force: true }); fs.rmSync(saves, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(games, 'G', 'data'), { recursive: true });
  fs.writeFileSync(path.join(games, 'G', 'data', 'System.json'), JSON.stringify({ variables: ['', 'Money'] }));
  fs.mkdirSync(path.join(saves, 'G'), { recursive: true });
  const slot = (n, o) => {
    const file = path.join(saves, 'G', `RPG%20File${n}.json`);
    fs.writeFileSync(file, JSON.stringify({ system: { _framesOnSave: o.sec * 60, ...(o.line ? { _rpgLine: o.line } : {}) }, party: { _gold: o.gold }, map: { _mapId: o.map }, variables: { _data: [null, o.money] } }));
    fs.utimesSync(file, new Date(o.at), new Date(o.at));
  };
  const t0 = Date.now() - 86400e3;
  slot(1, { sec: 50000, gold: 9000, map: 2, money: 80, line: 'runaaaa1', at: t0 });
  slot(2, { sec: 600, gold: 12, map: 5, money: 3, line: 'runbbbb2', at: t0 + 3600e3 });
  slot(3, { sec: 1800, gold: 40, map: 6, money: 9, line: 'runbbbb2', at: t0 + 7200e3 });
  const p = await readProgress('G', saves, [], games);
  assert.deepStrictEqual([p.slot, p.mapId, p.gold, p.line, p.playtime, p.nowPlaytime], ['RPG%20File3', 6, 40, 'runbbbb2', 50000, 1800], 'свежий файл, но playtime наибольший');
  assert.deepStrictEqual(p.stats.map((x) => [x.value, x.first]), [[9, 3]], 'с чего начали — ранний слот того же прохождения, не 80 из первого');
  // Прежняя запись другого прохождения не берётся: first из неё — 80
  const q = await readProgress('G', saves, [{ id: 1, first: 80, line: 'runaaaa1' }], games);
  assert.strictEqual(q.stats[0].first, 3);
  const same = await readProgress('G', saves, [{ id: 1, first: 1, line: 'runbbbb2' }], games);
  assert.strictEqual(same.stats[0].first, 1, 'того же прохождения — как раньше');
  assert.deepStrictEqual(heroine.progressStats([{ playtime: 10, values: [{ id: 1, name: 'Money', value: 5 }] }], []).map((x) => x.line), [undefined], 'без line — как раньше');
  // Старая запись без line и слот с 'legacy' — одно прохождение: прежний first не стирается
  const old = heroine.progressStats([{ playtime: 10, line: 'legacy', values: [{ id: 1, name: 'Money', value: 40 }] }], [{ id: 1, first: 10 }]);
  assert.deepStrictEqual(old.map((x) => [x.value, x.first, x.line]), [[40, 10, undefined]], 'legacy и пустой line — одна группа');
});

test('Прохождения игрока: подпись сейва — line из system._rpgLine, без него пусто; «N сцен» только своего прохождения', async (t) => {
  const { captionsOf } = require('../src/utils/saveCaption.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-cap-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'saves'), { recursive: true });
  const put = (name, sys) => {
    const file = path.join(root, 'saves', name);
    fs.writeFileSync(file, JSON.stringify({ system: sys, party: { _gold: 1 }, map: { _mapId: 1 } }));
    const st = fs.statSync(file);
    return { file, size: st.size, at: st.mtimeMs };
  };
  const first = put('RPG%20File1.json', { _framesOnSave: 3 * 3600 * 60, _rpgLine: 'runaaaa1' });
  const second = put('RPG%20File2.json', { _framesOnSave: 2 * 3600 * 60, _rpgLine: 'runbbbb2' });
  const bare = put('RPG%20File3.json', { _framesOnSave: 5 * 3600 * 60 });
  const now = Date.now() - 60e3;
  const entries = [
    { at: now - 5, kind: 'scene', key: '1:1:1', playtime: 3600, line: 'runaaaa1' },
    { at: now - 4, kind: 'scene', key: '1:2:1', playtime: 5400, line: 'runaaaa1' },
    { at: now - 3, kind: 'scene', key: '1:3:1', playtime: 1800, line: 'runbbbb2' },
    { at: now - 2, kind: 'scene', key: '1:4:1', playtime: 7000, line: 'legacy' },
  ];
  const runs = new Map([['legacy', 0], ['runaaaa1', 1], ['runbbbb2', 2]]);
  const [a, b, c] = await captionsOf('G', [first, second, bare], { entries, runs, gamesDir: path.join(root, 'games') });
  assert.deepStrictEqual([a.run, b.run, c.run], [1, 2, 0], 'сейв без номера — «Раньше»');
  assert.deepStrictEqual([a.scenes, b.scenes, c.scenes], [2, 1, 1], 'сцены только своего прохождения');
  const none = await captionsOf('G', [first], { entries, gamesDir: path.join(root, 'games') });
  assert.deepStrictEqual([none[0].run, none[0].scenes], [undefined, 4], 'без таблицы — как раньше');
});

test('Прохождения игрока: развилка — marks.forks withLine даёт line точки; layoutOld как чистая функция на выдуманном дереве', async (t) => {
  const { createMarkStore, readPointLines } = require('../src/utils/marks.js');
  const runs = require('../src/utils/runs.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-fork-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const marks = createMarkStore(root);
  const a = await marks.create('G', { label: 'a', value: '{}', kind: 'auto', why: 'choice', line: 'runaaaa1', playtime: 5 });
  await marks.pinFork('G', a.id, 'q1');
  const forks = await marks.forks('G', { withLine: true });
  assert.deepStrictEqual([Object.keys(forks), forks.q1.line, typeof forks.q1.id], [['q1'], 'runaaaa1', 'string']);
  assert.strictEqual(typeof (await marks.forks('G')).q1, 'string', 'без withLine — как раньше');
  const pts = await readPointLines(root, 'G');
  assert.ok([...pts.meta.values()].some((m) => m.line === 'runaaaa1'), 'развилка тоже читается');
  // Чистая функция: точка → предки → потомки → соседи → «Раньше»; без диска
  const meta = new Map([['live', { line: 'L1', at: 10, playtime: 3, parent: '' }]]);
  const tree = { kid: 'mid', mid: 'live', orphan: 'x' };
  const entries = [{ id: '1', at: 1, kind: 'scene', point: 'live' }, { id: '2', at: 2, kind: 'scene', point: 'kid' }, { id: '3', at: 3, kind: 'scene', point: 'orphan' }, { id: '4', at: 4, kind: 'scene' }];
  const res = runs.layoutOld(entries, { meta, tree });
  assert.deepStrictEqual(res.entries.map((e) => e.line), ['L1', 'L1', 'legacy', 'legacy']);
  assert.strictEqual(res.lines.L1.how, 'old');
});

test('Прохождения игрока: Ранее в игре — разрывы start не сбрасывают готовый пересказ и не входят в MIN_ENTRIES; пересказ по текущему прохождению', async (t) => {
  const recap = require('../src/services/recap.js');
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  const db = await b2Db(t);
  const ID = 'Recap_Runs';
  await db.run("INSERT INTO games (id, title, description, progress) VALUES (?, 'T', '', ?)", [ID, JSON.stringify({ map: 'Лес', playtime: 5400, nowPlaytime: 600 })]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'recap-runs-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const journal = createJournal(root);
  t.mock.method(personStores, 'storesFor', () => ({ journal }));
  const DAY = 86400e3;
  const old = Date.now() - 12 * DAY;
  const A = 'runaaaa1';
  const B = 'runbbbb2';
  const rows = [
    ...[1, 2, 3].map((i) => ({ id: `a${i}`, at: old - 100 + i, kind: 'scene', label: `A${i}`, key: `1:1:${i}`, line: A })),
    { id: 'b0', at: old - 50, kind: 'start', how: 'new', label: 'Лес', line: B },
    { id: 'b1', at: old - 40, kind: 'map', label: 'Лес', mapId: 1, line: B },
    { id: 'b5', at: old - 38, kind: 'scene', label: 'B5', key: '1:1:5', line: B },
  ];
  fs.mkdirSync(path.join(root, '.journal', ID), { recursive: true });
  fs.writeFileSync(path.join(root, '.journal', ID, 'log.json'), JSON.stringify(rows));
  // В текущем (B) три настоящие записи и разрыв: меньше MIN_ENTRIES (5) — пересказа нет, хотя всего записей больше
  assert.deepStrictEqual(await recap.recap(ID, null, 'ru'), { away: 0, text: null, engine: null });
  // Разрыв не становится «последней записью»: перерыв считается от настоящей
  rows.push({ id: 'b2', at: old - 30, kind: 'scene', label: 'B', key: '1:1:9', line: B }, { id: 'b3', at: old - 20, kind: 'map', label: 'Город', mapId: 2, line: B }, { id: 'b6', at: old - 15, kind: 'scene', label: 'B6', key: '1:1:6', line: B });
  fs.writeFileSync(path.join(root, '.journal', ID, 'log.json'), JSON.stringify([...rows, { id: 'b4', at: old - 10, kind: 'start', how: 'load', label: 'Лес', line: B }]));
  const got = await recap.recap(ID, null, 'ru');
  assert.strictEqual(got.away, 12, 'от последней настоящей записи, не от разрыва');
});

test('Прохождения игрока: Ранее в игре — последняя запись в скрытом boot-прохождении без номера не мешает показать готовый пересказ текущего (upto — последняя видимая запись)', async (t) => {
  const recap = require('../src/services/recap.js');
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  const db = await b2Db(t);
  const ID = 'Recap_Boot';
  await db.run("INSERT INTO games (id, title, description, progress) VALUES (?, 'T', '', ?)", [ID, JSON.stringify({ map: 'Лес', playtime: 5400, nowPlaytime: 600 })]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'recap-boot-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const journal = createJournal(root);
  t.mock.method(personStores, 'storesFor', () => ({ journal }));
  const old = Date.now() - 12 * 86400e3;
  const rows = [
    { id: 'b0', at: old - 100, kind: 'start', how: 'new', label: 'Лес', line: 'runbbbb2' },
    ...[1, 2, 3, 4, 5, 6].map((i) => ({ id: `b${i}`, at: old - 90 + i, kind: 'scene', label: `B${i}`, key: `1:1:${i}`, line: 'runbbbb2' })),
    // позже всех — запуск игры без «Новой игры»: только титул, номера нет
    { id: 'c0', at: old - 5, kind: 'start', how: 'boot', label: 'Титул', mapId: 1, line: 'bootcccc3' },
    { id: 'c1', at: old - 4, kind: 'map', label: 'Титул', mapId: 1, line: 'bootcccc3' },
  ];
  fs.mkdirSync(path.join(root, '.journal', ID), { recursive: true });
  fs.writeFileSync(path.join(root, '.journal', ID, 'log.json'), JSON.stringify(rows));
  const text = 'Вы пришли в Деревню и узнали от Старика про колодец, а потом отправились в лес.';
  await db.run("INSERT INTO recaps (user_id, game_id, lang, upto, text, usd, at) VALUES ('owner', ?, 'ru', 'b6', ?, 0, ?)", [ID, text, old]);
  assert.deepStrictEqual(await recap.recap(ID, null, 'ru'), { away: 12, text, engine: 'llm' }, 'готовый показан, заново не делается');
});

test('Прохождения игрока: подсказки в игре — 500 разных пар «уже выбирали» доходят все (CHOSEN), повторы места не занимают', async (t) => {
  const hints = require('../src/services/gameHints.js');
  const { j } = ptJournal(t);
  await j.add('G', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: 'runaaaa1' });
  // Один и тот же вопрос с одним ответом тысячу раз — одна пара; 500 разных — 500
  for (let i = 0; i < 500; i++) await j.add('G', { kind: 'choice', label: `Вопрос ${i}`, answer: 'Да', playtime: 10 + i, line: 'runaaaa1' });
  for (let i = 0; i < 30; i++) { await j.add('G', { kind: 'choice', label: 'Повтор', answer: i % 2 ? 'Да' : 'Нет', playtime: 600 + i, line: 'runaaaa1' }); }
  const state = await hints.state('G', await j.seenEntries('G'));
  assert.strictEqual(state.chosen.length, 502, '500 + две пары «Повтор»');
  assert.ok(state.chosen.some(([label]) => label === 'Вопрос 0'), 'самый первый не вытеснен повторами');
});

test('Прохождения игрока: Где человек — место из текущего прохождения, карта титула boot не в счёт', async (t) => {
  const { j } = ptJournal(t);
  await j.add('G', { kind: 'map', label: 'Город', mapId: 4, playtime: 600, line: 'runaaaa1' });
  await j.add('G', { kind: 'start', how: 'boot', label: 'Title', mapId: 1, playtime: 0, line: 'bootaaa1' });
  await j.add('G', { kind: 'map', label: 'Title', mapId: 1, playtime: 1, line: 'bootaaa1' });
  const now = await j.list('G', { line: 'now' });
  assert.strictEqual(now[now.length - 1].label, 'Город');
});

test('«Без спойлеров» у «Открыть сцену»: строка в закрытой ветке выбора не открывается — окно получает остановку самого выбора (shutStopOf), строка открытой ветки и строка после выбора — как были', async (t) => {
  const scenes = require('../src/services/galleryScenes.js');
  const { GalleryService } = require('../src/services/gallery.js');
  const steps = [{ k: 'say', l: ['intro'], n: 'リラ' },
    { k: 'choice', o: ['Yes', 'No'], i: 0, c: 'm5e1p1:1', lk: [0], b: [[{ k: 'say', l: ['branch yes'], n: 'リラ' }, { k: 'say', l: ['deeper'], n: 'リラ' }], [{ k: 'say', l: ['branch no'], n: 'リラ' }]] },
    { k: 'say', l: ['after'], n: 'リラ' }];
  // Остановки: intro 0, выбор 1, after 2, «Yes»: branch yes 3, deeper 4, «No»: branch no 5
  assert.deepStrictEqual(['intro', 'branch yes', 'deeper', 'branch no', 'after'].map((l) => scenes.stopOfLine(steps, l)), [0, 3, 4, 5, 2]);
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5].map((n) => scenes.shutStopOf(steps, n)), [-1, -1, -1, 1, 1, -1], 'закрыт только вариант Yes');
  // Вложенный выбор в закрытой ветке — тоже закрыт, под самым внешним
  const nested = [{ k: 'choice', o: ['A', 'B'], i: 0, c: 'x:1', lk: [1], b: [[{ k: 'say', l: ['a'], n: 'リラ' }], [{ k: 'choice', o: ['C', 'D'], i: 0, c: 'x:2', b: [[{ k: 'say', l: ['c'], n: 'リラ' }], []] }]] }];
  assert.deepStrictEqual([0, 1, 2, 3].map((n) => scenes.shutStopOf(nested, n)), [-1, -1, 0, 0]);
  // Реплика без текста после кодов номера не занимает — как в stopOfLine
  const codes = [{ k: 'say', l: ['\\C[2]'] }, { k: 'choice', o: ['Y'], i: 0, c: 'y:1', lk: [0], b: [[{ k: 'say', l: ['hidden'], n: 'リラ' }]] }];
  assert.deepStrictEqual([scenes.stopOfLine(codes, 'hidden'), scenes.shutStopOf(codes, 1)], [1, 0]);
  // Сцена целиком: «Путь» человека выбирал только «No» — «Yes» закрыт (lockChoices), at строки из «Yes» — сам выбор
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'people-shut-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'G', 'data'), { recursive: true });
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const KEY = 'events/m5e1p1';
  await fsp.mkdir(path.join(root, '_media', 'G', 'scripts-1'), { recursive: true });
  await fsp.writeFile(svc.indexPath('G'), JSON.stringify({ v: Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]), builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: { cg: 1 }, albums: [{ key: KEY, kind: 'cg', w: 1, h: 1, files: ['img/pictures/cg.png'], script: true }] }));
  const open = steps.map((x) => (x.k === 'choice' ? { ...x, lk: undefined } : x));
  await fsp.writeFile(svc.scriptPath('G', 'scripts-1', KEY), JSON.stringify({ steps: open, sounds: [] }));
  const asked = [{ key: 'm5e1p1:1', options: [{ text: 'Yes', picked: 0 }, { text: 'No', picked: 2 }] }];
  const at = async (line, extra = {}) => (await svc.scene('G', KEY, null, { ui: 'ru', client: true, line, ...extra })).at;
  assert.strictEqual(await at('branch yes', { asked }), 1, 'закрытая ветка — остановка выбора');
  assert.strictEqual(await at('deeper', { asked }), 1);
  assert.strictEqual(await at('branch no', { asked }), 5, 'открытая ветка — как была');
  assert.strictEqual(await at('after', { asked }), 2);
  assert.strictEqual(await at('branch yes'), 3, 'без «Без спойлеров» — как была');
});

// ---- все игры: немые сцены — sceneCast.tabCast.quiet (чистая функция)
test('все игры, немые сцены: tabCast.quiet — у сцены, где по таблице никого, все говорящие, кто есть по порогам в одной сцене, люди похожих по кадрам сцен; ряд и плитки те же', () => {
  const SC = require('../src/services/sceneCast.js');
  const n = (name, k) => Array(k).fill(name);
  // Говорящие: Rosmund — 23 реплики, но только в этой сцене (MIN_ROWS убрал её из ряда, а в сцене она есть); Nami — две реплики,
  // мысли — за неё; голос без тела, «???» и реплика без имени — не говорящие; сцена без реплик — тоже немая
  const a = SC.tabCast([
    { key: 's1\n0', says: [...n('Ann', 5), ...n('Bob', 3)] },
    { key: 's2\n0', says: [...n('Ann', 4), ...n('Bob', 3)] },
    { key: 's3\n0', says: [...n('Rosmund', 23), 'Ann'] },
    { key: 's4\n0', says: ['Nami', "Nami's thoughts", 'Machine Voice', '???', ''] },
    { key: 's5\n0', says: [] },
  ]);
  assert.deepStrictEqual([a.names, a.rows, a.leadRows], [[['Ann', 2], ['Bob', 2]], { 's1\n0': [0, 1], 's2\n0': [0, 1] }, {}], 'ряд не меняется');
  assert.deepStrictEqual(a.quiet, {
    's3\n0': { say: [['Rosmund', 23], ['Ann', 1]], said: ['Rosmund'], like: [] },
    's4\n0': { say: [['Nami', 2]], said: [], like: [] },
    's5\n0': { say: [], said: [], like: [] },
  }, 'немые — все строки без людей в таблице, и только они');

  // Похожие по кадрам: bg — в 8 сценах (фон), на похожесть не влияет. q1 — немая копия p1; q2 — только фон; q3 — «сборник»: общих с p1
  // кадров 1 из 5; q4 — ровно треть (1 из 3) — похожа; q5 похожа на p2 и p3: Bob — в обеих, Ann — только в одной из двух (не больше
  // половины); q6 похожа на p3, но Cid говорит только там — в таблице его нет, и в похожих он не в счёт
  const f = (...x) => x.map((s) => `img/pictures/${s}.png`);
  const rows = [
    { key: 'p1\n0', says: n('Ann', 3), files: f('bg', 'a1', 'a2') },
    { key: 'p2\n0', says: [...n('Ann', 3), ...n('Bob', 3)], files: f('bg', 'b1') },
    { key: 'p3\n0', says: [...n('Bob', 3), ...n('Cid', 3)], files: f('bg', 'c1') },
    { key: 'q1\n0', says: [], files: f('bg', 'a1', 'a2') },
    { key: 'q2\n0', says: [], files: f('bg') },
    { key: 'q3\n0', says: [], files: f('bg', 'a1', 'x1', 'x2', 'x3') },
    { key: 'q4\n0', says: [], files: f('bg', 'a2', 'y1') },
    { key: 'q5\n0', says: [], files: f('bg', 'b1', 'c1', 'c1') },
    { key: 'q6\n0', says: [], files: f('bg', 'c1') },
  ];
  const like = (tab) => Object.fromEntries(Object.entries(tab.quiet).map(([k, q]) => [k.split('\n')[0], q.like]));
  const b = SC.tabCast(rows);
  assert.deepStrictEqual(like(b), { q1: ['Ann'], q2: [], q3: [], q4: ['Ann'], q5: ['Bob'], q6: ['Bob'] });
  // Спрятанный главный (лидер отряда в половине сцен) — тоже человек сцены: похожая берёт и leadRows
  const led = SC.tabCast(rows, 'Ann');
  assert.deepStrictEqual([led.names, led.lead.map(([x]) => x), like(led).q1], [[['Bob', 2]], ['Ann'], ['Ann']]);
  // Без слоёв (старый вызов gallery.cast) похожих нет, остальное — то же: слои ничего, кроме like, не меняют
  const bare = SC.tabCast(rows.map(({ key, says }) => ({ key, says })));
  assert.deepStrictEqual(Object.values(like(bare)).flat(), []);
  assert.deepStrictEqual({ ...bare, quiet: null }, { ...b, quiet: null });
  assert.deepStrictEqual(Object.keys(bare.quiet), Object.keys(b.quiet));
  // Вся таблица: немые — в каждой вкладке
  const all = SC.build({ scenes: [{ key: 'e\n0', says: n('Ann', 3) }, { key: 'e\n1', says: [] }], dialogue: [{ key: 'd\n0', says: ['Bob'] }] });
  assert.deepStrictEqual([all.scenes.quiet, all.dialogue.quiet], [{ 'e\n0': { say: [['Ann', 3]], said: ['Ann'], like: [] }, 'e\n1': { say: [], said: [], like: [] } }, { 'd\n0': { say: [['Bob', 1]], said: [], like: [] } }]);
});

// ---- все игры: «Как открыть» — пути через диспетчеры, предметы и бои; комната воспоминаний не путь (sceneUnlock.routesOf, sceneMapsOf)
// Игра для путей «Как открыть»: сцены — общие события. Таверна (диспетчер, выбор с условием плагина, петля, цепочка в пять шагов), Бар
// (кто ставит), Болото (бои), комната воспоминаний по имени и по строению («Library»), сюжетная карта-воспоминание «Ilka Flashback».
// memories — ещё пять предметов-«воспоминаний», каждый зовёт свою сцену (набор для повтора)
function unlockRoutesGame(root, id, { memories = false } = {}) {
  const data = path.join(root, id, 'www', 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(root, id, 'www', 'img'), { recursive: true });
  const w = (name, v) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(v));
  const cmd = (code, parameters, indent = 0) => ({ code, indent, parameters });
  const call = (ce, indent = 0) => cmd(117, [ce], indent);
  const page = (list, conditions = {}, trigger = 0) => ({ conditions, trigger, list: [...list, cmd(0, [])] });
  const ev = (n, name, pages) => ({ id: n, name, pages });
  const use = (ce) => [{ code: 44, dataId: ce, value1: 1, value2: 0 }];
  w('System', { switches: ['', 'Вечер', 'Знакомы', 'Посмотрено'], variables: ['', 'Симпатия'] });
  w('Items', [null,
    { id: 1, name: 'Зелье симпатии', occasion: 0, effects: use(20) },
    { id: 2, name: 'Свиток сна', occasion: 3, effects: use(21) },
    ...Array.from({ length: 5 }, (_, i) => ({ id: 3 + i, name: `Воспоминание ${i + 1}`, occasion: 0, effects: memories ? use(30 + i) : [] })),
    // Имя предмета — как название сцены
    { id: 8, name: 'Ночь в кузнице', occasion: 0, effects: use(22) },
  ]);
  w('MapInfos', [null, ...['MAP001', 'Bar', 'Swamp', 'Recollection Room', 'Flashback Room', 'Ilka Flashback', 'Harbour Lane (Flashback)', 'Library', 'Лес', 'Пещера']
    .map((name, i) => ({ id: i + 1, name }))]);
  const map = (n, displayName, events, extra = {}) => w(`Map${String(n).padStart(3, '0')}`, { displayName, events: [null, ...events], ...extra });
  map(1, 'Таверна', [
    // Диспетчер: «Если «Знакомы»» вокруг вызова сцены — условие пути
    ev(1, 'Стойка', [page([call(11)])]),
    // Вариант выбора с условием плагина в тексте — не разобрать
    ev(2, 'Стол', [page([cmd(102, [['en(v[9]>v[32])Давай', 'Нет'], 1]), cmd(402, [0, 'en(v[9]>v[32])Давай']), call(13, 1), cmd(402, [1, 'Нет']), cmd(404, [])])]),
    // Петля 14 ↔ 15: зовёт 15 отсюда
    ev(3, 'Лестница', [page([call(15)])]),
    // Условие ставит только служебная карта
    ev(4, 'Дверь', [page([call(18)], { switch1Valid: true, switch1Id: 3 })]),
    // Цепочка 45 → 44 → 43 → 42 → 41 → 40: до сцены 41 — четыре шага вверх, до 40 — пять
    ev(5, 'Колодец', [page([call(45)])]),
    // Страница ждёт «Симпатия от 1», диспетчер — «от 18»; страница ждёт «Вечер», диспетчер — «Вечер» выключен
    ev(6, 'Погреб', [page([call(46)], { variableValid: true, variableId: 1, variableValue: 1 })]),
    ev(7, 'Чердак', [page([call(48)], { switch1Valid: true, switch1Id: 1 })]),
  ]);
  map(2, '', [
    ev(1, 'Хозяин', [page([cmd(121, [2, 2, 0])])]),
    ev(2, 'Лавка', [page([cmd(302, [0, 1, 0, 0, false])])]),
    ev(3, 'Ящик', [page([cmd(126, [8, 0, 0, 1])])]),
    ev(4, 'Выпивка', [page([cmd(122, [1, 1, 1, 0, 5])])]),
    ev(5, 'Закат', [page([cmd(121, [1, 1, 0])])]),
  ]);
  map(3, 'Болото', [], { encounterList: [{ troopId: 1, weight: 5, regionSet: [] }, { troopId: 3, weight: 5, regionSet: [] }] });
  // Комната воспоминаний по имени: зовёт сцену без условий и ставит «Посмотрено»
  map(4, '', [ev(1, 'Повтор', [page([call(16)])]), ev(2, 'Флаг', [page([cmd(121, [3, 3, 0])])]), ev(3, 'Только здесь', [page([call(17)])]), ev(4, 'Флаг 2', [page([call(19)])])]);
  // «Flashback Room» — служебная: бой с «Тенью» начинают только здесь
  map(5, '', [ev(1, 'Тень', [page([cmd(301, [0, 2, false, false])])])]);
  // Сюжетная карта-воспоминание — настоящее место
  map(6, '', [ev(1, 'Илка', [page([call(16)], { switch1Valid: true, switch1Id: 2 })])]);
  // Пометка «(Flashback)» — копия карты для повтора
  map(7, '', [ev(1, 'Флаг', [page([cmd(121, [3, 3, 0])])])]);
  // «Library» — комната по строению: зовёт шесть сцен, пять из них зовут и в Лесу или Пещере
  map(8, '', [50, 51, 52, 53, 54, 55].map((ce, i) => ev(i + 1, `Книга ${i + 1}`, [page([call(ce)])])));
  map(9, '', [50, 51].map((ce, i) => ev(i + 1, `Поляна ${i + 1}`, [page([call(ce)], { switch1Valid: true, switch1Id: 2 })])));
  map(10, '', [52, 53, 54].map((ce, i) => ev(i + 1, `Грот ${i + 1}`, [page([call(ce)])])));
  const ces = [];
  const ce = (n, name, list, extra = {}) => { ces[n] = { id: n, name, trigger: 0, switchId: 1, list: [...list, cmd(0, [])], ...extra }; };
  const show = [cmd(231, [1, 'cg', 0, 0, 0, 0, 100, 100, 255, 0])];
  ce(11, 'Диспетчер', [cmd(111, [0, 2, 0]), call(12, 1), cmd(412, [])]);
  ce(46, 'Диспетчер 46', [cmd(111, [1, 1, 0, 18, 1]), call(47, 1), cmd(412, [])]);
  ce(48, 'Диспетчер 48', [cmd(111, [0, 1, 1]), call(49, 1), cmd(412, [])]);
  for (const n of [12, 13, 16, 17, 18, 20, 21, 22, 23, 24, 25, 30, 31, 32, 33, 34, 40, 47, 49, 50, 51, 52, 53, 54, 55]) ce(n, `Сцена ${n}`, show);
  ce(14, 'Сцена 14', [...show, call(15)]);
  ce(15, 'Части', [call(14)]);
  ce(19, 'Ставит из комнаты', [cmd(121, [3, 3, 0])]);
  for (const n of [41, 42, 43, 44]) ce(n, `Шаг ${n}`, [...(n === 41 ? show : []), call(n - 1)]);
  ce(45, 'Шаг 45', [call(44)]);
  w('CommonEvents', ces);
  w('Troops', [null,
    { id: 1, name: 'Слизни', members: [], pages: [{ conditions: {}, list: [call(23), cmd(0, [])] }] },
    { id: 2, name: 'Тень', members: [], pages: [{ conditions: {}, list: [call(24), cmd(0, [])] }] },
    // Имя отряда — как название сцены
    { id: 3, name: 'Кузнец', members: [], pages: [{ conditions: {}, list: [call(25), cmd(0, [])] }] },
  ]);
  return data;
}
// Галерея игры: альбом на каждую сцену общего события; «Ночь в кузнице» и «Кузнец» — названия сцен 22 и 25
const unlockRoutesIndex = (memories = false) => ({ scripts: 'scripts-1', albums: [12, 13, 14, 16, 17, 18, 20, 21, 22, 23, 24, 25, 40, 41, 47, 49, 50, 51, 52, 53, 54, 55, ...(memories ? [30, 31, 32, 33, 34] : [])]
  .map((n) => ({ key: `events/${String(n).padStart(5, '0')}/s${n}`, kind: 'cg', script: true, ev: `ce${n}`, title: n === 22 ? 'Ночь в кузнице' : n === 25 ? 'Кузнец' : `Сцена ${n}` })) });
// Обе игры: ID — без набора «воспоминаний», MEM — с ним
function unlockRoutesRig(t) {
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const unlock = require('../src/services/sceneUnlock.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unlock-routes-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ID = 'Unlock_Routes';
  const MEM = 'Unlock_Memories';
  unlockRoutesGame(root, ID);
  unlockRoutesGame(root, MEM, { memories: true });
  const ours = (id) => id === ID || id === MEM;
  t.mock.method(gallery, 'contentRoot', async (id) => (ours(id) ? path.join(root, id, 'www') : null));
  t.mock.method(gallery, 'cached', async (id) => (ours(id) ? unlockRoutesIndex(id === MEM) : null));
  fs.mkdirSync(path.join(root, 'saves'), { recursive: true });
  t.mock.method(personStores, 'storesFor', () => ({ root: path.join(root, 'saves') }));
  for (const id of [ID, MEM]) unlock.forget(id);
  t.after(() => { for (const id of [ID, MEM]) unlock.forget(id); });
  return { unlock, ID, MEM };
}

test('все игры, как открыть: диспетчер — «Если…» вокруг вызова в нём условие пути (одно число — большим, «включён» и «выключен» — не путь); петля не зацикливает; до четырёх шагов вверх', async (t) => {
  const { unlock, ID } = unlockRoutesRig(t);
  const bar = [{ map: 'Bar', id: 2, event: 'Хозяин' }];
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce12', null), { sure: true, at: { map: 'Таверна', id: 1, event: 'Стойка', how: 'talk' },
    need: [{ kind: 'sw', id: 2, name: 'Знакомы', want: true, now: null, where: bar }] }, 'сцену зовёт общее событие, его — «Стойка»');
  assert.deepStrictEqual((await unlock.unlock(ID, 'ce14', null)).at, { map: 'Таверна', id: 1, event: 'Лестница', how: 'talk' }, '14 ← 15 ← «Лестница», а 15 ← 14 — петля');
  assert.strictEqual((await unlock.unlock(ID, 'ce41', null)).at?.event, 'Колодец', 'четыре шага вверх');
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce40', null), { sure: false }, 'пять — уже не путь');
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce47', null), { sure: true, at: { map: 'Таверна', id: 1, event: 'Погреб', how: 'talk' },
    need: [{ kind: 'var', id: 1, name: 'Симпатия', want: 18, now: null, where: [{ map: 'Bar', id: 2, event: 'Выпивка' }] }] }, '«от 1» и «от 18» — одной строкой «от 18»');
  // Условие не разобрать, но место известно: карта страницы, что зовёт сцену (и «Места» ставят её туда же)
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce49', null), { sure: false, at: { map: 'Таверна', id: 1, event: null } }, 'страница ждёт «Вечер», а вызов — только без него: путь не уверен, место названо');
});

test('все игры, как открыть: комната воспоминаний не путь — ни как зовущий, ни как «кто ставит»; сюжетная «Ilka Flashback» — место', async (t) => {
  const { unlock, ID } = unlockRoutesRig(t);
  // Зовут комната (без условий) и сюжетная карта (ждёт «Знакомы»): раньше брали комнату — там «осталось меньше»
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce16', null), { sure: true, at: { map: 'Ilka Flashback', id: 6, event: 'Илка', how: 'talk' },
    need: [{ kind: 'sw', id: 2, name: 'Знакомы', want: true, now: null, where: [{ map: 'Bar', id: 2, event: 'Хозяин' }] }] });
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce17', null), { sure: false }, 'зовёт только комната');
  // «Посмотрено» ставят комната, копия «(Flashback)» и общее событие, что зовут только из комнаты — не ставит никто
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce18', null), { sure: false, at: { map: 'Таверна', id: 1, event: null } }, 'условие не ставит никто — но зовёт «Дверь» в Таверне: место названо');
  const { isServiceMap, SERVICE_MAP, DEBUG_MAP } = require('../src/utils/serviceMaps.js');
  for (const s of ['Flashback Room', 'flashback scene', 'For Flashback', 'Harbour Lane (Flashback)', 'Bridge Street – Flashback', '★ Flashback', 'Hall of Memory', '回想部屋', '剧情回放', 'Debug', 'テストマップ']) assert.ok(SERVICE_MAP.test(s), s);
  for (const s of ['Ilka Flashback', 'Corvan Flashback 5', 'Bernard 1 Flashback', 'Contest Hall', 'Fastest Road', 'Лес']) assert.ok(!SERVICE_MAP.test(s), s);
  assert.deepStrictEqual([isServiceMap('MAP012', 'Recollection Room'), isServiceMap('', null), DEBUG_MAP.test('Recollection Room'), DEBUG_MAP.test('Debug Room')], [true, false, false, true]);
});

test('все игры, как открыть: комната по строению — людная карта, где почти каждую сцену зовут и в другом месте, не путь; выбор с условием плагина — не уверен', async (t) => {
  const { unlock, ID } = unlockRoutesRig(t);
  const ix = await unlock.indexOf(ID);
  assert.deepStrictEqual([[...ix.busy], [...ix.replay]], [[8], [8]], '«Library» зовёт 6 сцен из 22, пять — ещё и в Лесу или Пещере');
  assert.deepStrictEqual((await unlock.unlock(ID, 'ce50', null)).at, { map: 'Лес', id: 9, event: 'Поляна 1', how: 'talk' }, 'Лес, хоть он и ждёт «Знакомы»');
  assert.strictEqual((await unlock.unlock(ID, 'ce52', null)).at?.map, 'Пещера');
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce55', null), { sure: false }, 'зовёт только комната');
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce13', null), { sure: false, at: { map: 'Таверна', id: 1, event: null } }, '«en(v[9]>v[32])Давай» — условия не разобрать, место — карта «Стола»');
});

test('все игры, как открыть: предмет — применить (где взять — «Можно получить»), «никогда» не путь; набор предметов-«воспоминаний» не путь', async (t) => {
  const { unlock, ID, MEM } = unlockRoutesRig(t);
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce20', null), { sure: true, at: { map: null, event: 'Зелье симпатии', how: 'item' },
    need: [{ kind: 'item', id: 1, name: 'Зелье симпатии', want: 1, now: null, where: [{ map: 'Bar', id: 2, event: 'Лавка' }] }] });
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce21', null), { sure: false }, 'предмет «никогда» не применить');
  // Пять и больше предметов, каждый зовёт свою сцену, — набор для повтора, как комната (и «Зелье» здесь тоже такой предмет)
  for (const ev of ['ce30', 'ce34', 'ce20']) assert.deepStrictEqual(await unlock.unlock(MEM, ev, null), { sure: false }, ev);
});

test('все игры, как открыть: бой — где встречается отряд; бой, что начинают только в «Flashback Room», — не путь', async (t) => {
  const { unlock, ID } = unlockRoutesRig(t);
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce23', null), { sure: true, at: { map: 'Болото', id: 3, event: 'Слизни', how: 'battle' }, need: [] });
  assert.deepStrictEqual(await unlock.unlock(ID, 'ce24', null), { sure: false });
});

test('все игры, как открыть: имя предмета или отряда, похожее на название сцены, прячется, как имя события', async (t) => {
  const { unlock, ID } = unlockRoutesRig(t);
  const bath = await unlock.unlock(ID, 'ce22', null);
  assert.deepStrictEqual([bath.at, bath.need.map((n) => [n.kind, n.id, n.name, n.where])], [{ map: null, event: null, how: 'item' }, [['item', 8, '#8', [{ map: 'Bar', id: 2, event: 'Ящик' }]]]]);
  assert.deepStrictEqual((await unlock.unlock(ID, 'ce25', null)).at, { map: 'Болото', id: 3, event: null, how: 'battle' });
});

test('все игры, как открыть: sceneMapsOf и карты невиденных сцен — по понятным путям, без комнат; пути хранятся в разборе', async (t) => {
  const { unlock, ID } = unlockRoutesRig(t);
  const maps = await unlock.sceneMapsOf(ID);
  assert.deepStrictEqual(Object.fromEntries([12, 13, 16, 17, 20, 23, 41, 50, 52, 55].map((n) => [n, maps.get(n)])),
    { 12: [1], 13: [1], 16: [6], 17: [], 20: [], 23: [3], 41: [1], 50: [9], 52: [10], 55: [] }, 'предмет — без карты, бой — где он; выбор под условием плагина (13) — путь не понятен, но зовут с одной карты: место — она');
  assert.deepStrictEqual((await unlock.sceneMaps(ID, [])).unseenMaps, [1, 3, 6, 9, 10], 'ни комнаты (4), ни «Library» (8)');
  assert.deepStrictEqual((await unlock.sceneMaps(ID, [{ kind: 'scene', key: 'ce:16' }])).unseenMaps, [1, 3, 9, 10]);
  // Повторный запрос игры путей заново не строит: разбор помнит их (у Frost Grove до 96 путей на сцену)
  const ix = await unlock.indexOf(ID);
  const routes = unlock.routesOf(ix, 50);
  ix.callers = new Map();
  assert.strictEqual(unlock.routesOf(ix, 50), routes);
  assert.deepStrictEqual((await unlock.sceneMaps(ID, [])).unseenMaps, [1, 3, 6, 9, 10]);
  assert.strictEqual(await unlock.sceneMapsOf('Other_Game', { wait: false }), null, 'разбора нет — не ждём');
});

test('все игры, как открыть: строки «Применить предмет» и «Бой» — на трёх языках', async (t) => {
  const dir = path.join(API, '..', 'frontend', 'src', 'locales');
  if (!fs.existsSync(dir)) return t.skip('нет frontend (тесты в контейнере)');
  const { pathToFileURL } = require('url');
  for (const l of ['ru', 'en', 'de']) {
    const how = (await import(pathToFileURL(path.join(dir, `${l}.js`)).href)).default.unlock.how;
    assert.ok(typeof how.item === 'string' && how.item && typeof how.battle === 'string' && how.battle && how.item !== how.battle, l);
    assert.strictEqual(new Set(Object.values(how)).size, Object.keys(how).length, `${l}: у каждого вида своя строка`);
  }
});

// ---- все игры: подписи говорящего — один разбор (utils/speaker.js) для прохода людей, плеера сцен и «Кто в сцене»
// Словари трёх игр для проверок: так пишет «Имя: текст», «【Имя】» и имя строкой; и игра с окнами имени MZ
function spkDicts() {
  const speaker = require('../src/utils/speaker.js');
  const game = (fill, known = []) => { const l = speaker.learner(known); fill(l); return l.dict(); };
  const narration = (l, k) => { for (let n = 0; n < k; n++) l.add('', [`Plain narration number ${n}.`]); };
  return {
    speaker,
    colon: game((l) => { for (let n = 0; n < 10; n++) { l.add('', [`Chiyo: line ${n}`]); l.add('', [`Haruki: answer ${n}`]); } narration(l, 20); }),
    bracket: game((l) => { for (let n = 0; n < 10; n++) l.add('', ['【Лира】', `Привет ${n}`]); narration(l, 10); }),
    bare: game((l) => { for (let n = 0; n < 10; n++) l.add('', ['\\C[3]Kiri\\C[0]', `Hehehe ${n}.`]); narration(l, 10); }),
    box: game((l) => {
      for (let n = 0; n < 40; n++) l.add('Anna', [`Hello ${n}`]);
      for (let n = 0; n < 5; n++) { l.add('', ['Extra Task accepted: Find the cat']); l.add('', ['【当前目标】前往城镇']); l.add('', ['获得了「灯笼7」']); }
    }, ['Hero']),
  };
}

test('все игры, подписи: однозначные формы — подпись всегда, неоднозначные («Имя: текст», «【Имя】текст», имя строкой без кавычки, «Имя「» в CJK) — по словарю игры; коды перед подписью; служебные слова — не имя', () => {
  const { speaker, colon, bracket, bare, box } = spkDicts();
  const who = (lines, dict = null, name = '', env = {}) => speaker.parse(name, lines, { ...env, dict }).who;
  assert.ok(colon.style.colon >= 0.2 && bracket.style.bracket >= 0.2 && bare.style.bare >= 0.2, JSON.stringify([colon.style, bracket.style, bare.style]));
  assert.ok(box.style.colon < 0.2 && box.style.bracket < 0.2 && box.style.glued < 0.2 && box.known.includes('anna') && box.known.includes('hero'), JSON.stringify(box));
  // «Имя: текст» — в игре, которая так пишет; слова за подписью — текст
  assert.deepStrictEqual(speaker.parse('', ['Haruki: What??', 'second'], { dict: colon }), { who: 'Haruki', how: 'inline', rows: ['What??', 'second'], label: false });
  assert.deepStrictEqual([who(['Haruki: What??']), who(['Haruki: What??'], box), who(['Anna: Hi there'], box)], ['', '', 'Anna'], 'без словаря и в игре с окнами — нет; имя, что игра знает по окну, — да');
  assert.deepStrictEqual([who(['Extra Task accepted: Find the cat'], colon), who(['HP: 10'], colon), who(['Кости: \\V[50]'], colon, '', { varOf: () => 4 })], ['', '', ''], 'фраза, число, одно значение — не подпись');
  assert.strictEqual(speaker.parse('', ['Кости: \\V[50]'], { dict: colon, varOf: () => 4 }).rows[0], 'Кости: 4', 'а значение в тексте подставлено');
  // Коды перед подписью — любые: «\>», «\m[2]», «\F[kiri_smile]\AA[1]»; окно с пробелом и после кода
  assert.deepStrictEqual(speaker.parse('', ['\\>【Лидия】\\m[2]\\z[084]', 'Ну что?'], {}).who, 'Лидия');
  assert.deepStrictEqual([who(['\\F[kiri_smile]\\AA[1]Kiri', 'Hehehe.'], bare), who(['\\F[kiri_smile]\\AA[1]Kiri', 'Hehehe.'])], ['Kiri', ''], 'имя строкой без кавычки — по словарю');
  assert.deepStrictEqual(speaker.parse('', ['\\>\\n<\\n[1]>Hi'], { actorOf: (n) => (n === 1 ? 'Ann' : '') }), { who: 'Ann', how: 'window', rows: ['Hi'], label: false });
  assert.deepStrictEqual(speaker.parse('', ['\\n <Kohana> Oh'], {}).who, 'Kohana', 'пробел после \\n — машинный перевод');
  // «【Имя】текст» — по словарю; «【当前目标】前往…» в игре с окнами — нет
  assert.deepStrictEqual(speaker.parse('', ['【Трактирщик】 С возвращением!'], { dict: bracket }).rows, ['С возвращением!']);
  assert.deepStrictEqual([who(['【Трактирщик】 С возвращением!'], bracket), who(['【Трактирщик】 С возвращением!']), who(['【当前目标】前往城镇'], box)], ['Трактирщик', '', '']);
  // Имя строкой без кавычки ниже: только в игре этой формы и не фраза со строчной
  assert.deepStrictEqual([who(['\\C[3]Marta\\C[0]', "We are staying here tonight?"], bare), who(['Obtianed the', "Lantern Keeper's Coat!"], bare), who(['Ilse Hart', '"Ah..."'])], ['Marta', '', 'Ilse Hart']);
  // Роль со строчной («Male sailor 1:» ⏎ «"Hm?"», «Female baker» ⏎ «"…"») — над репликой в кавычках и в игре, которая так пишет
  const roles = speaker.learner([]);
  for (let n = 0; n < 10; n++) { roles.add('', ['Male sailor 1:', `"Line ${n}"`]); roles.add('', ['Female baker', `"Words ${n}"`]); }
  assert.deepStrictEqual([who(['Male sailor 1:', '"Hm, what?"'], roles.dict()), who(['Female baker', '"Sit down."'], roles.dict()), who(['Male sailor 1:', 'Hm, what?'], roles.dict()), who(['Well then:', '"Go."'], box), who(['Well then:', '"Go."'])],
    ['Male sailor 1', 'Female baker', '', '', '']);
  // «Имя「»: латиница — всегда; японский и китайский — по словарю
  assert.deepStrictEqual([who(['Edda「やめて」']), who(['获得了「灯笼7」'], box), who(['获得了「灯笼7」'])], ['Edda', '', '']);
  // Длинное окно и значение-украшение: человек — тот, кто назван буквами; «\V[n]» одно — само имя
  const SC = require('../src/services/sceneCast.js');
  assert.strictEqual(SC.norm(who(['\\n<The Queen (lv.\\V[15])>Hm'], null, '', { varOf: () => 7 })), 'The Queen');
  assert.deepStrictEqual([who(['Hm'], null, '\\V[30] Gwendolyn', { varOf: () => 'Lv.5' }), who(['Hm'], null, '\\V[30]', { varOf: () => 'Edmund' }), who(['Hm'], null, '\\V[30]')], ['Gwendolyn', 'Edmund', ''], 'неизвестное значение — никто, а не «?»');
  // Служебные слова — не имя ни в одной форме (общий список)
  assert.deepStrictEqual(['View', 'Correct', 'Unlock Condition', 'For TEST', '条件', 'Quest Innkeeper', 'Haruki', 'Victoria'].map(speaker.serviceName), [true, true, true, true, true, false, false, false]);
  assert.deepStrictEqual([who(['View: Room 1'], colon), who(['Correct:', 'Next question']), who(['Unlock Condition', 'Clear chapter 2'], bare)], ['', '', '']);
});

test('все игры, подписи: \\V[n] — из 122 раньше в том же списке, иначе одно значение по всей игре; 320 «Сменить имя» действует только у героя-ячейки', () => {
  const { speaker } = spkDicts();
  const people = require('../src/services/people.js');
  const c = (code, parameters) => ({ code, indent: 0, parameters });
  const say = (box, ...lines) => [c(101, ['', 0, 0, 2, box]), ...lines.map((l) => c(401, [l]))];
  const actorName = new Map([[1, 'Hero'], [2, 'Тони'], [50, 'Placeholder Name 1']]);
  const lists = [
    [c(122, [214, 214, 0, 4, '`Edmund`']), ...say('\\V[214]', 'Hello'), c(122, [214, 214, 0, 4, 'someScript()']), ...say('\\V[214]', 'Who is it?')],
    [c(122, [214, 214, 0, 4, '"Bob"']), c(122, [501, 501, 0, 4, "'Philippa'"]), ...say('\\V[214]', 'Elsewhere'), ...say('\\V[501]', 'Bonjour')],
    [...say('\\V[214]', 'Nobody knows'), ...say('\\V[501]', 'Encore')],
    [c(320, [50, 'Авантюрист']), ...say('', '\\n<\\N[50]>Добро пожаловать'), c(320, [50, 'Старик']), ...say('', '\\n<\\N[50]>Эх'), c(320, [2, '？？']), ...say('', '\\n<\\N[2]>Привет')],
    [c(320, [50, 'Бандит']), ...say('', '\\n<\\N[50]>Стой!')],
    [...say('', '\\n<\\N[50]>Эй'), ...say('', '\\n<\\N[2]>Пока')],
  ];
  const vars = speaker.gameVars(lists);
  const generic = speaker.gameRenames(lists, actorName);
  assert.deepStrictEqual([vars[214], vars[501], generic], [undefined, 'Philippa', { 50: 'Placeholder Name 1' }], 'у 214 по игре два значения; ячейка — герой 50 с тремя именами из 320, «？？» не в счёт');
  const ctx = { subst: (s) => String(s ?? ''), faceActor: new Map(), game: { vars, generic, actorName, party: [1] }, dict: null };
  assert.deepStrictEqual(lists.map((l) => people.messagesIn(l, ctx).map((m) => m.who)), [
    ['Edmund', ''], ['Bob', 'Philippa'], ['', 'Philippa'], ['Авантюрист', 'Старик', 'Тони'], ['Бандит'], ['', 'Тони'],
  ], 'другой 122 — значение неизвестно; ячейка без 320 — никто, а не «Placeholder Name 1»; Тони — по Actors.json, как раньше');
});

test('все игры, подписи: людей со сценами предел 40 не режет (до 60), без сцен — по-прежнему не больше 40', () => {
  const people = require('../src/services/people.js');
  const person = (i, msgs) => ({ id: `s${i}`, src: `P${i}`, actor: 0, msgs, party: false, first: i, actors: [] });
  const withScenes = Array.from({ length: 50 }, (_, i) => person(i, 9));
  const talkers = Array.from({ length: 20 }, (_, i) => person(100 + i, 500));
  const scenes = (list) => ({ of: new Map(list.map((p) => [p.id, [{}]])), lead: new Set(), total: 100 });
  const shown = people.shownOf({ people: [...withScenes, ...talkers] }, scenes(withScenes));
  assert.deepStrictEqual([shown.length, shown.filter((p) => p.id.startsWith('s1') && Number(p.id.slice(1)) >= 100).length], [50, 0], 'все 50 со сценами, без сцен — никого');
  const few = people.shownOf({ people: [...withScenes, ...talkers] }, scenes(withScenes.slice(0, 10)));
  assert.strictEqual(few.length, 30, '10 со сценами и 20 разговорчивых — как раньше');
  const many = Array.from({ length: 80 }, (_, i) => person(i, 9));
  assert.strictEqual(people.shownOf({ people: many }, scenes(many)).length, 60);
});

test('все игры, подписи: «Кто в сцене» и плеер берут словарь игры: «Имя: текст» в игре, которая так пишет, — говорящий; без словаря — как раньше', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const speakers = require('../src/services/speakers.js');
  const { colon } = spkDicts();
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-spk-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  for (const d of ['img', 'data']) await fsp.mkdir(path.join(root, 'S', d), { recursive: true });
  await fsp.writeFile(path.join(root, 'S', 'data', 'System.json'), JSON.stringify({ partyMembers: [1] }));
  await fsp.writeFile(path.join(root, 'S', 'data', 'Actors.json'), JSON.stringify([null, { name: 'Hero' }]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  // Пять сцен: Haruki и Chiyo — в двух, Anna и Bob с окном имени — в трёх (кто есть во всех сценах с именами, тот главный и из ряда прячется)
  const albums = ['e/1', 'e/2', 'e/3', 'e/4', 'e/5'].map((key) => ({ key, kind: 'cg', files: ['a.png'], script: true }));
  const steps = [1, 2, 3].flatMap((n) => [{ k: 'say', l: [`Haruki: Haruki line ${n}`] }, { k: 'say', l: [`Chiyo: Chiyo line ${n}`] }]);
  const boxed = (...who) => who.flatMap((n) => [1, 2, 3].map((k) => ({ k: 'say', l: [`${n} line ${k}`], n })));
  const other = { 'e/3': boxed('Anna'), 'e/4': boxed('Bob'), 'e/5': boxed('Anna', 'Bob') };
  const put = async (dir) => {
    await fsp.mkdir(path.join(root, '_media', 'S', dir), { recursive: true });
    await fsp.writeFile(svc.indexPath('S'), JSON.stringify({ v: V, builtAt: 1, scripts: dir, screen: { w: 816, h: 624 }, counts: { cg: 4 }, albums }));
    for (const a of albums) await fsp.writeFile(svc.scriptPath('S', dir, a.key), JSON.stringify({ steps: other[a.key] || steps, sounds: [], actors: ['', 'Hero'] }));
    svc.memo.delete('S');
    svc.castMemo.clear();
  };
  let dict = null;
  t.mock.method(speakers, 'dictWait', async () => dict);
  t.mock.method(speakers, 'dictOf', () => dict);
  await put('scripts-1');
  assert.deepStrictEqual((await svc.cast('S')).scenes.names, [['Anna', 2], ['Bob', 2]], 'без словаря «Имя: текст» — не подпись');
  assert.deepStrictEqual((await svc.scene('S', 'e/1')).steps.filter((x) => x.k === 'say').map((x) => x.who), ['', '', '', '', '', '']);
  dict = colon;
  await put('scripts-2');
  assert.deepStrictEqual((await svc.cast('S')).scenes.names.map(([n]) => n).sort(), ['Anna', 'Bob', 'Chiyo', 'Haruki']);
  const sc = await svc.scene('S', 'e/1');
  assert.deepStrictEqual(sc.steps.filter((x) => x.k === 'say').map((x) => [x.who, x.text]).slice(0, 2), [['Haruki', 'Haruki line 1'], ['Chiyo', 'Chiyo line 1']]);
  const withLangs = await svc.scene('S', 'e/1', null, { want: [] });
  assert.deepStrictEqual(withLangs.steps.filter((x) => x.k === 'say').map((x) => x.who).slice(0, 2), ['Haruki', 'Chiyo'], 'и путь с языками сцены (sceneLangs.serve)');
});

test('все игры, подписи: название сцены, оплаченное по прежнему разбору, не теряется и переезжает на новый отпечаток', async (t) => {
  const titles = require('../src/services/sceneTitles.js');
  const speakers = require('../src/services/speakers.js');
  const scenes = require('../src/services/galleryScenes.js');
  const { colon } = spkDicts();
  const ID = 'Spk_Titles';
  const rig = await titlesRig(t, ID);
  t.mock.method(speakers, 'dictWait', async () => colon);
  const steps = [1, 2, 3].map((n) => ({ k: 'say', l: [`Haruki: Haruki line ${n}`], v: {} }));
  rig.scene('events/00001/SelfEvent1');
  rig.put('events/00001/SelfEvent1', steps);
  const row = titles.inputOf({ steps, actors: [] }, colon);
  assert.deepStrictEqual(row.cast, ['Haruki'], 'новый разбор: говорит Haruki');
  assert.ok(row.was && row.was !== row.hash, 'прежний разбор давал другой текст — у строки есть старый отпечаток');
  // Сцену назвали до нового разбора: запись лежит по старому отпечатку (то, что считал speechLegacy)
  const legacy = scenes.speechLegacy(steps[0].l, '', {}, []);
  assert.deepStrictEqual(legacy, { who: '', text: 'Haruki: Haruki line 1' });
  const file = path.join(rig.media, ID, 'scene-titles.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ v: 1, items: { [row.was]: { ru: { t: 'Харуки у бармена', g: 'Суть.' } } } }));
  const state = await titles.state(ID, 'ru');
  assert.deepStrictEqual(state.rows['events/00001/SelfEvent1\n0'], { t: 'Харуки у бармена', g: 'Суть.' });
  assert.strictEqual((await titles.estimate(ID, 'ru')).todo, 0, 'второй раз не платим');
  for (let k = 0; k < 50 && !JSON.parse(fs.readFileSync(file, 'utf8')).items[row.hash]; k++) await new Promise((done) => setTimeout(done, 10));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).items[row.hash], { ru: { t: 'Харуки у бармена', g: 'Суть.' } }, 'переехало на новый отпечаток');
});

// ---- все игры: немые сцены — запасной состав в people.scenesOf, кадры немых сцен в gallery.cast
test('все игры, немые сцены: gallery.cast — немой сцене слои кадров (похожая сцена даёт like) и имена файлов; название-реплика плитки помечено; у «Диалогов» кадров нет', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-quiet-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  for (const d of ['img', 'data']) await fsp.mkdir(path.join(root, 'Q', d), { recursive: true });
  await fsp.writeFile(path.join(root, 'Q', 'data', 'System.json'), JSON.stringify({ partyMembers: [1] }));
  await fsp.writeFile(path.join(root, 'Q', 'data', 'Actors.json'), JSON.stringify([null, { name: 'Hero' }]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const say = (who, k = 3) => Array(k).fill(0).map(() => ({ k: 'say', l: ['Hi'], n: who }));
  // Склейки: сцена с репликами Ann и её немая копия («簡易…») — одни слои; у второй сцены Ann — свои
  const A = 'a'.repeat(20);
  const B = 'b'.repeat(20);
  const C = 'c'.repeat(20);
  const layers = { [A]: [{ rel: 'img/pictures/bg.png' }, { rel: 'img/pictures/Ann_body_1.png' }], [B]: [{ rel: 'img/pictures/bg.png' }, { rel: 'img/pictures/Ann_face_2.png' }], [C]: [{ rel: 'img/pictures/Ann_room.png' }] };
  const albums = [
    { key: 'e/talk', kind: 'cg', files: [`@cg/${A}`, `@cg/${B}`], script: true },
    { key: 'e/copy', kind: 'cg', files: [`@cg/${A}`, `@cg/${B}`], script: true },
    { key: 'e/two', kind: 'cg', files: [`@cg/${C}`, 'img/pictures/Hall_night.png'], script: true, scenes: [{ t: 'two', f: [0] }, { t: 'Hello there, friend', f: [1] }] },
    { key: 'e/bob1', kind: 'cg', files: ['img/pictures/bob.png'], script: true },
    { key: 'e/bob2', kind: 'cg', files: ['img/pictures/bob.png'], script: true },
    { key: 'd/1', kind: 'dialogue', files: ['a.png'], script: true },
  ];
  const scripts = { 'e/talk': say('Ann'), 'e/copy': [], 'e/two': say('Ann'), 'e/two\n1': [{ k: 'say', l: ['Hello there, friend'] }], 'e/bob1': say('Bob'), 'e/bob2': say('Bob'), 'd/1': say('Bob', 1) };
  await fsp.mkdir(path.join(root, '_media', 'Q', 'scripts-1'), { recursive: true });
  await fsp.writeFile(svc.indexPath('Q'), JSON.stringify({ v: V, builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: { cg: 3 }, albums }));
  await fsp.writeFile(svc.scenesPath('Q'), JSON.stringify(layers));
  for (const [k, steps] of Object.entries(scripts)) await fsp.writeFile(svc.scriptPath('Q', 'scripts-1', k), JSON.stringify({ steps, sounds: [], actors: ['', 'Hero'] }));
  const cast = await svc.cast('Q');
  assert.deepStrictEqual(cast.scenes.rows, { 'e/talk\n0': [0], 'e/two\n0': [0], 'e/bob1\n0': [1], 'e/bob2\n0': [1] }, 'ряд — по репликам, как был');
  assert.deepStrictEqual(cast.scenes.quiet, {
    // Немая копия: слои те же — Ann из похожей сцены; имена файлов — без папки и расширения, без повторов
    'e/copy\n0': { say: [], said: [], like: ['Ann'], files: ['bg', 'Ann_body_1', 'Ann_face_2'] },
    // Гость: своих файлов в сценарии нет — файлы альбома (те же, что у первой сцены альбома, — Ann оттуда); название плитки — его же
    // первая реплика (line)
    'e/two\n1': { say: [], said: [], like: ['Ann'], files: ['Ann_room', 'Hall_night'], line: 1 },
  });
  assert.deepStrictEqual(cast.dialogue.quiet, { 'd/1\n0': { say: [['Bob', 1]], said: [], like: [] } }, 'немые «Диалоги» никто не читает — кадров им не считаем');
});

// Проход людей для чистых проверок scenesOf: люди — { id, src, … }, подписи (variants) — по своему имени
const quietWalk = (list, extra = {}) => {
  const people = list.map(([id, src, more = {}]) => ({ id, src, actors: [], party: false, msgs: 10, actor: false, first: 0, alts: [], apps: [], maps: [], ces: [], ...more }));
  return { party: [], people, variants: Object.fromEntries(people.map((p) => [p.src, p.id])), ...extra };
};
// Кто в строке и как: «ключ альбома» → ['человек:guess/from', …]
const quietRows = (sc) => {
  const out = {};
  for (const [k, list] of sc.of) for (const r of list) if (r.guess) (out[r.row.slice(0, r.row.lastIndexOf('\n'))] ||= []).push(`${k}:${r.guess}${r.from ? `/${r.from}` : ''}`);
  for (const k of Object.keys(out)) out[k].sort();
  return out;
};

test('все игры, немые сцены: имя в названии — по всем написаниям, целым словом, кана отрезком, Хепберн и Поливанов, вариант романизации; роль, имя внутри длинного и чужое слово — нет; откуда имя (title/event/file)', () => {
  const people = require('../src/services/people.js');
  const w = quietWalk([['lukina', 'Lukina', { actors: [2], actor: true }], ['felix', 'Felix'], ['kelsi', 'Kelsi'], ['pino', 'Pino'], ['gonzo', 'ゴンゾー'], ['mia', 'Mia'], ['nami', 'Nami'],
    ['chio', 'Chio'], ['chiyo', 'Chiyo'], ['hanako', 'Ханако'], ['guard', 'Guard'], ['troll', 'トロル'], ['bigtroll', '上級トロル'], ['al', 'アル'], ['rin', 'Rin'],
    ['rei', 'Rei'], ['soldier', 'Soldier', { actors: [3], actor: true }]]);
  // Rin — второе написание «Rinne» (склеены): ищется и по нему
  w.people.find((p) => p.id === 'rin').alts = ['Rinne'];
  const quiet = {};
  const album = (key, more = {}, q = {}) => { quiet[`events/${key}\n0`] = { say: [], said: [], like: [], ...q }; return { key: `events/${key}`, kind: 'cg', script: true, files: ['a.png'], ...more }; };
  const albums = [
    // Кана против латиницы: ルキナ — Lukina (Хепберн и fold: Rukina), フェリックス — Felix; после « — » — карта, не название
    album('回想:ルキナ-3'), album('フェリックスとの旅'), album('Night — Felix House'),
    // Отрезок каны целиком из двух имён; имя от 3 знаков начинает отрезок; «ツナミ» — не Nami, «チュートリアル» — не アル
    album('ケルシピノの散歩'), album('ゴンゾーイベント'), album('ツナミの部屋'), album('チュートリアル'),
    // Целым словом: «Miami» — не Mia; «Chiyo» — сама Chiyo, а не Chio по fold; вариант из трёх букв (Ray — Rei) — нет; кириллица — по
    // Поливанову; безымянная роль и написание-роль у героя Actors.json — не по названию
    album('Trip to Miami'), album('Chiyo bath'), album('Ray room'), album('ハナコの秘密'), album('Guard Room'), album('Soldier barracks'),
    // Имя внутри имени другого найденного — того, чьё длиннее; склеенное написание
    album('上級トロルの城'), album('Rinne alone'),
    // Название альбома и сцены-гостя видит игрок (title); первая сцена альбома с гостями зовётся именем события — это event;
    // название-реплика (line) — не название
    album('ev1', { title: 'Nami in the garden' }), album('Felix', { scenes: [{ t: 'Felix', f: [0] }, { t: 'x', f: [0] }] }),
    album('ev3', { scenes: [{ t: 'Oh, Pino!', f: [0] }] }, { line: 1 }),
    // Файлы кадров: имя хотя бы в половине (Rukina по fold — Lukina); в одном из трёх — чужой слой
    album('ev4', {}, { files: ['01-Rukina-Base-1', '02-Rukina-Face-2', '03-bg'] }), album('ev5', {}, { files: ['01-Felix-1', '02-bg', '03-bg2'] }),
  ];
  const sc = people.scenesOf(w, { albums }, { scenes: { names: [], rows: {}, lead: [], leadRows: {}, quiet } });
  assert.deepStrictEqual(quietRows(sc), {
    'events/回想:ルキナ-3': ['lukina:name/event'], 'events/フェリックスとの旅': ['felix:name/event'],
    'events/ケルシピノの散歩': ['kelsi:name/event', 'pino:name/event'], 'events/ゴンゾーイベント': ['gonzo:name/event'],
    'events/Chiyo bath': ['chiyo:name/event'], 'events/ハナコの秘密': ['hanako:name/event'],
    'events/上級トロルの城': ['bigtroll:name/event'], 'events/Rinne alone': ['rin:name/event'],
    'events/ev1': ['nami:name/title'], 'events/Felix': ['felix:name/event'], 'events/ev4': ['lukina:name/file'],
  });
  // Только из названия, которое видит игрок, — title: у плитки-гостя свой
  const guest = people.scenesOf(w, { albums: [{ key: 'events/ev9', kind: 'cg', script: true, files: ['a.png'], scenes: [{ t: 'first', f: [0] }, { t: 'Pino and Felix', f: [0] }] }] },
    { scenes: { names: [], rows: {}, lead: [], leadRows: {}, quiet: { 'events/ev9\n1': { say: [], said: [], like: [] } } } });
  assert.deepStrictEqual(quietRows(guest), { 'events/ev9': ['felix:name/title', 'pino:name/title'] });
});

test('все игры, немые сцены: шаги said, solo, like, most — по порядку; «Связи» и chipOf (лица из CG) — без догадок, кроме said; ряд и сцены по репликам те же; старая таблица — без догадок; один расчёт на проход и таблицу', () => {
  const people = require('../src/services/people.js');
  const w = quietWalk([['hero', 'Hero', { actors: [1], actor: true, party: true }], ['ann', 'Ann'], ['bob', 'Bob'], ['lili', 'Lili'], ['zed', 'Zed'], ['nami', 'Nami'], ['cid', 'Cid']], { party: [1] });
  // Hero — в каждой сцене с людьми (спрятан из ряда, в lead); Ann и Bob — в ряду
  const rows = {};
  const leadRows = {};
  const albums = [];
  for (let i = 0; i < 12; i++) {
    albums.push({ key: `events/r${i}`, kind: 'cg', script: true, ev: `m1e${i + 1}p0`, files: ['a.png'] });
    if (i < 6) rows[`events/r${i}\n0`] = [0]; else if (i < 11) rows[`events/r${i}\n0`] = [1];
    leadRows[`events/r${i}\n0`] = [0];
  }
  const q = (say = [], said = [], like = []) => ({ say, said, like });
  const quiet = {
    // said: двое по порогам, имена только в этой сцене — оба, и между ними связь
    'events/q0\n0': q([['Lili', 5], ['Zed', 3], ['Ann', 1]], ['Lili', 'Zed']),
    // solo: подписан один человек списка (Guard — не человек списка и не мешает)
    'events/q1\n0': q([['Nami', 2], ['Guard', 1]]),
    // двое с одной репликой — solo молчит; никого — похожие по кадрам (like)
    'events/q2\n0': q([['Nami', 1], ['Bob', 1]], [], ['Ann']),
    // имя в названии есть — like не нужен
    'events/q3 Cid\n0': q([], [], ['Bob']),
    // никого — только most; сам главный говорит — он solo, most не повторяется
    'events/q4\n0': q(), 'events/q5\n0': q([['Hero', 2]]),
  };
  for (const row of Object.keys(quiet)) albums.push({ key: row.split('\n')[0], kind: 'cg', script: true, ev: `ce${albums.length}`, files: ['a.png'] });
  const table = { names: [['Ann', 6], ['Bob', 5]], rows, lead: [['Hero', 12]], leadRows, quiet };
  const index = { albums };
  const cast = { scenes: table };
  const sc = people.scenesOf(w, index, cast);
  assert.deepStrictEqual(quietRows(sc), {
    'events/q0': ['hero:most', 'lili:said', 'zed:said'], 'events/q1': ['hero:most', 'nami:solo'], 'events/q2': ['ann:like', 'hero:most'],
    'events/q3 Cid': ['cid:name/event', 'hero:most'], 'events/q4': ['hero:most'], 'events/q5': ['hero:solo'],
  });
  assert.deepStrictEqual([sc.of.get('ann').length, sc.of.get('hero').length, sc.total], [7, 18, 18], 'сцены человека — и догадки; total — сцены, где кто-то есть');
  // Лица из CG и «Связи»: из догадок — только said; главного в chipOf нет
  assert.deepStrictEqual([...sc.chipOf].map(([k, list]) => [k, list.filter((r) => r.guess).map((r) => r.guess)]).filter(([, g]) => g.length), [['lili', ['said']], ['zed', ['said']]]);
  assert.ok(!sc.chipOf.has('hero'));
  assert.deepStrictEqual(sc.rows, [['lili', 'zed']], 'связь — только между теми, кто говорит');
  // Старая таблица (cast.json до quiet) — как было: без догадок, тот же счёт
  const old = people.scenesOf(w, index, { scenes: { ...table, quiet: undefined } });
  assert.deepStrictEqual([[...old.of.values()].flat().filter((r) => r.guess).length, old.total, old.of.get('ann').length], [0, 12, 6]);
  // Опора most — от 10 сцен с людьми: на девяти главного немой сцене не добавляем
  const nine = { ...table, rows: Object.fromEntries(Object.entries(rows).slice(0, 9)), leadRows: Object.fromEntries(Object.entries(leadRows).slice(0, 9)) };
  assert.deepStrictEqual(quietRows(people.scenesOf(w, index, { scenes: nine }))['events/q4'], undefined);
  // Один расчёт на проход, таблицу и оглавление: повторный вызов — тот же ответ; другое оглавление — заново
  assert.strictEqual(people.scenesOf(w, index, cast), sc);
  assert.notStrictEqual(people.scenesOf(w, { albums }, cast), sc);
});

test('все игры, немые сцены: служебное слово окна имени («系统», «Unlock Condition») — не имя ряда «Кто в сцене» и не говорящий немой сцены, как у прохода людей', () => {
  const SC = require('../src/services/sceneCast.js');
  const n = (name, k) => Array(k).fill(name);
  const tab = SC.tabCast([
    { key: 'a\n0', says: [...n('Ann', 3), ...n('系统', 3)] }, { key: 'b\n0', says: [...n('Ann', 3), ...n('系统', 3)] },
    { key: 'c\n0', says: [...n('Bob', 3), ...n('Unlock Condition', 4)] }, { key: 'd\n0', says: [...n('Bob', 3), ...n('Unlock Condition', 4)] },
    { key: 'e\n0', says: ['Unlock Condition'] },
  ]);
  assert.deepStrictEqual([tab.names, tab.quiet['e\n0']], [[['Ann', 2], ['Bob', 2]], { say: [], said: [], like: [] }]);
  assert.deepStrictEqual(['系统', 'Unlock Condition', 'Voice', 'Systema', 'Hint Girl'].map(SC.noBody), [true, true, true, false, false]);
});

test('все игры, сервер игры: голова из скрытой сцены в игре — «убирать» и «размывать» дают спрайт карты (игра не размывает), открытая сцена — как есть', async (t) => {
  await hiddenDb(t);
  const hidden = require('../src/services/hidden.js');
  const people = require('../src/services/people.js');
  const libraryScenes = require('../src/services/libraryScenes.js');
  const anna = { id: 'uanna', isOwner: false };
  await hidden.change(anna, { add: ['horror'] });
  t.mock.method(libraryScenes, 'rowsOf', async () => [{ key: 'e/One', n: 0 }, { key: 'e/Two', n: 0 }]);
  t.mock.method(libraryScenes, 'rowTags', async () => [['horror'], []]);
  // a — голова из скрытой сцены, у раннего вида — спрайт карты; b — из открытой
  const a = { u: 'h1', spoil: 1, cg: 1, r: 'e/One\n0', sp: 's1', u0: 's1', px0: 1 };
  const b = { u: 'h2', spoil: 1, cg: 1, r: 'e/Two\n0', u0: 'h3', r0: 'e/Two\n0' };
  t.mock.method(people, 'view', async () => ({ people: [{ id: 'a', src: 'A', pic: a }, { id: 'b', src: 'B', pic: b }], more: [] }));
  t.mock.method(people, 'readyPeek', () => ({}));
  const hints = require('../src/services/gameHints.js');
  const want = { spoil: 1, cg: 1, sp: 's1', u: 's1', px: 1, u0: 's1', px0: 1 };
  const g = await hints.people('uanna', 'G', 'ru');
  assert.deepStrictEqual([g.people[0].pic, g.people[1].pic], [want, b]);
  await hidden.change(anna, { mode: 'blur' });
  assert.deepStrictEqual((await hints.people('uanna', 'G', 'ru')).people.map((p) => p.pic), [want, b], 'размывать — тоже спрайт: игра не размывает');
});

test('все игры, подпись: вариант выбора «Имя:» не пустеет — остаётся строка без кодов, и в плеере, и на другом языке', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const SL = require('../src/services/sceneLangs.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-choice-label-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const media = path.join(root, '_media');
  const gal = new GalleryService();
  gal.setDependencies({ gamesDir: root, mediaDir: media });
  const V = Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]);
  const KEY = 'events/00001/Label';
  const steps = [{ k: 'pic', i: 0 }, { k: 'say', l: ['Начало'] }, { k: 'choice', o: ['Talk:', '\\C[2]Attack:', 'Просто'], i: 0, c: 'ce1:3', b: [null, null, null] }, { k: 'join', c: 'ce1:3' }];
  await fsp.mkdir(path.join(media, 'A', 'scripts-1'), { recursive: true });
  await fsp.writeFile(gal.indexPath('A'), JSON.stringify({ v: V, builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: {}, albums: [{ key: KEY, kind: 'cg', files: ['img/pictures/a.png'], script: true }] }));
  await fsp.writeFile(gal.scriptPath('A', 'scripts-1', KEY), JSON.stringify({ files: ['img/pictures/a.png'], steps, sounds: [] }));
  gal.sceneLangs = async () => ({ v: SL.VERSION, orig: '', langs: [{ code: 'en', n: 1 }], text: { en: { 'Начало': 'Start' } } });
  for (const want of ['orig', 'en']) {
    const sc = await gal.scene('A', KEY, null, { want: [want], client: true });
    assert.deepStrictEqual(sc.steps.find((x) => x.k === 'choice').o, ['Talk:', 'Attack:', 'Просто'], want);
  }
});

test('все игры, подпись: словарь игры — сорванный проход помечен и помнится 30 с, не 10 минут; forget во время прохода не пускает старый словарь в память', async (t) => {
  const people = require('../src/services/people.js');
  const speakers = require('../src/services/speakers.js');
  const ID = 'Speakers_Rig';
  t.after(() => { speakers.forget(ID); people.walkFailed.delete(ID); });
  const walk = t.mock.method(people, 'walkOf', async () => null);
  // Проход сорвался: словаря нет, и это видно (gallery.cast не пишет таблицу на диск)
  people.walkFailed.add(ID);
  assert.strictEqual(await speakers.dictWait(ID), null);
  assert.strictEqual(speakers.failed(ID), true);
  // Нет данных RPG Maker — тоже null, но не сбой
  speakers.forget(ID);
  people.walkFailed.delete(ID);
  assert.strictEqual(await speakers.dictWait(ID), null);
  assert.strictEqual(speakers.failed(ID), false);
  // Игру обновили, пока шёл проход: его результат (по старым данным) в память не попадает
  speakers.forget(ID);
  let done;
  walk.mock.mockImplementation(() => new Promise((r) => { done = r; }));
  const old = speakers.dictWait(ID);
  await new Promise((r) => setImmediate(r));
  speakers.forget(ID);
  done({ dict: { style: 'old' } });
  assert.strictEqual((await old).style, 'old');
  walk.mock.mockImplementation(async () => ({ dict: { style: 'new' } }));
  assert.strictEqual((await speakers.dictWait(ID)).style, 'new', 'не старый словарь из памяти');
});

test('все игры, как открыть: «Art Gallery» и «Photo Gallery» — места сюжета, «Gallery» и «CG Gallery» — служебные; разбор, собранный без галереи, пересобирается, когда она появилась', async (t) => {
  const { SERVICE_MAP } = require('../src/utils/serviceMaps.js');
  for (const s of ['Art Gallery', 'photo gallery']) assert.ok(!SERVICE_MAP.test(s), s);
  for (const s of ['Gallery', 'CG Gallery', 'ギャラリー']) assert.ok(SERVICE_MAP.test(s), s);
  const gallery = require('../src/services/gallery.js');
  const { unlock, ID } = unlockRoutesRig(t);
  const none = t.mock.method(gallery, 'cached', async () => null);
  unlock.forget(ID);
  const first = await unlock.indexOf(ID);
  assert.strictEqual(first.noGallery, true);
  assert.strictEqual(await unlock.indexOf(ID), first, 'галереи всё ещё нет — тот же разбор');
  none.mock.mockImplementation(async () => unlockRoutesIndex(false));
  const second = await unlock.indexOf(ID);
  assert.notStrictEqual(second, first);
  assert.strictEqual(second.noGallery, false);
  assert.strictEqual(await unlock.indexOf(ID), second, 'галерея есть — разбор один');
});

test('все игры, подпись: «Имя:» одной строкой без текста ниже — сама реплика («Мужу скажи:», «Ответы:»), если имя не знает игра; знает — подпись', () => {
  const sp = require('../src/utils/speaker.js');
  for (const line of ['Мужу скажи:', 'Ответы:', 'Рыбаки говорили:']) {
    const r = sp.parse('', [line], { dict: null });
    assert.deepStrictEqual([r.who, r.rows, r.label], ['', [line], false], line);
  }
  // Текст ниже — подпись, как раньше
  assert.deepStrictEqual([sp.parse('', ['Алиса:', 'Привет'], {}).who, sp.parse('', ['Алиса:', 'Привет'], {}).label], ['Алиса', true]);
  // Имя игра знает (сказано однозначной формой в другой реплике) — и одна строка «Алиса:» подпись
  const L = sp.learner();
  L.add('', ['Алиса:', 'Привет']);
  L.add('', ['Мужу скажи:']);
  // Обычная игра: подписи «Имя:» — малая доля реплик (так пишет игра — от STYLE_SHARE, тогда подпись и незнакомое имя)
  for (let i = 0; i < 9; i++) L.add('', [`Шум ветра ${i}`]);
  const dict = L.dict();
  assert.deepStrictEqual([sp.parse('', ['Алиса:'], { dict }).who, sp.parse('', ['Алиса:'], { dict }).label], ['Алиса', true]);
  assert.strictEqual(sp.parse('', ['Мужу скажи:'], { dict }).who, '', 'сама строка без текста ниже словарь не пополняет');
});

test('сцены: «Без спойлеров» окна «Сцены» — сервер берёт найденное из «Пути» человека (без читов), общий выбор и замки игр приходят с запросом; не начатая игра открыта', async () => {
  const { shutOf, fromQuery } = require('../src/services/sceneSpoil.js');
  const paths = { A: [{ kind: 'scene', key: '1:2:30' }, { kind: 'scene', cheat: true, key: '1:3:30' }, { kind: 'map', key: '5' }, { kind: 'scene', key: 'ce:7' }], B: [], C: [], D: null };
  const read = async (id) => { if (id === 'E') throw new Error('диск'); return paths[id]; };
  const got = await shutOf(['A', 'B', 'C', 'D', 'E'], { noSpoil: true, hand: ['C', 'E'] }, read);
  assert.deepStrictEqual([[...got.locked].sort(), [...got.found].sort()], [['A', 'C', 'E'], ['A|ce7', 'A|m1e2']], 'начатая — закрыта; не начатая без замка руками — открыта; сцены после «Открыть все» не найдены');
  const off = await shutOf(['A', 'B', 'C'], { noSpoil: false, hand: ['C'] }, read);
  assert.deepStrictEqual([[...off.locked], off.found.size], [['C'], 0], 'общий выбор выключен — только замки руками');
  assert.deepStrictEqual([...(await shutOf(['A'], { noSpoil: false }, read)).locked], []);
  const ok = (id) => /^[\w.-]+$/.test(id);
  assert.deepStrictEqual(fromQuery({ nospoil: '1', lock: 'A,b%2Fc,,B_2' }, ok), { noSpoil: true, hand: ['A', 'B_2'], open: [] });
  assert.deepStrictEqual(fromQuery({ lock: ['x'] }, ok), { noSpoil: false, hand: [], open: [] });
});

test('сцены: «Без спойлеров» — журнал игры читается не чаще раза в несколько секунд на человека; замков руками не больше CAP', async (t) => {
  const personStores = require('../src/utils/personStores.js');
  const { shutOf, fromQuery } = require('../src/services/sceneSpoil.js');
  const journal = personStores.storesFor(null).journal;
  const real = journal.seenEntries;
  let reads = 0;
  journal.seenEntries = async () => { reads++; return [{ kind: 'scene', key: '1:2:30' }]; };
  t.after(() => { journal.seenEntries = real; });
  const id = `Spoil_Cache_${Date.now()}`;
  const a = await shutOf([id], { noSpoil: true });
  const b = await shutOf([id], { noSpoil: true });
  assert.strictEqual(reads, 1, 'второй запрос (следующая буква поиска) журнал не читает');
  assert.deepStrictEqual([[...b.locked], [...b.found]], [[...a.locked], [...a.found]]);
  // Сбой чтения в кэше не остаётся: следующий запрос читает журнал заново и закрывает начатую игру
  const bad = `Spoil_Fail_${Date.now()}`;
  let fail = true;
  journal.seenEntries = async () => { reads++; if (fail) throw new Error('занят'); return [{ kind: 'scene', key: '1:2:30' }]; };
  assert.deepStrictEqual([...(await shutOf([bad], { noSpoil: true })).locked], []);
  fail = false;
  assert.deepStrictEqual([...(await shutOf([bad], { noSpoil: true })).locked], [bad]);
  const many = Array.from({ length: 900 }, (_, i) => `g${i}`).join(',');
  assert.strictEqual(fromQuery({ lock: many }, () => true).hand.length, 400);
});

// ---- «Как кино» и «Дальше похожие» (services/strictFrames.js, drift.js) ----
// Стенд строгого отбора: GalleryService с mediaDir во временной папке, свои теги и лица, подставная запись стены (heroines.strictOf)
async function strictStand(t, { strictOf } = {}) {
  const { GalleryService } = require('../src/services/gallery.js');
  const { StrictFrames } = require('../src/services/strictFrames.js');
  const real = require('../src/services/galleryTags.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'strict-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.mediaDir = root;
  // Слово только для новых мест (у него в таблице blockedTags.js отметка gal: 0): правило галереи его не знает, ловят только слова
  const onlyWords = require('../src/utils/blockedTags.js').WORD_TABLE.find(([, o]) => o && o.gal === 0)[0];
  const names = ['kimono', 'maid', 'toddler', 'no_humans', '1girl', '1boy', onlyWords];
  svc.tags = Object.assign(Object.create(real), { version: 'v', list: async () => names });
  svc.faces = { version: 'f' };
  const [kimono, maid, toddler, bg, wordTag] = [[0, 200], [1, 200], [2, 200], [3, 200], [6, 200]];
  const indexes = {};
  svc.cached = async (id) => indexes[id] || null;
  const write = async (id, albums, frames, faces = {}) => {
    indexes[id] = { albums };
    await fsp.mkdir(path.join(root, id), { recursive: true });
    await fsp.writeFile(svc.tagsPath(id), JSON.stringify({ model: 'v', items: Object.fromEntries(Object.entries(frames).map(([f, p]) => [`${f}\n1`, p && real.pack(p)])) }));
    await fsp.writeFile(svc.facesPath(id), JSON.stringify({ model: 'f.v', items: Object.fromEntries(Object.entries(faces).map(([f, rows]) => [`${f}\n1`, rows])) }));
  };
  const heroines = { calls: 0, strictOf: async (id) => { heroines.calls++; return (strictOf || (async () => ({ ok: true, bad: new Set(), stamp: '1' })))(id); } };
  const strict = new StrictFrames();
  strict.fresh = 0;   // в тестах каждый вызов проверяет файлы заново; окно «свежести» — в своём тесте
  strict.setDependencies({ gallery: svc, heroines });
  const cg = (key, files, more = {}) => ({ key, kind: 'cg', w: 800, h: 600, files, cover: files[0], ...more });
  return { svc, strict, write, cg, real, kimono, maid, toddler, bg, wordTag, heroines, root, onlyWords };
}

test('кино и «Дальше похожие»: строгий отбор — только размеченные кадры с людьми, без детских тегов кадра (и слова только для новых мест); альбом с таким кадром выпадает целиком; неразмеченная игра — null', async (t) => {
  const { strict, write, cg, kimono, toddler, bg, wordTag } = await strictStand(t);
  await write('A', [
    cg('ok', ['a1.png', 'a2.png']),
    cg('backdrop', ['b.png']),
    cg('anim', ['c.png'], { anim: true }),
    cg('panel', ['d.png'], { panel: true }),
    { key: 'layers', kind: 'layer', w: 1, h: 1, files: ['f.png'], cover: 'f.png' },
    cg('unseen', ['e.png']),
    cg('kid', ['k1.png', 'k2.png']),
    cg('kidset', ['s1.png', 's2.png']),
    cg('loose', ['l1.png', 'l2.png', 'l3.png'], { loose: true }),
  ], { 'a1.png': kimono, 'a2.png': kimono, 'b.png': bg, 'c.png': kimono, 'd.png': kimono, 'f.png': kimono, 'e.png': '', 'k1.png': kimono, 'k2.png': toddler, 's1.png': kimono, 's2.png': wordTag, 'l1.png': kimono, 'l2.png': toddler, 'l3.png': kimono });
  const got = await strict.of('A');
  assert.deepStrictEqual([...got.keys()].sort(), ['a1.png', 'a2.png', 'l1.png', 'l3.png'],
    'годны кадры CG с людьми; фон, анимация, панель, слой, неразмеченный — нет; альбом с детским кадром (toddler и слово только для новых мест) — целиком нет; у россыпи плох только сам кадр');
  assert.strictEqual(got.get('a1.png').a, 'ok');
  assert.strictEqual(got.get('l1.png').loose, true);
  // Игра без файла тегов — null: новым местам её не показываем
  assert.strictEqual(await strict.of('Нет такой'), null);
});

test('кино: рамка лица — своя, иначе соседа по альбому, женская раньше мужской; лиц нет — null; у россыпи соседей нет', async (t) => {
  const { strict, write, cg, kimono } = await strictStand(t);
  const face = (x, tags, conf = 0.9) => [x, 10, 50, 60, conf, tags ? require('../src/services/galleryTags.js').pack(tags) : ''];
  const girl = [4, 200];
  const boy = [5, 200];
  await write('A', [
    cg('own', ['a1.png']),
    cg('mix', ['m1.png']),
    cg('next', ['n1.png', 'n2.png']),
    cg('none', ['z1.png']),
    cg('loose', ['l1.png', 'l2.png'], { loose: true }),
  ], Object.fromEntries(['a1.png', 'm1.png', 'n1.png', 'n2.png', 'z1.png', 'l1.png', 'l2.png'].map((f) => [f, kimono])), {
    'a1.png': [face(100, girl)],
    // Мужское лицо увереннее, но женское — раньше
    'm1.png': [face(300, boy, 0.99), face(200, girl, 0.5)],
    // У первого кадра лица нет, у второго есть: первый берёт рамку соседа
    'n1.png': [],
    'n2.png': [face(400, girl)],
    'l1.png': [],
    'l2.png': [face(500, girl)],
  });
  const got = await strict.of('A');
  assert.deepStrictEqual(Array.from(got.get('a1.png').face), [100, 10, 50, 60]);
  assert.deepStrictEqual(Array.from(got.get('m1.png').face), [200, 10, 50, 60], 'женское лицо раньше мужского, даже менее уверенное');
  assert.deepStrictEqual(Array.from(got.get('n1.png').face), [400, 10, 50, 60], 'нет своей — рамка соседа по альбому');
  assert.strictEqual(got.get('z1.png').face, null, 'лиц нет нигде — null: наезд в середину');
  assert.strictEqual(got.get('l1.png').face, null, 'у россыпи кадры не родня друг другу');
  assert.deepStrictEqual(await strict.film('A').then((f) => f['z1.png']), []);
  assert.deepStrictEqual(await strict.film('A').then((f) => f['a1.png']), [100, 10, 50, 60]);
});

test('кино: строгий отбор стоит на записи стены — кадр из bad убирает свой альбом целиком (у россыпи только себя); strictOf null — null; ok:false — пусто; новый stamp — новый ответ', async (t) => {
  let answer = { ok: true, bad: new Set(['b2.png', 'l2.png']), stamp: '1' };
  const { strict, write, cg, kimono, heroines } = await strictStand(t, { strictOf: async () => answer });
  await write('A', [cg('a', ['a1.png']), cg('b', ['b1.png', 'b2.png']), cg('loose', ['l1.png', 'l2.png'], { loose: true })],
    Object.fromEntries(['a1.png', 'b1.png', 'b2.png', 'l1.png', 'l2.png'].map((f) => [f, kimono])));
  assert.deepStrictEqual([...(await strict.of('A')).keys()].sort(), ['a1.png', 'l1.png'], 'b2 плох — альбом b целиком; у россыпи только l2');
  assert.ok(heroines.calls > 0);
  // Запись стены поменялась (другой stamp) — другой ответ, а не память
  answer = { ok: true, bad: new Set(), stamp: '2' };
  assert.deepStrictEqual([...(await strict.of('A')).keys()].sort(), ['a1.png', 'b1.png', 'b2.png', 'l1.png', 'l2.png']);
  answer = { ok: false, bad: new Set(), stamp: '3' };
  assert.strictEqual((await strict.of('A')).size, 0, 'стена признала игру детской — пусто');
  answer = null;
  assert.strictEqual(await strict.of('A'), null, 'записи стены нет — игру новым местам не показываем');
});

// Стенд «Дальше похожие»: подставные игры с готовыми векторами; близость кадра к вектору запроса v[0] = 200 / 127 равна m / 127
function driftStand(rows) {
  const { Drift } = require('../src/services/drift.js');
  const { EMBED_SIZE } = require('../src/services/gallery.js');
  const names = ['kimono', 'ghost'];
  const games = {};
  for (const [id, list] of Object.entries(rows)) {
    const mat = new Int8Array(list.length * EMBED_SIZE);
    const byTag = new Map();
    list.forEach(([, m, tag], r) => { mat[r * EMBED_SIZE] = m; if (tag !== undefined) { const at = byTag.get(tag) || byTag.set(tag, { rows: [], ps: [] }).get(tag); at.rows.push(r); at.ps.push(250); } });
    games[id] = { names: list.map((x) => x[0]), mat, byTag };
  }
  const strictMap = {};
  for (const [id, list] of Object.entries(rows)) strictMap[id] = new Map(list.filter((x) => x[3] !== false).map((x) => [x[0], { a: x[4] || x[0], face: null }]));
  const drift = new Drift();
  drift.setDependencies({ gallery: { searchData: async (id) => games[id] || null, tags: { list: async () => names } }, strict: { of: async (id) => strictMap[id] || null } });
  const vec = new Float32Array(EMBED_SIZE);
  vec[0] = 200 / 127;
  return { drift, vec };
}

test('дальше похожие: следующий — самый похожий из не показанных; из другой игры, если хуже лучшего не больше чем на 0,05; копии кадра и альбомы показанных не идут; ничего не осталось — null', async () => {
  const { drift, vec } = driftStand({
    A: [['cur.png', 127], ['near.png', 114], ['copy.png', 127], ['far.png', 60]],
    B: [['other.png', 109]],
  });
  const ids = ['A', 'B'];
  const from = { game: 'A', file: 'cur.png' };
  // Лучший в игре 0,90, из другой игры 0,86: разница меньше 0,05 — берём другую
  let hit = await drift.next(vec, ids, { from, seen: [] });
  assert.deepStrictEqual([hit.game, hit.file], ['B', 'other.png']);
  // Из другой игры хуже на 0,09 — остаёмся в своей: near.png (copy.png — тот же рисунок, косинус > 0,97; он не в счёт)
  const far = driftStand({ A: [['cur.png', 127], ['near.png', 114], ['copy.png', 127]], B: [['other.png', 100]] });
  hit = await far.drift.next(far.vec, ids, { from, seen: [] });
  assert.deepStrictEqual([hit.game, hit.file], ['A', 'near.png']);
  // Показанные не идут; альбом показанного кадра — тоже (варианты одного CG подряд не нужны)
  const album = driftStand({ A: [['cur.png', 127, undefined, true, 'album-1'], ['var.png', 120, undefined, true, 'album-1'], ['other.png', 80, undefined, true, 'album-2']] });
  hit = await album.drift.next(album.vec, ['A'], { from, seen: [] });
  assert.strictEqual(hit.file, 'other.png', 'вариант альбома текущего кадра пропущен');
  hit = await album.drift.next(album.vec, ['A'], { from, seen: [['A', 'other.png']] });
  assert.strictEqual(hit, null, 'ничего не осталось — null');
});

test('дальше похожие: только кадры строгого отбора; скрытые теги, размытое человека и игры не из списка не идут', async () => {
  const { drift, vec } = driftStand({
    A: [['cur.png', 127], ['bad.png', 120, undefined, false], ['hid.png', 110, 1], ['veil.png', 100], ['good.png', 60]],
    B: [['out.png', 125]],
  });
  const from = { game: 'A', file: 'cur.png' };
  const veilOf = async (id) => (id === 'A' ? new Set(['veil.png']) : null);
  const hit = await drift.next(vec, ['A'], { from, seen: [], hide: ['ghost'], veilOf });
  assert.strictEqual(hit.file, 'good.png', 'вне отбора (bad), со скрытым тегом, размытое и игра не из списка (B) — мимо');
  const none = await drift.next(vec, ['A'], { from, seen: [['A', 'good.png']], hide: ['ghost'], veilOf });
  assert.strictEqual(none, null);
});

test('кино: файл кадра заменили — побеждает последняя запись тегов, пустая отменяет прежнюю (детский тег и no_humans старого файла не живут)', async (t) => {
  const { strict, write, cg, svc, real, kimono, toddler, bg } = await strictStand(t);
  const files = ['kid', 'wall', 'gone', 'plain'];
  await write('A', files.map((f) => cg(f, [`${f}.png`])), Object.fromEntries(files.map((f) => [`${f}.png`, kimono])));
  const pack = (p) => (p ? real.pack(p) : '');
  const put = (items) => fsp.writeFile(svc.tagsPath('A'), JSON.stringify({ model: 'v', items }));
  // kid: был детским, переразмечен чисто — годен; wall: был с людьми, стал фоном — нет; gone: размечен, потом запись пустая — не размечен
  await put({ 'kid.png\n1': pack(toddler), 'kid.png\n2': pack(kimono), 'wall.png\n1': pack(kimono), 'wall.png\n2': pack(bg), 'gone.png\n1': pack(kimono), 'gone.png\n2': '', 'plain.png\n1': pack(kimono) });
  assert.deepStrictEqual([...(await strict.of('A')).keys()].sort(), ['kid.png', 'plain.png'], 'решает последняя запись кадра');
  // Обратно: чистый стал детским — плох
  await put({ 'kid.png\n1': pack(kimono), 'kid.png\n2': pack(toddler), 'gone.png\n1': '', 'gone.png\n2': pack(kimono), 'plain.png\n1': pack(kimono) });
  assert.deepStrictEqual([...(await strict.of('A')).keys()].sort(), ['gone.png', 'plain.png']);
});

test('кино: запись строгого отбора живёт fresh мс без повторного обхода файлов и стены; позже — проверяется заново', async (t) => {
  const { strict, write, cg, kimono, heroines } = await strictStand(t);
  await write('A', [cg('a', ['a1.png'])], { 'a1.png': kimono });
  strict.fresh = 60000;
  await strict.of('A');
  const calls = heroines.calls;
  const again = await strict.of('A');
  assert.strictEqual(heroines.calls, calls, 'свежая запись — стену не спрашиваем');
  assert.deepStrictEqual([...again.keys()], ['a1.png']);
  strict.fresh = 0;
  await strict.of('A');
  assert.ok(heroines.calls > calls, 'окно вышло — стена спрошена заново');
});

test('кино: слово только для новых мест (нет в стоп-списке галереи) отсекает только правило по словам (blockedWord) — убери его, и тест падает', async (t) => {
  const { strict, write, cg, kimono, wordTag, svc, onlyWords } = await strictStand(t);
  // Такое слово — не из стоп-списка галереи, его ловит только blockedWord по словам
  assert.strictEqual(svc.tags.blocked(onlyWords), false, 'без слов правило галереи его не знает');
  await write('A', [cg('s', ['s1.png']), cg('ok', ['o.png'])], { 's1.png': wordTag, 'o.png': kimono });
  assert.deepStrictEqual([...(await strict.of('A')).keys()], ['o.png']);
});

test('«Дальше похожие» — у человека один шаг за раз и не чаще раза в секунду, на сервер не больше двух сразу', () => {
  const { Drift } = require('../src/services/drift.js');
  const d = new Drift();
  const a = d.enter('p:1', 10000);
  assert.ok(a, 'первый шаг идёт');
  assert.strictEqual(d.enter('p:1', 10500), null, 'второй, пока первый не закончен, — отказ');
  a();
  assert.strictEqual(d.enter('p:1', 10600), null, 'и не чаще раза в секунду');
  const b = d.enter('p:1', 11100);
  assert.ok(b, 'через секунду — можно');
  const c = d.enter('p:2', 11100);
  assert.ok(c, 'другому человеку — можно');
  assert.strictEqual(d.enter('p:3', 11100), null, 'третий сразу на сервер — отказ');
  b(); c();
  assert.ok(d.enter('p:3', 11200), 'места освободились');
});

test('строгие кадры: итог, посчитанный через смену списка владельца, в память не кладётся, а свежее чужое не стирается', async (t) => {
  const { setSavedSecret } = require('../src/utils/secrets.js');
  const env = process.env.BLOCKED_TAGS;
  delete process.env.BLOCKED_TAGS;
  t.after(() => { setSavedSecret('blocked', ''); if (env !== undefined) process.env.BLOCKED_TAGS = env; });
  setSavedSecret('blocked', '');
  let flip = true;
  const { strict, write, cg, kimono } = await strictStand(t, { strictOf: async () => { if (flip) setSavedSecret('blocked', 'zzflip'); return { ok: true, bad: new Set(), stamp: '1' }; } });
  await write('A', [cg('ok', ['a1.png'])], { 'a1.png': kimono });
  const mine = { stamp: 'другой', map: new Map(), at: Date.now() };
  strict.memo.set('A', mine);
  assert.strictEqual((await strict.of('A')).size, 1);
  assert.strictEqual(strict.memo.get('A'), mine, 'расчёт шёл через смену списка: ничего не записано и чужая запись цела');
  flip = false;
  setSavedSecret('blocked', '');
  await strict.of('A');
  assert.notStrictEqual(strict.memo.get('A'), mine, 'без смены списка итог запоминается');
});
