// Вход и доступ, личное у людей, «Настройки», журналы, резервные копии, настоящий сервер отдельным процессом.
// Идёт по одному, с остальными наборами (npm run test:rest): настоящий сервер раз в 5 с сверяет пароль и сбрасывает счёт попыток
// входа, и под соседями по процессору «сброс пароля» не успевал их выбрать.
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const { API, nativeFetch, requireAuth, dbService, isSafeSegment, COOKIE_NAME, sitePace, telegramRig, withPersonalDb, jobsDb } = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

// ============================================================================
// requireAuth tests (Проверка авторизации)
// ============================================================================

// Входы по устройствам (utils/sessions.js) — во временной базе в памяти, настоящую не трогаем
async function withSessionsDb(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE users (id TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT '');
    CREATE TABLE sessions (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);`);
  const prev = { db: dbService.db, legacyUntil: dbService.legacyUntil, token: dbService.sessionToken };
  dbService.db = db;
  dbService.legacyUntil = 0;
  t.after(async () => { Object.assign(dbService, { db: prev.db, legacyUntil: prev.legacyUntil, sessionToken: prev.token }); await db.close(); });
  return db;
}
// Один проход requireAuth с подделанными req/res: чем ответил и что выставил
async function passAuth(cookies, method = 'GET') {
  const req = { method, cookies };
  const res = { cookies: [], code: null, status(code) { this.code = code; return { json() {} }; }, cookie(...args) { this.cookies.push(args); } };
  let nextCalled = false;
  await requireAuth(req, res, () => { nextCalled = true; });
  return { req, res, nextCalled };
}

test('requireAuth: GET/POST без куки возвращает 401', async (t) => {
  await withSessionsDb(t);
  for (const method of ['GET', 'POST']) {
    const { res, nextCalled } = await passAuth({}, method);
    assert.strictEqual(nextCalled, false, 'next() не должен вызываться');
    assert.strictEqual(res.code, 401, 'Ожидается HTTP 401');
  }
});

test('requireAuth: запрос с неверным токеном возвращает 401', async (t) => {
  await withSessionsDb(t);
  const { res, nextCalled } = await passAuth({ [COOKIE_NAME]: 'WRONG_TOKEN_123' });
  assert.strictEqual(nextCalled, false, 'next() не должен вызываться при неверном токене');
  assert.strictEqual(res.code, 401, 'Ожидается HTTP 401');
});

test('requireAuth: вход этого устройства пропускается, в базе лежит только хэш; просроченный и стёртый — нет', async (t) => {
  const db = await withSessionsDb(t);
  const sessions = require('../src/utils/sessions.js');
  const made = await sessions.create(sessions.OWNER);
  assert.match(made.token, /^[0-9a-f]{64}$/);
  assert.match(made.id, /^[0-9a-f]{16}$/);
  const row = await db.get('SELECT * FROM sessions');
  assert.ok(!JSON.stringify(row).includes(made.token), 'сам токен в базу не пишется');
  // Два чтения часов: между ними может пройти миллисекунда
  assert.ok(Math.abs(row.expires_at - row.created_at - 30 * 24 * 3600e3) < 1000, 'срок — 30 дней от входа, как у прежней куки');

  const ok = await passAuth({ [COOKIE_NAME]: made.token }, 'POST');
  assert.strictEqual(ok.nextCalled, true, 'Запрос с валидным токеном должен проходить');
  assert.deepStrictEqual(ok.req.person, { id: 'owner', sid: made.id, isOwner: true, mustChange: false, rights: { request: true, download: true, upload: true, view: true } });
  assert.deepStrictEqual(ok.res.cookies, [], 'кука при обычном входе не меняется');

  const old = await sessions.create(sessions.OWNER, { expiresAt: Date.now() - 1 });
  assert.strictEqual((await passAuth({ [COOKIE_NAME]: old.token })).res.code, 401, 'срок вышел');
  // Просроченные убираются при следующем входе
  await sessions.create(sessions.OWNER);
  assert.strictEqual(await db.get('SELECT 1 FROM sessions WHERE id = ?', [old.id]), undefined);

  await sessions.end(made.id);
  assert.strictEqual((await passAuth({ [COOKIE_NAME]: made.token })).res.code, 401, 'стёртый вход');
});

test('requireAuth: прежняя кука (ключ сессии) годится только в окне и тут же меняется на вход устройства', async (t) => {
  const db = await withSessionsDb(t);
  dbService.sessionToken = 'test_token_123';
  const until = Date.now() + 3600e3;
  dbService.legacyUntil = until;
  const ok = await passAuth({ [COOKIE_NAME]: 'test_token_123' });
  assert.strictEqual(ok.nextCalled, true);
  assert.strictEqual(ok.res.cookies.length, 1, 'новая кука выставлена');
  const [name, value, options] = ok.res.cookies[0];
  assert.strictEqual(name, COOKIE_NAME);
  assert.match(value, /^[0-9a-f]{64}$/);
  assert.strictEqual(options.httpOnly, true);
  assert.ok(options.maxAge > 3590e3 && options.maxAge <= 3600e3, 'кука живёт до конца окна');
  const row = await db.get('SELECT * FROM sessions');
  assert.deepStrictEqual([row.user_id, row.expires_at, ok.req.person.sid], ['owner', until, row.id]);
  // Новая кука — обычный вход, старая рядом по-прежнему обменивается (другое устройство)
  assert.strictEqual((await passAuth({ [COOKIE_NAME]: value })).nextCalled, true);

  dbService.legacyUntil = Date.now() - 1;
  const late = await passAuth({ [COOKIE_NAME]: 'test_token_123' });
  assert.deepStrictEqual([late.nextCalled, late.res.code, late.res.cookies], [false, 401, []], 'окно закрыто');
  assert.strictEqual((await passAuth({ [COOKIE_NAME]: value })).nextCalled, true, 'обмененный вход окно не трогает');
});

test('requireAuth: пустой ключ сервера (до init) не пропускает пустую куку', async (t) => {
  await withSessionsDb(t);
  dbService.sessionToken = '';
  dbService.legacyUntil = Date.now() + 3600e3;
  for (const cookie of ['', 'anything']) {
    const { res, nextCalled } = await passAuth({ [COOKIE_NAME]: cookie });
    assert.strictEqual(nextCalled, false, 'next() не должен вызываться');
    assert.strictEqual(res.code, 401, 'Ожидается HTTP 401');
  }
});

test('requireAuth: старый захардкоженный fallback-токен больше не работает', async (t) => {
  await withSessionsDb(t);
  dbService.legacyUntil = Date.now() + 3600e3;
  const { res, nextCalled } = await passAuth({ [COOKIE_NAME]: 'fallback_secret_key_for_dev' });
  assert.strictEqual(nextCalled, false, 'next() не должен вызываться');
  assert.strictEqual(res.code, 401, 'Ожидается HTTP 401');
});

test('входы: смена пароля стирает все, кроме этого; чужие люди не задеты', async (t) => {
  const db = await withSessionsDb(t);
  const sessions = require('../src/utils/sessions.js');
  await db.run("INSERT INTO users (id) VALUES ('uabc')");
  const [a, b, c] = [await sessions.create('owner'), await sessions.create('owner'), await sessions.create('uabc')];
  const gone = await sessions.endAllFor('owner', a.id);
  assert.deepStrictEqual(gone, [b.id]);
  assert.deepStrictEqual((await db.all('SELECT id FROM sessions ORDER BY id')).map((r) => r.id).sort(), [a.id, c.id].sort());
  assert.deepStrictEqual(await sessions.endAllFor('owner', a.id), []);
  assert.strictEqual((await sessions.findById(c.id)).userId, 'uabc');
  assert.strictEqual(await sessions.findById('../etc'), null);
  assert.strictEqual(await sessions.find(c.id), null, 'публичный id — не токен');
});

// ============================================================================
// isSafeSegment tests (Защита id игры от "." / ".." / слэшей)
// ============================================================================
test('isSafeSegment: отбивает опасные значения', () => {
  for (const bad of ['', '.', '..', '../x', 'a/b', '/etc', 'x/..', undefined, null, 42]) {
    assert.strictEqual(isSafeSegment(bad), false, `Должен отбить: ${JSON.stringify(bad)}`);
  }
});

test('isSafeSegment: пропускает реальные имена папок игр', () => {
  for (const good of ['Game09000001', 'Lantern\'s Rest 900002', 'Marlow_ Town of Bakers', 'Moonlit-1.08', '...json']) {
    assert.strictEqual(isSafeSegment(good), true, `Должен пропустить: ${good}`);
  }
});

test('две установки: «Связать» на одной, «Разрешить» на другой — дальше каждая сама находит свои архивы, где бы JDownloader их ни скачал', async (t) => {
  const express = require('express');
  const { RelayService } = require('../src/services/relay.js');
  const createRelayRouter = require('../src/routes/relay.js');
  const mk = async (name, saved = {}) => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), `pair-${name}-`));
    const r = new RelayService();
    // У каждой установки — своё хранилище и своя сеть: другие тесты подменяют глобальный fetch
    const store = new Map(Object.entries(saved));
    r.load = (n) => store.get(n) || '';
    r.store = async (n, v) => { if (v) store.set(n, v); else store.delete(n); };
    r.fetch = nativeFetch;
    r.setDependencies({ dir });
    const app = express();
    app.use(express.json());
    app.use('/api/relay', createRelayRouter(r));
    const srv = app.listen(0);
    await new Promise((ok) => srv.once('listening', ok));
    return { r, dir, store, srv, url: `http://127.0.0.1:${srv.address().port}` };
  };
  const login = { email: 'me@x.org', loginSecret: 'a'.repeat(64), deviceSecret: 'b'.repeat(64), device: 'server', folder: '/output/Games/Mimikin' };
  const A = await mk('server', { myjd: JSON.stringify(login) }); // JDownloader пишет в его «Входящие»
  const B = await mk('laptop');                                    // ноутбук: MyJDownloader здесь не настроен
  t.after(async () => { for (const x of [A, B]) { x.srv.close(); await fsp.rm(x.dir, { recursive: true, force: true }); } });
  const ask = (body) => nativeFetch(`${A.url}/api/relay/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  // «Связать» на ноутбуке — ролей он не выбирает; просьба ждёт «Разрешить» на сервере
  await assert.rejects(B.r.pair('ftp://x', B.url), /Нужен адрес/);
  assert.strictEqual((await ask({ id: '0123abcd', key: 'k'.repeat(40), nonce: 'n'.repeat(40) })).status, 400, 'без своего адреса — не просят');
  await B.r.pair(A.url, B.url);
  await B.r.cancel();
  assert.strictEqual(A.r.asks.size, 0, '«Отменить» — и там просьбы нет');
  await B.r.pair(A.url, B.url);
  await B.r.pair(A.url, B.url);
  const asked = (await A.r.status()).asks;
  assert.deepStrictEqual(asked.map((a) => [a.url, a.ip, a.code]), [[B.url, '127.0.0.1', (await B.r.status()).outgoing.code]], 'повтор заменил прежнюю; код — тот же, что на ноутбуке');
  assert.strictEqual((await nativeFetch(`${A.url}/api/relay/pair/${asked[0].request}`, { headers: { 'X-Relay-Nonce': 'x' } })).status, 404, 'ответ — только той, что просила');
  const twice = await Promise.allSettled([A.r.approve(asked[0].request), A.r.approve(asked[0].request)]);
  assert.deepStrictEqual(twice.map((x) => x.status).sort(), ['fulfilled', 'rejected'], 'двойной щелчок — одна связь');
  // Ответ не теряется: спросить можно ещё раз. Ноутбук забирает его и без открытой страницы — сам, раз в 30 с
  const again = (await A.r.answer(asked[0].request, B.r.outgoing.nonce)).key;
  assert.strictEqual(again, A.r.link().keyIn);
  B.r.outgoing.checked = 0;
  await B.r.tick();
  const sb = await B.r.status();
  const a = A.r.link();
  const b = B.r.link();
  assert.ok(a && b && sb.linked.url === A.url, 'связаны обе');
  assert.ok(a.keyIn === b.keyOut && a.keyOut === b.keyIn && a.self === b.peer && a.peer === b.self, 'ключи и номера — накрест');
  assert.strictEqual(JSON.parse(B.store.get('myjd')).email, 'me@x.org', 'вход MyJDownloader — с сервера: на ноутбуке его не было');
  assert.strictEqual(sb.linked.folder, '/output/Games/Mimikin');
  assert.strictEqual((await ask({ id: '0123abcd', url: 'http://10.0.0.9', key: 'k'.repeat(40), nonce: 'n'.repeat(40) })).status, 409, 'связанную больше не просят');
  // «Загрузить» на каждой — в свою подпапку той же папки JDownloader
  const myjd = require('../src/services/myjd.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  const env = ['MYJD_LOGIN', 'MIMIKIN_PAIR'].map((k) => [k, process.env[k]]);
  env.forEach(([k]) => delete process.env[k]);
  t.after(() => { setSavedSecret('myjd', ''); setSavedSecret('pair', ''); for (const [k, v] of env) if (v !== undefined) process.env[k] = v; });
  setSavedSecret('pair', JSON.stringify(b));
  setSavedSecret('myjd', JSON.stringify({ ...login, folder: '' }));
  assert.strictEqual(myjd.account().folder, `/output/Games/Mimikin/.${b.self}`, 'своей папки нет — та, что у сервера');
  assert.strictEqual(myjd.login, myjd.constructor.prototype.login, 'вход в MyJDownloader у самой службы — свой, не затёрт');

  // JDownloader положил во «Входящие» сервера игру сервера и игру ноутбука — каждой в её папку
  const old = new Date(Date.now() - 5 * 60 * 1000);
  const put = async (dir, rel, body) => {
    const p = path.join(dir, rel);
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, body);
    await fsp.utimes(p, old, old);
  };
  await put(A.dir, `.${a.self}/Pkg1/Server.zip`, 's'.repeat(100));
  await put(A.dir, `.${b.self}/Pkg2/Laptop.zip`, 'l'.repeat(4000));
  await put(A.dir, 'Mine.zip', 'm');
  await A.r.pass();
  assert.ok(fs.existsSync(path.join(A.dir, 'Server.zip')) && !fs.existsSync(path.join(A.dir, `.${a.self}`, 'Pkg1')), 'своя — во «Входящие» сервера');
  assert.ok(fs.existsSync(path.join(A.dir, `.${b.self}`, 'Pkg2', 'Laptop.zip')), 'игру ноутбука сервер не берёт');
  await B.r.pass();
  assert.strictEqual(B.r.state.error, '');
  assert.strictEqual(await fsp.readFile(path.join(B.dir, 'Laptop.zip'), 'utf8'), 'l'.repeat(4000), 'игра ноутбука — у ноутбука, целиком');
  assert.ok(!fs.existsSync(path.join(A.dir, `.${b.self}`, 'Pkg2')), 'на сервере — долой, с папкой пакета');
  assert.deepStrictEqual((await fsp.readdir(B.dir)).filter((n) => !n.startsWith('.')), ['Laptop.zip'], 'временного не осталось');

  // Ключ — только свой; выход из папки и ссылка наружу — нет
  const get = (q, key = b.keyOut) => nativeFetch(`${A.url}/api/relay/${q}`, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
  assert.strictEqual((await get('files', '')).status, 401);
  assert.strictEqual((await get('files', b.keyIn)).status, 401, 'ключ к ноутбуку — не ключ к серверу');
  await put(A.dir, `.${b.self}/Next.zip`, 'n'.repeat(50));
  await fsp.symlink(path.join(A.dir, 'Mine.zip'), path.join(A.dir, `.${b.self}`, 'Link.zip'));
  assert.deepStrictEqual((await (await get('files')).json()).map((f) => f.name), ['Next.zip']);
  for (const q of ['file?path=..%2FMine.zip', 'file?path=%2Fetc%2Fpasswd', 'file?path=Link.zip']) assert.strictEqual((await get(q)).status, 404, q);
  // Пришло не столько, сколько в списке, — у ноутбука не кладём, на сервере не удаляем
  B.r.fetch = (u, o) => (/\/file\?/.test(u) && o.method === 'GET' ? Promise.resolve(new Response('x')) : nativeFetch(u, o));
  await B.r.pass();
  assert.match(B.r.state.error, /Next\.zip: пришло 1 байт из 50/);
  assert.deepStrictEqual(B.r.state.problems.map((p) => [p.reason, p.params?.name]), [['pull-short', 'Next.zip']], 'причина кодом — для «Настроек» на любом языке');
  assert.ok(fs.existsSync(path.join(A.dir, `.${b.self}`, 'Next.zip')) && !fs.existsSync(path.join(B.dir, 'Next.zip')));
  // Места у ноутбука нет — архив не качается и ждёт у сервера
  let taken = 0;
  B.r.fetch = (u, o) => { if (/\/file\?/.test(u) && (o.method || 'GET') === 'GET') taken += 1; return nativeFetch(u, o); };
  B.r.setDependencies({ dir: B.dir, uploads: { room: async () => ({ ok: false, need: 9, free: 1, text: 'нужно около 9 ГБ, свободно 1 ГБ' }) } });
  await B.r.pass();
  assert.deepStrictEqual([taken, /Ждёт места: Next\.zip/.test(B.r.state.error), B.r.state.waiting['Next.zip'], fs.existsSync(path.join(A.dir, `.${b.self}`, 'Next.zip'))], [0, true, { need: 9, free: 1 }, true]);
  B.r.setDependencies({ dir: B.dir });
  B.r.fetch = nativeFetch;
  // Ноутбук выключен — для сервера это не ошибка: его архивы подождут
  A.r.fetch = () => Promise.reject(new Error('down'));
  await A.r.pass();
  assert.ok(A.r.state.error === '' && /не ответила/.test(A.r.state.peer));
  A.r.fetch = nativeFetch;
  // Отвязали на ноутбуке — и на сервере; ключ больше не пускает
  await B.r.unlink();
  assert.ok(!B.r.link() && !A.r.link());
  assert.strictEqual((await get('files')).status, 401);
  // Просьбы без входа не копятся
  for (let i = 0; i < 7; i++) await ask({ id: `0000000${i}`, url: `http://10.0.0.${i}`, key: 'k'.repeat(40), nonce: 'n'.repeat(40) });
  assert.strictEqual(A.r.asks.size, 5);
});

test('сбой службы по таймеру: строка в журнал одна, пауза растёт 1, 2, 4 минуты, «Проверить сейчас» идёт сразу; ушёл — одно «снова работает»', async (t) => {
  const fs = require('fs');
  const { EventEmitter } = require('events');
  const { SeedboxService } = require('../src/services/seedbox.js');
  const { RelayService } = require('../src/services/relay.js');
  const { backoff } = require('../src/utils/quiet.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 9].map((n) => backoff(n, 60e3, 15 * 60e3) / 60e3), [0, 1, 2, 4, 8, 15, 15]);
  const inbox = fs.mkdtempSync(path.join(os.tmpdir(), 'seedbox-'));
  t.after(() => { fs.rmSync(inbox, { recursive: true, force: true }); setSavedSecret('seedbox', ''); });
  setSavedSecret('seedbox', JSON.stringify({ host: 'box.example', user: 'me', key: 'k', folder: 'dl' }));
  const errors = [];
  const logs = [];
  t.mock.method(console, 'error', (...a) => { errors.push(a.join(' ')); });
  t.mock.method(console, 'log', (...a) => { logs.push(a.join(' ')); });
  let connects = 0;
  let down = true;
  class FakeClient extends EventEmitter {
    connect() {
      connects += 1;
      setImmediate(() => (down ? this.emit('error', new Error('connect ECONNREFUSED')) : this.emit('ready')));
      return this;
    }
    sftp(cb) { cb(null, { readdir: (d, done) => done(null, []) }); }
    setNoDelay() {}
    end() {}
  }
  const box = new SeedboxService();
  box.Client = FakeClient;
  box.setDependencies({ dir: inbox });
  const waitMin = () => Math.round((box.retryAt - Date.now()) / 60e3);
  const pauses = [];
  for (let i = 0; i < 3; i++) { await box.pull(); pauses.push(waitMin()); }
  assert.deepStrictEqual([errors.length, box.fails, pauses], [1, 3, [1, 2, 4]], 'три сбоя подряд — одна строка, пауза растёт');
  assert.match(box.status().error, /ECONNREFUSED/, 'в «Настройках» ошибка по-прежнему видна');
  // Таймер до конца паузы ничего не запускает, ручной проход — идёт сразу
  let tick = null;
  t.mock.method(global, 'setInterval', (fn) => { tick = fn; return { unref() {} }; });
  t.mock.method(global, 'setTimeout', () => ({ unref() {} }));
  box.start();
  const before = connects;
  tick();
  await box.pulling;
  assert.strictEqual(connects, before, 'таймер ждёт паузу');
  await box.pull();
  assert.strictEqual(connects, before + 1, '«Проверить сейчас» — без ожидания');
  // Сервер ожил: проход чистый, пауза снята, строка про это одна
  down = false;
  await box.pull();
  assert.deepStrictEqual([box.fails, box.retryAt <= Date.now() + 60e3, logs.filter((l) => /снова работает/.test(l)).length, errors.length], [0, true, 1, 1]);
  // Вторая установка: те же правила, а таймерный проход после сбоя ждёт; ожидание «Разрешить» не тормозим
  const relay = new RelayService();
  let outgoing = 0;
  let pulled = 0;
  relay.checkOutgoing = async () => { outgoing += 1; };
  relay.pull = async () => { pulled += 1; };
  relay.settle(true);
  relay.settle(true);
  assert.strictEqual(Math.round((relay.retryAt - Date.now()) / 1000), 60, 'у второй установки отсчёт от 30 секунд: 30, 60 …');
  await relay.scheduled();
  assert.deepStrictEqual([outgoing, pulled], [1, 0]);
  relay.settle(false);
  await relay.scheduled();
  assert.deepStrictEqual([outgoing, pulled, relay.fails], [2, 1, 0]);
});

test('журнал сервера: одинаковое предупреждение — одна запись со счётчиком, на диске не чаще раза в 10 минут; разные тексты и уровни не сливаются; в отчёте «×N»', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-slog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = freshServerLog();
  log.persist(dir);
  const before = log.recent().total;
  for (let i = 0; i < 1000; i++) log.remember('warn', ['[Тест] всё то же']);
  log.remember('error', ['[Тест] всё то же']);
  log.remember('warn', ['[Тест] другое']);
  const { lines, total } = log.recent();
  assert.deepStrictEqual(lines.map((l) => [l.level, l.text, l.count]), [['warn', '[Тест] всё то же', 1000], ['error', '[Тест] всё то же', undefined], ['warn', '[Тест] другое', undefined]]);
  assert.strictEqual(total - before, 1002, 'счётчик всего остаётся честным');
  log.markStop();
  const rows = fs.readFileSync(path.join(dir, log.FILE), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((x) => x.text === '[Тест] всё то же' && x.level === 'warn');
  assert.strictEqual(rows.length, 1, 'на диск — одна строка, а не тысяча');
  // Строка вытеснена из кольца — следующая такая же снова новая запись, а не счётчик у пропавшей
  const small = freshServerLog();
  small.remember('warn', ['[Тест] первая']);
  for (let i = 0; i < small.MAX_LINES; i++) small.remember('warn', [`[Тест] ${i}`]);
  small.remember('warn', ['[Тест] первая']);
  assert.strictEqual(small.recent().lines.at(-1).count, undefined);
  assert.strictEqual(small.recent().lines.length, small.MAX_LINES);
  // Отчёт о проблеме показывает, что строка повторялась; ключ из повтора по-прежнему вычищается
  const real = require('../src/utils/serverLog.js');
  for (let i = 0; i < 3; i++) real.remember('warn', ['[Тест-повтор] ключ 123456789:AAEhBOweik6ad9r_QXMENQjcrGbqwyrPVBk']);
  real.remember('warn', ['[Тест-одна] один раз']);
  const out = await require('../src/services/problemReport.js').build({ db: { all: async () => [], get: async () => null }, browser: 'test', redis: false });
  assert.match(out.report, /\[Тест-повтор\][^\n]* \(×3\)/);
  assert.match(out.report, /\[Тест-одна\] один раз$/m);
  assert.ok(!out.report.includes('AAEhBOweik6'));
});

test('Ключи в базе: при старте старые открытые шифруются (MyJDownloader — ещё и без пароля); с чужим ключом — как будто не заданы, строка цела', async (t) => {
  const os = require('os');
  const fs = require('fs');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { loadSecrets, secret, setSavedSecret, unseal } = require('../src/utils/secrets.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secrets-'));
  const db = await open({ filename: path.join(dir, 'x.db'), driver: sqlite3.Database });
  t.after(async () => { await db.close(); fs.rmSync(dir, { recursive: true, force: true }); setSavedSecret('deepl', ''); setSavedSecret('myjd', ''); });
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  await db.run("INSERT INTO settings VALUES ('deepl_api_key', '11111111-2222-3333-4444-555555555555:fx'), ('myjd_login', ?)", [JSON.stringify({ email: 'Me@x.org', password: 'pw', device: 'server', folder: '' })]);
  await loadSecrets(db);
  assert.strictEqual(secret('deepl'), '11111111-2222-3333-4444-555555555555:fx');
  const rows = Object.fromEntries((await db.all('SELECT key, value FROM settings')).map((r) => [r.key, r.value]));
  assert.ok(rows.deepl_api_key.startsWith('enc1:') && !rows.deepl_api_key.includes('1111'), 'зашифрован на месте');
  const myjd = JSON.parse(unseal(rows.myjd_login, 'myjd_login'));
  assert.ok(!('password' in myjd) && myjd.email === 'Me@x.org' && /^[0-9a-f]{64}$/.test(myjd.loginSecret), 'пароль MyJDownloader не хранится');
  // Испорченный шифр (как с чужим ключом) — секрета нет, строку не стираем
  await db.run("UPDATE settings SET value = 'enc1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' WHERE key = 'deepl_api_key'");
  await loadSecrets(db);
  assert.strictEqual(secret('deepl'), '');
  assert.ok((await db.get("SELECT value FROM settings WHERE key = 'deepl_api_key'")).value.startsWith('enc1:AAAA'));
  // Файл ключа: заводится целиком (второй процесс читает готовый), испорченный — понятная ошибка, а не «ключ» нулевой длины
  const keyFile = path.join(dir, 'k', '.secrets.key');
  // Окружение возвращаем в тот же process.env, а не подменяем его копией: в Node 24.24 spawn без своего env берёт окружение
  // процесса напрямую, мимо подменённого объекта, — и PATH, который ставят тесты ниже (подставной и «пропавший» ffmpeg), до него не доходил
  const env = { ...process.env };
  t.after(() => {
    for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
    Object.assign(process.env, env);
  });
  const fresh = () => { delete require.cache[require.resolve('../src/utils/secrets.js')]; return require('../src/utils/secrets.js'); };
  // Потом — прежний модуль: остальные модули держат его, и ключи из «Настроек» тесты кладут в него же
  const original = require.cache[require.resolve('../src/utils/secrets.js')];
  t.after(() => { require.cache[require.resolve('../src/utils/secrets.js')] = original; });
  process.env.SECRETS_KEY_FILE = keyFile;
  delete process.env.SECRETS_KEY;
  const a = fresh();
  const sealed = a.seal('v', 'x');
  assert.match(fs.readFileSync(keyFile, 'utf8'), /^[0-9a-f]{64}$/);
  assert.strictEqual((fs.statSync(keyFile).mode & 0o777).toString(8), '600');
  assert.strictEqual(fresh().unseal(sealed, 'x'), 'v', 'другой процесс — тот же ключ');
  fs.writeFileSync(keyFile, '');
  assert.throws(() => fresh().seal('v', 'x'), /испорчен/);
  // SECRETS_KEY из .env — главнее файла
  process.env.SECRETS_KEY = 'a long passphrase from env';
  assert.strictEqual(fresh().unseal(fresh().seal('v', 'x'), 'x'), 'v');
  fresh();
});

