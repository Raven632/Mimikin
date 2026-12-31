// Seedbox: обрыв связи в неудобные моменты (до open, на unlink, файл изменился). Заглушка ssh2 моделирует настоящее поведение: запросы, отправленные
// после закрытия связи, не отвечают никогда (sendOrBuffer кладёт их в буфер), ждущие в момент закрытия — «No response from server»
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { SeedboxService } = require('./seedbox.js');
const { InboxService } = require('./inbox.js');
const dbService = require('../db/database.js');
const { setSavedSecret } = require('../utils/secrets.js');

const CHUNK = 32768;
const OLD = Date.now() / 1000 - 600;
const big = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7 + (i >> 8)) & 255));
const tmps = (dir) => fs.readdirSync(dir).filter((n) => n.endsWith('.seedbox'));
const within = (p, ms) => Promise.race([p.then(() => 'done'), new Promise((r) => setTimeout(() => r('HANG'), ms).unref())]);

function server(files) {
    const mtimes = new Map();
    const clients = [];
    const st = { closed: false, reads: [], unlinks: 0 };
    const pending = new Set();
    // req: вызов, который по-настоящему ждёт ответа; после закрытия — молчит; в момент закрытия — ошибка
    const req = (cb, fn) => {
        if (st.closed) return; // как ssh2: буфер, ответа нет
        const r = { cb };
        pending.add(r);
        fn((...a) => { if (pending.delete(r)) cb(...a); });
    };
    const sftp = {
        readdir: (dir, cb) => req(cb, (done) => {
            const base = `${dir}/`;
            done(null, [...files.keys()].filter((k) => k.startsWith(base)).map((k) => ({ filename: k.slice(base.length), attrs: { size: files.get(k).length, mtime: mtimes.get(k) ?? OLD, isDirectory: () => false } })));
        }),
        stat: (p, cb) => req(cb, (done) => done(files.has(p) ? null : Object.assign(new Error('no'), { code: 2 }), { size: files.get(p)?.length, mtime: mtimes.get(p) ?? OLD })),
        open: (p, m, cb) => req(cb, (done) => done(files.has(p) ? null : new Error('no'), { p })),
        read: (h, buf, off, len, pos, cb) => req(cb, (done) => { st.reads.push(pos); sftp.onRead ? sftp.onRead(h, buf, off, len, pos, done) : done(null, files.get(h.p).copy(buf, off, pos, pos + len)); }),
        close: (h, cb) => req(cb, (done) => (sftp.onClose ? sftp.onClose(done) : done(null))),
        unlink: (p, cb) => req(cb, (done) => { st.unlinks += 1; sftp.onUnlink ? sftp.onUnlink(p, done) : (files.delete(p), done(null)); }),
    };
    // Обрыв: сначала 'close' (как client.js), потом ждущие запросы — ошибкой
    const drop = () => {
        if (st.closed) return;
        st.closed = true;
        clients.at(-1)?.emit('close');
        const err = new Error('No response from server');
        for (const r of [...pending]) { pending.delete(r); r.cb(err); }
    };
    // Обрыв чуть позже — только той связи, что его попросила: чтений в пути несколько, и опоздавший таймер рвал бы следующий проход
    const dropSoon = (ms) => { const own = clients.at(-1); setTimeout(() => { if (clients.at(-1) === own) drop(); }, ms); };
    class FakeClient extends EventEmitter {
        constructor() { super(); clients.push(this); st.closed = false; }
        connect() { setImmediate(() => this.emit('ready')); return this; }
        sftp(cb) { cb(null, sftp); }
        setNoDelay() {}
        destroy() { drop(); }
        end() {}
    }
    return { files, mtimes, clients, sftp, st, drop, dropSoon, FakeClient };
}

function setup(t, srv) {
    const inbox = fs.mkdtempSync(path.join(os.tmpdir(), 'skeptic-'));
    t.after(() => { fs.rmSync(inbox, { recursive: true, force: true }); setSavedSecret('seedbox', ''); });
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'warn', () => {});
    t.mock.method(dbService, 'get', () => ({ run: async () => {} }));
    setSavedSecret('seedbox', JSON.stringify({ host: 'box.example', port: 22, user: 'me', key: 'k', hostKey: 'hk', folder: 'dl' }));
    const box = new SeedboxService();
    box.Client = srv.FakeClient;
    box.setDependencies({ dir: inbox });
    box.watch(async () => []);
    box.readyRetryMs = 1e9;
    return { box, inbox };
}

