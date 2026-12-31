// Seedbox: папка JDownloader, которой нет по SFTP (services/seedbox.js, findJd). Сервер SFTP — в памяти
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { SeedboxService } = require('./seedbox.js');
const dbService = require('../db/database.js');
const { setSavedSecret, secret } = require('../utils/secrets.js');

const OLD = Date.now() / 1000 - 600;

// Чтение файла, как у ssh2: open → read по позициям → close. Буфер — Buffer на путь; own — своё чтение вместо готового
function reader(files, own = null) {
    return {
        open: (p, mode, cb) => cb(files.has(p) ? null : Object.assign(new Error('no such file'), { code: 2 }), { p }),
        read: (h, buf, off, len, pos, cb) => (own ? own(h.p, buf, off, len, pos, cb) : (() => {
            const n = files.get(h.p).copy(buf, off, pos, pos + len);
            cb(null, n);
        })()),
        close: (h, cb) => cb(null),
    };
}

// files — путь от домашней папки → байты; dirs — папки. readdir('.') — домашняя
function server(list, dirs) {
    const files = new Map(list.map((p) => [p, Buffer.from('zip!')]));
    const folders = new Set(dirs);
    const calls = { readdir: 0 };
    const mtimes = new Map(); // путь → mtime, если не OLD
    const clients = [];
    const flags = { noDelay: 0 };
    const sftp = {
        readdir: (dir, cb) => {
            calls.readdir += 1;
            const base = dir === '.' ? '' : `${dir}/`;
            const kids = new Set([...files.keys(), ...folders].filter((k) => k.startsWith(base) && k.length > base.length).map((k) => k.slice(base.length).split('/')[0]));
            cb(null, [...kids].map((name) => ({ filename: name, attrs: { size: files.get(base + name)?.length ?? 0, mtime: mtimes.get(base + name) ?? OLD, isDirectory: () => folders.has(base + name) } })));
        },
        mkdir: (p, ...a) => { const cb = a.pop(); folders.add(p); cb(null); },
        unlink: (p, cb) => { files.delete(p); cb(null); },
        stat: (p, cb) => cb(folders.has(p) || files.has(p) ? null : Object.assign(new Error('no such file'), { code: 2 }), { size: files.get(p)?.length ?? 0, mtime: mtimes.get(p) ?? OLD }),
        ...reader(files),
    };
    class FakeClient extends EventEmitter {
        constructor() { super(); clients.push(this); }
        connect() { setImmediate(() => this.emit('ready')); return this; }
        sftp(cb) { cb(null, sftp); }
        setNoDelay() { flags.noDelay += 1; }
        destroy() { this.emit('close'); }
        end() {}
    }
    return { files, folders, calls, FakeClient, sftp, mtimes, clients, flags };
}

function setup(t, srv, folder, jobs) {
    const inbox = fs.mkdtempSync(path.join(os.tmpdir(), 'seedbox-'));
    const saved = [];
    t.after(() => { fs.rmSync(inbox, { recursive: true, force: true }); setSavedSecret('seedbox', ''); });
    t.mock.method(console, 'log', () => {});
    t.mock.method(dbService, 'get', () => ({ run: async (sql, args) => { saved.push(args); } }));
    setSavedSecret('seedbox', JSON.stringify({ host: 'box.example', port: 22, user: 'me', key: 'k', hostKey: 'hk', folder }));
    const box = new SeedboxService();
    box.Client = srv.FakeClient;
    box.setDependencies({ dir: inbox });
    box.watch(async () => jobs);
    return { box, inbox, saved };
}
const folderNow = () => JSON.parse(secret('seedbox')).folder;
const job = { folder: '/output/Games/Mimikin', names: ['Game-1.0.7z'] };

