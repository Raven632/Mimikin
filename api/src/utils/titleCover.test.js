// Обложка новой игры из её титульного экрана: title1Name, фильтр кнопок и стандартных картинок, расшифровка в _media
const test = require('node:test');
const assert = require('node:assert');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');
const { open } = require('sqlite');
const sqlite3 = require('sqlite3');
const { pickTitleImage, titleCoverFor, isTitleCover, imageInfo } = require('./titleCover.js');
const rpgCrypt = require('./rpgCrypt.js');
const rgssGame = require('./rgssGame.js');
const dbService = require('../db/database.js');

// PNG с настоящим заголовком w×h (остальное — нули): размер читается из IHDR
const png = (w, h, pad = 40) => {
    const dims = Buffer.alloc(8);
    dims.writeUInt32BE(w, 0); dims.writeUInt32BE(h, 4);
    return Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), dims, Buffer.alloc(pad, 7)]);
};
// Как шифрует RPG Maker MV: заголовок «RPGMV» (16 байт), потом первые 16 байт файла по XOR с ключом
const KEY = '00112233445566778899aabbccddeeff';
const encrypt = (buf) => {
    const key = Buffer.from(KEY, 'hex');
    const head = Buffer.from('5250474d560000000003010000000000', 'hex');
    const body = Buffer.from(buf);
    for (let i = 0; i < 16; i++) body[i] ^= key[i];
    return Buffer.concat([head, body]);
};

async function game(t, { system = {}, files = {}, www = false, bom = false }) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'tcover-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    const gamePath = path.join(root, 'Game');
    const base = www ? path.join(gamePath, 'www') : gamePath;
    await fsp.mkdir(path.join(base, 'data'), { recursive: true });
    await fsp.writeFile(path.join(base, 'data', 'System.json'), (bom ? '﻿' : '') + JSON.stringify({ gameTitle: 'Game', ...system }));
    for (const [rel, body] of Object.entries(files)) {
        await fsp.mkdir(path.join(base, path.dirname(rel)), { recursive: true });
        await fsp.writeFile(path.join(base, rel), body);
    }
    return { root, gamePath };
}

test('title1Name главнее любого другого файла: без учёта регистра, с любым расширением, зашифрованный', async (t) => {
    const { gamePath } = await game(t, {
        system: { title1Name: 'book2', encryptionKey: KEY },
        files: { 'img/titles1/Book2.rpgmvp': encrypt(png(800, 600)), 'img/titles1/Bigger.png': png(1920, 1080) },
    });
    const got = await pickTitleImage(gamePath);
    assert.deepStrictEqual([got.name, got.w, got.h, got.encrypted], ['Book2.rpgmvp', 800, 600, true]);
});

test('запасной выбор: кнопки, логотипы, мелочь и полоски отбрасываются, из остальных — самая большая', async (t) => {
    const { gamePath } = await game(t, {
        files: {
            'img/titles1/TitleButtonContinue.png': png(1000, 500),   // имя кнопки
            'img/titles1/Logo-Moon.png': png(1280, 720),             // логотип
            'img/titles1/Tiny.png': png(300, 200),                   // мельче 480×270
            'img/titles1/Strip.png': png(2000, 400),                 // пропорция 5:1
            'img/titles1/Back.png': png(1280, 720),
            'img/titles1/Big.png': png(1920, 1080),
        },
    });
    assert.strictEqual((await pickTitleImage(gamePath)).name, 'Big.png');
});

test('стандартная картинка RPG Maker (по размеру файла) и чёрное поле title1Name не берутся', async (t) => {
    const [dir, rest] = require('../services/galleryRtp.json').find((x) => x.startsWith('titles1/')).split('/');
    const [name, size] = rest.split(':');
    assert.strictEqual(dir, 'titles1');
    const { gamePath } = await game(t, {
        system: { title1Name: '黒バック' },
        files: { [`img/titles1/${name}.png`]: png(816, 624, Number(size) - 24), 'img/titles1/Own.png': png(1280, 720) },
    });
    assert.strictEqual((await pickTitleImage(gamePath)).name, 'Own.png');
    // title1Name — стандартная картинка: тоже не берём
    const stock = await game(t, { system: { title1Name: name }, files: { [`img/titles1/${name}.png`]: png(816, 624, Number(size) - 24) } });
    assert.strictEqual(await pickTitleImage(stock.gamePath), null);
});

test('нет подходящего — null (обложкой станет иконка), игра в www/ и System.json с BOM читаются', async (t) => {
    const small = await game(t, { files: { 'img/titles1/a.png': png(300, 300) } });
    assert.strictEqual(await pickTitleImage(small.gamePath), null);
    assert.strictEqual(await titleCoverFor('Game', small.gamePath, path.join(small.root, '_media', 'Game')), null);
    const www = await game(t, { www: true, bom: true, system: { title1Name: 'Title' }, files: { 'img/titles1/title.png': png(640, 480) } });
    const got = await pickTitleImage(www.gamePath);
    assert.strictEqual(got.rel, 'www/img/titles1/title.png');
});

