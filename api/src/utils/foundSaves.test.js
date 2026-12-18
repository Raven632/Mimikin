// «Найдены сейвы» только про настоящие слоты: заглушка (меньше 15 минут игры) вопроса не рождает
const test = require('node:test');
const assert = require('node:assert');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');
const found = require('./foundSaves.js');
const { createSaveStore } = require('./savestore.js');

// Сейв MV как лежит в хранилище: обычный JSON, время игры — кадры (60 в секунду)
const slot = (seconds) => JSON.stringify({ system: { _framesOnSave: seconds * 60 }, party: { _gold: 1 }, map: { _mapId: 0 }, actors: { _data: [] } });

async function tmp(t) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'found-'));
    const games = await fsp.mkdtemp(path.join(os.tmpdir(), 'found-games-'));
    t.after(() => Promise.all([root, games].map((d) => fsp.rm(d, { recursive: true, force: true }))));
    return { root, games, store: createSaveStore(root) };
}
const row = { id: 'Game', title: 'Game', link: '' };
const ids = new Set(['Game']);

async function folderWith(games, files) {
    const dir = path.join(games, 'Game', 'www', 'save');
    await fsp.mkdir(dir, { recursive: true });
    for (const [name, body] of Object.entries(files)) await fsp.writeFile(path.join(dir, name), body);
}

test('папка игры: слот 60 с и file0 в 14 с — строки нет, и брать нечего', async (t) => {
    const { root, games, store } = await tmp(t);
    await folderWith(games, { 'file1.rpgsave': slot(60), 'file2.rpgsave': slot(14), 'config.rpgsave': 'CFG' });
    assert.strictEqual((await found.offer(root, store, row, ids, games)).folder, null);
    assert.strictEqual(await found.takeFolder(root, store, 'Game', games), 0);
    assert.deepStrictEqual(await store.list('Game'), {}, 'ни заглушки, ни config не скопированы');
});

test('папка игры: слот в 20 минут — один слот и seconds; заглушка рядом не считается и не берётся', async (t) => {
    const { root, games, store } = await tmp(t);
    await folderWith(games, { 'file1.rpgsave': slot(20 * 60), 'file2.rpgsave': slot(60), 'config.rpgsave': 'CFG' });
    const offer = await found.offer(root, store, row, ids, games);
    assert.deepStrictEqual([offer.folder.slots, offer.folder.seconds], [1, 1200]);
    assert.strictEqual(await found.takeFolder(root, store, 'Game', games), 1);
    assert.deepStrictEqual(Object.keys(await store.list('Game')).sort(), ['RPG Config', 'RPG File1']);
});

test('папка игры: время не прочиталось — слот считается (seconds 0)', async (t) => {
    const { root, games, store } = await tmp(t);
    await folderWith(games, { 'file1.rpgsave': 'NOT-A-SAVE' });
    const offer = await found.offer(root, store, row, ids, games);
    assert.deepStrictEqual([offer.folder.slots, offer.folder.seconds], [1, 0]);
});

test('сирота: только слот в 60 с — предложения нет, но «Ревизия» (orphanInfo) видит папку целиком', async (t) => {
    const { root, store } = await tmp(t);
    const orphan = path.join(root, 'Game_v1.0');
    await fsp.mkdir(orphan, { recursive: true });
    await fsp.writeFile(path.join(orphan, 'RPG%20File1.json'), slot(60));
    assert.deepStrictEqual((await found.offer(root, store, row, ids, '/nonexistent')).previous, []);
    assert.strictEqual((await found.orphanInfo(root, 'Game_v1.0')).slots, 1);
    assert.strictEqual(await found.takePrevious(root, store, 'Game', 'Game_v1.0'), 0);
    assert.deepStrictEqual(await store.list('Game'), {});
});

test('сирота: настоящий слот и заглушка — в предложении один слот с seconds, берётся один', async (t) => {
    const { root, store } = await tmp(t);
    const orphan = path.join(root, 'Game_v1.0');
    await fsp.mkdir(orphan, { recursive: true });
    await fsp.writeFile(path.join(orphan, 'RPG%20File1.json'), slot(3600));
    await fsp.writeFile(path.join(orphan, 'RPG%20File2.json'), slot(30));
    const prev = (await found.offer(root, store, row, ids, '/nonexistent')).previous;
    assert.deepStrictEqual(prev.map((p) => [p.dir, p.slots, p.seconds]), [['Game_v1.0', 1, 3600]]);
    assert.strictEqual(await found.takePrevious(root, store, 'Game', 'Game_v1.0'), 1);
    assert.deepStrictEqual(Object.keys(await store.list('Game')), ['RPG File1']);
});

test('slotSeconds: MV — кадры/60, нет счётчика или мусор — null', () => {
    assert.strictEqual(found.slotSeconds(slot(900), 'RPG File1'), 900);
    assert.strictEqual(found.slotSeconds('{}', 'RPG File1'), null);
    assert.strictEqual(found.slotSeconds('мусор', 'RPG File1'), null);
});
