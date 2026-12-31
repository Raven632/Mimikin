// Текст в stdout тестового файла ломает запускатель (см. http.test.js) — журнал приложения в stderr
console.log = console.info = console.debug = console.error;
// Сервер игр для игр RPG Maker XP / VX / VX Ace (routes/rgssPlay.js в createGameApp): страница плеера и её CSP, кто её
// открывает, пакет игры потоком (что в нём есть и чего нет), ядро и лицензии с поддельным ядром, проверка перед запуском.
// Всё во временной папке игр: данные dev не трогаем, сеть и база не нужны
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { pathToFileURL } = require('url');

// До подключения модулей: папки читаются при загрузке config/index.js
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rgss-play-'));
const games = path.join(root, 'games');
fs.mkdirSync(games);
process.env.GAMES_DIR = games;
for (const k of ['EXTRACT_TMP', 'SAVES_DIR', 'OLD_DIR', 'TRASH_DIR', 'INBOX_DIR', 'BACKUPS_DIR', 'AUDIOCACHE', 'RGSS_MAX_MB']) delete process.env[k];
process.env.OFFLINE = '1';

const { createGameApp, gameKey, personKey, sessionKey, revOf } = require('./play.js');
const rgssPlay = require('./rgssPlay.js');
const core = require('../rgss/core.js');
const mkxp = require('../rgss/mkxpConfig.js');
const fx = require('../utils/rgssFixture.js');
const gameArchive = require('../services/gameArchive.js');

const SECRET = 'rgss-test-secret';
const SID = '0123456789abcdef';
const GAME = 'Rgss_Game';
const LINK = 'Rgss_Link';
const MV = 'Mv_Game';
const CASE = 'Rgss_Case';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Поддельное ядро: свои байты и свои пины (rgss/core.js configure)
const JS = Buffer.from('// не настоящее ядро\nexport default async () => ({});\n');
const WASM = Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), crypto.randomBytes(2048)]);
const PIN = { js: sha(JS), wasm: sha(WASM), wasmBytes: WASM.length };
const coreDir = path.join(root, 'core');
const fontsDir = path.join(root, 'fonts');
const MKXP_OWN = `{
  // свой mkxp.json игры: комментарии, висячие запятые, «//» внутри строки
  "syntaxTransform": 0, /* ядро без нашего файла взяло бы 2 */
  "windowTitle": "Other Title",
  "fontSub": ["Arial>Game Font",],
  "RTP": ["./RTP"],
  "url": "http://example.invalid//x",
}`;

// Шрифты: один есть (с лицензией рядом), другого нет — подмена только на тот, что есть
const TEST_FONTS = [
    { family: 'Test Mono', file: 'TestMono.ttf', license: 'TestMono.LICENSE.txt', dirs: [fontsDir], from: ['Courier New', 'ＭＳ ゴシック'] },
    { family: 'Missing Sans', file: 'MissingSans.ttf', dirs: [fontsDir], from: ['Arial'] },
];

// Маленький TrueType: только таблица name (по ней ядро и мы узнаём семейство). names — [{ platform, id, text }]
function ttf(names) {
    const strs = names.map((n) => (n.platform === 1 ? Buffer.from(n.text, 'latin1') : Buffer.from(n.text, 'utf16le').swap16()));
    const storage = 6 + 12 * names.length;
    const name = Buffer.alloc(storage + strs.reduce((a, b) => a + b.length, 0));
    name.writeUInt16BE(names.length, 2);
    name.writeUInt16BE(storage, 4);
    let off = 0;
    names.forEach((n, i) => {
        const r = 6 + 12 * i;
        name.writeUInt16BE(n.platform, r);
        name.writeUInt16BE(n.platform === 1 ? 0 : 1, r + 2);
        name.writeUInt16BE(n.platform === 1 ? 0 : 0x409, r + 4);
        name.writeUInt16BE(n.id, r + 6);
        name.writeUInt16BE(strs[i].length, r + 8);
        name.writeUInt16BE(off, r + 10);
        strs[i].copy(name, storage + off);
        off += strs[i].length;
    });
    const head = Buffer.alloc(28);
    head.writeUInt32BE(0x00010000, 0);
    head.writeUInt16BE(1, 4);
    head.write('name', 12, 'latin1');
    head.writeUInt32BE(28, 20);
    head.writeUInt32BE(name.length, 24);
    return Buffer.concat([head, name]);
}

let server;

// Путь — как есть: URL() свернул бы «..» ещё на стороне клиента
function request(method, url, headers = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: server.address().port, path: url, method, headers }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        req.end();
    });
}
const get = (url, headers) => request('GET', url, headers);
const keyOf = async (id) => gameKey(SECRET, id, await revOf(id));
const live = (id) => sessionKey(SECRET, SID, id);
const configOf = (html) => JSON.parse(/<script type="application\/json" id="rgss-config">(.*?)<\/script>/s.exec(html)[1]);

// Каталог ZIP64 нашего потока (gameArchive): имя, данные и CRC каждой записи — по центральному каталогу
function readZip(buf) {
    const eocd = buf.length - 22;
    assert.strictEqual(buf.readUInt32LE(eocd), 0x06054b50, 'конец архива');
    assert.strictEqual(buf.readUInt32LE(eocd - 20), 0x07064b50, 'указатель ZIP64');
    const z64 = Number(buf.readBigUInt64LE(eocd - 20 + 8));
    assert.strictEqual(buf.readUInt32LE(z64), 0x06064b50);
    const count = Number(buf.readBigUInt64LE(z64 + 32));
    let p = Number(buf.readBigUInt64LE(z64 + 48));
    const out = [];
    for (let i = 0; i < count; i++) {
        assert.strictEqual(buf.readUInt32LE(p), 0x02014b50);
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
        const x = p + 46 + nameLen;
        const size = Number(buf.readBigUInt64LE(x + 4));
        const off = Number(buf.readBigUInt64LE(x + 20));
        const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
        out.push({ name, data: buf.subarray(start, start + size), crc: buf.readUInt32LE(p + 16) });
        p += 46 + nameLen + extraLen + buf.readUInt16LE(p + 32);
    }
    return out;
}