test('Параметры из «Настроек»: .env главнее сохранённого, сохранённое — значения по умолчанию; негодное не принимается', () => {
  const { option, setOption, describeOptions } = require('../src/utils/options.js');
  const env = process.env.SCRAPER_DAILY_LIMIT;
  delete process.env.SCRAPER_DAILY_LIMIT;
  try {
    assert.strictEqual(option('scraper_daily_limit'), 30);
    assert.strictEqual(setOption('scraper_daily_limit', '45'), 45);
    assert.strictEqual(option('scraper_daily_limit'), 45);
    assert.strictEqual(setOption('scraper_daily_limit', '0'), undefined);
    assert.strictEqual(setOption('scraper_daily_limit', '4.5'), undefined);
    assert.strictEqual(option('scraper_daily_limit'), 45, 'негодное не затирает сохранённое');
    process.env.SCRAPER_DAILY_LIMIT = '12';
    assert.deepStrictEqual([option('scraper_daily_limit'), describeOptions().scraper_daily_limit.fromEnv], [12, true]);
    assert.strictEqual(setOption('update_check', false), false);
    assert.strictEqual(option('update_check'), false);
    assert.strictEqual(setOption('scraper_daily_limit', [5]), undefined, 'не строка и не число — нет');
  } finally {
    setOption('scraper_daily_limit', null);
    setOption('update_check', null);
    if (env === undefined) delete process.env.SCRAPER_DAILY_LIMIT; else process.env.SCRAPER_DAILY_LIMIT = env;
  }
});

test('Обновления: новая метка на GitHub — «вышла версия» с заголовками из CHANGELOG; закрытый репозиторий — ошибка словами; «Обновить» — через помощника', async () => {
  const { UpdateService, notesOf } = require('../src/services/updates.js');
  const changelog = '## [Unreleased]\n\n- **Not yet.**\n\n## [6.1] — 2026-10-20\n\n### Added\n\n- **Seedbox in Settings.** text\n- **Download progress you can see.** text\n\n## [6.0] — 2026-09-29\n\n- **Old.**\n';
  assert.deepStrictEqual(notesOf(changelog, [6, 1, 0]), ['Seedbox in Settings', 'Download progress you can see']);
  const up = new UpdateService();
  up.current = '6.0.0';
  up.env = { MIMIKIN_IMAGE: 'ghcr.io/me/rpg-library' };
  const asked = [];
  up.fetch = async (url, opts = {}) => {
    asked.push([url, opts.method || 'GET', opts.headers?.Authorization]);
    if (url.includes('/tags')) return new Response(JSON.stringify([{ name: 'v5.0.1' }, { name: 'v6.1' }, { name: 'nightly' }, { name: 'v6.0' }]));
    if (url.endsWith('/v6.1/CHANGELOG.md')) return new Response(changelog);
    if (url.includes('watchtower')) return new Response('{}');
    return new Response('', { status: 404 });
  };
  const r = await up.status();
  assert.deepStrictEqual([r.latest, r.newer, r.notes, r.how, r.error], ['6.1', true, ['Seedbox in Settings', 'Download progress you can see'], 'image', '']);
  asked.length = 0;
  await up.status();
  assert.strictEqual(asked.length, 0, 'второй раз — из запомненного');
  up.current = '6.1.0';
  assert.strictEqual((await up.status(true)).newer, false, 'та же версия — не новая');
  // Закрытый или удалённый репозиторий GitHub отдаёт чужим как «нет такого»
  up.fetch = async () => new Response('', { status: 404 });
  // Это не сбой, а обычное дело: без error, строка спокойная, и спрашивать снова через 10 минут незачем
  const closed = await up.status(true);
  assert.deepStrictEqual([closed.reason, closed.error], ['repo-closed', '']);
  up.fetch = async () => { throw new Error('спросили раньше срока'); };
  assert.strictEqual((await up.status()).reason, 'repo-closed');
  // Настоящие сбои — кодом с данными: текст на языке человека делает страница
  up.fetch = async () => new Response('', { status: 503 });
  const refused = await up.status(true);
  assert.deepStrictEqual([refused.reason, refused.params], ['github-refused', { status: 503 }]);
  up.fetch = async () => { throw new TypeError('fetch failed'); };
  assert.strictEqual((await up.status(true)).reason, 'github-down');
  up.fetch = async () => new Response(JSON.stringify([{ name: 'nightly' }]));
  const noTags = await up.status(true);
  assert.deepStrictEqual([noTags.reason, noTags.error], ['no-releases', '']);
  // Кнопка — только с помощником; ключ уходит ему в заголовке
  await assert.rejects(up.update(), { status: 409 });
  up.env = { UPDATE_URL: 'http://watchtower:8080/v1/update', UPDATE_TOKEN: 'tok' };
  up.fetch = async (url, opts = {}) => { asked.push([url, opts.method, opts.headers?.Authorization]); return new Response('{}'); };
  assert.deepStrictEqual(await up.update(), { started: true });
  assert.deepStrictEqual(asked.at(-1), ['http://watchtower:8080/v1/update', 'POST', 'Bearer tok']);
  assert.strictEqual((await up.status()).how, 'button');
  // Помощник качает образ дольше 15 с — ответа нет, но обновление идёт; недоступен — так и сказано
  up.fetch = async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); };
  assert.deepStrictEqual(await up.update(), { started: true });
  up.fetch = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(up.update(), /недоступен \(watchtower:8080\)/);
  // Неудачная проверка помнится 10 минут, а не 6 часов
  up.cache = { error: 'GitHub ответил 403', checkedAt: Date.now() - 11 * 60 * 1000 };
  up.fetch = async (url) => new Response(url.includes('/tags') ? JSON.stringify([{ name: 'v6.2' }]) : '');
  assert.strictEqual((await up.status()).latest, '6.2');
  // Помощник из «Настроек» (зашифрованный секрет), если в .env его нет
  up.env = {};
  up.secret = (name) => (name === 'updater' ? JSON.stringify({ url: 'http://helper:8080/v1/update', token: 'saved' }) : '');
  up.fetch = async (url, opts = {}) => { asked.push([url, opts.method, opts.headers?.Authorization]); return new Response('{}'); };
  assert.strictEqual(up.how(), 'button');
  await up.update();
  assert.deepStrictEqual(asked.at(-1), ['http://helper:8080/v1/update', 'POST', 'Bearer saved']);
  up.option = () => false;
  assert.strictEqual((await up.status(true)).off, true, 'проверка выключена в «Настройках»');
});

test('резервная копия: не копия и не архив — кодом, а не только русским текстом', async (t) => {
  const { unpackBackup } = require('../src/routes/backup.js');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'backup-why-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const junk = path.join(dir, 'junk.zip');
  await fsp.writeFile(junk, 'это не архив');
  await assert.rejects(unpackBackup(junk, path.join(dir, 'out')), { status: 400, reason: 'backup-not-archive' });
});

test('страница ошибки сервера: язык из Accept-Language (ru, en, de), иначе английский; тёмная, как библиотека', async (t) => {
  const http = require('http');
  const { createGameApp } = require('../src/routes/play.js');
  const app = createGameApp({ secret: () => 's1', store: { list: async () => ({}) }, publicDir: API });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const denied = (language) => new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, host: '127.0.0.1', path: `/g/${'0'.repeat(32)}/Game%20A/index.html`, headers: language ? { 'accept-language': language } : {} }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end();
  });
  const ru = await denied('ru-RU,ru;q=0.9,en;q=0.8');
  assert.strictEqual(ru.status, 403);
  assert.match(ru.headers['content-type'], /^text\/html; charset=utf-8/);
  assert.match(ru.headers.vary, /Accept-Language/);
  assert.match(ru.text, /<html lang="ru">/);
  assert.match(ru.text, /<h1>Нет доступа<\/h1>/);
  assert.match(ru.text, /background: #080608/);
  assert.match((await denied('de-DE,de;q=0.9')).text, /<h1>Kein Zugriff<\/h1>/);
  assert.match((await denied('en-US,en;q=0.9')).text, /<h1>Access denied<\/h1>/);
  assert.match((await denied('en;q=0.5,de;q=0.9')).text, /<h1>Kein Zugriff<\/h1>/, 'важнее тот, кого браузер просит сильнее');
  assert.match((await denied('fr-FR,fr;q=0.9')).text, /<html lang="en">/, 'такого языка нет — английский');
  assert.match((await denied('')).text, /<html lang="en">/, 'браузер не сказал — английский');
});

test('резервная копия: в базе копии нет ключа входа и учётной записи — даже в свободных страницах файла', async (t) => {
  const sqlite3 = require('sqlite3');
  const { open } = require('sqlite');
  const { stripSecrets } = require('../src/routes/backup.js');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'backup-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'library.db');
  const secret = 'f00d'.repeat(32);
  const db = await open({ filename: file, driver: sqlite3.Database });
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE games (id TEXT PRIMARY KEY, playtime INTEGER); CREATE TABLE sessions (id TEXT, token_hash TEXT); CREATE TABLE users (id TEXT, pass_hash TEXT)');
  await db.run("INSERT INTO sessions VALUES ('s1', 'tokenhash0123456789')");
  await db.run("INSERT INTO users VALUES ('u1', '$2b$10$userhashhash')");
  for (const [key, value] of [['legacy_session_until', '99999999999999'], ['accounts_epoch', '5'], ['session_secret', secret], ['admin_user', 'owner'], ['admin_pass', '$2b$10$hashhashhash'], ['scraper_api_key', 'scraperkey0123456789'], ['known_langs', '["en","ru"]']]) {
    await db.run('INSERT INTO settings (key, value) VALUES (?, ?)', [key, value]);
  }
  await db.run("INSERT INTO games (id, playtime) VALUES ('G', 600)");
  await db.close();

  await stripSecrets(file);

  const bytes = await fsp.readFile(file);
  assert.strictEqual(bytes.includes(secret), false);
  assert.strictEqual(bytes.includes('$2b$10$hashhashhash'), false);
  assert.strictEqual(bytes.includes('scraperkey0123456789'), false);
  assert.strictEqual(bytes.includes('tokenhash0123456789'), false, 'хэши токенов входа в копию не идут');
  assert.strictEqual(bytes.includes('$2b$10$userhashhash'), false, 'хэши паролей людей — тоже');
  const copy = await open({ filename: file, driver: sqlite3.Database });
  t.after(() => copy.close());
  // Окно старой куки и эпоха тоже не остаются: восстановление не должно открывать закрытое окно
  assert.deepStrictEqual(await copy.all('SELECT key, value FROM settings'), [{ key: 'known_langs', value: '["en","ru"]' }]);
  assert.deepStrictEqual(await copy.all('SELECT id, playtime FROM games'), [{ id: 'G', playtime: 600 }]);
});

test('службы рядом: LibreTranslate из docker-compose находится сам; вписанный адрес главнее; пропала — перестаём', async (t) => {
  const { secret, setSavedSecret, describeSecret } = require('../src/utils/secrets.js');
  const { findNearby } = require('../src/utils/nearby.js');
  const realFetch = global.fetch;
  const env = { LIBRETRANSLATE_URL: process.env.LIBRETRANSLATE_URL };
  delete process.env.LIBRETRANSLATE_URL;
  let up = true;
  global.fetch = async (url) => {
    if (!up) throw new Error('getaddrinfo ENOTFOUND');
    if (url === 'http://libretranslate:5000/languages') return new Response(JSON.stringify([{ code: 'en' }]));
    return new Response('{}', { status: 404 });
  };
  t.after(async () => {
    global.fetch = realFetch; setSavedSecret('libre', '');
    up = false; global.fetch = async () => { throw new Error('нет'); }; await findNearby(); global.fetch = realFetch;
    for (const [k, v] of Object.entries(env)) if (v !== undefined) process.env[k] = v;
  });
  await findNearby();
  assert.strictEqual(secret('libre'), 'http://libretranslate:5000');
  assert.strictEqual(describeSecret('libre').auto, true, 'в «Настройках» — «найден рядом»');
  setSavedSecret('libre', 'http://192.168.1.5:5000');
  assert.strictEqual(secret('libre'), 'http://192.168.1.5:5000', 'вписанный — главнее');
  assert.strictEqual(describeSecret('libre').auto, undefined);
  setSavedSecret('libre', '');
  up = false;
  await findNearby();
  assert.strictEqual(secret('libre'), '', 'службу выключили — не пользуемся');
});

test('OFFLINE=1: ленты и страницы сайтов — отказ, без запроса к сайту; теги, ход загрузок и POST идут дальше', () => {
  const { offlineSites, offlineMeta } = require('../src/utils/offline.js');
  const answer = (method, url) => {
    let got = 'дальше';
    const res = { status(code) { this.code = code; return this; }, json(body) { got = { code: this.code || 200, body }; return this; } };
    offlineSites({ method, path: url }, res, () => {});
    return got;
  };
  for (const url of ['/latest', '/trending', '/thread-info', '/similar', '/work', '/post', '/game', '/']) assert.strictEqual(answer('GET', url).code, 503, url);
  for (const url of ['/meta', '/downloads']) assert.strictEqual(answer('GET', url), 'дальше', url);
  assert.strictEqual(answer('POST', '/download'), 'дальше', 'загрузку человек начал сам');
  // В окне игры не обещаем поиск, которого не будет; что уже известно о прошлых поисках — остаётся
  assert.deepStrictEqual(offlineMeta({ status: 'new', retryAt: 5 }), { status: 'ok', retryAt: null });
  assert.deepStrictEqual(offlineMeta({ status: 'not_found', retryAt: 5 }), { status: 'not_found', retryAt: null });
});

test('OFFLINE=1: очередь поиска пуста, хотя игры ждут', () => {
  const { execFileSync } = require('child_process');
  // Режим читается при загрузке модуля — поэтому отдельным процессом
  const script = `const s = require('./src/services/scraper.js');
    s.dbService = { get: () => ({ all: async () => [{ id: 'a', title: 'A' }], get: async () => ({ n: 1 }) }) };
    Promise.all([s.queueState(), s.countDue()]).then((r) => { console.log(JSON.stringify(r)); process.exit(); });`;
  const run = (OFFLINE) => JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: API, env: { ...process.env, OFFLINE, REDIS_URL: 'memory' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop());
  assert.deepStrictEqual(run('1'), [{ paused: false, current: null, left: 0, next: [] }, 0]);
  const [online, due] = run('');
  assert.deepStrictEqual([online.left, due], [1, 1], 'без OFFLINE — как раньше');
});

// --- Кэш без Redis (utils/cache.js, REDIS_URL=memory) ---
test('кэш в памяти: те же команды, что у Redis, и срок жизни ключей', async () => {
  const { memoryRedis } = require('../src/utils/cache.js');
  const r = memoryRedis();
  assert.strictEqual(await r.get('a'), null);
  await r.set('a', 'x', { EX: 60 });
  assert.strictEqual(await r.get('a'), 'x');
  await r.set('gone', 'y', { EX: -1 });
  assert.strictEqual(await r.get('gone'), null, 'просроченный ключ');
  assert.strictEqual(await r.incrBy('n', 3), 3);
  assert.strictEqual(await r.incrBy('n', 2), 5);
  await r.expire('n', 100);
  assert.strictEqual(await r.get('n'), '5');
  await r.hSet('h', { 'タイトル': 'Title', b: 'B' });
  assert.deepStrictEqual(await r.hmGet('h', ['タイトル', 'nope']), ['Title', null]);
  await r.set('scrape:miss:1', '1');
  await r.set('scrape:miss:2', '1');
  await r.set('scrape:queue', '1');
  const found = [];
  for await (const key of r.scanIterator({ MATCH: 'scrape:miss:*', COUNT: 200 })) found.push(key);
  assert.deepStrictEqual(found.sort(), ['scrape:miss:1', 'scrape:miss:2']);
  assert.strictEqual(await r.del(['scrape:queue', 'nothing']), 1);
  assert.strictEqual(await r.del('a'), 1);
  await r.flushDb();
  assert.strictEqual(await r.get('scrape:miss:1'), null);
});

test('кэш: без Redis его библиотека не загружается, с Redis — тот же общий клиент со всеми командами сервера', () => {
  const run = (REDIS_URL) => JSON.parse(require('child_process').execFileSync(process.execPath, ['-e', `
    const { redisClient } = require('./src/utils/cache.js');
    const redis = Object.keys(require.cache).filter((f) => /node_modules.@?redis/.test(f)).length;
    const no = ['get', 'mGet', 'set', 'del', 'expire', 'incr', 'incrBy', 'decrBy', 'hmGet', 'hSet', 'scanIterator', 'flushDb', 'quit', 'disconnect'].filter((k) => typeof redisClient[k] !== 'function');
    console.log = () => {};
    process.stdout.write(JSON.stringify({ redis, no }), () => process.exit(0));
  `], { cwd: API, env: { ...process.env, REDIS_URL }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  assert.strictEqual(run('memory').redis, 0);
  // Порт 9 никто не слушает: нужен сам клиент, а не связь
  const real = run('redis://127.0.0.1:9');
  assert.ok(real.redis > 0);
  assert.deepStrictEqual(real.no, []);
});

test('службы: остаток — у DeepL и ScraperAPI самих, у Microsoft и Google — счётчик библиотеки; ответ — из памяти 5 минут', async (t) => {
  const { QuotaService, nextRenewal } = require('../src/services/quota.js');
  const secrets = require('../src/utils/secrets.js');
  for (const [k, v] of [['deepl', 'k:fx'], ['scraper', 'abcdefghijklmnop1234'], ['microsoft', 'key|westeurope'], ['google', 'AIzaTest']]) secrets.setSavedSecret(k, v);
  const prevEnv = process.env.SCRAPER_API_KEY;
  delete process.env.SCRAPER_API_KEY;
  t.after(() => {
    for (const k of ['deepl', 'scraper', 'microsoft', 'google']) secrets.setSavedSecret(k, '');
    if (prevEnv !== undefined) process.env.SCRAPER_API_KEY = prevEnv;
  });
  const svc = new QuotaService();
  svc.setDependencies({
    translate: { FREE: { microsoft: 2000000, google: 500000 }, usage: async () => 1500, exhausted: async (e) => e === 'google' },
    scraper: { scraperDayState: async () => ({ used: 3, limit: 30 }) },
  });
  let calls = 0;
  let deeplStatus = 200;
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls++;
    const u = String(url);
    if (u.includes('deepl')) return { ok: deeplStatus === 200, status: deeplStatus, json: async () => ({ character_count: 212948, character_limit: 1000000 }) };
    if (u.includes('scraperapi')) return { ok: true, status: 200, json: async () => ({ requestCount: 37, requestLimit: 1000, subscriptionDate: '2026-09-03T10:00:00Z' }) };
    throw new Error('не ждали ' + u);
  });
  const now = Date.UTC(2026, 9, 8, 12);
  const r = await svc.report({ now });
  const s = r.services;
  assert.deepStrictEqual([s.deepl.ok, s.deepl.left, s.deepl.limit, s.deepl.from], [true, 787052, 1000000, 'service']);
  assert.deepStrictEqual([s.scraper.left, s.scraper.resetAt, s.scraper.today], [963, Date.UTC(2026, 10, 3), { used: 3, limit: 30 }]);
  assert.deepStrictEqual([s.microsoft.left, s.microsoft.from, s.microsoft.resetAt], [1998500, 'local', Date.UTC(2026, 10, 1)]);
  assert.deepStrictEqual([s.google.left, s.google.exhausted], [0, true], 'лимит месяца кончился — служба об этом сказала');
  assert.strictEqual(s.libre.key, false);
  // Telegram без своей проверки в тесте — «отвечает ли» неизвестно, но не «не принял»
  assert.ok(s.telegram.ok !== false);
  const made = calls;
  await svc.report({ now: now + 60000 });
  assert.strictEqual(calls, made, 'через минуту — из памяти');
  deeplStatus = 403;
  assert.strictEqual((await svc.report({ fresh: true, now })).services.deepl.ok, false, 'не принял ключ');
  assert.strictEqual(nextRenewal('2026-01-31T00:00:00Z', Date.UTC(2026, 1, 10)), Date.UTC(2026, 1, 28), 'день подписки — не позже 28-го');
  // Ключ сменили, пока шёл запрос: его ответ (по старому ключу) в память не идёт
  deeplStatus = 200;
  let release;
  const gate = new Promise((r) => { release = r; });
  const prevFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (...a) => { await gate; return prevFetch(...a); });
  const slow = svc.report({ fresh: true, now });
  svc.invalidate();
  release();
  await slow;
  assert.strictEqual(svc.cache, null);
});

