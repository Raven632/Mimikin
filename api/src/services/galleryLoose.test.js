const { test } = require('node:test');
const assert = require('node:assert/strict');
const { analyze, composeFrames, placeSources, speech } = require('./galleryScenes.js');

// Кадры, которых строгое правило не складывало (нет основы; сцена-панель без стопки), шторка вместо кадра, комната под кадром по
// настоящему замеру и чистка разметки в репликах. Данные выдуманы, маленькие списки команд
const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, op = 255) => c(231, [n, name, 0, 0, 0, 0, 100, 100, op, 0]);
const erase = (n) => c(235, [n]);
const say = (text, who = '') => [c(101, ['', 0, 0, 2, who]), c(401, [text])];
const talk = (n, word = 'реплика') => Array.from({ length: n }, (_, i) => say(`${word} ${i}`)).flat();
const name = (x) => (x.layers ? x.layers.map((l) => l.name).join('+') : x.name) + (x.floor ? '@floor' : '');

// Кадр из одних прозрачных рисунков: вид каждого — layer, замер — verdict[имя]
const loose = (list, verdict, more = {}) => {
  const info = Object.assign((n) => (n.startsWith('нет') ? null : { kind: 'layer', uses: 1, row: 1, partial: true, flat: false, ...(more[n] || {}) }),
    { figure: Object.assign((n) => (n in verdict ? verdict[n] : 'ok'), { box: (n) => (more[n] || {}).box || null }), figAsk: new Set(), rect: (p) => (more[p.name] || {}).rect || null });
  const pics = list.map((n, i) => ({ n: i + 1, name: n, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 }));
  return { got: composeFrames([{ pics, wait: 0 }], info, false, false, true).map((x) => `${name(x)}${x.loose ? '*' : ''}`), ask: [...info.figAsk] };
};

test('кадр без основы: фигура по замеру — кадр сцены (loose), а собеседник, деталь и незамеренная — нет', () => {
  assert.deepStrictEqual(loose(['герой', 'волк'], {}).got, ['герой+волк*']);
  assert.deepStrictEqual(loose(['герой', 'слёзы'], { слёзы: 'junk' }).got, ['герой+слёзы*'], 'деталь при фигуре — слой');
  assert.deepStrictEqual(loose(['слёзы'], { слёзы: 'junk' }).got, [], 'одна деталь — не кадр');
  for (const v of ['talk', 'side']) assert.deepStrictEqual(loose(['герой', 'друг'], { друг: v }).got, [], v);
  assert.deepStrictEqual(loose(['герой', 'друг'], {}, { друг: { beside: true } }).got, [], 'стоял рядом с портретом');
  assert.deepStrictEqual(loose(['герой'], {}, { герой: { row: 40 } }).got, [], 'ряд имён показывают многие события — персонаж разговора');
  assert.deepStrictEqual(loose(['герой', 'волк'], { волк: null }), { got: [], ask: ['волк'] }, 'замера нет — просим его');
  assert.deepStrictEqual(loose(['полоса', 'герой'], { полоса: 'junk' }, { полоса: { uses: 40 } }).got, ['герой*'], 'полоса, что лежит всюду, — не основа');
  // Пелена во весь экран лежит под сценами по всей игре — и где-то рядом с портретом (beside): кадру она не мешает. Лист самой сцены,
  // рисунок, то, что меньше экрана (плашка с лицом, портрет на большом холсте), и лист без замера (глаза того же портрета) — собеседник, как раньше
  const full = [0, 0, 1, 1];
  const veil = (verdict, uses, rect, box = full) => loose(['пелена', 'герой'], { пелена: verdict }, { пелена: { uses, beside: true, rect, box } }).got;
  assert.deepStrictEqual(veil('junk', 40, full), ['герой*']);
  for (const other of [['junk', 2, full], ['ok', 40, full], ['junk', 40, [0.6, 0, 0.4, 1]], ['junk', 40, [-1.8, -0.4, 3.3, 2.7], [0, 0, 0.6, 1]], ['junk', 40], ['junk', 40, full, null]]) assert.deepStrictEqual(veil(...other), [], JSON.stringify(other));
  // Почти пустой файл (чёрный лист: figure.plain — «да» или «не мерили») — не фигура: кадра нет и замера не просим
  const sheet = Object.assign(() => ({ kind: 'layer', uses: 1, row: 1, partial: false, flat: false }), { figure: Object.assign(() => null, { plain: () => null }), figAsk: new Set() });
  assert.deepStrictEqual([composeFrames([{ pics: [{ n: 1, name: 'лист', x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 }], wait: 0 }], sheet, false, false, true), sheet.figAsk.size], [[], 0]);
  // Без разрешения (loose) кадра нет, как раньше
  const info = Object.assign(() => ({ kind: 'layer', uses: 1, partial: true, flat: false }), { figure: () => 'ok' });
  assert.deepStrictEqual(composeFrames([{ pics: [{ n: 1, name: 'герой', x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 }], wait: 0 }], info), []);
});