before(async () => {
    // Ядро
    fs.mkdirSync(path.join(coreDir, 'LICENSES'), { recursive: true });
    fs.writeFileSync(path.join(coreDir, 'mkxp-z_libretro.js'), JS);
    fs.writeFileSync(path.join(coreDir, 'mkxp-z_libretro.wasm.gz'), zlib.gzipSync(WASM));
    fs.writeFileSync(path.join(coreDir, 'SOURCE.md'), '# where the source is');
    fs.writeFileSync(path.join(coreDir, 'LICENSES', 'mkxp-z.COPYING.txt'), 'GPL-3.0-or-later');
    core.configure({ dir: coreDir, pin: PIN });
    // Шрифты: один есть, другого нет — подмена только на тот, что есть
    fs.mkdirSync(fontsDir);
    fs.writeFileSync(path.join(fontsDir, 'TestMono.ttf'), 'ttf');
    fs.writeFileSync(path.join(fontsDir, 'TestMono.LICENSE.txt'), 'font license');
    mkxp.configure({ fonts: TEST_FONTS });

    // Игра VX Ace: свой mkxp.json, программы Windows, сейв автора в корне, мусор проводника, ссылка наружу
    const dir = path.join(games, GAME);
    fx.makeGame(dir, { engine: 'vxace', title: 'Тест', rtp: 'RPGVXAce', extra: {
        'Game.exe': 'MZ', 'System/RGSS301.dll': 'MZ', 'Save01.rvdata2': 'author save', 'Thumbs.db': 'x',
        'mkxp.json': MKXP_OWN, 'Graphics/Titles1/Title.png': 'png', 'Data/Save02.rvdata2': 'not root — stays',
    } });
    fs.symlinkSync('/etc/hostname', path.join(dir, 'Graphics', 'outside.png'));
    // Игра по ссылке: папка лежит вне папки игр (игры бывают на другом диске)
    const away = path.join(root, 'elsewhere', 'Linked');
    fx.makeGame(away, { engine: 'xp', title: 'Linked' });
    fs.symlinkSync(away, path.join(games, LINK));
    // Имена как с Windows: GAME.INI и архив под чужим именем (узнан по первым байтам)
    const caseDir = path.join(games, CASE);
    fx.makeGame(caseDir, { engine: 'vxace', archiveOnly: true });
    fs.renameSync(path.join(caseDir, 'Game.ini'), path.join(caseDir, 'GAME.INI'));
    fs.renameSync(path.join(caseDir, 'Game.rgss3a'), path.join(caseDir, 'data.pak'));
    // MV рядом — как раньше
    fs.mkdirSync(path.join(games, MV, 'www', 'data'), { recursive: true });
    fs.writeFileSync(path.join(games, MV, 'www', 'index.html'), '<html><body></body></html>');
    fs.writeFileSync(path.join(games, MV, 'www', 'data', 'System.json'), '{}');

    const app = createGameApp({
        secret: () => SECRET,
        sessions: { find: async (sid) => (sid === SID ? { userId: 'owner' } : null), legacyOpen: () => false },
        store: { list: async () => ({}), write: async () => 'saved', remove: async () => {} },
        mayOpen: async () => false,
        publicDir: path.join(__dirname, '..', '..', 'public'),
        rgss: rgssPlay,
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
});

after(() => {
    server?.close();
    core.configure();
    mkxp.configure();
    fs.rmSync(root, { recursive: true, force: true });
});

test('RGSS: страница плеера — свой строгий CSP, no-store, конфигурация с ключом записи из ?s=', async () => {
    const key = await keyOf(GAME);
    const res = await get(`/g/${key}/${GAME}/?lang=ru&s=${live(GAME)}`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['content-security-policy'], rgssPlay.PAGE_CSP);
    assert.strictEqual(res.headers['content-security-policy'],
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
        "media-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'; " +
        "base-uri 'none'; form-action 'none'; report-uri /csp-report");
    assert.strictEqual(res.headers['cache-control'], 'no-store');
    assert.strictEqual(res.headers['cross-origin-resource-policy'], 'same-origin');
    assert.match(res.headers['permissions-policy'], /camera=\(\)/);
    const html = res.body.toString();
    assert.doesNotMatch(html, /<script>/, 'ни одного inline-скрипта: CSP их и не пустил бы');
    const cfg = configOf(html);
    assert.deepStrictEqual(
        { id: cfg.id, engine: cfg.engine, rgss: cfg.rgss, rtp: cfg.rtp, saveTitle: cfg.saveTitle, saves: cfg.saves, errors: cfg.errors, who: cfg.who },
        { id: GAME, engine: 'vxace', rgss: 3, rtp: 'RPGVXAce', saveTitle: 'Mimikin', saves: `/saves/${live(GAME)}`, errors: `/errors/${live(GAME)}`, who: undefined });
    assert.strictEqual(cfg.package, `/g/${key}/${GAME}/mimikin-${mkxp.packageVersion()}.mkxpz`);
    const w12 = PIN.wasm.slice(0, 12);
    assert.deepStrictEqual(cfg.core, { js: `/rgss/core/${w12}/mkxp-z_libretro.js`, wasm: `/rgss/core/${w12}/mkxp-z_libretro.wasm`, bytes: WASM.length });
    assert.deepStrictEqual(cfg.systemFiles, [{ path: 'mkxp-z/Fonts/TestMono.ttf', url: '/rgss/fonts/TestMono.ttf' }], 'лицензия в системную папку ядра не идёт');
    // Скрипты страницы — с её версией в адресе
    const pv = /\/rgss\/p\/([0-9a-f]{10})\/page\.js/.exec(html)[1];
    const js = await get(`/rgss/p/${pv}/page.js`);
    assert.strictEqual(js.status, 200);
    assert.match(js.headers['content-type'], /javascript/);
    assert.match(js.headers['cache-control'], /immutable/);
    assert.strictEqual((await get(`/rgss/p/${pv}/package.json`)).status, 404, 'только файлы страницы');
    assert.strictEqual((await get(`/rgss/p/${pv}/saveSync.test.mjs`)).status, 404);
    // Файлы игры по запросу — модуль страницы (page.js берёт его рядом с собой), тест к нему — нет
    assert.strictEqual((await get(`/rgss/p/${pv}/lazyFs.js`)).status, 200);
    assert.strictEqual((await get(`/rgss/p/${pv}/lazyFs.test.mjs`)).status, 404);
    assert.strictEqual((await get(`/rgss/p/${'0'.repeat(10)}/page.css`)).headers['cache-control'], 'no-cache', 'чужая версия — без долгого кэша');
    // Адрес без «/» — туда же, со строкой запроса
    const bare = await get(`/g/${key}/${GAME}?lang=de&s=x`);
    assert.strictEqual(bare.status, 302);
    assert.strictEqual(bare.headers.location, `/g/${key}/${GAME}/?lang=de&s=x`);
});

test('RGSS: страницу без живого ключа записи, с чужим ключом или ключом человека без доступа не открыть', async () => {
    const key = await keyOf(GAME);
    assert.strictEqual((await get(`/g/${key}/${GAME}/`)).status, 403, 'без ?s= писать сейвы нечем');
    assert.strictEqual((await get(`/g/${key}/${GAME}/?s=${'0'.repeat(48)}`)).status, 403);
    assert.strictEqual((await get(`/g/${'0'.repeat(32)}/${GAME}/?s=${live(GAME)}`)).status, 403, 'чужой ключ файлов');
    assert.strictEqual((await get(`/g/${await keyOf(MV)}/${GAME}/?s=${live(GAME)}`)).status, 403, 'ключ другой игры');
    const person = personKey(SECRET, 'u0123456789abcdef', GAME, await revOf(GAME));
    assert.strictEqual((await get(`/g/${person}/${GAME}/?s=${live(GAME)}`)).status, 403, 'игра человеку закрыта (mayOpen)');
    assert.strictEqual((await get(`/g/${person}/${GAME}/mimikin-${mkxp.packageVersion()}.mkxpz`)).status, 403);
});

test('RGSS: пакет — поток с точной длиной, кэш на год, ETag/304, HEAD без тела; другие пути под игрой — 404', async () => {
    const key = await keyOf(GAME);
    const url = `/g/${key}/${GAME}/mimikin-${mkxp.packageVersion()}.mkxpz`;
    const res = await get(url);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['content-type'], 'application/octet-stream');
    assert.strictEqual(Number(res.headers['content-length']), res.body.length);
    assert.strictEqual(res.headers['cache-control'], 'private, max-age=31536000, immutable, no-transform');
    assert.strictEqual(res.headers['content-encoding'], undefined);
    const etag = res.headers.etag;
    assert.match(etag, new RegExp(`^"\\d+-${mkxp.packageVersion()}"$`));
    assert.strictEqual((await get(url, { 'if-none-match': etag })).status, 304);
    const head = await request('HEAD', url);
    assert.deepStrictEqual([head.status, head.body.length, head.headers['content-length']], [200, 0, String(res.body.length)]);
    for (const other of ['mimikin-0000000000.mkxpz', 'Game.ini', 'Data/Scripts.rvdata2', 'index.html', 'www/index.html']) {
        assert.strictEqual((await get(`/g/${key}/${GAME}/${other}`)).status, 404, other);
    }
});

test('RGSS: новая версия игры — другая папка: другой ключ и адрес пакета, старый адрес — 403, а не прежний пакет из кэша на год', async (t) => {
    const id = 'Rgss_Update';
    const dir = path.join(games, id);
    const aside = path.join(root, 'old-Rgss_Update');
    t.after(() => { for (const d of [dir, aside]) fs.rmSync(d, { recursive: true, force: true }); });
    fx.makeGame(dir, { engine: 'vxace', title: 'Version One' });
    const key1 = await keyOf(id);
    const url1 = configOf((await get(`/g/${key1}/${id}/?s=${live(id)}`)).body.toString()).package;
    assert.strictEqual((await get(url1)).status, 200);
    // Как «Новая версия», патч и «Вернуть» (services/uploads.js, swapIn): прежняя папка уходит в сторону, на её место — другая
    fs.renameSync(dir, aside);
    fx.makeGame(dir, { engine: 'vxace', title: 'Version Two' });
    const key2 = await keyOf(id);
    assert.notStrictEqual(key2, key1, 'ревизия в ключе — номер папки');
    const url2 = configOf((await get(`/g/${key2}/${id}/?s=${live(id)}`)).body.toString()).package;
    assert.notStrictEqual(url2, url1);
    assert.strictEqual((await get(url1)).status, 403, 'старый адрес пакета больше не открывается');
    const ini = readZip((await get(url2)).body).find((e) => e.name === 'Game.ini');
    assert.match(ini.data.toString('latin1'), /Title=Version Two/);
});

test('RGSS: в пакете mkxp.json первым (наши правила поверх своего у игры), Game.ini в корне, без exe, сейвов автора и ссылок', async () => {
    const res = await get(`/g/${await keyOf(GAME)}/${GAME}/mimikin-${mkxp.packageVersion()}.mkxpz`);
    const entries = readZip(res.body);
    for (const e of entries) if (!e.name.endsWith('/')) assert.strictEqual(e.crc, zlib.crc32(e.data) >>> 0, `CRC ${e.name}`);
    const names = entries.map((e) => e.name);
    assert.strictEqual(names[0], 'mkxp.json');
    const cfg = JSON.parse(entries[0].data.toString());
    assert.strictEqual(cfg.syntaxTransform, 2, 'у игры 0 — у нас всегда 2');
    assert.strictEqual(cfg.windowTitle, 'Mimikin');
    assert.deepStrictEqual(cfg.fontSub, ['Arial>Game Font', 'Courier New>Test Mono', 'ＭＳ ゴシック>Test Mono'], 'сначала игры, потом наши — только на шрифт, который есть');
    assert.deepStrictEqual(cfg.RTP, ['./RTP']);
    assert.strictEqual(cfg.url, 'http://example.invalid//x', '«//» внутри строки — не комментарий');
    assert.strictEqual(names.filter((n) => n.toLowerCase() === 'mkxp.json').length, 1);
    assert.ok(names.includes('Game.ini') && names.includes('Data/Scripts.rvdata2'), names.join(', '));
    assert.ok(names.includes('Graphics/Titles1/Title.png'));
    assert.ok(names.includes('Data/Save02.rvdata2'), 'сейв не в корне — обычный файл игры');
    for (const gone of ['Game.exe', 'System/RGSS301.dll', 'Save01.rvdata2', 'Thumbs.db', 'Graphics/outside.png']) {
        assert.ok(!names.includes(gone), `${gone} в пакете быть не должно`);
    }
    assert.deepStrictEqual(entries.find((e) => e.name === 'Game.ini').data, fs.readFileSync(path.join(games, GAME, 'Game.ini')), 'байты игры как есть');

    // Папка игры — ссылка (dev): читается, движок XP
    const linkKey = await keyOf(LINK);
    const page = await get(`/g/${linkKey}/${LINK}/?s=${live(LINK)}`);
    assert.strictEqual(configOf(page.body.toString()).engine, 'xp');
    const linked = readZip((await get(`/g/${linkKey}/${LINK}/mimikin-${mkxp.packageVersion()}.mkxpz`)).body).map((e) => e.name);
    assert.ok(linked.includes('Data/Scripts.rxdata') && linked[0] === 'mkxp.json', linked.join(', '));
});

test('RGSS: Game.ini и архив — в пакете под точными именами, которые ищет ядро (GAME.INI, data.pak → Game.ini, Game.rgss3a)', async () => {
    const names = readZip((await get(`/g/${await keyOf(CASE)}/${CASE}/mimikin-${mkxp.packageVersion()}.mkxpz`)).body).map((e) => e.name);
    assert.deepStrictEqual(names.filter((n) => !n.includes('/')).sort(), ['Game.ini', 'Game.rgss3a', 'mkxp.json'].sort(), names.join(', '));
    // А у игры, где имена и так верные, ничего не меняется
    const plain = readZip((await get(`/g/${await keyOf(GAME)}/${GAME}/mimikin-${mkxp.packageVersion()}.mkxpz`)).body).map((e) => e.name);
    assert.ok(plain.includes('Game.ini') && !plain.includes('Game.rgss3a'));
});

test('RGSS: больше RGSS_MAX_MB — пакет 413, /api/play — rgss-too-big; размер — по файлам папки, а не из базы', async (t) => {
    t.after(() => { delete process.env.RGSS_MAX_MB; });
    process.env.RGSS_MAX_MB = '0.000001';
    const pkg = await get(`/g/${await keyOf(GAME)}/${GAME}/mimikin-${mkxp.packageVersion()}.mkxpz`);
    assert.strictEqual(pkg.status, 413);
    assert.doesNotMatch(pkg.body.toString(), new RegExp(await keyOf(GAME)), 'ключа в отказе нет');
    const why = await rgssPlay.playCheck(GAME, { isolated: true, size: 0 });
    assert.strictEqual(why.reason, 'rgss-too-big');
    assert.deepStrictEqual(why.params, { size: 1, limit: 0.000001 });
    delete process.env.RGSS_MAX_MB;
    assert.strictEqual(await rgssPlay.playCheck(GAME, { isolated: true, size: 0 }), null);
    // База отстаёт, если папку докладывали руками: раньше «Играть» верил ей, а пакет потом отвечал 413
    assert.strictEqual(await rgssPlay.playCheck(GAME, { isolated: true, size: 600 * 1024 * 1024 }), null, 'база не главнее файлов');
});

test('RGSS: проверка перед запуском — без изоляции, без ядра; MV и чужое — мимо', async (t) => {
    assert.strictEqual((await rgssPlay.playCheck(GAME, { isolated: false })).reason, 'rgss-isolation');
    assert.strictEqual(await rgssPlay.playCheck(MV, { isolated: false }), null, 'MV — как раньше');
    assert.strictEqual(await rgssPlay.playCheck('Nope', { isolated: true }), null);
    assert.strictEqual(await rgssPlay.playCheck('..', { isolated: true }), null);
    t.after(() => core.configure({ dir: coreDir, pin: PIN }));
    core.configure({ dir: coreDir, pin: { ...PIN, wasm: 'f'.repeat(64) } });
    const why = await rgssPlay.playCheck(GAME, { isolated: true });
    assert.deepStrictEqual([why.reason, typeof why.error], ['rgss-core', 'string']);
    assert.strictEqual((await get(`/rgss/core/${'f'.repeat(12)}/mkxp-z_libretro.wasm`, { 'accept-encoding': 'gzip' })).status, 404, 'не та сборка — ядра нет');
    const page = configOf((await get(`/g/${await keyOf(GAME)}/${GAME}/?s=${live(GAME)}`)).body.toString());
    assert.strictEqual(page.core, null, 'страница скажет «движок не установлен»');
});

test('RGSS: ядро — wasm только готовым gzip (без gzip — 406), js и лицензии; не та сборка и чужие имена — 404', async () => {
    const w12 = PIN.wasm.slice(0, 12);
    const wasm = await get(`/rgss/core/${w12}/mkxp-z_libretro.wasm`, { 'accept-encoding': 'gzip, deflate' });
    assert.strictEqual(wasm.status, 200);
    assert.strictEqual(wasm.headers['content-type'], 'application/wasm');
    assert.strictEqual(wasm.headers['content-encoding'], 'gzip');
    assert.strictEqual(wasm.headers.vary, 'Accept-Encoding');
    assert.strictEqual(wasm.headers['cache-control'], 'public, max-age=31536000, immutable, no-transform');
    assert.deepStrictEqual(wasm.body, fs.readFileSync(path.join(coreDir, 'mkxp-z_libretro.wasm.gz')), 'готовый .gz как есть, без второго сжатия');
    assert.strictEqual(Number(wasm.headers['content-length']), wasm.body.length);
    assert.deepStrictEqual(zlib.gunzipSync(wasm.body), WASM);
    assert.strictEqual((await get(`/rgss/core/${w12}/mkxp-z_libretro.wasm`)).status, 406);
    assert.strictEqual((await get(`/rgss/core/${w12}/mkxp-z_libretro.wasm`, { 'accept-encoding': 'br, gzip;q=0' })).status, 406);
    const js = await get(`/rgss/core/${w12}/mkxp-z_libretro.js`);
    assert.deepStrictEqual([js.status, js.body], [200, JS]);
    assert.match(js.headers['cache-control'], /max-age=31536000.*immutable/);
    const source = await get(`/rgss/core/${w12}/SOURCE.md`);
    assert.deepStrictEqual([source.status, source.body.toString(), source.headers['cache-control']], [200, '# where the source is', 'public, max-age=86400']);
    assert.strictEqual((await get(`/rgss/core/${w12}/LICENSES/mkxp-z.COPYING.txt`)).status, 200);
    // Папка лицензий — списком имён из белого списка (по ним открываются тексты)
    const list = await get(`/rgss/core/${w12}/LICENSES/`);
    assert.deepStrictEqual([list.status, list.headers['content-type']], [200, 'text/plain; charset=utf-8']);
    assert.deepStrictEqual(list.body.toString().trim().split('\n').slice(2), ['mkxp-z.COPYING.txt']);
    for (const bad of ['LICENSES', 'LICENSES//', 'LICENSES/../SOURCE.md', 'mkxp-z_libretro.wasm.gz', 'SHA256SUMS', 'core.js', 'LICENSES/none.txt', '..%2F..%2Fcore.js']) {
        assert.strictEqual((await get(`/rgss/core/${w12}/${bad}`)).status, 404, bad);
    }
    assert.strictEqual((await get(`/rgss/core/${'0'.repeat(12)}/mkxp-z_libretro.js`)).status, 404);
    // Шрифты подмены и тексты их лицензий — только найденные из таблицы
    const font = await get('/rgss/fonts/TestMono.ttf');
    assert.deepStrictEqual([font.status, font.headers['content-type']], [200, 'font/ttf']);
    const lic = await get('/rgss/fonts/TestMono.LICENSE.txt');
    assert.deepStrictEqual([lic.status, lic.body.toString(), lic.headers['content-type']], [200, 'font license', 'text/plain; charset=utf-8']);
    for (const bad of ['MissingSans.ttf', 'Other.LICENSE.txt', '..%2Ffonts%2FTestMono.ttf', 'TestMono.ttf.txt']) {
        assert.strictEqual((await get(`/rgss/fonts/${bad}`)).status, 404, bad);
    }
});

// Сборка 3 ядра (JSPI): ждёт файлы игры без остановки страницы. Сервер даёт её рядом со сборкой 2 (страница выбирает по
// браузеру), только если она закреплена и прошла сверку, не выключена (RGSS_JSPI=0) и игра идёт файлами по запросу
test('RGSS: сборка 3 (JSPI) — рядом со сборкой 2 по своему хешу; RGSS_JSPI=0 и пакет целиком — только сборка 2', async (t) => {
    const was = { RGSS_JSPI: process.env.RGSS_JSPI, RGSS_LAZY: process.env.RGSS_LAZY, RGSS_SOURCE_DIR: process.env.RGSS_SOURCE_DIR };
    t.after(() => {
        core.jspi.configure();
        for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    });
    delete process.env.RGSS_JSPI;
    delete process.env.RGSS_LAZY;
    const key = await keyOf(GAME);
    const page = async () => configOf((await get(`/g/${key}/${GAME}/?s=${live(GAME)}`)).body.toString());
    const w2 = PIN.wasm.slice(0, 12);
    // Не закреплена — её нет, даже если файлы лежат
    core.jspi.configure({ dir: coreDir, pin: null });
    assert.strictEqual((await page()).coreJspi, null);

    const dir3 = path.join(root, 'core-jspi');
    const JS3 = Buffer.from('// не настоящее ядро сборки 3\nexport default async () => ({ LZ: {} });\n');
    const WASM3 = Buffer.concat([WASM, Buffer.from('jspi')]);
    fs.mkdirSync(path.join(dir3, 'LICENSES'), { recursive: true });
    fs.writeFileSync(path.join(dir3, 'mkxp-z_libretro.js'), JS3);
    fs.writeFileSync(path.join(dir3, 'mkxp-z_libretro.wasm.gz'), zlib.gzipSync(WASM3));
    fs.writeFileSync(path.join(dir3, 'SOURCE.md'), '# build 3 source');
    fs.writeFileSync(path.join(dir3, 'LICENSES', 'mkxp-z.COPYING.txt'), 'GPL-3.0-or-later');
    const pin3 = { js: sha(JS3), wasm: sha(WASM3), wasmBytes: WASM3.length };
    const w3 = pin3.wasm.slice(0, 12);
    core.jspi.configure({ dir: dir3, pin: pin3 });
    const cfg = await page();
    assert.deepStrictEqual(cfg.coreJspi, { js: `/rgss/core/${w3}/mkxp-z_libretro.js`, wasm: `/rgss/core/${w3}/mkxp-z_libretro.wasm`, bytes: WASM3.length });
    assert.strictEqual(cfg.core.js, `/rgss/core/${w2}/mkxp-z_libretro.js`, 'сборка 2 — как была: на ней браузеры без JSPI');
    const js3 = await get(`/rgss/core/${w3}/mkxp-z_libretro.js`);
    assert.deepStrictEqual([js3.status, js3.body], [200, JS3]);
    assert.match(js3.headers['cache-control'], /immutable/);
    const wasm3 = await get(`/rgss/core/${w3}/mkxp-z_libretro.wasm`, { 'accept-encoding': 'gzip' });
    assert.strictEqual(wasm3.status, 200);
    assert.deepStrictEqual(zlib.gunzipSync(wasm3.body), WASM3);
    assert.strictEqual((await get(`/rgss/core/${w3}/SOURCE.md`)).body.toString(), '# build 3 source');
    assert.deepStrictEqual((await get(`/rgss/core/${w2}/mkxp-z_libretro.js`)).body, JS, 'по хешу сборки 2 — её файлы');
    // Архив исходников — свой у каждой сборки, по её хешу
    const src = path.join(root, 'source-jspi');
    fs.mkdirSync(src, { recursive: true });
    process.env.RGSS_SOURCE_DIR = src;
    fs.writeFileSync(path.join(src, core.sourceName(w3)), 'build 3 archive');
    fs.writeFileSync(path.join(src, core.sourceName(w2)), 'build 2 archive');
    assert.strictEqual((await get(`/rgss/core/${w3}/${core.sourceName(w3)}`)).body.toString(), 'build 3 archive');
    assert.strictEqual((await get(`/rgss/core/${w3}/${core.sourceName(w2)}`)).status, 404, 'чужое имя под хешем сборки 3');
    assert.strictEqual((await get(`/rgss/core/${w2}/${core.sourceName(w2)}`)).body.toString(), 'build 2 archive');
    // Выключена — ни в странице, ни по адресу; сборка 2 отдаётся как раньше
    process.env.RGSS_JSPI = '0';
    assert.strictEqual((await page()).coreJspi, null);
    assert.strictEqual((await get(`/rgss/core/${w3}/mkxp-z_libretro.js`)).status, 404);
    assert.strictEqual((await get(`/rgss/core/${w2}/mkxp-z_libretro.js`)).status, 200);
    // Пакет целиком: ждать посреди игры нечего — сборка 2
    delete process.env.RGSS_JSPI;
    process.env.RGSS_LAZY = '0';
    assert.strictEqual((await page()).coreJspi, null);
    delete process.env.RGSS_LAZY;
    assert.strictEqual((await page()).coreJspi.js, `/rgss/core/${w3}/mkxp-z_libretro.js`);
    // Файлы сборки 3 подменили — не та сборка: страница её не видит, адрес — 404
    fs.writeFileSync(path.join(dir3, 'mkxp-z_libretro.js'), Buffer.concat([JS3, Buffer.from('//')]));
    const warn = t.mock.method(console, 'warn', () => {});
    assert.strictEqual((await page()).coreJspi, null);
    assert.strictEqual((await get(`/rgss/core/${w3}/mkxp-z_libretro.js`)).status, 404);
    assert.ok(warn.mock.calls.some((c) => /сборки 3 \(JSPI\) не прошло проверку/.test(c.arguments[0])));
});

test('RGSS: MV рядом открывается как раньше — index.html с window.__RPG', async () => {
    const key = await keyOf(MV);
    const dir = await get(`/g/${key}/${MV}/?s=${live(MV)}`);
    assert.strictEqual(dir.status, 302);
    assert.strictEqual(dir.headers.location, `/g/${key}/${MV}/www/?s=${live(MV)}`);
    const page = await get(`/g/${key}/${MV}/www/index.html?s=${live(MV)}`);
    assert.strictEqual(page.status, 200);
    assert.match(page.body.toString(), /window\.__RPG=\{"id":"Mv_Game"/);
    assert.notStrictEqual(page.headers['content-security-policy'], rgssPlay.PAGE_CSP, 'у MV — прежний CSP');
    assert.strictEqual((await get(`/g/${key}/${MV}/www/data/System.json`)).status, 200);
});

test('RGSS: mkxp.json — комментарии и висячие запятые, неразборчивый — наш; что пакет пропускает', () => {
    assert.deepStrictEqual(JSON.parse(mkxp.stripJson5('{"a": [1, 2,], /* x */ "b": "//y", // z\n}')), { a: [1, 2], b: '//y' });
    const base = mkxp.baseMkxpConfig();
    assert.deepStrictEqual(base, { syntaxTransform: 2, windowTitle: 'Mimikin', fontSub: ['Courier New>Test Mono', 'ＭＳ ゴシック>Test Mono'] });
    assert.deepStrictEqual(mkxp.packageConfig('{ not json', 'x'), base);
    assert.deepStrictEqual(mkxp.packageConfig('[1, 2]', 'x'), base);
    assert.deepStrictEqual(mkxp.packageConfig(null), base);
    // Подмена из mkxp.json игры главнее нашей на то же имя (в ядре побеждает последняя строка — нашу не пишем), регистр
    // латиницы не важен, а полная ширина — другое имя, как и в ядре
    assert.deepStrictEqual(mkxp.packageConfig('{"fontSub": ["COURIER new>Own Mono", "MS Gothic>Own Gothic"]}', 'x').fontSub,
        ['COURIER new>Own Mono', 'MS Gothic>Own Gothic', 'ＭＳ ゴシック>Test Mono']);
    assert.deepStrictEqual(mkxp.packageConfig(null, 'x', { families: ['courier NEW'] }).fontSub, ['ＭＳ ゴシック>Test Mono'], 'шрифт игры');
    assert.deepStrictEqual(mkxp.packageConfig('{}', 'x', { families: ['ＭＳ ゴシック', 'Other'] }).fontSub, ['Courier New>Test Mono']);
    assert.strictEqual(mkxp.fontKey(' MS PGothic '), 'ms pgothic');
    assert.strictEqual(mkxp.fontKey('ＭＳ Ｐゴシック'), 'ＭＳ Ｐゴシック', 'полную ширину ядро не опускает');
    const skip = mkxp.packageSkip;
    for (const name of ['Game.exe', 'a/b/c.DLL', 'Help.url', 'x/Thumbs.db', 'desktop.ini', 'mkxp.json', 'MKXP.JSON', 'Save1.rxdata', 'Global.rvdata2']) {
        assert.strictEqual(skip(name), true, name);
    }
    for (const name of ['Game.ini', 'Data/Save01.rvdata2', 'sub/mkxp.json', 'Audio/BGM/x.ogg', 'Game.rgss3a']) assert.strictEqual(skip(name), false, name);
});

test('RGSS: retroarch.cfg обёртки — меню, горячие клавиши, сеть и автосейвы RetroArch выключены', async () => {
    const { retroarchConfig } = await import(pathToFileURL(path.join(__dirname, '..', 'rgss', 'player', 'rgss-player.js')).href);
    const lines = new Set(retroarchConfig(false).trim().split('\n'));
    const must = {
        input_menu_toggle: 'nul', input_menu_toggle_gamepad_combo: '0', input_exit_emulator: 'nul', input_enable_hotkey: 'nul',
        input_reset: 'nul', input_save_state: 'nul', input_load_state: 'nul', input_pause_toggle: 'nul', input_hold_fast_forward: 'nul',
        input_screenshot: 'nul', input_netplay_host_toggle: 'nul',
        savestate_auto_load: 'false', savestate_auto_save: 'false', autosave_interval: '0', rewind_enable: 'false',
        network_cmd_enable: 'false', stdin_cmd_enable: 'false', network_remote_enable: 'false',
        netplay_nat_traversal: 'false', netplay_public_announce: 'false', netplay_use_mitm_server: 'false',
        cloud_sync_enable: 'false', cheevos_enable: 'false', ai_service_enable: 'false', discord_allow: 'false',
        menu_show_online_updater: 'false', menu_show_core_updater: 'false', network_on_demand_thumbnails: 'false',
        config_save_on_exit: 'false', remap_save_on_exit: 'false', auto_overrides_enable: 'false', auto_remaps_enable: 'false',
        game_specific_options: 'false', history_list_enable: 'false', savefile_directory: '/home/web_user/retroarch/userdata/saves',
        sort_savefiles_enable: 'false', sort_savefiles_by_content_enable: 'false', sort_savestates_enable: 'false',
        sort_savestates_by_content_enable: 'false', pause_nonactive: 'false', video_font_enable: 'false', menu_enable_widgets: 'false',
    };
    for (const [k, v] of Object.entries(must)) assert.ok(lines.has(`${k} = "${v}"`), `${k} = "${v}"`);
    // Клавиши «да» по движку: C у XP, Z у VX и VX Ace
    assert.ok(retroarchConfig(true).includes('input_player1_a = "c"'));
    assert.ok(retroarchConfig(false).includes('input_player1_a = "z"'));
});

// Запрос, ответ которого стоит на паузе: файл больше сетевых буферов, поэтому отдача не кончается и держит место
const hold = (url) => new Promise((resolve, reject) => {
    let got = false;
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: url }, (res) => { got = true; res.pause(); resolve({ req, res }); });
    req.on('error', (e) => { if (!got) reject(e); });
    req.end();
});