test('Seedbox: папка в настройке — путь из контейнера JDownloader, архив лежит в настоящей — забираем и запоминаем её', async (t) => {
  const srv = server(['downloads/jdownloader2/Games/Mimikin/Game-1.0.7z', 'downloads/other/Game-1.0.7z.part', 'Onlyfans/Mimikin/Game-1.0.7z'],
    ['output', 'output/Games', 'output/Games/Mimikin', 'downloads', 'downloads/jdownloader2', 'downloads/jdownloader2/Games', 'downloads/jdownloader2/Games/Mimikin', 'downloads/other', '.cache', 'Onlyfans', 'Onlyfans/Mimikin']);
  const { box, inbox, saved } = setup(t, srv, 'output/Games/Mimikin', [job]);
  await box.pull();
  assert.ok(fs.existsSync(path.join(inbox, 'Game-1.0.7z')), 'архив во «Входящих»');
  assert.ok(!srv.files.has('downloads/jdownloader2/Games/Mimikin/Game-1.0.7z'), 'на сервере удалён');
  assert.strictEqual(folderNow(), 'downloads/jdownloader2/Games/Mimikin');
  const kept = JSON.parse(secret('seedbox'));
  assert.deepStrictEqual([kept.host, kept.user, kept.key, kept.hostKey], ['box.example', 'me', 'k', 'hk'], 'вход прежний');
  assert.strictEqual(saved.length, 1, 'в базу записано один раз');
});

test('Seedbox: два места с таким архивом — не гадаем, папка прежняя, пауза перед новым поиском', async (t) => {
  const srv = server(['a/Games/Mimikin/Game-1.0.7z', 'b/Games/Mimikin/Game-1.0.7z'], ['a', 'a/Games', 'a/Games/Mimikin', 'b', 'b/Games', 'b/Games/Mimikin', 'output/Games/Mimikin']);
  const { box, inbox, saved } = setup(t, srv, 'output/Games/Mimikin', [job]);
  await box.pull();
  assert.deepStrictEqual([folderNow(), saved.length, fs.readdirSync(inbox).length], ['output/Games/Mimikin', 0, 0]);
  const reads = srv.calls.readdir;
  await box.pull(true);
  assert.strictEqual(srv.calls.readdir, reads + 2, 'поиск не повторяется каждую минуту: только обычный проход');
});

test('Seedbox: нет ждущей загрузки — по серверу не ходим', async (t) => {
  const srv = server(['downloads/jdownloader2/Games/Mimikin/Game-1.0.7z'], ['downloads', 'downloads/jdownloader2', 'downloads/jdownloader2/Games', 'downloads/jdownloader2/Games/Mimikin', 'output/Games/Mimikin']);
  const { box } = setup(t, srv, 'output/Games/Mimikin', []);
  await box.pull();
  assert.deepStrictEqual([srv.calls.readdir, folderNow()], [2, 'output/Games/Mimikin']);
});