// Разбор сцен целиком: вид картинки — по имени (cg — кадр, det — деталь, всё прочее — слой), экран 1000×600, у карты есть комната
const run = (lists, { figure = () => 'ok', solid = null, plain = null, partial = () => true, kind = null, more = [] } = {}) => {
  const kindOf = kind || ((n) => (/^cg/.test(n) ? 'cg' : 'layer'));
  const names = [...new Set([...lists.flat().filter((x) => x.code === 231).map((x) => x.parameters[1]), ...more])];
  const fig = Object.assign((n) => figure(n), { box: () => null, ...(solid ? { solid } : {}), ...(plain ? { plain } : {}) });
  const sources = lists.map((list, i) => ({ id: `m1e${i + 1}p0`, name: `Сцена ${i + 1}`, where: '', at: { map: 3, x: 5, y: 6, how: 'A' }, list: [...list, c(0)] }));
  const out = analyze(sources, [], kindOf, partial, names, [], () => false, null,
    { screen: { w: 1000, h: 600 }, sizeOf: () => ({ w: 1000, h: 600 }), figure: fig, floorOf: (cam) => ({ key: `k${cam.map}`, map: { id: cam.map } }) });
  return { out, frames: out.groups.map((g) => g.finished.map(name)), ask: [...(out.figAsk || [])] };
};
const played = (g) => {
  let now = null;
  return g.script.flatMap((x) => { if (x.k === 'pic') now = x.item ? name(x.item) : null; return x.k === 'say' ? [now] : []; });
};

test('сцена с настоящими кадрами берёт и кадры без основы — в альбом на своё место и под свои реплики', () => {
  const { out, frames } = run([[show(1, 'cg_a'), ...talk(2), erase(1), show(1, 'пара_1'), show(2, 'пара_2'), ...talk(2), erase(1), erase(2), show(1, 'cg_b'), ...talk(2)]], { partial: () => false });
  assert.deepStrictEqual(frames, [['cg_a', 'пара_1+пара_2', 'cg_b']]);
  assert.deepStrictEqual(played(out.groups[0]).map((x) => x && x.replace('@floor', '')), ['cg_a', 'cg_a', 'пара_1+пара_2', 'пара_1+пара_2', 'cg_b', 'cg_b']);
});

test('фигура до первой картинки сцены: разговор дольше идёт без неё — это собеседник, а не кадр', () => {
  // Гостя сменила рамка окна (не картинка сцены): на экране от сцены ничего
  const scene = (under, after) => run([[show(1, 'гость'), ...talk(under), show(1, 'рамка'), ...talk(after), show(1, 'cg_a'), ...talk(2), show(1, 'cg_b'), ...talk(2)]],
    { partial: () => false, kind: (n) => (/^cg/.test(n) ? 'cg' : n === 'рамка' ? 'other' : 'layer') });
  const guest = scene(1, 6);
  assert.deepStrictEqual(guest.frames, [['cg_a', 'cg_b']]);
  assert.deepStrictEqual(played(guest.out.groups[0]).slice(0, 7), Array(7).fill(null), 'и под репликами его нет');
  assert.deepStrictEqual(scene(4, 1).frames.map((g) => g.map((x) => x.replace('@floor', ''))), [['гость', 'cg_a', 'cg_b']]);
  // Настоящего кадра на экране нет вовсе (CG сцена только называет): собеседник и тут не кадр, даже последний
  const named = run([[show(1, 'гость'), ...talk(1), show(1, 'рамка'), ...talk(6), c(355, ['$gameSystem.unlock("cg_a", "cg_b");'])]],
    { partial: () => false, kind: (n) => (/^cg/.test(n) ? 'cg' : n === 'рамка' ? 'other' : 'layer'), more: ['cg_a', 'cg_b'] });
  assert.deepStrictEqual(named.frames, [['cg_a', 'cg_b']]);
});

