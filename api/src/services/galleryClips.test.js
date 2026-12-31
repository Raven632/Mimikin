const { test } = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { runList, analyze } = require('./galleryScenes.js');

// Границы клипов анимации: ветки выбора («Если переменная = 0… = 11») — свои клипы со своим счётом MAX_FRAMES, одна петля и
// смена A B A B — один клип, PictureAnimation без цикла — «один круг» (once); сборка альбома пишет clips/once, а оглавление
// без отметки clipCuts пересобирается один раз. Маленькие списки команд и игра во временной папке
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, indent = 0) => c(231, [n, name, 0, 0, 0, 0, 100, 100, 255, 0], indent);
const wait = (n, indent = 0) => c(230, [n], indent);
const say = (text) => [c(101, ['', 0, 0, 2]), c(401, [text])];

// Событие-переключатель, как у Ember & Frost (m56e8): параллельная страница без реплик, ветка на каждое значение переменной 5,
// в каждой своя анимация из «Показать картинку» и «Ждать». frames — кадров в ветке; своя картинка у каждой ветки и кадра
function branches(n, frames, indent = 1) {
  const names = [];
  const list = [];
  for (let b = 0; b < n; b++) {
    list.push(c(111, [1, 5, 0, b, 0], 0));
    for (let f = 0; f < frames; f++) { const name = `b${b}_${String(f).padStart(2, '0')}`; names.push(name); list.push(show(1, name, indent), wait(4, indent)); }
    list.push(c(0, [], 1), c(412, [], 0));
  }
  list.push(c(0));
  return { names, list };
}
const run = (list, names) => analyze([{ id: 'm56e8p0', name: 'Talia', where: '', list }], [], () => 'cg', () => false, names);

test('ветки выбора по одной переменной — каждая свой клип, и MAX_FRAMES считается на ветку: последние ветки не теряются', () => {
  // 12 веток по 30 кадров: раньше всё упиралось в 200 кадров — клип из шести с половиной веток
  const { names, list } = branches(12, 30);
  const r = run(list, names);
  assert.strictEqual(r.clips.length, 12);
  assert.ok(r.clips.every((x, k) => x.finished.length === 30 && x.finished[0].name === `b${k}_00` && x.finished[29].name === `b${k}_29`));
  // Предел на всё событие остаётся: тысячи веток сборку не растянут
  // 60 веток по 30 кадров: в общий предел ARM_FRAMES = 1200 влезают 40, остальные отрезаны
  const huge = branches(60, 30);
  const cut = run(huge.list, huge.names).clips.length;
  assert.ok(cut >= 30 && cut <= 40, `клипов ${cut}`);
});

test('выбор из веток с одним-двумя кадрами — шаг счётчика, не клипы: кадры остаются общими', () => {
  // Каждая ветка показывает один кадр, цикл крутит их по очереди — это одна анимация, как и была
  const names = ['s_0', 's_1', 's_2', 's_3'];
  const body = names.flatMap((n, k) => [c(111, [1, 5, 0, k, 0], 1), show(1, n, 2), wait(6, 2), c(0, [], 2), c(412, [], 1)]);
  const list = [c(112), ...body, c(113), c(0)];
  const r = run(list, names);
  assert.strictEqual(r.clips.length, 1);
  assert.deepStrictEqual(r.clips[0].finished.map((f) => f.name).sort(), names);
});

test('«лесенка»: первая ветка — полная петля, остальные по одному кадру — один клип, как без веток', () => {
  const names = ['l_0', 'l_1', 'l_2', 'l_3', 'l_4', 's_1', 's_2'];
  const big = [c(111, [1, 5, 0, 0, 0], 1), ...['l_0', 'l_1', 'l_2', 'l_3', 'l_4'].flatMap((n) => [show(1, n, 2), wait(6, 2)]), c(0, [], 2), c(412, [], 1)];
  const step = (k, n) => [c(111, [1, 5, 0, k, 0], 1), show(1, n, 2), wait(6, 2), c(0, [], 2), c(412, [], 1)];
  const r = run([c(112), ...big, ...step(1, 's_1'), ...step(2, 's_2'), c(113), c(0)], names);
  assert.strictEqual(r.clips.length, 1);
  assert.strictEqual(r.clips[0].finished.length, 7);
});

