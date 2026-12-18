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