test('комната под прозрачной CG: закрывает ли её сосед на холсте во весь экран, решает замер', () => {
  const scene = [show(1, 'cg_a'), show(2, 'рот_1'), ...talk(2), show(2, 'рот_2'), ...talk(2)];
  // Кадры с комнатой или без неё: вид слоя прозрачным местам не поручитель (partial — только у CG)
  const of = (solid) => run([scene], { solid, partial: (n) => /^cg/.test(n) });
  assert.deepStrictEqual(of(() => false).frames, [['cg_a+рот_1@floor', 'cg_a+рот_2@floor']]);
  assert.deepStrictEqual(of((n) => /^рот/.test(n)).frames, [['cg_a+рот_1', 'cg_a+рот_2']], 'закрывает — комнаты нет');
  const blind = of(() => null);
  assert.deepStrictEqual(blind.frames, [['cg_a+рот_1', 'cg_a+рот_2']], 'не мерили — чёрное лучше чужой комнаты');
});

test('чем закрывает сосед, не мерили — замер просим сразу у всего кадра: второй проход разбора один', () => {
  const info = Object.assign((n) => (n === 'cg' ? { kind: 'cg', uses: 1, partial: true, flat: false } : { kind: 'layer', uses: 1, partial: false, flat: false }),
    { figure: Object.assign(() => null, { solid: () => null, box: () => null }), figAsk: new Set(), floorOf: () => ({ key: 'k', map: { id: 3 } }) });
  const pic = (n, nm) => ({ n, name: nm, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  composeFrames([{ pics: [pic(1, 'cg'), pic(2, 'рот')], wait: 0, cam: { map: 3, x: 1, y: 1, how: 'A' } }], info, false, true);
  assert.deepStrictEqual([...info.figAsk].sort(), ['cg', 'рот']);
});

test('фигура, что в другой сцене стояла рядом с портретом, — собеседник: кадром не становится', () => {
  const kind = (n) => (/^cg/.test(n) ? 'cg' : /^порт/.test(n) ? 'portrait' : 'layer');
  const scene = [show(1, 'cg_a'), ...talk(2), show(1, 'друг'), ...talk(2), show(1, 'cg_b'), ...talk(2)];
  const alone = run([scene], { partial: () => false, kind });
  assert.deepStrictEqual(alone.frames, [['cg_a', 'друг@floor', 'cg_b']]);
  const met = run([scene, [show(1, 'друг'), show(2, 'портрет'), ...talk(2)]], { partial: () => false, kind });
  assert.deepStrictEqual(met.frames[0], ['cg_a', 'cg_b']);
});

test('сцена-панель помнит и кадры без стопки деталей (whole): в альбом признанной сцены идут все по порядку', () => {
  const kind = (n) => (/^дет/.test(n) ? 'layer' : /^cg/.test(n) ? 'cg' : 'other');
  const list = [show(1, 'дет_1'), show(2, 'дет_2'), ...talk(2), show(2, 'дет_3'), ...talk(2), erase(2), ...talk(2), show(2, 'дет_4'), ...talk(2)];
  const { out } = run([list], { kind });
  const [g] = out.groups;
  assert.ok(g.panel, JSON.stringify(out.groups.map((x) => x.finished.map(name))));
  assert.deepStrictEqual(g.finished.map(name), ['дет_1+дет_2', 'дет_1+дет_3', 'дет_1+дет_4'], 'сцена ли это, судят по стопкам');
  assert.deepStrictEqual((g.whole || []).map((x) => `${name(x)}${x.loose ? '*' : ''}`.replace('@floor', '')), ['дет_1+дет_2', 'дет_1+дет_3', 'дет_1*', 'дет_1+дет_4']);
});

test('те же детали стояли рядом с окном интерфейса, а потом одни: это стопка панели, а не кадр без основы', () => {
  const info = Object.assign(() => ({ kind: 'layer', uses: 1, row: 1, partial: true, flat: false }), { figure: () => 'ok', figAsk: new Set() });
  const pic = (n, nm, x = 0) => ({ n, name: nm, x, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const pair = [pic(2, 'дет_1'), pic(3, 'дет_2')];
  const got = composeFrames([{ pics: [pic(1, 'window', 600), ...pair], wait: 0 }, { pics: pair, wait: 0 }], info, true, false, true);
  assert.deepStrictEqual(got.map((x) => [name(x), !!x.loose, !!x.panel]), [['дет_1+дет_2', false, true]]);
});

test('шторка: одноцветный лист поверх кадра — помечен, сколько слоёв под ним и видно ли их без него', () => {
  const kind = (n) => (/^cg/.test(n) ? 'cg' : 'layer');
  const plain = (n) => /^лист/.test(n);
  const marks = (list, opts = {}) => run([list], { partial: () => false, kind, plain, ...opts }).out.groups[0].finished.map((x) => [name(x), x.sheet, x.twin]);
  const list = [show(1, 'cg_a'), ...talk(2), show(9, 'лист'), ...talk(1), show(1, 'cg_b'), ...talk(2), erase(9), show(1, 'cg_c'), ...talk(2)];
  assert.deepStrictEqual(marks(list), [['cg_a', undefined, undefined], ['cg_a+лист', 1, true], ['cg_b+лист', 1, undefined], ['cg_c', undefined, undefined]]);
  // Вуаль (лист не непрозрачен) и лист без замера — кадр как был; незамеренный просим замерить
  const veil = [show(1, 'cg_a'), ...talk(2), show(9, 'лист', 120), ...talk(1), show(1, 'cg_b'), ...talk(2)];
  assert.deepStrictEqual(marks(veil).map((x) => x[1]), [undefined, undefined, undefined]);
  const blind = run([list], { partial: () => false, kind, plain: () => null });
  assert.ok(blind.out.groups[0].finished.every((x) => !('sheet' in x)));
  assert.ok(blind.ask.includes('лист'), JSON.stringify(blind.ask));
});

test('комната просмотра CG («鑑賞») — не место сцены, а карта внутри такой комнаты — место: туда вкладывают и настоящие комнаты', () => {
  const scan = () => ({ calls: [], trans: [], swOn: new Set(), selfOn: new Set(), vars: new Set(), reloc: [] });
  const map = (title, up) => ({ name: title, up, w: 20, h: 15, cells: null, events: new Map([[1, { x: 4, y: 5, pages: [{ trigger: 0, cond: {}, image: true, scan: scan() }] }]]) });
  const world = { maps: new Map([[1, map('回想')], [2, map('CG鑑賞ルーム', 1)], [3, map('寝室', 1)]]), ces: new Map(), troops: [], sceneCes: new Set(), dbCe: new Map() };
  const at = placeSources([{ id: 'm2e1p0' }, { id: 'm3e1p0' }], world).map((s) => s.at || null);
  assert.deepStrictEqual(at, [null, { map: 3, x: 4, y: 5, how: 'A-' }]);
  assert.deepStrictEqual([...world.noFloor].sort(), [1, 2]);
});

test('разметка окна в реплике: <br> и <WordWrap> — не слова; чужие угловые скобки — слова игры', () => {
  const text = (...lines) => speech(lines).text;
  assert.strictEqual(text('one<br>two'), 'one two');
  assert.strictEqual(text('one <br> two\\<br>three\\br>four'), 'one two three four');
  assert.strictEqual(text('はい<br>そう'), 'はいそう');
  assert.strictEqual(text('<WordWrap>one', 'two.<br>three'), 'one two.\nthree');
  assert.strictEqual(text('She is <Taro>', 'a<b'), 'She is <Taro>\na<b');
  assert.strictEqual(speech(['one<br>two'], '', {}, [], null, true).text, 'one<br>two', 'raw — прежний разбор');
});

test('имя — один неизвестный код: реплика без имени, а не с кодом', () => {
  assert.deepStrictEqual(speech(['Hello'], '\\cname'), { who: '', text: 'Hello' });
  assert.deepStrictEqual(speech(['Hello'], 'Anna'), { who: 'Anna', text: 'Hello' });
  assert.strictEqual(speech(['Hello'], '\\cname', {}, [], null, true).who, '\\cname');
});

test('оплаченное название находится по каждому из прежних разборов: отпечатки по порядку, ближний первым', () => {
  const titles = require('./sceneTitles.js');
  const { speechLegacy } = require('./galleryScenes.js');
  const row = (steps) => titles.inputOf({ steps: steps.map((l) => ({ k: 'say', l, n: '\\cname' })), actors: [] });
  const now = row([['one<br>two']]);
  assert.strictEqual(now.text, 'one two');
  // Числа посчитал прежний код: разбор с разметкой и кодом вместо имени, потом ещё более ранний (speechLegacy)
  assert.deepStrictEqual(now.was, ['01e01a15688af15783d5', '7ecfcfa4626b9f941824']);
  // Тот же отпечаток, что считал прежний код: строка из его же разбора без имени и разметки
  assert.strictEqual(speechLegacy(['one<br>two'], '\\cname', {}, []).text, 'one<br>two');
  assert.strictEqual(titles.inputOf({ steps: [{ k: 'say', l: ['plain'], n: 'Anna' }], actors: [] }).was, undefined, 'разбор тот же — старых отпечатков нет');
});

// Полная сборка: альбом со шторкой и панель. Картинки настоящие (замер читает точки), сценарий — одно общее событие
test('сборка: кадр под шторкой в альбом не кладём, под ней новая картинка — кладём её; реплики при затемнении остаются', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const fsp = require('fs/promises');
  const os = require('os');
  const path = require('path');
  const { GalleryService } = require('./gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-loose-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data', 'js']) await fsp.mkdir(path.join(game, d), { recursive: true });
  const ff = (args, file) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...args, '-frames:v', '1', path.join(game, 'img', 'pictures', file)]);
  // Кадры — шум (по байтам настоящие CG), лист — сплошной чёрный
  for (const [n, color] of [['night', '0xd08060'], ['dawn', '0x60a0d0'], ['noon', '0x80d060']]) ff(['-f', 'lavfi', '-i', `color=c=${color}:s=816x624`, '-vf', 'format=rgb24,noise=alls=60:allf=t'], `${n}.png`);
  ff(['-f', 'lavfi', '-i', 'color=c=black:s=816x624,format=rgb24'], 'sheet7.png');
  await fsp.writeFile(path.join(game, 'js', 'plugins.js'), 'var $plugins = [];\n');
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  const list = [show(1, 'night'), ...talk(2, 'ночь'), show(9, 'sheet7'), ...talk(1, 'темно'), show(1, 'dawn'), ...talk(1, 'ещё темно'), erase(9), show(1, 'noon'), ...talk(2, 'день'), c(0)];
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Ночь', list }]));
  const svc = new GalleryService();
  const media = path.join(root, '_media');
  svc.setDependencies({ gamesDir: root, mediaDir: media });
  svc.vision = { available: false };
  const quiet = t.mock.method(console, 'log', () => {});
  const index = await svc.runBuild('G', { done: 0, total: 0 });
  quiet.mock.restore();
  const recipes = JSON.parse(await fsp.readFile(path.join(media, 'G', 'gallery-scenes.json'), 'utf8'));
  const layers = (f) => (f.startsWith('@cg/') ? recipes[f.slice(4)].map((l) => l.rel) : [f]).map((r) => path.basename(r, '.png')).join('+');
  const album = index.albums.find((a) => a.kind === 'cg' && a.script);
  assert.ok(album, JSON.stringify(index.albums.map((a) => [a.key, a.kind, a.files])));
  assert.deepStrictEqual(album.files.map(layers), ['night', 'dawn', 'noon']);
  const dir = path.join(media, 'G', index.scripts);
  const said = (await Promise.all((await fsp.readdir(dir)).map((f) => fsp.readFile(path.join(dir, f), 'utf8')))).join('\n');
  for (const w of ['ночь 1', 'темно 0', 'ещё темно 0', 'день 1']) assert.ok(said.includes(w), w);
});

