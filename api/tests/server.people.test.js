// «Кто есть кто»: персонажи, лица, имена, описания, «Открыть сцену» и «Где её встретить».
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const { API, nativeFetch, dbService, llm, fakeLLM, tlGame, pngOf, wordsService, b2Key, b2Translate, hiddenDb } = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

test('сцены библиотеки: отбор по тегам, исключение и скрытые теги, числа сужаются, в очереди те же сцены; скрытые кадры не в поиске', async (t) => {
  const { LibraryScenes } = require('../src/services/libraryScenes.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'scene-tags-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const index = path.join(root, 'index.json');
  const tagsFile = path.join(root, 'tags.json');
  await fsp.writeFile(index, '{}');
  await fsp.writeFile(tagsFile, '{}');
  const albums = [
    { key: 'e/One', script: 's', kind: 'cg', files: ['a.png', 'b.png'] },        // castle на a, maid на b — одна сцена
    { key: 'e/Two', script: 's', kind: 'cg', files: ['c.png'] },                 // castle, cat
    { key: 'e/Three', script: 's', kind: 'cg', files: ['d.png'] },               // без тегов
  ];
  const gallery = { indexPath: () => index, tagsPath: () => tagsFile, cached: async () => ({ albums }), gameTags: async () => ({ files: ['a.png', 'b.png', 'c.png'], tags: [{ tag: 'castle', f: [0, 2] }, { tag: 'maid', f: [1] }, { tag: 'cat', f: [2] }] }) };
  const lib = new LibraryScenes();
  lib.setDependencies({ gallery });
  const titles = (r) => r.games.flatMap((g) => g.rows.map((x) => x.title));
  const count = (r) => Object.fromEntries(r.tags.map((x) => [x.tag, x.n]));
  const all = await lib.list(['G'], {});
  assert.strictEqual(all.total, 3);
  assert.deepStrictEqual(count(all), { castle: 2, maid: 1, cat: 1 });
  const both = await lib.list(['G'], { tags: ['castle', 'maid'] });
  assert.deepStrictEqual(titles(both), ['One'], 'теги на разных кадрах одной сцены');
  const one = await lib.list(['G'], { tags: ['castle'] });
  assert.deepStrictEqual(count(one), { castle: 2, maid: 1, cat: 1 });
  assert.deepStrictEqual(one.counts, { all: 2, scenes: 2, dialogue: 0 });
  assert.deepStrictEqual(titles(await lib.list(['G'], { not: ['cat'] })), ['One', 'Three'], 'сцена без разметки остаётся');
  const hidden = await lib.list(['G'], { hide: ['maid'] });
  assert.deepStrictEqual(titles(hidden), ['Two', 'Three']);
  assert.ok(!('maid' in count(hidden)), 'скрытый тег в панель не идёт');
  assert.deepStrictEqual((await lib.queue(['G'], { tags: ['castle'], not: ['cat'] })).queue.map((x) => x.title), ['One']);
  // Скрытый тег в поиске по картинкам и «Похожих»
  const { GalleryService } = require('../src/services/gallery.js');
  const real = require('../src/services/galleryTags.js');
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: true, version: 'v', embedModel: 'clip' };
  svc.tags = { version: 'wd', unpack: real.unpack, list: async () => [null, 'maid'] };
  svc.knows = async () => true;
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  const vec = (i) => Buffer.from(Int8Array.from({ length: 512 }, (_, k) => (k === 0 ? 100 : k === i + 1 ? 120 : 0))).toString('base64');
  await fsp.writeFile(svc.picturesPath('G'), JSON.stringify({ model: 'clip', items: { 'm.png\n1': vec(1), 'o.png\n1': vec(2), 'w.png\n1': vec(3) } }));
  await fsp.writeFile(svc.tagsPath('G'), JSON.stringify({ model: 'wd', items: { 'm.png\n1': real.pack([1, 230]), 'w.png\n1': real.pack([1, 20]) } }));
  const q = Float32Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0));
  assert.deepStrictEqual((await svc.searchPictures(q, ['G'], 5, { hide: ['maid'] })).rows.map((r) => r.file).sort(), ['o.png', 'w.png'], 'слабый тег (0,08) не скрывает');
});

test('сцены библиотеки: строки как у вкладок галереи, отбор, ряд на игру, вся игра, очередь; новое оглавление — заново', async (t) => {
  const { LibraryScenes, tabRows } = require('../src/services/libraryScenes.js');
  // Как galleryView.sceneRows: гости альбома — по строке, одинаковые названия — с номером, обложка гостя — его кадр; диалоги отдельно
  const albums = [
    { key: 'events/1/Bath', kind: 'cg', files: ['a.png', 'b.png'], script: true, sum: { l: 5, v: 1 } },
    { key: 'events/2/Bath', kind: 'cg', files: ['c.png'], script: true, title: 'Bath', sum: { l: 2, a: 1 } },
    { key: 'events/3/Room#par', kind: 'cg', files: ['d.png', 'e.png'], script: true, scenes: [{ t: 'Night', f: [1], sum: { l: 3 } }, { t: '', f: [0] }] },
    { key: 'dialogue/4', kind: 'dialogue', files: ['f.png'], script: true, sum: { l: 4, v: 1 } },
    { key: 'pics/5', kind: 'cg', files: ['g.png'] },
  ];
  assert.deepStrictEqual(tabRows(albums, false).map((r) => [r.key, r.n, r.title, r.cover]), [
    ['events/1/Bath', 0, 'Bath 1', 'a.png'], ['events/2/Bath', 0, 'Bath 2', 'c.png'], ['events/3/Room#par', 0, 'Night', 'e.png'], ['events/3/Room#par', 1, 'Room', 'd.png'],
  ]);
  assert.deepStrictEqual(tabRows(albums, true).map((r) => r.key), ['dialogue/4']);

  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-libscenes-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const idx = { A: albums, B: [{ key: 'events/9/X', kind: 'cg', files: ['x.png'], script: true, sum: { l: 1 } }] };
  let reads = 0;
  const gallery = { indexPath: (id) => path.join(dir, `${id}.json`), cached: async (id) => { reads++; return { albums: idx[id] }; } };
  for (const id of ['A', 'B']) await fsp.writeFile(gallery.indexPath(id), '{}');
  const ls = new LibraryScenes();
  ls.setDependencies({ gallery });
  // Игры без оглавления (C) — нет; per — первых строк на игру, count — все подошедшие
  const all = await ls.list(['A', 'B', 'C'], { per: 2 });
  assert.deepStrictEqual([all.total, all.counts], [6, { all: 6, scenes: 5, dialogue: 1 }]);
  assert.deepStrictEqual(all.games.map((g) => [g.id, g.count, g.rows.length]), [['A', 5, 2], ['B', 1, 1]]);
  // Отбор: числа на чипах — с голосом, но без вкладки
  const v = await ls.list(['A', 'B'], { kind: 'scenes', voice: true });
  assert.deepStrictEqual([v.total, v.counts], [1, { all: 2, scenes: 1, dialogue: 1 }]);
  assert.deepStrictEqual((await ls.list(['A', 'B'], { anim: true })).games.map((g) => g.rows.map((r) => r.title)), [['Bath 2']]);
  // «Ещё N сцен» — вся игра, per не в счёт
  assert.strictEqual((await ls.list(['A', 'B'], { game: 'A', per: 1 })).games[0].rows.length, 5);
  assert.strictEqual(reads, 2, 'оглавление каждой игры прочитано один раз');
  // Очередь: по играм и по порядку; вперемешку — те же сцены
  const order = await ls.queue(['A', 'B'], { kind: 'scenes' });
  assert.deepStrictEqual(order.queue.map((x) => `${x.game}|${x.title}|${x.n}`), ['A|Bath 1|0', 'A|Bath 2|0', 'A|Night|0', 'A|Room|1', 'B|X|0']);
  assert.strictEqual(order.more, false);
  // Следующая порция «подряд» — с from
  assert.deepStrictEqual((await ls.queue(['A', 'B'], { kind: 'scenes', from: 3 })).queue.map((x) => x.title), ['Room', 'X']);
  const random = await ls.queue(['A', 'B'], { kind: 'scenes', random: true, from: 3 });
  assert.deepStrictEqual(random.queue.map((x) => x.title).sort(), order.queue.map((x) => x.title).sort(), 'вперемешку — вся выборка, from не в счёт');
  // Галерею пересобрали (файл оглавления новый) — читаем заново; оглавления больше нет — игры нет
  idx.B = [];
  const later = new Date(Date.now() + 5000);
  await fsp.utimes(gallery.indexPath('B'), later, later);
  await fsp.rm(gallery.indexPath('A'));
  assert.deepStrictEqual((await ls.list(['A', 'B'])).games, []);
  assert.strictEqual(reads, 3);
});

test('сцены библиотеки: значок анимации — у сцены, чьё событие есть в покадровой анимации, или что показывает два кадра одной; Spine, Live2D, ролик движка и анимация из одного кадра — нет; сводка уже знает — без пометки', async (t) => {
  const { LibraryScenes, tabRows } = require('../src/services/libraryScenes.js');
  const albums = [
    // Сцена события m1e2 и покадровая анимация того же события (не сцена: script нет)
    { key: 'scenes/m1e2/Lantern Dance', kind: 'cg', script: true, files: ['d1.png', 'd2.png'], sum: { l: 3 } },
    { key: 'scenes/m1e2/anim', kind: 'animation', anim: true, files: ['f1.png', 'f2.png', 'f3.png'] },
    // Петля картинок без события: сцена с двумя её кадрами — с анимацией, с одним — нет
    { key: 'pics/waves', kind: 'cg', anim: true, files: ['w1.png', 'w2.png', 'w3.png'] },
    { key: 'events/5/Harbor', kind: 'cg', script: true, files: ['w1.png', 'w2.png', 'x.png'], sum: { l: 2 } },
    { key: 'events/6/Pier', kind: 'cg', script: true, files: ['w1.png', 'w1.png', 's.png'], sum: { l: 2 } },
    // Spine, Live2D, ролик движка и «анимация» из одного кадра — не покадровая анимация
    { key: 'scenes/m3e1/rig', kind: 'animation', anim: true, spine: true, files: ['a.skel', 'a.atlas'] },
    { key: 'scenes/m3e1/Puppet Show', kind: 'cg', script: true, files: ['p.png'] },
    { key: 'scenes/m3e2/model', kind: 'animation', anim: true, live2d: true, files: ['m.moc3', 'm.json'] },
    { key: 'scenes/m3e2/Stage', kind: 'cg', script: true, files: ['q.png'] },
    { key: 'scenes/m3e3/movie', kind: 'engine', anim: true, files: ['v1.png', 'v2.png'] },
    { key: 'scenes/m3e3/Film', kind: 'cg', script: true, files: ['v1.png', 'v2.png'] },
    { key: 'scenes/m3e4/still', kind: 'animation', anim: true, files: ['o.png'] },
    { key: 'scenes/m3e4/Portrait', kind: 'cg', script: true, files: ['o.png'] },
    // Сводка сценария уже знает о петле (sum.a) — своей пометки не нужно
    { key: 'scenes/m1e2/Encore', kind: 'cg', script: true, files: ['f1.png', 'f2.png'], sum: { l: 1, a: 1 } },
    // Гости альбома: у первого — событие альбома, у второго — только свои кадры
    { key: 'events/7/Square', kind: 'cg', script: true, files: ['w2.png', 'w3.png', 'z.png'], scenes: [{ t: 'Morning', f: [2] }, { t: 'Evening', f: [0, 1] }] },
    { key: 'dialogue/8', kind: 'dialogue', script: true, files: ['w1.png', 'w2.png'] },
  ];
  const rows = tabRows(albums, false);
  assert.deepStrictEqual(rows.map((r) => [r.title, !!r.anim]), [
    ['Lantern Dance', true], ['Harbor', true], ['Pier', false], ['Puppet Show', false], ['Stage', false], ['Film', false], ['Portrait', false],
    ['Encore', false], ['Morning', false], ['Evening', true],
  ]);
  assert.ok(!('anim' in rows.find((r) => r.title === 'Encore')), 'сводка знает — ключа anim нет');
  assert.ok(tabRows(albums, true).every((r) => !('anim' in r)), 'у диалогов значка анимации нет');

  // Отбор «С анимацией»: и по сводке, и по пометке
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-libanim-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const gallery = { indexPath: (id) => path.join(dir, `${id}.json`), cached: async () => ({ albums }) };
  await fsp.writeFile(gallery.indexPath('A'), '{}');
  const ls = new LibraryScenes();
  ls.setDependencies({ gallery });
  const anim = await ls.list(['A'], { anim: true });
  assert.deepStrictEqual(anim.games.map((g) => g.rows.map((r) => r.title)), [['Lantern Dance', 'Harbor', 'Encore', 'Evening']]);
});

test('сцены библиотеки: список человека с ограниченным набором не вытесняет память остальных (evict: false)', async () => {
  const { LibraryScenes } = require('../src/services/libraryScenes.js');
  const scenes = new LibraryScenes();
  scenes.setDependencies({ gallery: { cached: async () => null, tagsPath: () => '/nonexistent' } });
  scenes.memo.set('A', { at: 1, rows: [], files: new Map(), frames: [] });
  scenes.memo.set('B', { at: 1, rows: [], files: new Map(), frames: [] });
  scenes.rowsOf = async () => [];
  scenes.rowTags = async () => [];
  await scenes.list(['A'], { evict: false });
  assert.deepStrictEqual([...scenes.memo.keys()].sort(), ['A', 'B'], 'человеку — без вытеснения');
  await scenes.list(['A']);
  assert.deepStrictEqual([...scenes.memo.keys()], ['A'], 'владельцу — как раньше');
});

test('числа персонажа: названия из System.json по statWords.json, менялось ли число — по слотам и прошлой записи', async (t) => {
  const heroine = require('../src/utils/heroineStats.js');
  const { readProgress } = require('../src/utils/saveprogress.js');
  const { createMarkStore } = require('../src/utils/marks.js');
  for (const [name, want] of [['お金', true], ['Savings', true], ['所持金(銀行)', true], ['格納用　お金', false], ['Money Temp Save', false],
    ['館長の好感度', false], ['ナミの頼みで村の外れの古い塔まで手紙を届けて喜ばれた時のお金', false], ['Gold', false], ['', false]]) assert.strictEqual(heroine.isStat(name), want, name);
  // Симпатия — не число «Моей игры», а число людей («Её числа»)
  assert.deepStrictEqual(['館長の好感度', 'Trust Level', 'Love Letter', 'Favorite'].map(heroine.isLove), [true, true, false, false]);
  const games = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-games-'));
  const saves = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-saves-'));
  t.after(() => { fs.rmSync(games, { recursive: true, force: true }); fs.rmSync(saves, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(games, 'G', 'data'), { recursive: true });
  fs.writeFileSync(path.join(games, 'G', 'data', 'System.json'), JSON.stringify({ variables: ['', 'お金', 'Gold', 'Savings', 'お金 Temp', 'ナミの好感度'] }));
  fs.mkdirSync(path.join(saves, 'G'), { recursive: true });
  const slot = (n, frames, vars) => fs.writeFileSync(path.join(saves, 'G', `RPG%20File${n}.json`), JSON.stringify({ system: { _framesOnSave: frames }, variables: { _data: ['@a', ...vars].slice(1) } }));
  // Один слот: сравнивать не с чем — ничего не менялось
  slot(1, 60 * 600, [null, 10, 500, 3, 9, 4]);
  let p = await readProgress('G', saves, [], games);
  assert.deepStrictEqual(p.stats.filter((x) => !x.love).map((x) => [x.name, x.value, x.first]), [['お金', 10, 10], ['Savings', 3, 3]], 'Gold и служебные не берутся');
  // Второй, более поздний слот: число менялось — первым в списке
  slot(2, 60 * 1200, [null, 22, 700, 3, 9, 4]);
  p = await readProgress('G', saves, [], games);
  assert.deepStrictEqual(p.stats.filter((x) => !x.love).map((x) => [x.name, x.value, x.first]), [['お金', 22, 10], ['Savings', 3, 3]]);
  // Остался один слот, но прошлая запись помнит, с чего начали
  fs.rmSync(path.join(saves, 'G', 'RPG%20File1.json'));
  p = await readProgress('G', saves, [{ id: 1, first: 10 }], games);
  assert.strictEqual(p.stats[0].first, 10);
  // MV кладёт массив с пометкой «@a»; нечисловое и огромное — мимо
  const vars = new Map([[1, 'a'], [2, 'b'], [3, 'c']]);
  assert.deepStrictEqual(heroine.valuesOf({ variables: { _data: { '@c': 1, '@a': [0, 5, 'x', 1e12] } } }, vars), [{ id: 1, name: 'a', value: 5 }]);
  // Момент: число запоминается, список его отдаёт; без игры или сбой разбора — момента это не ломает. Симпатии в моменте нет
  // Японское название — ещё и на языке интерфейса (наборы слов и statWords.json, names); английское — как есть
  const MONEY = { en: 'Money', ru: 'Деньги', de: 'Geld' };
  assert.deepStrictEqual(await heroine.momentStats('G', JSON.stringify({ variables: { _data: [null, 40, 1, 7, 0, 9] } }), games), [['お金', 40, MONEY], ['Savings', 7]]);
  assert.deepStrictEqual(await heroine.momentStats('Нет', '{}', games), []);
  assert.deepStrictEqual(await heroine.momentStats('G', 'мусор', games), []);
  const store = createMarkStore(saves, { statsOf: (g, raw) => heroine.momentStats(g, raw, games) });
  const made = await store.create('G', { label: 'x', value: JSON.stringify({ variables: { _data: [null, 40, 1, 7] } }) });
  assert.deepStrictEqual((await store.list('G'))[0].stats, [['お金', 40, MONEY], ['Savings', 7]]);
  const plain = await createMarkStore(saves).create('G', { label: 'y', value: '{}' });
  assert.ok(made.id && plain.id);
  assert.strictEqual((await store.list('G')).find((m) => m.id === plain.id).stats, undefined, 'без таких переменных ключа stats нет');
});

// --- «Кто есть кто» (services/people.js) ---
// Игра в своей папке: герои, карты, общее событие и лист лиц; «Путь» — у владельца и у Норы свой; база в памяти
const PEOPLE_NORA = { id: 'u00000000000000a1', isOwner: false };
async function peopleRig(t, id) {
  const people = require('../src/services/people.js');
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'people-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const game = path.join(root, 'game');
  fs.mkdirSync(path.join(game, 'data'), { recursive: true });
  fs.mkdirSync(path.join(game, 'img', 'faces'), { recursive: true });
  const prevMedia = gallery.mediaDir;
  gallery.mediaDir = path.join(root, 'media');
  t.after(() => { gallery.mediaDir = prevMedia; people.forget(id); });
  const put = (name, value) => fs.writeFileSync(path.join(game, 'data', name), JSON.stringify(value));
  // Лист лиц MV: 576×288 (4×2); заголовок PNG — всё, что читает размер
  const sheet = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(sheet);
  sheet.write('IHDR', 12, 'latin1');
  sheet.writeUInt32BE(576, 16);
  sheet.writeUInt32BE(288, 20);
  sheet[24] = 8; sheet[25] = 6;
  fs.writeFileSync(path.join(game, 'img', 'faces', 'Actor1.png'), sheet);
  fs.writeFileSync(path.join(game, 'img', 'faces', 'Secret.png'), sheet);
  const say = (name, line, face = ['', 0]) => [{ code: 101, indent: 0, parameters: [face[0], face[1], 0, 2, name] }, { code: 401, indent: 0, parameters: [line] }];
  const ev = (id, name, list) => ({ id, name, pages: [{ list: [...list.flat(), { code: 0, indent: 0, parameters: [] }] }] });
  const go = (map) => ({ code: 201, indent: 0, parameters: [0, map, 1, 1, 2, 0] });
  put('System.json', { partyMembers: [1], startMapId: 1 });
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 2, name: 'リラ', faceName: 'Actor1', faceIndex: 1, profile: '酒場の娘。', nickname: '看板娘' },
    // Герой из шаблона редактора: ни слова, не в отряде — не человек этой игры
    { id: 3, name: 'Harold', faceName: 'Actor1', faceIndex: 2, profile: '', nickname: '' }]);
  put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Tavern', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: 'Cave', order: 4 }]);
  const maps = {
    1: [ev(1, 'Villager', [1, 2, 3, 4, 5].map((n) => say('Man A', `Town line ${n}`))), ev(2, '', [1, 2, 3, 4].map((n) => say('Man B', `Other line ${n}`))),
      ev(3, 'Door', [say('Hero', "Let's go to the tavern."), [go(2)]])],
    2: [ev(1, 'Bar', [say('', 'ZQX START A いらっしゃい', ['Actor1', 1]), say('バーテン', '注文は？')]), ev(2, 'Table', [say('リラ', 'ZQX START B'), [go(4)]])],
    3: [ev(1, '', [say('Hero', 'debug')])],
    4: [ev(1, 'Goblins', [say('\\N[2]', 'ZQX START C 洞窟だ', ['Actor1', 1]), say('ゴブリン', 'グギャ'), say('ゴブリン', 'ギャギャ')]),
      ev(2, 'Night', [[{ code: 117, indent: 0, parameters: [1] }]])],
  };
  const writeMaps = () => { for (const [n, events] of Object.entries(maps)) put(`Map${String(n).padStart(3, '0')}.json`, { displayName: '', events: [null, ...events] }); };
  writeMaps();
  put('CommonEvents.json', [null, { id: 1, name: 'リラの夜', list: [...say('リラ', 'ZQX LATER LINE 夜だね', ['Actor1', 1]), ...say('ゴブリン', 'ギー'), { code: 0, indent: 0, parameters: [] }] }]);
  t.mock.method(gallery, 'contentRoot', async (x) => (x === id ? game : null));
  const index = { scripts: 'scripts-1', albums: [{ key: 'events/ce1', kind: 'cg', script: true, ev: 'ce1', files: ['a.png'] }, { key: 'events/m4e1', kind: 'cg', script: true, ev: 'm4e1p0', files: ['b.png'] }] };
  t.mock.method(gallery, 'cached', async (x) => (x === id ? index : null));
  t.mock.method(gallery, 'cast', async () => ({ scenes: { names: [['リラ', 2], ['ゴブリン', 1]], rows: { 'events/ce1\n0': [0], 'events/m4e1\n0': [0, 1] } } }));
  // «Путь»: Нора была в таверне и видела ночную сцену (общее событие 1); у владельца — пусто
  const owner = createJournal(path.join(root, 'saves-owner'));
  const nora = createJournal(path.join(root, 'saves-nora'));
  await nora.add(id, { kind: 'map', label: 'Tavern', mapId: 2 });
  await nora.add(id, { kind: 'scene', label: 'Night', key: 'ce:1' });
  t.mock.method(personStores, 'storesFor', (person) => ({ journal: person?.id === PEOPLE_NORA.id ? nora : owner }));
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, people_n INTEGER NOT NULL DEFAULT -1, ready INTEGER DEFAULT 1, shelved_at INTEGER DEFAULT 0);
    CREATE TABLE game_people (game_id TEXT NOT NULL, lang TEXT NOT NULL, src TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT '{}', edits TEXT NOT NULL DEFAULT '{}',
      engine TEXT NOT NULL DEFAULT '', usd REAL NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, apart TEXT NOT NULL DEFAULT '[]',
      joined TEXT NOT NULL DEFAULT '[]', genders TEXT NOT NULL DEFAULT '{}', auto_at INTEGER NOT NULL DEFAULT 0, mains TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (game_id, lang));`);
  const prevDb = dbService.db;
  dbService.db = db;
  t.after(async () => { dbService.db = prevDb; await db.close(); });
  const tl = b2Translate({ words: { rowsOf: async () => [] } });
  // Картинки людей фоном не собираем: тест про них зовёт portraitsOf сам
  Object.assign(people.deps, { translate: tl, backoff: [1], portraits: false });
  t.after(() => Object.assign(people.deps, { translate: null, fetch: null, backoff: null, portraits: true }));
  return { people, game, maps, writeMaps, put, db, tl };
}
const personOf = (v, src) => v.people.find((p) => p.src === src);

test('кто есть кто: число людей запоминается в games.people_n — по нему список игр отдаёт hasPeople, и вкладка рисуется сразу', async (t) => {
  const ID = 'People_Count';
  const { people, db } = await peopleRig(t, ID);
  await db.run('INSERT INTO games (id, title) VALUES (?, ?)', [ID, 'x']);
  const n = async () => (await db.get('SELECT people_n FROM games WHERE id = ?', [ID])).people_n;
  assert.strictEqual(await n(), -1, 'не считали — -1, список отдаст null');
  const v = await people.view(ID, null, 'ru', { owner: true });
  for (let i = 0; i < 20 && (await n()) < 0; i++) await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(await n(), v.people.length, 'записано столько, сколько показал ответ');
  assert.ok(v.people.length > 0);
});

test('кто есть кто: подсчёт в фоне заполняет people_n у игры, что ни разу не открывали; уже посчитанную не трогает', async (t) => {
  const ID = 'People_Back';
  const { people, db } = await peopleRig(t, ID);
  await db.run('INSERT INTO games (id, title) VALUES (?, ?)', [ID, 'x']);
  await db.run("INSERT INTO games (id, title, people_n) VALUES ('Counted', 'y', 7)");
  assert.strictEqual(await people.backfillCounts({ pauseMs: 0 }), 1, 'одна игра без числа');
  const n = async (id) => (await db.get('SELECT people_n FROM games WHERE id = ?', [id])).people_n;
  for (let i = 0; i < 20 && (await n(ID)) < 0; i++) await new Promise((r) => setTimeout(r, 10));
  const v = await people.view(ID, null, 'ru', { owner: true });
  assert.ok(v.people.length > 0);
  assert.strictEqual(await n(ID), v.people.length, 'то же число, что показывает окно');
  assert.strictEqual(await n('Counted'), 7);
  assert.strictEqual(await people.backfillCounts({ pauseMs: 0 }), 0, 'считать больше нечего');
});

test('кто есть кто: круг подсчёта сбрасывает список игр у клиентов один раз, а не по игре', async (t) => {
  const ID = 'People_Once';
  const { people, db } = await peopleRig(t, ID);
  const { redisClient } = require('../src/utils/cache.js');
  const del = t.mock.method(redisClient, 'del', async () => 1);
  for (const id of [ID, 'Once_B', 'Once_C', 'Once_D']) await db.run('INSERT INTO games (id, title) VALUES (?, ?)', [id, 'x']);
  const done = await people.backfillCounts({ pauseMs: 0 });
  assert.ok(done >= 2, 'посчитано несколько игр');
  assert.ok(del.mock.callCount() <= 1, `список сброшен ${del.mock.callCount()} раз за круг`);
});

test('кто есть кто: пока оглавление галереи не собрано, число не пишем — игру посчитают в следующем круге', async (t) => {
  const ID = 'People_NoIndex';
  const { people, db } = await peopleRig(t, ID);
  const gallery = require('../src/services/gallery.js');
  await db.run('INSERT INTO games (id, title) VALUES (?, ?)', [ID, 'x']);
  const n = async () => (await db.get('SELECT people_n FROM games WHERE id = ?', [ID])).people_n;
  const real = gallery.cached;
  gallery.cached = async () => null;
  t.after(() => { gallery.cached = real; });
  assert.strictEqual(await people.countOf(ID), null, 'без оглавления — не знаем');
  assert.strictEqual(await people.backfillCounts({ pauseMs: 0 }), 0);
  assert.strictEqual(await n(), -1, 'ничего не записано');
  gallery.cached = real;
  assert.strictEqual(await people.backfillCounts({ pauseMs: 0 }), 1, 'оглавление появилось — игра посчитана');
  assert.ok((await n()) > 0);
});

test('кто есть кто: игра удалена и добавлена с тем же id — подсчёт пишет число заново, память о прежнем не мешает', async (t) => {
  const ID = 'People_Again';
  const { people, db } = await peopleRig(t, ID);
  await db.run('INSERT INTO games (id, title) VALUES (?, ?)', [ID, 'x']);
  const n = async () => (await db.get('SELECT people_n FROM games WHERE id = ?', [ID])).people_n;
  await people.backfillCounts({ pauseMs: 0 });
  const first = await n();
  assert.ok(first > 0);
  await db.run('DELETE FROM games WHERE id = ?', [ID]);
  await db.run('INSERT INTO games (id, title) VALUES (?, ?)', [ID, 'x']);
  assert.strictEqual(await n(), -1);
  assert.strictEqual(await people.backfillCounts({ pauseMs: 0 }), 1);
  assert.strictEqual(await n(), first, 'число записано снова');
});

test('кто есть кто: люди — герои Actors.json и говорящие («Man A» и «Man B» — один); встречен и найдено — по своему «Пути»; места без служебных карт; лица — только свои; без ключа — без текста и без трат', async (t) => {
  const ID = 'People_Free';
  const { people, tl, put } = await peopleRig(t, ID);
  const { seen } = await fakeLLM(t, () => ({ content: {} }));
  const mine = await people.view(ID, null, 'ru', { owner: true });
  assert.deepStrictEqual(mine.people.map((p) => p.src).sort(), ['Hero', 'Man', 'ゴブリン', 'リラ'], 'Harold молчит и не в отряде; ゴブリン — три реплики, но есть в сцене');
  const lira = personOf(mine, 'リラ');
  assert.deepStrictEqual([lira.id, lira.face, lira.scenes, lira.found, lira.met, lira.profile], ['a2', { f: 'Actor1', i: 1, c: 4, r: 2 }, 2, 0, false, '看板娘 — 酒場の娘。']);
  assert.deepStrictEqual([personOf(mine, 'Hero').met, personOf(mine, 'Hero').party], [true, true], 'отряд с начала — встречен сразу');
  assert.deepStrictEqual([lira.start, lira.full, lira.role, mine.engine, mine.estimate, mine.made], [[], [], '', null, undefined, null], 'без ключа — только данные игры');
  // Нора была в таверне и видела ночную сцену: Лира встречена, одна сцена найдена; ゴブリン — в найденной сцене
  const hers = await people.view(ID, PEOPLE_NORA, 'ru');
  assert.deepStrictEqual([personOf(hers, 'リラ').met, personOf(hers, 'リラ').found, personOf(hers, 'ゴブリン').met, personOf(hers, 'Man').met], [true, 1, true, false]);
  assert.deepStrictEqual(hers.places.map((p) => [p.src, p.visited]), [['Town', false], ['Tavern', true], ['Cave', false]], 'по сюжету: от первой карты по переходам; «Debug Room» — не место');
  assert.deepStrictEqual(hers.places.find((p) => p.src === 'Cave').scenes, 2, 'сцена общего события — на карте того, кто его зовёт');
  const link = hers.links.find((l) => [l.a, l.b].includes('a2'));
  assert.deepStrictEqual([link.scenes, link.events, link.w], [1, 2, 4], 'общая сцена весит вдвое');
  // Лица: лист этой игры — да; лист, которого нет у её людей, и путь наружу — нет
  assert.ok((await people.face(ID, 'Actor1'))?.data?.length > 0);
  for (const f of ['Secret', '../faces/Actor1', '', 'Actor1.png']) assert.strictEqual(await people.face(ID, f), null, f);
  await assert.rejects(people.start(ID, 'ru'), (e) => e.status === 409 && e.reason === 'no-engine');
  assert.deepStrictEqual(await people.estimate(ID, 'ru'), { todo: 0, usd: null, sec: 0, engine: null });
  assert.deepStrictEqual([seen.length, tl.spent.length], [0, 0], 'без ключа — ни одного запроса');
  // Служебная карта с номером на конце («OP1» — та же заставка, что «OP») и «Scenario» — тоже не места
  for (const name of ['OP1', 'Scenario 2']) {
    put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Tavern', order: 2 }, { id: 3, name, order: 3 }, { id: 4, name: 'Cave', order: 4 }]);
    put('System.json', { partyMembers: [1], startMapId: 1, mark: name });
    assert.deepStrictEqual((await people.view(ID, PEOPLE_NORA, 'ru')).places.map((p) => p.src), ['Town', 'Tavern', 'Cave'], name);
  }
});

test('кто есть кто: «с начала» — только строки первых появлений; предложение без номеров строк не берём; ссылки — место, событие, реплика и сцена; правка владельца переживает новую сборку', async (t) => {
  const ID = 'People_Paid';
  const { people, maps, writeMaps, put, tl } = await peopleRig(t, ID);
  const { base, seen } = await fakeLLM(t, (body, user) => {
    const sys = body.messages[0].content;
    if (/Who's who/.test(sys)) {
      if (user.name !== 'リラ') return { content: { role: 'горожанин', start: [{ t: 'Он говорит с героем в городе.', l: [1] }], full: [] } };
      return { content: { name: 'Лира', gender: 'f', role: 'служанка таверны', manner: 'вежливая',
        start: [{ t: 'Лира встречает героя в таверне.', l: [1] }, { t: 'Это предложение без ссылки.', l: [] }],
        full: [{ t: 'Позже Лира ночью идёт в пещеру.', l: [user.start.length + 1] }, { t: 'Выдуманная строка про неё.', l: [999] }] } };
    }
    if (/each place/.test(sys)) return { content: { places: user.places.map((p) => ({ id: p.id, name: p.name === 'Tavern' ? 'Таверна' : '', line: p.name === 'Tavern' ? 'Шумная таверна у дороги.' : '' })) } };
    return { content: { pairs: user.pairs.map((p) => ({ id: p.id, label: 'враги' })) } };
  });
  b2Key(t, 'sk-test0123456789abcdef');
  people.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const est = await people.estimate(ID, 'ru');
  assert.ok(est.engine === 'llm' && est.todo === 4 && est.places === 3 && est.pairs === 1 && est.usd[0] > 0 && est.usd[1] > est.usd[0] && est.usd[1] < 0.05, JSON.stringify(est));
  assert.deepStrictEqual((await people.view(ID, null, 'ru', { owner: true, price: true })).estimate.todo, 4, 'цена — владельцу, в ответе окна');
  assert.ok(!('estimate' in await people.view(ID, null, 'ru', { owner: true })), 'без price — без цены: окно спрашивает список при каждом открытии');
  await people.start(ID, 'ru');
  await people.running(ID);
  assert.strictEqual(seen.length, 6, 'четыре человека, места одной пачкой, пары');
  assert.strictEqual(seen.find((s) => /each place/.test(s.body.messages[0].content)).user.known_names?.['リラ'], 'Лира', 'написание, что решил этот же проход, — и местам, и парам');
  const asked = seen.find((s) => s.user.name === 'リラ').user;
  assert.ok(asked.start.join('\n').includes('ZQX START A') && asked.start.join('\n').includes('ZQX START C'), asked.start.join('\n'));
  assert.ok(!asked.start.join('\n').includes('ZQX LATER') && asked.later.join('\n').includes('ZQX LATER LINE'), 'первые три появления — «с начала», остальное — дальше');
  assert.match(asked.start[0], /^L1 \[Tavern\] リラ: ZQX START A/, 'реплика с лицом героини — её');
  assert.match(seen[0].body.messages[0].content, /Never state or guess anyone's age/);
  assert.ok(tl.spent.length === 6 && tl.spent.every(([e, usd]) => e === 'llm' && usd > 0));
  const paid = (await dbService.get().get('SELECT usd FROM game_people WHERE game_id = ?', [ID])).usd;
  assert.ok(Math.abs(paid - tl.spent.reduce((n, [, usd]) => n + usd, 0)) < 1e-12, `в строке игры — сумма запросов, без двойного счёта: ${paid}`);
  const v = await people.view(ID, PEOPLE_NORA, 'ru');
  const lira = personOf(v, 'リラ');
  assert.deepStrictEqual([lira.name, lira.role, lira.gender, lira.manner], ['Лира', 'служанка таверны', 'f', 'вежливая']);
  assert.deepStrictEqual(lira.start.map((x) => x.t), ['Лира встречает героя в таверне.'], 'без номеров строк — не берём');
  assert.deepStrictEqual(lira.full.map((x) => x.t), ['Позже Лира ночью идёт в пещеру.'], 'номер не из запроса — не берём');
  assert.deepStrictEqual(lira.refs[lira.start[0].r[0]], { line: 1, map: 2, ev: 1, place: 'Таверна', event: 'Bar' });
  // У сцены — найдена ли она (Нора видела ночную сцену): под замком окно ненайденную не открывает. Имя события иероглифами без перевода
  // («リラの夜») — без имени, как у «Впервые»: человек его не прочтёт
  assert.deepStrictEqual(lira.refs[lira.full[0].r[0]], { line: 1, ce: 1, place: 'Cave', event: '', scene: { key: 'events/ce1', ev: 'ce1', n: 0, f: true, line: 'ce1:1' } });
  assert.deepStrictEqual(v.places.find((p) => p.id === 'm2').line, 'Шумная таверна у дороги.');
  assert.strictEqual(v.links.find((l) => [l.a, l.b].includes('a2')).label, 'враги');
  assert.deepStrictEqual(await require('../src/services/sceneTitles.js').knownNames(ID, 'ru'), { リラ: 'Лира', Tavern: 'Таверна' }, 'написания — туда же, где их берут названия сцен');
  assert.deepStrictEqual((await people.estimate(ID, 'ru')).todo, 0, 'всё сделано — второй раз не платим');

  // Правка владельца — поверх сделанного; пусто — вернуть сделанное
  await people.edit(ID, 'ru', 'a2', { role: 'хозяйка таверны', full: 'Своя строка владельца.' });
  await people.edit(ID, 'ru', 'a2', { full: '' });
  await assert.rejects(people.edit(ID, 'ru', 'a99', { role: 'x' }), (e) => e.status === 404);
  let after = personOf(await people.view(ID, null, 'ru'), 'リラ');
  assert.deepStrictEqual([after.role, after.full.map((x) => x.t), after.edited], ['хозяйка таверны', ['Позже Лира ночью идёт в пещеру.'], ['role']]);

  // Игра сменилась: у Лиры новая реплика — запись устарела; новая сборка спрашивает только её, правка остаётся
  maps[4][0].pages[0].list.splice(-1, 0, ...[{ code: 101, indent: 0, parameters: ['Actor1', 1, 0, 2, 'リラ'] }, { code: 401, indent: 0, parameters: ['ZQX NEW LINE'] }]);
  writeMaps();
  put('System.json', { partyMembers: [1], startMapId: 1, versionId: 2 });
  people.forget(ID);
  const stale = await people.view(ID, null, 'ru', { owner: true, price: true });
  assert.deepStrictEqual([stale.stale, stale.estimate.todo], [true, 1]);
  const before = seen.length;
  await people.start(ID, 'ru');
  await people.running(ID);
  assert.strictEqual(seen.slice(before).filter((s) => /Who's who/.test(s.body.messages[0].content)).map((s) => s.user.name).join(), 'リラ');
  after = await people.view(ID, null, 'ru');
  assert.deepStrictEqual([after.stale, personOf(after, 'リラ').role], [false, 'хозяйка таверны']);
});

// Картинка без библиотек: w×h RGBA, прямоугольники [x0, y0, x1, y1, [r, g, b, a]] на прозрачном холсте
function rectsPng(w, h, rects) {
  const px = Buffer.alloc(w * h * 4);
  for (const [x0, y0, x1, y1, c] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) Buffer.from(c).copy(px, (y * w + x) * 4);
  const head = pngOf(w, h).subarray(0, 33);
  const zlib = require('zlib');
  const raw = Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.concat([Buffer.from([0]), px.subarray(y * w * 4, (y + 1) * w * 4)])));
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  return Buffer.concat([head, chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('кто есть кто: портрет без листа лиц — свой кадр в рост (высокий, стоит на крае, не только в сценах; кадр сцены — нет) со слоем лица, «Без спойлеров» — ранний вид; спрайт карты, враг, иначе буква; вырезки — только из решения', async (t) => {
  const ID = 'People_Pics';
  const { people, game, maps, writeMaps, put } = await peopleRig(t, ID);
  const gallery = require('../src/services/gallery.js');
  const dir = (sub) => { const d = path.join(game, 'img', sub); fs.mkdirSync(d, { recursive: true }); return d; };
  const KEY = 'a5'.repeat(16);
  const enc = (png) => Buffer.concat([Buffer.from('5250474D56000000000301000000000000', 'hex').subarray(0, 16), Buffer.from(png.subarray(0, 16).map((b, i) => b ^ parseInt(KEY.slice(i * 2, i * 2 + 2), 16))), png.subarray(16)]);
  const figure = (c) => rectsPng(200, 400, [[50, 40, 150, 400, c]]);
  fs.writeFileSync(path.join(dir('pictures'), 'Man_old.png'), figure([200, 180, 160, 255]));
  fs.writeFileSync(path.join(dir('pictures'), 'Man_new.rpgmvp'), enc(figure([90, 120, 200, 255])));
  // Слой лица поверх (выше по номеру, внутри и мелкий)
  fs.writeFileSync(path.join(dir('pictures'), 'Man_blush.png'), rectsPng(200, 400, [[80, 60, 120, 90, [220, 60, 60, 255]]]));
  fs.writeFileSync(path.join(dir('pictures'), 'Goblin_cg.png'), rectsPng(816, 624, [[0, 0, 816, 624, [40, 90, 40, 255]]]));
  // Лист 12×8 клеток 48×48: у четвёртого персонажа — светлая фигура; «$Mob» — один персонаж, чёрный силуэт
  fs.writeFileSync(path.join(dir('characters'), 'People1.png'), rectsPng(576, 384, [[490, 8, 518, 44, [230, 200, 120, 255]]]));
  fs.writeFileSync(path.join(dir('characters'), '$Mob.png'), rectsPng(144, 192, [[56, 8, 88, 44, [10, 10, 10, 255]]]));
  fs.writeFileSync(path.join(dir('enemies'), 'Goblin.png'), rectsPng(100, 220, [[20, 10, 80, 220, [120, 160, 90, 255]]]));
  put('Enemies.json', [null, { id: 1, name: 'ゴブリン', battlerName: 'Goblin' }]);
  put('System.json', { partyMembers: [1], startMapId: 1, encryptionKey: KEY });
  const say = (name, line) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, name] }, { code: 401, indent: 0, parameters: [line] }];
  const ev = (id, name, list, image) => ({ id, name, pages: [{ ...(image ? { image: { characterName: image[0], characterIndex: image[1] } } : {}), list: [...list.flat(2), { code: 0, indent: 0, parameters: [] }] }] });
  const show = (id, name) => ({ code: 231, indent: 0, parameters: [id, name, 0, 0, 0, 0, 100, 100, 255, 0] });
  const erase = (id) => ({ code: 235, indent: 0, parameters: [id] });
  const lines = (who, n, tag) => Array.from({ length: n }, (_, k) => say(who, `${tag} ${k}`));
  // Ранний вид — на первой карте (Man_old), частый — дальше по сюжету (Man_new со слоем лица); кадр сцены (Goblin_cg) — в сцене галереи (m4e1)
  maps[1][0].pages[0].list.unshift(show(1, 'Man_old'));
  maps[1][1].pages[0].list.unshift(show(1, 'Man_old'));
  maps[1].push(ev(4, 'Gate', [lines('Guard', 8, 'Gate')], ['People1', 3]), ev(5, 'Alley', [lines('Shade', 8, 'Alley')], ['$Mob', 0]));
  maps[2].push(ev(3, 'Stage', [show(1, 'Man_new'), show(2, 'Man_blush'), lines('Man', 8, 'Stage'), erase(2), erase(1), lines('Man', 7, 'Stage more')]));
  maps[4].push(ev(3, 'Rest', [show(1, 'Man_new'), show(2, 'Man_blush'), lines('Man', 3, 'Rest'), erase(1), erase(2), lines('Man', 7, 'Rest more')]));
  maps[4][0].pages[0].list.unshift(show(5, 'Goblin_cg'));
  writeMaps();

  assert.strictEqual(personOf(await people.view(ID, null, 'ru'), 'Man').pic, undefined, 'решения ещё нет — буква, сборка фоном');
  const decided = await people.portraitsOf(ID);
  const v = await people.view(ID, null, 'ru');
  const saved = JSON.parse(fs.readFileSync(path.join(gallery.mediaDir, ID, 'people-pics.json'), 'utf8'));
  const [man, guard, goblin] = ['Man', 'Guard', 'ゴブリン'].map((s) => personOf(v, s));
  assert.deepStrictEqual([decided[man.id].k, decided[guard.id].k, decided[goblin.id].k], ['stand', 'sprite', 'enemy']);
  assert.deepStrictEqual([personOf(v, 'Hero').pic, personOf(v, 'リラ').pic, personOf(v, 'Shade').pic], [undefined, undefined, undefined], 'с листом лиц — лицо; чёрный силуэт — буква');
  const crop = (h) => saved.crops[h];
  assert.deepStrictEqual([Object.keys(man.pic).sort(), crop(man.pic.u).rel, crop(man.pic.u).layers], [['u', 'u0'], 'img/pictures/Man_new.rpgmvp', [{ rel: 'img/pictures/Man_blush.png', dx: 0, dy: 0 }]], 'частый вид — со слоем лица');
  assert.deepStrictEqual([crop(man.pic.u0).rel, crop(man.pic.u0).layers], ['img/pictures/Man_old.png', []], '«Без спойлеров» — тот, что раньше по сюжету');
  // Портрет в рост («Её страница»): вся высокая картинка, не окно головы, до 720 точек; у низких (враг, спрайт) его нет
  assert.deepStrictEqual([man.tall && crop(man.tall.u).rel, man.tall && crop(man.tall.u).out, man.tall && crop(man.tall.u).crop, guard.tall, goblin.tall], ['img/pictures/Man_new.rpgmvp', 720, [50, 40, 100, 360], undefined, undefined]);
  assert.deepStrictEqual(saved.full[man.id], man.tall, 'решение хранит портреты в рост отдельно');
  const [x, y, w, h] = crop(man.pic.u).crop;
  assert.ok(w === h && w >= 60 && w <= 130 && x >= 30 && y >= 0 && y < 60, `голова: ${crop(man.pic.u).crop}`);
  assert.deepStrictEqual([guard.pic, crop(guard.pic.u).crop], [{ u: guard.pic.u, px: 1 }, [480, 0, 48, 48]], 'клетка четвёртого персонажа: лицом к нам, средний кадр');
  assert.deepStrictEqual([crop(goblin.pic.u).rel, crop(goblin.pic.u).crop[2] === crop(goblin.pic.u).crop[3]], ['img/enemies/Goblin.png', true], 'высокий враг — окно головы');
  assert.ok(Object.values(saved.crops).every((c) => !/_cg/i.test(c.rel)), 'кадра сцены нет');
  // Вырезки: по отпечатку из решения — PNG (голова — не больше 128 точек, спрайт — как есть); чужой отпечаток — нет
  const size = (img) => [img.data.readUInt32BE(16), img.data.readUInt32BE(20)];
  const head = await people.pic(ID, man.pic.u);
  assert.deepStrictEqual([head.type, size(head)[0] === size(head)[1], size(head)[0] <= 128], ['image/png', true, true]);
  assert.deepStrictEqual(size(await people.pic(ID, guard.pic.u)), [48, 48]);
  assert.ok(fs.existsSync(path.join(gallery.mediaDir, ID, 'people', `${man.pic.u}.png`)), 'вырезка ложится в _media/<игра>/people/');
  for (const bad of ['f'.repeat(20), '../people-pics', '']) assert.strictEqual(await people.pic(ID, bad), null, bad);
  // Игру забыли — решение и вырезки долой
  await people.dropGame(ID);
  assert.deepStrictEqual([fs.existsSync(path.join(gallery.mediaDir, ID, 'people-pics.json')), fs.existsSync(path.join(gallery.mediaDir, ID, 'people'))], [false, false]);
});

test('кто есть кто: приметы из самой игры — актёр не из отряда, облачко перед репликой, событие с именем человека, враг «Lv60» и во множественном числе, лист «!» с человеком (но не «!Door»); игра называет картинку сама (\\F[id], параметр с номером героя, TRP_Skit со слоем лица); один человек на трёх языках склеен, таблички — не люди', async (t) => {
  const ID = 'People_Tags';
  const { people, game, maps, writeMaps, put } = await peopleRig(t, ID);
  const dir = (sub) => { const d = path.join(game, 'img', sub); fs.mkdirSync(d, { recursive: true }); return d; };
  const figure = (c) => rectsPng(200, 400, [[50, 40, 150, 400, c]]);
  const pic = (rel, png) => { fs.mkdirSync(path.dirname(path.join(game, 'img', 'pictures', rel)), { recursive: true }); fs.writeFileSync(path.join(game, 'img', 'pictures', rel), png); };
  // Лист 12×8 клеток 48×48: в клетках 3 (Lisa), 4 (Cook), 5 (Baker) — светлые фигуры. «!idlewoman» — человек, «!Door» — предмет
  const cell = (i) => [(i % 4) * 144 + 48 + 10, Math.floor(i / 4) * 192 + 8, (i % 4) * 144 + 48 + 38, Math.floor(i / 4) * 192 + 44, [230, 200, 120, 255]];
  fs.writeFileSync(path.join(dir('characters'), 'People1.png'), rectsPng(576, 384, [cell(3), cell(4), cell(5)]));
  fs.writeFileSync(path.join(dir('characters'), '!idlewoman.png'), rectsPng(576, 384, [cell(0)]));
  fs.writeFileSync(path.join(dir('characters'), '!Door.png'), rectsPng(576, 384, [cell(0)]));
  fs.writeFileSync(path.join(dir('enemies'), 'Orc.png'), rectsPng(100, 220, [[20, 10, 80, 220, [120, 160, 90, 255]]]));
  pic('Nami_a.png', figure([200, 180, 160, 255]));
  pic('Lira_menu.png', figure([90, 120, 200, 255]));
  pic('busts/eve/normal.png', figure([180, 120, 90, 255]));
  pic('busts/eve/normal_1_0.png', rectsPng(200, 400, [[80, 60, 120, 90, [220, 60, 60, 255]]]));
  fs.mkdirSync(path.join(game, 'js'), { recursive: true });
  const params = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, JSON.stringify(v)]));
  fs.writeFileSync(path.join(game, 'js', 'plugins.js'), `var $plugins = ${JSON.stringify([
    { name: 'LL_StandingPicture', status: true, parameters: params({ sPictures: [JSON.stringify({ id: 'nami', imageName: 'Nami_a' })] }) },
    { name: 'LL_MenuScreenBase', status: true, parameters: params({ list: [JSON.stringify({ actorId: '5', image: 'Lira_menu' })] }) },
    { name: 'TRP_Skit', status: true, parameters: params({ SkitActorSettings: [JSON.stringify({ name: 'Eve', inputName: '', fileName: 'eve' })] }) },
  ])};`);
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 2, name: 'リラ', faceName: 'Actor1', faceIndex: 1, profile: '', nickname: '' },
    { id: 5, name: 'Nora', faceName: '', faceIndex: 0, profile: '', nickname: '' },
    { id: 4, name: 'Lisa', faceName: '', faceIndex: 0, characterName: 'People1', characterIndex: 3, profile: '', nickname: '' }]);
  put('Enemies.json', [null, { id: 1, name: 'Orc Lv60', battlerName: 'Orc' }]);
  const say = (name, line) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, name] }, { code: 401, indent: 0, parameters: [line] }];
  const evi = (id, name, list, image) => ({ id, name, pages: [{ ...(image ? { image: { characterName: image[0], characterIndex: image[1] } } : {}), list: [...list.flat(2), { code: 0, indent: 0, parameters: [] }] }] });
  const lines = (who, n, tag, pre) => Array.from({ length: n }, (_, k) => [...(pre ? [pre] : []), ...say(who, `${tag} ${k}`)]);
  const balloon = { code: 213, indent: 0, parameters: [7, 1, false] };
  maps[1].push(
    evi(4, 'Lisa talks', [lines('Lisa', 8, 'Lisa')]),
    evi(5, 'Cook talks', [lines('Cook', 8, 'Cook', balloon)]),
    evi(7, 'Quiet', [], ['People1', 4]),
    evi(8, 'Baker talks', [lines('Baker', 8, 'Baker')]),
    evi(9, 'Baker', [], ['People1', 5]),
    evi(10, 'Orcs talk', [lines('Orcs', 8, 'Orcs')]),
    evi(11, 'Maid', [lines('Maid', 8, 'Maid')], ['!idlewoman', 0]),
    evi(12, 'Door talks', [lines('Keeper', 8, 'Keeper')], ['!Door', 0]),
    evi(13, 'Nami talks', [lines('Nami', 8, 'Nami').map((l) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'Nami'] }, { code: 401, indent: 0, parameters: ['\\F[nami]Hi'] }])]),
    evi(14, 'Eve talks', [lines('Eve', 8, 'Eve')]),
    evi(15, 'Lira talks', [lines('Nora', 8, 'Nora')]),
    evi(16, 'Sign', [lines('Requirements', 8, 'Req')]),
  );
  // Lorena: три написания, одни и те же четыре места
  for (let k = 0; k < 4; k++) maps[1].push(evi(20 + k, `Lang ${k}`, [lines('Lorena', 3, 'S'), lines('ロレナ', 2, 'K'), lines('洛蕾娜', 2, 'C')]));
  writeMaps();

  const decided = await people.portraitsOf(ID);
  const v = await people.view(ID, null, 'en');
  const saved = JSON.parse(fs.readFileSync(path.join(require('../src/services/gallery.js').mediaDir, ID, 'people-pics.json'), 'utf8'));
  const kind = (s) => decided?.[personOf(v, s)?.id]?.k;
  const rel = (s) => saved.crops[decided[personOf(v, s).id].u];
  assert.strictEqual(kind('Lisa'), 'sprite', 'актёр не из отряда: спрайт из Actors.json');
  assert.strictEqual(kind('Cook'), 'sprite', 'облачко на соседнем событии перед каждой репликой');
  assert.deepStrictEqual(rel('Cook').crop, [48, 192, 48, 48]);
  assert.strictEqual(kind('Baker'), 'sprite', 'событие карты с его именем');
  assert.deepStrictEqual(rel('Baker').crop, [192, 192, 48, 48]);
  assert.deepStrictEqual([kind('Orcs'), rel('Orcs').rel], ['enemy', 'img/enemies/Orc.png'], 'враг «Orc Lv60» по «Orcs»');
  assert.strictEqual(kind('Maid'), 'sprite', 'лист «!idlewoman» — человек');
  assert.strictEqual(kind('Keeper'), undefined, 'лист «!Door» — предмет');
  assert.deepStrictEqual([kind('Nami'), rel('Nami').rel], ['stand', 'img/pictures/Nami_a.png'], 'картинка из кода \\F[nami]');
  assert.deepStrictEqual([kind('Nora'), rel('Nora').rel], ['stand', 'img/pictures/Lira_menu.png'], 'параметр плагина с номером героя');
  assert.deepStrictEqual([kind('Eve'), rel('Eve').rel, rel('Eve').layers.map((l) => l.rel)], ['stand', 'img/pictures/busts/eve/normal.png', ['img/pictures/busts/eve/normal_1_0.png']], 'TRP_Skit по имени со слоем лица');
  const names = v.people.map((p) => p.src);
  assert.ok(!names.includes('Requirements'), 'табличка — не человек');
  assert.deepStrictEqual(names.filter((n) => ['Lorena', 'ロレナ', '洛蕾娜'].includes(n)), ['Lorena'], 'один человек на трёх языках');
});

// Реплики «Кто есть кто» для тестов склейки написаний: событие со страницей (спрайт — лист, клетка 0) и реплики подряд (face — лицо
// [лист, номер]); spellPages — событие с несколькими страницами: у каждой свой список команд
const spellEv = (id, list, image) => ({ id, name: '', pages: [{ ...(image ? { image: { characterName: image, characterIndex: 0 } } : {}), list: [...list.flat(Infinity), { code: 0, indent: 0, parameters: [] }] }] });
const spellPages = (id, ...lists) => ({ id, name: '', pages: lists.map((list) => ({ list: [...list.flat(Infinity), { code: 0, indent: 0, parameters: [] }] })) });
const spellSay = (who, n, tag, face = ['', 0]) => Array.from({ length: n }, (_, k) => [{ code: 101, indent: 0, parameters: [face[0], face[1], 0, 2, who] }, { code: 401, indent: 0, parameters: [`${tag} ${k}`] }]);
const spellId = (name) => `s${require('crypto').createHash('sha1').update(name).digest('hex').slice(0, 10)}`;

test('кто есть кто: одно имя в двух написаниях — один человек: остаток перевода в одном разговоре (リゼ/Lise в трёх общих событиях, en — «Lise» из перевода игры; Hayashida/ハヤシダ), опечатка с тем же спрайтом (Sparky/Sparkey); близкие имена, что говорят друг с другом (Tilly/Milly, Lena/Rena), хвост «Customer a/b» и «Maid Gerta/Gerna» с одним спрайтом — двое', async (t) => {
  const ID = 'People_Spell';
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  const talk = (a, b, n) => Array.from({ length: n }, (_, k) => [...spellSay(a, 1, `${a} ${k}`), ...spellSay(b, 1, `${b} ${k}`)]);
  maps[1].push(
    // Перевод переименовал подпись с середины сцены: сначала «リゼ», потом «Lise». Лиц нет — склеивает то, что это три общих события
    spellEv(30, [spellSay('リゼ', 6, 'ja'), spellSay('Lise', 4, 'en')]),
    spellEv(31, [spellSay('リゼ', 3, 'ja2'), spellSay('Lise', 1, 'en2')]), spellEv(44, [spellSay('リゼ', 2, 'ja3'), spellSay('Lise', 1, 'en3')]),
    // То же имя по Хепберну в одной сцене — остаток и без лиц и общих мест
    spellEv(45, [spellSay('ハヤシダ', 3, 'kj'), spellSay('Hayashida', 6, 'ke')]),
    spellEv(32, [spellSay('Sparky', 8, 'a')], 'People2'), spellEv(33, [spellSay('Sparkey', 5, 'b')], 'People2'),
    // Близнецы всюду вместе: общих мест хватило бы, но они говорят друг с другом
    ...[34, 40, 41].map((id) => spellEv(id, [talk('Tilly', 'Milly', 3)], 'People3')), ...[35, 42, 43].map((id) => spellEv(id, [talk('Lena', 'Rena', 3)])),
    spellEv(36, [spellSay('Customer a', 8, 'c')], 'People4'), spellEv(37, [spellSay('Customer b', 8, 'd')], 'People4'),
    spellEv(38, [spellSay('Maid Gerta', 8, 'e')], 'People4'), spellEv(39, [spellSay('Maid Gerna', 8, 'f')], 'People4'),
  );
  writeMaps();
  const w = await people.walkOf(ID);
  const srcs = w.people.map((p) => p.src);
  for (const s of ['Lise', 'Sparkey', 'ハヤシダ']) assert.ok(!srcs.includes(s), `${s} — склеен`);
  for (const s of ['リゼ', 'Sparky', 'Tilly', 'Milly', 'Lena', 'Rena', 'Customer a', 'Customer b', 'Maid Gerta', 'Maid Gerna']) assert.ok(srcs.includes(s), `${s} — свой человек`);
  const rose = w.people.find((p) => p.src === 'リゼ');
  const sparky = w.people.find((p) => p.src === 'Sparky');
  assert.deepStrictEqual([rose.msgs, rose.was, rose.alts, w.variants.Lise], [17, [spellId('Lise')], ['Lise'], rose.id], 'остался тот, кто сказал больше, со своим именем; реплики обоих, второе имя ведёт к нему');
  assert.deepStrictEqual([sparky.msgs, sparky.was], [13, [spellId('Sparkey')]]);
  assert.deepStrictEqual(w.own.en['リゼ'], 'Lise', 'латиница склеенного — перевод самой игры');
  const v = await people.view(ID, null, 'en');
  assert.deepStrictEqual([personOf(v, 'リゼ').name, personOf(v, 'リゼ').nameFrom], ['Lise', 'game']);
  assert.strictEqual(v.people.filter((p) => ['リゼ', 'Lise'].includes(p.src)).length, 1, 'в списке — один раз');
  // ids — его ключ и прежние ключи склеенных: по ним окно находит «Ваши моменты с ней», записанные до склейки; у несклеенного поля нет
  assert.deepStrictEqual([personOf(v, 'リゼ').ids, personOf(v, 'Sparky').ids, personOf(v, 'Tilly').ids], [[rose.id, spellId('Lise')], [sparky.id, spellId('Sparkey')], undefined]);
});

test('кто есть кто: склейка написаний — остаётся ключ и имя того, у кого правка владельца, хоть другое написание и чаще; правка по ключу склеенного ложится на оставшегося; после новой версии игры ключ и правки те же', async (t) => {
  const ID = 'People_SpellEdit';
  const { people, maps, writeMaps, put, db } = await peopleRig(t, ID);
  maps[1].push(spellEv(30, [spellSay('Kain', 10, 'en', ['Actor1', 4]), spellSay('ケイン', 8, 'ja', ['Actor1', 4])]), spellEv(31, [spellSay('Gerta', 10, 'en', ['Actor1', 5]), spellSay('ゲルタ', 8, 'ja', ['Actor1', 5])]));
  writeMaps();
  // Правки владелец сделал до склейки: у Kain — только у написания, что реже; у Gerta — у обоих (остаётся частое, правка другого видна)
  await db.run("INSERT INTO game_people (game_id, lang, edits) VALUES (?, 'en', ?)", [ID, JSON.stringify({ [spellId('ケイン')]: { role: 'swordsman' }, [spellId('Gerta')]: { role: 'maid' }, [spellId('ゲルタ')]: { name: 'Lise' } })]);
  const rain = (await people.walkOf(ID)).people.find((p) => p.id === spellId('ケイン'));
  assert.deepStrictEqual([rain.src, rain.msgs, rain.was, rain.alts], ['ケイン', 18, [spellId('Kain')], ['Kain']], 'ключ и имя — того, у кого правка');
  const first = await people.view(ID, null, 'en');
  assert.deepStrictEqual([personOf(first, 'ケイン').name, personOf(first, 'ケイン').role], ['Kain', 'swordsman'], 'латиница склеенного — перевод самой игры');
  assert.deepStrictEqual([personOf(first, 'Gerta').id, personOf(first, 'Gerta').name, personOf(first, 'Gerta').role], [spellId('Gerta'), 'Lise', 'maid']);
  // Окно со старым списком правит по ключу склеенного
  await people.edit(ID, 'en', spellId('Kain'), { name: 'Kein' });
  const edits = JSON.parse((await db.get("SELECT edits FROM game_people WHERE game_id = ? AND lang = 'en'", [ID])).edits);
  assert.deepStrictEqual(edits[spellId('ケイン')], { role: 'swordsman', name: 'Kein' }, 'правка — у оставшегося');
  // Новая версия игры: проход заново
  put('System.json', { partyMembers: [1], startMapId: 1, gameTitle: 'v2' });
  const p = personOf(await people.view(ID, null, 'en'), 'ケイン');
  assert.deepStrictEqual([p.id, p.name, p.nameFrom, p.role], [spellId('ケイン'), 'Kein', 'edit', 'swordsman']);
});

test('кто есть кто: долгота каны — другое имя: ネリ и ネリー с разными лицами в одном разговоре, герои отряда オリ и オリー, ユト и ユート без лиц в одних событиях — разные люди; «あけぼの» и «アケボノ» — один всегда; «ロレーナ» и «Lorena» — остаток перевода', async (t) => {
  const ID = 'People_SpellLong';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  put('System.json', { partyMembers: [1, 4, 5], startMapId: 1 });
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 4, name: 'オリ', faceName: 'Actor1', faceIndex: 3, profile: '', nickname: '' }, { id: 5, name: 'オリー', faceName: 'Actor1', faceIndex: 6, profile: '', nickname: '' }]);
  maps[1].push(
    spellEv(30, [spellSay('ネリ', 4, 'a', ['Secret', 0]), spellSay('ネリー', 4, 'b', ['Secret', 1])]),
    ...[31, 32, 33].map((id) => spellPages(id, spellSay('ユト', 3, `y${id}`), spellSay('ユート', 3, `u${id}`))),
    spellEv(34, [spellSay('あけぼの', 4, 'h')]), spellEv(35, [spellSay('アケボノ', 4, 'k')]),
    spellEv(36, [spellSay('ロレーナ', 4, 'j')]), spellEv(37, [spellSay('Lorena', 6, 'e')]),
  );
  writeMaps();
  const w = await people.walkOf(ID);
  const srcs = w.people.map((p) => p.src);
  for (const s of ['オリ', 'オリー', 'ネリ', 'ネリー', 'ユト', 'ユート']) assert.ok(srcs.includes(s), `${s} — свой человек`);
  assert.strictEqual(srcs.filter((s) => ['あけぼの', 'アケボノ'].includes(s)).length, 1, 'хирагана и катакана одного имени — один');
  assert.deepStrictEqual(srcs.filter((s) => ['ロレーナ', 'Lorena'].includes(s)), ['Lorena'], 'кана с долготой и латиница в разных событиях — остаток перевода');
  const v = await people.view(ID, null, 'en');
  assert.deepStrictEqual(['オリ', 'オリー'].map((s) => personOf(v, s)?.party), [true, true], 'оба героя отряда — в списке');
});

test('кто есть кто: склейка по приметам — только по своим: Rin/Lin и Maria/Marie по трём общим событиям — двое; Leona/Reona со спрайтом, что есть и у Gina, — двое; Mai без лица и メイ в одном разговоре — двое; Aine/Ayne со своим спрайтом — один', async (t) => {
  const ID = 'People_SpellSigns';
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  maps[1].push(
    // Одни и те же события, но разные страницы — разговоры не общие
    ...[50, 51, 52].map((id) => spellPages(id, spellSay('Rin', 3, `r${id}`), spellSay('Lin', 3, `l${id}`))),
    ...[53, 54, 55].map((id) => spellPages(id, spellSay('Maria', 3, `a${id}`), spellSay('Marie', 3, `e${id}`))),
    spellEv(56, [spellSay('Leona', 8, 'lo')], 'People5'), spellEv(57, [spellSay('Reona', 8, 're')], 'People5'), spellEv(58, [spellSay('Gina', 8, 'gi')], 'People5'),
    spellEv(59, [spellSay('Mai', 4, 'ma'), spellSay('メイ', 4, 'me', ['Actor1', 5])]),
    spellEv(60, [spellSay('Aine', 8, 'li')], 'People6'), spellEv(61, [spellSay('Ayne', 5, 'ly')], 'People6'),
  );
  writeMaps();
  const w = await people.walkOf(ID);
  const srcs = w.people.map((p) => p.src);
  for (const s of ['Rin', 'Lin', 'Maria', 'Marie', 'Leona', 'Reona', 'Gina', 'Mai', 'メイ', 'Aine']) assert.ok(srcs.includes(s), `${s} — свой человек`);
  assert.deepStrictEqual([srcs.includes('Ayne'), w.people.find((p) => p.src === 'Aine').alts], [false, ['Ayne']], 'Aine/Ayne — один: спрайт только у них');
});

test('кто есть кто: правка склеенного не стирает правки другого написания; «это разные люди» владельца разделяет их (правки каждого — при нём) и переживает новую версию игры; включил снова — опять один', async (t) => {
  const ID = 'People_SpellApart';
  const { people, maps, writeMaps, put, db } = await peopleRig(t, ID);
  maps[1].push(spellEv(31, [spellSay('Gerta', 10, 'en', ['Actor1', 5]), spellSay('ゲルタ', 8, 'ja', ['Actor1', 5])]));
  writeMaps();
  const [gerta, ja] = [spellId('Gerta'), spellId('ゲルタ')];
  await db.run("INSERT INTO game_people (game_id, lang, edits) VALUES (?, 'en', ?)", [ID, JSON.stringify({ [gerta]: { role: 'maid' }, [ja]: { name: 'Lise' } })]);
  const saved = async () => JSON.parse((await db.get("SELECT edits FROM game_people WHERE game_id = ? AND lang = 'en'", [ID])).edits);
  let v = await people.view(ID, null, 'en', { owner: true });
  assert.deepStrictEqual([personOf(v, 'Gerta').name, personOf(v, 'Gerta').also], ['Lise', [{ id: ja, src: 'ゲルタ' }]]);
  assert.strictEqual((await people.view(ID, null, 'en')).people.find((p) => p.also), undefined, 'переключатели — только владельцу');
  // Правка оставшегося — только его поля; правка склеенного на месте
  await people.edit(ID, 'en', gerta, { role: 'cook' });
  assert.deepStrictEqual(await saved(), { [gerta]: { role: 'cook' }, [ja]: { name: 'Lise' } });
  // Имя владельца — за обоими написаниями (сцены зовут то так, то так); к сделанному — имя склеенного закрыто пустой строкой у
  // оставшегося, а не стёрто
  const titles = require('../src/services/sceneTitles.js');
  await people.edit(ID, 'en', gerta, { name: 'Lisa' });
  assert.deepStrictEqual(await titles.knownNames(ID, 'en'), { Gerta: 'Lisa', ゲルタ: 'Lisa' });
  await people.edit(ID, 'en', gerta, { name: null });
  assert.deepStrictEqual([await saved(), await titles.knownNames(ID, 'en')], [{ [gerta]: { role: 'cook', name: '' }, [ja]: { name: 'Lise' } }, {}]);
  v = await people.view(ID, null, 'en');
  assert.deepStrictEqual([personOf(v, 'Gerta').name, personOf(v, 'Gerta').edited], ['Gerta', ['role']]);
  // «Это разные люди»: проход заново, правки каждого — при нём
  await people.edit(ID, 'en', gerta, { apart: { [ja]: true } });
  assert.deepStrictEqual(JSON.parse((await db.get('SELECT apart FROM game_people WHERE game_id = ?', [ID])).apart), [[gerta, ja].sort().join('|')]);
  v = await people.view(ID, null, 'en', { owner: true });
  assert.deepStrictEqual([personOf(v, 'Gerta').role, personOf(v, 'ゲルタ')?.name, personOf(v, 'Gerta').also], ['cook', 'Lise', [{ id: ja, src: 'ゲルタ', apart: 1 }]]);
  put('System.json', { partyMembers: [1], startMapId: 1, gameTitle: 'v2' });
  assert.ok(personOf(await people.view(ID, null, 'en'), 'ゲルタ'), 'после новой версии игры — по-прежнему двое');
  // Снова «тот же человек» — с другого конца
  await people.edit(ID, 'en', ja, { apart: { [gerta]: false } });
  v = await people.view(ID, null, 'en');
  assert.deepStrictEqual([personOf(v, 'Gerta')?.name, personOf(v, 'ゲルタ')], ['Gerta', undefined], 'снова один; имя, что владелец вернул к сделанному, — сделанное');
});

test('кто есть кто: склеенный — имя и пол из «Слов игры» по любому его написанию (закрепление «Lise» главнее словаря у «リゼ»), враг по другому написанию; «Перевести имена» не спрашивает того, у кого имя есть у другого написания', async (t) => {
  const ID = 'People_SpellWords';
  const { people, maps, writeMaps, put, tl } = await peopleRig(t, ID);
  maps[1].push(...[30, 31, 32].map((id) => spellEv(id, [spellSay('リゼ', 4, `ja${id}`), spellSay('Lise', 2, `en${id}`)])));
  writeMaps();
  put('Enemies.json', [null, { id: 1, name: 'Lise', battlerName: 'LiseB' }]);
  const pin = [{ game: 1, src: 'Lise', text: 'Лиза', kind: 'name', gender: 'f' }];
  Object.assign(tl, { langOf: async () => 'ru', lookup: async (id, srcs) => new Map(srcs.filter((s) => s === 'リゼ').map((s) => [s, 'Лизе'])) });
  tl.words.rowsOf = async (id, lang) => (lang === 'ru' ? pin : []);
  const w = await people.walkOf(ID);
  assert.deepStrictEqual(['src', 'alts', 'enemy'].map((k) => w.people.find((p) => p.src === 'リゼ')?.[k]), ['リゼ', ['Lise'], 'LiseB']);
  const p = personOf(await people.view(ID, null, 'ru'), 'リゼ');
  assert.deepStrictEqual([p.name, p.nameFrom, p.gender], ['Лиза', 'words', 'f']);
  const plan = await people.planOf(ID, 'ru');
  assert.strictEqual(plan.people.find((x) => x.user.name === 'リゼ')?.user.known_names?.['リゼ'], 'Лиза', 'нейросети — то же имя');
  tl.lookup = async () => new Map();
  const named = (await people.namesEstimate(ID, 'ru')).left;
  pin.length = 0;
  assert.strictEqual((await people.namesEstimate(ID, 'ru')).left, named + 1, 'без закрепления «Lise» — «リゼ» ждёт имени');
});

test('кто есть кто: в платный запрос описаний идут те же имена, что на карточке, — из данных самой игры, а после правки имени владельцем — его имя', async (t) => {
  const ID = 'People_PlanNames';
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  maps[1].push(...[30, 31, 32].map((id) => spellEv(id, [spellSay('リゼ', 4, `ja${id}`), spellSay('Lise', 2, `en${id}`)])));
  writeMaps();
  const w = await people.walkOf(ID);
  assert.strictEqual(w.own.en['リゼ'], 'Lise');
  const known = async () => (await people.planOf(ID, 'en')).people.find((x) => x.user.name === 'リゼ')?.user.known_names?.['リゼ'];
  assert.strictEqual(await known(), 'Lise', 'имя из игры — и нейросети');
  const pid = w.people.find((p) => p.src === 'リゼ').id;
  await people.edit(ID, 'en', pid, { name: 'Rosa' });
  assert.strictEqual(await known(), 'Rosa', 'план после правки — заново, имя владельца главнее');
  await people.edit(ID, 'en', pid, { name: null });
  assert.strictEqual(await known(), 'Lise');
});

test('кто есть кто: общее событие с сотнями тысяч показов картинок не роняет проход (crimson_lighthousejaeger: вкладка была пустой)', () => {
  const peoplePics = require('../src/services/peoplePics.js');
  const big = Array.from({ length: 200000 }, (_, i) => ({ code: 231, parameters: [1, `p${i % 3}`, 0, 0, 0, 0, 100, 100] }));
  const fx = peoplePics.ceEffects([{ id: 1, list: [{ code: 117, parameters: [2] }] }, { id: 2, list: big }]);
  assert.strictEqual(fx(1).length, 200000);
});

test('кто есть кто: показы общего события одним итогом — то же, что поштучно: порядок слотов, снятые и показанные заново, неизвестные, свежие, положение', () => {
  const peoplePics = require('../src/services/peoplePics.js');
  const show = (id, name, x = 0) => ({ code: 231, indent: 0, parameters: [id, name, 0, 0, x, 0, 100, 100, 255, 0] });
  const erase = (id) => ({ code: 235, indent: 0, parameters: [id] });
  const say = () => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'Kai'] }, { code: 401, indent: 0, parameters: ['…'] }];
  const call = { code: 117, indent: 0, parameters: [9] };
  // Слот 1 снят и показан снова (встаёт в конец), 2 — показан поверх (место то же), 4 — картинки нет (снят), 5 — показан и снят
  const ce = [show(3, 'C'), show(1, 'A', 10), show(2, 'B'), erase(1), show(4, 'Unknown'), show(1, 'A2', 20), show(2, 'B', 30), show(5, 'D'), erase(5), show(3, 'C')];
  const before = [show(2, 'X'), show(5, 'E'), show(6, 'F')];
  const viaCe = [...before, ...say(), call, ...say(), show(7, 'G'), erase(6), call, ...say()];
  const inline = [...before, ...say(), ...ce, ...say(), show(7, 'G'), erase(6), ...ce, ...say()];
  const known = (n) => (n === 'Unknown' ? '' : n.toLowerCase());
  const msgs = (list) => list.map((c, i) => (c.code === 101 ? { i } : null)).filter(Boolean);
  const a = peoplePics.snapsOf(viaCe, msgs(viaCe), peoplePics.ceEffects([{ id: 9, list: ce }]), known, null);
  const b = peoplePics.snapsOf(inline, msgs(inline), () => [], known, null);
  assert.deepStrictEqual([...a.values()], [...b.values()]);
  assert.deepStrictEqual([...a.values()][1].on, ['b', 'f', 'c', 'a2'], 'порядок — как у поштучного показа');
  assert.ok([...a.values()][1].stack.includes('[1,"a2",[0,20,0,100,100]]'), 'положение — последнего показа');
});

test('кто есть кто: картинки людей ещё собираются — ответ говорит picsPending (окно спросит снова), собрались — картинки в ответе без нового открытия, флага нет', async (t) => {
  const ID = 'People_Pending';
  const { people, game, maps, writeMaps } = await peopleRig(t, ID);
  // Стражник стоит на странице события с листом персонажей: его картинка — спрайт, решение о ней — фоном
  fs.mkdirSync(path.join(game, 'img', 'characters'), { recursive: true });
  fs.writeFileSync(path.join(game, 'img', 'characters', 'People1.png'), rectsPng(576, 384, [[490, 8, 518, 44, [230, 200, 120, 255]]]));
  const lines = Array.from({ length: 8 }, (_, k) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'Guard'] }, { code: 401, indent: 0, parameters: [`Gate ${k}`] }]).flat();
  maps[1].push({ id: 4, name: 'Gate', pages: [{ image: { characterName: 'People1', characterIndex: 3 }, list: [...lines, { code: 0, indent: 0, parameters: [] }] }] });
  writeMaps();
  people.deps.portraits = true;
  const first = await people.view(ID, null, 'ru');
  assert.deepStrictEqual([first.picsPending, personOf(first, 'Guard').pic], [true, undefined], 'решения нет — сборка пошла фоном, окно спросит снова');
  await people.portraitsOf(ID);
  const next = await people.view(ID, null, 'ru');
  assert.deepStrictEqual([next.picsPending, !!personOf(next, 'Guard').pic?.u], [undefined, true], 'собралось — картинка в ответе, флага нет');
  // Сборка не вышла (решение не записалось) — флага нет: окно не ждёт впустую, следующая попытка — через RETRY_MS
  people.forget(ID);
  const saved = path.join(require('../src/services/gallery.js').mediaDir, ID, 'people-pics.json');
  fs.rmSync(saved);
  fs.mkdirSync(saved);
  t.mock.method(console, 'warn', () => {});
  assert.strictEqual((await people.view(ID, null, 'ru')).picsPending, true);
  assert.strictEqual(await people.portraitsOf(ID), null);
  assert.strictEqual((await people.view(ID, null, 'ru')).picsPending, undefined, 'сборка не вышла — ждать нечего');
});

test('кто есть кто: лента сцен человека — по порядку галереи, не больше 8, обложка как у плитки, найдена ли — по своему «Пути»; склеенный — сцены обоих написаний, подписи в ряду «Кто в сцене» — обе, первой та, где сцен больше; у игры без событий сцен найдено не узнать', async (t) => {
  const ID = 'People_Strip';
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  // Kain и ケイン — одно лицо в одном разговоре: один человек, остаётся Kain (говорит больше)
  maps[1].push(spellEv(30, [spellSay('Kain', 10, 'en', ['Actor1', 4]), spellSay('ケイン', 8, 'ja', ['Actor1', 4])]));
  writeMaps();
  // Оглавление: десять сцен (s0…s9; у s3 своя обложка, s4 — набор Spine, в ключе s1 — перевод строки, как у альбомов событий с репликой
  // в имени), после s1 — альбом с двумя сценами-гостями: у второй своего события нет, кадр — свой
  const key = (i) => (i === 1 ? 'events/s1\nsecond line' : `events/s${i}`);
  const albums = Array.from({ length: 10 }, (_, i) => ({ key: key(i), kind: 'cg', script: true, ev: `m1e${40 + i}p0`, files: [`s${i}a.png`, `s${i}b.png`],
    ...(i === 3 ? { cover: 's3b.png' } : {}), ...(i === 4 ? { spine: { skel: 'a.skel' } } : {}) }));
  albums.splice(2, 0, { key: 'events/guest', kind: 'cg', script: true, ev: 'm1e60', files: ['g0.png', 'g1.png'], scenes: [{ t: 'one', f: [0] }, { t: 'two', f: [1] }] });
  t.mock.method(gallery, 'cached', async () => ({ scripts: 'scripts-1', albums }));
  // Ряд «Кто в сцене»: написания порознь (ケイン — шесть сцен, Kain — пять); строки таблицы — не по порядку галереи
  const rows = { 'events/s9\n0': [0], 'events/s0\n0': [1], 'events/s1\nsecond line\n0': [0, 1], 'events/guest\n1': [1], 'events/s2\n0': [0], 'events/s3\n0': [0],
    'events/s4\n0': [0], 'events/s5\n0': [1, 2], 'events/s6\n0': [0], 'events/s7\n0': [1], 'events/s8\n0': [2] };
  t.mock.method(gallery, 'cast', async () => ({ scenes: { names: [['ケイン', 6], ['Kain', 5], ['リラ', 2]], rows } }));
  // Ира нашла s0, s1, s3 и первую сцену альбома с гостями
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'people-strip-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ira = createJournal(dir);
  for (const k of ['1:40:3', '1:41:4', '1:43:5', '1:60:2']) await ira.add(ID, { kind: 'scene', label: k, key: k });
  t.mock.method(personStores, 'storesFor', () => ({ journal: ira }));
  const v = await people.view(ID, { id: 'u0123456789abcdef' }, 'ru');
  const rain = personOf(v, 'Kain');
  assert.ok(rain && !personOf(v, 'ケイン'), 'склеены');
  assert.deepStrictEqual([rain.scenes, rain.found, rain.cast], [10, 3, ['ケイン', 'Kain']], 'сцены обоих написаний; в ряду галереи первой — ケイン');
  assert.deepStrictEqual(rain.strip, [
    { k: 'events/s0\n0', c: 's0a.png', f: true }, { k: 'events/s1\nsecond line\n0', c: 's1a.png', f: true }, { k: 'events/guest\n1', c: 'g1.png', f: false },
    { k: 'events/s2\n0', c: 's2a.png', f: false }, { k: 'events/s3\n0', c: 's3b.png', f: true }, { k: 'events/s4\n0', c: '', f: false },
    { k: 'events/s5\n0', c: 's5a.png', f: false }, { k: 'events/s6\n0', c: 's6a.png', f: false },
  ], 'первые восемь по галерее; гость — со своим кадром и без своего события (не найдена, хоть альбом и нашли); у набора Spine файла-обложки нет');
  // Браузер снял кадр набора — у плитки обложка с сервера
  fs.mkdirSync(path.join(gallery.mediaDir, ID, 'rig-covers'), { recursive: true });
  fs.writeFileSync(gallery.rigCoverFile(ID, 'events/s4'), 'jpeg');
  assert.deepStrictEqual(personOf(await people.view(ID, { id: 'u0123456789abcdef' }, 'ru'), 'Kain').strip[5], { k: 'events/s4\n0', c: '', f: false, rig: 1 });
  assert.deepStrictEqual([personOf(v, 'リラ').strip.map((x) => x.k), personOf(v, 'リラ').cast], [['events/s5\n0', 'events/s8\n0'], ['リラ']]);
  assert.ok(!('strip' in personOf(v, 'Hero')) && !('cast' in personOf(v, 'Hero')), 'без сцен — без ленты');
  // Событий у сцен нет: галерея не закрывает ни одной — и лента тоже
  for (const a of albums) delete a.ev;
  assert.deepStrictEqual(personOf(await people.view(ID, { id: 'u0123456789abcdef' }, 'ru'), 'Kain').strip.map((x) => x.f), Array(8).fill(null));
});

test('кто есть кто: picsPending — только если кому-то из показанных нужна картинка (нет листа лиц): у всех лица — окно не спрашивает снова, хоть сборка и идёт', async (t) => {
  const ID = 'People_AllFaces';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  // Все, кто говорит, — с лицом из листа
  const idx = { 'Man A': 5, 'Man B': 5, 'ゴブリン': 6, 'バーテン': 7 };
  for (const evs of Object.values(maps)) for (const e of evs) for (const pg of e.pages) for (const c of pg.list) if (c.code === 101 && idx[c.parameters[4]] !== undefined) c.parameters.splice(0, 2, 'Actor1', idx[c.parameters[4]]);
  writeMaps();
  const line = (who, i, text) => [{ code: 101, indent: 0, parameters: ['Actor1', i, 0, 2, who] }, { code: 401, indent: 0, parameters: [text] }];
  put('CommonEvents.json', [null, { id: 1, name: 'リラの夜', list: [...line('リラ', 1, 'ZQX LATER LINE 夜だね'), ...line('ゴブリン', 6, 'ギー'), { code: 0, indent: 0, parameters: [] }] }]);
  people.deps.portraits = true;
  const v = await people.view(ID, null, 'ru');
  assert.ok(v.people.length >= 3 && v.people.every((p) => p.face), JSON.stringify(v.people.map((p) => [p.src, !!p.face])));
  assert.deepStrictEqual([v.picsPending, require('../src/services/peoplePics.js').busy(ID)], [undefined, true], 'сборка идёт, но ждать окну нечего');
  await people.portraitsOf(ID);
});

test('кто есть кто: прогрев после запуска — проход и картинки людей заранее, по игре за раз, одной строкой в журнал; свежее не пересчитывает; остановка — следующую игру не берёт; нейросеть не зовёт', async (t) => {
  const ID = 'People_Warm';
  const { people, put, tl } = await peopleRig(t, ID);
  const gallery = require('../src/services/gallery.js');
  const { base, seen } = await fakeLLM(t, () => ({ content: {} }));
  b2Key(t, 'sk-test0123456789abcdef');
  people.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  people.deps.portraits = true;
  const logs = [];
  t.mock.method(console, 'log', (...a) => { logs.push(a.join(' ')); });
  const file = (name) => path.join(gallery.mediaDir, ID, name);
  // Игры без папки (на полке, в корзине) пропускаем
  assert.deepStrictEqual(await people.warmUp(['People_Gone', ID], { pauseMs: 0 }), { games: 1, walked: 1, pics: 1 });
  assert.deepStrictEqual([fs.existsSync(file('people.json')), fs.existsSync(file('people-pics.json'))], [true, true]);
  assert.strictEqual(logs.filter((l) => l.includes('прогрев')).length, 1, 'одна строка, когда закончил');
  // Новый запуск сервера: всё свежее — с диска, заново ничего
  people.forget(ID);
  assert.deepStrictEqual(await people.warmUp([ID], { pauseMs: 0 }), { games: 1, walked: 0, pics: 0 });
  // Закрытие сервера посреди паузы после игры: следующую не берёт и строки «закончил» не пишет
  put('System.json', { partyMembers: [1], startMapId: 1, mark: 'v2' });
  logs.length = 0;
  const run = people.warmUp([ID, ID], { pauseMs: 60000 });
  for (let i = 0; i < 500 && !logs.some((l) => l.includes('картинки людей')); i++) await new Promise((r) => setTimeout(r, 20));
  people.stopWarm();
  assert.deepStrictEqual(await run, { games: 1, walked: 1, pics: 1 });
  assert.strictEqual(logs.filter((l) => l.includes('прогрев')).length, 0);
  assert.deepStrictEqual([seen.length, tl.spent.length], [0, 0], 'только бесплатная часть');
});

test('кто есть кто: все картинки человека бывают и в сценах — при «Без спойлеров» буква (spoil), а не частый вид; есть картинка не из сцен — она и показывается', async (t) => {
  const peoplePics = require('../src/services/peoplePics.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'people-spoil-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'img', 'pictures');
  fs.mkdirSync(dir, { recursive: true });
  const figure = (c) => rectsPng(200, 400, [[50, 40, 150, 400, c]]);
  fs.writeFileSync(path.join(dir, 'Woman_a.png'), figure([200, 180, 160, 255]));
  fs.writeFileSync(path.join(dir, 'Kai_b.png'), figure([90, 120, 200, 255]));
  // Лист 12×8 клеток 48×48: у первого персонажа — светлая фигура (спрайт карты Woman)
  fs.mkdirSync(path.join(root, 'img', 'characters'), { recursive: true });
  fs.writeFileSync(path.join(root, 'img', 'characters', 'People1.png'), rectsPng(576, 384, [[56, 8, 88, 44, [230, 200, 120, 255]]]));
  // Картинка Woman — в трёх событиях, одно из них — сцена галереи; у Kai — только вне сцен
  const pic = (n, ev) => ({ n, f: 6, o: 6, s: 6, sh: 1, t: ev.length, ev: ev.map((pl, i) => [pl, i + 1]) });
  const shown = [
    { id: 'w', src: 'Woman', pics: [pic('woman_a', ['m1e1', 'm2e1', 'm3e1'])], stacks: [], sprite: { f: 'People1', i: 0 } },
    { id: 'k', src: 'Kai', pics: [pic('kai_b', ['m1e2', 'm2e2'])], stacks: [] },
  ];
  const { people } = await peoplePics.decide({ w: {}, shown, index: { builtAt: 1 }, root, screen: { w: 816, h: 624 }, sceneEvs: new Set(['m3e1']) });
  assert.deepStrictEqual([people.w.k, people.w.spoil, 'u0' in people.w], ['stand', 1, false], 'раннего вида нет — и частый не подставляем');
  // Её спрайт карты — в sp: при «Без спойлеров» он, крупными пикселями (people.js, u0Of), а не буква
  assert.match(String(people.w.sp || ''), /^[0-9a-f]{20}$/, JSON.stringify(people.w));
  assert.strictEqual('sp' in people.k, false, 'безопасный вид есть — спрайт не нужен');
  assert.deepStrictEqual([people.k.k, 'spoil' in people.k, 'u0' in people.k], ['stand', false, false], 'частый вид и есть ранний');
});

test('кто есть кто: вырезки режутся по очереди — на сорок запросов разом не больше двух ffmpeg сразу и с низким приоритетом; сбой одной очередь не держит', async (t) => {
  const peoplePics = require('../src/services/peoplePics.js');
  const gallery = require('../src/services/gallery.js');
  const cp = require('child_process');
  const ID = 'People_Queue';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'people-queue-'));
  const prev = { media: gallery.mediaDir, spawn: cp.spawn, prio: os.setPriority };
  gallery.mediaDir = path.join(root, 'media');
  t.after(() => { cp.spawn = prev.spawn; os.setPriority = prev.prio; gallery.mediaDir = prev.media; peoplePics.forget(ID); fs.rmSync(root, { recursive: true, force: true }); });
  const game = path.join(root, 'game');
  fs.mkdirSync(path.join(game, 'img', 'pictures'), { recursive: true });
  fs.writeFileSync(path.join(game, 'img', 'pictures', 'Man.png'), rectsPng(64, 64, [[8, 8, 56, 56, [200, 180, 160, 255]]]));
  // Сорок вырезок в решении; у шестой исходника нет
  const crops = {};
  for (let i = 0; i < 40; i++) crops[(i + 1).toString(16).padStart(20, '0')] = { rel: i === 5 ? 'img/pictures/Gone.png' : 'img/pictures/Man.png', layers: [], crop: [i % 8, 0, 32, 32], out: 0 };
  fs.mkdirSync(path.join(gallery.mediaDir, ID), { recursive: true });
  fs.writeFileSync(path.join(gallery.mediaDir, ID, 'people-pics.json'), JSON.stringify({ v: peoplePics.PICS_VERSION, key: 'k', people: {}, crops, m: {} }));
  let live = 0, most = 0, runs = 0;
  const prios = [];
  cp.spawn = function (cmd, ...rest) {
    const proc = prev.spawn.call(this, cmd, ...rest);
    if (cmd === 'ffmpeg') { runs++; most = Math.max(most, ++live); proc.on('close', () => { live--; }); }
    return proc;
  };
  os.setPriority = (pid, p) => { prios.push(p); return prev.prio(pid, p); };
  const got = await Promise.allSettled(Object.keys(crops).map((h) => peoplePics.file(ID, h, game)));
  const pngs = got.filter((r) => r.status === 'fulfilled' && r.value && r.value.subarray(1, 4).toString('latin1') === 'PNG');
  assert.deepStrictEqual([pngs.length, got[5].status === 'rejected' || !got[5].value], [39, true], 'без исходника — сбой одной, остальные готовы');
  assert.ok(most >= 1 && most <= peoplePics.RENDERS, `ffmpeg сразу: ${most}`);
  assert.deepStrictEqual([runs, prios.length >= runs, prios.every((p) => p === 10)], [39, true, true]);
});

test('кто есть кто: ключ не приняли или деньги кончились — стоп и строка почему; ответы без ссылок — без текста, служба так не умеет', async (t) => {
  const ID = 'People_Stop';
  const { people, tl } = await peopleRig(t, ID);
  let status = 402;
  const KEY = 'sk-test0123456789abcdef';
  const { base, seen } = await fakeLLM(t, () => (status === 200 ? { content: { start: [{ t: 'Без номеров строк.' }] } }
    : { status, text: status === 401 ? JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }) : '{"error":{"message":"Insufficient Balance"}}' }));
  b2Key(t, KEY);
  people.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  await people.start(ID, 'ru');
  await people.running(ID);
  const v = await people.view(ID, null, 'ru');
  assert.deepStrictEqual([v.error, tl.marked], ['quota', ['llm']]);
  assert.ok(seen.length <= 2, `после отказа новых запросов нет: ${seen.length}`);
  status = 200;
  await people.start(ID, 'ru');
  await people.running(ID);
  const after = await people.view(ID, null, 'ru');
  assert.deepStrictEqual([after.error, after.people.every((p) => !p.start.length && !p.full.length)], ['busy', true]);
  // Ключ не приняли (401), и служба повторила его в ответе: ключа нет ни в окне, ни в журнале сервера
  status = 401;
  const logged = [];
  for (const m of ['error', 'warn', 'log']) t.mock.method(console, m, (...a) => { logged.push(a.map(String).join(' ')); });
  await people.start(ID, 'ru');
  await people.running(ID);
  const denied = await people.view(ID, null, 'ru');
  assert.strictEqual(denied.error, 'key');
  assert.ok(logged.length && !logged.join('\n').includes(KEY) && !JSON.stringify(denied).includes(KEY), `ключ не выводится: ${logged.join(' | ')}`);
});

// Игра для проверок имён: к «Кто есть кто» добавляем каналового ナナ (катакана, восемь реплик) и アルベルト с ロザリー (подписи первой строкой)
function peopleNamesGame(maps, writeMaps) {
  const say = (name, line) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, name] }, { code: 401, indent: 0, parameters: [line] }];
  const label = (lab, line) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] }, { code: 401, indent: 0, parameters: [lab] }, { code: 401, indent: 0, parameters: [line] }];
  const ev = (id, name, list) => ({ id, name, pages: [{ list: [...list.flat(), { code: 0, indent: 0, parameters: [] }] }] });
  maps[1].push(ev(4, 'Nana', Array.from({ length: 8 }, (_, n) => say('ナナ', `Nana line ${n}`))));
  maps[1].push(ev(5, 'Albert', Array.from({ length: 8 }, (_, n) => label('\\C[9]アルベルト\\C[0]:', `こんにちは ${n}`))));
  maps[1].push(ev(6, 'Rosalie', Array.from({ length: 8 }, (_, n) => label('\\C[9]ロザリー\\C[0]:', `やあ ${n}`))));
  writeMaps();
}

test('кто есть кто: имя на языке человека — данные самой игры, потом набор слов; для ru английское — запас; транслитерация каны помечена и нигде не хранится; правка владельца первая и пишется в имена сцен', async (t) => {
  const ID = 'People_Names';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  peopleNamesGame(maps, writeMaps);
  // Игра везёт английские имена героев (data/Actors_en.json): у Лиры (герой 2) есть, у остальных нет
  put('Actors_en.json', [null, { id: 1, name: 'Hero' }, { id: 2, name: 'Lira' }]);
  const names = async (lang) => Object.fromEntries((await people.view(ID, null, lang)).people.map((p) => [p.src, [p.name, p.nameFrom]]));
  const en = await names('en');
  assert.deepStrictEqual(en['リラ'], ['Lira', 'game'], 'собственные данные игры — раньше оригинала');
  assert.deepStrictEqual(en['ゴブリン'], ['Goblin', 'pack'], 'слово из набора');
  assert.deepStrictEqual(en['ナナ'], ['Nana', 'translit'], 'катакана без источника — Хепберн, с пометкой');
  assert.deepStrictEqual(en['Hero'], ['Hero', ''], 'латиница остаётся как есть');
  const ru = await names('ru');
  assert.deepStrictEqual(ru['ゴブリン'], ['Гоблин', 'pack'], 'для ru — кириллица из набора');
  assert.deepStrictEqual(ru['リラ'], ['Lira', 'game'], 'кириллического нет — английское лучше неверного');
  assert.deepStrictEqual(ru['ナナ'], ['Нана', 'translit'], 'Поливанов');
  assert.deepStrictEqual((await names('de'))['ゴブリン'], ['Goblin', 'pack']);
  const titles = require('../src/services/sceneTitles.js');
  for (const lang of ['en', 'ru', 'de']) assert.deepStrictEqual(await titles.knownNames(ID, lang), {}, `транслитерация и чужие данные игры не пишутся: ${lang}`);
  // Правка владельца — первая, и она же — написание имени для названий сцен; новая правка заменяет прежнюю
  await people.edit(ID, 'ru', 'a2', { name: 'Лайра' });
  const edited = personOf(await people.view(ID, null, 'ru'), 'リラ');
  assert.deepStrictEqual([edited.name, edited.nameFrom], ['Лайра', 'edit']);
  assert.deepStrictEqual(await titles.knownNames(ID, 'ru'), { リラ: 'Лайра' });
  await people.edit(ID, 'ru', 'a2', { name: 'Лира' });
  assert.deepStrictEqual(await titles.knownNames(ID, 'ru'), { リラ: 'Лира' }, 'правка заменяет, а не «первое остаётся»');
  // Те же имена — другим окнам (подписи читов, «Что делать дальше», подпись сейва): правка, набор, транслитерация — как в окне
  const shown = await people.shownNames(ID, 'ru');
  assert.deepStrictEqual([shown.get('リラ'), shown.get('ゴブリン'), shown.get('ナナ')], ['Лира', 'Гоблин', 'Нана']);
  assert.strictEqual((await people.shownNames(ID, 'ru', { cached: true })).get('リラ'), 'Лира', 'проход уже есть — и без ожидания');
  assert.strictEqual((await people.shownNames('No_Such_Game', 'ru', { cached: true })).size, 0, 'прохода нет — пусто, игру не разбираем');
});

test('кто есть кто: подпись окна имени — наш перевод строки берём, а потерявший имя («\\C[9]\\C[0]:») не берём и не показываем', async (t) => {
  const ID = 'People_Labels';
  const { people, maps, writeMaps, tl } = await peopleRig(t, ID);
  peopleNamesGame(maps, writeMaps);
  tl.langOf = async () => 'en';
  const table = new Map([['\\C[9]アルベルト\\C[0]:', '\\C[9]Albert\\C[0]:'], ['\\C[9]ロザリー\\C[0]:', '\\C[9]\\C[0]:']]);
  tl.lookup = async (id, strs) => new Map(strs.filter((s) => table.has(s)).map((s) => [s, table.get(s)]));
  const v = await people.view(ID, null, 'en');
  const by = (src) => personOf(v, src);
  assert.deepStrictEqual([by('アルベルト')?.name, by('アルベルト')?.nameFrom], ['Albert', 'tr']);
  assert.deepStrictEqual([by('ロザリー')?.name, by('ロザリー')?.nameFrom], ['Rozari', 'translit'], 'пустое имя из сломанного перевода не используем');
});

test('кто есть кто: «Перевести имена» — только те, кого не назвали игра, словарь и набор; цена до запроса, расход в месячный счёт, плохие ответы не берём, повторно спрашиваем только об оставшихся', async (t) => {
  const ID = 'People_NamesLLM';
  const { people, maps, writeMaps, tl } = await peopleRig(t, ID);
  peopleNamesGame(maps, writeMaps);
  await assert.rejects(people.namesStart(ID, 'ru'), (e) => e.status === 409 && e.reason === 'no-engine');
  const { base, seen } = await fakeLLM(t, (body, user) => ({ content: { names: user.names.map((x) => ({ id: x.id, name: x.name === 'リラ' ? 'Лира' : x.name === 'ナナ' ? 'ナナ' : 'Альберт' })) } }));
  b2Key(t, 'sk-test0123456789abcdef');
  people.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const est = await people.namesEstimate(ID, 'ru');
  assert.ok(est.left === 4 && est.usd[0] > 0 && est.usd[1] >= est.usd[0] && est.usd[1] < 0.01, JSON.stringify(est));
  assert.strictEqual((await people.planOf(ID, 'ru')).known['リラ'], undefined);
  const r = await people.namesStart(ID, 'ru');
  assert.strictEqual((await people.planOf(ID, 'ru')).known['リラ'], 'Лира', 'запросы описаний — уже с новыми именами, а не с планом до них');
  assert.strictEqual(seen.length, 1, 'одна пачка');
  assert.ok(/names/.test(seen[0].body.messages[0].content) && !JSON.stringify(seen[0].user).includes('Гоблин'));
  assert.deepStrictEqual(seen[0].user.names.map((x) => x.name).sort(), ['アルベルト', 'ロザリー', 'ナナ', 'リラ'].sort(), 'ゴブリン — из набора, в запрос не идёт');
  assert.deepStrictEqual([r.named, r.left], [3, 1], 'ナナ ответили иероглифами — не берём');
  assert.ok(tl.spent.length === 1 && tl.spent[0][0] === 'llm');
  const v = await people.view(ID, null, 'ru');
  assert.deepStrictEqual([personOf(v, 'リラ').name, personOf(v, 'リラ').nameFrom], ['Лира', 'llm']);
  assert.strictEqual(personOf(v, 'ナナ').nameFrom, 'translit', 'ответ с иероглифами не принят — остаётся транслитерация');
  assert.deepStrictEqual(await require('../src/services/sceneTitles.js').knownNames(ID, 'ru'), { リラ: 'Лира', アルベルト: 'Альберт', ロザリー: 'Альберт' });
  const again = await people.namesStart(ID, 'ru');
  assert.deepStrictEqual([again.named, again.left, seen.length, seen[1].user.names.length], [0, 1, 2, 1], 'остался только ナナ: спросили ещё раз о нём одном');
});

test('кто есть кто: «Перевести имена» — деньги кончились на второй пачке: имена первой сохранены, расход учтён; своё имя стёрли — его написание убрано', async (t) => {
  const ID = 'People_NamesPart';
  const { people, maps, writeMaps, tl } = await peopleRig(t, ID);
  const sceneTitles = require('../src/services/sceneTitles.js');
  peopleNamesGame(maps, writeMaps);
  const { base, seen } = await fakeLLM(t, (body, user, n) => (n === 1 ? { content: { names: user.names.map((x) => ({ id: x.id, name: x.name === 'リラ' ? 'Лира' : 'Альберт' })) } } : { status: 402, text: '{"error":{"message":"Insufficient Balance"}}' }));
  b2Key(t, 'sk-test0123456789abcdef');
  people.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  people.deps.namesBatch = 2;
  t.after(() => { people.deps.namesBatch = 0; });
  await assert.rejects(people.namesStart(ID, 'ru'), (e) => e.reason === 'quota');
  assert.strictEqual(seen.length, 2);
  const first = seen[0].user.names.map((x) => x.name);
  assert.deepStrictEqual(Object.keys(await sceneTitles.knownNames(ID, 'ru')).sort(), first.sort(), 'оплаченная первая пачка не пропала');
  assert.ok(tl.spent.length >= 1 && tl.spent.every(([e]) => e === 'llm'));

  const pid = personOf(await people.view(ID, null, 'ru'), first[0]).id;
  await people.edit(ID, 'ru', pid, { name: 'Розали' });
  assert.strictEqual((await sceneTitles.knownNames(ID, 'ru'))[first[0]], 'Розали');
  await people.edit(ID, 'ru', pid, { name: '' });
  assert.ok(!(first[0] in await sceneTitles.knownNames(ID, 'ru')), 'стёртое имя владельца больше не называет человека');
});

test('кто есть кто: имя из таблиц ROC — файл только из languages/ самой игры; «../» в languages.list не читается', async (t) => {
  const sceneLangs = require('../src/services/sceneLangs.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'roc-names-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data'));
  fs.mkdirSync(path.join(root, 'languages'));
  fs.writeFileSync(path.join(root, 'outside.json'), JSON.stringify({ actors: [{ id: 1, name: 'Outside' }] }));
  fs.writeFileSync(path.join(root, 'languages', 'english.json'), JSON.stringify({ actors: [{ id: 1, name: 'Lira' }] }));
  fs.writeFileSync(path.join(root, 'languages', 'languages.list'), JSON.stringify([{ name: 'English', filename: '../outside.json' }, { name: 'English', filename: 'english.json' }]));
  const out = await sceneLangs.namesOf(root, async () => new Set(), [], [{ src: 'リラ', actor: 1 }]);
  assert.strictEqual(out.en['リラ'], 'Lira');
});

test('кто есть кто: «встречен» — как у «Спросить игру»: кто говорит только в ненайденной сцене на увиденной карте, тот ещё не встречен', async (t) => {
  const ID = 'People_Cave';
  const { people } = await peopleRig(t, ID);
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'people-ira-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Ира была в таверне и в пещере, но сцен не находила: ゴブリン говорит только в сцене пещеры и в ночной сцене
  const ira = createJournal(dir);
  await ira.add(ID, { kind: 'map', label: 'Tavern', mapId: 2 });
  await ira.add(ID, { kind: 'map', label: 'Cave', mapId: 4 });
  t.mock.method(personStores, 'storesFor', () => ({ journal: ira }));
  const v = await people.view(ID, { id: 'u0123456789abcdef' }, 'ru');
  assert.deepStrictEqual([personOf(v, 'ゴブリン').met, personOf(v, 'リラ').met, personOf(v, 'Man').met], [false, true, false]);
});

// --- Лица из CG сцен (services/galleryFaces.js, gallery.facePass, services/peopleCg.js) ---
// Теги обрезки в разборе — [номер, уверенность 0…255] в base64 (galleryTags.pack); номера — по этому списку
const CG_NAMES = ['blonde_hair', 'blue_eyes', '1girl', 'red_hair', 'green_eyes', '1boy', 'sword', 'toddler', 'brown_hair', 'brown_eyes'];
const cgTags = (...names) => require('../src/services/galleryTags.js').pack(names.flatMap((n) => [CG_NAMES.indexOf(n), 230]));
const GIRL_BLONDE = cgTags('blonde_hair', 'blue_eyes', '1girl');
const GIRL_RED = cgTags('red_hair', 'green_eyes', '1girl');
const OK_RATING = [0.9, 0.08, 0.02, 0.01];
// Лицо в разборе: [x, y, w, h, увер., теги, рейтинг, ox, oy, сторона, у края]
const cgFace = (tags, rating = OK_RATING) => [100, 80, 100, 100, 0.9, tags, rating, 90, 70, 140, 0];
function cgRig(frames, of, extra = {}) {
  const tagsLib = require('../src/services/galleryTags.js');
  const albums = [...new Set(frames.flatMap(([, albs]) => albs))];
  return {
    frames: frames.map(([rel, albs, faces]) => ({ rel, albums: albs, faces })),
    names: CG_NAMES, unpack: tagsLib.unpack, blocked: (n) => tagsLib.blocked(n),
    albumEv: new Map(albums.map((a, i) => [a, `m${i + 1}e1`])), order: new Map(albums.map((a, i) => [a, i])),
    of: new Map(Object.entries(of).map(([pid, albs]) => [pid, new Set(albs)])), ...extra,
  };
}

test('лицо из CG сцены: группа по цвету волос и глаз достаётся тому, кто есть хотя бы в половине её сцен, не меньше чем в двух; «везде», ничья, чужой пол, неспокойная по оценке разметчика, что-то во рту и детский тег — нет', () => {
  const cgFaces = require('../src/services/peopleCg.js');
  const frame = (n, albs, tags, rating) => [`f${n}.png`, albs, [cgFace(tags, rating)]];
  // Шесть сцен с лицами: блондинка Лира в s1, s2; рыжая Кай в s3, s4, s5, s6 — везде, кроме двух: «везде» не раздаём
  const base = [frame(1, ['s1'], GIRL_BLONDE), frame(2, ['s2'], GIRL_BLONDE), frame(3, ['s3'], GIRL_RED), frame(4, ['s4'], GIRL_RED), frame(5, ['s5'], GIRL_RED), frame(6, ['s6'], GIRL_RED)];
  const lira = { id: 'lira', gender: 'f' };
  let got = cgFaces.pick([lira, { id: 'kai', gender: 'f' }, { id: 'one', gender: 'f' }], cgRig(base, { lira: ['s1', 's2'], kai: ['s3', 's4', 's5', 's6'], one: ['s3'] }));
  assert.deepStrictEqual([...got.keys()], ['lira'], 'рыжая группа в 4 из 6 сцен — «везде»; один в сценах — мало');
  assert.deepStrictEqual(got.get('lira').crop, [90, 70, 140, 140], 'тесная голова из разбора');
  assert.deepStrictEqual(got.get('lira').alts.map((a) => a.ev), ['m1e1', 'm2e1'], 'ранние виды — по сценам, с событием');
  // Ничья: Мия в тех же двух сценах — лицо не наше наверняка
  assert.strictEqual(cgFaces.pick([lira, { id: 'mia', gender: 'f' }], cgRig(base, { lira: ['s1', 's2'], mia: ['s1', 's2'] })).size, 0);
  // Мужчина в сценах блондинки (пол из данных): женское лицо не берёт
  assert.strictEqual(cgFaces.pick([{ id: 'guard', gender: 'm' }], cgRig(base, { guard: ['s1', 's2'] })).size, 0);
  // Одна сцена — мало (тот же кластер был бы «её» по доле)
  assert.strictEqual(cgFaces.pick([lira], cgRig(base, { lira: ['s1'] })).size, 0);
  // Неспокойная по оценке разметчика обрезка, что-то во рту и детский тег: ни лица, ни вида
  const uneasy = base.map((f, i) => (i < 2 ? [f[0], f[1], [cgFace(GIRL_BLONDE, [0.1, 0.1, 0.5, 0.6])]] : f));
  assert.strictEqual(cgFaces.pick([lira], cgRig(uneasy, { lira: ['s1', 's2'] })).size, 0, 'ворота разметчика');
  const names = [...CG_NAMES, 'mouth_hold'];
  const held = require('../src/services/galleryTags.js').pack(['blonde_hair', 'blue_eyes', '1girl', 'mouth_hold'].flatMap((n) => [names.indexOf(n), 230]));
  const mouth = base.map((f, i) => (i < 2 ? [f[0], f[1], [cgFace(held)]] : f));
  assert.strictEqual(cgFaces.pick([lira], cgRig(mouth, { lira: ['s1', 's2'] }, { names })).size, 0, 'что-то во рту');
  const kid = base.map((f, i) => (i < 2 ? [f[0], f[1], [cgFace(cgTags('blonde_hair', 'blue_eyes', '1girl', 'toddler'))]] : f));
  assert.strictEqual(cgFaces.pick([lira], cgRig(kid, { lira: ['s1', 's2'] })).size, 0, 'детский тег — никогда');
  // Одна из двух обрезок годится: остаётся она, а негодная вида не даёт
  const mixed = [frame(1, ['s1'], GIRL_BLONDE, [0.1, 0.1, 0.5, 0.6]), ...base.slice(1)];
  got = cgFaces.pick([lira], cgRig(mixed, { lira: ['s1', 's2'] }));
  assert.deepStrictEqual([got.get('lira').rel, got.get('lira').alts.map((a) => a.ev)], ['f2.png', ['m2e1']]);
});

test('лицо из CG сцены: проход по кадрам сцен — лица от 48 точек, обрезка режется так, как покажем, тёмные и мелкие не берём; готовое не считается заново; без «Разбора картинок» и без модели — стоит', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-faces-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  process.env.PICTURE_PASS = '1';
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  await fsp.mkdir(path.join(root, 'G'), { recursive: true });
  const index = { scripts: 's', albums: [
    { key: 'a1', kind: 'cg', script: true, files: ['a1.png', 'a2.png', 'a3.png'] },
    { key: 'a2', kind: 'cg', script: true, files: ['b1.png'] },
    { key: 'solo', kind: 'cg', script: true, files: ['c1.png'] },          // в сцене никого — лица не нужны
    { key: 'talk', kind: 'dialogue', script: true, files: ['d1.png'] },
    { key: 'cg', kind: 'cg', files: ['e1.png'] },                          // не сцена
  ] };
  svc.cached = async () => index;
  svc.scenesOf = async () => ({});
  svc.contentRoot = async () => root;
  svc.cast = async () => ({ scenes: { names: [], rows: { 'a1\n0': [0], 'a2\n0': [0] } } });
  svc.image = async (id, rel) => (rel === 'b1.png' ? null : { data: rectsPng(rel === 'a3.png' ? 200 : 640, 480, [[0, 0, 200, 480, [200, 180, 160, 255]]]), type: 'image/png' });
  const calls = [];
  let luma = 120;
  let model = true;
  svc.faces = { available: true, version: 'fv', MIN_FACE: 48, hold: {}, detect: async (file, w, h) => { calls.push(['detect', w, h]); return model ? [[40, 40, 100, 110, 0.9], [400, 300, 30, 30, 0.8]] : null; } };
  svc.tags = { available: true, version: 'wd', blocked: () => false, tagRaw: async (file, pre) => { calls.push(['rate', pre]); return { kept: [], rating: [0.9, 0.05, 0.03, 0.01], luma }; }, finishRated: (raw) => ({ tags: 'T', rating: raw.rating, luma: raw.luma }) };
  const read = async () => JSON.parse(await fsp.readFile(svc.facesPath('G'), 'utf8'));
  await svc.facePass('G');
  const saved = await read();
  assert.strictEqual(saved.model, 'fv.wd');
  assert.deepStrictEqual(Object.keys(saved.items).sort(), ['a1.png\n0', 'a3.png\n0', 'b1.png\n0'], Object.keys(saved.items).join());
  const face = saved.items['a1.png\n0'][0];
  assert.deepStrictEqual(face.slice(0, 5), [40, 40, 100, 110, 0.9]);
  assert.deepStrictEqual([face[5], face[6]], ['T', [0.9, 0.05, 0.03, 0.01]]);
  assert.strictEqual(face[9], 154, 'сторона — 1,4 большей стороны лица');
  assert.strictEqual(saved.items['a1.png\n0'].length, 1, 'лицо в 30 точек — мелкое');
  assert.strictEqual(saved.items['b1.png\n0'], '', 'кадр не прочитать — пустая строка');
  assert.deepStrictEqual(saved.items['a3.png\n0'], [], 'кадр меньше 300 точек — это значок, не CG');
  assert.ok(calls.filter((c) => c[0] === 'rate').every((c) => /^crop=154:154:\d+:\d+,scale=128:128:flags=area,$/.test(c[1])), 'режем и ужимаем до 128, как покажем');
  assert.ok(!('c1.png\n0' in saved.items) && !('d1.png\n0' in saved.items) && !('e1.png\n0' in saved.items), 'только сцены, где кто-то есть');
  // Готовое — не заново
  calls.length = 0;
  await svc.facePass('G');
  assert.deepStrictEqual(calls, []);
  // Тёмная обрезка не берётся; без модели лиц проход стоит и ничего не помечает
  await fsp.rm(svc.facesPath('G'));
  luma = 20;
  await svc.facePass('G');
  assert.deepStrictEqual((await read()).items['a1.png\n0'], [], 'яркость ниже порога — лица нет');
  await fsp.rm(svc.facesPath('G'));
  model = false;
  await svc.facePass('G');
  assert.ok(!Object.keys((await fsp.readFile(svc.facesPath('G'), 'utf8').then(JSON.parse, () => ({ items: {} }))).items).includes('a1.png\n0'));
  // «Разбор картинок» выключен человеком — проход не идёт
  model = true;
  svc.faces.available = false;
  calls.length = 0;
  await svc.facePass('G');
  assert.deepStrictEqual(calls, []);
});

test('лицо из CG сцены: кадры берутся и у альбома, названного двухстрочной репликой игры — ключ альбома в «Кто в сцене» до последнего перевода строки', () => {
  const { GalleryService } = require('../src/services/gallery.js');
  const svc = new GalleryService();
  const two = 'events/00073/West-B2F: Clock Repair Room \n(Spare Springs)';
  const index = { albums: [
    { key: two, kind: 'cg', script: true, files: ['p1.png', 'p2.png', 'p3.png'] },
    { key: 'events/00074/Room', kind: 'cg', script: true, files: ['q1.png'] },  // в сцене никого
  ] };
  const frames = svc.faceFrames(index, { scenes: { rows: { [`${two}\n0`]: [0] } } });
  assert.deepStrictEqual(frames, [{ rel: 'p1.png', albums: [two] }, { rel: 'p3.png', albums: [two] }]);
});

test('лицо из CG сцены: «Кто есть кто» — лицо ложится в решение (spoil), «Без спойлеров» берёт только из найденной сцены; разбор выключен — буква; вырезка рисуется', async (t) => {
  const ID = 'People_Cg';
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  process.env.PICTURE_PASS = '1';
  const { people, game, maps, writeMaps, put } = await peopleRig(t, ID);
  const gallery = require('../src/services/gallery.js');
  const realFaces = gallery.faces;
  const realTags = gallery.tags;
  t.after(() => { gallery.faces = realFaces; gallery.tags = realTags; });
  gallery.faces = Object.create(realFaces, { available: { value: true } });
  gallery.tags = Object.create(realTags, { list: { value: async () => CG_NAMES }, version: { value: 'wd' }, available: { value: true } });
  // Гоблин — говорит, но листа лиц нет; в двух сценах (g1 — «найдено» общее событие 1, g2 — карта 4); шесть сцен с рыжей — фон
  const albums = [['g1', 'ce1'], ['g2', 'm4e1'], ['r1', 'm1e1'], ['r2', 'm1e2'], ['r3', 'm2e1'], ['r4', 'm2e2']].map(([key, ev]) => ({ key, kind: 'cg', script: true, ev, files: [`${key}.png`] }));
  const index = { scripts: 'scripts-1', builtAt: 7, albums };
  gallery.cached.mock.mockImplementation(async (x) => (x === ID ? index : null));
  const rows = { 'g1\n0': [0], 'g2\n0': [0], 'r1\n0': [1], 'r2\n0': [1], 'r3\n0': [1], 'r4\n0': [1] };
  gallery.cast.mock.mockImplementation(async () => ({ scenes: { names: [['ゴブリン', 1], ['リラ', 2]], rows } }));
  put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Tavern', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: 'Cave', order: 4 }]);
  writeMaps();
  for (const f of ['g1', 'g2', 'r1', 'r2', 'r3', 'r4']) fs.writeFileSync(path.join(game, `${f}.png`), rectsPng(400, 300, [[100, 60, 200, 200, [220, 200, 180, 255]]]));
  const items = Object.fromEntries(['g1', 'g2'].map((f) => [`${f}.png\n9`, [cgFace(GIRL_BLONDE)]]).concat(['r1', 'r2', 'r3', 'r4'].map((f) => [`${f}.png\n9`, [cgFace(GIRL_RED)]])));
  fs.mkdirSync(path.join(gallery.mediaDir, ID), { recursive: true });
  const faces = path.join(gallery.mediaDir, ID, 'gallery-faces.json');
  fs.writeFileSync(faces, JSON.stringify({ model: `${gallery.faces.version}.wd`, items }));
  const decided = await people.portraitsOf(ID);
  const v = await people.view(ID, null, 'ru');
  const gob = personOf(v, 'ゴブリン');
  assert.strictEqual(decided[gob.id].k, 'cg');
  assert.deepStrictEqual([gob.pic.spoil, 'u0' in gob.pic], [1, false], 'владелец ничего не нашёл — «Без спойлеров» это значок');
  assert.strictEqual(decided[personOf(v, 'リラ').id], undefined, 'у Лиры лист лиц; рыжая группа «везде»');
  const saved = JSON.parse(fs.readFileSync(path.join(gallery.mediaDir, ID, 'people-pics.json'), 'utf8'));
  assert.deepStrictEqual(saved.people[gob.id].alts.map(([ev]) => ev), ['ce1', 'm4e1']);
  assert.deepStrictEqual(saved.crops[gob.pic.u].crop, [90, 70, 140, 140]);
  // Нора нашла общее событие 1 — её «Без спойлеров» берёт вырезку из той сцены
  const nora = await people.view(ID, PEOPLE_NORA, 'ru');
  assert.strictEqual(personOf(nora, 'ゴブリン').pic.u0, saved.people[gob.id].alts[0][1], 'ранняя из найденных сцен');
  // Вырезка из кадра: PNG не больше 128
  const img = await people.pic(ID, gob.pic.u);
  assert.deepStrictEqual([img.type, img.data.readUInt32BE(16) <= 128], ['image/png', true]);
  // «Разбор картинок» выключили — лица из сцен не показываем (файл остался)
  delete process.env.PICTURE_PASS;
  assert.strictEqual((await people.portraitsOf(ID))[gob.id], undefined);
});

// --- Прохождения: конец ---
// --- Кто есть кто ---
// Сцены главного героя, формы и голоса, «соединить с…», роли, пол, лента и «Её страница», описания сами (куски «Кто есть кто: сервер»)
const whoCast = (t, gallery, cast) => gallery.cast.mock.mockImplementation(async () => cast);

test('кто есть кто: сцены главного — по полному составу (у героини с «0 сцен» они есть), в чипах и «Связях» его нет; главный — первый и встречен, как только игра начата', async (t) => {
  const ID = 'People_Lead';
  const gallery = require('../src/services/gallery.js');
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  maps[1].push(spellEv(40, [spellSay('Zed', 10, 'zd')]));
  writeMaps();
  // Zed — главный: tabCast спрятал его из чипов (lead) и дал его сцены отдельно (leadRows)
  whoCast(t, gallery, { scenes: { names: [['リラ', 2], ['ゴブリン', 1]], rows: { 'events/ce1\n0': [0], 'events/m4e1\n0': [0, 1] }, lead: [['Zed', 2]], leadRows: { 'events/ce1\n0': [0], 'events/m4e1\n0': [0] } } });
  const owner = await people.view(ID, null, 'en', { owner: true });
  const zed = personOf(owner, 'Zed');
  assert.deepStrictEqual([zed.scenes, zed.lead, zed.group, zed.strip.length], [2, 1, 'main', 2], 'сцены главного — по полному составу');
  assert.deepStrictEqual([personOf(owner, 'リラ').scenes, personOf(owner, 'ゴブリン').scenes], [2, 1], 'чипы прежние');
  assert.strictEqual(owner.people[0].src, 'Zed', 'главный — первый');
  assert.strictEqual(owner.links.some((l) => [l.a, l.b].includes(zed.id)), false, 'в «Связях» главного нет: с ним в каждой паре осталась бы одна героиня');
  // Главный встречен всегда: met нужен только под замком, а замок этой игры включают и у не начатой (в «Пути» пусто) — без главного
  // вкладка пустела бы. У Норы «Путь» не пуст — тоже встречен, хоть на его карте она не была
  assert.deepStrictEqual([owner.started, zed.met], [false, true]);
  const nora = await people.view(ID, PEOPLE_NORA, 'en');
  assert.deepStrictEqual([nora.started, personOf(nora, 'Zed').met], [true, true]);
});

test('кто есть кто: мысли и голос человека — он сам, не-люди (Gallery, Machine Voice, «Голос» без владельца) — не люди, «Голосова» человек; «Young Mary» с общим своим спрайтом — она же, «Little Red» с чужим — нет', async (t) => {
  const ID = 'People_Forms';
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  maps[1].push(
    spellEv(40, [spellSay('Kain', 10, 'en', ['Actor1', 4]), spellSay("Kain's thoughts", 9, 'th'), spellSay("Kain's voice", 4, 'vo')]),
    spellEv(41, [spellSay('Machine Voice', 9, 'mv'), spellSay('Gallery', 9, 'ga'), spellSay('Голосова', 9, 'go'), spellSay('Voice From Above', 5, 'vb')]),
    spellEv(42, [spellSay('Mary', 9, 'ma')], 'People7'), spellEv(43, [spellSay('Young Mary', 9, 'ym')], 'People7'),
    spellEv(44, [spellSay("Mary's Mother", 9, 'mm')]),
    spellEv(45, [spellSay('Little Red', 9, 'lr')], 'People8'), spellEv(46, [spellSay('Red', 9, 'rd')], 'People8'), spellEv(47, [spellSay('Zoe', 9, 'zo')], 'People8'),
  );
  writeMaps();
  const w = await people.walkOf(ID);
  const srcs = w.people.map((p) => p.src);
  for (const s of ['Kain', 'Mary', 'Голосова', "Mary's Mother", 'Little Red', 'Red', 'Zoe']) assert.ok(srcs.includes(s), `${s} — свой человек`);
  for (const s of ["Kain's thoughts", "Kain's voice", 'Machine Voice', 'Gallery', 'Voice From Above', 'Young Mary']) assert.ok(!srcs.includes(s), `${s} — не отдельный человек`);
  const rain = w.people.find((p) => p.src === 'Kain');
  assert.strictEqual(rain.msgs, 23, 'реплики мыслей и голоса — его');
  assert.strictEqual(w.variants["Kain's thoughts"], rain.id, 'строки и сцены мыслей ведут к нему');
  assert.deepStrictEqual(w.people.find((p) => p.src === 'Mary').forms.map((f) => [f.src, f.how]), [['Young Mary', 'form']]);
  const v = await people.view(ID, null, 'en', { owner: true });
  assert.deepStrictEqual(personOf(v, 'Kain').aka.map((a) => [a.src, a.how]).sort(), [["Kain's thoughts", 'thought'], ["Kain's voice", 'voice']]);
  assert.deepStrictEqual(personOf(v, 'Kain').also.map((a) => [a.src, a.form]).sort(), [["Kain's thoughts", 1], ["Kain's voice", 1]], 'владельцу — тот же переключатель «тот же человек»');
  assert.strictEqual(personOf(v, 'Kain').aka[0].s, undefined, 'на карте, где она говорит, «Путь» пуст — ещё не видел');
  const g = await require('../src/services/gameHints.js').people('owner', ID, 'en');
  assert.deepStrictEqual(g.people.find((p) => p.src === 'Kain').aka.map((a) => [a.src, a.how]).sort(), [["Kain's thoughts", 'thought'], ["Kain's voice", 'voice']], 'игре — те же «она же»');
});

test('кто есть кто: пол — правка владельца первой, раньше «слов игры» (кнопки «Женщина»/«Мужчина» что-то меняют)', async (t) => {
  const ID = 'People_GenderEdit';
  const { people, tl } = await peopleRig(t, ID);
  tl.langOf = async () => 'ru';
  tl.words.rowsOf = async () => [{ game: 1, src: 'リラ', text: 'Лира', kind: 'name', gender: 'f' }];
  people.forget(ID);
  let lira = personOf(await people.view(ID, null, 'ru'), 'リラ');
  assert.deepStrictEqual([lira.gender, lira.genderFrom], ['f', 'words'], 'без правки — слова игры');
  await people.edit(ID, 'ru', lira.id, { gender: 'm' });
  lira = personOf(await people.view(ID, null, 'ru'), 'リラ');
  assert.deepStrictEqual([lira.gender, lira.genderFrom], ['m', 'edit'], 'правка владельца главнее слов игры');
  await people.edit(ID, 'ru', lira.id, { gender: null });
  assert.deepStrictEqual(personOf(await people.view(ID, null, 'ru'), 'リラ').genderFrom, 'words', 'снял правку — снова слова игры');
});

test('кто есть кто: мысли и голос не меняют отпечаток описания человека — оплаченное не «устарело», «Дописать» не купит его снова', async (t) => {
  const ID = 'People_FormHash';
  const { people, maps, writeMaps, db } = await peopleRig(t, ID);
  maps[1].push(spellEv(40, [spellSay('Kain', 10, 'en', ['Actor1', 4])]));
  writeMaps();
  const hashOf = async () => (await people.walkOf(ID)).people.find((p) => p.src === 'Kain');
  const alone = await hashOf();
  assert.ok(!alone.forms);
  // Мысли — в другом событии: без отпечатка по своим репликам их места вошли бы в появления Kain и отпечаток поменялся
  maps[1].push(spellEv(41, [spellSay("Kain's thoughts", 9, 'th')]), spellEv(42, [spellSay("Kain's voice", 4, 'vo')]));
  writeMaps();
  await people.dropGame(ID);
  const joined = await hashOf();
  assert.deepStrictEqual(joined.forms.map((f) => f.how).sort(), ['thought', 'voice']);
  assert.ok(joined.msgs > alone.msgs, 'реплики мыслей — его');
  assert.strictEqual(joined.h, alone.h, 'отпечаток прежний');
  // Оплаченное по прежнему отпечатку — свежее
  await db.run("INSERT INTO game_people (game_id, lang, data, at) VALUES (?, 'en', ?, 1)", [ID, JSON.stringify({ people: { [joined.id]: { h: alone.h, full: [{ t: 'Paid.', r: [] }], start: [], refs: [] } } })]);
  assert.strictEqual((await people.view(ID, null, 'en')).stale, false);
});

test('кто есть кто: «Путь» не прочитался (сбой хранилища) — игра считается начатой, замок закрывает', async (t) => {
  const ID = 'People_Unread';
  const personStores = require('../src/utils/personStores.js');
  const { people } = await peopleRig(t, ID);
  let mode = 'fail';
  t.mock.method(personStores, 'storesFor', () => ({ journal: { list: async () => { if (mode === 'fail') throw new Error('хранилище недоступно'); return []; } } }));
  assert.strictEqual((await people.view(ID, null, 'en')).started, true, 'сбой — закрываем, а не открываем всё');
  mode = 'empty';
  assert.strictEqual((await people.view(ID, null, 'en')).started, false, 'пустой «Путь» — игра не начата');
});

test('кто есть кто: подписи «Её страницы» — название нейросети, иначе читаемое имя из игры (слитные слова, цифра отдельно)', async (t) => {
  const ID = 'People_Captions';
  const gallery = require('../src/services/gallery.js');
  const sceneTitles = require('../src/services/sceneTitles.js');
  const { readableName } = require('../src/utils/readableName.js');
  assert.deepStrictEqual(['barn Talking ByFarmer', 'listening ToOdile', 'shop Job1', 'Herb Doctor 3', '  ', undefined, 'Первая', '洞窟イベント'].map(readableName),
    ['Barn Talking By Farmer', 'Listening To Odile', 'Shop Job 1', 'Herb Doctor 3', '', '', 'Первая', '洞窟イベント']);
  // Заглавные внутри настоящих слов и имён — как у автора: делим только приклеенный предлог
  assert.deepStrictEqual(['iPhone Scene', 'McDonald date', 'DarkElf Queen', 'passing Hand ToHand', 'baking With Miller1', 'Topaz', 'Bylina'].map(readableName),
    ['iPhone Scene', 'McDonald date', 'DarkElf Queen', 'Passing Hand To Hand', 'Baking With Miller 1', 'Topaz', 'Bylina']);
  const { people } = await peopleRig(t, ID);
  gallery.cached.mock.mockImplementation(async () => stripIndex());
  whoCast(t, gallery, { scenes: { names: [['リラ', 5]], rows: { 'events/g1\n0': [0], 'events/g1\n1': [0], 'events/g1\n2': [0], 'events/g2\n0': [0], 'events/g3\n0': [0] }, lead: [], leadRows: {} } });
  const titles = { rowsOf: async () => [{ key: 'events/g1', n: 0, title: 'barn Talking ByFarmer' }, { key: 'events/g1', n: 1, title: 'shop Job1' }, { key: 'events/g1', n: 2, title: 'listening ToOdile' }] };
  t.mock.method(sceneTitles, 'state', async (id, lang) => ({ rows: lang === 'ru' ? { 'events/g1\n2': { t: 'Подслушивает Ирмелу' } } : {} }));
  const capsOf = async (lang) => Object.fromEntries((await people.scenesView(ID, null, 'a2', { libraryScenes: titles, lang })).rows.map((r) => [r.k, r.t]));
  assert.deepStrictEqual(await capsOf('en'), { 'events/g1\n0': 'Barn Talking By Farmer', 'events/g1\n1': 'Shop Job 1', 'events/g1\n2': 'Listening To Odile', 'events/g2\n0': undefined, 'events/g3\n0': undefined }, 'без названия в оглавлении подписи нет');
  assert.strictEqual((await capsOf('ru'))['events/g1\n2'], 'Подслушивает Ирмелу', 'название нейросети — как в плитках галереи');
  assert.strictEqual((await capsOf('ru'))['events/g1\n0'], 'Barn Talking By Farmer', 'нет названия нейросети — читаемое имя из игры');
});

test('кто есть кто: два открытия вкладки сразу — одно платное описание сами (место занято до первого await); отказ по условиям место освобождает', async (t) => {
  const ID = 'People_AutoTwice';
  const { people, seen, options, notes, db } = await notesRig(t, ID);
  options.setOption('people_llm', true);
  const w = await people.walkOf(ID);
  const both = await Promise.all([notes.maybe(ID, 'ru', null, w), notes.maybe(ID, 'ru', null, w)]);
  assert.deepStrictEqual(both, [true, false], 'второй вызов не начинает своего прохода');
  await people.running(ID);
  assert.strictEqual(seen.length, 1, 'один запрос');
  assert.deepStrictEqual([notes.state.busy, people.jobs.has(ID)], [null, false], 'дело кончилось — место свободно');
  // Дневной предел выбран: проверки отказали — место занятым не остаётся
  await db.run("INSERT INTO llm_log (at, kind, game_id, user_id, model, requests, failed, prompt, completion, usd, est) VALUES (?, 'people_auto', 'X', 'owner', 'm', 1, 0, 1, 1, 0.5, NULL)", [Date.now()]);
  assert.deepStrictEqual(await Promise.all([notes.maybe(ID, 'de', null, w), notes.maybe(ID, 'de', null, w)]), [false, false]);
  assert.deepStrictEqual([notes.state.busy, people.jobs.has(ID), seen.length], [null, false, 1], 'отказ освободил место, лишнего запроса нет');
});

test('кто есть кто: общие правила имён — одна baseOf на ряд «Кто в сцене» и проход (падеж: «Мысли Ивены» — Ивена), norm и NOT_NAME не тронуты, не-люди только для счёта', () => {
  const sc = require('../src/services/sceneCast.js');
  assert.deepStrictEqual(sc.formBase('Мысли Ивены'), { base: 'Ивены', how: 'thought' });
  assert.strictEqual(sc.baseOf('Ивены', ['Morwen', 'Ивена']), 'Ивена');
  assert.strictEqual(sc.baseOf('Кейн', ['Кейн']), 'Кейн');
  assert.strictEqual(sc.baseOf('Ay', ['Ивена']), '', 'от трёх букв и единственное совпадение');
  assert.strictEqual(sc.norm('Мысли Кейн'), 'Мысли Кейн', 'norm не меняется: плеер сцен подписывает мысли своей подписью');
  assert.strictEqual(sc.notName('Machine Voice'), false, '«【Machine Voice】Добро пожаловать» — реплика с именем');
  for (const n of ['Голосова', 'Tvesha', 'Radiona', 'Mary\'s Mother', 'Xの心の声']) assert.strictEqual(sc.formBase(n).how === '' && sc.noBody(n), false, `${n} — не голос без тела`);
  for (const n of ['Machine Voice', 'Voice From Above', '謎の声', 'Gallery', 'О Башнях и реках']) assert.strictEqual(sc.noBody(n), true, n);
  // Ряд: мысли и голос — за человека, Gallery и голос без тела — не в счёт; мысли без базы остаются своей подписью
  const row = (key, ...names) => ({ key, says: names.flatMap((n) => [n, n, n]) });
  const tab = sc.tabCast([row('a', 'Ивена', 'Мысли Ивены', 'Morwen'), row('b', 'Morwen', 'Gallery', 'Machine Voice'), row('c', 'Morwen', 'Мысли Кейн'), row('d', 'Morwen', 'Голос Ивены')], '');
  assert.deepStrictEqual([tab.names, tab.lead], [[['Ивена', 2]], [['Morwen', 4]]], 'мысли и голос — Ивена; Gallery и голос без тела не в счёт; мысли без базы — своя подпись, но в одной сцене');
  // Спрятанный главный — в lead, с его сценами
  const lead = sc.tabCast([row('a', 'H', 'A'), row('b', 'H', 'A'), row('c', 'H', 'B'), row('d', 'H', 'B'), row('e', 'H', 'A')], 'H');
  assert.deepStrictEqual([lead.lead.map((x) => x[0]), lead.names.map((x) => x[0])], [['H'], ['A', 'B']]);
  assert.strictEqual(Object.keys(lead.leadRows).length, 5);
});

test('кто есть кто: «это разные люди» работает и на мысли (переключатель не отскакивает); «соединить с…» — превращение двух людей с разными лицами, переживает новую версию игры, отмена разделяет, join главнее apart; пол владельца виден на всех языках', async (t) => {
  const ID = 'People_Join';
  const { people, maps, writeMaps, put, db } = await peopleRig(t, ID);
  maps[1].push(
    spellEv(40, [spellSay('Kain', 10, 'en', ['Actor1', 4]), spellSay("Kain's thoughts", 9, 'th')]),
    spellEv(41, [spellSay('Ilse', 9, 'fu', ['Actor1', 5])]), spellEv(42, [spellSay('Kain Square', 9, 'ny', ['Actor1', 6])]),
  );
  writeMaps();
  const [rain, thought] = [spellId('Kain'), spellId("Kain's thoughts")];
  let v = await people.view(ID, null, 'en', { owner: true });
  assert.strictEqual(personOf(v, "Kain's thoughts"), undefined);
  // apart на мысли: двое; новая версия игры — по-прежнему двое
  await people.edit(ID, 'en', rain, { apart: { [thought]: true } });
  v = await people.view(ID, null, 'en', { owner: true });
  assert.ok(personOf(v, "Kain's thoughts") && (await people.walkOf(ID)).people.find((p) => p.src === 'Kain').msgs === 10, 'мысли — второй человек');
  put('System.json', { partyMembers: [1], startMapId: 1, gameTitle: 'v2' });
  assert.ok(personOf(await people.view(ID, null, 'en'), "Kain's thoughts"), 'после новой версии игры — по-прежнему двое');
  await people.edit(ID, 'en', rain, { apart: { [thought]: false } });
  assert.strictEqual(personOf(await people.view(ID, null, 'en'), "Kain's thoughts"), undefined, 'снова один');
  // Две героини — двое, пока владелец не соединит
  assert.ok(personOf(v, 'Ilse') && personOf(v, 'Kain Square'));
  const [fu, ny] = [spellId('Ilse'), spellId('Kain Square')];
  await people.edit(ID, 'en', fu, { join: { [ny]: true } });
  assert.deepStrictEqual(JSON.parse((await db.get('SELECT joined FROM game_people WHERE game_id = ?', [ID])).joined), [`${fu}|${ny}`]);
  v = await people.view(ID, null, 'en', { owner: true });
  const f = personOf(v, 'Ilse');
  assert.deepStrictEqual([personOf(v, 'Kain Square'), (await people.walkOf(ID)).people.find((p) => p.src === 'Ilse').msgs, f.aka.map((a) => [a.src, a.how]), f.also.map((a) => [a.id, a.joined])], [undefined, 18, [['Kain Square', 'owner']], [[ny, 1]]]);
  assert.deepStrictEqual(f.aka[0].s, undefined);
  put('System.json', { partyMembers: [1], startMapId: 1, gameTitle: 'v3' });
  assert.strictEqual(personOf(await people.view(ID, null, 'en'), 'Kain Square'), undefined, 'соединение переживает новую версию игры');
  // join главнее apart
  await people.edit(ID, 'en', fu, { apart: { [ny]: true } });
  assert.strictEqual(personOf(await people.view(ID, null, 'en'), 'Kain Square'), undefined, 'join главнее apart');
  await people.edit(ID, 'en', fu, { join: { [ny]: false }, apart: { [ny]: false } });
  v = await people.view(ID, null, 'en', { owner: true });
  assert.ok(personOf(v, 'Ilse') && personOf(v, 'Kain Square'), 'отмена разделяет');
  // Пара, которой больше нет, молча пропускается
  await people.edit(ID, 'en', fu, { join: { [ny]: true } });
  maps[1] = maps[1].filter((e) => e.id !== 42);
  writeMaps();
  put('System.json', { partyMembers: [1], startMapId: 1, gameTitle: 'v4' });
  assert.ok(personOf(await people.view(ID, null, 'en'), 'Ilse'));
  // Пол владельца: на игру, виден на всех языках; пусто — снять
  await people.edit(ID, 'ru', fu, { gender: 'f' });
  for (const lang of ['ru', 'en', 'de']) {
    const p = personOf(await people.view(ID, null, lang), 'Ilse');
    assert.deepStrictEqual([p.gender, p.genderFrom], ['f', 'edit'], lang);
  }
  await people.edit(ID, 'en', fu, { gender: null });
  assert.strictEqual(personOf(await people.view(ID, null, 'de'), 'Ilse').genderFrom === 'edit', false);
});

test('кто есть кто: группы и порядок — главные, со сценами, эпизодические; безымянные роли («Male Student», «Guard A», «村人B», «Горожанин») — nameless и последние в группе; героини первыми; роли переведены бесплатно, «Guard» — не «Защита»', async (t) => {
  const ID = 'People_Groups';
  const gallery = require('../src/services/gallery.js');
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  maps[1].push(spellEv(40, [spellSay('Bob', 9, 'bo'), spellSay('Alice', 9, 'al'), spellSay('Male Student', 12, 'ms'), spellSay('Guard A', 9, 'gu'), spellSay('村人B', 9, 'mu'), spellSay('Горожанин', 9, 'go'), spellSay('Carol', 9, 'ca')]));
  writeMaps();
  const rows = {};
  for (let i = 1; i <= 8; i++) rows[`events/s${i}\n0`] = [0];
  const names = [['Bob', 8], ['Carol', 6], ['Male Student', 3], ['Alice', 0]].filter(([, c]) => c);
  rows['events/s1\n0'] = [0, 1, 2];
  for (let i = 2; i <= 6; i++) rows[`events/s${i}\n0`] = [0, 1];
  whoCast(t, gallery, { scenes: { names, rows, lead: [], leadRows: {} } });
  const v = await people.view(ID, null, 'en', { owner: true });
  const by = (src) => personOf(v, src);
  assert.deepStrictEqual(['Bob', 'Carol', 'Alice'].map((s) => by(s).group), ['main', 'main', 'minor'], 'Bob — много сцен — главный');
  // «Guard A» и «村人B» — те же роли без буквы на конце (sceneCast.norm)
  assert.deepStrictEqual(['Male Student', 'Guard', '村人', 'Горожанин'].map((s) => !!by(s)?.nameless), [true, true, true, true]);
  assert.strictEqual(by('Male Student').group, 'scenes');
  const g = await require('../src/services/gameHints.js').people('owner', ID, 'en');
  const gBy = (src) => g.people.find((p) => p.src === src);
  assert.deepStrictEqual([gBy('Male Student').nameless, gBy('Guard').nameless, gBy('Bob').nameless, gBy('Bob').group, gBy('Male Student').group], [true, true, undefined, 'main', 'scenes'], 'игре — те же группы');
  const order = v.people.map((p) => p.src);
  assert.ok(order.indexOf('Bob') < order.indexOf('Male Student') && order.indexOf('Male Student') < order.indexOf('Alice'), order.join());
  assert.ok(order.indexOf('Alice') < order.indexOf('Guard'), 'безымянные — последними в своей группе');
  // Героини первыми: владелец сказал «Carol — она»
  await people.edit(ID, 'en', spellId('Carol'), { gender: 'f' });
  const v2 = await people.view(ID, null, 'en', { owner: true });
  assert.strictEqual(v2.people.find((p) => p.group === 'main').src, 'Carol', 'героини первыми в своей группе (главный Hero — следом, он не героиня)');
  // Роли: на русском — словарь ролей (и «Слова игры» у японских), не найдено — как в игре; пол роли — из словаря
  const ru = await people.view(ID, null, 'ru');
  const nameOf = (v3, src) => personOf(v3, src).name;
  assert.deepStrictEqual([nameOf(ru, 'Male Student'), nameOf(ru, 'Guard'), nameOf(ru, '村人')], ['Студент', 'Стражник', 'Селянин']);
  assert.strictEqual(personOf(ru, 'Male Student').gender, 'm');
  assert.strictEqual(personOf(ru, 'Male Student').genderFrom, 'role');
  const words = require('../src/services/peopleWords.js');
  const fakeDb = { get: async (sql, args) => (args[0] === 'Guard' ? { text: 'Защита' } : args[0] === 'Red Cat Crew' ? { text: 'Команда красной кошки' } : null) };
  const got = await words.rolesFor(ID, 'ru', ['Guard', 'Grumpy Receptionist', 'Red Cat Crew'], { db: () => fakeDb });
  assert.strictEqual(got.get('Guard').name, 'Стражник', '«Guard» в готовых переводах — боевая команда «Защита»: одно слово оттуда не берём');
  assert.strictEqual(got.has('Grumpy Receptionist'), false, 'приставку не переводим склейкой');
  assert.strictEqual(words.isRole('Priest Orlen'), false);
});

test('кто есть кто: словарь ролей не переводит иначе то, что уже есть в наборах слов', () => {
  const roles = require('../src/data/roleWords.json');
  const terms = require('../src/utils/terms.js');
  for (const e of roles) {
    for (const ja of e.ja) {
      const hit = terms.entryOf(ja);
      if (!hit) continue;
      for (const lang of ['ru', 'de']) assert.ok(!e[lang] || e[lang] === hit.term[lang], `${ja}: ${lang} — «${e[lang]}» против набора «${hit.term[lang]}»`);
      assert.ok(!e.ru && !e.de, `${ja}: перевод — только из набора`);
    }
  }
});

test('кто есть кто: пол — по лицу (группа лиц из сцен — готовая; лист лиц — разметчик подменён, временный файл стёрт; у кого пол известен — не размечаем), «Перевести имена» пишет пол, не трогая made', async (t) => {
  const ID = 'People_Gender';
  const gallery = require('../src/services/gallery.js');
  const ownGender = require('../src/services/peopleGender.js');
  const { people, maps, writeMaps, db, tl } = await peopleRig(t, ID);
  maps[1].push(spellEv(40, [spellSay('Dana', 9, 'da', ['Actor1', 5]), spellSay('Eli', 9, 'el', ['Actor1', 6])]), spellEv(41, [spellSay('サラ', 9, 'sa')]));
  writeMaps();
  const w = await people.walkOf(ID);
  assert.deepStrictEqual(ownGender.genderOf(new Map([['1girl', 0.9], ['1boy', 0.1]])), 'f');
  assert.deepStrictEqual(ownGender.genderOf(new Map([['male_focus', 0.8]])), 'm');
  assert.strictEqual(ownGender.genderOf(new Map([['1girl', 0.7], ['1boy', 0.5]])), '');
  // Разметчик подменён: ячейка листа лиц Actor1#5 — девушка, #6 — парень; временный файл (рядом с игрой писать нельзя) стирается
  const seenFiles = [];
  // Свой разметчик поверх настоящего: в полном прогоне gallery.tags может быть ещё не подключён (setDependencies не звали)
  const realTags = gallery.tags;
  t.after(() => { gallery.tags = realTags; });
  gallery.tags = Object.assign(Object.create(realTags || require('../src/services/galleryTags.js')), { list: async () => ['1girl', '1boy'], unpack: (s) => s });
  ownGender.deps.rate = async (file, pre) => { seenFiles.push([path.dirname(file), fs.existsSync(file), pre]); return { tags: pre.includes('iw*1/4') ? [0, 230] : [1, 230], rating: [], luma: 100 }; };
  ownGender.deps.turn = (fn) => fn();
  t.after(() => { ownGender.deps.rate = null; ownGender.deps.turn = null; });
  const index = { builtAt: 1 };
  await ownGender.ensure(ID, w, index, async () => ({ items: [{ id: 'dana', cell: { sheet: Buffer.from('png'), i: 5 } }, { id: 'eli', cell: { sheet: Buffer.from('png'), i: 6 } }] }));
  assert.deepStrictEqual(Object.values(seenFiles.map((x) => x[0])).every((d) => d === path.join(gallery.mediaDir, ID)), true, 'временный файл — в _media игры');
  assert.deepStrictEqual(await ownGender.cached(ID, ownGender.keyOf(w, index)), { dana: 'f', eli: 'm' });
  assert.deepStrictEqual(fs.readdirSync(path.join(gallery.mediaDir, ID)).filter((f) => f.startsWith('gender-')), [], 'временные файлы стёрты');
  // «Перевести имена»: пол в data.namesGender, made не появляется
  const { base } = await fakeLLM(t, (body, user) => ({ content: { names: user.names.map((x) => ({ id: x.id, name: 'Sara', gender: 'f' })) } }));
  b2Key(t, 'sk-test0123456789abcdef');
  people.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  await people.namesStart(ID, 'en');
  const row = await db.get("SELECT data, engine, at FROM game_people WHERE game_id = ? AND lang = 'en'", [ID]);
  assert.deepStrictEqual([JSON.parse(row.data).namesGender, row.engine, row.at], [{ リラ: 'f', サラ: 'f' }, '', 0]);
  const v = await people.view(ID, null, 'de');
  assert.deepStrictEqual([personOf(v, 'サラ').gender, personOf(v, 'サラ').genderFrom, v.made], ['f', 'names', null], 'виден на другом языке, «Описать» остаётся «Описать»');
  void tl;
});

// Оглавление с гостями альбома для лент: g1 — три гостя с одним первым кадром, g2 — один кадр, g3 — склейка «@cg/…»
const stripIndex = (files3 = ['a.png', 'b.png']) => ({ scripts: 'scripts-1', builtAt: 7, albums: [
  { key: 'events/g1', kind: 'cg', script: true, ev: 'ce1', files: files3, scenes: [{ f: [0], t: 'Первая' }, { f: [0] }, { f: [0, 1], t: 'Третья' }] },
  { key: 'events/g2', kind: 'cg', script: true, ev: 'm4e1p0', files: ['c.png'] },
  { key: 'events/g3', kind: 'cg', script: true, ev: 'm9e9p0', files: ['@cg/abc'] },
] });

test('кто есть кто: лента — по одной сцене из каждого альбома, без повторов обложки и без чёрных кадров (замер); «@cg/» не меряем; счёт «N сцен» прежний; «Её страница» — все сцены, кадры и подписи', async (t) => {
  const ID = 'People_Strip';
  const gallery = require('../src/services/gallery.js');
  const strip = require('../src/services/peopleStrip.js');
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  gallery.cached.mock.mockImplementation(async () => stripIndex());
  whoCast(t, gallery, { scenes: { names: [['リラ', 5]], rows: { 'events/g1\n0': [0], 'events/g1\n1': [0], 'events/g1\n2': [0], 'events/g2\n0': [0], 'events/g3\n0': [0] }, lead: [], leadRows: {} } });
  void maps; void writeMaps;
  let v = await people.view(ID, null, 'en');
  const lira = personOf(v, 'リラ');
  assert.strictEqual(lira.scenes, 5, 'счёт прежний');
  // g1/1 — кадры повторяются (a.png уже была у первой плитки) — плитки нет; g1/2 берёт следующий кадр b.png
  assert.deepStrictEqual(lira.strip.map((x) => [x.k, x.c]), [['events/g1\n0', 'a.png'], ['events/g1\n2', 'b.png'], ['events/g2\n0', 'c.png'], ['events/g3\n0', '@cg/abc']]);
  // Чёрный кадр: замер есть — тёмный следующий; нет следующего — плитки нет; «@cg/» не меряется
  const w = await people.walkOf(ID);
  fs.mkdirSync(path.join(gallery.mediaDir, ID), { recursive: true });
  fs.writeFileSync(path.join(gallery.mediaDir, ID, 'people-strip.json'), JSON.stringify({ key: strip.keyOf(stripIndex(), w), tones: { 'c.png': [2, 1], '@cg/abc': [0, 0] } }));
  strip.forget(ID);
  v = await people.view(ID, null, 'en');
  assert.deepStrictEqual(personOf(v, 'リラ').strip.map((x) => x.k), ['events/g1\n0', 'events/g1\n2', 'events/g3\n0'], 'тёмный c.png — плитки нет, «@cg/» кадр берём как есть');
  // «Её страница»: все сцены, обложка без повторов, но сцены не пропускаются; кадры по порядку; названия — подписи
  const titles = { rowsOf: async () => [{ key: 'events/g1', n: 0, title: 'Первая' }, { key: 'events/g1', n: 2, title: 'Третья' }] };
  const page = await people.scenesView(ID, null, 'a2', { libraryScenes: titles });
  assert.deepStrictEqual([page.total, page.rows.length, page.rows[0].t, page.rows[1].t, typeof page.rows[0].f], [5, 5, 'Первая', undefined, 'boolean']);
  assert.deepStrictEqual(page.cg.map((c) => c.f), ['a.png', 'a.png', 'a.png', 'b.png', 'c.png', '@cg/abc']);
  assert.strictEqual(page.cg[3].k, 'events/g1\n2');
  await assert.rejects(people.scenesView(ID, null, 'a99', {}), (e) => e.status === 404);
  // «Сделать главным кадром»: кадр её сцены; чужой — 400; отмена; виден и в списке, и на странице, на всех языках
  assert.deepStrictEqual(await people.setMain(ID, 'ru', 'a2', { f: 'b.png', k: 'events/g1\n2' }), { main: { f: 'b.png', k: 'events/g1\n2' } });
  await assert.rejects(people.setMain(ID, 'ru', 'a2', { f: 'zzz.png', k: 'events/g1\n2' }), (e) => e.status === 400);
  await assert.rejects(people.setMain(ID, 'ru', 'a2', { f: 'c.png', k: 'events/g1\n2' }), (e) => e.status === 400, 'кадр не из этой сцены');
  assert.deepStrictEqual([(await people.scenesView(ID, null, 'a2', {})).main, personOf(await people.view(ID, null, 'de'), 'リラ').main], [{ f: 'b.png', k: 'events/g1\n2' }, { f: 'b.png', k: 'events/g1\n2' }]);
  // Галерею пересобрали, ключи сдвинулись: выбор остаётся — у её сцены с этим кадром (в базе он под прежним ключом)
  const moved = stripIndex();
  moved.albums[0].key = 'events/h1';
  gallery.cached.mock.mockImplementation(async () => moved);
  whoCast(t, gallery, { scenes: { names: [['リラ', 3]], rows: { 'events/h1\n0': [0], 'events/h1\n1': [0], 'events/h1\n2': [0] }, lead: [], leadRows: {} } });
  assert.deepStrictEqual([(await people.scenesView(ID, null, 'a2', {})).main, personOf(await people.view(ID, null, 'de'), 'リラ').main], [{ f: 'b.png', k: 'events/h1\n2' }, { f: 'b.png', k: 'events/h1\n2' }]);
  await people.setMain(ID, 'en', 'a2', null);
  assert.strictEqual((await people.scenesView(ID, null, 'a2', {})).main, undefined);
});

test('кто есть кто: «Её страница» — ev у строк для «Как открыть» (альбом события — со страницей, общее событие; у гостя альбома нет); «Впервые» — первое событие по сюжету, имя события-сцены не пишем, место по-русски из перевода карт игры (сырое экранное имя), seen по «Пути», первая реплика с переводом; «Где её встретить» — места по порядку, одно название — одно место; у человека без сцен — те же поля', async (t) => {
  const ID = 'People_Meet';
  const gallery = require('../src/services/gallery.js');
  const { people, maps, put, tl } = await peopleRig(t, ID);
  // Экранные имена карт: таверна в два этажа — перевод игры знает их целиком («白猫亭２階»), а не «白猫亭» без этажа (src)
  const shown = { 1: 'レンガ村', 2: '白猫亭２階', 4: 'ガロン洞窟', 5: '白猫亭３階' };
  maps[2].push({ id: 3, name: 'Stairs', pages: [{ list: [{ code: 201, indent: 0, parameters: [0, 5, 1, 1, 2, 0] }, { code: 0, indent: 0, parameters: [] }] }] });
  maps[5] = [{ id: 1, name: 'Room', pages: [{ list: [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'リラ'] }, { code: 401, indent: 0, parameters: ['上の部屋'] }, { code: 0, indent: 0, parameters: [] }] }] }];
  put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Tavern', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: 'Cave', order: 4 }, { id: 5, name: 'Tavern 3', order: 5 }]);
  for (const [n, events] of Object.entries(maps)) put(`Map${String(n).padStart(3, '0')}.json`, { displayName: shown[n] || '', events: [null, ...events] });
  const TR = { '白猫亭２階': 'Белый кот 2F', '白猫亭３階': 'Белый кот 3F', 'ZQX START A いらっしゃい': 'ZQX START A Добро пожаловать' };
  Object.assign(tl, { langOf: async () => 'ru', lookup: async (id, keys) => new Map(keys.filter((k) => TR[k]).map((k) => [k, TR[k]])) });
  const w = await people.walkOf(ID);
  assert.deepStrictEqual([w.v, w.maps[2].src, w.maps[2].raw, w.maps[5].src, w.maps[1].raw], [16, '白猫亭', '白猫亭２階', '白猫亭', undefined], 'raw — только если не совпадает с src');
  // Нора была в таверне и видела ночную сцену (общее событие 1, его зовёт пещера)
  let page = await people.scenesView(ID, PEOPLE_NORA, 'a2', { lang: 'ru' });
  assert.deepStrictEqual(page.rows.map((r) => [r.k, r.ev]), [['events/ce1\n0', 'ce1'], ['events/m4e1\n0', 'm4e1p0']], 'у альбома события — ev со страницей');
  const lira = personOf(await people.view(ID, PEOPLE_NORA, 'ru'), 'リラ');
  assert.deepStrictEqual(page.first, { map: 2, place: 'Белый кот', event: 'Bar', seen: true, line: { who: lira.name, text: 'ZQX START A Добро пожаловать' } });
  assert.deepStrictEqual(page.where, [{ map: 2, name: 'Белый кот', seen: true }, { map: 4, name: 'ガロン洞窟', seen: false }], 'третий этаж — то же место; пещера (и ночь, что зовёт пещера) — не была');
  assert.deepStrictEqual((await people.view(ID, PEOPLE_NORA, 'ru')).places.map((p) => p.name), ['レンガ村', 'Белый кот', 'ガロン洞窟'], 'раздел «Места» — по тому же правилу');
  // Не был нигде: те же места, seen нет
  page = await people.scenesView(ID, null, 'a2', { lang: 'ru' });
  assert.deepStrictEqual([page.first.seen, page.where.map((x) => x.seen)], [false, [false, false]]);
  // Имя события — название сцены галереи («Bar» у альбома): не пишем ни под замком, ни без
  (await gallery.cached(ID)).albums[0].title = 'Bar';
  page = await people.scenesView(ID, PEOPLE_NORA, 'a2', { lang: 'ru' });
  assert.deepStrictEqual([page.first.place, page.first.event], ['Белый кот', undefined]);
  // Без перевода игры на этот язык — реплика как в игре, места — как в игре
  page = await people.scenesView(ID, PEOPLE_NORA, 'a2', { lang: 'en' });
  assert.deepStrictEqual([page.first.place, page.first.line.text], ['白猫亭', 'ZQX START A いらっしゃい']);
  // Человек без сцен: rows пустые, «Впервые» и места — те же поля
  const man = w.people.find((p) => p.src === 'Man');
  page = await people.scenesView(ID, PEOPLE_NORA, man.id, { lang: 'ru' });
  assert.deepStrictEqual([page.rows, page.first.map, page.first.place, page.first.event, page.first.seen, page.first.line.text, page.where], [[], 1, 'レンガ村', 'Villager', false, 'Town line 1', [{ map: 1, name: 'レンガ村', seen: false }]]);
  // Гость альбома (вторая сцена альбома из двух) — своего события нет, ev нет
  const album = (await gallery.cached(ID)).albums[1];
  Object.assign(album, { files: undefined, scenes: [{ f: ['b.png'] }, { f: ['c.png'] }] });
  whoCast(t, gallery, { scenes: { names: [['リラ', 3]], rows: { 'events/ce1\n0': [0], 'events/m4e1\n0': [0], 'events/m4e1\n1': [0] } } });
  page = await people.scenesView(ID, PEOPLE_NORA, 'a2', { lang: 'ru' });
  assert.deepStrictEqual(page.rows.map((r) => [r.k, r.ev]), [['events/ce1\n0', 'ce1'], ['events/m4e1\n0', 'm4e1p0'], ['events/m4e1\n1', undefined]]);
  // У события первой реплики есть сцена галереи — «Смотреть с этой реплики»: сцена, где реплика в игре, найдена ли (Нора её не находила)
  (await gallery.cached(ID)).albums.push({ key: 'events/m2e1', kind: 'cg', script: true, ev: 'm2e1p0', files: ['e.png'] });
  page = await people.scenesView(ID, PEOPLE_NORA, 'a2', { lang: 'ru' });
  assert.deepStrictEqual(page.first.scene, { key: 'events/m2e1', ev: 'm2e1p0', n: 0, f: false, line: 'm2e1:1' });
  assert.deepStrictEqual((await people.scenesView(ID, PEOPLE_NORA, man.id, { lang: 'ru' })).first.scene, undefined, 'у события без сцены — нет');
  // «Как открыть» и «Дальше с ней» — те же названия мест, что «Где её встретить»: таверна по переводу игры, служебная карта без экранного
  // имени — не место (map: null), общее событие без карты — как было; условие — подписью читов, но не подписью сцены; без lang — как в игре
  put('System.json', { partyMembers: [1], startMapId: 1, variables: ['', '', '', '', '', '物語の進み具合'], switches: ['', 'シーン確認済'] });
  fs.mkdirSync(path.join(gallery.mediaDir, ID), { recursive: true });
  fs.writeFileSync(path.join(gallery.mediaDir, ID, 'cheat-names.json'), JSON.stringify({ v: 1, items: { v5: { src: '物語の進み具合', ru: { t: 'Сюжет Лиры', g: 'story' } }, s1: { src: 'シーン確認済', ru: { t: 'Сцена в кузнице пройдена', g: 'scene' } } } }));
  const answer = { sure: true, at: { map: 'Tavern', id: 2, event: 'Bar', how: 'talk', seen: true }, need: [
    { kind: 'var', id: 5, name: '物語の進み具合', want: 3, now: 1, where: [{ map: 'Back Room', id: 3, event: 'Note', seen: false }, { map: 'Debug Room', id: 3, event: 'Test', seen: false },
      { map: 'Tavern 3', id: 5, event: 'Room', seen: true }, { map: 'Tavern 3', id: 5, event: 'Room_2', seen: true }, { map: 'ガロン洞窟', id: 4, event: '見張り', seen: false }, { map: null, event: 'Сон' }] },
    { kind: 'sw', id: 1, name: 'シーン確認済', want: true, now: false, where: [] }, { kind: 'var', id: 6, name: '#6', want: 1, now: 0, where: [] }] };
  const shownU = await people.unlockShown(ID, answer, 'ru');
  const tavern = (await people.scenesView(ID, PEOPLE_NORA, 'a2', { lang: 'ru' })).where[0].name;
  assert.deepStrictEqual([shownU.at, shownU.need[0].where, shownU.need.map((n) => n.name)], [{ map: tavern, id: 2, event: 'Bar', how: 'talk', seen: true },
    [{ map: null, id: 3, event: 'Note', seen: false }, { map: 'Белый кот', id: 5, event: 'Room', seen: true }, { map: 'Белый кот', id: 5, event: null, seen: true }, { map: 'ガロン洞窟', id: 4, event: null, seen: false }, { map: null, event: 'Сон' }],
    ['Сюжет Лиры', 'シーン確認済', '#6']], 'карта без экранного имени — без названия, отладочная — прочь; «Room_2» и иероглифы без перевода — без имени события');
  assert.strictEqual(tavern, 'Белый кот');
  assert.strictEqual(await people.unlockShown(ID, answer, ''), answer, 'старое окно без lang — как было');
  // Подпись события у «Впервые» — только для человека: код редактора, слово движка, его же имя, иероглифы без перевода — без подписи;
  // нет ни места, ни подписи — только реплика
  const wm = await people.walkOf(ID);
  for (const [name, shown] of [['marta_waiting', undefined], ['AUTORUN', undefined], ['Autorun Lamp', undefined], ['Guard2', undefined], ['Man', undefined], ['ボド', undefined], ['Old Well', 'Old Well']]) {
    wm.maps[1].ev[1][0] = name;
    assert.strictEqual((await people.scenesView(ID, PEOPLE_NORA, man.id, { lang: 'ru' })).first.event, shown, name);
  }
  wm.maps[1].ev[1][0] = 'AUTORUN';
  wm.maps[1].src = '';
  const bare = (await people.scenesView(ID, PEOPLE_NORA, man.id, { lang: 'ru' })).first;
  assert.deepStrictEqual([bare.place, bare.event, bare.line.text], [undefined, undefined, 'Town line 1']);
  // Отладочная карта экранным именем («デバック b2», «Test Room») — не место: ни в «Где встретить», ни в «Впервые»; «Contest Hall» — место
  for (const [src, shown] of [['デバック b2', undefined], ['Test Room', undefined], ['Contest Hall', 'Contest Hall']]) {
    wm.maps[1].src = src;
    const got = await people.scenesView(ID, PEOPLE_NORA, man.id, { lang: 'ru' });
    assert.deepStrictEqual([got.first.place, got.where.map((x) => x.name)], [shown, shown ? [shown] : []], src);
  }
});

test('кто есть кто: кто говорит в событиях — встреченный, у кого там больше реплик, главный — только если больше никого; «Ранее в игре» — с кем был в последний заход: места и сцены «Пути», только встреченные, без главного героя', async (t) => {
  const ID = 'People_Recent';
  const { people } = await peopleRig(t, ID);
  const w = await people.walkOf(ID);
  const key = (src) => w.people.find((p) => p.src === src).id;
  const at = await people.speakersAt(ID, PEOPLE_NORA, ['m2e2', 'm4e1', 'm1e1', 'm1e3']);
  assert.deepStrictEqual(Object.fromEntries(at), { m2e2: 'a2', m4e1: key('ゴブリン'), m1e3: 'a1' }, 'm1e1 — Man, Нора его не встречала; в m1e3 говорит только герой; в m4e1 у гоблина реплик больше');
  assert.deepStrictEqual(Object.fromEntries(await people.speakersAt(ID, null, ['m2e2', 'm1e1'])), {}, 'владелец ничего не видел — никого');
  // Нора: таверна (Лира +1) и ночная сцена (Лира и гоблин +3); герой — сам игрок, Man — не встречен
  const recent = await people.recentOf(ID, PEOPLE_NORA, 'ru');
  assert.deepStrictEqual(recent.people.map((p) => p.src), ['リラ', 'ゴブリン']);
  assert.deepStrictEqual(Object.keys(recent.people[0]).sort(), ['face', 'gender', 'id', 'name', 'src']);
  assert.deepStrictEqual([recent.people[0].id, recent.people[0].face], ['a2', { f: 'Actor1', i: 1, c: 4, r: 2 }]);
  assert.deepStrictEqual(await people.recentOf(ID, null, 'ru'), { people: [] }, '«Путь» пуст — никого');
  // «Спросить игру»: имя-источник ведёт к человеку (pid) — только у встреченного, ссылка на невстреченного выдала бы его
  const ask = require('../src/services/ask.js');
  assert.strictEqual(ask.sourceOf({ kind: 'person', ref: 'p:a2', seen: true, text: 'Лира' }, 1).pid, 'a2');
  assert.strictEqual('pid' in ask.sourceOf({ kind: 'person', ref: 'p:a3', seen: false, text: 'Ведьма' }, 2), false);
  assert.strictEqual('pid' in ask.sourceOf({ kind: 'lines', ref: 'p:a2', seen: true, text: '…' }, 3), false, 'не человек — без ссылки');
});

test('кто есть кто: «Дальше с ней» и золотая точка — ближайшая ненайденная сцена по порядку галереи, спрятанные теги не в счёт; сейва нет — точек нет без разбора игры; разбор не собран — pending и сборка фоном; точка — только когда по сейву условие выполнено, у встреченных; у мест — id и seen по «Пути»; игра получает ready из готового', async (t) => {
  const ID = 'People_Ready';
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  const hints = require('../src/services/gameHints.js');
  const hidden = require('../src/services/hidden.js');
  const { createJournal } = require('../src/utils/journal.js');
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  sceneUnlock.forget(ID);
  t.after(() => sceneUnlock.forget(ID));
  // Баня в пещере ждёт «число 5 от 3»; растит его Villager в городе. Поцелуй в таверне и колодец Man в городе — без условий
  maps[4].push({ id: 3, name: 'Bath', pages: [{ conditions: { variableValid: true, variableId: 5, variableValue: 3 }, trigger: 0,
    list: [{ code: 101, indent: 0, parameters: ['Actor1', 1, 0, 2, 'リラ'] }, { code: 401, indent: 0, parameters: ['ZQX bath'] }, { code: 0, indent: 0, parameters: [] }] }] });
  maps[2].push({ id: 3, name: 'Kiss', pages: [{ trigger: 0, list: [{ code: 101, indent: 0, parameters: ['Actor1', 1, 0, 2, 'リラ'] }, { code: 401, indent: 0, parameters: ['ZQX kiss'] }, { code: 0, indent: 0, parameters: [] }] }] });
  maps[1].push({ id: 4, name: 'Well', pages: [{ trigger: 0, list: [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'Man A'] }, { code: 401, indent: 0, parameters: ['ZQX well'] }, { code: 0, indent: 0, parameters: [] }] }] });
  maps[1][0].pages[0].list.unshift({ code: 122, indent: 0, parameters: [5, 5, 1, 0, 1] });
  writeMaps();
  (await gallery.cached(ID)).albums.push({ key: 'events/m4e3', kind: 'cg', script: true, ev: 'm4e3p0', files: ['d.png'] },
    { key: 'events/m2e3', kind: 'cg', script: true, ev: 'm2e3p0', files: ['e.png'] }, { key: 'events/m1e4', kind: 'cg', script: true, ev: 'm1e4p0', files: ['f.png'] });
  whoCast(t, gallery, { scenes: { names: [['リラ', 4], ['ゴブリン', 1], ['Man', 1]], rows: { 'events/ce1\n0': [0], 'events/m4e1\n0': [0, 1], 'events/m4e3\n0': [0], 'events/m2e3\n0': [0], 'events/m1e4\n0': [2] } } });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'people-ready-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const nora = createJournal(path.join(root, 'j-nora'));
  for (const e of [{ kind: 'map', label: 'Tavern', mapId: 2 }, { kind: 'scene', label: 'Night', key: 'ce:1' }, { kind: 'scene', label: 'Goblins', key: '4:1:9' }]) await nora.add(ID, e);
  const owner = createJournal(path.join(root, 'j-owner'));
  const who = (person) => (person?.id === PEOPLE_NORA.id ? 'nora' : 'owner');
  personStores.storesFor.mock.mockImplementation((person) => ({ journal: who(person) === 'nora' ? nora : owner, root: path.join(root, who(person)) }));
  const slot = (vars) => {
    fs.mkdirSync(path.join(root, 'nora', ID), { recursive: true });
    fs.writeFileSync(path.join(root, 'nora', ID, 'file1.json'), JSON.stringify({ party: { _actors: [1], _items: {} }, actors: { _data: [] }, selfSwitches: { _data: {} }, switches: { _data: [] }, variables: { _data: vars }, map: { _mapId: 2 } }));
  };
  // Сейва нет — точек нет, и разбор условий (чтение всех карт) ради пустого ответа не строится
  assert.deepStrictEqual(await people.readyOf(ID, PEOPLE_NORA), { ready: {} });
  assert.strictEqual(await sceneUnlock.isReady(ID), false, 'без сейва разбор не запускали');
  // Сейв есть, разбор ещё не собран: ответ сразу, сборка — фоном
  slot([null, 0, 0, 0, 0, 1]);
  assert.deepStrictEqual(await people.readyOf(ID, PEOPLE_NORA), { pending: true });
  await sceneUnlock.indexOf(ID);
  assert.strictEqual(await sceneUnlock.isReady(ID), true);
  // Ночь и гоблины найдены — ближайшая её ненайденная — баня: число 5 = 1 — ещё закрыта, = 30 — открывается; у гоблина ненайденных нет.
  // Колодец Man открывается без условий, но Man не встречен (в городе Нора не была) — точки нет
  assert.deepStrictEqual(await people.readyOf(ID, PEOPLE_NORA), { ready: {} });
  slot([null, 0, 0, 0, 0, 30]);
  assert.deepStrictEqual(await people.readyOf(ID, PEOPLE_NORA), { ready: { a2: 'm4e3p0' } });
  assert.deepStrictEqual(people.readyPeek(ID, PEOPLE_NORA), { a2: 'm4e3p0' }, 'готовое — без ожидания');
  assert.deepStrictEqual(await people.readyOf(ID, null), { ready: {} }, 'у владельца ни сейва, ни «Пути»');
  // «Дальше с ней»: место сцены — в пещере, где Нора была (карта найденной сцены); условие ставят в городе — там не была
  assert.deepStrictEqual(await people.nextOf(ID, PEOPLE_NORA, 'a2'), { ev: 'm4e3p0', sure: true, at: { map: 'Cave', id: 4, event: 'Bath', how: 'talk', seen: true },
    need: [{ kind: 'var', id: 5, name: '#5', want: 3, now: 30, where: [{ map: 'Town', event: 'Villager', id: 1, seen: false }] }] });
  const w = await people.walkOf(ID);
  assert.deepStrictEqual(await people.nextOf(ID, PEOPLE_NORA, w.people.find((p) => p.src === 'ゴブリン').id), { none: true });
  await assert.rejects(people.nextOf(ID, PEOPLE_NORA, 'a99'), (e) => e.status === 404);
  // У владельца ничего не найдено: ближайшая — ночь (общее событие без условий)
  assert.deepStrictEqual((await people.nextOf(ID, null, 'a2')).ev, 'ce1');
  // Баня спрятана тегом («Не показывать → Убирать»): ни точки, ни «Дальше с ней» ради неё — следующая, поцелуй в таверне. «Размывать» — баня в счёте
  const mine = { mode: 'hide', match: { size: 1 }, hide: ['bath'], veil: [] };
  t.mock.method(hidden, 'forPerson', async () => mine);
  t.mock.method(hidden, 'scenesOf', async () => new Map([['events/m4e3\n0', 'bath']]));
  assert.deepStrictEqual(await people.readyOf(ID, PEOPLE_NORA), { ready: { a2: 'm2e3p0' } });
  assert.strictEqual((await people.nextOf(ID, PEOPLE_NORA, 'a2')).ev, 'm2e3p0');
  Object.assign(mine, { mode: 'blur', hide: [], veil: ['bath'] });
  assert.deepStrictEqual(await people.readyOf(ID, PEOPLE_NORA), { ready: { a2: 'm4e3p0' } });
  // Игра: поля для окна имени и карточки, ready — из посчитанного
  const g = await hints.people(PEOPLE_NORA.id, ID, 'ru');
  const lira = g.people.find((p) => p.src === 'リラ');
  assert.deepStrictEqual([lira.ready, lira.group, lira.spell, lira.at, lira.met], [true, 'scenes', ['リラ'], ['m2e1', 'm2e2', 'm2e3', 'm4e1', 'm4e3'], true]);
  const man = g.people.find((p) => p.src === 'Man');
  assert.deepStrictEqual([g.people.find((p) => p.src === 'ゴブリン').ready, man.ready, man.met], [undefined, undefined, false]);
  assert.strictEqual((await hints.personNext(PEOPLE_NORA.id, ID, 'a2')).ev, 'm4e3p0');
  // Расчёт, что игра запустила фоном, — до конца теста
  await people.readyOf(ID, PEOPLE_NORA);
});

test('кто есть кто: «Её числа» — числа персонажа с её именем: целым словом от 3 букв, иероглифы — имя внутри и остаток тоже число; служебные слова, короткие имена и ничья — общие; подпись — из подписей читов, название — на языке интерфейса', async (t) => {
  const heroine = require('../src/utils/heroineStats.js');
  const vars = new Map([[1, 'Affection (Sumire)'], [2, 'Ysolde Trust'], [3, 'Cam Left X Affection'], [4, 'Horse 3 Affection'], [5, 'リラの好感度'], [6, 'Al Affection'], [7, 'Mia Affection'], [8, 'リラックス度'], [9, 'Affection'], [10, 'Sumirekawa Affection'], [11, '米洛山洞探索']]);
  const bound = heroine.bindStats(vars, [{ id: 'a1', names: ['Sumire'] }, { id: 'a2', names: ['Ysolde Ashfield', 'Ysolde'] }, { id: 'a3', names: ['リラ'] }, { id: 'a4', names: ['Al'] },
    { id: 'a5', names: ['Mia'] }, { id: 'a6', names: ['Mia'] }, { id: 'a7', names: ['Cam'] }, { id: 'a8', names: ['Horse'] }, { id: 'a9', names: ['米洛'] }]);
  assert.deepStrictEqual(Object.fromEntries([...bound].map(([k, list]) => [k, list.map((x) => x.v)])), { a1: [1], a2: [2], a3: [5] },
    'Cam/Horse — служебные слова; Al — две буквы; Mia — у двоих; «リラックス度» — не Лира; Sumirekawa — не Sumire; «米洛山洞探索» — пещера, остаток не начинается со слова числа');
  // Симпатия, дружба, любовь: слова в общем коде, названия переменных — какие бывают в играх; служебные и «любимое» — нет
  for (const [name, want] of [['Doran Affection', true], ['Friendship level_Kaho', true], ['chiaki_masato_love', true], ['favourability', true], ['◆Favorabiility', true],
    ['ニナ好感度', true], ['[友好度]ランタン屋', true], ['铁匠长老好感变量', true], ['爱情度', true], ['合計Affection（ﾆｰﾅ）', true], ['Trust', true],
    ['Favorite Old Man', false], ['Love Letter', false], ['love potion', false], ['Affection上昇値3', false], ['好感度加算量', false], ['好感度判定用：高', false],
    ['Friend count', false], ['可爱发饰', false], ['絆創膏記', false], ['Disliked Old Man', false], ['好きなタイプ', false]]) assert.strictEqual(heroine.isLove(name), want, name);
  const love = heroine.bindStats(new Map([[1, 'Doran Affection'], [2, 'chiaki_masato_love'], [3, 'Favorite Old Man'], [4, 'Duke (Ysolde) Trust'], [5, '铁匠长老的好感'], [6, 'Friendship_Riesel'], [7, 'Man Trust']]),
    [{ id: 'k', names: ['Doran'] }, { id: 'a', names: ['Chiaki'] }, { id: 't', names: ['Masato'] }, { id: 'm', names: ['Man at the Gate', 'Man'] }, { id: 'd', names: ['Duke'] },
      { id: 'e', names: ['Ysolde'] }, { id: 'n', names: ['铁匠长老'] }, { id: 's', names: ['Riesel'] }]);
  assert.deepStrictEqual(Object.fromEntries([...love].map(([k, list]) => [k, list.map((x) => x.v)])), { k: [1], n: [5], s: [6] },
    'два человека в названии (Chiaki и Masato, Duke и Ysolde) — число общее; «Man» — роль, не имя; «的» и «の» перед словом симпатии не мешают');
  // MAX_KEPT 30: числа героини не отрезаются десятью «самыми менявшимися»
  const values = Array.from({ length: 35 }, (_, i) => ({ id: i + 1, name: `Money ${i + 1}`, value: i }));
  assert.strictEqual(heroine.progressStats([{ playtime: 1, values }]).length, 30);
  const nested = heroine.bindStats(new Map([[1, 'Anna Smith Love'], [2, "Lise's Mother Trust"]]),
    [{ id: 'as', names: ['Anna Smith', 'Anna'] }, { id: 'an', names: ['Anna'] }, { id: 'rm', names: ["Lise's Mother"] }, { id: 'r', names: ['Lise'] }]);
  assert.deepStrictEqual(Object.fromEntries([...nested].map(([k, list]) => [k, list.map((x) => x.v)])), { as: [1], rm: [2] },
    'имя внутри имени другого («Anna» в «Anna Smith», «Lise» в «Lise\'s Mother») — не второй человек, число идёт тому, чьё имя шире');
  const nested2 = heroine.bindStats(new Map([[1, 'Anna Smith Love']]), [{ id: 'as', names: ['Anna Smith', 'Anna'] }]);
  assert.deepStrictEqual([...nested2.keys()], ['as'], 'полное имя и его первое слово — один человек');
  // Симпатия — только для людей: без { love: true } её нет в списке («Моя игра», моменты), с ним — есть и помечена love
  const lg = fs.mkdtempSync(path.join(os.tmpdir(), 'love-games-'));
  t.after(() => fs.rmSync(lg, { recursive: true, force: true }));
  fs.mkdirSync(path.join(lg, 'LoveG', 'data'), { recursive: true });
  fs.writeFileSync(path.join(lg, 'LoveG', 'data', 'System.json'), JSON.stringify({ variables: ['', 'Money', 'Doran Affection', 'favourability'] }));
  assert.deepStrictEqual([...await heroine.statNames('LoveG', lg)], [[1, 'Money']]);
  assert.deepStrictEqual([...await heroine.statNames('LoveG', lg, { love: true })].map(([i]) => i), [1, 2, 3]);
  assert.deepStrictEqual(heroine.progressStats([{ playtime: 1, values: [{ id: 1, name: 'Money', value: 5 }, { id: 2, name: 'Doran Affection', value: 9 }] }]).map((x) => [x.name, !!x.love]),
    [['Money', false], ['Doran Affection', true]]);
  // Во вкладке и в игре: по System.json игры, подпись чит-меню и название на языке интерфейса
  const ID = 'People_Stats';
  const gallery = require('../src/services/gallery.js');
  const { people, put } = await peopleRig(t, ID);
  put('System.json', { partyMembers: [1], startMapId: 1, variables: ['', 'リラのお金', 'Hero Money X', 'お金'] });
  fs.mkdirSync(path.join(gallery.mediaDir, ID), { recursive: true });
  fs.writeFileSync(path.join(gallery.mediaDir, ID, 'cheat-names.json'), JSON.stringify({ v: 1, items: { v1: { src: 'リラのお金', ru: { t: 'Деньги Лиры', g: 'stat' } } } }));
  const v = await people.view(ID, null, 'ru');
  const st = personOf(v, 'リラ').stats;
  assert.deepStrictEqual(st.map((x) => [x.v, x.name, x.label]), [[1, 'リラのお金', 'Деньги Лиры']]);
  assert.ok(st[0].tr?.en, `название на языке интерфейса: ${JSON.stringify(st[0].tr)}`);
  assert.deepStrictEqual([personOf(v, 'Hero').stats, personOf(v, 'Man').stats], [undefined, undefined], '«Hero Money X» — служебное X; «お金» без имени — общее');
  const g = await require('../src/services/gameHints.js').people('owner', ID, 'ru');
  assert.deepStrictEqual(g.people.find((p) => p.src === 'リラ').stats.map((x) => [x.v, x.name, x.label]), [[1, 'リラのお金', 'Деньги Лиры']], 'игре — те же числа, значения она берёт сама');
});

test('кто есть кто: «встречен» и «Дальше по сюжету» — по увиденному человеком (seenEntries, иначе «Путь»): предложение открыто, если он видел места всех его реплик; правка владельца без s; «она же» с s — по местам формы', async (t) => {
  const ID = 'People_Seen';
  const personStores = require('../src/utils/personStores.js');
  const { people, maps, writeMaps, db } = await peopleRig(t, ID);
  maps[1].push(spellEv(40, [spellSay('Kain', 10, 'en', ['Actor1', 4]), spellSay("Kain's thoughts", 9, 'th')]));
  writeMaps();
  const h = (await people.walkOf(ID)).people.find((p) => p.src === 'リラ').h;
  await db.run("INSERT INTO game_people (game_id, lang, data, at) VALUES (?, 'en', ?, 1)", [ID, JSON.stringify({ people: { a2: { h, short: 1, role: 'maid', start: [{ t: 'Lira serves in the tavern.', r: [0] }], full: [{ t: 'Later she walks through the town.', r: [1] }, { t: 'Both places.', r: [0, 1] }], refs: [{ p: 'm2e2', k: 1 }, { p: 'm1e1', k: 1 }] } } })]);
  let list = [];
  let entries;
  t.mock.method(personStores, 'storesFor', () => ({ journal: { list: async () => list, ...(entries ? { seenEntries: async () => entries } : {}) } }));
  // Без seenEntries — по «Пути»: был в таверне (карта 2)
  // Выбор в «Пути» — игра начата всерьёз (runs.startedOf): одна карта — короткий запуск, не начало
  list = [{ kind: 'map', label: 'Tavern', mapId: 2 }, { kind: 'choice', label: 'Q', answer: 'A' }];
  let v = await people.view(ID, null, 'en');
  let lira = personOf(v, 'リラ');
  assert.deepStrictEqual([v.started, lira.met, lira.start[0].s, lira.full.map((f) => f.s)], [true, true, 1, [undefined, undefined]], 'город (карту 1) он не видел');
  assert.strictEqual(personOf(v, 'Kain').aka[0].s, undefined, 'карту 1 не видел — формы не видел');
  // С seenEntries (увиденное за все прохождения): город виден — предложения открыты; первая запись — start
  entries = [{ kind: 'start' }, { kind: 'map', label: 'Tavern', mapId: 2 }, { kind: 'map', label: 'Town', mapId: 1 }, { kind: 'choice', label: 'Q', answer: 'A' }];
  v = await people.view(ID, null, 'en');
  lira = personOf(v, 'リラ');
  assert.deepStrictEqual([lira.full.map((f) => f.s), personOf(v, 'Kain').aka[0].s], [[1, 1], 1]);
  // Только start без карт: игра начата, но ничего не видел
  entries = [{ kind: 'start' }, { kind: 'choice', label: 'Q', answer: 'A' }];
  v = await people.view(ID, null, 'en');
  assert.deepStrictEqual([v.started, personOf(v, 'リラ').start[0].s], [true, undefined]);
  // Короткий запуск (старт и пара карт) игрой не считается: замок открыт
  entries = [{ kind: 'start' }, { kind: 'map', label: 'Tavern', mapId: 2 }];
  assert.strictEqual((await people.view(ID, null, 'en')).started, false);
  entries = [];
  assert.strictEqual((await people.view(ID, null, 'en')).started, false, 'не начата — ничего не видно, замка нет');
  // Правка владельца — без ссылок, без s
  await people.edit(ID, 'en', 'a2', { full: 'Owner text' });
  entries = [{ kind: 'start' }, { kind: 'map', label: 'Tavern', mapId: 2 }];
  assert.deepStrictEqual(personOf(await people.view(ID, null, 'en'), 'リラ').full, [{ t: 'Owner text', r: [] }]);
});

test('кто есть кто: профиль героя из игры — по сырым строкам Actors.json (переводимая игра), коды \\N[n] — показанными именами; не успел перевод — оригинал без ожидания; описание сделанное нейросетью — если перевода нет', async (t) => {
  const ID = 'People_Profile';
  const { people, put, tl, db } = await peopleRig(t, ID);
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '勇者' },
    { id: 2, name: 'リラ', faceName: 'Actor1', faceIndex: 1, profile: '酒場の娘。\n\\N[1]の友達', nickname: '看板娘' }]);
  tl.langOf = async () => 'ru';
  const asked = [];
  tl.lookup = async (id, keys) => { asked.push(keys); return new Map(keys.map((k) => [k, { '看板娘': 'Лицо таверны', '酒場の娘。\n\\N[1]の友達': 'Дочь трактирщика.\nДруг: \\N[1]' }[k]]).filter(([, v]) => v)); };
  people.forget(ID);
  let p = personOf(await people.view(ID, null, 'ru'), 'リラ');
  // Перевод строки в описании героя остаётся строкой (окно — white-space: pre-line), а не слипается: «酒場の娘。Heroの友達»
  assert.deepStrictEqual([p.profile, p.profileFrom, p.profileSrc], ['Лицо таверны — Дочь трактирщика.\nДруг: Hero', 'tr', '看板娘 — 酒場の娘。\nHeroの友達'], 'сырую строку с переводом строки ищем как в файле; \\N[1] — имя героя');
  assert.ok(asked.some((k) => k.includes('酒場の娘。\n\\N[1]の友達')));
  // Строки всех людей — одним запросом (а не по человеку, с ожиданием у каждого)
  const profileCalls = asked.filter((k) => k.includes('看板娘') || k.includes('勇者'));
  assert.deepStrictEqual([profileCalls.length, profileCalls[0].includes('看板娘') && profileCalls[0].includes('勇者')], [1, true]);
  // Перевод не успел: оригинал без ожидания, следующий источник — описание нейросети
  tl.lookup = () => new Promise(() => {});
  people.deps.lookupMs = 20;
  t.after(() => { people.deps.lookupMs = 4000; });
  const t0 = Date.now();
  p = personOf(await people.view(ID, null, 'ru'), 'リラ');
  assert.ok(Date.now() - t0 < 2000);
  assert.deepStrictEqual([p.profileFrom, p.profile], ['', '看板娘 — 酒場の娘。\nHeroの友達']);
  const h = (await people.walkOf(ID)).people.find((x) => x.src === 'リラ').h;
  await db.run("INSERT INTO game_people (game_id, lang, data, at) VALUES (?, 'ru', ?, 1)", [ID, JSON.stringify({ people: { a2: { h, profile: 'Дочь трактирщика.', start: [], full: [], refs: [] } } })]);
  p = personOf(await people.view(ID, null, 'ru'), 'リラ');
  assert.deepStrictEqual([p.profileFrom, p.profile], ['llm', 'Дочь трактирщика.']);
});

test('кто есть кто: «Путь» пуст — встреченные по последнему сейву: отряд из сейва и те, у чьих событий включён собственный переключатель; событие сцены и найденные сцены по сейву не в счёт; «Путь» есть — сейв не читаем', async (t) => {
  const ID = 'People_SaveMet';
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  const { people } = await peopleRig(t, ID);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'people-save-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const nora = createJournal(path.join(root, 'j-nora'));
  await nora.add(ID, { kind: 'map', label: 'Tavern', mapId: 2 });
  await nora.add(ID, { kind: 'choice', label: 'Q', answer: 'A' });
  const owner = createJournal(path.join(root, 'j-owner'));
  const who = (person) => (person?.id === PEOPLE_NORA.id ? 'nora' : 'owner');
  personStores.storesFor.mock.mockImplementation((person) => ({ journal: who(person) === 'nora' ? nora : owner, root: path.join(root, who(person)) }));
  const slot = (name, data) => { fs.mkdirSync(path.join(root, name, ID), { recursive: true }); fs.writeFileSync(path.join(root, name, ID, 'file1.json'), JSON.stringify(data)); };
  const met = (v) => Object.fromEntries(v.people.map((p) => [p.src, p.met]));
  // Сейва нет: встречен только отряд с начала
  assert.deepStrictEqual(met(await people.view(ID, null, 'ru')), { Hero: true, Man: false, ゴブリン: false, リラ: false });
  // Сейв: Лира в отряде, у события Man A (карта 1, событие 1) свой переключатель включён; у сцены с гоблином (m4e1) — тоже, но событие
  // сцены по сейву не встречает: галерея прячет её по «Пути»
  const save = { party: { _actors: [1, 2], _items: {} }, actors: { _data: [null, { _name: 'Hero', _level: 1 }, { _name: 'リラ', _level: 1 }] },
    selfSwitches: { _data: { '1,1,A': true, '4,1,A': true } }, switches: { _data: [] }, variables: { _data: [] }, map: { _mapId: 1 } };
  slot('owner', save);
  const mine = await people.view(ID, null, 'ru');
  assert.deepStrictEqual(met(mine), { Hero: true, Man: true, ゴブリン: false, リラ: true });
  assert.deepStrictEqual([mine.started, personOf(mine, 'リラ').found], [false, 0], 'игра по-прежнему не начата (замок открыт), найденных сцен по сейву нет');
  // «Путь» есть — он главнее: тот же сейв у Норы, но Man она не встречала
  slot('nora', save);
  assert.deepStrictEqual(met(await people.view(ID, PEOPLE_NORA, 'ru')), { Hero: true, Man: false, ゴブリン: false, リラ: true });
});

test('кто есть кто: пустая (прозрачная) клетка листа лиц — не лицо: тот, кто говорит с ней, остаётся без лица (картинка или бюст), у соседней клетки лицо есть; лист, что не прочитался, лица не теряет', async (t) => {
  const ID = 'People_BlankFace';
  const { spawnSync } = require('child_process');
  const { people, maps, writeMaps, game } = await peopleRig(t, ID);
  // Лист 576×288 (4×2): закрашена только первая клетка, остальные прозрачные
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black@0.0:s=576x288,format=rgba', '-f', 'lavfi', '-i', 'color=c=red:s=144x144,format=rgba',
    '-filter_complex', '[0][1]overlay=0:0:format=auto,format=rgba', '-frames:v', '1', path.join(game, 'img', 'faces', 'Blank.png')]);
  assert.strictEqual(made.status, 0, String(made.stderr));
  maps[1].push(spellEv(50, [spellSay('Ann', 8, 'ann', ['Blank', 1])]), spellEv(51, [spellSay('Bea', 8, 'bea', ['Blank', 0])]));
  writeMaps();
  const v = await people.view(ID, null, 'en');
  assert.strictEqual(personOf(v, 'Ann').face, null, 'клетка 1 пустая — не лицо');
  assert.deepStrictEqual(personOf(v, 'Bea').face, { f: 'Blank', i: 0, c: 4, r: 2 });
  // Actor1 — только заголовок PNG, ffmpeg его не читает: лица как были
  assert.deepStrictEqual(personOf(v, 'リラ').face, { f: 'Actor1', i: 1, c: 4, r: 2 });
});

test('кто есть кто: одно имя кириллицей и латиницей — один человек, если одно написание — герой Actors.json и они не говорят друг с другом (Лорена/Lorena, Синноске/Shinnosuke); в одном разговоре (Мари/Mary) или оба не герои (Бассани/Bassani) — двое', async (t) => {
  const ID = 'People_Cyr';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 2, name: 'リラ', faceName: 'Actor1', faceIndex: 1, profile: '酒場の娘。', nickname: '看板娘' },
    { id: 3, name: 'Harold', faceName: 'Actor1', faceIndex: 2, profile: '', nickname: '' },
    { id: 4, name: 'Лорена', faceName: '', faceIndex: 0, profile: '', nickname: '' }, { id: 5, name: 'Синноске', faceName: '', faceIndex: 0, profile: '', nickname: '' },
    { id: 6, name: 'Мари', faceName: '', faceIndex: 0, profile: '', nickname: '' }]);
  // Перевод на русский, часть карт осталась на английском: Лорена говорит на карте 1, Lorena — на карте 4, вместе не говорят
  maps[1].push(spellEv(60, [spellSay('Лорена', 10, 'ru')]), spellEv(62, [spellSay('Синноске', 9, 'ru')]),
    spellEv(64, Array.from({ length: 8 }, (_, k) => [...spellSay('Мари', 1, `m${k}`), ...spellSay('Mary', 1, `y${k}`)])), spellEv(65, [spellSay('Бассани', 9, 'ru')]));
  maps[4].push(spellEv(61, [spellSay('Lorena', 12, 'en')]), spellEv(63, [spellSay('Shinnosuke', 9, 'en')]), spellEv(66, [spellSay('Bassani', 9, 'en')]));
  // «Синноске» и «Shinnosuke» — вариант романизации (u между согласными): склеены, только если есть общая карта (событие 67, не то же, где говорит Синноске)
  maps[1].push(spellEv(67, [spellSay('Shinnosuke', 2, 'en2')]));
  writeMaps();
  const v = await people.view(ID, null, 'ru');
  const srcs = v.people.map((p) => p.src);
  for (const x of ['Лорена', 'Синноске', 'Мари', 'Mary', 'Бассани', 'Bassani']) assert.ok(srcs.includes(x), `${x}: ${srcs}`);
  for (const x of ['Lorena', 'Shinnosuke']) assert.ok(!srcs.includes(x), `${x} склеен с кириллицей: ${srcs}`);
  const w = await people.walkOf(ID);
  const lorena = w.people.find((p) => p.src === 'Лорена');
  assert.deepStrictEqual([lorena.id, lorena.alts, lorena.msgs], ['a4', ['Lorena'], 22], 'остаётся герой Actors.json, латиница — его написание');
  assert.strictEqual(w.variants.Lorena, 'a4', 'сцены с «Lorena» в ряду «Кто в сцене» — её');
  // Отпечаток описания — по своим появлениям: остаток перевода оплаченное не «устаревает»
  const alone = (await people.walkOf(ID)).people.find((p) => p.src === 'Лорена').h;
  maps[4].pop(); maps[4].pop(); maps[4].pop();
  writeMaps();
  put('System.json', { partyMembers: [1], startMapId: 1, mark: 'no-latin' });
  assert.strictEqual((await people.walkOf(ID)).people.find((p) => p.src === 'Лорена').h, alone);
});

test('кто есть кто: прозвище из второй записи героя с тем же именем — облик («она же», под замком не видно), а не «Из игры»; вторая запись без прозвища и первая с прозвищем — как раньше; отпечаток описания прежний', async (t) => {
  const ID = 'People_Looks';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  const actors = (looks) => [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 2, name: 'リラ', faceName: 'Actor1', faceIndex: 1, profile: '酒場の娘。', nickname: '看板娘' },
    { id: 3, name: 'Harold', faceName: 'Actor1', faceIndex: 2, profile: '', nickname: '' },
    { id: 4, name: 'Greta', faceName: '', faceIndex: 0, profile: '', nickname: '' }, { id: 5, name: 'Greta (Young Girl)', faceName: '', faceIndex: 0, profile: '', nickname: '' },
    { id: 6, name: 'Greta', faceName: '', faceIndex: 0, profile: looks ? 'Later.' : '', nickname: looks ? 'Alt Look' : '' },
    // Не облики: повтор облика, повтор прозвища первой записи (Jun — «Head of the Minase Family» четырежды), пометка автора у героев с
    // разными именами («Support» в Clockwork Vale), само имя второй записи («Житель B» у «Жителя A»)
    { id: 7, name: 'Greta', faceName: '', faceIndex: 0, profile: '', nickname: 'Alt Look' }, { id: 8, name: 'Greta', faceName: '', faceIndex: 0, profile: '', nickname: 'Support' },
    { id: 9, name: 'Harold', faceName: '', faceIndex: 0, profile: '', nickname: 'Support' }, { id: 10, name: 'リラ', faceName: '', faceIndex: 0, profile: '', nickname: '看板娘' },
    { id: 11, name: 'Villager A', faceName: '', faceIndex: 0, profile: '', nickname: 'Villager A' }, { id: 12, name: 'Villager B', faceName: '', faceIndex: 0, profile: '', nickname: 'Villager B' }];
  put('Actors.json', actors(true));
  maps[1].push(spellEv(70, [spellSay('Greta', 8, 'ray')]), spellEv(71, [spellSay('Villager A', 8, 'va')]), spellEv(72, [spellSay('Harold', 8, 'hd')]));
  writeMaps();
  const v = await people.view(ID, null, 'en');
  const ray = personOf(v, 'Greta');
  assert.strictEqual(ray.profile, '', 'прозвище облика и пометка следующей записи — не «Из игры»');
  assert.deepStrictEqual(ray.aka.map((a) => [a.src, a.how, !!a.s]), [['Alt Look', 'form', false]], 'облик — форма без своего места: под замком скрыт; повтор и пометка — не облик');
  assert.strictEqual(personOf(v, 'リラ').profile, '看板娘 — 酒場の娘。', 'первая запись с прозвищем — «Из игры», как была');
  assert.ok(!personOf(v, 'リラ').aka, 'то же прозвище во второй записи — не облик');
  assert.ok(!personOf(v, 'Harold').aka && personOf(v, 'Harold').profile === '', 'пометка у героев с разными именами — ни облик, ни «Из игры»');
  assert.ok(!personOf(v, 'Villager A').aka, 'само имя второй записи («Villager B» у «Villager A») — не облик');
  // Отпечаток описания считается, как до обликов: у оплаченного описания Greta не «устарело»
  const { createHash } = require('crypto');
  const w = await people.walkOf(ID);
  const p = w.people.find((x) => x.src === 'Greta');
  assert.strictEqual(p.h, createHash('sha1').update(JSON.stringify([4, 'Greta', 'Later.', 'Alt Look', p.apps])).digest('hex').slice(0, 16));
});

test('кто есть кто: подпись плитки «Её страницы», которая на деле имя файла или номер («3-s2 CG04ブタバケツ», «１－１», «③－５», «S-宿-前夜»), не показывается, пока сцену не назвали; слова, слово с номером, порядковые и счёт («肩揉み２», «4th Night», «3F», «2回目») — показываются', async (t) => {
  const ID = 'People_RawCaps';
  const gallery = require('../src/services/gallery.js');
  const sceneTitles = require('../src/services/sceneTitles.js');
  const { people } = await peopleRig(t, ID);
  gallery.cached.mock.mockImplementation(async () => stripIndex());
  whoCast(t, gallery, { scenes: { names: [['リラ', 5]], rows: { 'events/g1\n0': [0], 'events/g1\n1': [0], 'events/g1\n2': [0], 'events/g2\n0': [0], 'events/g3\n0': [0] }, lead: [], leadRows: {} } });
  const titles = { rowsOf: async () => [{ key: 'events/g1', n: 0, title: '3-s2 CG04ブタバケツ' }, { key: 'events/g1', n: 1, title: '１－１' }, { key: 'events/g1', n: 2, title: '③－５' },
    { key: 'events/g2', n: 0, title: 'S-宿-前夜' }, { key: 'events/g3', n: 0, title: 'shop Job1' }] };
  t.mock.method(sceneTitles, 'state', async () => ({ rows: { 'events/g1\n1': { t: 'Первая встреча' } } }));
  const caps = Object.fromEntries((await people.scenesView(ID, null, 'a2', { libraryScenes: titles, lang: 'ru' })).rows.map((r) => [r.k, r.t]));
  assert.deepStrictEqual(caps, { 'events/g1\n0': undefined, 'events/g1\n1': 'Первая встреча', 'events/g1\n2': undefined, 'events/g2\n0': undefined, 'events/g3\n0': 'Shop Job 1' });
  // Код-буква перед словом латиницей — не код: «X-ray Room»
  // Слово с номером — название («肩揉み２», «Room301», «ハナイベ②－４»), порядковые и счёт — тоже («4th Night», «3F», «Lv2», «2回目»);
  // код — латинские буквы с цифрами (до трёх букв или буквы по обе стороны), заикание по-русски («О-Ох») — не буква-код
  for (const [raw, shown] of [['ハナイベ②－４', true], ['X-ray Room', true], ['本屋デート', true], ['2nd Night', true], ['4th Night Daily Conversation', true],
    ['3F With Guards', true], ['ベルナール(2回目)', true], ['Lv2 Event', true], ['第3話 夜祭り', true], ['肩揉み２', true], ['Room301 3F', true], ['О-Ох, что это там гремит!', true],
    ['3rd s2 CG', false], ['SC005:ソウタと散歩', false], ['Cecile — MAP120 (2)', false], ['305イベN EV2Lv 1', false]]) {
    const { rows } = await people.scenesView(ID, null, 'a2', { libraryScenes: { rowsOf: async () => [{ key: 'events/g2', n: 0, title: raw }] }, lang: 'ru' });
    assert.strictEqual(rows.find((r) => r.k === 'events/g2\n0').t, shown ? raw : undefined, raw);
  }
});

test('кто есть кто: «Перевести имена» берёт и безымянную роль не из словаря, если язык игры — не язык человека («Tonic Peddler» английской игры по-русски); язык игры не известен или он тот же — нет; роль из словаря — нет', async (t) => {
  const ID = 'People_RoleNames';
  const { people, maps, writeMaps, db } = await peopleRig(t, ID);
  maps[1].push(spellEv(80, [spellSay('Tonic Peddler', 8, 'fp')]), spellEv(81, [spellSay('Guard', 8, 'gd')]));
  writeMaps();
  const { base, seen } = await fakeLLM(t, (body, user) => ({ content: { names: user.names.map((x) => ({ id: x.id, name: x.name === 'Tonic Peddler' ? (/Cyrillic|Russian/.test(JSON.stringify(user)) ? 'Торговец тониками' : 'Formelhändler') : 'Лира' })) } }));
  b2Key(t, 'sk-test0123456789abcdef');
  people.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const asked = () => seen.flatMap((x) => x.user.names.map((n) => n.name));
  // Язык игры не известен — роль не спрашиваем
  await people.namesStart(ID, 'ru');
  assert.ok(!asked().includes('Tonic Peddler') && !asked().includes('Guard'), asked().join(', '));
  // Английская игра: по-русски — спрашиваем; по-английски — нет; «Guard» — из словаря ролей, никогда
  await db.exec('ALTER TABLE games ADD COLUMN text_lang TEXT');
  await db.run('INSERT INTO games (id, title, text_lang) VALUES (?, ?, ?)', [ID, 'x', JSON.stringify({ main: 'en' })]);
  const n = seen.length;
  await people.namesStart(ID, 'en');
  assert.ok(seen.slice(n).every((x) => !x.user.names.some((q) => q.name === 'Tonic Peddler')));
  await people.namesStart(ID, 'ru');
  assert.ok(asked().includes('Tonic Peddler') && !asked().includes('Guard'), asked().join(', '));
  assert.match(seen.at(-1).body.messages[0].content, /Tonic Peddler/, 'в правилах — роль переводится, а не пишется буквами');
  assert.strictEqual(personOf(await people.view(ID, null, 'ru'), 'Tonic Peddler').name, 'Торговец тониками');
});

test('кто есть кто: звание и имя героя одним окном («Herb Doctor\\N[4]») — говорит герой Tobo, а не «Herb DoctorTobo», подпись целиком ведёт к нему (ряд «Кто в сцене» — его имя); «Akane &\\N[2]» — двое', async (t) => {
  const ID = 'People_Titled';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 2, name: 'リラ', faceName: 'Actor1', faceIndex: 1, profile: '酒場の娘。', nickname: '看板娘' },
    { id: 3, name: 'Harold', faceName: 'Actor1', faceIndex: 2, profile: '', nickname: '' }, { id: 4, name: 'Tobo', faceName: '', faceIndex: 0, profile: '', nickname: 'Herb Doctor' }]);
  maps[1].push(spellEv(90, [spellSay('Herb Doctor\\N[4]', 8, 'doc')]), spellEv(91, [spellSay('Akane &\\N[2]', 8, 'duo')]));
  writeMaps();
  const v = await people.view(ID, null, 'en');
  const srcs = v.people.map((p) => p.src);
  assert.ok(srcs.includes('Tobo') && !srcs.includes('Herb DoctorTobo'), srcs.join(', '));
  assert.deepStrictEqual([personOf(v, 'Tobo').id, personOf(v, 'Tobo').profile], ['a4', 'Herb Doctor']);
  assert.ok(srcs.includes('Akane'), 'в окне двое — Akane остаётся собой');
  assert.strictEqual((await people.walkOf(ID)).variants['Herb DoctorTobo'], 'a4');
  // Игре — все написания: окно имени «Herb DoctorTobo» узнаёт его; вкладке написания не нужны
  assert.deepStrictEqual([personOf(await people.view(ID, null, 'en', { game: true }), 'Tobo').spell, personOf(v, 'Tobo').spell], [['Tobo', 'Herb DoctorTobo'], undefined]);
  // Галерея пишет подпись ряда именем «Кто есть кто»
  assert.deepStrictEqual(await people.castShown(ID, 'en', ['Herb DoctorTobo', 'Tobo', 'Nobody']), { 'Herb DoctorTobo': 'Tobo' });
});

test('кто есть кто: реплики окна «Звание\\N[n]» — героя, но отпечаток описания прежний (раньше их говорил отдельный «Herb DoctorTobo»): оплаченное не «устарело»', async (t) => {
  const ID = 'People_TitledHash';
  const { people, maps, writeMaps, put, db } = await peopleRig(t, ID);
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 2, name: 'リラ', faceName: 'Actor1', faceIndex: 1, profile: '酒場の娘。', nickname: '看板娘' },
    { id: 3, name: 'Harold', faceName: 'Actor1', faceIndex: 2, profile: '', nickname: '' }, { id: 4, name: 'Tobo', faceName: '', faceIndex: 0, profile: 'Old doctor.', nickname: 'Herb Doctor' }]);
  maps[1].push(spellEv(90, [spellSay('Tobo', 5, 'own')]));
  writeMaps();
  const tobo = async () => (await people.walkOf(ID)).people.find((p) => p.src === 'Tobo');
  const alone = await tobo();
  // Окно «звание + имя» в других событиях и на другой карте: реплики теперь герои, а места — новые
  maps[1].push(spellEv(91, [spellSay('Herb Doctor\\N[4]', 8, 'doc')]));
  maps[4].push(spellEv(92, [spellSay('Herb Doctor\\N[4]', 3, 'doc2')]));
  writeMaps();
  await people.dropGame(ID);
  const titled = await tobo();
  assert.ok(titled.msgs > alone.msgs, 'реплики окна — героя');
  assert.ok(titled.apps.length > alone.apps.length, 'и места тоже его');
  assert.strictEqual(titled.h, alone.h, 'отпечаток описания прежний');
  // Оплаченное по прежнему отпечатку — свежее
  await db.run("INSERT INTO game_people (game_id, lang, data, at) VALUES (?, 'en', ?, 1)", [ID, JSON.stringify({ people: { [titled.id]: { h: alone.h, full: [{ t: 'Paid.', r: [] }], start: [], refs: [] } } })]);
  assert.strictEqual((await people.view(ID, null, 'en')).stale, false);
});

test('кто есть кто: кириллица и латиница — вариант романизации (Лина/Rina: л и р) склеен, только если у людей общая карта или лицо; точное совпадение (Лорена/Lorena) — как раньше; правки под ключом склеенного не теряются', async (t) => {
  const ID = 'People_CyrVariant';
  const { people, maps, writeMaps, put, db } = await peopleRig(t, ID);
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 2, name: 'リラ', faceName: 'Actor1', faceIndex: 1, profile: '酒場の娘。', nickname: '看板娘' },
    { id: 3, name: 'Harold', faceName: 'Actor1', faceIndex: 2, profile: '', nickname: '' },
    { id: 4, name: 'Rina', faceName: '', faceIndex: 0, profile: '', nickname: '' }, { id: 5, name: 'Lorena', faceName: '', faceIndex: 0, profile: '', nickname: '' }]);
  // Лина — на карте 1 (не герой), героиня Rina — на карте 4: «л» и «р» — разные люди. Лорена на карте 1, Lorena — на карте 4: то же имя
  maps[1].push(spellEv(70, [spellSay('Лина', 10, 'ru')]), spellEv(72, [spellSay('Лорена', 10, 'ru')]));
  maps[4].push(spellEv(71, [spellSay('Rina', 12, 'en')]), spellEv(73, [spellSay('Lorena', 12, 'en')]));
  writeMaps();
  const srcs = async () => (await people.walkOf(ID)).people.map((p) => p.src);
  let list = await srcs();
  assert.ok(list.includes('Лина') && list.includes('Rina'), `Лина и Rina — двое: ${list}`);
  assert.ok(list.includes('Lorena') && !list.includes('Лорена'), `Лорена и Lorena — один (остаётся героиня Actors.json): ${list}`);
  // Rina заговорила и на карте 1 — общая карта: теперь это один человек. Правка владельца у Лины — остаётся её ключ и имя (как у любой склейки)
  await db.run("INSERT INTO game_people (game_id, lang, edits) VALUES (?, 'en', ?)", [ID, JSON.stringify({ [spellId('Лина')]: { role: 'mage' } })]);
  maps[1].push(spellEv(74, [spellSay('Rina', 9, 'en2')]));
  writeMaps();
  await people.dropGame(ID);
  list = await srcs();
  assert.ok(list.includes('Лина') && !list.includes('Rina'), `общая карта — один человек: ${list}`);
  const lina = (await people.walkOf(ID)).people.find((p) => p.src === 'Лина');
  assert.deepStrictEqual([lina.id, lina.was, lina.alts, lina.actors], [spellId('Лина'), ['a4'], ['Rina'], [4]]);
  assert.strictEqual(personOf(await people.view(ID, null, 'en'), 'Лина').role, 'mage');
  // Окно со старым списком правит и закрепляет кадр по ключу поглощённого (a4) — это тот же человек
  await people.edit(ID, 'en', 'a4', { name: 'Rinka' });
  assert.strictEqual(personOf(await people.view(ID, null, 'en'), 'Лина').name, 'Rinka');
  await people.setMain(ID, 'en', 'a4', null);
});

test('кто есть кто: вариант романизации (Лина/Rina) не склеивается по лицу, которое носят многие (спрайт толпы, пустая клетка листа лиц)', async (t) => {
  const ID = 'People_CyrCrowdFace';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 4, name: 'Rina', faceName: '', faceIndex: 0, profile: '', nickname: '' }]);
  // Лина (карта 1) и героиня Rina (карта 4) говорят с одной клеткой Crowd#4 — её же носят стражник и торговец: это не примета
  const crowd = ['Crowd', 4];
  maps[1].push(spellEv(80, [spellSay('Лина', 10, 'ru', crowd)]), spellEv(81, [spellSay('Guard', 5, 'g', crowd)]), spellEv(82, [spellSay('Merchant', 5, 'm', crowd)]));
  maps[4].push(spellEv(83, [spellSay('Rina', 12, 'en', crowd)]));
  writeMaps();
  const list = (await people.walkOf(ID)).people.map((p) => p.src);
  assert.ok(list.includes('Лина') && list.includes('Rina'), `Лина и Rina — двое: ${list}`);
});

test('кто есть кто: реплики только на не первой странице события — номера страниц в проходе есть, «Открыть сцену» встаёт на сцену этой страницы', async (t) => {
  const ID = 'People_LaterPage';
  const gallery = require('../src/services/gallery.js');
  const { people, maps, writeMaps, put, db } = await peopleRig(t, ID);
  put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Tavern', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: 'Cave', order: 4 }, { id: 5, name: 'Bath', order: 5 }]);
  // Первая страница пустая, реплики Лиры — только на второй; у первой страницы сцены нет, у второй есть
  maps[5] = [spellPages(1, [], spellSay('リラ', 3, 'p1'))];
  writeMaps();
  gallery.cached.mock.mockImplementation(async () => ({ scripts: 'scripts-1', albums: [{ key: 'events/m5e1p1', kind: 'cg', script: true, ev: 'm5e1p1', files: ['c.png'] }, { key: 'events/m5e1p0', kind: 'cg', script: true, ev: 'm5e1p0', files: ['d.png'] }] }));
  const w = await people.walkOf(ID);
  assert.deepStrictEqual(w.maps[5].ev[1].slice(1), [3, [0, 3]]);
  const h = w.people.find((x) => x.src === 'リラ').h;
  await db.run("INSERT INTO game_people (game_id, lang, data, at) VALUES (?, 'ru', ?, 1)", [ID, JSON.stringify({ people: { a2: { h, start: [{ t: 'Зовёт.', r: [0] }], full: [], refs: [{ p: 'm5e1', k: 2 }] } } })]);
  const lira = personOf(await people.view(ID, null, 'ru'), 'リラ');
  assert.deepStrictEqual(lira.refs.map((r) => r.scene.key), ['events/m5e1p1'], 'сцена второй страницы, а не первая сцена события');
  assert.strictEqual(lira.refs[0].scene.from, 1);
  // Реплики на нулевой странице — номеров страниц нет, как было
  maps[5] = [spellPages(1, spellSay('リラ', 3, 'p0'), [])];
  writeMaps();
  await people.dropGame(ID);
  assert.deepStrictEqual((await people.walkOf(ID)).maps[5].ev[1].slice(1), [3]);
});

test('кто есть кто: сейв без «Пути» читается один раз, пока файл тот же (вкладка спрашивает раз в 2 с); новый сейв — читается заново', async (t) => {
  const ID = 'People_SaveMemo';
  const personStores = require('../src/utils/personStores.js');
  const { people } = await peopleRig(t, ID);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'people-memo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  personStores.storesFor.mock.mockImplementation(() => ({ journal: { list: async () => [], seenEntries: async () => [], add: async () => {} }, root: path.join(root, 'u') }));
  const file = path.join(root, 'u', ID, 'file1.json');
  const write = (party) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ party: { _actors: party, _items: {} }, actors: { _data: [null, { _name: 'Hero', _level: 1 }, { _name: 'リラ', _level: 1 }] }, selfSwitches: { _data: {} }, switches: { _data: [] }, variables: { _data: [] }, map: { _mapId: 1 } })); };
  write([1]);
  const real = fs.promises.readFile;
  let reads = 0;
  t.mock.method(fs.promises, 'readFile', async (f, ...rest) => { if (String(f) === file) reads++; return real.call(fs.promises, f, ...rest); });
  const met = async () => Object.fromEntries((await people.view(ID, null, 'ru')).people.map((x) => [x.src, x.met]));
  assert.strictEqual((await met()).リラ, false);
  await met(); await met();
  assert.strictEqual(reads, 1, 'три открытия — одно чтение сейва');
  // Лира в отряде: файл другой (размер и время), читается заново
  write([1, 2]);
  fs.utimesSync(file, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  assert.strictEqual((await met()).リラ, true);
  assert.strictEqual(reads, 2);
});

test('кто есть кто: листы лиц читаются один раз и не больше четырёх разом — лист и пустые клетки за одно чтение, ffmpeg не стаей', async (t) => {
  const ID = 'People_SheetJobs';
  const portraits = require('../src/services/peoplePics.js');
  const { people, maps, writeMaps, game } = await peopleRig(t, ID);
  const N = 11;
  for (let k = 0; k < N; k++) fs.copyFileSync(path.join(game, 'img', 'faces', 'Actor1.png'), path.join(game, 'img', 'faces', `Sheet${k}.png`));
  maps[1].push(spellEv(80, Array.from({ length: N }, (_, k) => spellSay(`Speaker${k}`, 3, `s${k}`, [`Sheet${k}`, 1]))));
  writeMaps();
  const real = fs.promises.readFile;
  const reads = new Map();
  t.mock.method(fs.promises, 'readFile', async (f, ...rest) => { if (/Sheet\d+\.png$/.test(String(f))) reads.set(String(f), (reads.get(String(f)) || 0) + 1); return real.call(fs.promises, f, ...rest); });
  let now = 0, top = 0;
  t.mock.method(portraits, 'emptyCells', async (data, c, r, idx) => { top = Math.max(top, ++now); await new Promise((done) => setTimeout(done, 15)); now--; return [...idx].filter(() => false); });
  const w = await people.walkOf(ID);
  assert.strictEqual(Object.keys(w.faces).filter((f) => /^Sheet/.test(f)).length, N);
  assert.deepStrictEqual([...reads.values()], Array(N).fill(1), 'каждый лист — одно чтение');
  assert.ok(top > 1 && top <= 4, `одновременно листов: ${top}`);
});

test('кто есть кто: «Открыть сцену» у строки описания — сцена её страницы с той реплики, на которую строка опирается (from); у страницы своей сцены нет — первая сцена события, с начала; f — найдена ли', async (t) => {
  const ID = 'People_RefFrom';
  const gallery = require('../src/services/gallery.js');
  const { people, maps, writeMaps, put, db } = await peopleRig(t, ID);
  put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Tavern', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: 'Cave', order: 4 }, { id: 5, name: 'Bath', order: 5 }]);
  // Событие на двух страницах: на первой Лира говорит дважды, на второй — трижды; сцена галереи есть только у второй страницы
  maps[5] = [spellPages(1, spellSay('リラ', 2, 'p0'), spellSay('リラ', 3, 'p1'))];
  writeMaps();
  gallery.cached.mock.mockImplementation(async () => ({ scripts: 'scripts-1', albums: [{ key: 'events/ce1', kind: 'cg', script: true, ev: 'ce1', files: ['a.png'] },
    { key: 'events/m4e1', kind: 'cg', script: true, ev: 'm4e1p0', files: ['b.png'] }, { key: 'events/m5e1p1', kind: 'cg', script: true, ev: 'm5e1p1', files: ['c.png'] }] }));
  const h = (await people.walkOf(ID)).people.find((x) => x.src === 'リラ').h;
  await db.run("INSERT INTO game_people (game_id, lang, data, at) VALUES (?, 'ru', ?, 1)", [ID, JSON.stringify({ people: { a2: { h, start: [{ t: 'Купается.', r: [0] }, { t: 'Зовёт.', r: [1] }], full: [], refs: [{ p: 'm5e1', k: 4 }, { p: 'm5e1', k: 1 }] } } })]);
  const lira = personOf(await people.view(ID, null, 'ru'), 'リラ');
  // Реплика 4 события — вторая на второй странице: сцена страницы с реплики 1 (с нуля); реплика 1 — на первой странице, своей сцены нет
  assert.deepStrictEqual(lira.refs.map((r) => [r.place, r.event, r.scene]), [['Bath', '', { key: 'events/m5e1p1', ev: 'm5e1p1', n: 0, from: 1, f: false, line: 'm5e1:4' }], ['Bath', '', { key: 'events/m5e1p1', ev: 'm5e1p1', n: 0, f: false, line: 'm5e1:1' }]]);
});

test('кто есть кто: «Открыть сцену» встаёт на саму реплику строки — по её сырым строкам в сценарии (lineKey, stopOfLine), а не по счёту окна: «……», реплика из одних кодов, выбор и его ветка этот счёт сбивают; повтор реплики — ближайший к счёту окна', async (t) => {
  const ID = 'People_RefStop';
  const { GalleryService } = require('../src/services/gallery.js');
  const scenes = require('../src/services/galleryScenes.js');
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Tavern', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: 'Cave', order: 4 }, { id: 5, name: 'Bath', order: 5 }]);
  const cmd = (code, parameters, indent = 0) => ({ code, indent, parameters });
  const line = (text, indent = 0) => [cmd(101, ['', 0, 0, 2, 'リラ'], indent), cmd(401, [text], indent)];
  // Страница 2: «……» (без букв — окно её не считает), выбор с репликой в ветке «Да», потом две реплики. Реплики с буквами по событию:
  // p0 0, p0 1 | branch yes, p1 0, p1 1 — у «p1 1» номер 5, окно считает её третьей на странице (from 2)
  maps[5] = [{ id: 1, name: '', pages: [{ list: [...line('p0 0'), ...line('p0 1'), cmd(0, [])] },
    { list: [...line('……'), cmd(102, [['Yes', 'No'], 1]), cmd(402, [0, 'Yes']), ...line('branch yes', 1), cmd(0, [], 1), cmd(402, [1, 'No']), cmd(0, [], 1), cmd(404, []), ...line('p1 0'), ...line('p1 1'), cmd(0, [])] }] }];
  writeMaps();
  assert.strictEqual(await people.lineKey(ID, 'm5e1', 5), 'p1 1');
  assert.strictEqual(await people.lineKey(ID, 'm5e1', 3), 'branch yes');
  assert.strictEqual(await people.lineKey(ID, 'm5e1', 99), '');
  assert.strictEqual(await people.lineKey(ID, '../x', 1), '');
  // Сценарий страницы, как его пишет галерея: реплика из одних кодов плееру не отдаётся и номера не занимает; ветки — после верхнего списка
  const steps = [{ k: 'pic', i: 0 }, { k: 'say', l: ['\\C[2]'] }, { k: 'say', l: ['……'], n: 'リラ' },
    { k: 'choice', o: ['Yes', 'No'], i: 0, c: 'm5e1p1:1', b: [[{ k: 'say', l: ['branch yes'], n: 'リラ' }], []] },
    { k: 'say', l: ['p1 0'], n: 'リラ' }, { k: 'say', l: ['p1 1'], n: 'リラ' }];
  assert.strictEqual(scenes.stopOfLine(steps, 'p1 1', 2), 3, 'остановки: «……» 0, выбор 1, p1 0 — 2, p1 1 — 3');
  assert.strictEqual(scenes.stopOfLine(steps, 'branch yes', 0), 4, 'реплика ветки — после верхнего списка');
  assert.strictEqual(scenes.stopOfLine(steps, 'nope', 0), -1);
  const twice = [{ k: 'say', l: ['あっ'] }, { k: 'say', l: ['x'] }, { k: 'say', l: ['x'] }, { k: 'say', l: ['x'] }, { k: 'say', l: ['あっ'] }];
  assert.deepStrictEqual([scenes.stopOfLine(twice, 'あっ', 0), scenes.stopOfLine(twice, 'あっ', 3)], [0, 4], 'повтор — ближайший к счёту окна');
  // Плеер получает at в ответе сцены, если ему сказали, какая реплика (opts.line)
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'people-refstop-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'G', 'data'), { recursive: true });
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const KEY = 'events/m5e1p1';
  await fsp.mkdir(path.join(root, '_media', 'G', 'scripts-1'), { recursive: true });
  await fsp.writeFile(svc.indexPath('G'), JSON.stringify({ v: Number(fs.readFileSync(path.join(API, 'src/services/gallery.js'), 'utf8').match(/const INDEX_VERSION = (\d+)/)[1]), builtAt: 1, scripts: 'scripts-1', screen: { w: 816, h: 624 }, counts: { cg: 1 }, albums: [{ key: KEY, kind: 'cg', w: 1, h: 1, files: ['img/pictures/cg.png'], script: true }] }));
  await fsp.writeFile(svc.scriptPath('G', 'scripts-1', KEY), JSON.stringify({ steps, sounds: [] }));
  const got = await svc.scene('G', KEY, null, { ui: 'ru', client: true, line: 'p1 1', near: 2 });
  assert.strictEqual(got.at, 3);
  assert.strictEqual(got.steps.filter((x) => x.k === 'say' || x.k === 'choice')[got.at].text, 'p1 1', 'номер — тот же, что у плеера');
  assert.ok(!('at' in await svc.scene('G', KEY, null, { ui: 'ru', client: true })), 'без line — без at');
});

// Подставная нейросеть для описаний сами: на каждого — по предложению из его первой строки (номера строк сквозные, у каждого свои)
const notesAnswer = (body, user) => {
  if (!/very short notes/.test(body.messages[0].content)) return { content: {} };
  const num = (l) => Number(/^L(\d+)/.exec(l)?.[1]);
  return { content: { people: user.people.map((x) => ({ id: x.id, name: x.name === 'リラ' ? 'Лира' : '', gender: 'f', role: 'служанка',
    start: x.start.length ? [{ t: 'Она встречает героя в таверне.', l: [num(x.start[0])] }] : [], full: [{ t: 'Позже они снова встречаются.', l: [num(x.later[0] || x.start[0])] }] })), roles: Object.fromEntries((user.roles || []).map((r) => [r, 'Ворчливый администратор'])) } };
};
const notesRig = async (t, ID, answer = notesAnswer) => {
  const rig = await peopleRig(t, ID);
  await rig.db.exec('CREATE TABLE llm_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, game_id TEXT, user_id TEXT, model TEXT, requests INTEGER, failed INTEGER, prompt INTEGER, completion INTEGER, usd REAL, est REAL)');
  const { base, seen } = await fakeLLM(t, answer);
  b2Key(t, 'sk-test0123456789abcdef');
  rig.people.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, base), init);
  const notes = require('../src/services/peopleNotes.js');
  notes.state.failedAt.clear();
  notes.state.half.clear();
  const options = require('../src/utils/options.js');
  t.after(() => options.setOption('people_llm', null));
  return { ...rig, seen, notes, options };
};

test('кто есть кто: описания сами — один запрос на игру и язык при auto=1, только названные со строками; ответ не ждёт плана и нейросети; второй раз не спрашивает; выключено — нет; запись со ссылками и «ещё не описано» для кнопки', async (t) => {
  const ID = 'People_Auto';
  const { people, seen, options, db, notes, maps, writeMaps } = await notesRig(t, ID);
  maps[1].push(spellEv(40, [spellSay('Grumpy Receptionist', 9, 'cr')]));
  writeMaps();
  const llmRows = () => db.all('SELECT kind, game_id, usd, est FROM llm_log');
  // Выключено в «Настройках» — только кнопка
  options.setOption('people_llm', false);
  let v = await people.view(ID, null, 'ru', { auto: true });
  assert.deepStrictEqual([v.state, v.auto, seen.length], ['idle', undefined, 0]);
  options.setOption('people_llm', true);
  v = await people.view(ID, null, 'ru', { auto: true });
  assert.deepStrictEqual([v.state, v.auto], ['running', true], 'ответ сразу: план и нейросеть — в фоне');
  assert.deepStrictEqual((await people.view(ID, null, 'ru', { auto: true })).auto, true, 'второй опрос во время дела — то же дело');
  await people.running(ID);
  assert.strictEqual(seen.length, 1, 'один запрос');
  const sent = seen[0].user.people.map((x) => x.name);
  assert.ok(sent.includes('リラ') && !sent.includes('Man') && !sent.includes('Grumpy Receptionist'), `названные со строками, роли — нет: ${sent}`);
  assert.deepStrictEqual(seen[0].user.roles, ['Grumpy Receptionist'], 'роли без перевода (словарь знает «Man») — отдельным списком, без строк');
  assert.deepStrictEqual([seen[0].body.max_tokens, seen[0].body.thinking], [5000, { type: 'disabled' }]);
  // Номера строк сквозные на весь запрос: у каждого свои, без пересечений
  const nums = seen[0].user.people.flatMap((x) => [...x.start, ...x.later].map((l) => Number(/^L(\d+)/.exec(l)[1])));
  assert.deepStrictEqual(nums, nums.map((_, i) => i + 1));
  v = await people.view(ID, null, 'ru');
  const lira = personOf(v, 'リラ');
  assert.deepStrictEqual([lira.name, lira.gender, lira.role, lira.start.map((f) => f.t), lira.full.length, v.made.auto], ['Лира', 'f', 'служанка', ['Она встречает героя в таверне.'], 1, true]);
  assert.ok(lira.refs.length >= 1 && lira.refs[0].line >= 1, 'ссылки из запроса легли на реплики');
  const row = await db.get("SELECT auto_at, engine FROM game_people WHERE game_id = ? AND lang = 'ru'", [ID]);
  assert.ok(row.auto_at > 0 && row.engine === 'llm');
  const logged = await llmRows();
  assert.deepStrictEqual([logged.length, logged[0].kind, logged[0].game_id], [1, 'people_auto', ID], 'в журнале расходов — отдельным видом');
  // Роль из ответа — в имена игры (шаг «нейросеть» namesFor): окно и подписи читов называют её так же
  assert.deepStrictEqual([personOf(v, 'Grumpy Receptionist').name, personOf(v, 'Grumpy Receptionist').nameless], ['Ворчливый администратор', true]);
  // Второй раз не спрашивает; другой язык — свой запрос
  v = await people.view(ID, null, 'ru', { auto: true });
  assert.deepStrictEqual([v.state, seen.length], ['idle', 1]);
  assert.strictEqual(await notes.spentToday() > 0, true);
  // Кнопка «подробнее» берёт короткие как недописанные
  assert.ok((await people.estimate(ID, 'ru')).todo >= 1);
});

test('кто есть кто: описания сами не трогают оплаченное (устаревшее полное описание, запись под прежним ключом, правка владельца), не больше 24 человек, дневной предел, неразобранный ответ — половина людей, сбой — пауза час', async (t) => {
  const ID = 'People_AutoSel';
  const gallery = require('../src/services/gallery.js');
  let mode = 'ok';
  const { people, maps, writeMaps, seen, options, db, notes } = await notesRig(t, ID, (body, user, n) => (mode === 'junk' ? { content: 'не json' } : mode === 'fail' ? { status: 500, text: '{}' } : notesAnswer(body, user, n)));
  const many = Array.from({ length: 30 }, (_, i) => `Anna${String(i).padStart(2, '0')}`);
  maps[1].push(spellEv(40, many.map((n) => spellSay(n, 9, n))), spellEv(41, [spellSay('Gerta', 10, 'en', ['Actor1', 5]), spellSay('ゲルタ', 8, 'ja', ['Actor1', 5])]));
  writeMaps();
  const rows = {};
  many.forEach((n, i) => { rows[`events/x${i}\n0`] = [i]; });
  whoCast(t, gallery, { scenes: { names: many.map((n) => [n, 2]), rows, lead: [], leadRows: {} } });
  // Оплаченное: у リラ — устаревшее полное описание; у склеенного ゲルタ — запись под прежним ключом (Gerta); у Anna00 — правка владельца
  const w = await people.walkOf(ID);
  const gerta = w.people.find((p) => p.src === 'Gerta' || p.src === 'ゲルタ');
  const paid = { h: 'old', full: [{ t: 'Платное полное описание.', r: [] }], start: [], refs: [] };
  await db.run("INSERT INTO game_people (game_id, lang, data, edits, at) VALUES (?, 'ru', ?, ?, 1)", [ID, JSON.stringify({ people: { a2: paid, [gerta.was[0]]: paid } }), JSON.stringify({ [spellId('Anna00')]: { full: 'Правка владельца' } })]);
  options.setOption('people_llm', true);
  let v = await people.view(ID, null, 'ru', { auto: true });
  await people.running(ID);
  const sent = seen[0].user.people.map((x) => x.name);
  assert.ok(sent.length <= 24, `не больше 24: ${sent.length}`);
  assert.ok(!sent.includes('リラ') && !sent.includes(gerta.src) && !sent.includes('Anna00'), `оплаченное в запрос не идёт: ${sent}`);
  const row = await db.get("SELECT data FROM game_people WHERE game_id = ? AND lang = 'ru'", [ID]);
  assert.deepStrictEqual(JSON.parse(row.data).people.a2, paid, 'оплаченное осталось как было');
  assert.ok(Object.keys(JSON.parse(row.data).people).length > 2, 'короткие — остальным');
  void v;
  // Дневной предел (журнал расходов, вид people_auto): 10 ¢ по умолчанию
  await db.run("DELETE FROM game_people WHERE game_id = ? AND lang = 'de'", [ID]);
  await db.run("INSERT INTO llm_log (at, kind, game_id, user_id, model, requests, failed, prompt, completion, usd, est) VALUES (?, 'people_auto', 'X', 'owner', 'm', 1, 0, 1, 1, 0.2, NULL)", [Date.now()]);
  const before = seen.length;
  v = await people.view(ID, null, 'de', { auto: true });
  assert.deepStrictEqual([v.state, seen.length], ['idle', before], 'предел дня выбран — не спрашиваем');
  await db.run('DELETE FROM llm_log');
  // Цена неизвестна (ни usd, ни est) — 1 ¢ за дело
  await db.run("INSERT INTO llm_log (at, kind, game_id, user_id, model, requests, failed, prompt, completion, usd, est) VALUES (?, 'people_auto', 'X', 'owner', 'm', 1, 0, 1, 1, NULL, NULL)", [Date.now()]);
  assert.strictEqual(Math.round(await notes.spentToday() * 100), 1);
  await db.run('DELETE FROM llm_log');
  // Ответ не разобрался: записей нет, следующая попытка — с половиной людей
  mode = 'junk';
  await people.view(ID, null, 'de', { auto: true });
  await people.running(ID);
  const first = seen[seen.length - 1].user.people.length;
  assert.strictEqual((await db.get("SELECT auto_at FROM game_people WHERE game_id = ? AND lang = 'de'", [ID]))?.auto_at ?? 0, 0);
  notes.state.failedAt.clear();
  await people.view(ID, null, 'de', { auto: true });
  await people.running(ID);
  assert.strictEqual(seen[seen.length - 1].user.people.length, Math.floor(first / 2), 'половина людей');
  // Сбой службы — пауза час: следующее открытие не спрашивает
  mode = 'fail';
  people.deps.backoff = [1];
  notes.state.failedAt.clear();
  await people.view(ID, null, 'de', { auto: true });
  await people.running(ID);
  const n = seen.length;
  await people.view(ID, null, 'de', { auto: true });
  assert.strictEqual(seen.length, n, 'пауза после сбоя');
});

test('кто есть кто: GET с auto=1 не ждёт нейросеть (зависший ответ) и плана; ключ нейросети не задан — не запускается', async (t) => {
  const ID = 'People_AutoHang';
  const { people, options, notes } = await notesRig(t, ID, () => ({ hang: true }));
  options.setOption('people_llm', true);
  people.deps.timeout = 80;
  people.deps.backoff = [1];
  const t0 = Date.now();
  const v = await people.view(ID, null, 'ru', { auto: true });
  assert.ok(v.state === 'running' && Date.now() - t0 < 1500, 'ответ сразу');
  await people.running(ID);
  assert.ok(notes.state.failedAt.size >= 1, 'сбой запомнен');
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('llm', '');
  notes.state.failedAt.clear();
  assert.strictEqual((await people.view(ID, null, 'en', { auto: true })).state, 'idle', 'ключа нет');
});

test('кто есть кто: скрытые теги на «Её странице» — «убирать» снимает сцену и все её кадры (и главный кадр), «размывать» ставит v сцене и каждому её кадру', () => {
  const strip = require('../src/services/peopleStrip.js');
  const view = { rows: [{ k: 'a\n0', c: 'a.png' }, { k: 'b\n0', c: 'b.png' }], cg: [{ f: 'a.png', k: 'a\n0' }, { f: 'a2.png', k: 'a\n0' }, { f: 'b.png', k: 'b\n0' }], main: { f: 'a2.png', k: 'a\n0' }, total: 2 };
  const gone = new Map([['a\n0', 'tag']]);
  const hide = strip.hideScenes(view, { mode: 'hide' }, gone);
  assert.deepStrictEqual([hide.rows.map((r) => r.k), hide.cg.map((c) => c.f), 'main' in hide, hide.total], [['b\n0'], ['b.png'], false, 2]);
  const blur = strip.hideScenes(view, { mode: 'blur', match: { picture: (tag) => `v:${tag}` } }, gone);
  assert.deepStrictEqual([blur.rows.map((r) => r.v), blur.cg.map((c) => c.v), blur.main.v], [['v:tag', undefined], ['v:tag', 'v:tag', undefined], 'v:tag']);
  assert.strictEqual(strip.hideScenes(view, { mode: 'hide' }, new Map()), view);
  // «Впервые»: сцена «Смотреть с этой реплики» — по тому же правилу, что плитки (убирать — поля нет, размывать — v)
  // «убирать» снимает и реплику с событием: они из скрытой сцены
  const first = { place: 'Hall', event: 'Bath', line: { text: 'hi' }, scene: { key: 'a', n: 0, line: 'm1e1:2' } };
  const withFirst = { ...view, first };
  assert.deepStrictEqual(strip.hideScenes(withFirst, { mode: 'hide' }, gone).first, { place: 'Hall' });
  assert.deepStrictEqual(strip.hideScenes(withFirst, { mode: 'blur', match: { picture: (tag) => `v:${tag}` } }, gone).first.scene, { key: 'a', n: 0, line: 'm1e1:2', v: 'v:tag' });
  const other = { ...view, first: { ...first, scene: { key: 'b', n: 0 } } };
  assert.deepStrictEqual(strip.hideScenes(other, { mode: 'hide' }, gone).first.scene, { key: 'b', n: 0 });
  // Строки описания (refs[].scene) в списке людей — то же правило
  const hiddenMod = require('../src/services/hidden.js');
  const ref = { line: 'm1e1:2', scene: { key: 'a', n: 0 } };
  assert.strictEqual('scene' in hiddenMod.markScene(ref, { mode: 'hide' }, gone), false);
  assert.strictEqual(hiddenMod.markScene(ref, { mode: 'blur', match: { picture: (tag) => `v:${tag}` } }, gone).scene.v, 'v:tag');
  assert.strictEqual(hiddenMod.markScene({ line: 'x' }, { mode: 'hide' }, gone).line, 'x');
});

test('кто есть кто: своя модель — описания сами не берут цену и не упираются в предел дня, не больше 12 человек, ответу — 300 с', async (t) => {
  const ID = 'People_AutoLocal';
  const gallery = require('../src/services/gallery.js');
  const { people, maps, writeMaps, seen, options, db, notes } = await notesRig(t, ID);
  const many = Array.from({ length: 30 }, (_, i) => `Anna${String(i).padStart(2, '0')}`);
  maps[1].push(spellEv(40, many.map((n) => spellSay(n, 9, n))));
  writeMaps();
  const rows = {};
  many.forEach((n, i) => { rows[`events/x${i}\n0`] = [i]; });
  whoCast(t, gallery, { scenes: { names: many.map((n) => [n, 2]), rows, lead: [], leadRows: {} } });
  const server = await fakeLLM(t, notesAnswer);
  require('../src/utils/secrets.js').setSavedSecret('llm', `${server.base}|gemma`);
  people.deps.fetch = null;
  options.setOption('people_llm', true);
  // Предел дня выбран деньгами, но модель своя — бесплатна: спрашиваем
  await db.run("INSERT INTO llm_log (at, kind, game_id, user_id, model, requests, failed, prompt, completion, usd, est) VALUES (?, 'people_auto', 'X', 'owner', 'm', 1, 0, 1, 1, 5, NULL)", [Date.now()]);
  const v = await people.view(ID, null, 'ru', { auto: true });
  assert.strictEqual(v.state, 'running');
  await people.running(ID);
  assert.strictEqual(server.seen.length, 1);
  assert.ok(server.seen[0].user.people.length <= 12 && server.seen[0].user.people.length >= 10, `у своей модели не больше 12: ${server.seen[0].user.people.length}`);
  const logged = await db.all("SELECT usd FROM llm_log WHERE game_id = ?", [ID]);
  assert.deepStrictEqual(logged.map((r) => r.usd), [0], 'цена — 0, а не «не знаем»');
  assert.deepStrictEqual([notes.LIMITS.SLOW_MS, notes.LIMITS.MAX_TOKENS], [300000, 5000]);
});

test('кто есть кто: описывать некого — дело ничего не спрашивает, но отмечает «писали» (следующее открытие плана не строит)', async (t) => {
  const ID = 'People_AutoNobody';
  const { people, seen, options, db } = await notesRig(t, ID);
  const plan = await people.planOf(ID, 'ru');
  const have = Object.fromEntries(plan.people.map((x) => [x.pid, { h: x.h, full: [{ t: 'Уже описан.', r: [] }], start: [], refs: [] }]));
  await db.run("INSERT INTO game_people (game_id, lang, data, at) VALUES (?, 'ru', ?, 1)", [ID, JSON.stringify({ people: have })]);
  options.setOption('people_llm', true);
  assert.strictEqual((await people.view(ID, null, 'ru', { auto: true })).state, 'running');
  await people.running(ID);
  assert.strictEqual(seen.length, 0);
  assert.ok((await db.get("SELECT auto_at FROM game_people WHERE game_id = ? AND lang = 'ru'", [ID])).auto_at > 0);
  assert.strictEqual((await people.view(ID, null, 'ru', { auto: true })).state, 'idle', 'второй раз — ни плана, ни дела');
});
// --- Кто есть кто: перевод мест и условий (services/peopleTl.js) ---
// Игра peopleRig по-японски: места — имена редактора («レンガ村», «白猫亭», «ガロン洞窟»; не из наборов слов — те окно переводит даром), Шун — герой Actors.json (его имя в «Словах игры» — «Шун»),
// сцена гоблинов в пещере ждёт переключатель «⑦－シュンが道に迷い中», его включает Шун в городе. База — с settings, translations, terms и
// llm_log; служба перевода — подставная: нейросеть — поддельный DeepSeek (ответ по словарю tr, с ценой), DeepL — send в памяти (tl.deepl);
// «Слова игры» — настоящие (termstore) на базе теста. Очередь — с нуля и без паузы. shown — экранные имена карт (по умолчанию нет);
// tr — словарь ответа или функция (текст, запрос)
const TL_JA = { 'レンガ村': 'Деревня Ренга', '白猫亭': 'Белый кот', 'ガロン洞窟': 'Пещера Гарона', 'シュンが道に迷い中': 'Шун заблудился' };
async function tlRig(t, ID, { tr = TL_JA, engines = ['llm'], text = null, shown = {} } = {}) {
  const rig = await peopleRig(t, ID);
  const peopleTl = require('../src/services/peopleTl.js');
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  const { WordStore } = require('../src/services/termstore.js');
  const { db, tl, put, maps } = rig;
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE translations (src TEXT NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT 'machine', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (src, lang));
    CREATE TABLE terms (game TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'word', origin TEXT NOT NULL DEFAULT 'auto',
      gender TEXT NOT NULL DEFAULT '', prev TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, lang, src));
    CREATE TABLE llm_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, game_id TEXT, user_id TEXT, model TEXT, requests INTEGER, failed INTEGER, prompt INTEGER, completion INTEGER, usd REAL, est REAL);
    ALTER TABLE games ADD COLUMN text_lang TEXT;`);
  await db.run('INSERT INTO games (id, title, text_lang) VALUES (?, ?, ?)', [ID, ID, text ? JSON.stringify({ main: text }) : null]);
  put('MapInfos.json', [null, { id: 1, name: 'レンガ村', order: 1 }, { id: 2, name: '白猫亭', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: 'ガロン洞窟', order: 4 }]);
  put('System.json', { partyMembers: [1], startMapId: 1, switches: ['', '⑦－シュンが道に迷い中'] });
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 2, name: 'リラ', faceName: 'Actor1', faceIndex: 1, profile: '酒場の娘。', nickname: '看板娘' },
    { id: 3, name: 'Harold', faceName: 'Actor1', faceIndex: 2, profile: '', nickname: '' }, { id: 4, name: 'シュン', faceName: '', faceIndex: 0, profile: '', nickname: '' }]);
  const say = (name, line) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, name] }, { code: 401, indent: 0, parameters: [line] }];
  maps[1].push({ id: 4, name: 'Shun', pages: [{ list: [...say('シュン', 'ZQX 毒だ…'), { code: 121, indent: 0, parameters: [1, 1, 0] }, { code: 0, indent: 0, parameters: [] }] }] });
  maps[4][0].pages[0].conditions = { switch1Valid: true, switch1Id: 1 };
  const writeAll = () => { for (const [n, events] of Object.entries(maps)) put(`Map${String(n).padStart(3, '0')}.json`, { displayName: shown[n] || '', events: [null, ...events] }); };
  writeAll();
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES (?, 'ru', 'シュン', 'Шун', 'name', 'user', 1)", [ID]);
  const answer = typeof tr === 'function' ? tr : (text) => tr[text];
  const server = await fakeLLM(t, (body, user) => (tl.llmFail?.(user) || { content: Object.fromEntries(Object.entries(user.pieces || {}).map(([k, p]) => [k, answer(p.text, user) ?? p.text])),
    usage: { prompt_tokens: 400, completion_tokens: 60, prompt_cache_hit_tokens: 0 } }));
  b2Key(t, 'sk-test0123456789abcdef');
  rig.people.deps.fetch = (url, init) => nativeFetch(String(url).replace(llm.DEEPSEEK.base, server.base), init);
  const sent = [];
  Object.assign(tl, {
    version: 0, FREE: { deepl: 0, microsoft: 2000000, google: 500000, libre: 0 }, used: {}, on: [...engines],
    db: () => db,
    availableEngines: () => tl.on,
    pickEngine: async () => tl.on.find((e) => !tl.marked.includes(e)) || null,
    writeMany: async (sql, rows) => { let n = 0; for (const r of rows) n += (await db.run(sql, r)).changes || 0; return n; },
    usage: async (e) => tl.used[e] || 0,
    addUsage: async (e, n) => { tl.used[e] = (tl.used[e] || 0) + n; },
    deeplLimit: async () => 0,
    deepl: (x) => x,
    send: async (engine, batch, texts, lang, opts) => {
      sent.push({ engine, batch, texts, lang, opts });
      const out = await Promise.all(texts.map((x) => tl.deepl(x, lang, opts)));
      const charged = batch.join('').length;
      await tl.addUsage(engine, charged);
      return Object.assign(out, { charged });
    },
  });
  tl.words = new WordStore(tl);
  peopleTl.reset();
  Object.assign(peopleTl.tuning, { pauseMs: 0 });
  sceneUnlock.forget(ID);
  t.after(async () => { await peopleTl.idle(); peopleTl.reset(); Object.assign(peopleTl.tuning, { pauseMs: 5000, retryMs: 3600e3, dailyChars: 20000 }); sceneUnlock.forget(ID); });
  const rows = async (lang = null) => Object.fromEntries((await db.all(`SELECT src, text FROM translations${lang ? ' WHERE lang = ?' : ''}`, lang ? [lang] : [])).map((r) => [r.src, r.text]));
  const mark = async (lang) => JSON.parse((await db.get('SELECT value FROM settings WHERE key = ?', [`people_tl_${lang}_${ID}`]))?.value || 'null');
  const pieces = (n) => Object.values(server.seen[n].user.pieces).map((p) => p.text).sort();
  return { ...rig, peopleTl, server, sent, writeAll, rows, mark, pieces, say };
}

test('кто есть кто: перевод мест и условий — японские места и флаг «⑦－シュンが道に迷い中»: одна пачка нейросети, Шун в словаре имён, номер не уходит; перевод виден в «Местах», «Где встретить», «Впервые», «Как открыть», «Дальше с ней» и «О ней»; пока идёт — wordsPending, потом words; две вкладки — одно дело; второй раз — ни запроса', async (t) => {
  const ID = 'People_Tl';
  const { people, peopleTl, server, db, maps, writeAll, rows, mark, pieces } = await tlRig(t, ID);
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  // Имя события в таверне — японское: в «О ней» и «Впервые» без перевода не пишем
  maps[2][0].name = 'バーテン';
  writeAll();
  await db.run("INSERT INTO game_people (game_id, lang, data, at) VALUES (?, 'ru', ?, 1)", [ID, JSON.stringify({ people: { a2: { start: [{ t: 'Она в таверне.', r: [0] }], full: [], refs: [{ p: 'm2e1', k: 1 }] } } })]);
  // Внутренний вызов (ask, recentOf) и запрос без явного языка очередь не трогают: иначе платный перевод на en, которого никто не просил
  assert.strictEqual((await people.view(ID, null, 'en', { queue: false })).wordsPending, undefined, 'queue: false — не в очередь');
  const [a, b] = await Promise.all([people.view(ID, null, 'ru', { seen: true }), people.view(ID, null, 'ru')]);
  assert.deepStrictEqual([a.wordsPending, b.wordsPending, a.places.map((p) => p.name)], [true, true, ['レンガ村', '白猫亭', 'ガロン洞窟']], 'пока идёт — оригинал и wordsPending');
  await peopleTl.idle();
  assert.strictEqual(server.seen.length, 1, 'две вкладки разом — одно дело, одна пачка; en не ставился');
  assert.deepStrictEqual(pieces(0), ['ガロン洞窟', 'シュンが道に迷い中', 'レンガ村', '白猫亭'], 'номер «④－» не уходит; отладочная карта — не место');
  assert.deepStrictEqual([server.seen[0].user.glossary, server.seen[0].body.thinking], [{ 'シュン': 'Шун' }, { type: 'disabled' }], 'имя — как в окне; без «размышления»');
  assert.deepStrictEqual(await rows(), { 'レンガ村': 'Деревня Ренга', '白猫亭': 'Белый кот', 'ガロン洞窟': 'Пещера Гарона', '⑦－シュンが道に迷い中': 'Шун заблудился' }, 'ключ — как в игре, перевод — без номера');
  const v = await people.view(ID, null, 'ru');
  assert.deepStrictEqual([v.wordsPending, v.places.map((p) => p.name)], [undefined, ['Деревня Ренга', 'Белый кот', 'Пещера Гарона']]);
  assert.ok(v.words > a.words, `words — время перевода: ${a.words} → ${v.words}`);
  const ref = personOf(v, 'リラ').refs[0];
  assert.deepStrictEqual([ref.place, ref.event], ['Белый кот', ''], '«О ней»: место — переводом, японское имя события без перевода — без имени');
  const page = await people.scenesView(ID, null, 'a2', { lang: 'ru' });
  assert.deepStrictEqual([page.first.place, page.first.event, page.where.map((x) => x.name)], ['Белый кот', undefined, ['Белый кот', 'Пещера Гарона']]);
  const shownU = await people.unlockShown(ID, await sceneUnlock.unlock(ID, 'm4e1p0', null, null), 'ru');
  assert.deepStrictEqual([shownU.at.map, shownU.need.map((n) => [n.name, n.orig, n.spoil, n.where.map((x) => x.map)])],
    ['Пещера Гарона', [['Шун заблудился', '⑦－シュンが道に迷い中', { who: ['a4'] }, ['Деревня Ренга']]]], '«Как открыть»: перевод, имя как в игре и кто в нём назван — замок решает окно');
  const goblin = (await people.walkOf(ID)).people.find((p) => p.src === 'ゴブリン').id;
  const next = await people.nextOf(ID, null, goblin, 'ru');
  assert.deepStrictEqual([next.ev, next.at.map, next.need[0].name, next.need[0].orig], ['m4e1p0', 'Пещера Гарона', 'Шун заблудился', '⑦－シュンが道に迷い中'], '«Дальше с ней» — то же');
  // Второй раз — ни очереди, ни запроса; журнал — одна строка people_tl с ценой (доли цента, а не «1 ¢ — цены не знаем»)
  const again = await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([again.wordsPending, again.words, server.seen.length], [undefined, v.words, 1]);
  const log = await db.all('SELECT kind, game_id, usd FROM llm_log');
  assert.deepStrictEqual(log.map((r) => [r.kind, r.game_id]), [['people_tl', ID]]);
  assert.ok(log[0].usd > 0 && log[0].usd < 0.001, `цена дела: ${log[0].usd}`);
  assert.deepStrictEqual([(await mark('ru')).asked, (await mark('ru')).got], [4, 4]);
  assert.deepStrictEqual(Object.keys(JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'people_langs'")).value)), ['ru'], 'язык из явного ?lang=');
  const set = JSON.parse(fs.readFileSync(path.join(require('../src/services/gallery.js').mediaDir, ID, 'people-tl.json'), 'utf8'));
  assert.deepStrictEqual(set.wrote.ru.sort(), Object.keys(await rows()).sort(), 'записанные ключи — в наборе, для отката');
});

test('кто есть кто: перевод мест и условий — бесплатное первым: перевод другой игры, правка «Слов игры», запись, которую окно не покажет, — в службу не идут; всё нашлось — ни запроса, отметка стоит', async (t) => {
  const ID = 'People_TlFree';
  const { people, peopleTl, server, db, mark, pieces } = await tlRig(t, ID);
  await db.run("INSERT INTO translations (src, lang, text, engine, origin, at) VALUES ('レンガ村', 'ru', 'Деревня у скал', 'deepl', 'machine', 1)");
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES ('', 'ru', '白猫亭', 'Кабак', 'place', 'user', 1)");
  // Перевод, который окно отбросит как служебную карту («Event Hall»): есть — значит, найден, второй раз не платим
  await db.run("INSERT INTO translations (src, lang, text, engine, origin, at) VALUES ('ガロン洞窟', 'ru', 'Event Hall', 'llm', 'machine', 1)");
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual(pieces(0), ['シュンが道に迷い中'], 'в службу — только то, чего нет нигде');
  assert.deepStrictEqual((await people.view(ID, null, 'ru')).places.map((p) => p.name), ['Деревня у скал', 'Кабак', 'ガロン洞窟']);
  // Всё уже есть: ни одного запроса, отметка стоит
  peopleTl.reset();
  await db.run(`DELETE FROM settings WHERE key = 'people_tl_ru_${ID}'`);
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([server.seen.length, (await mark('ru')).asked], [1, 0]);
});

test('кто есть кто: перевод мест и условий — по строке: английская игра для ru — места (и «Moonlit Inn 2F» с этажом) и обычный флаг уходят, «SW_BOSSDOWN» и «flag01» — нет, кириллица — нет; для en — только кириллица', async (t) => {
  const ID = 'People_TlEn';
  const tr = { 'Elmwood Square': 'Вязовая площадь', 'Moonlit Inn 2F': 'Лунная гостиница, 2 этаж', 'Met the Witch': 'Встреча с ведьмой', 'Деревня': 'Village' };
  const { people, peopleTl, server, put, maps, writeAll, rows, mark, pieces } = await tlRig(t, ID, { tr, text: 'en', shown: { 1: 'Elmwood Square', 2: 'Moonlit Inn 2F', 4: 'Деревня' } });
  put('System.json', { partyMembers: [1], startMapId: 1, switches: ['', 'SW_BOSSDOWN', '', 'Met the Witch'], variables: ['', 'flag01'] });
  maps[1][3].pages[0].list.splice(2, 1, { code: 121, indent: 0, parameters: [1, 3, 0] }, { code: 122, indent: 0, parameters: [1, 1, 0, 0, 1] });
  maps[4][0].pages[0].conditions = { switch1Valid: true, switch1Id: 1, switch2Valid: true, switch2Id: 3, variableValid: true, variableId: 1, variableValue: 1 };
  writeAll();
  assert.deepStrictEqual((await people.walkOf(ID)).maps[2].raw, 'Moonlit Inn 2F');
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual(pieces(0), ['Elmwood Square', 'Met the Witch', 'Moonlit Inn 2F'], 'место — сырым экранным именем; метки автора и кириллица для ru — нет');
  assert.deepStrictEqual(server.seen[0].user.source_language, 'English');
  assert.deepStrictEqual((await people.view(ID, null, 'ru')).places.map((p) => p.name), ['Вязовая площадь', 'Лунная гостиница, 2 этаж', 'Деревня']);
  await people.view(ID, null, 'en');
  await peopleTl.idle();
  assert.deepStrictEqual([server.seen.length, pieces(1), (await rows('en'))['Деревня'], (await mark('en')).asked], [2, ['Деревня'], 'Village', 1], 'для en латиница своя — только кириллица');
});

test('кто есть кто: перевод мест и условий — нет ключа: ни очереди, ни набора, окно — как в игре; 402 — отметка «денег нет», повтор не раньше часа; сбой на второй пачке — первая записана, повтор шлёт только остаток', async (t) => {
  const ID = 'People_TlFail';
  const { people, peopleTl, server, tl, put, writeAll, rows, mark, pieces } = await tlRig(t, ID, { engines: [], tr: { ...TL_JA, 'Poisoned by the Witch': 'Отравлен ведьмой' } });
  // Флаг — латиницей (английская вставка в японской игре): вторая пачка, у нейросети куски делятся по языку оригинала
  put('System.json', { partyMembers: [1], startMapId: 1, switches: ['', 'Poisoned by the Witch'] });
  writeAll();
  const media = path.join(require('../src/services/gallery.js').mediaDir, ID);
  let v = await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([v.wordsPending, peopleTl.state.queue.length, server.seen.length, fs.existsSync(path.join(media, 'people-tl.json')), await mark('ru')], [undefined, 0, 0, false, null]);
  assert.deepStrictEqual(v.places.map((p) => p.name), ['レンガ村', '白猫亭', 'ガロン洞窟']);
  // Денег нет (402): отметка «лимит» у нейросети, своей отметки нет; час не спрашиваем
  tl.on = ['llm'];
  tl.llmFail = () => ({ status: 402, text: '{"error":{"message":"Insufficient Balance"}}' });
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([tl.marked, await mark('ru'), server.seen.length], [['llm'], null, 1]);
  v = await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([v.wordsPending, server.seen.length], [undefined, 1], 'сбой за последний час — не ставим');
  // Деньги есть, но вторая пачка (английский флаг) падает — служба занята и после повтора: первая записана, отметки нет
  tl.marked.length = 0;
  peopleTl.state.failedAt.clear();
  tl.llmFail = (user) => (user.source_language === 'English' ? { status: 500, text: '{}' } : null);
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([Object.keys(await rows('ru')).sort(), await mark('ru')], [['ガロン洞窟', 'レンガ村', '白猫亭'], null]);
  const before = server.seen.length;
  peopleTl.state.failedAt.clear();
  tl.llmFail = null;
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([server.seen.length - before, pieces(server.seen.length - 1), (await rows('ru'))['Poisoned by the Witch'], (await mark('ru')).got], [1, ['Poisoned by the Witch'], 'Отравлен ведьмой', 1],
    'повтор — только остаток: записанное до сбоя нашлось бесплатно');
});
test('кто есть кто: перевод мест и условий — предел дня: переводу — не больше половины people_daily_cents вместе с описаниями людей; выбран — не шлём, игра ждёт следующих суток в очереди и wordsPending нет; описания людей при этом ещё идут', async (t) => {
  const ID = 'People_TlCap';
  const { people, peopleTl, server, db, mark } = await tlRig(t, ID);
  const options = require('../src/utils/options.js');
  const notes = require('../src/services/peopleNotes.js');
  t.after(() => options.setOption('people_llm', null));
  // Описания людей сегодня — 5 ¢, это половина предела в 10 ¢: переводу больше нельзя
  await db.run("INSERT INTO llm_log (at, kind, game_id, user_id, model, requests, failed, prompt, completion, usd, est) VALUES (?, 'people_auto', 'X', 'owner', 'm', 1, 0, 1, 1, 0.05, NULL)", [Date.now()]);
  const first = await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([first.wordsPending, server.seen.length, await mark('ru')], [true, 0, null]);
  assert.deepStrictEqual(peopleTl.state.queue.map((x) => x.id), [ID], 'игра осталась в очереди — до следующих суток UTC');
  assert.strictEqual((await people.view(ID, null, 'ru')).wordsPending, undefined, 'очередь спит — окно не опрашивает');
  // Один предел на оба дела: перевод (people_tl) идёт в счёт описаний людей, а им доступен весь предел
  await db.run("INSERT INTO llm_log (at, kind, game_id, user_id, model, requests, failed, prompt, completion, usd, est) VALUES (?, 'people_tl', 'Y', 'owner', 'm', 1, 0, 1, 1, 0.01, NULL)", [Date.now()]);
  assert.ok(Math.abs(await notes.spentToday() - 0.06) < 1e-9);
  options.setOption('people_llm', true);
  notes.state.failedAt.clear();
  const v = await people.view(ID, null, 'ru', { auto: true });
  assert.deepStrictEqual([v.state, v.auto], ['running', true], '6 ¢ из 10 — описания людей ещё идут');
  await people.running(ID);
});

test('кто есть кто: перевод мест и условий — DeepL (de): имена — метками <x i>, глоссария нет, подсказка context; знаки — через send и в счёт дня; ответ с каной не пишем; 456 — отметка «лимит»; больше dailyChars в сутки или 60 % месяца — стоп', async (t) => {
  const ID = 'People_TlDeepl';
  const { people, peopleTl, tl, sent, db, rows, mark } = await tlRig(t, ID, { engines: ['deepl'] });
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES (?, 'de', 'シュン', 'Shun', 'name', 'user', 1)", [ID]);
  const DE = { 'レンガ村': 'Dorf Renga', '白猫亭': 'Weiße Katze', 'ガロン洞窟': 'ガロンの洞窟', '<x i="0"/>が道に迷い中': '<x i="0"/> hat sich verirrt' };
  tl.deepl = (x) => DE[x] ?? x;
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual(sent.map((s) => [s.engine, s.lang, s.opts?.context]), [['deepl', 'de', 'Names of places and maps in a video game'], ['deepl', 'de', 'Names of story flags in a video game']]);
  assert.deepStrictEqual([sent[1].texts, sent[1].batch], [['<x i="0"/>が道に迷い中'], ['シュンが道に迷い中']], 'имя — меткой, номер не уходит');
  assert.ok(!sent.some((s) => s.opts?.glossary), 'глоссарий DeepL в фоне не заводим');
  assert.deepStrictEqual(await rows('de'), { 'レンガ村': 'Dorf Renga', '白猫亭': 'Weiße Katze', '⑦－シュンが道に迷い中': 'Shun hat sich verirrt' }, 'ответ с каной не записан');
  const chars = Number((await db.get("SELECT value FROM settings WHERE key LIKE 'people_tl_chars_%'")).value);
  assert.ok(tl.used.deepl > 0 && chars === tl.used.deepl, `знаки месяца — send, знаки дня — свои: ${tl.used.deepl} / ${chars}`);
  const set = JSON.parse(fs.readFileSync(path.join(require('../src/services/gallery.js').mediaDir, ID, 'people-tl.json'), 'utf8'));
  assert.deepStrictEqual([set.tried.de, (await mark('de')).got, (await mark('de')).asked], [['ガロン洞窟'], 3, 4]);
  // 456 у DeepL — QuotaError без поля quota: отметка «лимит», своей отметки нет
  class QuotaError extends Error {}
  await db.run("DELETE FROM translations WHERE lang = 'de'");
  await peopleTl.forget(ID);
  tl.deepl = () => { throw new QuotaError('DeepL: лимит месяца исчерпан'); };
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([tl.marked, await mark('de')], [['deepl'], null]);
  // Знаков за сутки больше dailyChars — стоп до завтра, игра ждёт в очереди
  tl.marked.length = 0;
  peopleTl.state.failedAt.clear();
  tl.deepl = (x) => DE[x] ?? x;
  peopleTl.tuning.dailyChars = 1;
  const n = sent.length;
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([sent.length, await mark('de'), peopleTl.state.queue.length], [n, null, 1]);
  // 60 % месячного лимита (500 тыс., пока /v2/usage не назвал свой) — тоже стоп
  peopleTl.reset();
  Object.assign(peopleTl.tuning, { pauseMs: 0, dailyChars: 20000 });
  tl.used.deepl = 300000;
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([sent.length, await mark('de')], [n, null]);
  tl.used.deepl = 299000;
  peopleTl.state.blocked.clear();
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([sent.length > n, (await mark('de'))?.got], [true, 3], 'ниже порога — пошло');
  // Ключ общий у двух установок: DeepL сам называет знаки всего аккаунта (quota.deeplCached) — его число и лимит главнее нашего счёта
  await db.run("DELETE FROM translations WHERE lang = 'de'");
  await peopleTl.forget(ID);
  let usage = { ok: true, used: 310000, limit: 500000 };
  tl.quota = { deeplCached: async () => ({ ...usage, at: Date.now() }) };
  tl.used.deepl = 0;
  const k = sent.length;
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([sent.length, await mark('de')], [k, null], 'наш счёт — 0, у DeepL — 62 %: стоп');
  // Свой лимит у ключа (1 млн); наш счёт календарного месяца больше (DeepL Free обновился в свой день) — идём по числу DeepL
  usage = { ok: true, used: 310000, limit: 1000000 };
  tl.used.deepl = 400000;
  peopleTl.state.blocked.clear();
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([sent.length > k, (await mark('de'))?.got], [true, 3], 'у DeepL 31 % — пошло');
  // DeepL не ответил — наш счёт и лимит, что он называл раньше (500 тыс.)
  await db.run("DELETE FROM translations WHERE lang = 'de'");
  await peopleTl.forget(ID);
  usage = { ok: null };
  tl.used.deepl = 300000;
  const j = sent.length;
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([sent.length, await mark('de')], [j, null], 'не ответил — наш счёт: 60 % — стоп');
  delete tl.quota;
  tl.used.deepl = 0;
  peopleTl.state.blocked.clear();
  // DeepL ответил 400 на подсказку — та же пачка без неё
  await db.run("DELETE FROM translations WHERE lang = 'de'");
  await peopleTl.forget(ID);
  tl.deepl = (x, lang, opts) => { if (opts?.context) throw new Error('DeepL ответил 400'); return DE[x] ?? x; };
  const m = sent.length;
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([sent.slice(m).map((x) => !!x.opts?.context), Object.keys(await rows('de')).length], [[true, false, true, false], 3]);
});

test('кто есть кто: перевод мест и условий — первая служба сказала «лимит»: остаток идёт следующей сразу, а не в следующем проходе; если следующей нет — как раньше', async (t) => {
  const ID = 'People_TlNext';
  const { people, peopleTl, tl, sent, db, rows, mark } = await tlRig(t, ID, { engines: ['deepl', 'microsoft'] });
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES (?, 'de', 'シュン', 'Shun', 'name', 'user', 1)", [ID]);
  class QuotaError extends Error {}
  const send = tl.send;
  tl.send = async (engine, ...rest) => { if (engine === 'deepl') { sent.push({ engine }); throw new QuotaError('DeepL: лимит исчерпан'); } return send(engine, ...rest); };
  tl.markExhausted = async (e) => { tl.marked.push(e); };
  tl.marked = [];
  tl.deepl = (x) => ({ 'レンガ村': 'Dorf Renga', '白猫亭': 'Weiße Katze', 'ガロン洞窟': 'Garon-Höhle' })[x] ?? x;
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual(tl.marked, ['deepl']);
  assert.ok(sent.some((s) => s.engine === 'microsoft'), 'кусок ушёл Microsoft сразу');
  assert.strictEqual((await rows('de'))['レンガ村'], 'Dorf Renga');
  assert.ok(await mark('de'), 'дело закончено в этом же проходе');
});

test('кто есть кто: перевод мест и условий — Google и Microsoft закрывают метку отдельным тегом (<x i="0"></x>): имя на месте; служба метку потеряла — тот же кусок ещё раз без меток, а не в tried навсегда; снова не то — в tried', async (t) => {
  const ID = 'People_TlTags';
  const { people, peopleTl, tl, sent, db, rows } = await tlRig(t, ID, { engines: ['google'] });
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES (?, 'de', 'シュン', 'Shun', 'name', 'user', 1)", [ID]);
  const DE = { 'レンガ村': 'Dorf Renga', '白猫亭': 'Weiße Katze', 'ガロン洞窟': 'Garon-Höhle', '<x i="0"/>が道に迷い中': '<x i="0"></x> hat sich verirrt' };
  tl.deepl = (x) => DE[x] ?? x;
  const tried = () => JSON.parse(fs.readFileSync(path.join(require('../src/services/gallery.js').mediaDir, ID, 'people-tl.json'), 'utf8')).tried?.de || [];
  const flags = (from) => sent.slice(from).filter((s) => s.opts?.context === 'Names of story flags in a video game').map((s) => s.texts);
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([(await rows('de'))['⑦－シュンが道に迷い中'], tried(), flags(0)], ['Shun hat sich verirrt', [], [['<x i="0"/>が道に迷い中']]]);
  // Служба метку потеряла: тот же кусок ещё раз без меток — имя она переведёт сама
  await db.run("DELETE FROM translations WHERE lang = 'de'");
  await peopleTl.forget(ID);
  Object.assign(DE, { '<x i="0"/>が道に迷い中': 'Hat sich verirrt', 'シュンが道に迷い中': 'Shuun hat sich verirrt' });
  let n = sent.length;
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([(await rows('de'))['⑦－シュンが道に迷い中'], tried(), flags(n)], ['Shuun hat sich verirrt', [], [['<x i="0"/>が道に迷い中'], ['シュンが道に迷い中']]]);
  // И без меток ответ с меткой — негоден: в tried, третий раз не спрашиваем
  await db.run("DELETE FROM translations WHERE lang = 'de'");
  await peopleTl.forget(ID);
  DE['シュンが道に迷い中'] = '<x i="0"/> hat sich verirrt';
  n = sent.length;
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([(await rows('de'))['⑦－シュンが道に迷い中'], tried(), flags(n).length], [undefined, ['⑦－シュンが道に迷い中'], 2]);
});

test('кто есть кто: перевод мест и условий — своя модель: денег не стоит (в журнале 0) и денежный предел не держит, но держит dailyChars; служба без цены (OpenRouter, свой адрес) — в журнале est по цене deepseek-flash, а не «1 ¢»', async (t) => {
  const ID = 'People_TlLocal';
  const secrets = require('../src/utils/secrets.js');
  const { people, peopleTl, server, db, mark } = await tlRig(t, ID);
  // Денежный предел выбран, но модель своя (адрес в домашней сети)
  await db.run("INSERT INTO llm_log (at, kind, game_id, user_id, model, requests, failed, prompt, completion, usd, est) VALUES (?, 'people_auto', 'X', 'owner', 'm', 1, 0, 1, 1, 0.10, NULL)", [Date.now()]);
  secrets.setSavedSecret('llm', `${server.base}|gemma`);
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([server.seen.length, (await mark('ru'))?.got], [1, 4]);
  assert.deepStrictEqual((await db.all("SELECT usd FROM llm_log WHERE kind = 'people_tl'")).map((r) => r.usd), [0]);
  // Знаков за сутки больше dailyChars — стоп и у своей модели
  await db.run("DELETE FROM translations");
  await peopleTl.forget(ID);
  peopleTl.tuning.dailyChars = 1;
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([server.seen.length, await mark('ru')], [1, null]);
  // Чужая служба без цены: usd не знаем — est по цене deepseek-flash (доли цента), предел не кончается после пары игр
  peopleTl.reset();
  Object.assign(peopleTl.tuning, { pauseMs: 0, dailyChars: 20000 });
  await db.run("DELETE FROM llm_log");
  secrets.setSavedSecret('llm', 'https://llm.example.com/v1|vendor/model|k');
  people.deps.fetch = (url, init) => nativeFetch(String(url).replace('https://llm.example.com/v1', server.base), init);
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  const row = await db.get("SELECT usd, est FROM llm_log WHERE kind = 'people_tl'");
  assert.ok(row && row.usd === null && row.est > 0 && row.est < 0.001, JSON.stringify(row));
});

test('кто есть кто: перевод мест и условий — знаки дня копит только служба со знаками: платная нейросеть (ru) перевела больше dailyChars — в счёт не идёт, и DeepL (de) в тот же день шлёт; знаки DeepL — в счёт', async (t) => {
  const ID = 'People_TlChars';
  const { people, peopleTl, server, tl, sent, db, mark } = await tlRig(t, ID, { engines: ['llm', 'deepl'] });
  // ru — нейросеть с ценой (поддельный DeepSeek), de — DeepL
  tl.pickEngine = async (lang) => (lang === 'de' ? 'deepl' : 'llm');
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES (?, 'de', 'シュン', 'Shun', 'name', 'user', 1)", [ID]);
  const DE = { 'レンガ村': 'Dorf Renga', '白猫亭': 'Weiße Katze', 'ガロン洞窟': 'Garon-Höhle', '<x i="0"/>が道に迷い中': '<x i="0"/> hat sich verirrt' };
  tl.deepl = (x) => DE[x] ?? x;
  // ru шлёт 21 знак, de — 12 (места), потом 9 (флаг): предел между ними
  peopleTl.tuning.dailyChars = 15;
  const chars = async () => Number((await db.get("SELECT value FROM settings WHERE key LIKE 'people_tl_chars_%'"))?.value) || 0;
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual([server.seen.length, (await mark('ru'))?.got, await chars()], [1, 4, 0], 'платную нейросеть держат центы, знаки дня она не копит');
  await people.view(ID, null, 'de');
  await peopleTl.idle();
  assert.deepStrictEqual([sent.map((s) => s.engine), (await mark('de'))?.got, await chars()], [['deepl', 'deepl'], 4, 21], 'DeepL не встал из-за знаков нейросети, свои знаки — в счёт');
});

test('кто есть кто: перевод мест и условий — подпись читов сцены: флаг в службу не идёт и показывается как в игре, даже если перевод есть; правка «Слов игры» главнее подписи и перевода; правка «для всех игр» по src главнее перевода raw; имя невстреченного и название сцены — в spoil', async (t) => {
  const ID = 'People_TlSpoil';
  const gallery = require('../src/services/gallery.js');
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  const { people, peopleTl, db, pieces } = await tlRig(t, ID, { shown: { 1: 'レンガ村', 2: '白猫亭２階', 4: 'ガロン洞窟' } });
  fs.mkdirSync(path.join(gallery.mediaDir, ID), { recursive: true });
  fs.writeFileSync(path.join(gallery.mediaDir, ID, 'cheat-names.json'), JSON.stringify({ v: 1, items: { s1: { src: '⑦－シュンが道に迷い中', ru: { t: 'Сцена в лесу пройдена', g: 'scene' } } } }));
  await db.run("INSERT INTO translations (src, lang, text, engine, origin, at) VALUES ('⑦－シュンが道に迷い中', 'ru', 'Шун заблудился', 'llm', 'machine', 1), ('白猫亭２階', 'ru', 'Белый кот, 2 этаж', 'llm', 'machine', 1)");
  assert.deepStrictEqual([(await people.walkOf(ID)).maps[2].src, (await people.walkOf(ID)).maps[2].raw], ['白猫亭', '白猫亭２階']);
  let v = await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual(pieces(0), ['ガロン洞窟', 'レンガ村'], 'флаг с подписью сцены — не в службу; место с переводом raw — тоже');
  const answer = await sceneUnlock.unlock(ID, 'm4e1p0', null, null);
  let u = await people.unlockShown(ID, answer, 'ru');
  assert.deepStrictEqual([u.need[0].name, u.need[0].orig], ['⑦－シュンが道に迷い中', undefined], 'как в игре, хотя перевод есть');
  // Правка владельца главнее подписи и перевода; в ней назван Шун, а сцена называется так же — под замком окно покажет оригинал
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES (?, 'ru', '⑦－シュンが道に迷い中', 'Шун под ядом', 'word', 'user', 2)", [ID]);
  (await gallery.cached(ID)).albums[1].title = 'Шун под ядом';
  u = await people.unlockShown(ID, answer, 'ru');
  assert.deepStrictEqual([u.need[0].name, u.need[0].orig, u.need[0].spoil], ['Шун под ядом', '⑦－シュンが道に迷い中', { who: ['a4'], scene: true }]);
  // Сцена открывается предметом с именем героини: перевод в «Предмет «…»» несёт ту же отметку, что и у условий — под замком окно покажет оригинал
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES (?, 'ru', 'シュンの手紙', 'Письмо Шуна', 'word', 'user', 2)", [ID]);
  const item = await people.unlockShown(ID, { sure: true, at: { how: 'item', event: 'シュンの手紙' }, need: [] }, 'ru');
  assert.deepStrictEqual([item.at.event, item.at.orig, item.at.spoil], ['Письмо Шуна', 'シュンの手紙', { who: ['a4'] }]);
  // Место: машинный перевод сырого экранного имени есть, правка «для всех игр» — по src без этажа: она главнее
  v = await people.view(ID, null, 'ru');
  assert.strictEqual(v.places.find((p) => p.src === '白猫亭').name, 'Белый кот, 2 этаж');
  await db.run("INSERT INTO terms (game, lang, src, text, kind, origin, at) VALUES ('', 'ru', '白猫亭', 'Кабак «Кот»', 'place', 'user', 3)");
  v = await people.view(ID, null, 'ru');
  assert.strictEqual(v.places.find((p) => p.src === '白猫亭').name, 'Кабак «Кот»');
});

test('кто есть кто: перевод мест и условий — патч карт (dropGame): отметки и набор прочь, в службу — только новое, отклонённое («Event Hall» у en окно не покажет) не шлём снова; новая сборка галереи с теми же сценами — тот же отпечаток, новая сцена или VERSION прохода — новый; forget посреди дела — итог выброшен', async (t) => {
  const ID = 'People_TlDrop';
  const gallery = require('../src/services/gallery.js');
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  const EN = { 'レンガ村': 'Renga Village', '催し物会場': 'Event Hall', 'ガロン洞窟': 'Garon Cave', 'シュンが道に迷い中': 'Shun is lost', '新ガロン洞窟': 'New Garon Cave' };
  const { people, peopleTl, server, put, db, rows, mark, pieces } = await tlRig(t, ID, { tr: (text) => EN[text] });
  const infos = (cave) => [null, { id: 1, name: 'レンガ村', order: 1 }, { id: 2, name: '催し物会場', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: cave, order: 4 }];
  put('MapInfos.json', infos('ガロン洞窟'));
  await people.view(ID, null, 'en');
  await peopleTl.idle();
  assert.deepStrictEqual([Object.keys(await rows('en')).length, (await mark('en')).got], [3, 3], '«Event Hall» окно отбросит как служебную карту — не записан');
  const file = path.join(gallery.mediaDir, ID, 'people-tl.json');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).tried.en, ['催し物会場']);
  // Патч одних карт: System.json тот же, у пещеры новое имя
  put('MapInfos.json', infos('新ガロン洞窟'));
  await people.dropGame(ID);
  sceneUnlock.forget(ID);
  assert.deepStrictEqual([await mark('en'), JSON.parse(fs.readFileSync(file, 'utf8')).key], [null, '']);
  await people.view(ID, null, 'en');
  await peopleTl.idle();
  assert.deepStrictEqual([server.seen.length, pieces(1)], [2, ['新ガロン洞窟']], 'только новое: записанное нашлось, отклонённое не шлём');
  // Галерея собралась заново (новая папка scripts), сцены те же — отпечаток тот же, дела нет
  const index = await gallery.cached(ID);
  index.scripts = 'scripts-2';
  assert.strictEqual((await people.view(ID, null, 'en')).wordsPending, undefined);
  const w = await people.walkOf(ID);
  assert.strictEqual(peopleTl.fingerprint(w, index), peopleTl.fingerprint(w, { ...index, scripts: 'scripts-3' }));
  assert.notStrictEqual(peopleTl.fingerprint(w, index), peopleTl.fingerprint({ ...w, v: w.v + 1 }, index), 'новая VERSION прохода — новый набор');
  // Новая сцена — новый отпечаток: набор заново, но слать нечего
  index.albums.push({ key: 'events/m2e2', kind: 'cg', script: true, ev: 'm2e2p0', files: ['x.png'] });
  assert.strictEqual((await people.view(ID, null, 'en')).wordsPending, true);
  await peopleTl.idle();
  assert.deepStrictEqual([server.seen.length, (await mark('en')).asked], [2, 0]);
  // forget посреди дела (патч карт, пока служба отвечает): строки легли, а отметки и набора старого отпечатка нет
  await db.run("DELETE FROM translations WHERE lang = 'en'");
  await peopleTl.forget(ID);
  let release;
  const gate = new Promise((r) => { release = r; });
  let asked = false;
  const plain = people.deps.fetch;
  people.deps.fetch = async (url, init) => { asked = true; await gate; return plain(url, init); };
  await people.view(ID, null, 'en');
  for (let i = 0; !asked && i < 300; i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(asked, 'дело дошло до службы');
  await peopleTl.forget(ID);
  release();
  await peopleTl.idle();
  assert.deepStrictEqual([await mark('en'), JSON.parse(fs.readFileSync(file, 'utf8')).key], [null, '']);
});

test('кто есть кто: перевод мест и условий — чужое не перетираем: свой перевод (import) остаётся, «не вышло» перевода игры заменяется; запись ложится в словарь настоящей службы перевода по экранному имени карты', async (t) => {
  const ID = 'People_TlKeep';
  const { people, peopleTl, db, pieces } = await tlRig(t, ID);
  await db.run("INSERT INTO translations (src, lang, text, engine, origin, at) VALUES ('レンガ村', 'ru', 'Моя Ренга', 'import', 'import', 1), ('白猫亭', 'ru', '白猫亭', 'deepl', 'failed', 1)");
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual(pieces(0), ['ガロン洞窟', 'シュンが道に迷い中', '白猫亭'], '«не вышло» — не перевод: строка уходит');
  const got = Object.fromEntries((await db.all("SELECT src, text, origin FROM translations WHERE lang = 'ru'")).map((r) => [r.src, [r.text, r.origin]]));
  assert.deepStrictEqual([got['レンガ村'], got['白猫亭']], [['Моя Ренга', 'import'], ['Белый кот', 'machine']]);
  // Настоящая служба перевода: тем же запросом записи, словарь игры с экранным именем карты «森の入口» отдаёт наш перевод
  const tlm = require('../src/services/peopleTl.js');
  const { svc, db: db2, root } = await wordsService(t);
  tlGame(root);
  await db2.run("INSERT INTO game_translation (id, lang, state) VALUES ('G', 'ru', 'done')");
  await db2.run("INSERT INTO translations (src, lang, text, engine, origin, at) VALUES ('ハイポーション', 'ru', 'Большое зелье', 'import', 'import', 1)");
  assert.strictEqual(await svc.writeMany(tlm.WRITE_SQL, [['森の入口', 'ru', 'Вход в лес', 'llm', 2], ['ハイポーション', 'ru', 'Зелье', 'llm', 2]]), 1);
  const dict = await svc.dictionary('G', 'ru', { fresh: true });
  assert.deepStrictEqual([dict.get('森の入口'), dict.get('ハイポーション')], ['Вход в лес', 'Большое зелье']);
});

test('кто есть кто: перевод мест и условий — «Слова игры», группа «Кто есть кто»: без перевода игры и без ключа — список (без pending, очереди нет); PUT пишет «Слова игры» (у места — и src без этажа), окно сразу показывает правку и words меняется; людям — отказ; язык прогрева — только из явного ?lang=', async (t) => {
  const ID = 'People_TlWords';
  const express = require('express');
  const http = require('http');
  const { people, peopleTl, db } = await tlRig(t, ID, { engines: [], shown: { 1: 'レンガ村', 2: '白猫亭２階', 4: 'ガロン洞窟' } });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.person = { id: 'owner', isOwner: true }; next(); });
  app.use('/api/people', require('../src/routes/people.js'));
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const base = `http://127.0.0.1:${srv.address().port}/api/people/${encodeURIComponent(ID)}`;
  const call = async (method, what, body) => {
    const r = await nativeFetch(`${base}${what}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const list = await call('GET', '/words?lang=ru');
  assert.strictEqual(list.status, 200);
  assert.deepStrictEqual(list.json, { items: [
    { src: 'レンガ村', kind: 'place', text: '', from: '' }, { src: '白猫亭２階', kind: 'place', also: '白猫亭', text: '', from: '' }, { src: 'ガロン洞窟', kind: 'place', text: '', from: '' },
    { src: '⑦－シュンが道に迷い中', kind: 'flag', what: 'sw', text: '', from: '' }] }, 'без ключа и без перевода игры — список, а не «ждём»');
  assert.strictEqual(peopleTl.state.queue.length, 0, 'без службы очереди нет');
  const before = await people.view(ID, null, 'ru');
  assert.strictEqual(before.wordsPending, undefined);
  const put = await call('PUT', '/words', { lang: 'ru', src: '白猫亭２階', text: 'Кабак «Кот»' });
  assert.deepStrictEqual([put.status, put.json], [200, { ok: true, item: { src: '白猫亭２階', kind: 'place', also: '白猫亭', text: 'Кабак «Кот»', from: 'game' } }]);
  assert.deepStrictEqual((await db.all("SELECT src, kind, origin FROM terms WHERE game = ? AND lang = 'ru' AND src LIKE '白猫亭%' ORDER BY src", [ID])).map((r) => [r.src, r.kind, r.origin]),
    [['白猫亭', 'place', 'user'], ['白猫亭２階', 'place', 'user']]);
  const after = await people.view(ID, null, 'ru');
  assert.deepStrictEqual([after.places.find((p) => p.src === '白猫亭').name, after.words > before.words], ['Кабак «Кот»', true]);
  assert.strictEqual((await call('PUT', '/words', { lang: 'ru', src: 'Чужое', text: 'x' })).status, 404);
  assert.strictEqual((await call('PUT', '/words', { lang: 'xx', src: '白猫亭２階', text: 'x' })).status, 400);
  // Людям — отказ: этих адресов нет в их списке
  const { scopeOf } = require('../src/utils/access.js');
  for (const m of ['GET', 'PUT']) assert.strictEqual(scopeOf(m, `/people/${ID}/words`, { ...PEOPLE_NORA, rights: {} }), null, m);
  // Язык прогрева: без ?lang= — не записан, ?lang=de — записан
  const langsNow = async () => JSON.parse((await db.get("SELECT value FROM settings WHERE key = 'people_langs'"))?.value || '{}');
  assert.strictEqual((await call('GET', '')).status, 200);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepStrictEqual(Object.keys(await langsNow()), []);
  await call('GET', '?lang=de');
  for (let i = 0; !(await langsNow()).de && i < 100; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(Object.keys(await langsNow()), ['de']);
  // Список людей в самой игре: язык игрока пришёл явно — тоже записан; пустой — нет
  const hintsSvc = require('../src/services/gameHints.js');
  await hintsSvc.people('owner', ID, '');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepStrictEqual(Object.keys(await langsNow()), ['de'], 'игра без языка');
  await hintsSvc.people('owner', ID, 'en');
  for (let i = 0; !(await langsNow()).en && i < 100; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(Object.keys(await langsNow()).sort(), ['de', 'en'], 'игра с языком');
});

test('кто есть кто: перевод мест и условий — чистые правила: bare снимает номер и значки впереди (таблица плана), needsTl — по строке, codeLike — только у условий, метка имени не режет слово; uiWords с any находит латиницу, без него — как было, max пропускает длинное', async (t) => {
  const tlm = require('../src/services/peopleTl.js');
  for (const [s, want] of [['⑦－シュンが道に迷い中', 'シュンが道に迷い中'], ['【5】湖畔夜话', '湖畔夜话'], ['14_2_Greeting', 'Greeting'], ['204007:漁村物語', '漁村物語'], ['24 最上階のバトル', '最上階のバトル'],
    ['27ループ', '27ループ'], ['2F-3ベンノシナリオ', '2F-3ベンノシナリオ'], ['1-4, 06', '1-4, 06'], ['[特別EV]迷子ルート3-伝言板イベント進行度', '迷子ルート3-伝言板イベント進行度'],
    ['[EV]12-4-2_ほかほか焼き芋サービス', 'ほかほか焼き芋サービス'], ['❷・ベルタの部屋', 'ベルタの部屋'], ['★月の町度', '月の町度'], ['③－４終了', '3-4終了']]) assert.strictEqual(tlm.bare(s), want, s);
  assert.strictEqual(tlm.bare('\\N[2]と温泉', (n) => (n === 2 ? 'Лира' : '')), 'Лираと温泉', '\\N[n] — имя героя, как в «Кто есть кто»');
  for (const [s, lang, main, flag, want] of [['城下町', 'ru', 'ru', false, true], ['城下町', 'en', 'en', false, true], ['Деревня', 'ru', 'ru', false, false], ['Деревня', 'en', 'ru', false, true],
    ['Inn 2F', 'ru', 'en', false, true], ['Inn 2F', 'en', 'en', false, false], ['Inn 2F', 'de', 'de', false, false], ['House 1', 'de', 'en', false, true],
    ['SW_BOSSDOWN', 'ru', 'en', true, false], ['flag01', 'ru', 'en', true, false], ['EV_A3', 'de', 'en', true, false], ['Harbor Scene Unlocked', 'ru', 'en', true, true], ['1-4, 06', 'ru', 'ja', false, false]]) {
    assert.strictEqual(tlm.needsTl(s, lang, main, { flag }), want, `${s} ${lang} ${main} ${flag}`);
  }
  assert.deepStrictEqual(['SW_BOSSDOWN', 'flag01', 'EV_A3', 'Inn 2F', 'Harbor Scene Unlocked', 'Met the Witch'].map(tlm.codeLike), [true, true, true, true, false, false], 'метка — только у условий: «Inn 2F» у места не проверяем');
  const m = tlm.markNames('マリンの浜でシュンと&<会う>', [['シュン', 'Shun'], ['マリ', 'Mari']]);
  assert.deepStrictEqual([m.text, m.names], ['マリンの浜で<x i="0"/>と&amp;&lt;会う&gt;', ['Shun']], '«マリ» — короткое и внутри «マリンの浜»: не метка; & < > — экранированы');
  assert.strictEqual(tlm.unmark('Am Marinstrand mit <x i="0" /> &amp; Co', m), 'Am Marinstrand mit Shun & Co');
  assert.strictEqual(tlm.unmark('Am Marinstrand mit <x i="0"></x> &amp; Co', m), 'Am Marinstrand mit Shun & Co', 'Google и Microsoft закрывают метку отдельным тегом');
  assert.strictEqual(tlm.unmark('Am Marinstrand mit <x i = "0"> </x>', m), 'Am Marinstrand mit Shun');
  for (const out of ['Am Marinstrand', 'mit <x i="0"/> und <x i="0"/>', 'mit <x i="1"/>', 'mit <x i="0"/></x></x>']) {
    assert.strictEqual(tlm.unmark(out, m), null, `метки не те, что ушли, — сбой разметки (null), а не негодный ответ: ${out}`);
  }
  assert.strictEqual(tlm.unmark('Er trifft <x i="0"/> und <x i="0"/>', tlm.markNames('シュンとシュン', [['シュン', 'Shun']])), 'Er trifft Shun und Shun', 'одно имя дважды — две метки одного номера');
  assert.deepStrictEqual([tlm.nameHit('ユキが仲間になった', 'ユキ'), tlm.nameHit('Юки присоединилась', 'Юки'), tlm.nameHit('Встреча с Мирой', 'Мира'), tlm.nameHit('アンナの部屋', 'アン'), tlm.nameHit('Mirage', 'Mira')],
    [true, true, true, false, false]);
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec("CREATE TABLE translations (src TEXT, lang TEXT, text TEXT, engine TEXT, origin TEXT, at INTEGER, PRIMARY KEY (src, lang))");
  const long = 'Город у подножия великого замка короля Альберта III';
  await db.run("INSERT INTO translations VALUES ('Harbour: Entrance', 'ru', 'Гавань: вход', 'llm', 'machine', 1), ('城下町', 'ru', ?, 'llm', 'machine', 1)", [long]);
  const { uiWords } = require('../src/utils/uiWords.js');
  const plain = await uiWords('G', ['Harbour: Entrance', '城下町'], { db: () => db });
  assert.deepStrictEqual([plain.has('Harbour: Entrance'), plain.get('城下町')?.ru], [false, undefined], 'без any — только иероглифы, длиннее 48 — прочь, как было');
  const any = await uiWords('G', ['Harbour: Entrance', '城下町'], { db: () => db, any: true, max: 80 });
  assert.deepStrictEqual([any.get('Harbour: Entrance')?.ru, any.get('城下町')?.ru], ['Гавань: вход', long]);
});

test('кто есть кто: перевод мест и условий — «Как открыть» ставит игру в конец очереди, список людей — в начало; пока очередь спит до завтра — wordsPending нет; флаги страницы 2 (ev альбома m…e…p1) — в наборе', async (t) => {
  const ID = 'People_TlQueue';
  const gallery = require('../src/services/gallery.js');
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  const { people, peopleTl, put, maps, writeAll, server, pieces, say } = await tlRig(t, ID, { tr: { ...TL_JA, '二階の鍵': 'Ключ от второго этажа' } });
  put('System.json', { partyMembers: [1], startMapId: 1, switches: ['', '⑦－シュンが道に迷い中', '二階の鍵'] });
  maps[1][3].pages[0].list.splice(2, 1, { code: 121, indent: 0, parameters: [1, 2, 0] });
  maps[2][0].pages.push({ conditions: { switch1Valid: true, switch1Id: 2 }, list: [...say('リラ', 'ZQX 二階へ'), { code: 0, indent: 0, parameters: [] }] });
  writeAll();
  (await gallery.cached(ID)).albums.push({ key: 'events/m2e1', kind: 'cg', script: true, ev: 'm2e1p1', files: ['p.png'] });
  const list = await peopleTl.listOf(ID, 'ru');
  assert.ok(list.items.some((x) => x.src === '二階の鍵' && x.what === 'sw'), `флаг страницы 2: ${JSON.stringify(list.items.map((x) => x.src))}`);
  // Очередь спит до завтра: «Как открыть» — в конец, список людей — в начало; окно не опрашивает
  peopleTl.state.blocked.set('ru', Date.now() + 3600e3);
  peopleTl.state.queue.push({ id: 'Other', lang: 'ru' });
  peopleTl.state.queued.add('ru\nOther');
  await people.unlockShown(ID, await sceneUnlock.unlock(ID, 'm4e1p0', null, null), 'ru');
  for (let i = 0; peopleTl.state.queue.length < 2 && i < 100; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(peopleTl.state.queue.map((x) => x.id), ['Other', ID]);
  const v = await people.view(ID, null, 'ru');
  assert.deepStrictEqual([peopleTl.state.queue.map((x) => x.id), v.wordsPending, server.seen.length], [[ID, 'Other'], undefined, 0]);
  // Сутки сменились — очередь идёт: игра без прохода («Other») — пропуск, наша — переведена
  peopleTl.state.blocked.clear();
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.ok(pieces(0).includes('二階の鍵'));
  assert.strictEqual(peopleTl.state.queue.length, 0);
});

test('кто есть кто: перевод мест и условий — «Её числа» и предметы в условиях — в тот же проход: название без подписи читов и перевода уходит, с подписью — нет; в ответе — перевод, orig и spoil; предмет «Как открыть» — тоже', async (t) => {
  const ID = 'People_TlStats';
  const gallery = require('../src/services/gallery.js');
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  const tr = { ...TL_JA, 'リラの好感度': 'Симпатия Лиры', '毒消し草': 'Противоядие' };
  const { people, peopleTl, put, maps, writeAll, server, pieces } = await tlRig(t, ID, { tr });
  put('System.json', { partyMembers: [1], startMapId: 1, switches: ['', '⑦－シュンが道に迷い中'], variables: ['', 'リラのお金', 'リラの好感度'] });
  put('Items.json', [null, { id: 1, name: '毒消し草', note: '' }]);
  maps[1][3].pages[0].list.splice(2, 0, { code: 126, indent: 0, parameters: [1, 0, 0, 1] });
  maps[4][0].pages[0].conditions = { switch1Valid: true, switch1Id: 1, itemValid: true, itemId: 1 };
  writeAll();
  fs.mkdirSync(path.join(gallery.mediaDir, ID), { recursive: true });
  fs.writeFileSync(path.join(gallery.mediaDir, ID, 'cheat-names.json'), JSON.stringify({ v: 1, items: { v1: { src: 'リラのお金', ru: { t: 'Деньги Лиры', g: 'stat' } } } }));
  await people.view(ID, null, 'ru');
  await peopleTl.idle();
  assert.deepStrictEqual(pieces(0), ['ガロン洞窟', 'シュンが道に迷い中', 'リラの好感度', 'レンガ村', '毒消し草', '白猫亭'], 'число с подписью читов — не в службу');
  const notes = Object.fromEntries(Object.values(server.seen[0].user.pieces).map((p) => [p.text, p.note]));
  assert.ok(/^Name of an item/.test(notes['毒消し草']) && /stat/.test(notes['リラの好感度']), JSON.stringify(notes));
  const lira = personOf(await people.view(ID, null, 'ru'), 'リラ');
  const st = Object.fromEntries(lira.stats.map((x) => [x.v, x]));
  assert.deepStrictEqual([st[1].label, st[1].orig, st[2].tr?.ru, st[2].orig, st[2].spoil], ['Деньги Лиры', undefined, 'Симпатия Лиры', 'リラの好感度', { who: ['a2'] }]);
  const u = await people.unlockShown(ID, await sceneUnlock.unlock(ID, 'm4e1p0', null, null), 'ru');
  assert.deepStrictEqual(u.need.map((n) => [n.kind, n.name, n.orig]), [['sw', 'Шун заблудился', '⑦－シュンが道に迷い中'], ['item', 'Противоядие', '毒消し草']]);
});

// ---- все игры: подписи говорящего — «\n<Имя>текст» одной строкой не выпадает из прохода
test('все игры, подписи: «\\n<Имя>текст» одной строкой не выпадает из прохода; отпечаток описания прежнего человека тот же', async (t) => {
  const ID = 'Spk_Drop';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  const ctx = { subst: (s) => String(s ?? ''), faceActor: new Map() };
  const say = (name, ...lines) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, name] }, ...lines.map((l) => ({ code: 401, indent: 0, parameters: [l] }))];
  // Окно имени и слова за ним на одной строке: plainOf срезал окно вместе с именем, остаток терялся, и реплика без букв выпадала
  const ms = people.messagesIn([...say('', '\\n<Лира>Привет, путник!'), ...say('', '\\C[2]\\n<Лира>\\C[0]', 'Две строки')], ctx);
  assert.deepStrictEqual(ms.map((m) => [m.who, m.text, m.fresh || []]), [['Лира', 'Привет, путник!', ['Лира']], ['Лира', 'Две строки', []]],
    'вторая реплика и раньше была с текстом — она не новая');
  const before = (await people.walkOf(ID)).people.find((p) => p.src === 'Man');
  maps[1].push({ id: 9, name: 'Market', pages: [{ list: [...[1, 2, 3].flatMap((n) => say('', `\\n<Man A>Market line ${n}`)), { code: 0, indent: 0, parameters: [] }] }] });
  writeMaps();
  put('System.json', { partyMembers: [1], startMapId: 1, versionId: 2 });
  people.forget(ID);
  const after = (await people.walkOf(ID)).people.find((p) => p.src === 'Man');
  assert.deepStrictEqual([before.msgs, after.msgs], [9, 12], 'три реплики «\\n<Man A>…» теперь в счёте');
  assert.ok(after.apps.some(([pl]) => pl === 'm1e9'), 'и место, где он их говорит');
  assert.strictEqual(after.h, before.h, 'отпечаток описания — по прежним репликам: оплаченное описание не устаревает');
});

// ---- все игры: лицо героини из её сцен — peoplePics.decide, peopleCg.load/pick, hidden.peopleView
test('все игры, лицо: картинку в рост, которую показывают в сотнях мест, «только в сценах» не выкидывает — доля по хранимым местам', async (t) => {
  const peoplePics = require('../src/services/peoplePics.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'face-stand-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'img', 'pictures');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Her_a.png'), rectsPng(200, 400, [[50, 40, 150, 400, [200, 180, 160, 255]]]));
  // Видна в 200 местах (t), сводка прохода хранит первые 60 (EV_MAX): 40 из них — вне сцен, 20 — сцены галереи.
  // Доля «вне сцен» от 200 мест не сошлась бы никогда — так пропадали портреты героинь, что на экране всю игру
  const ev = Array.from({ length: 60 }, (_, i) => [`m${i + 1}e1`, i + 1]);
  const sceneEvs = new Set(ev.slice(40).map(([pl]) => pl));
  const shown = [{ id: 'her', src: 'Maren', pics: [{ n: 'her_a', f: 300, o: 300, s: 50, sh: 1, t: 200, ev }], stacks: [] }];
  const { people, full } = await peoplePics.decide({ w: {}, shown, index: { builtAt: 1 }, root, screen: { w: 816, h: 624 }, sceneEvs });
  assert.strictEqual(people.her?.k, 'stand', 'значок — голова картинки в рост');
  assert.ok(full.her?.u, 'и портрет в рост для «Её страницы»');
  // Вне сцен меньше половины хранимых мест — по-прежнему «только в сценах»
  const scenic = new Set(ev.slice(25).map(([pl]) => pl));
  assert.strictEqual((await peoplePics.decide({ w: {}, shown, index: { builtAt: 1 }, root, screen: { w: 816, h: 624 }, sceneEvs: scenic })).people.her, undefined);
});

test('все игры, лицо: спрятанная главная получает свою группу «везде» по полному составу сцен; у той, что рядом с ней, — своя', () => {
  const cgFaces = require('../src/services/peopleCg.js');
  const frame = (n, albs, tags) => [`f${n}.png`, albs, [cgFace(tags)]];
  // Шесть сцен: Канон — в каждой (из ряда «Кто в сцене» спрятана, сцены — по полному составу), её лицо — в s1–s5; рыжая Лили — в s5 и s6
  const frames = [1, 2, 3, 4, 5].map((n) => frame(n, [`s${n}`], GIRL_BLONDE)).concat([frame(6, ['s6'], GIRL_RED), frame(7, ['s5'], GIRL_RED)]);
  const of = { iro: ['s1', 's2', 's3', 's4', 's5', 's6'], lily: ['s5', 's6'] };
  const shown = [{ id: 'iro', gender: '' }, { id: 'lily', gender: 'f' }];
  assert.strictEqual(cgFaces.pick(shown, cgRig(frames, of)).size, 0, 'без отметки главной — как раньше: блондинка «везде», рыжая — ничья');
  const got = cgFaces.pick(shown, cgRig(frames, of, { lead: new Set(['iro']) }));
  assert.deepStrictEqual([got.get('iro')?.rel, got.get('iro')?.nP], ['f1.png', 5], 'главной — одна группа, самая большая; nP — в скольких её сценах');
  assert.deepStrictEqual(got.get('lily')?.alts.map((a) => a.ev), ['m5e1', 'm6e1'], 'главная есть в каждой сцене — ничьей с ней не бывает');
  // Пол — итоговый (правка владельца, слова игры, нейросеть), а не только из текста прохода: «Мужчина» снимает женское лицо
  const male = cgFaces.pick(shown, cgRig(frames, of, { lead: new Set(['iro']) }), { genderOf: (p) => (p.id === 'iro' ? 'm' : p.gender) });
  assert.deepStrictEqual([...male.keys()], ['lily']);
});

test('все игры, лицо: главный не берёт группу, если его нет почти во всех её сценах или она редка в его сценах', () => {
  const cgFaces = require('../src/services/peopleCg.js');
  const frame = (n, albs, tags) => [`f${n}.png`, albs, [cgFace(tags)]];
  const ten = Array.from({ length: 10 }, (_, i) => frame(i + 1, [`s${i + 1}`], GIRL_BLONDE));
  const s = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `s${a + i}`);
  // Герой (пол игра не назвала) — главный и есть в 6 из 10 сцен блондинки: её сцены с другими — без него. Ничьей нет
  // (героиня в ряду не подписана), «везде» главному не помеха — держит только «почти во всех её сценах» (0,85)
  assert.strictEqual(cgFaces.pick([{ id: 'hero', gender: '' }], cgRig(ten, { hero: s(1, 6) }, { lead: new Set(['hero']) })).size, 0);
  // Героиня — главная во всех десяти: лицо её
  assert.strictEqual(cgFaces.pick([{ id: 'wife', gender: '' }], cgRig(ten, { wife: s(1, 10) }, { lead: new Set(['wife']) })).get('wife')?.nP, 10);
  // Группа есть в 4 из её 20 сцен с лицами (в остальных цвет волос не виден): меньше 40 % — это другая женщина рядом с ней
  const bare = cgTags('1girl');
  const twenty = [...ten.slice(0, 4), ...Array.from({ length: 16 }, (_, i) => frame(i + 11, [`s${i + 5}`], bare))];
  assert.strictEqual(cgFaces.pick([{ id: 'ann', gender: 'f' }], cgRig(twenty, { ann: s(1, 20) }, { lead: new Set(['ann']) })).size, 0);
});

test('все игры, лицо: разбор лиц — главной её сцены по полному составу, догадки состава не в счёт (кроме said), у вида — ключ сцены', async (t) => {
  const cgFaces = require('../src/services/peopleCg.js');
  const gallery = require('../src/services/gallery.js');
  const tagsLib = require('../src/services/galleryTags.js');
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  process.env.PICTURE_PASS = '1';
  // Альбом A — две сцены (кадр a2 — во второй), B, C, D, E — по одной; лицо блондинки — в a2, b1, c1, рыжей — в e1
  const album = (key, files, ev, more = {}) => ({ key, kind: 'cg', script: 's', ev, files, ...more });
  const index = { albums: [album('ev/A', ['a1.png', 'a2.png'], 'm1e1', { scenes: [{ f: [0] }, { f: [1] }] }), album('ev/B', ['b1.png'], 'm2e1'), album('ev/C', ['c1.png'], 'm3e1'), album('ev/D', ['d1.png'], 'm4e1'), album('ev/E', ['e1.png'], 'm5e1')] };
  const cast = { scenes: { rows: Object.fromEntries(['ev/A\n0', 'ev/A\n1', 'ev/B\n0', 'ev/C\n0', 'ev/D\n0', 'ev/E\n0'].map((k) => [k, [0]])) } };
  const items = { 'a1.png\n9': [], 'a2.png\n9': [cgFace(GIRL_BLONDE)], 'b1.png\n9': [cgFace(GIRL_BLONDE)], 'c1.png\n9': [cgFace(GIRL_BLONDE)], 'd1.png\n9': [], 'e1.png\n9': [cgFace(GIRL_RED)] };
  const gal = {
    faces: { available: true, version: 'f1' }, facesPath: () => '', passLoad: async () => ({ items }), faceFrames: (ix, c) => gallery.faceFrames(ix, c),
    tags: { list: async () => CG_NAMES, version: 'wd', unpack: tagsLib.unpack, blocked: (n) => tagsLib.blocked(n) },
  };
  const row = (r, guess) => ({ row: r, ...(guess ? { guess } : {}) });
  // Канон спрятана из ряда: в chipOf её нет, в of — все её сцены. У Мии в B — догадка по имени, в E — «единственная говорящая» (said)
  const scenes = {
    of: new Map([['iro', ['ev/A\n1', 'ev/B\n0', 'ev/C\n0', 'ev/D\n0'].map((r) => row(r))], ['mia', [row('ev/B\n0', 'name'), row('ev/E\n0', 'said')]]]),
    chipOf: new Map([['mia', [row('ev/B\n0', 'name'), row('ev/E\n0', 'said')]]]),
    lead: new Set(['iro']),
  };
  const cg = await cgFaces.load(gal, 'G', index, cast, scenes);
  assert.deepStrictEqual([[...cg.of.get('iro')], [...cg.of.get('mia')]], [['ev/A', 'ev/B', 'ev/C', 'ev/D'], ['ev/E']]);
  const got = cgFaces.pick([{ id: 'iro', gender: '' }, { id: 'mia', gender: 'f' }], cg);
  assert.deepStrictEqual([got.get('iro')?.rel, got.get('iro')?.r, got.get('iro')?.nP], ['a2.png', 'ev/A\n1', 3], 'ключ сцены — как у плиток и скрытых тегов: «альбом\\nномер»');
  assert.deepStrictEqual(got.get('iro').alts.map((a) => [a.ev, a.r]), [['m1e1', 'ev/A\n1'], ['m2e1', 'ev/B\n0'], ['m3e1', 'ev/C\n0']]);
  // Прежний вызов (of — как в ряду): у главной сцен нет — лица нет, как раньше
  assert.strictEqual(cgFaces.pick([{ id: 'iro', gender: '' }], await cgFaces.load(gal, 'G', index, cast, { ...scenes, of: scenes.chipOf })).has('iro'), false);
});

test('все игры, лицо: голова из CG главнее спрайта карты, спрайт — в sp; у безымянной роли, при двух сценах и у картинки врага — как раньше', async (t) => {
  const peoplePics = require('../src/services/peoplePics.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'face-cg-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = (sub) => { const d = path.join(root, 'img', sub); fs.mkdirSync(d, { recursive: true }); return d; };
  // Лист 12×8 клеток 48×48: светлые фигуры у персонажей 0, 1, 2; высокий враг Orc
  const cell = (i) => [(i % 4) * 144 + 48 + 10, Math.floor(i / 4) * 192 + 8, (i % 4) * 144 + 48 + 38, Math.floor(i / 4) * 192 + 44, [230, 200, 120, 255]];
  fs.writeFileSync(path.join(dir('characters'), 'People1.png'), rectsPng(576, 384, [cell(0), cell(1), cell(2)]));
  fs.writeFileSync(path.join(dir('enemies'), 'Orc.png'), rectsPng(100, 220, [[20, 10, 80, 220, [120, 160, 90, 255]]]));
  const shown = [
    { id: 'iro', src: 'Kanon', sprite: { f: 'People1', i: 0 } },
    { id: 'cust', src: 'Customer', sprite: { f: 'People1', i: 1 } },
    { id: 'lan', src: 'Lan', sprite: { f: 'People1', i: 2 } },
    { id: 'orc', src: 'Orc', enemy: 'Orc' },
    { id: 'nana', src: 'Nana' },
  ];
  // Голова из сцен (peopleCg.pick): nP — в скольких её сценах группа лиц
  const head = (n, nP) => ({ rel: `@cg/s${n}.png`, crop: [10, 10, 60, 60], alts: [{ ev: `m${n}e1`, rel: `@cg/s${n}.png`, crop: [10, 10, 60, 60], r: `ev/S${n}\n0` }], gender: 'f', nP, r: `ev/S${n}\n0` });
  const cg = new Map([['iro', head(1, 5)], ['cust', head(2, 4)], ['lan', head(3, 2)], ['orc', head(4, 6)], ['nana', head(5, 2)]]);
  const input = { w: {}, shown, index: null, root, screen: { w: 816, h: 624 }, sceneEvs: new Set(), cg, named: (p) => p.id !== 'cust' };
  const kinds = (people) => Object.fromEntries(Object.entries(people).map(([k, v]) => [k, v.k]));
  const before = (await peoplePics.decide({ ...input, cg: new Map() })).people;
  assert.deepStrictEqual(kinds(before), { iro: 'sprite', cust: 'sprite', lan: 'sprite', orc: 'enemy' });
  const { people, crops } = await peoplePics.decide(input);
  assert.deepStrictEqual(kinds(people), { iro: 'cg', cust: 'sprite', lan: 'sprite', orc: 'enemy', nana: 'cg' }, 'безымянная роль, две сцены, враг — как раньше; без картинки — голова последней');
  assert.deepStrictEqual([people.iro.sp, people.iro.spoil, people.iro.r, people.iro.alts], [before.iro.u, 1, 'ev/S1\n0', [['m1e1', people.iro.u, 'ev/S1\n0']]]);
  assert.deepStrictEqual(crops[people.iro.sp], { rel: 'img/characters/People1.png', crop: [48, 0, 48, 48], out: 0 }, 'вырезка спрайта остаётся — для «Без спойлеров»');
  assert.strictEqual('sp' in people.nana, false, 'спрайта не было — нечего хранить');
  // Кто не безымянная роль — знает проход людей (people.js, namelessOf); не сказал — голова спрайт не заменяет
  assert.strictEqual((await peoplePics.decide({ ...input, named: undefined })).people.iro.k, 'sprite');
});

test('все игры, лицо: скрытые теги — голова из скрытой сцены: «Убирать» — спрайт карты или ничего, «Размывать» — v', async (t) => {
  await hiddenDb(t);
  const hidden = require('../src/services/hidden.js');
  const anna = { id: 'uanna', isOwner: false };
  await hidden.change(anna, { add: ['horror'] });
  // Плитки игры: e/One — с тегом horror (скрыта), e/Two — нет
  let reads = 0;
  const lib = { rowsOf: async () => { reads++; return [{ key: 'e/One', n: 0 }, { key: 'e/Two', n: 0 }]; }, rowTags: async () => [['horror'], []] };
  // u — голова из сцены r, u0 — «Без спойлеров» (из сцены r0 или спрайт с px0), sp — спрайт карты
  const a = { u: 'h1', spoil: 1, cg: 1, r: 'e/One\n0', sp: 's1', u0: 'h2', r0: 'e/Two\n0' };
  const b = { u: 'h3', spoil: 1, cg: 1, r: 'e/One\n0', u0: 'h3', r0: 'e/One\n0' };
  const c = { u: 'h4', spoil: 1, cg: 1, r: 'e/Two\n0', sp: 's4', u0: 's4', px0: 1 };
  const view = { people: [{ id: 'a', pic: a }, { id: 'b', pic: b }, { id: 'c', pic: c }], places: [] };
  const cut = await hidden.peopleView(anna, 'G', view, lib);
  assert.deepStrictEqual(cut.people[0].pic, { spoil: 1, cg: 1, sp: 's1', u: 's1', px: 1, u0: 'h2', r0: 'e/Two\n0' }, 'вместо головы — спрайт карты, ранний вид из открытой сцены остаётся');
  assert.strictEqual('pic' in cut.people[1], false, 'спрайта нет — буква');
  assert.strictEqual(cut.people[2].pic, c, 'сцена не скрыта — как было');
  await hidden.change(anna, { mode: 'blur' });
  const blur = await hidden.peopleView(anna, 'G', view, lib);
  assert.deepStrictEqual(blur.people.map((p) => [p.pic.v, p.pic.v0]), [['horror', undefined], ['horror', 'horror'], [undefined, undefined]], 'размывать: v у основного вида, v0 — у раннего');
  // Голов из сцен нет — сцены не читаем
  reads = 0;
  const plain = { people: [{ id: 'z', pic: { u: 'x', px: 1 } }] };
  assert.strictEqual(await hidden.peopleView(anna, 'G', plain, lib), plain);
  assert.strictEqual(reads, 0);
});

test('все игры, подписи: один разбор у прохода и плеера сцен — те же говорящие; новые строки не меняют отпечаток описания прежнего человека; служебное слово — не человек', async (t) => {
  const ID = 'Spk_One';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  const scenes = require('../src/services/galleryScenes.js');
  const SC = require('../src/services/sceneCast.js');
  const say = (name, ...lines) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, name] }, ...lines.map((l) => ({ code: 401, indent: 0, parameters: [l] }))];
  const before = (await people.walkOf(ID)).people.find((p) => p.src === 'Man');
  // Игра теперь пишет «Имя: текст» (больше 20 % реплик): Chiyo и Haruki — люди; «Man A: …» — реплики уже знакомого Man
  const lines = [...[1, 2, 3, 4, 5, 6].flatMap((n) => [`Chiyo: Chiyo line ${n}`, `Haruki: Haruki line ${n}`]), 'Man A: Market talk 1', 'Man A: Market talk 2', 'View: Room 1', 'View: Room 2', 'View: Room 3'];
  maps[1].push({ id: 9, name: 'Market', pages: [{ list: [...lines.flatMap((l) => say('', l)), { code: 0, indent: 0, parameters: [] }] }] });
  writeMaps();
  put('System.json', { partyMembers: [1], startMapId: 1, versionId: 2 });
  people.forget(ID);
  const w = await people.walkOf(ID);
  assert.ok(w.dict && w.dict.style.colon >= 0.2, JSON.stringify(w.dict && w.dict.style));
  const of = (src) => w.people.find((p) => p.src === src);
  assert.deepStrictEqual([of('Chiyo')?.msgs, of('Haruki')?.msgs, of('Man').msgs, !!of('View')], [6, 6, before.msgs + 2, false], '«View» — служебное слово');
  assert.strictEqual(of('Man').h, before.h, 'реплики, что дал новый разбор, в отпечаток не входят: оплаченное описание не устаревает');
  // Плеер сцен с тем же словарём даёт тех же говорящих, и каждый — человек прохода (ряд «Кто в сцене» без имён без человека)
  const ctx = { subst: (s) => String(s ?? ''), faceActor: new Map(), game: { vars: w.dict.vars, generic: w.dict.generic, actorName: new Map(), party: [] }, dict: w.dict };
  for (const l of [...lines, '\\n<Man A>Hi', '\\n <Man B> Yo', '【Haruki】', 'Chiyo「Hey」']) {
    const a = scenes.speech([l, 'next line'], '', {}, [], w.dict).who;
    const b = people.messagesIn(say('', l, 'next line'), ctx)[0]?.names?.[0] || '';
    assert.strictEqual(SC.norm(a) || '', b, l);
    if (b) assert.ok(w.variants[b], `${b} — человек прохода`);
  }
});

test('все игры, подписи: проход без словаря (старый people.json) — вкладка и строки людей работают, плеер — только однозначные формы', async (t) => {
  const ID = 'Spk_Old';
  const { people } = await peopleRig(t, ID);
  const gallery = require('../src/services/gallery.js');
  const speakers = require('../src/services/speakers.js');
  await people.walkOf(ID);
  const file = path.join(gallery.mediaDir, ID, 'people.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(saved.dict, 'новый проход хранит словарь');
  delete saved.dict;
  fs.writeFileSync(file, JSON.stringify(saved));
  people.forget(ID);
  const v = await people.view(ID, null, 'ru', { owner: true });
  assert.deepStrictEqual(v.people.map((p) => p.src).sort(), ['Hero', 'Man', 'ゴブリン', 'リラ']);
  assert.strictEqual(await speakers.dictWait(ID), null);
  assert.strictEqual(speakers.dictOf(ID), null);
  assert.ok(await people.lineKey(ID, 'm1e1', 1), 'строка описания находит реплику и без словаря');
});

test('все игры, немые сцены: догадка не делает встреченным и не зовёт «Дальше с ней» — похожие кадры, имя из файла и из имени события; имя в названии альбома — делает; сцены считаются все', async (t) => {
  const ID = 'People_Quiet';
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const { createJournal } = require('../src/utils/journal.js');
  // Мирела говорит только в городе (девять реплик — из заметных говорящих), Ира там не была
  maps[1].push({ id: 9, name: 'Well', pages: [{ list: [...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, 'Mirela'] }, { code: 401, indent: 0, parameters: [`Well line ${n}`] }]), { code: 0, indent: 0, parameters: [] }] }] });
  writeMaps();
  const albums = [{ key: 'events/ce1', kind: 'cg', script: true, ev: 'ce1', files: ['a.png'] },
    { key: 'events/00010/Bath', kind: 'cg', script: true, ev: 'ce2', files: ['x.png'] }, { key: 'events/00011/Mirela night', kind: 'cg', script: true, ev: 'ce3', files: ['y.png'] },
    { key: 'events/00012/Dream', kind: 'cg', script: true, ev: 'ce4', files: ['z.png'] }, { key: 'events/00013/Room', kind: 'cg', script: true, ev: 'ce5', title: 'Mirela in the bath', files: ['v.png'] }];
  t.mock.method(gallery, 'cached', async () => ({ scripts: 'scripts-1', albums }));
  const q = (more) => ({ say: [], said: [], like: [], ...more });
  t.mock.method(gallery, 'cast', async () => ({ scenes: { names: [['リラ', 2]], rows: { 'events/ce1\n0': [0] }, quiet: {
    'events/00010/Bath\n0': q({ files: ['mirela_body', 'mirela_face'] }), 'events/00011/Mirela night\n0': q(), 'events/00012/Dream\n0': q({ like: ['Mirela'] }), 'events/00013/Room\n0': q(),
  } } }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'people-quiet-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ira = createJournal(dir);
  t.mock.method(personStores, 'storesFor', () => ({ journal: ira }));
  const IRA = { id: 'u0123456789abcdef' };
  // Ира нашла сцену по файлам кадров и сцену из похожих кадров; сцена с именем в имени события — не найдена
  for (const k of ['ce:2', 'ce:4']) await ira.add(ID, { kind: 'scene', label: k, key: k });
  let mir = personOf(await people.view(ID, IRA, 'ru'), 'Mirela');
  assert.deepStrictEqual([mir.scenes, mir.found, mir.met], [4, 2, false], 'все четыре сцены — её, но встреченной по догадке она не стала');
  // «Дальше с ней» — не сцена с именем в имени события (может быть не она), а та, где имя в названии альбома
  assert.strictEqual((await people.nextOf(ID, IRA, mir.id, 'ru')).ev, 'ce5');
  await ira.add(ID, { kind: 'scene', label: 'ce:3', key: 'ce:3' });
  assert.strictEqual(personOf(await people.view(ID, IRA, 'ru'), 'Mirela').met, false);
  await ira.add(ID, { kind: 'scene', label: 'ce:5', key: 'ce:5' });
  mir = personOf(await people.view(ID, IRA, 'ru'), 'Mirela');
  assert.deepStrictEqual([mir.found, mir.met], [4, true], 'название альбома видит игрок — по нему встречена');
});

test('все игры, немые сцены: «Места» — сцена общего события на картах понятных путей «Как открыть» (sceneMapsOf): комната воспоминаний её не получает; разбор не собран — как раньше', async (t) => {
  const ID = 'People_Places';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  // Ночную сцену (общее событие 1) зовут из пещеры и из «Hall of Memory» — комнаты воспоминаний (служебная карта, но место по имени)
  put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Tavern', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: 'Cave', order: 4 }, { id: 5, name: 'Hall of Memory', order: 5 }]);
  maps[5] = [{ id: 1, name: 'Replay', pages: [{ list: [{ code: 117, indent: 0, parameters: [1] }, { code: 0, indent: 0, parameters: [] }] }] }];
  writeMaps();
  const placesOf = (v) => Object.fromEntries(v.places.filter((p) => p.scenes).map((p) => [p.src, p.scenes]));
  // Разбор игры ещё не собран: «Места» его не ждут — одна-две зовущие карты, как было
  assert.deepStrictEqual(placesOf(await people.view(ID, null, 'ru')), { Cave: 2, 'Hall of Memory': 1 });
  await sceneUnlock.sceneMapsOf(ID);
  assert.deepStrictEqual(placesOf(await people.view(ID, null, 'ru')), { Cave: 2 }, 'сцена — в пещере, где её и открывают');
  // Гость альбома — на карте своего события, и встречен он или нет — тоже по нему (Нора видела ночную сцену, ce1); гость без события — на карте альбома
  const scenes = [{ t: 'А', f: [0] }, { t: 'Б', f: [0], ev: 'm2e1p0' }, { t: 'В', f: [0], ev: 'ce1' }, { t: 'Г', f: [0] }];
  t.mock.method(require('../src/services/gallery.js'), 'cached', async () => ({ scripts: 'scripts-2', albums: [{ key: 'events/m4e1', kind: 'cg', script: true, ev: 'm4e1p0', files: ['b.png'], scenes }] }));
  const at = (await people.view(ID, PEOPLE_NORA, 'ru')).places.filter((p) => p.scenes);
  assert.deepStrictEqual(at.map((p) => [p.src, p.scenes, p.found]), [['Tavern', 1, 0], ['Cave', 3, 1]]);
});

// ---- все игры: сервер людей для лица и игры — portraitsOf (пол в ключе, главная, named), view (pic, cells, more), gallery.faceFrames, gameHints.people (quiet)
// Стенд лиц из CG сцен на «Кто есть кто» (peopleRig): разбор картинок включён, разметчик подменён. scenes(список, таблица): список —
// [ключ альбома, событие, лицо в кадре], кадр «ключ.png» в папке игры; таблица — cast.scenes («Кто в сцене»)
async function ch6FaceRig(t, ID) {
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  process.env.PICTURE_PASS = '1';
  const rig = await peopleRig(t, ID);
  const gallery = require('../src/services/gallery.js');
  const realFaces = gallery.faces;
  const realTags = gallery.tags;
  t.after(() => { gallery.faces = realFaces; gallery.tags = realTags; });
  // Тест «CG карточки у размеченной игры» снимает gallery.tags совсем (delete): тогда — сам модуль разметчика
  gallery.faces = Object.create(realFaces || {}, { available: { value: true }, version: { value: realFaces?.version || 'f1' } });
  gallery.tags = Object.create(realTags || require('../src/services/galleryTags.js'), { list: { value: async () => CG_NAMES }, version: { value: 'wd' }, available: { value: true } });
  const scenes = (list, table) => {
    const index = { scripts: 'scripts-1', builtAt: 7, albums: list.map(([key, ev]) => ({ key, kind: 'cg', script: true, ev, files: [`${key}.png`] })) };
    gallery.cached.mock.mockImplementation(async (x) => (x === ID ? index : null));
    gallery.cast.mock.mockImplementation(async () => ({ scenes: table }));
    for (const [key] of list) fs.writeFileSync(path.join(rig.game, `${key}.png`), rectsPng(400, 300, [[100, 60, 200, 200, [220, 200, 180, 255]]]));
    fs.mkdirSync(path.join(gallery.mediaDir, ID), { recursive: true });
    fs.writeFileSync(path.join(gallery.mediaDir, ID, 'gallery-faces.json'), JSON.stringify({ model: `${gallery.faces.version}.wd`, items: Object.fromEntries(list.map(([key, , face]) => [`${key}.png\n9`, face ? [cgFace(face)] : []])) }));
    return index;
  };
  // Спрайт карты: лист 12×8 клеток 48×48, у четвёртого персонажа — светлая фигура; событие на первой карте с этой картинкой
  const sprite = (id, name, lines) => {
    fs.mkdirSync(path.join(rig.game, 'img', 'characters'), { recursive: true });
    fs.writeFileSync(path.join(rig.game, 'img', 'characters', 'People1.png'), rectsPng(576, 384, [[490, 8, 518, 44, [230, 200, 120, 255]]]));
    rig.maps[1].push({ id, name, pages: [{ image: { characterName: 'People1', characterIndex: 3 }, list: [...lines.flat(), { code: 0, indent: 0, parameters: [] }] }] });
  };
  return { ...rig, gallery, scenes, sprite };
}
const ch6Say = (name, line, face = ['', 0]) => [{ code: 101, indent: 0, parameters: [face[0], face[1], 0, 2, name] }, { code: 401, indent: 0, parameters: [line] }];
const ch6Lines = (name, n, face) => Array.from({ length: n }, (_, k) => ch6Say(name, `${name} line ${k}`, face));
const ch6Ev = (id, name, list) => ({ id, name, pages: [{ list: [...list.flat(), { code: 0, indent: 0, parameters: [] }] }] });

test('все игры, лицо: правка «Мужчина» снимает женскую голову из сцен — пол в ключе решения, решение пересобирается', async (t) => {
  const ID = 'Ch6_Face_Gender';
  const { people, db, scenes, writeMaps } = await ch6FaceRig(t, ID);
  writeMaps();
  // Гоблин без листа лиц — в двух сценах с блондинкой; рыжая — в четырёх (фон: иначе блондинка была бы «везде»)
  scenes([['g1', 'ce1', GIRL_BLONDE], ['g2', 'm4e1', GIRL_BLONDE], ['r1', 'm1e1', GIRL_RED], ['r2', 'm1e2', GIRL_RED], ['r3', 'm2e1', GIRL_RED], ['r4', 'm2e2', GIRL_RED]],
    { names: [['ゴブリン', 1], ['リラ', 2]], rows: { 'g1\n0': [0], 'g2\n0': [0], 'r1\n0': [1], 'r2\n0': [1], 'r3\n0': [1], 'r4\n0': [1] } });
  const gob = personOf(await people.view(ID, null, 'ru'), 'ゴブリン');
  assert.strictEqual((await people.portraitsOf(ID))[gob.id]?.k, 'cg', 'пол неизвестен — женская голова его');
  await db.run("INSERT INTO game_people (game_id, lang, genders) VALUES (?, 'ru', ?)", [ID, JSON.stringify({ [gob.id]: 'm' })]);
  assert.strictEqual(personOf(await people.view(ID, null, 'ru'), 'ゴブリン').pic, undefined, 'готовое решение — до правки: view его не берёт');
  assert.strictEqual((await people.portraitsOf(ID))[gob.id], undefined, 'правка владельца главнее: мужчине женская группа лиц не идёт');
});

test('все игры, лицо: «Без спойлеров» у головы из CG — лицо найденной сцены (r0), не нашёл — спрайт карты крупными пикселями (px0); ключ решения у сборки, view и прогрева один', async (t) => {
  const ID = 'Ch6_Face_Early';
  const { people, scenes, sprite, writeMaps } = await ch6FaceRig(t, ID);
  sprite(4, 'Gate', ch6Lines('Mira', 8));
  writeMaps();
  // Мира — в трёх сценах с блондинкой: m1 — общее событие 1 (его нашла Нора), m2, m3; рыжая — фон
  scenes([['m1', 'ce1', GIRL_BLONDE], ['m2', 'm4e1', GIRL_BLONDE], ['m3', 'm2e1', GIRL_BLONDE], ['r1', 'm3e1', GIRL_RED], ['r2', 'm3e2', GIRL_RED], ['r3', 'm3e3', GIRL_RED], ['r4', 'm3e4', GIRL_RED]],
    { names: [['Mira', 3], ['リラ', 4]], rows: { 'm1\n0': [0], 'm2\n0': [0], 'm3\n0': [0], 'r1\n0': [1], 'r2\n0': [1], 'r3\n0': [1], 'r4\n0': [1] } });
  const id = personOf(await people.view(ID, null, 'ru'), 'Mira').id;
  const d = (await people.portraitsOf(ID))[id];
  assert.deepStrictEqual([d?.k, !!d?.sp, d?.alts?.[0]?.[0], d?.alts?.[0]?.[2]], ['cg', true, 'ce1', 'm1\n0'], 'голова из сцен главнее спрайта, спрайт — в sp');
  const mine = personOf(await people.view(ID, null, 'ru'), 'Mira').pic;
  assert.deepStrictEqual(mine, { u: d.u, u0: d.sp, px0: 1, spoil: 1, cg: 1, r: d.r, sp: d.sp }, 'владелец ничего не нашёл — спрайт карты, крупными пикселями');
  const nora = personOf(await people.view(ID, PEOPLE_NORA, 'ru'), 'Mira').pic;
  assert.deepStrictEqual([nora.u0, nora.r0, 'px0' in nora], [d.alts[0][1], 'm1\n0', false], 'Нора нашла общее событие 1 — голова из той сцены');
  // Прогрев узнаёт готовое решение (тот же ключ с полом) и не собирает его заново; перевод мест прогрева здесь ни к чему
  t.mock.method(require('../src/services/peopleTl.js'), 'maybe', async () => null);
  people.deps.portraits = true;
  const warm = await people.warmUp([ID], { pauseMs: 0 });
  people.deps.portraits = false;
  assert.deepStrictEqual([warm?.games, warm?.pics], [1, 0]);
});

test('все игры, лицо: спрятанная главная без листа лиц получает голову из своих сцен (portraitsOf: полный состав, кадры сцен только с ней); безымянная роль со спрайтом остаётся со спрайтом', async (t) => {
  const ID = 'Ch6_Face_Lead';
  const { people, scenes, sprite, maps, writeMaps } = await ch6FaceRig(t, ID);
  sprite(4, 'Gate', ch6Lines('Customer', 8));
  maps[1].push(ch6Ev(5, 'Square', ch6Lines('Kanon', 4)));
  writeMaps();
  // Канон — в пяти сценах, из ряда спрятана (lead): в rows этих сцен никого. Покупатель — роль, его рыжая группа — в трёх его сценах
  scenes([['i1', 'm1e5', GIRL_BLONDE], ['i2', 'm2e1', GIRL_BLONDE], ['i3', 'm2e2', GIRL_BLONDE], ['i4', 'm4e1', GIRL_BLONDE], ['i5', 'ce1', GIRL_BLONDE],
    ['c1', 'm3e1', GIRL_RED], ['c2', 'm3e2', GIRL_RED], ['c3', 'm3e3', GIRL_RED]],
  { names: [['Customer', 3]], rows: { 'c1\n0': [0], 'c2\n0': [0], 'c3\n0': [0] }, lead: [['Kanon', 5]], leadRows: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`i${n}\n0`, [0]])) });
  const v = await people.view(ID, null, 'ru');
  const [iro, cust] = ['Kanon', 'Customer'].map((s) => personOf(v, s));
  assert.deepStrictEqual([iro?.lead, cust?.nameless], [1, true]);
  const decided = await people.portraitsOf(ID);
  assert.deepStrictEqual([decided[iro.id]?.k, decided[iro.id]?.alts?.length, decided[cust.id]?.k], ['cg', 3, 'sprite']);
});

test('все игры, лицо: кадры для лиц — и альбомы, где из людей только спрятанная главная, но не больше 12 на игру, первые по оглавлению', () => {
  const gallery = require('../src/services/gallery.js');
  const album = (key, files) => ({ key, kind: 'cg', script: true, ev: 'ce1', files });
  // Ролик только с главной места не занимает; альбом с людьми ряда — как раньше, не в счёт двенадцати
  const index = { albums: [album('video', ['x.webm']), album('row', ['row/1.png', 'row/2.png', 'row/3.png']), ...Array.from({ length: 15 }, (_, n) => album(`l${n}`, [`l${n}/1.png`, `l${n}/2.png`, `l${n}/3.png`]))] };
  const leadRows = Object.fromEntries([...index.albums.filter((a) => a.key !== 'row').map((a) => [`${a.key}\n0`, [0]]), ['row\n0', [0]]]);
  const frames = gallery.faceFrames(index, { scenes: { rows: { 'row\n0': [0] }, leadRows } });
  const albums = [...new Set(frames.flatMap((f) => f.albums))];
  assert.deepStrictEqual(albums, ['row', ...Array.from({ length: 12 }, (_, n) => `l${n}`)]);
  assert.deepStrictEqual(frames.filter((f) => f.albums.includes('l0')).map((f) => f.rel), ['l0/1.png', 'l0/3.png'], 'по два кадра: первый и последний');
  assert.deepStrictEqual(gallery.faceFrames(index, { scenes: { rows: { 'row\n0': [0] } } }).map((f) => f.rel), ['row/1.png', 'row/3.png'], 'старая таблица без leadRows — как раньше');
});

// Стенд игры: Нина (таверна), Ола и Пия (город) говорят мало — их нет в списке из сорока, они в указателе; Зед — много, с десятью листами лиц
async function ch6TalkRig(t, ID) {
  const rig = await peopleRig(t, ID);
  rig.maps[2].push(ch6Ev(3, 'Corner', [...ch6Lines('Nina', 5, ['Secret', 2]), ch6Say('Nina', 'Nina other', ['Secret', 3])]));
  rig.maps[1].push(ch6Ev(4, 'Well', [...ch6Lines('Ola', 4, ['Secret', 3]), ...ch6Lines('Ola', 2, ['Secret', 4]), ...ch6Lines('Pia', 3, ['Secret', 4])]),
    ch6Ev(5, 'Hall', Array.from({ length: 10 }, (_, k) => ch6Lines('Zed', 3, [`Z${k}`, 0])).flat()));
  rig.writeMaps();
  return rig;
}

test('все игры, сервер игры: проход пишет свои клетки лиц человека — клетка, что в репликах с именем носил он (от 3 раз и 80 %), лист, что носил только он; не больше 8; игре — у списка и указателя', async (t) => {
  const ID = 'Ch6_Cells';
  const { people } = await ch6TalkRig(t, ID);
  const w = await people.walkOf(ID);
  const cells = (src) => w.people.find((p) => p.src === src)?.cells;
  // Secret#3: Ола 4 из 5 — её; Secret#4: Пия 3 из 5 — ничья; лист Secret носили трое. Лист Actor1 у реплик — только Лира (клетка отдельно не нужна)
  assert.deepStrictEqual([cells('Nina'), cells('Ola'), cells('Pia'), cells('リラ'), cells('Hero')], [['Secret#2'], ['Secret#3'], undefined, ['Actor1#*'], undefined]);
  assert.deepStrictEqual([cells('Zed').length, cells('Zed').every((c) => /^Z\d#\*$/.test(c))], [8, true], 'десять своих листов — восемь');
  const hints = require('../src/services/gameHints.js');
  const g = await hints.people('owner', ID, '');
  assert.deepStrictEqual([personOf(g, 'リラ').cells, personOf(g, 'Zed').cells.length, g.more.find((p) => p.src === 'Ola').cells], [['Actor1#*'], 8, ['Secret#3']]);
  assert.ok(!('cells' in personOf(await people.view(ID, null, 'ru'), 'リラ')), 'окну — без клеток');
});

test('все игры, сервер игры: указатель more — только игре: все говорящие прохода вне списка (без молчащих героев), написания, клетки и лицо, встречен — по своему «Пути»; id не повторяет список', async (t) => {
  const ID = 'Ch6_More';
  const { people } = await ch6TalkRig(t, ID);
  assert.strictEqual('more' in (await people.view(ID, null, 'ru')), false, 'окну указатель не нужен');
  const hints = require('../src/services/gameHints.js');
  const g = await hints.people(PEOPLE_NORA.id, ID, '');
  const ids = new Set(g.people.map((p) => p.id));
  assert.deepStrictEqual(g.more.map((p) => p.src).sort(), ['Nina', 'Ola', 'Pia'], 'Harold молчит — его нет; список — в people');
  assert.ok(g.more.every((p) => !ids.has(p.id)));
  const nina = g.more.find((p) => p.src === 'Nina');
  // Имя, равное src, и «не встречен» не пишем: у большой игры указатель — сотни строк (игра берёт name || src)
  assert.deepStrictEqual(nina, { id: nina.id, src: 'Nina', cells: ['Secret#2'], msgs: 6, face: { f: 'Secret', i: 2, c: 4, r: 2 }, met: true }, 'Нора была в таверне');
  assert.strictEqual('met' in g.more.find((p) => p.src === 'Ola'), false);
});

test('все игры, сервер игры: quiet — заранний запрос игры не ставит перевод мест в очередь и не отмечает язык (0 вызовов peopleTl); без quiet — как раньше', async (t) => {
  const ID = 'Ch6_Quiet';
  await ch6TalkRig(t, ID);
  const peopleTl = require('../src/services/peopleTl.js');
  const calls = [];
  t.mock.method(peopleTl, 'maybe', async (id, lang) => { calls.push(`maybe ${lang}`); return null; });
  t.mock.method(peopleTl, 'seen', (lang) => { calls.push(`seen ${lang}`); });
  const hints = require('../src/services/gameHints.js');
  const g = await hints.people('owner', ID, 'ru', { quiet: true });
  assert.deepStrictEqual([calls, g.more.length > 0], [[], true], 'тихий ответ — тот же указатель, без очереди');
  await hints.people('owner', ID, 'ru');
  assert.deepStrictEqual(calls, ['seen ru', 'maybe ru'], 'окно имени, карточка, список — как раньше');
});

test('все игры, сервер игры: имя в указателе — правка владельца первой, потом бесплатные шаги namesFor (перевод игры); имена считаются раз на проход и язык, правка — сразу', async (t) => {
  const ID = 'Ch6_More_Names';
  const { people, db, tl } = await ch6TalkRig(t, ID);
  // Игра переводится на русский: окно имени пишет «Ола» — по нему игра и найдёт её
  const looked = [];
  tl.langOf = async () => 'ru';
  tl.lookup = async (id, keys) => { looked.push(...keys); return new Map(keys.filter((k) => k === 'Ola').map((k) => [k, 'Ола'])); };
  const hints = require('../src/services/gameHints.js');
  const nameOf = (g, src) => { const p = g.more.find((x) => x.src === src); return p.name || p.src; };
  const g1 = await hints.people('owner', ID, 'ru', { quiet: true });
  assert.deepStrictEqual([nameOf(g1, 'Ola'), nameOf(g1, 'Nina')], ['Ола', 'Nina']);
  const nina = g1.more.find((p) => p.src === 'Nina').id;
  await db.run("INSERT INTO game_people (game_id, lang, edits) VALUES (?, 'ru', ?)", [ID, JSON.stringify({ [nina]: { name: 'Нина' } })]);
  const g2 = await hints.people('owner', ID, 'ru', { quiet: true });
  assert.deepStrictEqual([nameOf(g2, 'Nina'), nameOf(g2, 'Ola')], ['Нина', 'Ола'], 'правка владельца — сразу');
  assert.strictEqual(looked.filter((k) => k === 'Ola').length, 1, 'словарь игры по указателю — один раз на проход и язык');
  assert.strictEqual(nameOf(await hints.people('owner', ID, 'en', { quiet: true }), 'Ola'), 'Ola', 'другой язык — свои имена');
  assert.strictEqual(nameOf(await people.view(ID, null, 'ru', { game: true, queue: false }), 'Nina'), 'Нина');
});

test('все игры, сервер игры: старый people.json без клеток и словаря — список и указатель отвечают, полей нет; написаний в указателе не больше 6', async (t) => {
  const ID = 'Ch6_Old_Walk';
  const { people } = await ch6TalkRig(t, ID);
  const gallery = require('../src/services/gallery.js');
  const w = await people.walkOf(ID);
  // Проход прежней сборки: тот же VERSION и отметка, но без cells и dict; у Нины — девять написаний склеенных
  const old = { ...w, people: w.people.map(({ cells, ...p }) => (p.src === 'Nina' ? { ...p, alts: Array.from({ length: 9 }, (_, k) => `Nina${k}`) } : p)) };
  delete old.dict;
  fs.writeFileSync(path.join(gallery.mediaDir, ID, 'people.json'), JSON.stringify(old));
  people.forget(ID);
  const again = await people.walkOf(ID);
  assert.deepStrictEqual([again.dict, again.people.some((p) => p.cells)], [undefined, false], 'прочитан старый файл');
  const g = await require('../src/services/gameHints.js').people('owner', ID, '');
  assert.ok(g.people.length > 0 && g.people.every((p) => !('cells' in p)));
  assert.deepStrictEqual(g.more.map((p) => [p.src, 'cells' in p]).sort(), [['Nina', false], ['Ola', false], ['Pia', false]]);
  assert.deepStrictEqual(g.more.find((p) => p.src === 'Nina').spell, ['Nina', 'Nina0', 'Nina1', 'Nina2', 'Nina3', 'Nina4']);
});

test('все игры, склейка: написания одного имени, каждое своей письменностью, — один человек и при разных лицах (Neili по-английски и ネイリ по-японски, лица разными файлами) и в одних событиях (Лидия/Lidia — ветки языка); японское написание с латинскими репликами и другим лицом — как раньше, двое', async (t) => {
  const ID = 'People_Twins';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' },
    { id: 2, name: 'Neili', faceName: 'neiri1', faceIndex: 0, profile: '', nickname: '' },
    { id: 3, name: 'Лидия', faceName: '', faceIndex: 0, profile: '', nickname: '' },
    { id: 4, name: 'Mila', faceName: 'mila1', faceIndex: 0, profile: '', nickname: '' }]);
  maps[1].push(
    // Переведённая часть игры — по-английски, непереведённая — по-японски; выражения лица лежат разными файлами
    spellEv(70, [spellSay('Neili', 8, 'Hello there', ['neiri1', 0])]), spellEv(71, [spellSay('ネイリ', 6, 'こんにちは', ['neiri5', 0])]),
    // Обе ветки языка в одном событии: «говорят в одном списке команд», но каждая на своём языке
    spellEv(72, [spellSay('Лидия', 6, 'Привет'), spellSay('Lidia', 6, 'Hi')]),
    spellEv(73, [spellSay('Mila', 8, 'Hey', ['mila1', 0])]), spellEv(74, [spellSay('ミーラ', 6, 'Hey you', ['zzz9', 0])]),
  );
  writeMaps();
  const w = await people.walkOf(ID);
  const srcs = w.people.map((p) => p.src);
  for (const s of ['ネイリ', 'Lidia']) assert.ok(!srcs.includes(s), `${s} — склеен: ${srcs}`);
  for (const s of ['Neili', 'Лидия', 'Mila', 'ミーラ']) assert.ok(srcs.includes(s), `${s} — свой человек: ${srcs}`);
  const neili = w.people.find((p) => p.src === 'Neili');
  // 8 английских, 6 японских и японская реплика героя 2 из заготовки peopleRig: одна строка другого языка двойников не разводит
  assert.deepStrictEqual([neili.alts, neili.msgs], [['ネイリ'], 15]);
  assert.deepStrictEqual(w.people.find((p) => p.src === 'Лидия').alts, ['Lidia']);
  assert.ok(w.merged.some((m) => m.names.includes('ネイリ') && /languages/.test(m.by.join(' '))), JSON.stringify(w.merged));
});

test('все игры, герои: пометка автора в скобках — не часть имени («Bram (for Sprites)», «ロイ（立ち絵用）» — Wren); реплики по прежнему имени — его же; обычные скобки остаются', async (t) => {
  const ID = 'People_DevNote';
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  // Номера 8–10: у заготовки peopleRig свои реплики героя 2
  const hero = (id, name) => ({ id, name, faceName: '', faceIndex: 0, profile: '', nickname: '' });
  put('Actors.json', [null, { id: 1, name: 'Hero', faceName: 'Actor1', faceIndex: 0, profile: '', nickname: '' }, null, null, null, null, null, null,
    hero(8, 'Bram (for Sprites)'), hero(9, 'ロイ（立ち絵用）'), hero(10, 'Anna (Maid)')]);
  maps[1].push(spellEv(80, [spellSay('Bram (for Sprites)', 4, 'Hey')]), spellEv(81, [spellSay('Anna (Maid)', 4, 'Hi')]));
  writeMaps();
  const w = await people.walkOf(ID);
  const byId = Object.fromEntries(w.people.map((p) => [p.id, p]));
  assert.deepStrictEqual([byId.a8?.src, byId.a8?.msgs, byId.a9?.src, byId.a10?.src], ['Bram', 4, 'ロイ', 'Anna (Maid)']);
  assert.ok(!w.people.some((p) => p.src === 'Bram (for Sprites)'), 'второго «Bram» с пометкой нет');
});

test('кто есть кто: «Дальше с ней» — ближайшая сцена с известным путём, сцена-догадка не останавливает строку (в приложении и в игре одна); «Как открыть» при «не уверен» всё равно называет место, под замком — только где человек был', async (t) => {
  const ID = 'People_NextSure';
  const gallery = require('../src/services/gallery.js');
  const personStores = require('../src/utils/personStores.js');
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  const { createJournal } = require('../src/utils/journal.js');
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  sceneUnlock.forget(ID);
  t.after(() => sceneUnlock.forget(ID));
  const say = (text) => [{ code: 101, indent: 0, parameters: ['Actor1', 1, 0, 2, 'リラ'] }, { code: 401, indent: 0, parameters: [text] }];
  // Таверна, «Guess»: вся сцена — внутри варианта выбора с условием плагина в тексте: условие не разобрать, а место — таверна
  maps[2].push({ id: 9, name: 'Guess', pages: [{ trigger: 0, list: [{ code: 102, indent: 0, parameters: [['en(v[9]>1)Да', 'Нет'], 1] }, { code: 402, indent: 0, parameters: [0, 'en(v[9]>1)Да'] },
    ...say('ZQX guess').map((c) => ({ ...c, indent: 1 })), { code: 402, indent: 0, parameters: [1, 'Нет'] }, { code: 404, indent: 0, parameters: [] }, { code: 0, indent: 0, parameters: [] }] }] });
  // Баня в пещере ждёт «число 5 от 3», его растит Villager в городе — путь известен
  maps[1][0].pages[0].list.unshift({ code: 122, indent: 0, parameters: [5, 5, 1, 0, 1] });
  maps[4].push({ id: 3, name: 'Bath', pages: [{ conditions: { variableValid: true, variableId: 5, variableValue: 3 }, trigger: 0, list: [...say('ZQX bath'), { code: 0, indent: 0, parameters: [] }] }] });
  writeMaps();
  const albums = (await gallery.cached(ID)).albums;
  // Порядок галереи: сначала догадка, потом баня
  albums.push({ key: 'events/m2e9', kind: 'cg', script: true, ev: 'm2e9p0', files: ['g.png'] }, { key: 'events/m4e3', kind: 'cg', script: true, ev: 'm4e3p0', files: ['d.png'] });
  gallery.cast.mock.mockImplementation(async () => ({ scenes: { names: [['リラ', 4], ['ゴブリン', 1]], rows: { 'events/ce1\n0': [0], 'events/m4e1\n0': [0, 1], 'events/m2e9\n0': [0], 'events/m4e3\n0': [0] } } }));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'people-nextsure-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const nora = createJournal(path.join(root, 'j-nora'));
  for (const e of [{ kind: 'map', label: 'Tavern', mapId: 2 }, { kind: 'scene', label: 'Night', key: 'ce:1' }, { kind: 'scene', label: 'Goblins', key: '4:1:9' }]) await nora.add(ID, e);
  personStores.storesFor.mock.mockImplementation(() => ({ journal: nora, root: path.join(root, 'nora') }));
  // Не уверен — но место названо: карта «Guess» (таверна). Без сейва условие баня — «число 5 от 3»
  const guess = await sceneUnlock.unlock(ID, 'm2e9p0', PEOPLE_NORA);
  assert.deepStrictEqual(guess, { sure: false, at: { map: 'Tavern', id: 2, event: 'Guess', how: 'talk' } });
  // Под замком место — только там, где человек был (Нора в таверне была); где не была — seen: false; без места ответ как был
  assert.strictEqual(sceneUnlock.withSeen(guess, new Set([2])).at.seen, true);
  assert.strictEqual(sceneUnlock.withSeen(guess, new Set()).at.seen, false);
  assert.deepStrictEqual(sceneUnlock.withSeen({ sure: false }, new Set([2])), { sure: false });
  // Перевод места — тем же путём, что у уверенного ответа; поля need у неуверенного нет
  const shown = await people.unlockShown(ID, sceneUnlock.withSeen(guess, new Set([2])), 'ru');
  assert.strictEqual(shown.sure, false);
  assert.strictEqual(shown.at.id, 2);
  assert.ok(!('need' in shown), 'у неуверенного ответа условий нет');
  // «Дальше с ней»: первая ненайденная — догадка (m2e9p0), строка берёт баню; в приложении и в игре одна и та же
  const next = await people.nextOf(ID, PEOPLE_NORA, 'a2');
  assert.deepStrictEqual([next.ev, next.sure, next.at.map], ['m4e3p0', true, 'Cave']);
  // Бани нет — все ближайшие догадки: строки нет (sure: false), но ненайденная сцена есть
  albums.pop();
  assert.deepStrictEqual(await people.nextOf(ID, PEOPLE_NORA, 'a2'), { ev: 'm2e9p0', sure: false });
});

test('кто есть кто: первой — человек со сценами: лидер (герой, отряд) без единой сцены не встаёт впереди того, у кого сцены есть', async (t) => {
  const ID = 'People_LeadEmpty';
  const gallery = require('../src/services/gallery.js');
  const { people } = await peopleRig(t, ID);
  // У Лиры 6 сцен — главная по числу сцен; у Hero (отряд с начала, лидер) их нет
  const rows = {};
  const albums = (await gallery.cached(ID)).albums;
  for (let n = 2; n <= 7; n++) { albums.push({ key: `events/ce${n}`, kind: 'cg', script: true, ev: `ce${n}`, files: [`s${n}.png`] }); rows[`events/ce${n}\n0`] = [0]; }
  whoCast(t, gallery, { scenes: { names: [['リラ', 6], ['Hero', 0]], rows } });
  const v = await people.view(ID, null, 'ru');
  assert.deepStrictEqual(v.people.slice(0, 2).map((p) => [p.src, p.group, p.scenes, !!p.lead]), [['リラ', 'main', 6, false], ['Hero', 'main', 0, true]], 'лидер без сцен — после того, у кого сцены есть');

});

test('кто есть кто: «Её числа» без имени в названии — единственной явной героине (половина сцен и больше, не герой-заглушка), с чужими метками — никому; имя каной сверяется с латиницей по Хепберну', async (t) => {
  const heroine = require('../src/utils/heroineStats.js');
  // Пустые слова и слова числа — отдать можно; приставка-буква, номер человека, метка врага и служебная, чужое слово — нельзя
  for (const [name, want] of [['Money', true], ['所持金', true], ['Money level', true], ['所持金レベル', true], ['Savings', true], ['好感度', true], ['Trust', true],
    ['mi好感度', false], ['ぬ好感度', false], ['edgarTrust', false], ['\\N[2]の好感度', false], ['好感度_ep5', false], ['敵 好感値', false], ['【支援者】ID', false],
    ['セシル信頼度', false], ['Bertram Trust', false], ['Money 2', false], ['Horse Money', false], ['', false]]) assert.strictEqual(heroine.looseName(name), want, name);
  const vars = new Map([[1, 'Money'], [2, 'Ysolde Money'], [3, 'mi好感度'], [4, 'Bertram Money'], [5, '所持金']]);
  const people = [{ id: 'h', names: ['Hana'] }, { id: 'e', names: ['Ysolde'] }];
  const by = (lead) => Object.fromEntries([...heroine.bindStats(vars, people, lead)].map(([k, list]) => [k, list.map((x) => x.v)]));
  assert.deepStrictEqual(by(null), { e: [2] }, 'без явной героини числа без имени — ничьи');
  assert.deepStrictEqual(by({ id: 'h' }), { e: [2], h: [1, 5] }, 'её имя в названии — её число; без имени — явной героине; приставка и чужое имя — никому');

  // Целиком: «Mia» («ミア所持金» — по Хепберну), безымянные числа — Лире (у неё все сцены), «se所持金» и число врага — никому
  const ID = 'People_StatsLoose';
  const gallery = require('../src/services/gallery.js');
  const { people: svc, maps, writeMaps, put } = await peopleRig(t, ID);
  const say = (name, line) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, name] }, { code: 401, indent: 0, parameters: [line] }];
  maps[1].push({ id: 9, name: 'Mia', pages: [{ list: [...Array.from({ length: 9 }, (_, n) => say('Mia', `M line ${n}`)).flat(), { code: 0, indent: 0, parameters: [] }] }] });
  writeMaps();
  put('System.json', { partyMembers: [1], startMapId: 1, variables: ['', 'Money', 'ミア所持金', 'se所持金', '敵 所持金', 'Bertram Money'] });
  whoCast(t, gallery, { scenes: { names: [['リラ', 2]], rows: { 'events/ce1\n0': [0], 'events/m4e1\n0': [0] } } });
  const v = await svc.view(ID, null, 'ru');

  const stats = (src) => (personOf(v, src).stats || []).map((x) => x.v);
  assert.deepStrictEqual([stats('リラ'), stats('Mia')], [[1], [2]], 'Лире — число без имени, Mia — «ミア所持金»; «se所持金», число врага и «Bertram Money» — никому');
});

test('кто есть кто: склейка написаний, остаток — кириллица и латиница без героя Actors.json у обоих (Сора/Sora) только со своим лицом; «х» и «дж», звание (Сестра/Sister), человек под частью имени (Mori Saki/Saki); ложных склеек нет (без метки, лицо толпы, один разговор, роль, «Copy», два «Nana …»); правки и «разные люди» владельца', async (t) => {
  const ID = 'People_SpellRest';
  const { people, maps, writeMaps } = await peopleRig(t, ID);
  const face = (i) => ['Actor1', i];
  const on = (n, list) => maps[n].push(...list);
  // Пары по одной на карте 1 (кириллица) и 4 (латиница): в одном списке команд не говорят. Лицо — своё у каждой пары (клетки 3–6)
  on(1, [spellEv(100, [spellSay('Сора', 10, 'a', face(3))]), spellEv(102, [spellSay('Хартман', 10, 'c', face(4))]), spellEv(104, [spellSay('Сестра Марен', 10, 'e', face(5))]),
    spellEv(106, [spellSay('Mori Saki', 10, 'g', face(6))]),
    // Без метки: свои лица нет ни у кого; лицо толпы — у многих; Мари и Mary — в одном разговоре; роль; «Copy Nana»; два «Nana …»
    spellEv(108, [spellSay('Бассани', 10, 'i')]), spellEv(110, [spellSay('Ванесса', 10, 'k', face(7))]), spellEv(112, [spellSay('Guard', 10, 'm', face(7))]),
    spellEv(114, Array.from({ length: 8 }, (_, k) => [...spellSay('Мари', 1, `m${k}`, face(7)), ...spellSay('Mary', 1, `y${k}`, face(7))])),
    spellEv(116, [spellSay('Old Man', 10, 'o', face(7))]), spellEv(118, [spellSay('Copy Nana', 10, 'q', face(7))]), spellEv(120, [spellSay('Nana Sato', 10, 's', face(7))])]);
  on(4, [spellEv(101, [spellSay('Sora', 9, 'b', face(3))]), spellEv(103, [spellSay('Hartman', 9, 'd', face(4))]), spellEv(105, [spellSay('Sister Maren', 9, 'f', face(5))]),
    spellEv(107, [spellSay('Saki', 9, 'h', face(6))]), spellEv(109, [spellSay('Bassani', 9, 'j')]), spellEv(111, [spellSay('Vanessa', 9, 'l', face(7))]),
    spellEv(117, [spellSay('Man', 9, 'p', face(7))]), spellEv(119, [spellSay('Nana', 9, 'r', face(7))]), spellEv(121, [spellSay('Nana Ito', 9, 't', face(7))])]);
  writeMaps();
  const srcs = async () => (await people.walkOf(ID)).people.map((p) => p.src);
  let list = await srcs();
  const one = (a, b) => assert.strictEqual([a, b].filter((x) => list.includes(x)).length, 1, `${a} и ${b} — один человек: ${list}`);
  const two = (a, b) => assert.ok(list.includes(a) && list.includes(b), `${a} и ${b} — двое: ${list}`);
  one('Сора', 'Sora');
  one('Хартман', 'Hartman');
  one('Сестра Марен', 'Sister Maren');
  one('Mori Saki', 'Saki');
  two('Бассани', 'Bassani');
  two('Ванесса', 'Vanessa');
  two('Мари', 'Mary');
  two('Old Man', 'Man');
  two('Copy Nana', 'Nana');
  assert.ok(list.includes('Nana') && list.includes('Nana Sato') && list.includes('Nana Ito'), `«Nana» у двоих «Nana …» — не склеен: ${list}`);
  const sora = (await people.walkOf(ID)).people.find((p) => p.src === 'Сора');
  assert.deepStrictEqual([sora.was, sora.alts], [[spellId('Sora')], ['Sora']], 'ключ и написание поглощённого — в was и alts');
  // Правка под ключом поглощённого окно ещё может прислать: она — того же человека
  await people.edit(ID, 'en', spellId('Sora'), { name: 'Sola' });
  assert.strictEqual(personOf(await people.view(ID, null, 'en'), 'Сора').name, 'Sola');
  // «Это разные люди» владельца: пара не склеивается
  await people.edit(ID, 'en', spellId('Хартман'), { apart: { [spellId('Hartman')]: true } });
  await people.dropGame(ID);
  list = await srcs();
  two('Хартман', 'Hartman');
  one('Сора', 'Sora');
});

test('кто есть кто: «не уверен» — общее событие на двух картах даёт many, карта без названия места не даёт (пустой строки в окне нет)', async (t) => {
  const ID = 'People_UnsureMany';
  const sceneUnlock = require('../src/services/sceneUnlock.js');
  const { people, maps, writeMaps, put } = await peopleRig(t, ID);
  sceneUnlock.forget(ID);
  t.after(() => sceneUnlock.forget(ID));
  const say = (text) => [{ code: 101, indent: 0, parameters: ['Actor1', 1, 0, 2, 'リラ'] }, { code: 401, indent: 0, parameters: [text] }];
  // Общее событие 2 — вся сцена за выбором с условием плагина (путь не разобрать); его зовут события на картах 2 и 4
  const guarded = [{ code: 102, indent: 0, parameters: [['en(v[9]>1)Да', 'Нет'], 1] }, { code: 402, indent: 0, parameters: [0, 'en(v[9]>1)Да'] },
    ...say('ZQX many').map((c) => ({ ...c, indent: 1 })), { code: 402, indent: 0, parameters: [1, 'Нет'] }, { code: 404, indent: 0, parameters: [] }, { code: 0, indent: 0, parameters: [] }];
  put('CommonEvents.json', [null, { id: 1, name: 'x', list: [{ code: 0, indent: 0, parameters: [] }] }, { id: 2, name: 'Guarded', list: guarded }]);
  // Вызов — внутри выбора с условием плагина: понятного пути нет, остаются карты, где сцену зовут
  const call = (id) => ({ id, name: 'Caller', pages: [{ trigger: 0, list: [{ code: 102, indent: 0, parameters: [['en(v[9]>1)Да', 'Нет'], 1] }, { code: 402, indent: 0, parameters: [0, 'en(v[9]>1)Да'] },
    { code: 117, indent: 1, parameters: [2] }, { code: 402, indent: 0, parameters: [1, 'Нет'] }, { code: 404, indent: 0, parameters: [] }, { code: 0, indent: 0, parameters: [] }] }] });
  maps[2].push(call(11));
  maps[4].push(call(12));
  // Карта 5 без названия: сцена за выбором на ней — не место
  put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Tavern', order: 2 }, { id: 3, name: 'Debug Room', order: 3 }, { id: 4, name: 'Cave', order: 4 }, { id: 5, name: '', order: 5 }]);
  maps[5] = [{ id: 1, name: 'Nameless', pages: [{ trigger: 0, list: guarded }] }];
  writeMaps();
  const many = await sceneUnlock.unlock(ID, 'ce2', PEOPLE_NORA);
  assert.strictEqual(many.sure, false);
  assert.strictEqual(many.at?.many, true, 'карт две — окно скажет «или на других»');
  assert.ok(many.at.map, 'название карты есть');
  assert.deepStrictEqual(await sceneUnlock.unlock(ID, 'm5e1p0', PEOPLE_NORA), { sure: false }, 'карта без названия — места нет');
});

test('галерея: пиксельная сцена на карте — круг кадров спрайта, который крутит сцена события, входит в оглавление альбомом-анимацией (pixel, кадры — склейки из клеток листа); лист, который крутится сам, — нет', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-sprites-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  await fsp.mkdir(path.join(game, 'img', 'characters'), { recursive: true });
  const R = (code, ...parameters) => ({ code, parameters });
  const route = (list, repeat = false) => ({ list: [...list, R(0)], repeat, skippable: false, wait: true });
  const turns = (wait) => [R(16), R(15, wait), R(17), R(15, wait), R(18), R(15, wait), R(19), R(15, wait)];
  const move = (r) => ({ code: 205, indent: 0, parameters: [0, r] });
  const page = (o = {}) => ({
    conditions: { switch1Valid: false, switch2Valid: false, variableValid: false, selfSwitchValid: false, itemValid: false, actorValid: false },
    moveType: 0, moveSpeed: 4, moveRoute: route([]), stepAnime: false, directionFix: false, walkAnime: true, trigger: 0, list: [{ code: 0, indent: 0, parameters: [] }], ...o,
    image: { tileId: 0, characterName: '', characterIndex: 0, direction: 2, pattern: 1, ...(o.image || {}) },
  });
  const dance = (name) => route([R(41, name, 0), ...turns(10)]);
  const map = { width: 17, height: 13, tilesetId: 1, data: [], events: [null,
    // Сцена: два листа по три круга, между ними реплика — альбом
    { id: 1, name: 'Dancers', x: 1, y: 1, pages: [page({ image: { characterName: '$Dancers' }, list: [move(dance('$Dancers')), move(dance('$Dancers')), move(dance('$Dancers')),
      { code: 101, indent: 0, parameters: ['', 0, 0, 2] }, { code: 401, indent: 0, parameters: ['...'] },
      move(dance('$Dancers2')), move(dance('$Dancers2')), move(dance('$Dancers2')), { code: 0, indent: 0, parameters: [] }] })] },
    // Факел крутится сам, ни одна сцена его не показывала — не альбом
    { id: 2, name: 'Torch', x: 2, y: 1, pages: [page({ image: { characterName: '!Torch' }, stepAnime: true, moveType: 3, moveRoute: route(turns(5), true) })] },
  ] };
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Square', order: 1, parentId: 0 }]));
  await fsp.writeFile(path.join(game, 'data', 'Map001.json'), JSON.stringify(map));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null]));
  await fsp.writeFile(path.join(game, 'data', 'Actors.json'), JSON.stringify([null, { id: 1, name: 'Hero', characterName: 'Hero', characterIndex: 0 }]));
  // Листы: «$» — один персонаж 3×4 клетки 96×80; в каждой клетке — своя фигура
  const sheet = (w, h, color) => rectsPng(w, h, Array.from({ length: 12 }, (_, i) => {
    const x = (i % 3) * (w / 3), y = Math.floor(i / 3) * (h / 4);
    return [x + 10, y + 8, x + w / 3 - 10, y + h / 4 - 4, [color[0], color[1] + i * 8, color[2], 255]];
  }));
  await fsp.writeFile(path.join(game, 'img', 'characters', '$Dancers.png'), sheet(288, 320, [200, 60, 90]));
  await fsp.writeFile(path.join(game, 'img', 'characters', '$Dancers2.png'), sheet(288, 320, [60, 120, 200]));
  await fsp.writeFile(path.join(game, 'img', 'characters', '!Torch.png'), sheet(144, 192, [240, 180, 40]));
  await fsp.writeFile(path.join(game, 'img', 'characters', 'Hero.png'), rectsPng(576, 384, [[10, 10, 30, 40, [90, 90, 90, 255]]]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  const sprites = index.albums.filter((a) => a.pixel);
  assert.deepStrictEqual(sprites.map((a) => [a.key.replace(/^scenes\/(m\d+e\d+)\/.*(#sprite)$/, '$1$2'), a.kind, a.anim]), [['m1e1#sprite', 'animation', true]], 'одна сцена — один альбом; факел — нет');
  const a = sprites[0];
  assert.deepStrictEqual([a.w, a.h, a.files.length, a.cover], [384, 320, 8, a.files[0]], 'окно клетки ×4, по четыре ряда двух листов');
  assert.ok(a.files.every((f) => f.startsWith('@cg/')), 'кадр — склейка из одной клетки листа');
  assert.ok(a.fps >= 2 && a.fps <= 30 && a.seq.length === a.delays.length && a.delays.every((d) => d > 0));
  // Повторная сборка не удваивает альбом
  const again = await svc.runBuild('G', { done: 0, total: 0 });
  assert.strictEqual(again.albums.filter((x) => x.pixel).length, 1);
});
