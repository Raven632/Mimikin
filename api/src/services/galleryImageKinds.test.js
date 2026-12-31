const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');

// Что внутри картинки и какой она вид: JPEG под именем .rpgmvp (размер из SOF, а не мусор из «IHDR»), PNG без прозрачности
// (RGB и серый без tRNS — не прозрачный слой, как бы ни сжимались), tRNS у RGB — прозрачность. Картинки — синтетические байты:
// ffmpeg их не разбирает, замеры подменяем

const KEY = '00112233445566778899aabbccddeeff';
const keyBytes = Buffer.from(KEY, 'hex');

// Зашифровать как RPG Maker MV: заголовок 16 байт и первые 16 байт файла, сложенные с ключом
function encrypt(buf) {
    const out = Buffer.from(buf);
    for (let i = 0; i < 16; i++) out[i] ^= keyBytes[i];
    return Buffer.concat([Buffer.from('5250474d560000000003010000000000', 'hex'), out]);
}

// PNG: подпись, IHDR (тип цвета type), необязательные блоки до данных (extra) и хвост до size байт (плотность по байтам)
function png(w, h, type, { size = 0, extra = [], uniq = 0 } = {}) {
    const ihdr = Buffer.alloc(25);
    ihdr.writeUInt32BE(13, 0); ihdr.write('IHDR', 4, 'latin1'); ihdr.writeUInt32BE(w, 8); ihdr.writeUInt32BE(h, 12);
    ihdr[16] = 8; ihdr[17] = type;
    const chunk = (name, len) => { const c = Buffer.alloc(12 + len); c.writeUInt32BE(len, 0); c.write(name, 4, 'latin1'); return c; };
    const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, ...extra.map(([n, len]) => chunk(n, len)), chunk('IDAT', 16)];
    let b = Buffer.concat(parts);
    if (size > b.length) b = Buffer.concat([b, Buffer.alloc(size - b.length)]);
    b.writeUInt32BE(uniq, b.length - 4);
    return b;
}

// JPEG: SOI, APP1 «Exif» (как у кадров Briar Gate: байты 16–23 — 00000008 00010112) с добавкой pad байт, DQT, SOF0 w×h, SOS
function jpeg(w, h, { pad = 0, size = 0 } = {}) {
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from('4d4d002a0000000800010112000300000001000100000000', 'hex'), Buffer.alloc(pad)]);
    const app1 = Buffer.alloc(4); app1[0] = 0xff; app1[1] = 0xe1; app1.writeUInt16BE(exif.length + 2, 2);
    const dqt = Buffer.concat([Buffer.from([0xff, 0xdb, 0x00, 0x43, 0x00]), Buffer.alloc(64, 1)]);
    const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
    const sos = Buffer.from([0xff, 0xda, 0x00, 0x0c, 0x03, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]);
    let b = Buffer.concat([Buffer.from([0xff, 0xd8]), app1, exif, dqt, sof, sos]);
    if (size > b.length) b = Buffer.concat([b, Buffer.alloc(size - b.length - 2, 0x55), Buffer.from([0xff, 0xd9])]);
    return b;
}

test('imageHead: настоящий IHDR, JPEG по маркеру SOF (и за началом файла), tRNS у RGB', async (t) => {
    const ih = require('../utils/imageHead.js');
    const { headOf, decrypt } = require('../utils/rpgCrypt.js');
    assert.ok(ih.ihdrOk(png(200, 100, 6)));
    // Начало зашифрованного JPEG без ключа: первые 16 байт сложены с ключом, поля «IHDR» — байты Exif
    const head = decrypt(encrypt(jpeg(1600, 900)).subarray(0, 4096));
    assert.ok(headOf(encrypt(jpeg(1600, 900))));
    assert.deepStrictEqual([head.readUInt32BE(16), head.readUInt32BE(20)], [8, 65810], 'так выглядел мусорный размер');
    assert.ok(!ih.ihdrOk(head), 'поля IHDR невозможные — это не PNG');
    assert.deepStrictEqual(ih.jpegHead(jpeg(1600, 900)), { w: 1600, h: 900 });
    assert.strictEqual(ih.jpegHead(jpeg(1600, 900, { pad: 9000 }).subarray(0, 4096)), null, 'SOF за прочитанным — не знаем');
    assert.strictEqual(ih.hasTrns(png(10, 10, 2, { extra: [['tRNS', 6]] })), true);
    assert.strictEqual(ih.hasTrns(png(10, 10, 2, { extra: [['gAMA', 4]] })), false);
    assert.strictEqual(ih.hasTrns(png(10, 10, 2, { extra: [['iCCP', 8000]] }).subarray(0, 4096)), null, 'до данных не дочитали');
    // Из файла: зашифрованный JPEG с длинным Exif — с ключом игры дочитываем; чужой ключ — не JPEG; PNG — не наше
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'imagehead-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    const enc = path.join(dir, 'be0.rpgmvp');
    await fsp.writeFile(enc, encrypt(jpeg(1600, 900, { pad: 11000, size: 200000 })));
    const encHead = (await fsp.readFile(enc)).subarray(0, 4096);
    assert.deepStrictEqual(await ih.jpegFileSize(enc, KEY, encHead), { w: 1600, h: 900, jpeg: true });
    assert.deepStrictEqual(await ih.jpegFileSize(enc, KEY), { w: 1600, h: 900, jpeg: true });
    assert.strictEqual(await ih.jpegFileSize(enc, 'ffeeddccbbaa99887766554433221100', encHead), null);
    const plain = path.join(dir, 'bg.png');
    await fsp.writeFile(plain, png(200, 100, 2));
    assert.strictEqual(await ih.jpegFileSize(plain, KEY, await fsp.readFile(plain)), null);
});

