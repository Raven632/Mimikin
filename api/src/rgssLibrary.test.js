// Текст в stdout тестового файла ломает запускатель (см. http.test.js): журнал приложения — в stderr. До загрузки модулей
console.log = console.info = console.debug = console.error;
// Игры RPG Maker XP / VX / VX Ace в библиотеке (шаг 1): база (движок, библиотека RGSS, RTP, название и обложка из Game.ini),
// сверка папок, список игр и ревизия, сейвы — файлы движка как слоты, «Скачать сейвы» сырыми файлами и «Загрузить сейвы» из архива,
// время игры из сейвов движка («Наиграно», подпись слота).
// Своя временная папка игр и кэш в памяти: данные dev (там игры — ссылки на прод) тест не видит и не трогает
const { test, mock, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

// Всё это — до подключения модулей приложения: пути читаются при загрузке config/index.js. Пути не стираем, а ставим свои:
// dotenv не перекрывает заданное, а стёртое мог бы вернуть из .env (и тогда тест писал бы в сейвы dev)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rgss-library-'));
// Архивы и распакованное тестом — отдельно от папки игр: сверка библиотеки приняла бы их за игры
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rgss-library-work-'));
process.env.GAMES_DIR = root;
for (const [k, rel] of [['EXTRACT_TMP', '_tmp_uploads'], ['SAVES_DIR', '_saves'], ['OLD_DIR', '_old'], ['TRASH_DIR', '_trash'],
    ['INBOX_DIR', '_inbox'], ['BACKUPS_DIR', '_backups'], ['AUDIOCACHE', '.audio-cache']]) process.env[k] = path.join(root, rel);
process.env.OFFLINE = '1';
// Модель распознавания картинок галереи тесты не качают
process.env.GALLERY_VISION = '0';
// Кэш списка игр — в памяти процесса: живой Redis dev этот тест не видит вовсе
process.env.REDIS_URL = 'memory';

const config = require('./config/index.js');
const dbService = require('./db/database.js');
const galleryService = require('./services/gallery.js');
const { invalidateGamesList } = require('./utils/cache.js');
const { createSaveStore } = require('./utils/savestore.js');
const { parseSave, readProgress, updateProgress } = require('./utils/saveprogress.js');
const { rgssPlaytime, readMarshal } = require('./utils/rgssSave.js');
const { captionsOf } = require('./utils/saveCaption.js');
const fx = require('./utils/rgssFixture.js');

// Галерея игр RGSS не касается (у них нет img/), а её фоновая подготовка жила бы дольше теста
mock.method(galleryService, 'prepare', () => {});
mock.method(galleryService, 'prepareWhenQuiet', async () => {});
mock.method(galleryService, 'forget', async () => {});

// PNG с заголовком 1280×720: мельче 480×270 картинку титулом уже не считают, а размер читается из IHDR
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from('00000500000002d0', 'hex'), Buffer.alloc(40, 7)]);
const put = (file, data = '') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
const game = (id) => path.join(root, id);
const row = (id) => dbService.get().get('SELECT * FROM games WHERE id = ?', [id]);
// Настоящая MV: index.html вместе с js/rpg_core.js и название в data/System.json
const mvGame = (id, title = 'Moon Flower') => {
    put(path.join(game(id), 'index.html'), '<html></html>');
    put(path.join(game(id), 'js', 'rpg_core.js'), '');
    put(path.join(game(id), 'data', 'System.json'), JSON.stringify({ gameTitle: title }));
};
// Сейв движка — Marshal (04 08), внутри Hash «{»; в хранилище и по сети — base64, он начинается с «BAh»
const rgssSave = (n = 3000) => Buffer.concat([Buffer.from([4, 8, 0x7b]), crypto.randomBytes(n)]);
const hasSevenZip = () => (process.env.PATH || '').split(path.delimiter).some((dir) => fs.existsSync(path.join(dir, '7zz')));