test('Seedbox: при настройке пустая вписанная папка заменяется папкой JDownloader с сервера', async (t) => {
  const srv = server(['downloads/jdownloader2/Games/Mimikin/Old.7z'], ['downloads', 'downloads/jdownloader2', 'downloads/jdownloader2/Games', 'downloads/jdownloader2/Games/Mimikin']);
  const { box } = setup(t, srv, 'x', []);
  setSavedSecret('myjd', JSON.stringify({ email: 'a@b.c', folder: '/output/Games/Mimikin' }));
  t.after(() => setSavedSecret('myjd', ''));
  let sftp;
  new srv.FakeClient().sftp((_, s) => { sftp = s; });
  box.addKey = async () => {};
  box.connect = async () => ({ conn: { end() {} }, sftp, hostKey: 'hk' });
  const r = await box.setup(JSON.stringify({ host: 'h', user: 'me', password: 'p', folder: 'output/Games/Mimikin' }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(JSON.parse(r.value).folder, 'downloads/jdownloader2/Games/Mimikin');
  assert.ok(!srv.folders.has('output'), 'пустую папку из контейнера не заводили');
});

test('Seedbox: архив в подпапке пакета под папкой JDownloader — папка та, что выше пакета', async (t) => {
  const srv = server(['downloads/jdownloader2/Games/Mimikin/Pkg/Game-1.0.7z'], ['downloads', 'downloads/jdownloader2', 'downloads/jdownloader2/Games', 'downloads/jdownloader2/Games/Mimikin', 'downloads/jdownloader2/Games/Mimikin/Pkg', 'output/Games/Mimikin']);
  const { box, inbox } = setup(t, srv, 'output/Games/Mimikin', [job]);
  await box.pull();
  assert.deepStrictEqual([folderNow(), fs.existsSync(path.join(inbox, 'Game-1.0.7z'))], ['downloads/jdownloader2/Games/Mimikin', true]);
});

test('Seedbox: скрытые папки и папки на сотни записей в поиск не попадают', async (t) => {
  const big = Array.from({ length: 301 }, (_, i) => `dl/Games/Mimikin/f${i}.txt`);
  const srv = server(['.hid/Games/Mimikin/Game-1.0.7z', 'dl/Games/Mimikin/Game-1.0.7z', ...big], ['.hid', '.hid/Games', '.hid/Games/Mimikin', 'dl', 'dl/Games', 'dl/Games/Mimikin', 'output/Games/Mimikin']);
  const { box, inbox } = setup(t, srv, 'output/Games/Mimikin', [job]);
  await box.pull();
  assert.deepStrictEqual([folderNow(), fs.readdirSync(inbox).length], ['output/Games/Mimikin', 0]);
});

test('Seedbox: загрузка второй установки (via) поиск не запускает', async (t) => {
  const { MyJdService } = require('./myjd.js');
  const srv = server(['downloads/jdownloader2/Games/Mimikin/Game-1.0.7z'], ['downloads', 'downloads/jdownloader2', 'downloads/jdownloader2/Games', 'downloads/jdownloader2/Games/Mimikin', 'output/Games/Mimikin']);
  const { box } = setup(t, srv, 'output/Games/Mimikin', []);
  const jd = new MyJdService();
  jd.loadJobs = async () => new Map([['a', { thread: 'a', stage: 'transfer', folder: '/output/Games/Mimikin', names: ['Game-1.0.7z'], via: 'peer' }]]);
  jd.setDependencies({ seedbox: box });
  await box.pull();
  assert.strictEqual(folderNow(), 'output/Games/Mimikin');
  jd.loadJobs = async () => new Map([['a', { thread: 'a', stage: 'transfer', folder: '/output/Games/Mimikin', names: ['Game-1.0.7z'] }]]);
  await box.pull();
  assert.strictEqual(folderNow(), 'downloads/jdownloader2/Games/Mimikin', 'своя загрузка — ищет');
});

test('Seedbox: сбой чтения папок при поиске не ломает проход и настройку не трогает; причина — в журнал один раз', async (t) => {
  const srv = server([], ['output/Games/Mimikin']);
  const { box, saved } = setup(t, srv, 'output/Games/Mimikin', [job]);
  const errors = [];
  t.mock.method(console, 'error', (...a) => { errors.push(a.join(' ')); });
  const ok = srv.FakeClient.prototype.sftp;
  srv.FakeClient.prototype.sftp = function (cb) {
    ok.call(this, (e, sftp) => cb(e, { ...sftp, readdir: (d, done) => (d === '.' ? done(new Error('Permission denied')) : sftp.readdir(d, done)) }));
  };
  await box.pull();
  box.findAt = 0;
  await box.pull();
  assert.deepStrictEqual([folderNow(), saved.length, box.state.error, errors.filter((e) => /Permission denied/.test(e)).length], ['output/Games/Mimikin', 0, '', 1]);
});

test('Seedbox: пока шёл поиск, человек сохранил другой seedbox — его настройку не затираем, архив всё равно забираем', async (t) => {
  const srv = server(['downloads/jdownloader2/Games/Mimikin/Game-1.0.7z'], ['downloads', 'downloads/jdownloader2', 'downloads/jdownloader2/Games', 'downloads/jdownloader2/Games/Mimikin', 'output/Games/Mimikin']);
  const { box, inbox, saved } = setup(t, srv, 'output/Games/Mimikin', [job]);
  const other = JSON.stringify({ host: 'new.example', port: 22, user: 'you', key: 'k2', hostKey: 'h2', folder: 'dl' });
  box.watch(async () => { setSavedSecret('seedbox', other); return [job]; });
  await box.pull();
  assert.deepStrictEqual([secret('seedbox'), saved.length, fs.existsSync(path.join(inbox, 'Game-1.0.7z'))], [other, 0, true]);
});

test('Seedbox: неудачный поиск ждёт; «Проверить сейчас» и новая настройка пауза снимают', async (t) => {
  const srv = server([], ['output/Games/Mimikin']);
  const { box } = setup(t, srv, 'output/Games/Mimikin', [job]);
  await box.pull(true);
  assert.ok(box.findAt > Date.now() && box.finds === 1, 'пауза после пустого поиска');
  const reads = srv.calls.readdir;
  await box.pull(true);
  assert.strictEqual(srv.calls.readdir, reads + 2, 'таймер пока не ищет: два обычных чтения на проход');
  await box.pull();
  assert.strictEqual(box.finds, 1, 'ручной проход искал снова (счёт сброшен и снова 1)');
  setSavedSecret('seedbox', JSON.stringify({ ...JSON.parse(secret('seedbox')), folder: 'other' }));
  srv.folders.add('other');
  box.findAt = Date.now() + 1e9;
  await box.pull(true);
  assert.ok(box.findAt < Date.now() + 1e9, 'другая папка — пауза снята');
});

test('Seedbox: при настройке вписанная существующая пустая папка остаётся', async (t) => {
  const srv = server(['downloads/jdownloader2/Games/Mimikin/Old.7z'], ['downloads', 'downloads/jdownloader2', 'downloads/jdownloader2/Games', 'downloads/jdownloader2/Games/Mimikin', 'mine']);
  const { box } = setup(t, srv, 'x', []);
  setSavedSecret('myjd', JSON.stringify({ email: 'a@b.c', folder: '/output/Games/Mimikin' }));
  t.after(() => setSavedSecret('myjd', ''));
  let sftp;
  new srv.FakeClient().sftp((_, s) => { sftp = s; });
  box.addKey = async () => {};
  box.connect = async () => ({ conn: { end() {} }, sftp, hostKey: 'hk' });
  const r = await box.setup(JSON.stringify({ host: 'h', user: 'me', password: 'p', folder: 'mine' }));
  assert.strictEqual(JSON.parse(r.value).folder, 'mine');
});

// --- Перенос: обрыв связи, докачка, быстрый забор, обход ---
const CHUNK = 32768;
const big = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7 + (i >> 8)) & 255));
const tmps = (dir) => fs.readdirSync(dir).filter((n) => n.endsWith('.seedbox'));
// Связь рвётся, когда первые size байт уже на диске, — один раз и та, что читала: чтений в пути несколько, и опоздавшее сообщение
// (раньше каждое ждало свои 60 мс) на занятой машине оборвало бы уже следующий проход
function dropAt(srv, inbox, size, ...event) {
  const conn = srv.clients.at(-1);
  if (conn.dropping) return;
  conn.dropping = true;
  const written = () => tmps(inbox).some((n) => fs.statSync(path.join(inbox, n)).size >= size);
  const wait = (left) => setTimeout(() => (written() || !left ? conn.emit(...event) : wait(left - 1)), 5);
  wait(1000);
}