test('pngSize и imageSize: JPEG под .rpgmvp — не 8×65810, простой JPEG — размер; RGB и серый без tRNS — noAlpha, с tRNS — прозрачные', async (t) => {
    const gallery = require('./gallery.js');
    const { pngSize, imageSize, isAnimated } = gallery;
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-size-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    // Зашифрованный JPEG с Exif длиннее прочитанного начала: размер — по файлу и ключу игры
    const encJpeg = encrypt(jpeg(1600, 900, { pad: 11000, size: 100000 }));
    const encJpegHead = encJpeg.subarray(0, 4096);
    await fsp.writeFile(path.join(dir, 'be0.rpgmvp'), encJpeg);
    assert.deepStrictEqual(await imageSize(path.join(dir, 'be0.rpgmvp'), encJpegHead, KEY), { w: 1600, h: 900, jpeg: true });
    assert.strictEqual(isAnimated(encJpegHead), false);
    // Зашифрованный PNG с ключом — тот же ответ, что без ключа; простой JPEG с длинным Exif — дочитывается
    const encPng = encrypt(png(200, 100, 6));
    await fsp.writeFile(path.join(dir, 'a.rpgmvp'), encPng);
    assert.deepStrictEqual(await imageSize(path.join(dir, 'a.rpgmvp'), encPng.subarray(0, 4096), KEY), { w: 200, h: 100, alpha: true });
    const longExif = jpeg(320, 200, { pad: 9000 });
    await fsp.writeFile(path.join(dir, 'c.jpg'), longExif);
    assert.deepStrictEqual(await imageSize(path.join(dir, 'c.jpg'), longExif.subarray(0, 4096), ''), { w: 320, h: 200, jpeg: true });
    // Уже расшифрованный ключом (так картинку отдаёт image()) и простой .jpg — размер по SOF, прозрачности нет
    assert.deepStrictEqual(pngSize(gallery.decrypt(encrypt(jpeg(1600, 900, { pad: 11000 })), KEY)), { w: 1600, h: 900, jpeg: true, noAlpha: true });
    assert.deepStrictEqual(pngSize(jpeg(320, 200)), { w: 320, h: 200, jpeg: true, noAlpha: true });
    assert.strictEqual(pngSize(jpeg(320, 200, { pad: 9000 }).subarray(0, 4096)), null);
    assert.deepStrictEqual(pngSize(png(200, 100, 2)), { w: 200, h: 100, noAlpha: true });
    assert.deepStrictEqual(pngSize(png(200, 100, 0)), { w: 200, h: 100, noAlpha: true });
    assert.deepStrictEqual(pngSize(png(200, 100, 2, { extra: [['tRNS', 6]] })), { w: 200, h: 100, alpha: true });
    assert.deepStrictEqual(pngSize(png(200, 100, 6)), { w: 200, h: 100, alpha: true });
    assert.deepStrictEqual(pngSize(png(200, 100, 3, { extra: [['PLTE', 30], ['tRNS', 10]] })), { w: 200, h: 100, alpha: true, palette: true });
    assert.deepStrictEqual(pngSize(png(200, 100, 3, { extra: [['PLTE', 30]] })), { w: 200, h: 100, palette: true });
    assert.deepStrictEqual(pngSize(png(200, 100, 2, { extra: [['iCCP', 8000]] }).subarray(0, 4096)), { w: 200, h: 100 }, 'tRNS не видно — ни прозрачной, ни сплошной');
    // Зашифрованный PNG по-прежнему читается без ключа
    assert.deepStrictEqual(pngSize(encrypt(png(200, 100, 6))), { w: 200, h: 100, alpha: true });
});

test('JPEG внутри: пол из карты и перевод картинок не берут мусорный размер', () => {
    const mapFloor = require('./mapFloor.js');
    const { pngInfo } = require('../utils/picturetext.js');
    assert.deepStrictEqual(mapFloor.pngSize(jpeg(640, 480)), { w: 640, h: 480 });
    assert.deepStrictEqual(mapFloor.pngSize(png(48, 48, 6)), { w: 48, h: 48 });
    assert.strictEqual(pngInfo(encrypt(jpeg(1600, 900)).subarray(0, 4096), 'be0.rpgmvp'), null);
    assert.strictEqual(pngInfo(encrypt(png(200, 100, 6)).subarray(0, 4096), 'a.rpgmvp').w, 200);
});