test('сборка: признанная сцена-панель берёт в альбом и свой кадр без стопки (одну CG), а до ответа распознавания альбома нет', async (t) => {
  const fsp = require('fs/promises');
  const os = require('os');
  const path = require('path');
  const { GalleryService } = require('./gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-whole-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (w, h, size, alpha = false) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = alpha ? 6 : 2; b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, size - 4); return b; };
  // Детали панели — с прозрачными местами: тело и лица, эффект — лёгкий слой во весь экран; итоговая картинка — сплошная CG
  for (const n of ['base', 'look1', 'look2']) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(408, 600, 60000, true));
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'fx.png'), png(816, 624, 20000, true));
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'finale.png'), png(816, 624, 300000));
  const at = (n, file, x) => c(231, [n, file, 0, 0, x, 0, 100, 100, 255, 0]);
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null, { id: 1, name: 'Бой', list: [at(21, 'base', 408), at(22, 'look1', 408), ...talk(1), at(28, 'fx', 400), at(22, 'look2', 408), ...talk(1),
    erase(21), erase(22), erase(28), at(1, 'finale', 0), ...talk(1), c(0)] }]));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.thumb = async (id, rel) => rel;
  svc.opaqueShare = async (file) => (/finale/.test(file) ? { share: 1, cols: 1, box: [0, 0, 1, 1] } : { share: 0.3, cols: 0.3, box: [0, 0, 1, 1] });   // уже половины холста: деталь, а не тело сцены
  svc.vision = { available: true, version: 'v', score: async () => 0.9 };
  const quiet = t.mock.method(console, 'log', () => {});
  const first = await svc.runBuild('G', { done: 0, total: 0 });
  const event = (index) => index.albums.filter((a) => a.key.startsWith('events/'));
  assert.deepStrictEqual(event(first), [], 'до ответа сцены нет');
  await svc.visionPass('G');
  quiet.mock.restore();
  const [album] = event(await svc.cached('G'));
  const recipes = await svc.scenesOf('G');
  assert.deepStrictEqual(album.files.map((f) => (f.startsWith('@cg/') ? recipes[f.slice(4)].map((l) => l.name).join('+') : path.basename(f, '.png'))), ['base+look1', 'base+look2+fx', 'finale']);
});