test('связь закрылась до open (в room) — проход не должен виснеть', async (t) => {
    const srv = server(new Map([['dl/Game.7z', big(CHUNK * 3)]]));
    const { box, inbox } = setup(t, srv);
    box.uploads = { room: async () => { srv.drop(); await new Promise((r) => setTimeout(r, 5)); return { ok: true }; } };
    const r = await within(box.pull(), 1500);
    assert.strictEqual(r, 'done', 'проход завис: open после обрыва не отвечает, а fetch ждёт run');
});

test('обрыв во время unlink (после переименования) — следующий проход не должен качать архив снова', async (t) => {
    const data = big(CHUNK * 2 + 7);
    const srv = server(new Map([['dl/Game.7z', data]]));
    const { box, inbox } = setup(t, srv);
    srv.sftp.onUnlink = () => setImmediate(() => srv.drop()); // ответа нет, связь рвётся
    await within(box.pull(), 1500);
    assert.ok(fs.existsSync(path.join(inbox, 'Game.7z')), 'архив пришёл');
    // «Входящие» сразу (vouch) забрали архив в библиотеку
    fs.rmSync(path.join(inbox, 'Game.7z'));
    delete srv.sftp.onUnlink;
    srv.st.reads.length = 0;
    await within(box.pull(), 1500);
    assert.strictEqual(srv.st.reads.length, 0, 'архив скачан второй раз — второй импорт (дубликат в корзину), 2,5 ГБ впустую');
});

test('обрыв во время close ручки после последнего байта — архив второй раз не качается', async (t) => {
    const data = big(CHUNK + 3);
    const srv = server(new Map([['dl/Game.7z', data]]));
    const { box, inbox } = setup(t, srv);
    srv.sftp.onClose = () => srv.dropSoon(20); // ответ на close не приходит, связь умирает
    srv.sftp.onUnlink = () => {}; // unlink ушёл в мёртвую связь
    await within(box.pull(), 1500);
    const arrived = fs.existsSync(path.join(inbox, 'Game.7z'));
    if (arrived) fs.rmSync(path.join(inbox, 'Game.7z'));
    delete srv.sftp.onClose; delete srv.sftp.onUnlink;
    srv.st.reads.length = 0;
    await within(box.pull(), 1500);
    assert.strictEqual(srv.st.reads.length, 0, 'скачан заново');
});

test('файл вырос во время переноса — нельзя удалять на сервере полный и брать обрезанный', async (t) => {
    const data = big(CHUNK * 4);
    const srv = server(new Map([['dl/Game.7z', data.subarray(0, CHUNK * 2)]]));
    const { box, inbox } = setup(t, srv);
    let grown = false;
    srv.sftp.onRead = (h, buf, off, len, pos, done) => {
        if (!grown) { grown = true; srv.files.set('dl/Game.7z', data); srv.mtimes.set('dl/Game.7z', OLD + 30); }
        done(null, srv.files.get(h.p).copy(buf, off, pos, pos + len));
    };
    await within(box.pull(), 1500);
    const got = fs.existsSync(path.join(inbox, 'Game.7z')) ? fs.statSync(path.join(inbox, 'Game.7z')).size : -1;
    assert.ok(srv.files.has('dl/Game.7z') || got === data.length, 'обрезанный архив во «Входящих», полный удалён на сервере');
});

test('файл заменили (другое время) после обрыва — старый временный остаётся сиротой; тома из-за него не встают', async (t) => {
    const data = big(CHUNK * 3);
    const srv = server(new Map([['dl/Game.part2.rar', data]]));
    const { box, inbox } = setup(t, srv);
    srv.sftp.onRead = (h, buf, off, len, pos, done) => (pos < CHUNK ? done(null, data.copy(buf, off, pos, pos + len)) : srv.dropSoon(30));
    await within(box.pull(), 1500);
    assert.strictEqual(tmps(inbox).length, 1);
    delete srv.sftp.onRead;
    srv.mtimes.set('dl/Game.part2.rar', OLD + 99);
    await within(box.pull(), 1500);
    fs.writeFileSync(path.join(inbox, 'Game.part1.rar'), 'x');
    const ib = new InboxService();
    ib.setDependencies({ dir: inbox, uploads: { importFile: async () => {} } });
    const parts = ['Game.part1.rar', 'Game.part2.rar'].map((n) => ({ file: path.join(inbox, n), settled: true, mtime: 0 }));
    const ok = await ib.complete(path.join(inbox, 'Game'), parts, Date.now());
    assert.deepStrictEqual(tmps(inbox), [], 'сирота-временный остался (уберёт только перезапуск через 6 ч)');
});