test('галерея: JPEG под .rpgmvp — полноэкранная CG; сплошной RGB, который хорошо сжимается, — CG, если его показывает событие; чёрный лист и прозрачный слой — слои', async (t) => {
    const { GalleryService } = require('./gallery.js');
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-kinds-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const game = path.join(root, 'G');
    for (const d of ['img/pictures', 'data']) await fsp.mkdir(path.join(game, d), { recursive: true });
    const W = 200, H = 100;
    const pic = (n) => path.join(game, 'img', 'pictures', n);
    // Кадр-JPEG: Exif длиннее 4 КБ, как у be0…be5 Briar Gate; плотность 5 байт на точку — плотная CG
    await fsp.writeFile(pic('be0.rpgmvp'), encrypt(jpeg(W, H, { pad: 11000, size: 100000 })));
    // RGB без альфы, 0,1 байта на точку (реже DENSE): кадр сцены «мужчина в окне на сером фоне»
    await fsp.writeFile(pic('D2-E.rpgmvp'), encrypt(png(W, H, 2, { size: 2000, uniq: 1 })));
    // Такой же, но событие его не показывает: как раньше — слой
    await fsp.writeFile(pic('unseen.rpgmvp'), encrypt(png(W, H, 2, { size: 2000, uniq: 2 })));
    // Логотип на ровном белом фоне той же плотности: показан событием, но разброс яркости мал — слой (FLAT_OPAQUE_SPREAD)
    await fsp.writeFile(pic('logo.rpgmvp'), encrypt(png(W, H, 2, { size: 2000, uniq: 5 })));
    // Чёрный лист: легче FLAT_BYTES — затемнение, слой
    await fsp.writeFile(pic('blackscr.rpgmvp'), encrypt(png(W, H, 2, { size: 100, uniq: 3 })));
    // RGB с цветом-ключом tRNS и та же плотность — прозрачный, замер видит мало рисунка: слой
    await fsp.writeFile(pic('glow.rpgmvp'), encrypt(png(W, H, 2, { size: 2000, uniq: 4, extra: [['tRNS', 6]] })));
    await fsp.writeFile(path.join(game, 'data', 'System.json'), JSON.stringify({ encryptionKey: KEY, hasEncryptedImages: true, advanced: { screenWidth: W, screenHeight: H } }));
    const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
    const show = (name) => c(231, [1, name, 0, 0, 0, 0, 100, 100, 255, 0]);
    const say = (s) => [c(101, ['', 0, 0, 2]), c(401, [s])];
    await fsp.writeFile(path.join(game, 'data', 'CommonEvents.json'), JSON.stringify([null,
        { id: 1, name: 'окно', list: [show('D2-E'), ...say('раз'), show('blackscr'), ...say('два'), show('glow'), ...say('три'), c(0)] },
        { id: 2, name: 'крыша', list: [show('be0'), ...say('раз'), ...say('два'), c(0)] },
        { id: 3, name: 'заставка', list: [show('logo'), ...say('раз'), c(0)] }]));
    await fsp.writeFile(path.join(game, 'data', 'MapInfos.json'), '[null]');
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.thumb = async (id, rel) => rel;
    svc.vision = { available: false, version: 'v', score: async () => 0.9 };
    svc.tonesOf = async () => [120, 60];
    // Замер: сплошной RGB закрывает экран целиком (тона как у D2-* Briar Gate и у логотипа кружка Juniper Hollow); tRNS-лист — дымка с краю
    const full = { share: 1, cols: 1, box: [0, 0, 1, 1], visible: 1 };
    const measure = { 'D2-E': { ...full, tones: [204, 45] }, unseen: { ...full, tones: [204, 45] }, logo: { ...full, tones: [241, 34] },
        glow: { share: 0.05, cols: 0.2, box: [0.8, 0, 1, 1], visible: 0.2, tones: [30, 20] } };
    const asked = [];
    svc.opaqueShare = async (file) => { const n = path.basename(file).replace(/\.rpgmvp$/, ''); asked.push(n); return measure[n] || { share: 1, cols: 1, box: [0, 0, 1, 1], visible: 1, tones: [100, 50] }; };
    const quiet = [t.mock.method(console, 'log', () => {}), t.mock.method(console, 'warn', () => {})];
    const index = await svc.runBuild('G', { done: 0, total: 0 });
    quiet.forEach((m) => m.mock.restore());
    const albumsOf = (n) => index.albums.filter((a) => a.files.some((f) => f.endsWith(`/${n}.rpgmvp`)));
    const kinds = (n) => albumsOf(n).map((a) => a.kind);
    assert.deepStrictEqual(index.screen, { w: W, h: H });
    assert.ok(kinds('be0').length && kinds('be0').every((k) => k === 'cg'), `JPEG во весь экран — CG: ${JSON.stringify(albumsOf('be0'))}`);
    assert.ok(albumsOf('be0').every((a) => a.w === W && a.h === H), 'размер из SOF, а не 8×65810');
    assert.ok(kinds('D2-E').length && kinds('D2-E').every((k) => k === 'cg'), `сплошной RGB, показанный событием, — CG: ${JSON.stringify(albumsOf('D2-E'))}`);
    assert.deepStrictEqual(kinds('unseen'), ['layer'], 'событие не показывает — как раньше');
    assert.deepStrictEqual(kinds('logo'), ['layer'], 'ровный фон с надписью — не кадр сцены');
    assert.deepStrictEqual(kinds('blackscr'), ['layer'], 'чёрный лист легче FLAT_BYTES — затемнение');
    assert.deepStrictEqual(kinds('glow'), ['layer'], 'RGB с tRNS прозрачный: по замеру мало рисунка — слой');
    assert.ok(!asked.includes('blackscr') && !asked.includes('unseen'), `не меряем то, что слоем и останется: ${asked}`);
});