test('RGSS: больше трёх пакетов сразу — четвёртый ждёт места на сервере; не дождался — 429 с Retry-After', async (t) => {
    const id = 'Rgss_Big';
    const held = [];
    t.after(() => {
        for (const h of held) h.req.destroy();
        rgssPlay.state.busyWaitMs = 30e3;
        fs.rmSync(path.join(games, id), { recursive: true, force: true });
    });
    fx.makeGame(path.join(games, id), { engine: 'vxace', extra: { 'Audio/BGM/big.ogg': Buffer.alloc(48 * 1024 * 1024, 7) } });
    const url = `/g/${await keyOf(id)}/${id}/mimikin-${mkxp.packageVersion()}.mkxpz`;
    for (let i = 0; i < rgssPlay.RGSS_STREAMS; i++) {
        const h = await hold(url);
        held.push(h);
        assert.strictEqual(h.res.statusCode, 200);
    }
    rgssPlay.state.busyWaitMs = 300;
    const busy = await get(url);
    assert.deepStrictEqual([busy.status, busy.headers['retry-after'], busy.headers['cache-control']], [429, '5', 'no-store']);
    // Место освободилось, пока четвёртый ждал, — он получает пакет, а не отказ
    rgssPlay.state.busyWaitMs = 10e3;
    let answered = false;
    const fourth = hold(url).then((h) => { answered = true; held.push(h); return h; });
    await new Promise((r) => setTimeout(r, 800));
    assert.strictEqual(answered, false, 'ждёт места, а не отказывает сразу');
    held.shift().req.destroy();
    assert.strictEqual((await fourth).res.statusCode, 200);
});