test('лицензия: AGPL-3.0 везде одинаково — LICENSE, package.json, метка образа', (t) => {
  const repo = path.join(API, '..');
  if (!fs.existsSync(path.join(repo, 'LICENSE'))) return t.skip('нет корня репозитория (тесты в контейнере)');
  assert.match(fs.readFileSync(path.join(repo, 'LICENSE'), 'utf8'), /^\s*GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3, 19 November 2007/);
  for (const p of ['api/package.json', 'frontend/package.json']) assert.strictEqual(JSON.parse(fs.readFileSync(path.join(repo, p), 'utf8')).license, 'AGPL-3.0-only', p);
  assert.match(fs.readFileSync(path.join(repo, 'Dockerfile'), 'utf8'), /org\.opencontainers\.image\.licenses="AGPL-3\.0-only"/);
  assert.ok(fs.existsSync(path.join(repo, 'THIRD_PARTY_NOTICES.md')));
});

test('прокси: TRUST_PROXY, GAME_ORIGIN и адрес страницы игры', () => {
  const express = require('express');
  const { parseTrustProxy, applyTrustProxy, parseGameOrigin, isGameOrigin } = require('../src/utils/proxy.js');
  for (const off of [undefined, '', ' ', '0', 'off', 'false', 'FALSE', 'no']) assert.strictEqual(parseTrustProxy(off), false, String(off));
  assert.strictEqual(parseTrustProxy('2'), 2);
  assert.strictEqual(parseTrustProxy('true'), true);
  assert.strictEqual(parseTrustProxy('10.0.0.0/8, loopback'), '10.0.0.0/8, loopback');

  // Опечатка не роняет сервер и не включает доверие
  const app = express();
  const noise = [console.error, console.warn];
  console.error = console.warn = () => {};
  try {
    assert.strictEqual(applyTrustProxy(app, 'не адрес'), false);
    assert.strictEqual(app.get('trust proxy fn')('1.2.3.4', 0), false);
    assert.strictEqual(applyTrustProxy(app, '1'), 1);
    assert.strictEqual(app.get('trust proxy fn')('1.2.3.4', 0), true);
    assert.strictEqual(app.get('trust proxy fn')('1.2.3.4', 1), false, 'второму по цепочке уже не верим');
    assert.strictEqual(applyTrustProxy(app, '10.0.0.0/8'), '10.0.0.0/8');
    assert.strictEqual(app.get('trust proxy fn')('1.2.3.4', 0), false);

    // В том же виде, что браузер пишет Origin и e.origin
    assert.strictEqual(parseGameOrigin('HTTPS://Games.Example.com/'), 'https://games.example.com');
    assert.strictEqual(parseGameOrigin('https://example.com:443'), 'https://example.com');
    assert.strictEqual(parseGameOrigin('http://example.com:8443/'), 'http://example.com:8443');
    assert.strictEqual(parseGameOrigin(''), '');
    assert.strictEqual(parseGameOrigin('games.example.com'), '', 'без схемы');
    assert.strictEqual(parseGameOrigin('ftp://games.example.com'), '');
  } finally {
    [console.error, console.warn] = noise;
  }

  const direct = { gameOrigin: '', gamePort: '8081' };
  assert.strictEqual(isGameOrigin('http://192.168.1.5:8081', direct), true);
  assert.strictEqual(isGameOrigin('http://192.168.1.5', direct), false);
  assert.strictEqual(isGameOrigin('null', direct), true, 'песочница');
  const proxied = { gameOrigin: 'https://games.example.com', gamePort: '8081' };
  assert.strictEqual(isGameOrigin('https://games.example.com', proxied), true);
  assert.strictEqual(isGameOrigin('https://library.example.com', proxied), false);
  assert.strictEqual(isGameOrigin('http://192.168.1.5:8081', proxied), true, 'порт игр напрямую — тоже игры');
});

// ============================================================================
// Настоящий сервер отдельным процессом: забытый пароль, страница «база не открылась», журнал и отчёт о проблеме
// ============================================================================

// Как в контейнере: сервер — под обычным пользователем (root прошёл бы мимо любых прав на папку), папка своя, сети нет
const asPlainUser = process.getuid?.() === 0 ? { uid: 1000, gid: 1000 } : {};
const giveToPlainUser = (dir) => {
  if (asPlainUser.uid === undefined) return;
  const fs = require('fs');
  fs.chownSync(dir, asPlainUser.uid, asPlainUser.gid);
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) fs.chownSync(require('path').join(e.parentPath, e.name), asPlainUser.uid, asPlainUser.gid);
};
function tempLibrary(t) {
  const fs = require('fs');
  const dir = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'mimikin-real-'));
  t.after(() => { fs.chmodSync(dir, 0o700); fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}
const freePort = () => new Promise((resolve) => {
  const s = require('net').createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
// Порт свободен в момент проверки, но пока сервер стартует (1–2 с), его может занять другой процесс
// контейнера: полный прогон однажды упал на EADDRINUSE. Такой старт повторяем с новым портом
async function startRealServer(t, games, opts = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await startRealServerOnce(t, games, opts); } catch (e) {
      if (attempt >= 3 || !/EADDRINUSE/.test(String(e && e.message))) throw e;
    }
  }
}
async function startRealServerOnce(t, games, { env = {}, preload = null } = {}) {
  const port = await freePort();
  const child = require('child_process').spawn(process.execPath, [...(preload ? ['-r', preload] : []), 'server.js'], {
    cwd: API, ...asPlainUser, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: games, GAMES_DIR: games, PORT: String(port), REDIS_URL: 'memory', OFFLINE: '1', GAME_ISOLATION: 'off', PICTURE_PASS: '0', GALLERY_VISION: '0', ...env },
  });
  const server = { child, port, url: `http://127.0.0.1:${port}`, log: '', exited: false };
  child.stdout.on('data', (d) => { server.log += d; });
  child.stderr.on('data', (d) => { server.log += d; });
  child.on('exit', () => { server.exited = true; });
  t.after(() => { if (!server.exited) child.kill('SIGKILL'); });
  for (let i = 0; i < 200; i++) {
    assert.ok(!server.exited, `сервер вышел сам:\n${server.log}`);
    if (await nativeFetch(`${server.url}/api/setup/status`).then(() => true, () => false)) return server;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail(`сервер не открыл порт:\n${server.log}`);
}
// Сам скрипт сброса, как его запускает docker exec: под root, если тесты идут под root
function runReset(games, { args = [], input = null } = {}) {
  return require('child_process').spawnSync(process.execPath, ['scripts/reset-password.js', ...args], {
    cwd: API, input: input ?? undefined, encoding: 'utf8', stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, GAMES_DIR: games, REDIS_URL: 'memory' },
  });
}
const sessionCookie = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('auth_token='));
const postJson = (url, body) => nativeFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('первая настройка: две разом — владелец один, вторая получает 403, сервер не падает', async (t) => {
  const games = tempLibrary(t);
  giveToPlainUser(games);
  const server = await startRealServer(t, games);
  const both = await Promise.all(['owner', 'guest'].map((username) => postJson(`${server.url}/api/setup/init`, { username, password: 'old-pass-1' })));
  assert.deepStrictEqual(both.map((r) => r.status).sort(), [200, 403]);
  assert.strictEqual((await nativeFetch(`${server.url}/api/setup/status`)).status, 200, 'сервер отвечает');
  assert.strictEqual((await postJson(`${server.url}/api/setup/init`, { username: 'third', password: 'old-pass-1' })).status, 403);
});

test('сброс пароля: скрипт при работающем сервере меняет пароль, выводит все устройства и снимает лимит попыток', async (t) => {
  const fs = require('fs');
  const path = require('path');
  const games = tempLibrary(t);
  giveToPlainUser(games);
  const server = await startRealServer(t, games);
  const login = (username, password) => postJson(`${server.url}/api/login`, { username, password });
  assert.strictEqual((await postJson(`${server.url}/api/setup/init`, { username: 'owner', password: 'old-pass-1' })).status, 200);
  const cookie = sessionCookie(await login('owner', 'old-pass-1'));
  assert.ok(cookie);
  const withOld = () => nativeFetch(`${server.url}/api/settings`, { headers: { Cookie: cookie } });
  const phone = sessionCookie(await login('owner', 'old-pass-1'));
  assert.strictEqual((await withOld()).status, 200);
  // Человек перебирал пароли, пока не упёрся в лимит. Первая сверка сервера (раз в 5 с) обнуляет счёт попыток — на медленной машине она
  // приходится на перебор, и одиннадцати мало
  let last;
  for (let i = 0; i < 33 && last?.status !== 429; i++) last = await login('owner', 'wrong');
  assert.strictEqual(last.status, 429);

  // Пароль в аргументах не берём, ничего не меняем и этим паролем не отвечаем
  const inArgs = runReset(games, { args: ['new-pass-22'] });
  assert.strictEqual(inArgs.status, 1);
  assert.ok(!inArgs.stderr.includes('new-pass-22') && !inArgs.stdout.includes('new-pass-22'));
  assert.match(inArgs.stderr, /no such account/, 'единственный аргумент — имя, а не пароль');
  assert.strictEqual(runReset(games, { args: ['a', 'b'] }).status, 1);
  // То же правило длины, что у маршрута смены пароля
  const short = runReset(games, { input: 'abc\n' });
  assert.strictEqual(short.status, 1);
  assert.match(short.stderr, /at least 4/);
  assert.strictEqual((await withOld()).status, 200, 'отказ скрипта ничего не меняет');

  const ok = runReset(games, { input: 'new-pass-22\n' });
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(ok.stdout.trim().split('\n').length, 1, ok.stdout);
  assert.match(ok.stdout, /Password changed for "owner"/);
  assert.doesNotMatch(ok.stdout, /Other accounts/, 'других записей нет — не упоминаем');
  assert.ok(!ok.stdout.includes('new-pass-22') && !ok.stderr.includes('new-pass-22'));

  // Сервер не перезапускали: входы стёрты в базе — старые куки не пускают сразу, оба устройства; лимит снимается следующей
  // сверкой (до 5 с), вход — только с новым паролем
  assert.strictEqual((await withOld()).status, 401, 'старая кука всё ещё пускает');
  assert.strictEqual((await nativeFetch(`${server.url}/api/settings`, { headers: { Cookie: phone } })).status, 401);
  let fresh;
  for (let i = 0; i < 40; i++) {
    fresh = await login('owner', 'new-pass-22');
    if (fresh.status !== 429) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.strictEqual(fresh.status, 200, 'лимит попыток не снялся');
  assert.strictEqual((await login('owner', 'old-pass-1')).status, 401);
  assert.strictEqual((await nativeFetch(`${server.url}/api/settings`, { headers: { Cookie: sessionCookie(fresh) } })).status, 200);

  // Маршрут смены пароля в «Настройках» — на тех же правилах: короткий не берёт, верный меняет и выводит остальных
  const account = (cookieNow, body) => nativeFetch(`${server.url}/api/account/password`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieNow }, body: JSON.stringify(body) });
  const inside = sessionCookie(fresh);
  const second = sessionCookie(await login('owner', 'new-pass-22'));
  assert.strictEqual((await account(inside, { current: 'new-pass-22', next: 'abc' })).status, 400);
  const changed = await account(inside, { current: 'new-pass-22', next: 'route-pass-5' });
  assert.strictEqual(changed.status, 200);
  assert.deepStrictEqual(await changed.json(), { success: true, otherDevicesSignedOut: true });
  assert.strictEqual((await nativeFetch(`${server.url}/api/settings`, { headers: { Cookie: second } })).status, 401, 'другое устройство вышло');
  assert.strictEqual((await nativeFetch(`${server.url}/api/settings`, { headers: { Cookie: inside } })).status, 200, 'это осталось во входе, с той же кукой');
  // Сверка раз в пять секунд видит смену пароля и эпоху, но входы, выданные после, не трогает
  await new Promise((r) => setTimeout(r, 5500));
  assert.strictEqual((await nativeFetch(`${server.url}/api/settings`, { headers: { Cookie: inside } })).status, 200);

  // Запуск под root не оставил файлов, которые сервер под своим пользователем не прочитает
  if (asPlainUser.uid !== undefined) {
    for (const f of fs.readdirSync(games, { recursive: true })) assert.strictEqual(fs.statSync(path.join(games, f)).uid, asPlainUser.uid, f);
  }

  // С терминала: два раза и без эха. script даёт настоящий терминал; нет его — эта часть проверена только вручную
  if (require('child_process').spawnSync('script', ['--version']).status !== 0) return;
  const typed = async (first, second) => {
    const tty = require('child_process').spawn('script', ['-qec', `${process.execPath} scripts/reset-password.js`, '/dev/null'], {
      cwd: API, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, GAMES_DIR: games, REDIS_URL: 'memory', TERM: 'dumb' },
    });
    t.after(() => tty.kill('SIGKILL'));
    let out = '';
    const waitFor = async (text) => { for (let i = 0; i < 200 && !out.includes(text); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(out.includes(text), out); };
    tty.stdout.on('data', (d) => { out += d; });
    const closed = new Promise((resolve) => tty.on('close', resolve));
    await waitFor('New password');
    tty.stdin.write(`${first}\r`);
    await waitFor('Repeat');
    tty.stdin.write(`${second}\r`);
    return { code: await closed, out };
  };
  const differ = await typed('typed-pass-3', 'typed-pass-4');
  assert.strictEqual(differ.code, 1);
  assert.match(differ.out, /do not match/);
  const same = await typed('typed-pass-3', 'typed-pass-3');
  assert.strictEqual(same.code, 0, same.out);
  assert.ok(!same.out.includes('typed-pass-3'), `пароль виден на экране: ${same.out}`);
  assert.strictEqual((await login('owner', 'typed-pass-3')).status, 200);
});