const c = (code, parameters = [], indent = 0) => ({ code, parameters, indent });
const show = (n, name, op = 255, x = 0, y = 0, indent = 0) => c(231, [n, name, 0, 0, x, y, 100, 100, op, 0], indent);
const say = (s, indent = 0) => [c(101, ['', 0, 0, 2], indent), c(401, [s], indent)];

test('галерея: размер экрана — из вложенных параметров плагина, с переведёнными ключами; CG чуть больше экрана и CG со сдвигом его не растягивают', async (t) => {
    const { GalleryService } = require('./gallery.js');
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-screen-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    await fsp.mkdir(path.join(root, 'js'));
    const screen = async (plugins, entries = new Map(), list = []) => {
        await fsp.writeFile(path.join(root, 'js', 'plugins.js'), `var $plugins = ${JSON.stringify(plugins.map(([name, parameters, status = true]) => ({ name, status, description: '', parameters })))};`);
        return new GalleryService().screenFor(root, entries, [{ list }]);
    };
    const core = ['YEP_CoreEngine', { 'Screen Width': '816', 'Screen Height': '624' }];
    const nested = (Enabled) => ['Tools', { 'Screen Resolution': JSON.stringify({ Enabled, Width: '1280', Height: '720' }) }];
    assert.deepStrictEqual(await screen([core, nested('true')]), { w: 1280, h: 720 }, 'размер вложен в структуру');
    assert.deepStrictEqual(await screen([core, nested('false')]), { w: 816, h: 624 }, 'структура выключена');
    assert.deepStrictEqual(await screen([core, ['Mini', { Size: JSON.stringify({ Width: '240', Height: '160' }) }]]), { w: 816, h: 624 }, 'размер окна плагина — не экран');
    assert.deepStrictEqual(await screen([core, ['Core', { '屏幕宽度': '1280', '屏幕高度': '720' }]]), { w: 1280, h: 720 }, 'ключи переведены');
    const cgs = (w, h) => new Map(Array.from({ length: 40 }, (_, i) => [`img/pictures/cg${i}.png`, { w, h }]));
    const shows = (x, y) => Array.from({ length: 20 }, (_, i) => show(1, `cg${i}`, 255, x, y));
    assert.deepStrictEqual(await screen([core], cgs(832, 636), shows(0, 0)), { w: 816, h: 624 }, 'на 2 % больше — тот же экран');
    assert.deepStrictEqual(await screen([core], cgs(1000, 750), shows(-90, -60)), { w: 816, h: 624 }, 'CG с запасом: сдвинуты влево-вверх и закрывают экран');
    assert.deepStrictEqual(await screen([core], cgs(1000, 750), shows(0, 0)), { w: 1000, h: 750 }, 'без сдвига экран растянут');
});

test('isFrameSequence: номера ровно через 2–4 — анимация из прореженных кадров; через 10, вперемешку и короче — нет', () => {
    const { isFrameSequence } = require('./gallery.js');
    const seq = (n, step, from = 1) => Array.from({ length: n }, (_, i) => `img/pictures/run 0_${String(from + i * step).padStart(3, '0')}.png`);
    const is = (list) => isFrameSequence(list, () => '1x1');
    assert.deepStrictEqual([is(seq(12, 2, 412)), is(seq(20, 4)), is(seq(11, 2)), is(seq(20, 10)), is([...seq(12, 2), ...seq(3, 7, 40)])], [true, true, false, false, false]);
});