test('малая ветка выбора с той же картинкой не плодит кадр: пауза складывается с предыдущей, как без ветки', () => {
  // Выбор — три «Если» по одному вопросу, в каждом только пауза; обход идёт по всем, как без выбора
  const arm = (k) => [c(111, [1, 5, 0, k, 0], 0), wait(6, 1), c(0, [], 1), c(412, [], 0)];
  const withIf = runList([show(1, 'q_a'), wait(6), ...arm(0), ...arm(1), ...arm(2), show(1, 'q_b'), wait(6), c(0)], [], null);
  const plain = runList([show(1, 'q_a'), wait(24), show(1, 'q_b'), wait(6), c(0)], [], null);
  assert.deepStrictEqual(withIf.frames.map((f) => f.wait), plain.frames.map((f) => f.wait));
});

test('одна петля и смена A B A B — один клип; обычные кадры вне выбора считаются как раньше', () => {
  const names = ['p_a', 'p_b', 'p_c'];
  const loop = [...say('x'), c(112), show(1, 'p_a'), wait(6), show(1, 'p_b'), wait(6), show(1, 'p_c'), wait(6), c(113), ...say('y'), c(0)];
  assert.strictEqual(run(loop, names).clips.length, 1);
  // 250 разных кадров без выбора — по-прежнему не больше MAX_FRAMES
  const many = Array.from({ length: 250 }, (_, i) => [show(1, `m_${i}`), wait(5)]).flat();
  const r = runList([...many, c(0)], [], null);
  assert.ok(r.frames.length <= 200);
});

test('PictureAnimation: клип без цикла — once, с циклом — нет', () => {
  const pa = (n, loop) => [c(357, ['PictureAnimation', 'INIT', '', { cellNumber: '3', frameNumber: '6', direction: 'number', fade: '0' }]), show(1, `l${n}_00`),
    c(357, ['PictureAnimation', 'START', '', { pictureNumber: '1', loop: String(loop), animationType: '0' }]), ...say(`${n}`), c(235, [1])];
  const names = ['l1_00', 'l1_01', 'l1_02', 'l2_00', 'l2_01', 'l2_02', 'l3_00', 'l3_01', 'l3_02'];
  const r = run([...pa(1, true), ...pa(2, false), ...pa(3, true), c(0)], names);
  assert.deepStrictEqual(r.clips.map((x) => [x.finished.length, !!x.once]), [[3, false], [3, true], [3, false]]);
});