test('под рисунками без CG лежит плотный фон — он и основа кадра: фигура стоит в своей комнате, а не на чёрном', () => {
  const verdict = Object.assign(() => 'ok', { solid: (n) => n === 'сцена_bg' });
  const info = (more) => Object.assign((n) => (n === 'сцена_bg' ? { kind: 'cg', uses: 1, partial: false, flat: false, ...more } : { kind: 'layer', uses: 1, row: 1, partial: true, flat: false }), { figure: verdict });
  const pic = (n, nm, op = 255) => ({ n, name: nm, x: 0, y: 0, o: 0, zx: 100, zy: 100, op });
  const of = (pics, more) => composeFrames([{ pics, wait: 0 }], info(more), false, false, true).map(name);
  assert.deepStrictEqual(of([pic(1, 'сцена_bg'), pic(2, 'герой')]), ['сцена_bg+герой']);
  // Фон погашен или с прозрачными местами — не основа
  assert.deepStrictEqual(of([pic(1, 'сцена_bg', 0), pic(2, 'герой')]), ['герой']);
  assert.deepStrictEqual(of([pic(1, 'сцена_bg'), pic(2, 'герой')], { partial: true }), ['герой']);
});

test('файл с движением внутри (APNG) под репликами — кадр сценария; в альбом сцены он не идёт, спрайт разговора — не кадр', () => {
  const kind = (n) => (/^cg/.test(n) ? 'cg' : /^жив/.test(n) ? 'animation' : 'layer');
  const scene = [show(1, 'cg_a'), ...talk(2), show(1, 'живая'), ...talk(2), show(2, 'слой'), ...talk(1), erase(2), show(1, 'cg_b'), ...talk(2)];
  const { out, frames } = run([scene], { partial: () => false, kind });
  assert.deepStrictEqual(frames, [['cg_a', 'cg_b']], 'альбом прежний');
  assert.deepStrictEqual(played(out.groups[0]), ['cg_a', 'cg_a', 'живая', 'живая', 'живая+слой', 'cg_b', 'cg_b']);
  // Та же картинка в восьми событиях — говорящий
  const many = run([scene, ...Array.from({ length: 7 }, (_, i) => [show(1, 'живая'), ...talk(1, `другое ${i}`)])], { partial: () => false, kind });
  assert.ok(!played(many.out.groups[0]).includes('живая'));
});