test('Seedbox: после соединения включён setNoDelay (без него каждый запрос ждёт ~40 мс)', async (t) => {
  const srv = server(['dl/Game.7z'], ['dl']);
  const { box } = setup(t, srv, 'dl', []);
  await box.pull();
  assert.strictEqual(srv.flags.noDelay, 1);
});

test('Seedbox: обход не спускается в распакованную игру — решает список папки', async (t) => {
  const deep = ['dl/Game-1.0/Game.exe', 'dl/Game-1.0/www/a/b/c.png', 'dl/Game-1.0/www/a/d.png', 'dl/Game-1.0/www/e.png', 'dl/Other/Game.exe', 'dl/Other/data/x/y.png', 'dl/Pkg/Real.7z'];
  const srv = server(deep, ['dl', 'dl/Game-1.0', 'dl/Game-1.0/www', 'dl/Game-1.0/www/a', 'dl/Game-1.0/www/a/b', 'dl/Other', 'dl/Other/data', 'dl/Other/data/x', 'dl/Pkg']);
  const { box, inbox } = setup(t, srv, 'dl', []);
  await box.pull();
  // dl, dl/Game-1.0, dl/Other, dl/Pkg и «.» для relocate — дальше не идём
  assert.ok(srv.calls.readdir <= 5, `запросов списка: ${srv.calls.readdir}`);
  assert.deepStrictEqual(fs.readdirSync(inbox), ['Real.7z']);
});

