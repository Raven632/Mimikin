// Распознавание картинок: модели, теги, поиск по картинкам, очередь разбора, склейка кадров и помощники.
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const { API, nativeFetch } = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

test('галерея: распознавание — ответы без векторов дополняются векторами, прежние ответы остаются, оглавление не пересобирается', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-embeds-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  const png = (n) => { const b = Buffer.alloc(200000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(816, 16); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(624, 20); b.writeUInt32BE(n, 200000 - 4); return b; };
  await fsp.writeFile(path.join(game, 'img', 'pictures', 'love1.png'), png(1));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Ночь', list: [c(231, [1, 'love1', 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, ['…']), c(0)] }]));
  let asked = 0;
  const make = (score, embed) => {
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.thumb = async (id, rel) => rel;
    svc.vision = { available: true, version: 'v', score: async (file, seen = {}) => { asked++; if (embed) seen.embed = embed; return score; } };
    return svc;
  };
  const read = async (svc) => JSON.parse(await fsp.readFile(svc.visionPath('G'), 'utf8'));
  // Ответ, записанный до поиска по картинкам: есть оценка, векторов нет
  const old = make(0.9, null);
  await old.runBuild('G', { done: 0, total: 0 });
  await old.visionPass('G');
  const before = await read(old);
  assert.ok(Object.keys(before.scores).length > 0 && !Object.keys(before.embeds || {}).length);
  // Новая модель отвечает иначе (0.1): оценку не меняем, вектор дописываем, оглавление не пересобираем
  const fresh = make(0.1, new Array(512).fill(0.044));
  let rebuilt = 0;
  const build = fresh.build.bind(fresh);
  fresh.build = (id) => { rebuilt++; return build(id); };
  asked = 0;
  await fresh.visionPass('G');
  const after = await read(fresh);
  assert.deepStrictEqual(after.scores, before.scores, 'прежние оценки на месте');
  assert.deepStrictEqual(Object.keys(after.embeds), Object.keys(before.scores));
  assert.deepStrictEqual([asked > 0, rebuilt], [true, 0]);
  await assert.rejects(fsp.access(`${fresh.visionPath('G')}.tmp`), 'временного файла не осталось');
  // Вектор есть — повторный проход ничего не спрашивает
  asked = 0;
  await fresh.visionPass('G');
  assert.strictEqual(asked, 0);
});

test('поиск по картинкам: лучшие из всех игр, повтор рисунка одним, кэш не больше SEARCH_GAMES игр, недописанный файл не запоминается', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-search-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: true, version: 'v' };
  svc.knows = async () => true;
  const pack = (head) => Buffer.from(Int8Array.from({ length: 512 }, (_, i) => head[i] || 0)).toString('base64');
  const save = async (id, embeds, raw) => {
    await fsp.mkdir(path.join(root, '_media', id), { recursive: true });
    await fsp.writeFile(svc.visionPath(id), raw || JSON.stringify({ version: 'v', scores: {}, embeds }));
  };
  const query = Float32Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0));
  await save('A', { 'a1.png\n1': pack([120, 120, 107]), 'a1_copy.png\n2': pack([118, 122, 107]), 'a2.png\n3': pack([80, -127, -106]), 'a3.png\n4': pack([0, 127, 106]) });
  await save('B', { 'b1.png\n1': pack([100, 100, -127]), 'b2.png\n2': pack([30, 120, 120]) });
  const found = await svc.searchPictures(query, ['A', 'B', 'Нет'], 3);
  assert.deepStrictEqual(found.rows.map((r) => `${r.game}:${r.file}`), ['A:a1.png', 'B:b1.png', 'A:a2.png'], 'копия a1 (косинус > 0,97) не в счёт');
  assert.strictEqual(found.games, 2);
  // Бессмыслица («zzqxw»): лучший кадр выделяется из всех не сильнее, чем у нейтрального запроса, — ответ пуст, игры при
  // этом считаются. У настоящего слова выделяется заметно сильнее — кадры есть. Запрос с понятиями разметчика и «Похожие»
  // этой проверке не подлежат
  await save('N', { 'n1.png\n1': pack([120]), 'n2.png\n2': pack([0, 100]), 'n3.png\n3': pack([0, 0, 100]), 'n4.png\n4': pack([0, 0, 0, 100]) });
  const neutral = Float32Array.from({ length: 512 }, (_, i) => (i === 5 ? 1 : 0));
  assert.strictEqual((await svc.searchPictures(query, ['N'], 3, { neutral })).rows[0].file, 'n1.png');
  const nothing = await svc.searchPictures(query, ['N'], 3, { neutral: query });
  assert.deepStrictEqual([nothing.rows.length, nothing.games, nothing.more], [0, 1, false]);
  assert.strictEqual((await svc.searchPictures(query, ['N'], 3, { neutral: query, groups: [[7, 8]] })).rows.length, 3);
  assert.ok((await svc.searchPictures(query, ['N'], 3, { neutral: query, exclude: { game: 'N', file: 'n4.png' } })).rows.length > 0);
  // Недописанный файл: игра пока не участвует, и пустой ответ не запомнен — дописали, и она видна
  await save('C', null, '{"version":"v","scores":{},"emb');
  assert.strictEqual((await svc.searchPictures(query, ['C'], 3)).games, 0);
  assert.ok(!svc.searchMemo.has('C'));
  await save('C', { 'c1.png\n1': pack([110]) });
  assert.deepStrictEqual((await svc.searchPictures(query, ['C'], 3)).rows.map((r) => r.file), ['c1.png']);
  // Игр в памяти не больше SEARCH_GAMES
  const { SEARCH_GAMES } = require('../src/services/gallery.js');
  const ids = [];
  for (let i = 0; i < SEARCH_GAMES + 5; i++) { ids.push(`G${i}`); await save(`G${i}`, { 'x.png\n1': pack([i % 100 + 1]) }); }
  await svc.searchPictures(query, ids, 5);
  assert.strictEqual(svc.searchMemo.size, SEARCH_GAMES);
});

test('поиск по картинкам: слова из словаря заменяются английскими — по основе, короткие ключи только целым словом или с окончанием', () => {
  const { GalleryText } = require('../src/services/galleryText.js');
  const hint = (q) => GalleryText.prototype.toEnglish.call({}, q);
  // Ложные срабатывания по началу слова; английский запрос не трогаем
  for (const q of ['садовник', 'банк', 'бандит', 'оркестр', 'картина', 'голова', 'работа', 'мечта', 'лесть', 'hundred', 'grasp', 'mannequin', 'under', 'girl in the bath',
    'regeneration', 'muttering', 'stranded', 'Unterhose']) assert.strictEqual(hint(q), q, q);
  // Целое слово и падежи; «лесть» — не «лес»
  assert.strictEqual(hint('сад'), 'garden');
  assert.strictEqual(hint('в саду'), 'в garden');
  assert.strictEqual(hint('лесом'), 'forest');
  assert.strictEqual(hint('кровью'), 'blood');
  assert.strictEqual(hint('Верёвка'), 'rope');
  assert.strictEqual(hint('Hund'), 'dog');
  assert.strictEqual(hint('Hunde'), 'dog');
  // Длинный ключ — по началу слова; самый длинный из подходящих («кровать» — не «кровь», «меч» — не «мечта»)
  assert.strictEqual(hint('драконами'), 'dragon');
  assert.strictEqual(hint('горничные'), 'maid');
  assert.strictEqual(hint('кровать'), 'bed');
  assert.strictEqual(hint('мечом'), 'sword');
  // Фразы: русское слово не остаётся рядом с английским, знаки и незнакомые слова — как были
  assert.strictEqual(hint('Горничная в платье, ночью'), 'maid в dress, night');
  assert.strictEqual(hint('Mädchen mit Kleid'), 'girl mit dress');
  assert.strictEqual(hint('Аква'), 'Аква');
});

test('поиск по картинкам: слова запроса → теги разметчика — свои синонимы, имя тега, множественное число, до трёх слов', () => {
  const { GalleryTags, pack, unpack } = require('../src/services/galleryTags.js');
  const tags = new GalleryTags();
  // Как список модели: сначала рейтинг (не «общие» — null), потом теги
  const names = [null, null, 'white_dress', 'dress', 'witch_hat', 'robe', 'ocean', 'beach', 'maid', 'cat', 'night'];
  const show = (q) => tags.concepts(q, names).map((g) => g.map((i) => names[i]).join('|'));
  assert.deepStrictEqual(show('wedding dress'), ['white_dress'], 'два слова — свой синоним, а не «dress»');
  assert.deepStrictEqual(show('witch hat'), ['witch_hat'], 'два слова — один тег');
  assert.deepStrictEqual(show('witch'), ['witch_hat|robe'], 'синоним: кадру хватит любого тега группы');
  assert.deepStrictEqual(show('sea'), ['ocean|beach']);
  assert.deepStrictEqual(show('Cats'), ['cat']);
  assert.deepStrictEqual(show('wedding dress girl'), ['white_dress'], '«girl» — без тега, его ищет CLIP');
  assert.deepStrictEqual(show('maid in dress, night'), ['maid', 'dress', 'night']);
  assert.deepStrictEqual(tags.concepts('maid', null), [], 'списка нет — без тегов');
  // Теги кадра в файле: номер и уверенность 0…255
  assert.deepStrictEqual(unpack(pack([2, 230, 1000, 51])), [2, 230, 1000, 51]);
  assert.deepStrictEqual(unpack(''), []);
});

test('поиск по картинкам: теги поднимают нужные кадры, не больше четырёх подряд из одной игры, «Ещё» и «Похожие»', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { pack: packTags } = require('../src/services/galleryTags.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-tags-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: true, version: 'v', embedModel: 'clip' };
  svc.tags = { version: 'wd', unpack: require('../src/services/galleryTags.js').unpack };
  svc.knows = async () => true;
  // Векторы разные (иначе — копии одного рисунка), близость к запросу падает по номеру
  const vec = (i) => Buffer.from(Int8Array.from({ length: 512 }, (_, k) => (k === 0 ? 100 - i : k === i + 1 ? 120 : 0))).toString('base64');
  const write = async (id, embeds, tagged) => {
    await fsp.mkdir(path.join(root, '_media', id), { recursive: true });
    await fsp.writeFile(svc.picturesPath(id), JSON.stringify({ model: 'clip', items: embeds }));
    if (tagged) await fsp.writeFile(svc.tagsPath(id), JSON.stringify({ model: 'wd', items: tagged }));
  };
  // A: шесть кадров ближе всех; у a5 — тег 7 (sword). B: два кадра подальше. Пустая строка — нечитаемый кадр
  await write('A', Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [`a${i}.png\n1`, vec(i)]).concat([['bad.png\n1', '']])), { 'a5.png\n1': packTags([7, 230]) });
  await write('B', { 'b0.png\n1': vec(10), 'b1.png\n1': vec(11) });
  // Кнопка «Что на картинках»: только игры этого человека, B без файла тегов
  assert.strictEqual(await svc.anyTagged(['B', 'A']), true);
  assert.strictEqual(await svc.anyTagged(['B']), false);
  assert.strictEqual(await svc.anyTagged([]), false);
  const query = Float32Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0));
  const files = (r) => r.rows.map((x) => x.file);
  const plain = await svc.searchPictures(query, ['A', 'B'], 8);
  assert.deepStrictEqual(files(plain), ['a0.png', 'a1.png', 'a2.png', 'a3.png', 'b0.png', 'b1.png', 'a4.png', 'a5.png'], 'пятый и шестой кадр A — после B');
  assert.strictEqual(plain.more, false);
  // Тег понятия запроса поднимает кадр над ближайшими по CLIP
  const tagged = await svc.searchPictures(query, ['A', 'B'], 3, { groups: [[7, 8]] });
  assert.strictEqual(tagged.rows[0].file, 'a5.png');
  assert.ok(tagged.rows[0].score > 1, String(tagged.rows[0].score));
  // Страницы: вторая — с третьей картинки, тот же порядок
  const page = await svc.searchPictures(query, ['A', 'B'], 3, { from: 3 });
  assert.deepStrictEqual(files(page), ['a3.png', 'b0.png', 'b1.png']);
  assert.strictEqual(page.more, true);
  // «Похожие»: сам кадр не в счёт; его вектор — из разобранного
  const like = await svc.frameVector('A', 'a2.png');
  assert.ok(Math.abs(like[0] - 0.49) < 1e-6 && Math.abs(like[3] - 0.6) < 1e-6);
  assert.ok(!files(await svc.searchPictures(like, ['A', 'B'], 8, { exclude: { game: 'A', file: 'a2.png' } })).includes('a2.png'));
  // Векторы распознавания (1–3 кадра альбома) тоже в поиске, вместе с разбором всех кадров; пустая строка разбора их
  // не затирает
  await fsp.writeFile(svc.visionPath('B'), JSON.stringify({ version: 'v', scores: {}, embeds: { 'b9.png\n1': vec(9), 'b1.png\n1': vec(11) } }));
  await write('B', { 'b0.png\n1': vec(10), 'b1.png\n1': '' });
  assert.deepStrictEqual(files(await svc.searchPictures(query, ['B'], 5)), ['b9.png', 'b0.png', 'b1.png']);
  // Игра с сотнями кадров ближе всех: всё равно четыре, потом другие игры; страницы «Ещё» — без повторов и в том же
  // порядке, что одним запросом
  const many = (n) => Buffer.from(Int8Array.from({ length: 512 }, (_, k) => (k === 0 ? 120 - (n % 20) : k === 1 + (n % 400) ? 100 : 0))).toString('base64');
  await write('F', Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`f${i}.png\n1`, many(i)])));
  const whole = files(await svc.searchPictures(query, ['F', 'A', 'B'], 30));
  assert.deepStrictEqual(whole.slice(0, 4).map((f) => f[0]), ['f', 'f', 'f', 'f']);
  assert.ok(whole.slice(4, 11).every((f) => f[0] !== 'f'), whole.join());
  assert.strictEqual(whole[11][0], 'f', 'кадры других игр кончились — снова F');
  const paged = [];
  for (const from of [0, 10, 20]) paged.push(...files(await svc.searchPictures(query, ['F', 'A', 'B'], 10, { from })));
  assert.deepStrictEqual(paged, whole);
  assert.strictEqual(new Set(paged).size, 30);
});

test('поиск по картинкам: разбор всех кадров — векторы и теги, готовое не считает, запоминает нечитаемое, без модели стоит', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-pass-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  await fsp.mkdir(path.join(root, 'G'), { recursive: true });
  const index = { albums: [
    { kind: 'cg', files: ['a.png', 'b.png', 'bad.png'] },
    { kind: 'cg', anim: true, files: ['f1.png', 'f2.png', 'f3.png'] },   // анимация — первый кадр
    { kind: 'portrait', files: ['p.png'] },                               // не CG — не в поиске
    { kind: 'animation', script: true, files: ['v1.webm', 'v2.webm', 'v3.webm'], scenes: [{ f: [0] }, { f: [2] }] },   // ролики-сцены — первый кадр каждой сцены
    { kind: 'dialogue', script: true, files: ['face.png'] },
    { kind: 'animation', script: true, spine: true, files: ['rig.json'] },
  ] };
  svc.cached = async () => index;
  svc.scenesOf = async () => ({});
  svc.contentRoot = async () => root;
  // bad.png не прочитать никогда; у flaky.png миниатюра не вышла (ffmpeg не успел) — это не навсегда
  svc.thumb = async (id, rel) => { if (rel === 'flaky.png') throw new Error('timeout'); return rel === 'bad.png' ? null : `/thumbs/${rel}`; };
  const seen = [];
  let model = true;
  svc.vision = { available: true, version: 'v', embedModel: 'clip', score: async (file, out) => { seen.push(file); if (!model) return null; out.embed = Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0)); return 0.5; } };
  svc.tags = { version: 'wd', tag: async (file) => (model ? `T:${file}` : null) };
  // Вектор, который уже посчитало распознавание, — берём готовым
  await fsp.writeFile(svc.visionPath('G'), JSON.stringify({ version: 'v', scores: {}, embeds: { 'a.png\n0': 'READY' } }));
  await svc.picturePass('G', 'embeds');
  await svc.picturePass('G', 'tags');
  const read = async (f) => JSON.parse(await fsp.readFile(f, 'utf8'));
  const emb = await read(svc.picturesPath('G'));
  assert.strictEqual(emb.model, 'clip');
  assert.deepStrictEqual(Object.keys(emb.items).sort(), ['a.png\n0', 'b.png\n0', 'bad.png\n0', 'f1.png\n0', 'v1.webm\n0', 'v3.webm\n0']);
  assert.strictEqual(emb.items['a.png\n0'], 'READY');
  assert.strictEqual(emb.items['bad.png\n0'], '', 'нечитаемый кадр — пустая строка');
  assert.deepStrictEqual(seen, ['/thumbs/b.png', '/thumbs/f1.png', '/thumbs/v1.webm', '/thumbs/v3.webm']);
  const tg = await read(svc.tagsPath('G'));
  assert.deepStrictEqual(tg, { model: 'wd', items: { 'a.png\n0': 'T:/thumbs/a.png', 'b.png\n0': 'T:/thumbs/b.png', 'bad.png\n0': '', 'f1.png\n0': 'T:/thumbs/f1.png', 'v1.webm\n0': 'T:/thumbs/v1.webm', 'v3.webm\n0': 'T:/thumbs/v3.webm' } });
  // Второй проход — ничего не считает; кадр ушёл из оглавления — из файла тоже
  seen.length = 0;
  index.albums[0].files = ['a.png', 'b.png'];
  await svc.picturePass('G', 'embeds');
  assert.deepStrictEqual(seen, []);
  assert.ok(!('bad.png\n0' in (await read(svc.picturesPath('G'))).items));
  // Временный сбой миниатюры или модели — не записываем, следующий проход попробует снова
  index.albums[0].files.push('flaky.png', 'odd.png');
  const tag = svc.tags.tag;
  svc.tags.tag = async (file) => { if (file.endsWith('odd.png')) throw new Error('onnx'); return tag(file); };
  await svc.picturePass('G', 'tags');
  const after = (await read(svc.tagsPath('G'))).items;
  assert.ok(!('flaky.png\n0' in after) && !('odd.png\n0' in after));
  svc.tags.tag = tag;
  index.albums[0].files = ['a.png', 'b.png'];
  // Новый кадр, а модели нет — проход останавливается, ничего не помечая
  index.albums[0].files.push('c.png');
  model = false;
  await svc.picturePass('G', 'tags');
  assert.ok(!('c.png\n0' in (await read(svc.tagsPath('G'))).items));
  // Игру убрали (корзина, полка) — проход ничего не пишет
  model = true;
  await fsp.rm(path.join(root, 'G'), { recursive: true });
  const before = await fsp.readFile(svc.tagsPath('G'), 'utf8');
  await svc.picturePass('G', 'tags');
  assert.strictEqual(await fsp.readFile(svc.tagsPath('G'), 'utf8'), before);
});

// Самая маленькая модель onnx: Z = X + Y (три числа). Собрана руками, чтобы тесту не нужны были скачанные модели
function addModel() {
  const varint = (n) => { const b = []; while (n > 127) { b.push((n & 127) | 128); n >>= 7; } b.push(n); return Buffer.from(b); };
  const len = (field, data) => Buffer.concat([varint((field << 3) | 2), varint(data.length), data]);
  const num = (field, n) => Buffer.concat([varint(field << 3), varint(n)]);
  const str = (field, s) => len(field, Buffer.from(s));
  const info = (name) => Buffer.concat([str(1, name), len(2, len(1, Buffer.concat([num(1, 1), len(2, len(1, num(1, 3)))])))]);
  const node = Buffer.concat([str(1, 'X'), str(1, 'Y'), str(2, 'Z'), str(4, 'Add')]);
  const graph = Buffer.concat([len(1, node), str(2, 'g'), len(11, info('X')), len(11, info('Y')), len(12, info('Z'))]);
  return Buffer.concat([num(1, 7), len(7, graph), len(8, Buffer.concat([str(1, ''), num(2, 13)]))]);
}

test('модели в нити: ответ сессии в нити — те же байты, что у сложения float32; две сессии в одной нити; закрытие и новое открытие', async (t) => {
  const ort = require('onnxruntime-node');
  const { openSession } = require('../src/services/galleryWorker.js');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ort-worker-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'add.onnx');
  await fsp.writeFile(file, addModel());
  const feeds = () => ({ X: new ort.Tensor('float32', Float32Array.from([0.1, 0.2, 0.3]), [3]), Y: new ort.Tensor('float32', Float32Array.from([1.5, 2.5, 3.5]), [3]) });
  // Прямой вызов в этом же процессе не берём: две нити с onnxruntime его роняют. Сложение float32 точное, ответ известен
  const direct = { Z: { data: Float32Array.from([0.1, 0.2, 0.3].map((x, i) => Math.fround(Math.fround(x) + Math.fround([1.5, 2.5, 3.5][i])))) } };
  // Настройки по умолчанию (помощник с видеокартой ставит так cuda) доходят до сессии: с «cpu» всё открывается; неизвестный провайдер — ошибка
  const { setSessionDefaults } = require('../src/services/galleryWorker.js');
  t.after(() => setSessionDefaults({}));
  setSessionDefaults({ executionProviders: ['no-such-provider'] });
  await assert.rejects(openSession(file, { intraOpNumThreads: 1, interOpNumThreads: 1 }));
  setSessionDefaults({ executionProviders: ['cpu'] });
  const a = await openSession(file, { intraOpNumThreads: 1, interOpNumThreads: 1 });
  const b = await openSession(file, { intraOpNumThreads: 2, interOpNumThreads: 1 });
  assert.deepStrictEqual(a.inputNames, ['X', 'Y']);
  assert.deepStrictEqual(a.outputNames, ['Z']);
  for (const s of [a, b]) {
    const out = await s.run(feeds());
    assert.ok(Buffer.from(out.Z.data.buffer, out.Z.data.byteOffset, out.Z.data.byteLength).equals(Buffer.from(direct.Z.data.buffer, direct.Z.data.byteOffset, direct.Z.data.byteLength)), 'те же байты');
    assert.deepStrictEqual(out.Z.dims, [3]);
  }
  // Главный поток свободен, пока нить считает: таймер не стоит
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  await Promise.all(Array.from({ length: 200 }, () => a.run(feeds())));
  clearInterval(timer);
  assert.ok(ticks > 0);
  await a.release();
  assert.strictEqual(a.dead, true);
  await assert.rejects(() => a.run(feeds()), /остановлена/);
  // Вторая ещё работает; закроют и её — следующая сессия открывается в той же нити
  assert.deepStrictEqual((await b.run(feeds())).Z.dims, [3]);
  await b.release();
  const c = await openSession(file, {});
  assert.deepStrictEqual(Array.from((await c.run(feeds())).Z.data), Array.from(direct.Z.data));
  await c.release();
  await assert.rejects(() => openSession(path.join(dir, 'нет.onnx'), {}), /./, 'нет файла — ошибка');
});

test('разбор картинок: ffmpeg пикселей модели идёт без своих пулов потоков (-threads 1 перед -i)', async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'fake-ffmpeg-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  // Подставной ffmpeg: записывает свои аргументы и отдаёт столько нулевых байт, сколько нужно самой большой картинке (640×640×3)
  await fsp.writeFile(path.join(dir, 'ffmpeg'), `#!/bin/sh\necho "$@" >> "${dir}/args"\nhead -c 1228800 /dev/zero\n`, { mode: 0o755 });
  const was = process.env.PATH;
  process.env.PATH = `${dir}:${was}`;
  t.after(() => { process.env.PATH = was; });
  await require('../src/services/galleryVision.js').pixels('/x.webp');
  await require('../src/services/galleryTags.js').pixels('/x.webp');
  await require('../src/services/galleryFaces.js').pixels('/x.png', 800, 600);
  const lines = (await fsp.readFile(path.join(dir, 'args'), 'utf8')).trim().split('\n');
  assert.strictEqual(lines.length, 3);
  for (const l of lines) assert.match(l, /-threads 1 -filter_threads 1 -filter_complex_threads 1 -i /);
});

test('разбор картинок: копия кадра другой игры берёт готовые теги, векторы и лица; другое содержимое с тем же размером — считается', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-copy-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  for (const id of ['G', 'H']) {
    await fsp.mkdir(path.join(root, id), { recursive: true });
    await fsp.mkdir(path.join(root, '_media', id), { recursive: true });
    await fsp.writeFile(path.join(root, id, 'same.png'), 'abcd');
    await fsp.writeFile(path.join(root, id, 'bad.png'), 'abcd');
    await fsp.writeFile(path.join(root, id, 'empty.png'), 'abcd');
  }
  // У H то же имя и размер, но другое содержимое
  await fsp.writeFile(path.join(root, 'H', 'bad.png'), 'abce');
  // Склейка: те же слои и экран — копия; слой другого содержимого — нет
  await fsp.writeFile(path.join(root, 'G', 'l1.png'), 'layer');
  await fsp.writeFile(path.join(root, 'H', 'l1.png'), 'layer');
  await fsp.writeFile(path.join(root, 'G', 'l2.png'), 'layer');
  await fsp.writeFile(path.join(root, 'H', 'l2.png'), 'LAYER');
  const layers = (rel) => [{ rel, x: 1, y: 2 }];
  const scenes = { G: { aaaaaaaaaaaaaaaaaaaa: layers('l1.png'), bbbbbbbbbbbbbbbbbbbb: layers('l2.png') }, H: { aaaaaaaaaaaaaaaaaaaa: layers('l1.png'), bbbbbbbbbbbbbbbbbbbb: layers('l2.png') } };
  const frames = ['same.png', 'bad.png', 'empty.png', '@cg/aaaaaaaaaaaaaaaaaaaa', '@cg/bbbbbbbbbbbbbbbbbbbb'];
  svc.cached = async () => ({ albums: [{ kind: 'cg', files: frames }], screen: { w: 816, h: 624 } });
  svc.scenesOf = async (id) => scenes[id];
  svc.contentRoot = async (id) => path.join(root, id);
  svc.resolve = async (id, rel) => ({ root: path.join(root, id), file: path.join(root, id, rel) });
  const keyOf = (rel) => (rel.startsWith('@cg/') ? svc.visionKey(rel, 0, scenes.G[rel.slice(4)]) : svc.visionKey(rel, 4, null));
  const asked = [];
  svc.vision = { available: true, version: 'v', embedModel: 'clip', score: async (file, out) => { asked.push(`e:${file}`); out.embed = Array.from({ length: 512 }, () => 0.01); return 0.5; } };
  svc.tags = { version: 'wd', tag: async (file) => { asked.push(`t:${file}`); return `OWN:${file}`; } };
  svc.faces = { version: 'f' };
  svc.thumb = async (id, rel) => `/thumbs/${rel}`;
  const donor = (kind, value) => Object.fromEntries(frames.map((f) => [keyOf(f), f === 'empty.png' ? '' : value(f)]));
  await fsp.writeFile(svc.tagsPath('G'), JSON.stringify({ model: 'wd', items: donor('tags', (f) => `G:${f}`) }));
  await fsp.writeFile(svc.picturesPath('G'), JSON.stringify({ model: 'clip', items: donor('embeds', (f) => `E:${f}`) }));
  await fsp.writeFile(svc.facesPath('G'), JSON.stringify({ model: 'f.wd', items: donor('faces', (f) => [[1, 2, 3, 4, 0.9, f]]) }));
  await svc.picturePass('H', 'tags');
  await svc.picturePass('H', 'embeds');
  const read = async (f) => JSON.parse(await fsp.readFile(f, 'utf8')).items;
  const tg = await read(svc.tagsPath('H'));
  assert.strictEqual(tg[keyOf('same.png')], 'G:same.png', 'то же содержимое — ответ чужой игры');
  assert.strictEqual(tg[keyOf('@cg/aaaaaaaaaaaaaaaaaaaa')], 'G:@cg/aaaaaaaaaaaaaaaaaaaa', 'склейка из тех же слоёв');
  assert.strictEqual(tg[keyOf('bad.png')], 'OWN:/thumbs/bad.png', 'другое содержимое при том же размере — свой разбор');
  assert.strictEqual(tg[keyOf('@cg/bbbbbbbbbbbbbbbbbbbb')], 'OWN:/thumbs/@cg/bbbbbbbbbbbbbbbbbbbb', 'слой другого содержимого — свой разбор');
  assert.strictEqual(tg[keyOf('empty.png')], 'OWN:/thumbs/empty.png', 'пустой ответ («не прочитать») не берём');
  const em = await read(svc.picturesPath('H'));
  assert.strictEqual(em[keyOf('same.png')], 'E:same.png');
  assert.notStrictEqual(em[keyOf('bad.png')], 'E:bad.png');
  assert.deepStrictEqual(asked.filter((x) => x.startsWith('t:')).sort(), ['t:/thumbs/@cg/bbbbbbbbbbbbbbbbbbbb', 't:/thumbs/bad.png', 't:/thumbs/empty.png'], 'модель гоняли только для не-копий');
  // Лица: то же, готовый список копируется как есть
  svc.faceFrames = () => frames.map((rel) => ({ rel, albums: ['a'] }));
  svc.cast = async () => ({});
  svc.faces = { available: true, version: 'f', detect: async () => { asked.push('detect'); return []; } };
  svc.tags.available = true;
  svc.image = async () => null;
  const o = process.env.PICTURE_PASS; process.env.PICTURE_PASS = '1';
  t.after(() => { if (o === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = o; });
  const { setOption } = require('../src/utils/options.js');
  setOption('picture_analysis', true);
  t.after(() => setOption('picture_analysis', null));
  const index = await svc.cached();
  index.scripts = true;
  svc.cached = async () => index;
  await svc.facePass('H');
  const fc = await read(svc.facesPath('H'));
  assert.deepStrictEqual(fc[keyOf('same.png')], [[1, 2, 3, 4, 0.9, 'same.png']]);
  assert.deepStrictEqual(fc[keyOf('@cg/aaaaaaaaaaaaaaaaaaaa')], [[1, 2, 3, 4, 0.9, '@cg/aaaaaaaaaaaaaaaaaaaa']]);
  assert.strictEqual(fc[keyOf('bad.png')], '', 'кадр не прочитался (image — null) — не копия: кадр с другим содержимым');
});

test('поиск по картинкам: очередь разбора — только с PICTURE_PASS=1, новая игра — следующей, сколько разобрано', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const svc = new GalleryService();
  svc.vision = { available: true };
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  let counted;
  const counting = new Promise((r) => { counted = r; });
  svc.cached = async (id) => { if (id === 'C') await counting; return { albums: [{ kind: 'cg', files: ['a.png', 'b.png'] }] }; };
  svc.picturePass = async (id, kind) => { order.push(`${kind}:${id}`); if (id === 'A') await gate; svc.pictureQueue[kind].done += 2; };
  svc.visionPass = async () => {};
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  // «Разбор закончен» — в журнал сервера, а не в вывод тестов
  t.mock.method(console, 'log', () => {});
  delete process.env.PICTURE_PASS;
  svc.queuePictures(['A', 'B']);
  assert.strictEqual(svc.pictureQueue, undefined, 'без PICTURE_PASS=1 — не идёт');
  assert.strictEqual(svc.pictureStatus(), null);
  process.env.PICTURE_PASS = '1';
  svc.queuePictures(['A', 'B', 'C']);
  svc.queuePictures(['C'], { first: true });
  // Остаток по играм считается по файлам, а не сразу — у каждой очереди свой подсчёт: ждём обе (под нагрузкой одна отстаёт)
  while (svc.pictureStatus().tags.total < 4 || svc.pictureStatus().embeds.total < 4) await new Promise((r) => setTimeout(r, 2));
  assert.deepStrictEqual(svc.pictureStatus(), { embeds: { done: 0, total: 4, running: true }, tags: { done: 0, total: 4, running: true }, frames: { done: 0, total: 4 }, faces: false });
  // Очередь прошла все игры и ждёт подсчёт кадров — в этот миг пришла новая: её не теряем
  release();
  while (order.length < 6) await new Promise((r) => setTimeout(r, 5));
  svc.queuePictures(['D']);
  counted();
  while (svc.pictureStatus()) await new Promise((r) => setTimeout(r, 5));
  assert.deepStrictEqual(order.filter((x) => x.startsWith('embeds')), ['embeds:A', 'embeds:C', 'embeds:B', 'embeds:D'], 'C — следующей после той, что идёт');
  assert.strictEqual(svc.pictureQueue.tags.done, 8);
  assert.strictEqual(svc.pictureQueue.tags.todo.size, 0, 'остатка не осталось');
});

test('разбор картинок: счётчик — только кадры без ответа, игра в очереди ещё раз не считается дважды', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-count-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  t.mock.method(console, 'log', () => {});
  process.env.PICTURE_PASS = '1';
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G'), { recursive: true });
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  for (const f of ['a.png', 'b.png', 'c.png']) await fsp.writeFile(path.join(root, 'G', f), 'xyz');
  svc.vision = { available: true, version: 'v', embedModel: 'clip', hold: { unload() {} } };
  svc.tags = { version: 'wd', hold: { unload() {} } };
  svc.cached = async () => ({ albums: [{ kind: 'cg', files: ['a.png', 'b.png', 'c.png'] }] });
  svc.scenesOf = async () => ({});
  svc.contentRoot = async () => path.join(root, 'G');
  svc.visionPass = async () => {};
  // Теги a.png уже есть; вектор b.png уже дало распознавание
  await fsp.writeFile(svc.tagsPath('G'), JSON.stringify({ model: 'wd', items: { 'a.png\n3': '1,2' } }));
  await fsp.writeFile(svc.visionPath('G'), JSON.stringify({ version: 'v', scores: {}, embeds: { 'b.png\n3': 'x' } }));
  assert.strictEqual(await svc.pictureTodo('G', 'tags'), 2, 'готовый кадр не в счёт');
  assert.strictEqual(await svc.pictureTodo('G', 'embeds'), 2, 'вектор от распознавания не в счёт');
  // Кадры для окна у ждущей игры — те, которым разбор ещё нужен: у a.png нет вектора, у b.png — тегов
  assert.deepStrictEqual(await svc.pictureTodoFrames('G', 8), ['a.png', 'b.png', 'c.png']);
  await fsp.writeFile(svc.picturesPath('G'), JSON.stringify({ model: 'clip', items: { 'a.png\n3': 'v' } }));
  assert.deepStrictEqual(await svc.pictureTodoFrames('G', 1), ['b.png'], 'у a.png теперь есть и вектор, и теги');
  await fsp.rm(svc.picturesPath('G'));
  let release;
  const gate = new Promise((r) => { release = r; });
  svc.picturePass = async (id, kind, q) => { await gate; q.done += 1; q.todo.set(id, q.todo.get(id) - 1); };
  svc.queuePictures(['G']);
  const wait = () => new Promise((r) => setTimeout(r, 2));
  while (svc.pictureStatus().tags.total < 2) await wait();
  svc.queuePictures(['G'], { first: true });
  for (let i = 0; i < 20; i++) await wait();
  assert.deepStrictEqual(svc.pictureStatus().tags, { done: 0, total: 2, running: true }, 'вторая постановка той же игры не удваивает итог');
  const status = await svc.analysisStatus();
  assert.deepStrictEqual(status.frames, { done: 0, total: 2 });
  release();
  while (svc.pictureStatus()) await wait();
});

test('очередь разбора для «Настроек»: что в работе у сервера, готовые, следующие, «сделано из всего», аренды помощников; миниатюр не создаёт', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-queueview-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  t.mock.method(console, 'log', () => {});
  process.env.PICTURE_PASS = '1';
  // «Быстро»: очереди векторов и тегов идут сразу обе, и обе доходят до ворот на c.png. В «Тихо» вторая ждала бы
  // очереди кадров, и что она успела к моменту показа, зависело бы от нагрузки машины (под ci-local тест мигал)
  const { setOption } = require('../src/utils/options.js');
  setOption('picture_speed', 'fast');
  t.after(() => setOption('picture_speed', null));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const frames = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'];
  for (const id of ['G', 'H']) {
    await fsp.mkdir(path.join(root, id), { recursive: true });
    await fsp.mkdir(path.join(root, '_media', id, 'gallery'), { recursive: true });
    for (const f of frames) await fsp.writeFile(path.join(root, id, f), `x${id}${f}`);
  }
  svc.vision = { available: true, version: 'v', embedModel: 'clip', hold: { unload() {} }, score: async (f, out) => { out.embed = Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0)); return 0.5; } };
  svc.tags = { version: 'wd', hold: { unload() {} }, tag: async (f) => `T:${f}` };
  svc.cached = async () => ({ albums: [{ kind: 'cg', files: frames }] });
  svc.scenesOf = async () => ({});
  svc.contentRoot = async (id) => path.join(root, id);
  svc.visionPass = async () => {};
  // Миниатюра есть только у a.png игры G; сервер её сам не делает ни при показе очереди, ни здесь: счёт обращений к thumb — только от прохода
  await fsp.writeFile(svc.thumbPath('G', 'a.png'), Buffer.from('RIFF\x04\0\0\0WEBP', 'latin1'));
  const gates = { 'G/c.png': null, 'H/c.png': null };
  const open = {};
  for (const k of Object.keys(gates)) gates[k] = new Promise((r) => { open[k] = r; });
  const reached = {};
  const arrived = Object.fromEntries(Object.keys(gates).map((k) => [k, new Promise((r) => { reached[k] = r; })]));
  const asked = [];
  svc.thumb = async (id, rel) => {
    asked.push(`${id}/${rel}`);
    if (gates[`${id}/${rel}`]) { reached[`${id}/${rel}`](); await gates[`${id}/${rel}`]; }
    return `/thumbs/${id}/${rel}`;
  };
  svc.makeThumb = async () => { throw new Error('очередь не должна делать миниатюры'); };
  assert.strictEqual(await svc.pictureQueueView(), null, 'разбор не идёт — очереди нет');
  svc.queuePictures(['G', 'H']);
  await arrived['G/c.png'];
  // Ждём обе очереди у ворот: тогда «в работе» ровно один кадр (c.png, оба вида), a и b готовы у обеих
  for (let i = 0; i < 500 && asked.filter((k) => k === 'G/c.png').length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(asked.filter((k) => k === 'G/c.png').length, 2, 'обе очереди дошли до c.png');
  await Promise.all([svc.pictureQueue.embeds.counting, svc.pictureQueue.tags.counting]);
  const before = asked.length;
  let v = await svc.pictureQueueView();
  assert.strictEqual(asked.length, before, 'показ очереди миниатюр не просит');
  assert.strictEqual(v.game, 'G');
  assert.deepStrictEqual(v.games.map((g) => [g.id, g.now, g.total]), [['G', true, 5], ['H', false, 5]]);
  assert.ok(v.games[0].done >= 2 && v.games[0].done <= 5, 'часть кадров игры уже сделана');
  assert.deepStrictEqual(v.games[1].frames.map((f) => [f.file, f.thumb]), frames.map((f) => [f, false]), 'у ждущей игры — её первые кадры, миниатюр нет');
  assert.strictEqual(v.work.length, 1);
  assert.deepStrictEqual([v.work[0].game, v.work[0].file, v.work[0].where, v.work[0].thumb], ['G', 'c.png', 'server', false]);
  assert.ok(v.work[0].kinds.length >= 1 && v.work[0].kinds.every((k) => ['embeds', 'tags'].includes(k)));
  assert.deepStrictEqual(v.recent.map((f) => f.file).sort(), ['a.png', 'b.png']);
  assert.strictEqual(v.recent.find((f) => f.file === 'a.png').thumb, true, 'флаг «миниатюра есть» — по файлу');
  assert.strictEqual(v.recent.find((f) => f.file === 'b.png').thumb, false);
  assert.ok(v.recent.every((f) => f.by === 'server'));
  assert.deepStrictEqual(v.next.map((f) => f.file), ['d.png', 'e.png'], 'следующие — впереди прохода, без разобранных и без идущего');
  // Итог строки состояния — сделанное плюс остаток по играм; пока подсчёт шёл рядом с проходом, он может быть чуть больше десяти
  assert.ok(v.left > 0 && v.total >= 10, `кадров ${v.left} из ${v.total}`);
  assert.deepStrictEqual(v.finished, []);
  // Скорость первых кадров (по два у очереди, за миллисекунды) ещё не мерим — срока нет, а не «около 1 мин»
  assert.deepStrictEqual([v.rate, v.eta], [0, null]);
  // Помощник: аренда на доске — «в работе» у него и первой (он считает по порядку работ), имя берёт маршрут. Кадр, что сервер
  // готовит помощнику (prep), — за своими кадрами сервера; кадр другой игры — в самом конце
  svc.work.touch('hh', { name: 'PC', gpu: true });
  svc.work.inWork = () => [{ id: 1, game: 'G', rel: 'd.png', kinds: ['embeds', 'tags'], helper: 'hh' }, { id: 2, game: 'H', rel: 'a.png', kinds: ['faces'], helper: 'hh' },
    { id: 3, game: 'G', rel: 'e.png', kinds: ['prep'], helper: null }];
  // Скорость — по отметкам кадров, что пошли в счёт: 30 за минуту у каждой очереди (и два настоящих кадра)
  const t0 = Date.now();
  for (const k of ['embeds', 'tags']) svc.pictureQueue[k].stamps.unshift(...Array.from({ length: 30 }, (_, i) => t0 - 60000 + i * 2000));
  v = await svc.pictureQueueView();
  assert.deepStrictEqual(v.by, { server: 2, hh: 2 });
  assert.deepStrictEqual(v.work.map((w) => [w.game, w.file, w.where]), [['G', 'd.png', 'hh'], ['G', 'c.png', 'server'], ['G', 'e.png', 'server'], ['H', 'a.png', 'hh']]);
  assert.deepStrictEqual(v.work[2].kinds, ['prep']);
  assert.strictEqual(v.workNow, 3, 'в работе у текущей игры — три кадра, кадр другой игры не в счёте');
  assert.deepStrictEqual(v.next, [], 'кадры в работе в «следующих» не повторяются');
  assert.deepStrictEqual(v.helpers, [{ id: 'hh', name: 'PC', open: 2 }]);
  assert.ok(v.rate >= 30 && v.rate <= 33, `скорость ${v.rate}`);
  const slowest = Math.max(...['embeds', 'tags'].map((k) => [...svc.pictureQueue[k].todo.values()].reduce((a, b) => a + b, 0)));
  assert.strictEqual(v.eta, Math.max(1, Math.ceil(slowest / v.rate)), 'срок — у очереди, которой идти дольше');
  // Теги идут втрое в минуту, векторы — 30: срок — по тегам и по их собственной скорости, а не по сумме
  const tagsLeft = [...svc.pictureQueue.tags.todo.values()].reduce((a, b) => a + b, 0);
  svc.pictureQueue.tags.stamps = [t0 - 60000, t0 - 40000, t0 - 20000];
  v = await svc.pictureQueueView();
  assert.deepStrictEqual([v.rate, v.eta], [3, Math.ceil(tagsLeft / 3)]);
  // У одной очереди скорость неизвестна (отметки моложе 15 с) — срока нет совсем, а не срок второй очереди
  svc.pictureQueue.tags.stamps = [Date.now() - 9000, Date.now() - 6000, Date.now() - 3000];
  v = await svc.pictureQueueView();
  assert.deepStrictEqual([v.rate, v.eta], [0, null]);
  delete svc.work.inWork;
  open['G/c.png']();
  await arrived['H/c.png'];
  // Игра «готова этим проходом», когда её прошли обе очереди
  while (!svc.pictureQueue.finished.length) await new Promise((r) => setTimeout(r, 2));
  v = await svc.pictureQueueView();
  assert.strictEqual(v.game, 'H', 'первая игра прошла, текущая — вторая');
  assert.deepStrictEqual(v.finished.map((g) => [g.id, g.total]), [['G', 5]]);
  assert.strictEqual(v.finishedCount, 1);
  assert.deepStrictEqual(v.games.map((g) => g.id), ['H']);
  open['H/c.png']();
  while (svc.pictureStatus()) await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(await svc.pictureQueueView(), null);
  // Разбор выключили — журнал готовых кадров сброшен
  svc.stopPictures();
  assert.deepStrictEqual(svc.queueLog.recent, []);
});

test('разбор картинок: кадр прохода готов, когда прошёл обе очереди; распознавание идёт в счёт, остаток после него пересчитан; «готово этим проходом» — и игра, где нужны были только теги; новая работа после конца прежней — с нуля; идут одни лица — разбор идёт', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-passcount-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  t.mock.method(console, 'log', () => {});
  process.env.PICTURE_PASS = '1';
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: true };
  svc.faces = { available: false };
  // A: 4 кадра без векторов и тегов; распознавание даёт вектор одному образцу, а пересчёт после него находит готовыми уже два.
  // T: векторы у всех кадров уже есть, нужны только теги. Остаток — по очереди ответов: первый подсчёт, потом пересчёт
  const todo = { embeds: { A: [4, 2], T: [0], B: [3], C: [0] }, tags: { A: [4], T: [4], B: [3], C: [0] } };
  svc.pictureTodo = async (id, kind, sizes) => { sizes?.set(id, id === 'B' ? 3 : 4); const list = todo[kind][id]; return list.length > 1 ? list.shift() : list[0]; };
  svc.visionPass = async (id, q) => { await q.counting; if (id === 'A') svc.passTick(q, id); };
  let openTags;
  const tagsGate = new Promise((r) => { openTags = r; });
  const seen = {};
  const tick = (q, id) => { for (let i = q.todo.get(id) || 0; i > 0; i--) svc.passTick(q, id); };
  svc.picturePass = async (id, kind, q) => {
    seen[`${kind}:${id}`] = q.todo.get(id);
    if (kind === 'tags' && id === 'A') await tagsGate;
    tick(q, id);
  };
  const wait = () => new Promise((r) => setTimeout(r, 2));
  svc.queuePictures(['A', 'T']);
  while (!svc.pictureQueue.embeds.through.has('T')) await wait();
  assert.strictEqual(seen['embeds:A'], 2, 'после распознавания остаток векторов игры пересчитан');
  assert.strictEqual(svc.pictureQueue.embeds.done, 3, 'образец распознавания — в счёте векторов');
  assert.deepStrictEqual(svc.pictureStatus().frames, { done: 0, total: 8 }, 'у A есть векторы, но нет тегов — кадры не готовы');
  assert.deepStrictEqual(svc.pictureQueue.finished, []);
  const st = await svc.analysisStatus();
  assert.deepStrictEqual([st.state, st.frames], ['analysing', { done: 0, total: 8 }], 'строка «Настроек» — те же кадры прохода');
  openTags();
  while (svc.pictureStatus()) await wait();
  assert.deepStrictEqual(svc.pictureQueue.finished, ['A', 'T'], 'T — тоже: ей нужны были только теги');
  assert.strictEqual(svc.pictureQueue.framesDone, 8);
  // Прежний проход кончился: новая игра — новый проход, с нуля, и журнал готовых кадров тоже
  svc.queueLog.note('A', 'a.png', 'server');
  let holdB;
  const gateB = new Promise((r) => { holdB = r; });
  svc.picturePass = async (id, kind, q) => { await gateB; tick(q, id); };
  svc.queuePictures(['B']);
  while (svc.pictureStatus().frames.total < 3) await wait();
  assert.deepStrictEqual(svc.pictureStatus().frames, { done: 0, total: 3 }, 'итог — только новая игра, а не всё с запуска сервера');
  assert.deepStrictEqual([svc.pictureQueue.finished, svc.queueLog.recent], [[], []]);
  holdB();
  while (svc.pictureStatus()) await wait();
  assert.deepStrictEqual(svc.pictureQueue.finished, ['B']);
  // Векторы и теги кончились, а лица ещё идут: разбор не «готов», строка — о лицах
  let holdF;
  const gateF = new Promise((r) => { holdF = r; });
  svc.faces = { available: true, hold: { unload() {} } };
  svc.facePass = async () => { await gateF; };
  svc.picturePass = async () => {};
  svc.queuePictures(['C']);
  while (svc.pictureQueue.embeds.running || svc.pictureQueue.tags.running) await wait();
  assert.strictEqual(svc.pictureStatus().faces, true);
  const faces = await svc.analysisStatus();
  assert.deepStrictEqual([faces.state, faces.faces, faces.frames], ['analysing', true, undefined]);
  assert.strictEqual((await svc.pictureQueueView()).faces, true);
  holdF();
  while (svc.pictureStatus()) await wait();
  assert.deepStrictEqual(svc.pictureQueue.finished, [], 'у C разбирать было нечего — в «Готово этим проходом» её нет');
});

test('распознавание в очереди векторов: образец виден «в работе», его новый вектор идёт в счёт, а образец, у которого вектор уже был, — нет', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-judging-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const files = ['a.png', 'b.png', 'c.png'];
  for (const dir of [path.join(root, 'G'), path.join(root, '_media', 'G')]) await fsp.mkdir(dir, { recursive: true });
  for (const f of files) await fsp.writeFile(path.join(root, 'G', f), 'xyz');
  let release;
  const gate = new Promise((r) => { release = r; });
  let reached;
  const at = new Promise((r) => { reached = r; });
  // Все три — образцы альбома (обложка, середина, последний); сцены не похожи на экран, поэтому распознаются все
  svc.vision = { available: true, version: 'v', embedModel: 'clip', hold: { unload() {} }, score: async (f, seen) => {
    if (f.endsWith('b.png')) { reached(); await gate; }
    seen.embed = Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0));
    return 0.1;
  } };
  svc.cached = async () => ({ albums: [{ kind: 'cg', key: 'k', files }] });
  svc.scenesOf = async () => ({});
  svc.contentRoot = async () => path.join(root, 'G');
  svc.thumb = async (id, rel) => `/thumbs/${rel}`;
  svc.build = () => ({ promise: Promise.resolve() });
  // У a.png вектор уже есть от разбора кадров: pictureTodo его не считал — и распознавание в счёт его не кладёт
  await fsp.writeFile(svc.picturesPath('G'), JSON.stringify({ model: 'clip', items: { 'a.png\n3': 'v' } }));
  const fresh = () => ({ ids: [], done: 0, todo: new Map(), sizes: new Map(), stamps: [], through: new Set() });
  const q = { ...fresh(), game: 'G', running: true, todo: new Map([['G', 2]]), sizes: new Map([['G', 3]]) };
  svc.pictureQueue = { embeds: q, tags: fresh(), worked: new Set(), finished: [] };
  const run = svc.visionPass('G', q);
  await at;
  const v = await svc.pictureQueueView();
  assert.deepStrictEqual(v.work.map((w) => [w.game, w.file, w.kinds, w.where]), [['G', 'b.png', ['scenes'], 'server']]);
  release();
  await run;
  assert.strictEqual(q.judging, null);
  assert.deepStrictEqual([q.done, q.todo.get('G')], [2, 0], 'b и c — в счёте, a — нет');
});

test('очередь разбора: человек в приложении — пересборка после распознавания ждёт тишины, а векторы этой игры и следующая игра идут дальше', async (t) => {
  const rig = await helperRig(t, ['a.png', 'b.png']);
  t.mock.method(console, 'log', () => {});
  const { svc, root } = rig;
  for (const id of ['H', 'I']) {
    for (const dir of [path.join(root, id), path.join(root, '_media', id)]) await fsp.mkdir(dir, { recursive: true });
    for (const f of ['a.png', 'b.png']) await fsp.writeFile(path.join(root, id, f), 'frame');
  }
  svc.contentRoot = async (id) => path.join(root, id);
  const built = [];
  let browsing;
  const browse = () => { svc.noteHuman(); browsing = setInterval(() => svc.noteHuman(), 20); };
  t.after(() => clearInterval(browsing));
  // Пока собиралась H, человек вернулся
  svc.build = (id) => { built.push(id); if (id === 'H') browse(); return { promise: Promise.resolve() }; };
  // Человек листает: тишины нет, предел ожидания (10 мин) не вышел
  svc.humanQuietMs = 400;
  browse();
  // Проход G мог начать не сам разбор, а сборка (commitIndex): очередь ждёт и у него только ответов
  svc.visionPass('G');
  svc.queuePictures(['G', 'H', 'I']);
  for (let i = 0; i < 600 && svc.pictureStatus(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(svc.pictureStatus(), null, 'очередь прошла до конца, а не встала на первой игре');
  for (const id of ['G', 'H', 'I']) {
    assert.strictEqual(Object.keys((await rig.read(svc.picturesPath(id))).items).length, 2, `векторы ${id} записаны`);
    assert.strictEqual(Object.keys((await rig.read(svc.visionPath(id))).scores).length > 0, true, `ответы распознавания ${id} записаны`);
  }
  assert.deepStrictEqual(built, [], 'пересборка человеку не мешает');
  // Человек ушёл — пересборки пошли; на H вернулся — I ждёт новой тишины, а не идёт следом
  const until = async (ok) => { for (let i = 0; i < 1000 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); };
  clearInterval(browsing);
  await until(() => built.includes('H'));
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(built.includes('H') && !built.includes('I'), built.join());
  clearInterval(browsing);
  await until(() => built.length >= 3);
  assert.deepStrictEqual([...built].sort(), ['G', 'H', 'I']);
});

test('доска: ожидание склейки у кадра, что уже готов без рецепта, — «готово» сразу, а не навсегда', async (t) => {
  const rig = await helperRig(t, ['a.png']);
  const w = rig.svc.work;
  w.touch('h1', { gpu: true, kinds: ['embeds', 'tags', 'faces', 'compose'], compose: true, composeMem: 1e9 });
  const tags = w.submit({ game: 'G', kind: 'tags', rel: 'a.png', key: 'a.png\n5' });
  for (let i = 0; i < 400 && !w.ready.length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(w.ready.length, 1);
  const glue = w.submit({ game: 'G', kind: 'compose', rel: 'a.png', key: 'a.png\n5', type: 'thumb' });
  const l = await w.lease('h1', { max: 4, kinds: ['embeds', 'tags', 'faces', 'compose'], waitMs: 200 });
  await w.results('h1', l.id, { results: [{ n: 0, tags: rig.rawOf('a.png') }] });
  assert.ok((await tags.promise).value);
  const r = await Promise.race([glue.promise, new Promise((ok) => setTimeout(() => ok('висит'), 300))]);
  assert.deepStrictEqual(r, { value: true });
  assert.strictEqual(w.byFrame.size, 0, 'работа закрыта');
});

test('доска для «Очереди разбора»: в аренде — виды без склейки, работа только со склейкой — не разбор, кадр, что сервер готовит помощнику, — «prep»', async () => {
  const { PictureWork } = require('../src/services/pictureWork.js');
  const w = new PictureWork({}, {});
  const lease = { helper: 'h1', closed: false };
  w.byFrame.set('x', new Set([
    { id: 4, game: 'G', rel: 'd.png', state: 'ready', lease: null, pending: new Set(['tags']) },
    { id: 1, game: 'G', rel: 'a.png', state: 'leased', lease, pending: new Set(['compose']) },
    { id: 2, game: 'G', rel: 'b.png', state: 'leased', lease, pending: new Set(['compose', 'tags']) },
    { id: 3, game: 'G', rel: 'c.png', state: 'preparing', lease: null, pending: new Set(['embeds']) },
    { id: 5, game: 'G', rel: 'e.png', state: 'leased', lease: { helper: 'h1', closed: true }, pending: new Set(['tags']) },
  ]));
  assert.deepStrictEqual(w.inWork(), [
    { id: 2, game: 'G', rel: 'b.png', kinds: ['tags'], helper: 'h1' },
    { id: 3, game: 'G', rel: 'c.png', kinds: ['prep'], helper: null },
  ]);
});

test('очередь разбора: ответ помощника идёт в счёт сразу, а не когда до него дошёл проход по порядку; «следующие» — поданные на доску, но ещё не взятые', async (t) => {
  const frames = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png'];
  const rig = await helperRig(t, frames);
  const svc = rig.svc;
  svc.work.touch('h1', { gpu: true });
  // Очередь тегов, как у runPictures: остаток игры уже посчитан
  const fresh = () => ({ ids: [], done: 0, todo: new Map(), sizes: new Map(), stamps: [], through: new Set() });
  const q = { ...fresh(), game: 'G', running: true, todo: new Map([['G', 6]]), sizes: new Map([['G', 6]]) };
  svc.pictureQueue = { embeds: fresh(), tags: q, worked: new Set(), finished: [] };
  const pass = svc.picturePass('G', 'tags', q);
  // Первая аренда нового помощника — 4 кадра: a–d. Отвечаем на b, c, d, а a держим
  const l = await svc.work.lease('h1', { max: 6, waitMs: 3000 });
  assert.deepStrictEqual(l.jobs.map((j) => j.data.toString()), ['a.png', 'b.png', 'c.png', 'd.png']);
  await svc.work.results('h1', l.id, { results: l.jobs.slice(1).map((j) => ({ n: j.n, tags: rig.rawOf(j.data.toString()) })), took: 100 });
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual([q.done, q.todo.get('G')], [3, 3], 'b, c, d в счёте, хотя проход ещё ждёт a');
  const v = await svc.pictureQueueView();
  assert.deepStrictEqual([v.left, v.total], [3, 6]);
  assert.deepStrictEqual(v.work.map((w) => [w.file, w.where]), [['a.png', 'h1']]);
  assert.deepStrictEqual(v.next.map((f) => f.file), ['e.png', 'f.png'], 'e и f уже на доске, помощник их ещё не взял');
  assert.deepStrictEqual(v.recent.map((f) => [f.file, f.by]).sort(), [['b.png', 'h1'], ['c.png', 'h1'], ['d.png', 'h1']]);
  // Остальное: a и вторая аренда; счёт не удваивается
  await svc.work.results('h1', l.id, { results: [{ n: l.jobs[0].n, tags: rig.rawOf('a.png') }], took: 100 });
  const l2 = await svc.work.lease('h1', { max: 6, waitMs: 3000 });
  await svc.work.results('h1', l2.id, { results: l2.jobs.map((j) => ({ n: j.n, tags: rig.rawOf(j.data.toString()) })), took: 100 });
  await pass;
  assert.deepStrictEqual([q.done, q.todo.get('G')], [6, 0]);
  assert.strictEqual(svc.pictureQueue.framesDone, 6);
  assert.strictEqual(rig.calls.tag, 0, 'сервер моделей не гонял');
});

test('разбор картинок: игру поставили заново, пока она шла, — её остаток не стирается, счётчик не уходит ниже настоящего; индекс чужих ответов после прохода сброшен', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-requeue-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  t.mock.method(console, 'log', () => {});
  process.env.PICTURE_PASS = '1';
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G'), { recursive: true });
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  for (const f of ['a.png', 'b.png']) await fsp.writeFile(path.join(root, 'G', f), 'xyz');
  svc.vision = { available: true, version: 'v', embedModel: 'clip', hold: { unload() {} } };
  svc.tags = { version: 'wd', hold: { unload() {} } };
  svc.cached = async () => ({ albums: [{ kind: 'cg', files: ['a.png', 'b.png'] }] });
  svc.scenesOf = async () => ({});
  svc.contentRoot = async () => path.join(root, 'G');
  svc.visionPass = async () => {};
  svc.holders = { tags: {} };
  const gates = [];
  let passes = 0;
  svc.picturePass = async (id, kind, q) => {
    if (kind === 'tags') {
      const gate = new Promise((r) => gates.push(r));
      passes++;
      await gate;
    }
    // Каждый проход успевает один кадр из двух
    q.done += 1;
    q.todo.set(id, Math.max(0, (q.todo.get(id) || 0) - 1));
  };
  const wait = () => new Promise((r) => setTimeout(r, 2));
  svc.queuePictures(['G']);
  while (passes < 1) await wait();
  while (svc.pictureStatus().tags.total < 2) await wait();
  // Первый проход ещё идёт, игру пересобрали: ей назначен новый остаток и новый проход
  svc.queuePictures(['G'], { first: true });
  for (let i = 0; i < 20; i++) await wait();
  gates[0]();
  while (passes < 2) await wait();
  // Второй проход ещё не кончился: остаток игры на месте, «готово» не показываем
  const mid = svc.pictureStatus().tags;
  assert.deepStrictEqual(mid, { done: 1, total: 2, running: true }, 'после первого прохода ещё остался кадр');
  assert.strictEqual(svc.pictureQueue.tags.todo.get('G') > 0, true, 'остаток игры не стёрт проходом, за которым идёт ещё один');
  gates[1]();
  while (svc.pictureStatus()) await wait();
  assert.strictEqual(svc.holders.tags, undefined, 'индекс ответов других игр жил один проход');
});

test('разбор картинок: индекс чужих ответов строится один раз, ключи своей игры дописываются после записи; донор изменился или пропал — копии нет', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-holders-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  for (const id of ['G', 'H', 'I']) {
    await fsp.mkdir(path.join(root, id), { recursive: true });
    await fsp.mkdir(path.join(root, '_media', id), { recursive: true });
    for (const f of ['one.png', 'two.png', 'three.png']) await fsp.writeFile(path.join(root, id, f), 'abcd');
  }
  svc.contentRoot = async (id) => path.join(root, id);
  svc.resolve = async (id, rel) => ({ root: path.join(root, id), file: path.join(root, id, rel) });
  const key = (rel) => svc.visionKey(rel, 4, null);
  await fsp.writeFile(svc.tagsPath('G'), JSON.stringify({ model: 'wd', items: { [key('one.png')]: 'G:one', [key('two.png')]: 'G:two' } }));
  const loads = [];
  const load = svc.passLoad.bind(svc);
  svc.passLoad = (file, model) => { loads.push(path.basename(path.dirname(file))); return load(file, model); };
  const ask = (id, rel) => svc.borrowed(id, 'tags', 'wd', rel, key(rel), null);
  assert.strictEqual(await ask('H', 'one.png'), 'G:one');
  // Индекс — каждый файл ответов по разу, плюс файл донора для самого ответа
  assert.deepStrictEqual(loads.slice().sort(), ['G', 'G', 'H', 'I']);
  assert.strictEqual(await ask('H', 'two.png'), 'G:two');
  assert.strictEqual(loads.length, 4, 'второй кадр — без перечитывания файлов');
  // Игра H записала свой файл ответов: её ключи видны другим сразу, а индекс не перестраивается
  await fsp.writeFile(svc.tagsPath('H'), JSON.stringify({ model: 'wd', items: { [key('three.png')]: 'H:three', [key('one.png')]: '' } }));
  await svc.holdersAdd('tags', 'H', { [key('three.png')]: 'H:three', [key('one.png')]: '' });
  assert.strictEqual(await ask('I', 'three.png'), 'H:three');
  assert.deepStrictEqual(loads.slice(4), ['H'], 'прочитан только файл донора');
  // Донор изменился (тот же путь и размер, другое содержимое) — копии нет; пропал — тоже
  await fsp.writeFile(path.join(root, 'G', 'one.png'), 'zzzz');
  assert.strictEqual(await ask('H', 'one.png'), undefined);
  await fsp.rm(path.join(root, 'G', 'two.png'));
  assert.strictEqual(await ask('I', 'two.png'), undefined);
  // Кадр самой игры в индексе не в счёт
  assert.strictEqual(await ask('G', 'one.png'), undefined);
});

test('модели в нити: нить упала посреди прогона — запрос отклонён, сессия мёртвая, ModelHolder открывает заново; settle не ждёт дольше предела', async (t) => {
  const { EventEmitter } = require('events');
  const wt = require('worker_threads');
  const { ModelHolder } = require('../src/services/galleryModels.js');
  const file = require.resolve('../src/services/galleryWorker.js');
  const real = wt.Worker;
  const made = [];
  // Нить-пустышка: открывает сессии, а на прогон молчит, пока тест не решит иначе. Настоящую onnxruntime-нить не роняем
  wt.Worker = class extends EventEmitter {
    constructor() { super(); made.push(this); this.sent = []; }
    postMessage(m) {
      this.sent.push(m);
      if (m.op === 'open') setImmediate(() => this.emit('message', { id: m.id, inputNames: ['X'], outputNames: ['Z'] }));
      else if (m.op === 'release') setImmediate(() => this.emit('message', { id: m.id }));
    }
  };
  delete require.cache[file];
  const worker = require(file);
  wt.Worker = real;
  t.after(() => { delete require.cache[file]; });
  const tensor = { type: 'float32', data: new Float32Array(1), dims: [1] };
  const s1 = await worker.openSession('x.onnx', {});
  const running = s1.run({ X: tensor });
  await new Promise((r) => setImmediate(r));
  made[0].emit('error', new Error('нить упала'));
  await assert.rejects(running, /нить упала/);
  assert.strictEqual(s1.dead, true);
  await assert.rejects(() => s1.run({ X: tensor }), /остановлена/);
  // Выход нити без ошибки — тоже обрыв
  const s2 = await worker.openSession('x.onnx', {});
  assert.strictEqual(made.length, 2, 'после падения нить заводится заново');
  const running2 = s2.run({ X: tensor });
  await new Promise((r) => setImmediate(r));
  made[1].emit('exit', 1);
  await assert.rejects(running2, /остановлена/);
  // ModelHolder не отдаёт мёртвую сессию и открывает новую
  let opened = 0;
  const holder = new ModelHolder(async () => ({ id: ++opened, dead: false, release() {} }));
  const first = await holder.get();
  first.dead = true;
  const second = await holder.get();
  assert.notStrictEqual(second, first);
  assert.strictEqual(opened, 2);
  // settle: прогон, на который нить так и не ответила, держит его не дольше предела (4 с), а без прогонов он возвращается сразу
  const s3 = await worker.openSession('x.onnx', {});
  const hung = s3.run({ X: tensor }).catch(() => {});
  const began = Date.now();
  await worker.settle();
  const waited = Date.now() - began;
  assert.ok(waited >= 3500 && waited < 6500, `settle ждал ${waited} мс`);
  made.at(-1).emit('error', new Error('конец'));
  await hung;
});

test('разбор картинок: ключ кадра, версии моделей и формат файлов ответов не изменились — иначе после обновления пересчитается вся библиотека', async () => {
  const { GalleryService } = require('../src/services/gallery.js');
  const svc = new GalleryService();
  assert.strictEqual(svc.visionKey('a.png', 3, null), 'a.png\n3');
  // Врезка (crop) в ключ слоёв не входит, остальное — да
  assert.strictEqual(svc.visionKey('@cg/x', 0, [{ rel: 'l1.png', x: 1, y: 2, crop: { a: 1 } }, { rel: 'l2.png', x: 0, y: 0 }]), '@cg/x\n5933b10933ab23fe');
  assert.strictEqual(svc.tags.version, '298633d94d00');
  assert.strictEqual(svc.vision.embedModel, '583fd1110a51');
  // Свой набор подписей выпуска (galleryVisionLabels.json) — свой ключ: с ним сверяется каждое обновление
  assert.strictEqual(svc.vision.version, '737122b9e7b4');
  assert.strictEqual(svc.faces.version, 'fd860b650a43.1');
  for (const [name, f] of [['gallery-pictures.json', svc.picturesPath('G')], ['gallery-tags.json', svc.tagsPath('G')], ['gallery-faces.json', svc.facesPath('G')]]) assert.ok(f.endsWith(`G/${name}`), f);
  // Формат файла: { model, items } без других полей; запись picturePass — именно такая
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-format-'));
  try {
    const g = new GalleryService();
    g.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    await fsp.mkdir(path.join(root, 'G'), { recursive: true });
    await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
    await fsp.writeFile(path.join(root, 'G', 'a.png'), 'xyz');
    g.vision = { available: true, version: 'v', embedModel: 'clip' };
    g.tags = { version: 'wd', tag: async () => 'TAGS' };
    g.cached = async () => ({ albums: [{ kind: 'cg', files: ['a.png'] }] });
    g.scenesOf = async () => ({});
    g.contentRoot = async () => path.join(root, 'G');
    g.thumb = async () => '/t.webp';
    await g.picturePass('G', 'tags');
    assert.strictEqual(await fsp.readFile(g.tagsPath('G'), 'utf8'), JSON.stringify({ model: 'wd', items: { 'a.png\n3': 'TAGS' } }));
  } finally { await fsp.rm(root, { recursive: true, force: true }); }
});

test('теги картинок: кадра, игры и по тегу — только уверенные и говорящие о картинке, про детей — никогда', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const real = require('../src/services/galleryTags.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-tagshow-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const names = [null, 'cat', '1girl', 'censored', 'blue_eyes', 'sword', 'child', 'baby', 'maid', 'castle'];
  svc.vision = { available: true, version: 'v', embedModel: 'clip' };
  svc.tags = { version: 'wd', unpack: real.unpack, list: async () => names, shown: real.shown.bind(real) };
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  const vec = Buffer.from(Int8Array.from({ length: 512 }, (_, k) => (k === 0 ? 100 : 0))).toString('base64');
  // Пять кадров; cat — на двух уверенно и на одном слабо (0,2)
  const p = (x) => Math.round(x * 255);
  const frames = {
    'a.png': [1, p(0.9), 2, p(1), 3, p(0.9), 4, p(0.8), 5, p(0.6), 9, p(0.9)],
    'b.png': [1, p(0.5), 6, p(0.9), 7, p(0.9), 9, p(0.9)],
    'c.png': [1, p(0.2), 8, p(0.7), 9, p(0.9)],
    'd.png': [8, p(0.6), 9, p(0.9)],
    'e.png': [9, p(0.9)],
  };
  await fsp.writeFile(svc.picturesPath('G'), JSON.stringify({ model: 'clip', items: Object.fromEntries(Object.keys(frames).map((f) => [`${f}\n1`, vec])) }));
  await fsp.writeFile(svc.tagsPath('G'), JSON.stringify({ model: 'wd', items: Object.fromEntries(Object.entries(frames).map(([f, l]) => [`${f}\n1`, real.pack(l)])) }));
  assert.deepStrictEqual(await svc.frameTags('G', 'a.png'), [{ tag: 'castle', p: 0.9 }, { tag: 'cat', p: 0.9 }, { tag: 'sword', p: 0.6 }], 'без 1girl, цензуры и цвета глаз');
  assert.deepStrictEqual(await svc.frameTags('G', 'b.png'), [{ tag: 'castle', p: 0.9 }, { tag: 'cat', p: 0.5 }], 'про детей — нет');
  assert.deepStrictEqual(await svc.frameTags('G', 'нет.png'), []);
  // Теги игры — для фильтра галереи: слабый тег (0,2) не в счёт, служебных и про детей нет
  const game = await svc.gameTags('G');
  const named = Object.fromEntries(game.tags.map((x) => [x.tag, x.f.map((i) => game.files[i]).sort()]));
  assert.deepStrictEqual(named, { cat: ['a.png', 'b.png'], sword: ['a.png'], maid: ['c.png', 'd.png'], castle: ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'] });
  // Без разметки — пусто
  assert.deepStrictEqual(await svc.gameTags('Нет'), { files: [], tags: [] });
  // По тегам про детей и не ищем
  assert.deepStrictEqual(new real.GalleryTags().concepts('child maid', ['child', 'maid']), [[1]]);
  assert.ok(real.shown('cat') && !real.shown('1girl') && !real.shown('white_background') && !real.shown(null));
  // Все такие теги из списка модели — и ни одного лишнего: одежда «babydoll», рюкзак, плюшевый мишка — не про детей
  for (const tag of ['child', 'child_on_child', 'child_carry', "child's_drawing",
    'baby', 'baby_bottle', 'aged_down', 'age_regression', 'age_comparison', 'pacifier', 'diaper', 'onesie', 'bib', 'randoseru', 'kindergarten_uniform', 'tomoeda_elementary_school_uniform']) assert.ok(!real.shown(tag), tag);
  for (const tag of ['babydoll', 'black_babydoll', 'backpack', 'school_bag', 'teddy_bear', 'petite', 'race_bib']) assert.ok(!real.blocked(tag), tag);
  for (const tag of ['school_uniform', 'maid', 'bag']) assert.ok(real.shown(tag), tag);
  // Запрос про детей — не ищем ни на каком языке; обычные слова с похожим началом — ищем
  for (const q of ['child', 'Child girl', 'kids', 'baby', 'ребёнок', 'дети', 'детская', 'малолетка', 'Kinder', 'kleinkind']) assert.ok(real.blockedQuery(q), q);
  for (const q of ['maid', 'castle', 'детектив', 'babydoll', 'kindness', 'school uniform', 'горничная']) assert.ok(!real.blockedQuery(q), q);
  assert.ok(real.blockedQuery('замок', 'child castle'), 'английский вариант запроса — тоже');
});

test('поиск по картинкам: кадр, у которого есть и прежний ответ распознавания, и разбор, — одной строкой, с тегами разбора', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const real = require('../src/services/galleryTags.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-dedupe-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: true, version: 'v', embedModel: 'clip' };
  svc.tags = { version: 'wd', unpack: real.unpack, list: async () => [null, 'cat'], shown: real.shown.bind(real) };
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  const vec = (x) => Buffer.from(Int8Array.from({ length: 512 }, (_, k) => (k === 0 ? x : 0))).toString('base64');
  // Файл заменили: у распознавания ключ со старым размером, у разбора — с новым и с тегами
  await fsp.writeFile(svc.visionPath('G'), JSON.stringify({ version: 'v', scores: {}, embeds: { 'a.png\n100': vec(50), 'b.png\n7': vec(40) } }));
  await fsp.writeFile(svc.picturesPath('G'), JSON.stringify({ model: 'clip', items: { 'a.png\n200': vec(90) } }));
  await fsp.writeFile(svc.tagsPath('G'), JSON.stringify({ model: 'wd', items: { 'a.png\n200': real.pack([1, 230]) } }));
  const mine = await svc.searchData('G');
  assert.deepStrictEqual([...mine.names].sort(), ['a.png', 'b.png']);
  assert.deepStrictEqual(await svc.frameTags('G', 'a.png'), [{ tag: 'cat', p: 0.9 }]);
});

test('разбор картинок: настройка главнее PICTURE_PASS; мало памяти — сам не включается, но включить можно', (t) => {
  const { analysisOn, tooSmall, turnedOff, tagThreads } = require('../src/services/galleryModels.js');
  const { option, setOption, describeOptions } = require('../src/utils/options.js');
  const was = process.env.PICTURE_PASS;
  t.after(() => { setOption('picture_analysis', null); if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  const GB = 1024 ** 3;
  delete process.env.PICTURE_PASS;
  assert.strictEqual(analysisOn(8 * GB), false, 'ни настройки, ни окружения — выключено');
  process.env.PICTURE_PASS = '1';
  assert.deepStrictEqual([analysisOn(8 * GB), analysisOn(GB), tooSmall(GB), tooSmall(8 * GB)], [true, false, true, false], 'меньше 2 ГБ — сам не включается');
  process.env.PICTURE_PASS = '0';
  assert.deepStrictEqual([analysisOn(8 * GB), tooSmall(GB), turnedOff()], [false, false, false], 'выключено окружением — не память и не человек');
  setOption('picture_analysis', true);
  assert.deepStrictEqual([option('picture_analysis'), analysisOn(GB), tooSmall(GB), describeOptions().picture_analysis.fromEnv], [true, true, false, false], 'человек включил — и окружение, и память ему не указ');
  process.env.PICTURE_PASS = '1';
  setOption('picture_analysis', false);
  assert.deepStrictEqual([analysisOn(8 * GB), turnedOff()], [false, true]);
  setOption('picture_analysis', null);
  assert.deepStrictEqual([analysisOn(8 * GB), turnedOff()], [true, false], 'настройку убрали — снова окружение');
  assert.deepStrictEqual([1, 2, 3, 4, 32].map((n) => tagThreads(n, 'fast')), [1, 1, 2, 2, 2], 'быстро: на двух ядрах разметчик не занимает оба');
  assert.deepStrictEqual([1, 2, 3, 4, 32].map((n) => tagThreads(n, 'quiet')), [1, 1, 1, 1, 1], 'тихо: один поток на любой машине');
  assert.strictEqual(tagThreads(4), 1, 'не трогали настройку — тихо');
  setOption('picture_speed', 'fast');
  assert.strictEqual(tagThreads(4), 2);
  setOption('picture_speed', null);
});

test('модели: открывается один раз на всех, закрывается после простоя и только когда ею не пользуются, потом открывается снова', async () => {
  const { ModelHolder } = require('../src/services/galleryModels.js');
  const made = [];
  const fake = () => { const m = { closed: false, release() { this.closed = true; } }; made.push(m); return m; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const hold = new ModelHolder(async () => { await wait(2); return fake(); }, { idleMs: 25 });
  const run = async (m) => { assert.strictEqual(m.closed, false, 'закрытую сессию никто не получает'); await wait(5); assert.strictEqual(m.closed, false, 'и не закрывают во время работы'); return m; };
  // Параллельные вызовы — одна сессия
  const both = await Promise.all([hold.use(run), hold.use(run), hold.use(run)]);
  assert.ok(both[0] === both[1] && both[1] === both[2]);
  assert.deepStrictEqual([made.length, hold.ready], [1, true]);
  // Работа дольше простоя: пока идёт, таймер не срабатывает
  await hold.use(async (m) => { await wait(60); assert.strictEqual(m.closed, false); });
  assert.strictEqual(hold.ready, true, 'простой считается от конца работы');
  await wait(60);
  assert.deepStrictEqual([hold.ready, made[0].closed], [false, true], 'простой — закрыта');
  // Сразу после простоя — снова работает, только открывает заново
  await Promise.all([hold.use(run), hold.use(run)]);
  assert.strictEqual(made.length, 2);
  // Выключили посреди работы: закрывается, как только досчитает
  let closedInside = null;
  const going = hold.use(async (m) => { await wait(5); closedInside = m.closed; return m; });
  await wait(1);
  hold.unload();
  const m = await going;
  await wait(1);
  assert.deepStrictEqual([closedInside, m.closed, hold.ready], [false, true, false]);
  // Пока открывается (окно поиска), выключили — закрывается сразу, как откроется
  const warming = hold.warm();
  hold.unload();
  await warming;
  await wait(1);
  assert.strictEqual(hold.ready, false);
  assert.strictEqual(made.at(-1).closed, true);
  // Закрывается медленно, а уже просят новую: дожидается и открывает новую, две в памяти не лежат
  const order = [];
  const h2 = new ModelHolder(async () => { order.push('open'); return { release: async () => { order.push('closing'); await wait(10); order.push('closed'); } }; }, { idleMs: 1000 });
  await h2.warm();
  h2.unload();
  await h2.use(async () => order.push('use'));
  assert.deepStrictEqual(order, ['open', 'closing', 'closed', 'open', 'use']);
  // Не вышло открыть — пусто, без поломки; выключение пустого держателя ни на что не влияет
  const h3 = new ModelHolder(async () => null, { idleMs: 1 });
  assert.strictEqual(await h3.use(async (x) => x), null);
  h3.unload();
  assert.strictEqual(h3.dropping, false);
  // Сломавшееся закрытие не ломает следующую работу
  const warn = console.warn;
  console.warn = () => {};
  const h4 = new ModelHolder(async () => ({ release() { throw new Error('нет'); } }), { idleMs: 1000 });
  await h4.warm();
  h4.unload();
  await h4.use(async (x) => { assert.ok(x); });
  console.warn = warn;
});

test('модели: настоящие службы отпускают сессию после простоя и работают сразу после этого', async (t) => {
  const { ModelHolder } = require('../src/services/galleryModels.js');
  const { GalleryVision } = require('../src/services/galleryVision.js');
  const { GalleryTags } = require('../src/services/galleryTags.js');
  const { GalleryText } = require('../src/services/galleryText.js');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const sessions = [];
  const session = (out) => { const s = { closed: 0, inputNames: ['x'], outputNames: ['y'], release() { s.closed++; }, run: async () => { assert.strictEqual(s.closed, 0, 'закрытая сессия не считает'); return out; } }; sessions.push(s); return s; };

  const vision = new GalleryVision();
  vision.pixels = async () => Buffer.alloc(224 * 224 * 3);
  vision.hold = new ModelHolder(async () => session({ image_embeds: { data: new Float32Array(512).fill(0.1) } }), { idleMs: 15 });
  const seen = {};
  const scores = await Promise.all([vision.score('a', seen), vision.score('b', {})]);
  assert.ok(scores.every((x) => typeof x === 'number') && seen.embed.length === 512);
  assert.strictEqual(sessions.length, 1, 'двое подряд — одна сессия');
  await wait(40);
  assert.deepStrictEqual([vision.hold.ready, sessions[0].closed], [false, 1]);
  assert.strictEqual(typeof await vision.score('c', {}), 'number');
  assert.strictEqual(sessions.length, 2);

  const tags = new GalleryTags();
  tags.names = [null, 'maid'];
  tags.pixels = async () => Buffer.alloc(448 * 448 * 3);
  tags.hold = new ModelHolder(async () => session({ y: { data: Float32Array.from([0, 0.9]) } }), { idleMs: 15 });
  assert.deepStrictEqual(require('../src/services/galleryTags.js').unpack(await tags.tag('a')), [1, 229]);
  await wait(40);
  assert.strictEqual(tags.hold.ready, false);
  assert.ok(await tags.tag('b'));
  tags.hold.unload();
  await wait(1);
  assert.strictEqual(tags.hold.ready, false);

  // Поиск сразу после простоя: «готовлю» и повтор — как в окне; запрос в обход этого тоже дожидается модели
  const text = new GalleryText();
  text.setDependencies({ mediaDir: '/нет' });
  Object.defineProperty(text, 'available', { value: true });
  const was = process.env.PICTURE_PASS;
  t.after(() => { if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  process.env.PICTURE_PASS = '1';
  const opened = [];
  text.hold = new ModelHolder(async () => {
    opened.push(1);
    return { session: session({ last_hidden_state: { data: new Float32Array(768 * 8).fill(0.2) } }), dense: new Float32Array(512 * 768).fill(0.01), vocab: new Map([['[CLS]', 1], ['[SEP]', 2], ['[UNK]', 3], ['maid', 4]]) };
  }, { close: (m) => m.session.release(), idleMs: 15 });
  assert.strictEqual(text.prepare({ start: false }).state, 'preparing', 'только спросить');
  assert.strictEqual(opened.length, 0, 'опрос модель не открывает');
  assert.strictEqual(text.prepare().state, 'preparing');
  await wait(1);
  assert.strictEqual(text.prepare().state, 'ready');
  assert.strictEqual((await text.embed('maid')).length, 512);
  await wait(40);
  assert.deepStrictEqual([text.hold.ready, text.prepare({ start: false }).state], [false, 'preparing']);
  assert.strictEqual((await text.embed('maid и ещё')).length, 512);
  assert.strictEqual(opened.length, 2);
  assert.strictEqual((await text.embed('maid')).length, 512, 'из запомненного — без модели');
  assert.strictEqual(opened.length, 2);
  await wait(40);
  // Разбор выключен: то, что скачано, работает, а чего нет — не качаем и говорим «нельзя»
  process.env.PICTURE_PASS = '0';
  assert.strictEqual(text.prepare().state, 'off', 'файлов нет — off сразу, без попытки скачать');
  assert.strictEqual(opened.length, 2);
});

test('модели: файлы — скачать только при включённом разборе, сумму считаем один раз, ход виден; выключили — скачивание обрывается', async (t) => {
  const { modelFile, modelsOnDisk, registerModels, stopDownloads } = require('../src/services/galleryModels.js');
  // Модели записывают себя при загрузке своих служб: тест, запущенный один (по имени), иначе видел бы только часть списка
  for (const m of ['galleryVision', 'galleryText', 'galleryFaces', 'galleryTags', 'peopleCg']) require(`../src/services/${m}.js`);
  const crypto = require('crypto');
  const media = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-models-'));
  t.after(() => fsp.rm(media, { recursive: true, force: true }));
  const was = process.env.PICTURE_PASS;
  const fetchWas = global.fetch;
  t.after(() => { global.fetch = fetchWas; if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; });
  const body = Buffer.from('модель');
  const spec = { url: 'http://x/m', name: `t${Date.now()}.onnx`, size: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') };
  registerModels([spec]);
  const file = path.join(media, '_models', spec.name);
  let asked = 0;
  global.fetch = async () => { asked++; return new Response(body, { headers: { 'content-length': String(body.length) } }); };
  delete process.env.PICTURE_PASS;
  await assert.rejects(modelFile(spec, media), /выключен/);
  assert.strictEqual(asked, 0, 'выключено — в сеть не ходим');
  process.env.PICTURE_PASS = '1';
  assert.strictEqual(await modelFile(spec, media), file);
  assert.strictEqual(asked, 1);
  // Уже на диске: выключенному разбору не мешает, в сеть не идёт
  delete process.env.PICTURE_PASS;
  assert.strictEqual(await modelFile(spec, media), file);
  // Сумму сверили один раз: файл не читается заново при каждом открытии сессии
  await fsp.writeFile(file, 'испорчено позже');
  assert.strictEqual(await modelFile(spec, media), file);
  assert.strictEqual(await fsp.readFile(file, 'utf8'), 'испорчено позже');
  const seen = await modelsOnDisk(media);
  assert.ok(seen.have > 0 && seen.total > 700 * 1000 * 1000, JSON.stringify(seen));
  assert.strictEqual(seen.downloading, false);
  // Обрыв: файл не появляется, временного не остаётся
  process.env.PICTURE_PASS = '1';
  const other = { ...spec, name: `s${Date.now()}.onnx` };
  let enter;
  const entered = new Promise((r) => { enter = r; });
  global.fetch = async (url, opts) => {
    const stream = new ReadableStream({
      start(c) { c.enqueue(new Uint8Array(3)); enter(); opts.signal.addEventListener('abort', () => c.error(opts.signal.reason)); },
    });
    return new Response(stream, { headers: { 'content-length': '10' } });
  };
  const going = modelFile(other, media);
  await entered;
  await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual((await modelsOnDisk(media)).downloading, true);
  stopDownloads();
  await assert.rejects(going);
  assert.strictEqual((await modelsOnDisk(media)).downloading, false);
  assert.deepStrictEqual((await fsp.readdir(path.join(media, '_models'))).filter((n) => n.startsWith('s')), []);
});

test('разбор картинок: выключили — очереди стоят, готовое сохранено, модели закрыты; строка настроек говорит, что происходит', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { setOption } = require('../src/utils/options.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-stop-'));
  const was = process.env.PICTURE_PASS;
  t.after(() => { setOption('picture_analysis', null); if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; return fsp.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
  t.mock.method(console, 'log', () => {});
  process.env.PICTURE_PASS = '1';
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G'), { recursive: true });
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  const unloaded = [];
  const files = ['a.png', 'b.png', 'c.png', 'd.png'];
  svc.cached = async () => ({ albums: [{ kind: 'cg', files }] });
  svc.scenesOf = async () => ({});
  svc.contentRoot = async () => path.join(root, 'G');
  svc.thumb = async (id, rel) => `/thumbs/${rel}`;
  const read = async () => JSON.parse(await fsp.readFile(svc.tagsPath('G'), 'utf8')).items;
  const tagged = [];
  svc.vision = { available: true, version: 'v', embedModel: 'clip', hold: { unload: () => unloaded.push('vision') }, score: async (f, out) => { out.embed = Array.from({ length: 512 }, () => 0); return 0.5; } };
  svc.tags = { version: 'wd', hold: { unload: () => unloaded.push('tags') }, tag: async (file) => { tagged.push(file); if (tagged.length === 2) { setOption('picture_analysis', false); svc.stopPictures(); } return `T:${file}`; } };
  // Идёт: разбор и сколько кадров. На втором кадре выключают
  svc.queuePictures(['G']);
  svc.queuePictures(['H', 'I']);
  const running = await svc.analysisStatus();
  assert.strictEqual(running.on, true);
  assert.strictEqual(running.state, 'analysing');
  while (svc.pictureQueue) await new Promise((r) => setTimeout(r, 2));
  // Проход выходит не сразу (закрывает модели, гасит строку настроек); под нагрузкой — дольше, ждём это, но не больше 2 с
  for (let i = 0; i < 400 && (unloaded.length < 4 || svc.pictureStatus()); i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepStrictEqual(tagged, ['/thumbs/a.png', '/thumbs/b.png'], 'после текущего кадра — стоп, ни в какую другую игру не идёт');
  assert.deepStrictEqual(Object.keys(await read()).sort(), ['a.png\n0', 'b.png\n0'], 'готовое сохранено, продолжится с места');
  assert.deepStrictEqual(unloaded.sort(), ['tags', 'tags', 'vision', 'vision'], 'и сразу, и когда проход вышел: кадр на ходу мог открыть модель заново');
  assert.strictEqual(svc.pictureStatus(), null);
  // Выключено человеком: новая игра в очередь не встаёт, галерея без фонового распознавания
  svc.queuePictures(['G']);
  svc.prepare(['G']);
  assert.ok(!svc.pictureQueue && !svc.preparing);
  assert.deepStrictEqual(await svc.analysisStatus(), { on: false, state: 'off' });
  let vision = 0;
  svc.vision.score = async () => { vision++; return null; };
  await svc.visionPass('G');
  assert.strictEqual(vision, 0);
  // Включили: продолжает с места
  setOption('picture_analysis', true);
  tagged.length = 0;
  svc.tags.tag = async (file) => { tagged.push(file); return `T:${file}`; };
  svc.queuePictures(['G']);
  while (svc.pictureStatus()) await new Promise((r) => setTimeout(r, 2));
  assert.deepStrictEqual(tagged, ['/thumbs/c.png', '/thumbs/d.png']);
  assert.deepStrictEqual(Object.keys(await read()).sort(), files.map((f) => `${f}\n0`));
  // Моделей на диске нет, очередь прошла — ждёт первую игру; файлы есть — готово
  assert.strictEqual((await svc.analysisStatus()).state, 'waiting');
  await fsp.mkdir(path.join(root, '_media', '_models'), { recursive: true });
  await fsp.writeFile(path.join(root, '_media', '_models', 'clip-vit-b32-vision-q8.onnx'), 'x');
  assert.strictEqual((await svc.analysisStatus()).state, 'done');
  // Без модуля или с GALLERY_VISION=0 — недоступно, как бы ни стоял переключатель
  svc.vision.available = false;
  assert.strictEqual((await svc.analysisStatus()).state, 'unavailable');
});

// Игра из files и модели-подделки: запоминают, что считалось и сколько кадров шло одновременно (миниатюра — тоже часть кадра)
async function pictureSpeedRig(t, files) {
  const { GalleryService } = require('../src/services/gallery.js');
  const { setOption } = require('../src/utils/options.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-speed-'));
  t.after(() => { setOption('picture_analysis', null); setOption('picture_speed', null); return fsp.rm(root, { recursive: true, force: true }); });
  t.mock.method(console, 'log', () => {});
  setOption('picture_analysis', true);
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  for (const id of ['G', 'H']) {
    await fsp.mkdir(path.join(root, id), { recursive: true });
    await fsp.mkdir(path.join(root, '_media', id), { recursive: true });
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const rig = { svc, setOption, wait, now: 0, peak: 0, order: [], steps: [] };
  const work = async (name, ms) => {
    rig.now++;
    rig.peak = Math.max(rig.peak, rig.now);
    rig.order.push(name);
    const p = svc.pictureStatus();
    if (p && name !== 'thumb') rig.steps.push(Math.min(p.embeds.done, p.tags.done));
    await wait(ms);
    rig.now--;
  };
  svc.cached = async () => ({ albums: [{ kind: 'cg', files }] });
  svc.scenesOf = async () => ({});
  svc.contentRoot = async () => path.join(root, 'G');
  svc.build = () => ({ promise: Promise.resolve() });
  svc.thumb = async (id, rel) => { await work('thumb', 1); return `/thumbs/${rel}`; };
  svc.vision = { available: true, version: 'v', embedModel: 'clip', hold: { unload() {} }, score: async (f, out) => { await work('embed', 4); out.embed = Array.from({ length: 512 }, () => 0); return 0.5; } };
  svc.tags = { version: 'wd', hold: { unload() {} }, tag: async (file) => { await work('tag', 8); return `T:${file}`; } };
  // Распознавание мешало бы смотреть порядок кадров; там, где нужно, тест убирает эту подмену
  svc.visionPass = async () => {};
  rig.finish = async (q) => {
    const deadline = Date.now() + 10000;
    while (q.embeds.running || q.tags.running) {
      assert.ok(Date.now() < deadline, 'разбор завис');
      await wait(2);
    }
  };
  rig.run = async (ids) => { svc.queuePictures(ids); await rig.finish(svc.pictureQueue); };
  return rig;
}

test('скорость разбора: тихо — один кадр на всю машину, очереди идут через кадр, ход «Разбираю кадры» ровный', async (t) => {
  const files = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png'];
  const rig = await pictureSpeedRig(t, files);
  await rig.run(['G']);
  assert.strictEqual(rig.peak, 1, 'ни миниатюра, ни модель не идут рядом с другим кадром');
  const models = rig.order.filter((x) => x !== 'thumb');
  assert.strictEqual(models.length, files.length * 2);
  for (let i = 1; i < models.length; i++) assert.notStrictEqual(models[i], models[i - 1], `через кадр: ${models}`);
  // Счётчик — меньшее из двух очередей: растёт по одному, без рывков и откатов
  for (let i = 1; i < rig.steps.length; i++) assert.ok(rig.steps[i] - rig.steps[i - 1] === 0 || rig.steps[i] - rig.steps[i - 1] === 1, `ход: ${rig.steps}`);
  assert.ok(rig.steps.at(-1) >= files.length - 1, `ход: ${rig.steps}`);
  assert.strictEqual(rig.svc.frameTurns.busy, false);

  // Распознавание перед разбором игры — в той же очереди
  const again = await pictureSpeedRig(t, files);
  delete again.svc.visionPass;
  await again.run(['G']);
  assert.ok(again.order.includes('embed') && again.order.includes('tag'));
  assert.strictEqual(again.peak, 1, 'visionPass не идёт рядом с кадром разметчика');
});

test('скорость разбора: быстро — обе очереди сразу, как раньше; переключение действует со следующего кадра', async (t) => {
  const rig = await pictureSpeedRig(t, ['a.png', 'b.png', 'c.png', 'd.png']);
  rig.setOption('picture_speed', 'fast');
  await rig.run(['G']);
  assert.strictEqual(rig.peak, 2, 'векторы и теги считаются одновременно');
  assert.strictEqual(rig.svc.frameTurns.busy, false, 'очередь кадров не при деле');

  // Быстро → тихо посреди прохода: дальше по одному
  const mid = await pictureSpeedRig(t, ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png']);
  mid.setOption('picture_speed', 'fast');
  const tag = mid.svc.tags.tag;
  let frames = 0;
  mid.svc.tags.tag = async (file) => {
    if (++frames > 1) return tag(file);
    // Кадр, начатый быстро, досчитывает рядом с другими; считаем то, что после него
    mid.setOption('picture_speed', 'quiet');
    const out = await tag(file);
    mid.peak = 0;
    return out;
  };
  await mid.run(['G']);
  assert.strictEqual(mid.peak, 1);
});

test('скорость разбора: упавший кадр отдаёт очередь, разбор идёт дальше', async (t) => {
  const { FrameTurns } = require('../src/services/galleryModels.js');
  const turns = new FrameTurns();
  let second = false;
  const fails = turns.run(async () => { await new Promise((r) => setTimeout(r, 2)); throw new Error('onnx'); });
  const next = turns.run(async () => { second = true; return 7; });
  await assert.rejects(fails, /onnx/);
  assert.strictEqual(await next, 7);
  assert.ok(second);
  assert.strictEqual(turns.busy, false);

  const rig = await pictureSpeedRig(t, ['a.png', 'b.png', 'c.png']);
  const { tag } = rig.svc.tags;
  rig.svc.tags.tag = async (file) => { if (file.endsWith('b.png')) throw new Error('onnx'); return tag(file); };
  const { score } = rig.svc.vision;
  rig.svc.vision.score = async (file, out) => { if (file.endsWith('a.png')) throw new Error('onnx'); return score(file, out); };
  await rig.run(['G']);
  assert.strictEqual(rig.peak, 1);
  assert.strictEqual(rig.svc.frameTurns.busy, false);
  assert.deepStrictEqual(Object.keys(JSON.parse(await fsp.readFile(rig.svc.tagsPath('G'), 'utf8')).items).sort(), ['a.png\n0', 'c.png\n0'], 'кадр после упавшего посчитан');
});

test('скорость разбора: остановка не ждёт очередь кадров и не оставляет её занятой', async (t) => {
  const rig = await pictureSpeedRig(t, ['a.png', 'b.png', 'c.png']);
  const { svc } = rig;
  const { thumb } = svc;
  let release;
  const blocked = new Promise((r) => { release = r; });
  let started = 0;
  svc.thumb = async (id, rel) => { started++; await blocked; return thumb(id, rel); };
  svc.queuePictures(['G']);
  const q = svc.pictureQueue;
  // Одна очередь считает кадр, вторая ждёт своего хода
  for (let i = 0; i < 2000 && !svc.frameTurns.waiting.length; i++) await rig.wait(2);
  assert.strictEqual(svc.frameTurns.waiting.length, 1);
  svc.stopPictures();
  assert.strictEqual(svc.pictureStatus(), null, 'остановка отвечает сразу, не дожидаясь кадра');
  release();
  await rig.finish(q);
  assert.strictEqual(started, 1, 'кадр, ждавший очереди, считать не начал');
  assert.strictEqual(svc.frameTurns.busy, false);
  assert.strictEqual(svc.frameTurns.waiting.length, 0);

  // Включили снова — очередь свободна, продолжает с места
  svc.thumb = thumb;
  await rig.run(['G']);
  assert.deepStrictEqual(Object.keys(JSON.parse(await fsp.readFile(svc.tagsPath('G'), 'utf8')).items).sort(), ['a.png\n0', 'b.png\n0', 'c.png\n0']);
});

test('скорость разбора: смена закрывает сессию разметчика, кадр на ходу досчитывает, следующий открывает с новым числом потоков', async (t) => {
  const { ModelHolder, tagThreads } = require('../src/services/galleryModels.js');
  const rig = await pictureSpeedRig(t, ['a.png']);
  const opened = [];
  let closed = 0;
  rig.svc.tags.hold = new ModelHolder(async () => { opened.push(tagThreads(4)); return { release: async () => { closed++; } }; }, { idleMs: 60000 });
  const { hold } = rig.svc.tags;
  await hold.use(async () => {
    assert.deepStrictEqual(opened, [1], 'тихо — один поток');
    rig.setOption('picture_speed', 'fast');
    rig.svc.pictureSpeedChanged();
    await rig.wait(5);
    assert.strictEqual(closed, 0, 'кадр на ходу сессию не теряет');
  });
  await hold.closing;
  assert.strictEqual(closed, 1);
  assert.strictEqual(hold.ready, false);
  await hold.use(async () => {});
  assert.deepStrictEqual(opened, [1, 2]);
  rig.setOption('picture_speed', null);
  hold.unload();
  await hold.closing;
  assert.strictEqual(hold.ready, false, 'никто не считает — закрылась сразу');
});

test('скорость разбора: то, что просил человек, очереди кадров не ждёт; фоновое распознавание — ждёт', async (t) => {
  const { inBackground } = require('../src/services/gallery.js');
  const rig = await pictureSpeedRig(t, ['a.png', 'b.png']);
  const { svc } = rig;
  delete svc.visionPass;
  let free;
  const frame = svc.frameTurns.run(() => new Promise((r) => { free = r; }));
  svc.knows = async () => true;
  svc.searchData = async () => null;
  assert.ok(await svc.frameVector('G', 'a.png'), '«Похожие»');
  assert.ok(await svc.imageVector(Buffer.from('x')), 'поиск по своей картинке');
  await svc.visionPass('G');
  assert.ok(rig.order.includes('embed'), 'распознавание, начатое открытием галереи');
  const before = rig.order.length;
  let waited = true;
  const queued = inBackground(() => svc.visionPass('H')).then(() => { waited = false; });
  await rig.wait(30);
  assert.ok(waited && rig.order.length === before, 'фоновое стоит в очереди');
  free();
  await frame;
  await queued;
  assert.ok(rig.order.length > before);
});

test('скорость разбора: настройка главнее PICTURE_SPEED, чужое значение не принимается', (t) => {
  const { option, setOption, checkOption, describeOptions } = require('../src/utils/options.js');
  const was = process.env.PICTURE_SPEED;
  t.after(() => { setOption('picture_speed', null); if (was === undefined) delete process.env.PICTURE_SPEED; else process.env.PICTURE_SPEED = was; });
  delete process.env.PICTURE_SPEED;
  assert.strictEqual(option('picture_speed'), 'quiet', 'ничего не задано — тихо');
  process.env.PICTURE_SPEED = 'fast';
  assert.strictEqual(option('picture_speed'), 'fast');
  assert.strictEqual(setOption('picture_speed', 'quiet'), 'quiet');
  assert.deepStrictEqual([option('picture_speed'), describeOptions().picture_speed.fromEnv], ['quiet', false], 'менять можно и при заданном окружении');
  for (const bad of ['turbo', '', 5, true, ['fast'], {}]) assert.strictEqual(checkOption('picture_speed', bad), undefined, String(bad));
  assert.strictEqual(setOption('picture_speed', 'turbo'), undefined);
  assert.strictEqual(option('picture_speed'), 'quiet', 'негодное не затирает сохранённое');
  assert.strictEqual(checkOption('picture_speed', null), null, 'null — вернуть по умолчанию');
  setOption('picture_speed', null);
  process.env.PICTURE_SPEED = 'turbo';
  assert.strictEqual(option('picture_speed'), 'quiet', 'опечатка в окружении — по умолчанию');
});

test('разбор картинок: выключили, пока проход читает файлы игры, — новых кадров нет', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { setOption } = require('../src/utils/options.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-stop-early-'));
  const was = process.env.PICTURE_PASS;
  t.after(() => { setOption('picture_analysis', null); if (was === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = was; return fsp.rm(root, { recursive: true, force: true }); });
  t.mock.method(console, 'log', () => {});
  process.env.PICTURE_PASS = '1';
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G'), { recursive: true });
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  svc.cached = async () => ({ albums: [{ kind: 'cg', files: ['a.png', 'b.png', 'c.png'] }] });
  svc.contentRoot = async () => path.join(root, 'G');
  svc.thumb = async (id, rel) => `/thumbs/${rel}`;
  const seen = [];
  svc.vision = { available: true, version: 'v', embedModel: 'clip', score: async (f) => { seen.push(f); return null; } };
  svc.tags = { version: 'wd', tag: async (f) => { seen.push(f); return `T:${f}`; } };
  // До первого кадра: очередь уже убрана, а проход ещё не начал считать
  svc.scenesOf = async () => { setOption('picture_analysis', false); svc.stopPictures(); return {}; };
  svc.queuePictures(['G']);
  const queues = Object.values(svc.pictureQueue);
  while (queues.some((q) => q.running)) await new Promise((r) => setTimeout(r, 2));
  assert.deepStrictEqual(seen, [], 'модель не открывается снова, ни одного кадра');
});

test('разбор картинок: галерею собрали при выключенном разборе — включили, и её кадры распознаются', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const { setOption } = require('../src/utils/options.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-vision-on-'));
  t.after(() => { setOption('picture_analysis', null); return fsp.rm(root, { recursive: true, force: true }); });
  t.mock.method(console, 'log', () => {});
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  await fsp.mkdir(path.join(root, 'G'), { recursive: true });
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  // Оглавление уже есть и без пометки visionMissing: пересборки не будет, ответы может дать только очередь
  svc.cached = async () => ({ albums: [{ kind: 'cg', files: ['a.png'] }] });
  svc.scenesOf = async () => ({});
  svc.contentRoot = async () => path.join(root, 'G');
  svc.thumb = async (id, rel) => `/thumbs/${rel}`;
  let built = 0;
  svc.build = () => { built++; return { promise: Promise.resolve() }; };
  const embed = Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0));
  svc.vision = { available: true, version: 'v', embedModel: 'clip', score: async (f, out) => { out.embed = embed; return 0.1; } };
  svc.tags = { version: 'wd', tag: async (f) => `T:${f}` };
  setOption('picture_analysis', false);
  await svc.visionPass('G');
  assert.deepStrictEqual((await svc.visionLoad('G')).scores, {}, 'выключено — не распознаём');
  setOption('picture_analysis', true);
  svc.queuePictures(['G']);
  while (svc.pictureStatus()) await new Promise((r) => setTimeout(r, 2));
  assert.deepStrictEqual((await svc.visionLoad('G')).scores, { 'a.png\n0': 0.1 });
  assert.strictEqual(built, 1, 'новый ответ — оглавление пересобирается, альбом может уйти из CG');
  // Второй раз ответы уже есть — пересборки нет
  svc.queuePictures(['G'], { first: true });
  while (svc.pictureStatus()) await new Promise((r) => setTimeout(r, 2));
  assert.strictEqual(built, 1);
});

test('поиск по картинкам: векторы игр отпускаются после простоя, ответ тот же', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-idle-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.vision = { available: true, version: 'v', embedModel: 'clip' };
  svc.tags = { version: 'wd' };
  svc.searchIdleMs = 10;
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  const vec = Buffer.from(Int8Array.from({ length: 512 }, (_, k) => (k === 0 ? 100 : 0))).toString('base64');
  await fsp.writeFile(svc.picturesPath('G'), JSON.stringify({ model: 'clip', items: { 'a.png\n1': vec } }));
  const first = await svc.searchData('G');
  assert.strictEqual(svc.searchMemo.size, 1);
  assert.strictEqual(await svc.searchData('G'), first, 'пока спрашивают — из памяти');
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(svc.searchMemo.size, 0);
  const again = await svc.searchData('G');
  assert.notStrictEqual(again, first);
  assert.deepStrictEqual([...again.names], [...first.names]);
  assert.deepStrictEqual([...again.mat], [...first.mat]);
});

test('поиск по картинкам: warmSearch поднимает векторы всех игр одним проходом, повтор во время прохода не читает заново', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const svc = new GalleryService();
  const asked = [];
  svc.searchData = async (id) => { asked.push(id); if (id === 'bad') throw new Error('нечитаемо'); return null; };
  const first = svc.warmSearch(['A', 'bad', 'B']);
  assert.strictEqual(svc.warmSearch(['A', 'bad', 'B']), first, 'идущий проход один');
  await first;
  assert.deepStrictEqual(asked, ['A', 'bad', 'B'], 'сбой одной игры проход не обрывает');
  await svc.warmSearch(['C']);
  assert.deepStrictEqual(asked, ['A', 'bad', 'B', 'C'], 'после конца — новый проход');
});

test('теги кадров по играм: сводка из файла тегов, один кадр не в счёт, скрытые не идут; «Что на картинках» — то, что отличает игру', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const real = require('../src/services/galleryTags.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'pic-summary-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.mediaDir = root;
  const names = ['cat', 'sword', 'maid', 'child', '1girl'];
  svc.tags = Object.assign(Object.create(real), { version: 'v', list: async () => names, shown: real.shown.bind(real) });
  const sure = 200;
  const weak = 10;
  const write = async (id, frames) => {
    await fsp.mkdir(path.join(root, id), { recursive: true });
    await fsp.writeFile(svc.tagsPath(id), JSON.stringify({ model: 'v', items: Object.fromEntries(frames.map((f, i) => [`f${i}.png\n1`, f === '' ? '' : real.pack(f)])) }));
  };
  // A: cat на всех, sword на двух, maid на одном, неуверенный sword не считается, служебный и детский тег — не показываем
  await write('A', [[0, sure, 1, sure, 2, sure, 3, sure, 4, sure], [0, sure, 1, sure], [0, sure, 1, weak], [0, sure], '']);
  // B и C: cat у всех — он не отличает игру
  await write('B', [[0, sure], [0, sure], [2, sure], [2, sure]]);
  await write('C', [[0, sure], [0, sure]]);
  const lib = await svc.libraryTags(['A', 'B', 'C', 'Без разметки']);
  assert.strictEqual(lib.covered, 3);
  const of = (id) => { const m = {}; for (let k = 0; k < lib.games[id].length; k += 2) m[lib.tags[lib.games[id][k]]] = lib.games[id][k + 1]; return m; };
  assert.deepStrictEqual(of('A'), { cat: 4, sword: 2 }, 'кадр с пустой строкой, неуверенный тег, тег на одном кадре, служебный и про детей — не в счёт');
  assert.deepStrictEqual(of('B'), { cat: 2, maid: 2 });
  assert.ok(!('Без разметки' in lib.games));
  const hidden = await svc.libraryTags(['A'], { hide: ['sword'] });
  assert.deepStrictEqual(hidden.tags, ['cat'], 'скрытый тег фильтру не нужен');
  const inside = await svc.gameInside('A', ['A', 'B', 'C']);
  assert.strictEqual(inside.frames, 4, 'нечитаемый кадр — не кадр');
  assert.deepStrictEqual(inside.tags.map((x) => x.tag), ['sword', 'cat'], 'редкий в библиотеке тег выше частого, хотя кадров с ним меньше');
  assert.deepStrictEqual(inside.tags[0], { tag: 'sword', n: 2 });
  assert.deepStrictEqual(await svc.gameInside('Без разметки', ['A']), { frames: 0, tags: [] });
  assert.deepStrictEqual((await svc.gameInside('A', ['A', 'B', 'C'], { hide: ['sword'] })).tags.map((x) => x.tag), ['cat'], 'скрытый тег не показываем');
  // Тег на одном кадре в другой игре не делает его частым: редкость считается по тому же порогу, что и список
  await write('D', [[1, sure], [0, sure], [0, sure]]);
  await write('E', [[1, sure], [0, sure], [0, sure]]);
  const noisy = await svc.gameInside('A', ['A', 'D', 'E']);
  assert.deepStrictEqual(noisy.tags[0].tag, 'sword');
  assert.ok(noisy.tags[0].n === 2);
  // Разбор дописал файл — сводка новая
  await write('C', [[1, sure], [1, sure], [1, sure]]);
  await fsp.utimes(svc.tagsPath('C'), new Date(), new Date(Date.now() + 5000));
  assert.strictEqual((await svc.tagSummary('C')).tags.get('sword'), 3);
  // Испорченный файл не запоминаем: дописанный прочитаем
  await fsp.writeFile(svc.tagsPath('B'), '{');
  await fsp.utimes(svc.tagsPath('B'), new Date(), new Date(Date.now() + 9000));
  assert.strictEqual(await svc.tagSummary('B'), null);
  assert.ok(!svc.tagMemo.has('B'));
});

test('лента картинок: по рисунку с альбома, без фонов, без скрытых и детских тегов; игра с таким содержимым или с одним рисунком не идёт', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const real = require('../src/services/galleryTags.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'pic-feed-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.mediaDir = root;
  const names = ['kimono', 'maid', 'toddler', 'no_humans'];
  svc.tags = Object.assign(Object.create(real), { version: 'v', list: async () => names });
  const [kimono, maid, toddler, bg] = [[0, 200], [1, 200], [2, 200], [3, 200]];
  const indexes = {};
  svc.cached = async (id) => indexes[id] || null;
  const write = async (id, albums, frames) => {
    indexes[id] = { albums };
    await fsp.mkdir(path.join(root, id), { recursive: true });
    await fsp.writeFile(svc.tagsPath(id), JSON.stringify({ model: 'v', items: Object.fromEntries(Object.entries(frames).map(([f, p]) => [`${f}\n1`, p && real.pack(p)])) }));
  };
  const cg = (key, files, more = {}) => ({ key, kind: 'cg', w: 800, h: 600, files, cover: files[0], ...more });
  await write('A', [
    cg('variants', ['a1.png', 'a2.png', 'a3.png']),
    cg('backdrop', ['b.png']),
    cg('anim', ['c.png'], { anim: true }),
    cg('panel', ['d.png'], { panel: true }),
    cg('unseen', ['e.png']),
    cg('broken', ['g.png']),
    { key: 'layers', kind: 'layer', w: 1, h: 1, files: ['f.png'], cover: 'f.png' },
    cg('loose', ['l1.png', 'l2.png'], { loose: true }),
    cg('maid', ['m1.png', 'm2.png']),
  ], { 'a1.png': kimono, 'a2.png': kimono, 'a3.png': kimono, 'b.png': bg, 'c.png': kimono, 'd.png': kimono, 'f.png': kimono, 'g.png': '', 'l1.png': kimono, 'l2.png': kimono, 'm1.png': maid, 'm2.png': kimono });
  const files = (g) => g.frames.map((f) => f.file);
  const [a] = await svc.feedGames(['A', 'Без разметки'], { per: 10 });
  assert.deepStrictEqual(files(a), ['a1.png', 'l1.png', 'l2.png', 'm1.png'], 'один кадр с альбома (обложка), у россыпи — каждый; фон, анимация, панель, слой, неразмеченный, нечитаемый — нет');
  assert.deepStrictEqual(a.frames[0], { file: 'a1.png', w: 800, h: 600, key: 'variants' }, 'размер и ключ альбома: кадр из ленты открывается в своём альбоме');
  assert.strictEqual(a.total, 4, 'сколько рисунков игры в ленте всего — для заголовка главы');
  // «Россыпь»: в оглавлении у неё размер экрана, а у кадра — свой, из заголовка файла (ряды ленты считают по нему)
  const png = Buffer.alloc(40);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(png);
  png.writeUInt32BE(1200, 16);
  png.writeUInt32BE(400, 20);
  // Путь — от папки игры (contentRoot), без второго чтения оглавления: кадр ленты и так из него. За папку игры не выходим
  const gameRoot = path.join(root, 'game-A');
  await fsp.mkdir(gameRoot, { recursive: true });
  await fsp.writeFile(path.join(gameRoot, 'l1.png'), png);
  await fsp.writeFile(path.join(root, 'outside.png'), png);
  svc.contentRoot = async () => gameRoot;
  const sized = (await svc.feedGames(['A'], { per: 10 }))[0].frames.find((f) => f.file === 'l1.png');
  assert.deepStrictEqual([sized.w, sized.h, sized.key], [1200, 400, 'loose']);
  assert.strictEqual(await svc.frameSize('A', '../outside.png'), null, 'за папку игры — нет');
  delete svc.contentRoot;
  // Размеры читаются только у отобранных кадров, а не у первого кадра каждого альбома игры
  const lots = Array.from({ length: 40 }, (_, i) => cg(`k${i}`, [`k${i}.png`]));
  await write('M', lots, Object.fromEntries(lots.map((x) => [x.files[0], kimono])));
  let asked = 0;
  svc.frameSize = async () => { asked++; return null; };
  const [many4] = await svc.feedGames(['M'], { per: 4 });
  assert.deepStrictEqual([many4.frames.length, many4.total, asked], [4, 40, 4]);
  delete svc.frameSize;
  const [b] = await svc.feedGames(['A'], { per: 10, hide: ['maid'] });
  assert.deepStrictEqual(files(b), ['a1.png', 'l1.png', 'l2.png', 'm2.png'], 'скрытый тег на обложке — следующий кадр того же альбома');
  // Лимит: кадры разные и из разных частей игры
  const [c] = await svc.feedGames(['A'], { per: 2 });
  assert.strictEqual(new Set(files(c)).size, 2);
  assert.ok(['a1.png', 'l1.png'].includes(files(c)[0]) && ['l2.png', 'm1.png'].includes(files(c)[1]), files(c).join());

  // Кадр с тегом про детей — не показываем; остальные кадры игры идут
  // и весь его альбом: варианты того же рисунка разметчик мог пропустить. Один файл в двух альбомах — один раз
  const many = Array.from({ length: 30 }, (_, i) => `n${i}.png`);
  await write('B', [cg('x', ['x.png', 'x2.png']), cg('y', ['y.png', 'shared.png']), cg('z', ['shared.png']), cg('many', many), cg('mix', ['m1.png', 'm2.png', 'm3.png'], { loose: true })],
    Object.fromEntries([['x.png', toddler], ['x2.png', kimono], ['y.png', kimono], ['shared.png', kimono], ['m1.png', kimono], ['m2.png', toddler], ['m3.png', kimono], ...many.map((f) => [f, kimono])]));
  assert.deepStrictEqual(files((await svc.feedGames(['B'], { per: 10 }))[0]), ['y.png', 'shared.png', 'n0.png', 'm1.png', 'm3.png']);
  // Таких кадров много — остальные про тех же героев: игры в ленте нет
  await write('C', [cg('x', ['x.png']), cg('y', ['y.png']), cg('z', ['z.png'])], { 'x.png': toddler, 'y.png': kimono, 'z.png': kimono });
  assert.deepStrictEqual(await svc.feedGames(['C']), []);
  // Доля — среди кадров CG с людьми: кадры роликов и фоны её не разбавляют
  await write('E', [cg('x', ['x.png']), cg('y', ['y.png']), cg('z', ['z.png']), cg('bg', ['bg.png'])],
    Object.fromEntries([['x.png', toddler], ['y.png', kimono], ['z.png', kimono], ['bg.png', bg], ...Array.from({ length: 200 }, (_, i) => [`movie${i}.png`, kimono])]));
  assert.deepStrictEqual(await svc.feedGames(['E']), []);
  // Один рисунок — не глава
  await write('D', [cg('x', ['x.png', 'x2.png'])], { 'x.png': kimono, 'x2.png': kimono });
  assert.deepStrictEqual(await svc.feedGames(['D']), []);
  // Разбор дописал файл — лента новая; испорченный файл не запоминаем
  await write('D', [cg('x', ['x.png']), cg('y', ['y.png'])], { 'x.png': kimono, 'y.png': kimono });
  await fsp.utimes(svc.tagsPath('D'), new Date(), new Date(Date.now() + 5000));
  assert.strictEqual((await svc.feedGames(['D']))[0].frames.length, 2);
  await fsp.writeFile(svc.tagsPath('D'), '{');
  await fsp.utimes(svc.tagsPath('D'), new Date(), new Date(Date.now() + 9000));
  assert.deepStrictEqual(await svc.feedGames(['D']), []);
  assert.ok(!svc.feedMemo.has('D'));
});

test('панель «Теги» окна «Галерея»: числа среди отобранного, детские и скрытые теги не считаются, лента и поиск сужаются', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const real = require('../src/services/galleryTags.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'pic-tags-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: root });
  svc.vision = { available: true, version: 'v', embedModel: 'clip' };
  const names = ['kimono', 'maid', 'toddler', 'bed', 'no_humans'];
  svc.tags = Object.assign(Object.create(real), { version: 'v', list: async () => names });
  const pack = (...ids) => real.pack(ids.flatMap((i) => [i, 200]));
  const indexes = {};
  svc.cached = async (id) => indexes[id] || null;
  const vec = (i) => Buffer.from(Int8Array.from({ length: 512 }, (_, k) => (k === 0 ? 100 : k === i + 1 ? 120 : 0))).toString('base64');
  const write = async (id, albums, frames) => {
    indexes[id] = { albums };
    await fsp.mkdir(path.join(root, id), { recursive: true });
    const keys = Object.keys(frames);
    await fsp.writeFile(svc.tagsPath(id), JSON.stringify({ model: 'v', items: Object.fromEntries(keys.map((k) => [`${k}\n1`, frames[k] && pack(...frames[k])])) }));
    await fsp.writeFile(svc.picturesPath(id), JSON.stringify({ model: 'clip', items: Object.fromEntries(keys.map((k, i) => [`${k}\n1`, vec(i)])) }));
  };
  const cg = (key, files) => ({ key, kind: 'cg', w: 800, h: 600, files, cover: files[0] });
  // A: a1 kimono+maid, a2 kimono+bed; C: c1 maid+toddler (тег про детей: в числа не идёт, кадр остаётся; игры с такими кадрами в ленте нет)
  await write('A', [cg('a1', ['a1.png']), cg('a2', ['a2.png'])], { 'a1.png': [0, 1], 'a2.png': [0, 3] });
  await write('C', [cg('c1', ['c1.png'])], { 'c1.png': [1, 2] });
  await write('B', [cg('b1', ['b1.png']), cg('b2', ['b2.png'])], { 'b1.png': [0, 1], 'b2.png': [3] });
  const count = (r) => Object.fromEntries(r.tags.map((x) => [x.tag, x.n]));

  const all = await svc.tagCounts(['A', 'B', 'C', 'Нет']);
  assert.strictEqual(all.total, 5);
  assert.deepStrictEqual(count(all), { kimono: 3, maid: 3, bed: 2 }, 'тег про детей не показывается ни в числах, ни в списке');
  assert.deepStrictEqual(all.tags.map((x) => x.tag), ['kimono', 'maid', 'bed'], 'частые первыми, при равных — по имени');

  const withMaid = await svc.tagCounts(['A', 'B', 'C'], { tags: ['maid'] });
  assert.strictEqual(withMaid.total, 3);
  assert.deepStrictEqual(count(withMaid), { kimono: 2, maid: 3 }, 'числа считаются среди отобранного: тега bed с maid не бывает — его в списке нет');
  assert.deepStrictEqual(count(await svc.tagCounts(['A', 'B', 'C'], { tags: ['maid', 'kimono'] })), { kimono: 2, maid: 2 });
  assert.deepStrictEqual(await svc.tagCounts(['A', 'B', 'C'], { tags: ['kimono', 'no_humans'] }), { total: 0, tags: [] });
  assert.deepStrictEqual(await svc.tagCounts(['A', 'B', 'C'], { tags: ['нет_такого'] }), { total: 0, tags: [] });
  const without = await svc.tagCounts(['A', 'B', 'C'], { not: ['maid'] });
  assert.deepStrictEqual([without.total, count(without)], [2, { kimono: 1, bed: 2 }]);
  const hid = await svc.tagCounts(['A', 'B', 'C'], { hide: ['bed'] });
  assert.deepStrictEqual([hid.total, count(hid)], [3, { kimono: 2, maid: 3 }], 'скрытый тег: кадры с ним и сам тег не считаются');
  // Разбор дописал файл — числа новые
  await write('B', [cg('b1', ['b1.png'])], { 'b1.png': [3] });
  await fsp.utimes(svc.tagsPath('B'), new Date(), new Date(Date.now() + 5000));
  assert.deepStrictEqual(count(await svc.tagCounts(['B'])), { bed: 1 });
  await write('B', [cg('b1', ['b1.png']), cg('b2', ['b2.png'])], { 'b1.png': [0, 1], 'b2.png': [3] });
  await fsp.utimes(svc.tagsPath('B'), new Date(), new Date(Date.now() + 9000));

  // Заменённый файл (прежний ключ «имя\nразмер» рядом с новым) — одна строка по последней записи; кадра нет в оглавлении —
  // не считаем (как в searchData). Три запроса разом на холодную игру — файл разобран один раз
  await fsp.mkdir(path.join(root, 'R'), { recursive: true });
  await fsp.writeFile(svc.tagsPath('R'), JSON.stringify({ model: 'v', items: { 'r.png\n1': pack(0), 'r.png\n2': pack(1), 'gone.png\n1': pack(3) } }));
  indexes.R = { albums: [] };
  svc.memo.set('R', { files: new Set(['r.png']) });
  const load = svc.passLoad;
  let reads = 0;
  svc.passLoad = function (...args) { reads++; return load.apply(this, args); };
  const three = await Promise.all([svc.tagCounts(['R']), svc.tagCounts(['R']), svc.tagCounts(['R'])]);
  svc.passLoad = load;
  assert.deepStrictEqual(three[0], { total: 1, tags: [{ tag: 'maid', n: 1 }] });
  assert.strictEqual(reads, 1);

  // Лента: кадры только подходящие, игре хватает одного рисунка; без выбора — как раньше (две игры по два рисунка)
  const files = (r) => r.map((g) => `${g.id}:${g.frames.map((f) => f.file).sort().join()}`);
  assert.deepStrictEqual(files(await svc.feedGames(['A', 'B'], { per: 10, tags: ['maid'] })), ['A:a1.png', 'B:b1.png']);
  assert.deepStrictEqual(files(await svc.feedGames(['A', 'B'], { per: 10, tags: ['kimono'], not: ['maid'] })), ['A:a2.png']);
  assert.deepStrictEqual(await svc.feedGames(['A', 'B'], { tags: ['no_humans'] }), []);
  assert.deepStrictEqual(await svc.feedGames(['A', 'B'], { tags: ['нет_такого'] }), []);
  assert.deepStrictEqual(files(await svc.feedGames(['A', 'B'], { per: 10, not: ['kimono'] })), ['B:b2.png']);
  assert.deepStrictEqual(files(await svc.feedGames(['A'], { per: 10 })).length, 1);

  // Числа для Ленты — по её рисункам (feedTagCounts): игры C в ленте нет (кадр с тегом про детей), поэтому maid здесь 2, а не 3,
  // как в Поиске: тег с числом не даёт пустой ленты
  const feed = await svc.feedTagCounts(['A', 'B', 'C']);
  assert.deepStrictEqual([feed.total, count(feed)], [4, { kimono: 3, maid: 2, bed: 2 }]);
  assert.deepStrictEqual(count(await svc.feedTagCounts(['A', 'B', 'C'], { tags: ['maid'] })), { kimono: 2, maid: 2 });
  const feedNot = await svc.feedTagCounts(['A', 'B', 'C'], { not: ['kimono'] });
  assert.deepStrictEqual([feedNot.total, count(feedNot)], [1, { bed: 1 }]);
  const feedHid = await svc.feedTagCounts(['A', 'B', 'C'], { tags: ['kimono'], hide: ['bed'] });
  assert.deepStrictEqual([feedHid.total, count(feedHid)], [2, { kimono: 2, maid: 2 }], 'скрытый тег: рисунки с ним и сам тег не считаются');
  // Без отбора игра с одним рисунком в ленту не идёт (feedGames) — и в числах её нет: скрытый bed оставил A и B по рисунку
  assert.deepStrictEqual(await svc.feedTagCounts(['A', 'B', 'C'], { hide: ['bed'] }), { total: 0, tags: [] });
  assert.deepStrictEqual(await svc.feedGames(['A', 'B', 'C'], { hide: ['bed'] }), []);
  assert.deepStrictEqual(await svc.feedTagCounts(['A', 'B'], { tags: ['нет_такого'] }), { total: 0, tags: [] });

  // Поиск: только подходящие кадры; тег, которого нет, — пусто, а не всё подряд
  const q = Float32Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0));
  const rows = (r) => r.rows.map((x) => `${x.game}:${x.file}`).sort();
  assert.strictEqual((await svc.searchPictures(q, ['A', 'B', 'C'], 10)).rows.length, 5);
  assert.deepStrictEqual(rows(await svc.searchPictures(q, ['A', 'B', 'C'], 10, { tags: ['maid'] })), ['A:a1.png', 'B:b1.png', 'C:c1.png']);
  assert.deepStrictEqual(rows(await svc.searchPictures(q, ['A', 'B', 'C'], 10, { tags: ['maid'], not: ['toddler'] })), ['A:a1.png', 'B:b1.png']);
  assert.deepStrictEqual(rows(await svc.searchPictures(q, ['A', 'B', 'C'], 10, { tags: ['maid'], hide: ['kimono'] })), ['C:c1.png']);
  const none = await svc.searchPictures(q, ['A', 'B', 'C'], 10, { tags: ['нет_такого'] });
  assert.deepStrictEqual([none.rows.length, none.games], [0, 3]);
});

test('поиск по своей картинке: вектор считается во временной папке и файл не остаётся; из запроса — только нужной длины', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const svc = new GalleryService();
  let seenFile = '';
  let body = '';
  svc.vision = { score: async (file, seen) => { seenFile = file; body = await fsp.readFile(file, 'utf8'); seen.embed = new Array(512).fill(0).map((_, i) => (i === 0 ? 0.5 : 0)); return 0.5; } };
  const v = await svc.imageVector(Buffer.from('картинка'));
  assert.strictEqual(body, 'картинка');
  assert.ok(seenFile.startsWith(os.tmpdir()), 'не в папках игр');
  await assert.rejects(fsp.access(path.dirname(seenFile)), 'временная папка убрана');
  const back = svc.uploadedVector(v);
  assert.strictEqual(back.length, 512);
  assert.strictEqual(back[0], 0.5);
  for (const bad of ['', 'AAAA', 7, null, 'A'.repeat(1001), ['x']]) assert.strictEqual(svc.uploadedVector(bad), null, String(bad));
  // Модель выключена — null; файл не прочитался — исключение (и тоже без следов)
  svc.vision = { score: async () => null };
  assert.strictEqual(await svc.imageVector(Buffer.from('x')), null);
  let broken = '';
  svc.vision = { score: async (file) => { broken = file; throw new Error('ffmpeg: 1'); } };
  await assert.rejects(svc.imageVector(Buffer.from('x')));
  await assert.rejects(fsp.access(path.dirname(broken)));
});

test('поиск по картинкам: кадр → сцена, в которой он есть (гость альбома или сцена альбома)', async (t) => {
  const { LibraryScenes } = require('../src/services/libraryScenes.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'scene-of-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'index.json');
  await fsp.writeFile(file, '{}');
  const albums = [
    { key: 'events/1/Night', kind: 'cg', script: 's1', files: ['n1.png', 'n2.png'] },
    { key: 'events/2/Bath', kind: 'cg', script: 's2', title: 'Bath', ev: 'm2e1p0', files: ['b1.png', 'b2.png', 'b3.png'], scenes: [{ t: 'Morning', f: [0] }, { t: 'Evening', f: [1, 2] }] },
    { key: 'pictures/x', kind: 'cg', files: ['x.png'] },
  ];
  const lib = new LibraryScenes();
  lib.setDependencies({ gallery: { indexPath: () => file, cached: async () => ({ albums }) } });
  assert.deepStrictEqual(await lib.sceneOf('G', 'n2.png'), { key: 'events/1/Night', n: 0, title: 'Night' });
  // ev — событие альбома со страницей, у гостя тоже: по нему плеер находит место, где сцену остановили, когда ключ сдвинулся
  assert.deepStrictEqual(await lib.sceneOf('G', 'b3.png'), { key: 'events/2/Bath', ev: 'm2e1p0', n: 1, title: 'Evening' });
  assert.deepStrictEqual((await lib.queue(['G'])).queue.map((x) => x.ev), [undefined, 'm2e1p0', 'm2e1p0']);
  assert.strictEqual(await lib.sceneOf('G', 'x.png'), null, 'без сценария — без сцены');
});

test('галерея: распознавание — альбом, где ни один кадр не похож на сцену, уходит из CG; ответы запоминаются; без модели — как было', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-vision-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const game = path.join(root, 'G');
  await fsp.mkdir(path.join(game, 'img', 'pictures'), { recursive: true });
  await fsp.mkdir(path.join(game, 'data'), { recursive: true });
  let uniq = 0;
  const png = (w, h, size) => { const b = Buffer.alloc(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.write('IDAT', 37, 'latin1'); b.writeUInt32BE(h, 20); b.writeUInt32BE(++uniq, size - 4); return b; };
  const names = ['love1', 'love2', 'status1', 'status2', 'status3', 'dark1', 'dark2', 'dark3', 'card1', 'card2'];
  for (const n of names) await fsp.writeFile(path.join(game, 'img', 'pictures', `${n}.png`), png(816, 624, 200000));
  const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
  const show = (name) => [c(231, [1, name, 0, 0, 0, 0, 100, 100, 255, 0]), c(101), c(401, ['…'])];
  await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ advanced: { screenWidth: 816, screenHeight: 624 } }));
  await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
    { id: 1, name: 'Ночь', list: [...show('love1'), ...show('love2'), c(0)] },
    { id: 2, name: 'Статус', list: [...show('status1'), ...show('status2'), ...show('status3'), c(0)] },
    // Тёмное начало сцены похоже на экран, но середина — сцена: альбом остаётся в CG
    { id: 3, name: 'Подвал', list: [...show('dark1'), ...show('dark2'), ...show('dark3'), c(0)] },
    { id: 4, name: 'Меню', list: [...show('card1'), ...show('card2'), c(0)] },
  ]));
  const scores = { love1: 0.9, love2: 0.9, status1: 0.1, status2: 0.2, status3: 0.05, dark1: 0.2, dark2: 0.8, dark3: 0.1, card1: 0.1 };
  const asked = [];
  const make = (available) => {
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    // Миниатюра — сам путь; «модель» отвечает по имени файла
    svc.thumb = async (id, rel) => rel;
    // card2 не читается (ffmpeg упал) — проход идёт дальше, альбом остаётся в CG
    svc.vision = { available, score: async (file, seen = {}) => { const n = path.basename(file, '.png'); asked.push(n); if (!(n in scores)) throw new Error('ffmpeg: 1'); seen.embed = new Array(512).fill(0.044); return scores[n]; } };
    return svc;
  };
  const kinds = (index) => Object.fromEntries(index.albums.map((a) => [a.key.split('/').pop(), a.kind]));

  // Без модели: всё в CG, распознавание не зовётся
  const off = make(false);
  assert.deepStrictEqual(kinds(await off.runBuild('G', { done: 0, total: 0 })), { love: 'cg', status: 'cg', dark: 'cg', card: 'cg' });
  await off.visionPass('G');
  assert.deepStrictEqual(asked, []);

  // С моделью: первая сборка показывает всё сразу, распознавание — следом, и оглавление пересобирается
  const svc = make(true);
  assert.deepStrictEqual(kinds(await svc.runBuild('G', { done: 0, total: 0 })), { love: 'cg', status: 'cg', dark: 'cg', card: 'cg' });
  await svc.visionPass('G');
  const index = await svc.cached('G');
  assert.deepStrictEqual(kinds(index), { love: 'cg', status: 'other', dark: 'cg', card: 'cg' });
  assert.strictEqual(index.albums.find((a) => a.key.endsWith('/status')).screen, true);
  // Обложка-сцена — остальные кадры не смотрим; у тёмного альбома хватает середины
  assert.deepStrictEqual(asked.sort(), ['card1', 'card2', 'dark1', 'dark2', 'love1', 'status1', 'status2', 'status3']);
  // Нечитаемый кадр запомнен: следующий проход ничего не спрашивает и не пересобирает
  asked.length = 0;
  let rebuilt = 0;
  const build = svc.build.bind(svc);
  svc.build = (id) => { rebuilt++; return build(id); };
  await svc.visionPass('G');
  assert.deepStrictEqual([asked, rebuilt], [[], 0]);

  // Пересборка берёт ответы из файла — модель больше не спрашивают
  asked.length = 0;
  assert.deepStrictEqual(kinds(await make(true).runBuild('G', { done: 0, total: 0 })), { love: 'cg', status: 'other', dark: 'cg', card: 'cg' });
  assert.deepStrictEqual(asked, []);

  // Сменились подписи — прежние ответы не в счёт, модель спрашивают заново
  const relabeled = make(true);
  relabeled.vision.version = 'другие';
  assert.deepStrictEqual(kinds(await relabeled.runBuild('G', { done: 0, total: 0 })), { love: 'cg', status: 'cg', dark: 'cg', card: 'cg' });
  await relabeled.visionPass('G');
  assert.strictEqual(asked.length, 8);
  assert.deepStrictEqual(kinds(await relabeled.cached('G')), { love: 'cg', status: 'other', dark: 'cg', card: 'cg' });

  // Игру обновили — ответы забываются вместе с оглавлением
  await svc.forget('G');
  await assert.rejects(fsp.access(svc.visionPath('G')));

  // Модель с неверной суммой не сохраняется, временный файл не остаётся
  const { GalleryVision } = require('../src/services/galleryVision.js');
  const v = new GalleryVision();
  const fetchWas = global.fetch;
  t.after(() => { global.fetch = fetchWas; });
  global.fetch = async () => new Response('не модель');
  const file = path.join(root, '_models', 'm.onnx');
  await assert.rejects(v.download(file), /контрольная сумма/);
  assert.deepStrictEqual(await fsp.readdir(path.dirname(file)), []);
});

test('общий код кадра: сырые ответы моделей и их сборка дают то же, что прежний прогон — теги, рейтинг, яркость, лица; сбой и остановка не теряются', async () => {
  const { ModelHolder } = require('../src/services/galleryModels.js');
  const { GalleryTags, unpack } = require('../src/services/galleryTags.js');
  const faces = require('../src/services/galleryFaces.js');
  const tags = new GalleryTags();
  tags.names = [null, 'maid', 'bed', null, 'rope'];
  tags.ratingAt = [3, 0, -1, 4];
  tags.pixels = async () => Buffer.alloc(448 * 448 * 3, 100);
  // 0,349 и 0,35 в float32 — не те числа, что в двойной точности: ответ должен округляться так же, как раньше
  const p = Float32Array.from([0.9, 0.349, 0.2, 0.31, 0.19]);
  tags.hold = new ModelHolder(async () => ({ inputNames: ['x'], outputNames: ['y'], release() {}, run: async () => ({ y: { data: p } }) }));
  const raw = await tags.tagRaw('a.png');
  assert.deepStrictEqual(raw.kept, [0, p[0], 1, p[1], 2, p[2], 3, p[3]], 'все p ≥ 0,2, без фильтра по именам, p как в float32');
  assert.deepStrictEqual(raw.rating, [p[3], p[0], 0, p[4]]);
  assert.strictEqual(raw.luma, 100);
  assert.deepStrictEqual(unpack(tags.finish(raw)), [1, Math.round(p[1] * 255), 2, Math.round(p[2] * 255)], 'теги — только «общие», уверенность по 1/255');
  assert.strictEqual(await tags.tag('a.png'), tags.finish(raw));
  assert.deepStrictEqual(await tags.rate('a.png', 'pre,'), { tags: tags.finish(raw), rating: raw.rating.map((x) => Math.round(x * 100) / 100), luma: 100 });
  tags.hold = new ModelHolder(async () => null);
  assert.strictEqual(await tags.tagRaw('a.png'), null, 'модели нет — null');

  // Лица: рамки, обрезки только у крупных, не больше шести; сбой по месту
  const row = (luma) => ({ kept: [1, 0.5], rating: [0.9, 0.04, 0.03, 0.17], luma });
  const asked = [];
  const stubTags = { tagRaw: async (file, pre) => { asked.push(pre); return row(asked.length === 2 ? 20 : 120); }, finishRated: (r) => ({ tags: 'T', rating: r.rating.map((x) => Math.round(x * 100) / 100), luma: r.luma }) };
  const boxes = [[40, 40, 100, 110, 0.9], [400, 300, 30, 30, 0.8], [200, 50, 60, 60, 0.7], [300, 60, 60, 60, 0.6]];
  const detector = { detect: async () => boxes };
  const got = await faces.frameRows('f.png', 640, 480, { detector, tags: stubTags });
  assert.strictEqual(got.rows.length, 3, 'лицо в 30 точек — мелкое, обрезки нет');
  assert.deepStrictEqual(got.rows.map((r) => r.box), [boxes[0], boxes[2], boxes[3]]);
  assert.ok(asked.every((x) => /^crop=\d+:\d+:\d+:\d+,scale=128:128:flags=area,$/.test(x)));
  const list = faces.finishRows(got.rows, 640, 480, stubTags);
  assert.strictEqual(list.length, 2, 'тёмная обрезка (яркость 20) отброшена');
  assert.deepStrictEqual(list[0].slice(0, 7), [40, 40, 100, 110, 0.9, 'T', [0.9, 0.04, 0.03, 0.17]]);
  assert.strictEqual(list[0][9], 154);
  assert.deepStrictEqual(await faces.frameRows('f.png', 299, 480, { detector, tags: stubTags }), { rows: [] }, 'кадр меньше 300 точек — значок');
  assert.deepStrictEqual(await faces.frameRows('f.png', 640, 480, { detector: { detect: async () => null }, tags: stubTags }), { fail: 'model' });
  assert.deepStrictEqual(await faces.frameRows('f.png', 640, 480, { detector: { detect: async () => { throw new Error('x'); } }, tags: stubTags }), { fail: 'retry' });
  assert.deepStrictEqual(await faces.frameRows('f.png', 640, 480, { detector, tags: { tagRaw: async () => null } }), { fail: 'model' });
  assert.deepStrictEqual(await faces.frameRows('f.png', 640, 480, { detector, tags: { tagRaw: async () => { throw new Error('x'); } } }), { fail: 'retry' });
  assert.deepStrictEqual(await faces.frameRows('f.png', 640, 480, { detector, tags: stubTags, stale: () => true }), { fail: 'stop' });
  let n = 0;
  assert.deepStrictEqual(await faces.frameRows('f.png', 640, 480, { detector, tags: stubTags, stale: () => ++n > 1 }), { fail: 'stop' }, 'остановили между рамками');

  // Настройки сессий по умолчанию (для помощника с видеокартой): крючок есть и в galleryModels, и в galleryWorker
  assert.strictEqual(typeof require('../src/services/galleryModels.js').setSessionDefaults, 'function');
  assert.strictEqual(typeof require('../src/services/galleryWorker.js').setSessionDefaults, 'function');
});

// --- Картинки в карточке игры: CG «Из игры» (services/gameCg.js) и «Файлы» (services/gameFiles.js) ---
test('CG карточки: только раздел CG с нормальным размером, по кадру из разных альбомов, «без спойлеров» — найденные сцены, выбор стабилен в день', async (t) => {
  const gallery = require('../src/services/gallery.js');
  const gameCg = require('../src/services/gameCg.js');
  const cg = (key, files, more = {}) => ({ key, kind: 'cg', w: 800, h: 600, files, cover: files[0], ...more });
  const albums = [
    ...Array.from({ length: 8 }, (_, n) => cg(`scene${n}`, [`s${n}a.png`, `s${n}b.png`], n < 4 ? { ev: `m${n + 1}e1p0` } : {})),
    { key: 'bg', kind: 'backdrop', w: 800, h: 600, files: ['bg.png'], cover: 'bg.png' },
    { key: 'ui', kind: 'other', w: 800, h: 600, files: ['ui.png'], cover: 'ui.png' },
    { key: 'layers', kind: 'layer', w: 800, h: 600, files: ['layer.png'], cover: 'layer.png' },
    cg('moving', ['mov.png'], { anim: true }),
    cg('panel', ['pan.png'], { panel: true }),
    cg('icon', ['icon.png'], { w: 64, h: 64 }),
  ];
  gallery.cached = async (id) => (id === 'G' ? { albums, counts: { cg: 17 } } : null);
  gallery.feedAlbums = async () => null;
  t.after(() => { delete gallery.cached; delete gallery.feedAlbums; });
  const day = (d) => gameCg.picks('G', { day: d });
  const a = await day('2026-11-14');
  assert.strictEqual(a.frames.length, 6);
  assert.strictEqual(a.total, 14, 'число — как у раздела «Картинки»: все альбомы, кроме движка и диалогов');
  assert.strictEqual(a.tagged, false, 'разметчик игру не прошёл — так и говорим: предпросмотр на обложке берёт кадры магазина');
  const files = a.frames.map((f) => f.file);
  assert.ok(files.every((f) => /^s\d[ab]\.png$/.test(f)), `не фон, не значок, не слой, не анимация: ${files}`);
  assert.strictEqual(new Set(files.map((f) => f[1])).size, 6, 'по кадру из разного альбома');
  assert.deepStrictEqual((await day('2026-11-14')).frames, a.frames, 'тот же день — тот же выбор');
  assert.ok((await Promise.all([15, 16, 17, 18, 19].map((n) => day(`2026-11-${n}`)))).some((x) => JSON.stringify(x.frames) !== JSON.stringify(a.frames)), 'в другие дни выбор другой');
  assert.deepStrictEqual((await gameCg.picks('Нет галереи')), { frames: [], total: 0, held: false }, 'галереи нет — кадров нет');
  // «Без спойлеров»: только сцены, которые человек встретил; «чит» не в счёт, альбом без события — тоже
  const found = await gameCg.picks('G', { nospoil: true, entries: [{ kind: 'scene', key: '2:1:30' }, { kind: 'scene', key: '3:1:30', cheat: true }, { kind: 'save', key: '1:1:5' }] });
  assert.deepStrictEqual([...new Set(found.frames.map((f) => f.file[1]))], ['1']);
  assert.ok(found.frames.length >= 1 && found.frames.length <= 2 && !found.held);
  // Игру не начинали («Путь» пуст) — режим ничего не закрывает; начали, но сцен не нашли — закрыто
  const fresh = await gameCg.picks('G', { nospoil: true, entries: [], day: '2026-11-14' });
  assert.deepStrictEqual([fresh.frames.length, fresh.held], [6, false], 'не начатая игра: кадры есть, «Без спойлеров» не закрывает');
  assert.deepStrictEqual(await gameCg.picks('G', { nospoil: true, entries: [{ kind: 'choice', label: 'Q', answer: 'A' }] }), { frames: [], total: 14, held: true, tagged: false });
  assert.strictEqual((await gameCg.picks('G', { nospoil: true, entries: [{ kind: 'map', key: '1' }] })).held, false, 'короткий запуск — игра не начата, замка нет');
});

test('CG карточки у размеченной игры: без «no_humans» и тегов про детей, скрытые теги человека обходим', async (t) => {
  const { GalleryService } = require('../src/services/gallery.js');
  const real = require('../src/services/galleryTags.js');
  const gallery = require('../src/services/gallery.js');
  const gameCg = require('../src/services/gameCg.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'card-cg-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const svc = new GalleryService();
  svc.mediaDir = root;
  const names = ['1girl', 'maid', 'toddler', 'no_humans', 'scenery'];
  svc.tags = Object.assign(Object.create(real), { version: 'v', list: async () => names });
  const cg = (key, files) => ({ key, kind: 'cg', w: 800, h: 600, files, cover: files[0] });
  const index = { albums: [cg('girl', ['g.png']), cg('maid', ['m.png']), cg('child', ['c.png']), cg('bg', ['b.png']), cg('view', ['v.png'])], counts: { cg: 5 } };
  svc.cached = async () => index;
  await fsp.mkdir(path.join(root, 'T'), { recursive: true });
  const tag = (i) => real.pack([i, 200]);
  const frames = { 'g.png': tag(0), 'm.png': tag(1), 'c.png': tag(2), 'b.png': tag(3), 'v.png': tag(4) };
  await fsp.writeFile(svc.tagsPath('T'), JSON.stringify({ model: 'v', items: Object.fromEntries(Object.entries(frames).map(([f, p]) => [`${f}\n1`, p])) }));
  gallery.cached = svc.cached;
  gallery.feedAlbums = (id) => svc.feedAlbums(id);
  // tags — собственное поле службы (ставится в конструкторе), его не удалять, а вернуть: иначе у тестов ниже gallery.tags нет
  const realTagsSvc = gallery.tags;
  gallery.tags = svc.tags;
  t.after(() => { delete gallery.cached; delete gallery.feedAlbums; gallery.tags = realTagsSvc; });
  const got = await gameCg.picks('T', {});
  // Детский кадр — в игре таких слишком много (1 из 4 размеченных), игры нет совсем, как в ленте картинок
  assert.deepStrictEqual(got.frames, [], 'доля кадров с тегами про детей больше порога — CG игры не показываем');
  assert.strictEqual(got.barred, true, 'и говорим об этом: предпросмотр на обложке не подменяет их кадрами магазина');
  index.albums = index.albums.filter((a) => a.key !== 'child');
  index.albums.push(...Array.from({ length: 12 }, (_, n) => cg(`more${n}`, [`x${n}.png`])));
  await fsp.writeFile(svc.tagsPath('T'), JSON.stringify({ model: 'v', items: Object.fromEntries([...Object.entries(frames).filter(([f]) => f !== 'c.png'), ...Array.from({ length: 12 }, (_, n) => [`x${n}.png`, tag(1)])].map(([f, p]) => [`${f}\n1`, p])) }));
  svc.feedMemo.clear();
  const ok = await gameCg.picks('T', {});
  const list = ok.frames.map((f) => f.file);
  assert.ok(!list.includes('b.png'), 'кадр без людей — не берём');
  assert.ok(list.length === 6, `шесть кадров: ${list}`);
  assert.ok(!('barred' in ok), 'обычная игра не отсечена');
  assert.ok(!('tagged' in ok) && !('tagged' in got), 'кадры — по тегам разметчика: предпросмотр листает их, а не кадры магазина');
  const hidden = await gameCg.picks('T', { hide: ['maid'] });
  assert.ok(!hidden.frames.some((f) => /^(?:m|x\d+)\.png$/.test(f.file)), 'скрытый тег — этих кадров нет');
  // Россыпь у размеченной игры приходит кадрами порознь — в подборе она снова одна: не больше кадра из неё за день
  index.albums.push({ key: 'img/pictures', kind: 'cg', loose: true, w: 800, h: 600, files: Array.from({ length: 30 }, (_, n) => `p${n}.png`), cover: 'p0.png' });
  const items = JSON.parse(await fsp.readFile(svc.tagsPath('T'), 'utf8')).items;
  for (let n = 0; n < 30; n++) items[`p${n}.png\n1`] = tag(0);
  await fsp.writeFile(svc.tagsPath('T'), JSON.stringify({ model: 'v', items }));
  svc.feedMemo.clear();
  for (const day of ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05']) {
    const files = (await gameCg.picks('T', { day })).frames.map((f) => f.file);
    assert.ok(files.filter((f) => /^p\d+\.png$/.test(f)).length <= 1, `${day}: россыпь не забивает шестёрку: ${files}`);
  }
});

test('CG карточки: чёрные и одноцветные кадры и варианты одной картинки не берём (замер один раз, фоном, в файл), сцены и большие кадры — чаще, у кадра есть его альбом', async (t) => {
  const gallery = require('../src/services/gallery.js');
  const gameCg = require('../src/services/gameCg.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'card-cg-stats-'));
  await fsp.mkdir(path.join(root, 'B'));
  await fsp.mkdir(path.join(root, 'W'));
  const cg = (key, files, more = {}) => ({ key, kind: 'cg', w: 800, h: 600, files, cover: files[0], ...more });
  // B: шесть обычных альбомов, два чёрных, один одноцветный и два — варианты первого (тот же отпечаток)
  const albumsB = [
    ...Array.from({ length: 6 }, (_, n) => cg(`ok${n}`, [`ok${n}.png`])),
    cg('black0', ['black0.png']), cg('black1', ['black1.png']), cg('flat', ['flat.png']),
    cg('twin0', ['twin0.png']), cg('twin1', ['twin1.png']),
  ];
  // W: сцены игры (ev), обычные альбомы, россыпь и мелкие кадры — поровну, по 8
  const albumsW = [
    ...Array.from({ length: 8 }, (_, n) => cg(`scene${n}`, [`scene${n}.png`], { ev: `m${n + 1}e1p0` })),
    ...Array.from({ length: 8 }, (_, n) => cg(`plain${n}`, [`plain${n}.png`])),
    cg('loose', Array.from({ length: 8 }, (_, n) => `loose${n}.png`), { loose: true }),
    ...Array.from({ length: 8 }, (_, n) => cg(`small${n}`, [`small${n}.png`], { w: 320, h: 240 })),
  ];
  const before = { cached: Object.getOwnPropertyDescriptor(gallery, 'cached'), mediaDir: gallery.mediaDir };
  // L: у игры одна россыпь
  const albumsL = [cg('pile', Array.from({ length: 10 }, (_, n) => `pile${n}.png`), { loose: true })];
  gallery.cached = async (id) => (id === 'B' ? { albums: albumsB, counts: { cg: 11 } } : id === 'W' ? { albums: albumsW, counts: { cg: 32 } }
    : id === 'L' ? { albums: albumsL, counts: { cg: 10 } } : null);
  gallery.feedAlbums = async () => null;
  gallery.mediaDir = root;
  const probed = [];
  const hashOf = (n) => (0x1111111111111111n * BigInt(n + 1)).toString(16).padStart(16, '0').slice(-16);
  t.mock.method(gallery, 'thumb', async (id, rel) => `${id}/${rel}`);
  t.mock.method(gameCg, 'probe', async (file) => {
    const name = file.split('/')[1];
    probed.push(name);
    if (name.startsWith('black')) return [2, 1, '0000000000000000'];
    if (name === 'flat.png') return [230, 3, '0000000000000000'];
    if (name.startsWith('twin')) return [120, 50, hashOf(0)];
    return [120, 50, hashOf(Number(/\d+/.exec(name)[0]) + (name.startsWith('ok') ? 0 : 7))];
  });
  t.after(async () => {
    await gameCg.idle();
    delete gallery.cached; delete gallery.feedAlbums;
    gallery.mediaDir = before.mediaDir;
    await fsp.rm(root, { recursive: true, force: true });
  });
  // Первый запрос ничего не меряет сам: отвечает сразу, замеры идут следом
  const first = await gameCg.picks('B', { day: '2026-11-14' });
  assert.strictEqual(first.frames.length, 6);
  assert.deepStrictEqual(first.frames.map((f) => f.album), first.frames.map((f) => f.file.replace('.png', '')), 'у кадра — ключ его альбома: окно открывает галерею на нём');
  await gameCg.idle();
  const saved = JSON.parse(await fsp.readFile(path.join(root, 'B', 'card-cg.json'), 'utf8'));
  assert.deepStrictEqual([saved.v, saved.items['black0.png']], [1, [2, 1, '0000000000000000']], 'замеры лежат в файле игры');
  assert.strictEqual(probed.length, 11, `у маленькой игры меряем всё, каждый кадр один раз: ${probed}`);
  for (const day of ['2026-11-14', '2026-11-15', '2026-11-16', '2026-11-20', '2026-12-01']) {
    const files = (await gameCg.picks('B', { day })).frames.map((f) => f.file);
    assert.ok(!files.some((f) => /^(?:black|flat)/.test(f)), `${day}: чёрных и одноцветных нет: ${files}`);
    assert.ok(files.filter((f) => /^(?:ok0|twin)/.test(f)).length <= 1, `${day}: из вариантов одной картинки — один: ${files}`);
    assert.strictEqual(files.length, 6, `${day}: шесть разных кадров: ${files}`);
  }
  await gameCg.idle();
  assert.strictEqual(probed.length, 11, 'повторные открытия ничего не перемеряют');
  // Игра без разметки: сцены — заметно чаще остального, россыпь и мелкие кадры — реже обычных альбомов
  const seen = { scene: 0, plain: 0, loose: 0, small: 0 };
  for (let d = 1; d <= 28; d++) {
    const frames = (await gameCg.picks('W', { day: `2026-02-${String(d).padStart(2, '0')}` })).frames;
    // Россыпь — один кандидат: сколько бы в ней ни было кадров, в шестёрке их не больше одного, пока альбомов хватает
    assert.ok(frames.filter((f) => f.file.startsWith('loose')).length <= 1, `россыпь не забивает шестёрку: ${frames.map((f) => f.file)}`);
    for (const f of frames) seen[/^[a-z]+/.exec(f.file)[0]]++;
  }
  assert.ok(seen.scene > seen.plain * 1.5 && seen.plain > seen.loose && seen.plain > seen.small * 2, `сцены чаще, мелочь реже: ${JSON.stringify(seen)}`);
  assert.strictEqual((await gameCg.picks('W', { day: '2026-02-01' })).frames.find((f) => f.file.startsWith('loose'))?.album ?? 'loose', 'loose', 'кадр россыпи открывается в её альбоме');
  // Кроме россыпи ничего — шесть разных её кадров, а не один
  const pile = (await gameCg.picks('L', { day: '2026-02-01' })).frames;
  assert.deepStrictEqual([pile.length, new Set(pile.map((f) => f.file)).size, [...new Set(pile.map((f) => f.album))]], [6, 6, ['pile']]);
});

// --- Кто есть кто: конец ---
// --- Помощник разбора: доска работ (services/pictureWork.js) ---
// Игра G из кадров files: у каждого кадра в папке игры файл и миниатюра (её содержимое — имя кадра). Модели подменены:
// сырые ответы — числа по имени кадра, а ответы для файла собирает настоящий код (vision.finish, tags.finish)
async function helperRig(t, files) {
  const { GalleryService } = require('../src/services/gallery.js');
  const { GalleryVision } = require('../src/services/galleryVision.js');
  const { GalleryTags } = require('../src/services/galleryTags.js');
  const { setOption } = require('../src/utils/options.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helper-board-'));
  t.after(() => { setOption('picture_analysis', null); setOption('picture_speed', null); return fsp.rm(root, { recursive: true, force: true }); });
  setOption('picture_analysis', true);
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  for (const dir of [path.join(root, 'G'), path.join(root, '_media', 'G'), path.join(root, 'thumbs')]) await fsp.mkdir(dir, { recursive: true });
  for (const f of files) {
    await fsp.writeFile(path.join(root, 'G', f), 'frame');
    await fsp.writeFile(path.join(root, 'thumbs', f), f);
  }
  const seed = (name) => [...name].reduce((a, c) => a + c.charCodeAt(0), 0);
  const embedOf = (name) => Float32Array.from({ length: 512 }, (_, i) => Math.fround(Math.sin(seed(name) * (i + 1)) * 0.1 + (i === seed(name) % 512 ? 1 : 0)));
  const rawOf = (name) => ({ kept: [0, Math.fround(0.5 + (seed(name) % 40) / 100), 3, Math.fround(0.5), 4, Math.fround(0.31)], rating: [0.1, 0.2, 0.3, 0.4].map(Math.fround), luma: 100 });
  const calls = { embed: 0, tag: 0 };
  const vis = new GalleryVision();
  Object.defineProperty(vis, 'available', { value: true });
  vis.embedOf = async (file) => { calls.embed++; return embedOf(path.basename(file)); };
  const tg = new GalleryTags();
  Object.defineProperty(tg, 'available', { value: true });
  tg.names = ['a', 'b', 'c', 'd', 'e', 'f'];
  tg.tagRaw = async (file) => { calls.tag++; return rawOf(path.basename(file)); };
  svc.vision = vis;
  svc.tags = tg;
  // Контрольные кадры (helperCheck.js) выключены: стенды считают, что сервер моделей не гоняет; их проверяет свой тест.
  // early: 0 нужен, иначе первые 1000 кадров берутся на сверку жребием (earlyRate 1/50) и счётчик calls мигает
  Object.assign(svc.work.checks, { start: 0, other: 0, early: 0, rate: 0, faceRate: 0, earlyRate: 0, earlyFaceRate: 0 });
  svc.cached = async () => ({ albums: [{ kind: 'cg', files }] });
  svc.scenesOf = async () => ({});
  svc.contentRoot = async () => path.join(root, 'G');
  svc.build = () => ({ promise: Promise.resolve() });
  svc.thumb = async (id, rel) => path.join(root, 'thumbs', rel);
  const read = (f) => fsp.readFile(f, 'utf8').then(JSON.parse);
  return { svc, root, calls, embedOf, rawOf, read, setOption };
}

// Помощник: берёт аренды и отвечает числами по имени кадра (содержимое миниатюры) до тех пор, пока stop.done не станет true
function helperSim(rig, id, stop, { max = 64 } = {}) {
  const leases = [];
  const run = (async () => {
    while (!stop.done) {
      const l = await rig.svc.work.lease(id, { max, waitMs: 60 });
      if (!l) continue;
      leases.push(l);
      const results = l.jobs.map((j) => {
        const name = j.data.toString();
        return { n: j.n, ...(j.kinds.includes('embeds') ? { embed: rig.embedOf(name) } : {}), ...(j.kinds.includes('tags') ? { tags: rig.rawOf(name) } : {}) };
      });
      await rig.svc.work.results(id, l.id, { results, took: 100 });
    }
  })();
  return { leases, run };
}

test('сценарий помощника: аренда пачки — ответы в файлах те же, что у своего прогона; кадр не уходит в две аренды; два помощника — разные кадры; чужая аренда — 404', async (t) => {
  const frames = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png', 'g.png'];
  // Свой прогон, без помощников: образец
  const own = await helperRig(t, frames);
  await own.svc.picturePass('G', 'embeds');
  await own.svc.picturePass('G', 'tags');
  const want = { emb: await own.read(own.svc.picturesPath('G')), tg: await own.read(own.svc.tagsPath('G')) };
  assert.strictEqual(Object.keys(want.emb.items).length, 7);
  assert.strictEqual(own.calls.embed + own.calls.tag, 14);
  // Помощник на связи: сервер моделей не гоняет, файлы — те же байты
  const rig = await helperRig(t, frames);
  rig.svc.work.touch('h1', { gpu: true });
  const stop = { done: false };
  const sim = helperSim(rig, 'h1', stop);
  await Promise.all([rig.svc.picturePass('G', 'embeds'), rig.svc.picturePass('G', 'tags')]);
  stop.done = true;
  await sim.run;
  assert.deepStrictEqual(await rig.read(rig.svc.picturesPath('G')), want.emb);
  assert.deepStrictEqual(await rig.read(rig.svc.tagsPath('G')), want.tg);
  assert.strictEqual(rig.calls.embed + rig.calls.tag, 0, 'пока помощник на связи, сервер моделей не гоняет');
  assert.ok(sim.leases[0].jobs.length <= 4, 'первая аренда — не больше 4 кадров');
  const pairs = sim.leases.flatMap((l) => l.jobs.flatMap((j) => j.kinds.map((k) => `${k}:${j.data}`)));
  assert.strictEqual(new Set(pairs).size, 14, `каждый кадр и вид — в одной аренде: ${pairs.join()}`);
  const taken = rig.svc.work.stats('h1').frames;
  assert.ok(taken >= 7 && taken <= 14, `принято кадров: ${taken} (векторы и теги одного кадра — один, если слились)`);
  // Два помощника сразу получают разные кадры, чужая аренда — 404
  const two = await helperRig(t, ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png']);
  const w = two.svc.work;
  w.touch('h1', { gpu: true });
  w.touch('h2', { gpu: true });
  const asked = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png'].map((rel) => w.submit({ game: 'G', kind: 'tags', rel, key: `${rel}\n5`, layers: null }));
  const [l1, l2] = await Promise.all([w.lease('h1', { max: 3, waitMs: 500 }), w.lease('h2', { max: 3, waitMs: 500 })]);
  const names = (l) => l.jobs.map((j) => j.data.toString());
  assert.strictEqual(l1.jobs.length + l2.jobs.length, 6);
  assert.strictEqual(new Set([...names(l1), ...names(l2)]).size, 6, 'один кадр — в одной аренде');
  await assert.rejects(w.results('h2', l1.id, { results: [] }), (e) => e.status === 404);
  assert.throws(() => w.giveBack('h2', l1.id), (e) => e.status === 404);
  for (const [h, l] of [['h1', l1], ['h2', l2]]) await w.results(h, l.id, { results: l.jobs.map((j) => ({ n: j.n, tags: two.rawOf(j.data.toString()) })) });
  const values = await Promise.all(asked.map((a) => a.promise));
  assert.deepStrictEqual(values.map((v) => v.value), ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png'].map((f) => two.svc.tags.finish(two.rawOf(f))));
  // Лица: кадр целиком уходит помощнику, ответ собирает finishRows; маленький кадр до помощника не доходит
  const pngHead = (wd, ht) => { const b = Buffer.alloc(64); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(wd, 16); b.writeUInt32BE(ht, 20); return b; };
  const fr = await helperRig(t, ['big.png', 'small.png']);
  fr.svc.image = async (id, rel) => ({ data: pngHead(rel === 'big.png' ? 800 : 200, rel === 'big.png' ? 600 : 150), type: 'image/png' });
  const fw = fr.svc.work;
  fw.touch('h1', { gpu: true });
  const big = fw.submit({ game: 'G', kind: 'faces', rel: 'big.png', key: 'big', layers: null });
  const small = fw.submit({ game: 'G', kind: 'faces', rel: 'small.png', key: 'small', layers: null });
  assert.deepStrictEqual((await small.promise), { value: [] }, 'кадр меньше FACE_IMAGE_MIN — лиц нет, помощнику не отдаём');
  const fl = await fw.lease('h1', { max: 4, waitMs: 500 });
  assert.deepStrictEqual(fl.jobs.map((j) => [j.type, j.w, j.h, j.kinds]), [['image', 800, 600, ['faces']]]);
  const face = { box: [100, 100, 80, 90, 0.9], kept: [0, 0.9], rating: [0.1, 0.1, 0.1, 0.17].map(Math.fround), luma: 120 };
  assert.deepStrictEqual((await fw.results('h1', fl.id, { results: [{ n: 0, faces: [face] }] })).accepted, 1);
  const { finishRows } = require('../src/services/galleryFaces.js');
  assert.deepStrictEqual((await big.promise).value, finishRows([face], 800, 600, fr.svc.tags));
});

test('сценарий помощника: аренда истекла — кадры снова в очереди; поздний ответ на сделанный кадр — late и не пишется; часть ответов продлевает аренду; после перезапуска — 410', async (t) => {
  const frames = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png'];
  const rig = await helperRig(t, frames);
  const w = rig.svc.work;
  w.touch('h1', { gpu: true });
  w.touch('h2', { gpu: true });
  const sub = (rel) => w.submit({ game: 'G', kind: 'tags', rel, key: `${rel}\n5`, layers: null });
  const asked = frames.map(sub);
  // Первая аренда нового помощника — 4 кадра, хотя просил 64
  const first = await w.lease('h1', { max: 64, waitMs: 1000 });
  assert.strictEqual(first.jobs.length, 4);
  // Часть ответов (даже пустая) продлевает аренду
  const lease = w.leases.get(first.id);
  lease.expires = Date.now() + 1000;
  const part = await w.results('h1', first.id, { results: [] });
  assert.ok(lease.expires > Date.now() + 20000 && part.ttl >= 30000, 'пустая часть продлила аренду');
  // Один кадр отвечен, три — нет; аренда истекла: три кадра снова в очереди
  const name = (j) => j.data.toString();
  const byName = Object.fromEntries(first.jobs.map((j) => [name(j), j]));
  await w.results('h1', first.id, { results: [{ n: first.jobs[0].n, tags: rig.rawOf(name(first.jobs[0])) }] });
  await asked[0].promise;
  lease.expires = 0;
  w.sweep();
  assert.strictEqual(w.ready.length, 5, 'три кадра из аренды вернулись, и два ещё не брали');
  // h2 берёт часть вернувшихся и отвечает первым; запоздалый ответ h1 на тот же кадр — late, значение не меняется
  const second = await w.lease('h2', { max: 4, waitMs: 500 });
  const lateName = name(first.jobs[1]);
  const mine = second.jobs.find((j) => name(j) === lateName);
  assert.ok(mine, 'кадр, который h1 не успел, достался h2 (вернулся в начало очереди)');
  assert.strictEqual(w.leases.get(second.id).jobs.size, 4);
  const answer = rig.rawOf(lateName);
  await w.results('h2', second.id, { results: [{ n: mine.n, tags: answer }] });
  const late = await w.results('h1', first.id, { results: [{ n: first.jobs[1].n, tags: { ...answer, kept: [1, 0.99] } }] });
  assert.deepStrictEqual([late.accepted, late.late], [0, 1]);
  assert.strictEqual((await asked[frames.indexOf(lateName)].promise).value, rig.svc.tags.finish(answer), 'позднее значение не затёрло первое');
  // Запоздалый ответ h1 на кадр c, который у h2 ещё не отвечен, принимается; следующий ответ h2 на него — late
  const lateC = await w.results('h1', first.id, { results: [{ n: byName['c.png'].n, tags: rig.rawOf('c.png') }] });
  assert.strictEqual(lateC.accepted, 1, 'аренда истекла, но кадр никто не сделал — ответ принят');
  const cJob = second.jobs.find((j) => name(j) === 'c.png');
  assert.strictEqual((await w.results('h2', second.id, { results: [{ n: cJob.n, tags: rig.rawOf('c.png') }] })).late, 1);
  // Кадр e: ошибка помощника — снова в очереди, вторая ошибка — кадр считает сервер. Кадр d уже истекал: одной ошибки хватает
  const eJob = second.jobs.find((j) => name(j) === 'e.png');
  await w.results('h2', second.id, { results: [{ n: eJob.n, error: 'model' }] });
  const third = await w.lease('h2', { max: 4, waitMs: 300 });
  const again = third.jobs.find((j) => name(j) === 'e.png');
  assert.ok(again, 'после первой неудачи кадр снова в очереди');
  await w.results('h2', third.id, { results: [{ n: again.n, error: 'decode' }] });
  assert.deepStrictEqual(await asked[4].promise, { server: true }, 'две неудачи — кадр считает сервер');
  const dJob = second.jobs.find((j) => name(j) === 'd.png');
  await w.results('h2', second.id, { results: [{ n: dJob.n, error: 'model' }] });
  assert.deepStrictEqual(await asked[3].promise, { server: true }, 'истекла аренда и ошибка помощника — тоже две неудачи');
  // Перезапуск сервера: доска новая, аренды нет — 410
  const fresh = await helperRig(t, frames);
  await assert.rejects(fresh.svc.work.results('h2', second.id, { results: [] }), (e) => e.status === 410);
});

test('сценарий помощника: без помощников проход идёт как раньше; открытие галереи не ждёт помощника — распознавание альбомов считает сервер', async (t) => {
  const frames = ['a.png', 'b.png', 'c.png', 'd.png'];
  const rig = await helperRig(t, frames);
  const order = [];
  const tag = rig.svc.tags.tagRaw;
  rig.svc.tags.tagRaw = async (file) => { order.push(path.basename(file)); return tag(file); };
  assert.strictEqual(rig.svc.work.window('tags'), 1, 'без помощников окно — один кадр');
  await rig.svc.picturePass('G', 'tags');
  assert.deepStrictEqual(order, frames, 'тот же порядок кадров');
  const items = (await rig.read(rig.svc.tagsPath('G'))).items;
  assert.deepStrictEqual(Object.values(items), frames.map((f) => rig.svc.tags.finish(rig.rawOf(f))));
  const work = rig.svc.work;
  assert.deepStrictEqual([work.helpers.size, work.byFrame.size, work.queue.length, work.ready.length, rig.svc.thumbLane.bgMax, rig.svc.sceneLane.bgMax], [0, 0, 0, 0, 1, 1], 'доска не тронута');
  // Помощник на связи и держит аренду: распознавание альбомов (visionPass) всё равно считает сервер сразу
  const other = await helperRig(t, frames);
  const ow = other.svc.work;
  ow.touch('h1', { gpu: true });
  const held = ow.submit({ game: 'G', kind: 'tags', rel: 'a.png', key: 'a.png\n5', layers: null });
  const l = await ow.lease('h1', { max: 4, waitMs: 500 });
  assert.strictEqual(l.jobs.length, 1);
  assert.ok(ow.helping('embeds'));
  await Promise.race([other.svc.visionPass('G'), new Promise((_, no) => setTimeout(() => no(new Error('visionPass ждёт помощника')), 5000))]);
  assert.ok(other.calls.embed > 0, 'вектор альбома посчитал сервер');
  assert.strictEqual(held.done, false);
});

test('сценарий помощника: выключили разбор — аренды отозваны; сменили скорость — аренды остались; пересобрали игру — её работы сняты', async (t) => {
  const frames = ['a.png', 'b.png', 'c.png', 'd.png'];
  const rig = await helperRig(t, frames);
  const svc = rig.svc;
  const w = svc.work;
  w.touch('h1', { gpu: true });
  const sub = (rel, game = 'G') => w.submit({ game, kind: 'tags', rel, key: `${rel}\n5`, layers: null });
  const asked = frames.map((f) => sub(f));
  const l = await w.lease('h1', { max: 2, waitMs: 500 });
  assert.strictEqual(l.jobs.length, 2);
  // Сменили скорость: аренда на месте и принимает ответы
  svc.pictureSpeedChanged();
  assert.ok(w.leases.has(l.id));
  const ok = await w.results('h1', l.id, { results: [{ n: 0, tags: rig.rawOf(l.jobs[0].data.toString()) }] });
  assert.strictEqual(ok.accepted, 1);
  // Пересобрали игру: её работы сняты, а ответ на снятое — late
  await svc.forget('G');
  assert.deepStrictEqual(await Promise.all(asked.slice(1).map((a) => a.promise)), [{ cancelled: true }, { cancelled: true }, { cancelled: true }]);
  const gone = await w.results('h1', l.id, { results: [{ n: 1, tags: rig.rawOf(l.jobs[1].data.toString()) }] });
  assert.deepStrictEqual([gone.accepted, gone.late], [0, 1]);
  // Выключили разбор: работы сняты, аренды отозваны — помощник получит 410
  const again = frames.map((f) => sub(f));
  const l2 = await w.lease('h1', { max: 2, waitMs: 500 });
  assert.ok(l2.jobs.length);
  svc.stopPictures();
  assert.deepStrictEqual(await Promise.all(again.map((a) => a.promise)), again.map(() => ({ cancelled: true })));
  await assert.rejects(w.results('h1', l2.id, { results: [] }), (e) => e.status === 410);
  assert.deepStrictEqual([w.leases.size, w.queue.length, w.ready.length, w.byFrame.size], [0, 0, 0, 0]);
});

test('сценарий помощника: в «Быстро» две фоновые миниатюры идут одновременно, а запрос человека всё равно первый', async (t) => {
  const { inBackground } = require('../src/services/gallery.js');
  const frames = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'];
  const rig = await helperRig(t, frames);
  rig.setOption('picture_speed', 'fast');
  const svc = rig.svc;
  const w = svc.work;
  w.touch('h1', { gpu: true });
  // Миниатюра берёт место очереди, как makeThumb, и держит его, пока не откроют ворота
  const gates = {};
  let now = 0;
  let peak = 0;
  svc.thumb = async (id, rel) => {
    const bg = await svc.slot();
    now++;
    peak = Math.max(peak, now);
    await new Promise((resolve) => { gates[rel] = resolve; });
    now--;
    svc.release(bg);
    return path.join(rig.root, 'thumbs', rel);
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const asked = frames.map((rel) => w.submit({ game: 'G', kind: 'tags', rel, key: `${rel}\n5`, layers: null }));
  await wait(50);
  assert.deepStrictEqual([peak, svc.thumbLane.bgJobs, svc.thumbLane.bgMax], [2, 2, 2], 'две фоновые миниатюры сразу, не больше');
  // Занять третье, последнее место человеком; фон и ещё один человек встают в очередь, человек — впереди фона
  const human1 = await svc.slot();
  const got = [];
  const bgWants = inBackground(() => svc.slot()).then((bg) => { got.push('фон'); return bg; });
  await wait(10);
  const human2 = svc.slot().then((bg) => { got.push('человек'); return bg; });
  await wait(10);
  assert.deepStrictEqual(got, []);
  svc.release(human1);
  await wait(10);
  assert.deepStrictEqual(got, ['человек'], 'человек впереди фона, хотя фон встал раньше');
  svc.release(await human2);
  gates['a.png']();
  await wait(20);
  assert.deepStrictEqual(got, ['человек', 'фон'], 'фон получил место, когда освободилось фоновое');
  // Пока все кадры не готовы, остальное докручиваем
  for (const f of frames) { for (let i = 0; i < 100 && !gates[f]; i++) await wait(5); gates[f]?.(); }
  svc.release(await bgWants);
  // Помощник пропал: фоновое место снова одно
  w.helpers.get('h1').seen = 0;
  w.sweep();
  assert.deepStrictEqual([svc.thumbLane.bgMax, svc.sceneLane.bgMax], [1, 1]);
});

// --- Помощник разбора картинок (routes/helper.js, services/helpers.js) ---
// Стенд: маршруты помощника на своём порту, база в памяти, доска работ — подставная с теми же методами, что у services/pictureWork.js
async function wireRig(t, { work = null, analysis = () => true, home, now } = {}) {
  const express = require('express');
  const crypto = require('crypto');
  const { EventEmitter } = require('events');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { HelperStore } = require('../src/services/helpers.js');
  const createHelperRouter = require('../src/routes/helper.js');
  const P = require('../src/helper/protocol.js');
  const tags = require('../src/services/galleryTags.js');
  const vision = require('../src/services/galleryVision.js');
  const faces = require('../src/services/galleryFaces.js');
  const { FFMPEG_ONE } = require('../src/services/galleryModels.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE analysis_helpers (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'cpu',
      created_at INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL DEFAULT 0, last_ip TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT '',
      app TEXT NOT NULL DEFAULT '', frames INTEGER NOT NULL DEFAULT 0, clock_skew INTEGER NOT NULL DEFAULT 0, tmpfs INTEGER NOT NULL DEFAULT 1,
      paused INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER NOT NULL DEFAULT 0, outside INTEGER NOT NULL DEFAULT 0,
      mismatch INTEGER NOT NULL DEFAULT 0, recall_pending INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE helper_work (helper_id TEXT NOT NULL, game TEXT NOT NULL, key TEXT NOT NULL, kinds INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, key));`);
  const store = new HelperStore();
  store.getDb = () => db;
  // Список имён тегов — без модели: проверка ответа сверяет номера с его длиной
  const prevNames = tags.names;
  tags.names = Array.from({ length: 40 }, (_, i) => `tag${i}`);
  const board = work || new (class extends EventEmitter {
    constructor() { super(); this.calls = []; this.next = null; }
    touch(id, info) { this.calls.push(['touch', id, info]); }
    async lease(id, opts) { this.calls.push(['lease', id, opts]); return this.next; }
    async results(id, lease, body) {
      this.calls.push(['results', id, lease, body]);
      const rows = body.results.filter((r) => r.embed || r.tags || r.faces).map((r) => ({ game: 'G', key: `k${r.n}`, kinds: (r.embed ? 1 : 0) | (r.tags ? 2 : 0) | (r.faces ? 4 : 0) }));
      if (rows.length) this.emit('accepted', { helper: id, rows });
      return { accepted: rows.length, late: 0, rejected: body.results.filter((r) => !r.embed && !r.tags && !r.faces && !r.error).map((r) => ({ n: r.n, reason: 'kind' })), ttl: 30000 };
    }
    async giveBack(id, lease) { this.calls.push(['giveBack', id, lease]); return { returned: 1 }; }
    dropHelper(id) { this.calls.push(['drop', id]); }
  })();
  store.onRevoke((id) => board.dropHelper(id));
  const modelsDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helper-models-'));
  const app = express();
  const helperRouter = createHelperRouter({ store, work: board, modelsDir, analysis, ...(home ? { home } : {}), ...(now ? { now } : {}) });
  app.use('/api/helper', helperRouter);
  app.use('/api', (req, res) => res.status(401).json({ error: 'requireAuth' }));
  const srv = app.listen(0);
  await new Promise((ok) => srv.once('listening', ok));
  t.after(async () => { srv.close(); tags.names = prevNames; await db.close(); await fsp.rm(modelsDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${srv.address().port}`;
  const rig = { url, db, store, board, app, modelsDir, P, tags, vision, faces, createHelperRouter, router: helperRouter };
  rig.versions = () => ({ models: P.versionsOf({ tags, vision, faces }), prepCode: P.prepCode({ tags, vision, faces, ffmpegOne: FFMPEG_ONE }) });
  rig.add = async (kind = 'cpu') => {
    const { id, key } = await store.create({ name: '', kind });
    const parsed = P.parseKey(key);
    // Подписанный запрос и проверка подписи ответа. signBody — чем подписано (подделка тела), time — свои часы
    const call = async (method, p, body, o = {}) => {
      // Версии — в каждом lease (как у настоящего помощника), пока тест не просит иначе
      if (p === '/api/helper/lease' && body && typeof body === 'object' && !body.versions && !o.noVersions) body = { ...body, versions: { ...rig.versions().models, prepCode: rig.versions().prepCode } };
      const raw = body === undefined ? Buffer.alloc(0) : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
      const time = String(o.time ?? Date.now());
      const nonce = o.nonce || crypto.randomBytes(12).toString('base64url');
      const sign = P.signRequest(o.secret || parsed.secret, { method, path: p, time, nonce, body: o.signBody ?? raw });
      const res = await nativeFetch(url + p, {
        method, body: method === 'GET' ? undefined : raw,
        headers: { 'X-Mimikin-Helper': o.id || id, 'X-Mimikin-Time': time, 'X-Mimikin-Nonce': nonce, 'X-Mimikin-Sign': sign, ...(o.headers || {}) },
      });
      const buf = Buffer.from(await res.arrayBuffer());
      const out = { status: res.status, buf, headers: res.headers, nonce };
      if (res.headers.get('content-type')?.includes('json')) out.json = JSON.parse(buf.toString('utf8'));
      const theirs = res.headers.get('x-mimikin-sign');
      out.signed = !!theirs;
      if (theirs) {
        let signedBody = buf.toString('utf8');
        if (res.headers.get('content-type')?.includes('octet-stream') && buf.length >= 4) signedBody = buf.subarray(4, 4 + buf.readUInt32LE(0)).toString('utf8');
        out.signOk = P.same(theirs, P.signResponse(o.secret || parsed.secret, { nonce, time: res.headers.get('x-mimikin-time'), status: res.status, body: signedBody }));
      }
      return out;
    };
    const hello = (extra = {}) => call('POST', '/api/helper/hello', { protocol: P.HELPER_PROTOCOL, app: '7.0.0', ...rig.versions(), tmpfs: true, device: 'test cpu', ...extra });
    return { id, key, secret: parsed.secret, call, hello };
  };
  return rig;
}

test('сценарий помощника: подписанный ключ открывает только /api/helper; отозванный ключ, чужая подпись, подделанное тело, повтор nonce — 401', async (t) => {
  const rig = await wireRig(t);
  const a = await rig.add();
  const b = await rig.add('gpu');
  const hello = await a.hello();
  assert.strictEqual(hello.status, 200, JSON.stringify(hello.json));
  assert.ok(hello.signed && hello.signOk, 'ответ подписан, подпись привязана к nonce запроса');
  assert.deepStrictEqual(hello.json.kinds, ['embeds', 'tags', 'faces']);
  assert.strictEqual(hello.json.models.length, 4, 'три модели и список тегов');
  assert.ok(rig.board.calls.some(([m, id, info]) => m === 'touch' && id === a.id && info.gpu === false), 'доска узнала о помощнике');
  assert.ok((await b.hello()).status === 200 && rig.board.calls.some(([m, id, info]) => m === 'touch' && id === b.id && info.gpu === true));
  // Без заголовков и с чужим секретом
  assert.strictEqual((await nativeFetch(`${rig.url}/api/helper/hello`, { method: 'POST', body: '{}' })).status, 401);
  assert.strictEqual((await a.call('POST', '/api/helper/hello', {}, { secret: b.secret })).status, 401, 'подпись чужим секретом');
  assert.strictEqual((await a.call('POST', '/api/helper/hello', { x: 1 }, { signBody: '{"x":2}' })).status, 401, 'тело не то, что подписано');
  assert.strictEqual((await a.call('POST', '/api/helper/hello', {}, { id: '00000000' })).status, 401, 'такого ключа нет');
  // Повтор nonce
  const first = await a.hello({}).then((r) => r.nonce);
  const replay = await a.call('POST', '/api/helper/hello', { protocol: 1 }, { nonce: first });
  assert.strictEqual(replay.status, 401, 'тот же nonce второй раз');
  // Ключ не открывает ничего вне /api/helper: общий вход заголовков не понимает
  const other = await a.call('GET', '/api/games');
  assert.strictEqual(other.status, 401);
  assert.strictEqual(other.json.error, 'requireAuth');
  // Аренда чужого ключа — 404, неизвестная — 410
  rig.board.next = { id: 'L1', ttl: 30000, jobs: [{ n: 0, kinds: ['embeds'], type: 'thumb', size: 3, sha256: rig.P.sha256(Buffer.from('abc')), w: 360, h: 240, data: Buffer.from('abc') }] };
  const leased = await a.call('POST', '/api/helper/lease', { max: 4, kinds: ['embeds', 'tags'], waitMs: 0 });
  assert.strictEqual(leased.status, 200);
  assert.ok(leased.signOk, 'шапка lease подписана');
  const len = leased.buf.readUInt32LE(0);
  const head = JSON.parse(leased.buf.subarray(4, 4 + len).toString('utf8'));
  assert.strictEqual(head.lease, 'L1');
  assert.strictEqual(head.jobs[0].sha256, rig.P.sha256(Buffer.from('abc')));
  assert.strictEqual(leased.buf.readUInt32LE(4 + len), 3);
  assert.strictEqual(leased.buf.subarray(8 + len).toString(), 'abc', 'вход идёт за шапкой');
  const vers = rig.versions();
  const results = (extra = []) => ({ versions: { ...vers.models, prepCode: vers.prepCode }, results: extra });
  assert.strictEqual((await b.call('POST', '/api/helper/lease/L1/results', results())).status, 404, 'чужая аренда');
  assert.strictEqual((await a.call('POST', '/api/helper/lease/NOPE/results', results())).status, 410, 'аренды нет');
  assert.strictEqual((await b.call('POST', '/api/helper/lease/L1/return', {})).status, 404);
  assert.strictEqual((await a.call('POST', '/api/helper/lease/L1/return', {})).status, 200);
  // Новая команда: старый ключ перестаёт работать сразу, строка остаётся; пауза и отзыв — тоже
  const fresh = await rig.store.renew(a.id);
  assert.strictEqual((await a.hello()).status, 401, 'старый ключ после «Новой команды»');
  assert.ok(rig.board.calls.some(([m, id]) => m === 'drop' && id === a.id), 'аренды снимаются');
  assert.notStrictEqual(fresh.key, a.key);
  assert.strictEqual(rig.P.parseKey(fresh.key).id, a.id, 'тот же помощник, другой секрет');
  await rig.store.revoke(b.id);
  assert.strictEqual((await b.hello()).status, 401, 'отозванный ключ');
  assert.deepStrictEqual((await rig.store.list()).map((h) => h.id), [a.id], 'отозванный из списка ушёл');
  const row = await rig.db.get('SELECT secret FROM analysis_helpers WHERE id = ?', [b.id]);
  assert.strictEqual(row.secret, '', 'секрет стёрт');
  const kept = await rig.db.get('SELECT secret FROM analysis_helpers WHERE id = ?', [a.id]);
  assert.ok(kept.secret.startsWith('enc1:') && !kept.secret.includes(rig.P.parseKey(fresh.key).secret), 'секрет в базе — запечатанный');
  // Неверных запросов с одного адреса — 20 за 15 минут, дальше 429, и верный запрос тоже
  for (let i = 0; i < 25; i++) await a.call('POST', '/api/helper/hello', {}, { secret: 'wrong' });
  assert.strictEqual((await a.call('POST', '/api/helper/hello', {}, { secret: 'wrong' })).status, 429);
});

test('сценарий помощника: ключ отозван или поставлен на паузу, пока lease ждёт, — кадры не отдаются, ответ без тела', async (t) => {
  // Доска: ждущий lease не знает об отзыве и возвращает кадр; маршрут обязан проверить ключ ещё раз
  const rig = await wireRig(t);
  const job = { n: 0, kinds: ['faces'], type: 'image', size: 3, sha256: rig.P.sha256(Buffer.from('abc')), w: 800, h: 600, data: Buffer.from('abc') };
  for (const how of ['revoke', 'pause']) {
    const a = await rig.add('gpu');
    let release;
    const gate = new Promise((ok) => { release = ok; });
    rig.board.lease = async () => { await gate; return { id: `L-${how}`, ttl: 30000, jobs: [job] }; };
    const asked = a.call('POST', '/api/helper/lease', { max: 4, kinds: ['faces'], waitMs: 5000 });
    await new Promise((ok) => setTimeout(ok, 100));
    if (how === 'revoke') await rig.store.revoke(a.id); else await rig.store.setPaused(a.id, true);
    release();
    const res = await asked;
    assert.ok(res.status === 401 || res.status === 423, `${how}: статус ${res.status}`);
    assert.ok(!res.buf.includes(Buffer.from('abc')), `${how}: кадры не ушли`);
    assert.ok(rig.board.calls.some(([m, id]) => m === 'drop' && id === a.id), `${how}: аренды сняты`);
  }
});

test('сценарий помощника: отзыв или пауза во время ожидания lease — доска возвращает null и не занимает кадры', async (t) => {
  const rig = await helperRig(t, ['a.png', 'b.png']);
  const w = rig.svc.work;
  w.touch('h1', { gpu: true });
  const waiting = w.lease('h1', { max: 2, waitMs: 3000 });
  await new Promise((ok) => setTimeout(ok, 50));
  const asked = ['a.png', 'b.png'].map((rel) => w.submit({ game: 'G', kind: 'tags', rel, key: `${rel}\n5`, layers: null }));
  w.dropHelper('h1');
  assert.strictEqual(await waiting, null, 'ждавший lease отозванного помощника ничего не берёт');
  assert.strictEqual(w.helpers.has('h1'), false, 'запись помощника не воскресла');
  assert.strictEqual(w.leases.size, 0);
  assert.ok(asked.length === 2);
});

test('сценарий помощника: владелец заводит, обновляет, ставит на паузу и отзывает ключ; обычному человеку /api/settings/helpers закрыт', async (t) => {
  const express = require('express');
  const { createHelpersAdmin } = require('../src/routes/helper.js');
  const { scopeOf } = require('../src/utils/access.js');
  const rig = await wireRig(t);
  const app = express();
  app.use(express.json());
  app.use('/api/settings/helpers', createHelpersAdmin({ store: rig.store, env: {} }));
  const srv = app.listen(0);
  await new Promise((ok) => srv.once('listening', ok));
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}/api/settings/helpers`;
  const go = (method, p, body) => nativeFetch(base + p, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
  assert.strictEqual((await go('POST', '', { name: 'Рабочий', gpu: true })).status, 400, 'без адреса команды нет');
  assert.strictEqual((await go('POST', '', { gpu: true, address: 'http://user:pass@192.168.1.20' })).status, 400, 'адрес без логина и пути');
  const made = await go('POST', '', { name: 'Рабочий', gpu: true, address: 'http://192.168.1.20', image: 'mimikin-helper' });
  assert.strictEqual(made.status, 200, JSON.stringify(made.json));
  assert.match(made.json.key, /^mh1\.[0-9a-f]{8}\.[A-Za-z0-9_-]{43}$/);
  assert.ok(made.json.command.includes(`MIMIKIN_HELPER=${made.json.key}`) && made.json.command.includes('MIMIKIN_URL=http://192.168.1.20') && made.json.command.includes('--gpus all') && made.json.command.endsWith(' mimikin-helper'));
  assert.ok(!made.json.command.includes('\n'), 'одна строка');
  assert.strictEqual(made.json.image.fixed, false);
  // Ключ показывают один раз: ни список, ни повторный запрос его не несут
  const list = await go('GET', '');
  assert.strictEqual(list.status, 200);
  assert.deepStrictEqual(list.json.helpers.map((h) => [h.name, h.kind, h.state]), [['Рабочий', 'gpu', 'never']]);
  assert.ok(!JSON.stringify(list.json).includes(rig.P.parseKey(made.json.key).secret), 'секрета в списке нет');
  // Новая команда — другой ключ той же строки; без видеокарты и с образом из сборки — образ сервера и «helper»
  const again = await go('POST', `/${made.json.id}/command`, { address: 'http://192.168.1.20' });
  assert.strictEqual(again.status, 200);
  assert.strictEqual(again.json.id, made.json.id);
  assert.notStrictEqual(again.json.key, made.json.key);
  const { commandOf } = require('../src/services/helpers.js');
  const cpu = commandOf({ kind: 'cpu', key: 'K', address: 'http://h' }, { MIMIKIN_IMAGE: 'ghcr.io/x/rpg-library' }, '7.0.0');
  assert.ok(cpu.command.endsWith(' ghcr.io/x/rpg-library:7.0.0 helper') && !cpu.command.includes('--gpus'));
  assert.ok(cpu.command.includes('-e MIMIKIN_HELPER_EP=cpu'), 'без видеокарты образ с CUDA тоже считает на процессоре сразу');
  // Видеокарта: образ помощника того же владельца, что и образ сервера; сервер из исходников — образ по умолчанию, одинаковый для обоих видов
  assert.ok(commandOf({ kind: 'gpu', key: 'K', address: 'http://h' }, { MIMIKIN_IMAGE: 'ghcr.io/x/rpg-library' }, '7.0.0').command.endsWith(' --gpus all -e MIMIKIN_URL=http://h -e MIMIKIN_HELPER=K -v mimikin-helper-models:/models --tmpfs /tmp ghcr.io/x/mimikin-helper:latest'));
  const own = { kind: 'cpu', key: 'K', address: 'http://h' };
  assert.strictEqual(commandOf(own, {}, '7.0.0').image, 'mimikin-helper:latest');
  assert.ok(!commandOf({ ...own, kind: 'gpu' }, {}, '7.0.0').command.endsWith(' helper') && commandOf({ ...own, kind: 'gpu' }, {}, '7.0.0').command.includes('--gpus all'));
  assert.strictEqual(commandOf({ ...own, image: 'mimikin-helper' }, {}, '7.0.0').image, 'mimikin-helper', 'свой образ, собранный у себя');
  // Пауза и отзыв
  assert.strictEqual((await go('POST', `/${made.json.id}/pause`, { paused: true })).json.helpers[0].state, 'paused');
  assert.strictEqual((await go('POST', '/00000000/pause', { paused: true })).status, 404);
  assert.deepStrictEqual((await go('DELETE', `/${made.json.id}`)).json.helpers, []);
  assert.strictEqual((await go('DELETE', `/${made.json.id}`)).status, 404);
  // Обычному человеку — закрыто всё
  const person = { id: 'u1' };
  for (const [m, p] of [['GET', '/settings/helpers'], ['POST', '/settings/helpers'], ['POST', '/settings/helpers/abcdef01/command'], ['POST', '/settings/helpers/abcdef01/pause'], ['DELETE', '/settings/helpers/abcdef01']]) {
    assert.strictEqual(scopeOf(m, p, person), null, `${m} ${p}`);
  }
  assert.strictEqual(scopeOf('POST', '/helper/hello', person), null, 'и сами маршруты помощника — не для человека с куки');
});

test('сценарий помощника: другая версия модели или подготовки — 409 helper-old с командой обновления; часы ушли — подписанный 401 clock, в счёт 429 не идёт; неверный ответ — rejected', async (t) => {
  let on = true;
  const rig = await wireRig(t, { analysis: () => on });
  const h = await rig.add();
  assert.strictEqual((await h.hello({ protocol: 0 })).json.reason, 'helper-old');
  const bump = await h.hello({ models: { ...rig.versions().models, tags: 'other' } });
  assert.deepStrictEqual([bump.status, bump.json.reason], [409, 'helper-old']);
  assert.ok(/^docker pull \S+ && docker rm -f -v mimikin-helper$/.test(bump.json.update.command), bump.json.update.command);
  assert.strictEqual((await h.hello({ prepCode: 'other' })).status, 409, 'другой код подготовки');
  assert.strictEqual((await h.hello({ protocol: 99 })).json.reason, 'server-old');
  assert.strictEqual((await rig.store.list())[0].state, 'old', 'в списке — «Устарел»');
  assert.strictEqual((await h.hello()).status, 200);
  assert.strictEqual((await rig.store.list())[0].state, 'online', 'после верного hello — на связи');
  on = false;
  assert.deepStrictEqual([(await h.hello()).status, (await h.hello()).json.reason], [423, 'analysis-off']);
  on = true;
  await rig.store.setPaused(h.id, true);
  assert.deepStrictEqual([(await h.hello()).status, (await h.call('POST', '/api/helper/lease', { max: 1 })).json.reason], [423, 'paused']);
  await rig.store.setPaused(h.id, false);
  // Часы: подпись верна, время нет — подписанный ответ со временем сервера, и это не «неверный запрос»
  const late = Date.now() - 20 * 60 * 1000;
  let clock;
  for (let i = 0; i < 30; i++) clock = await h.call('POST', '/api/helper/hello', {}, { time: late });
  assert.strictEqual(clock.status, 401);
  assert.strictEqual(clock.json.reason, 'clock');
  assert.ok(clock.signed && clock.signOk, 'ответ подписан секретом');
  assert.ok(Math.abs(clock.json.now - Date.now()) < 5000);
  assert.strictEqual((await h.hello()).status, 200, '30 ответов «часы» не дали 429');
  // Версии в ответах
  rig.board.next = { id: 'L2', ttl: 30000, jobs: [
    { n: 0, kinds: ['embeds', 'tags'], type: 'thumb', size: 1, sha256: 'x', w: 360, h: 200, data: Buffer.from('a') },
    { n: 1, kinds: ['embeds', 'tags'], type: 'thumb', size: 1, sha256: 'x', w: 360, h: 200, data: Buffer.from('b') },
    { n: 2, kinds: ['embeds', 'tags'], type: 'thumb', size: 1, sha256: 'x', w: 360, h: 200, data: Buffer.from('c') },
    { n: 3, kinds: ['embeds', 'tags'], type: 'thumb', size: 1, sha256: 'x', w: 360, h: 200, data: Buffer.from('d') },
  ] };
  assert.strictEqual((await h.call('POST', '/api/helper/lease', { max: 4 })).status, 200);
  const P = rig.P;
  const v = rig.versions();
  const body = (results, versions = { ...v.models, prepCode: v.prepCode }) => ({ versions, results });
  assert.strictEqual((await h.call('POST', '/api/helper/lease/L2/results', body([], { ...v.models, tags: 'old', prepCode: v.prepCode }))).status, 409);
  const good = (n, nums = [3, Math.fround(0.5), 7, Math.fround(0.91)]) => ({ n, embeds: P.encodeFloats(Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0.01 * (i % 5)))), tags: P.encodePairs(nums) });
  const res = await h.call('POST', '/api/helper/lease/L2/results', body([
    good(0),
    { ...good(1), embeds: P.encodeFloats([1, 2, 3]) },                                        // не 512 чисел
    { ...good(2), tags: P.encodePairs([3, Math.fround(0.5), 3, Math.fround(0.6)]) },          // повтор номера
    { ...good(3), tags: P.encodePairs([45, Math.fround(0.5)]) },                              // номер за пределами списка
    { ...good(0, [1, 0.05]), n: 9 },                                                          // нет такого кадра
  ]));
  assert.strictEqual(res.status, 200, JSON.stringify(res.json));
  assert.strictEqual(res.json.accepted, 1);
  assert.deepStrictEqual(res.json.rejected.map((r) => [r.n, r.reason]).sort((x, y) => x[0] - y[0]), [[1, 'embeds'], [2, 'tags'], [3, 'tags'], [9, 'kind']]);
  const sent = rig.board.calls.filter(([m]) => m === 'results').pop()[3].results;
  assert.ok(sent[0].embed instanceof Float32Array && sent[0].tags.kept.join() === '3,0.5,7,' + Math.fround(0.91), 'доске ушли числа в форме tagRaw');
  assert.deepStrictEqual(sent[0].tags.rating, [], 'у кадра без лиц рейтинга нет');
  assert.deepStrictEqual(Object.keys(sent[1]), ['n'], 'негодный ответ доске — пустой: кадр посчитает сервер');
  // Запись в helper_work идёт по событию доски, чуть позже ответа
  for (let i = 0; i < 50 && !(await rig.db.get('SELECT 1 FROM helper_work')); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(await rig.db.all('SELECT helper_id, game, key, kinds FROM helper_work'), [{ helper_id: h.id, game: 'G', key: 'k0', kinds: 3 }], 'кто посчитал — в helper_work');
  assert.strictEqual((await rig.store.list())[0].frames, 1);
  // Файлы моделей: только свои имена, с Range, без подписи
  await fsp.mkdir(path.join(rig.modelsDir, '_models'));
  const spec = rig.faces.FILES.model;
  await fsp.writeFile(path.join(rig.modelsDir, '_models', spec.name), Buffer.from('0123456789'));
  const part = await h.call('GET', `/api/helper/models/${spec.name}`, undefined, { headers: { Range: 'bytes=2-5' } });
  assert.deepStrictEqual([part.status, part.buf.toString(), part.signed], [206, '2345', false]);
  assert.strictEqual((await h.call('GET', '/api/helper/models/passwd')).status, 404);
  assert.strictEqual((await h.call('GET', '/api/helper/models/..%2Fsettings')).status, 404);
  assert.strictEqual((await h.call('GET', `/api/helper/models/${rig.tags.FILES.model.name}`)).status, 404, 'своё имя, но файла ещё нет');
});

test('сценарий помощника: не из домашней сети — 403; X-Forwarded-For без TRUST_PROXY — не домашняя сеть', async (t) => {
  const { isHomeAddress } = require('../src/routes/helper.js');
  for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.20', '100.64.0.5', '100.127.255.1', '127.0.0.1', '::1', 'fe80::1', 'fd12:3456::1', '::ffff:192.168.0.9', 'fe80::1%eth0']) assert.strictEqual(isHomeAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '11.0.0.1', '2a00:1450::1', '', undefined]) assert.strictEqual(isHomeAddress(ip), false, String(ip));
  // Настоящий запрос: адрес подменяет только стенд (req.ip), правило — настоящее
  const express = require('express');
  const { EventEmitter } = require('events');
  const crypto = require('crypto');
  const createHelperRouter = require('../src/routes/helper.js');
  const rig = await wireRig(t);
  const h = await rig.add();
  const mk = async (ip, trust) => {
    const app = express();
    if (trust) app.set('trust proxy', trust);
    if (ip) app.use((req, res, next) => { Object.defineProperty(req, 'ip', { value: ip }); next(); });
    app.use('/api/helper', createHelperRouter({ store: rig.store, work: new EventEmitter(), modelsDir: '' }));
    const srv = app.listen(0);
    await new Promise((ok) => srv.once('listening', ok));
    t.after(() => srv.close());
    return async (headers = {}) => {
      const time = String(Date.now());
      const nonce = crypto.randomBytes(12).toString('base64url');
      const p = '/api/helper/hello';
      const raw = Buffer.from('{}');
      const res = await nativeFetch(`http://127.0.0.1:${srv.address().port}${p}`, { method: 'POST', body: raw, headers: { 'X-Mimikin-Helper': h.id, 'X-Mimikin-Time': time, 'X-Mimikin-Nonce': nonce, 'X-Mimikin-Sign': rig.P.signRequest(h.secret, { method: 'POST', path: p, time, nonce, body: raw }), ...headers } });
      return { status: res.status, json: await res.json().catch(() => ({})) };
    };
  };
  const outside = await mk('8.8.8.8');
  assert.deepStrictEqual([(await outside()).status, (await outside()).json.reason], [403, 'not-private']);
  assert.notStrictEqual((await (await mk('192.168.1.7'))()).status, 403, 'из домашней сети пускает');
  assert.strictEqual((await (await mk(null))()).status !== 403, true, 'петля — домашняя');
  // За прокси без TRUST_PROXY адрес в сокете — прокси, а заголовок пишет кто угодно: не домашняя
  assert.deepStrictEqual([(await (await mk('192.168.1.7'))({ 'X-Forwarded-For': '203.0.113.9' })).status], [403]);
  // TRUST_PROXY задан — верим прокси, и адрес посетителя решает сам
  assert.notStrictEqual((await (await mk('192.168.1.7', 1))({ 'X-Forwarded-For': '10.0.0.3' })).status, 403);
  // TRUST_PROXY=true берёт самый левый адрес, а его пишет сам посетитель: «192.168.1.5» перед настоящим 203.0.113.9, что дописал
  // прокси, домашним не делает. Сокет здесь — петля (прокси рядом), заголовок настоящий
  const spoof = await mk(null, true);
  assert.deepStrictEqual([(await spoof({ 'X-Forwarded-For': '192.168.1.5, 203.0.113.9' })).status, (await spoof({ 'X-Forwarded-For': '203.0.113.9' })).status], [403, 403], 'подделанный левый адрес');
  assert.notStrictEqual((await spoof({ 'X-Forwarded-For': '8.8.8.8, 192.168.1.9' })).status, 403, 'справа дописан домашний адрес — домашний');
  assert.notStrictEqual((await spoof()).status, 403, 'без заголовка — адрес сокета');
  // Исключение при проверке ключа — ответ 500 от маршрута, а не необработанный отказ
  const broken = Object.assign(Object.create(rig.store), { outsideOk: async () => { throw new Error('база недоступна'); } });
  const failing = express();
  failing.use('/api/helper', createHelperRouter({ store: broken, work: new EventEmitter(), modelsDir: '', home: () => false }));
  const fsrv = failing.listen(0);
  await new Promise((ok) => fsrv.once('listening', ok));
  t.after(() => fsrv.close());
  assert.strictEqual((await nativeFetch(`http://127.0.0.1:${fsrv.address().port}/api/helper/hello`, { method: 'POST', body: '{}' })).status, 500);
});

test('сценарий помощника: с галочкой не из домашней сети пускаем только по https, иначе 403 need-https', async (t) => {
  const express = require('express');
  const { EventEmitter } = require('events');
  const crypto = require('crypto');
  const createHelperRouter = require('../src/routes/helper.js');
  const rig = await wireRig(t);
  const on = await rig.add();
  const off = await rig.add();
  assert.strictEqual(await rig.store.setOutside(on.id, true), true);
  assert.deepStrictEqual((await rig.store.list()).map((h) => [h.id === on.id, h.outside]).sort(), [[false, false], [true, true]]);
  // Адрес и https подменяет стенд: настоящее — правило маршрута (req.secure верит X-Forwarded-Proto только при TRUST_PROXY)
  const mk = async (trust) => {
    const app = express();
    if (trust) app.set('trust proxy', trust);
    app.use((req, res, next) => { Object.defineProperty(req, 'ip', { value: '8.8.8.8' }); next(); });
    app.use('/api/helper', createHelperRouter({ store: rig.store, work: new EventEmitter(), modelsDir: '' }));
    const srv = app.listen(0);
    await new Promise((ok) => srv.once('listening', ok));
    t.after(() => srv.close());
    return async (h, headers = {}) => {
      const time = String(Date.now());
      const nonce = crypto.randomBytes(12).toString('base64url');
      const p = '/api/helper/hello';
      const raw = Buffer.from('{}');
      const res = await nativeFetch(`http://127.0.0.1:${srv.address().port}${p}`, { method: 'POST', body: raw, headers: { 'X-Mimikin-Helper': h.id, 'X-Mimikin-Time': time, 'X-Mimikin-Nonce': nonce, 'X-Mimikin-Sign': rig.P.signRequest(h.secret, { method: 'POST', path: p, time, nonce, body: raw }), ...headers } });
      return { status: res.status, reason: (await res.json().catch(() => ({}))).reason };
    };
  };
  const plain = await mk(false);
  assert.deepStrictEqual(await plain(on), { status: 403, reason: 'need-https' }, 'с галочкой, но по http');
  assert.deepStrictEqual(await plain(off), { status: 403, reason: 'not-private' }, 'без галочки — как раньше');
  assert.strictEqual((await plain(on, { 'X-Forwarded-Proto': 'https' })).reason, 'need-https', 'без TRUST_PROXY заголовку не верим');
  assert.notStrictEqual((await (await mk(1))(on, { 'X-Forwarded-Proto': 'https' })).status, 403, 'за доверенным прокси по https — пускает');
  assert.strictEqual((await (await mk(1))(on, { 'X-Forwarded-Proto': 'http' })).reason, 'need-https');
  assert.strictEqual((await (await mk(1))(off, { 'X-Forwarded-Proto': 'https' })).reason, 'not-private', 'https не заменяет галочку');
  // Галочку снимают — вход закрыт сразу; отозванный ключ не пускают и с галочкой
  await rig.store.setOutside(on.id, false);
  assert.strictEqual((await (await mk(1))(on, { 'X-Forwarded-Proto': 'https' })).reason, 'not-private');
  assert.strictEqual(await rig.store.outsideOk('nothex'), false);
});

test('сценарий помощника: чужой адрес — 403 до разбора тела и в счёт неверных; lease без версий — 409 helper-old', async (t) => {
  const express = require('express');
  const { EventEmitter } = require('events');
  const createHelperRouter = require('../src/routes/helper.js');
  const rig = await wireRig(t);
  const h = await rig.add();
  const app = express();
  app.use('/api/helper', createHelperRouter({ store: rig.store, work: new EventEmitter(), modelsDir: '', home: () => false }));
  const srv = app.listen(0);
  await new Promise((ok) => srv.once('listening', ok));
  t.after(() => srv.close());
  const post = (len) => nativeFetch(`http://127.0.0.1:${srv.address().port}/api/helper/hello`, { method: 'POST', body: Buffer.alloc(len, 1) });
  // Тело в 3 МБ (больше предела) чужому — 403, а не 413: сервер его не разбирает
  assert.strictEqual((await post(3 * 1024 * 1024)).status, 403);
  for (let i = 0; i < 19; i++) await post(10);
  assert.strictEqual((await post(10)).status, 429, 'чужие запросы — в счёт ограничения');
  // Lease без версий (старый помощник) работу не получает
  const a = await rig.add();
  assert.strictEqual((await a.call('POST', '/api/helper/lease', { max: 1 }, { noVersions: true })).json.reason, 'helper-old');
  assert.strictEqual((await a.call('POST', '/api/helper/lease', { max: 1, versions: { ...rig.versions().models, prepCode: 'other' } }, { noVersions: true })).status, 409);
  assert.strictEqual(rig.board.calls.filter(([m]) => m === 'lease').length, 0, 'доска не тронута');
  assert.ok(h.id);
});

test('сценарий помощника: адрес из формы — только http(s), хост из букв, цифр, точки, дефиса или [IPv6]', () => {
  const { addressOf } = require('../src/services/helpers.js');
  assert.strictEqual(addressOf('http://192.168.1.20'), 'http://192.168.1.20');
  assert.strictEqual(addressOf('https://nas.local:8443/'), 'https://nas.local:8443');
  assert.strictEqual(addressOf('http://[fd00::1]:8080'), 'http://[fd00::1]:8080');
  for (const bad of ['http://a;rm -rf x', 'http://a$b', 'http://a`b`', 'http://a(b)', 'ftp://host', 'http://user@host', 'http://host/path', 'http://host?x=1', 'http://a|b', 'http://a&b', 'http://a"b', "http://a'b", '']) assert.strictEqual(addressOf(bad), null, bad);
});

test('сценарий помощника: took без потолка не даёт вечную аренду; stop во время lease не оставляет аренду; готовые ответы не теряются при остановке прохода', async (t) => {
  const files = ['a.png', 'b.png', 'c.png'];
  const rig = await helperRig(t, files);
  const w = rig.svc.work;
  w.touch('h1', { gpu: true });
  const ask = (rel) => w.submit({ game: 'G', kind: 'tags', rel, key: `${rel}\n5`, layers: null });
  // took = 1e12: время на кадр и срок аренды ограничены
  const hs = [ask('a.png'), ask('b.png')];
  const l = await w.lease('h1', { max: 2, waitMs: 500 });
  assert.strictEqual(l.jobs.length, 2);
  const out = await w.results('h1', l.id, { results: [{ n: 0, tags: rig.rawOf('a.png') }], took: 1e12 });
  assert.ok(out.ttl <= 30 * 60 * 1000, `срок аренды ${out.ttl}`);
  assert.ok(w.helpers.get('h1').ms.thumb < 60 * 1000, 'время на кадр не больше, чем живёт аренда: часы ПК прыгают после сна');
  // Часы сервера перевели назад посреди аренды: время на кадр не отрицательное, иначе срок следующей аренды вышел бы сразу
  w.leases.get(l.id).created = Date.now() + 3600 * 1000;
  w.helpers.get('h1').ms = {};
  await w.results('h1', l.id, { results: [{ n: 1, tags: rig.rawOf('b.png') }], took: 50 });
  await Promise.all(hs.map((x) => x.promise));
  assert.ok(w.helpers.get('h1').ms.thumb >= 1, `время на кадр ${w.helpers.get('h1').ms.thumb}`);
  // stop() пока lease читает кадры: аренды после очистки нет
  const h2 = ask('c.png');
  const read = w.read.bind(w);
  w.read = async (work) => { w.stop(); return read(work); };
  assert.strictEqual(await w.lease('h1', { max: 1, waitMs: 500 }), null);
  assert.strictEqual(w.leases.size, 0);
  w.read = read;
  assert.ok(h2);
  // Проход остановили, а ответ помощника уже пришёл: его записываем
  const two = await helperRig(t, ['a.png', 'b.png']);
  const released = [];
  let reads = 0;
  two.svc.work = {
    helping: () => true, window: () => 100,
    submit: ({ rel }) => ({ promise: new Promise(() => {}), result: { value: `V-${rel}` }, get done() { return rel === 'a.png' && reads++ > 0; } }),
    release: (hh) => released.push(...hh),
  };
  const progress = { stopped: false };
  const real = two.svc.work.submit;
  two.svc.work.submit = (o) => { const x = real(o); if (o.rel === 'a.png') progress.stopped = true; return x; };
  await two.svc.picturePass('G', 'tags', progress);
  const saved = await two.read(two.svc.tagsPath('G'));
  assert.deepStrictEqual(Object.values(saved.items), ['V-a.png'], 'пришедший ответ записан, не пришедший — нет');
  assert.strictEqual(released.length, 2 - 1);
});

// --- Разбор не встаёт навсегда ---
test('разбор не встаёт: выключили и включили, пока запрос аренды висит, — первая аренда после включения доходит', async (t) => {
  const rig = await helperRig(t, ['a.png']);
  const w = rig.svc.work;
  w.touch('h1', { gpu: true });
  const waiting = w.lease('h1', { max: 1, waitMs: 20000 });
  assert.strictEqual(w.helpers.get('h1').waiting, 1, 'запрос ждёт кадров');
  w.stop();
  const h = w.submit({ game: 'G', kind: 'tags', rel: 'a.png', key: 'a.png\n5' });
  const l = await waiting;
  assert.strictEqual(l?.jobs.length, 1, 'кадр, взятый этим запросом, помощнику отдан');
  await w.results('h1', l.id, { results: [{ n: 0, tags: rig.rawOf('a.png') }], took: 50 });
  assert.ok((await h.promise).value);
});

test('разбор не встаёт: аренда не собралась — взятые кадры снова в очереди, второй раз подряд — серверу', async (t) => {
  const rig = await helperRig(t, ['a.png', 'b.png']);
  const w = rig.svc.work;
  w.touch('h1', { gpu: true });
  const hs = ['a.png', 'b.png'].map((rel) => w.submit({ game: 'G', kind: 'tags', rel, key: `${rel}\n5` }));
  // Первый кадр уже в аренде, второй ещё читается: возвращаются оба
  let reads = 0;
  const read = w.read.bind(w);
  w.read = async (...a) => { if (++reads % 2 === 0) throw new Error('сбой'); return read(...a); };
  await cUntil(() => w.ready.length === 2, 10000, 'миниатюры готовы');
  await assert.rejects(w.lease('h1', { max: 2, waitMs: 5000 }), /сбой/);
  assert.deepStrictEqual([w.ready.map((x) => x.rel), w.leases.size], [['a.png', 'b.png'], 0], 'кадры на доске в прежнем порядке, аренды нет');
  await assert.rejects(w.lease('h1', { max: 2, waitMs: 5000 }), /сбой/);
  assert.deepStrictEqual(await Promise.all(hs.map((h) => h.promise)), [{ server: true }, { server: true }]);
  assert.deepStrictEqual([w.byFrame.size, w.readyBytes], [0, 0]);
});

test('разбор не встаёт: страховка доски — потерянная работа, аренда из одних продлений и зависшая миниатюра уходят серверу; медленного помощника не трогает; в логе одна строка', async (t) => {
  const files = ['a.png', 'b.png', 'c.png', 'd.png'];
  const rig = await helperRig(t, files);
  rig.setOption('picture_speed', 'fast');
  const w = rig.svc.work;
  const MIN = 60 * 1000;
  let clock = 0;
  w.clock = () => clock;
  const warned = [];
  t.mock.method(console, 'warn', (m) => warned.push(m));
  const later = (min) => { w.sweep(); clock += min * MIN; w.sweep(); };
  const ask = (...rels) => rels.map((rel) => w.submit({ game: 'G', kind: 'tags', rel, key: `${rel}\n5` }));
  const lease = async (n) => { await cUntil(() => w.ready.length === n, 10000, 'кадры готовы'); return w.lease('h1', { max: n, waitMs: 5000 }); };
  w.touch('h1', { gpu: true });
  // (а) Аренды на доске нет, а кадры «в аренде» — какая бы ошибка их ни потеряла
  let hs = ask('a.png', 'b.png');
  let l = await lease(2);
  w.leases.delete(l.id);
  w.helpers.get('h1').leases.clear();
  later(14);
  assert.ok(!hs.some((h) => h.done) && !warned.length, 'раньше срока — ничего');
  later(16);
  assert.deepStrictEqual(await Promise.all(hs.map((h) => h.promise)), [{ server: true }, { server: true }]);
  assert.strictEqual(warned.length, 1, 'одна строка на все кадры');
  assert.match(warned[0], /2 × tags, leased, ждали ответа помощника \(аренды на доске нет\), \d+ мин, например G a\.png/);
  assert.ok(w.helping(), 'помощник не виноват');
  // (б) Медленный помощник: замер — 5 мин на кадр, ответ раз в 20 минут — живая работа, её не отнимаем
  w.helpers.get('h1').ms.thumb = 5 * MIN;
  hs = ask('a.png', 'b.png');
  l = await lease(2);
  // Кадры готовятся разом, и первым в аренде бывает любой: номер — по содержимому
  const at = (rel) => l.jobs.find((j) => j.data.toString() === rel).n;
  later(20);
  await w.results('h1', l.id, { results: [{ n: at('a.png'), tags: rig.rawOf('a.png') }], took: 1 });
  w.helpers.get('h1').ms.thumb = 5 * MIN;
  await w.results('h1', l.id, {});
  later(20);
  assert.deepStrictEqual([hs[0].done, hs[1].done, warned.length], [true, false, 1]);
  await w.results('h1', l.id, { results: [{ n: at('b.png'), tags: rig.rawOf('b.png') }], took: 1 });
  assert.ok((await hs[1].promise).value);
  // (в) Помощник только продлевает аренду: кадр — серверу, аренда — 410 (помощник возьмёт новую), кадров ему полчаса не даём
  hs = ask('a.png');
  l = await lease(1);
  for (let i = 0; i < 40 && !hs[0].done; i++) { await w.results('h1', l.id, {}).catch(() => {}); later(1); }
  assert.deepStrictEqual(await hs[0].promise, { server: true });
  await assert.rejects(w.results('h1', l.id, {}), (e) => e.status === 410);
  assert.deepStrictEqual([w.helping(), w.stats('h1').online, w.stats('h1').open], [false, true, 0]);
  assert.strictEqual(await w.lease('h1', { max: 1, waitMs: 1 }), null);
  clock += 31 * MIN;
  assert.ok(w.helping(), 'потом пробуем снова');
  // (г) Два места сервера держат зависшие миниатюры: они отданы, и следующие кадры готовятся
  const { thumb } = rig.svc;
  rig.svc.thumb = (id, rel) => (/^[ab]/.test(rel) ? new Promise(() => {}) : thumb(id, rel));
  hs = ask(...files);
  assert.deepStrictEqual([w.preparing, w.queue.length], [2, 2]);
  later(16);
  assert.deepStrictEqual(await Promise.all(hs.slice(0, 2).map((h) => h.promise)), [{ server: true }, { server: true }]);
  await cUntil(() => w.ready.length === 2, 10000, 'следующие кадры готовы');
  assert.deepStrictEqual([hs[2].done, hs[3].done, w.preparing], [false, false, 0], 'за зависшими очередь стояла, но не застряла');
  // (д) Помощник на связи, а готовых кадров не берёт: их срок — двойной
  later(29);
  assert.ok(!hs[2].done && !hs[3].done);
  later(2);
  assert.deepStrictEqual(await Promise.all(hs.slice(2).map((h) => h.promise)), [{ server: true }, { server: true }]);
  assert.match(warned.at(-1), /2 × tags, ready, ждали помощника, 31 мин/);
  // (е) Кадр раз за разом возвращают из аренды без ответа и без вины помощника
  hs = ask('c.png');
  for (let i = 0; i < 6; i++) { l = await lease(1); w.closeLease(w.leases.get(l.id), { penalty: false }); }
  w.sweep();
  assert.deepStrictEqual(await hs[0].promise, { server: true });
});

test('разбор не встаёт: страховка по каждому состоянию работы — зависла в любом, после срока ответ «считает сервер», места и замки отданы, доска живёт дальше', async (t) => {
  const MIN = 60 * 1000;
  const never = () => new Promise(() => {});
  const warned = [];
  t.mock.method(console, 'warn', (m) => warned.push(m));
  // Рецепт склейки без ffmpeg: работа встаёт в ready, и у неё замок кадра
  const recipe = (svc) => {
    svc.framePlan = async (id, rel) => ({ game: id, rel, out: `/нет/${rel}.webp`, thumb: `/нет/${rel}.t.webp`, screen: { w: 400, h: 300 }, crop: null, w: 400, h: 300, tw: 40, th: 30, max: 1e6, vkey: rel, gen: 0 });
    svc.frameSources = async () => ({ layers: [], sources: [], cost: 0 });
  };
  const lease = async (w) => { await cUntil(() => w.ready.length, 10000, 'кадр готов'); return w.lease('h1', { max: 1, waitMs: 5000 }); };
  // Состояние → сколько минут ему можно стоять, кадр, и как он в нём повис
  const cases = {
    waiting: { min: 30, rel: 'a.png', before: (w) => { w.target = () => 0; } },
    'waiting (кадр склеивают на сервере)': { min: 15, rel: '@cg/a', before: (w, svc) => { recipe(svc); svc.frameJobs = new Map([['/нет/@cg/a.webp', never()]]); }, until: (x) => x.after },
    'waiting (замок остался от снятой работы)': { min: 15, rel: '@cg/a', before: (w, svc) => { recipe(svc); w.composing.set('/нет/@cg/a.webp', { state: 'done' }); }, until: (x) => x.after },
    planning: { min: 15, rel: '@cg/a', before: (w, svc) => { recipe(svc); svc.framePlan = never; } },
    'planning (источники)': { min: 15, rel: '@cg/a', before: (w, svc) => { recipe(svc); svc.frameSources = never; } },
    preparing: { min: 15, rel: 'a.png', before: (w, svc) => { svc.thumb = never; } },
    ready: { min: 30, rel: 'a.png' },
    'ready (рецепт)': { min: 30, rel: '@cg/a', before: (w, svc) => recipe(svc) },
    leasing: { min: 15, rel: 'a.png', before: (w) => { w.read = never; }, after: async (w) => { await cUntil(() => w.ready.length, 10000, 'кадр готов'); w.lease('h1', { max: 1, waitMs: 5000 }); } },
    'leased (аренды на доске нет)': { min: 15, rel: '@cg/a', before: (w, svc) => recipe(svc), after: async (w) => { const l = await lease(w); w.leases.delete(l.id); w.helpers.get('h1').leases.clear(); } },
    'leased (помощник только продлевает)': { min: 15, rel: 'a.png', after: async (w) => { const l = await lease(w); w.beat = () => w.results('h1', l.id, {}); }, mute: true },
    'leased (ответы ждут сверки)': {
      min: 15, rel: 'a.png', after: async (w, svc, rig) => {
        const l = await lease(w);
        w.leases.get(l.id).jobs.get(0).work.checking = never();
        await w.results('h1', l.id, { results: [{ n: 0, tags: rig.rawOf('a.png') }], took: 50 });
      },
    },
  };
  for (const [name, c] of Object.entries(cases)) {
    const rig = await helperRig(t, ['a.png', 'z.png']);
    rig.setOption('picture_speed', 'fast');
    const { svc } = rig;
    const w = svc.work;
    let clock = 0;
    w.clock = () => clock;
    w.diskMin = 0;
    const later = async (min) => { for (let i = 0; i < min; i++) { await w.beat?.(); clock += MIN; w.sweep(); } };
    w.touch('h1', { gpu: true, compose: true, composeMem: 1e9, kinds: ['embeds', 'tags', 'faces', 'compose'] });
    c.before?.(w, svc);
    const h = w.submit({ game: 'G', kind: 'tags', rel: c.rel, key: 'k' });
    const [work] = [...w.byFrame.values()][0];
    await c.after?.(w, svc, rig);
    await cUntil(() => (c.until ? c.until(work) : work.state === name.split(' ')[0]), 10000, name);
    warned.length = 0;
    w.sweep();
    await later(c.min);
    assert.deepStrictEqual([h.done, warned.length], [false, 0], `${name}: раньше срока не трогаем`);
    await later(1);
    assert.strictEqual(h.done, true, `${name}: ждёт вечно`);
    assert.deepStrictEqual(h.result, { server: true }, name);
    assert.strictEqual(warned.length, 1, `${name}: ${warned.join('\n')}`);
    assert.ok(warned[0].includes(`1 × tags, ${work.state === 'done' ? name.split(' ')[0] : ''}`), warned[0]);
    assert.strictEqual(/мин без него/.test(warned[0]), !!c.mute, warned[0]);
    assert.deepStrictEqual([w.byFrame.size, w.planning, w.preparing, w.queue.length, w.ready.length, w.readyBytes, [...w.composing.values()].includes(work), w.helpers.get('h1').leases.size], [0, 0, 0, 0, 0, 0, false, 0], name);
    if (c.mute) { assert.strictEqual(w.helping(), false); clock += 31 * MIN; }
    // Доска жива: следующий кадр идёт обычным путём, хотя прежнее ожидание так и не кончилось
    for (const k of ['target', 'read', 'beat']) delete w[k];
    svc.thumb = async (id, rel) => path.join(rig.root, 'thumbs', rel);
    const next = w.submit({ game: 'G', kind: 'tags', rel: 'z.png', key: 'z' });
    const l = await lease(w);
    await w.results('h1', l.id, { results: [{ n: 0, tags: rig.rawOf('z.png') }], took: 50 });
    assert.ok((await next.promise).value, `${name}: следующий кадр`);
  }
});

test('разбор не встаёт: страховка не отдаёт серверу то, что просто ждёт, — длинная очередь у медленного помощника, кадр за чужой живой склейкой; ответившего не отстраняет', async (t) => {
  const MIN = 60 * 1000;
  const files = Array.from({ length: 100 }, (_, i) => `${i}.png`);
  const rig = await helperRig(t, files);
  rig.setOption('picture_speed', 'fast');
  const { svc } = rig;
  const w = svc.work;
  let clock = 0;
  w.clock = () => clock;
  w.diskMin = 0;
  const warned = [];
  t.mock.method(console, 'warn', (m) => warned.push(m));
  const later = (min) => { for (let i = 0; i < min; i++) { w.sweep(); clock += MIN; } w.sweep(); };
  w.touch('h1', { gpu: true, compose: true, composeMem: 1e9, kinds: ['embeds', 'tags', 'faces', 'compose'] });
  // Кадр в минуту: последний ждёт сто минут, но очередь идёт
  const hs = files.map((rel) => w.submit({ game: 'G', kind: 'tags', rel, key: rel }));
  for (let i = 0; i < files.length; i++) {
    const l = await w.lease('h1', { max: 1, waitMs: 10000 });
    await w.results('h1', l.id, { results: [{ n: 0, tags: rig.rawOf(l.jobs[0].data.toString()) }], took: 50 });
    later(1);
  }
  const got = await Promise.all(hs.map((h) => h.promise));
  assert.deepStrictEqual([got.filter((r) => r.server).length, warned], [0, []], 'серверу не ушёл ни один');
  // Теги кадра склеивает помощник по медленной аренде (срок — её два TTL), векторы того же кадра ждут его замка: считать их раньше
  // хозяина сервер не должен
  svc.framePlan = async (id, rel) => ({ game: id, rel, out: `/нет/${rel}.webp`, thumb: `/нет/${rel}.t.webp`, screen: { w: 400, h: 300 }, crop: null, w: 400, h: 300, tw: 40, th: 30, max: 1e6, vkey: rel, gen: 0 });
  svc.frameSources = async () => ({ layers: [], sources: [], cost: 0 });
  w.helpers.get('h1').ms.frame = 5 * MIN;
  const tags = w.submit({ game: 'G', kind: 'tags', rel: '@cg/a', key: 'k' });
  await cUntil(() => w.ready.length === 1, 10000, 'рецепт готов');
  const slow = await w.lease('h1', { max: 1, waitMs: 5000 });
  const embeds = w.submit({ game: 'G', kind: 'embeds', rel: '@cg/a', key: 'k' });
  await cUntil(() => w.queue[0]?.after, 10000, 'векторы ждут склейку');
  later(25);
  assert.deepStrictEqual([tags.done, embeds.done, warned], [false, false, []]);
  await w.results('h1', slow.id, { results: [{ n: 0, tags: rig.rawOf('a') }] });
  assert.deepStrictEqual(await tags.promise, { server: true }, 'числа без кадра — серверу');
  await cUntil(() => w.ready.length === 1, 10000, 'замок снят — векторы готовятся');
  w.release([embeds]);
  // В аренде ответ на один кадр из двух: второй уходит серверу, но помощник отвечает — кадры ему дают и дальше
  const pair = ['0.png', '1.png'].map((rel) => w.submit({ game: 'G', kind: 'embeds', rel, key: rel }));
  await cUntil(() => w.ready.length === 2, 10000, 'пара готова');
  const l = await w.lease('h1', { max: 2, waitMs: 5000 });
  // Готовятся они разом, и первым в аренде бывает любой: отвечаем за 0.png, где бы он ни стоял
  await w.results('h1', l.id, { results: [{ n: l.jobs.find((j) => j.data.toString() === '0.png').n, embed: rig.embedOf('0.png') }], took: 50 });
  for (let i = 0; i < 40 && !pair[1].done; i++) { await w.results('h1', l.id, {}).catch(() => {}); later(1); }
  assert.ok((await pair[0].promise).value);
  assert.deepStrictEqual([await pair[1].promise, w.helping(), warned.length], [{ server: true }, true, 1]);
});

test('разбор не встаёт: один застрявший кадр — остальные ответы в файле до него, проход идёт дальше и кончается, кадр остаётся следующему проходу', async (t) => {
  const files = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png'];
  const rig = await helperRig(t, files);
  rig.setOption('picture_speed', 'fast');
  const { svc } = rig;
  const w = svc.work;
  let clock = 0;
  w.clock = () => clock;
  w.target = () => 3;   // окно меньше игры: застрявший кадр не должен закрывать его
  svc.passHoldMs = 20;
  svc.ownWaitMs = 1500;
  const warned = [];
  t.mock.method(console, 'warn', (m) => warned.push(m));
  const { thumb } = svc;
  svc.thumb = (id, rel) => (rel === 'a.png' ? new Promise(() => {}) : thumb(id, rel));
  w.touch('h1', { gpu: true });
  const stop = { done: false };
  const sim = helperSim(rig, 'h1', stop);
  let ended = false;
  const pass = svc.picturePass('G', 'tags').then(() => { ended = true; });
  const saved = async () => Object.keys((await rig.read(svc.tagsPath('G')).catch(() => ({ items: {} }))).items).map((k) => k.split('\n')[0]).sort();
  await cUntil(async () => (await saved()).length === 5, 20000, 'пять ответов в файле, пока первый кадр стоит');
  assert.deepStrictEqual([await saved(), ended], [files.slice(1), false]);
  // Срок доски вышел — кадр считает сервер; он тоже не смог — проход кончается без него
  w.sweep();
  clock += 16 * 60 * 1000;
  w.sweep();
  await cUntil(() => ended, 20000, 'проход кончился');
  await pass;
  assert.deepStrictEqual(await saved(), files.slice(1), 'кадр не записан как нечитаемый');
  assert.ok(warned.some((m) => /preparing, ждали миниатюры от сервера/.test(m)) && warned.some((m) => /a\.png \(теги\) не посчитан/.test(m)), warned.join('\n'));
  // Следующий проход доделывает его
  svc.thumb = thumb;
  await svc.picturePass('G', 'tags');
  assert.deepStrictEqual(await saved(), files);
  stop.done = true;
  await sim.run;
});

test('разбор не встаёт: пока проход стоит на кадре — отозванный ответ в файл не попадает, пересборка игры его отпускает и ничего не пишет, выключение пришедшего не теряет; кадр в счёте один раз', async (t) => {
  const files = ['a.png', 'b.png', 'c.png', 'd.png'];
  for (const [how, want, count] of [['recall', ['a.png', 'c.png', 'd.png'], 4], ['forget', null, 3], ['stop', ['b.png', 'c.png', 'd.png'], 3]]) {
    const rig = await helperRig(t, files);
    rig.setOption('picture_speed', 'fast');
    const { svc } = rig;
    svc.queuePictures = () => {};   // отозванное recall ставит в очередь сам: здесь только этот проход
    let free;
    const stands = new Promise((ok) => { free = ok; });
    const { thumb } = svc;
    svc.thumb = async (id, rel) => { if (rel === 'a.png') await stands; return thumb(id, rel); };
    svc.work.touch('h1', { gpu: true });
    const stop = { done: false };
    const sim = helperSim(rig, 'h1', stop);
    const progress = { game: 'G', done: 0, todo: new Map([['G', 4]]) };
    svc.pictureQueue = { tags: progress };
    let ended = false;
    svc.picturePass('G', 'tags', progress).then(() => { ended = true; });
    await cUntil(() => progress.done === 3, 20000, 'три ответа пришли, первый кадр стоит');
    if (how === 'recall') { await svc.recall([{ game: 'G', key: 'b.png\n5', kinds: 2 }]); free(); } else if (how === 'forget') await svc.forget('G');
    else svc.stopPictures();
    await cUntil(() => ended, 20000, `${how}: проход кончился`);
    const got = await rig.read(svc.tagsPath('G')).then((c) => Object.keys(c.items).map((k) => k.split('\n')[0]).sort(), () => null);
    assert.deepStrictEqual([got, progress.done], [want, count], how);
    free();
    stop.done = true;
    await sim.run;
  }
});

test('разбор не встаёт: распознавание — образец завис, его ответ не записан, следующий альбом распознан', async (t) => {
  const rig = await helperRig(t, ['a.png', 'b.png']);
  const { svc } = rig;
  svc.cached = async () => ({ albums: [{ kind: 'cg', files: ['a.png'] }, { kind: 'cg', files: ['b.png'] }] });
  svc.vision.score = async () => 0.1;
  svc.ownWaitMs = 2000;
  svc.frameTurns.maxMs = 300;   // «Тихо»: застрявший образец держит ход кадров, пока его не отнимут
  t.mock.method(console, 'warn', () => {});
  const { thumb } = svc;
  svc.thumb = (id, rel) => (rel === 'a.png' ? new Promise(() => {}) : thumb(id, rel));
  let ended = false;
  svc.visionPass('G', { stopped: false, done: 0 }).then(() => { ended = true; });
  await cUntil(() => ended, 20000, 'распознавание кончилось');
  assert.deepStrictEqual((await rig.read(svc.visionPath('G'))).scores, { 'b.png\n5': 0.1 });
});

test('разбор не встаёт: зависший кадр отдаёт ход следующему; пока качается модель, срок не идёт', async (t) => {
  const { FrameTurns, within, downloadModel } = require('../src/services/galleryModels.js');
  t.mock.method(console, 'warn', () => {});
  const turns = new FrameTurns();
  turns.maxMs = 100;
  turns.run(() => new Promise(() => {}));
  let next = null;
  turns.run(async () => { next = 7; });
  await cUntil(() => next === 7, 20000, 'следующий кадр вошёл');
  await cUntil(() => !turns.busy, 20000, 'ход свободен');
  // Скачивание идёт внутри хода: сотни мегабайт — не зависание
  let body;
  t.mock.method(global, 'fetch', async () => new Response(new ReadableStream({ start(c) { body = c; c.enqueue(new Uint8Array(4)); } })));
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'within-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const load = downloadModel({ name: 'within.bin', url: 'http://127.0.0.1/x', sha256: '0' }, path.join(dir, 'within.bin'));
  await cUntil(() => body, 20000, 'качается');
  let out = '';
  within(new Promise(() => {}), 40, () => 'срок').then((r) => { out = r; });
  await cSleep(400);
  assert.strictEqual(out, '', 'модель качается — ждём');
  body.close();
  await assert.rejects(load, /контрольная сумма/);
  await cUntil(() => out === 'срок', 20000, 'скачалась — срок пошёл');
});

test('сценарий помощника: лицо от помощника = своему прогону — tags, rating, luma; обрезка с explicit 0,17 не становится лицом', async (t) => {
  const rig = await wireRig(t);
  const h = await rig.add();
  const { P, tags, faces } = rig;
  const fr = Math.fround;
  // Свой прогон: детектор нашёл три рамки (одна мелкая), разметчик отвечает по обрезке
  const W = 640;
  const H = 480;
  const crops = [
    { kept: [3, fr(0.9), 5, fr(0.5), 12, fr(0.21)], rating: [fr(0.8), fr(0.1), fr(0.05), fr(0.04)], luma: 120 },
    { kept: [3, fr(0.7)], rating: [fr(0.6), fr(0.2), fr(0.1), fr(0.17)], luma: 90 },     // explicit 0,17: не лицо для «Кто есть кто»
    { kept: [4, fr(0.4)], rating: [fr(0.9), fr(0.1), fr(0.01), fr(0.01)], luma: 10 },    // чёрная обрезка: finishRows её отбросит
  ];
  let k = 0;
  const detector = { detect: async () => [[100, 100, 80, 90, 0.95], [10, 10, 30, 30, 0.9], [300, 200, 70, 70, 0.8], [400, 50, 60, 60, 0.7]] };
  const own = await faces.frameRows('x.png', W, H, { detector, tags: { tagRaw: async () => crops[k++] } });
  assert.strictEqual(own.rows.length, 3, 'мелкая рамка без обрезки');
  const ownList = faces.finishRows(own.rows, W, H, tags);
  assert.strictEqual(ownList.length, 2, 'тёмная обрезка отброшена');
  // По проводу: числа float32 в base64
  const wire = own.rows.map((r) => ({ box: r.box, tags: P.encodePairs(r.kept), rating: P.encodeFloats(r.rating), luma: r.luma }));
  rig.board.next = { id: 'F1', ttl: 30000, jobs: [{ n: 0, kinds: ['faces'], type: 'image', size: 1, sha256: 'x', w: W, h: H, data: Buffer.from('i') }] };
  await h.call('POST', '/api/helper/lease', { max: 1, kinds: ['faces'] });
  const v = rig.versions();
  const send = (faces_) => h.call('POST', '/api/helper/lease/F1/results', { versions: { ...v.models, prepCode: v.prepCode }, results: [{ n: 0, faces: faces_ }] });
  const ok = await send(wire);
  assert.strictEqual(ok.json.accepted, 1, JSON.stringify(ok.json));
  const got = rig.board.calls.filter(([m]) => m === 'results').pop()[3].results[0].faces;
  assert.deepStrictEqual(faces.finishRows(got, W, H, tags), ownList, 'строки файла лиц те же, что у своего прогона');
  // explicit 0,17 в рейтинге доехал, хотя тега с ним в парах нет: «Кто есть кто» такое лицо не возьмёт
  const { describe } = require('../src/services/peopleCg.js');
  const cg = { unpack: tags.unpack, names: tags.names, blocked: () => false };
  assert.strictEqual(ownList[1][6][3], 0.17);
  assert.strictEqual(describe(ownList[0], cg).ok, true);
  assert.strictEqual(describe(ownList[1], cg).ok, false, 'explicit ≥ 0,15 — лицо не берём');
  // Ответы, что не сходятся: лиц больше шести, рамка мельче MIN_FACE, рейтинг вне 0…1, luma не целое, рамка вне кадра
  const one = wire[0];
  const bad = [
    Array.from({ length: faces.FACES_PER_FRAME + 1 }, () => one),
    [{ ...one, box: [10, 10, 30, 30, 0.9] }],
    [{ ...one, rating: P.encodeFloats([2, 0, 0, 0]) }],
    [{ ...one, luma: 99.5 }],
    [{ ...one, luma: 300 }],
    [{ ...one, box: [W + 5, 10, 80, 80, 0.9] }],
    [{ ...one, rating: P.encodeFloats([0.1, 0.2, 0.3]) }],
  ];
  rig.board.calls.length = 0;
  for (const rows of bad) {
    rig.board.next = { id: 'F2', ttl: 30000, jobs: [{ n: 0, kinds: ['faces'], type: 'image', size: 1, sha256: 'x', w: W, h: H, data: Buffer.from('i') }] };
    await h.call('POST', '/api/helper/lease', { max: 1, kinds: ['faces'] });
    const res = await h.call('POST', '/api/helper/lease/F2/results', { versions: { ...v.models, prepCode: v.prepCode }, results: [{ n: 0, faces: rows }] });
    assert.deepStrictEqual(res.json.rejected.map((r) => r.reason), ['faces'], JSON.stringify(rows).slice(0, 80));
  }
  // Кадр без лиц — пустой список — настоящий ответ
  rig.board.next = { id: 'F3', ttl: 30000, jobs: [{ n: 0, kinds: ['faces'], type: 'image', size: 1, sha256: 'x', w: W, h: H, data: Buffer.from('i') }] };
  await h.call('POST', '/api/helper/lease', { max: 1, kinds: ['faces'] });
  const empty = await h.call('POST', '/api/helper/lease/F3/results', { versions: { ...v.models, prepCode: v.prepCode }, results: [{ n: 0, faces: [] }] });
  assert.deepStrictEqual([empty.json.accepted, empty.json.rejected], [1, []], 'пустой список лиц — настоящий ответ');
});

test('сценарий помощника: контрольные кадры — 3 промаха из 20 ставят на паузу; ответы помощника и их копии в контрольные не попадают; отзыв с пересчётом во время идущего прохода не возвращает отозванные ответы, копия в другой игре тоже снимается', async (t) => {
  const { Checker, sameTags, sameEmbed, sameFaces } = require('../src/services/helperCheck.js');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Допуски: видимые теги — не больше одного отличия, у общих |Δq| ≤ 2; косинус ≥ 0,98; лица — столько же и IoU ≥ 0,9
  const tg = require('../src/services/galleryTags.js');
  const tagsOf = (...pairs) => tg.pack(pairs.flat());
  assert.ok(sameTags(tagsOf([1, 200], [2, 120]), tagsOf([1, 202], [2, 118])));
  assert.ok(!sameTags(tagsOf([1, 200]), tagsOf([1, 203])), 'уверенность общего тега ушла на 3');
  assert.ok(sameTags(tagsOf([1, 200], [7, 100]), tagsOf([1, 200])), 'один видимый тег лишний — допустимо');
  assert.ok(!sameTags(tagsOf([1, 200], [7, 100], [8, 100]), tagsOf([1, 200])), 'два лишних — нет');
  const emb = (f) => Buffer.from(Int8Array.from({ length: 512 }, (_, i) => f(i))).toString('base64');
  assert.ok(sameEmbed(emb((i) => (i % 7) - 3), emb((i) => (i % 7) - 3 + (i === 5 ? 1 : 0))));
  assert.ok(!sameEmbed(emb((i) => (i % 7) - 3), emb((i) => 3 - (i % 7))));
  // Граница 0,98: честный расчёт другой видеокарты даёт ~0,985 (проходит), а другая картинка — заметно ниже (0,96 не проходит)
  const pair = (x, y) => emb((i) => (i === 0 ? x : i === 1 ? y : 0));
  assert.ok(sameEmbed(pair(100, 0), pair(98, 17)), 'косинус около 0,985 — тот же кадр');
  assert.ok(!sameEmbed(pair(100, 0), pair(96, 28)), 'косинус 0,96 — не тот же кадр');
  assert.ok(sameFaces([[100, 100, 80, 90, 0.9]], [[102, 101, 80, 90, 0.8]]));
  assert.ok(!sameFaces([[100, 100, 80, 90, 0.9]], [[100, 100, 80, 90, 0.9], [300, 300, 80, 90, 0.9]]), 'другое число лиц');
  assert.ok(!sameFaces([[100, 100, 80, 90, 0.9]], [[160, 100, 80, 90, 0.9]]), 'рамка сдвинулась — IoU мал');
  // Кого сверять: 8 на старте, 20 при другом ffmpeg; дальше редко
  const picks = (c, id, n, type = 'thumb') => Array.from({ length: n }, () => c.pick(id, type)).filter(Boolean).length;
  const never = { earlyRate: 0, earlyFaceRate: 0, rate: 0, faceRate: 0, gap: 1e9 };
  assert.strictEqual(picks(new Checker(never), 'h', 100), 8);
  const other = new Checker(never);
  other.setOther('h', true);
  assert.strictEqual(picks(other, 'h', 100), 20);
  // Частота растёт у новичка и падает потом: после стартовых 1 из 50 (лица 1 из 25) на тысячу кадров, дальше 1 из 200 (лица 1 из 100)
  const early = (rand, type) => picks(new Checker({ start: 0, gap: 1e9, rand: () => rand }), 'h', 10, type);
  assert.deepStrictEqual([early(0.019), early(0.021), early(0.039, 'image'), early(0.041, 'image')], [10, 0, 10, 0]);
  const late = (rand, type) => picks(new Checker({ start: 0, early: 0, gap: 1e9, rand: () => rand }), 'h', 10, type);
  assert.deepStrictEqual([late(0.0049), late(0.0051), late(0.0099, 'image'), late(0.0101, 'image')], [10, 0, 10, 0], 'после ранних кадров 1 из 200, лица 1 из 100');
  // Жребий не выпадает совсем — всё равно не реже, чем раз в gap кадров: помощник с мусором не проскочит тысячи кадров
  assert.strictEqual(picks(new Checker({ rand: () => 0.999 }), 'h', 2000), 8 + 4, 'старт и по одному на 400 принятых');
  // Три промаха именно из последних 20
  const win = new Checker();
  const seq = [false, false, ...Array(18).fill(true), false];
  assert.deepStrictEqual(seq.map((ok) => win.record('h', ok)).filter(Boolean), [], 'первый промах уже выпал из окна');
  assert.strictEqual(win.record('h', false), false, 'второй промах в окне (двадцать первый уже вышел)');
  assert.strictEqual(win.record('h', false), true, 'третий промах в окне');
  // Единственный выброс эталона: у CLIP он есть и у самого процессора (1 кадр из 200) — паузы из-за одного кадра нет
  const lone = new Checker();
  assert.ok(Array.from({ length: 200 }, (_, i) => lone.record('h', i !== 77)).every((paused) => !paused), 'один промах на 200 кадров — не пауза');

  // На доске: сервер сам считает ответ на принятый кадр; в файлах игр — ответы помощника и их копия, они в эталон не идут
  const frames = Array.from({ length: 22 }, (_, i) => `f${String(i).padStart(2, '0')}.png`);
  const rig = await helperRig(t, frames);
  const w = rig.svc.work;
  Object.assign(w.checks, { start: 100, rate: 0, faceRate: 0 });
  const wrong = { kept: [1, Math.fround(0.9), 2, Math.fround(0.9), 5, Math.fround(0.9)], rating: [0.1, 0.2, 0.3, 0.4].map(Math.fround), luma: 100 };
  const bad = new Set(['f02.png', 'f09.png', 'f15.png']);
  const poisoned = Object.fromEntries(frames.map((f) => [rig.svc.visionKey(f, 5, null), bad.has(f) ? rig.svc.tags.finish(wrong) : rig.svc.tags.finish(rig.rawOf(f))]));
  for (const g of ['G', 'G2']) {
    await fsp.mkdir(path.join(rig.root, '_media', g), { recursive: true });
    await fsp.writeFile(rig.svc.tagsPath(g), JSON.stringify({ model: rig.svc.tags.version, items: poisoned }));
  }
  const verdicts = [];
  const pauses = [];
  w.on('checked', (v) => verdicts.push(v));
  w.on('mismatch', (id) => pauses.push([id, verdicts.length]));
  w.touch('h1', { gpu: true });
  const asked = frames.map((rel) => w.submit({ game: 'G', kind: 'tags', rel, key: rig.svc.visionKey(rel, 5, null), layers: null }));
  let answered = 0;
  while (answered < frames.length) {
    const l = await w.lease('h1', { max: 64, waitMs: 2000 });
    if (!l) continue;
    await w.results('h1', l.id, { results: l.jobs.map((j) => ({ n: j.n, tags: bad.has(j.data.toString()) ? wrong : rig.rawOf(j.data.toString()) })), took: 50 });
    answered += l.jobs.length;
  }
  await Promise.all(asked.map((a) => a.promise));
  for (let i = 0; i < 200 && verdicts.length < frames.length; i++) await wait(10);
  assert.strictEqual(verdicts.length, 22, 'сверены все кадры (start 100)');
  assert.strictEqual(verdicts.filter((v) => !v.ok).length, 3, 'промахи — ровно у трёх испорченных ответов, а не у «эталонов» из файлов игр');
  assert.strictEqual(rig.calls.tag, 22, 'каждый эталон посчитан сервером заново');
  assert.strictEqual(pauses.length, 1, 'пауза одна, на третьем промахе');
  assert.ok(pauses[0][0] === 'h1' && verdicts.slice(0, pauses[0][1]).filter((v) => !v.ok).length === 3);

  // Отзыв с пересчётом во время прохода по игре G: G и её копия H имели те же ответы
  const fr = Array.from({ length: 7 }, (_, i) => `r${i}.png`);
  const two = await helperRig(t, fr);
  const tw = two.svc.work;
  Object.assign(tw.checks, { start: 0, rate: 0, faceRate: 0 });
  await fsp.mkdir(path.join(two.root, '_media', 'H'), { recursive: true });
  const keyOf = (f) => two.svc.visionKey(f, 5, null);
  const mine = (f) => two.svc.tags.finish(two.rawOf(f));
  const queued = [];
  two.svc.queuePictures = (ids, o) => queued.push([ids, o]);
  two.svc.pictureQueue = { tags: { game: 'G', ids: [] } };
  tw.touch('h1', { gpu: true });
  const pass = two.svc.picturePass('G', 'tags', { done: 0, todo: new Map() });
  for (let i = 0; i < 300 && tw.byFrame.size < fr.length; i++) await wait(10);
  assert.strictEqual(tw.byFrame.size, 7, 'все семь кадров на доске');
  // Копия игры появилась, пока G ждёт помощника: те же ответы
  await fsp.writeFile(two.svc.tagsPath('H'), JSON.stringify({ model: two.svc.tags.version, items: Object.fromEntries(fr.map((f) => [keyOf(f), mine(f)])) }));
  const l1 = await tw.lease('h1', { max: 4, waitMs: 3000 });
  await tw.results('h1', l1.id, { results: l1.jobs.map((j) => ({ n: j.n, tags: two.rawOf(j.data.toString()) })) });
  const first = l1.jobs.map((j) => j.data.toString());
  assert.strictEqual(first.length, 4);
  two.svc.feedMemo = new Map([['G', {}]]);
  two.svc.searchMemo = new Map([['G', {}]]);
  two.svc.holders = { tags: { model: 'x' } };
  const out = await two.svc.recall(first.map((f) => ({ key: keyOf(f), kinds: 2 })));
  assert.deepStrictEqual([two.svc.feedMemo.size, two.svc.searchMemo.size, two.svc.holders.tags], [0, 0, undefined], 'кэши ленты, поиска и copy-индекс сброшены');
  assert.deepStrictEqual(Object.keys((await two.read(two.svc.tagsPath('H'))).items).sort(), fr.slice(4).map(keyOf).sort(), 'копия в другой игре тоже снята');
  assert.ok(out.removed >= 4 && queued.some(([ids, o]) => ids.includes('G') && ids.includes('H') && o.first), 'игры поставлены вперёд');
  assert.ok(two.svc.recalled.tags.has(keyOf(first[0])) && two.svc.dropsOf('G', 'tags'), 'проход идёт: запись об отзыве ждёт его');
  assert.strictEqual(await two.svc.borrowed('G', 'tags', two.svc.tags.version, first[0], keyOf(first[0]), null), undefined, 'снятый ответ копией не берётся');
  // Помощник отвечает на остальное; проход пишет файл, и отозванных ответов в нём нет
  tw.touch('h2', { gpu: true });
  tw.dropHelper('h1');
  const l2 = await tw.lease('h2', { max: 4, waitMs: 3000 });
  await tw.results('h2', l2.id, { results: l2.jobs.map((j) => ({ n: j.n, tags: two.rawOf(j.data.toString()) })) });
  await pass;
  const g = await two.read(two.svc.tagsPath('G'));
  assert.deepStrictEqual(Object.keys(g.items).sort(), fr.slice(4).map(keyOf).sort(), 'проход не вернул отозванные ответы');
  assert.deepStrictEqual([two.svc.dropsOf('G', 'tags'), two.svc.recalled.tags.size, two.svc.drops.size], [null, 0, 0], 'проход закончил — записи сняты');
  // Нет прохода: файл правит сам отзыв
  two.svc.pictureQueue = null;
  const idle = await two.svc.recall([{ key: keyOf(fr[5]), kinds: 2 }]);
  assert.deepStrictEqual(Object.keys((await two.read(two.svc.tagsPath('G'))).items).sort(), [keyOf(fr[4]), keyOf(fr[6])].sort());
  assert.strictEqual(idle.games, 2);
  assert.strictEqual(two.svc.drops.size, 0);
});

test('сценарий помощника: ответы двух аренд разом и чужая открытая транзакция — все строки helper_work записаны, счёт кадров верный', async (t) => {
  const rig = await wireRig(t);
  const a = await rig.add();
  const n = async () => [(await rig.db.get('SELECT COUNT(*) AS n FROM helper_work')).n, (await rig.db.get('SELECT frames FROM analysis_helpers WHERE id = ?', [a.id])).frames];
  // Две пачки разом: раньше второй BEGIN падал на открытой транзакции первой, и её строки пропадали
  await Promise.all([
    rig.store.recordWork(a.id, [{ game: 'G', key: 'k1', kinds: 1 }, { game: 'G', key: 'k2', kinds: 2 }]),
    rig.store.recordWork(a.id, [{ game: 'H', key: 'k3', kinds: 4 }]),
  ]);
  assert.deepStrictEqual(await n(), [3, 3]);
  // Соединение одно на весь сервер: пока другая служба держит свою транзакцию, пачка пишется внутри неё, а не падает
  await rig.db.exec('BEGIN');
  await rig.store.recordWork(a.id, [{ game: 'H', key: 'k4', kinds: 1 }]);
  await rig.db.exec('COMMIT');
  assert.deepStrictEqual(await n(), [4, 4]);
  // Сбой посреди пачки не оставляет половину строк и не ломает следующую
  await assert.rejects(rig.store.recordWork(a.id, [{ game: 'H', key: 'k5', kinds: 1 }, { game: null, key: 'k6', kinds: 1 }]));
  await rig.store.recordWork(a.id, [{ game: 'H', key: 'k7', kinds: 2 }]);
  assert.deepStrictEqual(await n(), [5, 5]);
});

test('сценарий помощника: кнопка «Отозвать и пересчитать» — ключ отозван, ответы сняты по helper_work, строки стёрты; пауза по контрольным кадрам — «Ответы не сходятся»; другой ffmpeg — больше кадров на старте', async (t) => {
  const express = require('express');
  const rig = await wireRig(t);
  const a = await rig.add();
  const got = [];
  const admin = rig.createHelperRouter.createHelpersAdmin({ store: rig.store, recall: async (rows) => { got.push(rows); return { games: 1, removed: rows.length }; } });
  const app = express();
  app.use(express.json());
  app.use('/api/settings/helpers', admin);
  const srv = app.listen(0);
  await new Promise((ok) => srv.once('listening', ok));
  t.after(() => srv.close());
  const url = `http://127.0.0.1:${srv.address().port}/api/settings/helpers`;
  await rig.store.recordWork(a.id, [{ game: 'G', key: 'k1', kinds: 2 }, { game: 'H', key: 'k2', kinds: 5 }]);
  assert.strictEqual((await nativeFetch(`${url}/zzzzzzzz/recall`, { method: 'POST' })).status, 404);
  const r = await nativeFetch(`${url}/${a.id}/recall`, { method: 'POST' });
  assert.strictEqual(r.status, 200);
  await admin.recalling;
  assert.deepStrictEqual(got[0].map((x) => [x.key, x.kinds]).sort(), [['k1', 2], ['k2', 5]]);
  assert.strictEqual((await a.hello()).status, 401, 'ключ отозван');
  assert.strictEqual((await rig.db.get('SELECT COUNT(*) AS n FROM helper_work')).n, 0, 'строки helper_work стёрты');
  assert.strictEqual((await nativeFetch(`${url}/${a.id}/recall`, { method: 'POST' })).status, 404, 'второй раз — нет такого');
  assert.strictEqual((await rig.db.get('SELECT recall_pending AS p FROM analysis_helpers WHERE id = ?', [a.id])).p, 0, 'пометка снята, когда ответы сняты');
  // Сервер перезапустили посреди снятия: пометка в базе, ключ отозван, строки работы целы — повторный вызов и resume доделывают
  const c = await rig.add();
  await rig.store.recordWork(c.id, [{ game: 'G', key: 'k3', kinds: 1 }]);
  let fail = true;
  const again = [];
  const admin2 = rig.createHelperRouter.createHelpersAdmin({ store: rig.store, recall: async (rows) => { if (fail) throw new Error('перезапуск'); again.push(rows); return { games: 1, removed: rows.length }; } });
  const app2 = express();
  app2.use(express.json());
  app2.use('/api/settings/helpers', admin2);
  const srv2 = app2.listen(0);
  await new Promise((ok) => srv2.once('listening', ok));
  t.after(() => srv2.close());
  const url2 = `http://127.0.0.1:${srv2.address().port}/api/settings/helpers`;
  assert.strictEqual((await nativeFetch(`${url2}/${c.id}/recall`, { method: 'POST' })).status, 200);
  await admin2.recalling;
  assert.deepStrictEqual([(await c.hello()).status, (await rig.store.pendingRecalls())[0] === c.id, (await rig.db.get('SELECT COUNT(*) AS n FROM helper_work WHERE helper_id = ?', [c.id])).n], [401, true, 1], 'отозван, но ответы остались и пометка держится');
  fail = false;
  await admin2.resume();
  assert.deepStrictEqual([again.length, again[0].map((x) => x.key), await rig.store.pendingRecalls(), (await rig.db.get('SELECT COUNT(*) AS n FROM helper_work WHERE helper_id = ?', [c.id])).n], [1, ['k3'], [], 0], 'resume доделал отзыв');
  // Отозванный, но не досчитанный, повторного вызова не боится
  await rig.store.markRecall(c.id, true);
  assert.strictEqual((await nativeFetch(`${url2}/${c.id}/recall`, { method: 'POST' })).status, 200, 'повтор для недосчитанного разрешён');
  await admin2.recalling;
  assert.strictEqual((await nativeFetch(`${url2}/${c.id}/recall`, { method: 'POST' })).status, 404);
  // Пауза по контрольным кадрам
  const b = await rig.add('gpu');
  rig.board.emit('mismatch', b.id);
  for (let i = 0; i < 100 && !(await rig.store.list()).find((h) => h.id === b.id)?.paused; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.strictEqual((await rig.store.list()).find((h) => h.id === b.id).state, 'mismatch');
  // Причина в базе: свежая служба на той же базе (перезапуск) тоже показывает «Ответы не сходятся»
  const restarted = new (require('../src/services/helpers.js').HelperStore)();
  restarted.getDb = () => rig.db;
  assert.strictEqual((await restarted.list()).find((h) => h.id === b.id).state, 'mismatch', 'после перезапуска причина паузы осталась');
  assert.strictEqual((await b.hello()).status, 423, 'на паузе');
  await rig.store.setPaused(b.id, false);
  assert.strictEqual((await rig.store.list()).find((h) => h.id === b.id).state, 'online', 'пауза снята — причина забыта');
  // ffmpeg: свой — тот же, чужой или без сведений — больше кадров на старте
  const mine = await require('../src/helper/main.js').ffmpegInfo();
  await b.hello({ ffmpeg: mine });
  await b.hello({ ffmpeg: { ...mine, swscale: 'other' } });
  await b.hello({});
  const flags = rig.board.calls.filter(([m, id]) => m === 'touch' && id === b.id).map(([, , info]) => info.ffmpegOther);
  assert.deepStrictEqual(flags, mine.version ? [false, true, true] : [true, true, true]);
});

test('сценарий помощника: резервная копия без секрета ключа; после восстановления на новом сервере — «Ключ не восстановлен»', async (t) => {
  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const { stripSecrets } = require('../src/routes/backup.js');
  const { HelperStore } = require('../src/services/helpers.js');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'backup-helper-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'library.db');
  const db = await open({ filename: file, driver: sqlite3.Database });
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE analysis_helpers (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'cpu',
      created_at INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL DEFAULT 0, last_ip TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT '',
      app TEXT NOT NULL DEFAULT '', frames INTEGER NOT NULL DEFAULT 0, clock_skew INTEGER NOT NULL DEFAULT 0, tmpfs INTEGER NOT NULL DEFAULT 1,
      paused INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER NOT NULL DEFAULT 0, outside INTEGER NOT NULL DEFAULT 0,
      mismatch INTEGER NOT NULL DEFAULT 0, recall_pending INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE helper_work (helper_id TEXT NOT NULL, game TEXT NOT NULL, key TEXT NOT NULL, kinds INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, key))`);
  const store = new HelperStore();
  store.getDb = () => db;
  const { id, key } = await store.create({ name: 'Игровой ПК', kind: 'gpu' });
  const secret = key.split('.')[2];
  const sealed = (await db.get('SELECT secret FROM analysis_helpers')).secret;
  assert.ok(sealed.startsWith('enc1:'));
  await db.close();
  await stripSecrets(file);
  const bytes = await fsp.readFile(file);
  assert.strictEqual(bytes.includes(secret), false);
  assert.strictEqual(bytes.includes(sealed), false, 'и запечатанный секрет в копию не идёт — даже в свободных страницах');
  const copy = await open({ filename: file, driver: sqlite3.Database });
  t.after(() => copy.close());
  assert.deepStrictEqual({ ...(await copy.get('SELECT id, name, kind, secret FROM analysis_helpers')) }, { id, name: 'Игровой ПК', kind: 'gpu', secret: '' }, 'строка осталась, секрета нет');
  // На новом сервере строка из копии приходит без секрета: в списке «Ключ не восстановлен», ключом войти нельзя
  const fresh = new HelperStore();
  fresh.getDb = () => copy;
  assert.deepStrictEqual((await fresh.list()).map((h) => [h.id, h.state]), [[id, 'nokey']]);
  assert.strictEqual(await fresh.find(id), null);
  const renewed = await fresh.renew(id);
  assert.strictEqual((await fresh.find(id)).secretPlain, renewed.key.split('.')[2], '«Новая команда» возвращает ключ в строку');
  assert.deepStrictEqual((await fresh.list()).map((h) => h.state), ['never']);
  // Таблица входит в слияние при восстановлении, отозванные — нет
  const src = await fsp.readFile(path.join(API, 'src/routes/backup.js'), 'utf8');
  assert.match(src, /table: 'analysis_helpers', where: 'revoked_at = 0'/);
});

// Склейка кадров: общий построитель (services/sceneCompose.js) обязан давать ровно то, что строил прежний renderFrames. Ожидаемые
// строки сняты с прежнего кода (renderFrames на SAMPLES, spawn подменён); выходы названы out0…, входы in0…
test('склейка: общий построитель — те же строки фильтров и аргументы, что у прежнего renderFrames', () => {
  const sc = require('../src/services/sceneCompose.js');
  const { FFMPEG_ONE } = require('../src/services/galleryModels.js');
  const HEAD = [
    { ins: 2, filter: "color=c=black:s=816x624:d=1[f0b0];[0:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=0-0:y=0-0:format=auto[f0b1];[1:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l1];[f0b1][f0l1]overlay=x=120-0:y=40-0:format=auto[f0b2];[f0b2]split[f0o][f0t];[f0t]scale='min(360,iw)':-2[f0m]",
      outs: ["-map", "[f0m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out0", "-map", "[f0o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out1"] },
    { ins: 2, filter: "color=c=black:s=816x624:d=1[f0b0];[0:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=0-0:y=0-0:format=auto[f0b1];[1:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l1];[f0b1][f0l1]overlay=x=-30-0:y=12-0:format=auto[f0b2];[f0b2]crop=300:202:100:50[f0b3];[f0b3]split[f0o][f0t];[f0t]scale='min(360,iw)':-2[f0m]",
      outs: ["-map", "[f0m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out0", "-map", "[f0o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out1"] },
    { ins: 3, filter: "color=c=black:s=816x624:d=1[f0b0];[0:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=0-0:y=0-0:format=auto[f0b1];[1:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=0.504[f0l1];[f0b1][f0l1]overlay=x=0-0:y=0-0:format=auto[f0b2];[2:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=0.000[f0l2];[f0b2][f0l2]overlay=x=0-0:y=0-0:format=auto[f0b3]",
      outs: ["-map", "[f0b3]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out0"] },
    { ins: 1, filter: "color=c=black:s=816x624:d=1[f0b0];[0:v]format=rgba,scale=max(2\\,trunc(iw*150/200)*2):max(2\\,trunc(ih*50/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=408-w/2:y=312-h/2:format=auto[f0b1];[f0b1]split[f0o][f0t];[f0t]scale='min(360,iw)':-2[f0m]",
      outs: ["-map", "[f0m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out0", "-map", "[f0o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out1"] },
    { ins: 1, filter: "color=c=black:s=816x624:d=1[f0b0];[0:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=816-0:y=0-0:format=auto[f0b1];[f0b1]split[f0o][f0t];[f0t]scale='min(360,iw)':-2[f0m]",
      outs: ["-map", "[f0m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out0", "-map", "[f0o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out1"] },
    { ins: 1, filter: "[0:v]split=3[s0_0][s0_1][s0_2];color=c=black:s=816x624:d=1[f0b0];[s0_0]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=0-0:y=0-0:format=auto[f0b1];[s0_1]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l1];[f0b1][f0l1]overlay=x=10-0:y=0-0:format=auto[f0b2];[s0_2]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=0.784[f0l2];[f0b2][f0l2]overlay=x=0-0:y=10-0:format=auto[f0b3];[f0b3]split[f0o][f0t];[f0t]scale='min(360,iw)':-2[f0m]",
      outs: ["-map", "[f0m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out0", "-map", "[f0o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out1"] },
    { ins: 1, filter: "color=c=black:s=816x624:d=1[f0b0];[0:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=0-0:y=0-0:format=auto[f0b1]",
      outs: ["-map", "[f0b1]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out0"] },
    { ins: 9, filter: "[0:v]split=8[s0_0][s0_1][s0_2][s0_3][s0_4][s0_5][s0_6][s0_7];color=c=black:s=816x624:d=1[f0b0];[s0_0]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=0-0:y=0-0:format=auto[f0b1];[1:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l1];[f0b1][f0l1]overlay=x=0-0:y=0-0:format=auto[f0b2];[f0b2]split[f0o][f0t];[f0t]scale='min(360,iw)':-2[f0m];color=c=black:s=816x624:d=1[f1b0];[s0_1]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f1l0];[f1b0][f1l0]overlay=x=0-0:y=0-0:format=auto[f1b1];[2:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f1l1];[f1b1][f1l1]overlay=x=0-0:y=0-0:format=auto[f1b2];[f1b2]split[f1o][f1t];[f1t]scale='min(360,iw)':-2[f1m];color=c=black:s=816x624:d=1[f2b0];[s0_2]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f2l0];[f2b0][f2l0]overlay=x=0-0:y=0-0:format=auto[f2b1];[3:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f2l1];[f2b1][f2l1]overlay=x=0-0:y=0-0:format=auto[f2b2];[f2b2]split[f2o][f2t];[f2t]scale='min(360,iw)':-2[f2m];color=c=black:s=816x624:d=1[f3b0];[s0_3]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f3l0];[f3b0][f3l0]overlay=x=0-0:y=0-0:format=auto[f3b1];[4:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f3l1];[f3b1][f3l1]overlay=x=0-0:y=0-0:format=auto[f3b2];[f3b2]split[f3o][f3t];[f3t]scale='min(360,iw)':-2[f3m];color=c=black:s=816x624:d=1[f4b0];[s0_4]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f4l0];[f4b0][f4l0]overlay=x=0-0:y=0-0:format=auto[f4b1];[5:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f4l1];[f4b1][f4l1]overlay=x=0-0:y=0-0:format=auto[f4b2];[f4b2]split[f4o][f4t];[f4t]scale='min(360,iw)':-2[f4m];color=c=black:s=816x624:d=1[f5b0];[s0_5]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f5l0];[f5b0][f5l0]overlay=x=0-0:y=0-0:format=auto[f5b1];[6:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f5l1];[f5b1][f5l1]overlay=x=0-0:y=0-0:format=auto[f5b2];[f5b2]split[f5o][f5t];[f5t]scale='min(360,iw)':-2[f5m];color=c=black:s=816x624:d=1[f6b0];[s0_6]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f6l0];[f6b0][f6l0]overlay=x=0-0:y=0-0:format=auto[f6b1];[7:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f6l1];[f6b1][f6l1]overlay=x=0-0:y=0-0:format=auto[f6b2];[f6b2]split[f6o][f6t];[f6t]scale='min(360,iw)':-2[f6m];color=c=black:s=816x624:d=1[f7b0];[s0_7]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f7l0];[f7b0][f7l0]overlay=x=0-0:y=0-0:format=auto[f7b1];[8:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f7l1];[f7b1][f7l1]overlay=x=0-0:y=0-0:format=auto[f7b2];[f7b2]split[f7o][f7t];[f7t]scale='min(360,iw)':-2[f7m]",
      outs: ["-map", "[f0m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out0", "-map", "[f0o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out1", "-map", "[f1m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out2", "-map", "[f1o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out3", "-map", "[f2m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out4", "-map", "[f2o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out5", "-map", "[f3m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out6", "-map", "[f3o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out7", "-map", "[f4m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out8", "-map", "[f4o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out9", "-map", "[f5m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out10", "-map", "[f5o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out11", "-map", "[f6m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out12", "-map", "[f6o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out13", "-map", "[f7m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out14", "-map", "[f7o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out15"] },
    { ins: 2, filter: "[0:v]split=3[s0_0][s0_1][s0_2];[1:v]split=2[s1_0][s1_1];color=c=black:s=816x624:d=1[f0b0];[s0_0]format=rgba,scale=max(2\\,trunc(iw*1000/200)*2):max(2\\,trunc(ih*5/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=20000-0:y=-20000-0:format=auto[f0b1];[s1_0]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l1];[f0b1][f0l1]overlay=x=20000-0:y=0-0:format=auto[f0b2];[f0b2]split[f0o][f0t];[f0t]scale='min(360,iw)':-2[f0m];color=c=black:s=816x624:d=1[f1b0];[s0_1]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f1l0];[f1b0][f1l0]overlay=x=0-0:y=0-0:format=auto[f1b1];[s1_1]format=rgba,scale=max(2\\,trunc(iw*5/200)*2):max(2\\,trunc(ih*1000/200)*2),colorchannelmixer=aa=0.000[f1l1];[f1b1][f1l1]overlay=x=0-0:y=-20000-0:format=auto[f1b2];color=c=black:s=816x624:d=1[f2b0];[s0_2]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f2l0];[f2b0][f2l0]overlay=x=0-0:y=0-0:format=auto[f2b1];[f2b1]crop=20:100:0:0[f2b2]",
      outs: ["-map", "[f0m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out0", "-map", "[f0o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out1", "-map", "[f1b2]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out2", "-map", "[f2b2]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out3"] },
    // Огромный слой: видимая часть вырезается до масштаба (кадр сверен с кадром без вырезки — точки те же, sceneCompose.test.js)
    { ins: 3, filter: "color=c=black:s=816x624:d=1[f0b0];[0:v]format=rgba,crop=422:324:1494:994:exact=1,scale=844:648,colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=-13:y=-12:format=auto[f0b1];[1:v]format=rgba,scale=max(2\\,trunc(iw*300/200)*2):max(2\\,trunc(ih*300/200)*2),colorchannelmixer=aa=1.000[f0l1];[f0b1][f0l1]overlay=x=0-0:y=0-0:format=auto[f0b2];[f0b2]split[f0o][f0t];[f0t]scale='min(360,iw)':-2[f0m];color=c=black:s=816x624:d=1[f1b0];[2:v]format=rgba,crop=1040:800:740:1140:exact=1,scale=832:640,colorchannelmixer=aa=0.353[f1l0];[f1b0][f1l0]overlay=x=-8:y=-8:format=auto[f1b1]",
      outs: ["-map", "[f0m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out0", "-map", "[f0o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out1", "-map", "[f1b1]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out2"] },
    // Режимы наложения (кадр сверен с эталоном по формулам движка — там же)
    { ins: 3, filter: "[1:v]split=2[s1_0][s1_1];[2:v]split=2[s2_0][s2_1];color=c=black:s=816x624:d=1[f0b0];[0:v]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l0];[f0b0][f0l0]overlay=x=0-0:y=0-0:format=auto[f0b1];[s1_0]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=0.784[f0l1];color=c=black:s=816x624:d=1[f0c1];[f0c1][f0l1]overlay=x=5-0:y=0-0:format=auto,format=gbrp[f0m1];[f0b1]format=gbrp[f0d1];[f0d1][f0m1]blend=all_mode=addition,format=bgra[f0b2];[s2_0]format=rgba,scale=max(2\\,trunc(iw*150/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l2];color=c=white:s=816x624:d=1[f0c2];[f0c2][f0l2]overlay=x=408-w/2:y=312-h/2:format=auto,format=gbrp[f0m2];[f0b2]format=gbrp[f0d2];[f0d2][f0m2]blend=all_mode=multiply,format=bgra[f0b3];[s1_1]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l3];color=c=black:s=816x624:d=1[f0c3];[f0c3][f0l3]overlay=x=0-0:y=0-0:format=auto,format=gbrp[f0m3];[f0b3]format=gbrp[f0d3];[f0d3][f0m3]blend=all_mode=screen,format=bgra[f0b4];[s2_1]format=rgba,scale=max(2\\,trunc(iw*100/200)*2):max(2\\,trunc(ih*100/200)*2),colorchannelmixer=aa=1.000[f0l4];[f0b4][f0l4]overlay=x=0-0:y=0-0:format=auto[f0b5];[f0b5]split[f0o][f0t];[f0t]scale='min(360,iw)':-2[f0m]",
      outs: ["-map", "[f0m]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70", "-f", "webp", "out0", "-map", "[f0o]", "-frames:v", "1", "-c:v", "libwebp", "-quality", "85", "-compression_level", "0", "-f", "webp", "out1"] },
  ];
  assert.strictEqual(sc.SAMPLES.length, HEAD.length);
  sc.SAMPLES.forEach((s, i) => {
    const g = sc.graph(s.jobs, s.screen, s.inputOf ? new Map(s.inputOf) : null);
    const inputs = g.keys.flatMap((k, j) => ['-i', `in${j}`]);
    const args = sc.argv(inputs, g, g.outs.map((o, k) => `out${k}`));
    const at = args.indexOf('-filter_complex');
    assert.deepStrictEqual(args.slice(0, 3), ['-v', 'error', '-y']);
    assert.deepStrictEqual(args.slice(3, 3 + FFMPEG_ONE.length), FFMPEG_ONE);
    assert.strictEqual(inputs.length / 2, HEAD[i].ins, `набор ${i}: число входов`);
    assert.strictEqual(args[at + 1], HEAD[i].filter, `набор ${i}: строка фильтров`);
    assert.deepStrictEqual(args.slice(at + 2), HEAD[i].outs, `набор ${i}: выходы`);
  });
  // Размеры: окно врезки чётное и в пределах экрана; миниатюра — ширина до 360, высота чётная
  assert.deepStrictEqual(sc.frameSize([{ crop: [100, 50, 301, 203] }], { w: 816, h: 624 }), { w: 300, h: 202 });
  assert.deepStrictEqual(sc.frameSize([{ crop: [800, 0, 100, 100] }], { w: 816, h: 624 }), { w: 16, h: 100 }, 'окно за краем экрана обрезается по экрану');
  assert.deepStrictEqual(sc.frameSize([{ crop: [810, 0, 100, 100] }], { w: 816, h: 624 }), { w: 816, h: 624 }, 'меньше 16 точек — кадр целиком');
  assert.deepStrictEqual(sc.thumbSize(816, 624), { w: 360, h: 276 });
  assert.deepStrictEqual(sc.thumbSize(200, 101), { w: 200, h: 102 });
  assert.strictEqual(sc.THUMB_WIDTH, 360);
});

test('склейка: кадр сервера — простой VP8 нужного размера, миниатюра по thumbSize; CODE не меняется от комментария в graph', async (t) => {
  const { spawnSync } = require('child_process');
  const sc = require('../src/services/sceneCompose.js');
  const { GalleryService } = require('../src/services/gallery.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'compose-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const ff = (...args) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]); assert.strictEqual(r.status, 0, String(r.stderr)); };
  const png = path.join(root, 'in.png');
  ff('-f', 'lavfi', '-i', 'color=c=red:s=816x624', '-frames:v', '1', png);
  const data = await fsp.readFile(png);
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  svc.image = async () => ({ data, type: 'image/png' });
  // Имя склеенного кадра — от слоёв и экрана, как в прежних версиях: другое имя осиротило бы все кадры, уже склеенные у людей
  assert.strictEqual(path.basename(svc.frameOut('G', [{ rel: 'img/pictures/a.png', x: 10, y: 20 }], { w: 816, h: 624 })), '39348c114f621245c411c8f2.webp');
  const screen = { w: 816, h: 624 };
  const cases = [
    { layers: [{ rel: 'a.png', x: 10, y: 20, zx: 50, zy: 50 }, { rel: 'a.png', op: 128, o: 1, x: 400, y: 300 }] },
    { layers: [{ rel: 'a.png', crop: [100, 50, 301, 203] }] },
  ];
  for (const [i, c] of cases.entries()) {
    const out = path.join(root, `f${i}.webp`), thumb = path.join(root, `t${i}.webp`);
    await svc.renderFrames('G', [{ out, layers: c.layers, thumb }], screen);
    const size = sc.frameSize(c.layers, screen);
    assert.strictEqual(sc.checkWebp(await fsp.readFile(out), size), '', `кадр ${i}`);
    assert.strictEqual(sc.checkWebp(await fsp.readFile(thumb), sc.thumbSize(size.w, size.h)), '', `миниатюра ${i}`);
  }
  // Файл, который простым VP8 не является, проверка отклоняет
  const good = await fsp.readFile(path.join(root, 'f0.webp'));
  const lossless = path.join(root, 'l.webp');
  ff('-i', png, '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '1', lossless);
  assert.match(sc.checkWebp(await fsp.readFile(lossless), { w: 816, h: 624 }), /VP8/);
  assert.ok(sc.checkWebp(Buffer.concat([good, Buffer.from('xx')]), { w: 816, h: 624 }), 'хвост после RIFF');
  assert.ok(sc.checkWebp(good.subarray(0, good.length - 2), { w: 816, h: 624 }), 'обрезан');
  assert.ok(sc.checkWebp(good, { w: 815, h: 624 }), 'не та ширина');
  assert.ok(sc.checkWebp(good, { w: 816, h: 624, max: 100 }), 'больше предела');
  assert.ok(sc.checkWebp(Buffer.from('RIFF....WEBPVP8X'), { w: 1, h: 1 }));
  // CODE считается по строкам, которые строит граф, а не по тексту модуля: комментарий в graph его не меняет, а другая строка — меняет
  const Module = require('module');
  const file = require.resolve('../src/services/sceneCompose.js');
  const load = (edit) => { const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file)); m._compile(edit(require('fs').readFileSync(file, 'utf8')), file); return m.exports.CODE; };
  assert.strictEqual(load((s) => s), sc.CODE);
  assert.strictEqual(load((s) => s.replace('const outs = [];', '// комментарий\n    const outs = [];')), sc.CODE, 'комментарий');
  assert.notStrictEqual(load((s) => s.replace('colorchannelmixer=aa=', 'colorchannelmixer=ab=')), sc.CODE, 'другая строка фильтра');
  assert.match(sc.CODE, /^[0-9a-f]{16}$/);
});

// --- Склейка кадров на помощнике: доска, провод и поддельный помощник (services/pictureWork.js, routes/helper.js) ---
// Игра G: экран 400×300, слои — настоящие PNG из ffmpeg. Помощник — в процессе: берёт аренду, склеивает кадр настоящим ffmpeg через
// sceneCompose (тем же кодом, что настоящий помощник) и шлёт кадр и числа так же, как он. Ожидания — с пределом (cUntil)
const cSleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cUntil(fn, ms = 20000, what = 'условие') {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) assert.fail(`не дождались: ${what}`);
    await cSleep(25);
  }
}
const cFfmpeg = (...args) => {
  const r = require('child_process').spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  assert.strictEqual(r.status, 0, String(r.stderr));
};
// Картинки слоёв делаем один раз на запуск: тест копирует их в свою игру
async function composeKit(noise = false) {
  if (!composeKit.dir) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'compose-kit-'));
    process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
    ['testsrc', 'testsrc2', 'smptebars', 'rgbtestsrc'].forEach((src, i) => cFfmpeg('-f', 'lavfi', '-i', `${src}=size=400x300:rate=1`, '-frames:v', '1', path.join(dir, `bg${i}.png`)));
    [0, 1, 2].forEach((i) => cFfmpeg('-f', 'lavfi', '-i', `testsrc2=size=${120 + 10 * i}x90:rate=1`, '-vf', 'format=rgba,colorchannelmixer=aa=0.8', '-frames:v', '1', path.join(dir, `spr${i}.png`)));
    composeKit.dir = dir;
  }
  // Шум 3200×3200 — PNG ~15 МБ: для проверки предела байт аренды
  if (noise && !composeKit.noise) {
    // Вторая — негатив первой: у random() одно начальное состояние, и с другими номерами шум вышел бы тот же
    for (const i of [0, 1]) cFfmpeg('-f', 'lavfi', '-i', `nullsrc=s=3200x3200,geq=r=${i ? '255-' : ''}random(1)*255:g=${i ? '255-' : ''}random(2)*255:b=${i ? '255-' : ''}random(3)*255`, '-frames:v', '1', path.join(composeKit.dir, `noise${i}.png`));
    composeKit.noise = true;
  }
  return composeKit.dir;
}

// Игра с кадрами @cg: frames сцен по два слоя (основа и фигура), у второй — обрезка, у третьей — прозрачность; dup — последняя сцена с теми
// же слоями, что у первой; big — две сцены на основе-шуме. Ответы моделей — по байтам миниатюры: у помощника и у сервера на тех же байтах
// выходят те же числа
async function composeRig(t, { frames = 6, dup = false, big = 0 } = {}) {
  if (require('child_process').spawnSync('ffmpeg', ['-version']).status !== 0) { t.skip('нет ffmpeg'); return null; }
  const { GalleryService } = require('../src/services/gallery.js');
  const { GalleryVision } = require('../src/services/galleryVision.js');
  const { GalleryTags } = require('../src/services/galleryTags.js');
  const { setOption } = require('../src/utils/options.js');
  const kit = await composeKit(big > 0);
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'compose-rig-'));
  t.after(() => { setOption('picture_analysis', null); setOption('picture_speed', null); return fsp.rm(root, { recursive: true, force: true }); });
  setOption('picture_analysis', true);
  const game = path.join(root, 'G');
  const pics = path.join(game, 'img', 'pictures');
  await fsp.mkdir(pics, { recursive: true });
  await fsp.mkdir(path.join(root, '_media', 'G'), { recursive: true });
  const layerFiles = await fsp.readdir(kit);
  for (const f of layerFiles) await fsp.copyFile(path.join(kit, f), path.join(pics, f));
  const L = (name, extra = {}) => ({ rel: `img/pictures/${name}.png`, ...extra });
  const hid = (i) => require('crypto').createHash('sha1').update(`scene${i}`).digest('hex').slice(0, 20);
  const scenes = {};
  const rels = [];
  for (let i = 0; i < frames + big; i++) {
    let layers;
    if (i >= frames) layers = [L(`noise${i - frames}`)];
    else if (dup && i === frames - 1) layers = JSON.parse(JSON.stringify(scenes[hid(0)]));
    else layers = [L(`bg${i % 4}`, i === 1 ? { crop: [10, 10, 201, 151] } : {}), L(`spr${i % 3}`, { x: 20 + i * 10, y: 30, op: i === 2 ? 128 : 220, ...(i === 3 ? { b: 2 } : {}) })];
    scenes[hid(i)] = layers;
    rels.push(`@cg/${hid(i)}`);
  }
  const albums = [];
  for (let i = 0; i < rels.length; i += 2) albums.push({ kind: 'cg', key: `a${i / 2}`, files: rels.slice(i, i + 2) });
  const index = { screen: { w: 400, h: 300 }, albums };
  const known = new Set([...rels, ...layerFiles.map((f) => `img/pictures/${f}`)]);
  const svc = new GalleryService();
  svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
  const seedOf = (buf) => require('crypto').createHash('sha256').update(buf).digest().readUInt32LE(0);
  const embedOf = (buf) => Float32Array.from({ length: 512 }, (_, i) => Math.fround(Math.sin(seedOf(buf) * (i + 1)) * 0.1 + (i === seedOf(buf) % 512 ? 1 : 0)));
  const rawOf = (buf) => ({ kept: [0, Math.fround(0.5 + (seedOf(buf) % 40) / 100), 3, Math.fround(0.5), 4, Math.fround(0.31)], rating: [0.1, 0.2, 0.3, 0.4].map(Math.fround), luma: 100 });
  const calls = { embed: 0, tag: 0 };
  const vis = new GalleryVision();
  Object.defineProperty(vis, 'available', { value: true });
  vis.embedOf = async (file) => { calls.embed++; return embedOf(await fsp.readFile(file)); };
  const tg = new GalleryTags();
  Object.defineProperty(tg, 'available', { value: true });
  tg.names = ['a', 'b', 'c', 'd', 'e', 'f'];
  tg.tagRaw = async (file) => { calls.tag++; return rawOf(await fsp.readFile(file)); };
  svc.vision = vis;
  svc.tags = tg;
  Object.assign(svc.work.checks, { start: 0, other: 0, early: 0, rate: 0, faceRate: 0, earlyRate: 0, earlyFaceRate: 0 });
  svc.cached = async () => index;
  svc.resolve = async (id, rel) => (known.has(rel) ? { root: game, file: path.join(game, rel) } : null);
  svc.contentRoot = async () => game;
  svc.build = () => ({ promise: Promise.resolve() });
  svc.scenesOf = async () => scenes;
  svc.work.diskMin = 0;
  const spy = { renderFrames: 0, renderOwn: 0 };
  for (const name of Object.keys(spy)) { const orig = svc[name].bind(svc); svc[name] = (...a) => { spy[name]++; return orig(...a); }; }
  const sc = require('../src/services/sceneCompose.js');
  const ffinfo = await require('../src/helper/main.js').ffmpegInfo();
  return { svc, root, game, pics, rels, scenes, index, calls, spy, embedOf, rawOf, setOption, sc, ffinfo, work: svc.work, plan: (rel) => svc.framePlan('G', rel), hid };
}

// Поддельный помощник: аренды у доски напрямую или (wire) через маршруты — настоящий протокол. Склейка — настоящим ffmpeg
// через sceneCompose, как у настоящего помощника. tweak — как испортить склейку, comp — свои флаги кодирования
function composeHelper(rig, id, { memMb = 1500, tweak = null, comp = null, code = null, ffmpeg = null, arch = process.arch } = {}) {
  const { work, sc } = rig;
  const caps = () => ({ compose: { v: 1, code: code || sc.CODE, slots: 2, cacheMb: 64, memMb }, ffmpeg: ffmpeg || rig.ffinfo, arch });
  const h = {
    id, cache: new Map(), claimed: new Set(), log: { leases: [], blobs: [], uploads: [], sizes: [] }, caps, tweak, comp,
    gate: () => work.composeGate(id, caps(), rig.ffinfo),
    // Склейка по рецепту задания: слои с sha256 → байты из кэша, граф и аргументы — общий построитель
    async compose(job) {
      const c = job.compose;
      const dir = await fsp.mkdtemp(path.join(rig.root, 'helper-'));
      const layers = c.layers.map(sc.unwire);
      if (c.crop) layers[0].crop = c.crop;
      h.tweak?.(layers, job);
      const g = sc.graph([{ thumb: true, layers }], c.screen);
      const inputs = g.keys.flatMap((k) => { const f = path.join(dir, `${k}.src`); fs.writeFileSync(f, h.cache.get(k)); return ['-i', f]; });
      const files = g.outs.map((o) => path.join(dir, `${o.kind}.webp`));
      let args = sc.argv(inputs, g, files);
      if (h.comp) args = h.comp(args);
      const r = require('child_process').spawnSync('ffmpeg', args);
      assert.strictEqual(r.status, 0, String(r.stderr));
      const out = { frame: fs.readFileSync(files[g.outs.findIndex((o) => o.kind === 'frame')]), thumb: fs.readFileSync(files[g.outs.findIndex((o) => o.kind === 'thumb')]) };
      await fsp.rm(dir, { recursive: true, force: true });
      return out;
    },
    numbers(job, thumb) {
      return { n: job.n, ...(job.kinds.includes('embeds') ? { embed: rig.embedOf(thumb) } : {}), ...(job.kinds.includes('tags') ? { tags: rig.rawOf(thumb) } : {}) };
    },
    // Принять аренду: блобы в кэш (sha256 сверен), задания — кадр и числа. only — какие задания обрабатывать (по умолчанию все);
    // upload — как отдать кадр (прямо в доску); hooks: skip (не отдавать), answer (свои результаты)
    async handle(l, { upload = null, hooks = {} } = {}) {
      h.log.leases.push(l);
      for (const b of l.blobs || []) {
        assert.strictEqual(sha256Hex(b.data), b.sha256, 'блоб сверяется по шапке');
        h.cache.set(b.sha256, b.data);
        h.claimed.add(b.sha256);
        h.log.blobs.push(b.sha256);
      }
      const results = [];
      for (const job of l.jobs) {
        if (job.type !== 'frame') { results.push(h.numbers(job, job.data)); continue; }
        const missing = job.compose.layers.find((x) => !h.cache.has(x.s));
        if (missing || hooks.lost?.(job)) { results.push({ n: job.n, error: 'source' }); continue; }
        const made = await h.compose(job);
        h.log.sizes.push([made.frame.length, made.thumb.length]);
        let up;
        if (!hooks.skip?.(job)) up = await (upload ? upload(job, made) : work.frameUpload(id, l.id, job.n, made));
        h.log.uploads.push({ n: job.n, up });
        if (job.kinds.length) results.push(h.numbers(job, made.thumb));
      }
      return results;
    },
    // Одна аренда: have — то, что кэш помощника называет, claimed — что он заявляет (источник «забыт», но назван)
    async step({ max = 8, waitMs = 100, ...o } = {}) {
      const l = await work.lease(id, { max, waitMs, have: new Set([...h.claimed].map((s) => s.slice(0, 16))) });
      if (!l) return null;
      const results = await h.handle(l, o);
      await work.results(id, l.id, { results, took: 100 });
      return l;
    },
    async run(stop, o = {}) { while (!stop.done) await h.step(o); },
  };
  return h;
}
const sha256Hex = (b) => require('crypto').createHash('sha256').update(b).digest('hex');
// Проход по тегам с помощником и без него: файл ответов игры
const tagItems = async (svc) => JSON.parse(await fsp.readFile(svc.tagsPath('G'), 'utf8')).items;

test('склейка: кадр разбора без миниатюры уходит помощнику рецептом — файлы на путях сервера, числа как у своего прогона, сервер не склеивал, сверок min(8, n); повтор слоёв — одна склейка', async (t) => {
  const own = await composeRig(t, { frames: 6, dup: true });
  if (!own) return;
  await own.svc.picturePass('G', 'tags');
  assert.strictEqual(own.spy.renderFrames > 0, true, 'без помощника склеивает сервер');
  const want = await tagItems(own.svc);
  assert.strictEqual(Object.keys(want).length, 6);

  const rig = await composeRig(t, { frames: 6, dup: true });
  const { svc, work } = rig;
  const helper = composeHelper(rig, 'h1');
  assert.deepStrictEqual(helper.gate(), { on: true, other: false });
  const accepted = [];
  work.on('accepted', (e) => accepted.push(...e.rows));
  const stop = { done: false };
  const run = helper.run(stop);
  await svc.picturePass('G', 'tags');
  stop.done = true;
  await run;
  // 6 кадров, у двух одни и те же слои: склеек у помощника пять
  const uploads = helper.log.uploads;
  assert.strictEqual(uploads.length, 5, `склеек помощника: ${uploads.length}`);
  assert.ok(uploads.every((u) => u.up.ok && !u.up.late));
  await cUntil(() => rig.spy.renderOwn >= 5 && !work.composing.size, 20000, 'сверки кончились');
  assert.strictEqual(rig.spy.renderFrames, 0, 'на пути доски renderFrames не звали');
  assert.strictEqual(rig.spy.renderOwn, Math.min(8, uploads.length), 'контрольных склеек столько, сколько кадров, пока их меньше 8');
  // Файлы — на путях сервера; кадры совпадают побайтно с теми, что склеил сервер у «своего» прогона
  for (const rel of rig.rels) {
    const plan = await rig.plan(rel);
    const theirs = await fsp.readFile(plan.thumb);
    assert.ok(theirs.length > 0, `миниатюра ${rel}`);
    const mine = await own.plan(rel);
    assert.deepStrictEqual(await fsp.readFile(plan.out), await fsp.readFile(mine.out), `кадр ${rel}`);
    assert.deepStrictEqual(theirs, await fsp.readFile(mine.thumb), `миниатюра ${rel}`);
  }
  assert.deepStrictEqual(await tagItems(svc), want, 'числа — те же, что у прогона сервера');
  assert.strictEqual(rig.calls.tag, 0, 'пока помощник на связи, сервер моделей не гоняет');
  // Строки «кто склеил»: по кадру с битом 8 и ключом из имён файлов и ключа распознавания
  const framed = accepted.filter((r) => r.kinds === 8);
  assert.strictEqual(framed.length, 5);
  const p0 = await rig.plan(rig.rels[0]);
  assert.ok(framed.some((r) => r.key === `@frame\n${path.basename(p0.out, '.webp')}\n${path.basename(p0.thumb, '.webp')}\n${p0.vkey}`));
  assert.ok(await fsp.readdir(path.join(rig.root, '_media', '.helper-up')).then((l) => l.length === 0), 'временных файлов не осталось');
});

test('склейка: старый помощник — hello и аренда без caps побайтно прежние; задания frame и блобов нет; composeAhead отдаёт работу серверу и ничего не висит', async (t) => {
  const rig = await composeRig(t, { frames: 4 });
  if (!rig) return;
  const wire = await wireRig(t, { work: rig.work });
  const a = await wire.add();
  const hello = await a.hello();
  assert.strictEqual(hello.status, 200);
  const j = hello.json;
  assert.deepStrictEqual(Object.keys(j), ['name', 'kinds', 'lease', 'models', 'now']);
  assert.deepStrictEqual(j.kinds, ['embeds', 'tags', 'faces']);
  assert.strictEqual(hello.buf.toString('utf8'), JSON.stringify({ name: j.name, kinds: ['embeds', 'tags', 'faces'], lease: { max: 64, ttl: 30000 }, models: j.models, now: j.now }), 'ответ hello — тот же байт в байт');
  // Кадр @cg, на связи только старый помощник: рецепта нет, готовит сервер, в аренде обычная миниатюра
  assert.strictEqual(rig.work.helping('compose'), false);
  const h = rig.work.submit({ game: 'G', kind: 'tags', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)] });
  const res = await a.call('POST', '/api/helper/lease', { max: 1, kinds: ['embeds', 'tags', 'faces'], waitMs: 5000 });
  assert.strictEqual(res.status, 200, res.buf.toString());
  const len = res.buf.readUInt32LE(0);
  const head = res.buf.subarray(4, 4 + len).toString('utf8');
  const parsed = JSON.parse(head);
  assert.deepStrictEqual(Object.keys(parsed), ['lease', 'ttl', 'jobs']);
  assert.deepStrictEqual(parsed.jobs.map((x) => [x.type, x.kinds]), [['thumb', ['tags']]]);
  assert.strictEqual(head, JSON.stringify({ lease: parsed.lease, ttl: parsed.ttl, jobs: parsed.jobs }), 'шапка без новых полей');
  assert.strictEqual(res.buf.length, 4 + len + 4 + parsed.jobs[0].size, 'после входа ничего нет — блобов нет');
  assert.strictEqual(rig.spy.renderFrames, 1, 'миниатюру сделал сервер');
  assert.strictEqual(rig.work.composing.size, 0);
  // composeAhead без помощника со склейкой — всё серверу сразу, на доску ничего не встаёт
  const left = await Promise.race([rig.svc.composeAhead('G', rig.rels.slice(1), 'thumb'), cSleep(3000).then(() => 'завис')]);
  assert.deepStrictEqual(left, rig.rels.slice(1));
  assert.strictEqual([...rig.work.byFrame.keys()].filter((k) => k.endsWith('k0')).length, 1, 'на доске только кадр тегов');
  rig.work.release([h]);
});

test('склейка: ворота — другой CODE: on:false/code, аренды с миниатюрами идут, 409 нет; другой swscale — ffmpeg; другая версия ffmpeg или arch — включена, сверок 20', async (t) => {
  const rig = await composeRig(t, { frames: 4 });
  if (!rig) return;
  const wire = await wireRig(t, { work: rig.work });
  const capsOf = (extra = {}) => ({ compose: { v: 1, code: rig.sc.CODE, slots: 2, cacheMb: 64, memMb: 1500 }, ffmpeg: rig.ffinfo, arch: process.arch, ...extra });
  const hello = (a, caps) => a.hello({ caps: { compose: caps.compose }, ffmpeg: caps.ffmpeg, arch: caps.arch });
  // Другой код склейки
  const a = await wire.add();
  const r1 = await hello(a, capsOf({ compose: { v: 1, code: 'deadbeef00000000', memMb: 1500 } }));
  assert.deepStrictEqual([r1.status, r1.json.compose, r1.json.kinds], [200, { on: false, reason: 'code' }, ['embeds', 'tags', 'faces']]);
  // Аренда с теми же caps: миниатюра идёт, ни 409, ни остановки моделей
  const h = rig.work.submit({ game: 'G', kind: 'tags', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)] });
  const l1 = await a.call('POST', '/api/helper/lease', { max: 1, kinds: ['embeds', 'tags', 'faces', 'compose'], waitMs: 5000, caps: capsOf({ compose: { v: 1, code: 'deadbeef00000000', memMb: 1500 } }), have: '' });
  assert.strictEqual(l1.status, 200, l1.buf.toString());
  const head = JSON.parse(l1.buf.subarray(4, 4 + l1.buf.readUInt32LE(0)).toString('utf8'));
  assert.deepStrictEqual(head.jobs.map((x) => x.type), ['thumb']);
  assert.deepStrictEqual(rig.work.helpers.get(a.id).compose, false);
  rig.work.release([h]);
  // Другие swscale — ffmpeg
  const b = await wire.add();
  const r2 = await hello(b, capsOf({ ffmpeg: { ...rig.ffinfo, swscale: 'libswscale   1.  1.100' } }));
  assert.deepStrictEqual(r2.json.compose, { on: false, reason: 'ffmpeg' });
  const list = await wire.store.list();
  assert.deepStrictEqual(list.find((x) => x.id === b.id).compose, { on: false, reason: 'ffmpeg' }, 'состояние видно в списке «Настроек»');
  // Всё совпало: склейка включена, виды с compose, сверок 8
  const c = await wire.add();
  const r3 = await hello(c, capsOf());
  assert.deepStrictEqual([r3.json.compose, r3.json.kinds], [{ on: true, maxBody: 17825800 }, ['embeds', 'tags', 'faces', 'compose']]);
  const checker = rig.work.composeChecks;
  checker.rand = () => 0.999;
  const picks = (id) => Array.from({ length: 30 }, () => checker.pick(id, 'thumb')).filter(Boolean).length;
  assert.strictEqual(picks(c.id), 8, 'стартовых сверок 8');
  // Другая только строка версии ffmpeg — включена, сверок 20; то же для другой архитектуры
  const d = await wire.add();
  const r4 = await hello(d, capsOf({ ffmpeg: { ...rig.ffinfo, version: 'ffmpeg version 9.9.9 Copyright' } }));
  assert.deepStrictEqual([r4.json.compose.on, rig.work.helpers.get(d.id).compose], [true, true]);
  assert.strictEqual(picks(d.id), 20, 'сверок 20');
  const e = await wire.add();
  const r5 = await hello(e, capsOf({ arch: process.arch === 'arm64' ? 'x64' : 'arm64' }));
  assert.strictEqual(r5.json.compose.on, true);
  assert.strictEqual(picks(e.id), 20, 'другая архитектура — тоже 20');
  // hello без caps у помощника, что уже был со склейкой, склейку снимает — и в списке «Настроек» её строки больше нет
  assert.deepStrictEqual((await wire.store.list()).find((x) => x.id === c.id).compose, { on: true, reason: '' });
  const r6 = await c.hello();
  assert.strictEqual(r6.json.compose, undefined);
  assert.strictEqual(rig.work.helpers.get(c.id).compose, false);
  assert.strictEqual((await wire.store.list()).find((x) => x.id === c.id).compose, null, 'не висит «склеивает сам»');
  // Аренда без caps от помощника, у которого склейка была включена: снята и на доске, и в списке
  assert.strictEqual(rig.work.helpers.get(d.id).compose, true);
  const l6 = await d.call('POST', '/api/helper/lease', { max: 1, kinds: ['embeds', 'tags', 'faces'], waitMs: 0 });
  assert.ok([200, 204].includes(l6.status), String(l6.status));
  assert.strictEqual(rig.work.helpers.get(d.id).compose, false, 'доска склейку сняла');
  assert.strictEqual((await wire.store.list()).find((x) => x.id === d.id).compose, null);
});

test('склейка: перезапуск сервера — новая доска, следующая аренда с caps снова включает склейку без hello', async (t) => {
  const rig = await composeRig(t, { frames: 2 });
  if (!rig) return;
  const wire = await wireRig(t, { work: rig.work });
  const a = await wire.add();
  assert.strictEqual(rig.work.helpers.get(a.id), undefined, 'доска помощника не знает: hello не было');
  const caps = { compose: { v: 1, code: rig.sc.CODE, slots: 2, cacheMb: 64, memMb: 1500 }, ffmpeg: rig.ffinfo, arch: process.arch };
  // Помощника на доске ещё нет: склейка не включена, и compose сразу получает «сам»
  const h = rig.work.submit({ game: 'G', kind: 'compose', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)], type: 'thumb' });
  assert.deepStrictEqual(await h.promise, { server: true });
  // Первая аренда без hello: ворота срабатывают по caps, склейка включается (заданий пока нет — 204)
  const res = await a.call('POST', '/api/helper/lease', { max: 1, kinds: ['embeds', 'tags', 'faces', 'compose'], waitMs: 50, caps, have: '' });
  assert.strictEqual(res.status, 204);
  assert.deepStrictEqual([rig.work.helpers.get(a.id).compose, [...rig.work.helpers.get(a.id).kinds]], [true, ['embeds', 'tags', 'faces', 'compose']]);
  // Следующая аренда — уже с рецептом: кадр тегов, которого ещё нет на диске, уходит помощнику
  const handle2 = rig.work.submit({ game: 'G', kind: 'tags', rel: rig.rels[1], key: 'k2', layers: rig.scenes[rig.hid(1)] });
  const res2 = await a.call('POST', '/api/helper/lease', { max: 1, kinds: ['embeds', 'tags', 'faces', 'compose'], waitMs: 5000, caps, have: '' });
  assert.strictEqual(res2.status, 200);
  const head2 = JSON.parse(res2.buf.subarray(4, 4 + res2.buf.readUInt32LE(0)).toString('utf8'));
  assert.deepStrictEqual(head2.jobs.map((x) => [x.type, x.kinds]), [['frame', ['tags']]]);
  assert.ok(head2.blobs.length === 2 && head2.jobs[0].compose.layers.length === 2);
  rig.work.release([handle2]);
});

// Подписанный запрос на кадр сырым http: можно заявить длину больше, чем отправляем, и подписать чужой sha256 — как делает чужой клиент
async function framePost(wire, a, leaseId, n, body, o = {}) {
  const http = require('http');
  const crypto = require('crypto');
  const P = wire.P;
  const p = `/api/helper/lease/${leaseId}/frame/${n}`;
  const time = String(Date.now());
  const nonce = crypto.randomBytes(12).toString('base64url');
  const sha = o.sha || sha256Hex(body);
  const sign = o.badSign ? 'AAAA' : P.signRequest(o.secret || a.secret, { method: 'POST', path: p, time, nonce, bodySha256: sha });
  const url = new URL(wire.url);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: url.hostname, port: url.port, path: p, method: 'POST', agent: false, headers: {
      'X-Mimikin-Helper': o.id || a.id, 'X-Mimikin-Time': time, 'X-Mimikin-Nonce': nonce, 'X-Mimikin-Sign': sign, 'X-Mimikin-Body-Sha256': sha,
      'Content-Type': 'application/octet-stream', 'Content-Length': o.length ?? body.length } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch { /* не JSON */ }
        const theirs = res.headers['x-mimikin-sign'];
        const signOk = theirs ? P.same(theirs, P.signResponse(o.secret || a.secret, { nonce, time: res.headers['x-mimikin-time'], status: res.statusCode, body: buf.toString('utf8') })) : false;
        req.destroy();
        resolve({ status: res.statusCode, json, signed: !!theirs, signOk });
      });
    });
    req.on('error', (e) => (o.partial ? resolve({ status: 0, error: e.code }) : reject(e)));
    // partial — отправить только начало тела: сервер должен ответить, не дожидаясь остального
    if (o.partial) req.write(body.subarray(0, o.partial)); else req.end(body);
  });
}

// Помощник на проводе: hello с caps, аренда, разбор тела (parseLease), склейка и загрузка маршрутом frame
async function wireHelper(rig, wire, { capsMem = 1500 } = {}) {
  const P = wire.P;
  const { parseLease } = require('../src/helper/lease.js');
  const a = await wire.add();
  const h = composeHelper(rig, a.id, { memMb: capsMem });
  const caps = h.caps();
  await a.hello({ caps: { compose: caps.compose }, ffmpeg: caps.ffmpeg, arch: caps.arch });
  const lease = async (o = {}) => {
    const res = await a.call('POST', '/api/helper/lease', { max: 1, kinds: ['embeds', 'tags', 'faces', 'compose'], waitMs: 5000, caps, have: P.encodeHave(h.claimed), ...o });
    if (res.status !== 200) return { res };
    const got = parseLease(res.buf);
    for (const b of got.blobs) { h.cache.set(sha256Hex(b), b); h.claimed.add(sha256Hex(b)); }
    return { res, got };
  };
  return { a, h, lease, caps, post: (leaseId, n, body, o) => framePost(wire, a, leaseId, n, body, o) };
}

test('склейка: загрузка кадра — плохие файлы 400 с причиной, лишнее 413 подписан, чужая аренда 404, отозванный ключ 401, пауза 423, неверная подпись не читает тело, чужой sha256 — 400; файла на диске нет', async (t) => {
  const rig = await composeRig(t, { frames: 8 });
  if (!rig) return;
  const wire = await wireRig(t, { work: rig.work });
  const P = wire.P;
  // Провод: «у меня есть» и тело кадра
  const shas = ['a'.repeat(64), 'b1'.repeat(32)];
  assert.deepStrictEqual([...P.decodeHave(P.encodeHave(shas))], shas.map((x) => x.slice(0, 16)));
  assert.strictEqual(P.decodeHave('!!!'), null);
  const pack = P.packFrame(Buffer.from('tt'), Buffer.from('ffff'));
  assert.deepStrictEqual(P.parseFrame(pack), { thumb: Buffer.from('tt'), frame: Buffer.from('ffff') });
  assert.strictEqual(P.parseFrame(Buffer.concat([pack, Buffer.from('x')])), null, 'хвост после кадра');
  let k = 0;
  // Свежая аренда с одним кадром на рецепте: новый помощник и новый кадр
  const fresh = async () => {
    const w = await wireHelper(rig, wire);
    const i = k++;
    const rel = rig.rels[i];
    const handle = rig.work.submit({ game: 'G', kind: 'tags', rel, key: `k${i}`, layers: rig.scenes[rig.hid(i)] });
    const { got } = await w.lease();
    assert.ok(got, 'аренда есть');
    assert.strictEqual(got.head.jobs[0].type, 'frame');
    const made = await w.h.compose(got.head.jobs[0]);
    return { w, handle, rel, plan: await rig.plan(rel), job: got.head.jobs[0], lease: got.head.lease, made };
  };
  const noFile = async (plan) => { await assert.rejects(fsp.access(plan.out)); await assert.rejects(fsp.access(plan.thumb)); };
  const s = await fresh();
  const good = P.packFrame(s.made.thumb, s.made.frame);
  assert.deepStrictEqual([s.job.compose.max, s.job.compose.thumb, s.job.w, s.job.h], [4 * 400 * 300 + 65536, { w: 360, h: 270 }, 400, 300]);
  const ffwebp = (name, ...args) => { const f = path.join(rig.root, name); cFfmpeg(...args, f); return fs.readFileSync(f); };
  const wrongSize = ffwebp('w.webp', '-f', 'lavfi', '-i', 'testsrc=size=398x300:rate=1', '-frames:v', '1', '-c:v', 'libwebp');
  const lossless = ffwebp('l.webp', '-f', 'lavfi', '-i', 'testsrc=size=400x300:rate=1', '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '1');
  const alpha = ffwebp('a.webp', '-f', 'lavfi', '-i', 'color=c=red@0.5:s=400x300,format=rgba', '-frames:v', '1', '-c:v', 'libwebp');
  const bad = async (frame, what, thumb = s.made.thumb) => {
    const r = await s.w.post(s.lease, s.job.n, P.packFrame(thumb, frame));
    assert.deepStrictEqual([r.status, r.json?.reason, r.json?.what, r.signOk], [400, 'bad-frame', what, true], `${what}: ${JSON.stringify(r)}`);
  };
  await bad(wrongSize, 'dims');
  await bad(lossless, 'magic');
  await bad(alpha, 'magic');
  await bad(Buffer.concat([s.made.frame, Buffer.from('xx')]), 'chunk');
  await bad(s.made.frame, 'dims', wrongSize);
  // Тело не из двух частей, чужой sha256 в заголовке при верной подписи
  const r0 = await s.w.post(s.lease, s.job.n, Buffer.from('nonsense!!'));
  assert.deepStrictEqual([r0.status, r0.json.what], [400, 'chunk']);
  const r1 = await s.w.post(s.lease, s.job.n, good, { sha: 'ab'.repeat(32) });
  assert.deepStrictEqual([r1.status, r1.json.what, r1.signOk], [400, 'body', true], 'sha256 тела не тот, что в заголовке');
  // Больше предела: подписанный 413, тело читать не начали
  const read0 = wire.router.frameBytes();
  const r413 = await s.w.post(s.lease, s.job.n, Buffer.alloc(1000), { length: 3 * 1024 * 1024, partial: 1000 });
  assert.deepStrictEqual([r413.status, r413.signed, r413.signOk], [413, true, true]);
  assert.strictEqual(wire.router.frameBytes(), read0, 'тело 413 не читали');
  await noFile(s.plan);
  // Неверная подпись при заявленных 17 МБ: 401 сразу, ни байта тела
  const read1 = wire.router.frameBytes();
  const forged = await s.w.post(s.lease, s.job.n, Buffer.alloc(100), { length: 17 * 1024 * 1024, partial: 100, badSign: true });
  assert.strictEqual(forged.status, 401);
  assert.strictEqual(wire.router.frameBytes(), read1, 'подпись не сошлась — тело не читалось');
  // Чужая аренда — 404 (другим ключом с верной подписью); неизвестная — 410
  const other = await wireHelper(rig, wire);
  assert.strictEqual((await other.post(s.lease, s.job.n, good)).status, 404);
  assert.strictEqual((await s.w.post('0123456789abcdef', s.job.n, good)).status, 410, 'аренды нет — 410');
  await noFile(s.plan);
  // Верный кадр принимается; второй раз — late
  const ok = await s.w.post(s.lease, s.job.n, good);
  assert.deepStrictEqual([ok.status, ok.json, ok.signOk], [200, { ok: true, late: false }, true]);
  assert.deepStrictEqual(await fsp.readFile(s.plan.out), s.made.frame);
  const again = await s.w.post(s.lease, s.job.n, good);
  assert.deepStrictEqual([again.status, again.json.late], [200, true]);
  rig.work.release([s.handle]);
  // Отозванный ключ между арендой и кадром — 401, пауза — 423; файла нет
  const rev = await fresh();
  await wire.store.revoke(rev.w.a.id);
  assert.strictEqual((await rev.w.post(rev.lease, rev.job.n, P.packFrame(rev.made.thumb, rev.made.frame))).status, 401);
  await noFile(rev.plan);
  const pau = await fresh();
  await wire.store.setPaused(pau.w.a.id, true);
  const rp = await pau.w.post(pau.lease, pau.job.n, P.packFrame(pau.made.thumb, pau.made.frame));
  assert.deepStrictEqual([rp.status, rp.json?.reason], [423, 'paused']);
  await noFile(pau.plan);
  // Помощник завис посреди тела: соединение рвётся через frameIdleMs тишины, а не через 300 с requestTimeout; файла нет
  const idle = await fresh();
  wire.router.frameIdleMs = 300;
  const t0 = Date.now();
  const stuck = await idle.w.post(idle.lease, idle.job.n, P.packFrame(idle.made.thumb, idle.made.frame), { partial: 50 });
  assert.strictEqual(stuck.status, 0, `ответа нет, соединение оборвано: ${JSON.stringify(stuck)}`);
  assert.ok(Date.now() - t0 < 10000, 'не ждали requestTimeout');
  await noFile(idle.plan);
  // Замок не залип: тот же кадр той же аренды потом загружается как обычно
  const retry = await idle.w.post(idle.lease, idle.job.n, P.packFrame(idle.made.thumb, idle.made.frame));
  assert.deepStrictEqual([retry.status, retry.json], [200, { ok: true, late: false }]);
  rig.work.release([idle.handle]);
});

test('склейка: человек и помощник — один ffmpeg сервера, поздний кадр помощника late и файл прежний; миниатюра есть, кадра нет — кадр записан, late нет', async (t) => {
  const rig = await composeRig(t, { frames: 4 });
  if (!rig) return;
  const { work, svc } = rig;
  const helper = composeHelper(rig, 'h1');
  helper.gate();
  const handle = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)] });
  const l = await work.lease('h1', { max: 1, waitMs: 3000, have: new Set() });
  assert.strictEqual(l.jobs[0].type, 'frame');
  // Пока помощник склеивает, человек открывает кадр: сервер склеивает сам (один ffmpeg)
  const before = rig.spy.renderFrames;
  await svc.image('G', rig.rels[0]);
  assert.strictEqual(rig.spy.renderFrames - before, 1);
  const plan = await rig.plan(rig.rels[0]);
  const human = await fsp.readFile(plan.out);
  const results = await helper.handle(l);
  assert.deepStrictEqual(helper.log.uploads.map((u) => u.up), [{ ok: true, late: true }]);
  assert.deepStrictEqual(await fsp.readFile(plan.out), human, 'файл человека не тронут');
  await work.results('h1', l.id, { results, took: 10 });
  assert.deepStrictEqual((await handle.promise).value, svc.tags.finish(rig.rawOf(await fsp.readFile(plan.thumb))), 'числа помощника приняты');
  assert.strictEqual(rig.spy.renderOwn, 0, 'late — не записано, и сверять нечего');
  // Миниатюра есть, кадра нет: работа ждёт кадр (image), помощник его пишет — не late
  const rel = rig.rels[1];
  const p1 = await rig.plan(rel);
  await fsp.mkdir(path.dirname(p1.thumb), { recursive: true });
  const kept = Buffer.concat([Buffer.from('RIFF\x04\0\0\0WEBP', 'latin1'), Buffer.from('старая миниатюра')]);
  await fsp.writeFile(p1.thumb, kept);
  const ahead = svc.composeAhead('G', [rel], 'image', { first: true });
  const l2 = await work.lease('h1', { max: 1, waitMs: 3000, have: new Set(helper.claimed) });
  assert.deepStrictEqual(l2.jobs.map((j) => [j.type, j.kinds]), [['frame', []]]);
  await helper.handle(l2);
  assert.deepStrictEqual(helper.log.uploads.at(-1).up, { ok: true, late: false });
  assert.deepStrictEqual(await ahead, [], 'кадр помощника лежит — серверу делать нечего');
  assert.ok((await fsp.readFile(p1.out)).length > 100);
  assert.deepStrictEqual(await fsp.readFile(p1.thumb), kept, 'готовая миниатюра на месте');
  // Записанный кадр без чисел идёт на сверку: ждём её, иначе она дописывает во временную папку, когда тест уже стёр свою
  await cUntil(() => work.helpers.get('h1').compare.n === 1, 10000, 'сверка записанного кадра');
});

test('склейка: замок кадра — лица и миниатюра одного кадра: вторая работа ждёт и становится обычной; release() снимает замок; источник подменили — серверу, ничего не висит', async (t) => {
  const rig = await composeRig(t, { frames: 6 });
  if (!rig) return;
  const { work, svc } = rig;
  const helper = composeHelper(rig, 'h1');
  helper.gate();
  const layers = (i) => rig.scenes[rig.hid(i)];
  // Теги (миниатюра) и «кадр» (image) одного кадра — две работы с одним именем кадра
  const a = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[0], key: 'k0', layers: layers(0) });
  const plan = await rig.plan(rig.rels[0]);
  await cUntil(() => work.ready.length === 1 && work.composing.size === 1, 10000, 'рецепт первой работы готов');
  const b = work.submit({ game: 'G', kind: 'compose', rel: rig.rels[0], key: 'k0', layers: layers(0), type: 'image' });
  await cUntil(() => [...work.byFrame.values()].flatMap((s) => [...s]).some((w) => w.after === plan.out), 10000, 'вторая работа ждёт кадр');
  assert.strictEqual(work.composing.size, 1);
  assert.strictEqual(work.ready.length, 1, 'в ready только работа с рецептом');
  assert.ok(await helper.step());
  assert.deepStrictEqual((await a.promise).value, svc.tags.finish(rig.rawOf(await fsp.readFile(plan.thumb))));
  // Вторая — обычная: кадр лежит, ожидатель склейки получает «готово»
  assert.deepStrictEqual(await b.promise, { value: true });
  assert.strictEqual(work.composing.size, 0);
  assert.strictEqual(rig.spy.renderFrames, 0);
  // release() прохода снимает замок
  const c = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[2], key: 'k2', layers: layers(2) });
  await cUntil(() => work.composing.size === 1, 10000, 'замок поставлен');
  work.release([c]);
  assert.strictEqual(work.composing.size, 0, 'замок снят');
  assert.deepStrictEqual(await c.promise, { cancelled: true });
  // Источник подменили между рецептом и арендой: read() видит другой sha256 — работа уходит серверу, аренды нет
  const d = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[3], key: 'k3', layers: layers(3) });
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  const bg = path.join(rig.pics, `bg${3 % 4}.png`);
  await fsp.copyFile(path.join(rig.pics, 'bg0.png'), bg);
  const got = await work.lease('h1', { max: 1, waitMs: 200, have: new Set() });
  assert.strictEqual(got, null, 'аренды нет: работа ушла серверу');
  assert.deepStrictEqual(await d.promise, { server: true });
  assert.deepStrictEqual([work.composing.size, work.ready.length, work.queue.length], [0, 0, 0], 'ничего не висит');
});

test('склейка: игру пересобрали — поздний кадр не записан и папки нет; сверка после forget старый кадр не ставит; stop() — ожидающие cancelled', async (t) => {
  const rig = await composeRig(t, { frames: 4 });
  if (!rig) return;
  const { work, svc } = rig;
  const helper = composeHelper(rig, 'h1');
  helper.gate();
  // Работа ещё жива, а поколение игры сменилось: writeFrame видит это и ничего не пишет
  const h = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)] });
  const l = await work.lease('h1', { max: 1, waitMs: 3000, have: new Set() });
  svc.forgotten.set('G', 1);
  await helper.handle(l);
  assert.deepStrictEqual(helper.log.uploads[0].up, { ok: true, late: true });
  await assert.rejects(fsp.access(path.join(rig.root, '_media', 'G', 'scenes')), 'папка кадров не появилась');
  await assert.rejects(fsp.access(path.join(rig.root, '_media', 'G', 'gallery')));
  work.release([h]);
  // Сверка с промахом после настоящего forget: свой кадр на место не встаёт, папки не воскресают
  svc.forgotten.set('G', 0);
  const bad = composeHelper(rig, 'h2', { tweak: (layers) => { layers[1].x += 40; } });
  bad.gate();
  let open;
  const wait = new Promise((r) => { open = r; });
  const orig = svc.renderOwn.bind(svc);
  svc.renderOwn = async (...a) => { await wait; return orig(...a); };
  const h2 = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[1], key: 'k1', layers: rig.scenes[rig.hid(1)] });
  const l2 = await work.lease('h2', { max: 1, waitMs: 3000, have: new Set() });
  await bad.handle(l2);
  const p1 = await rig.plan(rig.rels[1]);
  assert.ok((await fsp.readFile(p1.out)).length > 0, 'кадр помощника записан, сверка ждёт');
  await svc.forget('G');
  open();
  await cUntil(() => work.helpers.get('h2').compare.n >= 1, 15000, 'сверка кончилась');
  await cSleep(100);
  await assert.rejects(fsp.access(path.join(rig.root, '_media', 'G', 'scenes')), 'после forget кадр сервера на место не встал');
  assert.deepStrictEqual(await fsp.readdir(path.join(rig.root, '_media', '.helper-up')), [], 'свои файлы сверки удалены');
  work.release([h2]);
  // stop(): ожидающие получают cancelled
  svc.renderOwn = orig;
  const w3 = work.submit({ game: 'G', kind: 'compose', rel: rig.rels[2], key: 'k2', layers: rig.scenes[rig.hid(2)], type: 'thumb' });
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  work.stop();
  assert.deepStrictEqual(await w3.promise, { cancelled: true });
  assert.deepStrictEqual([work.composing.size, work.ready.length], [0, 0]);
});

test('склейка: ENOSPC при записи кадра — 507, склейки выключены на 10 мин, кадр склеивает сервер', async (t) => {
  const rig = await composeRig(t, { frames: 3 });
  if (!rig) return;
  const wire = await wireRig(t, { work: rig.work });
  const w = await wireHelper(rig, wire);
  const { work, svc } = rig;
  svc.writeFrame = async () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); };
  const h = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)] });
  const { got } = await w.lease();
  const job = got.head.jobs[0];
  const made = await w.h.compose(job);
  const r = await w.post(got.head.lease, job.n, wire.P.packFrame(made.thumb, made.frame));
  assert.deepStrictEqual([r.status, r.json.reason, r.signOk], [507, 'disk-full', true]);
  assert.ok(work.diskUntil > Date.now() + 9 * 60 * 1000, 'склейки выключены на 10 минут');
  assert.strictEqual(work.composer(new Set(['tags'])), false);
  // Помощник сообщает «не вышло»; работа уходит на путь сервера и склеивается им
  await w.a.call('POST', `/api/helper/lease/${got.head.lease}/results`, { versions: { ...wire.versions().models, prepCode: wire.versions().prepCode }, results: [{ n: job.n, error: 'compose' }] });
  work.sweep();
  await cUntil(() => rig.spy.renderFrames >= 1, 15000, 'сервер склеил кадр');
  const l = await w.lease({ waitMs: 3000 });
  assert.deepStrictEqual(l.got.head.jobs.map((x) => x.type), ['thumb'], 'в аренде уже обычная миниатюра, не рецепт');
  assert.strictEqual(rig.spy.renderFrames, 1);
  work.release([h]);
});

test('склейка: контрольные кадры — ответы ждут вердикта; сдвинутый слой и испорченная миниатюра — промах, на месте кадр сервера, ответы считает сервер, recall не зовут; пережатый кадр — не промах; 3 из 20 — склейка выключена, модели идут, recall один', async (t) => {
  const rig = await composeRig(t, { frames: 6 });
  if (!rig) return;
  const own = await composeRig(t, { frames: 6 });
  const { work, svc } = rig;
  const recalls = [];
  const recall = svc.recall.bind(svc);
  svc.recall = (rows) => { recalls.push(rows); return recall(rows); };
  // Образец: кадры, склеенные сервером
  for (const rel of own.rels) await own.svc.image('G', rel);
  const mine = async (rel) => { const p = await own.plan(rel); return { frame: await fsp.readFile(p.out), thumb: await fsp.readFile(p.thumb) }; };
  const ask = (i) => work.submit({ game: 'G', kind: 'tags', rel: rig.rels[i], key: `k${i}`, layers: rig.scenes[rig.hid(i)] });

  // (а) Ответы проверяемого кадра ждут вердикта
  const good = composeHelper(rig, 'good');
  good.gate();
  let open;
  const wait = new Promise((r) => { open = r; });
  const origOwn = svc.renderOwn.bind(svc);
  svc.renderOwn = async (...a) => { await wait; return origOwn(...a); };
  const h0 = ask(0);
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  await good.step();
  await cSleep(150);
  assert.strictEqual(h0.done, false, 'вердикта нет — ответ проходу не отдан');
  open();
  assert.deepStrictEqual((await h0.promise).value, svc.tags.finish(rig.rawOf(await fsp.readFile((await rig.plan(rig.rels[0])).thumb))), 'сошлось — ответ отдан');
  svc.renderOwn = origOwn;
  assert.deepStrictEqual(work.helpers.get('good').compare, { n: 1, exact: 1, pixels: 0, miss: 0 });

  // (б) Сдвинутый слой: на место встаёт кадр сервера, ответы считает сервер
  const shifted = composeHelper(rig, 'shifted', { tweak: (layers) => { layers[1].x += 40; } });
  shifted.gate();
  const h1 = ask(1);
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  await shifted.step();
  assert.deepStrictEqual(await h1.promise, { server: true }, 'ответы по кадру-промаху считает сервер');
  const p1 = await rig.plan(rig.rels[1]);
  const want1 = await mine(rig.rels[1]);
  await cUntil(async () => (await fsp.readFile(p1.out)).equals(want1.frame), 10000, 'кадр сервера на месте');
  assert.deepStrictEqual(await fsp.readFile(p1.thumb), want1.thumb);
  assert.strictEqual(recalls.length, 0, 'на одиночный промах recall не зовут');
  assert.strictEqual(work.helpers.get('shifted').compare.miss, 1);

  // (в) Испорченная только миниатюра — тоже промах
  const thumbBad = composeHelper(rig, 'thumbbad');
  thumbBad.gate();
  const origCompose = thumbBad.compose;
  thumbBad.compose = async (job) => {
    const m = await origCompose(job);
    const t2 = Buffer.from(m.thumb);
    for (let i = 60; i < t2.length - 20; i += 7) t2[i] ^= 0x55;
    return { frame: m.frame, thumb: t2 };
  };
  const h2 = ask(2);
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  await thumbBad.step();
  assert.deepStrictEqual(await h2.promise, { server: true });
  const p2 = await rig.plan(rig.rels[2]);
  await cUntil(async () => (await fsp.readFile(p2.thumb)).equals((await mine(rig.rels[2])).thumb), 10000, 'миниатюра сервера на месте');
  assert.strictEqual(recalls.length, 0);

  // (г) Тот же кадр, пережатый с compression_level 4: байты другие, пиксели те же — не промах
  const squeeze = composeHelper(rig, 'squeeze', { comp: (args) => args.map((x, i) => (args[i - 1] === '-compression_level' ? '4' : x)) });
  squeeze.gate();
  const h3 = ask(3);
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  await squeeze.step();
  assert.ok((await h3.promise).value, 'ответ принят');
  const c3 = work.helpers.get('squeeze').compare;
  assert.deepStrictEqual([c3.miss, c3.pixels], [0, 1], `сошлось по пикселям: ${JSON.stringify(c3)}`);
  assert.ok(!(await fsp.readFile((await rig.plan(rig.rels[3])).out)).equals((await mine(rig.rels[3])).frame), 'байты другие, кадр помощника остался на месте');

  // (д) 3 промаха из 20: склейка у этого помощника выключена, модели идут, паузы нет, подозрительные кадры удалены, recall один
  const rig2 = await composeRig(t, { frames: 6 });
  const w2 = rig2.work;
  const recalls2 = [];
  const recall2 = rig2.svc.recall.bind(rig2.svc);
  rig2.svc.recall = (rows) => { recalls2.push(rows); return recall2(rows); };
  const liar = composeHelper(rig2, 'liar', { tweak: (layers) => { layers[1].x += 40; } });
  liar.gate();
  const asks = [0, 1, 2].map((i) => w2.submit({ game: 'G', kind: 'tags', rel: rig2.rels[i], key: `k${i}`, layers: rig2.scenes[rig2.hid(i)] }));
  await cUntil(() => w2.ready.length === 3, 10000, 'три рецепта готовы');
  await liar.step();
  assert.deepStrictEqual(await Promise.all(asks.map((a) => a.promise)), [{ server: true }, { server: true }, { server: true }]);
  await cUntil(() => recalls2.length === 1, 10000, 'recall вызван');
  const hl = w2.helpers.get('liar');
  assert.deepStrictEqual([hl.compose, hl.composeWhy, [...hl.kinds]], [false, 'mismatch', ['embeds', 'tags', 'faces']], 'склейка выключена, виды моделей остались');
  assert.strictEqual(recalls2[0].length, 3);
  assert.ok(recalls2[0].every((r) => r.kinds === 8 && r.key.startsWith('@frame\n')));
  assert.deepStrictEqual(liar.gate(), { on: false, reason: 'mismatch' }, 'следующая аренда: склейка выключена');
  assert.ok(w2.onLink(hl) && w2.helping('tags'), 'на связи, и модели ему отдаются');
  await cUntil(async () => (await Promise.all(recalls2[0].map((r) => fsp.access(path.join(rig2.root, '_media', 'G', 'scenes', `${r.key.split('\n')[1]}.webp`)).then(() => true, () => false)))).every((x) => !x), 10000, 'подозрительные кадры удалены');
  // После выключения кадр уходит на путь сервера, а не к этому помощнику
  const after = w2.submit({ game: 'G', kind: 'tags', rel: rig2.rels[4], key: 'k4', layers: rig2.scenes[rig2.hid(4)] });
  await cUntil(() => w2.ready.length === 1, 10000, 'кадр готов');
  assert.strictEqual(w2.ready[0].compose, null, 'рецепта нет: помощник склейку не получает');
  w2.release([after]);
});

test('склейка: блобы — источник из have второй раз не приходит; error source — следующая аренда с целым источником без штрафа, второй раз — штраф; блобов не больше 12 МБ, первое задание — всегда; тяжёлый кадр склеивает сервер', async (t) => {
  const rig = await composeRig(t, { frames: 6, big: 2 });
  if (!rig) return;
  const { work, svc } = rig;
  const layers = (i) => rig.scenes[rig.hid(i)];
  const ask = (i) => work.submit({ game: 'G', kind: 'tags', rel: rig.rels[i], key: `k${i}`, layers: layers(i) });
  const helper = composeHelper(rig, 'h1');
  helper.gate();
  // Кадры 0 и 4 — одна основа (bg0): во второй аренде её нет в блобах, а помощник называет её в have
  const hs = [ask(0), ask(4)];
  await cUntil(() => work.ready.length === 2, 10000, 'рецепты готовы');
  await helper.step({ max: 1 });
  await helper.step({ max: 1 });
  assert.strictEqual(helper.log.leases.length, 2);
  const counts = {};
  for (const s of helper.log.blobs) counts[s] = (counts[s] || 0) + 1;
  assert.ok(Object.values(counts).every((n) => n === 1), 'каждая картинка пришла один раз');
  assert.ok(Object.keys(counts).length >= 3 && helper.log.leases[1].blobs.length < helper.log.leases[0].blobs.length + 1);
  await Promise.all(hs.map((h) => h.promise));
  const bg0 = sha256Hex(await fsp.readFile(path.join(rig.pics, 'bg0.png')));
  assert.ok(helper.log.leases[0].blobs.some((b) => b.sha256 === bg0) && !helper.log.leases[1].blobs.some((b) => b.sha256 === bg0));

  // error: source — кэш «забыл» источник, который назвал в have: первый раз без штрафа, и в следующей аренде все источники кадра приходят целиком
  const forgetful = composeHelper(rig, 'h2');
  forgetful.gate();
  const h5 = ask(5);
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  const w5 = work.ready[0];
  const l5 = await work.lease('h2', { max: 1, waitMs: 1000, have: new Set() });
  const have5 = new Set(l5.blobs.map((b) => b.sha256.slice(0, 16)));
  await work.results('h2', l5.id, { results: [{ n: 0, error: 'source' }] });
  assert.deepStrictEqual([w5.attempts, w5.sourceMiss, w5.state], [0, true, 'ready'], 'первая ошибка source — без штрафа');
  const l6 = await work.lease('h2', { max: 1, waitMs: 1000, have: have5 });
  assert.strictEqual(l6.blobs.length, l5.blobs.length, 'источники кадра пришли целиком, хотя названы в have');
  await work.results('h2', l6.id, { results: [{ n: 0, error: 'source' }] });
  assert.deepStrictEqual([w5.attempts, w5.state], [1, 'ready'], 'вторая ошибка — штраф, как у обычной неудачи');
  work.release([h5]);

  // Пределы аренды: блобов не больше 12 МБ, но первое задание — всегда (две шумовые основы по ~14 МБ)
  const bigHelper = composeHelper(rig, 'h3');
  bigHelper.gate();
  const b0 = ask(6);
  const b1 = ask(7);
  await cUntil(() => work.ready.length === 2, 20000, 'рецепты шумовых кадров готовы');
  const lb = await work.lease('h3', { max: 2, waitMs: 500, have: new Set() });
  assert.strictEqual(lb.jobs.length, 1, 'вторая основа не влезла в 12 МБ — осталась в очереди');
  assert.ok(lb.blobs.reduce((a, b) => a + b.size, 0) > 12 * 1024 * 1024, 'первое задание взято целиком, хоть оно и больше предела');
  assert.strictEqual(work.ready.length, 1);

  work.release([b0, b1]);
  const rig3 = await composeRig(t, { frames: 2 });
  // cost больше памяти помощника — склеивает сервер
  const small = composeHelper(rig3, 'h4', { memMb: 1 });
  small.gate();
  const heavy = rig3.work.submit({ game: 'G', kind: 'tags', rel: rig3.rels[0], key: 'k0', layers: rig3.scenes[rig3.hid(0)] });
  await cUntil(() => rig3.work.ready.length === 1, 15000, 'кадр готов');
  assert.strictEqual(rig3.work.ready[0].compose, null, 'рецепта у такого кадра нет: не влезает в память помощника');
  assert.strictEqual(rig3.spy.renderFrames, 1, 'кадр склеил сервер');
  rig3.work.release([heavy]);
  void svc;
});

test('склейка: частота — 429 подписан, у кадров свой счёт', async (t) => {
  const rig = await composeRig(t, { frames: 1 });
  if (!rig) return;
  const wire = await wireRig(t, { work: rig.work });
  const w = await wireHelper(rig, wire);
  // 600 запросов в минуту — прежний предел; следующий 429, и ответ подписан (подпись проверена до этого места)
  let last;
  for (let i = 0; i < 601; i++) last = await w.a.call('POST', '/api/helper/lease/0123abcd/return', {});
  assert.deepStrictEqual([last.status, last.signed, last.signOk, last.json.reason], [429, true, true, 'rate']);
  // Кадры считаются отдельно: общий предел исчерпан, а запрос кадра отвечает не 429
  const f = await w.post('0123abcd', 0, Buffer.alloc(20));
  assert.notStrictEqual(f.status, 429);
  assert.strictEqual(f.status, 410);
  // …и у кадров свой предел: на 1201-м запросе 429 тоже подписан
  let fl;
  for (let i = 0; i < 1200; i++) fl = await w.post('0123abcd', 0, Buffer.alloc(20));
  assert.deepStrictEqual([fl.status, fl.signed, fl.signOk], [429, true, true]);
});

test('склейка: «Отозвать и пересчитать» снимает кадры помощника и ответы на них; кадры сервера на других местах остаются', async (t) => {
  const rig = await composeRig(t, { frames: 4 });
  if (!rig) return;
  const wire = await wireRig(t, { work: rig.work });
  const { svc, work } = rig;
  const a = await wire.add();
  const helper = composeHelper(rig, a.id);
  helper.gate();
  const stop = { done: false };
  const run = helper.run(stop);
  svc.queuePictures = () => {};
  await svc.picturePass('G', 'tags');
  stop.done = true;
  await run;
  const before = await tagItems(svc);
  assert.strictEqual(Object.keys(before).length, 4);
  await cUntil(async () => (await wire.store.workOf(a.id)).filter((r) => r.kinds === 8).length === 4, 10000, 'строки о кадрах записаны');
  const rows = await wire.store.workOf(a.id);
  assert.strictEqual(rows.filter((r) => r.kinds & 2).length, 4, 'и строки ответов');
  const frameRows = rows.filter((r) => r.kinds === 8);
  const exist = (r) => fsp.access(path.join(rig.root, '_media', r.game, 'scenes', `${r.key.split('\n')[1]}.webp`)).then(() => true, () => false);
  assert.ok((await Promise.all(frameRows.map(exist))).every(Boolean));
  const res = await svc.recall(rows);
  assert.ok(res.removed >= 4);
  assert.ok((await Promise.all(frameRows.map(exist))).every((x) => !x), 'кадры помощника удалены');
  assert.deepStrictEqual(Object.keys(await tagItems(svc)), [], 'ответы на них сняты');
  void work;
});

test('склейка: заранее — прогрев из state() встаёт первым, готовые файлы на доску не идут; образцы распознавания склеивает помощник до judge, и судья не держит ход кадров; «кадров в минуту» строки склейки не считают', async (t) => {
  const rig = await composeRig(t, { frames: 8 });
  if (!rig) return;
  const { svc, work } = rig;
  const helper = composeHelper(rig, 'h1');
  helper.gate();
  // (а) state(): обложки (первые кадры альбомов — r0, r2, r4, r6) идут впереди очереди; у r2 миниатюра уже есть — на доску не встаёт
  let open;
  const hold = new Promise((r) => { open = r; });
  const planWork = work.planWork.bind(work);
  work.planWork = async (w) => { await hold; return planWork(w); };
  const keys0 = await Promise.all(rig.rels.map(async (rel) => (await rig.plan(rel)).vkey));
  const ask = (i) => work.submit({ game: 'G', kind: 'tags', rel: rig.rels[i], key: keys0[i], layers: rig.scenes[rig.hid(i)] });
  const asked = [1, 3, 4, 5, 6, 7].map(ask);
  const p2 = await rig.plan(rig.rels[2]);
  await fsp.mkdir(path.dirname(p2.thumb), { recursive: true });
  await fsp.writeFile(p2.thumb, Buffer.from('RIFF\x04\0\0\0WEBP', 'latin1'));
  assert.strictEqual(work.queue.length, 2, 'четыре работы заняли места рецептов, две ждут в очереди');
  const state = await svc.state('G');
  assert.strictEqual(state.state, 'ready');
  const vk = async (i) => (await rig.plan(rig.rels[i])).vkey;
  await cUntil(() => work.queue.length >= 3 && work.queue[0].rel === rig.rels[0], 10000, 'обложки встали вперёд');
  assert.deepStrictEqual(work.queue.slice(0, 3).map((w) => w.rel), [rig.rels[0], rig.rels[6], rig.rels[7]], 'обложки r0 и r6 (уже была в очереди) — впереди прежней очереди, в порядке подачи');
  const keys = [...work.byFrame.keys()];
  assert.ok(!keys.some((k) => k.endsWith(`\n${p2.vkey}`)), 'у r2 файл есть — на доску он не встал');
  assert.ok(keys.includes(`thumb\nG\n${await vk(0)}`));
  // Конец: ничего не должно продолжаться в фоне после теста
  svc.thumb = async () => null;
  svc.image = async () => null;
  svc.view = async () => null;
  open();
  work.planWork = planWork;
  work.release(asked);
  work.stop();

  // (б) Образцы распознавания: visionPass ждёт их вне хода кадров
  const rig2 = await composeRig(t, { frames: 6 });
  const { svc: s2, work: w2 } = rig2;
  const h2 = composeHelper(rig2, 'h2');
  h2.gate();
  const progress = { stopped: false };
  await s2.visionAhead('G');
  const samples = s2.sampleWork.get('G');
  assert.ok(samples && samples.size >= 3, `образцы на доске: ${samples?.size}`);
  const pass = s2.visionPass('G', progress);
  // Судья ждёт образец, а ход кадров свободен: чужой кадр проходит сразу
  const probe = await Promise.race([s2.pictureTurn(async () => 'свободен'), cSleep(1500).then(() => 'ход занят')]);
  assert.strictEqual(probe, 'свободен', 'судья не держит ход кадров, пока ждёт помощника');
  assert.strictEqual(rig2.spy.renderFrames, 0);
  const stop = { done: false };
  const run = h2.run(stop);
  await Promise.race([pass, cSleep(30000).then(() => assert.fail('visionPass не закончился'))]);
  stop.done = true;
  await run;
  assert.strictEqual(rig2.spy.renderFrames, 0, 'образцы склеил помощник, а не сервер');
  const scores = JSON.parse(await fsp.readFile(s2.visionPath('G'), 'utf8')).scores;
  assert.ok(Object.keys(scores).length >= 3, 'ответы распознавания записаны');
  // Как runPictures после прохода: что осталось на доске, снимается
  s2.visionAheadEnd('G');
  assert.strictEqual(s2.sampleWork.has('G'), false);
  assert.strictEqual(w2.byFrame.size, 0, 'на доске ничего не осталось');

  // (в) «Кадров в минуту» и счёт кадров не считают строки склейки
  const wire = await wireRig(t, { work: rig2.work });
  const a = await wire.add();
  const rows = [
    ...Array.from({ length: 20 }, (_, i) => ({ game: 'G', key: `m${i}`, kinds: 2 })),
    ...Array.from({ length: 20 }, (_, i) => ({ game: 'G', key: `@frame\n${'a'.repeat(24)}\n${'b'.repeat(20)}\nk${i}`, kinds: 8 })),
  ];
  await wire.store.recordWork(a.id, rows);
  const item = (await wire.store.list()).find((x) => x.id === a.id);
  assert.deepStrictEqual([item.rate, item.frames], [2, 20], 'в минуту — 20 кадров за 10 минут, а не 40');
});

// Кадр, которому нужны были только файлы (composeAhead: обложки, образцы), закрывается ответом «готово» раньше сверки — и всё равно идёт на неё
test('склейка: кадр без чисел (composeAhead) тоже идёт на сверку — сдвинутый слой промах, на месте кадр сервера', async (t) => {
  const rig = await composeRig(t, { frames: 3 });
  if (!rig) return;
  const own = await composeRig(t, { frames: 3 });
  const { work } = rig;
  for (const rel of own.rels) await own.svc.image('G', rel);
  const ask = (i) => work.submit({ game: 'G', kind: 'compose', rel: rig.rels[i], key: `k${i}`, layers: rig.scenes[rig.hid(i)], type: 'image' });

  const good = composeHelper(rig, 'good');
  good.gate();
  const h0 = ask(0);
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  await good.step();
  assert.deepStrictEqual((await h0.promise).value, true);
  await cUntil(() => work.helpers.get('good').compare.n === 1, 10000, 'сверка кадра без чисел');
  assert.deepStrictEqual(work.helpers.get('good').compare, { n: 1, exact: 1, pixels: 0, miss: 0 });

  const shifted = composeHelper(rig, 'shifted', { tweak: (layers) => { layers[1].x += 40; } });
  shifted.gate();
  const h1 = ask(1);
  await cUntil(() => work.ready.length === 1, 10000, 'второй рецепт готов');
  await shifted.step();
  assert.deepStrictEqual((await h1.promise).value, true);
  await cUntil(() => work.helpers.get('shifted').compare.miss === 1, 10000, 'промах учтён');
  const p1 = await rig.plan(rig.rels[1]);
  const want = await fsp.readFile((await own.plan(own.rels[1])).out);
  await cUntil(async () => (await fsp.readFile(p1.out)).equals(want), 10000, 'на месте кадр сервера');
});

// Миниатюра — lossy: то же округление даёт у неё PSNR 36–40 дБ (на -cpuflags 0 у кадров 1280×960 — 39–42), у кадра ниже 44 не бывает
test('склейка: сверка миниатюры — другое округление кодера (PSNR 36–40 дБ) не промах, а у кадра с порогом 40 — промах; сдвиг на точку — промах у обоих', async (t) => {
  if (require('child_process').spawnSync('ffmpeg', ['-version']).status !== 0) { t.skip('нет ffmpeg'); return; }
  const { sameFrame } = require('../src/services/helperCheck.js');
  const enc = (q, vf = 'format=rgba') => {
    const r = require('child_process').spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x270:rate=1', '-frames:v', '1', '-vf', vf, '-c:v', 'libwebp', '-quality', String(q), '-f', 'webp', 'pipe:1'], { maxBuffer: 1 << 26 });
    assert.strictEqual(r.status, 0, String(r.stderr));
    return r.stdout;
  };
  const base = enc(70);
  const other = enc(73);
  const dim = { w: 360, h: 270 };
  assert.ok(!base.equals(other));
  assert.strictEqual(await sameFrame(base, other, { ...dim, thumb: true }), 'pixels', 'миниатюра: округление кодера');
  assert.strictEqual(await sameFrame(base, other, dim), '', 'порог кадра 40 дБ прежний');
  const moved = enc(70, 'format=rgba,pad=iw+1:ih:1:0,crop=360:270:0:0');
  assert.strictEqual(await sameFrame(base, moved, { ...dim, thumb: true }), '', 'сдвиг на точку виден и у миниатюры');
  assert.strictEqual(await sameFrame(base, moved, dim), '');
});

// Сверка идёт в порядке готовности, а не приёма: удачный вердикт, пришедший после загрузок, не снимает подозрения с кадров, принятых позже сверенного
test('склейка: подозрительные кадры — принятые после сверенного остаются в списке, и 3 из 20 снимают их одним recall', async (t) => {
  const rig = await composeRig(t, { frames: 4 });
  if (!rig) return;
  const { work, svc } = rig;
  const recalls = [];
  const recall = svc.recall.bind(svc);
  svc.recall = (rows) => { recalls.push(rows); return recall(rows); };
  // Сверки ждут, пока все четыре кадра загружены: вердикты придут уже после приёма
  let open;
  const wait = new Promise((r) => { open = r; });
  const origOwn = svc.renderOwn.bind(svc);
  svc.renderOwn = async (...a) => { await wait; return origOwn(...a); };
  let k = 0;
  const helper = composeHelper(rig, 'h', { tweak: (layers) => { if (k++ > 0) layers[1].x += 40; } });
  helper.gate();
  const asked = rig.rels.map((rel, i) => work.submit({ game: 'G', kind: 'compose', rel, key: `k${i}`, layers: rig.scenes[rig.hid(i)], type: 'image' }));
  await cUntil(() => work.ready.length === 4, 10000, 'четыре рецепта готовы');
  await helper.step({ max: 4 });
  await Promise.all(asked.map((a) => a.promise));
  assert.strictEqual(work.helpers.get('h').suspects.length, 4, 'все четыре кадра приняты и не сверены');
  open();
  await cUntil(() => work.helpers.get('h').compose === false, 20000, 'склейка выключена: три промаха');
  assert.strictEqual(recalls.length, 1, 'один recall на всё событие');
  assert.strictEqual(recalls[0].length, 3, 'три кадра после сверенного удачно: на них recall, а не пустой список');
});

// Склейка: редкие случаи
test('склейка: числа, что пришли после вердикта «не сошлось», — серверу, а не значения помощника', async (t) => {
  const rig = await composeRig(t, { frames: 3 });
  if (!rig) return;
  const { work } = rig;
  const shifted = composeHelper(rig, 'shifted', { tweak: (layers) => { layers[1].x += 40; } });
  shifted.gate();
  const h0 = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)] });
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  const l = await work.lease('shifted', { max: 8, waitMs: 100 });
  const results = await shifted.handle(l);
  await cUntil(() => work.helpers.get('shifted').compare.miss === 1, 10000, 'вердикт «не сошлось» вынесен до чисел');
  const out = await work.results('shifted', l.id, { results, took: 100 });
  assert.strictEqual(out.accepted, 0, 'числа с неверного кадра не приняты');
  assert.deepStrictEqual(out.rejected, [{ n: 0, reason: 'frame' }]);
  assert.deepStrictEqual(await h0.promise, { server: true });
});

test('склейка: помощник отключён или кадр пришёл поздно — аренда из одних кадров закрыта, а числа без кадра не вешают замок', async (t) => {
  const rig = await composeRig(t, { frames: 4 });
  if (!rig) return;
  const { work } = rig;
  const ask = (i) => work.submit({ game: 'G', kind: 'compose', rel: rig.rels[i], key: `k${i}`, layers: rig.scenes[rig.hid(i)], type: 'thumb' });
  // (а) Склейку выключили, пока аренда из одного кадра открыта: места она не держит, кадр вернулся на доску
  const a = composeHelper(rig, 'a');
  a.gate();
  const w0 = ask(0);
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  const la = await work.lease('a', { max: 8, waitMs: 100 });
  assert.strictEqual(work.helpers.get('a').leases.size, 1);
  composeHelper(rig, 'a', { code: 'другой' }).gate();
  assert.strictEqual(work.helpers.get('a').leases.size, 0, 'аренда закрыта');
  assert.strictEqual(work.ready.length, 1, 'кадр вернулся в очередь');
  work.release([w0]);
  // (б) Поздний кадр от аренды, чью работу уже сняли: ответ late и аренда закрывается
  const b = composeHelper(rig, 'b');
  b.gate();
  const w1 = ask(1);
  await cUntil(() => work.ready.length === 1, 10000, 'второй рецепт');
  const lb = await work.lease('b', { max: 8, waitMs: 100 });
  for (const x of lb.blobs || []) b.cache.set(x.sha256, x.data);
  const made = await b.compose(lb.jobs[0]);
  work.release([w1]);
  const up = await work.frameUpload('b', lb.id, lb.jobs[0].n, made);
  assert.strictEqual(up.late, true);
  assert.strictEqual(work.helpers.get('b').leases.size, 0, 'поздний кадр закрыл аренду');
  // (в) Помощник прислал теги, а кадр не загрузил: ждущая склейка уходит серверу, замок снят
  const c = composeHelper(rig, 'c');
  c.gate();
  const hc = work.submit({ game: 'G', kind: 'compose', rel: rig.rels[2], key: 'k2', layers: rig.scenes[rig.hid(2)], type: 'thumb' });
  const ht = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[2], key: 'k2', layers: rig.scenes[rig.hid(2)] });
  await cUntil(() => work.ready.length === 1, 10000, 'третий рецепт');
  const lc = await work.lease('c', { max: 8, waitMs: 100 });
  const res = await c.handle(lc, { hooks: { skip: () => true } });
  await work.results('c', lc.id, { results: res, took: 100 });
  assert.deepStrictEqual(await ht.promise, { server: true });
  assert.deepStrictEqual(await hc.promise, { server: true }, 'склейку не ждут вечно');
  assert.strictEqual(work.composing.size, 0, 'замок кадра снят');
});

test('склейка: поздняя загрузка не сбивает счётчик готовых байт; кадр, что уже лежит по рецепту, не лишает помощника чисел', async (t) => {
  const rig = await composeRig(t, { frames: 2 });
  if (!rig) return;
  const { work } = rig;
  const h = composeHelper(rig, 'h');
  h.gate();
  const w0 = work.submit({ game: 'G', kind: 'compose', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)], type: 'thumb' });
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  const l = await work.lease('h', { max: 8, waitMs: 100 });
  for (const x of l.blobs || []) h.cache.set(x.sha256, x.data);
  const made = await h.compose(l.jobs[0]);
  // Аренду вернули, работа снова в ready, а кадр от неё всё же дошёл
  work.closeLease(work.leases.get(l.id), { penalty: false });
  assert.strictEqual(work.ready.length, 1);
  await work.frameUpload('h', l.id, l.jobs[0].n, made);
  await w0.promise;
  assert.strictEqual(work.readyBytes, 0, 'счётчик не ушёл в минус');
  assert.strictEqual(work.ready.length, 0);
});

test('разбор не встаёт: кадр доехал от прежней аренды, пока его читает следующая, — вторая аренда собирается, ответы доходят', async (t) => {
  const rig = await composeRig(t, { frames: 2 });
  if (!rig) return;
  const { work } = rig;
  const h = composeHelper(rig, 'h');
  h.gate();
  const hs = [0, 1].map((i) => work.submit({ game: 'G', kind: 'tags', rel: rig.rels[i], key: `k${i}`, layers: rig.scenes[rig.hid(i)] }));
  await cUntil(() => work.ready.length === 2, 10000, 'рецепты готовы');
  const l1 = await work.lease('h', { max: 2, waitMs: 100 });
  for (const x of l1.blobs || []) h.cache.set(x.sha256, x.data);
  const made = await h.compose(l1.jobs[0]);
  const first = work.leases.get(l1.id).jobs.get(0).work;
  work.closeLease(work.leases.get(l1.id), { penalty: false });
  // Вторая аренда читает слои этого же кадра, и тут доезжает загрузка от первой
  let open;
  let reading = false;
  const gate = new Promise((ok) => { open = ok; });
  for (const s of first.compose.sources) { const { read } = s; s.read = async () => { reading = true; await gate; return read(); }; }
  const second = work.lease('h', { max: 2, waitMs: 100 });
  second.catch(() => {});
  await cUntil(() => reading, 10000, 'вторая аренда читает кадр');
  assert.strictEqual((await work.frameUpload('h', l1.id, 0, made)).ok, true);
  assert.strictEqual(first.compose, null, 'рецепта у работы больше нет');
  open();
  const l2 = await second;
  assert.strictEqual(l2.jobs.length, 2);
  await work.results('h', l2.id, { results: await h.handle(l2), took: 100 });
  for (const x of await Promise.all(hs.map((y) => y.promise))) assert.ok(x.value, JSON.stringify(x));
  assert.deepStrictEqual([work.byFrame.size, work.composing.size], [0, 0]);
});

test('разбор не встаёт: первая аренда пропала молча вместе с кадрами: остальные ответы доходят, а через срок сервер склеивает и считает пропавшие, оба прохода кончаются', async (t) => {
  const rig = await composeRig(t, { frames: 10 });
  if (!rig) return;
  rig.setOption('picture_speed', 'fast');
  const { svc, work } = rig;
  let clock = 0;
  work.clock = () => clock;
  const warned = [];
  t.mock.method(console, 'warn', (m) => warned.push(m));
  const h = composeHelper(rig, 'h');
  h.gate();
  let lost = null;
  const lease = work.lease.bind(work);
  work.lease = async (...a) => {
    const l = await lease(...a);
    if (!l || lost) return l;
    lost = [...work.leases.get(l.id).jobs.values()].map((j) => j.work);
    work.leases.delete(l.id);
    work.helpers.get('h').leases.clear();
    return null;
  };
  let ended = false;
  Promise.all([svc.picturePass('G', 'embeds'), svc.picturePass('G', 'tags')]).then(() => { ended = true; });
  const stop = { done: false };
  const run = h.run(stop, { max: 4 });
  // На доске остались только пропавшие кадры и те, что ждут их замка (второй проход)
  const left = () => [...work.byFrame.values()].flatMap((s) => [...s]);
  await cUntil(() => lost && left().length && left().every((w) => lost.includes(w) || lost.some((x) => x.plan?.out === w.after)), 60000, 'остальное доделано');
  await cSleep(300);
  assert.ok(!ended && left().length >= lost.length, 'проходы ждут пропавшие кадры');
  work.sweep();
  clock += 16 * 60 * 1000;
  work.sweep();
  await cUntil(() => ended, 60000, 'проходы кончились');
  stop.done = true;
  await run;
  assert.ok(warned.some((m) => m.includes(`${lost.length} × `) && /аренды на доске нет/.test(m)), warned.join('\n'));
  const items = { embeds: (await fsp.readFile(svc.picturesPath('G'), 'utf8').then(JSON.parse)).items, tags: (await fsp.readFile(svc.tagsPath('G'), 'utf8').then(JSON.parse)).items };
  assert.deepStrictEqual([Object.keys(items.embeds).length, Object.keys(items.tags).length], [10, 10]);
  // Ответ — именно этого кадра
  for (const rel of rig.rels) assert.deepStrictEqual(items.tags[svc.visionKey(rel, 0, rig.scenes[rel.slice(4)])], svc.tags.finish(rig.rawOf(await fsp.readFile((await rig.plan(rel)).thumb))), rel);
  assert.deepStrictEqual([work.byFrame.size, work.composing.size, work.planning, work.preparing], [0, 0, 0, 0]);
});

test('склейка: кадр отвергнут сверкой по одной аренде — числа того же кадра по другой аренде не принимаются, их считает сервер', async (t) => {
  const rig = await composeRig(t, { frames: 2 });
  if (!rig) return;
  const { work } = rig;
  Object.assign(work.composeChecks, { start: 1, other: 1 });
  const h = composeHelper(rig, 'h', { tweak: (layers) => { layers[1].x += 40; } });
  h.gate();
  const tags = work.submit({ game: 'G', kind: 'tags', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)] });
  await cUntil(() => work.ready.length === 1, 10000, 'рецепт готов');
  const l1 = await work.lease('h', { max: 1, waitMs: 100 });
  for (const x of l1.blobs) h.cache.set(x.sha256, x.data);
  const made = await h.compose(l1.jobs[0]);
  const { work: w } = work.leases.get(l1.id).jobs.get(0);
  work.closeLease(work.leases.get(l1.id), { penalty: false });
  const l2 = await work.lease('h', { max: 1, waitMs: 100 });
  assert.strictEqual(l2.jobs[0].type, 'frame');
  // Кадр доезжает по обеим арендам, сверка его отвергает, и только потом приходят числа второй
  await work.frameUpload('h', l1.id, 0, made);
  assert.ok(w.checking, 'кадр на сверке');
  assert.deepStrictEqual(await work.frameUpload('h', l2.id, 0, made), { ok: true, late: true });
  await cUntil(() => !w.checking, 20000, 'сверка кончилась');
  assert.strictEqual(work.helpers.get('h').compare.miss, 1);
  await work.results('h', l2.id, { results: [h.numbers(l2.jobs[0], made.thumb)], took: 100 });
  assert.deepStrictEqual(await tags.promise, { server: true }, 'числа с чужого кадра в файл не идут');
  assert.deepStrictEqual([work.byFrame.size, work.composing.size], [0, 0]);
});

test('разбор не встаёт: «Тихо», лист анимации — нарезка для рецепта и склейка, что держит ход кадров, друг друга не ждут; лист режется один раз', async (t) => {
  const rig = await composeRig(t, { frames: 2 });
  if (!rig) return;
  const { svc } = rig;
  const sheet = 'img/pictures/bg0.png';
  let free;
  const first = svc.pictureTurn(() => new Promise((ok) => { free = ok; }));
  // За ходом стоят склейка сервера (renderFrames зовёт нарезку, уже держа ход) и нарезка для рецепта доски
  const own = svc.pictureTurn(() => svc.sheetCells('G', sheet, 2, 'h', 0));
  const recipe = svc.sheetCells('G', sheet, 2, 'h', 1, (fn) => svc.pictureTurn(fn));
  await cUntil(() => svc.frameTurns.waiting.length === 2, 10000, 'оба в очереди');
  let cuts = 0;
  const image = svc.image.bind(svc);
  svc.image = (...a) => { cuts++; return image(...a); };
  free();
  await first;
  let done = null;
  Promise.all([own, recipe]).then((r) => { done = r; });
  await cUntil(() => done, 20000, 'обе нарезки кончились');
  assert.deepStrictEqual([done[0], cuts, svc.cellJobs.size, svc.frameTurns.busy], [done[1], 1, 0, false]);
});

test('склейка: ошибка записи кадра не из-за диска — подписанный 500 write; маршрут с лишними цифрами в номере не висит', async (t) => {
  const rig = await composeRig(t, { frames: 2 });
  if (!rig) return;
  const wire = await wireRig(t, { work: rig.work });
  const P = wire.P;
  const w = await wireHelper(rig, wire);
  const handle = rig.work.submit({ game: 'G', kind: 'tags', rel: rig.rels[0], key: 'k0', layers: rig.scenes[rig.hid(0)] });
  const { got } = await w.lease();
  const job = got.head.jobs[0];
  const made = await w.h.compose(job);
  const body = P.packFrame(made.thumb, made.frame);
  const orig = rig.svc.writeFrame;
  rig.svc.writeFrame = async () => { throw Object.assign(new Error('io'), { code: 'EIO' }); };
  const r = await w.post(got.head.lease, job.n, body);
  assert.deepStrictEqual([r.status, r.json?.reason, r.signOk], [500, 'write', true]);
  rig.svc.writeFrame = orig;
  const long = await Promise.race([w.post(got.head.lease, '0000001', body), cSleep(8000).then(() => 'завис')]);
  assert.notStrictEqual(long, 'завис', 'запрос не повис');
  assert.ok(long.status === 404 || long.status === 401, `не маршрут кадра: ${long.status}`);
  rig.work.release([handle]);
});