test('картинки кодами в реплике: \\PICN меняет рисунок под номером, \\PICO и \\PICE гасят и стирают — до самой реплики', () => {
  const { runList } = require('./galleryScenes.js');
  const known = ['cg_a', 'cg_b', 'cg_c'];
  const ctx = { names: known, has: (n) => known.includes(n), movies: [], audio: () => null, partial: () => false, kind: () => 'cg' };
  const under = (list) => {
    let now = '';
    return runList([...list, c(0)], [], ctx).scenario.flatMap((x) => {
      if (x.k === 'pics') now = x.pics.filter((p) => Number(p.op ?? 255) > 0).map((p) => `${p.n}:${p.name}@${p.x},${p.y}/${p.zx}`).join(' ');
      return x.k === 'say' ? [now] : [];
    });
  };
  const at = (n, file, x) => c(231, [n, file, 0, 0, x, 0, 50, 50, 255, 0]);
  assert.deepStrictEqual(under([at(2, 'cg_a', 30), ...say('раз'), ...say('\\PICN[2,cg_b]\\^два'), ...say('\\PICX[2,70]\\PICSX[2,80]три'), ...say('\\PICO[2,0]четыре')]),
    ['2:cg_a@30,0/50', '2:cg_b@30,0/50', '2:cg_b@70,0/80', '']);
  // Номер занят пустой картинкой: рисунок ставит сам код, имя бывает в кавычках
  assert.deepStrictEqual(under([at(1, 'cg_a', 0), at(2, '', 0), ...say('\\picn[2,"cg_c"]раз'), ...say('\\PICE[2]два')]), ['1:cg_a@0,0/50 2:cg_c@0,0/100', '1:cg_a@0,0/50']);
  assert.strictEqual(speech(['\\PICN[2,cg_b]\\^Привет']).text, 'Привет');
});