// Игра: pics — имя → [ширина, высота, замер opaqueShare, байт на точку], events — общие события, maps — события карт. vision — оценка
// распознавания каждому кадру, который сборка отложила на пробу: собираем ещё раз уже с ней. scores — имя картинки → её оценка, names —
// номер карты → её название, plugins — записи plugins.js, files — путь в игре → байты, more — события второй сборки поверх первой.
// Возвращает оглавление и вид файла
async function build(t, { screen, pics, events, maps = {}, names = {}, plugins = null, files = {}, scores = null, vision = 0, more = null }) {
    const { GalleryService } = require('./gallery.js');
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gallery-build-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const game = path.join(root, 'G');
    await fsp.mkdir(path.join(game, 'data'), { recursive: true });
    let uniq = 0;
    for (const [name, [w, h, , density = 0.2]] of Object.entries(pics)) {
        const file = path.join(game, 'img', 'pictures', `${name}.png`);
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(file, png(w, h, 6, { size: Math.round(w * h * density), uniq: ++uniq }));
    }
    const J = (n, x) => fsp.writeFile(path.join(game, 'data', n), JSON.stringify(x));
    for (const [rel, bytes] of Object.entries(files)) {
        await fsp.mkdir(path.dirname(path.join(game, rel)), { recursive: true });
        await fsp.writeFile(path.join(game, rel), bytes);
    }
    if (plugins) {
        await fsp.mkdir(path.join(game, 'js'), { recursive: true });
        await fsp.writeFile(path.join(game, 'js', 'plugins.js'), `var $plugins = ${JSON.stringify(plugins)};`);
    }
    await J('System.json', { advanced: { screenWidth: screen[0], screenHeight: screen[1] } });
    const commons = (list) => J('CommonEvents.json', [null, ...list.map((ev, i) => (ev ? { id: i + 1, name: ev[0], trigger: 0, list: [...ev.slice(1).flat(), c(0)] } : null))]);
    await commons(events);
    const ids = Object.keys(maps).map(Number);
    await J('MapInfos.json', [null, ...ids.map((id) => ({ id, name: names[id] || `M${id}`, parentId: 0, order: id }))]);
    for (const id of ids) {
        await J(`Map${String(id).padStart(3, '0')}.json`, { width: 1, height: 1, tilesetId: 1, data: [0, 0, 0, 0, 0, 0], events: [null,
            ...maps[id].map((list, i) => ({ id: i + 1, name: `EV${i + 1}`, x: 0, y: 0, pages: [{ conditions: {}, image: {}, list: [...list.flat(), c(0)] }] }))] });
    }
    const svc = new GalleryService();
    svc.setDependencies({ gamesDir: root, mediaDir: path.join(root, '_media') });
    svc.thumb = async (id, rel) => rel;
    svc.vision = { available: !!vision, version: 'v', score: async () => vision };
    svc.visionPass = async () => {};
    const measured = (file) => pics[path.relative(path.join(game, 'img', 'pictures'), file).replace(/\\/g, '/').replace(/\.png$/, '')]?.[2];
    svc.tonesOf = async (file) => measured(file)?.tones || [120, 60];
    svc.opaqueShare = async (file) => {
        const m = measured(file);
        return { share: 1, cols: 1, box: [0, 0, 1, 1], visible: 1, tones: [100, 50], ...m };
    };
    const quiet = [t.mock.method(console, 'log', () => {}), t.mock.method(console, 'warn', () => {})];
    let index = await svc.runBuild('G', { done: 0, total: 0 });
    if (vision) {
        const now = await svc.scenesOf('G');
        const scores = Object.fromEntries((index.visionProbe || []).flat().map((f) => [svc.visionKey(f, 0, now[f.slice(4)]), vision]));
        await fsp.writeFile(svc.visionPath('G'), JSON.stringify({ version: svc.vision.version, scores, embeds: {} }));
        index = await svc.runBuild('G', { done: 0, total: 0 });
    }
    if (scores) {
        const known = {};
        for (const [name, x] of Object.entries(scores)) known[svc.visionKey(`img/pictures/${name}.png`, (await fsp.stat(path.join(game, 'img', 'pictures', `${name}.png`))).size, null)] = x;
        await fsp.writeFile(svc.visionPath('G'), JSON.stringify({ version: svc.vision.version, scores: known, embeds: {} }));
        index = await svc.runBuild('G', { done: 0, total: 0 });
    }
    const first = index;
    if (more) {
        await fsp.writeFile(svc.indexPath('G'), JSON.stringify(index));
        await commons(more);
        index = await svc.runBuild('G', { done: 0, total: 0 });
    }
    quiet.forEach((m) => m.mock.restore());
    const recipes = JSON.parse(await fsp.readFile(svc.scenesPath('G'), 'utf8').catch(() => '{}'));
    const kinds = (name) => [...new Set(index.albums.filter((a) => a.files.some((f) => f === `img/pictures/${name}.png`
        || (recipes[f.replace('@cg/', '')] || []).some?.((l) => l.rel === `img/pictures/${name}.png`))).map((a) => a.kind))];
    return { index, recipes, kinds, first, svc };
}

test('галерея: картинка сцены не по размеру экрана — CG по «CG» в имени, повёрнутому холсту или показам; персонаж разговора и набор одного роста — «Персонажи», как и альбом, чей замер сорвался', async (t) => {
    const body = { share: 0.45, cols: 0.8, box: [0.1, 0, 0.9, 1], visible: 0.5 };
    const tall = [160, 200, body];
    const pics = { NCG_1: tall, NCG_2: tall, duo1: [150, 200, body], duo2: [200, 150, body], rest1: [170, 200, body], rest2: [170, 200, body],
        mia1: [155, 200, body], mia2: [155, 200, body], thin1: [165, 200, { share: 0.15, cols: 0.3 }], thin2: [165, 200, { share: 0.15, cols: 0.3 }],
        lost1: [148, 200, { failed: true }], lost2: [148, 200, { failed: true }], solo: [145, 200, body], 'cast/ann1': tall, 'cast/ann2': tall, 'cast/bob1': tall, 'cast/bob2': tall, 'cast/kim1': tall, 'cast/kim2': tall };
    const line = (...names) => names.flatMap((n) => [show(1, n), ...say(n)]);
    const { kinds } = await build(t, { screen: [400, 200], pics, events: [
        ['a', line('NCG_1', 'NCG_2')], ['b', line('duo1', 'duo2')], ['c', line('rest1', 'rest2')], ['f', line('lost1', 'lost2')], ['d', line('thin1', 'thin2', 'solo')],
        ...[1, 2, 3, 4, 5].map((k) => [`talk${k}`, line('mia1', 'mia2')]), ['e', line('cast/ann1', 'cast/ann2')]] });
    for (const n of ['NCG_1', 'NCG_2', 'duo1', 'rest1', 'rest2']) assert.deepStrictEqual(kinds(n), ['cg'], n);
    for (const n of ['lost1', 'lost2', 'mia1', 'mia2', 'thin1', 'thin2', 'solo', 'cast/ann1', 'cast/ann2']) assert.deepStrictEqual(kinds(n), ['portrait'], n);
});