let server;
let base = '';
// Запрос к маленькому приложению: настоящие маршруты списка игр и сейвов, человек — владелец (вход проверен раньше)
function call(method, url, { json, raw, type } = {}) {
    return new Promise((resolve, reject) => {
        const body = raw || (json === undefined ? undefined : Buffer.from(JSON.stringify(json)));
        const headers = body ? { 'content-length': body.length, 'content-type': type || 'application/json' } : {};
        const req = http.request(`${base}${url}`, { method, headers }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                const buf = Buffer.concat(chunks);
                let data = null;
                try { data = JSON.parse(buf.toString()); } catch {}
                resolve({ status: res.statusCode, headers: res.headers, raw: buf, data });
            });
        });
        req.on('error', reject);
        req.end(body);
    });
}
// «Загрузить сейвы»: архив полем saves, как его шлёт окно игры
const sendSaves = (id, zip) => {
    const boundary = '----rgsssaves';
    const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="saves"; filename="s.zip"\r\nContent-Type: application/zip\r\n\r\n`);
    return call('POST', `/api/saves/import/${encodeURIComponent(id)}`, { raw: Buffer.concat([head, zip, Buffer.from(`\r\n--${boundary}--\r\n`)]), type: `multipart/form-data; boundary=${boundary}` });
};

before(async () => {
    fs.mkdirSync(config.EXTRACT_TMP, { recursive: true });
    await dbService.init(root);
    const scraper = { requestScrape: () => 0 };
    dbService.setDependencies(null, scraper, root, null);
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.person = { id: 'owner', isOwner: true }; next(); });
    app.use('/api/games', require('./routes/games.js'));
    app.use('/api/saves', require('./routes/saves.js')(config.EXTRACT_TMP));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    server?.closeAllConnections?.();
    server?.close();
    await dbService.get()?.close().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
});

test('изоляция: папки игр, сейвов, распаковки и корзины — во временной папке теста, не в данных dev', () => {
    for (const k of ['GAMES_DIR', 'EXTRACT_TMP', 'SAVES_DIR', 'OLD_DIR', 'TRASH_DIR', 'INBOX_DIR', 'BACKUPS_DIR', 'AUDIOCACHE']) {
        assert.ok(config[k].startsWith(root), `${k}: ${config[k]}`);
        assert.ok(!config[k].startsWith('/games'), k);
    }
    assert.ok(!config.SAVES_DIR.startsWith('/games'));
    assert.strictEqual(config.OFFLINE, true);
});

test('база: игра RGSS — движок, библиотека, RTP, название и титул из Game.ini; своя обложка главнее; MV — пустые поля', async () => {
    fx.makeGame(game('Ace_Game'), { engine: 'vxace', title: 'Crysalis Test', rtp: 'RPGVXAce',
        extra: { 'Graphics/Titles1/Zeta.png': PNG, 'Graphics/Titles1/Alpha.png': PNG, 'Graphics/Titles1/Thumbs.db': 'x' } });
    fx.makeGame(game('Knight_XP'), { engine: 'xp', title: 'Knight Blade', rtp: ['Standard'], extra: { 'Graphics/Titles/Title.jpg': PNG } });
    fx.makeGame(game('Aether_VX'), { engine: 'vx', title: 'Aetherion', archiveOnly: true, extra: { 'Graphics/System/Title.png': PNG, 'Graphics/System/Window.png': PNG } });
    fx.makeGame(game('Own_Cover'), { engine: 'vxace', title: 'Own Cover', extra: { 'cover.jpg': PNG, 'Graphics/Titles1/T.png': PNG } });
    mvGame('Moon_MV');
    for (const id of ['Ace_Game', 'Knight_XP', 'Aether_VX', 'Own_Cover', 'Moon_MV']) await dbService.addGameToDB(id, game(id));
    const pick = async (id) => { const r = await row(id); return [r.engine, r.engine_version, r.rtp, r.title, r.cover]; };
    assert.deepStrictEqual(await pick('Ace_Game'), ['vxace', 'RGSS300', 'RPGVXAce', 'Crysalis Test', 'Ace_Game/Graphics/Titles1/Alpha.png'], 'первый титул по имени');
    assert.deepStrictEqual(await pick('Knight_XP'), ['xp', 'RGSS102E', 'Standard', 'Knight Blade', 'Knight_XP/Graphics/Titles/Title.jpg']);
    assert.deepStrictEqual(await pick('Aether_VX'), ['vx', 'RGSS202E', '', 'Aetherion', 'Aether_VX/Graphics/System/Title.png'], 'игра в архиве, VX: титул — System/Title.*');
    assert.strictEqual((await row('Own_Cover')).cover, 'Own_Cover/cover.jpg', 'cover.jpg автора главнее титула');
    assert.deepStrictEqual(await pick('Moon_MV'), ['', '', '', 'Moon Flower', null]);
});

test('база: новая версия (refreshGame) и возврат прежней (restoreGame) пересчитывают движок по файлам; название под замком не трогают', async () => {
    mvGame('Swap_Game', 'Swap MV');
    await dbService.addGameToDB('Swap_Game', game('Swap_Game'));
    assert.strictEqual((await row('Swap_Game')).engine, '');
    // Новая версия — уже на VX Ace
    fs.rmSync(game('Swap_Game'), { recursive: true, force: true });
    fx.makeGame(game('Swap_Game'), { engine: 'vxace', title: 'Swap Ace', rtp: 'RPGVXAce', extra: { 'Graphics/Titles1/New.png': PNG } });
    await dbService.get().run("UPDATE games SET cover = '' WHERE id = 'Swap_Game'");
    await dbService.refreshGame('Swap_Game', game('Swap_Game'));
    let r = await row('Swap_Game');
    assert.deepStrictEqual([r.engine, r.engine_version, r.rtp, r.title, r.cover], ['vxace', 'RGSS300', 'RPGVXAce', 'Swap Ace', 'Swap_Game/Graphics/Titles1/New.png']);
    // Название вписано руками — новая версия его не меняет, движок — меняет
    await dbService.get().run(`UPDATE games SET title = 'Моё название', meta_locked = '["title"]' WHERE id = 'Swap_Game'`);
    fs.rmSync(game('Swap_Game'), { recursive: true, force: true });
    fx.makeGame(game('Swap_Game'), { engine: 'xp', title: 'Swap XP' });
    await dbService.refreshGame('Swap_Game', game('Swap_Game'));
    r = await row('Swap_Game');
    assert.deepStrictEqual([r.engine, r.rtp, r.title], ['xp', '', 'Моё название']);
    // Вернули прежнюю версию — снова MV
    fs.rmSync(game('Swap_Game'), { recursive: true, force: true });
    mvGame('Swap_Game', 'Swap MV');
    await dbService.restoreGame('Swap_Game', { title: 'Swap MV', my_version: '', cover: '' });
    r = await row('Swap_Game');
    assert.deepStrictEqual([r.engine, r.engine_version, r.rtp], ['', '', '']);
    // Патч движок не пересчитывает: игра та же
    fs.rmSync(game('Swap_Game'), { recursive: true, force: true });
    fx.makeGame(game('Swap_Game'), { engine: 'vx', title: 'Swap VX' });
    await dbService.refreshGame('Swap_Game', game('Swap_Game'), { patch: true, archiveName: 'patch.zip' });
    assert.strictEqual((await row('Swap_Game')).engine, '');
});

test('сверка: Game.ini пришёл позже — движок, название вместо имени папки и титул; найденное название и MV не трогает', async () => {
    // Папку копируют руками: картинки уже здесь, Game.ini и скриптов ещё нет
    put(path.join(game('Late_Game'), 'Graphics', 'Titles1', 'T.png'), PNG);
    put(path.join(game('Found_Game'), 'Audio', 'BGM', 'a.ogg'), 'x');
    await dbService.syncDatabase();
    assert.deepStrictEqual([(await row('Late_Game')).engine, (await row('Late_Game')).title, (await row('Late_Game')).cover], ['', 'Late Game', null]);
    // Поиск данных успел найти настоящее название
    await dbService.get().run("UPDATE games SET title = 'Real Name' WHERE id = 'Found_Game'");
    fx.makeGame(game('Late_Game'), { engine: 'vxace', title: 'Late Arrival', rtp: 'RPGVXAce' });
    fx.makeGame(game('Found_Game'), { engine: 'vx', title: 'Ini Name' });
    await dbService.syncDatabase();
    const late = await row('Late_Game');
    assert.deepStrictEqual([late.engine, late.engine_version, late.rtp, late.title, late.cover],
        ['vxace', 'RGSS300', 'RPGVXAce', 'Late Arrival', 'Late_Game/Graphics/Titles1/T.png']);
    const found = await row('Found_Game');
    assert.deepStrictEqual([found.engine, found.title], ['vx', 'Real Name'], 'найденное поиском название главнее Game.ini');
    assert.strictEqual((await row('Moon_MV')).engine, '', 'MV-игру сверка не трогает');
    // Повторная сверка ничего не ломает
    await dbService.syncDatabase();
    assert.strictEqual((await row('Late_Game')).title, 'Late Arrival');
});

test('список игр отдаёт engine, engineVersion, rtp; ревизия не считает игру RGSS «не запустится», а без скриптов — считает', async () => {
    fx.makeGame(game('Broken_Ace'), { engine: 'vxace', title: 'Broken' });
    await dbService.addGameToDB('Broken_Ace', game('Broken_Ace'));
    fs.rmSync(path.join(game('Broken_Ace'), 'Data'), { recursive: true, force: true });
    await invalidateGamesList();
    const list = await call('GET', '/api/games');
    assert.strictEqual(list.status, 200);
    const of = (id) => list.data.find((g) => g.id === id);
    assert.deepStrictEqual(['engine', 'engineVersion', 'rtp'].map((k) => of('Ace_Game')[k]), ['vxace', 'RGSS300', 'RPGVXAce']);
    assert.deepStrictEqual(['engine', 'engineVersion', 'rtp'].map((k) => of('Knight_XP')[k]), ['xp', 'RGSS102E', 'Standard']);
    assert.deepStrictEqual(['engine', 'engineVersion', 'rtp'].map((k) => of('Moon_MV')[k]), ['', '', ''], 'у MV — пустые строки');
    const audit = await call('GET', '/api/games/audit');
    assert.strictEqual(audit.status, 200);
    const broken = audit.data.broken.map((b) => b.id);
    for (const id of ['Ace_Game', 'Knight_XP', 'Aether_VX', 'Late_Game', 'Moon_MV']) assert.ok(!broken.includes(id), id);
    assert.ok(broken.includes('Broken_Ace'), 'Game.ini есть, а запускать нечем');
});

test('сейвы: файлы RGSS — слоты (same, старее — kept, история, удаление в историю), порядок Save1…Save12; parseSave их не разбирает', async () => {
    const store = createSaveStore(config.SAVES_DIR);
    const v1 = rgssSave().toString('base64');
    const v2 = rgssSave().toString('base64');
    const t0 = Date.now() - 60000;
    assert.strictEqual(await store.write('Ace_Game', 'Save01.rvdata2', v1, t0), 'saved');
    assert.strictEqual(await store.write('Ace_Game', 'Save01.rvdata2', v1, t0 + 1000), 'same');
    // С другого устройства — старее того, что на сервере: на месте остаётся серверный, присланный — в истории
    const older = await call('POST', '/api/saves/Ace_Game/Save01.rvdata2', { json: { value: v2, updatedAt: t0 - 5000 } });
    assert.deepStrictEqual(older.data, { success: true, kept: 'server' });
    assert.strictEqual((await store.list('Ace_Game'))['Save01.rvdata2'].value, v1);
    assert.strictEqual(await store.write('Ace_Game', 'Save01.rvdata2', v2, t0 + 2000), 'saved');
    // Общий файл от скриптов — тоже слот: удаление уходит в историю, а не стирает насовсем
    assert.strictEqual(await store.write('Ace_Game', 'Global.rvdata2', v1, t0), 'saved');
    await call('DELETE', '/api/saves/Ace_Game/Global.rvdata2');
    assert.strictEqual((await store.list('Ace_Game'))['Global.rvdata2'], undefined);
    const hist = await store.history('Ace_Game');
    const reasons = (key) => hist.find((s) => s.key === key)?.versions.map((v) => v.reason).sort();
    assert.deepStrictEqual(reasons('Save01.rvdata2'), ['conflict', 'saved']);
    assert.deepStrictEqual(reasons('Global.rvdata2'), ['deleted']);
    // Номер слота — перед расширением: Save2 раньше Save12 (по хвосту «rvdata2» у всех вышло бы 2)
    for (const n of [12, 2, 1]) await store.write('Order_Game', `Save${n}.rvdata`, v1, t0);
    await store.write('Order_Game', 'Save03.rvdata2', v1, t0);
    assert.deepStrictEqual((await store.history('Order_Game')).map((s) => s.key), ['Save1.rvdata', 'Save2.rvdata', 'Save03.rvdata2', 'Save12.rvdata']);
    // Разбор MV/MZ сейв RGSS не трогает: сразу ошибка, без LZString по сотням килобайт; прогресса из таких слотов нет
    assert.ok(v1.startsWith('BAh'));
    assert.throws(() => parseSave(v1), /rgss-save/);
    // Третий знак base64 берёт старшие два бита следующего байта: nil «0» (0x30) — «BAg», байт 0xFF — «BAj»
    assert.throws(() => parseSave(Buffer.from([4, 8, 0x30]).toString('base64')), /rgss-save/);
    assert.throws(() => parseSave(Buffer.from([4, 8, 0xff]).toString('base64')), /rgss-save/);
    assert.deepStrictEqual(parseSave('{"a":1}'), { a: 1 }, 'MV-сейвы — как раньше');
    // Сейв MV — LZString от JSON-объекта: первый знак у всех «N» (его даёт «{»), за сейв RGSS («BA…») он сойти не может
    const mv = require('lz-string').compressToBase64(JSON.stringify({ system: { _saveEnabled: true }, actors: { _data: [null] } }));
    assert.match(mv, /^N4Ig/);
    assert.deepStrictEqual(parseSave(mv).system, { _saveEnabled: true });
    assert.strictEqual(await readProgress('Ace_Game', config.SAVES_DIR), null);
});

test('«Скачать сейвы»: у игры RGSS — файлы движка с байтами сейва и его временем, битое пропущено; у MV — прежние *.json', { skip: !hasSevenZip() && 'нет 7zz' }, async () => {
    const store = createSaveStore(config.SAVES_DIR);
    const bytes = rgssSave(20000);
    const at = Date.now() - 3 * 3600 * 1000;
    await store.write('Knight_XP', 'Save1.rxdata', bytes.toString('base64'), at);
    await store.write('Knight_XP', 'Save2.rxdata', 'не base64!', at);
    await store.write('Knight_XP', 'RPG File1', '"чужой"', at);
    await store.write('Moon_MV', 'RPG File1', '"b"', at);
    const unzip = (buf) => {
        const dir = fs.mkdtempSync(path.join(work, 'unzip-'));
        fs.writeFileSync(path.join(dir, 's.zip'), buf);
        execFileSync('7zz', ['x', path.join(dir, 's.zip'), `-o${path.join(dir, 'out')}`, '-y'], { stdio: 'ignore' });
        return path.join(dir, 'out');
    };
    const rgss = await call('GET', '/api/saves/export/Knight_XP');
    assert.strictEqual(rgss.status, 200);
    const out = unzip(rgss.raw);
    assert.deepStrictEqual(fs.readdirSync(out).sort(), ['RPG%20File1.json', 'Save1.rxdata']);
    assert.ok(fs.readFileSync(path.join(out, 'Save1.rxdata')).equals(bytes), 'байт в байт, как писала игра');
    assert.ok(Math.abs(fs.statSync(path.join(out, 'Save1.rxdata')).mtimeMs - at) <= 2000, 'время файла — время сейва');
    assert.strictEqual(fs.readFileSync(path.join(out, 'RPG%20File1.json'), 'utf8'), '"чужой"');
    // Россыпь файлов убирается сразу после сборки архива — ответ мог прийти чуть раньше: ждём, но не дольше 2 с
    const leftovers = () => fs.readdirSync(config.EXTRACT_TMP).filter((f) => !f.endsWith('.zip'));
    for (let i = 0; i < 40 && leftovers().length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(leftovers(), [], 'временная папка с файлами убрана');
    const mv = await call('GET', '/api/saves/export/Moon_MV');
    const mvOut = unzip(mv.raw);
    assert.deepStrictEqual(fs.readdirSync(mvOut), ['RPG%20File1.json']);
    assert.strictEqual(fs.readFileSync(path.join(mvOut, 'RPG%20File1.json'), 'utf8'), '"b"');
});

test('«Загрузить сейвы»: Save03.rvdata2 из архива — base64 в хранилище; сейвы MV в игру RGSS и наоборот — saves-format', { skip: !hasSevenZip() && 'нет 7zz' }, async () => {
    const packs = fs.mkdtempSync(path.join(work, 'pack-'));
    const pack = (name, files) => {
        const dir = path.join(packs, name);
        fs.mkdirSync(dir);
        for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), v);
        execFileSync('7zz', ['a', '-tzip', path.join(packs, `${name}.zip`), ...Object.keys(files)], { cwd: dir, stdio: 'ignore' });
        return fs.readFileSync(path.join(packs, `${name}.zip`));
    };
    const bytes = rgssSave(5000);
    const ok = await sendSaves('Ace_Game', pack('ace', { 'Save03.rvdata2': bytes }));
    assert.deepStrictEqual([ok.status, ok.data.success, ok.data.skipped], [200, true, 0]);
    const store = createSaveStore(config.SAVES_DIR);
    assert.strictEqual((await store.list('Ace_Game'))['Save03.rvdata2'].value, bytes.toString('base64'), 'байты, а не текст utf8');
    const mvIntoRgss = await sendSaves('Ace_Game', pack('mv', { 'RPG%20File1.json': '"a"', 'file2.rpgsave': 'x' }));
    assert.deepStrictEqual([mvIntoRgss.status, mvIntoRgss.data.reason], [400, 'saves-format']);
    const rgssIntoMv = await sendSaves('Moon_MV', pack('rgss', { 'Save01.rvdata2': bytes }));
    assert.deepStrictEqual([rgssIntoMv.status, rgssIntoMv.data.reason], [400, 'saves-format']);
    const mixed = await sendSaves('Ace_Game', pack('mixed', { 'Save04.rvdata2': bytes, 'MZ_file1.json': '"a"' }));
    assert.deepStrictEqual([mixed.status, mixed.data.skipped], [200, 1]);
    assert.ok((await store.list('Ace_Game'))['Save04.rvdata2']);
    assert.strictEqual((await store.list('Ace_Game'))['MZ_file1'], undefined);
});

test('«Загрузить сейвы»: ссылки из архива не читаются (Save06 → Save05, Save07 → файл вне архива) — берём только настоящие файлы', { skip: !hasSevenZip() && 'нет 7zz' }, async () => {
    const dir = fs.mkdtempSync(path.join(work, 'links-'));
    const bytes = rgssSave(1000);
    fs.writeFileSync(path.join(dir, 'Save05.rvdata2'), bytes);
    fs.symlinkSync('Save05.rvdata2', path.join(dir, 'Save06.rvdata2'));
    fs.symlinkSync('/etc/hostname', path.join(dir, 'Save07.rvdata2'));
    // -snl — ссылки кладутся в zip ссылками, как их положил бы архиватор с Linux или macOS
    execFileSync('7zz', ['a', '-tzip', '-snl', path.join(dir, 'links.zip'), 'Save05.rvdata2', 'Save06.rvdata2', 'Save07.rvdata2'], { cwd: dir, stdio: 'ignore' });
    const res = await sendSaves('Ace_Game', fs.readFileSync(path.join(dir, 'links.zip')));
    assert.strictEqual(res.status, 200, JSON.stringify(res.data));
    const saves = await createSaveStore(config.SAVES_DIR).list('Ace_Game');
    assert.strictEqual(saves['Save05.rvdata2'].value, bytes.toString('base64'));
    assert.strictEqual(saves['Save06.rvdata2'], undefined, 'ссылка на сейв рядом — не сейв');
    assert.strictEqual(saves['Save07.rvdata2'], undefined, 'ссылка наружу — тем более');
});

// Сейв, как его пишет движок: несколько Marshal.dump подряд. Ключи Hash у VX Ace — символы (фикстура пишет строки), объект Game_System —
// «o»: их собираем здесь байтами. Тело значения из фикстуры — без своих «04 08»
const rb = {
    body: (v) => fx.marshal(v).subarray(2),
    sym: (s) => Buffer.concat([Buffer.from([0x3a, s.length + 5]), Buffer.from(s)]),
    // Hash с ключами-символами: [[имя, байты значения], …]
    hash: (pairs) => Buffer.concat([Buffer.from([0x7b, pairs.length + 5]), ...pairs.flatMap(([k, v]) => [rb.sym(k), v])]),
    // Целое 'i' до 2^31 (w_long: 0 — 0, иначе длина и байты от младшего)
    int: (n) => {
        if (n === 0) return Buffer.from([0x69, 0]);
        const b = [];
        for (let x = n; x > 0; x = Math.floor(x / 256)) b.push(x % 256);
        return Buffer.from([0x69, b.length, ...b]);
    },
    dump: (...parts) => Buffer.concat([Buffer.from([4, 8]), ...parts]),
};
const aceHeader = (shown) => rb.dump(rb.hash([['characters', rb.body([['Actor1', 0]])], ...(shown ? [['playtime_s', rb.body(shown)]] : [])]));
const aceContents = (frames) => rb.dump(rb.hash([
    ['system', Buffer.concat([Buffer.from([0x6f]), rb.sym('Game_System'), Buffer.from([7]), rb.sym('@save_disabled'), Buffer.from([0x46]), rb.sym('@frames_on_save'), rb.int(frames)])],
    ['party', Buffer.concat([Buffer.from([0x75]), rb.sym('Table'), Buffer.from([8, 1, 2, 3])])],
]));

test('время игры RGSS — часы самой игры из сейва: VX Ace (playtime_s, без него @frames_on_save), VX — кадры / 60, XP — / 40', () => {
    assert.strictEqual(rgssPlaytime(Buffer.concat([aceHeader('01:02:03'), aceContents(99)]), 'rvdata2'), 3723, 'строка заголовка главнее кадров');
    assert.strictEqual(rgssPlaytime(Buffer.concat([aceHeader('123:00:05'), aceContents(0)])), 123 * 3600 + 5, 'больше 99 часов');
    assert.strictEqual(rgssPlaytime(Buffer.concat([aceHeader(''), aceContents(60 * 754)])), 754, 'свой заголовок у скрипта сейвов — часы Game_System');
    assert.strictEqual(rgssPlaytime(Buffer.concat([aceHeader(''), aceContents(60 * 70000)])), 70000, 'целое в три байта');
    const old = Buffer.concat([fx.marshal([['001-Fighter01', 0], ['002-Fighter02', 3]]), fx.marshal(40 * 125), fx.marshal(null)]);
    assert.strictEqual(rgssPlaytime(old, 'rxdata'), 125, 'XP: 40 кадров в секунде');
    assert.strictEqual(rgssPlaytime(old, 'rvdata'), Math.floor(40 * 125 / 60), 'VX: 60');
    assert.strictEqual(rgssPlaytime(Buffer.concat([fx.marshal([]), fx.marshal(0)]), 'rvdata'), 0, 'пустой отряд и ноль — тоже время');
    // Ссылка «@» на уже прочитанный объект и символ «;» — как пишет Ruby при повторах
    const linked = rb.dump(Buffer.from([0x5b, 7]), rb.body(['a', 1]), Buffer.from([0x40, 6]));
    assert.deepStrictEqual(readMarshal(linked, 0).value, [['a', 1], ['a', 1]]);
    // Не сейв движка или испорченный — времени нет, а не ошибка и не мусорное число
    for (const bad of [
        fx.marshal({ mimikin: 1 }),                                                  // общий файл скриптов: Hash без часов и без второй части
        Buffer.concat([fx.marshal(['x']), fx.marshal(100)]),                          // массив не пар — не персонажи
        Buffer.concat([fx.marshal([['a', 1]]), fx.marshal('100')]),                   // вместо кадров строка
        Buffer.concat([fx.marshal([['a', 1]]), fx.marshal(-5)]),
        Buffer.from([4, 8, 0x5b, 0x7f]),                                             // массив длиннее файла
        Buffer.from([4, 8, 0x40, 6]),                                                // ссылка в пустоту
        Buffer.from([4, 9, 0x30]),
        Buffer.concat([Buffer.from([4, 8]), ...Array(100).fill(Buffer.from([0x5b, 6]))]),   // вложенность глубже предела
        Buffer.alloc(0),
    ]) assert.strictEqual(rgssPlaytime(bad, 'rvdata2'), null, bad.toString('hex').slice(0, 40));
});

test('время игры RGSS: раздутый сейв не держит сервер — у VX Ace чтение кончается на :system, дальше предел узлов', () => {
    // «Карта» из 300 000 значений — больше предела узлов (у настоящей карты это события со всеми командами)
    const map = Buffer.concat([Buffer.from([0x5b, 3, 0xe0, 0x93, 0x04]), Buffer.alloc(300000, 0x30)]);
    const system = Buffer.concat([Buffer.from([0x6f]), rb.sym('Game_System'), Buffer.from([6]), rb.sym('@frames_on_save'), rb.int(60 * 500)]);
    // :system первым, как пишет DataManager, — время есть, карта за ним не читается
    const first = rb.dump(rb.hash([['system', system], ['map', map]]));
    assert.strictEqual(rgssPlaytime(Buffer.concat([aceHeader(''), first]), 'rvdata2'), 500);
    assert.deepStrictEqual([...readMarshal(first, 0, { stopAfter: ':system' }).value.keys()], [':system']);
    // Свой порядок, :system за картой: чтение упирается в предел — времени нет, а не секунды разбора на каждой записи
    const last = rb.dump(rb.hash([['map', map], ['system', system]]));
    assert.strictEqual(rgssPlaytime(Buffer.concat([aceHeader(''), last]), 'rvdata2'), null);
    // Без stopAfter Hash читается целиком
    const small = rb.dump(rb.hash([['system', system], ['party', rb.body([1, 2])]]));
    assert.deepStrictEqual([...readMarshal(small, 0).value.keys()], [':system', ':party']);
});

test('время игры RGSS: «Наиграно» и подпись слота — из сейвов движка (наибольшее), общий файл скриптов не слот прогресса', async () => {
    const id = 'Ace_Time';
    fx.makeGame(game(id), { engine: 'vxace', title: 'Ace Time' });
    await dbService.addGameToDB(id, game(id));
    const store = createSaveStore(config.SAVES_DIR);
    const t0 = Date.now() - 3600e3;
    const b64 = (buf) => buf.toString('base64');
    await store.write(id, 'Save01.rvdata2', b64(Buffer.concat([aceHeader('02:00:00'), aceContents(0)])), t0);
    await store.write(id, 'Save02.rvdata2', b64(Buffer.concat([aceHeader('00:30:00'), aceContents(0)])), t0 + 60e3);
    await store.write(id, 'Global.rvdata2', b64(fx.marshal({ clear: true })), t0 + 120e3);
    const p = await readProgress(id, config.SAVES_DIR);
    // Свежий слот — второй (загрузили старый сейв или начали заново), время — наибольшее из всех
    assert.deepStrictEqual([p.playtime, p.nowPlaytime, p.slot, p.level, p.gold, p.map], [7200, 1800, 'Save02.rvdata2', null, null, null]);
    await updateProgress(id);
    const r = await row(id);
    assert.strictEqual(r.playtime, 7200, '«Наиграно» и «начатые игры» берут games.playtime');
    assert.ok(JSON.parse(r.progress).savedAt > 0);
    // XP: тот же путь, 40 кадров в секунде
    await store.write('Xp_Time', 'Save1.rxdata', b64(Buffer.concat([fx.marshal([['001-Fighter01', 0]]), fx.marshal(40 * 90)])), t0);
    assert.strictEqual((await readProgress('Xp_Time', config.SAVES_DIR)).playtime, 90);
    // Подпись слота в «Истории сейвов»: время у сейва и у его прежней версии (имя движка берётся из папки версии)
    await store.write('Xp_Time', 'Save1.rxdata', b64(Buffer.concat([fx.marshal([['001-Fighter01', 0]]), fx.marshal(40 * 150)])), t0 + 1000);
    const hist = (await store.history('Xp_Time')).find((s) => s.key === 'Save1.rxdata');
    const items = [hist.current, ...hist.versions];
    const caps = await captionsOf('Xp_Time', items, { runs: null });
    assert.deepStrictEqual(caps.map((c) => c && c.playtime), [150, 90]);
    assert.deepStrictEqual([caps[0].level, caps[0].gold, caps[0].map, caps[0].leader], [null, null, '', '']);
    const global = (await store.history(id)).find((s) => s.key === 'Global.rvdata2');
    assert.deepStrictEqual(await captionsOf(id, [global.current]), [null], 'файл без часов — без подписи');
});
