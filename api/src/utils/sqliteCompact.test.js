// Журнал приложения — в stderr: строка с кириллицей в stdout ломает запускатель тестов (http.test.js, начало)
console.log = console.info = console.debug = console.error;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const { compact, deps } = require('./sqliteCompact.js');

// Файлы-кэши SQLite (реплики сцен, «Спросить игру»): журнал и пустое место после пересборок
let tmp;
const size = (f) => (fs.existsSync(f) ? fs.statSync(f).size : 0);
const free = deps.free;
// Свободное место подставное: сжатию нужен гигабайт сверху, а на тесной машине его нет, и тесты падали бы без видимой причины
const plenty = async () => 1e12;
const was = [console.log, console.warn];
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite-compact-')); console.log = () => {}; console.warn = () => {}; deps.free = plenty; });
after(() => { [console.log, console.warn] = was; deps.free = free; fs.rmSync(tmp, { recursive: true, force: true }); });
// Файл с пустым местом: 12 МБ записаны и стёрты, как после пересборок; журнал остаётся рядом — чужое соединение открыто
const bloat = async (db) => {
    await db.exec("CREATE TABLE junk (x); INSERT INTO junk SELECT randomblob(65536) FROM (WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 192) SELECT i FROM n); DROP TABLE junk");
};
const store = async (name, rows) => {
    const file = path.join(tmp, name);
    const db = await open({ filename: file, driver: sqlite3.Database });
    await db.exec('PRAGMA journal_mode = WAL; CREATE TABLE t (id INTEGER PRIMARY KEY, x)');
    await db.run('INSERT INTO t SELECT value, randomblob(?) FROM json_each(?)', [1024, JSON.stringify(Array.from({ length: rows }, (_, i) => i + 1))]);
    return { file, db };
};

test('пустого больше четверти — файл сжат, журнал сведён, строки те же, соседнее соединение читает дальше', async () => {
    const { file, db } = await store('big-hole.db', 500);
    const before = await db.all('SELECT id, hex(x) AS x FROM t ORDER BY id');
    await bloat(db);
    assert.ok(size(`${file}-wal`) > 8e6, 'журнал перед проверкой большой');
    assert.equal(await compact(file, 'тест'), true);
    assert.ok(size(file) < 2e6, `файл ${size(file)}`);
    assert.equal(size(`${file}-wal`), 0);
    assert.deepEqual(await db.all('SELECT id, hex(x) AS x FROM t ORDER BY id'), before);
    await db.close();
});

test('файл прежней версии сжимается один раз и при малой доле пустого, дальше — только когда его больше четверти', async () => {
    const { file, db } = await store('some-hole.db', 45000);
    await bloat(db);   // 12 МБ из 60
    assert.equal(await compact(file, 'тест'), true, 'первый раз');
    const tight = size(file);
    await bloat(db);
    assert.equal(await compact(file, 'тест'), false, 'снова 12 МБ из 60 — не четверть');
    assert.ok(size(file) > tight + 8e6);
    await db.exec('DELETE FROM t WHERE id > 20000');
    assert.equal(await compact(file, 'тест'), true, 'стёрто больше половины');
    assert.ok(size(file) < tight / 2);
    await db.close();
});

test('мало места, файла нет — не сжимаем и не падаем', async () => {
    const { file, db } = await store('no-room.db', 500);
    await bloat(db);
    deps.free = async () => 500e6;
    assert.equal(await compact(file, 'тест'), false, 'меньше запаса в гигабайт');
    assert.ok(size(file) > 12e6, 'файл прежний');
    assert.equal(size(`${file}-wal`), 0, 'журнал сводится и без лишнего места');
    deps.free = async () => { throw new Error('ENOSYS'); };
    assert.equal(await compact(file, 'тест'), false, 'место не узнать');
    deps.free = plenty;
    await db.close();
    assert.equal(await compact(path.join(tmp, 'nothing.db'), 'тест'), false);
    assert.equal(fs.existsSync(path.join(tmp, 'nothing.db')), false, 'пустой файл не заводится');
});

test('место кончилось посреди сжатия — журнал не остаётся большим, файл прежний', async (t) => {
    const { file, db } = await store('full.db', 500);
    await bloat(db);
    const before = size(file);
    const { exec } = db.constructor.prototype;
    t.after(() => { db.constructor.prototype.exec = exec; });
    db.constructor.prototype.exec = async function (sql) {
        if (sql !== 'VACUUM') return exec.call(this, sql);
        // Как у настоящего: страницы уже в журнале, а запись не состоялась
        await exec.call(this, 'BEGIN; CREATE TABLE half AS SELECT randomblob(65536) AS x FROM t LIMIT 192; ROLLBACK');
        assert.ok(size(`${file}-wal`) > 8e6, 'журнал посреди сжатия большой');
        throw new Error('SQLITE_FULL: database or disk is full');
    };
    assert.equal(await compact(file, 'тест'), false);
    assert.equal(size(`${file}-wal`), 0);
    assert.ok(size(file) >= before);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM t')).n, 500);
    await db.close();
});

test('сбой уже после сжатия — ответ всё равно «сжат»: файл уже переписан', async (t) => {
    const { file, db } = await store('late-fail.db', 500);
    await bloat(db);
    const { exec } = db.constructor.prototype;
    t.after(() => { db.constructor.prototype.exec = exec; });
    db.constructor.prototype.exec = function (sql) { return /application_id/.test(sql) ? Promise.reject(new Error('SQLITE_BUSY')) : exec.call(this, sql); };
    assert.equal(await compact(file, 'тест'), true);
    assert.equal((await db.get('PRAGMA freelist_count')).freelist_count, 0);
    await db.close();
});

test('реплики и «Спросить игру»: журнал ограничен, пустое место прошлого раза уходит при открытии', async (t) => {
    const { SceneLines } = require('../services/sceneLines.js');
    const { AskIndex } = require('../services/askIndex.js');
    const gallery = require('../services/gallery.js');
    const media = gallery.mediaDir;
    t.after(() => { gallery.mediaDir = media; });
    const dir = path.join(tmp, 'caches');
    gallery.mediaDir = dir;
    for (const [make, name] of [[() => { const x = new SceneLines(); x.setDependencies({ gallery: {}, mediaDir: dir }); return x; }, 'scene-lines.db'], [() => new AskIndex(), 'ask-index.db']]) {
        const one = make();
        const db = await one.open();
        assert.equal((await db.get('PRAGMA journal_size_limit')).journal_size_limit, 8 * 1024 * 1024, name);
        await one.chain;
        await bloat(db);
        await one.close();
        assert.ok(size(path.join(dir, name)) > 12e6, name);
        const again = make();
        assert.ok(await again.open(), name);
        await again.chain;
        assert.ok(size(path.join(dir, name)) < 1e6, `${name}: ${size(path.join(dir, name))}`);
        await again.close();
    }
});