test('галерея: узкая фигура на холсте во весь экран — CG, когда это серия одной сцены или анимация, которую зовут отовсюду; выбор одежды и говорящий персонаж — слои', async (t) => {
    const figure = { share: 0.2, cols: 0.3, box: [0.6, 0, 0.95, 1], visible: 0.25 };
    const pics = {};
    for (const n of ['sit1', 'sit2', 'loop1', 'loop2', 'loop3', 'loop4', 'dress1', 'dress2', 'dress3', 'dress4', 'talk1', 'talk2', 'lone', 'cut-in1', 'cut-in2']) pics[n] = [400, 200, figure];
    const calls = (id) => c(117, [id]);
    const branch = (n) => [c(111, [0, n, 0]), show(1, `dress${n}`, 255, 0, 0, 1), c(0, [], 1), c(412)];
    const { kinds } = await build(t, { screen: [400, 200], pics, events: [
        ['loop', [1, 2, 3, 4].flatMap((n) => [show(1, `loop${n}`), c(230, [20])])], ['dress', [1, 2, 3, 4].flatMap(branch), ...say('…')],
        ['sit', show(1, 'sit1'), say('раз'), show(1, 'sit2'), say('два')], ['one', show(1, 'lone'), say('три')], ['cut', show(1, 'cut-in1'), say('бой'), show(1, 'cut-in2'), say('бой')]],
    maps: Object.fromEntries([1, 2, 3, 4, 5].map((m) => [m, [[calls(1), calls(2), show(3, 'talk1'), say('привет'), show(3, 'talk2'), say('пока')]]])) });
    for (const n of ['sit1', 'sit2', 'loop1', 'loop4']) assert.ok(kinds(n).length && !kinds(n).includes('layer'), `${n}: ${kinds(n)}`);
    for (const n of ['dress1', 'dress4', 'talk1', 'talk2', 'lone', 'cut-in1']) assert.deepStrictEqual(kinds(n), ['layer'], n);
});

test('галерея: почти пустые «персонажи» — слои, лёгкая фигура остаётся; набор одного роста не распадается', async (t) => {
    const dot = [160, 200, { share: 0, cols: 0, visible: 0.02, box: [0.4, 0.3, 0.5, 0.4] }, 0.05];
    const pics = { weapon: dot, figure: [160, 200, { share: 0.1, cols: 0.4, visible: 0.15 }, 0.05], 'eyes/glad': dot, 'eyes/calm': dot, 'eyes/mad': dot };
    const { index, kinds } = await build(t, { screen: [400, 200], pics, events: [['a', say('…')]] });
    assert.deepStrictEqual([kinds('weapon'), kinds('figure'), kinds('eyes/glad')], [['layer'], ['portrait'], ['layer']]);
    assert.strictEqual(index.albums.filter((a) => a.files.some((f) => f.includes('/eyes/'))).length, 1);
});

test('галерея: одноцветная полоса — не основа кадра: полоса с говорящим персонажем — диалог, кадры сцены и врезка на той же полосе остаются CG; вторая сцена на кадрах первой — её гость, а не диалог', async (t) => {
    const part = { share: 0.1, cols: 0.2, box: [0.3, 0.2, 0.6, 0.6], visible: 0.2 };
    const band = [400, 200, { share: 0.25, cols: 0, visible: 0.33, tones: [4, 13] }, 0.01];
    const pics = { band, tatie_ann1: [400, 200, part, 0.05], tatie_ann2: [400, 200, part, 0.05], b1_body: [400, 200, part, 0.05], b1_face1: [400, 200, part, 0.05], b1_face2: [400, 200, part, 0.05], mini: [400, 200, part, 0.05] };
    const talk = [show(1, 'band', 140), show(2, 'tatie_ann1'), say('раз'), show(2, 'tatie_ann2'), say('два')];
    const { index, recipes } = await build(t, { screen: [400, 200], pics, vision: 0.9, events: [['talk', ...talk],
        ['scene', ...talk, show(2, 'b1_body'), show(3, 'b1_face1'), say('три'), show(3, 'b1_face2'), say('четыре')],
        ['again', ...talk, show(2, 'b1_body'), show(3, 'b1_face1'), ...Array.from({ length: 8 }, (_, i) => say(`снова ${i}`)), show(3, 'b1_face2'), say('конец')],
        ['inset', ...talk, show(3, 'mini'), say('пять')]] });
    const layers = (f) => (recipes[f.replace('@cg/', '')] || []).map((l) => path.basename(l.rel, '.png'));
    const frames = index.albums.filter((a) => a.kind === 'cg').flatMap((a) => a.files.filter((f) => f.startsWith('@cg/')).map(layers));
    assert.ok(frames.some((l) => l.includes('b1_body')), 'сцена на полосе осталась');
    assert.deepStrictEqual(frames.filter((l) => l.some((n) => n.startsWith('tatie_'))), [['band', 'tatie_ann2', 'mini']], 'персонаж на полосе — не CG, врезка сцены рядом с ним — CG');
    assert.deepStrictEqual(index.albums.filter((a) => a.kind === 'dialogue' && a.script).map((a) => a.key.split('/').pop()), ['talk'], 'в диалогах — только разговор');
    assert.deepStrictEqual(index.albums.filter((a) => a.scenes).map((a) => a.scenes.map((g) => g.t)), [['раз', 'again']]);
});