test('RGSS: архив исходников ядра — рядом с ядром, если его положили; только имя с хешем этой сборки, не ссылка', async (t) => {
    const was = process.env.RGSS_SOURCE_DIR;
    t.after(() => { if (was === undefined) delete process.env.RGSS_SOURCE_DIR; else process.env.RGSS_SOURCE_DIR = was; });
    // Папка с точкой, как по умолчанию (_media/.rgss-core-source): отдача файлов не должна её отвергать
    const src = path.join(root, '_media', '.rgss-core-source');
    fs.mkdirSync(src, { recursive: true });
    process.env.RGSS_SOURCE_DIR = src;
    assert.strictEqual(await core.ready(), true);
    const w12 = PIN.wasm.slice(0, 12);
    const name = `mkxp-z-core-source-${w12}.tar.gz`;
    const url = `/rgss/core/${w12}/${name}`;
    assert.strictEqual((await get(url)).status, 404, 'архива не положили');
    const body = zlib.gzipSync(crypto.randomBytes(64 * 1024));
    fs.writeFileSync(path.join(src, name), body);
    const res = await get(url, { 'accept-encoding': 'gzip' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, body, 'как есть, без второго сжатия');
    assert.strictEqual(res.headers['content-type'], 'application/gzip');
    assert.strictEqual(res.headers['content-disposition'], `attachment; filename="${name}"`);
    assert.strictEqual(res.headers['cache-control'], 'public, max-age=86400');
    assert.strictEqual(res.headers['content-encoding'], undefined);
    const head = await request('HEAD', url);
    assert.deepStrictEqual([head.status, head.body.length, head.headers['content-length']], [200, 0, String(body.length)]);
    const part = await get(url, { range: 'bytes=10-19' });
    assert.deepStrictEqual([part.status, part.body], [206, body.subarray(10, 20)], 'докачка');
    // Папка задана относительным путём (от папки запуска) — тот же архив, а не 404
    process.env.RGSS_SOURCE_DIR = path.relative(process.cwd(), src);
    assert.ok(!path.isAbsolute(process.env.RGSS_SOURCE_DIR));
    assert.deepStrictEqual([(await get(url)).status, core.sourceDir()], [200, src], 'относительный путь');
    process.env.RGSS_SOURCE_DIR = src;
    // Чужая сборка, другие имена и попытки выйти из папки — мимо; сам каталог и файлы рядом не видны
    fs.writeFileSync(path.join(src, 'other.txt'), 'x');
    for (const bad of [`mkxp-z-core-source-${'0'.repeat(12)}.tar.gz`, `mkxp-z-core-source-${w12}.tar`, `${name}.part`, 'other.txt',
        `..%2F_media%2F.rgss-core-source%2F${name}`, `LICENSES/../${name}`, `LICENSES/${name}`, `%2E%2E/${name}`]) {
        assert.strictEqual((await get(`/rgss/core/${w12}/${bad}`)).status, 404, bad);
    }
    assert.strictEqual((await get(`/rgss/core/${'0'.repeat(12)}/mkxp-z-core-source-${'0'.repeat(12)}.tar.gz`)).status, 404);
    // Ссылку на место архива не отдаём (вела бы куда угодно)
    fs.writeFileSync(path.join(root, 'outside.tar.gz'), 'secret');
    fs.renameSync(path.join(src, name), path.join(root, 'real.tar.gz'));
    fs.symlinkSync(path.join(root, 'outside.tar.gz'), path.join(src, name));
    assert.strictEqual((await get(url)).status, 404, 'ссылка');
    fs.unlinkSync(path.join(src, name));
    fs.renameSync(path.join(root, 'real.tar.gz'), path.join(src, name));
    // Больше двух скачиваний сразу — 503 с Retry-After: архив — сотни МБ, а адрес открыт без ключа
    fs.writeFileSync(path.join(src, name), Buffer.alloc(48 * 1024 * 1024, 3));
    const held = [];
    t.after(() => { for (const h of held) h.req.destroy(); });
    for (let i = 0; i < rgssPlay.SOURCE_STREAMS; i++) held.push(await hold(url));
    const busy = await get(url);
    assert.deepStrictEqual([busy.status, busy.headers['retry-after']], [503, '30']);
    held.shift().req.destroy();
    await new Promise((r) => setTimeout(r, 300));
    const again = await hold(url);
    held.push(again);
    assert.strictEqual(again.res.statusCode, 200, 'место освободилось');
    // Загрузки на паузе (ни байта за срок простоя) места не держат: иначе двое зависших закрыли бы архив для всех
    for (const h of held.splice(0)) h.req.destroy();
    gameArchive.state.idleMs = 300;
    t.after(() => { gameArchive.state.idleMs = 5 * 60 * 1000; });
    await new Promise((r) => setTimeout(r, 300));
    for (let i = 0; i < rgssPlay.SOURCE_STREAMS; i++) held.push(await hold(url));
    let status = 0;
    for (const until = Date.now() + 10e3; status !== 200 && Date.now() < until;) {
        await new Promise((r) => setTimeout(r, 200));
        const h = await hold(url);
        status = h.res.statusCode;
        h.req.destroy();
    }
    assert.strictEqual(status, 200, 'зависшие закрыты по простою');
});

// Своего архива нет — 302 на копию (core.sourceUrl): ссылка из SOURCE.md работает у любой установки, места не занимает. Поддельная
// сборка теста — не из релиза GitHub, поэтому без RGSS_SOURCE_URL копии нет (404); свой архив важнее копии
test('RGSS: архива исходников нет — переадресация на копию (RGSS_SOURCE_URL), копии нет — 404, свой архив важнее', async (t) => {
    const was = { RGSS_SOURCE_DIR: process.env.RGSS_SOURCE_DIR, RGSS_SOURCE_URL: process.env.RGSS_SOURCE_URL };
    t.after(() => {
        for (const [k, v] of Object.entries(was)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    });
    const src = fs.mkdtempSync(path.join(root, 'source-url-'));
    process.env.RGSS_SOURCE_DIR = src;
    delete process.env.RGSS_SOURCE_URL;
    assert.strictEqual(await core.ready(), true);
    const w12 = PIN.wasm.slice(0, 12);
    const name = `mkxp-z-core-source-${w12}.tar.gz`;
    const url = `/rgss/core/${w12}/${name}`;
    assert.strictEqual((await get(url)).status, 404, 'сборка не из релиза — копии нет');
    process.env.RGSS_SOURCE_URL = 'https://example.org/mirror/';
    const res = await get(url);
    assert.deepStrictEqual([res.status, res.headers.location, res.headers['cache-control']], [302, `https://example.org/mirror/${name}`, 'no-store']);
    assert.ok(res.body.toString().includes(`https://example.org/mirror/${name}`), 'адрес и в тексте ответа');
    const head = await request('HEAD', url);
    assert.deepStrictEqual([head.status, head.headers.location, head.body.length], [302, `https://example.org/mirror/${name}`, 0]);
    // Имя чужой сборки и выход из папки — 404, а не переадресация
    for (const bad of [`mkxp-z-core-source-${'0'.repeat(12)}.tar.gz`, `LICENSES/${name}`, `%2E%2E/${name}`]) {
        assert.strictEqual((await get(`/rgss/core/${w12}/${bad}`)).status, 404, bad);
    }
    // Не адрес http(s) — переадресации нет
    for (const off of ['off', 'javascript:alert(1)', '//example.org/mirror', 'https://']) {
        process.env.RGSS_SOURCE_URL = off;
        assert.strictEqual((await get(url)).status, 404, off);
    }
    // Свой архив положили — отдаём его, без переадресации
    process.env.RGSS_SOURCE_URL = 'https://example.org/mirror';
    fs.writeFileSync(path.join(src, name), 'own copy');
    const own = await get(url);
    assert.deepStrictEqual([own.status, own.headers.location, own.body.toString()], [200, undefined, 'own copy']);
});

test('RGSS: свои шрифты в git — файлы с лицензиями, имена внутри совпадают с таблицей, подмены Windows-шрифтов на них', async (t) => {
    t.after(() => mkxp.configure({ fonts: TEST_FONTS }));
    mkxp.configure();
    const own = Object.fromEntries(mkxp.fonts().map((f) => [f.family, f]));
    for (const family of ['Liberation Sans', 'WenQuanYi Micro Hei']) {
        assert.ok(own[family], family);
        assert.ok(own[family].licenseFull && fs.statSync(own[family].licenseFull).size > 1000, `${family}: лицензия рядом`);
    }
    // Имя семейства в таблице — то, что записано в самом файле: иначе подмена вела бы в никуда
    const families = await mkxp.gameFontFamilies(path.join(__dirname, '..', 'rgss'));
    assert.ok(families.includes('Liberation Sans') && families.includes('WenQuanYi Micro Hei'), families.join(', '));
    assert.ok(families.includes('文泉驿微米黑'), 'китайское имя из той же таблицы name');
    const subs = mkxp.baseMkxpConfig().fontSub;
    for (const line of ['Arial>Liberation Sans', 'Tahoma>Liberation Sans', 'Verdana>Liberation Sans', 'Times New Roman>Liberation Sans',
        'Arial Unicode MS>Liberation Sans', 'MS Gothic>WenQuanYi Micro Hei', 'ＭＳ ゴシック>WenQuanYi Micro Hei', 'ＭＳ Ｐゴシック>WenQuanYi Micro Hei',
        'ＭＳ 明朝>WenQuanYi Micro Hei', 'MS PMincho>WenQuanYi Micro Hei', 'Meiryo>WenQuanYi Micro Hei', 'UmePlus Gothic>WenQuanYi Micro Hei',
        'VL Gothic>WenQuanYi Micro Hei']) {
        assert.ok(subs.includes(line), line);
    }
    assert.ok(!subs.some((l) => l.startsWith('Arial>DejaVu')), 'Arial — не на DejaVu (шире на ~12 %)');
    const sys = mkxp.systemFiles({});
    assert.ok(sys.some((f) => f.path === 'mkxp-z/Fonts/LiberationSans-Regular.ttf' && f.url === '/rgss/fonts/LiberationSans-Regular.ttf'));
    assert.ok(sys.some((f) => f.path === 'mkxp-z/Fonts/WenQuanYiMicroHei.ttf'));
});

test('RGSS: имена шрифтов игры — битая таблица name ничего не роняет, читаем не больше 200 файлов', async (t) => {
    const dir = fs.mkdtempSync(path.join(root, 'game-fonts-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    // Папка «FONTS» заглавными: ядро и мы ищем её без учёта регистра. Раскладка ttf(): таблица name — с 28-го байта, её
    // смещение в каталоге таблиц — байт 20, число записей — 30, смещение строки первой записи — 44
    const fonts = path.join(dir, 'FONTS');
    fs.mkdirSync(fonts);
    const one = (text) => ttf([{ platform: 3, id: 1, text }]);
    const patch = (buf, fn) => { const b = Buffer.from(buf); fn(b); return b; };
    fs.writeFileSync(path.join(fonts, 'ok.ttf'), one('Good Face'));
    fs.writeFileSync(path.join(fonts, 'string-past-end.ttf'), patch(one('Past End'), (b) => b.writeUInt16BE(0x7fff, 44)));
    fs.writeFileSync(path.join(fonts, 'many-records.ttf'), patch(one('Many Records'), (b) => b.writeUInt16BE(500, 30)));
    fs.writeFileSync(path.join(fonts, 'table-past-end.ttf'), patch(one('No Table'), (b) => b.writeUInt32BE(1e6, 20)));
    fs.writeFileSync(path.join(fonts, 'many-tables.ttf'), patch(one('Many Tables'), (b) => b.writeUInt16BE(0xffff, 4)));
    fs.writeFileSync(path.join(fonts, 'short.ttf'), one('Short').subarray(0, 40));
    // Записей больше, чем поместилось, — читаются только целые: вторая «запись» — байты самой строки, не семейство
    assert.deepStrictEqual((await mkxp.gameFontFamilies(dir)).sort(), ['Good Face', 'Many Records']);
    // Папка на тысячи шрифтов не держит сервер: открываем не больше 200 файлов
    const lots = path.join(dir, 'lots');
    fs.mkdirSync(path.join(lots, 'Fonts'), { recursive: true });
    for (let i = 0; i < 205; i++) fs.writeFileSync(path.join(lots, 'Fonts', `f${i}.ttf`), one(`Face ${i}`));
    assert.strictEqual((await mkxp.gameFontFamilies(lots)).length, 200);
});

test('RGSS: шрифты из папки Fonts игры остаются в пакете, а наши подмены их не перекрывают', async (t) => {
    const id = 'Rgss_Fonts';
    const dir = path.join(games, id);
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    // Папка «fonts» в нижнем регистре: ядро ищет её без учёта регистра. Внутри — шрифт с семейством «Courier New» (Windows,
    // UTF-16), шрифт с латинским именем на платформе Mac и японским типографским (ID 16) на Windows, битый файл, ссылка наружу
    fx.makeGame(dir, { engine: 'vxace', extra: {
        'fonts/cour.ttf': ttf([{ platform: 3, id: 1, text: 'Courier New' }, { platform: 3, id: 2, text: 'Regular' }]),
        'fonts/Own.OTF': ttf([{ platform: 1, id: 1, text: 'Own Serif' }, { platform: 3, id: 16, text: 'ＭＳ ゴシック' }]),
        'fonts/broken.ttf': Buffer.from('not a font at all'),
        'fonts/readme.txt': 'x',
    } });
    fs.symlinkSync(path.join(fontsDir, 'TestMono.ttf'), path.join(dir, 'fonts', 'link.ttf'));
    assert.deepStrictEqual((await mkxp.gameFontFamilies(dir)).sort(), ['Courier New', 'Own Serif', 'ＭＳ ゴシック'].sort());
    const entries = readZip((await get(`/g/${await keyOf(id)}/${id}/mimikin-${mkxp.packageVersion()}.mkxpz`)).body);
    const names = entries.map((e) => e.name);
    assert.ok(names.includes('fonts/cour.ttf') && names.includes('fonts/Own.OTF'), 'шрифты игры — в пакете, ядро найдёт их само');
    assert.ok(!names.includes('fonts/link.ttf'), 'ссылки пакет не берёт');
    const cfg = JSON.parse(entries[0].data.toString());
    assert.deepStrictEqual(cfg.fontSub, [], 'игра везёт свои Courier New и «ＭＳ ゴシック» — наших подмен на эти имена нет');
    // Без своих шрифтов — наши подмены на месте
    assert.deepStrictEqual(mkxp.packageConfig(null, id).fontSub, ['Courier New>Test Mono', 'ＭＳ ゴシック>Test Mono']);
});

// Звуковой шрифт для MIDI: свой файл в api/src/rgss/soundfonts (TimGM6mb), в конфиге — только играм, которые могут играть MIDI
test('RGSS: midiSoundFont — XP и VX всегда, VX Ace с .mid или архивом; свой midiSoundFont игры остаётся', async () => {
    const sf = mkxp.SOUNDFONT_IN_CORE;
    assert.strictEqual(sf, '/System/SoundFonts/TimGM6mb.sf2');
    assert.ok(mkxp.soundfont(), 'файл звукового шрифта лежит в репозитории');
    // Без MIDI ключа нет вовсе (своего звукового шрифта в ядре нет — MIDI молчал бы, но MIDI у игры и нет)
    assert.strictEqual('midiSoundFont' in mkxp.packageConfig(null, 'x'), false);
    assert.strictEqual('midiSoundFont' in mkxp.packageConfig('{}', 'x'), false);
    assert.strictEqual(mkxp.packageConfig(null, 'x', { midi: true }).midiSoundFont, sf);
    assert.strictEqual(mkxp.packageConfig('{ "a": 1 }', 'x', { midi: true }).midiSoundFont, sf);
    assert.strictEqual(mkxp.packageConfig('{ not json', 'x', { midi: true }).midiSoundFont, sf);
    // Свой у игры — главнее (абсолютный путь и путь внутри игры); пустая строка у ядра «встроенный» — её заменяем
    assert.strictEqual(mkxp.packageConfig('{ "midiSoundFont": "Audio/own.sf2" }', 'x', { midi: true }).midiSoundFont, 'Audio/own.sf2');
    assert.strictEqual(mkxp.packageConfig('{ "midiSoundFont": "/Game/own.sf2", }', 'x', { midi: true }).midiSoundFont, '/Game/own.sf2');
    assert.strictEqual(mkxp.packageConfig('{ "midiSoundFont": "" }', 'x', { midi: true }).midiSoundFont, sf);
    assert.strictEqual(mkxp.packageConfig('{ "midiSoundFont": "Audio/own.sf2" }', 'x').midiSoundFont, 'Audio/own.sf2');
    // Какие игры играют MIDI
    const mk = (name, opts) => { const d = path.join(root, 'midi-' + name); fx.makeGame(d, opts); return { root: d, engine: opts.engine, archive: opts.archiveOnly ? 'Game.rgss3a' : '' }; };
    assert.strictEqual(await mkxp.usesMidi(mk('xp', { engine: 'xp', title: 'a' })), true);
    assert.strictEqual(await mkxp.usesMidi(mk('vx', { engine: 'vx', title: 'a' })), true);
    assert.strictEqual(await mkxp.usesMidi(mk('ace-ogg', { engine: 'vxace', title: 'a', extra: { 'Audio/BGM/a.ogg': 'x' } })), false);
    assert.strictEqual(await mkxp.usesMidi(mk('ace-mid', { engine: 'vxace', title: 'a', extra: { 'Audio/BGM/a.MID': 'x' } })), true);
    assert.strictEqual(await mkxp.usesMidi(mk('ace-midi', { engine: 'vxace', title: 'a', extra: { 'audio/bgs/b.midi': 'x' } })), true);
    assert.strictEqual(await mkxp.usesMidi(mk('ace-arc', { engine: 'vxace', archiveOnly: true })), true, 'в архиве не видно — считаем, что может');
    assert.strictEqual(await mkxp.usesMidi(null), false);
    // Системные файлы: шрифт добавляется только игре с MIDI
    assert.deepStrictEqual(mkxp.systemFiles({ midi: false }).map((f) => f.path), ['mkxp-z/Fonts/TestMono.ttf']);
    assert.deepStrictEqual(mkxp.systemFiles({ midi: true }).map((f) => f.path), ['mkxp-z/Fonts/TestMono.ttf', 'mkxp-z/SoundFonts/TimGM6mb.sf2']);
    // В адресе — размер файла: заменят файл под тем же именем — кэш на год не залипнет
    assert.ok(mkxp.soundfontSize() > 1e6);
    assert.strictEqual(mkxp.systemFiles({ midi: true }).at(-1).url, `/rgss/soundfonts/TimGM6mb.sf2?v=${mkxp.soundfontSize()}`);
    // Свой midiSoundFont игры: наш шрифт ей не нужен (infoOf не ставит midi, systemFiles его не качает)
    assert.strictEqual(mkxp.ownSoundFont('{ "midiSoundFont": "Audio/own.sf2", }'), true);
    for (const t of [null, '{}', '{ "midiSoundFont": "" }', '{ "midiSoundFont": 5 }', '{ not json']) assert.strictEqual(mkxp.ownSoundFont(t), false, String(t));
    // Через страницу и пакет: GAME (VX Ace, без .mid) — без шрифта, LINK (XP) — со шрифтом
    const pageOf = async (id) => configOf((await get(`/g/${await keyOf(id)}/${id}/?lang=ru&s=${live(id)}`)).body.toString());
    assert.ok(!(await pageOf(GAME)).systemFiles.some((f) => f.path.includes('SoundFonts')));
    assert.ok((await pageOf(LINK)).systemFiles.some((f) => f.path === 'mkxp-z/SoundFonts/TimGM6mb.sf2'));
    const pkg = async (id) => JSON.parse(readZip((await get(`/g/${await keyOf(id)}/${id}/mimikin-${mkxp.packageVersion()}.mkxpz`)).body)[0].data.toString());
    assert.strictEqual('midiSoundFont' in await pkg(GAME), false);
    assert.strictEqual((await pkg(LINK)).midiSoundFont, sf);
    // Адрес пакета зависит от правил: старые пакеты без шрифта из кэша не берутся
    assert.ok(mkxp.PACKAGE_RULES >= 3);
    // Большая Graphics не съедает лимит обхода: .mid в Audio находится
    const big = path.join(root, 'midi-big'); fx.makeGame(big, { engine: 'vxace', title: 'a', extra: { 'Audio/BGM/a.mid': 'x' } });
    fs.mkdirSync(path.join(big, 'Graphics/Pictures'), { recursive: true });
    for (let n = 0; n < 5200; n++) fs.writeFileSync(path.join(big, 'Graphics/Pictures', `p${n}.png`), '');
    assert.strictEqual(await mkxp.usesMidi({ root: big, engine: 'vxace', archive: '' }), true);
    // Обход упёрся в лимит и .mid не нашёл — всё равно «может»: в сборке 3 нет вшитого шрифта, без нашего музыка молчала бы
    const cut = path.join(root, 'midi-cut'); fx.makeGame(cut, { engine: 'vxace', title: 'a', extra: { 'Audio/BGM/a.ogg': 'x' } });
    fs.mkdirSync(path.join(cut, 'Audio/SE'), { recursive: true });
    for (let n = 0; n < 5100; n++) fs.writeFileSync(path.join(cut, 'Audio/SE', `s${n}.ogg`), '');
    assert.strictEqual(await mkxp.usesMidi({ root: cut, engine: 'vxace', archive: '' }), true);
    assert.ok(mkxp.PACKAGE_RULES >= 4, 'правило поменяло mkxp.json части игр — новый адрес пакета');
});

test('RGSS: /rgss/soundfonts/ — файл с кэшем на год, лицензия текстом, чужие имена и обход папки — 404', async () => {
    const dir = path.join(__dirname, '..', 'rgss', 'soundfonts');
    const want = fs.readFileSync(path.join(dir, 'TimGM6mb.sf2'));
    assert.strictEqual(sha(want), 'c5378b62028c920cb11e4803327983fee2f2cdff5dc89c708e39da417e51c854', 'тот самый закреплённый файл');
    const res = await get('/rgss/soundfonts/TimGM6mb.sf2');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['content-type'], 'audio/x-soundfont');
    assert.strictEqual(res.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(Number(res.headers['content-length']), want.length);
    assert.ok(res.body.equals(want));
    for (const name of ['TimGM6mb.LICENSE.txt', 'TimGM6mb.copyright.txt']) {
        const lic = await get(`/rgss/soundfonts/${name}`);
        assert.deepStrictEqual([lic.status, lic.headers['content-type']], [200, 'text/plain; charset=utf-8'], name);
    }
    assert.match((await get('/rgss/soundfonts/TimGM6mb.LICENSE.txt')).body.toString(), /GNU GENERAL PUBLIC LICENSE/);
    for (const bad of ['README.md', 'Other.sf2', 'timgm6mb.sf2', '..%2Fmkxpconfig.js', '..%2Ffonts%2FLiberationSans-Regular.ttf', '%2e%2e%2f%2e%2e%2fcore.js',
        'TimGM6mb.sf2.txt', 'TimGM6mb.LICENSE.txt.sf2', '.%2e/soundfonts/TimGM6mb.sf2']) {
        assert.strictEqual((await get(`/rgss/soundfonts/${bad}`)).status, 404, bad);
    }
    assert.strictEqual((await get('/rgss/soundfonts/')).status, 404);
});