test('место при докачке — room не знает, что большая часть уже скачана', async (t) => {
    const data = big(CHUNK * 8);
    const srv = server(new Map([['dl/Game.7z', data]]));
    const { box, inbox } = setup(t, srv);
    const asked = [];
    box.uploads = { room: async (o) => { asked.push(o); return { ok: true }; } };
    srv.sftp.onRead = (h, buf, off, len, pos, done) => (pos < CHUNK * 7 ? done(null, data.copy(buf, off, pos, pos + len)) : srv.dropSoon(30));
    await within(box.pull(), 1500);
    delete srv.sftp.onRead;
    await within(box.pull(), 1500);
    assert.ok(asked[1]?.have > 0, 'room({size}) без have: временный файл на диске съел место, а потребность прежняя');
});

test('список папки не отвечает при живой связи — таймер простоя этого не ловит', async (t) => {
    const srv = server(new Map([['dl/Game.7z', big(10)]]));
    const { box } = setup(t, srv);
    box.idleMs = 40;
    srv.sftp.readdir = () => {}; // SSH жив (keepalive отвечает), SFTP молчит
    const r = await within(box.pull(), 1000);
    assert.strictEqual(r, 'done');
});

test('ready() во время идущего прохода — второй архив ждёт следующего тика', async (t) => {
    const a = big(CHUNK * 4);
    const srv = server(new Map([['dl/A.7z', a]]));
    const { box, inbox } = setup(t, srv);
    box.sleep = async () => {};
    box.readyRetryMs = 30;
    srv.sftp.onRead = (h, buf, off, len, pos, done) => setTimeout(() => done(null, srv.files.get(h.p).copy(buf, off, pos, pos + len)), 40);
    const p = box.pull(true);
    await new Promise((r) => setTimeout(r, 20));
    srv.files.set('dl/B.7z', big(100));
    srv.mtimes.set('dl/B.7z', Date.now() / 1000 - 30);
    box.ready(['B.7z']);
    await p;
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(fs.existsSync(path.join(inbox, 'B.7z')), 'B не забран до следующего тика (до 60 с)');
});

test('на сервере архива уже нет (JDownloader убрал сам) — не «забран, но не удалён»', async (t) => {
    const srv = server(new Map([['dl/Game.7z', big(CHUNK + 5)]]));
    const { box, inbox } = setup(t, srv);
    srv.sftp.onUnlink = (p, done) => done(Object.assign(new Error('No such file'), { code: 2 }));
    await within(box.pull(), 1500);
    assert.ok(fs.existsSync(path.join(inbox, 'Game.7z')));
    assert.deepStrictEqual(box.state.problems, []);
    assert.strictEqual(box.kept.size, 0);
});

test('обрыв связи не удваивает паузу, а строка «пробую снова» переживает неудачное подключение', async (t) => {
    const srv = server(new Map([['dl/Game.7z', big(CHUNK * 3)]]));
    const { box } = setup(t, srv);
    srv.sftp.onRead = () => srv.dropSoon(10);
    await within(box.pull(), 1500);
    assert.strictEqual(box.state.problems[0].reason, 'seedbox-lost');
    assert.strictEqual(box.fails, 0, 'обрыв — не сбой сервера');
    box.connect = () => Promise.reject(new Error('ENETUNREACH'));
    await within(box.pull(), 1500);
    assert.strictEqual(box.state.problems[0].reason, 'seedbox-lost', 'пока связи нет, человек видит «пробую снова»');
});

test('«готово», которое так и не пришло, через полчаса не ускоряет другой архив с тем же именем', async (t) => {
    const srv = server(new Map([['dl/Game.7z', big(10)]]));
    const { box } = setup(t, srv);
    box.ready(['Game.7z']);
    box.hurryAt.set('Game.7z', Date.now() - 31 * 60 * 1000);
    await within(box.pull(), 1500);
    assert.ok(!box.hurry.has('Game.7z'));
});