// Игра «G» с одним набором картинок 816×624 (плотные — CG, остальные — прозрачные слои) и своими событиями; замеры — без ffmpeg
async function sandbox(t, { cg, layers = [], sheet = '' }) {
  const fsp = require('fs/promises');
  const path = require('path');
  const { GalleryService } = require('./gallery.js');
  const root = await fsp.mkdtemp(path.join(require('os').tmpdir(), 'gallery-hearts-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const game = path.join(root, 'G');
  for (const d of ['img/pictures', 'data', 'js']) await fsp.mkdir(path.join(game, d), { recursive: true });
  let uniq = 0;
  const png = (size, alpha) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(816, 16); b.writeUInt32BE(624, 20); b[24] = 8; b[25] = alpha ? 6 : 2; b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(++uniq, size - 4); return b; };
  for (const n of cg) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(300000, false));
  if (sheet) await fsp.writeFile(path.join(game, 'img', 'pictures', `${sheet}.png`), png(3000, false));
  for (const n of layers) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(20000, true));
  await fsp.writeFile(path.join(game, 'js', 'plugins.js'), 'var $plugins = [];\n');
  const data = (name, v) => fsp.writeFile(path.join(game, 'data', `${name}.json`), JSON.stringify(v));
  await data('System', { advanced: { screenWidth: 816, screenHeight: 624 } });
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: false, version: 'v' };
  svc.prewarm = () => null;
  svc.opaqueShare = async (file) => {
    const n = path.basename(file, '.png');
    return layers.includes(n) ? { share: 0.2, cols: 0.3, box: [0.3, 0.2, 0.6, 0.8], visible: 0.2, tones: [90, 60] } : { share: 1, cols: 1, box: [0, 0, 1, 1], visible: 1, tones: n === sheet ? [0, 0] : [120, 60] };
  };
  t.mock.method(console, 'log', () => {});
  const build = async () => { const index = await svc.runBuild('G', { done: 0, total: 0 }); return { index, recipes: await svc.readJson(svc.scenesPath('G')) }; };
  return { svc, data, build, fsp };
}

test('сердечко на прежней склейке переживает пересборку: кадр ушёл в сценарий, описан, а не показан, или разбор его больше не складывает', async (t) => {
  const { svc, data, build, fsp } = await sandbox(t, { cg: ['cg_a', 'cg_b', 'cg_c', 'cg_d', 'cg_e', 'cg_f'], layers: ['det_1', 'det_2', 'det_3'], sheet: 'sheet7' });
  const wait = c(230, [60]);
  await data('CommonEvents', [null,
    { id: 1, name: 'Ночь', list: [show(1, 'cg_a'), ...talk(2, 'ночь'), show(9, 'sheet7'), ...talk(1, 'темно'), erase(9), show(1, 'cg_b'), show(2, 'det_1'), ...talk(2, 'утро'), erase(2), show(1, 'cg_c'), ...talk(2, 'день'), c(0)] },
    // Без реплик — сценария нет, и кадр под шторкой только описан
    { id: 2, name: 'Немая', list: [show(1, 'cg_d'), wait, show(9, 'sheet7'), wait, erase(9), show(1, 'cg_e'), wait, show(1, 'cg_f'), wait, c(0)] }]);
  const first = await build();
  const find = (...want) => Object.keys(first.recipes).find((h) => Array.isArray(first.recipes[h]) && first.recipes[h].map((l) => l.name).join() === want.join());
  const dark = find('cg_a', 'sheet7'), mute = find('cg_d', 'sheet7');
  assert.ok(dark && mute, JSON.stringify(Object.values(first.recipes).map((ls) => Array.isArray(ls) && ls.map((l) => l.name))));
  assert.ok(!first.index.albums.some((a) => a.files.some((f) => f === `@cg/${dark}` || f === `@cg/${mute}`)));
  assert.strictEqual(await svc.knows('G', `@cg/${mute}`), true, 'кадр описан, но не показан — открывается');

  // Прежняя сборка: склейка с лишним слоем поверх кадра, который теперь только в сценарии; кадр, которого разбор больше не даёт; кадр
  // со стёртым файлом. На второй вёл ещё более ранний переезд
  const layer = (n) => ({ name: n, rel: `img/pictures/${n}.png`, x: 0, y: 0, o: 0, zx: 100, zy: 100, op: 255 });
  const [more, alone, broken, older] = ['a', 'b', 'c', 'd'].map((x) => x.repeat(20));
  await fsp.writeFile(svc.scenesPath('G'), JSON.stringify({ ...first.recipes, [more]: [...first.recipes[dark], layer('det_3')], [alone]: ['cg_e', 'det_2', 'det_3'].map(layer), [broken]: ['cg_e', 'gone', 'det_2'].map(layer) }));
  await fsp.writeFile(svc.movedPath('G'), JSON.stringify({ [older]: alone }));
  for (const pass of ['поверх', 'ещё раз']) {
    const { recipes } = await build();
    assert.strictEqual(await svc.moved('G', `@cg/${more}`), `@cg/${dark}`, `${pass}: новый адрес — кадр сценария`);
    assert.strictEqual(await svc.knows('G', `@cg/${alone}`), true, `${pass}: описание осталось`);
    assert.deepStrictEqual(recipes[alone].map((l) => l.name), ['cg_e', 'det_2', 'det_3']);
    assert.strictEqual(await svc.moved('G', `@cg/${older}`), `@cg/${alone}`, `${pass}: цель прежнего переезда жива`);
    assert.strictEqual(await svc.knows('G', `@cg/${broken}`), false, `${pass}: файла нет — рисовать нечего`);
  }
});