const CG = { share: 1, cols: 1, visible: 1 };
const talk = (name, ...lines) => [show(1, name), ...lines.flatMap((l) => say(l))];
const rowsOf = (index) => index.albums.filter((a) => a.script && a.kind !== 'dialogue').flatMap((a) => (a.scenes?.length ? a.scenes.map((g) => ({ t: g.t, o: g.o })) : [{ t: a.title || a.key.split('/').pop(), o: a.o }]))
    .sort((a, b) => a.o - b.o).map((r) => r.t);

test('галерея: «Без сцены» судим по картинке — CG остаётся, экраны меню уходят в «Прочее»; кадр, под которым говорят, — CG и с низкой оценкой', async (t) => {
    const pics = Object.fromEntries(['board', 'lake', 'forest', 'letter', 'shop'].map((n) => [n, [400, 200, CG]]));
    const { index, kinds } = await build(t, { screen: [400, 200], pics, events: [['a', talk('letter', 'раз', 'два')]],
        scores: { board: 0.05, lake: 0.9, forest: 0.8, letter: 0.1, shop: 0.02 } });
    const names = (key) => (index.albums.find((a) => a.key === key)?.files || []).map((f) => path.basename(f, '.png'));
    assert.deepStrictEqual([names('loose'), names('loose#other')], [['forest', 'lake', 'letter'], ['board', 'shop']]);
    assert.deepStrictEqual([kinds('lake'), kinds('board')], [['cg'], ['other']]);
    for (const a of index.albums) assert.ok(!a.files.length || a.files.includes(a.cover), `обложка ${a.key} — из своего альбома`);
});

test('галерея: свои враги и крупные лица — группа в конце «Персонажей»; комплект RPG Maker, мелочь, пустые холсты и листы лиц не берём', async (t) => {
    const at = (w, h, uniq, size = 40000) => png(w, h, 6, { size, uniq });
    const { index } = await build(t, { screen: [400, 200], pics: { hero: [150, 200, { share: 0.5, cols: 0.5, visible: 0.5 }] }, events: [['a', say('…')]], files: {
        'img/enemies/Baron_1.png': at(500, 600, 1), 'img/enemies/Baron_2.png': at(500, 600, 2), 'img/enemies/Behemoth.png': at(511, 437, 3), 'img/enemies/Bat.png': at(120, 90, 4), 'img/enemies/SF_Boss.png': at(303, 303, 10), 'img/enemies/Dummy.png': at(816, 624, 11, 3000),
        'img/sv_enemies/Baron_1.png': at(500, 600, 5), 'img/sv_enemies/Behemoth.png': at(600, 700, 6), 'img/faces/Hero.png': at(1152, 576, 7), 'img/faces/Mira.png': at(400, 400, 8), 'img/characters/Big.png': at(900, 900, 9) } });
    const cast = index.albums.filter((a) => a.kind === 'portrait');
    assert.deepStrictEqual(cast.map((a) => [!!a.extra, a.files]), [[false, ['img/pictures/hero.png']], [true, ['img/enemies/Baron_1.png', 'img/enemies/Baron_2.png']],
        [true, ['img/sv_enemies/Behemoth.png']], [true, ['img/faces/Mira.png']]]);
});

test('галерея: размер альбома роликов — из ffprobe', async (t) => {
    const { GalleryService } = require('./gallery.js');
    t.mock.method(GalleryService.prototype, 'probe', async () => ({ duration: 30, audio: true, w: 1280, h: 720 }));
    const pics = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`cg_${n}`, [400, 200, CG]]));
    const { index } = await build(t, { screen: [400, 200], pics, events: [['a', talk('cg_1', 'раз', 'два')]], files: { 'movies/intro.webm': Buffer.from('1a45dfa300', 'hex') } });
    const film = index.albums.find((a) => a.kind === 'video');
    assert.deepStrictEqual([film.w, film.h], [1280, 720]);
});

test('галерея: чёрный первый кадр и картинка под почти непрозрачным затемнением — не обложка', async (t) => {
    const { coverPicker } = require('./gallery.js');
    const black = { share: 1, cols: 1, visible: 1, tones: [2, 3] };
    const { index } = await build(t, { screen: [400, 200], pics: { cg_1: [400, 200, black], cg_2: [400, 200, CG], night_1: [400, 200, black], night_2: [400, 200, black] }, events: [['a', say('…')]] });
    const of = (n) => index.albums.find((a) => a.files.includes(`img/pictures/${n}.png`));
    assert.deepStrictEqual([of('cg_1').cover, of('cg_1').kind, of('night_1').kind], ['img/pictures/cg_2.png', 'cg', 'other']);
    const entries = new Map([['a.png', { w: 400, h: 200, size: 60000 }], ['black.png', { w: 400, h: 200, size: 300 }]]);
    const pick = (op) => coverPicker({ sorted: ['@cg/x', 'a.png'], kind: 'cg', frames: { x: [{ rel: 'a.png' }, { rel: 'black.png', op }] }, entries, kindOf: new Map([['a.png', 'cg']]), screen: { w: 400, h: 200 } })();
    assert.deepStrictEqual([pick(240), pick(60)], ['a.png', '@cg/x'], 'лёгкая дымка обложке не мешает');
});