test('открытый титул — адрес в папке игры; зашифрованный — расшифрованная копия в _media, байты те же, игра не тронута', async (t) => {
    const original = png(1280, 720, 5000);
    const { root, gamePath } = await game(t, { system: { encryptionKey: KEY }, files: { 'img/titles1/Title.png_': encrypt(original) } });
    const before = await fsp.readdir(gamePath, { recursive: true });
    const media = path.join(root, '_media', 'Game');
    const rel = await titleCoverFor('Game', gamePath, media);
    assert.match(rel, /^_media\/Game\/title-[0-9a-f]{10}\.png$/);
    assert.ok(isTitleCover(rel));
    assert.ok(!isTitleCover('_media/Game/cover-0123456789.jpg') && !isTitleCover('Game/img/titles1/title-0123456789.png'));
    assert.ok(original.equals(await fsp.readFile(path.join(root, rel))), 'расшифровано один в один');
    assert.deepStrictEqual(await fsp.readdir(gamePath, { recursive: true }), before, 'в папку игры ничего не записано');
    // Без ключа в System.json — ключ из самой картинки (первые 16 байт PNG известны)
    const nokey = await game(t, { files: { 'img/titles1/Title.rpgmvp': encrypt(original) } });
    assert.ok(original.equals((await pickTitleImage(nokey.gamePath)).data));
    // Открытый титул
    const plain = await game(t, { files: { 'img/titles1/Title.png': original } });
    assert.strictEqual(await titleCoverFor('Game', plain.gamePath, path.join(plain.root, '_media', 'Game')), 'Game/img/titles1/Title.png');
    assert.strictEqual(imageInfo(original).ext, 'png');
});

test('RGSS: те же фильтры — кнопка и мелочь не обложка', async (t) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'tcover-rgss-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    await fsp.mkdir(path.join(root, 'Graphics', 'Titles1'), { recursive: true });
    await fsp.writeFile(path.join(root, 'Graphics', 'Titles1', 'Button.png'), png(640, 480));
    await fsp.writeFile(path.join(root, 'Graphics', 'Titles1', 'a_small.png'), png(100, 100));
    await fsp.writeFile(path.join(root, 'Graphics', 'Titles1', 'z_title.png'), png(544, 416));
    assert.strictEqual(await rgssGame.rgssCover(root), path.join(root, 'Graphics', 'Titles1', 'z_title.png'));
});

test('repickAdded: игра встала с именем папки и иконкой — после копирования берёт System.json и титул; найденную обложку и замок не трогает', async (t) => {
    const db = await open({ filename: ':memory:', driver: sqlite3.Database });
    await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, cover TEXT, meta_locked TEXT DEFAULT '[]', engine TEXT DEFAULT '')`);
    const { root, gamePath } = await game(t, { bom: true, system: { gameTitle: "Juniper Hollow", title1Name: 'Title' }, files: { 'img/titles1/Title.png': png(1280, 720), 'icon/icon.png': png(128, 128) } });
    const prev = { db: dbService.db, dir: dbService.GAMES_DIR };
    dbService.db = db;
    dbService.GAMES_DIR = root;
    t.after(async () => { dbService.db = prev.db; dbService.GAMES_DIR = prev.dir; await db.close(); });
    await db.run('INSERT INTO games (id, title, cover) VALUES (?, ?, ?)', ['Game', 'Game', 'Game/icon/icon.png']);
    await dbService.repickAdded('Game');
    assert.deepStrictEqual(await db.get('SELECT title, cover FROM games WHERE id = ?', 'Game'), { title: "Juniper Hollow", cover: 'Game/img/titles1/Title.png' });
    // Найденная поиском обложка и название под замком остаются
    await db.run("UPDATE games SET title = 'Game', cover = '_media/Game/cover-0123456789.jpg', meta_locked = '[\"title\"]'");
    await dbService.repickAdded('Game');
    assert.deepStrictEqual(await db.get('SELECT title, cover FROM games WHERE id = ?', 'Game'), { title: 'Game', cover: '_media/Game/cover-0123456789.jpg' });
    assert.ok(gamePath);
});

test('ссылка из titles1 наружу игры не читается, а картинка в 1 МБ с большим хвостом выбирается по началу файла', async (t) => {
    const outside = await game(t, { files: { 'img/titles1/Out.png': png(1920, 1080) } });
    const { gamePath } = await game(t, { files: { 'img/titles1/Big.png': png(1280, 720, 1024 * 1024) } });
    await fsp.symlink(path.join(outside.gamePath, 'img', 'titles1', 'Out.png'), path.join(gamePath, 'img', 'titles1', 'Link.png'));
    const got = await pickTitleImage(gamePath);
    assert.strictEqual(got.name, 'Big.png', 'ссылка (она крупнее) пропущена');
    assert.strictEqual(got.data, null, 'открытую картинку целиком не читаем: она остаётся в папке игры');
});

test('repickAdded: поиск записал обложку, пока читали папку — не затираем; обложка под замком — тоже', async (t) => {
    const db = await open({ filename: ':memory:', driver: sqlite3.Database });
    await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, cover TEXT, meta_locked TEXT DEFAULT '[]', engine TEXT DEFAULT '')`);
    const { root } = await game(t, { files: { 'img/titles1/Title.png': png(1280, 720) } });
    const prev = { db: dbService.db, dir: dbService.GAMES_DIR, own: dbService.ownCover };
    dbService.db = db;
    dbService.GAMES_DIR = root;
    t.after(async () => { dbService.db = prev.db; dbService.GAMES_DIR = prev.dir; dbService.ownCover = prev.own; await db.close(); });
    await db.run('INSERT INTO games (id, title, cover) VALUES (?, ?, ?)', ['Game', 'Game', null]);
    // Между чтением строки и записью приходит найденная поиском обложка
    dbService.ownCover = async () => { await db.run("UPDATE games SET cover = '_media/Game/cover-0123456789.jpg'"); return null; };
    await dbService.repickAdded('Game');
    assert.strictEqual((await db.get('SELECT cover FROM games')).cover, '_media/Game/cover-0123456789.jpg');
    dbService.ownCover = prev.own;
    await db.run("UPDATE games SET cover = NULL, meta_locked = '[\"cover\"]'");
    await dbService.repickAdded('Game');
    assert.strictEqual((await db.get('SELECT cover FROM games')).cover, null, 'обложка под замком');
});