// База для сброса пароля в памяти: настройки, люди и входы
async function resetDb(t, { owner = true } = {}) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '');
    CREATE TABLE sessions (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);`);
  if (owner) await db.exec("INSERT INTO settings VALUES ('admin_user', 'owner'), ('admin_pass', 'old-hash'), ('legacy_session_until', '99999999999999')");
  return db;
}

test('сброс пароля: нет учётной записи или короткий пароль — отказ; владельцу стираются входы и закрывается окно старой куки', async (t) => {
  const { resetPassword, passwordFits } = require('../src/utils/account.js');
  await assert.rejects(resetPassword(await resetDb(t, { owner: false }), 'long-enough'), /no account/);
  const db = await resetDb(t);
  await assert.rejects(resetPassword(db, 'abc'), /at least 4/);
  assert.strictEqual(passwordFits('abcd'), true);
  assert.strictEqual(passwordFits(1234), false);
  await db.exec("INSERT INTO sessions VALUES ('s1', 'h1', 'owner', 1, 9), ('s2', 'h2', 'owner', 1, 9), ('s3', 'h3', 'uanna', 1, 9)");
  await db.exec("INSERT INTO users VALUES ('uanna', 'Anna', 'anna-hash', 0, 1, ''), ('ubob', 'Bob', 'bob-hash', 0, 1, '')");
  assert.deepStrictEqual(await resetPassword(db, 'long-enough'), { login: 'owner', others: ['Anna', 'Bob'], locked: [] });
  const value = async (key) => (await db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value;
  assert.ok(require('bcrypt').compareSync('long-enough', await value('admin_pass')));
  assert.deepStrictEqual((await db.all('SELECT id FROM sessions')).map((r) => r.id), ['s3'], 'входы владельца стёрты, чужие целы');
  assert.strictEqual(await value('legacy_session_until'), '0');
  assert.ok(Number(await value('accounts_epoch')) > 0);
  assert.deepStrictEqual((await db.all('SELECT pass_hash, must_change FROM users ORDER BY name')).map((r) => [r.pass_hash, r.must_change]), [['anna-hash', 0], ['bob-hash', 0]]);
});

test('сброс пароля: по имени — только этот человек, пароль временный; неизвестное имя — общий отказ, логин владельца годится', async (t) => {
  const { resetPassword, accountNamed } = require('../src/utils/account.js');
  const db = await resetDb(t);
  await db.exec("INSERT INTO sessions VALUES ('s1', 'h1', 'owner', 1, 9), ('s3', 'h3', 'uanna', 1, 9), ('s4', 'h4', 'uanna', 1, 9)");
  await db.exec("INSERT INTO users VALUES ('uanna', 'Anna', 'anna-hash', 0, 1, ''), ('ubob', 'Bob', 'bob-hash', 0, 1, '')");
  const refusal = [];
  for (const name of ['nobody', 'ann', "x' OR '1'='1"]) {
    await assert.rejects(accountNamed(db, name), (e) => { refusal.push(e.message); return e.told; });
  }
  assert.strictEqual(new Set(refusal).size, 1, 'ответ одинаков для любого неизвестного имени');
  assert.ok(!refusal[0].includes('Anna'), 'имён в отказе нет');
  await assert.rejects(resetPassword(db, 'temp-1234', 'nobody'), /no such account/);
  assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'admin_pass'")).value, 'old-hash', 'отказ ничего не меняет');

  assert.deepStrictEqual(await resetPassword(db, 'temp-1234', 'aNNa'), { login: 'Anna', others: ['Bob'], locked: [] }, 'имя без учёта регистра');
  const anna = await db.get("SELECT pass_hash, must_change FROM users WHERE id = 'uanna'");
  assert.ok(require('bcrypt').compareSync('temp-1234', anna.pass_hash));
  assert.strictEqual(anna.must_change, 1, 'выберет свой пароль при входе');
  assert.deepStrictEqual((await db.all('SELECT id FROM sessions')).map((r) => r.id), ['s1'], 'входы Анны стёрты, владельца — нет');
  assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'admin_pass'")).value, 'old-hash', 'пароль владельца тот же');
  assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'legacy_session_until'")).value, '99999999999999', 'окно старой куки — только владельцу');
  assert.strictEqual((await db.get("SELECT must_change FROM users WHERE id = 'ubob'")).must_change, 0);
  // Логин владельца с именем «Owner» (регистр иной) — тоже владелец
  assert.strictEqual((await resetPassword(db, 'owner-new-1', 'OWNER')).login, 'owner');
});

test('сброс пароля: сбой на записи — пароль прежний, входы на месте: «не изменён» в ответе скрипта правда', async (t) => {
  const { resetPassword } = require('../src/utils/account.js');
  const db = await resetDb(t);
  await db.exec(`INSERT INTO sessions VALUES ('s1', 'h1', 'owner', 1, 9);
    CREATE TRIGGER no_epoch BEFORE INSERT ON settings WHEN NEW.key = 'accounts_epoch' BEGIN SELECT RAISE(ABORT, 'база занята'); END;`);
  await assert.rejects(resetPassword(db, 'new-pass-1'), /база занята/);
  const hash = () => db.get("SELECT value FROM settings WHERE key = 'admin_pass'").then((r) => r.value);
  assert.strictEqual(await hash(), 'old-hash');
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM sessions')).n, 1);
  await db.exec('DROP TRIGGER no_epoch');
  assert.strictEqual((await resetPassword(db, 'new-pass-1')).login, 'owner');
  assert.notStrictEqual(await hash(), 'old-hash');
});

test('сброс пароля: сверка с базой замечает смену эпохи и отключает только сокеты без живого входа', async (t) => {
  const db = await resetDb(t);
  const prev = { db: dbService.db, io: dbService.io, pass: dbService.adminPass, epoch: dbService.accountsEpoch, until: dbService.legacyUntil };
  const gone = [];
  const socket = (name, data) => [name, { data, disconnect() { gone.push(name); } }];
  dbService.io = { sockets: { sockets: new Map([
    socket('alive', { sid: 'live1' }), socket('dead', { sid: 'dead1' }), socket('old-cookie', { legacy: true }),
  ]) } };
  Object.assign(dbService, { db });
  delete dbService.adminPass;
  delete dbService.accountsEpoch;
  t.after(() => {
    Object.assign(dbService, { db: prev.db, io: prev.io, adminPass: prev.pass, accountsEpoch: prev.epoch, legacyUntil: prev.until });
  });
  await db.run("INSERT INTO sessions VALUES ('live1', 'h1', 'owner', 1, ?)", [Date.now() + 1e6]);
  await db.run("INSERT INTO settings VALUES ('accounts_epoch', '1')");
  assert.strictEqual(await dbService.followAccount(), false, 'первая сверка только запоминает');
  assert.deepStrictEqual(gone, []);
  assert.strictEqual(await dbService.followAccount(), false);
  assert.deepStrictEqual(gone, [], 'эпоха та же — сокеты не трогаем');
  // Скрипт сброса: пароль другой, эпоха выросла, окно старой куки закрыто
  await db.run("UPDATE settings SET value = 'h2' WHERE key = 'admin_pass'");
  await db.run("UPDATE settings SET value = '2' WHERE key = 'accounts_epoch'");
  await db.run("UPDATE settings SET value = '0' WHERE key = 'legacy_session_until'");
  assert.strictEqual(await dbService.followAccount(), true);
  assert.deepStrictEqual(gone.sort(), ['dead', 'old-cookie']);
  assert.strictEqual(dbService.legacyUntil, 0);
  // Сброс пароля человека: admin_pass тот же, растёт только эпоха — лимит попыток всё равно забывается
  await db.run("UPDATE settings SET value = '2b' WHERE key = 'accounts_epoch'");
  assert.strictEqual(await dbService.followAccount(), true);
  assert.strictEqual(await dbService.followAccount(), false);
  // Окно открыто — сокет со старой кукой остаётся, даже если эпоха сдвинулась
  gone.length = 0;
  await db.run("UPDATE settings SET value = ? WHERE key = 'legacy_session_until'", [String(Date.now() + 1e6)]);
  await db.run("UPDATE settings SET value = '3' WHERE key = 'accounts_epoch'");
  await dbService.followAccount();
  assert.deepStrictEqual(gone.sort(), ['dead']);
});

test('база не открылась: причина различается по ошибке, а не по виду страницы', () => {
  const { diagnose } = require('../src/utils/dbDown.js');
  const of = (code, free) => diagnose(Object.assign(new Error('x'), { code }), free);
  assert.strictEqual(of('SQLITE_NOTADB'), 'damaged');
  assert.strictEqual(of('SQLITE_CORRUPT'), 'damaged');
  assert.strictEqual(of('SQLITE_FULL'), 'full');
  assert.strictEqual(of('ENOSPC'), 'full');
  assert.strictEqual(of('SQLITE_CANTOPEN'), 'denied');
  assert.strictEqual(of('SQLITE_READONLY'), 'denied');
  assert.strictEqual(of('EACCES'), 'denied');
  assert.strictEqual(of('EROFS'), 'denied');
  // SQLite при нехватке места говорит и «не открыть»: смотрим на свободное место
  assert.strictEqual(of('SQLITE_CANTOPEN', 4096), 'full');
  assert.strictEqual(of('SQLITE_IOERR', 4096), 'full');
  assert.strictEqual(of('SQLITE_IOERR'), 'other');
  assert.strictEqual(of('SQLITE_BUSY'), 'other');
  assert.strictEqual(diagnose(new Error('нет кода')), 'other');
});

test('база не открылась: настоящий сервер с повреждённой базой и с папкой без записи показывает страницу и не трогает файл', async (t) => {
  const fs = require('fs');
  const path = require('path');
  const crypto = require('crypto');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

  // Через время — что осталось в работе: таймеров быть не должно
  const probeDir = tempLibrary(t);
  const probe = path.join(probeDir, 'probe.js');
  // setImmediate: пока срабатывает сам этот таймер, он тоже числится в работе
  fs.writeFileSync(probe, "setTimeout(() => setImmediate(() => console.error('RESOURCES ' + process.getActiveResourcesInfo().join(','))), 2500);\n");
  fs.chmodSync(probeDir, 0o755);

  const goodDb = async (file) => {
    const db = await open({ filename: file, driver: sqlite3.Database });
    await db.exec("PRAGMA journal_mode = WAL; CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); INSERT INTO settings VALUES ('admin_user', 'owner');");
    for (let i = 0; i < 400; i++) await db.run('INSERT INTO games VALUES (?, ?)', [`game${i}`, 'x'.repeat(200)]);
    await db.close();
  };
  const scenarios = {
    // Вместо базы — мусор, как после неудачного копирования
    garbage: { kind: 'damaged', make: (dir) => fs.writeFileSync(path.join(dir, 'library.db'), crypto.randomBytes(64 * 1024)) },
    // Заголовок цел, страницы — нет: такая база открывается и падает позже
    pages: {
      kind: 'damaged',
      make: async (dir) => {
        const file = path.join(dir, 'library.db');
        await goodDb(file);
        const fd = fs.openSync(file, 'r+');
        fs.writeSync(fd, crypto.randomBytes(fs.fstatSync(fd).size - 4096), 0, undefined, 4096);
        fs.closeSync(fd);
      },
    },
    // Папка только для чтения: новой базы не завести
    readonlyEmpty: { kind: 'denied', make: () => {}, lock: true },
    // И рядом с готовой базой не завести журнал
    readonlyWithDb: { kind: 'denied', make: (dir) => goodDb(path.join(dir, 'library.db')), lock: true },
  };
  for (const [name, sc] of Object.entries(scenarios)) {
    await t.test(name, async (t) => {
      const games = tempLibrary(t);
      await sc.make(games);
      giveToPlainUser(games);
      if (sc.lock) fs.chmodSync(games, 0o555);
      const file = path.join(games, 'library.db');
      const had = fs.existsSync(file);
      const state = () => ({ sum: hash(file), mtime: fs.statSync(file).mtimeMs, ...(name === 'pages' ? {} : { mode: fs.statSync(file).mode }) });
      const before = had ? state() : null;
      const server = await startRealServer(t, games, { preload: probe });

      const open503 = await nativeFetch(`${server.url}/`, { headers: { 'Accept-Language': 'ru-RU,ru;q=0.9' } });
      assert.strictEqual(open503.status, 503);
      const html = await open503.text();
      assert.match(html, /База библиотеки не открылась/);
      assert.match(html, /docker logs/);
      assert.match(html, sc.kind === 'damaged' ? /Не удаляйте его/ : /GAMES_HOST_DIR/);
      // Ни полного пути, ни текста ошибки: только код
      assert.ok(!html.includes(games), html);
      assert.ok(!html.includes(process.cwd()) && !html.includes('/games'), html);

      assert.match(await (await nativeFetch(`${server.url}/any/page`, { headers: { 'Accept-Language': 'de' } })).text(), /hat sich nicht geöffnet/);
      assert.match(await (await nativeFetch(`${server.url}/`, { headers: { 'Accept-Language': 'fr' } })).text(), /did not open/);

      // API — 503 с JSON, и проверка здоровья из docker-compose.yml видит ответ «не ок»
      const api = await nativeFetch(`${server.url}/api/setup/status`);
      assert.strictEqual(api.status, 503);
      assert.strictEqual(api.ok, false);
      const body = await api.json();
      assert.strictEqual(body.reason, sc.kind);
      assert.ok(!JSON.stringify(body).includes(games));
      assert.strictEqual((await postJson(`${server.url}/api/login`, { username: 'a', password: 'b' })).status, 503);

      // В журнале — настоящая ошибка, а служб нет
      assert.match(server.log, /\[DB\] База не открылась/);
      assert.match(server.log, /SQLITE_/);
      for (let i = 0; i < 40 && !server.log.includes('RESOURCES'); i++) await new Promise((r) => setTimeout(r, 200));
      const resources = server.log.split('RESOURCES ')[1]?.split('\n')[0];
      assert.ok(resources, server.log);
      assert.ok(!resources.includes('Timeout'), resources);
      assert.ok(!/Сервер запущен|Наблюдение за/.test(server.log), server.log);

      // Файл на месте и тот же; база не переименована и журналов не осталось. У базы с целым заголовком права 600
      // ставятся как при обычном старте: первая ошибка в ней случается позже, содержимое при этом то же
      if (had) {
        assert.deepStrictEqual(state(), before);
        // База с целым заголовком открылась: рядом пустые файлы журнала открытого соединения, записей в них нет
        const beside = fs.readdirSync(games).filter((f) => f.includes('library') || f.includes('corrupt')).sort();
        assert.deepStrictEqual(beside, name === 'pages' ? ['library.db', 'library.db-shm', 'library.db-wal'] : ['library.db']);
        if (name === 'pages') assert.strictEqual(fs.statSync(`${file}-wal`).size, 0);
      } else {
        assert.deepStrictEqual(fs.readdirSync(games).filter((f) => f.includes('library')), []);
      }

      // docker stop не ждёт 10 секунд
      const stopped = new Promise((resolve) => server.child.on('exit', resolve));
      server.child.kill('SIGTERM');
      assert.strictEqual(await stopped, 0);
    });
  }
});

test('отчёт о проблеме: очистка строк убирает ключи, куки, пароли, адреса со входом, пути и названия игр', () => {
  const { redactLine, namesRule } = require('../src/services/problemReport.js');
  // Имена того же вида, что настоящие папки игр: с пробелами, версией, скобками, подчёркиваниями, японские
  const ids = ['Dark_Forest_Quest_v1.2.3', 'Sister Of Mine [Full]', 'Moon-Lit Tale (Full)', '魔法少女の冒険', 'Ib', 'A_Very_Long_Name_Of_Game_Ver.2.10_English_Edition'];
  const titles = ['Dark Forest Quest', 'Лунная сказка', 'Ember & Frost'];
  const cases = [
    // [строка, что не должно остаться]
    ['[Telegram] getUpdates failed 123456789:AAEhBOweik6ad9r_QXMENQjcrGbqwyrPVB', ['AAEhBOweik6', '123456789']],
    // Игры, которой уже нет ни в базе, ни в корзине: имя в строке держится только на месте после тега
    ['[Steam] Gone_Game_v1: сайт не ответил', ['Gone_Game']],
    ['[Узнавание по файлам] Gone Game v1: нет файлов', ['Gone Game']],
    ['[Queue] Ошибка для Gone Game v1: нет ответа', ['Gone Game']],
    ['[Telegram] GET https://api.telegram.org/bot123456789:AAEhBOweik6ad9r_QXMENQjcrGbqwyrPVB/getMe 401', ['AAEhBOweik6', 'getMe']],
    ['[Steam] cookie: user_id=123456%2Cabcdef0123456789abcdef; sess=deadbeefdeadbeefdeadbeef; csrf=qwertyuiop', ['abcdef0123456789', 'deadbeef', 'qwertyuiop']],
    ['[Steam] отказ: user_id=123456%2Cabcdef0123456789; sess=deadbeefdead', ['abcdef0123456789', 'deadbeefdead']],
    ["headers: { Cookie: 'member_id=1; pass_hash=0123456789abcdef0123456789abcdef; extra=abc' }", ['0123456789abcdef', 'extra=abc']],
    ['wordpress_logged_in_0a1b2c=user%7C1700000000%7Cabcdefgh', ['user%7C', 'abcdefgh']],
    ['Authorization: Bearer abc.def.ghi', ['abc.def.ghi']],
    ['[ScraperAPI] https://api.scraperapi.com/?api_key=0123456789abcdef&url=https%3A%2F%2Fexample.com%2Fgame%2F1%2F', ['0123456789abcdef', 'game%2F1']],
    ['[Перевод] DeepL ключ 1a2b3c4d-1111-2222-3333-444455556666:fx не принят', ['1a2b3c4d']],
    ['password=hunter2 passwd: letmein1 "password":"qwerty12" пароль: секретный', ['hunter2', 'letmein1', 'qwerty12', 'секретный']],
    ['[Копия] redis://admin:s3cret@10.0.0.5:6379/0 и https://bob:pa55@seedbox.example.com/files/x', ['s3cret', 'pa55', 'bob', 'admin', '10.0.0.5']],
    ['подключение bob:hunter2@seedbox.example.com', ['hunter2']],
    ['[Seedbox] enc1:QUJDREVGR0hJ=', ['QUJDREVGR0hJ']],
    ['[Upload] почта owner@example.com не подошла', ['owner@example.com']],
    ["Error: ENOENT: no such file or directory, open '/home/bob/games/Dark Forest/www/index.html'", ['bob', 'Dark Forest']],
    ['Error: EACCES: permission denied, mkdir /Users/alice/Library/Mimikin Games', ['alice', 'Mimikin Games']],
    ['ошибка в C:\\Users\\Carol\\Documents\\My Games\\x.txt', ['Carol', 'My Games']],
    ['[Галерея] /games/Dark Forest Quest/www/img/pictures/a.png не читается', ['Dark Forest', 'a.png']],
    ['[Полка] обложка (/Some%20Game/cover.png)', ['Some%20Game']],
    ['[Upload] Unknown Archive v1.0.zip: нет места', ['Unknown Archive']],
    ['[Входящие] Another Unknown Game.part1.rar нет прав', ['Another Unknown']],
    ['[Галерея] Unlisted_Game_Folder: диалоги не собрались: oops', ['Unlisted_Game']],
    ['[Подборки] Моя подборка: сайт не ответил', ['Моя подборка']],
    ['[Saves] Папка сейвов «Old Name» подходит нескольким играм', ['Old Name']],
    ['ゲームのタイトル 異世界 한국어 게임', ['ゲーム', '異世界', '한국어']],
    ['запрос /api/games/%E3%81%82%E3%81%84/cover', ['%E3%81']],
    ...ids.map((id) => [`[Реплики] ${id}: индекс не собран`, [id]]),
    ...ids.map((id) => [`запрос к игре ${id} не прошёл`, [id]]),
    ...titles.map((title) => [`нашли ${title} в библиотеке`, [title]]),
    ['нашли dark_forest_quest и DARK FOREST QUEST', ['dark_forest', 'DARK FOREST']],
    ['игра Dark%20Forest%20Quest открыта', ['Dark%20Forest']],
  ];
  const texts = cases.map(([line]) => line);
  const names = namesRule([...ids, ...titles], texts);
  const secrets = ['exact-secret-value-1'];
  for (const [line, gone] of cases) {
    const clean = redactLine(line, { secrets, names });
    for (const piece of gone) assert.ok(!clean.includes(piece), `«${piece}» осталось в: ${clean}`);
  }
  assert.ok(!redactLine('ключ exact-secret-value-1 в тексте', { secrets, names }).includes('exact-secret-value-1'));

  // И польза осталась: тег, код ошибки, файл программы, адрес сайта
  const keep = (line, ...parts) => { const clean = redactLine(line, { secrets, names }); for (const p of parts) assert.ok(clean.includes(p), `нет «${p}» в: ${clean}`); };
  keep('[Redis] Ошибка: connect ECONNREFUSED 172.18.0.3:6379', '[Redis]', 'ECONNREFUSED');
  keep(`TypeError: x is not a function\n    at run (${require('path').resolve(API, 'src/services/gallery.js')}:10:5)`, 'TypeError', '<app>/api/src/services/gallery.js:10:5');
  keep('[ScraperAPI] Cloudflare не пропустил: ответ 500', 'Cloudflare не пропустил', 'ответ 500');
  keep('[Галерея] сверка с облаком: fetch failed', 'сверка с облаком', 'fetch failed');
  keep('[Telegram] Не ответил (https://api.telegram.org/x) — продолжим', 'https://api.telegram.org/');
  keep('[Реплики] Ib: индекс', '[Реплики]', 'индекс');
});

test('отчёт о проблеме: очистка строк убирает ключи, куки, пароли, адреса со входом, пути и названия игр; мягкая очистка «Журнала» на тех же строках убирает секреты, а названия, пути и кавычки оставляет', () => {
  const { redactLine, namesRule } = require('../src/services/problemReport.js');
  // Имена того же вида, что настоящие папки игр: с пробелами, версией, скобками, подчёркиваниями, японские
  const ids = ['Dark_Forest_Quest_v1.2.3', 'Sister Of Mine [v1.2]', 'Moon-Lit Tale (Full)', '魔法少女の冒険', 'Ib', 'A_Very_Long_Name_Of_Game_Ver.2.10_English_Edition'];
  const titles = ['Dark Forest Quest', 'Лунная сказка', 'Ember & Frost'];
  const cases = [
    // [строка, что не должно остаться, что из этого оставляет мягкая очистка вкладки «Журнал»: true — всё, список — эти куски]
    ['[Telegram] getUpdates failed 123456789:AAEhBOweik6ad9r_QXMENQjcrGbqwyrPVBk', ['AAEhBOweik6', '123456789']],
    // Игры, которой уже нет ни в базе, ни в корзине: имя в строке держится только на месте после тега
    ['[itch.io] Gone_Game_v1: сайт не ответил', ['Gone_Game'], true],
    ['[Узнавание по файлам] Gone Game v1: нет файлов', ['Gone Game'], true],
    ['[Queue] Ошибка для Gone Game v1: нет ответа', ['Gone Game'], true],
    ['[Telegram] GET https://api.telegram.org/bot123456789:AAEhBOweik6ad9r_QXMENQjcrGbqwyrPVBk/getMe 401', ['AAEhBOweik6', 'getMe'], ['getMe', 'https://api.telegram.org/']],
    ['[itch.io] cookie: session_id=123456%2Cabcdef0123456789abcdef; auth=deadbeefdeadbeefdeadbeef; csrf=qwertyuiop', ['abcdef0123456789', 'deadbeef', 'qwertyuiop']],
    ['[itch.io] отказ: session_id=123456%2Cabcdef0123456789; auth_token=deadbeefdead', ['abcdef0123456789', 'deadbeefdead']],
    ["headers: { Cookie: 'ipb_member_id=1; ipb_pass_hash=0123456789abcdef0123456789abcdef; igneous=abc' }", ['0123456789abcdef', 'igneous=abc']],
    ['wordpress_logged_in_0a1b2c=user%7C1700000000%7Cabcdefgh', ['user%7C', 'abcdefgh']],
    ['Authorization: Bearer abc.def.ghi', ['abc.def.ghi']],
    ['[ScraperAPI] https://api.scraperapi.com/?api_key=0123456789abcdef&url=https%3A%2F%2Fmoon-studio.itch.io%2Fgame.1%2F', ['0123456789abcdef', 'game.1']],
    ['[Перевод] DeepL ключ 1a2b3c4d-1111-2222-3333-444455556666:fx не принят', ['1a2b3c4d']],
    ['password=hunter2 passwd: letmein1 "password":"qwerty12" пароль: секретный', ['hunter2', 'letmein1', 'qwerty12', 'секретный']],
    ['[Копия] redis://admin:s3cret@10.0.0.5:6379/0 и https://bob:pa55@seedbox.example.com/files/x', ['s3cret', 'pa55', 'bob', 'admin', '10.0.0.5'], ['10.0.0.5:6379', 'seedbox.example.com/files/x']],
    ['подключение bob:hunter2@seedbox.example.com', ['hunter2']],
    ['[Seedbox] enc1:QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=', ['QUJDREVGR0hJ']],
    ['[Upload] почта owner@example.com не подошла', ['owner@example.com'], true],
    ["Error: ENOENT: no such file or directory, open '/home/bob/games/Dark Forest/www/index.html'", ['bob', 'Dark Forest'], true],
    ['Error: EACCES: permission denied, mkdir /Users/alice/Library/Mimikin Games', ['alice', 'Mimikin Games'], true],
    ['ошибка в C:\\Users\\Carol\\Documents\\My Games\\x.txt', ['Carol', 'My Games'], true],
    ['[Галерея] /games/Dark Forest Quest/www/img/pictures/a.png не читается', ['Dark Forest', 'a.png'], true],
    ['[Полка] обложка (/Some%20Game/cover.png)', ['Some%20Game'], true],
    ['[Upload] Unknown Archive v1.0.zip: нет места', ['Unknown Archive'], true],
    ['[Входящие] Another Unknown Game.part1.rar нет прав', ['Another Unknown'], true],
    ['[Галерея] Unlisted_Game_Folder: диалоги не собрались: oops', ['Unlisted_Game'], true],
    ['[Подборки] Моя подборка: сайт не ответил', ['Моя подборка'], true],
    ['[Saves] Папка сейвов «Old Name» подходит нескольким играм', ['Old Name'], true],
    ['ゲームのタイトル 異世界 한국어 게임', ['ゲーム', '異世界', '한국어'], true],
    ['запрос /api/games/%E3%81%82%E3%81%84/cover', ['%E3%81'], true],
    ...ids.map((id) => [`[Реплики] ${id}: индекс не собран`, [id], true]),
    ...ids.map((id) => [`запрос к игре ${id} не прошёл`, [id], true]),
    ...titles.map((title) => [`нашли ${title} в библиотеке`, [title], true]),
    ['нашли dark_forest_quest и DARK FOREST QUEST', ['dark_forest', 'DARK FOREST'], true],
    ['игра Dark%20Forest%20Quest открыта', ['Dark%20Forest'], true],
  ];
  const texts = cases.map(([line]) => line);
  const names = namesRule([...ids, ...titles], texts);
  const secrets = ['exact-secret-value-1'];
  for (const [line, gone] of cases) {
    const clean = redactLine(line, { secrets, names });
    for (const piece of gone) assert.ok(!clean.includes(piece), `«${piece}» осталось в: ${clean}`);
  }
  assert.ok(!redactLine('ключ exact-secret-value-1 в тексте', { secrets, names }).includes('exact-secret-value-1'));

  // Вкладка «Журнал» — те же строки мягкой очисткой: секреты уходят так же, названия игр, пути и текст в кавычках остаются
  const soft = (line) => redactLine(line, { secrets, names, soft: true });
  for (const [line, gone, softKeeps] of cases) {
    const clean = soft(line);
    const kept = softKeeps === true ? gone : softKeeps || [];
    for (const piece of kept) assert.ok(clean.includes(piece), `мягкая очистка убрала «${piece}»: ${clean}`);
    for (const piece of gone.filter((g) => !kept.some((k) => k.includes(g)))) assert.ok(!clean.includes(piece), `мягкая очистка оставила «${piece}»: ${clean}`);
  }
  assert.ok(!soft('ключ exact-secret-value-1 в тексте').includes('exact-secret-value-1'));
  // Метка и имя после неё — как в журнале; длинное имя папки игры — не ключ, а случайные длинные слова — ключ
  assert.strictEqual(soft('[Галерея] Granite_Peak: диалоги не собрались'),
    '[Галерея] Granite_Peak: диалоги не собрались');
  assert.strictEqual(soft('[Реплики] Rain_BrookBrass_Road_v1: «индекс» не собран'), '[Реплики] Rain_BrookBrass_Road_v1: «индекс» не собран');
  for (const [line, piece] of [['ключ sk-abcdef0123456789ABCDEFxyz не принят', 'abcdef0123456789'], ['ответ AAEhBOweikQXMENQjcrGbqwy_PVBkabcZZ', 'QXMENQjcrGbqwy'], ['сеанс 0f1e2d3c4b5a69788796a5b4c3d2e1f0 закрыт', '0f1e2d3c4b5a'],
    ['sessionId=abc123 и sid: zzz999', 'abc123'], ['sessionId=abc123 и sid: zzz999', 'zzz999'], ['"token": "tok-12345"', 'tok-12345'], ['[Seedbox] значение enc1:QUJDREVGR0hJSktM', 'QUJDREVG'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.fakesignature0 принят', 'eyJhbGci']]) {
    assert.ok(!soft(line).includes(piece), `мягкая очистка оставила «${piece}»: ${soft(line)}`);
  }

  // И польза осталась: тег, код ошибки, файл программы, адрес сайта
  const keep = (line, ...parts) => { const clean = redactLine(line, { secrets, names }); for (const p of parts) assert.ok(clean.includes(p), `нет «${p}» в: ${clean}`); };
  keep('[Redis] Ошибка: connect ECONNREFUSED 172.18.0.3:6379', '[Redis]', 'ECONNREFUSED');
  keep(`TypeError: x is not a function\n    at run (${require('path').resolve(API, 'src/services/gallery.js')}:10:5)`, 'TypeError', '<app>/api/src/services/gallery.js:10:5');
  keep('[Галерея] сверка с облаком: fetch failed', 'сверка с облаком', 'fetch failed');
  keep('[Реплики] Ib: индекс', '[Реплики]', 'индекс');
});

test('отчёт о проблеме: журнал ограничен, console работает как раньше и обёртка ничего не ломает', () => {
  const serverLog = require('../src/utils/serverLog.js');
  const { MAX_LINES, MAX_CHARS } = serverLog;
  serverLog.capture();
  const wrapped = console.warn;
  serverLog.capture();
  assert.strictEqual(console.warn, wrapped, 'второй раз не оборачиваем');
  const start = serverLog.recent().total;
  // Подмена в тесте поверх обёртки и возврат — как в http.test.js
  const seen = [];
  const inner = console.error;
  console.error = (...a) => { seen.push(a); };
  console.error('подмена');
  console.error = inner;
  assert.deepStrictEqual(seen, [['подмена']]);
  assert.strictEqual(serverLog.recent().total, start, 'подмена журнал не трогает');
  // .catch(console.warn) зовёт метод без this. Сквозь обёртку доходит до настоящей консоли — её заглушаем на время
  const out = process.stderr.write;
  process.stderr.write = () => true;
  try {
    const bare = console.warn;
    bare('[Тест] без this', { a: 1 });
    const huge = 'x'.repeat(MAX_CHARS * 5);
    console.error('длинная', huge);
    for (let i = 0; i < MAX_LINES + 50; i++) console.warn(`[Тест] строка ${i}`);
    // Объект, который пишет в консоль из своего inspect, не зацикливает журнал
    console.warn({ [require('util').inspect.custom]: () => { console.warn('изнутри'); return 'снаружи'; } });
  } finally {
    process.stderr.write = out;
  }
  const { lines, total } = serverLog.recent();
  assert.strictEqual(lines.length, MAX_LINES);
  assert.ok(total >= start + MAX_LINES + 50);
  assert.ok(lines.every((l) => l.text.length <= MAX_CHARS));
  assert.ok(lines.slice(-3).some((l) => /снаружи/.test(l.text)), 'запись о самом вызове на месте');
  serverLog.remember('warn', ['x'.repeat(MAX_CHARS + 10)]);
  assert.strictEqual(serverLog.recent().lines.at(-1).cut, true);
});

test('отчёт о проблеме: настоящий сервер отдаёт его только со входом, и в нём нет ключей, куки и настоящих папок игр', async (t) => {
  const fs = require('fs');
  const path = require('path');
  const games = tempLibrary(t);
  const ids = ['Dark_Forest_Quest_v1.2.3', 'Sister Of Mine [v1.2]', '魔法少女の冒険', 'Ember Frost'];
  for (const id of ids) {
    fs.mkdirSync(path.join(games, id, 'www', 'data'), { recursive: true });
    fs.writeFileSync(path.join(games, id, 'index.html'), '<html></html>');
  }
  const telegram = '123456789:AAEhBOweik6ad9r_QXMENQjcrGbqwyrPVBk';
  const jar = 'session_id=123456%2Cabcdef0123456789abcdef; auth=deadbeefdeadbeefdeadbeef';
  const scraper = 'abcd1234efgh5678ijkl';
  const lines = [
    ...ids.flatMap((id) => [`[Реплики] ${id}: индекс не собран`, `[Перевод] ошибка в игре ${id}, повтор`, `ENOENT: open '${games}/${id}/www/data/Map001.json'`]),
    `[Telegram] GET https://api.telegram.org/bot${telegram}/getMe`,
    `[itch.io] запрос, cookie: ${jar}`,
    `[ScraperAPI] https://api.scraperapi.com/?api_key=${scraper}&url=x`,
    'password=hunter2',
    'https://bob:pa55word@example.com/x',
    '/home/bob/Mimikin/api/server.js',
  ];
  // Строки попадают в журнал через настоящий console.warn и console.error запущенного сервера
  const preloadDir = tempLibrary(t);
  const preload = path.join(preloadDir, 'feed.js');
  fs.writeFileSync(preload, `process.on('SIGUSR2', () => { for (const l of ${JSON.stringify(lines)}) { console.warn(l); console.error(l); } });\n`);
  fs.chmodSync(preloadDir, 0o755);
  giveToPlainUser(games);
  const server = await startRealServer(t, games, { preload, env: { TELEGRAM_BOT_TOKEN: telegram, SCRAPER_API_KEY: scraper } });

  const url = `${server.url}/api/settings/problem-report`;
  assert.strictEqual((await nativeFetch(url)).status, 401, 'без входа не отдаём');
  await postJson(`${server.url}/api/setup/init`, { username: 'report_owner', password: 'pass-1234' });
  const cookie = sessionCookie(await postJson(`${server.url}/api/login`, { username: 'report_owner', password: 'pass-1234' }));
  server.child.kill('SIGUSR2');
  for (let i = 0; i < 40 && !server.log.includes('/home/bob'); i++) await new Promise((r) => setTimeout(r, 100));

  const res = await nativeFetch(url, { headers: { Cookie: cookie, 'User-Agent': 'TestBrowser/1.0' } });
  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.ok(data.lines.length >= lines.length * 2, JSON.stringify(data.lines.length));
  // Весь ответ целиком — и строки для чтения, и текст отчёта
  const everything = JSON.stringify(data);
  for (const piece of [...ids, 'Dark_Forest', 'Sister Of Mine', '魔法', telegram, 'AAEhBOweik6', 'abcdef0123456789', 'deadbeef', scraper, 'hunter2', 'pa55word', 'bob', games, 'report_owner', 'Map001']) {
    assert.ok(!everything.includes(piece), `«${piece}» в ответе: ${data.report.slice(0, 3000)}`);
  }
  // Что нужно для разбора — на месте
  const { version } = require('../package.json');
  for (const part of [`Version: ${version}`, 'OS: ', `Architecture: ${process.arch}`, 'CPUs: ', 'Memory: ', 'Free disk: ', 'Docker: ', 'Optional services found: ', 'Telegram', 'Browser: TestBrowser/1.0', 'Recent warnings and errors', '[Реплики]', 'WARN', 'ERROR']) {
    assert.ok(data.report.includes(part), `нет «${part}» в отчёте: ${data.report.slice(0, 2000)}`);
  }
  assert.ok(data.report.length < 40000);
});