test('ключи альбомов не повторяются: первый оставляет свой, второму — номер перед пометкой «#loop»', () => {
    const { uniqueKeys } = require('./gallery.js');
    const { keyName } = require('../utils/keyName.js');
    const list = ['img/pictures/lake', 'scenes/m2e5/Стража#loop', 'img/pictures/lake', 'scenes/m2e5/Стража#loop', 'img/pictures/lake', 'events/00001/#693'].map((key) => ({ key }));
    assert.deepStrictEqual(uniqueKeys(list), [['img/pictures/lake', 'img/pictures/lake#2'], ['scenes/m2e5/Стража#loop', 'scenes/m2e5/Стража#2#loop'], ['img/pictures/lake', 'img/pictures/lake#3']]);
    assert.deepStrictEqual(list.map((a) => a.key).slice(0, 2), ['img/pictures/lake', 'scenes/m2e5/Стража#loop']);
    assert.strictEqual(keyName(list[3].key), 'Стража');
});

test('галерея: сцены — по списку плагина с его названиями, без списка — по событиям игры, концовка в конце; служебное имя события — первой фразой', async (t) => {
    const pics = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].flatMap((n) => [1, 2].map((k) => [`${n}/view${k}`, [400, 200, CG]])));
    const scene = (n, word) => [...talk(`${n}/view1`, `${word} — первая реплика`, `${word} — вторая`), ...talk(`${n}/view2`, `${word} — третья`)];
    const events = [['ED1 - Финал', scene('a', 'финал')], ['evt_part2_p3', scene('e', 'пещера')], ['Лес', scene('d', 'лес')], ['Берег', scene('c', 'берег')], ['Озеро', scene('b', 'озеро')]];
    const bare = await build(t, { screen: [400, 200], pics, events });
    assert.deepStrictEqual(rowsOf(bare.index), ['пещера — первая реплика', 'Лес', 'Берег', 'Озеро', 'ED1 - Финал']);
    const cg = (ce, title) => JSON.stringify({ title, common_event_id: String(ce), switch_id: '1' });
    const listed = await build(t, { screen: [400, 200], pics, events,
        plugins: [{ name: 'RecollectionMode2', status: true, description: '', parameters: { Recollections: JSON.stringify([cg(4, 'The Shore'), cg(1, 'The End'), cg(5, 'The Lake'), cg(3, '')]) } }] });
    assert.deepStrictEqual(rowsOf(listed.index), ['The Shore', 'The End', 'The Lake', 'Лес', 'пещера — первая реплика']);
});

test('старое оглавление → новое: сцен стало больше, номера в ключах сдвинулись, в склейке прибавился слой — сердечки и «Дальше с кадра» остаются при своих кадрах', async (t) => {
    // Тесты в контейнере API идут без папки frontend: там проверяем только сердечки
    const front = path.join(__dirname, '..', '..', '..', 'frontend', 'src', 'viewResume.js');
    const { albumAt, frameOf } = fs.existsSync(front) ? await import(front) : {};
    const face = { share: 0.1, cols: 0.2, box: [0.4, 0.2, 0.6, 0.5], visible: 0.1 };
    const pics = { a1: [400, 200, CG], a1_smile: [400, 200, face, 0.05], b1: [400, 200, CG], b1_smile: [400, 200, face, 0.05], b1_hand: [400, 200, face, 0.05], new1: [400, 200, CG], new1_smile: [400, 200, face, 0.05] };
    const lake = ['Встреча', talk('a1', 'раз', 'два'), show(2, 'a1_smile'), say('три')], bath = ['Баня', talk('b1', 'раз', 'два'), show(2, 'b1_smile'), say('три')];
    const bathNow = ['Баня', talk('b1', 'раз', 'два'), show(2, 'b1_smile'), show(3, 'b1_hand'), say('три')];
    const { first, index, svc } = await build(t, { screen: [400, 200], pics, events: [null, lake, bath], more: [['Новая', talk('new1', 'ноль', 'один'), show(2, 'new1_smile'), say('два')], lake, bathNow] });
    const events = (ix) => ix.albums.filter((a) => a.ev);
    const here = new Set(index.albums.flatMap((a) => a.files));
    assert.ok(events(first).length === 2 && events(index).length === 3, 'сцен стало больше');
    assert.ok(events(first).some((a) => !index.albums.some((b) => b.key === a.key && b.ev === a.ev)), 'номера в ключах сдвинулись');
    assert.ok(events(first).some((a) => a.files.some((f) => !here.has(f))), 'одна из склеек сменила адрес');
    for (const a of events(first)) {
        for (const [i, f] of a.files.entries()) {
            const now = here.has(f) ? f : await svc.moved('G', f);
            assert.ok(now && here.has(now), `сердечко ${f}`);
            if (!albumAt) continue;
            const b = index.albums[albumAt(index.albums, { tab: a.kind, key: a.key, ev: a.ev, i, f })];
            assert.strictEqual(b?.ev, a.ev);
            assert.strictEqual(b.files[frameOf(b, { i, f })], now);
            assert.strictEqual(index.albums[albumAt(index.albums, { tab: a.kind, key: a.key, i })]?.ev, a.ev, 'запись без события — по названию');
        }
    }
});