// --- Сборка альбома и пересборка по отметке ---
async function game(t, list, count) {
  const { GalleryService } = require('./gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-clips-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'G');
  await fsp.mkdir(path.join(dir, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(dir, 'data'), { recursive: true });
  await fsp.mkdir(path.join(dir, 'js'), { recursive: true });
  let uniq = 0;
  const png = () => { const b = Buffer.alloc(200000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(816, 16); b.writeUInt32BE(624, 20); b.writeUInt32BE(++uniq, 100); return b; };
  for (const n of count) await fsp.writeFile(path.join(dir, 'img', 'pictures', `${n}.png`), png());
  await fsp.writeFile(path.join(dir, 'js', 'plugins.js'), 'var $plugins = [{"name":"PictureAnimation","status":true,"description":"","parameters":{}}];\n');
  await fsp.writeFile(path.join(dir, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Дом' }]));
  await fsp.writeFile(path.join(dir, 'data', 'Map001.json'), JSON.stringify({ events: [null, { id: 1, name: 'Ночь', pages: [{ list }] }] }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  return { svc, dir };
}

test('альбом события: PictureAnimation из трёх петель (одна без цикла) — один альбом с clips и once', async (t) => {
  const pa = (n, loop) => [c(357, ['PictureAnimation', 'INIT', '', { cellNumber: '3', frameNumber: '6', direction: 'number', fade: '0' }]), show(1, `l${n}_00`),
    c(357, ['PictureAnimation', 'START', '', { pictureNumber: '1', loop: String(loop), animationType: '0' }]), ...say(`${n}`), c(235, [1])];
  const names = ['l1_00', 'l1_01', 'l1_02', 'l2_00', 'l2_01', 'l2_02', 'l3_00', 'l3_01', 'l3_02'];
  const { svc } = await game(t, [...pa(1, true), ...pa(2, false), ...pa(3, true), c(0)], names);
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const anims = index.albums.filter((a) => a.anim && a.key.startsWith('scenes/'));
  assert.strictEqual(anims.length, 1);
  assert.strictEqual(anims[0].files.length, 9);
  assert.deepStrictEqual(anims[0].clips, [0, 3, 6]);
  assert.deepStrictEqual(anims[0].once, [1]);
  assert.strictEqual(index.clipCuts, 1);
  // cached: оглавление без отметки не берём (соберётся заново), с отметкой — берём, и повторной пересборки нет
  assert.ok(await svc.cached('G'));
  const file = svc.indexPath('G');
  const { clipCuts, ...old } = JSON.parse(await fsp.readFile(file, 'utf8'));
  svc.memo.delete('G');
  await fsp.writeFile(file, JSON.stringify(old));
  // Прежнее оглавление отдаётся сразу, пересборка — в фоновой очереди (человек «только что был»: фон её пока не начнёт)
  svc.noteHuman();
  assert.ok(await svc.cached('G'));
  assert.strictEqual(await svc.isStale('G'), true);
  assert.deepStrictEqual(svc.refreshQueue.concat(svc.refreshCurrent || []), ['G']);
});

test('альбом события: ветки выбора — clips по веткам без обрезки на 200 кадрах; одна петля — без clips', async (t) => {
  const { names, list } = branches(8, 30);
  const { svc } = await game(t, list.map((x) => ({ ...x })), names);
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const album = index.albums.find((a) => a.anim && a.key.startsWith('scenes/'));
  assert.ok(album, JSON.stringify(index.albums.map((a) => a.key)));
  assert.strictEqual(album.files.length, 240);
  assert.deepStrictEqual(album.clips, Array.from({ length: 8 }, (_, k) => k * 30));
  assert.strictEqual(album.once, undefined);
});

test('отметка clipCuts: старое оглавление с анимациями событий пересобирается один раз; без таких анимаций и свежее — нет', async (t) => {
  const { svc } = await game(t, [c(0)], []);
  const albums = (key) => [{ key, kind: 'animation', anim: true, files: ['a', 'b'] }];
  const stale = (index) => svc.kindStale('G', index);
  assert.strictEqual(await stale({ v: 42, albums: albums('scenes/m1e1/Ночь') }), true, 'нет отметки, есть анимация события');
  assert.strictEqual(await stale({ v: 42, clipCuts: 1, albums: albums('scenes/m1e1/Ночь') }), false, 'свежая сборка');
  assert.strictEqual(await stale({ v: 42, albums: albums('scenes/m1e1/Ночь#loop') }), false, 'ролик по кругу — не клипы');
  assert.strictEqual(await stale({ v: 42, albums: [...albums('scenes/m1e1/Ночь#sprite'), ...albums('scenes/m1e1/Ночь#sprite2')] }), false, 'спрайт карты — одна анимация на альбом');
  assert.strictEqual(await stale({ v: 42, albums: [{ key: 'img/pictures/x', kind: 'cg', files: ['a'] }] }), false, 'анимаций событий нет');
  assert.strictEqual(await stale({ v: 42, albums: [{ key: 'scenes/m1e1/Сцена', kind: 'cg', files: ['a'] }] }), false, 'не анимация');
});

test('анимация с сырой основой под склейками-окнами (поцелуи Dusk River): основа уходит, её показ — у двойника, обложка — первая склейка; без двойника и без окна — как было', () => {
  const { dropBaseFrame } = require('./gallery.js');
  const { playIndex } = require('./galleryPlay.js');
  const base = 'img/pictures/kiss_0001.png';
  const lay = (rel, crop) => ({ rel, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255, ...(crop ? { crop } : {}) });
  const win = [225, 0, 713, 384];
  // Склейки: основа в окне и номер поверх; «t» — двойник основы (номер 1 — тот же файл)
  const frames = {
    t: [lay(base, win), lay(base)], b: [lay(base, win), lay('img/pictures/kiss_0002.png')], c: [lay(base, win), lay('img/pictures/kiss_0003.png')],
    u: [lay(base), lay('img/pictures/kiss_0002.png')], v: [lay(base), lay('img/pictures/kiss_0003.png')],
  };
  const album = (key, files, play) => ({ key, kind: 'animation', anim: true, w: 1200, h: 768, files, cover: files[0], fps: 20, ...(play ? { play } : {}) });
  const kiss = album('scenes/ce341/■ナミと花火', [base, '@cg/t', '@cg/b', '@cg/c'], [[base, 33], ['@cg/t', 50], ['@cg/b', 50], ['@cg/c', 50], ['@cg/b', 50]]);
  // Круги (clips): метка начала круга на основе переходит к двойнику; через метку показы не сливаются
  const rounds = album('scenes/ce342/■ナミと花火２', [base, '@cg/t', '@cg/b', '@cg/c'], [[base, 33, 1], ['@cg/t', 50], ['@cg/b', 50], ['@cg/c', 40, 1], ['@cg/t', 40]]);
  const alone = album('scenes/ce202/見切り', [base, '@cg/b', '@cg/c'], [[base, 50], ['@cg/b', 50], ['@cg/c', 50]]);
  const wide = album('scenes/m41e7/Мельница', [base, '@cg/u', '@cg/v'], [[base, 583], ['@cg/u', 83], ['@cg/v', 83]]);
  const albums = [kiss, rounds, alone, wide];
  assert.strictEqual(dropBaseFrame(albums, frames), 2);
  const [a, r, l, w] = albums.map(playIndex);
  assert.deepStrictEqual([a.files, a.cover, a.seq, a.delays], [['@cg/t', '@cg/b', '@cg/c'], '@cg/t', [0, 1, 2, 1], [83, 50, 50, 50]], 'двойник показан 33 + 50 мс, как основа и он подряд');
  assert.deepStrictEqual([r.files, r.seq, r.delays, r.clips], [['@cg/t', '@cg/b', '@cg/c'], [0, 1, 2, 0], [83, 50, 40, 40], [0, 2]]);
  // Без двойника основа — свой кадр (основа без номера); склейки без окна — весь холст, как и основа: прыжка нет
  assert.deepStrictEqual([l.files[0], l.cover, w.files[0], w.cover], [base, base, base, base]);
  // Кадр основы со сдвигом или чужая основа у одной из склеек — не трогаем
  const moved = album('scenes/ce1/x', [base, '@cg/t', '@cg/m'], [[base, 33], ['@cg/t', 50], ['@cg/m', 50]]);
  assert.strictEqual(dropBaseFrame([moved], { ...frames, m: [{ ...lay(base, win), x: 4 }, lay('img/pictures/kiss_0002.png')] }), 0);
  const other = album('scenes/ce1/y', [base, '@cg/t', '@cg/z'], [[base, 33], ['@cg/t', 50], ['@cg/z', 50]]);
  assert.strictEqual(dropBaseFrame([other], { ...frames, z: [lay('img/pictures/other.png', win), lay('img/pictures/kiss_0002.png')] }), 0);
  // Альбом со сценами: их кадры — номера в files, без основы они съехали бы на один — не трогаем
  const staged = { ...album('scenes/ce343/z', [base, '@cg/t', '@cg/b', '@cg/c'], [[base, 33], ['@cg/t', 50], ['@cg/b', 50], ['@cg/c', 50]]), scenes: [{ t: 'A', f: [0, 2] }] };
  assert.strictEqual(dropBaseFrame([staged], frames), 0);
  assert.deepStrictEqual([staged.files[0], staged.scenes[0].f], [base, [0, 2]]);
  // Сцены и круги разом — тоже не трогаем: ни кадры, ни показы с метками кругов
  const both = { ...album('scenes/ce344/w', [base, '@cg/t', '@cg/b', '@cg/c'], [[base, 33, 1], ['@cg/t', 50], ['@cg/b', 50, 1], ['@cg/c', 50]]), scenes: [{ t: 'A', f: [1, 3] }] };
  const play = JSON.stringify(both.play);
  assert.strictEqual(dropBaseFrame([both], frames), 0);
  assert.deepStrictEqual([both.files.length, both.cover, JSON.stringify(both.play)], [4, base, play]);
});

test('сцены библиотеки: значок и отбор «С анимацией» — и у сцены, чьё событие или два кадра — в покадровой анимации, хоть сводка этого не знает', async (t) => {
  const { LibraryScenes, tabRows } = require('./libraryScenes.js');
  const kiss = { key: 'scenes/ce341/Kiss', kind: 'animation', anim: true, files: ['k0.png', '@cg/k1', '@cg/k2', '@cg/k3'] };
  const albums = [
    // Кадр той же анимации: событие ce341, сцена — круг один раз без реплик
    { key: 'events/12/Kiss', kind: 'cg', files: ['@cg/k2'], ev: 'ce341', script: true, sum: { l: 0, p: 13 } },
    // Без события, но два кадра анимации; один общий кадр — мало
    { key: 'events/13/Two', kind: 'cg', files: ['@cg/k1', '@cg/k3', 'x.png'], script: true, sum: { l: 4 } },
    { key: 'events/14/One', kind: 'cg', files: ['@cg/k1', 'y.png'], script: true, sum: { l: 4 } },
    // Гость альбома: события у него нет — только по своим кадрам
    { key: 'events/15/Room', kind: 'cg', files: ['@cg/k1', '@cg/k2', 'z.png'], ev: 'ce341', script: true, scenes: [{ t: 'A', f: [2], sum: { l: 1 } }, { t: 'B', f: [2], sum: { l: 1 } }, { t: 'C', f: [0, 1], sum: { l: 1 } }] },
    // Ролик-петля — не покадровая анимация
    { key: 'events/16/Movie', kind: 'video', files: ['movies/a.webm', 'movies/b.webm'], script: true, sum: { l: 1, m: 1 } },
    { key: 'scenes/ce9/Movie#loop', kind: 'animation', w: 0, h: 0, files: ['movies/a.webm', 'movies/b.webm'] },
    kiss,
  ];
  assert.deepStrictEqual(tabRows(albums, false).map((r) => [r.title, !!r.anim]), [['Kiss', true], ['Two', true], ['One', false], ['A', true], ['B', false], ['C', true], ['Movie', false]]);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rpg-libanim-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const gallery = { indexPath: (id) => path.join(dir, `${id}.json`), cached: async () => ({ albums }) };
  await fsp.writeFile(gallery.indexPath('A'), '{}');
  const ls = new LibraryScenes();
  ls.setDependencies({ gallery });
  assert.deepStrictEqual((await ls.list(['A'], { anim: true, per: 10 })).games[0].rows.map((r) => r.title), ['Kiss', 'Two', 'A', 'C']);
});