test('игры на адресе библиотеки (GAME_ISOLATION=off): library.db и сейвы не отдаются, ни прямо, ни через «..»; игра и обложки из _media — как раньше', async (t) => {
  const fs = require('fs');
  const path = require('path');
  const games = tempLibrary(t);
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  fs.mkdirSync(path.join(games, 'Game', 'www'), { recursive: true });
  fs.writeFileSync(path.join(games, 'Game', 'www', 'index.html'), '<!doctype html><title>Mine</title><body></body>');
  fs.writeFileSync(path.join(games, 'Game', 'cover.png'), PNG);
  fs.mkdirSync(path.join(games, '_media', 'Game'), { recursive: true });
  fs.writeFileSync(path.join(games, '_media', 'Game', 'cover-1.png'), PNG);
  fs.mkdirSync(path.join(games, '_saves', 'Game'), { recursive: true });
  fs.writeFileSync(path.join(games, '_saves', 'Game', 'shot.png'), PNG);
  fs.writeFileSync(path.join(games, '_saves', 'Game', 'file1.rpgsave'), 'SAVE-SECRET');
  giveToPlainUser(games);
  const server = await startRealServer(t, games);
  assert.strictEqual((await postJson(`${server.url}/api/setup/init`, { username: 'owner', password: 'old-pass-1' })).status, 200);
  const cookie = sessionCookie(await postJson(`${server.url}/api/login`, { username: 'owner', password: 'old-pass-1' }));
  // Запрос с путём как есть: fetch схлопнул бы «..» ещё до отправки
  const raw = (urlPath) => new Promise((resolve, reject) => {
    require('http').get({ host: '127.0.0.1', port: server.port, path: urlPath, headers: { Cookie: cookie } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });

  const page = await raw('/Game/www/index.html');
  assert.strictEqual(page.status, 200);
  assert.ok(page.body.toString().includes('<title>Mine</title>'), 'страница игры отдаётся');
  assert.ok(page.body.toString().includes('window.__RPG'), 'и получает окружение библиотеки');
  assert.deepStrictEqual((await raw('/Game/cover.png')).body, PNG, 'картинка из папки игры');
  assert.deepStrictEqual((await raw('/_media/Game/cover-1.png')).body, PNG, 'обложка из _media');

  for (const p of ['/library.db', '/library.db-wal', '/Game/../library.db', '/Game/%2e%2e/library.db', '/_media/../library.db', '/_saves/Game/file1.rpgsave', '/Game/../_saves/Game/file1.rpgsave', '/_saves/Game/shot.png', '/Game/../_saves/Game/shot.png', '/_media/../_saves/Game/shot.png']) {
    const res = await raw(p);
    assert.ok(!res.body.toString('latin1').includes('SQLite format 3'), `${p}: база`);
    assert.ok(!res.body.toString().includes('SAVE-SECRET'), `${p}: сейв`);
    assert.ok(!res.body.equals(PNG), `${p}: снимок сейва`);
    assert.ok([302, 403, 404].includes(res.status), `${p}: ${res.status}`);
  }
});

test('игры на адресе библиотеки (GAME_ISOLATION=off): проигрыватели Spine и Live2D из игры не запускаются — рамки на адресе библиотеки нет', async (t) => {
  const fs = require('fs');
  const path = require('path');
  const games = tempLibrary(t);
  // В игре есть и pixi, и pixi-spine (заглушки с приметами): с изоляцией рамка бы открылась
  const files = {
    'www/index.html': '<!doctype html><title>Mine</title><body></body>',
    'www/img/.keep': '',
    'www/js/main.js': 'const scriptUrls = ["js/libs/pixi.js", "js/plugins.js"];',
    'www/js/libs/pixi.js': 'var PIXI = {};',
    'www/js/libs/pixi-spine.js': 'var pixi_spine; function detectSpineVersion() {} var VER38 = 38; function SkeletonJson() {}',
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(games, 'Game', rel)), { recursive: true });
    fs.writeFileSync(path.join(games, 'Game', rel), text);
  }
  giveToPlainUser(games);
  const server = await startRealServer(t, games);
  assert.strictEqual((await postJson(`${server.url}/api/setup/init`, { username: 'owner', password: 'old-pass-1' })).status, 200);
  const cookie = sessionCookie(await postJson(`${server.url}/api/login`, { username: 'owner', password: 'old-pass-1' }));
  const get = (p) => nativeFetch(`${server.url}${p}`, { headers: { Cookie: cookie } });
  const rig = await get('/api/gallery/Game/rig-frame');
  assert.strictEqual(rig.status, 200);
  assert.deepStrictEqual(await rig.json(), { mode: 'page', runtime: null, why: 'isolation' }, 'ни адреса страницы, ни файлов игры для рамки');
  // Страницу рамки адрес библиотеки не отдаёт: код игры в ней получил бы вход библиотеки уже от открытой галереи
  const page = await get('/rig/spine.html');
  assert.ok(!(await page.text()).includes('/rig/spine.js'), `страница рамки на адресе библиотеки: ${page.status}`);
  assert.ok(!(await (await get('/rig/spine.js')).text()).includes('spineAtlasFile'), 'скрипт рамки на адресе библиотеки');
  // Live2D — так же: раньше ядро из папки игры исполнялось в странице библиотеки, теперь в этом режиме модель показывает только кадр
  assert.deepStrictEqual(await (await get('/api/gallery/Game/rig-frame?kind=live2d')).json(), { mode: 'page', runtime: null, why: 'isolation' });
  for (const f of ['/rig/live2d.html', '/rig/live2d.js', '/rig/rig.js']) assert.ok(!(await (await get(f)).text()).includes('rigKit'), `${f} на адресе библиотеки`);
  // Свои проигрыватели загружать можно, но окно скажет, что без отдельного адреса игр они не сыграют
  assert.strictEqual((await (await get('/api/rig-libs')).json()).isolated, false);
  assert.strictEqual((await get('/api/gallery/No_Such_Game_Zz/rig-frame')).status, 404);
});

test('учётные записи включены в программе: выключатель true, а маршруты /users отвечают владельцу', async (t) => {
  const games = tempLibrary(t);
  giveToPlainUser(games);
  assert.strictEqual(require('../src/utils/access.js').flags.accountsOn, true);
  const server = await startRealServer(t, games);
  assert.strictEqual((await postJson(`${server.url}/api/setup/init`, { username: 'owner', password: 'old-pass-1' })).status, 200);
  const owner = sessionCookie(await postJson(`${server.url}/api/login`, { username: 'owner', password: 'old-pass-1' }));
  const list = await nativeFetch(`${server.url}/api/users`, { headers: { Cookie: owner } });
  assert.strictEqual(list.status, 200);
  assert.deepStrictEqual((await list.json()).map((u) => [u.id, u.name, u.role, u.state]), [['owner', 'owner', 'owner', '']], 'людей нет — в списке один главный администратор');
});

test('игры на адресе библиотеки (GAME_ISOLATION=off): человеку страница называет его (who), владельцу нет', async (t) => {
  const fs = require('fs');
  const path = require('path');
  const games = tempLibrary(t);
  fs.mkdirSync(path.join(games, 'Game', 'www'), { recursive: true });
  fs.writeFileSync(path.join(games, 'Game', 'www', 'index.html'), '<!doctype html><title>Mine</title><body></body>');
  giveToPlainUser(games);
  const server = await startRealServer(t, games);
  assert.strictEqual((await postJson(`${server.url}/api/setup/init`, { username: 'owner', password: 'old-pass-1' })).status, 200);
  const owner = sessionCookie(await postJson(`${server.url}/api/login`, { username: 'owner', password: 'old-pass-1' }));
  // Человека заводит владелец, как в программе; временный пароль меняют при первом входе — страница игры нужна после него
  const made = await nativeFetch(`${server.url}/api/users`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner }, body: JSON.stringify({ name: 'Anna', password: 'temp-pass-1' }) });
  assert.strictEqual(made.status, 200);
  const { id } = await made.json();
  const anna = sessionCookie(await postJson(`${server.url}/api/login`, { username: 'Anna', password: 'temp-pass-1' }));
  assert.strictEqual((await nativeFetch(`${server.url}/api/account/password`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: anna }, body: JSON.stringify({ current: 'temp-pass-1', next: 'anna-pass-2' }) })).status, 200);
  const configOf = async (cookie) => {
    const html = await (await nativeFetch(`${server.url}/Game/www/index.html`, { headers: { Cookie: cookie } })).text();
    return JSON.parse(/window\.__RPG=(\{.*?\})<\/script>/.exec(html)[1]);
  };
  assert.strictEqual((await configOf(anna)).who, id);
  const ownerConfig = await configOf(owner);
  assert.ok(!('who' in ownerConfig));
  assert.strictEqual(ownerConfig.saves, '/api/saves');
});

test('личное: владельцу — те же объекты и тот же UPDATE games; человеку — его строка, пустые значения без неё, чужой shelfMatch убран', async (t) => {
  const db = await withPersonalDb(t);
  const personal = require('../src/services/personal.js');
  const owner = { id: 'owner', isOwner: true };
  const anna = { id: 'uanna', isOwner: false };
  const boris = { id: 'uboris', isOwner: false };
  await db.run("INSERT INTO games (id, rating, notes, lists, playtime) VALUES ('A', 5, 'owner note', '[\"X\"]', 600), ('B', 0, '', '[]', 0)");

  const games = [{ id: 'A', rating: 5, notes: 'owner note', lists: ['X'], playtime: 600, status: 'done', favorite: true, lastPlayed: 9, progress: { p: 1 }, shelfMatch: { id: 'Z' }, title: 'A' }];
  assert.strictEqual(await personal.overlay(games, owner), games, 'владельцу тот же список');
  assert.strictEqual(await personal.overlay(games, undefined), games, 'без человека — как владельцу');

  assert.strictEqual(await personal.write(anna, 'A', { rating: 2, notes: 'anna note', lists: '["Mine"]', favorite: 1 }), true);
  const [shown] = await personal.overlay(games, anna);
  assert.deepStrictEqual([shown.rating, shown.notes, shown.lists, shown.favorite, shown.status, shown.playtime, shown.lastPlayed, shown.progress, shown.shelfMatch, shown.title],
    [2, 'anna note', ['Mine'], true, '', 0, 0, null, null, 'A']);
  assert.deepStrictEqual((await personal.overlay(games, boris))[0].notes, '', 'у другого человека строки нет');
  // Строки таблицы games (подбор) — теми же столбцами
  const [raw] = await personal.overlay([{ id: 'A', rating: 5, notes: 'owner note', title: 'A' }], anna, { raw: true });
  assert.deepStrictEqual([raw.rating, raw.notes, raw.lists, raw.favorite, raw.title], [2, 'anna note', '["Mine"]', 1, 'A']);
  assert.deepStrictEqual(await db.get("SELECT rating, notes, lists, playtime FROM games WHERE id = 'A'"), { rating: 5, notes: 'owner note', lists: '["X"]', playtime: 600 }, 'строка владельца не тронута');

  // Повторная запись меняет только названные поля; неизвестное имя поля в SQL не попадает
  await personal.write(anna, 'A', { status: 'done', 'rating = 99, notes': 'x' });
  const mine = await db.get("SELECT rating, status, notes FROM user_games WHERE user_id = 'uanna' AND game_id = 'A'");
  assert.deepStrictEqual(mine, { rating: 2, status: 'done', notes: 'anna note' });
  assert.strictEqual(await personal.write(anna, 'A', {}), false);
  // Владелец: игра обновлена, чужая таблица пуста
  assert.strictEqual(await personal.write(owner, 'B', { rating: 4, status: 'playing' }), false);
  assert.deepStrictEqual(await db.get("SELECT rating, status FROM games WHERE id = 'B'"), { rating: 4, status: 'playing' });
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM user_games')).n, 1);
});

test('личное: время и прогресс человека — в его user_games; первая запись не раньше минуты игры, время только вперёд, строка владельца не меняется', async (t) => {
  const db = await withPersonalDb(t);
  const { notePlaytime, updateProgress, gameHooks } = require('../src/utils/saveprogress.js');
  const personStores = require('../src/utils/personStores.js');
  const { redisClient } = require('../src/utils/cache.js');
  t.mock.method(redisClient, 'del', async () => 1);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'person-progress-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  // Папка сейвов человека — во временной: настоящий SAVES_DIR тест не трогает
  t.mock.method(personStores, 'storesFor', () => ({ root: dir }));
  await db.run("INSERT INTO games (id, playtime) VALUES ('G', 0)");
  const anna = { id: 'u0123456789abcdef', isOwner: false };
  const mine = () => db.get("SELECT playtime, progress FROM user_games WHERE user_id = ? AND game_id = 'G'", [anna.id]);
  const owners = () => db.get("SELECT playtime, progress FROM games WHERE id = 'G'");

  // Строки ещё нет: меньше минуты игры не пишем (как у владельца — его UPDATE на пустом времени ничего не меняет)
  await notePlaytime('G', 59, anna);
  assert.strictEqual(await mine(), undefined);
  await notePlaytime('G', 60, anna);
  assert.strictEqual((await mine()).playtime, 60);
  await notePlaytime('G', 100, anna);
  assert.strictEqual((await mine()).playtime, 60, 'меньше минуты сверх записанного — не пишем');
  await notePlaytime('G', 30, anna);
  assert.strictEqual((await mine()).playtime, 60, 'назад — нет');
  await notePlaytime('G', 7200, anna);
  assert.strictEqual((await mine()).playtime, 7200);
  assert.deepStrictEqual(await owners(), { playtime: 0, progress: '' }, 'строка владельца не тронута');

  // Сейв в папке человека: время берётся из него, а меньший сейв позже время не откатывает
  const slot = (seconds) => JSON.stringify({ system: { _framesOnSave: seconds * 60 }, party: { _gold: 5 }, map: { _mapId: 0 }, actors: { _data: [] } });
  await fsp.mkdir(path.join(dir, 'G'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'G', 'MZ_file1.json'), slot(9000));
  await updateProgress('G', anna);
  assert.strictEqual((await mine()).playtime, 9000);
  assert.strictEqual(JSON.parse((await mine()).progress).playtime, 9000);
  await fsp.writeFile(path.join(dir, 'G', 'MZ_file1.json'), slot(500));
  await updateProgress('G', anna);
  assert.strictEqual((await mine()).playtime, 9000, 'откатили сейв — время игры остаётся наибольшим');
  assert.deepStrictEqual(await owners(), { playtime: 0, progress: '' }, 'и после сейва строка владельца не тронута');
  // Папки нет — ничего не пишем и не падаем
  await updateProgress('Нет такой', anna);
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM user_games WHERE game_id = 'Нет такой'")).n, 0);

  // Те же вызовы, что делает сервер игр после записи слота и момента: id человека доходит до его строки
  await db.run('DELETE FROM user_games');
  await fsp.writeFile(path.join(dir, 'G', 'MZ_file1.json'), slot(3000));
  gameHooks.onSaved('G', 'MZ_file1', anna.id);
  for (let i = 0; i < 40 && !(await mine()); i++) await new Promise((r) => setTimeout(r, 25));
  assert.strictEqual((await mine())?.playtime, 3000);
  gameHooks.onMarked('G', 6000, anna.id);
  for (let i = 0; i < 40 && (await mine()).playtime !== 6000; i++) await new Promise((r) => setTimeout(r, 25));
  assert.strictEqual((await mine()).playtime, 6000);
  assert.deepStrictEqual(await owners(), { playtime: 0, progress: '' });
});

test('личное: перенос при слиянии — у принимающей игры время складывается, подборки объединяются; progress только по просьбе; владельца не касается', async (t) => {
  const db = await withPersonalDb(t);
  const personal = require('../src/services/personal.js');
  await db.run("INSERT INTO games (id, rating, notes) VALUES ('drop', 3, 'owner'), ('keep', 0, '')");
  const put = (user, game, row) => db.run('INSERT INTO user_games (user_id, game_id, playtime, lastPlayed, rating, status, favorite, notes, lists, progress, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
    [user, game, row.playtime || 0, row.lastPlayed || 0, row.rating || 0, row.status || '', row.favorite || 0, row.notes || '', row.lists || '[]', row.progress || '']);
  await put('uanna', 'drop', { playtime: 100, lastPlayed: 5, rating: 4, notes: 'from drop', lists: '["A","B"]', progress: '{"map":1}' });
  await put('uanna', 'keep', { playtime: 50, lastPlayed: 9, notes: 'kept', lists: '["B","C"]' });
  await put('uboris', 'drop', { playtime: 30, status: 'done', favorite: 1, progress: '{"map":2}' });
  await db.run("INSERT INTO user_gallery_favorites VALUES ('uanna', 'drop', 'a.png'), ('uanna', 'drop', 'b.png'), ('uanna', 'keep', 'b.png')");
  await personal.carry('drop', 'keep');
  assert.deepStrictEqual(await db.all("SELECT game_id, file FROM user_gallery_favorites ORDER BY game_id, file"),
    [{ game_id: 'drop', file: 'b.png' }, { game_id: 'keep', file: 'a.png' }, { game_id: 'keep', file: 'b.png' }], 'избранные картинки человека переехали к keep, дубль остался');
  const rows = await db.all("SELECT user_id, game_id, playtime, lastPlayed, rating, status, favorite, notes, lists, progress FROM user_games ORDER BY user_id, game_id");
  assert.deepStrictEqual(rows, [
    { user_id: 'uanna', game_id: 'drop', playtime: 0, lastPlayed: 5, rating: 4, status: '', favorite: 0, notes: 'from drop', lists: '["A","B"]', progress: '{"map":1}' },
    { user_id: 'uanna', game_id: 'keep', playtime: 150, lastPlayed: 9, rating: 4, status: '', favorite: 0, notes: 'kept', lists: '["B","C","A"]', progress: '' },
    { user_id: 'uboris', game_id: 'drop', playtime: 0, lastPlayed: 0, rating: 0, status: 'done', favorite: 1, notes: '', lists: '[]', progress: '{"map":2}' },
    { user_id: 'uboris', game_id: 'keep', playtime: 30, lastPlayed: 0, rating: 0, status: 'done', favorite: 1, notes: '', lists: '[]', progress: '' },
  ], 'у drop остаётся всё, кроме времени (оно у keep); progress не перенесён');
  await put('uanna', 'drop2', { progress: '{"map":3}', playtime: 7 });
  await put('uboris', 'drop2', { progress: '{"map":4}' });
  await personal.carry('drop2', 'keep', { progress: new Set(['uanna']) });
  assert.strictEqual((await db.get("SELECT progress FROM user_games WHERE user_id = 'uanna' AND game_id = 'keep'")).progress, '{"map":3}', 'Set с id: progress только тем, кто в нём');
  assert.strictEqual((await db.get("SELECT progress FROM user_games WHERE user_id = 'uboris' AND game_id = 'keep'")).progress, '', 'остальным — нет');
  await put('uanna', 'drop3', { progress: '{"map":9}' });
  await personal.carry('drop3', 'keep', { progress: true });
  assert.strictEqual((await db.get("SELECT progress FROM user_games WHERE user_id = 'uanna' AND game_id = 'keep'")).progress, '{"map":3}', 'свой progress у принимающей не затирается');
  await personal.carry('keep', 'keep');
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM user_games WHERE game_id = 'keep'")).n, 2, 'сама в себя — не трогает');
  assert.deepStrictEqual(await db.get("SELECT rating, notes FROM games WHERE id = 'drop'"), { rating: 3, notes: 'owner' }, 'строки games перенос не касается');
});