test('Seedbox: связь оборвалась посреди чтения — проход не виснет, ошибка видна, начало файла остаётся', async (t) => {
  const data = big(CHUNK * 10 + 5);
  const srv = server([], ['dl']);
  srv.files.set('dl/Game.7z', data);
  const { box, inbox } = setup(t, srv, 'dl', []);
  const errors = [];
  t.mock.method(console, 'error', (...a) => { errors.push(a.join(' ')); });
  // Отдаём первые 4 куска, дальше ssh2 молчит и сообщает об обрыве (как «Keepalive timeout»)
  srv.sftp.read = reader(srv.files, (p, buf, off, len, pos, cb) => {
    if (pos < CHUNK * 4) return data.copy(buf, off, pos, pos + len) && cb(null, len);
    dropAt(srv, inbox, CHUNK * 4, 'error', new Error('Keepalive timeout'));
  }).read;
  await box.pull();
  assert.match(box.status().error, /Связь с сервером оборвалась.*Keepalive timeout/);
  assert.strictEqual(box.status().problems[0].reason, 'seedbox-lost');
  assert.ok(srv.files.has('dl/Game.7z') && !fs.existsSync(path.join(inbox, 'Game.7z')), 'на сервере цел, во «Входящих» ещё нет');
  const [tmp] = tmps(inbox);
  assert.ok(tmp && fs.statSync(path.join(inbox, tmp)).size === CHUNK * 4, 'начало осталось для докачки');
  assert.strictEqual(box.state.current, null, 'застывших байтов на экране нет');
  // Следующий проход продолжает с этого места, а не с нуля
  const asked = [];
  srv.sftp.read = reader(srv.files, (p, buf, off, len, pos, cb) => { asked.push(pos); cb(null, data.copy(buf, off, pos, pos + len)); }).read;
  await box.pull();
  assert.strictEqual(Math.min(...asked), CHUNK * 4);
  assert.ok(fs.readFileSync(path.join(inbox, 'Game.7z')).equals(data), 'файл собран без дыр');
  assert.deepStrictEqual([tmps(inbox), srv.files.has('dl/Game.7z'), box.status().error], [[], false, '']);
});

test('Seedbox: тишина дольше таймера простоя — связь рвём сами, проход заканчивается', async (t) => {
  const data = big(CHUNK * 3);
  const srv = server([], ['dl']);
  srv.files.set('dl/Game.7z', data);
  const { box, inbox } = setup(t, srv, 'dl', []);
  t.mock.method(console, 'error', () => {});
  box.idleMs = 40;
  srv.sftp.read = () => {}; // ответа нет и не будет, соединение при этом «открыто»
  const t0 = Date.now();
  await box.pull();
  assert.ok(Date.now() - t0 < 3000);
  assert.match(box.status().error, /нет данных/);
  assert.deepStrictEqual([box.state.current, tmps(inbox).length], [null, 1]);
});

test('Seedbox: обрыв, пока идёт обход (список папки не отвечает), тоже не вешает проход', async (t) => {
  const srv = server(['dl/Game.7z'], ['dl']);
  const { box } = setup(t, srv, 'dl', []);
  t.mock.method(console, 'error', () => {});
  srv.sftp.readdir = () => setImmediate(() => srv.clients.at(-1).emit('close'));
  await box.pull();
  assert.match(box.status().error, /оборвалась/);
  assert.ok(box.retryAt > Date.now(), 'таймер ждёт паузу');
});

test('Seedbox: на сервере файл изменился (время) — докачки нет, качаем заново; хвосты старше 6 часов убираются при старте', async (t) => {
  const data = big(CHUNK * 3);
  const srv = server([], ['dl']);
  srv.files.set('dl/Game.7z', data);
  const { box, inbox } = setup(t, srv, 'dl', []);
  t.mock.method(console, 'error', () => {});
  srv.sftp.read = reader(srv.files, (p, buf, off, len, pos, cb) => {
    if (pos < CHUNK) return data.copy(buf, off, pos, pos + len) && cb(null, len);
    dropAt(srv, inbox, CHUNK, 'close');
  }).read;
  await box.pull();
  assert.strictEqual(tmps(inbox).length, 1);
  srv.mtimes.set('dl/Game.7z', OLD + 5);
  const asked = [];
  srv.sftp.read = reader(srv.files, (p, buf, off, len, pos, cb) => { asked.push(pos); cb(null, data.copy(buf, off, pos, pos + len)); }).read;
  await box.pull();
  assert.strictEqual(Math.min(...asked), 0);
  assert.ok(fs.readFileSync(path.join(inbox, 'Game.7z')).equals(data));
  // Хвост старого переноса: старый уходит, свежий — остаётся
  const oldTail = path.join(inbox, '.A.7z.0123abcd.seedbox');
  const freshTail = path.join(inbox, '.B.7z.0123abce.seedbox');
  fs.writeFileSync(oldTail, 'x');
  fs.writeFileSync(freshTail, 'x');
  fs.utimesSync(oldTail, new Date(Date.now() - 7 * 3600e3), new Date(Date.now() - 7 * 3600e3));
  await box.sweep();
  assert.deepStrictEqual([fs.existsSync(oldTail), fs.existsSync(freshTail)], [false, true]);
});