test('событие говорит своё и зовёт сцену со своим альбомом: от десяти своих реплик — второй сценой того же альбома, вступление на месте', async (t) => {
  const { svc, data, build } = await sandbox(t, { cg: ['cg_a', 'cg_b', 'cg_c'] });
  await data('CommonEvents', [null, { id: 1, name: 'Сцена', list: [...['cg_a', 'cg_b', 'cg_c'].flatMap((n) => [show(1, n), ...talk(20, n)]), c(0)] }]);
  await data('MapInfos', [null, { id: 1, name: 'Дом' }]);
  const event = (id, title, ...list) => ({ id, name: title, x: id, y: 0, pages: [{ conditions: {}, image: { characterName: '' }, trigger: 0, moveType: 0, list: [...list, c(117, [1]), c(0)] }] });
  await data('Map001', { events: [null, event(1, 'Гостья', ...talk(12, 'вступление')), event(2, 'Она же', ...talk(12, 'вступление'))] });
  const { index } = await build();
  const [a, ...rest] = index.albums.filter((x) => x.script);
  assert.deepStrictEqual([rest.length, (a.scenes || []).map((x) => x.sum.l)], [0, [60, 72]], JSON.stringify(index.albums.map((x) => [x.key, x.kind, x.scenes])));
  const said = (await svc.scene('G', a.key, null, { n: 1 })).steps.filter((x) => x.k === 'say').map((x) => x.text);
  assert.deepStrictEqual([said[0], said[11], said[12], said.at(-1)], ['вступление 0', 'вступление 11', 'cg_a 0', 'cg_c 19']);
});

test('сцена со своим вступлением не вытесняет похожую, которая входит в альбом и без неё: ни одна реплика не пропадает', async (t) => {
  const { svc, data, build } = await sandbox(t, { cg: ['cg_a', 'cg_b', 'cg_c'] });
  const scene = (last) => [...['cg_a', 'cg_b'].flatMap((n) => [show(1, n), ...talk(20, n)]), show(1, 'cg_c'), ...talk(last, 'cg_c')];
  await data('CommonEvents', [null, { id: 1, name: 'Сцена', list: [...scene(20), c(0)] }]);
  await data('MapInfos', [null, { id: 1, name: 'Дом' }]);
  const event = (id, title, ...list) => ({ id, name: title, x: id, y: 0, pages: [{ conditions: {}, image: { characterName: '' }, trigger: 0, moveType: 0, list: [...list, c(0)] }] });
  // Вторая — своя запись той же сцены: на конце двух реплик нет, зато в начале четыре свои
  await data('Map001', { events: [null, event(1, 'Гостья', ...talk(12, 'вступление'), c(117, [1])), event(2, 'Другая', ...talk(12, 'вступление'), ...talk(4, 'своё'), ...scene(18))] });
  const { index } = await build();
  const [a, ...rest] = index.albums.filter((x) => x.script);
  assert.deepStrictEqual([rest.length, (a.scenes || []).map((x) => x.sum.l)], [0, [60, 74]], JSON.stringify(index.albums.map((x) => [x.key, x.kind, x.scenes])));
});