test('имена: cleanName даёт NFC и обрезанные края, nameFits отвергает управляющие и невидимые форматирующие знаки, foldName сворачивает кириллицу', () => {
  const { cleanName, nameFits, foldName, NAME_MAX } = require('../src/utils/account.js');
  assert.strictEqual(cleanName('  И\u0306ван '), 'Йван');
  assert.strictEqual(cleanName(null), '');
  assert.strictEqual(cleanName({}), '');
  for (const name of ['Анна', 'Anna', 'Ёж', 'A', '名前', 'x'.repeat(NAME_MAX)]) assert.strictEqual(nameFits(name), true, name);
  const bad = ['', 'x'.repeat(NAME_MAX + 1), 'a\u0000b', 'a\u001fb', 'a\u007fb', 'a\u200bb', 'a\u200db', 'a\u200eb', '\u202eabc', 'a\u2066b', 'a\u00adb', '\ufeffabc'];
  for (const name of bad) assert.strictEqual(nameFits(name), false, JSON.stringify(name));
  assert.strictEqual(foldName('АННА'), foldName('анна'));
  assert.strictEqual(foldName('Ёж'), foldName('ёЖ'));
  assert.strictEqual(foldName('Й'), foldName('и\u0306'), 'без учёта способа записи');
  assert.notStrictEqual(foldName('Анна'), foldName('Аннa'), 'латинская «a» — другая буква: подмену глазами здесь не ловим');
});

test('имена: findAccount — точное имя главнее, потом без учёта регистра, неоднозначное — отказ; nameTaken видит владельца, людей и удалённых', async (t) => {
  const { findAccount, nameTaken } = require('../src/utils/account.js');
  const db = await resetDb(t);
  await db.exec("INSERT INTO users (id, name, pass_hash, must_change, created_at, state) VALUES ('u1', 'Олег', 'h1', 0, 1, ''), ('u2', 'олег', 'h2', 1, 2, ''), ('u3', 'Анна', 'h3', 0, 3, ''), ('u4', 'Борис', 'h4', 0, 4, 'removed')");
  await db.run("UPDATE settings SET value = 'Хозяин' WHERE key = 'admin_user'");

  const who = async (typed) => { const f = await findAccount(db, typed); return f?.owner ? 'owner' : f?.person?.id ?? null; };
  assert.strictEqual(await who('Олег'), 'u1');
  assert.strictEqual(await who('олег'), 'u2');
  assert.strictEqual(await who('ОЛЕГ'), null, 'двое подходят — никто');
  assert.strictEqual(await who(' Олег '), 'u1', 'края обрезаются');
  assert.strictEqual(await who('аННА'), 'u3');
  assert.strictEqual(await who('хозяин'), 'owner');
  assert.strictEqual(await who('ХОЗЯИН '), 'owner');
  assert.strictEqual(await who('Борис'), 'u4', 'удалённый находится: имя за ним, а вход скажет «закрыт»');
  assert.strictEqual(await who('Nobody'), null);
  assert.strictEqual(await who(undefined), null);
  assert.strictEqual(await who({ $ne: '' }), null);
  assert.strictEqual((await findAccount(db, 'анна')).person.state, '');

  assert.deepStrictEqual(await nameTaken(db, 'АННА'), { by: 'person', id: 'u3', state: '' });
  assert.strictEqual((await nameTaken(db, 'АННА', 'u3')), null, 'своё имя не занято');
  assert.deepStrictEqual(await nameTaken(db, 'борис'), { by: 'person', id: 'u4', state: 'removed' });
  assert.deepStrictEqual(await nameTaken(db, 'ХОЗЯИН'), { by: 'owner', id: 'owner', state: '' });
  assert.strictEqual(await nameTaken(db, 'Хозяин', 'owner'), null, 'владелец — своё имя');
  assert.strictEqual(await nameTaken(db, 'Новый'), null);
});

test('сброс пароля: удалённого нет в списке и целью не бывает, закрытый назван отдельно и остаётся закрытым', async (t) => {
  const { resetPassword, accountNamed } = require('../src/utils/account.js');
  const db = await resetDb(t);
  await db.exec("INSERT INTO users (id, name, pass_hash, must_change, created_at, state) VALUES ('ua', 'Анна', 'ha', 0, 1, 'locked'), ('ub', 'Борис', 'hb', 0, 1, ''), ('uc', 'Вера', 'hc', 0, 1, 'removed')");
  await assert.rejects(accountNamed(db, 'вера'), /no such account/, 'удалённый — как неизвестный');
  assert.deepStrictEqual((await accountNamed(db, 'анна')).person, { id: 'ua', name: 'Анна', state: 'locked' });
  assert.deepStrictEqual(await resetPassword(db, 'long-enough'), { login: 'owner', others: ['Анна', 'Борис'], locked: ['Анна'] });
  assert.deepStrictEqual(await resetPassword(db, 'temp-1234', 'АННА'), { login: 'Анна', others: ['Борис'], locked: ['Анна'] });
  assert.strictEqual((await db.get("SELECT state FROM users WHERE id = 'ua'")).state, 'locked', 'пароль сброшен, вход всё ещё закрыт');
  assert.strictEqual((await db.get("SELECT state FROM users WHERE id = 'uc'")).state, 'removed');
});

test('отчёт о проблеме: имена людей рядом входят в список скрываемых', async (t) => {
  const { knownNames } = require('../src/services/problemReport.js');
  const db = await resetDb(t);
  await db.exec("CREATE TABLE games (id TEXT, title TEXT); CREATE TABLE wishlist (ref TEXT, info TEXT)");
  await db.exec("INSERT INTO users (id, name, pass_hash) VALUES ('ua', 'Анна-Мария', 'h'), ('ub', 'Boris K', 'h')");
  const names = await knownNames(db);
  for (const name of ['owner', 'Анна-Мария', 'Boris K']) assert.ok(names.includes(name), name);
});

test('аватар: jpegSize читает кадр из заголовка и вне сканера, validJpeg принимает только настоящий JPEG разумного размера', () => {
  const { jpegSize } = require('../src/utils/jpegSize.js');
  const { validJpeg, MAX_BYTES } = require('../src/utils/avatars.js');
  const jpeg = (w, h, pad = 0) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]), Buffer.alloc(pad), Buffer.from([0xff, 0xd9])]);
  assert.deepStrictEqual(jpegSize(jpeg(300, 200)), { width: 300, height: 200 });
  assert.deepStrictEqual(jpegSize(Buffer.from('not a jpeg at all')), { width: 0, height: 0 });
  assert.strictEqual(validJpeg(jpeg(256, 256)), true);
  assert.strictEqual(validJpeg(jpeg(512, 512)), true);
  assert.strictEqual(validJpeg(jpeg(513, 10)), false);
  assert.strictEqual(validJpeg(jpeg(10, 513)), false);
  assert.strictEqual(validJpeg(jpeg(0, 0)), false);
  assert.strictEqual(validJpeg(jpeg(256, 256, MAX_BYTES)), false, 'тяжелее лимита');
  assert.strictEqual(validJpeg(Buffer.from('<svg/>')), false);
  assert.strictEqual(validJpeg(null), false);
  assert.strictEqual(validJpeg('ffd8ff'), false);
});