test('Seedbox: JDownloader сказал «готово» — свежий архив берём сразу, если размер не меняется; меняется — ждём', async (t) => {
  const srv = server(['dl/Game.7z', 'dl/Other.7z'], ['dl']);
  const { box, inbox } = setup(t, srv, 'dl', []);
  box.sleep = async () => {};
  box.readyRetryMs = 1e9;
  srv.mtimes.set('dl/Game.7z', Date.now() / 1000 - 30);
  srv.mtimes.set('dl/Other.7z', Date.now() / 1000 - 5);
  await box.pull();
  assert.deepStrictEqual(fs.readdirSync(inbox), [], 'без «готово» моложе двух минут не берём');
  await box.ready(['Game.7z', 'Other.7z']);
  assert.deepStrictEqual(fs.readdirSync(inbox), ['Game.7z'], 'Other моложе 20 секунд — ещё рано');
  assert.strictEqual(box.again, false);
  // Game.7z ещё пишут: размер между списком и проверкой поменялся
  srv.files.set('dl/Late.7z', Buffer.from('abc'));
  srv.mtimes.set('dl/Late.7z', Date.now() / 1000 - 30);
  box.hurry.add('Late.7z');
  const real = srv.sftp.stat;
  srv.sftp.stat = (p, cb) => (p === 'dl/Late.7z' ? cb(null, { size: 99, mtime: Date.now() / 1000 - 30 }) : real(p, cb));
  await box.pull(true);
  assert.deepStrictEqual([fs.existsSync(path.join(inbox, 'Late.7z')), srv.files.has('dl/Late.7z')], [false, true]);
});

test('«Входящие»: архив, пришедший с seedbox, берётся с первого прохода — без ожидания, пока «уляжется»', async (t) => {
  const { InboxService } = require('./inbox.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-whole-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const taken = [];
  const inbox = new InboxService();
  inbox.setDependencies({ dir, uploads: { importFile: async (f) => { taken.push(path.basename(f)); } } });
  fs.writeFileSync(path.join(dir, 'Own.zip'), 'x');
  fs.writeFileSync(path.join(dir, 'Whole.zip'), 'x');
  inbox.vouch(path.join(dir, 'Whole.zip'));
  await inbox.scan();
  assert.deepStrictEqual(taken, ['Whole.zip'], 'чужой файл по-прежнему ждёт двух проходов и 30 секунд');
});

test('MyJDownloader: «Перенос» — только когда JDownloader сказал «готово» (все байты есть, а файл он ещё собирает — «Скачивание»); на «готово» seedbox забирает сразу', async (t) => {
  const { MyJdService } = require('./myjd.js');
  setSavedSecret('myjd', JSON.stringify({ email: 'me@example.org', password: 'p', device: 'server', folder: '/in' }));
  t.after(() => setSavedSecret('myjd', ''));
  const svc = new MyJdService();
  let pkgs = [{ name: 'Game', saveTo: '/in', bytesLoaded: 200, bytesTotal: 200 }];
  svc.call = async (acc, action) => (action === '/downloadsV2/queryPackages' ? pkgs : null);
  const ready = [];
  const seedbox = { state: { problems: [] }, watch() {}, ready: (names) => ready.push(names) };
  svc.setDependencies({ file: '', uploads: { inboxStatus: async () => null }, inbox: { files: async () => [] }, seedbox });
  await svc.saveJob({ thread: '5', title: 'Game', packageName: 'Game', folder: '/in', stage: 'download', names: ['Game-1.0.7z'], started: 1 });
  const now = async () => { svc.jdCache = null; const [j] = await svc.downloads(); return j; };
  const before = await now();
  assert.deepStrictEqual([before.stage, ready.length], ['download', 0], 'байты все, «готово» нет — не перенос');
  pkgs = [{ name: 'Game', saveTo: '/in', bytesLoaded: 200, bytesTotal: 200, finished: true }];
  assert.strictEqual((await now()).stage, 'transfer');
  assert.deepStrictEqual(ready, [['Game-1.0.7z']]);
  await now();
  assert.strictEqual(ready.length, 1, 'сказали один раз, а не на каждом опросе');
  // Связь с seedbox оборвалась, проход повторится сам — на экране это «lost»
  seedbox.state.problems = [{ reason: 'seedbox-lost' }];
  assert.strictEqual((await now()).lost, true);
  seedbox.state.problems = [];
  assert.ok(!(await now()).lost);
});