// ============================================================================
// Доступ к играм по людям (services/gameAccess.js): кто что видит, кэши по набору игр, склейка, корзина, копия
// ============================================================================
async function accessDb(t) {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT '', games_limited INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE user_game_access (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
    CREATE TABLE user_requests (user_id TEXT NOT NULL, key TEXT NOT NULL, game_id TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, key));
    CREATE TABLE games (id TEXT PRIMARY KEY);
    INSERT INTO games (id) VALUES ('X'), ('Y');`);
  const prev = dbService.db;
  dbService.db = db;
  t.after(async () => { dbService.db = prev; await db.close(); });
  return db;
}

test('доступ к играм: владелец и «все игры» — null, ограниченный — его Set, закрытый или пропавший — пустой; ответ помнится на человеке', async (t) => {
  const db = await accessDb(t);
  const gameAccess = require('../src/services/gameAccess.js');
  await db.exec(`INSERT INTO users (id, games_limited) VALUES ('all', 0), ('few', 1), ('none', 1);
    INSERT INTO users (id, state, games_limited) VALUES ('shut', 'locked', 0);
    INSERT INTO user_game_access (user_id, game_id) VALUES ('few', 'A'), ('few', 'B'), ('all', 'A'), ('shut', 'A')`);
  assert.strictEqual(await gameAccess.allowedIds({ id: 'owner', isOwner: true }), null);
  assert.strictEqual(await gameAccess.allowedIds(undefined), null, 'без входа (тесты, службы) — как до людей');
  assert.strictEqual(await gameAccess.allowedIds({ id: 'all' }), null, 'строки доступа у человека «все игры» ни на что не влияют');
  assert.deepStrictEqual([...await gameAccess.allowedIds({ id: 'few' })].sort(), ['A', 'B']);
  assert.deepStrictEqual([...await gameAccess.allowedIds({ id: 'none' })], [], 'ограничен и ничего не открыто — ничего');
  assert.deepStrictEqual([...await gameAccess.allowedIds({ id: 'shut' })], [], 'вход закрыт — ключ файлов, выданный раньше, тоже не открывает');
  assert.deepStrictEqual([...await gameAccess.allowedIds({ id: 'ghost' })], [], 'строки человека нет — не «все игры»: ошибка закрывает, а не открывает');
  assert.strictEqual(await gameAccess.may({ id: 'few' }, 'A'), true);
  assert.strictEqual(await gameAccess.may({ id: 'few' }, 'C'), false);
  assert.strictEqual(await gameAccess.may({ id: 'all' }, 'C'), true);
  // Внутри запроса помним, между запросами — нет: человек (объект) новый на каждый запрос
  const person = { id: 'few' };
  await gameAccess.allowedIds(person);
  await db.run("DELETE FROM user_game_access WHERE user_id = 'few'");
  assert.strictEqual((await gameAccess.allowedIds(person)).size, 2);
  assert.strictEqual((await gameAccess.allowedIds({ id: 'few' })).size, 0, 'следующий запрос видит снятый доступ сразу, без кэша');

  const only = gameAccess.only(new Set(['A']), [{ id: 'A' }, { id: 'B' }], (x) => x.id);
  assert.deepStrictEqual(only, [{ id: 'A' }]);
  const list = ['A', 'B'];
  assert.strictEqual(gameAccess.only(null, list), list, 'все игры — тот же список, без копии');
  assert.strictEqual(gameAccess.scopeKey(null), '');
  assert.strictEqual(gameAccess.scopeKey(new Set(['B', 'A'])), gameAccess.scopeKey(new Set(['A', 'B'])), 'порядок не важен');
  assert.notStrictEqual(gameAccess.scopeKey(new Set(['A', 'B'])), gameAccess.scopeKey(new Set(['A', 'C'])));

  // Замена одним ходом: флаг и список; сбой посередине ничего не меняет
  await gameAccess.replace('few', { limited: true, games: ['X', 'Y'] });
  assert.deepStrictEqual([...await gameAccess.allowedIds({ id: 'few' })].sort(), ['X', 'Y']);
  await gameAccess.replace('few', { limited: false, games: ['X'] });
  assert.strictEqual(await gameAccess.allowedIds({ id: 'few' }), null);
  assert.deepStrictEqual(await db.all("SELECT game_id FROM user_game_access WHERE user_id = 'few'"), [{ game_id: 'X' }], 'список хранится, пока флаг снят');
  // Игра в корзине (строки в games нет) остаётся в списке человека, сколько бы раз его ни сохраняли без неё: возврат вернёт доступ
  await db.run("INSERT INTO user_game_access (user_id, game_id) VALUES ('few', 'Trashed')");
  await gameAccess.replace('few', { limited: true, games: ['Y'] });
  assert.deepStrictEqual((await db.all("SELECT game_id FROM user_game_access WHERE user_id = 'few' ORDER BY 1")).map((r) => r.game_id), ['Trashed', 'Y'], 'X снят, Trashed не тронут');
  await gameAccess.replace('few', { limited: true, games: [] });
  assert.deepStrictEqual((await db.all("SELECT game_id FROM user_game_access WHERE user_id = 'few'")).map((r) => r.game_id), ['Trashed']);
});

test('доступ к играм: unmark убирает отметку game только у закрытых игр и не правит ответ службы, который лежит в кэше', () => {
  const gameAccess = require('../src/services/gameAccess.js');
  const cached = { items: [{ id: 1, game: { id: 'A', update: true } }, { id: 2, game: { id: 'B' } }, { id: 3, nested: [{ game: { id: 'B' } }] }, { id: 4, game: 'text' }] };
  const frozen = JSON.stringify(cached);
  const seen = gameAccess.unmark(new Set(['A']), cached);
  assert.deepStrictEqual(seen.items, [{ id: 1, game: { id: 'A', update: true } }, { id: 2 }, { id: 3, nested: [{}] }, { id: 4, game: 'text' }]);
  assert.strictEqual(JSON.stringify(cached), frozen, 'исходный ответ не изменён');
  assert.strictEqual(gameAccess.unmark(null, cached), cached, 'все игры — ответ как есть');
  assert.strictEqual(gameAccess.unmark(new Set(), null), null);
});

test('доступ к играм: список человека (overlay) — только открытые ему, номер по видимым; сырые строки подбора — так же; «все игры» — без изменений', async (t) => {
  const db = await withPersonalDb(t);
  const personal = require('../src/services/personal.js');
  await db.exec(`INSERT INTO users (id, games_limited) VALUES ('ulim', 1), ('uall', 0);
    INSERT INTO user_game_access (user_id, game_id) VALUES ('ulim', 'B'), ('uall', 'B')`);
  const games = ['A', 'B', 'C'].map((id, i) => ({ id, number: i + 1, rating: 0, notes: 'owner', lists: [], shelfMatch: null }));
  const lim = await personal.overlay(games, { id: 'ulim' });
  assert.deepStrictEqual(lim.map((g) => [g.id, g.number, g.notes]), [['B', 1, '']], 'видна одна, и она первая: по номерам размер библиотеки не угадать');
  assert.deepStrictEqual((await personal.overlay(games, { id: 'uall' })).map((g) => [g.id, g.number]), [['A', 1], ['B', 2], ['C', 3]]);
  assert.deepStrictEqual((await personal.overlay(games.map(({ id }) => ({ id })), { id: 'ulim' }, { raw: true })).map((g) => g.id), ['B'], 'строки games для подбора');
  assert.deepStrictEqual(games.map((g) => g.number), [1, 2, 3], 'исходный список не тронут');
});

test('SITE_CHECKS=off читается из окружения; по умолчанию проверки по расписанию включены', () => {
  const key = require.resolve('../src/config/index.js');
  const prev = process.env.SITE_CHECKS;
  const read = (v) => { if (v === undefined) delete process.env.SITE_CHECKS; else process.env.SITE_CHECKS = v; delete require.cache[key]; return require(key).SITE_CHECKS; };
  try {
    assert.deepStrictEqual([read(undefined), read('off'), read('on')], [true, false, true]);
  } finally {
    if (prev === undefined) delete process.env.SITE_CHECKS; else process.env.SITE_CHECKS = prev;
    delete require.cache[key];
    require(key);
  }
});

{
const fs = require('fs');
// --- g2: журнал сервера переживает перезапуск, Watcher не будят служебные файлы ---

// --- g2: журнал сервера переживает перезапуск, Watcher не будят служебные файлы ---
// Свежая копия журнала: у настоящей состояние в модуле, а тесту нужен «следующий запуск»
function freshServerLog() {
  const id = require.resolve('../src/utils/serverLog.js');
  const saved = require.cache[id];
  delete require.cache[id];
  const fresh = require(id);
  require.cache[id] = saved;
  return fresh;
}

test('журнал сервера: остановили сигналом — «остановлен нормально», строки прошлого запуска на месте', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-slog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = freshServerLog();
  assert.strictEqual(first.previous(), null, 'первый запуск — прошлого нет');
  first.persist(dir);
  first.remember('warn', ['[Тест] предупреждение один']);
  first.remember('error', ['[Тест] ошибка два']);
  first.markStop();
  const second = freshServerLog();
  second.persist(dir);
  const prev = second.previous();
  assert.strictEqual(prev.clean, true);
  assert.deepStrictEqual(prev.lines.map((l) => l.level), ['warn', 'error']);
  assert.match(prev.lines[1].text, /ошибка два/);
  assert.ok(prev.startedAt && prev.endedAt >= prev.startedAt);
  second.markStop();
  // Третий запуск видит и сам второй (он пуст), и строки первого: журнал помнит неделю, а не один запуск
  const third = freshServerLog();
  third.persist(dir);
  assert.strictEqual(third.previous().lines.length, 2, 'строки первого запуска — в пределах недели');
  assert.strictEqual(third.previous().clean, true);
  third.markStop();
});

test('журнал сервера: оборвался без остановки — «оборвался», время последней записи; битая последняя строка не мешает', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-slog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = freshServerLog();
  first.persist(dir);
  first.remember('error', ['[Тест] упало']);
  await new Promise((r) => setTimeout(r, 700));   // запись на диск идёт пачкой раз в полсекунды
  // Процесс убили посреди записи: последняя строка обрезана
  fs.appendFileSync(path.join(dir, first.FILE), '{"at":17000');
  const second = freshServerLog();
  second.persist(dir);
  const prev = second.previous();
  assert.strictEqual(prev.clean, false);
  assert.strictEqual(prev.lines.length, 1);
  assert.match(prev.lines[0].text, /упало/);
  assert.ok(prev.endedAt >= prev.lines[0].at);
  assert.strictEqual(first.previous(), null, 'первый запуск: прошлого нет');
  assert.ok(Number.isFinite(prev.downMs) && prev.downMs >= 0, 'сколько простоял до этого запуска');
  second.markStop();
  // Файл журнала лежит с правами только для сервера
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, first.FILE)).mode & 0o077, 0);
});

test('отчёт о проблеме: прошлый запуск попадает в отчёт очищенным, с итогом «остановлен нормально»', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-slog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const earlier = freshServerLog();
  earlier.persist(dir);
  earlier.remember('error', ['[Telegram] getUpdates failed 123456789:AAEhBOweik6ad9r_QXMENQjcrGbqwyrPVBk']);
  earlier.markStop();
  const serverLog = require('../src/utils/serverLog.js');
  serverLog.persist(dir);
  t.after(() => serverLog.markStop());
  const { build } = require('../src/services/problemReport.js');
  const db = { all: async () => [], get: async () => null };
  const out = await build({ db, browser: 'test', redis: false });
  assert.match(out.report, /Previous run: stopped normally at \d{4}-/);
  assert.match(out.report, /Its last warnings and errors \(1 shown\)/);
  assert.ok(!out.report.includes('AAEhBOweik6'), 'ключ бота из прошлого запуска скрыт');
  assert.strictEqual(out.previous.clean, true);
  assert.ok(!JSON.stringify(out.previous).includes('AAEhBOweik6'));
});

test('Watcher: файл базы, её -wal и -shm, журнал и любой другой файл в папке игр сверку не просят; папка игры и служебные папки — как раньше', (t) => {
  const { shouldSync } = require('../src/utils/watchFilter.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-watch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of ['library.db', 'library.db-wal', 'library.db-shm', 'library.db-journal', 'server-journal.log', 'server-journal.log.1', 'notes.txt']) fs.writeFileSync(path.join(dir, f), 'x');
  fs.mkdirSync(path.join(dir, 'Some Game'));
  fs.mkdirSync(path.join(dir, '_saves'));
  fs.symlinkSync(path.join(dir, 'Some Game'), path.join(dir, 'Linked Game'));
  for (const f of ['library.db', 'library.db-wal', 'library.db-shm', 'library.db-journal', 'server-journal.log', 'server-journal.log.1', 'notes.txt']) assert.strictEqual(shouldSync(dir, f), false, f);
  assert.strictEqual(shouldSync(dir, '_saves'), false, 'служебная папка');
  assert.strictEqual(shouldSync(dir, null), false);
  assert.strictEqual(shouldSync(dir, 'Some Game'), true, 'папка игры');
  assert.strictEqual(shouldSync(dir, 'Linked Game'), true, 'игра-ссылка (как в dev)');
  assert.strictEqual(shouldSync(dir, 'Deleted Game'), true, 'папки уже нет — игра ушла, сверка нужна');
  // -wal и -shm исчезают при закрытии базы: по названию, а не по диску
  assert.strictEqual(shouldSync(dir, 'library.db-wal.gone'), true, 'другие имена — по диску, а нет на диске — сверка');
});

test('Watcher: запись в базу и журнал не доходит до сверки, новая папка игры — доходит; server.js ходит через этот фильтр', async (t) => {
  const { shouldSync } = require('../src/utils/watchFilter.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-watch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const woke = [];
  const watcher = fs.watch(dir, (kind, filename) => { if (shouldSync(dir, filename)) woke.push(filename); });
  t.after(() => watcher.close());
  const pause = () => new Promise((r) => setTimeout(r, 400));
  for (const f of ['library.db', 'library.db-wal', 'library.db-shm', 'server-journal.log']) fs.appendFileSync(path.join(dir, f), 'запись');
  await pause();
  assert.deepStrictEqual(woke, [], 'записи в базу и журнал сверку не будят');
  fs.mkdirSync(path.join(dir, 'New Game'));
  await pause();
  assert.deepStrictEqual([...new Set(woke)], ['New Game'], 'новая папка игры — будит');
  const source = fs.readFileSync(path.join(API, 'server.js'), 'utf8');
  assert.ok(/fs\.watch\(GAMES_DIR[^\n]*\n\s*if \(!shouldSync\(GAMES_DIR, filename\)\) return;/.test(source), 'наблюдатель в server.js спрашивает фильтр');
});
test('игра остановилась: тревога владельцу не чаще раза в час с устройства на игру, двух в час от человека и пяти в час всего; без чата и токена Telegram молчит', async () => {
  const { GameTrouble, plain } = require('../src/services/gameTrouble.js');
  const trouble = new GameTrouble();
  const toasts = [];
  const lines = [];
  trouble.setDependencies({ toOwner: (e, d) => toasts.push([e, d]), telegram: { gameTrouble: async (x) => { lines.push(x); } } });
  const anna = { id: 'ua', name: 'Anna', isOwner: false };
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36';
  const crash = { kind: 'crash', message: 'x' };
  assert.strictEqual((await trouble.report(anna, 'G1', crash, iphone)).told, true);
  assert.strictEqual((await trouble.report(anna, 'G1', crash, iphone)).told, false, 'то же устройство и игра');
  assert.strictEqual((await trouble.report(anna, 'G2', crash, iphone)).told, true, 'другая игра');
  const boris = { id: 'ub', name: 'Boris' };
  assert.strictEqual((await trouble.report(boris, 'G1', crash, iphone)).told, true, 'другой человек');
  assert.strictEqual((await trouble.report(boris, 'G1', crash, windows)).told, true, 'другое устройство');
  assert.strictEqual(lines[0].device, 'iPhone · Safari');
  // Не открылся порт игр: игра в ключе не участвует — с одного устройства раз в час, как бы ни жали «Играть»
  const cora = { id: 'uc', name: 'Cora' };
  assert.strictEqual((await trouble.report(cora, 'G3', { kind: 'unreachable', origin: 'http://h:8081' }, iphone)).told, true);
  assert.strictEqual((await trouble.report(cora, 'G4', { kind: 'unreachable', origin: 'http://h:8081' }, iphone)).told, false);
  assert.strictEqual(toasts.length, 5, 'пятая за час — последняя');
  assert.strictEqual((await trouble.report({ id: 'ud', name: 'Dora' }, 'G1', crash, iphone)).told, false, 'шестая за час не уходит');
  assert.deepStrictEqual(await trouble.report(anna, 'G1', { kind: 'bad' }, iphone), { error: 'bad-kind' });
  // Адреса и пути в тексте ошибки не остаются: в них имена папок
  assert.strictEqual(plain('Failed to load: http://h:8081/g/key/Some Game/img/a.png in /srv/games/Some/js/x.js', 200).includes('Some'), false);
  assert.strictEqual(plain('a'.repeat(500), 160).length, 160);
});

test('telegram: игра остановилась — одна строка в «Проблемы» на языке владельца; не открылись игры — с адресом; без чата ничего', async (t) => {
  const { tg, sent } = await telegramRig(t);
  assert.strictEqual(await tg.gameTrouble({ kind: 'crash', game: 'Some_Game', title: 'Some Game', name: 'Anna <b>', device: 'iPhone · Safari', why: 'X.js: boom', origin: '' }), true);
  assert.match(sent()[0].body.text, /<b>Anna &lt;b&gt;<\/b> \(iPhone · Safari\): игра «Some Game» остановилась: X\.js: boom/);
  assert.strictEqual(sent()[0].body.disable_notification, false, 'проблема — со звуком');
  await tg.gameTrouble({ kind: 'unreachable', game: '', name: 'Anna', device: 'Android · Chrome', why: '', origin: 'http://192.168.1.5:8081' });
  assert.match(sent()[1].body.text, /игры не открываются, не ответил адрес http:\/\/192\.168\.1\.5:8081/);
  await tg.savePrefs({ lang: 'de' });
  await tg.gameTrouble({ kind: 'crash', game: 'Some_Game', name: 'Anna', device: 'Mac · Safari', why: '', origin: '' });
  assert.match(sent()[2].body.text, /wurde angehalten/);
  await tg.savePrefs({ problems: false });
  assert.strictEqual(await tg.gameTrouble({ kind: 'crash', game: 'Some_Game', name: 'Anna', device: 'x', why: '', origin: '' }), false, 'раздел «Проблемы» выключен');
  const none = await telegramRig(t, { chat: null });
  assert.strictEqual(await none.tg.gameTrouble({ kind: 'crash', game: 'G', name: 'A', device: 'x', why: '', origin: '' }), false);
  assert.strictEqual(none.sent().length, 0);
});

test('telegram: сервер вернулся — только после обрыва и простоя от получаса, одной строкой со звуком, на языке владельца', async (t) => {
  const { tg, sent } = await telegramRig(t);
  assert.strictEqual(await tg.serverBack({ downMs: 2 * 3600e3, clean: true }), false, 'нормальная остановка — тишина');
  assert.strictEqual(await tg.serverBack({ downMs: 29 * 60e3, clean: false }), false, 'короче получаса — быстрый автоперезапуск');
  assert.strictEqual(await tg.serverBack({ downMs: null, clean: false }), false, 'времени обрыва нет');
  assert.strictEqual(sent().length, 0);
  assert.strictEqual(await tg.serverBack({ downMs: 9 * 3600e3, clean: false }), true);
  assert.match(sent()[0].body.text, /Сервер вернулся через 9 ч\. Прошлый запуск оборвался/);
  assert.strictEqual(sent()[0].body.disable_notification, false, 'сбой — со звуком');
  await tg.serverBack({ downMs: 90 * 60e3, clean: false });
  assert.match(sent()[1].body.text, /через 1 ч 30 мин\./);
  await tg.serverBack({ downMs: 40 * 60e3, clean: false });
  assert.match(sent()[2].body.text, /через 40 мин\./);
  await tg.savePrefs({ lang: 'en' });
  await tg.serverBack({ downMs: 90 * 60e3, clean: false });
  assert.match(sent()[3].body.text, /The server is back after 1 h 30 min\./);
  await tg.savePrefs({ lang: 'de' });
  await tg.serverBack({ downMs: 3 * 3600e3, clean: false });
  assert.match(sent()[4].body.text, /Der Server ist nach 3 Std wieder da/);
  await tg.savePrefs({ problems: false });
  assert.strictEqual(await tg.serverBack({ downMs: 3 * 3600e3, clean: false }), false, 'раздел «Проблемы» выключен');
  const none = await telegramRig(t, { chat: null });
  assert.strictEqual(await none.tg.serverBack({ downMs: 3 * 3600e3, clean: false }), false, 'чата нет');
  assert.strictEqual(none.sent().length, 0);
});

test('обновление ждёт, пока играют: ответ скрипту, срок от первого появления, «Установить сейчас», одно сообщение; ответ только с петли контейнера', async (t) => {
  const mod = require('../src/services/deployWait.js');
  const was = { ...mod.deps };
  t.after(() => Object.assign(mod.deps, was));
  let clock = 1_000_000;
  let busy = { play: 0, together: 0, unpack: 0, translate: 0 };
  const events = [];
  const told = [];
  Object.assign(mod.deps, { now: () => clock, sources: () => busy, emit: (e, d) => events.push([e, d.waiting, d.installing]), notify: async (st) => { told.push(st); } });
  const dw = new mod.DeployWait();
  const sha = 'abc1234def';
  const ask = (extra = {}) => dw.gate({ sha, since: 900, deadline: 900 + 10800, ...extra });
  assert.deepStrictEqual(ask(), { go: true }, 'никто не играет — ставим');
  assert.strictEqual(dw.status().installing, true);
  // Идёт игра и комната: ждём, видно что именно
  busy = { play: 2, together: 1, unpack: 0, translate: 0 };
  clock += 60e3;
  assert.deepStrictEqual(ask(), { go: false });
  let st = dw.status();
  assert.deepStrictEqual([st.waiting, st.installing, st.sha, st.since, st.deadline], [true, false, sha, 900_000, 11_700_000]);
  assert.deepStrictEqual(st.busy, [{ kind: 'play', n: 2 }, { kind: 'together', n: 1 }]);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(told.length, 1, 'одно сообщение на обновление');
  clock += 60e3; ask(); clock += 60e3; ask();
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(told.length, 1, 'вопрос каждую минуту сообщений не плодит');
  const changes = events.length;
  ask();
  assert.strictEqual(events.length, changes, 'сокет — только когда изменилось');
  // Распаковка пришла — список изменился, событие ушло
  busy = { ...busy, unpack: 1 };
  ask();
  assert.ok(events.length > changes);
  // Освободилось — ставим
  busy = { play: 0, together: 0, unpack: 0, translate: 0 };
  assert.deepStrictEqual(ask(), { go: true });
  // «Установить сейчас» — только пока ждёт; без ожидания ничего не делает
  const quiet = new mod.DeployWait();
  assert.strictEqual(quiet.installNow().waiting, false);
  assert.strictEqual(quiet.state.now, false);
  busy = { play: 1, together: 0, unpack: 0, translate: 0 };
  const other = 'fedcba9876';
  assert.deepStrictEqual(dw.gate({ sha: other, since: 900, deadline: 11_700 }), { go: false }, 'другой коммит — ожидание заново');
  assert.strictEqual(dw.installNow().installing, true);
  assert.deepStrictEqual(dw.gate({ sha: other, since: 900, deadline: 11_700 }), { go: true }, 'вопрос после кнопки — go, игра не мешает');
  // Следующее обновление кнопка не отпускает
  assert.deepStrictEqual(dw.gate({ sha: 'aaaaaaa1', since: 900, deadline: 11_700 }), { go: false });
  // Вестей от скрипта нет больше трёх минут — ждать перестали (поставили, откатили)
  clock += mod.STALE_MS + 1;
  st = dw.status();
  assert.deepStrictEqual([st.waiting, st.installing, st.sha, st.busy], [false, false, '', []]);
  // Мусор вместо коммита — не ждём по чужой подсказке
  // Сроки вне разумных границ (чужое число в теле запроса) страница не показывает
  assert.deepStrictEqual(dw.gate({ sha, since: 900, deadline: 9e15 }), { go: false });
  assert.deepStrictEqual([dw.status().since, dw.status().deadline], [900_000, 0], 'нелепый срок отброшен, начало цело');
  assert.deepStrictEqual(dw.gate({ sha, since: -5, deadline: 100 }), { go: false });
  assert.deepStrictEqual([dw.status().since, dw.status().deadline], [0, 0]);
  assert.deepStrictEqual(dw.gate({ sha: 'x; rm -rf /' }), { go: true });
  assert.deepStrictEqual(dw.gate(), { go: true });
  // Источники: перевод «по ходу игры» (idle) не держит, идущий — держит
  Object.assign(mod.deps, { sources: was.sources });
  const translate = require('../src/services/translate.js');
  const before = translate.current;
  t.after(() => { translate.current = before; });
  translate.current = { id: 'G', idle: true };
  assert.ok(!dw.busy().some((b) => b.kind === 'translate'));
  translate.current = { id: 'G', idle: false };
  assert.ok(dw.busy().some((b) => b.kind === 'translate'));
});

test('обновление ждёт: сообщение в Telegram — что идёт и сколько ждать, без звука, на языке владельца; нечего ждать — молчит', async (t) => {
  const { tg, sent } = await telegramRig(t);
  const deadline = Date.now() + 3 * 3600e3 - 5e3;
  assert.strictEqual(await tg.deployWaiting({ sha: 'abc1234def', deadline, busy: [{ kind: 'play', n: 1 }, { kind: 'translate', n: 1 }] }), true);
  assert.match(sent()[0].body.text, /Обновление abc1234 ждёт: идёт игра, идёт перевод\. Поставится само не позже чем через 3 ч,/);
  assert.strictEqual(sent()[0].body.disable_notification, true);
  await tg.savePrefs({ lang: 'de' });
  await tg.deployWaiting({ sha: 'abc1234def', deadline, busy: [{ kind: 'unpack', n: 1 }] });
  assert.match(sent()[1].body.text, /Das Update abc1234 wartet: ein Archiv wird entpackt\./);
  assert.strictEqual(await tg.deployWaiting({ sha: 'abc1234def', deadline, busy: [] }), false);
});

test('обновление ждёт: /api/deploy/gate отвечает только соединению с петли контейнера и без X-Forwarded-For', async () => {
  const { gate } = require('../src/routes/deploy.js');
  const handler = gate.stack.find((l) => l.route?.path === '/gate').route.stack.at(-1).handle;
  const call = (remoteAddress, headers = {}) => {
    const out = { code: 200, body: null };
    const res = { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; } };
    handler({ socket: { remoteAddress }, headers, body: { sha: 'abc1234def', since: 1, deadline: 2 } }, res);
    return out;
  };
  assert.strictEqual(call('127.0.0.1').code, 200);
  assert.strictEqual(call('::ffff:127.0.0.1').code, 200);
  assert.strictEqual(call('::1').code, 200);
  assert.strictEqual(call('172.18.0.1').code, 404, 'мост docker — не своё');
  assert.strictEqual(call('192.168.1.5').code, 404);
  assert.strictEqual(call('127.0.0.1', { 'x-forwarded-for': '8.8.8.8' }).code, 404, 'за прокси — не своё');
});

test('игра остановилась: rpg-fixes шлёт окну библиотеки rpg:crashed только когда движок правда встал (SceneManager._stopped), а не на каждую ошибку', () => {
  const source = fs.readFileSync(path.join(API, 'public', 'rpg-fixes.js'), 'utf8');
  assert.match(source, /type: 'rpg:crashed'/);
  assert.match(source, /SceneManager\._stopped === true/);
  // Оба пути остановки: catchException и ошибка страницы (SceneManager.onError)
  assert.match(source, /report\('engine'[^\n]*announceCrash\(e\)/);
  assert.match(source, /announceCrash\(e\.error && e\.error\.stack/);
  // Звук и картинка (catchLoadError, printLoadingError) тревоги не поднимают
  assert.ok(!/report\('load'[^\n]*announceCrash/.test(source));
});
// --- g2: конец ---
}

test('журнал сервера: ключ и адрес с путём в файле на диске скрыты теми же правилами, что в отчёте', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-slog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = freshServerLog();
  log.remember('error', ['[Telegram] getUpdates failed 123456789:AAEhBOweik6ad9r_QXMENQjcrGbqwyrPVBk']);
  log.persist(dir);   // строка набралась до persist — уходит в файл при запуске
  log.remember('warn', ['[Сеть] запрос Authorization: Bearer abcdef123456 на https://host.example/api/Secret_Game?key=zzz']);
  log.markStop();
  const text = fs.readFileSync(path.join(dir, log.FILE), 'utf8');
  for (const leak of ['AAEhBOweik6', 'abcdef123456', 'zzz']) assert.ok(!text.includes(leak), leak);
  assert.ok(text.includes('<hidden>'), 'на месте ключа — метка');
  // Структура файла прежняя: строка JSON на запись, прошлый запуск читается
  const next = freshServerLog();
  next.persist(dir);
  assert.strictEqual(next.previous().lines.length, 2);
  next.markStop();
});

test('журнал сервера: причина сбоя в файле читается, ключ скрыт; строки за неделю со всех запусков, старше недели — нет', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-slog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const day = 24 * 3600e3;
  const now = Date.now();
  const rows = [
    { run: now - 9 * day }, { at: now - 8 * day, level: 'error', text: '[Seedbox] слишком старая' }, { stop: now - 8 * day },
    { run: now - 3 * day }, { at: now - 3 * day, level: 'error', text: '[Seedbox] нет связи' }, { stop: now - 3 * day },
  ];
  fs.writeFileSync(path.join(dir, 'server-journal.log'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const log = freshServerLog();
  log.persist(dir);
  log.remember('error', ['[Seedbox] сервер ответил: отказано в доступе, api_key=supersecretvalue1']);
  log.markStop();
  const text = fs.readFileSync(path.join(dir, log.FILE), 'utf8');
  assert.ok(text.includes('отказано в доступе'), 'причина не заменена на <hidden>');
  assert.ok(!text.includes('supersecretvalue1'), 'ключ скрыт');
  const next = freshServerLog();
  next.persist(dir);
  assert.deepStrictEqual(next.previous().lines.map((l) => l.text.slice(0, 20)), ['[Seedbox] нет связи', '[Seedbox] сервер отв']);
  next.markStop();
});

// --- b2: конец ---
// --- «Продолжить на телефоне» (routes/handoff.js) ---
test('Продолжить на телефоне: вкладка с игрой видна другим вкладкам того же человека с местом из «Пути»; take и ready — только ему; закрытая игра и чужая вкладка не видны; 3 минуты тишины — забыта', async (t) => {
  const express = require('express');
  const http = require('http');
  const cache = require('../src/utils/cache.js');
  const handoff = require('../src/routes/handoff.js');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, link TEXT DEFAULT '', meta_locked TEXT DEFAULT '[]');
    CREATE TABLE users (id TEXT PRIMARY KEY, games_limited INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '');
    CREATE TABLE user_game_access (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER, PRIMARY KEY (user_id, game_id));
    INSERT INTO games (id, title) VALUES ('Hollow', 'Quiet Hollow'), ('Other', 'Other Game');
    INSERT INTO users (id, games_limited) VALUES ('u0123456789abcdef', 1);
    INSERT INTO user_game_access (user_id, game_id, at) VALUES ('u0123456789abcdef', 'Hollow', 1);`);
  const prevDb = dbService.db;
  dbService.db = db;
  const events = [];
  const prevIo = cache.getIo();
  cache.setIo({ to: (room) => ({ emit: (name, data) => events.push([room, name, data]) }) });
  let clock = 1e9;
  const prevDeps = { ...handoff.deps };
  handoff.deps.now = () => clock;
  handoff.deps.journal = () => ({ list: async () => [{ kind: 'map', label: 'Таверна', mapId: 3 }, { kind: 'battle', label: 'Слизень' }, { kind: 'choice', label: 'Идти?', map: 'Подвал' }] });
  handoff.live.clear();
  const app = express();
  app.use(express.json());
  // Кто пришёл — по заголовку: владелец или человек, которому открыта только Hollow
  app.use((req, res, next) => { req.person = req.get('x-who') === 'u' ? { id: 'u0123456789abcdef', isOwner: false } : { id: 'owner', isOwner: true }; next(); });
  app.use('/api/handoff', handoff);
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { srv.closeAllConnections?.(); srv.close(); dbService.db = prevDb; cache.setIo(prevIo); Object.assign(handoff.deps, prevDeps); handoff.live.clear(); await db.close(); });
  const base = `http://127.0.0.1:${srv.address().port}/api/handoff`;
  const call = async (method, what, body, who = 'o') => {
    const r = await nativeFetch(`${base}/${what}`, { method, headers: { 'Content-Type': 'application/json', 'x-who': who }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const PC = 'pctab00000001';
  const PHONE = 'phonetab00001';
  // Компьютер играет: новость — устройствам владельца; «я ещё здесь» через минуту новостью уже не идёт
  assert.strictEqual((await call('POST', 'now', { game: 'Hollow', tab: PC, device: 'computer' })).status, 200);
  assert.deepStrictEqual(events, [['user:owner', 'handoff-now', { tab: PC, game: 'Hollow' }]]);
  clock += 60e3;
  await call('POST', 'now', { game: 'Hollow', tab: PC, device: 'computer' });
  assert.strictEqual(events.length, 1);
  // Телефон видит игру и место (последняя запись «Пути» с картой); сама вкладка компьютера себя не видит
  assert.deepStrictEqual((await call('GET', `now?tab=${PHONE}`)).json, { game: 'Hollow', title: 'Quiet Hollow', place: 'Подвал', device: 'computer', at: clock });
  assert.deepStrictEqual((await call('GET', `now?tab=${PC}`)).json, { game: null });
  // Другой человек вкладку владельца не видит и забрать игру не может
  assert.deepStrictEqual((await call('GET', `now?tab=${PHONE}`, null, 'u')).json, { game: null });
  assert.strictEqual((await call('POST', 'take', { game: 'Hollow', tab: PHONE }, 'u')).status, 404);
  // «Продолжить здесь»: просьба — вкладке компьютера, ответ ready — телефону; после ready вкладка забыта
  assert.deepStrictEqual((await call('POST', 'take', { game: 'Hollow', tab: PHONE, device: 'phone' })).json, { ok: true });
  assert.deepStrictEqual(events.at(-1), ['user:owner', 'handoff-take', { game: 'Hollow', to: PC, from: PHONE, device: 'phone' }]);
  await call('POST', 'ready', { game: 'Hollow', tab: PC, to: PHONE });
  assert.deepStrictEqual(events.at(-1), ['user:owner', 'handoff-ready', { game: 'Hollow', from: PC, to: PHONE }]);
  assert.deepStrictEqual((await call('GET', `now?tab=${PHONE}`)).json, { game: null });
  assert.strictEqual((await call('POST', 'take', { game: 'Hollow', tab: PHONE })).status, 404, 'той вкладки больше нет');
  // Человек: закрытую ему игру не объявить; своя — только своим устройствам
  assert.strictEqual((await call('POST', 'now', { game: 'Other', tab: PC }, 'u')).status, 404);
  assert.strictEqual((await call('POST', 'now', { game: '../x', tab: PC }, 'u')).status, 404);
  assert.strictEqual((await call('POST', 'now', { game: 'Hollow', tab: 'bad tab' }, 'u')).status, 400);
  await call('POST', 'now', { game: 'Hollow', tab: PC, device: 'tablet' }, 'u');
  assert.deepStrictEqual(events.at(-1), ['user:u0123456789abcdef', 'handoff-now', { tab: PC, game: 'Hollow' }]);
  assert.strictEqual((await call('GET', `now?tab=${PHONE}`, null, 'u')).json.device, 'tablet');
  // Доступ закрыли, пока вкладка жива, — её больше не видно
  await db.run('DELETE FROM user_game_access');
  assert.deepStrictEqual((await call('GET', `now?tab=${PHONE}`, null, 'u')).json, { game: null });
  // Владелец: рамку закрыли — «больше не играю»; молчание дольше 3 минут — вкладка забыта сама
  await call('POST', 'now', { game: 'Hollow', tab: PC });
  await call('POST', 'now', { game: null, tab: PC });
  assert.deepStrictEqual(events.at(-1), ['user:owner', 'handoff-now', { tab: PC, game: null }]);
  await call('POST', 'now', { game: 'Other', tab: PC });
  clock += handoff.TTL + 1;
  assert.deepStrictEqual((await call('GET', `now?tab=${PHONE}`)).json, { game: null });
});

test('«Журнал»: новые сверху, уровни, метки-фильтры, поиск; ключи скрыты, название игры и текст в кавычках видны, а в отчёте для GitHub скрыты и они; обычные сообщения в отчёт не идут', async (t) => {
  const serverLog = require('../src/utils/serverLog.js');
  const { journal, build } = require('../src/services/problemReport.js');
  const db = { all: async () => [], get: async () => null };
  const secrets = require('../src/utils/secrets.js');
  secrets.setSavedSecret('llm', 'sk-abcdef0123456789ABCDEF');
  t.after(() => secrets.setSavedSecret('llm', ''));
  const mark = `jt${Date.now()}`;
  serverLog.remember('info', [`[Галерея] Игра: ${mark} собрана за 3 с`]);
  serverLog.remember('warn', [`[Кто есть кто] Dark_Forest_Quest_v1: ${mark} занято в «img/pictures/a.png», ключ sk-abcdef0123456789ABCDEF и 123456789:AAEhBOweik6ad9r_QXMENQjcrGbqwyrPVBk`]);
  serverLog.remember('error', [`[Steam] ${mark} cookie: session_user=1234567.abcdefghij; https://store.steampowered.com/app/123/ api_key=supersecretvalue1`]);
  serverLog.remember('info', [`[Галерея] Игра: ${mark} второй`]);
  let at = Date.now();
  const ask = (opts) => journal({ db, level: 'all', now: (at += 40e3), ...opts });
  const all = await ask({ q: mark });
  assert.deepStrictEqual(all.lines.map((l) => l.level), ['info', 'error', 'warn', 'info'], 'новые сверху');
  assert.deepStrictEqual(all.lines.map((l) => l.tag), ['Галерея', 'Steam', 'Кто есть кто', 'Галерея']);
  const text = JSON.stringify(all);
  for (const secret of ['sk-abcdef0123456789ABCDEF', 'AAEhBOweik6ad9r', 'session_user=1234567', 'supersecretvalue1']) assert.ok(!text.includes(secret), `скрыто: ${secret}`);
  assert.ok(/<hidden>/.test(text));
  // Владелец читает свой журнал: имя после метки и текст в кавычках на месте
  assert.ok(all.lines[2].text.startsWith(`[Кто есть кто] Dark_Forest_Quest_v1: ${mark} занято в «img/pictures/a.png», ключ <hidden>`), all.lines[2].text);
  assert.deepStrictEqual((await ask({ level: 'error', q: mark })).lines.map((l) => l.tag), ['Steam']);
  assert.deepStrictEqual((await ask({ level: 'warn', q: mark })).lines.map((l) => l.tag), ['Steam', 'Кто есть кто'], 'предупреждения — и ошибки тоже');
  assert.deepStrictEqual((await ask({ tag: 'Галерея', q: mark })).lines.length, 2);
  assert.ok((await ask({ q: mark })).tags.some((x) => x.tag === 'Галерея' && x.n >= 2), 'метки с числом строк');
  assert.strictEqual((await ask({ q: 'второй' })).matched >= 1, true);
  // Поиск идёт по уже очищенному тексту: по ключу строку не нащупать
  assert.strictEqual((await ask({ q: 'supersecretvalue1' })).matched, 0);
  assert.strictEqual((await ask({ q: 'sk-abcdef0123456789ABCDEF' })).matched, 0);
  const counts = (await ask({})).counts;
  assert.ok(counts.info >= 2 && counts.warn >= 1 && counts.error >= 1);
  // Отчёт для GitHub — как был: без обычных сообщений
  const report = await build({ db, browser: 'test', redis: false });
  assert.ok(report.lines.every((l) => l.level !== 'info') && !report.report.includes('собрана за'));
  // И чистится целиком: та же строка в отчёте — без названия игры и без текста в кавычках
  const same = report.lines.find((l) => l.text.includes(mark) && l.text.startsWith('[Кто есть кто]'));
  assert.ok(same && !same.text.includes('Dark_Forest_Quest') && !same.text.includes('a.png') && !same.text.includes('sk-abcdef'), same?.text);
});

test('задачи: проход пишет строку с числами из ответа службы, ответ и ошибка идут вызывающему как есть', async (t) => {
  const db = await jobsDb(t);
  const jobs = require('../src/services/jobs.js');
  const run = jobs.wrap('lookup', async () => ({ checked: 41, updates: 2, fresh: [1, 2], secret: 'не попадёт', linked: 9 }), { every: 3 * 3600e3, first: 60e3 });
  assert.deepStrictEqual(await run(), { checked: 41, updates: 2, fresh: [1, 2], secret: 'не попадёт', linked: 9 });
  let row = await db.get('SELECT * FROM jobs_log');
  assert.deepStrictEqual([row.job, row.state, row.by, row.error], ['lookup', 'ok', 'timer', '']);
  assert.ok(row.ended >= row.at && row.ended > 0);
  assert.deepStrictEqual(JSON.parse(row.summary), { checked: 41, updates: 2, fresh: 2 }, 'только числа из белого списка; список — его длиной');
  // Служба сказала «не всё»: частично
  await jobs.wrap('lines', async () => ({ checked: 3, limited: true }))();
  assert.strictEqual((await db.get("SELECT state FROM jobs_log WHERE job = 'lines'")).state, 'partial');
  // Сбой: строка с ошибкой (до 200 знаков), ошибка летит дальше — .catch вызывающего остаётся
  const boom = jobs.wrap('tlr', async () => { throw new Error('ScraperAPI ответил HTTP 502'.padEnd(300, '.')); });
  await assert.rejects(boom(), /HTTP 502/);
  row = await db.get("SELECT * FROM jobs_log WHERE job = 'tlr'");
  assert.deepStrictEqual([row.state, row.error.length], ['error', 200]);
  // Сайт просит подождать — не сбой, а «пропущено», с причиной
  const limited = jobs.wrap('tgd', async () => { throw Object.assign(new Error('itch: paused'), { limited: true, site: 'itch', why: 'paused', until: 1234 }); });
  await assert.rejects(limited(), /paused/);
  row = await db.get("SELECT * FROM jobs_log WHERE job = 'tgd'");
  assert.deepStrictEqual([row.state, JSON.parse(row.summary)], ['skipped', { why: 'paused', site: 'itch', until: 1234 }]);
});

test('задачи: пустой проход в базу не пишется, но «когда шла» остаётся; нули у quiet — тоже пусто', async (t) => {
  const db = await jobsDb(t);
  const jobs = require('../src/services/jobs.js');
  await jobs.wrap('tlr', async () => ({ asked: 0, found: 0, limited: false }), { quiet: true })();
  await jobs.wrap('lines', async () => undefined)();
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM jobs_log')).n, 0, 'ни строки');
  const rep = await jobs.report();
  const tlr = rep.jobs.find((j) => j.id === 'tlr');
  assert.deepStrictEqual([tlr.last.state, tlr.last.quiet, tlr.runs], ['ok', true, 0], 'в памяти есть: «шла только что»');
  await jobs.wrap('tlr', async () => ({ asked: 4, found: 1 }), { quiet: true })();
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM jobs_log WHERE job = 'tlr'")).n, 1, 'нашла — пишется');
});

test('задачи: первый запуск по таймеру ждёт срока от прошлого удачного прохода (перезапуски не множат проходы); «Запустить сейчас» не ждёт', async (t) => {
  const db = await jobsDb(t);
  const jobs = require('../src/services/jobs.js');
  let n = 0;
  const body = async () => { n++; return { checked: 1 }; };
  // Прошлый удачный проход был 100 мс назад, срок 400 мс: первый вызов таймера ждёт ещё ~300 мс
  await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('job_ok:storm', ?)", [String(Date.now() - 100)]);
  const tick = jobs.wrap('storm', body, { every: 400, first: 10 });
  const t0 = Date.now();
  await tick();
  assert.ok(Date.now() - t0 >= 250, `ждали ${Date.now() - t0} мс`);
  assert.strictEqual(n, 1);
  // Следующий вызов раньше половины срока (интервал службы сошёлся с отсроченным) — пропуск
  await tick();
  assert.strictEqual(n, 1);
  assert.ok(Number((await db.get("SELECT value FROM settings WHERE key = 'job_ok:storm'")).value) >= t0, 'удачный конец записан в базу');
  // Новая задача без прошлых проходов — без ожидания; ручной запуск не ждёт никогда
  const fresh = jobs.wrap('storm2', body, { every: 60e3, first: 10 });
  const t1 = Date.now();
  await fresh();
  assert.ok(Date.now() - t1 < 200);
  assert.strictEqual(n, 2);
  jobs.wrap('storm3', body, { every: 60e3, first: 10 });
  await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('job_ok:storm3', ?)", [String(Date.now())]);
  const t2 = Date.now();
  await jobs.track('storm3', 'manual', body);
  assert.ok(Date.now() - t2 < 200 && n === 3, 'ручной запуск без ожидания');
  // Пустой проход quiet-задачи в журнал не попал, но срок помнится
  const quiet = jobs.wrap('storm4', async () => ({ asked: 0 }), { every: 60e3, first: 10, quiet: true });
  await quiet();
  assert.strictEqual((await db.get("SELECT COUNT(*) AS n FROM jobs_log WHERE job = 'storm4'")).n, 0);
  assert.ok((await db.get("SELECT value FROM settings WHERE key = 'job_ok:storm4'")).value > 0);
  // Пока таймер ждал срока, прошёл ручной запуск — по таймеру второй подряд не идёт
  await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('job_ok:storm6', ?)", [String(Date.now() - 100)]);
  const late = jobs.wrap('storm6', body, { every: 400, first: 10 });
  const waiting = late();
  await new Promise((r) => setTimeout(r, 50));
  await jobs.track('storm6', 'manual', body);
  const before6 = n;
  await waiting;
  assert.strictEqual(n, before6, 'после ручного запуска таймер свой проход пропустил');
  // Ошибка срок не двигает
  const boom = jobs.wrap('storm5', async () => { throw new Error('x'); }, { every: 60e3, first: 10 });
  await assert.rejects(boom());
  assert.strictEqual(await db.get("SELECT value FROM settings WHERE key = 'job_ok:storm5'"), undefined);
});

test('задачи: служба сказала «стою из-за паузы» (paused) — строка «пропущено» с причиной и сроком, даже у quiet-задачи', async (t) => {
  const db = await jobsDb(t);
  const jobs = require('../src/services/jobs.js');
  const until = Date.now() + 3600e3;
  await jobs.wrap('tlr', async () => ({ asked: 0, found: 0, paused: { why: 'budget', site: 'scraperapi', until } }), { quiet: true })();
  const row = await db.get("SELECT state, summary FROM jobs_log WHERE job = 'tlr'");
  assert.deepStrictEqual([row.state, JSON.parse(row.summary)], ['skipped', { why: 'budget', site: 'scraperapi', until }]);
});

test('задачи: обрыв перезапуском — «оборвано»; журнал держит 30 дней и не больше ROWS_MAX; полоса и итоги в report', async (t) => {
  const db = await jobsDb(t);
  const jobs = require('../src/services/jobs.js');
  const now = Date.now();
  await db.run("INSERT INTO jobs_log (job, at, ended, state, by) VALUES ('lookup', ?, 0, 'running', 'timer')", [now - 60e3]);
  await jobs.markInterrupted(db);
  assert.strictEqual((await db.get('SELECT state FROM jobs_log')).state, 'interrupted');
  assert.strictEqual((await jobs.report({ now })).totals.running, 0, 'строка прошлого запуска — не «идёт»');
  // 30 дней
  await db.run("INSERT INTO jobs_log (job, at, ended, state) VALUES ('lookup', ?, ?, 'ok')", [now - 31 * 86400e3, now - 31 * 86400e3]);
  await jobs.prune(now, db);
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM jobs_log')).n, 1);
  // ROWS_MAX: лишние старые уходят, новые остаются
  await db.exec('BEGIN');
  for (let i = 0; i < jobs.ROWS_MAX + 20; i++) await db.run("INSERT INTO jobs_log (job, at, ended, state) VALUES ('lines', ?, ?, 'ok')", [now - 1000, now - 900]);
  await db.exec('COMMIT');
  await jobs.prune(now, db);
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM jobs_log')).n, jobs.ROWS_MAX);
  // Страницы истории: по 30, новые сверху, «ещё» и before
  const p1 = await jobs.history('lines');
  assert.deepStrictEqual([p1.rows.length, p1.more], [30, true]);
  const p2 = await jobs.history('lines', { before: p1.rows.at(-1).id });
  assert.ok(p2.rows[0].id < p1.rows.at(-1).id);
  assert.deepStrictEqual(await jobs.history('нет-такой'), { rows: [], more: false });
  // Полоса из 30 и итог «запусков за 30 дней»
  const rep = await jobs.report({ now });
  assert.strictEqual(rep.jobs.find((j) => j.id === 'lines').strip.length, 30);
  assert.strictEqual(rep.totals.runs, jobs.ROWS_MAX);
});

test('задачи: «Запустить сейчас» не обходит выключатели, паузу очереди поиска, идущий проход и полную проверку, подтверждение платной задачи', async (t) => {
  await jobsDb(t);
  const jobs = require('../src/services/jobs.js');
  const config = require('../src/config/index.js');
  const scraper = require('../src/services/scraper.js');
  const keep = { OFFLINE: config.OFFLINE, SITE_CHECKS: config.SITE_CHECKS, paused: scraper.paused };
  t.after(() => { Object.assign(config, { OFFLINE: keep.OFFLINE, SITE_CHECKS: keep.SITE_CHECKS }); scraper.paused = keep.paused; sitePace.reset(); });
  config.OFFLINE = false; config.SITE_CHECKS = true; scraper.paused = false;
  const calls = [];
  const stub = (id) => jobs.wrap(id, async () => { calls.push(id); return { checked: 1 }; });
  stub('lookup'); stub('tgd'); stub('lines');
  assert.strictEqual((await jobs.runNow('нет-такой')).status, 404);
  assert.strictEqual((await jobs.runNow('trash')).reason, 'no-button', 'уборка корзины — без кнопки');
  assert.strictEqual((await jobs.runNow('full')).reason, 'no-button', 'полная проверка — только «Проверить всё»');
  config.OFFLINE = true;
  assert.deepStrictEqual([(await jobs.runNow('lookup', { confirmed: true })).reason, (await jobs.runNow('tgd')).status], ['offline', 200], 'OFFLINE закрывает сайты, но не Telegram');
  config.OFFLINE = false;
  config.SITE_CHECKS = false;
  assert.strictEqual((await jobs.runNow('lookup', { confirmed: true })).reason, 'site-checks-off');
  config.SITE_CHECKS = true;
  // Очередь поиска на паузе («Пауза» в «Задачах») — вручную тоже не идёт
  scraper.paused = true;
  assert.deepStrictEqual([(await jobs.runNow('lookup', { confirmed: true })).status, (await jobs.runNow('lookup', { confirmed: true })).reason], [409, 'lookup-paused']);
  scraper.paused = false;
  // Платная (кредиты ScraperAPI): только после окна подтверждения
  assert.deepStrictEqual([(await jobs.runNow('lookup')).reason, calls.includes('lookup')], ['confirm', false]);
  assert.strictEqual((await jobs.runNow('lookup', { confirmed: true })).started, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(calls.filter((c) => c === 'lookup'), ['lookup']);
  // Идёт уже — 409, второй запуск не стартует
  let release;
  const slow = jobs.wrap('lines', () => new Promise((r) => { release = r; }));
  const first = slow();
  assert.strictEqual((await jobs.runNow('lines')).reason, 'running');
  await new Promise((r) => setTimeout(r, 20));
  release({});
  await first;
  // Идёт полная проверка — другие задачи вручную не стартуют: шаги склеились бы
  let done;
  const full = jobs.wrap('full', () => new Promise((r) => { done = r; }));
  const going = full();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual([(await jobs.runNow('tgd')).status, (await jobs.runNow('tgd')).reason], [409, 'busy']);
  done({});
  await going;
  assert.strictEqual((await jobs.runNow('tgd')).started, true);
});

test('задачи: текст ошибки с ключом, кукой и токеном в базу не попадает как есть', async (t) => {
  const db = await jobsDb(t);
  const jobs = require('../src/services/jobs.js');
  const boom = jobs.wrap('lookup', async () => { throw new Error('GET http://api.scraperapi.com?api_key=abcd1234abcd1234abcd1234abcd1234&url=x не ответил; Cookie: session=1,secretvalue123456; Bearer tok_abcdefghijklmnop12345678'); });
  await assert.rejects(boom());
  const row = await db.get("SELECT error FROM jobs_log WHERE job = 'lookup'");
  assert.ok(row.error.length > 0 && row.error.includes('не ответил'), 'смысл остался');
  for (const leak of ['abcd1234abcd1234', 'secretvalue123456', 'tok_abcdefghijklmnop']) assert.ok(!row.error.includes(leak), `${leak} в базе`);
  assert.ok(!(await jobs.history('lookup')).rows[0].error.includes('abcd1234abcd1234'), 'и на экран не уйдёт');
});

test('задачи: очередь поиска (кредиты ScraperAPI) запускается вручную только после подтверждения', async (t) => {
  await jobsDb(t);
  const jobs = require('../src/services/jobs.js');
  const config = require('../src/config/index.js');
  const keep = { OFFLINE: config.OFFLINE, SITE_CHECKS: config.SITE_CHECKS };
  config.OFFLINE = false; config.SITE_CHECKS = true;
  t.after(() => { Object.assign(config, keep); sitePace.reset(); });
  sitePace.reset();
  let ran = 0;
  jobs.runner('lookup', async () => { ran++; });
  const no = await jobs.runNow('lookup');
  assert.deepStrictEqual([no.status, no.reason, ran], [409, 'confirm', 0]);
  const yes = await jobs.runNow('lookup', { confirmed: true });
  assert.strictEqual(yes.started, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(ran, 1);
  // Числа для окна — из задачи: сколько ждёт и сколько кредитов осталось на сегодня
  jobs.setInfo('lookup', async () => ({ due: 12, used: 0, limit: 30, left: 30 }));
  assert.deepStrictEqual(await jobs.info('lookup'), { due: 12, used: 0, limit: 30, left: 30 });
});

// --- Копии по расписанию: ротация 7/4/12 (services/backups.js) ---
test('копии: ротация 7/4/12 — копия каждый день за год с лишним оставляет ровно 20, разом — тот же набор', () => {
  const { keepCopies } = require('../src/services/backups.js');
  const at = (day, time = '03-00') => `mimikin-backup_${day}_${time}.zip`;
  const days = [];
  for (let d = Date.UTC(2025, 9, 14); d <= Date.UTC(2026, 10, 17); d += 86400e3) days.push(new Date(d).toISOString().slice(0, 10));
  assert.strictEqual(days.length, 400);
  let kept = [];
  for (const day of days) {
    kept.push({ name: at(day) });
    // Часы — полдень этого дня: «из будущего» ничего нет
    kept = keepCopies(kept, Date.parse(`${day}T12:00:00Z`)).keep.map((name) => ({ name }));
  }
  const want = ['2025-12-31', '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30', '2026-07-31', '2026-08-31', '2026-09-30',
    '2026-10-31', '2026-11-01', '2026-11-08', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17'];
  assert.deepStrictEqual(kept.map((c) => c.name.slice(15, 25)).sort(), want);
  const now = Date.parse('2026-11-17T12:00:00Z');
  const bulk = keepCopies(days.map((day) => ({ name: at(day) })), now);
  assert.deepStrictEqual(bulk.keep.map((n) => n.slice(15, 25)).sort(), want, 'разом — тот же набор');
  assert.strictEqual(bulk.drop.length, 380);
  assert.deepStrictEqual(keepCopies(bulk.keep.map((name) => ({ name })), now).drop, [], 'повторный проход лишнего не стирает');
});

test('копии: ротация — две за день, неделя 53, пауза, проверенная, чужое, «из будущего»', () => {
  const { keepCopies, isoWeek, parseName } = require('../src/services/backups.js');
  const now = Date.parse('2026-11-17T12:00:00Z');
  const named = (...n) => n.map((name) => ({ name }));
  // Две за день — остаётся поздняя
  const two = keepCopies(named('mimikin-backup_2026-11-17_01-00.zip', 'mimikin-backup_2026-11-17_03-00.zip', 'mimikin-backup_2026-11-17_03-00-1.7z'), now);
  assert.deepStrictEqual(two.keep, ['mimikin-backup_2026-11-17_03-00-1.7z']);
  assert.strictEqual(two.drop.length, 2);
  // Неделя 53: 31 декабря 2026 и 1 января 2027 — одна неделя
  assert.strictEqual(isoWeek(Date.UTC(2026, 11, 31)), '2026-W53');
  assert.strictEqual(isoWeek(Date.UTC(2027, 0, 1)), '2026-W53');
  assert.strictEqual(isoWeek(Date.UTC(2025, 11, 29)), '2026-W01');
  // Пауза: семь дневных до неё целы, пока новых нет
  const old = ['01', '02', '03', '04', '05', '06', '07'].map((d) => ({ name: `mimikin-backup_2026-10-${d}_03-00.zip` }));
  assert.strictEqual(keepCopies(old, now).drop.length, 0);
  // Проверенная копия не стирается, даже если по счёту дней, недель и месяцев ей места нет
  const many = ['2025-03', '2025-06', '2025-12', ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((m) => `2026-${String(m).padStart(2, '0')}`)].map((ym) => ({ name: `mimikin-backup_${ym}-28_03-00.zip` }));
  const marked = many.map((c) => ({ ...c, verified: c.name.includes('2025-03-28') }));
  assert.ok(keepCopies(many, now).drop.includes('mimikin-backup_2025-03-28_03-00.zip'), 'без отметки она ушла бы');
  assert.ok(keepCopies(marked, now).keep.includes('mimikin-backup_2025-03-28_03-00.zip'));
  // Часы ушли назад: копия, которую только что сделали, по имени «старше» лежащей — но её ротация не стирает
  const back = keepCopies([{ name: 'mimikin-backup_2026-11-17_10-00.zip' }, { name: 'mimikin-backup_2026-11-17_08-00.zip', pinned: true }], now);
  assert.deepStrictEqual(back.drop, []);
  assert.deepStrictEqual(keepCopies([{ name: 'mimikin-backup_2026-11-17_10-00.zip' }, { name: 'mimikin-backup_2026-11-17_08-00.zip' }], now).drop, ['mimikin-backup_2026-11-17_08-00.zip']);
  // Чужие имена, .part и «будущие» — ни в оставленных, ни в удаляемых
  const mixed = keepCopies(named('notes.txt', 'mimikin-backup_2026-11-17_03-00.zip.part', 'rpg-backup_2026-11-01_0300.tar.gz', 'mimikin-backup_2027-03-01_03-00.zip', 'mimikin-backup_2026-13-01_03-00.zip', 'mimikin-backup_2026-11-16_03-00.zip'), now);
  assert.deepStrictEqual([mixed.keep, mixed.drop], [['mimikin-backup_2026-11-16_03-00.zip'], []]);
  assert.strictEqual(parseName('mimikin-backup_2026-02-30_03-00.zip'), null, 'такой даты нет');
  assert.strictEqual(parseName('mimikin-backup_2026-11-17_03-00-2.7z').n, 2);
});

test('копии: имя новой — с номером, если такое за минуту уже есть; zip или 7z по паролю', () => {
  const { copyName } = require('../src/services/backups.js');
  const at = Date.UTC(2026, 10, 17, 3, 5);
  assert.strictEqual(copyName(at, ''), 'mimikin-backup_2026-11-17_03-05.zip');
  assert.strictEqual(copyName(at, 'pw'), 'mimikin-backup_2026-11-17_03-05.7z');
  assert.strictEqual(copyName(at, 'pw', new Set(['mimikin-backup_2026-11-17_03-05.7z'])), 'mimikin-backup_2026-11-17_03-05-1.7z');
  assert.strictEqual(copyName(at, '', new Set(['mimikin-backup_2026-11-17_03-05.7z', 'mimikin-backup_2026-11-17_03-05-1.zip'])), 'mimikin-backup_2026-11-17_03-05-2.zip', 'запрет и между zip и 7z: копия с паролем и без за минуту не должны совпасть');
});

test('копии: состояние дисков сервера не возвращается из копии; _backups — не игра', () => {
  const { SERVER_STATE_SETTINGS } = require('../src/routes/backup.js');
  for (const key of ['backup_place', 'backup_state', 'backup_check']) assert.ok(SERVER_STATE_SETTINGS.includes(key), key);
  const { SYSTEM_DIRS } = require('../src/config/index.js');
  assert.ok(SYSTEM_DIRS.includes('_backups'));
  assert.ok(require('../src/services/jobs.js').CATALOG.bkp && require('../src/services/jobs.js').CATALOG.bkc);
  assert.strictEqual(require('../src/utils/options.js').option('backup_auto'), true, 'по умолчанию автокопии включены');
});
